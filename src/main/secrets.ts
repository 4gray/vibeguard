import type { Store } from './store/types'

/** The part of Electron's safeStorage we use; injected so the vault is testable without Electron. */
export interface Cipher {
  isEncryptionAvailable(): boolean
  encryptString(plain: string): Buffer
  decryptString(encrypted: Buffer): string
}

export type SecretName = 'bitbucket.token' | 'github.session' | 'cursor.apiKey' | 'atlassian.token' | `health-credential-key:${string}`

export class SecureStorageUnavailableError extends Error {
  constructor() {
    super('secure-storage-unavailable')
  }
}

/** Secrets are only ever written encrypted (macOS Keychain-backed safeStorage). No plaintext fallback. */
export class SecretVault {
  constructor(
    private readonly store: Store,
    private readonly cipher: Cipher
  ) {}

  available(): boolean {
    return this.cipher.isEncryptionAvailable()
  }

  has(name: SecretName): boolean {
    return this.store.getSecret(name) !== undefined
  }

  get(name: SecretName): string | undefined {
    const enc = this.store.getSecret(name)
    if (!enc || !this.available()) return undefined
    try {
      return this.cipher.decryptString(enc)
    } catch {
      return undefined
    }
  }

  set(name: SecretName, value: string | null): void {
    if (value === null || value === '') {
      this.store.setSecret(name, null)
      return
    }
    if (!this.available()) throw new SecureStorageUnavailableError()
    this.store.setSecret(name, this.cipher.encryptString(value))
  }
}
