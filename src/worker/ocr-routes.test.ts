import { describe, expect, test, vi } from 'vitest'
import { handleOcrRequest } from './ocr-routes'

const PNG = 'data:image/png;base64,iVBORw0KGgo='

function deps(forward: (m: unknown) => Promise<unknown>, timeoutMs?: number) {
  return {
    ensure: vi.fn(async () => undefined),
    forward: vi.fn(forward),
    ...(timeoutMs === undefined ? {} : { timeoutMs }),
  }
}

describe('handleOcrRequest', () => {
  test('creates the offscreen document, forwards a run request, returns the text', async () => {
    const d = deps(async () => ({ ok: true, text: 'hello', confidence: 90 }))
    const reply = await handleOcrRequest({ kind: 'ocr/request', dataUrl: PNG }, d)

    expect(d.ensure).toHaveBeenCalledOnce()
    expect(d.forward).toHaveBeenCalledWith({ kind: 'ocr/run', dataUrl: PNG })
    expect(reply).toEqual({ ok: true, text: 'hello', confidence: 90 })
  })

  test('rejects an invalid request without touching the offscreen document', async () => {
    const d = deps(async () => ({}))
    const reply = await handleOcrRequest(
      { kind: 'ocr/request', dataUrl: 'https://evil.example/x.png' },
      d,
    )
    expect(d.ensure).not.toHaveBeenCalled()
    expect(d.forward).not.toHaveBeenCalled()
    expect(reply.ok).toBe(false)
    expect(reply.ok === false && reply.error).toContain('PNG data URL')
  })

  test('does not forward fields the request schema does not allow', async () => {
    const d = deps(async () => ({ ok: true, text: '', confidence: 0 }))
    const reply = await handleOcrRequest(
      { kind: 'ocr/request', dataUrl: PNG, url: 'https://evil.example' },
      d,
    )
    expect(reply.ok).toBe(false)
    expect(d.forward).not.toHaveBeenCalled()
  })

  test('reports an unreadable answer from the offscreen document', async () => {
    const reply = await handleOcrRequest(
      { kind: 'ocr/request', dataUrl: PNG },
      deps(async () => ({ ok: true, text: 5 })),
    )
    expect(reply.ok === false && reply.error).toContain('unreadable answer')
  })

  test('passes the offscreen document\'s own failure through', async () => {
    const reply = await handleOcrRequest(
      { kind: 'ocr/request', dataUrl: PNG },
      deps(async () => ({ ok: false, error: 'Text recognition failed: model missing' })),
    )
    expect(reply).toEqual({ ok: false, error: 'Text recognition failed: model missing' })
  })

  test('turns a transport failure into a stated error', async () => {
    const reply = await handleOcrRequest(
      { kind: 'ocr/request', dataUrl: PNG },
      deps(async () => {
        throw new Error('Could not establish connection.')
      }),
    )
    expect(reply).toEqual({ ok: false, error: 'Could not establish connection.' })
  })

  test('turns a failure to create the offscreen document into a stated error', async () => {
    const d = deps(async () => ({}))
    d.ensure.mockRejectedValueOnce(new Error('Only a single offscreen document may be created.'))
    const reply = await handleOcrRequest({ kind: 'ocr/request', dataUrl: PNG }, d)
    expect(reply.ok === false && reply.error).toContain('offscreen')
  })

  test('gives up after the timeout instead of hanging the page forever', async () => {
    vi.useFakeTimers()
    try {
      const pending = handleOcrRequest(
        { kind: 'ocr/request', dataUrl: PNG },
        deps(() => new Promise(() => undefined), 5_000),
      )
      await vi.advanceTimersByTimeAsync(5_001)
      const reply = await pending
      expect(reply.ok === false && reply.error).toContain('did not finish within 5 s')
    } finally {
      vi.useRealTimers()
    }
  })
})
