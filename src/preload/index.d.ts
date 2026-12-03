import type { VibeApi } from '../shared/ipc'
import type { VibeEvent } from '../shared/types'

declare global {
  interface Window {
    vibe: VibeApi
    vibeEvents: { on(cb: (e: VibeEvent) => void): () => void }
    vibePlatform: string
    vibeVersion?: string
  }
}
