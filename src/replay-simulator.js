'use strict';

const { ValidationCode } = require('@smartspectra/node-sdk/renderer');
const { Metrics, presage } = require('@smartspectra/node-sdk/messages');

const ExpressionType = presage.smartspectra.ExpressionType;

/**
 * Deterministic Offline Signal Replay / Test Mode generator.
 * Encodes genuine presage.smartspectra.Metrics protobuf buffers via
 * @smartspectra/node-sdk/messages so the exact same decodeMetrics() pipeline
 * and SignalEngine run in both Live SmartSpectra Mode and Simulated Demo Mode.
 *
 * Always clearly labeled as SIMULATED DEMO in the UI; never accesses a camera.
 */
const REPLAY_SCENARIOS = Object.freeze({
    serene: {
        id: 'serene',
        name: 'Serene Flow',
        description: 'Calm 11 BR/min coherent breathing, steady 64 BPM pulse, gentle smile glow.',
    },
    'elevated-reset': {
        id: 'elevated-reset',
        name: 'Brisk Pace -> 30s Reset',
        description: 'Starts elevated (21 BR/min) to trigger Adaptive Calm Reader spacing & breather cue, then settles calmly.',
    },
    'hands-free': {
        id: 'hands-free',
        name: 'Hands-Free Gestures',
        description: 'Demonstrates double-blink advance, warm smile scene shift, gentle nod, and speaking-hold guard.',
    },
});

function buildSimulatedMetricsBuffer(scenarioId, tickIndex, baseEpochUs) {
    const dtSec = 0.2; // 5 Hz packet cadence
    const tSec = tickIndex * dtSec;
    const tsUs = baseEpochUs + Math.round(tSec * 1_000_000);

    let breathRate = 11.4;
    let pulseRate = 64.0;
    let rmssd = 61.5;
    let talking = false;
    let blinking = false;
    let exprType = ExpressionType.NEUTRAL;
    let exprConf = 78;
    let noseY = 240;
    let validationCode = ValidationCode.kOk;

    if (scenarioId === 'serene') {
        breathRate = 11.2 + Math.sin(tSec * 0.12) * 0.8;
        pulseRate = 63.5 + Math.sin(tSec * 0.2) * 1.4;
        rmssd = 62.0 + Math.sin(tSec * 0.08) * 4.0;
        if (tickIndex % 42 === 12) blinking = true;
        if (tSec % 28 > 14 && tSec % 28 < 18) {
            exprType = ExpressionType.HAPPY;
            exprConf = 74;
        }
    } else if (scenarioId === 'elevated-reset') {
        const cycle = tSec % 36;
        if (cycle < 15) {
            // Brisk breathing + mild restlessness -> triggers calm adaptation & 30s breather
            breathRate = 21.4 + Math.sin(tSec * 0.4) * 1.1;
            pulseRate = 89.0 + Math.sin(tSec * 0.6) * 3.5;
            rmssd = 28.0;
            if (tickIndex % 15 === 4) validationCode = ValidationCode.kExcessiveMotion;
        } else {
            // Smooth exhale settling down
            const progress = Math.min(1, (cycle - 15) / 14);
            breathRate = 21.4 - progress * 10.6;
            pulseRate = 89.0 - progress * 22.0;
            rmssd = 28.0 + progress * 34.0;
            if (progress > 0.7) {
                exprType = ExpressionType.HAPPY;
                exprConf = 70;
            }
        }
    } else if (scenarioId === 'hands-free') {
        const cycle = tickIndex % 85; // 17s loop
        breathRate = 12.6 + Math.sin(tSec * 0.18) * 0.9;
        pulseRate = 68.0 + Math.sin(tSec * 0.22) * 1.8;
        rmssd = 55.0;

        // Intentional double-blink around ticks 14 and 17
        if (cycle === 14 || cycle === 17) {
            blinking = true;
        }
        // Sustained warm smile around ticks 32..36 -> Aurora scene shift
        if (cycle >= 32 && cycle <= 36) {
            exprType = ExpressionType.HAPPY;
            exprConf = 82;
        }
        // Gentle head nod around ticks 50..56 (nose Y dips down then returns)
        if (cycle === 52) noseY = 258;
        if (cycle === 53) noseY = 266;
        if (cycle === 54) noseY = 252;
        if (cycle === 55) noseY = 241;

        // Brief speaking segment around ticks 66..74 -> triggers speaking-hold guard
        if (cycle >= 66 && cycle <= 74) {
            talking = true;
        }
    }

    const breathOmega = (2 * Math.PI * breathRate) / 60;
    const pulseOmega = (2 * Math.PI * pulseRate) / 60;

    // Emit 3 sub-samples per packet so waveforms look fluid and authentic
    const upperTrace = [];
    const lowerTrace = [];
    const arterialPressureTrace = [];
    for (let s = 0; s < 3; s++) {
        const st = tSec + s * (dtSec / 3);
        const sTs = tsUs + Math.round(s * (dtSec / 3) * 1_000_000);
        const chest = Math.sin(breathOmega * st) * 0.85 + Math.sin(breathOmega * st * 2) * 0.1;
        const abd = Math.sin(breathOmega * st - 0.18) * 0.78;
        const pulseWave =
            Math.sin(pulseOmega * st) * 0.65 +
            Math.sin(pulseOmega * st * 2 - 0.8) * 0.28; // characteristic dicrotic notch shape
        upperTrace.push({ value: chest, stable: true, timestamp: sTs });
        lowerTrace.push({ value: abd, stable: true, timestamp: sTs });
        arterialPressureTrace.push({
            value: pulseWave,
            stable: true,
            confidence: 84,
            timestamp: sTs,
        });
    }

    const payload = Metrics.create({
        breathing: {
            rate: [{ value: breathRate, stable: true, confidence: 86, timestamp: tsUs }],
            upperTrace,
            lowerTrace,
        },
        cardio: {
            pulseRate: [{ value: pulseRate, stable: true, confidence: 84, timestamp: tsUs }],
            arterialPressureTrace,
            hrv: [
                {
                    rmssd,
                    meanNn: 60000 / pulseRate,
                    sdnn: rmssd * 1.12,
                    baevsky: Math.max(35, 165 - rmssd * 1.4),
                    timestamp: tsUs,
                    confidence: 78,
                    stable: true,
                },
            ],
        },
        face: {
            blinking: [{ detected: blinking, stable: true, timestamp: tsUs }],
            talking: [{ detected: talking, stable: true, timestamp: tsUs }],
            expression: [
                {
                    stable: true,
                    timestamp: tsUs,
                    scores: [
                        { type: exprType, confidence: exprConf },
                        {
                            type:
                                exprType === ExpressionType.NEUTRAL
                                    ? ExpressionType.HAPPY
                                    : ExpressionType.NEUTRAL,
                            confidence: Math.max(5, 100 - exprConf),
                        },
                    ],
                },
            ],
            landmarks: [
                {
                    stable: true,
                    reset: false,
                    timestamp: tsUs,
                    value: [
                        { x: 320, y: 140 }, // forehead reference
                        { x: 320, y: noseY }, // nose tip (#1)
                        { x: 320, y: 340 }, // chin reference (face span = 200)
                    ],
                },
            ],
        },
    });

    const buffer = Metrics.encode(payload).finish();
    return { buffer, timestampUs: tsUs, validationCode };
}

class OfflineSignalReplay {
    constructor({ onMetrics, onValidation }) {
        this.onMetrics = onMetrics;
        this.onValidation = onValidation;
        this.scenarioId = 'serene';
        this._timer = null;
        this._tick = 0;
        this._baseEpochUs = Date.now() * 1000;
    }

    setScenario(scenarioId) {
        if (scenarioId in REPLAY_SCENARIOS) {
            this.scenarioId = scenarioId;
            this._tick = 0;
        }
    }

    start(scenarioId) {
        if (scenarioId) this.setScenario(scenarioId);
        this.stop();
        this._baseEpochUs = Date.now() * 1000;
        this._emitTick();
        this._timer = setInterval(() => this._emitTick(), 200);
    }

    _emitTick() {
        const packet = buildSimulatedMetricsBuffer(
            this.scenarioId,
            this._tick++,
            this._baseEpochUs,
        );
        if (this.onValidation) {
            this.onValidation(packet.validationCode, packet.timestampUs, '');
        }
        if (this.onMetrics) {
            this.onMetrics(packet.buffer, packet.timestampUs);
        }
    }

    stop() {
        if (this._timer) {
            clearInterval(this._timer);
            this._timer = null;
        }
    }

    isRunning() {
        return this._timer !== null;
    }
}

module.exports = {
    REPLAY_SCENARIOS,
    buildSimulatedMetricsBuffer,
    OfflineSignalReplay,
};
