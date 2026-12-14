<script setup>
import { ref, reactive, computed, watch } from 'vue';
import { Head, router } from '@inertiajs/vue3';
import axios from 'axios';
import AppLayout from '@/Layouts/AppLayout.vue';
import ConfirmationModal from '@/Components/ConfirmationModal.vue';
import { useCloudSync } from '@/Utils/cloudSync';

const props = defineProps({
    compliance: {
        type: Object,
        required: true,
    },
    summary: {
        type: Object,
        required: true,
    },
    company: {
        type: Object,
        default: () => ({ name: 'Company', address: '', currency_symbol: '৳' }),
    },
});

const { scheduleCloudSync } = useCloudSync();

const activeTab = ref('registration');
const registerView = ref('mushak_62'); // 'mushak_62' | 'mushak_61'
const registerSearch = ref('');
const exportMenuOpen = ref(false);

const selectedPeriod = ref(props.summary?.period || new Date().toISOString().slice(0, 7));
const liveSummary = ref({ ...(props.summary || {}) });

watch(
    () => props.summary,
    (val) => {
        if (val) {
            liveSummary.value = { ...val };
            if (val.period) selectedPeriod.value = val.period;
        }
    },
    { deep: true }
);

const currencySymbol = computed(() => props.company?.currency_symbol || '৳');

const BD_COMMISSIONERATES = [
    'Dhaka South',
    'Dhaka North',
    'Dhaka East',
    'Dhaka West',
    'Large Taxpayers Unit (LTU - VAT)',
    'Chattogram',
    'Khulna',
    'Rajshahi',
    'Sylhet',
    'Cumilla',
    'Rangpur',
    'Jashore',
];

const ECONOMIC_CODES = [
    '1/1133/0010/0311 (VAT)',
    '1/1133/0010/0711 (Supplementary Duty - SD)',
    '1/1133/0010/0311 (Turnover Tax 4%)',
    '1/1141/0010/0111 (AIT / TDS Income Tax)',
    '1/1133/0010/2211 (VDS Deducted at Source)',
];

const CHALLAN_BANKS = [
    'A-Challan (Sonali Bank / NBR e-Challan)',
    'Sonali Bank PLC (Treasury Branch)',
    'Bangladesh Bank',
    'BRAC Bank / bKash A-Challan',
    'Dutch-Bangla Bank / Rocket A-Challan',
    'Islami Bank Bangladesh PLC',
];

const VAT_RATE_PRESETS = [0, 4, 5, 7.5, 10, 15];

function cloneCompliance(src) {
    return {
        vat_registered: src?.vat_registered !== false,
        bin_number: src?.bin_number || '',
        etin_number: src?.etin_number || '',
        vat_commissionerate: src?.vat_commissionerate || 'Dhaka South',
        vat_circle: src?.vat_circle || '',
        business_category: src?.business_category || 'standard_vat',
        filing_frequency: src?.filing_frequency || 'monthly',
        trade_license_no: src?.trade_license_no || '',
        irc_erc_no: src?.irc_erc_no || '',
        default_vat_rate: Number(src?.default_vat_rate ?? 15),
        default_vat_type: src?.default_vat_type || 'exclusive',
        supplementary_duty_rate: Number(src?.supplementary_duty_rate ?? 0),
        enable_input_tax_rebate: src?.enable_input_tax_rebate !== false,
        apply_vds: Boolean(src?.apply_vds),
        default_vds_rate: Number(src?.default_vds_rate ?? 5),
        apply_ait: Boolean(src?.apply_ait),
        default_ait_rate: Number(src?.default_ait_rate ?? 5),
        mushak_63_enabled: src?.mushak_63_enabled !== false,
        mushak_63_prefix: src?.mushak_63_prefix || 'M63-',
        mushak_61_tracking: src?.mushak_61_tracking !== false,
        mushak_62_tracking: src?.mushak_62_tracking !== false,
        efd_sdc_enabled: Boolean(src?.efd_sdc_enabled),
        efd_device_id: src?.efd_device_id || '',
        invoice_declaration:
            src?.invoice_declaration ||
            'Issued under Bangladesh Value Added Tax and Supplementary Duty Act, 2012 (Mushak-6.3).',
        vat_slabs: Array.isArray(src?.vat_slabs) ? src.vat_slabs.map((s) => ({ ...s })) : [],
        treasury_challans: Array.isArray(src?.treasury_challans) ? src.treasury_challans.map((c) => ({ ...c })) : [],
    };
}

const form = reactive(cloneCompliance(props.compliance));

watch(
    () => props.compliance,
    (val) => {
        if (val) {
            Object.assign(form, cloneCompliance(val));
        }
    },
    { deep: true }
);

const isSaving = ref(false);
const notice = ref(null); // { type: 'success' | 'error', text: string }
let noticeTimer = null;

function showNotice(type, text) {
    notice.value = { type, text };
    if (noticeTimer) clearTimeout(noticeTimer);
    noticeTimer = setTimeout(() => {
        notice.value = null;
    }, 4500);
}

const binDigitCount = computed(() => String(form.bin_number || '').replace(/[^0-9]/g, '').length);
const etinDigitCount = computed(() => String(form.etin_number || '').replace(/[^0-9]/g, '').length);

const isBinValid = computed(() => !form.bin_number.trim() || binDigitCount.value === 13);
const isEtinValid = computed(() => !form.etin_number.trim() || etinDigitCount.value === 12);

function formatCurrency(value) {
    const num = Number(value || 0);
    return `${currencySymbol.value}${num.toLocaleString('en-US', {
        minimumFractionDigits: 2,
        maximumFractionDigits: 2,
    })}`;
}

function handlePeriodChange() {
    router.get(
        route('settings.tax-compliance'),
        { period: selectedPeriod.value },
        { preserveState: true, preserveScroll: true }
    );
}

async function saveCompliance() {
    if (!isBinValid.value) {
        activeTab.value = 'registration';
        showNotice('error', 'Bangladesh NBR BIN must contain exactly 13 digits (e.g., 001234567-0101).');
        return;
    }
    if (!isEtinValid.value) {
        activeTab.value = 'registration';
        showNotice('error', 'Bangladesh e-TIN must contain exactly 12 digits.');
        return;
    }

    isSaving.value = true;
    try {
        const res = await axios.put(
            route('settings.tax-compliance.update'),
            {
                ...form,
                period: selectedPeriod.value,
            },
            {
                headers: { Accept: 'application/json' },
            }
        );
        if (res.data?.compliance) {
            Object.assign(form, cloneCompliance(res.data.compliance));
        }
        if (res.data?.summary) {
            liveSummary.value = { ...res.data.summary };
        }
        scheduleCloudSync();
        showNotice('success', res.data?.message || 'Bangladesh VAT & Tax Compliance settings saved.');
    } catch (err) {
        const msg = err?.response?.data?.message || 'Unable to save VAT & Tax Compliance settings.';
        showNotice('error', msg);
    } finally {
        isSaving.value = false;
    }
}

// --- Custom VAT Slab management ---
const newSlab = reactive({
    name: '',
    code: '',
    vat_rate: 15,
    sd_rate: 0,
    rebate_eligible: true,
});

async function addCustomSlab() {
    const cleanName = String(newSlab.name || '').trim();
    if (!cleanName) {
        showNotice('error', 'Enter a descriptive name for the VAT rate slab.');
        return;
    }
    const code =
        String(newSlab.code || '').trim().toUpperCase() ||
        `VAT-${Math.round(Number(newSlab.vat_rate || 0))}-${form.vat_slabs.length + 1}`;

    form.vat_slabs.push({
        id: Date.now(),
        name: cleanName,
        code,
        vat_rate: Math.max(0, Math.min(100, Number(newSlab.vat_rate) || 0)),
        sd_rate: Math.max(0, Math.min(500, Number(newSlab.sd_rate) || 0)),
        rebate_eligible: Boolean(newSlab.rebate_eligible),
        is_active: true,
        is_system: false,
    });

    newSlab.name = '';
    newSlab.code = '';
    newSlab.vat_rate = 15;
    newSlab.sd_rate = 0;
    newSlab.rebate_eligible = true;

    await saveCompliance();
}

async function removeSlab(slabId) {
    form.vat_slabs = form.vat_slabs.filter((s) => s.id !== slabId);
    await saveCompliance();
}

async function toggleSlabActive(slab) {
    slab.is_active = !slab.is_active;
    await saveCompliance();
}

// --- Interactive BD VAT / SD / VDS / AIT Calculator ---
const calc = reactive({
    amount: 10000,
    mode: 'exclusive', // 'exclusive' | 'inclusive'
    vatRate: Number(props.compliance?.default_vat_rate ?? 15),
    sdRate: Number(props.compliance?.supplementary_duty_rate ?? 0),
    vdsRate: props.compliance?.apply_vds ? Number(props.compliance?.default_vds_rate ?? 5) : 0,
    aitRate: props.compliance?.apply_ait ? Number(props.compliance?.default_ait_rate ?? 5) : 0,
});

function applySlabToCalculator(slab) {
    calc.vatRate = Number(slab.vat_rate || 0);
    calc.sdRate = Number(slab.sd_rate || 0);
}

const calcResult = computed(() => {
    const raw = Math.max(0, Number(calc.amount) || 0);
    const vatPct = Math.max(0, Number(calc.vatRate) || 0) / 100;
    const sdPct = Math.max(0, Number(calc.sdRate) || 0) / 100;
    const vdsPct = Math.max(0, Number(calc.vdsRate) || 0) / 100;
    const aitPct = Math.max(0, Number(calc.aitRate) || 0) / 100;

    // Bangladesh VAT & SD Act 2012 formula:
    // SD applies on Base Value; VAT applies on (Base Value + SD)
    let baseValue = 0;
    let sdAmount = 0;
    let vatBase = 0;
    let vatAmount = 0;
    let grossTotal = 0;

    if (calc.mode === 'inclusive') {
        const factor = (1 + sdPct) * (1 + vatPct);
        baseValue = factor > 0 ? raw / factor : raw;
        sdAmount = baseValue * sdPct;
        vatBase = baseValue + sdAmount;
        vatAmount = vatBase * vatPct;
        grossTotal = raw;
    } else {
        baseValue = raw;
        sdAmount = baseValue * sdPct;
        vatBase = baseValue + sdAmount;
        vatAmount = vatBase * vatPct;
        grossTotal = vatBase + vatAmount;
    }

    const vdsWithheld = vatBase * vdsPct;
    const aitWithheld = baseValue * aitPct;
    const netPayableToVendor = Math.max(0, grossTotal - vdsWithheld - aitWithheld);

    return {
        baseValue,
        sdAmount,
        vatBase,
        vatAmount,
        grossTotal,
        vdsWithheld,
        aitWithheld,
        netPayableToVendor,
    };
});

// --- Mushak 6.1 & 6.2 Filtered Rows ---
const activeRegisterRows = computed(() => {
    const source =
        registerView.value === 'mushak_61'
            ? liveSummary.value?.mushak_61_rows || []
            : liveSummary.value?.mushak_62_rows || [];
    const q = registerSearch.value.trim().toLowerCase();
    if (!q) return source;
    return source.filter((r) =>
        `${r.date} ${r.invoice_no} ${r.party_name} ${r.party_bin}`.toLowerCase().includes(q)
    );
});

const registerTotals = computed(() => {
    return activeRegisterRows.value.reduce(
        (acc, r) => {
            acc.taxable += Number(r.taxable_value || 0);
            acc.vat += Number(r.vat_amount || 0);
            acc.total += Number(r.total_amount || 0);
            return acc;
        },
        { taxable: 0, vat: 0, total: 0 }
    );
});

function exportMushakCsv(type) {
    exportMenuOpen.value = false;
    const url = `${route('settings.tax-compliance.export')}?type=${encodeURIComponent(type)}&period=${encodeURIComponent(selectedPeriod.value)}`;
    window.location.href = url;
}

// --- Treasury Challan / A-Challan logging ---
const challanForm = reactive({
    tax_period: selectedPeriod.value,
    challan_no: '',
    deposit_date: new Date().toISOString().slice(0, 10),
    bank_name: CHALLAN_BANKS[0],
    economic_code: ECONOMIC_CODES[0],
    amount: '',
    status: 'submitted',
    notes: '',
});

watch(selectedPeriod, (val) => {
    challanForm.tax_period = val;
});

const isAddingChallan = ref(false);
const deletingChallan = ref(null);
const isDeletingChallan = ref(false);

async function submitChallan() {
    if (!String(challanForm.challan_no || '').trim()) {
        showNotice('error', 'Enter the NBR Treasury Challan / A-Challan number.');
        return;
    }
    const amt = Number(challanForm.amount || 0);
    if (!amt || amt <= 0) {
        showNotice('error', 'Enter a valid positive deposit amount in BDT.');
        return;
    }

    isAddingChallan.value = true;
    try {
        const res = await axios.post(
            route('settings.tax-compliance.challans.store'),
            {
                ...challanForm,
                amount: amt,
                active_period: selectedPeriod.value,
            },
            {
                headers: { Accept: 'application/json' },
            }
        );
        if (res.data?.compliance) {
            Object.assign(form, cloneCompliance(res.data.compliance));
        }
        if (res.data?.summary) {
            liveSummary.value = { ...res.data.summary };
        }
        challanForm.challan_no = '';
        challanForm.amount = '';
        challanForm.notes = '';
        scheduleCloudSync();
        showNotice('success', res.data?.message || 'Treasury Challan recorded.');
    } catch (err) {
        showNotice('error', err?.response?.data?.message || 'Failed to record Treasury Challan.');
    } finally {
        isAddingChallan.value = false;
    }
}

async function confirmDeleteChallan() {
    if (!deletingChallan.value) return;
    isDeletingChallan.value = true;
    try {
        const res = await axios.delete(
            `${route('settings.tax-compliance.challans.destroy', { challan: deletingChallan.value.id })}?period=${encodeURIComponent(selectedPeriod.value)}`,
            {
                headers: { Accept: 'application/json' },
            }
        );
        if (res.data?.compliance) {
            Object.assign(form, cloneCompliance(res.data.compliance));
        }
        if (res.data?.summary) {
            liveSummary.value = { ...res.data.summary };
        }
        scheduleCloudSync();
        showNotice('success', res.data?.message || 'Treasury Challan removed.');
    } catch (err) {
        showNotice('error', err?.response?.data?.message || 'Failed to remove Treasury Challan.');
    } finally {
        isDeletingChallan.value = false;
        deletingChallan.value = null;
    }
}

const businessRegimeLabel = computed(() => {
    const map = {
        standard_vat: 'Standard 15% VAT (Input Rebate Eligible)',
        truncated_retail: 'Truncated Rate (5% / 7.5% / 10% Retail & Service)',
        turnover_tax: '4% Turnover Tax (Enlisted Business)',
        exempt: 'VAT Exempted Entity',
    };
    return map[form.business_category] || 'Standard 15% VAT';
});
</script>

<template>
    <AppLayout>
        <Head title="Bangladesh VAT & Tax Compliance" />

        <div class="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-6 space-y-6">
            <!-- Header Bar -->
            <div class="flex flex-col lg:flex-row lg:items-center lg:justify-between gap-4 border-b border-slate-200 pb-5">
                <div class="space-y-1">
                    <div class="flex items-center gap-2 text-xs font-medium text-slate-500">
                        <span>Settings &amp; Team</span>
                        <span>/</span>
                        <span class="text-slate-900">Bangladesh VAT &amp; Tax Compliance</span>
                    </div>
                    <div class="flex flex-wrap items-center gap-3">
                        <h1 class="text-2xl font-semibold tracking-tight text-slate-900">
                            Bangladesh VAT &amp; Tax Compliance
                        </h1>
                        <span class="inline-flex items-center gap-1.5 text-xs font-medium px-2.5 py-0.5 rounded-md border border-emerald-200 bg-emerald-50 text-emerald-800">
                            <span class="w-1.5 h-1.5 rounded-full bg-emerald-600"></span>
                            NBR VAT &amp; SD Act, 2012
                        </span>
                    </div>
                    <p class="text-sm text-slate-500">
                        Manage 13-digit BIN, e-TIN, Mushak 6.1 / 6.2 / 6.3 / 9.1 registers, VDS &amp; AIT rules, and NBR Treasury Challans for {{ company.name }}.
                    </p>
                </div>

                <div class="flex flex-wrap items-center gap-2.5">
                    <div class="flex items-center gap-2 bg-white border border-slate-200 rounded-lg px-3 py-1.5">
                        <label for="tax-period" class="text-xs font-medium text-slate-500 whitespace-nowrap">Tax Period</label>
                        <input
                            id="tax-period"
                            v-model="selectedPeriod"
                            type="month"
                            @change="handlePeriodChange"
                            class="text-xs font-mono font-semibold text-slate-800 border-0 focus:ring-0 p-0 bg-transparent"
                        />
                    </div>

                    <!-- Export Dropdown -->
                    <div class="relative">
                        <button
                            type="button"
                            @click="exportMenuOpen = !exportMenuOpen"
                            class="inline-flex items-center gap-2 px-3.5 py-2 text-xs font-semibold text-slate-700 bg-white border border-slate-200 rounded-lg hover:bg-slate-50 transition-colors cursor-pointer"
                        >
                            <svg class="w-4 h-4 text-slate-500" fill="none" viewBox="0 0 24 24" stroke="currentColor" stroke-width="2">
                                <path stroke-linecap="round" stroke-linejoin="round" d="M4 16v1a3 3 0 003 3h10a3 3 0 003-3v-1m-4-4l-4 4m0 0l-4-4m4 4V4" />
                            </svg>
                            <span>Export Mushak CSV</span>
                            <svg class="w-3.5 h-3.5 text-slate-400" fill="none" viewBox="0 0 24 24" stroke="currentColor" stroke-width="2">
                                <path stroke-linecap="round" stroke-linejoin="round" d="M19 9l-7 7-7-7" />
                            </svg>
                        </button>
                        <div
                            v-if="exportMenuOpen"
                            @mouseleave="exportMenuOpen = false"
                            class="absolute right-0 mt-1.5 w-60 bg-white border border-slate-200 rounded-lg shadow-lg py-1 z-30"
                        >
                            <button
                                type="button"
                                @click="exportMushakCsv('mushak_61')"
                                class="w-full text-left px-3.5 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50 flex items-center justify-between"
                            >
                                <span>Mushak 6.1 (Purchase Register)</span>
                                <span class="font-mono text-[10px] text-slate-400">CSV</span>
                            </button>
                            <button
                                type="button"
                                @click="exportMushakCsv('mushak_62')"
                                class="w-full text-left px-3.5 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50 flex items-center justify-between"
                            >
                                <span>Mushak 6.2 (Sales Register)</span>
                                <span class="font-mono text-[10px] text-slate-400">CSV</span>
                            </button>
                            <button
                                type="button"
                                @click="exportMushakCsv('mushak_91')"
                                class="w-full text-left px-3.5 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50 flex items-center justify-between"
                            >
                                <span>Mushak 9.1 (Return Summary)</span>
                                <span class="font-mono text-[10px] text-slate-400">CSV</span>
                            </button>
                        </div>
                    </div>

                    <button
                        type="button"
                        @click="saveCompliance"
                        :disabled="isSaving"
                        class="inline-flex items-center gap-2 px-4 py-2 text-xs font-semibold text-white bg-indigo-600 hover:bg-indigo-700 disabled:opacity-60 rounded-lg transition-colors cursor-pointer"
                    >
                        <svg v-if="isSaving" class="w-3.5 h-3.5 animate-spin" fill="none" viewBox="0 0 24 24">
                            <circle class="opacity-25" cx="12" cy="12" r="10" stroke="currentColor" stroke-width="4"></circle>
                            <path class="opacity-75" fill="currentColor" d="M4 12a8 8 0 018-8v8H4z"></path>
                        </svg>
                        <svg v-else class="w-3.5 h-3.5" fill="none" viewBox="0 0 24 24" stroke="currentColor" stroke-width="2">
                            <path stroke-linecap="round" stroke-linejoin="round" d="M5 13l4 4L19 7" />
                        </svg>
                        <span>{{ isSaving ? 'Saving...' : 'Save Compliance Settings' }}</span>
                    </button>
                </div>
            </div>

            <!-- Inline Notice Banner -->
            <div
                v-if="notice"
                class="flex items-center justify-between gap-3 px-4 py-3 rounded-lg border text-xs font-medium"
                :class="
                    notice.type === 'error'
                        ? 'bg-rose-50 border-rose-200 text-rose-800'
                        : 'bg-emerald-50 border-emerald-200 text-emerald-800'
                "
            >
                <div class="flex items-center gap-2">
                    <span
                        class="w-2 h-2 rounded-full shrink-0"
                        :class="notice.type === 'error' ? 'bg-rose-600' : 'bg-emerald-600'"
                    ></span>
                    <span>{{ notice.text }}</span>
                </div>
                <button type="button" @click="notice = null" class="text-slate-500 hover:text-slate-800 cursor-pointer">
                    Dismiss
                </button>
            </div>

            <!-- 4-Column Live KPI Strip -->
            <div class="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
                <div class="bg-white border border-slate-200 rounded-xl p-4 space-y-1.5">
                    <div class="flex items-center justify-between">
                        <span class="text-xs font-medium text-slate-500">Output VAT (Mushak 6.2)</span>
                        <span class="text-[11px] font-mono text-slate-400">{{ liveSummary.sales_count || 0 }} inv</span>
                    </div>
                    <div class="text-2xl font-semibold font-mono tabular-nums text-slate-900">
                        {{ formatCurrency(liveSummary.output_vat) }}
                    </div>
                    <div class="text-xs text-slate-500 font-mono tabular-nums">
                        Taxable Sales: {{ formatCurrency(liveSummary.taxable_sales) }}
                    </div>
                </div>

                <div class="bg-white border border-slate-200 rounded-xl p-4 space-y-1.5">
                    <div class="flex items-center justify-between">
                        <span class="text-xs font-medium text-slate-500">Eligible Input VAT (Mushak 6.1)</span>
                        <span class="text-[11px] font-mono text-slate-400">{{ liveSummary.purchases_count || 0 }} PO</span>
                    </div>
                    <div class="text-2xl font-semibold font-mono tabular-nums text-emerald-700">
                        {{ formatCurrency(liveSummary.eligible_input_vat) }}
                    </div>
                    <div class="text-xs text-slate-500 font-mono tabular-nums">
                        {{ form.enable_input_tax_rebate && form.business_category === 'standard_vat' ? 'Sec. 46 Rebate Active' : 'Rebate Disabled (Non-Standard)' }}
                    </div>
                </div>

                <div class="bg-white border border-slate-200 rounded-xl p-4 space-y-1.5">
                    <div class="flex items-center justify-between">
                        <span class="text-xs font-medium text-slate-500">Net VAT Payable (Mushak 9.1)</span>
                        <span
                            class="text-[11px] font-medium"
                            :class="(liveSummary.balance_due || 0) > 0 ? 'text-amber-700' : 'text-emerald-700'"
                        >
                            {{ (liveSummary.balance_due || 0) > 0 ? 'Due' : 'Settled' }}
                        </span>
                    </div>
                    <div class="text-2xl font-semibold font-mono tabular-nums text-slate-900">
                        {{ formatCurrency(liveSummary.net_vat_payable) }}
                    </div>
                    <div class="text-xs text-slate-500 font-mono tabular-nums">
                        <template v-if="(liveSummary.carry_forward_credit || 0) > 0">
                            Carry-Forward Credit: {{ formatCurrency(liveSummary.carry_forward_credit) }}
                        </template>
                        <template v-else>
                            Balance Due: {{ formatCurrency(liveSummary.balance_due) }}
                        </template>
                    </div>
                </div>

                <div class="bg-white border border-slate-200 rounded-xl p-4 space-y-1.5">
                    <div class="flex items-center justify-between">
                        <span class="text-xs font-medium text-slate-500">Mushak 9.1 Deadline</span>
                        <span
                            class="inline-flex items-center gap-1 text-[11px] font-medium"
                            :class="form.vat_registered && binDigitCount === 13 ? 'text-emerald-700' : 'text-amber-700'"
                        >
                            <span
                                class="w-1.5 h-1.5 rounded-full"
                                :class="form.vat_registered && binDigitCount === 13 ? 'bg-emerald-600' : 'bg-amber-500'"
                            ></span>
                            {{ form.vat_registered && binDigitCount === 13 ? 'BIN Ready' : 'BIN Pending' }}
                        </span>
                    </div>
                    <div class="text-2xl font-semibold font-mono tabular-nums text-slate-900">
                        {{ liveSummary.filing_deadline || '15th Next Month' }}
                    </div>
                    <div class="text-xs text-slate-500 truncate">
                        BIN: <span class="font-mono text-slate-700">{{ form.bin_number || 'Not configured' }}</span>
                    </div>
                </div>
            </div>

            <!-- Navigation Tabs -->
            <div class="border-b border-slate-200">
                <nav class="flex flex-wrap gap-6 -mb-px" aria-label="Compliance sections">
                    <button
                        type="button"
                        @click="activeTab = 'registration'"
                        class="py-3 text-xs font-semibold border-b-2 transition-colors cursor-pointer"
                        :class="
                            activeTab === 'registration'
                                ? 'border-indigo-600 text-indigo-600'
                                : 'border-transparent text-slate-500 hover:text-slate-800 hover:border-slate-300'
                        "
                    >
                        NBR Registration &amp; Tax Rules
                    </button>
                    <button
                        type="button"
                        @click="activeTab = 'slabs'"
                        class="py-3 text-xs font-semibold border-b-2 transition-colors cursor-pointer"
                        :class="
                            activeTab === 'slabs'
                                ? 'border-indigo-600 text-indigo-600'
                                : 'border-transparent text-slate-500 hover:text-slate-800 hover:border-slate-300'
                        "
                    >
                        VAT &amp; SD Rate Slabs + Calculator
                    </button>
                    <button
                        type="button"
                        @click="activeTab = 'registers'"
                        class="py-3 text-xs font-semibold border-b-2 transition-colors cursor-pointer"
                        :class="
                            activeTab === 'registers'
                                ? 'border-indigo-600 text-indigo-600'
                                : 'border-transparent text-slate-500 hover:text-slate-800 hover:border-slate-300'
                        "
                    >
                        Mushak 6.1 &amp; 6.2 Registers
                    </button>
                    <button
                        type="button"
                        @click="activeTab = 'mushak91'"
                        class="py-3 text-xs font-semibold border-b-2 transition-colors cursor-pointer"
                        :class="
                            activeTab === 'mushak91'
                                ? 'border-indigo-600 text-indigo-600'
                                : 'border-transparent text-slate-500 hover:text-slate-800 hover:border-slate-300'
                        "
                    >
                        Mushak 9.1 Return &amp; Treasury Challans
                    </button>
                </nav>
            </div>

            <!-- TAB 1: NBR Registration & Rules -->
            <div v-show="activeTab === 'registration'" class="space-y-6">
                <!-- Card 1: NBR Registration Identity -->
                <div class="bg-white border border-slate-200 rounded-xl p-6 space-y-5">
                    <div class="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3 border-b border-slate-100 pb-4">
                        <div>
                            <h2 class="text-base font-semibold text-slate-900">NBR Entity Registration (Bangladesh)</h2>
                            <p class="text-xs text-slate-500 mt-0.5">
                                Your 13-digit Business Identification Number (BIN) syncs with Mushak-6.3 tax invoices and Company settings.
                            </p>
                        </div>
                        <label class="inline-flex items-center gap-2.5 cursor-pointer select-none">
                            <input
                                v-model="form.vat_registered"
                                type="checkbox"
                                class="w-4 h-4 rounded border-slate-300 text-indigo-600 focus:ring-indigo-500"
                            />
                            <span class="text-xs font-semibold text-slate-700">VAT Registered Entity</span>
                        </label>
                    </div>

                    <div class="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-5">
                        <!-- 13-Digit BIN -->
                        <div>
                            <div class="flex items-center justify-between mb-1.5">
                                <label class="text-xs font-semibold text-slate-700">BIN Number (13-Digit NBR)</label>
                                <span
                                    class="text-[11px] font-mono tabular-nums"
                                    :class="
                                        !form.bin_number
                                            ? 'text-slate-400'
                                            : binDigitCount === 13
                                            ? 'text-emerald-600 font-semibold'
                                            : 'text-rose-600 font-semibold'
                                    "
                                >
                                    {{ binDigitCount }}/13 digits
                                </span>
                            </div>
                            <input
                                v-model="form.bin_number"
                                type="text"
                                placeholder="001234567-0101"
                                class="w-full rounded-lg border text-sm font-mono px-3 py-2 focus:outline-none focus:ring-2 focus:ring-indigo-500/20"
                                :class="isBinValid ? 'border-slate-300 focus:border-indigo-500' : 'border-rose-400 bg-rose-50/40'"
                            />
                            <p class="text-[11px] text-slate-500 mt-1">Format: 9-digit root + 4-digit branch (e.g. 001234567-0101).</p>
                        </div>

                        <!-- 12-Digit e-TIN -->
                        <div>
                            <div class="flex items-center justify-between mb-1.5">
                                <label class="text-xs font-semibold text-slate-700">e-TIN Number (12-Digit)</label>
                                <span
                                    class="text-[11px] font-mono tabular-nums"
                                    :class="
                                        !form.etin_number
                                            ? 'text-slate-400'
                                            : etinDigitCount === 12
                                            ? 'text-emerald-600 font-semibold'
                                            : 'text-rose-600 font-semibold'
                                    "
                                >
                                    {{ etinDigitCount }}/12 digits
                                </span>
                            </div>
                            <input
                                v-model="form.etin_number"
                                type="text"
                                placeholder="123456789012"
                                class="w-full rounded-lg border text-sm font-mono px-3 py-2 focus:outline-none focus:ring-2 focus:ring-indigo-500/20"
                                :class="isEtinValid ? 'border-slate-300 focus:border-indigo-500' : 'border-rose-400 bg-rose-50/40'"
                            />
                            <p class="text-[11px] text-slate-500 mt-1">Required for AIT/TDS challans and corporate return filing.</p>
                        </div>

                        <!-- VAT Commissionerate -->
                        <div>
                            <label class="block text-xs font-semibold text-slate-700 mb-1.5">VAT Commissionerate</label>
                            <select
                                v-model="form.vat_commissionerate"
                                class="w-full rounded-lg border border-slate-300 text-sm px-3 py-2 bg-white focus:border-indigo-500 focus:ring-2 focus:ring-indigo-500/20"
                            >
                                <option v-for="comm in BD_COMMISSIONERATES" :key="comm" :value="comm">{{ comm }}</option>
                            </select>
                            <p class="text-[11px] text-slate-500 mt-1">Customs, Excise &amp; VAT Commissionerate jurisdiction.</p>
                        </div>

                        <!-- VAT Circle -->
                        <div>
                            <label class="block text-xs font-semibold text-slate-700 mb-1.5">VAT Division / Circle</label>
                            <input
                                v-model="form.vat_circle"
                                type="text"
                                placeholder="e.g., Dhanmondi Division, Circle-3"
                                class="w-full rounded-lg border border-slate-300 text-sm px-3 py-2 focus:border-indigo-500 focus:ring-2 focus:ring-indigo-500/20"
                            />
                        </div>

                        <!-- Business Tax Regime -->
                        <div>
                            <label class="block text-xs font-semibold text-slate-700 mb-1.5">Business Tax Regime</label>
                            <select
                                v-model="form.business_category"
                                class="w-full rounded-lg border border-slate-300 text-sm px-3 py-2 bg-white focus:border-indigo-500 focus:ring-2 focus:ring-indigo-500/20"
                            >
                                <option value="standard_vat">Standard 15% VAT (Input Tax Rebate Eligible)</option>
                                <option value="truncated_retail">Truncated Rate (5% / 7.5% / 10% — No Input Rebate)</option>
                                <option value="turnover_tax">4% Turnover Tax (Mushak 9.2 Enlisted)</option>
                                <option value="exempt">VAT Exempted Business</option>
                            </select>
                            <p class="text-[11px] text-slate-500 mt-1">Under Sec. 46, input VAT rebate applies only to Standard 15% VAT.</p>
                        </div>

                        <!-- Filing Frequency -->
                        <div>
                            <label class="block text-xs font-semibold text-slate-700 mb-1.5">NBR Return Filing Cycle</label>
                            <select
                                v-model="form.filing_frequency"
                                class="w-full rounded-lg border border-slate-300 text-sm px-3 py-2 bg-white focus:border-indigo-500 focus:ring-2 focus:ring-indigo-500/20"
                            >
                                <option value="monthly">Monthly Return — Mushak 9.1 (Due 15th)</option>
                                <option value="quarterly">Quarterly Return — Mushak 9.2 (Turnover Tax)</option>
                            </select>
                        </div>

                        <!-- Trade License -->
                        <div>
                            <label class="block text-xs font-semibold text-slate-700 mb-1.5">Trade License No.</label>
                            <input
                                v-model="form.trade_license_no"
                                type="text"
                                placeholder="TRAD/DSCC/012345/2025"
                                class="w-full rounded-lg border border-slate-300 text-sm font-mono px-3 py-2 focus:border-indigo-500 focus:ring-2 focus:ring-indigo-500/20"
                            />
                        </div>

                        <!-- IRC / ERC -->
                        <div class="md:col-span-2">
                            <label class="block text-xs font-semibold text-slate-700 mb-1.5">IRC / ERC Registration No. (Optional — Import / Export)</label>
                            <input
                                v-model="form.irc_erc_no"
                                type="text"
                                placeholder="e.g., IRC-260326123456 / ERC-260326654321"
                                class="w-full rounded-lg border border-slate-300 text-sm font-mono px-3 py-2 focus:border-indigo-500 focus:ring-2 focus:ring-indigo-500/20"
                            />
                        </div>
                    </div>
                </div>

                <!-- Card 2: VAT, SD, VDS & AIT Tax Rules -->
                <div class="bg-white border border-slate-200 rounded-xl p-6 space-y-5">
                    <div class="border-b border-slate-100 pb-4">
                        <h2 class="text-base font-semibold text-slate-900">VAT, Supplementary Duty (SD), VDS &amp; AIT Rules</h2>
                        <p class="text-xs text-slate-500 mt-0.5">
                            Configure default output VAT rates, input tax credit eligibility, and withholding tax defaults (Mushak 6.6 VDS &amp; Income Tax Act 2023 AIT). Default VAT Rate (%) and Tax Pricing automatically sync and lock across all Item Information products.
                        </p>
                    </div>

                    <div class="grid grid-cols-1 md:grid-cols-3 gap-5">
                        <!-- Default VAT Rate + Presets -->
                        <div>
                            <label class="block text-xs font-semibold text-slate-700 mb-1.5">Default VAT Rate (%)</label>
                            <input
                                v-model.number="form.default_vat_rate"
                                type="number"
                                step="0.5"
                                min="0"
                                max="100"
                                class="w-full rounded-lg border border-slate-300 text-sm font-mono tabular-nums px-3 py-2 focus:border-indigo-500 focus:ring-2 focus:ring-indigo-500/20"
                            />
                            <div class="flex flex-wrap gap-1.5 mt-2">
                                <button
                                    v-for="preset in VAT_RATE_PRESETS"
                                    :key="preset"
                                    type="button"
                                    @click="form.default_vat_rate = preset"
                                    class="px-2 py-0.5 text-[11px] font-mono rounded border transition-colors cursor-pointer"
                                    :class="
                                        Number(form.default_vat_rate) === preset
                                            ? 'bg-indigo-600 text-white border-indigo-600'
                                            : 'bg-slate-50 text-slate-700 border-slate-200 hover:bg-slate-100'
                                    "
                                >
                                    {{ preset }}%
                                </button>
                            </div>
                        </div>

                        <!-- Tax Pricing Mode -->
                        <div>
                            <label class="block text-xs font-semibold text-slate-700 mb-1.5">Default Invoice Tax Pricing</label>
                            <select
                                v-model="form.default_vat_type"
                                class="w-full rounded-lg border border-slate-300 text-sm px-3 py-2 bg-white focus:border-indigo-500 focus:ring-2 focus:ring-indigo-500/20"
                            >
                                <option value="exclusive">VAT Exclusive (Added on top of subtotal)</option>
                                <option value="inclusive">VAT Inclusive (MRP includes VAT)</option>
                                <option value="exempt">VAT Exempt (No VAT applied)</option>
                            </select>
                            <p class="text-[11px] text-slate-500 mt-1">Retail MRP items typically use VAT Inclusive.</p>
                        </div>

                        <!-- Supplementary Duty (SD) -->
                        <div>
                            <label class="block text-xs font-semibold text-slate-700 mb-1.5">Default Supplementary Duty — SD (%)</label>
                            <input
                                v-model.number="form.supplementary_duty_rate"
                                type="number"
                                step="0.5"
                                min="0"
                                max="500"
                                class="w-full rounded-lg border border-slate-300 text-sm font-mono tabular-nums px-3 py-2 focus:border-indigo-500 focus:ring-2 focus:ring-indigo-500/20"
                            />
                            <p class="text-[11px] text-slate-500 mt-1">Applies before VAT on regulated goods (e.g., beverages, cosmetics).</p>
                        </div>
                    </div>

                    <div class="grid grid-cols-1 md:grid-cols-3 gap-4 pt-2">
                        <!-- Input Tax Rebate -->
                        <div class="border border-slate-200 rounded-lg p-4 space-y-2 bg-slate-50/40">
                            <label class="flex items-start gap-2.5 cursor-pointer">
                                <input
                                    v-model="form.enable_input_tax_rebate"
                                    type="checkbox"
                                    class="mt-0.5 w-4 h-4 rounded border-slate-300 text-indigo-600 focus:ring-indigo-500"
                                />
                                <div>
                                    <div class="text-xs font-semibold text-slate-900">Input Tax Rebate (Sec. 46)</div>
                                    <p class="text-[11px] text-slate-500 mt-0.5">
                                        Offset purchase Input VAT (Mushak 6.1) against Output VAT on Mushak 9.1.
                                    </p>
                                </div>
                            </label>
                        </div>

                        <!-- VDS -->
                        <div class="border border-slate-200 rounded-lg p-4 space-y-3 bg-slate-50/40">
                            <label class="flex items-start gap-2.5 cursor-pointer">
                                <input
                                    v-model="form.apply_vds"
                                    type="checkbox"
                                    class="mt-0.5 w-4 h-4 rounded border-slate-300 text-indigo-600 focus:ring-indigo-500"
                                />
                                <div>
                                    <div class="text-xs font-semibold text-slate-900">VDS Deduction (Mushak 6.6)</div>
                                    <p class="text-[11px] text-slate-500 mt-0.5">VAT Deducted at Source on eligible supplier bills.</p>
                                </div>
                            </label>
                            <div v-if="form.apply_vds" class="flex items-center gap-2">
                                <label class="text-[11px] font-medium text-slate-600 whitespace-nowrap">Default VDS %</label>
                                <input
                                    v-model.number="form.default_vds_rate"
                                    type="number"
                                    step="0.5"
                                    min="0"
                                    max="100"
                                    class="w-24 rounded-md border border-slate-300 text-xs font-mono px-2.5 py-1 bg-white"
                                />
                            </div>
                        </div>

                        <!-- AIT / TDS -->
                        <div class="border border-slate-200 rounded-lg p-4 space-y-3 bg-slate-50/40">
                            <label class="flex items-start gap-2.5 cursor-pointer">
                                <input
                                    v-model="form.apply_ait"
                                    type="checkbox"
                                    class="mt-0.5 w-4 h-4 rounded border-slate-300 text-indigo-600 focus:ring-indigo-500"
                                />
                                <div>
                                    <div class="text-xs font-semibold text-slate-900">AIT / TDS Withholding</div>
                                    <p class="text-[11px] text-slate-500 mt-0.5">Advance Income Tax deduction under Income Tax Act, 2023.</p>
                                </div>
                            </label>
                            <div v-if="form.apply_ait" class="flex items-center gap-2">
                                <label class="text-[11px] font-medium text-slate-600 whitespace-nowrap">Default AIT %</label>
                                <input
                                    v-model.number="form.default_ait_rate"
                                    type="number"
                                    step="0.5"
                                    min="0"
                                    max="100"
                                    class="w-24 rounded-md border border-slate-300 text-xs font-mono px-2.5 py-1 bg-white"
                                />
                            </div>
                        </div>
                    </div>
                </div>

                <!-- Card 3: Mushak Forms & EFD / SDC Controls -->
                <div class="bg-white border border-slate-200 rounded-xl p-6 space-y-5">
                    <div class="border-b border-slate-100 pb-4">
                        <h2 class="text-base font-semibold text-slate-900">Mushak Tax Invoices &amp; EFD / SDC Integration</h2>
                        <p class="text-xs text-slate-500 mt-0.5">
                            Configure Mushak-6.3 numbering, automated Purchase/Sales registers, and NBR Electronic Fiscal Device (EFD/SDC) identifiers.
                        </p>
                    </div>

                    <div class="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-4">
                        <label class="flex items-start gap-2.5 p-3.5 border border-slate-200 rounded-lg cursor-pointer hover:bg-slate-50">
                            <input v-model="form.mushak_63_enabled" type="checkbox" class="mt-0.5 w-4 h-4 rounded border-slate-300 text-indigo-600" />
                            <div>
                                <div class="text-xs font-semibold text-slate-900">Mushak-6.3 Tax Invoice</div>
                                <div class="text-[11px] text-slate-500">Print BIN &amp; VAT declaration on invoices</div>
                            </div>
                        </label>

                        <label class="flex items-start gap-2.5 p-3.5 border border-slate-200 rounded-lg cursor-pointer hover:bg-slate-50">
                            <input v-model="form.mushak_61_tracking" type="checkbox" class="mt-0.5 w-4 h-4 rounded border-slate-300 text-indigo-600" />
                            <div>
                                <div class="text-xs font-semibold text-slate-900">Mushak-6.1 Register</div>
                                <div class="text-[11px] text-slate-500">Track Purchase Orders in Input Register</div>
                            </div>
                        </label>

                        <label class="flex items-start gap-2.5 p-3.5 border border-slate-200 rounded-lg cursor-pointer hover:bg-slate-50">
                            <input v-model="form.mushak_62_tracking" type="checkbox" class="mt-0.5 w-4 h-4 rounded border-slate-300 text-indigo-600" />
                            <div>
                                <div class="text-xs font-semibold text-slate-900">Mushak-6.2 Register</div>
                                <div class="text-[11px] text-slate-500">Track Sales Orders in Output Register</div>
                            </div>
                        </label>

                        <label class="flex items-start gap-2.5 p-3.5 border border-slate-200 rounded-lg cursor-pointer hover:bg-slate-50">
                            <input v-model="form.efd_sdc_enabled" type="checkbox" class="mt-0.5 w-4 h-4 rounded border-slate-300 text-indigo-600" />
                            <div>
                                <div class="text-xs font-semibold text-slate-900">NBR EFD / SDC Linked</div>
                                <div class="text-[11px] text-slate-500">Retail POS Fiscal Device compliance</div>
                            </div>
                        </label>
                    </div>

                    <div class="grid grid-cols-1 md:grid-cols-2 gap-5">
                        <div>
                            <label class="block text-xs font-semibold text-slate-700 mb-1.5">Mushak-6.3 Invoice Prefix</label>
                            <input
                                v-model="form.mushak_63_prefix"
                                type="text"
                                placeholder="M63-"
                                class="w-full rounded-lg border border-slate-300 text-sm font-mono px-3 py-2 focus:border-indigo-500 focus:ring-2 focus:ring-indigo-500/20"
                            />
                        </div>
                        <div>
                            <label class="block text-xs font-semibold text-slate-700 mb-1.5">EFD / SDC Device Serial ID</label>
                            <input
                                v-model="form.efd_device_id"
                                type="text"
                                :disabled="!form.efd_sdc_enabled"
                                placeholder="e.g., NBR-SDC-DHAKA-004821"
                                class="w-full rounded-lg border border-slate-300 text-sm font-mono px-3 py-2 disabled:bg-slate-100 disabled:text-slate-400 focus:border-indigo-500 focus:ring-2 focus:ring-indigo-500/20"
                            />
                        </div>
                    </div>

                    <div>
                        <label class="block text-xs font-semibold text-slate-700 mb-1.5">Mushak-6.3 Invoice Footer Declaration</label>
                        <textarea
                            v-model="form.invoice_declaration"
                            rows="2"
                            class="w-full rounded-lg border border-slate-300 text-sm px-3 py-2 focus:border-indigo-500 focus:ring-2 focus:ring-indigo-500/20"
                        ></textarea>
                    </div>
                </div>
            </div>

            <!-- TAB 2: VAT & SD Rate Slabs + Live Calculator -->
            <div v-show="activeTab === 'slabs'" class="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
                <!-- Left 7 Cols: Rate Slabs Table & Add Custom Form -->
                <div class="lg:col-span-7 space-y-5">
                    <div class="bg-white border border-slate-200 rounded-xl overflow-hidden">
                        <div class="px-5 py-4 border-b border-slate-200 flex items-center justify-between">
                            <div>
                                <h2 class="text-sm font-semibold text-slate-900">Bangladesh VAT &amp; SD Rate Slabs</h2>
                                <p class="text-xs text-slate-500">Click any slab to test it in the live BD tax calculator.</p>
                            </div>
                            <span class="text-xs font-mono text-slate-500">{{ form.vat_slabs.length }} slabs</span>
                        </div>
                        <div class="overflow-x-auto">
                            <table class="w-full text-left border-collapse">
                                <thead>
                                    <tr class="border-b border-slate-200 bg-slate-50/70 text-[11px] font-semibold uppercase tracking-wider text-slate-500">
                                        <th class="py-2.5 px-4">Slab Name</th>
                                        <th class="py-2.5 px-3 text-right">VAT %</th>
                                        <th class="py-2.5 px-3 text-right">SD %</th>
                                        <th class="py-2.5 px-3 text-center">Rebate</th>
                                        <th class="py-2.5 px-3 text-center">Active</th>
                                        <th class="py-2.5 px-4 text-right">Action</th>
                                    </tr>
                                </thead>
                                <tbody class="divide-y divide-slate-100 text-xs">
                                    <tr
                                        v-for="slab in form.vat_slabs"
                                        :key="slab.id"
                                        class="hover:bg-slate-50/80 transition-colors"
                                    >
                                        <td class="py-3 px-4">
                                            <div class="font-medium text-slate-900">{{ slab.name }}</div>
                                            <div class="text-[11px] font-mono text-slate-400">{{ slab.code }}</div>
                                        </td>
                                        <td class="py-3 px-3 text-right font-mono tabular-nums font-semibold text-slate-900">
                                            {{ Number(slab.vat_rate).toFixed(1) }}%
                                        </td>
                                        <td class="py-3 px-3 text-right font-mono tabular-nums text-slate-600">
                                            {{ Number(slab.sd_rate || 0).toFixed(1) }}%
                                        </td>
                                        <td class="py-3 px-3 text-center">
                                            <span
                                                class="text-[11px] font-medium"
                                                :class="slab.rebate_eligible ? 'text-emerald-700' : 'text-slate-400'"
                                            >
                                                {{ slab.rebate_eligible ? 'Eligible' : 'No' }}
                                            </span>
                                        </td>
                                        <td class="py-3 px-3 text-center">
                                            <input
                                                type="checkbox"
                                                :checked="slab.is_active"
                                                @change="toggleSlabActive(slab)"
                                                class="w-4 h-4 rounded border-slate-300 text-indigo-600 focus:ring-indigo-500 cursor-pointer"
                                            />
                                        </td>
                                        <td class="py-3 px-4 text-right whitespace-nowrap space-x-2">
                                            <button
                                                type="button"
                                                @click="applySlabToCalculator(slab)"
                                                class="text-[11px] font-semibold text-indigo-600 hover:text-indigo-800 cursor-pointer"
                                            >
                                                Test
                                            </button>
                                            <button
                                                v-if="!slab.is_system"
                                                type="button"
                                                @click="removeSlab(slab.id)"
                                                class="text-[11px] font-semibold text-rose-600 hover:text-rose-800 cursor-pointer"
                                            >
                                                Remove
                                            </button>
                                        </td>
                                    </tr>
                                </tbody>
                            </table>
                        </div>
                    </div>

                    <!-- Add Custom Slab Form -->
                    <div class="bg-white border border-slate-200 rounded-xl p-5 space-y-4">
                        <h3 class="text-sm font-semibold text-slate-900">Add Custom VAT / SD Rate Slab</h3>
                        <div class="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
                            <div class="sm:col-span-2">
                                <label class="block text-[11px] font-semibold text-slate-600 mb-1">Slab Name</label>
                                <input
                                    v-model="newSlab.name"
                                    type="text"
                                    placeholder="e.g., Beverage (15% VAT + 25% SD)"
                                    class="w-full rounded-lg border border-slate-300 text-xs px-3 py-2"
                                />
                            </div>
                            <div>
                                <label class="block text-[11px] font-semibold text-slate-600 mb-1">Code</label>
                                <input
                                    v-model="newSlab.code"
                                    type="text"
                                    placeholder="BEV-SD25"
                                    class="w-full rounded-lg border border-slate-300 text-xs font-mono px-3 py-2"
                                />
                            </div>
                            <div>
                                <label class="block text-[11px] font-semibold text-slate-600 mb-1">VAT Rate (%)</label>
                                <input
                                    v-model.number="newSlab.vat_rate"
                                    type="number"
                                    step="0.5"
                                    min="0"
                                    max="100"
                                    class="w-full rounded-lg border border-slate-300 text-xs font-mono px-3 py-2"
                                />
                            </div>
                            <div>
                                <label class="block text-[11px] font-semibold text-slate-600 mb-1">SD Rate (%)</label>
                                <input
                                    v-model.number="newSlab.sd_rate"
                                    type="number"
                                    step="0.5"
                                    min="0"
                                    max="500"
                                    class="w-full rounded-lg border border-slate-300 text-xs font-mono px-3 py-2"
                                />
                            </div>
                            <div class="sm:col-span-2 flex items-end pb-1.5">
                                <label class="inline-flex items-center gap-2 text-xs text-slate-700 cursor-pointer">
                                    <input
                                        v-model="newSlab.rebate_eligible"
                                        type="checkbox"
                                        class="w-4 h-4 rounded border-slate-300 text-indigo-600"
                                    />
                                    <span>Input Tax Rebate Eligible (Sec. 46)</span>
                                </label>
                            </div>
                            <div class="flex items-end">
                                <button
                                    type="button"
                                    @click="addCustomSlab"
                                    :disabled="isSaving"
                                    class="w-full px-3 py-2 text-xs font-semibold text-white bg-slate-900 hover:bg-slate-800 rounded-lg transition-colors cursor-pointer"
                                >
                                    + Add Slab
                                </button>
                            </div>
                        </div>
                    </div>
                </div>

                <!-- Right 5 Cols: Interactive BD VAT / SD / VDS / AIT Calculator -->
                <div class="lg:col-span-5 bg-white border border-slate-200 rounded-xl p-5 space-y-4">
                    <div class="border-b border-slate-100 pb-3">
                        <h2 class="text-sm font-semibold text-slate-900">Bangladesh VAT, SD, VDS &amp; AIT Calculator</h2>
                        <p class="text-xs text-slate-500 mt-0.5">
                            Computes NBR cascading formula: SD on Base Value, then VAT on (Base + SD).
                        </p>
                    </div>

                    <div class="grid grid-cols-2 gap-3">
                        <div class="col-span-2">
                            <label class="block text-[11px] font-semibold text-slate-600 mb-1">Invoice Amount ({{ currencySymbol }})</label>
                            <input
                                v-model.number="calc.amount"
                                type="number"
                                min="0"
                                step="100"
                                class="w-full rounded-lg border border-slate-300 text-sm font-mono tabular-nums px-3 py-2"
                            />
                        </div>

                        <div class="col-span-2 grid grid-cols-2 gap-2">
                            <button
                                type="button"
                                @click="calc.mode = 'exclusive'"
                                class="py-1.5 text-xs font-semibold rounded-lg border transition-colors cursor-pointer"
                                :class="
                                    calc.mode === 'exclusive'
                                        ? 'bg-indigo-50 border-indigo-300 text-indigo-700'
                                        : 'bg-white border-slate-200 text-slate-600 hover:bg-slate-50'
                                "
                            >
                                Tax Exclusive
                            </button>
                            <button
                                type="button"
                                @click="calc.mode = 'inclusive'"
                                class="py-1.5 text-xs font-semibold rounded-lg border transition-colors cursor-pointer"
                                :class="
                                    calc.mode === 'inclusive'
                                        ? 'bg-indigo-50 border-indigo-300 text-indigo-700'
                                        : 'bg-white border-slate-200 text-slate-600 hover:bg-slate-50'
                                "
                            >
                                Tax Inclusive (MRP)
                            </button>
                        </div>

                        <div>
                            <label class="block text-[11px] font-semibold text-slate-600 mb-1">VAT Rate (%)</label>
                            <input
                                v-model.number="calc.vatRate"
                                type="number"
                                step="0.5"
                                min="0"
                                max="100"
                                class="w-full rounded-lg border border-slate-300 text-xs font-mono px-3 py-2"
                            />
                        </div>
                        <div>
                            <label class="block text-[11px] font-semibold text-slate-600 mb-1">SD Rate (%)</label>
                            <input
                                v-model.number="calc.sdRate"
                                type="number"
                                step="0.5"
                                min="0"
                                max="500"
                                class="w-full rounded-lg border border-slate-300 text-xs font-mono px-3 py-2"
                            />
                        </div>
                        <div>
                            <label class="block text-[11px] font-semibold text-slate-600 mb-1">VDS Rate (%)</label>
                            <input
                                v-model.number="calc.vdsRate"
                                type="number"
                                step="0.5"
                                min="0"
                                max="100"
                                class="w-full rounded-lg border border-slate-300 text-xs font-mono px-3 py-2"
                            />
                        </div>
                        <div>
                            <label class="block text-[11px] font-semibold text-slate-600 mb-1">AIT / TDS Rate (%)</label>
                            <input
                                v-model.number="calc.aitRate"
                                type="number"
                                step="0.5"
                                min="0"
                                max="100"
                                class="w-full rounded-lg border border-slate-300 text-xs font-mono px-3 py-2"
                            />
                        </div>
                    </div>

                    <div class="border-t border-slate-200 pt-4 space-y-2 text-xs">
                        <div class="flex justify-between">
                            <span class="text-slate-600">Base Value (Excl. SD &amp; VAT)</span>
                            <span class="font-mono tabular-nums font-medium text-slate-900">{{ formatCurrency(calcResult.baseValue) }}</span>
                        </div>
                        <div class="flex justify-between">
                            <span class="text-slate-600">Supplementary Duty (SD {{ calc.sdRate }}%)</span>
                            <span class="font-mono tabular-nums text-slate-800">{{ formatCurrency(calcResult.sdAmount) }}</span>
                        </div>
                        <div class="flex justify-between">
                            <span class="text-slate-600">VAT Assessable Value (Base + SD)</span>
                            <span class="font-mono tabular-nums text-slate-800">{{ formatCurrency(calcResult.vatBase) }}</span>
                        </div>
                        <div class="flex justify-between">
                            <span class="text-slate-600">VAT Amount ({{ calc.vatRate }}%)</span>
                            <span class="font-mono tabular-nums font-semibold text-indigo-700">{{ formatCurrency(calcResult.vatAmount) }}</span>
                        </div>
                        <div class="flex justify-between border-t border-slate-200 pt-2.5 text-sm">
                            <span class="font-semibold text-slate-900">Gross Mushak-6.3 Invoice Total</span>
                            <span class="font-mono tabular-nums font-bold text-slate-900">{{ formatCurrency(calcResult.grossTotal) }}</span>
                        </div>
                        <div v-if="calcResult.vdsWithheld > 0 || calcResult.aitWithheld > 0" class="border-t border-dashed border-slate-200 pt-2.5 space-y-1.5">
                            <div class="flex justify-between text-amber-800">
                                <span>Less: VDS Withheld (Mushak 6.6)</span>
                                <span class="font-mono tabular-nums">-{{ formatCurrency(calcResult.vdsWithheld) }}</span>
                            </div>
                            <div class="flex justify-between text-amber-800">
                                <span>Less: AIT / TDS Withheld</span>
                                <span class="font-mono tabular-nums">-{{ formatCurrency(calcResult.aitWithheld) }}</span>
                            </div>
                            <div class="flex justify-between font-semibold text-emerald-800 pt-1">
                                <span>Net Payable to Vendor</span>
                                <span class="font-mono tabular-nums">{{ formatCurrency(calcResult.netPayableToVendor) }}</span>
                            </div>
                        </div>
                    </div>
                </div>
            </div>

            <!-- TAB 3: Mushak 6.1 & 6.2 Registers -->
            <div v-show="activeTab === 'registers'" class="bg-white border border-slate-200 rounded-xl overflow-hidden">
                <div class="p-4 sm:p-5 border-b border-slate-200 flex flex-col md:flex-row md:items-center md:justify-between gap-3">
                    <div class="flex items-center gap-2">
                        <button
                            type="button"
                            @click="registerView = 'mushak_62'"
                            class="px-3.5 py-2 text-xs font-semibold rounded-lg border transition-colors cursor-pointer"
                            :class="
                                registerView === 'mushak_62'
                                    ? 'bg-slate-900 text-white border-slate-900'
                                    : 'bg-white text-slate-700 border-slate-200 hover:bg-slate-50'
                            "
                        >
                            Mushak 6.2 — Sales Register ({{ (liveSummary.mushak_62_rows || []).length }})
                        </button>
                        <button
                            type="button"
                            @click="registerView = 'mushak_61'"
                            class="px-3.5 py-2 text-xs font-semibold rounded-lg border transition-colors cursor-pointer"
                            :class="
                                registerView === 'mushak_61'
                                    ? 'bg-slate-900 text-white border-slate-900'
                                    : 'bg-white text-slate-700 border-slate-200 hover:bg-slate-50'
                            "
                        >
                            Mushak 6.1 — Purchase Register ({{ (liveSummary.mushak_61_rows || []).length }})
                        </button>
                    </div>

                    <div class="flex items-center gap-2">
                        <input
                            v-model="registerSearch"
                            type="text"
                            placeholder="Filter by invoice, party, or BIN..."
                            class="w-full md:w-64 rounded-lg border border-slate-300 text-xs px-3 py-2"
                        />
                        <button
                            type="button"
                            @click="exportMushakCsv(registerView)"
                            class="px-3 py-2 text-xs font-semibold text-slate-700 bg-white border border-slate-200 hover:bg-slate-50 rounded-lg whitespace-nowrap cursor-pointer"
                        >
                            Download CSV
                        </button>
                    </div>
                </div>

                <div class="overflow-x-auto">
                    <table class="w-full text-left border-collapse">
                        <thead>
                            <tr class="border-b border-slate-200 bg-slate-50/70 text-[11px] font-semibold uppercase tracking-wider text-slate-500">
                                <th class="py-3 px-4">Date</th>
                                <th class="py-3 px-4">{{ registerView === 'mushak_61' ? 'PO / Challan No.' : 'Mushak 6.3 / Invoice' }}</th>
                                <th class="py-3 px-4">{{ registerView === 'mushak_61' ? 'Supplier' : 'Customer' }}</th>
                                <th class="py-3 px-4">Party BIN / TIN</th>
                                <th class="py-3 px-4 text-right">Taxable Value</th>
                                <th class="py-3 px-4 text-right">Rate</th>
                                <th class="py-3 px-4 text-right">{{ registerView === 'mushak_61' ? 'Input VAT' : 'Output VAT' }}</th>
                                <th class="py-3 px-4 text-right">Total</th>
                            </tr>
                        </thead>
                        <tbody class="divide-y divide-slate-100 text-xs">
                            <tr v-if="activeRegisterRows.length === 0">
                                <td colspan="8" class="py-12 px-4 text-center text-slate-500">
                                    No {{ registerView === 'mushak_61' ? 'purchase' : 'sales' }} transactions recorded for tax period
                                    <span class="font-mono font-semibold text-slate-700">{{ selectedPeriod }}</span>.
                                </td>
                            </tr>
                            <tr v-for="row in activeRegisterRows" :key="`${registerView}-${row.id}`" class="hover:bg-slate-50/70">
                                <td class="py-3 px-4 font-mono tabular-nums text-slate-600">{{ row.date }}</td>
                                <td class="py-3 px-4 font-mono font-semibold text-slate-900">{{ row.invoice_no }}</td>
                                <td class="py-3 px-4 font-medium text-slate-800">{{ row.party_name }}</td>
                                <td class="py-3 px-4 font-mono text-slate-500">{{ row.party_bin }}</td>
                                <td class="py-3 px-4 text-right font-mono tabular-nums text-slate-800">{{ formatCurrency(row.taxable_value) }}</td>
                                <td class="py-3 px-4 text-right font-mono tabular-nums text-slate-600">{{ row.vat_rate }}%</td>
                                <td class="py-3 px-4 text-right font-mono tabular-nums font-semibold text-indigo-700">{{ formatCurrency(row.vat_amount) }}</td>
                                <td class="py-3 px-4 text-right font-mono tabular-nums font-semibold text-slate-900">{{ formatCurrency(row.total_amount) }}</td>
                            </tr>
                        </tbody>
                        <tfoot v-if="activeRegisterRows.length > 0" class="border-t-2 border-slate-200 bg-slate-50/80 text-xs font-semibold">
                            <tr>
                                <td colspan="4" class="py-3 px-4 text-slate-700">
                                    Period Total ({{ activeRegisterRows.length }} entries)
                                </td>
                                <td class="py-3 px-4 text-right font-mono tabular-nums text-slate-900">{{ formatCurrency(registerTotals.taxable) }}</td>
                                <td class="py-3 px-4"></td>
                                <td class="py-3 px-4 text-right font-mono tabular-nums text-indigo-700">{{ formatCurrency(registerTotals.vat) }}</td>
                                <td class="py-3 px-4 text-right font-mono tabular-nums text-slate-900">{{ formatCurrency(registerTotals.total) }}</td>
                            </tr>
                        </tfoot>
                    </table>
                </div>
            </div>

            <!-- TAB 4: Mushak 9.1 Summary & NBR Treasury Challans -->
            <div v-show="activeTab === 'mushak91'" class="space-y-6">
                <!-- Mushak 9.1 Statement -->
                <div class="bg-white border border-slate-200 rounded-xl overflow-hidden">
                    <div class="px-6 py-4 border-b border-slate-200 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
                        <div>
                            <h2 class="text-base font-semibold text-slate-900">
                                Mushak 9.1 — Monthly VAT Return Statement ({{ selectedPeriod }})
                            </h2>
                            <p class="text-xs text-slate-500 mt-0.5">
                                Regime: {{ businessRegimeLabel }} · Commissionerate: {{ form.vat_commissionerate }}
                            </p>
                        </div>
                        <button
                            type="button"
                            @click="exportMushakCsv('mushak_91')"
                            class="px-3.5 py-2 text-xs font-semibold text-slate-700 bg-white border border-slate-200 hover:bg-slate-50 rounded-lg cursor-pointer"
                        >
                            Export Mushak 9.1 CSV
                        </button>
                    </div>

                    <div class="divide-y divide-slate-100 text-xs">
                        <div class="grid grid-cols-12 px-6 py-3">
                            <span class="col-span-2 font-mono text-slate-400">Part-3</span>
                            <span class="col-span-6 font-medium text-slate-800">Total Taxable Sales Value (Mushak 6.2)</span>
                            <span class="col-span-4 text-right font-mono tabular-nums text-slate-900">{{ formatCurrency(liveSummary.taxable_sales) }}</span>
                        </div>
                        <div class="grid grid-cols-12 px-6 py-3 bg-slate-50/40">
                            <span class="col-span-2 font-mono text-slate-400">Note-9</span>
                            <span class="col-span-6 font-semibold text-slate-900">Total Output VAT Payable on Sales</span>
                            <span class="col-span-4 text-right font-mono tabular-nums font-semibold text-slate-900">{{ formatCurrency(liveSummary.output_vat) }}</span>
                        </div>
                        <div class="grid grid-cols-12 px-6 py-3">
                            <span class="col-span-2 font-mono text-slate-400">Part-4</span>
                            <span class="col-span-6 font-medium text-slate-800">Total Taxable Purchases Value (Mushak 6.1)</span>
                            <span class="col-span-4 text-right font-mono tabular-nums text-slate-900">{{ formatCurrency(liveSummary.taxable_purchases) }}</span>
                        </div>
                        <div class="grid grid-cols-12 px-6 py-3">
                            <span class="col-span-2 font-mono text-slate-400">Note-23</span>
                            <span class="col-span-6 font-medium text-slate-800">Total Input VAT on Purchases (Raw)</span>
                            <span class="col-span-4 text-right font-mono tabular-nums text-slate-700">{{ formatCurrency(liveSummary.input_vat) }}</span>
                        </div>
                        <div class="grid grid-cols-12 px-6 py-3 bg-emerald-50/40">
                            <span class="col-span-2 font-mono text-emerald-700">Note-24</span>
                            <span class="col-span-6 font-semibold text-emerald-900">Eligible Input Tax Rebate (Sec. 46)</span>
                            <span class="col-span-4 text-right font-mono tabular-nums font-semibold text-emerald-700">-{{ formatCurrency(liveSummary.eligible_input_vat) }}</span>
                        </div>
                        <div class="grid grid-cols-12 px-6 py-3.5 bg-slate-50">
                            <span class="col-span-2 font-mono text-slate-500">Part-7</span>
                            <span class="col-span-6 font-semibold text-slate-900">Net VAT Payable Before Treasury Deposit</span>
                            <span class="col-span-4 text-right font-mono tabular-nums text-sm font-bold text-slate-900">{{ formatCurrency(liveSummary.net_vat_payable) }}</span>
                        </div>
                        <div class="grid grid-cols-12 px-6 py-3">
                            <span class="col-span-2 font-mono text-slate-400">Part-9</span>
                            <span class="col-span-6 font-medium text-slate-800">Treasury Challans / A-Challans Deposited ({{ selectedPeriod }})</span>
                            <span class="col-span-4 text-right font-mono tabular-nums font-semibold text-emerald-700">-{{ formatCurrency(liveSummary.challan_paid_total) }}</span>
                        </div>
                        <div class="grid grid-cols-12 px-6 py-3.5">
                            <span class="col-span-2 font-mono text-slate-500">Closing</span>
                            <span class="col-span-6 font-semibold text-slate-900">
                                {{ (liveSummary.carry_forward_credit || 0) > 0 ? 'Closing Input Tax Credit (Carry Forward)' : 'Remaining Treasury Balance Due' }}
                            </span>
                            <span
                                class="col-span-4 text-right font-mono tabular-nums text-sm font-bold"
                                :class="
                                    (liveSummary.carry_forward_credit || 0) > 0
                                        ? 'text-emerald-700'
                                        : (liveSummary.balance_due || 0) > 0
                                        ? 'text-amber-700'
                                        : 'text-emerald-700'
                                "
                            >
                                {{
                                    (liveSummary.carry_forward_credit || 0) > 0
                                        ? formatCurrency(liveSummary.carry_forward_credit)
                                        : formatCurrency(liveSummary.balance_due)
                                }}
                            </span>
                        </div>
                    </div>
                </div>

                <!-- Record NBR Treasury Challan / A-Challan -->
                <div class="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
                    <div class="lg:col-span-5 bg-white border border-slate-200 rounded-xl p-5 space-y-4">
                        <div class="border-b border-slate-100 pb-3">
                            <h3 class="text-sm font-semibold text-slate-900">Record Treasury Challan / A-Challan</h3>
                            <p class="text-xs text-slate-500 mt-0.5">
                                Log VAT, SD, or AIT deposits made via Sonali Bank or NBR A-Challan portal.
                            </p>
                        </div>

                        <div class="grid grid-cols-2 gap-3">
                            <div>
                                <label class="block text-[11px] font-semibold text-slate-600 mb-1">Tax Period</label>
                                <input
                                    v-model="challanForm.tax_period"
                                    type="month"
                                    class="w-full rounded-lg border border-slate-300 text-xs font-mono px-3 py-2"
                                />
                            </div>
                            <div>
                                <label class="block text-[11px] font-semibold text-slate-600 mb-1">Deposit Date</label>
                                <input
                                    v-model="challanForm.deposit_date"
                                    type="date"
                                    class="w-full rounded-lg border border-slate-300 text-xs font-mono px-3 py-2"
                                />
                            </div>
                            <div class="col-span-2">
                                <label class="block text-[11px] font-semibold text-slate-600 mb-1">Challan / A-Challan No. *</label>
                                <input
                                    v-model="challanForm.challan_no"
                                    type="text"
                                    placeholder="e.g., 2526-0018492031"
                                    class="w-full rounded-lg border border-slate-300 text-xs font-mono px-3 py-2"
                                />
                            </div>
                            <div class="col-span-2">
                                <label class="block text-[11px] font-semibold text-slate-600 mb-1">NBR Economic Code</label>
                                <select
                                    v-model="challanForm.economic_code"
                                    class="w-full rounded-lg border border-slate-300 text-xs px-3 py-2 bg-white"
                                >
                                    <option v-for="code in ECONOMIC_CODES" :key="code" :value="code">{{ code }}</option>
                                </select>
                            </div>
                            <div class="col-span-2">
                                <label class="block text-[11px] font-semibold text-slate-600 mb-1">Depositing Bank / Channel</label>
                                <select
                                    v-model="challanForm.bank_name"
                                    class="w-full rounded-lg border border-slate-300 text-xs px-3 py-2 bg-white"
                                >
                                    <option v-for="bank in CHALLAN_BANKS" :key="bank" :value="bank">{{ bank }}</option>
                                </select>
                            </div>
                            <div>
                                <label class="block text-[11px] font-semibold text-slate-600 mb-1">Amount ({{ currencySymbol }}) *</label>
                                <input
                                    v-model="challanForm.amount"
                                    type="number"
                                    step="0.01"
                                    min="0"
                                    placeholder="0.00"
                                    class="w-full rounded-lg border border-slate-300 text-xs font-mono px-3 py-2"
                                />
                            </div>
                            <div>
                                <label class="block text-[11px] font-semibold text-slate-600 mb-1">Status</label>
                                <select
                                    v-model="challanForm.status"
                                    class="w-full rounded-lg border border-slate-300 text-xs px-3 py-2 bg-white"
                                >
                                    <option value="submitted">Verified / Paid</option>
                                    <option value="pending">Pending Verification</option>
                                </select>
                            </div>
                            <div class="col-span-2">
                                <label class="block text-[11px] font-semibold text-slate-600 mb-1">Notes (Optional)</label>
                                <input
                                    v-model="challanForm.notes"
                                    type="text"
                                    placeholder="e.g., Monthly Mushak 9.1 VAT deposit"
                                    class="w-full rounded-lg border border-slate-300 text-xs px-3 py-2"
                                />
                            </div>
                        </div>

                        <button
                            type="button"
                            @click="submitChallan"
                            :disabled="isAddingChallan"
                            class="w-full py-2.5 text-xs font-semibold text-white bg-indigo-600 hover:bg-indigo-700 disabled:opacity-60 rounded-lg transition-colors cursor-pointer"
                        >
                            {{ isAddingChallan ? 'Recording Challan...' : 'Record Treasury Challan' }}
                        </button>
                    </div>

                    <!-- Recorded Treasury Challans Table -->
                    <div class="lg:col-span-7 bg-white border border-slate-200 rounded-xl overflow-hidden">
                        <div class="px-5 py-4 border-b border-slate-200 flex items-center justify-between">
                            <div>
                                <h3 class="text-sm font-semibold text-slate-900">Treasury Challan Ledger</h3>
                                <p class="text-xs text-slate-500">All recorded NBR VAT, SD &amp; AIT deposit receipts.</p>
                            </div>
                            <span class="text-xs font-mono text-slate-500">{{ form.treasury_challans.length }} records</span>
                        </div>
                        <div class="overflow-x-auto">
                            <table class="w-full text-left border-collapse">
                                <thead>
                                    <tr class="border-b border-slate-200 bg-slate-50/70 text-[11px] font-semibold uppercase tracking-wider text-slate-500">
                                        <th class="py-2.5 px-4">Period / Date</th>
                                        <th class="py-2.5 px-3">Challan &amp; Code</th>
                                        <th class="py-2.5 px-3 text-right">Amount</th>
                                        <th class="py-2.5 px-3 text-center">Status</th>
                                        <th class="py-2.5 px-4 text-right">Action</th>
                                    </tr>
                                </thead>
                                <tbody class="divide-y divide-slate-100 text-xs">
                                    <tr v-if="form.treasury_challans.length === 0">
                                        <td colspan="5" class="py-10 px-4 text-center text-slate-500">
                                            No Treasury Challans recorded yet. Log your first A-Challan receipt on the left.
                                        </td>
                                    </tr>
                                    <tr v-for="ch in form.treasury_challans" :key="ch.id" class="hover:bg-slate-50/70">
                                        <td class="py-3 px-4 whitespace-nowrap">
                                            <div class="font-mono font-semibold text-slate-900">{{ ch.tax_period }}</div>
                                            <div class="text-[11px] font-mono text-slate-400">{{ ch.deposit_date }}</div>
                                        </td>
                                        <td class="py-3 px-3">
                                            <div class="font-mono font-semibold text-slate-900">#{{ ch.challan_no }}</div>
                                            <div class="text-[11px] text-slate-500 truncate max-w-[220px]">{{ ch.economic_code }}</div>
                                            <div class="text-[11px] text-slate-400 truncate max-w-[220px]">{{ ch.bank_name }}</div>
                                        </td>
                                        <td class="py-3 px-3 text-right font-mono tabular-nums font-semibold text-slate-900 whitespace-nowrap">
                                            {{ formatCurrency(ch.amount) }}
                                        </td>
                                        <td class="py-3 px-3 text-center whitespace-nowrap">
                                            <span
                                                class="inline-flex items-center gap-1 text-[11px] font-medium"
                                                :class="ch.status === 'pending' ? 'text-amber-700' : 'text-emerald-700'"
                                            >
                                                <span
                                                    class="w-1.5 h-1.5 rounded-full"
                                                    :class="ch.status === 'pending' ? 'bg-amber-500' : 'bg-emerald-600'"
                                                ></span>
                                                {{ ch.status === 'pending' ? 'Pending' : 'Verified' }}
                                            </span>
                                        </td>
                                        <td class="py-3 px-4 text-right">
                                            <button
                                                type="button"
                                                @click="deletingChallan = ch"
                                                class="text-[11px] font-semibold text-rose-600 hover:text-rose-800 cursor-pointer"
                                            >
                                                Delete
                                            </button>
                                        </td>
                                    </tr>
                                </tbody>
                            </table>
                        </div>
                    </div>
                </div>
            </div>
        </div>

        <!-- Delete Treasury Challan Confirmation Modal -->
        <ConfirmationModal
            :show="Boolean(deletingChallan)"
            title="Delete Treasury Challan"
            :message="deletingChallan ? `Remove Treasury Challan #${deletingChallan.challan_no} (${formatCurrency(deletingChallan.amount)}) from your compliance ledger?` : ''"
            confirm-text="Delete Challan"
            :processing="isDeletingChallan"
            @close="deletingChallan = null"
            @confirm="confirmDeleteChallan"
        />
    </AppLayout>
</template>
