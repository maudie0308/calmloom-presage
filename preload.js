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
    pickVideoFile: () => ipcRenderer.invoke('calmloom:pick-video-file'),
    startVideoFile: (options) => ipcRenderer.invoke('calmloom:start-video-file', options),
    stopVideoFile: () => ipcRenderer.invoke('calmloom:stop-video-file'),
    onFileMetrics: (cb) => {
        const listener = (_e, data) => cb(data);
        ipcRenderer.on('calmloom:file-metrics', listener);
        return () => ipcRenderer.removeListener('calmloom:file-metrics', listener);
    },
    onFileValidation: (cb) => {
        const listener = (_e, data) => cb(data);
        ipcRenderer.on('calmloom:file-validation', listener);
        return () => ipcRenderer.removeListener('calmloom:file-validation', listener);
    },
    onFileStatus: (cb) => {
        const listener = (_e, status) => cb(status);
        ipcRenderer.on('calmloom:file-status', listener);
        return () => ipcRenderer.removeListener('calmloom:file-status', listener);
    },
    onFileError: (cb) => {
        const listener = (_e, data) => cb(data);
        ipcRenderer.on('calmloom:file-error', listener);
        return () => ipcRenderer.removeListener('calmloom:file-error', listener);
    },
});
