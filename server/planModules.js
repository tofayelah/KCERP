// Canonical Subscription Plan Module Definitions & Route Matching

export const PLAN_MODULES = [
    {
        key: 'pos',
        label: 'POS',
        description: 'Fast point-of-sale billing terminal, barcode checkout & thermal receipts',
        prefixes: ['/pos'],
    },
    {
        key: 'inventory',
        label: 'Inventory',
        description: 'Multi-warehouse stock levels, adjustments, transfers, products, categories, brands, groups & units',
        prefixes: ['/inventory', '/products', '/barcodes', '/categories', '/brands', '/product-groups', '/units', '/warehouses'],
    },
    {
        key: 'sales_quotations',
        label: 'Sales & Quotations',
        description: 'Quotations, sales orders, delivery challans & product return management',
        prefixes: ['/quotations', '/sales', '/challans', '/returns'],
    },
    {
        key: 'purchases',
        label: 'Purchases',
        description: 'Purchase orders, inbound receiving, suppliers & vendor due ledger',
        prefixes: ['/purchases', '/vendors', '/vendor-dues'],
    },
    {
        key: 'accounting',
        label: 'Accounting',
        description: 'Bank & MFS accounts, expenses, chart of accounts, journal & financial reports',
        prefixes: ['/bank-accounts', '/expenses', '/expense-categories', '/accounts', '/journal', '/accounting', '/reports'],
    },
    {
        key: 'hr_payroll',
        label: 'HR & Payroll',
        description: 'Staff employee directory, salary structures & monthly payroll processing',
        prefixes: ['/employees', '/payroll'],
    },
    {
        key: 'crm',
        label: 'CRM',
        description: 'Customer relationship management, pipeline stages, follow-ups & due ledger',
        prefixes: ['/crm', '/dues'],
    },
    {
        key: 'projects',
        label: 'Projects',
        description: 'Project costing, material allocations, client milestones & project billing',
        prefixes: ['/projects'],
    },
    {
        key: 'service_warranty',
        label: 'Service & Warranty',
        description: 'Repair workshop service tickets, device diagnostics & serial warranty tracking',
        prefixes: ['/services', '/warranties'],
    },
];

export const ALL_MODULE_KEYS = PLAN_MODULES.map((m) => m.key);

export function createDefaultModuleMap(defaultValue = true) {
    return Object.fromEntries(ALL_MODULE_KEYS.map((key) => [key, Boolean(defaultValue)]));
}

export function normalizeModules(input, fallbackValue = true) {
    const result = createDefaultModuleMap(fallbackValue);
    if (!input) return result;

    if (Array.isArray(input)) {
        for (const key of ALL_MODULE_KEYS) {
            result[key] = input.includes(key);
        }
        return result;
    }

    if (typeof input === 'object') {
        for (const key of ALL_MODULE_KEYS) {
            if (Object.prototype.hasOwnProperty.call(input, key)) {
                const v = input[key];
                result[key] = v === true || v === 1 || v === '1' || v === 'true' || v === 'on';
            }
        }
    }

    return result;
}

export function getModuleForPath(pathname) {
    const cleanPath = String(pathname || '').split('?')[0];
    for (const mod of PLAN_MODULES) {
        for (const prefix of mod.prefixes) {
            if (cleanPath === prefix || cleanPath.startsWith(`${prefix}/`)) {
                return mod;
            }
        }
    }
    return null;
}

export function getPlanModulesMap(plan) {
    if (!plan) return createDefaultModuleMap(true);
    return normalizeModules(plan.modules, true);
}
