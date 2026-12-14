<script setup>
import { ref, computed, watch, nextTick, onMounted, onBeforeUnmount } from 'vue';

const props = defineProps({
    modelValue: { type: [String, Number], default: '' },
    options: { type: Array, default: () => [] },
    placeholder: { type: String, default: 'Type to search...' },
    emptyText: { type: String, default: 'No matching option found' },
    required: { type: Boolean, default: false },
    allowClear: { type: Boolean, default: true },
    quickAddLabel: { type: String, default: '' },
});

const emit = defineEmits(['update:modelValue', 'change', 'advance', 'quick-add']);

const rootRef = ref(null);
const inputRef = ref(null);
const listRef = ref(null);
const isOpen = ref(false);
const query = ref('');
const isTyping = ref(false);
const highlightedIndex = ref(0);

const selectedOption = computed(() => {
    if (props.modelValue === '' || props.modelValue === null || props.modelValue === undefined) {
        return null;
    }
    return props.options.find((opt) => String(opt.value) === String(props.modelValue)) || null;
});

const displayValue = computed(() => {
    if (isTyping.value) return query.value;
    return selectedOption.value ? selectedOption.value.label : '';
});

const filteredOptions = computed(() => {
    const q = query.value.trim().toLowerCase();
    if (!isTyping.value || !q) return props.options;

    const startsMatches = [];
    const wordStartsMatches = [];
    const containsMatches = [];

    for (const opt of props.options) {
        const label = String(opt.label || '').toLowerCase();
        const meta = String(opt.meta || '').toLowerCase();
        const searchStr = String(opt.searchText || `${label} ${meta}`).toLowerCase();

        if (label.startsWith(q) || meta.startsWith(q)) {
            startsMatches.push(opt);
        } else if (
            label.split(/[\s\-_/]+/).some((w) => w.startsWith(q)) ||
            meta.split(/[\s\-_/]+/).some((w) => w.startsWith(q))
        ) {
            wordStartsMatches.push(opt);
        } else if (searchStr.includes(q)) {
            containsMatches.push(opt);
        }
    }

    return [...startsMatches, ...wordStartsMatches, ...containsMatches];
});

watch(filteredOptions, (list) => {
    if (highlightedIndex.value >= list.length) {
        highlightedIndex.value = Math.max(0, list.length - 1);
    }
});

watch(
    () => props.modelValue,
    () => {
        if (!isTyping.value) {
            query.value = selectedOption.value ? selectedOption.value.label : '';
        }
    }
);

function openDropdown() {
    isOpen.value = true;
    const currentIdx = filteredOptions.value.findIndex(
        (opt) => String(opt.value) === String(props.modelValue)
    );
    highlightedIndex.value = currentIdx >= 0 ? currentIdx : 0;
}

function closeDropdown() {
    isOpen.value = false;
    isTyping.value = false;
    query.value = selectedOption.value ? selectedOption.value.label : '';
}

function handleFocus(e) {
    openDropdown();
    nextTick(() => {
        e.target?.select?.();
    });
}

function handleInput(e) {
    query.value = e.target.value;
    isTyping.value = true;
    isOpen.value = true;
    highlightedIndex.value = 0;
    if (query.value.trim() === '' && props.allowClear) {
        emit('update:modelValue', '');
        emit('change', '');
    }
}

function selectOption(opt, shouldAdvance = false, shiftKey = false) {
    if (!opt) return;
    emit('update:modelValue', opt.value);
    emit('change', opt.value);
    isTyping.value = false;
    query.value = opt.label;
    isOpen.value = false;
    if (shouldAdvance) {
        nextTick(() => {
            emit('advance', { shiftKey, sourceEl: inputRef.value });
        });
    }
}

function clearSelection() {
    emit('update:modelValue', '');
    emit('change', '');
    query.value = '';
    isTyping.value = true;
    isOpen.value = true;
    highlightedIndex.value = 0;
    nextTick(() => {
        inputRef.value?.focus();
    });
}

function scrollHighlightedIntoView() {
    nextTick(() => {
        const listEl = listRef.value;
        if (!listEl) return;
        const activeEl = listEl.querySelector(`[data-option-idx="${highlightedIndex.value}"]`);
        activeEl?.scrollIntoView?.({ block: 'nearest' });
    });
}

function handleKeyDown(e) {
    if (e.key === 'ArrowDown') {
        e.preventDefault();
        if (!isOpen.value) {
            openDropdown();
            return;
        }
        if (filteredOptions.value.length > 0) {
            highlightedIndex.value = (highlightedIndex.value + 1) % filteredOptions.value.length;
            scrollHighlightedIntoView();
        }
        return;
    }

    if (e.key === 'ArrowUp') {
        e.preventDefault();
        if (!isOpen.value) {
            openDropdown();
            return;
        }
        if (filteredOptions.value.length > 0) {
            highlightedIndex.value =
                (highlightedIndex.value - 1 + filteredOptions.value.length) % filteredOptions.value.length;
            scrollHighlightedIntoView();
        }
        return;
    }

    if (e.key === 'Escape') {
        if (isOpen.value) {
            e.preventDefault();
            e.stopPropagation();
            closeDropdown();
        }
        return;
    }

    if (e.key === 'Tab') {
        if (isOpen.value && isTyping.value && filteredOptions.value.length > 0) {
            selectOption(filteredOptions.value[highlightedIndex.value] || filteredOptions.value[0], false);
        } else {
            closeDropdown();
        }
        return;
    }

    if (e.key === 'Enter' || e.code === 'NumpadEnter') {
        e.preventDefault();
        e.stopPropagation();
        if (isOpen.value && filteredOptions.value.length > 0) {
            const pick = filteredOptions.value[highlightedIndex.value] || filteredOptions.value[0];
            if (isTyping.value || !selectedOption.value || String(pick.value) !== String(props.modelValue)) {
                selectOption(pick, true, e.shiftKey);
                return;
            }
        }
        closeDropdown();
        emit('advance', { shiftKey: e.shiftKey, sourceEl: inputRef.value });
    }
}

function handleOutsideMouseDown(e) {
    if (rootRef.value && !rootRef.value.contains(e.target)) {
        closeDropdown();
    }
}

function handleQuickAddClick() {
    const typed = isTyping.value ? query.value.trim() : '';
    closeDropdown();
    emit('quick-add', typed);
}

onMounted(() => {
    document.addEventListener('mousedown', handleOutsideMouseDown);
});

onBeforeUnmount(() => {
    document.removeEventListener('mousedown', handleOutsideMouseDown);
});

defineExpose({
    focus: () => inputRef.value?.focus(),
});
</script>

<template>
    <div ref="rootRef" class="relative">
        <div class="relative flex items-center">
            <input
                ref="inputRef"
                type="text"
                :value="displayValue"
                :placeholder="placeholder"
                :required="required && !selectedOption"
                autocomplete="off"
                data-searchable-select="true"
                @focus="handleFocus"
                @input="handleInput"
                @keydown="handleKeyDown"
                class="w-full pl-2.5 pr-12 py-2 bg-white border border-slate-200 rounded-lg text-xs text-slate-800 font-medium placeholder-slate-400 focus:border-indigo-500 focus:ring-2 focus:ring-indigo-500/20 focus:outline-none"
            />

            <div class="absolute right-1.5 flex items-center gap-0.5">
                <button
                    v-if="allowClear && (selectedOption || (isTyping && query))"
                    type="button"
                    tabindex="-1"
                    @mousedown.prevent="clearSelection"
                    title="Clear selection"
                    class="p-1 text-slate-400 hover:text-slate-600 rounded cursor-pointer"
                >
                    <svg class="w-3.5 h-3.5" fill="none" viewBox="0 0 24 24" stroke="currentColor" stroke-width="2">
                        <path stroke-linecap="round" stroke-linejoin="round" d="M6 18L18 6M6 6l12 12" />
                    </svg>
                </button>
                <button
                    type="button"
                    tabindex="-1"
                    @mousedown.prevent="isOpen ? closeDropdown() : (inputRef?.focus(), openDropdown())"
                    title="Toggle options"
                    class="p-1 text-slate-400 hover:text-slate-600 rounded cursor-pointer"
                >
                    <svg
                        class="w-3.5 h-3.5 transition-transform"
                        :class="isOpen ? 'rotate-180' : ''"
                        fill="none"
                        viewBox="0 0 24 24"
                        stroke="currentColor"
                        stroke-width="2"
                    >
                        <path stroke-linecap="round" stroke-linejoin="round" d="M19 9l-7 7-7-7" />
                    </svg>
                </button>
            </div>
        </div>

        <!-- Dropdown Panel -->
        <div
            v-if="isOpen"
            ref="listRef"
            class="absolute left-0 right-0 mt-1 max-h-52 overflow-y-auto bg-white border border-slate-200 rounded-lg shadow-lg z-40 py-1 text-xs"
        >
            <template v-if="filteredOptions.length > 0">
                <button
                    v-for="(opt, idx) in filteredOptions"
                    :key="opt.value"
                    type="button"
                    tabindex="-1"
                    :data-option-idx="idx"
                    @mousedown.prevent="selectOption(opt, false)"
                    @mouseenter="highlightedIndex = idx"
                    class="w-full px-3 py-2 text-left flex items-center justify-between gap-2 transition-colors cursor-pointer"
                    :class="[
                        idx === highlightedIndex ? 'bg-indigo-50 text-indigo-900' : 'text-slate-700 hover:bg-slate-50',
                        String(opt.value) === String(modelValue) ? 'font-bold' : 'font-medium',
                    ]"
                >
                    <span class="truncate">{{ opt.label }}</span>
                    <span v-if="opt.meta" class="font-mono text-[11px] text-slate-400 shrink-0">
                        {{ opt.meta }}
                    </span>
                </button>
            </template>

            <div v-else class="px-3 py-2.5 text-center text-slate-500">
                <p class="text-[11px]">{{ emptyText }}</p>
                <button
                    v-if="quickAddLabel"
                    type="button"
                    tabindex="-1"
                    @mousedown.prevent="handleQuickAddClick"
                    class="mt-1.5 text-xs font-semibold text-indigo-600 hover:text-indigo-800 cursor-pointer"
                >
                    + {{ quickAddLabel }}
                </button>
            </div>
        </div>
    </div>
</template>
