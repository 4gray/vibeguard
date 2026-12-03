import { contextBridge, ipcRenderer, type IpcRendererEvent } from 'electron'
import { API_METHODS, IPC_EVENT, IPC_PREFIX, type VibeApi } from '@shared/ipc'
import type { VibeEvent } from '@shared/types'

const api = Object.fromEntries(
  API_METHODS.map((name) => [name, (...args: unknown[]) => ipcRenderer.invoke(IPC_PREFIX + name, ...args)])
) as unknown as VibeApi

const events = {
  on(cb: (e: VibeEvent) => void): () => void {
    const listener = (_e: IpcRendererEvent, payload: VibeEvent) => cb(payload)
    ipcRenderer.on(IPC_EVENT, listener)
    return () => void ipcRenderer.off(IPC_EVENT, listener)
  }
}

contextBridge.exposeInMainWorld('vibe', api)
contextBridge.exposeInMainWorld('vibeEvents', events)
contextBridge.exposeInMainWorld('vibePlatform', process.platform)
contextBridge.exposeInMainWorld('vibeVersion', process.argv.find((arg) => arg.startsWith('--vg-version='))?.slice('--vg-version='.length))
