<script setup>
import { Head, Link } from '@inertiajs/vue3';
import AppLayout from '@/Layouts/AppLayout.vue';
import CurrencyDisplay from '@/Components/CurrencyDisplay.vue';
import { amountToWords } from '@/Utils/amountToWords';

const props = defineProps({
    page_title: String,
    entry: Object,
});

function printVoucher() {
    window.print();
}
</script>

<template>
    <AppLayout :title="page_title">
        <template #header>
            <div class="flex items-center justify-between w-full print:hidden">
                <div>
                    <h2 class="text-xl font-bold text-slate-900 tracking-tight">Journal Voucher {{ entry.entry_number }}</h2>
                    <p class="text-xs text-slate-500 mt-0.5">Recorded on {{ entry.entry_date }} · Double-entry audit ledger</p>
                </div>
                <div class="flex items-center gap-2">
                    <Link
                        :href="route('journal.index')"
                        class="px-3 py-1.5 text-xs font-semibold bg-white border border-slate-200 text-slate-700 hover:bg-slate-50 rounded-lg transition-all"
                    >
                        &larr; All Entries
                    </Link>
                    <button
                        type="button"
                        @click="printVoucher"
                        class="px-3.5 py-1.5 text-xs font-semibold bg-slate-900 hover:bg-slate-800 text-white rounded-lg transition-all inline-flex items-center gap-1.5 cursor-pointer"
                    >
                        <svg class="w-4 h-4" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                            <path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M17 17h2a2 2 0 002-2v-4a2 2 0 00-2-2H5a2 2 0 00-2 2v4a2 2 0 002 2h2m2 4h6a2 2 0 002-2v-4a2 2 0 00-2-2H9a2 2 0 00-2 2v4a2 2 0 002 2zm8-12V5a2 2 0 00-2-2H9a2 2 0 00-2 2v4h10z" />
                        </svg>
                        <span>Print Voucher</span>
                    </button>
                </div>
            </div>
        </template>

        <div class="max-w-4xl mx-auto">
            <div class="bg-white rounded-lg border border-slate-200 border-t-4 border-t-slate-900 p-6 md:p-8 space-y-6">
                <!-- Modern Voucher Header -->
                <div class="border-b border-slate-200 pb-5 flex flex-col sm:flex-row sm:items-start sm:justify-between gap-4">
                    <div>
                        <div class="text-[10.5px] font-bold uppercase tracking-[0.12em] text-slate-500">
                            General Journal Voucher
                        </div>
                        <h1 class="text-2xl font-extrabold text-slate-900 font-mono tracking-tight mt-0.5">
                            {{ entry.entry_number }}
                        </h1>
                        <p class="text-xs text-slate-500 mt-1">
                            Entry Date: <span class="font-mono font-semibold text-slate-800">{{ entry.entry_date }}</span>
                        </p>
                    </div>

                    <div class="text-left sm:text-right text-xs space-y-1">
                        <div>
                            <span class="text-slate-500">Prepared By: </span>
                            <span class="font-semibold text-slate-900">{{ entry.creator?.name || 'System Auto' }}</span>
                        </div>
                        <div v-if="entry.fiscal_year">
                            <span class="text-slate-500">Fiscal Period: </span>
                            <span class="font-semibold text-slate-900">{{ entry.fiscal_year.title }}</span>
                        </div>
                        <div v-if="entry.source_type">
                            <span class="text-slate-500">Source Ref: </span>
                            <span class="font-mono font-semibold text-slate-900">{{ entry.source_type }} #{{ entry.source_id }}</span>
                        </div>
                    </div>
                </div>

                <!-- Narration Block -->
                <div class="bg-slate-50 p-4 rounded-lg border border-slate-200">
                    <p class="text-[10px] font-bold uppercase tracking-wider text-slate-500 mb-1">Narration / Voucher Purpose</p>
                    <p class="text-xs text-slate-900 font-medium whitespace-pre-wrap leading-relaxed">{{ entry.narration }}</p>
                </div>

                <!-- Transaction Lines Table -->
                <div class="overflow-x-auto border border-slate-200 rounded-lg">
                    <table class="w-full text-left border-collapse text-xs">
                        <thead>
                            <tr class="bg-slate-900 text-[10.5px] font-semibold uppercase tracking-wider text-slate-100">
                                <th class="py-2.5 px-4 w-2/12">Account Code</th>
                                <th class="py-2.5 px-4 w-4/12">Account Title</th>
                                <th class="py-2.5 px-4 w-2/12">Memo</th>
                                <th class="py-2.5 px-4 w-2/12 text-right">Debit</th>
                                <th class="py-2.5 px-4 w-2/12 text-right">Credit</th>
                            </tr>
                        </thead>
                        <tbody class="divide-y divide-slate-100 font-mono">
                            <tr
                                v-for="line in entry.lines"
                                :key="line.id"
                                class="even:bg-slate-50/70"
                            >
                                <td class="py-2.5 px-4 font-bold text-slate-900">
                                    {{ line.account?.account_code }}
                                </td>
                                <td class="py-2.5 px-4 font-sans font-semibold text-slate-900">
                                    {{ line.account?.name }}
                                    <span class="ml-1 text-[10px] uppercase font-mono font-normal text-slate-500">· {{ line.account?.type }}</span>
                                </td>
                                <td class="py-2.5 px-4 font-sans text-slate-600 text-[11px]">
                                    {{ line.memo || '—' }}
                                </td>
                                <td class="py-2.5 px-4 text-right font-bold tabular-nums text-slate-900">
                                    <span v-if="parseFloat(line.debit) > 0">
                                        <CurrencyDisplay :amount="line.debit" />
                                    </span>
                                    <span v-else class="text-slate-300">—</span>
                                </td>
                                <td class="py-2.5 px-4 text-right font-bold tabular-nums text-slate-900">
                                    <span v-if="parseFloat(line.credit) > 0">
                                        <CurrencyDisplay :amount="line.credit" />
                                    </span>
                                    <span v-else class="text-slate-300">—</span>
                                </td>
                            </tr>
                        </tbody>
                        <tfoot>
                            <tr class="bg-slate-50 font-bold border-t-2 border-slate-300 text-xs">
                                <td colspan="3" class="py-3 px-4 text-right uppercase tracking-wider text-slate-700">
                                    Total Balanced Volume
                                </td>
                                <td class="py-3 px-4 text-right font-mono tabular-nums text-slate-900">
                                    <CurrencyDisplay :amount="entry.total_debit" />
                                </td>
                                <td class="py-3 px-4 text-right font-mono tabular-nums text-slate-900">
                                    <CurrencyDisplay :amount="entry.total_credit" />
                                </td>
                            </tr>
                        </tfoot>
                    </table>
                </div>

                <!-- Amount in Words -->
                <div class="p-3.5 bg-slate-50 border border-slate-200 rounded-lg">
                    <div class="text-[10px] font-bold uppercase tracking-wider text-slate-500 mb-1">
                        Balanced Amount in Words
                    </div>
                    <div class="text-xs font-semibold text-slate-900">
                        {{ amountToWords(entry.total_debit) }}
                    </div>
                </div>

                <!-- Footer Signatures -->
                <div class="pt-12 grid grid-cols-3 gap-8 text-center text-[11px] font-semibold text-slate-600">
                    <div class="border-t border-slate-400 pt-2">Prepared By</div>
                    <div class="border-t border-slate-400 pt-2">Verified By (Accounts)</div>
                    <div class="border-t border-slate-400 pt-2">Approved Signatory</div>
                </div>
            </div>
        </div>
    </AppLayout>
</template>
