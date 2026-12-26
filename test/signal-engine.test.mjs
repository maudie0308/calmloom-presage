import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const { ValidationCode } = require('@smartspectra/node-sdk/renderer');
const { Metrics, presage } = require('@smartspectra/node-sdk/messages');
const { CalmLoomSignalEngine } = require('../src/signal-engine');

const ExpressionType = presage.smartspectra.ExpressionType;

function encodeMetrics(obj) {
    return Metrics.encode(Metrics.create(obj)).finish();
}

test('CalmLoomSignalEngine decodes breathing, cardio, and HRV buffers and updates calm state', () => {
    const engine = new CalmLoomSignalEngine();
    let snap;
    for (let i = 0; i < 10; i++) {
        const tsUs = (1000 + i * 200) * 1000;
        const buf = encodeMetrics({
            breathing: {
                rate: [{ value: 11.2, stable: true, confidence: 88, timestamp: tsUs }],
                upperTrace: [{ value: Math.sin(i * 0.6), stable: true, timestamp: tsUs }],
                lowerTrace: [{ value: Math.sin(i * 0.6 - 0.1), stable: true, timestamp: tsUs }],
            },
            cardio: {
                pulseRate: [{ value: 64, stable: true, confidence: 84, timestamp: tsUs }],
                arterialPressureTrace: [{ value: Math.cos(i * 0.9), stable: true, confidence: 84, timestamp: tsUs }],
                hrv: [{ rmssd: 60, sdnn: 68, meanNn: 937, baevsky: 72, confidence: 76, stable: true, timestamp: tsUs }],
            },
        });
        snap = engine.ingestBuffer(buf, tsUs);
    }

    assert.equal(snap.breathing.stable, true);
    assert.ok(Math.abs(snap.breathing.rate - 11.2) < 0.05);
    assert.equal(Math.round(snap.cardio.pulseRate), 64);
    assert.equal(snap.cardio.hrv.rmssd, 60);
    assert.equal(snap.adaptation.pacingState, 'serene');
    assert.equal(snap.adaptation.suggestBreather, false);
    assert.ok(snap.adaptation.calmIndex >= 78);
});

test('elevated breathing rate widens Adaptive Calm Reader typography and suggests optional 30s breather', () => {
    const engine = new CalmLoomSignalEngine();
    let snap;
    for (let i = 0; i < 6; i++) {
        const tsUs = (5000 + i * 500) * 1000;
        const buf = encodeMetrics({
            breathing: {
                rate: [{ value: 22.5, stable: true, confidence: 82, timestamp: tsUs }],
                upperTrace: [{ value: Math.sin(i), stable: true, timestamp: tsUs }],
            },
            cardio: {
                pulseRate: [{ value: 94, stable: true, confidence: 79, timestamp: tsUs }],
            },
        });
        snap = engine.ingestBuffer(buf, tsUs);
    }

    assert.equal(snap.adaptation.pacingState, 'elevated');
    assert.equal(snap.adaptation.suggestBreather, true);
    assert.ok(snap.adaptation.reader.lineHeight >= 2.0);
    assert.ok(snap.adaptation.reader.letterSpacingEm >= 0.02);
});

test('speaking guard pauses breathing-pace adaptation while face.talking is detected', () => {
    const engine = new CalmLoomSignalEngine();
    const tsUs = 10_000_000;
    const snap = engine.ingestBuffer(
        encodeMetrics({
            breathing: { rate: [{ value: 24.0, stable: true, confidence: 65, timestamp: tsUs }] },
            face: { talking: [{ detected: true, stable: true, timestamp: tsUs }] },
        }),
        tsUs,
    );

    assert.equal(snap.face.talking, true);
    assert.equal(snap.adaptation.pacingState, 'speaking-hold');
    assert.equal(snap.adaptation.suggestBreather, false);
    assert.match(snap.adaptation.reader.bannerMessage, /Speech detected/i);
});

test('detects hands-free double-blink, sustained smile, and gentle head nod gestures', () => {
    const engine = new CalmLoomSignalEngine({ gestureCooldownMs: 1000 });
    const allGestures = [];

    // Double blink: rising edge at t=1000ms and t=1500ms
    const blinkSeq = [
        { t: 1000, b: true },
        { t: 1200, b: false },
        { t: 1500, b: true },
        { t: 1700, b: false },
    ];
    for (const step of blinkSeq) {
        const snap = engine.ingestBuffer(
            encodeMetrics({ face: { blinking: [{ detected: step.b, stable: true, timestamp: step.t * 1000 }] } }),
            step.t * 1000,
        );
        allGestures.push(...snap.gestures);
    }

    // Sustained warm smile (3 consecutive packets >= 60% confidence)
    for (let i = 0; i < 3; i++) {
        const tsUs = (3000 + i * 200) * 1000;
        const snap = engine.ingestBuffer(
            encodeMetrics({
                face: {
                    expression: [{
                        stable: true,
                        timestamp: tsUs,
                        scores: [{ type: ExpressionType.HAPPY, confidence: 82 }],
                    }],
                },
            }),
            tsUs,
        );
        allGestures.push(...snap.gestures);
    }

    // Gentle head nod (baseline y=240, dip to y=268, return to y=241 with face span 200)
    const noseYs = [240, 240, 240, 256, 268, 252, 241];
    noseYs.forEach((y, idx) => {
        const tsUs = (6000 + idx * 150) * 1000;
        const snap = engine.ingestBuffer(
            encodeMetrics({
                face: {
                    landmarks: [{
                        stable: true,
                        reset: false,
                        timestamp: tsUs,
                        value: [
                            { x: 320, y: 140 },
                            { x: 320, y },
                            { x: 320, y: 340 },
                        ],
                    }],
                },
            }),
            tsUs,
        );
        allGestures.push(...snap.gestures);
    });

    const types = allGestures.map((g) => g.type);
    assert.ok(types.includes('double-blink'), `expected double-blink in ${types}`);
    assert.ok(types.includes('smile-shift'), `expected smile-shift in ${types}`);
    assert.ok(types.includes('head-nod'), `expected head-nod in ${types}`);
});

test('validation status updates framing guidance and clear() wipes session buffers', () => {
    const engine = new CalmLoomSignalEngine();
    const warnSnap = engine.ingestValidation(ValidationCode.kTooDark, 1000, '');
    assert.equal(warnSnap.validation.label, 'Low Light');
    assert.equal(warnSnap.validation.severity, 'warn');

    const motionSnap = engine.ingestValidation(ValidationCode.kExcessiveMotion, 2000, '');
    assert.ok(motionSnap.adaptation.restlessness > 0);

    engine.clear();
    const cleared = engine.getSnapshot([]);
    assert.equal(cleared.packetCount, 0);
    assert.equal(cleared.breathing.rate, null);
    assert.equal(cleared.breathing.chestTrace.length, 0);
    assert.equal(cleared.adaptation.restlessness, 0);
});
