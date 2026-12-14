<script setup>
import { ref, computed } from 'vue';
import { Head, Link, router } from '@inertiajs/vue3';
import AppLayout from '@/Layouts/AppLayout.vue';
import Modal from '@/Components/Modal.vue';
import StatusBadge from '@/Components/StatusBadge.vue';
import CurrencyDisplay from '@/Components/CurrencyDisplay.vue';
import { formatDate } from '@/Utils/date';

const props = defineProps({
    vouchers: Object,
    suppliers: Array,
    warehouses: Array,
    counts: Object,
    metrics: Object,
    filters: Object,
    printToken: {
        type: String,
        default: '',
    },
});

const activeTab = ref(props.filters?.tab || 'pending_approval');
const search = ref(props.filters?.search || '');
const supplierId = ref(props.filters?.supplier_id || '');
const warehouseId = ref(props.filters?.warehouse_id || '');

const tabs = computed(() => [
    { key: 'pending_approval', label: 'Pending Approval', count: props.counts?.pending_approval || 0 },
    { key: 'draft', label: 'Drafts', count: props.counts?.draft || 0 },
    { key: 'approved', label: 'Approved & Stocked', count: props.counts?.approved || 0 },
    { key: 'rejected', label: 'Rejected', count: props.counts?.rejected || 0 },
    { key: 'all', label: 'All Vouchers', count: props.counts?.all || 0 },
]);

function applyFilters(nextTab = null) {
    if (nextTab !== null) activeTab.value = nextTab;
    const params = { tab: activeTab.value };
    if (search.value.trim()) params.search = search.value.trim();
    if (supplierId.value) params.supplier_id = supplierId.value;
    if (warehouseId.value) params.warehouse_id = warehouseId.value;
    router.get(route('purchases.pending-approvals'), params, {
        preserveState: true,
        replace: true,
    });
}

function resetFilters() {
    search.value = '';
    supplierId.value = '';
    warehouseId.value = '';
    applyFilters(activeTab.value);
}

function getVoucherPdfUrl(id) {
    const base = route('purchases.pdf', id);
    return props.printToken ? `${base}?pt=${encodeURIComponent(props.printToken)}` : base;
}

function totalQtyFor(voucher) {
    return (voucher?.items || []).reduce((sum, it) => sum + Number(it.quantity || 0), 0);
}

function canApproveOrReject(voucher) {
    if (!voucher) return false;
    const s = String(voucher.status || '').toLowerCase();
    return s === 'pending_approval' || s === 'draft';
}

// Inspection Modal
const inspectVoucher = ref(null);

function openInspect(voucher) {
    inspectVoucher.value = voucher;
}

// Approve / Reject Confirmation Modal
const decisionModal = ref(null); // { mode: 'approve' | 'reject', voucher }
const rejectionReason = ref('');
const isProcessing = ref(false);

function openApprove(voucher) {
    inspectVoucher.value = null;
    rejectionReason.value = '';
    decisionModal.value = { mode: 'approve', voucher };
}

function openReject(voucher) {
    inspectVoucher.value = null;
    rejectionReason.value = '';
    decisionModal.value = { mode: 'reject', voucher };
}

function confirmDecision() {
    if (!decisionModal.value) return;
    const { mode, voucher } = decisionModal.value;
    isProcessing.value = true;
    const routeName = mode === 'approve' ? 'purchases.approve' : 'purchases.reject';
    const payload =
        mode === 'reject'
            ? { reason: rejectionReason.value.trim(), redirect_to: '/purchases/pending-approvals' }
            : { redirect_to: '/purchases/pending-approvals' };

    router.post(route(routeName, voucher.id), payload, {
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
        <Head title="Purchase Pending Approval" />

        <template #header>
            <div class="flex items-center justify-between gap-3 w-full">
                <div class="min-w-0">
                    <h1 class="text-base sm:text-lg md:text-xl font-extrabold text-slate-900 tracking-tight truncate">
                        Purchase Pending Approval
                    </h1>
                </div>
                <Link
                    :href="route('purchases.invoices.create')"
                    class="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-slate-900 hover:bg-slate-800 text-white text-xs font-bold shadow-xs transition shrink-0"
                >
                    <svg class="w-4 h-4" fill="none" viewBox="0 0 24 24" stroke="currentColor" stroke-width="2">
                        <path stroke-linecap="round" stroke-linejoin="round" d="M12 4v16m8-8H4" />
                    </svg>
                    <span>New Purchase Entry</span>
                </Link>
            </div>
        </template>

        <div class="space-y-5">
            <!-- KPI Strip -->
            <div class="grid grid-cols-2 lg:grid-cols-4 gap-3 sm:gap-4">
                <div class="bg-white p-4 sm:p-5 rounded-2xl border border-amber-200/80 shadow-xs">
                    <span class="text-[10px] sm:text-xs font-bold uppercase tracking-wider text-amber-700">
                        Awaiting Approval
                    </span>
                    <div class="text-xl sm:text-2xl font-black text-amber-600 mt-1.5 font-mono tabular-nums">
                        {{ metrics?.pending_count || 0 }}
                    </div>
                    <p class="text-[11px] text-slate-500 mt-1">Stock held until approved</p>
                </div>

                <div class="bg-white p-4 sm:p-5 rounded-2xl border border-slate-200/80 shadow-xs">
                    <span class="text-[10px] sm:text-xs font-bold uppercase tracking-wider text-slate-400">
                        Pending Stock Qty
                    </span>
                    <div class="text-xl sm:text-2xl font-black text-slate-900 mt-1.5 font-mono tabular-nums">
                        {{ Number(metrics?.pending_qty || 0).toLocaleString('en-US', { maximumFractionDigits: 2 }) }}
                    </div>
                    <p class="text-[11px] text-slate-500 mt-1">Units waiting for warehouse</p>
                </div>

                <div class="bg-white p-4 sm:p-5 rounded-2xl border border-slate-200/80 shadow-xs">
                    <span class="text-[10px] sm:text-xs font-bold uppercase tracking-wider text-slate-400">
                        Pending Voucher Value
                    </span>
                    <div class="text-xl sm:text-2xl font-black text-indigo-600 mt-1.5 font-mono tabular-nums">
                        <CurrencyDisplay :amount="metrics?.pending_value || 0" />
                    </div>
                    <p class="text-[11px] text-slate-500 mt-1">Unposted purchase total</p>
                </div>

                <div class="bg-white p-4 sm:p-5 rounded-2xl border border-emerald-200/80 shadow-xs">
                    <span class="text-[10px] sm:text-xs font-bold uppercase tracking-wider text-emerald-700">
                        Approved &amp; Stocked
                    </span>
                    <div class="text-xl sm:text-2xl font-black text-emerald-600 mt-1.5 font-mono tabular-nums">
                        {{ metrics?.approved_count || 0 }}
                    </div>
                    <p class="text-[11px] text-slate-500 mt-1">Committed to database</p>
                </div>
            </div>

            <!-- Tabs + Filters Card -->
            <div class="bg-white rounded-2xl border border-slate-200/80 shadow-xs p-3.5 sm:p-4 space-y-3.5">
                <div class="flex flex-wrap items-center gap-1.5 border-b border-slate-100 pb-3">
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

                <div class="flex flex-wrap items-center gap-2.5">
                    <div class="relative flex-1 min-w-[180px] max-w-md">
                        <input
                            v-model="search"
                            type="text"
                            @keyup.enter="applyFilters()"
                            placeholder="Search Voucher # (PV-...), Challan #, Supplier, Item..."
                            class="w-full pl-9 pr-3 py-2 rounded-xl text-xs border border-slate-200 focus:border-indigo-500 focus:ring-1 focus:ring-indigo-100"
                        />
                        <svg class="w-4 h-4 text-slate-400 absolute left-3 top-2.5" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                            <path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M21 21l-6-6m2-5a7 7 0 11-14 0 7 7 0 0114 0z" />
                        </svg>
                    </div>

                    <select
                        v-model="supplierId"
                        @change="applyFilters()"
                        class="pl-3 pr-8 py-2 rounded-xl border border-slate-200 text-xs text-slate-700 focus:border-indigo-500"
                    >
                        <option value="">All Suppliers</option>
                        <option v-for="s in suppliers" :key="s.id" :value="s.id">{{ s.name }}</option>
                    </select>

                    <select
                        v-model="warehouseId"
                        @change="applyFilters()"
                        class="pl-3 pr-8 py-2 rounded-xl border border-slate-200 text-xs text-slate-700 focus:border-indigo-500"
                    >
                        <option value="">All Warehouses</option>
                        <option v-for="w in warehouses" :key="w.id" :value="w.id">{{ w.name }}</option>
                    </select>

                    <button
                        v-if="search || supplierId || warehouseId"
                        type="button"
                        @click="resetFilters"
                        class="px-2.5 py-2 text-xs font-semibold text-indigo-600 hover:text-indigo-800 cursor-pointer"
                    >
                        Reset
                    </button>
                </div>
            </div>

            <!-- Vouchers Table -->
            <div class="bg-white rounded-2xl border border-slate-200/80 shadow-xs overflow-hidden">
                <div class="overflow-x-auto custom-scrollbar">
                    <table class="w-full text-left text-xs min-w-[860px]">
                        <thead>
                            <tr class="bg-slate-50/90 border-b border-slate-200 text-slate-500 uppercase text-[10px] font-bold">
                                <th class="py-3 px-4">Voucher # &amp; Challan</th>
                                <th class="py-3 px-4">Supplier / Vendor</th>
                                <th class="py-3 px-4">Warehouse Hub</th>
                                <th class="py-3 px-4">Date &amp; Entry By</th>
                                <th class="py-3 px-4 text-right">Items / Qty</th>
                                <th class="py-3 px-4 text-right">Net Total</th>
                                <th class="py-3 px-4 text-center">Status</th>
                                <th class="py-3 px-4 text-right">Approval Action</th>
                            </tr>
                        </thead>
                        <tbody class="divide-y divide-slate-100">
                            <tr
                                v-for="v in vouchers?.data || []"
                                :key="v.id"
                                class="hover:bg-slate-50/70 transition-colors"
                            >
                                <td class="py-3.5 px-4 whitespace-nowrap">
                                    <button
                                        type="button"
                                        @click="openInspect(v)"
                                        class="font-mono font-bold text-indigo-600 hover:text-indigo-900 hover:underline cursor-pointer text-left"
                                    >
                                        {{ v.voucher_no || v.po_number || v.order_number }}
                                    </button>
                                    <div v-if="v.supplier_invoice_number" class="text-[10.5px] text-slate-500 font-mono mt-0.5">
                                        Challan: {{ v.supplier_invoice_number }}
                                    </div>
                                </td>

                                <td class="py-3.5 px-4">
                                    <div class="font-bold text-slate-800 max-w-[200px] truncate" :title="v.supplier?.name">
                                        {{ v.supplier?.name || 'Supplier' }}
                                    </div>
                                    <div class="text-[10.5px] text-slate-400 font-mono">
                                        {{ v.supplier?.phone || '—' }}
                                    </div>
                                </td>

                                <td class="py-3.5 px-4 whitespace-nowrap font-medium text-slate-700">
                                    {{ v.warehouse?.name || 'Main Warehouse' }}
                                </td>

                                <td class="py-3.5 px-4 whitespace-nowrap">
                                    <div class="font-medium text-slate-700">{{ formatDate(v.order_date) }}</div>
                                    <div class="text-[10.5px] text-slate-400">
                                        {{ v.submitted_by_name || 'Operator' }}
                                    </div>
                                </td>

                                <td class="py-3.5 px-4 text-right whitespace-nowrap font-mono">
                                    <div class="font-bold text-slate-800">{{ totalQtyFor(v) }} units</div>
                                    <div class="text-[10.5px] text-slate-400">
                                        {{ v.items?.length || 0 }} {{ (v.items?.length || 0) === 1 ? 'item' : 'items' }}
                                    </div>
                                </td>

                                <td class="py-3.5 px-4 text-right whitespace-nowrap font-mono">
                                    <div class="font-bold text-slate-900">
                                        <CurrencyDisplay :amount="v.total_amount" />
                                    </div>
                                    <div v-if="Number(v.due_amount || 0) > 0" class="text-[10.5px] text-rose-600 font-semibold">
                                        Due: <CurrencyDisplay :amount="v.due_amount" />
                                    </div>
                                </td>

                                <td class="py-3.5 px-4 text-center whitespace-nowrap">
                                    <StatusBadge :status="v.status" />
                                    <div v-if="v.status === 'received' && v.approved_by_name" class="text-[10px] text-emerald-700 mt-0.5">
                                        by {{ v.approved_by_name }}
                                    </div>
                                    <div v-if="v.status === 'rejected' && v.rejection_reason" class="text-[10px] text-rose-600 mt-0.5 max-w-[140px] truncate mx-auto" :title="v.rejection_reason">
                                        {{ v.rejection_reason }}
                                    </div>
                                </td>

                                <td class="py-3.5 px-4 text-right whitespace-nowrap">
                                    <div class="inline-flex items-center justify-end gap-1.5">
                                        <button
                                            type="button"
                                            @click="openInspect(v)"
                                            class="px-2.5 py-1.5 rounded-lg text-[11px] font-semibold text-slate-700 bg-slate-100 hover:bg-slate-200 transition cursor-pointer"
                                        >
                                            Review
                                        </button>

                                        <button
                                            v-if="canApproveOrReject(v)"
                                            type="button"
                                            @click="openApprove(v)"
                                            class="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg text-[11px] font-bold text-white bg-emerald-600 hover:bg-emerald-700 shadow-xs transition cursor-pointer"
                                        >
                                            <svg class="w-3.5 h-3.5" fill="none" viewBox="0 0 24 24" stroke="currentColor" stroke-width="2.5">
                                                <path stroke-linecap="round" stroke-linejoin="round" d="M5 13l4 4L19 7" />
                                            </svg>
                                            <span>Approve</span>
                                        </button>

                                        <button
                                            v-if="canApproveOrReject(v)"
                                            type="button"
                                            @click="openReject(v)"
                                            class="px-2.5 py-1.5 rounded-lg text-[11px] font-bold text-rose-700 bg-rose-50 hover:bg-rose-100 border border-rose-200 transition cursor-pointer"
                                        >
                                            Reject
                                        </button>

                                        <a
                                            :href="getVoucherPdfUrl(v.id)"
                                            target="_blank"
                                            class="px-2.5 py-1.5 rounded-lg text-[11px] font-semibold text-slate-600 bg-white border border-slate-200 hover:bg-slate-50 transition"
                                            title="Print Voucher"
                                        >
                                            Print
                                        </a>
                                    </div>
                                </td>
                            </tr>

                            <tr v-if="!vouchers?.data || vouchers.data.length === 0">
                                <td colspan="8" class="py-16 text-center text-slate-400">
                                    <div class="text-sm font-semibold text-slate-600">
                                        {{
                                            activeTab === 'pending_approval'
                                                ? 'No purchase vouchers waiting for approval.'
                                                : 'No purchase vouchers found in this tab.'
                                        }}
                                    </div>
                                    <p class="text-xs text-slate-400 mt-1">
                                        New Purchase Entries submitted by staff will appear here for review before updating warehouse stock.
                                    </p>
                                </td>
                            </tr>
                        </tbody>
                    </table>
                </div>

                <!-- Pagination -->
                <div
                    v-if="vouchers?.links && vouchers.links.length > 3"
                    class="px-4 py-3 bg-slate-50 border-t border-slate-100 flex items-center justify-between"
                >
                    <span class="text-xs text-slate-500">
                        Showing {{ vouchers.from }} to {{ vouchers.to }} of {{ vouchers.total }} vouchers
                    </span>
                    <div class="flex items-center gap-1">
                        <Link
                            v-for="(link, i) in vouchers.links"
                            :key="i"
                            :href="link.url || '#'"
                            v-html="link.label"
                            class="px-2.5 py-1 rounded-lg text-xs font-semibold transition-all"
                            :class="
                                link.active
                                    ? 'bg-slate-900 text-white'
                                    : link.url
                                      ? 'text-slate-600 hover:bg-slate-200'
                                      : 'text-slate-300 cursor-not-allowed'
                            "
                        />
                    </div>
                </div>
            </div>
        </div>

        <!-- Voucher Inspection Modal -->
        <Modal :show="!!inspectVoucher" max-width="4xl" @close="inspectVoucher = null">
            <div v-if="inspectVoucher" class="p-6 space-y-5">
                <div class="flex flex-wrap items-start justify-between gap-3 pb-4 border-b border-slate-200">
                    <div>
                        <div class="flex items-center gap-2.5">
                            <h2 class="text-base font-extrabold text-slate-900 font-mono">
                                {{ inspectVoucher.voucher_no || inspectVoucher.order_number }}
                            </h2>
                            <StatusBadge :status="inspectVoucher.status" />
                        </div>
                        <p class="text-xs text-slate-500 mt-1">
                            Supplier: <strong class="text-slate-800">{{ inspectVoucher.supplier?.name || 'Supplier' }}</strong>
                            · Warehouse: <strong class="text-slate-800">{{ inspectVoucher.warehouse?.name || 'Main Warehouse' }}</strong>
                            <span v-if="inspectVoucher.supplier_invoice_number"> · Challan: <strong class="font-mono text-slate-800">{{ inspectVoucher.supplier_invoice_number }}</strong></span>
                        </p>
                    </div>
                    <button
                        type="button"
                        @click="inspectVoucher = null"
                        class="text-slate-400 hover:text-slate-600 text-sm cursor-pointer"
                    >
                        ✕
                    </button>
                </div>

                <!-- Approval Status Banner -->
                <div
                    v-if="canApproveOrReject(inspectVoucher)"
                    class="px-4 py-2.5 rounded-xl bg-amber-50 border border-amber-200 text-xs text-amber-900"
                >
                    <strong>Not Yet in Warehouse Stock:</strong> Verify the items, quantities, and unit costs below. Clicking <strong>Approve &amp; Update Stock</strong> will save these items directly to <strong>{{ inspectVoucher.warehouse?.name || 'Warehouse' }}</strong> and update Product Database &amp; Supplier Due.
                </div>

                <!-- Line Items Table -->
                <div class="border border-slate-200 rounded-xl overflow-hidden">
                    <div class="overflow-x-auto max-h-80">
                        <table class="w-full text-left text-xs">
                            <thead class="bg-slate-900 text-slate-100 text-[10px] uppercase tracking-wider sticky top-0">
                                <tr>
                                    <th class="py-2.5 px-3 w-8">#</th>
                                    <th class="py-2.5 px-3">Item / Size SL / Style</th>
                                    <th class="py-2.5 px-3 text-right">Qty</th>
                                    <th class="py-2.5 px-3 text-right">Unit Cost</th>
                                    <th class="py-2.5 px-3 text-right">Selling Price</th>
                                    <th class="py-2.5 px-3 text-right">Sales VAT %</th>
                                    <th class="py-2.5 px-3 text-right">Line Total</th>
                                </tr>
                            </thead>
                            <tbody class="divide-y divide-slate-100">
                                <tr v-for="(it, idx) in inspectVoucher.items || []" :key="it.id || idx" class="hover:bg-slate-50">
                                    <td class="py-2.5 px-3 font-mono text-slate-400">{{ idx + 1 }}</td>
                                    <td class="py-2.5 px-3 font-semibold text-slate-900">
                                        {{ it.product?.name || 'Item' }}<span v-if="it.product?.size_style" class="text-slate-500 font-normal"> / {{ it.product.size_style }}</span>
                                    </td>
                                    <td class="py-2.5 px-3 text-right font-mono font-bold text-slate-800">
                                        {{ it.quantity }} {{ it.unit || it.product?.unit || 'PCS' }}
                                    </td>
                                    <td class="py-2.5 px-3 text-right font-mono text-slate-700">
                                        <CurrencyDisplay :amount="it.unit_cost" />
                                    </td>
                                    <td class="py-2.5 px-3 text-right font-mono text-slate-700">
                                        <CurrencyDisplay :amount="it.unit_selling_price || it.product?.selling_price || 0" />
                                    </td>
                                    <td class="py-2.5 px-3 text-right font-mono text-slate-500">
                                        {{ Number(it.tax_percent || 0) }}%
                                    </td>
                                    <td class="py-2.5 px-3 text-right font-mono font-bold text-slate-900">
                                        <CurrencyDisplay :amount="it.total_cost ?? it.line_total ?? 0" />
                                    </td>
                                </tr>
                            </tbody>
                        </table>
                    </div>
                </div>

                <!-- Summary Strip -->
                <div class="grid grid-cols-2 sm:grid-cols-4 gap-3 bg-slate-50 border border-slate-200 rounded-xl p-3.5 text-xs">
                    <div>
                        <div class="text-[10px] uppercase font-bold text-slate-400">Net Invoice Total</div>
                        <div class="font-mono font-bold text-slate-900 text-sm mt-0.5">
                            <CurrencyDisplay :amount="inspectVoucher.total_amount" />
                        </div>
                    </div>
                    <div>
                        <div class="text-[10px] uppercase font-bold text-amber-700">Supplier Previous Due</div>
                        <div class="font-mono font-bold text-amber-700 text-sm mt-0.5">
                            <CurrencyDisplay :amount="inspectVoucher.previous_due || 0" />
                        </div>
                    </div>
                    <div>
                        <div class="text-[10px] uppercase font-bold text-emerald-700">Amount Paid ({{ inspectVoucher.payment_method || 'CREDIT' }})</div>
                        <div class="font-mono font-bold text-emerald-700 text-sm mt-0.5">
                            <CurrencyDisplay :amount="inspectVoucher.paid_amount || 0" />
                        </div>
                    </div>
                    <div>
                        <div class="text-[10px] uppercase font-bold text-rose-700">Present Outstanding</div>
                        <div class="font-mono font-extrabold text-rose-600 text-sm mt-0.5">
                            <CurrencyDisplay :amount="inspectVoucher.present_outstanding_due ?? inspectVoucher.due_amount ?? 0" />
                        </div>
                    </div>
                </div>

                <!-- Footer Actions -->
                <div class="pt-3 border-t border-slate-200 flex flex-wrap items-center justify-between gap-2">
                    <a
                        :href="getVoucherPdfUrl(inspectVoucher.id)"
                        target="_blank"
                        class="px-3.5 py-2 rounded-xl text-xs font-semibold text-slate-700 bg-white border border-slate-200 hover:bg-slate-50 transition"
                    >
                        Print Modern Voucher
                    </a>
                    <div class="flex flex-wrap items-center gap-2">
                        <button
                            type="button"
                            @click="inspectVoucher = null"
                            class="px-4 py-2 rounded-xl text-xs font-semibold text-slate-600 bg-slate-100 hover:bg-slate-200 transition cursor-pointer"
                        >
                            Close
                        </button>
                        <button
                            v-if="canApproveOrReject(inspectVoucher)"
                            type="button"
                            @click="openReject(inspectVoucher)"
                            class="px-4 py-2 rounded-xl text-xs font-bold text-rose-700 bg-rose-50 hover:bg-rose-100 border border-rose-200 transition cursor-pointer"
                        >
                            Reject Voucher
                        </button>
                        <button
                            v-if="canApproveOrReject(inspectVoucher)"
                            type="button"
                            @click="openApprove(inspectVoucher)"
                            class="px-4 py-2 rounded-xl text-xs font-bold text-white bg-emerald-600 hover:bg-emerald-700 shadow-xs transition cursor-pointer"
                        >
                            Approve &amp; Update Stock
                        </button>
                    </div>
                </div>
            </div>
        </Modal>

        <!-- Approve / Reject Decision Confirmation Modal -->
        <Modal :show="!!decisionModal" max-width="lg" @close="decisionModal = null">
            <div v-if="decisionModal" class="p-6 space-y-4">
                <div class="flex items-start justify-between gap-3">
                    <div>
                        <h3 class="text-base font-extrabold text-slate-900">
                            {{
                                decisionModal.mode === 'approve'
                                    ? 'Approve Purchase Entry & Update Stock'
                                    : 'Reject Purchase Entry Voucher'
                            }}
                        </h3>
                        <p class="text-xs text-slate-500 mt-1 font-mono">
                            {{ decisionModal.voucher.voucher_no || decisionModal.voucher.order_number }} · {{ decisionModal.voucher.supplier?.name || 'Supplier' }}
                        </p>
                    </div>
                    <button type="button" @click="decisionModal = null" class="text-slate-400 hover:text-slate-600 cursor-pointer">
                        ✕
                    </button>
                </div>

                <div
                    v-if="decisionModal.mode === 'approve'"
                    class="p-3.5 rounded-xl bg-emerald-50 border border-emerald-200 text-xs text-emerald-900 space-y-1.5"
                >
                    <p>
                        Approving this voucher will immediately:
                    </p>
                    <ul class="list-disc pl-4 space-y-0.5 text-[11.5px]">
                        <li>Add <strong>{{ totalQtyFor(decisionModal.voucher) }} units</strong> ({{ decisionModal.voucher.items?.length || 0 }} items) into <strong>{{ decisionModal.voucher.warehouse?.name || 'Warehouse' }}</strong>.</li>
                        <li>Save updated product cost, selling price, and sales VAT % to the database.</li>
                        <li>Post supplier payable due and initial payment (if any) to the ledger.</li>
                    </ul>
                </div>

                <div v-else class="space-y-3">
                    <div class="p-3.5 rounded-xl bg-rose-50 border border-rose-200 text-xs text-rose-900">
                        Rejecting this voucher will block it from entering warehouse stock. No product database or supplier balance changes will occur.
                    </div>
                    <div>
                        <label class="block text-xs font-bold text-slate-700 mb-1">Rejection Reason (Optional)</label>
                        <textarea
                            v-model="rejectionReason"
                            rows="2"
                            placeholder="e.g., Quantity mismatch with physical delivery challan..."
                            class="w-full px-3 py-2 text-xs border border-slate-200 rounded-xl focus:border-rose-500 focus:outline-none resize-none"
                        ></textarea>
                    </div>
                </div>

                <div class="pt-3 border-t border-slate-100 flex items-center justify-end gap-2">
                    <button
                        type="button"
                        @click="decisionModal = null"
                        class="px-4 py-2 rounded-xl text-xs font-semibold text-slate-600 bg-slate-100 hover:bg-slate-200 transition cursor-pointer"
                    >
                        Cancel
                    </button>
                    <button
                        type="button"
                        :disabled="isProcessing"
                        @click="confirmDecision"
                        class="px-4 py-2 rounded-xl text-xs font-bold text-white shadow-xs transition disabled:opacity-50 cursor-pointer"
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
                                  ? 'Confirm Approval & Save Stock'
                                  : 'Confirm Reject'
                        }}
                    </button>
                </div>
            </div>
        </Modal>
    </AppLayout>
</template>
