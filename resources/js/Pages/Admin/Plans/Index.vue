<script setup>
import { ref, computed } from 'vue';
import { Head, useForm, router } from '@inertiajs/vue3';
import AppLayout from '@/Layouts/AppLayout.vue';
import Modal from '@/Components/Modal.vue';
import ConfirmationModal from '@/Components/ConfirmationModal.vue';
import CurrencyDisplay from '@/Components/CurrencyDisplay.vue';
import ActionDropdown from '@/Components/ActionDropdown.vue';

const FALLBACK_MODULES = [
    { key: 'pos', label: 'POS', description: 'Fast POS billing & thermal receipts' },
    { key: 'inventory', label: 'Inventory', description: 'Multi-warehouse stock, SKUs & hubs' },
    { key: 'sales_quotations', label: 'Sales & Quotations', description: 'Quotations, sales orders & returns' },
    { key: 'purchases', label: 'Purchases', description: 'Purchase orders & vendor ledger' },
    { key: 'accounting', label: 'Accounting', description: 'Accounts, journal, expenses & reports' },
    { key: 'hr_payroll', label: 'HR & Payroll', description: 'Employees & monthly payroll' },
    { key: 'crm', label: 'CRM', description: 'Customer pipeline, notes & dues' },
    { key: 'projects', label: 'Projects', description: 'Project costing & client billing' },
    { key: 'service_warranty', label: 'Service & Warranty', description: 'Repair workshop & serial warranties' },
];

const props = defineProps({
    page_title: String,
    plans: Array,
    metrics: Object,
    available_modules: {
        type: Array,
        default: () => [],
    },
});

const moduleCatalog = computed(() =>
    props.available_modules?.length ? props.available_modules : FALLBACK_MODULES
);

function buildModulesMap(defaultVal = true, source = null) {
    const map = {};
    for (const mod of moduleCatalog.value) {
        if (source && typeof source === 'object' && Object.prototype.hasOwnProperty.call(source, mod.key)) {
            map[mod.key] = Boolean(source[mod.key]);
        } else {
            map[mod.key] = Boolean(defaultVal);
        }
    }
    return map;
}

const isModalOpen = ref(false);
const editingPlan = ref(null);

const form = useForm({
    name: '',
    slug: '',
    description: '',
    price_bdt: 0,
    annual_price_bdt: 0,
    max_products: 500,
    max_warehouses: 1,
    max_users: 3,
    max_quotations: -1,
    max_sales_orders: -1,
    max_purchase_orders: -1,
    max_projects: -1,
    max_employees: -1,
    modules: buildModulesMap(true),
    is_active: true,
    sort_order: 1,
});

function openCreateModal() {
    editingPlan.value = null;
    form.reset();
    form.clearErrors();
    form.is_active = true;
    form.max_products = 500;
    form.max_warehouses = 1;
    form.max_users = 3;
    form.max_quotations = -1;
    form.max_sales_orders = -1;
    form.max_purchase_orders = -1;
    form.max_projects = -1;
    form.max_employees = -1;
    form.modules = buildModulesMap(true);
    isModalOpen.value = true;
}

function openEditModal(plan) {
    editingPlan.value = plan;
    form.name = plan.name;
    form.slug = plan.slug;
    form.description = plan.description || '';
    form.price_bdt = plan.price_bdt;
    form.annual_price_bdt = plan.annual_price_bdt;
    form.max_products = plan.max_products;
    form.max_warehouses = plan.max_warehouses;
    form.max_users = plan.max_users;
    form.max_quotations = plan.max_quotations ?? -1;
    form.max_sales_orders = plan.max_sales_orders ?? -1;
    form.max_purchase_orders = plan.max_purchase_orders ?? -1;
    form.max_projects = plan.max_projects ?? -1;
    form.max_employees = plan.max_employees ?? -1;
    form.modules = buildModulesMap(true, plan.modules);
    form.is_active = Boolean(plan.is_active);
    form.sort_order = plan.sort_order;
    form.clearErrors();
    isModalOpen.value = true;
}

function setAllModules(enabled) {
    form.modules = buildModulesMap(enabled);
}

function toggleModule(key) {
    form.modules = {
        ...form.modules,
        [key]: !form.modules[key],
    };
}

function enabledModuleCount(plan) {
    return moduleCatalog.value.filter((mod) => plan.modules?.[mod.key] !== false).length;
}

function submit() {
    if (editingPlan.value) {
        form.put(route('admin.plans.update', editingPlan.value.id), {
            onSuccess: () => {
                isModalOpen.value = false;
                editingPlan.value = null;
            },
        });
    } else {
        form.post(route('admin.plans.store'), {
            onSuccess: () => {
                isModalOpen.value = false;
                form.reset();
            },
        });
    }
}

const deletingPlan = ref(null);
const isDeletingPlan = ref(false);

function deletePlan(plan) {
    deletingPlan.value = plan;
}

function executeDeletePlan() {
    if (!deletingPlan.value) return;
    isDeletingPlan.value = true;
    router.delete(route('admin.plans.destroy', deletingPlan.value.id), {
        preserveScroll: true,
        onFinish: () => {
            isDeletingPlan.value = false;
            deletingPlan.value = null;
        },
    });
}

function planLimits(plan) {
    return [
        { label: 'Products', value: plan.max_products ?? -1 },
        { label: 'Hubs', value: plan.max_warehouses ?? -1 },
        { label: 'Seats', value: plan.max_users ?? -1 },
        { label: 'Quotes', value: plan.max_quotations ?? -1 },
        { label: 'Sales', value: plan.max_sales_orders ?? -1 },
        { label: 'POs', value: plan.max_purchase_orders ?? -1 },
        { label: 'Projects', value: plan.max_projects ?? -1 },
        { label: 'Employees', value: plan.max_employees ?? -1 },
    ];
}
</script>

<template>
    <AppLayout title="Subscription Plans Management">
        <template #header>
            <div class="flex items-center justify-between w-full">
                <div>
                    <h2 class="text-xl font-bold text-slate-900 tracking-tight">SaaS Subscription Plans Manager</h2>
                </div>
            </div>
        </template>

        <div class="space-y-6">
            <!-- Metrics Cards -->
            <div class="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
                <div class="bg-white p-5 rounded-2xl border border-slate-200/80 shadow-xs">
                    <span class="text-xs font-bold uppercase tracking-wider text-slate-400">Total Plan Tiers</span>
                    <div class="text-2xl font-black text-slate-900 mt-2">
                        {{ metrics?.total_plans || 0 }}
                    </div>
                </div>

                <div class="bg-white p-5 rounded-2xl border border-slate-200/80 shadow-xs">
                    <span class="text-xs font-bold uppercase tracking-wider text-slate-400">Active Public Tiers</span>
                    <div class="text-2xl font-black text-emerald-600 mt-2">
                        {{ metrics?.active_plans || 0 }}
                    </div>
                </div>

                <div class="bg-white p-5 rounded-2xl border border-slate-200/80 shadow-xs">
                    <span class="text-xs font-bold uppercase tracking-wider text-slate-400">Active Tenant Subscriptions</span>
                    <div class="text-2xl font-black text-indigo-600 mt-2">
                        {{ metrics?.total_subscribers || 0 }}
                    </div>
                </div>

                <div class="bg-white p-5 rounded-2xl border border-slate-200/80 shadow-xs">
                    <span class="text-xs font-bold uppercase tracking-wider text-slate-400">Top Tier Package</span>
                    <div class="text-2xl font-black text-amber-600 mt-2">
                        {{ metrics?.top_tier || 'Enterprise' }}
                    </div>
                </div>
            </div>

            <!-- Action Toolbar -->
            <div class="flex flex-col sm:flex-row items-stretch sm:items-center justify-between gap-3 p-4 bg-white rounded-2xl border border-slate-200/80 shadow-xs">
                <div>
                    <h3 class="text-sm font-bold text-slate-900">Available Subscription Packages</h3>
                    <p class="text-xs text-slate-500">Configure feature limits, quotas, and monthly/annual pricing</p>
                </div>
                <button
                    @click="openCreateModal"
                    class="w-full sm:w-auto inline-flex items-center justify-center gap-2 px-3.5 py-2 bg-amber-600 hover:bg-amber-700 text-white text-xs font-semibold rounded-xl shadow-xs transition-all hover:scale-[1.02] shrink-0"
                >
                    <svg class="w-4 h-4" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                        <path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M12 4v16m8-8H4" />
                    </svg>
                    <span>New Plan Tier</span>
                </button>
            </div>

            <!-- Plans Table -->
            <div class="bg-white rounded-2xl border border-slate-200/80 shadow-xs overflow-hidden">
                <div class="overflow-x-auto custom-scrollbar">
                    <table class="w-full text-left border-collapse text-xs min-w-[700px]">
                        <thead>
                            <tr class="bg-slate-50/80 border-b border-slate-200/80 text-[11px] font-bold uppercase tracking-wider text-slate-500">
                                <th class="py-3 px-4 whitespace-nowrap">Plan Name</th>
                                <th class="py-3 px-4 whitespace-nowrap">Slug Identifier</th>
                                <th class="py-3 px-4 whitespace-nowrap">Monthly Rate</th>
                                <th class="py-3 px-4 whitespace-nowrap">Annual Rate</th>
                                <th class="py-3 px-4 whitespace-nowrap">Plan Quotas &amp; Limits</th>
                                <th class="py-3 px-4 whitespace-nowrap">Included Modules</th>
                                <th class="py-3 px-4 text-center whitespace-nowrap">Active Tenants</th>
                                <th class="py-3 px-4 text-center whitespace-nowrap">Status</th>
                                <th class="py-3 px-4 text-right whitespace-nowrap">Actions</th>
                            </tr>
                        </thead>
                        <tbody class="divide-y divide-slate-100">
                            <tr
                                v-for="plan in plans"
                                :key="plan.id"
                                class="hover:bg-slate-50/60 transition-colors"
                            >
                                <td class="py-3 px-4 whitespace-nowrap">
                                    <div class="font-bold text-slate-900 max-w-[170px] lg:max-w-[220px] truncate" :title="plan.name">{{ plan.name }}</div>
                                    <div v-if="plan.description" class="text-[11px] text-slate-400 mt-0.5 truncate max-w-[200px] lg:max-w-[260px]" :title="plan.description">
                                        {{ plan.description.length > 50 ? plan.description.slice(0, 50) + '...' : plan.description }}
                                    </div>
                                </td>
                                <td class="py-3 px-4 font-mono text-slate-600 font-semibold whitespace-nowrap">{{ plan.slug }}</td>
                                <td class="py-3 px-4 font-mono font-bold text-slate-900 whitespace-nowrap">
                                    <CurrencyDisplay :amount="plan.price_bdt" />
                                </td>
                                <td class="py-3 px-4 font-mono font-bold text-slate-900 whitespace-nowrap">
                                    <CurrencyDisplay :amount="plan.annual_price_bdt" />
                                </td>
                                <td class="py-3 px-4">
                                    <div class="flex flex-wrap gap-1.5 min-w-[240px] max-w-[340px]">
                                        <span
                                            v-for="limit in planLimits(plan)"
                                            :key="limit.label"
                                            class="inline-flex items-center gap-1 px-2 py-0.5 rounded-md border text-[10px] font-medium"
                                            :class="limit.value === -1
                                                ? 'bg-emerald-50/70 border-emerald-200/80 text-emerald-700'
                                                : 'bg-slate-50 border-slate-200 text-slate-700'"
                                        >
                                            <span class="text-slate-500">{{ limit.label }}:</span>
                                            <strong class="font-mono font-bold">{{ limit.value === -1 ? '∞' : limit.value.toLocaleString() }}</strong>
                                        </span>
                                    </div>
                                </td>
                                <td class="py-3 px-4">
                                    <div class="space-y-1.5 min-w-[260px] max-w-[360px]">
                                        <div class="text-[10px] font-bold text-slate-500">
                                            {{ enabledModuleCount(plan) }} / {{ moduleCatalog.length }} modules enabled
                                        </div>
                                        <div class="flex flex-wrap gap-1">
                                            <span
                                                v-for="mod in moduleCatalog"
                                                :key="mod.key"
                                                class="inline-flex items-center gap-1 px-2 py-0.5 rounded-md border text-[10px] font-semibold"
                                                :class="plan.modules?.[mod.key] !== false
                                                    ? 'bg-indigo-50 border-indigo-200 text-indigo-700'
                                                    : 'bg-slate-50 border-slate-200/80 text-slate-400 line-through'"
                                                :title="plan.modules?.[mod.key] !== false ? `${mod.label} unlocked` : `${mod.label} locked (requires upgrade)`"
                                            >
                                                <svg v-if="plan.modules?.[mod.key] !== false" class="w-2.5 h-2.5 text-indigo-600 shrink-0" fill="none" viewBox="0 0 24 24" stroke="currentColor" stroke-width="3">
                                                    <path stroke-linecap="round" stroke-linejoin="round" d="M5 13l4 4L19 7" />
                                                </svg>
                                                <svg v-else class="w-2.5 h-2.5 text-slate-400 shrink-0" fill="none" viewBox="0 0 24 24" stroke="currentColor" stroke-width="2">
                                                    <path stroke-linecap="round" stroke-linejoin="round" d="M12 15v2m-6 4h12a2 2 0 002-2v-6a2 2 0 00-2-2H6a2 2 0 00-2 2v6a2 2 0 002 2zm10-10V7a4 4 0 00-8 0v4h8z" />
                                                </svg>
                                                <span>{{ mod.label }}</span>
                                            </span>
                                        </div>
                                    </div>
                                </td>
                                <td class="py-3 px-4 text-center font-mono font-bold text-indigo-600 whitespace-nowrap">
                                    {{ plan.subscriptions_count }}
                                </td>
                                <td class="py-3 px-4 text-center whitespace-nowrap">
                                    <span
                                        v-if="plan.is_active"
                                        class="inline-flex items-center px-2 py-0.5 rounded-full text-[10px] font-semibold bg-emerald-50 text-emerald-700"
                                    >
                                        Active
                                    </span>
                                    <span
                                        v-else
                                        class="inline-flex items-center px-2 py-0.5 rounded-full text-[10px] font-semibold bg-slate-100 text-slate-500"
                                    >
                                        Disabled
                                    </span>
                                </td>
                                <td class="py-3 px-4 text-right whitespace-nowrap">
                                    <div class="flex items-center justify-end">
                                        <ActionDropdown align="right">
                                            <button
                                                @click="openEditModal(plan)"
                                                class="w-full flex items-center gap-2.5 px-3 py-2 text-left text-xs text-slate-700 hover:bg-slate-50 font-medium transition-colors"
                                            >
                                                <svg class="w-4 h-4 text-slate-400" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                                                    <path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M11 5H6a2 2 0 00-2 2v11a2 2 0 002 2h11a2 2 0 002-2v-5m-1.414-9.414a2 2 0 112.828 2.828L11.828 15H9v-2.828l8.586-8.586z" />
                                                </svg>
                                                <span>Edit Plan Tier</span>
                                            </button>
                                            <button
                                                v-if="plan.subscriptions_count === 0 && plan.slug !== 'trial'"
                                                @click="deletePlan(plan)"
                                                class="w-full flex items-center gap-2.5 px-3 py-2 text-left text-xs text-rose-600 hover:bg-rose-50 font-semibold transition-colors"
                                            >
                                                <svg class="w-4 h-4 text-rose-500" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                                                    <path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M19 7l-.867 12.142A2 2 0 0116.138 21H7.862a2 2 0 01-1.995-1.858L5 7m5 4v6m4-6v6m1-10V4a1 1 0 00-1-1h-4a1 1 0 00-1 1v3M4 7h16" />
                                                </svg>
                                                <span>Delete Plan</span>
                                            </button>
                                        </ActionDropdown>
                                    </div>
                                </td>
                            </tr>
                        </tbody>
                    </table>
                </div>
            </div>
        </div>

        <!-- Plan Create/Edit Modal -->
        <Modal :show="isModalOpen" @close="isModalOpen = false" max-width="2xl">
            <div class="p-4 sm:p-6 md:p-8 space-y-4 max-h-[85vh] overflow-y-auto">
                <div class="flex items-center justify-between pb-3 border-b border-slate-100">
                    <h3 class="text-base font-bold text-slate-900 truncate max-w-[240px] sm:max-w-none">
                        {{ editingPlan ? `Edit Plan: ${editingPlan.name}` : 'Create Subscription Plan' }}
                    </h3>
                    <button @click="isModalOpen = false" class="text-slate-400 hover:text-slate-600 p-1 text-lg leading-none cursor-pointer">&times;</button>
                </div>

                <form @submit.prevent="submit" class="space-y-4 text-xs">
                    <div>
                        <label class="block font-semibold text-slate-700 mb-1">Plan Name *</label>
                        <input
                            v-model="form.name"
                            type="text"
                            class="w-full text-xs px-3 py-2 bg-slate-50 border border-slate-200 rounded-xl focus:bg-white focus:border-amber-500 placeholder:text-slate-400 placeholder:text-xs"
                            required
                        />
                        <p v-if="form.errors.name" class="text-rose-500 text-[11px] mt-1">{{ form.errors.name }}</p>
                    </div>

                    <div v-if="!editingPlan">
                        <label class="block font-semibold text-slate-700 mb-1">Slug Identifier (Optional)</label>
                        <input
                            v-model="form.slug"
                            type="text"
                            class="w-full text-xs px-3 py-2 bg-slate-50 border border-slate-200 rounded-xl font-mono focus:bg-white focus:border-amber-500 placeholder:text-slate-400 placeholder:text-xs"
                        />
                    </div>

                    <div class="grid grid-cols-1 sm:grid-cols-2 gap-3">
                        <div>
                            <label class="block font-semibold text-slate-700 mb-1">Monthly Rate (BDT ৳) *</label>
                            <input
                                v-model.number="form.price_bdt"
                                type="number"
                                step="1"
                                min="0"
                                class="w-full text-xs px-3 py-2 bg-slate-50 border border-slate-200 rounded-xl font-mono font-bold"
                                required
                            />
                        </div>

                        <div>
                            <label class="block font-semibold text-slate-700 mb-1">Annual Rate (BDT ৳) *</label>
                            <input
                                v-model.number="form.annual_price_bdt"
                                type="number"
                                step="1"
                                min="0"
                                class="w-full text-xs px-3 py-2 bg-slate-50 border border-slate-200 rounded-xl font-mono font-bold"
                                required
                            />
                        </div>
                    </div>

                    <div class="grid grid-cols-1 sm:grid-cols-3 gap-3">
                        <div>
                            <label class="block font-semibold text-slate-700 mb-1">Max Products (-1 = ∞)</label>
                            <input
                                v-model.number="form.max_products"
                                type="number"
                                class="w-full text-xs px-3 py-2 bg-slate-50 border border-slate-200 rounded-xl font-mono"
                                required
                            />
                        </div>

                        <div>
                            <label class="block font-semibold text-slate-700 mb-1">Max Hubs (-1 = ∞)</label>
                            <input
                                v-model.number="form.max_warehouses"
                                type="number"
                                class="w-full text-xs px-3 py-2 bg-slate-50 border border-slate-200 rounded-xl font-mono"
                                required
                            />
                        </div>

                        <div>
                            <label class="block font-semibold text-slate-700 mb-1">Max Seats (-1 = ∞)</label>
                            <input
                                v-model.number="form.max_users"
                                type="number"
                                class="w-full text-xs px-3 py-2 bg-slate-50 border border-slate-200 rounded-xl font-mono"
                                required
                            />
                        </div>
                    </div>

                    <div class="pt-2 border-t border-slate-100">
                        <p class="text-[11px] font-bold uppercase tracking-wider text-slate-400 mb-2">Resource &amp; Module Limits (-1 = Unlimited)</p>
                        <div class="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
                            <div>
                                <label class="block font-semibold text-slate-700 mb-1">Max Quotations</label>
                                <input
                                    v-model.number="form.max_quotations"
                                    type="number"
                                    min="-1"
                                    class="w-full text-xs px-3 py-2 bg-slate-50 border border-slate-200 rounded-xl font-mono"
                                />
                            </div>

                            <div>
                                <label class="block font-semibold text-slate-700 mb-1">Max Sales / Invoices</label>
                                <input
                                    v-model.number="form.max_sales_orders"
                                    type="number"
                                    min="-1"
                                    class="w-full text-xs px-3 py-2 bg-slate-50 border border-slate-200 rounded-xl font-mono"
                                />
                            </div>

                            <div>
                                <label class="block font-semibold text-slate-700 mb-1">Max Purchase Orders</label>
                                <input
                                    v-model.number="form.max_purchase_orders"
                                    type="number"
                                    min="-1"
                                    class="w-full text-xs px-3 py-2 bg-slate-50 border border-slate-200 rounded-xl font-mono"
                                />
                            </div>

                            <div>
                                <label class="block font-semibold text-slate-700 mb-1">Max Projects</label>
                                <input
                                    v-model.number="form.max_projects"
                                    type="number"
                                    min="-1"
                                    class="w-full text-xs px-3 py-2 bg-slate-50 border border-slate-200 rounded-xl font-mono"
                                />
                            </div>

                            <div>
                                <label class="block font-semibold text-slate-700 mb-1">Max Employees</label>
                                <input
                                    v-model.number="form.max_employees"
                                    type="number"
                                    min="-1"
                                    class="w-full text-xs px-3 py-2 bg-slate-50 border border-slate-200 rounded-xl font-mono"
                                />
                            </div>
                        </div>
                    </div>

                    <!-- ERP Module Access Controls -->
                    <div class="pt-3 border-t border-slate-100 space-y-2.5">
                        <div class="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                            <div>
                                <p class="text-[11px] font-bold uppercase tracking-wider text-slate-500">Included ERP Modules</p>
                                <p class="text-[11px] text-slate-400">Unchecked modules will show a Lock badge and Upgrade Prompt for tenants on this plan.</p>
                            </div>
                            <div class="flex items-center gap-2 shrink-0">
                                <button
                                    type="button"
                                    @click="setAllModules(true)"
                                    class="px-2.5 py-1 rounded-lg bg-indigo-50 hover:bg-indigo-100 text-indigo-700 font-bold text-[11px] border border-indigo-200 transition cursor-pointer"
                                >
                                    Select All
                                </button>
                                <button
                                    type="button"
                                    @click="setAllModules(false)"
                                    class="px-2.5 py-1 rounded-lg bg-slate-100 hover:bg-slate-200 text-slate-600 font-bold text-[11px] border border-slate-200 transition cursor-pointer"
                                >
                                    Clear All
                                </button>
                            </div>
                        </div>

                        <div class="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2.5">
                            <button
                                v-for="mod in moduleCatalog"
                                :key="mod.key"
                                type="button"
                                @click="toggleModule(mod.key)"
                                class="p-3 rounded-xl border text-left transition-all cursor-pointer flex items-start gap-2.5"
                                :class="form.modules[mod.key]
                                    ? 'border-amber-500 bg-amber-50/70 ring-1 ring-amber-400/50'
                                    : 'border-slate-200 bg-slate-50/70 opacity-75 hover:opacity-100'"
                            >
                                <div
                                    class="w-4 h-4 mt-0.5 rounded flex items-center justify-center border shrink-0 transition-colors"
                                    :class="form.modules[mod.key]
                                        ? 'bg-amber-600 border-amber-600 text-white'
                                        : 'bg-white border-slate-300 text-transparent'"
                                >
                                    <svg class="w-3 h-3" fill="none" viewBox="0 0 24 24" stroke="currentColor" stroke-width="3">
                                        <path stroke-linecap="round" stroke-linejoin="round" d="M5 13l4 4L19 7" />
                                    </svg>
                                </div>
                                <div class="min-w-0 flex-1">
                                    <div class="flex items-center justify-between gap-1">
                                        <span class="font-bold text-slate-900 truncate">{{ mod.label }}</span>
                                        <span
                                            v-if="!form.modules[mod.key]"
                                            class="inline-flex items-center gap-0.5 px-1.5 py-0.5 rounded text-[9px] font-bold bg-slate-200 text-slate-600 shrink-0"
                                        >
                                            Locked
                                        </span>
                                    </div>
                                    <p class="text-[10px] text-slate-500 mt-0.5 line-clamp-2 leading-snug">{{ mod.description }}</p>
                                </div>
                            </button>
                        </div>
                    </div>

                    <div>
                        <label class="block font-semibold text-slate-700 mb-1">Description</label>
                        <textarea
                            v-model="form.description"
                            rows="2"
                            class="w-full text-xs px-3 py-2 bg-slate-50 border border-slate-200 rounded-xl focus:bg-white focus:border-amber-500 placeholder:text-slate-400 placeholder:text-xs"
                        ></textarea>
                    </div>

                    <div class="flex items-center gap-2">
                        <input
                            id="plan_is_active"
                            v-model="form.is_active"
                            type="checkbox"
                            class="rounded border-slate-300 text-amber-600 focus:ring-amber-500"
                        />
                        <label for="plan_is_active" class="font-semibold text-slate-700">Plan is Active & Available for Tenants</label>
                    </div>

                    <div class="flex flex-col-reverse sm:flex-row items-stretch sm:items-center justify-end gap-2 pt-3 border-t border-slate-100">
                        <button
                            type="button"
                            @click="isModalOpen = false"
                            class="w-full sm:w-auto px-4 py-2 font-medium text-slate-600 hover:text-slate-800 text-center rounded-xl transition cursor-pointer"
                        >
                            Cancel
                        </button>
                        <button
                            type="submit"
                            :disabled="form.processing"
                            class="w-full sm:w-auto px-5 py-2.5 bg-amber-600 hover:bg-amber-700 text-white font-bold rounded-xl transition-all shadow-sm text-center cursor-pointer disabled:opacity-50"
                        >
                            {{ form.processing ? 'Saving...' : (editingPlan ? 'Update Plan Tier' : 'Create Plan Tier') }}
                        </button>
                    </div>
                </form>
            </div>
        </Modal>

        <!-- Delete Plan Confirmation Modal -->
        <ConfirmationModal
            :show="!!deletingPlan"
            title="Delete Subscription Plan"
            :item-name="deletingPlan ? `${deletingPlan.name} (৳${deletingPlan.price_bdt}/mo)` : ''"
            message="Are you sure you want to delete this subscription plan tier? Note: Existing active tenant subscriptions tied to this plan cannot be orphaned."
            confirm-text="Delete Plan"
            :processing="isDeletingPlan"
            @confirm="executeDeletePlan"
            @close="deletingPlan = null"
        />
    </AppLayout>
</template>
