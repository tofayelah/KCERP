<script setup>
import { ref, computed, watch } from 'vue';
import { Head, Link, router } from '@inertiajs/vue3';
import { jsPDF } from 'jspdf';
import autoTable from 'jspdf-autotable';
import AppLayout from '@/Layouts/AppLayout.vue';
import { formatDate } from '@/Utils/date';

const props = defineProps({
    report: {
        type: Object,
        default: () => ({
            summary: {},
            registerRows: [],
            itemRows: [],
            supplierRows: [],
        }),
    },
    suppliers: { type: Array, default: () => [] },
    warehouses: { type: Array, default: () => [] },
    filters: { type: Object, default: () => ({}) },
    company: {
        type: Object,
        default: () => ({
            name: 'RetailCore',
            legal_name: 'RetailCore',
            address: '',
            phone: '',
            email: '',
            bin_number: '',
            currency_symbol: '৳',
        }),
    },
    generatedAt: { type: String, default: '' },
    printToken: { type: String, default: '' },
});

const currencySymbol = computed(() => props.company?.currency_symbol || '৳');
const summary = computed(() => props.report?.summary || {});
const registerRows = computed(() => props.report?.registerRows || []);
const itemRows = computed(() => props.report?.itemRows || []);
const supplierRows = computed(() => props.report?.supplierRows || []);

// Interactive View & Filter State
const activeView = ref(props.filters?.view || 'register'); // 'register' | 'items' | 'suppliers'
const fromDate = ref(props.filters?.from_date || '');
const toDate = ref(props.filters?.to_date || '');
const docType = ref(props.filters?.doc_type || 'all');
const supplierId = ref(props.filters?.supplier_id || '');
const warehouseId = ref(props.filters?.warehouse_id || '');
const paymentStatus = ref(props.filters?.payment_status || 'all');
const search = ref(props.filters?.search || '');
const isExportingPdf = ref(false);

watch(
    () => props.filters,
    (f) => {
        if (!f) return;
        activeView.value = f.view || 'register';
        fromDate.value = f.from_date || '';
        toDate.value = f.to_date || '';
        docType.value = f.doc_type || 'all';
        supplierId.value = f.supplier_id || '';
        warehouseId.value = f.warehouse_id || '';
        paymentStatus.value = f.payment_status || 'all';
        search.value = f.search || '';
    },
    { deep: true }
);

const viewTabs = [
    { key: 'register', label: 'Purchase Register', subtitle: 'Voucher-by-voucher list of all Purchase Entries (PV) and Purchase Orders (PO)' },
    { key: 'items', label: 'Item-Wise Summary', subtitle: 'Aggregated quantities, average unit cost, and total procurement spend per product' },
    { key: 'suppliers', label: 'Supplier-Wise Summary', subtitle: 'Total procurement volume, payments, dues, and spend share by supplier' },
];

const currentTabMeta = computed(() => viewTabs.find((t) => t.key === activeView.value) || viewTabs[0]);

function fmtMoney(val) {
    const num = Number(val || 0);
    return `${currencySymbol.value}${num.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
}

function fmtNum(val) {
    const num = Number(val || 0);
    return num.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
}

function buildQueryParams() {
    return {
        view: activeView.value !== 'register' ? activeView.value : undefined,
        from_date: fromDate.value || undefined,
        to_date: toDate.value || undefined,
        doc_type: docType.value !== 'all' ? docType.value : undefined,
        supplier_id: supplierId.value || undefined,
        warehouse_id: warehouseId.value || undefined,
        payment_status: paymentStatus.value !== 'all' ? paymentStatus.value : undefined,
        search: search.value.trim() || undefined,
    };
}

let searchDebounce = null;

function applyFilters() {
    router.get(route('purchases.reports.index'), buildQueryParams(), {
        preserveState: true,
        preserveScroll: true,
        replace: true,
    });
}

function debouncedSearch() {
    clearTimeout(searchDebounce);
    searchDebounce = setTimeout(applyFilters, 260);
}

function selectView(viewKey) {
    activeView.value = viewKey;
    applyFilters();
}

function applyDatePreset(preset) {
    const now = new Date();
    const pad = (n) => String(n).padStart(2, '0');
    const fmtIso = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;

    if (preset === 'all') {
        fromDate.value = '';
        toDate.value = '';
    } else if (preset === 'today') {
        const t = fmtIso(now);
        fromDate.value = t;
        toDate.value = t;
    } else if (preset === 'month') {
        const start = new Date(now.getFullYear(), now.getMonth(), 1);
        fromDate.value = fmtIso(start);
        toDate.value = fmtIso(now);
    } else if (preset === '30d') {
        const start = new Date(now.getTime() - 29 * 24 * 60 * 60 * 1000);
        fromDate.value = fmtIso(start);
        toDate.value = fmtIso(now);
    } else if (preset === 'year') {
        const start = new Date(now.getFullYear(), 0, 1);
        fromDate.value = fmtIso(start);
        toDate.value = fmtIso(now);
    }
    applyFilters();
}

function resetFilters() {
    fromDate.value = '';
    toDate.value = '';
    docType.value = 'all';
    supplierId.value = '';
    warehouseId.value = '';
    paymentStatus.value = 'all';
    search.value = '';
    applyFilters();
}

const hasActiveFilters = computed(
    () =>
        Boolean(fromDate.value || toDate.value || supplierId.value || warehouseId.value || search.value.trim()) ||
        docType.value !== 'all' ||
        paymentStatus.value !== 'all'
);

const printReportUrl = computed(() => {
    const params = new URLSearchParams();
    params.set('view', activeView.value);
    if (fromDate.value) params.set('from_date', fromDate.value);
    if (toDate.value) params.set('to_date', toDate.value);
    if (docType.value !== 'all') params.set('doc_type', docType.value);
    if (supplierId.value) params.set('supplier_id', supplierId.value);
    if (warehouseId.value) params.set('warehouse_id', warehouseId.value);
    if (paymentStatus.value !== 'all') params.set('payment_status', paymentStatus.value);
    if (search.value.trim()) params.set('search', search.value.trim());
    if (props.printToken) params.set('pt', props.printToken);
    return `${route('purchases.reports.print')}?${params.toString()}`;
});

function getVoucherPdfUrl(id) {
    const base = route('purchases.pdf', id);
    return props.printToken ? `${base}?pt=${encodeURIComponent(props.printToken)}` : base;
}

// =========================================================================
// CSV EXPORT
// =========================================================================
function escapeCsv(val) {
    const s = String(val ?? '');
    return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

function exportCsv() {
    let headers = [];
    let rows = [];
    let fileSuffix = activeView.value;

    if (activeView.value === 'items') {
        headers = ['#', 'Item', 'Size SL / Style', 'SKU', 'Barcode', 'Category', 'Vouchers', 'Total Qty', 'Unit', 'Avg Unit Cost', 'Discount', 'Total Purchase Cost', 'Retail Price', 'Est Margin %'];
        rows = itemRows.value.map((r, i) => [
            i + 1,
            r.name,
            r.size_style || '',
            r.sku,
            r.barcode,
            r.category_name,
            r.voucher_count,
            r.total_qty,
            r.unit,
            r.avg_unit_cost.toFixed(2),
            r.total_discount.toFixed(2),
            r.total_cost.toFixed(2),
            r.current_retail.toFixed(2),
            `${r.est_margin_percent.toFixed(1)}%`,
        ]);
    } else if (activeView.value === 'suppliers') {
        headers = ['#', 'Supplier', 'Phone', 'Vouchers', 'Total Qty', 'Gross Purchase', 'Discount', 'Charges', 'Net Purchase', 'Paid', 'Due', 'Share %'];
        rows = supplierRows.value.map((r, i) => [
            i + 1,
            r.supplier_name,
            r.phone,
            r.voucher_count,
            r.total_qty,
            r.gross_purchase.toFixed(2),
            r.total_discount.toFixed(2),
            r.total_charges.toFixed(2),
            r.net_purchase.toFixed(2),
            r.total_paid.toFixed(2),
            r.total_due.toFixed(2),
            `${r.share_percent.toFixed(1)}%`,
        ]);
    } else {
        headers = ['#', 'Date', 'Ref No.', 'Doc Type', 'Supplier', 'Challan No.', 'Warehouse', 'Items', 'Total Qty', 'Subtotal', 'Discount', 'Charges', 'Net Total', 'Paid', 'Due', 'Payment Status'];
        rows = registerRows.value.map((r, i) => [
            i + 1,
            r.date,
            r.reference_no,
            r.doc_label,
            r.supplier_name,
            r.challan_no,
            r.warehouse_name,
            r.item_count,
            r.total_qty,
            r.subtotal.toFixed(2),
            r.discount.toFixed(2),
            r.charges.toFixed(2),
            r.net_total.toFixed(2),
            r.paid_amount.toFixed(2),
            r.due_amount.toFixed(2),
            r.payment_status.toUpperCase(),
        ]);
    }

    const csvLines = [headers.map(escapeCsv).join(','), ...rows.map((r) => r.map(escapeCsv).join(','))];
    const blob = new Blob([csvLines.join('\n')], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = `purchase-report-${fileSuffix}-${props.generatedAt || 'export'}.csv`;
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    URL.revokeObjectURL(url);
}

// =========================================================================
// DIRECT PDF DOWNLOAD (jsPDF + autoTable)
// =========================================================================
function downloadPdf() {
    isExportingPdf.value = true;
    try {
        const doc = new jsPDF({ orientation: 'landscape', unit: 'mm', format: 'a4' });
        const companyTitle = props.company?.legal_name || props.company?.name || 'Workspace';
        const periodText =
            fromDate.value || toDate.value
                ? `${fromDate.value || 'Start'} to ${toDate.value || 'Today'}`
                : 'All Dates';

        doc.setFontSize(14);
        doc.setFont('helvetica', 'bold');
        doc.text(companyTitle, 14, 15);

        doc.setFontSize(10);
        doc.setFont('helvetica', 'normal');
        doc.setTextColor(80);
        doc.text(`${currentTabMeta.value.label} · Period: ${periodText} · Generated: ${props.generatedAt}`, 14, 21);

        doc.setFontSize(9);
        doc.setTextColor(30);
        doc.text(
            `Net Purchase: BDT ${fmtNum(summary.value.total_net)}   |   Paid: BDT ${fmtNum(summary.value.total_paid)}   |   Due: BDT ${fmtNum(summary.value.total_due)}   |   Vouchers: ${summary.value.voucher_count || 0}   |   Units: ${summary.value.total_qty || 0}`,
            14,
            27
        );

        let head = [];
        let body = [];
        let foot = [];

        if (activeView.value === 'items') {
            head = [['#', 'Item / Size SL / Style', 'Barcode / SKU', 'Category', 'Vouchers', 'Qty', 'Avg Cost', 'Discount', 'Total Cost', 'Retail', 'Margin']];
            body = itemRows.value.map((r, i) => [
                i + 1,
                r.size_style ? `${r.name} / ${r.size_style}` : r.name,
                r.barcode || r.sku || '-',
                r.category_name,
                r.voucher_count,
                `${r.total_qty} ${r.unit}`,
                fmtNum(r.avg_unit_cost),
                fmtNum(r.total_discount),
                fmtNum(r.total_cost),
                fmtNum(r.current_retail),
                `${r.est_margin_percent.toFixed(1)}%`,
            ]);
            const sumCost = itemRows.value.reduce((s, r) => s + r.total_cost, 0);
            const sumDisc = itemRows.value.reduce((s, r) => s + r.total_discount, 0);
            foot = [['', `TOTAL (${itemRows.value.length} Items)`, '', '', '', String(summary.value.total_qty || 0), '-', fmtNum(sumDisc), fmtNum(sumCost), '', '']];
        } else if (activeView.value === 'suppliers') {
            head = [['#', 'Supplier', 'Phone', 'Vouchers', 'Qty', 'Gross', 'Discount', 'Net Purchase', 'Paid', 'Due', 'Share']];
            body = supplierRows.value.map((r, i) => [
                i + 1,
                r.supplier_name,
                r.phone || '-',
                r.voucher_count,
                r.total_qty,
                fmtNum(r.gross_purchase),
                fmtNum(r.total_discount),
                fmtNum(r.net_purchase),
                fmtNum(r.total_paid),
                fmtNum(r.total_due),
                `${r.share_percent.toFixed(1)}%`,
            ]);
            foot = [
                [
                    '',
                    `TOTAL (${supplierRows.value.length} Suppliers)`,
                    '',
                    String(summary.value.voucher_count || 0),
                    String(summary.value.total_qty || 0),
                    fmtNum(summary.value.total_gross),
                    fmtNum(summary.value.total_discount),
                    fmtNum(summary.value.total_net),
                    fmtNum(summary.value.total_paid),
                    fmtNum(summary.value.total_due),
                    '100%',
                ],
            ];
        } else {
            head = [['#', 'Date', 'Ref No.', 'Type', 'Supplier', 'Warehouse', 'Qty', 'Subtotal', 'Disc', 'Charges', 'Net Total', 'Paid', 'Due', 'Status']];
            body = registerRows.value.map((r, i) => [
                i + 1,
                r.date,
                r.reference_no,
                r.doc_type,
                r.supplier_name,
                r.warehouse_name,
                r.total_qty,
                fmtNum(r.subtotal),
                fmtNum(r.discount),
                fmtNum(r.charges),
                fmtNum(r.net_total),
                fmtNum(r.paid_amount),
                fmtNum(r.due_amount),
                r.payment_status.toUpperCase(),
            ]);
            foot = [
                [
                    '',
                    '',
                    `TOTAL (${summary.value.voucher_count || 0})`,
                    '',
                    '',
                    '',
                    String(summary.value.total_qty || 0),
                    fmtNum(summary.value.total_gross),
                    fmtNum(summary.value.total_discount),
                    fmtNum(summary.value.total_charges),
                    fmtNum(summary.value.total_net),
                    fmtNum(summary.value.total_paid),
                    fmtNum(summary.value.total_due),
                    '',
                ],
            ];
        }

        autoTable(doc, {
            startY: 32,
            head,
            body,
            foot,
            theme: 'grid',
            styles: { fontSize: 7.5, cellPadding: 2 },
            headStyles: { fillColor: [15, 23, 42], textColor: 255, fontStyle: 'bold' },
            footStyles: { fillColor: [241, 245, 249], textColor: [15, 23, 42], fontStyle: 'bold' },
        });

        doc.save(`purchase-report-${activeView.value}-${props.generatedAt || 'export'}.pdf`);
    } finally {
        isExportingPdf.value = false;
    }
}

function statusTextClass(status) {
    const s = String(status || '').toLowerCase();
    if (s === 'paid') return 'text-emerald-700 font-semibold';
    if (s === 'partial') return 'text-amber-700 font-semibold';
    return 'text-rose-700 font-semibold';
}
</script>

<template>
    <Head title="Purchase Report" />

    <AppLayout>
        <div class="max-w-[1440px] mx-auto px-4 sm:px-6 lg:px-8 py-6 space-y-5">
            <!-- Header Bar -->
            <div class="flex flex-col lg:flex-row lg:items-end lg:justify-between gap-4 pb-4 border-b border-slate-200">
                <div>
                    <nav class="flex items-center gap-2 text-xs text-slate-500 mb-1">
                        <Link :href="route('purchases.index')" class="hover:text-slate-800 transition-colors">
                            Procurement &amp; Vendors
                        </Link>
                        <span aria-hidden="true">/</span>
                        <span class="text-slate-900 font-medium">Purchase Report</span>
                    </nav>
                    <h1 class="text-xl font-bold tracking-tight text-slate-900">Purchase Report</h1>
                    <p class="text-xs text-slate-500 mt-1 flex flex-wrap items-center gap-x-2 gap-y-0.5">
                        <span>{{ currentTabMeta.subtitle }}</span>
                        <span aria-hidden="true">·</span>
                        <span class="font-mono tabular-nums text-slate-600">
                            {{ summary.voucher_count || 0 }} vouchers ({{ summary.pv_count || 0 }} PV / {{ summary.po_count || 0 }} PO)
                        </span>
                    </p>
                </div>

                <!-- Report Export & Print Actions -->
                <div class="flex flex-wrap items-center gap-2 shrink-0">
                    <button
                        type="button"
                        @click="exportCsv"
                        class="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-semibold text-slate-700 bg-white border border-slate-200 rounded-lg hover:bg-slate-50 transition-colors cursor-pointer whitespace-nowrap shrink-0"
                    >
                        <svg class="w-4 h-4 text-slate-500" fill="none" viewBox="0 0 24 24" stroke="currentColor" stroke-width="2">
                            <path stroke-linecap="round" stroke-linejoin="round" d="M4 16v1a3 3 0 003 3h10a3 3 0 003-3v-1m-4-4l-4 4m0 0l-4-4m4 4V4" />
                        </svg>
                        <span>Export CSV</span>
                    </button>

                    <button
                        type="button"
                        :disabled="isExportingPdf"
                        @click="downloadPdf"
                        class="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-semibold text-slate-700 bg-white border border-slate-200 rounded-lg hover:bg-slate-50 disabled:opacity-50 transition-colors cursor-pointer whitespace-nowrap shrink-0"
                    >
                        <svg class="w-4 h-4 text-slate-500" fill="none" viewBox="0 0 24 24" stroke="currentColor" stroke-width="2">
                            <path stroke-linecap="round" stroke-linejoin="round" d="M7 21h10a2 2 0 002-2V9.414a1 1 0 00-.293-.707l-5.414-5.414A1 1 0 0012.586 3H7a2 2 0 00-2 2v14a2 2 0 002 2z" />
                        </svg>
                        <span>{{ isExportingPdf ? 'Generating...' : 'Download PDF' }}</span>
                    </button>

                    <a
                        :href="printReportUrl"
                        target="_blank"
                        class="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold text-white bg-indigo-600 hover:bg-indigo-700 rounded-lg transition-colors whitespace-nowrap shrink-0"
                    >
                        <svg class="w-4 h-4" fill="none" viewBox="0 0 24 24" stroke="currentColor" stroke-width="2">
                            <path stroke-linecap="round" stroke-linejoin="round" d="M17 17h2a2 2 0 002-2v-4a2 2 0 00-2-2H5a2 2 0 00-2 2v4a2 2 0 002 2h2m2 4h6a2 2 0 002-2v-4a2 2 0 00-2-2H9a2 2 0 00-2 2v4a2 2 0 002 2zm8-12V5a2 2 0 00-2-2H9a2 2 0 00-2 2v4h10z" />
                        </svg>
                        <span>Print Report</span>
                    </a>
                </div>
            </div>

            <!-- View Switcher Tabs + Date Range Presets -->
            <div class="flex flex-col md:flex-row md:items-center md:justify-between gap-3">
                <div class="inline-flex items-center gap-1 p-1 bg-slate-100 rounded-lg border border-slate-200 self-start">
                    <button
                        v-for="tab in viewTabs"
                        :key="tab.key"
                        type="button"
                        @click="selectView(tab.key)"
                        class="px-3 py-1.5 text-xs font-semibold rounded-md transition-colors cursor-pointer whitespace-nowrap shrink-0"
                        :class="
                            activeView === tab.key
                                ? 'bg-white text-slate-900 shadow-xs'
                                : 'text-slate-600 hover:text-slate-900'
                        "
                    >
                        {{ tab.label }}
                    </button>
                </div>

                <div class="flex flex-wrap items-center gap-1.5 text-xs">
                    <span class="text-slate-500 mr-1">Quick Period:</span>
                    <button
                        type="button"
                        @click="applyDatePreset('all')"
                        class="px-2.5 py-1 rounded-md border text-xs font-medium cursor-pointer transition-colors whitespace-nowrap"
                        :class="!fromDate && !toDate ? 'bg-slate-900 text-white border-slate-900' : 'bg-white text-slate-700 border-slate-200 hover:bg-slate-50'"
                    >
                        All Time
                    </button>
                    <button
                        type="button"
                        @click="applyDatePreset('today')"
                        class="px-2.5 py-1 rounded-md border bg-white text-slate-700 border-slate-200 hover:bg-slate-50 text-xs font-medium cursor-pointer transition-colors whitespace-nowrap"
                    >
                        Today
                    </button>
                    <button
                        type="button"
                        @click="applyDatePreset('month')"
                        class="px-2.5 py-1 rounded-md border bg-white text-slate-700 border-slate-200 hover:bg-slate-50 text-xs font-medium cursor-pointer transition-colors whitespace-nowrap"
                    >
                        This Month
                    </button>
                    <button
                        type="button"
                        @click="applyDatePreset('30d')"
                        class="px-2.5 py-1 rounded-md border bg-white text-slate-700 border-slate-200 hover:bg-slate-50 text-xs font-medium cursor-pointer transition-colors whitespace-nowrap"
                    >
                        Last 30 Days
                    </button>
                    <button
                        type="button"
                        @click="applyDatePreset('year')"
                        class="px-2.5 py-1 rounded-md border bg-white text-slate-700 border-slate-200 hover:bg-slate-50 text-xs font-medium cursor-pointer transition-colors whitespace-nowrap"
                    >
                        This Year
                    </button>
                </div>
            </div>

            <!-- 4-Column Financial Summary Strip (Single Elevation, Hairline Dividers) -->
            <section class="bg-white border border-slate-200 rounded-xl grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 divide-y sm:divide-y-0 sm:divide-x divide-slate-200">
                <div class="p-4">
                    <div class="text-xs font-medium text-slate-500">Total Net Purchase</div>
                    <div class="mt-1 text-xl font-bold font-mono tabular-nums text-slate-900">
                        {{ fmtMoney(summary.total_net) }}
                    </div>
                    <div class="mt-1 text-xs text-slate-500 font-mono tabular-nums">
                        {{ summary.total_qty || 0 }} units · {{ summary.unique_items || 0 }} items
                    </div>
                </div>

                <div class="p-4">
                    <div class="text-xs font-medium text-slate-500">Total Paid</div>
                    <div class="mt-1 text-xl font-bold font-mono tabular-nums text-emerald-700">
                        {{ fmtMoney(summary.total_paid) }}
                    </div>
                    <div class="mt-1 text-xs text-slate-500 font-mono tabular-nums">
                        {{ Number(summary.paid_percent || 0).toFixed(1) }}% settled across {{ summary.voucher_count || 0 }} vouchers
                    </div>
                </div>

                <div class="p-4">
                    <div class="text-xs font-medium text-slate-500">Balance Due Payable</div>
                    <div class="mt-1 text-xl font-bold font-mono tabular-nums text-rose-700">
                        {{ fmtMoney(summary.total_due) }}
                    </div>
                    <div class="mt-1 text-xs text-slate-500 font-mono tabular-nums">
                        {{ summary.unpaid_count || 0 }} unpaid or partial · {{ summary.unique_suppliers || 0 }} suppliers
                    </div>
                </div>

                <div class="p-4">
                    <div class="text-xs font-medium text-slate-500">Average Voucher Value</div>
                    <div class="mt-1 text-xl font-bold font-mono tabular-nums text-slate-900">
                        {{ fmtMoney(summary.avg_voucher_value) }}
                    </div>
                    <div class="mt-1 text-xs text-slate-500 font-mono tabular-nums">
                        Disc {{ fmtMoney(summary.total_discount) }} · Charges {{ fmtMoney(summary.total_charges) }}
                    </div>
                </div>
            </section>

            <!-- Filter Bar -->
            <section class="bg-white border border-slate-200 rounded-xl p-4">
                <div class="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-12 gap-3 text-xs">
                    <div class="lg:col-span-3">
                        <label class="block font-semibold text-slate-700 mb-1">Search</label>
                        <input
                            v-model="search"
                            type="text"
                            placeholder="PV / PO No., supplier, challan, item..."
                            @input="debouncedSearch"
                            class="w-full px-3 py-2 bg-white border border-slate-200 rounded-lg text-xs text-slate-800 placeholder-slate-400 focus:border-indigo-500 focus:ring-2 focus:ring-indigo-500/20 focus:outline-none"
                        />
                    </div>

                    <div class="lg:col-span-2">
                        <label class="block font-semibold text-slate-700 mb-1">From Date</label>
                        <input
                            v-model="fromDate"
                            type="date"
                            @change="applyFilters"
                            class="w-full px-2.5 py-2 bg-white border border-slate-200 rounded-lg text-xs font-mono text-slate-800 focus:border-indigo-500 focus:outline-none"
                        />
                    </div>

                    <div class="lg:col-span-2">
                        <label class="block font-semibold text-slate-700 mb-1">To Date</label>
                        <input
                            v-model="toDate"
                            type="date"
                            @change="applyFilters"
                            class="w-full px-2.5 py-2 bg-white border border-slate-200 rounded-lg text-xs font-mono text-slate-800 focus:border-indigo-500 focus:outline-none"
                        />
                    </div>

                    <div class="lg:col-span-2">
                        <label class="block font-semibold text-slate-700 mb-1">Document Type</label>
                        <select
                            v-model="docType"
                            @change="applyFilters"
                            class="w-full px-2.5 py-2 bg-white border border-slate-200 rounded-lg text-xs text-slate-800 focus:border-indigo-500 focus:outline-none"
                        >
                            <option value="all">All (PV &amp; PO)</option>
                            <option value="pv">Purchase Entry (PV)</option>
                            <option value="po">Purchase Order (PO)</option>
                        </select>
                    </div>

                    <div class="lg:col-span-3">
                        <label class="block font-semibold text-slate-700 mb-1">Supplier</label>
                        <select
                            v-model="supplierId"
                            @change="applyFilters"
                            class="w-full px-2.5 py-2 bg-white border border-slate-200 rounded-lg text-xs text-slate-800 focus:border-indigo-500 focus:outline-none"
                        >
                            <option value="">All Suppliers</option>
                            <option v-for="sup in suppliers" :key="sup.id" :value="String(sup.id)">
                                {{ sup.name }}
                            </option>
                        </select>
                    </div>

                    <div class="lg:col-span-3">
                        <label class="block font-semibold text-slate-700 mb-1">Warehouse</label>
                        <select
                            v-model="warehouseId"
                            @change="applyFilters"
                            class="w-full px-2.5 py-2 bg-white border border-slate-200 rounded-lg text-xs text-slate-800 focus:border-indigo-500 focus:outline-none"
                        >
                            <option value="">All Warehouses</option>
                            <option v-for="wh in warehouses" :key="wh.id" :value="String(wh.id)">
                                {{ wh.name }}
                            </option>
                        </select>
                    </div>

                    <div class="lg:col-span-2">
                        <label class="block font-semibold text-slate-700 mb-1">Payment Status</label>
                        <select
                            v-model="paymentStatus"
                            @change="applyFilters"
                            class="w-full px-2.5 py-2 bg-white border border-slate-200 rounded-lg text-xs text-slate-800 focus:border-indigo-500 focus:outline-none"
                        >
                            <option value="all">All Statuses</option>
                            <option value="paid">Paid</option>
                            <option value="partial">Partial</option>
                            <option value="unpaid">Unpaid</option>
                        </select>
                    </div>

                    <div class="lg:col-span-7 flex items-end justify-end gap-2">
                        <button
                            v-if="hasActiveFilters"
                            type="button"
                            @click="resetFilters"
                            class="px-3 py-2 text-xs font-semibold text-slate-600 hover:text-slate-900 bg-slate-100 hover:bg-slate-200 rounded-lg transition-colors cursor-pointer"
                        >
                            Reset Filters
                        </button>
                    </div>
                </div>
            </section>

            <!-- =============================================================== -->
            <!-- VIEW 1: PURCHASE REGISTER (VOUCHER-WISE)                        -->
            <!-- =============================================================== -->
            <section v-if="activeView === 'register'" class="bg-white border border-slate-200 rounded-xl overflow-hidden">
                <div class="overflow-x-auto">
                    <table class="min-w-full divide-y divide-slate-200 text-xs">
                        <thead class="bg-slate-50 text-slate-600 font-semibold">
                            <tr>
                                <th class="px-3 py-3 text-left w-10">#</th>
                                <th class="px-3 py-3 text-left whitespace-nowrap">Date</th>
                                <th class="px-3 py-3 text-left whitespace-nowrap">Ref No.</th>
                                <th class="px-3 py-3 text-left whitespace-nowrap">Type</th>
                                <th class="px-3 py-3 text-left min-w-[180px]">Supplier &amp; Challan</th>
                                <th class="px-3 py-3 text-left whitespace-nowrap">Warehouse</th>
                                <th class="px-3 py-3 text-right whitespace-nowrap">Items / Qty</th>
                                <th class="px-3 py-3 text-right whitespace-nowrap">Subtotal</th>
                                <th class="px-3 py-3 text-right whitespace-nowrap">Discount</th>
                                <th class="px-3 py-3 text-right whitespace-nowrap">Charges</th>
                                <th class="px-3 py-3 text-right whitespace-nowrap">Net Total</th>
                                <th class="px-3 py-3 text-right whitespace-nowrap">Paid</th>
                                <th class="px-3 py-3 text-right whitespace-nowrap">Due</th>
                                <th class="px-3 py-3 text-left whitespace-nowrap">Status</th>
                                <th class="px-3 py-3 text-right whitespace-nowrap">Actions</th>
                            </tr>
                        </thead>
                        <tbody v-if="registerRows.length > 0" class="divide-y divide-slate-100">
                            <tr v-for="(row, idx) in registerRows" :key="row.id" class="hover:bg-slate-50/70 transition-colors">
                                <td class="px-3 py-2.5 font-mono tabular-nums text-slate-400">{{ idx + 1 }}</td>
                                <td class="px-3 py-2.5 font-mono tabular-nums text-slate-700 whitespace-nowrap">
                                    {{ formatDate(row.date) }}
                                </td>
                                <td class="px-3 py-2.5 font-mono font-bold text-slate-900 whitespace-nowrap">
                                    {{ row.reference_no }}
                                </td>
                                <td class="px-3 py-2.5 text-slate-600 whitespace-nowrap">
                                    {{ row.doc_label }}
                                </td>
                                <td class="px-3 py-2.5">
                                    <div class="font-semibold text-slate-900">{{ row.supplier_name }}</div>
                                    <div v-if="row.challan_no" class="text-[11px] font-mono text-slate-500">
                                        Challan: {{ row.challan_no }}
                                    </div>
                                </td>
                                <td class="px-3 py-2.5 text-slate-600 whitespace-nowrap">{{ row.warehouse_name }}</td>
                                <td class="px-3 py-2.5 text-right font-mono tabular-nums text-slate-700 whitespace-nowrap">
                                    {{ row.item_count }} / {{ row.total_qty }}
                                </td>
                                <td class="px-3 py-2.5 text-right font-mono tabular-nums text-slate-700 whitespace-nowrap">
                                    {{ fmtMoney(row.subtotal) }}
                                </td>
                                <td class="px-3 py-2.5 text-right font-mono tabular-nums text-slate-600 whitespace-nowrap">
                                    {{ fmtMoney(row.discount) }}
                                </td>
                                <td class="px-3 py-2.5 text-right font-mono tabular-nums text-slate-600 whitespace-nowrap">
                                    {{ fmtMoney(row.charges) }}
                                </td>
                                <td class="px-3 py-2.5 text-right font-mono tabular-nums font-bold text-slate-900 whitespace-nowrap">
                                    {{ fmtMoney(row.net_total) }}
                                </td>
                                <td class="px-3 py-2.5 text-right font-mono tabular-nums text-emerald-700 whitespace-nowrap">
                                    {{ fmtMoney(row.paid_amount) }}
                                </td>
                                <td class="px-3 py-2.5 text-right font-mono tabular-nums text-rose-700 whitespace-nowrap">
                                    {{ fmtMoney(row.due_amount) }}
                                </td>
                                <td class="px-3 py-2.5 whitespace-nowrap capitalize" :class="statusTextClass(row.payment_status)">
                                    {{ row.payment_status }}
                                </td>
                                <td class="px-3 py-2.5 text-right whitespace-nowrap space-x-2">
                                    <a
                                        :href="getVoucherPdfUrl(row.id)"
                                        target="_blank"
                                        class="text-indigo-600 hover:text-indigo-800 font-semibold"
                                    >
                                        PDF
                                    </a>
                                    <Link
                                        v-if="row.doc_type === 'PV'"
                                        :href="route('barcodes.index', { purchase_id: row.id })"
                                        class="text-emerald-700 hover:text-emerald-900 font-semibold"
                                    >
                                        Stickers
                                    </Link>
                                </td>
                            </tr>
                        </tbody>
                        <tbody v-else>
                            <tr>
                                <td colspan="15" class="px-6 py-12 text-center">
                                    <p class="text-sm font-semibold text-slate-700">No purchase records matched your filters</p>
                                    <p class="text-xs text-slate-500 mt-1">
                                        Adjust the date range or create a new Purchase Entry to see entries in this report.
                                    </p>
                                    <div class="mt-4 flex items-center justify-center gap-2">
                                        <button
                                            v-if="hasActiveFilters"
                                            type="button"
                                            @click="resetFilters"
                                            class="px-3.5 py-2 text-xs font-semibold text-slate-700 bg-slate-100 hover:bg-slate-200 rounded-lg cursor-pointer"
                                        >
                                            Clear Filters
                                        </button>
                                        <Link
                                            :href="route('purchases.invoices.create')"
                                            class="px-3.5 py-2 text-xs font-semibold text-white bg-indigo-600 hover:bg-indigo-700 rounded-lg"
                                        >
                                            New Purchase Entry
                                        </Link>
                                    </div>
                                </td>
                            </tr>
                        </tbody>
                        <tfoot v-if="registerRows.length > 0" class="bg-slate-50 border-t-2 border-slate-300 font-bold text-slate-900">
                            <tr>
                                <td colspan="6" class="px-3 py-3">Grand Total ({{ summary.voucher_count || 0 }} Vouchers)</td>
                                <td class="px-3 py-3 text-right font-mono tabular-nums whitespace-nowrap">{{ summary.total_qty || 0 }}</td>
                                <td class="px-3 py-3 text-right font-mono tabular-nums whitespace-nowrap">{{ fmtMoney(summary.total_gross) }}</td>
                                <td class="px-3 py-3 text-right font-mono tabular-nums whitespace-nowrap">{{ fmtMoney(summary.total_discount) }}</td>
                                <td class="px-3 py-3 text-right font-mono tabular-nums whitespace-nowrap">{{ fmtMoney(summary.total_charges) }}</td>
                                <td class="px-3 py-3 text-right font-mono tabular-nums whitespace-nowrap">{{ fmtMoney(summary.total_net) }}</td>
                                <td class="px-3 py-3 text-right font-mono tabular-nums text-emerald-700 whitespace-nowrap">{{ fmtMoney(summary.total_paid) }}</td>
                                <td class="px-3 py-3 text-right font-mono tabular-nums text-rose-700 whitespace-nowrap">{{ fmtMoney(summary.total_due) }}</td>
                                <td colspan="2"></td>
                            </tr>
                        </tfoot>
                    </table>
                </div>
            </section>

            <!-- =============================================================== -->
            <!-- VIEW 2: ITEM-WISE PURCHASE SUMMARY                              -->
            <!-- =============================================================== -->
            <section v-else-if="activeView === 'items'" class="bg-white border border-slate-200 rounded-xl overflow-hidden">
                <div class="overflow-x-auto">
                    <table class="min-w-full divide-y divide-slate-200 text-xs">
                        <thead class="bg-slate-50 text-slate-600 font-semibold">
                            <tr>
                                <th class="px-3 py-3 text-left w-10">#</th>
                                <th class="px-3 py-3 text-left min-w-[200px]">Item / Size SL / Style</th>
                                <th class="px-3 py-3 text-left whitespace-nowrap">Barcode / SKU</th>
                                <th class="px-3 py-3 text-left whitespace-nowrap">Category</th>
                                <th class="px-3 py-3 text-right whitespace-nowrap">Vouchers</th>
                                <th class="px-3 py-3 text-right whitespace-nowrap">Total Qty</th>
                                <th class="px-3 py-3 text-right whitespace-nowrap">Avg Unit Cost</th>
                                <th class="px-3 py-3 text-right whitespace-nowrap">Total Discount</th>
                                <th class="px-3 py-3 text-right whitespace-nowrap">Total Cost</th>
                                <th class="px-3 py-3 text-right whitespace-nowrap">Current Retail</th>
                                <th class="px-3 py-3 text-right whitespace-nowrap">Est. Margin</th>
                                <th class="px-3 py-3 text-left whitespace-nowrap">Last Purchased</th>
                            </tr>
                        </thead>
                        <tbody v-if="itemRows.length > 0" class="divide-y divide-slate-100">
                            <tr v-for="(row, idx) in itemRows" :key="`${row.product_id}-${idx}`" class="hover:bg-slate-50/70 transition-colors">
                                <td class="px-3 py-2.5 font-mono tabular-nums text-slate-400">{{ idx + 1 }}</td>
                                <td class="px-3 py-2.5">
                                    <div class="font-semibold text-slate-900">
                                        {{ row.name }}<span v-if="row.size_style" class="text-slate-500 font-normal"> / {{ row.size_style }}</span>
                                    </div>
                                </td>
                                <td class="px-3 py-2.5 font-mono text-slate-600 whitespace-nowrap">
                                    {{ row.barcode || row.sku || '—' }}
                                </td>
                                <td class="px-3 py-2.5 text-slate-600 whitespace-nowrap">{{ row.category_name }}</td>
                                <td class="px-3 py-2.5 text-right font-mono tabular-nums text-slate-700">{{ row.voucher_count }}</td>
                                <td class="px-3 py-2.5 text-right font-mono tabular-nums font-semibold text-slate-900 whitespace-nowrap">
                                    {{ row.total_qty }} {{ row.unit }}
                                </td>
                                <td class="px-3 py-2.5 text-right font-mono tabular-nums text-slate-700 whitespace-nowrap">
                                    {{ fmtMoney(row.avg_unit_cost) }}
                                </td>
                                <td class="px-3 py-2.5 text-right font-mono tabular-nums text-slate-600 whitespace-nowrap">
                                    {{ fmtMoney(row.total_discount) }}
                                </td>
                                <td class="px-3 py-2.5 text-right font-mono tabular-nums font-bold text-slate-900 whitespace-nowrap">
                                    {{ fmtMoney(row.total_cost) }}
                                </td>
                                <td class="px-3 py-2.5 text-right font-mono tabular-nums text-slate-700 whitespace-nowrap">
                                    {{ fmtMoney(row.current_retail) }}
                                </td>
                                <td
                                    class="px-3 py-2.5 text-right font-mono tabular-nums font-semibold whitespace-nowrap"
                                    :class="row.est_margin_percent < 0 ? 'text-rose-700' : 'text-emerald-700'"
                                >
                                    {{ row.est_margin_percent.toFixed(1) }}%
                                </td>
                                <td class="px-3 py-2.5 font-mono tabular-nums text-slate-600 whitespace-nowrap">
                                    {{ formatDate(row.last_purchase_date) }}
                                </td>
                            </tr>
                        </tbody>
                        <tbody v-else>
                            <tr>
                                <td colspan="12" class="px-6 py-12 text-center text-slate-500">
                                    No purchased items matched the current filters.
                                </td>
                            </tr>
                        </tbody>
                        <tfoot v-if="itemRows.length > 0" class="bg-slate-50 border-t-2 border-slate-300 font-bold text-slate-900">
                            <tr>
                                <td colspan="5" class="px-3 py-3">Total ({{ itemRows.length }} Unique Products)</td>
                                <td class="px-3 py-3 text-right font-mono tabular-nums">{{ summary.total_qty || 0 }}</td>
                                <td class="px-3 py-3 text-right font-mono text-slate-400">—</td>
                                <td class="px-3 py-3 text-right font-mono tabular-nums">
                                    {{ fmtMoney(itemRows.reduce((s, r) => s + r.total_discount, 0)) }}
                                </td>
                                <td class="px-3 py-3 text-right font-mono tabular-nums">
                                    {{ fmtMoney(itemRows.reduce((s, r) => s + r.total_cost, 0)) }}
                                </td>
                                <td colspan="3"></td>
                            </tr>
                        </tfoot>
                    </table>
                </div>
            </section>

            <!-- =============================================================== -->
            <!-- VIEW 3: SUPPLIER-WISE PURCHASE SUMMARY                          -->
            <!-- =============================================================== -->
            <section v-else class="bg-white border border-slate-200 rounded-xl overflow-hidden">
                <div class="overflow-x-auto">
                    <table class="min-w-full divide-y divide-slate-200 text-xs">
                        <thead class="bg-slate-50 text-slate-600 font-semibold">
                            <tr>
                                <th class="px-3 py-3 text-left w-10">#</th>
                                <th class="px-3 py-3 text-left min-w-[200px]">Supplier / Vendor</th>
                                <th class="px-3 py-3 text-right whitespace-nowrap">Vouchers (PV / PO)</th>
                                <th class="px-3 py-3 text-right whitespace-nowrap">Total Qty</th>
                                <th class="px-3 py-3 text-right whitespace-nowrap">Gross Purchase</th>
                                <th class="px-3 py-3 text-right whitespace-nowrap">Discount</th>
                                <th class="px-3 py-3 text-right whitespace-nowrap">Net Purchase</th>
                                <th class="px-3 py-3 text-right whitespace-nowrap">Total Paid</th>
                                <th class="px-3 py-3 text-right whitespace-nowrap">Balance Due</th>
                                <th class="px-3 py-3 text-right whitespace-nowrap">Spend Share</th>
                                <th class="px-3 py-3 text-left whitespace-nowrap">Last Purchase</th>
                            </tr>
                        </thead>
                        <tbody v-if="supplierRows.length > 0" class="divide-y divide-slate-100">
                            <tr v-for="(row, idx) in supplierRows" :key="`${row.supplier_id}-${idx}`" class="hover:bg-slate-50/70 transition-colors">
                                <td class="px-3 py-2.5 font-mono tabular-nums text-slate-400">{{ idx + 1 }}</td>
                                <td class="px-3 py-2.5">
                                    <div class="font-semibold text-slate-900">{{ row.supplier_name }}</div>
                                    <div v-if="row.phone" class="text-[11px] font-mono text-slate-500">{{ row.phone }}</div>
                                </td>
                                <td class="px-3 py-2.5 text-right font-mono tabular-nums text-slate-700 whitespace-nowrap">
                                    {{ row.voucher_count }} ({{ row.pv_count }} / {{ row.po_count }})
                                </td>
                                <td class="px-3 py-2.5 text-right font-mono tabular-nums text-slate-700">{{ row.total_qty }}</td>
                                <td class="px-3 py-2.5 text-right font-mono tabular-nums text-slate-700 whitespace-nowrap">
                                    {{ fmtMoney(row.gross_purchase) }}
                                </td>
                                <td class="px-3 py-2.5 text-right font-mono tabular-nums text-slate-600 whitespace-nowrap">
                                    {{ fmtMoney(row.total_discount) }}
                                </td>
                                <td class="px-3 py-2.5 text-right font-mono tabular-nums font-bold text-slate-900 whitespace-nowrap">
                                    {{ fmtMoney(row.net_purchase) }}
                                </td>
                                <td class="px-3 py-2.5 text-right font-mono tabular-nums text-emerald-700 whitespace-nowrap">
                                    {{ fmtMoney(row.total_paid) }}
                                </td>
                                <td class="px-3 py-2.5 text-right font-mono tabular-nums font-semibold text-rose-700 whitespace-nowrap">
                                    {{ fmtMoney(row.total_due) }}
                                </td>
                                <td class="px-3 py-2.5 text-right font-mono tabular-nums text-slate-700 whitespace-nowrap">
                                    {{ row.share_percent.toFixed(1) }}%
                                </td>
                                <td class="px-3 py-2.5 font-mono tabular-nums text-slate-600 whitespace-nowrap">
                                    {{ formatDate(row.last_purchase_date) }}
                                </td>
                            </tr>
                        </tbody>
                        <tbody v-else>
                            <tr>
                                <td colspan="11" class="px-6 py-12 text-center text-slate-500">
                                    No supplier purchase records matched the current filters.
                                </td>
                            </tr>
                        </tbody>
                        <tfoot v-if="supplierRows.length > 0" class="bg-slate-50 border-t-2 border-slate-300 font-bold text-slate-900">
                            <tr>
                                <td colspan="2" class="px-3 py-3">Total ({{ supplierRows.length }} Suppliers)</td>
                                <td class="px-3 py-3 text-right font-mono tabular-nums">{{ summary.voucher_count || 0 }}</td>
                                <td class="px-3 py-3 text-right font-mono tabular-nums">{{ summary.total_qty || 0 }}</td>
                                <td class="px-3 py-3 text-right font-mono tabular-nums">{{ fmtMoney(summary.total_gross) }}</td>
                                <td class="px-3 py-3 text-right font-mono tabular-nums">{{ fmtMoney(summary.total_discount) }}</td>
                                <td class="px-3 py-3 text-right font-mono tabular-nums">{{ fmtMoney(summary.total_net) }}</td>
                                <td class="px-3 py-3 text-right font-mono tabular-nums text-emerald-700">{{ fmtMoney(summary.total_paid) }}</td>
                                <td class="px-3 py-3 text-right font-mono tabular-nums text-rose-700">{{ fmtMoney(summary.total_due) }}</td>
                                <td class="px-3 py-3 text-right font-mono tabular-nums">100.0%</td>
                                <td></td>
                            </tr>
                        </tfoot>
                    </table>
                </div>
            </section>
        </div>
    </AppLayout>
</template>
