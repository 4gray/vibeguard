import { describe, expect, it } from 'vitest'
import { isNewRelease, notesForVersion } from './releaseNotes'

describe('notesForVersion', () => {
  it('uses the packaged release version to select notes and an illustration', () => {
    const notes = notesForVersion('1.1.0')
    expect(notes?.changes).toHaveLength(4)
    expect(notes?.images?.[0]?.alt).toBe('Agent settings with Codex selected')
    expect(notesForVersion('1.2.0')?.changes).toHaveLength(4)
    expect(notesForVersion('1.2.0')?.images).toHaveLength(1)
    expect(notesForVersion('1.0.0')).toBeUndefined()
  })
})

describe('isNewRelease', () => {
  it('recognizes an upgrade for a profile without a version marker', () => {
    expect(isNewRelease('0.9.0', null)).toBe(true)
  })

  it('recognizes subsequent upgrades in numeric version order', () => {
    expect(isNewRelease('0.10.0', '0.9.0')).toBe(true)
    expect(isNewRelease('1.0.0', '0.99.0')).toBe(true)
  })

  it('ignores a relaunch or downgrade', () => {
    expect(isNewRelease('0.10.0', '0.10.0')).toBe(false)
    expect(isNewRelease('0.9.0', '0.10.0')).toBe(false)
  })
})
