'use strict';

const {
    SmartSpectraSDK,
    ProcessingStatus,
    breathingMetrics,
    cardioMetrics,
    faceMetrics,
    edaMetrics,
} = require('@smartspectra/node-sdk/renderer');

const {
    NON_MEDICAL_DISCLAIMER,
    STATUS_LABELS,
    ERROR_LABELS,
    SCENES,
} = require('./constants');
const { CalmLoomSignalEngine } = require('./signal-engine');
const { OfflineSignalReplay, REPLAY_SCENARIOS } = require('./replay-simulator');
const { BreathLoomCanvas } = require('./breathloom-canvas');
const { AdaptiveCalmReader } = require('./calm-reader');
const { ConsentController } = require('./consent-controller');

const $ = (id) => document.getElementById(id);

const els = {
    // Consent gate
    consentGate: $('consent-gate'),
    consentCheck: $('consent-checkbox'),
    consentTelemetryCheck: $('consent-telemetry-checkbox'),
    btnConsentEnable: $('btn-consent-enable'),
    btnConsentVideo: $('btn-consent-video'),
    btnConsentSimulated: $('btn-consent-simulated'),

    // Top bar & badges
    appShell: $('app-shell'),
    sourceBadge: $('source-badge'),
    sdkStatusBadge: $('sdk-status-badge'),
    btnModeBreathloom: $('btn-mode-breathloom'),
    btnModeReader: $('btn-mode-reader'),
    btnToggleCamera: $('btn-toggle-camera'),
    btnClearSession: $('btn-clear-session'),
    btnOpenPrivacy: $('btn-open-privacy'),
    btnOpenSettings: $('btn-open-settings'),

    // Alert banners
    simulatedBanner: $('simulated-banner'),
    simScenarioSelect: $('sim-scenario-select'),
    btnSwitchToLive: $('btn-switch-to-live'),
    errorBanner: $('error-banner'),
    errorBannerText: $('error-banner-text'),
    btnErrorDismiss: $('btn-error-dismiss'),

    // Experience views
    viewBreathloom: $('view-breathloom'),
    viewReader: $('view-reader'),
    breathCanvas: $('breathloom-canvas'),
    scenePicker: $('scene-picker'),
    btnToggleAudio: $('btn-toggle-audio'),
    btnToggleReducedMotion: $('btn-toggle-reduced-motion'),
    btnToggleHighContrast: $('btn-toggle-high-contrast'),
    gestureToast: $('gesture-toast'),

    // Live camera preview + telemetry rail
    previewVideo: $('camera-preview'),
    previewPlaceholder: $('preview-placeholder'),
    btnTogglePreview: $('btn-toggle-preview'),
    validationPill: $('validation-pill'),
    validationGuidance: $('validation-guidance'),
    metricBreathRate: $('metric-breath-rate'),
    metricBreathNote: $('metric-breath-note'),
    metricPulseRate: $('metric-pulse-rate'),
    metricPulseNote: $('metric-pulse-note'),
    metricHrv: $('metric-hrv'),
    metricHrvNote: $('metric-hrv-note'),
    metricExpression: $('metric-expression'),
    metricFaceFlags: $('metric-face-flags'),
    metricCalmIndex: $('metric-calm-index'),
    metricPacingLabel: $('metric-pacing-label'),
    sparkBreath: $('spark-breath'),
    sparkPulse: $('spark-pulse'),
    warmupProgressText: $('warmup-progress-text'),

    // Adaptive Calm Reader elements
    readerSurface: $('reader-surface'),
    readerAdaptationBanner: $('reader-adaptation-banner'),
    readerSpacingReadout: $('reader-spacing-readout'),
    readerPassageCounter: $('reader-passage-counter'),
    readerPassages: $('reader-passages'),
    readerLiveRegion: $('reader-live-region'),
    btnReaderPrev: $('btn-reader-prev'),
    btnReaderNext: $('btn-reader-next'),
    btnReaderBreather: $('btn-reader-breather'),
    toggleHandsFree: $('toggle-hands-free'),
    breatherCard: $('breather-card'),
    breatherCue: $('breather-cue'),
    breatherBar: $('breather-bar'),
    btnBreatherStart: $('btn-breather-start'),
    btnBreatherDismiss: $('btn-breather-dismiss'),
    customTextArea: $('custom-reader-text'),
    btnApplyCustomText: $('btn-apply-custom-text'),
    btnResetPassages: $('btn-reset-passages'),

    // Privacy drawer modal
    privacyModal: $('privacy-modal'),
    btnClosePrivacy: $('btn-close-privacy'),
    privacyConsentStatus: $('privacy-consent-status'),
    privacyTelemetryStatus: $('privacy-telemetry-status'),
    btnRevokeConsent: $('btn-revoke-consent'),
    btnPrivacyClear: $('btn-privacy-clear'),

    // Settings drawer modal
    settingsModal: $('settings-modal'),
    btnCloseSettings: $('btn-close-settings'),
    inputApiKey: $('input-api-key'),
    apiKeySourceNote: $('api-key-source-note'),
    toggleCardio: $('toggle-bundle-cardio'),
    toggleFace: $('toggle-bundle-face'),
    toggleEda: $('toggle-bundle-eda'),
    toggleSettingsTelemetry: $('toggle-settings-telemetry'),
    btnSaveSettings: $('btn-save-settings'),
    btnCheckReadiness: $('btn-check-readiness'),
    readinessOutput: $('readiness-output'),
    cameraListOutput: $('camera-list-output'),
    disclaimerFooter: $('non-medical-disclaimer'),
};

const state = {
    viewMode: 'breathloom', // 'breathloom' | 'reader'
    sourceMode: 'idle',     // 'idle' | 'live' | 'simulated'
    apiKey: '',
    hasEnvApiKey: false,
    sdkVersion: SmartSpectraSDK.version || '3.5.0',
    bundles: {
        cardio: true,
        face: true,
        eda: false,
    },
    previewHidden: false,
    audioEnabled: false,
    reducedMotion:
        typeof window !== 'undefined' &&
        window.matchMedia &&
        window.matchMedia('(prefers-reduced-motion: reduce)').matches,
    highContrast: false,
    sdk: null,
    activeVideoFile: '',
    envVideoFile: '',
};

const engine = new CalmLoomSignalEngine();
const canvas = new BreathLoomCanvas(els.breathCanvas, els.sparkBreath, els.sparkPulse);
const reader = new AdaptiveCalmReader({
    readerSurface: els.readerSurface,
    adaptationBanner: els.readerAdaptationBanner,
    spacingReadout: els.readerSpacingReadout,
    passageCounter: els.readerPassageCounter,
    passagesContainer: els.readerPassages,
    liveRegion: els.readerLiveRegion,
    breatherCard: els.breatherCard,
    breatherCue: els.breatherCue,
    breatherBar: els.breatherBar,
});

let gestureToastTimer = null;
function showGestureToast(message) {
    if (!els.gestureToast) return;
    els.gestureToast.textContent = message;
    els.gestureToast.hidden = false;
    clearTimeout(gestureToastTimer);
    gestureToastTimer = setTimeout(() => {
        els.gestureToast.hidden = true;
    }, 3200);
}

function showError(message) {
    els.errorBannerText.textContent = message;
    els.errorBanner.hidden = false;
}

function clearError() {
    els.errorBanner.hidden = true;
    els.errorBannerText.textContent = '';
}

function getRequestedMetrics() {
    const codes = [...breathingMetrics];
    if (state.bundles.cardio) codes.push(...cardioMetrics);
    if (state.bundles.face) codes.push(...faceMetrics);
    if (state.bundles.eda) codes.push(...edaMetrics);
    return codes;
}

const replay = new OfflineSignalReplay({
    onValidation: (code, tsUs, hint) => {
        const snap = engine.ingestValidation(code, tsUs, hint);
        renderSnapshot(snap);
    },
    onMetrics: (buf, tsUs) => {
        const snap = engine.ingestBuffer(buf, tsUs);
        renderSnapshot(snap);
    },
});

const consent = new ConsentController({
    onRevoke: () => {
        stopLiveSdk().catch(() => {});
        replay.stop();
        clearSessionData();
        state.sourceMode = 'idle';
        updateBadges();
        closeModals();
        els.consentCheck.checked = false;
        els.consentTelemetryCheck.checked = false;
        els.btnConsentEnable.disabled = true;
        if (els.btnConsentVideo) els.btnConsentVideo.disabled = true;
        els.consentGate.hidden = false;
        els.appShell.classList.add('blurred');
    },
});

function updateBadges() {
    const mode = state.sourceMode;
    if (mode === 'live') {
        els.sourceBadge.textContent = 'LIVE SMARTSPECTRA';
        els.sourceBadge.className = 'badge badge-live';
        els.simulatedBanner.hidden = true;
        els.btnToggleCamera.textContent = 'Pause / Camera Off';
        els.btnToggleCamera.setAttribute('aria-pressed', 'true');
    } else if (mode === 'live-file') {
        els.sourceBadge.textContent = 'LIVE SMARTSPECTRA · VIDEO';
        els.sourceBadge.className = 'badge badge-live';
        els.simulatedBanner.hidden = true;
        els.btnToggleCamera.textContent = 'Pause / Stop Video';
        els.btnToggleCamera.setAttribute('aria-pressed', 'true');
    } else if (mode === 'simulated') {
        els.sourceBadge.textContent = 'SIMULATED DEMO · NO CAMERA';
        els.sourceBadge.className = 'badge badge-simulated';
        els.simulatedBanner.hidden = false;
        els.btnToggleCamera.textContent = 'Stop Demo';
        els.btnToggleCamera.setAttribute('aria-pressed', 'true');
    } else {
        els.sourceBadge.textContent = 'CAMERA OFF';
        els.sourceBadge.className = 'badge badge-off';
        els.simulatedBanner.hidden = true;
        els.btnToggleCamera.textContent = consent.canStartLiveCamera()
            ? 'Resume Camera'
            : 'Enable Camera';
        els.btnToggleCamera.setAttribute('aria-pressed', 'false');
    }

    const cState = consent.getState();
    els.privacyConsentStatus.textContent = cState.cameraConsentGranted
        ? `Granted (${new Date(cState.consentGrantedAtIso).toLocaleTimeString()})`
        : 'Not granted — camera strictly blocked';
    els.privacyTelemetryStatus.textContent = cState.enableTelemetry
        ? 'Opted In (enableTelemetry: true — session summaries & readiness diagnostics sent to Presage; no raw video/vitals)'
        : 'Disabled (enableTelemetry: false — SmartSpectra sends no telemetry reports)';
    els.toggleSettingsTelemetry.checked = cState.enableTelemetry;
}

function setSdkStatusText(label, variant) {
    els.sdkStatusBadge.textContent = label;
    els.sdkStatusBadge.className = `badge badge-status-${variant}`;
}

function handleGestures(gestures) {
    if (!Array.isArray(gestures) || gestures.length === 0) return;
    for (const g of gestures) {
        if (g.type === 'smile-shift') {
            const scene = canvas.setSceneById('aurora');
            syncSceneButtons();
            showGestureToast(`Smile detected -> Shifted to ${scene.name}`);
        } else if (g.type === 'surprise-shift') {
            const scene = canvas.nextScene();
            syncSceneButtons();
            showGestureToast(`Expression cue -> Shifted to ${scene.name}`);
        } else if (g.type === 'double-blink') {
            if (state.viewMode === 'breathloom') {
                const scene = canvas.nextScene();
                syncSceneButtons();
                showGestureToast(`Double-blink -> Shifted to ${scene.name}`);
            } else {
                showGestureToast('Double-blink -> Advanced reading passage');
            }
        } else if (g.type === 'head-nod') {
            if (state.viewMode === 'reader') {
                showGestureToast('Gentle nod -> Advanced reading passage');
            }
        }
    }
}

function renderSnapshot(snapshot) {
    canvas.updateSnapshot(snapshot);
    reader.applySnapshot(snapshot);
    handleGestures(snapshot.gestures);

    // Validation framing guidance
    els.validationPill.textContent = snapshot.validation.label;
    els.validationPill.className = `validation-pill severity-${snapshot.validation.severity}`;
    els.validationGuidance.textContent = snapshot.validation.guidance;

    // Breathing readout (30s warmup per SmartSpectra breathing model card)
    if (snapshot.breathing.rate !== null) {
        els.metricBreathRate.textContent = snapshot.breathing.rate.toFixed(1);
        els.metricBreathNote.textContent = snapshot.breathing.stable
            ? `Stable · conf ${Math.round(snapshot.breathing.confidence)}%`
            : `Settling · conf ${Math.round(snapshot.breathing.confidence)}%`;
    } else {
        els.metricBreathRate.textContent = '—';
        els.metricBreathNote.textContent = '30s rate window';
    }

    // Pulse readout (12s warmup per SmartSpectra cardio model card)
    if (snapshot.cardio.pulseRate !== null) {
        els.metricPulseRate.textContent = Math.round(snapshot.cardio.pulseRate).toString();
        els.metricPulseNote.textContent = snapshot.cardio.stable
            ? `Stable · conf ${Math.round(snapshot.cardio.confidence)}%`
            : `Settling · conf ${Math.round(snapshot.cardio.confidence)}%`;
    } else {
        els.metricPulseRate.textContent = '—';
        els.metricPulseNote.textContent = '12s pulse window';
    }

    // HRV readout (60s warmup per SmartSpectra HRV model card)
    if (snapshot.cardio.hrv && snapshot.cardio.hrv.rmssd > 0) {
        els.metricHrv.textContent = `${snapshot.cardio.hrv.rmssd.toFixed(0)} ms`;
        els.metricHrvNote.textContent = snapshot.cardio.hrv.stable
            ? `RMSSD · SDNN ${snapshot.cardio.hrv.sdnn.toFixed(0)} ms`
            : `RMSSD settling (${Math.round(snapshot.cardio.hrv.confidence)}%)`;
    } else {
        els.metricHrv.textContent = '—';
        const pct = Math.round(snapshot.cardio.hrvWarmupProgress * 100);
        els.metricHrvNote.textContent = pct > 0 && pct < 100 ? `60s window (${pct}%)` : '60s HRV window';
    }

    // Face analysis readout
    els.metricExpression.textContent = snapshot.face.expressionLabel;
    const faceNotes = [];
    if (snapshot.face.talking) faceNotes.push('Speaking (breath hold)');
    if (snapshot.face.blinking) faceNotes.push('Blink');
    if (faceNotes.length === 0) {
        faceNotes.push(
            snapshot.face.expressionConfidence > 0
                ? `${Math.round(snapshot.face.expressionConfidence)}% conf`
                : 'Hands-free cues ready',
        );
    }
    els.metricFaceFlags.textContent = faceNotes.join(' · ');

    // Ergonomic Calm / Pacing readout
    els.metricCalmIndex.textContent = String(snapshot.adaptation.calmIndex);
    const stateLabelMap = {
        warming: 'Warming up waveforms',
        serene: 'Serene cadence',
        steady: 'Steady rhythm',
        elevated: 'Brisk — softening UI',
        'speaking-hold': 'Speaking — holding pace',
    };
    els.metricPacingLabel.textContent = stateLabelMap[snapshot.adaptation.pacingState] || 'Active';

    // Warmup status bar (model-card accurate)
    const sec = Math.floor(snapshot.elapsedSec);
    if (state.sourceMode === 'live' || state.sourceMode === 'live-file') {
        if (sec < 12) {
            els.warmupProgressText.textContent = `Live waveforms active · Pulse settling (~12s) · Breathing rate (~30s) · HRV (~60s)`;
        } else if (sec < 30) {
            els.warmupProgressText.textContent = `Pulse active · Breathing rate window settling (${sec}/30s) · HRV (~60s)`;
        } else if (sec < 60) {
            els.warmupProgressText.textContent = `Breathing & Pulse active · HRV 60s window (${sec}/60s)`;
        } else {
            els.warmupProgressText.textContent = `All requested SmartSpectra windows active (on-device processing)`;
        }
    } else if (state.sourceMode === 'simulated') {
        const scenario = REPLAY_SCENARIOS[replay.scenarioId];
        els.warmupProgressText.textContent = `SIMULATED DEMO: "${scenario.name}" — synthetic protobuf Metrics decoded via @smartspectra/node-sdk/messages`;
    } else {
        els.warmupProgressText.textContent = 'Session idle — camera off.';
    }
}

async function startLiveSdk() {
    clearError();
    consent.assertCanStartLiveCamera();

    if (!window.__smartspectraBridge) {
        showError(
            'SmartSpectra Electron preload bridge is unavailable. Launch CalmLoom via `npm start` (Electron) for live camera mode, or use Offline Signal Replay.',
        );
        return;
    }

    const activeKey = state.apiKey.trim();
    if (!activeKey) {
        openSettings();
        showError(
            'Enter your Presage SmartSpectra API key (free promo code PRESAGEDEV26 at physiology.presagetech.com) to start live camera sensing, or explore Offline Signal Replay.',
        );
        return;
    }

    replay.stop();
    await stopLiveSdk();
    engine.clear();

    const requestedMetrics = getRequestedMetrics();
    const enableTelemetry = consent.getState().enableTelemetry;

    const sdk = new SmartSpectraSDK({
        apiKey: activeKey,
        requestedMetrics,
        enableAccumulatedOutput: false,
        enableTelemetry,
    });
    state.sdk = sdk;

    sdk.on('processingStatus', (status) => {
        const label = STATUS_LABELS[status] || `Status(${status})`;
        const variant =
            status === ProcessingStatus.kRunning
                ? 'running'
                : status === ProcessingStatus.kStarting
                  ? 'starting'
                  : status === ProcessingStatus.kError
                    ? 'error'
                    : 'idle';
        setSdkStatusText(`SDK: ${label}`, variant);
    });

    sdk.on('validationStatus', (code, timestampUs, hint) => {
        const snap = engine.ingestValidation(code, timestampUs, hint);
        renderSnapshot(snap);
    });

    sdk.on('metrics', (buf, timestampUs) => {
        try {
            const snap = engine.ingestBuffer(buf, timestampUs);
            renderSnapshot(snap);
        } catch (err) {
            console.error('[calmloom] failed to decode SmartSpectra Metrics packet:', err);
        }
    });

    sdk.on('error', (code, message, retryable) => {
        const friendly = ERROR_LABELS[code] || message || `SmartSpectra error (${code})`;
        const suffix = retryable ? ' (retryable)' : '';
        showError(`${friendly}${message && message !== friendly ? ` — ${message}` : ''}${suffix}`);
        setSdkStatusText('SDK: Error', 'error');
    });

    sdk.on('streamAvailable', (stream) => {
        els.previewVideo.srcObject = stream;
        els.previewVideo.play().catch(() => {});
        updatePreviewVisibility();
    });

    try {
        state.sourceMode = 'live';
        updateBadges();
        setSdkStatusText('SDK: Starting', 'starting');
        await sdk.start();
    } catch (err) {
        const codeText = typeof err.code === 'number' ? ERROR_LABELS[err.code] || `Code ${err.code}` : '';
        showError(
            `${codeText ? codeText + ': ' : ''}${err.message || String(err)}`,
        );
        await stopLiveSdk();
        state.sourceMode = 'idle';
        updateBadges();
        setSdkStatusText('SDK: Idle', 'idle');
    }
}

async function startLiveVideoFile(explicitPath = '') {
    clearError();
    consent.assertCanStartLiveCamera();

    if (!window.calmLoomHost || typeof window.calmLoomHost.startVideoFile !== 'function') {
        showError('Video file sensing requires the Electron desktop runtime (`npm start`).');
        return;
    }

    const activeKey = state.apiKey.trim();
    if (!activeKey) {
        openSettings();
        showError('Enter your Presage SmartSpectra API key first.');
        return;
    }

    let videoPath = explicitPath || state.envVideoFile || '';
    if (!videoPath) {
        const picked = await window.calmLoomHost.pickVideoFile();
        if (!picked || !picked.ok || !picked.filePath) return;
        videoPath = picked.filePath;
    }

    replay.stop();
    await stopLiveSdk();
    engine.clear();

    state.activeVideoFile = videoPath;
    state.sourceMode = 'live-file';
    updateBadges();
    updatePreviewVisibility();
    setSdkStatusText('SDK: Starting', 'starting');

    const res = await window.calmLoomHost.startVideoFile({
        videoPath,
        apiKey: activeKey,
        requestedMetrics: getRequestedMetrics(),
        enableTelemetry: consent.getState().enableTelemetry,
        interframeDelayMs: 33,
    });
    if (!res || !res.ok) {
        showError((res && res.error) || 'Failed to start SmartSpectra video file stream.');
        state.sourceMode = 'idle';
        state.activeVideoFile = '';
        updateBadges();
        setSdkStatusText('SDK: Idle', 'idle');
    } else {
        showGestureToast(`Live SmartSpectra useFile() active on ${res.fileName}`);
    }
}

async function stopLiveSdk() {
    if (window.calmLoomHost && typeof window.calmLoomHost.stopVideoFile === 'function') {
        try {
            await window.calmLoomHost.stopVideoFile();
        } catch {
            // ignore stop failure
        }
    }
    state.activeVideoFile = '';
    const sdk = state.sdk;
    state.sdk = null;
    if (sdk) {
        try {
            await sdk.stop();
        } catch {
            // ignore stop failure during cleanup
        }
        try {
            sdk.destroy();
        } catch {
            // ignore destroy failure
        }
        setSdkStatusText('SDK: Idle', 'idle');
    }
    els.previewVideo.srcObject = null;
    updatePreviewVisibility();
}

function startSimulatedReplay(scenarioId = 'serene') {
    clearError();
    stopLiveSdk().catch(() => {});
    engine.clear();
    els.simScenarioSelect.value = scenarioId;
    state.sourceMode = 'simulated';
    updateBadges();
    updatePreviewVisibility();
    setSdkStatusText(`SDK v${state.sdkVersion} · Replay`, 'simulated');
    replay.start(scenarioId);
}

function clearSessionData() {
    engine.clear();
    renderSnapshot(engine.getSnapshot([]));
    showGestureToast('In-memory session waveforms cleared.');
}

function updatePreviewVisibility() {
    const hasStream = Boolean(els.previewVideo.srcObject);
    els.previewVideo.hidden = !hasStream || state.previewHidden;
    els.previewPlaceholder.hidden = hasStream && !state.previewHidden;
    if (!hasStream) {
        els.previewPlaceholder.textContent =
            state.sourceMode === 'simulated'
                ? 'SIMULATED DEMO — Camera is OFF'
                : state.sourceMode === 'live-file'
                  ? 'LIVE SMARTSPECTRA · On-device useFile() stream active (video preview hidden for privacy)'
                  : 'Camera Off — Enable Live SmartSpectra after consent';
    } else if (state.previewHidden) {
        els.previewPlaceholder.textContent = 'Preview hidden (SmartSpectra still sensing on-device)';
    }
    els.btnTogglePreview.textContent = state.previewHidden ? 'Show Preview' : 'Hide Preview';
}

function setViewMode(mode) {
    state.viewMode = mode === 'reader' ? 'reader' : 'breathloom';
    const isBreath = state.viewMode === 'breathloom';
    els.viewBreathloom.hidden = !isBreath;
    els.viewReader.hidden = isBreath;
    els.btnModeBreathloom.classList.toggle('active', isBreath);
    els.btnModeReader.classList.toggle('active', !isBreath);
    els.btnModeBreathloom.setAttribute('aria-selected', String(isBreath));
    els.btnModeReader.setAttribute('aria-selected', String(!isBreath));
}

function buildSceneButtons() {
    els.scenePicker.innerHTML = '';
    SCENES.forEach((scene, idx) => {
        const btn = document.createElement('button');
        btn.type = 'button';
        btn.className = 'scene-chip' + (idx === canvas.sceneIndex ? ' active' : '');
        btn.dataset.sceneIndex = String(idx);
        btn.innerHTML = `<span class="scene-dot" style="background: rgb(${scene.primary.join(',')})"></span><span>${scene.name}</span>`;
        btn.addEventListener('click', () => {
            canvas.setSceneByIndex(idx);
            syncSceneButtons();
        });
        els.scenePicker.appendChild(btn);
    });
}

function syncSceneButtons() {
    const chips = els.scenePicker.querySelectorAll('.scene-chip');
    chips.forEach((chip, idx) => {
        chip.classList.toggle('active', idx === canvas.sceneIndex);
    });
}

function openPrivacy() {
    updateBadges();
    els.privacyModal.hidden = false;
}

function openSettings() {
    els.inputApiKey.value = state.apiKey;
    els.toggleCardio.checked = state.bundles.cardio;
    els.toggleFace.checked = state.bundles.face;
    els.toggleEda.checked = state.bundles.eda;
    els.toggleSettingsTelemetry.checked = consent.getState().enableTelemetry;
    els.apiKeySourceNote.textContent = state.hasEnvApiKey
        ? 'Loaded from SMARTSPECTRA_API_KEY environment / .env (held in memory only, never saved to git).'
        : 'Held in RAM for this session only — never written to git or unencrypted cloud storage.';
    els.settingsModal.hidden = false;
    refreshCameraList();
}

function closeModals() {
    els.privacyModal.hidden = true;
    els.settingsModal.hidden = true;
}

async function refreshCameraList() {
    if (!window.calmLoomHost || typeof window.calmLoomHost.listCameras !== 'function') {
        els.cameraListOutput.textContent = 'Camera discovery available in Electron desktop runtime.';
        return;
    }
    const res = await window.calmLoomHost.listCameras();
    if (!res.ok) {
        els.cameraListOutput.textContent = `Camera discovery notice: ${res.error}`;
    } else if (!res.cameras || res.cameras.length === 0) {
        els.cameraListOutput.textContent =
            'No native webcam detected right now. Connect a webcam for Live SmartSpectra, or use Offline Signal Replay.';
    } else {
        els.cameraListOutput.textContent = `Detected cameras: ${res.cameras
            .map((c) => `${c.name || c.id} (${c.facing})`)
            .join(', ')}`;
    }
}

async function runDeviceReadiness() {
    if (!window.calmLoomHost || typeof window.calmLoomHost.checkReadiness !== 'function') {
        els.readinessOutput.textContent = 'Device readiness check requires the Electron desktop runtime.';
        return;
    }
    const key = els.inputApiKey.value.trim() || state.apiKey.trim();
    if (!key) {
        els.readinessOutput.textContent = 'Enter a Presage API key first to check device readiness.';
        return;
    }
    els.btnCheckReadiness.disabled = true;
    els.readinessOutput.textContent = 'Running SmartSpectra device readiness check…';
    try {
        const res = await window.calmLoomHost.checkReadiness({
            apiKey: key,
            requestedMetrics: getRequestedMetrics(),
            enableTelemetry: els.toggleSettingsTelemetry.checked,
        });
        if (res.ok && res.result) {
            els.readinessOutput.textContent = `Verdict: ${res.result.verdict.toUpperCase()} — ${res.result.reason}`;
        } else {
            els.readinessOutput.textContent = `Readiness check could not complete: ${res.error || 'Unknown error'}`;
        }
    } finally {
        els.btnCheckReadiness.disabled = false;
    }
}

function wireEvents() {
    // 1. Strict Consent Gate controls
    els.consentCheck.addEventListener('change', () => {
        const disabled = !els.consentCheck.checked;
        els.btnConsentEnable.disabled = disabled;
        if (els.btnConsentVideo) els.btnConsentVideo.disabled = disabled;
    });

    els.btnConsentEnable.addEventListener('click', async () => {
        if (!els.consentCheck.checked) return;
        consent.grantCameraConsent({
            enableTelemetry: els.consentTelemetryCheck.checked,
        });
        els.consentGate.hidden = true;
        els.appShell.classList.remove('blurred');
        updateBadges();
        await startLiveSdk();
    });

    if (els.btnConsentVideo) {
        els.btnConsentVideo.addEventListener('click', async () => {
            if (!els.consentCheck.checked) return;
            consent.grantCameraConsent({
                enableTelemetry: els.consentTelemetryCheck.checked,
            });
            els.consentGate.hidden = true;
            els.appShell.classList.remove('blurred');
            updateBadges();
            await startLiveVideoFile();
        });
    }

    els.btnConsentSimulated.addEventListener('click', () => {
        // Explicit Offline Signal Replay: camera consent remains NOT granted!
        els.consentGate.hidden = true;
        els.appShell.classList.remove('blurred');
        startSimulatedReplay('serene');
    });

    // 2. Top bar navigation & kill-switches
    els.btnModeBreathloom.addEventListener('click', () => setViewMode('breathloom'));
    els.btnModeReader.addEventListener('click', () => setViewMode('reader'));

    els.btnToggleCamera.addEventListener('click', async () => {
        if (state.sourceMode === 'live' || state.sourceMode === 'live-file') {
            await stopLiveSdk();
            state.sourceMode = 'idle';
            updateBadges();
            updatePreviewVisibility();
            setSdkStatusText('SDK: Idle', 'idle');
        } else if (state.sourceMode === 'simulated') {
            replay.stop();
            state.sourceMode = 'idle';
            updateBadges();
            setSdkStatusText('SDK: Idle', 'idle');
        } else {
            if (!consent.canStartLiveCamera()) {
                els.consentGate.hidden = false;
                els.appShell.classList.add('blurred');
                return;
            }
            await startLiveSdk();
        }
    });

    els.btnClearSession.addEventListener('click', clearSessionData);
    els.btnOpenPrivacy.addEventListener('click', openPrivacy);
    els.btnOpenSettings.addEventListener('click', openSettings);

    // 3. Simulated demo banner controls
    els.simScenarioSelect.addEventListener('change', (e) => {
        startSimulatedReplay(e.target.value);
    });
    els.btnSwitchToLive.addEventListener('click', async () => {
        if (!consent.canStartLiveCamera()) {
            els.consentGate.hidden = false;
            els.appShell.classList.add('blurred');
            return;
        }
        await startLiveSdk();
    });
    els.btnErrorDismiss.addEventListener('click', clearError);

    // 4. BreathLoom controls
    els.btnToggleAudio.addEventListener('click', () => {
        state.audioEnabled = !state.audioEnabled;
        canvas.setAudioEnabled(state.audioEnabled);
        els.btnToggleAudio.textContent = state.audioEnabled ? 'Ambient Pad: On' : 'Ambient Pad: Off';
        els.btnToggleAudio.setAttribute('aria-pressed', String(state.audioEnabled));
    });

    els.btnToggleReducedMotion.addEventListener('click', () => {
        state.reducedMotion = !state.reducedMotion;
        document.body.classList.toggle('reduced-motion', state.reducedMotion);
        canvas.setReducedMotion(state.reducedMotion);
        els.btnToggleReducedMotion.textContent = state.reducedMotion ? 'Motion: Calm Lock' : 'Motion: Fluid';
        els.btnToggleReducedMotion.setAttribute('aria-pressed', String(state.reducedMotion));
    });

    els.btnToggleHighContrast.addEventListener('click', () => {
        state.highContrast = !state.highContrast;
        document.body.classList.toggle('high-contrast', state.highContrast);
        els.btnToggleHighContrast.textContent = state.highContrast ? 'Contrast: High' : 'Contrast: Calm';
        els.btnToggleHighContrast.setAttribute('aria-pressed', String(state.highContrast));
    });

    els.btnTogglePreview.addEventListener('click', () => {
        state.previewHidden = !state.previewHidden;
        updatePreviewVisibility();
    });

    // 5. Adaptive Calm Reader controls
    els.btnReaderPrev.addEventListener('click', () => reader.previous('button'));
    els.btnReaderNext.addEventListener('click', () => reader.next('button'));
    els.btnReaderBreather.addEventListener('click', () => reader.startBreather());
    els.toggleHandsFree.addEventListener('change', (e) => {
        reader.setHandsFreeEnabled(e.target.checked);
    });
    els.btnBreatherStart.addEventListener('click', () => reader.startBreather());
    els.btnBreatherDismiss.addEventListener('click', () => reader.stopBreather(false));
    els.btnApplyCustomText.addEventListener('click', () => {
        reader.setCustomText(els.customTextArea.value);
        showGestureToast('Loaded custom passages into Adaptive Calm Reader.');
    });
    els.btnResetPassages.addEventListener('click', () => {
        els.customTextArea.value = '';
        reader.setCustomText('');
    });

    // 6. Modals (Privacy & Settings)
    els.btnClosePrivacy.addEventListener('click', closeModals);
    els.btnCloseSettings.addEventListener('click', closeModals);
    els.btnRevokeConsent.addEventListener('click', () => consent.revokeConsent());
    els.btnPrivacyClear.addEventListener('click', clearSessionData);

    els.btnSaveSettings.addEventListener('click', async () => {
        state.apiKey = els.inputApiKey.value.trim();
        state.bundles.cardio = els.toggleCardio.checked;
        state.bundles.face = els.toggleFace.checked;
        state.bundles.eda = els.toggleEda.checked;
        consent.setTelemetryEnabled(els.toggleSettingsTelemetry.checked);
        updateBadges();
        closeModals();
        if (state.sourceMode === 'live' && consent.canStartLiveCamera()) {
            await startLiveSdk();
        }
    });
    els.btnCheckReadiness.addEventListener('click', runDeviceReadiness);

    // 7. Full keyboard accessibility shortcuts
    window.addEventListener('keydown', (e) => {
        const tag = (e.target && e.target.tagName) || '';
        if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') {
            if (e.key === 'Escape') closeModals();
            return;
        }
        if (e.key === 'Escape') {
            closeModals();
        } else if (e.key === 'm' || e.key === 'M') {
            setViewMode(state.viewMode === 'breathloom' ? 'reader' : 'breathloom');
        } else if (e.key === 'p' || e.key === 'P') {
            els.btnToggleCamera.click();
        } else if (e.key === 'b' || e.key === 'B') {
            setViewMode('reader');
            reader.startBreather();
        } else if (e.key === 'h' || e.key === 'H') {
            els.btnToggleHighContrast.click();
        } else if (e.key === 'r' || e.key === 'R') {
            els.btnToggleReducedMotion.click();
        } else if (e.key >= '1' && e.key <= '4') {
            canvas.setSceneByIndex(Number(e.key) - 1);
            syncSceneButtons();
        } else if (state.viewMode === 'reader' && (e.key === 'ArrowDown' || e.key === 'j' || e.key === 'J')) {
            e.preventDefault();
            reader.next('keyboard');
        } else if (state.viewMode === 'reader' && (e.key === 'ArrowUp' || e.key === 'k' || e.key === 'K')) {
            e.preventDefault();
            reader.previous('keyboard');
        }
    });

    // Clean native shutdown when window closes
    window.addEventListener('beforeunload', () => {
        replay.stop();
        canvas.destroy();
        reader.destroy();
        if (state.sdk) {
            try {
                state.sdk.destroy();
            } catch {
                // ignore
            }
        }
    });
}

async function init() {
    els.disclaimerFooter.textContent = NON_MEDICAL_DISCLAIMER;
    buildSceneButtons();
    wireEvents();

    if (state.reducedMotion) {
        document.body.classList.add('reduced-motion');
        canvas.setReducedMotion(true);
        els.btnToggleReducedMotion.textContent = 'Motion: Calm Lock';
        els.btnToggleReducedMotion.setAttribute('aria-pressed', 'true');
    }

    if (window.calmLoomHost && typeof window.calmLoomHost.getHostInfo === 'function') {
        try {
            const info = await window.calmLoomHost.getHostInfo();
            state.sdkVersion = info.sdkVersion || state.sdkVersion;
            state.hasEnvApiKey = Boolean(info.hasEnvApiKey);
            if (info.envApiKey) {
                state.apiKey = info.envApiKey;
            }
            if (info.envVideoFile) {
                state.envVideoFile = info.envVideoFile;
            }
        } catch {
            // ignore host info fallback
        }
    }

    if (window.calmLoomHost && typeof window.calmLoomHost.onFileMetrics === 'function') {
        window.calmLoomHost.onFileStatus((status) => {
            if (state.sourceMode !== 'live-file') return;
            const label = STATUS_LABELS[status] || `Status(${status})`;
            const variant =
                status === ProcessingStatus.kRunning
                    ? 'running'
                    : status === ProcessingStatus.kStarting
                      ? 'starting'
                      : status === ProcessingStatus.kError
                        ? 'error'
                        : 'idle';
            setSdkStatusText(`SDK: ${label}`, variant);
            if (status === ProcessingStatus.kIdle && engine.packetCount > 0) {
                showGestureToast('SmartSpectra video stream completed — all waveforms decoded on-device.');
            }
        });
        window.calmLoomHost.onFileValidation(({ code, timestampUs, hint }) => {
            if (state.sourceMode !== 'live-file') return;
            const snap = engine.ingestValidation(code, timestampUs, hint);
            renderSnapshot(snap);
        });
        window.calmLoomHost.onFileMetrics(({ buf, timestampUs }) => {
            if (state.sourceMode !== 'live-file') return;
            try {
                const snap = engine.ingestBuffer(new Uint8Array(buf), timestampUs);
                renderSnapshot(snap);
            } catch (err) {
                console.error('[calmloom] failed to decode file Metrics packet:', err);
            }
        });
        window.calmLoomHost.onFileError(({ code, message }) => {
            if (state.sourceMode !== 'live-file') return;
            const friendly = (typeof code === 'number' && ERROR_LABELS[code]) || message || 'SmartSpectra error';
            showError(`${friendly}${message && message !== friendly ? ` — ${message}` : ''}`);
            setSdkStatusText('SDK: Error', 'error');
        });
    }

    updateBadges();
    updatePreviewVisibility();
    setSdkStatusText(`SDK v${state.sdkVersion} · Ready`, 'idle');
    renderSnapshot(engine.getSnapshot([]));
    canvas.start();
}

init();
