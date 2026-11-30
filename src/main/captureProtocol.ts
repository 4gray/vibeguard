import { z } from 'zod'
import { CAPTURE_TEXT_LIMIT, type CaptureResult } from '@shared/requirements'

export const CAPTURE_MAX_BYTES = 512 * 1024
export const CAPTURE_TOOL = 'vibeguard_capture'

export const captureSchema = z.object({
  requestId: z.uuid().describe('New UUID for each user request. Reuse it only when retrying that request.'),
  workspacePath: z.string().min(1).max(4096).describe('Absolute local folder of the active Cursor workspace or git worktree.'),
  repoId: z.string().min(1).max(300).optional().describe('Use only when selecting one of the returned repository IDs.'),
  intent: z.enum(['task', 'analyze']).describe('Use task to save an explicit task. Use analyze to examine source material and suggest what to add.'),
  text: z.string().max(CAPTURE_TEXT_LIMIT).describe('Task details or source text supplied by the user.'),
  title: z.string().trim().min(1).max(160).optional(),
  jira: z.string().max(4000).optional().describe('Space-separated Jira ticket keys or links.'),
  url: z.url({ protocol: /^https$/ }).max(4000).optional().describe('Link to the original source text.'),
  instruction: z.string().max(4000).optional().describe('The user’s instructions for analyzing the material.')
})

export type CaptureResponse =
  | { ok: true; result: CaptureResult }
  | { ok: false; error: string }
