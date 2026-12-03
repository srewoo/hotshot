import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest'

type Listener = (
  message: unknown,
  sender: { tab?: unknown },
  sendResponse: (r: unknown) => void,
) => boolean | undefined

let listener: Listener
let stored: Record<string, unknown>

beforeEach(async () => {
  vi.resetModules()
  stored = {}
  vi.stubGlobal('chrome', {
    runtime: { onMessage: { addListener: (l: Listener) => (listener = l) } },
    storage: {
      local: {
        get: async (keys: string[]) => Object.fromEntries(keys.filter((k) => k in stored).map((k) => [k, stored[k]])),
        set: async (items: Record<string, unknown>) => void Object.assign(stored, items),
        remove: async () => undefined,
      },
    },
  })
  const { registerSettingsRoutes } = await import('./settings-routes')
  registerSettingsRoutes()
})

afterEach(() => vi.unstubAllGlobals())

async function ask(sender: { tab?: unknown } = { tab: { id: 1 } }) {
  const reply = vi.fn()
  const keepOpen = listener({ kind: 'settings/auto-redact' }, sender, reply)
  if (keepOpen) await vi.waitFor(() => expect(reply).toHaveBeenCalled())
  return { reply, keepOpen }
}

describe('settings/auto-redact route', () => {
  test('answers false by default', async () => {
    const { reply } = await ask()
    expect(reply).toHaveBeenCalledWith({ ok: true, autoRedact: false })
  })

  test('answers true once the user has switched it on', async () => {
    stored['hotshot.settings'] = {
      defaultMode: 'region',
      defaultDestination: 'clipboard',
      retention: '7d',
      filenameTemplate: 'a',
      titleTemplate: 'b',
      autoContext: { url: true, title: true, viewport: true, devicePixelRatio: true, timestamp: true, userAgent: false },
      maxLoadRounds: 2,
      autoApplyRedactions: true,
      anonymousStats: false,
    }
    const { reply } = await ask()
    expect(reply).toHaveBeenCalledWith({ ok: true, autoRedact: true })
  })

  test('answers false for corrupt stored settings rather than guessing', async () => {
    stored['hotshot.settings'] = { autoApplyRedactions: true, retention: 'forever' }
    const { reply } = await ask()
    expect(reply).toHaveBeenCalledWith({ ok: true, autoRedact: false })
  })

  test('does not answer something that is not a tab', () => {
    const reply = vi.fn()
    expect(listener({ kind: 'settings/auto-redact' }, {}, reply)).toBeUndefined()
    expect(reply).not.toHaveBeenCalled()
  })

  test('ignores other messages', () => {
    expect(listener({ kind: 'other' }, { tab: {} }, vi.fn())).toBeUndefined()
  })
})
