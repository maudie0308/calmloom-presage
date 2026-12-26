# CalmLoom

**Contactless human-signal breath sanctuary & hands-free adaptive reader powered by the Presage SmartSpectra SDK.**

CalmLoom combines a luminous generative visual & ambient sound instrument (**BreathLoom Canvas**) with a low-motor-effort, neurodivergent-friendly reading environment (**Adaptive Calm Reader**) — both responding in real time to contactless breathing, pulse, HRV, and facial cues computed on-device via [`@smartspectra/node-sdk`](https://smartspectra.presagetech.com/docs/nodejs).

> **Non-Medical Notice:** CalmLoom is an interactive wellbeing and accessibility experience only — **not a medical device**. SmartSpectra SDK metrics have not been cleared by the FDA and must not be used for medical diagnosis, treatment, or clinical decision-making. The relative arterial pressure waveform is an uncalibrated shape signal, not a blood pressure measurement.

---

## Screenshots

| Strict First-Run Camera Consent Gate | BreathLoom Interactive Canvas | Adaptive Calm Reader (Accessibility Mode) |
| --- | --- | --- |
| ![Consent Gate](docs/screenshots/01-consent-gate.png) | ![BreathLoom Canvas](docs/screenshots/02-breathloom-canvas.png) | ![Adaptive Calm Reader](docs/screenshots/03-adaptive-calm-reader.png) |

---

## 3-Step Quick Start

### Prerequisites
- **Node.js >= 20** (Node 24 LTS recommended)
- Supported desktop platform: **macOS Apple Silicon (`darwin-arm64`)**, **Linux (`linux-x64` / `linux-arm64`, glibc 2.35+)**, or **Windows (`win32-x64`)**
- A Presage SmartSpectra API key from [physiology.presagetech.com](https://physiology.presagetech.com/auth/register) *(free tier available; DEV challenge participants can redeem `PRESAGEDEV26` for 2 months of SmartSpectra Premium at $0.00)*

### 1. Install dependencies
```bash
git clone https://github.com/maudie0308/calmloom-presage.git
cd calmloom-presage
npm install
```
*(If your npm config defers postinstall scripts, run `node node_modules/electron/install.js` once to download the Electron desktop runtime.)*

### 2. Configure your SmartSpectra API key
```bash
cp .env.example .env
# Open .env and set SMARTSPECTRA_API_KEY=your_key_here
```
*(Alternatively, leave `.env` blank and paste your key directly in the in-app **Settings** panel — keys entered in-app live strictly in memory and are never written to git.)*

### 3. Launch CalmLoom
```bash
npm start
```

> **Judge / Offline Inspection Mode:** Even before entering an API key or attaching a webcam, click **"Explore Offline Signal Replay (No Camera)"** on the Consent Gate. It encodes genuine `presage.smartspectra.Metrics` protobuf packets via `@smartspectra/node-sdk/messages` across three deterministic scenarios (`Serene Flow`, `Brisk Pace → 30s Reset`, `Hands-Free Gestures`) and clearly badges the entire UI as **`SIMULATED DEMO · NO CAMERA`**.

---

## Dual Experience Architecture

### 1. BreathLoom Canvas (Interactive Experience)
- **Live Breathing Expansion**: Real-time chest (`breathing.upperTrace`) and abdomen (`breathing.lowerTrace`) waveforms gently expand seven organic silk-loom rings on inhale and soften them on exhale.
- **Pulse & HRV Coherence**: Short-term pulse steadiness (`cardio.pulseRate`), relative arterial pressure micro-shimmer (`cardio.arterialPressureTrace`), and HRV RMSSD (`cardio.hrv`) calm orbital constellation drift.
- **Hands-Free Scene Shifting**: Sustained warm smiles (`ExpressionType.HAPPY`) shift the palette to **Aurora Gold**; raised-brow / surprise cues (`ExpressionType.SURPRISE`) or deliberate double-blinks (`face.blinking`) cycle between **Deep Indigo**, **Aurora Gold**, **Forest Mist**, and **Rose Twilight**.
- **Optional Ambient Web Audio Pad**: Muted by default for polite accessibility; when enabled, a gentle pentatonic drone opens its low-pass filter on inhale and relaxes on exhale.

### 2. Adaptive Calm Reader (Accessibility & Wellbeing)
- **Hands-Free Zero-Touch Navigation**: Advance passages without touching a mouse or keyboard using intentional **double-blink** (`face.blinking`) or a gentle **head nod** (computed from scale-invariant `face.landmarks` vertical movement), with debounce cooldowns and a one-click toggle.
- **Adaptive Ergonomic Typography**: When breathing cadence becomes brisk or restlessness increases (`ValidationCode.kExcessiveMotion` / landmark jitter), CalmLoom smoothly widens line height (`1.72× → 2.05×`), opens letter spacing, narrows visual focus on the active paragraph, and softens motion.
- **Model-Card-Aware Speaking Guard**: Because Presage's breathing model card notes that speech degrades breathing rate accuracy, `face.talking` automatically pauses breathing-rate pacing adjustments (`"Speech detected — holding breathing adaptation steady"`).
- **Optional Non-Medical 30-Second Breather**: Gently offers a dismissible 4s inhale / 6s exhale visual ribbon when brisk cadence persists — never forced, never alarming, never clinical.
- **Full Keyboard & Sensory Accessibility**: Complete keyboard control (`M` switch mode, `P` pause/camera off, `1`–`4` scenes, `J`/`K` or `↑`/`↓` navigate passages, `B` 30s breather, `H` high-contrast mode, `R` reduced-motion calm lock), ARIA live announcements, and support for pasting your own text (kept in RAM only).

---

## Presage SmartSpectra SDK Integration

CalmLoom integrates the official **`@smartspectra/node-sdk` (v3.5.0)** across all four Electron entry points:

| Entry Point | File | Purpose |
| --- | --- | --- |
| `@smartspectra/node-sdk/main` | [`main.js`](main.js) | Calls `bindSmartSpectraIpc(win)` to wire the MessagePort IPC pipeline between Electron renderer and the native `libsmartspectra_capi` runtime. |
| `@smartspectra/node-sdk` | [`main.js`](main.js) | Exposes native camera discovery (`SmartSpectraSDK.availableCameras()`) and optional on-demand `sdk.checkDeviceReadiness()` via scoped IPC. |
| `@smartspectra/node-sdk/preload` | [`preload.js`](preload.js) | Exposes `window.__smartspectraBridge` cleanly inside Electron's `contextIsolation: true, sandbox: true` preload world (bundled via `esbuild`). |
| `@smartspectra/node-sdk/renderer` | [`src/renderer.js`](src/renderer.js) | Instantiates `new SmartSpectraSDK({ apiKey, requestedMetrics, enableTelemetry, enableAccumulatedOutput: false })` **only after explicit consent**, subscribing to `processingStatus`, `validationStatus`, `metrics`, `error`, and `streamAvailable`. |
| `@smartspectra/node-sdk/messages` | [`src/signal-engine.js`](src/signal-engine.js) | Decodes binary protobuf `Metrics` packets via `decodeMetrics(buf)` and uses `presage.smartspectra.ExpressionType`. |

### Requested Metric Bundles & Warmup Windows
- **Breathing** (`breathingMetrics`: `CHEST_BREATHING`, `ABDOMEN_BREATHING`, `BREATHING_RATE`) — live traces begin right away; rate confidence settles over the 30-second model card window (`stable` at `confidence >= 45`).
- **Cardio** (`cardioMetrics`: `PULSE_RATE`, `ARTERIAL_PRESSURE_TRACE`, `HRV`) — pulse rate settles over 12s (`confidence >= 40`); HRV RMSSD/SDNN settles over 60s (`confidence >= 50`).
- **Face Analysis** (`faceMetrics`: `FACE_LANDMARKS`, `BLINKING`, `TALKING`, `EXPRESSIONS`).
- **Optional EDA Proxy** (`edaMetrics`: `EDA_TRACE`, opt-in toggle in Settings; >35s warmup).
- Unavailable metrics (`BREATHING_AMPLITUDE`, `APNEA`, `RESPIRATORY_LINE_LENGTH`, `BASELINE`, `INHALE_EXHALE_RATIO`) are never requested and guarded against by automated tests.

---

## Consent & Data Handling

1. **Strict First-Run Camera Consent Gate**: Neither `getUserMedia()` nor `SmartSpectraSDK` is initialized until the user checks the explicit opt-in box and clicks **"I Consent & Enable Camera"**. Electron's `setPermissionRequestHandler` grants `video`-only permission strictly to our local `file://` page (never audio, never external origins) and blocks window navigation/popups.
2. **On-Device Computation vs. Network Calls**: All optical signal processing happens **on-device** inside `@smartspectra/node-sdk`. Network requests go solely to Presage servers over TLS for API key / subscription authentication. Raw video frames and measured physiological values are never uploaded or recorded.
3. **SDK Telemetry Default OFF**: CalmLoom passes `enableTelemetry: false` by default. Users can explicitly opt in to Presage SDK telemetry with full disclosure referencing Presage's [SDK Telemetry & Privacy documentation](https://smartspectra.presagetech.com/docs/telemetry-and-privacy) (aggregate session summaries & device readiness diagnostics, account-correlatable via auth headers, no automatic expiration configured, no raw video or measured vitals).
4. **Zero Storage & Zero Third-Party AI**: No cloud database, no analytics trackers, no local history file, and no LLM/AI services (`requestInsight` is never called).
5. **Instant Hardware Kill-Switches**: **Pause / Camera Off** (`P`) calls `sdk.stop()` and releases the webcam immediately; **Clear Session** wipes all in-memory waveforms; **Revoke Consent** stops the SDK, clears memory, and returns to the Consent Gate.

---

## Verification & Tests

```bash
# 1. Verify native @smartspectra/node-sdk bindings & protobuf round-trip
npm run verify:sdk

# 2. Bundle renderer & sandboxed preload
npm run build

# 3. Run full automated unit & hygiene test suite (12 tests)
npm test

# 4. Re-capture live Electron UI screenshots into docs/screenshots/
npm run capture:screenshots
```

---

## License

MIT — see [LICENSE](LICENSE). Built with the Presage SmartSpectra SDK (`@smartspectra/node-sdk`, governed by Presage's SDK license terms).
