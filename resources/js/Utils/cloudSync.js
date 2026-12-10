import { ref } from 'vue';
import { router } from '@inertiajs/vue3';
import { onAuthStateChanged } from 'firebase/auth';
import {
    collection,
    doc,
    getDoc,
    getDocs,
    writeBatch,
    query,
    where,
    limit,
    serverTimestamp,
} from 'firebase/firestore';
import {
    db,
    auth,
    OperationType,
    handleFirestoreError,
    signInWithGoogle,
    signOutGoogle,
} from '@/Utils/firebase';

const VALID_ID_REGEX = /^[a-zA-Z0-9_\-]+$/;
const VALID_COLLECTION_KEY_REGEX = /^[a-zA-Z0-9_]+$/;
const VALID_TENANT_STATUSES = new Set(['active', 'suspended', 'archived']);
const VALID_BILLING_CYCLES = new Set(['monthly', 'yearly']);

const cloudUser = ref(null);
const authReady = ref(false);
const syncStatus = ref('disconnected'); // 'disconnected' | 'syncing' | 'synced' | 'error'
const lastSyncedAt = ref(null);
const syncedTenantCount = ref(0);
const syncError = ref('');

let authInitialized = false;
let syncInFlight = false;
let pushTimer = null;
let lastSyncedRevision = -1;
let metaExistsInCloud = false;
let hasDiscoveredExistingDocs = false;
const knownCollectionDocs = new Set();
const knownTenantDocIds = new Set();
const pushedChecksums = new Map();
let latestServerMeta = null;

function computeChecksum(items) {
    const str = JSON.stringify(items || []);
    let hash = 2166136261;
    for (let i = 0; i < str.length; i++) {
        hash ^= str.charCodeAt(i);
        hash = Math.imul(hash, 16777619);
    }
    return `v1_${(hash >>> 0).toString(16)}_${str.length}`;
}

function clampString(val, maxLen, fallback = '') {
    const str = val === undefined || val === null ? fallback : String(val);
    return str.slice(0, maxLen);
}

function stripUndefinedDeep(value) {
    if (value === undefined) return null;
    if (value === null || typeof value !== 'object') return value;
    if (Array.isArray(value)) return value.map((v) => stripUndefinedDeep(v));
    const out = {};
    for (const [k, v] of Object.entries(value)) {
        if (v !== undefined) {
            out[k] = stripUndefinedDeep(v);
        }
    }
    return out;
}

function limitMapKeys(obj, maxKeys) {
    if (!obj || typeof obj !== 'object' || Array.isArray(obj)) return {};
    const entries = Object.entries(obj).slice(0, maxKeys);
    const out = {};
    for (const [k, v] of entries) {
        out[k] = stripUndefinedDeep(v);
    }
    return out;
}

function buildTenantPayload(uid, team, usersList, plansList, isCreate) {
    const owner = (usersList || []).find((u) => Number(u.id) === Number(team.user_id)) || null;
    const plan =
        (plansList || []).find((p) => Number(p.id) === Number(team.subscription?.plan_id)) ||
        team.subscription?.plan ||
        null;

    const rawStatus = String(team.status || 'active').toLowerCase();
    const status = VALID_TENANT_STATUSES.has(rawStatus) ? rawStatus : 'active';
    const rawCycle = String(team.subscription?.billing_cycle || 'monthly').toLowerCase();
    const billingCycle = VALID_BILLING_CYCLES.has(rawCycle) ? rawCycle : 'monthly';

    const updateFields = {
        name: clampString(team.name, 160, 'Workspace') || 'Workspace',
        legalName: clampString(team.legal_name, 200, ''),
        status,
        ownerName: clampString(owner?.name, 120, 'Tenant Owner') || 'Tenant Owner',
        ownerEmail: clampString(owner?.email || team.email || team.company_email, 254, ''),
        ownerPhone: clampString(owner?.phone || team.phone || team.company_phone, 32, ''),
        planId: Math.max(1, Math.min(1000000, Number(team.subscription?.plan_id || plan?.id || 1) || 1)),
        planName: clampString(plan?.name || team.subscription?.plan?.name, 100, 'Starter') || 'Starter',
        billingCycle,
        currencyCode: clampString(team.currency_code, 10, 'BDT') || 'BDT',
        currencySymbol: clampString(team.currency_symbol, 10, '৳') || '৳',
        companyAddress: clampString(team.company_address || team.address_line1, 400, ''),
        city: clampString(team.city, 100, ''),
        country: clampString(team.country, 100, ''),
        taxId: clampString(team.tax_id, 64, ''),
        subscription: limitMapKeys(team.subscription || {}, 25),
        loyaltyConfig: limitMapKeys(team.loyalty_config || {}, 10),
        updatedAt: serverTimestamp(),
    };

    if (isCreate) {
        return {
            ownerUid: uid,
            teamId: Math.max(1, Math.min(1000000000, Number(team.id || 1) || 1)),
            ...updateFields,
            createdAt: serverTimestamp(),
        };
    }

    return updateFields;
}

async function fetchServerSnapshot() {
    const res = await fetch('/api/cloud-sync/export', {
        method: 'GET',
        headers: { Accept: 'application/json' },
        credentials: 'same-origin',
    });
    if (!res.ok) {
        if (res.status === 401 || res.status === 403) return null;
        throw new Error(`Export failed (${res.status})`);
    }
    return res.json();
}

async function postServerHydrate(payload) {
    const res = await fetch('/api/cloud-sync/hydrate', {
        method: 'POST',
        headers: {
            'Content-Type': 'application/json',
            Accept: 'application/json',
            'X-Requested-With': 'XMLHttpRequest',
        },
        credentials: 'same-origin',
        body: JSON.stringify(payload),
    });
    if (!res.ok) {
        if (res.status === 401 || res.status === 403) return null;
        throw new Error(`Hydrate failed (${res.status})`);
    }
    return res.json();
}

async function loadCloudMeta(uid) {
    const metaPath = `erpMeta/${uid}`;
    try {
        const snap = await getDoc(doc(db, 'erpMeta', uid));
        metaExistsInCloud = snap.exists();
        return snap.exists() ? snap.data() : null;
    } catch (error) {
        handleFirestoreError(error, OperationType.GET, metaPath);
    }
}

async function discoverExistingCloudDocs(uid, { force = false } = {}) {
    if (hasDiscoveredExistingDocs && !force) return null;

    let colSnap;
    try {
        colSnap = await getDocs(
            query(collection(db, 'erpCollections'), where('ownerUid', '==', uid), limit(50))
        );
    } catch (error) {
        handleFirestoreError(error, OperationType.LIST, 'erpCollections');
    }

    let tenantSnap;
    try {
        tenantSnap = await getDocs(
            query(collection(db, 'tenants'), where('ownerUid', '==', uid), limit(100))
        );
    } catch (error) {
        handleFirestoreError(error, OperationType.LIST, 'tenants');
    }

    knownCollectionDocs.clear();
    pushedChecksums.clear();
    const collectionsMap = {};

    colSnap.forEach((d) => {
        knownCollectionDocs.add(d.id);
        const data = d.data();
        if (data?.collectionKey) {
            if (typeof data.checksum === 'string') {
                pushedChecksums.set(data.collectionKey, data.checksum);
            }
            if (Array.isArray(data.items)) {
                collectionsMap[data.collectionKey] = data.items;
            }
        }
    });

    knownTenantDocIds.clear();
    tenantSnap.forEach((d) => knownTenantDocIds.add(d.id));

    hasDiscoveredExistingDocs = true;
    return collectionsMap;
}

async function pullFromCloudAndHydrate(uid, cloudMeta) {
    const collectionsMap = await discoverExistingCloudDocs(uid, { force: true });
    if (!collectionsMap || Object.keys(collectionsMap).length === 0) {
        return false;
    }

    const hydrateRes = await postServerHydrate({
        nextId: Number(cloudMeta?.nextId || 1000),
        revision: Number(cloudMeta?.revision || 1),
        siteSettings: cloudMeta?.siteSettings || {},
        collections: collectionsMap,
    });

    if (hydrateRes?.ok) {
        lastSyncedRevision = Number(hydrateRes.sync?.revision ?? cloudMeta?.revision ?? 1);
        syncedTenantCount.value = Number(hydrateRes.sync?.tenantCount ?? cloudMeta?.tenantCount ?? 0);
        lastSyncedAt.value = new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
        return true;
    }
    return false;
}

async function pushServerToCloud(uid, forcePush = false) {
    if (!VALID_ID_REGEX.test(uid)) return false;

    const snapshot = await fetchServerSnapshot();
    if (!snapshot || !snapshot.collections) return false;

    // ALWAYS discover existing cloud documents before deciding create vs update
    // so an interrupted previous write can never collide with allow update's createdAt immutability.
    await discoverExistingCloudDocs(uid, { force: !hasDiscoveredExistingDocs });

    const batch = writeBatch(db);
    let writeCount = 0;
    let teamsOrUsersChanged = forcePush || !metaExistsInCloud;
    const pendingNewCollectionDocs = [];
    const pendingChecksums = [];

    for (const [key, rawItems] of Object.entries(snapshot.collections)) {
        if (!VALID_COLLECTION_KEY_REGEX.test(key) || !Array.isArray(rawItems)) continue;
        const boundedItems = rawItems
            .slice(0, 500)
            .filter((item) => item && typeof item === 'object' && !Array.isArray(item))
            .map((item) => stripUndefinedDeep(item));

        const checksum = computeChecksum(boundedItems);
        const docId = `${uid}__${key}`;
        if (!forcePush && pushedChecksums.get(key) === checksum && knownCollectionDocs.has(docId)) {
            continue;
        }

        if (key === 'teams' || key === 'users' || key === 'plans') {
            teamsOrUsersChanged = true;
        }

        const docRef = doc(db, 'erpCollections', docId);
        if (knownCollectionDocs.has(docId)) {
            batch.update(docRef, {
                checksum: clampString(checksum, 128, 'v1'),
                itemCount: boundedItems.length,
                items: boundedItems,
                updatedAt: serverTimestamp(),
            });
        } else {
            batch.set(docRef, {
                ownerUid: uid,
                collectionKey: clampString(key, 64),
                checksum: clampString(checksum, 128, 'v1'),
                itemCount: boundedItems.length,
                items: boundedItems,
                createdAt: serverTimestamp(),
                updatedAt: serverTimestamp(),
            });
            pendingNewCollectionDocs.push(docId);
        }
        pendingChecksums.push([key, checksum]);
        writeCount += 1;
    }

    const pendingNewTenantDocs = [];
    const pendingDeletedTenantDocs = [];

    if (teamsOrUsersChanged) {
        const teamsList = Array.isArray(snapshot.collections.teams) ? snapshot.collections.teams : [];
        const usersList = Array.isArray(snapshot.collections.users) ? snapshot.collections.users : [];
        const plansList = Array.isArray(snapshot.collections.plans) ? snapshot.collections.plans : [];
        const activeDocIds = new Set();

        for (const team of teamsList) {
            if (!team || !team.id) continue;
            const tenantDocId = `${uid}__${team.id}`;
            activeDocIds.add(tenantDocId);
            const tenantRef = doc(db, 'tenants', tenantDocId);

            if (knownTenantDocIds.has(tenantDocId)) {
                const updateFields = buildTenantPayload(uid, team, usersList, plansList, false);
                batch.update(tenantRef, updateFields);
            } else {
                const createPayload = buildTenantPayload(uid, team, usersList, plansList, true);
                batch.set(tenantRef, createPayload);
                pendingNewTenantDocs.push(tenantDocId);
            }
            writeCount += 1;
        }

        for (const oldDocId of [...knownTenantDocIds]) {
            if (!activeDocIds.has(oldDocId)) {
                batch.delete(doc(db, 'tenants', oldDocId));
                pendingDeletedTenantDocs.push(oldDocId);
                writeCount += 1;
            }
        }
    }

    const metaRef = doc(db, 'erpMeta', uid);
    const safeSiteSettings = limitMapKeys(snapshot.siteSettings || {}, 60);
    const nextIdNum = Math.max(1, Math.min(1000000000, Number(snapshot.nextId || 1000) || 1000));
    const revNum = Math.max(1, Math.min(1000000000, Number(snapshot.revision || 1) || 1));
    const tenantCountNum = Math.max(0, Math.min(10000, Number(snapshot.tenantCount || 0) || 0));

    if (writeCount > 0 || !metaExistsInCloud || forcePush) {
        if (metaExistsInCloud) {
            batch.update(metaRef, {
                nextId: nextIdNum,
                revision: revNum,
                tenantCount: tenantCountNum,
                siteSettings: safeSiteSettings,
                updatedAt: serverTimestamp(),
            });
        } else {
            batch.set(metaRef, {
                ownerUid: uid,
                nextId: nextIdNum,
                revision: revNum,
                tenantCount: tenantCountNum,
                siteSettings: safeSiteSettings,
                createdAt: serverTimestamp(),
                updatedAt: serverTimestamp(),
            });
        }
        writeCount += 1;
    }

    if (writeCount > 0) {
        try {
            await batch.commit();
        } catch (error) {
            // Reset discovery cache so a retry refreshes true cloud state
            hasDiscoveredExistingDocs = false;
            metaExistsInCloud = false;
            handleFirestoreError(error, OperationType.WRITE, `erpMeta/${uid}`);
        }
    }

    metaExistsInCloud = true;
    for (const docId of pendingNewCollectionDocs) knownCollectionDocs.add(docId);
    for (const [key, checksum] of pendingChecksums) pushedChecksums.set(key, checksum);
    for (const docId of pendingNewTenantDocs) knownTenantDocIds.add(docId);
    for (const docId of pendingDeletedTenantDocs) knownTenantDocIds.delete(docId);

    lastSyncedRevision = revNum;
    syncedTenantCount.value = tenantCountNum;
    lastSyncedAt.value = new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
    return true;
}

export async function syncNow({ forcePush = false, serverMeta = null } = {}) {
    if (serverMeta) latestServerMeta = serverMeta;
    const user = cloudUser.value;
    if (!authReady.value || !user || !user.emailVerified) {
        syncStatus.value = 'disconnected';
        return false;
    }
    if (syncInFlight) return false;

    syncInFlight = true;
    syncStatus.value = 'syncing';
    syncError.value = '';

    try {
        const uid = user.uid;
        const meta = latestServerMeta || {};
        const cloudMeta = await loadCloudMeta(uid);

        const shouldHydrate =
            !forcePush &&
            cloudMeta &&
            (Boolean(meta.isFreshBoot) ||
                (!meta.hydratedFromCloud && Number(cloudMeta.revision || 0) > Number(meta.revision || 0)));

        if (shouldHydrate) {
            const hydrated = await pullFromCloudAndHydrate(uid, cloudMeta);
            syncStatus.value = 'synced';
            if (hydrated) {
                router.reload({ preserveScroll: true });
            }
            return true;
        }

        const pushed = await pushServerToCloud(uid, forcePush || !cloudMeta);
        syncStatus.value = pushed ? 'synced' : 'disconnected';
        return pushed;
    } catch (err) {
        syncStatus.value = 'error';
        syncError.value = err instanceof Error ? err.message : 'Cloud sync failed.';
        return false;
    } finally {
        syncInFlight = false;
    }
}

export function scheduleCloudSync(serverMeta, { immediate = false, forcePush = false } = {}) {
    if (serverMeta) latestServerMeta = serverMeta;
    if (!authReady.value || !cloudUser.value) return;

    if (serverMeta?.isFreshBoot && !forcePush) {
        if (pushTimer) {
            clearTimeout(pushTimer);
            pushTimer = null;
        }
        syncNow({ forcePush: false, serverMeta });
        return;
    }

    const rev = Number(serverMeta?.revision ?? 0);
    if (!forcePush && lastSyncedRevision >= 0 && rev <= lastSyncedRevision) {
        return;
    }

    if (pushTimer) clearTimeout(pushTimer);
    if (immediate) {
        syncNow({ forcePush, serverMeta });
    } else {
        pushTimer = setTimeout(() => {
            pushTimer = null;
            syncNow({ forcePush, serverMeta: latestServerMeta });
        }, 1000);
    }
}

export async function connectCloud() {
    syncError.value = '';
    try {
        const cred = await signInWithGoogle();
        cloudUser.value = cred?.user || auth.currentUser;
        if (cloudUser.value) {
            await syncNow({ forcePush: false, serverMeta: latestServerMeta });
        }
        return true;
    } catch (err) {
        const msg = err instanceof Error ? err.message : String(err);
        if (!msg.includes('popup-closed-by-user')) {
            syncError.value = 'Could not connect Google Cloud Sync. Please allow the sign-in popup and try again.';
        }
        return false;
    }
}

export async function disconnectCloud() {
    if (pushTimer) {
        clearTimeout(pushTimer);
        pushTimer = null;
    }
    await signOutGoogle();
    cloudUser.value = null;
    syncStatus.value = 'disconnected';
    lastSyncedRevision = -1;
    metaExistsInCloud = false;
    hasDiscoveredExistingDocs = false;
    knownCollectionDocs.clear();
    knownTenantDocIds.clear();
    pushedChecksums.clear();
}

export function initCloudSync(initialServerMeta = null) {
    if (initialServerMeta) latestServerMeta = initialServerMeta;
    if (authInitialized || typeof window === 'undefined') return;
    authInitialized = true;

    onAuthStateChanged(auth, (user) => {
        cloudUser.value = user || null;
        authReady.value = true;
        if (user && user.emailVerified) {
            syncNow({ forcePush: false, serverMeta: latestServerMeta });
        } else {
            syncStatus.value = 'disconnected';
        }
    });
}

export function useCloudSync() {
    return {
        cloudUser,
        authReady,
        syncStatus,
        lastSyncedAt,
        syncedTenantCount,
        syncError,
        connectCloud,
        disconnectCloud,
        syncNow,
        scheduleCloudSync,
        initCloudSync,
    };
}
