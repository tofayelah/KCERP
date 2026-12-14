<script setup>
import { ref, computed, watch, nextTick, onMounted, onBeforeUnmount } from 'vue';
import { Head, router, usePage } from '@inertiajs/vue3';
import axios from 'axios';
import AppLayout from '@/Layouts/AppLayout.vue';
import SearchableSelect from '@/Components/SearchableSelect.vue';
import { useCloudSync } from '@/Utils/cloudSync';

const props = defineProps({
    products: { type: Array, default: () => [] },
    categories: { type: Array, default: () => [] },
    brands: { type: Array, default: () => [] },
    productGroups: { type: Array, default: () => [] },
    units: { type: Array, default: () => [] },
    suppliers: { type: Array, default: () => [] },
    warehouses: { type: Array, default: () => [] },
    taxComplianceRule: { type: Object, default: null },
    initialEditId: { type: Number, default: null },
});

const page = usePage();
const { scheduleCloudSync } = useCloudSync();

const currencySymbol = computed(() => page?.props?.currency?.symbol || '৳');

const liveTaxRule = ref({
    tax_rate: Number(
        props.taxComplianceRule?.tax_rate ??
            page?.props?.auth?.team?.tax_compliance_rule?.tax_rate ??
            15
    ),
    tax_type:
        props.taxComplianceRule?.tax_type ||
        page?.props?.auth?.team?.tax_compliance_rule?.tax_type ||
        'exclusive',
});

watch(
    () => [props.taxComplianceRule, page?.props?.auth?.team?.tax_compliance_rule],
    ([propRule, sharedRule]) => {
        const src = propRule || sharedRule;
        if (src) {
            liveTaxRule.value = {
                tax_rate: Number(src.tax_rate ?? 15),
                tax_type: src.tax_type || 'exclusive',
            };
        }
    },
    { deep: true }
);

const DEFAULT_CATALOG_COLUMNS = [
    { id: 'item', label: 'Item / Size SL / Style', minWidth: 170, defaultWidth: 250, align: 'left', canHide: false },
    { id: 'barcode', label: 'Barcode', minWidth: 120, defaultWidth: 165, align: 'left', canHide: true },
    { id: 'category_brand', label: 'Category & Brand', minWidth: 130, defaultWidth: 175, align: 'left', canHide: true },
    { id: 'cost', label: 'Cost', minWidth: 85, defaultWidth: 105, align: 'right', canHide: true },
    { id: 'retail', label: 'Retail', minWidth: 85, defaultWidth: 110, align: 'right', canHide: true },
    { id: 'vat', label: 'VAT (% / Amt)', minWidth: 105, defaultWidth: 125, align: 'right', canHide: true },
    { id: 'gp', label: 'GP %', minWidth: 65, defaultWidth: 82, align: 'center', canHide: true },
    { id: 'stock', label: 'Stock', minWidth: 70, defaultWidth: 88, align: 'right', canHide: true },
    { id: 'status', label: 'Status', minWidth: 80, defaultWidth: 92, align: 'center', canHide: true },
    { id: 'action', label: 'Action', minWidth: 96, defaultWidth: 108, align: 'right', canHide: false },
];

const COL_WIDTHS_KEY = 'retailcore_item_info_col_widths_v3';
const COL_VISIBILITY_KEY = 'retailcore_item_info_col_visibility_v3';
const WRAP_MODE_KEY = 'retailcore_item_info_wrap_mode_v2';

// Master Data Collections
const productsList = ref([...(props.products || [])]);
const categoriesList = ref([...(props.categories || [])]);
const brandsList = ref([...(props.brands || [])]);
const productGroupsList = ref([...(props.productGroups || [])]);
const unitsList = ref(
    props.units && props.units.length
        ? [...props.units]
        : [
              { id: 1, name: 'Pieces', short_name: 'pcs', allow_decimal: false },
              { id: 2, name: 'Box', short_name: 'box', allow_decimal: false },
              { id: 3, name: 'Kilogram', short_name: 'kg', allow_decimal: true },
          ]
);
const suppliersList = ref([...(props.suppliers || [])]);

// Page State
const isLoading = ref(false);
const isSaving = ref(false);
const feedback = ref(null);
let feedbackTimer = null;

// Form State
const editingId = ref(null);
const productType = ref('simple');
const categoryId = ref('');
const brandId = ref('');
const productGroupId = ref('');
const supplierId = ref('');
const productCode = ref('');
const sku = ref('');
const barcode = ref('');
const barcodeSource = ref('in_house'); // 'manufacturer' | 'in_house'
const barcodeFormat = ref('EAN-13'); // 'EAN-13' | 'UPC-A' | 'EAN-8' | 'CODE-128'
const inHouseFormat = ref('EAN-13'); // 'EAN-13' | 'CODE-128'
const alternateBarcode = ref('');
const showAlternateBarcode = ref(false);
const barcodeInputRef = ref(null);
const itemNameInputRef = ref(null);
const costPriceInputRef = ref(null);
const unitSelectRef = ref(null);
const categoryFieldRef = ref(null);
const fieldErrors = ref({});
const name = ref('');
const sizeStyle = ref('');
const unit = ref('pcs');
const reorderLevel = ref(10);
const taxRate = computed(() => Number(liveTaxRule.value?.tax_rate ?? 15));
const taxType = computed(() => liveTaxRule.value?.tax_type || 'exclusive');
const costPrice = ref(0);
const gpPercent = ref(20);
const retailPrice = ref(0);
const mrp = ref(0);
const status = ref('ACTIVE');
const description = ref('');

// Search & Filter State
const searchQuery = ref('');
const filterCategory = ref('ALL');
const filterBrand = ref('ALL');
const filterGroup = ref('ALL');
const filterStatus = ref('ALL');

const itemFormRef = ref(null);
const supplierModalFormRef = ref(null);

// Modals State
const showAddSupplierModal = ref(false);
const newSupplierName = ref('');
const newSupplierShortName = ref('');
const supplierShortManuallyEdited = ref(false);
const newSupplierContact = ref('');
const newSupplierPhone = ref('');
const newSupplierEmail = ref('');
const newSupplierTaxNumber = ref('');
const newSupplierOpeningBalance = ref(0);
const newSupplierAddress = ref('');
const quickSupplierLoading = ref(false);
const quickSupplierError = ref('');

const showAddCategoryModal = ref(false);
const newCatName = ref('');
const newCatCode = ref('');
const quickCatLoading = ref(false);
const quickCatError = ref('');

const showAddBrandModal = ref(false);
const newBrandName = ref('');
const newBrandCode = ref('');
const quickBrandLoading = ref(false);
const quickBrandError = ref('');

const showAddGroupModal = ref(false);
const newGroupName = ref('');
const newGroupCode = ref('');
const newGroupAllowDecimal = ref(false);
const quickGroupLoading = ref(false);
const quickGroupError = ref('');

const showAddUnitModal = ref(false);
const newUnitName = ref('');
const newUnitShort = ref('');
const newUnitAllowDecimal = ref(false);
const quickUnitLoading = ref(false);
const quickUnitError = ref('');

const viewProductDetail = ref(null);
const deleteCandidate = ref(null);
const isDeleting = ref(false);

// Searchable Dropdown Option Lists
const supplierOptions = computed(() =>
    suppliersList.value.map((s) => {
        const prefix = (s.short_name || generateSupplierShortName(s.name)).toUpperCase();
        return {
            value: Number(s.id),
            label: s.name,
            meta: prefix,
            searchText: `${s.name} ${prefix} ${s.phone || ''} ${s.contact_name || ''}`,
        };
    })
);

const categoryOptions = computed(() =>
    categoriesList.value.map((c) => ({
        value: Number(c.id),
        label: c.name,
        meta: c.code || '',
        searchText: `${c.name} ${c.code || ''}`,
    }))
);

const productGroupOptions = computed(() =>
    productGroupsList.value.map((g) => ({
        value: Number(g.id),
        label: g.name,
        meta: g.code || '',
        searchText: `${g.name} ${g.code || ''}`,
    }))
);

const brandOptions = computed(() =>
    brandsList.value.map((b) => ({
        value: Number(b.id),
        label: b.name,
        meta: b.code || '',
        searchText: `${b.name} ${b.code || ''}`,
    }))
);

watch(newSupplierName, (val) => {
    if (!supplierShortManuallyEdited.value) {
        newSupplierShortName.value = generateSupplierShortName(val);
    }
});

function openAddSupplierModal(prefillName = '') {
    newSupplierName.value = typeof prefillName === 'string' ? prefillName : '';
    supplierShortManuallyEdited.value = false;
    newSupplierShortName.value = newSupplierName.value ? generateSupplierShortName(newSupplierName.value) : '';
    newSupplierContact.value = '';
    newSupplierPhone.value = '';
    newSupplierEmail.value = '';
    newSupplierTaxNumber.value = '';
    newSupplierOpeningBalance.value = 0;
    newSupplierAddress.value = '';
    quickSupplierError.value = '';
    showAddSupplierModal.value = true;
    nextTick(() => {
        supplierModalFormRef.value?.querySelector('input[data-first-field="true"]')?.focus();
    });
}

function onSupplierShortNameInput(e) {
    const val = String(e.target.value || '').toUpperCase();
    newSupplierShortName.value = val;
    supplierShortManuallyEdited.value = val.trim().length > 0;
}

function handleSupplierModalKeyDown(e) {
    if (e.key !== 'Enter' && e.code !== 'NumpadEnter') return;
    const target = e.target;
    if (!target || !supplierModalFormRef.value) return;
    if (target.tagName === 'TEXTAREA' && e.shiftKey) return;
    if (target.tagName === 'BUTTON' && target.type === 'submit') return;
    if (['INPUT', 'SELECT', 'TEXTAREA'].includes(target.tagName)) {
        e.preventDefault();
        const selector =
            'input:not([type="hidden"]):not([disabled]), select:not([disabled]), textarea:not([disabled]), button[type="submit"]:not([disabled])';
        const focusables = Array.from(supplierModalFormRef.value.querySelectorAll(selector)).filter(
            (el) => el.offsetParent !== null
        );
        const idx = focusables.indexOf(target);
        if (idx >= 0 && idx < focusables.length - 1) {
            const nextEl = focusables[idx + 1];
            nextEl.focus();
            if (nextEl.tagName === 'INPUT' && !['checkbox', 'radio'].includes(nextEl.type)) {
                nextEl.select?.();
            }
        }
    }
}

// Dynamic Column Resizing & Visibility
function loadStoredJson(key, fallback) {
    try {
        const raw = localStorage.getItem(key);
        if (raw !== null) return JSON.parse(raw);
    } catch {
        // ignore storage errors
    }
    return fallback;
}

function saveStoredJson(key, value) {
    try {
        localStorage.setItem(key, JSON.stringify(value));
    } catch {
        // ignore storage errors
    }
}

const defaultWidthsMap = Object.fromEntries(DEFAULT_CATALOG_COLUMNS.map((c) => [c.id, c.defaultWidth]));
const defaultVisibilityMap = Object.fromEntries(DEFAULT_CATALOG_COLUMNS.map((c) => [c.id, true]));

const columnWidths = ref({ ...defaultWidthsMap, ...loadStoredJson(COL_WIDTHS_KEY, {}) });
const columnVisibility = ref({ ...defaultVisibilityMap, ...loadStoredJson(COL_VISIBILITY_KEY, {}) });
const isWrapText = ref(Boolean(loadStoredJson(WRAP_MODE_KEY, false)));
const showColumnMenu = ref(false);
const activeResizingCol = ref(null);
const columnMenuRef = ref(null);

const activeColumns = computed(() =>
    DEFAULT_CATALOG_COLUMNS.filter((col) => columnVisibility.value[col.id] !== false)
);

const totalTableWidth = computed(() =>
    activeColumns.value.reduce((sum, col) => sum + (columnWidths.value[col.id] || col.defaultWidth), 0)
);

function showFeedback(type, message) {
    feedback.value = { type, message };
    if (feedbackTimer) clearTimeout(feedbackTimer);
    feedbackTimer = setTimeout(() => {
        feedback.value = null;
    }, 4500);
}

// Supplier short-name & Barcode/SKU/Code generators
function generateSupplierShortName(supplierName) {
    const clean = String(supplierName || '').trim();
    if (!clean) return 'SUP';
    const words = clean
        .split(/\s+/)
        .map((w) => w.replace(/[^A-Za-z0-9]/g, ''))
        .filter(Boolean);
    if (words.length >= 2) {
        return words
            .slice(0, 3)
            .map((w) => w[0])
            .join('')
            .toUpperCase();
    }
    return clean.replace(/[^A-Za-z0-9]/g, '').slice(0, 3).toUpperCase() || 'SUP';
}

function getSupplierShortPrefix(supId) {
    const found = suppliersList.value.find((s) => Number(s.id) === Number(supId));
    if (!found) return 'SUP';
    return (found.short_name || generateSupplierShortName(found.name)).toUpperCase();
}

// GS1 Modulo-10 Check Digit & Dual Barcode (Manufacturer + In-House) Helpers
function computeGs1CheckDigit(digits) {
    const clean = String(digits || '').replace(/\D/g, '');
    let sum = 0;
    // Standard GS1 weighting from right to left (weight 3 on rightmost data digit, alternating 3, 1, 3, 1...)
    for (let i = clean.length - 1, pos = 0; i >= 0; i -= 1, pos += 1) {
        sum += Number(clean[i]) * (pos % 2 === 0 ? 3 : 1);
    }
    return (10 - (sum % 10)) % 10;
}

function detectBarcodeSymbology(code) {
    const clean = String(code || '').trim();
    if (/^\d{13}$/.test(clean)) return 'EAN-13';
    if (/^\d{12}$/.test(clean)) return 'UPC-A';
    if (/^\d{8}$/.test(clean)) return 'EAN-8';
    return 'CODE-128';
}

function verifyGs1CheckDigit(code) {
    const clean = String(code || '').trim();
    if (!/^\d+$/.test(clean)) return { applicable: false, valid: true, format: 'CODE-128' };
    if (clean.length === 13 || clean.length === 12 || clean.length === 8) {
        const expected = computeGs1CheckDigit(clean.slice(0, -1));
        const actual = Number(clean.slice(-1));
        return {
            applicable: true,
            valid: expected === actual,
            expected,
            format: clean.length === 13 ? 'EAN-13' : clean.length === 12 ? 'UPC-A' : 'EAN-8',
        };
    }
    return { applicable: false, valid: true, format: 'CODE-128' };
}

function generateInHouseEan13(supId) {
    const supNum = String(Number(supId) || 0).replace(/\D/g, '').slice(-4).padStart(4, '0');
    const existingSet = new Set(
        productsList.value.flatMap((p) => [
            String(p.barcode || '').trim().toLowerCase(),
            String(p.alternate_barcode || '').trim().toLowerCase(),
        ])
    );
    for (let attempt = 0; attempt < 20; attempt += 1) {
        const serial = String(Math.floor(100000 + Math.random() * 900000));
        const base12 = `20${supNum}${serial}`;
        const candidate = `${base12}${computeGs1CheckDigit(base12)}`;
        if (!existingSet.has(candidate.toLowerCase())) {
            return candidate;
        }
    }
    const fallbackBase12 = `20${supNum}${String(Date.now()).slice(-6)}`;
    return `${fallbackBase12}${computeGs1CheckDigit(fallbackBase12)}`;
}

function generateSupplierBarcode(supId, fmt = inHouseFormat.value) {
    if (fmt === 'CODE-128') {
        const prefix = getSupplierShortPrefix(supId);
        const digits = String(Math.floor(10000000 + Math.random() * 90000000));
        return `${prefix}-${digits}`;
    }
    return generateInHouseEan13(supId);
}

function generateAutoCodes(targetCatId = categoryId.value, targetBrandId = brandId.value, targetName = name.value, targetSupId = supplierId.value) {
    const nextNum = Math.floor(1000 + Math.random() * 9000);
    const code = `PRD-${nextNum}`;
    const selectedCat = categoriesList.value.find((c) => Number(c.id) === Number(targetCatId));
    const selectedBrand = brandsList.value.find((b) => Number(b.id) === Number(targetBrandId));
    const catPrefix = (selectedCat?.code || selectedCat?.name?.replace(/[^A-Za-z0-9]/g, '').slice(0, 3) || 'CAT').toUpperCase();
    const brandPrefix = (selectedBrand?.code || selectedBrand?.name?.replace(/[^A-Za-z0-9]/g, '').slice(0, 3) || 'BRD').toUpperCase();
    const namePart = targetName
        ? targetName.replace(/[^A-Za-z0-9]/g, '').slice(0, 3).toUpperCase() || 'ITM'
        : 'ITM';
    const randDigits = Math.floor(100 + Math.random() * 900);
    return {
        code,
        sku: `${brandPrefix}-${catPrefix}-${namePart}${randDigits}`,
        barcode: generateSupplierBarcode(targetSupId, inHouseFormat.value),
    };
}

const duplicateBarcodeMatch = computed(() => {
    const norm = String(barcode.value || '').trim().toLowerCase();
    if (!norm) return null;
    return (
        productsList.value.find((p) => {
            if (editingId.value && Number(p.id) === Number(editingId.value)) return false;
            const primary = String(p.barcode || '').trim().toLowerCase();
            const alt = String(p.alternate_barcode || '').trim().toLowerCase();
            return (primary && primary === norm) || (alt && alt === norm);
        }) || null
    );
});

const duplicateAltBarcodeMatch = computed(() => {
    const norm = String(alternateBarcode.value || '').trim().toLowerCase();
    if (!norm) return null;
    if (norm === String(barcode.value || '').trim().toLowerCase()) {
        return { name: 'Current item (same as Primary Barcode)', isSelf: true };
    }
    return (
        productsList.value.find((p) => {
            if (editingId.value && Number(p.id) === Number(editingId.value)) return false;
            const primary = String(p.barcode || '').trim().toLowerCase();
            const alt = String(p.alternate_barcode || '').trim().toLowerCase();
            return (primary && primary === norm) || (alt && alt === norm);
        }) || null
    );
});

const barcodeValidation = computed(() => {
    const clean = String(barcode.value || '').trim();
    if (!clean) {
        return {
            empty: true,
            format: barcodeSource.value === 'in_house' ? inHouseFormat.value : 'EAN-13',
            valid: barcodeSource.value === 'in_house',
            message: barcodeSource.value === 'manufacturer' ? 'Scan or enter original packet barcode' : '',
        };
    }
    const check = verifyGs1CheckDigit(clean);
    if (check.applicable && !check.valid) {
        return {
            empty: false,
            format: check.format,
            valid: false,
            message: `Invalid ${check.format} check digit (expected ending in ${check.expected})`,
        };
    }
    if (barcodeSource.value === 'in_house' && check.format === 'EAN-13' && /^2[0-9]/.test(clean)) {
        return {
            empty: false,
            format: 'EAN-13',
            valid: true,
            message: 'Valid GS1 In-Store EAN-13 (Prefix 20)',
        };
    }
    return {
        empty: false,
        format: check.format,
        valid: true,
        message: check.applicable ? `Valid ${check.format} (GS1 verified)` : `Format: ${check.format}`,
    };
});

function setBarcodeSource(mode) {
    if (mode === barcodeSource.value) return;
    barcodeSource.value = mode;
    if (mode === 'manufacturer') {
        // Clear auto-generated In-House barcode so scanner or manual entry is ready immediately
        const clean = String(barcode.value || '').trim();
        if (!clean || /^2[0-9]\d{11}$/.test(clean) || /^[A-Z0-9]{2,5}-\d{6,}$/.test(clean)) {
            barcode.value = '';
        }
        barcodeFormat.value = barcode.value ? detectBarcodeSymbology(barcode.value) : 'EAN-13';
        nextTick(() => {
            barcodeInputRef.value?.focus();
            barcodeInputRef.value?.select?.();
        });
    } else {
        barcodeFormat.value = inHouseFormat.value;
        barcode.value = generateSupplierBarcode(supplierId.value, inHouseFormat.value);
    }
}

function setInHouseFormat(fmt) {
    inHouseFormat.value = fmt;
    barcodeFormat.value = fmt;
    if (barcodeSource.value === 'in_house') {
        barcode.value = generateSupplierBarcode(supplierId.value, fmt);
    }
}

function handleManualBarcodeInput(val) {
    const clean = String(val || '').trim();
    barcode.value = clean;
    const detected = detectBarcodeSymbology(clean);
    barcodeFormat.value = detected;
    if (barcodeSource.value === 'in_house' && /^\d{8,14}$/.test(clean) && !/^2[0-9]/.test(clean)) {
        barcodeSource.value = 'manufacturer';
    }
}

const selectedSupplierPrefix = computed(() => (supplierId.value ? getSupplierShortPrefix(supplierId.value) : ''));

const unitNetProfit = computed(() => Number(retailPrice.value || 0) - Number(costPrice.value || 0));

function computeItemVatBreakdown(sellingPrice, rate, type) {
    const price = Math.max(0, Number(sellingPrice || 0));
    const vatRate = Math.max(0, Math.min(100, Number(rate || 0)));
    const vatType = ['exclusive', 'inclusive', 'exempt'].includes(String(type || '').toLowerCase())
        ? String(type).toLowerCase()
        : 'exclusive';
    if (vatType === 'exempt' || vatRate <= 0 || price <= 0) {
        return {
            taxRate: vatType === 'exempt' ? 0 : vatRate,
            taxType: vatType,
            shortType: vatType === 'exempt' ? 'Exempt' : vatType === 'inclusive' ? 'Incl' : 'Excl',
            vatAmount: 0,
            netPriceExclVat: Number(price.toFixed(2)),
            grossPriceInclVat: Number(price.toFixed(2)),
        };
    }
    if (vatType === 'inclusive') {
        const vatAmount = Number(((price * vatRate) / (100 + vatRate)).toFixed(2));
        return {
            taxRate: vatRate,
            taxType: vatType,
            shortType: 'Incl',
            vatAmount,
            netPriceExclVat: Number((price - vatAmount).toFixed(2)),
            grossPriceInclVat: Number(price.toFixed(2)),
        };
    }
    const vatAmount = Number(((price * vatRate) / 100).toFixed(2));
    return {
        taxRate: vatRate,
        taxType: vatType,
        shortType: 'Excl',
        vatAmount,
        netPriceExclVat: Number(price.toFixed(2)),
        grossPriceInclVat: Number((price + vatAmount).toFixed(2)),
    };
}

const liveVatBreakdown = computed(() =>
    computeItemVatBreakdown(retailPrice.value, taxRate.value, taxType.value)
);

function getItemVatInfo(prod) {
    const rate = Number(prod?.tax_rate ?? taxRate.value ?? 0);
    const type = prod?.tax_type || taxType.value || 'exclusive';
    const selling = Number(prod?.selling_price ?? prod?.unit_price ?? 0);
    const computed = computeItemVatBreakdown(selling, rate, type);
    if (prod && prod.vat_amount !== undefined && prod.vat_amount !== null) {
        return {
            ...computed,
            vatAmount: Number(prod.vat_amount),
            netPriceExclVat: Number(prod.net_price_excl_vat ?? computed.netPriceExclVat),
            grossPriceInclVat: Number(prod.gross_price_incl_vat ?? computed.grossPriceInclVat),
        };
    }
    return computed;
}

// Pricing & GP% Dynamic Calculation
function handleCostPriceChange(val) {
    const num = Math.max(0, Number(val) || 0);
    costPrice.value = num;
    if (num > 0 && fieldErrors.value.cost_price) {
        const next = { ...fieldErrors.value };
        delete next.cost_price;
        fieldErrors.value = next;
    }
    if (gpPercent.value !== 0) {
        const calcRetail = Number((num * (1 + gpPercent.value / 100)).toFixed(2));
        retailPrice.value = calcRetail;
        if (mrp.value === 0 || mrp.value < calcRetail) {
            mrp.value = calcRetail;
        }
    } else if (retailPrice.value > 0 && num > 0) {
        gpPercent.value = Number((((retailPrice.value - num) / num) * 100).toFixed(2));
    }
}

function handleGpPercentChange(val) {
    const num = Number(val) || 0;
    gpPercent.value = num;
    if (costPrice.value > 0) {
        const calcRetail = Number((costPrice.value * (1 + num / 100)).toFixed(2));
        retailPrice.value = calcRetail;
        if (mrp.value === 0 || mrp.value < calcRetail) {
            mrp.value = calcRetail;
        }
    }
}

function handleRetailPriceChange(val) {
    const num = Math.max(0, Number(val) || 0);
    retailPrice.value = num;
    if (costPrice.value > 0) {
        gpPercent.value = Number((((num - costPrice.value) / costPrice.value) * 100).toFixed(2));
    }
    if (mrp.value === 0 || mrp.value < num) {
        mrp.value = num;
    }
}

function handleCategoryChange(val) {
    categoryId.value = val ? Number(val) : '';
    if (categoryId.value && fieldErrors.value.category_id) {
        const next = { ...fieldErrors.value };
        delete next.category_id;
        fieldErrors.value = next;
    }
    if (!editingId.value) {
        const auto = generateAutoCodes(categoryId.value, brandId.value, name.value, supplierId.value);
        sku.value = auto.sku;
        if (!productCode.value) productCode.value = auto.code;
        if (barcodeSource.value === 'in_house' && !barcode.value) {
            barcode.value = auto.barcode;
            barcodeFormat.value = inHouseFormat.value;
        }
    }
}

function handleBrandChange(val) {
    brandId.value = val ? Number(val) : '';
    if (!editingId.value) {
        const auto = generateAutoCodes(categoryId.value, brandId.value, name.value, supplierId.value);
        sku.value = auto.sku;
        if (!productCode.value) productCode.value = auto.code;
        if (barcodeSource.value === 'in_house' && !barcode.value) {
            barcode.value = auto.barcode;
            barcodeFormat.value = inHouseFormat.value;
        }
    }
}

function handleSupplierChange(val) {
    supplierId.value = val ? Number(val) : '';
    if (barcodeSource.value === 'in_house' && (!editingId.value || !barcode.value)) {
        barcode.value = generateSupplierBarcode(supplierId.value, inHouseFormat.value);
        barcodeFormat.value = inHouseFormat.value;
    }
}

function regenerateBarcode() {
    barcodeSource.value = 'in_house';
    barcodeFormat.value = inHouseFormat.value;
    barcode.value = generateSupplierBarcode(supplierId.value, inHouseFormat.value);
}

function regenerateSkuAndCode() {
    const auto = generateAutoCodes(categoryId.value, brandId.value, name.value, supplierId.value);
    productCode.value = auto.code;
    sku.value = auto.sku;
}

function handleResetForm() {
    editingId.value = null;
    fieldErrors.value = {};
    productType.value = 'simple';
    name.value = '';
    sizeStyle.value = '';
    description.value = '';
    costPrice.value = 0;
    gpPercent.value = 20;
    retailPrice.value = 0;
    mrp.value = 0;
    reorderLevel.value = 10;
    status.value = 'ACTIVE';
    alternateBarcode.value = '';
    showAlternateBarcode.value = false;

    categoryId.value = categoriesList.value.length > 0 ? Number(categoriesList.value[0].id) : '';
    brandId.value = brandsList.value.length > 0 ? Number(brandsList.value[0].id) : '';
    productGroupId.value = '';
    supplierId.value = suppliersList.value.length > 0 ? Number(suppliersList.value[0].id) : '';
    unit.value = unitsList.value.length > 0 ? unitsList.value[0].short_name : 'pcs';

    barcodeSource.value = 'in_house';
    const auto = generateAutoCodes(categoryId.value, brandId.value, '', supplierId.value);
    productCode.value = auto.code;
    sku.value = auto.sku;
    barcode.value = auto.barcode;
    barcodeFormat.value = inHouseFormat.value;
}

function focusItemNameInput() {
    nextTick(() => {
        const el = itemNameInputRef.value;
        if (el) {
            el.focus();
            el.scrollIntoView?.({ block: 'center', behavior: 'smooth' });
            el.select?.();
        }
    });
}

function resetForNextEntry() {
    editingId.value = null;
    fieldErrors.value = {};
    name.value = '';
    sizeStyle.value = '';
    description.value = '';
    costPrice.value = 0;
    gpPercent.value = 20;
    retailPrice.value = 0;
    mrp.value = 0;
    reorderLevel.value = 10;
    status.value = 'ACTIVE';
    alternateBarcode.value = '';
    showAlternateBarcode.value = false;

    barcodeSource.value = 'in_house';
    const auto = generateAutoCodes(categoryId.value, brandId.value, '', supplierId.value);
    productCode.value = auto.code;
    sku.value = auto.sku;
    barcode.value = auto.barcode;
    barcodeFormat.value = inHouseFormat.value;
    focusItemNameInput();
}

function populateFormForEdit(prod) {
    if (!prod) return;
    editingId.value = Number(prod.id);
    fieldErrors.value = {};
    productType.value = prod.product_type || 'simple';
    categoryId.value = prod.category_id ? Number(prod.category_id) : '';
    brandId.value = prod.brand_id ? Number(prod.brand_id) : '';
    productGroupId.value = prod.product_group_id ? Number(prod.product_group_id) : '';
    supplierId.value = prod.supplier_id ? Number(prod.supplier_id) : '';
    productCode.value = prod.product_code || `PRD-${String(prod.id).padStart(4, '0')}`;
    sku.value = prod.sku || '';
    const inferredSource =
        prod.barcode_source === 'manufacturer' || prod.barcode_source === 'in_house'
            ? prod.barcode_source
            : /^\d{8,14}$/.test(String(prod.barcode || '').trim()) && !/^2[0-9]/.test(String(prod.barcode || '').trim())
            ? 'manufacturer'
            : 'in_house';
    barcodeSource.value = inferredSource;
    barcode.value = prod.barcode || (inferredSource === 'in_house' ? generateSupplierBarcode(prod.supplier_id, inHouseFormat.value) : '');
    const fmt = prod.barcode_format || detectBarcodeSymbology(barcode.value);
    barcodeFormat.value = fmt;
    if (inferredSource === 'in_house' && (fmt === 'EAN-13' || fmt === 'CODE-128')) {
        inHouseFormat.value = fmt;
    }
    alternateBarcode.value = prod.alternate_barcode || '';
    showAlternateBarcode.value = Boolean(prod.alternate_barcode);
    name.value = prod.name || '';
    sizeStyle.value = prod.size_style || '';
    unit.value = prod.unit || 'pcs';
    reorderLevel.value = Number(prod.reorder_level ?? 10);
    const cPrice = Number(prod.cost_price ?? 0);
    const rPrice = Number(prod.selling_price ?? prod.unit_price ?? 0);
    const mPrice = Number(prod.mrp ?? rPrice);
    costPrice.value = cPrice;
    retailPrice.value = rPrice;
    mrp.value = mPrice;
    gpPercent.value = cPrice > 0 ? Number((((rPrice - cPrice) / cPrice) * 100).toFixed(2)) : 20;
    status.value = prod.is_active === false || prod.status === 'INACTIVE' ? 'INACTIVE' : 'ACTIVE';
    description.value = prod.description || '';
}

// Keyboard Navigation: Enter (and NumpadEnter) moves focus to the next field; Shift+Enter moves back
function focusRelativeField(sourceEl, shiftKey = false) {
    const formEl = itemFormRef.value || sourceEl?.closest?.('form');
    if (!formEl || !sourceEl) return;
    const selector =
        'input:not([type="hidden"]):not([disabled]):not([readonly]), select:not([disabled]), button[type="submit"]:not([disabled])';
    const elements = Array.from(formEl.querySelectorAll(selector)).filter(
        (el) => el.tabIndex !== -1 && el.offsetParent !== null
    );

    const idx = elements.indexOf(sourceEl);
    if (idx === -1) return;

    const nextIdx = shiftKey ? idx - 1 : idx + 1;
    if (nextIdx >= 0 && nextIdx < elements.length) {
        const nextEl = elements[nextIdx];
        nextEl.focus();
        nextEl.scrollIntoView?.({ block: 'nearest', behavior: 'smooth' });
        if (nextEl.tagName === 'INPUT' && nextEl.type !== 'checkbox' && nextEl.type !== 'radio') {
            nextEl.select?.();
        }
    }
}

function handleFormKeyDown(e) {
    if (e.key !== 'Enter' && e.code !== 'NumpadEnter') return;
    const target = e.target;
    if (!target || target.tagName === 'TEXTAREA') return;
    // SearchableSelect handles its own Enter to pick option & emit advance
    if (target.dataset?.searchableSelect === 'true') return;
    // Allow Enter to trigger the Save/Update submit button directly
    if (target.tagName === 'BUTTON') {
        if (target.type === 'submit') return;
        e.preventDefault();
        return;
    }

    e.preventDefault();
    e.stopPropagation();
    focusRelativeField(target, e.shiftKey);
}

// Data Refresh
async function refreshCatalogData() {
    isLoading.value = true;
    try {
        const res = await axios.get('/products/item-information/data', {
            headers: { Accept: 'application/json' },
        });
        if (Array.isArray(res.data?.products)) productsList.value = res.data.products;
        if (Array.isArray(res.data?.categories)) categoriesList.value = res.data.categories;
        if (Array.isArray(res.data?.brands)) brandsList.value = res.data.brands;
        if (Array.isArray(res.data?.productGroups)) productGroupsList.value = res.data.productGroups;
        if (Array.isArray(res.data?.units) && res.data.units.length) unitsList.value = res.data.units;
        if (Array.isArray(res.data?.suppliers)) suppliersList.value = res.data.suppliers;
        if (res.data?.taxComplianceRule) {
            liveTaxRule.value = {
                tax_rate: Number(res.data.taxComplianceRule.tax_rate ?? 15),
                tax_type: res.data.taxComplianceRule.tax_type || 'exclusive',
            };
        }
        showFeedback('success', 'Item master catalog refreshed.');
    } catch (err) {
        showFeedback('error', err.response?.data?.message || 'Failed to refresh catalog data.');
    } finally {
        isLoading.value = false;
    }
}

function clearFieldError(field) {
    if (fieldErrors.value[field]) {
        const next = { ...fieldErrors.value };
        delete next[field];
        fieldErrors.value = next;
    }
}

watch(name, (val) => {
    if (String(val || '').trim()) clearFieldError('name');
});

watch(unit, (val) => {
    if (String(val || '').trim()) clearFieldError('unit');
});

watch(barcode, (val) => {
    if (String(val || '').trim()) clearFieldError('barcode');
});

// Submit Item (Create or Update)
async function handleSubmit() {
    const errors = {};
    const missingLabels = [];
    let firstMissingKey = null;

    if (!categoryId.value) {
        errors.category_id = 'Category select korte hobe (Required).';
        missingLabels.push('Category');
        if (!firstMissingKey) firstMissingKey = 'category_id';
    }
    if (barcodeSource.value === 'manufacturer' && !String(barcode.value || '').trim()) {
        errors.barcode = 'Manufacturer Barcode dite hobe (Scan or enter barcode).';
        missingLabels.push('Manufacturer Barcode');
        if (!firstMissingKey) firstMissingKey = 'barcode';
    }
    if (!String(name.value || '').trim()) {
        errors.name = 'Item Name / Product Title dite hobe (Required).';
        missingLabels.push('Item Name / Product Title');
        if (!firstMissingKey) firstMissingKey = 'name';
    }
    if (!String(unit.value || '').trim()) {
        errors.unit = 'Unit select korte hobe (Required).';
        missingLabels.push('Unit');
        if (!firstMissingKey) firstMissingKey = 'unit';
    }
    if (!Number(costPrice.value) || Number(costPrice.value) <= 0) {
        errors.cost_price = `Cost (${currencySymbol.value}) dite hobe (0 er beshi hote hobe).`;
        missingLabels.push(`Cost (${currencySymbol.value})`);
        if (!firstMissingKey) firstMissingKey = 'cost_price';
    }

    fieldErrors.value = errors;

    if (missingLabels.length > 0) {
        showFeedback(
            'error',
            `Data save hoyni — ei mandatory field-gulote data dite hobe: ${missingLabels.join(', ')}.`
        );
        nextTick(() => {
            if (firstMissingKey === 'category_id') {
                const input = categoryFieldRef.value?.querySelector('input');
                input?.focus();
                categoryFieldRef.value?.scrollIntoView?.({ block: 'center', behavior: 'smooth' });
            } else if (firstMissingKey === 'barcode') {
                barcodeInputRef.value?.focus();
                barcodeInputRef.value?.scrollIntoView?.({ block: 'center', behavior: 'smooth' });
            } else if (firstMissingKey === 'name') {
                focusItemNameInput();
            } else if (firstMissingKey === 'unit') {
                unitSelectRef.value?.focus();
                unitSelectRef.value?.scrollIntoView?.({ block: 'center', behavior: 'smooth' });
            } else if (firstMissingKey === 'cost_price') {
                costPriceInputRef.value?.focus();
                costPriceInputRef.value?.select?.();
                costPriceInputRef.value?.scrollIntoView?.({ block: 'center', behavior: 'smooth' });
            }
        });
        return;
    }
    if (duplicateBarcodeMatch.value) {
        fieldErrors.value = { barcode: `Duplicate Barcode: already assigned to "${duplicateBarcodeMatch.value.name}".` };
        showFeedback('error', `Duplicate Barcode: already assigned to "${duplicateBarcodeMatch.value.name}".`);
        barcodeInputRef.value?.focus();
        return;
    }
    if (duplicateAltBarcodeMatch.value) {
        showFeedback('error', `Duplicate Alternate Barcode: already used by "${duplicateAltBarcodeMatch.value.name}".`);
        return;
    }
    isSaving.value = true;
    try {
        const cleanBarcodeVal = String(barcode.value || '').trim();
        const payload = {
            product_code: productCode.value,
            product_type: productType.value,
            category_id: categoryId.value || null,
            brand_id: brandId.value || null,
            product_group_id: productGroupId.value || null,
            supplier_id: supplierId.value || null,
            sku: sku.value,
            barcode: cleanBarcodeVal,
            barcode_source: barcodeSource.value,
            barcode_format: barcodeFormat.value || detectBarcodeSymbology(cleanBarcodeVal),
            alternate_barcode: String(alternateBarcode.value || '').trim(),
            name: name.value.trim(),
            size_style: sizeStyle.value.trim(),
            unit: unit.value || 'pcs',
            reorder_level: Number(reorderLevel.value || 0),
            tax_rate: Number(taxRate.value || 0),
            tax_type: taxType.value,
            vat_amount: liveVatBreakdown.value.vatAmount,
            net_price_excl_vat: liveVatBreakdown.value.netPriceExclVat,
            gross_price_incl_vat: liveVatBreakdown.value.grossPriceInclVat,
            cost_price: Number(costPrice.value || 0),
            selling_price: Number(retailPrice.value || 0),
            unit_price: Number(retailPrice.value || 0),
            mrp: Number(mrp.value || retailPrice.value || 0),
            status: status.value,
            is_active: status.value === 'ACTIVE',
            description: description.value.trim(),
        };

        if (editingId.value) {
            const res = await axios.put(route('products.update', editingId.value), payload, {
                headers: { Accept: 'application/json' },
            });
            const updated = res.data?.product;
            if (updated) {
                const idx = productsList.value.findIndex((p) => Number(p.id) === Number(updated.id));
                if (idx >= 0) {
                    productsList.value.splice(idx, 1, updated);
                } else {
                    productsList.value.unshift(updated);
                }
            }
            scheduleCloudSync();
            resetForNextEntry();
            showFeedback('success', res.data?.message || `Item "${payload.name}" updated successfully.`);
        } else {
            const res = await axios.post(route('products.store'), payload, {
                headers: { Accept: 'application/json' },
            });
            const created = res.data?.product;
            if (created) {
                productsList.value = [created, ...productsList.value.filter((p) => Number(p.id) !== Number(created.id))];
            }
            scheduleCloudSync();
            filterCategory.value = 'ALL';
            filterBrand.value = 'ALL';
            filterGroup.value = 'ALL';
            filterStatus.value = 'ALL';
            searchQuery.value = '';
            resetForNextEntry();
            showFeedback('success', res.data?.message || `Item "${payload.name}" saved successfully.`);
        }
    } catch (err) {
        showFeedback('error', err.response?.data?.message || 'Failed to save item master entry.');
    } finally {
        isSaving.value = false;
    }
}

// Delete Item (Safe in-app confirmation modal)
function requestDeleteProduct(prod) {
    deleteCandidate.value = prod;
}

async function confirmDeleteProduct() {
    if (!deleteCandidate.value || isDeleting.value) return;
    isDeleting.value = true;
    const target = deleteCandidate.value;
    try {
        const res = await axios.delete(route('products.destroy', target.id), {
            headers: { Accept: 'application/json' },
        });
        productsList.value = productsList.value.filter((p) => Number(p.id) !== Number(target.id));
        if (editingId.value === Number(target.id)) {
            handleResetForm();
        }
        if (viewProductDetail.value && Number(viewProductDetail.value.id) === Number(target.id)) {
            viewProductDetail.value = null;
        }
        deleteCandidate.value = null;
        scheduleCloudSync();
        showFeedback('success', res.data?.message || `Item "${target.name}" deleted.`);
    } catch (err) {
        showFeedback('error', err.response?.data?.message || 'Failed to delete item.');
    } finally {
        isDeleting.value = false;
    }
}

// Inline Quick Add: Supplier
async function submitQuickSupplier() {
    const trimmed = newSupplierName.value.trim();
    if (!trimmed || quickSupplierLoading.value) return;
    quickSupplierLoading.value = true;
    quickSupplierError.value = '';
    try {
        const res = await axios.post(
            route('vendors.store'),
            {
                name: trimmed,
                short_name: (newSupplierShortName.value.trim() || generateSupplierShortName(trimmed)).toUpperCase(),
                contact_name: newSupplierContact.value.trim(),
                phone: newSupplierPhone.value.trim(),
                email: newSupplierEmail.value.trim(),
                tax_number: newSupplierTaxNumber.value.trim(),
                opening_balance: Number(newSupplierOpeningBalance.value || 0),
                address: newSupplierAddress.value.trim(),
                is_active: true,
            },
            { headers: { Accept: 'application/json' } }
        );
        const created = res.data?.supplier || res.data?.vendor;
        if (created && created.id) {
            suppliersList.value = [created, ...suppliersList.value.filter((s) => Number(s.id) !== Number(created.id))];
            handleSupplierChange(created.id);
        }
        showAddSupplierModal.value = false;
        scheduleCloudSync();
        showFeedback('success', `Supplier "${trimmed}" added and selected.`);
    } catch (err) {
        quickSupplierError.value = err.response?.data?.message || 'Failed to create supplier.';
    } finally {
        quickSupplierLoading.value = false;
    }
}

// Inline Quick Add: Category
async function submitQuickCategory() {
    const trimmed = newCatName.value.trim();
    if (!trimmed || quickCatLoading.value) return;
    quickCatLoading.value = true;
    quickCatError.value = '';
    try {
        const res = await axios.post(
            route('products.categories.store'),
            { name: trimmed, code: newCatCode.value.trim().toUpperCase() },
            { headers: { Accept: 'application/json' } }
        );
        const created = res.data?.category;
        if (created && created.id) {
            categoriesList.value = [created, ...categoriesList.value.filter((c) => Number(c.id) !== Number(created.id))];
            handleCategoryChange(created.id);
        }
        showAddCategoryModal.value = false;
        newCatName.value = '';
        newCatCode.value = '';
        scheduleCloudSync();
        showFeedback('success', `Category "${trimmed}" added.`);
    } catch (err) {
        quickCatError.value = err.response?.data?.message || 'Failed to create category.';
    } finally {
        quickCatLoading.value = false;
    }
}

// Inline Quick Add: Brand
async function submitQuickBrand() {
    const trimmed = newBrandName.value.trim();
    if (!trimmed || quickBrandLoading.value) return;
    quickBrandLoading.value = true;
    quickBrandError.value = '';
    try {
        const res = await axios.post(
            route('products.brands.store'),
            { name: trimmed, code: newBrandCode.value.trim().toUpperCase() },
            { headers: { Accept: 'application/json' } }
        );
        const created = res.data?.brand;
        if (created && created.id) {
            brandsList.value = [created, ...brandsList.value.filter((b) => Number(b.id) !== Number(created.id))];
            handleBrandChange(created.id);
        }
        showAddBrandModal.value = false;
        newBrandName.value = '';
        newBrandCode.value = '';
        scheduleCloudSync();
        showFeedback('success', `Brand "${trimmed}" added.`);
    } catch (err) {
        quickBrandError.value = err.response?.data?.message || 'Failed to create brand.';
    } finally {
        quickBrandLoading.value = false;
    }
}

// Inline Quick Add: Product Group
async function submitQuickGroup() {
    const trimmed = newGroupName.value.trim().toUpperCase();
    if (!trimmed || quickGroupLoading.value) return;
    quickGroupLoading.value = true;
    quickGroupError.value = '';
    try {
        const res = await axios.post(
            route('products.product-groups.store'),
            {
                name: trimmed,
                code: newGroupCode.value.trim().toUpperCase(),
                allow_decimal: newGroupAllowDecimal.value,
            },
            { headers: { Accept: 'application/json' } }
        );
        const created = res.data?.product_group;
        if (created && created.id) {
            productGroupsList.value = [created, ...productGroupsList.value.filter((g) => Number(g.id) !== Number(created.id))];
            productGroupId.value = Number(created.id);
        }
        showAddGroupModal.value = false;
        newGroupName.value = '';
        newGroupCode.value = '';
        newGroupAllowDecimal.value = false;
        scheduleCloudSync();
        showFeedback('success', `Product group "${trimmed}" added.`);
    } catch (err) {
        quickGroupError.value = err.response?.data?.message || 'Failed to create product group.';
    } finally {
        quickGroupLoading.value = false;
    }
}

// Inline Quick Add: Unit (UOM)
async function submitQuickUnit() {
    const trimmed = newUnitName.value.trim();
    const shortVal = (newUnitShort.value.trim() || trimmed.replace(/[^A-Za-z0-9]/g, '').slice(0, 6)).toLowerCase();
    if (!trimmed || !shortVal || quickUnitLoading.value) return;
    quickUnitLoading.value = true;
    quickUnitError.value = '';
    try {
        const res = await axios.post(
            route('products.units.store'),
            {
                name: trimmed,
                short_name: shortVal,
                allow_decimal: newUnitAllowDecimal.value,
            },
            { headers: { Accept: 'application/json' } }
        );
        const created = res.data?.unit;
        if (created && created.short_name) {
            if (!unitsList.value.some((u) => String(u.short_name).toLowerCase() === String(created.short_name).toLowerCase())) {
                unitsList.value.push(created);
            }
            unit.value = created.short_name;
        }
        showAddUnitModal.value = false;
        newUnitName.value = '';
        newUnitShort.value = '';
        newUnitAllowDecimal.value = false;
        scheduleCloudSync();
        showFeedback('success', `Unit "${trimmed} (${shortVal.toUpperCase()})" added.`);
    } catch (err) {
        quickUnitError.value = err.response?.data?.message || 'Failed to create unit.';
    } finally {
        quickUnitLoading.value = false;
    }
}

// Filtering & KPI Metrics
const filteredProducts = computed(() => {
    const q = searchQuery.value.trim().toLowerCase();
    return productsList.value.filter((p) => {
        if (q) {
            const hay = [
                p.name,
                p.sku,
                p.barcode,
                p.alternate_barcode,
                p.product_code,
                p.size_style,
                p.category?.name,
                p.brand?.name,
                p.product_group?.name,
                p.supplier?.name,
            ]
                .filter(Boolean)
                .join(' ')
                .toLowerCase();
            if (!hay.includes(q)) return false;
        }
        if (filterCategory.value !== 'ALL' && Number(p.category_id) !== Number(filterCategory.value)) {
            return false;
        }
        if (filterBrand.value !== 'ALL' && Number(p.brand_id) !== Number(filterBrand.value)) {
            return false;
        }
        if (filterGroup.value !== 'ALL' && Number(p.product_group_id) !== Number(filterGroup.value)) {
            return false;
        }
        if (filterStatus.value !== 'ALL') {
            const st = p.is_active === false || p.status === 'INACTIVE' ? 'INACTIVE' : 'ACTIVE';
            if (st !== filterStatus.value) return false;
        }
        return true;
    });
});

const hasActiveFilters = computed(
    () =>
        filterCategory.value !== 'ALL' ||
        filterBrand.value !== 'ALL' ||
        filterGroup.value !== 'ALL' ||
        filterStatus.value !== 'ALL' ||
        searchQuery.value.trim() !== ''
);

function clearFilters() {
    searchQuery.value = '';
    filterCategory.value = 'ALL';
    filterBrand.value = 'ALL';
    filterGroup.value = 'ALL';
    filterStatus.value = 'ALL';
}

function getItemGp(p) {
    const c = Number(p.cost_price || 0);
    const r = Number(p.selling_price ?? p.unit_price ?? 0);
    if (c <= 0) return '0.0';
    return (((r - c) / c) * 100).toFixed(1);
}

const stats = computed(() => {
    const total = productsList.value.length;
    const active = productsList.value.filter((p) => p.is_active !== false && p.status !== 'INACTIVE').length;
    const lowStock = productsList.value.filter((p) => Number(p.total_stock || 0) <= Number(p.reorder_level ?? 10)).length;
    let gpSum = 0;
    let gpCount = 0;
    productsList.value.forEach((p) => {
        const c = Number(p.cost_price || 0);
        const r = Number(p.selling_price ?? p.unit_price ?? 0);
        if (c > 0 && r > 0) {
            gpSum += ((r - c) / c) * 100;
            gpCount += 1;
        }
    });
    const avgGp = gpCount > 0 ? (gpSum / gpCount).toFixed(1) : '20.0';
    return { total, active, lowStock, avgGp };
});

// CSV Export
function handleExportCSV() {
    const headers = [
        'ID',
        'Item Code',
        'SKU',
        'Barcode',
        'Item Name',
        'Size / Style',
        'Type',
        'Category',
        'Brand',
        'Product Group',
        'Supplier',
        'Unit',
        'Cost Price',
        'Retail Price',
        'MRP',
        'GP %',
        'Stock',
        'Reorder Level',
        'Status',
    ];
    const esc = (v) => `"${String(v ?? '').replace(/"/g, '""')}"`;
    const rows = filteredProducts.value.map((p) => [
        p.id,
        esc(p.product_code || `PRD-${String(p.id).padStart(4, '0')}`),
        esc(p.sku || ''),
        esc(p.barcode || ''),
        esc(p.name || ''),
        esc(p.size_style || ''),
        esc(p.product_type || 'simple'),
        esc(p.category?.name || ''),
        esc(p.brand?.name || ''),
        esc(p.product_group?.name || ''),
        esc(p.supplier?.name || ''),
        esc(p.unit || 'pcs'),
        Number(p.cost_price || 0).toFixed(2),
        Number(p.selling_price ?? p.unit_price ?? 0).toFixed(2),
        Number(p.mrp ?? p.selling_price ?? 0).toFixed(2),
        getItemGp(p),
        Number(p.total_stock || 0),
        Number(p.reorder_level ?? 10),
        p.is_active === false ? 'INACTIVE' : 'ACTIVE',
    ]);
    const csv = [headers.join(','), ...rows.map((r) => r.join(','))].join('\n');
    const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = `item-information-catalog-${new Date().toISOString().slice(0, 10)}.csv`;
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    URL.revokeObjectURL(url);
}

// Column Resize Handlers
let resizeCleanup = null;

function handleResizeStart(colId, e) {
    e.preventDefault();
    e.stopPropagation();
    const startX = e.clientX;
    const colDef = DEFAULT_CATALOG_COLUMNS.find((c) => c.id === colId);
    const minWidth = colDef?.minWidth || 65;
    const maxWidth = 640;
    const startWidth = columnWidths.value[colId] || colDef?.defaultWidth || 120;
    activeResizingCol.value = colId;
    document.body.style.cursor = 'col-resize';
    document.body.style.userSelect = 'none';

    const onMouseMove = (moveEvent) => {
        const delta = moveEvent.clientX - startX;
        const nextWidth = Math.max(minWidth, Math.min(maxWidth, startWidth + delta));
        columnWidths.value = { ...columnWidths.value, [colId]: nextWidth };
    };

    const onMouseUp = () => {
        activeResizingCol.value = null;
        document.body.style.cursor = '';
        document.body.style.userSelect = '';
        window.removeEventListener('mousemove', onMouseMove);
        window.removeEventListener('mouseup', onMouseUp);
        resizeCleanup = null;
        saveStoredJson(COL_WIDTHS_KEY, columnWidths.value);
    };

    window.addEventListener('mousemove', onMouseMove);
    window.addEventListener('mouseup', onMouseUp);
    resizeCleanup = onMouseUp;
}

function resetColumnWidth(colId) {
    const colDef = DEFAULT_CATALOG_COLUMNS.find((c) => c.id === colId);
    if (!colDef) return;
    columnWidths.value = { ...columnWidths.value, [colId]: colDef.defaultWidth };
    saveStoredJson(COL_WIDTHS_KEY, columnWidths.value);
}

function resetAllColumnWidths() {
    columnWidths.value = { ...defaultWidthsMap };
    saveStoredJson(COL_WIDTHS_KEY, columnWidths.value);
}

function autoFitAllColumns() {
    columnWidths.value = {
        item: 340,
        barcode: 195,
        category_brand: 215,
        cost: 115,
        retail: 120,
        gp: 88,
        stock: 96,
        status: 96,
        action: 112,
    };
    saveStoredJson(COL_WIDTHS_KEY, columnWidths.value);
}

function toggleColumnVisibility(colId) {
    columnVisibility.value = { ...columnVisibility.value, [colId]: columnVisibility.value[colId] === false };
    saveStoredJson(COL_VISIBILITY_KEY, columnVisibility.value);
}

function toggleWrapText() {
    isWrapText.value = !isWrapText.value;
    saveStoredJson(WRAP_MODE_KEY, isWrapText.value);
}

function handleDocumentClick(e) {
    if (showColumnMenu.value && columnMenuRef.value && !columnMenuRef.value.contains(e.target)) {
        showColumnMenu.value = false;
    }
}

function handleKeyEscape(e) {
    if (e.key !== 'Escape') return;
    showColumnMenu.value = false;
    showAddSupplierModal.value = false;
    showAddCategoryModal.value = false;
    showAddBrandModal.value = false;
    showAddGroupModal.value = false;
    showAddUnitModal.value = false;
    viewProductDetail.value = null;
    deleteCandidate.value = null;
}

onMounted(() => {
    document.addEventListener('mousedown', handleDocumentClick);
    window.addEventListener('keydown', handleKeyEscape);

    if (props.initialEditId) {
        const match = productsList.value.find((p) => Number(p.id) === Number(props.initialEditId));
        if (match) {
            populateFormForEdit(match);
            return;
        }
    }
    handleResetForm();
});

onBeforeUnmount(() => {
    document.removeEventListener('mousedown', handleDocumentClick);
    window.removeEventListener('keydown', handleKeyEscape);
    if (resizeCleanup) resizeCleanup();
    if (feedbackTimer) clearTimeout(feedbackTimer);
});

function formatMoney(val) {
    return Number(val || 0).toLocaleString(undefined, {
        minimumFractionDigits: 2,
        maximumFractionDigits: 2,
    });
}
</script>

<template>
    <Head title="Item Information" />

    <AppLayout title="Item Information">
        <div class="space-y-5">
            <!-- Top Header Bar -->
            <div class="flex flex-col sm:flex-row sm:items-center justify-between gap-4 pb-4 border-b border-slate-200">
                <div>
                    <div class="text-xs font-medium text-slate-500">
                        Procurement &amp; Vendors <span class="mx-1 text-slate-300">/</span> Item Information
                    </div>
                    <h1 class="text-2xl font-bold tracking-tight text-slate-900 mt-0.5">
                        Item Information Master
                    </h1>
                </div>

                <div class="flex items-center gap-2.5 flex-wrap">
                    <button
                        type="button"
                        @click="refreshCatalogData"
                        :disabled="isLoading"
                        title="Refresh Item Catalog"
                        class="inline-flex items-center justify-center p-2.5 rounded-lg border border-slate-200 bg-white text-slate-600 hover:text-slate-900 hover:bg-slate-50 transition-colors cursor-pointer disabled:opacity-50"
                    >
                        <svg class="w-4 h-4" :class="isLoading ? 'animate-spin' : ''" fill="none" viewBox="0 0 24 24" stroke="currentColor" stroke-width="2">
                            <path stroke-linecap="round" stroke-linejoin="round" d="M4 4v5h.582m15.356 2A8.001 8.001 0 004.582 9m0 0H9m11 11v-5h-.581m0 0a8.003 8.003 0 01-15.357-2m15.357 2H15" />
                        </svg>
                    </button>

                    <button
                        type="button"
                        @click="handleExportCSV"
                        class="inline-flex items-center gap-2 px-4 py-2 rounded-lg border border-slate-200 bg-white text-slate-700 hover:bg-slate-50 font-semibold text-xs transition-colors whitespace-nowrap shrink-0 cursor-pointer"
                    >
                        <svg class="w-4 h-4 text-slate-500" fill="none" viewBox="0 0 24 24" stroke="currentColor" stroke-width="2">
                            <path stroke-linecap="round" stroke-linejoin="round" d="M4 16v1a3 3 0 003 3h10a3 3 0 003-3v-1m-4-4l-4 4m0 0l-4-4m4 4V4" />
                        </svg>
                        <span>Export CSV</span>
                    </button>

                    <button
                        type="button"
                        @click="handleResetForm"
                        class="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-indigo-600 hover:bg-indigo-700 text-white font-semibold text-xs transition-colors whitespace-nowrap shrink-0 cursor-pointer"
                    >
                        <svg class="w-4 h-4" fill="none" viewBox="0 0 24 24" stroke="currentColor" stroke-width="2.5">
                            <path stroke-linecap="round" stroke-linejoin="round" d="M12 4v16m8-8H4" />
                        </svg>
                        <span>New Item</span>
                    </button>
                </div>
            </div>

            <!-- Feedback Banner -->
            <div
                v-if="feedback"
                class="px-4 py-3 rounded-lg border text-sm font-medium flex items-center justify-between gap-3 transition-opacity"
                :class="
                    feedback.type === 'success'
                        ? 'bg-emerald-50 border-emerald-200 text-emerald-900'
                        : 'bg-rose-50 border-rose-200 text-rose-900'
                "
            >
                <div class="flex items-center gap-2.5">
                    <svg v-if="feedback.type === 'success'" class="w-4 h-4 text-emerald-600 shrink-0" fill="none" viewBox="0 0 24 24" stroke="currentColor" stroke-width="2.2">
                        <path stroke-linecap="round" stroke-linejoin="round" d="M9 12l2 2 4-4m6 2a9 9 0 11-18 0 9 9 0 0118 0z" />
                    </svg>
                    <svg v-else class="w-4 h-4 text-rose-600 shrink-0" fill="none" viewBox="0 0 24 24" stroke="currentColor" stroke-width="2.2">
                        <path stroke-linecap="round" stroke-linejoin="round" d="M12 8v4m0 4h.01M21 12a9 9 0 11-18 0 9 9 0 0118 0z" />
                    </svg>
                    <span>{{ feedback.message }}</span>
                </div>
                <button
                    type="button"
                    @click="feedback = null"
                    class="p-1 rounded hover:bg-black/5 text-slate-500 cursor-pointer"
                    aria-label="Dismiss notification"
                >
                    <svg class="w-4 h-4" fill="none" viewBox="0 0 24 24" stroke="currentColor" stroke-width="2">
                        <path stroke-linecap="round" stroke-linejoin="round" d="M6 18L18 6M6 6l12 12" />
                    </svg>
                </button>
            </div>

            <!-- Main 2-Column Split Workspace -->
            <div class="grid grid-cols-1 xl:grid-cols-12 gap-6 items-start">
                <!-- LEFT COLUMN: Item Master Entry Form (5 cols) -->
                <section class="xl:col-span-5 bg-white rounded-xl border border-slate-200 overflow-hidden xl:sticky xl:top-5">
                    <div class="px-5 py-3.5 border-b border-slate-200 bg-slate-50 flex items-center justify-between gap-2">
                        <h2 class="text-sm font-bold text-slate-900">
                            {{ editingId ? `Edit Item Master #${editingId}` : 'New Item Master Entry' }}
                        </h2>
                        <span v-if="editingId" class="text-xs font-semibold text-amber-700">
                            Editing Mode
                        </span>
                    </div>

                    <form ref="itemFormRef" novalidate @submit.prevent="handleSubmit" @keydown="handleFormKeyDown" class="p-5 divide-y divide-slate-100 text-xs">
                        <!-- Section 1: Item Classification -->
                        <div class="pb-5 space-y-3.5">
                            <h3 class="text-xs font-bold text-slate-700">1. Item Classification</h3>

                            <!-- Product Type Segmented Control -->
                            <div>
                                <label class="block font-semibold text-slate-700 mb-1.5">Product Type</label>
                                <div class="grid grid-cols-4 gap-1 p-1 bg-slate-100 rounded-lg">
                                    <button
                                        v-for="type in ['simple', 'variable', 'service', 'combo']"
                                        :key="type"
                                        type="button"
                                        tabindex="-1"
                                        @click="productType = type"
                                        class="py-1.5 px-2 text-xs font-semibold rounded-md capitalize transition-colors whitespace-nowrap cursor-pointer"
                                        :class="
                                            productType === type
                                                ? 'bg-white text-indigo-700 shadow-xs'
                                                : 'text-slate-600 hover:text-slate-900'
                                        "
                                    >
                                        {{ type }}
                                    </button>
                                </div>
                            </div>

                            <!-- 1) Preferred Supplier & 2) Category -->
                            <div class="grid grid-cols-1 sm:grid-cols-2 gap-3">
                                <div>
                                    <div class="flex items-center justify-between gap-2 mb-1">
                                        <div class="flex items-center gap-1.5 min-w-0">
                                            <label class="font-semibold text-slate-700 truncate">Preferred Supplier</label>
                                            <span v-if="selectedSupplierPrefix" class="text-[10px] font-mono font-semibold text-teal-700 shrink-0">
                                                ({{ selectedSupplierPrefix }})
                                            </span>
                                        </div>
                                        <button
                                            type="button"
                                            tabindex="-1"
                                            @click="openAddSupplierModal()"
                                            class="text-xs font-semibold text-indigo-600 hover:text-indigo-800 whitespace-nowrap shrink-0 cursor-pointer"
                                        >
                                            + Add New
                                        </button>
                                    </div>
                                    <SearchableSelect
                                        :model-value="supplierId"
                                        :options="supplierOptions"
                                        placeholder="Search supplier..."
                                        empty-text="No supplier matches"
                                        quick-add-label="Add New Supplier"
                                        @change="handleSupplierChange"
                                        @advance="({ shiftKey, sourceEl }) => focusRelativeField(sourceEl, shiftKey)"
                                        @quick-add="(typed) => openAddSupplierModal(typed)"
                                    />
                                </div>

                                <div ref="categoryFieldRef">
                                    <div class="flex items-center justify-between gap-2 mb-1">
                                        <label class="font-semibold text-slate-700">
                                            Category <span class="text-rose-500">*</span>
                                        </label>
                                        <button
                                            type="button"
                                            tabindex="-1"
                                            @click="newCatName = ''; newCatCode = ''; quickCatError = ''; showAddCategoryModal = true"
                                            class="text-xs font-semibold text-indigo-600 hover:text-indigo-800 whitespace-nowrap shrink-0 cursor-pointer"
                                        >
                                            + Add New
                                        </button>
                                    </div>
                                    <div :class="fieldErrors.category_id ? 'ring-2 ring-rose-400 rounded-lg' : ''">
                                        <SearchableSelect
                                            :model-value="categoryId"
                                            :options="categoryOptions"
                                            placeholder="Search category..."
                                            empty-text="No category matches"
                                            quick-add-label="Add New Category"
                                            :required="true"
                                            @change="handleCategoryChange"
                                            @advance="({ shiftKey, sourceEl }) => focusRelativeField(sourceEl, shiftKey)"
                                            @quick-add="(typed) => { newCatName = typed; newCatCode = ''; quickCatError = ''; showAddCategoryModal = true; }"
                                        />
                                    </div>
                                    <p v-if="fieldErrors.category_id" class="mt-1 text-[11px] font-semibold text-rose-600">
                                        {{ fieldErrors.category_id }}
                                    </p>
                                </div>
                            </div>

                            <!-- 3) Product Group & 4) Brand -->
                            <div class="grid grid-cols-1 sm:grid-cols-2 gap-3">
                                <div>
                                    <div class="flex items-center justify-between gap-2 mb-1">
                                        <label class="font-semibold text-slate-700">Product Group</label>
                                        <button
                                            type="button"
                                            tabindex="-1"
                                            @click="newGroupName = ''; newGroupCode = ''; quickGroupError = ''; showAddGroupModal = true"
                                            class="text-xs font-semibold text-indigo-600 hover:text-indigo-800 whitespace-nowrap shrink-0 cursor-pointer"
                                        >
                                            + Add New
                                        </button>
                                    </div>
                                    <SearchableSelect
                                        :model-value="productGroupId"
                                        :options="productGroupOptions"
                                        placeholder="Search product group..."
                                        empty-text="No product group matches"
                                        quick-add-label="Add New Product Group"
                                        @change="(val) => (productGroupId = val ? Number(val) : '')"
                                        @advance="({ shiftKey, sourceEl }) => focusRelativeField(sourceEl, shiftKey)"
                                        @quick-add="(typed) => { newGroupName = typed.toUpperCase(); newGroupCode = ''; quickGroupError = ''; showAddGroupModal = true; }"
                                    />
                                </div>

                                <div>
                                    <div class="flex items-center justify-between gap-2 mb-1">
                                        <label class="font-semibold text-slate-700">Brand</label>
                                        <button
                                            type="button"
                                            tabindex="-1"
                                            @click="newBrandName = ''; newBrandCode = ''; quickBrandError = ''; showAddBrandModal = true"
                                            class="text-xs font-semibold text-indigo-600 hover:text-indigo-800 whitespace-nowrap shrink-0 cursor-pointer"
                                        >
                                            + Add New
                                        </button>
                                    </div>
                                    <SearchableSelect
                                        :model-value="brandId"
                                        :options="brandOptions"
                                        placeholder="Search brand..."
                                        empty-text="No brand matches"
                                        quick-add-label="Add New Brand"
                                        @change="handleBrandChange"
                                        @advance="({ shiftKey, sourceEl }) => focusRelativeField(sourceEl, shiftKey)"
                                        @quick-add="(typed) => { newBrandName = typed; newBrandCode = ''; quickBrandError = ''; showAddBrandModal = true; }"
                                    />
                                </div>
                            </div>
                        </div>

                        <!-- Section 2: Item Codes & Barcodes -->
                        <div class="py-5 space-y-3.5">
                            <div class="flex items-center justify-between gap-2">
                                <h3 class="text-xs font-bold text-slate-700">2. Item Codes &amp; Barcodes</h3>
                                <button
                                    type="button"
                                    tabindex="-1"
                                    @click="regenerateSkuAndCode"
                                    class="text-xs font-semibold text-slate-500 hover:text-indigo-600 transition-colors cursor-pointer"
                                    title="Regenerate Item Code & SKU"
                                >
                                    Auto-Generated · Refresh
                                </button>
                            </div>

                            <div class="grid grid-cols-1 sm:grid-cols-2 gap-3">
                                <div>
                                    <label class="block font-semibold text-slate-700 mb-1">Item Code</label>
                                    <input
                                        type="text"
                                        :value="productCode"
                                        readonly
                                        tabindex="-1"
                                        placeholder="PRD-AUTO"
                                        class="w-full px-2.5 py-2 bg-slate-100 border border-slate-200 rounded-lg text-xs font-mono font-semibold text-slate-700 cursor-not-allowed select-all"
                                    />
                                </div>

                                <div>
                                    <label class="block font-semibold text-slate-700 mb-1">SKU Code</label>
                                    <input
                                        type="text"
                                        :value="sku"
                                        readonly
                                        tabindex="-1"
                                        placeholder="SKU-AUTO"
                                        class="w-full px-2.5 py-2 bg-slate-100 border border-slate-200 rounded-lg text-xs font-mono font-semibold text-indigo-700 cursor-not-allowed select-all"
                                    />
                                </div>
                            </div>

                            <div class="space-y-2.5">
                                <div class="flex items-center justify-between gap-2">
                                    <label class="font-semibold text-slate-700">Barcode Source</label>
                                    <span class="text-[11px] font-mono text-slate-500">{{ barcodeValidation.format }}</span>
                                </div>

                                <!-- Dual Mode Toggle: In-House (Default) vs Manufacturer -->
                                <div class="grid grid-cols-2 gap-1.5 p-1 bg-slate-100 rounded-lg border border-slate-200">
                                    <button
                                        type="button"
                                        tabindex="-1"
                                        @click="setBarcodeSource('in_house')"
                                        class="py-1.5 px-2.5 rounded-md text-xs font-semibold transition-all cursor-pointer flex items-center justify-center gap-1.5"
                                        :class="
                                            barcodeSource === 'in_house'
                                                ? 'bg-white text-emerald-700 shadow-xs border border-emerald-200'
                                                : 'text-slate-600 hover:text-slate-900'
                                        "
                                    >
                                        <svg class="w-3.5 h-3.5 shrink-0" fill="none" viewBox="0 0 24 24" stroke="currentColor" stroke-width="2">
                                            <path stroke-linecap="round" stroke-linejoin="round" d="M4 7v10M8 7v10M12 7v10M16 7v10M20 7v10" />
                                        </svg>
                                        <span>In-House (Auto)</span>
                                    </button>
                                    <button
                                        type="button"
                                        tabindex="-1"
                                        @click="setBarcodeSource('manufacturer')"
                                        class="py-1.5 px-2.5 rounded-md text-xs font-semibold transition-all cursor-pointer flex items-center justify-center gap-1.5"
                                        :class="
                                            barcodeSource === 'manufacturer'
                                                ? 'bg-white text-indigo-700 shadow-xs border border-indigo-200'
                                                : 'text-slate-600 hover:text-slate-900'
                                        "
                                    >
                                        <svg class="w-3.5 h-3.5 shrink-0" fill="none" viewBox="0 0 24 24" stroke="currentColor" stroke-width="2">
                                            <path stroke-linecap="round" stroke-linejoin="round" d="M3 7V5a2 2 0 012-2h2m10 0h2a2 2 0 012 2v2m0 10v2a2 2 0 01-2 2h-2M7 21H5a2 2 0 01-2-2v-2M7 12h10" />
                                        </svg>
                                        <span>Manufacturer</span>
                                    </button>
                                </div>

                                <!-- Primary Barcode Input Header -->
                                <div class="flex items-center justify-between gap-2">
                                    <label class="font-semibold text-slate-700">
                                        {{ barcodeSource === 'manufacturer' ? 'Manufacturer Barcode (Scan / Enter)' : 'In-House Barcode' }}
                                        <span v-if="barcodeSource === 'manufacturer'" class="text-rose-500">*</span>
                                    </label>
                                    <div v-if="barcodeSource === 'in_house'" class="flex items-center gap-2">
                                        <div class="inline-flex rounded-md border border-slate-200 bg-slate-50 p-0.5 text-[10px] font-semibold">
                                            <button
                                                type="button"
                                                tabindex="-1"
                                                @click="setInHouseFormat('EAN-13')"
                                                class="px-1.5 py-0.5 rounded transition-colors cursor-pointer"
                                                :class="inHouseFormat === 'EAN-13' ? 'bg-slate-900 text-white' : 'text-slate-600 hover:text-slate-900'"
                                            >
                                                EAN-13
                                            </button>
                                            <button
                                                type="button"
                                                tabindex="-1"
                                                @click="setInHouseFormat('CODE-128')"
                                                class="px-1.5 py-0.5 rounded transition-colors cursor-pointer"
                                                :class="inHouseFormat === 'CODE-128' ? 'bg-slate-900 text-white' : 'text-slate-600 hover:text-slate-900'"
                                            >
                                                Code 128
                                            </button>
                                        </div>
                                        <button
                                            type="button"
                                            tabindex="-1"
                                            @click="regenerateBarcode"
                                            class="text-xs font-semibold text-indigo-600 hover:text-indigo-800 cursor-pointer"
                                        >
                                            Regenerate
                                        </button>
                                    </div>
                                    <button
                                        v-else-if="barcode"
                                        type="button"
                                        tabindex="-1"
                                        @click="barcode = ''; barcodeInputRef?.focus()"
                                        class="text-[11px] font-semibold text-slate-500 hover:text-rose-600 cursor-pointer"
                                    >
                                        Clear
                                    </button>
                                </div>

                                <!-- Primary Barcode Input Field -->
                                <input
                                    ref="barcodeInputRef"
                                    type="text"
                                    :value="barcode"
                                    @input="handleManualBarcodeInput($event.target.value)"
                                    :readonly="barcodeSource === 'in_house'"
                                    :tabindex="barcodeSource === 'in_house' ? -1 : 0"
                                    :placeholder="
                                        barcodeSource === 'manufacturer'
                                            ? 'Scan packet barcode (e.g. 8941100123456)...'
                                            : 'Auto GS1 EAN-13'
                                    "
                                    class="w-full px-2.5 py-2 border rounded-lg text-xs font-mono font-semibold focus:outline-none transition-colors"
                                    :class="
                                        duplicateBarcodeMatch || fieldErrors.barcode
                                            ? 'bg-rose-50 border-rose-400 text-rose-800 focus:ring-2 focus:ring-rose-500/20'
                                            : barcodeSource === 'manufacturer'
                                            ? 'bg-white border-indigo-300 text-slate-900 focus:border-indigo-500 focus:ring-2 focus:ring-indigo-500/20'
                                            : 'bg-slate-100 border-slate-200 text-slate-800 cursor-not-allowed select-all'
                                    "
                                />

                                <!-- Live Status / Duplicate / GS1 Check-Digit Hint -->
                                <div class="flex items-center justify-between gap-2 text-[11px]">
                                    <span v-if="duplicateBarcodeMatch" class="font-semibold text-rose-600">
                                        Duplicate: Already used by "{{ duplicateBarcodeMatch.name }}"
                                    </span>
                                    <span v-else-if="fieldErrors.barcode" class="font-semibold text-rose-600">
                                        {{ fieldErrors.barcode }}
                                    </span>
                                    <span
                                        v-else-if="barcodeValidation.message"
                                        :class="
                                            barcodeValidation.empty
                                                ? 'text-slate-500'
                                                : barcodeValidation.valid
                                                ? 'text-emerald-700 font-medium'
                                                : 'text-amber-700 font-medium'
                                        "
                                    >
                                        {{ barcodeValidation.message }}
                                    </span>
                                    <button
                                        type="button"
                                        tabindex="-1"
                                        @click="showAlternateBarcode = !showAlternateBarcode"
                                        class="text-[11px] font-semibold text-indigo-600 hover:text-indigo-800 whitespace-nowrap ml-auto cursor-pointer"
                                    >
                                        {{ showAlternateBarcode ? 'Hide Alternate' : '+ Alternate Barcode' }}
                                    </button>
                                </div>

                                <!-- Optional Alternate / Secondary Barcode -->
                                <div v-if="showAlternateBarcode" class="pt-1 space-y-1">
                                    <label class="block text-[11px] font-semibold text-slate-600">
                                        Alternate / Store Sticker Barcode (Optional)
                                    </label>
                                    <input
                                        v-model.trim="alternateBarcode"
                                        type="text"
                                        placeholder="Optional secondary barcode for POS scan..."
                                        class="w-full px-2.5 py-1.5 border rounded-lg font-mono text-xs focus:outline-none"
                                        :class="
                                            duplicateAltBarcodeMatch
                                                ? 'bg-rose-50 border-rose-400 text-rose-800'
                                                : 'bg-white border-slate-200 text-slate-800 focus:border-indigo-500 focus:ring-2 focus:ring-indigo-500/20'
                                        "
                                    />
                                    <p v-if="duplicateAltBarcodeMatch" class="text-[11px] font-semibold text-rose-600">
                                        Duplicate: Already assigned to "{{ duplicateAltBarcodeMatch.name }}"
                                    </p>
                                </div>
                            </div>
                        </div>

                        <!-- Section 3: Specification & UOM -->
                        <div class="py-5 space-y-3.5">
                            <h3 class="text-xs font-bold text-slate-700">3. Specification &amp; UOM</h3>

                            <div>
                                <label class="block font-semibold text-slate-700 mb-1">
                                    Item Name / Product Title <span class="text-rose-500">*</span>
                                </label>
                                <input
                                    ref="itemNameInputRef"
                                    v-model="name"
                                    type="text"
                                    required
                                    placeholder="e.g. Samsung Galaxy A54 5G 128GB Black"
                                    class="w-full px-3 py-2 border rounded-lg text-xs font-semibold text-slate-900 focus:outline-none"
                                    :class="
                                        fieldErrors.name
                                            ? 'bg-rose-50 border-rose-400 focus:border-rose-500 focus:ring-2 focus:ring-rose-500/20'
                                            : 'bg-white border-slate-200 focus:border-indigo-500 focus:ring-2 focus:ring-indigo-500/20'
                                    "
                                />
                                <p v-if="fieldErrors.name" class="mt-1 text-[11px] font-semibold text-rose-600">
                                    {{ fieldErrors.name }}
                                </p>
                            </div>

                            <div class="grid grid-cols-1 sm:grid-cols-3 gap-3">
                                <div>
                                    <label class="block font-semibold text-slate-700 mb-1">Size SL / Style</label>
                                    <input
                                        v-model="sizeStyle"
                                        type="text"
                                        placeholder="e.g. XL / 42 / 128GB"
                                        class="w-full px-2.5 py-2 bg-white border border-slate-200 rounded-lg text-xs text-slate-800 focus:border-indigo-500 focus:ring-2 focus:ring-indigo-500/20 focus:outline-none"
                                    />
                                </div>

                                <div>
                                    <div class="flex items-center justify-between mb-1">
                                        <label class="font-semibold text-slate-700">
                                            Unit <span class="text-rose-500">*</span>
                                        </label>
                                        <button
                                            type="button"
                                            tabindex="-1"
                                            @click="showAddUnitModal = true; quickUnitError = ''"
                                            class="text-[11px] font-semibold text-indigo-600 hover:text-indigo-800 cursor-pointer"
                                        >
                                            + Add
                                        </button>
                                    </div>
                                    <select
                                        ref="unitSelectRef"
                                        v-model="unit"
                                        required
                                        class="w-full px-2.5 py-2 border rounded-lg text-xs text-slate-800 font-medium focus:outline-none"
                                        :class="
                                            fieldErrors.unit
                                                ? 'bg-rose-50 border-rose-400 focus:border-rose-500 focus:ring-2 focus:ring-rose-500/20'
                                                : 'bg-white border-slate-200 focus:border-indigo-500 focus:ring-2 focus:ring-indigo-500/20'
                                        "
                                    >
                                        <option v-for="u in unitsList" :key="u.id || u.short_name" :value="u.short_name">
                                            {{ u.name }} ({{ u.short_name }})
                                        </option>
                                    </select>
                                    <p v-if="fieldErrors.unit" class="mt-1 text-[11px] font-semibold text-rose-600">
                                        {{ fieldErrors.unit }}
                                    </p>
                                </div>

                                <div>
                                    <label class="block font-semibold text-slate-700 mb-1">Reorder Level</label>
                                    <input
                                        v-model.number="reorderLevel"
                                        type="number"
                                        min="0"
                                        class="w-full px-2.5 py-2 bg-white border border-slate-200 rounded-lg text-xs font-mono tabular-nums font-semibold text-slate-800 focus:border-indigo-500 focus:ring-2 focus:ring-indigo-500/20 focus:outline-none"
                                    />
                                </div>
                            </div>
                        </div>

                        <!-- Section 4: Pricing & Profit Margin (GP%) -->
                        <div class="py-5 space-y-3.5">
                            <div class="flex items-center justify-between gap-2">
                                <h3 class="text-xs font-bold text-slate-700">4. Pricing &amp; Profit Margin (GP%)</h3>
                                <span class="text-[11px] font-medium text-indigo-600">Auto Dynamic Calc</span>
                            </div>

                            <div class="grid grid-cols-2 gap-3">
                                <div>
                                    <label class="flex items-center justify-between gap-1 font-semibold text-slate-700 mb-1">
                                        <span>VAT / Tax Rate (%)</span>
                                        <span class="inline-flex items-center gap-1 text-[10px] font-medium text-emerald-700">
                                            <svg class="w-3 h-3" fill="none" viewBox="0 0 24 24" stroke="currentColor" stroke-width="2">
                                                <path stroke-linecap="round" stroke-linejoin="round" d="M12 15v2m-6 4h12a2 2 0 002-2v-6a2 2 0 00-2-2H6a2 2 0 00-2 2v6a2 2 0 002 2zm10-10V7a4 4 0 00-8 0v4h8z" />
                                            </svg>
                                            Locked
                                        </span>
                                    </label>
                                    <input
                                        :value="taxRate"
                                        type="number"
                                        disabled
                                        readonly
                                        tabindex="-1"
                                        title="Auto-synced & locked from Bangladesh VAT & Tax Compliance"
                                        class="w-full px-2.5 py-2 bg-slate-100 border border-slate-200 rounded-lg text-xs font-mono tabular-nums font-semibold text-slate-600 cursor-not-allowed select-none"
                                    />
                                </div>

                                <div>
                                    <label class="flex items-center justify-between gap-1 font-semibold text-slate-700 mb-1">
                                        <span>Tax Type</span>
                                        <span class="inline-flex items-center gap-1 text-[10px] font-medium text-emerald-700">
                                            <svg class="w-3 h-3" fill="none" viewBox="0 0 24 24" stroke="currentColor" stroke-width="2">
                                                <path stroke-linecap="round" stroke-linejoin="round" d="M12 15v2m-6 4h12a2 2 0 002-2v-6a2 2 0 00-2-2H6a2 2 0 00-2 2v6a2 2 0 002 2zm10-10V7a4 4 0 00-8 0v4h8z" />
                                            </svg>
                                            Locked
                                        </span>
                                    </label>
                                    <select
                                        :value="taxType"
                                        disabled
                                        tabindex="-1"
                                        title="Auto-synced & locked from Bangladesh VAT & Tax Compliance"
                                        class="w-full px-2.5 py-2 bg-slate-100 border border-slate-200 rounded-lg text-xs text-slate-600 font-medium cursor-not-allowed select-none"
                                    >
                                        <option value="exclusive">Exclusive</option>
                                        <option value="inclusive">Inclusive</option>
                                        <option value="exempt">Exempt</option>
                                    </select>
                                </div>
                            </div>
                            <p class="text-[11px] text-slate-500 -mt-1.5">
                                Auto-synced &amp; locked from <span class="font-semibold text-slate-700">Settings &amp; Team &rarr; VAT &amp; Tax Compliance</span>.
                            </p>

                            <div class="grid grid-cols-2 sm:grid-cols-4 gap-2.5">
                                <div>
                                    <label class="block font-semibold text-slate-700 mb-1">
                                        Cost ({{ currencySymbol }}) <span class="text-rose-500">*</span>
                                    </label>
                                    <input
                                        ref="costPriceInputRef"
                                        :value="costPrice"
                                        @input="handleCostPriceChange($event.target.value)"
                                        type="number"
                                        step="0.01"
                                        min="0.01"
                                        required
                                        class="w-full px-2.5 py-2 border rounded-lg text-xs font-mono tabular-nums font-bold text-slate-900 focus:outline-none"
                                        :class="
                                            fieldErrors.cost_price
                                                ? 'bg-rose-50 border-rose-400 focus:border-rose-500 focus:ring-2 focus:ring-rose-500/20'
                                                : 'bg-white border-slate-200 focus:border-indigo-500 focus:ring-2 focus:ring-indigo-500/20'
                                        "
                                    />
                                    <p v-if="fieldErrors.cost_price" class="mt-1 text-[11px] font-semibold text-rose-600">
                                        {{ fieldErrors.cost_price }}
                                    </p>
                                </div>

                                <div>
                                    <label class="block font-semibold text-indigo-700 mb-1">GP %</label>
                                    <input
                                        :value="gpPercent"
                                        @input="handleGpPercentChange($event.target.value)"
                                        type="number"
                                        step="0.1"
                                        class="w-full px-2.5 py-2 bg-indigo-50/70 border border-indigo-200 rounded-lg text-xs font-mono tabular-nums font-bold text-indigo-800 focus:border-indigo-500 focus:ring-2 focus:ring-indigo-500/20 focus:outline-none"
                                    />
                                </div>

                                <div>
                                    <label class="block font-semibold text-slate-700 mb-1">Retail ({{ currencySymbol }})</label>
                                    <input
                                        :value="retailPrice"
                                        @input="handleRetailPriceChange($event.target.value)"
                                        type="number"
                                        step="0.01"
                                        min="0"
                                        class="w-full px-2.5 py-2 bg-white border border-slate-200 rounded-lg text-xs font-mono tabular-nums font-bold text-slate-900 focus:border-indigo-500 focus:ring-2 focus:ring-indigo-500/20 focus:outline-none"
                                    />
                                </div>

                                <div>
                                    <label class="block font-semibold text-slate-700 mb-1">MRP ({{ currencySymbol }})</label>
                                    <input
                                        v-model.number="mrp"
                                        type="number"
                                        step="0.01"
                                        min="0"
                                        class="w-full px-2.5 py-2 bg-white border border-slate-200 rounded-lg text-xs font-mono tabular-nums text-slate-800 focus:border-indigo-500 focus:ring-2 focus:ring-indigo-500/20 focus:outline-none"
                                    />
                                </div>
                            </div>

                            <div class="rounded-lg border border-slate-200 bg-slate-50/80 p-2.5 space-y-1.5 text-xs">
                                <div class="flex items-center justify-between text-slate-600">
                                    <span>Unit Margin</span>
                                    <span
                                        class="font-mono tabular-nums font-semibold"
                                        :class="unitNetProfit >= 0 ? 'text-emerald-700' : 'text-rose-600'"
                                    >
                                        {{ unitNetProfit >= 0 ? '+' : '' }}{{ currencySymbol }}{{ formatMoney(unitNetProfit) }}
                                    </span>
                                </div>
                                <div class="flex items-center justify-between text-slate-700 border-t border-slate-200/80 pt-1.5 font-semibold">
                                    <span>
                                        {{
                                            liveVatBreakdown.taxType === 'inclusive'
                                                ? 'Net Value (Incl. VAT)'
                                                : liveVatBreakdown.taxType === 'exempt'
                                                ? 'Net Value (VAT Exempt)'
                                                : 'Net Value (Excl. VAT)'
                                        }}
                                    </span>
                                    <span class="font-mono tabular-nums text-slate-900">
                                        {{
                                            liveVatBreakdown.taxType === 'inclusive'
                                                ? `${currencySymbol}${formatMoney(liveVatBreakdown.grossPriceInclVat)}`
                                                : `${currencySymbol}${formatMoney(liveVatBreakdown.netPriceExclVat)}`
                                        }}
                                    </span>
                                </div>
                                <div
                                    v-if="liveVatBreakdown.taxType === 'exclusive' && liveVatBreakdown.vatAmount > 0"
                                    class="flex items-center justify-between text-slate-600"
                                >
                                    <span>Total Payable (+ VAT)</span>
                                    <span class="font-mono tabular-nums font-semibold text-indigo-700">
                                        {{ currencySymbol }}{{ formatMoney(liveVatBreakdown.grossPriceInclVat) }}
                                    </span>
                                </div>
                            </div>
                        </div>

                        <!-- Section 5: Status & Notes -->
                        <div class="py-5 grid grid-cols-1 sm:grid-cols-3 gap-3">
                            <div>
                                <label class="block font-semibold text-slate-700 mb-1">Status</label>
                                <select
                                    v-model="status"
                                    class="w-full px-2.5 py-2 rounded-lg text-xs font-semibold border focus:border-indigo-500 focus:ring-2 focus:ring-indigo-500/20 focus:outline-none"
                                    :class="
                                        status === 'ACTIVE'
                                            ? 'bg-emerald-50 border-emerald-300 text-emerald-800'
                                            : 'bg-slate-100 border-slate-300 text-slate-700'
                                    "
                                >
                                    <option value="ACTIVE">ACTIVE</option>
                                    <option value="INACTIVE">INACTIVE</option>
                                </select>
                            </div>

                            <div class="sm:col-span-2">
                                <label class="block font-semibold text-slate-700 mb-1">Description / Notes</label>
                                <input
                                    v-model="description"
                                    type="text"
                                    placeholder="Optional item summary or internal notes..."
                                    class="w-full px-2.5 py-2 bg-white border border-slate-200 rounded-lg text-xs text-slate-800 focus:border-indigo-500 focus:ring-2 focus:ring-indigo-500/20 focus:outline-none"
                                />
                            </div>
                        </div>

                        <!-- Form Actions -->
                        <div class="pt-4 flex items-center justify-between gap-2 flex-wrap">
                            <button
                                type="button"
                                @click="handleResetForm"
                                class="px-3.5 py-2 rounded-lg border border-slate-200 hover:bg-slate-50 text-slate-700 font-semibold text-xs transition-colors whitespace-nowrap cursor-pointer"
                            >
                                Clear Form
                            </button>

                            <div class="flex items-center gap-2">
                                <button
                                    v-if="editingId"
                                    type="button"
                                    @click="requestDeleteProduct({ id: editingId, name })"
                                    class="px-3.5 py-2 rounded-lg bg-rose-50 border border-rose-200 text-rose-700 hover:bg-rose-100 font-semibold text-xs transition-colors whitespace-nowrap cursor-pointer"
                                >
                                    Delete
                                </button>

                                <button
                                    type="submit"
                                    :disabled="isSaving"
                                    class="px-5 py-2 rounded-lg bg-indigo-600 hover:bg-indigo-700 text-white font-semibold text-xs transition-colors whitespace-nowrap cursor-pointer disabled:opacity-50"
                                >
                                    {{ isSaving ? 'Saving...' : editingId ? 'Update Item Master' : 'Save Item Master' }}
                                </button>
                            </div>
                        </div>
                    </form>
                </section>

                <!-- RIGHT COLUMN: KPI Metrics & Searchable Master Catalog (7 cols) -->
                <section class="xl:col-span-7 space-y-4">
                    <!-- 4-Column KPI Summary Strip -->
                    <div class="grid grid-cols-2 sm:grid-cols-4 gap-3">
                        <div class="p-4 bg-white rounded-xl border border-slate-200">
                            <div class="text-xs font-medium text-slate-500">Total Items</div>
                            <div class="text-2xl font-bold font-mono tabular-nums text-slate-900 mt-1">
                                {{ stats.total }}
                            </div>
                        </div>

                        <div class="p-4 bg-white rounded-xl border border-slate-200">
                            <div class="text-xs font-medium text-emerald-700">Active Catalog</div>
                            <div class="text-2xl font-bold font-mono tabular-nums text-emerald-700 mt-1">
                                {{ stats.active }}
                            </div>
                        </div>

                        <div class="p-4 bg-white rounded-xl border border-slate-200">
                            <div class="text-xs font-medium text-amber-700">Low Stock Alert</div>
                            <div class="text-2xl font-bold font-mono tabular-nums text-amber-700 mt-1">
                                {{ stats.lowStock }}
                            </div>
                        </div>

                        <div class="p-4 bg-white rounded-xl border border-slate-200">
                            <div class="text-xs font-medium text-indigo-700">Average GP %</div>
                            <div class="text-2xl font-bold font-mono tabular-nums text-indigo-700 mt-1">
                                {{ stats.avgGp }}%
                            </div>
                        </div>
                    </div>

                    <!-- Master Catalog Table Surface -->
                    <div class="bg-white rounded-xl border border-slate-200 overflow-hidden">
                        <!-- Search & Filter Toolbar -->
                        <div class="p-4 border-b border-slate-200 bg-slate-50/70 space-y-3">
                            <div class="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                                <div class="relative flex-1">
                                    <svg class="w-4 h-4 text-slate-400 absolute left-3 top-2.5 pointer-events-none" fill="none" viewBox="0 0 24 24" stroke="currentColor" stroke-width="2">
                                        <path stroke-linecap="round" stroke-linejoin="round" d="M21 21l-6-6m2-5a7 7 0 11-14 0 7 7 0 0114 0z" />
                                    </svg>
                                    <input
                                        v-model="searchQuery"
                                        type="text"
                                        placeholder="Search by SKU, Barcode, Code, Item Name..."
                                        class="w-full py-2 pl-9 pr-8 bg-white border border-slate-200 rounded-lg text-xs text-slate-800 placeholder-slate-400 focus:border-indigo-500 focus:ring-2 focus:ring-indigo-500/20 focus:outline-none"
                                    />
                                    <button
                                        v-if="searchQuery"
                                        type="button"
                                        @click="searchQuery = ''"
                                        class="absolute right-2.5 top-2.5 text-slate-400 hover:text-slate-600 cursor-pointer"
                                        aria-label="Clear search"
                                    >
                                        <svg class="w-3.5 h-3.5" fill="none" viewBox="0 0 24 24" stroke="currentColor" stroke-width="2">
                                            <path stroke-linecap="round" stroke-linejoin="round" d="M6 18L18 6M6 6l12 12" />
                                        </svg>
                                    </button>
                                </div>

                                <div class="text-xs font-medium text-slate-500 whitespace-nowrap tabular-nums">
                                    Showing <span class="font-bold text-slate-900">{{ filteredProducts.length }}</span> of {{ productsList.length }} items
                                </div>
                            </div>

                            <!-- Filters + Dynamic Column Controls -->
                            <div class="flex flex-wrap items-center justify-between gap-2.5 text-xs">
                                <div class="flex items-center gap-2 flex-wrap">
                                    <select
                                        v-model="filterCategory"
                                        class="px-2.5 py-1.5 bg-white border border-slate-200 rounded-lg text-xs text-slate-700 font-medium focus:border-indigo-500 focus:outline-none"
                                    >
                                        <option value="ALL">All Categories</option>
                                        <option v-for="c in categoriesList" :key="c.id" :value="String(c.id)">
                                            {{ c.name }}
                                        </option>
                                    </select>

                                    <select
                                        v-model="filterBrand"
                                        class="px-2.5 py-1.5 bg-white border border-slate-200 rounded-lg text-xs text-slate-700 font-medium focus:border-indigo-500 focus:outline-none"
                                    >
                                        <option value="ALL">All Brands</option>
                                        <option v-for="b in brandsList" :key="b.id" :value="String(b.id)">
                                            {{ b.name }}
                                        </option>
                                    </select>

                                    <select
                                        v-model="filterGroup"
                                        class="px-2.5 py-1.5 bg-white border border-slate-200 rounded-lg text-xs text-slate-700 font-medium focus:border-indigo-500 focus:outline-none"
                                    >
                                        <option value="ALL">All Groups</option>
                                        <option v-for="g in productGroupsList" :key="g.id" :value="String(g.id)">
                                            {{ g.name }}
                                        </option>
                                    </select>

                                    <select
                                        v-model="filterStatus"
                                        class="px-2.5 py-1.5 bg-white border border-slate-200 rounded-lg text-xs text-slate-700 font-medium focus:border-indigo-500 focus:outline-none"
                                    >
                                        <option value="ALL">All Status</option>
                                        <option value="ACTIVE">Active Only</option>
                                        <option value="INACTIVE">Inactive Only</option>
                                    </select>

                                    <button
                                        v-if="hasActiveFilters"
                                        type="button"
                                        @click="clearFilters"
                                        class="text-xs font-semibold text-rose-600 hover:underline whitespace-nowrap cursor-pointer"
                                    >
                                        Reset
                                    </button>
                                </div>

                                <!-- Column Controls -->
                                <div class="flex items-center gap-1.5">
                                    <div ref="columnMenuRef" class="relative">
                                        <button
                                            type="button"
                                            @click="showColumnMenu = !showColumnMenu"
                                            class="px-2.5 py-1.5 rounded-lg border border-slate-200 bg-white hover:bg-slate-50 text-slate-700 font-semibold text-xs whitespace-nowrap cursor-pointer"
                                        >
                                            Columns
                                        </button>

                                        <div
                                            v-if="showColumnMenu"
                                            class="absolute right-0 mt-1.5 w-52 bg-white border border-slate-200 rounded-xl shadow-lg p-3 z-30 space-y-2"
                                        >
                                            <div class="text-xs font-bold text-slate-800 pb-1.5 border-b border-slate-100">
                                                Visible Columns
                                            </div>
                                            <label
                                                v-for="col in DEFAULT_CATALOG_COLUMNS"
                                                :key="col.id"
                                                class="flex items-center justify-between gap-2 text-xs text-slate-700 py-0.5"
                                                :class="col.canHide === false ? 'opacity-50 cursor-not-allowed' : 'cursor-pointer'"
                                            >
                                                <span>{{ col.label }}</span>
                                                <input
                                                    type="checkbox"
                                                    :checked="columnVisibility[col.id] !== false"
                                                    :disabled="col.canHide === false"
                                                    @change="toggleColumnVisibility(col.id)"
                                                    class="rounded border-slate-300 text-indigo-600 focus:ring-indigo-500"
                                                />
                                            </label>
                                            <div class="pt-2 border-t border-slate-100 flex items-center justify-between">
                                                <button
                                                    type="button"
                                                    @click="resetAllColumnWidths"
                                                    class="text-[11px] font-semibold text-slate-600 hover:text-indigo-600 cursor-pointer"
                                                >
                                                    Reset Sizes
                                                </button>
                                                <button
                                                    type="button"
                                                    @click="showColumnMenu = false"
                                                    class="px-2.5 py-1 rounded bg-slate-100 hover:bg-slate-200 text-slate-700 font-semibold text-[11px] cursor-pointer"
                                                >
                                                    Done
                                                </button>
                                            </div>
                                        </div>
                                    </div>

                                    <button
                                        type="button"
                                        @click="toggleWrapText"
                                        class="px-2.5 py-1.5 rounded-lg border text-xs font-semibold transition-colors whitespace-nowrap cursor-pointer"
                                        :class="
                                            isWrapText
                                                ? 'bg-indigo-600 border-indigo-600 text-white'
                                                : 'bg-white border-slate-200 text-slate-700 hover:bg-slate-50'
                                        "
                                    >
                                        {{ isWrapText ? 'Wrap Text' : 'Single Line' }}
                                    </button>

                                    <button
                                        type="button"
                                        @click="autoFitAllColumns"
                                        title="Auto-expand columns"
                                        class="p-1.5 rounded-lg bg-white border border-slate-200 text-slate-600 hover:text-indigo-600 hover:bg-slate-50 cursor-pointer"
                                    >
                                        <svg class="w-3.5 h-3.5" fill="none" viewBox="0 0 24 24" stroke="currentColor" stroke-width="2">
                                            <path stroke-linecap="round" stroke-linejoin="round" d="M4 8V4m0 0h4M4 4l5 5m11-1V4m0 0h-4m4 0l-5 5M4 16v4m0 0h4m-4 0l5-5m11 5l-5-5m5 5v-4m0 4h-4" />
                                        </svg>
                                    </button>

                                    <button
                                        type="button"
                                        @click="resetAllColumnWidths"
                                        title="Reset column widths"
                                        class="p-1.5 rounded-lg bg-white border border-slate-200 text-slate-600 hover:text-indigo-600 hover:bg-slate-50 cursor-pointer"
                                    >
                                        <svg class="w-3.5 h-3.5" fill="none" viewBox="0 0 24 24" stroke="currentColor" stroke-width="2">
                                            <path stroke-linecap="round" stroke-linejoin="round" d="M3 10h10a8 8 0 018 8v2M3 10l6 6m-6-6l6-6" />
                                        </svg>
                                    </button>
                                </div>
                            </div>
                        </div>

                        <!-- Resizable Catalog Table -->
                        <div class="overflow-x-auto max-h-[680px]">
                            <table
                                class="w-full text-left border-collapse text-xs table-fixed"
                                :style="{ minWidth: `${Math.max(totalTableWidth, 820)}px` }"
                            >
                                <colgroup>
                                    <col
                                        v-for="col in activeColumns"
                                        :key="col.id"
                                        :style="{ width: `${columnWidths[col.id] || col.defaultWidth}px` }"
                                    />
                                </colgroup>

                                <thead>
                                    <tr class="bg-slate-100 border-b border-slate-200 text-slate-700 font-bold sticky top-0 z-10">
                                        <th
                                            v-for="col in activeColumns"
                                            :key="col.id"
                                            :style="{ width: `${columnWidths[col.id] || col.defaultWidth}px` }"
                                            class="relative py-2.5 px-3 select-none group/th"
                                            :class="[
                                                activeResizingCol === col.id ? 'bg-indigo-50 text-indigo-900' : '',
                                                col.align === 'right' ? 'text-right' : col.align === 'center' ? 'text-center' : 'text-left',
                                            ]"
                                        >
                                            <div class="truncate pr-2">
                                                {{ col.id === 'cost' ? `Cost (${currencySymbol})` : col.id === 'retail' ? `Retail (${currencySymbol})` : col.label }}
                                            </div>
                                            <div
                                                class="absolute right-0 top-0 bottom-0 w-2.5 cursor-col-resize flex items-center justify-center group-hover/th:bg-indigo-500/15"
                                                :class="activeResizingCol === col.id ? 'bg-indigo-600/30' : ''"
                                                @mousedown="handleResizeStart(col.id, $event)"
                                                @dblclick="resetColumnWidth(col.id)"
                                                :title="`Drag to resize ${col.label} (double-click to reset)`"
                                            >
                                                <div class="w-[1.5px] h-3.5 bg-slate-300 group-hover/th:bg-indigo-600 rounded-full"></div>
                                            </div>
                                        </th>
                                    </tr>
                                </thead>

                                <tbody class="divide-y divide-slate-100 bg-white">
                                    <tr v-if="isLoading">
                                        <td :colspan="activeColumns.length" class="py-12 text-center text-slate-500 font-medium">
                                            Loading item master catalog...
                                        </td>
                                    </tr>

                                    <tr v-else-if="filteredProducts.length === 0">
                                        <td :colspan="activeColumns.length" class="py-12 px-4 text-center">
                                            <p class="font-semibold text-slate-700">No items match your criteria.</p>
                                            <p class="text-xs text-slate-500 mt-1">
                                                {{ hasActiveFilters ? 'Adjust or clear your active filters to view catalog items.' : 'Add your first item using the Item Master Entry form on the left.' }}
                                            </p>
                                            <button
                                                v-if="hasActiveFilters"
                                                type="button"
                                                @click="clearFilters"
                                                class="mt-3 px-4 py-1.5 rounded-lg bg-slate-900 text-white text-xs font-semibold hover:bg-slate-800 cursor-pointer"
                                            >
                                                Clear Filters
                                            </button>
                                        </td>
                                    </tr>

                                    <tr
                                        v-else
                                        v-for="p in filteredProducts"
                                        :key="p.id"
                                        @dblclick="populateFormForEdit(p)"
                                        class="transition-colors hover:bg-slate-50 cursor-pointer"
                                        :class="editingId === Number(p.id) ? 'bg-indigo-50/70' : ''"
                                    >
                                        <td
                                            v-for="col in activeColumns"
                                            :key="col.id"
                                            class="py-2.5 px-3 align-middle"
                                            :class="[
                                                col.align === 'right' ? 'text-right' : col.align === 'center' ? 'text-center' : 'text-left',
                                                isWrapText ? 'whitespace-normal break-words' : 'whitespace-nowrap overflow-hidden',
                                            ]"
                                        >
                                            <!-- Item / Size SL / Style -->
                                            <template v-if="col.id === 'item'">
                                                <div
                                                    class="font-semibold text-slate-900"
                                                    :class="isWrapText ? '' : 'truncate'"
                                                    :title="`${p.name}${p.size_style ? ` / ${p.size_style}` : ''}${p.sku ? ` (${p.sku})` : ''}`"
                                                >
                                                    {{ p.name }}<span v-if="p.size_style" class="text-slate-500 font-normal"> / {{ p.size_style }}</span>
                                                </div>
                                            </template>

                                            <!-- Barcode -->
                                            <template v-else-if="col.id === 'barcode'">
                                                <div class="font-mono text-[11px] font-semibold text-slate-800" :class="isWrapText ? '' : 'truncate'">
                                                    {{ p.barcode || '—' }}
                                                </div>
                                                <div class="flex items-center gap-1.5 mt-0.5 text-[10px]">
                                                    <span
                                                        class="font-semibold uppercase tracking-wide"
                                                        :class="p.barcode_source === 'manufacturer' ? 'text-indigo-600' : 'text-emerald-700'"
                                                    >
                                                        {{ p.barcode_source === 'manufacturer' ? 'MFR' : 'IN-HOUSE' }}
                                                    </span>
                                                    <span class="text-slate-300">·</span>
                                                    <span class="font-mono text-slate-500">{{ p.barcode_format || 'EAN-13' }}</span>
                                                </div>
                                                <div v-if="p.alternate_barcode" class="text-[10px] font-mono text-slate-400 truncate mt-0.5">
                                                    Alt: {{ p.alternate_barcode }}
                                                </div>
                                            </template>

                                            <!-- Category & Brand -->
                                            <template v-else-if="col.id === 'category_brand'">
                                                <div class="font-medium text-slate-800" :class="isWrapText ? '' : 'truncate'">
                                                    {{ p.category?.name || 'Uncategorized' }}
                                                </div>
                                                <div class="text-[11px] text-slate-500 mt-0.5" :class="isWrapText ? '' : 'truncate'">
                                                    {{ p.brand?.name || 'No Brand' }}
                                                    <span v-if="p.product_group?.name"> / {{ p.product_group.name }}</span>
                                                </div>
                                            </template>

                                            <!-- Cost -->
                                            <template v-else-if="col.id === 'cost'">
                                                <span class="font-mono tabular-nums text-slate-700">
                                                    {{ formatMoney(p.cost_price) }}
                                                </span>
                                            </template>

                                            <!-- Retail -->
                                            <template v-else-if="col.id === 'retail'">
                                                <span class="font-mono tabular-nums font-semibold text-slate-900">
                                                    {{ formatMoney(p.selling_price ?? p.unit_price) }}
                                                </span>
                                            </template>

                                            <!-- VAT (% / Amount) -->
                                            <template v-else-if="col.id === 'vat'">
                                                <div class="font-mono tabular-nums font-semibold text-indigo-700">
                                                    {{ currencySymbol }}{{ formatMoney(getItemVatInfo(p).vatAmount) }}
                                                </div>
                                                <div class="text-[10px] font-mono text-slate-500 mt-0.5">
                                                    {{ getItemVatInfo(p).taxRate }}% · {{ getItemVatInfo(p).shortType }}
                                                </div>
                                            </template>

                                            <!-- GP % -->
                                            <template v-else-if="col.id === 'gp'">
                                                <span
                                                    class="font-mono tabular-nums font-semibold"
                                                    :class="Number(getItemGp(p)) >= 15 ? 'text-emerald-700' : Number(getItemGp(p)) > 0 ? 'text-amber-700' : 'text-rose-600'"
                                                >
                                                    {{ getItemGp(p) }}%
                                                </span>
                                            </template>

                                            <!-- Stock -->
                                            <template v-else-if="col.id === 'stock'">
                                                <span
                                                    class="font-mono tabular-nums font-semibold"
                                                    :class="Number(p.total_stock || 0) <= Number(p.reorder_level ?? 10) ? 'text-amber-700' : 'text-slate-800'"
                                                >
                                                    {{ Number(p.total_stock || 0) }}
                                                </span>
                                                <span class="text-[10px] text-slate-400 ml-1">{{ p.unit || 'pcs' }}</span>
                                            </template>

                                            <!-- Status -->
                                            <template v-else-if="col.id === 'status'">
                                                <span
                                                    class="text-[11px] font-semibold"
                                                    :class="p.is_active === false || p.status === 'INACTIVE' ? 'text-slate-500' : 'text-emerald-700'"
                                                >
                                                    {{ p.is_active === false || p.status === 'INACTIVE' ? 'Inactive' : 'Active' }}
                                                </span>
                                            </template>

                                            <!-- Action -->
                                            <template v-else-if="col.id === 'action'">
                                                <div class="inline-flex items-center justify-end gap-1">
                                                    <button
                                                        type="button"
                                                        @click.stop="router.visit(route('barcodes.index', { product_id: p.id, qty: Math.max(1, Number(p.total_stock || 1)) }))"
                                                        title="Print Barcode Sticker"
                                                        class="p-1.5 rounded hover:bg-emerald-100 text-emerald-700 hover:text-emerald-900 cursor-pointer"
                                                    >
                                                        <svg class="w-3.5 h-3.5" fill="none" viewBox="0 0 24 24" stroke="currentColor" stroke-width="2">
                                                            <path stroke-linecap="round" stroke-linejoin="round" d="M4 7v10M8 7v10M12 7v10M16 7v10M20 7v10" />
                                                        </svg>
                                                    </button>
                                                    <button
                                                        type="button"
                                                        @click.stop="viewProductDetail = p"
                                                        title="Quick View Item"
                                                        class="p-1.5 rounded hover:bg-slate-200/70 text-slate-600 hover:text-slate-900 cursor-pointer"
                                                    >
                                                        <svg class="w-3.5 h-3.5" fill="none" viewBox="0 0 24 24" stroke="currentColor" stroke-width="2">
                                                            <path stroke-linecap="round" stroke-linejoin="round" d="M15 12a3 3 0 11-6 0 3 3 0 016 0z" />
                                                            <path stroke-linecap="round" stroke-linejoin="round" d="M2.458 12C3.732 7.943 7.523 5 12 5c4.478 0 8.268 2.943 9.542 7-1.274 4.057-5.064 7-9.542 7-4.477 0-8.268-2.943-9.542-7z" />
                                                        </svg>
                                                    </button>
                                                    <button
                                                        type="button"
                                                        @click.stop="populateFormForEdit(p)"
                                                        title="Edit in Form"
                                                        class="p-1.5 rounded hover:bg-indigo-100 text-indigo-600 hover:text-indigo-800 cursor-pointer"
                                                    >
                                                        <svg class="w-3.5 h-3.5" fill="none" viewBox="0 0 24 24" stroke="currentColor" stroke-width="2">
                                                            <path stroke-linecap="round" stroke-linejoin="round" d="M11 5H6a2 2 0 00-2 2v11a2 2 0 002 2h11a2 2 0 002-2v-5m-1.414-9.414a2 2 0 112.828 2.828L11.828 15H9v-2.828l8.586-8.586z" />
                                                        </svg>
                                                    </button>
                                                    <button
                                                        type="button"
                                                        @click.stop="requestDeleteProduct(p)"
                                                        title="Delete Item"
                                                        class="p-1.5 rounded hover:bg-rose-100 text-rose-600 hover:text-rose-800 cursor-pointer"
                                                    >
                                                        <svg class="w-3.5 h-3.5" fill="none" viewBox="0 0 24 24" stroke="currentColor" stroke-width="2">
                                                            <path stroke-linecap="round" stroke-linejoin="round" d="M19 7l-.867 12.142A2 2 0 0116.138 21H7.862a2 2 0 01-1.995-1.858L5 7m5 4v6m4-6v6m1-10V4a1 1 0 00-1-1h-4a1 1 0 00-1 1v3M4 7h16" />
                                                        </svg>
                                                    </button>
                                                </div>
                                            </template>
                                        </td>
                                    </tr>
                                </tbody>
                            </table>
                        </div>
                    </div>
                </section>
            </div>
        </div>

        <!-- MODAL: Quick Add Supplier -->
        <div
            v-if="showAddSupplierModal"
            @click.self="showAddSupplierModal = false"
            class="fixed inset-0 z-50 bg-slate-950/50 backdrop-blur-xs flex items-center justify-center p-4"
        >
            <div class="bg-white rounded-xl max-w-lg w-full p-6 space-y-4 border border-slate-200 shadow-xl max-h-[90vh] overflow-y-auto">
                <div class="flex items-center justify-between">
                    <h3 class="text-base font-bold text-slate-900">Add New Supplier / Vendor</h3>
                    <button type="button" @click="showAddSupplierModal = false" class="text-slate-400 hover:text-slate-600 cursor-pointer">
                        <svg class="w-5 h-5" fill="none" viewBox="0 0 24 24" stroke="currentColor" stroke-width="2">
                            <path stroke-linecap="round" stroke-linejoin="round" d="M6 18L18 6M6 6l12 12" />
                        </svg>
                    </button>
                </div>

                <form
                    ref="supplierModalFormRef"
                    @submit.prevent="submitQuickSupplier"
                    @keydown="handleSupplierModalKeyDown"
                    class="space-y-3 text-xs"
                >
                    <div class="grid grid-cols-1 sm:grid-cols-3 gap-3">
                        <div class="sm:col-span-2">
                            <label class="block font-semibold text-slate-700 mb-1">
                                Supplier / Company Name <span class="text-rose-500">*</span>
                            </label>
                            <input
                                v-model="newSupplierName"
                                data-first-field="true"
                                type="text"
                                required
                                placeholder="e.g. Unilever Bangladesh Ltd."
                                class="w-full px-3 py-2 border border-slate-200 rounded-lg text-xs font-medium text-slate-900 focus:border-indigo-500 focus:outline-none"
                            />
                        </div>
                        <div>
                            <label class="block font-semibold text-slate-700 mb-1">Short Name / Prefix</label>
                            <input
                                :value="newSupplierShortName"
                                @input="onSupplierShortNameInput"
                                type="text"
                                placeholder="e.g. UBL"
                                class="w-full px-3 py-2 border border-slate-200 rounded-lg text-xs font-mono uppercase text-slate-800 focus:border-indigo-500 focus:outline-none"
                            />
                        </div>
                    </div>

                    <div class="grid grid-cols-1 sm:grid-cols-2 gap-3">
                        <div>
                            <label class="block font-semibold text-slate-700 mb-1">Contact Person</label>
                            <input
                                v-model="newSupplierContact"
                                type="text"
                                placeholder="e.g. Kamrul Hasan"
                                class="w-full px-3 py-2 border border-slate-200 rounded-lg text-xs text-slate-800 focus:border-indigo-500 focus:outline-none"
                            />
                        </div>
                        <div>
                            <label class="block font-semibold text-slate-700 mb-1">Phone Number</label>
                            <input
                                v-model="newSupplierPhone"
                                type="text"
                                placeholder="e.g. +880 1712-334455"
                                class="w-full px-3 py-2 border border-slate-200 rounded-lg text-xs text-slate-800 focus:border-indigo-500 focus:outline-none"
                            />
                        </div>
                    </div>

                    <div class="grid grid-cols-1 sm:grid-cols-2 gap-3">
                        <div>
                            <label class="block font-semibold text-slate-700 mb-1">Email Address</label>
                            <input
                                v-model="newSupplierEmail"
                                type="email"
                                placeholder="e.g. sales@supplier.com"
                                class="w-full px-3 py-2 border border-slate-200 rounded-lg text-xs text-slate-800 focus:border-indigo-500 focus:outline-none"
                            />
                        </div>
                        <div>
                            <label class="block font-semibold text-slate-700 mb-1">Tax / TIN / BIN Number</label>
                            <input
                                v-model="newSupplierTaxNumber"
                                type="text"
                                placeholder="e.g. TIN-88120391"
                                class="w-full px-3 py-2 border border-slate-200 rounded-lg text-xs font-mono text-slate-800 focus:border-indigo-500 focus:outline-none"
                            />
                        </div>
                    </div>

                    <div class="grid grid-cols-1 sm:grid-cols-3 gap-3">
                        <div>
                            <label class="block font-semibold text-slate-700 mb-1">Opening Balance ({{ currencySymbol }})</label>
                            <input
                                v-model.number="newSupplierOpeningBalance"
                                type="number"
                                step="0.01"
                                class="w-full px-3 py-2 border border-slate-200 rounded-lg text-xs font-mono tabular-nums text-slate-800 focus:border-indigo-500 focus:outline-none"
                            />
                        </div>
                        <div class="sm:col-span-2">
                            <label class="block font-semibold text-slate-700 mb-1">Address</label>
                            <input
                                v-model="newSupplierAddress"
                                type="text"
                                placeholder="e.g. Banani Commercial Area, Dhaka"
                                class="w-full px-3 py-2 border border-slate-200 rounded-lg text-xs text-slate-800 focus:border-indigo-500 focus:outline-none"
                            />
                        </div>
                    </div>

                    <p v-if="quickSupplierError" class="text-xs font-medium text-rose-600">{{ quickSupplierError }}</p>

                    <div class="pt-2 flex justify-end gap-2">
                        <button
                            type="button"
                            @click="showAddSupplierModal = false"
                            class="px-4 py-2 rounded-lg border border-slate-200 font-semibold text-slate-700 hover:bg-slate-50 cursor-pointer"
                        >
                            Cancel
                        </button>
                        <button
                            type="submit"
                            :disabled="quickSupplierLoading"
                            class="px-4 py-2 rounded-lg bg-indigo-600 hover:bg-indigo-700 text-white font-semibold cursor-pointer disabled:opacity-50"
                        >
                            {{ quickSupplierLoading ? 'Saving...' : 'Save Supplier' }}
                        </button>
                    </div>
                </form>
            </div>
        </div>

        <!-- MODAL: Quick Add Category -->
        <div
            v-if="showAddCategoryModal"
            @click.self="showAddCategoryModal = false"
            class="fixed inset-0 z-50 bg-slate-950/50 backdrop-blur-xs flex items-center justify-center p-4"
        >
            <div class="bg-white rounded-xl max-w-md w-full p-6 space-y-4 border border-slate-200 shadow-xl">
                <div class="flex items-center justify-between">
                    <h3 class="text-base font-bold text-slate-900">Add New Category</h3>
                    <button type="button" @click="showAddCategoryModal = false" class="text-slate-400 hover:text-slate-600 cursor-pointer">
                        <svg class="w-5 h-5" fill="none" viewBox="0 0 24 24" stroke="currentColor" stroke-width="2">
                            <path stroke-linecap="round" stroke-linejoin="round" d="M6 18L18 6M6 6l12 12" />
                        </svg>
                    </button>
                </div>

                <form @submit.prevent="submitQuickCategory" class="space-y-3 text-xs">
                    <div>
                        <label class="block font-semibold text-slate-700 mb-1">Category Name <span class="text-rose-500">*</span></label>
                        <input
                            v-model="newCatName"
                            type="text"
                            required
                            placeholder="e.g. Smartphones & Accessories"
                            class="w-full px-3 py-2 border border-slate-200 rounded-lg text-xs font-medium text-slate-900 focus:border-indigo-500 focus:outline-none"
                        />
                    </div>
                    <div>
                        <label class="block font-semibold text-slate-700 mb-1">Category Code (Optional)</label>
                        <input
                            v-model="newCatCode"
                            type="text"
                            placeholder="e.g. PHN"
                            class="w-full px-3 py-2 border border-slate-200 rounded-lg text-xs font-mono text-slate-800 focus:border-indigo-500 focus:outline-none"
                        />
                    </div>
                    <p v-if="quickCatError" class="text-xs font-medium text-rose-600">{{ quickCatError }}</p>
                    <div class="pt-2 flex justify-end gap-2">
                        <button type="button" @click="showAddCategoryModal = false" class="px-4 py-2 rounded-lg border border-slate-200 font-semibold text-slate-700 hover:bg-slate-50 cursor-pointer">
                            Cancel
                        </button>
                        <button type="submit" :disabled="quickCatLoading" class="px-4 py-2 rounded-lg bg-indigo-600 hover:bg-indigo-700 text-white font-semibold cursor-pointer disabled:opacity-50">
                            {{ quickCatLoading ? 'Saving...' : 'Save Category' }}
                        </button>
                    </div>
                </form>
            </div>
        </div>

        <!-- MODAL: Quick Add Brand -->
        <div
            v-if="showAddBrandModal"
            @click.self="showAddBrandModal = false"
            class="fixed inset-0 z-50 bg-slate-950/50 backdrop-blur-xs flex items-center justify-center p-4"
        >
            <div class="bg-white rounded-xl max-w-md w-full p-6 space-y-4 border border-slate-200 shadow-xl">
                <div class="flex items-center justify-between">
                    <h3 class="text-base font-bold text-slate-900">Add New Brand</h3>
                    <button type="button" @click="showAddBrandModal = false" class="text-slate-400 hover:text-slate-600 cursor-pointer">
                        <svg class="w-5 h-5" fill="none" viewBox="0 0 24 24" stroke="currentColor" stroke-width="2">
                            <path stroke-linecap="round" stroke-linejoin="round" d="M6 18L18 6M6 6l12 12" />
                        </svg>
                    </button>
                </div>

                <form @submit.prevent="submitQuickBrand" class="space-y-3 text-xs">
                    <div>
                        <label class="block font-semibold text-slate-700 mb-1">Brand Name <span class="text-rose-500">*</span></label>
                        <input
                            v-model="newBrandName"
                            type="text"
                            required
                            placeholder="e.g. Unilever Bangladesh"
                            class="w-full px-3 py-2 border border-slate-200 rounded-lg text-xs font-medium text-slate-900 focus:border-indigo-500 focus:outline-none"
                        />
                    </div>
                    <div>
                        <label class="block font-semibold text-slate-700 mb-1">Brand Code (Optional)</label>
                        <input
                            v-model="newBrandCode"
                            type="text"
                            placeholder="e.g. UNI"
                            class="w-full px-3 py-2 border border-slate-200 rounded-lg text-xs font-mono text-slate-800 focus:border-indigo-500 focus:outline-none"
                        />
                    </div>
                    <p v-if="quickBrandError" class="text-xs font-medium text-rose-600">{{ quickBrandError }}</p>
                    <div class="pt-2 flex justify-end gap-2">
                        <button type="button" @click="showAddBrandModal = false" class="px-4 py-2 rounded-lg border border-slate-200 font-semibold text-slate-700 hover:bg-slate-50 cursor-pointer">
                            Cancel
                        </button>
                        <button type="submit" :disabled="quickBrandLoading" class="px-4 py-2 rounded-lg bg-indigo-600 hover:bg-indigo-700 text-white font-semibold cursor-pointer disabled:opacity-50">
                            {{ quickBrandLoading ? 'Saving...' : 'Save Brand' }}
                        </button>
                    </div>
                </form>
            </div>
        </div>

        <!-- MODAL: Quick Add Product Group -->
        <div
            v-if="showAddGroupModal"
            @click.self="showAddGroupModal = false"
            class="fixed inset-0 z-50 bg-slate-950/50 backdrop-blur-xs flex items-center justify-center p-4"
        >
            <div class="bg-white rounded-xl max-w-md w-full p-6 space-y-4 border border-slate-200 shadow-xl">
                <div class="flex items-center justify-between">
                    <h3 class="text-base font-bold text-slate-900">Add Product Group</h3>
                    <button type="button" @click="showAddGroupModal = false" class="text-slate-400 hover:text-slate-600 cursor-pointer">
                        <svg class="w-5 h-5" fill="none" viewBox="0 0 24 24" stroke="currentColor" stroke-width="2">
                            <path stroke-linecap="round" stroke-linejoin="round" d="M6 18L18 6M6 6l12 12" />
                        </svg>
                    </button>
                </div>

                <form @submit.prevent="submitQuickGroup" class="space-y-3 text-xs">
                    <div>
                        <label class="block font-semibold text-slate-700 mb-1">Product Group Name <span class="text-rose-500">*</span></label>
                        <input
                            v-model="newGroupName"
                            type="text"
                            required
                            placeholder="e.g. BABY FOOD, GIFT ITEM"
                            class="w-full px-3 py-2 border border-slate-200 rounded-lg text-xs font-medium uppercase text-slate-900 focus:border-indigo-500 focus:outline-none"
                        />
                    </div>
                    <div>
                        <label class="block font-semibold text-slate-700 mb-1">Group Code (Optional)</label>
                        <input
                            v-model="newGroupCode"
                            type="text"
                            placeholder="e.g. BF"
                            class="w-full px-3 py-2 border border-slate-200 rounded-lg text-xs font-mono uppercase text-slate-800 focus:border-indigo-500 focus:outline-none"
                        />
                    </div>
                    <label class="flex items-center gap-2 text-slate-700 cursor-pointer">
                        <input v-model="newGroupAllowDecimal" type="checkbox" class="rounded border-slate-300 text-indigo-600" />
                        <span>Allow decimal quantities for this group</span>
                    </label>
                    <p v-if="quickGroupError" class="text-xs font-medium text-rose-600">{{ quickGroupError }}</p>
                    <div class="pt-2 flex justify-end gap-2">
                        <button type="button" @click="showAddGroupModal = false" class="px-4 py-2 rounded-lg border border-slate-200 font-semibold text-slate-700 hover:bg-slate-50 cursor-pointer">
                            Cancel
                        </button>
                        <button type="submit" :disabled="quickGroupLoading" class="px-4 py-2 rounded-lg bg-indigo-600 hover:bg-indigo-700 text-white font-semibold cursor-pointer disabled:opacity-50">
                            {{ quickGroupLoading ? 'Saving...' : 'Save Group' }}
                        </button>
                    </div>
                </form>
            </div>
        </div>

        <!-- MODAL: Quick Add Unit -->
        <div
            v-if="showAddUnitModal"
            @click.self="showAddUnitModal = false"
            class="fixed inset-0 z-50 bg-slate-950/50 backdrop-blur-xs flex items-center justify-center p-4"
        >
            <div class="bg-white rounded-xl max-w-md w-full p-6 space-y-4 border border-slate-200 shadow-xl">
                <div class="flex items-center justify-between">
                    <h3 class="text-base font-bold text-slate-900">Add Product Unit</h3>
                    <button type="button" @click="showAddUnitModal = false" class="text-slate-400 hover:text-slate-600 cursor-pointer">
                        <svg class="w-5 h-5" fill="none" viewBox="0 0 24 24" stroke="currentColor" stroke-width="2">
                            <path stroke-linecap="round" stroke-linejoin="round" d="M6 18L18 6M6 6l12 12" />
                        </svg>
                    </button>
                </div>

                <form @submit.prevent="submitQuickUnit" class="space-y-3 text-xs">
                    <div>
                        <label class="block font-semibold text-slate-700 mb-1">Unit Name <span class="text-rose-500">*</span></label>
                        <input
                            v-model="newUnitName"
                            type="text"
                            required
                            placeholder="e.g. Feet, Pieces, Carton"
                            class="w-full px-3 py-2 border border-slate-200 rounded-lg text-xs font-medium text-slate-900 focus:border-indigo-500 focus:outline-none"
                        />
                    </div>
                    <div>
                        <label class="block font-semibold text-slate-700 mb-1">Short Symbol <span class="text-rose-500">*</span></label>
                        <input
                            v-model="newUnitShort"
                            type="text"
                            required
                            placeholder="e.g. ft, pcs, ctn"
                            class="w-full px-3 py-2 border border-slate-200 rounded-lg text-xs font-mono lowercase text-slate-800 focus:border-indigo-500 focus:outline-none"
                        />
                    </div>
                    <label class="flex items-center gap-2 text-slate-700 cursor-pointer">
                        <input v-model="newUnitAllowDecimal" type="checkbox" class="rounded border-slate-300 text-indigo-600" />
                        <span>Allow decimal quantities (e.g. 1.5 ft)</span>
                    </label>
                    <p v-if="quickUnitError" class="text-xs font-medium text-rose-600">{{ quickUnitError }}</p>
                    <div class="pt-2 flex justify-end gap-2">
                        <button type="button" @click="showAddUnitModal = false" class="px-4 py-2 rounded-lg border border-slate-200 font-semibold text-slate-700 hover:bg-slate-50 cursor-pointer">
                            Cancel
                        </button>
                        <button type="submit" :disabled="quickUnitLoading" class="px-4 py-2 rounded-lg bg-indigo-600 hover:bg-indigo-700 text-white font-semibold cursor-pointer disabled:opacity-50">
                            {{ quickUnitLoading ? 'Saving...' : 'Save Unit' }}
                        </button>
                    </div>
                </form>
            </div>
        </div>

        <!-- MODAL: Quick View Item Detail -->
        <div
            v-if="viewProductDetail"
            @click.self="viewProductDetail = null"
            class="fixed inset-0 z-50 bg-slate-950/50 backdrop-blur-xs flex items-center justify-center p-4"
        >
            <div class="bg-white rounded-xl max-w-lg w-full p-6 space-y-5 border border-slate-200 shadow-xl">
                <div class="flex items-start justify-between gap-3 border-b border-slate-200 pb-4">
                    <div>
                        <h3 class="text-base font-bold text-slate-900">{{ viewProductDetail.name }}</h3>
                        <p class="text-xs text-slate-500 font-mono mt-0.5">
                            {{ viewProductDetail.product_code || `PRD-${String(viewProductDetail.id).padStart(4, '0')}` }} · SKU: {{ viewProductDetail.sku || 'N/A' }} · Barcode: {{ viewProductDetail.barcode || 'N/A' }} ({{ viewProductDetail.barcode_source === 'manufacturer' ? 'Manufacturer' : 'In-House' }} · {{ viewProductDetail.barcode_format || 'EAN-13' }})
                            <span v-if="viewProductDetail.alternate_barcode"> · Alt: {{ viewProductDetail.alternate_barcode }}</span>
                        </p>
                    </div>
                    <button type="button" @click="viewProductDetail = null" class="text-slate-400 hover:text-slate-600 cursor-pointer">
                        <svg class="w-5 h-5" fill="none" viewBox="0 0 24 24" stroke="currentColor" stroke-width="2">
                            <path stroke-linecap="round" stroke-linejoin="round" d="M6 18L18 6M6 6l12 12" />
                        </svg>
                    </button>
                </div>

                <div class="grid grid-cols-2 gap-3 text-xs">
                    <div>
                        <span class="text-slate-500">Category</span>
                        <p class="font-semibold text-slate-900 mt-0.5">{{ viewProductDetail.category?.name || 'General' }}</p>
                    </div>
                    <div>
                        <span class="text-slate-500">Brand</span>
                        <p class="font-semibold text-slate-900 mt-0.5">{{ viewProductDetail.brand?.name || 'Generic' }}</p>
                    </div>
                    <div>
                        <span class="text-slate-500">Product Group</span>
                        <p class="font-semibold text-slate-900 mt-0.5">{{ viewProductDetail.product_group?.name || '—' }}</p>
                    </div>
                    <div>
                        <span class="text-slate-500">Preferred Supplier</span>
                        <p class="font-semibold text-slate-900 mt-0.5">{{ viewProductDetail.supplier?.name || '—' }}</p>
                    </div>
                    <div>
                        <span class="text-slate-500">Size / Style &amp; Type</span>
                        <p class="font-semibold text-slate-900 mt-0.5 capitalize">
                            {{ viewProductDetail.size_style || 'Standard' }} · {{ viewProductDetail.product_type || 'simple' }}
                        </p>
                    </div>
                    <div>
                        <span class="text-slate-500">VAT (% &amp; Amount) &amp; Reorder</span>
                        <p class="font-semibold text-slate-900 mt-0.5 font-mono tabular-nums">
                            {{ getItemVatInfo(viewProductDetail).taxRate }}% ({{ getItemVatInfo(viewProductDetail).taxType }}) = {{ currencySymbol }}{{ formatMoney(getItemVatInfo(viewProductDetail).vatAmount) }} · Min {{ viewProductDetail.reorder_level ?? 10 }} {{ viewProductDetail.unit || 'pcs' }}
                        </p>
                    </div>
                </div>

                <!-- Pricing Summary Table -->
                <div class="border border-slate-200 rounded-lg overflow-hidden">
                    <table class="w-full text-left text-xs">
                        <thead class="bg-slate-50 border-b border-slate-200 text-slate-700 font-semibold">
                            <tr>
                                <th class="py-2 px-3">Cost</th>
                                <th class="py-2 px-3">GP %</th>
                                <th class="py-2 px-3">Retail</th>
                                <th class="py-2 px-3">VAT (% / {{ currencySymbol }})</th>
                                <th class="py-2 px-3">MRP</th>
                                <th class="py-2 px-3 text-right">Total Stock</th>
                            </tr>
                        </thead>
                        <tbody>
                            <tr class="font-mono tabular-nums">
                                <td class="py-2.5 px-3 text-slate-700">{{ currencySymbol }}{{ formatMoney(viewProductDetail.cost_price) }}</td>
                                <td class="py-2.5 px-3 font-semibold text-emerald-700">{{ getItemGp(viewProductDetail) }}%</td>
                                <td class="py-2.5 px-3 font-bold text-indigo-700">{{ currencySymbol }}{{ formatMoney(viewProductDetail.selling_price ?? viewProductDetail.unit_price) }}</td>
                                <td class="py-2.5 px-3">
                                    <div class="font-semibold text-indigo-700">{{ currencySymbol }}{{ formatMoney(getItemVatInfo(viewProductDetail).vatAmount) }}</div>
                                    <div class="text-[10px] text-slate-500">{{ getItemVatInfo(viewProductDetail).taxRate }}% {{ getItemVatInfo(viewProductDetail).shortType }}</div>
                                </td>
                                <td class="py-2.5 px-3 text-slate-700">{{ currencySymbol }}{{ formatMoney(viewProductDetail.mrp ?? viewProductDetail.selling_price) }}</td>
                                <td class="py-2.5 px-3 text-right font-semibold text-slate-900">{{ Number(viewProductDetail.total_stock || 0) }} {{ viewProductDetail.unit || 'pcs' }}</td>
                            </tr>
                        </tbody>
                    </table>
                </div>

                <div v-if="viewProductDetail.description" class="text-xs text-slate-600">
                    <span class="font-semibold text-slate-700">Notes:</span> {{ viewProductDetail.description }}
                </div>

                <div class="pt-2 border-t border-slate-100 flex items-center justify-between gap-2">
                    <button
                        type="button"
                        @click="populateFormForEdit(viewProductDetail); viewProductDetail = null"
                        class="px-4 py-2 rounded-lg bg-indigo-600 hover:bg-indigo-700 text-white font-semibold text-xs cursor-pointer"
                    >
                        Edit in Form
                    </button>
                    <button
                        type="button"
                        @click="viewProductDetail = null"
                        class="px-4 py-2 rounded-lg border border-slate-200 hover:bg-slate-50 text-slate-700 font-semibold text-xs cursor-pointer"
                    >
                        Close
                    </button>
                </div>
            </div>
        </div>

        <!-- MODAL: Delete Confirmation -->
        <div
            v-if="deleteCandidate"
            @click.self="deleteCandidate = null"
            class="fixed inset-0 z-50 bg-slate-950/50 backdrop-blur-xs flex items-center justify-center p-4"
        >
            <div class="bg-white rounded-xl max-w-sm w-full p-6 space-y-4 border border-slate-200 shadow-xl">
                <h3 class="text-base font-bold text-slate-900">Delete Item Master?</h3>
                <p class="text-xs text-slate-600 leading-relaxed">
                    Are you sure you want to permanently remove <span class="font-semibold text-slate-900">"{{ deleteCandidate.name }}"</span> from the catalog?
                </p>
                <div class="pt-2 flex justify-end gap-2">
                    <button
                        type="button"
                        @click="deleteCandidate = null"
                        class="px-4 py-2 rounded-lg border border-slate-200 font-semibold text-xs text-slate-700 hover:bg-slate-50 cursor-pointer"
                    >
                        Cancel
                    </button>
                    <button
                        type="button"
                        @click="confirmDeleteProduct"
                        :disabled="isDeleting"
                        class="px-4 py-2 rounded-lg bg-rose-600 hover:bg-rose-700 text-white font-semibold text-xs cursor-pointer disabled:opacity-50"
                    >
                        {{ isDeleting ? 'Deleting...' : 'Delete Item' }}
                    </button>
                </div>
            </div>
        </div>
    </AppLayout>
</template>
