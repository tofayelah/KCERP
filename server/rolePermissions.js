// Centralized Team Roles, Access Rights Matrix, and Server-Side RBAC Enforcement

export const AVAILABLE_ROLES = [
    {
        key: 'admin',
        name: 'Administrator',
        badge: 'Management Access',
        description:
            'Can manage inventory, products, warehouses, orders, accounting, HR, and reports (excluding billing & team ownership).',
        permissions: [
            'Manage Products & Inventory',
            'Manage Warehouses & Outlets',
            'Process Sales & Invoicing',
            'Manage Purchase Orders & Vendors',
            'Double-Entry Accounting & Ledger',
            'HR, Payroll & Expenses',
            'View Business & Financial Reports',
        ],
    },
    {
        key: 'staff',
        name: 'Staff / Operations',
        badge: 'Operational',
        description:
            'Day-to-day operations: creating orders, issuing challans, receiving stock, and tickets.',
        permissions: [
            'Process Sales Orders & POS',
            'Receive Stock & Handle Warranties',
            'Handle Workshop Service Tickets',
            'Issue Delivery Challans',
            'Restricted from Products/Warehouses CRUD',
            'Restricted from Accounting & Payroll',
        ],
    },
    {
        key: 'viewer',
        name: 'Viewer',
        badge: 'Read Only',
        description:
            'Read-only access for auditors and reviewers to inspect reports and dashboards.',
        permissions: [
            'View Sales & Stock Reports',
            'View Accounting & Trial Balance',
            'Restricted from All Mutations',
        ],
    },
];

export const VALID_MEMBER_ROLE_KEYS = new Set(AVAILABLE_ROLES.map((r) => r.key));

export function normalizeRoleKey(rawRole) {
    const val = String(rawRole || '').trim().toLowerCase();
    if (!val) return 'staff';
    if (val === 'owner') return 'owner';
    if (val === 'super_admin' || val === 'super admin') return 'super_admin';
    if (['admin', 'administrator', 'manager', 'accountant'].includes(val)) return 'admin';
    if (['staff', 'editor', 'editor / staff', 'staff / operations', 'operational', 'cashier'].includes(val)) return 'staff';
    if (['viewer', 'read only', 'readonly', 'auditor', 'reviewer'].includes(val)) return 'viewer';
    return 'staff';
}

export function getRoleMeta(roleKey) {
    const normalized = normalizeRoleKey(roleKey);
    if (normalized === 'owner') {
        return {
            key: 'owner',
            name: 'Owner',
            badge: 'Full Ownership',
            description: 'Organization owner with unrestricted access including billing and team ownership.',
            permissions: ['Full Workspace Access', 'Billing & Subscription Management', 'Team Ownership & Access Control'],
        };
    }
    return AVAILABLE_ROLES.find((r) => r.key === normalized) || AVAILABLE_ROLES[1];
}

export function isTeamOwner(user, team) {
    if (!user || !team) return false;
    if (Number(team.user_id) === Number(user.id)) return true;
    return Array.isArray(user.owned_team_ids) && user.owned_team_ids.map(Number).includes(Number(team.id));
}

export function getUserTeamRoleKey(user, team) {
    if (!user) return null;
    if (user.is_super_admin) return 'super_admin';
    if (team && isTeamOwner(user, team)) return 'owner';
    const perTeamRole = team && user.team_roles && user.team_roles[String(team.id)];
    const resolved = normalizeRoleKey(perTeamRole || user.role || 'staff');
    // Non-owner members cannot implicitly escalate to owner or super_admin
    if (resolved === 'owner' || resolved === 'super_admin') return 'admin';
    return resolved;
}

export function getRolePermissionsList(roleKey) {
    switch (roleKey) {
        case 'super_admin':
        case 'owner':
            return ['*'];
        case 'admin':
            return [
                'products.manage',
                'inventory.manage',
                'warehouses.manage',
                'sales.manage',
                'pos.manage',
                'purchases.manage',
                'vendors.manage',
                'accounting.manage',
                'hr.manage',
                'payroll.manage',
                'expenses.manage',
                'reports.view',
                'settings.company',
            ];
        case 'staff':
            return [
                'sales.process',
                'pos.process',
                'stock.receive',
                'warranties.manage',
                'services.manage',
                'challans.issue',
                'customers.view',
                'products.view',
                'warehouses.view',
            ];
        case 'viewer':
            return [
                'reports.view',
                'sales.view',
                'stock.view',
                'accounting.view',
                'trial_balance.view',
                'dashboard.view',
            ];
        default:
            return [];
    }
}

const MUTATING_METHODS = new Set(['POST', 'PUT', 'PATCH', 'DELETE']);

function matchesPrefix(pathname, prefixes) {
    return prefixes.some((p) => pathname === p || pathname.startsWith(`${p}/`));
}

/**
 * Enforces the Roles & Access Rights Matrix server-side for tenant sessions.
 * Super Admins and Workspace Owners always have unrestricted access.
 */
export function checkRoleAccess({ roleKey, method, path: reqPath }) {
    if (!roleKey || roleKey === 'super_admin' || roleKey === 'owner') {
        return { allowed: true };
    }

    const upperMethod = String(method || 'GET').toUpperCase();
    const isMutation = MUTATING_METHODS.has(upperMethod);
    const pathname = String(reqPath || '/');

    // Allow self-service session & profile endpoints for all authenticated roles
    const selfServicePaths = ['/logout', '/user/profile', '/user/password', '/current-team', '/teams/switch'];
    if (matchesPrefix(pathname, selfServicePaths)) {
        return { allowed: true };
    }

    // 1. Viewer: Read Only — restricted from ALL mutations
    if (roleKey === 'viewer') {
        if (isMutation) {
            return {
                allowed: false,
                reason: 'Viewer role is read-only and restricted from creating, editing, or deleting records.',
            };
        }
        // Prevent opening create/edit forms directly
        if (pathname.endsWith('/create') || pathname.endsWith('/edit')) {
            return {
                allowed: false,
                reason: 'Viewer role is read-only and cannot open create or edit forms.',
            };
        }
        return { allowed: true };
    }

    // 2. Administrator: Management Access — excluding billing & team ownership
    if (roleKey === 'admin') {
        if (isMutation && matchesPrefix(pathname, ['/settings/subscription', '/settings/billing'])) {
            return {
                allowed: false,
                reason: 'Only the workspace owner can manage billing and subscription plans.',
            };
        }
        if (isMutation && matchesPrefix(pathname, ['/settings/team/members'])) {
            return {
                allowed: false,
                reason: 'Only the workspace owner can add, update, or remove team members.',
            };
        }
        return { allowed: true };
    }

    // 3. Staff / Operations: Operational — restricted from Products/Warehouses CRUD, Accounting & Payroll, and Admin Settings
    if (roleKey === 'staff') {
        // Restricted from Accounting, Expenses, HR & Payroll (all methods)
        const financeAndHrPrefixes = [
            '/accounting',
            '/expenses',
            '/expense-categories',
            '/employees',
            '/payroll',
        ];
        if (matchesPrefix(pathname, financeAndHrPrefixes)) {
            return {
                allowed: false,
                reason: 'Staff / Operations role is restricted from Accounting, Expenses, and Payroll modules.',
            };
        }

        // Restricted from Products & Warehouses CRUD (mutations + create/edit pages)
        const catalogAndWarehousePrefixes = ['/products', '/categories', '/brands', '/product-groups', '/units', '/warehouses'];
        if (matchesPrefix(pathname, catalogAndWarehousePrefixes)) {
            if (isMutation || pathname.endsWith('/create') || pathname.endsWith('/edit')) {
                return {
                    allowed: false,
                    reason: 'Staff / Operations role is restricted from Products and Warehouses CRUD.',
                };
            }
        }

        // Restricted from Company Settings, Tax Compliance, Billing, Loyalty Rules, Cloud Sync & Team Management mutations
        if (isMutation && matchesPrefix(pathname, ['/settings/company', '/settings/tax-compliance', '/settings/subscription', '/settings/team/members', '/crm/loyalty-settings', '/api/cloud-sync'])) {
            return {
                allowed: false,
                reason: 'Staff / Operations role is restricted from workspace settings and loyalty rule changes.',
            };
        }

        return { allowed: true };
    }

    return { allowed: true };
}
