import { describe, expect, it } from 'vitest'
import { isNewRelease } from './releaseNotes'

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
