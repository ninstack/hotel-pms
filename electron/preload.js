'use strict';

const { contextBridge, ipcRenderer } = require('electron');

/**
 * Only these three things cross the isolation boundary. Nothing in the
 * renderer can reach Node, the filesystem, or arbitrary IPC channels.
 */
contextBridge.exposeInMainWorld('desktop', {
  getInfo: () => ipcRenderer.invoke('app:getInfo'),
  print: () => ipcRenderer.invoke('app:print'),

  /** Menu accelerators forwarded from the main process. */
  onMenu: (handler) => {
    const nav = (_e, hash) => handler({ type: 'navigate', hash });
    const print = () => handler({ type: 'print' });
    const refresh = () => handler({ type: 'refresh' });

    ipcRenderer.on('menu:navigate', nav);
    ipcRenderer.on('menu:print', print);
    ipcRenderer.on('menu:refresh', refresh);

    return () => {
      ipcRenderer.off('menu:navigate', nav);
      ipcRenderer.off('menu:print', print);
      ipcRenderer.off('menu:refresh', refresh);
    };
  }
});
