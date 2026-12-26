'use strict';

const { ValidationCode, ProcessingStatus, SmartSpectraErrorCode } = require('@smartspectra/node-sdk/renderer');
const { presage } = require('@smartspectra/node-sdk/messages');

const ExpressionType = presage.smartspectra.ExpressionType;

const NON_MEDICAL_DISCLAIMER =
    'Wellbeing & interactive experience only — NOT a medical device. SmartSpectra SDK metrics have not been cleared by the FDA and must not be used for medical diagnosis, treatment, or clinical decision-making. The relative arterial pressure waveform is an uncalibrated shape signal, not a blood pressure reading.';

const STATUS_LABELS = Object.freeze({
    [ProcessingStatus.kUninitialized]: 'Uninitialized',
    [ProcessingStatus.kIdle]: 'Idle',
    [ProcessingStatus.kStarting]: 'Starting',
    [ProcessingStatus.kRunning]: 'Live',
    [ProcessingStatus.kStopping]: 'Stopping',
    [ProcessingStatus.kError]: 'Error',
});

const ERROR_LABELS = Object.freeze({
    [SmartSpectraErrorCode.kOk]: 'OK',
    [SmartSpectraErrorCode.kInvalidState]: 'Invalid SDK state',
    [SmartSpectraErrorCode.kAuthenticationFailed]: 'Authentication failed — check your Presage API key',
    [SmartSpectraErrorCode.kConfigurationFailed]: 'Configuration error — unsupported metric or setting',
    [SmartSpectraErrorCode.kCreditExhausted]: 'SmartSpectra credits exhausted — check physiology.presagetech.com',
    [SmartSpectraErrorCode.kNetworkError]: 'Network error — SmartSpectra requires internet access to validate your API key',
    [SmartSpectraErrorCode.kServerError]: 'Presage authentication server temporarily unavailable',
    [SmartSpectraErrorCode.kInputUnavailable]: 'Camera input unavailable or busy in another app',
    [SmartSpectraErrorCode.kProcessingFailed]: 'Signal processing failed',
    [SmartSpectraErrorCode.kFrameConversionFailed]: 'Camera frame conversion failed',
    [SmartSpectraErrorCode.kNonMonotonicTimestamp]: 'Non-monotonic frame timestamp',
    [SmartSpectraErrorCode.kTimestampGap]: 'Frame timestamp gap detected',
    [SmartSpectraErrorCode.kMetricNotAuthorized]: 'One or more requested metrics are not authorized for this key',
    [SmartSpectraErrorCode.kSustainedLowFrameRate]: 'Frame rate stayed too low for reliable measurement',
});

const VALIDATION_GUIDANCE = Object.freeze({
    [ValidationCode.kOk]: {
        severity: 'ok',
        label: 'Signal Ready',
        guidance: 'Framing and lighting look good. Relax your shoulders and breathe naturally.',
    },
    [ValidationCode.kNoFaceFound]: {
        severity: 'warn',
        label: 'No Face Detected',
        guidance: 'Center your face and upper chest in front of the camera.',
    },
    [ValidationCode.kMultipleFacesFound]: {
        severity: 'warn',
        label: 'Multiple Faces',
        guidance: 'Ensure only one person is framed in front of the camera.',
    },
    [ValidationCode.kFaceNotCentered]: {
        severity: 'warn',
        label: 'Center Face',
        guidance: 'Shift gently toward the center of the frame.',
    },
    [ValidationCode.kFaceSizeOutOfRange]: {
        severity: 'warn',
        label: 'Adjust Distance',
        guidance: 'Sit comfortably about an arm’s length from the camera.',
    },
    [ValidationCode.kTooDark]: {
        severity: 'warn',
        label: 'Low Light',
        guidance: 'Face a soft light source or brighten your room for a clearer optical signal.',
    },
    [ValidationCode.kTooBright]: {
        severity: 'warn',
        label: 'Too Bright',
        guidance: 'Reduce harsh direct glare or backlight behind you.',
    },
    [ValidationCode.kChestNotVisible]: {
        severity: 'warn',
        label: 'Show Upper Chest',
        guidance: 'Tilt the camera slightly down so your face and upper chest are both visible.',
    },
    [ValidationCode.kCameraTuning]: {
        severity: 'info',
        label: 'Camera Settling',
        guidance: 'Holding still for a moment while camera exposure stabilizes.',
    },
    [ValidationCode.kFrameRateTooLow]: {
        severity: 'warn',
        label: 'Low Frame Rate',
        guidance: 'Close heavy background apps or improve lighting so camera FPS stays steady.',
    },
    [ValidationCode.kExcessiveMotion]: {
        severity: 'warn',
        label: 'Hold Gently Still',
        guidance: 'Large movement softens optical signals — settle comfortably in your seat.',
    },
    [ValidationCode.kFaceTooClose]: {
        severity: 'warn',
        label: 'Move Slightly Back',
        guidance: 'Lean back slightly so your face and upper chest fit comfortably.',
    },
    [ValidationCode.kFaceTooFar]: {
        severity: 'warn',
        label: 'Move Slightly Closer',
        guidance: 'Sit a bit closer to the camera for clearer signal pickup.',
    },
    [ValidationCode.kFaceTooHigh]: {
        severity: 'warn',
        label: 'Lower Framing',
        guidance: 'Tilt the camera up slightly or lower your chin a touch.',
    },
    [ValidationCode.kFaceTooLow]: {
        severity: 'warn',
        label: 'Raise Framing',
        guidance: 'Tilt the camera down slightly so your full face sits comfortably in view.',
    },
    [ValidationCode.kFaceNotForward]: {
        severity: 'warn',
        label: 'Face Forward',
        guidance: 'Look gently forward toward the screen rather than sharply to the side.',
    },
});

const EXPRESSION_LABELS = Object.freeze({
    [ExpressionType.UNSPECIFIED]: 'Calm',
    [ExpressionType.ANGRY]: 'Tense',
    [ExpressionType.CONTEMPT]: 'Focused',
    [ExpressionType.DISGUST]: 'Unsettled',
    [ExpressionType.FEAR]: 'Alert',
    [ExpressionType.HAPPY]: 'Warm Smile',
    [ExpressionType.NEUTRAL]: 'Neutral',
    [ExpressionType.SAD]: 'Quiet',
    [ExpressionType.SURPRISE]: 'Bright / Surprised',
});

const SCENES = Object.freeze([
    {
        id: 'indigo',
        name: 'Deep Indigo',
        subtitle: 'Serene tidal rings',
        primary: [94, 212, 200],    // luminous teal
        secondary: [129, 140, 248], // soft indigo
        accent: [56, 189, 248],     // sky cyan
        bgTop: '#090e1a',
        bgBottom: '#11192c',
        baseFreq: 174.61,           // F3 calm harmonic root
    },
    {
        id: 'aurora',
        name: 'Aurora Gold',
        subtitle: 'Warm smile resonance',
        primary: [245, 196, 105],   // warm gold
        secondary: [110, 231, 183], // emerald aurora
        accent: [251, 146, 60],     // amber glow
        bgTop: '#0f1219',
        bgBottom: '#1c1816',
        baseFreq: 196.0,            // G3
    },
    {
        id: 'forest',
        name: 'Forest Mist',
        subtitle: 'Grounded sage stillness',
        primary: [110, 231, 183],   // soft mint
        secondary: [52, 211, 153],  // moss emerald
        accent: [167, 243, 208],    // pale dew
        bgTop: '#091413',
        bgBottom: '#11211d',
        baseFreq: 164.81,           // E3
    },
    {
        id: 'twilight',
        name: 'Rose Twilight',
        subtitle: 'Evening soft focus',
        primary: [244, 154, 188],   // dusk rose
        secondary: [167, 139, 250], // lavender
        accent: [125, 211, 252],    // starlight blue
        bgTop: '#120d1a',
        bgBottom: '#1d1428',
        baseFreq: 220.0,            // A3
    },
]);

const READER_PASSAGES = Object.freeze([
    {
        title: '1. The Quiet Architecture of a Single Breath',
        body: 'Notice how rarely we let an exhale finish completely. Between notifications, tabs, and tight deadlines, attention compresses into shallow, hurried intervals. When you widen the space between words — and let your shoulders drop by half an inch — the screen stops competing with your nervous system and begins pacing alongside it.',
    },
    {
        title: '2. Hands-Free Presence, Zero Friction',
        body: 'Technology designed for accessibility should never demand constant fine-motor precision. With CalmLoom, subtle contactless signals from your camera let the interface breathe with you: a deliberate double-blink or a soft nod advances to the next passage without reaching for a mouse or trackpad.',
    },
    {
        title: '3. Listening to Cadence, Not Chasing Perfection',
        body: 'SmartSpectra reads optical motion from your upper chest and subtle microvascular color shifts on-device. CalmLoom handles these signals gently — never judging, never diagnosing. When your pace feels brisk, typography subtly opens up, background motion settles, and an optional 30-second breather invites you back to an unhurried rhythm.',
    },
    {
        title: '4. Designing Respectful Ambient Software',
        body: 'True calm software is transparent about what it observes and effortless to turn off. Every waveform inside CalmLoom stays in temporary memory, nothing is recorded to disk, and a single keypress releases your camera immediately. Restorative tools earn trust by keeping control unmistakably in your hands.',
    },
    {
        title: '5. Returning to Deep Focus',
        body: 'As your breathing settles into a smooth cadence, the reading spotlight gently widens and contrast balances for sustained clarity. Take one slow breath in through the nose, let the exhale lengthen effortlessly, and carry that steady tempo into whatever you create next.',
    },
]);

module.exports = {
    ExpressionType,
    NON_MEDICAL_DISCLAIMER,
    STATUS_LABELS,
    ERROR_LABELS,
    VALIDATION_GUIDANCE,
    EXPRESSION_LABELS,
    SCENES,
    READER_PASSAGES,
};
