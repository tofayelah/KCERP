<script setup>
import { ref } from 'vue';
import { Head, Link, router, useForm } from '@inertiajs/vue3';
import AppLayout from '@/Layouts/AppLayout.vue';
import Modal from '@/Components/Modal.vue';
import ActionDropdown from '@/Components/ActionDropdown.vue';
import ConfirmationModal from '@/Components/ConfirmationModal.vue';
import LoadingSpinner from '@/Components/LoadingSpinner.vue';

const props = defineProps({
    productGroups: Object,
    metrics: Object,
    filters: Object,
});

const search = ref(props.filters?.search || '');
const isModalOpen = ref(false);
const editingGroup = ref(null);
const deletingGroup = ref(null);
const isDeleting = ref(false);
const isCodeManuallyEdited = ref(false);

const GROUP_PRESETS = [
    { name: 'BABY FOOD', code: 'BF', allow_decimal: false, description: 'Infant formula, baby cereals, and nutrition items' },
    { name: 'GIFT ITEM', code: 'GI', allow_decimal: false, description: 'Gift packs, festive hampers, and novelty items' },
    { name: 'BEVERAGES', code: 'BV', allow_decimal: false, description: 'Soft drinks, juices, tea, and coffee' },
    { name: 'SNACKS & BAKERY', code: 'SB', allow_decimal: false, description: 'Biscuits, chips, cakes, and packaged snacks' },
    { name: 'COSMETICS', code: 'CS', allow_decimal: false, description: 'Skincare, beauty, and grooming essentials' },
    { name: 'HOUSEHOLD', code: 'HH', allow_decimal: true, description: 'Cleaning supplies and daily home essentials' },
    { name: 'DAIRY & CHILLED', code: 'DC', allow_decimal: true, description: 'Milk, butter, cheese, and chilled items' },
    { name: 'STATIONERY', code: 'ST', allow_decimal: false, description: 'Notebooks, pens, and office supplies' },
    { name: 'HARDWARE', code: 'HW', allow_decimal: true, description: 'Tools, fasteners, cables, and fittings' },
    { name: 'GARMENTS', code: 'GM', allow_decimal: false, description: 'Apparel, fabrics, and fashion accessories' },
];

const form = useForm({
    name: '',
    code: '',
    allow_decimal: false,
    description: '',
});

function deriveGroupCode(name) {
    const words = String(name || '')
        .trim()
        .split(/\s+/)
        .map((w) => w.replace(/[^A-Za-z0-9]/g, ''))
        .filter(Boolean);
    if (words.length >= 2) {
        return (words[0][0] + words[1][0]).toUpperCase();
    }
    return (words[0] || '').slice(0, 4).toUpperCase();
}

function handleSearch() {
    router.get(route('product-groups.index'), {
        search: search.value || undefined,
    }, {
        preserveState: true,
        replace: true,
    });
}

function clearFilters() {
    search.value = '';
    router.get(route('product-groups.index'), {}, { preserveState: false, replace: true });
}

function handleNameInput(e) {
    form.name = String(e.target.value || '').toUpperCase();
    if (!isCodeManuallyEdited.value) {
        form.code = deriveGroupCode(form.name);
    }
}

function handleCodeInput(e) {
    const val = String(e.target.value || '').replace(/\s+/g, '').toUpperCase();
    form.code = val;
    isCodeManuallyEdited.value = val.trim().length > 0;
}

function applyPreset(preset) {
    form.name = preset.name;
    form.code = preset.code;
    form.allow_decimal = preset.allow_decimal;
    form.description = preset.description;
    isCodeManuallyEdited.value = true;
}

function openCreateModal() {
    editingGroup.value = null;
    isCodeManuallyEdited.value = false;
    form.reset();
    form.clearErrors();
    form.allow_decimal = false;
    isModalOpen.value = true;
}

function openEditModal(group) {
    editingGroup.value = group;
    isCodeManuallyEdited.value = true;
    form.clearErrors();
    form.name = group.name;
    form.code = group.code || '';
    form.allow_decimal = Boolean(group.allow_decimal);
    form.description = group.description || '';
    isModalOpen.value = true;
}

function closeModal() {
    isModalOpen.value = false;
    editingGroup.value = null;
    isCodeManuallyEdited.value = false;
    form.reset();
    form.clearErrors();
}

function submitForm() {
    if (editingGroup.value) {
        form.put(route('product-groups.update', editingGroup.value.id), {
            preserveScroll: true,
            onSuccess: () => {
                closeModal();
            },
        });
    } else {
        form.post(route('product-groups.store'), {
            preserveScroll: true,
            onSuccess: () => {
                closeModal();
            },
        });
    }
}

function deleteGroup(group) {
    deletingGroup.value = group;
}

function executeDeleteGroup() {
    if (!deletingGroup.value) return;
    isDeleting.value = true;

    router.delete(route('product-groups.destroy', deletingGroup.value.id), {
        preserveScroll: true,
        onSuccess: () => {
            deletingGroup.value = null;
        },
        onFinish: () => {
            isDeleting.value = false;
        },
    });
}
</script>

<template>
    <AppLayout>
        <Head title="Product Groups" />

        <template #header>
            <div class="flex items-center justify-between gap-2 w-full">
                <div class="min-w-0">
                    <h1 class="text-base sm:text-lg md:text-xl font-extrabold text-slate-900 tracking-tight truncate">Product Groups</h1>
                </div>
            </div>
        </template>

        <div class="space-y-4 sm:space-y-6">
            <!-- Metrics Cards -->
            <div class="grid grid-cols-2 lg:grid-cols-4 gap-2.5 sm:gap-4">
                <div class="bg-white p-3.5 sm:p-5 rounded-2xl border border-slate-200/80 shadow-xs flex flex-col justify-between">
                    <span class="text-[10px] sm:text-xs font-bold uppercase tracking-wider text-slate-400">Total Groups</span>
                    <div class="text-base sm:text-2xl font-black text-slate-900 mt-1 sm:mt-2">
                        {{ metrics?.total_groups || 0 }}
                    </div>
                </div>

                <div class="bg-white p-3.5 sm:p-5 rounded-2xl border border-slate-200/80 shadow-xs flex flex-col justify-between">
                    <span class="text-[10px] sm:text-xs font-bold uppercase tracking-wider text-indigo-500">Assigned Products</span>
                    <div class="text-base sm:text-2xl font-black text-indigo-600 mt-1 sm:mt-2">
                        {{ Number(metrics?.assigned_products || 0).toLocaleString() }}
                    </div>
                </div>

                <div class="bg-white p-3.5 sm:p-5 rounded-2xl border border-slate-200/80 shadow-xs flex flex-col justify-between">
                    <span class="text-[10px] sm:text-xs font-bold uppercase tracking-wider text-slate-400">Top Product Group</span>
                    <div class="text-sm sm:text-xl font-black text-slate-900 mt-1 sm:mt-2 truncate">
                        {{ metrics?.top_group_name || 'N/A' }}
                    </div>
                    <span v-if="metrics?.top_group_count > 0" class="text-[10px] text-slate-500 font-semibold block mt-0.5 truncate">
                        {{ metrics.top_group_count }} products
                    </span>
                </div>

                <div class="bg-white p-3.5 sm:p-5 rounded-2xl border border-slate-200/80 shadow-xs flex flex-col justify-between">
                    <span class="text-[10px] sm:text-xs font-bold uppercase tracking-wider text-emerald-500">Decimal Enabled</span>
                    <div class="text-base sm:text-2xl font-black text-emerald-600 mt-1 sm:mt-2">
                        {{ metrics?.decimal_groups || 0 }}
                    </div>
                </div>
            </div>

            <!-- Filter & Action Toolbar -->
            <div class="bg-white rounded-2xl border border-slate-200/80 p-3 sm:p-4 shadow-xs flex flex-col sm:flex-row sm:items-center justify-between gap-2.5 sm:gap-4">
                <div class="flex flex-1 items-center gap-2">
                    <div class="relative flex-1 min-w-[140px] max-w-sm">
                        <input
                            type="text"
                            v-model="search"
                            @keyup.enter="handleSearch"
                            placeholder="Search groups (e.g. BABY FOOD, GIFT ITEM)..."
                            class="w-full pl-9 pr-4 py-2 rounded-xl text-xs border border-slate-200 focus:border-indigo-500 focus:ring-1 focus:ring-indigo-100 transition"
                        />
                        <svg class="w-4 h-4 text-slate-400 absolute left-3 top-2.5" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                            <path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M21 21l-6-6m2-5a7 7 0 11-14 0 7 7 0 0114 0z" />
                        </svg>
                    </div>

                    <button
                        v-if="search"
                        @click="clearFilters"
                        class="px-2.5 py-2 rounded-xl bg-slate-100 hover:bg-slate-200 text-slate-600 text-xs font-medium transition"
                    >
                        Reset
                    </button>
                </div>

                <div class="flex items-center gap-2 shrink-0">
                    <button
                        @click="openCreateModal"
                        class="w-full sm:w-auto justify-center inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-indigo-600 hover:bg-indigo-700 text-white text-xs font-bold shadow-xs transition-all active:scale-95"
                    >
                        <svg class="w-4 h-4" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                            <path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M12 4v16m8-8H4" />
                        </svg>
                        <span>Add Product Group</span>
                    </button>
                </div>
            </div>

            <!-- Product Groups Table -->
            <div class="bg-white rounded-2xl border border-slate-200/80 shadow-xs overflow-hidden">
                <div class="overflow-x-auto custom-scrollbar">
                    <table class="w-full text-left text-xs min-w-[640px]">
                        <thead>
                            <tr class="bg-slate-50/80 border-b border-slate-200 text-slate-500 uppercase text-[10px] font-bold">
                                <th class="py-3 px-4 whitespace-nowrap">Product Group Name</th>
                                <th class="py-3 px-4 whitespace-nowrap">Group Code</th>
                                <th class="py-3 px-4 text-center whitespace-nowrap">Decimal Qty</th>
                                <th class="py-3 px-4 text-center whitespace-nowrap">Assigned Products</th>
                                <th class="py-3 px-4 whitespace-nowrap">Description</th>
                                <th class="py-3 px-4 text-right whitespace-nowrap">Actions</th>
                            </tr>
                        </thead>
                        <tbody class="divide-y divide-slate-100">
                            <tr v-for="g in (productGroups?.data || [])" :key="g.id" class="hover:bg-slate-50/70 transition-colors">
                                <td class="py-3.5 px-4 whitespace-nowrap">
                                    <div class="flex items-center gap-3">
                                        <div class="w-9 h-9 rounded-xl bg-gradient-to-tr from-violet-600 to-indigo-600 text-white flex items-center justify-center font-black text-[11px] uppercase shrink-0 shadow-sm">
                                            {{ String(g.code || g.name || '').substring(0, 3) }}
                                        </div>
                                        <div>
                                            <span class="font-bold text-slate-900 text-sm block max-w-[200px] lg:max-w-[260px] truncate" :title="g.name">
                                                {{ g.name }}
                                            </span>
                                        </div>
                                    </div>
                                </td>

                                <td class="py-3.5 px-4 whitespace-nowrap">
                                    <span class="inline-flex items-center px-2.5 py-0.5 rounded-lg text-[11px] font-mono font-bold uppercase bg-slate-100 text-slate-700 border border-slate-200">
                                        {{ g.code || '—' }}
                                    </span>
                                </td>

                                <td class="py-3.5 px-4 text-center whitespace-nowrap">
                                    <span
                                        v-if="g.allow_decimal"
                                        class="inline-flex items-center px-2.5 py-0.5 rounded-full text-[11px] font-bold bg-emerald-50 text-emerald-700 border border-emerald-200"
                                    >
                                        Decimal Allowed
                                    </span>
                                    <span
                                        v-else
                                        class="inline-flex items-center px-2.5 py-0.5 rounded-full text-[11px] font-semibold bg-slate-100 text-slate-600 border border-slate-200"
                                    >
                                        Whole Only
                                    </span>
                                </td>

                                <td class="py-3.5 px-4 text-center whitespace-nowrap">
                                    <span
                                        v-if="g.products_count > 0"
                                        class="inline-flex items-center px-2.5 py-0.5 rounded-full text-[11px] font-bold bg-indigo-50 text-indigo-700 border border-indigo-100"
                                    >
                                        {{ g.products_count }} products
                                    </span>
                                    <span v-else class="text-slate-400 font-medium">0 products</span>
                                </td>

                                <td class="py-3.5 px-4 text-slate-500 max-w-[220px] lg:max-w-[300px] truncate" :title="g.description">
                                    {{ g.description ? (g.description.length > 55 ? g.description.slice(0, 55) + '...' : g.description) : '—' }}
                                </td>

                                <td class="py-3.5 px-4 text-right whitespace-nowrap">
                                    <ActionDropdown>
                                        <div class="p-1 space-y-0.5">
                                            <button
                                                @click="openEditModal(g)"
                                                type="button"
                                                class="w-full flex items-center gap-2 px-3 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50 hover:text-slate-900 rounded-lg transition text-left"
                                            >
                                                <svg class="w-4 h-4 text-slate-400" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                                                    <path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M11 5H6a2 2 0 00-2 2v11a2 2 0 002 2h11a2 2 0 002-2v-5m-1.414-9.414a2 2 0 112.828 2.828L11.828 15H9v-2.828l8.586-8.586z" />
                                                </svg>
                                                <span>Edit Group</span>
                                            </button>

                                            <button
                                                @click="deleteGroup(g)"
                                                type="button"
                                                class="w-full flex items-center gap-2 px-3 py-2 text-xs font-medium text-rose-600 hover:bg-rose-50 rounded-lg transition text-left"
                                            >
                                                <svg class="w-4 h-4 text-rose-400" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                                                    <path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M19 7l-.867 12.142A2 2 0 0116.138 21H7.862a2 2 0 01-1.995-1.858L5 7m5 4v6m4-6v6m1-10V4a1 1 0 00-1-1h-4a1 1 0 00-1 1v3M4 7h16" />
                                                </svg>
                                                <span>Delete Group</span>
                                            </button>
                                        </div>
                                    </ActionDropdown>
                                </td>
                            </tr>
                        </tbody>
                    </table>
                </div>

                <!-- Empty State -->
                <div v-if="(productGroups?.data || []).length === 0" class="text-center py-16 px-4">
                    <div class="w-12 h-12 rounded-2xl bg-slate-100 text-slate-400 flex items-center justify-center mx-auto mb-3">
                        <svg class="w-6 h-6" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                            <path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M19 11H5m14 0a2 2 0 012 2v6a2 2 0 01-2 2H5a2 2 0 01-2-2v-6a2 2 0 012-2m14 0V9a2 2 0 00-2-2M5 11V9a2 2 0 012-2m0 0V5a2 2 0 012-2h6a2 2 0 012 2v2M7 7h10" />
                        </svg>
                    </div>
                    <h3 class="text-sm font-bold text-slate-700">No product groups found</h3>
                    <p class="text-xs text-slate-400 mt-1 max-w-sm mx-auto">Add product groups like BABY FOOD, GIFT ITEM, or BEVERAGES to organize and filter your catalog.</p>
                    <button
                        @click="openCreateModal"
                        class="mt-4 inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-indigo-600 hover:bg-indigo-700 text-white text-xs font-bold transition shadow-sm"
                    >
                        <svg class="w-4 h-4" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                            <path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M12 4v16m8-8H4" />
                        </svg>
                        <span>Add First Product Group</span>
                    </button>
                </div>

                <!-- Pagination -->
                <div v-if="productGroups?.links && productGroups.links.length > 3" class="px-4 py-3 bg-slate-50 border-t border-slate-100 flex flex-col sm:flex-row items-center justify-between gap-3">
                    <span class="text-xs text-slate-500">
                        Showing {{ productGroups.from || 0 }} to {{ productGroups.to || 0 }} of {{ productGroups.total || 0 }} groups
                    </span>
                    <div class="flex items-center gap-1">
                        <Link
                            v-for="(link, i) in productGroups.links"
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

        <!-- Create / Edit Product Group Modal -->
        <Modal :show="isModalOpen" @close="closeModal" max-width="lg">
            <div class="p-6">
                <div class="flex items-center justify-between pb-4 border-b border-slate-100 mb-5">
                    <div>
                        <h2 class="text-base font-extrabold text-slate-900">
                            {{ editingGroup ? 'Edit Product Group' : 'Add New Product Group' }}
                        </h2>
                        <p class="text-xs text-slate-500 mt-0.5">
                            {{ editingGroup ? 'Update product group name, code, and decimal settings' : 'Create product groups like BABY FOOD, GIFT ITEM, or BEVERAGES' }}
                        </p>
                    </div>
                    <button @click="closeModal" class="text-slate-400 hover:text-slate-600 rounded-lg p-1 transition">
                        <svg class="w-5 h-5" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                            <path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M6 18L18 6M6 6l12 12" />
                        </svg>
                    </button>
                </div>

                <!-- Quick Presets (Create mode only) -->
                <div v-if="!editingGroup" class="mb-4">
                    <span class="block text-[11px] font-bold uppercase tracking-wider text-slate-400 mb-2">Quick Select Group Preset</span>
                    <div class="flex flex-wrap gap-1.5">
                        <button
                            v-for="preset in GROUP_PRESETS"
                            :key="preset.name"
                            type="button"
                            @click="applyPreset(preset)"
                            class="px-2.5 py-1 rounded-lg text-[11px] font-semibold border transition-all cursor-pointer"
                            :class="form.name.toUpperCase() === preset.name
                                ? 'bg-indigo-600 text-white border-indigo-600 shadow-xs'
                                : 'bg-slate-50 text-slate-700 border-slate-200 hover:border-indigo-300 hover:bg-indigo-50/60'"
                        >
                            {{ preset.name }}
                        </button>
                    </div>
                </div>

                <form @submit.prevent="submitForm" class="space-y-4">
                    <div class="grid grid-cols-1 sm:grid-cols-3 gap-4">
                        <div class="sm:col-span-2">
                            <label class="block text-xs font-bold text-slate-700 mb-1">
                                Product Group Name <span class="text-rose-500">*</span>
                            </label>
                            <input
                                type="text"
                                :value="form.name"
                                @input="handleNameInput"
                                placeholder="e.g. BABY FOOD, GIFT ITEM"
                                class="w-full px-3.5 py-2 rounded-xl text-xs uppercase border border-slate-200 focus:border-indigo-500 focus:ring-2 focus:ring-indigo-100"
                                required
                            />
                            <span v-if="form.errors.name" class="text-[11px] text-rose-500 font-medium mt-1 block">
                                {{ form.errors.name }}
                            </span>
                        </div>

                        <div>
                            <label class="block text-xs font-bold text-slate-700 mb-1">
                                Group Code
                            </label>
                            <input
                                type="text"
                                :value="form.code"
                                @input="handleCodeInput"
                                placeholder="e.g. BF, GI"
                                class="w-full px-3.5 py-2 rounded-xl text-xs font-mono uppercase border border-slate-200 focus:border-indigo-500 focus:ring-2 focus:ring-indigo-100"
                            />
                            <span v-if="form.errors.code" class="text-[11px] text-rose-500 font-medium mt-1 block">
                                {{ form.errors.code }}
                            </span>
                        </div>
                    </div>

                    <div class="p-3 rounded-xl bg-slate-50 border border-slate-200/80">
                        <label class="inline-flex items-start gap-2.5 cursor-pointer">
                            <input
                                type="checkbox"
                                v-model="form.allow_decimal"
                                class="mt-0.5 rounded border-slate-300 text-indigo-600 focus:ring-indigo-500"
                            />
                            <div>
                                <span class="block text-xs font-bold text-slate-800">Allow Decimal Quantities</span>
                                <span class="block text-[11px] text-slate-500 mt-0.5">
                                    Enable if products in this group are sold in fractional quantities (e.g. 0.5 kg, 1.5 ft). Leave off for whole-unit items like BABY FOOD or GIFT ITEM.
                                </span>
                            </div>
                        </label>
                    </div>

                    <div>
                        <label class="block text-xs font-bold text-slate-700 mb-1">
                            Description
                        </label>
                        <textarea
                            v-model="form.description"
                            rows="2"
                            placeholder="Optional notes describing products in this group"
                            class="w-full px-3.5 py-2 rounded-xl text-xs border border-slate-200 focus:border-indigo-500 focus:ring-2 focus:ring-indigo-100 resize-none"
                        ></textarea>
                        <span v-if="form.errors.description" class="text-[11px] text-rose-500 font-medium mt-1 block">
                            {{ form.errors.description }}
                        </span>
                    </div>

                    <div class="flex items-center justify-end gap-2.5 pt-4 border-t border-slate-100">
                        <button
                            type="button"
                            @click="closeModal"
                            class="px-4 py-2 rounded-xl text-xs font-semibold text-slate-600 hover:bg-slate-100 transition"
                        >
                            Cancel
                        </button>
                        <button
                            type="submit"
                            :disabled="form.processing"
                            class="inline-flex items-center justify-center gap-1.5 px-4 py-2 rounded-xl bg-indigo-600 hover:bg-indigo-700 text-white text-xs font-bold shadow-sm shadow-indigo-600/30 transition disabled:opacity-50 cursor-pointer"
                        >
                            <LoadingSpinner v-if="form.processing" size="sm" color="text-white" />
                            <span>{{ form.processing ? 'Saving...' : (editingGroup ? 'Update Group' : 'Save Group') }}</span>
                        </button>
                    </div>
                </form>
            </div>
        </Modal>

        <!-- Delete Confirmation Modal -->
        <ConfirmationModal
            :show="!!deletingGroup"
            title="Delete Product Group"
            :item-name="deletingGroup?.name"
            message="Are you sure you want to delete this product group? Products linked to this group will remain intact without this label."
            confirm-text="Delete Group"
            :processing="isDeleting"
            @confirm="executeDeleteGroup"
            @close="deletingGroup = null"
        />
    </AppLayout>
</template>
