import { describe, expect, it, vi } from 'vitest'
import { dispatchThenClose } from './dispatch'

/**
 * The bug this file exists for: the popup fired `sendMessage` and closed in the
 * same synchronous turn. On a cold MV3 service worker the dispatch is still in
 * flight when the popup document dies, the port is torn down, and the message
 * is dropped — so the FIRST Region click did nothing but wake the worker and
 * the user had to open the popup a second time.
 */
describe('dispatchThenClose', () => {
  it('does not close the popup until the message has been delivered', async () => {
    let deliver!: () => void
    const delivered = new Promise<void>((resolve) => {
      deliver = resolve
    })
    const close = vi.fn()

    const done = dispatchThenClose(() => delivered, close)

    // The worker is still booting. Closing now is what loses the message.
    await Promise.resolve()
    expect(close).not.toHaveBeenCalled()

    deliver()
    await done
    expect(close).toHaveBeenCalledTimes(1)
  })

  it('still closes when the worker rejects, rather than stranding the popup', async () => {
    const close = vi.fn()
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})

    await dispatchThenClose(() => Promise.reject(new Error('port closed')), close)

    expect(close).toHaveBeenCalledTimes(1)
    // Fail loudly: a dropped capture must leave a trace, not vanish.
    expect(warn).toHaveBeenCalled()
    warn.mockRestore()
  })

  it('closes anyway if delivery never settles, so the popup cannot hang over the page', async () => {
    vi.useFakeTimers()
    try {
      const close = vi.fn()
      const done = dispatchThenClose(() => new Promise<void>(() => {}), close, 1_000)

      await vi.advanceTimersByTimeAsync(999)
      expect(close).not.toHaveBeenCalled()

      await vi.advanceTimersByTimeAsync(2)
      await done
      expect(close).toHaveBeenCalledTimes(1)
    } finally {
      vi.useRealTimers()
    }
  })
})
