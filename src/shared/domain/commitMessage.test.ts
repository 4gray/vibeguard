import { describe, expect, it } from 'vitest'
import { clipSubject, commitMessage } from './commitMessage'

describe('commitMessage', () => {
  it('names the one note it fixes, with the ticket and the PR', () => {
    const m = commitMessage({
      request: 'Fix Bugbot note: The lock is released before the insert commits',
      summary: 'Moved `lock.release()` after **`tx.commit()`**. Two parallel requests now get one refund.',
      fixes: ['Bugbot note: The lock is released before the insert commits (src/refunds/refund.service.ts:88)'],
      followUp: null,
      jiraKey: 'PAY-1202',
      prUrl: 'https://bitbucket.org/acme/payments-api/pull-requests/413'
    })
    const [subject, blank, ...rest] = m.split('\n')
    expect(subject).toBe('PAY-1202 Fix Bugbot note: The lock is released before the insert commits')
    expect(subject!.length).toBeLessThanOrEqual(72)
    expect(blank).toBe('')
    expect(rest).toEqual([
      'Moved `lock.release()` after `tx.commit()`. Two parallel requests now get one refund.',
      '',
      '- Bugbot note: The lock is released before the insert commits (src/refunds/refund.service.ts:88)',
      '',
      'PR: https://bitbucket.org/acme/payments-api/pull-requests/413'
    ])
  })

  it('lists several notes, links a follow-up and uses the summary as the subject otherwise', () => {
    const several = commitMessage({ request: 'r', summary: 'Done.', fixes: ["Anna K.'s comment: Use the keys table", 'Bugbot note: Unused tx'] })
    expect(several).toBe("Fix 2 review notes\n\nDone.\n\n- Anna K.'s comment: Use the keys table\n- Bugbot note: Unused tx")
    const plain = commitMessage({ request: 'Log the key', summary: 'Logged the claimed key at debug level. Nothing else changed.', followUp: 'Log idempotency keys' })
    expect(plain).toBe('Logged the claimed key at debug level\n\nLogged the claimed key at debug level. Nothing else changed.\n\nFollow-up: Log idempotency keys')
    expect(commitMessage({ request: 'Rename it', summary: '' })).toBe('Rename it')
    // the key is not repeated when the subject has it
    expect(commitMessage({ request: 'x', summary: 'PAY-7 is fixed.', jiraKey: 'PAY-7' }).split('\n')[0]).toBe('PAY-7 is fixed')
  })

  it('clips the subject at a word', () => {
    expect(clipSubject('a '.repeat(50).trim(), 20)).toBe('a a a a a a a a a…')
    expect(clipSubject('short')).toBe('short')
  })
})
