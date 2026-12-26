'use strict';

// Official SmartSpectra preload bridge: exposes window.__smartspectraBridge
// for @smartspectra/node-sdk/renderer inside the isolated renderer world.
require('@smartspectra/node-sdk/preload');

const { contextBridge, ipcRenderer } = require('electron');

// Minimal, strictly scoped host bridge for reading env config, checking
// available cameras, and running optional on-demand device readiness checks.
contextBridge.exposeInMainWorld('calmLoomHost', {
    getHostInfo: () => ipcRenderer.invoke('calmloom:get-host-info'),
    listCameras: () => ipcRenderer.invoke('calmloom:list-cameras'),
    checkReadiness: (options) => ipcRenderer.invoke('calmloom:check-readiness', options),
});
