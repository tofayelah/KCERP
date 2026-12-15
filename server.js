import express from 'express';
import cookieParser from 'cookie-parser';
import multer from 'multer';
import path from 'path';
import { fileURLToPath } from 'url';
import { createServer as createViteServer } from 'vite';
import { createStore } from './server/store.js';
import { createInertiaHelpers } from './server/inertia.js';
import { createAuthAndPublicRouter } from './server/routes/authAndPublic.js';
import { createInventoryAndCatalogRouter } from './server/routes/inventoryAndCatalog.js';
import { createSalesAndProcurementRouter } from './server/routes/salesAndProcurement.js';
import { createOperationsAndFinanceRouter } from './server/routes/operationsAndFinance.js';
import { getModuleForPath, getPlanModulesMap } from './server/planModules.js';
import { getUserTeamRoleKey, checkRoleAccess } from './server/rolePermissions.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const isProd = process.env.NODE_ENV === 'production';
const PORT = 3000;
const HOST = '0.0.0.0';

async function startServer() {
    const app = express();
    const store = createStore();

    app.set('trust proxy', true);
    app.use(cookieParser());
    app.use(express.json({ limit: '10mb' }));
    app.use(express.urlencoded({ extended: true, limit: '10mb' }));

    const multipartUpload = multer({
        storage: multer.memoryStorage(),
        limits: { fileSize: 10 * 1024 * 1024 },
    });
    app.use((req, res, next) => {
        const ct = String(req.headers['content-type'] || '').toLowerCase();
        if (ct.includes('multipart/form-data')) {
            return multipartUpload.any()(req, res, (err) => {
                if (err) return next(err);
                if (!req.body || typeof req.body !== 'object') req.body = {};
                return next();
            });
        }
        if (!req.body || typeof req.body !== 'object') {
            req.body = {};
        }
        return next();
    });

    // Static assets from public/
    app.use(express.static(path.join(__dirname, 'public')));
    app.get('/assets/jsbarcode.min.js', (req, res) => {
        res.setHeader('Cache-Control', 'public, max-age=86400');
        return res.sendFile(path.join(__dirname, 'node_modules/jsbarcode/dist/JsBarcode.all.min.js'));
    });

    let vite = null;
    const distDir = path.join(__dirname, 'dist');
    if (isProd) {
        app.use(express.static(distDir));
    } else {
        vite = await createViteServer({
            server: { middlewareMode: true, hmr: false },
            appType: 'custom',
        });
        app.use(vite.middlewares);
    }

    const SESSION_MAX_AGE_MS = 30 * 24 * 60 * 60 * 1000; // 30 days

    function resolveDefaultUserId() {
        const rememberedId = Number(store.siteSettings?.last_active_user_id || 0);
        if (rememberedId && store.users.some((u) => u.id === rememberedId)) {
            return rememberedId;
        }
        const provisionedOwners = store.users.filter(
            (u) =>
                !u.is_super_admin &&
                Number(u.id) >= 1000 &&
                u.current_team_id &&
                store.teams.some((t) => t.id === Number(u.current_team_id))
        );
        if (provisionedOwners.length > 0) {
            return provisionedOwners[provisionedOwners.length - 1].id;
        }
        return 2;
    }

    // Migrate any stale auto-created demo sessions stuck on empty Demo Owner (id=2)
    // when a real provisioned tenant owner exists
    const initialDefaultUserId = resolveDefaultUserId();
    if (initialDefaultUserId !== 2) {
        let migratedSessions = false;
        for (const [sid, sess] of store.sessions.entries()) {
            if ((sid.startsWith('demo_') || sess?.isAutoSession) && sess?.userId === 2 && !sess?.impersonatedTeamId) {
                store.sessions.set(sid, { ...sess, userId: initialDefaultUserId, isAutoSession: true });
                migratedSessions = true;
            }
        }
        if (!store.siteSettings.last_active_user_id) {
            store.siteSettings.last_active_user_id = initialDefaultUserId;
            migratedSessions = true;
        }
        if (migratedSessions) {
            store.persist({ skipRevision: true });
        }
    }

    function getSessionCookieOptions(req) {
        const proto = String(req.headers['x-forwarded-proto'] || req.protocol || '').toLowerCase();
        const isHttps = Boolean(req.secure || proto.includes('https'));
        return isHttps
            ? { httpOnly: true, path: '/', sameSite: 'none', secure: true, partitioned: true, maxAge: SESSION_MAX_AGE_MS }
            : { httpOnly: true, path: '/', sameSite: 'lax', maxAge: SESSION_MAX_AGE_MS };
    }

    // Session & auth context middleware
    app.use((req, res, next) => {
        const cookieOptions = getSessionCookieOptions(req);
        req.cookieOptions = cookieOptions;

        const isTokenPrintPath =
            req.path === '/vendors/reports/print' ||
            req.path === '/purchases/reports/print' ||
            req.path === '/settings/company/preview-invoice-bg' ||
            req.path === '/settings/company/preview-report-bg' ||
            req.path === '/barcodes/print' ||
            /^\/purchases\/[^/]+\/(pdf|voucher)$/.test(req.path) ||
            /^\/inventory\/transfers\/invoices\/[^/]+$/.test(req.path) ||
            req.path === '/inventory/transfers/reports/print';
        const isTokenPrintRequest = isTokenPrintPath && Boolean(req.query?.pt || req.body?.pt);
        const defaultUserId = resolveDefaultUserId();
        let sid = req.cookies?.inomanage_sid;
        let createdSession = false;
        if (!isTokenPrintRequest && !sid && !req.cookies?.logged_out) {
            sid = `demo_${Date.now()}_${Math.random().toString(36).slice(2)}`;
            store.sessions.set(sid, { userId: defaultUserId, impersonatedTeamId: null, isAutoSession: true });
            res.cookie('inomanage_sid', sid, cookieOptions);
            createdSession = true;
        }

        let session = sid ? store.sessions.get(sid) : null;
        if (!isTokenPrintRequest && !session && sid && !req.cookies?.logged_out) {
            session = { userId: defaultUserId, impersonatedTeamId: null, isAutoSession: true };
            store.sessions.set(sid, session);
            res.cookie('inomanage_sid', sid, cookieOptions);
            createdSession = true;
        }

        // Upgrade stale auto-demo sessions if a real provisioned owner exists (e.g. after cloud hydrate)
        if (
            !isTokenPrintRequest &&
            session &&
            sid &&
            (sid.startsWith('demo_') || session.isAutoSession) &&
            session.userId === 2 &&
            !session.impersonatedTeamId &&
            defaultUserId !== 2
        ) {
            session.userId = defaultUserId;
            session.isAutoSession = true;
            store.sessions.set(sid, session);
            res.cookie('inomanage_sid', sid, cookieOptions);
            createdSession = true;
        } else if (!createdSession && !isTokenPrintRequest && session && sid && req.method === 'GET' && !req.path.startsWith('/api/')) {
            // Sliding 30-day session cookie refresh so existing sessions never expire overnight
            res.cookie('inomanage_sid', sid, cookieOptions);
        }

        req.sessionId = sid || null;
        req.session = session || { userId: null, impersonatedTeamId: null };
        req.currentUser = session?.userId ? store.users.find((u) => u.id === session.userId) || null : null;

        if (req.currentUser) {
            const activeTeamId =
                session.impersonatedTeamId ||
                req.currentUser.current_team_id ||
                (!req.currentUser.is_super_admin ? (req.currentUser.team_ids || [])[0] : null);
            const candidateTeam = activeTeamId ? store.teams.find((t) => t.id === Number(activeTeamId)) || null : null;
            const canAccessTeam =
                candidateTeam &&
                (req.currentUser.is_super_admin || (req.currentUser.team_ids || []).includes(candidateTeam.id));
            req.currentTeam = canAccessTeam ? candidateTeam : null;
        } else {
            req.currentTeam = null;
        }

        if (createdSession || ['POST', 'PUT', 'PATCH', 'DELETE'].includes(req.method)) {
            res.on('finish', () => {
                const skipRevision = req.method === 'GET' || req.path.startsWith('/api/cloud-sync');
                store.persist({ skipRevision });
            });
        }

        next();
    });

    // Require login on app routes when user explicitly logged out
    const publicPaths = new Set([
        '/',
        '/welcome',
        '/features',
        '/pricing',
        '/reviews',
        '/terms-and-conditions',
        '/terms',
        '/privacy-policy',
        '/privacy',
        '/login',
        '/logout',
        '/register',
        '/forgot-password',
    ]);
    app.use((req, res, next) => {
        const isTokenPrintPath =
            req.path === '/vendors/reports/print' ||
            req.path === '/purchases/reports/print' ||
            req.path === '/settings/company/preview-invoice-bg' ||
            req.path === '/settings/company/preview-report-bg' ||
            req.path === '/barcodes/print' ||
            /^\/purchases\/[^/]+\/(pdf|voucher)$/.test(req.path) ||
            /^\/inventory\/transfers\/invoices\/[^/]+$/.test(req.path) ||
            req.path === '/inventory/transfers/reports/print';
        const isTokenPrintRequest = isTokenPrintPath && Boolean(req.query?.pt || req.body?.pt);
        if (req.currentUser || publicPaths.has(req.path) || isTokenPrintRequest) {
            return next();
        }
        if (req.headers['x-inertia']) {
            res.setHeader('X-Inertia-Location', '/login');
            return res.status(409).send('');
        }
        return res.redirect('/login');
    });

    // Protect /admin* endpoints for Super Admin accounts only
    app.use((req, res, next) => {
        if ((req.path === '/admin' || req.path.startsWith('/admin/')) && !req.currentUser?.is_super_admin) {
            return res.redirect('/dashboard');
        }
        return next();
    });

    const inertia = createInertiaHelpers(store, { isProd, distDir, vite });

    // Enforce Subscription Plan Module Access for tenant sessions
    app.use((req, res, next) => {
        const isTenantContext = req.currentUser && (!req.currentUser.is_super_admin || Boolean(req.session?.impersonatedTeamId));
        if (!isTenantContext) return next();

        const lockedCandidate = getModuleForPath(req.path);
        if (!lockedCandidate) return next();

        const activePlanId = req.currentTeam?.subscription?.plan_id || req.currentTeam?.subscription?.plan?.id;
        const activePlan = activePlanId
            ? store.plans.find((p) => p.id === activePlanId) || req.currentTeam?.subscription?.plan
            : req.currentTeam?.subscription?.plan || null;
        const planModules = getPlanModulesMap(activePlan);

        if (planModules[lockedCandidate.key] === false) {
            const recommendedPlans = store.plans
                .filter((p) => p.is_active && getPlanModulesMap(p)[lockedCandidate.key])
                .map((p) => ({
                    id: p.id,
                    name: p.name,
                    slug: p.slug,
                    price_bdt: Number(p.price_bdt ?? p.price_monthly ?? 0),
                    annual_price_bdt: Number(p.annual_price_bdt ?? p.price_yearly ?? 0),
                }));

            if (req.method === 'GET') {
                return inertia.renderInertia(req, res, 'Errors/ModuleLocked', {
                    page_title: `${lockedCandidate.label} Module Locked`,
                    locked_module: {
                        key: lockedCandidate.key,
                        label: lockedCandidate.label,
                        description: lockedCandidate.description,
                    },
                    current_plan: activePlan
                        ? {
                              id: activePlan.id,
                              name: activePlan.name,
                              slug: activePlan.slug,
                          }
                        : null,
                    recommended_plans: recommendedPlans,
                });
            }

            return inertia.inertiaRedirect(req, res, '/settings/subscription', {
                warning: `${lockedCandidate.label} module is locked on your ${activePlan?.name || 'current'} plan. Upgrade your plan to unlock it.`,
            });
        }

        return next();
    });

    // Enforce Team Roles & Access Rights Matrix for tenant members
    app.use((req, res, next) => {
        if (!req.currentUser || !req.currentTeam) return next();
        if (req.currentUser.is_super_admin) return next();

        const roleKey = getUserTeamRoleKey(req.currentUser, req.currentTeam);
        const access = checkRoleAccess({ roleKey, method: req.method, path: req.path });
        if (!access.allowed) {
            const wantsJson =
                !req.headers['x-inertia'] &&
                String(req.headers.accept || '').toLowerCase().includes('application/json');
            if (wantsJson) {
                return res.status(403).json({ error: access.reason });
            }
            const fallbackUrl = req.method === 'GET' ? '/dashboard' : req.get('referer') || '/dashboard';
            let safeTarget = '/dashboard';
            try {
                const parsed = new URL(fallbackUrl, 'http://localhost');
                if (parsed.pathname && parsed.pathname.startsWith('/') && !parsed.pathname.startsWith('//')) {
                    safeTarget = parsed.pathname + parsed.search;
                }
            } catch {
                safeTarget = '/dashboard';
            }
            if (safeTarget === req.originalUrl && req.method === 'GET') {
                safeTarget = '/dashboard';
            }
            return inertia.inertiaRedirect(req, res, safeTarget, {
                error: access.reason,
            });
        }
        return next();
    });

    app.use(createAuthAndPublicRouter(store, inertia));
    app.use(createInventoryAndCatalogRouter(store, inertia));
    app.use(createSalesAndProcurementRouter(store, inertia));
    app.use(createOperationsAndFinanceRouter(store, inertia));

    // Error boundary
    app.use((err, req, res, next) => {
        console.error('[Server Error]', err);
        if (req.headers['x-inertia']) {
            return res.status(500).json({ error: err.message || 'Internal Server Error' });
        }
        return res.status(500).send(`<pre>Server Error: ${err.message}</pre>`);
    });

    app.listen(PORT, HOST, () => {
        console.log(`InoManage Node.js server listening on http://${HOST}:${PORT} (${isProd ? 'production' : 'development'})`);
    });
}

startServer().catch((err) => {
    console.error('Failed to start server:', err);
    process.exit(1);
});
