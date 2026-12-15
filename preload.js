const { contextBridge, ipcRenderer } = require('electron');
const { attachScreen } = require('./pantalla');

// la imagen de Android se dibuja y se graba aquí, sin pasar por la página ni copiarse entre procesos
attachScreen(ipcRenderer, () => document.getElementById('screen'));

contextBridge.exposeInMainWorld('tv', {
  setupMissing: () => ipcRenderer.invoke('setup:missing'),
  setupInstall: () => ipcRenderer.invoke('setup:install'),
  startAndroid: () => ipcRenderer.invoke('android:start'),
  restartAndroid: () => ipcRenderer.invoke('android:restart'),
  hardware: () => ipcRenderer.invoke('hw:get'),
  setHardware: (values) => ipcRenderer.invoke('hw:set', values),
  launch: (pkg, store) => ipcRenderer.invoke('android:launch', pkg, store),
  savedApps: () => ipcRenderer.invoke('android:savedApps'),
  apps: () => ipcRenderer.invoke('android:apps'),
  installApk: () => ipcRenderer.invoke('android:installApk'),
  download: (input) => ipcRenderer.invoke('dl:start', input),
  listDownloads: () => ipcRenderer.invoke('dl:list'),
  installDownload: (name) => ipcRenderer.invoke('dl:install', name),
  deleteDownload: (name) => ipcRenderer.invoke('dl:delete', name),
  openDownloadsFolder: () => ipcRenderer.invoke('dl:folder'),
  openWeb: (url) => ipcRenderer.invoke('web:open', url),
  toggleFullscreen: () => ipcRenderer.invoke('win:fullscreen'),
  quit: () => ipcRenderer.invoke('app:quit'),
  appAction: (pkg, action) => ipcRenderer.invoke('android:appAction', pkg, action),
  androidAction: (k) => ipcRenderer.invoke('android:action', k),
  androidInput: (ev) => ipcRenderer.send('android:input', ev),
  androidPaste: () => ipcRenderer.invoke('android:paste'),
  castDevices: () => ipcRenderer.invoke('cast:devices'),
  castStart: (device) => ipcRenderer.invoke('cast:start', device),
  castLink: () => ipcRenderer.invoke('cast:link'),
  castStop: () => ipcRenderer.invoke('cast:stop'),
  castWireless: () => ipcRenderer.invoke('cast:wireless'),
  onSetupProgress: (fn) => ipcRenderer.on('setup:progress', (_e, progress) => fn(progress)),
  onFullscreen: (fn) => ipcRenderer.on('fullscreen', (_e, on) => fn(on)),
  onAndroidShow: (fn) => ipcRenderer.on('android:show', () => fn()),
  onAndroidHide: (fn) => ipcRenderer.on('android:hide', () => fn()),
  onCastState: (fn) => ipcRenderer.on('cast:state', (_e, name) => fn(name)),
  onToast: (fn) => ipcRenderer.on('toast', (_e, msg) => fn(msg)),
  onAppsChanged: (fn) => ipcRenderer.on('apps-changed', fn),
  onDownloads: (fn) => ipcRenderer.on('downloads', (_e, list) => fn(list)),
  onDownloadsOpen: (fn) => ipcRenderer.on('downloads-open', fn),
});
