<script setup>
import { ref, computed, watch, nextTick, onMounted, onBeforeUnmount } from 'vue';
import { Head, Link, useForm } from '@inertiajs/vue3';
import AppLayout from '@/Layouts/AppLayout.vue';
import Modal from '@/Components/Modal.vue';
import SearchableSelect from '@/Components/SearchableSelect.vue';
import BarcodeCameraModal from '@/Components/BarcodeCameraModal.vue';
import { useBarcodeScanner } from '@/Composables/useBarcodeScanner';
import { playScanSuccess, playScanError } from '@/Utils/sound';
import { useCloudSync } from '@/Utils/cloudSync';
import { amountToWords } from '@/Utils/amountToWords';

const props = defineProps({
    suppliers: { type: Array, default: () => [] },
    warehouses: { type: Array, default: () => [] },
    products: { type: Array, default: () => [] },
    categories: { type: Array, default: () => [] },
    brands: { type: Array, default: () => [] },
    financialAccounts: { type: Array, default: () => [] },
    defaultWarehouseId: { type: [Number, String, null], default: null },
    todayDate: { type: String, default: '' },
    nextPoNumber: { type: String, default: '' },
    onOrderByProduct: { type: Object, default: () => ({}) },
    taxComplianceRule: {
        type: Object,
        default: () => ({ tax_rate: 0, tax_type: 'exclusive', supplementary_duty_rate: 0 }),
    },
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
});

const { scheduleCloudSync } = useCloudSync();

// Reactive local supplier list so newly quick-added suppliers appear immediately
const localSuppliers = ref([...(props.suppliers || [])]);
watch(
    () => props.suppliers,
    (val) => {
        if (Array.isArray(val)) localSuppliers.value = [...val];
    }
);

const defaultAccount = computed(
    () => (props.financialAccounts || []).find((a) => a.is_default) || props.financialAccounts?.[0] || null
);

// Main Purchase Order Header + Financial Form
const form = useForm({
    po_number: props.nextPoNumber || `PO-${new Date().getFullYear()}-0001`,
    order_date: props.todayDate || new Date().toISOString().slice(0, 10),
    expected_date: '',
    supplier_id: '',
    warehouse_id: props.defaultWarehouseId || props.warehouses?.[0]?.id || '',
    payment_terms: 'NET_30',
    supplier_ref: '',
    status: 'ordered', // 'draft' | 'ordered'
    notes: '',
    shipping_cost: 0,
    other_cost: 0,
    header_discount: 0,
    paid_amount: 0,
    financial_account_id: defaultAccount.value?.id || '',
    payment_reference: '',
    items: [],
});

// UI Banner & Validation Feedback
const feedbackBanner = ref(null); // { type: 'error' | 'success' | 'info', message: string, fields?: string[] }
let feedbackTimer = null;
function showFeedback(type, message, fields = [], durationMs = 5000) {
    feedbackBanner.value = { type, message, fields };
    if (feedbackTimer) clearTimeout(feedbackTimer);
    if (durationMs > 0) {
        feedbackTimer = setTimeout(() => {
            feedbackBanner.value = null;
        }, durationMs);
    }
}

// Formatting helpers
const currencySymbol = computed(() => props.company?.currency_symbol || '৳');
function fmtMoney(val) {
    const n = Number(val || 0);
    return `${currencySymbol.value}${n.toLocaleString('en-BD', {
        minimumFractionDigits: 2,
        maximumFractionDigits: 2,
    })}`;
}
function fmtNum(val, decimals = 2) {
    return Number(val || 0).toLocaleString('en-BD', {
        minimumFractionDigits: decimals,
        maximumFractionDigits: decimals,
    });
}

// Supplier Options & Selected Supplier Details
const supplierOptions = computed(() =>
    localSuppliers.value.map((s) => ({
        value: s.id,
        label: s.short_name ? `${s.name} (${s.short_name})` : s.name,
        meta: `Payable: ${fmtMoney(s.payable_balance || 0)}`,
        searchText: `${s.name} ${s.short_name || ''} ${s.phone || ''} ${s.contact_name || ''} ${s.email || ''}`,
    }))
);

const selectedSupplier = computed(() =>
    localSuppliers.value.find((s) => String(s.id) === String(form.supplier_id)) || null
);

const selectedWarehouse = computed(() =>
    (props.warehouses || []).find((w) => String(w.id) === String(form.warehouse_id)) || null
);

const paymentTermsOptions = [
    { value: 'NET_30', label: 'Net 30 Days' },
    { value: 'NET_15', label: 'Net 15 Days' },
    { value: 'NET_60', label: 'Net 60 Days' },
    { value: 'COD', label: 'Cash on Delivery (COD)' },
    { value: 'ADVANCE_100', label: '100% Advance' },
];

const paymentTermsLabel = computed(
    () => paymentTermsOptions.find((t) => t.value === form.payment_terms)?.label || form.payment_terms
);

// Auto-sync payment terms when supplier changes if supplier defines a matching term
watch(selectedSupplier, (sup) => {
    if (!sup?.payment_terms) return;
    const raw = String(sup.payment_terms).toUpperCase().replace(/\s+/g, '_');
    const matched = paymentTermsOptions.find(
        (opt) => opt.value === raw || opt.label.toUpperCase().includes(String(sup.payment_terms).toUpperCase())
    );
    if (matched) form.payment_terms = matched.value;
});

// =========================================================================
// SMART PRODUCT ENTRY BAR + LIVE STOCK REFERENCE
// =========================================================================
const workspaceRef = ref(null);
const productSelectRef = ref(null);
const selectedCategory = ref('');
const selectedBrand = ref('');
const barcodeInput = ref('');
const barcodeInputRef = ref(null);
const buyQtyInputRef = ref(null);

// =========================================================================
// ENTER-TO-NEXT-COLUMN KEYBOARD NAVIGATION (Enter -> Next, Shift+Enter -> Prev)
// =========================================================================
function getFocusableColumns(container) {
    if (!container) return [];
    const selector = [
        'input:not([type="hidden"]):not([type="button"]):not([type="submit"]):not([type="reset"]):not([disabled]):not([readonly])',
        'select:not([disabled])',
    ].join(', ');
    return Array.from(container.querySelectorAll(selector)).filter((el) => {
        if (el.tabIndex < 0) return false;
        const rect = el.getBoundingClientRect();
        return rect.width > 0 && rect.height > 0;
    });
}

function advanceToNextColumn(sourceEl, shiftKey = false, container = workspaceRef.value) {
    const fields = getFocusableColumns(container);
    if (fields.length === 0) return false;
    const idx = fields.indexOf(sourceEl);
    if (idx === -1) return false;
    const nextIdx = shiftKey ? idx - 1 : idx + 1;
    if (nextIdx < 0 || nextIdx >= fields.length) return false;
    const target = fields[nextIdx];
    target.focus();
    if (target.tagName === 'INPUT' && typeof target.select === 'function') {
        target.select();
    }
    return true;
}

function handleWorkspaceEnterKey(e) {
    if (e.key !== 'Enter' && e.code !== 'NumpadEnter') return;
    const target = e.target;
    if (!target || target.tagName === 'TEXTAREA' || target.tagName === 'BUTTON' || target.tagName === 'A') return;
    if (target.dataset?.searchableSelect === 'true') return;
    if (target.dataset?.enterCustom === 'true') return;

    // Ctrl+Enter inside the Product Entry Bar adds the item immediately
    if ((e.ctrlKey || e.metaKey) && target.dataset?.entryField === 'true') {
        e.preventDefault();
        addEntryItemToGrid();
        return;
    }

    if (target.tagName === 'INPUT' || target.tagName === 'SELECT') {
        e.preventDefault();
        advanceToNextColumn(target, e.shiftKey, workspaceRef.value);
    }
}

function handleModalEnterKey(e) {
    if (e.key !== 'Enter' && e.code !== 'NumpadEnter') return;
    const target = e.target;
    if (!target || target.tagName === 'TEXTAREA' || target.tagName === 'BUTTON') return;
    if (target.tagName === 'INPUT' || target.tagName === 'SELECT') {
        const moved = advanceToNextColumn(target, e.shiftKey, e.currentTarget);
        if (moved) {
            e.preventDefault();
        }
    }
}

function handleEntryNoteKeyDown(e) {
    if (e.key !== 'Enter' && e.code !== 'NumpadEnter') return;
    e.preventDefault();
    if (e.shiftKey) {
        advanceToNextColumn(e.target, true, workspaceRef.value);
        return;
    }
    addEntryItemToGrid();
}

const selectedProductId = ref('');
const entryUnit = ref('PCS');
const entryQty = ref(1);
const entryUnitCost = ref(0);
const entryDiscount = ref(0);
const entryTaxPercent = ref(Number(props.taxComplianceRule?.tax_rate ?? 0));
const entryUnitSellingPrice = ref(0);
const entryItemNote = ref('');

const filteredProductsForDropdown = computed(() => {
    return (props.products || []).filter((p) => {
        if (p.is_active === false) return false;
        if (selectedCategory.value && String(p.category_id) !== String(selectedCategory.value)) return false;
        if (selectedBrand.value && String(p.brand_id) !== String(selectedBrand.value)) return false;
        return true;
    });
});

const productSelectOptions = computed(() =>
    filteredProductsForDropdown.value.map((p) => ({
        value: p.id,
        label: p.size_style ? `${p.name} / ${p.size_style}` : p.name,
        meta: `${p.sku || p.barcode || '—'} · Cost ${fmtMoney(p.cost_price)}`,
        searchText: `${p.name} ${p.size_style || ''} ${p.sku || ''} ${p.barcode || ''} ${p.alternate_barcode || ''} ${p.category?.name || ''} ${p.brand?.name || ''}`,
    }))
);

const selectedProduct = computed(() =>
    (props.products || []).find((p) => String(p.id) === String(selectedProductId.value)) || null
);

function getWarehouseStock(product, warehouseId) {
    if (!product) return 0;
    const levels = product.stock_levels || [];
    const match = levels.find((sl) => String(sl.warehouse_id) === String(warehouseId));
    return Number(match?.quantity || 0);
}

const selectedProductStockInfo = computed(() => {
    const p = selectedProduct.value;
    if (!p) return null;
    const whStock = getWarehouseStock(p, form.warehouse_id);
    const totalStock = Number(p.total_stock ?? p.total_on_hand ?? 0);
    const pendingOnOrder = Number(props.onOrderByProduct?.[String(p.id)] || 0);
    return {
        warehouseName: selectedWarehouse.value?.name || 'Selected Warehouse',
        warehouseStock: whStock,
        totalStock,
        pendingOnOrder,
        unit: p.unit || 'PCS',
    };
});

// Live preview metrics for the Entry Bar
const entryLivePreview = computed(() => {
    const qty = Math.max(0, Number(entryQty.value) || 0);
    const cost = Math.max(0, Number(entryUnitCost.value) || 0);
    const disc = Math.max(0, Number(entryDiscount.value) || 0);
    const taxPct = Math.max(0, Number(entryTaxPercent.value) || 0);
    const sell = Math.max(0, Number(entryUnitSellingPrice.value) || 0);
    const gross = qty * cost;
    const netCost = Math.max(0, gross - disc);
    const lineTotal = netCost;
    const gpPercent = sell > 0 ? ((sell - cost) / sell) * 100 : 0;
    const inclSelling = sell * (1 + taxPct / 100);
    return {
        lineTotal: Number(lineTotal.toFixed(2)),
        gpPercent: Number(gpPercent.toFixed(2)),
        inclSelling: Number(inclSelling.toFixed(2)),
    };
});

function populateEntryFromProduct(product, focusQty = true) {
    if (!product) return;
    selectedProductId.value = product.id;
    entryUnit.value = product.unit || 'PCS';
    entryQty.value = 1;
    entryUnitCost.value = Number(product.cost_price || 0);
    entryDiscount.value = 0;
    entryTaxPercent.value = Number(product.tax_rate ?? props.taxComplianceRule?.tax_rate ?? 0);
    entryUnitSellingPrice.value = Number(product.selling_price || 0);
    entryItemNote.value = '';
    if (focusQty) {
        nextTick(() => {
            buyQtyInputRef.value?.focus();
            buyQtyInputRef.value?.select?.();
        });
    }
}

function handleProductDropdownSelect(val) {
    const prod = (props.products || []).find((p) => String(p.id) === String(val));
    if (prod) {
        populateEntryFromProduct(prod, true);
    } else {
        selectedProductId.value = '';
    }
}

function findProductByCode(rawCode) {
    const code = String(rawCode || '').trim().toLowerCase();
    if (!code) return null;
    return (
        (props.products || []).find((p) => {
            if (p.is_active === false) return false;
            return (
                String(p.barcode || '').trim().toLowerCase() === code ||
                String(p.alternate_barcode || '').trim().toLowerCase() === code ||
                String(p.sku || '').trim().toLowerCase() === code ||
                String(p.product_code || '').trim().toLowerCase() === code
            );
        }) || null
    );
}

function handleBarcodeEnter(e) {
    if (e?.shiftKey) {
        advanceToNextColumn(e.target, true, workspaceRef.value);
        return;
    }
    const query = barcodeInput.value.trim();
    if (!query) {
        productSelectRef.value?.focus?.();
        return;
    }
    const exact = findProductByCode(query);
    if (exact) {
        playScanSuccess();
        populateEntryFromProduct(exact, true);
        barcodeInput.value = '';
        showFeedback('info', `Selected "${exact.name}" — press Enter to move across columns, and Enter on Note to add.`, [], 3000);
        return;
    }
    // Otherwise open F3 modal pre-filtered with the query
    openF3Modal(query);
}

// Camera scanner modal + Hardware USB scanner hook
const isCameraModalOpen = ref(false);
function handleHardwareOrCameraScan(code) {
    const exact = findProductByCode(code);
    if (exact) {
        playScanSuccess();
        populateEntryFromProduct(exact, true);
        barcodeInput.value = '';
        showFeedback('info', `Scanned "${exact.name}" (${exact.barcode || exact.sku}). Ready for Buy Qty.`, [], 3000);
    } else {
        playScanError();
        showFeedback('error', `No active product matched barcode "${code}".`, [], 4000);
    }
}

useBarcodeScanner((scannedCode) => {
    if (isF3ModalOpen.value || isQuickSupplierModalOpen.value || isPrintModalOpen.value) return;
    handleHardwareOrCameraScan(scannedCode);
});

// =========================================================================
// PO ITEMS GRID & LIVE CALCULATIONS
// =========================================================================
const poItems = ref([]);

function computeLineMetrics(item) {
    const qty = Math.max(0, Number(item.quantity) || 0);
    const cost = Math.max(0, Number(item.unit_cost) || 0);
    const discount = Math.max(0, Number(item.discount) || 0);
    const taxPercent = Math.max(0, Number(item.tax_percent) || 0);
    const selling = Math.max(0, Number(item.unit_selling_price) || 0);

    const grossLineCost = qty * cost;
    const netTaxable = Math.max(0, grossLineCost - discount);
    const taxAmount = 0;
    const lineTotal = netTaxable;
    const gpPercent = selling > 0 ? ((selling - cost) / selling) * 100 : 0;
    const inclusiveSellingPrice = selling * (1 + taxPercent / 100);

    return {
        grossLineCost: Number(grossLineCost.toFixed(2)),
        netTaxable: Number(netTaxable.toFixed(2)),
        taxAmount,
        lineTotal: Number(lineTotal.toFixed(2)),
        gpPercent: Number(gpPercent.toFixed(2)),
        inclusiveSellingPrice: Number(inclusiveSellingPrice.toFixed(2)),
    };
}

function addEntryItemToGrid() {
    const prod = selectedProduct.value;
    if (!prod) {
        showFeedback('error', 'Please select a product before adding to the Purchase Order.');
        return;
    }
    const qty = Number(entryQty.value);
    if (!Number.isFinite(qty) || qty <= 0) {
        showFeedback('error', 'Buy Qty must be greater than 0.');
        nextTick(() => buyQtyInputRef.value?.focus());
        return;
    }
    const unitCost = Number(entryUnitCost.value);
    if (!Number.isFinite(unitCost) || unitCost < 0) {
        showFeedback('error', 'Unit Cost must be a valid non-negative amount.');
        return;
    }

    const existing = poItems.value.find((row) => String(row.product_id) === String(prod.id));
    if (existing) {
        existing.quantity = Number((Number(existing.quantity || 0) + qty).toFixed(3));
        existing.unit_cost = unitCost;
        existing.discount = Number((Number(existing.discount || 0) + Math.max(0, Number(entryDiscount.value) || 0)).toFixed(2));
        existing.tax_percent = Math.max(0, Number(entryTaxPercent.value) || 0);
        existing.unit_selling_price = Math.max(0, Number(entryUnitSellingPrice.value) || 0);
        if (entryItemNote.value.trim()) existing.item_note = entryItemNote.value.trim();
        showFeedback('success', `Updated quantity for "${prod.name}" (Total Qty: ${existing.quantity}).`, [], 2500);
    } else {
        poItems.value.push({
            uid: `${prod.id}-${Date.now()}`,
            product_id: prod.id,
            name: prod.name,
            size_style: prod.size_style || '',
            sku: prod.sku || prod.product_code || '',
            barcode: prod.barcode || '',
            unit: entryUnit.value.trim() || prod.unit || 'PCS',
            quantity: qty,
            unit_cost: unitCost,
            discount: Math.max(0, Number(entryDiscount.value) || 0),
            tax_percent: Math.max(0, Number(entryTaxPercent.value) || 0),
            unit_selling_price: Math.max(0, Number(entryUnitSellingPrice.value) || 0),
            item_note: entryItemNote.value.trim(),
        });
    }

    // Reset entry bar and return focus to Barcode/SKU scanner for fast next-item entry
    selectedProductId.value = '';
    entryUnit.value = 'PCS';
    entryQty.value = 1;
    entryUnitCost.value = 0;
    entryDiscount.value = 0;
    entryTaxPercent.value = Number(props.taxComplianceRule?.tax_rate ?? 0);
    entryUnitSellingPrice.value = 0;
    entryItemNote.value = '';
    nextTick(() => {
        barcodeInputRef.value?.focus();
    });
}

function removeGridItem(idx) {
    poItems.value.splice(idx, 1);
}

// Financial Summary Computed
const summary = computed(() => {
    let totalQty = 0;
    let grossSubtotal = 0;
    let totalLineDiscount = 0;
    let totalTax = 0;

    for (const row of poItems.value) {
        const calc = computeLineMetrics(row);
        totalQty += Math.max(0, Number(row.quantity) || 0);
        grossSubtotal += calc.grossLineCost;
        totalLineDiscount += Math.max(0, Number(row.discount) || 0);
        totalTax += calc.taxAmount;
    }

    grossSubtotal = Number(grossSubtotal.toFixed(2));
    totalLineDiscount = Number(totalLineDiscount.toFixed(2));
    totalTax = Number(totalTax.toFixed(2));
    const netTaxableSubtotal = Number(Math.max(0, grossSubtotal - totalLineDiscount).toFixed(2));
    const shippingCost = Math.max(0, Number(form.shipping_cost) || 0);
    const otherCost = Math.max(0, Number(form.other_cost) || 0);
    const headerDiscount = Math.max(0, Number(form.header_discount) || 0);
    const netAmount = Number(
        Math.max(0, netTaxableSubtotal + shippingCost + otherCost - headerDiscount).toFixed(2)
    );
    const paidAmount = Math.min(netAmount, Math.max(0, Number(form.paid_amount) || 0));
    const dueAmount = Number(Math.max(0, netAmount - paidAmount).toFixed(2));

    return {
        totalQty: Number(totalQty.toFixed(3)),
        grossSubtotal,
        totalLineDiscount,
        netTaxableSubtotal,
        totalTax,
        shippingCost,
        otherCost,
        headerDiscount,
        netAmount,
        paidAmount,
        dueAmount,
    };
});

// =========================================================================
// F3 PRODUCT SEARCH MODAL (Arrow Up/Down, Enter -> Jump to Buy Qty, Esc)
// =========================================================================
const isF3ModalOpen = ref(false);
const f3SearchQuery = ref('');
const f3Category = ref('');
const f3Brand = ref('');
const f3HighlightedIndex = ref(0);
const f3SearchInputRef = ref(null);
const f3ListContainerRef = ref(null);

const f3FilteredProducts = computed(() => {
    const q = f3SearchQuery.value.trim().toLowerCase();
    return (props.products || []).filter((p) => {
        if (p.is_active === false) return false;
        if (f3Category.value && String(p.category_id) !== String(f3Category.value)) return false;
        if (f3Brand.value && String(p.brand_id) !== String(f3Brand.value)) return false;
        if (!q) return true;
        const haystack = [
            p.name,
            p.size_style,
            p.sku,
            p.product_code,
            p.barcode,
            p.alternate_barcode,
            p.category?.name,
            p.brand?.name,
        ]
            .filter(Boolean)
            .join(' ')
            .toLowerCase();
        return haystack.includes(q);
    });
});

watch(f3FilteredProducts, (list) => {
    if (f3HighlightedIndex.value >= list.length) {
        f3HighlightedIndex.value = Math.max(0, list.length - 1);
    }
});

function openF3Modal(initialQuery = '') {
    f3SearchQuery.value = initialQuery;
    f3Category.value = selectedCategory.value || '';
    f3Brand.value = selectedBrand.value || '';
    f3HighlightedIndex.value = 0;
    isF3ModalOpen.value = true;
    nextTick(() => {
        f3SearchInputRef.value?.focus();
        f3SearchInputRef.value?.select?.();
    });
}

function closeF3Modal() {
    isF3ModalOpen.value = false;
}

function selectF3Product(product) {
    if (!product) return;
    isF3ModalOpen.value = false;
    barcodeInput.value = '';
    populateEntryFromProduct(product, true);
}

function scrollF3HighlightIntoView() {
    nextTick(() => {
        const container = f3ListContainerRef.value;
        if (!container) return;
        const row = container.querySelector(`[data-f3-idx="${f3HighlightedIndex.value}"]`);
        row?.scrollIntoView?.({ block: 'nearest' });
    });
}

function handleF3KeyDown(e) {
    if (e.key === 'ArrowDown') {
        e.preventDefault();
        if (f3FilteredProducts.value.length > 0) {
            f3HighlightedIndex.value = (f3HighlightedIndex.value + 1) % f3FilteredProducts.value.length;
            scrollF3HighlightIntoView();
        }
    } else if (e.key === 'ArrowUp') {
        e.preventDefault();
        if (f3FilteredProducts.value.length > 0) {
            f3HighlightedIndex.value =
                (f3HighlightedIndex.value - 1 + f3FilteredProducts.value.length) % f3FilteredProducts.value.length;
            scrollF3HighlightIntoView();
        }
    } else if (e.key === 'Enter') {
        e.preventDefault();
        const pick = f3FilteredProducts.value[f3HighlightedIndex.value];
        if (pick) selectF3Product(pick);
    } else if (e.key === 'Escape') {
        e.preventDefault();
        closeF3Modal();
    }
}

function handleGlobalKeyDown(e) {
    if (e.key === 'F3' || e.code === 'F3' || e.keyCode === 114) {
        e.preventDefault();
        e.stopPropagation();
        if (isF3ModalOpen.value) {
            closeF3Modal();
        } else {
            openF3Modal(barcodeInput.value.trim());
        }
    }
}

onMounted(() => {
    window.addEventListener('keydown', handleGlobalKeyDown, { capture: true });
});
onBeforeUnmount(() => {
    window.removeEventListener('keydown', handleGlobalKeyDown, { capture: true });
    if (feedbackTimer) clearTimeout(feedbackTimer);
});

// =========================================================================
// QUICK ADD SUPPLIER MODAL
// =========================================================================
const isQuickSupplierModalOpen = ref(false);
const isCreatingSupplier = ref(false);
const quickSupplierError = ref('');
const quickSupplier = ref({
    name: '',
    short_name: '',
    contact_name: '',
    phone: '',
    email: '',
    tax_number: '',
    payment_terms: 'NET_30',
    address: '',
});

function openQuickSupplierModal(prefillName = '') {
    quickSupplierError.value = '';
    quickSupplier.value = {
        name: typeof prefillName === 'string' ? prefillName : '',
        short_name: '',
        contact_name: '',
        phone: '',
        email: '',
        tax_number: '',
        payment_terms: 'NET_30',
        address: '',
    };
    isQuickSupplierModalOpen.value = true;
}

async function submitQuickSupplier() {
    if (!quickSupplier.value.name.trim()) {
        quickSupplierError.value = 'Supplier / Company Name is required.';
        return;
    }
    isCreatingSupplier.value = true;
    quickSupplierError.value = '';
    try {
        const res = await fetch('/vendors', {
            method: 'POST',
            headers: {
                'Content-Type': 'application/json',
                Accept: 'application/json',
            },
            body: JSON.stringify(quickSupplier.value),
        });
        const data = await res.json().catch(() => ({}));
        if (!res.ok) {
            quickSupplierError.value = data.message || 'Could not create supplier. Please try again.';
            return;
        }
        const created = data.supplier || data.vendor;
        if (created) {
            localSuppliers.value.push({
                ...created,
                payable_balance: Number(created.opening_balance || 0),
                orders_count: 0,
            });
            form.supplier_id = created.id;
            scheduleCloudSync();
            isQuickSupplierModalOpen.value = false;
            showFeedback('success', `Supplier "${created.name}" created and selected.`, [], 3500);
        }
    } catch {
        quickSupplierError.value = 'Network error while saving supplier.';
    } finally {
        isCreatingSupplier.value = false;
    }
}

// =========================================================================
// PRINT PREVIEW MODAL (Clean A4 PO Voucher)
// =========================================================================
const isPrintModalOpen = ref(false);
function openPrintPreview() {
    if (poItems.value.length === 0) {
        showFeedback('error', 'Add at least one item before previewing the Purchase Order voucher.');
        return;
    }
    isPrintModalOpen.value = true;
}

function printVoucher() {
    window.print();
}

// =========================================================================
// SUBMIT PURCHASE ORDER (SAVE DRAFT OR SUBMIT ORDER)
// =========================================================================
function validateBeforeSubmit() {
    const missing = [];
    if (!form.order_date) missing.push('Order Date');
    if (!form.supplier_id) missing.push('Supplier');
    if (!form.warehouse_id) missing.push('Receiving Warehouse');
    if (poItems.value.length === 0) missing.push('At least 1 Purchase Order Item');

    const invalidRow = poItems.value.find(
        (it) => !Number.isFinite(Number(it.quantity)) || Number(it.quantity) <= 0 || Number(it.unit_cost) < 0
    );
    if (invalidRow) {
        missing.push(`Valid Qty (>0) & Cost for "${invalidRow.name}"`);
    }

    if (missing.length > 0) {
        showFeedback(
            'error',
            `Please complete required fields before saving: ${missing.join(', ')}.`,
            missing,
            7000
        );
        return false;
    }
    return true;
}

function submitPurchaseOrder(targetStatus) {
    if (!validateBeforeSubmit()) return;

    form.status = targetStatus === 'draft' ? 'draft' : 'ordered';
    form.items = poItems.value.map((row) => ({
        product_id: row.product_id,
        unit: row.unit,
        quantity: Number(row.quantity),
        unit_cost: Number(row.unit_cost),
        discount: Number(row.discount || 0),
        tax_percent: Number(row.tax_percent || 0),
        unit_selling_price: Number(row.unit_selling_price || 0),
        item_note: row.item_note || '',
    }));

    form.post(route('purchases.store'), {
        preserveScroll: true,
        onSuccess: () => {
            scheduleCloudSync();
        },
        onError: () => {
            showFeedback('error', 'Failed to save Purchase Order. Please check highlighted fields.');
        },
    });
}
</script>

<template>
    <Head title="New Purchase Order" />

    <AppLayout>
        <div
            ref="workspaceRef"
            @keydown="handleWorkspaceEnterKey"
            class="max-w-[1440px] mx-auto px-4 sm:px-6 lg:px-8 py-6 space-y-5 print:hidden"
        >
            <!-- Top Workspace Header & Action Bar -->
            <div class="flex flex-col lg:flex-row lg:items-center lg:justify-between gap-4 pb-4 border-b border-slate-200">
                <div>
                    <nav class="flex items-center gap-2 text-xs text-slate-500 mb-1">
                        <Link :href="route('purchases.index')" class="hover:text-slate-800 transition-colors">
                            Procurement
                        </Link>
                        <span>/</span>
                        <Link :href="route('purchases.index')" class="hover:text-slate-800 transition-colors">
                            Purchase Orders
                        </Link>
                        <span>/</span>
                        <span class="text-slate-900 font-medium">New Purchase Order</span>
                    </nav>
                    <div class="flex flex-wrap items-center gap-3">
                        <h1 class="text-xl font-bold tracking-tight text-slate-900">New Purchase Order</h1>
                        <span
                            class="inline-flex items-center px-2.5 py-0.5 rounded-md text-xs font-mono font-semibold bg-slate-100 text-slate-700 border border-slate-200"
                        >
                            {{ form.po_number }}
                        </span>
                        <span class="text-xs text-slate-500 font-mono tabular-nums">
                            {{ poItems.length }} {{ poItems.length === 1 ? 'item' : 'items' }} · Net
                            <strong class="text-slate-900">{{ fmtMoney(summary.netAmount) }}</strong>
                        </span>
                    </div>
                </div>

                <div class="flex flex-wrap items-center gap-2">
                    <Link
                        :href="route('purchases.index')"
                        class="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold text-slate-700 bg-white border border-slate-200 rounded-lg hover:bg-slate-50 transition-colors"
                    >
                        <svg class="w-4 h-4" fill="none" viewBox="0 0 24 24" stroke="currentColor" stroke-width="1.75">
                            <path stroke-linecap="round" stroke-linejoin="round" d="M10.5 19.5L3 12m0 0l7.5-7.5M3 12h18" />
                        </svg>
                        Close
                    </Link>

                    <button
                        type="button"
                        @click="openPrintPreview"
                        class="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold text-slate-700 bg-white border border-slate-200 rounded-lg hover:bg-slate-50 transition-colors cursor-pointer"
                    >
                        <svg class="w-4 h-4" fill="none" viewBox="0 0 24 24" stroke="currentColor" stroke-width="1.75">
                            <path
                                stroke-linecap="round"
                                stroke-linejoin="round"
                                d="M6.72 13.829c-.24.03-.48.062-.72.096m.72-.096a42.415 42.415 0 0110.56 0m-10.56 0L6.34 18m10.94-4.171c.24.03.48.062.72.096m-.72-.096L17.66 18m0 0l.229 2.523a1.125 1.125 0 01-1.12 1.227H7.231c-.662 0-1.18-.568-1.12-1.227L6.34 18m11.318 0h1.091A2.25 2.25 0 0021 15.75V9.456c0-1.081-.768-2.015-1.837-2.175a48.055 48.055 0 00-1.913-.247M6.34 18H5.25A2.25 2.25 0 013 15.75V9.456c0-1.081.768-2.015 1.837-2.175a48.041 48.041 0 011.913-.247m10.5 0a48.536 48.536 0 00-10.5 0m10.5 0V3.375c0-.621-.504-1.125-1.125-1.125h-8.25c-.621 0-1.125.504-1.125 1.125v3.659M18 10.5h.008v.008H18V10.5zm-3 0h.008v.008H15V10.5z"
                            />
                        </svg>
                        Print Preview
                    </button>

                    <button
                        type="button"
                        :disabled="form.processing"
                        @click="submitPurchaseOrder('draft')"
                        class="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold text-slate-800 bg-slate-100 border border-slate-200 rounded-lg hover:bg-slate-200/80 disabled:opacity-50 transition-colors cursor-pointer"
                    >
                        <svg class="w-4 h-4" fill="none" viewBox="0 0 24 24" stroke="currentColor" stroke-width="1.75">
                            <path
                                stroke-linecap="round"
                                stroke-linejoin="round"
                                d="M17.593 3.322c1.1.128 1.907 1.077 1.907 2.185V21L12 17.25 4.5 21V5.507c0-1.108.806-2.057 1.907-2.185a48.507 48.507 0 0111.186 0z"
                            />
                        </svg>
                        Save Draft
                    </button>

                    <button
                        type="button"
                        :disabled="form.processing"
                        @click="submitPurchaseOrder('ordered')"
                        class="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold text-white bg-indigo-600 rounded-lg hover:bg-indigo-700 disabled:opacity-50 transition-colors cursor-pointer"
                    >
                        <svg class="w-4 h-4" fill="none" viewBox="0 0 24 24" stroke="currentColor" stroke-width="2">
                            <path stroke-linecap="round" stroke-linejoin="round" d="M4.5 12.75l6 6 9-13.5" />
                        </svg>
                        {{ form.processing ? 'Saving...' : 'Submit Order' }}
                    </button>
                </div>
            </div>

            <!-- Inline Feedback / Validation Banner -->
            <div
                v-if="feedbackBanner"
                class="flex items-start justify-between gap-3 px-4 py-3 rounded-lg border text-xs"
                :class="{
                    'bg-rose-50 border-rose-200 text-rose-800': feedbackBanner.type === 'error',
                    'bg-emerald-50 border-emerald-200 text-emerald-800': feedbackBanner.type === 'success',
                    'bg-slate-50 border-slate-200 text-slate-700': feedbackBanner.type === 'info',
                }"
            >
                <div class="flex items-center gap-2 font-medium">
                    <span>{{ feedbackBanner.message }}</span>
                </div>
                <button
                    type="button"
                    @click="feedbackBanner = null"
                    class="text-current opacity-60 hover:opacity-100 cursor-pointer"
                >
                    ✕
                </button>
            </div>

            <!-- SECTION 1: ORDER HEADER INFORMATION -->
            <section class="bg-white border border-slate-200 rounded-xl p-5">
                <div class="flex items-center justify-between mb-4">
                    <h2 class="text-xs font-bold uppercase tracking-wider text-slate-500">Order Information</h2>
                    <span class="text-[11px] text-slate-400">
                        Default Tax Rule:
                        <span class="font-mono font-semibold text-slate-700">
                            {{ Number(taxComplianceRule?.tax_rate ?? 0) }}% VAT ({{
                                taxComplianceRule?.tax_type === 'inclusive' ? 'Inclusive' : 'Exclusive'
                            }})
                        </span>
                    </span>
                </div>

                <div class="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-6 gap-4">
                    <!-- PO Number -->
                    <div>
                        <label class="block text-xs font-semibold text-slate-700 mb-1">PO Number</label>
                        <input
                            v-model="form.po_number"
                            type="text"
                            class="w-full px-3 py-2 bg-slate-50 border border-slate-200 rounded-lg text-xs font-mono font-semibold text-slate-800 focus:bg-white focus:border-indigo-500 focus:ring-2 focus:ring-indigo-500/20 focus:outline-none"
                        />
                    </div>

                    <!-- Order Date -->
                    <div>
                        <label class="block text-xs font-semibold text-slate-700 mb-1">
                            Order Date <span class="text-rose-500">*</span>
                        </label>
                        <input
                            v-model="form.order_date"
                            type="date"
                            required
                            class="w-full px-3 py-2 bg-white border border-slate-200 rounded-lg text-xs font-mono text-slate-800 focus:border-indigo-500 focus:ring-2 focus:ring-indigo-500/20 focus:outline-none"
                        />
                    </div>

                    <!-- Expected Delivery Date -->
                    <div>
                        <label class="block text-xs font-semibold text-slate-700 mb-1">Expected Delivery</label>
                        <input
                            v-model="form.expected_date"
                            type="date"
                            class="w-full px-3 py-2 bg-white border border-slate-200 rounded-lg text-xs font-mono text-slate-800 focus:border-indigo-500 focus:ring-2 focus:ring-indigo-500/20 focus:outline-none"
                        />
                    </div>

                    <!-- Receiving Warehouse -->
                    <div>
                        <label class="block text-xs font-semibold text-slate-700 mb-1">
                            Receiving Warehouse <span class="text-rose-500">*</span>
                        </label>
                        <select
                            v-model="form.warehouse_id"
                            class="w-full px-3 py-2 bg-white border border-slate-200 rounded-lg text-xs font-medium text-slate-800 focus:border-indigo-500 focus:ring-2 focus:ring-indigo-500/20 focus:outline-none"
                        >
                            <option value="" disabled>Select warehouse</option>
                            <option v-for="wh in warehouses" :key="wh.id" :value="wh.id">
                                {{ wh.name }}{{ wh.is_default ? ' (Default)' : '' }}
                            </option>
                        </select>
                    </div>

                    <!-- Payment Terms -->
                    <div>
                        <label class="block text-xs font-semibold text-slate-700 mb-1">Payment Terms</label>
                        <select
                            v-model="form.payment_terms"
                            class="w-full px-3 py-2 bg-white border border-slate-200 rounded-lg text-xs font-medium text-slate-800 focus:border-indigo-500 focus:ring-2 focus:ring-indigo-500/20 focus:outline-none"
                        >
                            <option v-for="term in paymentTermsOptions" :key="term.value" :value="term.value">
                                {{ term.label }}
                            </option>
                        </select>
                    </div>

                    <!-- PO Status -->
                    <div>
                        <label class="block text-xs font-semibold text-slate-700 mb-1">PO Status</label>
                        <select
                            v-model="form.status"
                            class="w-full px-3 py-2 bg-white border border-slate-200 rounded-lg text-xs font-semibold text-slate-800 focus:border-indigo-500 focus:ring-2 focus:ring-indigo-500/20 focus:outline-none"
                        >
                            <option value="ordered">SUBMITTED (Ordered)</option>
                            <option value="draft">DRAFT</option>
                        </select>
                    </div>
                </div>

                <!-- Supplier Selector Row -->
                <div class="mt-4 pt-4 border-t border-slate-100 grid grid-cols-1 lg:grid-cols-12 gap-4 items-end">
                    <div class="lg:col-span-5">
                        <div class="flex items-center justify-between mb-1">
                            <label class="text-xs font-semibold text-slate-700">
                                Supplier / Vendor <span class="text-rose-500">*</span>
                            </label>
                            <button
                                type="button"
                                @click="openQuickSupplierModal('')"
                                class="text-[11px] font-semibold text-indigo-600 hover:text-indigo-800 cursor-pointer"
                            >
                                + Add New Supplier
                            </button>
                        </div>
                        <SearchableSelect
                            v-model="form.supplier_id"
                            :options="supplierOptions"
                            placeholder="Search supplier by name, phone, or code..."
                            empty-text="No supplier found"
                            quick-add-label="Create new supplier"
                            @quick-add="openQuickSupplierModal"
                            @advance="({ shiftKey, sourceEl }) => advanceToNextColumn(sourceEl, shiftKey)"
                        />
                    </div>

                    <!-- Selected Supplier Summary Strip -->
                    <div class="lg:col-span-7">
                        <div
                            v-if="selectedSupplier"
                            class="grid grid-cols-2 sm:grid-cols-4 gap-3 px-3.5 py-2 bg-slate-50 border border-slate-200 rounded-lg text-xs"
                        >
                            <div>
                                <div class="text-[10px] uppercase tracking-wider text-slate-400 font-semibold">Contact</div>
                                <div class="font-medium text-slate-800 truncate">
                                    {{ selectedSupplier.contact_name || selectedSupplier.name }}
                                </div>
                            </div>
                            <div>
                                <div class="text-[10px] uppercase tracking-wider text-slate-400 font-semibold">Phone</div>
                                <div class="font-mono text-slate-700 truncate">{{ selectedSupplier.phone || '—' }}</div>
                            </div>
                            <div>
                                <div class="text-[10px] uppercase tracking-wider text-slate-400 font-semibold">Orders</div>
                                <div class="font-mono text-slate-700">{{ selectedSupplier.orders_count || 0 }} POs</div>
                            </div>
                            <div>
                                <div class="text-[10px] uppercase tracking-wider text-slate-400 font-semibold">
                                    Current Payable
                                </div>
                                <div
                                    class="font-mono font-bold tabular-nums"
                                    :class="
                                        Number(selectedSupplier.payable_balance || 0) > 0
                                            ? 'text-rose-600'
                                            : 'text-emerald-700'
                                    "
                                >
                                    {{ fmtMoney(selectedSupplier.payable_balance || 0) }}
                                </div>
                            </div>
                        </div>
                        <div
                            v-else
                            class="px-3.5 py-2.5 bg-slate-50 border border-dashed border-slate-200 rounded-lg text-xs text-slate-400"
                        >
                            Select a supplier to view contact details and live accounts payable balance, or click
                            <button
                                type="button"
                                @click="openQuickSupplierModal('')"
                                class="text-indigo-600 font-semibold hover:underline cursor-pointer"
                            >
                                + Add New Supplier
                            </button>
                            .
                        </div>
                    </div>
                </div>
            </section>

            <!-- SECTION 2: SMART PRODUCT ENTRY & LIVE STOCK REFERENCE -->
            <section class="bg-white border border-slate-200 rounded-xl p-5 space-y-4">
                <div class="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2">
                    <div>
                        <h2 class="text-xs font-bold uppercase tracking-wider text-slate-500">
                            Product Entry & Barcode Scanner
                        </h2>
                    </div>
                    <div class="flex flex-wrap items-center gap-2">
                        <button
                            type="button"
                            @click="openF3Modal(barcodeInput.trim())"
                            class="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-indigo-700 bg-indigo-50 border border-indigo-200 rounded-lg hover:bg-indigo-100 transition-colors cursor-pointer"
                        >
                            <svg class="w-3.5 h-3.5" fill="none" viewBox="0 0 24 24" stroke="currentColor" stroke-width="2">
                                <path
                                    stroke-linecap="round"
                                    stroke-linejoin="round"
                                    d="M21 21l-5.197-5.197m0 0A7.5 7.5 0 105.196 5.196a7.5 7.5 0 0010.607 10.607z"
                                />
                            </svg>
                            Search Products
                            <kbd
                                class="ml-0.5 px-1.5 py-0.5 text-[10px] font-mono font-bold bg-white border border-indigo-200 rounded text-indigo-700"
                            >
                                F3
                            </kbd>
                        </button>
                        <button
                            type="button"
                            @click="isCameraModalOpen = true"
                            class="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-slate-700 bg-white border border-slate-200 rounded-lg hover:bg-slate-50 transition-colors cursor-pointer"
                            title="Scan Barcode via Camera"
                        >
                            <svg class="w-3.5 h-3.5" fill="none" viewBox="0 0 24 24" stroke="currentColor" stroke-width="1.75">
                                <path
                                    stroke-linecap="round"
                                    stroke-linejoin="round"
                                    d="M3.75 4.875c0-.621.504-1.125 1.125-1.125h4.5c.621 0 1.125.504 1.125 1.125v4.5c0 .621-.504 1.125-1.125 1.125h-4.5A1.125 1.125 0 013.75 9.375v-4.5zM3.75 14.625c0-.621.504-1.125 1.125-1.125h4.5c.621 0 1.125.504 1.125 1.125v4.5c0 .621-.504 1.125-1.125 1.125h-4.5a1.125 1.125 0 01-1.125-1.125v-4.5zM13.5 4.875c0-.621.504-1.125 1.125-1.125h4.5c.621 0 1.125.504 1.125 1.125v4.5c0 .621-.504 1.125-1.125 1.125h-4.5A1.125 1.125 0 0113.5 9.375v-4.5z"
                                />
                            </svg>
                            Camera Scan
                        </button>
                    </div>
                </div>

                <!-- Filters & Quick Barcode Row -->
                <div class="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-12 gap-3">
                    <div class="lg:col-span-3">
                        <label class="block text-[11px] font-semibold text-slate-500 mb-1">Category Filter</label>
                        <select
                            v-model="selectedCategory"
                            class="w-full px-2.5 py-2 bg-slate-50 border border-slate-200 rounded-lg text-xs text-slate-700 focus:bg-white focus:border-indigo-500 focus:outline-none"
                        >
                            <option value="">All Categories</option>
                            <option v-for="cat in categories" :key="cat.id" :value="cat.id">
                                {{ cat.name }}
                            </option>
                        </select>
                    </div>

                    <div class="lg:col-span-3">
                        <label class="block text-[11px] font-semibold text-slate-500 mb-1">Brand Filter</label>
                        <select
                            v-model="selectedBrand"
                            class="w-full px-2.5 py-2 bg-slate-50 border border-slate-200 rounded-lg text-xs text-slate-700 focus:bg-white focus:border-indigo-500 focus:outline-none"
                        >
                            <option value="">All Brands</option>
                            <option v-for="br in brands" :key="br.id" :value="br.id">
                                {{ br.name }}
                            </option>
                        </select>
                    </div>

                    <div class="sm:col-span-2 lg:col-span-6">
                        <label class="block text-[11px] font-semibold text-slate-500 mb-1">
                            Scan Barcode / SKU or Type & Press Enter
                        </label>
                        <div class="relative flex items-center">
                            <input
                                ref="barcodeInputRef"
                                v-model="barcodeInput"
                                type="text"
                                data-enter-custom="true"
                                placeholder="Scan manufacturer/in-house barcode, SKU, or press F3 to search..."
                                @keydown.enter.prevent="handleBarcodeEnter"
                                class="w-full pl-3 pr-24 py-2 bg-white border border-slate-200 rounded-lg text-xs font-mono text-slate-800 placeholder-slate-400 focus:border-indigo-500 focus:ring-2 focus:ring-indigo-500/20 focus:outline-none"
                            />
                            <button
                                type="button"
                                @click="openF3Modal(barcodeInput.trim())"
                                class="absolute right-1.5 px-2.5 py-1 text-[11px] font-semibold text-slate-600 bg-slate-100 hover:bg-slate-200 rounded-md cursor-pointer"
                            >
                                Find
                            </button>
                        </div>
                    </div>
                </div>

                <!-- Product Entry Fields Row -->
                <div class="grid grid-cols-2 sm:grid-cols-4 lg:grid-cols-12 gap-3 pt-2 border-t border-slate-100 items-start">
                    <!-- Select Product -->
                    <div class="col-span-2 sm:col-span-4 lg:col-span-3">
                        <label class="block text-[11px] font-semibold text-slate-700 mb-1">
                            Select Product <span class="text-rose-500">*</span>
                        </label>
                        <SearchableSelect
                            ref="productSelectRef"
                            :model-value="selectedProductId"
                            :options="productSelectOptions"
                            placeholder="Choose product..."
                            empty-text="No matching product"
                            @change="handleProductDropdownSelect"
                            @advance="({ shiftKey, sourceEl }) => advanceToNextColumn(sourceEl, shiftKey)"
                        />
                    </div>

                    <!-- Unit -->
                    <div class="col-span-1 lg:col-span-1">
                        <label class="block text-[11px] font-semibold text-slate-700 mb-1">Unit</label>
                        <input
                            v-model="entryUnit"
                            type="text"
                            data-entry-field="true"
                            class="w-full px-2.5 py-2 bg-slate-50 border border-slate-200 rounded-lg text-xs font-mono text-slate-700 focus:bg-white focus:border-indigo-500 focus:outline-none"
                        />
                    </div>

                    <!-- Buy Qty -->
                    <div class="col-span-1 lg:col-span-1">
                        <label class="block text-[11px] font-semibold text-slate-700 mb-1">
                            Buy Qty <span class="text-rose-500">*</span>
                        </label>
                        <input
                            ref="buyQtyInputRef"
                            v-model.number="entryQty"
                            type="number"
                            min="0.01"
                            step="any"
                            data-entry-field="true"
                            class="w-full px-2.5 py-2 bg-white border border-slate-200 rounded-lg text-xs font-mono tabular-nums font-semibold text-slate-900 focus:border-indigo-500 focus:ring-2 focus:ring-indigo-500/20 focus:outline-none"
                        />
                    </div>

                    <!-- Unit Cost -->
                    <div class="col-span-1 lg:col-span-2">
                        <label class="block text-[11px] font-semibold text-slate-700 mb-1">
                            Unit Cost ({{ currencySymbol }}) <span class="text-rose-500">*</span>
                        </label>
                        <input
                            v-model.number="entryUnitCost"
                            type="number"
                            min="0"
                            step="0.01"
                            data-entry-field="true"
                            class="w-full px-2.5 py-2 bg-white border border-slate-200 rounded-lg text-xs font-mono tabular-nums text-slate-900 focus:border-indigo-500 focus:ring-2 focus:ring-indigo-500/20 focus:outline-none"
                        />
                    </div>

                    <!-- Discount -->
                    <div class="col-span-1 lg:col-span-1">
                        <label class="block text-[11px] font-semibold text-slate-700 mb-1">Disc ({{ currencySymbol }})</label>
                        <input
                            v-model.number="entryDiscount"
                            type="number"
                            min="0"
                            step="0.01"
                            data-entry-field="true"
                            class="w-full px-2.5 py-2 bg-white border border-slate-200 rounded-lg text-xs font-mono tabular-nums text-slate-900 focus:border-indigo-500 focus:outline-none"
                        />
                    </div>

                    <!-- Sales VAT % (Saved to Product DB for Sales only) -->
                    <div class="col-span-1 lg:col-span-1">
                        <label
                            class="block text-[11px] font-semibold text-slate-700 mb-1"
                            title="Saved to database for Product Sales & Govt VAT calculation only (not added to vendor PO total)"
                        >
                            Sales VAT %
                        </label>
                        <input
                            v-model.number="entryTaxPercent"
                            type="number"
                            min="0"
                            max="100"
                            step="0.01"
                            data-entry-field="true"
                            class="w-full px-2.5 py-2 bg-white border border-slate-200 rounded-lg text-xs font-mono tabular-nums text-slate-900 focus:border-indigo-500 focus:outline-none"
                        />
                    </div>

                    <!-- Selling Price + Live GP% / Incl. Selling -->
                    <div class="col-span-1 lg:col-span-2">
                        <label class="block text-[11px] font-semibold text-slate-700 mb-1">
                            Selling Price ({{ currencySymbol }})
                        </label>
                        <input
                            v-model.number="entryUnitSellingPrice"
                            type="number"
                            min="0"
                            step="0.01"
                            data-entry-field="true"
                            class="w-full px-2.5 py-2 bg-white border border-slate-200 rounded-lg text-xs font-mono tabular-nums text-slate-900 focus:border-indigo-500 focus:outline-none"
                        />
                        <div class="mt-1 flex items-center justify-between text-[10px] font-mono tabular-nums text-slate-500">
                            <span
                                :class="
                                    entryLivePreview.gpPercent < 0
                                        ? 'text-rose-600 font-semibold'
                                        : 'text-emerald-700 font-semibold'
                                "
                            >
                                GP {{ entryLivePreview.gpPercent.toFixed(1) }}%
                            </span>
                            <span>Incl. {{ fmtMoney(entryLivePreview.inclSelling) }}</span>
                        </div>
                    </div>

                    <!-- Add Item Button -->
                    <div class="col-span-2 sm:col-span-4 lg:col-span-1 flex flex-col justify-end pt-5">
                        <button
                            type="button"
                            @click="addEntryItemToGrid"
                            class="w-full inline-flex items-center justify-center gap-1 px-3 py-2 text-xs font-semibold text-white bg-slate-900 hover:bg-slate-800 rounded-lg transition-colors cursor-pointer"
                        >
                            + Add
                        </button>
                    </div>
                </div>

                <!-- Optional Item Note + Live Line Total Preview -->
                <div class="grid grid-cols-1 lg:grid-cols-12 gap-3 items-center">
                    <div class="lg:col-span-8">
                        <input
                            v-model="entryItemNote"
                            type="text"
                            data-enter-custom="true"
                            placeholder="Optional line item note — press Enter here to add item to PO grid (Shift+Enter for previous column)..."
                            @keydown="handleEntryNoteKeyDown"
                            class="w-full px-3 py-1.5 bg-slate-50 border border-slate-200 rounded-lg text-xs text-slate-700 placeholder-slate-400 focus:bg-white focus:border-indigo-500 focus:outline-none"
                        />
                    </div>
                    <div class="lg:col-span-4 flex items-center justify-end gap-3 text-xs text-slate-500">
                        <span>Entry Line Total:</span>
                        <span class="font-mono font-bold tabular-nums text-slate-900">
                            {{ fmtMoney(entryLivePreview.lineTotal) }}
                        </span>
                    </div>
                </div>

                <!-- Live Stock Reference Strip (Visible when product is selected) -->
                <div
                    v-if="selectedProductStockInfo"
                    class="flex flex-col md:flex-row md:items-center md:justify-between gap-3 px-4 py-3 bg-slate-50 border border-slate-200 rounded-lg"
                >
                    <div class="grid grid-cols-3 gap-6">
                        <div>
                            <div class="text-[10px] uppercase tracking-wider font-semibold text-slate-400">
                                {{ selectedProductStockInfo.warehouseName }} Stock
                            </div>
                            <div class="text-sm font-mono font-bold tabular-nums text-slate-900">
                                {{ selectedProductStockInfo.warehouseStock }}
                                <span class="text-[11px] font-normal text-slate-500">{{
                                    selectedProductStockInfo.unit
                                }}</span>
                            </div>
                        </div>
                        <div>
                            <div class="text-[10px] uppercase tracking-wider font-semibold text-slate-400">
                                Total Company Stock
                            </div>
                            <div class="text-sm font-mono font-bold tabular-nums text-slate-900">
                                {{ selectedProductStockInfo.totalStock }}
                                <span class="text-[11px] font-normal text-slate-500">{{
                                    selectedProductStockInfo.unit
                                }}</span>
                            </div>
                        </div>
                        <div>
                            <div class="text-[10px] uppercase tracking-wider font-semibold text-slate-400">
                                Expected Incoming (POs)
                            </div>
                            <div class="text-sm font-mono font-bold tabular-nums text-indigo-700">
                                +{{ selectedProductStockInfo.pendingOnOrder }}
                                <span class="text-[11px] font-normal text-slate-500">{{
                                    selectedProductStockInfo.unit
                                }}</span>
                            </div>
                        </div>
                    </div>
                    <p class="text-[11px] text-slate-500">
                        Reference only — creating a PO does not change physical stock until Goods Receipt (GRN).
                    </p>
                </div>
            </section>

            <!-- SECTION 3: EDITABLE PURCHASE ORDER ITEMS GRID -->
            <section class="bg-white border border-slate-200 rounded-xl overflow-hidden">
                <div class="px-5 py-3.5 border-b border-slate-200 flex items-center justify-between">
                    <h2 class="text-xs font-bold uppercase tracking-wider text-slate-500">
                        Purchase Order Line Items ({{ poItems.length }})
                    </h2>
                    <span v-if="poItems.length > 0" class="text-[11px] text-slate-400">
                        Edit Qty, Cost, Discount, VAT %, or Selling Price inline — totals recalculate live
                    </span>
                </div>

                <div class="overflow-x-auto">
                    <table class="min-w-full divide-y divide-slate-200 text-xs">
                        <thead class="bg-slate-50 text-[11px] font-semibold uppercase tracking-wider text-slate-500">
                            <tr>
                                <th class="px-3 py-2.5 text-left w-10">#</th>
                                <th class="px-3 py-2.5 text-left min-w-[120px]">Barcode / SKU</th>
                                <th class="px-3 py-2.5 text-left min-w-[200px]">Item / Size SL / Style</th>
                                <th class="px-3 py-2.5 text-left w-16">Unit</th>
                                <th class="px-3 py-2.5 text-right w-24">Buy Qty</th>
                                <th class="px-3 py-2.5 text-right w-28">Unit Cost ({{ currencySymbol }})</th>
                                <th class="px-3 py-2.5 text-right w-24">Disc ({{ currencySymbol }})</th>
                                <th
                                    class="px-3 py-2.5 text-right w-24"
                                    title="Saved to database for Product Sales & Govt VAT calculation only (not added to vendor PO total)"
                                >
                                    Sales VAT %
                                </th>
                                <th class="px-3 py-2.5 text-right min-w-[110px]">Total Cost ({{ currencySymbol }})</th>
                                <th class="px-3 py-2.5 text-right w-20">GP %</th>
                                <th class="px-3 py-2.5 text-right w-28">Selling ({{ currencySymbol }})</th>
                                <th class="px-3 py-2.5 text-right min-w-[100px]">Incl. Selling</th>
                                <th class="px-3 py-2.5 text-center w-12">Act</th>
                            </tr>
                        </thead>

                        <tbody v-if="poItems.length > 0" class="divide-y divide-slate-100 bg-white">
                            <tr
                                v-for="(item, idx) in poItems"
                                :key="item.uid"
                                class="hover:bg-slate-50/70 transition-colors"
                            >
                                <td class="px-3 py-2.5 font-mono text-slate-400">{{ idx + 1 }}</td>
                                <td class="px-3 py-2.5">
                                    <div class="font-mono text-[11px] text-slate-700">{{ item.barcode || '—' }}</div>
                                    <div class="font-mono text-[10px] text-slate-400">{{ item.sku }}</div>
                                </td>
                                <td class="px-3 py-2.5">
                                    <div class="font-semibold text-slate-900">
                                        {{ item.name }}<span v-if="item.size_style" class="text-slate-500 font-normal"> / {{ item.size_style }}</span>
                                    </div>
                                    <input
                                        v-model="item.item_note"
                                        type="text"
                                        placeholder="Add item note..."
                                        class="mt-1 w-full px-2 py-0.5 bg-transparent border border-transparent hover:border-slate-200 focus:bg-white focus:border-indigo-400 rounded text-[11px] text-slate-600 focus:outline-none"
                                    />
                                </td>
                                <td class="px-3 py-2.5 font-mono text-slate-600">{{ item.unit }}</td>
                                <td class="px-2 py-2 text-right">
                                    <input
                                        v-model.number="item.quantity"
                                        type="number"
                                        min="0.01"
                                        step="any"
                                        class="w-20 px-2 py-1 text-right bg-white border border-slate-200 rounded font-mono tabular-nums text-slate-900 focus:border-indigo-500 focus:outline-none"
                                    />
                                </td>
                                <td class="px-2 py-2 text-right">
                                    <input
                                        v-model.number="item.unit_cost"
                                        type="number"
                                        min="0"
                                        step="0.01"
                                        class="w-24 px-2 py-1 text-right bg-white border border-slate-200 rounded font-mono tabular-nums text-slate-900 focus:border-indigo-500 focus:outline-none"
                                    />
                                </td>
                                <td class="px-2 py-2 text-right">
                                    <input
                                        v-model.number="item.discount"
                                        type="number"
                                        min="0"
                                        step="0.01"
                                        class="w-20 px-2 py-1 text-right bg-white border border-slate-200 rounded font-mono tabular-nums text-slate-900 focus:border-indigo-500 focus:outline-none"
                                    />
                                </td>
                                <td class="px-2 py-2 text-right">
                                    <input
                                        v-model.number="item.tax_percent"
                                        type="number"
                                        min="0"
                                        max="100"
                                        step="0.01"
                                        class="w-16 px-2 py-1 text-right bg-white border border-slate-200 rounded font-mono tabular-nums text-slate-900 focus:border-indigo-500 focus:outline-none"
                                    />
                                </td>
                                <td class="px-3 py-2.5 text-right font-mono font-bold tabular-nums text-slate-900">
                                    {{ fmtMoney(computeLineMetrics(item).lineTotal) }}
                                </td>
                                <td
                                    class="px-3 py-2.5 text-right font-mono font-semibold tabular-nums"
                                    :class="
                                        computeLineMetrics(item).gpPercent < 0
                                            ? 'text-rose-600'
                                            : computeLineMetrics(item).gpPercent < 10
                                              ? 'text-amber-600'
                                              : 'text-emerald-700'
                                    "
                                >
                                    {{ computeLineMetrics(item).gpPercent.toFixed(1) }}%
                                </td>
                                <td class="px-2 py-2 text-right">
                                    <input
                                        v-model.number="item.unit_selling_price"
                                        type="number"
                                        min="0"
                                        step="0.01"
                                        class="w-24 px-2 py-1 text-right bg-white border border-slate-200 rounded font-mono tabular-nums text-slate-900 focus:border-indigo-500 focus:outline-none"
                                    />
                                </td>
                                <td class="px-3 py-2.5 text-right font-mono tabular-nums text-slate-600">
                                    {{ fmtMoney(computeLineMetrics(item).inclusiveSellingPrice) }}
                                </td>
                                <td class="px-2 py-2.5 text-center">
                                    <button
                                        type="button"
                                        @click="removeGridItem(idx)"
                                        title="Remove item"
                                        class="p-1 text-slate-400 hover:text-rose-600 rounded transition-colors cursor-pointer"
                                    >
                                        <svg class="w-4 h-4" fill="none" viewBox="0 0 24 24" stroke="currentColor" stroke-width="1.75">
                                            <path
                                                stroke-linecap="round"
                                                stroke-linejoin="round"
                                                d="M14.74 9l-.346 9m-4.788 0L9.26 9m9.968-3.21c.342.052.682.107 1.022.166m-1.022-.165L18.16 19.673a2.25 2.25 0 01-2.244 2.077H8.084a2.25 2.25 0 01-2.244-2.077L4.772 5.79m14.456 0a48.108 48.108 0 00-3.478-.397m-12 .562c.34-.059.68-.114 1.022-.165m0 0a48.11 48.11 0 013.478-.397m7.5 0v-.916c0-1.18-.91-2.164-2.09-2.201a51.964 51.964 0 00-3.32 0c-1.18.037-2.09 1.022-2.09 2.201v.916m7.5 0a48.667 48.667 0 00-7.5 0"
                                            />
                                        </svg>
                                    </button>
                                </td>
                            </tr>
                        </tbody>

                        <tbody v-else>
                            <tr>
                                <td colspan="13" class="px-6 py-10 text-center">
                                    <p class="text-sm font-medium text-slate-600">No items added to this Purchase Order yet</p>
                                    <p class="text-xs text-slate-400 mt-1">
                                        Scan a barcode, select a product above, or press
                                        <kbd class="px-1.5 py-0.5 font-mono text-[10px] bg-slate-100 border border-slate-200 rounded">F3</kbd>
                                        to search the catalog.
                                    </p>
                                    <button
                                        type="button"
                                        @click="openF3Modal('')"
                                        class="mt-3 inline-flex items-center gap-1.5 px-3.5 py-1.5 text-xs font-semibold text-indigo-700 bg-indigo-50 border border-indigo-200 rounded-lg hover:bg-indigo-100 cursor-pointer"
                                    >
                                        Open Product Search (F3)
                                    </button>
                                </td>
                            </tr>
                        </tbody>

                        <tfoot v-if="poItems.length > 0" class="bg-slate-50 border-t border-slate-200 text-xs font-semibold">
                            <tr>
                                <td colspan="4" class="px-3 py-2.5 text-slate-600">Totals</td>
                                <td class="px-3 py-2.5 text-right font-mono tabular-nums text-slate-900">
                                    {{ summary.totalQty }}
                                </td>
                                <td class="px-3 py-2.5 text-right font-mono tabular-nums text-slate-500">
                                    {{ fmtMoney(summary.grossSubtotal) }}
                                </td>
                                <td class="px-3 py-2.5 text-right font-mono tabular-nums text-rose-600">
                                    -{{ fmtMoney(summary.totalLineDiscount) }}
                                </td>
                                <td class="px-3 py-2.5 text-right font-mono tabular-nums text-slate-400">
                                    —
                                </td>
                                <td class="px-3 py-2.5 text-right font-mono font-bold tabular-nums text-slate-900">
                                    {{ fmtMoney(summary.netTaxableSubtotal) }}
                                </td>
                                <td colspan="4"></td>
                            </tr>
                        </tfoot>
                    </table>
                </div>
            </section>

            <!-- SECTION 4: BOTTOM 2-COLUMN SPLIT (NOTES & PAYMENT LEFT / FINANCIAL SUMMARY RIGHT) -->
            <div class="grid grid-cols-1 lg:grid-cols-12 gap-5 items-start">
                <!-- Left Column: Notes, Quotation Reference & Optional Advance Payment -->
                <div class="lg:col-span-7 space-y-5">
                    <section class="bg-white border border-slate-200 rounded-xl p-5 space-y-4">
                        <h2 class="text-xs font-bold uppercase tracking-wider text-slate-500">
                            Notes & Quotation References
                        </h2>
                        <div>
                            <label class="block text-xs font-semibold text-slate-700 mb-1">
                                Supplier Ref / Quotation No.
                            </label>
                            <input
                                v-model="form.supplier_ref"
                                type="text"
                                placeholder="e.g., QTN-2026-884 or Proforma Invoice #"
                                class="w-full px-3 py-2 bg-white border border-slate-200 rounded-lg text-xs text-slate-800 placeholder-slate-400 focus:border-indigo-500 focus:ring-2 focus:ring-indigo-500/20 focus:outline-none"
                            />
                        </div>
                        <div>
                            <label class="block text-xs font-semibold text-slate-700 mb-1">
                                Order Remarks & Delivery Instructions
                            </label>
                            <textarea
                                v-model="form.notes"
                                rows="3"
                                placeholder="Delivery schedule, unloading requirements, warranty terms, or payment instructions..."
                                class="w-full px-3 py-2 bg-white border border-slate-200 rounded-lg text-xs text-slate-800 placeholder-slate-400 focus:border-indigo-500 focus:ring-2 focus:ring-indigo-500/20 focus:outline-none"
                            ></textarea>
                        </div>
                    </section>

                    <!-- Optional Advance / Initial Payment -->
                    <section class="bg-white border border-slate-200 rounded-xl p-5">
                        <div class="flex items-center justify-between mb-3">
                            <h2 class="text-xs font-bold uppercase tracking-wider text-slate-500">
                                Initial / Advance Payment (Optional)
                            </h2>
                            <span v-if="form.status === 'draft'" class="text-[11px] text-amber-600 font-medium">
                                Advance payments are recorded only when submitted (not on Drafts)
                            </span>
                        </div>
                        <div class="grid grid-cols-1 sm:grid-cols-3 gap-3">
                            <div>
                                <label class="block text-xs font-semibold text-slate-700 mb-1">
                                    Advance Paid ({{ currencySymbol }})
                                </label>
                                <input
                                    v-model.number="form.paid_amount"
                                    type="number"
                                    min="0"
                                    :max="summary.netAmount"
                                    step="0.01"
                                    :disabled="form.status === 'draft'"
                                    class="w-full px-3 py-2 bg-white border border-slate-200 rounded-lg text-xs font-mono tabular-nums text-slate-900 disabled:bg-slate-50 disabled:text-slate-400 focus:border-indigo-500 focus:outline-none"
                                />
                            </div>
                            <div>
                                <label class="block text-xs font-semibold text-slate-700 mb-1">Payment Account</label>
                                <select
                                    v-model="form.financial_account_id"
                                    :disabled="form.status === 'draft'"
                                    class="w-full px-3 py-2 bg-white border border-slate-200 rounded-lg text-xs text-slate-800 disabled:bg-slate-50 disabled:text-slate-400 focus:border-indigo-500 focus:outline-none"
                                >
                                    <option v-for="acc in financialAccounts" :key="acc.id" :value="acc.id">
                                        {{ acc.name }} ({{ fmtMoney(acc.current_balance) }})
                                    </option>
                                </select>
                            </div>
                            <div>
                                <label class="block text-xs font-semibold text-slate-700 mb-1">Payment Ref / TrxID</label>
                                <input
                                    v-model="form.payment_reference"
                                    type="text"
                                    :disabled="form.status === 'draft'"
                                    placeholder="Cheque / bKash / BEFTN ref"
                                    class="w-full px-3 py-2 bg-white border border-slate-200 rounded-lg text-xs font-mono text-slate-800 disabled:bg-slate-50 disabled:text-slate-400 focus:border-indigo-500 focus:outline-none"
                                />
                            </div>
                        </div>
                    </section>
                </div>

                <!-- Right Column: Financial Summary -->
                <section class="lg:col-span-5 bg-white border border-slate-200 rounded-xl p-5">
                    <h2 class="text-xs font-bold uppercase tracking-wider text-slate-500 mb-4">
                        Financial Calculations
                    </h2>

                    <div class="space-y-2.5 text-xs">
                        <div class="flex items-center justify-between text-slate-600">
                            <span>Gross Line Cost Subtotal</span>
                            <span class="font-mono font-semibold tabular-nums text-slate-900">
                                {{ fmtMoney(summary.grossSubtotal) }}
                            </span>
                        </div>

                        <div class="flex items-center justify-between text-slate-600">
                            <span>Total Item Line Discounts (-)</span>
                            <span class="font-mono font-semibold tabular-nums text-rose-600">
                                -{{ fmtMoney(summary.totalLineDiscount) }}
                            </span>
                        </div>

                        <div class="pt-2 border-t border-slate-100 space-y-2">
                            <div class="flex items-center justify-between gap-3">
                                <label class="text-slate-600">Freight / Shipping Cost (+)</label>
                                <input
                                    v-model.number="form.shipping_cost"
                                    type="number"
                                    min="0"
                                    step="0.01"
                                    class="w-32 px-2.5 py-1.5 text-right bg-white border border-slate-200 rounded-lg font-mono tabular-nums text-slate-900 focus:border-indigo-500 focus:outline-none"
                                />
                            </div>

                            <div class="flex items-center justify-between gap-3">
                                <label class="text-slate-600">Other Costs (+)</label>
                                <input
                                    v-model.number="form.other_cost"
                                    type="number"
                                    min="0"
                                    step="0.01"
                                    class="w-32 px-2.5 py-1.5 text-right bg-white border border-slate-200 rounded-lg font-mono tabular-nums text-slate-900 focus:border-indigo-500 focus:outline-none"
                                />
                            </div>

                            <div class="flex items-center justify-between gap-3">
                                <label class="text-slate-600">Order Header Discount (-)</label>
                                <input
                                    v-model.number="form.header_discount"
                                    type="number"
                                    min="0"
                                    step="0.01"
                                    class="w-32 px-2.5 py-1.5 text-right bg-white border border-slate-200 rounded-lg font-mono tabular-nums text-rose-600 focus:border-indigo-500 focus:outline-none"
                                />
                            </div>
                        </div>

                        <!-- Net PO Amount Total -->
                        <div class="mt-4 pt-3.5 border-t border-slate-200 flex items-center justify-between">
                            <div>
                                <div class="text-xs font-bold uppercase tracking-wider text-slate-900">
                                    Net PO Amount (BDT)
                                </div>
                                <div class="text-[11px] text-slate-400">
                                    {{ poItems.length }} line items · {{ summary.totalQty }} total units
                                </div>
                            </div>
                            <div class="text-xl font-mono font-extrabold tabular-nums text-slate-900">
                                {{ fmtMoney(summary.netAmount) }}
                            </div>
                        </div>

                        <div
                            v-if="summary.paidAmount > 0 && form.status !== 'draft'"
                            class="pt-2 border-t border-slate-100 flex items-center justify-between text-[11px]"
                        >
                            <span class="text-slate-500">
                                Advance Paid:
                                <strong class="font-mono text-emerald-700">{{ fmtMoney(summary.paidAmount) }}</strong>
                            </span>
                            <span class="text-slate-600">
                                Balance Payable:
                                <strong class="font-mono text-rose-600">{{ fmtMoney(summary.dueAmount) }}</strong>
                            </span>
                        </div>
                    </div>

                    <div class="mt-5 pt-4 border-t border-slate-100 flex items-center justify-end gap-2">
                        <button
                            type="button"
                            :disabled="form.processing"
                            @click="submitPurchaseOrder('draft')"
                            class="px-3.5 py-2 text-xs font-semibold text-slate-700 bg-slate-100 hover:bg-slate-200 rounded-lg transition-colors cursor-pointer"
                        >
                            Save Draft
                        </button>
                        <button
                            type="button"
                            :disabled="form.processing"
                            @click="submitPurchaseOrder('ordered')"
                            class="px-4 py-2 text-xs font-semibold text-white bg-indigo-600 hover:bg-indigo-700 rounded-lg transition-colors cursor-pointer"
                        >
                            {{ form.processing ? 'Submitting...' : 'Submit Purchase Order' }}
                        </button>
                    </div>
                </section>
            </div>
        </div>

        <!-- =================================================================== -->
        <!-- F3 PRODUCT SEARCH MODAL                                             -->
        <!-- =================================================================== -->
        <Modal :show="isF3ModalOpen" max-width="4xl" @close="closeF3Modal">
            <div class="p-5 space-y-4" @keydown="handleF3KeyDown">
                <div class="flex items-center justify-between border-b border-slate-200 pb-3">
                    <div>
                        <h3 class="text-sm font-bold text-slate-900">Product Catalog Search</h3>
                        <p class="text-[11px] text-slate-500 mt-0.5">
                            Use <kbd class="px-1 py-0.5 bg-slate-100 border border-slate-200 rounded font-mono">↑</kbd>
                            <kbd class="px-1 py-0.5 bg-slate-100 border border-slate-200 rounded font-mono">↓</kbd> to
                            navigate, <kbd class="px-1 py-0.5 bg-slate-100 border border-slate-200 rounded font-mono">Enter</kbd>
                            to select & jump to Buy Qty,
                            <kbd class="px-1 py-0.5 bg-slate-100 border border-slate-200 rounded font-mono">Esc</kbd> to close.
                        </p>
                    </div>
                    <button
                        type="button"
                        @click="closeF3Modal"
                        class="text-slate-400 hover:text-slate-700 text-sm font-semibold px-2 py-1 cursor-pointer"
                    >
                        ✕
                    </button>
                </div>

                <!-- Filters -->
                <div class="grid grid-cols-1 sm:grid-cols-12 gap-2.5">
                    <div class="sm:col-span-6">
                        <input
                            ref="f3SearchInputRef"
                            v-model="f3SearchQuery"
                            type="text"
                            placeholder="Search by product name, SKU, manufacturer/in-house barcode..."
                            class="w-full px-3 py-2 bg-white border border-slate-300 rounded-lg text-xs text-slate-900 focus:border-indigo-500 focus:ring-2 focus:ring-indigo-500/20 focus:outline-none"
                        />
                    </div>
                    <div class="sm:col-span-3">
                        <select
                            v-model="f3Category"
                            class="w-full px-2.5 py-2 bg-slate-50 border border-slate-200 rounded-lg text-xs text-slate-700 focus:bg-white focus:border-indigo-500 focus:outline-none"
                        >
                            <option value="">All Categories</option>
                            <option v-for="cat in categories" :key="cat.id" :value="cat.id">{{ cat.name }}</option>
                        </select>
                    </div>
                    <div class="sm:col-span-3">
                        <select
                            v-model="f3Brand"
                            class="w-full px-2.5 py-2 bg-slate-50 border border-slate-200 rounded-lg text-xs text-slate-700 focus:bg-white focus:border-indigo-500 focus:outline-none"
                        >
                            <option value="">All Brands</option>
                            <option v-for="br in brands" :key="br.id" :value="br.id">{{ br.name }}</option>
                        </select>
                    </div>
                </div>

                <!-- Product Results Table -->
                <div
                    ref="f3ListContainerRef"
                    class="max-h-[420px] overflow-y-auto border border-slate-200 rounded-lg divide-y divide-slate-100"
                >
                    <table class="min-w-full text-xs">
                        <thead class="bg-slate-50 sticky top-0 z-10 text-[11px] uppercase text-slate-500 font-semibold">
                            <tr>
                                <th class="px-3 py-2 text-left">Item / Size SL / Style</th>
                                <th class="px-3 py-2 text-left">SKU / Barcode</th>
                                <th class="px-3 py-2 text-right">WH Stock</th>
                                <th class="px-3 py-2 text-right">Total</th>
                                <th class="px-3 py-2 text-right">On-Order</th>
                                <th class="px-3 py-2 text-right">Cost ({{ currencySymbol }})</th>
                                <th class="px-3 py-2 text-right">Selling ({{ currencySymbol }})</th>
                            </tr>
                        </thead>
                        <tbody class="divide-y divide-slate-100">
                            <tr
                                v-for="(prod, idx) in f3FilteredProducts"
                                :key="prod.id"
                                :data-f3-idx="idx"
                                @mouseenter="f3HighlightedIndex = idx"
                                @click="selectF3Product(prod)"
                                class="cursor-pointer transition-colors"
                                :class="
                                    idx === f3HighlightedIndex
                                        ? 'bg-indigo-50 text-indigo-950'
                                        : 'bg-white hover:bg-slate-50 text-slate-800'
                                "
                            >
                                <td class="px-3 py-2">
                                    <div class="font-semibold">
                                        {{ prod.name }}<span v-if="prod.size_style" class="text-slate-500 font-normal"> / {{ prod.size_style }}</span>
                                    </div>
                                </td>
                                <td class="px-3 py-2 font-mono text-[11px]">
                                    <div>{{ prod.barcode || '—' }}</div>
                                    <div class="text-[10px] text-slate-400">{{ prod.sku }}</div>
                                </td>
                                <td class="px-3 py-2 text-right font-mono tabular-nums font-semibold">
                                    {{ getWarehouseStock(prod, form.warehouse_id) }}
                                </td>
                                <td class="px-3 py-2 text-right font-mono tabular-nums text-slate-600">
                                    {{ prod.total_stock ?? 0 }}
                                </td>
                                <td class="px-3 py-2 text-right font-mono tabular-nums text-indigo-700">
                                    {{ onOrderByProduct?.[String(prod.id)] || 0 }}
                                </td>
                                <td class="px-3 py-2 text-right font-mono tabular-nums font-semibold">
                                    {{ fmtNum(prod.cost_price) }}
                                </td>
                                <td class="px-3 py-2 text-right font-mono tabular-nums text-slate-700">
                                    {{ fmtNum(prod.selling_price) }}
                                </td>
                            </tr>
                            <tr v-if="f3FilteredProducts.length === 0">
                                <td colspan="7" class="px-4 py-8 text-center text-slate-400">
                                    No products matched your search criteria.
                                </td>
                            </tr>
                        </tbody>
                    </table>
                </div>
            </div>
        </Modal>

        <!-- =================================================================== -->
        <!-- QUICK ADD SUPPLIER MODAL                                            -->
        <!-- =================================================================== -->
        <Modal :show="isQuickSupplierModalOpen" max-width="lg" @close="isQuickSupplierModalOpen = false">
            <form @submit.prevent="submitQuickSupplier" @keydown="handleModalEnterKey" class="p-5 space-y-4">
                <div class="flex items-center justify-between border-b border-slate-200 pb-3">
                    <h3 class="text-sm font-bold text-slate-900">Quick Add Supplier</h3>
                    <button
                        type="button"
                        @click="isQuickSupplierModalOpen = false"
                        class="text-slate-400 hover:text-slate-700 text-sm cursor-pointer"
                    >
                        ✕
                    </button>
                </div>

                <div
                    v-if="quickSupplierError"
                    class="px-3 py-2 bg-rose-50 border border-rose-200 rounded-lg text-xs text-rose-700"
                >
                    {{ quickSupplierError }}
                </div>

                <div class="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    <div class="sm:col-span-2">
                        <label class="block text-xs font-semibold text-slate-700 mb-1">
                            Supplier / Company Name <span class="text-rose-500">*</span>
                        </label>
                        <input
                            v-model="quickSupplier.name"
                            type="text"
                            required
                            placeholder="e.g., Meghna Wholesale Distributors Ltd."
                            class="w-full px-3 py-2 bg-white border border-slate-200 rounded-lg text-xs text-slate-900 focus:border-indigo-500 focus:outline-none"
                        />
                    </div>
                    <div>
                        <label class="block text-xs font-semibold text-slate-700 mb-1">Short Code</label>
                        <input
                            v-model="quickSupplier.short_name"
                            type="text"
                            placeholder="e.g., MWD"
                            class="w-full px-3 py-2 bg-white border border-slate-200 rounded-lg text-xs font-mono uppercase text-slate-900 focus:border-indigo-500 focus:outline-none"
                        />
                    </div>
                    <div>
                        <label class="block text-xs font-semibold text-slate-700 mb-1">Contact Person</label>
                        <input
                            v-model="quickSupplier.contact_name"
                            type="text"
                            placeholder="Representative name"
                            class="w-full px-3 py-2 bg-white border border-slate-200 rounded-lg text-xs text-slate-900 focus:border-indigo-500 focus:outline-none"
                        />
                    </div>
                    <div>
                        <label class="block text-xs font-semibold text-slate-700 mb-1">Phone</label>
                        <input
                            v-model="quickSupplier.phone"
                            type="text"
                            placeholder="+880 1XXX-XXXXXX"
                            class="w-full px-3 py-2 bg-white border border-slate-200 rounded-lg text-xs font-mono text-slate-900 focus:border-indigo-500 focus:outline-none"
                        />
                    </div>
                    <div>
                        <label class="block text-xs font-semibold text-slate-700 mb-1">Email</label>
                        <input
                            v-model="quickSupplier.email"
                            type="email"
                            placeholder="orders@supplier.com"
                            class="w-full px-3 py-2 bg-white border border-slate-200 rounded-lg text-xs text-slate-900 focus:border-indigo-500 focus:outline-none"
                        />
                    </div>
                    <div>
                        <label class="block text-xs font-semibold text-slate-700 mb-1">BIN / VAT Reg No.</label>
                        <input
                            v-model="quickSupplier.tax_number"
                            type="text"
                            placeholder="13-digit BIN"
                            class="w-full px-3 py-2 bg-white border border-slate-200 rounded-lg text-xs font-mono text-slate-900 focus:border-indigo-500 focus:outline-none"
                        />
                    </div>
                    <div>
                        <label class="block text-xs font-semibold text-slate-700 mb-1">Default Terms</label>
                        <select
                            v-model="quickSupplier.payment_terms"
                            class="w-full px-3 py-2 bg-white border border-slate-200 rounded-lg text-xs text-slate-800 focus:border-indigo-500 focus:outline-none"
                        >
                            <option v-for="term in paymentTermsOptions" :key="term.value" :value="term.value">
                                {{ term.label }}
                            </option>
                        </select>
                    </div>
                    <div class="sm:col-span-2">
                        <label class="block text-xs font-semibold text-slate-700 mb-1">Address</label>
                        <input
                            v-model="quickSupplier.address"
                            type="text"
                            placeholder="Office or warehouse address"
                            class="w-full px-3 py-2 bg-white border border-slate-200 rounded-lg text-xs text-slate-900 focus:border-indigo-500 focus:outline-none"
                        />
                    </div>
                </div>

                <div class="flex items-center justify-end gap-2 pt-3 border-t border-slate-100">
                    <button
                        type="button"
                        @click="isQuickSupplierModalOpen = false"
                        class="px-3.5 py-2 text-xs font-semibold text-slate-600 bg-slate-100 hover:bg-slate-200 rounded-lg cursor-pointer"
                    >
                        Cancel
                    </button>
                    <button
                        type="submit"
                        :disabled="isCreatingSupplier"
                        class="px-4 py-2 text-xs font-semibold text-white bg-indigo-600 hover:bg-indigo-700 rounded-lg disabled:opacity-50 cursor-pointer"
                    >
                        {{ isCreatingSupplier ? 'Saving...' : 'Save & Select Supplier' }}
                    </button>
                </div>
            </form>
        </Modal>

        <!-- =================================================================== -->
        <!-- PRINT PURCHASE ORDER PREVIEW MODAL (A4 FORMATTED)                   -->
        <!-- =================================================================== -->
        <Modal :show="isPrintModalOpen" max-width="4xl" @close="isPrintModalOpen = false">
            <div class="p-6 bg-white">
                <div class="flex items-center justify-between pb-3 mb-4 border-b border-slate-200 print:hidden">
                    <h3 class="text-sm font-bold text-slate-900">Purchase Order Print Preview</h3>
                    <div class="flex items-center gap-2">
                        <button
                            type="button"
                            @click="printVoucher"
                            class="inline-flex items-center gap-1.5 px-3.5 py-1.5 text-xs font-semibold text-white bg-slate-900 hover:bg-slate-800 rounded-lg cursor-pointer"
                        >
                            Print Voucher
                        </button>
                        <button
                            type="button"
                            @click="isPrintModalOpen = false"
                            class="px-3 py-1.5 text-xs font-semibold text-slate-600 bg-slate-100 hover:bg-slate-200 rounded-lg cursor-pointer"
                        >
                            Close
                        </button>
                    </div>
                </div>

                <!-- Modern Executive Purchase Order Voucher Document -->
                <div class="bg-white border border-slate-200 border-t-4 border-t-slate-900 rounded-lg p-6 sm:p-8 space-y-6 text-xs text-slate-800">
                    <!-- Header -->
                    <div class="flex flex-col sm:flex-row sm:items-start sm:justify-between gap-4 pb-5 border-b border-slate-200">
                        <div class="flex items-start gap-3.5">
                            <div class="w-10 h-10 rounded-lg bg-slate-900 text-white flex items-center justify-center font-extrabold text-sm tracking-tight shrink-0">
                                {{
                                    (company.legal_name || company.name || 'RC')
                                        .split(/\s+/)
                                        .filter(Boolean)
                                        .slice(0, 2)
                                        .map((w) => w[0])
                                        .join('')
                                        .toUpperCase()
                                }}
                            </div>
                            <div>
                                <div class="text-lg font-extrabold tracking-tight text-slate-900 leading-snug">
                                    {{ company.legal_name || company.name }}
                                </div>
                                <div v-if="company.address" class="text-[11.5px] text-slate-600 mt-0.5 max-w-md">
                                    {{ company.address }}
                                </div>
                                <div class="text-[11px] text-slate-500 mt-1 flex flex-wrap items-center gap-x-2 gap-y-0.5">
                                    <span v-if="company.phone">Tel: {{ company.phone }}</span>
                                    <span v-if="company.phone && company.email" class="text-slate-300">·</span>
                                    <span v-if="company.email">{{ company.email }}</span>
                                    <span v-if="(company.phone || company.email) && company.bin_number" class="text-slate-300">·</span>
                                    <span v-if="company.bin_number" class="font-mono text-slate-700">BIN / VAT: {{ company.bin_number }}</span>
                                </div>
                            </div>
                        </div>

                        <div class="sm:text-right shrink-0">
                            <div class="text-[10.5px] font-bold uppercase tracking-[0.12em] text-slate-500">
                                Purchase Order Voucher
                            </div>
                            <div class="font-mono font-bold text-xl text-slate-900 tracking-tight mt-0.5">
                                {{ form.po_number }}
                            </div>
                            <div class="text-[11px] font-bold uppercase tracking-wider text-slate-700 mt-1">
                                {{ form.status }}
                            </div>
                        </div>
                    </div>

                    <!-- Party, Delivery & Order Details -->
                    <div class="grid grid-cols-1 sm:grid-cols-3 gap-4 bg-slate-50 border border-slate-200 rounded-lg p-4">
                        <div class="space-y-1">
                            <div class="text-[10px] font-bold uppercase tracking-wider text-slate-500 mb-1.5">
                                Vendor / Supplier
                            </div>
                            <div class="text-sm font-bold text-slate-900">{{ selectedSupplier?.name || 'Not Selected' }}</div>
                            <div v-if="selectedSupplier?.contact_name" class="text-[11px] text-slate-600">
                                Attn: {{ selectedSupplier.contact_name }}
                            </div>
                            <div v-if="selectedSupplier?.phone" class="font-mono text-[11px] text-slate-700">
                                {{ selectedSupplier.phone }}
                            </div>
                            <div v-if="selectedSupplier?.address" class="text-[11px] text-slate-500 pt-0.5">
                                {{ selectedSupplier.address }}
                            </div>
                        </div>

                        <div class="sm:border-l sm:border-slate-200 sm:pl-4 space-y-1">
                            <div class="text-[10px] font-bold uppercase tracking-wider text-slate-500 mb-1.5">
                                Ship / Deliver To
                            </div>
                            <div class="font-bold text-slate-900">{{ selectedWarehouse?.name || 'Main Warehouse' }}</div>
                            <div v-if="selectedWarehouse?.location" class="text-[11px] text-slate-600">
                                {{ selectedWarehouse.location }}
                            </div>
                            <div v-if="form.supplier_ref" class="flex justify-between text-[11.5px] pt-1">
                                <span class="text-slate-500">Supplier Ref</span>
                                <span class="font-mono font-semibold text-slate-900">{{ form.supplier_ref }}</span>
                            </div>
                        </div>

                        <div class="sm:border-l sm:border-slate-200 sm:pl-4 space-y-1">
                            <div class="text-[10px] font-bold uppercase tracking-wider text-slate-500 mb-1.5">
                                Order Schedule
                            </div>
                            <div class="flex justify-between text-[11.5px]">
                                <span class="text-slate-500">Order Date</span>
                                <span class="font-mono font-semibold text-slate-900">{{ form.order_date }}</span>
                            </div>
                            <div class="flex justify-between text-[11.5px]">
                                <span class="text-slate-500">Expected Delivery</span>
                                <span class="font-mono font-semibold text-slate-900">{{ form.expected_date || '—' }}</span>
                            </div>
                            <div class="flex justify-between text-[11.5px]">
                                <span class="text-slate-500">Payment Terms</span>
                                <span class="font-semibold text-slate-900">{{ paymentTermsLabel }}</span>
                            </div>
                        </div>
                    </div>

                    <!-- Itemized Lines Table -->
                    <div class="overflow-x-auto border border-slate-200 rounded-lg">
                        <table class="min-w-full divide-y divide-slate-200 text-xs">
                            <thead class="bg-slate-900 text-[10.5px] uppercase tracking-wider text-slate-100">
                                <tr>
                                    <th class="px-3 py-2.5 text-left w-10">#</th>
                                    <th class="px-3 py-2.5 text-left">Item / Size SL / Style</th>
                                    <th class="px-3 py-2.5 text-left">Barcode / SKU</th>
                                    <th class="px-3 py-2.5 text-right">Qty</th>
                                    <th class="px-3 py-2.5 text-right">Unit Cost</th>
                                    <th class="px-3 py-2.5 text-right">Disc</th>
                                    <th class="px-3 py-2.5 text-right">Line Total</th>
                                </tr>
                            </thead>
                            <tbody class="divide-y divide-slate-100 bg-white">
                                <tr v-for="(item, idx) in poItems" :key="item.uid" class="even:bg-slate-50/70">
                                    <td class="px-3 py-2.5 font-mono text-slate-400">{{ idx + 1 }}</td>
                                    <td class="px-3 py-2.5">
                                        <div class="font-semibold text-slate-900">
                                            {{ item.name }}<span v-if="item.size_style" class="text-slate-500 font-normal"> / {{ item.size_style }}</span>
                                        </div>
                                        <div v-if="item.item_note" class="text-[10px] text-slate-500 mt-0.5">
                                            {{ item.item_note }}
                                        </div>
                                    </td>
                                    <td class="px-3 py-2.5 font-mono text-[11px] text-slate-500">
                                        {{ item.barcode || item.sku || '—' }}
                                    </td>
                                    <td class="px-3 py-2.5 text-right font-mono tabular-nums text-slate-800 whitespace-nowrap">
                                        {{ item.quantity }} <span class="text-[10px] text-slate-500">{{ item.unit }}</span>
                                    </td>
                                    <td class="px-3 py-2.5 text-right font-mono tabular-nums text-slate-800 whitespace-nowrap">
                                        {{ fmtMoney(item.unit_cost) }}
                                    </td>
                                    <td class="px-3 py-2.5 text-right font-mono tabular-nums text-slate-500 whitespace-nowrap">
                                        {{ Number(item.discount || 0) > 0 ? `-${fmtMoney(item.discount)}` : '—' }}
                                    </td>
                                    <td class="px-3 py-2.5 text-right font-mono font-bold tabular-nums text-slate-900 whitespace-nowrap">
                                        {{ fmtMoney(computeLineMetrics(item).lineTotal) }}
                                    </td>
                                </tr>
                            </tbody>
                            <tfoot class="bg-slate-50 border-t border-slate-200 text-[11px] text-slate-600">
                                <tr>
                                    <td colspan="3" class="px-3 py-2 font-medium">
                                        Total Items: <strong class="text-slate-900">{{ poItems.length }}</strong>
                                    </td>
                                    <td class="px-3 py-2 text-right font-mono font-bold text-slate-900 tabular-nums">
                                        {{ poItems.reduce((s, r) => s + Number(r.quantity || 0), 0) }}
                                    </td>
                                    <td colspan="3"></td>
                                </tr>
                            </tfoot>
                        </table>
                    </div>

                    <!-- Bottom Split -->
                    <div class="grid grid-cols-1 sm:grid-cols-12 gap-6 items-start">
                        <div class="sm:col-span-6 space-y-3.5">
                            <div class="p-3.5 bg-slate-50 border border-slate-200 rounded-lg">
                                <div class="text-[10px] font-bold uppercase tracking-wider text-slate-500 mb-1">
                                    Net PO Amount in Words
                                </div>
                                <div class="text-xs font-semibold text-slate-900 leading-relaxed">
                                    {{ amountToWords(summary.netAmount) }}
                                </div>
                            </div>

                            <div class="text-[11.5px] text-slate-600">
                                <div class="font-bold uppercase tracking-wider text-slate-500 text-[10px] mb-1">
                                    Remarks & Delivery Instructions
                                </div>
                                <p class="whitespace-pre-line">{{ form.notes || 'No special remarks.' }}</p>
                            </div>
                        </div>

                        <div class="sm:col-span-6 border border-slate-200 rounded-lg overflow-hidden bg-white">
                            <div class="divide-y divide-slate-100 text-xs">
                                <div class="flex justify-between px-3.5 py-2 text-slate-600">
                                    <span>Gross Subtotal</span>
                                    <span class="font-mono tabular-nums text-slate-900">{{ fmtMoney(summary.grossSubtotal) }}</span>
                                </div>
                                <div v-if="summary.totalLineDiscount > 0" class="flex justify-between px-3.5 py-2 text-slate-600">
                                    <span>Line Discounts (-)</span>
                                    <span class="font-mono tabular-nums text-rose-700">-{{ fmtMoney(summary.totalLineDiscount) }}</span>
                                </div>
                                <div v-if="summary.shippingCost > 0" class="flex justify-between px-3.5 py-2 text-slate-600">
                                    <span>Freight / Shipping (+)</span>
                                    <span class="font-mono tabular-nums text-slate-900">+{{ fmtMoney(summary.shippingCost) }}</span>
                                </div>
                                <div v-if="summary.otherCost > 0" class="flex justify-between px-3.5 py-2 text-slate-600">
                                    <span>Other Costs (+)</span>
                                    <span class="font-mono tabular-nums text-slate-900">+{{ fmtMoney(summary.otherCost) }}</span>
                                </div>
                                <div v-if="summary.headerDiscount > 0" class="flex justify-between px-3.5 py-2 text-slate-600">
                                    <span>Header Discount (-)</span>
                                    <span class="font-mono tabular-nums text-rose-700">-{{ fmtMoney(summary.headerDiscount) }}</span>
                                </div>
                                <div class="flex justify-between px-3.5 py-2.5 bg-slate-50 font-bold text-slate-900 border-t border-slate-200">
                                    <span>Net PO Total</span>
                                    <span class="font-mono tabular-nums">{{ fmtMoney(summary.netAmount) }}</span>
                                </div>
                                <template v-if="selectedSupplier">
                                    <div class="flex justify-between px-3.5 py-2 bg-amber-50/70 text-amber-900 font-semibold">
                                        <span>Supplier Previous Due (+)</span>
                                        <span class="font-mono tabular-nums">{{ fmtMoney(selectedSupplier.payable_balance || 0) }}</span>
                                    </div>
                                    <div class="flex items-center justify-between px-3.5 py-3 bg-rose-50 border-t-2 border-rose-200 text-rose-700">
                                        <span class="font-extrabold text-xs">Projected Total Payable</span>
                                        <span class="font-mono font-extrabold text-base tabular-nums">
                                            {{ fmtMoney(Number(summary.netAmount || 0) + Number(selectedSupplier.payable_balance || 0)) }}
                                        </span>
                                    </div>
                                </template>
                            </div>
                        </div>
                    </div>

                    <div class="grid grid-cols-3 gap-8 pt-12 text-center text-[11px] font-semibold text-slate-600">
                        <div class="border-t border-slate-400 pt-2">Prepared By</div>
                        <div class="border-t border-slate-400 pt-2">Authorized Approval</div>
                        <div class="border-t border-slate-400 pt-2">Supplier Acceptance</div>
                    </div>

                    <div class="pt-3 border-t border-slate-200 flex items-center justify-between text-[10.5px] text-slate-500">
                        <span>Thank you for doing business with {{ company.legal_name || company.name }}.</span>
                        <span class="font-mono">{{ form.po_number }}</span>
                    </div>
                </div>
            </div>
        </Modal>

        <!-- Barcode Camera Scanner Modal -->
        <BarcodeCameraModal
            :show="isCameraModalOpen"
            @close="isCameraModalOpen = false"
            @detected="
                (code) => {
                    isCameraModalOpen = false;
                    handleHardwareOrCameraScan(code);
                }
            "
        />
    </AppLayout>
</template>
