<script setup>
import { ref, computed, watch } from 'vue';
import { Head, Link, router, useForm } from '@inertiajs/vue3';
import axios from 'axios';
import AppLayout from '@/Layouts/AppLayout.vue';
import BarcodeCameraModal from '@/Components/BarcodeCameraModal.vue';
import { useBarcodeScanner } from '@/Composables/useBarcodeScanner';
import { playScanSuccess, playScanError } from '@/Utils/sound';
import { formatDate } from '@/Utils/date';

const props = defineProps({
    warehouses: {
        type: Array,
        default: () => [],
    },
    productsList: {
        type: Array,
        default: () => [],
    },
    purchaseVouchers: {
        type: Array,
        default: () => [],
    },
    transferHistory: {
        type: Object,
        default: () => ({ data: [], links: [] }),
    },
    metrics: {
        type: Object,
        default: () => ({}),
    },
    filters: {
        type: Object,
        default: () => ({}),
    },
});

// History Filters
const historySearch = ref(props.filters?.search || '');
const historyWarehouseId = ref(props.filters?.warehouse_id || '');

function applyHistoryFilters() {
    router.get(
        route('inventory.transfers'),
        {
            search: historySearch.value || undefined,
            warehouse_id: historyWarehouseId.value || undefined,
        },
        {
            preserveState: true,
            replace: true,
            preserveScroll: true,
        }
    );
}

function resetHistoryFilters() {
    historySearch.value = '';
    historyWarehouseId.value = '';
    router.get(route('inventory.transfers'), {}, { preserveState: true, replace: true, preserveScroll: true });
}

// Camera scanner modal
const isCameraModalOpen = ref(false);

// Smart Multi-Shop Transfer State
let allocCounter = 1;
const makeAllocId = () => `trf-alloc-${allocCounter++}`;

const transferFromWarehouseId = ref(props.warehouses[0]?.id || '');
const defaultToWarehouseId = ref(props.warehouses[1]?.id || '');
const transferReason = ref('');
const transferVoucherQuery = ref('');
const showVoucherDropdown = ref(false);
const selectedTransferVoucher = ref(null);
const transferBarcodeQuery = ref('');
const showTransferProductDropdown = ref(false);
const transferFeedback = ref(null);
const transferItems = ref([]);
const isSubmittingTransfer = ref(false);

const transferForm = useForm({
    from_warehouse_id: props.warehouses[0]?.id || '',
    voucher_no: '',
    reason: '',
    redirect_to: '/inventory/transfers',
    transfers: [],
});

const destinationWarehouses = computed(() => {
    return (props.warehouses || []).filter((w) => String(w.id) !== String(transferFromWarehouseId.value));
});

watch(transferFromWarehouseId, (newFromId) => {
    const dests = destinationWarehouses.value;
    if (!dests.some((w) => String(w.id) === String(defaultToWarehouseId.value))) {
        defaultToWarehouseId.value = dests[0]?.id || '';
    }
    transferItems.value.forEach((item) => {
        item.allocations.forEach((alloc) => {
            if (String(alloc.to_warehouse_id) === String(newFromId)) {
                alloc.to_warehouse_id = dests[0]?.id || '';
            }
        });
    });
});

function getProductWarehouseStock(productId, warehouseId) {
    if (!productId || !warehouseId) return 0;
    const prod = (props.productsList || []).find((p) => Number(p.id) === Number(productId));
    if (!prod || !Array.isArray(prod.stock_levels)) return 0;
    return Number(
        prod.stock_levels
            .filter((sl) => Number(sl.warehouse_id) === Number(warehouseId))
            .reduce((sum, sl) => sum + Number(sl.quantity || 0), 0)
            .toFixed(4)
    );
}

function getItemAvailable(item) {
    return getProductWarehouseStock(item.product_id, transferFromWarehouseId.value);
}

function getItemAllocated(item) {
    return Number(
        (item.allocations || [])
            .reduce((sum, a) => sum + Math.max(0, Number(a.quantity || 0)), 0)
            .toFixed(4)
    );
}

function getItemRemaining(item) {
    return Number((getItemAvailable(item) - getItemAllocated(item)).toFixed(4));
}

function hasDuplicateShops(item) {
    const ids = (item.allocations || [])
        .filter((a) => Number(a.quantity || 0) > 0 && a.to_warehouse_id)
        .map((a) => String(a.to_warehouse_id));
    return new Set(ids).size !== ids.length;
}

const filteredPurchaseVouchers = computed(() => {
    const q = transferVoucherQuery.value.trim().toLowerCase();
    const list = props.purchaseVouchers || [];
    if (!q) return list.slice(0, 15);
    return list
        .filter((v) => {
            const haystack = [
                v.voucher_no,
                v.order_number,
                v.supplier_invoice_no,
                v.supplier_name,
                v.warehouse_name,
                ...(v.items || []).map((it) => `${it.name} ${it.size_style || ''} ${it.sku || ''} ${it.barcode || ''}`),
            ]
                .join(' ')
                .toLowerCase();
            return haystack.includes(q);
        })
        .slice(0, 20);
});

const filteredTransferProducts = computed(() => {
    const q = transferBarcodeQuery.value.trim().toLowerCase();
    if (!q) return [];
    return (props.productsList || [])
        .filter((p) => {
            const haystack = `${p.name || ''} ${p.size_style || ''} ${p.sku || ''} ${p.barcode || ''} ${p.alternate_barcode || ''}`.toLowerCase();
            return haystack.includes(q);
        })
        .slice(0, 12);
});

const transferDestinationSummary = computed(() => {
    const byWh = new Map();
    let totalUnits = 0;
    for (const item of transferItems.value) {
        for (const alloc of item.allocations || []) {
            const qty = Number(alloc.quantity || 0);
            if (!alloc.to_warehouse_id || qty <= 0) continue;
            const key = Number(alloc.to_warehouse_id);
            byWh.set(key, Number(((byWh.get(key) || 0) + qty).toFixed(4)));
            totalUnits = Number((totalUnits + qty).toFixed(4));
        }
    }
    const shops = [];
    for (const [whId, qty] of byWh.entries()) {
        const w = (props.warehouses || []).find((wh) => Number(wh.id) === whId);
        shops.push({ id: whId, name: w?.name || `Shop #${whId}`, quantity: qty });
    }
    return { shops, totalUnits };
});

const transferValidationError = computed(() => {
    if (!transferFromWarehouseId.value) return 'Please select a source warehouse.';
    if (destinationWarehouses.value.length === 0) {
        return 'Add at least one more Shop / Outlet in Branches & Outlets to transfer stock.';
    }
    if (transferItems.value.length === 0) return '';
    for (const item of transferItems.value) {
        const label = item.size_style ? `${item.name} / ${item.size_style}` : item.name;
        const avail = getItemAvailable(item);
        const alloc = getItemAllocated(item);
        if (alloc > avail + 1e-9) {
            return `"${label}" allocated qty (${alloc}) exceeds available stock (${avail}) in source warehouse.`;
        }
        if (hasDuplicateShops(item)) {
            return `"${label}" has the same destination shop selected twice. Combine or pick another shop.`;
        }
    }
    if (transferDestinationSummary.value.totalUnits <= 0) {
        return 'Enter a transfer quantity greater than 0 for at least one shop.';
    }
    return '';
});

function loadVoucherIntoTransfer(voucher) {
    if (!voucher) return;
    selectedTransferVoucher.value = voucher;
    transferVoucherQuery.value = voucher.voucher_no;
    showVoucherDropdown.value = false;

    if (voucher.warehouse_id && (props.warehouses || []).some((w) => Number(w.id) === Number(voucher.warehouse_id))) {
        transferFromWarehouseId.value = Number(voucher.warehouse_id);
    }

    const dests = (props.warehouses || []).filter((w) => String(w.id) !== String(transferFromWarehouseId.value));
    const firstDestId = dests.some((w) => String(w.id) === String(defaultToWarehouseId.value))
        ? defaultToWarehouseId.value
        : dests[0]?.id || '';
    defaultToWarehouseId.value = firstDestId;

    transferItems.value = (voucher.items || []).map((it) => {
        const avail = getProductWarehouseStock(it.product_id, transferFromWarehouseId.value);
        const initialQty = avail > 0 ? Math.min(Number(it.purchased_qty || 0), avail) : 0;
        return {
            product_id: it.product_id,
            name: it.name,
            size_style: it.size_style || '',
            sku: it.sku || '',
            barcode: it.barcode || '',
            purchased_qty: Number(it.purchased_qty || 0),
            allocations: [
                {
                    id: makeAllocId(),
                    to_warehouse_id: firstDestId,
                    quantity: initialQty,
                },
            ],
        };
    });

    transferReason.value = `Stock distribution from ${voucher.voucher_no}`;
    playScanSuccess();
    transferFeedback.value = {
        type: 'success',
        text: `Loaded ${transferItems.value.length} item(s) from ${voucher.voucher_no}. Set custom qty or click "+ Split to Another Shop" to divide across shops.`,
    };
}

function clearTransferQueue() {
    selectedTransferVoucher.value = null;
    transferVoucherQuery.value = '';
    transferBarcodeQuery.value = '';
    transferItems.value = [];
    transferReason.value = '';
    transferFeedback.value = null;
}

function addProductToTransfer(prod, initialQty = 1) {
    if (!prod || !prod.id) return;
    const avail = getProductWarehouseStock(prod.id, transferFromWarehouseId.value);
    const existing = transferItems.value.find((i) => Number(i.product_id) === Number(prod.id));
    const label = prod.size_style ? `${prod.name} / ${prod.size_style}` : prod.name;

    if (existing) {
        const firstAlloc = existing.allocations[0];
        const remaining = getItemRemaining(existing);
        if (firstAlloc && remaining >= 1) {
            firstAlloc.quantity = Number((Number(firstAlloc.quantity || 0) + 1).toFixed(4));
            playScanSuccess();
            transferFeedback.value = {
                type: 'success',
                text: `Increased "${label}" transfer qty (+1). Available left in source: ${getItemRemaining(existing)}.`,
            };
        } else {
            playScanError();
            transferFeedback.value = {
                type: 'error',
                text: `"${label}" is already at max available stock (${avail}) in source warehouse.`,
            };
        }
        transferBarcodeQuery.value = '';
        showTransferProductDropdown.value = false;
        return;
    }

    const destId = defaultToWarehouseId.value || destinationWarehouses.value[0]?.id || '';
    const qty = avail > 0 ? Math.min(Number(initialQty || 1), avail) : 0;

    transferItems.value.unshift({
        product_id: prod.id,
        name: prod.name,
        size_style: prod.size_style || '',
        sku: prod.sku || '',
        barcode: prod.barcode || '',
        purchased_qty: null,
        allocations: [
            {
                id: makeAllocId(),
                to_warehouse_id: destId,
                quantity: qty,
            },
        ],
    });

    playScanSuccess();
    transferFeedback.value = {
        type: avail > 0 ? 'success' : 'error',
        text:
            avail > 0
                ? `Added "${label}" (Available in source: ${avail}). Set qty or click "+ Split to Another Shop".`
                : `Added "${label}", but 0 stock available in selected source warehouse.`,
    };
    transferBarcodeQuery.value = '';
    showTransferProductDropdown.value = false;
}

async function handleTransferBarcodeScan(rawCode) {
    const code = String(rawCode || transferBarcodeQuery.value || '').trim();
    if (!code) return;
    const lower = code.toLowerCase();

    const exactLocal = (props.productsList || []).find(
        (p) =>
            (p.barcode && String(p.barcode).trim().toLowerCase() === lower) ||
            (p.alternate_barcode && String(p.alternate_barcode).trim().toLowerCase() === lower) ||
            (p.sku && String(p.sku).trim().toLowerCase() === lower)
    );
    if (exactLocal) {
        addProductToTransfer(exactLocal, 1);
        return;
    }

    if (filteredTransferProducts.value.length === 1) {
        addProductToTransfer(filteredTransferProducts.value[0], 1);
        return;
    }

    try {
        const res = await axios.get(route('products.lookup-barcode'), { params: { barcode: code } });
        if (res.data?.found && res.data?.product) {
            const matchedLocal = (props.productsList || []).find((p) => Number(p.id) === Number(res.data.product.id));
            addProductToTransfer(matchedLocal || res.data.product, 1);
            return;
        }
    } catch {
        // fall through
    }

    playScanError();
    transferFeedback.value = {
        type: 'error',
        text: `No product matched barcode / SKU "${code}".`,
    };
}

// Hardware barcode scanner integration
useBarcodeScanner({
    onScan: (code) => {
        handleTransferBarcodeScan(code);
    },
    enabled: true,
});

function addSplitAllocation(item) {
    const dests = destinationWarehouses.value;
    if (dests.length === 0) return;

    const usedIds = new Set((item.allocations || []).map((a) => String(a.to_warehouse_id)));
    const nextDest = dests.find((w) => !usedIds.has(String(w.id))) || dests[0];

    const avail = getItemAvailable(item);
    const allocated = getItemAllocated(item);
    let suggestedQty = 0;
    if (item.purchased_qty !== null && item.purchased_qty !== undefined) {
        const targetCap = Math.min(Number(item.purchased_qty), avail);
        suggestedQty = Math.max(0, Number((targetCap - allocated).toFixed(4)));
        if (suggestedQty === 0 && avail > allocated) {
            suggestedQty = Math.max(0, Number((avail - allocated).toFixed(4)));
        }
    } else {
        suggestedQty = Math.max(0, Number((avail - allocated).toFixed(4)));
    }

    item.allocations.push({
        id: makeAllocId(),
        to_warehouse_id: nextDest.id,
        quantity: suggestedQty,
    });
}

function removeSplitAllocation(item, allocIdx) {
    if (item.allocations.length <= 1) return;
    item.allocations.splice(allocIdx, 1);
}

function removeTransferItem(idx) {
    transferItems.value.splice(idx, 1);
}

function fillRemainingToAllocation(item, alloc) {
    const rem = Math.max(0, getItemRemaining(item));
    alloc.quantity = Number((Number(alloc.quantity || 0) + rem).toFixed(4));
}

function applyDefaultShopToAll() {
    if (!defaultToWarehouseId.value) return;
    transferItems.value.forEach((item) => {
        if (item.allocations.length === 1) {
            item.allocations[0].to_warehouse_id = defaultToWarehouseId.value;
        }
    });
}

function submitTransfer() {
    if (transferValidationError.value || isSubmittingTransfer.value) return;

    const flattened = [];
    for (const item of transferItems.value) {
        for (const alloc of item.allocations || []) {
            const qty = Number(alloc.quantity || 0);
            if (alloc.to_warehouse_id && qty > 0) {
                flattened.push({
                    product_id: Number(item.product_id),
                    to_warehouse_id: Number(alloc.to_warehouse_id),
                    quantity: qty,
                });
            }
        }
    }

    if (flattened.length === 0) {
        transferFeedback.value = {
            type: 'error',
            text: 'Please add at least one product and enter quantity greater than 0.',
        };
        return;
    }

    transferForm.from_warehouse_id = Number(transferFromWarehouseId.value);
    transferForm.voucher_no = selectedTransferVoucher.value?.voucher_no || '';
    transferForm.reason = transferReason.value || '';
    transferForm.redirect_to = '/inventory/transfers';
    transferForm.transfers = flattened;

    isSubmittingTransfer.value = true;
    transferForm.post(route('inventory.transfer'), {
        preserveScroll: true,
        onSuccess: () => {
            isSubmittingTransfer.value = false;
            clearTransferQueue();
            playScanSuccess();
        },
        onError: () => {
            isSubmittingTransfer.value = false;
            playScanError();
        },
        onFinish: () => {
            isSubmittingTransfer.value = false;
        },
    });
}
</script>

<template>
    <AppLayout>
        <Head title="Inter-Warehouse Stock Transfer" />

        <template #header>
            <div class="flex flex-wrap items-center justify-between gap-2 w-full">
                <div class="min-w-0">
                    <h1 class="text-base sm:text-lg md:text-xl font-extrabold text-slate-900 tracking-tight truncate">
                        Inter-Warehouse Stock Transfer
                    </h1>
                </div>
                <div class="flex items-center gap-2 shrink-0">
                    <Link
                        :href="route('inventory.index')"
                        class="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-white border border-slate-200 hover:bg-slate-50 text-slate-700 text-xs font-semibold shadow-xs transition"
                    >
                        Stock &amp; Inventory
                    </Link>
                    <Link
                        :href="route('warehouses.index')"
                        class="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-white border border-slate-200 hover:bg-slate-50 text-slate-700 text-xs font-semibold shadow-xs transition"
                    >
                        Branches &amp; Outlets
                    </Link>
                </div>
            </div>
        </template>

        <div class="space-y-5">
            <!-- 1. KPI Summary Strip -->
            <div class="grid grid-cols-2 lg:grid-cols-4 gap-3 sm:gap-4">
                <div class="bg-white p-4 rounded-2xl border border-slate-200/80 shadow-xs">
                    <span class="text-[10px] sm:text-xs font-bold uppercase tracking-wider text-slate-400">Transfer Dispatches</span>
                    <div class="text-lg sm:text-2xl font-black text-slate-900 mt-1">
                        {{ Number(metrics?.total_transfers || 0).toLocaleString() }}
                    </div>
                </div>
                <div class="bg-white p-4 rounded-2xl border border-slate-200/80 shadow-xs">
                    <span class="text-[10px] sm:text-xs font-bold uppercase tracking-wider text-slate-400">Total Units Moved</span>
                    <div class="text-lg sm:text-2xl font-black text-indigo-600 mt-1">
                        {{ Number(metrics?.total_units_transferred || 0).toLocaleString() }}
                        <span class="text-xs font-normal text-slate-400">pcs</span>
                    </div>
                </div>
                <div class="bg-white p-4 rounded-2xl border border-slate-200/80 shadow-xs">
                    <span class="text-[10px] sm:text-xs font-bold uppercase tracking-wider text-slate-400">Warehouses &amp; Shops</span>
                    <div class="text-lg sm:text-2xl font-black text-emerald-600 mt-1">
                        {{ metrics?.warehouses_count || warehouses.length }}
                    </div>
                </div>
                <div class="bg-white p-4 rounded-2xl border border-slate-200/80 shadow-xs">
                    <span class="text-[10px] sm:text-xs font-bold uppercase tracking-wider text-slate-400">Approved Vouchers</span>
                    <div class="text-lg sm:text-2xl font-black text-violet-600 mt-1">
                        {{ metrics?.vouchers_ready || purchaseVouchers.length }}
                    </div>
                </div>
            </div>

            <!-- 2. Main Transfer & Multi-Shop Split Workbench -->
            <div class="bg-white rounded-2xl border border-slate-200/80 shadow-xs p-4 sm:p-6">
                <div class="flex flex-wrap items-center justify-between gap-3 pb-4 border-b border-slate-100 mb-4">
                    <div class="flex items-center gap-3">
                        <div class="w-10 h-10 rounded-xl bg-gradient-to-tr from-indigo-600 to-violet-600 text-white flex items-center justify-center shadow-md shadow-indigo-500/20 shrink-0">
                            <svg class="w-5 h-5" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                                <path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M8 7h12m0 0l-4-4m4 4l-4 4m0 6H4m0 0l4 4m-4-4l4-4" />
                            </svg>
                        </div>
                        <div>
                            <h2 class="text-sm sm:text-base font-extrabold text-slate-900">
                                New Stock Transfer &amp; Multi-Shop Split Dispatch
                            </h2>
                            <p class="text-xs text-slate-500 mt-0.5">
                                Search an approved Purchase Voucher or scan Barcode, then split custom quantities across multiple shops in one go
                            </p>
                        </div>
                    </div>

                    <button
                        v-if="transferItems.length > 0 || selectedTransferVoucher"
                        type="button"
                        @click="clearTransferQueue"
                        class="px-3 py-1.5 rounded-xl bg-slate-100 hover:bg-slate-200 text-slate-600 text-xs font-bold transition"
                    >
                        Clear Form
                    </button>
                </div>

                <form @submit.prevent="submitTransfer" class="space-y-4">
                    <!-- Top Controls Bar -->
                    <div class="grid grid-cols-1 lg:grid-cols-12 gap-3 bg-slate-50/90 p-3.5 rounded-2xl border border-slate-200/80">
                        <!-- Source Warehouse -->
                        <div class="lg:col-span-3">
                            <label class="block text-[11px] font-bold uppercase tracking-wider text-slate-500 mb-1">From Warehouse *</label>
                            <select
                                v-model="transferFromWarehouseId"
                                required
                                class="w-full px-3 py-2 rounded-xl text-xs font-semibold bg-white border border-slate-200 focus:border-indigo-500 focus:ring-2 focus:ring-indigo-100"
                            >
                                <option v-for="w in warehouses" :key="w.id" :value="w.id">
                                    {{ w.name }} ({{ w.code }})
                                </option>
                            </select>
                        </div>

                        <!-- Purchase Voucher Search -->
                        <div class="lg:col-span-4 relative">
                            <label class="block text-[11px] font-bold uppercase tracking-wider text-slate-500 mb-1">Search Purchase Voucher</label>
                            <div class="relative">
                                <input
                                    type="text"
                                    v-model="transferVoucherQuery"
                                    @focus="showVoucherDropdown = true; showTransferProductDropdown = false"
                                    @input="showVoucherDropdown = true; showTransferProductDropdown = false"
                                    placeholder="Search PV-2026-..., Supplier or Invoice..."
                                    class="w-full pl-8 pr-8 py-2 rounded-xl text-xs bg-white border border-slate-200 focus:border-indigo-500 focus:ring-2 focus:ring-indigo-100"
                                />
                                <svg class="w-3.5 h-3.5 text-slate-400 absolute left-2.5 top-2.5" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                                    <path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M9 12h6m-6 4h6m2 5H7a2 2 0 01-2-2V5a2 2 0 012-2h5.586a1 1 0 01.707.293l5.414 5.414a1 1 0 01.293.707V19a2 2 0 01-2 2z" />
                                </svg>
                                <button
                                    v-if="selectedTransferVoucher || transferVoucherQuery"
                                    type="button"
                                    @click="clearTransferQueue"
                                    class="absolute right-2 top-2 text-slate-400 hover:text-rose-500"
                                    title="Clear voucher"
                                >
                                    <svg class="w-4 h-4" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                                        <path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M6 18L18 6M6 6l12 12" />
                                    </svg>
                                </button>
                            </div>

                            <!-- Voucher Dropdown -->
                            <div
                                v-if="showVoucherDropdown"
                                class="absolute left-0 right-0 mt-1.5 bg-white border border-slate-200 rounded-xl shadow-xl z-30 max-h-64 overflow-y-auto divide-y divide-slate-100"
                            >
                                <div class="flex items-center justify-between px-3 py-1.5 bg-slate-50 text-[10px] font-bold uppercase text-slate-500 sticky top-0">
                                    <span>Approved Purchase Vouchers ({{ filteredPurchaseVouchers.length }})</span>
                                    <button type="button" @click="showVoucherDropdown = false" class="text-indigo-600 hover:underline">Close</button>
                                </div>
                                <button
                                    v-for="v in filteredPurchaseVouchers"
                                    :key="v.id"
                                    type="button"
                                    @click="loadVoucherIntoTransfer(v)"
                                    class="w-full text-left px-3 py-2 hover:bg-indigo-50/70 transition flex items-start justify-between gap-2"
                                >
                                    <div class="min-w-0">
                                        <div class="text-xs font-extrabold text-indigo-700 truncate">
                                            {{ v.voucher_no }}
                                            <span v-if="v.supplier_invoice_no" class="text-[10px] font-mono text-slate-400 font-normal ml-1">({{ v.supplier_invoice_no }})</span>
                                        </div>
                                        <div class="text-[11px] text-slate-600 truncate">{{ v.supplier_name }} &bull; {{ v.warehouse_name }}</div>
                                    </div>
                                    <div class="text-right shrink-0">
                                        <span class="inline-block px-1.5 py-0.5 rounded bg-emerald-50 text-emerald-700 border border-emerald-200 text-[10px] font-bold font-mono">
                                            {{ v.total_qty }} pcs
                                        </span>
                                        <div class="text-[10px] text-slate-400 mt-0.5">{{ v.items.length }} item(s)</div>
                                    </div>
                                </button>
                                <div v-if="filteredPurchaseVouchers.length === 0" class="px-3 py-4 text-center text-xs text-slate-400">
                                    No approved purchase vouchers found.
                                </div>
                            </div>
                        </div>

                        <!-- Barcode Scan / Product Quick Search -->
                        <div class="lg:col-span-5 relative">
                            <label class="block text-[11px] font-bold uppercase tracking-wider text-slate-500 mb-1">Barcode Scan / Search Item</label>
                            <div class="flex items-center gap-1.5">
                                <div class="relative flex-1">
                                    <input
                                        type="text"
                                        v-model="transferBarcodeQuery"
                                        @focus="showTransferProductDropdown = true; showVoucherDropdown = false"
                                        @input="showTransferProductDropdown = true; showVoucherDropdown = false"
                                        @keydown.enter.prevent="handleTransferBarcodeScan()"
                                        placeholder="Scan Barcode or type Size SL / SKU / Name + Enter..."
                                        class="w-full pl-8 pr-8 py-2 rounded-xl text-xs bg-white border border-slate-200 focus:border-indigo-500 focus:ring-2 focus:ring-indigo-100"
                                    />
                                    <svg class="w-3.5 h-3.5 text-slate-400 absolute left-2.5 top-2.5" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                                        <path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M12 4v1m6 11h2m-6 0h-2v4m0-11v3m0 0h.01M12 12h4.01M16 20h4M4 12h4m12 0h.01M5 8h2a1 1 0 001-1V5a1 1 0 00-1-1H5a1 1 0 00-1 1v2a1 1 0 001 1zm12 0h2a1 1 0 001-1V5a1 1 0 00-1-1h-2a1 1 0 00-1 1v2a1 1 0 001 1zM5 20h2a1 1 0 001-1v-2a1 1 0 00-1-1H5a1 1 0 00-1 1v2a1 1 0 001 1z" />
                                    </svg>
                                    <button
                                        type="button"
                                        @click="isCameraModalOpen = true"
                                        title="Scan barcode with camera"
                                        class="absolute right-2 top-2 text-slate-400 hover:text-indigo-600"
                                    >
                                        <svg class="w-4 h-4" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                                            <path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M3 9a2 2 0 012-2h.93a2 2 0 001.664-.89l.812-1.22A2 2 0 0110.07 4h3.86a2 2 0 011.664.89l.812 1.22A2 2 0 0018.07 7H19a2 2 0 012 2v9a2 2 0 01-2 2H5a2 2 0 01-2-2V9z" />
                                            <path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M15 13a3 3 0 11-6 0 3 3 0 016 0z" />
                                        </svg>
                                    </button>
                                </div>
                                <button
                                    type="button"
                                    @click="handleTransferBarcodeScan()"
                                    class="px-3.5 py-2 rounded-xl bg-slate-900 hover:bg-slate-800 text-white text-xs font-bold shrink-0 transition"
                                >
                                    Add
                                </button>
                            </div>

                            <!-- Barcode / Product Search Dropdown -->
                            <div
                                v-if="showTransferProductDropdown && filteredTransferProducts.length > 0"
                                class="absolute left-0 right-0 mt-1.5 bg-white border border-slate-200 rounded-xl shadow-xl z-30 max-h-64 overflow-y-auto divide-y divide-slate-100"
                            >
                                <div class="flex items-center justify-between px-3 py-1.5 bg-slate-50 text-[10px] font-bold uppercase text-slate-500 sticky top-0">
                                    <span>Matching Products ({{ filteredTransferProducts.length }})</span>
                                    <button type="button" @click="showTransferProductDropdown = false" class="text-indigo-600 hover:underline">Close</button>
                                </div>
                                <button
                                    v-for="p in filteredTransferProducts"
                                    :key="p.id"
                                    type="button"
                                    @click="addProductToTransfer(p, 1)"
                                    class="w-full text-left px-3 py-2 hover:bg-indigo-50/70 transition flex items-center justify-between gap-2"
                                >
                                    <div class="min-w-0">
                                        <div class="text-xs font-bold text-slate-900 truncate">
                                            {{ p.name }}<span v-if="p.size_style" class="text-slate-500 font-normal"> / {{ p.size_style }}</span>
                                        </div>
                                        <div class="text-[10px] font-mono text-slate-400 truncate">
                                            SKU: {{ p.sku }}<span v-if="p.barcode"> &bull; Barcode: {{ p.barcode }}</span>
                                        </div>
                                    </div>
                                    <span
                                        class="px-2 py-0.5 rounded-md text-[10px] font-mono font-bold shrink-0"
                                        :class="getProductWarehouseStock(p.id, transferFromWarehouseId) > 0 ? 'bg-emerald-50 text-emerald-700 border border-emerald-200' : 'bg-rose-50 text-rose-600 border border-rose-200'"
                                    >
                                        Avail: {{ getProductWarehouseStock(p.id, transferFromWarehouseId) }}
                                    </span>
                                </button>
                            </div>
                        </div>
                    </div>

                    <!-- Feedback Banner -->
                    <div
                        v-if="transferFeedback"
                        class="px-3.5 py-2 rounded-xl text-xs font-semibold flex items-center justify-between gap-2 border"
                        :class="transferFeedback.type === 'success' ? 'bg-emerald-50 text-emerald-800 border-emerald-200' : 'bg-rose-50 text-rose-800 border-rose-200'"
                    >
                        <span>{{ transferFeedback.text }}</span>
                        <button type="button" @click="transferFeedback = null" class="text-current opacity-60 hover:opacity-100 text-xs font-bold">✕</button>
                    </div>

                    <!-- Default Target Shop Helper Bar -->
                    <div class="flex flex-wrap items-center justify-between gap-2 px-1">
                        <div class="flex items-center gap-2 flex-wrap">
                            <span v-if="selectedTransferVoucher" class="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-indigo-50 text-indigo-700 border border-indigo-200 text-xs font-bold">
                                Voucher: {{ selectedTransferVoucher.voucher_no }}
                            </span>
                            <span class="text-xs text-slate-500 font-medium">
                                {{ transferItems.length }} item(s) ready to transfer
                            </span>
                        </div>

                        <div v-if="destinationWarehouses.length > 0" class="flex items-center gap-2 flex-wrap">
                            <span class="text-[11px] font-semibold text-slate-500">Default Target Shop:</span>
                            <select
                                v-model="defaultToWarehouseId"
                                class="px-2.5 py-1.5 rounded-lg text-xs font-semibold border border-slate-200 bg-white focus:border-indigo-500"
                            >
                                <option v-for="w in destinationWarehouses" :key="w.id" :value="w.id">
                                    {{ w.name }}
                                </option>
                            </select>
                            <button
                                v-if="transferItems.length > 0"
                                type="button"
                                @click="applyDefaultShopToAll"
                                class="px-2.5 py-1.5 rounded-lg text-[11px] font-bold bg-slate-100 hover:bg-slate-200 text-slate-700 transition"
                            >
                                Apply to Single-Row Items
                            </button>
                        </div>
                        <div v-else class="text-xs font-semibold text-amber-700 bg-amber-50 border border-amber-200 px-3 py-1.5 rounded-lg">
                            Only 1 warehouse exists. Add a Shop in <Link :href="route('warehouses.index')" class="underline font-bold">Branches &amp; Outlets</Link> first.
                        </div>
                    </div>

                    <!-- Transfer Items Queue -->
                    <div class="space-y-3">
                        <div
                            v-for="(item, idx) in transferItems"
                            :key="item.product_id"
                            class="rounded-2xl border p-3.5 sm:p-4 transition"
                            :class="getItemAllocated(item) > getItemAvailable(item) + 1e-9 || hasDuplicateShops(item) ? 'border-rose-300 bg-rose-50/40' : 'border-slate-200 bg-white'"
                        >
                            <!-- Item Header -->
                            <div class="flex flex-wrap items-start justify-between gap-2 pb-2.5 border-b border-slate-100">
                                <div class="min-w-0">
                                    <div class="text-sm font-extrabold text-slate-900 truncate">
                                        {{ item.name }}<span v-if="item.size_style" class="text-slate-500 font-semibold text-xs"> / {{ item.size_style }}</span>
                                    </div>
                                    <div class="flex flex-wrap items-center gap-2 mt-0.5 text-[11px] font-mono text-slate-400">
                                        <span v-if="item.sku">SKU: <strong class="text-slate-600">{{ item.sku }}</strong></span>
                                        <span v-if="item.barcode">&bull; Barcode: <strong class="text-slate-600">{{ item.barcode }}</strong></span>
                                    </div>
                                </div>

                                <div class="flex items-center gap-2 flex-wrap">
                                    <span
                                        v-if="item.purchased_qty !== null && item.purchased_qty !== undefined"
                                        class="px-2 py-0.5 rounded-md text-[11px] font-bold bg-indigo-50 text-indigo-700 border border-indigo-200 font-mono"
                                    >
                                        Purchased: {{ item.purchased_qty }}
                                    </span>
                                    <span class="px-2 py-0.5 rounded-md text-[11px] font-bold bg-slate-100 text-slate-700 border border-slate-200 font-mono">
                                        In Source: {{ getItemAvailable(item) }}
                                    </span>
                                    <span
                                        class="px-2 py-0.5 rounded-md text-[11px] font-bold font-mono border"
                                        :class="getItemAllocated(item) > getItemAvailable(item) + 1e-9 ? 'bg-rose-100 text-rose-700 border-rose-300' : 'bg-emerald-50 text-emerald-700 border-emerald-200'"
                                    >
                                        Transferring: {{ getItemAllocated(item) }} | Left: {{ getItemRemaining(item) }}
                                    </span>
                                    <button
                                        type="button"
                                        @click="removeTransferItem(idx)"
                                        class="p-1 text-slate-400 hover:text-rose-600 rounded-lg hover:bg-rose-50 transition"
                                        title="Remove product"
                                    >
                                        <svg class="w-4 h-4" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                                            <path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M19 7l-.867 12.142A2 2 0 0116.138 21H7.862a2 2 0 01-1.995-1.858L5 7m5 4v6m4-6v6m1-10V4a1 1 0 00-1-1h-4a1 1 0 00-1 1v3M4 7h16" />
                                        </svg>
                                    </button>
                                </div>
                            </div>

                            <!-- Multi-Shop Split Rows -->
                            <div class="mt-2.5 space-y-2">
                                <div
                                    v-for="(alloc, aIdx) in item.allocations"
                                    :key="alloc.id"
                                    class="flex flex-wrap sm:flex-nowrap items-center gap-2 bg-slate-50/80 px-2.5 py-2 rounded-xl border border-slate-200/70"
                                >
                                    <span class="text-[10px] font-extrabold uppercase tracking-wider text-slate-400 w-14 shrink-0">
                                        Shop #{{ aIdx + 1 }}
                                    </span>

                                    <select
                                        v-model="alloc.to_warehouse_id"
                                        required
                                        class="flex-1 min-w-[180px] px-2.5 py-1.5 rounded-lg text-xs font-semibold bg-white border border-slate-200 focus:border-indigo-500"
                                    >
                                        <option value="" disabled>Select Destination Shop / Warehouse</option>
                                        <option v-for="w in destinationWarehouses" :key="w.id" :value="w.id">
                                            {{ w.name }} ({{ w.code }}) — Current Stock: {{ getProductWarehouseStock(item.product_id, w.id) }}
                                        </option>
                                    </select>

                                    <div class="flex items-center gap-1 shrink-0">
                                        <button
                                            type="button"
                                            @click="alloc.quantity = Math.max(0, Number((Number(alloc.quantity || 0) - 1).toFixed(4)))"
                                            class="w-7 h-7 rounded-lg bg-white border border-slate-200 hover:bg-slate-100 text-slate-700 font-bold text-xs flex items-center justify-center"
                                        >
                                            &minus;
                                        </button>
                                        <input
                                            type="number"
                                            step="any"
                                            min="0"
                                            v-model.number="alloc.quantity"
                                            class="w-20 px-2 py-1.5 text-center rounded-lg text-xs font-mono font-extrabold bg-white border border-slate-200 focus:border-indigo-500"
                                            placeholder="Qty"
                                        />
                                        <button
                                            type="button"
                                            @click="alloc.quantity = Number((Number(alloc.quantity || 0) + 1).toFixed(4))"
                                            class="w-7 h-7 rounded-lg bg-white border border-slate-200 hover:bg-slate-100 text-slate-700 font-bold text-xs flex items-center justify-center"
                                        >
                                            +
                                        </button>
                                        <button
                                            v-if="getItemRemaining(item) > 0"
                                            type="button"
                                            @click="fillRemainingToAllocation(item, alloc)"
                                            class="px-2 py-1 rounded-lg bg-indigo-50 hover:bg-indigo-100 text-indigo-700 text-[10px] font-bold transition"
                                        >
                                            +Rest ({{ getItemRemaining(item) }})
                                        </button>
                                    </div>

                                    <button
                                        v-if="item.allocations.length > 1"
                                        type="button"
                                        @click="removeSplitAllocation(item, aIdx)"
                                        class="p-1 text-slate-400 hover:text-rose-500 rounded transition shrink-0"
                                        title="Remove split row"
                                    >
                                        <svg class="w-4 h-4" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                                            <path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M6 18L18 6M6 6l12 12" />
                                        </svg>
                                    </button>
                                </div>

                                <div class="flex items-center justify-between pt-0.5">
                                    <button
                                        v-if="destinationWarehouses.length > 1"
                                        type="button"
                                        @click="addSplitAllocation(item)"
                                        class="inline-flex items-center gap-1 text-[11px] font-bold text-indigo-600 hover:text-indigo-800 px-2 py-1 rounded-lg hover:bg-indigo-50 transition"
                                    >
                                        <svg class="w-3.5 h-3.5" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                                            <path stroke-linecap="round" stroke-linejoin="round" stroke-width="2.5" d="M12 4v16m8-8H4" />
                                        </svg>
                                        <span>Split to Another Shop</span>
                                        <span v-if="getItemRemaining(item) > 0" class="text-slate-400 font-normal">(auto-fills remaining)</span>
                                    </button>
                                    <span v-else class="text-[11px] text-slate-400">Add more shops in Branches &amp; Outlets to split across shops</span>

                                    <span v-if="getItemAllocated(item) > getItemAvailable(item) + 1e-9" class="text-[11px] font-bold text-rose-600">
                                        Exceeds source stock by {{ Number((getItemAllocated(item) - getItemAvailable(item)).toFixed(4)) }}!
                                    </span>
                                </div>
                            </div>
                        </div>

                        <!-- Empty Queue State -->
                        <div v-if="transferItems.length === 0" class="text-center py-9 px-4 rounded-2xl border-2 border-dashed border-slate-200 bg-slate-50/50">
                            <p class="text-sm font-bold text-slate-700">Ready to dispatch stock to your shops</p>
                            <p class="text-xs text-slate-500 mt-1 max-w-xl mx-auto">
                                Select an approved <strong>Purchase Voucher</strong> above to load purchased items, or <strong>scan/search a Barcode</strong> to add products and distribute custom quantities across multiple shops (e.g. 4 pcs to Shop A + 6 pcs to Shop B).
                            </p>
                        </div>
                    </div>

                    <!-- Notes + Live Summary + Submit -->
                    <div class="grid grid-cols-1 md:grid-cols-12 gap-3 pt-3 border-t border-slate-100">
                        <div class="md:col-span-6">
                            <label class="block text-[11px] font-bold uppercase tracking-wider text-slate-500 mb-1">Transfer Notes / Reference</label>
                            <input
                                type="text"
                                v-model="transferReason"
                                placeholder="e.g. Shop dispatch from PV-2026-0005..."
                                class="w-full px-3 py-2 rounded-xl text-xs border border-slate-200 focus:border-indigo-500"
                            />
                        </div>

                        <div class="md:col-span-6 flex flex-col justify-end">
                            <div v-if="transferDestinationSummary.shops.length > 0" class="bg-indigo-50/70 border border-indigo-200/70 rounded-xl px-3 py-2">
                                <div class="text-[10px] font-extrabold uppercase tracking-wider text-indigo-500 mb-1">Transfer Distribution Summary</div>
                                <div class="flex flex-wrap gap-1.5">
                                    <span
                                        v-for="s in transferDestinationSummary.shops"
                                        :key="s.id"
                                        class="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-white border border-indigo-200 text-[11px] font-bold text-slate-800"
                                    >
                                        <span>&rarr; {{ s.name }}:</span>
                                        <span class="font-mono text-indigo-700">{{ s.quantity }}</span>
                                    </span>
                                </div>
                            </div>
                        </div>
                    </div>

                    <div v-if="transferValidationError && transferItems.length > 0" class="px-3.5 py-2 rounded-xl bg-rose-50 border border-rose-200 text-xs font-bold text-rose-700">
                        {{ transferValidationError }}
                    </div>

                    <div class="flex flex-wrap items-center justify-between gap-2.5 pt-3 border-t border-slate-100">
                        <span class="text-[11px] text-slate-400">
                            Transfers update warehouse &amp; shop stock immediately and record full audit movements.
                        </span>
                        <button
                            type="submit"
                            :disabled="isSubmittingTransfer || transferItems.length === 0 || Boolean(transferValidationError)"
                            class="px-5 py-2.5 rounded-xl bg-indigo-600 hover:bg-indigo-700 text-white text-xs font-bold shadow-sm shadow-indigo-600/30 transition disabled:opacity-50"
                        >
                            <span v-if="isSubmittingTransfer">Executing Transfer...</span>
                            <span v-else-if="transferDestinationSummary.totalUnits > 0">
                                Execute Transfer ({{ transferDestinationSummary.totalUnits }} pcs &rarr; {{ transferDestinationSummary.shops.length }} shop{{ transferDestinationSummary.shops.length > 1 ? 's' : '' }})
                            </span>
                            <span v-else>Execute Transfer</span>
                        </button>
                    </div>
                </form>
            </div>

            <!-- 3. Stock Transfer History & Dispatch Log -->
            <div class="bg-white rounded-2xl border border-slate-200/80 shadow-xs overflow-hidden">
                <div class="p-4 border-b border-slate-100 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                    <div>
                        <h3 class="text-sm font-extrabold text-slate-900">Transfer History &amp; Movement Log</h3>
                        <p class="text-[11px] text-slate-500">All inter-warehouse &amp; shop stock dispatches</p>
                    </div>
                    <div class="flex flex-wrap items-center gap-2">
                        <input
                            type="text"
                            v-model="historySearch"
                            @keyup.enter="applyHistoryFilters"
                            placeholder="Search voucher, item, barcode..."
                            class="px-3 py-1.5 rounded-xl text-xs border border-slate-200 focus:border-indigo-500 min-w-[180px]"
                        />
                        <select
                            v-model="historyWarehouseId"
                            @change="applyHistoryFilters"
                            class="px-3 py-1.5 rounded-xl text-xs border border-slate-200 focus:border-indigo-500"
                        >
                            <option value="">All Warehouses / Shops</option>
                            <option v-for="w in warehouses" :key="w.id" :value="String(w.id)">
                                {{ w.name }} ({{ w.code }})
                            </option>
                        </select>
                        <button
                            type="button"
                            @click="applyHistoryFilters"
                            class="px-3 py-1.5 rounded-xl bg-slate-900 hover:bg-slate-800 text-white text-xs font-bold transition"
                        >
                            Filter
                        </button>
                        <button
                            v-if="historySearch || historyWarehouseId"
                            type="button"
                            @click="resetHistoryFilters"
                            class="px-2.5 py-1.5 rounded-xl bg-slate-100 hover:bg-slate-200 text-slate-600 text-xs font-semibold transition"
                        >
                            Reset
                        </button>
                    </div>
                </div>

                <div class="overflow-x-auto custom-scrollbar">
                    <table class="w-full text-left text-xs min-w-[720px]">
                        <thead>
                            <tr class="bg-slate-50/80 border-b border-slate-200 text-slate-500 uppercase text-[10px] font-bold">
                                <th class="py-3 px-4 whitespace-nowrap">Date &amp; Time</th>
                                <th class="py-3 px-4 whitespace-nowrap">Item / Size SL / Style</th>
                                <th class="py-3 px-4 whitespace-nowrap">Warehouse / Shop</th>
                                <th class="py-3 px-4 text-center whitespace-nowrap">Direction</th>
                                <th class="py-3 px-4 text-center whitespace-nowrap">Qty</th>
                                <th class="py-3 px-4 whitespace-nowrap">Voucher / Reference Notes</th>
                                <th class="py-3 px-4 whitespace-nowrap">By</th>
                            </tr>
                        </thead>
                        <tbody class="divide-y divide-slate-100">
                            <tr v-for="m in transferHistory.data" :key="m.id" class="hover:bg-slate-50/70 transition-colors">
                                <td class="py-3 px-4 font-mono text-[11px] text-slate-500 whitespace-nowrap">
                                    {{ formatDate(m.created_at) }}
                                </td>
                                <td class="py-3 px-4 whitespace-nowrap">
                                    <div class="font-bold text-slate-900 max-w-[240px] truncate">
                                        {{ m.product?.name || 'Product' }}<span v-if="m.product?.size_style" class="text-slate-500 font-normal"> / {{ m.product.size_style }}</span>
                                    </div>
                                    <div class="text-[10px] text-slate-400 font-mono">
                                        {{ m.product?.sku }}<span v-if="m.product?.barcode"> &bull; {{ m.product.barcode }}</span>
                                    </div>
                                </td>
                                <td class="py-3 px-4 font-semibold text-slate-700 whitespace-nowrap">
                                    {{ m.warehouse?.name || 'Warehouse' }}
                                </td>
                                <td class="py-3 px-4 text-center whitespace-nowrap">
                                    <span
                                        class="inline-flex items-center px-2 py-0.5 rounded-full text-[10px] font-bold uppercase tracking-wider border"
                                        :class="m.type === 'transfer_in' || m.type === 'in' ? 'bg-emerald-50 text-emerald-700 border-emerald-200' : 'bg-indigo-50 text-indigo-700 border-indigo-200'"
                                    >
                                        {{ m.type === 'transfer_in' || m.type === 'in' ? 'Transfer In' : 'Transfer Out' }}
                                    </span>
                                </td>
                                <td
                                    class="py-3 px-4 text-center font-mono font-extrabold text-sm whitespace-nowrap"
                                    :class="Number(m.quantity_change ?? m.quantity) >= 0 ? 'text-emerald-600' : 'text-rose-600'"
                                >
                                    {{ Number(m.quantity_change ?? m.quantity) > 0 ? '+' : '' }}{{ Number(m.quantity_change ?? m.quantity) }}
                                </td>
                                <td class="py-3 px-4 text-slate-600 max-w-[280px] truncate" :title="m.reason || 'Transfer'">
                                    {{ m.reason || 'Inter-Warehouse Transfer' }}
                                </td>
                                <td class="py-3 px-4 text-slate-500 whitespace-nowrap">
                                    {{ m.creator?.name || 'System' }}
                                </td>
                            </tr>
                        </tbody>
                    </table>
                </div>

                <div v-if="!transferHistory.data || transferHistory.data.length === 0" class="text-center py-12 text-slate-400 text-xs">
                    No stock transfer history recorded yet. Use the workbench above to transfer stock between warehouses and shops.
                </div>

                <!-- Pagination -->
                <div v-if="transferHistory.links && transferHistory.links.length > 3" class="px-4 py-3 bg-slate-50 border-t border-slate-100 flex items-center justify-between">
                    <span class="text-xs text-slate-500">
                        Showing {{ transferHistory.from }} to {{ transferHistory.to }} of {{ transferHistory.total }} records
                    </span>
                    <div class="flex items-center gap-1">
                        <Link
                            v-for="(link, i) in transferHistory.links"
                            :key="i"
                            :href="link.url || '#'"
                            v-html="link.label"
                            class="px-2.5 py-1 rounded-lg text-xs font-semibold transition-all"
                            :class="link.active ? 'bg-indigo-600 text-white' : (link.url ? 'text-slate-600 hover:bg-slate-200' : 'text-slate-300 cursor-not-allowed')"
                        />
                    </div>
                </div>
            </div>
        </div>

        <!-- Camera Scanner Modal -->
        <BarcodeCameraModal
            v-model:open="isCameraModalOpen"
            @scan="handleTransferBarcodeScan"
        />
    </AppLayout>
</template>
