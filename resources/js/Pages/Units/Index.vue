<script setup>
import { ref } from 'vue';
import { Head, Link, router, useForm } from '@inertiajs/vue3';
import AppLayout from '@/Layouts/AppLayout.vue';
import Modal from '@/Components/Modal.vue';
import ActionDropdown from '@/Components/ActionDropdown.vue';
import ConfirmationModal from '@/Components/ConfirmationModal.vue';
import LoadingSpinner from '@/Components/LoadingSpinner.vue';

const props = defineProps({
    units: Object,
    metrics: Object,
    filters: Object,
});

const search = ref(props.filters?.search || '');
const isModalOpen = ref(false);
const editingUnit = ref(null);
const deletingUnit = ref(null);
const isDeleting = ref(false);
const isShortNameManuallyEdited = ref(false);

const UNIT_PRESETS = [
    { name: 'Pieces', short_name: 'pcs', allow_decimal: false, description: 'Individual count or unit pieces' },
    { name: 'Fit', short_name: 'fit', allow_decimal: true, description: 'Length measured in feet (Fit)' },
    { name: 'Feet', short_name: 'ft', allow_decimal: true, description: 'Length measured in feet (Ft)' },
    { name: 'Square Feet', short_name: 'sqft', allow_decimal: true, description: 'Area measured in square feet' },
    { name: 'Kilogram', short_name: 'kg', allow_decimal: true, description: 'Weight measured in kilograms' },
    { name: 'Gram', short_name: 'gm', allow_decimal: true, description: 'Weight measured in grams' },
    { name: 'Meter', short_name: 'mtr', allow_decimal: true, description: 'Length measured in meters' },
    { name: 'Inch', short_name: 'in', allow_decimal: true, description: 'Length measured in inches' },
    { name: 'Liter', short_name: 'ltr', allow_decimal: true, description: 'Volume measured in liters' },
    { name: 'Box', short_name: 'box', allow_decimal: false, description: 'Standard box or carton' },
    { name: 'Packet', short_name: 'pkt', allow_decimal: false, description: 'Retail or bulk packet' },
    { name: 'Set', short_name: 'set', allow_decimal: false, description: 'Complete matched set' },
    { name: 'Pair', short_name: 'pair', allow_decimal: false, description: 'Sold in pairs' },
    { name: 'Dozen', short_name: 'doz', allow_decimal: false, description: 'Pack of 12 items' },
];

const form = useForm({
    name: '',
    short_name: '',
    allow_decimal: false,
    description: '',
});

function handleSearch() {
    router.get(route('units.index'), {
        search: search.value || undefined,
    }, {
        preserveState: true,
        replace: true,
    });
}

function clearFilters() {
    search.value = '';
    router.get(route('units.index'), {}, { preserveState: false, replace: true });
}

function handleNameInput() {
    if (isShortNameManuallyEdited.value) return;
    const cleaned = String(form.name || '').trim().replace(/[^A-Za-z0-9]/g, '');
    form.short_name = cleaned.slice(0, 6).toLowerCase();
}

function handleShortNameInput(e) {
    const val = String(e.target.value || '').replace(/\s+/g, '');
    form.short_name = val;
    isShortNameManuallyEdited.value = val.trim().length > 0;
}

function applyPreset(preset) {
    form.name = preset.name;
    form.short_name = preset.short_name;
    form.allow_decimal = preset.allow_decimal;
    form.description = preset.description;
    isShortNameManuallyEdited.value = true;
}

function openCreateModal() {
    editingUnit.value = null;
    isShortNameManuallyEdited.value = false;
    form.reset();
    form.clearErrors();
    form.allow_decimal = false;
    isModalOpen.value = true;
}

function openEditModal(unit) {
    editingUnit.value = unit;
    isShortNameManuallyEdited.value = true;
    form.clearErrors();
    form.name = unit.name;
    form.short_name = unit.short_name || '';
    form.allow_decimal = Boolean(unit.allow_decimal);
    form.description = unit.description || '';
    isModalOpen.value = true;
}

function closeModal() {
    isModalOpen.value = false;
    editingUnit.value = null;
    isShortNameManuallyEdited.value = false;
    form.reset();
    form.clearErrors();
}

function submitForm() {
    if (editingUnit.value) {
        form.put(route('units.update', editingUnit.value.id), {
            preserveScroll: true,
            onSuccess: () => {
                closeModal();
            },
        });
    } else {
        form.post(route('units.store'), {
            preserveScroll: true,
            onSuccess: () => {
                closeModal();
            },
        });
    }
}

function deleteUnit(unit) {
    deletingUnit.value = unit;
}

function executeDeleteUnit() {
    if (!deletingUnit.value) return;
    isDeleting.value = true;

    router.delete(route('units.destroy', deletingUnit.value.id), {
        preserveScroll: true,
        onSuccess: () => {
            deletingUnit.value = null;
        },
        onFinish: () => {
            isDeleting.value = false;
        },
    });
}
</script>

<template>
    <AppLayout>
        <Head title="Product Units" />

        <template #header>
            <div class="flex items-center justify-between gap-2 w-full">
                <div class="min-w-0">
                    <h1 class="text-base sm:text-lg md:text-xl font-extrabold text-slate-900 tracking-tight truncate">Product Units</h1>
                </div>
            </div>
        </template>

        <div class="space-y-4 sm:space-y-6">
            <!-- Metrics Cards (2x2 Grid on Mobile, 4-col on Desktop) -->
            <div class="grid grid-cols-2 lg:grid-cols-4 gap-2.5 sm:gap-4">
                <div class="bg-white p-3.5 sm:p-5 rounded-2xl border border-slate-200/80 shadow-xs flex flex-col justify-between">
                    <span class="text-[10px] sm:text-xs font-bold uppercase tracking-wider text-slate-400">Total Units</span>
                    <div class="text-base sm:text-2xl font-black text-slate-900 mt-1 sm:mt-2">
                        {{ metrics?.total_units || 0 }}
                    </div>
                </div>

                <div class="bg-white p-3.5 sm:p-5 rounded-2xl border border-slate-200/80 shadow-xs flex flex-col justify-between">
                    <span class="text-[10px] sm:text-xs font-bold uppercase tracking-wider text-indigo-500">Assigned Products</span>
                    <div class="text-base sm:text-2xl font-black text-indigo-600 mt-1 sm:mt-2">
                        {{ Number(metrics?.assigned_products || 0).toLocaleString() }}
                    </div>
                </div>

                <div class="bg-white p-3.5 sm:p-5 rounded-2xl border border-slate-200/80 shadow-xs flex flex-col justify-between">
                    <span class="text-[10px] sm:text-xs font-bold uppercase tracking-wider text-slate-400">Most Used Unit</span>
                    <div class="text-sm sm:text-xl font-black text-slate-900 mt-1 sm:mt-2 truncate">
                        {{ metrics?.top_unit_name || 'N/A' }}
                    </div>
                    <span v-if="metrics?.top_unit_count > 0" class="text-[10px] text-slate-500 font-semibold block mt-0.5 truncate">
                        {{ metrics.top_unit_count }} products
                    </span>
                </div>

                <div class="bg-white p-3.5 sm:p-5 rounded-2xl border border-slate-200/80 shadow-xs flex flex-col justify-between">
                    <span class="text-[10px] sm:text-xs font-bold uppercase tracking-wider text-emerald-500">Decimal Units</span>
                    <div class="text-base sm:text-2xl font-black text-emerald-600 mt-1 sm:mt-2">
                        {{ metrics?.decimal_units || 0 }}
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
                            placeholder="Search units (e.g. Pcs, Fit, Kg, Box)..."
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
                        <span>Add Product Unit</span>
                    </button>
                </div>
            </div>

            <!-- Units Table -->
            <div class="bg-white rounded-2xl border border-slate-200/80 shadow-xs overflow-hidden">
                <div class="overflow-x-auto custom-scrollbar">
                    <table class="w-full text-left text-xs min-w-[640px]">
                        <thead>
                            <tr class="bg-slate-50/80 border-b border-slate-200 text-slate-500 uppercase text-[10px] font-bold">
                                <th class="py-3 px-4 whitespace-nowrap">Unit Name</th>
                                <th class="py-3 px-4 whitespace-nowrap">Short Code</th>
                                <th class="py-3 px-4 text-center whitespace-nowrap">Decimal Qty</th>
                                <th class="py-3 px-4 text-center whitespace-nowrap">Assigned Products</th>
                                <th class="py-3 px-4 whitespace-nowrap">Description</th>
                                <th class="py-3 px-4 text-right whitespace-nowrap">Actions</th>
                            </tr>
                        </thead>
                        <tbody class="divide-y divide-slate-100">
                            <tr v-for="u in (units?.data || [])" :key="u.id" class="hover:bg-slate-50/70 transition-colors">
                                <td class="py-3.5 px-4 whitespace-nowrap">
                                    <div class="flex items-center gap-3">
                                        <div class="w-9 h-9 rounded-xl bg-gradient-to-tr from-indigo-600 to-indigo-500 text-white flex items-center justify-center font-black text-[11px] uppercase shrink-0 shadow-sm">
                                            {{ String(u.short_name || u.name || '').substring(0, 3) }}
                                        </div>
                                        <div>
                                            <span class="font-bold text-slate-900 text-sm block max-w-[180px] lg:max-w-[240px] truncate" :title="u.name">
                                                {{ u.name }}
                                            </span>
                                        </div>
                                    </div>
                                </td>

                                <td class="py-3.5 px-4 whitespace-nowrap">
                                    <span class="inline-flex items-center px-2.5 py-0.5 rounded-lg text-[11px] font-mono font-bold uppercase bg-slate-100 text-slate-700 border border-slate-200">
                                        {{ u.short_name }}
                                    </span>
                                </td>

                                <td class="py-3.5 px-4 text-center whitespace-nowrap">
                                    <span
                                        v-if="u.allow_decimal"
                                        class="inline-flex items-center px-2.5 py-0.5 rounded-full text-[11px] font-bold bg-emerald-50 text-emerald-700 border border-emerald-200"
                                    >
                                        Decimal (e.g. 1.5)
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
                                        v-if="u.products_count > 0"
                                        class="inline-flex items-center px-2.5 py-0.5 rounded-full text-[11px] font-bold bg-indigo-50 text-indigo-700 border border-indigo-100"
                                    >
                                        {{ u.products_count }} products
                                    </span>
                                    <span v-else class="text-slate-400 font-medium">0 products</span>
                                </td>

                                <td class="py-3.5 px-4 text-slate-500 max-w-[220px] lg:max-w-[300px] truncate" :title="u.description">
                                    {{ u.description ? (u.description.length > 55 ? u.description.slice(0, 55) + '...' : u.description) : '—' }}
                                </td>

                                <td class="py-3.5 px-4 text-right whitespace-nowrap">
                                    <ActionDropdown>
                                        <div class="p-1 space-y-0.5">
                                            <button
                                                @click="openEditModal(u)"
                                                type="button"
                                                class="w-full flex items-center gap-2 px-3 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50 hover:text-slate-900 rounded-lg transition text-left"
                                            >
                                                <svg class="w-4 h-4 text-slate-400" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                                                    <path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M11 5H6a2 2 0 00-2 2v11a2 2 0 002 2h11a2 2 0 002-2v-5m-1.414-9.414a2 2 0 112.828 2.828L11.828 15H9v-2.828l8.586-8.586z" />
                                                </svg>
                                                <span>Edit Unit</span>
                                            </button>

                                            <button
                                                @click="deleteUnit(u)"
                                                type="button"
                                                class="w-full flex items-center gap-2 px-3 py-2 text-xs font-medium text-rose-600 hover:bg-rose-50 rounded-lg transition text-left"
                                            >
                                                <svg class="w-4 h-4 text-rose-400" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                                                    <path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M19 7l-.867 12.142A2 2 0 0116.138 21H7.862a2 2 0 01-1.995-1.858L5 7m5 4v6m4-6v6m1-10V4a1 1 0 00-1-1h-4a1 1 0 00-1 1v3M4 7h16" />
                                                </svg>
                                                <span>Delete Unit</span>
                                            </button>
                                        </div>
                                    </ActionDropdown>
                                </td>
                            </tr>
                        </tbody>
                    </table>
                </div>

                <!-- Empty State -->
                <div v-if="(units?.data || []).length === 0" class="text-center py-16 px-4">
                    <div class="w-12 h-12 rounded-2xl bg-slate-100 text-slate-400 flex items-center justify-center mx-auto mb-3">
                        <svg class="w-6 h-6" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                            <path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M3 6h18M3 12h18M3 18h18" />
                        </svg>
                    </div>
                    <h3 class="text-sm font-bold text-slate-700">No product units found</h3>
                    <p class="text-xs text-slate-400 mt-1 max-w-sm mx-auto">Add measurement units like Pcs, Fit, Feet, Kg, Box, or Meter to assign to your products.</p>
                    <button
                        @click="openCreateModal"
                        class="mt-4 inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-indigo-600 hover:bg-indigo-700 text-white text-xs font-bold transition shadow-sm"
                    >
                        <svg class="w-4 h-4" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                            <path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M12 4v16m8-8H4" />
                        </svg>
                        <span>Add First Product Unit</span>
                    </button>
                </div>

                <!-- Pagination -->
                <div v-if="units?.links && units.links.length > 3" class="px-4 py-3 bg-slate-50 border-t border-slate-100 flex flex-col sm:flex-row items-center justify-between gap-3">
                    <span class="text-xs text-slate-500">
                        Showing {{ units.from || 0 }} to {{ units.to || 0 }} of {{ units.total || 0 }} units
                    </span>
                    <div class="flex items-center gap-1">
                        <Link
                            v-for="(link, i) in units.links"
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

        <!-- Create / Edit Product Unit Modal -->
        <Modal :show="isModalOpen" @close="closeModal" max-width="lg">
            <div class="p-6">
                <div class="flex items-center justify-between pb-4 border-b border-slate-100 mb-5">
                    <div>
                        <h2 class="text-base font-extrabold text-slate-900">
                            {{ editingUnit ? 'Edit Product Unit' : 'Add New Product Unit' }}
                        </h2>
                        <p class="text-xs text-slate-500 mt-0.5">
                            {{ editingUnit ? 'Update unit name, short code, and decimal settings' : 'Create units of measure like Pcs, Fit, Feet, Kg, Box, or Meter' }}
                        </p>
                    </div>
                    <button @click="closeModal" class="text-slate-400 hover:text-slate-600 rounded-lg p-1 transition">
                        <svg class="w-5 h-5" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                            <path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M6 18L18 6M6 6l12 12" />
                        </svg>
                    </button>
                </div>

                <!-- Quick Presets (Create mode only) -->
                <div v-if="!editingUnit" class="mb-4">
                    <span class="block text-[11px] font-bold uppercase tracking-wider text-slate-400 mb-2">Quick Select Common Unit</span>
                    <div class="flex flex-wrap gap-1.5">
                        <button
                            v-for="preset in UNIT_PRESETS"
                            :key="preset.short_name"
                            type="button"
                            @click="applyPreset(preset)"
                            class="px-2.5 py-1 rounded-lg text-[11px] font-semibold border transition-all cursor-pointer"
                            :class="form.short_name.toLowerCase() === preset.short_name
                                ? 'bg-indigo-600 text-white border-indigo-600 shadow-xs'
                                : 'bg-slate-50 text-slate-700 border-slate-200 hover:border-indigo-300 hover:bg-indigo-50/60'"
                        >
                            {{ preset.name }} ({{ preset.short_name.toUpperCase() }})
                        </button>
                    </div>
                </div>

                <form @submit.prevent="submitForm" class="space-y-4">
                    <div class="grid grid-cols-1 sm:grid-cols-2 gap-4">
                        <div>
                            <label class="block text-xs font-bold text-slate-700 mb-1">
                                Unit Name <span class="text-rose-500">*</span>
                            </label>
                            <input
                                type="text"
                                v-model="form.name"
                                @input="handleNameInput"
                                placeholder="e.g. Pieces, Fit, Feet, Kilogram"
                                class="w-full px-3.5 py-2 rounded-xl text-xs border border-slate-200 focus:border-indigo-500 focus:ring-2 focus:ring-indigo-100"
                                required
                            />
                            <span v-if="form.errors.name" class="text-[11px] text-rose-500 font-medium mt-1 block">
                                {{ form.errors.name }}
                            </span>
                        </div>

                        <div>
                            <label class="block text-xs font-bold text-slate-700 mb-1">
                                Short Name / Code <span class="text-rose-500">*</span>
                            </label>
                            <input
                                type="text"
                                :value="form.short_name"
                                @input="handleShortNameInput"
                                placeholder="e.g. Pcs, Fit, Ft, Kg"
                                class="w-full px-3.5 py-2 rounded-xl text-xs font-mono uppercase border border-slate-200 focus:border-indigo-500 focus:ring-2 focus:ring-indigo-100"
                                required
                            />
                            <span v-if="form.errors.short_name" class="text-[11px] text-rose-500 font-medium mt-1 block">
                                {{ form.errors.short_name }}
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
                                    Enable for fractional measurements like Fit / Feet (2.5 fit), Kilogram (1.25 kg), or Meter. Leave off for whole-number units like Pcs or Box.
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
                            placeholder="Optional notes about how this unit is measured or sold"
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
                            <span>{{ form.processing ? 'Saving...' : (editingUnit ? 'Update Unit' : 'Save Unit') }}</span>
                        </button>
                    </div>
                </form>
            </div>
        </Modal>

        <!-- Delete Confirmation Modal -->
        <ConfirmationModal
            :show="!!deletingUnit"
            title="Delete Product Unit"
            :item-name="deletingUnit ? `${deletingUnit.name} (${String(deletingUnit.short_name || '').toUpperCase()})` : ''"
            message="Are you sure you want to delete this unit? Existing products using this unit will keep their current label."
            confirm-text="Delete Unit"
            :processing="isDeleting"
            @confirm="executeDeleteUnit"
            @close="deletingUnit = null"
        />
    </AppLayout>
</template>
