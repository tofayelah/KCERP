<script setup>
import { ref, computed, watch, onMounted, nextTick } from 'vue';
import { Head, Link } from '@inertiajs/vue3';
import JsBarcode from 'jsbarcode';
import AppLayout from '@/Layouts/AppLayout.vue';

const props = defineProps({
    products: { type: Array, default: () => [] },
    purchases: { type: Array, default: () => [] },
    company: {
        type: Object,
        default: () => ({
            name: 'Sonari',
            currency_symbol: '৳',
            tax_rate: 0,
            tax_type: 'exclusive',
        }),
    },
    initialPurchaseId: { type: Number, default: null },
    initialProductId: { type: Number, default: null },
    initialQty: { type: Number, default: null },
    autoPrint: { type: Boolean, default: false },
    printToken: { type: String, default: '' },
});

const PREFS_STORAGE_KEY = 'retailcore_barcode_print_prefs_v1';
const PENDING_BATCH_KEY = 'retailcore_pending_barcode_batch';

const A4_PRESETS = [
    { id: '5x11', label: '5 × 11 (38×25mm · 55/page)', cols: 5, rows: 11, stickerW: 38, stickerH: 25, gapX: 2, gapY: 1.5 },
    { id: '4x10', label: '4 × 10 (48×27mm · 40/page)', cols: 4, rows: 10, stickerW: 48, stickerH: 27, gapX: 2.5, gapY: 2 },
    { id: '3x8', label: '3 × 8 (64×34mm · 24/page)', cols: 3, rows: 8, stickerW: 64, stickerH: 34, gapX: 3, gapY: 2.5 },
];

// Printer & Layout Preferences (persisted to localStorage)
const paperMode = ref('thermal_38x25'); // 'thermal_38x25' | 'a4_sheet'
const a4PresetId = ref('5x11');
const skipLabels = ref(0);
const showShopName = ref(true);
const showProductName = ref(true);
const showSizeStyle = ref(true);
const showPrice = ref(true);
const showVatTag = ref(false);
const showInclVat = ref(false);
const showSku = ref(false);
const showCutGuides = ref(true);
const priceSource = ref('retail'); // 'retail' | 'mrp'
const barcodeDensity = ref('standard'); // 'compact' | 'standard' | 'tall'
const previewZoom = ref(1.6);

// Queue & Selection State
const queue = ref([]);
const selectedPurchaseId = ref('');
const pvSearchInput = ref('');
const loadedPurchaseInfo = ref(null);
const importedSourceLabel = ref('');
const productSearch = ref('');
const showSearchDropdown = ref(false);
const statusNotice = ref(null);
const isPrinting = ref(false);
const printFormRef = ref(null);
const printPayloadInputRef = ref(null);

const currencySymbol = computed(() => props.company?.currency_symbol || '৳');
const shopName = computed(() => props.company?.name || 'Sonari');
const activeA4Preset = computed(() => A4_PRESETS.find((p) => p.id === a4PresetId.value) || A4_PRESETS[0]);
const activeVatSuffix = computed(() => {
    if (showVatTag.value) return '+VAT';
    if (showInclVat.value) return 'Incl. VAT';
    return '';
});

watch(showVatTag, (val) => {
    if (val && showInclVat.value) showInclVat.value = false;
});
watch(showInclVat, (val) => {
    if (val && showVatTag.value) showVatTag.value = false;
});

function loadPrefs() {
    try {
        const raw = localStorage.getItem(PREFS_STORAGE_KEY);
        if (!raw) return;
        const parsed = JSON.parse(raw);
        if (parsed.paperMode === 'thermal_38x25' || parsed.paperMode === 'a4_sheet') paperMode.value = parsed.paperMode;
        if (A4_PRESETS.some((p) => p.id === parsed.a4PresetId)) a4PresetId.value = parsed.a4PresetId;
        if (typeof parsed.showShopName === 'boolean') showShopName.value = parsed.showShopName;
        if (typeof parsed.showProductName === 'boolean') showProductName.value = parsed.showProductName;
        if (typeof parsed.showSizeStyle === 'boolean') showSizeStyle.value = parsed.showSizeStyle;
        if (typeof parsed.showPrice === 'boolean') showPrice.value = parsed.showPrice;
        if (typeof parsed.showVatTag === 'boolean') showVatTag.value = parsed.showVatTag;
        if (typeof parsed.showInclVat === 'boolean') showInclVat.value = parsed.showInclVat && !showVatTag.value;
        if (typeof parsed.showSku === 'boolean') showSku.value = parsed.showSku;
        if (typeof parsed.showCutGuides === 'boolean') showCutGuides.value = parsed.showCutGuides;
        if (parsed.priceSource === 'retail' || parsed.priceSource === 'mrp') priceSource.value = parsed.priceSource;
        if (['compact', 'standard', 'tall'].includes(parsed.barcodeDensity)) barcodeDensity.value = parsed.barcodeDensity;
    } catch {
        // Ignore malformed localStorage
    }
}

function savePrefs() {
    try {
        localStorage.setItem(
            PREFS_STORAGE_KEY,
            JSON.stringify({
                paperMode: paperMode.value,
                a4PresetId: a4PresetId.value,
                showShopName: showShopName.value,
                showProductName: showProductName.value,
                showSizeStyle: showSizeStyle.value,
                showPrice: showPrice.value,
                showVatTag: showVatTag.value,
                showInclVat: showInclVat.value,
                showSku: showSku.value,
                showCutGuides: showCutGuides.value,
                priceSource: priceSource.value,
                barcodeDensity: barcodeDensity.value,
            })
        );
    } catch {
        // Ignore storage quota errors
    }
}

watch(
    [
        paperMode,
        a4PresetId,
        showShopName,
        showProductName,
        showSizeStyle,
        showPrice,
        showVatTag,
        showInclVat,
        showSku,
        showCutGuides,
        priceSource,
        barcodeDensity,
    ],
    savePrefs
);

function setNotice(type, message) {
    statusNotice.value = { type, message };
    setTimeout(() => {
        if (statusNotice.value?.message === message) {
            statusNotice.value = null;
        }
    }, 4500);
}

// Validate EAN-13 check digit so JsBarcode never throws on 13-digit codes with custom digits
function isValidEan13(code) {
    if (!/^\d{13}$/.test(code)) return false;
    let sum = 0;
    for (let i = 0; i < 12; i++) {
        sum += Number(code[i]) * (i % 2 === 0 ? 1 : 3);
    }
    const check = (10 - (sum % 10)) % 10;
    return check === Number(code[12]);
}

function resolveBarcodeValue(item) {
    const raw = String(item.barcode || item.sku || item.product_code || `PRD${item.product_id || item.id || '0001'}`).trim();
    return raw || '000000000000';
}

function getDisplayPrice(item) {
    const retail = Number(item.selling_price ?? item.unit_price ?? 0);
    const mrpVal = Number(item.mrp ?? retail);
    if (priceSource.value === 'mrp') {
        return mrpVal > 0 ? mrpVal : retail;
    }
    return retail > 0 ? retail : mrpVal;
}

function formatMoney(val) {
    const num = Number(val || 0);
    return Number.isInteger(num) ? num.toLocaleString('en-US') : num.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
}

function getVatShortLabel(item) {
    const rate = Number(item.tax_rate ?? props.company?.tax_rate ?? 0);
    const type = item.tax_type || props.company?.tax_type || 'exclusive';
    if (type === 'exempt' || rate <= 0) return 'VAT Exempt';
    return type === 'inclusive' ? 'Incl. VAT' : `+${rate}% VAT`;
}

// Generate crisp vector SVG markup for any barcode string using JsBarcode
const barcodeSvgCache = new Map();

function generateBarcodeSvg(code, opts = {}) {
    const cleanCode = String(code || '000000000000').trim() || '000000000000';
    const density = opts.density || barcodeDensity.value;
    const height = opts.height || (density === 'compact' ? 24 : density === 'tall' ? 36 : 30);
    const fontSize = opts.fontSize || 9;
    const width = opts.barWidth || (cleanCode.length > 14 ? 1.05 : 1.3);
    const cacheKey = `${cleanCode}|${height}|${fontSize}|${width}`;
    if (barcodeSvgCache.has(cacheKey)) {
        return barcodeSvgCache.get(cacheKey);
    }

    const svgEl = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
    const commonOpts = {
        width,
        height,
        displayValue: true,
        fontSize,
        font: 'monospace',
        fontOptions: 'bold',
        textMargin: 1.5,
        margin: 0,
        background: '#ffffff',
        lineColor: '#000000',
        format: 'CODE128',
    };

    try {
        JsBarcode(svgEl, cleanCode, commonOpts);
    } catch {
        try {
            JsBarcode(svgEl, cleanCode.replace(/[^\x20-\x7E]/g, '') || '000000', commonOpts);
        } catch {
            return `<div style="font-family:monospace;font-size:9px;font-weight:700;">${cleanCode}</div>`;
        }
    }

    svgEl.setAttribute('preserveAspectRatio', 'xMidYMid meet');
    svgEl.style.width = '100%';
    svgEl.style.height = 'auto';
    svgEl.style.maxHeight = `${height + fontSize + 4}px`;
    svgEl.style.display = 'block';

    const markup = svgEl.outerHTML;
    barcodeSvgCache.set(cacheKey, markup);
    return markup;
}

// Product lookup helpers
const productById = computed(() => {
    const map = new Map();
    for (const p of props.products || []) {
        map.set(Number(p.id), p);
    }
    return map;
});

function buildQueueRow(product, qty = 1, overrides = {}) {
    const price = Number(overrides.selling_price ?? product.selling_price ?? product.unit_price ?? 0);
    const mrpVal = Number(overrides.mrp ?? product.mrp ?? price);
    return {
        product_id: Number(product.id),
        name: product.name || 'Unnamed Product',
        sku: product.sku || product.product_code || '',
        barcode: resolveBarcodeValue(product),
        size_style: product.size_style || '',
        selling_price: price,
        mrp: mrpVal,
        tax_rate: Number(product.tax_rate ?? props.company?.tax_rate ?? 0),
        tax_type: product.tax_type || props.company?.tax_type || 'exclusive',
        total_stock: Number(product.total_stock || 0),
        qty: Math.max(1, Math.round(Number(qty || 1))),
    };
}

function addProductToQueue(product, qty = 1) {
    if (!product) return;
    const existing = queue.value.find((q) => q.product_id === Number(product.id));
    if (existing) {
        existing.qty = Math.min(5000, existing.qty + Math.max(1, Math.round(Number(qty || 1))));
    } else {
        queue.value.push(buildQueueRow(product, qty));
    }
    productSearch.value = '';
    showSearchDropdown.value = false;
}

function handleSearchBlur() {
    window.setTimeout(() => {
        showSearchDropdown.value = false;
    }, 160);
}

function removeQueueRow(productId) {
    queue.value = queue.value.filter((q) => q.product_id !== productId);
}

function adjustRowQty(row, delta) {
    row.qty = Math.max(1, Math.min(5000, Number(row.qty || 1) + delta));
}

function clearQueue() {
    queue.value = [];
    selectedPurchaseId.value = '';
    pvSearchInput.value = '';
    loadedPurchaseInfo.value = null;
    importedSourceLabel.value = '';
}

const purchaseEntriesOnly = computed(() =>
    (props.purchases || []).filter(
        (po) =>
            po.document_type === 'purchase_invoice' ||
            String(po.voucher_no || po.order_number || '')
                .toUpperCase()
                .startsWith('PV-')
    )
);

function loadFromPurchase(purchaseId, silent = false) {
    const po = purchaseEntriesOnly.value.find((p) => Number(p.id) === Number(purchaseId));
    if (!po) return false;

    const rows = [];
    for (const item of po.items || []) {
        const prod = productById.value.get(Number(item.product_id));
        const qty = Math.max(1, Math.round(Number(item.received_quantity || item.quantity || 1)));
        if (prod) {
            rows.push(
                buildQueueRow(prod, qty, {
                    selling_price: Number(item.unit_selling_price || prod.selling_price || prod.unit_price || 0),
                })
            );
        } else {
            rows.push({
                product_id: Number(item.product_id || Date.now()),
                name: item.product?.name || item.product_name || 'Purchased Item',
                sku: item.product?.sku || item.sku || '',
                barcode: String(item.product?.barcode || item.barcode || item.sku || `PRD${item.product_id}`),
                size_style: item.product?.size_style || '',
                selling_price: Number(item.unit_selling_price || item.unit_cost || 0),
                mrp: Number(item.unit_selling_price || item.unit_cost || 0),
                tax_rate: Number(props.company?.tax_rate ?? 0),
                tax_type: props.company?.tax_type || 'exclusive',
                total_stock: qty,
                qty,
            });
        }
    }

    if (rows.length === 0) {
        if (!silent) setNotice('error', `No line items found in ${po.voucher_no || po.order_number || 'selected Purchase Entry'}.`);
        return false;
    }

    const totalQty = rows.reduce((s, r) => s + r.qty, 0);
    const pvNo = po.voucher_no || po.order_number || `PV #${po.id}`;
    queue.value = rows;
    selectedPurchaseId.value = String(po.id);
    pvSearchInput.value = pvNo;
    loadedPurchaseInfo.value = {
        id: po.id,
        pv_no: pvNo,
        supplier_name: po.supplier?.name || 'Supplier',
        challan_no: po.supplier_invoice_number || po.supplier_ref || '—',
        date: po.order_date || '—',
        warehouse_name: po.warehouse?.name || '—',
        status: po.invoice_status || (po.status === 'received' ? 'POSTED' : String(po.status || 'DRAFT').toUpperCase()),
        item_count: rows.length,
        total_qty: totalQty,
        total_amount: Number(po.total_amount || 0),
    };
    importedSourceLabel.value = `${pvNo} · ${po.supplier?.name || 'Supplier'}`;
    if (!silent) {
        setNotice('success', `Loaded ${rows.length} items (${totalQty} stickers) from ${pvNo}.`);
    }
    return true;
}

function loadFromPvInput() {
    const raw = pvSearchInput.value.trim();
    if (!raw) {
        setNotice('error', 'Please paste or enter a PV No. (e.g. PV-2026-0001).');
        return;
    }
    const q = raw.toLowerCase();
    const list = purchaseEntriesOnly.value;

    const exact = list.find((p) => {
        const candidates = [p.voucher_no, p.order_number, p.po_number, p.supplier_invoice_number, p.supplier_ref]
            .filter(Boolean)
            .map((v) => String(v).trim().toLowerCase());
        return candidates.includes(q);
    });

    const partial =
        exact ||
        list.find((p) => {
            const candidates = [p.voucher_no, p.order_number, p.supplier_invoice_number, p.supplier_ref]
                .filter(Boolean)
                .map((v) => String(v).trim().toLowerCase());
            return candidates.some((c) => c.includes(q));
        });

    if (!partial) {
        loadedPurchaseInfo.value = null;
        setNotice('error', `No Purchase Entry found matching PV No. "${raw}".`);
        return;
    }

    loadFromPurchase(partial.id, false);
}

function addAllInStockProducts() {
    const inStock = (props.products || []).filter((p) => Number(p.total_stock || 0) > 0);
    if (inStock.length === 0) {
        setNotice('error', 'No products currently have stock greater than 0.');
        return;
    }
    queue.value = inStock.map((p) => buildQueueRow(p, Math.max(1, Math.round(Number(p.total_stock || 1)))));
    importedSourceLabel.value = `All In-Stock Items (${inStock.length} products)`;
    setNotice('success', `Loaded ${inStock.length} in-stock products with their current stock quantities.`);
}

const filteredCatalogProducts = computed(() => {
    const q = productSearch.value.trim().toLowerCase();
    const list = props.products || [];
    if (!q) return list.slice(0, 12);
    return list
        .filter((p) => {
            const hay = [p.name, p.size_style, p.sku, p.product_code, p.barcode, p.alternate_barcode, p.category?.name, p.brand?.name]
                .filter(Boolean)
                .join(' ')
                .toLowerCase();
            return hay.includes(q);
        })
        .slice(0, 15);
});

const totalStickers = computed(() => queue.value.reduce((sum, r) => sum + Math.max(0, Number(r.qty || 0)), 0));

const totalA4Pages = computed(() => {
    if (totalStickers.value === 0) return 0;
    const perPage = activeA4Preset.value.cols * activeA4Preset.value.rows;
    const offset = Math.max(0, Math.min(perPage - 1, Number(skipLabels.value || 0)));
    return Math.ceil((totalStickers.value + offset) / perPage);
});

// Expanded flat sticker list (capped for screen preview performance, full list used during actual print)
const expandedStickers = computed(() => {
    const list = [];
    for (const row of queue.value) {
        const count = Math.max(0, Math.min(5000, Math.round(Number(row.qty || 0))));
        for (let i = 0; i < count; i++) {
            list.push(row);
        }
    }
    return list;
});

// Preview cells for A4 Page 1
const a4PreviewPage1Cells = computed(() => {
    const preset = activeA4Preset.value;
    const perPage = preset.cols * preset.rows;
    const offset = Math.max(0, Math.min(perPage - 1, Number(skipLabels.value || 0)));
    const cells = [];
    for (let i = 0; i < offset; i++) {
        cells.push({ skipped: true, item: null });
    }
    const remainingSlots = perPage - offset;
    for (let i = 0; i < remainingSlots; i++) {
        const item = expandedStickers.value[i] || null;
        cells.push({ skipped: false, item });
    }
    return cells;
});

function escapeHtml(str) {
    return String(str ?? '')
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;')
        .replace(/'/g, '&#39;');
}

function renderStickerInnerHtml(item, isThermal) {
    const price = getDisplayPrice(item);
    const vatLabel = getVatShortLabel(item);
    const svg = generateBarcodeSvg(item.barcode, {
        height: isThermal
            ? barcodeDensity.value === 'compact'
                ? 22
                : barcodeDensity.value === 'tall'
                  ? 32
                  : 27
            : activeA4Preset.value.id === '3x8'
              ? 36
              : barcodeDensity.value === 'compact'
                ? 22
                : barcodeDensity.value === 'tall'
                  ? 31
                  : 26,
        fontSize: isThermal ? 8.5 : activeA4Preset.value.id === '3x8' ? 10 : 8.5,
        barWidth: item.barcode.length > 14 ? 1.0 : 1.25,
    });

    const shopHtml = showShopName.value
        ? `<div class="st-shop">${escapeHtml(shopName.value)}</div>`
        : '';

    const nameText = showSizeStyle.value && item.size_style ? `${item.name} (${item.size_style})` : item.name;
    const nameHtml = showProductName.value
        ? `<div class="st-name">${escapeHtml(nameText)}</div>`
        : '';

    const skuHtml = showSku.value && item.sku ? `<span class="st-sku">${escapeHtml(item.sku)}</span>` : '';
    const priceHtml = showPrice.value
        ? `<span class="st-price">${escapeHtml(currencySymbol.value)}${escapeHtml(formatMoney(price))}${
              showVatTag.value ? ` <span class="st-vat">${escapeHtml(vatLabel)}</span>` : ''
          }</span>`
        : '';

    const footerHtml =
        skuHtml || priceHtml
            ? `<div class="st-footer">${skuHtml}${priceHtml}</div>`
            : '';

    return `${shopHtml}${nameHtml}<div class="st-barcode">${svg}</div>${footerHtml}`;
}

function buildPrintDocumentHtml() {
    const items = expandedStickers.value;
    if (paperMode.value === 'thermal_38x25') {
        const stickersHtml = items
            .map((item) => `<div class="thermal-sticker">${renderStickerInnerHtml(item, true)}</div>`)
            .join('');

        return `<!DOCTYPE html>
<html>
<head>
<meta charset="utf-8" />
<title>Barcode Stickers 38x25mm</title>
<style>
  @page {
    size: 38mm 25mm;
    margin: 0;
  }
  * { box-sizing: border-box; margin: 0; padding: 0; }
  html, body {
    width: 38mm;
    background: #ffffff;
    color: #000000;
    font-family: 'Plus Jakarta Sans', 'Segoe UI', Arial, sans-serif;
    -webkit-print-color-adjust: exact;
    print-color-adjust: exact;
  }
  .thermal-sticker {
    width: 38mm;
    height: 25mm;
    padding: 1.2mm 1.5mm 1mm;
    display: flex;
    flex-direction: column;
    justify-content: space-between;
    align-items: center;
    text-align: center;
    overflow: hidden;
    page-break-after: always;
    break-after: page;
  }
  .thermal-sticker:last-child {
    page-break-after: auto;
    break-after: auto;
  }
  .st-shop {
    font-size: 6.5pt;
    font-weight: 800;
    letter-spacing: 0.04em;
    text-transform: uppercase;
    line-height: 1.05;
    width: 100%;
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
  }
  .st-name {
    font-size: 6.8pt;
    font-weight: 700;
    line-height: 1.1;
    width: 100%;
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
  }
  .st-barcode {
    width: 100%;
    flex: 1;
    display: flex;
    align-items: center;
    justify-content: center;
    overflow: hidden;
    margin: 0.3mm 0;
  }
  .st-barcode svg {
    max-width: 34.5mm !important;
    max-height: 12.2mm !important;
    width: auto !important;
    height: auto !important;
  }
  .st-footer {
    width: 100%;
    display: flex;
    align-items: baseline;
    justify-content: center;
    gap: 1.5mm;
    line-height: 1;
  }
  .st-sku {
    font-family: monospace;
    font-size: 5.5pt;
    font-weight: 600;
    color: #222;
  }
  .st-price {
    font-size: 8.2pt;
    font-weight: 800;
    font-variant-numeric: tabular-nums;
  }
  .st-vat {
    font-size: 5.2pt;
    font-weight: 600;
  }
</style>
</head>
<body>${stickersHtml}</body>
</html>`;
    }

    // A4 Sticker Sheet Mode
    const preset = activeA4Preset.value;
    const perPage = preset.cols * preset.rows;
    const offset = Math.max(0, Math.min(perPage - 1, Number(skipLabels.value || 0)));
    const allCells = [];
    for (let i = 0; i < offset; i++) allCells.push(null);
    for (const it of items) allCells.push(it);

    const pagesHtml = [];
    for (let p = 0; p < allCells.length; p += perPage) {
        const slice = allCells.slice(p, p + perPage);
        while (slice.length < perPage) slice.push(null);

        const cellsMarkup = slice
            .map((cell) => {
                if (!cell) {
                    return `<div class="a4-cell a4-cell-empty"></div>`;
                }
                return `<div class="a4-cell">${renderStickerInnerHtml(cell, false)}</div>`;
            })
            .join('');
        pagesHtml.push(`<div class="a4-page">${cellsMarkup}</div>`);
    }

    const borderCss = showCutGuides.value ? 'border: 0.2mm dashed #cbd5e1;' : 'border: 0.2mm solid transparent;';
    const isLarge = preset.id === '3x8';

    return `<!DOCTYPE html>
<html>
<head>
<meta charset="utf-8" />
<title>Barcode Stickers A4 Sheet (${preset.label})</title>
<style>
  @page {
    size: A4 portrait;
    margin: 5mm;
  }
  * { box-sizing: border-box; margin: 0; padding: 0; }
  html, body {
    background: #ffffff;
    color: #000000;
    font-family: 'Plus Jakarta Sans', 'Segoe UI', Arial, sans-serif;
    -webkit-print-color-adjust: exact;
    print-color-adjust: exact;
  }
  .a4-page {
    width: 200mm;
    min-height: 285mm;
    display: grid;
    grid-template-columns: repeat(${preset.cols}, ${preset.stickerW}mm);
    grid-auto-rows: ${preset.stickerH}mm;
    column-gap: ${preset.gapX}mm;
    row-gap: ${preset.gapY}mm;
    justify-content: center;
    align-content: start;
    page-break-after: always;
    break-after: page;
  }
  .a4-page:last-child {
    page-break-after: auto;
    break-after: auto;
  }
  .a4-cell {
    width: ${preset.stickerW}mm;
    height: ${preset.stickerH}mm;
    padding: ${isLarge ? '1.8mm 2mm' : '1.1mm 1.4mm'};
    ${borderCss}
    border-radius: 0.8mm;
    display: flex;
    flex-direction: column;
    justify-content: space-between;
    align-items: center;
    text-align: center;
    overflow: hidden;
  }
  .a4-cell-empty {
    border-color: transparent !important;
  }
  .st-shop {
    font-size: ${isLarge ? '7.5pt' : '6.2pt'};
    font-weight: 800;
    letter-spacing: 0.04em;
    text-transform: uppercase;
    line-height: 1.05;
    width: 100%;
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
  }
  .st-name {
    font-size: ${isLarge ? '8pt' : '6.6pt'};
    font-weight: 700;
    line-height: 1.1;
    width: 100%;
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
  }
  .st-barcode {
    width: 100%;
    flex: 1;
    display: flex;
    align-items: center;
    justify-content: center;
    overflow: hidden;
    margin: 0.3mm 0;
  }
  .st-barcode svg {
    max-width: ${preset.stickerW - 3.5}mm !important;
    max-height: ${isLarge ? '16mm' : '12mm'} !important;
    width: auto !important;
    height: auto !important;
  }
  .st-footer {
    width: 100%;
    display: flex;
    align-items: baseline;
    justify-content: center;
    gap: 1.5mm;
    line-height: 1;
  }
  .st-sku {
    font-family: monospace;
    font-size: ${isLarge ? '6.5pt' : '5.3pt'};
    font-weight: 600;
    color: #222;
  }
  .st-price {
    font-size: ${isLarge ? '9.5pt' : '8pt'};
    font-weight: 800;
    font-variant-numeric: tabular-nums;
  }
  .st-vat {
    font-size: ${isLarge ? '6pt' : '5pt'};
    font-weight: 600;
  }
</style>
</head>
<body>${pagesHtml.join('')}</body>
</html>`;
}

function triggerPrintStickers() {
    if (totalStickers.value === 0) {
        setNotice('error', 'Add at least one product or import a Purchase Entry before printing.');
        return;
    }

    const formEl = printFormRef.value;
    const inputEl = printPayloadInputRef.value;
    if (!formEl || !inputEl) {
        setNotice('error', 'Print form is not ready yet. Please try again.');
        return;
    }

    isPrinting.value = true;
    try {
        const payload = {
            shopName: shopName.value,
            currencySymbol: currencySymbol.value,
            paperMode: paperMode.value,
            a4PresetId: a4PresetId.value,
            skipLabels: Number(skipLabels.value || 0),
            showShopName: showShopName.value,
            showProductName: showProductName.value,
            showSizeStyle: showSizeStyle.value,
            showPrice: showPrice.value,
            showVatTag: Boolean(activeVatSuffix.value),
            showSku: showSku.value,
            showCutGuides: showCutGuides.value,
            barcodeDensity: barcodeDensity.value,
            items: queue.value.map((row) => ({
                name: row.name,
                sku: row.sku,
                barcode: row.barcode,
                size_style: row.size_style,
                priceText: `Price: ${formatMoney(getDisplayPrice(row))}`,
                vatLabel: activeVatSuffix.value,
                qty: Math.max(1, Math.round(Number(row.qty || 1))),
            })),
        };

        inputEl.value = JSON.stringify(payload);
        formEl.submit();
        setNotice('success', `Opened print sheet for ${totalStickers.value} stickers in a new tab.`);
    } catch {
        setNotice('error', 'Could not open the print sheet.');
    } finally {
        setTimeout(() => {
            isPrinting.value = false;
        }, 400);
    }
}

onMounted(() => {
    loadPrefs();

    let loaded = false;

    // 1. Check sessionStorage handoff from New Purchase Entry (supports instant 1-click print even before reload)
    try {
        const rawPending = sessionStorage.getItem(PENDING_BATCH_KEY);
        if (rawPending) {
            sessionStorage.removeItem(PENDING_BATCH_KEY);
            const batch = JSON.parse(rawPending);
            if (Array.isArray(batch?.items) && batch.items.length > 0) {
                queue.value = batch.items.map((it) => {
                    const prod = productById.value.get(Number(it.product_id));
                    if (prod) {
                        return buildQueueRow(prod, it.qty || it.quantity || 1, {
                            selling_price: it.selling_price ?? prod.selling_price,
                        });
                    }
                    return {
                        product_id: Number(it.product_id || Date.now()),
                        name: it.name || 'Item',
                        sku: it.sku || '',
                        barcode: String(it.barcode || it.sku || `PRD${it.product_id}`),
                        size_style: it.size_style || '',
                        selling_price: Number(it.selling_price || it.unit_cost || 0),
                        mrp: Number(it.mrp || it.selling_price || 0),
                        tax_rate: Number(it.tax_rate ?? props.company?.tax_rate ?? 0),
                        tax_type: it.tax_type || props.company?.tax_type || 'exclusive',
                        total_stock: Number(it.qty || it.quantity || 1),
                        qty: Math.max(1, Math.round(Number(it.qty || it.quantity || 1))),
                    };
                });
                importedSourceLabel.value = batch.sourceLabel || 'Purchase Entry';
                if (batch.purchaseId) selectedPurchaseId.value = String(batch.purchaseId);
                loaded = true;

                if (batch.autoPrint) {
                    setNotice('success', `Loaded ${queue.value.length} items (${totalStickers.value} stickers) — click "Print Stickers" to print.`);
                }
            }
        }
    } catch {
        // Ignore sessionStorage read failure
    }

    // 2. Query param ?purchase_id=
    if (!loaded && props.initialPurchaseId) {
        loaded = loadFromPurchase(props.initialPurchaseId, true);
    }

    // 3. Query param ?product_id=
    if (!loaded && props.initialProductId) {
        const prod = productById.value.get(Number(props.initialProductId));
        if (prod) {
            queue.value = [buildQueueRow(prod, props.initialQty || Math.max(1, Number(prod.total_stock || 1)))];
            importedSourceLabel.value = `Item Master · ${prod.name}`;
            loaded = true;
        }
    }

    // 4. Optional auto_print query flag
    if (loaded && props.autoPrint) {
        setNotice('success', `Loaded ${totalStickers.value} stickers — click "Print Stickers" to open the print sheet.`);
    }
});
</script>

<template>
    <Head title="Barcode Sticker Print" />

    <AppLayout>
        <div class="max-w-[1440px] mx-auto px-4 sm:px-6 lg:px-8 py-6 space-y-5">
            <!-- Top Bar -->
            <div class="flex flex-col md:flex-row md:items-center md:justify-between gap-4 pb-4 border-b border-slate-200">
                <div>
                    <nav class="flex items-center gap-2 text-xs text-slate-500 mb-1">
                        <Link :href="route('products.item-information')" class="hover:text-slate-800 transition-colors">
                            Item Information
                        </Link>
                        <span>/</span>
                        <span class="text-slate-900 font-medium">Barcode Sticker Print</span>
                    </nav>
                    <div class="flex flex-wrap items-center gap-3">
                        <h1 class="text-xl font-bold tracking-tight text-slate-900">Barcode Sticker Print Studio</h1>
                        <span class="text-xs text-slate-500 font-mono tabular-nums">
                            {{ queue.length }} {{ queue.length === 1 ? 'item' : 'items' }} ·
                            <strong class="text-slate-900">{{ totalStickers }}</strong>
                            {{ totalStickers === 1 ? 'sticker' : 'stickers' }}
                            <template v-if="paperMode === 'a4_sheet' && totalA4Pages > 0">
                                · {{ totalA4Pages }} A4 {{ totalA4Pages === 1 ? 'sheet' : 'sheets' }}
                            </template>
                        </span>
                    </div>
                </div>

                <div class="flex flex-wrap items-center gap-2 shrink-0">
                    <Link
                        :href="route('purchases.invoices.create')"
                        class="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-semibold text-slate-700 bg-white border border-slate-200 rounded-lg hover:bg-slate-50 transition-colors whitespace-nowrap"
                    >
                        New Purchase Entry
                    </Link>

                    <button
                        v-if="queue.length > 0"
                        type="button"
                        @click="clearQueue"
                        class="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-semibold text-slate-700 bg-white border border-slate-200 rounded-lg hover:bg-slate-50 transition-colors cursor-pointer whitespace-nowrap"
                    >
                        Clear Queue
                    </button>

                    <button
                        type="button"
                        :disabled="totalStickers === 0 || isPrinting"
                        @click="triggerPrintStickers"
                        class="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold text-white bg-indigo-600 rounded-lg hover:bg-indigo-700 disabled:opacity-50 transition-colors cursor-pointer whitespace-nowrap"
                    >
                        <svg class="w-4 h-4 shrink-0" fill="none" viewBox="0 0 24 24" stroke="currentColor" stroke-width="2">
                            <path stroke-linecap="round" stroke-linejoin="round" d="M17 17h2a2 2 0 002-2v-4a2 2 0 00-2-2H5a2 2 0 00-2 2v4a2 2 0 002 2h2m2 4h6a2 2 0 002-2v-4a2 2 0 00-2-2H9a2 2 0 00-2 2v4a2 2 0 002 2zm8-12V5a2 2 0 00-2-2H9a2 2 0 00-2 2v4h10z" />
                        </svg>
                        <span>
                            {{ isPrinting ? 'Preparing...' : `Print ${totalStickers > 0 ? `${totalStickers} ` : ''}Stickers` }}
                        </span>
                    </button>
                </div>
            </div>

            <!-- Inline Notice -->
            <div
                v-if="statusNotice"
                class="flex items-center justify-between gap-3 px-4 py-2.5 rounded-lg border text-xs font-medium"
                :class="
                    statusNotice.type === 'error'
                        ? 'bg-rose-50 border-rose-200 text-rose-800'
                        : 'bg-emerald-50 border-emerald-200 text-emerald-800'
                "
            >
                <span>{{ statusNotice.message }}</span>
                <button type="button" @click="statusNotice = null" class="text-slate-500 hover:text-slate-800 cursor-pointer">
                    Dismiss
                </button>
            </div>

            <!-- Main 2-Column Workspace -->
            <div class="grid grid-cols-1 xl:grid-cols-12 gap-6 items-start">
                <!-- LEFT COLUMN (5 cols): Printer Setup + Purchase Import + Queue -->
                <div class="xl:col-span-5 space-y-4">
                    <!-- 1. Paper Size & Sticker Layout Settings -->
                    <section class="bg-white rounded-xl border border-slate-200 divide-y divide-slate-100">
                        <div class="px-5 py-3.5 bg-slate-50/70 flex items-center justify-between gap-2">
                            <h2 class="text-xs font-bold text-slate-900">1. Paper &amp; Sticker Size</h2>
                            <span class="text-xs text-slate-500 font-mono">
                                {{ paperMode === 'thermal_38x25' ? '38 × 25 mm' : activeA4Preset.label }}
                            </span>
                        </div>

                        <div class="p-5 space-y-4 text-xs">
                            <!-- Paper Mode Segmented Selector -->
                            <div class="grid grid-cols-2 gap-1.5 p-1 bg-slate-100 rounded-lg border border-slate-200">
                                <button
                                    type="button"
                                    @click="paperMode = 'thermal_38x25'"
                                    class="py-2 px-3 rounded-md text-xs font-semibold transition-colors cursor-pointer text-center"
                                    :class="
                                        paperMode === 'thermal_38x25'
                                            ? 'bg-white text-indigo-700 shadow-xs border border-indigo-200'
                                            : 'text-slate-600 hover:text-slate-900'
                                    "
                                >
                                    38×25mm Thermal Roll
                                </button>
                                <button
                                    type="button"
                                    @click="paperMode = 'a4_sheet'"
                                    class="py-2 px-3 rounded-md text-xs font-semibold transition-colors cursor-pointer text-center"
                                    :class="
                                        paperMode === 'a4_sheet'
                                            ? 'bg-white text-indigo-700 shadow-xs border border-indigo-200'
                                            : 'text-slate-600 hover:text-slate-900'
                                    "
                                >
                                    A4 Sticker Sheet
                                </button>
                            </div>

                            <!-- A4 Specific Grid & Skip Offset -->
                            <div v-if="paperMode === 'a4_sheet'" class="grid grid-cols-1 sm:grid-cols-3 gap-3">
                                <div class="sm:col-span-2">
                                    <label class="block font-semibold text-slate-700 mb-1">A4 Grid Layout</label>
                                    <select
                                        v-model="a4PresetId"
                                        class="w-full px-2.5 py-2 bg-white border border-slate-200 rounded-lg text-xs font-medium text-slate-800 focus:border-indigo-500 focus:outline-none"
                                    >
                                        <option v-for="preset in A4_PRESETS" :key="preset.id" :value="preset.id">
                                            {{ preset.label }}
                                        </option>
                                    </select>
                                </div>
                                <div>
                                    <label class="block font-semibold text-slate-700 mb-1">Skip First Labels</label>
                                    <input
                                        v-model.number="skipLabels"
                                        type="number"
                                        min="0"
                                        :max="activeA4Preset.cols * activeA4Preset.rows - 1"
                                        class="w-full px-2.5 py-2 bg-white border border-slate-200 rounded-lg text-xs font-mono tabular-nums font-semibold text-slate-800 focus:border-indigo-500 focus:outline-none"
                                    />
                                </div>
                            </div>

                            <!-- Price Source & Barcode Height -->
                            <div class="grid grid-cols-2 gap-3">
                                <div>
                                    <label class="block font-semibold text-slate-700 mb-1">Price on Sticker</label>
                                    <select
                                        v-model="priceSource"
                                        class="w-full px-2.5 py-2 bg-white border border-slate-200 rounded-lg text-xs font-medium text-slate-800 focus:border-indigo-500 focus:outline-none"
                                    >
                                        <option value="retail">Retail Price ({{ currencySymbol }})</option>
                                        <option value="mrp">MRP ({{ currencySymbol }})</option>
                                    </select>
                                </div>
                                <div>
                                    <label class="block font-semibold text-slate-700 mb-1">Barcode Height</label>
                                    <select
                                        v-model="barcodeDensity"
                                        class="w-full px-2.5 py-2 bg-white border border-slate-200 rounded-lg text-xs font-medium text-slate-800 focus:border-indigo-500 focus:outline-none"
                                    >
                                        <option value="compact">Compact</option>
                                        <option value="standard">Standard (Recommended)</option>
                                        <option value="tall">Tall Bars</option>
                                    </select>
                                </div>
                            </div>

                            <!-- Content Checkboxes -->
                            <div class="grid grid-cols-2 sm:grid-cols-3 gap-x-3 gap-y-2 pt-1">
                                <label class="inline-flex items-center gap-2 text-slate-700 cursor-pointer">
                                    <input v-model="showShopName" type="checkbox" class="rounded border-slate-300 text-indigo-600 focus:ring-indigo-500" />
                                    <span>Shop Name</span>
                                </label>
                                <label class="inline-flex items-center gap-2 text-slate-700 cursor-pointer">
                                    <input v-model="showProductName" type="checkbox" class="rounded border-slate-300 text-indigo-600 focus:ring-indigo-500" />
                                    <span>Item Name</span>
                                </label>
                                <label class="inline-flex items-center gap-2 text-slate-700 cursor-pointer">
                                    <input v-model="showSizeStyle" type="checkbox" class="rounded border-slate-300 text-indigo-600 focus:ring-indigo-500" />
                                    <span>Size / Style</span>
                                </label>
                                <label class="inline-flex items-center gap-2 text-slate-700 cursor-pointer">
                                    <input v-model="showPrice" type="checkbox" class="rounded border-slate-300 text-indigo-600 focus:ring-indigo-500" />
                                    <span>Price</span>
                                </label>
                                <label class="inline-flex items-center gap-2 text-slate-700 cursor-pointer">
                                    <input v-model="showVatTag" type="checkbox" class="rounded border-slate-300 text-indigo-600 focus:ring-indigo-500" />
                                    <span>+VAT</span>
                                </label>
                                <label class="inline-flex items-center gap-2 text-slate-700 cursor-pointer">
                                    <input v-model="showInclVat" type="checkbox" class="rounded border-slate-300 text-indigo-600 focus:ring-indigo-500" />
                                    <span>Incl. VAT</span>
                                </label>
                                <label class="inline-flex items-center gap-2 text-slate-700 cursor-pointer">
                                    <input v-model="showSku" type="checkbox" class="rounded border-slate-300 text-indigo-600 focus:ring-indigo-500" />
                                    <span>SKU Code</span>
                                </label>
                                <label v-if="paperMode === 'a4_sheet'" class="inline-flex items-center gap-2 text-slate-700 cursor-pointer sm:col-span-2">
                                    <input v-model="showCutGuides" type="checkbox" class="rounded border-slate-300 text-indigo-600 focus:ring-indigo-500" />
                                    <span>Show Cut Guides on A4</span>
                                </label>
                            </div>
                        </div>
                    </section>

                    <!-- 2. Load from Purchase Entry / Add Products -->
                    <section class="bg-white rounded-xl border border-slate-200 divide-y divide-slate-100">
                        <div class="px-5 py-3.5 bg-slate-50/70 flex items-center justify-between gap-2">
                            <h2 class="text-xs font-bold text-slate-900">2. Sticker Print Queue</h2>
                            <button
                                type="button"
                                @click="addAllInStockProducts"
                                class="text-xs font-semibold text-indigo-600 hover:text-indigo-800 cursor-pointer"
                            >
                                Load All In-Stock
                            </button>
                        </div>

                        <div class="p-5 space-y-4 text-xs">
                            <!-- Import from Purchase Entry (PV Only + Direct PV No. Paste & Enter) -->
                            <div class="space-y-2.5">
                                <label class="block font-semibold text-slate-700">
                                    Import from Purchase Entry
                                </label>

                                <!-- Direct PV No. Paste + Enter -->
                                <div class="flex items-center gap-2">
                                    <input
                                        v-model="pvSearchInput"
                                        type="text"
                                        placeholder="Paste PV No. (e.g. PV-2026-0001) & press Enter..."
                                        @keydown.enter.prevent="loadFromPvInput"
                                        class="flex-1 min-w-0 px-3 py-2 bg-white border border-slate-200 rounded-lg text-xs font-mono text-slate-800 placeholder-slate-400 focus:border-indigo-500 focus:ring-2 focus:ring-indigo-500/20 focus:outline-none"
                                    />
                                    <button
                                        type="button"
                                        @click="loadFromPvInput"
                                        class="px-3 py-2 text-xs font-semibold text-white bg-slate-900 hover:bg-slate-800 rounded-lg transition-colors cursor-pointer shrink-0"
                                    >
                                        Load PV
                                    </button>
                                </div>

                                <!-- Purchase Entry List Dropdown -->
                                <select
                                    v-model="selectedPurchaseId"
                                    @change="selectedPurchaseId && loadFromPurchase(selectedPurchaseId)"
                                    class="w-full px-2.5 py-2 bg-white border border-slate-200 rounded-lg text-xs text-slate-800 font-medium focus:border-indigo-500 focus:outline-none"
                                >
                                    <option value="">Or select Purchase Entry from list...</option>
                                    <option v-for="pv in purchaseEntriesOnly" :key="pv.id" :value="String(pv.id)">
                                        {{ pv.voucher_no || pv.order_number }} · {{ pv.supplier?.name || 'Supplier' }} ({{ (pv.items || []).length }} items · {{ pv.order_date }})
                                    </option>
                                </select>

                                <!-- Loaded PV Information Card -->
                                <div
                                    v-if="loadedPurchaseInfo"
                                    class="p-3 rounded-lg bg-indigo-50/60 border border-indigo-200/80 space-y-1.5 text-xs"
                                >
                                    <div class="flex items-center justify-between gap-2">
                                        <span class="font-mono font-bold text-indigo-900">
                                            {{ loadedPurchaseInfo.pv_no }}
                                        </span>
                                        <span
                                            class="px-1.5 py-0.5 rounded text-[10px] font-bold uppercase tracking-wide"
                                            :class="
                                                loadedPurchaseInfo.status === 'POSTED'
                                                    ? 'bg-emerald-100 text-emerald-800'
                                                    : 'bg-amber-100 text-amber-800'
                                            "
                                        >
                                            {{ loadedPurchaseInfo.status }}
                                        </span>
                                    </div>
                                    <div class="grid grid-cols-2 gap-x-3 gap-y-1 text-[11px] text-slate-700">
                                        <div class="truncate">
                                            <span class="text-slate-500">Supplier:</span>
                                            <strong class="font-semibold text-slate-900 ml-1">{{ loadedPurchaseInfo.supplier_name }}</strong>
                                        </div>
                                        <div class="truncate">
                                            <span class="text-slate-500">Challan:</span>
                                            <span class="font-mono text-slate-800 ml-1">{{ loadedPurchaseInfo.challan_no }}</span>
                                        </div>
                                        <div class="truncate">
                                            <span class="text-slate-500">Date:</span>
                                            <span class="font-mono text-slate-800 ml-1">{{ loadedPurchaseInfo.date }}</span>
                                        </div>
                                        <div class="truncate">
                                            <span class="text-slate-500">Warehouse:</span>
                                            <span class="text-slate-800 ml-1">{{ loadedPurchaseInfo.warehouse_name }}</span>
                                        </div>
                                        <div class="truncate">
                                            <span class="text-slate-500">Items:</span>
                                            <strong class="font-mono text-slate-900 ml-1">{{ loadedPurchaseInfo.item_count }} ({{ loadedPurchaseInfo.total_qty }} pcs)</strong>
                                        </div>
                                        <div class="truncate">
                                            <span class="text-slate-500">Total:</span>
                                            <strong class="font-mono text-slate-900 ml-1">{{ currencySymbol }}{{ formatMoney(loadedPurchaseInfo.total_amount) }}</strong>
                                        </div>
                                    </div>
                                </div>
                                <p v-else-if="importedSourceLabel" class="text-[11px] text-emerald-700 font-medium">
                                    Loaded from: {{ importedSourceLabel }}
                                </p>
                            </div>

                            <!-- Quick Search & Add Product -->
                            <div class="relative">
                                <label class="block font-semibold text-slate-700 mb-1">Add Item by Name, Size SL / Style, Barcode or SKU</label>
                                <input
                                    v-model="productSearch"
                                    type="text"
                                    placeholder="Type item name, Size SL / Style, barcode, or SKU..."
                                    @focus="showSearchDropdown = true"
                                    @blur="handleSearchBlur"
                                    @keydown.enter.prevent="filteredCatalogProducts[0] && addProductToQueue(filteredCatalogProducts[0], 1)"
                                    class="w-full px-3 py-2 bg-white border border-slate-200 rounded-lg text-xs text-slate-800 placeholder-slate-400 focus:border-indigo-500 focus:ring-2 focus:ring-indigo-500/20 focus:outline-none"
                                />
                                <div
                                    v-if="showSearchDropdown && filteredCatalogProducts.length > 0"
                                    class="absolute left-0 right-0 mt-1 max-h-56 overflow-y-auto bg-white border border-slate-200 rounded-lg shadow-lg z-30 py-1 divide-y divide-slate-100"
                                >
                                    <button
                                        v-for="prod in filteredCatalogProducts"
                                        :key="prod.id"
                                        type="button"
                                        @mousedown.prevent="addProductToQueue(prod, 1)"
                                        class="w-full px-3 py-2 text-left hover:bg-indigo-50/70 flex items-center justify-between gap-2 cursor-pointer"
                                    >
                                        <div class="min-w-0">
                                            <div class="font-semibold text-slate-900 truncate">
                                                {{ prod.name }}<span v-if="prod.size_style" class="text-slate-500 font-normal"> / {{ prod.size_style }}</span>
                                            </div>
                                            <div class="text-[10px] font-mono text-slate-400 truncate">
                                                {{ resolveBarcodeValue(prod) }} · Stock {{ Number(prod.total_stock || 0) }}
                                            </div>
                                        </div>
                                        <div class="font-mono tabular-nums font-semibold text-slate-800 shrink-0">
                                            {{ currencySymbol }}{{ formatMoney(getDisplayPrice(prod)) }}
                                        </div>
                                    </button>
                                </div>
                            </div>

                            <!-- Active Print Queue Rows -->
                            <div v-if="queue.length === 0" class="py-8 text-center border border-dashed border-slate-200 rounded-lg bg-slate-50/50">
                                <p class="font-semibold text-slate-700">Sticker queue is empty</p>
                                <p class="text-[11px] text-slate-500 mt-1">
                                    Select a Purchase Entry above or search products to add stickers.
                                </p>
                            </div>

                            <div v-else class="border border-slate-200 rounded-lg overflow-hidden divide-y divide-slate-100 max-h-[380px] overflow-y-auto">
                                <div
                                    v-for="row in queue"
                                    :key="row.product_id"
                                    class="px-3 py-2.5 flex items-center justify-between gap-3 bg-white hover:bg-slate-50/70"
                                >
                                    <div class="min-w-0 flex-1">
                                        <div class="font-semibold text-slate-900 truncate">
                                            {{ row.name }}<span v-if="row.size_style" class="text-slate-500 font-normal"> / {{ row.size_style }}</span>
                                        </div>
                                        <div class="text-[10px] font-mono text-slate-400 truncate mt-0.5">
                                            {{ row.barcode }} · {{ currencySymbol }}{{ formatMoney(getDisplayPrice(row)) }}
                                        </div>
                                    </div>

                                    <div class="flex items-center gap-1.5 shrink-0">
                                        <button
                                            type="button"
                                            @click="adjustRowQty(row, -1)"
                                            class="w-7 h-7 rounded border border-slate-200 bg-white hover:bg-slate-100 text-slate-700 font-bold cursor-pointer"
                                            aria-label="Decrease quantity"
                                        >
                                            -
                                        </button>
                                        <input
                                            v-model.number="row.qty"
                                            type="number"
                                            min="1"
                                            max="5000"
                                            class="w-14 px-1.5 py-1 text-center border border-slate-200 rounded text-xs font-mono tabular-nums font-bold text-slate-900 focus:border-indigo-500 focus:outline-none"
                                        />
                                        <button
                                            type="button"
                                            @click="adjustRowQty(row, 1)"
                                            class="w-7 h-7 rounded border border-slate-200 bg-white hover:bg-slate-100 text-slate-700 font-bold cursor-pointer"
                                            aria-label="Increase quantity"
                                        >
                                            +
                                        </button>
                                        <button
                                            type="button"
                                            @click="removeQueueRow(row.product_id)"
                                            class="p-1.5 rounded text-slate-400 hover:text-rose-600 hover:bg-rose-50 cursor-pointer"
                                            title="Remove from queue"
                                        >
                                            <svg class="w-3.5 h-3.5" fill="none" viewBox="0 0 24 24" stroke="currentColor" stroke-width="2">
                                                <path stroke-linecap="round" stroke-linejoin="round" d="M6 18L18 6M6 6l12 12" />
                                            </svg>
                                        </button>
                                    </div>
                                </div>
                            </div>
                        </div>
                    </section>
                </div>

                <!-- RIGHT COLUMN (7 cols): Live Print Preview Surface -->
                <section class="xl:col-span-7 bg-white rounded-xl border border-slate-200 overflow-hidden">
                    <div class="px-5 py-3.5 border-b border-slate-200 bg-slate-50/70 flex flex-wrap items-center justify-between gap-2">
                        <div>
                            <h2 class="text-xs font-bold text-slate-900">
                                Live Print Preview · {{ paperMode === 'thermal_38x25' ? '38×25mm Thermal Roll' : `A4 Sheet (${activeA4Preset.label})` }}
                            </h2>
                            <p class="text-[11px] text-slate-500 mt-0.5">
                                {{
                                    paperMode === 'thermal_38x25'
                                        ? 'Set printer paper size to 38×25mm and Margins to None for edge-to-edge thermal labels.'
                                        : 'Set printer paper size to A4 Portrait, Scale 100%, Margins Default/Minimum.'
                                }}
                            </p>
                        </div>

                        <div v-if="paperMode === 'thermal_38x25'" class="flex items-center gap-1 text-xs">
                            <button
                                v-for="z in [1.2, 1.6, 2]"
                                :key="z"
                                type="button"
                                @click="previewZoom = z"
                                class="px-2 py-1 rounded border font-mono text-[11px] font-semibold cursor-pointer"
                                :class="
                                    previewZoom === z
                                        ? 'bg-slate-900 text-white border-slate-900'
                                        : 'bg-white text-slate-600 border-slate-200 hover:bg-slate-50'
                                "
                            >
                                {{ z }}x
                            </button>
                        </div>
                    </div>

                    <div class="p-6 bg-slate-100/70 min-h-[520px] flex flex-col items-center justify-start overflow-x-auto">
                        <!-- Empty Preview State -->
                        <div v-if="queue.length === 0" class="my-auto text-center max-w-sm py-12">
                            <div class="w-12 h-12 mx-auto rounded-xl bg-white border border-slate-200 flex items-center justify-center text-slate-400 mb-3">
                                <svg class="w-6 h-6" fill="none" viewBox="0 0 24 24" stroke="currentColor" stroke-width="1.75">
                                    <path stroke-linecap="round" stroke-linejoin="round" d="M4 7v10M8 7v10M12 7v10M16 7v10M20 7v10" />
                                </svg>
                            </div>
                            <h3 class="text-sm font-bold text-slate-800">Ready to Generate Store Stickers</h3>
                            <p class="text-xs text-slate-500 mt-1 leading-relaxed">
                                Import any Purchase Entry to auto-fill received quantities, or search products on the left to preview your 38×25mm thermal or A4 labels.
                            </p>
                        </div>

                        <!-- 38x25mm Thermal Roll Preview -->
                        <div v-else-if="paperMode === 'thermal_38x25'" class="w-full space-y-5">
                            <div class="flex flex-wrap justify-center gap-4">
                                <div
                                    v-for="row in queue"
                                    :key="row.product_id"
                                    class="flex flex-col items-center gap-1.5"
                                >
                                    <div
                                        class="bg-white border border-slate-300 shadow-xs rounded-sm overflow-hidden flex flex-col justify-between items-center text-center text-black"
                                        :style="{
                                            width: `${38 * 3.78 * previewZoom}px`,
                                            height: `${25 * 3.78 * previewZoom}px`,
                                            padding: `${4 * previewZoom}px ${6 * previewZoom}px`,
                                        }"
                                    >
                                        <div
                                            v-if="showShopName"
                                            class="font-extrabold uppercase tracking-wide leading-none w-full truncate"
                                            :style="{ fontSize: `${6.5 * previewZoom}px` }"
                                        >
                                            {{ shopName }}
                                        </div>
                                        <div
                                            v-if="showProductName"
                                            class="font-bold leading-tight w-full truncate"
                                            :style="{ fontSize: `${7 * previewZoom}px` }"
                                        >
                                            {{ showSizeStyle && row.size_style ? `${row.name} (${row.size_style})` : row.name }}
                                        </div>
                                        <div
                                            class="w-full flex-1 flex items-center justify-center overflow-hidden my-0.5"
                                            v-html="generateBarcodeSvg(row.barcode, { height: Math.round((barcodeDensity === 'compact' ? 22 : barcodeDensity === 'tall' ? 32 : 27) * previewZoom), fontSize: Math.round(8.5 * previewZoom), barWidth: 1.25 * previewZoom })"
                                        ></div>
                                        <div
                                            v-if="showPrice || (showSku && row.sku)"
                                            class="w-full flex items-baseline justify-center gap-1.5 leading-none"
                                        >
                                            <span
                                                v-if="showSku && row.sku"
                                                class="font-mono font-semibold text-slate-700"
                                                :style="{ fontSize: `${5.5 * previewZoom}px` }"
                                            >
                                                {{ row.sku }}
                                            </span>
                                            <span
                                                v-if="showPrice"
                                                class="font-extrabold font-mono tabular-nums"
                                                :style="{ fontSize: `${8 * previewZoom}px` }"
                                            >
                                                Price: {{ formatMoney(getDisplayPrice(row)) }}
                                                <span
                                                    v-if="activeVatSuffix"
                                                    class="font-sans font-bold"
                                                    :style="{ fontSize: `${6 * previewZoom}px` }"
                                                >
                                                    {{ activeVatSuffix }}
                                                </span>
                                            </span>
                                        </div>
                                    </div>
                                    <span class="text-[11px] font-mono tabular-nums text-slate-600">
                                        × {{ row.qty }} {{ row.qty === 1 ? 'copy' : 'copies' }}
                                    </span>
                                </div>
                            </div>
                        </div>

                        <!-- A4 Sticker Sheet Preview (Page 1) -->
                        <div v-else class="w-full flex flex-col items-center space-y-2.5">
                            <div class="text-[11px] font-medium text-slate-600">
                                Showing Page 1 of {{ totalA4Pages }} ({{ activeA4Preset.cols }} columns × {{ activeA4Preset.rows }} rows · {{ activeA4Preset.cols * activeA4Preset.rows }} labels/page)
                            </div>
                            <div
                                class="bg-white border border-slate-300 shadow-sm p-3 w-full max-w-[680px]"
                                style="aspect-ratio: 210 / 297;"
                            >
                                <div
                                    class="grid w-full h-full gap-1"
                                    :style="{
                                        gridTemplateColumns: `repeat(${activeA4Preset.cols}, minmax(0, 1fr))`,
                                        gridTemplateRows: `repeat(${activeA4Preset.rows}, minmax(0, 1fr))`,
                                    }"
                                >
                                    <div
                                        v-for="(cell, idx) in a4PreviewPage1Cells"
                                        :key="idx"
                                        class="rounded-[2px] p-1 flex flex-col justify-between items-center text-center overflow-hidden"
                                        :class="
                                            cell.skipped
                                                ? 'bg-slate-100 border border-dashed border-slate-300 text-slate-400 justify-center'
                                                : cell.item
                                                  ? showCutGuides
                                                      ? 'bg-white border border-dashed border-slate-300 text-black'
                                                      : 'bg-white border border-slate-100 text-black'
                                                  : 'bg-slate-50/40 border border-slate-100'
                                        "
                                    >
                                        <span v-if="cell.skipped" class="text-[8px] font-mono">SKIP</span>
                                        <template v-else-if="cell.item">
                                            <div v-if="showShopName" class="text-[6px] font-extrabold uppercase tracking-tight w-full truncate leading-none">
                                                {{ shopName }}
                                            </div>
                                            <div v-if="showProductName" class="text-[6.5px] font-bold w-full truncate leading-tight">
                                                {{ showSizeStyle && cell.item.size_style ? `${cell.item.name} (${cell.item.size_style})` : cell.item.name }}
                                            </div>
                                            <div
                                                class="w-full flex-1 flex items-center justify-center overflow-hidden"
                                                v-html="generateBarcodeSvg(cell.item.barcode, { height: 22, fontSize: 8, barWidth: 1.1 })"
                                            ></div>
                                            <div v-if="showPrice" class="text-[6.5px] font-extrabold font-mono tabular-nums leading-none truncate w-full">
                                                Price: {{ formatMoney(getDisplayPrice(cell.item)) }}<span v-if="activeVatSuffix" class="font-sans font-bold text-[5.5px]"> {{ activeVatSuffix }}</span>
                                            </div>
                                        </template>
                                    </div>
                                </div>
                            </div>
                        </div>
                    </div>
                </section>
            </div>

            <!-- Native New-Tab Print Form (bypasses iframe sandbox print restrictions) -->
            <form ref="printFormRef" method="POST" action="/barcodes/print" target="_blank" class="hidden">
                <input ref="printPayloadInputRef" type="hidden" name="payload" value="" />
                <input type="hidden" name="pt" :value="printToken" />
            </form>
        </div>
    </AppLayout>
</template>
