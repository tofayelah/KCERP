import express from 'express';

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
            metrics: {
                total_warehouses: teamWarehouses.length,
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
        const isFirst = teamWarehouses.length === 0;
        const w = {
            id: store.genId(),
            team_id: teamId,
            name: String(req.body.name || 'New Warehouse'),
            code: String(req.body.code || `WH-${teamWarehouses.length + 1}`),
            type: req.body.type || 'warehouse',
            address: req.body.address || '',
            phone: req.body.phone || '',
            email: req.body.email || '',
            is_default: isFirst ? true : Boolean(req.body.is_default),
            is_active: req.body.is_active !== false,
        };
        if (w.is_default) {
            store.warehouses.filter((x) => Number(x.team_id) === teamId).forEach((x) => (x.is_default = false));
        }
        store.warehouses.push(w);
        return inertiaRedirect(req, res, '/warehouses', { success: 'Warehouse created.' });
    });

    router.put('/warehouses/:warehouse', (req, res) => {
        const teamId = getTeamId(req);
        const w = store.getWarehouse(req.params.warehouse, teamId);
        if (w) {
            Object.assign(w, {
                name: req.body.name ?? w.name,
                code: req.body.code ?? w.code,
                type: req.body.type ?? w.type,
                address: req.body.address ?? w.address,
                phone: req.body.phone ?? w.phone,
                email: req.body.email ?? w.email,
                is_active: req.body.is_active !== undefined ? Boolean(req.body.is_active) : w.is_active,
            });
        }
        return inertiaRedirect(req, res, '/warehouses', { success: 'Warehouse updated.' });
    });

    router.post('/warehouses/:warehouse/set-default', (req, res) => {
        const teamId = getTeamId(req);
        const id = Number(req.params.warehouse);
        const target = store.getWarehouse(id, teamId);
        if (target) {
            store.warehouses.filter((w) => Number(w.team_id) === teamId).forEach((w) => (w.is_default = w.id === id));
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
        if (idx >= 0) store.warehouses.splice(idx, 1);
        return inertiaRedirect(req, res, '/warehouses', { success: 'Warehouse removed.' });
    });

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
                    const sku = (item.product?.sku || '').toLowerCase();
                    if (!name.includes(search) && !sku.includes(search)) return false;
                }
                return true;
            });

        const movements = [...teamStockMovements].reverse().map(store.hydrateStockMovement);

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
            filters: {
                tab: req.query.tab || 'stock',
                search: req.query.search || '',
                warehouse_id: req.query.warehouse_id || '',
                category_id: req.query.category_id || '',
            },
        });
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
            return inertiaRedirect(req, res, '/inventory', { success: 'Stock level adjusted.' });
        } catch (err) {
            return inertiaRedirect(req, res, '/inventory', { error: err.message });
        }
    });

    router.post('/inventory/transfer', (req, res) => {
        const teamId = getTeamId(req);
        try {
            store.transferStock({
                productId: req.body.product_id,
                fromWarehouseId: req.body.from_warehouse_id,
                toWarehouseId: req.body.to_warehouse_id,
                quantity: req.body.quantity,
                reason: req.body.reason,
                userId: req.currentUser?.id || 2,
                teamId,
            });
            return inertiaRedirect(req, res, '/inventory', { success: 'Stock transferred between warehouses.' });
        } catch (err) {
            return inertiaRedirect(req, res, '/inventory', { error: err.message });
        }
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

    router.get('/products/create', (req, res) => {
        const teamId = getTeamId(req);
        if (!teamId) return res.redirect('/admin');
        const teamWarehouses = store.forTeam(store.warehouses, teamId);
        const teamProducts = store.forTeam(store.products, teamId);
        const defWh = teamWarehouses.find((w) => w.is_default) || teamWarehouses[0];
        return renderInertia(req, res, 'Products/Create', {
            categories: store.forTeam(store.categories, teamId),
            brands: store.forTeam(store.brands, teamId),
            warehouses: teamWarehouses,
            defaultWarehouseId: defWh?.id || null,
            initialSku: `PROD-${String(teamProducts.length + 101).padStart(4, '0')}`,
        });
    });

    router.post('/products', (req, res) => {
        const teamId = getTeamId(req);
        if (!teamId) return inertiaRedirect(req, res, '/admin', { error: 'No active workspace.' });
        const id = store.genId();
        const unitPrice = Number(req.body.selling_price ?? req.body.unit_price ?? 0);
        const cat = req.body.category_id ? store.getCategory(req.body.category_id, teamId) : null;
        const br = req.body.brand_id ? store.getBrand(req.body.brand_id, teamId) : null;

        const prod = {
            id,
            team_id: teamId,
            name: String(req.body.name || 'New Product'),
            sku: String(req.body.sku || `SKU-${id}`),
            barcode: req.body.barcode || String(880000000000 + id),
            category_id: cat?.id || null,
            brand_id: br?.id || null,
            unit: req.body.unit || 'pcs',
            cost_price: Number(req.body.cost_price || 0),
            unit_price: unitPrice,
            selling_price: unitPrice,
            reorder_level: Number(req.body.reorder_level || 5),
            reorder_quantity: Number(req.body.reorder_quantity || 10),
            warranty_days: Number(req.body.warranty_days || 0),
            is_serialized: Boolean(req.body.is_serialized),
            has_variants: false,
            is_active: req.body.is_active !== false,
            image_url: null,
            description: req.body.description || '',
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
        return inertiaRedirect(req, res, '/products', { success: `Product "${prod.name}" created.` });
    });

    router.get('/products/lookup-barcode', (req, res) => {
        const teamId = getTeamId(req);
        const barcode = String(req.query.barcode || '').trim().toLowerCase();
        const found = store
            .forTeam(store.products, teamId)
            .find((p) => (p.barcode && p.barcode.toLowerCase() === barcode) || p.sku.toLowerCase() === barcode);
        if (found) {
            return res.json({ found: true, product: store.hydrateProduct(found) });
        }
        return res.json({ found: false, product: null });
    });

    router.get('/products/export', (req, res) => {
        const teamId = getTeamId(req);
        const rows = [['ID', 'Name', 'SKU', 'Barcode', 'Cost Price', 'Selling Price', 'Total Stock']];
        store
            .forTeam(store.products, teamId)
            .map(store.hydrateProduct)
            .forEach((p) => {
                rows.push([p.id, `"${p.name.replace(/"/g, '""')}"`, p.sku, p.barcode || '', p.cost_price, p.selling_price, p.total_stock]);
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
            warehouses: store.forTeam(store.warehouses, teamId),
        });
    });

    const handleProductUpdate = (req, res) => {
        const teamId = getTeamId(req);
        const prod = store.getProduct(req.params.product, teamId);
        if (prod) {
            const price = req.body.selling_price ?? req.body.unit_price;
            const cat = req.body.category_id ? store.getCategory(req.body.category_id, teamId) : null;
            const br = req.body.brand_id ? store.getBrand(req.body.brand_id, teamId) : null;
            Object.assign(prod, {
                name: req.body.name ?? prod.name,
                sku: req.body.sku ?? prod.sku,
                barcode: req.body.barcode ?? prod.barcode,
                category_id: req.body.category_id !== undefined ? (cat ? cat.id : null) : prod.category_id,
                brand_id: req.body.brand_id !== undefined ? (br ? br.id : null) : prod.brand_id,
                unit: req.body.unit ?? prod.unit,
                cost_price: req.body.cost_price !== undefined ? Number(req.body.cost_price) : prod.cost_price,
                unit_price: price !== undefined ? Number(price) : prod.unit_price,
                selling_price: price !== undefined ? Number(price) : prod.selling_price,
                reorder_level: req.body.reorder_level !== undefined ? Number(req.body.reorder_level) : prod.reorder_level,
                warranty_days: req.body.warranty_days !== undefined ? Number(req.body.warranty_days) : prod.warranty_days,
                is_serialized: req.body.is_serialized !== undefined ? Boolean(req.body.is_serialized) : prod.is_serialized,
                description: req.body.description ?? prod.description,
            });
        }
        return inertiaRedirect(req, res, '/products', { success: 'Product updated.' });
    };

    router.put('/products/:product', handleProductUpdate);
    router.post('/products/:product', handleProductUpdate);

    router.delete('/products/:product', (req, res) => {
        const teamId = getTeamId(req);
        const idx = store.products.findIndex((p) => p.id === Number(req.params.product) && Number(p.team_id) === teamId);
        if (idx >= 0) store.products.splice(idx, 1);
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
        if (!teamId) return inertiaRedirect(req, res, '/admin', { error: 'No active workspace.' });
        const name = String(req.body.name || 'New Category');
        const parent = req.body.parent_id ? store.getCategory(req.body.parent_id, teamId) : null;
        store.categories.push({
            id: store.genId(),
            team_id: teamId,
            name,
            slug: store.slugify(name),
            parent_id: parent?.id || null,
            description: req.body.description || '',
        });
        return inertiaRedirect(req, res, req.get('Referer') || '/categories', { success: 'Category created.' });
    };
    const updateCategory = (req, res) => {
        const teamId = getTeamId(req);
        const c = store.getCategory(req.params.category, teamId);
        if (c) {
            if (req.body.name) {
                c.name = String(req.body.name);
                c.slug = store.slugify(c.name);
            }
            if (req.body.description !== undefined) c.description = req.body.description;
        }
        return inertiaRedirect(req, res, req.get('Referer') || '/categories', { success: 'Category updated.' });
    };
    const deleteCategory = (req, res) => {
        const teamId = getTeamId(req);
        const idx = store.categories.findIndex((c) => c.id === Number(req.params.category) && Number(c.team_id) === teamId);
        if (idx >= 0) store.categories.splice(idx, 1);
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
        if (!teamId) return inertiaRedirect(req, res, '/admin', { error: 'No active workspace.' });
        const name = String(req.body.name || 'New Brand');
        store.brands.push({
            id: store.genId(),
            team_id: teamId,
            name,
            slug: store.slugify(name),
            description: req.body.description || '',
        });
        return inertiaRedirect(req, res, req.get('Referer') || '/brands', { success: 'Brand created.' });
    };
    const updateBrand = (req, res) => {
        const teamId = getTeamId(req);
        const b = store.getBrand(req.params.brand, teamId);
        if (b) {
            if (req.body.name) {
                b.name = String(req.body.name);
                b.slug = store.slugify(b.name);
            }
            if (req.body.description !== undefined) b.description = req.body.description;
        }
        return inertiaRedirect(req, res, req.get('Referer') || '/brands', { success: 'Brand updated.' });
    };
    const deleteBrand = (req, res) => {
        const teamId = getTeamId(req);
        const idx = store.brands.findIndex((b) => b.id === Number(req.params.brand) && Number(b.team_id) === teamId);
        if (idx >= 0) store.brands.splice(idx, 1);
        return inertiaRedirect(req, res, req.get('Referer') || '/brands', { success: 'Brand deleted.' });
    };

    router.post('/brands', createBrand);
    router.put('/brands/:brand', updateBrand);
    router.delete('/brands/:brand', deleteBrand);
    router.post('/products/brands', createBrand);
    router.put('/products/brands/:brand', updateBrand);
    router.delete('/products/brands/:brand', deleteBrand);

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
