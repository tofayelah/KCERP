<script setup>
import { ref, computed, watch } from 'vue';
import { Head, Link, router, usePage } from '@inertiajs/vue3';
import { jsPDF } from 'jspdf';
import autoTable from 'jspdf-autotable';
import AppLayout from '@/Layouts/AppLayout.vue';
import CurrencyDisplay from '@/Components/CurrencyDisplay.vue';
import { formatDate } from '@/Utils/date';

const page = usePage();
const workspaceName = computed(() => page.props.auth?.team?.name || page.props.site?.brand_name || 'Workspace');
const showPrintModal = ref(false);
const printIframeRef = ref(null);
const pdfExporting = ref(false);

const props = defineProps({
    activeReport: {
        type: String,
        default: 'due-summary',
    },
    suppliers: {
        type: Array,
        default: () => [],
    },
    dueSummary: {
        type: Object,
        default: () => ({ rows: [], summary: {}, filteredTotals: {} }),
    },
    payableReport: {
        type: Object,
        default: () => ({ rows: [], agingSummary: {}, filteredTotals: {} }),
    },
    ledgerReport: {
        type: Object,
        default: () => ({ supplier: null, entries: [], broughtForwardBalance: 0, summary: {} }),
    },
    filters: {
        type: Object,
        default: () => ({}),
    },
    generatedAt: {
        type: String,
        default: '',
    },
    printToken: {
        type: String,
        default: '',
    },
});

const reportTabs = [
    {
        key: 'due-summary',
        label: 'Supplier Due Summary',
        shortLabel: 'Due Summary',
        routeName: 'vendor-reports.due-summary',
        subtitle: 'Consolidated overview of opening balances, total purchases, disbursements, and net supplier dues.',
    },
    {
        key: 'payable',
        label: 'Payable to Supplier',
        shortLabel: 'Payable to Supplier',
        routeName: 'vendor-reports.payable',
        subtitle: 'Itemized accounts payable aging breakdown across unpaid purchase orders and unsettled opening balances.',
    },
    {
        key: 'ledger',
        label: 'Supplier Ledger',
        shortLabel: 'Supplier Ledger',
        routeName: 'vendor-reports.ledger',
        subtitle: 'Chronological statement of account showing purchase bills, payments, and running payable balance per supplier.',
    },
];

const currentTabMeta = computed(() => {
    return reportTabs.find((tab) => tab.key === props.activeReport) || reportTabs[0];
});

// Due Summary filters
const dueSearch = ref(props.filters?.search || '');
const dueStatus = ref(props.filters?.status || 'all');

// Payable filters
const payableSearch = ref(props.filters?.search || '');
const payableSupplierId = ref(props.filters?.supplier_id || '');
const payableAging = ref(props.filters?.aging || 'all');

// Ledger filters
const ledgerSupplierId = ref(props.filters?.supplier_id || '');
const ledgerFromDate = ref(props.filters?.from_date || '');
const ledgerToDate = ref(props.filters?.to_date || '');

watch(
    () => [props.activeReport, props.filters],
    () => {
        if (props.activeReport === 'due-summary') {
            dueSearch.value = props.filters?.search || '';
            dueStatus.value = props.filters?.status || 'all';
        } else if (props.activeReport === 'payable') {
            payableSearch.value = props.filters?.search || '';
            payableSupplierId.value = props.filters?.supplier_id || '';
            payableAging.value = props.filters?.aging || 'all';
        } else if (props.activeReport === 'ledger') {
            ledgerSupplierId.value = props.filters?.supplier_id || '';
            ledgerFromDate.value = props.filters?.from_date || '';
            ledgerToDate.value = props.filters?.to_date || '';
        }
    },
    { deep: true }
);

let searchTimer = null;

function applyDueFilters() {
    router.get(
        route('vendor-reports.due-summary'),
        {
            search: dueSearch.value || undefined,
            status: dueStatus.value && dueStatus.value !== 'all' ? dueStatus.value : undefined,
        },
        { preserveState: true, replace: true }
    );
}

function debouncedDueSearch() {
    clearTimeout(searchTimer);
    searchTimer = setTimeout(applyDueFilters, 250);
}

function resetDueFilters() {
    dueSearch.value = '';
    dueStatus.value = 'all';
    applyDueFilters();
}

function applyPayableFilters() {
    router.get(
        route('vendor-reports.payable'),
        {
            search: payableSearch.value || undefined,
            supplier_id: payableSupplierId.value || undefined,
            aging: payableAging.value && payableAging.value !== 'all' ? payableAging.value : undefined,
        },
        { preserveState: true, replace: true }
    );
}

function debouncedPayableSearch() {
    clearTimeout(searchTimer);
    searchTimer = setTimeout(applyPayableFilters, 250);
}

function selectAgingBucket(bucket) {
    payableAging.value = payableAging.value === bucket ? 'all' : bucket;
    applyPayableFilters();
}

function resetPayableFilters() {
    payableSearch.value = '';
    payableSupplierId.value = '';
    payableAging.value = 'all';
    applyPayableFilters();
}

function applyLedgerFilters() {
    router.get(
        route('vendor-reports.ledger'),
        {
            supplier_id: ledgerSupplierId.value || undefined,
            from_date: ledgerFromDate.value || undefined,
            to_date: ledgerToDate.value || undefined,
        },
        { preserveState: true, replace: true }
    );
}

function clearLedgerDates() {
    ledgerFromDate.value = '';
    ledgerToDate.value = '';
    applyLedgerFilters();
}

function formatSupplierOption(s) {
    return s.short_name ? `${s.short_name} — ${s.name}` : s.name;
}

function agingLabel(bucket) {
    if (bucket === '0_30') return '0–30 Days';
    if (bucket === '31_60') return '31–60 Days';
    if (bucket === '61_90') return '61–90 Days';
    return '90+ Days';
}

function agingBadgeClass(bucket) {
    if (bucket === '0_30') return 'bg-emerald-50 text-emerald-700 border-emerald-200';
    if (bucket === '31_60') return 'bg-amber-50 text-amber-700 border-amber-200';
    if (bucket === '61_90') return 'bg-orange-50 text-orange-700 border-orange-200';
    return 'bg-rose-50 text-rose-700 border-rose-200';
}

function dueStatusBadgeClass(status) {
    if (status === 'settled') return 'bg-emerald-50 text-emerald-700 border-emerald-200';
    if (status === 'partial') return 'bg-amber-50 text-amber-700 border-amber-200';
    return 'bg-rose-50 text-rose-700 border-rose-200';
}

function dueStatusLabel(status) {
    if (status === 'settled') return 'Settled';
    if (status === 'partial') return 'Partial';
    return 'Due';
}

function entryTypeBadgeClass(type) {
    if (type === 'opening') return 'bg-slate-100 text-slate-700 border-slate-200';
    if (type === 'purchase') return 'bg-indigo-50 text-indigo-700 border-indigo-200';
    return 'bg-emerald-50 text-emerald-700 border-emerald-200';
}

function entryTypeLabel(type) {
    if (type === 'opening') return 'Opening';
    if (type === 'purchase') return 'Purchase Bill';
    return 'Payment';
}

function escapeCsvCell(value) {
    const str = String(value ?? '');
    if (/[",\n\r]/.test(str)) {
        return `"${str.replace(/"/g, '""')}"`;
    }
    return str;
}

function exportCsv() {
    let filename = 'supplier-report.csv';
    let headers = [];
    let rows = [];

    if (props.activeReport === 'due-summary') {
        filename = `supplier-due-summary-${props.generatedAt || 'report'}.csv`;
        headers = ['Supplier Name', 'Short Name', 'Contact', 'Phone', 'PO Count', 'Opening Balance', 'Total Purchased', 'Total Paid', 'Net Due', 'Status'];
        rows = (props.dueSummary?.rows || []).map((r) => [
            r.name,
            r.short_name || '',
            r.contact_name || '',
            r.phone || '',
            r.orders_count,
            Number(r.opening_balance || 0).toFixed(2),
            Number(r.total_purchased || 0).toFixed(2),
            Number(r.total_paid || 0).toFixed(2),
            Number(r.net_due || 0).toFixed(2),
            dueStatusLabel(r.status),
        ]);
    } else if (props.activeReport === 'payable') {
        filename = `payable-to-supplier-${props.generatedAt || 'report'}.csv`;
        headers = ['Reference', 'Supplier Name', 'Short Name', 'Bill Date', 'Due Date', 'Age (Days)', 'Aging Bucket', 'Bill Total', 'Paid Amount', 'Payable Due'];
        rows = (props.payableReport?.rows || []).map((r) => [
            r.reference,
            r.supplier_name,
            r.supplier_short_name || '',
            r.bill_date || '',
            r.due_date || '',
            r.age_days,
            agingLabel(r.aging_bucket),
            Number(r.total_amount || 0).toFixed(2),
            Number(r.paid_amount || 0).toFixed(2),
            Number(r.payable_amount || 0).toFixed(2),
        ]);
    } else if (props.activeReport === 'ledger') {
        const supSlug = (props.ledgerReport?.supplier?.short_name || props.ledgerReport?.supplier?.name || 'supplier')
            .toLowerCase()
            .replace(/[^a-z0-9]+/g, '-');
        filename = `supplier-ledger-${supSlug}-${props.generatedAt || 'report'}.csv`;
        headers = ['Date', 'Reference', 'Type', 'Particulars', 'Account', 'Debit (Paid)', 'Credit (Billed)', 'Running Payable Balance'];
        rows = (props.ledgerReport?.entries || []).map((e) => [
            e.date || 'Opening',
            e.reference,
            entryTypeLabel(e.entry_type),
            e.description,
            e.account_name || '',
            Number(e.debit || 0).toFixed(2),
            Number(e.credit || 0).toFixed(2),
            Number(e.running_balance || 0).toFixed(2),
        ]);
    }

    const csvContent = [headers, ...rows]
        .map((line) => line.map(escapeCsvCell).join(','))
        .join('\n');

    const blob = new Blob([csvContent], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    URL.revokeObjectURL(url);
}

function fmtPdfAmount(val) {
    return `BDT ${Number(val || 0).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
}

function exportPdf() {
    if (pdfExporting.value) return;
    pdfExporting.value = true;
    try {
        const isLandscape = props.activeReport === 'due-summary' || props.activeReport === 'payable';
        const doc = new jsPDF({
            orientation: isLandscape ? 'landscape' : 'portrait',
            unit: 'mm',
            format: 'a4',
        });

        const pageWidth = doc.internal.pageSize.getWidth();
        const margin = 14;
        const brand = workspaceName.value;
        const generated = props.generatedAt ? formatDate(props.generatedAt) : new Date().toISOString().slice(0, 10);

        // Header banner
        doc.setFillColor(15, 23, 42);
        doc.rect(0, 0, pageWidth, 24, 'F');
        doc.setTextColor(255, 255, 255);
        doc.setFont('helvetica', 'bold');
        doc.setFontSize(14);
        doc.text(brand, margin, 10.5);
        doc.setFontSize(10);
        doc.setFont('helvetica', 'normal');
        doc.text(currentTabMeta.value.label, margin, 17.5);

        doc.setFontSize(9);
        doc.text(`Generated: ${generated}`, pageWidth - margin, 10.5, { align: 'right' });
        doc.text('Procurement & Vendors Report', pageWidth - margin, 17.5, { align: 'right' });

        let cursorY = 31;
        let filename = `vendor-report-${props.generatedAt || 'export'}.pdf`;

        const drawKpiStrip = (items) => {
            const gap = 4;
            const boxW = (pageWidth - margin * 2 - gap * (items.length - 1)) / items.length;
            items.forEach((item, idx) => {
                const x = margin + idx * (boxW + gap);
                doc.setFillColor(248, 250, 252);
                doc.setDrawColor(226, 232, 240);
                doc.roundedRect(x, cursorY, boxW, 16, 2, 2, 'FD');
                doc.setFont('helvetica', 'bold');
                doc.setFontSize(7.5);
                doc.setTextColor(100, 116, 139);
                doc.text(item.label.toUpperCase(), x + 3.5, cursorY + 5.5);
                doc.setFontSize(10.5);
                doc.setTextColor(...(item.color || [15, 23, 42]));
                doc.text(String(item.value), x + 3.5, cursorY + 12.5);
            });
            cursorY += 22;
        };

        if (props.activeReport === 'due-summary') {
            filename = `supplier-due-summary-${props.generatedAt || 'report'}.pdf`;
            const sum = props.dueSummary?.summary || {};
            const ft = props.dueSummary?.filteredTotals || {};
            drawKpiStrip([
                { label: 'Suppliers with Due', value: `${sum.suppliers_with_due || 0} / ${sum.total_suppliers || 0}` },
                { label: 'Total Purchased', value: fmtPdfAmount(sum.total_purchased) },
                { label: 'Total Paid', value: fmtPdfAmount(sum.total_paid), color: [5, 150, 105] },
                { label: 'Total Net Due', value: fmtPdfAmount(sum.total_net_due), color: [225, 29, 72] },
            ]);

            const body = (props.dueSummary?.rows || []).map((r) => [
                r.name + (r.phone ? `\n${r.phone}` : ''),
                r.short_name || '-',
                String(r.orders_count || 0),
                fmtPdfAmount(r.opening_balance),
                fmtPdfAmount(r.total_purchased),
                fmtPdfAmount(r.total_paid),
                fmtPdfAmount(r.net_due),
                dueStatusLabel(r.status),
            ]);

            autoTable(doc, {
                startY: cursorY,
                margin: { left: margin, right: margin },
                head: [['Supplier', 'Short', 'POs', 'Opening Bal', 'Total Purchased', 'Total Paid', 'Net Due', 'Status']],
                body: body.length ? body : [['No supplier records found.', '', '', '', '', '', '', '']],
                foot: body.length
                    ? [[
                        `Total (${props.dueSummary.rows.length} Suppliers)`,
                        '',
                        String(ft.orders_count || 0),
                        fmtPdfAmount(ft.opening_balance),
                        fmtPdfAmount(ft.total_purchased),
                        fmtPdfAmount(ft.total_paid),
                        fmtPdfAmount(ft.net_due),
                        '',
                    ]]
                    : undefined,
                theme: 'grid',
                styles: { fontSize: 8.5, cellPadding: 2.8, textColor: [15, 23, 42] },
                headStyles: { fillColor: [67, 56, 202], textColor: [255, 255, 255], fontStyle: 'bold' },
                footStyles: { fillColor: [241, 245, 249], textColor: [15, 23, 42], fontStyle: 'bold' },
                columnStyles: {
                    1: { halign: 'center', fontStyle: 'bold' },
                    2: { halign: 'center' },
                    3: { halign: 'right' },
                    4: { halign: 'right' },
                    5: { halign: 'right', textColor: [5, 150, 105] },
                    6: { halign: 'right', fontStyle: 'bold', textColor: [225, 29, 72] },
                    7: { halign: 'center' },
                },
            });
        } else if (props.activeReport === 'payable') {
            filename = `payable-to-supplier-${props.generatedAt || 'report'}.pdf`;
            const ag = props.payableReport?.agingSummary || {};
            const ft = props.payableReport?.filteredTotals || {};
            drawKpiStrip([
                { label: 'Total Payable', value: fmtPdfAmount(ag.total_payable), color: [225, 29, 72] },
                { label: '0-30 Days', value: fmtPdfAmount(ag.bucket_0_30), color: [5, 150, 105] },
                { label: '31-60 Days', value: fmtPdfAmount(ag.bucket_31_60), color: [217, 119, 6] },
                { label: '61-90 / 90+ Days', value: fmtPdfAmount((ag.bucket_61_90 || 0) + (ag.bucket_90_plus || 0)), color: [225, 29, 72] },
            ]);

            const body = (props.payableReport?.rows || []).map((r) => [
                r.reference,
                r.supplier_name,
                r.supplier_short_name || '-',
                r.bill_date ? formatDate(r.bill_date) : '-',
                `${r.age_days}d (${agingLabel(r.aging_bucket).replace('–', '-')})`,
                fmtPdfAmount(r.total_amount),
                fmtPdfAmount(r.paid_amount),
                fmtPdfAmount(r.payable_amount),
            ]);

            autoTable(doc, {
                startY: cursorY,
                margin: { left: margin, right: margin },
                head: [['Bill / Ref', 'Supplier', 'Short', 'Bill Date', 'Aging', 'Bill Total', 'Paid', 'Payable Due']],
                body: body.length ? body : [['No outstanding supplier payables.', '', '', '', '', '', '', '']],
                foot: body.length
                    ? [[
                        `Total Payable (${props.payableReport.rows.length} Bills)`,
                        '',
                        '',
                        '',
                        '',
                        fmtPdfAmount(ft.total_amount),
                        fmtPdfAmount(ft.paid_amount),
                        fmtPdfAmount(ft.payable_amount),
                    ]]
                    : undefined,
                theme: 'grid',
                styles: { fontSize: 8.5, cellPadding: 2.8, textColor: [15, 23, 42] },
                headStyles: { fillColor: [67, 56, 202], textColor: [255, 255, 255], fontStyle: 'bold' },
                footStyles: { fillColor: [241, 245, 249], textColor: [15, 23, 42], fontStyle: 'bold' },
                columnStyles: {
                    0: { fontStyle: 'bold' },
                    2: { halign: 'center', fontStyle: 'bold' },
                    4: { halign: 'center' },
                    5: { halign: 'right' },
                    6: { halign: 'right', textColor: [5, 150, 105] },
                    7: { halign: 'right', fontStyle: 'bold', textColor: [225, 29, 72] },
                },
            });
        } else {
            const sup = props.ledgerReport?.supplier;
            const sum = props.ledgerReport?.summary || {};
            const supSlug = (sup?.short_name || sup?.name || 'supplier').toLowerCase().replace(/[^a-z0-9]+/g, '-');
            filename = `supplier-ledger-${supSlug}-${props.generatedAt || 'report'}.pdf`;

            if (sup) {
                doc.setFont('helvetica', 'bold');
                doc.setFontSize(11);
                doc.setTextColor(15, 23, 42);
                doc.text(`${sup.name}${sup.short_name ? ` [${sup.short_name}]` : ''}`, margin, cursorY);
                doc.setFont('helvetica', 'normal');
                doc.setFontSize(8.5);
                doc.setTextColor(71, 85, 105);
                const infoParts = [];
                if (sup.contact_name) infoParts.push(`Contact: ${sup.contact_name}`);
                if (sup.phone) infoParts.push(`Phone: ${sup.phone}`);
                if (sup.payment_terms) infoParts.push(`Terms: ${sup.payment_terms}`);
                if (ledgerFromDate.value || ledgerToDate.value) {
                    infoParts.push(`Period: ${ledgerFromDate.value || 'Start'} to ${ledgerToDate.value || props.generatedAt}`);
                }
                if (infoParts.length) {
                    doc.text(infoParts.join('  |  '), margin, cursorY + 5);
                    cursorY += 10;
                } else {
                    cursorY += 6;
                }
            }

            drawKpiStrip([
                { label: 'Opening / B/F', value: fmtPdfAmount(sum.opening_balance) },
                { label: 'Purchased (Cr)', value: fmtPdfAmount(sum.period_billed) },
                { label: 'Paid (Dr)', value: fmtPdfAmount(sum.period_paid), color: [5, 150, 105] },
                { label: 'Closing Payable', value: fmtPdfAmount(sum.closing_balance), color: (sum.closing_balance || 0) > 0 ? [225, 29, 72] : [5, 150, 105] },
            ]);

            const body = (props.ledgerReport?.entries || []).map((e) => [
                e.date ? formatDate(e.date) : '-',
                e.reference,
                entryTypeLabel(e.entry_type),
                e.description + (e.account_name ? ` (${e.account_name})` : ''),
                e.debit > 0 ? fmtPdfAmount(e.debit) : '-',
                e.credit > 0 ? fmtPdfAmount(e.credit) : '-',
                fmtPdfAmount(e.running_balance),
            ]);

            autoTable(doc, {
                startY: cursorY,
                margin: { left: margin, right: margin },
                head: [['Date', 'Voucher / Ref', 'Type', 'Particulars', 'Debit (Paid)', 'Credit (Billed)', 'Balance']],
                body: body.length ? body : [['No ledger transactions recorded.', '', '', '', '', '', '']],
                foot: body.length
                    ? [[
                        'Period Totals & Closing Balance',
                        '',
                        '',
                        '',
                        fmtPdfAmount(sum.period_paid),
                        fmtPdfAmount(sum.period_billed),
                        fmtPdfAmount(sum.closing_balance),
                    ]]
                    : undefined,
                theme: 'grid',
                styles: { fontSize: 8, cellPadding: 2.5, textColor: [15, 23, 42] },
                headStyles: { fillColor: [67, 56, 202], textColor: [255, 255, 255], fontStyle: 'bold' },
                footStyles: { fillColor: [241, 245, 249], textColor: [15, 23, 42], fontStyle: 'bold' },
                columnStyles: {
                    0: { cellWidth: 22 },
                    1: { fontStyle: 'bold', cellWidth: 26 },
                    2: { cellWidth: 22 },
                    4: { halign: 'right', textColor: [5, 150, 105] },
                    5: { halign: 'right' },
                    6: { halign: 'right', fontStyle: 'bold' },
                },
            });
        }

        // Page numbers footer
        const pageCount = doc.internal.getNumberOfPages();
        for (let i = 1; i <= pageCount; i++) {
            doc.setPage(i);
            const ph = doc.internal.pageSize.getHeight();
            doc.setFontSize(8);
            doc.setTextColor(148, 163, 184);
            doc.text(`${brand} — ${currentTabMeta.value.label}`, margin, ph - 7);
            doc.text(`Page ${i} of ${pageCount}`, pageWidth - margin, ph - 7, { align: 'right' });
        }

        doc.save(filename);
    } finally {
        pdfExporting.value = false;
    }
}

const isEmbeddedPreview = computed(() => {
    try {
        return typeof window !== 'undefined' && window.self !== window.top;
    } catch {
        return true;
    }
});

const printPageUrl = computed(() => {
    const params = { type: props.activeReport };
    if (props.printToken) {
        params.pt = props.printToken;
    }
    if (props.activeReport === 'due-summary') {
        if (dueSearch.value) params.search = dueSearch.value;
        if (dueStatus.value && dueStatus.value !== 'all') params.status = dueStatus.value;
    } else if (props.activeReport === 'payable') {
        if (payableSearch.value) params.search = payableSearch.value;
        if (payableSupplierId.value) params.supplier_id = payableSupplierId.value;
        if (payableAging.value && payableAging.value !== 'all') params.aging = payableAging.value;
    } else if (props.activeReport === 'ledger') {
        if (ledgerSupplierId.value) params.supplier_id = ledgerSupplierId.value;
        if (ledgerFromDate.value) params.from_date = ledgerFromDate.value;
        if (ledgerToDate.value) params.to_date = ledgerToDate.value;
    }
    return route('vendor-reports.print', params);
});

const printPageAutoUrl = computed(() => {
    const sep = printPageUrl.value.includes('?') ? '&' : '?';
    return `${printPageUrl.value}${sep}autoprint=1`;
});

function triggerIframePrint() {
    try {
        const frame = printIframeRef.value;
        if (frame && frame.contentWindow) {
            frame.contentWindow.focus();
            frame.contentWindow.print();
            return;
        }
    } catch {
        // Fallback below
    }
    try {
        window.print();
    } catch {
        // Handled by preview modal actions
    }
}

function openPrintModal() {
    showPrintModal.value = true;
}

function handlePrintIframeLoad() {
    // Ready for one-click printing
}
</script>

<template>
    <Head :title="`${currentTabMeta.label} — Procurement Reports`" />

    <AppLayout :title="currentTabMeta.label" :subtitle="currentTabMeta.subtitle">
        <div class="space-y-6">
            <!-- Top Navigation Tabs & Actions -->
            <div class="bg-white rounded-2xl border border-slate-200/80 shadow-xs p-3 sm:p-4 flex flex-col lg:flex-row lg:items-center lg:justify-between gap-3 print:hidden">
                <div class="flex flex-wrap items-center gap-1.5">
                    <Link
                        v-for="tab in reportTabs"
                        :key="tab.key"
                        :href="route(tab.routeName)"
                        class="px-3.5 py-2 rounded-xl text-xs font-bold transition-all flex items-center gap-2"
                        :class="activeReport === tab.key
                            ? 'bg-indigo-600 text-white shadow-sm'
                            : 'text-slate-600 hover:bg-slate-100 hover:text-slate-900'"
                    >
                        <svg v-if="tab.key === 'due-summary'" class="w-4 h-4 shrink-0" fill="none" viewBox="0 0 24 24" stroke="currentColor" stroke-width="2">
                            <path stroke-linecap="round" stroke-linejoin="round" d="M9 17v-2m3 2v-4m3 4v-6m2 10H7a2 2 0 01-2-2V5a2 2 0 012-2h5.586a1 1 0 01.707.293l5.414 5.414a1 1 0 01.293.707V19a2 2 0 01-2 2z" />
                        </svg>
                        <svg v-else-if="tab.key === 'payable'" class="w-4 h-4 shrink-0" fill="none" viewBox="0 0 24 24" stroke="currentColor" stroke-width="2">
                            <path stroke-linecap="round" stroke-linejoin="round" d="M12 8c-1.657 0-3 .895-3 2s1.343 2 3 2 3 .895 3 2-1.343 2-3 2m0-8c1.11 0 2.08.402 2.599 1M12 8V7m0 1v8m0 0v1m0-1c-1.11 0-2.08-.402-2.599-1M21 12a9 9 0 11-18 0 9 9 0 0118 0z" />
                        </svg>
                        <svg v-else class="w-4 h-4 shrink-0" fill="none" viewBox="0 0 24 24" stroke="currentColor" stroke-width="2">
                            <path stroke-linecap="round" stroke-linejoin="round" d="M12 6.253v13m0-13C10.832 5.477 9.246 5 7.5 5S4.168 5.477 3 6.253v13C4.168 18.477 5.754 18 7.5 18s3.332.477 4.5 1.253m0-13C13.168 5.477 14.754 5 16.5 5c1.747 0 3.332.477 4.5 1.253v13C19.832 18.477 18.247 18 16.5 18c-1.746 0-3.332.477-4.5 1.253" />
                        </svg>
                        <span>{{ tab.label }}</span>
                    </Link>
                </div>

                <div class="flex flex-wrap items-center gap-2 shrink-0">
                    <button
                        type="button"
                        @click="exportCsv"
                        class="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl border border-slate-200 bg-white text-xs font-bold text-slate-700 hover:bg-slate-50 transition"
                    >
                        <svg class="w-4 h-4 text-slate-500" fill="none" viewBox="0 0 24 24" stroke="currentColor" stroke-width="2">
                            <path stroke-linecap="round" stroke-linejoin="round" d="M4 16v1a3 3 0 003 3h10a3 3 0 003-3v-1m-4-4l-4 4m0 0l-4-4m4 4V4" />
                        </svg>
                        Export CSV
                    </button>
                    <button
                        type="button"
                        @click="exportPdf"
                        :disabled="pdfExporting"
                        class="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl border border-rose-200 bg-rose-50 text-xs font-bold text-rose-700 hover:bg-rose-100 disabled:opacity-60 transition"
                    >
                        <svg class="w-4 h-4 text-rose-600" fill="none" viewBox="0 0 24 24" stroke="currentColor" stroke-width="2">
                            <path stroke-linecap="round" stroke-linejoin="round" d="M7 21h10a2 2 0 002-2V9.414a1 1 0 00-.293-.707l-5.414-5.414A1 1 0 0012.586 3H7a2 2 0 00-2 2v14a2 2 0 002 2z" />
                        </svg>
                        {{ pdfExporting ? 'Generating PDF...' : 'Export to PDF' }}
                    </button>
                    <button
                        type="button"
                        @click="openPrintModal"
                        class="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-slate-900 text-xs font-bold text-white hover:bg-slate-800 transition"
                    >
                        <svg class="w-4 h-4" fill="none" viewBox="0 0 24 24" stroke="currentColor" stroke-width="2">
                            <path stroke-linecap="round" stroke-linejoin="round" d="M17 17h2a2 2 0 002-2v-4a2 2 0 00-2-2H5a2 2 0 00-2 2v4a2 2 0 002 2h2m2 4h6a2 2 0 002-2v-4a2 2 0 00-2-2H9a2 2 0 00-2 2v4a2 2 0 002 2zm8-12V5a2 2 0 00-2-2H9a2 2 0 00-2 2v4h10z" />
                        </svg>
                        Print
                    </button>
                </div>
            </div>

            <!-- Print Header -->
            <div class="hidden print:block border-b border-slate-300 pb-3 mb-4">
                <div class="flex items-baseline justify-between">
                    <h1 class="text-xl font-bold text-slate-900">{{ currentTabMeta.label }}</h1>
                    <span class="text-xs text-slate-500">Generated: {{ formatDate(generatedAt) }}</span>
                </div>
                <p class="text-xs text-slate-600 mt-0.5">{{ currentTabMeta.subtitle }}</p>
            </div>

            <!-- ========================================================= -->
            <!-- 1) SUPPLIER DUE SUMMARY                                    -->
            <!-- ========================================================= -->
            <template v-if="activeReport === 'due-summary'">
                <!-- KPI Cards -->
                <div class="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-4">
                    <div class="bg-white rounded-2xl border border-slate-200/80 shadow-xs p-5">
                        <div class="text-[11px] font-bold uppercase tracking-wider text-slate-400">Suppliers with Due</div>
                        <div class="mt-2 flex items-baseline gap-2">
                            <span class="text-2xl font-extrabold text-slate-900 tabular-nums">{{ dueSummary.summary?.suppliers_with_due || 0 }}</span>
                            <span class="text-xs font-semibold text-slate-400">/ {{ dueSummary.summary?.total_suppliers || 0 }} total</span>
                        </div>
                        <div class="mt-1 text-xs text-slate-500">Active vendor payable accounts</div>
                    </div>

                    <div class="bg-white rounded-2xl border border-slate-200/80 shadow-xs p-5">
                        <div class="text-[11px] font-bold uppercase tracking-wider text-slate-400">Total Purchased</div>
                        <div class="mt-2 text-2xl font-extrabold text-slate-900 tabular-nums">
                            <CurrencyDisplay :amount="dueSummary.summary?.total_purchased || 0" />
                        </div>
                        <div class="mt-1 text-xs text-slate-500">
                            Opening Bal: <CurrencyDisplay :amount="dueSummary.summary?.total_opening || 0" />
                        </div>
                    </div>

                    <div class="bg-white rounded-2xl border border-slate-200/80 shadow-xs p-5">
                        <div class="text-[11px] font-bold uppercase tracking-wider text-slate-400">Total Paid</div>
                        <div class="mt-2 text-2xl font-extrabold text-emerald-600 tabular-nums">
                            <CurrencyDisplay :amount="dueSummary.summary?.total_paid || 0" />
                        </div>
                        <div class="mt-1 text-xs text-slate-500">Disbursed to suppliers</div>
                    </div>

                    <div class="bg-white rounded-2xl border border-rose-200/80 shadow-xs p-5 bg-gradient-to-br from-white to-rose-50/40">
                        <div class="text-[11px] font-bold uppercase tracking-wider text-rose-500">Total Net Due</div>
                        <div class="mt-2 text-2xl font-extrabold text-rose-600 tabular-nums">
                            <CurrencyDisplay :amount="dueSummary.summary?.total_net_due || 0" />
                        </div>
                        <div class="mt-1 text-xs text-rose-600/80">Outstanding payable balance</div>
                    </div>
                </div>

                <!-- Filters -->
                <div class="bg-white rounded-2xl border border-slate-200/80 shadow-xs p-4 flex flex-col sm:flex-row items-stretch sm:items-center gap-3 print:hidden">
                    <div class="relative flex-1">
                        <svg class="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2" fill="none" viewBox="0 0 24 24" stroke="currentColor" stroke-width="2">
                            <path stroke-linecap="round" stroke-linejoin="round" d="M21 21l-6-6m2-5a7 7 0 11-14 0 7 7 0 0114 0z" />
                        </svg>
                        <input
                            v-model="dueSearch"
                            @input="debouncedDueSearch"
                            type="text"
                            placeholder="Search by supplier name, short name (e.g. TMI), contact, or phone..."
                            class="w-full pl-10 pr-4 py-2 text-sm border border-slate-200 rounded-xl focus:ring-2 focus:ring-indigo-500 focus:border-indigo-500"
                        />
                    </div>
                    <select
                        v-model="dueStatus"
                        @change="applyDueFilters"
                        class="px-3.5 py-2 text-sm font-semibold text-slate-700 border border-slate-200 rounded-xl focus:ring-2 focus:ring-indigo-500 focus:border-indigo-500 bg-white"
                    >
                        <option value="all">All Statuses</option>
                        <option value="with_due">With Outstanding Due</option>
                        <option value="due">Unpaid / Due Only</option>
                        <option value="partial">Partially Paid</option>
                        <option value="settled">Settled</option>
                    </select>
                    <button
                        v-if="dueSearch || dueStatus !== 'all'"
                        type="button"
                        @click="resetDueFilters"
                        class="px-3.5 py-2 text-xs font-bold text-slate-600 hover:text-slate-900 border border-slate-200 rounded-xl hover:bg-slate-50 transition"
                    >
                        Reset
                    </button>
                </div>

                <!-- Due Summary Table -->
                <div class="bg-white rounded-2xl border border-slate-200/80 shadow-xs overflow-hidden">
                    <div class="overflow-x-auto">
                        <table class="min-w-full divide-y divide-slate-200">
                            <thead class="bg-slate-50">
                                <tr>
                                    <th class="px-4 py-3 text-left text-[11px] font-bold uppercase tracking-wider text-slate-500">Supplier</th>
                                    <th class="px-4 py-3 text-left text-[11px] font-bold uppercase tracking-wider text-slate-500">Short Name</th>
                                    <th class="px-4 py-3 text-center text-[11px] font-bold uppercase tracking-wider text-slate-500">POs</th>
                                    <th class="px-4 py-3 text-right text-[11px] font-bold uppercase tracking-wider text-slate-500">Opening Bal</th>
                                    <th class="px-4 py-3 text-right text-[11px] font-bold uppercase tracking-wider text-slate-500">Total Purchased</th>
                                    <th class="px-4 py-3 text-right text-[11px] font-bold uppercase tracking-wider text-slate-500">Total Paid</th>
                                    <th class="px-4 py-3 text-right text-[11px] font-bold uppercase tracking-wider text-slate-500">Net Due</th>
                                    <th class="px-4 py-3 text-center text-[11px] font-bold uppercase tracking-wider text-slate-500">Status</th>
                                    <th class="px-4 py-3 text-right text-[11px] font-bold uppercase tracking-wider text-slate-500 print:hidden">Action</th>
                                </tr>
                            </thead>
                            <tbody class="divide-y divide-slate-100">
                                <tr v-if="!dueSummary.rows?.length">
                                    <td colspan="9" class="px-6 py-12 text-center">
                                        <div class="text-sm font-semibold text-slate-700">No supplier records found</div>
                                        <p class="text-xs text-slate-400 mt-1">Add vendors or adjust your search/status filters to view due summaries.</p>
                                    </td>
                                </tr>
                                <tr
                                    v-for="row in dueSummary.rows"
                                    :key="row.id"
                                    class="hover:bg-slate-50/80 transition"
                                >
                                    <td class="px-4 py-3.5">
                                        <div class="text-sm font-bold text-slate-900">{{ row.name }}</div>
                                        <div class="text-xs text-slate-500 mt-0.5">
                                            {{ row.contact_name || 'No contact' }}<span v-if="row.phone"> · {{ row.phone }}</span>
                                        </div>
                                    </td>
                                    <td class="px-4 py-3.5">
                                        <span
                                            v-if="row.short_name"
                                            class="inline-flex items-center px-2.5 py-0.5 rounded-lg text-xs font-extrabold font-mono tracking-wide bg-indigo-50 text-indigo-700 border border-indigo-200/70"
                                        >
                                            {{ row.short_name }}
                                        </span>
                                        <span v-else class="text-xs text-slate-400">—</span>
                                    </td>
                                    <td class="px-4 py-3.5 text-center">
                                        <span class="text-sm font-bold text-slate-700 tabular-nums">{{ row.orders_count }}</span>
                                        <div v-if="row.unpaid_orders_count > 0" class="text-[10px] font-semibold text-rose-500">
                                            {{ row.unpaid_orders_count }} unpaid
                                        </div>
                                    </td>
                                    <td class="px-4 py-3.5 text-right text-sm font-medium text-slate-600 tabular-nums">
                                        <CurrencyDisplay :amount="row.opening_balance" />
                                    </td>
                                    <td class="px-4 py-3.5 text-right text-sm font-semibold text-slate-900 tabular-nums">
                                        <CurrencyDisplay :amount="row.total_purchased" />
                                    </td>
                                    <td class="px-4 py-3.5 text-right text-sm font-semibold text-emerald-600 tabular-nums">
                                        <CurrencyDisplay :amount="row.total_paid" />
                                    </td>
                                    <td class="px-4 py-3.5 text-right text-sm font-extrabold tabular-nums" :class="row.net_due > 0 ? 'text-rose-600' : 'text-emerald-600'">
                                        <CurrencyDisplay :amount="row.net_due" />
                                    </td>
                                    <td class="px-4 py-3.5 text-center">
                                        <span class="inline-flex items-center px-2.5 py-0.5 rounded-full text-[11px] font-bold border" :class="dueStatusBadgeClass(row.status)">
                                            {{ dueStatusLabel(row.status) }}
                                        </span>
                                    </td>
                                    <td class="px-4 py-3.5 text-right print:hidden">
                                        <Link
                                            :href="route('vendor-reports.ledger', { supplier_id: row.supplier_id })"
                                            class="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg text-xs font-bold text-indigo-600 hover:text-indigo-700 hover:bg-indigo-50 transition"
                                        >
                                            Ledger
                                            <svg class="w-3.5 h-3.5" fill="none" viewBox="0 0 24 24" stroke="currentColor" stroke-width="2">
                                                <path stroke-linecap="round" stroke-linejoin="round" d="M9 5l7 7-7 7" />
                                            </svg>
                                        </Link>
                                    </td>
                                </tr>
                            </tbody>
                            <tfoot v-if="dueSummary.rows?.length" class="bg-slate-50 border-t-2 border-slate-200">
                                <tr>
                                    <td colspan="2" class="px-4 py-3.5 text-xs font-extrabold uppercase tracking-wider text-slate-600">
                                        Total ({{ dueSummary.rows.length }} Suppliers)
                                    </td>
                                    <td class="px-4 py-3.5 text-center text-sm font-extrabold text-slate-900 tabular-nums">
                                        {{ dueSummary.filteredTotals?.orders_count || 0 }}
                                    </td>
                                    <td class="px-4 py-3.5 text-right text-sm font-bold text-slate-700 tabular-nums">
                                        <CurrencyDisplay :amount="dueSummary.filteredTotals?.opening_balance || 0" />
                                    </td>
                                    <td class="px-4 py-3.5 text-right text-sm font-extrabold text-slate-900 tabular-nums">
                                        <CurrencyDisplay :amount="dueSummary.filteredTotals?.total_purchased || 0" />
                                    </td>
                                    <td class="px-4 py-3.5 text-right text-sm font-extrabold text-emerald-700 tabular-nums">
                                        <CurrencyDisplay :amount="dueSummary.filteredTotals?.total_paid || 0" />
                                    </td>
                                    <td class="px-4 py-3.5 text-right text-sm font-extrabold text-rose-700 tabular-nums">
                                        <CurrencyDisplay :amount="dueSummary.filteredTotals?.net_due || 0" />
                                    </td>
                                    <td colspan="2" class="px-4 py-3.5"></td>
                                </tr>
                            </tfoot>
                        </table>
                    </div>
                </div>
            </template>

            <!-- ========================================================= -->
            <!-- 2) PAYABLE TO SUPPLIER                                     -->
            <!-- ========================================================= -->
            <template v-else-if="activeReport === 'payable'">
                <!-- Aging KPI Cards -->
                <div class="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-3.5">
                    <button
                        type="button"
                        @click="selectAgingBucket('all')"
                        class="text-left bg-white rounded-2xl border p-4 shadow-xs transition"
                        :class="payableAging === 'all' ? 'border-indigo-500 ring-2 ring-indigo-500/20' : 'border-slate-200/80 hover:border-slate-300'"
                    >
                        <div class="text-[11px] font-bold uppercase tracking-wider text-slate-400">Total Payable</div>
                        <div class="mt-1.5 text-xl font-extrabold text-rose-600 tabular-nums">
                            <CurrencyDisplay :amount="payableReport.agingSummary?.total_payable || 0" />
                        </div>
                        <div class="mt-1 text-[11px] font-medium text-slate-500">
                            {{ payableReport.agingSummary?.bills_count || 0 }} open bills · {{ payableReport.agingSummary?.suppliers_count || 0 }} vendors
                        </div>
                    </button>

                    <button
                        type="button"
                        @click="selectAgingBucket('0_30')"
                        class="text-left bg-white rounded-2xl border p-4 shadow-xs transition"
                        :class="payableAging === '0_30' ? 'border-emerald-500 ring-2 ring-emerald-500/20' : 'border-slate-200/80 hover:border-slate-300'"
                    >
                        <div class="text-[11px] font-bold uppercase tracking-wider text-emerald-600">0–30 Days</div>
                        <div class="mt-1.5 text-xl font-extrabold text-slate-900 tabular-nums">
                            <CurrencyDisplay :amount="payableReport.agingSummary?.bucket_0_30 || 0" />
                        </div>
                        <div class="mt-1 text-[11px] text-slate-500">Current payables</div>
                    </button>

                    <button
                        type="button"
                        @click="selectAgingBucket('31_60')"
                        class="text-left bg-white rounded-2xl border p-4 shadow-xs transition"
                        :class="payableAging === '31_60' ? 'border-amber-500 ring-2 ring-amber-500/20' : 'border-slate-200/80 hover:border-slate-300'"
                    >
                        <div class="text-[11px] font-bold uppercase tracking-wider text-amber-600">31–60 Days</div>
                        <div class="mt-1.5 text-xl font-extrabold text-slate-900 tabular-nums">
                            <CurrencyDisplay :amount="payableReport.agingSummary?.bucket_31_60 || 0" />
                        </div>
                        <div class="mt-1 text-[11px] text-slate-500">Moderate aging</div>
                    </button>

                    <button
                        type="button"
                        @click="selectAgingBucket('61_90')"
                        class="text-left bg-white rounded-2xl border p-4 shadow-xs transition"
                        :class="payableAging === '61_90' ? 'border-orange-500 ring-2 ring-orange-500/20' : 'border-slate-200/80 hover:border-slate-300'"
                    >
                        <div class="text-[11px] font-bold uppercase tracking-wider text-orange-600">61–90 Days</div>
                        <div class="mt-1.5 text-xl font-extrabold text-slate-900 tabular-nums">
                            <CurrencyDisplay :amount="payableReport.agingSummary?.bucket_61_90 || 0" />
                        </div>
                        <div class="mt-1 text-[11px] text-slate-500">Follow-up required</div>
                    </button>

                    <button
                        type="button"
                        @click="selectAgingBucket('90_plus')"
                        class="text-left bg-white rounded-2xl border p-4 shadow-xs transition"
                        :class="payableAging === '90_plus' ? 'border-rose-500 ring-2 ring-rose-500/20' : 'border-slate-200/80 hover:border-slate-300'"
                    >
                        <div class="text-[11px] font-bold uppercase tracking-wider text-rose-600">90+ Days</div>
                        <div class="mt-1.5 text-xl font-extrabold text-rose-600 tabular-nums">
                            <CurrencyDisplay :amount="payableReport.agingSummary?.bucket_90_plus || 0" />
                        </div>
                        <div class="mt-1 text-[11px] text-rose-500">Overdue payables</div>
                    </button>
                </div>

                <!-- Filters -->
                <div class="bg-white rounded-2xl border border-slate-200/80 shadow-xs p-4 flex flex-col lg:flex-row items-stretch lg:items-center gap-3 print:hidden">
                    <div class="relative flex-1">
                        <svg class="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2" fill="none" viewBox="0 0 24 24" stroke="currentColor" stroke-width="2">
                            <path stroke-linecap="round" stroke-linejoin="round" d="M21 21l-6-6m2-5a7 7 0 11-14 0 7 7 0 0114 0z" />
                        </svg>
                        <input
                            v-model="payableSearch"
                            @input="debouncedPayableSearch"
                            type="text"
                            placeholder="Search PO number, supplier name, or short name..."
                            class="w-full pl-10 pr-4 py-2 text-sm border border-slate-200 rounded-xl focus:ring-2 focus:ring-indigo-500 focus:border-indigo-500"
                        />
                    </div>

                    <select
                        v-model="payableSupplierId"
                        @change="applyPayableFilters"
                        class="px-3.5 py-2 text-sm font-semibold text-slate-700 border border-slate-200 rounded-xl focus:ring-2 focus:ring-indigo-500 focus:border-indigo-500 bg-white"
                    >
                        <option value="">All Suppliers</option>
                        <option v-for="s in suppliers" :key="s.id" :value="String(s.id)">
                            {{ formatSupplierOption(s) }}
                        </option>
                    </select>

                    <select
                        v-model="payableAging"
                        @change="applyPayableFilters"
                        class="px-3.5 py-2 text-sm font-semibold text-slate-700 border border-slate-200 rounded-xl focus:ring-2 focus:ring-indigo-500 focus:border-indigo-500 bg-white"
                    >
                        <option value="all">All Aging Buckets</option>
                        <option value="0_30">0–30 Days</option>
                        <option value="31_60">31–60 Days</option>
                        <option value="61_90">61–90 Days</option>
                        <option value="90_plus">90+ Days</option>
                    </select>

                    <button
                        v-if="payableSearch || payableSupplierId || payableAging !== 'all'"
                        type="button"
                        @click="resetPayableFilters"
                        class="px-3.5 py-2 text-xs font-bold text-slate-600 hover:text-slate-900 border border-slate-200 rounded-xl hover:bg-slate-50 transition"
                    >
                        Reset
                    </button>

                    <Link
                        :href="route('vendor-dues.index')"
                        class="inline-flex items-center justify-center gap-1.5 px-4 py-2 rounded-xl bg-indigo-600 text-xs font-bold text-white hover:bg-indigo-700 transition shrink-0"
                    >
                        Settle Dues
                    </Link>
                </div>

                <!-- Payables Table -->
                <div class="bg-white rounded-2xl border border-slate-200/80 shadow-xs overflow-hidden">
                    <div class="overflow-x-auto">
                        <table class="min-w-full divide-y divide-slate-200">
                            <thead class="bg-slate-50">
                                <tr>
                                    <th class="px-4 py-3 text-left text-[11px] font-bold uppercase tracking-wider text-slate-500">Bill / Ref</th>
                                    <th class="px-4 py-3 text-left text-[11px] font-bold uppercase tracking-wider text-slate-500">Supplier</th>
                                    <th class="px-4 py-3 text-left text-[11px] font-bold uppercase tracking-wider text-slate-500">Bill Date</th>
                                    <th class="px-4 py-3 text-center text-[11px] font-bold uppercase tracking-wider text-slate-500">Aging</th>
                                    <th class="px-4 py-3 text-right text-[11px] font-bold uppercase tracking-wider text-slate-500">Bill Total</th>
                                    <th class="px-4 py-3 text-right text-[11px] font-bold uppercase tracking-wider text-slate-500">Paid</th>
                                    <th class="px-4 py-3 text-right text-[11px] font-bold uppercase tracking-wider text-slate-500">Payable Due</th>
                                    <th class="px-4 py-3 text-right text-[11px] font-bold uppercase tracking-wider text-slate-500 print:hidden">Action</th>
                                </tr>
                            </thead>
                            <tbody class="divide-y divide-slate-100">
                                <tr v-if="!payableReport.rows?.length">
                                    <td colspan="8" class="px-6 py-12 text-center">
                                        <div class="text-sm font-semibold text-emerald-700">No outstanding supplier payables</div>
                                        <p class="text-xs text-slate-400 mt-1">All purchase bills matching your filters have been settled.</p>
                                    </td>
                                </tr>
                                <tr
                                    v-for="row in payableReport.rows"
                                    :key="row.id"
                                    class="hover:bg-slate-50/80 transition"
                                >
                                    <td class="px-4 py-3.5">
                                        <div class="text-sm font-bold font-mono text-slate-900">{{ row.reference }}</div>
                                        <div class="text-[11px] text-slate-500 mt-0.5">
                                            {{ row.type === 'opening_balance' ? 'Opening Balance' : (row.notes || 'Purchase Order') }}
                                        </div>
                                    </td>
                                    <td class="px-4 py-3.5">
                                        <div class="flex items-center gap-2">
                                            <span
                                                v-if="row.supplier_short_name"
                                                class="px-2 py-0.5 rounded-md text-[11px] font-extrabold font-mono bg-indigo-50 text-indigo-700 border border-indigo-200/70"
                                            >
                                                {{ row.supplier_short_name }}
                                            </span>
                                            <span class="text-sm font-semibold text-slate-900">{{ row.supplier_name }}</span>
                                        </div>
                                        <div v-if="row.supplier_phone" class="text-xs text-slate-400 mt-0.5">{{ row.supplier_phone }}</div>
                                    </td>
                                    <td class="px-4 py-3.5">
                                        <div class="text-sm font-medium text-slate-700">{{ formatDate(row.bill_date) }}</div>
                                        <div v-if="row.due_date" class="text-[11px] text-slate-400">Expected: {{ formatDate(row.due_date) }}</div>
                                    </td>
                                    <td class="px-4 py-3.5 text-center">
                                        <span class="inline-flex items-center px-2.5 py-0.5 rounded-full text-[11px] font-bold border" :class="agingBadgeClass(row.aging_bucket)">
                                            {{ row.age_days }}d · {{ agingLabel(row.aging_bucket) }}
                                        </span>
                                    </td>
                                    <td class="px-4 py-3.5 text-right text-sm font-semibold text-slate-800 tabular-nums">
                                        <CurrencyDisplay :amount="row.total_amount" />
                                    </td>
                                    <td class="px-4 py-3.5 text-right text-sm font-semibold text-emerald-600 tabular-nums">
                                        <CurrencyDisplay :amount="row.paid_amount" />
                                    </td>
                                    <td class="px-4 py-3.5 text-right text-sm font-extrabold text-rose-600 tabular-nums">
                                        <CurrencyDisplay :amount="row.payable_amount" />
                                    </td>
                                    <td class="px-4 py-3.5 text-right print:hidden">
                                        <Link
                                            :href="route('vendor-reports.ledger', { supplier_id: row.supplier_id })"
                                            class="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg text-xs font-bold text-indigo-600 hover:text-indigo-700 hover:bg-indigo-50 transition"
                                        >
                                            Ledger
                                        </Link>
                                    </td>
                                </tr>
                            </tbody>
                            <tfoot v-if="payableReport.rows?.length" class="bg-slate-50 border-t-2 border-slate-200">
                                <tr>
                                    <td colspan="4" class="px-4 py-3.5 text-xs font-extrabold uppercase tracking-wider text-slate-600">
                                        Total Payable ({{ payableReport.rows.length }} Bills)
                                    </td>
                                    <td class="px-4 py-3.5 text-right text-sm font-extrabold text-slate-900 tabular-nums">
                                        <CurrencyDisplay :amount="payableReport.filteredTotals?.total_amount || 0" />
                                    </td>
                                    <td class="px-4 py-3.5 text-right text-sm font-extrabold text-emerald-700 tabular-nums">
                                        <CurrencyDisplay :amount="payableReport.filteredTotals?.paid_amount || 0" />
                                    </td>
                                    <td class="px-4 py-3.5 text-right text-sm font-extrabold text-rose-700 tabular-nums">
                                        <CurrencyDisplay :amount="payableReport.filteredTotals?.payable_amount || 0" />
                                    </td>
                                    <td class="px-4 py-3.5 print:hidden"></td>
                                </tr>
                            </tfoot>
                        </table>
                    </div>
                </div>
            </template>

            <!-- ========================================================= -->
            <!-- 3) SUPPLIER LEDGER                                         -->
            <!-- ========================================================= -->
            <template v-else-if="activeReport === 'ledger'">
                <!-- Empty state if workspace has no suppliers yet -->
                <div v-if="!suppliers.length" class="bg-white rounded-2xl border border-slate-200/80 shadow-xs p-12 text-center">
                    <div class="w-12 h-12 rounded-2xl bg-indigo-50 text-indigo-600 flex items-center justify-center mx-auto mb-3">
                        <svg class="w-6 h-6" fill="none" viewBox="0 0 24 24" stroke="currentColor" stroke-width="2">
                            <path stroke-linecap="round" stroke-linejoin="round" d="M17 20h5v-2a3 3 0 00-5.356-1.857M17 20H7m10 0v-2c0-.656-.126-1.283-.356-1.857M7 20H2v-2a3 3 0 015.356-1.857M7 20v-2c0-.656.126-1.283.356-1.857m0 0a5.002 5.002 0 019.288 0M15 7a3 3 0 11-6 0 3 3 0 016 0z" />
                        </svg>
                    </div>
                    <h3 class="text-base font-bold text-slate-900">No Suppliers Found</h3>
                    <p class="text-sm text-slate-500 mt-1 max-w-md mx-auto">
                        Create your first vendor/supplier to start tracking purchase bills, payment disbursements, and chronological account statements.
                    </p>
                    <Link
                        :href="route('vendors.index')"
                        class="inline-flex items-center gap-2 mt-5 px-4 py-2.5 rounded-xl bg-indigo-600 text-xs font-bold text-white hover:bg-indigo-700 transition"
                    >
                        Go to Vendors & Suppliers
                    </Link>
                </div>

                <template v-else>
                    <!-- Ledger Filter Bar -->
                    <div class="bg-white rounded-2xl border border-slate-200/80 shadow-xs p-4 grid grid-cols-1 md:grid-cols-12 gap-3 items-end print:hidden">
                        <div class="md:col-span-5">
                            <label class="block text-[11px] font-bold uppercase tracking-wider text-slate-500 mb-1.5">Select Supplier</label>
                            <select
                                v-model="ledgerSupplierId"
                                @change="applyLedgerFilters"
                                class="w-full px-3.5 py-2 text-sm font-semibold text-slate-800 border border-slate-200 rounded-xl focus:ring-2 focus:ring-indigo-500 focus:border-indigo-500 bg-white"
                            >
                                <option v-for="s in suppliers" :key="s.id" :value="String(s.id)">
                                    {{ formatSupplierOption(s) }}
                                </option>
                            </select>
                        </div>

                        <div class="md:col-span-3">
                            <label class="block text-[11px] font-bold uppercase tracking-wider text-slate-500 mb-1.5">From Date</label>
                            <input
                                v-model="ledgerFromDate"
                                @change="applyLedgerFilters"
                                type="date"
                                class="w-full px-3.5 py-2 text-sm border border-slate-200 rounded-xl focus:ring-2 focus:ring-indigo-500 focus:border-indigo-500"
                            />
                        </div>

                        <div class="md:col-span-3">
                            <label class="block text-[11px] font-bold uppercase tracking-wider text-slate-500 mb-1.5">To Date</label>
                            <input
                                v-model="ledgerToDate"
                                @change="applyLedgerFilters"
                                type="date"
                                class="w-full px-3.5 py-2 text-sm border border-slate-200 rounded-xl focus:ring-2 focus:ring-indigo-500 focus:border-indigo-500"
                            />
                        </div>

                        <div class="md:col-span-1 flex items-center justify-end">
                            <button
                                v-if="ledgerFromDate || ledgerToDate"
                                type="button"
                                @click="clearLedgerDates"
                                class="w-full px-3 py-2 text-xs font-bold text-slate-600 hover:text-slate-900 border border-slate-200 rounded-xl hover:bg-slate-50 transition"
                            >
                                Clear
                            </button>
                        </div>
                    </div>

                    <!-- Selected Supplier Statement Card -->
                    <div v-if="ledgerReport.supplier" class="bg-white rounded-2xl border border-slate-200/80 shadow-xs p-5 flex flex-col md:flex-row md:items-center md:justify-between gap-4">
                        <div>
                            <div class="flex items-center gap-2.5 flex-wrap">
                                <h2 class="text-lg font-extrabold text-slate-900">{{ ledgerReport.supplier.name }}</h2>
                                <span
                                    v-if="ledgerReport.supplier.short_name"
                                    class="inline-flex items-center px-2.5 py-0.5 rounded-lg text-xs font-extrabold font-mono bg-indigo-50 text-indigo-700 border border-indigo-200"
                                >
                                    {{ ledgerReport.supplier.short_name }}
                                </span>
                                <span class="text-xs font-semibold text-slate-400">Terms: {{ ledgerReport.supplier.payment_terms }}</span>
                            </div>
                            <div class="mt-1.5 flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-slate-500">
                                <span v-if="ledgerReport.supplier.contact_name">Contact: <strong class="text-slate-700">{{ ledgerReport.supplier.contact_name }}</strong></span>
                                <span v-if="ledgerReport.supplier.phone">Phone: <strong class="text-slate-700">{{ ledgerReport.supplier.phone }}</strong></span>
                                <span v-if="ledgerReport.supplier.email">Email: {{ ledgerReport.supplier.email }}</span>
                                <span v-if="ledgerReport.supplier.address">{{ ledgerReport.supplier.address }}</span>
                            </div>
                        </div>
                        <div class="text-left md:text-right shrink-0">
                            <div class="text-[11px] font-bold uppercase tracking-wider text-slate-400">Statement Period</div>
                            <div class="text-sm font-bold text-slate-700 mt-0.5">
                                <template v-if="ledgerFromDate || ledgerToDate">
                                    {{ ledgerFromDate ? formatDate(ledgerFromDate) : 'Beginning' }} — {{ ledgerToDate ? formatDate(ledgerToDate) : formatDate(generatedAt) }}
                                </template>
                                <template v-else>
                                    All Transactions up to {{ formatDate(generatedAt) }}
                                </template>
                            </div>
                        </div>
                    </div>

                    <!-- Ledger Summary KPIs -->
                    <div class="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-4">
                        <div class="bg-white rounded-2xl border border-slate-200/80 shadow-xs p-5">
                            <div class="text-[11px] font-bold uppercase tracking-wider text-slate-400">Opening / B/F Balance</div>
                            <div class="mt-2 text-2xl font-extrabold text-slate-800 tabular-nums">
                                <CurrencyDisplay :amount="ledgerReport.summary?.opening_balance || 0" />
                            </div>
                            <div class="mt-1 text-xs text-slate-500">Payable at start of period</div>
                        </div>

                        <div class="bg-white rounded-2xl border border-slate-200/80 shadow-xs p-5">
                            <div class="text-[11px] font-bold uppercase tracking-wider text-indigo-500">Purchased (Credit)</div>
                            <div class="mt-2 text-2xl font-extrabold text-slate-900 tabular-nums">
                                <CurrencyDisplay :amount="ledgerReport.summary?.period_billed || 0" />
                            </div>
                            <div class="mt-1 text-xs text-slate-500">Total purchase bills in period</div>
                        </div>

                        <div class="bg-white rounded-2xl border border-slate-200/80 shadow-xs p-5">
                            <div class="text-[11px] font-bold uppercase tracking-wider text-emerald-600">Paid (Debit)</div>
                            <div class="mt-2 text-2xl font-extrabold text-emerald-600 tabular-nums">
                                <CurrencyDisplay :amount="ledgerReport.summary?.period_paid || 0" />
                            </div>
                            <div class="mt-1 text-xs text-slate-500">Total disbursements in period</div>
                        </div>

                        <div class="bg-white rounded-2xl border border-rose-200/80 shadow-xs p-5 bg-gradient-to-br from-white to-rose-50/40">
                            <div class="text-[11px] font-bold uppercase tracking-wider text-rose-500">Closing Payable</div>
                            <div
                                class="mt-2 text-2xl font-extrabold tabular-nums"
                                :class="(ledgerReport.summary?.closing_balance || 0) > 0 ? 'text-rose-600' : 'text-emerald-600'"
                            >
                                <CurrencyDisplay :amount="ledgerReport.summary?.closing_balance || 0" />
                            </div>
                            <div class="mt-1 text-xs text-slate-500">
                                {{ ledgerReport.summary?.transactions_count || 0 }} ledger transactions
                            </div>
                        </div>
                    </div>

                    <!-- Ledger Table -->
                    <div class="bg-white rounded-2xl border border-slate-200/80 shadow-xs overflow-hidden">
                        <div class="overflow-x-auto">
                            <table class="min-w-full divide-y divide-slate-200">
                                <thead class="bg-slate-50">
                                    <tr>
                                        <th class="px-4 py-3 text-left text-[11px] font-bold uppercase tracking-wider text-slate-500">Date</th>
                                        <th class="px-4 py-3 text-left text-[11px] font-bold uppercase tracking-wider text-slate-500">Voucher / Ref</th>
                                        <th class="px-4 py-3 text-center text-[11px] font-bold uppercase tracking-wider text-slate-500">Type</th>
                                        <th class="px-4 py-3 text-left text-[11px] font-bold uppercase tracking-wider text-slate-500">Particulars</th>
                                        <th class="px-4 py-3 text-right text-[11px] font-bold uppercase tracking-wider text-slate-500">Debit (Paid)</th>
                                        <th class="px-4 py-3 text-right text-[11px] font-bold uppercase tracking-wider text-slate-500">Credit (Billed)</th>
                                        <th class="px-4 py-3 text-right text-[11px] font-bold uppercase tracking-wider text-slate-500">Balance (Payable)</th>
                                    </tr>
                                </thead>
                                <tbody class="divide-y divide-slate-100">
                                    <tr v-if="!ledgerReport.entries?.length">
                                        <td colspan="7" class="px-6 py-12 text-center">
                                            <div class="text-sm font-semibold text-slate-700">No transactions recorded in this period</div>
                                            <p class="text-xs text-slate-400 mt-1">Purchase orders and supplier payments will appear chronologically here.</p>
                                        </td>
                                    </tr>
                                    <tr
                                        v-for="entry in ledgerReport.entries"
                                        :key="entry.id"
                                        class="hover:bg-slate-50/80 transition"
                                        :class="entry.entry_type === 'opening' ? 'bg-slate-50/60' : ''"
                                    >
                                        <td class="px-4 py-3.5 text-sm font-medium text-slate-700 whitespace-nowrap">
                                            {{ entry.date ? formatDate(entry.date) : '—' }}
                                        </td>
                                        <td class="px-4 py-3.5 text-sm font-bold font-mono text-slate-900 whitespace-nowrap">
                                            {{ entry.reference }}
                                        </td>
                                        <td class="px-4 py-3.5 text-center whitespace-nowrap">
                                            <span class="inline-flex items-center px-2.5 py-0.5 rounded-full text-[11px] font-bold border" :class="entryTypeBadgeClass(entry.entry_type)">
                                                {{ entryTypeLabel(entry.entry_type) }}
                                            </span>
                                        </td>
                                        <td class="px-4 py-3.5">
                                            <div class="text-sm text-slate-800">{{ entry.description }}</div>
                                            <div v-if="entry.account_name" class="text-[11px] text-slate-400 mt-0.5">
                                                Paid via: {{ entry.account_name }}
                                            </div>
                                        </td>
                                        <td class="px-4 py-3.5 text-right text-sm font-bold tabular-nums whitespace-nowrap" :class="entry.debit > 0 ? 'text-emerald-600' : 'text-slate-300'">
                                            <CurrencyDisplay v-if="entry.debit > 0" :amount="entry.debit" />
                                            <span v-else>—</span>
                                        </td>
                                        <td class="px-4 py-3.5 text-right text-sm font-bold tabular-nums whitespace-nowrap" :class="entry.credit > 0 ? 'text-slate-900' : 'text-slate-300'">
                                            <CurrencyDisplay v-if="entry.credit > 0" :amount="entry.credit" />
                                            <span v-else>—</span>
                                        </td>
                                        <td class="px-4 py-3.5 text-right text-sm font-extrabold tabular-nums whitespace-nowrap" :class="entry.running_balance > 0 ? 'text-rose-600' : 'text-emerald-600'">
                                            <CurrencyDisplay :amount="entry.running_balance" />
                                        </td>
                                    </tr>
                                </tbody>
                                <tfoot v-if="ledgerReport.entries?.length" class="bg-slate-50 border-t-2 border-slate-200">
                                    <tr>
                                        <td colspan="4" class="px-4 py-3.5 text-xs font-extrabold uppercase tracking-wider text-slate-600">
                                            Period Totals &amp; Closing Payable Balance
                                        </td>
                                        <td class="px-4 py-3.5 text-right text-sm font-extrabold text-emerald-700 tabular-nums">
                                            <CurrencyDisplay :amount="ledgerReport.summary?.period_paid || 0" />
                                        </td>
                                        <td class="px-4 py-3.5 text-right text-sm font-extrabold text-slate-900 tabular-nums">
                                            <CurrencyDisplay :amount="ledgerReport.summary?.period_billed || 0" />
                                        </td>
                                        <td
                                            class="px-4 py-3.5 text-right text-sm font-extrabold tabular-nums"
                                            :class="(ledgerReport.summary?.closing_balance || 0) > 0 ? 'text-rose-700' : 'text-emerald-700'"
                                        >
                                            <CurrencyDisplay :amount="ledgerReport.summary?.closing_balance || 0" />
                                        </td>
                                    </tr>
                                </tfoot>
                            </table>
                        </div>
                    </div>
                </template>
            </template>
        </div>

        <!-- Print Preview Modal -->
        <div
            v-if="showPrintModal"
            class="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/60 backdrop-blur-xs p-3 sm:p-6 print:hidden"
            @click.self="showPrintModal = false"
        >
            <div class="bg-white rounded-2xl shadow-2xl border border-slate-200 w-full max-w-5xl h-[88vh] flex flex-col overflow-hidden">
                <div class="px-5 py-3.5 border-b border-slate-200 bg-slate-50 flex flex-wrap items-center justify-between gap-3">
                    <div>
                        <h3 class="text-sm font-extrabold text-slate-900">Print Preview — {{ currentTabMeta.label }}</h3>
                        <p class="text-[11px] text-slate-500">Clean A4 printable layout ready for printing or PDF export.</p>
                    </div>
                    <div class="flex flex-wrap items-center gap-2">
                        <a
                            v-if="isEmbeddedPreview"
                            :href="printPageAutoUrl"
                            target="_blank"
                            rel="noopener noreferrer"
                            class="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-slate-900 text-xs font-bold text-white hover:bg-slate-800 transition"
                        >
                            <svg class="w-4 h-4" fill="none" viewBox="0 0 24 24" stroke="currentColor" stroke-width="2">
                                <path stroke-linecap="round" stroke-linejoin="round" d="M17 17h2a2 2 0 002-2v-4a2 2 0 00-2-2H5a2 2 0 00-2 2v4a2 2 0 002 2h2m2 4h6a2 2 0 002-2v-4a2 2 0 00-2-2H9a2 2 0 00-2 2v4a2 2 0 002 2zm8-12V5a2 2 0 00-2-2H9a2 2 0 00-2 2v4h10z" />
                            </svg>
                            Print Now
                        </a>
                        <button
                            v-else
                            type="button"
                            @click="triggerIframePrint"
                            class="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-slate-900 text-xs font-bold text-white hover:bg-slate-800 transition"
                        >
                            <svg class="w-4 h-4" fill="none" viewBox="0 0 24 24" stroke="currentColor" stroke-width="2">
                                <path stroke-linecap="round" stroke-linejoin="round" d="M17 17h2a2 2 0 002-2v-4a2 2 0 00-2-2H5a2 2 0 00-2 2v4a2 2 0 002 2h2m2 4h6a2 2 0 002-2v-4a2 2 0 00-2-2H9a2 2 0 00-2 2v4a2 2 0 002 2zm8-12V5a2 2 0 00-2-2H9a2 2 0 00-2 2v4h10z" />
                            </svg>
                            Print Now
                        </button>
                        <a
                            :href="printPageAutoUrl"
                            target="_blank"
                            rel="noopener noreferrer"
                            class="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-indigo-600 text-xs font-bold text-white hover:bg-indigo-700 transition"
                        >
                            <svg class="w-4 h-4" fill="none" viewBox="0 0 24 24" stroke="currentColor" stroke-width="2">
                                <path stroke-linecap="round" stroke-linejoin="round" d="M10 6H6a2 2 0 00-2 2v10a2 2 0 002 2h10a2 2 0 002-2v-4M14 4h6m0 0v6m0-6L10 14" />
                            </svg>
                            Open in New Tab
                        </a>
                        <button
                            type="button"
                            @click="exportPdf"
                            class="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl border border-rose-200 bg-rose-50 text-xs font-bold text-rose-700 hover:bg-rose-100 transition"
                        >
                            Export to PDF
                        </button>
                        <button
                            type="button"
                            @click="showPrintModal = false"
                            class="p-2 rounded-xl text-slate-400 hover:text-slate-700 hover:bg-slate-200/60 transition"
                            aria-label="Close Print Preview"
                        >
                            <svg class="w-4 h-4" fill="none" viewBox="0 0 24 24" stroke="currentColor" stroke-width="2">
                                <path stroke-linecap="round" stroke-linejoin="round" d="M6 18L18 6M6 6l12 12" />
                            </svg>
                        </button>
                    </div>
                </div>

                <div class="flex-1 bg-slate-100 p-3 sm:p-4 overflow-hidden">
                    <iframe
                        ref="printIframeRef"
                        :src="printPageUrl"
                        @load="handlePrintIframeLoad"
                        class="w-full h-full bg-white rounded-xl border border-slate-200 shadow-sm"
                        title="Printable Report Preview"
                    ></iframe>
                </div>
            </div>
        </div>
    </AppLayout>
</template>
