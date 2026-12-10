<script setup>
import { ref, computed, watch, nextTick } from 'vue';
import { Head, useForm, router } from '@inertiajs/vue3';
import AppLayout from '@/Layouts/AppLayout.vue';
import Modal from '@/Components/Modal.vue';
import CurrencyDisplay from '@/Components/CurrencyDisplay.vue';
import Pagination from '@/Components/Pagination.vue';
import ActionDropdown from '@/Components/ActionDropdown.vue';

const props = defineProps({
    page_title: String,
    customers: Object,
    metrics: Object,
    filters: Object,
    canManageLoyalty: {
        type: Boolean,
        default: true,
    },
    loyaltyConfig: {
        type: Object,
        default: () => ({ enabled: true, taka_per_point: 100, min_redeem_points: 400, taka_per_redeem_point: 1 }),
    },
});

const loyaltyEnabled = computed(() => props.loyaltyConfig?.enabled !== false);
const minRedeemPoints = computed(() => Number(props.loyaltyConfig?.min_redeem_points || 400));
const takaPerPoint = computed(() => Number(props.loyaltyConfig?.taka_per_point || 100));
const takaPerRedeemPoint = computed(() => Number(props.loyaltyConfig?.taka_per_redeem_point || 1));

const search = ref(props.filters?.search || '');
const stageFilter = ref(props.filters?.stage || '');

let filterTimeout = null;
watch([search, stageFilter], () => {
    clearTimeout(filterTimeout);
    filterTimeout = setTimeout(() => {
        router.get(
            route('crm.index'),
            { search: search.value, stage: stageFilter.value },
            { preserveState: true, replace: true }
        );
    }, 250);
});

function clearFilters() {
    search.value = '';
    stageFilter.value = '';
}

const isCreateModalOpen = ref(false);
const editingCustomer = ref(null);
const crmFormRef = ref(null);
const noteFormRef = ref(null);
const redeemFormRef = ref(null);
const phoneClientError = ref('');

function sanitizePhone11(raw) {
    return String(raw || '').replace(/\D/g, '').slice(0, 11);
}

function onPhoneInput(e) {
    const digits = sanitizePhone11(e.target.value);
    form.phone = digits;
    e.target.value = digits;
    if (digits.length === 11) {
        phoneClientError.value = '';
        form.clearErrors('phone');
    } else if (digits.length > 0) {
        phoneClientError.value = `Phone number must be exactly 11 digits (${digits.length}/11).`;
    } else {
        phoneClientError.value = '';
    }
}

function handleFormEnter(e, formEl) {
    const target = e.target;
    if (!target || !formEl) return;

    // Allow Shift+Enter for multiline text inside textarea
    if (target.tagName === 'TEXTAREA' && e.shiftKey) return;

    // Let Enter submit when already focused on the submit button
    if (target.tagName === 'BUTTON' && target.type === 'submit') return;

    if (['INPUT', 'SELECT', 'TEXTAREA'].includes(target.tagName)) {
        e.preventDefault();
        const selector =
            'input:not([type="hidden"]):not([disabled]), select:not([disabled]), textarea:not([disabled]), button[type="submit"]:not([disabled])';
        const focusables = Array.from(formEl.querySelectorAll(selector)).filter(
            (el) => el.offsetParent !== null
        );
        const currentIndex = focusables.indexOf(target);
        if (currentIndex >= 0 && currentIndex < focusables.length - 1) {
            const nextEl = focusables[currentIndex + 1];
            nextEl.focus();
            if (nextEl.tagName === 'INPUT' && !['checkbox', 'radio'].includes(nextEl.type)) {
                nextEl.select();
            }
        }
    }
}

function focusFirstCrmInput() {
    nextTick(() => {
        setTimeout(() => {
            const firstInput = crmFormRef.value?.querySelector('[data-first-field="true"]');
            if (firstInput) firstInput.focus();
        }, 60);
    });
}

const form = useForm({
    name: '',
    company_name: '',
    phone: '',
    email: '',
    address: '',
    stage: 'lead',
    segment: 'B2B Corporate',
    opening_balance: 0,
    notes: '',
});

function openCreateModal() {
    editingCustomer.value = null;
    form.reset();
    form.clearErrors();
    phoneClientError.value = '';
    form.stage = 'lead';
    form.segment = 'B2B Corporate';
    form.opening_balance = 0;
    isCreateModalOpen.value = true;
    focusFirstCrmInput();
}

function openEditModal(customer) {
    editingCustomer.value = customer;
    form.name = customer.name || '';
    form.company_name = customer.company_name || '';
    form.phone = sanitizePhone11(customer.phone || '');
    form.email = customer.email || '';
    form.address = customer.address || '';
    form.stage = customer.stage || 'active';
    form.segment = customer.segment || 'B2B Corporate';
    form.opening_balance = customer.opening_balance || 0;
    form.notes = customer.notes || '';
    form.clearErrors();
    phoneClientError.value = '';
    isCreateModalOpen.value = true;
    focusFirstCrmInput();
}

function submitCustomer() {
    const cleanPhone = sanitizePhone11(form.phone);
    form.phone = cleanPhone;
    const isWalkInDefault = Boolean(editingCustomer.value?.is_default);
    if ((!isWalkInDefault || cleanPhone.length > 0) && cleanPhone.length !== 11) {
        phoneClientError.value = 'Phone number must be exactly 11 digits (e.g., 01712345678).';
        const phoneInput = crmFormRef.value?.querySelector('input[data-phone-field="true"]');
        if (phoneInput) phoneInput.focus();
        return;
    }
    phoneClientError.value = '';

    if (editingCustomer.value) {
        form.put(route('crm.update', editingCustomer.value.id), {
            preserveScroll: true,
            onSuccess: () => {
                isCreateModalOpen.value = false;
                editingCustomer.value = null;
            },
        });
    } else {
        form.post(route('crm.store'), {
            preserveScroll: true,
            onSuccess: () => {
                isCreateModalOpen.value = false;
                form.reset();
            },
        });
    }
}

const noteCustomer = ref(null);
const noteForm = useForm({
    stage: 'active',
    notes: '',
});

function openNoteModal(customer) {
    noteCustomer.value = customer;
    noteForm.stage = customer.stage || 'active';
    noteForm.notes = customer.notes || '';
    noteForm.clearErrors();
}

function submitNote() {
    if (!noteCustomer.value) return;
    noteForm.post(route('crm.note', noteCustomer.value.id), {
        preserveScroll: true,
        onSuccess: () => {
            noteCustomer.value = null;
        },
    });
}

// Redeem Loyalty Points Modal
const redeemCustomer = ref(null);
const redeemForm = useForm({
    points: 400,
    redeem_mode: 'due_adjustment',
    note: '',
});

function openRedeemModal(customer) {
    redeemCustomer.value = customer;
    const avail = Number(customer?.loyalty_points || 0);
    const minPts = minRedeemPoints.value;
    redeemForm.points = Math.max(minPts, avail >= minPts ? minPts : avail);
    redeemForm.redeem_mode = Number(customer?.total_due || 0) > 0 ? 'due_adjustment' : 'cash_voucher';
    redeemForm.note = '';
    redeemForm.clearErrors();
}

function submitRedeem() {
    if (!redeemCustomer.value) return;
    redeemForm.post(route('crm.redeem', redeemCustomer.value.id), {
        preserveScroll: true,
        onSuccess: () => {
            redeemCustomer.value = null;
        },
    });
}

// Separate Loyalty Points Rule Settings Modal
const isLoyaltySettingsOpen = ref(false);
const loyaltyFormRef = ref(null);
const loyaltyForm = useForm({
    enabled: true,
    taka_per_point: 100,
    min_redeem_points: 400,
    taka_per_redeem_point: 1,
});

function openLoyaltySettingsModal() {
    loyaltyForm.enabled = loyaltyEnabled.value;
    loyaltyForm.taka_per_point = takaPerPoint.value;
    loyaltyForm.min_redeem_points = minRedeemPoints.value;
    loyaltyForm.taka_per_redeem_point = takaPerRedeemPoint.value;
    loyaltyForm.clearErrors();
    isLoyaltySettingsOpen.value = true;
}

function submitLoyaltySettings() {
    loyaltyForm.post(route('crm.loyalty.update'), {
        preserveScroll: true,
        onSuccess: () => {
            isLoyaltySettingsOpen.value = false;
        },
    });
}

function stageBadge(stage) {
    switch (stage) {
        case 'vip':
            return 'bg-amber-50 text-amber-700 border-amber-200';
        case 'active':
            return 'bg-emerald-50 text-emerald-700 border-emerald-200';
        case 'lead':
            return 'bg-indigo-50 text-indigo-700 border-indigo-200';
        case 'walk_in':
        default:
            return 'bg-slate-100 text-slate-600 border-slate-200';
    }
}

function stageLabel(stage) {
    switch (stage) {
        case 'vip':
            return 'VIP Account';
        case 'active':
            return 'Active Client';
        case 'lead':
            return 'Lead / Prospect';
        case 'walk_in':
            return 'Walk-in';
        default:
            return stage || 'Active';
    }
}
</script>

<template>
    <AppLayout title="CRM & Customer Pipeline">
        <Head title="CRM & Customer Pipeline" />

        <template #header>
            <div class="flex items-center justify-between w-full">
                <div>
                    <h2 class="text-xl font-bold text-slate-900 tracking-tight">Customer Directory &amp; CRM</h2>
                    <p class="text-xs text-slate-500 hidden sm:block">Manage leads, VIP accounts, follow-up notes, and customer lifetime value</p>
                </div>
            </div>
        </template>

        <div class="space-y-6">
            <!-- Metrics -->
            <div class="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-6 gap-4">
                <div class="bg-white p-5 rounded-2xl border border-slate-200/80 shadow-xs">
                    <span class="text-xs font-bold uppercase tracking-wider text-slate-400">Total Contacts</span>
                    <div class="text-2xl font-black text-slate-900 mt-2">{{ metrics?.total_customers || 0 }}</div>
                </div>
                <div class="bg-white p-5 rounded-2xl border border-slate-200/80 shadow-xs">
                    <span class="text-xs font-bold uppercase tracking-wider text-slate-400">VIP Accounts</span>
                    <div class="text-2xl font-black text-amber-600 mt-2">{{ metrics?.vip_accounts || 0 }}</div>
                </div>
                <div class="bg-white p-5 rounded-2xl border border-slate-200/80 shadow-xs">
                    <span class="text-xs font-bold uppercase tracking-wider text-slate-400">Leads / Prospects</span>
                    <div class="text-2xl font-black text-indigo-600 mt-2">{{ metrics?.leads_prospects || 0 }}</div>
                </div>
                <div class="bg-white p-5 rounded-2xl border border-slate-200/80 shadow-xs">
                    <span class="text-xs font-bold uppercase tracking-wider text-slate-400">Lifetime Value</span>
                    <div class="text-2xl font-black text-emerald-600 mt-2">
                        <CurrencyDisplay :amount="metrics?.total_lifetime_value || 0" />
                    </div>
                </div>
                <div class="bg-white p-5 rounded-2xl border border-slate-200/80 shadow-xs">
                    <span class="text-xs font-bold uppercase tracking-wider text-slate-400">Total Receivables</span>
                    <div class="text-2xl font-black text-rose-600 mt-2">
                        <CurrencyDisplay :amount="metrics?.total_receivables || 0" />
                    </div>
                </div>
                <div class="bg-white p-5 rounded-2xl border border-violet-200/80 shadow-xs">
                    <div class="flex items-center justify-between gap-1">
                        <span class="text-xs font-bold uppercase tracking-wider text-violet-500">Loyalty Points</span>
                        <button
                            v-if="canManageLoyalty"
                            type="button"
                            @click="openLoyaltySettingsModal"
                            class="text-[10px] font-bold text-violet-600 hover:text-violet-800 underline cursor-pointer"
                        >
                            Edit Rule
                        </button>
                    </div>
                    <div class="text-2xl font-black text-violet-700 mt-2">{{ (metrics?.total_loyalty_points || 0).toLocaleString() }} <span class="text-xs font-bold">pts</span></div>
                    <div class="text-[10px] text-slate-500 mt-0.5">
                        <template v-if="loyaltyEnabled">
                            ৳{{ takaPerPoint }}=1 pt • {{ metrics?.redeemable_customers || 0 }} ready ({{ minRedeemPoints }}+)
                        </template>
                        <span v-else class="text-amber-600 font-semibold">Program Paused</span>
                    </div>
                </div>
            </div>

            <!-- Filter & Action Toolbar -->
            <div class="flex flex-col md:flex-row md:items-center justify-between gap-3 p-4 bg-white rounded-2xl border border-slate-200/80 shadow-xs">
                <div class="flex flex-col sm:flex-row sm:items-center gap-2.5 flex-1">
                    <div class="relative flex-1 max-w-sm">
                        <input
                            v-model="search"
                            type="text"
                            placeholder="Search name, company, phone or email..."
                            class="w-full text-xs pl-9 pr-3 py-2 bg-slate-50 border border-slate-200 rounded-xl focus:bg-white focus:border-indigo-500 placeholder:text-slate-400"
                        />
                        <svg class="w-4 h-4 text-slate-400 absolute left-3 top-2.5" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                            <path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M21 21l-6-6m2-5a7 7 0 11-14 0 7 7 0 0114 0z" />
                        </svg>
                    </div>

                    <select
                        v-model="stageFilter"
                        class="text-xs px-3 py-2 bg-slate-50 border border-slate-200 rounded-xl focus:bg-white focus:border-indigo-500"
                    >
                        <option value="">All Pipeline Stages</option>
                        <option value="lead">Lead / Prospect</option>
                        <option value="active">Active Client</option>
                        <option value="vip">VIP Account</option>
                        <option value="walk_in">Walk-in</option>
                    </select>

                    <button
                        v-if="search || stageFilter"
                        type="button"
                        @click="clearFilters"
                        class="text-xs font-semibold text-slate-500 hover:text-slate-800 px-2.5 py-2 cursor-pointer"
                    >
                        Clear
                    </button>
                </div>

                <div class="flex flex-wrap items-center gap-2 shrink-0">
                    <button
                        v-if="canManageLoyalty"
                        type="button"
                        @click="openLoyaltySettingsModal"
                        class="inline-flex items-center justify-center gap-1.5 px-3.5 py-2 bg-violet-50 hover:bg-violet-100 text-violet-700 border border-violet-200 text-xs font-bold rounded-xl shadow-2xs transition cursor-pointer shrink-0"
                    >
                        <svg class="w-4 h-4" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                            <path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M12 8c-1.657 0-3 .895-3 2s1.343 2 3 2 3 .895 3 2-1.343 2-3 2m0-8c1.11 0 2.08.402 2.599 1M12 8V7m0 1v8m0 0v1m0-1c-1.11 0-2.08-.402-2.599-1M21 12a9 9 0 11-18 0 9 9 0 0118 0z" />
                        </svg>
                        <span>Loyalty Points Rule</span>
                    </button>

                    <button
                        type="button"
                        @click="openCreateModal"
                        class="inline-flex items-center justify-center gap-2 px-4 py-2 bg-indigo-600 hover:bg-indigo-700 text-white text-xs font-bold rounded-xl shadow-xs transition cursor-pointer shrink-0"
                    >
                        <svg class="w-4 h-4" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                            <path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M12 4v16m8-8H4" />
                        </svg>
                        <span>New CRM Contact</span>
                    </button>
                </div>
            </div>

            <!-- Customers Table -->
            <div class="bg-white rounded-2xl border border-slate-200/80 shadow-xs overflow-hidden">
                <div class="overflow-x-auto custom-scrollbar">
                    <table class="w-full text-left border-collapse text-xs min-w-[780px]">
                        <thead>
                            <tr class="bg-slate-50/80 border-b border-slate-200/80 text-[11px] font-bold uppercase tracking-wider text-slate-500">
                                <th class="py-3 px-4 whitespace-nowrap">Contact / Company</th>
                                <th class="py-3 px-4 whitespace-nowrap">Phone &amp; Email</th>
                                <th class="py-3 px-4 whitespace-nowrap">Stage &amp; Segment</th>
                                <th class="py-3 px-4 text-center whitespace-nowrap">Orders</th>
                                <th class="py-3 px-4 text-right whitespace-nowrap">Lifetime Spent</th>
                                <th class="py-3 px-4 text-right whitespace-nowrap">Loyalty Points</th>
                                <th class="py-3 px-4 text-right whitespace-nowrap">Outstanding Due</th>
                                <th class="py-3 px-4 whitespace-nowrap">Follow-up Notes</th>
                                <th class="py-3 px-4 text-right whitespace-nowrap">Actions</th>
                            </tr>
                        </thead>
                        <tbody class="divide-y divide-slate-100">
                            <tr v-for="c in customers.data" :key="c.id" class="hover:bg-slate-50/60 transition-colors">
                                <td class="py-3 px-4 whitespace-nowrap">
                                    <div class="font-bold text-slate-900">{{ c.name }}</div>
                                    <div v-if="c.company_name" class="text-[11px] text-slate-500">{{ c.company_name }}</div>
                                </td>
                                <td class="py-3 px-4 whitespace-nowrap">
                                    <div class="font-mono text-slate-700">{{ c.phone || '—' }}</div>
                                    <div class="text-[11px] text-slate-400">{{ c.email || '—' }}</div>
                                </td>
                                <td class="py-3 px-4 whitespace-nowrap">
                                    <span
                                        class="inline-flex items-center px-2 py-0.5 rounded-full text-[10px] font-bold border"
                                        :class="stageBadge(c.stage)"
                                    >
                                        {{ stageLabel(c.stage) }}
                                    </span>
                                    <div class="text-[10px] text-slate-400 mt-0.5 font-medium">{{ c.segment || 'Retail' }}</div>
                                </td>
                                <td class="py-3 px-4 text-center font-mono font-bold text-slate-700 whitespace-nowrap">
                                    {{ c.orders_count }}
                                </td>
                                <td class="py-3 px-4 text-right font-mono font-bold text-emerald-700 whitespace-nowrap">
                                    <CurrencyDisplay :amount="c.total_spent" />
                                </td>
                                <td class="py-3 px-4 text-right whitespace-nowrap">
                                    <div class="inline-flex flex-col items-end gap-1">
                                        <div class="flex items-center gap-1.5">
                                            <span class="font-mono font-extrabold text-violet-700">{{ (c.loyalty_points || 0).toLocaleString() }} pts</span>
                                            <button
                                                v-if="c.can_redeem_points"
                                                type="button"
                                                @click="openRedeemModal(c)"
                                                class="px-2 py-0.5 rounded-md bg-violet-600 hover:bg-violet-700 text-white text-[10px] font-bold transition cursor-pointer"
                                            >
                                                Redeem
                                            </button>
                                        </div>
                                        <div class="w-24 h-1.5 bg-slate-100 rounded-full overflow-hidden">
                                            <div
                                                class="h-full rounded-full transition-all"
                                                :class="c.can_redeem_points ? 'bg-emerald-500' : 'bg-violet-400'"
                                                :style="{ width: `${Math.min(100, Math.round(((c.loyalty_points || 0) / minRedeemPoints) * 100))}%` }"
                                            ></div>
                                        </div>
                                        <span class="text-[10px] font-medium" :class="c.can_redeem_points ? 'text-emerald-600 font-bold' : 'text-slate-400'">
                                            {{ c.can_redeem_points ? 'Eligible to redeem' : `${c.points_needed_to_redeem} pts to redeem` }}
                                        </span>
                                    </div>
                                </td>
                                <td class="py-3 px-4 text-right font-mono font-bold whitespace-nowrap" :class="c.total_due > 0 ? 'text-rose-600' : 'text-slate-400'">
                                    <CurrencyDisplay :amount="c.total_due" />
                                </td>
                                <td class="py-3 px-4 max-w-[220px] truncate text-slate-500" :title="c.notes || 'No interaction notes yet'">
                                    {{ c.notes || 'No notes recorded' }}
                                </td>
                                <td class="py-3 px-4 text-right whitespace-nowrap">
                                    <div class="flex items-center justify-end">
                                        <ActionDropdown align="right">
                                            <button
                                                v-if="c.can_redeem_points"
                                                type="button"
                                                @click="openRedeemModal(c)"
                                                class="w-full flex items-center gap-2 px-3 py-2 text-left text-xs text-violet-700 hover:bg-violet-50 font-bold transition"
                                            >
                                                <span>Redeem Loyalty Points ({{ c.loyalty_points }} pts)</span>
                                            </button>
                                            <button
                                                type="button"
                                                @click="openNoteModal(c)"
                                                class="w-full flex items-center gap-2 px-3 py-2 text-left text-xs text-indigo-700 hover:bg-indigo-50 font-semibold transition"
                                            >
                                                <span>Log Follow-up Note</span>
                                            </button>
                                            <button
                                                type="button"
                                                @click="openEditModal(c)"
                                                class="w-full flex items-center gap-2 px-3 py-2 text-left text-xs text-slate-700 hover:bg-slate-50 font-medium transition"
                                            >
                                                <span>Edit Contact Details</span>
                                            </button>
                                        </ActionDropdown>
                                    </div>
                                </td>
                            </tr>
                            <tr v-if="!customers.data || customers.data.length === 0">
                                <td colspan="9" class="py-12 text-center text-slate-400 text-xs">
                                    No CRM contacts match your current filters.
                                </td>
                            </tr>
                        </tbody>
                    </table>
                </div>

                <div v-if="customers.links && customers.links.length > 3" class="p-4 border-t border-slate-100">
                    <Pagination :links="customers.links" />
                </div>
            </div>
        </div>

        <!-- Create / Edit Contact Modal -->
        <Modal :show="isCreateModalOpen" @close="isCreateModalOpen = false" max-width="lg">
            <div class="p-5 sm:p-6 space-y-4">
                <div class="flex items-center justify-between pb-3 border-b border-slate-100">
                    <h3 class="text-base font-bold text-slate-900">
                        {{ editingCustomer ? `Edit Contact: ${editingCustomer.name}` : 'Add CRM Contact' }}
                    </h3>
                    <button type="button" @click="isCreateModalOpen = false" class="text-slate-400 hover:text-slate-600 text-lg leading-none cursor-pointer">&times;</button>
                </div>

                <form ref="crmFormRef" @submit.prevent="submitCustomer" @keydown.enter="handleFormEnter($event, crmFormRef)" class="space-y-3.5 text-xs">
                    <div class="grid grid-cols-1 sm:grid-cols-2 gap-3">
                        <div>
                            <label class="block font-semibold text-slate-700 mb-1">Contact Name *</label>
                            <input v-model="form.name" data-first-field="true" type="text" required class="w-full text-xs px-3 py-2 bg-slate-50 border border-slate-200 rounded-xl focus:bg-white focus:border-indigo-500" />
                        </div>
                        <div>
                            <label class="block font-semibold text-slate-700 mb-1">Company / Organization</label>
                            <input v-model="form.company_name" type="text" class="w-full text-xs px-3 py-2 bg-slate-50 border border-slate-200 rounded-xl focus:bg-white focus:border-indigo-500" />
                        </div>
                    </div>

                    <div class="grid grid-cols-1 sm:grid-cols-2 gap-3">
                        <div>
                            <div class="flex items-center justify-between mb-1">
                                <label class="block font-semibold text-slate-700">Phone (11 Digits) *</label>
                                <span
                                    class="text-[10px] font-mono font-bold px-1.5 py-0.5 rounded"
                                    :class="(form.phone || '').length === 11 ? 'bg-emerald-50 text-emerald-700' : 'bg-slate-100 text-slate-500'"
                                >
                                    {{ (form.phone || '').length }}/11
                                </span>
                            </div>
                            <input
                                :value="form.phone"
                                @input="onPhoneInput"
                                data-phone-field="true"
                                type="tel"
                                inputmode="numeric"
                                maxlength="11"
                                minlength="11"
                                pattern="\d{11}"
                                :required="!editingCustomer?.is_default"
                                placeholder="01712345678"
                                class="w-full text-xs px-3 py-2 bg-slate-50 border rounded-xl font-mono focus:bg-white focus:border-indigo-500"
                                :class="phoneClientError || form.errors.phone ? 'border-rose-400 bg-rose-50/30' : 'border-slate-200'"
                            />
                            <p v-if="phoneClientError || form.errors.phone" class="text-[11px] text-rose-600 font-medium mt-1">
                                {{ phoneClientError || form.errors.phone }}
                            </p>
                        </div>
                        <div>
                            <label class="block font-semibold text-slate-700 mb-1">Email</label>
                            <input v-model="form.email" type="email" class="w-full text-xs px-3 py-2 bg-slate-50 border border-slate-200 rounded-xl focus:bg-white focus:border-indigo-500" />
                        </div>
                    </div>

                    <div class="grid grid-cols-1 sm:grid-cols-2 gap-3">
                        <div>
                            <label class="block font-semibold text-slate-700 mb-1">Pipeline Stage</label>
                            <select v-model="form.stage" class="w-full text-xs px-3 py-2 bg-slate-50 border border-slate-200 rounded-xl focus:bg-white focus:border-indigo-500">
                                <option value="lead">Lead / Prospect</option>
                                <option value="active">Active Client</option>
                                <option value="vip">VIP Account</option>
                                <option value="walk_in">Walk-in</option>
                            </select>
                        </div>
                        <div>
                            <label class="block font-semibold text-slate-700 mb-1">Segment</label>
                            <input v-model="form.segment" type="text" class="w-full text-xs px-3 py-2 bg-slate-50 border border-slate-200 rounded-xl focus:bg-white focus:border-indigo-500" />
                        </div>
                    </div>

                    <div>
                        <label class="block font-semibold text-slate-700 mb-1">Address</label>
                        <input v-model="form.address" type="text" class="w-full text-xs px-3 py-2 bg-slate-50 border border-slate-200 rounded-xl focus:bg-white focus:border-indigo-500" />
                    </div>

                    <div>
                        <label class="block font-semibold text-slate-700 mb-1">Notes</label>
                        <textarea v-model="form.notes" rows="2" class="w-full text-xs px-3 py-2 bg-slate-50 border border-slate-200 rounded-xl focus:bg-white focus:border-indigo-500"></textarea>
                    </div>

                    <div class="flex flex-col-reverse sm:flex-row sm:items-center justify-between gap-2 pt-3 border-t border-slate-100">
                        <span class="text-[11px] text-slate-400">Tip: Press <kbd class="px-1.5 py-0.5 bg-slate-100 border border-slate-200 rounded text-[10px] font-mono text-slate-600">Enter</kbd> to move to next field</span>
                        <div class="flex justify-end gap-2">
                            <button type="button" @click="isCreateModalOpen = false" class="px-4 py-2 text-slate-600 hover:bg-slate-100 rounded-xl font-semibold cursor-pointer">Cancel</button>
                            <button type="submit" :disabled="form.processing" class="px-5 py-2 bg-indigo-600 hover:bg-indigo-700 text-white rounded-xl font-bold shadow-xs cursor-pointer disabled:opacity-50">
                                {{ editingCustomer ? 'Save Changes' : 'Create Contact' }}
                            </button>
                        </div>
                    </div>
                </form>
            </div>
        </Modal>

        <!-- Follow-up Note Modal -->
        <Modal :show="!!noteCustomer" @close="noteCustomer = null" max-width="md">
            <div class="p-5 sm:p-6 space-y-4">
                <div class="flex items-center justify-between pb-3 border-b border-slate-100">
                    <h3 class="text-base font-bold text-slate-900">
                        Follow-up Note: {{ noteCustomer?.name }}
                    </h3>
                    <button type="button" @click="noteCustomer = null" class="text-slate-400 hover:text-slate-600 text-lg leading-none cursor-pointer">&times;</button>
                </div>

                <form ref="noteFormRef" @submit.prevent="submitNote" @keydown.enter="handleFormEnter($event, noteFormRef)" class="space-y-3.5 text-xs">
                    <div>
                        <label class="block font-semibold text-slate-700 mb-1">Pipeline Stage</label>
                        <select v-model="noteForm.stage" class="w-full text-xs px-3 py-2 bg-slate-50 border border-slate-200 rounded-xl">
                            <option value="lead">Lead / Prospect</option>
                            <option value="active">Active Client</option>
                            <option value="vip">VIP Account</option>
                            <option value="walk_in">Walk-in</option>
                        </select>
                    </div>
                    <div>
                        <label class="block font-semibold text-slate-700 mb-1">Interaction / Call Notes</label>
                        <textarea v-model="noteForm.notes" rows="4" required class="w-full text-xs px-3 py-2 bg-slate-50 border border-slate-200 rounded-xl"></textarea>
                    </div>
                    <div class="flex justify-end gap-2 pt-3 border-t border-slate-100">
                        <button type="button" @click="noteCustomer = null" class="px-4 py-2 text-slate-600 hover:bg-slate-100 rounded-xl font-semibold cursor-pointer">Cancel</button>
                        <button type="submit" :disabled="noteForm.processing" class="px-5 py-2 bg-indigo-600 hover:bg-indigo-700 text-white rounded-xl font-bold shadow-xs cursor-pointer disabled:opacity-50">
                            Save Note
                        </button>
                    </div>
                </form>
            </div>
        </Modal>

        <!-- Redeem Loyalty Points Modal -->
        <Modal :show="!!redeemCustomer" @close="redeemCustomer = null" max-width="md">
            <div class="p-5 sm:p-6 space-y-4">
                <div class="flex items-center justify-between pb-3 border-b border-slate-100">
                    <div>
                        <h3 class="text-base font-bold text-slate-900">Redeem Loyalty Points</h3>
                        <p class="text-xs text-slate-500 mt-0.5">{{ redeemCustomer?.name }} ({{ redeemCustomer?.phone || 'No phone' }})</p>
                    </div>
                    <button type="button" @click="redeemCustomer = null" class="text-slate-400 hover:text-slate-600 text-lg leading-none cursor-pointer">&times;</button>
                </div>

                <div class="grid grid-cols-2 gap-3 text-xs">
                    <div class="p-3 rounded-xl bg-violet-50 border border-violet-200/70">
                        <div class="text-[10px] font-bold uppercase text-violet-600">Available Balance</div>
                        <div class="text-lg font-black text-violet-800 mt-0.5 font-mono">
                            {{ (redeemCustomer?.loyalty_points || 0).toLocaleString() }} pts
                        </div>
                    </div>
                    <div class="p-3 rounded-xl bg-emerald-50 border border-emerald-200/70">
                        <div class="text-[10px] font-bold uppercase text-emerald-600">Redeem Value</div>
                        <div class="text-lg font-black text-emerald-700 mt-0.5 font-mono">
                            <CurrencyDisplay :amount="(Number(redeemForm.points) || 0) * takaPerRedeemPoint" />
                        </div>
                    </div>
                </div>

                <form ref="redeemFormRef" @submit.prevent="submitRedeem" @keydown.enter="handleFormEnter($event, redeemFormRef)" class="space-y-3.5 text-xs">
                    <div>
                        <label class="block font-semibold text-slate-700 mb-1">
                            Points to Redeem * (Minimum {{ minRedeemPoints }} pts)
                        </label>
                        <input
                            v-model.number="redeemForm.points"
                            type="number"
                            :min="minRedeemPoints"
                            :max="redeemCustomer?.loyalty_points || minRedeemPoints"
                            step="1"
                            required
                            class="w-full text-xs px-3 py-2 bg-slate-50 border border-slate-200 rounded-xl font-mono font-bold focus:bg-white focus:border-violet-500"
                        />
                        <p v-if="redeemForm.errors.points" class="text-[11px] text-rose-600 mt-1">{{ redeemForm.errors.points }}</p>
                    </div>

                    <div>
                        <label class="block font-semibold text-slate-700 mb-1">Redemption Method</label>
                        <select v-model="redeemForm.redeem_mode" class="w-full text-xs px-3 py-2 bg-slate-50 border border-slate-200 rounded-xl focus:bg-white focus:border-violet-500">
                            <option value="due_adjustment">Adjust Against Customer Outstanding Due</option>
                            <option value="cash_voucher">Issue Discount / Cash Voucher</option>
                        </select>
                    </div>

                    <div>
                        <label class="block font-semibold text-slate-700 mb-1">Remarks / Note (Optional)</label>
                        <input v-model="redeemForm.note" type="text" placeholder="e.g., Redeemed 400 pts for discount" class="w-full text-xs px-3 py-2 bg-slate-50 border border-slate-200 rounded-xl focus:bg-white focus:border-violet-500" />
                    </div>

                    <div class="flex justify-end gap-2 pt-3 border-t border-slate-100">
                        <button type="button" @click="redeemCustomer = null" class="px-4 py-2 text-slate-600 hover:bg-slate-100 rounded-xl font-semibold cursor-pointer">Cancel</button>
                        <button
                            type="submit"
                            :disabled="redeemForm.processing || (redeemCustomer?.loyalty_points || 0) < minRedeemPoints || (Number(redeemForm.points) || 0) < minRedeemPoints || (Number(redeemForm.points) || 0) > (redeemCustomer?.loyalty_points || 0)"
                            class="px-5 py-2 bg-violet-600 hover:bg-violet-700 text-white rounded-xl font-bold shadow-xs cursor-pointer disabled:opacity-50"
                        >
                            {{ redeemForm.processing ? 'Redeeming...' : 'Confirm Redeem' }}
                        </button>
                    </div>
                </form>
            </div>
        </Modal>

        <!-- Loyalty Points Rule Settings Modal -->
        <Modal :show="isLoyaltySettingsOpen" @close="isLoyaltySettingsOpen = false" max-width="md">
            <div class="p-5 sm:p-6 space-y-4">
                <div class="flex items-center justify-between pb-3 border-b border-slate-100">
                    <div>
                        <h3 class="text-base font-bold text-slate-900">Loyalty Points Rule Settings</h3>
                        <p class="text-xs text-slate-500 mt-0.5">Customize how customers earn and redeem loyalty points</p>
                    </div>
                    <button type="button" @click="isLoyaltySettingsOpen = false" class="text-slate-400 hover:text-slate-600 text-lg leading-none cursor-pointer">&times;</button>
                </div>

                <form ref="loyaltyFormRef" @submit.prevent="submitLoyaltySettings" @keydown.enter="handleFormEnter($event, loyaltyFormRef)" class="space-y-4 text-xs">
                    <label class="flex items-center justify-between p-3 rounded-xl bg-slate-50 border border-slate-200 cursor-pointer">
                        <div>
                            <div class="font-bold text-slate-800">Enable Loyalty Points Program</div>
                            <div class="text-[11px] text-slate-500">Automatically award points on POS &amp; Sales purchases</div>
                        </div>
                        <input
                            type="checkbox"
                            v-model="loyaltyForm.enabled"
                            class="w-4 h-4 rounded border-slate-300 text-violet-600 focus:ring-violet-500"
                        />
                    </label>

                    <div>
                        <label class="block font-semibold text-slate-700 mb-1">Purchase Amount for 1 Point (৳) *</label>
                        <input
                            v-model.number="loyaltyForm.taka_per_point"
                            type="number"
                            min="1"
                            step="1"
                            required
                            class="w-full text-xs px-3 py-2 bg-slate-50 border border-slate-200 rounded-xl font-mono font-bold focus:bg-white focus:border-violet-500"
                        />
                        <p class="text-[11px] text-slate-400 mt-1">Example: 100 means every ৳100 purchase earns 1 loyalty point.</p>
                        <p v-if="loyaltyForm.errors.taka_per_point" class="text-[11px] text-rose-600 mt-1">{{ loyaltyForm.errors.taka_per_point }}</p>
                    </div>

                    <div class="grid grid-cols-1 sm:grid-cols-2 gap-3">
                        <div>
                            <label class="block font-semibold text-slate-700 mb-1">Minimum Points to Redeem *</label>
                            <input
                                v-model.number="loyaltyForm.min_redeem_points"
                                type="number"
                                min="1"
                                step="1"
                                required
                                class="w-full text-xs px-3 py-2 bg-slate-50 border border-slate-200 rounded-xl font-mono font-bold focus:bg-white focus:border-violet-500"
                            />
                            <p v-if="loyaltyForm.errors.min_redeem_points" class="text-[11px] text-rose-600 mt-1">{{ loyaltyForm.errors.min_redeem_points }}</p>
                        </div>
                        <div>
                            <label class="block font-semibold text-slate-700 mb-1">Value per 1 Point (৳) *</label>
                            <input
                                v-model.number="loyaltyForm.taka_per_redeem_point"
                                type="number"
                                min="0.1"
                                step="0.1"
                                required
                                class="w-full text-xs px-3 py-2 bg-slate-50 border border-slate-200 rounded-xl font-mono font-bold focus:bg-white focus:border-violet-500"
                            />
                            <p v-if="loyaltyForm.errors.taka_per_redeem_point" class="text-[11px] text-rose-600 mt-1">{{ loyaltyForm.errors.taka_per_redeem_point }}</p>
                        </div>
                    </div>

                    <!-- Live Rule Summary Preview -->
                    <div class="p-3 rounded-xl bg-violet-50 border border-violet-200/80 text-[11px] text-violet-900 space-y-1">
                        <div class="font-bold uppercase tracking-wider text-[10px] text-violet-600">Active Rule Preview</div>
                        <div v-if="loyaltyForm.enabled">
                            <strong>৳{{ loyaltyForm.taka_per_point || 0 }}</strong> purchase = <strong>1 pt</strong>
                            • Redeem from <strong>{{ loyaltyForm.min_redeem_points || 0 }} pts</strong>
                            (= <strong>৳{{ ((Number(loyaltyForm.min_redeem_points) || 0) * (Number(loyaltyForm.taka_per_redeem_point) || 0)).toLocaleString() }}</strong> discount)
                        </div>
                        <div v-else class="text-amber-700 font-semibold">
                            Loyalty points earning and redemption will be paused until re-enabled.
                        </div>
                    </div>

                    <div class="flex justify-end gap-2 pt-3 border-t border-slate-100">
                        <button type="button" @click="isLoyaltySettingsOpen = false" class="px-4 py-2 text-slate-600 hover:bg-slate-100 rounded-xl font-semibold cursor-pointer">Cancel</button>
                        <button
                            type="submit"
                            :disabled="loyaltyForm.processing"
                            class="px-5 py-2 bg-violet-600 hover:bg-violet-700 text-white rounded-xl font-bold shadow-xs cursor-pointer disabled:opacity-50"
                        >
                            {{ loyaltyForm.processing ? 'Saving...' : 'Save Loyalty Rule' }}
                        </button>
                    </div>
                </form>
            </div>
        </Modal>
    </AppLayout>
</template>
