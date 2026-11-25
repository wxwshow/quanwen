const { contextBridge, ipcRenderer } = require('electron');

const listen = (name, callback) => {
  const handler = (_event, payload) => callback(payload);
  ipcRenderer.on(name, handler);
  return () => ipcRenderer.removeListener(name, handler);
};

contextBridge.exposeInMainWorld('quanwen', {
  native: true,
  getSettings: () => ipcRenderer.invoke('settings:get'),
  saveSettings: (settings) => ipcRenderer.invoke('settings:save', settings),
  saveAppearance: (appearance) => ipcRenderer.invoke('appearance:save', appearance),
  startCapture: (options) => ipcRenderer.invoke('capture:start', options),
  cancelCapture: () => ipcRenderer.invoke('capture:cancel'),
  getCapture: () => ipcRenderer.invoke('capture:get'),
  finishCapture: (payload) => ipcRenderer.invoke('capture:finish', payload),
  getChat: () => ipcRenderer.invoke('chat:get'),
  sendChat: (payload) => ipcRenderer.invoke('chat:send', payload),
  cancelChat: () => ipcRenderer.invoke('chat:cancel'),
  clearChat: () => ipcRenderer.invoke('chat:clear'),
  restoreChat: (options) => ipcRenderer.invoke('chat:restore', options),
  discardPending: (options) => ipcRenderer.invoke('chat:discard', options),
  setAppendCaptures: (value) => ipcRenderer.invoke('chat:append', value),
  testConnection: () => ipcRenderer.invoke('api:test'),
  showSettings: (tab) => ipcRenderer.invoke('window:settings', tab),
  closeWindow: () => ipcRenderer.invoke('window:close'),
  completeWindowClose: (token) => ipcRenderer.invoke('window:close-complete', token),
  minimizeWindow: () => ipcRenderer.invoke('window:minimize'),
  setPinned: (pinned) => ipcRenderer.invoke('window:pin', pinned),
  setShortcutRecording: (recording) => ipcRenderer.invoke('shortcut:recording', recording),
  onCapture: (callback) => listen('capture:ready', callback),
  onChat: (callback) => listen('chat:ready', callback),
  onDelta: (callback) => listen('chat:delta', callback),
  onSettings: (callback) => listen('settings:changed', callback),
  onNavigate: (callback) => listen('navigate', callback),
  onNotice: (callback) => listen('notice', callback),
  onWindowShown: (callback) => listen('window:shown', callback),
  onWindowClosing: (callback) => listen('window:closing', callback),
});
