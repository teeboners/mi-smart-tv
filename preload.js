const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('tv', {
  startAndroid: () => ipcRenderer.invoke('android:start'),
  launch: (pkg) => ipcRenderer.invoke('android:launch', pkg),
  apps: () => ipcRenderer.invoke('android:apps'),
  installApk: () => ipcRenderer.invoke('android:installApk'),
  download: (input) => ipcRenderer.invoke('dl:start', input),
  listDownloads: () => ipcRenderer.invoke('dl:list'),
  installDownload: (name) => ipcRenderer.invoke('dl:install', name),
  deleteDownload: (name) => ipcRenderer.invoke('dl:delete', name),
  openDownloadsFolder: () => ipcRenderer.invoke('dl:folder'),
  openWeb: (url, tv) => ipcRenderer.invoke('web:open', url, tv),
  toggleFullscreen: () => ipcRenderer.invoke('win:fullscreen'),
  quit: () => ipcRenderer.invoke('app:quit'),
  remote: (key) => ipcRenderer.invoke('remote', key),
  onToast: (fn) => ipcRenderer.on('toast', (_e, msg) => fn(msg)),
  onAppsChanged: (fn) => ipcRenderer.on('apps-changed', fn),
  onDownloads: (fn) => ipcRenderer.on('downloads', (_e, list) => fn(list)),
  onDownloadsOpen: (fn) => ipcRenderer.on('downloads-open', fn),
});
