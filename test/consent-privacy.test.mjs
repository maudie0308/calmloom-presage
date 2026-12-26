import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const { ConsentController } = require('../src/consent-controller');

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(__dirname, '..');

test('ConsentController strictly blocks live camera until explicit opt-in and defaults telemetry OFF', () => {
    let revokeCount = 0;
    const consent = new ConsentController({
        onRevoke: () => {
            revokeCount += 1;
        },
    });

    assert.equal(consent.canStartLiveCamera(), false);
    assert.equal(consent.getState().enableTelemetry, false);
    assert.throws(() => consent.assertCanStartLiveCamera(), {
        code: 'CALMLOOM_CONSENT_REQUIRED',
    });

    // Grant consent without telemetry opt-in -> telemetry remains OFF
    consent.grantCameraConsent({ enableTelemetry: false });
    assert.equal(consent.canStartLiveCamera(), true);
    assert.equal(consent.getState().enableTelemetry, false);
    assert.doesNotThrow(() => consent.assertCanStartLiveCamera());

    // Revoke immediately blocks camera again and fires teardown callback
    consent.revokeConsent();
    assert.equal(revokeCount, 1);
    assert.equal(consent.canStartLiveCamera(), false);
    assert.equal(consent.getState().enableTelemetry, false);
    assert.throws(() => consent.assertCanStartLiveCamera(), {
        code: 'CALMLOOM_CONSENT_REQUIRED',
    });
});

test('index.html ships with Consent Gate visible and Enable Camera button disabled by default', () => {
    const html = fs.readFileSync(path.join(repoRoot, 'index.html'), 'utf8');
    assert.match(html, /<section id="consent-gate" class="consent-overlay"[^>]*>/);
    assert.doesNotMatch(html, /<section id="consent-gate"[^>]*\bhidden\b/);
    assert.match(html, /<button[^>]*id="btn-consent-enable"[^>]*\bdisabled\b/);
    assert.match(html, /enableTelemetry:\s*false/);
    assert.match(html, /NOT a medical device/i);
});

test('repository hygiene: zero local home paths, zero secrets, zero medical diagnosis claims', () => {
    const filesToCheck = [
        'main.js',
        'preload.js',
        'index.html',
        'styles.css',
        'package.json',
        '.env.example',
        'src/constants.js',
        'src/consent-controller.js',
        'src/signal-engine.js',
        'src/replay-simulator.js',
        'src/breathloom-canvas.js',
        'src/calm-reader.js',
        'src/renderer.js',
        'README.md',
        'scripts/verify-sdk.mjs',
        'scripts/capture-screenshots.mjs',
    ];

    const forbiddenHome = '/' + 'Users' + '/' + 'max';
    const phonePattern = /\b1[3-9]\d{9}\b|\(\d{3}\)\s*\d{3}-\d{4}/;
    const diagnosisClaimPattern = /\b(diagnoses|treats|cures|clinically proven|medical grade)\b/i;

    for (const rel of filesToCheck) {
        const content = fs.readFileSync(path.join(repoRoot, rel), 'utf8');
        assert.equal(content.includes(forbiddenHome), false, `${rel} leaked local home path`);
        assert.equal(phonePattern.test(content), false, `${rel} matched phone number pattern`);
        assert.equal(diagnosisClaimPattern.test(content), false, `${rel} contains forbidden medical claim`);
    }
});
