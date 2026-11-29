import { describe, expect, it } from 'vitest'
import { noticeText } from './notify'
import type { AssessNotice } from '@shared/types'

const n: AssessNotice = { prKey: 'acme/x#4', repo: 'x', id: 4, title: 'Refunds', outcome: 'done', at: '', fail: 1, warn: 2, seen: false }

describe('system notification text', () => {
  it('names the PR and what the agent found', () => {
    expect(noticeText(n, 'en')).toEqual({ title: 'Assessment ready · x #4', body: 'Refunds\n1 broken, 2 doubtful' })
    expect(noticeText({ ...n, fail: 0, warn: 0 }, 'ru').body).toBe('Refunds\nправила соблюдены')
    expect(noticeText({ ...n, outcome: 'error' }, 'ru').title).toBe('Оценка не удалась · x #4')
  })
})
