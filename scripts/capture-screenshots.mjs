import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(__dirname, '..');
const outDir = path.join(repoRoot, 'docs', 'screenshots');
fs.mkdirSync(outDir, { recursive: true });

// Small ephemeral Electron main harness to render index.html via Electron's
// real BrowserWindow + preload and capture high-DPI PNG screenshots of each state.
const harnessPath = path.join(repoRoot, 'dist', '_screenshot_harness.cjs');
const harnessCode = `'use strict';
const fs = require('fs');
const path = require('path');
const { app, BrowserWindow, ipcMain } = require('electron');

const repoRoot = ${JSON.stringify(repoRoot)};
const outDir = ${JSON.stringify(outDir)};

ipcMain.handle('calmloom:get-host-info', () => ({
    sdkVersion: '3.5.0',
    platform: process.platform,
    arch: process.arch,
    hasEnvApiKey: false,
    envApiKey: '',
    diagnostics: false,
}));
ipcMain.handle('calmloom:list-cameras', () => ({ ok: true, cameras: [] }));
ipcMain.handle('calmloom:check-readiness', () => ({ ok: false, error: 'Offline capture' }));

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

app.whenReady().then(async () => {
    const win = new BrowserWindow({
        width: 1360,
        height: 860,
        show: true,
        backgroundColor: '#0b101b',
        webPreferences: {
            preload: path.join(repoRoot, 'dist', 'preload.bundle.js'),
            contextIsolation: true,
            sandbox: true,
            nodeIntegration: false,
        },
    });

    await win.loadFile(path.join(repoRoot, 'index.html'));
    await sleep(700);

    // 1. Strict First-Run Consent Gate
    const img1 = await win.webContents.capturePage();
    fs.writeFileSync(path.join(outDir, '01-consent-gate.png'), img1.toPNG());

    // 2. BreathLoom Canvas in Offline Signal Replay (Serene Flow)
    await win.webContents.executeJavaScript(\`
        document.getElementById('btn-consent-simulated').click();
    \`);
    await sleep(2600);
    const img2 = await win.webContents.capturePage();
    fs.writeFileSync(path.join(outDir, '02-breathloom-canvas.png'), img2.toPNG());

    // 3. Adaptive Calm Reader in Brisk Pace -> 30s Reset scenario (showing adaptive spacing + optional 30s breather)
    await win.webContents.executeJavaScript(\`
        document.getElementById('btn-mode-reader').click();
        const sel = document.getElementById('sim-scenario-select');
        sel.value = 'elevated-reset';
        sel.dispatchEvent(new Event('change'));
    \`);
    await sleep(2200);
    const img3 = await win.webContents.capturePage();
    fs.writeFileSync(path.join(outDir, '03-adaptive-calm-reader.png'), img3.toPNG());

    win.destroy();
    app.quit();
}).catch((err) => {
    console.error(err);
    process.exit(1);
});
`;

fs.mkdirSync(path.dirname(harnessPath), { recursive: true });
fs.writeFileSync(harnessPath, harnessCode, 'utf8');

const electronBin = path.join(repoRoot, 'node_modules', '.bin', 'electron');
const child = spawn(electronBin, [harnessPath], {
    cwd: repoRoot,
    stdio: 'inherit',
});

child.on('exit', (code) => {
    try {
        fs.unlinkSync(harnessPath);
    } catch {
        // ignore
    }
    if (code !== 0) {
        process.exit(code ?? 1);
    }
    console.log('Captured screenshots into', outDir);
});
