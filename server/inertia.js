import fs from 'fs';
import path from 'path';
import { getZiggyConfig } from './ziggyRoutes.js';
import { PLAN_MODULES, createDefaultModuleMap, getPlanModulesMap } from './planModules.js';
import { getUserTeamRoleKey, getRoleMeta, getRolePermissionsList } from './rolePermissions.js';

const PROD_ASSET_VERSION = 'inomanage-node-1';

function escapeAttr(str) {
    return String(str)
        .replace(/&/g, '&amp;')
        .replace(/'/g, '&#39;')
        .replace(/"/g, '&quot;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;');
}

function getProdAssets(distDir) {
    const manifestPath = path.join(distDir, '.vite', 'manifest.json');
    if (!fs.existsSync(manifestPath)) {
        return { js: null, css: [] };
    }
    const manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf8'));
    const entry = manifest['resources/js/app.js'];
    if (!entry) return { js: null, css: [] };
    const cssFiles = new Set(entry.css || []);
    for (const imp of entry.imports || []) {
        const impEntry = manifest[imp];
        if (impEntry?.css) impEntry.css.forEach((c) => cssFiles.add(c));
    }
    return {
        js: `/${entry.file}`,
        css: [...cssFiles].map((c) => `/${c}`),
    };
}

export function createInertiaHelpers(store, { isProd, distDir, vite }) {
    const ASSET_VERSION = isProd ? PROD_ASSET_VERSION : `inomanage-dev-${Date.now()}`;

    function buildSharedProps(req) {
        const user = req.currentUser || null;
        const currentTeam = req.currentTeam || null;

        let authUser = null;
        if (user) {
            const allTeams = (user.is_super_admin ? store.teams : store.teams.filter((t) => user.team_ids.includes(t.id)))
                .map((t) => ({ id: t.id, name: t.name, personal_team: t.personal_team }));
            authUser = {
                id: user.id,
                name: user.name,
                email: user.email,
                phone: user.phone,
                is_super_admin: Boolean(user.is_super_admin),
                is_impersonating: Boolean(user.is_super_admin && req.session?.impersonatedTeamId),
                current_team_id: currentTeam?.id ?? null,
                all_teams: allTeams,
            };
        }

        const activePlanId = currentTeam?.subscription?.plan_id || currentTeam?.subscription?.plan?.id;
        const livePlan = activePlanId
            ? store.plans.find((p) => p.id === activePlanId) || currentTeam?.subscription?.plan
            : currentTeam?.subscription?.plan || null;

        const isTenantScope = Boolean(user && (!user.is_super_admin || req.session?.impersonatedTeamId));
        const planModules = isTenantScope && livePlan ? getPlanModulesMap(livePlan) : createDefaultModuleMap(true);

        const flash = req.session?.flash || { success: null, error: null, warning: null };
        if (req.session) {
            req.session.flash = { success: null, error: null, warning: null };
        }

        const errors = req.session?.errors || {};
        if (req.session) {
            req.session.errors = {};
        }

        const pendingPurchaseApprovals = currentTeam
            ? store
                  .forTeam(store.purchaseOrders, currentTeam.id)
                  .filter((o) => String(o.status || '').toLowerCase() === 'pending_approval').length
            : 0;

        const pendingTransferApprovals = currentTeam
            ? store
                  .forTeam(store.stockTransferInvoices, currentTeam.id)
                  .filter((inv) => String(inv.status || '').toLowerCase() === 'pending_approval').length
            : 0;

        return {
            auth: {
                user: authUser,
                team: currentTeam
                    ? {
                          id: currentTeam.id,
                          name: currentTeam.name,
                          status: currentTeam.status || 'active',
                          currency_symbol: currentTeam.currency_symbol || '৳',
                          currency_code: currentTeam.currency_code || 'BDT',
                          company_phone: currentTeam.company_phone,
                          company_email: currentTeam.company_email,
                          company_address: currentTeam.company_address,
                          logo_path: currentTeam.logo_path,
                          tax_compliance_rule: store.getTeamTaxRule(currentTeam.id),
                      }
                    : null,
                plan: livePlan
                    ? {
                          id: livePlan.id,
                          name: livePlan.name,
                          slug: livePlan.slug,
                      }
                    : null,
                plan_modules: planModules,
                role_key: user ? getUserTeamRoleKey(user, currentTeam) : null,
                roles: user
                    ? [
                          user.is_super_admin
                              ? 'Super Admin'
                              : getRoleMeta(getUserTeamRoleKey(user, currentTeam)).name,
                      ]
                    : [],
                permissions: user ? getRolePermissionsList(getUserTeamRoleKey(user, currentTeam)) : [],
            },
            available_modules: PLAN_MODULES.map(({ key, label, description }) => ({ key, label, description })),
            upgrade_plans: store.plans
                .filter((p) => p.is_active)
                .map((p) => ({
                    id: p.id,
                    name: p.name,
                    slug: p.slug,
                    price_bdt: Number(p.price_bdt ?? p.price_monthly ?? 0),
                    modules: getPlanModulesMap(p),
                })),
            flash,
            errors,
            site: store.siteSettings,
            cloud_sync: store.getSyncMeta(),
            pending_purchase_approvals: pendingPurchaseApprovals,
            pending_transfer_approvals: pendingTransferApprovals,
            subscription_notice: null,
            subscription_login_alert: false,
            ziggy: getZiggyConfig(req),
        };
    }

    async function renderInertia(req, res, component, props = {}) {
        // Force a clean browser reload when an open tab holds stale pre-restart Vite chunks
        if (
            req.method === 'GET' &&
            req.headers['x-inertia'] &&
            req.headers['x-inertia-version'] &&
            String(req.headers['x-inertia-version']) !== ASSET_VERSION
        ) {
            res.setHeader('X-Inertia-Location', req.originalUrl);
            return res.status(409).send('');
        }

        const shared = buildSharedProps(req);
        let mergedProps = { ...shared, ...props };

        const partialComponent = req.headers['x-inertia-partial-component'];
        const partialData = req.headers['x-inertia-partial-data'];
        if (partialComponent === component && partialData) {
            const keys = String(partialData).split(',').map((k) => k.trim()).filter(Boolean);
            const filtered = {
                auth: mergedProps.auth,
                flash: mergedProps.flash,
                errors: mergedProps.errors,
                cloud_sync: mergedProps.cloud_sync,
                pending_purchase_approvals: mergedProps.pending_purchase_approvals,
                pending_transfer_approvals: mergedProps.pending_transfer_approvals,
                ziggy: mergedProps.ziggy,
            };
            for (const k of keys) {
                if (k in mergedProps) filtered[k] = mergedProps[k];
            }
            mergedProps = filtered;
        }

        const pageObject = {
            component,
            props: mergedProps,
            url: req.originalUrl,
            version: ASSET_VERSION,
            encryptHistory: false,
            clearHistory: false,
        };

        res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate, private');
        res.setHeader('Pragma', 'no-cache');
        res.setHeader('Expires', '0');

        if (req.headers['x-inertia']) {
            res.setHeader('X-Inertia', 'true');
            res.setHeader('Vary', 'X-Inertia');
            return res.json(pageObject);
        }

        const serializeSafeJson = (val) =>
            JSON.stringify(val)
                .replace(/\//g, '\\/')
                .replace(/</g, '\\u003c')
                .replace(/\u2028/g, '\\u2028')
                .replace(/\u2029/g, '\\u2029');

        const ziggyJson = serializeSafeJson(shared.ziggy);
        const pageJson = serializeSafeJson(pageObject);
        const title = props.page_title
            ? `${props.page_title} - ${store.siteSettings.brand_name}`
            : store.siteSettings.site_title;

        let headTags = '';
        if (isProd) {
            const assets = getProdAssets(distDir);
            const cssTags = assets.css.map((href) => `<link rel="stylesheet" href="${href}" />`).join('\n        ');
            const jsTag = assets.js ? `<script type="module" src="${assets.js}"></script>` : '';
            headTags = `${cssTags}\n        ${jsTag}`;
        } else {
            headTags = `<script type="module" src="/resources/js/app.js"></script>`;
        }

        let html = `<!DOCTYPE html>
<html lang="en" class="h-full bg-slate-50">
    <head>
        <meta charset="utf-8" />
        <meta name="viewport" content="width=device-width, initial-scale=1" />
        <title inertia>${escapeAttr(title)}</title>
        <meta name="description" content="${escapeAttr(store.siteSettings.hero_subtext)}" />
        <link rel="icon" href="/favicon.ico" />
        <link rel="preconnect" href="https://fonts.googleapis.com" />
        <link rel="preconnect" href="https://fonts.gstatic.com" crossorigin />
        <link href="https://fonts.googleapis.com/css2?family=Plus+Jakarta+Sans:wght@300;400;500;600;700;800&display=swap" rel="stylesheet" />
        <style>body { font-family: 'Plus Jakarta Sans', sans-serif; }</style>
        <script>window.Ziggy = ${ziggyJson};</script>
        ${headTags}
    </head>
    <body class="h-full font-sans antialiased text-slate-800 bg-slate-50">
        <script data-page="app" type="application/json">${pageJson}</script>
        <div id="app"></div>
    </body>
</html>`;

        if (!isProd && vite) {
            html = await vite.transformIndexHtml(req.originalUrl, html);
        }

        res.setHeader('Content-Type', 'text/html; charset=utf-8');
        res.setHeader('Vary', 'X-Inertia');
        return res.status(200).send(html);
    }

    function setFlash(req, type, message) {
        if (!req.session) return;
        req.session.flash = { ...(req.session.flash || {}), [type]: message };
    }

    function inertiaRedirect(req, res, targetUrl, flash = null) {
        if (flash && req.session) {
            req.session.flash = { ...(req.session.flash || {}), ...flash };
        }
        const isInertia = Boolean(req.headers['x-inertia']);
        const status = isInertia && ['POST', 'PUT', 'PATCH', 'DELETE'].includes(req.method) ? 303 : 302;
        return res.redirect(status, targetUrl);
    }

    return {
        renderInertia,
        setFlash,
        inertiaRedirect,
    };
}
