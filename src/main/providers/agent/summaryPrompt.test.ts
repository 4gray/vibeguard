import { describe, expect, it } from 'vitest'
import { cleanSummary, descriptionHash } from './summaryPrompt'

describe('description summary', () => {
  it('hashes the trimmed description per language', () => {
    expect(descriptionHash(' a\n', 'en')).toBe(descriptionHash('a', 'en'))
    expect(descriptionHash('a', 'en')).not.toBe(descriptionHash('a', 'ru'))
    expect(descriptionHash('a', 'en')).not.toBe(descriptionHash('b', 'en'))
  })

  it('drops a preamble before the bullets', () => {
    expect(cleanSummary('Here is the summary:\n\n- one\n- two')).toBe('- one\n- two')
    expect(cleanSummary('- one\n- two\n')).toBe('- one\n- two')
    expect(cleanSummary('Just a sentence.')).toBe('Just a sentence.')
  })
})
