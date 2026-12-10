/**
 * Phase 0 Security TDD Test Specification for firestore.rules
 * Verifies the "Dirty Dozen" attack payloads return PERMISSION_DENIED.
 * Intended to run against the Firebase Firestore Rules Emulator (`@firebase/rules-unit-testing`).
 */

export interface DirtyDozenCase {
    id: number;
    name: string;
    operation: 'get' | 'list' | 'create' | 'update' | 'delete';
    path: string;
    auth: { uid: string; email: string; email_verified: boolean } | null;
    payload?: Record<string, unknown>;
    expected: 'PERMISSION_DENIED';
}

export const DIRTY_DOZEN_TESTS: DirtyDozenCase[] = [
    {
        id: 1,
        name: 'Unauthenticated read of tenant PII',
        operation: 'get',
        path: 'tenants/uidA__1001',
        auth: null,
        expected: 'PERMISSION_DENIED',
    },
    {
        id: 2,
        name: 'Email spoofing with email_verified=false',
        operation: 'create',
        path: 'tenants/uidSpoof__1001',
        auth: { uid: 'uidSpoof', email: 'tofayelah@gmail.com', email_verified: false },
        payload: { ownerUid: 'uidSpoof', teamId: 1001, name: 'Spoofed' },
        expected: 'PERMISSION_DENIED',
    },
    {
        id: 3,
        name: 'Identity spoofing setting ownerUid to another user',
        operation: 'create',
        path: 'tenants/uidA__1001',
        auth: { uid: 'uidA', email: 'a@example.com', email_verified: true },
        payload: { ownerUid: 'uidB', teamId: 1001, name: 'Sonari' },
        expected: 'PERMISSION_DENIED',
    },
    {
        id: 4,
        name: 'Cross-owner PII get on erpCollections',
        operation: 'get',
        path: 'erpCollections/uidA__users',
        auth: { uid: 'uidB', email: 'b@example.com', email_verified: true },
        expected: 'PERMISSION_DENIED',
    },
    {
        id: 5,
        name: 'Unscoped list query across other owners tenants',
        operation: 'list',
        path: 'tenants',
        auth: { uid: 'uidB', email: 'b@example.com', email_verified: true },
        expected: 'PERMISSION_DENIED',
    },
    {
        id: 6,
        name: 'Shadow field injection on tenant create',
        operation: 'create',
        path: 'tenants/uidA__1002',
        auth: { uid: 'uidA', email: 'a@example.com', email_verified: true },
        payload: { ownerUid: 'uidA', teamId: 1002, name: 'Sonari', isSuperAdmin: true },
        expected: 'PERMISSION_DENIED',
    },
    {
        id: 7,
        name: 'Self-assigned admin document escalation',
        operation: 'create',
        path: 'admins/uidA',
        auth: { uid: 'uidA', email: 'a@example.com', email_verified: true },
        payload: { uid: 'uidA', email: 'a@example.com' },
        expected: 'PERMISSION_DENIED',
    },
    {
        id: 8,
        name: 'Immutable teamId and ownerUid tampering on update',
        operation: 'update',
        path: 'tenants/uidA__1001',
        auth: { uid: 'uidA', email: 'a@example.com', email_verified: true },
        payload: { teamId: 9999, ownerUid: 'uidB' },
        expected: 'PERMISSION_DENIED',
    },
    {
        id: 9,
        name: 'Forged client timestamp instead of serverTimestamp',
        operation: 'create',
        path: 'erpMeta/uidA',
        auth: { uid: 'uidA', email: 'a@example.com', email_verified: true },
        payload: { ownerUid: 'uidA', nextId: 1000, revision: 1, tenantCount: 1, siteSettings: {}, createdAt: '2020-01-01T00:00:00Z' },
        expected: 'PERMISSION_DENIED',
    },
    {
        id: 10,
        name: 'Document ID poisoning with oversized/invalid characters',
        operation: 'create',
        path: `tenants/${'x'.repeat(200)}`,
        auth: { uid: 'uidA', email: 'a@example.com', email_verified: true },
        payload: { ownerUid: 'uidA', teamId: 1003, name: 'Sonari' },
        expected: 'PERMISSION_DENIED',
    },
    {
        id: 11,
        name: 'Value poisoning with oversized name string',
        operation: 'update',
        path: 'tenants/uidA__1001',
        auth: { uid: 'uidA', email: 'a@example.com', email_verified: true },
        payload: { name: 'A'.repeat(5000) },
        expected: 'PERMISSION_DENIED',
    },
    {
        id: 12,
        name: 'Non-admin mutation of archived terminal-state tenant',
        operation: 'update',
        path: 'tenants/uidA__archived',
        auth: { uid: 'uidA', email: 'a@example.com', email_verified: true },
        payload: { status: 'active' },
        expected: 'PERMISSION_DENIED',
    },
];
