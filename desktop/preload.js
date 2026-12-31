'use strict'
/* The only things the Esterea admin page can do beyond a normal web page.
   main.js refuses every call that does not come from the Esterea site. */
const { contextBridge, ipcRenderer } = require('electron')
const call = (ch, ...a) => ipcRenderer.invoke(ch, ...a)

contextBridge.exposeInMainWorld('esterea', {
  isDesktop: true,
  info: () => call('hw:info'),
  getConfig: () => call('hw:getConfig'),
  setConfig: patch => call('hw:setConfig', patch),
  listPrinters: () => call('hw:listPrinters'),
  printReceipt: model => call('hw:printReceipt', model),
  previewReceipt: model => call('hw:previewReceipt', model),
  testPrint: () => call('hw:testPrint'),
  openDrawer: opts => call('hw:openDrawer', opts),
  testDrawer: () => call('hw:testDrawer'),
  getLog: () => call('hw:log'),
  toggleFullscreen: () => call('app:toggleFullscreen'),
  checkForUpdates: () => call('app:checkUpdates'),
  installUpdate: () => call('app:installUpdate'),
  getUpdateState: () => call('app:updateState'),
  onUpdateState: cb => {
    const h = (_e, s) => cb(s)
    ipcRenderer.on('update:state', h)
    return () => ipcRenderer.removeListener('update:state', h)
  },
})
