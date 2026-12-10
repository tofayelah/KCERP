<script setup>
import { Head, Link } from '@inertiajs/vue3';
import AppLayout from '@/Layouts/AppLayout.vue';

defineProps({
    page_title: String,
    locked_module: Object,
    current_plan: Object,
    recommended_plans: {
        type: Array,
        default: () => [],
    },
});
</script>

<template>
    <AppLayout :title="page_title || 'Module Locked'">
        <Head :title="page_title || 'Module Locked'" />

        <div class="max-w-3xl mx-auto py-8 sm:py-12">
            <div class="bg-white rounded-3xl border border-slate-200/90 shadow-xl overflow-hidden">
                <!-- Executive Lock Header -->
                <div class="bg-gradient-to-br from-slate-900 via-indigo-950 to-slate-900 px-6 sm:px-8 py-8 text-white relative overflow-hidden">
                    <div class="absolute -top-16 -right-16 w-56 h-56 rounded-full bg-indigo-500/20 blur-3xl pointer-events-none"></div>

                    <div class="relative z-10 flex flex-col sm:flex-row sm:items-center gap-4">
                        <div class="w-14 h-14 rounded-2xl bg-amber-500/20 border border-amber-400/40 flex items-center justify-center text-amber-300 shrink-0 shadow-inner">
                            <svg class="w-7 h-7" fill="none" viewBox="0 0 24 24" stroke="currentColor" stroke-width="2">
                                <path stroke-linecap="round" stroke-linejoin="round" d="M12 15v2m-6 4h12a2 2 0 002-2v-6a2 2 0 00-2-2H6a2 2 0 00-2 2v6a2 2 0 002 2zm10-10V7a4 4 0 00-8 0v4h8z" />
                            </svg>
                        </div>

                        <div class="space-y-1">
                            <div class="flex flex-wrap items-center gap-2">
                                <span class="px-2.5 py-0.5 rounded-full text-[10px] font-extrabold uppercase tracking-wider bg-amber-400/20 text-amber-200 border border-amber-400/30">
                                    Subscription Upgrade Required
                                </span>
                                <span v-if="current_plan" class="px-2.5 py-0.5 rounded-full text-[10px] font-bold bg-white/10 text-slate-200 border border-white/15">
                                    Current Plan: {{ current_plan.name }}
                                </span>
                            </div>
                            <h1 class="text-2xl font-black tracking-tight">
                                {{ locked_module?.label || 'Module' }} is Locked
                            </h1>
                            <p class="text-xs sm:text-sm text-slate-300 leading-relaxed max-w-xl">
                                {{ locked_module?.description || 'This ERP module is not included in your active subscription tier.' }}
                            </p>
                        </div>
                    </div>
                </div>

                <!-- Recommended Upgrade Options -->
                <div class="p-6 sm:p-8 space-y-6">
                    <div class="rounded-2xl bg-amber-50/70 border border-amber-200/80 p-4 text-xs text-amber-900 leading-relaxed">
                        Your workspace is currently on the <strong>{{ current_plan?.name || 'Active' }}</strong> plan, which does not include access to
                        <strong>{{ locked_module?.label || 'this module' }}</strong>. Upgrade your plan below to unlock it immediately.
                    </div>

                    <div v-if="recommended_plans.length > 0" class="space-y-3">
                        <h3 class="text-xs font-extrabold uppercase tracking-wider text-slate-500">
                            Plans That Unlock {{ locked_module?.label }}
                        </h3>

                        <div class="grid grid-cols-1 sm:grid-cols-2 gap-3">
                            <div
                                v-for="plan in recommended_plans"
                                :key="plan.id"
                                class="p-4 rounded-2xl border border-indigo-200/80 bg-indigo-50/40 flex items-center justify-between gap-3"
                            >
                                <div>
                                    <div class="text-sm font-extrabold text-slate-900">{{ plan.name }}</div>
                                    <div class="text-[11px] text-slate-500 mt-0.5">Includes {{ locked_module?.label }} &amp; higher quotas</div>
                                </div>
                                <div class="text-right shrink-0">
                                    <div class="text-base font-black font-mono text-indigo-700">
                                        ৳{{ Math.round(plan.price_bdt || 0).toLocaleString() }}
                                    </div>
                                    <div class="text-[10px] text-slate-500">/ month</div>
                                </div>
                            </div>
                        </div>
                    </div>

                    <div class="pt-4 border-t border-slate-100 flex flex-col sm:flex-row items-stretch sm:items-center justify-between gap-3">
                        <Link
                            :href="route('dashboard')"
                            class="px-4 py-2.5 rounded-xl bg-slate-100 hover:bg-slate-200 text-slate-700 text-xs font-bold text-center transition"
                        >
                            &larr; Back to Dashboard
                        </Link>

                        <Link
                            :href="route('subscription.index')"
                            class="inline-flex items-center justify-center gap-2 px-6 py-2.5 rounded-xl bg-indigo-600 hover:bg-indigo-700 text-white text-xs font-bold shadow-md shadow-indigo-600/25 transition"
                        >
                            <svg class="w-4 h-4" fill="none" viewBox="0 0 24 24" stroke="currentColor" stroke-width="2">
                                <path stroke-linecap="round" stroke-linejoin="round" d="M13 10V3L4 14h7v7l9-11h-7z" />
                            </svg>
                            <span>Upgrade Plan Now</span>
                        </Link>
                    </div>
                </div>
            </div>
        </div>
    </AppLayout>
</template>
