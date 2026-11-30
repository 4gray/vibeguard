import { execFile } from 'node:child_process'
import { createConnection } from 'node:net'
import { setTimeout as delay } from 'node:timers/promises'
import { promisify } from 'node:util'
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js'
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js'
import { CAPTURE_MAX_BYTES, CAPTURE_TOOL, captureSchema, type CaptureResponse } from './captureProtocol'
import type { CaptureInput } from '@shared/requirements'

const [socketPath, bundle, profile] = process.argv.slice(2)

function request(input: CaptureInput): Promise<CaptureResponse> {
  return new Promise((done, fail) => {
    const socket = createConnection(socketPath ?? '')
    let buffer = ''
    socket.setEncoding('utf8')
    socket.setTimeout(180_000, () => socket.destroy(new Error('VibeGuard timed out. Retry with the same requestId.')))
    socket.once('error', fail)
    socket.once('connect', () => socket.write(JSON.stringify(input) + '\n'))
    socket.on('data', (chunk: string) => {
      buffer += chunk
      if (Buffer.byteLength(buffer) > CAPTURE_MAX_BYTES) socket.destroy(new Error('VibeGuard returned an oversized response.'))
    })
    socket.once('end', () => {
      try {
        done(JSON.parse(buffer) as CaptureResponse)
      } catch {
        fail(new Error('VibeGuard closed the connection. Retry with the same requestId.'))
      }
    })
    socket.once('close', () => fail(new Error('VibeGuard disconnected. Retry with the same requestId.')))
  })
}

async function capture(input: CaptureInput): Promise<CaptureResponse> {
  const disconnected = (error: unknown) => ['ENOENT', 'ECONNREFUSED'].includes((error as NodeJS.ErrnoException).code ?? '')
  try {
    return await request(input)
  } catch (error) {
    if (!disconnected(error) || !bundle || !profile) throw error
  }
  const env = { ...process.env }
  delete env.ELECTRON_RUN_AS_NODE
  await promisify(execFile)('/usr/bin/open', ['-a', bundle, '--args', `--user-data-dir=${profile}`], { env })
  for (let attempt = 0; attempt < 60; attempt++) {
    await delay(250)
    try {
      return await request(input)
    } catch (error) {
      if (!disconnected(error)) throw error
    }
  }
  throw new Error('VibeGuard did not start its local capture service.')
}

const server = new McpServer({ name: 'VibeGuard', version: '1.0.0' })
server.registerTool(CAPTURE_TOOL, {
  title: 'Add material to VibeGuard',
  description: 'Capture an explicitly requested task or analyze requirements for the current repository in the local VibeGuard Inbox.',
  inputSchema: captureSchema,
  annotations: { destructiveHint: false, idempotentHint: true }
}, async (input) => {
  const response = await capture(input as CaptureInput)
  return {
    content: [{ type: 'text', text: JSON.stringify(response.ok ? response.result : { error: response.error }) }],
    ...(response.ok ? {} : { isError: true })
  }
})
void server.connect(new StdioServerTransport()).catch((error: unknown) => {
  console.error(error)
  process.exitCode = 1
})
