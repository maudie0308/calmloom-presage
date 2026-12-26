import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const rootSdk = require('@smartspectra/node-sdk');
const rendererSdk = require('@smartspectra/node-sdk/renderer');
const messages = require('@smartspectra/node-sdk/messages');

const UNAVAILABLE_METRICS = new Set([
    rootSdk.MetricType.BREATHING_AMPLITUDE,
    rootSdk.MetricType.APNEA,
    rootSdk.MetricType.RESPIRATORY_LINE_LENGTH,
    rootSdk.MetricType.BASELINE,
    rootSdk.MetricType.INHALE_EXHALE_RATIO,
]);

const requested = [
    ...rootSdk.breathingMetrics,
    ...rootSdk.cardioMetrics,
    ...rootSdk.faceMetrics,
    ...rootSdk.edaMetrics,
];

for (const code of requested) {
    if (UNAVAILABLE_METRICS.has(code)) {
        throw new Error(`Requested metric ${code} is marked Unavailable by SmartSpectra SDK`);
    }
}

const cameras = rootSdk.SmartSpectraSDK.availableCameras();
const sample = messages.Metrics.create({
    breathing: { rate: [{ value: 12.0, stable: true, confidence: 88, timestamp: 1_000_000 }] },
    cardio: { pulseRate: [{ value: 66.0, stable: true, confidence: 82, timestamp: 1_000_000 }] },
});
const encoded = messages.Metrics.encode(sample).finish();
const decoded = messages.decodeMetrics(encoded);

console.log(JSON.stringify({
    ok: true,
    platform: process.platform,
    arch: process.arch,
    sdkVersion: rootSdk.SmartSpectraSDK.version,
    rendererSdkVersion: rendererSdk.SmartSpectraSDK.version,
    requestedMetricsCount: requested.length,
    detectedCameras: cameras.length,
    decodedBreathRate: decoded.breathing?.rate?.[0]?.value,
    decodedPulseRate: decoded.cardio?.pulseRate?.[0]?.value,
}, null, 2));
