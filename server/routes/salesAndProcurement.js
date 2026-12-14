import express from 'express';
import crypto from 'crypto';
import { getPlanModulesMap } from '../planModules.js';
import { getUserTeamRoleKey } from '../rolePermissions.js';
import {
    renderModernVoucherHtml,
    computeSupplierPreviousDue,
    computeCustomerPreviousDue,
    isPurchaseCommitted,
    fmtMoney,
} from '../utils/modernVoucherRenderer.js';

const PRINT_TOKEN_SECRET = process.env.PRINT_TOKEN_SECRET || crypto.randomBytes(32).toString('hex');

function createReportPrintToken(userId, teamId) {
    if (!userId || !teamId) return '';
    const payload = Buffer.from(
        JSON.stringify({ u: Number(userId), t: Number(teamId), exp: Date.now() + 2 * 60 * 60 * 1000 }),
        'utf8'
    ).toString('base64url');
    const sig = crypto.createHmac('sha256', PRINT_TOKEN_SECRET).update(payload).digest('base64url');
    return `${payload}.${sig}`;
}

function verifyReportPrintToken(token, store) {
    try {
        const raw = String(token || '').trim();
        const parts = raw.split('.');
        if (parts.length !== 2) return null;
        const [payloadB64, sigB64] = parts;
        const expectedSig = crypto.createHmac('sha256', PRINT_TOKEN_SECRET).update(payloadB64).digest('base64url');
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

function buildCompanyVoucherMeta(team, store) {
    const t = team || {};
    const brandName = t.name || store.siteSettings?.brand_name || 'RetailCore';
    return {
        name: brandName,
        legal_name: t.legal_name || brandName,
        address: t.address || '',
        phone: t.phone || '',
        email: t.email || '',
        bin_number: t.bin_number || t.tax_id || '',
        logo_url: t.logo_url || null,
        invoice_footer: t.invoice_footer || `Thank you for doing business with ${brandName}.`,
        currency_symbol: t.currency_symbol || '৳',
    };
}

export function createSalesAndProcurementRouter(store, inertia) {
    const router = express.Router();
    const { renderInertia, inertiaRedirect } = inertia;

    function getTeamId(req) {
        return req.currentTeam?.id ? Number(req.currentTeam.id) : null;
    }

    const DEFAULT_LOYALTY_CONFIG = {
        enabled: true,
        taka_per_point: 100,
        min_redeem_points: 400,
        taka_per_redeem_point: 1,
    };

    function getTeamLoyaltyConfig(teamId) {
        const team = store.teams.find((t) => Number(t.id) === Number(teamId));
        const cfg = team?.loyalty_config || {};
        const takaPerPoint = Number(cfg.taka_per_point);
        const minRedeemPoints = Number(cfg.min_redeem_points);
        const takaPerRedeemPoint = Number(cfg.taka_per_redeem_point);
        return {
            enabled: cfg.enabled !== undefined ? Boolean(cfg.enabled) : DEFAULT_LOYALTY_CONFIG.enabled,
            taka_per_point: Number.isFinite(takaPerPoint) && takaPerPoint >= 1 ? takaPerPoint : DEFAULT_LOYALTY_CONFIG.taka_per_point,
            min_redeem_points: Number.isFinite(minRedeemPoints) && minRedeemPoints >= 1 ? Math.floor(minRedeemPoints) : DEFAULT_LOYALTY_CONFIG.min_redeem_points,
            taka_per_redeem_point:
                Number.isFinite(takaPerRedeemPoint) && takaPerRedeemPoint > 0
                    ? takaPerRedeemPoint
                    : DEFAULT_LOYALTY_CONFIG.taka_per_redeem_point,
        };
    }

    function sanitizePhoneDigits(raw) {
        return String(raw ?? '').replace(/\D/g, '');
    }

    function validateElevenDigitPhone(raw, { required = false } = {}) {
        const trimmed = String(raw ?? '').trim();
        if (!trimmed) {
            if (required) {
                return { valid: false, digits: '', error: 'Phone number must be exactly 11 digits (e.g., 01712345678).' };
            }
            return { valid: true, digits: '', error: null };
        }
        const digits = sanitizePhoneDigits(trimmed);
        if (!/^\d{11}$/.test(digits)) {
            return {
                valid: false,
                digits,
                error: 'Phone number must be exactly 11 digits (e.g., 01712345678).',
            };
        }
        return { valid: true, digits, error: null };
    }

    function getCustomerLoyaltyPoints(customer, teamId) {
        if (!customer) return 0;
        if (typeof customer.loyalty_points === 'number' && Number.isFinite(customer.loyalty_points)) {
            return Math.max(0, Math.floor(customer.loyalty_points));
        }
        const cfg = getTeamLoyaltyConfig(teamId);
        const orders = store
            .forTeam(store.salesOrders, teamId)
            .filter((so) => Number(so.customer_id) === Number(customer.id) && so.status !== 'cancelled');
        const totalSpent = orders.reduce((s, o) => s + Number(o.total_amount || 0), 0);
        const earnedFromOrders = Math.floor(totalSpent / cfg.taka_per_point);
        const alreadyRedeemed = Math.max(0, Math.floor(Number(customer.loyalty_points_redeemed || 0)));
        return Math.max(0, earnedFromOrders - alreadyRedeemed);
    }

    function awardCustomerLoyaltyPoints(customer, teamId, purchaseAmount, orderNumber = '') {
        if (!customer) return 0;
        const cfg = getTeamLoyaltyConfig(teamId);
        if (!cfg.enabled) return 0;
        const earned = Math.floor(Math.max(0, Number(purchaseAmount || 0)) / cfg.taka_per_point);
        if (earned <= 0) return 0;
        const current = getCustomerLoyaltyPoints(customer, teamId);
        customer.loyalty_points = current + earned;
        customer.loyalty_points_earned = Math.max(0, Math.floor(Number(customer.loyalty_points_earned || current))) + earned;
        customer.loyalty_points_redeemed = Math.max(0, Math.floor(Number(customer.loyalty_points_redeemed || 0)));
        if (!Array.isArray(customer.loyalty_history)) customer.loyalty_history = [];
        customer.loyalty_history.unshift({
            id: store.genId(),
            type: 'earn',
            points: earned,
            amount: Number(purchaseAmount || 0),
            order_number: orderNumber || null,
            note: orderNumber ? `Earned from purchase ${orderNumber}` : 'Earned from purchase',
            created_at: store.nowIso(),
        });
        return earned;
    }

    function redeemCustomerLoyaltyPoints(customer, teamId, pointsToRedeem, { orderNumber = '', note = '' } = {}) {
        if (!customer) return { ok: false, error: 'Customer not found.' };
        const cfg = getTeamLoyaltyConfig(teamId);
        if (!cfg.enabled) {
            return { ok: false, error: 'Loyalty points program is currently disabled for this workspace.' };
        }
        const pts = Math.floor(Number(pointsToRedeem || 0));
        if (!Number.isFinite(pts) || pts < cfg.min_redeem_points) {
            return {
                ok: false,
                error: `Minimum ${cfg.min_redeem_points} points required to redeem.`,
            };
        }
        const current = getCustomerLoyaltyPoints(customer, teamId);
        if (pts > current) {
            return {
                ok: false,
                error: `Insufficient loyalty points. Available balance: ${current} pts.`,
            };
        }
        const discountValue = Number((pts * cfg.taka_per_redeem_point).toFixed(2));
        customer.loyalty_points = current - pts;
        customer.loyalty_points_earned = Math.max(current, Math.floor(Number(customer.loyalty_points_earned || current)));
        customer.loyalty_points_redeemed = Math.max(0, Math.floor(Number(customer.loyalty_points_redeemed || 0))) + pts;
        if (!Array.isArray(customer.loyalty_history)) customer.loyalty_history = [];
        customer.loyalty_history.unshift({
            id: store.genId(),
            type: 'redeem',
            points: pts,
            amount: discountValue,
            order_number: orderNumber || null,
            note: note || (orderNumber ? `Redeemed on ${orderNumber}` : 'Loyalty points redeemed'),
            created_at: store.nowIso(),
        });
        return { ok: true, points: pts, discountValue, remainingPoints: customer.loyalty_points };
    }

    function enrichCustomerLoyalty(c, teamId) {
        const cfg = getTeamLoyaltyConfig(teamId);
        const pts = getCustomerLoyaltyPoints(c, teamId);
        return {
            ...c,
            loyalty_points: pts,
            loyalty_points_earned: Math.max(pts, Math.floor(Number(c.loyalty_points_earned || pts))),
            loyalty_points_redeemed: Math.max(0, Math.floor(Number(c.loyalty_points_redeemed || 0))),
            can_redeem_points: cfg.enabled && pts >= cfg.min_redeem_points,
            points_needed_to_redeem: Math.max(0, cfg.min_redeem_points - pts),
            loyalty_history: Array.isArray(c.loyalty_history) ? c.loyalty_history.slice(0, 20) : [],
        };
    }

    // POS Terminal
    router.get('/pos', (req, res) => {
        const teamId = getTeamId(req);
        if (!teamId) return res.redirect('/admin');
        const teamWarehouses = store.forTeam(store.warehouses, teamId);
        const teamProducts = store.forTeam(store.products, teamId);
        const teamCustomers = store.forTeam(store.customers, teamId);
        const teamSalesOrders = store.forTeam(store.salesOrders, teamId);

        const defaultWh = teamWarehouses.find((w) => w.is_default) || teamWarehouses[0] || null;
        const requestedWh = req.query.warehouse_id ? store.getWarehouse(req.query.warehouse_id, teamId) : null;
        const selectedWarehouseId = requestedWh?.id || defaultWh?.id || 0;

        const posProducts = teamProducts.map((p) => {
            const hydrated = store.hydrateProduct(p);
            const whStock = selectedWarehouseId ? store.getProductAvailable(p.id, selectedWarehouseId, teamId) : 0;
            return {
                ...hydrated,
                warehouse_stock: whStock,
                available_stock: whStock,
            };
        });
        const defCust = teamCustomers.find((c) => c.is_default) || teamCustomers[0] || null;

        return renderInertia(req, res, 'POS/Index', {
            warehouses: teamWarehouses,
            selectedWarehouseId,
            categories: store.forTeam(store.categories, teamId),
            brands: store.forTeam(store.brands, teamId),
            products: posProducts,
            customers: teamCustomers.map((c) => enrichCustomerLoyalty(c, teamId)),
            defaultCustomerId: defCust?.id || null,
            financialAccounts: store.forTeam(store.financialAccounts, teamId),
            recentOrders: [...teamSalesOrders].reverse().slice(0, 10).map(store.hydrateSalesOrder),
            nextOrderNumber: `POS-${new Date().getFullYear()}-${String(teamSalesOrders.length + 1).padStart(3, '0')}`,
            loyaltyConfig: getTeamLoyaltyConfig(teamId),
        });
    });

    router.post('/pos/store', (req, res) => {
        const teamId = getTeamId(req);
        if (!teamId) return inertiaRedirect(req, res, '/admin', { error: 'No active workspace.' });
        const wantsJson = Boolean(req.headers['accept']?.includes('application/json') && !req.headers['x-inertia']);

        const items = Array.isArray(req.body.items) ? req.body.items : [];
        if (items.length === 0) {
            if (wantsJson) return res.status(422).json({ success: false, message: 'Cart is empty.' });
            return inertiaRedirect(req, res, '/pos', { error: 'Cart is empty.' });
        }

        const teamWarehouses = store.forTeam(store.warehouses, teamId);
        const teamCustomers = store.forTeam(store.customers, teamId);
        const teamAccounts = store.forTeam(store.financialAccounts, teamId);
        const teamSalesOrders = store.forTeam(store.salesOrders, teamId);

        const targetWh = req.body.warehouse_id ? store.getWarehouse(req.body.warehouse_id, teamId) : teamWarehouses[0] || null;
        let targetCust = null;

        if (req.body.customer_phone && String(req.body.customer_phone).trim()) {
            const phoneCheck = validateElevenDigitPhone(req.body.customer_phone, { required: true });
            if (!phoneCheck.valid) {
                if (wantsJson) return res.status(422).json({ success: false, message: phoneCheck.error });
                return inertiaRedirect(req, res, '/pos', { error: phoneCheck.error });
            }
            targetCust = teamCustomers.find((c) => sanitizePhoneDigits(c.phone) === phoneCheck.digits) || null;
            if (!targetCust) {
                targetCust = {
                    id: store.genId(),
                    team_id: teamId,
                    name: `Customer ${phoneCheck.digits}`,
                    email: '',
                    phone: phoneCheck.digits,
                    address: '',
                    company_name: '',
                    opening_balance: 0,
                    stage: 'active',
                    segment: 'Retail',
                    notes: '',
                    loyalty_points: 0,
                    loyalty_points_earned: 0,
                    loyalty_points_redeemed: 0,
                    loyalty_history: [],
                    is_default: false,
                };
                store.customers.push(targetCust);
            }
        } else {
            targetCust = req.body.customer_id ? store.getCustomer(req.body.customer_id, teamId) : teamCustomers[0] || null;
        }

        const warehouseId = targetWh?.id || null;
        const customerId = targetCust?.id || null;
        const discount = Math.max(0, Number(req.body.discount_amount || req.body.discount || 0));
        const shippingCost = Math.max(0, Number(req.body.shipping_cost || 0));

        let subtotal = 0;
        let computedItemTaxTotal = 0;
        let exclusiveItemTaxTotal = 0;
        const orderItems = items.map((it) => {
            const p = store.getProduct(it.product_id, teamId);
            const qty = Math.max(1, Number(it.quantity || 1));
            const price = Math.max(0, Number(it.unit_price ?? p?.selling_price ?? 0));
            const lineTotal = qty * price;
            const itemTaxRate = Math.max(0, Number(it.tax_rate ?? p?.tax_rate ?? 0));
            const itemTaxType = String(it.tax_type || p?.tax_type || 'exclusive').toLowerCase();
            const itemTaxAmt =
                itemTaxRate > 0 && itemTaxType !== 'exempt'
                    ? itemTaxType === 'inclusive'
                        ? Number(((lineTotal * itemTaxRate) / (100 + itemTaxRate)).toFixed(2))
                        : Number(((lineTotal * itemTaxRate) / 100).toFixed(2))
                    : 0;
            subtotal += lineTotal;
            computedItemTaxTotal += itemTaxAmt;
            if (itemTaxType !== 'inclusive') exclusiveItemTaxTotal += itemTaxAmt;
            return {
                id: store.genId(),
                product_id: p ? p.id : Number(it.product_id),
                product_variant_id: it.product_variant_id || null,
                quantity: qty,
                unit_price: price,
                tax_rate: itemTaxRate,
                tax_type: itemTaxType,
                tax_amount: itemTaxAmt,
                total_price: lineTotal,
            };
        });

        const hasExplicitTax = req.body.tax_amount !== undefined || req.body.tax !== undefined;
        const tax = Math.max(
            0,
            Number((hasExplicitTax ? Number(req.body.tax_amount ?? req.body.tax ?? 0) : computedItemTaxTotal).toFixed(2))
        );
        const allItemsInclusive = orderItems.length > 0 && orderItems.every((it) => it.tax_type === 'inclusive');
        const taxAddedToCustomerTotal = allItemsInclusive && !Number(req.body.manual_tax_rate || 0)
            ? 0
            : hasExplicitTax
              ? Math.min(tax, exclusiveItemTaxTotal > 0 ? tax : allItemsInclusive ? 0 : tax)
              : Number(exclusiveItemTaxTotal.toFixed(2));
        const preLoyaltyTotal = Math.max(0, subtotal - discount + taxAddedToCustomerTotal + shippingCost);
        const requestedRedeemPoints = Math.floor(Number(req.body.redeem_points || 0));
        let loyaltyPointsRedeemed = 0;
        let loyaltyDiscount = 0;

        // Snapshot customer's pre-order loyalty points BEFORE pushing the new order
        const preOrderPoints = targetCust ? getCustomerLoyaltyPoints(targetCust, teamId) : 0;
        if (targetCust && typeof targetCust.loyalty_points !== 'number') {
            targetCust.loyalty_points = preOrderPoints;
        }

        const orderId = store.genId();
        const orderNumber = `POS-${new Date().getFullYear()}-${String(teamSalesOrders.length + 1).padStart(3, '0')}`;

        if (requestedRedeemPoints > 0) {
            if (!targetCust) {
                const msg = 'Select a registered customer to redeem loyalty points.';
                if (wantsJson) return res.status(422).json({ success: false, message: msg });
                return inertiaRedirect(req, res, '/pos', { error: msg });
            }
            const redeemResult = redeemCustomerLoyaltyPoints(targetCust, teamId, requestedRedeemPoints, {
                orderNumber,
                note: `Redeemed at POS (${orderNumber})`,
            });
            if (!redeemResult.ok) {
                if (wantsJson) return res.status(422).json({ success: false, message: redeemResult.error });
                return inertiaRedirect(req, res, '/pos', { error: redeemResult.error });
            }
            loyaltyPointsRedeemed = redeemResult.points;
            loyaltyDiscount = Math.min(preLoyaltyTotal, redeemResult.discountValue);
        }

        const total = Math.max(0, preLoyaltyTotal - loyaltyDiscount);
        const tendered = Math.max(0, Number(req.body.tendered_amount ?? req.body.paid_amount ?? total));
        const paid = Math.min(total, Math.max(0, Number(req.body.paid_amount ?? total)));
        const due = Math.max(0, total - paid);
        const changeAmount = Math.max(0, tendered - total);

        // Award loyalty points: 100 Taka purchase = 1 Point
        const pointsEarned = targetCust ? awardCustomerLoyaltyPoints(targetCust, teamId, total, orderNumber) : 0;

        const order = {
            id: orderId,
            team_id: teamId,
            order_number: orderNumber,
            customer_id: customerId,
            warehouse_id: warehouseId,
            order_date: store.todayStr(),
            status: 'delivered',
            payment_status: due <= 0 ? 'paid' : paid > 0 ? 'partial' : 'unpaid',
            subtotal,
            tax_amount: tax,
            discount_amount: discount + loyaltyDiscount,
            loyalty_discount: loyaltyDiscount,
            loyalty_points_redeemed: loyaltyPointsRedeemed,
            loyalty_points_earned: pointsEarned,
            total_amount: total,
            paid_amount: paid,
            due_amount: due,
            tendered_amount: tendered,
            change_amount: changeAmount,
            notes: req.body.notes || 'POS Sale',
            source: 'pos',
            items: orderItems,
            created_at: store.nowIso(),
        };
        store.salesOrders.push(order);

        if (warehouseId) {
            orderItems.forEach((it) => {
                store.deductWarehouseStock(
                    it.product_id,
                    warehouseId,
                    it.quantity,
                    `POS Sale ${orderNumber}`,
                    'sales_order',
                    orderId,
                    req.currentUser?.id || 2,
                    teamId
                );
            });
        }

        const acc = teamAccounts.find((a) => a.id === Number(req.body.financial_account_id)) || teamAccounts[0];
        if (acc && paid > 0) acc.current_balance += paid;

        store.persist();

        const updatedCustomer = targetCust ? enrichCustomerLoyalty(targetCust, teamId) : null;

        if (wantsJson) {
            return res.json({
                success: true,
                order_id: order.id,
                order_number: order.order_number,
                total_amount: order.total_amount,
                paid_amount: order.paid_amount,
                tendered_amount: order.tendered_amount,
                change_amount: order.change_amount,
                due_amount: order.due_amount,
                loyalty_discount: loyaltyDiscount,
                points_redeemed: loyaltyPointsRedeemed,
                points_earned: pointsEarned,
                customer_loyalty_points: updatedCustomer ? updatedCustomer.loyalty_points : 0,
                customer: updatedCustomer,
                pos_slip_url: `/sales/${order.id}/pos`,
                invoice_url: `/sales/${order.id}/invoice`,
                pos_invoice_page_url: `/pos/invoice/${order.id}`,
                order: store.hydrateSalesOrder(order),
            });
        }
        return inertiaRedirect(req, res, warehouseId ? `/pos?warehouse_id=${warehouseId}` : '/pos', {
            success: `POS Order ${orderNumber} completed.${pointsEarned > 0 ? ` (+${pointsEarned} loyalty pts earned)` : ''}`,
        });
    });

    router.post('/pos/customer/store', (req, res) => {
        const teamId = getTeamId(req);
        const wantsJson = Boolean(req.headers['accept']?.includes('application/json') && !req.headers['x-inertia']);
        if (!teamId) return res.status(403).json({ error: 'No active workspace.' });

        const phoneCheck = validateElevenDigitPhone(req.body.phone, { required: true });
        if (!phoneCheck.valid) {
            if (wantsJson) return res.status(422).json({ success: false, message: phoneCheck.error });
            return inertiaRedirect(req, res, '/pos', { error: phoneCheck.error });
        }

        const existing = store
            .forTeam(store.customers, teamId)
            .find((x) => sanitizePhoneDigits(x.phone) === phoneCheck.digits);
        if (existing) {
            const enrichedExisting = enrichCustomerLoyalty(existing, teamId);
            if (wantsJson) return res.json({ success: true, customer: enrichedExisting });
            return inertiaRedirect(req, res, '/pos', { success: `Customer "${existing.name}" selected.` });
        }

        const c = {
            id: store.genId(),
            team_id: teamId,
            name: String(req.body.name || '').trim() || `Customer ${phoneCheck.digits}`,
            email: String(req.body.email || '').trim(),
            phone: phoneCheck.digits,
            address: String(req.body.address || '').trim(),
            company_name: String(req.body.company_name || '').trim(),
            opening_balance: Number(req.body.opening_balance || 0),
            stage: 'active',
            segment: 'Retail',
            notes: '',
            loyalty_points: 0,
            loyalty_points_earned: 0,
            loyalty_points_redeemed: 0,
            loyalty_history: [],
            is_default: false,
        };
        store.customers.push(c);
        store.persist();
        const enriched = enrichCustomerLoyalty(c, teamId);
        if (wantsJson) {
            return res.json({ success: true, customer: enriched });
        }
        return inertiaRedirect(req, res, '/pos', { success: `Customer "${c.name}" added.` });
    });

    router.get(['/pos/invoice', '/pos/invoice/:order'], (req, res) => {
        const teamId = getTeamId(req);
        const teamOrders = store.forTeam(store.salesOrders, teamId);
        const order = req.params.order ? teamOrders.find((o) => o.id === Number(req.params.order)) : teamOrders[teamOrders.length - 1];
        if (!order) return res.status(404).send('Order not found');
        const hydrated = store.hydrateSalesOrder(order);
        const company = buildCompanyVoucherMeta(req.currentTeam, store);
        const sym = company.currency_symbol;
        const rows = (hydrated.items || []).map((it) => ({
            name: it.product?.name || 'Item',
            size_style: it.product?.size_style || '',
            barcode: it.product?.barcode || '',
            sku: it.product?.sku || '',
            qty: Number(it.quantity || 0),
            unit: it.product?.unit || 'PCS',
            price: Number(it.unit_price || 0),
            discount: Number(it.discount || 0),
            total: Number(it.total_price || 0),
        }));
        const subtotalAmt = Number(hydrated.subtotal || 0);
        const discountAmt = Number(hydrated.discount_amount || 0);
        const taxAmt = Number(hydrated.tax_amount || 0);
        const totalAmt = Number(hydrated.total_amount || 0);
        const paidAmt = Number(hydrated.paid_amount || 0);
        const dueAmt = Number(hydrated.due_amount || 0);
        const prevDue = hydrated.customer_id
            ? computeCustomerPreviousDue(store, teamId, hydrated.customer_id, order)
            : 0;
        const presentDue = Number((prevDue + dueAmt).toFixed(2));

        const summaryLines = [
            { label: 'Gross Subtotal', amount: subtotalAmt },
            ...(discountAmt > 0 ? [{ label: 'Discount (-)', value: `-${fmtMoney(discountAmt, sym)}`, type: 'discount' }] : []),
            ...(taxAmt > 0 ? [{ label: 'VAT / Tax', amount: taxAmt }] : []),
            { label: 'Net Invoice Total', amount: totalAmt, type: 'subtotal' },
            ...(prevDue > 0
                ? [
                      { label: 'Customer Previous Due (+)', amount: prevDue, type: 'previous_due' },
                      { label: 'Total Receivable', amount: Number((totalAmt + prevDue).toFixed(2)), type: 'total_payable' },
                  ]
                : []),
            { label: `Amount Paid (${String(hydrated.payment_method || 'Cash').toUpperCase()})`, amount: paidAmt, type: 'paid' },
            {
                label: prevDue > 0 ? 'Present Outstanding Due' : 'Balance Due',
                amount: presentDue,
                type: 'due_highlight',
                subtext: presentDue <= 0 ? 'Settled in full' : 'Receivable balance',
            },
        ];

        return res.send(
            renderModernVoucherHtml({
                documentType: 'POS Sales Receipt',
                documentNo: hydrated.order_number || `POS-${hydrated.id}`,
                status: hydrated.payment_status || hydrated.status || 'PAID',
                issueDate: hydrated.order_date || '',
                company,
                partyTitle: 'Customer',
                party: {
                    name: hydrated.customer?.name || 'Walk-in Customer',
                    phone: hydrated.customer?.phone || '',
                    email: hydrated.customer?.email || '',
                    address: hydrated.customer?.address || '',
                },
                metaTitle: 'Fulfillment & Terminal',
                metaRows: [
                    { label: 'Outlet / Warehouse', value: hydrated.warehouse?.name || 'Main Store' },
                    { label: 'Channel', value: 'Point of Sale (POS)' },
                ],
                paymentTitle: 'Dates & Settlement',
                paymentRows: [
                    { label: 'Sale Date', value: hydrated.order_date || '—', mono: true },
                    { label: 'Payment Method', value: String(hydrated.payment_method || 'CASH').toUpperCase(), mono: true },
                    { label: 'Payment Status', value: String(hydrated.payment_status || 'PAID').toUpperCase() },
                ],
                priceColumnLabel: 'Unit Price',
                showSkuColumn: true,
                rows,
                summaryLines,
                wordsAmount: totalAmt,
                wordsLabel: 'Net Total in Words',
                notes: hydrated.notes || 'Thank you for shopping with us.',
                signatures: ['Cashier / Sales Desk', 'Verified By', 'Customer Signature'],
                autoPrint: req.query.print === '1',
            })
        );
    });

    // Sales Orders
    router.get('/sales', (req, res) => {
        const teamId = getTeamId(req);
        if (!teamId) return res.redirect('/admin');
        const search = String(req.query.search || '').toLowerCase();
        const status = req.query.status || '';
        const paymentStatus = req.query.payment_status || '';
        const customerId = req.query.customer_id ? Number(req.query.customer_id) : null;

        const teamSalesOrders = store.forTeam(store.salesOrders, teamId);
        let list = [...teamSalesOrders].reverse().map(store.hydrateSalesOrder);
        if (search) {
            list = list.filter((o) => o.order_number.toLowerCase().includes(search) || (o.customer?.name || '').toLowerCase().includes(search));
        }
        if (status) list = list.filter((o) => o.status === status);
        if (paymentStatus) list = list.filter((o) => o.payment_status === paymentStatus);
        if (customerId) list = list.filter((o) => o.customer_id === customerId);

        return renderInertia(req, res, 'Sales/Index', {
            orders: store.paginate(list, req.query.page, 15, '/sales', req.query),
            customers: store.forTeam(store.customers, teamId),
            warehouses: store.forTeam(store.warehouses, teamId),
            financialAccounts: store.forTeam(store.financialAccounts, teamId),
            metrics: {
                total_orders: teamSalesOrders.length,
                total_revenue: teamSalesOrders.reduce((s, o) => s + Number(o.total_amount || 0), 0),
                total_collected: teamSalesOrders.reduce((s, o) => s + Number(o.paid_amount || 0), 0),
                total_due: teamSalesOrders.reduce((s, o) => s + Number(o.due_amount || 0), 0),
            },
            filters: {
                search: req.query.search || '',
                status,
                payment_status: paymentStatus,
                customer_id: req.query.customer_id || '',
            },
        });
    });

    router.get('/sales/create', (req, res) => {
        const teamId = getTeamId(req);
        if (!teamId) return res.redirect('/admin');
        const teamWarehouses = store.forTeam(store.warehouses, teamId);
        const defWh = teamWarehouses.find((w) => w.is_default) || teamWarehouses[0] || null;
        return renderInertia(req, res, 'Sales/Create', {
            customers: store.forTeam(store.customers, teamId),
            warehouses: teamWarehouses,
            products: store.forTeam(store.products, teamId).map(store.hydrateProduct),
            financialAccounts: store.forTeam(store.financialAccounts, teamId),
            defaultWarehouseId: defWh?.id || null,
            todayDate: store.todayStr(),
        });
    });

    router.post('/sales', (req, res) => {
        const teamId = getTeamId(req);
        if (!teamId) return inertiaRedirect(req, res, '/admin', { error: 'No active workspace.' });

        const items = Array.isArray(req.body.items) ? req.body.items : [];
        const teamWarehouses = store.forTeam(store.warehouses, teamId);
        const teamCustomers = store.forTeam(store.customers, teamId);
        const teamAccounts = store.forTeam(store.financialAccounts, teamId);
        const teamSalesOrders = store.forTeam(store.salesOrders, teamId);

        const targetWh = req.body.warehouse_id ? store.getWarehouse(req.body.warehouse_id, teamId) : teamWarehouses[0] || null;
        const warehouseId = targetWh?.id || null;

        let customerObj = null;
        if (req.body.customer_mode === 'new' && req.body.new_customer_name) {
            const phoneCheck = validateElevenDigitPhone(req.body.new_customer_phone, { required: false });
            if (!phoneCheck.valid) {
                if (req.session) req.session.errors = { new_customer_phone: phoneCheck.error };
                return inertiaRedirect(req, res, '/sales/create', { error: phoneCheck.error });
            }
            const newCust = {
                id: store.genId(),
                team_id: teamId,
                name: String(req.body.new_customer_name).trim(),
                phone: phoneCheck.digits,
                address: String(req.body.new_customer_address || '').trim(),
                email: String(req.body.new_customer_email || '').trim(),
                company_name: '',
                opening_balance: 0,
                loyalty_points: 0,
                loyalty_points_earned: 0,
                loyalty_points_redeemed: 0,
                loyalty_history: [],
                is_default: false,
            };
            store.customers.push(newCust);
            customerObj = newCust;
        } else {
            customerObj = req.body.customer_id ? store.getCustomer(req.body.customer_id, teamId) : teamCustomers[0] || null;
        }
        const customerId = customerObj?.id || null;

        const discount = Math.max(0, Number(req.body.discount_amount || 0));
        let subtotal = 0;
        let computedItemTaxTotal = 0;
        let exclusiveItemTaxTotal = 0;
        const orderItems = items.map((it) => {
            const p = store.getProduct(it.product_id, teamId);
            const qty = Math.max(1, Number(it.quantity || 1));
            const price = Math.max(0, Number(it.unit_price ?? p?.selling_price ?? 0));
            const lineTotal = qty * price;
            const itemTaxRate = Math.max(0, Number(it.tax_rate ?? p?.tax_rate ?? 0));
            const itemTaxType = String(it.tax_type || p?.tax_type || 'exclusive').toLowerCase();
            const itemTaxAmt =
                itemTaxRate > 0 && itemTaxType !== 'exempt'
                    ? itemTaxType === 'inclusive'
                        ? Number(((lineTotal * itemTaxRate) / (100 + itemTaxRate)).toFixed(2))
                        : Number(((lineTotal * itemTaxRate) / 100).toFixed(2))
                    : 0;
            subtotal += lineTotal;
            computedItemTaxTotal += itemTaxAmt;
            if (itemTaxType !== 'inclusive') exclusiveItemTaxTotal += itemTaxAmt;
            return {
                id: store.genId(),
                product_id: p ? p.id : Number(it.product_id),
                product_variant_id: null,
                quantity: qty,
                unit_price: price,
                tax_rate: itemTaxRate,
                tax_type: itemTaxType,
                tax_amount: itemTaxAmt,
                total_price: lineTotal,
            };
        });
        const hasExplicitTax = req.body.tax_amount !== undefined;
        const tax = Math.max(0, Number((hasExplicitTax ? Number(req.body.tax_amount || 0) : computedItemTaxTotal).toFixed(2)));
        const manualRate = Number(req.body.tax_rate || 0);
        const allItemsInclusive = orderItems.length > 0 && orderItems.every((it) => it.tax_type === 'inclusive');
        const taxAddedToCustomerTotal =
            manualRate > 0 ? tax : allItemsInclusive ? 0 : hasExplicitTax ? tax : Number(exclusiveItemTaxTotal.toFixed(2));
        const shippingCost = Math.max(0, Number(req.body.shipping_cost || 0));
        const total = Math.max(0, subtotal - discount + taxAddedToCustomerTotal + shippingCost);
        const paid = Math.max(0, Number(req.body.paid_amount || 0));
        const due = Math.max(0, total - paid);
        const orderId = store.genId();
        const orderNumber = `SO-${new Date().getFullYear()}-${String(teamSalesOrders.length + 1).padStart(3, '0')}`;

        // Snapshot pre-order points then award 1 point per 100 Taka purchase
        if (customerObj && typeof customerObj.loyalty_points !== 'number') {
            customerObj.loyalty_points = getCustomerLoyaltyPoints(customerObj, teamId);
        }
        const pointsEarned = customerObj ? awardCustomerLoyaltyPoints(customerObj, teamId, total, orderNumber) : 0;

        store.salesOrders.push({
            id: orderId,
            team_id: teamId,
            order_number: orderNumber,
            customer_id: customerId,
            warehouse_id: warehouseId,
            order_date: req.body.order_date || store.todayStr(),
            status: 'confirmed',
            payment_status: due <= 0 ? 'paid' : paid > 0 ? 'partial' : 'unpaid',
            subtotal,
            tax_amount: tax,
            discount_amount: discount,
            loyalty_points_earned: pointsEarned,
            total_amount: total,
            paid_amount: paid,
            due_amount: due,
            tendered_amount: paid,
            change_amount: 0,
            notes: req.body.notes || '',
            source: 'sales',
            items: orderItems,
            created_at: store.nowIso(),
        });
        if (paid > 0) {
            const acc = teamAccounts.find((a) => a.id === Number(req.body.financial_account_id)) || teamAccounts[0];
            if (acc) acc.current_balance += paid;
        }
        store.persist();
        return inertiaRedirect(req, res, '/sales', {
            success: `Sales Order ${orderNumber} created.${pointsEarned > 0 ? ` (+${pointsEarned} loyalty pts earned)` : ''}`,
        });
    });

    router.post('/sales/:order/confirm', (req, res) => {
        const teamId = getTeamId(req);
        const o = store.salesOrders.find((x) => x.id === Number(req.params.order) && Number(x.team_id) === teamId);
        if (o) o.status = 'confirmed';
        return inertiaRedirect(req, res, '/sales', { success: 'Sales order confirmed.' });
    });

    router.post('/sales/:order/dispatch', (req, res) => {
        const teamId = getTeamId(req);
        const o = store.salesOrders.find((x) => x.id === Number(req.params.order) && Number(x.team_id) === teamId);
        if (o && o.status !== 'dispatched' && o.status !== 'delivered') {
            o.status = 'dispatched';
            if (o.warehouse_id) {
                o.items.forEach((it) => {
                    store.deductWarehouseStock(
                        it.product_id,
                        o.warehouse_id,
                        it.quantity,
                        `Dispatch ${o.order_number}`,
                        'sales_order',
                        o.id,
                        req.currentUser?.id || 2,
                        teamId
                    );
                });
            }
        }
        return inertiaRedirect(req, res, '/sales', { success: 'Order dispatched and stock deducted.' });
    });

    router.post('/sales/:order/complete', (req, res) => {
        const teamId = getTeamId(req);
        const o = store.salesOrders.find((x) => x.id === Number(req.params.order) && Number(x.team_id) === teamId);
        if (o) o.status = 'delivered';
        return inertiaRedirect(req, res, '/sales', { success: 'Order marked delivered.' });
    });

    router.post('/sales/:order/cancel', (req, res) => {
        const teamId = getTeamId(req);
        const o = store.salesOrders.find((x) => x.id === Number(req.params.order) && Number(x.team_id) === teamId);
        if (o) o.status = 'cancelled';
        return inertiaRedirect(req, res, '/sales', { success: 'Order cancelled.' });
    });

    router.post('/sales/:order/pay', (req, res) => {
        const teamId = getTeamId(req);
        const o = store.salesOrders.find((x) => x.id === Number(req.params.order) && Number(x.team_id) === teamId);
        const amt = Number(req.body.amount || 0);
        if (o && amt > 0) {
            o.paid_amount = Number(o.paid_amount || 0) + amt;
            o.due_amount = Math.max(0, Number(o.total_amount) - o.paid_amount);
            o.payment_status = o.due_amount <= 0 ? 'paid' : 'partial';
            const teamAccounts = store.forTeam(store.financialAccounts, teamId);
            const acc = teamAccounts.find((a) => a.id === Number(req.body.financial_account_id)) || teamAccounts[0];
            if (acc) acc.current_balance += amt;
        }
        return inertiaRedirect(req, res, '/sales', { success: 'Payment recorded.' });
    });

    router.get(['/sales/:order/invoice', '/sales/:order/pos', '/sales/:order/receipt', '/sales/:order/packing-slip'], (req, res) => {
        const teamId = getTeamId(req);
        const o = store.salesOrders.find((x) => x.id === Number(req.params.order) && Number(x.team_id) === teamId);
        if (!o) return res.status(404).send('Order not found');
        const hydrated = store.hydrateSalesOrder(o);
        const company = buildCompanyVoucherMeta(req.currentTeam, store);
        const sym = company.currency_symbol;
        const isPackingSlip = req.path.endsWith('/packing-slip');
        const isPosReceipt = req.path.endsWith('/pos') || req.path.endsWith('/receipt');

        const rows = (hydrated.items || []).map((it) => ({
            name: it.product?.name || 'Item',
            size_style: it.product?.size_style || '',
            barcode: it.product?.barcode || '',
            sku: it.product?.sku || '',
            qty: Number(it.quantity || 0),
            unit: it.product?.unit || 'PCS',
            price: Number(it.unit_price || 0),
            discount: Number(it.discount || 0),
            total: Number(it.total_price || 0),
        }));

        const subtotalAmt = Number(hydrated.subtotal || 0);
        const discountAmt = Number(hydrated.discount_amount || 0);
        const taxAmt = Number(hydrated.tax_amount || 0);
        const totalAmt = Number(hydrated.total_amount || 0);
        const paidAmt = Number(hydrated.paid_amount || 0);
        const dueAmt = Number(hydrated.due_amount || 0);
        const prevDue = hydrated.customer_id
            ? computeCustomerPreviousDue(store, teamId, hydrated.customer_id, o)
            : 0;
        const presentDue = Number((prevDue + dueAmt).toFixed(2));

        const summaryLines = isPackingSlip
            ? [
                  { label: 'Total Line Items', value: String(rows.length) },
                  { label: 'Total Units Dispatched', value: String(rows.reduce((s, r) => s + r.qty, 0)), type: 'subtotal' },
                  { label: 'Dispatch Status', value: String(hydrated.status || 'CONFIRMED').toUpperCase() },
              ]
            : [
                  { label: 'Gross Subtotal', amount: subtotalAmt },
                  ...(discountAmt > 0 ? [{ label: 'Discount (-)', value: `-${fmtMoney(discountAmt, sym)}`, type: 'discount' }] : []),
                  ...(taxAmt > 0 ? [{ label: 'VAT / Tax', amount: taxAmt }] : []),
                  { label: 'Net Invoice Total', amount: totalAmt, type: 'subtotal' },
                  ...(prevDue > 0
                      ? [
                            { label: 'Customer Previous Due (+)', amount: prevDue, type: 'previous_due' },
                            { label: 'Total Receivable', amount: Number((totalAmt + prevDue).toFixed(2)), type: 'total_payable' },
                        ]
                      : []),
                  { label: `Amount Paid (${String(hydrated.payment_method || 'Cash').toUpperCase()})`, amount: paidAmt, type: 'paid' },
                  {
                      label: prevDue > 0 ? 'Present Outstanding Due' : 'Outstanding Balance',
                      amount: presentDue,
                      type: 'due_highlight',
                      subtext: presentDue <= 0 ? 'Paid in full' : 'Current receivable due',
                  },
              ];

        return res.send(
            renderModernVoucherHtml({
                documentType: isPackingSlip ? 'Packing Slip' : isPosReceipt ? 'Sales Receipt' : 'Sales Tax Invoice',
                documentNo: hydrated.order_number || `INV-${hydrated.id}`,
                status: hydrated.payment_status || hydrated.status || 'CONFIRMED',
                issueDate: hydrated.order_date || '',
                dueDate: hydrated.due_date || '',
                company,
                partyTitle: 'Bill To (Customer)',
                party: {
                    name: hydrated.customer?.name || 'Walk-in Customer',
                    phone: hydrated.customer?.phone || '',
                    email: hydrated.customer?.email || '',
                    address: hydrated.customer?.address || '',
                },
                metaTitle: 'Fulfillment & Dispatch',
                metaRows: [
                    { label: 'Warehouse Hub', value: hydrated.warehouse?.name || 'Main Warehouse' },
                    { label: 'Order Status', value: String(hydrated.status || 'CONFIRMED').toUpperCase() },
                ],
                paymentTitle: 'Dates & Settlement',
                paymentRows: [
                    { label: 'Invoice Date', value: hydrated.order_date || '—', mono: true },
                    ...(hydrated.due_date ? [{ label: 'Due Date', value: hydrated.due_date, mono: true }] : []),
                    { label: 'Payment Method', value: String(hydrated.payment_method || 'CASH').toUpperCase(), mono: true },
                ],
                priceColumnLabel: 'Unit Price',
                showSkuColumn: true,
                hidePrices: isPackingSlip,
                rows,
                summaryLines,
                wordsAmount: isPackingSlip ? null : totalAmt,
                wordsLabel: 'Net Invoice in Words',
                notes: hydrated.notes || 'Goods once sold are subject to standard return policy.',
                signatures: isPackingSlip
                    ? ['Packed By', 'Checked By', 'Received By']
                    : ['Prepared By', 'Accounts Verified', 'Customer Signature'],
                autoPrint: req.query.print === '1',
            })
        );
    });

    // Purchases
    router.get('/purchases', (req, res) => {
        const teamId = getTeamId(req);
        if (!teamId) return res.redirect('/admin');
        const search = String(req.query.search || '').toLowerCase();
        const status = req.query.status || '';
        const supplierId = req.query.supplier_id ? Number(req.query.supplier_id) : null;

        const teamPOs = store.forTeam(store.purchaseOrders, teamId);
        let list = [...teamPOs].reverse().map(store.hydratePurchaseOrder);
        if (search) list = list.filter((o) => o.order_number.toLowerCase().includes(search) || (o.supplier?.name || '').toLowerCase().includes(search));
        if (status) list = list.filter((o) => o.status === status);
        if (supplierId) list = list.filter((o) => o.supplier_id === supplierId);

        const committedPOs = teamPOs.filter(isPurchaseCommitted);
        const pendingApprovalsCount = teamPOs.filter((o) => String(o.status || '').toLowerCase() === 'pending_approval').length;
        const pendingOrdersCount = teamPOs.filter((o) => ['pending_approval', 'draft', 'ordered', 'partially_received'].includes(String(o.status || '').toLowerCase())).length;
        const totalPayables = committedPOs.reduce((s, o) => s + Number(o.due_amount || 0), 0);

        return renderInertia(req, res, 'Purchases/Index', {
            orders: store.paginate(list, req.query.page, 15, '/purchases', req.query),
            suppliers: store.forTeam(store.suppliers, teamId),
            warehouses: store.forTeam(store.warehouses, teamId),
            financialAccounts: store.forTeam(store.financialAccounts, teamId),
            metrics: {
                total_inbound: teamPOs.length,
                total_orders: teamPOs.length,
                pending_approvals: pendingApprovalsCount,
                pending_orders: pendingOrdersCount,
                total_payables: Number(totalPayables.toFixed(2)),
                total_spend: committedPOs.reduce((s, o) => s + Number(o.total_amount || 0), 0),
                total_paid: committedPOs.reduce((s, o) => s + Number(o.paid_amount || 0), 0),
                total_due: Number(totalPayables.toFixed(2)),
            },
            filters: { search: req.query.search || '', status, supplier_id: req.query.supplier_id || '' },
            printToken: createReportPrintToken(req.currentUser?.id, teamId),
        });
    });

    // Dedicated Purchase Pending Approval Queue
    router.get('/purchases/pending-approvals', (req, res) => {
        const teamId = getTeamId(req);
        if (!teamId) return res.redirect('/admin');
        const tab = String(req.query.tab || 'pending_approval').trim().toLowerCase(); // 'pending_approval' | 'draft' | 'approved' | 'rejected' | 'all'
        const search = String(req.query.search || '').trim().toLowerCase();
        const supplierId = req.query.supplier_id ? Number(req.query.supplier_id) : null;
        const warehouseId = req.query.warehouse_id ? Number(req.query.warehouse_id) : null;

        const isVoucher = (po) =>
            po.document_type === 'purchase_invoice' ||
            String(po.voucher_no || po.order_number || '').toUpperCase().startsWith('PV-');

        const allVouchers = store
            .forTeam(store.purchaseOrders, teamId)
            .filter((po) => isVoucher(po) || String(po.status || '').toLowerCase() === 'pending_approval')
            .reverse()
            .map(store.hydratePurchaseOrder);

        const pendingList = allVouchers.filter((v) => String(v.status || '').toLowerCase() === 'pending_approval');
        const draftList = allVouchers.filter((v) => String(v.status || '').toLowerCase() === 'draft');
        const approvedList = allVouchers.filter((v) => String(v.status || '').toLowerCase() === 'received');
        const rejectedList = allVouchers.filter((v) => String(v.status || '').toLowerCase() === 'rejected');

        let list = allVouchers;
        if (tab === 'pending_approval') list = pendingList;
        else if (tab === 'draft') list = draftList;
        else if (tab === 'approved') list = approvedList;
        else if (tab === 'rejected') list = rejectedList;

        if (supplierId) list = list.filter((v) => Number(v.supplier_id) === supplierId);
        if (warehouseId) list = list.filter((v) => Number(v.warehouse_id) === warehouseId);
        if (search) {
            list = list.filter((v) => {
                const itemsText = (v.items || [])
                    .map((it) => `${it.product?.name || ''} ${it.product?.size_style || ''} ${it.product?.sku || ''}`)
                    .join(' ');
                const hay = [
                    v.voucher_no,
                    v.order_number,
                    v.po_number,
                    v.supplier_invoice_number,
                    v.supplier?.name,
                    v.supplier?.phone,
                    v.warehouse?.name,
                    itemsText,
                ]
                    .filter(Boolean)
                    .join(' ')
                    .toLowerCase();
                return hay.includes(search);
            });
        }

        const pendingTotalQty = pendingList.reduce(
            (sum, v) => sum + (v.items || []).reduce((s, it) => s + Number(it.quantity || 0), 0),
            0
        );
        const pendingTotalValue = pendingList.reduce((sum, v) => sum + Number(v.total_amount || 0), 0);

        return renderInertia(req, res, 'Purchases/PendingApprovals', {
            vouchers: store.paginate(list, req.query.page, 15, '/purchases/pending-approvals', req.query),
            suppliers: store.forTeam(store.suppliers, teamId),
            warehouses: store.forTeam(store.warehouses, teamId),
            counts: {
                pending_approval: pendingList.length,
                draft: draftList.length,
                approved: approvedList.length,
                rejected: rejectedList.length,
                all: allVouchers.length,
            },
            metrics: {
                pending_count: pendingList.length,
                pending_qty: Number(pendingTotalQty.toFixed(2)),
                pending_value: Number(pendingTotalValue.toFixed(2)),
                approved_count: approvedList.length,
                rejected_count: rejectedList.length,
            },
            filters: {
                tab,
                search: req.query.search || '',
                supplier_id: req.query.supplier_id || '',
                warehouse_id: req.query.warehouse_id || '',
            },
            printToken: createReportPrintToken(req.currentUser?.id, teamId),
        });
    });

    function escapePrHtml(val) {
        return String(val ?? '')
            .replace(/&/g, '&amp;')
            .replace(/</g, '&lt;')
            .replace(/>/g, '&gt;')
            .replace(/"/g, '&quot;')
            .replace(/'/g, '&#39;');
    }

    function computePurchaseReportData(teamId, query = {}) {
        const fromDate = String(query.from_date || '').trim();
        const toDate = String(query.to_date || '').trim();
        const docType = String(query.doc_type || 'all').trim().toLowerCase(); // 'all' | 'pv' | 'po'
        const supplierId = query.supplier_id ? Number(query.supplier_id) : null;
        const warehouseId = query.warehouse_id ? Number(query.warehouse_id) : null;
        const paymentStatus = String(query.payment_status || 'all').trim().toLowerCase(); // 'all' | 'paid' | 'partial' | 'unpaid'
        const search = String(query.search || '').trim().toLowerCase();

        const teamProducts = store.forTeam(store.products, teamId).map(store.hydrateProduct);
        const productMap = new Map(teamProducts.map((p) => [Number(p.id), p]));

        const allRecords = store
            .forTeam(store.purchaseOrders, teamId)
            .filter(isPurchaseCommitted)
            .map(store.hydratePurchaseOrder);

        const filtered = allRecords
            .filter((rec) => {
                const isPv =
                    rec.document_type === 'purchase_invoice' ||
                    String(rec.voucher_no || rec.order_number || '')
                        .toUpperCase()
                        .startsWith('PV-');
                if (docType === 'pv' && !isPv) return false;
                if (docType === 'po' && isPv) return false;

                const recDate = String(rec.order_date || '').slice(0, 10);
                if (fromDate && recDate && recDate < fromDate) return false;
                if (toDate && recDate && recDate > toDate) return false;

                if (supplierId && Number(rec.supplier_id) !== supplierId) return false;
                if (warehouseId && Number(rec.warehouse_id) !== warehouseId) return false;

                const recPayStatus = String(
                    rec.payment_status ||
                        (Number(rec.due_amount || 0) <= 0 ? 'paid' : Number(rec.paid_amount || 0) > 0 ? 'partial' : 'unpaid')
                ).toLowerCase();
                if (paymentStatus !== 'all' && recPayStatus !== paymentStatus) return false;

                if (search) {
                    const itemHay = (rec.items || [])
                        .map((it) => {
                            const prod = productMap.get(Number(it.product_id)) || it.product || {};
                            return `${prod.name || ''} ${prod.size_style || ''} ${prod.sku || ''} ${prod.barcode || ''}`;
                        })
                        .join(' ');
                    const hay = [
                        rec.voucher_no,
                        rec.order_number,
                        rec.po_number,
                        rec.supplier?.name,
                        rec.supplier?.phone,
                        rec.supplier_invoice_number,
                        rec.supplier_ref,
                        rec.warehouse?.name,
                        itemHay,
                    ]
                        .filter(Boolean)
                        .join(' ')
                        .toLowerCase();
                    if (!hay.includes(search)) return false;
                }
                return true;
            })
            .sort((a, b) => {
                const da = String(a.order_date || '');
                const db = String(b.order_date || '');
                if (da !== db) return db.localeCompare(da);
                return Number(b.id || 0) - Number(a.id || 0);
            });

        // 1. Register Rows (Voucher-wise)
        const registerRows = [];
        const itemAgg = new Map();
        const supplierAgg = new Map();

        let totalGross = 0;
        let totalDiscount = 0;
        let totalCharges = 0;
        let totalNet = 0;
        let totalPaid = 0;
        let totalDue = 0;
        let totalQty = 0;
        let pvCount = 0;
        let poCount = 0;
        let unpaidOrPartialCount = 0;

        for (const rec of filtered) {
            const isPv =
                rec.document_type === 'purchase_invoice' ||
                String(rec.voucher_no || rec.order_number || '')
                    .toUpperCase()
                    .startsWith('PV-');
            if (isPv) pvCount += 1;
            else poCount += 1;

            const items = Array.isArray(rec.items) ? rec.items : [];
            const recQty = items.reduce((s, it) => s + Number(it.quantity || 0), 0);
            const itemsGross = items.reduce((s, it) => s + Number(it.quantity || 0) * Number(it.unit_cost || 0), 0);
            const gross = items.length > 0 ? itemsGross : Number(rec.subtotal || 0);
            const discount = Number(rec.discount_amount ?? Number(rec.line_discount_total || 0) + Number(rec.header_discount || 0));
            const charges = Number(rec.shipping_cost || 0) + Number(rec.other_cost || 0);
            // Unit-cost-only purchase total: never include VAT/Tax on vendor purchases or purchase reports
            const net = Math.max(0, Number((gross - discount + charges).toFixed(2)));
            const paid = Math.min(net, Number(rec.paid_amount || 0));
            const due = Math.max(0, Number((net - paid).toFixed(2)));
            const payStatus = String(due <= 0 ? 'paid' : paid > 0 ? 'partial' : 'unpaid').toLowerCase();

            if (due > 0) unpaidOrPartialCount += 1;

            totalGross += gross;
            totalDiscount += discount;
            totalCharges += charges;
            totalNet += net;
            totalPaid += paid;
            totalDue += due;
            totalQty += recQty;

            const refNo = rec.voucher_no || rec.order_number || rec.po_number || `#${rec.id}`;
            registerRows.push({
                id: rec.id,
                date: rec.order_date || '',
                reference_no: refNo,
                doc_type: isPv ? 'PV' : 'PO',
                doc_label: isPv ? 'Purchase Entry' : 'Purchase Order',
                supplier_id: rec.supplier_id,
                supplier_name: rec.supplier?.name || 'Supplier',
                supplier_phone: rec.supplier?.phone || '',
                challan_no: rec.supplier_invoice_number || rec.supplier_ref || '',
                warehouse_name: rec.warehouse?.name || 'Main Warehouse',
                item_count: items.length,
                total_qty: Number(recQty.toFixed(3)),
                subtotal: Number(gross.toFixed(2)),
                discount: Number(discount.toFixed(2)),
                charges: Number(charges.toFixed(2)),
                net_total: Number(net.toFixed(2)),
                paid_amount: Number(paid.toFixed(2)),
                due_amount: Number(due.toFixed(2)),
                payment_status: payStatus,
                status: rec.invoice_status || String(rec.status || 'ordered').toUpperCase(),
                payment_method: rec.payment_method || rec.payment_terms || '—',
            });

            // 2. Item-wise aggregation (unit cost only — no VAT/Tax)
            for (const it of items) {
                const pid = Number(it.product_id || 0);
                const prod = productMap.get(pid) || it.product || {};
                const key = pid > 0 ? String(pid) : `${prod.name || 'item'}_${it.unit_cost || 0}`;
                const qty = Number(it.quantity || 0);
                const unitCost = Number(it.unit_cost || 0);
                const lineDisc = Number(it.discount || 0);
                const lineTotal = Math.max(0, Number((qty * unitCost - lineDisc).toFixed(2)));
                const retailPrice = Number(it.unit_selling_price || prod.selling_price || prod.unit_price || 0);

                if (!itemAgg.has(key)) {
                    itemAgg.set(key, {
                        product_id: pid,
                        name: prod.name || it.product_name || 'Unnamed Product',
                        size_style: prod.size_style || '',
                        sku: prod.sku || prod.product_code || '',
                        barcode: prod.barcode || '',
                        category_name: prod.category?.name || 'Uncategorized',
                        unit: it.unit || prod.unit || 'PCS',
                        voucher_ids: new Set(),
                        total_qty: 0,
                        total_discount: 0,
                        total_cost: 0,
                        current_retail: retailPrice,
                        last_purchase_date: rec.order_date || '',
                    });
                }
                const entry = itemAgg.get(key);
                entry.voucher_ids.add(rec.id);
                entry.total_qty += qty;
                entry.total_discount += lineDisc;
                entry.total_cost += lineTotal;
                if (retailPrice > 0) entry.current_retail = retailPrice;
                if (rec.order_date && (!entry.last_purchase_date || rec.order_date > entry.last_purchase_date)) {
                    entry.last_purchase_date = rec.order_date;
                }
            }

            // 3. Supplier-wise aggregation
            const supKey = String(rec.supplier_id || rec.supplier?.name || 'unknown');
            if (!supplierAgg.has(supKey)) {
                supplierAgg.set(supKey, {
                    supplier_id: rec.supplier_id || null,
                    supplier_name: rec.supplier?.name || 'Supplier',
                    phone: rec.supplier?.phone || '',
                    voucher_count: 0,
                    pv_count: 0,
                    po_count: 0,
                    total_qty: 0,
                    gross_purchase: 0,
                    total_discount: 0,
                    total_charges: 0,
                    net_purchase: 0,
                    total_paid: 0,
                    total_due: 0,
                    last_purchase_date: rec.order_date || '',
                });
            }
            const sup = supplierAgg.get(supKey);
            sup.voucher_count += 1;
            if (isPv) sup.pv_count += 1;
            else sup.po_count += 1;
            sup.total_qty += recQty;
            sup.gross_purchase += gross;
            sup.total_discount += discount;
            sup.total_charges += charges;
            sup.net_purchase += net;
            sup.total_paid += paid;
            sup.total_due += due;
            if (rec.order_date && (!sup.last_purchase_date || rec.order_date > sup.last_purchase_date)) {
                sup.last_purchase_date = rec.order_date;
            }
        }

        const itemRows = Array.from(itemAgg.values())
            .map((it) => {
                const avgCost = it.total_qty > 0 ? it.total_cost / it.total_qty : 0;
                const estMargin = it.current_retail > 0 ? ((it.current_retail - avgCost) / it.current_retail) * 100 : 0;
                return {
                    product_id: it.product_id,
                    name: it.name,
                    size_style: it.size_style || '',
                    sku: it.sku,
                    barcode: it.barcode,
                    category_name: it.category_name,
                    unit: it.unit,
                    voucher_count: it.voucher_ids.size,
                    total_qty: Number(it.total_qty.toFixed(3)),
                    avg_unit_cost: Number(avgCost.toFixed(2)),
                    total_discount: Number(it.total_discount.toFixed(2)),
                    total_cost: Number(it.total_cost.toFixed(2)),
                    current_retail: Number(it.current_retail.toFixed(2)),
                    est_margin_percent: Number(estMargin.toFixed(1)),
                    last_purchase_date: it.last_purchase_date,
                };
            })
            .sort((a, b) => b.total_cost - a.total_cost);

        const supplierRows = Array.from(supplierAgg.values())
            .map((s) => ({
                ...s,
                total_qty: Number(s.total_qty.toFixed(3)),
                gross_purchase: Number(s.gross_purchase.toFixed(2)),
                total_discount: Number(s.total_discount.toFixed(2)),
                total_charges: Number(s.total_charges.toFixed(2)),
                net_purchase: Number(s.net_purchase.toFixed(2)),
                total_paid: Number(s.total_paid.toFixed(2)),
                total_due: Number(s.total_due.toFixed(2)),
                share_percent: totalNet > 0 ? Number(((s.net_purchase / totalNet) * 100).toFixed(1)) : 0,
            }))
            .sort((a, b) => b.net_purchase - a.net_purchase);

        const voucherCount = registerRows.length;
        const summary = {
            voucher_count: voucherCount,
            pv_count: pvCount,
            po_count: poCount,
            unique_items: itemRows.length,
            unique_suppliers: supplierRows.length,
            total_qty: Number(totalQty.toFixed(3)),
            total_gross: Number(totalGross.toFixed(2)),
            total_discount: Number(totalDiscount.toFixed(2)),
            total_charges: Number(totalCharges.toFixed(2)),
            total_net: Number(totalNet.toFixed(2)),
            total_paid: Number(totalPaid.toFixed(2)),
            total_due: Number(totalDue.toFixed(2)),
            paid_percent: totalNet > 0 ? Number(((totalPaid / totalNet) * 100).toFixed(1)) : 0,
            unpaid_count: unpaidOrPartialCount,
            avg_voucher_value: voucherCount > 0 ? Number((totalNet / voucherCount).toFixed(2)) : 0,
        };

        return {
            summary,
            registerRows,
            itemRows,
            supplierRows,
            appliedFilters: {
                from_date: fromDate,
                to_date: toDate,
                doc_type: docType,
                supplier_id: supplierId ? String(supplierId) : '',
                warehouse_id: warehouseId ? String(warehouseId) : '',
                payment_status: paymentStatus,
                search: String(query.search || ''),
                view: ['register', 'items', 'suppliers'].includes(String(query.view || '')) ? String(query.view) : 'register',
            },
        };
    }

    router.get('/purchases/reports', (req, res) => {
        const teamId = getTeamId(req);
        if (!teamId) return res.redirect('/admin');
        const report = computePurchaseReportData(teamId, req.query);
        const team = req.currentTeam || {};

        return renderInertia(req, res, 'Purchases/Reports/Index', {
            report,
            suppliers: store.forTeam(store.suppliers, teamId),
            warehouses: store.forTeam(store.warehouses, teamId),
            filters: report.appliedFilters,
            company: {
                name: team.name || store.siteSettings?.brand_name || 'RetailCore',
                legal_name: team.legal_name || team.name || store.siteSettings?.brand_name || 'RetailCore',
                address: team.address || '',
                phone: team.phone || '',
                email: team.email || '',
                bin_number: team.bin_number || team.tax_id || '',
                currency_symbol: team.currency_symbol || '৳',
            },
            generatedAt: store.todayStr(),
            printToken: createReportPrintToken(req.currentUser?.id, teamId),
        });
    });

    router.get('/purchases/reports/print', (req, res) => {
        let resolvedUser = req.currentUser || null;
        let resolvedTeam = req.currentTeam || null;

        if (req.query.pt) {
            const verified = verifyReportPrintToken(req.query.pt, store);
            if (!verified) {
                return res
                    .status(401)
                    .setHeader('Content-Type', 'text/html; charset=utf-8')
                    .send(
                        '<html><body style="font-family:sans-serif;padding:32px;text-align:center;"><h3>Print session expired</h3><p>Please close this tab, refresh Purchase Report, and click Print Report again.</p></body></html>'
                    );
            }
            resolvedUser = verified.user;
            resolvedTeam = verified.team;
        }

        const teamId = resolvedTeam?.id ? Number(resolvedTeam.id) : getTeamId(req);
        if (!teamId || !resolvedUser) return res.redirect('/login');

        const report = computePurchaseReportData(teamId, req.query);
        const view = report.appliedFilters.view || 'register';
        const cur = resolvedTeam?.currency_symbol || '৳';
        const fmt = (n) => `${cur}${Number(n || 0).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

        const viewTitles = {
            register: 'Purchase Register Report (Voucher-Wise)',
            items: 'Item-Wise Purchase Summary Report',
            suppliers: 'Supplier-Wise Purchase Summary Report',
        };
        const title = viewTitles[view] || viewTitles.register;
        const brandName = resolvedTeam?.legal_name || resolvedTeam?.name || store.siteSettings?.brand_name || 'Workspace';
        const dateLabel =
            report.appliedFilters.from_date || report.appliedFilters.to_date
                ? `${report.appliedFilters.from_date || 'Start'} to ${report.appliedFilters.to_date || 'Today'}`
                : 'All Dates';
        const docLabel =
            report.appliedFilters.doc_type === 'pv'
                ? 'Purchase Entries (PV) Only'
                : report.appliedFilters.doc_type === 'po'
                  ? 'Purchase Orders (PO) Only'
                  : 'All Purchase Documents (PV & PO)';

        let tableHead = '';
        let tableRows = '';
        let tableFoot = '';

        if (view === 'items') {
            tableHead = `<tr>
                <th style="width:32px;">#</th>
                <th>Item / Size SL / Style</th>
                <th>SKU / Barcode</th>
                <th>Category</th>
                <th class="num">Vouchers</th>
                <th class="num">Total Qty</th>
                <th class="num">Avg Cost</th>
                <th class="num">Discount</th>
                <th class="num">Total Cost</th>
                <th class="num">Retail</th>
                <th class="num">Margin</th>
            </tr>`;
            tableRows =
                report.itemRows.length > 0
                    ? report.itemRows
                          .map(
                              (r, idx) => `<tr>
                <td class="num">${idx + 1}</td>
                <td><strong>${escapePrHtml(r.name)}</strong>${r.size_style ? `<span style="color:#64748b;font-weight:400;"> / ${escapePrHtml(r.size_style)}</span>` : ''}</td>
                <td class="mono">${escapePrHtml(r.barcode || r.sku || '—')}</td>
                <td>${escapePrHtml(r.category_name)}</td>
                <td class="num">${r.voucher_count}</td>
                <td class="num">${r.total_qty} ${escapePrHtml(r.unit)}</td>
                <td class="num">${fmt(r.avg_unit_cost)}</td>
                <td class="num">${fmt(r.total_discount)}</td>
                <td class="num"><strong>${fmt(r.total_cost)}</strong></td>
                <td class="num">${fmt(r.current_retail)}</td>
                <td class="num">${r.est_margin_percent.toFixed(1)}%</td>
            </tr>`
                          )
                          .join('')
                    : `<tr><td colspan="11" style="text-align:center;padding:24px;color:#64748b;">No purchased items matched the selected criteria.</td></tr>`;
            const sumItemCost = report.itemRows.reduce((s, r) => s + r.total_cost, 0);
            const sumItemDisc = report.itemRows.reduce((s, r) => s + r.total_discount, 0);
            tableFoot = `<tr>
                <td colspan="5"><strong>TOTAL (${report.itemRows.length} Items)</strong></td>
                <td class="num"><strong>${report.summary.total_qty}</strong></td>
                <td class="num">—</td>
                <td class="num"><strong>${fmt(sumItemDisc)}</strong></td>
                <td class="num"><strong>${fmt(sumItemCost)}</strong></td>
                <td colspan="2"></td>
            </tr>`;
        } else if (view === 'suppliers') {
            tableHead = `<tr>
                <th style="width:32px;">#</th>
                <th>Supplier / Vendor</th>
                <th class="num">Vouchers</th>
                <th class="num">Total Qty</th>
                <th class="num">Gross Purchase</th>
                <th class="num">Discount</th>
                <th class="num">Net Purchase</th>
                <th class="num">Total Paid</th>
                <th class="num">Balance Due</th>
                <th class="num">Share</th>
            </tr>`;
            tableRows =
                report.supplierRows.length > 0
                    ? report.supplierRows
                          .map(
                              (r, idx) => `<tr>
                <td class="num">${idx + 1}</td>
                <td><strong>${escapePrHtml(r.supplier_name)}</strong>${r.phone ? `<div style="font-size:10px;color:#64748b;">${escapePrHtml(r.phone)}</div>` : ''}</td>
                <td class="num">${r.voucher_count}</td>
                <td class="num">${r.total_qty}</td>
                <td class="num">${fmt(r.gross_purchase)}</td>
                <td class="num">${fmt(r.total_discount)}</td>
                <td class="num"><strong>${fmt(r.net_purchase)}</strong></td>
                <td class="num">${fmt(r.total_paid)}</td>
                <td class="num"><strong>${fmt(r.total_due)}</strong></td>
                <td class="num">${r.share_percent.toFixed(1)}%</td>
            </tr>`
                          )
                          .join('')
                    : `<tr><td colspan="10" style="text-align:center;padding:24px;color:#64748b;">No supplier purchase records matched the selected criteria.</td></tr>`;
            tableFoot = `<tr>
                <td colspan="2"><strong>TOTAL (${report.supplierRows.length} Suppliers)</strong></td>
                <td class="num"><strong>${report.summary.voucher_count}</strong></td>
                <td class="num"><strong>${report.summary.total_qty}</strong></td>
                <td class="num"><strong>${fmt(report.summary.total_gross)}</strong></td>
                <td class="num"><strong>${fmt(report.summary.total_discount)}</strong></td>
                <td class="num"><strong>${fmt(report.summary.total_net)}</strong></td>
                <td class="num"><strong>${fmt(report.summary.total_paid)}</strong></td>
                <td class="num"><strong>${fmt(report.summary.total_due)}</strong></td>
                <td class="num"><strong>100%</strong></td>
            </tr>`;
        } else {
            tableHead = `<tr>
                <th style="width:28px;">#</th>
                <th>Date</th>
                <th>Ref No.</th>
                <th>Type</th>
                <th>Supplier &amp; Challan</th>
                <th>Warehouse</th>
                <th class="num">Qty</th>
                <th class="num">Subtotal</th>
                <th class="num">Discount</th>
                <th class="num">Charges</th>
                <th class="num">Net Total</th>
                <th class="num">Paid</th>
                <th class="num">Due</th>
                <th>Pay Status</th>
            </tr>`;
            tableRows =
                report.registerRows.length > 0
                    ? report.registerRows
                          .map(
                              (r, idx) => `<tr>
                <td class="num">${idx + 1}</td>
                <td class="mono">${escapePrHtml(r.date)}</td>
                <td class="mono"><strong>${escapePrHtml(r.reference_no)}</strong></td>
                <td>${escapePrHtml(r.doc_type)}</td>
                <td><strong>${escapePrHtml(r.supplier_name)}</strong>${r.challan_no ? `<div style="font-size:10px;color:#64748b;">Challan: ${escapePrHtml(r.challan_no)}</div>` : ''}</td>
                <td>${escapePrHtml(r.warehouse_name)}</td>
                <td class="num">${r.total_qty}</td>
                <td class="num">${fmt(r.subtotal)}</td>
                <td class="num">${fmt(r.discount)}</td>
                <td class="num">${fmt(r.charges)}</td>
                <td class="num"><strong>${fmt(r.net_total)}</strong></td>
                <td class="num">${fmt(r.paid_amount)}</td>
                <td class="num">${fmt(r.due_amount)}</td>
                <td style="text-transform:uppercase;font-size:10px;font-weight:700;">${escapePrHtml(r.payment_status)}</td>
            </tr>`
                          )
                          .join('')
                    : `<tr><td colspan="14" style="text-align:center;padding:24px;color:#64748b;">No purchase vouchers matched the selected criteria.</td></tr>`;
            tableFoot = `<tr>
                <td colspan="6"><strong>GRAND TOTAL (${report.summary.voucher_count} Vouchers)</strong></td>
                <td class="num"><strong>${report.summary.total_qty}</strong></td>
                <td class="num"><strong>${fmt(report.summary.total_gross)}</strong></td>
                <td class="num"><strong>${fmt(report.summary.total_discount)}</strong></td>
                <td class="num"><strong>${fmt(report.summary.total_charges)}</strong></td>
                <td class="num"><strong>${fmt(report.summary.total_net)}</strong></td>
                <td class="num"><strong>${fmt(report.summary.total_paid)}</strong></td>
                <td class="num"><strong>${fmt(report.summary.total_due)}</strong></td>
                <td></td>
            </tr>`;
        }

        const html = `<!DOCTYPE html>
<html>
<head>
<meta charset="utf-8" />
<title>${escapePrHtml(title)} — ${escapePrHtml(brandName)}</title>
<style>
  @page { size: A4 landscape; margin: 10mm; }
  * { box-sizing: border-box; margin: 0; padding: 0; }
  body { font-family: system-ui, -apple-system, 'Segoe UI', Arial, sans-serif; color: #0f172a; background: #f1f5f9; font-size: 11px; line-height: 1.4; }
  .toolbar { position: sticky; top: 0; z-index: 50; background: #0f172a; color: #fff; padding: 12px 24px; display: flex; align-items: center; justify-content: space-between; gap: 12px; }
  .btn-print { background: #4f46e5; color: #fff; border: none; padding: 8px 18px; border-radius: 8px; font-weight: 700; font-size: 12px; cursor: pointer; }
  .btn-close { background: #334155; color: #fff; border: none; padding: 8px 14px; border-radius: 8px; font-weight: 600; font-size: 12px; cursor: pointer; }
  .sheet { max-width: 1120px; margin: 20px auto; background: #fff; padding: 28px 32px; border: 1px solid #e2e8f0; border-radius: 8px; }
  .letterhead { display: flex; justify-content: space-between; align-items: flex-start; border-bottom: 2px solid #0f172a; padding-bottom: 14px; margin-bottom: 16px; }
  .company-name { font-size: 18px; font-weight: 800; color: #0f172a; }
  .company-meta { font-size: 11px; color: #475569; margin-top: 3px; }
  .report-title { font-size: 15px; font-weight: 800; text-transform: uppercase; letter-spacing: 0.04em; text-align: right; }
  .report-meta { font-size: 11px; color: #475569; text-align: right; margin-top: 4px; }
  .kpi-grid { display: grid; grid-template-columns: repeat(4, 1fr); border: 1px solid #cbd5e1; margin-bottom: 18px; }
  .kpi-cell { padding: 10px 14px; border-right: 1px solid #cbd5e1; }
  .kpi-cell:last-child { border-right: none; }
  .kpi-label { font-size: 10px; font-weight: 700; text-transform: uppercase; color: #64748b; }
  .kpi-value { font-size: 15px; font-weight: 800; font-family: monospace; margin-top: 3px; color: #0f172a; }
  .kpi-sub { font-size: 10px; color: #64748b; margin-top: 2px; }
  table { width: 100%; border-collapse: collapse; margin-top: 8px; }
  th, td { border: 1px solid #cbd5e1; padding: 6px 8px; text-align: left; vertical-align: top; }
  th { background: #f8fafc; font-size: 10px; text-transform: uppercase; font-weight: 700; color: #334155; }
  tfoot td { background: #f1f5f9; border-top: 2px solid #0f172a; }
  .num { text-align: right; font-family: monospace; white-space: nowrap; }
  .mono { font-family: monospace; white-space: nowrap; }
  .signatures { display: grid; grid-template-columns: repeat(3, 1fr); gap: 40px; margin-top: 42px; text-align: center; font-size: 11px; color: #475569; }
  .sig-line { border-top: 1px solid #64748b; padding-top: 6px; }
  @media print {
    body { background: #fff; }
    .no-print { display: none !important; }
    .sheet { max-width: none; margin: 0; padding: 0; border: none; border-radius: 0; }
  }
</style>
</head>
<body>
  <div class="toolbar no-print">
    <div><strong>${escapePrHtml(title)}</strong> · ${escapePrHtml(dateLabel)}</div>
    <div style="display:flex;gap:8px;">
      <button type="button" class="btn-print" onclick="window.print()">Print / Save PDF</button>
      <button type="button" class="btn-close" onclick="window.close()">Close</button>
    </div>
  </div>
  <div class="sheet">
    <div class="letterhead">
      <div>
        <div class="company-name">${escapePrHtml(brandName)}</div>
        <div class="company-meta">${escapePrHtml([resolvedTeam?.address, resolvedTeam?.phone, resolvedTeam?.email].filter(Boolean).join(' · ') || 'Procurement & Inventory Management')}</div>
        ${resolvedTeam?.bin_number || resolvedTeam?.tax_id ? `<div class="company-meta">BIN / VAT Reg: ${escapePrHtml(resolvedTeam.bin_number || resolvedTeam.tax_id)}</div>` : ''}
      </div>
      <div>
        <div class="report-title">${escapePrHtml(title)}</div>
        <div class="report-meta">Period: <strong>${escapePrHtml(dateLabel)}</strong> · ${escapePrHtml(docLabel)}</div>
        <div class="report-meta">Generated: ${escapePrHtml(store.todayStr())}</div>
      </div>
    </div>

    <div class="kpi-grid">
      <div class="kpi-cell">
        <div class="kpi-label">Net Purchase Total</div>
        <div class="kpi-value">${fmt(report.summary.total_net)}</div>
        <div class="kpi-sub">${report.summary.voucher_count} vouchers (${report.summary.pv_count} PV · ${report.summary.po_count} PO)</div>
      </div>
      <div class="kpi-cell">
        <div class="kpi-label">Total Paid</div>
        <div class="kpi-value">${fmt(report.summary.total_paid)}</div>
        <div class="kpi-sub">${report.summary.paid_percent.toFixed(1)}% settled</div>
      </div>
      <div class="kpi-cell">
        <div class="kpi-label">Balance Due Payable</div>
        <div class="kpi-value">${fmt(report.summary.total_due)}</div>
        <div class="kpi-sub">${report.summary.unpaid_count} unpaid / partial</div>
      </div>
      <div class="kpi-cell">
        <div class="kpi-label">Total Purchased Units</div>
        <div class="kpi-value">${report.summary.total_qty.toLocaleString()}</div>
        <div class="kpi-sub">${report.summary.unique_items} items · ${report.summary.unique_suppliers} suppliers</div>
      </div>
    </div>

    <table>
      <thead>${tableHead}</thead>
      <tbody>${tableRows}</tbody>
      <tfoot>${tableFoot}</tfoot>
    </table>

    <div class="signatures">
      <div class="sig-line">Prepared By</div>
      <div class="sig-line">Checked &amp; Verified By</div>
      <div class="sig-line">Authorized Signatory</div>
    </div>
  </div>
  <script>
    setTimeout(function () { window.print(); }, 250);
  </script>
</body>
</html>`;

        res.setHeader('Content-Type', 'text/html; charset=utf-8');
        return res.send(html);
    });

    router.get(['/purchases/create', '/purchases/orders/new'], (req, res) => {
        const teamId = getTeamId(req);
        if (!teamId) return res.redirect('/admin');
        const teamWarehouses = store.forTeam(store.warehouses, teamId);
        const defWh = teamWarehouses.find((w) => w.is_default) || teamWarehouses[0] || null;
        const teamSuppliers = store.forTeam(store.suppliers, teamId);
        const teamPOs = store.forTeam(store.purchaseOrders, teamId);

        const enrichedSuppliers = teamSuppliers
            .filter((s) => s.is_active !== false)
            .map((s) => {
                const pos = teamPOs.filter((po) => po.supplier_id === s.id && isPurchaseCommitted(po));
                const payable = pos.reduce((sum, po) => sum + Number(po.due_amount || 0), 0) + Number(s.opening_balance || 0);
                return {
                    ...s,
                    contact_name: s.contact_name || s.contact_person || '',
                    payable_balance: Number(payable.toFixed(2)),
                    orders_count: pos.length,
                };
            });

        // Compute real pending on-order quantities per product from active/unreceived POs
        const onOrderByProduct = {};
        teamPOs.forEach((po) => {
            if (['cancelled', 'closed', 'received'].includes(String(po.status || '').toLowerCase())) return;
            (po.items || []).forEach((it) => {
                const pendingQty = Math.max(0, Number(it.quantity || 0) - Number(it.received_quantity || 0));
                if (pendingQty > 0) {
                    const pid = String(it.product_id);
                    onOrderByProduct[pid] = (onOrderByProduct[pid] || 0) + pendingQty;
                }
            });
        });

        const nextPoNumber = `PO-${new Date().getFullYear()}-${String(teamPOs.length + 1).padStart(4, '0')}`;
        const taxRule = store.getTeamTaxRule(teamId);
        const team = req.currentTeam || {};

        return renderInertia(req, res, 'Purchases/Create', {
            suppliers: enrichedSuppliers,
            warehouses: teamWarehouses,
            products: store.forTeam(store.products, teamId).map(store.hydrateProduct),
            categories: store.forTeam(store.categories, teamId),
            brands: store.forTeam(store.brands, teamId),
            financialAccounts: store.forTeam(store.financialAccounts, teamId),
            defaultWarehouseId: defWh?.id || null,
            todayDate: store.todayStr(),
            nextPoNumber,
            onOrderByProduct,
            taxComplianceRule: taxRule,
            company: {
                name: team.name || store.siteSettings?.brand_name || 'RetailCore',
                legal_name: team.legal_name || team.name || store.siteSettings?.brand_name || 'RetailCore',
                address: team.address || '',
                phone: team.phone || '',
                email: team.email || '',
                bin_number: team.bin_number || team.tax_id || '',
                currency_symbol: team.currency_symbol || '৳',
            },
        });
    });

    router.get(['/purchases/invoices/create', '/purchases/invoices/new', '/purchase/invoices/create', '/purchase/new'], (req, res) => {
        const teamId = getTeamId(req);
        if (!teamId) return res.redirect('/admin');
        const teamWarehouses = store.forTeam(store.warehouses, teamId);
        const defWh = teamWarehouses.find((w) => w.is_default) || teamWarehouses[0] || null;
        const teamSuppliers = store.forTeam(store.suppliers, teamId);
        const teamPOs = store.forTeam(store.purchaseOrders, teamId);

        const enrichedSuppliers = teamSuppliers
            .filter((s) => s.is_active !== false)
            .map((s) => {
                const pos = teamPOs.filter((po) => po.supplier_id === s.id && isPurchaseCommitted(po));
                const payable = pos.reduce((sum, po) => sum + Number(po.due_amount || 0), 0) + Number(s.opening_balance || 0);
                return {
                    ...s,
                    supplier_code: s.supplier_code || s.short_name || `SUP-${String(s.id).padStart(4, '0')}`,
                    contact_name: s.contact_name || s.contact_person || '',
                    payable_balance: Number(payable.toFixed(2)),
                    orders_count: pos.length,
                };
            });

        // Importable Purchase Orders (active/pending POs that are not purchase invoices themselves)
        const importablePOs = teamPOs
            .filter((po) => po.document_type !== 'purchase_invoice' && !['cancelled', 'closed'].includes(String(po.status || '').toLowerCase()))
            .map((po) => store.hydratePurchaseOrder(po))
            .reverse();

        const invoiceCount = teamPOs.filter((po) => po.document_type === 'purchase_invoice' || String(po.order_number || '').startsWith('PV-')).length;
        const nextVoucherNo = `PV-${new Date().getFullYear()}-${String(invoiceCount + 1).padStart(4, '0')}`;
        const taxRule = store.getTeamTaxRule(teamId);
        const team = req.currentTeam || {};
        const today = store.todayStr();
        const dueDateObj = new Date(Date.now() + 30 * 24 * 60 * 60 * 1000);
        const defaultDueDate = dueDateObj.toISOString().slice(0, 10);

        return renderInertia(req, res, 'Purchases/InvoiceCreate', {
            suppliers: enrichedSuppliers,
            warehouses: teamWarehouses,
            products: store.forTeam(store.products, teamId).map(store.hydrateProduct),
            categories: store.forTeam(store.categories, teamId),
            brands: store.forTeam(store.brands, teamId),
            purchaseOrders: importablePOs,
            financialAccounts: store.forTeam(store.financialAccounts, teamId),
            defaultWarehouseId: defWh?.id || null,
            todayDate: today,
            defaultDueDate,
            nextVoucherNo,
            taxComplianceRule: taxRule,
            company: {
                name: team.name || store.siteSettings?.brand_name || 'RetailCore',
                legal_name: team.legal_name || team.name || store.siteSettings?.brand_name || 'RetailCore',
                address: team.address || '',
                phone: team.phone || '',
                email: team.email || '',
                bin_number: team.bin_number || team.tax_id || '',
                logo_url: team.logo_url || null,
                invoice_footer: team.invoice_footer || '',
                currency_symbol: team.currency_symbol || '৳',
            },
            printToken: createReportPrintToken(req.currentUser?.id, teamId),
        });
    });

    router.post('/purchases/invoices', (req, res) => {
        const isJson = !req.headers['x-inertia'] && String(req.headers.accept || '').toLowerCase().includes('application/json');
        const teamId = getTeamId(req);
        if (!teamId) {
            if (isJson) return res.status(403).json({ message: 'No active workspace.' });
            return inertiaRedirect(req, res, '/admin', { error: 'No active workspace.' });
        }

        const items = Array.isArray(req.body.items) ? req.body.items : [];
        if (items.length === 0) {
            if (isJson) return res.status(422).json({ message: 'Please add at least one product item to the purchase invoice.' });
            return inertiaRedirect(req, res, '/purchases/invoices/create', { error: 'Please add at least one product item.' });
        }

        const supplier = req.body.supplier_id ? store.getSupplier(req.body.supplier_id, teamId) : null;
        if (!supplier) {
            if (isJson) return res.status(422).json({ message: 'Please select a valid supplier.' });
            return inertiaRedirect(req, res, '/purchases/invoices/create', { error: 'Please select a valid supplier.' });
        }

        const challanNo = String(req.body.supplier_invoice_number || '').trim();
        if (!challanNo) {
            if (isJson) return res.status(422).json({ message: 'Supplier Challan / Invoice number is required.' });
            return inertiaRedirect(req, res, '/purchases/invoices/create', { error: 'Supplier Challan / Invoice number is required.' });
        }

        const teamWarehouses = store.forTeam(store.warehouses, teamId);
        const targetWh = req.body.warehouse_id ? store.getWarehouse(req.body.warehouse_id, teamId) : teamWarehouses[0] || null;
        const warehouseId = targetWh?.id || null;
        if (!warehouseId) {
            if (isJson) return res.status(422).json({ message: 'Please select a receiving warehouse.' });
            return inertiaRedirect(req, res, '/purchases/invoices/create', { error: 'Please select a receiving warehouse.' });
        }

        const teamPOs = store.forTeam(store.purchaseOrders, teamId);
        const postImmediately = Boolean(req.body.post_immediately);
        const invoiceDate = req.body.invoice_date || store.todayStr();
        const dueDate = req.body.due_date || '';
        const purchaseType = String(req.body.purchase_type || 'DIRECT').toUpperCase() === 'AGAINST_PO' ? 'AGAINST_PO' : 'DIRECT';
        const linkedPo = req.body.purchase_order_id
            ? teamPOs.find((po) => Number(po.id) === Number(req.body.purchase_order_id))
            : null;

        const taxRule = store.getTeamTaxRule(teamId);
        let grossSubtotal = 0;
        let totalDiscount = 0;

        const invoiceItems = items.map((it) => {
            const p = store.getProduct(it.product_id, teamId);
            const qty = Math.max(0.001, Number(it.quantity || 1));
            const cost = Math.max(0, Number(it.unit_cost ?? p?.cost_price ?? 0));
            const discount = Math.max(0, Number(it.discount || 0));
            // Save VAT % in DB for future Product Sales, but NEVER calculate/add VAT to vendor purchase cost
            const taxPercent = Math.max(
                0,
                Math.min(100, Number(it.tax_percent ?? it.tax_rate ?? p?.tax_rate ?? taxRule.tax_rate ?? 0))
            );
            const sellingPrice = Math.max(0, Number(it.selling_price ?? p?.selling_price ?? 0));
            const grossLine = qty * cost;
            const lineTotal = Math.max(0, Number((grossLine - discount).toFixed(2)));
            const gpPercent = sellingPrice > 0 ? Number((((sellingPrice - cost) / sellingPrice) * 100).toFixed(2)) : 0;

            grossSubtotal += grossLine;
            totalDiscount += discount;

            return {
                id: store.genId(),
                product_id: p ? p.id : Number(it.product_id),
                quantity: qty,
                received_quantity: 0,
                unit: String(it.unit || p?.unit || 'PCS').trim(),
                unit_cost: cost,
                discount,
                tax_amount: 0,
                tax_percent: taxPercent,
                total_cost: lineTotal,
                line_total: lineTotal,
                unit_selling_price: sellingPrice,
                gp_percent: gpPercent,
                batch_number: it.batch_number || challanNo,
            };
        });

        grossSubtotal = Number(grossSubtotal.toFixed(2));
        totalDiscount = Number(totalDiscount.toFixed(2));
        const shippingCost = Math.max(0, Number(req.body.shipping_cost || 0));
        const otherCost = Math.max(0, Number(req.body.other_cost || 0));
        const grandTotal = Math.max(0, Number((grossSubtotal - totalDiscount + shippingCost + otherCost).toFixed(2)));

        const paymentMethod = String(req.body.payment_method || 'CREDIT').toUpperCase();
        const paid = Math.min(grandTotal, Math.max(0, Number(req.body.amount_paid || 0)));
        const due = Math.max(0, Number((grandTotal - paid).toFixed(2)));
        const previousDue = computeSupplierPreviousDue(store, teamId, supplier.id, null);
        const presentOutstandingDue = Number((previousDue + due).toFixed(2));

        const invoiceCount = teamPOs.filter((po) => po.document_type === 'purchase_invoice' || String(po.order_number || '').startsWith('PV-')).length;
        const voucherNo = String(req.body.voucher_no || '').trim() || `PV-${new Date().getFullYear()}-${String(invoiceCount + 1).padStart(4, '0')}`;

        const paymentDetails = {
            method: paymentMethod,
            bank_name: String(req.body.bank_name || '').trim(),
            bank_account_no: String(req.body.bank_account_no || '').trim(),
            card_last4: String(req.body.card_last4 || '').trim(),
            mfs_provider: String(req.body.mfs_provider || '').trim(),
            mfs_trx_id: String(req.body.mfs_trx_id || '').trim(),
        };

        // Purchase Entry Vouchers ALWAYS wait for Approval before updating Warehouse Stock, Product DB, or Supplier Ledger
        const isSubmittedForApproval = postImmediately;

        const newInvoice = {
            id: store.genId(),
            team_id: teamId,
            document_type: 'purchase_invoice',
            purchase_type: purchaseType,
            order_number: voucherNo,
            po_number: voucherNo,
            voucher_no: voucherNo,
            supplier_invoice_number: challanNo,
            supplier_ref: challanNo,
            source_po_id: linkedPo?.id || null,
            source_po_number: linkedPo?.order_number || '',
            grn_reference: String(req.body.grn_reference || '').trim(),
            supplier_id: supplier.id,
            warehouse_id: warehouseId,
            financial_account_id: req.body.financial_account_id ? Number(req.body.financial_account_id) : null,
            order_date: invoiceDate,
            ordered_at: store.nowIso(),
            expected_date: dueDate || invoiceDate,
            due_date: dueDate,
            status: isSubmittedForApproval ? 'pending_approval' : 'draft',
            invoice_status: isSubmittedForApproval ? 'PENDING_APPROVAL' : 'DRAFT',
            approval_status: isSubmittedForApproval ? 'pending' : 'draft',
            stock_committed: false,
            submitted_by: req.currentUser?.id || 2,
            submitted_by_name: req.currentUser?.name || 'Operator',
            submitted_at: isSubmittedForApproval ? store.nowIso() : null,
            approved_by: null,
            approved_by_name: null,
            approved_at: null,
            rejected_by: null,
            rejected_by_name: null,
            rejected_at: null,
            rejection_reason: '',
            payment_method: paymentMethod,
            payment_details: paymentDetails,
            payment_status: due <= 0 ? 'paid' : paid > 0 ? 'partial' : 'unpaid',
            subtotal: grossSubtotal,
            discount_amount: totalDiscount,
            tax_amount: 0,
            shipping_cost: shippingCost,
            other_cost: otherCost,
            total_amount: grandTotal,
            paid_amount: paid,
            due_amount: due,
            previous_due: previousDue,
            present_outstanding_due: presentOutstandingDue,
            notes: String(req.body.notes || '').trim(),
            items: invoiceItems,
            created_at: store.nowIso(),
        };
        store.purchaseOrders.push(newInvoice);

        // NOTE: Do NOT update warehouse stock, product master prices/VAT, linked PO, or financial accounts here.
        // All database & stock updates execute exclusively inside POST /purchases/:order/approve.
        store.persist();

        const updatedNextVoucher = `PV-${new Date().getFullYear()}-${String(invoiceCount + 2).padStart(4, '0')}`;
        const successMsg = isSubmittedForApproval
            ? `Purchase Entry ${voucherNo} submitted for Approval. Warehouse stock & database will update only after approval.`
            : `Purchase Entry ${voucherNo} saved as Draft (stock not updated until approved).`;

        if (isJson) {
            return res.status(201).json({
                invoice: store.hydratePurchaseOrder(newInvoice),
                nextVoucherNo: updatedNextVoucher,
                message: successMsg,
            });
        }
        return inertiaRedirect(req, res, '/purchases', { success: successMsg });
    });

    router.post('/purchases', (req, res) => {
        const teamId = getTeamId(req);
        if (!teamId) return inertiaRedirect(req, res, '/admin', { error: 'No active workspace.' });

        const items = Array.isArray(req.body.items) ? req.body.items : [];
        if (items.length === 0) {
            return inertiaRedirect(req, res, '/purchases/create', { error: 'Please add at least one product to the Purchase Order.' });
        }

        const teamWarehouses = store.forTeam(store.warehouses, teamId);
        const teamSuppliers = store.forTeam(store.suppliers, teamId);
        const teamPOs = store.forTeam(store.purchaseOrders, teamId);
        const taxRule = store.getTeamTaxRule(teamId);

        const targetWh = req.body.warehouse_id ? store.getWarehouse(req.body.warehouse_id, teamId) : teamWarehouses[0] || null;
        const warehouseId = targetWh?.id || null;

        let supplierId = null;
        if (req.body.vendor_mode === 'new' && req.body.new_vendor_name) {
            const contactVal = String(req.body.new_vendor_contact || '').trim();
            const newSup = {
                id: store.genId(),
                team_id: teamId,
                name: String(req.body.new_vendor_name).trim(),
                short_name: String(req.body.new_vendor_short_name || '').trim().toUpperCase(),
                contact_name: contactVal,
                contact_person: contactVal,
                email: String(req.body.new_vendor_email || '').trim(),
                phone: String(req.body.new_vendor_phone || '').trim(),
                address: String(req.body.new_vendor_address || '').trim(),
                tax_number: String(req.body.new_vendor_tax_number || '').trim(),
                payment_terms: req.body.payment_terms || 'NET_30',
                opening_balance: 0,
                is_active: true,
            };
            store.suppliers.push(newSup);
            supplierId = newSup.id;
        } else {
            const existingSup = req.body.supplier_id ? store.getSupplier(req.body.supplier_id, teamId) : teamSuppliers[0] || null;
            supplierId = existingSup?.id || null;
        }

        if (!supplierId) {
            return inertiaRedirect(req, res, '/purchases/create', { error: 'Please select or create a Supplier.' });
        }

        let grossSubtotal = 0;
        let totalLineDiscount = 0;
        let totalTax = 0;

        const poItems = items.map((it) => {
            const p = store.getProduct(it.product_id, teamId);
            const qty = Math.max(0.001, Number(it.quantity ?? it.quantity_ordered ?? 1));
            const cost = Math.max(0, Number(it.unit_cost ?? p?.cost_price ?? 0));
            const discount = Math.max(0, Number(it.discount ?? it.discount_amount ?? 0));
            const taxPercent = Math.max(0, Number(it.tax_percent ?? it.tax_rate ?? taxRule.tax_rate ?? 0));
            const grossLine = qty * cost;
            const netTaxable = Math.max(0, grossLine - discount);
            const lineTax = 0;
            const lineTotal = Number(netTaxable.toFixed(2));
            const unitSellingPrice = Math.max(0, Number(it.unit_selling_price ?? p?.selling_price ?? 0));
            const gpPercent = unitSellingPrice > 0 ? Number((((unitSellingPrice - cost) / unitSellingPrice) * 100).toFixed(2)) : 0;
            const inclusiveSellingPrice = Number((unitSellingPrice * (1 + taxPercent / 100)).toFixed(2));

            grossSubtotal += grossLine;
            totalLineDiscount += discount;
            totalTax += lineTax;

            return {
                id: store.genId(),
                product_id: p ? p.id : Number(it.product_id),
                quantity: qty,
                received_quantity: 0,
                unit: String(it.unit || p?.unit || 'PCS').trim(),
                unit_cost: cost,
                discount,
                tax_percent: taxPercent,
                tax_amount: lineTax,
                total_cost: lineTotal,
                line_total: lineTotal,
                unit_selling_price: unitSellingPrice,
                gp_percent: gpPercent,
                inclusive_selling_price: inclusiveSellingPrice,
                item_note: String(it.item_note || '').trim(),
                batch_number: it.batch_number || 'BATCH-NEW',
            };
        });

        grossSubtotal = Number(grossSubtotal.toFixed(2));
        totalLineDiscount = Number(totalLineDiscount.toFixed(2));
        totalTax = Number(totalTax.toFixed(2));
        const shippingCost = Math.max(0, Number(req.body.shipping_cost || 0));
        const otherCost = Math.max(0, Number(req.body.other_cost || 0));
        const headerDiscount = Math.max(0, Number(req.body.header_discount || 0));
        const netTaxableSubtotal = Math.max(0, grossSubtotal - totalLineDiscount);
        const total = Math.max(0, Number((netTaxableSubtotal + shippingCost + otherCost - headerDiscount).toFixed(2)));

        const rawStatus = String(req.body.status || 'ordered').trim().toLowerCase();
        const poStatus = rawStatus === 'draft' ? 'draft' : 'ordered';

        const paid = poStatus === 'draft' ? 0 : Math.min(total, Math.max(0, Number(req.body.paid_amount || 0)));
        const due = Math.max(0, Number((total - paid).toFixed(2)));
        const customPoNum = String(req.body.po_number || '').trim();
        const orderNumber = customPoNum || `PO-${new Date().getFullYear()}-${String(teamPOs.length + 1).padStart(4, '0')}`;
        const orderDate = req.body.order_date || store.todayStr();

        const newPo = {
            id: store.genId(),
            team_id: teamId,
            order_number: orderNumber,
            po_number: orderNumber,
            supplier_id: supplierId,
            warehouse_id: warehouseId,
            order_date: orderDate,
            ordered_at: store.nowIso(),
            expected_date: req.body.expected_date || req.body.expected_delivery_date || '',
            payment_terms: String(req.body.payment_terms || 'NET_30').trim(),
            supplier_ref: String(req.body.supplier_ref || '').trim(),
            status: poStatus,
            payment_status: due <= 0 ? 'paid' : paid > 0 ? 'partial' : 'unpaid',
            subtotal: grossSubtotal,
            line_discount_total: totalLineDiscount,
            header_discount: headerDiscount,
            discount_amount: Number((totalLineDiscount + headerDiscount).toFixed(2)),
            tax_amount: 0,
            shipping_cost: shippingCost,
            other_cost: otherCost,
            total_amount: total,
            paid_amount: paid,
            due_amount: due,
            notes: String(req.body.notes || '').trim(),
            items: poItems,
            created_at: store.nowIso(),
        };
        store.purchaseOrders.push(newPo);

        // Persist each item's Sales VAT % onto the Product in DB for Product Sales & Govt VAT reporting
        poItems.forEach((it) => {
            const prod = store.getProduct(it.product_id, teamId);
            if (!prod) return;
            const nextSell = it.unit_selling_price > 0 ? it.unit_selling_price : Number(prod.selling_price ?? prod.unit_price ?? 0);
            const nextTaxType = prod.tax_type || taxRule.tax_type || 'exclusive';
            const vatCalc = store.computeProductVat(nextSell, it.tax_percent, nextTaxType);
            prod.tax_rate = it.tax_percent;
            prod.tax_type = nextTaxType;
            prod.vat_amount = vatCalc.vat_amount;
            prod.net_price_excl_vat = vatCalc.net_price_excl_vat;
            prod.gross_price_incl_vat = vatCalc.gross_price_incl_vat;
        });

        if (paid > 0 && supplierId) {
            const teamAccounts = store.forTeam(store.financialAccounts, teamId);
            const acc = teamAccounts.find((a) => a.id === Number(req.body.financial_account_id)) || teamAccounts.find((a) => a.is_default) || teamAccounts[0] || null;
            if (acc) acc.current_balance = Math.max(0, Number(acc.current_balance || 0) - paid);
            const teamPayments = store.forTeam(store.supplierPayments, teamId);
            const voucherNumber = `VPV-${new Date().getFullYear()}-${String(teamPayments.length + 1).padStart(3, '0')}`;
            store.supplierPayments.push({
                id: store.genId(),
                team_id: teamId,
                voucher_number: voucherNumber,
                supplier_id: supplierId,
                purchase_order_id: newPo.id,
                order_number: orderNumber,
                payment_date: orderDate,
                amount: paid,
                financial_account_id: acc?.id || null,
                reference: String(req.body.payment_reference || orderNumber),
                notes: `Initial payment with ${orderNumber}`,
                created_at: store.nowIso(),
            });
        }
        store.persist();
        const statusMsg = poStatus === 'draft' ? 'saved as draft' : 'submitted';
        return inertiaRedirect(req, res, '/purchases', { success: `Purchase Order ${orderNumber} ${statusMsg}.` });
    });

    router.get('/purchases/:order/edit', (req, res) => {
        const teamId = getTeamId(req);
        const po = store.purchaseOrders.find((x) => x.id === Number(req.params.order) && Number(x.team_id) === teamId);
        if (!po) return res.redirect('/purchases');
        return renderInertia(req, res, 'Purchases/Edit', {
            order: store.hydratePurchaseOrder(po),
            suppliers: store.forTeam(store.suppliers, teamId),
            warehouses: store.forTeam(store.warehouses, teamId),
            products: store.forTeam(store.products, teamId).map(store.hydrateProduct),
            printToken: createReportPrintToken(req.currentUser?.id, teamId),
        });
    });

    router.put('/purchases/:order', (req, res) => {
        const teamId = getTeamId(req);
        const po = store.purchaseOrders.find((x) => x.id === Number(req.params.order) && Number(x.team_id) === teamId);
        if (po && req.body.notes !== undefined) po.notes = req.body.notes;
        return inertiaRedirect(req, res, '/purchases', { success: 'Purchase Order updated.' });
    });

    router.post('/purchases/:order/approve', (req, res) => {
        const isJson = !req.headers['x-inertia'] && String(req.headers.accept || '').toLowerCase().includes('application/json');
        const teamId = getTeamId(req);
        if (!teamId) {
            if (isJson) return res.status(403).json({ message: 'No active workspace.' });
            return inertiaRedirect(req, res, '/admin', { error: 'No active workspace.' });
        }

        const po = store.purchaseOrders.find((x) => x.id === Number(req.params.order) && Number(x.team_id) === teamId);
        if (!po) {
            if (isJson) return res.status(404).json({ message: 'Purchase voucher not found.' });
            return inertiaRedirect(req, res, '/purchases', { error: 'Purchase voucher not found.' });
        }

        const curStatus = String(po.status || '').toLowerCase();
        if (po.stock_committed === true || curStatus === 'received' || curStatus === 'cancelled' || curStatus === 'rejected') {
            const msg = `Voucher ${po.order_number} cannot be approved in its current state (${po.status}).`;
            if (isJson) return res.status(422).json({ message: msg });
            return inertiaRedirect(req, res, '/purchases', { error: msg });
        }

        const taxRule = store.getTeamTaxRule(teamId);
        const voucherNo = po.voucher_no || po.order_number || `PV-${po.id}`;
        const challanNo = po.supplier_invoice_number || po.supplier_ref || voucherNo;
        const warehouseId = po.warehouse_id;
        const invoiceItems = Array.isArray(po.items) ? po.items : [];

        // Recompute authoritative Supplier Previous Due & Present Outstanding Payable at Approval time
        const previousDue = computeSupplierPreviousDue(store, teamId, po.supplier_id, po);
        const dueAmt = Math.max(0, Number(po.due_amount || 0));
        po.previous_due = previousDue;
        po.present_outstanding_due = Number((previousDue + dueAmt).toFixed(2));

        // 1. Commit physical stock to Warehouse & save product master Cost/Selling/VAT to DB
        invoiceItems.forEach((it) => {
            const qty = Math.max(0, Number(it.quantity || 0));
            const qtyToAdd = Math.max(0, qty - Number(it.received_quantity || 0));
            if (warehouseId && qtyToAdd > 0) {
                it.received_quantity = qty;
                store.addWarehouseStock(
                    it.product_id,
                    warehouseId,
                    qtyToAdd,
                    Number(it.unit_cost || 0),
                    `Approved Purchase Entry ${voucherNo} (Challan: ${challanNo})`,
                    'purchase_invoice',
                    po.id,
                    req.currentUser?.id || 2,
                    teamId
                );
            }

            const prod = store.getProduct(it.product_id, teamId);
            if (prod) {
                if (Number(it.unit_cost || 0) > 0) prod.cost_price = Number(it.unit_cost);
                const nextSell =
                    Number(it.unit_selling_price || 0) > 0
                        ? Number(it.unit_selling_price)
                        : Number(prod.selling_price ?? prod.unit_price ?? 0);
                if (Number(it.unit_selling_price || 0) > 0) {
                    prod.selling_price = nextSell;
                    prod.unit_price = nextSell;
                }
                const nextTaxRate = Math.max(0, Number(it.tax_percent ?? prod.tax_rate ?? taxRule.tax_rate ?? 0));
                const nextTaxType = prod.tax_type || taxRule.tax_type || 'exclusive';
                const vatCalc = store.computeProductVat(nextSell, nextTaxRate, nextTaxType);
                prod.tax_rate = nextTaxRate;
                prod.tax_type = nextTaxType;
                prod.vat_amount = vatCalc.vat_amount;
                prod.net_price_excl_vat = vatCalc.net_price_excl_vat;
                prod.gross_price_incl_vat = vatCalc.gross_price_incl_vat;
            }
        });

        // 2. Sync linked Purchase Order received quantities if this entry is Against PO
        if (po.source_po_id) {
            const linkedPo = store.purchaseOrders.find(
                (x) => Number(x.id) === Number(po.source_po_id) && Number(x.team_id) === teamId
            );
            if (linkedPo && Array.isArray(linkedPo.items)) {
                invoiceItems.forEach((invIt) => {
                    const matchedPoIt = linkedPo.items.find((pi) => Number(pi.product_id) === Number(invIt.product_id));
                    if (matchedPoIt) {
                        matchedPoIt.received_quantity = Math.min(
                            Number(matchedPoIt.quantity || 0),
                            Number(matchedPoIt.received_quantity || 0) + Number(invIt.quantity || 0)
                        );
                    }
                });
                const allReceived = linkedPo.items.every((pi) => Number(pi.received_quantity || 0) >= Number(pi.quantity || 0));
                const anyReceived = linkedPo.items.some((pi) => Number(pi.received_quantity || 0) > 0);
                if (allReceived) linkedPo.status = 'received';
                else if (anyReceived) linkedPo.status = 'partially_received';
            }
        }

        // 3. Record initial payment disbursement & deduct Financial Account balance if paid > 0
        const paid = Math.max(0, Number(po.paid_amount || 0));
        if (paid > 0) {
            const paymentMethod = String(po.payment_method || 'CASH').toUpperCase();
            const paymentDetails = po.payment_details || {};
            const teamAccounts = store.forTeam(store.financialAccounts, teamId);
            let acc = po.financial_account_id
                ? teamAccounts.find((a) => Number(a.id) === Number(po.financial_account_id))
                : null;
            if (!acc) {
                if (paymentMethod === 'CASH') acc = teamAccounts.find((a) => a.type === 'cash');
                else if (paymentMethod === 'BANK' || paymentMethod === 'CARD') acc = teamAccounts.find((a) => a.type === 'bank');
                else if (paymentMethod === 'MFS') acc = teamAccounts.find((a) => a.type === 'mfs' || a.type === 'mobile');
            }
            if (!acc) acc = teamAccounts.find((a) => a.is_default) || teamAccounts[0] || null;
            if (acc) acc.current_balance = Math.max(0, Number(acc.current_balance || 0) - paid);

            const teamPayments = store.forTeam(store.supplierPayments, teamId);
            const paymentVoucherNo = `VPV-${new Date().getFullYear()}-${String(teamPayments.length + 1).padStart(3, '0')}`;
            const payRef =
                paymentMethod === 'MFS'
                    ? `${paymentDetails.mfs_provider || 'MFS'} ${paymentDetails.mfs_trx_id || challanNo}`
                    : paymentMethod === 'BANK'
                      ? `${paymentDetails.bank_name || 'Bank'} ${paymentDetails.bank_account_no || challanNo}`
                      : paymentMethod === 'CARD'
                        ? `Card ****${paymentDetails.card_last4 || '0000'}`
                        : challanNo;
            store.supplierPayments.push({
                id: store.genId(),
                team_id: teamId,
                voucher_number: paymentVoucherNo,
                supplier_id: po.supplier_id,
                purchase_order_id: po.id,
                order_number: voucherNo,
                payment_date: po.order_date || store.todayStr(),
                amount: paid,
                financial_account_id: acc?.id || null,
                payment_method: paymentMethod,
                reference: payRef.trim(),
                notes: `Approved Payment on Purchase Entry ${voucherNo} (Challan: ${challanNo})`,
                created_at: store.nowIso(),
            });
        }

        // 4. Mark Approved & Stocked
        po.status = 'received';
        po.invoice_status = 'APPROVED';
        po.approval_status = 'approved';
        po.stock_committed = true;
        po.approved_by = req.currentUser?.id || 2;
        po.approved_by_name = req.currentUser?.name || 'Admin';
        po.approved_at = store.nowIso();

        store.persist();

        const successMsg = `Purchase Entry ${voucherNo} approved! Warehouse stock, product database, and supplier ledger updated.`;
        if (isJson) {
            return res.json({ invoice: store.hydratePurchaseOrder(po), message: successMsg });
        }
        const redirectTarget =
            String(req.body.redirect_to || '').startsWith('/')
                ? req.body.redirect_to
                : String(req.headers.referer || '').includes('/purchases/pending-approvals')
                  ? '/purchases/pending-approvals'
                  : '/purchases';
        return inertiaRedirect(req, res, redirectTarget, { success: successMsg });
    });

    router.post('/purchases/:order/reject', (req, res) => {
        const isJson = !req.headers['x-inertia'] && String(req.headers.accept || '').toLowerCase().includes('application/json');
        const teamId = getTeamId(req);
        if (!teamId) {
            if (isJson) return res.status(403).json({ message: 'No active workspace.' });
            return inertiaRedirect(req, res, '/admin', { error: 'No active workspace.' });
        }

        const redirectTarget =
            String(req.body.redirect_to || '').startsWith('/')
                ? req.body.redirect_to
                : String(req.headers.referer || '').includes('/purchases/pending-approvals')
                  ? '/purchases/pending-approvals'
                  : '/purchases';

        const po = store.purchaseOrders.find((x) => x.id === Number(req.params.order) && Number(x.team_id) === teamId);
        if (!po) {
            if (isJson) return res.status(404).json({ message: 'Purchase voucher not found.' });
            return inertiaRedirect(req, res, redirectTarget, { error: 'Purchase voucher not found.' });
        }

        const curStatus = String(po.status || '').toLowerCase();
        if (po.stock_committed === true || curStatus === 'received') {
            const msg = `Voucher ${po.order_number} is already approved and stocked, so it cannot be rejected.`;
            if (isJson) return res.status(422).json({ message: msg });
            return inertiaRedirect(req, res, redirectTarget, { error: msg });
        }

        po.status = 'rejected';
        po.invoice_status = 'REJECTED';
        po.approval_status = 'rejected';
        po.stock_committed = false;
        po.rejected_by = req.currentUser?.id || 2;
        po.rejected_by_name = req.currentUser?.name || 'Admin';
        po.rejected_at = store.nowIso();
        po.rejection_reason = String(req.body.reason || req.body.notes || '').trim();
        store.persist();

        const msg = `Purchase Entry ${po.order_number} rejected. No stock or database changes were made.`;
        if (isJson) return res.json({ invoice: store.hydratePurchaseOrder(po), message: msg });
        return inertiaRedirect(req, res, redirectTarget, { success: msg });
    });

    router.post('/purchases/:order/mark-ordered', (req, res) => {
        const teamId = getTeamId(req);
        const po = store.purchaseOrders.find((x) => x.id === Number(req.params.order) && Number(x.team_id) === teamId);
        if (po) {
            po.status = 'ordered';
            store.persist();
        }
        return inertiaRedirect(req, res, '/purchases', { success: 'PO marked as ordered.' });
    });

    router.post('/purchases/:order/receive', (req, res) => {
        const teamId = getTeamId(req);
        const po = store.purchaseOrders.find((x) => x.id === Number(req.params.order) && Number(x.team_id) === teamId);
        if (po && po.status !== 'received' && po.status !== 'pending_approval' && po.status !== 'rejected') {
            po.status = 'received';
            if (po.warehouse_id) {
                po.items.forEach((it) => {
                    const qtyToReceive = Math.max(0, Number(it.quantity) - Number(it.received_quantity || 0));
                    if (qtyToReceive > 0) {
                        it.received_quantity = it.quantity;
                        store.addWarehouseStock(
                            it.product_id,
                            po.warehouse_id,
                            qtyToReceive,
                            it.unit_cost,
                            `PO ${po.order_number} Inbound Receipt`,
                            'purchase_order',
                            po.id,
                            req.currentUser?.id || 2,
                            teamId
                        );
                    }
                });
            }
            store.persist();
        }
        return inertiaRedirect(req, res, '/purchases', { success: 'Purchase stock received into warehouse.' });
    });

    router.post('/purchases/:order/cancel', (req, res) => {
        const teamId = getTeamId(req);
        const po = store.purchaseOrders.find((x) => x.id === Number(req.params.order) && Number(x.team_id) === teamId);
        if (po) {
            po.status = 'cancelled';
            store.persist();
        }
        return inertiaRedirect(req, res, '/purchases', { success: 'Purchase order cancelled.' });
    });

    router.post('/purchases/:order/close', (req, res) => {
        const teamId = getTeamId(req);
        const po = store.purchaseOrders.find((x) => x.id === Number(req.params.order) && Number(x.team_id) === teamId);
        if (po) {
            po.status = 'closed';
            store.persist();
        }
        return inertiaRedirect(req, res, '/purchases', { success: 'Purchase order closed.' });
    });

    router.post('/purchases/:order/pay', (req, res) => {
        const teamId = getTeamId(req);
        const po = store.purchaseOrders.find((x) => x.id === Number(req.params.order) && Number(x.team_id) === teamId);
        if (po && !isPurchaseCommitted(po)) {
            return inertiaRedirect(req, res, '/purchases', { error: `Approve ${po.order_number} first before recording vendor payments.` });
        }
        const amt = Math.max(0, Number(req.body.amount || 0));
        if (po && amt > 0) {
            const payable = Math.min(amt, Math.max(0, Number(po.due_amount || 0))) || amt;
            po.paid_amount = Number(po.paid_amount || 0) + payable;
            po.due_amount = Math.max(0, Number(po.total_amount) - po.paid_amount);
            po.payment_status = po.due_amount <= 0 ? 'paid' : 'partial';
            const teamAccounts = store.forTeam(store.financialAccounts, teamId);
            const acc = teamAccounts.find((a) => a.id === Number(req.body.financial_account_id)) || teamAccounts.find((a) => a.is_default) || teamAccounts[0] || null;
            if (acc) acc.current_balance = Math.max(0, Number(acc.current_balance || 0) - payable);
            const teamPayments = store.forTeam(store.supplierPayments, teamId);
            const voucherNumber = `VPV-${new Date().getFullYear()}-${String(teamPayments.length + 1).padStart(3, '0')}`;
            store.supplierPayments.push({
                id: store.genId(),
                team_id: teamId,
                voucher_number: voucherNumber,
                supplier_id: po.supplier_id,
                purchase_order_id: po.id,
                order_number: po.order_number,
                payment_date: req.body.payment_date || store.todayStr(),
                amount: payable,
                financial_account_id: acc?.id || null,
                reference: String(req.body.reference || req.body.payment_reference || '').trim(),
                notes: String(req.body.notes || `Payment against ${po.order_number}`).trim(),
                created_at: store.nowIso(),
            });
            store.persist();
        }
        return inertiaRedirect(req, res, '/purchases', { success: 'Vendor payment recorded.' });
    });

    router.get(['/purchases/:order/pdf', '/purchases/:order/voucher'], (req, res) => {
        let resolvedUser = req.currentUser || null;
        let resolvedTeam = req.currentTeam || null;

        if (req.query.pt) {
            const verified = verifyReportPrintToken(req.query.pt, store);
            if (verified) {
                resolvedUser = verified.user;
                resolvedTeam = verified.team;
            }
        }

        const teamId = resolvedTeam?.id ? Number(resolvedTeam.id) : getTeamId(req);
        const rawParam = String(req.params.order || '').trim();
        const numericId = Number(rawParam);

        const matchesParam = (x) =>
            (Number.isFinite(numericId) && Number(x.id) === numericId) ||
            String(x.order_number || '') === rawParam ||
            String(x.po_number || '') === rawParam;

        let po = teamId
            ? store.purchaseOrders.find((x) => matchesParam(x) && Number(x.team_id) === teamId)
            : null;

        // Fallback when opened in a new browser tab outside iframe: allow if user has access to the PO's team
        if (!po && resolvedUser) {
            const candidate = store.purchaseOrders.find((x) => matchesParam(x));
            if (
                candidate &&
                (resolvedUser.is_super_admin ||
                    (resolvedUser.team_ids || []).map(Number).includes(Number(candidate.team_id)))
            ) {
                po = candidate;
                resolvedTeam = store.teams.find((t) => Number(t.id) === Number(candidate.team_id)) || resolvedTeam;
            }
        }

        if (!po) return res.status(404).send('PO not found');
        const hydrated = store.hydratePurchaseOrder(po);
        const effectiveTeam = resolvedTeam || req.currentTeam;
        const effectiveTeamId = effectiveTeam?.id ? Number(effectiveTeam.id) : Number(po.team_id);
        const company = buildCompanyVoucherMeta(effectiveTeam, store);
        const sym = company.currency_symbol;

        const isPurchaseVoucher =
            hydrated.document_type === 'purchase_invoice' ||
            String(hydrated.voucher_no || hydrated.order_number || '').startsWith('PV-');

        const rows = (hydrated.items || []).map((it) => {
            const qty = Number(it.quantity || 0);
            const price = Number(it.unit_cost || 0);
            const disc = Number(it.discount || 0);
            const lineTotal = Number(it.total_cost ?? it.line_total ?? Math.max(0, qty * price - disc));
            return {
                name: it.product?.name || 'Item',
                size_style: it.product?.size_style || '',
                barcode: it.product?.barcode || '',
                sku: it.product?.sku || '',
                qty,
                unit: it.unit || it.product?.unit || 'PCS',
                price,
                discount: disc,
                total: lineTotal,
                note: it.item_note || '',
            };
        });

        const grossSubtotal = Number(
            hydrated.subtotal ?? rows.reduce((s, r) => s + r.qty * r.price, 0)
        );
        const discountAmt = Number(
            hydrated.discount_amount ?? rows.reduce((s, r) => s + r.discount, 0)
        );
        const shippingCost = Number(hydrated.shipping_cost || 0);
        const otherCost = Number(hydrated.other_cost || 0);
        const totalAmt = Number(hydrated.total_amount || 0);
        const paidAmt = Number(hydrated.paid_amount || 0);
        const dueAmt = Number(hydrated.due_amount || 0);

        const previousDue =
            hydrated.previous_due !== undefined && hydrated.previous_due !== null
                ? Number(hydrated.previous_due)
                : computeSupplierPreviousDue(store, effectiveTeamId, hydrated.supplier_id, po);
        const totalPayableWithPrev = Number((totalAmt + previousDue).toFixed(2));
        const presentOutstandingDue =
            hydrated.present_outstanding_due !== undefined && hydrated.present_outstanding_due !== null
                ? Number(hydrated.present_outstanding_due)
                : Number((previousDue + dueAmt).toFixed(2));

        const payDetails = hydrated.payment_details || {};
        const paymentMethodLabel = String(hydrated.payment_method || payDetails.method || 'CREDIT').toUpperCase();
        const paymentRef =
            paymentMethodLabel === 'MFS' && (payDetails.mfs_provider || payDetails.mfs_trx_id)
                ? `${payDetails.mfs_provider || 'MFS'} ${payDetails.mfs_trx_id || ''}`.trim()
                : paymentMethodLabel === 'BANK' && (payDetails.bank_name || payDetails.bank_account_no)
                  ? `${payDetails.bank_name || 'Bank'} ${payDetails.bank_account_no || ''}`.trim()
                  : paymentMethodLabel === 'CARD' && payDetails.card_last4
                    ? `Card ****${payDetails.card_last4}`
                    : '';

        const summaryLines = [
            { label: 'Gross Subtotal', amount: grossSubtotal },
            ...(discountAmt > 0 ? [{ label: 'Total Discount (-)', value: `-${fmtMoney(discountAmt, sym)}`, type: 'discount' }] : []),
            ...(shippingCost > 0 ? [{ label: 'Shipping & Freight (+)', value: `+${fmtMoney(shippingCost, sym)}` }] : []),
            ...(otherCost > 0 ? [{ label: 'Other Handling Fees (+)', value: `+${fmtMoney(otherCost, sym)}` }] : []),
            { label: isPurchaseVoucher ? 'Net Invoice Total' : 'Net Order Total', amount: totalAmt, type: 'subtotal' },
            { label: 'Supplier Previous Due (+)', amount: previousDue, type: 'previous_due' },
            { label: 'Total Payable Amount', amount: totalPayableWithPrev, type: 'total_payable' },
            { label: `Amount Paid (${paymentMethodLabel})`, amount: paidAmt, type: 'paid' },
            {
                label: 'Present Outstanding Payable',
                amount: presentOutstandingDue,
                type: 'due_highlight',
                subtext:
                    presentOutstandingDue <= 0
                        ? 'Supplier account settled'
                        : `Current Bill Due: ${fmtMoney(dueAmt, sym)} + Previous Due: ${fmtMoney(previousDue, sym)}`,
            },
        ];

        return res.send(
            renderModernVoucherHtml({
                documentType: isPurchaseVoucher ? 'Purchase Invoice Voucher' : 'Purchase Order',
                documentNo: hydrated.voucher_no || hydrated.po_number || hydrated.order_number || `PO-${hydrated.id}`,
                status: hydrated.invoice_status || hydrated.status || 'POSTED',
                issueDate: hydrated.order_date || '',
                dueDate: hydrated.due_date || hydrated.expected_date || '',
                company,
                partyTitle: 'Supplier / Vendor',
                party: {
                    name: hydrated.supplier?.name || 'Supplier',
                    code: hydrated.supplier?.supplier_code || hydrated.supplier?.short_name || '',
                    contact: hydrated.supplier?.contact_name || hydrated.supplier?.contact_person || '',
                    phone: hydrated.supplier?.phone || '',
                    email: hydrated.supplier?.email || '',
                    bin: hydrated.supplier?.tax_number || '',
                    address: hydrated.supplier?.address || '',
                },
                metaTitle: isPurchaseVoucher ? 'Receipt & Reference' : 'Fulfillment & Reference',
                metaRows: [
                    { label: 'Warehouse Hub', value: hydrated.warehouse?.name || 'Main Warehouse' },
                    ...(hydrated.supplier_invoice_number || hydrated.supplier_ref
                        ? [{ label: 'Challan / Inv #', value: hydrated.supplier_invoice_number || hydrated.supplier_ref, mono: true }]
                        : []),
                    ...(hydrated.source_po_number ? [{ label: 'Source PO Ref', value: hydrated.source_po_number, mono: true }] : []),
                    ...(hydrated.grn_reference ? [{ label: 'GRN Ref', value: hydrated.grn_reference, mono: true }] : []),
                ],
                paymentTitle: 'Dates & Settlement',
                paymentRows: [
                    { label: isPurchaseVoucher ? 'Purchase Date' : 'Order Date', value: hydrated.order_date || '—', mono: true },
                    { label: isPurchaseVoucher ? 'Due Date' : 'Expected Date', value: hydrated.due_date || hydrated.expected_date || '—', mono: true },
                    { label: 'Payment Method', value: paymentMethodLabel, mono: true },
                    { label: 'Payment Status', value: String(hydrated.payment_status || (dueAmt <= 0 ? 'PAID' : paidAmt > 0 ? 'PARTIAL' : 'UNPAID')).toUpperCase() },
                ],
                priceColumnLabel: 'Unit Cost',
                showSkuColumn: true,
                showDiscountColumn: rows.some((r) => r.discount > 0),
                rows,
                summaryLines,
                wordsAmount: presentOutstandingDue > 0 ? presentOutstandingDue : totalAmt,
                wordsLabel: presentOutstandingDue > 0 ? 'Present Outstanding Payable in Words' : 'Net Invoice Total in Words',
                notes: hydrated.notes || 'Goods received, inspected, and verified against purchase terms.',
                paymentRef,
                signatures: isPurchaseVoucher
                    ? ['Received By (Store)', 'Verified By (Accounts)', 'Supplier Signature']
                    : ['Prepared By', 'Authorized Approval', 'Supplier Acceptance'],
                autoPrint: req.query.print === '1',
            })
        );
    });

    // Vendors
    router.get('/vendors', (req, res) => {
        const teamId = getTeamId(req);
        if (!teamId) return res.redirect('/admin');
        const search = String(req.query.search || '').trim().toLowerCase();
        const statusFilter = String(req.query.status || '').trim().toLowerCase();
        const teamSuppliers = store.forTeam(store.suppliers, teamId);
        const teamPOs = store.forTeam(store.purchaseOrders, teamId);

        let list = teamSuppliers.map((s) => {
            const pos = teamPOs.filter((po) => po.supplier_id === s.id && isPurchaseCommitted(po));
            const contact = s.contact_name || s.contact_person || '';
            return {
                ...s,
                short_name: s.short_name || '',
                contact_name: contact,
                contact_person: contact,
                orders_count: pos.length,
                total_procured: pos.reduce((sum, po) => sum + Number(po.total_amount || 0), 0),
                total_due: pos.reduce((sum, po) => sum + Number(po.due_amount || 0), 0) + Number(s.opening_balance || 0),
            };
        });
        const totalPayablesAll = list.reduce((s, v) => s + v.total_due, 0);

        if (search) {
            list = list.filter((v) =>
                (v.name || '').toLowerCase().includes(search) ||
                (v.short_name || '').toLowerCase().includes(search) ||
                (v.phone || '').toLowerCase().includes(search) ||
                (v.email || '').toLowerCase().includes(search) ||
                (v.contact_name || '').toLowerCase().includes(search)
            );
        }
        if (statusFilter === 'active') {
            list = list.filter((v) => Boolean(v.is_active));
        } else if (statusFilter === 'inactive') {
            list = list.filter((v) => !v.is_active);
        }

        const pendingOrdersCount = teamPOs.filter((po) => ['draft', 'ordered', 'partially_received'].includes(po.status)).length;

        return renderInertia(req, res, 'Vendors/Index', {
            vendors: store.paginate([...list].reverse(), req.query.page, 15, '/vendors', req.query),
            metrics: {
                total_vendors: teamSuppliers.length,
                active_vendors: teamSuppliers.filter((v) => v.is_active).length,
                pending_orders: pendingOrdersCount,
                total_payable: totalPayablesAll,
                total_payables: totalPayablesAll,
            },
            filters: { search: req.query.search || '', status: req.query.status || '' },
        });
    });

    router.post('/vendors', (req, res) => {
        const isJson = !req.headers['x-inertia'] && String(req.headers.accept || '').toLowerCase().includes('application/json');
        const teamId = getTeamId(req);
        if (!teamId) {
            if (isJson) return res.status(403).json({ message: 'No active workspace.' });
            return inertiaRedirect(req, res, '/admin', { error: 'No active workspace.' });
        }
        const nameVal = String(req.body.name || '').trim();
        if (!nameVal) {
            if (isJson) return res.status(422).json({ message: 'Supplier / Company name is required.' });
            return inertiaRedirect(req, res, '/vendors', { error: 'Supplier name is required.' });
        }
        const contactVal = String(req.body.contact_name ?? req.body.contact_person ?? '').trim();
        const shortNameVal = String(req.body.short_name || '').trim().toUpperCase();
        const createdVendor = {
            id: store.genId(),
            team_id: teamId,
            name: nameVal,
            short_name: shortNameVal,
            contact_name: contactVal,
            contact_person: contactVal,
            email: String(req.body.email || '').trim(),
            phone: String(req.body.phone || '').trim(),
            address: String(req.body.address || '').trim(),
            tax_number: String(req.body.tax_number || '').trim(),
            payment_terms: req.body.payment_terms || 'Net 30',
            opening_balance: Number(req.body.opening_balance || 0),
            is_active: req.body.is_active !== undefined ? Boolean(req.body.is_active) : true,
        };
        store.suppliers.push(createdVendor);
        store.persist();
        if (isJson) {
            return res.status(201).json({
                supplier: createdVendor,
                vendor: createdVendor,
                message: `Supplier "${createdVendor.name}" created.`,
            });
        }
        return inertiaRedirect(req, res, '/vendors', { success: 'Vendor created.' });
    });

    router.put('/vendors/:vendor', (req, res) => {
        const teamId = getTeamId(req);
        const v = store.getSupplier(req.params.vendor, teamId);
        if (v) {
            const { id: _id, team_id: _tid, ...safeFields } = req.body || {};
            if (safeFields.name !== undefined) safeFields.name = String(safeFields.name).trim();
            if (safeFields.short_name !== undefined) {
                safeFields.short_name = String(safeFields.short_name || '').trim().toUpperCase();
            }
            if (safeFields.contact_name !== undefined || safeFields.contact_person !== undefined) {
                const contactVal = String(safeFields.contact_name ?? safeFields.contact_person ?? '').trim();
                safeFields.contact_name = contactVal;
                safeFields.contact_person = contactVal;
            }
            if (safeFields.opening_balance !== undefined) {
                safeFields.opening_balance = Number(safeFields.opening_balance || 0);
            }
            if (safeFields.is_active !== undefined) {
                safeFields.is_active = Boolean(safeFields.is_active);
            }
            Object.assign(v, safeFields);
            store.persist();
        }
        return inertiaRedirect(req, res, '/vendors', { success: 'Vendor updated.' });
    });

    router.post('/vendors/:vendor/toggle-active', (req, res) => {
        const teamId = getTeamId(req);
        const v = store.getSupplier(req.params.vendor, teamId);
        if (v) {
            v.is_active = !v.is_active;
            store.persist();
        }
        return inertiaRedirect(req, res, '/vendors', { success: 'Vendor status updated.' });
    });

    router.delete('/vendors/:vendor', (req, res) => {
        const teamId = getTeamId(req);
        const idx = store.suppliers.findIndex((s) => s.id === Number(req.params.vendor) && Number(s.team_id) === teamId);
        if (idx >= 0) {
            store.suppliers.splice(idx, 1);
            store.persist();
        }
        return inertiaRedirect(req, res, '/vendors', { success: 'Vendor deleted.' });
    });

    // Vendor Dues
    router.get('/vendor-dues', (req, res) => {
        const teamId = getTeamId(req);
        if (!teamId) return res.redirect('/admin');
        const teamSuppliers = store.forTeam(store.suppliers, teamId);
        const teamPOs = store.forTeam(store.purchaseOrders, teamId).filter(isPurchaseCommitted);
        const q = String(req.query.search || '').trim().toLowerCase();
        const filterMode = String(req.query.filter || 'all_with_dues').trim().toLowerCase();

        const allList = teamSuppliers.map((s) => {
            const pos = teamPOs.filter((po) => po.supplier_id === s.id);
            const procured = pos.reduce((sum, po) => sum + Number(po.total_amount || 0), 0);
            const paid = pos.reduce((sum, po) => sum + Number(po.paid_amount || 0), 0) + Number(s.opening_balance_paid || 0);
            const openingDue = Math.max(0, Number(s.opening_balance || 0));
            const due = pos.reduce((sum, po) => sum + Number(po.due_amount || 0), 0) + openingDue;
            const dueOrders = pos
                .filter((po) => Number(po.due_amount || 0) > 0)
                .map((po) => ({
                    ...po,
                    po_number: po.order_number || po.po_number,
                    order_date: po.ordered_at || po.order_date || po.created_at,
                }));
            if (openingDue > 0) {
                dueOrders.unshift({
                    id: 'OPENING-BAL',
                    order_number: 'OPENING-BAL',
                    po_number: 'OPENING-BAL',
                    order_date: s.created_at || store.todayStr(),
                    total_amount: openingDue + Number(s.opening_balance_paid || 0),
                    paid_amount: Number(s.opening_balance_paid || 0),
                    due_amount: openingDue,
                });
            }
            return {
                ...s,
                total_procured: procured,
                total_paid: paid,
                outstanding_due: Number(due.toFixed(2)),
                due_orders: dueOrders,
                unpaid_orders: dueOrders,
            };
        });

        let filtered = allList;
        if (q) {
            filtered = filtered.filter((v) =>
                [v.name, v.phone, v.email, v.contact_person, v.contact_name]
                    .filter(Boolean)
                    .some((val) => String(val).toLowerCase().includes(q))
            );
        }
        if (filterMode === 'all_with_dues') {
            filtered = filtered.filter((v) => v.outstanding_due > 0);
        } else if (filterMode === 'settled') {
            filtered = filtered.filter((v) => v.outstanding_due <= 0);
        }

        return renderInertia(req, res, 'VendorDues/Index', {
            vendors: store.paginate(filtered, req.query.page, 15, '/vendor-dues', req.query),
            metrics: {
                total_procured: allList.reduce((s, v) => s + v.total_procured, 0),
                total_paid: allList.reduce((s, v) => s + v.total_paid, 0),
                outstanding_due: allList.reduce((s, v) => s + v.outstanding_due, 0),
                vendors_with_due: allList.filter((v) => v.outstanding_due > 0).length,
            },
            financialAccounts: store.forTeam(store.financialAccounts, teamId),
            filters: { search: req.query.search || '', filter: filterMode },
        });
    });

    router.post('/vendor-dues/pay', (req, res) => {
        const teamId = getTeamId(req);
        const supplierId = Number(req.body.supplier_id || req.body.vendor_id);
        const sup = store.getSupplier(supplierId, teamId);
        if (!sup) return inertiaRedirect(req, res, '/vendor-dues', { error: 'Vendor not found.' });

        const teamPOs = store.forTeam(store.purchaseOrders, teamId).filter((po) => po.supplier_id === supplierId && isPurchaseCommitted(po));
        const allocations = Array.isArray(req.body.allocations) ? req.body.allocations : [];
        let totalApplied = 0;
        const appliedOrderNumbers = [];
        let primaryPoId = null;

        if (allocations.length > 0) {
            allocations.forEach((alloc) => {
                const payAmt = Math.max(0, Number(alloc.amount || 0));
                if (payAmt <= 0) return;
                const targetKey = alloc.purchase_order_id ?? alloc.order_id;
                if (String(targetKey) === 'OPENING-BAL') {
                    if (Number(sup.opening_balance || 0) <= 0) return;
                    const openApplied = Math.min(Number(sup.opening_balance || 0), payAmt);
                    sup.opening_balance = Math.max(0, Number(sup.opening_balance || 0) - openApplied);
                    sup.opening_balance_paid = Number(sup.opening_balance_paid || 0) + openApplied;
                    totalApplied += openApplied;
                    appliedOrderNumbers.push('OPENING-BAL');
                    return;
                }
                const po = teamPOs.find((p) => p.id === Number(targetKey));
                if (!po || Number(po.due_amount || 0) <= 0) return;
                const applied = Math.min(Number(po.due_amount || 0), payAmt);
                po.paid_amount = Number(po.paid_amount || 0) + applied;
                po.due_amount = Math.max(0, Number(po.total_amount || 0) - po.paid_amount);
                po.payment_status = po.due_amount <= 0 ? 'paid' : 'partial';
                totalApplied += applied;
                if (!primaryPoId) primaryPoId = po.id;
                appliedOrderNumbers.push(po.order_number);
            });
            const requestedAmount = Math.max(0, Number(req.body.amount || 0));
            const leftover = Math.max(0, requestedAmount - totalApplied);
            if (leftover > 0 && Number(sup.opening_balance || 0) > 0) {
                const openApplied = Math.min(Number(sup.opening_balance || 0), leftover);
                sup.opening_balance = Math.max(0, Number(sup.opening_balance || 0) - openApplied);
                sup.opening_balance_paid = Number(sup.opening_balance_paid || 0) + openApplied;
                totalApplied += openApplied;
                appliedOrderNumbers.push('OPENING-BAL');
            }
        } else {
            let remaining = Math.max(0, Number(req.body.amount || 0));
            teamPOs
                .filter((po) => Number(po.due_amount || 0) > 0)
                .forEach((po) => {
                    if (remaining <= 0) return;
                    const pay = Math.min(Number(po.due_amount || 0), remaining);
                    po.paid_amount = Number(po.paid_amount || 0) + pay;
                    po.due_amount = Math.max(0, Number(po.total_amount || 0) - po.paid_amount);
                    po.payment_status = po.due_amount <= 0 ? 'paid' : 'partial';
                    remaining -= pay;
                    totalApplied += pay;
                    if (!primaryPoId) primaryPoId = po.id;
                    appliedOrderNumbers.push(po.order_number);
                });
            if (remaining > 0 && Number(sup.opening_balance || 0) > 0) {
                const openApplied = Math.min(Number(sup.opening_balance || 0), remaining);
                sup.opening_balance = Math.max(0, Number(sup.opening_balance || 0) - openApplied);
                sup.opening_balance_paid = Number(sup.opening_balance_paid || 0) + openApplied;
                totalApplied += openApplied;
                appliedOrderNumbers.push('OPENING-BAL');
            }
        }

        if (totalApplied > 0) {
            const teamAccounts = store.forTeam(store.financialAccounts, teamId);
            const acc = teamAccounts.find((a) => a.id === Number(req.body.financial_account_id)) || teamAccounts.find((a) => a.is_default) || teamAccounts[0] || null;
            if (acc) acc.current_balance = Math.max(0, Number(acc.current_balance || 0) - totalApplied);
            const teamPayments = store.forTeam(store.supplierPayments, teamId);
            const voucherNumber = `VPV-${new Date().getFullYear()}-${String(teamPayments.length + 1).padStart(3, '0')}`;
            store.supplierPayments.push({
                id: store.genId(),
                team_id: teamId,
                voucher_number: voucherNumber,
                supplier_id: supplierId,
                purchase_order_id: primaryPoId,
                order_number: appliedOrderNumbers.join(', '),
                payment_date: req.body.payment_date || store.todayStr(),
                amount: totalApplied,
                financial_account_id: acc?.id || null,
                reference: String(req.body.payment_reference || req.body.reference || '').trim(),
                notes: String(req.body.notes || (appliedOrderNumbers.length ? `Due settlement (${appliedOrderNumbers.join(', ')})` : 'Vendor due settlement')).trim(),
                created_at: store.nowIso(),
            });
            store.persist();
        }
        return inertiaRedirect(req, res, '/vendor-dues', { success: 'Vendor due payment recorded.' });
    });

    // Procurement & Vendors Reports
    function computeAgeDays(dateStr) {
        if (!dateStr) return 0;
        const parsed = new Date(`${String(dateStr).slice(0, 10)}T00:00:00Z`);
        if (Number.isNaN(parsed.getTime())) return 0;
        const today = new Date(`${store.todayStr()}T00:00:00Z`);
        return Math.max(0, Math.floor((today.getTime() - parsed.getTime()) / 86400000));
    }

    function getAgingBucket(ageDays) {
        if (ageDays <= 30) return '0_30';
        if (ageDays <= 60) return '31_60';
        if (ageDays <= 90) return '61_90';
        return '90_plus';
    }

    function buildSupplierListForReports(teamId) {
        return store.forTeam(store.suppliers, teamId).map((s) => ({
            id: s.id,
            name: s.name,
            short_name: s.short_name || '',
            contact_name: s.contact_name || s.contact_person || '',
            phone: s.phone || '',
            email: s.email || '',
            address: s.address || '',
            tax_number: s.tax_number || '',
            payment_terms: s.payment_terms || 'Net 30',
            opening_balance: Number(s.opening_balance || 0),
            opening_balance_paid: Number(s.opening_balance_paid || 0),
            is_active: Boolean(s.is_active),
            created_at: s.created_at || null,
        }));
    }

    function escapeHtml(value) {
        return String(value ?? '')
            .replace(/&/g, '&amp;')
            .replace(/</g, '&lt;')
            .replace(/>/g, '&gt;')
            .replace(/"/g, '&quot;')
            .replace(/'/g, '&#39;');
    }

    function fmtMoneyBdt(val) {
        return `৳${Number(val || 0).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
    }

    function computeDueSummaryData(teamId, query = {}) {
        const search = String(query.search || '').trim().toLowerCase();
        const statusFilter = String(query.status || 'all').trim().toLowerCase();

        const teamSuppliers = buildSupplierListForReports(teamId);
        const teamPOs = store.forTeam(store.purchaseOrders, teamId).filter(isPurchaseCommitted);
        const teamPayments = store.forTeam(store.supplierPayments, teamId);

        const allRows = teamSuppliers.map((s) => {
            const pos = teamPOs.filter((po) => po.supplier_id === s.id);
            const payments = teamPayments.filter((p) => p.supplier_id === s.id);
            const originalOpening = s.opening_balance + s.opening_balance_paid;
            const totalPurchased = pos.reduce((sum, po) => sum + Number(po.total_amount || 0), 0);
            const poPaid = pos.reduce((sum, po) => sum + Number(po.paid_amount || 0), 0);
            const totalPaid = poPaid + s.opening_balance_paid;
            const poDue = pos.reduce((sum, po) => sum + Number(po.due_amount || 0), 0);
            const netDue = Math.max(0, poDue + s.opening_balance);
            const unpaidOrdersCount = pos.filter((po) => Number(po.due_amount || 0) > 0).length;

            const sortedOrderDates = pos.map((po) => po.order_date).filter(Boolean).sort();
            const sortedPayDates = payments.map((p) => p.payment_date).filter(Boolean).sort();

            let paymentStatus = 'settled';
            if (netDue > 0) {
                paymentStatus = totalPaid > 0 ? 'partial' : 'due';
            }

            return {
                id: s.id,
                supplier_id: s.id,
                name: s.name,
                short_name: s.short_name,
                contact_name: s.contact_name,
                phone: s.phone,
                email: s.email,
                payment_terms: s.payment_terms,
                is_active: s.is_active,
                orders_count: pos.length,
                unpaid_orders_count: unpaidOrdersCount,
                opening_balance: originalOpening,
                remaining_opening_balance: s.opening_balance,
                total_purchased: totalPurchased,
                total_paid: totalPaid,
                net_due: netDue,
                last_order_date: sortedOrderDates.length ? sortedOrderDates[sortedOrderDates.length - 1] : null,
                last_payment_date: sortedPayDates.length ? sortedPayDates[sortedPayDates.length - 1] : null,
                status: paymentStatus,
            };
        });

        let filtered = allRows;
        if (search) {
            filtered = filtered.filter((r) =>
                (r.name || '').toLowerCase().includes(search) ||
                (r.short_name || '').toLowerCase().includes(search) ||
                (r.phone || '').toLowerCase().includes(search) ||
                (r.contact_name || '').toLowerCase().includes(search)
            );
        }
        if (statusFilter === 'with_due') {
            filtered = filtered.filter((r) => r.net_due > 0);
        } else if (['due', 'partial', 'settled'].includes(statusFilter)) {
            filtered = filtered.filter((r) => r.status === statusFilter);
        }

        filtered.sort((a, b) => b.net_due - a.net_due || String(a.name || '').localeCompare(String(b.name || '')));

        const summary = {
            total_suppliers: allRows.length,
            suppliers_with_due: allRows.filter((r) => r.net_due > 0).length,
            total_opening: allRows.reduce((s, r) => s + r.opening_balance, 0),
            total_purchased: allRows.reduce((s, r) => s + r.total_purchased, 0),
            total_paid: allRows.reduce((s, r) => s + r.total_paid, 0),
            total_net_due: allRows.reduce((s, r) => s + r.net_due, 0),
        };

        const filteredTotals = {
            orders_count: filtered.reduce((s, r) => s + r.orders_count, 0),
            opening_balance: filtered.reduce((s, r) => s + r.opening_balance, 0),
            total_purchased: filtered.reduce((s, r) => s + r.total_purchased, 0),
            total_paid: filtered.reduce((s, r) => s + r.total_paid, 0),
            net_due: filtered.reduce((s, r) => s + r.net_due, 0),
        };

        return {
            teamSuppliers,
            dueSummary: { rows: filtered, summary, filteredTotals },
            filters: { search: query.search || '', status: statusFilter },
        };
    }

    function computePayableData(teamId, query = {}) {
        const search = String(query.search || '').trim().toLowerCase();
        const supplierFilter = query.supplier_id ? Number(query.supplier_id) : null;
        const agingFilter = String(query.aging || 'all').trim();

        const teamSuppliers = buildSupplierListForReports(teamId);
        const supplierMap = new Map(teamSuppliers.map((s) => [s.id, s]));
        const teamPOs = store.forTeam(store.purchaseOrders, teamId).filter(isPurchaseCommitted);

        const allPayables = [];

        teamPOs.forEach((po) => {
            const dueAmt = Math.max(0, Number(po.due_amount || 0));
            if (dueAmt <= 0) return;
            const sup = supplierMap.get(po.supplier_id);
            const ageDays = computeAgeDays(po.order_date);
            allPayables.push({
                id: `po-${po.id}`,
                type: 'purchase_order',
                purchase_order_id: po.id,
                reference: po.order_number,
                supplier_id: po.supplier_id,
                supplier_name: sup?.name || 'Unknown Supplier',
                supplier_short_name: sup?.short_name || '',
                supplier_phone: sup?.phone || '',
                bill_date: po.order_date,
                due_date: po.expected_date || po.order_date,
                status: po.status,
                payment_status: po.payment_status,
                total_amount: Number(po.total_amount || 0),
                paid_amount: Number(po.paid_amount || 0),
                payable_amount: dueAmt,
                age_days: ageDays,
                aging_bucket: getAgingBucket(ageDays),
                notes: po.notes || '',
            });
        });

        teamSuppliers.forEach((sup) => {
            if (sup.opening_balance <= 0) return;
            const billDate = sup.created_at ? String(sup.created_at).slice(0, 10) : store.todayStr();
            const ageDays = computeAgeDays(billDate);
            allPayables.push({
                id: `open-${sup.id}`,
                type: 'opening_balance',
                purchase_order_id: null,
                reference: 'OPENING-BAL',
                supplier_id: sup.id,
                supplier_name: sup.name,
                supplier_short_name: sup.short_name,
                supplier_phone: sup.phone,
                bill_date: billDate,
                due_date: null,
                status: 'opening',
                payment_status: sup.opening_balance_paid > 0 ? 'partial' : 'unpaid',
                total_amount: sup.opening_balance + sup.opening_balance_paid,
                paid_amount: sup.opening_balance_paid,
                payable_amount: sup.opening_balance,
                age_days: ageDays,
                aging_bucket: getAgingBucket(ageDays),
                notes: 'Unsettled supplier opening balance',
            });
        });

        const agingSummary = {
            total_payable: allPayables.reduce((s, r) => s + r.payable_amount, 0),
            bills_count: allPayables.length,
            suppliers_count: new Set(allPayables.map((r) => r.supplier_id)).size,
            bucket_0_30: allPayables.filter((r) => r.aging_bucket === '0_30').reduce((s, r) => s + r.payable_amount, 0),
            bucket_31_60: allPayables.filter((r) => r.aging_bucket === '31_60').reduce((s, r) => s + r.payable_amount, 0),
            bucket_61_90: allPayables.filter((r) => r.aging_bucket === '61_90').reduce((s, r) => s + r.payable_amount, 0),
            bucket_90_plus: allPayables.filter((r) => r.aging_bucket === '90_plus').reduce((s, r) => s + r.payable_amount, 0),
        };

        let filtered = allPayables;
        if (supplierFilter) {
            filtered = filtered.filter((r) => r.supplier_id === supplierFilter);
        }
        if (['0_30', '31_60', '61_90', '90_plus'].includes(agingFilter)) {
            filtered = filtered.filter((r) => r.aging_bucket === agingFilter);
        }
        if (search) {
            filtered = filtered.filter((r) =>
                (r.reference || '').toLowerCase().includes(search) ||
                (r.supplier_name || '').toLowerCase().includes(search) ||
                (r.supplier_short_name || '').toLowerCase().includes(search) ||
                (r.notes || '').toLowerCase().includes(search)
            );
        }

        filtered.sort((a, b) => b.age_days - a.age_days || b.payable_amount - a.payable_amount);

        const filteredTotals = {
            total_amount: filtered.reduce((s, r) => s + r.total_amount, 0),
            paid_amount: filtered.reduce((s, r) => s + r.paid_amount, 0),
            payable_amount: filtered.reduce((s, r) => s + r.payable_amount, 0),
        };

        return {
            teamSuppliers,
            payableReport: { rows: filtered, agingSummary, filteredTotals },
            filters: {
                search: query.search || '',
                supplier_id: supplierFilter ? String(supplierFilter) : '',
                aging: agingFilter,
            },
        };
    }

    function computeLedgerData(teamId, query = {}) {
        const teamSuppliers = buildSupplierListForReports(teamId);
        const requestedSupplierId = query.supplier_id ? Number(query.supplier_id) : null;
        const selectedSupplier =
            (requestedSupplierId ? teamSuppliers.find((s) => s.id === requestedSupplierId) : null) ||
            teamSuppliers[0] ||
            null;

        const fromDate = String(query.from_date || '').trim();
        const toDate = String(query.to_date || '').trim();

        let ledgerReport = {
            supplier: selectedSupplier,
            entries: [],
            broughtForwardBalance: 0,
            summary: {
                opening_balance: 0,
                period_billed: 0,
                period_paid: 0,
                closing_balance: 0,
                transactions_count: 0,
            },
        };

        if (selectedSupplier) {
            const teamAccounts = store.forTeam(store.financialAccounts, teamId);
            const accountMap = new Map(teamAccounts.map((a) => [a.id, a.name]));

            const pos = store
                .forTeam(store.purchaseOrders, teamId)
                .filter((po) => po.supplier_id === selectedSupplier.id && isPurchaseCommitted(po));
            const payments = store
                .forTeam(store.supplierPayments, teamId)
                .filter((p) => p.supplier_id === selectedSupplier.id);

            const originalOpening = selectedSupplier.opening_balance + selectedSupplier.opening_balance_paid;
            const rawTxns = [];

            pos.forEach((po) => {
                rawTxns.push({
                    id: `po-${po.id}`,
                    entry_type: 'purchase',
                    date: String(po.order_date || store.todayStr()).slice(0, 10),
                    reference: po.order_number,
                    description: `Purchase Bill${po.notes ? ` — ${po.notes}` : ''}`,
                    account_name: null,
                    debit: 0,
                    credit: Number(po.total_amount || 0),
                    sort_priority: 1,
                    sort_time: po.created_at || po.ordered_at || '',
                });
            });

            payments.forEach((pay) => {
                const refParts = [];
                if (pay.order_number) refParts.push(pay.order_number);
                if (pay.reference) refParts.push(`Ref: ${pay.reference}`);
                const descBase = pay.notes || 'Vendor Payment';
                rawTxns.push({
                    id: `pay-${pay.id}`,
                    entry_type: 'payment',
                    date: String(pay.payment_date || store.todayStr()).slice(0, 10),
                    reference: pay.voucher_number || `VPV-${pay.id}`,
                    description: refParts.length ? `${descBase} (${refParts.join(' · ')})` : descBase,
                    account_name: pay.financial_account_id ? accountMap.get(pay.financial_account_id) || 'Cash / Bank' : 'Cash / Bank',
                    debit: Number(pay.amount || 0),
                    credit: 0,
                    sort_priority: 2,
                    sort_time: pay.created_at || '',
                });
            });

            const totalRecordedPayments = payments.reduce((sum, p) => sum + Number(p.amount || 0), 0);
            const totalExpectedPaid =
                pos.reduce((sum, po) => sum + Number(po.paid_amount || 0), 0) +
                selectedSupplier.opening_balance_paid;
            const unrecordedPaidGap = Math.max(0, totalExpectedPaid - totalRecordedPayments);
            if (unrecordedPaidGap > 0) {
                rawTxns.push({
                    id: `pay-legacy-${selectedSupplier.id}`,
                    entry_type: 'payment',
                    date: pos.length ? String(pos[0].order_date || store.todayStr()).slice(0, 10) : store.todayStr(),
                    reference: 'PAY-ADJ',
                    description: 'Previously Recorded Vendor Payment',
                    account_name: 'Cash / Bank',
                    debit: unrecordedPaidGap,
                    credit: 0,
                    sort_priority: 2,
                    sort_time: '',
                });
            }

            rawTxns.sort((a, b) => {
                if (a.date !== b.date) return a.date.localeCompare(b.date);
                if (a.sort_priority !== b.sort_priority) return a.sort_priority - b.sort_priority;
                return String(a.sort_time).localeCompare(String(b.sort_time));
            });

            let broughtForward = originalOpening;
            const periodTxns = [];

            rawTxns.forEach((txn) => {
                if (fromDate && txn.date < fromDate) {
                    broughtForward += txn.credit - txn.debit;
                    return;
                }
                if (toDate && txn.date > toDate) {
                    return;
                }
                periodTxns.push(txn);
            });

            let runningBalance = broughtForward;
            const entries = [];

            if (broughtForward !== 0 || !fromDate) {
                entries.push({
                    id: 'opening-balance',
                    entry_type: 'opening',
                    date: fromDate || null,
                    reference: 'OPEN-BAL',
                    description: fromDate ? `Balance Brought Forward (before ${fromDate})` : 'Opening Balance',
                    account_name: null,
                    debit: 0,
                    credit: broughtForward > 0 ? broughtForward : 0,
                    running_balance: runningBalance,
                });
            }

            let periodBilled = 0;
            let periodPaid = 0;
            periodTxns.forEach((txn) => {
                periodBilled += txn.credit;
                periodPaid += txn.debit;
                runningBalance += txn.credit - txn.debit;
                entries.push({
                    ...txn,
                    running_balance: runningBalance,
                });
            });

            ledgerReport = {
                supplier: selectedSupplier,
                entries,
                broughtForwardBalance: broughtForward,
                summary: {
                    opening_balance: broughtForward,
                    period_billed: periodBilled,
                    period_paid: periodPaid,
                    closing_balance: runningBalance,
                    transactions_count: periodTxns.length,
                },
            };
        }

        return {
            teamSuppliers,
            ledgerReport,
            filters: {
                supplier_id: selectedSupplier ? String(selectedSupplier.id) : '',
                from_date: fromDate,
                to_date: toDate,
            },
        };
    }

    router.get('/vendors/reports', (req, res) => {
        return res.redirect('/vendors/reports/due-summary');
    });

    router.get('/vendors/reports/due-summary', (req, res) => {
        const teamId = getTeamId(req);
        if (!teamId) return res.redirect('/admin');
        const { teamSuppliers, dueSummary, filters } = computeDueSummaryData(teamId, req.query);
        return renderInertia(req, res, 'Vendors/Reports/Index', {
            activeReport: 'due-summary',
            suppliers: teamSuppliers,
            dueSummary,
            filters,
            generatedAt: store.todayStr(),
            printToken: createReportPrintToken(req.currentUser?.id, teamId),
        });
    });

    router.get('/vendors/reports/payable', (req, res) => {
        const teamId = getTeamId(req);
        if (!teamId) return res.redirect('/admin');
        const { teamSuppliers, payableReport, filters } = computePayableData(teamId, req.query);
        return renderInertia(req, res, 'Vendors/Reports/Index', {
            activeReport: 'payable',
            suppliers: teamSuppliers,
            payableReport,
            filters,
            generatedAt: store.todayStr(),
            printToken: createReportPrintToken(req.currentUser?.id, teamId),
        });
    });

    router.get('/vendors/reports/ledger', (req, res) => {
        const teamId = getTeamId(req);
        if (!teamId) return res.redirect('/admin');
        const { teamSuppliers, ledgerReport, filters } = computeLedgerData(teamId, req.query);
        return renderInertia(req, res, 'Vendors/Reports/Index', {
            activeReport: 'ledger',
            suppliers: teamSuppliers,
            ledgerReport,
            filters,
            generatedAt: store.todayStr(),
            printToken: createReportPrintToken(req.currentUser?.id, teamId),
        });
    });

    router.get('/vendors/reports/print', (req, res) => {
        let resolvedTeam = null;
        let resolvedUser = null;

        if (req.query.pt) {
            const verified = verifyReportPrintToken(req.query.pt, store);
            if (!verified) {
                return res
                    .status(401)
                    .setHeader('Content-Type', 'text/html; charset=utf-8')
                    .send('<html><body style="font-family:sans-serif;padding:32px;text-align:center;"><h3>Print session expired</h3><p>Please close this tab, refresh the report page, and click Print again.</p></body></html>');
            }
            resolvedUser = verified.user;
            resolvedTeam = verified.team;
        } else {
            const teamId = getTeamId(req);
            if (!teamId || !req.currentUser) return res.redirect('/login');
            resolvedUser = req.currentUser;
            resolvedTeam = req.currentTeam;
        }

        // Enforce purchases module subscription check on token-based print as well
        if (!resolvedUser.is_super_admin) {
            const activePlanId = resolvedTeam?.subscription?.plan_id || resolvedTeam?.subscription?.plan?.id;
            const activePlan = activePlanId
                ? store.plans.find((p) => p.id === activePlanId) || resolvedTeam?.subscription?.plan
                : resolvedTeam?.subscription?.plan || null;
            const planModules = getPlanModulesMap(activePlan);
            if (planModules.purchases === false) {
                return res.status(403).send('Purchases module is not included in your current plan.');
            }
        }

        const teamId = Number(resolvedTeam.id);
        const reportType = String(req.query.type || 'due-summary').trim();
        const brandName = resolvedTeam.name || store.siteSettings.brand_name || 'Workspace';
        const generatedDate = store.todayStr();
        const autoPrint = req.query.autoprint === '1';

        let reportTitle = 'Supplier Due Summary';
        let reportSubtitle = '';
        let kpiHtml = '';
        let tableHeadHtml = '';
        let tableBodyHtml = '';
        let tableFootHtml = '';

        if (reportType === 'payable') {
            reportTitle = 'Payable to Supplier';
            const { payableReport } = computePayableData(teamId, req.query);
            const ag = payableReport.agingSummary;
            reportSubtitle = `Accounts Payable Aging Breakdown · ${payableReport.rows.length} Open Bill(s)`;
            kpiHtml = `
                <div class="kpi-grid">
                    <div class="kpi"><div class="kpi-label">Total Payable</div><div class="kpi-val rose">${escapeHtml(fmtMoneyBdt(ag.total_payable))}</div></div>
                    <div class="kpi"><div class="kpi-label">0–30 Days</div><div class="kpi-val">${escapeHtml(fmtMoneyBdt(ag.bucket_0_30))}</div></div>
                    <div class="kpi"><div class="kpi-label">31–60 Days</div><div class="kpi-val">${escapeHtml(fmtMoneyBdt(ag.bucket_31_60))}</div></div>
                    <div class="kpi"><div class="kpi-label">61–90 / 90+ Days</div><div class="kpi-val">${escapeHtml(fmtMoneyBdt(ag.bucket_61_90 + ag.bucket_90_plus))}</div></div>
                </div>`;
            tableHeadHtml = `<tr>
                <th>Bill / Ref</th><th>Supplier</th><th>Short</th><th>Bill Date</th><th class="center">Age</th>
                <th class="right">Bill Total</th><th class="right">Paid</th><th class="right">Payable Due</th>
            </tr>`;
            tableBodyHtml = payableReport.rows.length
                ? payableReport.rows
                      .map(
                          (r) => `<tr>
                    <td class="mono bold">${escapeHtml(r.reference)}</td>
                    <td>${escapeHtml(r.supplier_name)}</td>
                    <td class="mono">${escapeHtml(r.supplier_short_name || '—')}</td>
                    <td>${escapeHtml(r.bill_date || '—')}</td>
                    <td class="center">${escapeHtml(r.age_days)}d</td>
                    <td class="right num">${escapeHtml(fmtMoneyBdt(r.total_amount))}</td>
                    <td class="right num green">${escapeHtml(fmtMoneyBdt(r.paid_amount))}</td>
                    <td class="right num rose bold">${escapeHtml(fmtMoneyBdt(r.payable_amount))}</td>
                </tr>`
                      )
                      .join('')
                : `<tr><td colspan="8" class="center muted">No outstanding payables found.</td></tr>`;
            tableFootHtml = `<tr>
                <td colspan="5" class="bold">Total Payable (${payableReport.rows.length} Bills)</td>
                <td class="right num bold">${escapeHtml(fmtMoneyBdt(payableReport.filteredTotals.total_amount))}</td>
                <td class="right num green bold">${escapeHtml(fmtMoneyBdt(payableReport.filteredTotals.paid_amount))}</td>
                <td class="right num rose bold">${escapeHtml(fmtMoneyBdt(payableReport.filteredTotals.payable_amount))}</td>
            </tr>`;
        } else if (reportType === 'ledger') {
            reportTitle = 'Supplier Ledger Statement';
            const { ledgerReport, filters } = computeLedgerData(teamId, req.query);
            const sup = ledgerReport.supplier;
            const sum = ledgerReport.summary;
            reportSubtitle = sup
                ? `${sup.short_name ? `[${sup.short_name}] ` : ''}${sup.name}${sup.phone ? ` · ${sup.phone}` : ''}${filters.from_date || filters.to_date ? ` · Period: ${filters.from_date || 'Start'} to ${filters.to_date || generatedDate}` : ''}`
                : 'No supplier selected';
            kpiHtml = `
                <div class="kpi-grid">
                    <div class="kpi"><div class="kpi-label">Opening / B/F</div><div class="kpi-val">${escapeHtml(fmtMoneyBdt(sum.opening_balance))}</div></div>
                    <div class="kpi"><div class="kpi-label">Purchased (Credit)</div><div class="kpi-val">${escapeHtml(fmtMoneyBdt(sum.period_billed))}</div></div>
                    <div class="kpi"><div class="kpi-label">Paid (Debit)</div><div class="kpi-val green">${escapeHtml(fmtMoneyBdt(sum.period_paid))}</div></div>
                    <div class="kpi"><div class="kpi-label">Closing Payable</div><div class="kpi-val ${sum.closing_balance > 0 ? 'rose' : 'green'}">${escapeHtml(fmtMoneyBdt(sum.closing_balance))}</div></div>
                </div>`;
            tableHeadHtml = `<tr>
                <th>Date</th><th>Voucher / Ref</th><th>Type</th><th>Particulars</th>
                <th class="right">Debit (Paid)</th><th class="right">Credit (Billed)</th><th class="right">Balance</th>
            </tr>`;
            tableBodyHtml = ledgerReport.entries.length
                ? ledgerReport.entries
                      .map(
                          (e) => `<tr>
                    <td>${escapeHtml(e.date || '—')}</td>
                    <td class="mono bold">${escapeHtml(e.reference)}</td>
                    <td>${escapeHtml(e.entry_type === 'opening' ? 'Opening' : e.entry_type === 'purchase' ? 'Purchase Bill' : 'Payment')}</td>
                    <td>${escapeHtml(e.description)}${e.account_name ? ` <span class="muted">(${escapeHtml(e.account_name)})</span>` : ''}</td>
                    <td class="right num green">${e.debit > 0 ? escapeHtml(fmtMoneyBdt(e.debit)) : '—'}</td>
                    <td class="right num">${e.credit > 0 ? escapeHtml(fmtMoneyBdt(e.credit)) : '—'}</td>
                    <td class="right num bold ${e.running_balance > 0 ? 'rose' : 'green'}">${escapeHtml(fmtMoneyBdt(e.running_balance))}</td>
                </tr>`
                      )
                      .join('')
                : `<tr><td colspan="7" class="center muted">No ledger transactions recorded.</td></tr>`;
            tableFootHtml = `<tr>
                <td colspan="4" class="bold">Period Totals &amp; Closing Payable Balance</td>
                <td class="right num green bold">${escapeHtml(fmtMoneyBdt(sum.period_paid))}</td>
                <td class="right num bold">${escapeHtml(fmtMoneyBdt(sum.period_billed))}</td>
                <td class="right num bold ${sum.closing_balance > 0 ? 'rose' : 'green'}">${escapeHtml(fmtMoneyBdt(sum.closing_balance))}</td>
            </tr>`;
        } else {
            reportTitle = 'Supplier Due Summary';
            const { dueSummary } = computeDueSummaryData(teamId, req.query);
            const sum = dueSummary.summary;
            reportSubtitle = `Consolidated Supplier Balances · ${dueSummary.rows.length} Supplier(s)`;
            kpiHtml = `
                <div class="kpi-grid">
                    <div class="kpi"><div class="kpi-label">Suppliers with Due</div><div class="kpi-val">${escapeHtml(sum.suppliers_with_due)} / ${escapeHtml(sum.total_suppliers)}</div></div>
                    <div class="kpi"><div class="kpi-label">Total Purchased</div><div class="kpi-val">${escapeHtml(fmtMoneyBdt(sum.total_purchased))}</div></div>
                    <div class="kpi"><div class="kpi-label">Total Paid</div><div class="kpi-val green">${escapeHtml(fmtMoneyBdt(sum.total_paid))}</div></div>
                    <div class="kpi"><div class="kpi-label">Total Net Due</div><div class="kpi-val rose">${escapeHtml(fmtMoneyBdt(sum.total_net_due))}</div></div>
                </div>`;
            tableHeadHtml = `<tr>
                <th>Supplier</th><th>Short</th><th class="center">POs</th>
                <th class="right">Opening</th><th class="right">Purchased</th><th class="right">Paid</th><th class="right">Net Due</th><th class="center">Status</th>
            </tr>`;
            tableBodyHtml = dueSummary.rows.length
                ? dueSummary.rows
                      .map(
                          (r) => `<tr>
                    <td class="bold">${escapeHtml(r.name)}${r.phone ? `<div class="muted">${escapeHtml(r.phone)}</div>` : ''}</td>
                    <td class="mono bold">${escapeHtml(r.short_name || '—')}</td>
                    <td class="center num">${escapeHtml(r.orders_count)}</td>
                    <td class="right num">${escapeHtml(fmtMoneyBdt(r.opening_balance))}</td>
                    <td class="right num">${escapeHtml(fmtMoneyBdt(r.total_purchased))}</td>
                    <td class="right num green">${escapeHtml(fmtMoneyBdt(r.total_paid))}</td>
                    <td class="right num bold ${r.net_due > 0 ? 'rose' : 'green'}">${escapeHtml(fmtMoneyBdt(r.net_due))}</td>
                    <td class="center">${escapeHtml(r.status === 'settled' ? 'Settled' : r.status === 'partial' ? 'Partial' : 'Due')}</td>
                </tr>`
                      )
                      .join('')
                : `<tr><td colspan="8" class="center muted">No supplier records found.</td></tr>`;
            tableFootHtml = `<tr>
                <td colspan="2" class="bold">Total (${dueSummary.rows.length} Suppliers)</td>
                <td class="center num bold">${escapeHtml(dueSummary.filteredTotals.orders_count)}</td>
                <td class="right num bold">${escapeHtml(fmtMoneyBdt(dueSummary.filteredTotals.opening_balance))}</td>
                <td class="right num bold">${escapeHtml(fmtMoneyBdt(dueSummary.filteredTotals.total_purchased))}</td>
                <td class="right num green bold">${escapeHtml(fmtMoneyBdt(dueSummary.filteredTotals.total_paid))}</td>
                <td class="right num rose bold">${escapeHtml(fmtMoneyBdt(dueSummary.filteredTotals.net_due))}</td>
                <td></td>
            </tr>`;
        }

        const reportBgUrl = resolvedTeam?.report_bg_url || null;
        const rptTopMm = Number(resolvedTeam?.report_margin_top ?? 42);
        const rptBottomMm = Number(resolvedTeam?.report_margin_bottom ?? 25);

        const html = `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="UTF-8" />
<meta name="viewport" content="width=device-width, initial-scale=1.0" />
<title>${escapeHtml(reportTitle)} — ${escapeHtml(brandName)}</title>
<style>
  @page { size: A4; margin: ${reportBgUrl ? '0' : '14mm'}; }
  * { box-sizing: border-box; }
  body { font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif; color: #0f172a; background: #f8fafc; margin: 0; padding: 24px; }
  .sheet {
    max-width: ${reportBgUrl ? '210mm' : '960px'};
    ${reportBgUrl ? `min-height: 297mm; background-image: url('${escapeHtml(reportBgUrl)}'); background-size: 100% 100%; background-repeat: no-repeat; padding: ${rptTopMm}mm 16mm ${rptBottomMm}mm 16mm;` : 'padding: 28px 32px;'}
    margin: 0 auto;
    background-color: #ffffff;
    border: 1px solid #e2e8f0;
    border-radius: 12px;
  }
  .toolbar { max-width: ${reportBgUrl ? '210mm' : '960px'}; margin: 0 auto 14px; display: flex; justify-content: flex-end; gap: 10px; }
  .btn { padding: 9px 16px; border-radius: 8px; border: 1px solid #cbd5e1; background: #ffffff; color: #0f172a; font-size: 13px; font-weight: 700; cursor: pointer; text-decoration: none; }
  .btn-primary { background: #0f172a; border-color: #0f172a; color: #ffffff; }
  .header { display: flex; justify-content: space-between; align-items: flex-start; border-bottom: 2px solid #0f172a; padding-bottom: 14px; margin-bottom: 18px; }
  .brand { font-size: 20px; font-weight: 800; color: #0f172a; }
  .title { font-size: 15px; font-weight: 700; color: #4338ca; margin-top: 2px; }
  .sub { font-size: 12px; color: #475569; margin-top: 4px; }
  .meta { text-align: right; font-size: 11px; color: #64748b; }
  .kpi-grid { display: grid; grid-template-columns: repeat(4, 1fr); gap: 10px; margin-bottom: 18px; }
  .kpi { border: 1px solid #e2e8f0; border-radius: 8px; padding: 10px 12px; background: rgba(248, 250, 252, 0.9); }
  .kpi-label { font-size: 10px; font-weight: 700; text-transform: uppercase; color: #64748b; letter-spacing: 0.04em; }
  .kpi-val { font-size: 15px; font-weight: 800; margin-top: 4px; font-variant-numeric: tabular-nums; }
  table { width: 100%; border-collapse: collapse; font-size: 12px; background: rgba(255, 255, 255, 0.92); }
  th { background: #f1f5f9; color: #334155; font-size: 10px; text-transform: uppercase; letter-spacing: 0.04em; font-weight: 700; padding: 9px 8px; border-bottom: 2px solid #cbd5e1; text-align: left; }
  td { padding: 8px; border-bottom: 1px solid #e2e8f0; vertical-align: top; }
  tfoot td { background: #f8fafc; border-top: 2px solid #94a3b8; border-bottom: none; padding: 10px 8px; }
  .right { text-align: right; }
  .center { text-align: center; }
  .num { font-variant-numeric: tabular-nums; white-space: nowrap; }
  .mono { font-family: ui-monospace, SFMono-Regular, Menlo, monospace; }
  .bold { font-weight: 700; }
  .green { color: #059669; }
  .rose { color: #e11d48; }
  .muted { color: #64748b; font-size: 11px; font-weight: 400; }
  .footer { margin-top: 20px; padding-top: 10px; border-top: 1px solid #e2e8f0; display: flex; justify-content: space-between; font-size: 10px; color: #94a3b8; }
  @media print {
    body { background: #ffffff; padding: 0; }
    .toolbar { display: none !important; }
    .sheet { border: none; border-radius: 0; max-width: 100%; ${reportBgUrl ? `padding: ${rptTopMm}mm 16mm ${rptBottomMm}mm 16mm;` : 'padding: 0;'} }
  }
</style>
</head>
<body>
  <div class="toolbar">
    <button class="btn btn-primary" onclick="window.print()">Print Report</button>
  </div>
  <div class="sheet">
    <div class="header">
      <div>
        <div class="brand">${escapeHtml(brandName)}</div>
        <div class="title">${escapeHtml(reportTitle)}</div>
        <div class="sub">${escapeHtml(reportSubtitle)}</div>
      </div>
      <div class="meta">
        <div><strong>Generated:</strong> ${escapeHtml(generatedDate)}</div>
        <div>Procurement &amp; Vendors Report</div>
      </div>
    </div>
    ${kpiHtml}
    <table>
      <thead>${tableHeadHtml}</thead>
      <tbody>${tableBodyHtml}</tbody>
      <tfoot>${tableFootHtml}</tfoot>
    </table>
    <div class="footer">
      <span>${escapeHtml(brandName)} — Procurement &amp; Vendors</span>
      <span>Printed on ${escapeHtml(generatedDate)}</span>
    </div>
  </div>
  ${autoPrint ? '<script>window.addEventListener("load", function () { setTimeout(function () { window.print(); }, 200); });</script>' : ''}
</body>
</html>`;

        res.setHeader('Content-Type', 'text/html; charset=utf-8');
        return res.send(html);
    });

    // CRM & Customer Pipeline
    router.get('/crm', (req, res) => {
        const teamId = getTeamId(req);
        if (!teamId) return res.redirect('/admin');
        const search = String(req.query.search || '').trim().toLowerCase();
        const stageFilter = String(req.query.stage || '').trim().toLowerCase();

        const teamCustomers = store.forTeam(store.customers, teamId);
        const teamSalesOrders = store.forTeam(store.salesOrders, teamId);

        const enriched = teamCustomers.map((c) => {
            const orders = teamSalesOrders.filter((so) => so.customer_id === c.id && so.status !== 'cancelled');
            const totalSpent = orders.reduce((s, o) => s + Number(o.total_amount || 0), 0);
            const totalDue = orders.reduce((s, o) => s + Number(o.due_amount || 0), 0) + Number(c.opening_balance || 0);
            const lastOrder = orders[orders.length - 1] || null;
            const loyalty = enrichCustomerLoyalty(c, teamId);
            return {
                ...loyalty,
                stage: c.stage || (c.is_default ? 'walk_in' : totalSpent > 50000 ? 'vip' : 'active'),
                segment: c.segment || (c.company_name ? 'B2B Corporate' : 'Retail'),
                notes: c.notes || '',
                orders_count: orders.length,
                total_spent: totalSpent,
                total_due: totalDue,
                last_order_date: lastOrder?.order_date || null,
            };
        });

        const filtered = enriched.filter((c) => {
            const matchesSearch =
                !search ||
                c.name.toLowerCase().includes(search) ||
                (c.company_name || '').toLowerCase().includes(search) ||
                (c.phone || '').toLowerCase().includes(search) ||
                (c.email || '').toLowerCase().includes(search);
            const matchesStage = !stageFilter || c.stage === stageFilter;
            return matchesSearch && matchesStage;
        });

        return renderInertia(req, res, 'CRM/Index', {
            page_title: 'CRM & Customers',
            customers: store.paginate(filtered, req.query.page, 15, '/crm', req.query),
            metrics: {
                total_customers: enriched.length,
                vip_accounts: enriched.filter((c) => c.stage === 'vip').length,
                leads_prospects: enriched.filter((c) => c.stage === 'lead').length,
                total_lifetime_value: enriched.reduce((s, c) => s + c.total_spent, 0),
                total_receivables: enriched.reduce((s, c) => s + c.total_due, 0),
                total_loyalty_points: enriched.reduce((s, c) => s + Number(c.loyalty_points || 0), 0),
                redeemable_customers: enriched.filter((c) => c.can_redeem_points).length,
            },
            loyaltyConfig: getTeamLoyaltyConfig(teamId),
            canManageLoyalty: ['super_admin', 'owner', 'admin'].includes(getUserTeamRoleKey(req.currentUser, req.currentTeam)),
            filters: {
                search: req.query.search || '',
                stage: req.query.stage || '',
            },
        });
    });

    router.post('/crm', (req, res) => {
        const teamId = getTeamId(req);
        if (!teamId) return inertiaRedirect(req, res, '/admin', { error: 'No active workspace.' });

        const name = String(req.body.name || '').trim();
        if (!name) {
            if (req.session) req.session.errors = { name: 'Contact name is required.' };
            return inertiaRedirect(req, res, '/crm', { error: 'Contact name is required.' });
        }

        const phoneCheck = validateElevenDigitPhone(req.body.phone, { required: true });
        if (!phoneCheck.valid) {
            if (req.session) req.session.errors = { phone: phoneCheck.error };
            return inertiaRedirect(req, res, '/crm', { error: phoneCheck.error });
        }

        store.customers.push({
            id: store.genId(),
            team_id: teamId,
            name,
            email: String(req.body.email || '').trim(),
            phone: phoneCheck.digits,
            address: String(req.body.address || '').trim(),
            company_name: String(req.body.company_name || '').trim(),
            opening_balance: Number(req.body.opening_balance || 0),
            stage: String(req.body.stage || 'lead'),
            segment: String(req.body.segment || 'B2B Corporate'),
            notes: String(req.body.notes || ''),
            loyalty_points: 0,
            loyalty_points_earned: 0,
            loyalty_points_redeemed: 0,
            loyalty_history: [],
            is_default: false,
        });
        store.persist();
        return inertiaRedirect(req, res, '/crm', { success: 'CRM contact added successfully.' });
    });

    router.put('/crm/:customer', (req, res) => {
        const teamId = getTeamId(req);
        const c = store.getCustomer(req.params.customer, teamId);
        if (!c) return inertiaRedirect(req, res, '/crm', { error: 'Customer not found.' });

        if (req.body.phone !== undefined) {
            const phoneCheck = validateElevenDigitPhone(req.body.phone, { required: !c.is_default });
            if (!phoneCheck.valid) {
                if (req.session) req.session.errors = { phone: phoneCheck.error };
                return inertiaRedirect(req, res, '/crm', { error: phoneCheck.error });
            }
            c.phone = phoneCheck.digits;
        }
        if (req.body.name !== undefined) c.name = String(req.body.name).trim() || c.name;
        if (req.body.email !== undefined) c.email = String(req.body.email).trim();
        if (req.body.address !== undefined) c.address = String(req.body.address).trim();
        if (req.body.company_name !== undefined) c.company_name = String(req.body.company_name).trim();
        if (req.body.stage !== undefined) c.stage = String(req.body.stage);
        if (req.body.segment !== undefined) c.segment = String(req.body.segment);
        if (req.body.notes !== undefined) c.notes = String(req.body.notes);
        store.persist();
        return inertiaRedirect(req, res, '/crm', { success: 'Customer record updated.' });
    });

    router.post('/crm/:customer/note', (req, res) => {
        const teamId = getTeamId(req);
        const c = store.getCustomer(req.params.customer, teamId);
        if (c) {
            c.notes = String(req.body.notes || '');
            if (req.body.stage) c.stage = String(req.body.stage);
            store.persist();
        }
        return inertiaRedirect(req, res, '/crm', { success: 'CRM interaction note saved.' });
    });

    router.post('/crm/:customer/redeem', (req, res) => {
        const teamId = getTeamId(req);
        if (!teamId) return inertiaRedirect(req, res, '/admin', { error: 'No active workspace.' });
        const c = store.getCustomer(req.params.customer, teamId);
        if (!c) return inertiaRedirect(req, res, '/crm', { error: 'Customer not found.' });

        const points = Math.floor(Number(req.body.points || 0));
        const mode = String(req.body.redeem_mode || 'due_adjustment');
        const note = String(req.body.note || '').trim();

        const result = redeemCustomerLoyaltyPoints(c, teamId, points, {
            note: note || (mode === 'due_adjustment' ? 'Redeemed against customer due' : 'Redeemed as discount voucher'),
        });
        if (!result.ok) {
            if (req.session) req.session.errors = { points: result.error };
            return inertiaRedirect(req, res, '/crm', { error: result.error });
        }

        // If adjusting against customer due, reduce unpaid sales orders & opening balance
        if (mode === 'due_adjustment') {
            let remainingCredit = result.discountValue;
            store
                .forTeam(store.salesOrders, teamId)
                .filter((so) => Number(so.customer_id) === Number(c.id) && Number(so.due_amount || 0) > 0)
                .forEach((so) => {
                    if (remainingCredit <= 0) return;
                    const applyAmt = Math.min(Number(so.due_amount || 0), remainingCredit);
                    so.paid_amount = Number(so.paid_amount || 0) + applyAmt;
                    so.due_amount = Math.max(0, Number(so.due_amount || 0) - applyAmt);
                    so.payment_status = so.due_amount <= 0 ? 'paid' : 'partial';
                    remainingCredit -= applyAmt;
                });
            if (remainingCredit > 0 && Number(c.opening_balance || 0) > 0) {
                c.opening_balance = Math.max(0, Number(c.opening_balance || 0) - remainingCredit);
            }
        }

        store.persist();
        return inertiaRedirect(req, res, '/crm', {
            success: `Redeemed ${result.points} points (৳${result.discountValue.toLocaleString()}) for ${c.name}. Remaining balance: ${result.remainingPoints} pts.`,
        });
    });

    router.post('/crm/loyalty-settings', (req, res) => {
        const teamId = getTeamId(req);
        const team = req.currentTeam;
        if (!teamId || !team) return inertiaRedirect(req, res, '/admin', { error: 'No active workspace.' });

        const roleKey = getUserTeamRoleKey(req.currentUser, team);
        if (!['super_admin', 'owner', 'admin'].includes(roleKey)) {
            return inertiaRedirect(req, res, '/crm', {
                error: 'Only Workspace Owners and Administrators can update Loyalty Points Rules.',
            });
        }

        const enabled = req.body.enabled === undefined ? true : Boolean(req.body.enabled && req.body.enabled !== 'false' && req.body.enabled !== '0');
        const takaPerPoint = Number(req.body.taka_per_point);
        const minRedeemPoints = Math.floor(Number(req.body.min_redeem_points));
        const takaPerRedeemPoint = Number(req.body.taka_per_redeem_point ?? 1);

        const errors = {};
        if (!Number.isFinite(takaPerPoint) || takaPerPoint < 1 || takaPerPoint > 1000000) {
            errors.taka_per_point = 'Purchase amount per 1 point must be between 1 and 1,000,000.';
        }
        if (!Number.isFinite(minRedeemPoints) || minRedeemPoints < 1 || minRedeemPoints > 1000000) {
            errors.min_redeem_points = 'Minimum points to redeem must be at least 1.';
        }
        if (!Number.isFinite(takaPerRedeemPoint) || takaPerRedeemPoint <= 0 || takaPerRedeemPoint > 10000) {
            errors.taka_per_redeem_point = 'Value per 1 redeemed point must be greater than 0.';
        }

        if (Object.keys(errors).length > 0) {
            if (req.session) req.session.errors = errors;
            return inertiaRedirect(req, res, '/crm', { error: Object.values(errors)[0] });
        }

        team.loyalty_config = {
            enabled,
            taka_per_point: Number(takaPerPoint.toFixed(2)),
            min_redeem_points: minRedeemPoints,
            taka_per_redeem_point: Number(takaPerRedeemPoint.toFixed(2)),
        };
        store.persist();

        return inertiaRedirect(req, res, '/crm', {
            success: enabled
                ? `Loyalty rule updated: ৳${team.loyalty_config.taka_per_point} purchase = 1 pt • Redeem from ${team.loyalty_config.min_redeem_points} pts (1 pt = ৳${team.loyalty_config.taka_per_redeem_point}).`
                : 'Loyalty points program has been paused for this workspace.',
        });
    });

    // Customer Dues
    router.get('/dues', (req, res) => {
        const teamId = getTeamId(req);
        if (!teamId) return res.redirect('/admin');
        const teamCustomers = store.forTeam(store.customers, teamId);
        const teamSalesOrders = store.forTeam(store.salesOrders, teamId);

        const list = teamCustomers.map((c) => {
            const orders = teamSalesOrders.filter((so) => so.customer_id === c.id);
            const billed = orders.reduce((s, o) => s + Number(o.total_amount || 0), 0) + Number(c.opening_balance || 0);
            const paid = orders.reduce((s, o) => s + Number(o.paid_amount || 0), 0);
            const due = orders.reduce((s, o) => s + Number(o.due_amount || 0), 0) + Number(c.opening_balance || 0);
            return { ...c, total_billed: billed, total_paid: paid, total_due: due, outstanding_due: due, unpaid_orders: orders.filter((o) => o.due_amount > 0) };
        });
        return renderInertia(req, res, 'Dues/Index', {
            customers: store.paginate(list, req.query.page, 15, '/dues', req.query),
            metrics: {
                total_billed: list.reduce((s, c) => s + c.total_billed, 0),
                total_collections: list.reduce((s, c) => s + c.total_paid, 0),
                total_receivables: list.reduce((s, c) => s + c.outstanding_due, 0),
                customers_with_due: list.filter((c) => c.outstanding_due > 0).length,
            },
            financialAccounts: store.forTeam(store.financialAccounts, teamId),
            filters: { search: req.query.search || '' },
        });
    });

    router.post('/dues/pay', (req, res) => {
        const teamId = getTeamId(req);
        const amt = Number(req.body.amount || 0);
        const custId = Number(req.body.customer_id);
        const cust = store.getCustomer(custId, teamId);
        if (!cust) return inertiaRedirect(req, res, '/dues', { error: 'Customer not found.' });

        let remaining = amt;
        store
            .forTeam(store.salesOrders, teamId)
            .filter((so) => so.customer_id === custId && so.due_amount > 0)
            .forEach((so) => {
                if (remaining <= 0) return;
                const pay = Math.min(so.due_amount, remaining);
                so.paid_amount += pay;
                so.due_amount -= pay;
                so.payment_status = so.due_amount <= 0 ? 'paid' : 'partial';
                remaining -= pay;
            });
        if (remaining > 0) cust.opening_balance = Math.max(0, Number(cust.opening_balance || 0) - remaining);
        return inertiaRedirect(req, res, '/dues', { success: 'Customer collection recorded.' });
    });

    router.post('/dues/customer', (req, res) => {
        const teamId = getTeamId(req);
        if (!teamId) return inertiaRedirect(req, res, '/admin', { error: 'No active workspace.' });
        const phoneCheck = validateElevenDigitPhone(req.body.phone, { required: false });
        if (!phoneCheck.valid) {
            if (req.session) req.session.errors = { phone: phoneCheck.error };
            return inertiaRedirect(req, res, '/dues', { error: phoneCheck.error });
        }
        store.customers.push({
            id: store.genId(),
            team_id: teamId,
            name: String(req.body.name || 'New Customer').trim(),
            email: String(req.body.email || '').trim(),
            phone: phoneCheck.digits,
            address: String(req.body.address || '').trim(),
            company_name: String(req.body.company_name || '').trim(),
            opening_balance: Number(req.body.opening_balance || 0),
            loyalty_points: 0,
            loyalty_points_earned: 0,
            loyalty_points_redeemed: 0,
            loyalty_history: [],
            is_default: false,
        });
        store.persist();
        return inertiaRedirect(req, res, '/dues', { success: 'Customer created.' });
    });

    router.put('/dues/customer/:customer', (req, res) => {
        const teamId = getTeamId(req);
        const c = store.getCustomer(req.params.customer, teamId);
        if (c) {
            if (req.body.phone !== undefined) {
                const phoneCheck = validateElevenDigitPhone(req.body.phone, { required: false });
                if (!phoneCheck.valid) {
                    if (req.session) req.session.errors = { phone: phoneCheck.error };
                    return inertiaRedirect(req, res, '/dues', { error: phoneCheck.error });
                }
                c.phone = phoneCheck.digits;
            }
            const { id: _id, team_id: _tid, phone: _phone, loyalty_points: _lp, loyalty_history: _lh, ...safeFields } = req.body || {};
            Object.assign(c, safeFields);
            store.persist();
        }
        return inertiaRedirect(req, res, '/dues', { success: 'Customer updated.' });
    });

    // Quotations
    router.get('/quotations', (req, res) => {
        const teamId = getTeamId(req);
        if (!teamId) return res.redirect('/admin');
        const list = store.forTeam(store.quotations, teamId).map((q) => ({
            ...q,
            customer: store.getCustomer(q.customer_id, teamId),
            warehouse: store.getWarehouse(q.warehouse_id, teamId),
        }));
        return renderInertia(req, res, 'Quotations/Index', {
            quotations: store.paginate(list, req.query.page, 15, '/quotations', req.query),
            customers: store.forTeam(store.customers, teamId),
            metrics: {
                total: list.length,
                total_value: list.reduce((s, q) => s + Number(q.total_amount || 0), 0),
            },
            filters: { search: req.query.search || '' },
        });
    });

    router.get('/quotations/create', (req, res) => {
        const teamId = getTeamId(req);
        if (!teamId) return res.redirect('/admin');
        const teamQuotations = store.forTeam(store.quotations, teamId);
        return renderInertia(req, res, 'Quotations/Create', {
            page_title: 'Create Quotation',
            quotationNumber: `QT-${new Date().getFullYear()}-${String(teamQuotations.length + 1).padStart(3, '0')}`,
            customers: store.forTeam(store.customers, teamId),
            products: store.forTeam(store.products, teamId).map(store.hydrateProduct),
            warehouses: store.forTeam(store.warehouses, teamId),
            todayDate: store.todayStr(),
            defaultValidUntil: store.todayStr(),
        });
    });

    router.post('/quotations', (req, res) => {
        const teamId = getTeamId(req);
        if (!teamId) return inertiaRedirect(req, res, '/admin', { error: 'No active workspace.' });

        const items = Array.isArray(req.body.items) ? req.body.items : [];
        const teamQuotations = store.forTeam(store.quotations, teamId);
        const cust = req.body.customer_id ? store.getCustomer(req.body.customer_id, teamId) : store.forTeam(store.customers, teamId)[0] || null;
        const wh = req.body.warehouse_id ? store.getWarehouse(req.body.warehouse_id, teamId) : store.forTeam(store.warehouses, teamId)[0] || null;

        let subtotal = 0;
        const qItems = items.map((it) => {
            const p = store.getProduct(it.product_id, teamId);
            const qty = Number(it.quantity || 1);
            const price = Number(it.unit_price ?? p?.selling_price ?? 0);
            const total = qty * price;
            subtotal += total;
            return { id: store.genId(), product_id: p ? p.id : Number(it.product_id), quantity: qty, unit_price: price, total_price: total };
        });
        store.quotations.push({
            id: store.genId(),
            team_id: teamId,
            quotation_number: req.body.quotation_number || `QT-${new Date().getFullYear()}-${String(teamQuotations.length + 1).padStart(3, '0')}`,
            customer_id: cust?.id || null,
            warehouse_id: wh?.id || null,
            quotation_date: req.body.quotation_date || store.todayStr(),
            valid_until: req.body.valid_until || store.todayStr(),
            status: 'sent',
            subtotal,
            tax_amount: Number(req.body.tax_amount || 0),
            discount_amount: Number(req.body.discount_amount || 0),
            total_amount: Math.max(0, subtotal - Number(req.body.discount_amount || 0) + Number(req.body.tax_amount || 0)),
            notes: req.body.notes || '',
            items: qItems,
        });
        return inertiaRedirect(req, res, '/quotations', { success: 'Quotation created.' });
    });

    router.get('/quotations/:quotation/edit', (req, res) => {
        const teamId = getTeamId(req);
        const q = store.quotations.find((x) => x.id === Number(req.params.quotation) && Number(x.team_id) === teamId);
        if (!q) return res.redirect('/quotations');
        return renderInertia(req, res, 'Quotations/Edit', {
            page_title: `Edit ${q.quotation_number}`,
            quotation: q,
            customers: store.forTeam(store.customers, teamId),
            products: store.forTeam(store.products, teamId).map(store.hydrateProduct),
            warehouses: store.forTeam(store.warehouses, teamId),
        });
    });

    router.put('/quotations/:quotation', (req, res) => {
        const teamId = getTeamId(req);
        const q = store.quotations.find((x) => x.id === Number(req.params.quotation) && Number(x.team_id) === teamId);
        if (q && req.body.notes !== undefined) q.notes = req.body.notes;
        return inertiaRedirect(req, res, '/quotations', { success: 'Quotation updated.' });
    });

    router.post('/quotations/:quotation/convert', (req, res) => {
        const teamId = getTeamId(req);
        const q = store.quotations.find((x) => x.id === Number(req.params.quotation) && Number(x.team_id) === teamId);
        if (q) {
            const teamSalesOrders = store.forTeam(store.salesOrders, teamId);
            q.status = 'converted';
            store.salesOrders.push({
                id: store.genId(),
                team_id: teamId,
                order_number: `SO-${new Date().getFullYear()}-${String(teamSalesOrders.length + 1).padStart(3, '0')}`,
                customer_id: q.customer_id,
                warehouse_id: q.warehouse_id,
                order_date: store.todayStr(),
                status: 'confirmed',
                payment_status: 'unpaid',
                subtotal: q.subtotal,
                tax_amount: q.tax_amount,
                discount_amount: q.discount_amount,
                total_amount: q.total_amount,
                paid_amount: 0,
                due_amount: q.total_amount,
                notes: `Converted from ${q.quotation_number}`,
                source: 'sales',
                items: q.items,
                created_at: store.nowIso(),
            });
        }
        return inertiaRedirect(req, res, '/sales', { success: 'Quotation converted to Sales Order.' });
    });

    router.delete('/quotations/:quotation', (req, res) => {
        const teamId = getTeamId(req);
        const idx = store.quotations.findIndex((x) => x.id === Number(req.params.quotation) && Number(x.team_id) === teamId);
        if (idx >= 0) store.quotations.splice(idx, 1);
        return inertiaRedirect(req, res, '/quotations', { success: 'Quotation deleted.' });
    });

    router.get('/quotations/:quotation/pdf', (req, res) => {
        const teamId = getTeamId(req);
        const q = store.quotations.find((x) => x.id === Number(req.params.quotation) && Number(x.team_id) === teamId);
        if (!q) return res.status(404).send('Not found');
        const customer = q.customer_id ? store.getCustomer(q.customer_id, teamId) : null;
        const company = buildCompanyVoucherMeta(req.currentTeam, store);
        const sym = company.currency_symbol;
        const rows = (q.items || []).map((it) => {
            const prod = store.getProduct(it.product_id, teamId);
            return {
                name: prod?.name || 'Item',
                size_style: prod?.size_style || '',
                barcode: prod?.barcode || '',
                sku: prod?.sku || '',
                qty: Number(it.quantity || 0),
                unit: prod?.unit || 'PCS',
                price: Number(it.unit_price || 0),
                total: Number(it.total_price || Number(it.quantity || 0) * Number(it.unit_price || 0)),
            };
        });
        const subtotalAmt = Number(q.subtotal ?? rows.reduce((s, r) => s + r.total, 0));
        const discountAmt = Number(q.discount_amount || 0);
        const taxAmt = Number(q.tax_amount || 0);
        const totalAmt = Number(q.total_amount || 0);

        return res.send(
            renderModernVoucherHtml({
                documentType: 'Price Quotation',
                documentNo: q.quotation_number || `QT-${q.id}`,
                status: q.status || 'QUOTED',
                issueDate: q.quotation_date || '',
                dueDate: q.valid_until || '',
                company,
                partyTitle: 'Quotation For',
                party: {
                    name: customer?.name || q.customer_name || 'Prospective Client',
                    phone: customer?.phone || '',
                    email: customer?.email || '',
                    address: customer?.address || '',
                },
                metaTitle: 'Proposal Summary',
                metaRows: [
                    { label: 'Quotation Ref', value: q.quotation_number || `QT-${q.id}`, mono: true },
                    { label: 'Total Items', value: String(rows.length) },
                ],
                paymentTitle: 'Validity & Terms',
                paymentRows: [
                    { label: 'Quotation Date', value: q.quotation_date || '—', mono: true },
                    { label: 'Valid Until', value: q.valid_until || '—', mono: true },
                ],
                priceColumnLabel: 'Unit Price',
                showSkuColumn: true,
                rows,
                summaryLines: [
                    { label: 'Gross Subtotal', amount: subtotalAmt },
                    ...(discountAmt > 0 ? [{ label: 'Discount (-)', value: `-${fmtMoney(discountAmt, sym)}`, type: 'discount' }] : []),
                    ...(taxAmt > 0 ? [{ label: 'VAT / Tax (+)', amount: taxAmt }] : []),
                    { label: 'Estimated Grand Total', amount: totalAmt, type: 'subtotal' },
                ],
                wordsAmount: totalAmt,
                wordsLabel: 'Quoted Amount in Words',
                notes: q.notes || 'This quotation is valid until the specified validity date and subject to stock availability.',
                signatures: ['Prepared By', 'Sales Approval', 'Client Acceptance'],
                autoPrint: req.query.print === '1',
            })
        );
    });

    // Delivery Challans
    router.get('/challans', (req, res) => {
        const teamId = getTeamId(req);
        if (!teamId) return res.redirect('/admin');
        const list = store.forTeam(store.challans, teamId).map((ch) => ({
            ...ch,
            customer: store.getCustomer(ch.customer_id, teamId),
            warehouse: store.getWarehouse(ch.warehouse_id, teamId),
            items: (ch.items || []).map((it) => {
                const prod = store.getProduct(it.product_id, teamId);
                return {
                    ...it,
                    product: prod || it.product || null,
                    size_style: it.size_style || prod?.size_style || '',
                };
            }),
        }));
        return renderInertia(req, res, 'Challans/Index', {
            challans: store.paginate(list, req.query.page, 15, '/challans', req.query),
            customers: store.forTeam(store.customers, teamId),
            metrics: { total: list.length, delivered: list.filter((c) => c.status === 'delivered').length },
            filters: { search: req.query.search || '' },
        });
    });

    router.get('/challans/create', (req, res) => {
        const teamId = getTeamId(req);
        if (!teamId) return res.redirect('/admin');
        const teamChallans = store.forTeam(store.challans, teamId);
        return renderInertia(req, res, 'Challans/Create', {
            orders: store.forTeam(store.salesOrders, teamId).map(store.hydrateSalesOrder),
            selectedOrderId: req.query.order_id ? Number(req.query.order_id) : null,
            challanNumber: `DC-${new Date().getFullYear()}-${String(teamChallans.length + 1).padStart(3, '0')}`,
            todayDate: store.todayStr(),
        });
    });

    router.post('/challans', (req, res) => {
        const teamId = getTeamId(req);
        if (!teamId) return inertiaRedirect(req, res, '/admin', { error: 'No active workspace.' });
        const teamSalesOrders = store.forTeam(store.salesOrders, teamId);
        const teamChallans = store.forTeam(store.challans, teamId);
        const so = teamSalesOrders.find((o) => o.id === Number(req.body.sales_order_id)) || teamSalesOrders[0] || null;

        store.challans.push({
            id: store.genId(),
            team_id: teamId,
            challan_number: req.body.challan_number || `DC-${new Date().getFullYear()}-${String(teamChallans.length + 1).padStart(3, '0')}`,
            sales_order_id: so?.id || null,
            customer_id: so?.customer_id || null,
            warehouse_id: so?.warehouse_id || null,
            challan_date: req.body.challan_date || store.todayStr(),
            delivery_address: req.body.delivery_address || '',
            vehicle_no: req.body.vehicle_no || '',
            driver_name: req.body.driver_name || '',
            driver_phone: req.body.driver_phone || '',
            status: 'in_transit',
            notes: req.body.notes || '',
            items: (so?.items || []).map((it) => {
                const prod = store.getProduct(it.product_id, teamId);
                return {
                    id: it.id,
                    product_id: it.product_id,
                    product_name: prod?.name || 'Item',
                    size_style: prod?.size_style || '',
                    quantity: it.quantity,
                };
            }),
        });
        return inertiaRedirect(req, res, '/challans', { success: 'Delivery challan created.' });
    });

    router.get('/challans/:challan/edit', (req, res) => {
        const teamId = getTeamId(req);
        const ch = store.challans.find((x) => x.id === Number(req.params.challan) && Number(x.team_id) === teamId);
        if (!ch) return res.redirect('/challans');
        const hydratedChallan = {
            ...ch,
            items: (ch.items || []).map((it) => ({
                ...it,
                size_style: it.size_style || store.getProduct(it.product_id, teamId)?.size_style || '',
            })),
        };
        return renderInertia(req, res, 'Challans/Edit', {
            challan: hydratedChallan,
            orders: store.forTeam(store.salesOrders, teamId).map(store.hydrateSalesOrder),
        });
    });

    router.put('/challans/:challan', (req, res) => {
        const teamId = getTeamId(req);
        const ch = store.challans.find((x) => x.id === Number(req.params.challan) && Number(x.team_id) === teamId);
        if (ch) {
            const { id: _id, team_id: _tid, ...safeFields } = req.body || {};
            Object.assign(ch, safeFields);
        }
        return inertiaRedirect(req, res, '/challans', { success: 'Challan updated.' });
    });

    router.post('/challans/:challan/deliver', (req, res) => {
        const teamId = getTeamId(req);
        const ch = store.challans.find((x) => x.id === Number(req.params.challan) && Number(x.team_id) === teamId);
        if (ch) ch.status = 'delivered';
        return inertiaRedirect(req, res, '/challans', { success: 'Challan marked delivered.' });
    });

    router.delete('/challans/:challan', (req, res) => {
        const teamId = getTeamId(req);
        const idx = store.challans.findIndex((x) => x.id === Number(req.params.challan) && Number(x.team_id) === teamId);
        if (idx >= 0) store.challans.splice(idx, 1);
        return inertiaRedirect(req, res, '/challans', { success: 'Challan deleted.' });
    });

    router.get('/challans/:challan/pdf', (req, res) => {
        const teamId = getTeamId(req);
        const ch = store.challans.find((x) => x.id === Number(req.params.challan) && Number(x.team_id) === teamId);
        if (!ch) return res.status(404).send('Not found');
        const customer = ch.customer_id ? store.getCustomer(ch.customer_id, teamId) : null;
        const warehouse = ch.warehouse_id ? store.getWarehouse(ch.warehouse_id, teamId) : null;
        const company = buildCompanyVoucherMeta(req.currentTeam, store);
        const rows = (ch.items || []).map((it) => {
            const prod = store.getProduct(it.product_id, teamId);
            return {
                name: it.product_name || prod?.name || 'Item',
                size_style: it.size_style || prod?.size_style || '',
                barcode: prod?.barcode || '',
                sku: prod?.sku || '',
                qty: Number(it.quantity || 0),
                unit: prod?.unit || 'PCS',
                price: 0,
                total: 0,
                note: it.packaging_description || '',
            };
        });
        const totalUnits = rows.reduce((s, r) => s + r.qty, 0);

        return res.send(
            renderModernVoucherHtml({
                documentType: 'Delivery Challan',
                documentNo: ch.challan_number || `DC-${ch.id}`,
                status: ch.status || 'IN_TRANSIT',
                issueDate: ch.challan_date || '',
                company,
                partyTitle: 'Deliver To (Consignee)',
                party: {
                    name: customer?.name || 'Customer',
                    phone: customer?.phone || '',
                    address: ch.delivery_address || customer?.address || '',
                },
                metaTitle: 'Transport & Dispatch',
                metaRows: [
                    { label: 'Origin Hub', value: warehouse?.name || 'Main Warehouse' },
                    { label: 'Vehicle No.', value: ch.vehicle_no || '—', mono: true },
                    { label: 'Driver', value: ch.driver_name || '—' },
                    ...(ch.driver_phone ? [{ label: 'Driver Phone', value: ch.driver_phone, mono: true }] : []),
                ],
                paymentTitle: 'Challan Details',
                paymentRows: [
                    { label: 'Dispatch Date', value: ch.challan_date || '—', mono: true },
                    { label: 'Delivery Status', value: String(ch.status || 'IN_TRANSIT').replace('_', ' ').toUpperCase() },
                ],
                showSkuColumn: true,
                hidePrices: true,
                rows,
                summaryLines: [
                    { label: 'Total Line Items', value: String(rows.length) },
                    { label: 'Total Units Dispatched', value: String(totalUnits), type: 'subtotal' },
                ],
                notes: ch.notes || 'Please verify physical item quantities upon delivery and sign below.',
                signatures: ['Dispatched By (Store)', 'Carrier / Driver Signature', 'Received in Good Condition'],
                autoPrint: req.query.print === '1',
            })
        );
    });

    // Returns
    router.get('/returns', (req, res) => {
        const teamId = getTeamId(req);
        if (!teamId) return res.redirect('/admin');
        const teamSalesOrders = store.forTeam(store.salesOrders, teamId);
        const list = store.forTeam(store.productReturns, teamId).map((r) => ({
            ...r,
            customer: store.getCustomer(r.customer_id, teamId),
            warehouse: store.getWarehouse(r.warehouse_id, teamId),
            sales_order: teamSalesOrders.find((o) => o.id === r.sales_order_id) || null,
        }));
        return renderInertia(req, res, 'Returns/Index', {
            returns: store.paginate(list, req.query.page, 15, '/returns', req.query),
            warehouses: store.forTeam(store.warehouses, teamId),
            eligibleOrders: teamSalesOrders.map(store.hydrateSalesOrder),
            metrics: {
                total_returns: list.length,
                pending_returns: list.filter((r) => r.status === 'pending').length,
                total_refunded: list.filter((r) => r.status === 'completed').reduce((s, r) => s + Number(r.refund_amount || 0), 0),
            },
            filters: { search: req.query.search || '' },
        });
    });

    router.post('/returns', (req, res) => {
        const teamId = getTeamId(req);
        if (!teamId) return inertiaRedirect(req, res, '/admin', { error: 'No active workspace.' });
        const teamReturns = store.forTeam(store.productReturns, teamId);
        const so = req.body.sales_order_id ? store.forTeam(store.salesOrders, teamId).find((o) => o.id === Number(req.body.sales_order_id)) : null;
        const cust = req.body.customer_id ? store.getCustomer(req.body.customer_id, teamId) : null;
        const wh = req.body.warehouse_id ? store.getWarehouse(req.body.warehouse_id, teamId) : null;

        store.productReturns.push({
            id: store.genId(),
            team_id: teamId,
            return_number: `RMA-${new Date().getFullYear()}-${String(teamReturns.length + 1).padStart(3, '0')}`,
            sales_order_id: so?.id || null,
            customer_id: cust?.id || so?.customer_id || null,
            warehouse_id: wh?.id || so?.warehouse_id || null,
            return_date: store.todayStr(),
            status: 'pending',
            refund_amount: Number(req.body.refund_amount || 0),
            reason: req.body.reason || 'Customer Return',
            items: [],
        });
        return inertiaRedirect(req, res, '/returns', { success: 'Return request created.' });
    });

    router.post('/returns/:return/approve', (req, res) => {
        const teamId = getTeamId(req);
        const r = store.productReturns.find((x) => x.id === Number(req.params.return) && Number(x.team_id) === teamId);
        if (r) r.status = 'approved';
        return inertiaRedirect(req, res, '/returns', { success: 'Return approved.' });
    });

    router.post('/returns/:return/reject', (req, res) => {
        const teamId = getTeamId(req);
        const r = store.productReturns.find((x) => x.id === Number(req.params.return) && Number(x.team_id) === teamId);
        if (r) r.status = 'rejected';
        return inertiaRedirect(req, res, '/returns', { success: 'Return rejected.' });
    });

    router.post('/returns/:return/complete', (req, res) => {
        const teamId = getTeamId(req);
        const r = store.productReturns.find((x) => x.id === Number(req.params.return) && Number(x.team_id) === teamId);
        if (r) r.status = 'completed';
        return inertiaRedirect(req, res, '/returns', { success: 'Return completed.' });
    });

    router.get('/returns/:return/credit-note', (req, res) => {
        const teamId = getTeamId(req);
        const r = store.productReturns.find((x) => x.id === Number(req.params.return) && Number(x.team_id) === teamId);
        if (!r) return res.status(404).send('Not found');
        const customer = r.customer_id ? store.getCustomer(r.customer_id, teamId) : null;
        const warehouse = r.warehouse_id ? store.getWarehouse(r.warehouse_id, teamId) : null;
        const company = buildCompanyVoucherMeta(req.currentTeam, store);
        const refundAmt = Number(r.refund_amount || 0);
        const rows = (r.items || []).map((it) => {
            const prod = store.getProduct(it.product_id, teamId);
            return {
                name: it.product_name || prod?.name || 'Returned Item',
                size_style: it.size_style || prod?.size_style || '',
                sku: prod?.sku || '',
                qty: Number(it.quantity || 1),
                unit: prod?.unit || 'PCS',
                price: Number(it.unit_price || 0),
                total: Number(it.total_price || Number(it.quantity || 1) * Number(it.unit_price || 0)),
            };
        });

        return res.send(
            renderModernVoucherHtml({
                documentType: 'Credit Note / Return Voucher',
                documentNo: r.return_number || `RMA-${r.id}`,
                status: r.status || 'APPROVED',
                issueDate: r.return_date || '',
                company,
                partyTitle: 'Issued To (Customer)',
                party: {
                    name: customer?.name || 'Customer',
                    phone: customer?.phone || '',
                    address: customer?.address || '',
                },
                metaTitle: 'Return Details',
                metaRows: [
                    { label: 'Receiving Hub', value: warehouse?.name || 'Main Warehouse' },
                    { label: 'Reason', value: r.reason || 'Customer Return' },
                ],
                paymentTitle: 'Voucher Dates',
                paymentRows: [
                    { label: 'Return Date', value: r.return_date || '—', mono: true },
                    { label: 'Refund Status', value: String(r.status || 'PENDING').toUpperCase() },
                ],
                priceColumnLabel: 'Unit Refund',
                showSkuColumn: rows.length > 0,
                rows,
                summaryLines: [
                    { label: 'Approved Credit / Refund', amount: refundAmt, type: 'subtotal' },
                    {
                        label: 'Total Refund Payable',
                        amount: refundAmt,
                        type: 'due_highlight',
                        subtext: 'Credit note settlement value',
                    },
                ],
                wordsAmount: refundAmt,
                wordsLabel: 'Refund Amount in Words',
                notes: r.reason || 'Credit note issued for returned merchandise.',
                signatures: ['Inspected By (Store)', 'Accounts Approval', 'Customer Acknowledgment'],
                autoPrint: req.query.print === '1',
            })
        );
    });

    return router;
}
