<script setup>
import { ref, computed, watch, nextTick, onMounted, onBeforeUnmount } from 'vue';
import { Head, Link, router } from '@inertiajs/vue3';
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
    purchaseOrders: { type: Array, default: () => [] },
    financialAccounts: { type: Array, default: () => [] },
    defaultWarehouseId: { type: [Number, String, null], default: null },
    todayDate: { type: String, default: '' },
    defaultDueDate: { type: String, default: '' },
    nextVoucherNo: { type: String, default: '' },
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
    printToken: { type: String, default: '' },
});

const { scheduleCloudSync } = useCloudSync();

// Reactive local lists so quick-added suppliers & updated voucher numbers reflect immediately
const localSuppliers = ref([...(props.suppliers || [])]);
watch(
    () => props.suppliers,
    (val) => {
        if (Array.isArray(val)) localSuppliers.value = [...val];
    }
);

const workspaceRef = ref(null);
const barcodeInputRef = ref(null);
const challanInputRef = ref(null);

// Core Invoice State
const voucherNo = ref(props.nextVoucherNo || `PV-${new Date().getFullYear()}-0001`);
const purchaseStatus = ref('DRAFT'); // 'DRAFT' | 'POSTED'
const purchaseType = ref('DIRECT'); // 'DIRECT' | 'AGAINST_PO'
const purchaseDate = ref(props.todayDate || new Date().toISOString().slice(0, 10));
const dueDate = ref(props.defaultDueDate || '');
const supplierChallanNo = ref('');
const selectedSupplierId = ref('');
const warehouseId = ref(props.defaultWarehouseId || props.warehouses?.[0]?.id || '');
const selectedPoId = ref('');
const loadedPoNumber = ref('');
const grnReference = ref('');
const notes = ref('');

// PO Import Search State
const poSearchQuery = ref('');

// Catalog Filter & Scan State
const barcodeScanInput = ref('');
const productSearchTerm = ref('');
const selectedCategoryId = ref('');
const selectedBrandId = ref('');
const showCatalogPicker = ref(true);

// Line Items
const lineItems = ref([]);

// Financial & Payment State
const shippingCost = ref(0);
const otherCost = ref(0);
const paymentMethod = ref('CREDIT'); // 'CREDIT' | 'CASH' | 'BANK' | 'CARD' | 'MFS'
const amountPaid = ref(0);
const defaultAccount = computed(
    () => (props.financialAccounts || []).find((a) => a.is_default) || props.financialAccounts?.[0] || null
);
const financialAccountId = ref(defaultAccount.value?.id || '');
const bankName = ref('');
const bankAccountNo = ref('');
const cardLast4 = ref('');
const mfsProvider = ref('bKash');
const mfsTrxId = ref('');

// UI State
const isSaving = ref(false);
const isDirty = ref(false);
const feedbackBanner = ref(null); // { type: 'error' | 'success' | 'info', message: string }
let feedbackTimer = null;

function showFeedback(type, message, durationMs = 5500) {
    feedbackBanner.value = { type, message };
    if (feedbackTimer) clearTimeout(feedbackTimer);
    if (durationMs > 0) {
        feedbackTimer = setTimeout(() => {
            feedbackBanner.value = null;
        }, durationMs);
    }
}

// Formatting Helpers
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

    if (target.tagName === 'INPUT' || target.tagName === 'SELECT') {
        e.preventDefault();
        advanceToNextColumn(target, e.shiftKey, workspaceRef.value);
    }
}

const savePostBtnRef = ref(null);

function handleOtherFeesKeyDown(e) {
    const isEnter = e.key === 'Enter' || e.code === 'NumpadEnter';
    const isTab = e.key === 'Tab';
    if (!isEnter && !isTab) return;

    if (e.shiftKey) {
        if (isEnter) {
            e.preventDefault();
            advanceToNextColumn(e.target, true, workspaceRef.value);
        }
        return;
    }

    if (savePostBtnRef.value && !savePostBtnRef.value.disabled) {
        e.preventDefault();
        savePostBtnRef.value.focus();
    }
}

function handleModalEnterKey(e) {
    if (e.key !== 'Enter' && e.code !== 'NumpadEnter') return;
    const target = e.target;
    if (!target || target.tagName === 'TEXTAREA' || target.tagName === 'BUTTON') return;
    if (target.tagName === 'INPUT' || target.tagName === 'SELECT') {
        const moved = advanceToNextColumn(target, e.shiftKey, e.currentTarget);
        if (moved) e.preventDefault();
    }
}

// =========================================================================
// SUPPLIER & WAREHOUSE COMPUTEDS
// =========================================================================
const supplierOptions = computed(() =>
    localSuppliers.value.map((s) => ({
        value: s.id,
        label: s.short_name ? `${s.name} (${s.short_name})` : s.name,
        meta: `Due: ${fmtMoney(s.payable_balance || 0)}`,
        searchText: `${s.name} ${s.short_name || ''} ${s.supplier_code || ''} ${s.phone || ''} ${s.contact_name || ''}`,
    }))
);

const selectedSupplier = computed(
    () => localSuppliers.value.find((s) => String(s.id) === String(selectedSupplierId.value)) || null
);

const selectedWarehouse = computed(
    () => (props.warehouses || []).find((w) => String(w.id) === String(warehouseId.value)) || null
);

// =========================================================================
// IMPORT FROM PURCHASE ORDER (AGAINST_PO)
// =========================================================================
const availablePOs = computed(() => {
    const q = poSearchQuery.value.trim().toLowerCase();
    return (props.purchaseOrders || []).filter((po) => {
        if (!q) return true;
        return (
            String(po.order_number || '').toLowerCase().includes(q) ||
            String(po.supplier?.name || '').toLowerCase().includes(q)
        );
    });
});

function getWarehouseStock(product, whId) {
    if (!product) return 0;
    const levels = product.stock_levels || [];
    const found = levels.find((sl) => String(sl.warehouse_id) === String(whId));
    return Number(found?.quantity ?? product.total_stock ?? 0);
}

function importFromPurchaseOrder(poIdOrObj) {
    const po =
        typeof poIdOrObj === 'object'
            ? poIdOrObj
            : (props.purchaseOrders || []).find(
                  (p) =>
                      String(p.id) === String(poIdOrObj) ||
                      String(p.order_number || '').toLowerCase() === String(poIdOrObj || '').trim().toLowerCase()
              );

    if (!po) {
        showFeedback('error', 'Selected Purchase Order could not be found.');
        return;
    }

    purchaseType.value = 'AGAINST_PO';
    selectedPoId.value = po.id;
    loadedPoNumber.value = po.order_number || `PO-${po.id}`;
    if (po.supplier_id) selectedSupplierId.value = po.supplier_id;
    if (po.warehouse_id) warehouseId.value = po.warehouse_id;
    if (po.shipping_cost) shippingCost.value = Number(po.shipping_cost || 0);
    if (po.other_cost) otherCost.value = Number(po.other_cost || 0);
    if (po.notes) {
        notes.value = notes.value ? `${notes.value} | PO Ref: ${loadedPoNumber.value}` : `PO Ref: ${loadedPoNumber.value}. ${po.notes}`;
    }

    const importedRows = (po.items || []).map((it, idx) => {
        const prod = (props.products || []).find((p) => Number(p.id) === Number(it.product_id)) || it.product || {};
        const remainingQty = Math.max(0, Number(it.quantity || 0) - Number(it.received_quantity || 0));
        const qty = remainingQty > 0 ? remainingQty : Math.max(1, Number(it.quantity || 1));
        const unitCost = Number(it.unit_cost ?? prod.cost_price ?? 0);
        const sellingPrice = Number(it.unit_selling_price ?? prod.selling_price ?? (unitCost > 0 ? Number((unitCost * 1.25).toFixed(2)) : 0));
        const discount = Number(it.discount || 0);
        const taxPct = Number(it.tax_percent ?? prod.tax_rate ?? props.taxComplianceRule?.tax_rate ?? 0);
        return {
            uid: `po_${po.id}_${prod.id || it.product_id}_${idx}_${Date.now()}`,
            product_id: Number(it.product_id || prod.id),
            product_name: prod.name || `Item #${idx + 1}`,
            size_style: prod.size_style || it.size_style || '',
            sku: prod.sku || prod.product_code || '',
            barcode: prod.barcode || prod.sku || '',
            unit_name: it.unit || prod.unit || 'PCS',
            current_stock: getWarehouseStock(prod, warehouseId.value),
            quantity: qty,
            unit_cost: unitCost,
            selling_price: sellingPrice,
            discount,
            tax_percent: taxPct,
        };
    });

    lineItems.value = importedRows;
    isDirty.value = true;
    showFeedback(
        'success',
        `Loaded ${loadedPoNumber.value} (${importedRows.length} item${importedRows.length === 1 ? '' : 's'}). Enter Supplier Challan No. and adjust rates/quantities as needed.`
    );
    nextTick(() => challanInputRef.value?.focus());
}

function handlePoSearchEnter(e) {
    if (e.shiftKey) {
        advanceToNextColumn(e.target, true, workspaceRef.value);
        return;
    }
    const q = poSearchQuery.value.trim();
    if (!q) return;
    const match = availablePOs.value[0];
    if (match) {
        importFromPurchaseOrder(match);
        poSearchQuery.value = '';
    } else {
        showFeedback('error', `No open Purchase Order matched "${q}".`);
    }
}

// =========================================================================
// PRODUCT CATALOG PICKER & BARCODE SCANNING
// =========================================================================
const filteredCatalogProducts = computed(() => {
    const q1 = productSearchTerm.value.trim().toLowerCase();
    const q2 = barcodeScanInput.value.trim().toLowerCase();
    return (props.products || []).filter((p) => {
        if (p.is_active === false) return false;
        if (selectedCategoryId.value && String(p.category_id) !== String(selectedCategoryId.value)) return false;
        if (selectedBrandId.value && String(p.brand_id) !== String(selectedBrandId.value)) return false;
        const hay = [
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
        if (q1 && !hay.includes(q1)) return false;
        if (q2 && !hay.includes(q2)) return false;
        return true;
    });
});

watch(barcodeScanInput, (val) => {
    if (String(val || '').trim().length > 0 && !showCatalogPicker.value) {
        showCatalogPicker.value = true;
    }
});

function addProductToLines(product) {
    if (!product) return;
    isDirty.value = true;
    const existingIdx = lineItems.value.findIndex((it) => Number(it.product_id) === Number(product.id));
    let targetUid = '';

    if (existingIdx !== -1) {
        const row = lineItems.value[existingIdx];
        row.quantity = Number((Number(row.quantity || 0) + 1).toFixed(3));
        targetUid = row.uid;
    } else {
        const unitCost = Number(product.cost_price || 0);
        const sellingPrice = Number(product.selling_price || (unitCost > 0 ? Number((unitCost * 1.25).toFixed(2)) : 0));
        const taxPct = Number(product.tax_rate ?? props.taxComplianceRule?.tax_rate ?? 0);
        targetUid = `item_${product.id}_${Date.now()}`;
        lineItems.value.unshift({
            uid: targetUid,
            product_id: Number(product.id),
            product_name: product.name,
            size_style: product.size_style || '',
            sku: product.sku || product.product_code || '',
            barcode: product.barcode || product.sku || '',
            unit_name: product.unit || 'PCS',
            current_stock: getWarehouseStock(product, warehouseId.value),
            quantity: 1,
            unit_cost: unitCost,
            selling_price: sellingPrice,
            discount: 0,
            tax_percent: taxPct,
        });
    }

    nextTick(() => {
        const qtyEl = document.getElementById(`pi_qty_${targetUid}`);
        if (qtyEl) {
            qtyEl.focus();
            qtyEl.select?.();
        }
    });
}

function findExactProductByCode(raw) {
    const term = String(raw || '').trim().toLowerCase();
    if (!term) return null;
    return (
        (props.products || []).find((p) => {
            if (p.is_active === false) return false;
            return (
                String(p.barcode || '').trim().toLowerCase() === term ||
                String(p.alternate_barcode || '').trim().toLowerCase() === term ||
                String(p.sku || '').trim().toLowerCase() === term ||
                String(p.product_code || '').trim().toLowerCase() === term
            );
        }) || null
    );
}

function handleBarcodeScanEnter(e) {
    if (e?.shiftKey) {
        advanceToNextColumn(e.target, true, workspaceRef.value);
        return;
    }
    const term = barcodeScanInput.value.trim();
    if (!term) {
        openF3Modal('');
        return;
    }
    // 1. Exact Barcode / Alternate Barcode / SKU match -> add immediately
    const exact = findExactProductByCode(term);
    if (exact) {
        playScanSuccess();
        addProductToLines(exact);
        barcodeScanInput.value = '';
        return;
    }
    // 2. Single filtered catalog match -> add immediately
    if (filteredCatalogProducts.value.length === 1) {
        playScanSuccess();
        addProductToLines(filteredCatalogProducts.value[0]);
        barcodeScanInput.value = '';
        return;
    }
    // 3. Multiple matches -> open F3 Product Search Modal pre-filtered so user can pick with arrows + Enter
    if (filteredCatalogProducts.value.length > 1) {
        openF3Modal(term);
        return;
    }
    playScanError();
    showFeedback('error', `No active product matched barcode/SKU "${term}".`, 3500);
}

const isCameraModalOpen = ref(false);
function handleHardwareOrCameraScan(code) {
    const matched = findExactProductByCode(code);
    if (matched) {
        playScanSuccess();
        addProductToLines(matched);
        barcodeScanInput.value = '';
    } else {
        playScanError();
        showFeedback('error', `No active product matched scanned code "${code}".`, 3500);
    }
}

useBarcodeScanner((scannedCode) => {
    if (isF3ModalOpen.value || isQuickSupplierModalOpen.value || isPrintModalOpen.value || isConfirmModalOpen.value) return;
    handleHardwareOrCameraScan(scannedCode);
});

// Refresh displayed warehouse stock on line items when receiving warehouse changes
watch(warehouseId, (newWh) => {
    lineItems.value.forEach((row) => {
        const prod = (props.products || []).find((p) => Number(p.id) === Number(row.product_id));
        if (prod) row.current_stock = getWarehouseStock(prod, newWh);
    });
});

// =========================================================================
// LINE CALCULATIONS & FINANCIAL SUMMARY
// =========================================================================
function lineTotalFor(item) {
    const qty = Math.max(0, Number(item.quantity) || 0);
    const cost = Math.max(0, Number(item.unit_cost) || 0);
    const disc = Math.max(0, Number(item.discount) || 0);
    return Math.max(0, Number((qty * cost - disc).toFixed(2)));
}

function gpPercentFor(item) {
    const cost = Math.max(0, Number(item.unit_cost) || 0);
    const sell = Math.max(0, Number(item.selling_price) || 0);
    if (sell <= 0) return 0;
    return Number((((sell - cost) / sell) * 100).toFixed(2));
}

function removeLineItem(uid) {
    isDirty.value = true;
    lineItems.value = lineItems.value.filter((it) => it.uid !== uid);
}

const totals = computed(() => {
    let totalQty = 0;
    let grossSubtotal = 0;
    let totalDiscount = 0;

    for (const item of lineItems.value) {
        const qty = Math.max(0, Number(item.quantity) || 0);
        const cost = Math.max(0, Number(item.unit_cost) || 0);
        totalQty += qty;
        grossSubtotal += qty * cost;
        totalDiscount += Math.max(0, Number(item.discount) || 0);
    }

    grossSubtotal = Number(grossSubtotal.toFixed(2));
    totalDiscount = Number(totalDiscount.toFixed(2));
    const ship = Math.max(0, Number(shippingCost.value) || 0);
    const other = Math.max(0, Number(otherCost.value) || 0);
    const grandTotal = Math.max(0, Number((grossSubtotal - totalDiscount + ship + other).toFixed(2)));
    const paid = Math.min(grandTotal, Math.max(0, Number(amountPaid.value) || 0));
    const outstanding = Math.max(0, Number((grandTotal - paid).toFixed(2)));
    const previousDue = Number(selectedSupplier.value?.payable_balance || 0);
    const totalPayableWithPrev = Number((grandTotal + previousDue).toFixed(2));
    const presentOutstanding = Number((previousDue + outstanding).toFixed(2));

    return {
        totalQty: Number(totalQty.toFixed(3)),
        grossSubtotal,
        totalDiscount,
        ship,
        other,
        grandTotal,
        paid,
        outstanding,
        previousDue,
        totalPayableWithPrev,
        presentOutstanding,
    };
});

// Auto-select matching financial account when switching payment method
watch(paymentMethod, (method) => {
    isDirty.value = true;
    const accs = props.financialAccounts || [];
    if (method === 'CREDIT') {
        amountPaid.value = 0;
        return;
    }
    if (method === 'CASH') {
        const cashAcc = accs.find((a) => a.type === 'cash');
        if (cashAcc) financialAccountId.value = cashAcc.id;
    } else if (method === 'BANK' || method === 'CARD') {
        const bankAcc = accs.find((a) => a.type === 'bank');
        if (bankAcc) financialAccountId.value = bankAcc.id;
    } else if (method === 'MFS') {
        const mfsAcc = accs.find((a) => a.type === 'mfs' || a.type === 'mobile');
        if (mfsAcc) financialAccountId.value = mfsAcc.id;
    }
});

function payFullAmount() {
    if (paymentMethod.value === 'CREDIT') paymentMethod.value = 'CASH';
    amountPaid.value = totals.value.grandTotal;
    isDirty.value = true;
}

// =========================================================================
// SAVE DRAFT / SAVE & POST PURCHASE INVOICE
// =========================================================================
const isPrintModalOpen = ref(false);
const savedVoucher = ref(null);
const nextVoucherAfterSave = ref(null);

async function savePurchaseInvoice(postImmediately = false) {
    feedbackBanner.value = null;

    const missing = [];
    if (!selectedSupplierId.value) missing.push('Supplier');
    if (!supplierChallanNo.value.trim()) missing.push('Supplier Challan / Invoice No.');
    if (!warehouseId.value) missing.push('Receiving Warehouse');
    if (lineItems.value.length === 0) missing.push('At least 1 Product Item');
    const invalidQty = lineItems.value.find((it) => !Number.isFinite(Number(it.quantity)) || Number(it.quantity) <= 0);
    if (invalidQty) missing.push(`Qty > 0 for "${invalidQty.product_name}"`);

    if (missing.length > 0) {
        showFeedback('error', `Required fields missing: ${missing.join(', ')}.`, 7000);
        if (!supplierChallanNo.value.trim() && selectedSupplierId.value) {
            nextTick(() => challanInputRef.value?.focus());
        }
        return;
    }

    isSaving.value = true;
    try {
        const payload = {
            voucher_no: voucherNo.value,
            purchase_type: purchaseType.value,
            supplier_id: Number(selectedSupplierId.value),
            supplier_invoice_number: supplierChallanNo.value.trim(),
            invoice_date: purchaseDate.value,
            due_date: dueDate.value || '',
            warehouse_id: Number(warehouseId.value),
            purchase_order_id: selectedPoId.value ? Number(selectedPoId.value) : null,
            grn_reference: grnReference.value.trim(),
            shipping_cost: Number(shippingCost.value) || 0,
            other_cost: Number(otherCost.value) || 0,
            notes: notes.value.trim(),
            post_immediately: postImmediately,
            payment_method: paymentMethod.value,
            amount_paid: Number(amountPaid.value) || 0,
            financial_account_id: financialAccountId.value ? Number(financialAccountId.value) : null,
            bank_name: bankName.value.trim(),
            bank_account_no: bankAccountNo.value.trim(),
            card_last4: cardLast4.value.trim(),
            mfs_provider: mfsProvider.value,
            mfs_trx_id: mfsTrxId.value.trim(),
            items: lineItems.value.map((it) => ({
                product_id: it.product_id,
                unit: it.unit_name,
                quantity: Number(it.quantity),
                unit_cost: Number(it.unit_cost),
                selling_price: Number(it.selling_price || 0),
                discount: Number(it.discount || 0),
                tax: 0,
                tax_percent: Math.max(0, Number(it.tax_percent || 0)),
                line_total: lineTotalFor(it),
            })),
        };

        const res = await fetch(route('purchases.invoices.store'), {
            method: 'POST',
            headers: {
                'Content-Type': 'application/json',
                Accept: 'application/json',
            },
            body: JSON.stringify(payload),
        });
        const data = await res.json().catch(() => ({}));
        if (!res.ok) {
            showFeedback('error', data.message || 'Could not save Purchase Entry. Please check the form.');
            return;
        }

        purchaseStatus.value = postImmediately ? 'PENDING APPROVAL' : 'DRAFT';
        nextVoucherAfterSave.value = data.nextVoucherNo || null;

        const previousDueSnapshot =
            data.invoice?.previous_due !== undefined && data.invoice?.previous_due !== null
                ? Number(data.invoice.previous_due)
                : Number(selectedSupplier.value?.payable_balance || 0);
        const presentOutstandingSnapshot =
            data.invoice?.present_outstanding_due !== undefined && data.invoice?.present_outstanding_due !== null
                ? Number(data.invoice.present_outstanding_due)
                : Number((previousDueSnapshot + totals.value.outstanding).toFixed(2));
        const totalPayableWithPrevSnapshot = Number((totals.value.grandTotal + previousDueSnapshot).toFixed(2));

        // Do NOT mutate local supplier payable balance before Approval — stock & ledger update only once approved.

        savedVoucher.value = {
            purchase_id: data.invoice?.id || null,
            voucher_no: voucherNo.value,
            status: purchaseStatus.value,
            purchase_type: purchaseType.value,
            po_reference: loadedPoNumber.value || 'Direct Purchase',
            grn_reference: grnReference.value.trim(),
            challan_no: supplierChallanNo.value.trim(),
            invoice_date: purchaseDate.value,
            due_date: dueDate.value,
            supplier_name: selectedSupplier.value?.name || 'Supplier',
            supplier_code: selectedSupplier.value?.supplier_code || '',
            supplier_phone: selectedSupplier.value?.phone || '',
            supplier_address: selectedSupplier.value?.address || '',
            supplier_bin: selectedSupplier.value?.tax_number || '',
            warehouse_name: selectedWarehouse.value?.name || 'Main Warehouse',
            items: lineItems.value.map((it) => ({
                ...it,
                line_total: lineTotalFor(it),
            })),
            gross_subtotal: totals.value.grossSubtotal,
            total_discount: totals.value.totalDiscount,
            shipping_cost: totals.value.ship,
            other_cost: totals.value.other,
            grand_total: totals.value.grandTotal,
            previous_due: previousDueSnapshot,
            total_payable_with_prev: totalPayableWithPrevSnapshot,
            amount_paid: totals.value.paid,
            outstanding_payable: totals.value.outstanding,
            present_outstanding_payable: presentOutstandingSnapshot,
            payment_method: paymentMethod.value,
            payment_ref:
                paymentMethod.value === 'MFS'
                    ? `${mfsProvider.value} ${mfsTrxId.value}`
                    : paymentMethod.value === 'BANK'
                      ? `${bankName.value} ${bankAccountNo.value}`
                      : paymentMethod.value === 'CARD'
                        ? `Card ****${cardLast4.value}`
                        : '',
            notes: notes.value.trim(),
        };

        isDirty.value = false;
        scheduleCloudSync();
        showFeedback('success', data.message || `Purchase Entry ${voucherNo.value} saved!`);
        isPrintModalOpen.value = true;
    } catch {
        showFeedback('error', 'Network error while saving Purchase Entry.');
    } finally {
        isSaving.value = false;
    }
}

// Print Preview Computed (works both before and after saving)
const previewVoucher = computed(() => {
    if (savedVoucher.value) return savedVoucher.value;
    return {
        voucher_no: voucherNo.value,
        status: purchaseStatus.value,
        purchase_type: purchaseType.value,
        po_reference: loadedPoNumber.value || 'Direct Purchase',
        grn_reference: grnReference.value.trim(),
        challan_no: supplierChallanNo.value.trim() || '—',
        invoice_date: purchaseDate.value,
        due_date: dueDate.value,
        supplier_name: selectedSupplier.value?.name || 'Not Selected',
        supplier_code: selectedSupplier.value?.supplier_code || '',
        supplier_phone: selectedSupplier.value?.phone || '',
        supplier_address: selectedSupplier.value?.address || '',
        supplier_bin: selectedSupplier.value?.tax_number || '',
        warehouse_name: selectedWarehouse.value?.name || 'Main Warehouse',
        items: lineItems.value.map((it) => ({
            ...it,
            line_total: lineTotalFor(it),
        })),
        gross_subtotal: totals.value.grossSubtotal,
        total_discount: totals.value.totalDiscount,
        shipping_cost: totals.value.ship,
        other_cost: totals.value.other,
        grand_total: totals.value.grandTotal,
        previous_due: totals.value.previousDue,
        total_payable_with_prev: totals.value.totalPayableWithPrev,
        amount_paid: totals.value.paid,
        outstanding_payable: totals.value.outstanding,
        present_outstanding_payable: totals.value.presentOutstanding,
        payment_method: paymentMethod.value,
        payment_ref:
            paymentMethod.value === 'MFS'
                ? `${mfsProvider.value} ${mfsTrxId.value}`.trim()
                : paymentMethod.value === 'BANK'
                  ? `${bankName.value} ${bankAccountNo.value}`.trim()
                  : paymentMethod.value === 'CARD' && cardLast4.value
                    ? `Card ****${cardLast4.value}`
                    : '',
        notes: notes.value.trim(),
    };
});

const companyMonogram = computed(() => {
    const name = props.company?.legal_name || props.company?.name || 'RetailCore';
    return (
        name
            .split(/\s+/)
            .filter(Boolean)
            .slice(0, 2)
            .map((w) => w[0])
            .join('')
            .toUpperCase() || 'RC'
    );
});

function openPrintPreview() {
    if (lineItems.value.length === 0) {
        showFeedback('error', 'Add at least one product item before previewing the voucher.');
        return;
    }
    isPrintModalOpen.value = true;
}

const savedVoucherPdfUrl = computed(() => {
    const id = savedVoucher.value?.purchase_id;
    if (!id) return '';
    const base = route('purchases.pdf', id);
    return props.printToken ? `${base}?pt=${encodeURIComponent(props.printToken)}` : base;
});

function printVoucher() {
    if (typeof window !== 'undefined' && typeof window.print === 'function') {
        window.print();
    }
}

function openBarcodeStickerPrint() {
    const sourceItems = savedVoucher.value?.items?.length ? savedVoucher.value.items : lineItems.value;
    if (!sourceItems || sourceItems.length === 0) {
        showFeedback('error', 'Add at least one product item before printing barcode stickers.');
        return;
    }

    const batchPayload = {
        purchaseId: savedVoucher.value?.purchase_id || null,
        sourceLabel: `${previewVoucher.value.voucher_no} · ${previewVoucher.value.supplier_name}`,
        autoPrint: false,
        items: sourceItems.map((it) => {
            const prod = (props.products || []).find((p) => Number(p.id) === Number(it.product_id));
            return {
                product_id: Number(it.product_id),
                name: it.product_name || it.name || prod?.name || 'Item',
                sku: it.sku || prod?.sku || '',
                barcode: prod?.barcode || it.barcode || it.sku || `PRD${it.product_id}`,
                size_style: prod?.size_style || '',
                selling_price: Number(it.selling_price || prod?.selling_price || prod?.unit_price || 0),
                mrp: Number(prod?.mrp || it.selling_price || prod?.selling_price || 0),
                tax_rate: Number(it.tax_percent ?? prod?.tax_rate ?? props.taxComplianceRule?.tax_rate ?? 0),
                tax_type: prod?.tax_type || props.taxComplianceRule?.tax_type || 'exclusive',
                qty: Math.max(1, Math.round(Number(it.quantity || 1))),
            };
        }),
    };

    try {
        sessionStorage.setItem('retailcore_pending_barcode_batch', JSON.stringify(batchPayload));
    } catch {
        // Fallback to purchase_id query param if storage unavailable
    }

    isPrintModalOpen.value = false;
    const params = batchPayload.purchaseId ? { purchase_id: batchPayload.purchaseId } : {};
    router.visit(route('barcodes.index', params));
}

// =========================================================================
// NEW PURCHASE RESET & UNSAVED CHANGES CONFIRMATION MODAL
// =========================================================================
const isConfirmModalOpen = ref(false);
const pendingConfirmAction = ref(null); // 'new' | 'close'

function requestResetForm() {
    if (isDirty.value) {
        pendingConfirmAction.value = 'new';
        isConfirmModalOpen.value = true;
        return;
    }
    executeResetForm();
}

function requestClosePage() {
    if (isDirty.value) {
        pendingConfirmAction.value = 'close';
        isConfirmModalOpen.value = true;
        return;
    }
    router.visit(route('purchases.index'));
}

function executeResetForm() {
    isPrintModalOpen.value = false;
    isConfirmModalOpen.value = false;
    if (nextVoucherAfterSave.value) {
        voucherNo.value = nextVoucherAfterSave.value;
        nextVoucherAfterSave.value = null;
    }
    purchaseStatus.value = 'DRAFT';
    purchaseType.value = 'DIRECT';
    supplierChallanNo.value = '';
    selectedPoId.value = '';
    loadedPoNumber.value = '';
    grnReference.value = '';
    notes.value = '';
    lineItems.value = [];
    shippingCost.value = 0;
    otherCost.value = 0;
    paymentMethod.value = 'CREDIT';
    amountPaid.value = 0;
    bankName.value = '';
    bankAccountNo.value = '';
    cardLast4.value = '';
    mfsTrxId.value = '';
    savedVoucher.value = null;
    isDirty.value = false;
    feedbackBanner.value = null;
    nextTick(() => barcodeInputRef.value?.focus());
}

function confirmDiscardAction() {
    const act = pendingConfirmAction.value;
    isConfirmModalOpen.value = false;
    pendingConfirmAction.value = null;
    if (act === 'close') {
        router.visit(route('purchases.index'));
    } else {
        executeResetForm();
    }
}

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
            quickSupplierError.value = data.message || 'Could not create supplier.';
            return;
        }
        const created = data.supplier || data.vendor;
        if (created) {
            localSuppliers.value.push({
                ...created,
                supplier_code: created.short_name || `SUP-${String(created.id).padStart(4, '0')}`,
                payable_balance: Number(created.opening_balance || 0),
                orders_count: 0,
            });
            selectedSupplierId.value = created.id;
            isDirty.value = true;
            scheduleCloudSync();
            isQuickSupplierModalOpen.value = false;
            showFeedback('success', `Supplier "${created.name}" created and selected.`);
        }
    } catch {
        quickSupplierError.value = 'Network error while saving supplier.';
    } finally {
        isCreatingSupplier.value = false;
    }
}

// =========================================================================
// F3 PRODUCT SEARCH MODAL (Arrow Up/Down, Enter -> Add & Focus Qty, Esc)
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
        const hay = [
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
        return hay.includes(q);
    });
});

watch(f3FilteredProducts, (list) => {
    if (f3HighlightedIndex.value >= list.length) {
        f3HighlightedIndex.value = Math.max(0, list.length - 1);
    }
});

function openF3Modal(initialQuery = '') {
    f3SearchQuery.value = typeof initialQuery === 'string' ? initialQuery : '';
    f3Category.value = selectedCategoryId.value || '';
    f3Brand.value = selectedBrandId.value || '';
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
    barcodeScanInput.value = '';
    playScanSuccess();
    addProductToLines(product);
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
    } else if (e.key === 'Enter' || e.code === 'NumpadEnter') {
        e.preventDefault();
        const pick = f3FilteredProducts.value[f3HighlightedIndex.value];
        if (pick) selectF3Product(pick);
    } else if (e.key === 'Escape') {
        e.preventDefault();
        closeF3Modal();
    }
}

// Global F3 shortcut (capture phase so browser Find never swallows it)
function handleGlobalKeyDown(e) {
    if (e.key === 'F3' || e.code === 'F3' || e.keyCode === 114) {
        e.preventDefault();
        e.stopPropagation();
        if (isF3ModalOpen.value) {
            closeF3Modal();
        } else {
            openF3Modal(barcodeScanInput.value.trim() || productSearchTerm.value.trim());
        }
    }
}

onMounted(() => window.addEventListener('keydown', handleGlobalKeyDown, { capture: true }));
onBeforeUnmount(() => {
    window.removeEventListener('keydown', handleGlobalKeyDown, { capture: true });
    if (feedbackTimer) clearTimeout(feedbackTimer);
});
</script>

<template>
    <Head title="New Purchase Entry" />

    <AppLayout>
        <div
            ref="workspaceRef"
            @keydown="handleWorkspaceEnterKey"
            class="max-w-[1440px] mx-auto px-4 sm:px-6 lg:px-8 py-6 space-y-5 print:hidden"
        >
            <!-- Top Bar: Breadcrumb, Voucher Info & Primary Actions -->
            <div class="flex flex-col lg:flex-row lg:items-center lg:justify-between gap-4 pb-4 border-b border-slate-200">
                <div>
                    <nav class="flex items-center gap-2 text-xs text-slate-500 mb-1">
                        <Link :href="route('purchases.index')" class="hover:text-slate-800 transition-colors">
                            Purchases
                        </Link>
                        <span>/</span>
                        <span class="text-slate-900 font-medium">New Purchase Entry</span>
                    </nav>
                    <div class="flex flex-wrap items-center gap-3">
                        <h1 class="text-xl font-bold tracking-tight text-slate-900">New Purchase Entry</h1>
                        <span
                            class="inline-flex items-center px-2.5 py-0.5 rounded-md text-xs font-mono font-semibold bg-slate-100 text-slate-800 border border-slate-200"
                        >
                            {{ voucherNo }}
                        </span>
                        <span
                            class="inline-flex items-center px-2 py-0.5 rounded text-[11px] font-bold uppercase tracking-wider"
                            :class="
                                purchaseStatus === 'APPROVED' || purchaseStatus === 'POSTED'
                                    ? 'bg-emerald-50 text-emerald-700 border border-emerald-200'
                                    : 'bg-amber-50 text-amber-700 border border-amber-200'
                            "
                        >
                            {{ purchaseStatus }}
                        </span>
                        <span class="text-xs text-slate-500 font-mono tabular-nums">
                            {{ lineItems.length }} {{ lineItems.length === 1 ? 'line' : 'lines' }} · Net
                            <strong class="text-slate-900">{{ fmtMoney(totals.grandTotal) }}</strong>
                        </span>
                    </div>
                </div>

                <div class="flex flex-wrap items-center gap-2">
                    <button
                        type="button"
                        @click="requestResetForm"
                        class="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-semibold text-slate-700 bg-white border border-slate-200 rounded-lg hover:bg-slate-50 transition-colors cursor-pointer"
                    >
                        + New Purchase
                    </button>

                    <button
                        type="button"
                        @click="requestClosePage"
                        class="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-semibold text-slate-700 bg-white border border-slate-200 rounded-lg hover:bg-slate-50 transition-colors cursor-pointer"
                    >
                        Close
                    </button>

                    <button
                        type="button"
                        @click="openBarcodeStickerPrint"
                        class="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-semibold text-emerald-700 bg-emerald-50 border border-emerald-200 rounded-lg hover:bg-emerald-100 transition-colors cursor-pointer"
                    >
                        <svg class="w-4 h-4" fill="none" viewBox="0 0 24 24" stroke="currentColor" stroke-width="2">
                            <path stroke-linecap="round" stroke-linejoin="round" d="M4 7v10M8 7v10M12 7v10M16 7v10M20 7v10" />
                        </svg>
                        Print Stickers
                    </button>

                    <button
                        type="button"
                        @click="openPrintPreview"
                        class="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-semibold text-slate-700 bg-white border border-slate-200 rounded-lg hover:bg-slate-50 transition-colors cursor-pointer"
                    >
                        <svg class="w-4 h-4" fill="none" viewBox="0 0 24 24" stroke="currentColor" stroke-width="1.75">
                            <path
                                stroke-linecap="round"
                                stroke-linejoin="round"
                                d="M6.72 13.829c-.24.03-.48.062-.72.096m.72-.096a42.415 42.415 0 0110.56 0m-10.56 0L6.34 18m10.94-4.171c.24.03.48.062.72.096m-.72-.096L17.66 18m0 0l.229 2.523a1.125 1.125 0 01-1.12 1.227H7.231c-.662 0-1.18-.568-1.12-1.227L6.34 18m11.318 0h1.091A2.25 2.25 0 0021 15.75V9.456c0-1.081-.768-2.015-1.837-2.175a48.055 48.055 0 00-1.913-.247M6.34 18H5.25A2.25 2.25 0 013 15.75V9.456c0-1.081.768-2.015 1.837-2.175a48.041 48.041 0 011.913-.247m10.5 0a48.536 48.536 0 00-10.5 0m10.5 0V3.375c0-.621-.504-1.125-1.125-1.125h-8.25c-.621 0-1.125.504-1.125 1.125v3.659"
                            />
                        </svg>
                        Print
                    </button>

                    <button
                        type="button"
                        :disabled="isSaving"
                        @click="savePurchaseInvoice(false)"
                        class="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold text-slate-800 bg-slate-100 border border-slate-200 rounded-lg hover:bg-slate-200/80 disabled:opacity-50 transition-colors cursor-pointer"
                    >
                        Save Draft
                    </button>

                    <button
                        type="button"
                        :disabled="isSaving"
                        @click="savePurchaseInvoice(true)"
                        class="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold text-white bg-indigo-600 rounded-lg hover:bg-indigo-700 disabled:opacity-50 transition-colors cursor-pointer"
                    >
                        <svg class="w-4 h-4" fill="none" viewBox="0 0 24 24" stroke="currentColor" stroke-width="2">
                            <path stroke-linecap="round" stroke-linejoin="round" d="M9 12.75L11.25 15 15 9.75M21 12a9 9 0 11-18 0 9 9 0 0118 0z" />
                        </svg>
                        {{ isSaving ? 'Submitting...' : 'Submit for Approval' }}
                    </button>
                </div>
            </div>

            <!-- Approval Gate Notice -->
            <div class="flex flex-wrap items-center justify-between gap-2 px-4 py-2.5 rounded-lg bg-amber-50/80 border border-amber-200 text-xs text-amber-900">
                <div class="flex items-center gap-2">
                    <svg class="w-4 h-4 text-amber-600 shrink-0" fill="none" viewBox="0 0 24 24" stroke="currentColor" stroke-width="2">
                        <path stroke-linecap="round" stroke-linejoin="round" d="M12 9v3.75m9-.75a9 9 0 11-18 0 9 9 0 0118 0zm-9 3.75h.008v.008H12v-.008z" />
                    </svg>
                    <span>
                        <strong>Approval Required:</strong> Submitting this voucher queues it as <strong>Pending Approval</strong>. Warehouse stock, product database, and supplier ledger update only after Approval.
                    </span>
                </div>
                <Link
                    :href="route('purchases.pending-approvals')"
                    class="text-amber-800 hover:text-amber-950 font-bold underline whitespace-nowrap"
                >
                    Open Purchase Pending Approval →
                </Link>
            </div>

            <!-- Inline Feedback Banner -->
            <div
                v-if="feedbackBanner"
                class="flex items-start justify-between gap-3 px-4 py-3 rounded-lg border text-xs"
                :class="{
                    'bg-rose-50 border-rose-200 text-rose-800': feedbackBanner.type === 'error',
                    'bg-emerald-50 border-emerald-200 text-emerald-800': feedbackBanner.type === 'success',
                    'bg-slate-50 border-slate-200 text-slate-700': feedbackBanner.type === 'info',
                }"
            >
                <span class="font-medium">{{ feedbackBanner.message }}</span>
                <button
                    type="button"
                    @click="feedbackBanner = null"
                    class="opacity-60 hover:opacity-100 cursor-pointer"
                >
                    ✕
                </button>
            </div>

            <!-- SECTION 1: PURCHASE TYPE & IMPORT FROM PO BAR -->
            <section class="bg-white border border-slate-200 rounded-xl p-4">
                <div class="flex flex-col lg:flex-row lg:items-center justify-between gap-4">
                    <!-- Purchase Type Segmented Control -->
                    <div class="flex items-center gap-3">
                        <span class="text-xs font-bold uppercase tracking-wider text-slate-500">Purchase Type</span>
                        <div class="inline-flex rounded-lg border border-slate-200 bg-slate-50 p-0.5">
                            <button
                                type="button"
                                @click="purchaseType = 'DIRECT'"
                                class="px-3.5 py-1.5 text-xs font-semibold rounded-md transition-colors cursor-pointer"
                                :class="
                                    purchaseType === 'DIRECT'
                                        ? 'bg-white text-slate-900 shadow-xs'
                                        : 'text-slate-500 hover:text-slate-800'
                                "
                            >
                                Direct Purchase
                            </button>
                            <button
                                type="button"
                                @click="purchaseType = 'AGAINST_PO'"
                                class="px-3.5 py-1.5 text-xs font-semibold rounded-md transition-colors cursor-pointer"
                                :class="
                                    purchaseType === 'AGAINST_PO'
                                        ? 'bg-white text-indigo-700 shadow-xs'
                                        : 'text-slate-500 hover:text-slate-800'
                                "
                            >
                                Against PO
                            </button>
                        </div>
                        <span
                            v-if="loadedPoNumber"
                            class="text-xs font-mono font-semibold text-indigo-700 bg-indigo-50 border border-indigo-200 px-2.5 py-1 rounded-md"
                        >
                            Linked: {{ loadedPoNumber }}
                        </span>
                    </div>

                    <!-- Import Purchase Order Details & Line Items -->
                    <div class="flex flex-wrap items-center gap-2 flex-1 lg:justify-end">
                        <div class="relative w-full sm:w-64">
                            <input
                                v-model="poSearchQuery"
                                type="text"
                                data-enter-custom="true"
                                placeholder="Type PO # (e.g. PO-2026-0001) & Enter..."
                                @keydown.enter.prevent="handlePoSearchEnter"
                                class="w-full px-3 py-1.5 bg-slate-50 border border-slate-200 rounded-lg text-xs font-mono text-slate-800 placeholder-slate-400 focus:bg-white focus:border-indigo-500 focus:outline-none"
                            />
                        </div>
                        <select
                            :value="selectedPoId"
                            @change="(e) => e.target.value && importFromPurchaseOrder(e.target.value)"
                            class="w-full sm:w-64 px-2.5 py-1.5 bg-white border border-slate-200 rounded-lg text-xs text-slate-700 focus:border-indigo-500 focus:outline-none"
                        >
                            <option value="">Import Purchase Order Details...</option>
                            <option v-for="po in availablePOs" :key="po.id" :value="po.id">
                                {{ po.order_number }} · {{ po.supplier?.name || 'Supplier' }} ({{ fmtMoney(po.total_amount) }})
                            </option>
                        </select>
                    </div>
                </div>

                <!-- Quick Available PO Strip when Against PO is active -->
                <div
                    v-if="purchaseType === 'AGAINST_PO'"
                    class="mt-3 pt-3 border-t border-slate-100 flex flex-wrap items-center gap-2 text-xs"
                >
                    <span class="text-[11px] font-semibold text-slate-500">Available Open POs:</span>
                    <template v-if="availablePOs.length > 0">
                        <button
                            v-for="po in availablePOs.slice(0, 6)"
                            :key="po.id"
                            type="button"
                            @click="importFromPurchaseOrder(po)"
                            class="px-2.5 py-1 rounded-md border text-[11px] font-mono transition-colors cursor-pointer"
                            :class="
                                String(selectedPoId) === String(po.id)
                                    ? 'bg-indigo-600 text-white border-indigo-600 font-bold'
                                    : 'bg-slate-50 text-slate-700 border-slate-200 hover:bg-indigo-50 hover:border-indigo-200'
                            "
                        >
                            {{ po.order_number }} · {{ po.supplier?.name || 'Vendor' }}
                        </button>
                    </template>
                    <span v-else class="text-[11px] text-slate-400">
                        No open Purchase Orders found yet — switch to Direct Purchase or create a PO first.
                    </span>
                </div>
            </section>

            <!-- SECTION 2: SUPPLIER INFO & VOUCHER HEADER DETAILS -->
            <div class="grid grid-cols-1 lg:grid-cols-12 gap-5">
                <!-- Left: Supplier Selection & Authoritative Balance -->
                <section class="lg:col-span-5 bg-white border border-slate-200 rounded-xl p-5 flex flex-col justify-between space-y-4">
                    <div>
                        <div class="flex items-center justify-between mb-2">
                            <label class="text-xs font-bold uppercase tracking-wider text-slate-500">
                                Select Supplier <span class="text-rose-500">*</span>
                            </label>
                            <button
                                type="button"
                                @click="openQuickSupplierModal('')"
                                class="text-xs font-semibold text-indigo-600 hover:text-indigo-800 cursor-pointer"
                            >
                                + Quick Add Supplier
                            </button>
                        </div>

                        <SearchableSelect
                            v-model="selectedSupplierId"
                            :options="supplierOptions"
                            placeholder="Choose Supplier by name, code, or phone..."
                            empty-text="No supplier found"
                            quick-add-label="Quick Add Supplier"
                            @quick-add="openQuickSupplierModal"
                            @change="isDirty = true"
                            @advance="({ shiftKey, sourceEl }) => advanceToNextColumn(sourceEl, shiftKey)"
                        />
                    </div>

                    <!-- Authoritative Supplier Metadata -->
                    <div
                        v-if="selectedSupplier"
                        class="grid grid-cols-2 gap-3 p-3.5 bg-slate-50 border border-slate-200 rounded-lg text-xs"
                    >
                        <div>
                            <div class="text-[10px] font-semibold uppercase tracking-wider text-slate-400">
                                Supplier Code / Ref
                            </div>
                            <div class="font-mono font-semibold text-slate-800 mt-0.5">
                                {{ selectedSupplier.supplier_code || '—' }}
                            </div>
                        </div>
                        <div>
                            <div class="text-[10px] font-semibold uppercase tracking-wider text-slate-400">
                                Short Name
                            </div>
                            <div class="font-semibold text-slate-800 mt-0.5">
                                {{ selectedSupplier.short_name || selectedSupplier.name }}
                            </div>
                        </div>
                        <div>
                            <div class="text-[10px] font-semibold uppercase tracking-wider text-slate-400">
                                Contact Phone
                            </div>
                            <div class="font-mono text-slate-700 mt-0.5">
                                {{ selectedSupplier.phone || '—' }}
                            </div>
                        </div>
                        <div>
                            <div class="text-[10px] font-semibold uppercase tracking-wider text-slate-400">
                                Authoritative Outstanding Balance
                            </div>
                            <div
                                class="font-mono font-bold tabular-nums text-sm mt-0.5"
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
                        class="p-4 bg-slate-50 border border-dashed border-slate-200 rounded-lg text-xs text-slate-400"
                    >
                        Please select a supplier record from the dropdown to load authoritative balance and contact details.
                    </div>
                </section>

                <!-- Right: Voucher, Challan, Dates, Warehouse & PO/GRN Ref -->
                <section class="lg:col-span-7 bg-white border border-slate-200 rounded-xl p-5">
                    <h2 class="text-xs font-bold uppercase tracking-wider text-slate-500 mb-3.5">
                        Voucher & Supplier Challan Details
                    </h2>
                    <div class="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3.5">
                        <div>
                            <label class="block text-xs font-semibold text-slate-700 mb-1">
                                Voucher No (Read-Only)
                            </label>
                            <input
                                :value="voucherNo"
                                type="text"
                                readonly
                                class="w-full px-3 py-2 bg-slate-100 border border-slate-200 rounded-lg text-xs font-mono font-semibold text-slate-700 cursor-not-allowed"
                            />
                        </div>

                        <div>
                            <label class="block text-xs font-semibold text-slate-700 mb-1">
                                Purchase Date <span class="text-rose-500">*</span>
                            </label>
                            <input
                                v-model="purchaseDate"
                                type="date"
                                @change="isDirty = true"
                                class="w-full px-3 py-2 bg-white border border-slate-200 rounded-lg text-xs font-mono text-slate-800 focus:border-indigo-500 focus:ring-2 focus:ring-indigo-500/20 focus:outline-none"
                            />
                        </div>

                        <div>
                            <label class="block text-xs font-semibold text-slate-700 mb-1">Due Date</label>
                            <input
                                v-model="dueDate"
                                type="date"
                                @change="isDirty = true"
                                class="w-full px-3 py-2 bg-white border border-slate-200 rounded-lg text-xs font-mono text-slate-800 focus:border-indigo-500 focus:ring-2 focus:ring-indigo-500/20 focus:outline-none"
                            />
                        </div>

                        <div>
                            <label class="block text-xs font-semibold text-slate-700 mb-1">
                                Supplier Challan / Invoice No <span class="text-rose-500">*</span>
                            </label>
                            <input
                                ref="challanInputRef"
                                v-model="supplierChallanNo"
                                type="text"
                                placeholder="e.g., INV-99421 / CH-2026"
                                @input="isDirty = true"
                                class="w-full px-3 py-2 bg-white border border-slate-200 rounded-lg text-xs font-mono text-slate-900 placeholder-slate-400 focus:border-indigo-500 focus:ring-2 focus:ring-indigo-500/20 focus:outline-none"
                            />
                        </div>

                        <div>
                            <label class="block text-xs font-semibold text-slate-700 mb-1">
                                Receiving Warehouse <span class="text-rose-500">*</span>
                            </label>
                            <select
                                v-model="warehouseId"
                                @change="isDirty = true"
                                class="w-full px-3 py-2 bg-white border border-slate-200 rounded-lg text-xs font-medium text-slate-800 focus:border-indigo-500 focus:outline-none"
                            >
                                <option v-for="wh in warehouses" :key="wh.id" :value="wh.id">
                                    {{ wh.name }}{{ wh.is_default ? ' (Default)' : '' }}
                                </option>
                            </select>
                        </div>

                        <div>
                            <label class="block text-xs font-semibold text-slate-700 mb-1">
                                Goods Receipt Ref (GRN)
                            </label>
                            <input
                                v-model="grnReference"
                                type="text"
                                placeholder="None (Unbilled GRN)"
                                @input="isDirty = true"
                                class="w-full px-3 py-2 bg-white border border-slate-200 rounded-lg text-xs font-mono text-slate-800 placeholder-slate-400 focus:border-indigo-500 focus:outline-none"
                            />
                        </div>
                    </div>
                </section>
            </div>

            <!-- SECTION 3: PRODUCT BARCODE SCAN & INLINE CATALOG PICKER -->
            <section class="bg-white border border-slate-200 rounded-xl overflow-hidden">
                <div class="p-4 border-b border-slate-200 space-y-3">
                    <div class="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                        <div class="flex items-center gap-2">
                            <h2 class="text-xs font-bold uppercase tracking-wider text-slate-500">
                                Product Scanner & Catalog Picker
                            </h2>
                            <span class="text-[11px] text-slate-400">
                                ({{ filteredCatalogProducts.length }} active products · Press
                                <kbd class="px-1 py-0.5 font-mono text-[10px] bg-slate-100 border border-slate-200 rounded">F3</kbd>
                                to scan)
                            </span>
                        </div>
                        <div class="flex flex-wrap items-center gap-2">
                            <button
                                type="button"
                                @click="openF3Modal(barcodeScanInput.trim() || productSearchTerm.trim())"
                                class="inline-flex items-center gap-1.5 px-3 py-1 text-xs font-semibold text-indigo-700 bg-indigo-50 border border-indigo-200 rounded-lg hover:bg-indigo-100 cursor-pointer"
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
                                class="inline-flex items-center gap-1.5 px-2.5 py-1 text-xs font-semibold text-slate-700 bg-white border border-slate-200 rounded-lg hover:bg-slate-50 cursor-pointer"
                            >
                                Camera Scan
                            </button>
                            <button
                                type="button"
                                @click="showCatalogPicker = !showCatalogPicker"
                                class="px-2.5 py-1 text-xs font-semibold text-slate-600 bg-slate-100 hover:bg-slate-200 rounded-lg cursor-pointer"
                            >
                                {{ showCatalogPicker ? 'Hide Catalog' : 'Show Catalog' }}
                            </button>
                        </div>
                    </div>

                    <div class="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-12 gap-3">
                        <!-- Barcode Scan Input -->
                        <div class="lg:col-span-4">
                            <div class="relative flex items-center">
                                <input
                                    ref="barcodeInputRef"
                                    v-model="barcodeScanInput"
                                    type="text"
                                    data-enter-custom="true"
                                    placeholder="Scan / type Barcode, SKU, or name & press Enter..."
                                    @keydown.enter.prevent="handleBarcodeScanEnter"
                                    class="w-full pl-3 pr-16 py-2 bg-white border border-slate-300 rounded-lg text-xs font-mono text-slate-900 placeholder-slate-400 focus:border-indigo-500 focus:ring-2 focus:ring-indigo-500/20 focus:outline-none"
                                />
                                <button
                                    type="button"
                                    @click="handleBarcodeScanEnter"
                                    class="absolute right-1.5 px-2.5 py-1 text-[11px] font-semibold text-white bg-slate-900 hover:bg-slate-800 rounded-md cursor-pointer"
                                >
                                    Scan
                                </button>
                            </div>
                        </div>

                        <!-- Search Catalog -->
                        <div class="lg:col-span-4">
                            <input
                                v-model="productSearchTerm"
                                type="text"
                                data-enter-custom="true"
                                placeholder="Filter catalog by product name, SKU, or barcode..."
                                @keydown.enter.prevent="
                                    () =>
                                        filteredCatalogProducts.length === 1
                                            ? addProductToLines(filteredCatalogProducts[0])
                                            : openF3Modal(productSearchTerm.trim())
                                "
                                class="w-full px-3 py-2 bg-slate-50 border border-slate-200 rounded-lg text-xs text-slate-800 placeholder-slate-400 focus:bg-white focus:border-indigo-500 focus:outline-none"
                            />
                        </div>

                        <!-- Category Filter -->
                        <div class="lg:col-span-2">
                            <select
                                v-model="selectedCategoryId"
                                class="w-full px-2.5 py-2 bg-slate-50 border border-slate-200 rounded-lg text-xs text-slate-700 focus:bg-white focus:border-indigo-500 focus:outline-none"
                            >
                                <option value="">All Categories</option>
                                <option v-for="cat in categories" :key="cat.id" :value="cat.id">{{ cat.name }}</option>
                            </select>
                        </div>

                        <!-- Brand Filter -->
                        <div class="lg:col-span-2">
                            <select
                                v-model="selectedBrandId"
                                class="w-full px-2.5 py-2 bg-slate-50 border border-slate-200 rounded-lg text-xs text-slate-700 focus:bg-white focus:border-indigo-500 focus:outline-none"
                            >
                                <option value="">All Brands</option>
                                <option v-for="br in brands" :key="br.id" :value="br.id">{{ br.name }}</option>
                            </select>
                        </div>
                    </div>
                </div>

                <!-- Inline Catalog Picker Table -->
                <div v-if="showCatalogPicker" class="max-h-56 overflow-y-auto">
                    <table class="min-w-full divide-y divide-slate-100 text-xs">
                        <thead class="bg-slate-50 sticky top-0 z-10 text-[10px] font-bold uppercase tracking-wider text-slate-500">
                            <tr>
                                <th class="px-3.5 py-2 text-left">Barcode / SKU</th>
                                <th class="px-3.5 py-2 text-left">Item / Size SL / Style</th>
                                <th class="px-3.5 py-2 text-left">Unit</th>
                                <th class="px-3.5 py-2 text-right">Current Stock (H-Stock)</th>
                                <th class="px-3.5 py-2 text-right">Purchase Cost ({{ currencySymbol }})</th>
                                <th class="px-3.5 py-2 text-right">Selling Price ({{ currencySymbol }})</th>
                                <th class="px-3.5 py-2 text-right">Action</th>
                            </tr>
                        </thead>
                        <tbody class="divide-y divide-slate-100 bg-white">
                            <tr
                                v-for="prod in filteredCatalogProducts.slice(0, 40)"
                                :key="prod.id"
                                class="hover:bg-slate-50 transition-colors"
                            >
                                <td class="px-3.5 py-2 font-mono text-[11px] text-slate-600">
                                    {{ prod.barcode || prod.sku || prod.product_code }}
                                </td>
                                <td class="px-3.5 py-2">
                                    <div class="font-semibold text-slate-900">
                                        {{ prod.name }}<span v-if="prod.size_style" class="text-slate-500 font-normal"> / {{ prod.size_style }}</span>
                                    </div>
                                </td>
                                <td class="px-3.5 py-2 font-mono text-slate-500">{{ prod.unit || 'PCS' }}</td>
                                <td class="px-3.5 py-2 text-right font-mono tabular-nums font-semibold text-slate-700">
                                    {{ getWarehouseStock(prod, warehouseId) }}
                                </td>
                                <td class="px-3.5 py-2 text-right font-mono tabular-nums text-slate-900">
                                    {{ fmtNum(prod.cost_price) }}
                                </td>
                                <td class="px-3.5 py-2 text-right font-mono tabular-nums text-slate-700">
                                    {{ fmtNum(prod.selling_price) }}
                                </td>
                                <td class="px-3.5 py-2 text-right">
                                    <button
                                        type="button"
                                        @click="addProductToLines(prod)"
                                        class="px-2.5 py-1 text-[11px] font-semibold text-indigo-700 bg-indigo-50 hover:bg-indigo-100 border border-indigo-200 rounded-md cursor-pointer"
                                    >
                                        + Add Item
                                    </button>
                                </td>
                            </tr>
                            <tr v-if="filteredCatalogProducts.length === 0">
                                <td colspan="7" class="px-4 py-6 text-center text-slate-400">
                                    No products matched your current filter.
                                </td>
                            </tr>
                        </tbody>
                    </table>
                </div>
            </section>

            <!-- SECTION 4: EDITABLE PURCHASE LINE ITEMS TABLE -->
            <section class="bg-white border border-slate-200 rounded-xl overflow-hidden">
                <div class="px-5 py-3.5 border-b border-slate-200 flex items-center justify-between">
                    <h2 class="text-xs font-bold uppercase tracking-wider text-slate-500">
                        Purchase Line Items ({{ lineItems.length }})
                    </h2>
                    <span class="text-[11px] text-slate-400">
                        Press <kbd class="px-1 py-0.5 font-mono text-[10px] bg-slate-100 border border-slate-200 rounded">Enter</kbd>
                        to jump to next column ·
                        <kbd class="px-1 py-0.5 font-mono text-[10px] bg-slate-100 border border-slate-200 rounded">Shift+Enter</kbd>
                        for previous
                    </span>
                </div>

                <div class="overflow-x-auto">
                    <table class="min-w-full divide-y divide-slate-200 text-xs">
                        <thead class="bg-slate-50 text-[11px] font-semibold uppercase tracking-wider text-slate-500">
                            <tr>
                                <th class="px-3 py-2.5 text-left w-10">#</th>
                                <th class="px-3 py-2.5 text-left min-w-[120px]">Barcode / SKU</th>
                                <th class="px-3 py-2.5 text-left min-w-[190px]">Item / Size SL / Style</th>
                                <th class="px-3 py-2.5 text-left w-16">Unit</th>
                                <th class="px-3 py-2.5 text-right w-20">H-Stock</th>
                                <th class="px-2 py-2.5 text-right w-24">Qty</th>
                                <th class="px-2 py-2.5 text-right w-28">Unit Cost ({{ currencySymbol }})</th>
                                <th class="px-2 py-2.5 text-right w-28">Selling ({{ currencySymbol }})</th>
                                <th class="px-2 py-2.5 text-right w-24">Discount ({{ currencySymbol }})</th>
                                <th
                                    class="px-2 py-2.5 text-right w-24"
                                    title="Saved to database for Product Sales & Govt VAT calculation only (not added to vendor purchase cost)"
                                >
                                    Sales VAT %
                                </th>
                                <th class="px-3 py-2.5 text-right min-w-[110px]">Line Total ({{ currencySymbol }})</th>
                                <th class="px-3 py-2.5 text-right w-20">GP %</th>
                                <th class="px-2 py-2.5 text-center w-12">Act</th>
                            </tr>
                        </thead>

                        <tbody v-if="lineItems.length > 0" class="divide-y divide-slate-100 bg-white">
                            <tr
                                v-for="(item, idx) in lineItems"
                                :key="item.uid"
                                class="hover:bg-slate-50/70 transition-colors"
                            >
                                <td class="px-3 py-2.5 font-mono text-slate-400">{{ idx + 1 }}</td>
                                <td class="px-3 py-2.5 font-mono text-[11px] text-slate-600">
                                    <div>{{ item.barcode || '—' }}</div>
                                    <div v-if="item.sku && item.sku !== item.barcode" class="text-[10px] text-slate-400">
                                        {{ item.sku }}
                                    </div>
                                </td>
                                <td class="px-3 py-2.5">
                                    <div class="font-semibold text-slate-900">
                                        {{ item.product_name }}<span v-if="item.size_style" class="text-slate-500 font-normal"> / {{ item.size_style }}</span>
                                    </div>
                                </td>
                                <td class="px-3 py-2.5 font-mono text-slate-500">{{ item.unit_name }}</td>
                                <td class="px-3 py-2.5 text-right font-mono tabular-nums text-slate-500">
                                    {{ item.current_stock }}
                                </td>
                                <td class="px-2 py-2 text-right">
                                    <input
                                        :id="`pi_qty_${item.uid}`"
                                        v-model.number="item.quantity"
                                        type="number"
                                        min="0.01"
                                        step="any"
                                        @input="isDirty = true"
                                        class="w-20 px-2 py-1 text-right bg-white border border-slate-200 rounded font-mono tabular-nums font-semibold text-slate-900 focus:border-indigo-500 focus:ring-2 focus:ring-indigo-500/20 focus:outline-none"
                                    />
                                </td>
                                <td class="px-2 py-2 text-right">
                                    <input
                                        v-model.number="item.unit_cost"
                                        type="number"
                                        min="0"
                                        step="0.01"
                                        @input="isDirty = true"
                                        class="w-24 px-2 py-1 text-right bg-white border border-slate-200 rounded font-mono tabular-nums text-slate-900 focus:border-indigo-500 focus:outline-none"
                                    />
                                </td>
                                <td class="px-2 py-2 text-right">
                                    <input
                                        v-model.number="item.selling_price"
                                        type="number"
                                        min="0"
                                        step="0.01"
                                        @input="isDirty = true"
                                        class="w-24 px-2 py-1 text-right bg-white border border-slate-200 rounded font-mono tabular-nums text-slate-900 focus:border-indigo-500 focus:outline-none"
                                    />
                                </td>
                                <td class="px-2 py-2 text-right">
                                    <input
                                        v-model.number="item.discount"
                                        type="number"
                                        min="0"
                                        step="0.01"
                                        @input="isDirty = true"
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
                                        title="Saved for Product Sales VAT only (not added to vendor cost)"
                                        @input="isDirty = true"
                                        class="w-20 px-2 py-1 text-right bg-white border border-slate-200 rounded font-mono tabular-nums text-slate-700 focus:border-indigo-500 focus:outline-none"
                                    />
                                </td>
                                <td class="px-3 py-2.5 text-right font-mono font-bold tabular-nums text-slate-900">
                                    {{ fmtMoney(lineTotalFor(item)) }}
                                </td>
                                <td
                                    class="px-3 py-2.5 text-right font-mono font-semibold tabular-nums"
                                    :class="
                                        gpPercentFor(item) < 0
                                            ? 'text-rose-600'
                                            : gpPercentFor(item) < 10
                                              ? 'text-amber-600'
                                              : 'text-emerald-700'
                                    "
                                >
                                    {{ gpPercentFor(item).toFixed(1) }}%
                                </td>
                                <td class="px-2 py-2.5 text-center">
                                    <button
                                        type="button"
                                        @click="removeLineItem(item.uid)"
                                        title="Remove item"
                                        class="p-1 text-slate-400 hover:text-rose-600 rounded cursor-pointer"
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
                                <td colspan="13" class="px-6 py-10 text-center text-slate-400">
                                    No purchase items added yet. Search or scan a barcode above — or import an open Purchase Order — to populate purchase lines.
                                </td>
                            </tr>
                        </tbody>

                        <tfoot v-if="lineItems.length > 0" class="bg-slate-50 border-t border-slate-200 text-xs font-semibold">
                            <tr>
                                <td colspan="5" class="px-3 py-2.5 text-slate-600">Totals</td>
                                <td class="px-3 py-2.5 text-right font-mono tabular-nums text-slate-900">
                                    {{ totals.totalQty }}
                                </td>
                                <td class="px-3 py-2.5 text-right font-mono tabular-nums text-slate-600">
                                    {{ fmtMoney(totals.grossSubtotal) }}
                                </td>
                                <td></td>
                                <td class="px-3 py-2.5 text-right font-mono tabular-nums text-rose-600">
                                    -{{ fmtMoney(totals.totalDiscount) }}
                                </td>
                                <td class="px-3 py-2.5 text-right font-mono tabular-nums text-slate-400">
                                    —
                                </td>
                                <td class="px-3 py-2.5 text-right font-mono font-bold tabular-nums text-slate-900">
                                    {{ fmtMoney(totals.grossSubtotal - totals.totalDiscount) }}
                                </td>
                                <td colspan="2"></td>
                            </tr>
                        </tfoot>
                    </table>
                </div>
            </section>

            <!-- SECTION 5: BOTTOM 2-COLUMN SPLIT (PAYMENT ALLOCATION LEFT / COST SUMMARY RIGHT) -->
            <div class="grid grid-cols-1 lg:grid-cols-12 gap-5 items-start">
                <!-- Left: Payment Method Allocation & Notes -->
                <div class="lg:col-span-7 space-y-5">
                    <section class="bg-white border border-slate-200 rounded-xl p-5 space-y-4">
                        <div class="flex flex-wrap items-center justify-between gap-2">
                            <h2 class="text-xs font-bold uppercase tracking-wider text-slate-500">
                                Payment Method Allocation
                            </h2>
                            <button
                                type="button"
                                @click="payFullAmount"
                                class="text-[11px] font-semibold text-indigo-600 hover:text-indigo-800 cursor-pointer"
                            >
                                Pay Full Amount ({{ fmtMoney(totals.grandTotal) }})
                            </button>
                        </div>

                        <!-- Payment Method Tabs -->
                        <div class="grid grid-cols-5 gap-2">
                            <button
                                v-for="m in ['CREDIT', 'CASH', 'BANK', 'CARD', 'MFS']"
                                :key="m"
                                type="button"
                                @click="paymentMethod = m"
                                class="py-2 text-xs font-bold rounded-lg border transition-colors cursor-pointer"
                                :class="
                                    paymentMethod === m
                                        ? 'bg-slate-900 text-white border-slate-900'
                                        : 'bg-white text-slate-600 border-slate-200 hover:bg-slate-50'
                                "
                            >
                                {{ m }}
                            </button>
                        </div>

                        <!-- Amount Paid + Supplier Due Ledger -->
                        <div class="grid grid-cols-1 sm:grid-cols-2 gap-4">
                            <div>
                                <label class="block text-xs font-semibold text-slate-700 mb-1">
                                    Amount Paid Now ({{ currencySymbol }})
                                </label>
                                <input
                                    v-model.number="amountPaid"
                                    type="number"
                                    min="0"
                                    :max="totals.grandTotal"
                                    step="0.01"
                                    :disabled="paymentMethod === 'CREDIT'"
                                    @input="isDirty = true"
                                    class="w-full px-3 py-2 bg-white border border-slate-200 rounded-lg text-sm font-mono font-bold tabular-nums text-slate-900 disabled:bg-slate-50 disabled:text-slate-400 focus:border-indigo-500 focus:outline-none"
                                />
                            </div>
                            <div class="px-3.5 py-2 bg-slate-50 border border-slate-200 rounded-lg flex flex-col justify-center">
                                <span class="text-[10px] font-bold uppercase tracking-wider text-slate-400">
                                    Current Voucher Due
                                </span>
                                <span
                                    class="text-base font-mono font-extrabold tabular-nums mt-0.5"
                                    :class="totals.outstanding > 0 ? 'text-rose-600' : 'text-emerald-700'"
                                >
                                    {{ fmtMoney(totals.outstanding) }}
                                </span>
                            </div>
                        </div>

                        <!-- Supplier Previous Due -> Present Outstanding Payable Strip -->
                        <div class="grid grid-cols-1 sm:grid-cols-2 gap-3 pt-1">
                            <div class="px-3.5 py-2.5 bg-amber-50/70 border border-amber-200/80 rounded-lg flex items-center justify-between">
                                <span class="text-[11px] font-semibold text-amber-900">Supplier Previous Due</span>
                                <span class="text-sm font-mono font-bold tabular-nums text-amber-900">
                                    {{ fmtMoney(totals.previousDue) }}
                                </span>
                            </div>
                            <div
                                class="px-3.5 py-2.5 border rounded-lg flex items-center justify-between"
                                :class="
                                    totals.presentOutstanding > 0
                                        ? 'bg-rose-50/80 border-rose-200 text-rose-800'
                                        : 'bg-emerald-50/80 border-emerald-200 text-emerald-800'
                                "
                            >
                                <span class="text-[11px] font-bold">Present Outstanding Payable</span>
                                <span class="text-sm font-mono font-extrabold tabular-nums">
                                    {{ fmtMoney(totals.presentOutstanding) }}
                                </span>
                            </div>
                        </div>

                        <!-- Dynamic Payment Reference Inputs -->
                        <div v-if="paymentMethod !== 'CREDIT'" class="grid grid-cols-1 sm:grid-cols-3 gap-3 pt-2 border-t border-slate-100">
                            <div>
                                <label class="block text-xs font-semibold text-slate-700 mb-1">
                                    Deduct From Account
                                </label>
                                <select
                                    v-model="financialAccountId"
                                    class="w-full px-2.5 py-2 bg-white border border-slate-200 rounded-lg text-xs text-slate-800 focus:border-indigo-500 focus:outline-none"
                                >
                                    <option v-for="acc in financialAccounts" :key="acc.id" :value="acc.id">
                                        {{ acc.name }} ({{ fmtMoney(acc.current_balance) }})
                                    </option>
                                </select>
                            </div>

                            <template v-if="paymentMethod === 'BANK'">
                                <div>
                                    <label class="block text-xs font-semibold text-slate-700 mb-1">Bank Name</label>
                                    <input
                                        v-model="bankName"
                                        type="text"
                                        placeholder="e.g., Dutch-Bangla Bank"
                                        class="w-full px-3 py-2 bg-white border border-slate-200 rounded-lg text-xs text-slate-900 focus:border-indigo-500 focus:outline-none"
                                    />
                                </div>
                                <div>
                                    <label class="block text-xs font-semibold text-slate-700 mb-1">
                                        Account # / Trx Ref
                                    </label>
                                    <input
                                        v-model="bankAccountNo"
                                        type="text"
                                        placeholder="Cheque / BEFTN / RTGS ref"
                                        class="w-full px-3 py-2 bg-white border border-slate-200 rounded-lg text-xs font-mono text-slate-900 focus:border-indigo-500 focus:outline-none"
                                    />
                                </div>
                            </template>

                            <template v-else-if="paymentMethod === 'CARD'">
                                <div class="sm:col-span-2">
                                    <label class="block text-xs font-semibold text-slate-700 mb-1">
                                        Card Last 4 Digits / Auth Code
                                    </label>
                                    <input
                                        v-model="cardLast4"
                                        type="text"
                                        maxlength="12"
                                        placeholder="e.g., 4242"
                                        class="w-full px-3 py-2 bg-white border border-slate-200 rounded-lg text-xs font-mono text-slate-900 focus:border-indigo-500 focus:outline-none"
                                    />
                                </div>
                            </template>

                            <template v-else-if="paymentMethod === 'MFS'">
                                <div>
                                    <label class="block text-xs font-semibold text-slate-700 mb-1">Provider</label>
                                    <select
                                        v-model="mfsProvider"
                                        class="w-full px-2.5 py-2 bg-white border border-slate-200 rounded-lg text-xs text-slate-800 focus:border-indigo-500 focus:outline-none"
                                    >
                                        <option value="bKash">bKash</option>
                                        <option value="Nagad">Nagad</option>
                                        <option value="Rocket">Rocket</option>
                                    </select>
                                </div>
                                <div>
                                    <label class="block text-xs font-semibold text-slate-700 mb-1">Trx ID</label>
                                    <input
                                        v-model="mfsTrxId"
                                        type="text"
                                        placeholder="e.g., 9H7A2B1C3D"
                                        class="w-full px-3 py-2 bg-white border border-slate-200 rounded-lg text-xs font-mono uppercase text-slate-900 focus:border-indigo-500 focus:outline-none"
                                    />
                                </div>
                            </template>
                        </div>

                        <!-- Notes / Remarks -->
                        <div class="pt-2 border-t border-slate-100">
                            <label class="block text-xs font-semibold text-slate-700 mb-1">Notes / Remarks</label>
                            <textarea
                                v-model="notes"
                                rows="2"
                                @input="isDirty = true"
                                placeholder="Delivery vehicle details, challan verification remarks, or payment notes..."
                                class="w-full px-3 py-2 bg-white border border-slate-200 rounded-lg text-xs text-slate-800 placeholder-slate-400 focus:border-indigo-500 focus:outline-none"
                            ></textarea>
                        </div>
                    </section>
                </div>

                <!-- Right: Purchase Cost Summary -->
                <section class="lg:col-span-5 bg-white border border-slate-200 rounded-xl p-5">
                    <h2 class="text-xs font-bold uppercase tracking-wider text-slate-500 mb-4">
                        Purchase Cost Summary
                    </h2>

                    <div class="space-y-2.5 text-xs">
                        <div class="flex items-center justify-between text-slate-600">
                            <span>Gross Purchase Subtotal</span>
                            <span class="font-mono font-semibold tabular-nums text-slate-900">
                                {{ fmtMoney(totals.grossSubtotal) }}
                            </span>
                        </div>

                        <div class="flex items-center justify-between text-slate-600">
                            <span>Total Item Discounts (-)</span>
                            <span class="font-mono font-semibold tabular-nums text-rose-600">
                                -{{ fmtMoney(totals.totalDiscount) }}
                            </span>
                        </div>

                        <div class="pt-2 border-t border-slate-100 space-y-2">
                            <div class="flex items-center justify-between gap-3">
                                <label class="text-slate-600">Shipping & Freight Charges (+)</label>
                                <input
                                    v-model.number="shippingCost"
                                    type="number"
                                    min="0"
                                    step="0.01"
                                    @input="isDirty = true"
                                    class="w-32 px-2.5 py-1.5 text-right bg-white border border-slate-200 rounded-lg font-mono tabular-nums text-slate-900 focus:border-indigo-500 focus:outline-none"
                                />
                            </div>
                            <div class="flex items-center justify-between gap-3">
                                <label class="text-slate-600">Other Handling Fees (+)</label>
                                <input
                                    v-model.number="otherCost"
                                    type="number"
                                    min="0"
                                    step="0.01"
                                    data-enter-custom="true"
                                    @input="isDirty = true"
                                    @keydown="handleOtherFeesKeyDown"
                                    class="w-32 px-2.5 py-1.5 text-right bg-white border border-slate-200 rounded-lg font-mono tabular-nums text-slate-900 focus:border-indigo-500 focus:outline-none"
                                />
                            </div>
                        </div>

                        <div class="mt-4 pt-3.5 border-t border-slate-200 flex items-center justify-between">
                            <div>
                                <div class="text-xs font-bold uppercase tracking-wider text-slate-900">
                                    Net Invoice Total
                                </div>
                                <div class="text-[11px] text-slate-400">
                                    {{ lineItems.length }} items · {{ totals.totalQty }} units
                                </div>
                            </div>
                            <div class="text-xl font-mono font-extrabold tabular-nums text-slate-900">
                                {{ fmtMoney(totals.grandTotal) }}
                            </div>
                        </div>

                        <div class="pt-3 border-t border-slate-100 space-y-1.5">
                            <div class="flex items-center justify-between text-amber-800 font-medium">
                                <span>Supplier Previous Due (+)</span>
                                <span class="font-mono font-semibold tabular-nums">{{ fmtMoney(totals.previousDue) }}</span>
                            </div>
                            <div class="flex items-center justify-between text-slate-700 font-semibold">
                                <span>Total Payable Amount</span>
                                <span class="font-mono font-bold tabular-nums">{{ fmtMoney(totals.totalPayableWithPrev) }}</span>
                            </div>
                            <div class="flex items-center justify-between text-emerald-700 font-semibold">
                                <span>Amount Paid ({{ paymentMethod }})</span>
                                <span class="font-mono tabular-nums">-{{ fmtMoney(totals.paid) }}</span>
                            </div>
                            <div
                                class="mt-2 px-3 py-2 rounded-lg border flex items-center justify-between"
                                :class="
                                    totals.presentOutstanding > 0
                                        ? 'bg-rose-50 border-rose-200 text-rose-700'
                                        : 'bg-emerald-50 border-emerald-200 text-emerald-700'
                                "
                            >
                                <span class="font-bold">Present Outstanding Payable</span>
                                <span class="font-mono text-sm font-extrabold tabular-nums">
                                    {{ fmtMoney(totals.presentOutstanding) }}
                                </span>
                            </div>
                        </div>
                    </div>

                    <div class="mt-5 pt-4 border-t border-slate-100 flex items-center justify-end gap-2">
                        <button
                            type="button"
                            :disabled="isSaving"
                            @click="savePurchaseInvoice(false)"
                            class="px-3.5 py-2 text-xs font-semibold text-slate-700 bg-slate-100 hover:bg-slate-200 rounded-lg transition-colors cursor-pointer"
                        >
                            Save Draft
                        </button>
                        <button
                            ref="savePostBtnRef"
                            type="button"
                            :disabled="isSaving"
                            @click="savePurchaseInvoice(true)"
                            class="px-4 py-2 text-xs font-semibold text-white bg-indigo-600 hover:bg-indigo-700 focus:outline-none focus:ring-2 focus:ring-indigo-500 focus:ring-offset-2 rounded-lg transition-colors cursor-pointer"
                        >
                            {{ isSaving ? 'Submitting...' : 'Submit for Approval' }}
                        </button>
                    </div>
                </section>
            </div>
        </div>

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
                            placeholder="e.g., Bashundhara Wholesale Traders"
                            class="w-full px-3 py-2 bg-white border border-slate-200 rounded-lg text-xs text-slate-900 focus:border-indigo-500 focus:outline-none"
                        />
                    </div>
                    <div>
                        <label class="block text-xs font-semibold text-slate-700 mb-1">Short Name / Code</label>
                        <input
                            v-model="quickSupplier.short_name"
                            type="text"
                            placeholder="e.g., BWT"
                            class="w-full px-3 py-2 bg-white border border-slate-200 rounded-lg text-xs font-mono uppercase text-slate-900 focus:border-indigo-500 focus:outline-none"
                        />
                    </div>
                    <div>
                        <label class="block text-xs font-semibold text-slate-700 mb-1">Contact Person</label>
                        <input
                            v-model="quickSupplier.contact_name"
                            type="text"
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
                        <label class="block text-xs font-semibold text-slate-700 mb-1">BIN / VAT Reg</label>
                        <input
                            v-model="quickSupplier.tax_number"
                            type="text"
                            class="w-full px-3 py-2 bg-white border border-slate-200 rounded-lg text-xs font-mono text-slate-900 focus:border-indigo-500 focus:outline-none"
                        />
                    </div>
                    <div class="sm:col-span-2">
                        <label class="block text-xs font-semibold text-slate-700 mb-1">Address</label>
                        <input
                            v-model="quickSupplier.address"
                            type="text"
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
        <!-- UNSAVED CHANGES CONFIRMATION MODAL                                  -->
        <!-- =================================================================== -->
        <Modal :show="isConfirmModalOpen" max-width="md" @close="isConfirmModalOpen = false">
            <div class="p-5 space-y-4">
                <h3 class="text-sm font-bold text-slate-900">Unsaved Purchase Changes</h3>
                <p class="text-xs text-slate-600">
                    {{
                        pendingConfirmAction === 'close'
                            ? 'You have unsaved items in this Purchase Entry. Are you sure you want to leave?'
                            : 'You have unsaved changes. Start a fresh Purchase Entry and discard current inputs?'
                    }}
                </p>
                <div class="flex items-center justify-end gap-2 pt-2">
                    <button
                        type="button"
                        @click="isConfirmModalOpen = false"
                        class="px-3.5 py-2 text-xs font-semibold text-slate-600 bg-slate-100 hover:bg-slate-200 rounded-lg cursor-pointer"
                    >
                        Stay Here
                    </button>
                    <button
                        type="button"
                        @click="confirmDiscardAction"
                        class="px-4 py-2 text-xs font-semibold text-white bg-rose-600 hover:bg-rose-700 rounded-lg cursor-pointer"
                    >
                        Discard & Continue
                    </button>
                </div>
            </div>
        </Modal>

        <!-- =================================================================== -->
        <!-- A4 PURCHASE VOUCHER PRINT MODAL                                     -->
        <!-- =================================================================== -->
        <Modal :show="isPrintModalOpen" max-width="4xl" @close="isPrintModalOpen = false">
            <div class="p-6 bg-white">
                <div class="flex items-center justify-between pb-3 mb-4 border-b border-slate-200 print:hidden">
                    <h3 class="text-sm font-bold text-slate-900">Purchase Entry Voucher</h3>
                    <div class="flex flex-wrap items-center gap-2">
                        <button
                            type="button"
                            @click="openBarcodeStickerPrint"
                            class="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-white bg-emerald-600 hover:bg-emerald-700 rounded-lg cursor-pointer"
                        >
                            <svg class="w-3.5 h-3.5" fill="none" viewBox="0 0 24 24" stroke="currentColor" stroke-width="2">
                                <path stroke-linecap="round" stroke-linejoin="round" d="M4 7v10M8 7v10M12 7v10M16 7v10M20 7v10" />
                            </svg>
                            Print Stickers ({{ totals.totalQty }})
                        </button>
                        <button
                            v-if="savedVoucher"
                            type="button"
                            @click="executeResetForm"
                            class="px-3 py-1.5 text-xs font-semibold text-indigo-700 bg-indigo-50 hover:bg-indigo-100 border border-indigo-200 rounded-lg cursor-pointer"
                        >
                            + Next Purchase Entry
                        </button>
                        <a
                            v-if="savedVoucherPdfUrl"
                            :href="savedVoucherPdfUrl"
                            target="_blank"
                            class="px-3.5 py-1.5 text-xs font-semibold text-white bg-slate-900 hover:bg-slate-800 rounded-lg cursor-pointer inline-flex items-center"
                        >
                            Print Voucher
                        </a>
                        <button
                            v-else
                            type="button"
                            @click="printVoucher"
                            class="px-3.5 py-1.5 text-xs font-semibold text-white bg-slate-900 hover:bg-slate-800 rounded-lg cursor-pointer"
                        >
                            Print Voucher
                        </button>
                        <Link
                            v-if="savedVoucher && savedVoucher.status !== 'APPROVED' && savedVoucher.status !== 'POSTED'"
                            :href="route('purchases.pending-approvals')"
                            class="px-3 py-1.5 text-xs font-semibold text-amber-800 bg-amber-50 hover:bg-amber-100 border border-amber-200 rounded-lg cursor-pointer inline-flex items-center"
                        >
                            Purchase Pending Approval
                        </Link>
                        <button
                            type="button"
                            @click="isPrintModalOpen = false"
                            class="px-3 py-1.5 text-xs font-semibold text-slate-600 bg-slate-100 hover:bg-slate-200 rounded-lg cursor-pointer"
                        >
                            Close
                        </button>
                    </div>
                </div>

                <div
                    v-if="savedVoucher && (savedVoucher.status === 'PENDING APPROVAL' || savedVoucher.status === 'DRAFT')"
                    class="mb-4 px-4 py-2.5 rounded-lg bg-amber-50 border border-amber-200 text-xs text-amber-900 flex flex-wrap items-center justify-between gap-2 print:hidden"
                >
                    <span>
                        <strong>Waiting for Approval:</strong> {{ savedVoucher.voucher_no }} is saved as <strong>{{ savedVoucher.status }}</strong>. Warehouse stock &amp; database are NOT updated until approved.
                    </span>
                </div>

                <!-- Modern Executive Invoice Voucher Document -->
                <div class="bg-white border border-slate-200 border-t-4 border-t-slate-900 rounded-lg p-6 sm:p-8 space-y-6 text-xs text-slate-800">
                    <!-- Voucher Header -->
                    <div class="flex flex-col sm:flex-row sm:items-start sm:justify-between gap-4 pb-5 border-b border-slate-200">
                        <div class="flex items-start gap-3.5">
                            <img
                                v-if="company.logo_url"
                                :src="company.logo_url"
                                :alt="company.legal_name || company.name"
                                class="w-11 h-11 rounded-lg object-contain border border-slate-200 bg-white shrink-0"
                            />
                            <div
                                v-else
                                class="w-10 h-10 rounded-lg bg-slate-900 text-white flex items-center justify-center font-extrabold text-sm tracking-tight shrink-0"
                            >
                                {{ companyMonogram }}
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
                                Purchase Invoice Voucher
                            </div>
                            <div class="font-mono font-bold text-xl text-slate-900 tracking-tight mt-0.5">
                                {{ previewVoucher.voucher_no }}
                            </div>
                            <div
                                class="text-[11px] font-bold uppercase tracking-wider mt-1"
                                :class="
                                    previewVoucher.status === 'APPROVED' || previewVoucher.status === 'POSTED'
                                        ? 'text-emerald-700'
                                        : 'text-amber-700'
                                "
                            >
                                {{ previewVoucher.status }}
                            </div>
                        </div>
                    </div>

                    <!-- Party, Reference & Dates Strip -->
                    <div class="grid grid-cols-1 sm:grid-cols-3 gap-4 bg-slate-50 border border-slate-200 rounded-lg p-4">
                        <div class="space-y-1">
                            <div class="text-[10px] font-bold uppercase tracking-wider text-slate-500 mb-1.5">
                                Supplier / Vendor
                            </div>
                            <div class="text-sm font-bold text-slate-900">{{ previewVoucher.supplier_name }}</div>
                            <div v-if="previewVoucher.supplier_code" class="flex justify-between text-[11px]">
                                <span class="text-slate-500">Code</span>
                                <span class="font-mono font-semibold text-slate-800">{{ previewVoucher.supplier_code }}</span>
                            </div>
                            <div v-if="previewVoucher.supplier_phone" class="flex justify-between text-[11px]">
                                <span class="text-slate-500">Phone</span>
                                <span class="font-mono font-semibold text-slate-800">{{ previewVoucher.supplier_phone }}</span>
                            </div>
                            <div v-if="previewVoucher.supplier_bin" class="flex justify-between text-[11px]">
                                <span class="text-slate-500">BIN / TIN</span>
                                <span class="font-mono font-semibold text-slate-800">{{ previewVoucher.supplier_bin }}</span>
                            </div>
                            <div v-if="previewVoucher.supplier_address" class="text-[11px] text-slate-600 pt-1">
                                {{ previewVoucher.supplier_address }}
                            </div>
                        </div>

                        <div class="sm:border-l sm:border-slate-200 sm:pl-4 space-y-1">
                            <div class="text-[10px] font-bold uppercase tracking-wider text-slate-500 mb-1.5">
                                Receipt & Reference
                            </div>
                            <div class="flex justify-between text-[11.5px]">
                                <span class="text-slate-500">Warehouse</span>
                                <span class="font-semibold text-slate-900">{{ previewVoucher.warehouse_name }}</span>
                            </div>
                            <div class="flex justify-between text-[11.5px]">
                                <span class="text-slate-500">Challan / Inv #</span>
                                <span class="font-mono font-semibold text-slate-900">{{ previewVoucher.challan_no }}</span>
                            </div>
                            <div class="flex justify-between text-[11.5px]">
                                <span class="text-slate-500">PO Ref</span>
                                <span class="font-mono text-slate-800">{{ previewVoucher.po_reference }}</span>
                            </div>
                            <div v-if="previewVoucher.grn_reference" class="flex justify-between text-[11.5px]">
                                <span class="text-slate-500">GRN Ref</span>
                                <span class="font-mono text-slate-800">{{ previewVoucher.grn_reference }}</span>
                            </div>
                        </div>

                        <div class="sm:border-l sm:border-slate-200 sm:pl-4 space-y-1">
                            <div class="text-[10px] font-bold uppercase tracking-wider text-slate-500 mb-1.5">
                                Dates & Settlement
                            </div>
                            <div class="flex justify-between text-[11.5px]">
                                <span class="text-slate-500">Purchase Date</span>
                                <span class="font-mono font-semibold text-slate-900">{{ previewVoucher.invoice_date }}</span>
                            </div>
                            <div class="flex justify-between text-[11.5px]">
                                <span class="text-slate-500">Due Date</span>
                                <span class="font-mono font-semibold text-slate-900">{{ previewVoucher.due_date || '—' }}</span>
                            </div>
                            <div class="flex justify-between text-[11.5px]">
                                <span class="text-slate-500">Payment Method</span>
                                <span class="font-mono font-semibold text-slate-900">{{ previewVoucher.payment_method }}</span>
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
                                <tr
                                    v-for="(it, idx) in previewVoucher.items"
                                    :key="idx"
                                    class="even:bg-slate-50/70"
                                >
                                    <td class="px-3 py-2.5 font-mono text-slate-400">{{ idx + 1 }}</td>
                                    <td class="px-3 py-2.5">
                                        <div class="font-semibold text-slate-900">
                                            {{ it.product_name }}<span v-if="it.size_style" class="text-slate-500 font-normal"> / {{ it.size_style }}</span>
                                        </div>
                                    </td>
                                    <td class="px-3 py-2.5 font-mono text-[11px] text-slate-500">
                                        {{ it.barcode || it.sku || '—' }}
                                    </td>
                                    <td class="px-3 py-2.5 text-right font-mono tabular-nums text-slate-800 whitespace-nowrap">
                                        {{ it.quantity }} <span class="text-[10px] text-slate-500">{{ it.unit_name }}</span>
                                    </td>
                                    <td class="px-3 py-2.5 text-right font-mono tabular-nums text-slate-800 whitespace-nowrap">
                                        {{ fmtMoney(it.unit_cost) }}
                                    </td>
                                    <td class="px-3 py-2.5 text-right font-mono tabular-nums text-slate-500 whitespace-nowrap">
                                        {{ Number(it.discount || 0) > 0 ? `-${fmtMoney(it.discount)}` : '—' }}
                                    </td>
                                    <td class="px-3 py-2.5 text-right font-mono font-bold tabular-nums text-slate-900 whitespace-nowrap">
                                        {{ fmtMoney(it.line_total) }}
                                    </td>
                                </tr>
                            </tbody>
                            <tfoot class="bg-slate-50 border-t border-slate-200 text-[11px] text-slate-600">
                                <tr>
                                    <td colspan="3" class="px-3 py-2 font-medium">
                                        Total Items: <strong class="text-slate-900">{{ previewVoucher.items.length }}</strong>
                                    </td>
                                    <td class="px-3 py-2 text-right font-mono font-bold text-slate-900 tabular-nums">
                                        {{ previewVoucher.items.reduce((s, r) => s + Number(r.quantity || 0), 0) }}
                                    </td>
                                    <td colspan="3"></td>
                                </tr>
                            </tfoot>
                        </table>
                    </div>

                    <!-- Bottom Split: Words & Remarks Left / Full Due Ledger Right -->
                    <div class="grid grid-cols-1 sm:grid-cols-12 gap-6 items-start">
                        <div class="sm:col-span-6 space-y-3.5">
                            <div class="p-3.5 bg-slate-50 border border-slate-200 rounded-lg">
                                <div class="text-[10px] font-bold uppercase tracking-wider text-slate-500 mb-1">
                                    {{ previewVoucher.present_outstanding_payable > 0 ? 'Present Outstanding Payable in Words' : 'Net Invoice Total in Words' }}
                                </div>
                                <div class="text-xs font-semibold text-slate-900 leading-relaxed">
                                    {{
                                        amountToWords(
                                            previewVoucher.present_outstanding_payable > 0
                                                ? previewVoucher.present_outstanding_payable
                                                : previewVoucher.grand_total
                                        )
                                    }}
                                </div>
                            </div>

                            <div class="text-[11.5px] text-slate-600 space-y-1">
                                <div class="font-bold uppercase tracking-wider text-slate-500 text-[10px]">
                                    Remarks & Settlement Notes
                                </div>
                                <p class="whitespace-pre-line">
                                    {{ previewVoucher.notes || 'Goods received, inspected, and verified against purchase terms.' }}
                                </p>
                                <p v-if="previewVoucher.payment_ref" class="font-mono text-[11px] font-semibold text-slate-700 pt-1">
                                    Payment Ref: {{ previewVoucher.payment_ref }}
                                </p>
                            </div>
                        </div>

                        <div class="sm:col-span-6 border border-slate-200 rounded-lg overflow-hidden bg-white">
                            <div class="divide-y divide-slate-100 text-xs">
                                <div class="flex justify-between px-3.5 py-2 text-slate-600">
                                    <span>Gross Subtotal</span>
                                    <span class="font-mono tabular-nums text-slate-900">{{ fmtMoney(previewVoucher.gross_subtotal) }}</span>
                                </div>
                                <div v-if="previewVoucher.total_discount > 0" class="flex justify-between px-3.5 py-2 text-slate-600">
                                    <span>Total Discount (-)</span>
                                    <span class="font-mono tabular-nums text-rose-700">-{{ fmtMoney(previewVoucher.total_discount) }}</span>
                                </div>
                                <div v-if="previewVoucher.shipping_cost > 0" class="flex justify-between px-3.5 py-2 text-slate-600">
                                    <span>Shipping & Freight (+)</span>
                                    <span class="font-mono tabular-nums text-slate-900">+{{ fmtMoney(previewVoucher.shipping_cost) }}</span>
                                </div>
                                <div v-if="previewVoucher.other_cost > 0" class="flex justify-between px-3.5 py-2 text-slate-600">
                                    <span>Other Handling Fees (+)</span>
                                    <span class="font-mono tabular-nums text-slate-900">+{{ fmtMoney(previewVoucher.other_cost) }}</span>
                                </div>
                                <div class="flex justify-between px-3.5 py-2.5 bg-slate-50 font-bold text-slate-900 border-t border-slate-200">
                                    <span>Net Invoice Total</span>
                                    <span class="font-mono tabular-nums">{{ fmtMoney(previewVoucher.grand_total) }}</span>
                                </div>
                                <div class="flex justify-between px-3.5 py-2 bg-amber-50/70 text-amber-900 font-semibold">
                                    <span>Supplier Previous Due (+)</span>
                                    <span class="font-mono tabular-nums">{{ fmtMoney(previewVoucher.previous_due) }}</span>
                                </div>
                                <div class="flex justify-between px-3.5 py-2 bg-slate-50 font-bold text-slate-900">
                                    <span>Total Payable Amount</span>
                                    <span class="font-mono tabular-nums">{{ fmtMoney(previewVoucher.total_payable_with_prev) }}</span>
                                </div>
                                <div class="flex justify-between px-3.5 py-2 text-emerald-700 font-semibold">
                                    <span>Amount Paid ({{ previewVoucher.payment_method }})</span>
                                    <span class="font-mono tabular-nums">-{{ fmtMoney(previewVoucher.amount_paid) }}</span>
                                </div>
                                <div
                                    class="flex items-center justify-between px-3.5 py-3 border-t-2"
                                    :class="
                                        previewVoucher.present_outstanding_payable > 0
                                            ? 'bg-rose-50 border-rose-200 text-rose-700'
                                            : 'bg-emerald-50 border-emerald-200 text-emerald-700'
                                    "
                                >
                                    <div>
                                        <div class="font-extrabold text-xs">Present Outstanding Payable</div>
                                        <div class="text-[10px] opacity-80">
                                            {{
                                                previewVoucher.present_outstanding_payable > 0
                                                    ? `Bill Due ${fmtMoney(previewVoucher.outstanding_payable)} + Prev Due ${fmtMoney(previewVoucher.previous_due)}`
                                                    : 'Supplier account settled'
                                            }}
                                        </div>
                                    </div>
                                    <span class="font-mono font-extrabold text-base tabular-nums">
                                        {{ fmtMoney(previewVoucher.present_outstanding_payable) }}
                                    </span>
                                </div>
                            </div>
                        </div>
                    </div>

                    <!-- Signatures & Footer -->
                    <div class="grid grid-cols-3 gap-8 pt-12 text-center text-[11px] font-semibold text-slate-600">
                        <div class="border-t border-slate-400 pt-2">Received By (Store)</div>
                        <div class="border-t border-slate-400 pt-2">Verified By (Accounts)</div>
                        <div class="border-t border-slate-400 pt-2">Supplier Signature</div>
                    </div>

                    <div class="pt-3 border-t border-slate-200 flex items-center justify-between text-[10.5px] text-slate-500">
                        <span>{{ company.invoice_footer || `Thank you for doing business with ${company.legal_name || company.name}.` }}</span>
                        <span class="font-mono">{{ previewVoucher.voucher_no }}</span>
                    </div>
                </div>
            </div>
        </Modal>

        <!-- =================================================================== -->
        <!-- F3 PRODUCT SEARCH MODAL                                             -->
        <!-- =================================================================== -->
        <Modal :show="isF3ModalOpen" max-width="4xl" @close="closeF3Modal">
            <div class="p-5 space-y-4" @keydown="handleF3KeyDown">
                <div class="flex items-center justify-between border-b border-slate-200 pb-3">
                    <div>
                        <h3 class="text-sm font-bold text-slate-900">Product Catalog Search (F3)</h3>
                        <p class="text-[11px] text-slate-500 mt-0.5">
                            Use <kbd class="px-1 py-0.5 bg-slate-100 border border-slate-200 rounded font-mono">↑</kbd>
                            <kbd class="px-1 py-0.5 bg-slate-100 border border-slate-200 rounded font-mono">↓</kbd> to
                            navigate, <kbd class="px-1 py-0.5 bg-slate-100 border border-slate-200 rounded font-mono">Enter</kbd>
                            to add product & jump to Qty,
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

                <div
                    ref="f3ListContainerRef"
                    class="max-h-[420px] overflow-y-auto border border-slate-200 rounded-lg divide-y divide-slate-100"
                >
                    <table class="min-w-full text-xs">
                        <thead class="bg-slate-50 sticky top-0 z-10 text-[11px] uppercase text-slate-500 font-semibold">
                            <tr>
                                <th class="px-3 py-2 text-left">Item / Size SL / Style</th>
                                <th class="px-3 py-2 text-left">Barcode / SKU</th>
                                <th class="px-3 py-2 text-left">Unit</th>
                                <th class="px-3 py-2 text-right">H-Stock</th>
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
                                    <div class="text-[10px] text-slate-400">{{ prod.sku || prod.product_code }}</div>
                                </td>
                                <td class="px-3 py-2 font-mono text-slate-500">{{ prod.unit || 'PCS' }}</td>
                                <td class="px-3 py-2 text-right font-mono tabular-nums font-semibold">
                                    {{ getWarehouseStock(prod, warehouseId) }}
                                </td>
                                <td class="px-3 py-2 text-right font-mono tabular-nums font-semibold">
                                    {{ fmtNum(prod.cost_price) }}
                                </td>
                                <td class="px-3 py-2 text-right font-mono tabular-nums text-slate-700">
                                    {{ fmtNum(prod.selling_price) }}
                                </td>
                            </tr>
                            <tr v-if="f3FilteredProducts.length === 0">
                                <td colspan="6" class="px-4 py-8 text-center text-slate-400">
                                    No products matched your search criteria.
                                </td>
                            </tr>
                        </tbody>
                    </table>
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
