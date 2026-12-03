import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest'

/**
 * The offscreen listener's SENDER check (PRD FR-46). A content script on a
 * hostile page can call `runtime.sendMessage`, so the recogniser must accept
 * `ocr/run` from the service worker only.
 */

type Listener = (
  message: unknown,
  sender: { id?: string; tab?: unknown },
  sendResponse: (r: unknown) => void,
) => boolean | undefined

let listener: Listener
const PNG = 'data:image/png;base64,iVBORw0KGgo='

beforeEach(async () => {
  vi.resetModules()
  vi.stubGlobal('chrome', {
    runtime: {
      id: 'ext-id',
      getURL: (p: string) => `chrome-extension://ext-id/${p}`,
      onMessage: { addListener: (l: Listener) => (listener = l) },
    },
  })
  const { registerOcrRoute } = await import('./ocr-route')
  registerOcrRoute()
})

afterEach(() => vi.unstubAllGlobals())

function call(message: unknown, sender: { id?: string; tab?: unknown }) {
  const reply = vi.fn()
  const keepOpen = listener(message, sender, reply)
  return { reply, keepOpen }
}

describe('ocr/run listener', () => {
  test('ignores every other message kind, leaving them to other listeners', () => {
    const { reply, keepOpen } = call({ kind: 'stitch/begin' }, { id: 'ext-id' })
    expect(keepOpen).toBeUndefined()
    expect(reply).not.toHaveBeenCalled()
  })

  test('refuses a request that came from a tab (a content script), even with the right id', () => {
    const { reply } = call({ kind: 'ocr/run', dataUrl: PNG }, { id: 'ext-id', tab: { id: 7 } })
    expect(reply).toHaveBeenCalledWith({
      ok: false,
      error: 'Text recognition accepts requests from the extension only.',
    })
  })

  test('refuses another extension', () => {
    const { reply } = call({ kind: 'ocr/run', dataUrl: PNG }, { id: 'someone-else' })
    expect(reply.mock.calls[0]?.[0]).toMatchObject({ ok: false })
  })

  test('refuses a malformed run request from the worker, naming the problem', () => {
    const { reply } = call({ kind: 'ocr/run', dataUrl: 'https://evil.example/a.png' }, { id: 'ext-id' })
    expect(reply.mock.calls[0]?.[0]).toMatchObject({ ok: false })
    expect((reply.mock.calls[0]?.[0] as { error: string }).error).toContain('PNG data URL')
  })
})
