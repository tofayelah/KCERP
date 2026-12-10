<script setup>
import { ref, watch, onBeforeUnmount, nextTick } from 'vue';
import { Html5Qrcode, Html5QrcodeSupportedFormats } from 'html5-qrcode';
import { playScanSuccess, playScanError } from '@/Utils/sound';

const props = defineProps({
    open: {
        type: Boolean,
        default: false,
    },
    title: {
        type: String,
        default: 'Scan Barcode with Camera',
    },
});

const emit = defineEmits(['update:open', 'scan']);

const scannerContainerId = `pos-camera-barcode-reader-${Math.random().toString(36).slice(2, 9)}`;
const isRunning = ref(false);
const isStarting = ref(false);
const errorMessage = ref('');
const errorType = ref(''); // 'permission' | 'not_found' | 'unsupported' | 'other'
const cameras = ref([]);
const currentCameraIndex = ref(0);
const torchEnabled = ref(false);
const hasTorch = ref(false);
const manualCode = ref('');
const imageScanLoading = ref(false);
const fileInputRef = ref(null);

let html5QrCode = null;
let startToken = 0;

const supportedFormats = [
    Html5QrcodeSupportedFormats.CODE_128,
    Html5QrcodeSupportedFormats.CODE_39,
    Html5QrcodeSupportedFormats.EAN_13,
    Html5QrcodeSupportedFormats.EAN_8,
    Html5QrcodeSupportedFormats.UPC_A,
    Html5QrcodeSupportedFormats.UPC_E,
    Html5QrcodeSupportedFormats.QR_CODE,
    Html5QrcodeSupportedFormats.DATA_MATRIX,
];

function classifyCameraError(err) {
    const raw = typeof err === 'string' ? err : `${err?.name || ''} ${err?.message || ''}`;
    const lower = raw.toLowerCase();

    if (
        lower.includes('notallowederror') ||
        lower.includes('permission denied') ||
        lower.includes('permission dismissed') ||
        lower.includes('permissions policy') ||
        lower.includes('not allowed')
    ) {
        return {
            type: 'permission',
            message:
                'Camera permission was denied or blocked by the browser. Please allow camera access in your browser address bar and click Retry, or scan from an image / enter the barcode below.',
        };
    }

    if (
        lower.includes('notfounderror') ||
        lower.includes('requested device not found') ||
        lower.includes('no camera') ||
        lower.includes('devicesnotfound')
    ) {
        return {
            type: 'not_found',
            message:
                'No camera device was detected on this device. You can upload a barcode photo or enter the barcode manually below.',
        };
    }

    if (lower.includes('notreadableerror') || lower.includes('trackstarterror') || lower.includes('in use')) {
        return {
            type: 'other',
            message:
                'Camera is currently being used by another application. Close other camera apps and click Retry, or enter the barcode below.',
        };
    }

    return {
        type: 'other',
        message:
            'Could not start the camera scanner. Please check browser camera permissions, or use image scan / manual barcode entry below.',
    };
}

function ensureQrInstance() {
    if (!html5QrCode) {
        html5QrCode = new Html5Qrcode(scannerContainerId, {
            formatsToSupport: supportedFormats,
            verbose: false,
        });
    }
    return html5QrCode;
}

async function refreshCameraList() {
    try {
        if (!navigator?.mediaDevices?.enumerateDevices) return;
        const allDevices = await navigator.mediaDevices.enumerateDevices();
        const videoInputs = allDevices
            .filter((d) => d.kind === 'videoinput' && d.deviceId)
            .map((d, idx) => ({
                id: d.deviceId,
                label: d.label || `Camera ${idx + 1}`,
            }));
        if (videoInputs.length > 0) {
            cameras.value = videoInputs;
        }
    } catch {
        // Ignore device enumeration errors
    }
}

async function startScanner(preferredDeviceId = null) {
    const token = ++startToken;
    errorMessage.value = '';
    errorType.value = '';
    isStarting.value = true;

    await nextTick();
    if (token !== startToken || !props.open) {
        isStarting.value = false;
        return;
    }

    const elem = document.getElementById(scannerContainerId);
    if (!elem) {
        isStarting.value = false;
        return;
    }

    if (typeof navigator === 'undefined' || !navigator.mediaDevices || typeof navigator.mediaDevices.getUserMedia !== 'function') {
        isStarting.value = false;
        isRunning.value = false;
        errorType.value = 'unsupported';
        errorMessage.value =
            'Live camera access is not available in this browser context. You can scan from an image or enter the barcode manually below.';
        return;
    }

    try {
        await stopScanner();
        const scanner = ensureQrInstance();

        const config = {
            fps: 15,
            qrbox: { width: 260, height: 160 },
            aspectRatio: 1.333,
        };

        const cameraTargets = preferredDeviceId
            ? [preferredDeviceId]
            : [{ facingMode: 'environment' }, { facingMode: 'user' }];

        let started = false;
        let lastErr = null;

        for (const target of cameraTargets) {
            if (token !== startToken || !props.open) return;
            try {
                await scanner.start(
                    target,
                    config,
                    (decodedText) => {
                        onScanSuccess(decodedText);
                    },
                    () => {
                        // Ignore frame-by-frame non-matches
                    }
                );
                started = true;
                break;
            } catch (attemptErr) {
                lastErr = attemptErr;
                const classified = classifyCameraError(attemptErr);
                // Do not retry alternate facingMode if permission was explicitly denied or no camera exists
                if (classified.type === 'permission' || classified.type === 'not_found') {
                    break;
                }
            }
        }

        if (!started) {
            throw lastErr || new Error('Camera start failed');
        }

        if (token !== startToken || !props.open) {
            await stopScanner();
            return;
        }

        isRunning.value = true;
        isStarting.value = false;
        await refreshCameraList();

        // Check torch capability safely
        try {
            const track = scanner.getRunningTrackCameraCapabilities();
            hasTorch.value = !!track?.torchFeature?.()?.isSupported?.();
        } catch {
            hasTorch.value = false;
        }
    } catch (err) {
        if (token !== startToken) return;
        const classified = classifyCameraError(err);
        errorType.value = classified.type;
        errorMessage.value = classified.message;
        isRunning.value = false;
        isStarting.value = false;
    }
}

async function stopScanner() {
    if (html5QrCode) {
        if (isRunning.value) {
            try {
                await html5QrCode.stop();
            } catch {
                // Ignore stop errors
            }
        }
        try {
            html5QrCode.clear();
        } catch {
            // Ignore clear errors
        }
    }
    isRunning.value = false;
    hasTorch.value = false;
    torchEnabled.value = false;
}

let scanCooldown = false;
function onScanSuccess(decodedText) {
    const clean = String(decodedText || '').trim();
    if (!clean || scanCooldown) return;
    scanCooldown = true;

    playScanSuccess();
    emit('scan', clean);

    // Close after short delay for user feedback
    setTimeout(() => {
        closeModal();
        scanCooldown = false;
    }, 300);
}

function submitManualBarcode() {
    const clean = manualCode.value.trim();
    if (!clean) return;
    manualCode.value = '';
    onScanSuccess(clean);
}

function triggerImagePick() {
    fileInputRef.value?.click();
}

async function onImageSelected(event) {
    const file = event?.target?.files?.[0];
    if (event?.target) event.target.value = '';
    if (!file) return;

    imageScanLoading.value = true;
    errorMessage.value = '';

    try {
        await stopScanner();
        const scanner = ensureQrInstance();
        const decodedText = await scanner.scanFile(file, false);
        if (decodedText) {
            onScanSuccess(decodedText);
        }
    } catch {
        playScanError();
        errorMessage.value =
            'No barcode or QR code could be detected in that image. Try a clearer photo or enter the barcode manually below.';
    } finally {
        imageScanLoading.value = false;
    }
}

function closeModal() {
    startToken++;
    stopScanner();
    html5QrCode = null;
    manualCode.value = '';
    errorMessage.value = '';
    errorType.value = '';
    emit('update:open', false);
}

async function switchCamera() {
    if (cameras.value.length <= 1) return;
    currentCameraIndex.value = (currentCameraIndex.value + 1) % cameras.value.length;
    await startScanner(cameras.value[currentCameraIndex.value].id);
}

async function toggleTorch() {
    if (!html5QrCode || !hasTorch.value) return;
    try {
        torchEnabled.value = !torchEnabled.value;
        await html5QrCode.applyVideoConstraints({
            advanced: [{ torch: torchEnabled.value }],
        });
    } catch {
        torchEnabled.value = false;
    }
}

watch(
    () => props.open,
    (newVal) => {
        if (newVal) {
            startScanner();
        } else {
            startToken++;
            stopScanner();
            html5QrCode = null;
        }
    }
);

onBeforeUnmount(() => {
    startToken++;
    stopScanner();
    html5QrCode = null;
});
</script>

<template>
    <div v-if="open" class="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-950/80 backdrop-blur-sm animate-fade-in">
        <div class="relative w-full max-w-md bg-slate-900 border border-slate-700/80 rounded-2xl shadow-2xl overflow-hidden flex flex-col">
            <!-- Modal Header -->
            <div class="flex items-center justify-between px-5 py-4 border-b border-slate-800 bg-slate-900/90">
                <div class="flex items-center gap-2.5">
                    <div class="w-8 h-8 rounded-lg bg-indigo-500/20 text-indigo-400 flex items-center justify-center border border-indigo-500/30">
                        <svg class="w-4 h-4" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                            <path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M3 9a2 2 0 012-2h.93a2 2 0 001.664-.89l.812-1.22A2 2 0 0110.07 4h3.86a2 2 0 011.664.89l.812 1.22A2 2 0 0018.07 7H19a2 2 0 012 2v9a2 2 0 01-2 2H5a2 2 0 01-2-2V9z" />
                            <path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M15 13a3 3 0 11-6 0 3 3 0 016 0z" />
                        </svg>
                    </div>
                    <div>
                        <h3 class="text-sm font-bold text-white tracking-wide">{{ title }}</h3>
                        <p class="text-[11px] text-slate-400">Aim camera at product barcode / QR code</p>
                    </div>
                </div>

                <div class="flex items-center gap-2">
                    <!-- Scan from Image -->
                    <button
                        type="button"
                        @click="triggerImagePick"
                        :disabled="imageScanLoading"
                        class="p-2 rounded-lg bg-slate-800 text-slate-300 hover:text-white transition-colors"
                        title="Scan Barcode from Photo / Image"
                    >
                        <svg class="w-4 h-4" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                            <path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M4 16l4.586-4.586a2 2 0 012.828 0L16 16m-2-2l1.586-1.586a2 2 0 012.828 0L20 14m-6-6h.01M6 20h12a2 2 0 002-2V6a2 2 0 00-2-2H6a2 2 0 00-2 2v12a2 2 0 002 2z" />
                        </svg>
                    </button>

                    <!-- Torch Toggle -->
                    <button
                        v-if="hasTorch"
                        type="button"
                        @click="toggleTorch"
                        :class="torchEnabled ? 'bg-amber-500 text-slate-950' : 'bg-slate-800 text-slate-300 hover:text-white'"
                        class="p-2 rounded-lg transition-colors text-xs font-semibold flex items-center gap-1"
                        title="Toggle Flash / Torch"
                    >
                        <svg class="w-4 h-4" fill="currentColor" viewBox="0 0 20 20">
                            <path fill-rule="evenodd" d="M11.3 1.046A1 1 0 0112 2v5h4a1 1 0 01.82 1.573l-7 10A1 1 0 018 18v-5H4a1 1 0 01-.82-1.573l7-10a1 1 0 011.12-.38z" clip-rule="evenodd" />
                        </svg>
                    </button>

                    <!-- Camera Switcher -->
                    <button
                        v-if="cameras.length > 1"
                        type="button"
                        @click="switchCamera"
                        class="p-2 rounded-lg bg-slate-800 text-slate-300 hover:text-white transition-colors"
                        title="Switch Camera"
                    >
                        <svg class="w-4 h-4" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                            <path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M4 4v5h.582m15.356 2A8.001 8.001 0 004.582 9m0 0H9m11 11v-5h-.581m0 0a8.003 8.003 0 01-15.357-2m15.357 2H15" />
                        </svg>
                    </button>

                    <!-- Close Button -->
                    <button
                        type="button"
                        @click="closeModal"
                        class="p-2 rounded-lg text-slate-400 hover:text-white hover:bg-slate-800 transition-colors"
                    >
                        <svg class="w-5 h-5" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                            <path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M6 18L18 6M6 6l12 12" />
                        </svg>
                    </button>
                </div>
            </div>

            <input
                ref="fileInputRef"
                type="file"
                accept="image/*"
                capture="environment"
                class="hidden"
                @change="onImageSelected"
            />

            <!-- Viewfinder Area -->
            <div class="relative bg-black flex items-center justify-center min-h-[270px] overflow-hidden">
                <div :id="scannerContainerId" class="w-full h-full"></div>

                <!-- Laser scanning beam animation -->
                <div v-if="isRunning" class="pointer-events-none absolute inset-x-8 top-1/4 bottom-1/4 border-2 border-indigo-500/70 rounded-xl overflow-hidden shadow-[0_0_15px_rgba(99,102,241,0.5)]">
                    <div class="w-full h-0.5 bg-rose-500 shadow-[0_0_12px_#ef4444] animate-scanner-beam"></div>
                    <div class="absolute top-2 left-2 text-[10px] uppercase font-bold tracking-wider text-indigo-300/80 bg-slate-900/80 px-2 py-0.5 rounded">
                        Target Barcode
                    </div>
                </div>

                <!-- Error / Permission Fallback Alert -->
                <div v-if="errorMessage" class="absolute inset-x-5 p-4 rounded-xl bg-slate-900/95 border border-amber-500/40 text-center shadow-xl">
                    <svg class="w-7 h-7 text-amber-400 mx-auto mb-2" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                        <path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M12 9v2m0 4h.01m-6.938 4h13.856c1.54 0 2.502-1.667 1.732-3L13.732 4c-.77-1.333-2.694-1.333-3.464 0L3.34 16c-.77 1.333.192 3 1.732 3z" />
                    </svg>
                    <p class="text-xs font-medium text-slate-200 leading-relaxed">{{ errorMessage }}</p>
                    <div class="mt-3 flex items-center justify-center gap-2 flex-wrap">
                        <button
                            type="button"
                            @click="startScanner()"
                            class="px-3 py-1.5 rounded-lg bg-indigo-600 hover:bg-indigo-500 text-white text-xs font-bold transition-colors"
                        >
                            Retry Camera
                        </button>
                        <button
                            type="button"
                            @click="triggerImagePick"
                            :disabled="imageScanLoading"
                            class="px-3 py-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 border border-slate-600 text-slate-100 text-xs font-bold transition-colors"
                        >
                            {{ imageScanLoading ? 'Reading Image...' : 'Scan from Photo' }}
                        </button>
                    </div>
                </div>
            </div>

            <!-- Manual / USB Scanner Fallback Bar -->
            <form @submit.prevent="submitManualBarcode" class="px-4 py-3 bg-slate-900 border-t border-slate-800 flex items-center gap-2">
                <input
                    v-model="manualCode"
                    type="text"
                    placeholder="Or type / USB-scan barcode & press Enter..."
                    class="flex-1 bg-slate-800 border border-slate-700 rounded-lg px-3 py-1.5 text-xs text-white placeholder-slate-400 focus:outline-none focus:border-indigo-500"
                />
                <button
                    type="submit"
                    :disabled="!manualCode.trim()"
                    class="px-3 py-1.5 rounded-lg bg-indigo-600 hover:bg-indigo-500 disabled:opacity-40 text-white text-xs font-bold transition-colors"
                >
                    Apply
                </button>
            </form>

            <!-- Footer Tips -->
            <div class="px-5 py-2.5 bg-slate-950/60 border-t border-slate-800 flex items-center justify-between text-[11px] text-slate-400">
                <span class="flex items-center gap-1.5">
                    <span class="w-2 h-2 rounded-full" :class="isRunning ? 'bg-emerald-400 animate-pulse' : (errorMessage ? 'bg-amber-400' : 'bg-slate-500')"></span>
                    {{ isRunning ? 'Camera Active' : (isStarting ? 'Initializing camera...' : (errorMessage ? 'Camera Unavailable — Manual/Photo Ready' : 'Standby')) }}
                </span>
                <span class="text-slate-500">UPC, EAN, Code-128 & QR</span>
            </div>
        </div>
    </div>
</template>

<style scoped>
@keyframes scannerBeam {
    0% { transform: translateY(0); }
    50% { transform: translateY(120px); }
    100% { transform: translateY(0); }
}

.animate-scanner-beam {
    animation: scannerBeam 2s ease-in-out infinite;
}
</style>

