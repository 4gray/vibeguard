import { contextBridge, ipcRenderer } from 'electron'
import { API_METHODS, IPC_PREFIX, type VibeApi } from '@shared/ipc'

const api = Object.fromEntries(
  API_METHODS.map((name) => [name, (...args: unknown[]) => ipcRenderer.invoke(IPC_PREFIX + name, ...args)])
) as unknown as VibeApi

contextBridge.exposeInMainWorld('vibe', api)
contextBridge.exposeInMainWorld('vibePlatform', process.platform)
