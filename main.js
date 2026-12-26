'use strict';

const fs = require('fs');
const path = require('path');
const { app, BrowserWindow, dialog, ipcMain, session } = require('electron');

// In packaged builds, point the native SmartSpectra resolver at the unpacked
// resources/smartspectra/ closure before requiring the SDK.
if (app.isPackaged && !process.env.SMARTSPECTRA_CAPI_PATH) {
    const LIB = {
        darwin: 'libsmartspectra_capi.dylib',
        win32: 'smartspectra_capi.dll',
        linux: 'libsmartspectra_capi.so',
    }[process.platform];
    if (LIB) {
        process.env.SMARTSPECTRA_CAPI_PATH = path.join(
            process.resourcesPath,
            'smartspectra',
            LIB,
        );
    }
}

const { bindSmartSpectraIpc } = require('@smartspectra/node-sdk/main');
const {
    SmartSpectraSDK,
    CameraSelection,
    breathingMetrics,
    cardioMetrics,
    faceMetrics,
} = require('@smartspectra/node-sdk');

/**
 * Minimal zero-dependency .env loader for local development.
 * Existing process.env values always take precedence.
 */
function loadLocalDotEnv(envFilePath) {
    try {
        if (!fs.existsSync(envFilePath)) return;
        const content = fs.readFileSync(envFilePath, 'utf8');
        for (const rawLine of content.split(/\r?\n/)) {
            const line = rawLine.trim();
            if (!line || line.startsWith('#')) continue;
            const eq = line.indexOf('=');
            if (eq <= 0) continue;
            const key = line.slice(0, eq).trim();
            let val = line.slice(eq + 1).trim();
            if (
                (val.startsWith('"') && val.endsWith('"')) ||
                (val.startsWith("'") && val.endsWith("'"))
            ) {
                val = val.slice(1, -1);
            }
            if (!(key in process.env) || process.env[key] === '') {
                process.env[key] = val;
            }
        }
    } catch (err) {
        console.warn('[calmloom] failed to read .env file:', err.message);
    }
}

loadLocalDotEnv(path.join(__dirname, '.env'));

const DIAGNOSTICS = process.env.SMARTSPECTRA_DIAGNOSTICS === '1';

function createWindow() {
    const win = new BrowserWindow({
        width: 1360,
        height: 860,
        minWidth: 1024,
        minHeight: 700,
        backgroundColor: '#0b101b',
        titleBarStyle: process.platform === 'darwin' ? 'hiddenInset' : 'default',
        title: 'CalmLoom — Adaptive Human-Signal Sanctuary',
        webPreferences: {
            preload: path.join(__dirname, 'dist', 'preload.bundle.js'),
            contextIsolation: true,
            sandbox: true,
            nodeIntegration: false,
        },
    });

    // Wire the official SmartSpectra per-window MessagePort IPC bridge.
    bindSmartSpectraIpc(win);

    // Block popups and navigation away from the local bundled page so
    // camera permissions can never leak to external origins.
    win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
    win.webContents.on('will-navigate', (event) => event.preventDefault());

    win.loadFile(path.join(__dirname, 'index.html'));

    if (DIAGNOSTICS) {
        win.webContents.openDevTools({ mode: 'detach' });
    }

    win.on('closed', () => {
        stopActiveFileSdk().catch(() => {});
    });

    return win;
}

let activeFileSdk = null;

async function stopActiveFileSdk() {
    const sdk = activeFileSdk;
    activeFileSdk = null;
    if (!sdk) return;
    try {
        await sdk.stopAsync();
    } catch {
        // ignore stop failure during teardown
    }
    try {
        await sdk.destroy();
    } catch {
        // ignore destroy failure during teardown
    }
}

ipcMain.handle('calmloom:pick-video-file', async (event) => {
    const win = BrowserWindow.fromWebContents(event.sender);
    const res = await dialog.showOpenDialog(win || undefined, {
        title: 'Select Camera Video for Local SmartSpectra Sensing',
        properties: ['openFile'],
        filters: [{ name: 'Camera Video', extensions: ['mov', 'mp4', 'm4v', 'mkv', 'avi'] }],
    });
    if (res.canceled || !res.filePaths || res.filePaths.length === 0) {
        return { ok: false, canceled: true };
    }
    return { ok: true, filePath: res.filePaths[0] };
});

ipcMain.handle('calmloom:start-video-file', async (event, payload = {}) => {
    const wc = event.sender;
    const videoPath = typeof payload.videoPath === 'string' ? payload.videoPath.trim() : '';
    if (!videoPath || !fs.existsSync(videoPath)) {
        return { ok: false, error: 'Selected video file does not exist.' };
    }
    const apiKey =
        typeof payload.apiKey === 'string' && payload.apiKey.trim()
            ? payload.apiKey.trim()
            : (process.env.SMARTSPECTRA_API_KEY || '').trim();
    if (!apiKey) {
        return { ok: false, error: 'A Presage SmartSpectra API key is required.' };
    }

    const enableTelemetry = payload.enableTelemetry === true;
    const requestedMetrics =
        Array.isArray(payload.requestedMetrics) && payload.requestedMetrics.length
            ? payload.requestedMetrics
            : [...breathingMetrics, ...cardioMetrics, ...faceMetrics];
    const interframeDelayMs =
        typeof payload.interframeDelayMs === 'number' && payload.interframeDelayMs >= 0
            ? payload.interframeDelayMs
            : 33;

    await stopActiveFileSdk();

    try {
        const sdk = new SmartSpectraSDK({
            apiKey,
            requestedMetrics,
            enableTelemetry,
            enableAccumulatedOutput: false,
        });
        activeFileSdk = sdk;

        sdk.on('processingStatus', (status) => {
            if (!wc.isDestroyed()) wc.send('calmloom:file-status', status);
        });
        sdk.on('validationStatus', (code, timestampUs, hint) => {
            if (!wc.isDestroyed()) wc.send('calmloom:file-validation', { code, timestampUs, hint });
        });
        sdk.on('metrics', (buf, timestampUs) => {
            if (!wc.isDestroyed()) wc.send('calmloom:file-metrics', { buf: Buffer.from(buf), timestampUs });
        });
        sdk.on('error', (err) => {
            if (!wc.isDestroyed()) {
                wc.send('calmloom:file-error', {
                    code: typeof err.code === 'number' ? err.code : undefined,
                    message: err.message || String(err),
                });
            }
        });

        sdk.useFile(videoPath, { interframeDelayMs });
        sdk.start();
        return { ok: true, fileName: path.basename(videoPath) };
    } catch (err) {
        await stopActiveFileSdk();
        return { ok: false, error: err.message || String(err) };
    }
});

ipcMain.handle('calmloom:stop-video-file', async () => {
    await stopActiveFileSdk();
    return { ok: true };
});

ipcMain.handle('calmloom:get-host-info', () => {
    const envApiKey = (process.env.SMARTSPECTRA_API_KEY || '').trim();
    const envVideoFile = (process.env.CALMLOOM_VIDEO_FILE || '').trim();
    return {
        sdkVersion: SmartSpectraSDK.version,
        platform: process.platform,
        arch: process.arch,
        hasEnvApiKey: envApiKey.length > 0,
        envApiKey,
        envVideoFile: envVideoFile && fs.existsSync(envVideoFile) ? envVideoFile : '',
        diagnostics: DIAGNOSTICS,
    };
});

ipcMain.handle('calmloom:list-cameras', () => {
    try {
        return { ok: true, cameras: SmartSpectraSDK.availableCameras() };
    } catch (err) {
        return { ok: false, cameras: [], error: err.message || String(err) };
    }
});

ipcMain.handle('calmloom:check-readiness', async (_event, payload = {}) => {
    const apiKey =
        typeof payload.apiKey === 'string' && payload.apiKey.trim()
            ? payload.apiKey.trim()
            : (process.env.SMARTSPECTRA_API_KEY || '').trim();
    if (!apiKey) {
        return {
            ok: false,
            error: 'An API key is required to run SmartSpectra device readiness.',
        };
    }

    const enableTelemetry = payload.enableTelemetry === true;
    const requestedMetrics = Array.isArray(payload.requestedMetrics) && payload.requestedMetrics.length
        ? payload.requestedMetrics
        : [...breathingMetrics, ...cardioMetrics, ...faceMetrics];

    let probe = null;
    try {
        probe = new SmartSpectraSDK({
            apiKey,
            requestedMetrics,
            enableTelemetry,
        });
        probe.useCamera(CameraSelection.default);
        const result = await probe.checkDeviceReadiness();
        return { ok: true, result };
    } catch (err) {
        return {
            ok: false,
            error: err.message || String(err),
            code: typeof err.code === 'number' ? err.code : undefined,
        };
    } finally {
        if (probe) {
            try {
                await probe.destroy();
            } catch {
                // ignore teardown error
            }
        }
    }
});

app.whenReady().then(() => {
    // Allow video-only camera permission strictly for our local bundled page.
    // Never grant microphone or external URLs.
    session.defaultSession.setPermissionRequestHandler((wc, permission, callback, details) => {
        const url = (details && details.requestingUrl) || (wc && wc.getURL()) || '';
        const mediaTypes = (details && details.mediaTypes) || [];
        const cameraOnly = mediaTypes.length === 1 && mediaTypes[0] === 'video';
        callback(permission === 'media' && cameraOnly && url.startsWith('file://'));
    });

    createWindow();

    app.on('activate', () => {
        if (BrowserWindow.getAllWindows().length === 0) createWindow();
    });
});

app.on('window-all-closed', () => {
    if (process.platform !== 'darwin') app.quit();
});
