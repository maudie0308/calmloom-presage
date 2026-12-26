import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const rootSdk = require('@smartspectra/node-sdk');
const rendererSdk = require('@smartspectra/node-sdk/renderer');
const { Metrics, decodeMetrics, presage } = require('@smartspectra/node-sdk/messages');
const { REPLAY_SCENARIOS, buildSimulatedMetricsBuffer } = require('../src/replay-simulator');

test('native @smartspectra/node-sdk loads cleanly with expected exports', () => {
    assert.equal(typeof rootSdk.SmartSpectraSDK, 'function');
    assert.equal(typeof rootSdk.SmartSpectraSDK.version, 'string');
    assert.match(rootSdk.SmartSpectraSDK.version, /^\d+\.\d+\.\d+/);
    assert.equal(typeof rootSdk.SmartSpectraSDK.availableCameras, 'function');
    assert.ok(Array.isArray(rootSdk.SmartSpectraSDK.availableCameras()));
    assert.equal(typeof rendererSdk.SmartSpectraSDK, 'function');
});

test('requested metric bundles never include unavailable SmartSpectra metrics', () => {
    const unavailable = new Set([
        rootSdk.MetricType.BREATHING_AMPLITUDE,
        rootSdk.MetricType.APNEA,
        rootSdk.MetricType.RESPIRATORY_LINE_LENGTH,
        rootSdk.MetricType.BASELINE,
        rootSdk.MetricType.INHALE_EXHALE_RATIO,
    ]);
    const bundles = [
        ...rendererSdk.breathingMetrics,
        ...rendererSdk.cardioMetrics,
        ...rendererSdk.faceMetrics,
        ...rendererSdk.edaMetrics,
    ];
    assert.ok(bundles.length >= 10);
    for (const metricCode of bundles) {
        assert.equal(
            unavailable.has(metricCode),
            false,
            `Metric code ${metricCode} must not be requested (Unavailable in SmartSpectra)`,
        );
    }
});

test('OfflineSignalReplay produces real protobuf buffers decoded by @smartspectra/node-sdk/messages', () => {
    const baseUs = 1_766_700_000_000_000;
    for (const scenarioId of Object.keys(REPLAY_SCENARIOS)) {
        const packet = buildSimulatedMetricsBuffer(scenarioId, 10, baseUs);
        assert.ok(packet.buffer instanceof Uint8Array);
        assert.ok(packet.buffer.byteLength > 20);
        const decoded = decodeMetrics(packet.buffer);
        assert.ok(decoded.breathing?.rate?.length > 0);
        assert.ok(decoded.breathing?.upperTrace?.length >= 3);
        assert.ok(decoded.cardio?.pulseRate?.length > 0);
        assert.ok(decoded.cardio?.arterialPressureTrace?.length >= 3);
        assert.ok(decoded.cardio?.hrv?.length > 0);
        assert.ok(decoded.face?.expression?.length > 0);
        assert.ok(decoded.face?.landmarks?.length > 0);
    }
});

test('protobuf Metrics roundtrip preserves ExpressionType enum values', () => {
    const msg = Metrics.create({
        face: {
            expression: [
                {
                    stable: true,
                    timestamp: 2_000_000,
                    scores: [{ type: presage.smartspectra.ExpressionType.HAPPY, confidence: 81.5 }],
                },
            ],
        },
    });
    const decoded = decodeMetrics(Metrics.encode(msg).finish());
    assert.equal(decoded.face.expression[0].scores[0].type, presage.smartspectra.ExpressionType.HAPPY);
});
