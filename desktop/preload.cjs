const { contextBridge, ipcRenderer, webUtils } = require('electron');

contextBridge.exposeInMainWorld('harbor', {
  invoke: (method, value) => ipcRenderer.invoke('harbor:invoke', method, value),
  onEvent: (listener) => {
    const handler = (_, record) => listener(record);
    ipcRenderer.on('harbor:event', handler);
    return () => ipcRenderer.removeListener('harbor:event', handler);
  },
  getPathForFile: (file) => {
    try {
      return typeof webUtils?.getPathForFile === 'function' ? webUtils.getPathForFile(file) : file?.path || '';
    } catch {
      return file?.path || '';
    }
  },
});
