'use strict';

const { ValidationCode } = require('@smartspectra/node-sdk/renderer');
const { decodeMetrics, presage } = require('@smartspectra/node-sdk/messages');
const { EXPRESSION_LABELS, VALIDATION_GUIDANCE } = require('./constants');

const ExpressionType = presage.smartspectra.ExpressionType;

// Map both integer enum values and string names back to numeric ExpressionType
const EXPRESSION_NAME_TO_ID = Object.freeze(
    Object.fromEntries(Object.entries(ExpressionType).map(([name, id]) => [name, id])),
);

function normalizeExpressionType(rawType) {
    if (typeof rawType === 'number' && Number.isFinite(rawType)) return rawType;
    if (typeof rawType === 'string' && rawType in EXPRESSION_NAME_TO_ID) {
        return EXPRESSION_NAME_TO_ID[rawType];
    }
    return ExpressionType.UNSPECIFIED;
}

function tsToMs(ts) {
    if (ts == null) return 0;
    if (typeof ts === 'number') return ts / 1000;
    if (typeof ts === 'bigint') return Number(ts) / 1000;
    if (typeof ts.toNumber === 'function') return ts.toNumber() / 1000;
    return Number(ts) / 1000;
}

function clamp(v, min, max) {
    return Math.min(max, Math.max(min, v));
}

function pushRing(arr, value, maxLen) {
    arr.push(value);
    if (arr.length > maxLen) {
        arr.splice(0, arr.length - maxLen);
    }
}

function normalizeTraceBuffer(arr) {
    if (arr.length < 4) return 0;
    let min = Infinity;
    let max = -Infinity;
    for (let i = 0; i < arr.length; i++) {
        const v = arr[i];
        if (v < min) min = v;
        if (v > max) max = v;
    }
    const span = max - min;
    if (span < 1e-4) return 0;
    const latest = arr[arr.length - 1];
    return clamp(((latest - min) / span) * 2 - 1, -1, 1);
}

/**
 * Pure, deterministic human-signal interpreter for CalmLoom.
 * Accepts raw protobuf Uint8Array/Buffer payloads via ingestBuffer() (decoding
 * through @smartspectra/node-sdk/messages) or already-decoded Metrics objects
 * via ingestMetrics().
 */
class CalmLoomSignalEngine {
    constructor(options = {}) {
        this.elevatedBreathThreshold = options.elevatedBreathThreshold ?? 18.0;
        this.elevatedPulseThreshold = options.elevatedPulseThreshold ?? 90.0;
        this.gestureCooldownMs = options.gestureCooldownMs ?? 2800;
        this.doubleBlinkWindowMs = options.doubleBlinkWindowMs ?? 1300;
        this.maxWaveformSamples = options.maxWaveformSamples ?? 160;
        this.clear();
    }

    clear() {
        this.startedAtMs = null;
        this.lastPacketAtMs = null;
        this.packetCount = 0;

        // Latest live readings (null until observed)
        this.breathingRate = null;
        this.breathingRateConfidence = 0;
        this.breathingRateStable = false;

        this.pulseRate = null;
        this.pulseRateConfidence = 0;
        this.pulseRateStable = false;

        this.hrv = null; // { rmssd, sdnn, meanNn, baevsky, confidence, stable }
        this.edaLatest = null;

        this.blinking = false;
        this.talking = false;
        this.expressionType = ExpressionType.NEUTRAL;
        this.expressionLabel = EXPRESSION_LABELS[ExpressionType.NEUTRAL];
        this.expressionConfidence = 0;

        // Rolling raw trace buffers for live waveforms & phase normalization
        this.chestTrace = [];
        this.abdomenTrace = [];
        this.pulseTrace = [];
        this.pulseRateHistory = [];
        this.breathPhase = 0;       // -1 (exhale trough) .. +1 (inhale peak)
        this.prevBreathPhase = 0;
        this.breathDirection = 'neutral'; // 'inhale' | 'exhale' | 'neutral'
        this.pulseShimmer = 0;      // -1..+1 relative arterial pressure waveform shape

        // Validation / motion tracking
        this.validationCode = ValidationCode.kOk;
        this.validationHint = '';
        this.validationSeverity = 'ok';
        this.validationLabel = VALIDATION_GUIDANCE[ValidationCode.kOk].label;
        this.validationGuidance = VALIDATION_GUIDANCE[ValidationCode.kOk].guidance;
        this.motionEvents = 0;
        this.restlessness = 0; // 0..100

        // Hands-free gesture state (blink / nod / expression)
        this._prevBlinkDetected = false;
        this._blinkTimestamps = [];
        this._lastGestureAt = {
            'double-blink': -Infinity,
            'head-nod': -Infinity,
            'smile-shift': -Infinity,
            'surprise-shift': -Infinity,
        };
        this._noseYHistory = [];
        this._smileStreak = 0;
        this._surpriseStreak = 0;

        // Derived CalmLoom adaptation state
        this.calmIndex = 72; // 0..100 (ergonomic pacing smoothness, NOT a medical score)
        this.pacingState = 'warming'; // 'warming' | 'serene' | 'steady' | 'elevated' | 'speaking-hold'
        this.suggestBreather = false;
        this._elevatedStreak = 0;
        this.lastGesture = null;
    }

    ingestValidation(code, timestampUs = 0, hint = '') {
        this.validationCode = code;
        this.validationHint = hint || '';
        const info = VALIDATION_GUIDANCE[code] || {
            severity: 'info',
            label: `Status (${code})`,
            guidance: hint || 'Adjust framing or lighting for a steadier signal.',
        };
        this.validationSeverity = info.severity;
        this.validationLabel = info.label;
        this.validationGuidance = hint ? `${info.guidance} (${hint})` : info.guidance;

        if (code === ValidationCode.kExcessiveMotion) {
            this.motionEvents += 1;
            this.restlessness = clamp(this.restlessness + 22, 0, 100);
        } else if (code === ValidationCode.kOk) {
            this.restlessness = clamp(this.restlessness * 0.92, 0, 100);
        }
        this._recomputeAdaptation();
        return this.getSnapshot([]);
    }

    ingestBuffer(buf, timestampUs = 0) {
        const decoded = decodeMetrics(buf);
        return this.ingestMetrics(decoded, timestampUs);
    }

    ingestMetrics(metrics, timestampUs = 0) {
        if (!metrics || typeof metrics !== 'object') {
            return this.getSnapshot([]);
        }
        const nowMs = this._resolveTimestampMs(metrics, timestampUs);
        if (this.startedAtMs === null) this.startedAtMs = nowMs;
        this.lastPacketAtMs = nowMs;
        this.packetCount += 1;

        const gestures = [];

        // 1. Breathing signals (CHEST_BREATHING, ABDOMEN_BREATHING, BREATHING_RATE)
        const breathing = metrics.breathing;
        if (breathing) {
            if (Array.isArray(breathing.upperTrace) && breathing.upperTrace.length > 0) {
                for (const sample of breathing.upperTrace) {
                    if (typeof sample.value === 'number' && Number.isFinite(sample.value)) {
                        pushRing(this.chestTrace, sample.value, this.maxWaveformSamples);
                    }
                }
            }
            if (Array.isArray(breathing.lowerTrace) && breathing.lowerTrace.length > 0) {
                for (const sample of breathing.lowerTrace) {
                    if (typeof sample.value === 'number' && Number.isFinite(sample.value)) {
                        pushRing(this.abdomenTrace, sample.value, this.maxWaveformSamples);
                    }
                }
            }
            if (Array.isArray(breathing.rate) && breathing.rate.length > 0) {
                const latest = breathing.rate[breathing.rate.length - 1];
                if (typeof latest.value === 'number' && Number.isFinite(latest.value) && latest.value > 0) {
                    this.breathingRate = latest.value;
                    this.breathingRateConfidence = Number(latest.confidence || 0);
                    this.breathingRateStable = Boolean(latest.stable) || this.breathingRateConfidence >= 45;
                }
            }

            const chestNorm = normalizeTraceBuffer(this.chestTrace.slice(-48));
            const abdNorm = normalizeTraceBuffer(this.abdomenTrace.slice(-48));
            const combinedPhase =
                this.abdomenTrace.length >= 4 && this.chestTrace.length >= 4
                    ? chestNorm * 0.65 + abdNorm * 0.35
                    : this.chestTrace.length >= 4
                      ? chestNorm
                      : abdNorm;

            this.prevBreathPhase = this.breathPhase;
            // Gentle exponential smoothing for organic motion
            this.breathPhase = this.breathPhase * 0.55 + combinedPhase * 0.45;
            const delta = this.breathPhase - this.prevBreathPhase;
            if (delta > 0.015) this.breathDirection = 'inhale';
            else if (delta < -0.015) this.breathDirection = 'exhale';
        }

        // 2. Cardio signals (PULSE_RATE, ARTERIAL_PRESSURE_TRACE, HRV)
        const cardio = metrics.cardio;
        if (cardio) {
            if (Array.isArray(cardio.pulseRate) && cardio.pulseRate.length > 0) {
                const latest = cardio.pulseRate[cardio.pulseRate.length - 1];
                if (typeof latest.value === 'number' && Number.isFinite(latest.value) && latest.value > 0) {
                    this.pulseRate = latest.value;
                    this.pulseRateConfidence = Number(latest.confidence || 0);
                    this.pulseRateStable = Boolean(latest.stable) || this.pulseRateConfidence >= 40;
                    pushRing(this.pulseRateHistory, latest.value, 24);
                }
            }
            if (Array.isArray(cardio.arterialPressureTrace) && cardio.arterialPressureTrace.length > 0) {
                for (const sample of cardio.arterialPressureTrace) {
                    if (typeof sample.value === 'number' && Number.isFinite(sample.value)) {
                        pushRing(this.pulseTrace, sample.value, this.maxWaveformSamples);
                    }
                }
                this.pulseShimmer = normalizeTraceBuffer(this.pulseTrace.slice(-36));
            }
            if (Array.isArray(cardio.hrv) && cardio.hrv.length > 0) {
                const latest = cardio.hrv[cardio.hrv.length - 1];
                if (latest && Number.isFinite(latest.rmssd)) {
                    this.hrv = {
                        rmssd: Number(latest.rmssd),
                        sdnn: Number(latest.sdnn || 0),
                        meanNn: Number(latest.meanNn || 0),
                        baevsky: Number(latest.baevsky || 0),
                        confidence: Number(latest.confidence || 0),
                        stable: Boolean(latest.stable) || Number(latest.confidence || 0) >= 50,
                    };
                }
            }
        }

        // 3. Optional EDA Proxy trace
        if (metrics.eda && Array.isArray(metrics.eda.trace) && metrics.eda.trace.length > 0) {
            const latest = metrics.eda.trace[metrics.eda.trace.length - 1];
            if (typeof latest.value === 'number' && Number.isFinite(latest.value)) {
                this.edaLatest = latest.value;
            }
        }

        // 4. Face signals (BLINKING, TALKING, EXPRESSIONS, FACE_LANDMARKS)
        const face = metrics.face;
        if (face) {
            // Talking guard (per Presage breathing model card: talking degrades breathing rate)
            if (Array.isArray(face.talking) && face.talking.length > 0) {
                const latest = face.talking[face.talking.length - 1];
                this.talking = Boolean(latest.detected);
            }

            // Intentional double-blink detection
            if (Array.isArray(face.blinking) && face.blinking.length > 0) {
                for (const sample of face.blinking) {
                    const detected = Boolean(sample.detected);
                    const sampleMs = tsToMs(sample.timestamp) || nowMs;
                    if (detected && !this._prevBlinkDetected) {
                        this._blinkTimestamps.push(sampleMs);
                        // Keep recent blinks within window
                        this._blinkTimestamps = this._blinkTimestamps.filter(
                            (t) => sampleMs - t <= this.doubleBlinkWindowMs,
                        );
                        if (
                            this._blinkTimestamps.length >= 2 &&
                            sampleMs - this._lastGestureAt['double-blink'] >= this.gestureCooldownMs
                        ) {
                            this._lastGestureAt['double-blink'] = sampleMs;
                            this._blinkTimestamps = [];
                            gestures.push({
                                type: 'double-blink',
                                label: 'Double-blink cue',
                                timestampMs: sampleMs,
                            });
                        }
                    }
                    this._prevBlinkDetected = detected;
                    this.blinking = detected;
                }
            }

            // Expression classification -> gentle scene shift cues
            if (Array.isArray(face.expression) && face.expression.length > 0) {
                const latest = face.expression[face.expression.length - 1];
                const scores = Array.isArray(latest.scores) ? latest.scores : [];
                let topType = ExpressionType.NEUTRAL;
                let topConf = 0;
                for (const s of scores) {
                    const conf = Number(s.confidence || 0);
                    if (conf > topConf) {
                        topConf = conf;
                        topType = normalizeExpressionType(s.type);
                    }
                }
                this.expressionType = topType;
                this.expressionLabel = EXPRESSION_LABELS[topType] || 'Neutral';
                this.expressionConfidence = topConf;

                if (topType === ExpressionType.HAPPY && topConf >= 60) {
                    this._smileStreak += 1;
                    if (
                        this._smileStreak >= 3 &&
                        nowMs - this._lastGestureAt['smile-shift'] >= this.gestureCooldownMs * 1.5
                    ) {
                        this._lastGestureAt['smile-shift'] = nowMs;
                        this._smileStreak = 0;
                        gestures.push({
                            type: 'smile-shift',
                            label: 'Warm smile -> Aurora scene',
                            timestampMs: nowMs,
                        });
                    }
                } else {
                    this._smileStreak = Math.max(0, this._smileStreak - 1);
                }

                if (topType === ExpressionType.SURPRISE && topConf >= 58) {
                    this._surpriseStreak += 1;
                    if (
                        this._surpriseStreak >= 2 &&
                        nowMs - this._lastGestureAt['surprise-shift'] >= this.gestureCooldownMs * 1.5
                    ) {
                        this._lastGestureAt['surprise-shift'] = nowMs;
                        this._surpriseStreak = 0;
                        gestures.push({
                            type: 'surprise-shift',
                            label: 'Bright expression -> Next scene',
                            timestampMs: nowMs,
                        });
                    }
                } else {
                    this._surpriseStreak = 0;
                }
            }

            // Facial landmarks -> gentle head nod gesture & subtle restlessness estimate
            if (Array.isArray(face.landmarks) && face.landmarks.length > 0) {
                const latest = face.landmarks[face.landmarks.length - 1];
                const pts = Array.isArray(latest.value) ? latest.value : [];
                if (pts.length > 0 && !latest.reset) {
                    // Use nose tip landmark (#1 in MediaPipe 478) when available, else centroid Y
                    let yAnchor = 0;
                    if (pts.length > 1 && Number.isFinite(pts[1].y)) {
                        yAnchor = pts[1].y;
                    } else {
                        for (let i = 0; i < pts.length; i++) yAnchor += pts[i].y;
                        yAnchor /= pts.length;
                    }

                    // Estimate face vertical scale for scale-invariant nod detection
                    let minY = Infinity;
                    let maxY = -Infinity;
                    for (let i = 0; i < pts.length; i++) {
                        if (pts[i].y < minY) minY = pts[i].y;
                        if (pts[i].y > maxY) maxY = pts[i].y;
                    }
                    const faceSpan = Math.max(maxY - minY, 120);

                    pushRing(this._noseYHistory, { y: yAnchor, t: nowMs }, 16);
                    if (this._noseYHistory.length >= 6) {
                        const baseline =
                            (this._noseYHistory[0].y +
                                this._noseYHistory[1].y +
                                this._noseYHistory[2].y) /
                            3;
                        let peakDown = 0;
                        for (let i = 3; i < this._noseYHistory.length - 1; i++) {
                            const down = (this._noseYHistory[i].y - baseline) / faceSpan;
                            if (down > peakDown) peakDown = down;
                        }
                        const currentOffset = Math.abs((yAnchor - baseline) / faceSpan);
                        // Gentle nod: moved downward >= 8% of face height then returned near baseline
                        if (
                            peakDown >= 0.08 &&
                            currentOffset <= 0.045 &&
                            nowMs - this._lastGestureAt['head-nod'] >= this.gestureCooldownMs
                        ) {
                            this._lastGestureAt['head-nod'] = nowMs;
                            this._noseYHistory = [];
                            gestures.push({
                                type: 'head-nod',
                                label: 'Gentle nod cue',
                                timestampMs: nowMs,
                            });
                        }

                        // Subtle restlessness contribution from rapid jitter
                        const prev = this._noseYHistory[this._noseYHistory.length - 2];
                        if (prev) {
                            const step = Math.abs(yAnchor - prev.y) / faceSpan;
                            if (step > 0.06) {
                                this.restlessness = clamp(this.restlessness + 6, 0, 100);
                            } else {
                                this.restlessness = clamp(this.restlessness * 0.96, 0, 100);
                            }
                        }
                    }
                } else if (latest.reset) {
                    this._noseYHistory = [];
                }
            }
        }

        if (gestures.length > 0) {
            this.lastGesture = gestures[gestures.length - 1];
        }

        this._recomputeAdaptation();
        return this.getSnapshot(gestures);
    }

    _resolveTimestampMs(metrics, fallbackUs) {
        const candidates = [
            metrics.breathing?.rate?.[0]?.timestamp,
            metrics.breathing?.upperTrace?.[0]?.timestamp,
            metrics.cardio?.pulseRate?.[0]?.timestamp,
            metrics.face?.blinking?.[0]?.timestamp,
            metrics.face?.expression?.[0]?.timestamp,
        ];
        for (const c of candidates) {
            const ms = tsToMs(c);
            if (ms > 0) return ms;
        }
        if (fallbackUs > 0) return fallbackUs / 1000;
        return Date.now();
    }

    _recomputeAdaptation() {
        const elapsedSec =
            this.startedAtMs != null && this.lastPacketAtMs != null
                ? Math.max(0, (this.lastPacketAtMs - this.startedAtMs) / 1000)
                : 0;

        // Pulse steadiness (low short-term BPM jitter -> smoother particles)
        let pulseSpread = 0;
        if (this.pulseRateHistory.length >= 3) {
            let min = Infinity;
            let max = -Infinity;
            for (const p of this.pulseRateHistory) {
                if (p < min) min = p;
                if (p > max) max = p;
            }
            pulseSpread = max - min;
        }

        // Compute ergonomic calmIndex (0..100) for UI visual pacing ONLY
        let score = 76;
        if (this.breathingRate !== null && !this.talking) {
            // Ideal calm breathing cadence around 6-14 BR/min; brisk > 18 lowers pacing calm score
            if (this.breathingRate <= 14) {
                score += 12;
            } else if (this.breathingRate <= 17.5) {
                score += 4;
            } else {
                score -= Math.min(34, (this.breathingRate - 17) * 4.5);
            }
        }
        if (this.pulseRate !== null) {
            score -= Math.min(14, pulseSpread * 1.1);
            if (this.pulseRate > this.elevatedPulseThreshold) {
                score -= Math.min(15, (this.pulseRate - this.elevatedPulseThreshold) * 0.9);
            }
        }
        if (this.hrv && this.hrv.stable && this.hrv.rmssd > 0) {
            // Gentle nudge when HRV has completed its 60s window
            score += clamp((this.hrv.rmssd - 35) * 0.22, -8, 10);
        }
        score -= this.restlessness * 0.25;
        this.calmIndex = Math.round(clamp(score, 12, 98));

        // Speaking guard takes priority so talking never causes false breathing-pace alerts
        if (this.talking) {
            this.pacingState = 'speaking-hold';
            this.suggestBreather = false;
            return;
        }

        const hasLiveEstimate =
            this.breathingRate !== null || this.pulseRate !== null || this.chestTrace.length >= 8;
        if (!hasLiveEstimate) {
            this.pacingState = 'warming';
            this.suggestBreather = false;
            return;
        }

        const briskBreathing =
            this.breathingRate !== null &&
            this.breathingRate >= this.elevatedBreathThreshold &&
            (this.breathingRateStable || elapsedSec >= 10);
        const elevatedRestlessness = this.restlessness >= 42;

        if (briskBreathing || elevatedRestlessness || this.calmIndex < 52) {
            this._elevatedStreak += 1;
            this.pacingState = 'elevated';
            if (this._elevatedStreak >= 3) {
                this.suggestBreather = true;
            }
        } else {
            this._elevatedStreak = Math.max(0, this._elevatedStreak - 1);
            if (this._elevatedStreak === 0) {
                this.suggestBreather = false;
            }
            this.pacingState = this.calmIndex >= 78 ? 'serene' : 'steady';
        }
    }

    getSnapshot(gestures = []) {
        const elapsedSec =
            this.startedAtMs != null && this.lastPacketAtMs != null
                ? Math.max(0, (this.lastPacketAtMs - this.startedAtMs) / 1000)
                : 0;

        // Ergonomic typography & motion adaptation parameters for Adaptive Calm Reader
        const isElevated = this.pacingState === 'elevated';
        const isSerene = this.pacingState === 'serene';
        const readerAdaptation = {
            lineHeight: isElevated ? 2.05 : isSerene ? 1.72 : 1.84,
            letterSpacingEm: isElevated ? 0.025 : isSerene ? 0.004 : 0.012,
            dimSurroundings: isElevated ? 0.34 : isSerene ? 0.62 : 0.5,
            motionScale: isElevated ? 0.45 : isSerene ? 1.0 : 0.78,
            bannerMessage:
                this.pacingState === 'speaking-hold'
                    ? 'Speech detected — holding breathing adaptation steady (per SmartSpectra breathing model card).'
                    : isElevated
                      ? 'Brisk pace noticed — typography spaced out and motion softened. Take a 30s breather anytime.'
                      : isSerene
                        ? 'Serene cadence — balanced focus spotlight and gentle ambient rings.'
                        : 'Steady rhythm — adapting subtly to your natural breathing.',
        };

        return {
            elapsedSec,
            packetCount: this.packetCount,
            breathing: {
                rate: this.breathingRate,
                confidence: this.breathingRateConfidence,
                stable: this.breathingRateStable,
                phase: this.breathPhase,
                direction: this.breathDirection,
                chestTrace: this.chestTrace.slice(-90),
                abdomenTrace: this.abdomenTrace.slice(-90),
                warmupProgress: clamp(elapsedSec / 30, 0, 1),
            },
            cardio: {
                pulseRate: this.pulseRate,
                confidence: this.pulseRateConfidence,
                stable: this.pulseRateStable,
                pulseShimmer: this.pulseShimmer,
                pulseTrace: this.pulseTrace.slice(-90),
                hrv: this.hrv,
                pulseWarmupProgress: clamp(elapsedSec / 12, 0, 1),
                hrvWarmupProgress: clamp(elapsedSec / 60, 0, 1),
            },
            eda: {
                latest: this.edaLatest,
            },
            face: {
                blinking: this.blinking,
                talking: this.talking,
                expressionType: this.expressionType,
                expressionLabel: this.expressionLabel,
                expressionConfidence: this.expressionConfidence,
            },
            validation: {
                code: this.validationCode,
                severity: this.validationSeverity,
                label: this.validationLabel,
                guidance: this.validationGuidance,
            },
            adaptation: {
                calmIndex: this.calmIndex,
                pacingState: this.pacingState,
                restlessness: Math.round(this.restlessness),
                suggestBreather: this.suggestBreather,
                reader: readerAdaptation,
            },
            gestures,
            lastGesture: this.lastGesture,
        };
    }
}

module.exports = {
    CalmLoomSignalEngine,
    normalizeExpressionType,
    tsToMs,
};
