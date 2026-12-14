/**
 * Unified Modern Invoice Voucher Renderer
 * Renders A4 print-ready executive vouchers & invoices across the entire RetailCore ERP.
 */

export function escapeHtml(value) {
    return String(value ?? '')
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;')
        .replace(/'/g, '&#39;');
}

export function fmtMoney(amount, symbol = '৳') {
    const num = Number(amount || 0);
    const formatted = Math.abs(num).toLocaleString('en-US', {
        minimumFractionDigits: 2,
        maximumFractionDigits: 2,
    });
    return num < 0 ? `-${symbol}${formatted}` : `${symbol}${formatted}`;
}

export function fmtNum(amount) {
    return Number(amount || 0).toLocaleString('en-US', {
        minimumFractionDigits: 2,
        maximumFractionDigits: 2,
    });
}

function intToWords(n) {
    const ones = [
        '', 'One', 'Two', 'Three', 'Four', 'Five', 'Six', 'Seven', 'Eight', 'Nine',
        'Ten', 'Eleven', 'Twelve', 'Thirteen', 'Fourteen', 'Fifteen', 'Sixteen',
        'Seventeen', 'Eighteen', 'Nineteen',
    ];
    const tens = ['', '', 'Twenty', 'Thirty', 'Forty', 'Fifty', 'Sixty', 'Seventy', 'Eighty', 'Ninety'];

    if (n === 0) return 'Zero';
    if (n < 20) return ones[n];
    if (n < 100) return `${tens[Math.floor(n / 10)]}${n % 10 ? ` ${ones[n % 10]}` : ''}`;
    if (n < 1000) return `${ones[Math.floor(n / 100)]} Hundred${n % 100 ? ` ${intToWords(n % 100)}` : ''}`;
    if (n < 100000) {
        return `${intToWords(Math.floor(n / 1000))} Thousand${n % 1000 ? ` ${intToWords(n % 1000)}` : ''}`;
    }
    if (n < 10000000) {
        return `${intToWords(Math.floor(n / 100000))} Lac${n % 100000 ? ` ${intToWords(n % 100000)}` : ''}`;
    }
    return `${intToWords(Math.floor(n / 10000000))} Crore${n % 10000000 ? ` ${intToWords(n % 10000000)}` : ''}`;
}

export function amountToWords(amount, currencyName = 'Taka', subUnit = 'Paisa') {
    const totalSubUnits = Math.round(Math.abs(Number(amount || 0)) * 100);
    const whole = Math.floor(totalSubUnits / 100);
    const frac = totalSubUnits % 100;
    const wholeWords = intToWords(whole);
    if (frac > 0) {
        return `${currencyName} ${wholeWords} & ${intToWords(frac)} ${subUnit} Only`;
    }
    return `${currencyName} ${wholeWords} Only`;
}

/**
 * Returns true if a purchase order / purchase entry voucher is financially & stock-committed.
 * Purchase Entry Vouchers (PV-...) awaiting approval, saved as draft, or rejected are excluded.
 */
export function isPurchaseCommitted(po) {
    if (!po) return false;
    const status = String(po.status || '').toLowerCase();
    if (status === 'cancelled' || status === 'rejected') return false;
    const isPurchaseVoucher =
        po.document_type === 'purchase_invoice' ||
        String(po.voucher_no || po.order_number || '').toUpperCase().startsWith('PV-');
    if (isPurchaseVoucher && (status === 'pending_approval' || status === 'draft')) {
        return false;
    }
    return true;
}

/**
 * Computes Supplier Previous Due (prior to a given purchase order/voucher).
 */
export function computeSupplierPreviousDue(store, teamId, supplierId, currentOrder = null) {
    if (!supplierId) return 0;
    const supplier = store.getSupplier(supplierId, teamId);
    const opening = Number(supplier?.opening_balance || 0);
    const teamPOs = store.forTeam(store.purchaseOrders, teamId);

    const priorOrders = teamPOs.filter((po) => {
        if (Number(po.supplier_id) !== Number(supplierId)) return false;
        if (!isPurchaseCommitted(po)) return false;
        if (currentOrder) {
            if (Number(po.id) === Number(currentOrder.id)) return false;
            const curTs = String(currentOrder.created_at || currentOrder.ordered_at || '');
            const poTs = String(po.created_at || po.ordered_at || '');
            if (curTs && poTs && poTs !== curTs) {
                return poTs < curTs;
            }
            return Number(po.id) < Number(currentOrder.id);
        }
        return true;
    });

    const priorDueSum = priorOrders.reduce((sum, po) => sum + Number(po.due_amount || 0), 0);
    return Number((opening + priorDueSum).toFixed(2));
}

/**
 * Computes Customer Previous Due (prior to a given sales order/invoice).
 */
export function computeCustomerPreviousDue(store, teamId, customerId, currentOrder = null) {
    if (!customerId) return 0;
    const customer = store.getCustomer(customerId, teamId);
    const opening = Number(customer?.opening_balance || 0);
    const teamSOs = store.forTeam(store.salesOrders, teamId);

    const priorOrders = teamSOs.filter((so) => {
        if (Number(so.customer_id) !== Number(customerId)) return false;
        if (String(so.status || '').toLowerCase() === 'cancelled') return false;
        if (currentOrder) {
            if (Number(so.id) === Number(currentOrder.id)) return false;
            const curTs = String(currentOrder.created_at || '');
            const soTs = String(so.created_at || '');
            if (curTs && soTs && soTs !== curTs) {
                return soTs < curTs;
            }
            return Number(so.id) < Number(currentOrder.id);
        }
        return true;
    });

    const priorDueSum = priorOrders.reduce((sum, so) => sum + Number(so.due_amount || 0), 0);
    return Number((opening + priorDueSum).toFixed(2));
}

function getStatusAccent(status = '') {
    const s = String(status).toLowerCase().replace(/\s+/g, '_');
    if (['paid', 'completed', 'delivered', 'received', 'posted', 'approved'].includes(s)) {
        return { color: '#047857', label: String(status).replace(/_/g, ' ').toUpperCase() };
    }
    if (['partial', 'pending', 'pending_approval', 'in_transit', 'processing', 'draft'].includes(s)) {
        return { color: '#b45309', label: String(status).replace(/_/g, ' ').toUpperCase() };
    }
    if (['unpaid', 'overdue', 'cancelled', 'rejected'].includes(s)) {
        return { color: '#be123c', label: String(status).replace(/_/g, ' ').toUpperCase() };
    }
    return { color: '#334155', label: String(status || 'ISSUED').replace(/_/g, ' ').toUpperCase() };
}

/**
 * Renders a Modern Executive A4 Invoice Voucher HTML document.
 */
export function renderModernVoucherHtml(config) {
    const {
        documentType = 'Invoice Voucher',
        documentNo = '',
        status = '',
        issueDate = '',
        dueDate = '',
        company = {},
        partyTitle = 'Party Details',
        party = {},
        metaTitle = 'Reference Details',
        metaRows = [],
        paymentTitle = 'Dates & Settlement',
        paymentRows = [],
        priceColumnLabel = 'Unit Price',
        showSkuColumn = false,
        showDiscountColumn = false,
        hidePrices = false,
        rows = [],
        summaryLines = [],
        wordsAmount = null,
        wordsLabel = 'Amount in Words',
        notes = '',
        paymentRef = '',
        signatures = ['Prepared By', 'Verified By (Accounts)', 'Authorized Signature'],
        autoPrint = false,
    } = config || {};

    const currencySymbol = company.currency_symbol || '৳';
    const companyName = company.legal_name || company.name || 'RetailCore';
    const monogram = companyName
        .split(/\s+/)
        .filter(Boolean)
        .slice(0, 2)
        .map((w) => w[0])
        .join('')
        .toUpperCase() || 'RC';

    const statusInfo = getStatusAccent(status);
    const hasRows = Array.isArray(rows) && rows.length > 0;
    const totalQty = hasRows ? rows.reduce((sum, r) => sum + Number(r.qty || 0), 0) : 0;

    const companyContactParts = [
        company.phone ? `Tel: ${escapeHtml(company.phone)}` : '',
        company.email ? escapeHtml(company.email) : '',
        company.bin_number ? `BIN / VAT: ${escapeHtml(company.bin_number)}` : '',
    ].filter(Boolean);

    const partyDetailsHtml = [
        party.code ? `<div class="meta-line"><span class="meta-k">Code</span><span class="meta-v mono">${escapeHtml(party.code)}</span></div>` : '',
        party.contact ? `<div class="meta-line"><span class="meta-k">Attn</span><span class="meta-v">${escapeHtml(party.contact)}</span></div>` : '',
        party.phone ? `<div class="meta-line"><span class="meta-k">Phone</span><span class="meta-v mono">${escapeHtml(party.phone)}</span></div>` : '',
        party.email ? `<div class="meta-line"><span class="meta-k">Email</span><span class="meta-v">${escapeHtml(party.email)}</span></div>` : '',
        party.bin ? `<div class="meta-line"><span class="meta-k">BIN / TIN</span><span class="meta-v mono">${escapeHtml(party.bin)}</span></div>` : '',
        party.address ? `<div class="party-addr">${escapeHtml(party.address)}</div>` : '',
    ]
        .filter(Boolean)
        .join('');

    const renderKeyValues = (list) =>
        (list || [])
            .filter((item) => item && item.value !== undefined && item.value !== null && String(item.value).trim() !== '')
            .map(
                (item) => `
                <div class="meta-line">
                    <span class="meta-k">${escapeHtml(item.label)}</span>
                    <span class="meta-v ${item.mono ? 'mono' : ''}">${escapeHtml(item.value)}</span>
                </div>`
            )
            .join('');

    const effectivePaymentRows =
        paymentRows.length > 0
            ? paymentRows
            : [
                  issueDate ? { label: 'Issue Date', value: issueDate, mono: true } : null,
                  dueDate ? { label: 'Due Date', value: dueDate, mono: true } : null,
              ].filter(Boolean);

    const colSpanCount =
        2 + // # + Item
        (showSkuColumn ? 1 : 0) +
        1 + // Qty
        (hidePrices ? 0 : 2 + (showDiscountColumn ? 1 : 0)); // Price + Total (+ Disc)

    const itemsTableHtml = hasRows
        ? `
        <table class="voucher-table">
            <thead>
                <tr>
                    <th style="width: 36px; text-align: left;">#</th>
                    <th style="text-align: left;">Item / Size SL / Style</th>
                    ${showSkuColumn ? '<th style="text-align: left; width: 120px;">Barcode / SKU</th>' : ''}
                    <th style="text-align: right; width: 84px;">Qty</th>
                    ${hidePrices ? '' : `<th style="text-align: right; width: 108px;">${escapeHtml(priceColumnLabel)}</th>`}
                    ${!hidePrices && showDiscountColumn ? '<th style="text-align: right; width: 92px;">Discount</th>' : ''}
                    ${hidePrices ? '' : '<th style="text-align: right; width: 120px;">Line Total</th>'}
                </tr>
            </thead>
            <tbody>
                ${rows
                    .map((r, idx) => {
                        const itemTitle = `<strong>${escapeHtml(r.name || 'Item')}</strong>${
                            r.size_style
                                ? `<span class="size-style"> / ${escapeHtml(r.size_style)}</span>`
                                : ''
                        }`;
                        const noteHtml = r.note ? `<div class="item-note">${escapeHtml(r.note)}</div>` : '';
                        const qtyStr = `${Number(r.qty || 0).toLocaleString('en-US', { maximumFractionDigits: 3 })}${
                            r.unit ? ` <span class="unit-tag">${escapeHtml(r.unit)}</span>` : ''
                        }`;
                        return `
                    <tr>
                        <td class="mono muted">${idx + 1}</td>
                        <td>
                            <div class="item-title">${itemTitle}</div>
                            ${noteHtml}
                        </td>
                        ${
                            showSkuColumn
                                ? `<td class="mono muted" style="font-size:11px;">${escapeHtml(r.barcode || r.sku || '—')}</td>`
                                : ''
                        }
                        <td class="mono num">${qtyStr}</td>
                        ${hidePrices ? '' : `<td class="mono num">${fmtMoney(r.price, currencySymbol)}</td>`}
                        ${
                            !hidePrices && showDiscountColumn
                                ? `<td class="mono num muted">${Number(r.discount || 0) > 0 ? `-${fmtMoney(r.discount, currencySymbol)}` : '—'}</td>`
                                : ''
                        }
                        ${hidePrices ? '' : `<td class="mono num strong">${fmtMoney(r.total, currencySymbol)}</td>`}
                    </tr>`;
                    })
                    .join('')}
            </tbody>
            <tfoot>
                <tr>
                    <td colspan="${showSkuColumn ? 3 : 2}" class="foot-label">
                        Total Items: <strong>${rows.length}</strong>
                    </td>
                    <td class="mono num strong">${totalQty.toLocaleString('en-US', { maximumFractionDigits: 3 })}</td>
                    ${hidePrices ? '' : `<td colspan="${showDiscountColumn ? 3 : 2}"></td>`}
                </tr>
            </tfoot>
        </table>`
        : '';

    const summaryHtml = (summaryLines || [])
        .map((line) => {
            const valDisplay =
                line.value !== undefined && line.value !== null
                    ? escapeHtml(line.value)
                    : fmtMoney(line.amount, currencySymbol);

            if (line.type === 'subtotal') {
                return `
                <div class="sum-row sum-subtotal">
                    <span>${escapeHtml(line.label)}</span>
                    <span class="mono num">${valDisplay}</span>
                </div>`;
            }
            if (line.type === 'previous_due') {
                return `
                <div class="sum-row sum-prev-due">
                    <span>${escapeHtml(line.label)}</span>
                    <span class="mono num">${valDisplay}</span>
                </div>`;
            }
            if (line.type === 'total_payable') {
                return `
                <div class="sum-row sum-total-payable">
                    <span>${escapeHtml(line.label)}</span>
                    <span class="mono num">${valDisplay}</span>
                </div>`;
            }
            if (line.type === 'paid') {
                return `
                <div class="sum-row sum-paid">
                    <span>${escapeHtml(line.label)}</span>
                    <span class="mono num">${valDisplay}</span>
                </div>`;
            }
            if (line.type === 'due_highlight') {
                const isSettled = Number(line.amount ?? 0) <= 0.004;
                return `
                <div class="sum-row ${isSettled ? 'sum-settled-box' : 'sum-due-box'}">
                    <div>
                        <div class="sum-highlight-title">${escapeHtml(line.label)}</div>
                        ${line.subtext ? `<div class="sum-highlight-sub">${escapeHtml(line.subtext)}</div>` : ''}
                    </div>
                    <span class="mono num sum-highlight-amt">${valDisplay}</span>
                </div>`;
            }
            if (line.type === 'discount') {
                return `
                <div class="sum-row">
                    <span class="muted">${escapeHtml(line.label)}</span>
                    <span class="mono num" style="color:#be123c;">${valDisplay}</span>
                </div>`;
            }
            return `
            <div class="sum-row">
                <span class="muted">${escapeHtml(line.label)}</span>
                <span class="mono num">${valDisplay}</span>
            </div>`;
        })
        .join('');

    const wordsBlockHtml =
        wordsAmount !== null && wordsAmount !== undefined && Number.isFinite(Number(wordsAmount))
            ? `
            <div class="words-block">
                <div class="block-kicker">${escapeHtml(wordsLabel)}</div>
                <div class="words-text">${escapeHtml(amountToWords(wordsAmount))}</div>
            </div>`
            : '';

    const remarksBlockHtml = `
        <div class="remarks-block">
            <div class="block-kicker">Remarks & Settlement Notes</div>
            <div class="remarks-text">${escapeHtml(notes || 'All goods received and verified in good condition.')}</div>
            ${paymentRef ? `<div class="payment-ref mono">Payment Ref: ${escapeHtml(paymentRef)}</div>` : ''}
        </div>`;

    const signaturesHtml = (signatures || [])
        .map(
            (sig) => `
            <div class="sig-slot">
                <div class="sig-line"></div>
                <div class="sig-label">${escapeHtml(sig)}</div>
            </div>`
        )
        .join('');

    const footerNote = company.invoice_footer || `Thank you for doing business with ${companyName}.`;
    const printedAt = new Date().toISOString().slice(0, 16).replace('T', ' ');

    return `<!DOCTYPE html>
<html lang="en">
<head>
    <meta charset="utf-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1" />
    <title>${escapeHtml(documentType)} ${escapeHtml(documentNo)}</title>
    <link rel="preconnect" href="https://fonts.googleapis.com" />
    <link rel="preconnect" href="https://fonts.gstatic.com" crossorigin />
    <link href="https://fonts.googleapis.com/css2?family=JetBrains+Mono:wght@400;500;600;700&family=Plus+Jakarta+Sans:wght@400;500;600;700;800&display=swap" rel="stylesheet" />
    <style>
        @page {
            size: A4 portrait;
            margin: 10mm 12mm;
        }
        * {
            box-sizing: border-box;
        }
        html, body {
            margin: 0;
            padding: 0;
            background: #f1f5f9;
            color: #0f172a;
            font-family: 'Plus Jakarta Sans', -apple-system, BlinkMacSystemFont, 'Segoe UI', sans-serif;
            -webkit-font-smoothing: antialiased;
            print-color-adjust: exact;
            -webkit-print-color-adjust: exact;
        }
        .mono {
            font-family: 'JetBrains Mono', ui-monospace, SFMono-Regular, Menlo, monospace;
            font-variant-numeric: tabular-nums;
        }
        .num {
            text-align: right;
            font-variant-numeric: tabular-nums;
            white-space: nowrap;
        }
        .strong {
            font-weight: 700;
            color: #0f172a;
        }
        .muted {
            color: #64748b;
        }
        .toolbar {
            max-width: 820px;
            margin: 18px auto 12px;
            padding: 0 4px;
            display: flex;
            align-items: center;
            justify-content: space-between;
            gap: 12px;
        }
        .toolbar-info {
            font-size: 12px;
            color: #475569;
            font-weight: 500;
        }
        .toolbar-actions {
            display: flex;
            align-items: center;
            gap: 8px;
        }
        .btn-primary {
            background: #0f172a;
            color: #ffffff;
            border: 1px solid #0f172a;
            padding: 9px 18px;
            border-radius: 8px;
            font-size: 12.5px;
            font-weight: 600;
            font-family: inherit;
            cursor: pointer;
            display: inline-flex;
            align-items: center;
            gap: 7px;
            transition: background 0.15s ease;
        }
        .btn-primary:hover {
            background: #1e293b;
        }
        .btn-secondary {
            background: #ffffff;
            color: #334155;
            border: 1px solid #cbd5e1;
            padding: 9px 14px;
            border-radius: 8px;
            font-size: 12.5px;
            font-weight: 600;
            font-family: inherit;
            cursor: pointer;
        }
        .btn-secondary:hover {
            background: #f8fafc;
        }
        .sheet {
            max-width: 820px;
            margin: 0 auto 32px;
            background: #ffffff;
            border: 1px solid #e2e8f0;
            border-top: 4px solid #0f172a;
            border-radius: 10px;
            box-shadow: 0 10px 30px rgba(15, 23, 42, 0.06);
            padding: 32px 36px 28px;
        }
        .header {
            display: flex;
            justify-content: space-between;
            align-items: flex-start;
            gap: 24px;
            padding-bottom: 20px;
            border-bottom: 1px solid #e2e8f0;
        }
        .brand-wrap {
            display: flex;
            align-items: flex-start;
            gap: 14px;
        }
        .brand-logo {
            width: 44px;
            height: 44px;
            border-radius: 8px;
            object-fit: contain;
            border: 1px solid #e2e8f0;
            background: #ffffff;
            flex-shrink: 0;
        }
        .brand-mark {
            width: 42px;
            height: 42px;
            border-radius: 8px;
            background: #0f172a;
            color: #ffffff;
            display: flex;
            align-items: center;
            justify-content: center;
            font-weight: 800;
            font-size: 15px;
            letter-spacing: -0.02em;
            flex-shrink: 0;
        }
        .company-name {
            margin: 0;
            font-size: 20px;
            font-weight: 800;
            letter-spacing: -0.025em;
            color: #0f172a;
            line-height: 1.2;
        }
        .company-address {
            margin: 4px 0 0;
            font-size: 12px;
            color: #475569;
            line-height: 1.45;
            max-width: 390px;
        }
        .company-meta {
            margin: 4px 0 0;
            font-size: 11.5px;
            color: #64748b;
            line-height: 1.45;
        }
        .doc-head {
            text-align: right;
            flex-shrink: 0;
        }
        .doc-type {
            font-size: 11px;
            font-weight: 700;
            letter-spacing: 0.1em;
            text-transform: uppercase;
            color: #64748b;
        }
        .doc-number {
            margin-top: 4px;
            font-size: 20px;
            font-weight: 700;
            color: #0f172a;
            letter-spacing: -0.02em;
        }
        .doc-status {
            margin-top: 6px;
            font-size: 11px;
            font-weight: 700;
            letter-spacing: 0.06em;
            text-transform: uppercase;
        }
        .info-grid {
            display: grid;
            grid-template-columns: 1.25fr 1fr 1fr;
            gap: 16px;
            margin-top: 20px;
            padding: 16px 18px;
            background: #f8fafc;
            border: 1px solid #e2e8f0;
            border-radius: 8px;
        }
        .info-col {
            min-width: 0;
        }
        .info-col + .info-col {
            border-left: 1px solid #e2e8f0;
            padding-left: 16px;
        }
        .info-kicker {
            font-size: 10px;
            font-weight: 700;
            letter-spacing: 0.08em;
            text-transform: uppercase;
            color: #64748b;
            margin-bottom: 6px;
        }
        .party-name {
            font-size: 13.5px;
            font-weight: 700;
            color: #0f172a;
            margin-bottom: 5px;
        }
        .party-addr {
            font-size: 11.5px;
            color: #475569;
            margin-top: 5px;
            line-height: 1.4;
        }
        .meta-line {
            display: flex;
            justify-content: space-between;
            align-items: baseline;
            gap: 10px;
            font-size: 11.5px;
            line-height: 1.55;
        }
        .meta-k {
            color: #64748b;
            flex-shrink: 0;
        }
        .meta-v {
            color: #0f172a;
            font-weight: 600;
            text-align: right;
            overflow-wrap: anywhere;
        }
        .voucher-table {
            width: 100%;
            border-collapse: collapse;
            margin-top: 22px;
            font-size: 12px;
        }
        .voucher-table thead {
            display: table-header-group;
        }
        .voucher-table thead th {
            background: #0f172a;
            color: #f8fafc;
            font-size: 10.5px;
            font-weight: 600;
            letter-spacing: 0.06em;
            text-transform: uppercase;
            padding: 10px 10px;
            border-bottom: 2px solid #0f172a;
        }
        .voucher-table thead th:first-child {
            border-top-left-radius: 6px;
        }
        .voucher-table thead th:last-child {
            border-top-right-radius: 6px;
        }
        .voucher-table tbody tr {
            break-inside: avoid;
        }
        .voucher-table tbody tr:nth-child(even) {
            background: #f8fafc;
        }
        .voucher-table tbody td {
            padding: 9px 10px;
            border-bottom: 1px solid #e2e8f0;
            vertical-align: top;
            color: #1e293b;
        }
        .item-title {
            font-size: 12px;
            line-height: 1.4;
        }
        .size-style {
            color: #64748b;
            font-weight: 400;
        }
        .item-note {
            font-size: 10.5px;
            color: #64748b;
            margin-top: 2px;
        }
        .unit-tag {
            font-size: 10px;
            color: #64748b;
        }
        .voucher-table tfoot td {
            padding: 9px 10px;
            background: #f8fafc;
            border-top: 1.5px solid #cbd5e1;
            border-bottom: 1px solid #e2e8f0;
            font-size: 11.5px;
            color: #475569;
        }
        .bottom-split {
            display: grid;
            grid-template-columns: 1fr 330px;
            gap: 24px;
            margin-top: 22px;
            align-items: start;
        }
        .left-notes {
            display: flex;
            flex-direction: column;
            gap: 14px;
        }
        .block-kicker {
            font-size: 10px;
            font-weight: 700;
            letter-spacing: 0.08em;
            text-transform: uppercase;
            color: #64748b;
            margin-bottom: 4px;
        }
        .words-block {
            padding: 12px 14px;
            background: #f8fafc;
            border: 1px solid #e2e8f0;
            border-radius: 7px;
        }
        .words-text {
            font-size: 12px;
            font-weight: 600;
            color: #0f172a;
            line-height: 1.45;
        }
        .remarks-block {
            padding: 4px 2px;
        }
        .remarks-text {
            font-size: 11.5px;
            color: #475569;
            line-height: 1.55;
            white-space: pre-line;
        }
        .payment-ref {
            margin-top: 6px;
            font-size: 11px;
            color: #334155;
            font-weight: 600;
        }
        .summary-card {
            border: 1px solid #e2e8f0;
            border-radius: 8px;
            overflow: hidden;
            background: #ffffff;
        }
        .sum-row {
            display: flex;
            justify-content: space-between;
            align-items: center;
            gap: 12px;
            padding: 8px 14px;
            font-size: 12px;
            border-bottom: 1px solid #f1f5f9;
        }
        .sum-row:last-child {
            border-bottom: none;
        }
        .sum-subtotal {
            background: #f8fafc;
            border-top: 1px solid #cbd5e1;
            border-bottom: 1px solid #e2e8f0;
            font-weight: 700;
            font-size: 12.5px;
            color: #0f172a;
            padding: 9px 14px;
        }
        .sum-prev-due {
            background: #fffbeb;
            color: #92400e;
            font-weight: 600;
        }
        .sum-total-payable {
            background: #f8fafc;
            font-weight: 700;
            color: #0f172a;
            border-top: 1px solid #e2e8f0;
        }
        .sum-paid {
            color: #047857;
            font-weight: 600;
        }
        .sum-due-box {
            background: #fff1f2;
            border-top: 1.5px solid #fecdd3;
            color: #be123c;
            padding: 11px 14px;
        }
        .sum-settled-box {
            background: #ecfdf5;
            border-top: 1.5px solid #a7f3d0;
            color: #047857;
            padding: 11px 14px;
        }
        .sum-highlight-title {
            font-size: 12px;
            font-weight: 800;
            letter-spacing: 0.01em;
        }
        .sum-highlight-sub {
            font-size: 10px;
            opacity: 0.85;
            margin-top: 1px;
        }
        .sum-highlight-amt {
            font-size: 15px;
            font-weight: 800;
        }
        .signatures {
            display: grid;
            grid-template-columns: repeat(${Math.max(1, signatures.length)}, 1fr);
            gap: 28px;
            margin-top: 54px;
            padding-top: 8px;
        }
        .sig-slot {
            text-align: center;
        }
        .sig-line {
            border-top: 1px solid #94a3b8;
            margin-bottom: 6px;
        }
        .sig-label {
            font-size: 11px;
            font-weight: 600;
            color: #475569;
        }
        .doc-footer {
            margin-top: 24px;
            padding-top: 12px;
            border-top: 1px solid #e2e8f0;
            display: flex;
            justify-content: space-between;
            align-items: center;
            gap: 12px;
            font-size: 10.5px;
            color: #64748b;
        }
        @media (max-width: 680px) {
            .sheet { padding: 20px; border-radius: 0; }
            .header { flex-direction: column; }
            .doc-head { text-align: left; }
            .info-grid { grid-template-columns: 1fr; }
            .info-col + .info-col { border-left: none; border-top: 1px solid #e2e8f0; padding-left: 0; padding-top: 12px; }
            .bottom-split { grid-template-columns: 1fr; }
        }
        @media print {
            html, body {
                background: #ffffff !important;
            }
            .no-print {
                display: none !important;
            }
            .sheet {
                max-width: 100%;
                margin: 0;
                padding: 0;
                border: none;
                border-top: 3px solid #0f172a;
                border-radius: 0;
                box-shadow: none;
            }
        }
    </style>
</head>
<body>
    <div class="toolbar no-print">
        <div class="toolbar-info">${escapeHtml(documentType)} · <span class="mono">${escapeHtml(documentNo)}</span></div>
        <div class="toolbar-actions">
            <button type="button" class="btn-secondary" onclick="window.close()">Close</button>
            <button type="button" class="btn-primary" onclick="window.print()">
                <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
                    <path d="M6 9V2h12v7"/><path d="M6 18H4a2 2 0 0 1-2-2v-5a2 2 0 0 1 2-2h16a2 2 0 0 1 2 2v5a2 2 0 0 1-2 2h-2"/><rect x="6" y="14" width="12" height="8"/>
                </svg>
                Print / Save PDF
            </button>
        </div>
    </div>

    <main class="sheet">
        <header class="header">
            <div class="brand-wrap">
                ${
                    company.logo_url
                        ? `<img src="${escapeHtml(company.logo_url)}" alt="${escapeHtml(companyName)}" class="brand-logo" />`
                        : `<div class="brand-mark">${escapeHtml(monogram)}</div>`
                }
                <div>
                    <h1 class="company-name">${escapeHtml(companyName)}</h1>
                    ${company.address ? `<p class="company-address">${escapeHtml(company.address)}</p>` : ''}
                    ${companyContactParts.length > 0 ? `<p class="company-meta">${companyContactParts.join(' · ')}</p>` : ''}
                </div>
            </div>
            <div class="doc-head">
                <div class="doc-type">${escapeHtml(documentType)}</div>
                <div class="doc-number mono">${escapeHtml(documentNo)}</div>
                ${status ? `<div class="doc-status" style="color:${statusInfo.color};">${escapeHtml(statusInfo.label)}</div>` : ''}
            </div>
        </header>

        <section class="info-grid">
            <div class="info-col">
                <div class="info-kicker">${escapeHtml(partyTitle)}</div>
                <div class="party-name">${escapeHtml(party.name || '—')}</div>
                ${partyDetailsHtml}
            </div>
            <div class="info-col">
                <div class="info-kicker">${escapeHtml(metaTitle)}</div>
                ${renderKeyValues(metaRows) || '<div class="muted" style="font-size:11.5px;">Standard Document</div>'}
            </div>
            <div class="info-col">
                <div class="info-kicker">${escapeHtml(paymentTitle)}</div>
                ${renderKeyValues(effectivePaymentRows) || '<div class="muted" style="font-size:11.5px;">—</div>'}
            </div>
        </section>

        ${itemsTableHtml}

        <section class="bottom-split">
            <div class="left-notes">
                ${wordsBlockHtml}
                ${remarksBlockHtml}
            </div>
            <div class="summary-card">
                ${summaryHtml}
            </div>
        </section>

        <section class="signatures">
            ${signaturesHtml}
        </section>

        <footer class="doc-footer">
            <span>${escapeHtml(footerNote)}</span>
            <span class="mono">Printed ${escapeHtml(printedAt)}</span>
        </footer>
    </main>

    ${autoPrint ? '<script>window.addEventListener("load", function () { setTimeout(function () { window.print(); }, 250); });</script>' : ''}
</body>
</html>`;
}
