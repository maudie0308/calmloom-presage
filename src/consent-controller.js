'use strict';

/**
 * Pure consent & privacy state gate for CalmLoom.
 * Enforces:
 *   1. Camera & SmartSpectraSDK CANNOT start until explicit user consent is granted.
 *   2. SDK telemetry defaults to OFF (enableTelemetry = false) unless explicitly opted in.
 *   3. Revoking consent resets granted state and triggers immediate teardown + wipe hooks.
 */
class ConsentController {
    constructor({ onRevoke } = {}) {
        this.cameraConsentGranted = false;
        this.consentGrantedAtIso = null;
        this.enableTelemetry = false; // Privacy-first default (SDK config enableTelemetry: false)
        this.onRevoke = typeof onRevoke === 'function' ? onRevoke : () => {};
    }

    canStartLiveCamera() {
        return this.cameraConsentGranted === true;
    }

    assertCanStartLiveCamera() {
        if (!this.canStartLiveCamera()) {
            const err = new Error(
                'Camera & SmartSpectra SDK blocked: explicit first-run camera consent has not been granted.',
            );
            err.code = 'CALMLOOM_CONSENT_REQUIRED';
            throw err;
        }
    }

    grantCameraConsent({ enableTelemetry = false } = {}) {
        this.cameraConsentGranted = true;
        this.consentGrantedAtIso = new Date().toISOString();
        this.enableTelemetry = Boolean(enableTelemetry);
        return this.getState();
    }

    setTelemetryEnabled(enabled) {
        this.enableTelemetry = Boolean(enabled);
        return this.getState();
    }

    revokeConsent() {
        this.cameraConsentGranted = false;
        this.consentGrantedAtIso = null;
        this.enableTelemetry = false;
        this.onRevoke();
        return this.getState();
    }

    getState() {
        return {
            cameraConsentGranted: this.cameraConsentGranted,
            consentGrantedAtIso: this.consentGrantedAtIso,
            enableTelemetry: this.enableTelemetry,
        };
    }
}

module.exports = {
    ConsentController,
};
