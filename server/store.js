// Persistent JSON-backed store seeded with realistic data matching the Laravel seeders
import fs from 'fs';
import path from 'path';

const STORE_FILE = path.join(process.cwd(), 'storage', 'app', 'store-data.json');

const nowIso = () => new Date().toISOString();
const todayStr = () => new Date().toISOString().slice(0, 10);
const daysAgoStr = (days) => {
    const d = new Date();
    d.setDate(d.getDate() - days);
    return d.toISOString().slice(0, 10);
};
const daysAgoIso = (days) => {
    const d = new Date();
    d.setDate(d.getDate() - days);
    return d.toISOString();
};
const daysAheadStr = (days) => {
    const d = new Date();
    d.setDate(d.getDate() + days);
    return d.toISOString().slice(0, 10);
};
const slugify = (str) =>
    String(str || '')
        .toLowerCase()
        .trim()
        .replace(/[^a-z0-9]+/g, '-')
        .replace(/(^-|-$)/g, '');

export function createStore() {
    let nextId = 1000;
    const genId = () => ++nextId;

    const plans = [
        {
            id: 1,
            name: 'Starter',
            slug: 'starter',
            price_monthly: 990,
            price_yearly: 9900,
            price_bdt: 990,
            annual_price_bdt: 9900,
            currency: 'BDT',
            description: 'Ideal for small shops and single-branch retail stores.',
            features: ['1 Warehouse / Outlet', 'Up to 500 Products', 'POS & Invoicing', 'Basic Stock Reports'],
            max_warehouses: 1,
            max_products: 500,
            max_users: 3,
            max_quotations: 100,
            max_sales_orders: 500,
            max_purchase_orders: 200,
            max_projects: 0,
            max_employees: 0,
            max_sales_per_month: 500,
            modules: {
                pos: true,
                inventory: true,
                sales_quotations: true,
                purchases: true,
                accounting: false,
                hr_payroll: false,
                crm: false,
                projects: false,
                service_warranty: false,
            },
            is_active: true,
            is_popular: false,
            sort_order: 1,
        },
        {
            id: 2,
            name: 'Growth Business',
            slug: 'professional',
            price_monthly: 2490,
            price_yearly: 24900,
            price_bdt: 2490,
            annual_price_bdt: 24900,
            currency: 'BDT',
            description: 'Full multi-warehouse inventory, accounting, CRM, and HR suite.',
            features: ['5 Warehouses / Outlets', '5,000 Products', 'Double-Entry Accounting', 'POS + Quotations + Challans', 'HR & Payroll + CRM'],
            max_warehouses: 5,
            max_products: 5000,
            max_users: 15,
            max_quotations: -1,
            max_sales_orders: -1,
            max_purchase_orders: -1,
            max_projects: 5,
            max_employees: 30,
            max_sales_per_month: 5000,
            modules: {
                pos: true,
                inventory: true,
                sales_quotations: true,
                purchases: true,
                accounting: true,
                hr_payroll: true,
                crm: true,
                projects: false,
                service_warranty: false,
            },
            is_active: true,
            is_popular: true,
            sort_order: 2,
        },
        {
            id: 3,
            name: 'Enterprise Cloud',
            slug: 'enterprise',
            price_monthly: 5990,
            price_yearly: 59900,
            price_bdt: 5990,
            annual_price_bdt: 59900,
            currency: 'BDT',
            description: 'Unlimited scale with all ERP modules, projects, workshop & priority support.',
            features: ['Unlimited Warehouses', 'Unlimited Products & Users', 'All 9 ERP Modules Unlocked', 'Service Workshop & Projects', 'Dedicated Support'],
            max_warehouses: -1,
            max_products: -1,
            max_users: -1,
            max_quotations: -1,
            max_sales_orders: -1,
            max_purchase_orders: -1,
            max_projects: -1,
            max_employees: -1,
            max_sales_per_month: -1,
            modules: {
                pos: true,
                inventory: true,
                sales_quotations: true,
                purchases: true,
                accounting: true,
                hr_payroll: true,
                crm: true,
                projects: true,
                service_warranty: true,
            },
            is_active: true,
            is_popular: false,
            sort_order: 3,
        },
    ];

    const teams = [
        {
            id: 1,
            user_id: 2,
            name: 'Apex Tech & Logistics Ltd.',
            personal_team: false,
            status: 'active',
            currency_symbol: '৳',
            currency_code: 'BDT',
            company_phone: '+880 1711-009988',
            company_email: 'hello@apextech.com.bd',
            company_address: 'House 42, Road 11, Banani, Dhaka 1213',
            tax_id: 'BIN-004829102-0101',
            invoice_footer: 'Thank you for doing business with Apex Tech & Logistics Ltd.',
            logo_path: null,
            subscription: {
                id: 1,
                team_id: 1,
                plan_id: 2,
                plan: plans[1],
                status: 'active',
                billing_cycle: 'monthly',
                starts_at: daysAgoStr(15),
                ends_at: daysAheadStr(45),
                trial_ends_at: null,
                days_remaining: 45,
            },
        },
        {
            id: 2,
            user_id: 2,
            name: 'Dhaka Retail Outlet',
            personal_team: false,
            status: 'active',
            currency_symbol: '৳',
            currency_code: 'BDT',
            company_phone: '+880 1819-223344',
            company_email: 'retail@apextech.com.bd',
            company_address: 'Shop 18, Multiplan Center, New Elephant Road, Dhaka',
            tax_id: 'BIN-004829102-0102',
            invoice_footer: 'All warranty claims require original invoice.',
            logo_path: null,
            subscription: {
                id: 2,
                team_id: 2,
                plan_id: 1,
                plan: plans[0],
                status: 'trialing',
                billing_cycle: 'monthly',
                starts_at: daysAgoStr(5),
                ends_at: daysAheadStr(9),
                trial_ends_at: daysAheadStr(9),
                days_remaining: 9,
            },
        },
    ];

    const users = [
        {
            id: 1,
            name: 'Inoodex Super Admin',
            email: 'hello@inoodex.com',
            phone: '01700000000',
            password: 'hello@inoodex.com',
            is_super_admin: true,
            current_team_id: null,
            team_ids: [],
            owned_team_ids: [],
            role: 'Super Admin',
            warehouse_id: null,
        },
        {
            id: 2,
            name: 'Demo Owner',
            email: 'admin@inoodex.com',
            phone: '01711009988',
            password: 'admin12345',
            is_super_admin: false,
            current_team_id: 1,
            team_ids: [1, 2],
            owned_team_ids: [1, 2],
            role: 'Owner',
            warehouse_id: 1,
        },
        {
            id: 3,
            name: 'Rafiqul Islam',
            email: 'rafiq@apextech.com.bd',
            phone: '01812345678',
            password: 'password',
            is_super_admin: false,
            current_team_id: 1,
            team_ids: [1],
            owned_team_ids: [],
            role: 'Manager',
            warehouse_id: 1,
        },
        {
            id: 4,
            name: 'Nusrat Jahan',
            email: 'nusrat@apextech.com.bd',
            phone: '01912345678',
            password: 'password',
            is_super_admin: false,
            current_team_id: 1,
            team_ids: [1],
            owned_team_ids: [],
            role: 'Cashier',
            warehouse_id: 2,
        },
    ];

    const warehouses = [
        { id: 1, team_id: 1, name: 'Main Central Hub', code: 'MCH-01', type: 'warehouse', address: 'Tejgaon Industrial Area, Dhaka 1208', phone: '+880 1711-110001', email: 'central@apextech.com.bd', is_default: true, is_active: true },
        { id: 2, team_id: 1, name: 'Banani Flagship Outlet', code: 'BFO-02', type: 'outlet', address: 'Road 11, Banani, Dhaka 1213', phone: '+880 1711-110002', email: 'banani@apextech.com.bd', is_default: false, is_active: true },
        { id: 3, team_id: 1, name: 'Chattogram Port Depot', code: 'CPD-03', type: 'warehouse', address: 'Agrabad C/A, Chattogram', phone: '+880 1711-110003', email: 'ctg@apextech.com.bd', is_default: false, is_active: true },
        { id: 4, team_id: 1, name: 'Sylhet Express Branch', code: 'SEB-04', type: 'outlet', address: 'Zindabazar, Sylhet', phone: '+880 1711-110004', email: 'sylhet@apextech.com.bd', is_default: false, is_active: true },
    ];

    const categories = [
        { id: 1, team_id: 1, name: 'Enterprise Laptops', slug: 'enterprise-laptops', parent_id: null, description: 'Commercial-grade laptops and portable workstations' },
        { id: 2, team_id: 1, name: 'Networking Gear', slug: 'networking-gear', parent_id: null, description: 'Enterprise switches, routers, and APs' },
        { id: 3, team_id: 1, name: 'Office Peripherals', slug: 'office-peripherals', parent_id: null, description: 'Keyboards, mice, webcams, and docking stations' },
        { id: 4, team_id: 1, name: 'Power & Protection', slug: 'power-protection', parent_id: null, description: 'Online UPS, surge protectors, and battery units' },
        { id: 5, team_id: 1, name: 'Storage & Server', slug: 'storage-server', parent_id: null, description: 'Enterprise NAS drives, NVMe arrays, and server parts' },
    ];

    const brands = [
        { id: 1, team_id: 1, name: 'Dell Enterprise', slug: 'dell-enterprise', description: 'Commercial laptops, servers and enterprise hardware' },
        { id: 2, team_id: 1, name: 'Cisco Systems', slug: 'cisco-systems', description: 'Enterprise routing, switching and wireless hardware' },
        { id: 3, team_id: 1, name: 'Logitech', slug: 'logitech', description: 'Commercial workspace peripherals and collaboration tools' },
        { id: 4, team_id: 1, name: 'APC Schneider', slug: 'apc-schneider', description: 'Uninterruptible power supplies and rack infrastructure' },
        { id: 5, team_id: 1, name: 'Western Digital', slug: 'western-digital', description: 'Enterprise storage and NAS hard drives' },
    ];

    const DEFAULT_UNIT_TEMPLATES = [
        { name: 'Pieces', short_name: 'pcs', allow_decimal: false, description: 'Individual count or unit pieces' },
        { name: 'Feet', short_name: 'ft', allow_decimal: true, description: 'Length measured in feet (ft / fit)' },
        { name: 'Box', short_name: 'box', allow_decimal: false, description: 'Standard sealed carton or box' },
        { name: 'Set', short_name: 'set', allow_decimal: false, description: 'Complete matched set or bundle' },
        { name: 'Kilogram', short_name: 'kg', allow_decimal: true, description: 'Weight measured in kilograms' },
        { name: 'Meter', short_name: 'm', allow_decimal: true, description: 'Length measured in meters' },
        { name: 'Packet', short_name: 'pkt', allow_decimal: false, description: 'Retail or bulk packet' },
    ];

    const units = [
        ...DEFAULT_UNIT_TEMPLATES.map((u, idx) => ({
            id: idx + 1,
            team_id: 1,
            name: u.name,
            short_name: u.short_name,
            allow_decimal: u.allow_decimal,
            description: u.description,
            is_active: true,
        })),
        ...DEFAULT_UNIT_TEMPLATES.map((u, idx) => ({
            id: idx + 101,
            team_id: 2,
            name: u.name,
            short_name: u.short_name,
            allow_decimal: u.allow_decimal,
            description: u.description,
            is_active: true,
        })),
    ];

    const DEFAULT_PRODUCT_GROUP_TEMPLATES = [
        { name: 'BABY FOOD', code: 'BF', allow_decimal: false, description: 'Infant formula, baby cereals, and nutrition items' },
        { name: 'GIFT ITEM', code: 'GI', allow_decimal: false, description: 'Gift boxes, festive packs, and novelty items' },
        { name: 'GROCERY & DAILY', code: 'GD', allow_decimal: true, description: 'Everyday staples, food items, and household goods' },
        { name: 'ELECTRONICS', code: 'EL', allow_decimal: false, description: 'Consumer electronics, hardware, and accessories' },
        { name: 'PERSONAL CARE', code: 'PC', allow_decimal: false, description: 'Cosmetics, toiletries, and hygiene items' },
    ];

    const productGroups = [
        ...DEFAULT_PRODUCT_GROUP_TEMPLATES.map((g, idx) => ({
            id: idx + 1,
            team_id: 1,
            name: g.name,
            code: g.code,
            allow_decimal: g.allow_decimal,
            description: g.description,
            is_active: true,
        })),
        ...DEFAULT_PRODUCT_GROUP_TEMPLATES.map((g, idx) => ({
            id: idx + 101,
            team_id: 2,
            name: g.name,
            code: g.code,
            allow_decimal: g.allow_decimal,
            description: g.description,
            is_active: true,
        })),
    ];

    const products = [
        {
            id: 1,
            team_id: 1,
            name: 'Dell Latitude 5540 15.6" i7-1365U',
            sku: 'PROD-DELL-5540',
            barcode: '884116421092',
            category_id: 1,
            brand_id: 1,
            unit: 'pcs',
            cost_price: 92000,
            unit_price: 118000,
            selling_price: 118000,
            reorder_level: 10,
            reorder_quantity: 15,
            warranty_days: 365,
            is_serialized: true,
            has_variants: true,
            is_active: true,
            image_url: null,
            description: '15.6" FHD, Core i7-1365U, 16GB DDR5 RAM, 512GB PCIe NVMe SSD, Windows 11 Pro.',
            variants: [
                { id: 101, product_id: 1, sku: 'PROD-DELL-5540-16G', name: '16GB RAM / 512GB SSD', barcode: '884116421092-16', cost_price: 92000, unit_price: 118000, selling_price: 118000, is_active: true },
                { id: 102, product_id: 1, sku: 'PROD-DELL-5540-32G', name: '32GB RAM / 1TB SSD', barcode: '884116421092-32', cost_price: 112000, unit_price: 142000, selling_price: 142000, is_active: true },
            ],
        },
        {
            id: 2,
            team_id: 1,
            name: 'Cisco Catalyst 1000 24-Port Gigabit PoE Switch',
            sku: 'PROD-CISCO-C1000',
            barcode: '889291029102',
            category_id: 2,
            brand_id: 2,
            unit: 'pcs',
            cost_price: 46000,
            unit_price: 62500,
            selling_price: 62500,
            reorder_level: 5,
            reorder_quantity: 10,
            warranty_days: 730,
            is_serialized: true,
            has_variants: false,
            is_active: true,
            image_url: null,
            description: '24-Port 10/100/1000 Ethernet with 4x 1G SFP uplinks, managed layer 2 switch.',
            variants: [],
        },
        {
            id: 3,
            team_id: 1,
            name: 'Logitech MX Master 3S Wireless Performance Mouse',
            sku: 'PROD-LOGI-MX3S',
            barcode: '097855174628',
            category_id: 3,
            brand_id: 3,
            unit: 'pcs',
            cost_price: 8200,
            unit_price: 11500,
            selling_price: 11500,
            reorder_level: 25,
            reorder_quantity: 40,
            warranty_days: 365,
            is_serialized: false,
            has_variants: false,
            is_active: true,
            image_url: null,
            description: 'Quiet clicks, 8K DPI sensor on glass, MagSpeed scrolling, Bluetooth & Logi Bolt.',
            variants: [],
        },
        {
            id: 4,
            team_id: 1,
            name: 'APC Smart-UPS 1500VA LCD Tower 230V (SMT1500I)',
            sku: 'PROD-APC-SMT1500',
            barcode: '731304268680',
            category_id: 4,
            brand_id: 4,
            unit: 'pcs',
            cost_price: 54000,
            unit_price: 71000,
            selling_price: 71000,
            reorder_level: 8,
            reorder_quantity: 10,
            warranty_days: 730,
            is_serialized: true,
            has_variants: false,
            is_active: true,
            image_url: null,
            description: 'Intelligent and efficient network power protection from entry level to scaleable runtime.',
            variants: [],
        },
        {
            id: 5,
            team_id: 1,
            name: 'Western Digital Red Pro 14TB SATA 7200 RPM NAS HDD',
            sku: 'PROD-WD-14TB',
            barcode: '718037871239',
            category_id: 5,
            brand_id: 5,
            unit: 'pcs',
            cost_price: 26500,
            unit_price: 36000,
            selling_price: 36000,
            reorder_level: 15,
            reorder_quantity: 20,
            warranty_days: 1825,
            is_serialized: true,
            has_variants: false,
            is_active: true,
            image_url: null,
            description: 'Designed specifically for medium to large scale business NAS environments up to 24 bays.',
            variants: [],
        },
        {
            id: 6,
            team_id: 1,
            name: 'MikroTik RB5009UG+S+IN Heavy-Duty Router',
            sku: 'PROD-MTK-RB5009',
            barcode: '4752224008312',
            category_id: 2,
            brand_id: 2,
            unit: 'pcs',
            cost_price: 21000,
            unit_price: 28500,
            selling_price: 28500,
            reorder_level: 10,
            reorder_quantity: 15,
            warranty_days: 365,
            is_serialized: true,
            has_variants: false,
            is_active: true,
            image_url: null,
            description: '10G SFP+, 2.5G Ethernet, 7x 1G Ethernet, USB 3.0, quad-core ARM CPU.',
            variants: [],
        },
    ];

    // Stock levels per warehouse
    const stockLevels = [
        { id: 1, team_id: 1, warehouse_id: 1, product_id: 1, product_variant_id: 101, quantity: 22, reserved_quantity: 2, batch_number: 'BATCH-2610', expiry_date: null },
        { id: 2, team_id: 1, warehouse_id: 1, product_id: 1, product_variant_id: 102, quantity: 14, reserved_quantity: 0, batch_number: 'BATCH-2610', expiry_date: null },
        { id: 3, team_id: 1, warehouse_id: 2, product_id: 1, product_variant_id: 101, quantity: 9, reserved_quantity: 0, batch_number: 'BATCH-2610', expiry_date: null },
        { id: 4, team_id: 1, warehouse_id: 1, product_id: 2, product_variant_id: null, quantity: 18, reserved_quantity: 1, batch_number: 'BATCH-2609', expiry_date: null },
        { id: 5, team_id: 1, warehouse_id: 3, product_id: 2, product_variant_id: null, quantity: 10, reserved_quantity: 0, batch_number: 'BATCH-2609', expiry_date: null },
        { id: 6, team_id: 1, warehouse_id: 1, product_id: 3, product_variant_id: null, quantity: 85, reserved_quantity: 5, batch_number: 'BATCH-2611', expiry_date: null },
        { id: 7, team_id: 1, warehouse_id: 2, product_id: 3, product_variant_id: null, quantity: 35, reserved_quantity: 0, batch_number: 'BATCH-2611', expiry_date: null },
        { id: 8, team_id: 1, warehouse_id: 1, product_id: 4, product_variant_id: null, quantity: 5, reserved_quantity: 0, batch_number: 'BATCH-2605', expiry_date: daysAheadStr(25) }, // Low stock!
        { id: 9, team_id: 1, warehouse_id: 1, product_id: 5, product_variant_id: null, quantity: 42, reserved_quantity: 0, batch_number: 'BATCH-2608', expiry_date: null },
        { id: 10, team_id: 1, warehouse_id: 3, product_id: 5, product_variant_id: null, quantity: 22, reserved_quantity: 0, batch_number: 'BATCH-2608', expiry_date: null },
        { id: 11, team_id: 1, warehouse_id: 1, product_id: 6, product_variant_id: null, quantity: 6, reserved_quantity: 0, batch_number: 'BATCH-2611', expiry_date: null }, // Low stock!
    ];

    const stockMovements = [
        { id: 1, team_id: 1, warehouse_id: 1, product_id: 1, product_variant_id: 101, type: 'in', quantity: 25, quantity_change: 25, quantity_after: 25, unit_cost: 92000, reason: 'PO #PO-2026-001 Inbound Receipt', reference_type: 'purchase_order', reference_id: 1, created_by: 2, created_at: daysAgoIso(12) },
        { id: 2, team_id: 1, warehouse_id: 1, product_id: 1, product_variant_id: 101, type: 'out', quantity: 3, quantity_change: -3, quantity_after: 22, unit_cost: 92000, reason: 'SO #SO-2026-001 Dispatch', reference_type: 'sales_order', reference_id: 1, created_by: 2, created_at: daysAgoIso(8) },
        { id: 3, team_id: 1, warehouse_id: 1, product_id: 3, product_variant_id: null, type: 'in', quantity: 100, quantity_change: 100, quantity_after: 100, unit_cost: 8200, reason: 'Initial Warehouse Stock', reference_type: 'manual', reference_id: 1, created_by: 2, created_at: daysAgoIso(10) },
        { id: 4, team_id: 1, warehouse_id: 1, product_id: 3, product_variant_id: null, type: 'out', quantity: 15, quantity_change: -15, quantity_after: 85, unit_cost: 8200, reason: 'POS Checkout Batch', reference_type: 'sales_order', reference_id: 2, created_by: 4, created_at: daysAgoIso(2) },
        { id: 5, team_id: 1, warehouse_id: 1, product_id: 2, product_variant_id: null, type: 'in', quantity: 18, quantity_change: 18, quantity_after: 18, unit_cost: 46000, reason: 'PO #PO-2026-002 Inbound Receipt', reference_type: 'purchase_order', reference_id: 2, created_by: 2, created_at: daysAgoIso(5) },
    ];

    const stockTransferInvoices = [];

    const customers = [
        { id: 1, team_id: 1, name: 'Walk-in Customer', email: '', phone: '01700000001', address: 'Retail Counter', company_name: '', opening_balance: 0, is_default: true },
        { id: 2, team_id: 1, name: 'Grameen Digital Solutions', email: 'procurement@grameendigital.com.bd', phone: '01711223344', address: 'Gulshan-2, Dhaka 1212', company_name: 'Grameen Digital Solutions Ltd.', opening_balance: 25000, is_default: false },
        { id: 3, team_id: 1, name: 'Bengal Cloud Systems', email: 'accounts@bengalcloud.io', phone: '01811556677', address: 'Kawran Bazar, Dhaka 1215', company_name: 'Bengal Cloud Systems Ltd.', opening_balance: 0, is_default: false },
        { id: 4, team_id: 1, name: 'Chattogram Maritime Corp', email: 'it@ctgmaritime.com.bd', phone: '01911889900', address: 'Agrabad C/A, Chattogram', company_name: 'Chattogram Maritime Corp.', opening_balance: 45000, is_default: false },
    ];

    const suppliers = [
        { id: 1, team_id: 1, name: 'Global Tech Distributors BD', short_name: 'GTD', contact_name: 'Kamrul Hasan', contact_person: 'Kamrul Hasan', email: 'sales@globaltechbd.com', phone: '+880 1712-334455', address: 'IDB Bhaban, Agargaon, Dhaka', tax_number: 'TIN-88120391', payment_terms: 'Net 30', opening_balance: 0, is_active: true },
        { id: 2, team_id: 1, name: 'Smart IT Imports Ltd.', short_name: 'SII', contact_name: 'Tanvir Ahmed', contact_person: 'Tanvir Ahmed', email: 'orders@smartitbd.com', phone: '+880 1819-445566', address: 'Banani Commercial Area, Dhaka', tax_number: 'TIN-99201831', payment_terms: 'Net 15', opening_balance: 18000, is_active: true },
        { id: 3, team_id: 1, name: 'Pacific Power & UPS Co.', short_name: 'PPU', contact_name: 'Sadia Rahman', contact_person: 'Sadia Rahman', email: 'supply@pacificpower.com.bd', phone: '+880 1911-778899', address: 'Motijheel C/A, Dhaka', tax_number: 'TIN-77129012', payment_terms: 'Cash on Delivery', opening_balance: 0, is_active: true },
    ];

    const financialAccounts = [
        { id: 1, team_id: 1, name: 'Main Cash Register', type: 'cash', institution_name: 'Counter Drawer', account_number: 'CASH-01', current_balance: 185400, is_default: true, is_active: true },
        { id: 2, team_id: 1, name: 'Dutch-Bangla Bank Corporate', type: 'bank', institution_name: 'Dutch-Bangla Bank PLC', account_number: '101.110.0048291', current_balance: 1425000, is_default: false, is_active: true },
        { id: 3, team_id: 1, name: 'bKash Merchant Wallet', type: 'mfs', institution_name: 'bKash', account_number: '01711-009988', current_balance: 94250, is_default: false, is_active: true },
        { id: 4, team_id: 1, name: 'Nagad Merchant Account', type: 'mfs', institution_name: 'Nagad', account_number: '01811-009988', current_balance: 42800, is_default: false, is_active: true },
    ];

    const salesOrders = [
        {
            id: 1,
            team_id: 1,
            order_number: 'SO-2026-001',
            customer_id: 2,
            warehouse_id: 1,
            order_date: daysAgoStr(8),
            status: 'delivered',
            payment_status: 'paid',
            subtotal: 354000,
            tax_amount: 0,
            discount_amount: 4000,
            total_amount: 350000,
            paid_amount: 350000,
            due_amount: 0,
            tendered_amount: 350000,
            change_amount: 0,
            notes: 'Delivered to Gulshan-2 office',
            source: 'sales',
            items: [
                { id: 1, product_id: 1, product_variant_id: 101, quantity: 3, unit_price: 118000, total_price: 354000 },
            ],
            created_at: daysAgoIso(8),
        },
        {
            id: 2,
            team_id: 1,
            order_number: 'POS-2026-002',
            customer_id: 1,
            warehouse_id: 1,
            order_date: daysAgoStr(2),
            status: 'delivered',
            payment_status: 'paid',
            subtotal: 172500,
            tax_amount: 0,
            discount_amount: 2500,
            total_amount: 170000,
            paid_amount: 170000,
            due_amount: 0,
            tendered_amount: 170000,
            change_amount: 0,
            notes: 'POS Terminal Sale',
            source: 'pos',
            items: [
                { id: 2, product_id: 3, product_variant_id: null, quantity: 15, unit_price: 11500, total_price: 172500 },
            ],
            created_at: daysAgoIso(2),
        },
        {
            id: 3,
            team_id: 1,
            order_number: 'SO-2026-003',
            customer_id: 3,
            warehouse_id: 1,
            order_date: daysAgoStr(1),
            status: 'confirmed',
            payment_status: 'partial',
            subtotal: 196000,
            tax_amount: 0,
            discount_amount: 0,
            total_amount: 196000,
            paid_amount: 100000,
            due_amount: 96000,
            tendered_amount: 100000,
            change_amount: 0,
            notes: 'Network upgrade batch',
            source: 'sales',
            items: [
                { id: 3, product_id: 2, product_variant_id: null, quantity: 2, unit_price: 62500, total_price: 125000 },
                { id: 4, product_id: 4, product_variant_id: null, quantity: 1, unit_price: 71000, total_price: 71000 },
            ],
            created_at: daysAgoIso(1),
        },
        {
            id: 4,
            team_id: 1,
            order_number: 'SO-2026-004',
            customer_id: 4,
            warehouse_id: 3,
            order_date: todayStr(),
            status: 'dispatched',
            payment_status: 'unpaid',
            subtotal: 144000,
            tax_amount: 0,
            discount_amount: 0,
            total_amount: 144000,
            paid_amount: 0,
            due_amount: 144000,
            tendered_amount: 0,
            change_amount: 0,
            notes: 'NAS storage shipment',
            source: 'sales',
            items: [
                { id: 5, product_id: 5, product_variant_id: null, quantity: 4, unit_price: 36000, total_price: 144000 },
            ],
            created_at: nowIso(),
        },
    ];

    const purchaseOrders = [
        {
            id: 1,
            team_id: 1,
            order_number: 'PO-2026-001',
            po_number: 'PO-2026-001',
            supplier_id: 1,
            warehouse_id: 1,
            order_date: daysAgoStr(14),
            ordered_at: daysAgoIso(14),
            expected_date: daysAgoStr(12),
            status: 'received',
            payment_status: 'paid',
            subtotal: 2300000,
            tax_amount: 0,
            discount_amount: 0,
            total_amount: 2300000,
            paid_amount: 2300000,
            due_amount: 0,
            notes: 'Q4 Dell Latitude shipment',
            items: [
                { id: 1, product_id: 1, quantity: 25, received_quantity: 25, unit_cost: 92000, total_cost: 2300000, batch_number: 'BATCH-2610' },
            ],
            created_at: daysAgoIso(14),
        },
        {
            id: 2,
            team_id: 1,
            order_number: 'PO-2026-002',
            po_number: 'PO-2026-002',
            supplier_id: 2,
            warehouse_id: 1,
            order_date: daysAgoStr(6),
            ordered_at: daysAgoIso(6),
            expected_date: daysAgoStr(3),
            status: 'received',
            payment_status: 'partial',
            subtotal: 828000,
            tax_amount: 0,
            discount_amount: 0,
            total_amount: 828000,
            paid_amount: 500000,
            due_amount: 328000,
            notes: 'Cisco switches replenishment',
            items: [
                { id: 2, product_id: 2, quantity: 18, received_quantity: 18, unit_cost: 46000, total_cost: 828000, batch_number: 'BATCH-2609' },
            ],
            created_at: daysAgoIso(6),
        },
        {
            id: 3,
            team_id: 1,
            order_number: 'PO-2026-003',
            po_number: 'PO-2026-003',
            supplier_id: 3,
            warehouse_id: 1,
            order_date: daysAgoStr(1),
            ordered_at: daysAgoIso(1),
            expected_date: daysAheadStr(5),
            status: 'ordered',
            payment_status: 'unpaid',
            subtotal: 540000,
            tax_amount: 0,
            discount_amount: 0,
            total_amount: 540000,
            paid_amount: 0,
            due_amount: 540000,
            notes: 'APC Smart-UPS restock order',
            items: [
                { id: 3, product_id: 4, quantity: 10, received_quantity: 0, unit_cost: 54000, total_cost: 540000, batch_number: 'BATCH-2612' },
            ],
            created_at: daysAgoIso(1),
        },
    ];

    const supplierPayments = [
        {
            id: 1,
            team_id: 1,
            voucher_number: 'VPV-2026-001',
            supplier_id: 1,
            purchase_order_id: 1,
            order_number: 'PO-2026-001',
            payment_date: daysAgoStr(12),
            amount: 2300000,
            financial_account_id: 2,
            reference: 'WIRE-DBBL-88412',
            notes: 'Full settlement for PO-2026-001 (Q4 Dell Latitude shipment)',
            created_at: daysAgoIso(12),
        },
        {
            id: 2,
            team_id: 1,
            voucher_number: 'VPV-2026-002',
            supplier_id: 2,
            purchase_order_id: 2,
            order_number: 'PO-2026-002',
            payment_date: daysAgoStr(4),
            amount: 500000,
            financial_account_id: 2,
            reference: 'CHQ-BRAC-44109',
            notes: 'Partial payment against PO-2026-002',
            created_at: daysAgoIso(4),
        },
    ];

    const quotations = [
        {
            id: 1,
            team_id: 1,
            quotation_number: 'QT-2026-001',
            customer_id: 2,
            warehouse_id: 1,
            quotation_date: daysAgoStr(3),
            valid_until: daysAheadStr(14),
            status: 'sent',
            subtotal: 655000,
            tax_amount: 0,
            discount_amount: 15000,
            total_amount: 640000,
            notes: 'Annual IT refresh quotation for Dhaka HQ',
            items: [
                { id: 1, product_id: 1, quantity: 5, unit_price: 118000, total_price: 590000 },
                { id: 2, product_id: 2, quantity: 1, unit_price: 65000, total_price: 65000 },
            ],
        },
    ];

    const challans = [
        {
            id: 1,
            team_id: 1,
            challan_number: 'DC-2026-001',
            sales_order_id: 1,
            customer_id: 2,
            warehouse_id: 1,
            challan_date: daysAgoStr(8),
            delivery_address: 'Gulshan-2, Dhaka 1212',
            vehicle_no: 'DHK-METRO-GA-14-8821',
            driver_name: 'Md. Karim',
            driver_phone: '01755443322',
            status: 'delivered',
            notes: 'Signed and received by IT Manager',
            items: [
                { id: 1, product_id: 1, product_name: 'Dell Latitude 5540 15.6" i7-1365U', quantity: 3 },
            ],
        },
    ];

    const productReturns = [
        {
            id: 1,
            team_id: 1,
            return_number: 'RMA-2026-001',
            sales_order_id: 2,
            customer_id: 1,
            warehouse_id: 1,
            return_date: daysAgoStr(1),
            status: 'pending',
            refund_amount: 11500,
            reason: 'Scroll wheel calibration issue',
            items: [
                { id: 1, product_id: 3, product_name: 'Logitech MX Master 3S Wireless Performance Mouse', quantity: 1, unit_price: 11500, condition: 'defective' },
            ],
        },
    ];

    const serials = [
        { id: 1, team_id: 1, product_id: 1, warehouse_id: 1, serial_number: 'DL5540-SN-990101', status: 'sold', customer_id: 2, sales_order_id: 1, sold_at: daysAgoStr(8), warranty_expires_at: daysAheadStr(357) },
        { id: 2, team_id: 1, product_id: 1, warehouse_id: 1, serial_number: 'DL5540-SN-990102', status: 'sold', customer_id: 2, sales_order_id: 1, sold_at: daysAgoStr(8), warranty_expires_at: daysAheadStr(357) },
        { id: 3, team_id: 1, product_id: 1, warehouse_id: 1, serial_number: 'DL5540-SN-990103', status: 'in_stock', customer_id: null, sales_order_id: null, sold_at: null, warranty_expires_at: null },
        { id: 4, team_id: 1, product_id: 2, warehouse_id: 1, serial_number: 'CSC1000-SN-440201', status: 'in_stock', customer_id: null, sales_order_id: null, sold_at: null, warranty_expires_at: null },
        { id: 5, team_id: 1, product_id: 4, warehouse_id: 1, serial_number: 'APC1500-SN-771011', status: 'sold', customer_id: 3, sales_order_id: 3, sold_at: daysAgoStr(1), warranty_expires_at: daysAheadStr(729) },
    ];

    const serviceTickets = [
        {
            id: 1,
            team_id: 1,
            ticket_number: 'SRV-2026-001',
            customer_id: 2,
            device_name: 'Dell Latitude 5540',
            device_serial: 'DL5540-SN-990101',
            issue_description: 'BIOS update and NVMe thermal pad replacement',
            technician_name: 'Tariqul Islam',
            received_date: daysAgoStr(2),
            estimated_delivery: daysAheadStr(1),
            status: 'in_progress',
            service_charge: 2500,
            parts_total: 0,
            total_amount: 2500,
            paid_amount: 1000,
            due_amount: 1500,
            payment_status: 'partial',
            parts: [],
        },
    ];

    const projects = [
        {
            id: 1,
            team_id: 1,
            project_code: 'PRJ-2026-001',
            name: 'Gulshan HQ Structured Cabling & Network Deployment',
            client_id: 2,
            client_name: 'Grameen Digital Solutions',
            start_date: daysAgoStr(10),
            end_date: daysAheadStr(20),
            status: 'active',
            budget: 450000,
            total_billed: 200000,
            total_paid: 200000,
            items: [
                { id: 1, product_id: 2, product_name: 'Cisco Catalyst 1000 24-Port Gigabit PoE Switch', quantity: 2, unit_cost: 46000, total_cost: 92000 },
            ],
            costs: [
                { id: 1, category_name: 'Installation Labor', description: 'Field engineering team 4 days', amount: 35000, cost_date: daysAgoStr(5) },
            ],
            bills: [
                { id: 1, bill_number: 'BILL-001', amount: 200000, bill_date: daysAgoStr(4), status: 'paid' },
            ],
        },
    ];

    const employees = [
        { id: 1, team_id: 1, employee_code: 'EMP-001', name: 'Rafiqul Islam', email: 'rafiq@apextech.com.bd', phone: '01812345678', department: 'Operations', designation: 'Warehouse Manager', joining_date: '2024-03-01', basic_salary: 45000, status: 'active' },
        { id: 2, team_id: 1, employee_code: 'EMP-002', name: 'Nusrat Jahan', email: 'nusrat@apextech.com.bd', phone: '01912345678', department: 'Retail & POS', designation: 'Senior Cashier', joining_date: '2024-07-15', basic_salary: 28000, status: 'active' },
        { id: 3, team_id: 1, employee_code: 'EMP-003', name: 'Tariqul Islam', email: 'tariq@apextech.com.bd', phone: '01612345678', department: 'Technical Service', designation: 'Lead Technician', joining_date: '2025-01-10', basic_salary: 35000, status: 'active' },
    ];

    const payrolls = [
        { id: 1, team_id: 1, employee_id: 1, month: new Date().toISOString().slice(0, 7), basic_salary: 45000, bonus: 3000, deductions: 0, net_salary: 48000, status: 'paid', paid_at: daysAgoStr(2), financial_account_id: 2 },
        { id: 2, team_id: 1, employee_id: 2, month: new Date().toISOString().slice(0, 7), basic_salary: 28000, bonus: 1500, deductions: 0, net_salary: 29500, status: 'pending', paid_at: null, financial_account_id: null },
        { id: 3, team_id: 1, employee_id: 3, month: new Date().toISOString().slice(0, 7), basic_salary: 35000, bonus: 2000, deductions: 500, net_salary: 36500, status: 'pending', paid_at: null, financial_account_id: null },
    ];

    const expenseCategories = [
        { id: 1, team_id: 1, name: 'Warehouse Rent & Utilities', description: 'Monthly facility lease, electricity, internet' },
        { id: 2, team_id: 1, name: 'Logistics & Courier', description: 'Local delivery vans, Steadfast/Pathao charges' },
        { id: 3, team_id: 1, name: 'Office Supplies', description: 'POS thermal rolls, stationery, packaging' },
    ];

    const expenses = [
        { id: 1, team_id: 1, expense_category_id: 1, employee_id: 1, financial_account_id: 2, title: 'Tejgaon Hub Monthly Rent', amount: 45000, expense_date: daysAgoStr(7), reference: 'RENT-NOV', notes: 'Paid via DBBL transfer' },
        { id: 2, team_id: 1, expense_category_id: 2, employee_id: 1, financial_account_id: 1, title: 'Inter-branch Courier Van', amount: 4200, expense_date: daysAgoStr(3), reference: 'LOG-104', notes: 'Banani stock transfer' },
        { id: 3, team_id: 1, expense_category_id: 3, employee_id: 2, financial_account_id: 1, title: '80mm Thermal Paper Rolls (50 pack)', amount: 1850, expense_date: daysAgoStr(1), reference: 'SUP-019', notes: 'POS counter supplies' },
    ];

    const chartOfAccounts = [
        { id: 1, team_id: 1, code: '1000', name: 'Cash & Bank Balances', type: 'asset', normal_balance: 'debit', balance: 1747450, is_system: true, is_active: true },
        { id: 2, team_id: 1, code: '1200', name: 'Accounts Receivable', type: 'asset', normal_balance: 'debit', balance: 310000, is_system: true, is_active: true },
        { id: 3, team_id: 1, code: '1300', name: 'Inventory Asset', type: 'asset', normal_balance: 'debit', balance: 7501500, is_system: true, is_active: true },
        { id: 4, team_id: 1, code: '2000', name: 'Accounts Payable', type: 'liability', normal_balance: 'credit', balance: 886000, is_system: true, is_active: true },
        { id: 5, team_id: 1, code: '3000', name: 'Owner Equity & Retained Earnings', type: 'equity', normal_balance: 'credit', balance: 8396050, is_system: true, is_active: true },
        { id: 6, team_id: 1, code: '4000', name: 'Sales Revenue', type: 'revenue', normal_balance: 'credit', balance: 860000, is_system: true, is_active: true },
        { id: 7, team_id: 1, code: '5000', name: 'Cost of Goods Sold (COGS)', type: 'expense', normal_balance: 'debit', balance: 484000, is_system: true, is_active: true },
        { id: 8, team_id: 1, code: '5200', name: 'Operating & Payroll Expenses', type: 'expense', normal_balance: 'debit', balance: 99050, is_system: true, is_active: true },
    ];

    const journalEntries = [
        {
            id: 1,
            team_id: 1,
            entry_number: 'JE-2026-001',
            entry_date: daysAgoStr(8),
            reference: 'SO-2026-001',
            description: 'Sales revenue & COGS recognition for Grameen Digital Solutions',
            status: 'posted',
            total_debit: 626000,
            total_credit: 626000,
            lines: [
                { id: 1, account_id: 1, account_code: '1000', account_name: 'Cash & Bank Balances', debit: 350000, credit: 0, memo: 'Payment received' },
                { id: 2, account_id: 6, account_code: '4000', account_name: 'Sales Revenue', debit: 0, credit: 350000, memo: 'Invoice SO-2026-001' },
                { id: 3, account_id: 7, account_code: '5000', account_name: 'Cost of Goods Sold (COGS)', debit: 276000, credit: 0, memo: '3x Dell Latitude COGS' },
                { id: 4, account_id: 3, account_code: '1300', account_name: 'Inventory Asset', debit: 0, credit: 276000, memo: 'Inventory reduction' },
            ],
        },
        {
            id: 2,
            team_id: 1,
            entry_number: 'JE-2026-002',
            entry_date: daysAgoStr(7),
            reference: 'RENT-NOV',
            description: 'Tejgaon Hub monthly warehouse rent',
            status: 'posted',
            total_debit: 45000,
            total_credit: 45000,
            lines: [
                { id: 5, account_id: 8, account_code: '5200', account_name: 'Operating & Payroll Expenses', debit: 45000, credit: 0, memo: 'Monthly rent' },
                { id: 6, account_id: 1, account_code: '1000', account_name: 'Cash & Bank Balances', debit: 0, credit: 45000, memo: 'DBBL bank transfer' },
            ],
        },
    ];

    const reconciliations = [
        {
            id: 1,
            team_id: 1,
            financial_account_id: 2,
            account_name: 'Dutch-Bangla Bank Corporate',
            reconciliation_date: daysAgoStr(5),
            statement_balance: 1425000,
            book_balance: 1425000,
            difference: 0,
            status: 'reconciled',
            notes: 'Monthly statement matched',
        },
    ];

    const subscriptionPayments = [
        {
            id: 1,
            payment_number: 'PAY-2026-001',
            team_id: 1,
            team_name: 'Apex Tech & Logistics Ltd.',
            team: teams[0],
            plan_id: 2,
            plan_name: 'Growth Business',
            plan: plans[1],
            billing_cycle: 'monthly',
            amount: 2490,
            amount_bdt: 2490,
            currency: 'BDT',
            payment_method: 'bkash',
            transaction_id: 'TRX9K28L1029',
            trx_id: 'TRX9K28L1029',
            sender_number: '01711-009988',
            status: 'approved',
            notes: 'Verified bKash merchant payment',
            submitted_at: daysAgoIso(15),
            created_at: daysAgoIso(15),
        },
        {
            id: 2,
            payment_number: 'PAY-2026-002',
            team_id: 2,
            team_name: 'Dhaka Retail Outlet',
            team: teams[1],
            plan_id: 1,
            plan_name: 'Starter',
            plan: plans[0],
            billing_cycle: 'monthly',
            amount: 990,
            amount_bdt: 990,
            currency: 'BDT',
            payment_method: 'nagad',
            transaction_id: 'NGD77201938',
            trx_id: 'NGD77201938',
            sender_number: '01819-223344',
            status: 'pending',
            notes: 'Monthly renewal submission',
            submitted_at: daysAgoIso(1),
            created_at: daysAgoIso(1),
        },
    ];

    const siteSettings = {
        brand_name: 'InoManage',
        brand_tagline: 'Cloud Inventory Platform',
        site_title: 'InoManage - Cloud Inventory Management Software',
        hero_chip_text: 'Enterprise Multi-Tenant SaaS • 99.99% Uptime SLA • Zero Race Conditions',
        hero_headline: 'The Operating System for Modern Inventory & Supply Chains',
        hero_subtext: 'Manage multi-warehouse stock, POS billing, double-entry accounting, and HR payroll in one unified platform.',
        support_email: 'hello@inoodex.com',
        support_phone: '+880 1700-000000',
        bkash_number: '01711-000000',
        nagad_number: '01811-000000',
        logo_url: '/assets/images/inomanage.png',
        favicon_url: '/favicon.ico',
        terms_content: 'Standard SaaS Terms and Conditions for InoManage Cloud Inventory Platform.',
        privacy_content: 'Standard Privacy Policy for InoManage Cloud Inventory Platform.',
    };

    const sessions = new Map(); // sid -> { userId, impersonatedTeamId }

    function forTeam(arr, teamId) {
        if (!teamId) return [];
        const tid = Number(teamId);
        return (arr || []).filter((item) => Number(item?.team_id) === tid);
    }

    // Helpers to hydrate relational properties expected by Vue components (strictly scoped when teamId is provided)
    function getCategory(id, teamId = null) {
        return categories.find((c) => c.id === Number(id) && (teamId === null || Number(c.team_id) === Number(teamId))) || null;
    }
    function getBrand(id, teamId = null) {
        return brands.find((b) => b.id === Number(id) && (teamId === null || Number(b.team_id) === Number(teamId))) || null;
    }
    function getUnit(id, teamId = null) {
        return units.find((u) => u.id === Number(id) && (teamId === null || Number(u.team_id) === Number(teamId))) || null;
    }
    function getProductGroup(id, teamId = null) {
        return productGroups.find((g) => g.id === Number(id) && (teamId === null || Number(g.team_id) === Number(teamId))) || null;
    }
    function getWarehouse(id, teamId = null) {
        return warehouses.find((w) => w.id === Number(id) && (teamId === null || Number(w.team_id) === Number(teamId))) || null;
    }
    function getCustomer(id, teamId = null) {
        return customers.find((c) => c.id === Number(id) && (teamId === null || Number(c.team_id) === Number(teamId))) || null;
    }
    function getSupplier(id, teamId = null) {
        return suppliers.find((s) => s.id === Number(id) && (teamId === null || Number(s.team_id) === Number(teamId))) || null;
    }
    function getProduct(id, teamId = null) {
        return products.find((p) => p.id === Number(id) && (teamId === null || Number(p.team_id) === Number(teamId))) || null;
    }

    function getProductStock(productId, warehouseId = null, teamId = null) {
        return stockLevels
            .filter(
                (sl) =>
                    sl.product_id === Number(productId) &&
                    (warehouseId ? sl.warehouse_id === Number(warehouseId) : true) &&
                    (teamId !== null ? Number(sl.team_id) === Number(teamId) : true)
            )
            .reduce((sum, sl) => sum + Number(sl.quantity || 0), 0);
    }

    function getProductAvailable(productId, warehouseId = null, teamId = null) {
        return stockLevels
            .filter(
                (sl) =>
                    sl.product_id === Number(productId) &&
                    (warehouseId ? sl.warehouse_id === Number(warehouseId) : true) &&
                    (teamId !== null ? Number(sl.team_id) === Number(teamId) : true)
            )
            .reduce((sum, sl) => sum + Math.max(0, Number(sl.quantity || 0) - Number(sl.reserved_quantity || 0)), 0);
    }

    function getTeamTaxRule(teamId) {
        const team = teams.find((t) => Number(t.id) === Number(teamId)) || null;
        const tc = team?.tax_compliance || {};
        const rawType = ['exclusive', 'inclusive', 'exempt'].includes(tc.default_vat_type)
            ? tc.default_vat_type
            : 'exclusive';
        const isExempt = tc.business_category === 'exempt' || rawType === 'exempt';
        const rawRate =
            tc.default_vat_rate !== undefined && tc.default_vat_rate !== null
                ? Math.max(0, Math.min(100, Number(tc.default_vat_rate) || 0))
                : 15;
        return {
            tax_rate: isExempt ? 0 : rawRate,
            tax_type: isExempt ? 'exempt' : rawType,
            supplementary_duty_rate: Math.max(0, Math.min(500, Number(tc.supplementary_duty_rate || 0))),
            source: 'Bangladesh VAT & Tax Compliance',
        };
    }

    function inferBarcodeMeta(barcode, explicitSource, explicitFormat) {
        const clean = String(barcode || '').trim();
        const digitsOnly = /^\d+$/.test(clean);
        let format = ['EAN-13', 'UPC-A', 'EAN-8', 'CODE-128'].includes(String(explicitFormat || '').toUpperCase())
            ? String(explicitFormat).toUpperCase()
            : '';
        if (!format) {
            if (digitsOnly && clean.length === 13) format = 'EAN-13';
            else if (digitsOnly && clean.length === 12) format = 'UPC-A';
            else if (digitsOnly && clean.length === 8) format = 'EAN-8';
            else format = 'CODE-128';
        }
        let source = ['manufacturer', 'in_house'].includes(String(explicitSource || '').toLowerCase())
            ? String(explicitSource).toLowerCase()
            : '';
        if (!source) {
            if (digitsOnly && clean.length === 13 && /^2[0-9]/.test(clean)) {
                source = 'in_house';
            } else if (digitsOnly && (clean.length === 8 || clean.length === 12 || clean.length === 13 || clean.length === 14)) {
                source = 'manufacturer';
            } else {
                source = 'in_house';
            }
        }
        return { barcode_source: source, barcode_format: format };
    }

    function computeProductVat(sellingPrice, taxRate, taxType) {
        const price = Math.max(0, Number(sellingPrice || 0));
        const rate = Math.max(0, Math.min(100, Number(taxRate || 0)));
        const type = ['exclusive', 'inclusive', 'exempt'].includes(String(taxType || '').toLowerCase())
            ? String(taxType).toLowerCase()
            : 'exclusive';
        if (type === 'exempt' || rate <= 0 || price <= 0) {
            return {
                vat_amount: 0,
                net_price_excl_vat: Number(price.toFixed(2)),
                gross_price_incl_vat: Number(price.toFixed(2)),
            };
        }
        if (type === 'inclusive') {
            const vatAmt = Number(((price * rate) / (100 + rate)).toFixed(2));
            return {
                vat_amount: vatAmt,
                net_price_excl_vat: Number((price - vatAmt).toFixed(2)),
                gross_price_incl_vat: Number(price.toFixed(2)),
            };
        }
        const vatAmt = Number(((price * rate) / 100).toFixed(2));
        return {
            vat_amount: vatAmt,
            net_price_excl_vat: Number(price.toFixed(2)),
            gross_price_incl_vat: Number((price + vatAmt).toFixed(2)),
        };
    }

    function hydrateProduct(p) {
        if (!p || !p.id) return p;
        const tid = p.team_id ?? null;
        const totalStock = getProductStock(p.id, null, tid);
        const sellingPrice = Number(p.selling_price ?? p.unit_price ?? 0);
        const costPrice = Number(p.cost_price ?? 0);
        const isActive = p.is_active !== false;
        const taxRule = tid !== null ? getTeamTaxRule(tid) : { tax_rate: Number(p.tax_rate ?? 0), tax_type: p.tax_type || 'exclusive' };
        const hasExplicitTaxRate = p.tax_rate !== undefined && p.tax_rate !== null && p.tax_rate !== '';
        const effectiveTaxRate = hasExplicitTaxRate
            ? Math.max(0, Math.min(100, Number(p.tax_rate) || 0))
            : taxRule.tax_rate;
        const effectiveTaxType = ['exclusive', 'inclusive', 'exempt'].includes(String(p.tax_type || '').toLowerCase())
            ? String(p.tax_type).toLowerCase()
            : taxRule.tax_type;
        const barcodeMeta = inferBarcodeMeta(p.barcode, p.barcode_source, p.barcode_format);
        const vatCalc = computeProductVat(sellingPrice, effectiveTaxRate, effectiveTaxType);
        return {
            ...p,
            product_code: p.product_code || `PRD-${String(p.id).padStart(4, '0')}`,
            product_type: p.product_type || 'simple',
            size_style: p.size_style || '',
            barcode_source: barcodeMeta.barcode_source,
            barcode_format: barcodeMeta.barcode_format,
            alternate_barcode: String(p.alternate_barcode || '').trim(),
            tax_rate: effectiveTaxRate,
            tax_type: effectiveTaxType,
            vat_amount: vatCalc.vat_amount,
            net_price_excl_vat: vatCalc.net_price_excl_vat,
            gross_price_incl_vat: vatCalc.gross_price_incl_vat,
            selling_price: sellingPrice,
            unit_price: Number(p.unit_price ?? sellingPrice),
            cost_price: costPrice,
            mrp: Number(p.mrp ?? sellingPrice),
            is_active: isActive,
            status: isActive ? 'ACTIVE' : 'INACTIVE',
            category: getCategory(p.category_id, tid),
            brand: getBrand(p.brand_id, tid),
            product_group: p.product_group_id ? getProductGroup(p.product_group_id, tid) : null,
            supplier: p.supplier_id ? getSupplier(p.supplier_id, tid) : null,
            total_stock: totalStock,
            total_on_hand: totalStock,
            available_stock: getProductAvailable(p.id, null, tid),
            stock_levels: stockLevels
                .filter((sl) => sl.product_id === p.id && (tid === null || Number(sl.team_id) === Number(tid)))
                .map((sl) => ({
                    ...sl,
                    warehouse: getWarehouse(sl.warehouse_id, tid),
                })),
        };
    }

    function hydrateSalesOrder(so) {
        if (!so) return so;
        const tid = so.team_id ?? null;
        return {
            ...so,
            customer: getCustomer(so.customer_id, tid),
            warehouse: getWarehouse(so.warehouse_id, tid),
            items: (so.items || []).map((it) => ({
                ...it,
                product: getProduct(it.product_id, tid),
            })),
        };
    }

    function hydratePurchaseOrder(po) {
        if (!po) return po;
        const tid = po.team_id ?? null;
        return {
            ...po,
            supplier: getSupplier(po.supplier_id, tid),
            warehouse: getWarehouse(po.warehouse_id, tid),
            items: (po.items || []).map((it) => ({
                ...it,
                product: getProduct(it.product_id, tid),
            })),
        };
    }

    function hydrateStockMovement(m) {
        if (!m) return m;
        const tid = m.team_id ?? null;
        const rawCreator = users.find((u) => u.id === m.created_by) || null;
        const creator = rawCreator
            ? { id: rawCreator.id, name: rawCreator.name, email: rawCreator.email, role: rawCreator.role }
            : null;
        return {
            ...m,
            product: getProduct(m.product_id, tid),
            warehouse: getWarehouse(m.warehouse_id, tid),
            creator,
        };
    }

    function hydrateStockTransferInvoice(inv) {
        if (!inv) return inv;
        const tid = inv.team_id ?? null;
        const mapUser = (uid) => {
            if (!uid) return null;
            const u = users.find((x) => Number(x.id) === Number(uid)) || null;
            return u ? { id: u.id, name: u.name, email: u.email, role: u.role } : null;
        };
        const rawStatus = String(inv.status || 'dispatched').toLowerCase();
        const normalizedStatus =
            rawStatus === 'pending_approval'
                ? 'pending_approval'
                : rawStatus === 'rejected'
                ? 'rejected'
                : 'approved';
        return {
            ...inv,
            normalized_status: normalizedStatus,
            from_warehouse: getWarehouse(inv.from_warehouse_id, tid),
            to_warehouse: getWarehouse(inv.to_warehouse_id, tid),
            creator: mapUser(inv.created_by),
            approver: mapUser(inv.approved_by),
            rejecter: mapUser(inv.rejected_by),
            items: (inv.items || []).map((it) => {
                const prod = getProduct(it.product_id, tid);
                return {
                    ...it,
                    name: it.name || prod?.name || `Product #${it.product_id}`,
                    size_style: it.size_style ?? prod?.size_style ?? '',
                    sku: it.sku || prod?.sku || '',
                    barcode: it.barcode || prod?.barcode || '',
                    unit: it.unit || prod?.unit || 'PCS',
                    product: prod,
                };
            }),
        };
    }

    function nextTransferInvoiceNo(teamId, direction = 'warehouse_to_branch') {
        const prefix = direction === 'branch_to_warehouse' ? 'RT' : 'TI';
        const year = new Date().getFullYear();
        const pattern = new RegExp(`^${prefix}-${year}-(\\d+)$`, 'i');
        let maxSeq = 0;
        for (const inv of forTeam(stockTransferInvoices, teamId)) {
            const match = String(inv.invoice_no || '').match(pattern);
            if (match) {
                const n = Number(match[1]);
                if (Number.isFinite(n) && n > maxSeq) maxSeq = n;
            }
        }
        return `${prefix}-${year}-${String(maxSeq + 1).padStart(4, '0')}`;
    }

    function paginate(items, page = 1, perPage = 15, basePath = '', query = {}) {
        const currentPage = Math.max(1, Number(page) || 1);
        const total = items.length;
        const lastPage = Math.max(1, Math.ceil(total / perPage));
        const safePage = Math.min(currentPage, lastPage);
        const start = (safePage - 1) * perPage;
        const data = items.slice(start, start + perPage);

        const buildUrl = (p) => {
            const params = new URLSearchParams();
            Object.entries(query || {}).forEach(([k, v]) => {
                if (v !== undefined && v !== null && v !== '' && k !== 'page') params.set(k, String(v));
            });
            params.set('page', String(p));
            return `${basePath}?${params.toString()}`;
        };

        const links = [];
        links.push({ url: safePage > 1 ? buildUrl(safePage - 1) : null, label: '&laquo; Previous', active: false });
        for (let p = 1; p <= lastPage; p++) {
            links.push({ url: buildUrl(p), label: String(p), active: p === safePage });
        }
        links.push({ url: safePage < lastPage ? buildUrl(safePage + 1) : null, label: 'Next &raquo;', active: false });

        return {
            data,
            links,
            current_page: safePage,
            last_page: lastPage,
            per_page: perPage,
            total,
            from: total === 0 ? 0 : start + 1,
            to: Math.min(total, start + data.length),
        };
    }

    function getDashboardData(teamId) {
        const tid = Number(teamId || 0);
        const teamProducts = forTeam(products, tid);
        const teamStockLevels = forTeam(stockLevels, tid);
        const teamSalesOrders = forTeam(salesOrders, tid);
        const teamPurchaseOrders = forTeam(purchaseOrders, tid);
        const teamWarehouses = forTeam(warehouses, tid);
        const teamCategories = forTeam(categories, tid);
        const teamStockMovements = forTeam(stockMovements, tid);

        const hydratedProducts = teamProducts.map(hydrateProduct);
        const totalValuation = teamStockLevels.reduce((sum, sl) => {
            const p = getProduct(sl.product_id, tid);
            return sum + Number(sl.quantity || 0) * Number(p?.cost_price || 0);
        }, 0);

        const totalSalesVolume = teamSalesOrders
            .filter((so) => ['confirmed', 'dispatched', 'delivered'].includes(so.status))
            .reduce((sum, so) => sum + Number(so.total_amount || 0), 0);

        const openPOs = teamPurchaseOrders.filter((po) => ['draft', 'ordered', 'partially_received'].includes(po.status));
        const openPurchaseOrders = openPOs.reduce((sum, po) => sum + Number(po.total_amount || 0), 0);

        const lowStockProducts = hydratedProducts.filter((p) => p.is_active && p.total_stock <= p.reorder_level);

        const warehouseStockBreakdown = teamWarehouses
            .filter((w) => w.is_active)
            .map((w) => {
                const levels = teamStockLevels.filter((sl) => sl.warehouse_id === w.id);
                const totalUnits = levels.reduce((s, sl) => s + Number(sl.quantity || 0), 0);
                const totalVal = levels.reduce((s, sl) => {
                    const p = getProduct(sl.product_id, tid);
                    return s + Number(sl.quantity || 0) * Number(p?.cost_price || 0);
                }, 0);
                return {
                    id: w.id,
                    name: w.name,
                    code: w.code,
                    is_default: w.is_default,
                    total_units: totalUnits,
                    total_valuation: totalVal,
                };
            });

        // 6-month trend: demo historical curve for seeded Team 1, strict live month data for other tenants
        const salesTrend = [];
        const currentMonthPurchases = teamPurchaseOrders.reduce((s, p) => s + Number(p.total_amount || 0), 0);
        const baseSales = tid === 1 ? [410000, 520000, 480000, 615000, 740000, totalSalesVolume] : [0, 0, 0, 0, 0, totalSalesVolume];
        const basePurchases =
            tid === 1 ? [320000, 410000, 390000, 510000, 620000, currentMonthPurchases / 4] : [0, 0, 0, 0, 0, currentMonthPurchases];
        for (let i = 5; i >= 0; i--) {
            const d = new Date();
            d.setMonth(d.getMonth() - i);
            const idx = 5 - i;
            salesTrend.push({
                month: d.toLocaleDateString('en-US', { month: 'short', year: 'numeric' }),
                short_month: d.toLocaleDateString('en-US', { month: 'short' }),
                sales: Math.round(baseSales[idx]),
                purchases: Math.round(basePurchases[idx]),
            });
        }

        const categoryDistribution = teamCategories
            .map((c) => {
                const catProducts = hydratedProducts.filter((p) => p.category_id === c.id);
                const valuation = catProducts.reduce((s, p) => s + p.total_stock * p.cost_price, 0);
                const total_units = catProducts.reduce((s, p) => s + p.total_stock, 0);
                return { id: c.id, name: c.name, valuation, total_units };
            })
            .filter((c) => c.valuation > 0)
            .sort((a, b) => b.valuation - a.valuation);

        const statuses = ['confirmed', 'dispatched', 'delivered'];
        const orderStatusDistribution = statuses.map((st) => {
            const matching = teamSalesOrders.filter((o) => o.status === st);
            return {
                status: st,
                count: matching.length,
                total: matching.reduce((s, o) => s + Number(o.total_amount || 0), 0),
            };
        });

        return {
            totalValuation,
            totalProducts: teamProducts.length,
            totalSalesVolume,
            totalSalesOrders: teamSalesOrders.length,
            pendingPurchasesCount: openPOs.length,
            openPurchaseOrders,
            lowStockCount: lowStockProducts.length,
            lowStockProducts,
            warehouseStockBreakdown,
            salesTrend,
            categoryDistribution,
            orderStatusDistribution,
            recentSalesOrders: [...teamSalesOrders].reverse().slice(0, 5).map(hydrateSalesOrder),
            recentPurchaseOrders: [...teamPurchaseOrders].reverse().slice(0, 5).map(hydratePurchaseOrder),
            recentStockMovements: [...teamStockMovements].reverse().slice(0, 6).map(hydrateStockMovement),
        };
    }

    function adjustStock({ productId, warehouseId, newQuantity, reason, userId = 2, teamId = null }) {
        const p = getProduct(productId, teamId);
        const w = getWarehouse(warehouseId, teamId);
        const resolvedTeamId = Number(teamId ?? p?.team_id ?? w?.team_id ?? 0);
        if (!resolvedTeamId || !p || !w) {
            throw new Error('Product or warehouse not found in your workspace.');
        }

        let level = stockLevels.find(
            (sl) =>
                Number(sl.team_id) === resolvedTeamId &&
                sl.product_id === Number(productId) &&
                sl.warehouse_id === Number(warehouseId) &&
                !sl.product_variant_id
        );
        if (!level) {
            level = stockLevels.find(
                (sl) => Number(sl.team_id) === resolvedTeamId && sl.product_id === Number(productId) && sl.warehouse_id === Number(warehouseId)
            );
        }
        const prevQty = level ? Number(level.quantity) : 0;
        const targetQty = Math.max(0, Number(newQuantity));
        const diff = targetQty - prevQty;

        if (level) {
            level.quantity = targetQty;
        } else {
            stockLevels.push({
                id: genId(),
                team_id: resolvedTeamId,
                warehouse_id: Number(warehouseId),
                product_id: Number(productId),
                product_variant_id: null,
                quantity: targetQty,
                reserved_quantity: 0,
                batch_number: 'BATCH-ADJ',
                expiry_date: null,
            });
        }

        stockMovements.push({
            id: genId(),
            team_id: resolvedTeamId,
            warehouse_id: Number(warehouseId),
            product_id: Number(productId),
            product_variant_id: level?.product_variant_id || null,
            type: diff >= 0 ? 'in' : 'out',
            quantity: Math.abs(diff),
            quantity_change: diff,
            quantity_after: targetQty,
            unit_cost: Number(p?.cost_price || 0),
            reason: reason || 'Manual Stock Adjustment',
            reference_type: 'adjustment',
            reference_id: genId(),
            created_by: userId,
            created_at: nowIso(),
        });
    }

    function transferStock({
        productId,
        fromWarehouseId,
        toWarehouseId,
        quantity,
        reason,
        voucherNo = '',
        transferInvoiceId = null,
        transferInvoiceNo = '',
        userId = 2,
        teamId = null,
        skipPersist = false,
    }) {
        const p = getProduct(productId, teamId);
        const fromW = getWarehouse(fromWarehouseId, teamId);
        const toW = getWarehouse(toWarehouseId, teamId);
        const resolvedTeamId = Number(teamId ?? p?.team_id ?? fromW?.team_id ?? 0);
        if (!resolvedTeamId || !p || !fromW || !toW) {
            throw new Error('Product or warehouse not found in your workspace.');
        }
        if (Number(fromWarehouseId) === Number(toWarehouseId)) {
            throw new Error('Source and destination warehouse cannot be the same.');
        }

        const qty = Number(quantity);
        if (!Number.isFinite(qty) || qty <= 0) {
            throw new Error('Transfer quantity must be greater than zero.');
        }

        const fromLevels = stockLevels.filter(
            (sl) =>
                Number(sl.team_id) === resolvedTeamId &&
                Number(sl.product_id) === Number(productId) &&
                Number(sl.warehouse_id) === Number(fromWarehouseId)
        );
        const totalAvailable = fromLevels.reduce((sum, sl) => sum + Number(sl.quantity || 0), 0);
        if (totalAvailable + 1e-9 < qty) {
            const label = p.size_style ? `${p.name} / ${p.size_style}` : p.name;
            throw new Error(
                `Insufficient stock for "${label}" in ${fromW.name} (Available: ${totalAvailable}, Requested: ${qty}).`
            );
        }

        let remainingToDeduct = qty;
        let firstVariantId = null;
        let firstBatch = 'BATCH-TRF';
        for (const lvl of fromLevels) {
            if (remainingToDeduct <= 0) break;
            const currentQty = Number(lvl.quantity || 0);
            if (currentQty <= 0) continue;
            if (firstVariantId === null && lvl.product_variant_id) firstVariantId = lvl.product_variant_id;
            if (lvl.batch_number) firstBatch = lvl.batch_number;
            const take = Math.min(currentQty, remainingToDeduct);
            lvl.quantity = Number((currentQty - take).toFixed(4));
            remainingToDeduct = Number((remainingToDeduct - take).toFixed(4));
        }

        const remainingSourceAfter = fromLevels.reduce((sum, sl) => sum + Number(sl.quantity || 0), 0);

        let toLevel = stockLevels.find(
            (sl) =>
                Number(sl.team_id) === resolvedTeamId &&
                Number(sl.product_id) === Number(productId) &&
                Number(sl.warehouse_id) === Number(toWarehouseId)
        );
        if (toLevel) {
            toLevel.quantity = Number((Number(toLevel.quantity || 0) + qty).toFixed(4));
        } else {
            toLevel = {
                id: genId(),
                team_id: resolvedTeamId,
                warehouse_id: Number(toWarehouseId),
                product_id: Number(productId),
                product_variant_id: firstVariantId,
                quantity: qty,
                reserved_quantity: 0,
                batch_number: firstBatch,
                expiry_date: null,
            };
            stockLevels.push(toLevel);
        }

        const refId = transferInvoiceId || genId();
        const cleanVoucherNo = String(voucherNo || '').trim() || null;
        const cleanTransferInvoiceNo = String(transferInvoiceNo || '').trim() || null;
        const invTag = cleanTransferInvoiceNo ? ` [${cleanTransferInvoiceNo}]` : '';
        const outReason = reason
            ? `${reason}${invTag} (→ ${toW?.name || 'Target Hub'})`
            : `Transfer to ${toW?.name || 'Target Hub'}${invTag}`;
        const inReason = reason
            ? `${reason}${invTag} (← ${fromW?.name || 'Source Hub'})`
            : `Transfer from ${fromW?.name || 'Source Hub'}${invTag}`;

        stockMovements.push(
            {
                id: genId(),
                team_id: resolvedTeamId,
                warehouse_id: Number(fromWarehouseId),
                product_id: Number(productId),
                product_variant_id: firstVariantId,
                type: 'transfer_out',
                quantity: -qty,
                quantity_change: -qty,
                quantity_after: remainingSourceAfter,
                unit_cost: Number(p?.cost_price || 0),
                reason: outReason,
                voucher_no: cleanVoucherNo,
                transfer_invoice_id: transferInvoiceId ? Number(transferInvoiceId) : null,
                transfer_invoice_no: cleanTransferInvoiceNo,
                reference_type: 'transfer',
                reference_id: refId,
                created_by: userId,
                created_at: nowIso(),
            },
            {
                id: genId(),
                team_id: resolvedTeamId,
                warehouse_id: Number(toWarehouseId),
                product_id: Number(productId),
                product_variant_id: toLevel.product_variant_id || null,
                type: 'transfer_in',
                quantity: qty,
                quantity_change: qty,
                quantity_after: toLevel.quantity,
                unit_cost: Number(p?.cost_price || 0),
                reason: inReason,
                voucher_no: cleanVoucherNo,
                transfer_invoice_id: transferInvoiceId ? Number(transferInvoiceId) : null,
                transfer_invoice_no: cleanTransferInvoiceNo,
                reference_type: 'transfer',
                reference_id: refId,
                created_by: userId,
                created_at: nowIso(),
            }
        );

        if (!skipPersist) {
            persist();
        }
    }

    function transferStockBatch({
        fromWarehouseId,
        transfers,
        reason = '',
        voucherNo = '',
        direction = 'warehouse_to_branch',
        userId = 2,
        teamId = null,
    }) {
        const fromW = getWarehouse(fromWarehouseId, teamId);
        const resolvedTeamId = Number(teamId ?? fromW?.team_id ?? 0);
        if (!resolvedTeamId || !fromW) {
            throw new Error('Source warehouse not found in your workspace.');
        }

        const resolvedDirection = direction === 'branch_to_warehouse' ? 'branch_to_warehouse' : 'warehouse_to_branch';

        const normalizedLines = (Array.isArray(transfers) ? transfers : [])
            .map((line) => ({
                productId: Number(line.product_id),
                toWarehouseId: Number(line.to_warehouse_id),
                quantity: Number(line.quantity),
            }))
            .filter((line) => line.productId > 0 && line.toWarehouseId > 0 && Number.isFinite(line.quantity) && line.quantity > 0);

        if (normalizedLines.length === 0) {
            throw new Error('Please add at least one valid product and destination quantity greater than 0.');
        }

        // Phase 1: Validate every line & aggregate per-product demand before mutating state
        const demandByProduct = new Map();
        const linesByDestination = new Map();

        for (const line of normalizedLines) {
            if (line.toWarehouseId === Number(fromWarehouseId)) {
                throw new Error('Destination shop/warehouse cannot be the same as the source warehouse.');
            }
            const toW = getWarehouse(line.toWarehouseId, resolvedTeamId);
            if (!toW) {
                throw new Error('One of the selected destination shops/warehouses was not found.');
            }
            const prod = getProduct(line.productId, resolvedTeamId);
            if (!prod) {
                throw new Error('One of the selected products was not found in your catalog.');
            }
            demandByProduct.set(line.productId, Number(((demandByProduct.get(line.productId) || 0) + line.quantity).toFixed(4)));

            if (!linesByDestination.has(line.toWarehouseId)) {
                linesByDestination.set(line.toWarehouseId, new Map());
            }
            const destProductMap = linesByDestination.get(line.toWarehouseId);
            destProductMap.set(
                line.productId,
                Number(((destProductMap.get(line.productId) || 0) + line.quantity).toFixed(4))
            );
        }

        for (const [productId, totalReq] of demandByProduct.entries()) {
            const available = getProductStock(productId, Number(fromWarehouseId), resolvedTeamId);
            if (available + 1e-9 < totalReq) {
                const prod = getProduct(productId, resolvedTeamId);
                const label = prod?.size_style ? `${prod.name} / ${prod.size_style}` : prod?.name || `Product #${productId}`;
                throw new Error(
                    `Insufficient stock for "${label}" in ${fromW.name} (Available: ${available}, Total requested across shops: ${totalReq}).`
                );
            }
        }

        // Phase 2: Create one grouped Dispatch Invoice per destination branch/warehouse and execute all transfers atomically
        const cleanVoucher = resolvedDirection === 'branch_to_warehouse' ? '' : String(voucherNo || '').trim();
        const cleanReason = String(reason || '').trim();
        const finalReason = cleanVoucher
            ? cleanReason
                ? `${cleanReason} [Ref: ${cleanVoucher}]`
                : `Stock dispatch from ${cleanVoucher}`
            : cleanReason || '';

        const createdInvoices = [];
        let totalUnits = 0;

        for (const [toWarehouseId, destProductMap] of linesByDestination.entries()) {
            const invoiceId = genId();
            const invoiceNo = nextTransferInvoiceNo(resolvedTeamId, resolvedDirection);
            const invoiceItems = [];
            let invTotalQty = 0;
            let invTotalCost = 0;
            let invTotalRetail = 0;

            for (const [productId, qty] of destProductMap.entries()) {
                const prod = getProduct(productId, resolvedTeamId);
                const unitCost = Number(prod?.cost_price || 0);
                const unitPrice = Number(prod?.selling_price ?? prod?.unit_price ?? prod?.mrp ?? 0);
                const totalCost = Number((qty * unitCost).toFixed(2));
                const totalRetail = Number((qty * unitPrice).toFixed(2));

                transferStock({
                    productId,
                    fromWarehouseId: Number(fromWarehouseId),
                    toWarehouseId,
                    quantity: qty,
                    reason: finalReason,
                    voucherNo: cleanVoucher,
                    transferInvoiceId: invoiceId,
                    transferInvoiceNo: invoiceNo,
                    userId,
                    teamId: resolvedTeamId,
                    skipPersist: true,
                });

                invoiceItems.push({
                    product_id: productId,
                    name: prod?.name || `Product #${productId}`,
                    size_style: prod?.size_style || '',
                    sku: prod?.sku || '',
                    barcode: prod?.barcode || '',
                    unit: prod?.unit || 'PCS',
                    quantity: qty,
                    unit_cost: unitCost,
                    unit_price: unitPrice,
                    total_cost: totalCost,
                    total_retail: totalRetail,
                });

                invTotalQty = Number((invTotalQty + qty).toFixed(4));
                invTotalCost = Number((invTotalCost + totalCost).toFixed(2));
                invTotalRetail = Number((invTotalRetail + totalRetail).toFixed(2));
                totalUnits = Number((totalUnits + qty).toFixed(4));
            }

            const invoiceRecord = {
                id: invoiceId,
                team_id: resolvedTeamId,
                invoice_no: invoiceNo,
                direction: resolvedDirection,
                from_warehouse_id: Number(fromWarehouseId),
                to_warehouse_id: Number(toWarehouseId),
                voucher_no: cleanVoucher || null,
                notes: cleanReason || '',
                items: invoiceItems,
                total_items: invoiceItems.length,
                total_quantity: invTotalQty,
                total_cost_value: invTotalCost,
                total_retail_value: invTotalRetail,
                status: resolvedDirection === 'branch_to_warehouse' ? 'returned' : 'dispatched',
                created_by: userId,
                created_at: nowIso(),
            };

            stockTransferInvoices.push(invoiceRecord);
            createdInvoices.push(hydrateStockTransferInvoice(invoiceRecord));
        }

        persist();
        return {
            lines_count: normalizedLines.length,
            products_count: demandByProduct.size,
            destinations_count: linesByDestination.size,
            total_units: totalUnits,
            invoices: createdInvoices,
        };
    }

    function getPendingOutboundTransferQty(productId, fromWarehouseId, teamId = null) {
        const pid = Number(productId);
        const wid = Number(fromWarehouseId);
        if (!pid || !wid) return 0;
        let sum = 0;
        for (const inv of stockTransferInvoices) {
            if (teamId !== null && Number(inv.team_id) !== Number(teamId)) continue;
            if (String(inv.status || '').toLowerCase() !== 'pending_approval') continue;
            if (Number(inv.from_warehouse_id) !== wid) continue;
            for (const it of inv.items || []) {
                if (Number(it.product_id) === pid) {
                    sum = Number((sum + Number(it.quantity || 0)).toFixed(4));
                }
            }
        }
        return sum;
    }

    function createPendingStockTransferBatch({
        fromWarehouseId,
        transfers,
        reason = '',
        voucherNo = '',
        direction = 'warehouse_to_branch',
        userId = 2,
        teamId = null,
    }) {
        const fromW = getWarehouse(fromWarehouseId, teamId);
        const resolvedTeamId = Number(teamId ?? fromW?.team_id ?? 0);
        if (!resolvedTeamId || !fromW) {
            throw new Error('Source warehouse not found in your workspace.');
        }

        const resolvedDirection = direction === 'branch_to_warehouse' ? 'branch_to_warehouse' : 'warehouse_to_branch';

        const normalizedLines = (Array.isArray(transfers) ? transfers : [])
            .map((line) => ({
                productId: Number(line.product_id),
                toWarehouseId: Number(line.to_warehouse_id),
                quantity: Number(line.quantity),
            }))
            .filter((line) => line.productId > 0 && line.toWarehouseId > 0 && Number.isFinite(line.quantity) && line.quantity > 0);

        if (normalizedLines.length === 0) {
            throw new Error('Please add at least one valid product and destination quantity greater than 0.');
        }

        const demandByProduct = new Map();
        const linesByDestination = new Map();

        for (const line of normalizedLines) {
            if (line.toWarehouseId === Number(fromWarehouseId)) {
                throw new Error('Destination shop/warehouse cannot be the same as the source warehouse.');
            }
            const toW = getWarehouse(line.toWarehouseId, resolvedTeamId);
            if (!toW) {
                throw new Error('One of the selected destination shops/warehouses was not found.');
            }
            const prod = getProduct(line.productId, resolvedTeamId);
            if (!prod) {
                throw new Error('One of the selected products was not found in your catalog.');
            }
            demandByProduct.set(line.productId, Number(((demandByProduct.get(line.productId) || 0) + line.quantity).toFixed(4)));

            if (!linesByDestination.has(line.toWarehouseId)) {
                linesByDestination.set(line.toWarehouseId, new Map());
            }
            const destProductMap = linesByDestination.get(line.toWarehouseId);
            destProductMap.set(
                line.productId,
                Number(((destProductMap.get(line.productId) || 0) + line.quantity).toFixed(4))
            );
        }

        // Validate against live stock minus already-pending outbound transfers from the same source
        for (const [productId, totalReq] of demandByProduct.entries()) {
            const onHand = getProductStock(productId, Number(fromWarehouseId), resolvedTeamId);
            const pendingReserved = getPendingOutboundTransferQty(productId, Number(fromWarehouseId), resolvedTeamId);
            const effectiveAvailable = Math.max(0, Number((onHand - pendingReserved).toFixed(4)));
            if (effectiveAvailable + 1e-9 < totalReq) {
                const prod = getProduct(productId, resolvedTeamId);
                const label = prod?.size_style ? `${prod.name} / ${prod.size_style}` : prod?.name || `Product #${productId}`;
                const pendingNote = pendingReserved > 0 ? `, Pending Approval Reserved: ${pendingReserved}` : '';
                throw new Error(
                    `Insufficient available stock for "${label}" in ${fromW.name} (On Hand: ${onHand}${pendingNote}, Available: ${effectiveAvailable}, Requested: ${totalReq}).`
                );
            }
        }

        const cleanVoucher = resolvedDirection === 'branch_to_warehouse' ? '' : String(voucherNo || '').trim();
        const cleanReason = String(reason || '').trim();

        const createdInvoices = [];
        let totalUnits = 0;

        for (const [toWarehouseId, destProductMap] of linesByDestination.entries()) {
            const invoiceId = genId();
            const invoiceNo = nextTransferInvoiceNo(resolvedTeamId, resolvedDirection);
            const invoiceItems = [];
            let invTotalQty = 0;
            let invTotalCost = 0;
            let invTotalRetail = 0;

            for (const [productId, qty] of destProductMap.entries()) {
                const prod = getProduct(productId, resolvedTeamId);
                const unitCost = Number(prod?.cost_price || 0);
                const unitPrice = Number(prod?.selling_price ?? prod?.unit_price ?? prod?.mrp ?? 0);
                const totalCost = Number((qty * unitCost).toFixed(2));
                const totalRetail = Number((qty * unitPrice).toFixed(2));

                invoiceItems.push({
                    product_id: productId,
                    name: prod?.name || `Product #${productId}`,
                    size_style: prod?.size_style || '',
                    sku: prod?.sku || '',
                    barcode: prod?.barcode || '',
                    unit: prod?.unit || 'PCS',
                    quantity: qty,
                    unit_cost: unitCost,
                    unit_price: unitPrice,
                    total_cost: totalCost,
                    total_retail: totalRetail,
                });

                invTotalQty = Number((invTotalQty + qty).toFixed(4));
                invTotalCost = Number((invTotalCost + totalCost).toFixed(2));
                invTotalRetail = Number((invTotalRetail + totalRetail).toFixed(2));
                totalUnits = Number((totalUnits + qty).toFixed(4));
            }

            const invoiceRecord = {
                id: invoiceId,
                team_id: resolvedTeamId,
                invoice_no: invoiceNo,
                direction: resolvedDirection,
                from_warehouse_id: Number(fromWarehouseId),
                to_warehouse_id: Number(toWarehouseId),
                voucher_no: cleanVoucher || null,
                notes: cleanReason || '',
                items: invoiceItems,
                total_items: invoiceItems.length,
                total_quantity: invTotalQty,
                total_cost_value: invTotalCost,
                total_retail_value: invTotalRetail,
                status: 'pending_approval',
                created_by: userId,
                created_at: nowIso(),
                approved_by: null,
                approved_at: null,
                rejected_by: null,
                rejected_at: null,
                rejection_reason: '',
            };

            stockTransferInvoices.push(invoiceRecord);
            createdInvoices.push(hydrateStockTransferInvoice(invoiceRecord));
        }

        persist();
        return {
            lines_count: normalizedLines.length,
            products_count: demandByProduct.size,
            destinations_count: linesByDestination.size,
            total_units: totalUnits,
            invoices: createdInvoices,
        };
    }

    function approveStockTransferInvoice(invoiceIdOrNo, { userId = 2, teamId = null } = {}) {
        const raw = String(invoiceIdOrNo || '').trim();
        const numId = Number(raw);
        const inv = stockTransferInvoices.find(
            (x) =>
                (teamId === null || Number(x.team_id) === Number(teamId)) &&
                ((Number.isFinite(numId) && Number(x.id) === numId) ||
                    String(x.invoice_no || '').toLowerCase() === raw.toLowerCase())
        );

        if (!inv) {
            throw new Error('Stock transfer invoice not found.');
        }
        const currentStatus = String(inv.status || '').toLowerCase();
        if (currentStatus !== 'pending_approval') {
            throw new Error(
                currentStatus === 'rejected'
                    ? `Invoice ${inv.invoice_no} has already been rejected and cannot be approved.`
                    : `Invoice ${inv.invoice_no} is already approved and posted to stock.`
            );
        }

        const resolvedTeamId = Number(inv.team_id);
        const fromW = getWarehouse(inv.from_warehouse_id, resolvedTeamId);
        const toW = getWarehouse(inv.to_warehouse_id, resolvedTeamId);
        if (!fromW || !toW) {
            throw new Error('Source or destination warehouse no longer exists.');
        }

        const items = Array.isArray(inv.items) ? inv.items : [];
        if (items.length === 0) {
            throw new Error('This transfer invoice has no items to approve.');
        }

        // Atomic pre-validation of all items before mutating any stock
        const demandByProduct = new Map();
        for (const it of items) {
            const pid = Number(it.product_id);
            const qty = Number(it.quantity || 0);
            if (pid > 0 && qty > 0) {
                demandByProduct.set(pid, Number(((demandByProduct.get(pid) || 0) + qty).toFixed(4)));
            }
        }
        for (const [productId, totalReq] of demandByProduct.entries()) {
            const available = getProductStock(productId, Number(inv.from_warehouse_id), resolvedTeamId);
            if (available + 1e-9 < totalReq) {
                const prod = getProduct(productId, resolvedTeamId);
                const label = prod?.size_style ? `${prod.name} / ${prod.size_style}` : prod?.name || `Product #${productId}`;
                throw new Error(
                    `Cannot approve ${inv.invoice_no}: insufficient stock for "${label}" in ${fromW.name} (Available: ${available}, Needed: ${totalReq}).`
                );
            }
        }

        const cleanVoucher = inv.direction === 'branch_to_warehouse' ? '' : String(inv.voucher_no || '').trim();
        const cleanReason = String(inv.notes || '').trim();
        const finalReason = cleanVoucher
            ? cleanReason
                ? `${cleanReason} [Ref: ${cleanVoucher}]`
                : `Approved stock dispatch from ${cleanVoucher}`
            : cleanReason ||
              (inv.direction === 'branch_to_warehouse'
                  ? 'Approved Branch to Main Warehouse Return Transfer'
                  : 'Approved Stock Transfer Dispatch');

        for (const [productId, qty] of demandByProduct.entries()) {
            transferStock({
                productId,
                fromWarehouseId: Number(inv.from_warehouse_id),
                toWarehouseId: Number(inv.to_warehouse_id),
                quantity: qty,
                reason: finalReason,
                voucherNo: cleanVoucher,
                transferInvoiceId: inv.id,
                transferInvoiceNo: inv.invoice_no,
                userId,
                teamId: resolvedTeamId,
                skipPersist: true,
            });
        }

        inv.status = 'approved';
        inv.approved_by = userId;
        inv.approved_at = nowIso();
        inv.rejected_by = null;
        inv.rejected_at = null;
        inv.rejection_reason = '';

        persist();
        return hydrateStockTransferInvoice(inv);
    }

    function rejectStockTransferInvoice(invoiceIdOrNo, { reason = '', userId = 2, teamId = null } = {}) {
        const raw = String(invoiceIdOrNo || '').trim();
        const numId = Number(raw);
        const inv = stockTransferInvoices.find(
            (x) =>
                (teamId === null || Number(x.team_id) === Number(teamId)) &&
                ((Number.isFinite(numId) && Number(x.id) === numId) ||
                    String(x.invoice_no || '').toLowerCase() === raw.toLowerCase())
        );

        if (!inv) {
            throw new Error('Stock transfer invoice not found.');
        }
        const currentStatus = String(inv.status || '').toLowerCase();
        if (currentStatus !== 'pending_approval') {
            throw new Error(
                currentStatus === 'rejected'
                    ? `Invoice ${inv.invoice_no} is already rejected.`
                    : `Invoice ${inv.invoice_no} is already approved and cannot be rejected.`
            );
        }

        inv.status = 'rejected';
        inv.rejected_by = userId;
        inv.rejected_at = nowIso();
        inv.rejection_reason = String(reason || '').trim() || 'Rejected by approver';
        inv.approved_by = null;
        inv.approved_at = null;

        persist();
        return hydrateStockTransferInvoice(inv);
    }

    function deductWarehouseStock(productId, warehouseId, qty, reason, refType, refId, userId = 2, teamId = null) {
        const p = getProduct(productId, teamId);
        const w = getWarehouse(warehouseId, teamId);
        const resolvedTeamId = Number(teamId ?? p?.team_id ?? w?.team_id ?? 0);
        if (!resolvedTeamId || !warehouseId) return;

        let remaining = Number(qty);
        const levels = stockLevels.filter(
            (sl) => Number(sl.team_id) === resolvedTeamId && sl.product_id === Number(productId) && sl.warehouse_id === Number(warehouseId)
        );
        for (const lvl of levels) {
            if (remaining <= 0) break;
            const take = Math.min(lvl.quantity, remaining);
            lvl.quantity -= take;
            remaining -= take;
        }
        stockMovements.push({
            id: genId(),
            team_id: resolvedTeamId,
            warehouse_id: Number(warehouseId),
            product_id: Number(productId),
            product_variant_id: null,
            type: 'out',
            quantity: Number(qty),
            quantity_change: -Number(qty),
            quantity_after: getProductStock(productId, warehouseId, resolvedTeamId),
            unit_cost: Number(p?.cost_price || 0),
            reason,
            reference_type: refType,
            reference_id: refId,
            created_by: userId,
            created_at: nowIso(),
        });
    }

    function addWarehouseStock(productId, warehouseId, qty, unitCost, reason, refType, refId, userId = 2, teamId = null) {
        const p = getProduct(productId, teamId);
        const w = getWarehouse(warehouseId, teamId);
        const resolvedTeamId = Number(teamId ?? p?.team_id ?? w?.team_id ?? 0);
        if (!resolvedTeamId || !warehouseId) return;

        let lvl = stockLevels.find(
            (sl) => Number(sl.team_id) === resolvedTeamId && sl.product_id === Number(productId) && sl.warehouse_id === Number(warehouseId)
        );
        if (lvl) {
            lvl.quantity += Number(qty);
        } else {
            lvl = {
                id: genId(),
                team_id: resolvedTeamId,
                warehouse_id: Number(warehouseId),
                product_id: Number(productId),
                product_variant_id: null,
                quantity: Number(qty),
                reserved_quantity: 0,
                batch_number: `BATCH-${new Date().getFullYear()}`,
                expiry_date: null,
            };
            stockLevels.push(lvl);
        }
        stockMovements.push({
            id: genId(),
            team_id: resolvedTeamId,
            warehouse_id: Number(warehouseId),
            product_id: Number(productId),
            product_variant_id: null,
            type: 'in',
            quantity: Number(qty),
            quantity_change: Number(qty),
            quantity_after: getProductStock(productId, warehouseId, resolvedTeamId),
            unit_cost: Number(unitCost || 0),
            reason,
            reference_type: refType,
            reference_id: refId,
            created_by: userId,
            created_at: nowIso(),
        });
    }

    function initializeChartOfAccountsForTeam(teamId) {
        const tid = Number(teamId);
        if (!tid) return [];
        const existing = forTeam(chartOfAccounts, tid);
        if (existing.length > 0) return existing;

        const defaults = [
            { code: '1000', name: 'Cash & Bank Balances', type: 'asset', normal_balance: 'debit' },
            { code: '1200', name: 'Accounts Receivable', type: 'asset', normal_balance: 'debit' },
            { code: '1300', name: 'Inventory Asset', type: 'asset', normal_balance: 'debit' },
            { code: '2000', name: 'Accounts Payable', type: 'liability', normal_balance: 'credit' },
            { code: '3000', name: 'Owner Equity & Retained Earnings', type: 'equity', normal_balance: 'credit' },
            { code: '4000', name: 'Sales Revenue', type: 'revenue', normal_balance: 'credit' },
            { code: '5000', name: 'Cost of Goods Sold (COGS)', type: 'expense', normal_balance: 'debit' },
            { code: '5200', name: 'Operating & Payroll Expenses', type: 'expense', normal_balance: 'debit' },
        ];
        const created = defaults.map((d) => ({
            id: genId(),
            team_id: tid,
            code: d.code,
            account_code: d.code,
            name: d.name,
            type: d.type,
            normal_balance: d.normal_balance,
            balance: 0,
            is_system: true,
            is_active: true,
        }));
        chartOfAccounts.push(...created);
        return created;
    }

    const persistedCollections = {
        plans,
        teams,
        users,
        warehouses,
        categories,
        brands,
        units,
        productGroups,
        products,
        stockLevels,
        stockMovements,
        stockTransferInvoices,
        customers,
        suppliers,
        financialAccounts,
        salesOrders,
        purchaseOrders,
        supplierPayments,
        quotations,
        challans,
        productReturns,
        serials,
        serviceTickets,
        projects,
        employees,
        payrolls,
        expenseCategories,
        expenses,
        chartOfAccounts,
        journalEntries,
        reconciliations,
        subscriptionPayments,
    };

    let revision = 0;
    let hydratedFromCloud = false;

    function sanitizeForCloud(value) {
        if (value === undefined) return null;
        if (value === null || typeof value !== 'object') return value;
        if (Array.isArray(value)) {
            return value.map((item) => sanitizeForCloud(item));
        }
        const out = {};
        for (const [k, v] of Object.entries(value)) {
            if (v !== undefined) {
                out[k] = sanitizeForCloud(v);
            }
        }
        return out;
    }

    function ensureTenantDefaults(teamId, teamName) {
        const hasWh = warehouses.some((w) => Number(w.team_id) === Number(teamId));
        if (!hasWh) {
            warehouses.push({
                id: genId(),
                team_id: teamId,
                name: `${teamName} Main Warehouse`,
                code: `WH-${teamId}`,
                type: 'warehouse',
                location: 'Main Branch',
                address: '',
                phone: '',
                is_default: true,
                is_active: true,
            });
        }
        const hasWalkIn = customers.some((c) => Number(c.team_id) === Number(teamId) && c.is_default);
        if (!hasWalkIn) {
            customers.push({
                id: genId(),
                team_id: teamId,
                name: 'Walk-in Customer',
                email: '',
                phone: '',
                address: '',
                company_name: '',
                opening_balance: 0,
                stage: 'won',
                segment: 'Retail Walk-in',
                notes: 'Default walk-in retail customer',
                loyalty_points: 0,
                loyalty_points_earned: 0,
                loyalty_points_redeemed: 0,
                loyalty_history: [],
                is_default: true,
            });
        }
        const hasAccounts = financialAccounts.some((a) => Number(a.team_id) === Number(teamId));
        if (!hasAccounts) {
            financialAccounts.push(
                {
                    id: genId(),
                    team_id: teamId,
                    name: 'Cash in Hand',
                    type: 'cash',
                    account_number: `CASH-${teamId}`,
                    bank_name: 'Cash Counter',
                    balance: 0,
                    is_active: true,
                    is_default: true,
                },
                {
                    id: genId(),
                    team_id: teamId,
                    name: 'Main Bank Account',
                    type: 'bank',
                    account_number: `BANK-${teamId}`,
                    bank_name: 'Primary Bank',
                    balance: 0,
                    is_active: true,
                    is_default: false,
                }
            );
        }
        initializeChartOfAccountsForTeam(teamId);
        ensureDefaultUnitsForTeam(teamId);
        ensureDefaultProductGroupsForTeam(teamId);
    }

    function ensureDefaultProductGroupsForTeam(teamId) {
        const tid = Number(teamId);
        if (!tid) return [];
        const existing = productGroups.filter((g) => Number(g.team_id) === tid);
        if (existing.length > 0) return existing;
        const created = DEFAULT_PRODUCT_GROUP_TEMPLATES.map((tpl) => ({
            id: genId(),
            team_id: tid,
            name: tpl.name,
            code: tpl.code,
            allow_decimal: tpl.allow_decimal,
            description: tpl.description,
            is_active: true,
        }));
        productGroups.push(...created);
        return created;
    }

    function ensureDefaultUnitsForTeam(teamId) {
        const tid = Number(teamId);
        if (!tid) return [];
        const existing = units.filter((u) => Number(u.team_id) === tid);
        if (existing.length > 0) return existing;
        const created = DEFAULT_UNIT_TEMPLATES.map((tpl) => ({
            id: genId(),
            team_id: tid,
            name: tpl.name,
            short_name: tpl.short_name,
            allow_decimal: tpl.allow_decimal,
            description: tpl.description,
            is_active: true,
        }));
        units.push(...created);
        return created;
    }

    function loadFromDisk() {
        try {
            if (!fs.existsSync(STORE_FILE)) return;
            const raw = fs.readFileSync(STORE_FILE, 'utf8');
            if (!raw) return;
            const data = JSON.parse(raw);
            if (!data || typeof data !== 'object') return;

            if (typeof data.nextId === 'number' && data.nextId > nextId) {
                nextId = data.nextId;
            }
            if (typeof data.revision === 'number' && data.revision > revision) {
                revision = data.revision;
            }
            for (const [key, targetArr] of Object.entries(persistedCollections)) {
                if (Array.isArray(data[key])) {
                    targetArr.splice(0, targetArr.length, ...data[key]);
                }
            }
            if (data.siteSettings && typeof data.siteSettings === 'object') {
                Object.assign(siteSettings, data.siteSettings);
            }
            if (Array.isArray(data.sessions)) {
                sessions.clear();
                for (const entry of data.sessions) {
                    if (Array.isArray(entry) && entry[0] && entry[1]) {
                        sessions.set(entry[0], entry[1]);
                    }
                }
            }
        } catch (err) {
            console.error('[Store] Failed to load persisted store data:', err.message);
        }
    }

    function bumpRevision() {
        revision += 1;
        return revision;
    }

    function persist(options = {}) {
        if (options && options.skipRevision !== true) {
            revision += 1;
        }
        const tmpFile = `${STORE_FILE}.${process.pid}.${Date.now()}.${Math.random().toString(36).slice(2)}.tmp`;
        try {
            fs.mkdirSync(path.dirname(STORE_FILE), { recursive: true });
            const payload = {
                nextId,
                revision,
                siteSettings,
                sessions: [...sessions.entries()].slice(-500),
            };
            for (const [key, arr] of Object.entries(persistedCollections)) {
                payload[key] = arr;
            }
            fs.writeFileSync(tmpFile, JSON.stringify(payload), 'utf8');
            fs.renameSync(tmpFile, STORE_FILE);
        } catch (err) {
            try {
                if (fs.existsSync(tmpFile)) fs.unlinkSync(tmpFile);
            } catch {}
            console.error('[Store] Failed to persist store data:', err.message);
        }
    }

    function exportCloudSnapshot() {
        const collections = {};
        for (const [key, arr] of Object.entries(persistedCollections)) {
            collections[key] = sanitizeForCloud(arr.slice(0, 500));
        }
        return {
            revision,
            nextId,
            tenantCount: teams.length,
            siteSettings: sanitizeForCloud(siteSettings),
            collections,
        };
    }

    function hydrateCloudSnapshot(snapshot) {
        if (!snapshot || typeof snapshot !== 'object') return false;

        if (typeof snapshot.nextId === 'number' && Number.isFinite(snapshot.nextId) && snapshot.nextId > nextId) {
            nextId = snapshot.nextId;
        }
        if (snapshot.siteSettings && typeof snapshot.siteSettings === 'object' && !Array.isArray(snapshot.siteSettings)) {
            Object.assign(siteSettings, snapshot.siteSettings);
        }
        const incomingCollections = snapshot.collections && typeof snapshot.collections === 'object' ? snapshot.collections : {};
        for (const [key, targetArr] of Object.entries(persistedCollections)) {
            if (Array.isArray(incomingCollections[key])) {
                targetArr.splice(0, targetArr.length, ...incomingCollections[key]);
            }
        }
        // Recompute nextId from hydrated teams/users to prevent any ID collision
        let maxFoundId = nextId;
        for (const arr of Object.values(persistedCollections)) {
            for (const item of arr) {
                if (item && typeof item.id === 'number' && item.id > maxFoundId) {
                    maxFoundId = item.id;
                }
            }
        }
        nextId = Math.max(nextId, maxFoundId);

        if (typeof snapshot.revision === 'number' && Number.isFinite(snapshot.revision)) {
            revision = Math.max(revision, snapshot.revision);
        }
        hydratedFromCloud = true;
        persist({ skipRevision: true });
        return true;
    }

    function getSyncMeta() {
        return {
            revision,
            hydratedFromCloud,
            isFreshBoot: !hydratedFromCloud && teams.length <= 2 && nextId <= 1000,
            tenantCount: teams.length,
        };
    }

    function normalizePurchaseOrdersUnitCostOnly() {
        let changed = false;
        for (const po of purchaseOrders) {
            if (!po || typeof po !== 'object') continue;
            const items = Array.isArray(po.items) ? po.items : [];
            const hasHeaderTax = Number(po.tax_amount || 0) > 0;
            const hasItemTax = items.some((it) => Number(it.tax_amount || 0) > 0);
            if (!hasHeaderTax && !hasItemTax) continue;

            let grossSubtotal = 0;
            let totalLineDiscount = 0;
            for (const it of items) {
                const qty = Math.max(0, Number(it.quantity || 0));
                const cost = Math.max(0, Number(it.unit_cost || 0));
                const disc = Math.max(0, Number(it.discount || 0));
                const grossLine = qty * cost;
                const netLine = Math.max(0, Number((grossLine - disc).toFixed(2)));
                grossSubtotal += grossLine;
                totalLineDiscount += disc;

                // Preserve tax_percent on item & sync to product for sales VAT tracking,
                // while removing tax_amount from vendor purchase cost.
                if ((it.tax_percent === undefined || it.tax_percent === null) && Number(it.tax_amount || 0) > 0 && netLine > 0) {
                    it.tax_percent = Number(((Number(it.tax_amount) / netLine) * 100).toFixed(2));
                }
                const prod = getProduct(it.product_id, po.team_id);
                if (prod && Number(it.tax_percent || 0) > 0 && (prod.tax_rate === undefined || prod.tax_rate === null)) {
                    prod.tax_rate = Number(it.tax_percent);
                }
                it.tax_amount = 0;
                it.total_cost = netLine;
                it.line_total = netLine;
            }

            grossSubtotal = Number(grossSubtotal.toFixed(2));
            const headerDiscount = Math.max(0, Number(po.header_discount || 0));
            const discountTotal = Number((totalLineDiscount + headerDiscount).toFixed(2));
            const shippingCost = Math.max(0, Number(po.shipping_cost || 0));
            const otherCost = Math.max(0, Number(po.other_cost || 0));
            const netTotal = Math.max(0, Number((grossSubtotal - discountTotal + shippingCost + otherCost).toFixed(2)));
            const paid = Math.min(netTotal, Math.max(0, Number(po.paid_amount || 0)));
            const due = Math.max(0, Number((netTotal - paid).toFixed(2)));

            po.subtotal = grossSubtotal;
            po.tax_amount = 0;
            po.total_amount = netTotal;
            po.paid_amount = paid;
            po.due_amount = due;
            po.payment_status = due <= 0 ? 'paid' : paid > 0 ? 'partial' : 'unpaid';
            changed = true;
        }
        if (changed) {
            persist({ skipRevision: true });
        }
    }

    loadFromDisk();
    normalizePurchaseOrdersUnitCostOnly();

    return {
        genId,
        slugify,
        todayStr,
        nowIso,
        persist,
        bumpRevision,
        exportCloudSnapshot,
        hydrateCloudSnapshot,
        getSyncMeta,
        ensureTenantDefaults,
        ensureDefaultUnitsForTeam,
        ensureDefaultProductGroupsForTeam,
        forTeam,
        plans,
        teams,
        users,
        warehouses,
        categories,
        brands,
        units,
        productGroups,
        products,
        stockLevels,
        stockMovements,
        stockTransferInvoices,
        customers,
        suppliers,
        financialAccounts,
        salesOrders,
        purchaseOrders,
        supplierPayments,
        quotations,
        challans,
        productReturns,
        serials,
        serviceTickets,
        projects,
        employees,
        payrolls,
        expenseCategories,
        expenses,
        chartOfAccounts,
        journalEntries,
        reconciliations,
        subscriptionPayments,
        siteSettings,
        sessions,
        getCategory,
        getBrand,
        getUnit,
        getProductGroup,
        getWarehouse,
        getCustomer,
        getSupplier,
        getProduct,
        getProductStock,
        getProductAvailable,
        getTeamTaxRule,
        computeProductVat,
        hydrateProduct,
        hydrateSalesOrder,
        hydratePurchaseOrder,
        hydrateStockMovement,
        hydrateStockTransferInvoice,
        paginate,
        getDashboardData,
        adjustStock,
        transferStock,
        transferStockBatch,
        getPendingOutboundTransferQty,
        createPendingStockTransferBatch,
        approveStockTransferInvoice,
        rejectStockTransferInvoice,
        deductWarehouseStock,
        addWarehouseStock,
        initializeChartOfAccountsForTeam,
    };
}
