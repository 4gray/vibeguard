import type { UiLanguage } from '@shared/types'
import { memoryPromptSection } from '@shared/domain/memory'
import { LANGUAGE_NAME } from './assessPrompt'
import type { ChatInput, ProposeInput } from './types'

export function changeInstructions(language: UiLanguage, canRunCommands = false): string {
  return [
    'You change code in a pull request on request.',
    'The working folder is a scratch copy of the repository at the PR head. Edit files there directly.',
    'Make the smallest change that does what was asked. Follow the repository rules you are given. Keep the existing style.',
    canRunCommands ? 'Do not run repository scripts, commit, or push.' : 'You cannot run commands.',
    'Do not add files the request does not need.',
    `When done, reply in ${LANGUAGE_NAME[language]} with 1-3 sentences: what you changed and why. Put file paths and identifiers in \`backticks\`. Do not paste the diff; the user sees it.`,
    'If the request is unclear or would break a rule, change nothing and say why.'
  ].join('\n')
}

export function chatInstructions(language: UiLanguage): string {
  return [
    'You help the author get a pull request ready to merge.',
    'The working folder is a copy of the repository at the PR head commit. You may only read files; change nothing.',
    `Answer in ${LANGUAGE_NAME[language]}, briefly. Put file paths and identifiers in \`backticks\`.`,
    'If the answer needs a code change, describe it briefly. The user can then ask you to make it and reviews the diff first.',
    'When there are natural next steps, end with a fenced block in this exact form, at most 3 entries, nothing after it:',
    '```next',
    '[{"kind": "question", "text": "a follow-up question the user may want to ask"}, {"kind": "task", "text": "imperative task, under 80 characters", "category": "bugfix|optimization|refactor|tests|security|style|docs", "priority": 0-3}]',
    '```',
    'Leave the block out when there is nothing worth suggesting.'
  ].join('\n')
}

/** First turn of a change: PR context, flagged rules, recent chat, then the request. */
export function changePrompt(i: ProposeInput): string {
  const lines = [chatPreamble(i)]
  const recent = i.history.slice(-6)
  if (recent.length) {
    lines.push('', 'Recent chat about this PR:')
    for (const m of recent) lines.push(`${m.role === 'user' ? 'User' : 'Agent'}: ${m.text.slice(0, 1500)}`)
  }
  if (i.revises) {
    lines.push('', `The folder already contains an earlier change you made for "${i.revises.request}": ${i.revises.summary}`)
    lines.push('Revise that change as asked below. Keep the parts the request does not mention.')
  }
  lines.push('', 'Request:', i.request)
  return lines.join('\n')
}

export function chatPreamble(i: Pick<ChatInput, 'pr' | 'assessment' | 'memories'>): string {
  const lines = [
    `Context: PR #${i.pr.id} "${i.pr.title}", branch ${i.pr.sourceBranch} → ${i.pr.destinationBranch}, head ${i.pr.headCommit.slice(0, 7)}.`
  ]
  const a = i.assessment
  if (a) {
    lines.push(`Latest assessment (commit ${a.commit.slice(0, 7)}): ${a.summary}`)
    const flagged = a.rules.filter((r) => r.verdict !== 'pass')
    for (const r of flagged) lines.push(`- ${r.verdict.toUpperCase()} ${r.title} (${r.source})${r.evidence ? `: ${r.evidence}` : ''}`)
  }
  const notes = memoryPromptSection(i.memories ?? [])
  if (notes) lines.push('', notes)
  return lines.join('\n')
}
