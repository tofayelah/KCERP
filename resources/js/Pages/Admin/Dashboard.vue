<script setup>
import { ref, computed, watch, onMounted, onUnmounted } from 'vue';
import { Head, Link, router, useForm } from '@inertiajs/vue3';
import AppLayout from '@/Layouts/AppLayout.vue';
import Modal from '@/Components/Modal.vue';
import ConfirmationModal from '@/Components/ConfirmationModal.vue';
import { useTranslation } from '@/Utils/translations';
import { useCloudSync } from '@/Utils/cloudSync';

const { t, currentLang } = useTranslation();
const {
    cloudUser,
    authReady: cloudAuthReady,
    syncStatus: cloudSyncStatus,
    syncError: cloudSyncError,
    connectCloud,
    scheduleCloudSync,
} = useCloudSync();

const props = defineProps({
    metrics: Object,
    tenants: Object,
    plans: Array,
    available_modules: {
        type: Array,
        default: () => [],
    },
    filters: Object,
});

const search = ref(props.filters.search || '');
const status = ref(props.filters.status || '');
const planFilter = ref(props.filters.plan_id ? String(props.filters.plan_id) : '');

watch(() => props.filters, (newVal) => {
    if (newVal) {
        search.value = newVal.search || '';
        status.value = newVal.status || '';
        planFilter.value = newVal.plan_id ? String(newVal.plan_id) : '';
    }
}, { deep: true });

function applyFilter() {
    const params = {};
    if (search.value) params.search = search.value;
    if (status.value) params.status = status.value;
    if (planFilter.value) params.plan_id = planFilter.value;
    router.get(route('admin.dashboard'), params, { preserveState: true, replace: true });
}

function resetFilter() {
    search.value = '';
    status.value = '';
    planFilter.value = '';
    router.get(route('admin.dashboard'), {}, { preserveState: false, replace: true });
}

// -------------------------------------------------------------
// Action 1: Toggle Status (Suspend / Reactivate)
// -------------------------------------------------------------
const togglingTenant = ref(null);
const isTogglingStatus = ref(false);

function toggleStatus(tenant) {
    togglingTenant.value = tenant;
}

function executeToggleStatus() {
    if (!togglingTenant.value) return;
    isTogglingStatus.value = true;
    router.post(route('admin.tenants.toggle-status', togglingTenant.value.id), {}, {
        preserveScroll: true,
        only: ['tenants', 'flash', 'metrics', 'cloud_sync'],
        onSuccess: (page) => {
            scheduleCloudSync(page?.props?.cloud_sync, { immediate: true, forcePush: true });
        },
        onFinish: () => {
            isTogglingStatus.value = false;
            togglingTenant.value = null;
            if (isManageModalOpen.value) {
                isManageModalOpen.value = false;
            }
        },
    });
}

// -------------------------------------------------------------
// Action 2: Switch Workspace (Impersonation)
// -------------------------------------------------------------
const switchingTenant = ref(null);
const isSwitching = ref(false);

function switchToTenant(tenant) {
    switchingTenant.value = tenant;
}

function executeSwitchTenant() {
    if (!switchingTenant.value) return;
    isSwitching.value = true;
    router.post(route('admin.tenants.switch', switchingTenant.value.id), {}, {
        preserveState: false,
        onFinish: () => {
            isSwitching.value = false;
            switchingTenant.value = null;
        },
    });
}

// -------------------------------------------------------------
// Modal 1: Provision / Create New Tenant
// -------------------------------------------------------------
const isCreateModalOpen = ref(false);
const activePlans = computed(() => {
    const list = props.plans || [];
    const active = list.filter((p) => p.is_active !== false);
    return active.length > 0 ? active : list;
});

const createForm = useForm({
    name: '',
    legal_name: '',
    owner_name: '',
    owner_email: '',
    owner_password: '',
    plan_id: activePlans.value.length > 0 ? activePlans.value[0].id : '',
    billing_cycle: 'monthly',
    validity_days: 30,
    currency_code: 'BDT',
    currency_symbol: '৳',
    phone: '',
    city: 'Dhaka',
    country: 'Bangladesh',
});

const selectedCreatePlan = computed(() =>
    (props.plans || []).find((p) => Number(p.id) === Number(createForm.plan_id)) || null
);

watch(() => createForm.billing_cycle, (cycle) => {
    if (cycle === 'yearly' && Number(createForm.validity_days) === 30) {
        createForm.validity_days = 365;
    } else if (cycle === 'monthly' && Number(createForm.validity_days) === 365) {
        createForm.validity_days = 30;
    }
});

function openCreateModal() {
    createForm.reset();
    createForm.clearErrors();
    createForm.plan_id = activePlans.value.length > 0 ? activePlans.value[0].id : '';
    createForm.billing_cycle = 'monthly';
    createForm.validity_days = 30;
    createForm.currency_code = 'BDT';
    createForm.currency_symbol = '৳';
    isCreateModalOpen.value = true;
}

function submitCreateTenant() {
    createForm.post(route('admin.tenants.store'), {
        preserveScroll: true,
        onSuccess: (page) => {
            const hasErrors = page?.props?.errors && Object.keys(page.props.errors).length > 0;
            if (!hasErrors) {
                isCreateModalOpen.value = false;
                createForm.reset();
                scheduleCloudSync(page?.props?.cloud_sync, { immediate: true, forcePush: true });
            }
        },
    });
}

// -------------------------------------------------------------
// Modal 2: Manage & Control Tenant (Deep Inspection Drawer)
// -------------------------------------------------------------
const isManageModalOpen = ref(false);
const managingTenant = ref(null);
const activeTab = ref('profile'); // 'profile' | 'subscription' | 'danger'

const profileForm = useForm({
    name: '',
    legal_name: '',
    email: '',
    phone: '',
    tax_id: '',
    currency_code: 'BDT',
    currency_symbol: '৳',
    address_line1: '',
    city: '',
    state: '',
    country: '',
});

const subForm = useForm({
    plan_id: '',
    status: 'active',
    billing_cycle: 'monthly',
    extension_days: 0,
    custom_ends_at: '',
});

function tenantContactPhone(tenant) {
    return tenant.owner?.phone || tenant.phone || tenant.company_phone || '';
}

function whatsappUrl(phone) {
    const digits = String(phone || '').replace(/\D+/g, '');
    if (!digits) return '#';
    const normalized = digits.startsWith('01') && digits.length === 11 ? `88${digits}` : digits;
    return `https://wa.me/${normalized}`;
}

function openManageModal(tenant, defaultTab = 'profile') {
    managingTenant.value = tenant;
    activeTab.value = defaultTab;

    // Fill profile form
    profileForm.name = tenant.name || '';
    profileForm.legal_name = tenant.legal_name || '';
    profileForm.email = tenant.email || tenant.company_email || tenant.owner?.email || '';
    profileForm.phone = tenant.phone || tenant.company_phone || tenant.owner?.phone || '';
    profileForm.tax_id = tenant.tax_id || '';
    profileForm.currency_code = tenant.currency_code || 'BDT';
    profileForm.currency_symbol = tenant.currency_symbol || '৳';
    profileForm.address_line1 = tenant.address_line1 || tenant.company_address || '';
    profileForm.city = tenant.city || '';
    profileForm.state = tenant.state || '';
    profileForm.country = tenant.country || '';
    profileForm.clearErrors();

    // Fill subscription form
    subForm.plan_id = tenant.subscription_info?.plan_id || (props.plans && props.plans.length > 0 ? props.plans[0].id : '');
    subForm.status = tenant.subscription_info?.status || 'active';
    subForm.billing_cycle = tenant.subscription_info?.billing_cycle || 'monthly';
    subForm.extension_days = 0;
    subForm.custom_ends_at = tenant.subscription_info?.ends_at || '';
    subForm.clearErrors();

    isManageModalOpen.value = true;
}

function submitUpdateProfile() {
    if (!managingTenant.value) return;
    profileForm.put(route('admin.tenants.update', managingTenant.value.id), {
        preserveScroll: true,
        only: ['tenants', 'flash', 'cloud_sync'],
        onSuccess: (page) => {
            isManageModalOpen.value = false;
            scheduleCloudSync(page?.props?.cloud_sync, { immediate: true, forcePush: true });
        },
    });
}

function submitUpdateSubscription() {
    if (!managingTenant.value) return;
    subForm.put(route('admin.tenants.subscription.update', managingTenant.value.id), {
        preserveScroll: true,
        only: ['tenants', 'flash', 'cloud_sync'],
        onSuccess: (page) => {
            isManageModalOpen.value = false;
            scheduleCloudSync(page?.props?.cloud_sync, { immediate: true, forcePush: true });
        },
    });
}

const deletingTenant = ref(null);
const isDeletingTenant = ref(false);

function confirmDeleteTenant(tenant) {
    deletingTenant.value = tenant;
}

function executeDeleteTenant() {
    if (!deletingTenant.value) return;
    isDeletingTenant.value = true;
    router.delete(route('admin.tenants.destroy', deletingTenant.value.id), {
        preserveScroll: true,
        onSuccess: (page) => {
            isManageModalOpen.value = false;
            scheduleCloudSync(page?.props?.cloud_sync, { immediate: true, forcePush: true });
        },
        onFinish: () => {
            isDeletingTenant.value = false;
            deletingTenant.value = null;
        },
    });
}

// -------------------------------------------------------------
// Action 3: Inline Approve / Reject Plan & Cycle Payment Request
// -------------------------------------------------------------
const approvingRequest = ref(null);
const approvingTenantName = ref('');
const isApprovingRequest = ref(false);

function confirmApprovePlanRequest(tenant, request) {
    if (!request) return;
    approvingTenantName.value = tenant?.name || 'Tenant Workspace';
    approvingRequest.value = request;
}

function executeApprovePlanRequest() {
    if (!approvingRequest.value) return;
    isApprovingRequest.value = true;
    router.post(
        route('admin.payments.approve', approvingRequest.value.payment_id || approvingRequest.value.id),
        { redirect_to: '/admin' },
        {
            preserveScroll: true,
            only: ['tenants', 'metrics', 'flash', 'cloud_sync'],
            onSuccess: (page) => {
                isManageModalOpen.value = false;
                scheduleCloudSync(page?.props?.cloud_sync, { immediate: true, forcePush: true });
            },
            onFinish: () => {
                isApprovingRequest.value = false;
                approvingRequest.value = null;
                approvingTenantName.value = '';
            },
        }
    );
}

const isRejectRequestModalOpen = ref(false);
const rejectingRequest = ref(null);
const rejectingTenantName = ref('');
const rejectRequestForm = useForm({
    rejection_reason: '',
    redirect_to: '/admin',
});

function openRejectPlanRequest(tenant, request) {
    if (!request) return;
    rejectingTenantName.value = tenant?.name || 'Tenant Workspace';
    rejectingRequest.value = request;
    rejectRequestForm.rejection_reason = '';
    rejectRequestForm.redirect_to = '/admin';
    rejectRequestForm.clearErrors();
    isRejectRequestModalOpen.value = true;
}

function submitRejectPlanRequest() {
    if (!rejectingRequest.value) return;
    rejectRequestForm.post(
        route('admin.payments.reject', rejectingRequest.value.payment_id || rejectingRequest.value.id),
        {
            preserveScroll: true,
            only: ['tenants', 'metrics', 'flash', 'cloud_sync'],
            onSuccess: (page) => {
                isRejectRequestModalOpen.value = false;
                isManageModalOpen.value = false;
                rejectingRequest.value = null;
                rejectingTenantName.value = '';
                scheduleCloudSync(page?.props?.cloud_sync, { immediate: true, forcePush: true });
            },
        }
    );
}

function showPendingRequestsOnly() {
    status.value = 'pending_request';
    applyFilter();
}

function formatCycleLabel(cycle) {
    return cycle === 'yearly' ? 'Yearly' : 'Monthly';
}

// Keep managingTenant synced when tenants reload
watch(
    () => props.tenants?.data,
    (list) => {
        if (!managingTenant.value || !Array.isArray(list)) return;
        const fresh = list.find((t) => t.id === managingTenant.value.id);
        if (fresh) managingTenant.value = fresh;
    }
);

// Auto-refresh Tenant Workspaces when returning to tab or periodically so incoming Plan & Cycle payment requests appear automatically
let refreshTimer = null;
let isAutoRefreshing = false;

function hasAnyModalOpen() {
    return Boolean(
        isCreateModalOpen.value ||
        isManageModalOpen.value ||
        togglingTenant.value ||
        switchingTenant.value ||
        deletingTenant.value ||
        approvingRequest.value ||
        isRejectRequestModalOpen.value
    );
}

function refreshTenantWorkspaces() {
    if (typeof document !== 'undefined' && document.hidden) return;
    if (isAutoRefreshing || hasAnyModalOpen()) return;
    isAutoRefreshing = true;
    router.reload({
        only: ['tenants', 'metrics', 'cloud_sync'],
        preserveScroll: true,
        preserveState: true,
        onFinish: () => {
            isAutoRefreshing = false;
        },
    });
}

function handleVisibilityChange() {
    if (typeof document !== 'undefined' && !document.hidden) {
        refreshTenantWorkspaces();
    }
}

onMounted(() => {
    window.addEventListener('focus', refreshTenantWorkspaces);
    document.addEventListener('visibilitychange', handleVisibilityChange);
    refreshTimer = window.setInterval(refreshTenantWorkspaces, 15000);
});

onUnmounted(() => {
    window.removeEventListener('focus', refreshTenantWorkspaces);
    document.removeEventListener('visibilitychange', handleVisibilityChange);
    if (refreshTimer) {
        clearInterval(refreshTimer);
        refreshTimer = null;
    }
});
</script>

<template>
    <AppLayout>
        <Head :title="t('Platform Super-Admin Control Plane')" />

        <template #header>
            <div class="flex flex-col sm:flex-row sm:items-center justify-between gap-3 w-full">
                <div>
                    <div class="flex items-center gap-2">
                        <h1 class="text-lg sm:text-xl font-extrabold text-slate-900 tracking-tight">{{ t('Platform Control Panel') }}</h1>
                        <span class="inline-flex items-center px-2 py-0.5 rounded-full text-[10px] font-bold bg-amber-50 text-amber-800 border border-amber-200 shrink-0">
                            {{ t('Super Admin') }}
                        </span>
                    </div>
                </div>

                <div class="flex items-center gap-2 w-full sm:w-auto">
                    <div v-if="$page.props.auth?.user?.current_team_id" class="w-full sm:w-auto">
                        <Link
                            :href="route('admin.exit-tenant')"
                            method="post"
                            as="button"
                            class="w-full sm:w-auto px-3.5 py-2 text-xs font-semibold text-amber-800 bg-amber-50 hover:bg-amber-100 border border-amber-200 rounded-xl transition shadow-xs inline-flex items-center justify-center gap-1.5 cursor-pointer"
                        >
                            <span>{{ t('Exit Impersonation') }}</span>
                            <span class="text-amber-600">&rarr;</span>
                        </Link>
                    </div>
                </div>
            </div>
        </template>

        <div class="space-y-6">
            <!-- Cloud Persistence Connection Prompt (shown until signed in with Google Cloud Save) -->
            <div
                v-if="cloudAuthReady && !cloudUser"
                class="bg-amber-50/90 border border-amber-200 rounded-2xl p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3"
            >
                <div class="space-y-0.5">
                    <p class="text-xs font-extrabold text-amber-900">
                        Connect Cloud Database to Permanently Save New Tenants
                    </p>
                    <p class="text-[11px] text-amber-800/90">
                        Sign in once with Google to save all newly created tenants (like Sonari) and workspace records in Firebase Firestore across server restarts.
                    </p>
                    <p v-if="cloudSyncError" class="text-[11px] font-semibold text-rose-700 pt-1">
                        {{ cloudSyncError }}
                    </p>
                </div>
                <button
                    type="button"
                    @click="connectCloud"
                    :disabled="cloudSyncStatus === 'syncing'"
                    class="px-4 py-2 text-xs font-bold text-white bg-indigo-600 hover:bg-indigo-700 rounded-xl shadow-xs transition cursor-pointer shrink-0 disabled:opacity-50"
                >
                    {{ cloudSyncStatus === 'syncing' ? 'Connecting...' : 'Connect Cloud Save (Google)' }}
                </button>
            </div>

            <!-- Pending Plan & Cycle Change Payment Requests Banner -->
            <div
                v-if="Number(metrics?.pending_payments || 0) > 0"
                class="bg-amber-50/90 border border-amber-200 rounded-2xl p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3"
            >
                <div class="flex items-start gap-3">
                    <div class="w-9 h-9 rounded-xl bg-amber-100 border border-amber-200 text-amber-700 flex items-center justify-center shrink-0">
                        <svg class="w-5 h-5" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                            <path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M12 8v4l3 3m6-3a9 9 0 11-18 0 9 9 0 0118 0z" />
                        </svg>
                    </div>
                    <div class="space-y-0.5">
                        <p class="text-xs font-extrabold text-amber-950">
                            {{ metrics.pending_payments }} Pending Plan &amp; Cycle Change Payment {{ metrics.pending_payments === 1 ? 'Request' : 'Requests' }}
                        </p>
                        <p class="text-[11px] text-amber-800/90">
                            Tenants with pending subscription payments are highlighted at the top of Tenant Workspaces. Approve directly on the card or in Payment Verification Hub.
                        </p>
                    </div>
                </div>
                <div class="flex items-center gap-2 shrink-0">
                    <button
                        type="button"
                        @click="showPendingRequestsOnly"
                        class="px-3 py-2 text-xs font-bold text-amber-900 bg-white hover:bg-amber-100 border border-amber-300 rounded-xl transition cursor-pointer"
                    >
                        Show Pending Only
                    </button>
                    <Link
                        :href="route('admin.payments.index')"
                        class="px-3.5 py-2 text-xs font-bold text-white bg-amber-600 hover:bg-amber-700 rounded-xl shadow-xs transition"
                    >
                        Payment Hub &rarr;
                    </Link>
                </div>
            </div>

            <!-- Platform System Metrics -->
            <div class="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-3.5">
                <div class="bg-white p-4 rounded-2xl border border-slate-200/80 shadow-xs">
                    <p class="text-[10px] font-bold text-slate-400 uppercase tracking-wider">{{ t('Total Tenants') }}</p>
                    <p class="text-2xl font-black text-slate-900 font-mono mt-1">{{ metrics.total_tenants }}</p>
                </div>

                <div class="bg-white p-4 rounded-2xl border border-slate-200/80 shadow-xs">
                    <p class="text-[10px] font-bold text-slate-400 uppercase tracking-wider">{{ t('Active Tenants') }}</p>
                    <p class="text-2xl font-black text-emerald-600 font-mono mt-1">{{ metrics.active_tenants }}</p>
                </div>

                <div class="bg-white p-4 rounded-2xl border border-slate-200/80 shadow-xs">
                    <p class="text-[10px] font-bold text-slate-400 uppercase tracking-wider">{{ t('Suspended') }}</p>
                    <p class="text-2xl font-black text-rose-600 font-mono mt-1">{{ metrics.suspended_tenants }}</p>
                </div>

                <div class="bg-white p-4 rounded-2xl border border-slate-200/80 shadow-xs">
                    <p class="text-[10px] font-bold text-slate-400 uppercase tracking-wider">{{ t('Platform Users') }}</p>
                    <p class="text-2xl font-black text-blue-600 font-mono mt-1">{{ metrics.total_users }}</p>
                </div>

                <div class="bg-white p-4 rounded-2xl border border-slate-200/80 shadow-xs">
                    <p class="text-[10px] font-bold text-slate-400 uppercase tracking-wider">{{ t('Total Products') }}</p>
                    <p class="text-2xl font-black text-indigo-600 font-mono mt-1">{{ metrics.total_products }}</p>
                </div>

                <div class="bg-white p-4 rounded-2xl border border-slate-200/80 shadow-xs">
                    <p class="text-[10px] font-bold text-slate-400 uppercase tracking-wider">{{ t('Total Orders') }}</p>
                    <p class="text-2xl font-black text-purple-600 font-mono mt-1">{{ metrics.total_orders }}</p>
                </div>
            </div>

            <!-- Filters Bar -->
            <div class="bg-white p-3 sm:p-3.5 rounded-2xl border border-slate-200/80 shadow-xs flex flex-col lg:flex-row items-stretch lg:items-center gap-2.5">
                <div class="relative flex-1 w-full">
                    <input
                        v-model="search"
                        @keyup.enter="applyFilter"
                        type="text"
                        :placeholder="t('Search tenants by name, domain, owner...')"
                        class="w-full pl-9 pr-4 py-2 text-xs bg-slate-50/70 border border-slate-200 rounded-xl focus:bg-white focus:outline-none focus:ring-1 focus:ring-indigo-500 focus:border-indigo-500 transition placeholder:text-slate-400 placeholder:text-xs"
                    />
                    <svg class="w-4 h-4 text-slate-400 absolute left-3 top-2.5" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                        <path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M21 21l-6-6m2-5a7 7 0 11-14 0 7 7 0 0114 0z" />
                    </svg>
                </div>

                <div class="grid grid-cols-2 sm:flex sm:flex-wrap items-center gap-2 w-full lg:w-auto">
                    <select
                        v-model="status"
                        @change="applyFilter"
                        class="w-full sm:w-auto py-2 pl-3 pr-8 text-xs bg-slate-50/70 border border-slate-200 rounded-xl focus:bg-white focus:outline-none focus:ring-1 focus:ring-indigo-500 focus:border-indigo-500"
                    >
                        <option value="">{{ t('All Statuses') }}</option>
                        <option value="pending_request">Pending Plan Requests</option>
                        <option value="active">{{ t('Active Only') }}</option>
                        <option value="suspended">{{ t('Suspended Only') }}</option>
                    </select>

                    <select
                        v-model="planFilter"
                        @change="applyFilter"
                        class="w-full sm:w-auto py-2 pl-3 pr-8 text-xs bg-slate-50/70 border border-slate-200 rounded-xl focus:bg-white focus:outline-none focus:ring-1 focus:ring-indigo-500 focus:border-indigo-500"
                    >
                        <option value="">{{ t('All Plans') }}</option>
                        <option v-for="p in plans" :key="p.id" :value="String(p.id)">{{ p.name }}</option>
                    </select>

                    <button
                        @click="resetFilter"
                        class="w-full sm:w-auto px-3 py-2 text-xs font-semibold text-slate-600 hover:text-slate-900 bg-slate-100 hover:bg-slate-200 rounded-xl transition cursor-pointer text-center"
                    >
                        {{ t('Clear') }}
                    </button>

                    <button
                        type="button"
                        @click="openCreateModal"
                        class="col-span-2 sm:col-span-1 w-full sm:w-auto inline-flex items-center justify-center gap-1.5 px-3.5 py-2 text-xs font-bold text-white bg-indigo-600 hover:bg-indigo-700 rounded-xl shadow-sm shadow-indigo-600/30 transition cursor-pointer shrink-0"
                    >
                        <svg class="w-4 h-4 shrink-0" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                            <path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M12 6v6m0 0v6m0-6h6m-6 0H6" />
                        </svg>
                        <span>{{ t('New Tenant') }}</span>
                    </button>
                </div>
            </div>

            <!-- Tenants Grid -->
            <div class="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-5">
                <div
                    v-for="tenant in tenants.data"
                    :key="tenant.id"
                    :class="[
                        'bg-white p-5 rounded-3xl border shadow-xs flex flex-col justify-between space-y-4 hover:shadow-md transition',
                        tenant.pending_plan_request ? 'border-amber-300 ring-2 ring-amber-100/80' : 'border-slate-200/80'
                    ]"
                >
                    <div class="space-y-3">
                        <!-- Top Header with Status & Plan Badge -->
                        <div class="flex items-start justify-between gap-2">
                            <div>
                                <div class="flex items-center gap-2">
                                    <h2 class="text-base font-extrabold text-slate-900 tracking-tight">{{ tenant.name }}</h2>
                                </div>
                                <p class="text-xs text-slate-400 mt-0.5 truncate">{{ tenant.legal_name || t('Individual SaaS Account') }}</p>
                            </div>
                            <span
                                :class="tenant.status === 'suspended' ? 'bg-rose-50 text-rose-700 border-rose-200' : 'bg-emerald-50 text-emerald-700 border-emerald-200'"
                                class="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full text-[10px] font-bold border uppercase shrink-0"
                            >
                                <span class="w-1.5 h-1.5 rounded-full" :class="tenant.status === 'suspended' ? 'bg-rose-500' : 'bg-emerald-500 animate-pulse'"></span>
                                {{ t(tenant.status.charAt(0).toUpperCase() + tenant.status.slice(1)) || tenant.status }}
                            </span>
                        </div>

                        <!-- Subscription & Expiry Pill -->
                        <div class="p-2.5 rounded-xl bg-slate-50 border border-slate-100 flex items-center justify-between text-xs">
                            <div class="flex items-center gap-1.5">
                                <span class="px-2 py-0.5 rounded-md text-[10px] font-extrabold bg-indigo-50 text-indigo-700 border border-indigo-200 uppercase">
                                    {{ tenant.subscription_info?.plan_name }}
                                </span>
                                <span class="text-[11px] text-slate-400 uppercase font-semibold">
                                    {{ t(tenant.subscription_info?.billing_cycle?.charAt(0).toUpperCase() + tenant.subscription_info?.billing_cycle?.slice(1)) || tenant.subscription_info?.billing_cycle }}
                                </span>
                            </div>
                            <div class="text-right">
                                <span class="text-[11px] font-mono font-bold" :class="tenant.subscription_info?.days_remaining <= 5 ? 'text-rose-600 font-extrabold' : 'text-slate-700'">
                                    {{ tenant.subscription_info?.days_remaining }}d {{ t('left') }}
                                </span>
                            </div>
                        </div>

                        <!-- Pending Plan & Cycle Change Payment Request -->
                        <div
                            v-if="tenant.pending_plan_request"
                            class="p-3 rounded-2xl bg-amber-50/90 border border-amber-200 space-y-2.5 text-xs"
                        >
                            <div class="flex items-center justify-between gap-2">
                                <span class="inline-flex items-center gap-1.5 text-[10px] font-extrabold uppercase tracking-wider text-amber-800">
                                    <span class="w-2 h-2 rounded-full bg-amber-500 animate-pulse"></span>
                                    Plan &amp; Cycle Request
                                </span>
                                <span class="font-mono font-extrabold text-amber-950 text-[11px]">
                                    ৳{{ Math.round(tenant.pending_plan_request.amount_bdt || 0).toLocaleString() }}
                                </span>
                            </div>

                            <div class="flex flex-wrap items-center gap-1.5 text-[11px] font-bold text-slate-800">
                                <span class="text-slate-500">
                                    {{ tenant.subscription_info?.plan_name }} ({{ formatCycleLabel(tenant.subscription_info?.billing_cycle) }})
                                </span>
                                <span class="text-amber-600">&rarr;</span>
                                <span class="px-1.5 py-0.5 rounded bg-white text-indigo-700 border border-indigo-200 font-extrabold">
                                    {{ tenant.pending_plan_request.plan_name }} ({{ formatCycleLabel(tenant.pending_plan_request.billing_cycle) }})
                                </span>
                            </div>

                            <div class="flex flex-wrap items-center justify-between gap-x-2 gap-y-1 text-[10px] text-amber-900/90 font-mono">
                                <span class="uppercase font-bold">{{ tenant.pending_plan_request.payment_method }}</span>
                                <span class="truncate max-w-[155px]" :title="tenant.pending_plan_request.trx_id">
                                    TrxID: <strong>{{ tenant.pending_plan_request.trx_id || '—' }}</strong>
                                </span>
                                <span v-if="tenant.pending_plan_request.sender_number">
                                    {{ tenant.pending_plan_request.sender_number }}
                                </span>
                            </div>

                            <div class="flex items-center gap-1.5 pt-0.5">
                                <button
                                    type="button"
                                    @click="confirmApprovePlanRequest(tenant, tenant.pending_plan_request)"
                                    class="flex-1 py-1.5 px-2.5 text-[11px] font-extrabold text-white bg-emerald-600 hover:bg-emerald-700 rounded-xl shadow-xs transition cursor-pointer text-center"
                                >
                                    Approve &amp; Update Plan
                                </button>
                                <button
                                    type="button"
                                    @click="openRejectPlanRequest(tenant, tenant.pending_plan_request)"
                                    class="py-1.5 px-2.5 text-[11px] font-bold text-rose-700 bg-white hover:bg-rose-50 border border-rose-200 rounded-xl transition cursor-pointer"
                                >
                                    Reject
                                </button>
                            </div>

                            <p v-if="(tenant.pending_payments_count || 0) > 1" class="text-[10px] font-semibold text-amber-800">
                                +{{ tenant.pending_payments_count - 1 }} more pending payment submission(s)
                            </p>
                        </div>

                        <!-- Owner Details -->
                        <div class="text-xs text-slate-500 space-y-1.5 pt-1 border-t border-slate-100">
                            <div class="flex items-center justify-between">
                                <span class="font-medium text-slate-500">{{ t('Owner:') }}</span>
                                <span class="font-bold text-slate-800">{{ tenant.owner?.name }}</span>
                            </div>
                            <div class="flex items-center justify-between gap-2">
                                <span class="font-medium text-slate-500">{{ t('Email:') }}</span>
                                <a
                                    v-if="tenant.owner?.email"
                                    :href="`mailto:${tenant.owner.email}`"
                                    class="font-mono text-indigo-600 hover:text-indigo-800 hover:underline text-[11px] truncate"
                                >
                                    {{ tenant.owner.email }}
                                </a>
                            </div>
                            <div v-if="tenantContactPhone(tenant)" class="flex items-center justify-between gap-2">
                                <span class="font-medium text-slate-500">{{ t('Phone:') }}</span>
                                <div class="flex items-center gap-1.5">
                                    <a
                                        :href="`tel:${tenantContactPhone(tenant)}`"
                                        class="font-mono text-indigo-600 hover:text-indigo-800 hover:underline text-[11px]"
                                    >
                                        {{ tenantContactPhone(tenant) }}
                                    </a>
                                    <span
                                        v-if="tenant.owner?.phone_verified_at"
                                        class="px-1.5 py-0.5 rounded bg-emerald-50 text-emerald-700 border border-emerald-200 text-[9px] font-bold uppercase"
                                        title="OTP Verified"
                                    >
                                        {{ t('Verified') }}
                                    </span>
                                </div>
                            </div>

                            <!-- Quick Contact Actions -->
                            <div v-if="tenantContactPhone(tenant) || tenant.owner?.email" class="grid grid-cols-3 gap-1.5 pt-1">
                                <a
                                    v-if="tenantContactPhone(tenant)"
                                    :href="`tel:${tenantContactPhone(tenant)}`"
                                    class="inline-flex items-center justify-center gap-1 px-1.5 sm:px-2 py-1.5 rounded-lg bg-slate-100 hover:bg-slate-200 text-slate-700 text-[10px] font-bold transition truncate text-center"
                                >
                                    {{ t('Call') }}
                                </a>
                                <a
                                    v-if="tenantContactPhone(tenant)"
                                    :href="whatsappUrl(tenantContactPhone(tenant))"
                                    target="_blank"
                                    rel="noopener noreferrer"
                                    class="inline-flex items-center justify-center gap-1 px-1.5 sm:px-2 py-1.5 rounded-lg bg-emerald-50 hover:bg-emerald-100 text-emerald-700 border border-emerald-200 text-[10px] font-bold transition truncate text-center"
                                >
                                    WhatsApp
                                </a>
                                <a
                                    v-if="tenant.owner?.email"
                                    :href="`mailto:${tenant.owner.email}`"
                                    class="inline-flex items-center justify-center gap-1 px-1.5 sm:px-2 py-1.5 rounded-lg bg-indigo-50 hover:bg-indigo-100 text-indigo-700 border border-indigo-200 text-[10px] font-bold transition truncate text-center"
                                >
                                    {{ t('Email') }}
                                </a>
                            </div>
                        </div>

                        <!-- Live Resource Counts -->
                        <div class="grid grid-cols-4 gap-1.5 pt-2 text-center text-xs">
                            <div class="bg-slate-50/80 p-1.5 sm:p-2 rounded-xl border border-slate-100">
                                <span class="font-bold font-mono text-slate-900 block truncate">{{ tenant.users_count || 1 }}</span>
                                <span class="text-[9px] text-slate-400 uppercase font-bold">{{ t('Staff') }}</span>
                            </div>
                            <div class="bg-slate-50/80 p-1.5 sm:p-2 rounded-xl border border-slate-100">
                                <span class="font-bold font-mono text-slate-900 block truncate">{{ tenant.warehouses_count || 0 }}</span>
                                <span class="text-[9px] text-slate-400 uppercase font-bold">{{ t('Hubs') }}</span>
                            </div>
                            <div class="bg-slate-50/80 p-1.5 sm:p-2 rounded-xl border border-slate-100">
                                <span class="font-bold font-mono text-slate-900 block truncate">{{ tenant.products_count || 0 }}</span>
                                <span class="text-[9px] text-slate-400 uppercase font-bold">{{ t('SKUs') }}</span>
                            </div>
                            <div class="bg-slate-50/80 p-1.5 sm:p-2 rounded-xl border border-slate-100">
                                <span class="font-bold font-mono text-slate-900 block truncate">{{ tenant.sales_orders_count || 0 }}</span>
                                <span class="text-[9px] text-slate-400 uppercase font-bold">{{ t('Orders') }}</span>
                            </div>
                        </div>
                    </div>

                    <!-- Actions Toolbar -->
                    <div class="pt-3 border-t border-slate-100 flex flex-wrap sm:flex-nowrap items-center gap-2">
                        <button
                            type="button"
                            @click="switchToTenant(tenant)"
                            class="flex-1 min-w-[90px] py-2 px-3 text-xs font-bold text-white bg-indigo-600 hover:bg-indigo-700 rounded-xl shadow-xs transition text-center cursor-pointer"
                        >
                            {{ t('Switch Workspace') }}
                        </button>
                        <button
                            type="button"
                            @click="openManageModal(tenant, 'profile')"
                            class="flex-1 min-w-[80px] py-2 px-3 text-xs font-bold text-slate-700 bg-slate-100 hover:bg-slate-200 rounded-xl transition text-center cursor-pointer"
                        >
                            {{ t('Manage') }}
                        </button>
                        <button
                            type="button"
                            @click="toggleStatus(tenant)"
                            :class="tenant.status === 'suspended' ? 'text-emerald-700 bg-emerald-50 hover:bg-emerald-100 border-emerald-200' : 'text-rose-700 bg-rose-50 hover:bg-rose-100 border-rose-200'"
                            class="w-full sm:w-auto py-2 px-2.5 text-xs font-bold rounded-xl border transition cursor-pointer text-center shrink-0"
                        >
                            {{ tenant.status === 'suspended' ? t('Reactivate') : t('Suspend') }}
                        </button>
                    </div>
                </div>

                <div v-if="!tenants.data || tenants.data.length === 0" class="col-span-full bg-white p-8 sm:p-12 text-center rounded-2xl sm:rounded-3xl border border-slate-200 text-slate-400">
                    <p class="font-semibold text-xs text-slate-600">No client tenant workspaces found matching your query.</p>
                </div>
            </div>

            <!-- Pagination -->
            <div v-if="tenants.links && tenants.links.length > 3" class="bg-white p-3.5 sm:p-4 rounded-2xl border border-slate-200/80 flex flex-col sm:flex-row items-center justify-between gap-3 text-xs text-slate-500">
                <div class="text-center sm:text-left">Showing {{ tenants.from || 0 }} to {{ tenants.to || 0 }} of {{ tenants.total }} tenants</div>
                <div class="flex flex-wrap items-center justify-center gap-1">
                    <button
                        v-for="(link, idx) in tenants.links"
                        :key="idx"
                        @click="router.visit(link.url)"
                        :disabled="!link.url"
                        :class="[
                            'px-3 py-1.5 rounded-lg transition text-xs',
                            link.active ? 'bg-indigo-600 text-white font-bold' : 'hover:bg-slate-100 text-slate-700',
                            !link.url ? 'opacity-40 cursor-not-allowed' : 'cursor-pointer'
                        ]"
                        v-html="link.label"
                    />
                </div>
            </div>
        </div>

        <!-- ------------------------------------------------------------- -->
        <!-- MODAL 1: Provision / Create New Tenant                         -->
        <!-- ------------------------------------------------------------- -->
        <Modal :show="isCreateModalOpen" @close="isCreateModalOpen = false" max-width="lg">
            <div class="p-4 sm:p-6 md:p-8 space-y-4 max-h-[85vh] overflow-y-auto">
                <div class="flex items-center justify-between pb-3 border-b border-slate-100">
                    <div>
                        <div class="flex items-center gap-2">
                            <span class="px-2 py-0.5 rounded-full text-[10px] font-bold bg-indigo-50 text-indigo-700 border border-indigo-200">
                                Tenant Onboarding
                            </span>
                        </div>
                        <h3 class="text-base font-extrabold text-slate-900 mt-1">Provision New Tenant Workspace</h3>
                    </div>
                    <button @click="isCreateModalOpen = false" class="text-slate-400 hover:text-slate-600 p-1 text-lg leading-none cursor-pointer">&times;</button>
                </div>

                <form @submit.prevent="submitCreateTenant" class="space-y-4 text-xs">
                    <div
                        v-if="Object.keys(createForm.errors || {}).length > 0"
                        class="p-3 rounded-xl bg-rose-50 border border-rose-200 text-rose-700 text-xs font-semibold"
                    >
                        {{ Object.values(createForm.errors)[0] }}
                    </div>

                    <!-- Company Info -->
                    <div class="grid grid-cols-1 sm:grid-cols-2 gap-3">
                        <div>
                            <label class="block font-semibold text-slate-700 mb-1">Company / Team Name *</label>
                            <input
                                v-model="createForm.name"
                                type="text"
                                class="w-full text-xs px-3 py-2 bg-slate-50/70 border border-slate-200 rounded-xl focus:bg-white focus:border-indigo-500 focus:ring-1 focus:ring-indigo-500 placeholder:text-slate-400 placeholder:text-xs"
                                required
                            />
                            <p v-if="createForm.errors.name" class="text-rose-500 text-[11px] mt-1">{{ createForm.errors.name }}</p>
                        </div>

                        <div>
                            <label class="block font-semibold text-slate-700 mb-1">Legal Entity Name</label>
                            <input
                                v-model="createForm.legal_name"
                                type="text"
                                class="w-full text-xs px-3 py-2 bg-slate-50/70 border border-slate-200 rounded-xl focus:bg-white focus:border-indigo-500 focus:ring-1 focus:ring-indigo-500 placeholder:text-slate-400 placeholder:text-xs"
                            />
                        </div>
                    </div>

                    <!-- Owner Credentials -->
                    <div class="p-3.5 rounded-xl bg-slate-50 border border-slate-100 space-y-3">
                        <div class="font-bold text-slate-900 text-xs">Tenant Owner Account Credentials</div>

                        <div class="grid grid-cols-1 sm:grid-cols-2 gap-3">
                            <div>
                                <label class="block font-medium text-slate-600 mb-1">Owner Full Name *</label>
                                <input
                                    v-model="createForm.owner_name"
                                    type="text"
                                    class="w-full text-xs px-3 py-2 bg-white border border-slate-200 rounded-xl focus:border-indigo-500 focus:ring-1 focus:ring-indigo-500 placeholder:text-slate-400 placeholder:text-xs"
                                    required
                                />
                                <p v-if="createForm.errors.owner_name" class="text-rose-500 text-[11px] mt-1">{{ createForm.errors.owner_name }}</p>
                            </div>

                            <div>
                                <label class="block font-medium text-slate-600 mb-1">Owner Email *</label>
                                <input
                                    v-model="createForm.owner_email"
                                    type="email"
                                    class="w-full text-xs px-3 py-2 bg-white border border-slate-200 rounded-xl focus:border-indigo-500 focus:ring-1 focus:ring-indigo-500 placeholder:text-slate-400 placeholder:text-xs"
                                    required
                                />
                                <p v-if="createForm.errors.owner_email" class="text-rose-500 text-[11px] mt-1">{{ createForm.errors.owner_email }}</p>
                            </div>
                        </div>

                        <div>
                            <label class="block font-medium text-slate-600 mb-1">Initial Password * (min 8 chars)</label>
                            <input
                                v-model="createForm.owner_password"
                                type="password"
                                class="w-full text-xs px-3 py-2 bg-white border border-slate-200 rounded-xl focus:border-indigo-500 focus:ring-1 focus:ring-indigo-500 placeholder:text-slate-400 placeholder:text-xs"
                                required
                            />
                            <p v-if="createForm.errors.owner_password" class="text-rose-500 text-[11px] mt-1">{{ createForm.errors.owner_password }}</p>
                        </div>
                    </div>

                    <!-- Plan & Subscription Details -->
                    <div class="p-3.5 rounded-xl bg-indigo-50/50 border border-indigo-100 space-y-3">
                        <div class="flex items-center justify-between gap-2">
                            <div class="font-bold text-slate-900 text-xs">Subscription Plan & Validity</div>
                            <span v-if="selectedCreatePlan" class="text-[11px] font-mono font-extrabold text-indigo-700">
                                ৳{{ Number(createForm.billing_cycle === 'yearly' ? (selectedCreatePlan.annual_price_bdt ?? selectedCreatePlan.price_yearly ?? 0) : (selectedCreatePlan.price_bdt ?? selectedCreatePlan.price_monthly ?? 0)).toLocaleString() }} / {{ createForm.billing_cycle === 'yearly' ? 'yr' : 'mo' }}
                            </span>
                        </div>

                        <div class="grid grid-cols-1 sm:grid-cols-3 gap-3">
                            <div class="sm:col-span-3">
                                <label class="block font-semibold text-slate-700 mb-1">Subscription Plan *</label>
                                <select
                                    v-model="createForm.plan_id"
                                    class="w-full text-xs font-semibold text-slate-900 px-3 py-2.5 bg-white border border-slate-200 rounded-xl focus:border-indigo-500 focus:ring-1 focus:ring-indigo-500 cursor-pointer"
                                    required
                                >
                                    <option disabled value="">Select Subscription Plan (Starter, Growth Business...)</option>
                                    <option v-for="p in activePlans" :key="p.id" :value="p.id">
                                        {{ p.name }} — ৳{{ Number(p.price_bdt ?? p.price_monthly ?? 0).toLocaleString() }}/mo (৳{{ Number(p.annual_price_bdt ?? p.price_yearly ?? 0).toLocaleString() }}/yr)
                                    </option>
                                </select>
                            </div>

                            <div>
                                <label class="block font-semibold text-slate-700 mb-1">Billing Cycle *</label>
                                <select
                                    v-model="createForm.billing_cycle"
                                    class="w-full text-xs text-slate-900 px-3 py-2 bg-white border border-slate-200 rounded-xl focus:border-indigo-500 uppercase cursor-pointer"
                                    required
                                >
                                    <option value="monthly">Monthly</option>
                                    <option value="yearly">Yearly</option>
                                </select>
                            </div>

                            <div class="sm:col-span-2">
                                <label class="block font-semibold text-slate-700 mb-1">Validity (Days) *</label>
                                <input
                                    v-model.number="createForm.validity_days"
                                    type="number"
                                    min="1"
                                    max="3650"
                                    class="w-full text-xs text-slate-900 px-3 py-2 bg-white border border-slate-200 rounded-xl focus:border-indigo-500 font-mono"
                                    required
                                />
                            </div>
                        </div>

                        <!-- Included Modules Preview for Selected Plan -->
                        <div v-if="selectedCreatePlan && available_modules.length > 0" class="pt-2 border-t border-indigo-100/80">
                            <div class="text-[10px] font-bold uppercase tracking-wider text-slate-500 mb-1.5">
                                Included Modules in {{ selectedCreatePlan.name }}
                            </div>
                            <div class="flex flex-wrap gap-1.5">
                                <span
                                    v-for="mod in available_modules"
                                    :key="mod.key"
                                    class="inline-flex items-center gap-1 px-2 py-0.5 rounded-md text-[10px] font-bold border"
                                    :class="selectedCreatePlan.modules?.[mod.key] !== false
                                        ? 'bg-emerald-50 text-emerald-700 border-emerald-200'
                                        : 'bg-slate-100 text-slate-400 border-slate-200 line-through'"
                                >
                                    <span>{{ selectedCreatePlan.modules?.[mod.key] !== false ? '✓' : '🔒' }}</span>
                                    <span>{{ mod.label }}</span>
                                </span>
                            </div>
                        </div>
                    </div>

                    <!-- Currency & Location -->
                    <div class="grid grid-cols-1 sm:grid-cols-2 gap-3">
                        <div>
                            <label class="block font-semibold text-slate-700 mb-1">Currency Code & Symbol</label>
                            <div class="flex items-center gap-2">
                                <input
                                    v-model="createForm.currency_code"
                                    type="text"
                                    class="w-1/2 text-xs px-3 py-2 bg-slate-50/70 border border-slate-200 rounded-xl uppercase font-mono"
                                    required
                                />
                                <input
                                    v-model="createForm.currency_symbol"
                                    type="text"
                                    class="w-1/2 text-xs px-3 py-2 bg-slate-50/70 border border-slate-200 rounded-xl font-mono text-center"
                                    required
                                />
                            </div>
                        </div>

                        <div>
                            <label class="block font-semibold text-slate-700 mb-1">Phone Number</label>
                            <input
                                v-model="createForm.phone"
                                type="text"
                                class="w-full text-xs px-3 py-2 bg-slate-50/70 border border-slate-200 rounded-xl font-mono placeholder:text-slate-400 placeholder:text-xs"
                            />
                        </div>
                    </div>

                    <div class="flex flex-col-reverse sm:flex-row items-stretch sm:items-center justify-end gap-2 pt-3 border-t border-slate-100">
                        <button
                            type="button"
                            @click="isCreateModalOpen = false"
                            class="w-full sm:w-auto px-4 py-2 text-xs font-semibold bg-slate-100 hover:bg-slate-200 text-slate-700 rounded-xl transition cursor-pointer text-center"
                        >
                            Cancel
                        </button>
                        <button
                            type="submit"
                            :disabled="createForm.processing"
                            class="w-full sm:w-auto px-5 py-2.5 text-xs font-bold bg-indigo-600 hover:bg-indigo-700 text-white rounded-xl shadow-sm transition disabled:opacity-50 cursor-pointer text-center"
                        >
                            {{ createForm.processing ? 'Provisioning...' : 'Confirm & Provision Workspace' }}
                        </button>
                    </div>
                </form>
            </div>
        </Modal>

        <!-- ------------------------------------------------------------- -->
        <!-- MODAL 2: Deep Tenant Management & Control Drawer               -->
        <!-- ------------------------------------------------------------- -->
        <Modal :show="isManageModalOpen" @close="isManageModalOpen = false" max-width="lg">
            <div class="p-4 sm:p-6 md:p-8 space-y-4 max-h-[85vh] overflow-y-auto">
                <div class="flex items-center justify-between pb-3 border-b border-slate-100">
                    <div>
                        <div class="flex items-center gap-2">
                            <span class="px-2 py-0.5 rounded-full text-[10px] font-bold bg-indigo-50 text-indigo-700 border border-indigo-200">
                                Tenant Control
                            </span>
                        </div>
                        <h3 class="text-base font-extrabold text-slate-900 mt-1 truncate max-w-[220px] sm:max-w-none">Manage {{ managingTenant?.name }}</h3>
                    </div>
                    <button @click="isManageModalOpen = false" class="text-slate-400 hover:text-slate-600 p-1 text-lg leading-none cursor-pointer">&times;</button>
                </div>

                <!-- Navigation Tabs -->
                <div class="grid grid-cols-3 gap-1 p-1 bg-slate-100 rounded-xl border border-slate-200 text-center">
                    <button
                        type="button"
                        @click="activeTab = 'profile'"
                        class="py-1.5 px-1 sm:px-2 text-[10px] sm:text-xs font-bold rounded-lg transition cursor-pointer truncate"
                        :class="activeTab === 'profile' ? 'bg-white text-slate-900 shadow-xs' : 'text-slate-500 hover:text-slate-800'"
                    >
                        Company Profile
                    </button>
                    <button
                        type="button"
                        @click="activeTab = 'subscription'"
                        class="py-1.5 px-1 sm:px-2 text-[10px] sm:text-xs font-bold rounded-lg transition cursor-pointer truncate"
                        :class="activeTab === 'subscription' ? 'bg-white text-slate-900 shadow-xs' : 'text-slate-500 hover:text-slate-800'"
                    >
                        Plan Override
                    </button>
                    <button
                        type="button"
                        @click="activeTab = 'danger'"
                        class="py-1.5 px-1 sm:px-2 text-[10px] sm:text-xs font-bold rounded-lg transition cursor-pointer truncate"
                        :class="activeTab === 'danger' ? 'bg-rose-600 text-white shadow-xs' : 'text-rose-600 hover:text-rose-800'"
                    >
                        Danger Zone
                    </button>
                </div>

                <!-- TAB 1: Company Profile -->
                <form v-if="activeTab === 'profile'" @submit.prevent="submitUpdateProfile" class="space-y-3.5 text-xs pt-1">
                    <div class="grid grid-cols-1 sm:grid-cols-2 gap-3">
                        <div>
                            <label class="block font-semibold text-slate-700 mb-1">Company Name *</label>
                            <input
                                v-model="profileForm.name"
                                type="text"
                                class="w-full text-xs px-3 py-2 bg-slate-50/70 border border-slate-200 rounded-xl focus:bg-white focus:border-indigo-500"
                                required
                            />
                        </div>

                        <div>
                            <label class="block font-semibold text-slate-700 mb-1">Legal Name</label>
                            <input
                                v-model="profileForm.legal_name"
                                type="text"
                                class="w-full text-xs px-3 py-2 bg-slate-50/70 border border-slate-200 rounded-xl focus:bg-white focus:border-indigo-500"
                            />
                        </div>
                    </div>

                    <div class="grid grid-cols-1 sm:grid-cols-2 gap-3">
                        <div>
                            <label class="block font-semibold text-slate-700 mb-1">Billing Email</label>
                            <input
                                v-model="profileForm.email"
                                type="email"
                                class="w-full text-xs px-3 py-2 bg-slate-50/70 border border-slate-200 rounded-xl focus:bg-white focus:border-indigo-500"
                            />
                        </div>

                        <div>
                            <label class="block font-semibold text-slate-700 mb-1">Phone</label>
                            <input
                                v-model="profileForm.phone"
                                type="text"
                                class="w-full text-xs px-3 py-2 bg-slate-50/70 border border-slate-200 rounded-xl focus:bg-white focus:border-indigo-500 font-mono"
                            />
                        </div>
                    </div>

                    <div class="grid grid-cols-1 sm:grid-cols-2 gap-3">
                        <div>
                            <label class="block font-semibold text-slate-700 mb-1">Tax / VAT ID</label>
                            <input
                                v-model="profileForm.tax_id"
                                type="text"
                                class="w-full text-xs px-3 py-2 bg-slate-50/70 border border-slate-200 rounded-xl focus:bg-white focus:border-indigo-500 font-mono"
                            />
                        </div>

                        <div>
                            <label class="block font-semibold text-slate-700 mb-1">Currency (Code & Symbol) *</label>
                            <div class="flex items-center gap-2">
                                <input
                                    v-model="profileForm.currency_code"
                                    type="text"
                                    class="w-1/2 text-xs px-3 py-2 bg-slate-50/70 border border-slate-200 rounded-xl uppercase font-mono"
                                    required
                                />
                                <input
                                    v-model="profileForm.currency_symbol"
                                    type="text"
                                    class="w-1/2 text-xs px-3 py-2 bg-slate-50/70 border border-slate-200 rounded-xl font-mono text-center"
                                    required
                                />
                            </div>
                        </div>
                    </div>

                    <div>
                        <label class="block font-semibold text-slate-700 mb-1">Street Address</label>
                        <input
                            v-model="profileForm.address_line1"
                            type="text"
                            class="w-full text-xs px-3 py-2 bg-slate-50/70 border border-slate-200 rounded-xl focus:bg-white focus:border-indigo-500"
                        />
                    </div>

                    <div class="grid grid-cols-1 sm:grid-cols-2 gap-3">
                        <div>
                            <label class="block font-semibold text-slate-700 mb-1">City</label>
                            <input
                                v-model="profileForm.city"
                                type="text"
                                class="w-full text-xs px-3 py-2 bg-slate-50/70 border border-slate-200 rounded-xl focus:bg-white focus:border-indigo-500"
                            />
                        </div>
                        <div>
                            <label class="block font-semibold text-slate-700 mb-1">Country</label>
                            <input
                                v-model="profileForm.country"
                                type="text"
                                class="w-full text-xs px-3 py-2 bg-slate-50/70 border border-slate-200 rounded-xl focus:bg-white focus:border-indigo-500"
                            />
                        </div>
                    </div>

                    <div class="flex flex-col-reverse sm:flex-row items-stretch sm:items-center justify-end gap-2 pt-3 border-t border-slate-100">
                        <button
                            type="button"
                            @click="isManageModalOpen = false"
                            class="w-full sm:w-auto px-4 py-2 text-xs font-semibold bg-slate-100 hover:bg-slate-200 text-slate-700 rounded-xl transition cursor-pointer text-center"
                        >
                            Cancel
                        </button>
                        <button
                            type="submit"
                            :disabled="profileForm.processing"
                            class="w-full sm:w-auto px-5 py-2.5 text-xs font-bold bg-indigo-600 hover:bg-indigo-700 text-white rounded-xl shadow-sm transition disabled:opacity-50 cursor-pointer text-center"
                        >
                            {{ profileForm.processing ? 'Saving...' : 'Save Profile Changes' }}
                        </button>
                    </div>
                </form>

                <!-- TAB 2: Subscription & Expiry Override -->
                <form v-if="activeTab === 'subscription'" @submit.prevent="submitUpdateSubscription" class="space-y-4 text-xs pt-1">
                    <div class="p-3.5 rounded-2xl bg-indigo-50/70 border border-indigo-100 space-y-1">
                        <span class="text-[10px] font-bold text-indigo-700 uppercase">Current Validity Status</span>
                        <div class="flex flex-col sm:flex-row sm:items-baseline justify-between gap-1 font-mono">
                            <span class="text-sm font-bold text-slate-900">{{ managingTenant?.subscription_info?.plan_name }} ({{ formatCycleLabel(managingTenant?.subscription_info?.billing_cycle) }})</span>
                            <span class="text-xs font-bold text-indigo-600">Expires: {{ managingTenant?.subscription_info?.formatted_ends_at }}</span>
                        </div>
                    </div>

                    <div
                        v-if="managingTenant?.pending_plan_request"
                        class="p-3.5 rounded-2xl bg-amber-50 border border-amber-200 space-y-2"
                    >
                        <div class="flex items-center justify-between gap-2">
                            <span class="text-[10px] font-extrabold uppercase tracking-wider text-amber-800">
                                Pending Payment Request ({{ managingTenant.pending_plan_request.payment_number }})
                            </span>
                            <span class="font-mono font-extrabold text-amber-950">
                                ৳{{ Math.round(managingTenant.pending_plan_request.amount_bdt || 0).toLocaleString() }}
                            </span>
                        </div>
                        <p class="text-[11px] text-amber-900">
                            Requested: <strong>{{ managingTenant.pending_plan_request.plan_name }} ({{ formatCycleLabel(managingTenant.pending_plan_request.billing_cycle) }})</strong>
                            • {{ String(managingTenant.pending_plan_request.payment_method || '').toUpperCase() }} • TrxID: <strong class="font-mono">{{ managingTenant.pending_plan_request.trx_id }}</strong>
                        </p>
                        <div class="flex items-center gap-2">
                            <button
                                type="button"
                                @click="confirmApprovePlanRequest(managingTenant, managingTenant.pending_plan_request)"
                                class="px-3 py-1.5 text-[11px] font-extrabold text-white bg-emerald-600 hover:bg-emerald-700 rounded-xl transition cursor-pointer"
                            >
                                Approve &amp; Apply Request
                            </button>
                            <button
                                type="button"
                                @click="openRejectPlanRequest(managingTenant, managingTenant.pending_plan_request)"
                                class="px-3 py-1.5 text-[11px] font-bold text-rose-700 bg-white hover:bg-rose-50 border border-rose-200 rounded-xl transition cursor-pointer"
                            >
                                Reject Request
                            </button>
                        </div>
                    </div>

                    <div class="grid grid-cols-1 sm:grid-cols-2 gap-3">
                        <div>
                            <label class="block font-semibold text-slate-700 mb-1">Assign Plan Tier *</label>
                            <select
                                v-model="subForm.plan_id"
                                class="w-full text-xs px-3 py-2 bg-slate-50/70 border border-slate-200 rounded-xl focus:bg-white focus:border-indigo-500 font-bold"
                                required
                            >
                                <option v-for="p in plans" :key="p.id" :value="p.id">{{ p.name }}</option>
                            </select>
                        </div>

                        <div>
                            <label class="block font-semibold text-slate-700 mb-1">Subscription Status *</label>
                            <select
                                v-model="subForm.status"
                                class="w-full text-xs px-3 py-2 bg-slate-50/70 border border-slate-200 rounded-xl focus:bg-white focus:border-indigo-500 uppercase font-bold"
                                required
                            >
                                <option value="active">Active</option>
                                <option value="trialing">Trialing</option>
                                <option value="past_due">Past Due</option>
                                <option value="expired">Expired</option>
                                <option value="suspended">Suspended</option>
                            </select>
                        </div>
                    </div>

                    <div class="grid grid-cols-1 sm:grid-cols-2 gap-3">
                        <div>
                            <label class="block font-semibold text-slate-700 mb-1">Billing Cycle *</label>
                            <select
                                v-model="subForm.billing_cycle"
                                class="w-full text-xs px-3 py-2 bg-slate-50/70 border border-slate-200 rounded-xl focus:bg-white focus:border-indigo-500 uppercase"
                                required
                            >
                                <option value="monthly">Monthly</option>
                                <option value="yearly">Yearly</option>
                            </select>
                        </div>

                        <div>
                            <label class="block font-semibold text-slate-700 mb-1">Add Extension Days (e.g. 30)</label>
                            <input
                                v-model.number="subForm.extension_days"
                                type="number"
                                min="0"
                                class="w-full text-xs px-3 py-2 bg-slate-50/70 border border-slate-200 rounded-xl font-mono focus:bg-white focus:border-indigo-500"
                            />
                        </div>
                    </div>

                    <div>
                        <label class="block font-semibold text-slate-700 mb-1">Or Set Explicit Expiry Date</label>
                        <input
                            v-model="subForm.custom_ends_at"
                            type="date"
                            class="w-full text-xs px-3 py-2 bg-slate-50/70 border border-slate-200 rounded-xl font-mono focus:bg-white focus:border-indigo-500"
                        />
                    </div>

                    <div class="flex flex-col-reverse sm:flex-row items-stretch sm:items-center justify-end gap-2 pt-3 border-t border-slate-100">
                        <button
                            type="button"
                            @click="isManageModalOpen = false"
                            class="w-full sm:w-auto px-4 py-2 text-xs font-semibold bg-slate-100 hover:bg-slate-200 text-slate-700 rounded-xl transition cursor-pointer text-center"
                        >
                            Cancel
                        </button>
                        <button
                            type="submit"
                            :disabled="subForm.processing"
                            class="w-full sm:w-auto px-5 py-2.5 text-xs font-bold bg-indigo-600 hover:bg-indigo-700 text-white rounded-xl shadow-sm transition disabled:opacity-50 cursor-pointer text-center"
                        >
                            {{ subForm.processing ? 'Applying...' : 'Apply Subscription Overrides' }}
                        </button>
                    </div>
                </form>

                <!-- TAB 3: Danger Zone -->
                <div v-if="activeTab === 'danger'" class="space-y-4 pt-1 text-xs">
                    <div class="p-4 rounded-2xl bg-amber-50 border border-amber-200 space-y-2">
                        <div class="font-bold text-amber-900">Workspace Suspension & Access Lockout</div>
                        <p class="text-amber-800 text-[11px] leading-relaxed">
                            Suspending will immediately block all users in this tenant organization from logging into or viewing inventory, sales, POS, and accounting.
                        </p>
                        <button
                            type="button"
                            @click="toggleStatus(managingTenant)"
                            :class="managingTenant?.status === 'suspended' ? 'bg-emerald-600 hover:bg-emerald-700 text-white' : 'bg-amber-600 hover:bg-amber-700 text-white'"
                            class="w-full sm:w-auto px-3.5 py-2 text-xs font-bold rounded-xl transition cursor-pointer shadow-xs text-center"
                        >
                            {{ managingTenant?.status === 'suspended' ? 'Reactivate Tenant Access' : 'Suspend Tenant Access' }}
                        </button>
                    </div>

                    <div class="p-4 rounded-2xl bg-rose-50 border border-rose-200 space-y-2">
                        <div class="font-bold text-rose-900">Permanent Tenant Deletion</div>
                        <p class="text-rose-800 text-[11px] leading-relaxed">
                            Irreversibly delete this tenant organization. Requires typing the exact company name to confirm.
                        </p>
                        <button
                            type="button"
                            @click="confirmDeleteTenant(managingTenant)"
                            class="w-full sm:w-auto px-3.5 py-2 text-xs font-bold bg-rose-600 hover:bg-rose-700 text-white rounded-xl transition cursor-pointer shadow-xs text-center"
                        >
                            Permanently Delete Tenant
                        </button>
                    </div>
                </div>
            </div>
        </Modal>

        <!-- Toggle Tenant Status Modal -->
        <ConfirmationModal
            :show="!!togglingTenant"
            :title="togglingTenant?.status === 'suspended' ? 'Reactivate Tenant Access' : 'Suspend Tenant Access'"
            :variant="togglingTenant?.status === 'suspended' ? 'warning' : 'danger'"
            :icon="togglingTenant?.status === 'suspended' ? 'info' : 'warning'"
            :item-name="togglingTenant?.name || ''"
            :message="togglingTenant?.status === 'suspended' 
                ? 'Reactivating this organization will immediately restore user and store access for this tenant.'
                : 'Suspending this organization will block all member and manager logins for this tenant until reactivated.'"
            :confirm-text="togglingTenant?.status === 'suspended' ? 'Reactivate Workspace' : 'Suspend Workspace'"
            :processing="isTogglingStatus"
            @confirm="executeToggleStatus"
            @close="togglingTenant = null"
        />

        <!-- Switch Platform Context Modal -->
        <ConfirmationModal
            :show="!!switchingTenant"
            title="Switch Workspace Context"
            variant="warning"
            icon="info"
            :item-name="switchingTenant?.name || ''"
            message="Switch platform context to this tenant workspace? You will be impersonating this organization's active workspace session."
            confirm-text="Switch Context"
            processing-text="Switching..."
            :processing="isSwitching"
            @confirm="executeSwitchTenant"
            @close="switchingTenant = null"
        />

        <!-- Permanent Delete Tenant Modal with Required Text Verification -->
        <ConfirmationModal
            :show="!!deletingTenant"
            title="Permanently Delete Tenant Workspace"
            variant="danger"
            icon="danger"
            :item-name="deletingTenant?.name || ''"
            message="DANGER: This action is irreversible. All branches, warehouses, inventory records, sales, and employee accounts belonging to this tenant will be permanently wiped from the database."
            :require-input-match="deletingTenant?.name || ''"
            :input-placeholder="`Type '${deletingTenant?.name || ''}' to confirm`"
            confirm-text="Delete Tenant Forever"
            :processing="isDeletingTenant"
            @confirm="executeDeleteTenant"
            @close="deletingTenant = null"
        />

        <!-- Approve Pending Plan & Cycle Payment Request Modal -->
        <ConfirmationModal
            :show="!!approvingRequest"
            title="Approve Plan & Cycle Change Request"
            variant="warning"
            icon="info"
            :item-name="approvingRequest ? `${approvingTenantName} • ${approvingRequest.plan_name} (${formatCycleLabel(approvingRequest.billing_cycle)}) • ৳${Math.round(approvingRequest.amount_bdt || 0).toLocaleString()} • TrxID: ${approvingRequest.trx_id}` : ''"
            :message="`Approve this subscription payment and immediately update ${approvingTenantName}'s workspace to ${approvingRequest?.plan_name || 'the requested plan'} (${formatCycleLabel(approvingRequest?.billing_cycle)})?`"
            confirm-text="Approve & Update Plan"
            processing-text="Updating Workspace..."
            :processing="isApprovingRequest"
            @confirm="executeApprovePlanRequest"
            @close="approvingRequest = null"
        />

        <!-- Reject Pending Plan & Cycle Payment Request Modal -->
        <Modal :show="isRejectRequestModalOpen" @close="isRejectRequestModalOpen = false" max-width="md">
            <div class="p-4 sm:p-6 space-y-4 text-xs max-h-[85vh] overflow-y-auto">
                <div class="flex items-center justify-between pb-2 border-b border-slate-100">
                    <h3 class="text-base font-bold text-slate-900 truncate">
                        Reject Request: {{ rejectingRequest?.payment_number }}
                    </h3>
                    <button @click="isRejectRequestModalOpen = false" class="text-slate-400 hover:text-slate-600 p-1 text-lg leading-none cursor-pointer">&times;</button>
                </div>
                <p class="text-slate-500">
                    Provide a reason for rejecting <strong>{{ rejectingTenantName }}</strong>'s Plan &amp; Cycle payment request (e.g. invalid TrxID or amount mismatch).
                </p>

                <form @submit.prevent="submitRejectPlanRequest" class="space-y-4">
                    <div>
                        <label class="block font-semibold text-slate-700 mb-1">Reason for Rejection *</label>
                        <textarea
                            v-model="rejectRequestForm.rejection_reason"
                            rows="3"
                            class="w-full text-xs px-3 py-2 bg-slate-50 border border-slate-200 rounded-xl focus:bg-white focus:border-rose-500 placeholder:text-slate-400 placeholder:text-xs"
                            required
                        ></textarea>
                    </div>

                    <div class="flex flex-col-reverse sm:flex-row items-stretch sm:items-center justify-end gap-2 pt-2 border-t border-slate-100">
                        <button
                            type="button"
                            @click="isRejectRequestModalOpen = false"
                            class="w-full sm:w-auto px-4 py-2 font-medium text-slate-600 hover:text-slate-800 text-center rounded-xl transition cursor-pointer"
                        >
                            Cancel
                        </button>
                        <button
                            type="submit"
                            :disabled="rejectRequestForm.processing"
                            class="w-full sm:w-auto px-4 py-2 bg-rose-600 hover:bg-rose-700 text-white font-bold rounded-xl transition-all shadow-sm text-center cursor-pointer disabled:opacity-50"
                        >
                            Confirm Rejection
                        </button>
                    </div>
                </form>
            </div>
        </Modal>
    </AppLayout>
</template>
