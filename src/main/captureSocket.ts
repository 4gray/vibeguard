import { createHash } from 'node:crypto'
import { chmod, lstat, mkdir, rm } from 'node:fs/promises'
import { createServer } from 'node:net'
import { join } from 'node:path'
import type { CaptureInput, CaptureResult } from '@shared/requirements'
import { CAPTURE_MAX_BYTES, captureSchema, type CaptureResponse } from './captureProtocol'

export function captureSocketPath(profile: string): string {
  const key = createHash('sha256').update(profile).digest('hex').slice(0, 16)
  return join('/tmp', `vibeguard-${process.getuid?.()}`, `${key}.sock`)
}

export async function serveCapture(socketPath: string, capture: (input: CaptureInput) => Promise<CaptureResult>): Promise<() => void> {
  const dir = join(socketPath, '..')
  await mkdir(dir, { mode: 0o700 }).catch((error: NodeJS.ErrnoException) => {
    if (error.code !== 'EEXIST') throw error
  })
  const info = await lstat(dir)
  if (!info.isDirectory() || info.uid !== process.getuid?.() || (info.mode & 0o077)) throw new Error('capture-socket-permissions')
  await rm(socketPath, { force: true })
  const server = createServer((socket) => {
    let buffer = ''
    socket.setEncoding('utf8')
    socket.setTimeout(10_000, () => socket.destroy())
    socket.on('error', () => socket.destroy())
    socket.on('data', (chunk: string) => {
      buffer += chunk
      if (Buffer.byteLength(buffer) > CAPTURE_MAX_BYTES) return socket.destroy()
      const end = buffer.indexOf('\n')
      if (end < 0) return
      const request = buffer.slice(0, end)
      socket.pause()
      socket.setTimeout(0)
      void Promise.resolve().then(async (): Promise<CaptureResponse> => {
        const parsed = captureSchema.safeParse(JSON.parse(request))
        if (!parsed.success) return { ok: false, error: 'capture-invalid-input' }
        return { ok: true, result: await capture(parsed.data as CaptureInput) }
      }).catch((error: unknown): CaptureResponse => ({
        ok: false, error: error instanceof Error && /^[a-z][a-z-]{1,60}$/.test(error.message) ? error.message : 'capture-failed'
      })).then((response) => socket.end(JSON.stringify(response) + '\n'))
    })
  })
  server.maxConnections = 12
  await new Promise<void>((done, fail) => {
    server.once('error', fail)
    server.listen(socketPath, done)
  })
  await chmod(socketPath, 0o600)
  return () => server.close()
}
