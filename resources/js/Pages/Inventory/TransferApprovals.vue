<script setup>
import { ref, computed } from 'vue';
import { Head, Link, router } from '@inertiajs/vue3';
import AppLayout from '@/Layouts/AppLayout.vue';
import Modal from '@/Components/Modal.vue';
import CurrencyDisplay from '@/Components/CurrencyDisplay.vue';
import { formatDate } from '@/Utils/date';

const props = defineProps({
    invoices: Object,
    warehouses: Array,
    counts: Object,
    metrics: Object,
    branchBreakdown: {
        type: Array,
        default: () => [],
    },
    filteredTotals: Object,
    filters: Object,
    company: Object,
    printToken: {
        type: String,
        default: '',
    },
});

const activeTab = ref(props.filters?.tab || 'pending_approval');
const search = ref(props.filters?.search || '');
const direction = ref(props.filters?.direction || '');
const fromWarehouseId = ref(props.filters?.from_warehouse_id || '');
const toWarehouseId = ref(props.filters?.to_warehouse_id || '');
const dateFrom = ref(props.filters?.date_from || '');
const dateTo = ref(props.filters?.date_to || '');
const showReportSummary = ref(true);

const tabs = computed(() => [
    { key: 'pending_approval', label: 'Pending Approval', count: props.counts?.pending_approval || 0 },
    { key: 'approved', label: 'Approved & Stocked', count: props.counts?.approved || 0 },
    { key: 'rejected', label: 'Rejected', count: props.counts?.rejected || 0 },
    { key: 'all', label: 'All Transfers', count: props.counts?.all || 0 },
]);

const hasActiveFilters = computed(() =>
    Boolean(
        search.value.trim() ||
            direction.value ||
            fromWarehouseId.value ||
            toWarehouseId.value ||
            dateFrom.value ||
            dateTo.value
    )
);

function buildFilterParams(nextTab = null) {
    const tabVal = nextTab !== null ? nextTab : activeTab.value;
    const params = { tab: tabVal };
    if (search.value.trim()) params.search = search.value.trim();
    if (direction.value) params.direction = direction.value;
    if (fromWarehouseId.value) params.from_warehouse_id = fromWarehouseId.value;
    if (toWarehouseId.value) params.to_warehouse_id = toWarehouseId.value;
    if (dateFrom.value) params.date_from = dateFrom.value;
    if (dateTo.value) params.date_to = dateTo.value;
    return params;
}

function applyFilters(nextTab = null) {
    if (nextTab !== null) activeTab.value = nextTab;
    router.get(route('inventory.transfers.pending-approvals'), buildFilterParams(activeTab.value), {
        preserveState: true,
        replace: true,
    });
}

function resetFilters() {
    search.value = '';
    direction.value = '';
    fromWarehouseId.value = '';
    toWarehouseId.value = '';
    dateFrom.value = '';
    dateTo.value = '';
    applyFilters(activeTab.value);
}

const reportPrintUrl = computed(() => {
    const base = route('inventory.transfers.report-print');
    const qs = new URLSearchParams(buildFilterParams(activeTab.value));
    if (props.printToken) qs.set('pt', props.printToken);
    qs.set('autoprint', '1');
    return `${base}?${qs.toString()}`;
});

function getInvoicePrintUrl(inv, autoPrint = true) {
    const base = route('inventory.transfers.invoice', inv.id);
    const qs = new URLSearchParams();
    if (props.printToken) qs.set('pt', props.printToken);
    qs.set('from', 'approvals');
    if (autoPrint) qs.set('autoprint', '1');
    return `${base}?${qs.toString()}`;
}

function getNormalizedStatus(inv) {
    const st = String(inv?.normalized_status || inv?.status || 'approved').toLowerCase();
    if (st === 'pending_approval') return 'pending_approval';
    if (st === 'rejected') return 'rejected';
    return 'approved';
}

function isPending(inv) {
    return getNormalizedStatus(inv) === 'pending_approval';
}

function statusMeta(inv) {
    const st = getNormalizedStatus(inv);
    if (st === 'pending_approval') {
        return {
            label: 'Pending Approval',
            badgeClass: 'bg-amber-50 text-amber-800 border-amber-200',
            dotClass: 'bg-amber-500',
        };
    }
    if (st === 'rejected') {
        return {
            label: 'Rejected',
            badgeClass: 'bg-rose-50 text-rose-700 border-rose-200',
            dotClass: 'bg-rose-500',
        };
    }
    return {
        label: 'Approved & Stocked',
        badgeClass: 'bg-emerald-50 text-emerald-700 border-emerald-200',
        dotClass: 'bg-emerald-500',
    };
}

function formatQty(val) {
    return Number(val || 0).toLocaleString('en-US', { maximumFractionDigits: 2 });
}

function formatItemLabel(it) {
    return it.size_style ? `${it.name} / ${it.size_style}` : it.name;
}

// Inspection Modal
const inspectInvoice = ref(null);

function openInspect(inv) {
    inspectInvoice.value = inv;
}

// Approve / Reject Decision Modal
const decisionModal = ref(null); // { mode: 'approve' | 'reject', invoice }
const rejectionReason = ref('');
const isProcessing = ref(false);

function openApprove(inv) {
    inspectInvoice.value = null;
    rejectionReason.value = '';
    decisionModal.value = { mode: 'approve', invoice: inv };
}

function openReject(inv) {
    inspectInvoice.value = null;
    rejectionReason.value = '';
    decisionModal.value = { mode: 'reject', invoice: inv };
}

function confirmDecision() {
    if (!decisionModal.value) return;
    const { mode, invoice } = decisionModal.value;
    isProcessing.value = true;
    const routeName = mode === 'approve' ? 'inventory.transfers.approve' : 'inventory.transfers.reject';
    const currentUrl = window.location.pathname + window.location.search;
    const payload =
        mode === 'reject'
            ? { reason: rejectionReason.value.trim(), redirect_to: currentUrl }
            : { redirect_to: currentUrl };

    router.post(route(routeName, invoice.id), payload, {
        preserveScroll: true,
        onFinish: () => {
            isProcessing.value = false;
            decisionModal.value = null;
            rejectionReason.value = '';
        },
    });
}
</script>

<template>
    <AppLayout>
        <Head title="Stock Transfer Pending Approval" />

        <template #header>
            <div class="flex flex-wrap items-center justify-between gap-3 w-full">
                <div class="min-w-0">
                    <h1 class="text-base sm:text-lg md:text-xl font-extrabold text-slate-900 tracking-tight truncate">
                        Stock Transfer Pending Approval
                    </h1>
                    <p class="text-[11px] sm:text-xs text-slate-500 hidden sm:block">
                        Approve or reject warehouse/branch stock transfers before stock is posted, with live branch reporting.
                    </p>
                </div>
                <div class="flex items-center gap-2 shrink-0">
                    <a
                        :href="reportPrintUrl"
                        target="_blank"
                        rel="noopener"
                        class="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl bg-white hover:bg-slate-50 text-slate-700 border border-slate-200 text-xs font-bold shadow-xs transition"
                    >
                        <svg class="w-4 h-4 text-indigo-600" fill="none" viewBox="0 0 24 24" stroke="currentColor" stroke-width="2">
                            <path stroke-linecap="round" stroke-linejoin="round" d="M17 17h2a2 2 0 002-2v-4a2 2 0 00-2-2H5a2 2 0 00-2 2v4a2 2 0 002 2h2m2 4h6a2 2 0 002-2v-4a2 2 0 00-2-2H9a2 2 0 00-2 2v4a2 2 0 002 2zm8-12V5a2 2 0 00-2-2H9a2 2 0 00-2 2v4h10z" />
                        </svg>
                        <span>Print Report</span>
                    </a>
                    <Link
                        :href="route('inventory.transfers')"
                        class="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-slate-900 hover:bg-slate-800 text-white text-xs font-bold shadow-xs transition"
                    >
                        <svg class="w-4 h-4" fill="none" viewBox="0 0 24 24" stroke="currentColor" stroke-width="2">
                            <path stroke-linecap="round" stroke-linejoin="round" d="M8 7h12m0 0l-4-4m4 4l-4 4m0 6H4m0 0l4 4m-4-4l4-4" />
                        </svg>
                        <span>New Stock Transfer</span>
                    </Link>
                </div>
            </div>
        </template>

        <div class="space-y-5">
            <!-- KPI Summary Strip -->
            <div class="grid grid-cols-2 lg:grid-cols-4 gap-3 sm:gap-4">
                <div class="bg-white p-4 sm:p-5 rounded-2xl border border-amber-200/80 shadow-xs">
                    <div class="flex items-center justify-between gap-2">
                        <span class="text-[10px] sm:text-xs font-bold uppercase tracking-wider text-amber-700">
                            Pending Approval
                        </span>
                        <span class="w-2 h-2 rounded-full bg-amber-500 animate-pulse" v-if="(metrics?.pending_count || 0) > 0"></span>
                    </div>
                    <div class="text-xl sm:text-2xl font-black text-amber-600 mt-1.5 font-mono tabular-nums">
                        {{ metrics?.pending_count || 0 }}
                    </div>
                    <p class="text-[11px] text-slate-500 mt-1">
                        <span class="font-bold text-slate-700">{{ formatQty(metrics?.pending_units) }}</span> units held &bull;
                        <CurrencyDisplay :amount="metrics?.pending_cost_value || 0" />
                    </p>
                </div>

                <div class="bg-white p-4 sm:p-5 rounded-2xl border border-emerald-200/80 shadow-xs">
                    <span class="text-[10px] sm:text-xs font-bold uppercase tracking-wider text-emerald-700">
                        Approved &amp; Stocked
                    </span>
                    <div class="text-xl sm:text-2xl font-black text-emerald-600 mt-1.5 font-mono tabular-nums">
                        {{ metrics?.approved_count || 0 }}
                    </div>
                    <p class="text-[11px] text-slate-500 mt-1">
                        <span class="font-bold text-slate-700">{{ formatQty(metrics?.approved_units) }}</span> units posted &bull;
                        <CurrencyDisplay :amount="metrics?.approved_cost_value || 0" />
                    </p>
                </div>

                <div class="bg-white p-4 sm:p-5 rounded-2xl border border-rose-200/80 shadow-xs">
                    <span class="text-[10px] sm:text-xs font-bold uppercase tracking-wider text-rose-700">
                        Rejected Transfers
                    </span>
                    <div class="text-xl sm:text-2xl font-black text-rose-600 mt-1.5 font-mono tabular-nums">
                        {{ metrics?.rejected_count || 0 }}
                    </div>
                    <p class="text-[11px] text-slate-500 mt-1">
                        <span class="font-bold text-slate-700">{{ formatQty(metrics?.rejected_units) }}</span> units declined (no stock moved)
                    </p>
                </div>

                <div class="bg-white p-4 sm:p-5 rounded-2xl border border-indigo-200/80 shadow-xs">
                    <span class="text-[10px] sm:text-xs font-bold uppercase tracking-wider text-indigo-700">
                        Filtered Report Value
                    </span>
                    <div class="text-xl sm:text-2xl font-black text-indigo-600 mt-1.5 font-mono tabular-nums">
                        <CurrencyDisplay :amount="filteredTotals?.total_retail_value || 0" />
                    </div>
                    <p class="text-[11px] text-slate-500 mt-1">
                        {{ filteredTotals?.invoices_count || 0 }} inv &bull; {{ formatQty(filteredTotals?.total_units) }} units (Cost: <CurrencyDisplay :amount="filteredTotals?.total_cost_value || 0" />)
                    </p>
                </div>
            </div>

            <!-- Tabs & Advanced Reporting Filters -->
            <div class="bg-white rounded-2xl border border-slate-200/80 shadow-xs p-3.5 sm:p-4 space-y-3.5">
                <div class="flex flex-wrap items-center justify-between gap-2 border-b border-slate-100 pb-3">
                    <div class="flex flex-wrap items-center gap-1.5">
                        <button
                            v-for="t in tabs"
                            :key="t.key"
                            type="button"
                            @click="applyFilters(t.key)"
                            class="inline-flex items-center gap-2 px-3 py-1.5 rounded-lg text-xs font-bold transition cursor-pointer"
                            :class="
                                activeTab === t.key
                                    ? 'bg-slate-900 text-white shadow-xs'
                                    : 'bg-slate-50 text-slate-600 hover:bg-slate-100 hover:text-slate-900'
                            "
                        >
                            <span>{{ t.label }}</span>
                            <span
                                class="px-1.5 py-0.5 rounded text-[10px] font-mono"
                                :class="
                                    activeTab === t.key
                                        ? 'bg-white/20 text-white'
                                        : t.key === 'pending_approval' && t.count > 0
                                          ? 'bg-amber-100 text-amber-800'
                                          : 'bg-slate-200/70 text-slate-700'
                                "
                            >
                                {{ t.count }}
                            </span>
                        </button>
                    </div>

                    <button
                        type="button"
                        @click="showReportSummary = !showReportSummary"
                        class="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg text-xs font-bold border border-slate-200 text-slate-600 hover:bg-slate-50 transition cursor-pointer"
                    >
                        <svg class="w-3.5 h-3.5 text-indigo-600" fill="none" viewBox="0 0 24 24" stroke="currentColor" stroke-width="2">
                            <path stroke-linecap="round" stroke-linejoin="round" d="M9 19v-6a2 2 0 00-2-2H5a2 2 0 00-2 2v6a2 2 0 002 2h2a2 2 0 002-2zm0 0V9a2 2 0 012-2h2a2 2 0 012 2v10m-6 0a2 2 0 002 2h2a2 2 0 002-2m0 0V5a2 2 0 012-2h2a2 2 0 012 2v14a2 2 0 01-2 2h-2a2 2 0 01-2-2z" />
                        </svg>
                        <span>{{ showReportSummary ? 'Hide' : 'Show' }} Branch Report</span>
                    </button>
                </div>

                <div class="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-6 gap-2.5 items-center">
                    <div class="relative lg:col-span-2">
                        <input
                            v-model="search"
                            type="text"
                            @keyup.enter="applyFilters()"
                            placeholder="Search Invoice (TI-/RT-), PV-#, Product, Barcode..."
                            class="w-full pl-9 pr-3 py-2 rounded-xl text-xs border border-slate-200 focus:border-indigo-500 focus:ring-1 focus:ring-indigo-100"
                        />
                        <svg class="w-4 h-4 text-slate-400 absolute left-3 top-2.5" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                            <path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M21 21l-6-6m2-5a7 7 0 11-14 0 7 7 0 0114 0z" />
                        </svg>
                    </div>

                    <select
                        v-model="direction"
                        @change="applyFilters()"
                        class="pl-3 pr-8 py-2 rounded-xl border border-slate-200 text-xs text-slate-700 focus:border-indigo-500"
                    >
                        <option value="">All Directions</option>
                        <option value="warehouse_to_branch">Warehouse &rarr; Branch</option>
                        <option value="branch_to_warehouse">Branch &rarr; Warehouse</option>
                    </select>

                    <select
                        v-model="fromWarehouseId"
                        @change="applyFilters()"
                        class="pl-3 pr-8 py-2 rounded-xl border border-slate-200 text-xs text-slate-700 focus:border-indigo-500"
                    >
                        <option value="">From: All Hubs</option>
                        <option v-for="w in warehouses" :key="w.id" :value="String(w.id)">From: {{ w.name }}</option>
                    </select>

                    <select
                        v-model="toWarehouseId"
                        @change="applyFilters()"
                        class="pl-3 pr-8 py-2 rounded-xl border border-slate-200 text-xs text-slate-700 focus:border-indigo-500"
                    >
                        <option value="">To: All Branches</option>
                        <option v-for="w in warehouses" :key="w.id" :value="String(w.id)">To: {{ w.name }}</option>
                    </select>

                    <div class="flex items-center gap-1.5">
                        <input
                            v-model="dateFrom"
                            type="date"
                            @change="applyFilters()"
                            title="Date From"
                            class="w-full px-2 py-2 rounded-xl border border-slate-200 text-[11px] text-slate-700 focus:border-indigo-500"
                        />
                        <input
                            v-model="dateTo"
                            type="date"
                            @change="applyFilters()"
                            title="Date To"
                            class="w-full px-2 py-2 rounded-xl border border-slate-200 text-[11px] text-slate-700 focus:border-indigo-500"
                        />
                    </div>
                </div>

                <div class="flex flex-wrap items-center justify-between gap-2 pt-1">
                    <div class="text-[11px] text-slate-500">
                        Showing <strong class="text-slate-800">{{ filteredTotals?.invoices_count || 0 }}</strong> transfer invoice(s) &bull;
                        <strong class="text-slate-800">{{ formatQty(filteredTotals?.total_units) }}</strong> total units
                    </div>
                    <div class="flex items-center gap-2">
                        <button
                            v-if="hasActiveFilters"
                            type="button"
                            @click="resetFilters"
                            class="px-2.5 py-1.5 text-xs font-semibold text-rose-600 hover:text-rose-800 cursor-pointer"
                        >
                            Reset Filters
                        </button>
                        <button
                            type="button"
                            @click="applyFilters()"
                            class="px-3.5 py-1.5 rounded-xl bg-indigo-600 hover:bg-indigo-700 text-white text-xs font-bold transition cursor-pointer"
                        >
                            Apply Filter
                        </button>
                    </div>
                </div>
            </div>

            <!-- Branch-wise Transfer Reporting Summary -->
            <div
                v-if="showReportSummary && branchBreakdown.length > 0"
                class="bg-white rounded-2xl border border-slate-200/80 shadow-xs overflow-hidden"
            >
                <div class="px-4 py-3 border-b border-slate-100 flex flex-wrap items-center justify-between gap-2 bg-slate-50/70">
                    <div>
                        <h2 class="text-xs sm:text-sm font-extrabold text-slate-900">
                            Destination Branch / Warehouse Reporting Summary
                        </h2>
                        <p class="text-[11px] text-slate-500">
                            Live breakdown across the current filter scope ({{ branchBreakdown.length }} destination{{ branchBreakdown.length > 1 ? 's' : '' }}).
                        </p>
                    </div>
                    <a
                        :href="reportPrintUrl"
                        target="_blank"
                        rel="noopener"
                        class="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-indigo-50 hover:bg-indigo-100 text-indigo-700 text-[11px] font-bold transition"
                    >
                        <svg class="w-3.5 h-3.5" fill="none" viewBox="0 0 24 24" stroke="currentColor" stroke-width="2">
                            <path stroke-linecap="round" stroke-linejoin="round" d="M17 17h2a2 2 0 002-2v-4a2 2 0 00-2-2H5a2 2 0 00-2 2v4a2 2 0 002 2h2m2 4h6a2 2 0 002-2v-4a2 2 0 00-2-2H9a2 2 0 00-2 2v4a2 2 0 002 2zm8-12V5a2 2 0 00-2-2H9a2 2 0 00-2 2v4h10z" />
                        </svg>
                        <span>Print Full Summary Report</span>
                    </a>
                </div>
                <div class="overflow-x-auto">
                    <table class="w-full text-left border-collapse">
                        <thead>
                            <tr class="bg-slate-50/80 border-b border-slate-200/70 text-[10px] font-extrabold uppercase tracking-wider text-slate-500">
                                <th class="px-4 py-2.5">Destination Branch / Warehouse</th>
                                <th class="px-3 py-2.5 text-center">Invoices</th>
                                <th class="px-3 py-2.5 text-center text-amber-700">Pending</th>
                                <th class="px-3 py-2.5 text-center text-emerald-700">Approved</th>
                                <th class="px-3 py-2.5 text-center text-rose-700">Rejected</th>
                                <th class="px-3 py-2.5 text-center">Total Units</th>
                                <th class="px-4 py-2.5 text-right">Cost Value</th>
                                <th class="px-4 py-2.5 text-right">Retail Value</th>
                            </tr>
                        </thead>
                        <tbody class="divide-y divide-slate-100 text-xs">
                            <tr v-for="b in branchBreakdown" :key="b.warehouse_id" class="hover:bg-slate-50/70">
                                <td class="px-4 py-2.5 font-bold text-slate-900">
                                    {{ b.warehouse_name }}
                                    <span v-if="b.warehouse_code" class="ml-1 text-[10px] font-mono text-slate-400">({{ b.warehouse_code }})</span>
                                </td>
                                <td class="px-3 py-2.5 text-center font-mono font-bold text-slate-700">{{ b.invoices_count }}</td>
                                <td class="px-3 py-2.5 text-center font-mono font-bold text-amber-600">{{ b.pending_count }}</td>
                                <td class="px-3 py-2.5 text-center font-mono font-bold text-emerald-600">{{ b.approved_count }}</td>
                                <td class="px-3 py-2.5 text-center font-mono font-bold text-rose-600">{{ b.rejected_count }}</td>
                                <td class="px-3 py-2.5 text-center font-mono font-black text-slate-900">{{ formatQty(b.total_units) }}</td>
                                <td class="px-4 py-2.5 text-right font-mono text-slate-700">
                                    <CurrencyDisplay :amount="b.total_cost_value" />
                                </td>
                                <td class="px-4 py-2.5 text-right font-mono font-bold text-indigo-700">
                                    <CurrencyDisplay :amount="b.total_retail_value" />
                                </td>
                            </tr>
                        </tbody>
                    </table>
                </div>
            </div>

            <!-- Transfer Invoices Approval Queue Table -->
            <div class="bg-white rounded-2xl border border-slate-200/80 shadow-xs overflow-hidden">
                <div class="overflow-x-auto">
                    <table class="w-full text-left border-collapse">
                        <thead>
                            <tr class="bg-slate-50 border-b border-slate-200/80 text-[10px] font-extrabold uppercase tracking-wider text-slate-500">
                                <th class="px-4 py-3">Invoice &amp; Date</th>
                                <th class="px-4 py-3">Transfer Route</th>
                                <th class="px-4 py-3">Items (Item / Size SL)</th>
                                <th class="px-3 py-3 text-center">Qty</th>
                                <th class="px-4 py-3 text-right">Value (Cost / MRP)</th>
                                <th class="px-4 py-3">Status &amp; Audit</th>
                                <th class="px-4 py-3 text-right">Actions</th>
                            </tr>
                        </thead>
                        <tbody class="divide-y divide-slate-100 text-xs">
                            <tr v-if="!invoices?.data || invoices.data.length === 0">
                                <td colspan="7" class="px-6 py-14 text-center">
                                    <div class="mx-auto w-12 h-12 rounded-2xl bg-slate-100 text-slate-400 flex items-center justify-center mb-3">
                                        <svg class="w-6 h-6" fill="none" viewBox="0 0 24 24" stroke="currentColor" stroke-width="1.8">
                                            <path stroke-linecap="round" stroke-linejoin="round" d="M9 12l2 2 4-4m6 2a9 9 0 11-18 0 9 9 0 0118 0z" />
                                        </svg>
                                    </div>
                                    <div class="text-sm font-bold text-slate-700">No transfer invoices in this view</div>
                                    <p class="text-xs text-slate-500 mt-1">
                                        {{
                                            activeTab === 'pending_approval'
                                                ? 'All stock transfer requests have been reviewed. New transfers submitted from Inter-Warehouse Stock Transfer will appear here.'
                                                : 'Try adjusting your search or filter criteria.'
                                        }}
                                    </p>
                                </td>
                            </tr>

                            <tr
                                v-for="inv in invoices?.data || []"
                                :key="inv.id"
                                class="hover:bg-slate-50/70 transition"
                            >
                                <td class="px-4 py-3.5 align-top whitespace-nowrap">
                                    <button
                                        type="button"
                                        @click="openInspect(inv)"
                                        class="font-mono font-black text-indigo-700 hover:text-indigo-900 hover:underline cursor-pointer text-left"
                                    >
                                        {{ inv.invoice_no }}
                                    </button>
                                    <div class="text-[11px] text-slate-500 mt-0.5">{{ formatDate(inv.created_at) }}</div>
                                    <div v-if="inv.voucher_no" class="mt-1">
                                        <span class="inline-flex items-center px-1.5 py-0.5 rounded bg-indigo-50 text-indigo-700 text-[10px] font-bold font-mono">
                                            PV: {{ inv.voucher_no }}
                                        </span>
                                    </div>
                                </td>

                                <td class="px-4 py-3.5 align-top">
                                    <span
                                        class="inline-flex items-center px-2 py-0.5 rounded text-[10px] font-extrabold uppercase tracking-wide mb-1"
                                        :class="
                                            inv.direction === 'branch_to_warehouse'
                                                ? 'bg-emerald-50 text-emerald-700 border border-emerald-200'
                                                : 'bg-indigo-50 text-indigo-700 border border-indigo-200'
                                        "
                                    >
                                        {{ inv.direction === 'branch_to_warehouse' ? 'Branch → Warehouse' : 'Warehouse → Branch' }}
                                    </span>
                                    <div class="font-bold text-slate-900">
                                        {{ inv.from_warehouse?.name || 'Source' }}
                                        <span class="text-slate-400 mx-1">&rarr;</span>
                                        <span class="text-indigo-700">{{ inv.to_warehouse?.name || 'Destination' }}</span>
                                    </div>
                                    <div v-if="inv.notes" class="text-[11px] text-slate-500 mt-0.5 max-w-[240px] truncate" :title="inv.notes">
                                        {{ inv.notes }}
                                    </div>
                                </td>

                                <td class="px-4 py-3.5 align-top">
                                    <div class="space-y-1 max-w-[260px]">
                                        <div
                                            v-for="(it, idx) in (inv.items || []).slice(0, 2)"
                                            :key="idx"
                                            class="text-[11px] text-slate-700 truncate"
                                            :title="formatItemLabel(it)"
                                        >
                                            <span class="font-semibold text-slate-900">{{ formatItemLabel(it) }}</span>
                                            <span class="font-mono text-indigo-600 font-bold ml-1">&times;{{ formatQty(it.quantity) }}</span>
                                        </div>
                                        <button
                                            v-if="(inv.items || []).length > 2"
                                            type="button"
                                            @click="openInspect(inv)"
                                            class="text-[10px] font-bold text-indigo-600 hover:underline cursor-pointer"
                                        >
                                            +{{ (inv.items || []).length - 2 }} more item(s) — view all
                                        </button>
                                    </div>
                                </td>

                                <td class="px-3 py-3.5 align-top text-center whitespace-nowrap">
                                    <div class="font-mono font-black text-sm text-slate-900">{{ formatQty(inv.total_quantity) }}</div>
                                    <div class="text-[10px] text-slate-400">{{ inv.total_items || (inv.items || []).length }} line(s)</div>
                                </td>

                                <td class="px-4 py-3.5 align-top text-right whitespace-nowrap font-mono">
                                    <div class="font-bold text-slate-900">
                                        <CurrencyDisplay :amount="inv.total_cost_value || 0" />
                                    </div>
                                    <div class="text-[10px] text-slate-500 mt-0.5">
                                        MRP: <CurrencyDisplay :amount="inv.total_retail_value || 0" />
                                    </div>
                                </td>

                                <td class="px-4 py-3.5 align-top">
                                    <span
                                        class="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg border text-[11px] font-bold whitespace-nowrap"
                                        :class="statusMeta(inv).badgeClass"
                                    >
                                        <span class="w-1.5 h-1.5 rounded-full" :class="statusMeta(inv).dotClass"></span>
                                        {{ statusMeta(inv).label }}
                                    </span>
                                    <div class="text-[10.5px] text-slate-500 mt-1">
                                        <template v-if="getNormalizedStatus(inv) === 'pending_approval'">
                                            By {{ inv.creator?.name || 'Staff' }} &bull; Stock held
                                        </template>
                                        <template v-else-if="getNormalizedStatus(inv) === 'approved'">
                                            Approved{{ inv.approver?.name ? ` by ${inv.approver.name}` : '' }}
                                        </template>
                                        <template v-else>
                                            Rejected{{ inv.rejecter?.name ? ` by ${inv.rejecter.name}` : '' }}
                                            <div v-if="inv.rejection_reason" class="text-rose-600 truncate max-w-[180px]" :title="inv.rejection_reason">
                                                "{{ inv.rejection_reason }}"
                                            </div>
                                        </template>
                                    </div>
                                </td>

                                <td class="px-4 py-3.5 align-top text-right whitespace-nowrap">
                                    <div class="inline-flex items-center justify-end gap-1.5">
                                        <button
                                            type="button"
                                            @click="openInspect(inv)"
                                            class="px-2.5 py-1.5 rounded-lg bg-slate-100 hover:bg-slate-200 text-slate-700 text-[11px] font-bold transition cursor-pointer"
                                        >
                                            Inspect
                                        </button>
                                        <template v-if="isPending(inv)">
                                            <button
                                                type="button"
                                                @click="openApprove(inv)"
                                                class="px-2.5 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white text-[11px] font-bold shadow-xs transition cursor-pointer"
                                            >
                                                Approve
                                            </button>
                                            <button
                                                type="button"
                                                @click="openReject(inv)"
                                                class="px-2.5 py-1.5 rounded-lg bg-rose-50 hover:bg-rose-100 text-rose-700 border border-rose-200 text-[11px] font-bold transition cursor-pointer"
                                            >
                                                Reject
                                            </button>
                                        </template>
                                        <a
                                            :href="getInvoicePrintUrl(inv, true)"
                                            target="_blank"
                                            rel="noopener"
                                            title="Print Transfer Invoice"
                                            class="p-1.5 rounded-lg bg-white hover:bg-slate-100 text-slate-600 border border-slate-200 transition"
                                        >
                                            <svg class="w-4 h-4" fill="none" viewBox="0 0 24 24" stroke="currentColor" stroke-width="2">
                                                <path stroke-linecap="round" stroke-linejoin="round" d="M17 17h2a2 2 0 002-2v-4a2 2 0 00-2-2H5a2 2 0 00-2 2v4a2 2 0 002 2h2m2 4h6a2 2 0 002-2v-4a2 2 0 00-2-2H9a2 2 0 00-2 2v4a2 2 0 002 2zm8-12V5a2 2 0 00-2-2H9a2 2 0 00-2 2v4h10z" />
                                            </svg>
                                        </a>
                                    </div>
                                </td>
                            </tr>
                        </tbody>
                    </table>
                </div>

                <!-- Pagination -->
                <div
                    v-if="invoices?.links && invoices.links.length > 3"
                    class="px-4 py-3 border-t border-slate-100 flex flex-wrap items-center justify-between gap-2 bg-slate-50/50"
                >
                    <div class="text-xs text-slate-500">
                        Showing {{ invoices.from || 0 }}–{{ invoices.to || 0 }} of {{ invoices.total || 0 }} transfer invoices
                    </div>
                    <div class="flex flex-wrap items-center gap-1">
                        <template v-for="(link, i) in invoices.links" :key="i">
                            <Link
                                v-if="link.url"
                                :href="link.url"
                                preserve-scroll
                                preserve-state
                                v-html="link.label"
                                class="px-2.5 py-1 rounded-lg text-xs font-bold transition"
                                :class="
                                    link.active
                                        ? 'bg-slate-900 text-white'
                                        : 'bg-white border border-slate-200 text-slate-600 hover:bg-slate-100'
                                "
                            />
                            <span
                                v-else
                                v-html="link.label"
                                class="px-2.5 py-1 rounded-lg text-xs text-slate-400"
                            />
                        </template>
                    </div>
                </div>
            </div>
        </div>

        <!-- Inspect Invoice Modal -->
        <Modal :show="Boolean(inspectInvoice)" maxWidth="4xl" @close="inspectInvoice = null">
            <div v-if="inspectInvoice" class="p-5 sm:p-6 space-y-5">
                <div class="flex flex-wrap items-start justify-between gap-3 border-b border-slate-200 pb-4">
                    <div>
                        <div class="flex items-center gap-2 flex-wrap">
                            <span class="font-mono text-lg font-black text-slate-900">{{ inspectInvoice.invoice_no }}</span>
                            <span
                                class="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-lg border text-[11px] font-bold"
                                :class="statusMeta(inspectInvoice).badgeClass"
                            >
                                <span class="w-1.5 h-1.5 rounded-full" :class="statusMeta(inspectInvoice).dotClass"></span>
                                {{ statusMeta(inspectInvoice).label }}
                            </span>
                        </div>
                        <p class="text-xs text-slate-500 mt-1">
                            Requested on {{ formatDate(inspectInvoice.created_at) }} by
                            <strong class="text-slate-700">{{ inspectInvoice.creator?.name || 'Staff' }}</strong>
                            <span v-if="inspectInvoice.voucher_no" class="ml-2 text-indigo-600 font-bold font-mono">
                                &bull; Ref: {{ inspectInvoice.voucher_no }}
                            </span>
                        </p>
                    </div>
                    <button
                        type="button"
                        @click="inspectInvoice = null"
                        class="p-1.5 rounded-lg text-slate-400 hover:text-slate-700 hover:bg-slate-100 cursor-pointer"
                    >
                        <svg class="w-5 h-5" fill="none" viewBox="0 0 24 24" stroke="currentColor" stroke-width="2">
                            <path stroke-linecap="round" stroke-linejoin="round" d="M6 18L18 6M6 6l12 12" />
                        </svg>
                    </button>
                </div>

                <!-- Status Alert Banner -->
                <div
                    v-if="isPending(inspectInvoice)"
                    class="rounded-xl bg-amber-50 border border-amber-200 px-4 py-3 text-xs text-amber-900 flex items-start gap-2.5"
                >
                    <svg class="w-4 h-4 text-amber-600 shrink-0 mt-0.5" fill="none" viewBox="0 0 24 24" stroke="currentColor" stroke-width="2">
                        <path stroke-linecap="round" stroke-linejoin="round" d="M12 8v4l3 3m6-3a9 9 0 11-18 0 9 9 0 0118 0z" />
                    </svg>
                    <div>
                        <span class="font-bold">Awaiting Approval:</span> Stock has <strong>not</strong> been deducted from
                        <strong>{{ inspectInvoice.from_warehouse?.name }}</strong> or added to
                        <strong>{{ inspectInvoice.to_warehouse?.name }}</strong> yet. Approving will post the stock immediately.
                    </div>
                </div>
                <div
                    v-else-if="getNormalizedStatus(inspectInvoice) === 'rejected'"
                    class="rounded-xl bg-rose-50 border border-rose-200 px-4 py-3 text-xs text-rose-900"
                >
                    <div class="font-bold">Rejected — No stock was added or moved.</div>
                    <div v-if="inspectInvoice.rejection_reason" class="mt-0.5">
                        Reason: {{ inspectInvoice.rejection_reason }}
                        <span v-if="inspectInvoice.rejecter?.name"> (by {{ inspectInvoice.rejecter.name }})</span>
                    </div>
                </div>
                <div
                    v-else
                    class="rounded-xl bg-emerald-50 border border-emerald-200 px-4 py-3 text-xs text-emerald-900"
                >
                    <span class="font-bold">Approved &amp; Stock Posted</span>
                    <span v-if="inspectInvoice.approver?.name"> by {{ inspectInvoice.approver.name }}</span>
                    <span v-if="inspectInvoice.approved_at"> on {{ formatDate(inspectInvoice.approved_at) }}</span>.
                </div>

                <!-- Route Cards -->
                <div class="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    <div class="p-3.5 rounded-xl bg-slate-50 border border-slate-200">
                        <div class="text-[10px] font-extrabold uppercase tracking-wider text-slate-500">
                            From ({{ inspectInvoice.direction === 'branch_to_warehouse' ? 'Branch / Shop' : 'Main Warehouse' }})
                        </div>
                        <div class="text-sm font-extrabold text-slate-900 mt-1">{{ inspectInvoice.from_warehouse?.name || '—' }}</div>
                        <div class="text-[11px] text-slate-500">Code: {{ inspectInvoice.from_warehouse?.code || 'N/A' }}</div>
                    </div>
                    <div class="p-3.5 rounded-xl bg-indigo-50/60 border border-indigo-200">
                        <div class="text-[10px] font-extrabold uppercase tracking-wider text-indigo-700">
                            To ({{ inspectInvoice.direction === 'branch_to_warehouse' ? 'Main Warehouse' : 'Branch / Shop' }})
                        </div>
                        <div class="text-sm font-extrabold text-slate-900 mt-1">{{ inspectInvoice.to_warehouse?.name || '—' }}</div>
                        <div class="text-[11px] text-slate-500">Code: {{ inspectInvoice.to_warehouse?.code || 'N/A' }}</div>
                    </div>
                </div>

                <!-- Items Table -->
                <div class="border border-slate-200 rounded-xl overflow-hidden">
                    <div class="overflow-x-auto max-h-72">
                        <table class="w-full text-left border-collapse text-xs">
                            <thead>
                                <tr class="bg-slate-50 border-b border-slate-200 text-[10px] font-extrabold uppercase text-slate-500">
                                    <th class="px-3 py-2.5 text-center w-10">#</th>
                                    <th class="px-3 py-2.5">Item / Size SL / Style</th>
                                    <th class="px-3 py-2.5 text-center">Qty</th>
                                    <th class="px-3 py-2.5 text-right">Cost Rate</th>
                                    <th class="px-3 py-2.5 text-right">Sale Rate</th>
                                    <th class="px-3 py-2.5 text-right">Cost Total</th>
                                    <th class="px-3 py-2.5 text-right">Retail Total</th>
                                </tr>
                            </thead>
                            <tbody class="divide-y divide-slate-100">
                                <tr v-for="(it, idx) in inspectInvoice.items || []" :key="idx">
                                    <td class="px-3 py-2 text-center text-slate-400">{{ idx + 1 }}</td>
                                    <td class="px-3 py-2">
                                        <div class="font-bold text-slate-900">{{ formatItemLabel(it) }}</div>
                                        <div class="text-[10px] font-mono text-slate-400">
                                            {{ it.barcode ? `Barcode: ${it.barcode}` : '' }}{{ it.barcode && it.sku ? ' • ' : '' }}{{ it.sku ? `SKU: ${it.sku}` : '' }}
                                        </div>
                                    </td>
                                    <td class="px-3 py-2 text-center font-mono font-black text-slate-900">{{ formatQty(it.quantity) }}</td>
                                    <td class="px-3 py-2 text-right font-mono"><CurrencyDisplay :amount="it.unit_cost || 0" /></td>
                                    <td class="px-3 py-2 text-right font-mono"><CurrencyDisplay :amount="it.unit_price || 0" /></td>
                                    <td class="px-3 py-2 text-right font-mono font-bold"><CurrencyDisplay :amount="it.total_cost || 0" /></td>
                                    <td class="px-3 py-2 text-right font-mono font-bold text-indigo-700"><CurrencyDisplay :amount="it.total_retail || 0" /></td>
                                </tr>
                            </tbody>
                            <tfoot>
                                <tr class="bg-slate-50 border-t-2 border-slate-200 font-extrabold text-slate-900">
                                    <td colspan="2" class="px-3 py-2.5 text-right">TOTAL ({{ (inspectInvoice.items || []).length }} item(s))</td>
                                    <td class="px-3 py-2.5 text-center font-mono">{{ formatQty(inspectInvoice.total_quantity) }}</td>
                                    <td colspan="2"></td>
                                    <td class="px-3 py-2.5 text-right font-mono"><CurrencyDisplay :amount="inspectInvoice.total_cost_value || 0" /></td>
                                    <td class="px-3 py-2.5 text-right font-mono text-indigo-700"><CurrencyDisplay :amount="inspectInvoice.total_retail_value || 0" /></td>
                                </tr>
                            </tfoot>
                        </table>
                    </div>
                </div>

                <div v-if="inspectInvoice.notes" class="text-xs text-slate-600 bg-slate-50 border border-slate-200 rounded-xl px-3.5 py-2.5">
                    <span class="font-bold text-slate-800">Notes:</span> {{ inspectInvoice.notes }}
                </div>

                <!-- Modal Footer Actions -->
                <div class="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-slate-100">
                    <a
                        :href="getInvoicePrintUrl(inspectInvoice, true)"
                        target="_blank"
                        rel="noopener"
                        class="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-white hover:bg-slate-50 border border-slate-200 text-slate-700 text-xs font-bold transition"
                    >
                        <svg class="w-4 h-4" fill="none" viewBox="0 0 24 24" stroke="currentColor" stroke-width="2">
                            <path stroke-linecap="round" stroke-linejoin="round" d="M17 17h2a2 2 0 002-2v-4a2 2 0 00-2-2H5a2 2 0 00-2 2v4a2 2 0 002 2h2m2 4h6a2 2 0 002-2v-4a2 2 0 00-2-2H9a2 2 0 00-2 2v4a2 2 0 002 2zm8-12V5a2 2 0 00-2-2H9a2 2 0 00-2 2v4h10z" />
                        </svg>
                        <span>Print Invoice</span>
                    </a>

                    <div class="flex items-center gap-2">
                        <template v-if="isPending(inspectInvoice)">
                            <button
                                type="button"
                                @click="openReject(inspectInvoice)"
                                class="px-4 py-2 rounded-xl bg-rose-50 hover:bg-rose-100 text-rose-700 border border-rose-200 text-xs font-bold transition cursor-pointer"
                            >
                                Reject Transfer
                            </button>
                            <button
                                type="button"
                                @click="openApprove(inspectInvoice)"
                                class="px-4 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-bold shadow-xs transition cursor-pointer"
                            >
                                Approve &amp; Add to Stock
                            </button>
                        </template>
                        <button
                            type="button"
                            @click="inspectInvoice = null"
                            class="px-4 py-2 rounded-xl bg-slate-100 hover:bg-slate-200 text-slate-700 text-xs font-bold transition cursor-pointer"
                        >
                            Close
                        </button>
                    </div>
                </div>
            </div>
        </Modal>

        <!-- Approve / Reject Confirmation Modal -->
        <Modal :show="Boolean(decisionModal)" maxWidth="md" @close="decisionModal = null">
            <div v-if="decisionModal" class="p-5 sm:p-6 space-y-4">
                <div class="flex items-start gap-3">
                    <div
                        class="w-10 h-10 rounded-xl flex items-center justify-center shrink-0"
                        :class="
                            decisionModal.mode === 'approve'
                                ? 'bg-emerald-100 text-emerald-700'
                                : 'bg-rose-100 text-rose-700'
                        "
                    >
                        <svg v-if="decisionModal.mode === 'approve'" class="w-5 h-5" fill="none" viewBox="0 0 24 24" stroke="currentColor" stroke-width="2.2">
                            <path stroke-linecap="round" stroke-linejoin="round" d="M5 13l4 4L19 7" />
                        </svg>
                        <svg v-else class="w-5 h-5" fill="none" viewBox="0 0 24 24" stroke="currentColor" stroke-width="2.2">
                            <path stroke-linecap="round" stroke-linejoin="round" d="M6 18L18 6M6 6l12 12" />
                        </svg>
                    </div>
                    <div>
                        <h3 class="text-base font-extrabold text-slate-900">
                            {{ decisionModal.mode === 'approve' ? 'Approve Stock Transfer?' : 'Reject Stock Transfer?' }}
                        </h3>
                        <p class="text-xs text-slate-500 mt-1">
                            Invoice <strong class="font-mono text-slate-800">{{ decisionModal.invoice.invoice_no }}</strong> &bull;
                            <strong>{{ formatQty(decisionModal.invoice.total_quantity) }}</strong> unit(s)
                            ({{ decisionModal.invoice.from_warehouse?.name }} &rarr; {{ decisionModal.invoice.to_warehouse?.name }})
                        </p>
                    </div>
                </div>

                <div
                    v-if="decisionModal.mode === 'approve'"
                    class="rounded-xl bg-emerald-50 border border-emerald-200 p-3.5 text-xs text-emerald-900 space-y-1"
                >
                    <p class="font-bold">Confirming Approval will immediately:</p>
                    <ul class="list-disc pl-4 space-y-0.5 text-[11.5px]">
                        <li>Deduct <strong>{{ formatQty(decisionModal.invoice.total_quantity) }}</strong> unit(s) from <strong>{{ decisionModal.invoice.from_warehouse?.name }}</strong></li>
                        <li>Add <strong>{{ formatQty(decisionModal.invoice.total_quantity) }}</strong> unit(s) to <strong>{{ decisionModal.invoice.to_warehouse?.name }}</strong> stock</li>
                        <li>Post transfer audit movements linked to <strong>{{ decisionModal.invoice.invoice_no }}</strong></li>
                    </ul>
                </div>

                <div v-else class="space-y-3">
                    <div class="rounded-xl bg-rose-50 border border-rose-200 p-3 text-xs text-rose-900">
                        Rejecting this transfer will <strong>NOT</strong> deduct or add any stock. Any reserved Purchase Voucher quantities will immediately become available again.
                    </div>
                    <div>
                        <label class="block text-xs font-bold text-slate-700 mb-1">Rejection Reason (optional)</label>
                        <textarea
                            v-model="rejectionReason"
                            rows="3"
                            placeholder="e.g., Wrong branch selected, quantity mismatch, or cancelled dispatch..."
                            class="w-full rounded-xl border border-slate-200 text-xs p-2.5 focus:border-rose-500 focus:ring-1 focus:ring-rose-200"
                        ></textarea>
                    </div>
                </div>

                <div class="flex items-center justify-end gap-2 pt-2 border-t border-slate-100">
                    <button
                        type="button"
                        :disabled="isProcessing"
                        @click="decisionModal = null"
                        class="px-4 py-2 rounded-xl bg-slate-100 hover:bg-slate-200 text-slate-700 text-xs font-bold transition cursor-pointer"
                    >
                        Cancel
                    </button>
                    <button
                        type="button"
                        :disabled="isProcessing"
                        @click="confirmDecision"
                        class="px-4 py-2 rounded-xl text-white text-xs font-bold shadow-xs transition cursor-pointer disabled:opacity-60"
                        :class="
                            decisionModal.mode === 'approve'
                                ? 'bg-emerald-600 hover:bg-emerald-700'
                                : 'bg-rose-600 hover:bg-rose-700'
                        "
                    >
                        {{
                            isProcessing
                                ? 'Processing...'
                                : decisionModal.mode === 'approve'
                                  ? 'Confirm & Post Stock'
                                  : 'Confirm Rejection'
                        }}
                    </button>
                </div>
            </div>
        </Modal>
    </AppLayout>
</template>
