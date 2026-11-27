// XIM desktop self-update, renderer side. A sandboxed preload cannot require local files, so the
// release script appends this file to the shell's preload as it is; it declares nothing outside
// its own block. The page gets window.ximDesktopUpdates: the update state, a subscription,
// check (now, from the About page), and restart (only does something once a build is downloaded).
{
  const { contextBridge, ipcRenderer } = require('electron')
  const listeners = new Set()
  const clean = state => state && typeof state.status === 'string'
    ? { status: state.status, version: typeof state.version === 'string' ? state.version : undefined }
    : null
  ipcRenderer.on('xim:updates:state', (_event, state) => {
    const value = clean(state)
    if (value)
      for (const listener of listeners)
        listener(value)
  })
  contextBridge.exposeInMainWorld('ximDesktopUpdates', {
    version: 1,
    get: async () => clean(await ipcRenderer.invoke('xim:updates:get')),
    subscribe: listener => {
      if (typeof listener !== 'function')
        throw new Error('A listener function is required')
      listeners.add(listener)
      return () => listeners.delete(listener)
    },
    restart: () => ipcRenderer.invoke('xim:updates:restart').then(done => done === true),
    check: async () => {
      const state = await ipcRenderer.invoke('xim:updates:check')
      const value = clean(state)
      return value && { ...value, failed: state.failed === true }
    },
  })
}
