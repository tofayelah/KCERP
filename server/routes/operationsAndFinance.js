import express from 'express';
import fs from 'fs';
import path from 'path';
import crypto from 'crypto';
import { fileURLToPath } from 'url';
import { PLAN_MODULES, getPlanModulesMap, normalizeModules } from '../planModules.js';
import {
    AVAILABLE_ROLES,
    VALID_MEMBER_ROLE_KEYS,
    normalizeRoleKey,
    getRoleMeta,
    isTeamOwner,
    getUserTeamRoleKey,
} from '../rolePermissions.js';
import { renderModernVoucherHtml, fmtMoney } from '../utils/modernVoucherRenderer.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const BRANDING_UPLOAD_DIR = path.resolve(__dirname, '../../public/uploads/branding');
const COMPANY_PREVIEW_SECRET = process.env.PRINT_TOKEN_SECRET || crypto.randomBytes(32).toString('hex');

function createCompanyPreviewToken(userId, teamId) {
    if (!userId || !teamId) return '';
    const payload = Buffer.from(
        JSON.stringify({ u: Number(userId), t: Number(teamId), exp: Date.now() + 2 * 60 * 60 * 1000 }),
        'utf8'
    ).toString('base64url');
    const sig = crypto.createHmac('sha256', COMPANY_PREVIEW_SECRET).update(payload).digest('base64url');
    return `${payload}.${sig}`;
}

function verifyCompanyPreviewToken(token, store) {
    try {
        const parts = String(token || '').trim().split('.');
        if (parts.length !== 2) return null;
        const [payloadB64, sigB64] = parts;
        const expectedSig = crypto.createHmac('sha256', COMPANY_PREVIEW_SECRET).update(payloadB64).digest('base64url');
        const sigBuf = Buffer.from(sigB64, 'utf8');
        const expBuf = Buffer.from(expectedSig, 'utf8');
        if (sigBuf.length !== expBuf.length || !crypto.timingSafeEqual(sigBuf, expBuf)) return null;
        const decoded = JSON.parse(Buffer.from(payloadB64, 'base64url').toString('utf8'));
        if (!decoded || typeof decoded.exp !== 'number' || Date.now() > decoded.exp) return null;
        const user = store.users.find((u) => Number(u.id) === Number(decoded.u));
        const team = store.teams.find((t) => Number(t.id) === Number(decoded.t));
        if (!user || !team) return null;
        const canAccess = user.is_super_admin || (user.team_ids || []).map(Number).includes(Number(team.id));
        if (!canAccess) return null;
        return { user, team };
    } catch {
        return null;
    }
}

function escapeCompanyHtml(value) {
    return String(value ?? '')
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;')
        .replace(/'/g, '&#39;');
}

function saveBrandingImageFile(teamId, fieldName, file) {
    if (!file || !file.buffer || !file.buffer.length) return null;
    const mime = String(file.mimetype || '').toLowerCase();
    let ext = null;
    if (mime === 'image/png') ext = '.png';
    else if (mime === 'image/jpeg' || mime === 'image/jpg') ext = '.jpg';
    else if (mime === 'image/webp') ext = '.webp';
    if (!ext) return null;

    fs.mkdirSync(BRANDING_UPLOAD_DIR, { recursive: true });
    const safeField = fieldName === 'report_bg' ? 'report-bg' : 'invoice-bg';
    const filename = `team-${Number(teamId)}-${safeField}-${Date.now()}${ext}`;
    const fullPath = path.join(BRANDING_UPLOAD_DIR, filename);
    fs.writeFileSync(fullPath, file.buffer);
    return `/uploads/branding/${filename}`;
}

function removeBrandingImageFile(publicUrl) {
    try {
        const raw = String(publicUrl || '');
        if (!raw.startsWith('/uploads/branding/')) return;
        const basename = path.basename(raw);
        const fullPath = path.join(BRANDING_UPLOAD_DIR, basename);
        if (fs.existsSync(fullPath)) fs.unlinkSync(fullPath);
    } catch {
        // Ignore cleanup errors
    }
}

export function createOperationsAndFinanceRouter(store, inertia) {
    const router = express.Router();
    const { renderInertia, inertiaRedirect } = inertia;

    function getTeamId(req) {
        return req.currentTeam?.id ? Number(req.currentTeam.id) : null;
    }

    function getTeamTechnicians(teamId) {
        const teamEmps = store.forTeam(store.employees, teamId);
        if (teamEmps.length > 0) return teamEmps.map((e) => e.name);
        return teamId === 1 ? ['Tariqul Islam', 'Rafiqul Islam', 'Hasan Mahmud'] : [];
    }

    // ==================== SERVICES & WORKSHOP ====================
    router.get('/services', (req, res) => {
        const teamId = getTeamId(req);
        if (!teamId) return res.redirect('/admin');
        const list = store.forTeam(store.serviceTickets, teamId).map((t) => ({
            ...t,
            customer: store.getCustomer(t.customer_id, teamId),
        }));
        return renderInertia(req, res, 'Services/Index', {
            page_title: 'Services & Workshop',
            tickets: store.paginate(list, req.query.page, 15, '/services', req.query),
            metrics: {
                total: list.length,
                in_progress: list.filter((t) => t.status === 'in_progress').length,
                completed: list.filter((t) => t.status === 'completed').length,
                total_revenue: list.reduce((s, t) => s + Number(t.total_amount || 0), 0),
            },
            technicians: getTeamTechnicians(teamId),
            financialAccounts: store.forTeam(store.financialAccounts, teamId),
            filters: { search: req.query.search || '', status: req.query.status || '' },
        });
    });

    router.get('/services/create', (req, res) => {
        const teamId = getTeamId(req);
        if (!teamId) return res.redirect('/admin');
        const teamTickets = store.forTeam(store.serviceTickets, teamId);
        return renderInertia(req, res, 'Services/Create', {
            page_title: 'New Service Ticket',
            nextTicketNumber: `SRV-${new Date().getFullYear()}-${String(teamTickets.length + 1).padStart(3, '0')}`,
            customers: store.forTeam(store.customers, teamId),
            products: store.forTeam(store.products, teamId).map(store.hydrateProduct),
            warehouses: store.forTeam(store.warehouses, teamId),
            technicians: getTeamTechnicians(teamId),
            todayDate: store.todayStr(),
        });
    });

    router.post('/services', (req, res) => {
        const teamId = getTeamId(req);
        if (!teamId) return inertiaRedirect(req, res, '/admin', { error: 'No active workspace.' });
        const teamTickets = store.forTeam(store.serviceTickets, teamId);
        const cust = req.body.customer_id ? store.getCustomer(req.body.customer_id, teamId) : store.forTeam(store.customers, teamId)[0] || null;
        const charge = Number(req.body.service_charge || 0);
        const ticket = {
            id: store.genId(),
            team_id: teamId,
            ticket_number: req.body.ticket_number || `SRV-${new Date().getFullYear()}-${String(teamTickets.length + 1).padStart(3, '0')}`,
            customer_id: cust?.id || null,
            device_name: req.body.device_name || 'Customer Device',
            device_serial: req.body.device_serial || '',
            issue_description: req.body.issue_description || '',
            technician_name: req.body.technician_name || 'Unassigned',
            received_date: req.body.received_date || store.todayStr(),
            estimated_delivery: req.body.estimated_delivery || store.todayStr(),
            status: 'pending',
            service_charge: charge,
            parts_total: 0,
            total_amount: charge,
            paid_amount: 0,
            due_amount: charge,
            payment_status: charge > 0 ? 'unpaid' : 'paid',
            parts: [],
        };
        store.serviceTickets.push(ticket);
        return inertiaRedirect(req, res, `/services/${ticket.id}`, { success: 'Service ticket created.' });
    });

    router.get('/services/:ticket', (req, res) => {
        const teamId = getTeamId(req);
        const ticket = store.serviceTickets.find((t) => t.id === Number(req.params.ticket) && Number(t.team_id) === teamId);
        if (!ticket) return res.redirect('/services');
        return renderInertia(req, res, 'Services/Show', {
            page_title: `Ticket ${ticket.ticket_number}`,
            ticket: { ...ticket, customer: store.getCustomer(ticket.customer_id, teamId) },
            products: store.forTeam(store.products, teamId).map(store.hydrateProduct),
            warehouses: store.forTeam(store.warehouses, teamId),
            technicians: getTeamTechnicians(teamId),
            financialAccounts: store.forTeam(store.financialAccounts, teamId),
        });
    });

    router.get('/services/:ticket/edit', (req, res) => {
        const teamId = getTeamId(req);
        const ticket = store.serviceTickets.find((t) => t.id === Number(req.params.ticket) && Number(t.team_id) === teamId);
        if (!ticket) return res.redirect('/services');
        return renderInertia(req, res, 'Services/Edit', {
            page_title: `Edit ${ticket.ticket_number}`,
            ticket: { ...ticket, customer: store.getCustomer(ticket.customer_id, teamId) },
            technicians: getTeamTechnicians(teamId),
        });
    });

    router.put('/services/:ticket', (req, res) => {
        const teamId = getTeamId(req);
        const ticket = store.serviceTickets.find((t) => t.id === Number(req.params.ticket) && Number(t.team_id) === teamId);
        if (ticket) {
            const { id: _id, team_id: _tid, ...safeFields } = req.body || {};
            Object.assign(ticket, safeFields);
        }
        return inertiaRedirect(req, res, `/services/${req.params.ticket}`, { success: 'Service ticket updated.' });
    });

    router.post('/services/:ticket/parts', (req, res) => {
        const teamId = getTeamId(req);
        const ticket = store.serviceTickets.find((t) => t.id === Number(req.params.ticket) && Number(t.team_id) === teamId);
        const prod = store.getProduct(req.body.product_id, teamId);
        if (ticket && prod) {
            const qty = Number(req.body.quantity || 1);
            const price = Number(req.body.unit_price ?? prod.selling_price ?? 0);
            ticket.parts.push({ id: store.genId(), product_id: prod.id, product_name: prod.name, quantity: qty, unit_price: price, total_price: qty * price });
            ticket.parts_total = ticket.parts.reduce((s, p) => s + p.total_price, 0);
            ticket.total_amount = Number(ticket.service_charge || 0) + ticket.parts_total;
            ticket.due_amount = Math.max(0, ticket.total_amount - Number(ticket.paid_amount || 0));
        }
        return inertiaRedirect(req, res, `/services/${req.params.ticket}`, { success: 'Part added to service ticket.' });
    });

    router.delete('/services/:ticket/parts/:item', (req, res) => {
        const teamId = getTeamId(req);
        const ticket = store.serviceTickets.find((t) => t.id === Number(req.params.ticket) && Number(t.team_id) === teamId);
        if (ticket) {
            ticket.parts = ticket.parts.filter((p) => p.id !== Number(req.params.item));
            ticket.parts_total = ticket.parts.reduce((s, p) => s + p.total_price, 0);
            ticket.total_amount = Number(ticket.service_charge || 0) + ticket.parts_total;
            ticket.due_amount = Math.max(0, ticket.total_amount - Number(ticket.paid_amount || 0));
        }
        return inertiaRedirect(req, res, `/services/${req.params.ticket}`, { success: 'Part removed.' });
    });

    router.post('/services/:ticket/transition', (req, res) => {
        const teamId = getTeamId(req);
        const ticket = store.serviceTickets.find((t) => t.id === Number(req.params.ticket) && Number(t.team_id) === teamId);
        if (ticket && req.body.status) ticket.status = req.body.status;
        return inertiaRedirect(req, res, `/services/${req.params.ticket}`, { success: 'Service status updated.' });
    });

    router.post('/services/:ticket/pay', (req, res) => {
        const teamId = getTeamId(req);
        const ticket = store.serviceTickets.find((t) => t.id === Number(req.params.ticket) && Number(t.team_id) === teamId);
        const amt = Number(req.body.amount || 0);
        if (ticket && amt > 0) {
            ticket.paid_amount = Number(ticket.paid_amount || 0) + amt;
            ticket.due_amount = Math.max(0, Number(ticket.total_amount || 0) - ticket.paid_amount);
            ticket.payment_status = ticket.due_amount <= 0 ? 'paid' : 'partial';
        }
        return inertiaRedirect(req, res, `/services/${req.params.ticket}`, { success: 'Service payment recorded.' });
    });

    router.delete('/services/:ticket', (req, res) => {
        const teamId = getTeamId(req);
        const idx = store.serviceTickets.findIndex((t) => t.id === Number(req.params.ticket) && Number(t.team_id) === teamId);
        if (idx >= 0) store.serviceTickets.splice(idx, 1);
        return inertiaRedirect(req, res, '/services', { success: 'Service ticket deleted.' });
    });

    router.get(['/services/:ticket/token', '/services/:ticket/invoice'], (req, res) => {
        const teamId = getTeamId(req);
        const ticket = store.serviceTickets.find((t) => t.id === Number(req.params.ticket) && Number(t.team_id) === teamId);
        if (!ticket) return res.status(404).send('Not found');
        const team = req.currentTeam || {};
        const brandName = team.name || store.siteSettings?.brand_name || 'RetailCore';
        const isToken = req.path.endsWith('/token');
        const totalAmt = Number(ticket.total_amount || 0);
        return res.send(
            renderModernVoucherHtml({
                documentType: isToken ? 'Service Job Token' : 'Service Repair Invoice',
                documentNo: ticket.ticket_number || `SRV-${ticket.id}`,
                status: ticket.status || 'OPEN',
                issueDate: ticket.received_date || store.todayStr(),
                company: {
                    name: brandName,
                    legal_name: team.legal_name || brandName,
                    address: team.address || '',
                    phone: team.phone || '',
                    email: team.email || '',
                    bin_number: team.bin_number || team.tax_id || '',
                    logo_url: team.logo_url || null,
                    invoice_footer: team.invoice_footer || '',
                    currency_symbol: team.currency_symbol || '৳',
                },
                partyTitle: 'Customer / Device Owner',
                party: {
                    name: ticket.customer_name || 'Service Client',
                    phone: ticket.customer_phone || '',
                },
                metaTitle: 'Equipment Details',
                metaRows: [
                    { label: 'Device', value: ticket.device_name || '—' },
                    ...(ticket.serial_number ? [{ label: 'Serial / IMEI', value: ticket.serial_number, mono: true }] : []),
                    ...(ticket.technician_name ? [{ label: 'Technician', value: ticket.technician_name }] : []),
                ],
                paymentTitle: 'Ticket Timeline',
                paymentRows: [
                    { label: 'Received Date', value: ticket.received_date || store.todayStr(), mono: true },
                    { label: 'Job Status', value: String(ticket.status || 'OPEN').toUpperCase() },
                ],
                priceColumnLabel: 'Service Charge',
                rows: [
                    {
                        name: ticket.device_name || 'Repair Service',
                        size_style: ticket.issue_description || '',
                        qty: 1,
                        unit: 'JOB',
                        price: totalAmt,
                        total: totalAmt,
                    },
                ],
                summaryLines: [
                    { label: 'Total Service Fee', amount: totalAmt, type: 'subtotal' },
                ],
                wordsAmount: totalAmt,
                wordsLabel: 'Service Amount in Words',
                notes: ticket.issue_description || 'Please present this voucher when collecting your serviced device.',
                signatures: ['Service Desk', 'Lead Technician', 'Customer Signature'],
                autoPrint: req.query.print === '1',
            })
        );
    });

    // ==================== PROJECTS & COSTING ====================
    router.get('/projects', (req, res) => {
        const teamId = getTeamId(req);
        if (!teamId) return res.redirect('/admin');
        const teamProjects = store.forTeam(store.projects, teamId);
        return renderInertia(req, res, 'Projects/Index', {
            page_title: 'Projects & Costing',
            projects: store.paginate(teamProjects, req.query.page, 15, '/projects', req.query),
            metrics: {
                total: teamProjects.length,
                active: teamProjects.filter((p) => p.status === 'active').length,
                total_budget: teamProjects.reduce((s, p) => s + Number(p.budget || 0), 0),
                total_billed: teamProjects.reduce((s, p) => s + Number(p.total_billed || 0), 0),
            },
            clients: store.forTeam(store.customers, teamId),
            financialAccounts: store.forTeam(store.financialAccounts, teamId),
            filters: { search: req.query.search || '' },
        });
    });

    router.get('/projects/create', (req, res) => {
        const teamId = getTeamId(req);
        if (!teamId) return res.redirect('/admin');
        const teamProjects = store.forTeam(store.projects, teamId);
        return renderInertia(req, res, 'Projects/Create', {
            page_title: 'New Project',
            nextProjectCode: `PRJ-${new Date().getFullYear()}-${String(teamProjects.length + 1).padStart(3, '0')}`,
            clients: store.forTeam(store.customers, teamId),
            costCategories: [{ id: 1, name: 'Installation Labor' }, { id: 2, name: 'Transport & Logistics' }, { id: 3, name: 'Subcontractor' }],
            products: store.forTeam(store.products, teamId).map(store.hydrateProduct),
            warehouses: store.forTeam(store.warehouses, teamId),
            financialAccounts: store.forTeam(store.financialAccounts, teamId),
            todayDate: store.todayStr(),
        });
    });

    router.post('/projects', (req, res) => {
        const teamId = getTeamId(req);
        if (!teamId) return inertiaRedirect(req, res, '/admin', { error: 'No active workspace.' });
        const teamProjects = store.forTeam(store.projects, teamId);
        const client = req.body.client_id ? store.getCustomer(req.body.client_id, teamId) : store.forTeam(store.customers, teamId)[0] || null;
        const p = {
            id: store.genId(),
            team_id: teamId,
            project_code: req.body.project_code || `PRJ-${new Date().getFullYear()}-${String(teamProjects.length + 1).padStart(3, '0')}`,
            name: String(req.body.name || 'New Project'),
            client_id: client?.id || null,
            client_name: client?.name || 'Client',
            start_date: req.body.start_date || store.todayStr(),
            end_date: req.body.end_date || store.todayStr(),
            status: 'active',
            budget: Number(req.body.budget || 0),
            total_billed: 0,
            total_paid: 0,
            items: [],
            costs: [],
            bills: [],
        };
        store.projects.push(p);
        return inertiaRedirect(req, res, `/projects/${p.id}`, { success: 'Project created.' });
    });

    router.get('/projects/:project', (req, res) => {
        const teamId = getTeamId(req);
        const p = store.projects.find((x) => x.id === Number(req.params.project) && Number(x.team_id) === teamId);
        if (!p) return res.redirect('/projects');
        const materialCost = p.items.reduce((s, i) => s + Number(i.total_cost || 0), 0);
        const opCost = p.costs.reduce((s, c) => s + Number(c.amount || 0), 0);
        return renderInertia(req, res, 'Projects/Show', {
            page_title: p.name,
            project: p,
            products: store.forTeam(store.products, teamId).map(store.hydrateProduct),
            warehouses: store.forTeam(store.warehouses, teamId),
            costCategories: [{ id: 1, name: 'Installation Labor' }, { id: 2, name: 'Transport & Logistics' }, { id: 3, name: 'Subcontractor' }],
            financialAccounts: store.forTeam(store.financialAccounts, teamId),
            analytics: {
                material_cost: materialCost,
                expense_cost: opCost,
                total_cost: materialCost + opCost,
                total_billed: p.total_billed,
                net_profit: Number(p.total_billed || 0) - (materialCost + opCost),
            },
        });
    });

    router.get('/projects/:project/edit', (req, res) => {
        const teamId = getTeamId(req);
        const p = store.projects.find((x) => x.id === Number(req.params.project) && Number(x.team_id) === teamId);
        if (!p) return res.redirect('/projects');
        return renderInertia(req, res, 'Projects/Edit', {
            page_title: `Edit ${p.name}`,
            project: p,
            clients: store.forTeam(store.customers, teamId),
        });
    });

    router.put('/projects/:project', (req, res) => {
        const teamId = getTeamId(req);
        const p = store.projects.find((x) => x.id === Number(req.params.project) && Number(x.team_id) === teamId);
        if (p) {
            const { id: _id, team_id: _tid, ...safeFields } = req.body || {};
            Object.assign(p, safeFields);
        }
        return inertiaRedirect(req, res, `/projects/${req.params.project}`, { success: 'Project updated.' });
    });

    router.post('/projects/:project/items', (req, res) => {
        const teamId = getTeamId(req);
        const p = store.projects.find((x) => x.id === Number(req.params.project) && Number(x.team_id) === teamId);
        const prod = store.getProduct(req.body.product_id, teamId);
        if (p && prod) {
            const qty = Number(req.body.quantity || 1);
            const cost = Number(req.body.unit_cost ?? prod.cost_price ?? 0);
            p.items.push({ id: store.genId(), product_id: prod.id, product_name: prod.name, quantity: qty, unit_cost: cost, total_cost: qty * cost });
        }
        return inertiaRedirect(req, res, `/projects/${req.params.project}`, { success: 'Project material added.' });
    });

    router.delete('/projects/:project/items/:item', (req, res) => {
        const teamId = getTeamId(req);
        const p = store.projects.find((x) => x.id === Number(req.params.project) && Number(x.team_id) === teamId);
        if (p) p.items = p.items.filter((i) => i.id !== Number(req.params.item));
        return inertiaRedirect(req, res, `/projects/${req.params.project}`, { success: 'Item removed.' });
    });

    router.post('/projects/:project/costs', (req, res) => {
        const teamId = getTeamId(req);
        const p = store.projects.find((x) => x.id === Number(req.params.project) && Number(x.team_id) === teamId);
        if (p) {
            p.costs.push({
                id: store.genId(),
                category_name: req.body.category_name || 'Project Cost',
                description: req.body.description || '',
                amount: Number(req.body.amount || 0),
                cost_date: req.body.cost_date || store.todayStr(),
            });
        }
        return inertiaRedirect(req, res, `/projects/${req.params.project}`, { success: 'Project cost logged.' });
    });

    router.delete('/projects/:project/costs/:cost', (req, res) => {
        const teamId = getTeamId(req);
        const p = store.projects.find((x) => x.id === Number(req.params.project) && Number(x.team_id) === teamId);
        if (p) p.costs = p.costs.filter((c) => c.id !== Number(req.params.cost));
        return inertiaRedirect(req, res, `/projects/${req.params.project}`, { success: 'Cost removed.' });
    });

    router.post('/projects/:project/bills', (req, res) => {
        const teamId = getTeamId(req);
        const p = store.projects.find((x) => x.id === Number(req.params.project) && Number(x.team_id) === teamId);
        if (p) {
            const amt = Number(req.body.amount || 0);
            p.bills.push({ id: store.genId(), bill_number: `BILL-${p.bills.length + 1}`, amount: amt, bill_date: store.todayStr(), status: 'unpaid' });
            p.total_billed += amt;
        }
        return inertiaRedirect(req, res, `/projects/${req.params.project}`, { success: 'Client bill generated.' });
    });

    router.post('/projects/:project/pay', (req, res) => {
        const teamId = getTeamId(req);
        const p = store.projects.find((x) => x.id === Number(req.params.project) && Number(x.team_id) === teamId);
        if (p) p.total_paid += Number(req.body.amount || 0);
        return inertiaRedirect(req, res, `/projects/${req.params.project}`, { success: 'Payment recorded.' });
    });

    router.post('/projects/:project/transition', (req, res) => {
        const teamId = getTeamId(req);
        const p = store.projects.find((x) => x.id === Number(req.params.project) && Number(x.team_id) === teamId);
        if (p && req.body.status) p.status = req.body.status;
        return inertiaRedirect(req, res, `/projects/${req.params.project}`, { success: 'Project status updated.' });
    });

    router.delete('/projects/:project', (req, res) => {
        const teamId = getTeamId(req);
        const idx = store.projects.findIndex((x) => x.id === Number(req.params.project) && Number(x.team_id) === teamId);
        if (idx >= 0) store.projects.splice(idx, 1);
        return inertiaRedirect(req, res, '/projects', { success: 'Project deleted.' });
    });

    router.get('/projects/:project/pdf', (req, res) => {
        const teamId = getTeamId(req);
        const p = store.projects.find((x) => x.id === Number(req.params.project) && Number(x.team_id) === teamId);
        if (!p) return res.status(404).send('Not found');
        const team = req.currentTeam || {};
        const brandName = team.name || store.siteSettings?.brand_name || 'RetailCore';
        const billedAmt = Number(p.total_billed || 0);
        const budgetAmt = Number(p.budget || 0);
        return res.send(
            renderModernVoucherHtml({
                documentType: 'Project Billing Invoice',
                documentNo: p.project_code || `PRJ-${p.id}`,
                status: p.status || 'ACTIVE',
                issueDate: store.todayStr(),
                company: {
                    name: brandName,
                    legal_name: team.legal_name || brandName,
                    address: team.address || '',
                    phone: team.phone || '',
                    email: team.email || '',
                    bin_number: team.bin_number || team.tax_id || '',
                    logo_url: team.logo_url || null,
                    invoice_footer: team.invoice_footer || '',
                    currency_symbol: team.currency_symbol || '৳',
                },
                partyTitle: 'Bill To (Client)',
                party: {
                    name: p.client_name || 'Client',
                },
                metaTitle: 'Project Reference',
                metaRows: [
                    { label: 'Project Name', value: p.name || '—' },
                    { label: 'Project Code', value: p.project_code || `PRJ-${p.id}`, mono: true },
                ],
                paymentTitle: 'Schedule',
                paymentRows: [
                    { label: 'Start Date', value: p.start_date || '—', mono: true },
                    { label: 'End Date', value: p.end_date || '—', mono: true },
                ],
                priceColumnLabel: 'Contract Value',
                rows: [
                    {
                        name: p.name || 'Project Milestone Billing',
                        size_style: p.project_code || '',
                        qty: 1,
                        unit: 'LOT',
                        price: billedAmt,
                        total: billedAmt,
                    },
                ],
                summaryLines: [
                    ...(budgetAmt > 0 ? [{ label: 'Allocated Project Budget', amount: budgetAmt }] : []),
                    { label: 'Total Billed Amount', amount: billedAmt, type: 'subtotal' },
                ],
                wordsAmount: billedAmt,
                wordsLabel: 'Billed Amount in Words',
                notes: p.description || 'Project billing voucher issued per agreed milestone schedule.',
                signatures: ['Project Manager', 'Accounts Department', 'Client Acceptance'],
                autoPrint: req.query.print === '1',
            })
        );
    });

    // ==================== HR & PAYROLL ====================
    router.get('/employees', (req, res) => {
        const teamId = getTeamId(req);
        if (!teamId) return res.redirect('/admin');
        const teamEmployees = store.forTeam(store.employees, teamId);
        const depts = [...new Set(teamEmployees.map((e) => e.department))];
        return renderInertia(req, res, 'HR/Employees/Index', {
            page_title: 'Staff & Employees',
            employees: store.paginate(teamEmployees, req.query.page, 15, '/employees', req.query),
            metrics: {
                total: teamEmployees.length,
                active: teamEmployees.filter((e) => e.status === 'active').length,
                monthly_payroll: teamEmployees.reduce((s, e) => s + Number(e.basic_salary || 0), 0),
            },
            departments: depts,
            filters: { search: req.query.search || '' },
        });
    });

    router.post('/employees', (req, res) => {
        const teamId = getTeamId(req);
        if (!teamId) return inertiaRedirect(req, res, '/admin', { error: 'No active workspace.' });
        const teamEmployees = store.forTeam(store.employees, teamId);
        store.employees.push({
            id: store.genId(),
            team_id: teamId,
            employee_code: req.body.employee_code || `EMP-${String(teamEmployees.length + 1).padStart(3, '0')}`,
            name: String(req.body.name || 'Employee'),
            email: req.body.email || '',
            phone: req.body.phone || '',
            department: req.body.department || 'Operations',
            designation: req.body.designation || 'Staff',
            joining_date: req.body.joining_date || store.todayStr(),
            basic_salary: Number(req.body.basic_salary || 0),
            status: 'active',
        });
        return inertiaRedirect(req, res, '/employees', { success: 'Employee added.' });
    });

    router.put('/employees/:employee', (req, res) => {
        const teamId = getTeamId(req);
        const e = store.employees.find((x) => x.id === Number(req.params.employee) && Number(x.team_id) === teamId);
        if (e) {
            const { id: _id, team_id: _tid, ...safeFields } = req.body || {};
            Object.assign(e, safeFields);
        }
        return inertiaRedirect(req, res, '/employees', { success: 'Employee updated.' });
    });

    router.delete('/employees/:employee', (req, res) => {
        const teamId = getTeamId(req);
        const idx = store.employees.findIndex((x) => x.id === Number(req.params.employee) && Number(x.team_id) === teamId);
        if (idx >= 0) store.employees.splice(idx, 1);
        return inertiaRedirect(req, res, '/employees', { success: 'Employee deleted.' });
    });

    router.get('/payroll', (req, res) => {
        const teamId = getTeamId(req);
        if (!teamId) return res.redirect('/admin');
        const teamEmployees = store.forTeam(store.employees, teamId);
        const list = store.forTeam(store.payrolls, teamId).map((p) => ({
            ...p,
            employee: teamEmployees.find((e) => e.id === p.employee_id) || null,
        }));
        return renderInertia(req, res, 'HR/Payroll/Index', {
            page_title: 'Staff Payroll',
            payrolls: store.paginate(list, req.query.page, 15, '/payroll', req.query),
            metrics: {
                total_net: list.reduce((s, p) => s + Number(p.net_salary || 0), 0),
                paid_amount: list.filter((p) => p.status === 'paid').reduce((s, p) => s + Number(p.net_salary || 0), 0),
                pending_count: list.filter((p) => p.status !== 'paid').length,
            },
            employees: teamEmployees,
            financialAccounts: store.forTeam(store.financialAccounts, teamId),
            filters: { search: req.query.search || '', month: req.query.month || '' },
        });
    });

    router.post('/payroll/generate', (req, res) => {
        const teamId = getTeamId(req);
        if (!teamId) return inertiaRedirect(req, res, '/admin', { error: 'No active workspace.' });
        const month = req.body.month || new Date().toISOString().slice(0, 7);
        const teamEmployees = store.forTeam(store.employees, teamId);
        const teamPayrolls = store.forTeam(store.payrolls, teamId);
        teamEmployees.forEach((emp) => {
            if (!teamPayrolls.some((p) => p.employee_id === emp.id && p.month === month)) {
                store.payrolls.push({
                    id: store.genId(),
                    team_id: teamId,
                    employee_id: emp.id,
                    month,
                    basic_salary: emp.basic_salary,
                    bonus: 0,
                    deductions: 0,
                    net_salary: emp.basic_salary,
                    status: 'pending',
                    paid_at: null,
                    financial_account_id: null,
                });
            }
        });
        return inertiaRedirect(req, res, '/payroll', { success: `Payroll generated for ${month}.` });
    });

    router.post('/payroll/:payroll/pay', (req, res) => {
        const teamId = getTeamId(req);
        const p = store.payrolls.find((x) => x.id === Number(req.params.payroll) && Number(x.team_id) === teamId);
        if (p) {
            const teamAccounts = store.forTeam(store.financialAccounts, teamId);
            const acc = teamAccounts.find((a) => a.id === Number(req.body.financial_account_id)) || teamAccounts[0] || null;
            p.status = 'paid';
            p.paid_at = store.todayStr();
            p.financial_account_id = acc?.id || null;
            if (acc) acc.current_balance = Math.max(0, acc.current_balance - Number(p.net_salary || 0));
        }
        return inertiaRedirect(req, res, '/payroll', { success: 'Salary marked paid.' });
    });

    router.delete('/payroll/:payroll', (req, res) => {
        const teamId = getTeamId(req);
        const idx = store.payrolls.findIndex((x) => x.id === Number(req.params.payroll) && Number(x.team_id) === teamId);
        if (idx >= 0) store.payrolls.splice(idx, 1);
        return inertiaRedirect(req, res, '/payroll', { success: 'Payroll entry removed.' });
    });

    router.get('/payroll/:payroll/pdf', (req, res) => {
        const teamId = getTeamId(req);
        const p = store.payrolls.find((x) => x.id === Number(req.params.payroll) && Number(x.team_id) === teamId);
        if (!p) return res.status(404).send('Not found');
        const emp = store.forTeam(store.employees, teamId).find((e) => e.id === p.employee_id) || null;
        const team = req.currentTeam || {};
        const brandName = team.name || store.siteSettings?.brand_name || 'RetailCore';
        const sym = team.currency_symbol || '৳';
        const basicSalary = Number(p.basic_salary ?? emp?.salary ?? p.net_salary ?? 0);
        const allowances = Number(p.allowances || p.bonus || 0);
        const deductions = Number(p.deductions || 0);
        const netSalary = Number(p.net_salary || 0);
        return res.send(
            renderModernVoucherHtml({
                documentType: 'Employee Salary Voucher',
                documentNo: `PAY-${p.month || ''}-${p.id}`,
                status: p.status || 'PAID',
                issueDate: p.paid_at || store.todayStr(),
                company: {
                    name: brandName,
                    legal_name: team.legal_name || brandName,
                    address: team.address || '',
                    phone: team.phone || '',
                    email: team.email || '',
                    bin_number: team.bin_number || team.tax_id || '',
                    logo_url: team.logo_url || null,
                    invoice_footer: team.invoice_footer || '',
                    currency_symbol: sym,
                },
                partyTitle: 'Employee Details',
                party: {
                    name: emp?.name || 'Staff Member',
                    code: emp?.employee_code || '',
                    phone: emp?.phone || '',
                    email: emp?.email || '',
                },
                metaTitle: 'Employment Info',
                metaRows: [
                    { label: 'Department', value: emp?.department || 'General' },
                    { label: 'Designation', value: emp?.designation || 'Staff' },
                ],
                paymentTitle: 'Pay Period',
                paymentRows: [
                    { label: 'Salary Month', value: p.month || '—', mono: true },
                    { label: 'Disbursement Status', value: String(p.status || 'PAID').toUpperCase() },
                ],
                priceColumnLabel: 'Amount',
                rows: [
                    { name: 'Basic Salary', size_style: p.month || '', qty: 1, unit: 'MO', price: basicSalary, total: basicSalary },
                    ...(allowances > 0
                        ? [{ name: 'Allowances & Bonus', size_style: '', qty: 1, unit: 'MO', price: allowances, total: allowances }]
                        : []),
                ],
                summaryLines: [
                    { label: 'Gross Earnings', amount: basicSalary + allowances },
                    ...(deductions > 0 ? [{ label: 'Deductions (-)', value: `-${fmtMoney(deductions, sym)}`, type: 'discount' }] : []),
                    { label: 'Net Payable Salary', amount: netSalary, type: 'subtotal' },
                ],
                wordsAmount: netSalary,
                wordsLabel: 'Net Salary in Words',
                notes: 'Computer-generated salary disbursement voucher.',
                signatures: ['HR / Payroll Officer', 'Finance Director', 'Employee Signature'],
                autoPrint: req.query.print === '1',
            })
        );
    });

    // ==================== BANK & EXPENSES ====================
    router.get('/accounting/bank-accounts', (req, res) => {
        const teamId = getTeamId(req);
        if (!teamId) return res.redirect('/admin');
        const teamAccounts = store.forTeam(store.financialAccounts, teamId);
        return renderInertia(req, res, 'Accounting/BankAccounts/Index', {
            page_title: 'Bank & MFS Accounts',
            accounts: teamAccounts,
            metrics: {
                total_accounts: teamAccounts.length,
                total_balance: teamAccounts.reduce((s, a) => s + Number(a.current_balance || 0), 0),
                cash_balance: teamAccounts.filter((a) => a.type === 'cash').reduce((s, a) => s + Number(a.current_balance || 0), 0),
                bank_balance: teamAccounts.filter((a) => a.type === 'bank').reduce((s, a) => s + Number(a.current_balance || 0), 0),
                mfs_balance: teamAccounts.filter((a) => a.type === 'mfs').reduce((s, a) => s + Number(a.current_balance || 0), 0),
            },
            filters: { search: req.query.search || '' },
        });
    });

    router.post('/accounting/bank-accounts', (req, res) => {
        const teamId = getTeamId(req);
        if (!teamId) return inertiaRedirect(req, res, '/admin', { error: 'No active workspace.' });
        const teamAccounts = store.forTeam(store.financialAccounts, teamId);
        store.financialAccounts.push({
            id: store.genId(),
            team_id: teamId,
            name: String(req.body.name || 'New Account'),
            type: req.body.type || 'bank',
            institution_name: req.body.institution_name || '',
            account_number: req.body.account_number || '',
            current_balance: Number(req.body.opening_balance ?? req.body.current_balance ?? 0),
            is_default: teamAccounts.length === 0,
            is_active: true,
        });
        return inertiaRedirect(req, res, '/accounting/bank-accounts', { success: 'Financial account added.' });
    });

    router.put('/accounting/bank-accounts/:account', (req, res) => {
        const teamId = getTeamId(req);
        const a = store.financialAccounts.find((x) => x.id === Number(req.params.account) && Number(x.team_id) === teamId);
        if (a) {
            const { id: _id, team_id: _tid, ...safeFields } = req.body || {};
            Object.assign(a, safeFields);
        }
        return inertiaRedirect(req, res, '/accounting/bank-accounts', { success: 'Account updated.' });
    });

    router.post('/accounting/bank-accounts/:account/toggle-active', (req, res) => {
        const teamId = getTeamId(req);
        const a = store.financialAccounts.find((x) => x.id === Number(req.params.account) && Number(x.team_id) === teamId);
        if (a) a.is_active = !a.is_active;
        return inertiaRedirect(req, res, '/accounting/bank-accounts', { success: 'Account status toggled.' });
    });

    router.post('/accounting/bank-accounts/:account/set-default', (req, res) => {
        const teamId = getTeamId(req);
        const id = Number(req.params.account);
        const target = store.financialAccounts.find((a) => a.id === id && Number(a.team_id) === teamId);
        if (target) {
            store.financialAccounts.filter((a) => Number(a.team_id) === teamId).forEach((a) => (a.is_default = a.id === id));
        }
        return inertiaRedirect(req, res, '/accounting/bank-accounts', { success: 'Default account updated.' });
    });

    router.delete('/accounting/bank-accounts/:account', (req, res) => {
        const teamId = getTeamId(req);
        const idx = store.financialAccounts.findIndex((x) => x.id === Number(req.params.account) && Number(x.team_id) === teamId);
        if (idx >= 0) store.financialAccounts.splice(idx, 1);
        return inertiaRedirect(req, res, '/accounting/bank-accounts', { success: 'Account deleted.' });
    });

    router.get('/expenses', (req, res) => {
        const teamId = getTeamId(req);
        if (!teamId) return res.redirect('/admin');
        const teamExpCats = store.forTeam(store.expenseCategories, teamId);
        const teamEmps = store.forTeam(store.employees, teamId);
        const teamAccounts = store.forTeam(store.financialAccounts, teamId);

        const list = store.forTeam(store.expenses, teamId).map((ex) => ({
            ...ex,
            category: teamExpCats.find((c) => c.id === ex.expense_category_id) || null,
            employee: teamEmps.find((e) => e.id === ex.employee_id) || null,
            financial_account: teamAccounts.find((a) => a.id === ex.financial_account_id) || null,
        }));
        return renderInertia(req, res, 'Accounting/Expenses/Index', {
            page_title: 'Daily Expenses',
            expenses: store.paginate(list, req.query.page, 15, '/expenses', req.query),
            metrics: {
                total_expenses: list.reduce((s, e) => s + Number(e.amount || 0), 0),
                count: list.length,
            },
            categories: teamExpCats,
            employees: teamEmps,
            financialAccounts: teamAccounts,
            filters: { search: req.query.search || '' },
        });
    });

    router.post('/expenses', (req, res) => {
        const teamId = getTeamId(req);
        if (!teamId) return inertiaRedirect(req, res, '/admin', { error: 'No active workspace.' });
        const amt = Number(req.body.amount || 0);
        const teamExpCats = store.forTeam(store.expenseCategories, teamId);
        const teamEmps = store.forTeam(store.employees, teamId);
        const teamAccounts = store.forTeam(store.financialAccounts, teamId);

        const cat = teamExpCats.find((c) => c.id === Number(req.body.expense_category_id)) || teamExpCats[0] || null;
        const emp = req.body.employee_id ? teamEmps.find((e) => e.id === Number(req.body.employee_id)) : null;
        const acc = req.body.financial_account_id ? teamAccounts.find((a) => a.id === Number(req.body.financial_account_id)) : teamAccounts[0] || null;

        store.expenses.push({
            id: store.genId(),
            team_id: teamId,
            expense_category_id: cat?.id || null,
            employee_id: emp?.id || null,
            financial_account_id: acc?.id || null,
            title: String(req.body.title || 'Business Expense'),
            amount: amt,
            expense_date: req.body.expense_date || store.todayStr(),
            reference: req.body.reference || '',
            notes: req.body.notes || '',
        });
        if (acc && amt > 0) acc.current_balance = Math.max(0, acc.current_balance - amt);
        return inertiaRedirect(req, res, '/expenses', { success: 'Expense recorded.' });
    });

    router.delete('/expenses/:expense', (req, res) => {
        const teamId = getTeamId(req);
        const idx = store.expenses.findIndex((x) => x.id === Number(req.params.expense) && Number(x.team_id) === teamId);
        if (idx >= 0) store.expenses.splice(idx, 1);
        return inertiaRedirect(req, res, '/expenses', { success: 'Expense deleted.' });
    });

    router.post('/expense-categories', (req, res) => {
        const teamId = getTeamId(req);
        if (!teamId) return inertiaRedirect(req, res, '/admin', { error: 'No active workspace.' });
        store.expenseCategories.push({
            id: store.genId(),
            team_id: teamId,
            name: String(req.body.name || 'Category'),
            description: req.body.description || '',
        });
        return inertiaRedirect(req, res, '/expenses', { success: 'Expense category created.' });
    });

    router.delete('/expense-categories/:expenseCategory', (req, res) => {
        const teamId = getTeamId(req);
        const idx = store.expenseCategories.findIndex((x) => x.id === Number(req.params.expenseCategory) && Number(x.team_id) === teamId);
        if (idx >= 0) store.expenseCategories.splice(idx, 1);
        return inertiaRedirect(req, res, '/expenses', { success: 'Expense category deleted.' });
    });

    // ==================== DOUBLE-ENTRY ACCOUNTING ====================
    router.get('/accounting/accounts', (req, res) => {
        const teamId = getTeamId(req);
        if (!teamId) return res.redirect('/admin');
        const teamCoa = store.forTeam(store.chartOfAccounts, teamId).map((a) => ({
            ...a,
            account_code: a.account_code || a.code,
        }));
        return renderInertia(req, res, 'Accounting/Accounts/Index', {
            page_title: 'Chart of Accounts',
            accounts: store.paginate(teamCoa, req.query.page, 50, '/accounting/accounts', req.query),
            metrics: {
                total_accounts: teamCoa.length,
                total_assets: teamCoa.filter((a) => a.type === 'asset').reduce((s, a) => s + Number(a.balance || 0), 0),
                total_liabilities: teamCoa.filter((a) => a.type === 'liability').reduce((s, a) => s + Number(a.balance || 0), 0),
                total_equity: teamCoa.filter((a) => a.type === 'equity').reduce((s, a) => s + Number(a.balance || 0), 0),
            },
            filters: { search: req.query.search || '' },
        });
    });

    router.post('/accounting/accounts/initialize', (req, res) => {
        const teamId = getTeamId(req);
        if (teamId) {
            store.initializeChartOfAccountsForTeam(teamId);
        }
        return inertiaRedirect(req, res, '/accounting/accounts', { success: 'Standard Chart of Accounts initialized for your workspace.' });
    });

    router.post('/accounting/accounts', (req, res) => {
        const teamId = getTeamId(req);
        if (!teamId) return inertiaRedirect(req, res, '/admin', { error: 'No active workspace.' });
        const accCode = String(req.body.account_code || req.body.code || '9000');
        store.chartOfAccounts.push({
            id: store.genId(),
            team_id: teamId,
            code: accCode,
            account_code: accCode,
            name: String(req.body.name || 'Custom Account'),
            type: req.body.type || 'expense',
            normal_balance: ['asset', 'expense'].includes(req.body.type) ? 'debit' : 'credit',
            balance: Number(req.body.balance || 0),
            is_system: false,
            is_active: true,
        });
        return inertiaRedirect(req, res, '/accounting/accounts', { success: 'Account added.' });
    });

    router.put('/accounting/accounts/:account', (req, res) => {
        const teamId = getTeamId(req);
        const a = store.chartOfAccounts.find((x) => x.id === Number(req.params.account) && Number(x.team_id) === teamId);
        if (a) {
            const { id: _id, team_id: _tid, ...safeFields } = req.body || {};
            Object.assign(a, safeFields);
        }
        return inertiaRedirect(req, res, '/accounting/accounts', { success: 'Account updated.' });
    });

    router.delete('/accounting/accounts/:account', (req, res) => {
        const teamId = getTeamId(req);
        const idx = store.chartOfAccounts.findIndex((x) => x.id === Number(req.params.account) && Number(x.team_id) === teamId);
        if (idx >= 0) store.chartOfAccounts.splice(idx, 1);
        return inertiaRedirect(req, res, '/accounting/accounts', { success: 'Account deleted.' });
    });

    router.get('/accounting/journal', (req, res) => {
        const teamId = getTeamId(req);
        if (!teamId) return res.redirect('/admin');
        const teamEntries = store.forTeam(store.journalEntries, teamId);
        return renderInertia(req, res, 'Accounting/Journal/Index', {
            page_title: 'Journal Entries',
            entries: store.paginate([...teamEntries].reverse(), req.query.page, 15, '/accounting/journal', req.query),
            metrics: {
                total_entries: teamEntries.length,
                total_volume: teamEntries.reduce((s, j) => s + Number(j.total_debit || 0), 0),
            },
            filters: { search: req.query.search || '' },
        });
    });

    router.get('/accounting/journal/create', (req, res) => {
        const teamId = getTeamId(req);
        if (!teamId) return res.redirect('/admin');
        return renderInertia(req, res, 'Accounting/Journal/Create', {
            page_title: 'Create Journal Entry',
            accounts: store.forTeam(store.chartOfAccounts, teamId).map((a) => ({ ...a, account_code: a.account_code || a.code })),
            fiscalYears: [{ id: 1, name: `FY ${new Date().getFullYear()}`, is_active: true }],
            todayDate: store.todayStr(),
        });
    });

    router.post('/accounting/journal', (req, res) => {
        const teamId = getTeamId(req);
        if (!teamId) return inertiaRedirect(req, res, '/admin', { error: 'No active workspace.' });
        const teamCoa = store.forTeam(store.chartOfAccounts, teamId);
        const teamEntries = store.forTeam(store.journalEntries, teamId);

        const lines = Array.isArray(req.body.lines) ? req.body.lines : [];
        let totalDebit = 0;
        let totalCredit = 0;
        const hydratedLines = lines.map((l) => {
            const acc = teamCoa.find((a) => a.id === Number(l.account_id));
            const debit = Number(l.debit || 0);
            const credit = Number(l.credit || 0);
            totalDebit += debit;
            totalCredit += credit;
            return {
                id: store.genId(),
                account_id: acc ? acc.id : Number(l.account_id),
                account_code: acc?.account_code || acc?.code || '',
                account_name: acc?.name || 'Account',
                debit,
                credit,
                memo: l.memo || '',
            };
        });
        store.journalEntries.push({
            id: store.genId(),
            team_id: teamId,
            entry_number: `JE-${new Date().getFullYear()}-${String(teamEntries.length + 1).padStart(3, '0')}`,
            entry_date: req.body.entry_date || store.todayStr(),
            reference: req.body.reference || '',
            description: req.body.description || 'Manual Journal Entry',
            status: 'posted',
            total_debit: totalDebit,
            total_credit: totalCredit,
            lines: hydratedLines,
        });
        return inertiaRedirect(req, res, '/accounting/journal', { success: 'Journal entry posted.' });
    });

    router.get('/accounting/journal/:entry', (req, res) => {
        const teamId = getTeamId(req);
        const entry = store.journalEntries.find((j) => j.id === Number(req.params.entry) && Number(j.team_id) === teamId);
        if (!entry) return res.redirect('/accounting/journal');
        return renderInertia(req, res, 'Accounting/Journal/Show', {
            page_title: `Journal ${entry.entry_number}`,
            entry,
        });
    });

    // Financial Reports
    router.get('/accounting/reports/trial-balance', (req, res) => {
        const teamId = getTeamId(req);
        if (!teamId) return res.redirect('/admin');
        const rows = store.forTeam(store.chartOfAccounts, teamId).map((a) => ({
            id: a.id,
            code: a.code || a.account_code,
            name: a.name,
            type: a.type,
            debit: a.normal_balance === 'debit' ? Number(a.balance || 0) : 0,
            credit: a.normal_balance === 'credit' ? Number(a.balance || 0) : 0,
        }));
        const totalDebit = rows.reduce((s, r) => s + r.debit, 0);
        const totalCredit = rows.reduce((s, r) => s + r.credit, 0);
        return renderInertia(req, res, 'Accounting/Reports/TrialBalance', {
            page_title: 'Trial Balance',
            report: {
                as_of_date: req.query.as_of_date || store.todayStr(),
                rows,
                total_debit: totalDebit,
                total_credit: totalCredit,
                is_balanced: Math.abs(totalDebit - totalCredit) < 0.01,
            },
        });
    });

    router.get('/accounting/reports/profit-loss', (req, res) => {
        const teamId = getTeamId(req);
        if (!teamId) return res.redirect('/admin');
        const teamCoa = store.forTeam(store.chartOfAccounts, teamId);
        const revAccounts = teamCoa.filter((a) => a.type === 'revenue').map((a) => ({ ...a, amount: Number(a.balance || 0) }));
        const expAccounts = teamCoa.filter((a) => a.type === 'expense').map((a) => ({ ...a, amount: Number(a.balance || 0) }));
        const totalRevenue = revAccounts.reduce((s, a) => s + a.amount, 0);
        const totalExpenses = expAccounts.reduce((s, a) => s + a.amount, 0);
        return renderInertia(req, res, 'Accounting/Reports/ProfitAndLoss', {
            page_title: 'Profit & Loss Statement',
            report: {
                start_date: req.query.start_date || new Date(new Date().getFullYear(), 0, 1).toISOString().slice(0, 10),
                end_date: req.query.end_date || store.todayStr(),
                revenue_accounts: revAccounts,
                revenue_rows: revAccounts,
                expense_accounts: expAccounts,
                expense_rows: expAccounts,
                total_revenue: totalRevenue,
                total_expenses: totalExpenses,
                net_income: totalRevenue - totalExpenses,
            },
        });
    });

    router.get('/accounting/reports/balance-sheet', (req, res) => {
        const teamId = getTeamId(req);
        if (!teamId) return res.redirect('/admin');
        const teamCoa = store.forTeam(store.chartOfAccounts, teamId);
        const assets = teamCoa.filter((a) => a.type === 'asset').map((a) => ({ ...a, amount: Number(a.balance || 0) }));
        const liabilities = teamCoa.filter((a) => a.type === 'liability').map((a) => ({ ...a, amount: Number(a.balance || 0) }));
        const equity = teamCoa.filter((a) => a.type === 'equity').map((a) => ({ ...a, amount: Number(a.balance || 0) }));
        const totalAssets = assets.reduce((s, a) => s + a.amount, 0);
        const totalLiabilities = liabilities.reduce((s, a) => s + a.amount, 0);
        const netIncome =
            teamCoa.filter((a) => a.type === 'revenue').reduce((s, a) => s + Number(a.balance || 0), 0) -
            teamCoa.filter((a) => a.type === 'expense').reduce((s, a) => s + Number(a.balance || 0), 0);
        const totalEquity = equity.reduce((s, a) => s + a.amount, 0) + netIncome;

        return renderInertia(req, res, 'Accounting/Reports/BalanceSheet', {
            page_title: 'Balance Sheet',
            report: {
                as_of_date: req.query.as_of_date || store.todayStr(),
                asset_accounts: assets,
                asset_rows: assets,
                liability_accounts: liabilities,
                liability_rows: liabilities,
                equity_accounts: equity,
                equity_rows: equity,
                total_assets: totalAssets,
                total_liabilities: totalLiabilities,
                total_equity: totalEquity,
                current_period_net_income: netIncome,
                is_balanced: Math.abs(totalAssets - (totalLiabilities + totalEquity)) < 1,
            },
        });
    });

    router.get('/accounting/reports/general-ledger', (req, res) => {
        const teamId = getTeamId(req);
        if (!teamId) return res.redirect('/admin');
        const teamCoa = store.forTeam(store.chartOfAccounts, teamId).map((a) => ({
            ...a,
            account_code: a.account_code || a.code,
        }));
        const teamEntries = store.forTeam(store.journalEntries, teamId);

        const selectedId = req.query.account_id ? Number(req.query.account_id) : teamCoa[0]?.id || null;
        const acc = selectedId ? teamCoa.find((a) => a.id === selectedId) || teamCoa[0] || null : teamCoa[0] || null;

        if (!acc) {
            return renderInertia(req, res, 'Accounting/Reports/GeneralLedger', {
                page_title: 'General Ledger',
                accounts: [],
                selectedAccountId: null,
                ledger: null,
                filters: { account_id: null },
            });
        }

        const txs = [];
        let running = 0;
        teamEntries.forEach((je) => {
            (je.lines || [])
                .filter((l) => l.account_id === acc.id)
                .forEach((l) => {
                    const debit = Number(l.debit || 0);
                    const credit = Number(l.credit || 0);
                    running += acc.normal_balance === 'debit' ? debit - credit : credit - debit;
                    txs.push({
                        id: l.id,
                        line_id: l.id,
                        journal_entry_id: je.id,
                        date: je.entry_date,
                        entry_number: je.entry_number,
                        narration: je.description,
                        description: je.description,
                        memo: l.memo,
                        debit,
                        credit,
                        running_balance: running,
                    });
                });
        });

        return renderInertia(req, res, 'Accounting/Reports/GeneralLedger', {
            page_title: 'General Ledger',
            accounts: teamCoa,
            selectedAccountId: acc.id,
            ledger: {
                account: acc,
                opening_balance: 0,
                transactions: txs,
                total_debits: txs.reduce((s, t) => s + t.debit, 0),
                total_credits: txs.reduce((s, t) => s + t.credit, 0),
                closing_balance: Number(acc.balance || 0),
            },
            filters: { account_id: acc.id },
        });
    });

    router.get('/accounting/reconciliation', (req, res) => {
        const teamId = getTeamId(req);
        if (!teamId) return res.redirect('/admin');
        const bankAccounts = store.forTeam(store.financialAccounts, teamId).filter((a) => a.type === 'bank' || a.type === 'mfs');
        const history = store.forTeam(store.reconciliations, teamId);
        return renderInertia(req, res, 'Accounting/Reconciliation/Index', {
            page_title: 'Bank Reconciliation',
            bankAccounts,
            selectedAccountId: bankAccounts[0]?.id || null,
            reconciliationDate: store.todayStr(),
            history: store.paginate(history, req.query.page, 15, '/accounting/reconciliation', req.query),
        });
    });

    router.post('/accounting/reconciliation', (req, res) => {
        const teamId = getTeamId(req);
        if (!teamId) return inertiaRedirect(req, res, '/admin', { error: 'No active workspace.' });
        const accId = Number(req.body.financial_account_id || req.body.chart_of_account_id);
        const acc = store.forTeam(store.financialAccounts, teamId).find((a) => a.id === accId) || null;
        const stmtBal = Number(req.body.statement_balance || 0);
        const bookBal = Number(acc?.current_balance || 0);
        store.reconciliations.push({
            id: store.genId(),
            team_id: teamId,
            financial_account_id: acc?.id || null,
            account_name: acc?.name || 'Bank',
            reconciliation_date: req.body.reconciliation_date || store.todayStr(),
            statement_balance: stmtBal,
            book_balance: bookBal,
            difference: stmtBal - bookBal,
            status: Math.abs(stmtBal - bookBal) < 1 ? 'reconciled' : 'discrepancy',
            notes: req.body.notes || '',
        });
        return inertiaRedirect(req, res, '/accounting/reconciliation', { success: 'Reconciliation saved.' });
    });

    router.get(['/accounting/reports/trial-balance/pdf', '/accounting/reports/profit-loss/pdf', '/accounting/reports/balance-sheet/pdf'], (req, res) => {
        return res.send(`<html><body style="font-family:sans-serif;padding:32px;"><h2>Financial Report Export</h2><p>Generated on ${store.todayStr()}</p><button onclick="window.print()">Print / Save PDF</button></body></html>`);
    });

    // ==================== REPORTS & VALUATION ====================
    router.get('/reports', (req, res) => {
        const teamId = getTeamId(req);
        if (!teamId) return res.redirect('/admin');
        const team = req.currentTeam;

        const teamProducts = store.forTeam(store.products, teamId);
        const teamCategories = store.forTeam(store.categories, teamId);
        const teamWarehouses = store.forTeam(store.warehouses, teamId);
        const teamStockLevels = store.forTeam(store.stockLevels, teamId);
        const teamStockMovements = store.forTeam(store.stockMovements, teamId);
        const teamSalesOrders = store.forTeam(store.salesOrders, teamId);
        const teamPurchaseOrders = store.forTeam(store.purchaseOrders, teamId);
        const teamExpenses = store.forTeam(store.expenses, teamId);

        const hydratedProducts = teamProducts.map(store.hydrateProduct);
        const totalCost = hydratedProducts.reduce((s, p) => s + p.total_stock * p.cost_price, 0);
        const totalRetail = hydratedProducts.reduce((s, p) => s + p.total_stock * p.selling_price, 0);
        const totalUnits = hydratedProducts.reduce((s, p) => s + p.total_stock, 0);
        const potentialProfit = totalRetail - totalCost;
        const marginPercent = totalRetail > 0 ? ((potentialProfit / totalRetail) * 100).toFixed(1) : 0;

        const categoryBreakdown = teamCategories.map((c) => {
            const prods = hydratedProducts.filter((p) => p.category_id === c.id);
            const cost = prods.reduce((s, p) => s + p.total_stock * p.cost_price, 0);
            const retail = prods.reduce((s, p) => s + p.total_stock * p.selling_price, 0);
            return { id: c.id, name: c.name, units: prods.reduce((s, p) => s + p.total_stock, 0), cost_value: cost, retail_value: retail };
        });

        const warehouseBreakdown = teamWarehouses.map((w) => {
            const lvls = teamStockLevels.filter((sl) => sl.warehouse_id === w.id);
            const units = lvls.reduce((s, sl) => s + Number(sl.quantity || 0), 0);
            const costVal = lvls.reduce((s, sl) => s + Number(sl.quantity || 0) * Number(store.getProduct(sl.product_id, teamId)?.cost_price || 0), 0);
            const retailVal = lvls.reduce((s, sl) => s + Number(sl.quantity || 0) * Number(store.getProduct(sl.product_id, teamId)?.selling_price || 0), 0);
            return { id: w.id, name: w.name, code: w.code, units, cost_value: costVal, retail_value: retailVal };
        });

        const movements = [...teamStockMovements].reverse().map(store.hydrateStockMovement);

        const today = store.todayStr();
        const soonDate = new Date(Date.now() + 30 * 86400000).toISOString().slice(0, 10);
        const expiredCount = teamStockLevels.filter((sl) => sl.expiry_date && sl.expiry_date < today).length;
        const expiringSoonCount = teamStockLevels.filter((sl) => sl.expiry_date && sl.expiry_date >= today && sl.expiry_date <= soonDate).length;

        // Compute real profitability from team's sales orders
        const soldStatsByProduct = new Map();
        teamSalesOrders
            .filter((so) => so.status !== 'cancelled')
            .forEach((so) => {
                (so.items || []).forEach((it) => {
                    const pid = Number(it.product_id);
                    const qty = Number(it.quantity || 0);
                    const rev = Number(it.total_price ?? qty * Number(it.unit_price || 0));
                    const prev = soldStatsByProduct.get(pid) || { units_sold: 0, revenue: 0 };
                    prev.units_sold += qty;
                    prev.revenue += rev;
                    soldStatsByProduct.set(pid, prev);
                });
            });

        const profitabilityItems = hydratedProducts.map((p) => {
            const stats = soldStatsByProduct.get(p.id) || { units_sold: 0, revenue: 0 };
            const cogs = stats.units_sold * p.cost_price;
            const profit = stats.revenue - cogs;
            const margin = stats.revenue > 0 ? ((profit / stats.revenue) * 100).toFixed(1) : '0.0';
            return {
                ...p,
                units_sold: stats.units_sold,
                revenue: stats.revenue,
                cogs,
                profit,
                margin,
            };
        });
        const totalProfitRevenue = profitabilityItems.reduce((s, p) => s + p.revenue, 0);
        const totalProfitNet = profitabilityItems.reduce((s, p) => s + p.profit, 0);

        return renderInertia(req, res, 'Reports/Index', {
            currencySymbol: team?.currency_symbol || '৳',
            activeTab: req.query.tab || 'valuation',
            filters: { tab: req.query.tab || 'valuation', ...req.query },
            warehouses: teamWarehouses,
            categories: teamCategories,
            valuation: {
                total_cost: totalCost,
                total_retail: totalRetail,
                total_units: totalUnits,
                potential_profit: potentialProfit,
                margin_percent: marginPercent,
                category_breakdown: categoryBreakdown,
                warehouse_breakdown: warehouseBreakdown,
            },
            lowStockItems: hydratedProducts.filter((p) => p.total_stock <= p.reorder_level),
            movements: store.paginate(movements, req.query.page, 15, '/reports', req.query),
            expiryData: {
                items: [],
                summary: {
                    expired: expiredCount,
                    expiring_soon: expiringSoonCount,
                    healthy: Math.max(0, hydratedProducts.length - expiredCount - expiringSoonCount),
                },
            },
            agingData: {
                items: hydratedProducts.map((p) => ({ ...p, age_days: 14, bracket: '0-30 Days', valuation: p.total_stock * p.cost_price })),
                summary: { fresh: totalCost, slow: 0, dead: 0 },
            },
            profitabilityData: {
                items: profitabilityItems,
                summary: { total_revenue: totalProfitRevenue, total_profit: totalProfitNet },
            },
            financialSummary: {
                summary: {
                    total_sales: teamSalesOrders.reduce((s, o) => s + Number(o.total_amount || 0), 0),
                    total_purchases: teamPurchaseOrders.reduce((s, o) => s + Number(o.total_amount || 0), 0),
                    total_expenses: teamExpenses.reduce((s, e) => s + Number(e.amount || 0), 0),
                },
                by_category: categoryBreakdown,
                recent_sales: teamSalesOrders.map(store.hydrateSalesOrder),
                recent_purchases: teamPurchaseOrders.map(store.hydratePurchaseOrder),
                recent_expenses: teamExpenses,
                sales_list: teamSalesOrders.map(store.hydrateSalesOrder),
                purchases_list: teamPurchaseOrders.map(store.hydratePurchaseOrder),
                expenses_list: teamExpenses,
            },
        });
    });

    router.get(['/reports/pdf', '/reports/excel'], (req, res) => {
        return res.send(`<html><body style="font-family:sans-serif;padding:32px;"><h2>Inventory Valuation Report</h2><p>Generated on ${store.todayStr()}</p><button onclick="window.print()">Print / Save PDF</button></body></html>`);
    });

    // ==================== TENANT SETTINGS & SUBSCRIPTION ====================
    router.get('/settings/company', (req, res) => {
        const team = req.currentTeam;
        if (!team) return res.redirect('/admin');
        return renderInertia(req, res, 'Settings/Company', {
            settings: {
                name: team.name || '',
                legal_name: team.legal_name ?? team.name ?? '',
                company: team.name || '',
                email: team.company_email || '',
                phone: team.company_phone || '',
                address_line1: team.company_address || '',
                address_line2: team.address_line2 || '',
                city: team.city ?? 'Dhaka',
                state: team.state ?? 'Dhaka Division',
                postal_code: team.postal_code ?? '',
                country: team.country ?? 'Bangladesh',
                tax_id: team.tax_id || '',
                currency_symbol: team.currency_symbol || '৳',
                currency_code: team.currency_code || 'BDT',
                invoice_prefix: team.invoice_prefix || 'INV-',
                po_prefix: team.po_prefix || 'PO-',
                invoice_bg_path: team.invoice_bg_path || null,
                invoice_bg_url: team.invoice_bg_url || null,
                report_bg_path: team.report_bg_path || null,
                report_bg_url: team.report_bg_url || null,
                invoice_margin_top: Number(team.invoice_margin_top ?? 48),
                invoice_margin_bottom: Number(team.invoice_margin_bottom ?? 25),
                report_margin_top: Number(team.report_margin_top ?? 42),
                report_margin_bottom: Number(team.report_margin_bottom ?? 25),
            },
            previewToken: createCompanyPreviewToken(req.currentUser?.id, team.id),
        });
    });

    const updateCompany = (req, res) => {
        const team = req.currentTeam;
        if (!team) return inertiaRedirect(req, res, '/admin', { error: 'No active workspace.' });
        const body = req.body || {};

        if (body.name !== undefined && String(body.name).trim()) {
            team.name = String(body.name).trim();
        }
        if (body.legal_name !== undefined) team.legal_name = String(body.legal_name).trim();
        if (body.email !== undefined) team.company_email = String(body.email).trim();
        if (body.phone !== undefined) team.company_phone = String(body.phone).trim();
        if (body.tax_id !== undefined) team.tax_id = String(body.tax_id).trim();
        if (body.address_line1 !== undefined) team.company_address = String(body.address_line1).trim();
        if (body.address_line2 !== undefined) team.address_line2 = String(body.address_line2).trim();
        if (body.city !== undefined) team.city = String(body.city).trim();
        if (body.state !== undefined) team.state = String(body.state).trim();
        if (body.postal_code !== undefined) team.postal_code = String(body.postal_code).trim();
        if (body.country !== undefined) team.country = String(body.country).trim();
        if (body.currency_symbol !== undefined && String(body.currency_symbol).trim()) {
            team.currency_symbol = String(body.currency_symbol).trim();
        }
        if (body.currency_code !== undefined && String(body.currency_code).trim()) {
            team.currency_code = String(body.currency_code).trim().toUpperCase();
        }
        if (body.invoice_prefix !== undefined && String(body.invoice_prefix).trim()) {
            team.invoice_prefix = String(body.invoice_prefix).trim();
        }
        if (body.po_prefix !== undefined && String(body.po_prefix).trim()) {
            team.po_prefix = String(body.po_prefix).trim();
        }
        if (body.invoice_margin_top !== undefined && body.invoice_margin_top !== '') {
            team.invoice_margin_top = Math.min(120, Math.max(0, Number(body.invoice_margin_top) || 0));
        }
        if (body.invoice_margin_bottom !== undefined && body.invoice_margin_bottom !== '') {
            team.invoice_margin_bottom = Math.min(80, Math.max(0, Number(body.invoice_margin_bottom) || 0));
        }
        if (body.report_margin_top !== undefined && body.report_margin_top !== '') {
            team.report_margin_top = Math.min(120, Math.max(0, Number(body.report_margin_top) || 0));
        }
        if (body.report_margin_bottom !== undefined && body.report_margin_bottom !== '') {
            team.report_margin_bottom = Math.min(80, Math.max(0, Number(body.report_margin_bottom) || 0));
        }

        const files = Array.isArray(req.files) ? req.files : [];
        const invoiceBgFile = files.find((f) => f.fieldname === 'invoice_bg');
        if (invoiceBgFile) {
            const savedUrl = saveBrandingImageFile(team.id, 'invoice_bg', invoiceBgFile);
            if (savedUrl) {
                removeBrandingImageFile(team.invoice_bg_url);
                team.invoice_bg_path = savedUrl;
                team.invoice_bg_url = savedUrl;
            }
        }
        const reportBgFile = files.find((f) => f.fieldname === 'report_bg');
        if (reportBgFile) {
            const savedUrl = saveBrandingImageFile(team.id, 'report_bg', reportBgFile);
            if (savedUrl) {
                removeBrandingImageFile(team.report_bg_url);
                team.report_bg_path = savedUrl;
                team.report_bg_url = savedUrl;
            }
        }

        store.persist();
        return inertiaRedirect(req, res, '/settings/company', { success: 'Company settings & branding saved.' });
    };
    router.put('/settings/company', updateCompany);
    router.post('/settings/company', updateCompany);

    router.post('/settings/company/remove-invoice-bg', (req, res) => {
        const team = req.currentTeam;
        if (team) {
            removeBrandingImageFile(team.invoice_bg_url);
            team.invoice_bg_path = null;
            team.invoice_bg_url = null;
            store.persist();
        }
        return inertiaRedirect(req, res, '/settings/company', { success: 'Invoice letterhead removed.' });
    });

    router.post('/settings/company/remove-report-bg', (req, res) => {
        const team = req.currentTeam;
        if (team) {
            removeBrandingImageFile(team.report_bg_url);
            team.report_bg_path = null;
            team.report_bg_url = null;
            store.persist();
        }
        return inertiaRedirect(req, res, '/settings/company', { success: 'Report letterhead removed.' });
    });

    // ==================== BANGLADESH VAT & TAX COMPLIANCE ====================
    const DEFAULT_BD_VAT_SLABS = [
        { id: 1, name: 'Standard VAT (General Goods & Services)', code: 'STD-15', vat_rate: 15, sd_rate: 0, rebate_eligible: true, is_active: true, is_system: true },
        { id: 2, name: 'Retail & Local Trading (Truncated)', code: 'RET-5', vat_rate: 5, sd_rate: 0, rebate_eligible: false, is_active: true, is_system: true },
        { id: 3, name: 'Restaurant / Service (Truncated)', code: 'SVC-7.5', vat_rate: 7.5, sd_rate: 0, rebate_eligible: false, is_active: true, is_system: true },
        { id: 4, name: 'Specialized Services (Truncated)', code: 'SPC-10', vat_rate: 10, sd_rate: 0, rebate_eligible: false, is_active: true, is_system: true },
        { id: 5, name: 'Turnover Tax (Tk 50L - 3Cr)', code: 'TOT-4', vat_rate: 4, sd_rate: 0, rebate_eligible: false, is_active: true, is_system: true },
        { id: 6, name: 'Zero-Rated Export / Deemed Export', code: 'EXP-0', vat_rate: 0, sd_rate: 0, rebate_eligible: true, is_active: true, is_system: true },
        { id: 7, name: 'VAT Exempted Essential Goods', code: 'EXM-0', vat_rate: 0, sd_rate: 0, rebate_eligible: false, is_active: true, is_system: true },
    ];

    function getTeamTaxCompliance(team) {
        const existing = team?.tax_compliance && typeof team.tax_compliance === 'object' ? team.tax_compliance : {};
        return {
            vat_registered: existing.vat_registered !== undefined ? Boolean(existing.vat_registered) : true,
            bin_number: String(existing.bin_number ?? team?.tax_id ?? '').trim(),
            etin_number: String(existing.etin_number ?? '').trim(),
            vat_commissionerate: String(existing.vat_commissionerate || 'Customs, Excise & VAT Commissionerate, Dhaka (South)'),
            vat_circle: String(existing.vat_circle || 'Circle-1 (Dhanmondi)'),
            business_category: ['standard_vat', 'truncated_retail', 'turnover_tax', 'exempt'].includes(existing.business_category)
                ? existing.business_category
                : 'standard_vat',
            filing_frequency: ['monthly', 'quarterly'].includes(existing.filing_frequency) ? existing.filing_frequency : 'monthly',
            trade_license_no: String(existing.trade_license_no || '').trim(),
            irc_erc_no: String(existing.irc_erc_no || '').trim(),
            default_vat_rate: Number(existing.default_vat_rate ?? 15),
            default_vat_type: ['exclusive', 'inclusive', 'exempt'].includes(existing.default_vat_type) ? existing.default_vat_type : 'exclusive',
            supplementary_duty_rate: Number(existing.supplementary_duty_rate ?? 0),
            enable_input_tax_rebate: existing.enable_input_tax_rebate !== undefined ? Boolean(existing.enable_input_tax_rebate) : true,
            apply_vds: Boolean(existing.apply_vds),
            default_vds_rate: Number(existing.default_vds_rate ?? 7.5),
            apply_ait: Boolean(existing.apply_ait),
            default_ait_rate: Number(existing.default_ait_rate ?? 5),
            mushak_63_enabled: existing.mushak_63_enabled !== undefined ? Boolean(existing.mushak_63_enabled) : true,
            mushak_63_prefix: String(existing.mushak_63_prefix || 'M63-').trim(),
            mushak_61_tracking: existing.mushak_61_tracking !== undefined ? Boolean(existing.mushak_61_tracking) : true,
            mushak_62_tracking: existing.mushak_62_tracking !== undefined ? Boolean(existing.mushak_62_tracking) : true,
            efd_sdc_enabled: Boolean(existing.efd_sdc_enabled),
            efd_device_id: String(existing.efd_device_id || '').trim(),
            invoice_declaration: String(
                existing.invoice_declaration ||
                    'Certified that the particulars given above are true and correct under the Bangladesh VAT & Supplementary Duty Act, 2012.'
            ),
            vat_slabs:
                Array.isArray(existing.vat_slabs) && existing.vat_slabs.length > 0
                    ? existing.vat_slabs
                    : DEFAULT_BD_VAT_SLABS.map((s) => ({ ...s })),
            treasury_challans: Array.isArray(existing.treasury_challans) ? existing.treasury_challans : [],
        };
    }

    function computeMushakFilingDeadline(periodStr) {
        const match = String(periodStr || '').match(/^(\d{4})-(\d{2})$/);
        const now = new Date();
        const year = match ? Number(match[1]) : now.getFullYear();
        const month = match ? Number(match[2]) : now.getMonth() + 1;
        const nextMonth = month === 12 ? 1 : month + 1;
        const nextYear = month === 12 ? year + 1 : year;
        const monthNames = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
        return `15 ${monthNames[nextMonth - 1]} ${nextYear}`;
    }

    function buildBdTaxComplianceSummary(team, periodParam) {
        const compliance = getTeamTaxCompliance(team);
        const now = new Date();
        const defaultPeriod = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}`;
        const period = /^\d{4}-\d{2}$/.test(String(periodParam || '')) ? String(periodParam) : defaultPeriod;
        const teamId = Number(team.id);

        const defaultRate = compliance.business_category === 'exempt' ? 0 : Number(compliance.default_vat_rate || 0);

        const periodSales = store
            .forTeam(store.salesOrders, teamId)
            .filter((o) => String(o.order_date || o.created_at || '').slice(0, 7) === period && o.status !== 'cancelled')
            .map((o) => {
                const customer = o.customer_id ? store.getCustomer(o.customer_id, teamId) : null;
                const subtotal = Number(o.subtotal ?? o.total_amount ?? 0);
                const explicitTax = Number(o.tax_amount ?? 0);
                const itemsTax = (o.items || []).reduce((sum, it) => {
                    if (Number(it.tax_amount || 0) > 0) return sum + Number(it.tax_amount);
                    const prod = store.getProduct(it.product_id, teamId);
                    const rate = Number(it.tax_rate ?? prod?.tax_rate ?? 0);
                    const lineVal = Number(it.total_price ?? Number(it.quantity || 0) * Number(it.unit_price || 0));
                    if (rate <= 0 || lineVal <= 0) return sum;
                    const tType = String(it.tax_type || prod?.tax_type || compliance.default_vat_type || 'exclusive').toLowerCase();
                    if (tType === 'exempt') return sum;
                    return sum + (tType === 'inclusive' ? (lineVal * rate) / (100 + rate) : (lineVal * rate) / 100);
                }, 0);
                const computedVat =
                    explicitTax > 0
                        ? explicitTax
                        : itemsTax > 0
                        ? Number(itemsTax.toFixed(2))
                        : compliance.default_vat_type === 'inclusive' && defaultRate > 0
                        ? Number(((subtotal * defaultRate) / (100 + defaultRate)).toFixed(2))
                        : compliance.default_vat_type === 'exclusive' && defaultRate > 0
                        ? Number(((subtotal * defaultRate) / 100).toFixed(2))
                        : 0;
                return {
                    id: o.id,
                    date: String(o.order_date || o.created_at || '').slice(0, 10),
                    invoice_no: o.order_number || `${compliance.mushak_63_prefix}${o.id}`,
                    party_name: customer?.name || 'Walk-in Customer',
                    party_bin: customer?.tax_number || 'Unregistered / Retail',
                    taxable_value: subtotal,
                    vat_rate: computedVat > 0 && subtotal > 0 ? Number(((computedVat / subtotal) * 100).toFixed(1)) : defaultRate,
                    vat_amount: computedVat,
                    total_amount: Number(o.total_amount ?? subtotal + computedVat),
                };
            });

        // Product purchases never calculate VAT/Tax for vendors (unit cost only); VAT is tracked for Product Sales -> Govt payable
        const periodPurchases = store
            .forTeam(store.purchaseOrders, teamId)
            .filter((po) => String(po.order_date || po.created_at || '').slice(0, 7) === period && po.status !== 'cancelled')
            .map((po) => {
                const supplier = po.supplier_id ? store.getSupplier(po.supplier_id, teamId) : null;
                const items = Array.isArray(po.items) ? po.items : [];
                const itemsGross = items.reduce((s, it) => s + Number(it.quantity || 0) * Number(it.unit_cost || 0), 0);
                const subtotal = items.length > 0 ? itemsGross : Number(po.subtotal ?? po.total_amount ?? 0);
                const discount = Number(po.discount_amount || 0);
                const charges = Number(po.shipping_cost || 0) + Number(po.other_cost || 0);
                const unitCostTotal = Math.max(0, Number((subtotal - discount + charges).toFixed(2)));
                return {
                    id: po.id,
                    date: String(po.order_date || po.created_at || '').slice(0, 10),
                    invoice_no: po.order_number || `PO-${po.id}`,
                    party_name: supplier?.name || 'Local Supplier',
                    party_bin: supplier?.tax_number || 'N/A',
                    taxable_value: unitCostTotal,
                    vat_rate: 0,
                    vat_amount: 0,
                    total_amount: unitCostTotal,
                };
            });

        const taxableSales = periodSales.reduce((s, r) => s + Number(r.taxable_value || 0), 0);
        const outputVat = periodSales.reduce((s, r) => s + Number(r.vat_amount || 0), 0);
        const taxablePurchases = periodPurchases.reduce((s, r) => s + Number(r.taxable_value || 0), 0);
        const rawInputVat = 0;
        const eligibleInputVat = 0;
        const netVatPayable = Math.max(0, Number(outputVat.toFixed(2)));
        const carryForwardCredit = 0;

        const periodChallans = compliance.treasury_challans.filter((c) => String(c.tax_period || '') === period);
        const challanPaidTotal = periodChallans
            .filter((c) => c.status !== 'pending')
            .reduce((s, c) => s + Number(c.amount || 0), 0);
        const balanceDue = Math.max(0, Number((netVatPayable - challanPaidTotal).toFixed(2)));

        return {
            period,
            filing_deadline: computeMushakFilingDeadline(period),
            taxable_sales: Number(taxableSales.toFixed(2)),
            output_vat: Number(outputVat.toFixed(2)),
            sales_count: periodSales.length,
            taxable_purchases: Number(taxablePurchases.toFixed(2)),
            input_vat: Number(rawInputVat.toFixed(2)),
            eligible_input_vat: Number(eligibleInputVat.toFixed(2)),
            purchases_count: periodPurchases.length,
            net_vat_payable: netVatPayable,
            carry_forward_credit: carryForwardCredit,
            challan_paid_total: Number(challanPaidTotal.toFixed(2)),
            balance_due: balanceDue,
            mushak_61_rows: periodPurchases,
            mushak_62_rows: periodSales,
        };
    }

    router.get('/settings/tax-compliance', (req, res) => {
        const team = req.currentTeam;
        if (!team) return res.redirect('/admin');
        const compliance = getTeamTaxCompliance(team);
        const summary = buildBdTaxComplianceSummary(team, req.query.period);
        return renderInertia(req, res, 'Settings/TaxCompliance', {
            compliance,
            summary,
            company: {
                name: team.legal_name || team.name || 'Company',
                address: team.company_address || '',
                currency_symbol: team.currency_symbol || '৳',
            },
        });
    });

    const updateTaxCompliance = (req, res) => {
        const isJson = !req.headers['x-inertia'] && String(req.headers.accept || '').toLowerCase().includes('application/json');
        const team = req.currentTeam;
        if (!team) {
            if (isJson) return res.status(403).json({ message: 'No active workspace.' });
            return inertiaRedirect(req, res, '/admin', { error: 'No active workspace.' });
        }

        const body = req.body || {};
        const current = getTeamTaxCompliance(team);

        const binClean = body.bin_number !== undefined ? String(body.bin_number || '').trim() : current.bin_number;
        const binDigits = binClean.replace(/[^0-9]/g, '');
        if (binClean && binDigits.length !== 13) {
            const msg = 'Bangladesh NBR BIN must contain exactly 13 digits (e.g., 001234567-0101).';
            if (isJson) return res.status(422).json({ message: msg });
            return inertiaRedirect(req, res, '/settings/tax-compliance', { error: msg });
        }

        const etinClean = body.etin_number !== undefined ? String(body.etin_number || '').trim() : current.etin_number;
        const etinDigits = etinClean.replace(/[^0-9]/g, '');
        if (etinClean && etinDigits.length !== 12) {
            const msg = 'Bangladesh e-TIN must contain exactly 12 digits.';
            if (isJson) return res.status(422).json({ message: msg });
            return inertiaRedirect(req, res, '/settings/tax-compliance', { error: msg });
        }

        const sanitizedSlabs = Array.isArray(body.vat_slabs)
            ? body.vat_slabs
                  .filter((s) => s && String(s.name || '').trim())
                  .map((s, idx) => ({
                      id: Number(s.id) || store.genId() + idx,
                      name: String(s.name).trim(),
                      code: String(s.code || `VAT-${idx + 1}`).trim().toUpperCase(),
                      vat_rate: Math.max(0, Math.min(100, Number(s.vat_rate || 0))),
                      sd_rate: Math.max(0, Math.min(500, Number(s.sd_rate || 0))),
                      rebate_eligible: Boolean(s.rebate_eligible),
                      is_active: s.is_active !== false,
                      is_system: Boolean(s.is_system),
                  }))
            : current.vat_slabs;

        const nextCompliance = {
            ...current,
            vat_registered: body.vat_registered !== undefined ? Boolean(body.vat_registered) : current.vat_registered,
            bin_number: binClean,
            etin_number: etinClean,
            vat_commissionerate:
                body.vat_commissionerate !== undefined ? String(body.vat_commissionerate).trim() : current.vat_commissionerate,
            vat_circle: body.vat_circle !== undefined ? String(body.vat_circle).trim() : current.vat_circle,
            business_category: ['standard_vat', 'truncated_retail', 'turnover_tax', 'exempt'].includes(body.business_category)
                ? body.business_category
                : current.business_category,
            filing_frequency: ['monthly', 'quarterly'].includes(body.filing_frequency)
                ? body.filing_frequency
                : current.filing_frequency,
            trade_license_no: body.trade_license_no !== undefined ? String(body.trade_license_no).trim() : current.trade_license_no,
            irc_erc_no: body.irc_erc_no !== undefined ? String(body.irc_erc_no).trim() : current.irc_erc_no,
            default_vat_rate:
                body.default_vat_rate !== undefined
                    ? Math.max(0, Math.min(100, Number(body.default_vat_rate) || 0))
                    : current.default_vat_rate,
            default_vat_type: ['exclusive', 'inclusive', 'exempt'].includes(body.default_vat_type)
                ? body.default_vat_type
                : current.default_vat_type,
            supplementary_duty_rate:
                body.supplementary_duty_rate !== undefined
                    ? Math.max(0, Math.min(500, Number(body.supplementary_duty_rate) || 0))
                    : current.supplementary_duty_rate,
            enable_input_tax_rebate:
                body.enable_input_tax_rebate !== undefined ? Boolean(body.enable_input_tax_rebate) : current.enable_input_tax_rebate,
            apply_vds: body.apply_vds !== undefined ? Boolean(body.apply_vds) : current.apply_vds,
            default_vds_rate:
                body.default_vds_rate !== undefined
                    ? Math.max(0, Math.min(100, Number(body.default_vds_rate) || 0))
                    : current.default_vds_rate,
            apply_ait: body.apply_ait !== undefined ? Boolean(body.apply_ait) : current.apply_ait,
            default_ait_rate:
                body.default_ait_rate !== undefined
                    ? Math.max(0, Math.min(100, Number(body.default_ait_rate) || 0))
                    : current.default_ait_rate,
            mushak_63_enabled:
                body.mushak_63_enabled !== undefined ? Boolean(body.mushak_63_enabled) : current.mushak_63_enabled,
            mushak_63_prefix:
                body.mushak_63_prefix !== undefined
                    ? String(body.mushak_63_prefix || 'M63-').trim()
                    : current.mushak_63_prefix,
            mushak_61_tracking:
                body.mushak_61_tracking !== undefined ? Boolean(body.mushak_61_tracking) : current.mushak_61_tracking,
            mushak_62_tracking:
                body.mushak_62_tracking !== undefined ? Boolean(body.mushak_62_tracking) : current.mushak_62_tracking,
            efd_sdc_enabled: body.efd_sdc_enabled !== undefined ? Boolean(body.efd_sdc_enabled) : current.efd_sdc_enabled,
            efd_device_id: body.efd_device_id !== undefined ? String(body.efd_device_id).trim() : current.efd_device_id,
            invoice_declaration:
                body.invoice_declaration !== undefined ? String(body.invoice_declaration).trim() : current.invoice_declaration,
            vat_slabs: sanitizedSlabs,
            treasury_challans: current.treasury_challans,
        };

        team.tax_compliance = nextCompliance;
        if (binClean) team.tax_id = binClean;

        const appliedTaxRule = store.getTeamTaxRule(team.id);
        store.forTeam(store.products, team.id).forEach((prod) => {
            const sellingPrice = Number(prod.selling_price ?? prod.unit_price ?? 0);
            const vatCalc = store.computeProductVat(sellingPrice, appliedTaxRule.tax_rate, appliedTaxRule.tax_type);
            prod.tax_rate = appliedTaxRule.tax_rate;
            prod.tax_type = appliedTaxRule.tax_type;
            prod.vat_amount = vatCalc.vat_amount;
            prod.net_price_excl_vat = vatCalc.net_price_excl_vat;
            prod.gross_price_incl_vat = vatCalc.gross_price_incl_vat;
        });

        store.persist();

        const summary = buildBdTaxComplianceSummary(team, req.query.period || body.period);
        if (isJson) {
            return res.json({
                compliance: nextCompliance,
                summary,
                message: 'Bangladesh VAT & Tax Compliance settings saved.',
            });
        }
        return inertiaRedirect(req, res, '/settings/tax-compliance', {
            success: 'Bangladesh VAT & Tax Compliance settings saved.',
        });
    };

    router.put('/settings/tax-compliance', updateTaxCompliance);
    router.post('/settings/tax-compliance', updateTaxCompliance);

    router.post('/settings/tax-compliance/challans', (req, res) => {
        const isJson = !req.headers['x-inertia'] && String(req.headers.accept || '').toLowerCase().includes('application/json');
        const team = req.currentTeam;
        if (!team) {
            if (isJson) return res.status(403).json({ message: 'No active workspace.' });
            return inertiaRedirect(req, res, '/admin', { error: 'No active workspace.' });
        }
        const body = req.body || {};
        const challanNo = String(body.challan_no || '').trim();
        const amount = Number(body.amount || 0);
        if (!challanNo || amount <= 0) {
            const msg = 'Treasury Challan number and a positive deposit amount are required.';
            if (isJson) return res.status(422).json({ message: msg });
            return inertiaRedirect(req, res, '/settings/tax-compliance', { error: msg });
        }

        const compliance = getTeamTaxCompliance(team);
        const now = new Date();
        const defaultPeriod = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}`;
        const entry = {
            id: store.genId(),
            tax_period: /^\d{4}-\d{2}$/.test(String(body.tax_period || '')) ? String(body.tax_period) : defaultPeriod,
            challan_no: challanNo,
            deposit_date: String(body.deposit_date || now.toISOString().slice(0, 10)).slice(0, 10),
            bank_name: String(body.bank_name || 'A-Challan (Sonali Bank / NBR e-Challan)').trim(),
            economic_code: String(body.economic_code || '1/1133/0010/0311 (VAT)').trim(),
            amount: Number(amount.toFixed(2)),
            status: body.status === 'pending' ? 'pending' : 'submitted',
            notes: String(body.notes || '').trim(),
            created_at: now.toISOString(),
        };

        compliance.treasury_challans = [entry, ...compliance.treasury_challans];
        team.tax_compliance = compliance;
        store.persist();

        const summary = buildBdTaxComplianceSummary(team, body.active_period || entry.tax_period);
        if (isJson) {
            return res.status(201).json({
                challan: entry,
                compliance,
                summary,
                message: `Treasury Challan #${entry.challan_no} recorded.`,
            });
        }
        return inertiaRedirect(req, res, '/settings/tax-compliance', {
            success: `Treasury Challan #${entry.challan_no} recorded.`,
        });
    });

    router.delete('/settings/tax-compliance/challans/:challan', (req, res) => {
        const isJson = !req.headers['x-inertia'] && String(req.headers.accept || '').toLowerCase().includes('application/json');
        const team = req.currentTeam;
        if (!team) {
            if (isJson) return res.status(403).json({ message: 'No active workspace.' });
            return inertiaRedirect(req, res, '/admin', { error: 'No active workspace.' });
        }
        const compliance = getTeamTaxCompliance(team);
        const targetId = Number(req.params.challan);
        compliance.treasury_challans = compliance.treasury_challans.filter((c) => Number(c.id) !== targetId);
        team.tax_compliance = compliance;
        store.persist();

        const summary = buildBdTaxComplianceSummary(team, req.query.period);
        if (isJson) {
            return res.json({ compliance, summary, message: 'Treasury Challan removed.' });
        }
        return inertiaRedirect(req, res, '/settings/tax-compliance', { success: 'Treasury Challan removed.' });
    });

    router.get('/settings/tax-compliance/export-mushak', (req, res) => {
        const team = req.currentTeam;
        if (!team) return res.status(403).send('No active workspace.');
        const type = String(req.query.type || 'mushak_62').toLowerCase();
        const summary = buildBdTaxComplianceSummary(team, req.query.period);
        const compliance = getTeamTaxCompliance(team);
        const esc = (v) => `"${String(v ?? '').replace(/"/g, '""')}"`;

        let rows = [];
        let filename = `mushak-${summary.period}.csv`;

        if (type === 'mushak_61') {
            filename = `mushak-6.1-purchase-register-${summary.period}.csv`;
            rows = [
                ['Mushak 6.1 - Purchase Register (Bangladesh NBR)', `BIN: ${compliance.bin_number || 'N/A'}`, `Period: ${summary.period}`],
                ['Date', 'PO / Challan No', 'Supplier Name', 'Supplier BIN/TIN', 'Taxable Value (BDT)', 'VAT Rate (%)', 'Input VAT (BDT)', 'Total (BDT)'],
                ...summary.mushak_61_rows.map((r) => [
                    r.date,
                    esc(r.invoice_no),
                    esc(r.party_name),
                    esc(r.party_bin),
                    r.taxable_value.toFixed(2),
                    r.vat_rate,
                    r.vat_amount.toFixed(2),
                    r.total_amount.toFixed(2),
                ]),
            ];
        } else if (type === 'mushak_91') {
            filename = `mushak-9.1-vat-return-summary-${summary.period}.csv`;
            rows = [
                ['Mushak 9.1 - VAT Return Summary (Bangladesh NBR)', `BIN: ${compliance.bin_number || 'N/A'}`, `Period: ${summary.period}`],
                ['Metric', 'Amount (BDT)'],
                ['Total Taxable Sales', summary.taxable_sales.toFixed(2)],
                ['Total Output VAT (Sales)', summary.output_vat.toFixed(2)],
                ['Total Taxable Purchases', summary.taxable_purchases.toFixed(2)],
                ['Total Input VAT (Purchases)', summary.input_vat.toFixed(2)],
                ['Eligible Input VAT Rebate', summary.eligible_input_vat.toFixed(2)],
                ['Net VAT Payable', summary.net_vat_payable.toFixed(2)],
                ['Treasury Challan Deposited', summary.challan_paid_total.toFixed(2)],
                ['Closing Balance Due', summary.balance_due.toFixed(2)],
                ['Carry Forward Input Credit', summary.carry_forward_credit.toFixed(2)],
            ];
        } else {
            filename = `mushak-6.2-sales-register-${summary.period}.csv`;
            rows = [
                ['Mushak 6.2 - Sales Register (Bangladesh NBR)', `BIN: ${compliance.bin_number || 'N/A'}`, `Period: ${summary.period}`],
                ['Date', 'Mushak 6.3 / Invoice No', 'Customer Name', 'Customer BIN/TIN', 'Taxable Value (BDT)', 'VAT Rate (%)', 'Output VAT (BDT)', 'Total (BDT)'],
                ...summary.mushak_62_rows.map((r) => [
                    r.date,
                    esc(r.invoice_no),
                    esc(r.party_name),
                    esc(r.party_bin),
                    r.taxable_value.toFixed(2),
                    r.vat_rate,
                    r.vat_amount.toFixed(2),
                    r.total_amount.toFixed(2),
                ]),
            ];
        }

        res.setHeader('Content-Type', 'text/csv; charset=utf-8');
        res.setHeader('Content-Disposition', `attachment; filename="${filename}"`);
        return res.send(rows.map((r) => r.join(',')).join('\n'));
    });

    function renderLetterheadPreview(req, res, kind) {
        let team = null;
        if (req.query.pt) {
            const verified = verifyCompanyPreviewToken(req.query.pt, store);
            if (!verified) {
                return res
                    .status(401)
                    .setHeader('Content-Type', 'text/html; charset=utf-8')
                    .send('<html><body style="font-family:sans-serif;padding:32px;text-align:center;"><h3>Preview link expired</h3><p>Please close this tab, refresh Company Settings, and click Preview again.</p></body></html>');
            }
            team = verified.team;
        } else {
            team = req.currentTeam;
            if (!team || !req.currentUser) return res.redirect('/login');
        }

        const isInvoice = kind === 'invoice';
        const bgUrl = isInvoice ? team.invoice_bg_url : team.report_bg_url;
        const marginTop = req.query.margin_top !== undefined
            ? Math.min(120, Math.max(0, Number(req.query.margin_top) || 0))
            : Number(isInvoice ? (team.invoice_margin_top ?? 48) : (team.report_margin_top ?? 42));
        const marginBottom = req.query.margin_bottom !== undefined
            ? Math.min(80, Math.max(0, Number(req.query.margin_bottom) || 0))
            : Number(isInvoice ? (team.invoice_margin_bottom ?? 25) : (team.report_margin_bottom ?? 25));
        const sym = team.currency_symbol || '৳';
        const companyName = team.name || 'Company Name';
        const legalName = team.legal_name && team.legal_name !== team.name ? team.legal_name : '';
        const addressParts = [team.company_address, team.address_line2, team.city, team.state, team.postal_code, team.country].filter(Boolean);
        const prefix = isInvoice ? (team.invoice_prefix || 'INV-') : 'RPT-';
        const today = store.todayStr();
        const autoPrint = req.query.autoprint === '1';

        const sampleBodyHtml = isInvoice
            ? `
            <div class="doc-meta">
                <div>
                    <div class="doc-type">SAMPLE TAX INVOICE</div>
                    <div class="doc-num">${escapeCompanyHtml(prefix)}2026-0001</div>
                </div>
                <div class="right">
                    <div><strong>Date:</strong> ${escapeCompanyHtml(today)}</div>
                    <div><strong>Bill To:</strong> Sample Corporate Client</div>
                </div>
            </div>
            <table>
                <thead>
                    <tr>
                        <th>#</th><th>Item Description</th><th class="center">Qty</th><th class="right">Unit Price</th><th class="right">Total</th>
                    </tr>
                </thead>
                <tbody>
                    <tr><td>1</td><td>Enterprise Network Switch (24-Port)</td><td class="center">2</td><td class="right">${escapeCompanyHtml(sym)}24,500.00</td><td class="right">${escapeCompanyHtml(sym)}49,000.00</td></tr>
                    <tr><td>2</td><td>Installation &amp; Configuration Service</td><td class="center">1</td><td class="right">${escapeCompanyHtml(sym)}6,000.00</td><td class="right">${escapeCompanyHtml(sym)}6,000.00</td></tr>
                </tbody>
                <tfoot>
                    <tr><td colspan="4" class="right bold">Grand Total</td><td class="right bold">${escapeCompanyHtml(sym)}55,000.00</td></tr>
                </tfoot>
            </table>`
            : `
            <div class="doc-meta">
                <div>
                    <div class="doc-type">SAMPLE FINANCIAL &amp; LEDGER REPORT</div>
                    <div class="doc-num">Supplier Due Summary &amp; Payable Preview</div>
                </div>
                <div class="right">
                    <div><strong>Generated:</strong> ${escapeCompanyHtml(today)}</div>
                    <div><strong>Currency:</strong> ${escapeCompanyHtml(team.currency_code || 'BDT')} (${escapeCompanyHtml(sym)})</div>
                </div>
            </div>
            <table>
                <thead>
                    <tr>
                        <th>Date</th><th>Voucher / Ref</th><th>Particulars</th><th class="right">Debit</th><th class="right">Credit</th><th class="right">Balance</th>
                    </tr>
                </thead>
                <tbody>
                    <tr><td>${escapeCompanyHtml(today)}</td><td class="mono">OPEN-BAL</td><td>Opening Balance Brought Forward</td><td class="right">—</td><td class="right">${escapeCompanyHtml(sym)}10,000.00</td><td class="right bold">${escapeCompanyHtml(sym)}10,000.00</td></tr>
                    <tr><td>${escapeCompanyHtml(today)}</td><td class="mono">${escapeCompanyHtml(team.po_prefix || 'PO-')}2026-001</td><td>Sample Purchase Order Bill</td><td class="right">—</td><td class="right">${escapeCompanyHtml(sym)}45,000.00</td><td class="right bold">${escapeCompanyHtml(sym)}55,000.00</td></tr>
                    <tr><td>${escapeCompanyHtml(today)}</td><td class="mono">VPV-2026-001</td><td>Sample Supplier Payment</td><td class="right green">${escapeCompanyHtml(sym)}30,000.00</td><td class="right">—</td><td class="right bold">${escapeCompanyHtml(sym)}25,000.00</td></tr>
                </tbody>
                <tfoot>
                    <tr><td colspan="3" class="bold">Closing Payable Balance</td><td class="right green bold">${escapeCompanyHtml(sym)}30,000.00</td><td class="right bold">${escapeCompanyHtml(sym)}55,000.00</td><td class="right bold">${escapeCompanyHtml(sym)}25,000.00</td></tr>
                </tfoot>
            </table>`;

        const html = `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="UTF-8" />
<meta name="viewport" content="width=device-width, initial-scale=1.0" />
<title>${isInvoice ? 'Invoice' : 'Report'} Letterhead Preview — ${escapeCompanyHtml(companyName)}</title>
<style>
  @page { size: A4 portrait; margin: 0; }
  * { box-sizing: border-box; }
  body { margin: 0; padding: 20px; background: #e2e8f0; font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif; color: #0f172a; }
  .toolbar { max-width: 210mm; margin: 0 auto 12px; display: flex; justify-content: space-between; align-items: center; gap: 10px; }
  .pill { font-size: 11px; font-weight: 700; color: #334155; background: #fff; border: 1px solid #cbd5e1; padding: 6px 12px; border-radius: 8px; }
  .btn { padding: 8px 14px; border-radius: 8px; border: none; background: #0f172a; color: #fff; font-size: 12px; font-weight: 700; cursor: pointer; }
  .a4-page {
    position: relative;
    width: 210mm;
    min-height: 297mm;
    margin: 0 auto;
    background-color: #ffffff;
    ${bgUrl ? `background-image: url('${escapeCompanyHtml(bgUrl)}'); background-size: 100% 100%; background-repeat: no-repeat;` : ''}
    box-shadow: 0 12px 32px rgba(15, 23, 42, 0.16);
    padding: ${marginTop}mm 16mm ${marginBottom}mm 16mm;
    display: flex;
    flex-direction: column;
  }
  .digital-header { border-bottom: 2px solid #0f172a; padding-bottom: 12px; margin-bottom: 18px; display: flex; justify-content: space-between; align-items: flex-start; }
  .brand { font-size: 20px; font-weight: 800; color: #0f172a; }
  .legal { font-size: 11px; color: #475569; margin-top: 2px; }
  .contact { font-size: 11px; color: #64748b; text-align: right; line-height: 1.5; }
  .doc-meta { display: flex; justify-content: space-between; align-items: flex-start; margin-bottom: 16px; padding: 10px 14px; background: rgba(248, 250, 252, 0.88); border: 1px solid #e2e8f0; border-radius: 8px; font-size: 12px; }
  .doc-type { font-size: 11px; font-weight: 800; letter-spacing: 0.06em; color: #4338ca; text-transform: uppercase; }
  .doc-num { font-size: 15px; font-weight: 800; color: #0f172a; margin-top: 2px; }
  table { width: 100%; border-collapse: collapse; font-size: 12px; background: rgba(255, 255, 255, 0.92); }
  th { background: #f1f5f9; color: #334155; font-size: 10px; text-transform: uppercase; letter-spacing: 0.04em; padding: 9px 8px; border-bottom: 2px solid #cbd5e1; text-align: left; }
  td { padding: 9px 8px; border-bottom: 1px solid #e2e8f0; }
  tfoot td { background: #f8fafc; border-top: 2px solid #94a3b8; border-bottom: none; }
  .right { text-align: right; }
  .center { text-align: center; }
  .bold { font-weight: 700; }
  .mono { font-family: ui-monospace, SFMono-Regular, Menlo, monospace; }
  .green { color: #059669; }
  .margin-guide { margin-top: auto; padding-top: 14px; font-size: 10px; color: #64748b; border-top: 1px dashed #cbd5e1; display: flex; justify-content: space-between; }
  @media print {
    body { background: #fff; padding: 0; }
    .toolbar { display: none !important; }
    .a4-page { box-shadow: none; width: 100%; min-height: 297mm; }
  }
</style>
</head>
<body>
  <div class="toolbar">
    <span class="pill">${escapeCompanyHtml(companyName)} · Top: ${marginTop}mm · Bottom: ${marginBottom}mm · ${bgUrl ? 'Custom Letterhead Active' : 'Digital Header Mode'}</span>
    <button class="btn" onclick="window.print()">Print Sample</button>
  </div>
  <div class="a4-page">
    ${!bgUrl ? `
    <div class="digital-header">
      <div>
        <div class="brand">${escapeCompanyHtml(companyName)}</div>
        ${legalName ? `<div class="legal">${escapeCompanyHtml(legalName)}</div>` : ''}
        ${team.tax_id ? `<div class="legal">Tax / VAT ID: ${escapeCompanyHtml(team.tax_id)}</div>` : ''}
      </div>
      <div class="contact">
        ${addressParts.length ? `<div>${escapeCompanyHtml(addressParts.join(', '))}</div>` : ''}
        ${team.company_phone ? `<div>Phone: ${escapeCompanyHtml(team.company_phone)}</div>` : ''}
        ${team.company_email ? `<div>Email: ${escapeCompanyHtml(team.company_email)}</div>` : ''}
      </div>
    </div>` : ''}
    ${sampleBodyHtml}
    <div class="margin-guide">
      <span>${escapeCompanyHtml(companyName)} — ${isInvoice ? 'Invoice' : 'Report'} Layout Preview</span>
      <span>Margins: Top ${marginTop}mm / Bottom ${marginBottom}mm</span>
    </div>
  </div>
  ${autoPrint ? '<script>window.addEventListener("load", function () { setTimeout(function () { window.print(); }, 200); });</script>' : ''}
</body>
</html>`;

        res.setHeader('Content-Type', 'text/html; charset=utf-8');
        return res.send(html);
    }

    router.get('/settings/company/preview-invoice-bg', (req, res) => renderLetterheadPreview(req, res, 'invoice'));
    router.get('/settings/company/preview-report-bg', (req, res) => renderLetterheadPreview(req, res, 'report'));

    const formatPendingPlanRequest = (pmt, fallbackTeam = null) => {
        if (!pmt) return null;
        const plan = store.plans.find((p) => p.id === Number(pmt.plan_id)) || pmt.plan;
        const team = fallbackTeam || store.teams.find((t) => t.id === Number(pmt.team_id)) || pmt.team;
        const currentPlan =
            store.plans.find((p) => p.id === Number(pmt.previous_plan_id || team?.subscription?.plan_id)) ||
            team?.subscription?.plan ||
            store.plans[0];
        return {
            id: pmt.id,
            payment_id: pmt.id,
            payment_number: pmt.payment_number || `PAY-${String(pmt.id).padStart(4, '0')}`,
            team_id: Number(pmt.team_id),
            previous_plan_id: Number(pmt.previous_plan_id || currentPlan?.id || 0) || null,
            previous_plan_name: pmt.previous_plan_name || currentPlan?.name || 'Starter',
            previous_billing_cycle: pmt.previous_billing_cycle || team?.subscription?.billing_cycle || 'monthly',
            plan_id: plan?.id || Number(pmt.plan_id),
            plan_name: plan?.name || pmt.plan_name || 'Plan',
            billing_cycle: pmt.billing_cycle === 'yearly' ? 'yearly' : 'monthly',
            amount_bdt: Number(pmt.amount_bdt ?? pmt.amount ?? 0),
            payment_method: pmt.payment_method || 'bkash',
            sender_number: pmt.sender_number || '',
            trx_id: pmt.trx_id || pmt.transaction_id || '',
            notes: pmt.notes || '',
            status: pmt.status || 'pending',
            requested_at: pmt.created_at || pmt.submitted_at || store.nowIso(),
        };
    };

    const getTeamPendingPayments = (teamId) =>
        store.subscriptionPayments
            .filter((pmt) => Number(pmt.team_id) === Number(teamId) && pmt.status === 'pending')
            .sort((a, b) => {
                const aTime = Date.parse(a.created_at || a.submitted_at || 0) || 0;
                const bTime = Date.parse(b.created_at || b.submitted_at || 0) || 0;
                if (bTime !== aTime) return bTime - aTime;
                return Number(b.id || 0) - Number(a.id || 0);
            });

    const syncTeamPendingRequest = (team) => {
        if (!team) return null;
        if (!team.subscription) {
            const defaultPlan = store.plans[0] || null;
            team.subscription = {
                id: store.genId(),
                team_id: team.id,
                plan_id: defaultPlan?.id || 1,
                plan: defaultPlan,
                status: 'active',
                billing_cycle: 'monthly',
                starts_at: store.todayStr(),
                ends_at: new Date(Date.now() + 30 * 86400000).toISOString().slice(0, 10),
                days_remaining: 30,
            };
        }
        const latestPending = getTeamPendingPayments(team.id)[0] || null;
        team.subscription.pending_request = latestPending ? formatPendingPlanRequest(latestPending, team) : null;
        return team.subscription.pending_request;
    };

    router.get(['/settings/subscription', '/settings/subscription-portal'], (req, res) => {
        const team = req.currentTeam;
        if (!team) return res.redirect('/admin');
        const sub = team.subscription;
        const activePlan = store.plans.find((p) => p.id === sub?.plan_id) || sub?.plan || store.plans[0];
        const calcUsage = (current, limit) => {
            const numLimit = Number(limit ?? -1);
            const isUnlimited = numLimit === -1;
            const percent = isUnlimited ? 0 : numLimit === 0 ? 100 : Math.min(100, Math.round((current / numLimit) * 100));
            return {
                current,
                limit: numLimit,
                is_unlimited: isUnlimited,
                percent,
                can_add: isUnlimited || current < numLimit,
            };
        };

        const teamPlans = store.plans
            .filter((p) => p.is_active)
            .map((p) => ({
                ...p,
                price_bdt: Number(p.price_bdt ?? p.price_monthly ?? 0),
                annual_price_bdt: Number(p.annual_price_bdt ?? p.price_yearly ?? 0),
                modules: getPlanModulesMap(p),
            }));

        const paymentsList = store
            .forTeam(store.subscriptionPayments, team.id)
            .sort((a, b) => {
                const aTime = Date.parse(a.created_at || a.submitted_at || 0) || 0;
                const bTime = Date.parse(b.created_at || b.submitted_at || 0) || 0;
                if (bTime !== aTime) return bTime - aTime;
                return Number(b.id || 0) - Number(a.id || 0);
            })
            .map((pmt) => {
                const p = store.plans.find((x) => x.id === Number(pmt.plan_id)) || pmt.plan;
                return {
                    ...pmt,
                    payment_number: pmt.payment_number || `PAY-${String(pmt.id).padStart(4, '0')}`,
                    created_at: pmt.created_at || pmt.submitted_at,
                    trx_id: pmt.trx_id || pmt.transaction_id,
                    amount_bdt: Number(pmt.amount_bdt ?? pmt.amount ?? 0),
                    billing_cycle: pmt.billing_cycle || 'monthly',
                    plan: p ? { id: p.id, name: p.name } : { id: pmt.plan_id, name: pmt.plan_name },
                };
            });

        const latestPendingPayment = getTeamPendingPayments(team.id)[0] || null;
        const pendingRequest = latestPendingPayment ? formatPendingPlanRequest(latestPendingPayment, team) : null;

        const teamUsersCount = store.users.filter((u) => !u.is_super_admin && (u.team_ids || []).includes(team.id)).length;

        return renderInertia(req, res, 'Settings/Subscription/Index', {
            page_title: 'Subscription & Billing',
            usage: {
                plan: { ...activePlan, modules: getPlanModulesMap(activePlan) },
                subscription: { ...sub, plan: activePlan, pending_request: pendingRequest },
                pending_request: pendingRequest,
                days_remaining: sub?.days_remaining ?? 30,
                warehouses: calcUsage(store.forTeam(store.warehouses, team.id).length, activePlan?.max_warehouses),
                products: calcUsage(store.forTeam(store.products, team.id).length, activePlan?.max_products),
                users: calcUsage(teamUsersCount, activePlan?.max_users),
                quotations: calcUsage(store.forTeam(store.quotations, team.id).length, activePlan?.max_quotations),
                sales_orders: calcUsage(store.forTeam(store.salesOrders, team.id).length, activePlan?.max_sales_orders),
                purchase_orders: calcUsage(store.forTeam(store.purchaseOrders, team.id).length, activePlan?.max_purchase_orders),
                projects: calcUsage(store.forTeam(store.projects, team.id).length, activePlan?.max_projects),
                employees: calcUsage(store.forTeam(store.employees, team.id).length, activePlan?.max_employees),
            },
            plans: teamPlans,
            available_modules: PLAN_MODULES.map(({ key, label, description }) => ({ key, label, description })),
            payments: store.paginate(paymentsList, req.query.page, 10, '/settings/subscription', req.query),
            payment_instructions: {
                bkash: store.siteSettings.bkash_number,
                nagad: store.siteSettings.nagad_number,
            },
        });
    });

    router.post('/settings/subscription/pay', (req, res) => {
        const team = req.currentTeam;
        if (!team) return inertiaRedirect(req, res, '/admin', { error: 'No active workspace.' });
        const plan = store.plans.find((p) => p.id === Number(req.body.plan_id));
        if (!plan) return inertiaRedirect(req, res, '/settings/subscription', { error: 'Subscription plan not found.' });

        const cycle = req.body.billing_cycle === 'yearly' ? 'yearly' : 'monthly';
        const senderNumber = String(req.body.sender_number || '').trim();
        const trx = String(req.body.trx_id || req.body.transaction_id || '').trim().toUpperCase();
        const paymentMethod = String(req.body.payment_method || 'bkash').trim().toLowerCase();
        const notes = String(req.body.notes || '').trim();

        const validationErrors = {};
        if (!senderNumber) {
            validationErrors.sender_number = 'Sender mobile or account number is required.';
        }
        if (!trx) {
            validationErrors.trx_id = 'Transaction ID (TrxID) is required.';
        }
        if (Object.keys(validationErrors).length > 0) {
            if (req.session) req.session.errors = validationErrors;
            return inertiaRedirect(req, res, '/settings/subscription', { error: Object.values(validationErrors)[0] });
        }

        const amount =
            cycle === 'yearly'
                ? Number(plan.annual_price_bdt ?? plan.price_yearly ?? 0)
                : Number(plan.price_bdt ?? plan.price_monthly ?? 0);

        const currentSub = team.subscription || {};
        const currentPlan =
            store.plans.find((p) => p.id === Number(currentSub.plan_id)) || currentSub.plan || store.plans[0];
        const nowIso = store.nowIso();

        const paymentRecord = {
            id: store.genId(),
            payment_number: `PAY-${new Date().getFullYear()}-${String(store.subscriptionPayments.length + 1).padStart(3, '0')}`,
            team_id: team.id,
            team_name: team.name,
            previous_plan_id: currentPlan?.id || null,
            previous_plan_name: currentPlan?.name || 'Starter',
            previous_billing_cycle: currentSub.billing_cycle || 'monthly',
            plan_id: plan.id,
            plan_name: plan.name,
            billing_cycle: cycle,
            amount,
            amount_bdt: amount,
            currency: 'BDT',
            payment_method: paymentMethod,
            transaction_id: trx,
            trx_id: trx,
            sender_number: senderNumber,
            notes,
            status: 'pending',
            submitted_at: nowIso,
            created_at: nowIso,
        };

        store.subscriptionPayments.unshift(paymentRecord);
        syncTeamPendingRequest(team);
        store.persist();

        return inertiaRedirect(req, res, '/settings/subscription', {
            success: `Payment ${paymentRecord.payment_number} submitted for ${plan.name} (${cycle}). Your Plan & Cycle change request is now synced to the Super Admin Tenant Workspace for verification.`,
        });
    });

    router.get(['/settings/team', '/teams/:team'], (req, res) => {
        const team = req.currentTeam;
        if (!team) return res.redirect('/admin');

        const teamWarehouses = store.forTeam(store.warehouses, team.id).filter((w) => w.is_active !== false);
        const ownerUser = store.users.find((u) => Number(u.id) === Number(team.user_id)) || null;
        const teamUsers = store.users.filter((u) => (u.team_ids || []).map(Number).includes(Number(team.id)));

        const members = [];
        const seenIds = new Set();

        const formatMember = (u, forceOwner = false) => {
            const ownerFlag = forceOwner || isTeamOwner(u, team);
            const roleKey = ownerFlag ? 'owner' : getUserTeamRoleKey(u, team);
            const roleMeta = getRoleMeta(roleKey);
            const assignedWhId =
                (u.team_warehouses && u.team_warehouses[String(team.id)] !== undefined
                    ? u.team_warehouses[String(team.id)]
                    : u.warehouse_id) || null;
            const assignedWh = assignedWhId ? store.getWarehouse(assignedWhId, team.id) : null;
            const joinedAt =
                (u.team_joined_at && u.team_joined_at[String(team.id)]) ||
                (ownerFlag ? team.created_at : null) ||
                u.created_at ||
                store.nowIso();

            return {
                id: u.id,
                name: u.name,
                email: u.email,
                role: roleMeta.name,
                role_key: roleKey,
                is_owner: ownerFlag,
                warehouse_id: assignedWh ? assignedWh.id : null,
                warehouse_name: assignedWh ? assignedWh.name : null,
                warehouse_type: assignedWh ? assignedWh.type || 'outlet' : null,
                warehouse: assignedWh || null,
                joined_at: joinedAt,
            };
        };

        if (ownerUser) {
            members.push(formatMember(ownerUser, true));
            seenIds.add(Number(ownerUser.id));
        }

        for (const u of teamUsers) {
            if (seenIds.has(Number(u.id))) continue;
            seenIds.add(Number(u.id));
            members.push(formatMember(u, false));
        }

        const canManage = Boolean(req.currentUser?.is_super_admin || isTeamOwner(req.currentUser, team));

        return renderInertia(req, res, 'Settings/Team', {
            team: {
                id: team.id,
                name: team.name,
                owner_name: ownerUser?.name || 'System Owner',
                owner_email: ownerUser?.email || team.company_email || '',
                total_members: members.length,
                created_at: team.created_at || '',
            },
            members,
            warehouses: teamWarehouses,
            availableRoles: AVAILABLE_ROLES,
            canManage,
            currentUserId: req.currentUser?.id || null,
        });
    });

    router.post('/settings/team/members', (req, res) => {
        const team = req.currentTeam;
        if (!team) return inertiaRedirect(req, res, '/admin', { error: 'No active workspace.' });

        const canManage = Boolean(req.currentUser?.is_super_admin || isTeamOwner(req.currentUser, team));
        if (!canManage) {
            return inertiaRedirect(req, res, '/settings/team', {
                error: 'Only the workspace owner or super admin can add team members.',
            });
        }

        // Enforce subscription plan user limit if set
        const activePlanId = team.subscription?.plan_id || team.subscription?.plan?.id;
        const activePlan = activePlanId
            ? store.plans.find((p) => p.id === activePlanId) || team.subscription?.plan
            : team.subscription?.plan || null;
        const maxUsers = Number(activePlan?.max_users ?? -1);
        const currentMemberCount = store.users.filter(
            (u) => (u.team_ids || []).map(Number).includes(Number(team.id)) || Number(u.id) === Number(team.user_id)
        ).length;
        if (maxUsers > 0 && currentMemberCount >= maxUsers) {
            return inertiaRedirect(req, res, '/settings/team', {
                error: `You have reached the maximum user limit (${maxUsers}) for your ${activePlan?.name || 'current'} plan. Upgrade your plan to add more members.`,
            });
        }

        const email = String(req.body.email || '').trim().toLowerCase();
        const emailRegex = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
        if (!email || !emailRegex.test(email) || email.length > 255) {
            if (req.session) req.session.errors = { email: 'Please enter a valid email address.' };
            return inertiaRedirect(req, res, '/settings/team', { error: 'Please enter a valid email address.' });
        }

        const roleKey = normalizeRoleKey(req.body.role || 'staff');
        if (!VALID_MEMBER_ROLE_KEYS.has(roleKey)) {
            if (req.session) req.session.errors = { role: 'Invalid role selected.' };
            return inertiaRedirect(req, res, '/settings/team', { error: 'Please select a valid role.' });
        }

        const ownerUser = store.users.find((u) => Number(u.id) === Number(team.user_id)) || null;
        if (ownerUser && String(ownerUser.email || '').toLowerCase() === email) {
            if (req.session) req.session.errors = { email: 'This user is already the owner of this workspace.' };
            return inertiaRedirect(req, res, '/settings/team', { error: 'This user is already the owner of this workspace.' });
        }

        const wh = req.body.warehouse_id ? store.getWarehouse(req.body.warehouse_id, team.id) : null;
        if (req.body.warehouse_id && !wh) {
            return inertiaRedirect(req, res, '/settings/team', { error: 'Selected branch/warehouse does not belong to this workspace.' });
        }

        const existingUser = store.users.find((u) => String(u.email || '').toLowerCase() === email);
        if (existingUser) {
            if ((existingUser.team_ids || []).map(Number).includes(Number(team.id))) {
                if (req.session) req.session.errors = { email: 'This user is already a member of this workspace.' };
                return inertiaRedirect(req, res, '/settings/team', { error: 'This user is already a member of this workspace.' });
            }
            existingUser.team_ids = [...new Set([...(existingUser.team_ids || []), team.id])];
            existingUser.team_roles = { ...(existingUser.team_roles || {}), [String(team.id)]: roleKey };
            existingUser.team_warehouses = { ...(existingUser.team_warehouses || {}), [String(team.id)]: wh?.id || null };
            existingUser.team_joined_at = { ...(existingUser.team_joined_at || {}), [String(team.id)]: store.nowIso() };
            if (!existingUser.current_team_id) {
                existingUser.current_team_id = team.id;
            }
            store.persist();
            return inertiaRedirect(req, res, '/settings/team', {
                success: `${existingUser.name} added to ${team.name} as ${getRoleMeta(roleKey).name}.`,
            });
        }

        const rawName = String(req.body.name || '').trim();
        const derivedName =
            rawName ||
            email
                .split('@')[0]
                .replace(/[._-]+/g, ' ')
                .replace(/\b\w/g, (c) => c.toUpperCase());
        const tempPassword = crypto.randomBytes(6).toString('base64url');
        const now = store.nowIso();

        store.users.push({
            id: store.genId(),
            name: derivedName.slice(0, 120),
            email,
            phone: String(req.body.phone || '').trim().slice(0, 40),
            password: tempPassword,
            is_super_admin: false,
            current_team_id: team.id,
            team_ids: [team.id],
            owned_team_ids: [],
            role: roleKey,
            team_roles: { [String(team.id)]: roleKey },
            warehouse_id: wh?.id || null,
            team_warehouses: { [String(team.id)]: wh?.id || null },
            team_joined_at: { [String(team.id)]: now },
            created_at: now,
        });
        store.persist();

        return inertiaRedirect(req, res, '/settings/team', {
            success: `Added ${derivedName} as ${getRoleMeta(roleKey).name}. Temporary login password: ${tempPassword}`,
        });
    });

    router.put('/settings/team/members/:user', (req, res) => {
        const team = req.currentTeam;
        if (!team) return inertiaRedirect(req, res, '/admin', { error: 'No active workspace.' });

        const canManage = Boolean(req.currentUser?.is_super_admin || isTeamOwner(req.currentUser, team));
        if (!canManage) {
            return inertiaRedirect(req, res, '/settings/team', {
                error: 'Only the workspace owner or super admin can update member roles.',
            });
        }

        const targetId = Number(req.params.user);
        const u = store.users.find(
            (x) =>
                Number(x.id) === targetId &&
                ((x.team_ids || []).map(Number).includes(Number(team.id)) || Number(team.user_id) === targetId)
        );
        if (!u) {
            return inertiaRedirect(req, res, '/settings/team', { error: 'Team member not found in this workspace.' });
        }

        let wh = null;
        if (req.body.warehouse_id !== undefined && req.body.warehouse_id !== null && String(req.body.warehouse_id) !== '') {
            wh = store.getWarehouse(req.body.warehouse_id, team.id);
            if (!wh) {
                return inertiaRedirect(req, res, '/settings/team', { error: 'Selected branch/warehouse does not belong to this workspace.' });
            }
        }

        if (req.body.warehouse_id !== undefined) {
            u.team_warehouses = { ...(u.team_warehouses || {}), [String(team.id)]: wh ? wh.id : null };
            if (Number(u.current_team_id) === Number(team.id) || (u.team_ids || []).length <= 1) {
                u.warehouse_id = wh ? wh.id : null;
            }
        }

        if (isTeamOwner(u, team)) {
            store.persist();
            return inertiaRedirect(req, res, '/settings/team', {
                success: `Updated branch assignment for ${u.name}.`,
            });
        }

        if (req.body.role !== undefined && String(req.body.role).trim() !== '') {
            const roleKey = normalizeRoleKey(req.body.role);
            if (!VALID_MEMBER_ROLE_KEYS.has(roleKey)) {
                return inertiaRedirect(req, res, '/settings/team', { error: 'Invalid role selected.' });
            }
            u.team_roles = { ...(u.team_roles || {}), [String(team.id)]: roleKey };
            if (Number(u.current_team_id) === Number(team.id) || (u.team_ids || []).length <= 1) {
                u.role = roleKey;
            }
        }

        store.persist();
        return inertiaRedirect(req, res, '/settings/team', {
            success: `Updated role and branch assignment for ${u.name}.`,
        });
    });

    router.delete('/settings/team/members/:user', (req, res) => {
        const team = req.currentTeam;
        if (!team) return inertiaRedirect(req, res, '/admin', { error: 'No active workspace.' });

        const targetId = Number(req.params.user);
        const canRemove = Boolean(
            req.currentUser?.is_super_admin ||
                isTeamOwner(req.currentUser, team) ||
                Number(req.currentUser?.id) === targetId
        );
        if (!canRemove) {
            return inertiaRedirect(req, res, '/settings/team', {
                error: 'Unauthorized to remove this team member.',
            });
        }

        const u = store.users.find((x) => Number(x.id) === targetId && (x.team_ids || []).map(Number).includes(Number(team.id)));
        if (!u) {
            return inertiaRedirect(req, res, '/settings/team', { error: 'This user is not a member of this workspace.' });
        }

        if (isTeamOwner(u, team)) {
            return inertiaRedirect(req, res, '/settings/team', { error: 'The workspace owner cannot be removed.' });
        }

        u.team_ids = (u.team_ids || []).filter((tid) => Number(tid) !== Number(team.id));
        if (u.team_roles) delete u.team_roles[String(team.id)];
        if (u.team_warehouses) delete u.team_warehouses[String(team.id)];
        if (u.team_joined_at) delete u.team_joined_at[String(team.id)];
        if (Number(u.current_team_id) === Number(team.id)) {
            u.current_team_id = u.team_ids[0] || null;
        }
        store.persist();
        return inertiaRedirect(req, res, '/settings/team', { success: `${u.name} was removed from ${team.name}.` });
    });

    // ==================== SUPER ADMIN CONTROL PLANE ====================
    router.get('/admin', (req, res) => {
        const search = String(req.query.search || '').trim().toLowerCase();
        const planFilter = String(req.query.plan_id || '');
        const statusFilter = String(req.query.status || '');

        const tenants = [...store.teams]
            .map((t) => {
                const subPlan = store.plans.find((p) => p.id === t.subscription?.plan_id) || t.subscription?.plan || store.plans[0];
                const sub = t.subscription || {};
                const pendingPayments = getTeamPendingPayments(t.id).map((pmt) => formatPendingPlanRequest(pmt, t));
                const pendingPlanRequest = pendingPayments[0] || null;
                return {
                    ...t,
                    email: t.email || t.company_email || '',
                    phone: t.phone || t.company_phone || '',
                    address_line1: t.address_line1 || t.company_address || '',
                    city: t.city || '',
                    state: t.state || '',
                    country: t.country || '',
                    owner: store.users.find((u) => u.id === t.user_id) || null,
                    users_count: store.users.filter((u) => (u.team_ids || []).includes(t.id)).length,
                    products_count: store.forTeam(store.products, t.id).length,
                    orders_count: store.forTeam(store.salesOrders, t.id).length,
                    sales_orders_count: store.forTeam(store.salesOrders, t.id).length,
                    warehouses_count: store.forTeam(store.warehouses, t.id).length,
                    pending_payments_count: pendingPayments.length,
                    pending_plan_request: pendingPlanRequest,
                    pending_payments: pendingPayments,
                    subscription_info: {
                        plan_id: subPlan?.id,
                        plan_name: subPlan?.name || 'Starter',
                        billing_cycle: sub.billing_cycle || 'monthly',
                        status: sub.status || 'active',
                        days_remaining: sub.days_remaining ?? 30,
                        ends_at: sub.ends_at || '',
                        formatted_ends_at: sub.ends_at || 'N/A',
                        pending_request: pendingPlanRequest,
                    },
                };
            })
            .sort((a, b) => {
                if (Boolean(b.pending_plan_request) !== Boolean(a.pending_plan_request)) {
                    return b.pending_plan_request ? 1 : -1;
                }
                return (b.id > 1000 ? b.id : -b.id) - (a.id > 1000 ? a.id : -a.id);
            })
            .filter((t) => {
                if (
                    search &&
                    !t.name.toLowerCase().includes(search) &&
                    !(t.owner?.email || '').toLowerCase().includes(search) &&
                    !(t.pending_plan_request?.trx_id || '').toLowerCase().includes(search)
                ) {
                    return false;
                }
                if (planFilter && String(t.subscription_info.plan_id) !== planFilter) return false;
                if (statusFilter === 'pending_request') {
                    if (!t.pending_plan_request) return false;
                } else if (statusFilter && t.status !== statusFilter) {
                    return false;
                }
                return true;
            });

        return renderInertia(req, res, 'Admin/Dashboard', {
            metrics: {
                total_tenants: store.teams.length,
                active_tenants: store.teams.filter((t) => t.status === 'active').length,
                suspended_tenants: store.teams.filter((t) => t.status !== 'active').length,
                total_users: store.users.length,
                total_products: store.products.length,
                total_orders: store.salesOrders.length,
                total_sales: store.salesOrders.reduce((s, o) => s + Number(o.total_amount || 0), 0),
                active_subscriptions: store.teams.filter((t) => t.subscription?.status === 'active').length,
                pending_payments: store.subscriptionPayments.filter((p) => p.status === 'pending').length,
                mrr_bdt: store.teams.reduce((s, t) => {
                    const p = store.plans.find((pl) => pl.id === t.subscription?.plan_id);
                    return s + Number(p?.price_bdt ?? p?.price_monthly ?? 0);
                }, 0),
            },
            tenants: store.paginate(tenants, req.query.page, 15, '/admin', req.query),
            plans: store.plans.map((p) => ({
                ...p,
                price_bdt: Number(p.price_bdt ?? p.price_monthly ?? 0),
                annual_price_bdt: Number(p.annual_price_bdt ?? p.price_yearly ?? 0),
                modules: getPlanModulesMap(p),
            })),
            available_modules: PLAN_MODULES.map(({ key, label }) => ({ key, label })),
            filters: { search: req.query.search || '', plan_id: planFilter, status: statusFilter },
        });
    });

    router.get('/api/cloud-sync/export', (req, res) => {
        if (!req.currentUser) {
            return res.status(401).json({ error: 'Authentication required.' });
        }
        const isAllowed =
            Boolean(req.currentUser.is_super_admin) ||
            ['super_admin', 'owner', 'admin'].includes(getUserTeamRoleKey(req.currentUser, req.currentTeam));
        if (!isAllowed) {
            return res.status(403).json({ error: 'Only Super Admins, Owners, and Administrators can sync cloud data.' });
        }
        return res.json(store.exportCloudSnapshot());
    });

    router.post('/api/cloud-sync/hydrate', (req, res) => {
        if (!req.currentUser) {
            return res.status(401).json({ error: 'Authentication required.' });
        }
        const isAllowed =
            Boolean(req.currentUser.is_super_admin) ||
            ['super_admin', 'owner', 'admin'].includes(getUserTeamRoleKey(req.currentUser, req.currentTeam));
        if (!isAllowed) {
            return res.status(403).json({ error: 'Only Super Admins, Owners, and Administrators can restore cloud data.' });
        }
        const payload = req.body;
        if (!payload || typeof payload !== 'object' || typeof payload.collections !== 'object') {
            return res.status(400).json({ error: 'Invalid cloud snapshot payload.' });
        }
        const ok = store.hydrateCloudSnapshot(payload);
        return res.json({
            ok,
            sync: store.getSyncMeta(),
        });
    });

    router.post('/admin/tenants', (req, res) => {
        const plan = store.plans.find((p) => p.id === Number(req.body.plan_id)) || store.plans[0];
        const billingCycle = req.body.billing_cycle === 'yearly' ? 'yearly' : 'monthly';
        const validityDays = Math.max(1, Number(req.body.validity_days || (billingCycle === 'yearly' ? 365 : 30)));
        const endsAt = new Date(Date.now() + validityDays * 86400000).toISOString().slice(0, 10);
        const teamId = store.genId();

        const teamName = String(req.body.name || '').trim();
        const ownerEmail = String(req.body.owner_email || '').trim().toLowerCase();
        const ownerName = String(req.body.owner_name || '').trim() || 'Tenant Owner';
        const ownerPassword = String(req.body.owner_password || '');
        const phone = String(req.body.phone || req.body.company_phone || '').trim();
        const city = String(req.body.city || '').trim();
        const country = String(req.body.country || '').trim();
        const companyAddress = String(
            req.body.company_address || req.body.address_line1 || [city, country].filter(Boolean).join(', ')
        ).trim();

        const validationErrors = {};
        if (!teamName) {
            validationErrors.name = 'Company / Team Name is required.';
        }
        if (ownerPassword && ownerPassword.length < 6) {
            validationErrors.owner_password = 'Initial password must be at least 6 characters.';
        }
        if (ownerEmail && store.users.some((u) => u.email?.toLowerCase() === ownerEmail)) {
            validationErrors.owner_email =
                'This email is already registered to another account. Please use a unique Owner Email.';
        }

        if (Object.keys(validationErrors).length > 0) {
            if (req.session) {
                req.session.errors = validationErrors;
            }
            return inertiaRedirect(req, res, '/admin', { error: Object.values(validationErrors)[0] });
        }

        const generatedEmail = ownerEmail || `owner-${teamId}@workspace.local`;
        const ownerUser = {
            id: store.genId(),
            name: ownerName,
            email: generatedEmail,
            phone,
            password: ownerPassword || 'password',
            is_super_admin: false,
            current_team_id: teamId,
            team_ids: [teamId],
            owned_team_ids: [teamId],
            role: 'Owner',
            warehouse_id: null,
        };
        store.users.push(ownerUser);

        store.teams.push({
            id: teamId,
            user_id: ownerUser.id,
            name: teamName,
            legal_name: String(req.body.legal_name || '').trim(),
            personal_team: false,
            status: 'active',
            currency_symbol: String(req.body.currency_symbol || '৳'),
            currency_code: String(req.body.currency_code || 'BDT').toUpperCase(),
            phone,
            company_phone: phone,
            email: ownerUser.email || String(req.body.company_email || ''),
            company_email: ownerUser.email || String(req.body.company_email || ''),
            address_line1: companyAddress,
            company_address: companyAddress,
            city,
            state: String(req.body.state || '').trim(),
            country,
            tax_id: String(req.body.tax_id || '').trim(),
            invoice_footer: `Thank you for doing business with ${teamName}.`,
            logo_path: null,
            subscription: {
                id: store.genId(),
                team_id: teamId,
                plan_id: plan.id,
                plan,
                status: 'active',
                billing_cycle: billingCycle,
                starts_at: store.todayStr(),
                ends_at: endsAt,
                days_remaining: validityDays,
            },
        });
        store.ensureTenantDefaults(teamId, teamName);
        store.persist();
        return inertiaRedirect(req, res, '/admin', { success: `Tenant workspace "${teamName}" provisioned on ${plan.name} plan.` });
    });

    router.put('/admin/tenants/:team', (req, res) => {
        const t = store.teams.find((x) => x.id === Number(req.params.team));
        if (t) {
            if (req.body.name) t.name = String(req.body.name).trim();
            if (req.body.legal_name !== undefined) t.legal_name = String(req.body.legal_name).trim();
            if (req.body.email !== undefined) {
                t.email = String(req.body.email).trim();
                t.company_email = t.email;
            }
            if (req.body.phone !== undefined) {
                t.phone = String(req.body.phone).trim();
                t.company_phone = t.phone;
                const owner = store.users.find((u) => u.id === t.user_id);
                if (owner && t.phone) owner.phone = t.phone;
            }
            if (req.body.tax_id !== undefined) t.tax_id = String(req.body.tax_id).trim();
            if (req.body.currency_code) t.currency_code = String(req.body.currency_code).trim().toUpperCase();
            if (req.body.currency_symbol) t.currency_symbol = String(req.body.currency_symbol).trim();
            if (req.body.address_line1 !== undefined) {
                t.address_line1 = String(req.body.address_line1).trim();
                t.company_address = t.address_line1;
            }
            if (req.body.city !== undefined) t.city = String(req.body.city).trim();
            if (req.body.state !== undefined) t.state = String(req.body.state).trim();
            if (req.body.country !== undefined) t.country = String(req.body.country).trim();
            store.persist();
        }
        return inertiaRedirect(req, res, '/admin', { success: 'Tenant profile updated.' });
    });

    router.put('/admin/tenants/:team/subscription', (req, res) => {
        const t = store.teams.find((x) => x.id === Number(req.params.team));
        const plan = store.plans.find((p) => p.id === Number(req.body.plan_id));
        if (t && plan) {
            const extraDays = Number(req.body.extension_days || 0);
            const currentDays = Number(t.subscription?.days_remaining ?? 30);
            let daysRemaining = extraDays > 0 ? currentDays + extraDays : currentDays;
            let endsAt =
                req.body.custom_ends_at ||
                (extraDays > 0
                    ? new Date(Date.now() + daysRemaining * 86400000).toISOString().slice(0, 10)
                    : t.subscription?.ends_at || new Date(Date.now() + daysRemaining * 86400000).toISOString().slice(0, 10));
            if (req.body.custom_ends_at && extraDays <= 0) {
                const targetMs = Date.parse(String(req.body.custom_ends_at));
                if (Number.isFinite(targetMs)) {
                    daysRemaining = Math.max(0, Math.ceil((targetMs - Date.now()) / 86400000));
                }
            }
            t.subscription = {
                ...(t.subscription || { id: store.genId(), team_id: t.id }),
                plan_id: plan.id,
                plan,
                status: String(req.body.status || 'active'),
                billing_cycle: req.body.billing_cycle === 'yearly' ? 'yearly' : 'monthly',
                ends_at: endsAt,
                days_remaining: daysRemaining,
            };
            syncTeamPendingRequest(t);
            store.persist();
        }
        return inertiaRedirect(req, res, '/admin', { success: 'Tenant subscription updated.' });
    });

    router.delete('/admin/tenants/:team', (req, res) => {
        const targetId = Number(req.params.team);
        const idx = store.teams.findIndex((x) => x.id === targetId);
        if (idx > 0) {
            store.teams.splice(idx, 1);
            store.users.forEach((u) => {
                if (Array.isArray(u.team_ids)) u.team_ids = u.team_ids.filter((tid) => tid !== targetId);
                if (Array.isArray(u.owned_team_ids)) u.owned_team_ids = u.owned_team_ids.filter((tid) => tid !== targetId);
                if (u.current_team_id === targetId) u.current_team_id = u.team_ids?.[0] || null;
            });
            store.persist();
        }
        return inertiaRedirect(req, res, '/admin', { success: 'Tenant removed.' });
    });

    router.post('/admin/tenants/:team/toggle-status', (req, res) => {
        const t = store.teams.find((x) => x.id === Number(req.params.team));
        if (t) {
            t.status = t.status === 'active' ? 'suspended' : 'active';
            store.persist();
        }
        return inertiaRedirect(req, res, '/admin', { success: 'Tenant status updated.' });
    });

    router.post('/admin/tenants/:team/switch', (req, res) => {
        const teamId = Number(req.params.team);
        const targetTeam = store.teams.find((x) => x.id === teamId);
        if (!targetTeam) {
            return inertiaRedirect(req, res, '/admin', { error: 'Tenant workspace not found.' });
        }
        if (req.sessionId && store.sessions.has(req.sessionId)) {
            const session = store.sessions.get(req.sessionId);
            session.impersonatedTeamId = targetTeam.id;
        } else if (req.session) {
            req.session.impersonatedTeamId = targetTeam.id;
        }
        store.persist();
        return inertiaRedirect(req, res, '/dashboard', { success: `Switched into ${targetTeam.name} workspace.` });
    });

    router.post('/admin/exit-tenant', (req, res) => {
        if (req.sessionId && store.sessions.has(req.sessionId)) {
            store.sessions.get(req.sessionId).impersonatedTeamId = null;
        } else if (req.session) {
            req.session.impersonatedTeamId = null;
        }
        store.persist();
        return inertiaRedirect(req, res, '/admin', { success: 'Returned to Super Admin Console.' });
    });

    router.get('/admin/plans', (req, res) => {
        const plans = store.plans.map((p) => ({
            ...p,
            price_bdt: Number(p.price_bdt ?? p.price_monthly ?? 0),
            annual_price_bdt: Number(p.annual_price_bdt ?? p.price_yearly ?? 0),
            modules: getPlanModulesMap(p),
            subscriptions_count: store.teams.filter((t) => (t.subscription?.plan_id || t.subscription?.plan?.id) === p.id).length,
        }));

        return renderInertia(req, res, 'Admin/Plans/Index', {
            page_title: 'Subscription Plans',
            plans,
            available_modules: PLAN_MODULES.map(({ key, label, description }) => ({ key, label, description })),
            metrics: {
                total_plans: plans.length,
                active_plans: plans.filter((p) => p.is_active).length,
                total_subscribers: store.teams.length,
                top_tier: [...plans].sort((a, b) => b.price_bdt - a.price_bdt)[0]?.name || 'Enterprise',
            },
        });
    });

    router.post('/admin/plans', (req, res) => {
        const priceBdt = Number(req.body.price_bdt ?? req.body.price_monthly ?? 0);
        const annualBdt = Number(req.body.annual_price_bdt ?? req.body.price_yearly ?? priceBdt * 10);
        const modules = normalizeModules(req.body.modules, false);
        const enabledFeatures = PLAN_MODULES.filter((m) => modules[m.key]).map((m) => m.label);

        store.plans.push({
            id: store.genId(),
            name: String(req.body.name || 'Custom Plan'),
            slug: req.body.slug ? store.slugify(req.body.slug) : store.slugify(req.body.name || 'custom'),
            price_bdt: priceBdt,
            annual_price_bdt: annualBdt,
            price_monthly: priceBdt,
            price_yearly: annualBdt,
            currency: 'BDT',
            description: String(req.body.description || ''),
            features: Array.isArray(req.body.features) && req.body.features.length ? req.body.features : enabledFeatures,
            max_warehouses: Number(req.body.max_warehouses ?? 1),
            max_products: Number(req.body.max_products ?? 500),
            max_users: Number(req.body.max_users ?? 3),
            max_quotations: Number(req.body.max_quotations ?? -1),
            max_sales_orders: Number(req.body.max_sales_orders ?? -1),
            max_purchase_orders: Number(req.body.max_purchase_orders ?? -1),
            max_projects: Number(req.body.max_projects ?? -1),
            max_employees: Number(req.body.max_employees ?? -1),
            modules,
            is_active: req.body.is_active !== undefined ? Boolean(req.body.is_active) : true,
            sort_order: Number(req.body.sort_order ?? store.plans.length + 1),
        });
        store.persist();
        return inertiaRedirect(req, res, '/admin/plans', { success: 'Subscription plan created with module permissions.' });
    });

    router.put('/admin/plans/:plan', (req, res) => {
        const p = store.plans.find((x) => x.id === Number(req.params.plan));
        if (p) {
            if (req.body.name !== undefined) p.name = String(req.body.name);
            if (req.body.description !== undefined) p.description = String(req.body.description || '');
            if (req.body.price_bdt !== undefined || req.body.price_monthly !== undefined) {
                const monthly = Number(req.body.price_bdt ?? req.body.price_monthly ?? p.price_bdt ?? 0);
                p.price_bdt = monthly;
                p.price_monthly = monthly;
            }
            if (req.body.annual_price_bdt !== undefined || req.body.price_yearly !== undefined) {
                const yearly = Number(req.body.annual_price_bdt ?? req.body.price_yearly ?? p.annual_price_bdt ?? 0);
                p.annual_price_bdt = yearly;
                p.price_yearly = yearly;
            }
            if (req.body.max_products !== undefined) p.max_products = Number(req.body.max_products);
            if (req.body.max_warehouses !== undefined) p.max_warehouses = Number(req.body.max_warehouses);
            if (req.body.max_users !== undefined) p.max_users = Number(req.body.max_users);
            if (req.body.max_quotations !== undefined) p.max_quotations = Number(req.body.max_quotations);
            if (req.body.max_sales_orders !== undefined) p.max_sales_orders = Number(req.body.max_sales_orders);
            if (req.body.max_purchase_orders !== undefined) p.max_purchase_orders = Number(req.body.max_purchase_orders);
            if (req.body.max_projects !== undefined) p.max_projects = Number(req.body.max_projects);
            if (req.body.max_employees !== undefined) p.max_employees = Number(req.body.max_employees);
            if (req.body.is_active !== undefined) p.is_active = Boolean(req.body.is_active);
            if (req.body.sort_order !== undefined) p.sort_order = Number(req.body.sort_order);
            if (req.body.modules !== undefined) {
                p.modules = normalizeModules(req.body.modules, false);
            }
            store.persist();
        }
        return inertiaRedirect(req, res, '/admin/plans', { success: 'Subscription plan and modules updated.' });
    });

    router.delete('/admin/plans/:plan', (req, res) => {
        const idx = store.plans.findIndex((x) => x.id === Number(req.params.plan));
        if (idx >= 0) {
            store.plans.splice(idx, 1);
            store.persist();
        }
        return inertiaRedirect(req, res, '/admin/plans', { success: 'Plan deleted.' });
    });

    router.get('/admin/payments', (req, res) => {
        const statusFilter = String(req.query.status || 'pending').trim().toLowerCase();
        const search = String(req.query.search || '').trim().toLowerCase();
        const payments = [...store.subscriptionPayments]
            .sort((a, b) => {
                const aTime = Date.parse(a.created_at || a.submitted_at || 0) || 0;
                const bTime = Date.parse(b.created_at || b.submitted_at || 0) || 0;
                if (bTime !== aTime) return bTime - aTime;
                return Number(b.id || 0) - Number(a.id || 0);
            })
            .map((pmt) => {
                const t = store.teams.find((x) => x.id === Number(pmt.team_id)) || pmt.team;
                const p = store.plans.find((x) => x.id === Number(pmt.plan_id)) || pmt.plan;
                const prevPlan = store.plans.find((x) => x.id === Number(pmt.previous_plan_id));
                const amountVal = Number(pmt.amount_bdt ?? pmt.amount ?? 0);
                return {
                    ...pmt,
                    payment_number: pmt.payment_number || `PAY-${String(pmt.id).padStart(4, '0')}`,
                    created_at: pmt.created_at || pmt.submitted_at,
                    trx_id: pmt.trx_id || pmt.transaction_id || '',
                    amount: amountVal,
                    amount_bdt: amountVal,
                    billing_cycle: pmt.billing_cycle === 'yearly' ? 'yearly' : 'monthly',
                    previous_plan_name: pmt.previous_plan_name || prevPlan?.name || null,
                    previous_billing_cycle: pmt.previous_billing_cycle || null,
                    team: t ? { id: t.id, name: t.name } : { id: pmt.team_id, name: pmt.team_name || 'Unknown Workspace' },
                    plan: p ? { id: p.id, name: p.name } : { id: pmt.plan_id, name: pmt.plan_name || 'Unknown Plan' },
                };
            })
            .filter((pmt) => {
                if (statusFilter && statusFilter !== 'all' && pmt.status !== statusFilter) return false;
                if (search) {
                    const haystack = [
                        pmt.team?.name,
                        pmt.trx_id,
                        pmt.payment_number,
                        pmt.sender_number,
                        pmt.plan?.name,
                    ]
                        .filter(Boolean)
                        .join(' ')
                        .toLowerCase();
                    if (!haystack.includes(search)) return false;
                }
                return true;
            });

        return renderInertia(req, res, 'Admin/Payments/Index', {
            page_title: 'Payment Verifications',
            payments: store.paginate(payments, req.query.page, 15, '/admin/payments', req.query),
            metrics: {
                pending: store.subscriptionPayments.filter((p) => p.status === 'pending').length,
                approved_this_month: store.subscriptionPayments.filter((p) => p.status === 'approved').length,
                revenue_this_month_bdt: store.subscriptionPayments
                    .filter((p) => p.status === 'approved')
                    .reduce((s, p) => s + Number(p.amount_bdt ?? p.amount ?? 0), 0),
            },
            filters: { status: statusFilter || 'pending', search: req.query.search || '' },
        });
    });

    router.post('/admin/payments/:payment/approve', (req, res) => {
        const redirectTarget = req.body.redirect_to === '/admin' ? '/admin' : '/admin/payments';
        const pmt = store.subscriptionPayments.find((x) => x.id === Number(req.params.payment));
        if (!pmt) {
            return inertiaRedirect(req, res, redirectTarget, { error: 'Payment record not found.' });
        }
        if (pmt.status === 'approved') {
            return inertiaRedirect(req, res, redirectTarget, { success: 'Payment was already approved.' });
        }

        pmt.status = 'approved';
        pmt.reviewed_at = store.nowIso();
        pmt.reviewer = req.currentUser ? { id: req.currentUser.id, name: req.currentUser.name } : null;

        const team = store.teams.find((t) => t.id === Number(pmt.team_id));
        const plan = store.plans.find((pl) => pl.id === Number(pmt.plan_id));
        const cycle = pmt.billing_cycle === 'yearly' ? 'yearly' : 'monthly';

        if (team && plan) {
            const days = cycle === 'yearly' ? 365 : 30;
            team.subscription = {
                ...(team.subscription || { id: store.genId(), team_id: team.id }),
                plan_id: plan.id,
                plan,
                status: 'active',
                billing_cycle: cycle,
                starts_at: store.todayStr(),
                ends_at: new Date(Date.now() + days * 86400000).toISOString().slice(0, 10),
                days_remaining: days,
                pending_request: null,
            };
            if (team.status !== 'suspended') {
                team.status = 'active';
            }
            syncTeamPendingRequest(team);
        }

        store.persist();
        return inertiaRedirect(req, res, redirectTarget, {
            success: team && plan
                ? `Payment ${pmt.payment_number || ''} approved — ${team.name} updated to ${plan.name} (${cycle}).`
                : 'Payment approved and tenant plan activated.',
        });
    });

    router.post('/admin/payments/:payment/reject', (req, res) => {
        const redirectTarget = req.body.redirect_to === '/admin' ? '/admin' : '/admin/payments';
        const p = store.subscriptionPayments.find((x) => x.id === Number(req.params.payment));
        if (!p) {
            return inertiaRedirect(req, res, redirectTarget, { error: 'Payment record not found.' });
        }

        p.status = 'rejected';
        p.reviewed_at = store.nowIso();
        p.reviewer = req.currentUser ? { id: req.currentUser.id, name: req.currentUser.name } : null;
        if (req.body.rejection_reason) {
            p.rejection_reason = String(req.body.rejection_reason).trim();
        }

        const team = store.teams.find((t) => t.id === Number(p.team_id));
        if (team) {
            syncTeamPendingRequest(team);
        }

        store.persist();
        return inertiaRedirect(req, res, redirectTarget, {
            success: `Payment ${p.payment_number || ''} rejected.`,
        });
    });

    router.get('/admin/site-settings', (req, res) => {
        return renderInertia(req, res, 'Admin/SiteSettings', {
            settings: {
                ...store.siteSettings,
                meta_description: store.siteSettings.hero_subtext,
                contact_address: 'Banani, Dhaka 1213, Bangladesh',
                contact_phone: store.siteSettings.support_phone,
                whatsapp_number: store.siteSettings.support_phone,
                facebook_page: 'https://facebook.com',
                facebook_url: 'https://facebook.com',
                linkedin_url: 'https://linkedin.com',
                twitter_url: 'https://x.com',
                youtube_url: 'https://youtube.com',
                footer_copyright: `© ${new Date().getFullYear()} InoManage. All rights reserved.`,
                terms_and_conditions: store.siteSettings.terms_content,
                privacy_policy: store.siteSettings.privacy_content,
                hero_slides: [],
                faqs: [],
                testimonials: [],
            },
        });
    });

    router.post('/admin/site-settings', (req, res) => {
        Object.assign(store.siteSettings, req.body);
        store.persist();
        return inertiaRedirect(req, res, '/admin/site-settings', { success: 'Site settings saved.' });
    });

    return router;
}
