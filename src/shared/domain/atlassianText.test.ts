import { describe, expect, it } from 'vitest'
import { acceptanceFrom, adfToText, decisionFirst, formatConfluenceRef, parseConfluenceRef, storageToText } from './atlassianText'

describe('Confluence refs', () => {
  it('parses a space with an optional label and formats it back', () => {
    expect(parseConfluenceRef('ENG')).toEqual({ space: 'ENG' })
    expect(parseConfluenceRef(' PAY / label:guidelines ')).toEqual({ space: 'PAY', label: 'guidelines' })
    expect(parseConfluenceRef('Payments guidelines')).toBeNull()
    expect(parseConfluenceRef(undefined)).toBeNull()
    expect(formatConfluenceRef({ space: 'ENG', label: 'adr' })).toBe('ENG/label:adr')
  })
})

describe('text from Atlassian formats', () => {
  it('turns storage XHTML into headings, items and decoded text', () => {
    const html =
      '<h2>Decision</h2><p>Use a keys table &amp; no locks.</p><ul><li><p>one</p></li><li>two</li></ul><ac:structured-macro ac:name="toc"><ac:parameter ac:name="x">1</ac:parameter></ac:structured-macro><p>Price&nbsp;&#8364;5</p>'
    expect(storageToText(html)).toBe('# Decision\nUse a keys table & no locks.\n\n- one\n- two\n\nPrice €5')
  })

  it('turns ADF into the same shape and finds the acceptance criteria', () => {
    const adf = {
      type: 'doc',
      content: [
        { type: 'paragraph', content: [{ type: 'text', text: 'Refunds must be idempotent.' }] },
        { type: 'heading', attrs: { level: 3 }, content: [{ type: 'text', text: 'Acceptance criteria' }] },
        {
          type: 'bulletList',
          content: [
            { type: 'listItem', content: [{ type: 'paragraph', content: [{ type: 'text', text: 'A repeat does not refund twice' }] }] },
            { type: 'listItem', content: [{ type: 'paragraph', content: [{ type: 'text', text: 'Partial refunds are capped' }] }] }
          ]
        },
        { type: 'heading', attrs: { level: 3 }, content: [{ type: 'text', text: 'Notes' }] },
        { type: 'paragraph', content: [{ type: 'text', text: 'not a criterion' }] }
      ]
    }
    const text = adfToText(adf)
    expect(text).toContain('# Acceptance criteria')
    expect(acceptanceFrom(text)).toEqual(['A repeat does not refund twice', 'Partial refunds are capped'])
  })

  it('reads Russian and bold headings, checkboxes and numbered items', () => {
    expect(acceptanceFrom('Описание\n\n**Критерии приёмки:**\n1. Первое\n[ ] Второе\n\n# Дальше\n- нет')).toEqual(['Первое', 'Второе'])
    expect(acceptanceFrom('no section here\n- item')).toEqual([])
  })

  it('moves an ADR decision section to the front', () => {
    expect(decisionFirst('# Context\nwhy\n# Decision\nwhat\n# Consequences\nso')).toBe('# Decision\nwhat\n\n# Context\nwhy\n# Consequences\nso')
    expect(decisionFirst('# Decision\nfirst already')).toBe('# Decision\nfirst already')
  })
})
