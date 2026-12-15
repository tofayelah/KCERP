<script setup>
import { ref, computed, watch } from 'vue';
import { Head, Link, router, useForm } from '@inertiajs/vue3';
import axios from 'axios';
import AppLayout from '@/Layouts/AppLayout.vue';
import CurrencyDisplay from '@/Components/CurrencyDisplay.vue';
import Modal from '@/Components/Modal.vue';
import SearchableSelect from '@/Components/SearchableSelect.vue';
import BarcodeCameraModal from '@/Components/BarcodeCameraModal.vue';
import { useBarcodeScanner } from '@/Composables/useBarcodeScanner';
import { playScanSuccess, playScanError } from '@/Utils/sound';
import { formatDate } from '@/Utils/date';

const props = defineProps({
    metrics: Object,
    stockItems: Object,
    movements: Object,
    warehouses: Array,
    categories: Array,
    productsList: Array,
    purchaseVouchers: {
        type: Array,
        default: () => [],
    },
    transferInvoices: {
        type: Array,
        default: () => [],
    },
    company: {
        type: Object,
        default: () => ({ name: 'My Shop', currency_symbol: '৳' }),
    },
    printToken: {
        type: String,
        default: '',
    },
    filters: Object,
});

const currentTab = ref(props.filters?.tab || 'stock');
const search = ref(props.filters?.search || '');
const warehouseFilter = ref(props.filters?.warehouse_id || '');
const categoryFilter = ref(props.filters?.category_id || '');

// Modals state
const isAdjustModalOpen = ref(false);
const isTransferModalOpen = ref(false);
const isAuditModalOpen = ref(false);
const isCameraModalOpen = ref(false);
const previewInvoice = ref(null);
const isInvoiceModalOpen = ref(false);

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

// Audit Cycle Count State
const auditWarehouseId = ref(props.warehouseFilter || props.warehouses[0]?.id || '');
const auditBarcode = ref('');
const auditFeedback = ref(null);
const auditList = ref([]);
const isLookingUp = ref(false);

// Adjust Form
const adjustForm = useForm({
    product_id: '',
    warehouse_id: props.warehouses[0]?.id || '',
    new_quantity: '',
    reason: '',
});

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

// Smart Multi-Shop Stock Transfer State
// Transfer Direction: 'warehouse_to_branch' | 'branch_to_warehouse'
const transferDirection = ref('warehouse_to_branch');
let allocCounter = 1;
const makeAllocId = () => `alloc-${allocCounter++}`;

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
    selectedTransferVoucher.value = null;
    transferVoucherQuery.value = '';
    showVoucherDropdown.value = false;
    transferBarcodeQuery.value = '';
    showTransferProductDropdown.value = false;
    transferItems.value = [];
    transferReason.value = '';
    transferFeedback.value = null;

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
    if (!q) return list.slice(0, 12);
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
        .slice(0, 15);
});

const filteredTransferProducts = computed(() => {
    const q = transferBarcodeQuery.value.trim().toLowerCase();
    if (!q) return [];

    if (isBranchToWarehouse.value) {
        // Branch -> Warehouse: STRICTLY barcode-only matching
        return (props.productsList || [])
            .filter((p) => {
                const bc = String(p.barcode || '').trim().toLowerCase();
                const alt = String(p.alternate_barcode || '').trim().toLowerCase();
                return (bc && bc.includes(q)) || (alt && alt.includes(q));
            })
            .slice(0, 10);
    }

    return (props.productsList || [])
        .filter((p) => {
            const haystack = `${p.name || ''} ${p.size_style || ''} ${p.sku || ''} ${p.barcode || ''} ${p.alternate_barcode || ''}`.toLowerCase();
            return haystack.includes(q);
        })
        .slice(0, 10);
});

const transferDestinationSummary = computed(() => {
    const byWh = new Map();
    let totalUnits = 0;
    for (const item of transferItems.value) {
        for (const alloc of item.allocations || []) {
            const qty = Number(alloc.quantity || 0);
            const targetId = isBranchToWarehouse.value
                ? Number(branchReturnToWarehouseId.value || alloc.to_warehouse_id || 0)
                : Number(alloc.to_warehouse_id || 0);
            if (!targetId || qty <= 0) continue;
            byWh.set(targetId, Number(((byWh.get(targetId) || 0) + qty).toFixed(4)));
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
            ? 'Please select a source Branch / Outlet.'
            : 'Please select a source Main Warehouse.';
    }
    if (isBranchToWarehouse.value) {
        if (!branchReturnToWarehouseId.value) {
            return 'Please select the destination Main Warehouse.';
        }
        if (String(transferFromWarehouseId.value) === String(branchReturnToWarehouseId.value)) {
            return 'Source Branch and destination Main Warehouse must be different.';
        }
    } else if (destinationWarehouses.value.length === 0) {
        return 'Add at least one Branch / Outlet in Branches & Outlets to transfer stock.';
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
            return `"${label}" has the same destination shop selected twice. Combine or pick another shop.`;
        }
    }
    if (totalEnteredUnits <= 0) {
        return isBranchToWarehouse.value
            ? 'Enter a return quantity greater than 0.'
            : 'Enter a transfer quantity greater than 0.';
    }
    if (!isBranchToWarehouse.value && hasMissingTargetBranch.value) {
        return 'Target Branch is mandatory! Please select a Target Branch before submitting transfer.';
    }
    if (transferDestinationSummary.value.totalUnits <= 0) {
        return isBranchToWarehouse.value
            ? 'Enter a return quantity greater than 0.'
            : 'Enter a transfer quantity greater than 0 for at least one branch.';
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
    if (!voucher) return;
    selectedTransferVoucher.value = voucher;
    transferVoucherQuery.value = voucher.voucher_no;
    showVoucherDropdown.value = false;

    if (voucher.warehouse_id && (props.warehouses || []).some((w) => Number(w.id) === Number(voucher.warehouse_id))) {
        transferFromWarehouseId.value = Number(voucher.warehouse_id);
    }

    // Keep Target Branch open/empty unless the user already selected a valid destination branch
    const dests = destinationWarehouses.value;
    const chosenDestId =
        defaultToWarehouseId.value && dests.some((w) => String(w.id) === String(defaultToWarehouseId.value))
            ? defaultToWarehouseId.value
            : '';
    defaultToWarehouseId.value = chosenDestId;

    // Auto-select full remaining invoice quantity for all items (editable downward)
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

function clearSelectedVoucher() {
    selectedTransferVoucher.value = null;
    transferVoucherQuery.value = '';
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
                text: `Increased "${label}" quantity (+1). Available left: ${getItemRemaining(existing)}.`,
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
        ? branchReturnToWarehouseId.value || defaultMainWarehouse.value?.id || ''
        : defaultToWarehouseId.value || '';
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
                ? isBranchToWarehouse.value
                    ? `Scanned "${label}" (Branch Stock: ${avail}). Set quantity to return to ${targetMainWarehouseObj.value?.name || 'Main Warehouse'}.`
                    : `Added "${label}" (Available in source: ${avail}). Set qty or click "+ Split Shop".`
                : `Added "${label}", but 0 stock available in ${isBranchToWarehouse.value ? 'selected branch' : 'selected source warehouse'}.`,
    };
    transferBarcodeQuery.value = '';
    showTransferProductDropdown.value = false;
}

async function handleTransferBarcodeScan(rawCode) {
    const code = String(rawCode || transferBarcodeQuery.value || '').trim();
    if (!code) return;
    const lower = code.toLowerCase();

    if (isBranchToWarehouse.value) {
        // Branch -> Warehouse: STRICTLY match Barcode / Alternate Barcode only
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
            if (res.data?.found && res.data?.product) {
                const apiProd = res.data.product;
                const apiBc = String(apiProd.barcode || '').trim().toLowerCase();
                const apiAlt = String(apiProd.alternate_barcode || '').trim().toLowerCase();
                if (apiBc === lower || apiAlt === lower) {
                    const matchedLocal = (props.productsList || []).find((p) => Number(p.id) === Number(apiProd.id));
                    addProductToTransfer(matchedLocal || apiProd, 1);
                    return;
                }
            }
        } catch {
            // fall through to not found feedback
        }

        playScanError();
        transferFeedback.value = {
            type: 'error',
            text: `Barcode "${code}" not found. Branch → Main Warehouse transfer accepts product Barcodes only.`,
        };
        return;
    }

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
        // fall through to not found feedback
    }

    playScanError();
    transferFeedback.value = {
        type: 'error',
        text: `No product matched barcode / SKU "${code}".`,
    };
}

function addSplitAllocation(item) {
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

function handleFilter() {
    router.get(route('inventory.index'), {
        tab: currentTab.value,
        search: search.value || undefined,
        warehouse_id: warehouseFilter.value || undefined,
        category_id: categoryFilter.value || undefined,
    }, {
        preserveState: true,
        replace: true,
        preserveScroll: true,
    });
}

function setTab(tab) {
    currentTab.value = tab;
    handleFilter();
}

function clearFilters() {
    search.value = '';
    warehouseFilter.value = '';
    categoryFilter.value = '';
    router.get(route('inventory.index'), { tab: currentTab.value }, { preserveState: false, replace: true, preserveScroll: true });
}

function openAdjustModal(product = null) {
    adjustForm.reset();
    adjustForm.clearErrors();
    if (product) {
        adjustForm.product_id = product.id;
    }
    adjustForm.warehouse_id = warehouseFilter.value || props.warehouses[0]?.id || '';
    isAdjustModalOpen.value = true;
}

function openTransferModal(product = null) {
    transferForm.reset();
    transferForm.clearErrors();
    transferVoucherQuery.value = '';
    showVoucherDropdown.value = false;
    selectedTransferVoucher.value = null;
    transferBarcodeQuery.value = '';
    showTransferProductDropdown.value = false;
    transferFeedback.value = null;
    transferReason.value = '';
    transferItems.value = [];

    const filteredWh = warehouseFilter.value
        ? (props.warehouses || []).find((w) => String(w.id) === String(warehouseFilter.value))
        : null;

    if (filteredWh && !isWarehouseHub(filteredWh) && branchOutlets.value.length > 0) {
        transferDirection.value = 'branch_to_warehouse';
        transferFromWarehouseId.value = filteredWh.id;
        branchReturnToWarehouseId.value = defaultMainWarehouse.value?.id || mainWarehouseHubs.value[0]?.id || '';
    } else {
        transferDirection.value = 'warehouse_to_branch';
        const initialFrom = filteredWh?.id || defaultMainWarehouse.value?.id || props.warehouses[0]?.id || '';
        transferFromWarehouseId.value = initialFrom;
        defaultToWarehouseId.value = '';
        branchReturnToWarehouseId.value = defaultMainWarehouse.value?.id || props.warehouses[0]?.id || '';
    }

    if (product && product.id) {
        const localProd = (props.productsList || []).find((p) => Number(p.id) === Number(product.id)) || product;
        addProductToTransfer(localProd, 1);
    }

    isTransferModalOpen.value = true;
}

function openAuditModal() {
    auditWarehouseId.value = warehouseFilter.value || props.warehouses[0]?.id || '';
    auditFeedback.value = null;
    isAuditModalOpen.value = true;
}

function updateAuditCount(item, change) {
    item.counted_qty = Math.max(0, Number((item.counted_qty + change).toFixed(2)));
    item.variance = Number((item.counted_qty - item.system_stock).toFixed(2));
    item.reconciled = item.variance === 0;
}

function onCountInput(item) {
    item.counted_qty = Math.max(0, Number(item.counted_qty || 0));
    item.variance = Number((item.counted_qty - item.system_stock).toFixed(2));
    item.reconciled = item.variance === 0;
}

function reconcileItem(item) {
    if (item.reconciling) return;
    item.reconciling = true;
    router.post(route('inventory.adjust'), {
        warehouse_id: auditWarehouseId.value,
        product_id: item.product_id,
        new_quantity: item.counted_qty,
        reason: 'Physical stock audit cycle count scan reconciliation',
    }, {
        preserveScroll: true,
        preserveState: true,
        onSuccess: () => {
            item.reconciling = false;
            item.reconciled = true;
            item.system_stock = item.counted_qty;
            item.variance = 0;
            playScanSuccess();
            auditFeedback.value = {
                type: 'success',
                text: `Successfully reconciled stock for "${item.name}" to ${item.counted_qty} units.`
            };
        },
        onError: (errors) => {
            item.reconciling = false;
            playScanError();
            auditFeedback.value = {
                type: 'error',
                text: 'Adjustment failed: ' + (Object.values(errors)[0] || 'Unknown error')
            };
        }
    });
}

function removeAuditItem(index) {
    auditList.value.splice(index, 1);
}

function clearAuditSheet() {
    auditList.value = [];
    auditFeedback.value = null;
}

async function handleBarcode(code) {
    if (!code || !code.trim()) return;
    const clean = code.trim();

    if (isTransferModalOpen.value) {
        await handleTransferBarcodeScan(clean);
    } else if (isAuditModalOpen.value) {
        await processAuditScan(clean);
    } else {
        search.value = clean;
        handleFilter();
        playScanSuccess();
    }
}

async function processAuditScan(code) {
    auditFeedback.value = null;

    // Check if already in audit list
    const existing = auditList.value.find(i =>
        (i.barcode && i.barcode.toLowerCase() === code.toLowerCase()) ||
        (i.sku && i.sku.toLowerCase() === code.toLowerCase())
    );

    if (existing) {
        existing.counted_qty += 1;
        existing.variance = Number((existing.counted_qty - existing.system_stock).toFixed(2));
        existing.reconciled = existing.variance === 0;
        playScanSuccess();
        auditFeedback.value = {
            type: 'success',
            text: `Count incremented for "${existing.name}" (Counted: ${existing.counted_qty} | System: ${existing.system_stock})`
        };
        auditBarcode.value = '';
        return;
    }

    // Lookup via API for stock level at selected warehouse
    isLookingUp.value = true;
    try {
        const response = await axios.get(route('products.lookup-barcode'), {
            params: { barcode: code }
        });

        if (response.data && response.data.found && response.data.product) {
            const prod = response.data.product;
            const sl = prod.stock_levels?.find(s => String(s.warehouse_id) === String(auditWarehouseId.value));
            const systemStock = sl ? Number(sl.quantity) : 0;
            const counted = 1;
            const variance = Number((counted - systemStock).toFixed(2));

            auditList.value.unshift({
                product_id: prod.id,
                name: prod.name,
                size_style: prod.size_style || '',
                sku: prod.sku,
                barcode: prod.barcode || code,
                category: prod.category?.name || 'General',
                unit: prod.unit?.short_name || 'pcs',
                system_stock: systemStock,
                counted_qty: counted,
                variance: variance,
                reconciling: false,
                reconciled: variance === 0
            });

            playScanSuccess();
            auditFeedback.value = {
                type: 'success',
                text: `Added "${prod.name}" to audit sheet (Counted: 1 | System: ${systemStock})`
            };
        } else {
            // Check local productsList fallback
            const local = (props.productsList || []).find(p =>
                (p.barcode && p.barcode.toLowerCase() === code.toLowerCase()) ||
                (p.sku && p.sku.toLowerCase() === code.toLowerCase())
            );
            if (local) {
                auditList.value.unshift({
                    product_id: local.id,
                    name: local.name,
                    size_style: local.size_style || '',
                    sku: local.sku,
                    barcode: local.barcode || code,
                    category: 'General',
                    unit: 'pcs',
                    system_stock: 0,
                    counted_qty: 1,
                    variance: 1,
                    reconciling: false,
                    reconciled: false
                });
                playScanSuccess();
                auditFeedback.value = {
                    type: 'success',
                    text: `Added "${local.name}" to audit sheet (Counted: 1)`
                };
            } else {
                playScanError();
                auditFeedback.value = {
                    type: 'error',
                    text: `Barcode or SKU "${code}" not found in catalog.`
                };
            }
        }
    } catch (err) {
        console.error('Audit lookup error:', err);
        playScanError();
        auditFeedback.value = {
            type: 'error',
            text: `Lookup failed for barcode "${code}".`
        };
    } finally {
        isLookingUp.value = false;
        auditBarcode.value = '';
    }
}

// Global Hardware Scanner Composable
useBarcodeScanner({
    onScan: (code) => {
        handleBarcode(code);
    },
    enabled: true,
});

function submitAdjust() {
    adjustForm.post(route('inventory.adjust'), {
        preserveScroll: true,
        onSuccess: () => {
            isAdjustModalOpen.value = false;
            adjustForm.reset();
        },
    });
}

function submitTransfer() {
    if (transferValidationError.value || isSubmittingTransfer.value) return;

    const flattened = [];
    for (const item of transferItems.value) {
        for (const alloc of item.allocations || []) {
            const qty = Number(alloc.quantity || 0);
            const targetWhId = isBranchToWarehouse.value
                ? Number(branchReturnToWarehouseId.value || alloc.to_warehouse_id || 0)
                : Number(alloc.to_warehouse_id || 0);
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
            text: 'Please add at least one product and enter quantity > 0.',
        };
        return;
    }

    const existingInvoiceIds = new Set((props.transferInvoices || []).map((inv) => Number(inv.id)));
    const wasWarehouseToBranch = !isBranchToWarehouse.value;

    transferForm.transfer_direction = transferDirection.value;
    transferForm.from_warehouse_id = Number(transferFromWarehouseId.value);
    transferForm.voucher_no = isBranchToWarehouse.value ? '' : selectedTransferVoucher.value?.voucher_no || '';
    transferForm.reason =
        transferReason.value ||
        (isBranchToWarehouse.value ? 'Branch to Main Warehouse Return Transfer (Barcode)' : '');
    transferForm.transfers = flattened;

    isSubmittingTransfer.value = true;
    transferForm.post(route('inventory.transfer'), {
        preserveScroll: true,
        onSuccess: () => {
            isSubmittingTransfer.value = false;
            isTransferModalOpen.value = false;
            transferItems.value = [];
            selectedTransferVoucher.value = null;
            transferVoucherQuery.value = '';
            transferBarcodeQuery.value = '';
            transferReason.value = '';
            transferFeedback.value = null;
            playScanSuccess();

            const newlyCreated = (props.transferInvoices || []).filter(
                (inv) => !existingInvoiceIds.has(Number(inv.id))
            );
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

const productOptions = computed(() => {
    return (props.productsList || []).map(p => ({
        value: p.id,
        label: p.size_style ? `${p.name} / ${p.size_style}` : p.name,
        meta: p.sku || p.barcode || '',
        searchText: `${p.name} ${p.size_style || ''} ${p.sku || ''} ${p.barcode || ''}`,
        id: p.id,
        name: p.name,
        size_style: p.size_style || '',
        sku: p.sku,
        barcode: p.barcode,
        cost_price: p.cost_price,
    }));
});
</script>

<template>
    <AppLayout>
        <Head title="Stock & Inventory Balances" />

        <template #header>
            <div class="flex items-center justify-between gap-2 w-full">
                <div class="min-w-0">
                    <h1 class="text-base sm:text-lg md:text-xl font-extrabold text-slate-900 tracking-tight truncate">Stock & Inventory Balances</h1>
                </div>
            </div>
        </template>

        <div class="space-y-4 sm:space-y-6">
            <!-- 1. KPI Metrics Cards (2x2 Grid on Mobile, 4-col on Desktop) -->
            <div class="grid grid-cols-2 lg:grid-cols-4 gap-2.5 sm:gap-4">
                <div class="bg-white p-3.5 sm:p-5 rounded-2xl border border-slate-200/80 shadow-xs flex flex-col justify-between">
                    <span class="text-[10px] sm:text-xs font-bold uppercase tracking-wider text-slate-400">Total Stock On Hand</span>
                    <div class="text-base sm:text-2xl font-black text-slate-900 mt-1 sm:mt-2">
                        {{ Number(metrics?.total_units || 0).toLocaleString() }} <span class="text-[11px] font-normal text-slate-500">units</span>
                    </div>
                    <div v-if="metrics?.total_incoming_units > 0" class="mt-1 flex items-center gap-1 text-[10px] font-semibold text-amber-600 truncate">
                        <span>+{{ Number(metrics.total_incoming_units).toLocaleString() }} incoming</span>
                    </div>
                </div>

                <div class="bg-white p-3.5 sm:p-5 rounded-2xl border border-slate-200/80 shadow-xs flex flex-col justify-between">
                    <span class="text-[10px] sm:text-xs font-bold uppercase tracking-wider text-slate-400">Holding Valuation</span>
                    <div class="text-base sm:text-2xl font-black text-indigo-600 mt-1 sm:mt-2">
                        <CurrencyDisplay :amount="metrics?.total_valuation || 0" />
                    </div>
                </div>

                <div class="bg-white p-3.5 sm:p-5 rounded-2xl border border-slate-200/80 shadow-xs flex flex-col justify-between">
                    <span class="text-[10px] sm:text-xs font-bold uppercase tracking-wider text-slate-400">Low Stock</span>
                    <div class="text-base sm:text-2xl font-black text-amber-600 mt-1 sm:mt-2">
                        {{ metrics?.low_stock_count || 0 }} <span class="text-[11px] font-normal text-slate-500">items</span>
                    </div>
                </div>

                <div class="bg-white p-3.5 sm:p-5 rounded-2xl border border-slate-200/80 shadow-xs flex flex-col justify-between">
                    <span class="text-[10px] sm:text-xs font-bold uppercase tracking-wider text-slate-400">Out of Stock</span>
                    <div class="text-base sm:text-2xl font-black text-rose-600 mt-1 sm:mt-2">
                        {{ metrics?.out_of_stock_count || 0 }} <span class="text-[11px] font-normal text-slate-500">items</span>
                    </div>
                </div>
            </div>

            <!-- 2. Tabs & Toolbar Header -->
            <div class="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                <!-- Navigation Tabs -->
                <div class="inline-flex p-1 bg-slate-200/70 rounded-xl text-xs font-bold overflow-x-auto no-scrollbar shrink-0">
                    <button
                        type="button"
                        @click="setTab('stock')"
                        class="px-3 sm:px-4 py-1.5 sm:py-2 rounded-lg transition-all whitespace-nowrap"
                        :class="currentTab === 'stock' ? 'bg-white text-indigo-600 shadow-xs' : 'text-slate-600 hover:text-slate-900'"
                    >
                        Stock Balances
                    </button>
                    <button
                        type="button"
                        @click="setTab('ledger')"
                        class="px-3 sm:px-4 py-1.5 sm:py-2 rounded-lg transition-all whitespace-nowrap"
                        :class="currentTab === 'ledger' ? 'bg-white text-indigo-600 shadow-xs' : 'text-slate-600 hover:text-slate-900'"
                    >
                        Audit Ledger
                    </button>
                </div>

                <!-- Action Buttons -->
                <div class="flex items-center gap-1.5 sm:gap-2 overflow-x-auto no-scrollbar pb-0.5 sm:pb-0">
                    <button
                        @click="openAuditModal()"
                        class="inline-flex items-center gap-1.5 px-3 py-1.5 sm:px-3.5 sm:py-2 rounded-xl bg-gradient-to-r from-emerald-600 to-teal-600 hover:from-emerald-700 hover:to-teal-700 text-white text-xs font-bold shadow-xs transition-all whitespace-nowrap active:scale-95"
                        title="Open physical stock audit cycle count scanner"
                    >
                        <svg class="w-4 h-4" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                            <path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M12 4v1m6 11h2m-6 0h-2v4m0-11v3m0 0h.01M12 12h4.01M16 20h4M4 12h4m12 0h.01M5 8h2a1 1 0 001-1V5a1 1 0 00-1-1H5a1 1 0 00-1 1v2a1 1 0 001 1zm12 0h2a1 1 0 001-1V5a1 1 0 00-1-1h-2a1 1 0 00-1 1v2a1 1 0 001 1zM5 20h2a1 1 0 001-1v-2a1 1 0 00-1-1H5a1 1 0 00-1 1v2a1 1 0 001 1z" />
                        </svg>
                        <span>Audit Scan</span>
                    </button>

                    <button
                        @click="openTransferModal()"
                        class="inline-flex items-center gap-1.5 px-3 py-1.5 sm:px-3.5 sm:py-2 rounded-xl bg-white border border-slate-200 hover:bg-slate-50 text-slate-700 text-xs font-semibold shadow-xs transition-all whitespace-nowrap active:scale-95"
                    >
                        <svg class="w-4 h-4 text-slate-400" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                            <path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M8 7h12m0 0l-4-4m4 4l-4 4m0 6H4m0 0l4 4m-4-4l4-4" />
                        </svg>
                        <span>Transfer</span>
                    </button>

                    <button
                        @click="openAdjustModal()"
                        class="inline-flex items-center gap-1.5 px-3 py-1.5 sm:px-4 sm:py-2 rounded-xl bg-indigo-600 hover:bg-indigo-700 text-white text-xs font-bold shadow-xs transition-all whitespace-nowrap active:scale-95"
                    >
                        <svg class="w-4 h-4" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                            <path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M12 4v16m8-8H4" />
                        </svg>
                        <span>Adjust</span>
                    </button>
                </div>
            </div>

            <!-- 3. Search & Filter Bar -->
            <div class="bg-white rounded-2xl border border-slate-200/80 p-3 sm:p-4 shadow-xs flex flex-col sm:flex-row sm:items-center justify-between gap-2.5 sm:gap-3">
                <div class="flex flex-1 flex-wrap items-center gap-2">
                    <div class="relative flex-1 min-w-[140px] max-w-sm">
                        <input
                            type="text"
                            v-model="search"
                            @keyup.enter="handleFilter"
                            placeholder="Search name, Size SL / Style, SKU or barcode..."
                            class="w-full pl-9 pr-9 py-2 rounded-xl text-xs border border-slate-200 focus:border-indigo-500 focus:ring-1 focus:ring-indigo-100 transition"
                        />
                        <svg class="w-4 h-4 text-slate-400 absolute left-3 top-2.5" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                            <path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M21 21l-6-6m2-5a7 7 0 11-14 0 7 7 0 0114 0z" />
                        </svg>
                        <button
                            type="button"
                            @click="isCameraModalOpen = true"
                            title="Scan barcode with camera"
                            class="absolute right-2.5 top-2 p-0.5 text-slate-400 hover:text-indigo-600 transition"
                        >
                            <svg class="w-4 h-4" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                                <path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M3 9a2 2 0 012-2h.93a2 2 0 001.664-.89l.812-1.22A2 2 0 0110.07 4h3.86a2 2 0 011.664.89l.812 1.22A2 2 0 0018.07 7H19a2 2 0 012 2v9a2 2 0 01-2 2H5a2 2 0 01-2-2V9z" />
                                <path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M15 13a3 3 0 11-6 0 3 3 0 016 0z" />
                            </svg>
                        </button>
                    </div>

                    <select
                        v-model="warehouseFilter"
                        @change="handleFilter"
                        class="pl-2.5 pr-8 py-2 rounded-xl border border-slate-200 text-xs text-slate-700 focus:border-indigo-500 transition min-w-[110px]"
                    >
                        <option value="">All Warehouses</option>
                        <option v-for="w in warehouses" :key="w.id" :value="String(w.id)">
                            {{ w.name }} ({{ w.code }})
                        </option>
                    </select>

                    <select
                        v-if="currentTab === 'stock'"
                        v-model="categoryFilter"
                        @change="handleFilter"
                        class="pl-2.5 pr-8 py-2 rounded-xl border border-slate-200 text-xs text-slate-700 focus:border-indigo-500 transition min-w-[110px]"
                    >
                        <option value="">All Categories</option>
                        <option v-for="cat in categories" :key="cat.id" :value="String(cat.id)">
                            {{ cat.name }}
                        </option>
                    </select>

                    <button
                        v-if="search || warehouseFilter || categoryFilter"
                        @click="clearFilters"
                        class="px-2.5 py-2 rounded-xl bg-slate-100 hover:bg-slate-200 text-slate-600 text-xs font-medium transition"
                    >
                        Reset
                    </button>
                </div>
            </div>

            <!-- 4. TAB 1: Stock Balances & Valuation Container -->
            <div v-if="currentTab === 'stock'" class="bg-white rounded-2xl border border-slate-200/80 shadow-xs overflow-hidden">
                <div class="overflow-x-auto custom-scrollbar">
                    <table class="w-full text-left text-xs min-w-[750px]">
                        <thead>
                            <tr class="bg-slate-50/80 border-b border-slate-200 text-slate-500 uppercase text-[10px] font-bold">
                                <th class="py-3 px-4 whitespace-nowrap">Item / Size SL / Style</th>
                                <th class="py-3 px-4 whitespace-nowrap">Warehouse Distribution</th>
                                <th class="py-3 px-4 text-center whitespace-nowrap">On Hand</th>
                                <th class="py-3 px-4 text-center whitespace-nowrap">Incoming</th>
                                <th class="py-3 px-4 text-center whitespace-nowrap">Reserved</th>
                                <th class="py-3 px-4 text-center whitespace-nowrap">Available</th>
                                <th class="py-3 px-4 text-right whitespace-nowrap">Cost Price</th>
                                <th class="py-3 px-4 text-right whitespace-nowrap">Holding Value</th>
                                <th class="py-3 px-4 text-center whitespace-nowrap">Health</th>
                            </tr>
                        </thead>
                        <tbody class="divide-y divide-slate-100">
                            <tr v-for="item in stockItems.data" :key="item.id" class="hover:bg-slate-50/70 transition-colors">
                                <td class="py-3.5 px-4 whitespace-nowrap">
                                    <div class="font-bold text-slate-900 text-sm leading-snug max-w-[220px] lg:max-w-[300px] truncate" :title="`${item.name || item.product?.name}${(item.size_style || item.product?.size_style) ? ` / ${item.size_style || item.product?.size_style}` : ''}`">
                                        {{ item.name || item.product?.name }}<span v-if="item.size_style || item.product?.size_style" class="text-slate-500 font-normal text-xs"> / {{ item.size_style || item.product?.size_style }}</span>
                                    </div>
                                    <div class="flex items-center gap-2 mt-0.5 text-[10px] text-slate-400 font-mono">
                                        <span>SKU: <span class="text-slate-600 font-semibold">{{ item.sku || item.product?.sku }}</span></span>
                                        <span v-if="item.barcode || item.product?.barcode">&bull; Barcode: {{ item.barcode || item.product?.barcode }}</span>
                                    </div>
                                    <div class="flex items-center gap-1.5 mt-1">
                                        <span v-if="item.category" class="px-2 py-0.5 rounded-full text-[10px] font-semibold bg-slate-100 text-slate-600">
                                            {{ item.category }}
                                        </span>
                                        <span v-if="item.brand" class="px-2 py-0.5 rounded-full text-[10px] font-semibold bg-indigo-50 text-indigo-700">
                                            {{ item.brand }}
                                        </span>
                                    </div>
                                </td>

                                <td class="py-3.5 px-4">
                                    <div v-if="item.warehouses && item.warehouses.length > 0" class="flex flex-wrap gap-1.5 max-w-xs">
                                        <span
                                            v-for="wh in item.warehouses"
                                            :key="wh.warehouse_id"
                                            class="inline-flex items-center gap-1 px-2 py-0.5 rounded-md text-[10px] font-medium bg-slate-50 border border-slate-200 whitespace-nowrap"
                                        >
                                            <span class="text-slate-500">{{ wh.warehouse_name }}:</span>
                                            <span class="font-bold text-slate-900">{{ wh.quantity }}</span>
                                        </span>
                                    </div>
                                    <span v-else class="text-slate-300 font-mono text-[11px]">— No stock assigned —</span>
                                </td>

                                <td class="py-3.5 px-4 text-center font-mono font-bold text-slate-900 text-sm whitespace-nowrap">
                                    {{ item.on_hand }}
                                </td>

                                <td class="py-3.5 px-4 text-center font-mono whitespace-nowrap">
                                    <span
                                        v-if="item.incoming > 0"
                                        class="inline-flex items-center gap-1 font-bold text-amber-700 bg-amber-50 px-2 py-0.5 rounded-md text-[11px] border border-amber-200/80"
                                        title="Ordered from vendor (pending warehouse receipt)"
                                    >
                                        <svg class="w-3 h-3 text-amber-500 shrink-0" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                                            <path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M19 14l-7 7m0 0l-7-7m7 7V3" />
                                        </svg>
                                        <span>+{{ item.incoming }}</span>
                                    </span>
                                    <span v-else class="text-slate-300 text-xs">0</span>
                                </td>

                                <td class="py-3.5 px-4 text-center font-mono text-slate-400 whitespace-nowrap">
                                    {{ item.reserved > 0 ? item.reserved : '0' }}
                                </td>

                                <td class="py-3.5 px-4 text-center font-mono font-bold text-indigo-600 text-sm whitespace-nowrap">
                                    {{ item.available }}
                                </td>

                                <td class="py-3.5 px-4 text-right font-mono font-medium text-slate-700 whitespace-nowrap">
                                    <CurrencyDisplay :amount="item.cost_price" />
                                </td>

                                <td class="py-3.5 px-4 text-right font-mono font-bold text-slate-900 whitespace-nowrap">
                                    <CurrencyDisplay :amount="item.valuation" />
                                </td>

                                <td class="py-3.5 px-4 text-center whitespace-nowrap">
                                    <span
                                        v-if="item.status === 'in_stock'"
                                        class="inline-flex items-center px-2 py-0.5 rounded-full text-[10px] font-bold uppercase tracking-wider bg-emerald-50 text-emerald-700 border border-emerald-100"
                                    >
                                        In Stock
                                    </span>
                                    <span
                                        v-else-if="item.status === 'low_stock'"
                                        class="inline-flex items-center px-2 py-0.5 rounded-full text-[10px] font-bold uppercase tracking-wider bg-amber-50 text-amber-700 border border-amber-100 animate-pulse"
                                    >
                                        Low Stock
                                    </span>
                                    <span
                                        v-else
                                        class="inline-flex items-center px-2 py-0.5 rounded-full text-[10px] font-bold uppercase tracking-wider bg-rose-50 text-rose-700 border border-rose-100"
                                    >
                                        Depleted
                                    </span>
                                </td>
                            </tr>
                        </tbody>
                    </table>
                </div>

                <div v-if="stockItems.data.length === 0" class="text-center py-16 text-slate-400 text-xs">
                    No inventory records match the selected filters.
                </div>

                <!-- Stock Pagination -->
                <div v-if="stockItems.links && stockItems.links.length > 3" class="px-4 py-3 bg-slate-50 border-t border-slate-100 flex items-center justify-between">
                    <span class="text-xs text-slate-500">
                        Showing {{ stockItems.from }} to {{ stockItems.to }} of {{ stockItems.total }} products
                    </span>
                    <div class="flex items-center gap-1">
                        <Link
                            v-for="(link, i) in stockItems.links"
                            :key="i"
                            :href="link.url || '#'"
                            v-html="link.label"
                            class="px-2.5 py-1 rounded-lg text-xs font-semibold transition-all"
                            :class="link.active ? 'bg-indigo-600 text-white' : (link.url ? 'text-slate-600 hover:bg-slate-200' : 'text-slate-300 cursor-not-allowed')"
                        />
                    </div>
                </div>
            </div>

            <!-- 5. TAB 2: Movement Audit Ledger Container -->
            <div v-else class="bg-white rounded-2xl border border-slate-200/80 shadow-xs overflow-hidden">
                <div class="overflow-x-auto custom-scrollbar">
                    <table class="w-full text-left text-xs min-w-[650px]">
                        <thead>
                            <tr class="bg-slate-50/80 border-b border-slate-200 text-slate-500 uppercase text-[10px] font-bold">
                                <th class="py-3 px-4 whitespace-nowrap">Timestamp</th>
                                <th class="py-3 px-4 whitespace-nowrap">Item / Size SL / Style</th>
                                <th class="py-3 px-4 whitespace-nowrap">Warehouse</th>
                                <th class="py-3 px-4 text-center whitespace-nowrap">Movement Type</th>
                                <th class="py-3 px-4 text-center whitespace-nowrap">Quantity</th>
                                <th class="py-3 px-4 whitespace-nowrap">Reason / Reference</th>
                            </tr>
                        </thead>
                        <tbody class="divide-y divide-slate-100">
                            <tr v-for="m in movements.data" :key="m.id" class="hover:bg-slate-50/70 transition-colors">
                                <td class="py-3 px-4 font-mono text-[11px] text-slate-500 whitespace-nowrap">
                                    {{ formatDate(m.created_at) }}
                                </td>

                                <td class="py-3 px-4 whitespace-nowrap">
                                    <div class="font-bold text-slate-900 max-w-[200px] lg:max-w-[280px] truncate" :title="`${m.product?.name || 'Deleted Product'}${m.product?.size_style ? ` / ${m.product.size_style}` : ''}`">
                                        {{ m.product?.name || 'Deleted Product' }}<span v-if="m.product?.size_style" class="text-slate-500 font-normal"> / {{ m.product.size_style }}</span>
                                    </div>
                                    <div class="text-[10px] text-slate-400 font-mono">{{ m.product?.sku }}</div>
                                </td>

                                <td class="py-3 px-4 font-medium text-slate-700 whitespace-nowrap">
                                    <span class="max-w-[150px] truncate block" :title="m.warehouse?.name || 'Unknown Hub'">{{ m.warehouse?.name || 'Unknown Hub' }}</span>
                                </td>

                                <td class="py-3 px-4 text-center whitespace-nowrap">
                                    <span
                                        class="inline-flex items-center px-2 py-0.5 rounded-full text-[10px] font-bold uppercase tracking-wider"
                                        :class="{
                                            'bg-emerald-50 text-emerald-700 border border-emerald-100': m.type === 'in',
                                            'bg-rose-50 text-rose-700 border border-rose-100': m.type === 'out',
                                            'bg-indigo-50 text-indigo-700 border border-indigo-100': m.type === 'transfer' || m.type === 'transfer_in' || m.type === 'transfer_out',
                                            'bg-amber-50 text-amber-700 border border-amber-100': m.type === 'adjustment',
                                        }"
                                    >
                                        {{ m.type }}
                                    </span>
                                </td>

                                <td class="py-3 px-4 text-center font-mono font-bold text-sm whitespace-nowrap" :class="Number(m.quantity) >= 0 ? 'text-emerald-600' : 'text-rose-600'">
                                    {{ Number(m.quantity) > 0 ? '+' : '' }}{{ Number(m.quantity) }}
                                </td>

                                <td class="py-3 px-4 text-slate-600 max-w-[220px] lg:max-w-[300px]" :title="m.reason || m.reference_type">
                                    <div class="flex items-center gap-1.5">
                                        <button
                                            v-if="m.transfer_invoice_no"
                                            type="button"
                                            @click="openInvoiceByNo(m.transfer_invoice_no)"
                                            class="font-mono font-bold text-[10px] px-1.5 py-0.5 rounded bg-indigo-50 text-indigo-700 border border-indigo-200 hover:bg-indigo-100 shrink-0 transition"
                                        >
                                            {{ m.transfer_invoice_no }}
                                        </button>
                                        <span class="truncate">
                                            {{ (m.reason || m.reference_type) ? ((m.reason || m.reference_type).length > 50 ? (m.reason || m.reference_type).slice(0, 50) + '...' : (m.reason || m.reference_type)) : '—' }}
                                        </span>
                                    </div>
                                </td>
                            </tr>
                        </tbody>
                    </table>
                </div>

                <div v-if="movements.data.length === 0" class="text-center py-16 text-slate-400 text-xs">
                    No stock movements recorded yet.
                </div>

                <!-- Ledger Pagination -->
                <div v-if="movements.links && movements.links.length > 3" class="px-4 py-3 bg-slate-50 border-t border-slate-100 flex items-center justify-between">
                    <span class="text-xs text-slate-500">
                        Showing {{ movements.from }} to {{ movements.to }} of {{ movements.total }} records
                    </span>
                    <div class="flex items-center gap-1">
                        <Link
                            v-for="(link, i) in movements.links"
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

        <!-- Adjust Stock Modal -->
        <Modal :show="isAdjustModalOpen" @close="isAdjustModalOpen = false" max-width="md">
            <div class="p-6">
                <div class="flex items-center justify-between pb-4 border-b border-slate-100 mb-5">
                    <div>
                        <h2 class="text-base font-extrabold text-slate-900">Reconcile / Adjust Physical Stock</h2>
                        <p class="text-xs text-slate-500 mt-0.5">Update physical on-hand counts with documented audit reason</p>
                    </div>
                    <button @click="isAdjustModalOpen = false" class="text-slate-400 hover:text-slate-600 p-1">
                        <svg class="w-5 h-5" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                            <path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M6 18L18 6M6 6l12 12" />
                        </svg>
                    </button>
                </div>

                <form @submit.prevent="submitAdjust" class="space-y-4">
                    <div>
                        <label class="block text-xs font-bold text-slate-700 mb-1">Select Item / Size SL / Style *</label>
                        <SearchableSelect
                            v-model="adjustForm.product_id"
                            :options="productOptions"
                            placeholder="Search item / size / style..."
                        />
                    </div>

                    <div>
                        <label class="block text-xs font-bold text-slate-700 mb-1">Fulfillment Hub / Warehouse *</label>
                        <select
                            v-model="adjustForm.warehouse_id"
                            required
                            class="w-full px-3.5 py-2 rounded-xl text-xs border border-slate-200 focus:border-indigo-500 focus:ring-2 focus:ring-indigo-100"
                        >
                            <option v-for="w in warehouses" :key="w.id" :value="w.id">
                                {{ w.name }} ({{ w.code }})
                            </option>
                        </select>
                        <span v-if="adjustForm.errors.warehouse_id" class="text-[11px] text-rose-500 font-medium mt-1 block">
                            {{ adjustForm.errors.warehouse_id }}
                        </span>
                    </div>

                    <div>
                        <label class="block text-xs font-bold text-slate-700 mb-1">New Physical Count *</label>
                        <input
                            type="number"
                            step="any"
                            min="0"
                            v-model.number="adjustForm.new_quantity"
                            required
                            class="w-full px-3.5 py-2 rounded-xl text-xs font-mono font-bold border border-slate-200 focus:border-indigo-500 focus:ring-2 focus:ring-indigo-100"
                        />
                        <span v-if="adjustForm.errors.new_quantity" class="text-[11px] text-rose-500 font-medium mt-1 block">
                            {{ adjustForm.errors.new_quantity }}
                        </span>
                    </div>

                    <div>
                        <label class="block text-xs font-bold text-slate-700 mb-1">Reason for Adjustment *</label>
                        <textarea
                            v-model="adjustForm.reason"
                            required
                            rows="2"
                            class="w-full px-3.5 py-2 rounded-xl text-xs border border-slate-200 focus:border-indigo-500 focus:ring-2 focus:ring-indigo-100 resize-none"
                        ></textarea>
                        <span v-if="adjustForm.errors.reason" class="text-[11px] text-rose-500 font-medium mt-1 block">
                            {{ adjustForm.errors.reason }}
                        </span>
                    </div>

                    <div class="flex items-center justify-end gap-2.5 pt-4 border-t border-slate-100">
                        <button
                            type="button"
                            @click="isAdjustModalOpen = false"
                            class="px-4 py-2 rounded-xl text-xs font-semibold text-slate-600 hover:bg-slate-100 transition"
                        >
                            Cancel
                        </button>
                        <button
                            type="submit"
                            :disabled="adjustForm.processing"
                            class="px-4 py-2 rounded-xl bg-indigo-600 hover:bg-indigo-700 text-white text-xs font-bold shadow-sm shadow-indigo-600/30 transition disabled:opacity-50"
                        >
                            Save Adjustment
                        </button>
                    </div>
                </form>
            </div>
        </Modal>

        <!-- Smart Inter-Warehouse Stock Transfer Modal (Warehouse <-> Branch) -->
        <Modal :show="isTransferModalOpen" @close="isTransferModalOpen = false" max-width="5xl">
            <div class="p-5 sm:p-6">
                <!-- Header + Direction Switcher -->
                <div class="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pb-4 border-b border-slate-100 mb-4">
                    <div class="flex items-center gap-3">
                        <div
                            class="w-10 h-10 rounded-xl text-white flex items-center justify-center shadow-md shrink-0"
                            :class="isBranchToWarehouse ? 'bg-gradient-to-tr from-emerald-600 to-teal-500 shadow-emerald-500/20' : 'bg-gradient-to-tr from-indigo-600 to-violet-600 shadow-indigo-500/20'"
                        >
                            <svg class="w-5 h-5" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                                <path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M8 7h12m0 0l-4-4m4 4l-4 4m0 6H4m0 0l4 4m-4-4l4-4" />
                            </svg>
                        </div>
                        <div>
                            <h2 class="text-base font-extrabold text-slate-900">
                                {{ isBranchToWarehouse ? 'Branch → Main Warehouse Return Transfer' : 'Warehouse → Branch Stock Transfer' }}
                            </h2>
                            <p class="text-xs text-slate-500 mt-0.5">
                                <template v-if="isBranchToWarehouse">
                                    Scan <strong>Barcode only</strong>, enter Quantity, and transfer back to add directly to Main Warehouse stock
                                </template>
                                <template v-else>
                                    Search a Purchase Voucher or scan Barcode, then split custom quantities across branches
                                </template>
                            </p>
                        </div>
                    </div>

                    <div class="flex items-center gap-2 self-end sm:self-center">
                        <!-- Segmented Direction Switch -->
                        <div class="inline-flex p-1 rounded-xl bg-slate-100 border border-slate-200">
                            <button
                                type="button"
                                @click="setTransferDirection('warehouse_to_branch')"
                                class="px-3 py-1.5 rounded-lg text-[11px] font-bold transition flex items-center gap-1"
                                :class="!isBranchToWarehouse ? 'bg-indigo-600 text-white shadow-sm' : 'text-slate-600 hover:text-slate-900'"
                            >
                                <span>Warehouse &rarr; Branch</span>
                            </button>
                            <button
                                type="button"
                                @click="setTransferDirection('branch_to_warehouse')"
                                class="px-3 py-1.5 rounded-lg text-[11px] font-bold transition flex items-center gap-1"
                                :class="isBranchToWarehouse ? 'bg-emerald-600 text-white shadow-sm' : 'text-slate-600 hover:text-slate-900'"
                            >
                                <span>Branch &rarr; Warehouse</span>
                            </button>
                        </div>
                        <button type="button" @click="isTransferModalOpen = false" class="text-slate-400 hover:text-slate-600 p-1">
                            <svg class="w-5 h-5" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                                <path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M6 18L18 6M6 6l12 12" />
                            </svg>
                        </button>
                    </div>
                </div>

                <form @submit.prevent="submitTransfer" class="space-y-4">
                    <!-- MODE A: WAREHOUSE -> BRANCH -->
                    <div
                        v-if="!isBranchToWarehouse"
                        class="grid grid-cols-1 lg:grid-cols-12 gap-3 bg-slate-50/90 p-3.5 rounded-2xl border border-slate-200/80"
                    >
                        <!-- Source Main Warehouse -->
                        <div class="lg:col-span-3">
                            <label class="block text-[11px] font-bold uppercase tracking-wider text-slate-500 mb-1">From Main Warehouse *</label>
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

                        <!-- Purchase Voucher Search (PV Only — Manual Type + Enter) -->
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
                                        @click="clearSelectedVoucher"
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
                                class="absolute left-0 right-0 mt-1.5 bg-white border border-slate-200 rounded-xl shadow-xl z-30 max-h-60 overflow-y-auto divide-y divide-slate-100"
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
                                    class="px-3 py-2 rounded-xl bg-slate-900 hover:bg-slate-800 text-white text-xs font-bold shrink-0 transition"
                                >
                                    Add
                                </button>
                            </div>

                            <!-- Barcode / Product Search Dropdown -->
                            <div
                                v-if="showTransferProductDropdown && filteredTransferProducts.length > 0"
                                class="absolute left-0 right-0 mt-1.5 bg-white border border-slate-200 rounded-xl shadow-xl z-30 max-h-60 overflow-y-auto divide-y divide-slate-100"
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

                    <!-- MODE B: BRANCH -> MAIN WAREHOUSE (STRICTLY BARCODE + QUANTITY ONLY) -->
                    <div
                        v-else
                        class="grid grid-cols-1 lg:grid-cols-12 gap-3 bg-emerald-50/60 p-3.5 rounded-2xl border border-emerald-200/80"
                    >
                        <!-- Source Branch / Shop -->
                        <div class="lg:col-span-3">
                            <label class="block text-[11px] font-bold uppercase tracking-wider text-emerald-800 mb-1">From Branch / Shop *</label>
                            <select
                                v-model="transferFromWarehouseId"
                                required
                                class="w-full px-3 py-2 rounded-xl text-xs font-semibold bg-white border border-emerald-200 focus:border-emerald-500 focus:ring-2 focus:ring-emerald-100"
                            >
                                <option v-for="w in sourceLocationOptions" :key="w.id" :value="w.id">
                                    {{ w.name }} ({{ w.code }})
                                </option>
                            </select>
                        </div>

                        <!-- Destination Main Warehouse -->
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

                        <!-- Barcode-ONLY Scanner Input -->
                        <div class="lg:col-span-6 relative">
                            <label class="block text-[11px] font-bold uppercase tracking-wider text-emerald-800 mb-1">
                                Scan / Enter Barcode Only *
                                <span class="ml-1 font-normal normal-case text-emerald-600">(Auto-adds to Main Warehouse)</span>
                            </label>
                            <div class="flex items-center gap-1.5">
                                <div class="relative flex-1">
                                    <input
                                        type="text"
                                        v-model="transferBarcodeQuery"
                                        @focus="showTransferProductDropdown = true"
                                        @input="showTransferProductDropdown = true"
                                        @keydown.enter.prevent="handleTransferBarcodeScan()"
                                        placeholder="Scan or enter exact Product Barcode + Enter..."
                                        class="w-full pl-8 pr-8 py-2 rounded-xl text-xs font-mono bg-white border border-emerald-300 focus:border-emerald-500 focus:ring-2 focus:ring-emerald-100"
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
                                    class="px-3.5 py-2 rounded-xl bg-emerald-700 hover:bg-emerald-800 text-white text-xs font-bold shrink-0 transition"
                                >
                                    Scan / Add
                                </button>
                            </div>

                            <!-- Barcode-only Match Dropdown -->
                            <div
                                v-if="showTransferProductDropdown && filteredTransferProducts.length > 0"
                                class="absolute left-0 right-0 mt-1.5 bg-white border border-emerald-200 rounded-xl shadow-xl z-30 max-h-60 overflow-y-auto divide-y divide-slate-100"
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
                                        <div class="text-xs font-bold text-slate-900 truncate">
                                            {{ p.name }}<span v-if="p.size_style" class="text-slate-500 font-normal"> / {{ p.size_style }}</span>
                                        </div>
                                        <div class="text-[10px] font-mono text-emerald-700 truncate">
                                            Barcode: <strong>{{ p.barcode || p.alternate_barcode }}</strong>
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
                            <span v-if="isBranchToWarehouse" class="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-emerald-50 text-emerald-700 border border-emerald-200 text-xs font-bold">
                                Barcode Only &rarr; {{ targetMainWarehouseObj?.name || 'Main Warehouse' }}
                            </span>
                            <span class="text-xs text-slate-500 font-medium">
                                {{ transferItems.length }} item(s) in queue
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
                        <div v-else-if="!isBranchToWarehouse && destinationWarehouses.length === 0" class="text-xs font-semibold text-amber-700 bg-amber-50 border border-amber-200 px-3 py-1.5 rounded-lg">
                            Only 1 warehouse exists. Add a Branch in <Link :href="route('warehouses.index')" class="underline font-bold">Branches &amp; Outlets</Link> first.
                        </div>
                    </div>

                    <!-- Transfer Items Queue -->
                    <div class="max-h-[340px] overflow-y-auto space-y-3 pr-1">
                        <div
                            v-for="(item, idx) in transferItems"
                            :key="item.product_id"
                            class="rounded-2xl border p-3.5 transition"
                            :class="getItemAllocated(item) > getItemAvailable(item) + 1e-9 || (!isBranchToWarehouse && hasDuplicateShops(item)) ? 'border-rose-300 bg-rose-50/40' : 'border-slate-200 bg-white'"
                        >
                            <!-- Item Header -->
                            <div class="flex flex-wrap items-start justify-between gap-2 pb-2.5 border-b border-slate-100">
                                <div class="min-w-0">
                                    <div class="text-sm font-extrabold text-slate-900 truncate">
                                        {{ item.name }}<span v-if="item.size_style" class="text-slate-500 font-semibold text-xs"> / {{ item.size_style }}</span>
                                    </div>
                                    <div class="flex flex-wrap items-center gap-2 mt-0.5 text-[11px] font-mono text-slate-400">
                                        <span v-if="item.barcode">Barcode: <strong class="text-slate-700">{{ item.barcode }}</strong></span>
                                        <span v-if="item.sku">&bull; SKU: <strong class="text-slate-600">{{ item.sku }}</strong></span>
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
                                        class="px-2 py-0.5 rounded-md text-[11px] font-bold font-mono border"
                                        :class="getItemAllocated(item) > getItemAvailable(item) + 1e-9 ? 'bg-rose-100 text-rose-700 border-rose-300' : 'bg-emerald-50 text-emerald-700 border-emerald-200'"
                                    >
                                        {{ isBranchToWarehouse ? 'Returning' : 'Transferring' }}: {{ getItemAllocated(item) }} | Left: {{ getItemRemaining(item) }}
                                    </span>
                                    <button
                                        type="button"
                                        @click="removeTransferItem(idx)"
                                        class="p-1 text-slate-400 hover:text-rose-600 rounded-lg hover:bg-rose-50 transition"
                                        title="Remove product from transfer"
                                    >
                                        <svg class="w-4 h-4" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                                            <path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M19 7l-.867 12.142A2 2 0 0116.138 21H7.862a2 2 0 01-1.995-1.858L5 7m5 4v6m4-6v6m1-10V4a1 1 0 00-1-1h-4a1 1 0 00-1 1v3M4 7h16" />
                                        </svg>
                                    </button>
                                </div>
                            </div>

                            <!-- BRANCH -> MAIN WAREHOUSE: Simple Direct Quantity Row -->
                            <div v-if="isBranchToWarehouse" class="mt-2.5">
                                <div class="flex flex-wrap sm:flex-nowrap items-center justify-between gap-3 bg-emerald-50/60 px-3 py-2 rounded-xl border border-emerald-200/70">
                                    <div class="text-xs font-semibold text-emerald-900">
                                        <span>Add to <strong>{{ targetMainWarehouseObj?.name || 'Main Warehouse' }}</strong></span>
                                        <span class="ml-2 text-[11px] font-mono text-emerald-700">
                                            (Main WH: {{ getProductWarehouseStock(item.product_id, branchReturnToWarehouseId) }} &rarr;
                                            {{ Number((getProductWarehouseStock(item.product_id, branchReturnToWarehouseId) + getItemAllocated(item)).toFixed(4)) }})
                                        </span>
                                    </div>

                                    <div class="flex items-center gap-1.5 shrink-0">
                                        <span class="text-[11px] font-bold uppercase text-slate-500 mr-1">Qty</span>
                                        <button
                                            type="button"
                                            @click="item.allocations[0].quantity = Math.max(0, Number((Number(item.allocations[0].quantity || 0) - 1).toFixed(4)))"
                                            class="w-7 h-7 rounded-lg bg-white border border-emerald-200 hover:bg-emerald-100 text-slate-700 font-bold text-xs flex items-center justify-center"
                                        >
                                            &minus;
                                        </button>
                                        <input
                                            type="number"
                                            step="any"
                                            min="0"
                                            :max="getItemAvailable(item)"
                                            v-model.number="item.allocations[0].quantity"
                                            class="w-20 px-2 py-1.5 text-center rounded-lg text-xs font-mono font-extrabold bg-white border border-emerald-300 focus:border-emerald-500"
                                            placeholder="Qty"
                                        />
                                        <button
                                            type="button"
                                            @click="item.allocations[0].quantity = Number((Number(item.allocations[0].quantity || 0) + 1).toFixed(4))"
                                            class="w-7 h-7 rounded-lg bg-white border border-emerald-200 hover:bg-emerald-100 text-slate-700 font-bold text-xs flex items-center justify-center"
                                        >
                                            +
                                        </button>
                                        <button
                                            v-if="getItemRemaining(item) > 0"
                                            type="button"
                                            @click="item.allocations[0].quantity = getItemAvailable(item)"
                                            class="px-2 py-1 rounded-lg bg-emerald-100 hover:bg-emerald-200 text-emerald-800 text-[10px] font-bold transition"
                                        >
                                            All ({{ getItemAvailable(item) }})
                                        </button>
                                    </div>
                                </div>
                                <div v-if="getItemAllocated(item) > getItemAvailable(item) + 1e-9" class="text-[11px] font-bold text-rose-600 mt-1 text-right">
                                    Exceeds branch stock by {{ Number((getItemAllocated(item) - getItemAvailable(item)).toFixed(4)) }}!
                                </div>
                            </div>

                            <!-- WAREHOUSE -> BRANCH: Multi-Shop Split Allocations -->
                            <div v-else class="mt-2.5 space-y-2">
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
                                        class="flex-1 min-w-[160px] px-2.5 py-1.5 rounded-lg text-xs font-semibold focus:border-indigo-500"
                                        :class="
                                            !alloc.to_warehouse_id && Number(alloc.quantity || 0) > 0
                                                ? 'bg-amber-50 border-2 border-amber-400 text-amber-950'
                                                : 'bg-white border border-slate-200 text-slate-800'
                                        "
                                    >
                                        <option value="">-- Select Target Branch (Required) --</option>
                                        <option v-for="w in destinationWarehouses" :key="w.id" :value="w.id">
                                            {{ w.name }} ({{ w.code }}) — Current: {{ getProductWarehouseStock(item.product_id, w.id) }}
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
                                            title="Fill remaining available quantity into this shop"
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

                                <!-- Add Another Shop Split Button -->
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
                        <div
                            v-if="transferItems.length === 0"
                            class="text-center py-10 px-4 rounded-2xl border-2 border-dashed"
                            :class="isBranchToWarehouse ? 'border-emerald-200 bg-emerald-50/40' : 'border-slate-200 bg-slate-50/50'"
                        >
                            <p class="text-sm font-bold text-slate-700">
                                {{ isBranchToWarehouse ? 'Scan a product Barcode to return to Main Warehouse' : 'No items added to transfer yet' }}
                            </p>
                            <p class="text-xs text-slate-500 mt-1">
                                <template v-if="isBranchToWarehouse">
                                    Select the source <strong>Branch</strong> above, scan or type the <strong>Barcode</strong>, enter <strong>Quantity</strong>, and click <strong>Transfer to Main Warehouse</strong> to add stock directly to Main Warehouse.
                                </template>
                                <template v-else>
                                    Pick a <strong>Purchase Voucher</strong> above to load remaining items, or <strong>scan/search a Barcode</strong> to add products and split quantities across branches.
                                </template>
                            </p>
                        </div>
                    </div>

                    <!-- Live Destination Breakdown & Transfer Notes -->
                    <div class="grid grid-cols-1 md:grid-cols-12 gap-3 pt-2 border-t border-slate-100">
                        <div class="md:col-span-6">
                            <label class="block text-[11px] font-bold uppercase tracking-wider text-slate-500 mb-1">Transfer Notes / Reference</label>
                            <input
                                type="text"
                                v-model="transferReason"
                                :placeholder="isBranchToWarehouse ? 'e.g. Unsold / damaged return to Main Warehouse...' : 'e.g. Shop dispatch from PV-2026-0005...'"
                                class="w-full px-3 py-2 rounded-xl text-xs border border-slate-200 focus:border-indigo-500"
                            />
                        </div>

                        <div class="md:col-span-6 flex flex-col justify-end">
                            <div
                                v-if="transferDestinationSummary.shops.length > 0"
                                class="rounded-xl px-3 py-2 border"
                                :class="isBranchToWarehouse ? 'bg-emerald-50/70 border-emerald-200' : 'bg-indigo-50/70 border-indigo-200/70'"
                            >
                                <div
                                    class="text-[10px] font-extrabold uppercase tracking-wider mb-1"
                                    :class="isBranchToWarehouse ? 'text-emerald-700' : 'text-indigo-500'"
                                >
                                    {{ isBranchToWarehouse ? 'Stock Adding to Main Warehouse' : 'Transfer Distribution Summary' }}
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

                    <!-- Validation Error Banner -->
                    <div v-if="transferValidationError && transferItems.length > 0" class="px-3.5 py-2 rounded-xl bg-rose-50 border border-rose-200 text-xs font-bold text-rose-700">
                        {{ transferValidationError }}
                    </div>

                    <!-- Footer Actions -->
                    <div class="flex items-center justify-between gap-2.5 pt-3 border-t border-slate-100">
                        <span class="text-[11px] text-slate-500">
                            {{
                                isBranchToWarehouse
                                    ? 'Submits a Return Invoice to Pending Approval — Main Warehouse stock updates after approval.'
                                    : transferDestinationSummary.shops.length > 0
                                    ? `Submits ${transferDestinationSummary.shops.length} Transfer Invoice${transferDestinationSummary.shops.length > 1 ? 's' : ''} to Pending Approval — branch stock updates after approval.`
                                    : 'Submitted transfers wait in Stock Transfer Pending Approval before stock is moved.'
                            }}
                        </span>
                        <div class="flex items-center gap-2.5">
                            <button
                                type="button"
                                @click="isTransferModalOpen = false"
                                class="px-4 py-2 rounded-xl text-xs font-semibold text-slate-600 hover:bg-slate-100 transition"
                            >
                                Cancel
                            </button>
                            <button
                                type="submit"
                                :disabled="isSubmittingTransfer || transferItems.length === 0 || Boolean(transferValidationError)"
                                class="px-4 py-2 rounded-xl text-white text-xs font-bold shadow-sm transition disabled:opacity-50"
                                :class="isBranchToWarehouse ? 'bg-emerald-600 hover:bg-emerald-700 shadow-emerald-600/30' : 'bg-indigo-600 hover:bg-indigo-700 shadow-indigo-600/30'"
                            >
                                <span v-if="isSubmittingTransfer">Submitting for Approval...</span>
                                <span v-else-if="isBranchToWarehouse && transferDestinationSummary.totalUnits > 0">
                                    Submit Return for Approval (+{{ transferDestinationSummary.totalUnits }} pcs)
                                </span>
                                <span v-else-if="isBranchToWarehouse">Submit Return for Approval</span>
                                <span v-else-if="transferDestinationSummary.totalUnits > 0">
                                    Submit for Approval ({{ transferDestinationSummary.totalUnits }} pcs &rarr; {{ transferDestinationSummary.shops.length }} branch{{ transferDestinationSummary.shops.length > 1 ? 'es' : '' }})
                                </span>
                                <span v-else>Submit for Approval</span>
                            </button>
                        </div>
                    </div>
                </form>
            </div>
        </Modal>

        <!-- Stock Dispatch Invoice Preview & Print Modal -->
        <Modal :show="isInvoiceModalOpen" @close="isInvoiceModalOpen = false" max-width="4xl">
            <div v-if="previewInvoice" class="p-5 sm:p-6">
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

                <div class="space-y-4">
                    <div class="flex flex-wrap items-start justify-between gap-4">
                        <div>
                            <h3 class="text-lg font-black text-slate-900">{{ company?.name || 'My Shop' }}</h3>
                            <p v-if="company?.address" class="text-xs text-slate-500 mt-0.5">{{ company.address }}</p>
                        </div>
                        <div class="text-left sm:text-right text-xs text-slate-600 space-y-0.5">
                            <div>Date: <strong class="text-slate-900">{{ formatDate(previewInvoice.created_at) }}</strong></div>
                            <div v-if="previewInvoice.voucher_no" class="text-indigo-700 font-bold">
                                Source Purchase Voucher: {{ previewInvoice.voucher_no }}
                            </div>
                        </div>
                    </div>

                    <div class="grid grid-cols-1 sm:grid-cols-2 gap-3">
                        <div class="rounded-xl border border-slate-200 bg-slate-50/80 p-3">
                            <div class="text-[10px] font-extrabold uppercase tracking-wider text-slate-400">Dispatched From</div>
                            <div class="text-sm font-extrabold text-slate-900 mt-0.5">{{ previewInvoice.from_warehouse?.name || 'Source' }}</div>
                        </div>
                        <div
                            class="rounded-xl border p-3"
                            :class="previewInvoice.direction === 'branch_to_warehouse' ? 'border-emerald-200 bg-emerald-50/50' : 'border-indigo-200 bg-indigo-50/50'"
                        >
                            <div
                                class="text-[10px] font-extrabold uppercase tracking-wider"
                                :class="previewInvoice.direction === 'branch_to_warehouse' ? 'text-emerald-700' : 'text-indigo-600'"
                            >
                                Delivered To
                            </div>
                            <div class="text-sm font-extrabold text-slate-900 mt-0.5">{{ previewInvoice.to_warehouse?.name || 'Destination' }}</div>
                        </div>
                    </div>

                    <div class="overflow-x-auto rounded-xl border border-slate-200">
                        <table class="w-full text-left text-xs min-w-[600px]">
                            <thead>
                                <tr class="bg-slate-50 border-b border-slate-200 text-slate-500 uppercase text-[10px] font-bold">
                                    <th class="py-2 px-3 text-center w-10">#</th>
                                    <th class="py-2 px-3">Item / Size SL / Style</th>
                                    <th class="py-2 px-3 text-center">Qty</th>
                                    <th class="py-2 px-3 text-right">Cost Rate</th>
                                    <th class="py-2 px-3 text-right">Sale Rate</th>
                                    <th class="py-2 px-3 text-right">Cost Total</th>
                                    <th class="py-2 px-3 text-right">Retail Value</th>
                                </tr>
                            </thead>
                            <tbody class="divide-y divide-slate-100">
                                <tr v-for="(it, idx) in previewInvoice.items" :key="`${it.product_id}-${idx}`">
                                    <td class="py-2 px-3 text-center text-slate-400 font-mono">{{ idx + 1 }}</td>
                                    <td class="py-2 px-3">
                                        <div class="font-bold text-slate-900">
                                            {{ it.name }}<span v-if="it.size_style" class="text-slate-500 font-normal"> / {{ it.size_style }}</span>
                                        </div>
                                        <div class="text-[10px] font-mono text-slate-400">
                                            <span v-if="it.barcode">Barcode: {{ it.barcode }}</span>
                                            <span v-if="it.barcode && it.sku"> &bull; </span>
                                            <span v-if="it.sku">SKU: {{ it.sku }}</span>
                                        </div>
                                    </td>
                                    <td class="py-2 px-3 text-center font-mono font-extrabold text-slate-900">{{ it.quantity }}</td>
                                    <td class="py-2 px-3 text-right font-mono text-slate-600">{{ formatMoney(it.unit_cost) }}</td>
                                    <td class="py-2 px-3 text-right font-mono text-slate-600">{{ formatMoney(it.unit_price) }}</td>
                                    <td class="py-2 px-3 text-right font-mono font-bold text-slate-900">{{ formatMoney(it.total_cost) }}</td>
                                    <td class="py-2 px-3 text-right font-mono font-bold text-indigo-700">{{ formatMoney(it.total_retail) }}</td>
                                </tr>
                            </tbody>
                            <tfoot>
                                <tr class="bg-slate-50 border-t-2 border-slate-200 font-extrabold text-slate-900">
                                    <td colspan="2" class="py-2 px-3 text-right">
                                        TOTAL ({{ previewInvoice.total_items || (previewInvoice.items || []).length }} Item(s))
                                    </td>
                                    <td class="py-2 px-3 text-center font-mono">{{ previewInvoice.total_quantity }}</td>
                                    <td colspan="2"></td>
                                    <td class="py-2 px-3 text-right font-mono">{{ formatMoney(previewInvoice.total_cost_value) }}</td>
                                    <td class="py-2 px-3 text-right font-mono text-indigo-700">{{ formatMoney(previewInvoice.total_retail_value) }}</td>
                                </tr>
                            </tfoot>
                        </table>
                    </div>
                </div>
            </div>
        </Modal>

        <!-- Warehouse Stock Audit / Cycle Count Modal -->
        <Modal :show="isAuditModalOpen" @close="isAuditModalOpen = false" max-width="4xl">
            <div class="p-6">
                <!-- Modal Header -->
                <div class="flex items-start justify-between pb-4 border-b border-slate-100 mb-5">
                    <div class="flex items-center gap-3">
                        <div class="w-10 h-10 rounded-xl bg-gradient-to-tr from-emerald-600 to-teal-500 text-white flex items-center justify-center shadow-md shadow-emerald-500/20">
                            <svg class="w-5 h-5" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                                <path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M12 4v1m6 11h2m-6 0h-2v4m0-11v3m0 0h.01M12 12h4.01M16 20h4M4 12h4m12 0h.01M5 8h2a1 1 0 001-1V5a1 1 0 00-1-1H5a1 1 0 00-1 1v2a1 1 0 001 1zm12 0h2a1 1 0 001-1V5a1 1 0 00-1-1h-2a1 1 0 00-1 1v2a1 1 0 001 1zM5 20h2a1 1 0 001-1v-2a1 1 0 00-1-1H5a1 1 0 00-1 1v2a1 1 0 001 1z" />
                            </svg>
                        </div>
                        <div>
                            <div class="flex items-center gap-2">
                                <h2 class="text-base font-extrabold text-slate-900">Stock Audit & Cycle Count Scanner</h2>
                                <span class="px-2 py-0.5 text-[10px] font-bold bg-emerald-100 text-emerald-800 rounded-full animate-pulse">Live Hardware / Camera Ready</span>
                            </div>
                            <p class="text-xs text-slate-500 mt-0.5">Scan product barcodes continuously to audit physical on-hand stock and reconcile discrepancies.</p>
                        </div>
                    </div>
                    <button @click="isAuditModalOpen = false" class="text-slate-400 hover:text-slate-600 p-1">
                        <svg class="w-5 h-5" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                            <path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M6 18L18 6M6 6l12 12" />
                        </svg>
                    </button>
                </div>

                <!-- Scanner Controls & Warehouse Switcher -->
                <div class="space-y-3 mb-5">
                    <div class="grid grid-cols-1 md:grid-cols-3 gap-3">
                        <div>
                            <label class="block text-xs font-bold text-slate-700 mb-1">Target Audit Warehouse *</label>
                            <select
                                v-model="auditWarehouseId"
                                class="w-full px-3 py-2 rounded-xl text-xs border border-slate-200 focus:border-emerald-500 font-medium"
                            >
                                <option v-for="w in warehouses" :key="w.id" :value="w.id">
                                    {{ w.name }} ({{ w.code }})
                                </option>
                            </select>
                        </div>

                        <div class="md:col-span-2">
                            <label class="block text-xs font-bold text-slate-700 mb-1">Barcode / SKU Scanner (Auto-records on Enter or Laser scan)</label>
                            <div class="flex gap-2">
                                <div class="relative flex-1">
                                    <input
                                        v-model="auditBarcode"
                                        @keyup.enter="handleBarcode(auditBarcode)"
                                        type="text"
                                        placeholder="Scan barcode label or type SKU..."
                                        class="w-full pl-9 pr-4 py-2 rounded-xl text-xs font-mono border border-slate-200 focus:border-emerald-500 focus:ring-2 focus:ring-emerald-100 transition"
                                    />
                                    <svg class="w-4 h-4 text-emerald-600 absolute left-3 top-2.5" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                                        <path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M12 4v1m6 11h2m-6 0h-2v4m0-11v3m0 0h.01M12 12h4.01M16 20h4M4 12h4m12 0h.01M5 8h2a1 1 0 001-1V5a1 1 0 00-1-1H5a1 1 0 00-1 1v2a1 1 0 001 1zm12 0h2a1 1 0 001-1V5a1 1 0 00-1-1h-2a1 1 0 00-1 1v2a1 1 0 001 1zM5 20h2a1 1 0 001-1v-2a1 1 0 00-1-1H5a1 1 0 00-1 1v2a1 1 0 001 1z" />
                                    </svg>
                                </div>
                                <button
                                    type="button"
                                    @click="isCameraModalOpen = true"
                                    class="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl bg-slate-100 hover:bg-slate-200 text-slate-700 text-xs font-semibold transition"
                                >
                                    <svg class="w-4 h-4 text-slate-600" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                                        <path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M3 9a2 2 0 012-2h.93a2 2 0 001.664-.89l.812-1.22A2 2 0 0110.07 4h3.86a2 2 0 011.664.89l.812 1.22A2 2 0 0018.07 7H19a2 2 0 012 2v9a2 2 0 01-2 2H5a2 2 0 01-2-2V9z" />
                                        <path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M15 13a3 3 0 11-6 0 3 3 0 016 0z" />
                                    </svg>
                                    <span>Camera</span>
                                </button>
                                <button
                                    v-if="auditList.length > 0"
                                    type="button"
                                    @click="clearAuditSheet"
                                    class="px-3 py-2 rounded-xl bg-slate-100 hover:bg-rose-50 text-slate-600 hover:text-rose-600 text-xs font-semibold transition"
                                >
                                    Clear
                                </button>
                            </div>
                        </div>
                    </div>

                    <!-- Scan Feedback Banner -->
                    <div
                        v-if="auditFeedback"
                        class="p-2.5 rounded-xl text-xs font-medium flex items-center justify-between"
                        :class="auditFeedback.type === 'success' ? 'bg-emerald-50 text-emerald-800 border border-emerald-200' : 'bg-rose-50 text-rose-800 border border-rose-200'"
                    >
                        <span>{{ auditFeedback.text }}</span>
                        <button @click="auditFeedback = null" class="text-xs font-bold hover:underline">Dismiss</button>
                    </div>
                </div>

                <!-- Live Audit Summary Tally -->
                <div class="grid grid-cols-3 gap-3 mb-4">
                    <div class="bg-slate-50 border border-slate-200 rounded-xl p-3 text-center">
                        <span class="text-[10px] font-bold uppercase tracking-wider text-slate-400">Items Audited</span>
                        <div class="text-lg font-black text-slate-900 mt-0.5">{{ auditList.length }}</div>
                    </div>
                    <div class="bg-slate-50 border border-slate-200 rounded-xl p-3 text-center">
                        <span class="text-[10px] font-bold uppercase tracking-wider text-slate-400">Total Units Counted</span>
                        <div class="text-lg font-black text-indigo-600 mt-0.5">
                            {{ auditList.reduce((acc, i) => acc + (Number(i.counted_qty) || 0), 0) }}
                        </div>
                    </div>
                    <div class="bg-slate-50 border border-slate-200 rounded-xl p-3 text-center">
                        <span class="text-[10px] font-bold uppercase tracking-wider text-slate-400">Variances to Reconcile</span>
                        <div class="text-lg font-black mt-0.5" :class="auditList.some(i => i.variance !== 0 && !i.reconciled) ? 'text-rose-600' : 'text-emerald-600'">
                            {{ auditList.filter(i => i.variance !== 0 && !i.reconciled).length }}
                        </div>
                    </div>
                </div>

                <!-- Audit Items Table -->
                <div class="border border-slate-200 rounded-xl overflow-hidden max-h-80 overflow-y-auto mb-4">
                    <table class="w-full text-left text-xs">
                        <thead class="bg-slate-50/90 text-slate-500 uppercase text-[10px] font-bold sticky top-0 border-b border-slate-200">
                            <tr>
                                <th class="py-2.5 px-3">Item / Size SL / Style</th>
                                <th class="py-2.5 px-3 text-center">System Stock</th>
                                <th class="py-2.5 px-3 text-center">Audited Count</th>
                                <th class="py-2.5 px-3 text-center">Variance</th>
                                <th class="py-2.5 px-3 text-right">Action</th>
                            </tr>
                        </thead>
                        <tbody class="divide-y divide-slate-100">
                            <tr v-for="(item, idx) in auditList" :key="item.product_id" class="hover:bg-slate-50/60 transition">
                                <td class="py-2.5 px-3">
                                    <div class="font-bold text-slate-900">
                                        {{ item.name }}<span v-if="item.size_style" class="text-slate-500 font-normal"> / {{ item.size_style }}</span>
                                    </div>
                                    <div class="text-[10px] text-slate-400 font-mono flex items-center gap-2">
                                        <span>SKU: {{ item.sku }}</span>
                                        <span v-if="item.barcode" class="text-indigo-600 font-semibold">• Barcode: {{ item.barcode }}</span>
                                    </div>
                                </td>
                                <td class="py-2.5 px-3 text-center font-bold text-slate-600">
                                    {{ item.system_stock }}
                                </td>
                                <td class="py-2.5 px-3 text-center">
                                    <div class="inline-flex items-center border border-slate-200 rounded-lg overflow-hidden bg-white">
                                        <button
                                            type="button"
                                            @click="updateAuditCount(item, -1)"
                                            class="w-7 h-7 flex items-center justify-center text-slate-500 hover:bg-slate-100 text-sm font-bold"
                                        >-</button>
                                        <input
                                            type="number"
                                            v-model.number="item.counted_qty"
                                            @input="onCountInput(item)"
                                            min="0"
                                            class="w-14 text-center font-mono font-bold text-xs border-0 focus:ring-0 p-0"
                                        />
                                        <button
                                            type="button"
                                            @click="updateAuditCount(item, 1)"
                                            class="w-7 h-7 flex items-center justify-center text-slate-500 hover:bg-slate-100 text-sm font-bold"
                                        >+</button>
                                    </div>
                                </td>
                                <td class="py-2.5 px-3 text-center whitespace-nowrap">
                                    <span
                                        v-if="item.variance === 0 || item.reconciled"
                                        class="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[11px] font-bold bg-emerald-100 text-emerald-800"
                                    >
                                        ✓ Match (0)
                                    </span>
                                    <span
                                        v-else-if="item.variance < 0"
                                        class="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[11px] font-bold bg-rose-100 text-rose-800"
                                    >
                                        Missing {{ Math.abs(item.variance) }}
                                    </span>
                                    <span
                                        v-else
                                        class="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[11px] font-bold bg-amber-100 text-amber-800"
                                    >
                                        Over +{{ item.variance }}
                                    </span>
                                </td>
                                <td class="py-2.5 px-3 text-right whitespace-nowrap">
                                    <div class="flex items-center justify-end gap-1.5">
                                        <button
                                            v-if="item.variance !== 0 && !item.reconciled"
                                            @click="reconcileItem(item)"
                                            :disabled="item.reconciling"
                                            class="px-2.5 py-1 rounded-lg text-xs font-bold text-white bg-gradient-to-r from-emerald-600 to-teal-600 hover:from-emerald-700 hover:to-teal-700 shadow-xs transition disabled:opacity-50"
                                        >
                                            <span v-if="item.reconciling">Updating...</span>
                                            <span v-else>Reconcile</span>
                                        </button>
                                        <span
                                            v-else-if="item.reconciled"
                                            class="text-[11px] text-emerald-600 font-bold"
                                        >
                                            Reconciled ✓
                                        </span>
                                        <button
                                            type="button"
                                            @click="removeAuditItem(idx)"
                                            class="p-1 text-slate-400 hover:text-rose-500 rounded transition"
                                            title="Remove item"
                                        >
                                            <svg class="w-4 h-4" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                                                <path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M19 7l-.867 12.142A2 2 0 0116.138 21H7.862a2 2 0 01-1.995-1.858L5 7m5 4v6m4-6v6m1-10V4a1 1 0 00-1-1h-4a1 1 0 00-1 1v3M4 7h16" />
                                            </svg>
                                        </button>
                                    </div>
                                </td>
                            </tr>
                            <tr v-if="auditList.length === 0">
                                <td colspan="5" class="py-8 text-center text-xs text-slate-400">
                                    No items audited yet. Point your barcode scanner or camera at product packaging to start counting.
                                </td>
                            </tr>
                        </tbody>
                    </table>
                </div>

                <!-- Modal Footer -->
                <div class="flex items-center justify-between pt-4 border-t border-slate-100">
                    <p class="text-[11px] text-slate-400">
                        Adjustments post atomic balance corrections to the inventory movement audit log.
                    </p>
                    <button
                        type="button"
                        @click="isAuditModalOpen = false"
                        class="px-4 py-2 rounded-xl text-xs font-semibold text-slate-700 bg-slate-100 hover:bg-slate-200 transition"
                    >
                        Done / Close
                    </button>
                </div>
            </div>
        </Modal>

        <!-- Camera Scanner Modal -->
        <BarcodeCameraModal
            v-model:open="isCameraModalOpen"
            @scan="handleBarcode"
        />
    </AppLayout>
</template>
