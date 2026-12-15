import './bootstrap';
import '../css/app.css';

import { createApp, h } from 'vue';
import { createInertiaApp, router } from '@inertiajs/vue3';
import { ZiggyVue, route as ziggyRoute } from 'ziggy-js';
import VueApexCharts from 'vue3-apexcharts';
import { formatDate, formatDateTime, formatHumanDate, formatRelative, daysRemaining, isExpired, dayjs } from './Utils/date';
import { t, currentLang, toggleLang, setLang } from './Utils/translations';

const appName = 'InoManage - Cloud Inventory Management Software';
const pages = import.meta.glob('./Pages/**/*.vue');

function resolvePage(name) {
    const path = `./Pages/${name}.vue`;
    const importer = pages[path];
    if (!importer) {
        throw new Error(`Inertia page not found: ${path}`);
    }
    return typeof importer === 'function' ? importer() : importer;
}

function syncZiggy(ziggyProps, pageUrl = null) {
    if (typeof window === 'undefined') return;
    if (ziggyProps && typeof ziggyProps === 'object') {
        window.Ziggy = ziggyProps;
    }
    if (window.Ziggy && pageUrl) {
        try {
            window.Ziggy = {
                ...window.Ziggy,
                location: new URL(pageUrl, window.location.origin).href,
            };
        } catch {
            // Keep existing location if URL construction fails
        }
    }
}

if (typeof window !== 'undefined') {
    window.route = (name, params, absolute = false, config = window.Ziggy) => {
        return ziggyRoute(name, params, absolute, config);
    };

    router.on('beforeUpdate', (event) => {
        const nextPage = event?.detail?.page;
        if (nextPage) {
            syncZiggy(nextPage.props?.ziggy, nextPage.url);
        }
    });

    router.on('navigate', (event) => {
        const nextPage = event?.detail?.page;
        if (nextPage) {
            syncZiggy(nextPage.props?.ziggy, nextPage.url);
        }
    });
}

createInertiaApp({
    title: (title) => (title ? `${title} - ${appName}` : appName),
    resolve: (name) => resolvePage(name),
    setup({ el, App, props, plugin }) {
        if (typeof window !== 'undefined' && props?.initialPage?.props?.ziggy) {
            syncZiggy(props.initialPage.props.ziggy, props.initialPage.url);
        }
        const app = createApp({ render: () => h(App, props) });
        app.config.globalProperties.$date = {
            format: formatDate,
            dateTime: formatDateTime,
            human: formatHumanDate,
            relative: formatRelative,
            daysRemaining,
            isExpired,
            dayjs,
        };
        app.config.globalProperties.$t = t;
        app.config.globalProperties.$lang = currentLang;
        app.config.globalProperties.$toggleLang = toggleLang;
        app.config.globalProperties.$setLang = setLang;
        const relativeRoute = (name, params, absolute = false, config = window.Ziggy) =>
            ziggyRoute(name, params, absolute, config);

        app.use(plugin)
            .use(ZiggyVue, () => window.Ziggy)
            .use(VueApexCharts);

        app.config.globalProperties.route = relativeRoute;
        app.provide('route', relativeRoute);

        app.config.errorHandler = (err, instance, info) => {
            const msg = String(err?.message || err || '');
            if (
                typeof window !== 'undefined' &&
                (msg.includes('createProvider') ||
                    msg.includes('Failed to fetch dynamically imported module') ||
                    msg.includes('Importing a module script failed'))
            ) {
                const key = 'inomanage_stale_chunk_reload';
                const last = Number(sessionStorage.getItem(key) || 0);
                if (Date.now() - last > 10000) {
                    sessionStorage.setItem(key, String(Date.now()));
                    window.location.reload();
                    return;
                }
            }
            console.error('[App Error]', info, err);
        };

        return app.mount(el);
    },
    progress: {
        delay: 0,
        color: '#6366f1',
        includeCSS: true,
        showSpinner: true,
    },
});

// Enable smooth horizontal wheel scrolling on table overflow containers
if (typeof window !== 'undefined') {
    window.addEventListener('wheel', (e) => {
        if (e.ctrlKey || e.altKey) return;
        const target = e.target;
        if (!target) return;
        const container = target.closest('.overflow-x-auto');
        if (!container) return;
        if (container.scrollWidth > container.clientWidth && Math.abs(e.deltaY) > Math.abs(e.deltaX)) {
            if (container.scrollHeight <= container.clientHeight + 10) {
                container.scrollLeft += e.deltaY;
            }
        }
    }, { passive: true });
}
