import type { VibeApi } from '../shared/ipc'

declare global {
  interface Window {
    vibe: VibeApi
    vibePlatform: string
  }
}
