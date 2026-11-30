import { EventEmitter } from 'node:events'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { startUpdateChecks, updateFeed } from './updates'

function start() {
  const updater = Object.assign(new EventEmitter(), {
    checkForUpdates: vi.fn(),
    quitAndInstall: vi.fn()
  })
  const feedback = {
    current: vi.fn(),
    downloading: vi.fn(),
    failed: vi.fn(),
    log: vi.fn(),
    ready: vi.fn<() => Promise<boolean>>().mockResolvedValue(false)
  }
  const check = startUpdateChecks(updater, feedback)
  return { updater, feedback, check }
}

describe('macOS updates', () => {
  beforeEach(() => vi.useFakeTimers())
  afterEach(() => vi.useRealTimers())

  it('uses the feed for the installed build and its architecture', () => {
    expect(updateFeed('darwin', 'arm64', '0.2.0')).toBe('https://update.electronjs.org/4gray/vibeguard/darwin-arm64/0.2.0')
    expect(updateFeed('darwin', 'x64', '0.2.0')).toContain('/darwin-x64/0.2.0')
    expect(updateFeed('linux', 'arm64', '0.2.0')).toBeUndefined()
    expect(updateFeed('darwin', 'ia32', '0.2.0')).toBeUndefined()
  })

  it('joins a running check and keeps routine background results quiet', () => {
    const { check, updater, feedback } = start()
    updater.emit('update-not-available')
    expect(feedback.current).not.toHaveBeenCalled()
    vi.advanceTimersByTime(4 * 60 * 60 * 1000)
    expect(updater.checkForUpdates).toHaveBeenCalledTimes(2)
    check()
    check()
    expect(updater.checkForUpdates).toHaveBeenCalledTimes(2)
    updater.emit('update-not-available')
    expect(feedback.current).toHaveBeenCalledOnce()
  })

  it('allows retries after failures and reports them for manual checks', () => {
    const { check, updater, feedback } = start()
    const error = new Error('Offline')
    updater.emit('error', error)
    expect(feedback.log).toHaveBeenCalledWith(error)
    expect(feedback.failed).not.toHaveBeenCalled()
    updater.checkForUpdates.mockImplementationOnce(() => { throw error })
    check()
    expect(feedback.failed).toHaveBeenCalledOnce()
    check()
    expect(updater.checkForUpdates).toHaveBeenCalledTimes(3)
    updater.emit('update-available')
    expect(feedback.downloading).toHaveBeenCalledOnce()
  })

  it('only restarts after confirmation and can show a deferred update again', async () => {
    const { check, updater, feedback } = start()
    updater.emit('update-downloaded', {}, '', 'Release title', new Date(), 'https://example.test/VibeGuard-0.3.0-mac-arm64.zip')
    check()
    await Promise.resolve()
    expect(feedback.ready).toHaveBeenCalledExactlyOnceWith('0.3.0')
    expect(updater.quitAndInstall).not.toHaveBeenCalled()
    feedback.ready.mockResolvedValueOnce(true)
    check()
    await Promise.resolve()
    expect(updater.quitAndInstall).toHaveBeenCalledOnce()
    check()
    expect(updater.checkForUpdates).toHaveBeenCalledOnce()
  })
})
