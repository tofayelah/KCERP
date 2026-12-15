<script setup>
import { ref, computed, watch } from 'vue';
import { Head, Link, router, useForm } from '@inertiajs/vue3';
import axios from 'axios';
import AppLayout from '@/Layouts/AppLayout.vue';
import Modal from '@/Components/Modal.vue';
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
    transferInvoices: {
        type: Array,
        default: () => [],
    },
    transferHistory: {
        type: Object,
        default: () => ({ data: [], links: [] }),
    },
    company: {
        type: Object,
        default: () => ({ name: 'My Shop', currency_symbol: '৳' }),
    },
    printToken: {
        type: String,
        default: '',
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

// History View Tab ('invoices' | 'movements') & Filters
const historyTab = ref('invoices');
const historySearch = ref(props.filters?.search || '');
const historyWarehouseId = ref(props.filters?.warehouse_id || '');

// Dispatch Invoice Preview & Print State
const previewInvoice = ref(null);
const isInvoiceModalOpen = ref(false);
const recentDispatchedInvoices = ref([]);

function formatMoney(val) {
    const sym = props.company?.currency_symbol || '৳';
    return `${sym}${Number(val || 0).toLocaleString('en-US', {
        minimumFractionDigits: 2,
        maximumFractionDigits: 2,
    })}`;
}

function openInvoicePreview(inv) {
    if (!inv) return;
    previewInvoice.value = inv;
    isInvoiceModalOpen.value = true;
}

function openInvoiceByNo(invoiceNoOrId) {
    if (!invoiceNoOrId) return;
    const target = String(invoiceNoOrId).trim().toLowerCase();
    const found = (props.transferInvoices || []).find(
        (inv) =>
            String(inv.invoice_no || '').toLowerCase() === target ||
            String(inv.id) === target
    );
    if (found) {
        openInvoicePreview(found);
    }
}

function getInvoicePrintUrl(inv, autoPrint = true) {
    if (!inv) return '#';
    const base = route('inventory.transfers.invoice', inv.id);
    const params = new URLSearchParams();
    if (props.printToken) params.set('pt', props.printToken);
    if (autoPrint) params.set('autoprint', '1');
    const qs = params.toString();
    return qs ? `${base}?${qs}` : base;
}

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

// Warehouse vs Branch Classification
const hasExplicitWarehouseType = computed(() =>
    (props.warehouses || []).some((w) => w.type === 'warehouse')
);

function isWarehouseHub(w) {
    if (!w) return false;
    if (hasExplicitWarehouseType.value) return w.type === 'warehouse';
    return Boolean(w.is_default);
}

const mainWarehouseHubs = computed(() => {
    const list = (props.warehouses || []).filter(isWarehouseHub);
    return list.length > 0 ? list : (props.warehouses || []).slice(0, 1);
});

const defaultMainWarehouse = computed(() => {
    return (
        mainWarehouseHubs.value.find((w) => w.is_default) ||
        mainWarehouseHubs.value[0] ||
        props.warehouses?.[0] ||
        null
    );
});

const branchOutlets = computed(() => {
    const list = (props.warehouses || []).filter((w) => !isWarehouseHub(w));
    if (list.length > 0) return list;
    return (props.warehouses || []).filter((w) => String(w.id) !== String(defaultMainWarehouse.value?.id));
});

// Camera scanner modal
const isCameraModalOpen = ref(false);

// Transfer Direction: 'warehouse_to_branch' | 'branch_to_warehouse'
const transferDirection = ref('warehouse_to_branch');

// Smart Transfer State
let allocCounter = 1;
const makeAllocId = () => `trf-alloc-${allocCounter++}`;

const transferFromWarehouseId = ref(defaultMainWarehouse.value?.id || props.warehouses[0]?.id || '');
const defaultToWarehouseId = ref('');
const branchReturnToWarehouseId = ref(defaultMainWarehouse.value?.id || props.warehouses[0]?.id || '');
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
    transfer_direction: 'warehouse_to_branch',
    from_warehouse_id: defaultMainWarehouse.value?.id || props.warehouses[0]?.id || '',
    voucher_no: '',
    reason: '',
    redirect_to: '/inventory/transfers',
    transfers: [],
});

const isBranchToWarehouse = computed(() => transferDirection.value === 'branch_to_warehouse');

const sourceLocationOptions = computed(() => {
    if (isBranchToWarehouse.value) {
        return branchOutlets.value.length > 0 ? branchOutlets.value : props.warehouses || [];
    }
    return mainWarehouseHubs.value.length > 0 ? mainWarehouseHubs.value : props.warehouses || [];
});

const destinationWarehouses = computed(() => {
    if (isBranchToWarehouse.value) {
        return mainWarehouseHubs.value.filter((w) => String(w.id) !== String(transferFromWarehouseId.value));
    }
    const preferredBranches = branchOutlets.value.filter((w) => String(w.id) !== String(transferFromWarehouseId.value));
    if (preferredBranches.length > 0) return preferredBranches;
    return (props.warehouses || []).filter((w) => String(w.id) !== String(transferFromWarehouseId.value));
});

const targetMainWarehouseObj = computed(() => {
    return (
        (props.warehouses || []).find((w) => String(w.id) === String(branchReturnToWarehouseId.value)) ||
        defaultMainWarehouse.value ||
        null
    );
});

function setTransferDirection(mode) {
    if (transferDirection.value === mode) return;
    transferDirection.value = mode;
    clearTransferQueue();

    if (mode === 'branch_to_warehouse') {
        transferFromWarehouseId.value = branchOutlets.value[0]?.id || '';
        branchReturnToWarehouseId.value = defaultMainWarehouse.value?.id || mainWarehouseHubs.value[0]?.id || '';
    } else {
        transferFromWarehouseId.value = defaultMainWarehouse.value?.id || mainWarehouseHubs.value[0]?.id || '';
        defaultToWarehouseId.value = '';
    }
}

watch(transferFromWarehouseId, (newFromId) => {
    const dests = destinationWarehouses.value;
    if (isBranchToWarehouse.value) {
        if (!dests.some((w) => String(w.id) === String(branchReturnToWarehouseId.value))) {
            branchReturnToWarehouseId.value = dests[0]?.id || '';
        }
        transferItems.value.forEach((item) => {
            item.allocations.forEach((alloc) => {
                alloc.to_warehouse_id = branchReturnToWarehouseId.value;
            });
        });
    } else {
        if (defaultToWarehouseId.value && !dests.some((w) => String(w.id) === String(defaultToWarehouseId.value))) {
            defaultToWarehouseId.value = '';
        }
        transferItems.value.forEach((item) => {
            item.allocations.forEach((alloc) => {
                if (String(alloc.to_warehouse_id) === String(newFromId)) {
                    alloc.to_warehouse_id = '';
                }
            });
        });
    }
});

watch(defaultToWarehouseId, (newTargetId) => {
    if (isBranchToWarehouse.value || !newTargetId) return;
    transferItems.value.forEach((item) => {
        if (item.allocations.length === 1) {
            item.allocations[0].to_warehouse_id = newTargetId;
        } else {
            item.allocations.forEach((alloc) => {
                if (!alloc.to_warehouse_id) {
                    alloc.to_warehouse_id = newTargetId;
                }
            });
        }
    });
});

watch(branchReturnToWarehouseId, (newTargetId) => {
    if (!isBranchToWarehouse.value) return;
    transferItems.value.forEach((item) => {
        item.allocations.forEach((alloc) => {
            alloc.to_warehouse_id = newTargetId;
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

    if (isBranchToWarehouse.value) {
        // Branch -> Warehouse: Strictly Barcode search ONLY
        return (props.productsList || [])
            .filter((p) => {
                const bc = String(p.barcode || '').trim().toLowerCase();
                const altBc = String(p.alternate_barcode || '').trim().toLowerCase();
                return (bc && bc.includes(q)) || (altBc && altBc.includes(q));
            })
            .sort((a, b) => {
                const aStock = getProductWarehouseStock(a.id, transferFromWarehouseId.value);
                const bStock = getProductWarehouseStock(b.id, transferFromWarehouseId.value);
                return bStock - aStock;
            })
            .slice(0, 12);
    }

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
        shops.push({ id: whId, name: w?.name || `Location #${whId}`, quantity: qty });
    }
    return { shops, totalUnits };
});

const hasMissingTargetBranch = computed(() => {
    if (isBranchToWarehouse.value || transferItems.value.length === 0) return false;
    return transferItems.value.some((item) =>
        (item.allocations || []).some((alloc) => Number(alloc.quantity || 0) > 0 && !alloc.to_warehouse_id)
    );
});

const transferValidationError = computed(() => {
    if (!transferFromWarehouseId.value) {
        return isBranchToWarehouse.value
            ? 'Please select a source Branch / Shop.'
            : 'Please select a source Warehouse.';
    }
    if (destinationWarehouses.value.length === 0) {
        return isBranchToWarehouse.value
            ? 'No Main Warehouse found to receive stock. Configure a Warehouse in Branches & Outlets.'
            : 'Add at least one Branch / Outlet in Branches & Outlets to transfer stock.';
    }
    if (isBranchToWarehouse.value && !branchReturnToWarehouseId.value) {
        return 'Please select the destination Main Warehouse.';
    }
    if (transferItems.value.length === 0) return '';

    let totalEnteredUnits = 0;
    for (const item of transferItems.value) {
        const label = item.size_style ? `${item.name} / ${item.size_style}` : item.name;
        const avail = getItemAvailable(item);
        const alloc = getItemAllocated(item);
        totalEnteredUnits = Number((totalEnteredUnits + alloc).toFixed(4));
        if (alloc > avail + 1e-9) {
            return `"${label}" quantity (${alloc}) exceeds available stock (${avail}) in ${isBranchToWarehouse.value ? 'selected branch' : 'source warehouse'}.`;
        }
        if (!isBranchToWarehouse.value && hasDuplicateShops(item)) {
            return `"${label}" has the same destination branch selected twice. Combine or pick another branch.`;
        }
    }
    if (totalEnteredUnits <= 0) {
        return 'Enter a transfer quantity greater than 0.';
    }
    if (!isBranchToWarehouse.value && hasMissingTargetBranch.value) {
        return 'Target Branch is mandatory! Please select a Target Branch before submitting transfer.';
    }
    if (transferDestinationSummary.value.totalUnits <= 0) {
        return 'Enter a transfer quantity greater than 0.';
    }
    return '';
});

function onVoucherQueryInput() {
    showVoucherDropdown.value = true;
    showTransferProductDropdown.value = false;
    if (
        selectedTransferVoucher.value &&
        transferVoucherQuery.value.trim().toLowerCase() !==
            String(selectedTransferVoucher.value.voucher_no || '').trim().toLowerCase()
    ) {
        selectedTransferVoucher.value = null;
    }
}

function handleVoucherSearchSubmit() {
    if (isBranchToWarehouse.value) return;
    const q = transferVoucherQuery.value.trim().toLowerCase();
    if (!q) {
        showVoucherDropdown.value = true;
        return;
    }

    const list = props.purchaseVouchers || [];
    const exactMatch = list.find(
        (v) =>
            String(v.voucher_no || '').trim().toLowerCase() === q ||
            String(v.order_number || '').trim().toLowerCase() === q ||
            (v.supplier_invoice_no && String(v.supplier_invoice_no).trim().toLowerCase() === q)
    );
    if (exactMatch) {
        loadVoucherIntoTransfer(exactMatch);
        return;
    }

    const matches = filteredPurchaseVouchers.value;
    if (matches.length === 1) {
        loadVoucherIntoTransfer(matches[0]);
        return;
    }

    showVoucherDropdown.value = true;
    if (matches.length === 0) {
        playScanError();
        transferFeedback.value = {
            type: 'error',
            text: `No pending PV voucher found matching "${transferVoucherQuery.value.trim()}".`,
        };
    }
}

function loadVoucherIntoTransfer(voucher) {
    if (!voucher || isBranchToWarehouse.value) return;
    selectedTransferVoucher.value = voucher;
    transferVoucherQuery.value = voucher.voucher_no;
    showVoucherDropdown.value = false;

    if (voucher.warehouse_id && (props.warehouses || []).some((w) => Number(w.id) === Number(voucher.warehouse_id))) {
        transferFromWarehouseId.value = Number(voucher.warehouse_id);
    }

    // Keep Target Branch open/empty unless the user already explicitly selected a valid destination branch
    const dests = destinationWarehouses.value;
    const chosenDestId =
        defaultToWarehouseId.value && dests.some((w) => String(w.id) === String(defaultToWarehouseId.value))
            ? defaultToWarehouseId.value
            : '';
    defaultToWarehouseId.value = chosenDestId;

    // Auto-select full remaining invoice quantity for all items (user can manually reduce any qty)
    let totalLoadedQty = 0;
    transferItems.value = (voucher.items || []).map((it) => {
        const avail = getProductWarehouseStock(it.product_id, transferFromWarehouseId.value);
        const remainingFromVoucher = Number(it.remaining_qty ?? it.purchased_qty ?? 0);
        const initialQty = avail > 0 ? Math.min(remainingFromVoucher, avail) : 0;
        totalLoadedQty = Number((totalLoadedQty + initialQty).toFixed(4));
        return {
            product_id: it.product_id,
            name: it.name,
            size_style: it.size_style || '',
            sku: it.sku || '',
            barcode: it.barcode || '',
            purchased_qty: Number(it.purchased_qty || 0),
            transferred_qty: Number(it.transferred_qty || 0),
            remaining_qty: remainingFromVoucher,
            allocations: [
                {
                    id: makeAllocId(),
                    to_warehouse_id: chosenDestId,
                    quantity: initialQty,
                },
            ],
        };
    });

    transferReason.value = `Stock distribution from ${voucher.voucher_no}`;
    playScanSuccess();
    transferFeedback.value = {
        type: 'success',
        text: chosenDestId
            ? `Loaded full invoice qty (${totalLoadedQty} pcs across ${transferItems.value.length} item(s)) from ${voucher.voucher_no}. Edit quantities manually if you want to reduce or split.`
            : `Loaded full invoice qty (${totalLoadedQty} pcs across ${transferItems.value.length} item(s)) from ${voucher.voucher_no}. Please select a Target Branch (mandatory) before transfer — you can also edit any qty manually.`,
    };
}

function clearTransferQueue() {
    selectedTransferVoucher.value = null;
    transferVoucherQuery.value = '';
    transferBarcodeQuery.value = '';
    showVoucherDropdown.value = false;
    showTransferProductDropdown.value = false;
    transferItems.value = [];
    transferReason.value = '';
    transferFeedback.value = null;
    if (!isBranchToWarehouse.value) {
        defaultToWarehouseId.value = '';
    }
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
                text: `Increased "${label}" transfer qty (+1). Available left in ${isBranchToWarehouse.value ? 'branch' : 'source'}: ${getItemRemaining(existing)}.`,
            };
        } else {
            playScanError();
            transferFeedback.value = {
                type: 'error',
                text: `"${label}" is already at max available stock (${avail}) in ${isBranchToWarehouse.value ? 'selected branch' : 'source warehouse'}.`,
            };
        }
        transferBarcodeQuery.value = '';
        showTransferProductDropdown.value = false;
        return;
    }

    const destId = isBranchToWarehouse.value
        ? branchReturnToWarehouseId.value || destinationWarehouses.value[0]?.id || ''
        : defaultToWarehouseId.value || '';
    const qty = avail > 0 ? Math.min(Number(initialQty || 1), avail) : 0;

    transferItems.value.unshift({
        product_id: prod.id,
        name: prod.name,
        size_style: prod.size_style || '',
        sku: prod.sku || '',
        barcode: prod.barcode || '',
        purchased_qty: null,
        transferred_qty: 0,
        remaining_qty: null,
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
                ? isBranchToWarehouse.value
                    ? `Scanned "${label}" (Branch Stock: ${avail}). Set quantity to transfer back to ${targetMainWarehouseObj.value?.name || 'Main Warehouse'}.`
                    : `Added "${label}" (Available in warehouse: ${avail}). Set qty or click "+ Split to Another Branch".`
                : `Product "${label}" has 0 stock in selected ${isBranchToWarehouse.value ? 'branch' : 'warehouse'}.`,
    };
    transferBarcodeQuery.value = '';
    showTransferProductDropdown.value = false;
}

async function handleTransferBarcodeScan(rawCode) {
    const code = String(rawCode || transferBarcodeQuery.value || '').trim();
    if (!code) return;
    const lower = code.toLowerCase();

    if (isBranchToWarehouse.value) {
        // Strict Barcode-Only Match for Branch -> Warehouse
        const exactBarcode = (props.productsList || []).find(
            (p) =>
                (p.barcode && String(p.barcode).trim().toLowerCase() === lower) ||
                (p.alternate_barcode && String(p.alternate_barcode).trim().toLowerCase() === lower)
        );
        if (exactBarcode) {
            addProductToTransfer(exactBarcode, 1);
            return;
        }

        if (filteredTransferProducts.value.length === 1) {
            addProductToTransfer(filteredTransferProducts.value[0], 1);
            return;
        }

        try {
            const res = await axios.get(route('products.lookup-barcode'), { params: { barcode: code } });
            const foundProd = res.data?.found ? res.data.product : null;
            if (
                foundProd &&
                (String(foundProd.barcode || '').trim().toLowerCase() === lower ||
                    String(foundProd.alternate_barcode || '').trim().toLowerCase() === lower)
            ) {
                const matchedLocal = (props.productsList || []).find((p) => Number(p.id) === Number(foundProd.id));
                addProductToTransfer(matchedLocal || foundProd, 1);
                return;
            }
        } catch {
            // fall through
        }

        playScanError();
        transferFeedback.value = {
            type: 'error',
            text: `Barcode "${code}" not found. Branch → Warehouse transfer works with product Barcode only.`,
        };
        return;
    }

    // Warehouse -> Branch: Barcode, Alt Barcode, SKU or single search match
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
    if (isBranchToWarehouse.value) return;
    const dests = destinationWarehouses.value;
    if (dests.length === 0) return;

    const usedIds = new Set((item.allocations || []).map((a) => String(a.to_warehouse_id)));
    const nextDest = dests.find((w) => !usedIds.has(String(w.id))) || dests[0];

    const avail = getItemAvailable(item);
    const allocated = getItemAllocated(item);
    let suggestedQty = 0;
    if (item.remaining_qty !== null && item.remaining_qty !== undefined) {
        const targetCap = Math.min(Number(item.remaining_qty), avail);
        suggestedQty = Math.max(0, Number((targetCap - allocated).toFixed(4)));
        if (suggestedQty === 0 && avail > allocated) {
            suggestedQty = Math.max(0, Number((avail - allocated).toFixed(4)));
        }
    } else if (item.purchased_qty !== null && item.purchased_qty !== undefined) {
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
            const targetWhId = isBranchToWarehouse.value
                ? Number(branchReturnToWarehouseId.value)
                : Number(alloc.to_warehouse_id);
            if (targetWhId && qty > 0) {
                flattened.push({
                    product_id: Number(item.product_id),
                    to_warehouse_id: targetWhId,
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

    const existingInvoiceIds = new Set((props.transferInvoices || []).map((inv) => Number(inv.id)));
    const wasWarehouseToBranch = !isBranchToWarehouse.value;

    transferForm.transfer_direction = transferDirection.value;
    transferForm.from_warehouse_id = Number(transferFromWarehouseId.value);
    transferForm.voucher_no = isBranchToWarehouse.value ? '' : selectedTransferVoucher.value?.voucher_no || '';
    transferForm.reason = transferReason.value || '';
    transferForm.redirect_to = '/inventory/transfers';
    transferForm.transfers = flattened;

    isSubmittingTransfer.value = true;
    transferForm.post(route('inventory.transfer'), {
        preserveScroll: true,
        onSuccess: () => {
            isSubmittingTransfer.value = false;
            clearTransferQueue();
            historyTab.value = 'invoices';
            playScanSuccess();

            const newlyCreated = (props.transferInvoices || []).filter(
                (inv) => !existingInvoiceIds.has(Number(inv.id))
            );
            recentDispatchedInvoices.value = newlyCreated;

            if (wasWarehouseToBranch && newlyCreated.length === 1) {
                openInvoicePreview(newlyCreated[0]);
            }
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
                        :href="route('inventory.transfers.pending-approvals')"
                        class="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-amber-50 border border-amber-200 hover:bg-amber-100 text-amber-800 text-xs font-bold shadow-xs transition"
                    >
                        <span>Pending Approval</span>
                        <span
                            v-if="(metrics?.pending_approvals || $page.props.pending_transfer_approvals || 0) > 0"
                            class="px-1.5 py-0.5 rounded-full bg-amber-500 text-slate-950 text-[10px] font-black"
                        >
                            {{ metrics?.pending_approvals || $page.props.pending_transfer_approvals }}
                        </span>
                    </Link>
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
                    <span class="text-[10px] sm:text-xs font-bold uppercase tracking-wider text-slate-400">Dispatch Invoices</span>
                    <div class="text-lg sm:text-2xl font-black text-slate-900 mt-1">
                        {{ Number(metrics?.total_invoices ?? transferInvoices.length).toLocaleString() }}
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
                    <span class="text-[10px] sm:text-xs font-bold uppercase tracking-wider text-slate-400">Warehouses &amp; Branches</span>
                    <div class="text-lg sm:text-2xl font-black text-emerald-600 mt-1">
                        {{ metrics?.warehouses_count || warehouses.length }}
                    </div>
                </div>
                <div class="bg-white p-4 rounded-2xl border border-slate-200/80 shadow-xs">
                    <span class="text-[10px] sm:text-xs font-bold uppercase tracking-wider text-slate-400">Pending PV Vouchers</span>
                    <div class="text-lg sm:text-2xl font-black text-violet-600 mt-1">
                        {{ metrics?.vouchers_ready ?? purchaseVouchers.length }}
                    </div>
                </div>
            </div>

            <!-- Newly Created Transfer Request Quick-Action Bar -->
            <div
                v-if="recentDispatchedInvoices.length > 0"
                class="bg-amber-50 border border-amber-200 rounded-2xl px-4 py-3 flex flex-wrap items-center justify-between gap-3 shadow-xs"
            >
                <div class="flex items-center gap-2.5">
                    <span class="w-8 h-8 rounded-xl bg-amber-500 text-slate-950 flex items-center justify-center shrink-0">
                        <svg class="w-4 h-4" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                            <path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M12 8v4l3 3m6-3a9 9 0 11-18 0 9 9 0 0118 0z" />
                        </svg>
                    </span>
                    <div>
                        <div class="text-xs font-extrabold text-amber-950">
                            {{ recentDispatchedInvoices.length }} Transfer Invoice{{ recentDispatchedInvoices.length > 1 ? 's' : '' }} Sent to Pending Approval
                        </div>
                        <div class="text-[11px] text-amber-800">
                            Stock will only be deducted and added to destination once approved in Stock Transfer Pending Approval.
                        </div>
                    </div>
                </div>
                <div class="flex flex-wrap items-center gap-2">
                    <Link
                        :href="route('inventory.transfers.pending-approvals')"
                        class="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-amber-600 hover:bg-amber-700 text-white text-xs font-bold shadow-xs transition"
                    >
                        <span>Review &amp; Approve &rarr;</span>
                    </Link>
                    <button
                        v-for="inv in recentDispatchedInvoices"
                        :key="inv.id"
                        type="button"
                        @click="openInvoicePreview(inv)"
                        class="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-white hover:bg-amber-100 text-amber-900 border border-amber-300 text-xs font-bold shadow-xs transition"
                    >
                        <span>{{ inv.invoice_no }} &rarr; {{ inv.to_warehouse?.name }} ({{ inv.total_items }} items)</span>
                    </button>
                    <button
                        type="button"
                        @click="recentDispatchedInvoices = []"
                        class="text-amber-500 hover:text-amber-800 text-xs font-bold px-1.5"
                    >
                        ✕
                    </button>
                </div>
            </div>

            <!-- 2. Main Transfer Workbench -->
            <div class="bg-white rounded-2xl border border-slate-200/80 shadow-xs p-4 sm:p-6">
                <!-- Header + Direction Switcher -->
                <div class="flex flex-col lg:flex-row lg:items-center justify-between gap-3 pb-4 border-b border-slate-100 mb-4">
                    <div class="flex items-center gap-3">
                        <div
                            class="w-10 h-10 rounded-xl text-white flex items-center justify-center shadow-md shrink-0 transition-colors"
                            :class="isBranchToWarehouse ? 'bg-gradient-to-tr from-emerald-600 to-teal-600 shadow-emerald-500/20' : 'bg-gradient-to-tr from-indigo-600 to-violet-600 shadow-indigo-500/20'"
                        >
                            <svg class="w-5 h-5" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                                <path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M8 7h12m0 0l-4-4m4 4l-4 4m0 6H4m0 0l4 4m-4-4l4-4" />
                            </svg>
                        </div>
                        <div>
                            <h2 class="text-sm sm:text-base font-extrabold text-slate-900">
                                {{ isBranchToWarehouse ? 'Branch to Main Warehouse Transfer (Barcode Only)' : 'Warehouse to Branch Stock Dispatch' }}
                            </h2>
                            <p class="text-xs text-slate-500 mt-0.5">
                                {{
                                    isBranchToWarehouse
                                        ? 'Scan or enter product Barcode and Quantity to return/transfer stock from Branch directly into Main Warehouse'
                                        : 'Search a pending PV Purchase Voucher or scan Barcode, then split custom quantities across branches'
                                }}
                            </p>
                        </div>
                    </div>

                    <div class="flex flex-wrap items-center gap-2">
                        <!-- Mode Segmented Toggle -->
                        <div class="inline-flex p-1 bg-slate-100 rounded-xl border border-slate-200/80">
                            <button
                                type="button"
                                @click="setTransferDirection('warehouse_to_branch')"
                                class="px-3 py-1.5 rounded-lg text-xs font-extrabold transition-all whitespace-nowrap flex items-center gap-1.5"
                                :class="!isBranchToWarehouse ? 'bg-indigo-600 text-white shadow-xs' : 'text-slate-600 hover:text-slate-900'"
                            >
                                <span>Warehouse &rarr; Branch</span>
                            </button>
                            <button
                                type="button"
                                @click="setTransferDirection('branch_to_warehouse')"
                                class="px-3 py-1.5 rounded-lg text-xs font-extrabold transition-all whitespace-nowrap flex items-center gap-1.5"
                                :class="isBranchToWarehouse ? 'bg-emerald-600 text-white shadow-xs' : 'text-slate-600 hover:text-slate-900'"
                            >
                                <span>Branch &rarr; Warehouse</span>
                            </button>
                        </div>

                        <button
                            v-if="transferItems.length > 0 || selectedTransferVoucher"
                            type="button"
                            @click="clearTransferQueue"
                            class="px-3 py-1.5 rounded-xl bg-slate-100 hover:bg-slate-200 text-slate-600 text-xs font-bold transition"
                        >
                            Clear
                        </button>
                    </div>
                </div>

                <form @submit.prevent="submitTransfer" class="space-y-4">
                    <!-- MODE A: WAREHOUSE -> BRANCH CONTROLS -->
                    <div
                        v-if="!isBranchToWarehouse"
                        class="grid grid-cols-1 lg:grid-cols-12 gap-3 bg-slate-50/90 p-3.5 rounded-2xl border border-slate-200/80"
                    >
                        <!-- From Warehouse -->
                        <div class="lg:col-span-3">
                            <label class="block text-[11px] font-bold uppercase tracking-wider text-slate-500 mb-1">From Warehouse *</label>
                            <select
                                v-model="transferFromWarehouseId"
                                required
                                class="w-full px-3 py-2 rounded-xl text-xs font-semibold bg-white border border-slate-200 focus:border-indigo-500 focus:ring-2 focus:ring-indigo-100"
                            >
                                <option v-for="w in sourceLocationOptions" :key="w.id" :value="w.id">
                                    {{ w.name }} ({{ w.code }})
                                </option>
                            </select>
                        </div>

                        <!-- Purchase Voucher Search (PV Only — Type to Search + Enter) -->
                        <div class="lg:col-span-4 relative">
                            <label class="block text-[11px] font-bold uppercase tracking-wider text-slate-500 mb-1">Search Purchase Voucher (PV)</label>
                            <div class="flex items-center gap-1.5">
                                <div class="relative flex-1">
                                    <input
                                        type="text"
                                        data-ignore-barcode-scanner
                                        v-model="transferVoucherQuery"
                                        @focus="showVoucherDropdown = true; showTransferProductDropdown = false"
                                        @input="onVoucherQueryInput"
                                        @keydown.enter.prevent="handleVoucherSearchSubmit()"
                                        placeholder="Type PV-2026-..., Supplier or Invoice + Enter..."
                                        class="w-full pl-8 pr-8 py-2 rounded-xl text-xs bg-white border border-slate-200 focus:border-indigo-500 focus:ring-2 focus:ring-indigo-100"
                                    />
                                    <svg class="w-3.5 h-3.5 text-slate-400 absolute left-2.5 top-2.5" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                                        <path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M21 21l-6-6m2-5a7 7 0 11-14 0 7 7 0 0114 0z" />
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
                                <button
                                    type="button"
                                    @click="handleVoucherSearchSubmit()"
                                    class="px-3 py-2 rounded-xl bg-indigo-600 hover:bg-indigo-700 text-white text-xs font-bold shrink-0 transition"
                                >
                                    Search
                                </button>
                            </div>

                            <!-- Voucher Dropdown -->
                            <div
                                v-if="showVoucherDropdown"
                                class="absolute left-0 right-0 mt-1.5 bg-white border border-slate-200 rounded-xl shadow-xl z-30 max-h-64 overflow-y-auto divide-y divide-slate-100"
                            >
                                <div class="flex items-center justify-between px-3 py-1.5 bg-slate-50 text-[10px] font-bold uppercase text-slate-500 sticky top-0">
                                    <span>Pending PV Vouchers ({{ filteredPurchaseVouchers.length }})</span>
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
                                        <div class="text-xs font-extrabold text-indigo-700 truncate flex items-center gap-1.5">
                                            <span>{{ v.voucher_no }}</span>
                                            <span
                                                v-if="v.is_partially_transferred"
                                                class="px-1.5 py-0.5 rounded bg-amber-50 text-amber-700 border border-amber-200 text-[9px] font-bold uppercase"
                                            >
                                                Partial
                                            </span>
                                            <span v-if="v.supplier_invoice_no" class="text-[10px] font-mono text-slate-400 font-normal">({{ v.supplier_invoice_no }})</span>
                                        </div>
                                        <div class="text-[11px] text-slate-600 truncate">{{ v.supplier_name }} &bull; {{ v.warehouse_name }}</div>
                                    </div>
                                    <div class="text-right shrink-0">
                                        <span class="inline-block px-1.5 py-0.5 rounded bg-emerald-50 text-emerald-700 border border-emerald-200 text-[10px] font-bold font-mono">
                                            {{ v.total_qty }} pcs left
                                        </span>
                                        <div class="text-[10px] text-slate-400 mt-0.5">
                                            {{ v.items.length }} item(s)<span v-if="v.is_partially_transferred"> &bull; of {{ v.purchased_total_qty }}</span>
                                        </div>
                                    </div>
                                </button>
                                <div v-if="filteredPurchaseVouchers.length === 0" class="px-3 py-4 text-center text-xs text-slate-400">
                                    No PV vouchers with remaining stock to transfer.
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

                    <!-- MODE B: BRANCH -> WAREHOUSE CONTROLS (BARCODE ONLY) -->
                    <div
                        v-else
                        class="grid grid-cols-1 lg:grid-cols-12 gap-3 bg-emerald-50/60 p-3.5 rounded-2xl border border-emerald-200/80"
                    >
                        <!-- From Branch / Shop -->
                        <div class="lg:col-span-3">
                            <label class="block text-[11px] font-bold uppercase tracking-wider text-emerald-800 mb-1">From Branch / Shop *</label>
                            <select
                                v-model="transferFromWarehouseId"
                                required
                                class="w-full px-3 py-2 rounded-xl text-xs font-semibold bg-white border border-emerald-200 focus:border-emerald-500 focus:ring-2 focus:ring-emerald-100"
                            >
                                <option value="" disabled>Select Branch / Shop</option>
                                <option v-for="w in sourceLocationOptions" :key="w.id" :value="w.id">
                                    {{ w.name }} ({{ w.code }})
                                </option>
                            </select>
                        </div>

                        <!-- To Main Warehouse -->
                        <div class="lg:col-span-3">
                            <label class="block text-[11px] font-bold uppercase tracking-wider text-emerald-800 mb-1">To Main Warehouse *</label>
                            <select
                                v-model="branchReturnToWarehouseId"
                                required
                                class="w-full px-3 py-2 rounded-xl text-xs font-semibold bg-white border border-emerald-200 focus:border-emerald-500 focus:ring-2 focus:ring-emerald-100"
                            >
                                <option v-for="w in destinationWarehouses" :key="w.id" :value="w.id">
                                    {{ w.name }} ({{ w.code }})
                                </option>
                            </select>
                        </div>

                        <!-- Barcode ONLY Scan / Entry -->
                        <div class="lg:col-span-6 relative">
                            <label class="block text-[11px] font-bold uppercase tracking-wider text-emerald-800 mb-1">
                                Scan / Enter Barcode Only *
                            </label>
                            <div class="flex items-center gap-1.5">
                                <div class="relative flex-1">
                                    <input
                                        type="text"
                                        v-model="transferBarcodeQuery"
                                        @focus="showTransferProductDropdown = true"
                                        @input="showTransferProductDropdown = true"
                                        @keydown.enter.prevent="handleTransferBarcodeScan()"
                                        placeholder="Scan or type Barcode & press Enter..."
                                        class="w-full pl-8 pr-8 py-2 rounded-xl text-xs font-mono bg-white border border-emerald-300 focus:border-emerald-600 focus:ring-2 focus:ring-emerald-100"
                                    />
                                    <svg class="w-3.5 h-3.5 text-emerald-600 absolute left-2.5 top-2.5" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                                        <path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M12 4v1m6 11h2m-6 0h-2v4m0-11v3m0 0h.01M12 12h4.01M16 20h4M4 12h4m12 0h.01M5 8h2a1 1 0 001-1V5a1 1 0 00-1-1H5a1 1 0 00-1 1v2a1 1 0 001 1zm12 0h2a1 1 0 001-1V5a1 1 0 00-1-1h-2a1 1 0 00-1 1v2a1 1 0 001 1zM5 20h2a1 1 0 001-1v-2a1 1 0 00-1-1H5a1 1 0 00-1 1v2a1 1 0 001 1z" />
                                    </svg>
                                    <button
                                        type="button"
                                        @click="isCameraModalOpen = true"
                                        title="Scan barcode with camera"
                                        class="absolute right-2 top-2 text-emerald-600 hover:text-emerald-800"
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
                                    class="px-4 py-2 rounded-xl bg-emerald-700 hover:bg-emerald-800 text-white text-xs font-bold shrink-0 transition"
                                >
                                    Scan / Add
                                </button>
                            </div>

                            <!-- Barcode-Only Dropdown -->
                            <div
                                v-if="showTransferProductDropdown && filteredTransferProducts.length > 0"
                                class="absolute left-0 right-0 mt-1.5 bg-white border border-emerald-200 rounded-xl shadow-xl z-30 max-h-64 overflow-y-auto divide-y divide-slate-100"
                            >
                                <div class="flex items-center justify-between px-3 py-1.5 bg-emerald-50 text-[10px] font-bold uppercase text-emerald-700 sticky top-0">
                                    <span>Barcode Matches ({{ filteredTransferProducts.length }})</span>
                                    <button type="button" @click="showTransferProductDropdown = false" class="text-emerald-700 hover:underline">Close</button>
                                </div>
                                <button
                                    v-for="p in filteredTransferProducts"
                                    :key="p.id"
                                    type="button"
                                    @click="addProductToTransfer(p, 1)"
                                    class="w-full text-left px-3 py-2 hover:bg-emerald-50/70 transition flex items-center justify-between gap-2"
                                >
                                    <div class="min-w-0">
                                        <div class="text-xs font-mono font-extrabold text-emerald-800 truncate">
                                            {{ p.barcode || p.alternate_barcode }}
                                        </div>
                                        <div class="text-[11px] font-semibold text-slate-700 truncate">
                                            {{ p.name }}<span v-if="p.size_style" class="text-slate-500 font-normal"> / {{ p.size_style }}</span>
                                        </div>
                                    </div>
                                    <span
                                        class="px-2 py-0.5 rounded-md text-[10px] font-mono font-bold shrink-0"
                                        :class="getProductWarehouseStock(p.id, transferFromWarehouseId) > 0 ? 'bg-emerald-50 text-emerald-700 border border-emerald-200' : 'bg-rose-50 text-rose-600 border border-rose-200'"
                                    >
                                        Branch Stock: {{ getProductWarehouseStock(p.id, transferFromWarehouseId) }}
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

                    <!-- Helper Bar -->
                    <div class="flex flex-wrap items-center justify-between gap-2 px-1">
                        <div class="flex items-center gap-2 flex-wrap">
                            <span v-if="!isBranchToWarehouse && selectedTransferVoucher" class="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-indigo-50 text-indigo-700 border border-indigo-200 text-xs font-bold">
                                Voucher: {{ selectedTransferVoucher.voucher_no }}
                            </span>
                            <span v-if="isBranchToWarehouse && targetMainWarehouseObj" class="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-emerald-50 text-emerald-800 border border-emerald-200 text-xs font-bold">
                                Destination: {{ targetMainWarehouseObj.name }} (Stock will be added here)
                            </span>
                            <span class="text-xs text-slate-500 font-medium">
                                {{ transferItems.length }} item(s) ready to transfer
                            </span>
                        </div>

                        <div v-if="!isBranchToWarehouse && destinationWarehouses.length > 0" class="flex items-center gap-2 flex-wrap">
                            <span class="text-[11px] font-bold" :class="hasMissingTargetBranch ? 'text-amber-800' : 'text-slate-600'">
                                Default Target Branch <span class="text-rose-500">*</span>
                            </span>
                            <select
                                v-model="defaultToWarehouseId"
                                class="px-2.5 py-1.5 rounded-lg text-xs font-semibold transition focus:border-indigo-500"
                                :class="
                                    !defaultToWarehouseId && transferItems.length > 0 && hasMissingTargetBranch
                                        ? 'border-2 border-amber-400 bg-amber-50 text-amber-950 ring-2 ring-amber-200/70'
                                        : 'border border-slate-200 bg-white text-slate-800'
                                "
                            >
                                <option value="">-- Select Target Branch (Mandatory) --</option>
                                <option v-for="w in destinationWarehouses" :key="w.id" :value="w.id">
                                    {{ w.name }} ({{ w.code }})
                                </option>
                            </select>
                            <button
                                v-if="transferItems.length > 0 && defaultToWarehouseId"
                                type="button"
                                @click="applyDefaultShopToAll"
                                class="px-2.5 py-1.5 rounded-lg text-[11px] font-bold bg-indigo-50 hover:bg-indigo-100 text-indigo-700 border border-indigo-200 transition"
                            >
                                Apply to All Rows
                            </button>
                        </div>
                        <div v-else-if="destinationWarehouses.length === 0" class="text-xs font-semibold text-amber-700 bg-amber-50 border border-amber-200 px-3 py-1.5 rounded-lg">
                            Add a Branch / Warehouse in <Link :href="route('warehouses.index')" class="underline font-bold">Branches &amp; Outlets</Link> first.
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
                                        <span v-if="item.barcode" class="text-slate-700 font-bold">Barcode: {{ item.barcode }}</span>
                                        <span v-if="item.sku">&bull; SKU: {{ item.sku }}</span>
                                    </div>
                                </div>

                                <div class="flex items-center gap-2 flex-wrap">
                                    <span
                                        v-if="!isBranchToWarehouse && item.remaining_qty !== null && item.remaining_qty !== undefined"
                                        class="px-2 py-0.5 rounded-md text-[11px] font-bold bg-indigo-50 text-indigo-700 border border-indigo-200 font-mono"
                                    >
                                        Voucher Left: {{ item.remaining_qty }}<span v-if="item.transferred_qty > 0" class="text-indigo-500 font-normal"> / {{ item.purchased_qty }}</span>
                                    </span>
                                    <span class="px-2 py-0.5 rounded-md text-[11px] font-bold bg-slate-100 text-slate-700 border border-slate-200 font-mono">
                                        {{ isBranchToWarehouse ? 'Branch Stock' : 'In Source' }}: {{ getItemAvailable(item) }}
                                    </span>
                                    <span
                                        v-if="isBranchToWarehouse && targetMainWarehouseObj"
                                        class="px-2 py-0.5 rounded-md text-[11px] font-bold bg-emerald-50 text-emerald-700 border border-emerald-200 font-mono"
                                    >
                                        Main WH: {{ getProductWarehouseStock(item.product_id, targetMainWarehouseObj.id) }} &rarr; {{ Number((getProductWarehouseStock(item.product_id, targetMainWarehouseObj.id) + getItemAllocated(item)).toFixed(4)) }}
                                    </span>
                                    <span
                                        v-else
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

                            <!-- BRANCH -> WAREHOUSE: Simple Direct Quantity Row -->
                            <div v-if="isBranchToWarehouse" class="mt-2.5 flex flex-wrap items-center justify-between gap-2 bg-emerald-50/50 px-3 py-2 rounded-xl border border-emerald-200/70">
                                <div class="text-xs font-bold text-emerald-900">
                                    Return to &rarr; <span class="text-emerald-700">{{ targetMainWarehouseObj?.name || 'Main Warehouse' }}</span>
                                </div>

                                <div class="flex items-center gap-1.5">
                                    <span class="text-[11px] font-bold text-slate-600 mr-1">Quantity:</span>
                                    <button
                                        type="button"
                                        @click="item.allocations[0].quantity = Math.max(0, Number((Number(item.allocations[0].quantity || 0) - 1).toFixed(4)))"
                                        class="w-7 h-7 rounded-lg bg-white border border-slate-200 hover:bg-slate-100 text-slate-700 font-bold text-xs flex items-center justify-center"
                                    >
                                        &minus;
                                    </button>
                                    <input
                                        type="number"
                                        step="any"
                                        min="0"
                                        v-model.number="item.allocations[0].quantity"
                                        class="w-24 px-2 py-1.5 text-center rounded-lg text-xs font-mono font-extrabold bg-white border border-emerald-300 focus:border-emerald-600"
                                        placeholder="Qty"
                                    />
                                    <button
                                        type="button"
                                        @click="item.allocations[0].quantity = Number((Number(item.allocations[0].quantity || 0) + 1).toFixed(4))"
                                        class="w-7 h-7 rounded-lg bg-white border border-slate-200 hover:bg-slate-100 text-slate-700 font-bold text-xs flex items-center justify-center"
                                    >
                                        +
                                    </button>
                                    <button
                                        v-if="getItemAvailable(item) > 0 && getItemRemaining(item) > 0"
                                        type="button"
                                        @click="item.allocations[0].quantity = getItemAvailable(item)"
                                        class="px-2 py-1 rounded-lg bg-emerald-100 hover:bg-emerald-200 text-emerald-800 text-[10px] font-bold transition"
                                    >
                                        All ({{ getItemAvailable(item) }})
                                    </button>
                                </div>
                            </div>

                            <!-- WAREHOUSE -> BRANCH: Multi-Shop Split Rows -->
                            <div v-else class="mt-2.5 space-y-2">
                                <div
                                    v-for="(alloc, aIdx) in item.allocations"
                                    :key="alloc.id"
                                    class="flex flex-wrap sm:flex-nowrap items-center gap-2 bg-slate-50/80 px-2.5 py-2 rounded-xl border border-slate-200/70"
                                >
                                    <span class="text-[10px] font-extrabold uppercase tracking-wider text-slate-400 w-16 shrink-0">
                                        Branch #{{ aIdx + 1 }}
                                    </span>

                                    <select
                                        v-model="alloc.to_warehouse_id"
                                        required
                                        class="flex-1 min-w-[180px] px-2.5 py-1.5 rounded-lg text-xs font-semibold focus:border-indigo-500"
                                        :class="
                                            !alloc.to_warehouse_id && Number(alloc.quantity || 0) > 0
                                                ? 'bg-amber-50 border-2 border-amber-400 text-amber-950'
                                                : 'bg-white border border-slate-200 text-slate-800'
                                        "
                                    >
                                        <option value="">-- Select Target Branch (Required) --</option>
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
                                        <span>Split to Another Branch</span>
                                        <span v-if="getItemRemaining(item) > 0" class="text-slate-400 font-normal">(auto-fills remaining)</span>
                                    </button>
                                    <span v-else class="text-[11px] text-slate-400">Add more branches in Branches &amp; Outlets to split across branches</span>

                                    <span v-if="getItemAllocated(item) > getItemAvailable(item) + 1e-9" class="text-[11px] font-bold text-rose-600">
                                        Exceeds source stock by {{ Number((getItemAllocated(item) - getItemAvailable(item)).toFixed(4)) }}!
                                    </span>
                                </div>
                            </div>
                        </div>

                        <!-- Empty Queue State -->
                        <div v-if="transferItems.length === 0" class="text-center py-9 px-4 rounded-2xl border-2 border-dashed border-slate-200 bg-slate-50/50">
                            <p class="text-sm font-bold text-slate-700">
                                {{ isBranchToWarehouse ? 'Scan a product Barcode to transfer from Branch to Main Warehouse' : 'Ready to dispatch stock from Warehouse to Branches' }}
                            </p>
                            <p class="text-xs text-slate-500 mt-1 max-w-xl mx-auto">
                                <span v-if="isBranchToWarehouse">
                                    Select your <strong>Branch / Shop</strong> above, scan or type the product <strong>Barcode</strong>, enter the <strong>Quantity</strong>, and transfer — stock will be added directly to <strong>{{ targetMainWarehouseObj?.name || 'Main Warehouse' }}</strong>.
                                </span>
                                <span v-else>
                                    Select a pending <strong>PV Purchase Voucher</strong> above to load remaining items, or <strong>scan/search a Barcode</strong> and split custom quantities across branches (e.g. 4 pcs to Branch A + 6 pcs to Branch B).
                                </span>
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
                                :placeholder="isBranchToWarehouse ? 'e.g. Unsold stock return to Main Warehouse...' : 'e.g. Branch dispatch from PV-2026-0005...'"
                                class="w-full px-3 py-2 rounded-xl text-xs border border-slate-200 focus:border-indigo-500"
                            />
                        </div>

                        <div class="md:col-span-6 flex flex-col justify-end">
                            <div
                                v-if="transferDestinationSummary.shops.length > 0"
                                class="rounded-xl px-3 py-2 border"
                                :class="isBranchToWarehouse ? 'bg-emerald-50/80 border-emerald-200/80' : 'bg-indigo-50/70 border-indigo-200/70'"
                            >
                                <div
                                    class="text-[10px] font-extrabold uppercase tracking-wider mb-1"
                                    :class="isBranchToWarehouse ? 'text-emerald-700' : 'text-indigo-500'"
                                >
                                    {{ isBranchToWarehouse ? 'Stock Adding to Main Warehouse' : 'Branch Distribution Summary' }}
                                </div>
                                <div class="flex flex-wrap gap-1.5">
                                    <span
                                        v-for="s in transferDestinationSummary.shops"
                                        :key="s.id"
                                        class="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-white border text-[11px] font-bold text-slate-800"
                                        :class="isBranchToWarehouse ? 'border-emerald-200' : 'border-indigo-200'"
                                    >
                                        <span>&rarr; {{ s.name }}:</span>
                                        <span class="font-mono" :class="isBranchToWarehouse ? 'text-emerald-700' : 'text-indigo-700'">+{{ s.quantity }}</span>
                                    </span>
                                </div>
                            </div>
                        </div>
                    </div>

                    <div v-if="transferValidationError && transferItems.length > 0" class="px-3.5 py-2 rounded-xl bg-rose-50 border border-rose-200 text-xs font-bold text-rose-700">
                        {{ transferValidationError }}
                    </div>

                    <div class="flex flex-wrap items-center justify-between gap-2.5 pt-3 border-t border-slate-100">
                        <span class="text-[11px] text-slate-500">
                            {{
                                isBranchToWarehouse
                                    ? 'Creates a Return Invoice in Pending Approval — Main Warehouse stock updates only after approval.'
                                    : transferDestinationSummary.shops.length > 0
                                    ? `Creates ${transferDestinationSummary.shops.length} Transfer Invoice${transferDestinationSummary.shops.length > 1 ? 's' : ''} in Pending Approval — branch stock updates only after approval.`
                                    : 'All transfers are submitted for approval first; stock is added to the destination only after approval.'
                            }}
                        </span>
                        <button
                            type="submit"
                            :disabled="isSubmittingTransfer || transferItems.length === 0 || Boolean(transferValidationError)"
                            class="px-5 py-2.5 rounded-xl text-white text-xs font-bold shadow-sm transition disabled:opacity-50"
                            :class="isBranchToWarehouse ? 'bg-emerald-600 hover:bg-emerald-700 shadow-emerald-600/30' : 'bg-indigo-600 hover:bg-indigo-700 shadow-indigo-600/30'"
                        >
                            <span v-if="isSubmittingTransfer">Submitting for Approval...</span>
                            <span v-else-if="isBranchToWarehouse && transferDestinationSummary.totalUnits > 0">
                                Submit Return for Approval ({{ transferDestinationSummary.totalUnits }} pcs &rarr; {{ targetMainWarehouseObj?.name || 'Main Warehouse' }})
                            </span>
                            <span v-else-if="transferDestinationSummary.totalUnits > 0">
                                Submit Transfer for Approval ({{ transferDestinationSummary.totalUnits }} pcs &rarr; {{ transferDestinationSummary.shops.length }} branch{{ transferDestinationSummary.shops.length > 1 ? 'es' : '' }})
                            </span>
                            <span v-else>Submit Transfer for Approval</span>
                        </button>
                    </div>
                </form>
            </div>

            <!-- 3. Stock Dispatch Invoices & Item Movement Log -->
            <div class="bg-white rounded-2xl border border-slate-200/80 shadow-xs overflow-hidden">
                <div class="p-4 border-b border-slate-100 flex flex-col lg:flex-row lg:items-center justify-between gap-3">
                    <div class="flex flex-wrap items-center gap-3">
                        <div class="inline-flex p-1 bg-slate-100 rounded-xl border border-slate-200/80">
                            <button
                                type="button"
                                @click="historyTab = 'invoices'"
                                class="px-3 py-1.5 rounded-lg text-xs font-extrabold transition flex items-center gap-1.5"
                                :class="historyTab === 'invoices' ? 'bg-white text-indigo-700 shadow-xs' : 'text-slate-600 hover:text-slate-900'"
                            >
                                <span>Dispatch Invoices</span>
                                <span
                                    class="px-1.5 py-0.5 rounded-md text-[10px] font-mono"
                                    :class="historyTab === 'invoices' ? 'bg-indigo-100 text-indigo-700' : 'bg-slate-200/70 text-slate-600'"
                                >
                                    {{ transferInvoices.length }}
                                </span>
                            </button>
                            <button
                                type="button"
                                @click="historyTab = 'movements'"
                                class="px-3 py-1.5 rounded-lg text-xs font-extrabold transition"
                                :class="historyTab === 'movements' ? 'bg-white text-slate-900 shadow-xs' : 'text-slate-600 hover:text-slate-900'"
                            >
                                Item Movement Log
                            </button>
                        </div>
                        <p class="text-[11px] text-slate-500 hidden sm:block">
                            {{
                                historyTab === 'invoices'
                                    ? 'Grouped branch dispatch invoices — click any invoice to view or print all included products'
                                    : 'Detailed per-item stock out/in movements across warehouses & branches'
                            }}
                        </p>
                    </div>

                    <div class="flex flex-wrap items-center gap-2">
                        <input
                            type="text"
                            v-model="historySearch"
                            @keyup.enter="applyHistoryFilters"
                            placeholder="Search TI-2026..., PV, item, barcode..."
                            class="px-3 py-1.5 rounded-xl text-xs border border-slate-200 focus:border-indigo-500 min-w-[200px]"
                        />
                        <select
                            v-model="historyWarehouseId"
                            @change="applyHistoryFilters"
                            class="px-3 py-1.5 rounded-xl text-xs border border-slate-200 focus:border-indigo-500"
                        >
                            <option value="">All Warehouses / Branches</option>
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

                <!-- TAB 1: DISPATCH INVOICES TABLE -->
                <div v-if="historyTab === 'invoices'">
                    <div class="overflow-x-auto custom-scrollbar">
                        <table class="w-full text-left text-xs min-w-[820px]">
                            <thead>
                                <tr class="bg-slate-50/80 border-b border-slate-200 text-slate-500 uppercase text-[10px] font-bold">
                                    <th class="py-3 px-4 whitespace-nowrap">Invoice No</th>
                                    <th class="py-3 px-4 whitespace-nowrap">Date &amp; Time</th>
                                    <th class="py-3 px-4 whitespace-nowrap">From &rarr; To Shop / Warehouse</th>
                                    <th class="py-3 px-4 whitespace-nowrap">Products Under Invoice</th>
                                    <th class="py-3 px-4 text-center whitespace-nowrap">Total Qty</th>
                                    <th class="py-3 px-4 text-right whitespace-nowrap">Cost / Retail Value</th>
                                    <th class="py-3 px-4 text-right whitespace-nowrap">Invoice Actions</th>
                                </tr>
                            </thead>
                            <tbody class="divide-y divide-slate-100">
                                <tr v-for="inv in transferInvoices" :key="inv.id" class="hover:bg-slate-50/70 transition-colors">
                                    <td class="py-3 px-4 whitespace-nowrap">
                                        <button
                                            type="button"
                                            @click="openInvoicePreview(inv)"
                                            class="font-mono font-extrabold text-xs px-2 py-1 rounded-lg border transition"
                                            :class="
                                                inv.direction === 'branch_to_warehouse'
                                                    ? 'bg-emerald-50 text-emerald-700 border-emerald-200 hover:bg-emerald-100'
                                                    : 'bg-indigo-50 text-indigo-700 border-indigo-200 hover:bg-indigo-100'
                                            "
                                        >
                                            {{ inv.invoice_no }}
                                        </button>
                                        <div v-if="inv.voucher_no" class="text-[10px] text-slate-400 font-mono mt-1">
                                            PV: {{ inv.voucher_no }}
                                        </div>
                                    </td>
                                    <td class="py-3 px-4 font-mono text-[11px] text-slate-500 whitespace-nowrap">
                                        {{ formatDate(inv.created_at) }}
                                        <div class="text-[10px] text-slate-400 font-sans">By {{ inv.creator?.name || 'System' }}</div>
                                    </td>
                                    <td class="py-3 px-4 whitespace-nowrap">
                                        <div class="flex items-center gap-1.5 font-bold text-slate-800">
                                            <span>{{ inv.from_warehouse?.name || 'Source' }}</span>
                                            <span class="text-slate-400">&rarr;</span>
                                            <span :class="inv.direction === 'branch_to_warehouse' ? 'text-emerald-700' : 'text-indigo-700'">
                                                {{ inv.to_warehouse?.name || 'Destination' }}
                                            </span>
                                        </div>
                                        <div class="flex flex-wrap items-center gap-1 mt-1">
                                            <span
                                                class="inline-block px-1.5 py-0.5 rounded text-[9px] font-bold uppercase tracking-wider border"
                                                :class="
                                                    inv.direction === 'branch_to_warehouse'
                                                        ? 'bg-emerald-50 text-emerald-700 border-emerald-200'
                                                        : 'bg-indigo-50 text-indigo-700 border-indigo-200'
                                                "
                                            >
                                                {{ inv.direction === 'branch_to_warehouse' ? 'Branch → Warehouse Return' : 'Warehouse → Branch Dispatch' }}
                                            </span>
                                            <span
                                                class="inline-block px-1.5 py-0.5 rounded text-[9px] font-extrabold uppercase tracking-wider border"
                                                :class="
                                                    (inv.normalized_status || inv.status) === 'pending_approval'
                                                        ? 'bg-amber-50 text-amber-800 border-amber-200'
                                                        : (inv.normalized_status || inv.status) === 'rejected'
                                                          ? 'bg-rose-50 text-rose-700 border-rose-200'
                                                          : 'bg-emerald-50 text-emerald-700 border-emerald-200'
                                                "
                                            >
                                                {{
                                                    (inv.normalized_status || inv.status) === 'pending_approval'
                                                        ? 'Pending Approval'
                                                        : (inv.normalized_status || inv.status) === 'rejected'
                                                          ? 'Rejected'
                                                          : 'Approved'
                                                }}
                                            </span>
                                        </div>
                                    </td>
                                    <td class="py-3 px-4 max-w-[260px]">
                                        <div class="font-bold text-slate-800 text-[11px]">
                                            {{ inv.total_items || (inv.items || []).length }} product(s)
                                        </div>
                                        <div class="text-[10px] text-slate-500 truncate mt-0.5">
                                            {{
                                                (inv.items || [])
                                                    .slice(0, 2)
                                                    .map((it) => (it.size_style ? `${it.name} / ${it.size_style}` : it.name) + ` (${it.quantity})`)
                                                    .join(', ')
                                            }}<span v-if="(inv.items || []).length > 2"> +{{ inv.items.length - 2 }} more</span>
                                        </div>
                                    </td>
                                    <td class="py-3 px-4 text-center whitespace-nowrap">
                                        <span class="inline-flex items-center px-2.5 py-0.5 rounded-lg bg-slate-100 text-slate-900 font-mono font-extrabold text-xs">
                                            {{ inv.total_quantity }} pcs
                                        </span>
                                    </td>
                                    <td class="py-3 px-4 text-right font-mono whitespace-nowrap">
                                        <div class="font-bold text-slate-900">{{ formatMoney(inv.total_cost_value) }}</div>
                                        <div class="text-[10px] text-slate-400">MRP: {{ formatMoney(inv.total_retail_value) }}</div>
                                    </td>
                                    <td class="py-3 px-4 text-right whitespace-nowrap">
                                        <div class="inline-flex items-center gap-1.5">
                                            <button
                                                type="button"
                                                @click="openInvoicePreview(inv)"
                                                class="px-2.5 py-1.5 rounded-lg bg-indigo-50 hover:bg-indigo-100 text-indigo-700 text-[11px] font-bold transition"
                                            >
                                                View Invoice
                                            </button>
                                            <a
                                                :href="getInvoicePrintUrl(inv, true)"
                                                target="_blank"
                                                rel="noopener"
                                                class="px-2.5 py-1.5 rounded-lg bg-slate-100 hover:bg-slate-200 text-slate-700 text-[11px] font-bold transition inline-flex items-center"
                                            >
                                                Print
                                            </a>
                                        </div>
                                    </td>
                                </tr>
                            </tbody>
                        </table>
                    </div>

                    <div v-if="!transferInvoices || transferInvoices.length === 0" class="text-center py-12 text-slate-400 text-xs">
                        No Stock Dispatch Invoices yet. Dispatch products from Warehouse to Branch above to generate your first Dispatch Invoice.
                    </div>
                </div>

                <!-- TAB 2: DETAILED ITEM MOVEMENT LOG -->
                <div v-else>
                    <div class="overflow-x-auto custom-scrollbar">
                        <table class="w-full text-left text-xs min-w-[760px]">
                            <thead>
                                <tr class="bg-slate-50/80 border-b border-slate-200 text-slate-500 uppercase text-[10px] font-bold">
                                    <th class="py-3 px-4 whitespace-nowrap">Date &amp; Time</th>
                                    <th class="py-3 px-4 whitespace-nowrap">Invoice No</th>
                                    <th class="py-3 px-4 whitespace-nowrap">Item / Size SL / Style</th>
                                    <th class="py-3 px-4 whitespace-nowrap">Warehouse / Branch</th>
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
                                        <button
                                            v-if="m.transfer_invoice_no"
                                            type="button"
                                            @click="openInvoiceByNo(m.transfer_invoice_no)"
                                            class="font-mono font-bold text-[11px] px-2 py-0.5 rounded bg-indigo-50 text-indigo-700 border border-indigo-200 hover:bg-indigo-100 transition"
                                        >
                                            {{ m.transfer_invoice_no }}
                                        </button>
                                        <span v-else class="text-[11px] text-slate-300">&mdash;</span>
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
                        No stock transfer history recorded yet. Use the workbench above to transfer stock between warehouses and branches.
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
        </div>

        <!-- Stock Dispatch Invoice Preview & Print Modal -->
        <Modal :show="isInvoiceModalOpen" @close="isInvoiceModalOpen = false" max-width="4xl">
            <div v-if="previewInvoice" class="p-5 sm:p-6">
                <!-- Modal Top Toolbar -->
                <div class="flex flex-wrap items-center justify-between gap-2 pb-4 border-b border-slate-200 mb-5">
                    <div class="flex items-center gap-2.5">
                        <span
                            class="px-2.5 py-1 rounded-lg text-[10px] font-extrabold uppercase tracking-wider text-white"
                            :class="previewInvoice.direction === 'branch_to_warehouse' ? 'bg-emerald-600' : 'bg-indigo-600'"
                        >
                            {{ previewInvoice.direction === 'branch_to_warehouse' ? 'Branch Return Invoice' : 'Stock Dispatch Invoice' }}
                        </span>
                        <span class="font-mono text-base font-black text-slate-900">{{ previewInvoice.invoice_no }}</span>
                    </div>
                    <div class="flex items-center gap-2">
                        <a
                            :href="getInvoicePrintUrl(previewInvoice, true)"
                            target="_blank"
                            rel="noopener"
                            class="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-xl text-white text-xs font-bold shadow-xs transition"
                            :class="previewInvoice.direction === 'branch_to_warehouse' ? 'bg-emerald-600 hover:bg-emerald-700' : 'bg-indigo-600 hover:bg-indigo-700'"
                        >
                            <svg class="w-4 h-4" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                                <path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M17 17h2a2 2 0 002-2v-4a2 2 0 00-2-2H5a2 2 0 00-2 2v4a2 2 0 002 2h2m2 4h6a2 2 0 002-2v-4a2 2 0 00-2-2H9a2 2 0 00-2 2v4a2 2 0 002 2zm8-12V5a2 2 0 00-2-2H9a2 2 0 00-2 2v4h10z" />
                            </svg>
                            <span>Print Invoice</span>
                        </a>
                        <button
                            type="button"
                            @click="isInvoiceModalOpen = false"
                            class="px-3 py-1.5 rounded-xl bg-slate-100 hover:bg-slate-200 text-slate-700 text-xs font-bold transition"
                        >
                            Close
                        </button>
                    </div>
                </div>

                <!-- Invoice Sheet Content -->
                <div class="space-y-4">
                    <!-- Company & Invoice Meta -->
                    <div class="flex flex-wrap items-start justify-between gap-4">
                        <div>
                            <h3 class="text-lg font-black text-slate-900">{{ company?.name || 'My Shop' }}</h3>
                            <p v-if="company?.address" class="text-xs text-slate-500 mt-0.5">{{ company.address }}</p>
                            <p v-if="company?.phone || company?.email" class="text-xs text-slate-500">
                                <span v-if="company.phone">Phone: {{ company.phone }}</span>
                                <span v-if="company.phone && company.email"> &bull; </span>
                                <span v-if="company.email">{{ company.email }}</span>
                            </p>
                        </div>
                        <div class="text-left sm:text-right text-xs text-slate-600 space-y-0.5">
                            <div>Date: <strong class="text-slate-900">{{ formatDate(previewInvoice.created_at) }}</strong></div>
                            <div>Prepared By: <strong class="text-slate-900">{{ previewInvoice.creator?.name || 'System' }}</strong></div>
                            <div v-if="previewInvoice.voucher_no" class="text-indigo-700 font-bold">
                                Source Purchase Voucher: {{ previewInvoice.voucher_no }}
                            </div>
                        </div>
                    </div>

                    <!-- From / To Cards -->
                    <div class="grid grid-cols-1 sm:grid-cols-2 gap-3">
                        <div class="rounded-xl border border-slate-200 bg-slate-50/80 p-3">
                            <div class="text-[10px] font-extrabold uppercase tracking-wider text-slate-400">
                                Dispatched From ({{ previewInvoice.direction === 'branch_to_warehouse' ? 'Branch / Shop' : 'Main Warehouse' }})
                            </div>
                            <div class="text-sm font-extrabold text-slate-900 mt-0.5">
                                {{ previewInvoice.from_warehouse?.name || 'Source Warehouse' }}
                            </div>
                            <div class="text-[11px] text-slate-500 mt-0.5">
                                Code: {{ previewInvoice.from_warehouse?.code || 'N/A' }}
                                <span v-if="previewInvoice.from_warehouse?.location"> &bull; {{ previewInvoice.from_warehouse.location }}</span>
                            </div>
                        </div>
                        <div
                            class="rounded-xl border p-3"
                            :class="previewInvoice.direction === 'branch_to_warehouse' ? 'border-emerald-200 bg-emerald-50/50' : 'border-indigo-200 bg-indigo-50/50'"
                        >
                            <div
                                class="text-[10px] font-extrabold uppercase tracking-wider"
                                :class="previewInvoice.direction === 'branch_to_warehouse' ? 'text-emerald-700' : 'text-indigo-600'"
                            >
                                Delivered To ({{ previewInvoice.direction === 'branch_to_warehouse' ? 'Main Warehouse' : 'Branch / Shop' }})
                            </div>
                            <div class="text-sm font-extrabold text-slate-900 mt-0.5">
                                {{ previewInvoice.to_warehouse?.name || 'Destination Shop' }}
                            </div>
                            <div class="text-[11px] text-slate-500 mt-0.5">
                                Code: {{ previewInvoice.to_warehouse?.code || 'N/A' }}
                                <span v-if="previewInvoice.to_warehouse?.location"> &bull; {{ previewInvoice.to_warehouse.location }}</span>
                            </div>
                        </div>
                    </div>

                    <!-- Line Items Table -->
                    <div class="overflow-x-auto rounded-xl border border-slate-200">
                        <table class="w-full text-left text-xs min-w-[640px]">
                            <thead>
                                <tr class="bg-slate-50 border-b border-slate-200 text-slate-500 uppercase text-[10px] font-bold">
                                    <th class="py-2.5 px-3 text-center w-10">#</th>
                                    <th class="py-2.5 px-3">Item / Size SL / Style</th>
                                    <th class="py-2.5 px-3 text-center">Unit</th>
                                    <th class="py-2.5 px-3 text-center">Qty</th>
                                    <th class="py-2.5 px-3 text-right">Cost Rate</th>
                                    <th class="py-2.5 px-3 text-right">Sale Rate</th>
                                    <th class="py-2.5 px-3 text-right">Cost Total</th>
                                    <th class="py-2.5 px-3 text-right">Retail Value</th>
                                </tr>
                            </thead>
                            <tbody class="divide-y divide-slate-100">
                                <tr v-for="(it, idx) in previewInvoice.items" :key="`${it.product_id}-${idx}`">
                                    <td class="py-2.5 px-3 text-center text-slate-400 font-mono">{{ idx + 1 }}</td>
                                    <td class="py-2.5 px-3">
                                        <div class="font-bold text-slate-900">
                                            {{ it.name }}<span v-if="it.size_style" class="text-slate-500 font-normal"> / {{ it.size_style }}</span>
                                        </div>
                                        <div class="text-[10px] font-mono text-slate-400">
                                            <span v-if="it.barcode">Barcode: {{ it.barcode }}</span>
                                            <span v-if="it.barcode && it.sku"> &bull; </span>
                                            <span v-if="it.sku">SKU: {{ it.sku }}</span>
                                        </div>
                                    </td>
                                    <td class="py-2.5 px-3 text-center text-slate-600">{{ it.unit || 'PCS' }}</td>
                                    <td class="py-2.5 px-3 text-center font-mono font-extrabold text-slate-900">{{ it.quantity }}</td>
                                    <td class="py-2.5 px-3 text-right font-mono text-slate-600">{{ formatMoney(it.unit_cost) }}</td>
                                    <td class="py-2.5 px-3 text-right font-mono text-slate-600">{{ formatMoney(it.unit_price) }}</td>
                                    <td class="py-2.5 px-3 text-right font-mono font-bold text-slate-900">{{ formatMoney(it.total_cost) }}</td>
                                    <td class="py-2.5 px-3 text-right font-mono font-bold text-indigo-700">{{ formatMoney(it.total_retail) }}</td>
                                </tr>
                            </tbody>
                            <tfoot>
                                <tr class="bg-slate-50 border-t-2 border-slate-200 font-extrabold text-slate-900">
                                    <td colspan="3" class="py-2.5 px-3 text-right">
                                        TOTAL ({{ previewInvoice.total_items || (previewInvoice.items || []).length }} Item(s))
                                    </td>
                                    <td class="py-2.5 px-3 text-center font-mono text-sm">{{ previewInvoice.total_quantity }}</td>
                                    <td colspan="2"></td>
                                    <td class="py-2.5 px-3 text-right font-mono">{{ formatMoney(previewInvoice.total_cost_value) }}</td>
                                    <td class="py-2.5 px-3 text-right font-mono text-indigo-700">{{ formatMoney(previewInvoice.total_retail_value) }}</td>
                                </tr>
                            </tfoot>
                        </table>
                    </div>

                    <div v-if="previewInvoice.notes" class="rounded-xl bg-slate-50 border border-slate-200 px-3.5 py-2.5 text-xs text-slate-700">
                        <strong class="text-slate-900">Notes:</strong> {{ previewInvoice.notes }}
                    </div>

                    <div class="grid grid-cols-3 gap-6 pt-8 text-center text-[11px] text-slate-500">
                        <div class="border-t border-slate-300 pt-1.5 font-bold text-slate-700">Dispatched By</div>
                        <div class="border-t border-slate-300 pt-1.5 font-bold text-slate-700">Checked By</div>
                        <div class="border-t border-slate-300 pt-1.5 font-bold text-slate-700">
                            Received By ({{ previewInvoice.to_warehouse?.name || 'Branch' }})
                        </div>
                    </div>
                </div>
            </div>
        </Modal>

        <!-- Camera Scanner Modal -->
        <BarcodeCameraModal
            v-model:open="isCameraModalOpen"
            @scan="handleTransferBarcodeScan"
        />
    </AppLayout>
</template>
