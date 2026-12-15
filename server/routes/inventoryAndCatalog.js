import express from 'express';
import crypto from 'crypto';
import { isPurchaseCommitted } from '../utils/modernVoucherRenderer.js';

const BARCODE_PRINT_SECRET = process.env.PRINT_TOKEN_SECRET || crypto.randomBytes(32).toString('hex');

function createBarcodePrintToken(userId, teamId) {
    if (!userId || !teamId) return '';
    const payload = Buffer.from(
        JSON.stringify({ u: Number(userId), t: Number(teamId), exp: Date.now() + 4 * 60 * 60 * 1000 }),
        'utf8'
    ).toString('base64url');
    const sig = crypto.createHmac('sha256', BARCODE_PRINT_SECRET).update(payload).digest('base64url');
    return `${payload}.${sig}`;
}

function verifyBarcodePrintToken(token, store) {
    try {
        const parts = String(token || '').trim().split('.');
        if (parts.length !== 2) return null;
        const [payloadB64, sigB64] = parts;
        const expected = crypto.createHmac('sha256', BARCODE_PRINT_SECRET).update(payloadB64).digest('base64url');
        const sigBuf = Buffer.from(sigB64, 'utf8');
        const expBuf = Buffer.from(expected, 'utf8');
        if (sigBuf.length !== expBuf.length || !crypto.timingSafeEqual(sigBuf, expBuf)) return null;
        const decoded = JSON.parse(Buffer.from(payloadB64, 'base64url').toString('utf8'));
        if (!decoded || typeof decoded.exp !== 'number' || Date.now() > decoded.exp) return null;
        const user = store.users.find((u) => Number(u.id) === Number(decoded.u));
        const team = store.teams.find((t) => Number(t.id) === Number(decoded.t));
        if (!user || !team) return null;
        return { user, team };
    } catch {
        return null;
    }
}

function escapeStickerHtml(str) {
    return String(str ?? '')
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;')
        .replace(/'/g, '&#39;');
}

function makeBarcodeSvg(code) {
    const clean = String(code || '00000000');
    let bars = '';
    let x = 8;
    for (let i = 0; i < clean.length; i++) {
        const ch = clean.charCodeAt(i);
        const w1 = (ch % 3) + 1;
        const w2 = ((ch >> 2) % 2) + 1;
        bars += `<rect x="${x}" y="4" width="${w1}" height="42" fill="#0f172a" />`;
        x += w1 + w2 + 1;
        bars += `<rect x="${x}" y="4" width="${w2}" height="42" fill="#0f172a" />`;
        x += w2 + 2;
    }
    return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${Math.max(x + 8, 120)} 50">${bars}</svg>`;
}

export function createInventoryAndCatalogRouter(store, inertia) {
    const router = express.Router();
    const { renderInertia, inertiaRedirect } = inertia;

    function getTeamId(req) {
        return req.currentTeam?.id ? Number(req.currentTeam.id) : null;
    }

    router.get('/dashboard', (req, res) => {
        if (req.currentUser?.is_super_admin && !req.session?.impersonatedTeamId) {
            return res.redirect('/admin');
        }
        const teamId = getTeamId(req);
        if (!teamId) return res.redirect('/login');
        const data = store.getDashboardData(teamId);
        return renderInertia(req, res, 'Dashboard', data);
    });

    function generateBranchCode(name, type, teamWarehouses, excludeId = null) {
        const trimmed = String(name || '').trim();
        const letterMatch = trimmed.match(/[A-Za-z]/);
        const prefix = letterMatch ? letterMatch[0].toUpperCase() : (type === 'warehouse' ? 'G' : 'B');
        const usedCodes = new Set(
            (teamWarehouses || [])
                .filter((w) => excludeId === null || Number(w.id) !== Number(excludeId))
                .map((w) => String(w.code || '').trim().toUpperCase())
                .filter(Boolean)
        );
        let seq = 1;
        while (seq < 1000) {
            const numStr = String(seq).padStart(2, '0');
            const hyphenCode = `${prefix}-${numStr}`;
            const compactCode = `${prefix}${numStr}`;
            if (!usedCodes.has(hyphenCode) && !usedCodes.has(compactCode)) {
                return hyphenCode;
            }
            seq += 1;
        }
        return `${prefix}-${Date.now().toString().slice(-3)}`;
    }

    // Warehouses
    router.get('/warehouses', (req, res) => {
        const teamId = getTeamId(req);
        if (!teamId) return res.redirect('/admin');
        const search = String(req.query.search || '').toLowerCase();
        const teamWarehouses = store.forTeam(store.warehouses, teamId);
        const teamStockLevels = store.forTeam(store.stockLevels, teamId);

        let list = teamWarehouses.map((w) => {
            const levels = teamStockLevels.filter((sl) => sl.warehouse_id === w.id);
            const totalUnits = levels.reduce((s, sl) => s + Number(sl.quantity || 0), 0);
            const totalValuation = levels.reduce((s, sl) => {
                const p = store.getProduct(sl.product_id, teamId);
                return s + Number(sl.quantity || 0) * Number(p?.cost_price || 0);
            }, 0);
            return { ...w, total_units: totalUnits, total_valuation: totalValuation, stock_levels_count: levels.length };
        });
        if (search) {
            list = list.filter((w) => w.name.toLowerCase().includes(search) || w.code.toLowerCase().includes(search));
        }
        return renderInertia(req, res, 'Warehouses/Index', {
            warehouses: store.paginate(list, req.query.page, 15, '/warehouses', req.query),
            existingCodes: teamWarehouses.map((w) => ({ id: w.id, code: w.code })),
            metrics: {
                total_warehouses: teamWarehouses.length,
                total_outlets: teamWarehouses.filter((w) => w.type !== 'warehouse').length,
                total_godowns: teamWarehouses.filter((w) => w.type === 'warehouse').length,
                active_warehouses: teamWarehouses.filter((w) => w.is_active).length,
                total_units: list.reduce((s, w) => s + w.total_units, 0),
                total_valuation: list.reduce((s, w) => s + w.total_valuation, 0),
            },
            filters: { search: req.query.search || '' },
        });
    });

    router.post('/warehouses', (req, res) => {
        const teamId = getTeamId(req);
        if (!teamId) return inertiaRedirect(req, res, '/admin', { error: 'No active workspace.' });
        const teamWarehouses = store.forTeam(store.warehouses, teamId);
        const name = String(req.body.name || '').trim();
        const type = req.body.type === 'warehouse' ? 'warehouse' : 'outlet';

        if (!name) {
            if (req.session) req.session.errors = { name: 'Branch / Godown name is required.' };
            return inertiaRedirect(req, res, '/warehouses');
        }

        const rawCode = String(req.body.code || '').trim().toUpperCase();
        const code = rawCode || generateBranchCode(name, type, teamWarehouses);

        const isDuplicateCode = teamWarehouses.some(
            (x) => String(x.code || '').trim().toUpperCase() === code
        );
        if (isDuplicateCode) {
            if (req.session) req.session.errors = { code: `Branch code "${code}" is already in use.` };
            return inertiaRedirect(req, res, '/warehouses');
        }

        const isFirst = teamWarehouses.length === 0;
        const w = {
            id: store.genId(),
            team_id: teamId,
            name,
            code,
            type,
            address: String(req.body.address || '').trim(),
            phone: String(req.body.phone || '').trim(),
            email: String(req.body.email || '').trim(),
            is_default: isFirst ? true : Boolean(req.body.is_default),
            is_active: req.body.is_active !== false,
        };
        if (w.is_default) {
            store.warehouses.filter((x) => Number(x.team_id) === teamId).forEach((x) => (x.is_default = false));
        }
        store.warehouses.push(w);
        store.persist();
        return inertiaRedirect(req, res, '/warehouses', { success: `Location "${w.name}" (${w.code}) saved.` });
    });

    router.put('/warehouses/:warehouse', (req, res) => {
        const teamId = getTeamId(req);
        const w = store.getWarehouse(req.params.warehouse, teamId);
        if (w) {
            const teamWarehouses = store.forTeam(store.warehouses, teamId);
            const name = req.body.name !== undefined ? String(req.body.name || '').trim() : w.name;
            const type = req.body.type !== undefined ? (req.body.type === 'warehouse' ? 'warehouse' : 'outlet') : w.type;

            if (!name) {
                if (req.session) req.session.errors = { name: 'Branch / Godown name is required.' };
                return inertiaRedirect(req, res, '/warehouses');
            }

            const rawCode = req.body.code !== undefined ? String(req.body.code || '').trim().toUpperCase() : w.code;
            const code = rawCode || generateBranchCode(name, type, teamWarehouses, w.id);

            const isDuplicateCode = teamWarehouses.some(
                (x) => Number(x.id) !== Number(w.id) && String(x.code || '').trim().toUpperCase() === code
            );
            if (isDuplicateCode) {
                if (req.session) req.session.errors = { code: `Branch code "${code}" is already in use.` };
                return inertiaRedirect(req, res, '/warehouses');
            }

            const setDefaultFlag = req.body.is_default !== undefined ? Boolean(req.body.is_default) : w.is_default;
            if (setDefaultFlag) {
                store.warehouses.filter((x) => Number(x.team_id) === teamId).forEach((x) => (x.is_default = Number(x.id) === Number(w.id)));
            }

            Object.assign(w, {
                name,
                code,
                type,
                address: req.body.address !== undefined ? String(req.body.address || '').trim() : w.address,
                phone: req.body.phone !== undefined ? String(req.body.phone || '').trim() : w.phone,
                email: req.body.email !== undefined ? String(req.body.email || '').trim() : w.email,
                is_default: setDefaultFlag,
                is_active: req.body.is_active !== undefined ? Boolean(req.body.is_active) : w.is_active,
            });
            store.persist();
        }
        return inertiaRedirect(req, res, '/warehouses', { success: 'Warehouse updated.' });
    });

    router.post('/warehouses/:warehouse/set-default', (req, res) => {
        const teamId = getTeamId(req);
        const id = Number(req.params.warehouse);
        const target = store.getWarehouse(id, teamId);
        if (target) {
            store.warehouses.filter((w) => Number(w.team_id) === teamId).forEach((w) => (w.is_default = w.id === id));
            store.persist();
        }
        return inertiaRedirect(req, res, '/warehouses', { success: 'Default warehouse updated.' });
    });

    router.get('/warehouses/:warehouse/inspect', (req, res) => {
        const teamId = getTeamId(req);
        const w = store.getWarehouse(req.params.warehouse, teamId);
        if (!w) return res.status(404).json({ error: 'Warehouse not found' });
        const levels = store.forTeam(store.stockLevels, teamId)
            .filter((sl) => sl.warehouse_id === Number(req.params.warehouse))
            .map((sl) => {
                const p = store.getProduct(sl.product_id, teamId);
                return {
                    ...sl,
                    product_name: p?.name,
                    size_style: p?.size_style || '',
                    sku: p?.sku,
                    unit: p?.unit || 'pcs',
                    valuation: Number(sl.quantity || 0) * Number(p?.cost_price || 0),
                };
            });
        return res.json({ warehouse: w, levels });
    });

    router.delete('/warehouses/:warehouse', (req, res) => {
        const teamId = getTeamId(req);
        const idx = store.warehouses.findIndex((w) => w.id === Number(req.params.warehouse) && Number(w.team_id) === teamId);
        if (idx >= 0) {
            store.warehouses.splice(idx, 1);
            store.persist();
        }
        return inertiaRedirect(req, res, '/warehouses', { success: 'Warehouse removed.' });
    });

    // Helper: Approved PV vouchers that still have untransferred remaining stock
    function buildPendingTransferPvVouchers(teamId, teamWarehouses) {
        const teamMovements = store.forTeam(store.stockMovements, teamId);
        const transferOutMovements = teamMovements.filter(
            (m) => m.type === 'transfer_out' || (m.type === 'out' && m.reference_type === 'transfer')
        );

        const escapeRegex = (s) => String(s || '').replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

        return store
            .forTeam(store.purchaseOrders, teamId)
            .filter((po) => {
                if (!isPurchaseCommitted(po)) return false;
                const code = String(po.voucher_no || po.order_number || '').trim().toUpperCase();
                return code.startsWith('PV-');
            })
            .slice()
            .sort((a, b) => Number(b.id || 0) - Number(a.id || 0))
            .map((po) => {
                const supplier = store.getSupplier(po.supplier_id, teamId);
                const poWarehouseId = po.warehouse_id || teamWarehouses[0]?.id || null;
                const warehouse = store.getWarehouse(poWarehouseId, teamId);
                const voucherCode = String(po.voucher_no || po.order_number || '').trim();
                const upperCode = voucherCode.toUpperCase();
                const reasonBoundaryRegex = new RegExp(`(^|[^A-Z0-9-])${escapeRegex(upperCode)}($|[^A-Z0-9-])`, 'i');

                // Sum already transferred-out quantities + pending-approval transfer quantities for this PV voucher
                const transferredByProduct = new Map();
                for (const m of transferOutMovements) {
                    const mVoucher = String(m.voucher_no || '').trim().toUpperCase();
                    const matchesVoucher = mVoucher
                        ? mVoucher === upperCode
                        : reasonBoundaryRegex.test(String(m.reason || ''));
                    if (!matchesVoucher) continue;
                    const pid = Number(m.product_id);
                    const movedQty = Math.abs(Number(m.quantity_change ?? m.quantity ?? 0));
                    if (pid > 0 && movedQty > 0) {
                        transferredByProduct.set(pid, Number(((transferredByProduct.get(pid) || 0) + movedQty).toFixed(4)));
                    }
                }
                for (const inv of store.forTeam(store.stockTransferInvoices, teamId)) {
                    if (String(inv.status || '').toLowerCase() !== 'pending_approval') continue;
                    const invVoucher = String(inv.voucher_no || '').trim().toUpperCase();
                    if (!invVoucher || invVoucher !== upperCode) continue;
                    for (const it of inv.items || []) {
                        const pid = Number(it.product_id);
                        const qty = Number(it.quantity || 0);
                        if (pid > 0 && qty > 0) {
                            transferredByProduct.set(pid, Number(((transferredByProduct.get(pid) || 0) + qty).toFixed(4)));
                        }
                    }
                }

                // Aggregate voucher items by product_id
                const byProduct = new Map();
                for (const it of po.items || []) {
                    const rawProd = store.getProduct(it.product_id, teamId);
                    if (!rawProd) continue;
                    const prod = store.hydrateProduct(rawProd);
                    const qty = Number(it.received_quantity || it.quantity || 0);
                    if (qty <= 0) continue;
                    const existing = byProduct.get(prod.id);
                    if (existing) {
                        existing.purchased_qty = Number((existing.purchased_qty + qty).toFixed(4));
                    } else {
                        byProduct.set(prod.id, {
                            product_id: prod.id,
                            name: prod.name,
                            size_style: prod.size_style || '',
                            sku: prod.sku || '',
                            barcode: prod.barcode || '',
                            alternate_barcode: prod.alternate_barcode || '',
                            purchased_qty: qty,
                            unit_cost: Number(it.unit_cost ?? prod.cost_price ?? 0),
                        });
                    }
                }

                let purchasedTotalQty = 0;
                const remainingItems = [];
                for (const item of byProduct.values()) {
                    purchasedTotalQty = Number((purchasedTotalQty + item.purchased_qty).toFixed(4));
                    const transferredQty = Number(transferredByProduct.get(item.product_id) || 0);
                    const voucherRemaining = Math.max(0, Number((item.purchased_qty - transferredQty).toFixed(4)));
                    const onHandSource = poWarehouseId ? store.getProductStock(item.product_id, poWarehouseId, teamId) : 0;
                    const pendingReserved = poWarehouseId
                        ? store.getPendingOutboundTransferQty(item.product_id, poWarehouseId, teamId)
                        : 0;
                    const availableSourceStock = Math.max(0, Number((onHandSource - pendingReserved).toFixed(4)));
                    const effectiveRemaining = Number(Math.min(voucherRemaining, availableSourceStock).toFixed(4));

                    if (effectiveRemaining > 1e-9) {
                        remainingItems.push({
                            ...item,
                            transferred_qty: Number(Math.min(item.purchased_qty, item.purchased_qty - effectiveRemaining).toFixed(4)),
                            remaining_qty: effectiveRemaining,
                        });
                    }
                }

                const remainingTotalQty = remainingItems.reduce((s, it) => Number((s + Number(it.remaining_qty || 0)).toFixed(4)), 0);
                const transferredTotalQty = Number(Math.max(0, purchasedTotalQty - remainingTotalQty).toFixed(4));

                return {
                    id: po.id,
                    voucher_no: voucherCode,
                    order_number: po.order_number || voucherCode,
                    supplier_invoice_no: po.supplier_invoice_no || '',
                    order_date: po.invoice_date || po.order_date || po.created_at || '',
                    supplier_name: supplier?.name || 'Supplier',
                    warehouse_id: poWarehouseId,
                    warehouse_name: warehouse?.name || 'Main Warehouse',
                    total_qty: remainingTotalQty,
                    purchased_total_qty: purchasedTotalQty,
                    transferred_total_qty: transferredTotalQty,
                    is_partially_transferred: transferredTotalQty > 1e-9 && remainingTotalQty > 1e-9,
                    items: remainingItems,
                };
            })
            .filter((v) => v.items.length > 0 && v.total_qty > 1e-9);
    }

    // Inventory
    router.get('/inventory', (req, res) => {
        const teamId = getTeamId(req);
        if (!teamId) return res.redirect('/admin');
        const search = String(req.query.search || '').toLowerCase();
        const whId = req.query.warehouse_id ? Number(req.query.warehouse_id) : null;
        const catId = req.query.category_id ? Number(req.query.category_id) : null;

        const teamWarehouses = store.forTeam(store.warehouses, teamId);
        const teamCategories = store.forTeam(store.categories, teamId);
        const teamProducts = store.forTeam(store.products, teamId);
        const teamStockLevels = store.forTeam(store.stockLevels, teamId);
        const teamStockMovements = store.forTeam(store.stockMovements, teamId);

        let stockItems = teamStockLevels
            .filter((sl) => (whId ? sl.warehouse_id === whId : true))
            .map((sl) => {
                const rawProd = store.getProduct(sl.product_id, teamId);
                const p = rawProd ? store.hydrateProduct(rawProd) : {};
                const w = store.getWarehouse(sl.warehouse_id, teamId);
                return {
                    id: sl.id,
                    product_id: sl.product_id,
                    warehouse_id: sl.warehouse_id,
                    name: p.name,
                    size_style: p.size_style || '',
                    sku: p.sku,
                    barcode: p.barcode,
                    product: p,
                    warehouse: w,
                    quantity: Number(sl.quantity || 0),
                    reserved_quantity: Number(sl.reserved_quantity || 0),
                    available_quantity: Math.max(0, Number(sl.quantity || 0) - Number(sl.reserved_quantity || 0)),
                    valuation: Number(sl.quantity || 0) * Number(p.cost_price || 0),
                    batch_number: sl.batch_number,
                    expiry_date: sl.expiry_date,
                };
            })
            .filter((item) => {
                if (catId && item.product?.category_id !== catId) return false;
                if (search) {
                    const name = (item.product?.name || '').toLowerCase();
                    const sizeStyle = (item.product?.size_style || '').toLowerCase();
                    const sku = (item.product?.sku || '').toLowerCase();
                    const barcode = (item.product?.barcode || '').toLowerCase();
                    if (!name.includes(search) && !sizeStyle.includes(search) && !sku.includes(search) && !barcode.includes(search)) return false;
                }
                return true;
            });

        const movements = [...teamStockMovements].reverse().map(store.hydrateStockMovement);

        const purchaseVouchers = buildPendingTransferPvVouchers(teamId, teamWarehouses);
        const team = store.teams.find((t) => Number(t.id) === Number(teamId)) || null;
        const recentTransferInvoices = [...store.forTeam(store.stockTransferInvoices, teamId)]
            .reverse()
            .slice(0, 50)
            .map(store.hydrateStockTransferInvoice);

        return renderInertia(req, res, 'Inventory/Index', {
            metrics: {
                total_units: teamStockLevels.reduce((s, sl) => s + Number(sl.quantity || 0), 0),
                total_valuation: teamStockLevels.reduce(
                    (s, sl) => s + Number(sl.quantity || 0) * Number(store.getProduct(sl.product_id, teamId)?.cost_price || 0),
                    0
                ),
                low_stock_count: teamProducts.map(store.hydrateProduct).filter((p) => p.total_stock <= p.reorder_level).length,
                movements_count: teamStockMovements.length,
            },
            stockItems: store.paginate(stockItems, req.query.page, 15, '/inventory', req.query),
            movements: store.paginate(movements, req.query.page, 15, '/inventory', req.query),
            warehouses: teamWarehouses,
            categories: teamCategories,
            productsList: teamProducts.map(store.hydrateProduct),
            purchaseVouchers,
            transferInvoices: recentTransferInvoices,
            company: {
                name: team?.name || 'My Shop',
                currency_symbol: team?.currency_symbol || '৳',
                address: team?.address || '',
                phone: team?.phone || '',
                email: team?.email || '',
            },
            printToken: createBarcodePrintToken(req.currentUser?.id, teamId),
            filters: {
                tab: req.query.tab || 'stock',
                search: req.query.search || '',
                warehouse_id: req.query.warehouse_id || '',
                category_id: req.query.category_id || '',
            },
        });
    });

    router.get('/inventory/transfers', (req, res) => {
        const teamId = getTeamId(req);
        if (!teamId) return res.redirect('/admin');
        const search = String(req.query.search || '').trim().toLowerCase();
        const whId = req.query.warehouse_id ? Number(req.query.warehouse_id) : null;

        const team = store.teams.find((t) => Number(t.id) === Number(teamId)) || null;
        const teamWarehouses = store.forTeam(store.warehouses, teamId);
        const teamProducts = store.forTeam(store.products, teamId);
        const teamStockMovements = store.forTeam(store.stockMovements, teamId);

        const purchaseVouchers = buildPendingTransferPvVouchers(teamId, teamWarehouses);

        const allTransferInvoices = [...store.forTeam(store.stockTransferInvoices, teamId)]
            .reverse()
            .map(store.hydrateStockTransferInvoice);

        const filteredInvoices = allTransferInvoices.filter((inv) => {
            if (whId && Number(inv.from_warehouse_id) !== whId && Number(inv.to_warehouse_id) !== whId) {
                return false;
            }
            if (search) {
                const haystack = [
                    inv.invoice_no,
                    inv.voucher_no,
                    inv.from_warehouse?.name,
                    inv.from_warehouse?.code,
                    inv.to_warehouse?.name,
                    inv.to_warehouse?.code,
                    inv.notes,
                    inv.creator?.name,
                    ...(inv.items || []).map((it) => `${it.name} ${it.size_style || ''} ${it.sku || ''} ${it.barcode || ''}`),
                ]
                    .filter(Boolean)
                    .join(' ')
                    .toLowerCase();
                if (!haystack.includes(search)) return false;
            }
            return true;
        });

        const allTransferMovements = [...teamStockMovements]
            .filter(
                (m) =>
                    m.reference_type === 'transfer' ||
                    m.type === 'transfer' ||
                    m.type === 'transfer_in' ||
                    m.type === 'transfer_out'
            )
            .reverse()
            .map(store.hydrateStockMovement);

        const filteredTransfers = allTransferMovements.filter((m) => {
            if (whId && Number(m.warehouse_id) !== whId) return false;
            if (search) {
                const haystack = [
                    m.transfer_invoice_no,
                    m.voucher_no,
                    m.product?.name,
                    m.product?.size_style,
                    m.product?.sku,
                    m.product?.barcode,
                    m.warehouse?.name,
                    m.reason,
                    m.type,
                ]
                    .filter(Boolean)
                    .join(' ')
                    .toLowerCase();
                if (!haystack.includes(search)) return false;
            }
            return true;
        });

        const totalUnitsTransferred = allTransferMovements
            .filter((m) => m.type === 'transfer_in' || (m.type === 'in' && m.reference_type === 'transfer'))
            .reduce((sum, m) => sum + Math.abs(Number(m.quantity || 0)), 0);

        const totalTransferEvents = allTransferMovements.filter(
            (m) => m.type === 'transfer_in' || (m.type === 'in' && m.reference_type === 'transfer')
        ).length;

        const pendingApprovalsCount = allTransferInvoices.filter(
            (inv) => String(inv.normalized_status || inv.status || '').toLowerCase() === 'pending_approval'
        ).length;

        return renderInertia(req, res, 'Inventory/Transfers', {
            warehouses: teamWarehouses,
            productsList: teamProducts.map(store.hydrateProduct),
            purchaseVouchers,
            transferInvoices: filteredInvoices,
            transferHistory: store.paginate(filteredTransfers, req.query.page, 15, '/inventory/transfers', req.query),
            company: {
                name: team?.name || 'My Shop',
                currency_symbol: team?.currency_symbol || '৳',
                address: team?.address || '',
                phone: team?.phone || '',
                email: team?.email || '',
            },
            printToken: createBarcodePrintToken(req.currentUser?.id, teamId),
            metrics: {
                total_invoices: allTransferInvoices.length,
                pending_approvals: pendingApprovalsCount,
                total_transfers: totalTransferEvents,
                total_units_transferred: totalUnitsTransferred,
                warehouses_count: teamWarehouses.length,
                vouchers_ready: purchaseVouchers.length,
            },
            filters: {
                search: req.query.search || '',
                warehouse_id: req.query.warehouse_id || '',
            },
        });
    });

    function buildTransferApprovalDataset(teamId, query = {}) {
        const tabRaw = String(query.tab || 'pending_approval').trim().toLowerCase();
        const activeTab = ['pending_approval', 'approved', 'rejected', 'all'].includes(tabRaw)
            ? tabRaw
            : 'pending_approval';
        const directionFilter = String(query.direction || '').trim().toLowerCase();
        const fromWhId = query.from_warehouse_id ? Number(query.from_warehouse_id) : null;
        const toWhId = query.to_warehouse_id ? Number(query.to_warehouse_id) : null;
        const dateFrom = String(query.date_from || '').trim();
        const dateTo = String(query.date_to || '').trim();
        const search = String(query.search || '').trim().toLowerCase();

        const allInvoices = [...store.forTeam(store.stockTransferInvoices, teamId)]
            .reverse()
            .map(store.hydrateStockTransferInvoice);

        const counts = {
            pending_approval: 0,
            approved: 0,
            rejected: 0,
            all: allInvoices.length,
        };

        const metrics = {
            pending_count: 0,
            pending_units: 0,
            pending_cost_value: 0,
            pending_retail_value: 0,
            approved_count: 0,
            approved_units: 0,
            approved_cost_value: 0,
            approved_retail_value: 0,
            rejected_count: 0,
            rejected_units: 0,
            total_invoices: allInvoices.length,
        };

        for (const inv of allInvoices) {
            const st = inv.normalized_status || 'approved';
            const qty = Number(inv.total_quantity || 0);
            const cost = Number(inv.total_cost_value || 0);
            const retail = Number(inv.total_retail_value || 0);
            if (st === 'pending_approval') {
                counts.pending_approval += 1;
                metrics.pending_count += 1;
                metrics.pending_units = Number((metrics.pending_units + qty).toFixed(4));
                metrics.pending_cost_value = Number((metrics.pending_cost_value + cost).toFixed(2));
                metrics.pending_retail_value = Number((metrics.pending_retail_value + retail).toFixed(2));
            } else if (st === 'rejected') {
                counts.rejected += 1;
                metrics.rejected_count += 1;
                metrics.rejected_units = Number((metrics.rejected_units + qty).toFixed(4));
            } else {
                counts.approved += 1;
                metrics.approved_count += 1;
                metrics.approved_units = Number((metrics.approved_units + qty).toFixed(4));
                metrics.approved_cost_value = Number((metrics.approved_cost_value + cost).toFixed(2));
                metrics.approved_retail_value = Number((metrics.approved_retail_value + retail).toFixed(2));
            }
        }

        const filteredInvoices = allInvoices.filter((inv) => {
            const st = inv.normalized_status || 'approved';
            if (activeTab !== 'all' && st !== activeTab) return false;
            if (directionFilter && inv.direction !== directionFilter) return false;
            if (fromWhId && Number(inv.from_warehouse_id) !== fromWhId) return false;
            if (toWhId && Number(inv.to_warehouse_id) !== toWhId) return false;
            if (dateFrom || dateTo) {
                const invDateStr = inv.created_at ? String(inv.created_at).slice(0, 10) : '';
                if (dateFrom && invDateStr < dateFrom) return false;
                if (dateTo && invDateStr > dateTo) return false;
            }
            if (search) {
                const haystack = [
                    inv.invoice_no,
                    inv.voucher_no,
                    inv.from_warehouse?.name,
                    inv.from_warehouse?.code,
                    inv.to_warehouse?.name,
                    inv.to_warehouse?.code,
                    inv.notes,
                    inv.rejection_reason,
                    inv.creator?.name,
                    inv.approver?.name,
                    inv.rejecter?.name,
                    ...(inv.items || []).map((it) => `${it.name} ${it.size_style || ''} ${it.sku || ''} ${it.barcode || ''}`),
                ]
                    .filter(Boolean)
                    .join(' ')
                    .toLowerCase();
                if (!haystack.includes(search)) return false;
            }
            return true;
        });

        const branchMap = new Map();
        let filteredUnits = 0;
        let filteredItems = 0;
        let filteredCost = 0;
        let filteredRetail = 0;

        for (const inv of filteredInvoices) {
            const qty = Number(inv.total_quantity || 0);
            const itemsCount = Number(inv.total_items || (inv.items || []).length || 0);
            const cost = Number(inv.total_cost_value || 0);
            const retail = Number(inv.total_retail_value || 0);
            const st = inv.normalized_status || 'approved';

            filteredUnits = Number((filteredUnits + qty).toFixed(4));
            filteredItems += itemsCount;
            filteredCost = Number((filteredCost + cost).toFixed(2));
            filteredRetail = Number((filteredRetail + retail).toFixed(2));

            const destKey = Number(inv.to_warehouse_id || 0);
            if (!branchMap.has(destKey)) {
                branchMap.set(destKey, {
                    warehouse_id: destKey,
                    warehouse_name: inv.to_warehouse?.name || 'Destination Branch',
                    warehouse_code: inv.to_warehouse?.code || '',
                    invoices_count: 0,
                    pending_count: 0,
                    approved_count: 0,
                    rejected_count: 0,
                    total_units: 0,
                    total_cost_value: 0,
                    total_retail_value: 0,
                });
            }
            const b = branchMap.get(destKey);
            b.invoices_count += 1;
            if (st === 'pending_approval') b.pending_count += 1;
            else if (st === 'rejected') b.rejected_count += 1;
            else b.approved_count += 1;
            b.total_units = Number((b.total_units + qty).toFixed(4));
            b.total_cost_value = Number((b.total_cost_value + cost).toFixed(2));
            b.total_retail_value = Number((b.total_retail_value + retail).toFixed(2));
        }

        const branchBreakdown = [...branchMap.values()].sort((a, b) => b.total_units - a.total_units);

        return {
            activeTab,
            counts,
            metrics,
            filteredInvoices,
            branchBreakdown,
            filteredTotals: {
                invoices_count: filteredInvoices.length,
                total_items: filteredItems,
                total_units: filteredUnits,
                total_cost_value: filteredCost,
                total_retail_value: filteredRetail,
            },
            filters: {
                tab: activeTab,
                direction: directionFilter,
                from_warehouse_id: fromWhId ? String(fromWhId) : '',
                to_warehouse_id: toWhId ? String(toWhId) : '',
                date_from: dateFrom,
                date_to: dateTo,
                search: String(query.search || '').trim(),
            },
        };
    }

    router.get('/inventory/transfers/pending-approvals', (req, res) => {
        const teamId = getTeamId(req);
        if (!teamId) return res.redirect('/admin');
        const team = store.teams.find((t) => Number(t.id) === Number(teamId)) || null;
        const teamWarehouses = store.forTeam(store.warehouses, teamId);
        const dataset = buildTransferApprovalDataset(teamId, req.query);

        return renderInertia(req, res, 'Inventory/TransferApprovals', {
            invoices: store.paginate(
                dataset.filteredInvoices,
                req.query.page,
                15,
                '/inventory/transfers/pending-approvals',
                req.query
            ),
            warehouses: teamWarehouses,
            counts: dataset.counts,
            metrics: dataset.metrics,
            branchBreakdown: dataset.branchBreakdown,
            filteredTotals: dataset.filteredTotals,
            filters: dataset.filters,
            company: {
                name: team?.name || 'My Shop',
                currency_symbol: team?.currency_symbol || '৳',
                address: team?.address || '',
                phone: team?.phone || '',
                email: team?.email || '',
            },
            printToken: createBarcodePrintToken(req.currentUser?.id, teamId),
        });
    });

    router.post('/inventory/transfers/invoices/:invoice/approve', (req, res) => {
        const teamId = getTeamId(req);
        const redirectTarget = req.body.redirect_to || '/inventory/transfers/pending-approvals';
        try {
            const approved = store.approveStockTransferInvoice(req.params.invoice, {
                userId: req.currentUser?.id || 2,
                teamId,
            });
            return inertiaRedirect(req, res, redirectTarget, {
                success: `Approved ${approved.invoice_no} — ${approved.total_quantity} unit(s) deducted from ${approved.from_warehouse?.name || 'Source'} and added to ${approved.to_warehouse?.name || 'Destination'} stock.`,
            });
        } catch (err) {
            return inertiaRedirect(req, res, redirectTarget, { error: err.message });
        }
    });

    router.post('/inventory/transfers/invoices/:invoice/reject', (req, res) => {
        const teamId = getTeamId(req);
        const redirectTarget = req.body.redirect_to || '/inventory/transfers/pending-approvals';
        try {
            const rejected = store.rejectStockTransferInvoice(req.params.invoice, {
                reason: req.body.reason || '',
                userId: req.currentUser?.id || 2,
                teamId,
            });
            return inertiaRedirect(req, res, redirectTarget, {
                warning: `Rejected ${rejected.invoice_no} — no stock was moved or added.`,
            });
        } catch (err) {
            return inertiaRedirect(req, res, redirectTarget, { error: err.message });
        }
    });

    router.get('/inventory/transfers/reports/print', (req, res) => {
        let resolvedUser = req.currentUser || null;
        let resolvedTeam = req.currentTeam || null;

        if (req.query.pt) {
            const verified = verifyBarcodePrintToken(req.query.pt, store);
            if (verified) {
                resolvedUser = verified.user;
                resolvedTeam = verified.team;
            }
        }

        const teamId = resolvedTeam?.id ? Number(resolvedTeam.id) : getTeamId(req);
        if (!teamId) {
            return res.status(401).send('Unauthorized report request.');
        }

        const team = resolvedTeam || store.teams.find((t) => Number(t.id) === Number(teamId)) || null;
        const dataset = buildTransferApprovalDataset(teamId, req.query);
        const sym = escapeStickerHtml(team?.currency_symbol || '৳');
        const fmtNum = (n) =>
            Number(n || 0).toLocaleString('en-US', {
                minimumFractionDigits: 2,
                maximumFractionDigits: 2,
            });
        const fmtDate = (iso) =>
            iso
                ? new Date(iso).toLocaleString('en-GB', {
                      day: '2-digit',
                      month: 'short',
                      year: 'numeric',
                      hour: '2-digit',
                      minute: '2-digit',
                  })
                : '—';

        const statusLabelMap = {
            pending_approval: 'Pending Approval',
            approved: 'Approved & Stocked',
            rejected: 'Rejected (No Stock Added)',
            all: 'All Transfer Statuses',
        };

        const activeFilterParts = [
            `Status: ${statusLabelMap[dataset.activeTab] || 'All'}`,
            dataset.filters.direction === 'warehouse_to_branch'
                ? 'Direction: Warehouse → Branch'
                : dataset.filters.direction === 'branch_to_warehouse'
                ? 'Direction: Branch → Warehouse'
                : 'Direction: All',
        ];
        if (dataset.filters.from_warehouse_id) {
            const fw = store.getWarehouse(Number(dataset.filters.from_warehouse_id), teamId);
            if (fw) activeFilterParts.push(`From: ${fw.name}`);
        }
        if (dataset.filters.to_warehouse_id) {
            const tw = store.getWarehouse(Number(dataset.filters.to_warehouse_id), teamId);
            if (tw) activeFilterParts.push(`To: ${tw.name}`);
        }
        if (dataset.filters.date_from || dataset.filters.date_to) {
            activeFilterParts.push(`Date: ${dataset.filters.date_from || 'Start'} to ${dataset.filters.date_to || 'Today'}`);
        }
        if (dataset.filters.search) {
            activeFilterParts.push(`Search: "${dataset.filters.search}"`);
        }

        const branchRowsHtml = dataset.branchBreakdown
            .map(
                (b, idx) => `
                <tr>
                    <td style="text-align:center;color:#64748b;">${idx + 1}</td>
                    <td><strong>${escapeStickerHtml(b.warehouse_name)}</strong>${b.warehouse_code ? ` <span style="color:#64748b;font-family:monospace;font-size:11px;">(${escapeStickerHtml(b.warehouse_code)})</span>` : ''}</td>
                    <td style="text-align:center;font-family:monospace;">${b.invoices_count}</td>
                    <td style="text-align:center;font-family:monospace;color:#b45309;">${b.pending_count}</td>
                    <td style="text-align:center;font-family:monospace;color:#047857;">${b.approved_count}</td>
                    <td style="text-align:center;font-family:monospace;color:#be123c;">${b.rejected_count}</td>
                    <td style="text-align:center;font-weight:800;font-family:monospace;">${Number(b.total_units || 0)}</td>
                    <td style="text-align:right;font-family:monospace;">${sym}${fmtNum(b.total_cost_value)}</td>
                    <td style="text-align:right;font-weight:700;font-family:monospace;">${sym}${fmtNum(b.total_retail_value)}</td>
                </tr>`
            )
            .join('');

        const invoiceRowsHtml = dataset.filteredInvoices
            .map((inv, idx) => {
                const st = inv.normalized_status || 'approved';
                const statusBadge =
                    st === 'pending_approval'
                        ? '<span style="display:inline-block;padding:2px 7px;border-radius:4px;background:#fef3c7;color:#92400e;font-weight:800;font-size:10px;">PENDING</span>'
                        : st === 'rejected'
                        ? '<span style="display:inline-block;padding:2px 7px;border-radius:4px;background:#ffe4e6;color:#9f1239;font-weight:800;font-size:10px;">REJECTED</span>'
                        : '<span style="display:inline-block;padding:2px 7px;border-radius:4px;background:#d1fae5;color:#065f46;font-weight:800;font-size:10px;">APPROVED</span>';
                const dirText = inv.direction === 'branch_to_warehouse' ? 'Branch → WH' : 'WH → Branch';
                const itemsSummary = (inv.items || [])
                    .map((it) => `${it.size_style ? `${it.name} / ${it.size_style}` : it.name} × ${Number(it.quantity || 0)}`)
                    .join('; ');
                const auditLine =
                    st === 'approved'
                        ? `Approved${inv.approver?.name ? ` by ${inv.approver.name}` : ''}${inv.approved_at ? ` (${fmtDate(inv.approved_at)})` : ''}`
                        : st === 'rejected'
                        ? `Rejected${inv.rejecter?.name ? ` by ${inv.rejecter.name}` : ''}${inv.rejection_reason ? ` — ${inv.rejection_reason}` : ''}`
                        : `Requested by ${inv.creator?.name || 'Staff'}`;
                return `
                    <tr>
                        <td style="text-align:center;color:#64748b;">${idx + 1}</td>
                        <td>
                            <div style="font-weight:800;font-family:monospace;color:#0f172a;">${escapeStickerHtml(inv.invoice_no)}</div>
                            <div style="font-size:10px;color:#64748b;">${escapeStickerHtml(fmtDate(inv.created_at))}</div>
                            ${inv.voucher_no ? `<div style="font-size:10px;color:#4f46e5;font-weight:700;">Ref: ${escapeStickerHtml(inv.voucher_no)}</div>` : ''}
                        </td>
                        <td>
                            <div style="font-size:10px;font-weight:800;color:#475569;text-transform:uppercase;">${dirText}</div>
                            <div style="font-weight:700;color:#0f172a;">${escapeStickerHtml(inv.from_warehouse?.name || '—')} &rarr; ${escapeStickerHtml(inv.to_warehouse?.name || '—')}</div>
                            <div style="font-size:10.5px;color:#64748b;margin-top:2px;">${escapeStickerHtml(auditLine)}</div>
                        </td>
                        <td style="font-size:11px;color:#334155;max-width:260px;">${escapeStickerHtml(itemsSummary)}</td>
                        <td style="text-align:center;font-weight:800;font-family:monospace;">${Number(inv.total_quantity || 0)}</td>
                        <td style="text-align:right;font-family:monospace;">${sym}${fmtNum(inv.total_cost_value)}</td>
                        <td style="text-align:right;font-weight:700;font-family:monospace;">${sym}${fmtNum(inv.total_retail_value)}</td>
                        <td style="text-align:center;">${statusBadge}</td>
                    </tr>`;
            })
            .join('');

        const autoPrint = req.query.autoprint === '1' || req.query.autoprint === 'true';
        const generatedAt = fmtDate(new Date().toISOString());

        const html = `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8" />
<meta name="viewport" content="width=device-width, initial-scale=1" />
<title>Stock Transfer Approval &amp; Dispatch Report — ${escapeStickerHtml(team?.name || 'RetailCore')}</title>
<style>
    * { box-sizing: border-box; }
    body { margin: 0; padding: 20px; background: #f1f5f9; font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif; color: #0f172a; }
    .toolbar { max-width: 1080px; margin: 0 auto 14px; display: flex; justify-content: space-between; align-items: center; gap: 10px; }
    .btn { padding: 8px 16px; border-radius: 8px; border: 1px solid #cbd5e1; background: #fff; color: #334155; font-size: 13px; font-weight: 700; cursor: pointer; text-decoration: none; }
    .btn-primary { background: #0f172a; border-color: #0f172a; color: #fff; }
    .sheet { max-width: 1080px; margin: 0 auto; background: #fff; border-radius: 14px; padding: 28px; box-shadow: 0 10px 30px rgba(15,23,42,.08); }
    .header { display: flex; justify-content: space-between; align-items: flex-start; border-bottom: 2px solid #e2e8f0; padding-bottom: 16px; margin-bottom: 16px; gap: 16px; }
    .company-name { font-size: 20px; font-weight: 900; margin: 0; }
    .meta-sub { font-size: 11.5px; color: #475569; margin-top: 4px; }
    .filter-bar { background: #f8fafc; border: 1px solid #e2e8f0; border-radius: 8px; padding: 8px 12px; font-size: 11.5px; color: #334155; margin-bottom: 16px; }
    .kpis { display: grid; grid-template-columns: repeat(4, 1fr); gap: 12px; margin-bottom: 20px; }
    .kpi { border: 1px solid #e2e8f0; border-radius: 10px; padding: 12px 14px; background: #f8fafc; }
    .kpi-label { font-size: 10px; font-weight: 800; text-transform: uppercase; letter-spacing: .05em; color: #64748b; }
    .kpi-val { font-size: 18px; font-weight: 900; font-family: monospace; margin-top: 4px; color: #0f172a; }
    .kpi-sub { font-size: 10.5px; color: #64748b; margin-top: 2px; }
    h2 { font-size: 13px; font-weight: 800; text-transform: uppercase; letter-spacing: .05em; color: #334155; margin: 18px 0 8px; }
    table { width: 100%; border-collapse: collapse; font-size: 11.5px; margin-bottom: 16px; }
    th { background: #f8fafc; color: #475569; font-size: 10px; text-transform: uppercase; letter-spacing: .04em; padding: 8px; border-top: 1px solid #cbd5e1; border-bottom: 1px solid #cbd5e1; text-align: left; }
    td { padding: 8px; border-bottom: 1px solid #e2e8f0; vertical-align: top; }
    tfoot td { background: #f8fafc; font-weight: 800; border-top: 2px solid #cbd5e1; border-bottom: 2px solid #cbd5e1; }
    @media print {
        body { background: #fff; padding: 0; }
        .toolbar { display: none !important; }
        .sheet { box-shadow: none; border-radius: 0; padding: 12px; max-width: none; }
    }
</style>
</head>
<body>
    <div class="toolbar">
        <a href="/inventory/transfers/pending-approvals" class="btn">&larr; Back to Transfer Approvals</a>
        <button type="button" onclick="window.print()" class="btn btn-primary">Print Transfer Report</button>
    </div>
    <div class="sheet">
        <div class="header">
            <div>
                <h1 class="company-name">${escapeStickerHtml(team?.name || 'RetailCore ERP')}</h1>
                <div class="meta-sub">
                    ${team?.address ? `${escapeStickerHtml(team.address)} &bull; ` : ''}${team?.phone ? `Phone: ${escapeStickerHtml(team.phone)}` : ''}
                </div>
            </div>
            <div style="text-align:right;">
                <div style="font-size:13px;font-weight:900;color:#4f46e5;letter-spacing:.04em;text-transform:uppercase;">Stock Transfer Approval &amp; Dispatch Report</div>
                <div class="meta-sub">Generated: <strong>${escapeStickerHtml(generatedAt)}</strong></div>
            </div>
        </div>

        <div class="filter-bar"><strong>Report Scope:</strong> ${escapeStickerHtml(activeFilterParts.join('  |  '))}</div>

        <div class="kpis">
            <div class="kpi" style="border-color:#fde68a;background:#fffbeb;">
                <div class="kpi-label" style="color:#92400e;">Pending Approval</div>
                <div class="kpi-val" style="color:#b45309;">${dataset.metrics.pending_count}</div>
                <div class="kpi-sub">${dataset.metrics.pending_units} units (${sym}${fmtNum(dataset.metrics.pending_cost_value)})</div>
            </div>
            <div class="kpi" style="border-color:#a7f3d0;background:#ecfdf5;">
                <div class="kpi-label" style="color:#065f46;">Approved &amp; Stocked</div>
                <div class="kpi-val" style="color:#047857;">${dataset.metrics.approved_count}</div>
                <div class="kpi-sub">${dataset.metrics.approved_units} units (${sym}${fmtNum(dataset.metrics.approved_cost_value)})</div>
            </div>
            <div class="kpi" style="border-color:#fecdd3;background:#fff1f2;">
                <div class="kpi-label" style="color:#9f1239;">Rejected (No Stock)</div>
                <div class="kpi-val" style="color:#be123c;">${dataset.metrics.rejected_count}</div>
                <div class="kpi-sub">${dataset.metrics.rejected_units} units declined</div>
            </div>
            <div class="kpi">
                <div class="kpi-label">Filtered Selection</div>
                <div class="kpi-val">${dataset.filteredTotals.invoices_count} Inv</div>
                <div class="kpi-sub">${dataset.filteredTotals.total_units} units &bull; ${sym}${fmtNum(dataset.filteredTotals.total_retail_value)} MRP</div>
            </div>
        </div>

        ${
            dataset.branchBreakdown.length > 0
                ? `<h2>Destination Branch / Warehouse Breakdown</h2>
        <table>
            <thead>
                <tr>
                    <th style="width:36px;text-align:center;">#</th>
                    <th>Destination Branch / Hub</th>
                    <th style="text-align:center;">Invoices</th>
                    <th style="text-align:center;">Pending</th>
                    <th style="text-align:center;">Approved</th>
                    <th style="text-align:center;">Rejected</th>
                    <th style="text-align:center;">Total Units</th>
                    <th style="text-align:right;">Cost Value</th>
                    <th style="text-align:right;">Retail Value</th>
                </tr>
            </thead>
            <tbody>${branchRowsHtml}</tbody>
        </table>`
                : ''
        }

        <h2>Transfer Invoice Register (${dataset.filteredInvoices.length})</h2>
        <table>
            <thead>
                <tr>
                    <th style="width:36px;text-align:center;">#</th>
                    <th>Invoice &amp; Date</th>
                    <th>Route &amp; Audit</th>
                    <th>Items (Item / Size SL × Qty)</th>
                    <th style="text-align:center;">Qty</th>
                    <th style="text-align:right;">Cost Total</th>
                    <th style="text-align:right;">Retail Total</th>
                    <th style="text-align:center;">Status</th>
                </tr>
            </thead>
            <tbody>
                ${
                    invoiceRowsHtml ||
                    '<tr><td colspan="8" style="text-align:center;color:#64748b;padding:24px;">No transfer invoices match the selected filters.</td></tr>'
                }
            </tbody>
            <tfoot>
                <tr>
                    <td colspan="4" style="text-align:right;">TOTAL (${dataset.filteredTotals.invoices_count} Invoice(s))</td>
                    <td style="text-align:center;font-family:monospace;">${dataset.filteredTotals.total_units}</td>
                    <td style="text-align:right;font-family:monospace;">${sym}${fmtNum(dataset.filteredTotals.total_cost_value)}</td>
                    <td style="text-align:right;font-family:monospace;">${sym}${fmtNum(dataset.filteredTotals.total_retail_value)}</td>
                    <td></td>
                </tr>
            </tfoot>
        </table>
    </div>
    ${autoPrint ? '<script>window.addEventListener("load", function () { setTimeout(function () { window.print(); }, 250); });</script>' : ''}
</body>
</html>`;

        res.setHeader('Content-Type', 'text/html; charset=utf-8');
        return res.send(html);
    });

    router.get('/inventory/transfers/invoices/:invoice', (req, res) => {
        let resolvedUser = req.currentUser || null;
        let resolvedTeam = req.currentTeam || null;

        if (req.query.pt) {
            const verified = verifyBarcodePrintToken(req.query.pt, store);
            if (verified) {
                resolvedUser = verified.user;
                resolvedTeam = verified.team;
            }
        }

        const teamId = resolvedTeam?.id ? Number(resolvedTeam.id) : getTeamId(req);
        const rawParam = String(req.params.invoice || '').trim();
        const numericId = Number(rawParam);

        const matchesParam = (x) =>
            (Number.isFinite(numericId) && Number(x.id) === numericId) ||
            String(x.invoice_no || '').toLowerCase() === rawParam.toLowerCase();

        let inv = teamId
            ? store.stockTransferInvoices.find((x) => matchesParam(x) && Number(x.team_id) === teamId)
            : null;

        if (!inv && resolvedUser) {
            const candidate = store.stockTransferInvoices.find((x) => matchesParam(x));
            if (
                candidate &&
                (resolvedUser.is_super_admin ||
                    (resolvedUser.team_ids || []).map(Number).includes(Number(candidate.team_id)))
            ) {
                inv = candidate;
                resolvedTeam = store.teams.find((t) => Number(t.id) === Number(candidate.team_id)) || resolvedTeam;
            }
        }

        if (!inv) {
            return res.status(404).send('Transfer Dispatch Invoice not found.');
        }

        const hydrated = store.hydrateStockTransferInvoice(inv);
        const team = resolvedTeam || store.teams.find((t) => Number(t.id) === Number(inv.team_id)) || null;
        const sym = escapeStickerHtml(team?.currency_symbol || '৳');
        const isReturn = hydrated.direction === 'branch_to_warehouse';
        const docTitle = isReturn ? 'BRANCH RETURN TRANSFER INVOICE' : 'STOCK DISPATCH INVOICE';
        const accentColor = isReturn ? '#059669' : '#4f46e5';
        const formattedDate = hydrated.created_at
            ? new Date(hydrated.created_at).toLocaleString('en-GB', {
                  day: '2-digit',
                  month: 'short',
                  year: 'numeric',
                  hour: '2-digit',
                  minute: '2-digit',
              })
            : '';

        const fmtNum = (n) =>
            Number(n || 0).toLocaleString('en-US', {
                minimumFractionDigits: 2,
                maximumFractionDigits: 2,
            });

        const itemRowsHtml = (hydrated.items || [])
            .map((it, idx) => {
                const label = it.size_style ? `${it.name} / ${it.size_style}` : it.name;
                return `
                    <tr>
                        <td style="text-align:center;color:#64748b;">${idx + 1}</td>
                        <td>
                            <div style="font-weight:700;color:#0f172a;">${escapeStickerHtml(label)}</div>
                            <div style="font-size:11px;color:#64748b;font-family:monospace;">
                                ${it.barcode ? `Barcode: ${escapeStickerHtml(it.barcode)}` : ''}${it.barcode && it.sku ? ' &bull; ' : ''}${it.sku ? `SKU: ${escapeStickerHtml(it.sku)}` : ''}
                            </div>
                        </td>
                        <td style="text-align:center;">${escapeStickerHtml(it.unit || 'PCS')}</td>
                        <td style="text-align:center;font-weight:800;font-family:monospace;font-size:13px;">${Number(it.quantity || 0)}</td>
                        <td style="text-align:right;font-family:monospace;">${sym}${fmtNum(it.unit_cost)}</td>
                        <td style="text-align:right;font-family:monospace;">${sym}${fmtNum(it.unit_price)}</td>
                        <td style="text-align:right;font-weight:700;font-family:monospace;">${sym}${fmtNum(it.total_cost)}</td>
                        <td style="text-align:right;font-weight:700;font-family:monospace;">${sym}${fmtNum(it.total_retail)}</td>
                    </tr>
                `;
            })
            .join('');

        const autoPrint = req.query.autoprint === '1' || req.query.autoprint === 'true';
        const normStatus = hydrated.normalized_status || 'approved';
        const statusBannerHtml =
            normStatus === 'pending_approval'
                ? `<div style="margin-bottom:16px;padding:10px 14px;border-radius:8px;background:#fffbeb;border:1px solid #f59e0b;color:#92400e;font-size:12px;font-weight:800;display:flex;justify-content:space-between;align-items:center;">
                    <span>STATUS: PENDING APPROVAL &mdash; STOCK NOT YET ADDED TO DESTINATION</span>
                    <span style="font-weight:600;">Awaiting Manager Approval</span>
                  </div>`
                : normStatus === 'rejected'
                ? `<div style="margin-bottom:16px;padding:10px 14px;border-radius:8px;background:#fff1f2;border:1px solid #f43f5e;color:#9f1239;font-size:12px;font-weight:800;">
                    <div>STATUS: REJECTED &mdash; NO STOCK WAS MOVED OR ADDED</div>
                    ${hydrated.rejection_reason ? `<div style="font-weight:600;margin-top:3px;">Reason: ${escapeStickerHtml(hydrated.rejection_reason)}${hydrated.rejecter?.name ? ` (by ${escapeStickerHtml(hydrated.rejecter.name)})` : ''}</div>` : ''}
                  </div>`
                : `<div style="margin-bottom:16px;padding:10px 14px;border-radius:8px;background:#ecfdf5;border:1px solid #10b981;color:#065f46;font-size:12px;font-weight:800;display:flex;justify-content:space-between;align-items:center;">
                    <span>STATUS: APPROVED &amp; STOCK POSTED</span>
                    <span style="font-weight:600;">${hydrated.approver?.name ? `Approved by ${escapeStickerHtml(hydrated.approver.name)}` : 'Stock Updated'}</span>
                  </div>`;

        const backHref = req.query.from === 'approvals' ? '/inventory/transfers/pending-approvals' : '/inventory/transfers';
        const backLabel = req.query.from === 'approvals' ? '&larr; Back to Pending Approvals' : '&larr; Back to Transfers';

        const html = `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8" />
<meta name="viewport" content="width=device-width, initial-scale=1" />
<title>${escapeStickerHtml(hydrated.invoice_no)} — ${docTitle}</title>
<style>
    * { box-sizing: border-box; }
    body { margin: 0; padding: 24px; background: #f1f5f9; font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif; color: #0f172a; }
    .toolbar { max-width: 880px; margin: 0 auto 14px; display: flex; justify-content: space-between; align-items: center; gap: 10px; }
    .btn { padding: 8px 16px; border-radius: 8px; border: 1px solid #cbd5e1; background: #fff; color: #334155; font-size: 13px; font-weight: 700; cursor: pointer; text-decoration: none; }
    .btn-primary { background: ${accentColor}; border-color: ${accentColor}; color: #fff; }
    .sheet { max-width: 880px; margin: 0 auto; background: #fff; border-radius: 14px; padding: 32px; box-shadow: 0 10px 30px rgba(15,23,42,.08); }
    .header { display: flex; justify-content: space-between; align-items: flex-start; border-bottom: 2px solid #e2e8f0; padding-bottom: 18px; margin-bottom: 20px; gap: 16px; }
    .company-name { font-size: 22px; font-weight: 900; color: #0f172a; margin: 0; }
    .company-meta { font-size: 12px; color: #475569; margin-top: 4px; line-height: 1.5; }
    .doc-badge { display: inline-block; padding: 4px 10px; border-radius: 6px; font-size: 11px; font-weight: 800; letter-spacing: .06em; color: #fff; background: ${accentColor}; }
    .inv-no { font-size: 20px; font-weight: 900; font-family: monospace; color: #0f172a; margin-top: 6px; }
    .meta-grid { display: grid; grid-template-columns: 1fr 1fr; gap: 14px; margin-bottom: 20px; }
    .meta-card { background: #f8fafc; border: 1px solid #e2e8f0; border-radius: 10px; padding: 12px 14px; }
    .meta-label { font-size: 10px; font-weight: 800; text-transform: uppercase; letter-spacing: .06em; color: #64748b; margin-bottom: 4px; }
    .meta-title { font-size: 15px; font-weight: 800; color: #0f172a; }
    .meta-sub { font-size: 12px; color: #475569; margin-top: 2px; }
    table { width: 100%; border-collapse: collapse; font-size: 12.5px; }
    th { background: #f8fafc; color: #475569; font-size: 10.5px; text-transform: uppercase; letter-spacing: .04em; padding: 9px 10px; border-top: 1px solid #cbd5e1; border-bottom: 1px solid #cbd5e1; text-align: left; }
    td { padding: 9px 10px; border-bottom: 1px solid #e2e8f0; vertical-align: top; }
    tfoot td { background: #f8fafc; font-weight: 800; border-top: 2px solid #cbd5e1; border-bottom: 2px solid #cbd5e1; }
    .notes { margin-top: 16px; padding: 10px 14px; background: #f8fafc; border-left: 3px solid ${accentColor}; border-radius: 6px; font-size: 12px; color: #334155; }
    .sigs { display: grid; grid-template-columns: repeat(3, 1fr); gap: 24px; margin-top: 56px; text-align: center; font-size: 12px; color: #475569; }
    .sig-line { border-top: 1px solid #94a3b8; padding-top: 6px; font-weight: 700; color: #0f172a; }
    @media print {
        body { background: #fff; padding: 0; }
        .toolbar { display: none !important; }
        .sheet { box-shadow: none; border-radius: 0; padding: 16px; max-width: none; }
    }
</style>
</head>
<body>
    <div class="toolbar">
        <a href="${backHref}" class="btn">${backLabel}</a>
        <button type="button" onclick="window.print()" class="btn btn-primary">Print Dispatch Invoice</button>
    </div>
    <div class="sheet">
        <div class="header">
            <div>
                <h1 class="company-name">${escapeStickerHtml(team?.name || 'RetailCore ERP')}</h1>
                <div class="company-meta">
                    ${team?.address ? `${escapeStickerHtml(team.address)}<br/>` : ''}
                    ${team?.phone ? `Phone: ${escapeStickerHtml(team.phone)}` : ''}${team?.phone && team?.email ? ' &bull; ' : ''}${team?.email ? `Email: ${escapeStickerHtml(team.email)}` : ''}
                </div>
            </div>
            <div style="text-align:right;">
                <span class="doc-badge">${docTitle}</span>
                <div class="inv-no">${escapeStickerHtml(hydrated.invoice_no)}</div>
                <div style="font-size:12px;color:#475569;margin-top:4px;">Date: <strong>${escapeStickerHtml(formattedDate)}</strong></div>
                ${hydrated.voucher_no ? `<div style="font-size:11.5px;color:#4f46e5;font-weight:700;margin-top:2px;">Source Purchase Voucher: ${escapeStickerHtml(hydrated.voucher_no)}</div>` : ''}
            </div>
        </div>

        ${statusBannerHtml}

        <div class="meta-grid">
            <div class="meta-card">
                <div class="meta-label">Dispatched From (${isReturn ? 'Branch / Shop' : 'Main Warehouse'})</div>
                <div class="meta-title">${escapeStickerHtml(hydrated.from_warehouse?.name || 'Source Warehouse')}</div>
                <div class="meta-sub">Code: ${escapeStickerHtml(hydrated.from_warehouse?.code || 'N/A')}${hydrated.from_warehouse?.location ? ` &bull; ${escapeStickerHtml(hydrated.from_warehouse.location)}` : ''}</div>
            </div>
            <div class="meta-card" style="border-color:${accentColor}44;background:${accentColor}08;">
                <div class="meta-label" style="color:${accentColor};">Delivered To (${isReturn ? 'Main Warehouse' : 'Branch / Shop'})</div>
                <div class="meta-title">${escapeStickerHtml(hydrated.to_warehouse?.name || 'Destination Branch')}</div>
                <div class="meta-sub">Code: ${escapeStickerHtml(hydrated.to_warehouse?.code || 'N/A')}${hydrated.to_warehouse?.location ? ` &bull; ${escapeStickerHtml(hydrated.to_warehouse.location)}` : ''}</div>
            </div>
        </div>

        <table>
            <thead>
                <tr>
                    <th style="width:40px;text-align:center;">#</th>
                    <th>Item / Size SL / Style</th>
                    <th style="text-align:center;">Unit</th>
                    <th style="text-align:center;">Qty</th>
                    <th style="text-align:right;">Cost Rate</th>
                    <th style="text-align:right;">Sale Rate</th>
                    <th style="text-align:right;">Cost Total</th>
                    <th style="text-align:right;">Retail Value</th>
                </tr>
            </thead>
            <tbody>
                ${itemRowsHtml}
            </tbody>
            <tfoot>
                <tr>
                    <td colspan="3" style="text-align:right;">TOTAL (${hydrated.total_items || (hydrated.items || []).length} Item(s))</td>
                    <td style="text-align:center;font-family:monospace;font-size:14px;">${Number(hydrated.total_quantity || 0)}</td>
                    <td colspan="2"></td>
                    <td style="text-align:right;font-family:monospace;">${sym}${fmtNum(hydrated.total_cost_value)}</td>
                    <td style="text-align:right;font-family:monospace;">${sym}${fmtNum(hydrated.total_retail_value)}</td>
                </tr>
            </tfoot>
        </table>

        ${hydrated.notes ? `<div class="notes"><strong>Dispatch Notes:</strong> ${escapeStickerHtml(hydrated.notes)}</div>` : ''}

        <div class="sigs">
            <div>
                <div style="font-size:11px;color:#64748b;margin-bottom:28px;">${escapeStickerHtml(hydrated.creator?.name || 'Warehouse Staff')}</div>
                <div class="sig-line">Prepared / Requested By</div>
            </div>
            <div>
                <div style="font-size:11px;color:#64748b;margin-bottom:28px;">${escapeStickerHtml(hydrated.approver?.name || 'Pending Approval')}</div>
                <div class="sig-line">Approved By (Manager)</div>
            </div>
            <div>
                <div style="font-size:11px;color:#64748b;margin-bottom:28px;">&nbsp;</div>
                <div class="sig-line">Received By (${escapeStickerHtml(hydrated.to_warehouse?.name || 'Branch')})</div>
            </div>
        </div>
    </div>
    ${autoPrint ? '<script>window.addEventListener("load", function () { setTimeout(function () { window.print(); }, 250); });</script>' : ''}
</body>
</html>`;

        res.setHeader('Content-Type', 'text/html; charset=utf-8');
        return res.send(html);
    });

    router.post('/inventory/adjust', (req, res) => {
        const teamId = getTeamId(req);
        try {
            store.adjustStock({
                productId: req.body.product_id,
                warehouseId: req.body.warehouse_id,
                newQuantity: req.body.new_quantity,
                reason: req.body.reason,
                userId: req.currentUser?.id || 2,
                teamId,
            });
            store.persist();
            return inertiaRedirect(req, res, '/inventory', { success: 'Stock level adjusted.' });
        } catch (err) {
            return inertiaRedirect(req, res, '/inventory', { error: err.message });
        }
    });

    router.post('/inventory/transfer', (req, res) => {
        const teamId = getTeamId(req);
        const redirectTarget = req.body.redirect_to === '/inventory/transfers' ? '/inventory/transfers' : '/inventory';
        const direction = req.body.transfer_direction === 'branch_to_warehouse' ? 'branch_to_warehouse' : 'warehouse_to_branch';
        try {
            const rawTransfers =
                Array.isArray(req.body.transfers) && req.body.transfers.length > 0
                    ? req.body.transfers
                    : req.body.product_id && req.body.to_warehouse_id && req.body.quantity
                    ? [
                          {
                              product_id: req.body.product_id,
                              to_warehouse_id: req.body.to_warehouse_id,
                              quantity: req.body.quantity,
                          },
                      ]
                    : [];

            if (rawTransfers.length === 0) {
                throw new Error('Please add at least one product and quantity greater than 0.');
            }

            const isBranchToWarehouse = direction === 'branch_to_warehouse';
            const cleanReason = String(req.body.reason || '').trim();
            const finalReason = isBranchToWarehouse
                ? cleanReason || 'Branch to Main Warehouse Return Transfer (Barcode)'
                : cleanReason;
            const voucherNo = isBranchToWarehouse ? '' : String(req.body.voucher_no || '').trim();

            const summary = store.createPendingStockTransferBatch({
                fromWarehouseId: req.body.from_warehouse_id,
                transfers: rawTransfers,
                reason: finalReason,
                voucherNo,
                direction,
                userId: req.currentUser?.id || 2,
                teamId,
            });

            const createdInvoices = summary.invoices || [];

            if (isBranchToWarehouse) {
                const firstInv = createdInvoices[0];
                const invTag = firstInv ? ` (${firstInv.invoice_no})` : '';
                return inertiaRedirect(req, res, redirectTarget, {
                    success: `Return transfer request${invTag} for ${summary.total_units} unit(s) submitted for approval — stock will be added to ${firstInv?.to_warehouse?.name || 'Main Warehouse'} once approved.`,
                });
            }

            if (createdInvoices.length === 1) {
                const inv = createdInvoices[0];
                const refSuffix = voucherNo ? ` (Ref: ${voucherNo})` : '';
                return inertiaRedirect(req, res, redirectTarget, {
                    success: `Transfer Invoice ${inv.invoice_no} (${inv.total_quantity} unit(s) to ${inv.to_warehouse?.name || 'Branch'})${refSuffix} submitted to Stock Transfer Pending Approval — stock will be added after approval.`,
                });
            }

            const invListText = createdInvoices
                .map((inv) => `${inv.invoice_no} (${inv.to_warehouse?.name || 'Branch'})`)
                .join(', ');
            const refSuffix = voucherNo ? ` (Ref: ${voucherNo})` : '';
            return inertiaRedirect(req, res, redirectTarget, {
                success: `Submitted ${summary.total_units} unit(s) across ${summary.destinations_count} branches (${invListText})${refSuffix} to Stock Transfer Pending Approval — stock will update after approval.`,
            });
        } catch (err) {
            return inertiaRedirect(req, res, redirectTarget, { error: err.message });
        }
    });

    // Barcode Sticker Print Studio (38x25mm Thermal Roll & A4 Sticker Sheet)
    router.get('/barcodes', (req, res) => {
        const teamId = getTeamId(req);
        if (!teamId) return res.redirect('/admin');
        const team = store.teams.find((t) => t.id === teamId) || null;
        const taxRule = store.getTeamTaxRule ? store.getTeamTaxRule(teamId) : { tax_rate: 0, tax_type: 'exclusive' };

        const teamProducts = store.forTeam(store.products, teamId).map(store.hydrateProduct);
        const teamPurchases = store
            .forTeam(store.purchaseOrders, teamId)
            .filter(
                (po) =>
                    po.document_type === 'purchase_invoice' ||
                    String(po.voucher_no || po.order_number || '')
                        .toUpperCase()
                        .startsWith('PV-')
            )
            .slice()
            .sort((a, b) => Number(b.id || 0) - Number(a.id || 0))
            .map(store.hydratePurchaseOrder);

        return renderInertia(req, res, 'Barcodes/Index', {
            products: teamProducts,
            purchases: teamPurchases,
            company: {
                name: team?.name || 'My Shop',
                currency_symbol: team?.currency_symbol || '৳',
                tax_rate: Number(taxRule?.tax_rate ?? 0),
                tax_type: taxRule?.tax_type || 'exclusive',
            },
            initialPurchaseId: req.query.purchase_id ? Number(req.query.purchase_id) : null,
            initialProductId: req.query.product_id ? Number(req.query.product_id) : null,
            initialQty: req.query.qty ? Math.max(1, Number(req.query.qty)) : null,
            autoPrint: req.query.auto_print === '1' || req.query.auto_print === 'true',
            printToken: createBarcodePrintToken(req.currentUser?.id, teamId),
        });
    });

    router.post('/barcodes/print', (req, res) => {
        let resolvedTeam = req.currentTeam || null;
        const token = req.body?.pt || req.query?.pt || '';
        if (token) {
            const verified = verifyBarcodePrintToken(token, store);
            if (verified) resolvedTeam = verified.team;
        }
        if (!resolvedTeam && !req.currentUser) {
            return res.status(401).send('Print session expired. Please refresh Barcode Sticker Print and try again.');
        }

        let payload = {};
        try {
            payload = typeof req.body?.payload === 'string' ? JSON.parse(req.body.payload) : req.body?.payload || {};
        } catch {
            return res.status(400).send('Invalid sticker print payload.');
        }

        const rawItems = Array.isArray(payload.items) ? payload.items : [];
        if (rawItems.length === 0) {
            return res.status(400).send('No stickers selected to print.');
        }

        const paperMode = payload.paperMode === 'a4_sheet' ? 'a4_sheet' : 'thermal_38x25';
        const A4_PRESETS = {
            '5x11': { id: '5x11', label: '5 × 11 (38×25mm · 55/page)', cols: 5, rows: 11, stickerW: 38, stickerH: 25, gapX: 2, gapY: 1.5 },
            '4x10': { id: '4x10', label: '4 × 10 (48×27mm · 40/page)', cols: 4, rows: 10, stickerW: 48, stickerH: 27, gapX: 2.5, gapY: 2 },
            '3x8': { id: '3x8', label: '3 × 8 (64×34mm · 24/page)', cols: 3, rows: 8, stickerW: 64, stickerH: 34, gapX: 3, gapY: 2.5 },
        };
        const preset = A4_PRESETS[payload.a4PresetId] || A4_PRESETS['5x11'];
        const density = ['compact', 'standard', 'tall'].includes(payload.barcodeDensity) ? payload.barcodeDensity : 'standard';
        const shopName = String(payload.shopName || resolvedTeam?.name || 'My Shop').trim();
        const showShopName = payload.showShopName !== false;
        const showProductName = payload.showProductName !== false;
        const showSizeStyle = payload.showSizeStyle !== false;
        const showPrice = payload.showPrice !== false;
        const showVatTag = Boolean(payload.showVatTag);
        const showSku = Boolean(payload.showSku);
        const showCutGuides = payload.showCutGuides !== false;

        // Expand sticker rows up to safe max 2000 stickers
        const expanded = [];
        for (const row of rawItems) {
            const count = Math.max(1, Math.min(500, Math.round(Number(row.qty || 1))));
            for (let i = 0; i < count && expanded.length < 2000; i++) {
                expanded.push({
                    name: String(row.name || 'Item').trim(),
                    sku: String(row.sku || '').trim(),
                    barcode: String(row.barcode || row.sku || '000000000000').trim() || '000000000000',
                    size_style: String(row.size_style || '').trim(),
                    priceText: String(row.priceText || '').trim(),
                    vatLabel: String(row.vatLabel || '').trim(),
                });
            }
        }

        const isThermal = paperMode === 'thermal_38x25';
        const isLargeA4 = !isThermal && preset.id === '3x8';
        const bcHeight = isThermal
            ? density === 'compact'
                ? 22
                : density === 'tall'
                  ? 32
                  : 27
            : isLargeA4
              ? 36
              : density === 'compact'
                ? 22
                : density === 'tall'
                  ? 31
                  : 26;
        const bcFontSize = isLargeA4 ? 10 : 8.5;

        const renderStickerContent = (it) => {
            const shopHtml = showShopName ? `<div class="st-shop">${escapeStickerHtml(shopName)}</div>` : '';
            const fullName = showSizeStyle && it.size_style ? `${it.name} (${it.size_style})` : it.name;
            const nameHtml = showProductName ? `<div class="st-name">${escapeStickerHtml(fullName)}</div>` : '';
            const skuHtml = showSku && it.sku ? `<span class="st-sku">${escapeStickerHtml(it.sku)}</span>` : '';
            const priceHtml = showPrice
                ? `<span class="st-price">${escapeStickerHtml(it.priceText)}${
                      showVatTag && it.vatLabel ? ` <span class="st-vat">${escapeStickerHtml(it.vatLabel)}</span>` : ''
                  }</span>`
                : '';
            const footerHtml = skuHtml || priceHtml ? `<div class="st-footer">${skuHtml}${priceHtml}</div>` : '';
            return `${shopHtml}${nameHtml}<div class="st-barcode"><svg class="bc-svg" data-code="${escapeStickerHtml(it.barcode)}"></svg></div>${footerHtml}`;
        };

        let bodyMarkup = '';
        let pageCss = '';
        let modeBadge = '';

        if (isThermal) {
            modeBadge = `${expanded.length} Stickers · 38×25mm Thermal Roll`;
            bodyMarkup = `<div class="print-root">${expanded
                .map((it) => `<div class="thermal-sticker">${renderStickerContent(it)}</div>`)
                .join('')}</div>`;
            pageCss = `
  @page { size: 38mm 25mm; margin: 0; }
  .print-root { display: flex; flex-wrap: wrap; gap: 10px; justify-content: center; padding: 20px; }
  .thermal-sticker {
    width: 38mm; height: 25mm; padding: 1.2mm 1.5mm 1mm;
    background: #fff; border: 1px dashed #cbd5e1;
    display: flex; flex-direction: column; justify-content: space-between; align-items: center; text-align: center;
    overflow: hidden;
  }
  .st-shop { font-size: 6.5pt; font-weight: 800; letter-spacing: 0.04em; text-transform: uppercase; line-height: 1.05; width: 100%; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
  .st-name { font-size: 6.8pt; font-weight: 700; line-height: 1.1; width: 100%; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
  .st-barcode { width: 100%; flex: 1; display: flex; align-items: center; justify-content: center; overflow: hidden; margin: 0.3mm 0; }
  .st-barcode svg { max-width: 34.5mm !important; max-height: 12.2mm !important; width: auto !important; height: auto !important; display: block; }
  .st-footer { width: 100%; display: flex; align-items: baseline; justify-content: center; gap: 1.5mm; line-height: 1; }
  .st-sku { font-family: monospace; font-size: 5.5pt; font-weight: 600; color: #222; }
  .st-price { font-size: 7.8pt; font-weight: 800; font-variant-numeric: tabular-nums; }
  .st-vat { font-size: 6pt; font-weight: 700; }
  @media print {
    html, body { width: 38mm; background: #fff; margin: 0; padding: 0; }
    .no-print { display: none !important; }
    .print-root { display: block; padding: 0; gap: 0; }
    .thermal-sticker { border: none; page-break-after: always; break-after: page; }
    .thermal-sticker:last-child { page-break-after: auto; break-after: auto; }
  }`;
        } else {
            const perPage = preset.cols * preset.rows;
            const offset = Math.max(0, Math.min(perPage - 1, Math.round(Number(payload.skipLabels || 0))));
            const allCells = [];
            for (let i = 0; i < offset; i++) allCells.push(null);
            for (const it of expanded) allCells.push(it);
            const pages = [];
            for (let p = 0; p < allCells.length; p += perPage) {
                const slice = allCells.slice(p, p + perPage);
                while (slice.length < perPage) slice.push(null);
                pages.push(
                    `<div class="a4-page">${slice
                        .map((cell) =>
                            cell
                                ? `<div class="a4-cell">${renderStickerContent(cell)}</div>`
                                : `<div class="a4-cell a4-cell-empty"></div>`
                        )
                        .join('')}</div>`
                );
            }
            modeBadge = `${expanded.length} Stickers · A4 Sheet ${preset.label} · ${pages.length} ${pages.length === 1 ? 'Page' : 'Pages'}`;
            bodyMarkup = `<div class="print-root">${pages.join('')}</div>`;
            const borderCss = showCutGuides ? 'border: 0.2mm dashed #cbd5e1;' : 'border: 0.2mm solid transparent;';
            pageCss = `
  @page { size: A4 portrait; margin: 5mm; }
  .print-root { display: flex; flex-direction: column; align-items: center; gap: 16px; padding: 20px; }
  .a4-page {
    width: 200mm; min-height: 285mm; background: #fff; padding: 2mm 0;
    box-shadow: 0 2px 10px rgba(15, 23, 42, 0.1);
    display: grid; grid-template-columns: repeat(${preset.cols}, ${preset.stickerW}mm);
    grid-auto-rows: ${preset.stickerH}mm; column-gap: ${preset.gapX}mm; row-gap: ${preset.gapY}mm;
    justify-content: center; align-content: start;
  }
  .a4-cell {
    width: ${preset.stickerW}mm; height: ${preset.stickerH}mm;
    padding: ${isLargeA4 ? '1.8mm 2mm' : '1.1mm 1.4mm'}; ${borderCss} border-radius: 0.8mm;
    display: flex; flex-direction: column; justify-content: space-between; align-items: center; text-align: center;
    overflow: hidden;
  }
  .a4-cell-empty { border-color: transparent !important; }
  .st-shop { font-size: ${isLargeA4 ? '7.5pt' : '6.2pt'}; font-weight: 800; letter-spacing: 0.04em; text-transform: uppercase; line-height: 1.05; width: 100%; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
  .st-name { font-size: ${isLargeA4 ? '8pt' : '6.6pt'}; font-weight: 700; line-height: 1.1; width: 100%; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
  .st-barcode { width: 100%; flex: 1; display: flex; align-items: center; justify-content: center; overflow: hidden; margin: 0.3mm 0; }
  .st-barcode svg { max-width: ${preset.stickerW - 3.5}mm !important; max-height: ${isLargeA4 ? '16mm' : '12mm'} !important; width: auto !important; height: auto !important; display: block; }
  .st-footer { width: 100%; display: flex; align-items: baseline; justify-content: center; gap: 1.5mm; line-height: 1; }
  .st-sku { font-family: monospace; font-size: ${isLargeA4 ? '6.5pt' : '5.3pt'}; font-weight: 600; color: #222; }
  .st-price { font-size: ${isLargeA4 ? '9pt' : '7.6pt'}; font-weight: 800; font-variant-numeric: tabular-nums; }
  .st-vat { font-size: ${isLargeA4 ? '6.5pt' : '5.8pt'}; font-weight: 700; }
  @media print {
    html, body { background: #fff; margin: 0; padding: 0; }
    .no-print { display: none !important; }
    .print-root { display: block; padding: 0; gap: 0; }
    .a4-page { box-shadow: none; padding: 0; page-break-after: always; break-after: page; }
    .a4-page:last-child { page-break-after: auto; break-after: auto; }
  }`;
        }

        const html = `<!DOCTYPE html>
<html>
<head>
<meta charset="utf-8" />
<title>Barcode Stickers — ${escapeStickerHtml(shopName)}</title>
<style>
  * { box-sizing: border-box; margin: 0; padding: 0; }
  html, body {
    background: #f1f5f9;
    color: #000;
    font-family: system-ui, -apple-system, 'Segoe UI', Arial, sans-serif;
    -webkit-print-color-adjust: exact;
    print-color-adjust: exact;
  }
  .toolbar {
    position: sticky; top: 0; z-index: 50;
    background: #0f172a; color: #fff;
    padding: 12px 20px; display: flex; flex-wrap: wrap; align-items: center; justify-content: space-between; gap: 12px;
    box-shadow: 0 2px 8px rgba(0,0,0,0.18);
  }
  .toolbar-meta { font-size: 13px; font-weight: 600; color: #e2e8f0; }
  .toolbar-tip { font-size: 11px; color: #94a3b8; margin-top: 2px; }
  .toolbar-actions { display: flex; align-items: center; gap: 8px; }
  .btn-print {
    background: #4f46e5; color: #fff; border: none; border-radius: 8px;
    padding: 9px 18px; font-size: 13px; font-weight: 700; cursor: pointer;
  }
  .btn-print:hover { background: #4338ca; }
  .btn-close {
    background: #334155; color: #f8fafc; border: none; border-radius: 8px;
    padding: 9px 14px; font-size: 13px; font-weight: 600; cursor: pointer;
  }
  .btn-close:hover { background: #475569; }
  ${pageCss}
</style>
</head>
<body>
  <div class="toolbar no-print">
    <div>
      <div class="toolbar-meta">${escapeStickerHtml(modeBadge)}</div>
      <div class="toolbar-tip">${isThermal ? 'Printer setup: Paper Size 38×25mm · Margins None · Scale 100%' : 'Printer setup: Paper Size A4 Portrait · Scale 100% · Margins Default/Min'}</div>
    </div>
    <div class="toolbar-actions">
      <button type="button" class="btn-print" onclick="window.print()">Print / Save PDF</button>
      <button type="button" class="btn-close" onclick="window.close()">Close</button>
    </div>
  </div>
  ${bodyMarkup}
  <script src="/assets/jsbarcode.min.js"></script>
  <script>
    (function () {
      var svgs = document.querySelectorAll('svg.bc-svg');
      for (var i = 0; i < svgs.length; i++) {
        var el = svgs[i];
        var code = (el.getAttribute('data-code') || '000000000000').trim() || '000000000000';
        var opts = {
          width: code.length > 14 ? 1.0 : 1.25,
          height: ${bcHeight},
          displayValue: true,
          fontSize: ${bcFontSize},
          font: 'monospace',
          fontOptions: 'bold',
          textMargin: 1.5,
          margin: 0,
          background: '#ffffff',
          lineColor: '#000000',
          format: 'CODE128'
        };
        try {
          JsBarcode(el, code, opts);
        } catch (e) {
          try {
            JsBarcode(el, code.replace(/[^\\x20-\\x7E]/g, '') || '000000', opts);
          } catch (e2) {}
        }
        el.setAttribute('preserveAspectRatio', 'xMidYMid meet');
      }
      setTimeout(function () {
        window.print();
      }, 220);
    })();
  </script>
</body>
</html>`;

        res.setHeader('Content-Type', 'text/html; charset=utf-8');
        return res.send(html);
    });

    // Products
    router.get('/products', (req, res) => {
        const teamId = getTeamId(req);
        if (!teamId) return res.redirect('/admin');
        const search = String(req.query.search || '').toLowerCase();
        const catId = req.query.category_id ? Number(req.query.category_id) : null;
        const brandId = req.query.brand_id ? Number(req.query.brand_id) : null;
        const stockFilter = req.query.stock || 'all';

        const teamProducts = store.forTeam(store.products, teamId);
        let list = teamProducts.map(store.hydrateProduct);
        const totalUnits = list.reduce((s, p) => s + p.total_stock, 0);
        const lowStockCount = list.filter((p) => p.total_stock <= p.reorder_level).length;
        const totalValuation = list.reduce((s, p) => s + p.total_stock * p.cost_price, 0);

        if (search) {
            list = list.filter(
                (p) =>
                    p.name.toLowerCase().includes(search) ||
                    (p.size_style && p.size_style.toLowerCase().includes(search)) ||
                    p.sku.toLowerCase().includes(search) ||
                    (p.barcode && p.barcode.toLowerCase().includes(search))
            );
        }
        if (catId) list = list.filter((p) => p.category_id === catId);
        if (brandId) list = list.filter((p) => p.brand_id === brandId);
        if (stockFilter === 'low_stock') list = list.filter((p) => p.total_stock > 0 && p.total_stock <= p.reorder_level);
        if (stockFilter === 'out_of_stock') list = list.filter((p) => p.total_stock <= 0);

        return renderInertia(req, res, 'Products/Index', {
            products: store.paginate(list, req.query.page, 15, '/products', req.query),
            categories: store.forTeam(store.categories, teamId),
            brands: store.forTeam(store.brands, teamId),
            warehouses: store.forTeam(store.warehouses, teamId),
            metrics: {
                total_products: teamProducts.length,
                total_units: totalUnits,
                low_stock_count: lowStockCount,
                total_valuation: totalValuation,
            },
            filters: {
                search: req.query.search || '',
                category_id: req.query.category_id || '',
                brand_id: req.query.brand_id || '',
                stock: stockFilter,
            },
        });
    });

    const isJsonApiRequest = (req) =>
        !req.headers['x-inertia'] && String(req.headers.accept || '').toLowerCase().includes('application/json');

    // Item Information (Item Master Entry & Live Catalog)
    const buildItemInformationPayload = (teamId, req) => {
        const teamProducts = store
            .forTeam(store.products, teamId)
            .map(store.hydrateProduct)
            .sort((a, b) => Number(b.id) - Number(a.id));
        return {
            products: teamProducts,
            categories: store.forTeam(store.categories, teamId),
            brands: store.forTeam(store.brands, teamId),
            productGroups: store.ensureDefaultProductGroupsForTeam(teamId),
            units: store.ensureDefaultUnitsForTeam(teamId),
            suppliers: store.forTeam(store.suppliers, teamId),
            warehouses: store.forTeam(store.warehouses, teamId),
            taxComplianceRule: store.getTeamTaxRule(teamId),
            initialEditId: req.query.id ? Number(req.query.id) : null,
        };
    };

    router.get('/item-information', (_req, res) => res.redirect('/products/item-information'));

    router.get('/products/item-information', (req, res) => {
        const teamId = getTeamId(req);
        if (!teamId) return res.redirect('/admin');
        return renderInertia(req, res, 'Products/ItemInformation', buildItemInformationPayload(teamId, req));
    });

    router.get('/products/item-information/data', (req, res) => {
        const teamId = getTeamId(req);
        if (!teamId) return res.status(403).json({ message: 'No active workspace.' });
        return res.json(buildItemInformationPayload(teamId, req));
    });

    router.get('/products/create', (req, res) => {
        const teamId = getTeamId(req);
        if (!teamId) return res.redirect('/admin');
        const teamWarehouses = store.forTeam(store.warehouses, teamId);
        const teamProducts = store.forTeam(store.products, teamId);
        const defWh = teamWarehouses.find((w) => w.is_default) || teamWarehouses[0];
        return renderInertia(req, res, 'Products/Create', {
            categories: store.forTeam(store.categories, teamId),
            brands: store.forTeam(store.brands, teamId),
            productGroups: store.ensureDefaultProductGroupsForTeam(teamId),
            units: store.ensureDefaultUnitsForTeam(teamId),
            warehouses: teamWarehouses,
            defaultWarehouseId: defWh?.id || null,
            initialSku: `PROD-${String(teamProducts.length + 101).padStart(4, '0')}`,
        });
    });

    router.post('/products', (req, res) => {
        const teamId = getTeamId(req);
        if (!teamId) {
            if (isJsonApiRequest(req)) return res.status(403).json({ message: 'No active workspace.' });
            return inertiaRedirect(req, res, '/admin', { error: 'No active workspace.' });
        }
        const rawName = String(req.body.name || '').trim();
        const parsedCost = Number(req.body.cost_price || 0);
        const missingFields = [];
        if (!rawName) missingFields.push('Item Name / Product Title');
        if (!parsedCost || parsedCost <= 0) missingFields.push('Cost (৳)');
        if (missingFields.length > 0) {
            const msg = `Data save hoyni — ei mandatory field-gulote data dite hobe: ${missingFields.join(', ')}.`;
            if (isJsonApiRequest(req)) return res.status(422).json({ message: msg });
            return inertiaRedirect(req, res, req.get('Referer') || '/products/item-information', { error: msg });
        }

        const computeEan13CheckDigit = (twelveDigits) => {
            const digits = String(twelveDigits || '').replace(/\D/g, '').slice(0, 12).padStart(12, '0');
            let sum = 0;
            for (let i = 0; i < 12; i += 1) {
                sum += Number(digits[i]) * (i % 2 === 0 ? 1 : 3);
            }
            return (10 - (sum % 10)) % 10;
        };

        const generateDefaultInHouseEan13 = (supId, productId) => {
            const supPart = String(Number(supId) || 0).replace(/\D/g, '').slice(-4).padStart(4, '0');
            const serialPart = String(Number(productId) || Math.floor(100000 + Math.random() * 899999))
                .replace(/\D/g, '')
                .slice(-6)
                .padStart(6, '0');
            const base12 = `20${supPart}${serialPart}`;
            return `${base12}${computeEan13CheckDigit(base12)}`;
        };

        const findDuplicateBarcodeProduct = (code, excludeId = null) => {
            const norm = String(code || '').trim().toLowerCase();
            if (!norm) return null;
            return store.forTeam(store.products, teamId).find((item) => {
                if (excludeId !== null && Number(item.id) === Number(excludeId)) return false;
                const primary = String(item.barcode || '').trim().toLowerCase();
                const alt = String(item.alternate_barcode || '').trim().toLowerCase();
                return (primary && primary === norm) || (alt && alt === norm);
            });
        };

        const id = store.genId();
        const unitPrice = Number(req.body.selling_price ?? req.body.retail_price ?? req.body.unit_price ?? 0);
        const mrpPrice = Number(req.body.mrp ?? unitPrice);
        const cat = req.body.category_id ? store.getCategory(req.body.category_id, teamId) : null;
        const br = req.body.brand_id ? store.getBrand(req.body.brand_id, teamId) : null;
        const grp = req.body.product_group_id ? store.getProductGroup(req.body.product_group_id, teamId) : null;
        const sup = req.body.supplier_id ? store.getSupplier(req.body.supplier_id, teamId) : null;
        const isActive =
            req.body.status !== undefined
                ? String(req.body.status).toUpperCase() !== 'INACTIVE'
                : req.body.is_active !== false;

        const rawBarcodeSource = String(req.body.barcode_source || '').toLowerCase();
        const barcodeSource = ['manufacturer', 'in_house'].includes(rawBarcodeSource) ? rawBarcodeSource : 'in_house';
        const cleanBarcode = String(req.body.barcode || '').trim();
        if (barcodeSource === 'manufacturer' && !cleanBarcode) {
            const msg = 'Please scan or enter the Manufacturer Barcode, or switch to In-House Barcode mode.';
            if (isJsonApiRequest(req)) return res.status(422).json({ message: msg });
            return inertiaRedirect(req, res, req.get('Referer') || '/products/item-information', { error: msg });
        }

        const finalBarcode = cleanBarcode || generateDefaultInHouseEan13(sup?.id, id);
        const cleanAltBarcode = String(req.body.alternate_barcode || '').trim();

        const dupPrimary = findDuplicateBarcodeProduct(finalBarcode);
        if (dupPrimary) {
            const msg = `Barcode "${finalBarcode}" is already assigned to "${dupPrimary.name}" (SKU: ${dupPrimary.sku || 'N/A'}).`;
            if (isJsonApiRequest(req)) return res.status(422).json({ message: msg });
            return inertiaRedirect(req, res, req.get('Referer') || '/products/item-information', { error: msg });
        }
        if (cleanAltBarcode) {
            if (cleanAltBarcode.toLowerCase() === finalBarcode.toLowerCase()) {
                const msg = 'Alternate Barcode must be different from Primary Barcode.';
                if (isJsonApiRequest(req)) return res.status(422).json({ message: msg });
                return inertiaRedirect(req, res, req.get('Referer') || '/products/item-information', { error: msg });
            }
            const dupAlt = findDuplicateBarcodeProduct(cleanAltBarcode);
            if (dupAlt) {
                const msg = `Alternate Barcode "${cleanAltBarcode}" is already assigned to "${dupAlt.name}".`;
                if (isJsonApiRequest(req)) return res.status(422).json({ message: msg });
                return inertiaRedirect(req, res, req.get('Referer') || '/products/item-information', { error: msg });
            }
        }

        const rawFormat = String(req.body.barcode_format || '').toUpperCase();
        const finalBarcodeFormat = ['EAN-13', 'UPC-A', 'EAN-8', 'CODE-128'].includes(rawFormat)
            ? rawFormat
            : /^\d{13}$/.test(finalBarcode)
            ? 'EAN-13'
            : /^\d{12}$/.test(finalBarcode)
            ? 'UPC-A'
            : /^\d{8}$/.test(finalBarcode)
            ? 'EAN-8'
            : 'CODE-128';

        const teamTaxRule = store.getTeamTaxRule(teamId);
        const productTaxRate =
            req.body.tax_rate !== undefined && req.body.tax_rate !== null && req.body.tax_rate !== ''
                ? Math.max(0, Math.min(100, Number(req.body.tax_rate) || 0))
                : teamTaxRule.tax_rate;
        const productTaxType = ['exclusive', 'inclusive', 'exempt'].includes(String(req.body.tax_type || '').toLowerCase())
            ? String(req.body.tax_type).toLowerCase()
            : teamTaxRule.tax_type;
        const vatCalc = store.computeProductVat(unitPrice, productTaxRate, productTaxType);
        const prod = {
            id,
            team_id: teamId,
            product_code: String(req.body.product_code || `PRD-${String(id).padStart(4, '0')}`).trim(),
            product_type: ['simple', 'variable', 'service', 'combo'].includes(String(req.body.product_type || '').toLowerCase())
                ? String(req.body.product_type).toLowerCase()
                : 'simple',
            name: rawName,
            sku: String(req.body.sku || `SKU-${id}`).trim(),
            barcode: finalBarcode,
            barcode_source: barcodeSource,
            barcode_format: finalBarcodeFormat,
            alternate_barcode: cleanAltBarcode,
            category_id: cat?.id || null,
            brand_id: br?.id || null,
            product_group_id: grp?.id || null,
            supplier_id: sup?.id || null,
            size_style: String(req.body.size_style || '').trim(),
            unit: String(req.body.unit || 'pcs').trim(),
            cost_price: Number(req.body.cost_price || 0),
            unit_price: unitPrice,
            selling_price: unitPrice,
            mrp: mrpPrice > 0 ? mrpPrice : unitPrice,
            tax_rate: productTaxRate,
            tax_type: productTaxType,
            vat_amount: vatCalc.vat_amount,
            net_price_excl_vat: vatCalc.net_price_excl_vat,
            gross_price_incl_vat: vatCalc.gross_price_incl_vat,
            reorder_level: Number(req.body.reorder_level ?? 10),
            reorder_quantity: Number(req.body.reorder_quantity || 10),
            warranty_days: Number(req.body.warranty_days || 0),
            is_serialized: Boolean(req.body.is_serialized),
            has_variants: String(req.body.product_type || '').toLowerCase() === 'variable',
            is_active: isActive,
            image_url: null,
            description: String(req.body.description || '').trim(),
            variants: [],
        };
        store.products.push(prod);

        const initialQty = Number(req.body.initial_stock || req.body.initial_stock_quantity || req.body.opening_stock || 0);
        const requestedWhId = req.body.warehouse_id || req.body.initial_warehouse_id;
        const targetWh = requestedWhId
            ? store.getWarehouse(requestedWhId, teamId)
            : store.forTeam(store.warehouses, teamId)[0] || null;
        if (initialQty > 0 && targetWh) {
            store.addWarehouseStock(
                id,
                targetWh.id,
                initialQty,
                prod.cost_price,
                'Initial Product Opening Stock',
                'manual',
                id,
                req.currentUser?.id || 2,
                teamId
            );
        }
        store.persist();
        if (isJsonApiRequest(req)) {
            return res.status(201).json({
                product: store.hydrateProduct(prod),
                message: `Item "${prod.name}" saved successfully.`,
            });
        }
        const redirectTarget = req.body.redirect_to === 'item-information' ? '/products/item-information' : '/products';
        return inertiaRedirect(req, res, redirectTarget, { success: `Product "${prod.name}" created.` });
    });

    router.get('/products/lookup-barcode', (req, res) => {
        const teamId = getTeamId(req);
        const barcode = String(req.query.barcode || '').trim().toLowerCase();
        const found = store
            .forTeam(store.products, teamId)
            .find(
                (p) =>
                    (p.barcode && String(p.barcode).trim().toLowerCase() === barcode) ||
                    (p.alternate_barcode && String(p.alternate_barcode).trim().toLowerCase() === barcode) ||
                    (p.sku && String(p.sku).trim().toLowerCase() === barcode)
            );
        if (found) {
            return res.json({ found: true, product: store.hydrateProduct(found) });
        }
        return res.json({ found: false, product: null });
    });

    router.get('/products/export', (req, res) => {
        const teamId = getTeamId(req);
        const rows = [['ID', 'Name', 'SKU', 'Barcode', 'Cost Price', 'Selling Price', 'VAT Rate (%)', 'Tax Type', 'VAT Amount', 'Total Stock']];
        store
            .forTeam(store.products, teamId)
            .map(store.hydrateProduct)
            .forEach((p) => {
                rows.push([
                    p.id,
                    `"${p.name.replace(/"/g, '""')}"`,
                    p.sku,
                    p.barcode || '',
                    p.cost_price,
                    p.selling_price,
                    p.tax_rate,
                    p.tax_type,
                    p.vat_amount,
                    p.total_stock,
                ]);
            });
        res.setHeader('Content-Type', 'text/csv');
        res.setHeader('Content-Disposition', 'attachment; filename="products-catalog.csv"');
        return res.send(rows.map((r) => r.join(',')).join('\n'));
    });

    router.post('/products/import', (req, res) => {
        return inertiaRedirect(req, res, '/products', { success: 'Catalog import processed.' });
    });

    router.get('/products/:product/edit', (req, res) => {
        const teamId = getTeamId(req);
        const prod = store.getProduct(req.params.product, teamId);
        if (!prod) return res.redirect('/products');
        return renderInertia(req, res, 'Products/Edit', {
            product: store.hydrateProduct(prod),
            categories: store.forTeam(store.categories, teamId),
            brands: store.forTeam(store.brands, teamId),
            productGroups: store.ensureDefaultProductGroupsForTeam(teamId),
            units: store.ensureDefaultUnitsForTeam(teamId),
            warehouses: store.forTeam(store.warehouses, teamId),
        });
    });

    const handleProductUpdate = (req, res, next) => {
        if (['categories', 'brands', 'units', 'product-groups', 'item-information'].includes(String(req.params.product || '').toLowerCase())) {
            return next();
        }
        const teamId = getTeamId(req);
        const prod = store.getProduct(req.params.product, teamId);
        if (!prod) {
            if (isJsonApiRequest(req)) return res.status(404).json({ message: 'Item not found.' });
            return inertiaRedirect(req, res, '/products', { error: 'Product not found.' });
        }
        const price = req.body.selling_price ?? req.body.retail_price ?? req.body.unit_price;
        const nextName = req.body.name !== undefined ? String(req.body.name || '').trim() : String(prod.name || '').trim();
        const nextCost = req.body.cost_price !== undefined ? Number(req.body.cost_price || 0) : Number(prod.cost_price || 0);
        const missingUpdateFields = [];
        if (!nextName) missingUpdateFields.push('Item Name / Product Title');
        if (!nextCost || nextCost <= 0) missingUpdateFields.push('Cost (৳)');
        if (missingUpdateFields.length > 0) {
            const msg = `Data save hoyni — ei mandatory field-gulote data dite hobe: ${missingUpdateFields.join(', ')}.`;
            if (isJsonApiRequest(req)) return res.status(422).json({ message: msg });
            return inertiaRedirect(req, res, req.get('Referer') || '/products/item-information', { error: msg });
        }
        const cat = req.body.category_id ? store.getCategory(req.body.category_id, teamId) : null;
        const br = req.body.brand_id ? store.getBrand(req.body.brand_id, teamId) : null;
        const grp = req.body.product_group_id ? store.getProductGroup(req.body.product_group_id, teamId) : null;
        const sup = req.body.supplier_id ? store.getSupplier(req.body.supplier_id, teamId) : null;
        const nextActive =
            req.body.status !== undefined
                ? String(req.body.status).toUpperCase() !== 'INACTIVE'
                : req.body.is_active !== undefined
                ? Boolean(req.body.is_active)
                : prod.is_active !== false;

        const nextBarcodeSource =
            req.body.barcode_source !== undefined && ['manufacturer', 'in_house'].includes(String(req.body.barcode_source).toLowerCase())
                ? String(req.body.barcode_source).toLowerCase()
                : prod.barcode_source || 'in_house';
        const nextBarcode = req.body.barcode !== undefined ? String(req.body.barcode || '').trim() : String(prod.barcode || '').trim();
        const nextAltBarcode =
            req.body.alternate_barcode !== undefined
                ? String(req.body.alternate_barcode || '').trim()
                : String(prod.alternate_barcode || '').trim();

        if (nextBarcodeSource === 'manufacturer' && !nextBarcode) {
            const msg = 'Please scan or enter the Manufacturer Barcode, or switch to In-House Barcode mode.';
            if (isJsonApiRequest(req)) return res.status(422).json({ message: msg });
            return inertiaRedirect(req, res, req.get('Referer') || '/products/item-information', { error: msg });
        }

        const findDupOnUpdate = (code) => {
            const norm = String(code || '').trim().toLowerCase();
            if (!norm) return null;
            return store.forTeam(store.products, teamId).find((item) => {
                if (Number(item.id) === Number(prod.id)) return false;
                const primary = String(item.barcode || '').trim().toLowerCase();
                const alt = String(item.alternate_barcode || '').trim().toLowerCase();
                return (primary && primary === norm) || (alt && alt === norm);
            });
        };

        if (nextBarcode) {
            const dupPrimary = findDupOnUpdate(nextBarcode);
            if (dupPrimary) {
                const msg = `Barcode "${nextBarcode}" is already assigned to "${dupPrimary.name}" (SKU: ${dupPrimary.sku || 'N/A'}).`;
                if (isJsonApiRequest(req)) return res.status(422).json({ message: msg });
                return inertiaRedirect(req, res, req.get('Referer') || '/products/item-information', { error: msg });
            }
        }
        if (nextAltBarcode) {
            if (nextBarcode && nextAltBarcode.toLowerCase() === nextBarcode.toLowerCase()) {
                const msg = 'Alternate Barcode must be different from Primary Barcode.';
                if (isJsonApiRequest(req)) return res.status(422).json({ message: msg });
                return inertiaRedirect(req, res, req.get('Referer') || '/products/item-information', { error: msg });
            }
            const dupAlt = findDupOnUpdate(nextAltBarcode);
            if (dupAlt) {
                const msg = `Alternate Barcode "${nextAltBarcode}" is already assigned to "${dupAlt.name}".`;
                if (isJsonApiRequest(req)) return res.status(422).json({ message: msg });
                return inertiaRedirect(req, res, req.get('Referer') || '/products/item-information', { error: msg });
            }
        }

        const nextRawFormat = req.body.barcode_format !== undefined ? String(req.body.barcode_format || '').toUpperCase() : prod.barcode_format;
        const nextBarcodeFormat = ['EAN-13', 'UPC-A', 'EAN-8', 'CODE-128'].includes(nextRawFormat)
            ? nextRawFormat
            : /^\d{13}$/.test(nextBarcode)
            ? 'EAN-13'
            : /^\d{12}$/.test(nextBarcode)
            ? 'UPC-A'
            : /^\d{8}$/.test(nextBarcode)
            ? 'EAN-8'
            : 'CODE-128';

        const teamTaxRule = store.getTeamTaxRule(teamId);
        const nextSellingPrice = price !== undefined ? Number(price) : Number(prod.selling_price ?? prod.unit_price ?? 0);
        const nextTaxRate =
            req.body.tax_rate !== undefined && req.body.tax_rate !== null && req.body.tax_rate !== ''
                ? Math.max(0, Math.min(100, Number(req.body.tax_rate) || 0))
                : prod.tax_rate !== undefined && prod.tax_rate !== null
                  ? Number(prod.tax_rate)
                  : teamTaxRule.tax_rate;
        const nextTaxType = ['exclusive', 'inclusive', 'exempt'].includes(String(req.body.tax_type || '').toLowerCase())
            ? String(req.body.tax_type).toLowerCase()
            : prod.tax_type || teamTaxRule.tax_type;
        const vatCalc = store.computeProductVat(nextSellingPrice, nextTaxRate, nextTaxType);
        Object.assign(prod, {
            product_code: req.body.product_code !== undefined ? String(req.body.product_code).trim() : prod.product_code,
            product_type:
                req.body.product_type !== undefined && ['simple', 'variable', 'service', 'combo'].includes(String(req.body.product_type).toLowerCase())
                    ? String(req.body.product_type).toLowerCase()
                    : prod.product_type || 'simple',
            name: req.body.name !== undefined ? String(req.body.name).trim() : prod.name,
            sku: req.body.sku !== undefined ? String(req.body.sku).trim() : prod.sku,
            barcode: nextBarcode,
            barcode_source: nextBarcodeSource,
            barcode_format: nextBarcodeFormat,
            alternate_barcode: nextAltBarcode,
            category_id: req.body.category_id !== undefined ? (cat ? cat.id : null) : prod.category_id,
            brand_id: req.body.brand_id !== undefined ? (br ? br.id : null) : prod.brand_id,
            product_group_id: req.body.product_group_id !== undefined ? (grp ? grp.id : null) : prod.product_group_id,
            supplier_id: req.body.supplier_id !== undefined ? (sup ? sup.id : null) : prod.supplier_id || null,
            size_style: req.body.size_style !== undefined ? String(req.body.size_style || '').trim() : prod.size_style || '',
            unit: req.body.unit ?? prod.unit,
            cost_price: req.body.cost_price !== undefined ? Number(req.body.cost_price) : prod.cost_price,
            unit_price: price !== undefined ? Number(price) : prod.unit_price,
            selling_price: price !== undefined ? Number(price) : prod.selling_price,
            mrp: req.body.mrp !== undefined ? Number(req.body.mrp) : (price !== undefined ? Math.max(Number(prod.mrp || 0), Number(price)) : prod.mrp),
            tax_rate: nextTaxRate,
            tax_type: nextTaxType,
            vat_amount: vatCalc.vat_amount,
            net_price_excl_vat: vatCalc.net_price_excl_vat,
            gross_price_incl_vat: vatCalc.gross_price_incl_vat,
            reorder_level: req.body.reorder_level !== undefined ? Number(req.body.reorder_level) : prod.reorder_level,
            warranty_days: req.body.warranty_days !== undefined ? Number(req.body.warranty_days) : prod.warranty_days,
            is_serialized: req.body.is_serialized !== undefined ? Boolean(req.body.is_serialized) : prod.is_serialized,
            is_active: nextActive,
            description: req.body.description !== undefined ? String(req.body.description || '').trim() : prod.description,
        });
        store.persist();
        if (isJsonApiRequest(req)) {
            return res.json({
                product: store.hydrateProduct(prod),
                message: `Item "${prod.name}" updated successfully.`,
            });
        }
        const redirectTarget = req.body.redirect_to === 'item-information' ? '/products/item-information' : '/products';
        return inertiaRedirect(req, res, redirectTarget, { success: 'Product updated.' });
    };

    router.put('/products/:product', handleProductUpdate);
    router.post('/products/:product', handleProductUpdate);

    router.delete('/products/:product', (req, res) => {
        const teamId = getTeamId(req);
        const idx = store.products.findIndex((p) => p.id === Number(req.params.product) && Number(p.team_id) === teamId);
        let removedName = 'Product';
        if (idx >= 0) {
            removedName = store.products[idx].name || 'Product';
            store.products.splice(idx, 1);
            store.persist();
        }
        if (isJsonApiRequest(req)) {
            return res.json({ deleted: idx >= 0, id: Number(req.params.product), message: `Item "${removedName}" deleted.` });
        }
        return inertiaRedirect(req, res, '/products', { success: 'Product deleted.' });
    });

    router.get('/products/:product/inspect', (req, res) => {
        const teamId = getTeamId(req);
        const prod = store.getProduct(req.params.product, teamId);
        if (!prod) return res.status(404).json({ error: 'Not found' });
        const levels = store
            .forTeam(store.stockLevels, teamId)
            .filter((sl) => sl.product_id === prod.id)
            .map((sl) => {
                const w = store.getWarehouse(sl.warehouse_id, teamId);
                const onHand = Number(sl.quantity || 0);
                const reserved = Number(sl.reserved_quantity || 0);
                return {
                    warehouse_id: sl.warehouse_id,
                    warehouse_name: w?.name || 'Warehouse',
                    quantity_on_hand: onHand,
                    quantity_reserved: reserved,
                    quantity_available: Math.max(0, onHand - reserved),
                    valuation: onHand * Number(prod.cost_price || 0),
                };
            });
        const code = prod.barcode || prod.sku;
        return res.json({
            levels,
            barcode_value: code,
            barcode_svg: makeBarcodeSvg(code),
        });
    });

    // Categories (both /categories and /products/categories)
    router.get('/categories', (req, res) => {
        const teamId = getTeamId(req);
        if (!teamId) return res.redirect('/admin');
        const search = String(req.query.search || '').toLowerCase();
        const teamCategories = store.forTeam(store.categories, teamId);
        const teamProducts = store.forTeam(store.products, teamId);

        let list = teamCategories.map((c) => ({
            ...c,
            products_count: teamProducts.filter((p) => p.category_id === c.id).length,
        }));
        if (search) list = list.filter((c) => c.name.toLowerCase().includes(search));
        return renderInertia(req, res, 'Categories/Index', {
            categories: store.paginate(list, req.query.page, 15, '/categories', req.query),
            metrics: { total_categories: teamCategories.length },
            parentOptions: teamCategories,
            filters: { search: req.query.search || '' },
        });
    });

    const createCategory = (req, res) => {
        const teamId = getTeamId(req);
        if (!teamId) {
            if (isJsonApiRequest(req)) return res.status(403).json({ message: 'No active workspace.' });
            return inertiaRedirect(req, res, '/admin', { error: 'No active workspace.' });
        }
        const name = String(req.body.name || '').trim();
        if (!name) {
            if (isJsonApiRequest(req)) return res.status(422).json({ message: 'Category name is required.', errors: { name: ['Category name is required.'] } });
            return inertiaRedirect(req, res, req.get('Referer') || '/categories', { error: 'Category name is required.' });
        }
        const parent = req.body.parent_id ? store.getCategory(req.body.parent_id, teamId) : null;
        const code = String(req.body.code || '').trim().toUpperCase() || name.replace(/[^A-Za-z0-9]/g, '').slice(0, 3).toUpperCase() || 'CAT';
        const category = {
            id: store.genId(),
            team_id: teamId,
            name,
            code,
            slug: store.slugify(name),
            parent_id: parent?.id || null,
            description: String(req.body.description || '').trim(),
        };
        store.categories.push(category);
        store.persist();
        if (isJsonApiRequest(req)) {
            return res.status(201).json({ category });
        }
        return inertiaRedirect(req, res, req.get('Referer') || '/categories', { success: 'Category created.' });
    };
    const updateCategory = (req, res) => {
        const teamId = getTeamId(req);
        const c = store.getCategory(req.params.category, teamId);
        if (c) {
            if (req.body.name) {
                c.name = String(req.body.name).trim();
                c.slug = store.slugify(c.name);
            }
            if (req.body.code !== undefined) c.code = String(req.body.code || '').trim().toUpperCase();
            if (req.body.description !== undefined) c.description = req.body.description;
            store.persist();
        }
        return inertiaRedirect(req, res, req.get('Referer') || '/categories', { success: 'Category updated.' });
    };
    const deleteCategory = (req, res) => {
        const teamId = getTeamId(req);
        const idx = store.categories.findIndex((c) => c.id === Number(req.params.category) && Number(c.team_id) === teamId);
        if (idx >= 0) {
            store.categories.splice(idx, 1);
            store.persist();
        }
        return inertiaRedirect(req, res, req.get('Referer') || '/categories', { success: 'Category deleted.' });
    };

    router.post('/categories', createCategory);
    router.put('/categories/:category', updateCategory);
    router.delete('/categories/:category', deleteCategory);
    router.post('/products/categories', createCategory);
    router.put('/products/categories/:category', updateCategory);
    router.delete('/products/categories/:category', deleteCategory);

    // Brands (both /brands and /products/brands)
    router.get('/brands', (req, res) => {
        const teamId = getTeamId(req);
        if (!teamId) return res.redirect('/admin');
        const search = String(req.query.search || '').toLowerCase();
        const teamBrands = store.forTeam(store.brands, teamId);
        const teamProducts = store.forTeam(store.products, teamId);

        let list = teamBrands.map((b) => ({
            ...b,
            products_count: teamProducts.filter((p) => p.brand_id === b.id).length,
        }));
        if (search) list = list.filter((b) => b.name.toLowerCase().includes(search));
        return renderInertia(req, res, 'Brands/Index', {
            brands: store.paginate(list, req.query.page, 15, '/brands', req.query),
            metrics: { total_brands: teamBrands.length },
            filters: { search: req.query.search || '' },
        });
    });

    const createBrand = (req, res) => {
        const teamId = getTeamId(req);
        if (!teamId) {
            if (isJsonApiRequest(req)) return res.status(403).json({ message: 'No active workspace.' });
            return inertiaRedirect(req, res, '/admin', { error: 'No active workspace.' });
        }
        const name = String(req.body.name || '').trim();
        if (!name) {
            if (isJsonApiRequest(req)) return res.status(422).json({ message: 'Brand name is required.', errors: { name: ['Brand name is required.'] } });
            return inertiaRedirect(req, res, req.get('Referer') || '/brands', { error: 'Brand name is required.' });
        }
        const code = String(req.body.code || '').trim().toUpperCase() || name.replace(/[^A-Za-z0-9]/g, '').slice(0, 3).toUpperCase() || 'BRD';
        const brand = {
            id: store.genId(),
            team_id: teamId,
            name,
            code,
            slug: store.slugify(name),
            description: String(req.body.description || '').trim(),
        };
        store.brands.push(brand);
        store.persist();
        if (isJsonApiRequest(req)) {
            return res.status(201).json({ brand });
        }
        return inertiaRedirect(req, res, req.get('Referer') || '/brands', { success: 'Brand created.' });
    };
    const updateBrand = (req, res) => {
        const teamId = getTeamId(req);
        const b = store.getBrand(req.params.brand, teamId);
        if (b) {
            if (req.body.name) {
                b.name = String(req.body.name).trim();
                b.slug = store.slugify(b.name);
            }
            if (req.body.code !== undefined) b.code = String(req.body.code || '').trim().toUpperCase();
            if (req.body.description !== undefined) b.description = req.body.description;
            store.persist();
        }
        return inertiaRedirect(req, res, req.get('Referer') || '/brands', { success: 'Brand updated.' });
    };
    const deleteBrand = (req, res) => {
        const teamId = getTeamId(req);
        const idx = store.brands.findIndex((b) => b.id === Number(req.params.brand) && Number(b.team_id) === teamId);
        if (idx >= 0) {
            store.brands.splice(idx, 1);
            store.persist();
        }
        return inertiaRedirect(req, res, req.get('Referer') || '/brands', { success: 'Brand deleted.' });
    };

    router.post('/brands', createBrand);
    router.put('/brands/:brand', updateBrand);
    router.delete('/brands/:brand', deleteBrand);
    router.post('/products/brands', createBrand);
    router.put('/products/brands/:brand', updateBrand);
    router.delete('/products/brands/:brand', deleteBrand);

    // Product Units (both /units and /products/units)
    router.get('/units', (req, res) => {
        const teamId = getTeamId(req);
        if (!teamId) return res.redirect('/admin');
        const search = String(req.query.search || '').trim().toLowerCase();
        const teamUnits = store.ensureDefaultUnitsForTeam(teamId);
        const teamProducts = store.forTeam(store.products, teamId);

        let list = teamUnits.map((u) => {
            const shortKey = String(u.short_name || '').trim().toLowerCase();
            const count = teamProducts.filter((p) => String(p.unit || '').trim().toLowerCase() === shortKey).length;
            return {
                ...u,
                products_count: count,
            };
        });

        const sortedByUsage = [...list].sort((a, b) => b.products_count - a.products_count);
        const topUnit = sortedByUsage[0] && sortedByUsage[0].products_count > 0 ? sortedByUsage[0] : null;
        const unitShortSet = new Set(teamUnits.map((u) => String(u.short_name || '').trim().toLowerCase()));
        const assignedProducts = teamProducts.filter((p) => unitShortSet.has(String(p.unit || '').trim().toLowerCase())).length;

        if (search) {
            list = list.filter(
                (u) =>
                    String(u.name || '').toLowerCase().includes(search) ||
                    String(u.short_name || '').toLowerCase().includes(search) ||
                    String(u.description || '').toLowerCase().includes(search)
            );
        }

        return renderInertia(req, res, 'Units/Index', {
            units: store.paginate(list, req.query.page, 15, '/units', req.query),
            metrics: {
                total_units: teamUnits.length,
                decimal_units: teamUnits.filter((u) => Boolean(u.allow_decimal)).length,
                top_unit_name: topUnit ? `${topUnit.name} (${String(topUnit.short_name || '').toUpperCase()})` : 'N/A',
                top_unit_count: topUnit ? topUnit.products_count : 0,
                assigned_products: assignedProducts,
            },
            filters: { search: req.query.search || '' },
        });
    });

    const createUnit = (req, res) => {
        const teamId = getTeamId(req);
        if (!teamId) {
            if (isJsonApiRequest(req)) return res.status(403).json({ message: 'No active workspace.' });
            return inertiaRedirect(req, res, '/admin', { error: 'No active workspace.' });
        }

        const teamUnits = store.ensureDefaultUnitsForTeam(teamId);
        const name = String(req.body.name || '').trim();
        let shortName = String(req.body.short_name || '').trim();
        if (!shortName && name) {
            shortName = name.replace(/[^A-Za-z0-9]/g, '').slice(0, 8) || name.slice(0, 8);
        }
        const normalizedShort = shortName.toLowerCase();

        if (!name) {
            if (isJsonApiRequest(req)) return res.status(422).json({ message: 'Unit name is required.', errors: { name: ['Unit name is required.'] } });
            if (req.session) req.session.errors = { name: 'Unit name is required.' };
            return inertiaRedirect(req, res, '/units');
        }
        if (!normalizedShort) {
            if (isJsonApiRequest(req)) return res.status(422).json({ message: 'Short name / symbol is required.', errors: { short_name: ['Short name / symbol is required.'] } });
            if (req.session) req.session.errors = { short_name: 'Short name / symbol is required.' };
            return inertiaRedirect(req, res, '/units');
        }

        const duplicate = teamUnits.find(
            (u) =>
                String(u.short_name || '').trim().toLowerCase() === normalizedShort ||
                String(u.name || '').trim().toLowerCase() === name.toLowerCase()
        );
        if (duplicate) {
            const msg = `Unit "${duplicate.name} (${duplicate.short_name})" already exists.`;
            if (isJsonApiRequest(req)) return res.status(422).json({ message: msg, errors: { short_name: [msg] } });
            if (req.session) req.session.errors = { short_name: msg };
            return inertiaRedirect(req, res, '/units');
        }

        const unit = {
            id: store.genId(),
            team_id: teamId,
            name,
            short_name: normalizedShort,
            allow_decimal: Boolean(req.body.allow_decimal),
            description: String(req.body.description || '').trim(),
            is_active: req.body.is_active !== false,
        };
        store.units.push(unit);
        store.persist();

        if (isJsonApiRequest(req)) {
            return res.status(201).json({ unit });
        }
        return inertiaRedirect(req, res, req.get('Referer') || '/units', { success: `Unit "${unit.name}" (${unit.short_name.toUpperCase()}) saved.` });
    };

    const updateUnit = (req, res) => {
        const teamId = getTeamId(req);
        const u = store.getUnit(req.params.unit, teamId);
        if (u) {
            const teamUnits = store.ensureDefaultUnitsForTeam(teamId);
            const name = req.body.name !== undefined ? String(req.body.name || '').trim() : u.name;
            const shortName = req.body.short_name !== undefined ? String(req.body.short_name || '').trim().toLowerCase() : u.short_name;

            if (!name) {
                if (req.session) req.session.errors = { name: 'Unit name is required.' };
                return inertiaRedirect(req, res, '/units');
            }
            if (!shortName) {
                if (req.session) req.session.errors = { short_name: 'Short name / symbol is required.' };
                return inertiaRedirect(req, res, '/units');
            }

            const duplicate = teamUnits.find(
                (x) =>
                    Number(x.id) !== Number(u.id) &&
                    (String(x.short_name || '').trim().toLowerCase() === shortName ||
                        String(x.name || '').trim().toLowerCase() === name.toLowerCase())
            );
            if (duplicate) {
                if (req.session) req.session.errors = { short_name: `Unit "${duplicate.name} (${duplicate.short_name})" already exists.` };
                return inertiaRedirect(req, res, '/units');
            }

            const prevShort = String(u.short_name || '').trim().toLowerCase();
            Object.assign(u, {
                name,
                short_name: shortName,
                allow_decimal: req.body.allow_decimal !== undefined ? Boolean(req.body.allow_decimal) : u.allow_decimal,
                description: req.body.description !== undefined ? String(req.body.description || '').trim() : u.description,
                is_active: req.body.is_active !== undefined ? Boolean(req.body.is_active) : u.is_active,
            });

            if (prevShort && prevShort !== shortName) {
                store.forTeam(store.products, teamId).forEach((p) => {
                    if (String(p.unit || '').trim().toLowerCase() === prevShort) {
                        p.unit = shortName;
                    }
                });
            }
            store.persist();
        }
        return inertiaRedirect(req, res, req.get('Referer') || '/units', { success: 'Product unit updated.' });
    };

    const deleteUnit = (req, res) => {
        const teamId = getTeamId(req);
        const idx = store.units.findIndex((u) => u.id === Number(req.params.unit) && Number(u.team_id) === teamId);
        if (idx >= 0) {
            store.units.splice(idx, 1);
            store.persist();
        }
        return inertiaRedirect(req, res, req.get('Referer') || '/units', { success: 'Product unit deleted.' });
    };

    router.get('/products/units', (req, res) => {
        const teamId = getTeamId(req);
        if (!teamId) return res.status(403).json({ units: [] });
        return res.json({ units: store.ensureDefaultUnitsForTeam(teamId) });
    });
    router.post('/units', createUnit);
    router.put('/units/:unit', updateUnit);
    router.delete('/units/:unit', deleteUnit);
    router.post('/products/units', createUnit);

    // Product Groups (both /product-groups and /products/product-groups)
    function deriveGroupCode(name) {
        const words = String(name || '')
            .trim()
            .split(/\s+/)
            .map((w) => w.replace(/[^A-Za-z0-9]/g, ''))
            .filter(Boolean);
        if (words.length >= 2) {
            return (words[0][0] + words[1][0]).toUpperCase();
        }
        const clean = (words[0] || 'PG').toUpperCase();
        return clean.slice(0, 4);
    }

    router.get('/product-groups', (req, res) => {
        const teamId = getTeamId(req);
        if (!teamId) return res.redirect('/admin');
        const search = String(req.query.search || '').trim().toLowerCase();
        const teamGroups = store.ensureDefaultProductGroupsForTeam(teamId);
        const teamProducts = store.forTeam(store.products, teamId);

        let list = teamGroups.map((g) => ({
            ...g,
            products_count: teamProducts.filter((p) => Number(p.product_group_id) === Number(g.id)).length,
        }));

        const sortedByUsage = [...list].sort((a, b) => b.products_count - a.products_count);
        const topGroup = sortedByUsage[0] && sortedByUsage[0].products_count > 0 ? sortedByUsage[0] : null;
        const assignedProducts = teamProducts.filter((p) => Boolean(p.product_group_id)).length;

        if (search) {
            list = list.filter(
                (g) =>
                    String(g.name || '').toLowerCase().includes(search) ||
                    String(g.code || '').toLowerCase().includes(search) ||
                    String(g.description || '').toLowerCase().includes(search)
            );
        }

        return renderInertia(req, res, 'ProductGroups/Index', {
            productGroups: store.paginate(list, req.query.page, 15, '/product-groups', req.query),
            metrics: {
                total_groups: teamGroups.length,
                decimal_groups: teamGroups.filter((g) => Boolean(g.allow_decimal)).length,
                top_group_name: topGroup ? topGroup.name : 'N/A',
                top_group_count: topGroup ? topGroup.products_count : 0,
                assigned_products: assignedProducts,
            },
            filters: { search: req.query.search || '' },
        });
    });

    const createProductGroup = (req, res) => {
        const teamId = getTeamId(req);
        if (!teamId) {
            if (isJsonApiRequest(req)) return res.status(403).json({ message: 'No active workspace.' });
            return inertiaRedirect(req, res, '/admin', { error: 'No active workspace.' });
        }

        const teamGroups = store.ensureDefaultProductGroupsForTeam(teamId);
        const name = String(req.body.name || '').trim().toUpperCase();
        const code = String(req.body.code || '').trim().toUpperCase() || deriveGroupCode(name);

        if (!name) {
            if (isJsonApiRequest(req)) return res.status(422).json({ message: 'Product Group Name is required.', errors: { name: ['Product Group Name is required.'] } });
            if (req.session) req.session.errors = { name: 'Product Group Name is required.' };
            return inertiaRedirect(req, res, '/product-groups');
        }

        const duplicate = teamGroups.find((g) => String(g.name || '').trim().toUpperCase() === name);
        if (duplicate) {
            const msg = `Product group "${duplicate.name}" already exists.`;
            if (isJsonApiRequest(req)) return res.status(422).json({ message: msg, errors: { name: [msg] } });
            if (req.session) req.session.errors = { name: msg };
            return inertiaRedirect(req, res, '/product-groups');
        }

        const group = {
            id: store.genId(),
            team_id: teamId,
            name,
            code,
            allow_decimal: Boolean(req.body.allow_decimal),
            description: String(req.body.description || '').trim(),
            is_active: req.body.is_active !== false,
        };
        store.productGroups.push(group);
        store.persist();

        if (isJsonApiRequest(req)) {
            return res.status(201).json({ product_group: group });
        }
        return inertiaRedirect(req, res, req.get('Referer') || '/product-groups', { success: `Product group "${group.name}" saved.` });
    };

    const updateProductGroup = (req, res) => {
        const teamId = getTeamId(req);
        const g = store.getProductGroup(req.params.group, teamId);
        if (g) {
            const teamGroups = store.ensureDefaultProductGroupsForTeam(teamId);
            const name = req.body.name !== undefined ? String(req.body.name || '').trim().toUpperCase() : g.name;
            const code = req.body.code !== undefined ? (String(req.body.code || '').trim().toUpperCase() || deriveGroupCode(name)) : g.code;

            if (!name) {
                if (req.session) req.session.errors = { name: 'Product Group Name is required.' };
                return inertiaRedirect(req, res, '/product-groups');
            }

            const duplicate = teamGroups.find(
                (x) => Number(x.id) !== Number(g.id) && String(x.name || '').trim().toUpperCase() === name
            );
            if (duplicate) {
                if (req.session) req.session.errors = { name: `Product group "${duplicate.name}" already exists.` };
                return inertiaRedirect(req, res, '/product-groups');
            }

            Object.assign(g, {
                name,
                code,
                allow_decimal: req.body.allow_decimal !== undefined ? Boolean(req.body.allow_decimal) : g.allow_decimal,
                description: req.body.description !== undefined ? String(req.body.description || '').trim() : g.description,
                is_active: req.body.is_active !== undefined ? Boolean(req.body.is_active) : g.is_active,
            });
            store.persist();
        }
        return inertiaRedirect(req, res, req.get('Referer') || '/product-groups', { success: 'Product group updated.' });
    };

    const deleteProductGroup = (req, res) => {
        const teamId = getTeamId(req);
        const targetId = Number(req.params.group);
        const idx = store.productGroups.findIndex((g) => g.id === targetId && Number(g.team_id) === teamId);
        if (idx >= 0) {
            store.productGroups.splice(idx, 1);
            store.forTeam(store.products, teamId).forEach((p) => {
                if (Number(p.product_group_id) === targetId) {
                    p.product_group_id = null;
                }
            });
            store.persist();
        }
        return inertiaRedirect(req, res, req.get('Referer') || '/product-groups', { success: 'Product group deleted.' });
    };

    router.get('/products/product-groups', (req, res) => {
        const teamId = getTeamId(req);
        if (!teamId) return res.status(403).json({ product_groups: [] });
        return res.json({ product_groups: store.ensureDefaultProductGroupsForTeam(teamId) });
    });
    router.post('/product-groups', createProductGroup);
    router.put('/product-groups/:group', updateProductGroup);
    router.delete('/product-groups/:group', deleteProductGroup);
    router.post('/products/product-groups', createProductGroup);

    // Warranties & Serials
    router.get('/warranties', (req, res) => {
        const teamId = getTeamId(req);
        if (!teamId) return res.redirect('/admin');
        const list = store.forTeam(store.serials, teamId).map((s) => ({
            ...s,
            product: store.getProduct(s.product_id, teamId),
            warehouse: store.getWarehouse(s.warehouse_id, teamId),
            customer: s.customer_id ? store.getCustomer(s.customer_id, teamId) : null,
        }));
        return renderInertia(req, res, 'Warranties/Index', {
            page_title: 'Serials & Warranties',
            warranty_labels: { in_stock: 'In Stock', sold: 'Sold / Active', defective: 'Defective' },
            serials: store.paginate(list, req.query.page, 15, '/warranties', req.query),
            warehouses: store.forTeam(store.warehouses, teamId),
            metrics: {
                in_stock_count: list.filter((s) => s.status === 'in_stock').length,
                active_warranties: list.filter((s) => s.status === 'sold').length,
                expiring_soon: 0,
                defective_count: list.filter((s) => s.status === 'defective').length,
            },
            filters: { search: req.query.search || '', status: req.query.status || '' },
        });
    });

    router.post('/warranties/:serial/defective', (req, res) => {
        const teamId = getTeamId(req);
        const s = store.serials.find((x) => x.id === Number(req.params.serial) && Number(x.team_id) === teamId);
        if (s) s.status = 'defective';
        return inertiaRedirect(req, res, '/warranties', { success: 'Serial marked defective.' });
    });

    return router;
}
