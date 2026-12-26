'use strict';

const { SCENES } = require('./constants');

function lerp(a, b, t) {
    return a + (b - a) * t;
}

function lerpColor(c1, c2, t) {
    return [
        Math.round(lerp(c1[0], c2[0], t)),
        Math.round(lerp(c1[1], c2[1], t)),
        Math.round(lerp(c1[2], c2[2], t)),
    ];
}

function rgba(rgb, alpha) {
    return `rgba(${rgb[0]}, ${rgb[1]}, ${rgb[2]}, ${alpha.toFixed(3)})`;
}

/**
 * Ambient Web Audio harmonic pad (strictly muted by default until user opts in).
 * Opens a gentle low-pass filter on inhale and relaxes on exhale.
 */
class AmbientAudioEngine {
    constructor() {
        this.ctx = null;
        this.masterGain = null;
        this.filter = null;
        this.oscillators = [];
        this.enabled = false;
        this.baseFreq = SCENES[0].baseFreq;
    }

    setEnabled(enabled) {
        this.enabled = Boolean(enabled);
        if (this.enabled) {
            this._ensureContext();
            if (this.ctx && this.ctx.state === 'suspended') {
                this.ctx.resume().catch(() => {});
            }
            if (this.masterGain && this.ctx) {
                this.masterGain.gain.setTargetAtTime(0.08, this.ctx.currentTime, 0.35);
            }
        } else if (this.masterGain && this.ctx) {
            this.masterGain.gain.setTargetAtTime(0.0001, this.ctx.currentTime, 0.25);
        }
    }

    setSceneFrequency(baseFreq) {
        this.baseFreq = baseFreq;
        if (!this.ctx || this.oscillators.length === 0) return;
        const ratios = [1, 1.5, 2, 2.5]; // gentle warm fifth + octave + tenth
        const now = this.ctx.currentTime;
        this.oscillators.forEach((osc, idx) => {
            osc.frequency.setTargetAtTime(baseFreq * ratios[idx], now, 0.9);
        });
    }

    updateFromBreath(breathPhase, calmIndex) {
        if (!this.enabled || !this.ctx || !this.filter) return;
        const now = this.ctx.currentTime;
        const norm = (breathPhase + 1) * 0.5; // 0..1
        const cutoff = 240 + norm * 520 + (calmIndex / 100) * 120;
        this.filter.frequency.setTargetAtTime(cutoff, now, 0.18);
    }

    _ensureContext() {
        if (this.ctx || typeof window === 'undefined') return;
        const AudioCtx = window.AudioContext || window.webkitAudioContext;
        if (!AudioCtx) return;
        const ctx = new AudioCtx();
        const filter = ctx.createBiquadFilter();
        filter.type = 'lowpass';
        filter.frequency.value = 420;
        filter.Q.value = 1.2;

        const masterGain = ctx.createGain();
        masterGain.gain.value = 0.0001;

        filter.connect(masterGain);
        masterGain.connect(ctx.destination);

        const ratios = [1, 1.5, 2, 2.5];
        const gains = [0.38, 0.26, 0.18, 0.12];
        const types = ['sine', 'sine', 'triangle', 'sine'];

        this.oscillators = ratios.map((ratio, i) => {
            const osc = ctx.createOscillator();
            const g = ctx.createGain();
            osc.type = types[i];
            osc.frequency.value = this.baseFreq * ratio;
            g.gain.value = gains[i];
            osc.connect(g);
            g.connect(filter);
            osc.start();
            return osc;
        });

        this.ctx = ctx;
        this.filter = filter;
        this.masterGain = masterGain;
    }

    destroy() {
        this.enabled = false;
        if (this.ctx) {
            try {
                this.ctx.close();
            } catch {
                // ignore
            }
            this.ctx = null;
            this.oscillators = [];
            this.filter = null;
            this.masterGain = null;
        }
    }
}

/**
 * BreathLoom Interactive Canvas — organic luminous rings & harmonic particle field
 * responding in real time to SmartSpectra breathing phase, pulse shimmer, HRV
 * steadiness, and facial expression scene cues.
 */
class BreathLoomCanvas {
    constructor(canvasEl, breathSparkEl, pulseSparkEl) {
        this.canvas = canvasEl;
        this.ctx = canvasEl.getContext('2d');
        this.breathSpark = breathSparkEl;
        this.pulseSpark = pulseSparkEl;

        this.sceneIndex = 0;
        this.currentPrimary = [...SCENES[0].primary];
        this.currentSecondary = [...SCENES[0].secondary];
        this.currentAccent = [...SCENES[0].accent];

        this.reducedMotion = false;
        this.active = false;
        this.rafId = null;
        this.time = 0;

        this.displayBreath = 0;
        this.displayPulse = 0;
        this.displayCalm = 72;
        this.snapshot = null;
        this.audio = new AmbientAudioEngine();

        this.particles = Array.from({ length: 68 }, (_, i) => ({
            angle: (i / 68) * Math.PI * 2,
            radiusFactor: 0.42 + (i % 7) * 0.085,
            size: 1.4 + (i % 4) * 0.85,
            speed: (i % 2 === 0 ? 1 : -1) * (0.08 + (i % 5) * 0.025),
            phaseOffset: i * 0.63,
        }));

        this._boundRender = this._render.bind(this);
    }

    setSceneByIndex(index) {
        const safeIndex = ((index % SCENES.length) + SCENES.length) % SCENES.length;
        this.sceneIndex = safeIndex;
        this.audio.setSceneFrequency(SCENES[safeIndex].baseFreq);
        return SCENES[safeIndex];
    }

    setSceneById(id) {
        const idx = SCENES.findIndex((s) => s.id === id);
        return this.setSceneByIndex(idx >= 0 ? idx : 0);
    }

    nextScene() {
        return this.setSceneByIndex(this.sceneIndex + 1);
    }

    setReducedMotion(enabled) {
        this.reducedMotion = Boolean(enabled);
    }

    setAudioEnabled(enabled) {
        this.audio.setEnabled(enabled);
    }

    updateSnapshot(snapshot) {
        this.snapshot = snapshot;
        this.drawSparklines();
    }

    start() {
        if (this.active) return;
        this.active = true;
        this._lastFrameTs = performance.now();
        this.rafId = requestAnimationFrame(this._boundRender);
    }

    stop() {
        this.active = false;
        if (this.rafId !== null) {
            cancelAnimationFrame(this.rafId);
            this.rafId = null;
        }
    }

    destroy() {
        this.stop();
        this.audio.destroy();
    }

    _resizeCanvasIfNeeded() {
        const dpr = Math.min(window.devicePixelRatio || 1, 2);
        const rect = this.canvas.getBoundingClientRect();
        const targetW = Math.max(320, Math.round(rect.width * dpr));
        const targetH = Math.max(240, Math.round(rect.height * dpr));
        if (this.canvas.width !== targetW || this.canvas.height !== targetH) {
            this.canvas.width = targetW;
            this.canvas.height = targetH;
        }
        return { w: targetW, h: targetH, dpr };
    }

    _render(now) {
        if (!this.active) return;
        const dt = Math.min(0.05, Math.max(0.004, (now - this._lastFrameTs) / 1000));
        this._lastFrameTs = now;

        const targetScene = SCENES[this.sceneIndex];
        this.currentPrimary = lerpColor(this.currentPrimary, targetScene.primary, dt * 2.2);
        this.currentSecondary = lerpColor(this.currentSecondary, targetScene.secondary, dt * 2.2);
        this.currentAccent = lerpColor(this.currentAccent, targetScene.accent, dt * 2.2);

        const hasLiveBreath =
            this.snapshot && this.snapshot.breathing && this.snapshot.breathing.chestTrace.length >= 4;
        const targetBreath = hasLiveBreath
            ? this.snapshot.breathing.phase
            : Math.sin(this.time * 0.65) * 0.35; // gentle idle breathing shimmer
        const targetPulse = this.snapshot?.cardio?.pulseShimmer ?? 0;
        const targetCalm = this.snapshot?.adaptation?.calmIndex ?? 72;

        this.displayBreath = lerp(this.displayBreath, targetBreath, dt * 4.5);
        this.displayPulse = lerp(this.displayPulse, targetPulse, dt * 6.5);
        this.displayCalm = lerp(this.displayCalm, targetCalm, dt * 2.0);

        const motionMult = this.reducedMotion ? 0.16 : 1.0;
        this.time += dt * motionMult;

        this.audio.updateFromBreath(this.displayBreath, this.displayCalm);

        const { w, h, dpr } = this._resizeCanvasIfNeeded();
        const ctx = this.ctx;
        const cx = w * 0.5;
        const cy = h * 0.5;
        const minDim = Math.min(w, h);

        // Soft luminous radial backdrop
        const bgGrad = ctx.createRadialGradient(cx, cy, minDim * 0.04, cx, cy, minDim * 0.68);
        bgGrad.addColorStop(0, rgba(this.currentSecondary, 0.16));
        bgGrad.addColorStop(0.55, rgba(this.currentPrimary, 0.05));
        bgGrad.addColorStop(1, 'rgba(9, 14, 26, 0.98)');
        ctx.fillStyle = bgGrad;
        ctx.fillRect(0, 0, w, h);

        // Breath expansion radius (smooth inhale expand, exhale soften)
        const baseRadius = minDim * 0.21;
        const breathExpansion = (this.displayBreath * 0.5 + 0.5) * minDim * 0.11;
        const pulseMicro = this.displayPulse * minDim * 0.008;
        const coreRadius = baseRadius + breathExpansion + pulseMicro;

        // Soft glowing core aura
        const auraGrad = ctx.createRadialGradient(cx, cy, coreRadius * 0.1, cx, cy, coreRadius * 1.48);
        auraGrad.addColorStop(0, rgba(this.currentPrimary, 0.34));
        auraGrad.addColorStop(0.45, rgba(this.currentSecondary, 0.16));
        auraGrad.addColorStop(1, 'rgba(9, 14, 26, 0)');
        ctx.fillStyle = auraGrad;
        ctx.beginPath();
        ctx.arc(cx, cy, coreRadius * 1.48, 0, Math.PI * 2);
        ctx.fill();

        // 7 layered organic silk-loom harmonic rings
        const ringCount = 7;
        const steadiness = this.displayCalm / 100;
        for (let r = 0; r < ringCount; r++) {
            const frac = r / (ringCount - 1);
            const ringR = coreRadius * (0.58 + frac * 0.72);
            const wobbleAmp = minDim * (0.014 + (1 - steadiness) * 0.016) * (0.45 + frac * 0.65);
            const petals = 5 + (r % 3);
            const rot = this.time * (0.14 + r * 0.03) * (r % 2 === 0 ? 1 : -1);

            ctx.beginPath();
            const steps = 120;
            for (let i = 0; i <= steps; i++) {
                const theta = (i / steps) * Math.PI * 2;
                const harmonic =
                    Math.sin(theta * petals + rot * 2.2) * wobbleAmp +
                    Math.cos(theta * (petals - 2) - rot * 1.4) * (wobbleAmp * 0.45);
                const rad = ringR + harmonic;
                const x = cx + Math.cos(theta) * rad;
                const y = cy + Math.sin(theta) * rad;
                if (i === 0) ctx.moveTo(x, y);
                else ctx.lineTo(x, y);
            }
            ctx.closePath();

            const ringColor = lerpColor(this.currentPrimary, this.currentSecondary, frac);
            ctx.strokeStyle = rgba(ringColor, 0.18 + (1 - frac) * 0.36);
            ctx.lineWidth = (1.1 + (1 - frac) * 1.5) * dpr;
            ctx.stroke();
        }

        // Orbital constellation particles — drift calms as pulse steadiness & calmIndex rise
        const driftScale = (1.4 - steadiness * 0.85) * motionMult;
        for (let i = 0; i < this.particles.length; i++) {
            const p = this.particles[i];
            p.angle += p.speed * dt * driftScale;
            const orbitR =
                coreRadius * (0.78 + p.radiusFactor) +
                Math.sin(this.time * 1.3 + p.phaseOffset) * minDim * 0.016;
            const px = cx + Math.cos(p.angle) * orbitR;
            const py = cy + Math.sin(p.angle) * orbitR;
            const alpha = 0.25 + 0.55 * (0.5 + 0.5 * Math.sin(this.time * 1.8 + p.phaseOffset));

            ctx.fillStyle = rgba(i % 3 === 0 ? this.currentAccent : this.currentPrimary, alpha);
            ctx.beginPath();
            ctx.arc(px, py, p.size * dpr, 0, Math.PI * 2);
            ctx.fill();
        }

        // Delicate center breath cue label with subtle legibility halo
        const labelHalo = ctx.createRadialGradient(cx, cy, 4 * dpr, cx, cy, 56 * dpr);
        labelHalo.addColorStop(0, 'rgba(9, 14, 26, 0.42)');
        labelHalo.addColorStop(1, 'rgba(9, 14, 26, 0)');
        ctx.fillStyle = labelHalo;
        ctx.beginPath();
        ctx.arc(cx, cy, 56 * dpr, 0, Math.PI * 2);
        ctx.fill();

        const phaseWord =
            this.snapshot?.adaptation?.pacingState === 'speaking-hold'
                ? 'Speaking'
                : this.displayBreath > 0.12
                  ? 'Inhale'
                  : this.displayBreath < -0.12
                    ? 'Exhale'
                    : 'Stillness';
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillStyle = 'rgba(248, 250, 252, 0.96)';
        ctx.font = `600 ${Math.round(16 * dpr)}px -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif`;
        ctx.fillText(phaseWord, cx, cy - 8 * dpr);

        ctx.fillStyle = 'rgba(226, 232, 240, 0.88)';
        ctx.font = `500 ${Math.round(11.5 * dpr)}px -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif`;
        ctx.fillText(targetScene.name, cx, cy + 12 * dpr);

        this.rafId = requestAnimationFrame(this._boundRender);
    }

    drawSparklines() {
        if (!this.snapshot) return;
        this._drawSpark(
            this.breathSpark,
            this.snapshot.breathing.chestTrace,
            this.currentPrimary,
            this.snapshot.breathing.abdomenTrace,
            this.currentSecondary,
        );
        this._drawSpark(
            this.pulseSpark,
            this.snapshot.cardio.pulseTrace,
            this.currentAccent,
            null,
            null,
        );
    }

    _drawSpark(canvas, primarySeries, primaryRgb, secondarySeries, secondaryRgb) {
        if (!canvas) return;
        const ctx = canvas.getContext('2d');
        const dpr = Math.min(window.devicePixelRatio || 1, 2);
        const rect = canvas.getBoundingClientRect();
        const w = Math.max(160, Math.round((rect.width || 240) * dpr));
        const h = Math.max(44, Math.round((rect.height || 52) * dpr));
        if (canvas.width !== w || canvas.height !== h) {
            canvas.width = w;
            canvas.height = h;
        }
        ctx.clearRect(0, 0, w, h);

        // Subtle baseline
        ctx.strokeStyle = 'rgba(148, 163, 184, 0.14)';
        ctx.lineWidth = 1 * dpr;
        ctx.beginPath();
        ctx.moveTo(0, h * 0.5);
        ctx.lineTo(w, h * 0.5);
        ctx.stroke();

        const plot = (series, color, alpha, widthPx) => {
            if (!series || series.length < 2) return;
            let min = Infinity;
            let max = -Infinity;
            for (const v of series) {
                if (v < min) min = v;
                if (v > max) max = v;
            }
            const span = Math.max(max - min, 1e-4);
            ctx.strokeStyle = rgba(color, alpha);
            ctx.lineWidth = widthPx * dpr;
            ctx.lineJoin = 'round';
            ctx.beginPath();
            for (let i = 0; i < series.length; i++) {
                const x = (i / (series.length - 1)) * (w - 8 * dpr) + 4 * dpr;
                const norm = (series[i] - min) / span;
                const y = h - 6 * dpr - norm * (h - 12 * dpr);
                if (i === 0) ctx.moveTo(x, y);
                else ctx.lineTo(x, y);
            }
            ctx.stroke();
        };

        if (secondarySeries && secondaryRgb) {
            plot(secondarySeries, secondaryRgb, 0.42, 1.2);
        }
        plot(primarySeries, primaryRgb, 0.92, 1.7);
    }
}

module.exports = {
    BreathLoomCanvas,
    AmbientAudioEngine,
};
