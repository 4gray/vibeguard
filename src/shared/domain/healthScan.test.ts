import { describe, expect, it } from 'vitest'
import { buildScanPrompt, estimateScan, parseScanReply } from './healthScan'

describe('health scan prompt and reply', () => {
  it('lists the files, the rules and what is already known; asks for suggestions only when allowed', () => {
    const p = buildScanPrompt({ repo: 'api', files: ['src/a.ts'], lenses: ['bug'], rules: [{ title: 'Money', globs: ['src/**'] }], known: ['Old TODO (src/a.ts)'], suggest: true })
    expect(p).toContain('- src/a.ts')
    expect(p).toContain('- Money [src/**]')
    expect(p).toContain('Already known')
    expect(p).toContain('"deeper"')
    expect(buildScanPrompt({ repo: 'api', files: [], lenses: ['bug'], rules: [], known: [], suggest: false })).not.toContain('"deeper"')
  })

  it('reads the JSON, fills defaults and drops paths outside the repo', () => {
    const raw = `Sure:\n{"findings": [
      {"lens": "security", "category": "security", "priority": 0, "title": "No signature check", "body": "b", "where": [{"path": "./src/w.ts", "line": 22, "endLine": 30}, {"path": "../etc/passwd"}], "done": ["401"], "effort": "hour", "impact": "high", "confidence": "high"},
      {"lens": "odd", "priority": 9, "title": "Guess", "where": []},
      {"title": ""}
    ], "deeper": [{"title": "Webhooks", "why": "w", "files": ["src/webhooks/**", "/abs"], "lens": "security"}, {"title": "No files", "files": []}]}`
    const r = parseScanReply(raw)
    expect(r?.findings).toEqual([
      { lens: 'security', category: 'security', priority: 0, title: 'No signature check', body: 'b', where: [{ path: 'src/w.ts', line: 22, endLine: 30 }], done: ['401'], effort: 'hour', impact: 'high', confidence: 'high' },
      { lens: 'bug', category: 'bugfix', priority: 2, title: 'Guess', body: '', where: [], done: [], effort: 'day', impact: 'medium', confidence: 'medium' }
    ])
    expect(r?.deeper).toEqual([{ title: 'Webhooks', why: 'w', files: ['src/webhooks/**'], lens: 'security' }])
    expect(parseScanReply('no json')).toBeNull()
  })

  it('forecasts from earlier scans, else from a first guess, and never above the ceiling', () => {
    expect(estimateScan(24, [])).toBe(190_000)
    expect(estimateScan(10, [{ tokens: 120_000, files: 20, capped: false }])).toBe(70_000)
    expect(estimateScan(100, [])).toBe(250_000)
  })
})
