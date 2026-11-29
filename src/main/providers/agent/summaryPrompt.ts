import { createHash } from 'node:crypto'
import type { PullRequest, UiLanguage } from '@shared/types'
import { LANGUAGE_NAME } from './assessPrompt'

/** Longest description the summary prompt sends; the rest is cut. */
export const DESCRIPTION_LIMIT = 8_000

/** Same description and language → same hash, so a saved summary is reused until either changes. */
export function descriptionHash(description: string, language: UiLanguage): string {
  return createHash('sha1').update(`${language}\0${description.trim()}`).digest('hex').slice(0, 12)
}

/** Descriptions shorter than this read faster than any summary: the UI offers none. */
export const SUMMARY_MIN_CHARS = 280

export function summaryPrompt(pr: PullRequest, language: UiLanguage): string {
  const text = pr.description.trim()
  const body = text.length > DESCRIPTION_LIMIT ? `${text.slice(0, DESCRIPTION_LIMIT)}\n…[cut]` : text
  return [
    'Summarise a pull request description for a reviewer who has not read it.',
    'Use only the text below. Do not read or change any files.',
    `Reply in ${LANGUAGE_NAME[language]} with 2 to 4 short Markdown bullets ("- "), and nothing else: what changes, why, and what the reviewer should check or know (rollout, migrations, follow-ups), when the text says so.`,
    'Put file paths and identifiers in `backticks`. Do not invent anything the description does not say.',
    '',
    `# PR #${pr.id}: ${pr.title}`,
    `Branch ${pr.sourceBranch} → ${pr.destinationBranch}`,
    '',
    '## Description',
    body
  ].join('\n')
}

/** Keeps the bullets, drops a heading or preamble the model added anyway. */
export function cleanSummary(raw: string): string {
  const lines = raw.replace(/\r\n/g, '\n').trim().split('\n')
  const first = lines.findIndex((l) => /^\s*[-*•]\s+/.test(l))
  const kept = first > 0 ? lines.slice(first) : lines
  return kept.join('\n').trim()
}
