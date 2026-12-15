import { defineConfig } from 'vite';
import vue from '@vitejs/plugin-vue';
import path from 'path';
import { fileURLToPath } from 'url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));

export default defineConfig({
    plugins: [
        vue({
            template: {
                transformAssetUrls: {
                    base: null,
                    includeAbsolute: false,
                },
            },
        }),
    ],
    resolve: {
        alias: {
            '@': path.resolve(__dirname, './resources/js'),
        },
        dedupe: ['vue', '@inertiajs/vue3'],
    },
    optimizeDeps: {
        entries: ['resources/js/app.js', 'resources/js/Pages/**/*.vue'],
        include: [
            'vue',
            '@inertiajs/vue3',
            'ziggy-js',
            'axios',
            'dayjs',
            'dayjs/plugin/customParseFormat',
            'dayjs/plugin/isSameOrAfter',
            'dayjs/plugin/isSameOrBefore',
            'dayjs/plugin/relativeTime',
            'vue3-apexcharts',
            'lucide-vue-next',
            'jsbarcode',
            'html5-qrcode',
            'jspdf',
            'jspdf-autotable',
            '@tiptap/vue-3',
            '@tiptap/starter-kit',
            '@tiptap/extension-link',
            '@tiptap/extension-underline',
            'firebase/app',
            'firebase/auth',
            'firebase/firestore',
        ],
    },
    server: {
        host: '0.0.0.0',
        port: 3000,
        allowedHosts: true,
    },
    build: {
        outDir: 'dist',
        manifest: true,
        rollupOptions: {
            input: 'resources/js/app.js',
        },
    },
});
