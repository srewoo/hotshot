import { afterEach, describe, expect, test, vi } from 'vitest'
import type { AnnotationCommand } from '../annotate/command-list'
import { queryAutoRedact, redactedRects } from './redacted-rects'

const mark = (tool: AnnotationCommand['tool'], points: AnnotationCommand['points']): AnnotationCommand => ({
  id: 'x',
  tool,
  color: '#000',
  weight: 2,
  points,
})

describe('redactedRects', () => {
  test('returns only redact commands, as normalised capture-px boxes', () => {
    expect(
      redactedRects([
        mark('redact', [
          { x: 50, y: 40 },
          { x: 10, y: 20 },
        ]),
        mark('arrow', [
          { x: 0, y: 0 },
          { x: 9, y: 9 },
        ]),
        mark('redact', [{ x: 1, y: 1 }]),
      ]),
    ).toEqual([{ x: 10, y: 20, width: 40, height: 20 }])
  })
})

describe('queryAutoRedact', () => {
  afterEach(() => vi.unstubAllGlobals())

  const stubChrome = (sendMessage: () => Promise<unknown>) =>
    vi.stubGlobal('chrome', { runtime: { sendMessage } })

  test('asks the worker and returns true only for an explicit yes', async () => {
    const send = vi.fn(async () => ({ ok: true, autoRedact: true }))
    stubChrome(send)
    expect(await queryAutoRedact()).toBe(true)
    expect(send).toHaveBeenCalledWith({ kind: 'settings/auto-redact' })
  })

  test('is OFF when the setting is off', async () => {
    stubChrome(async () => ({ ok: true, autoRedact: false }))
    expect(await queryAutoRedact()).toBe(false)
  })

  test('is OFF — and says why — when the worker cannot be reached', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined)
    stubChrome(async () => {
      throw new Error('Extension context invalidated.')
    })
    expect(await queryAutoRedact()).toBe(false)
    expect(warn).toHaveBeenCalledWith(expect.stringContaining('Extension context invalidated.'))
    warn.mockRestore()
  })

  test('is OFF for a malformed or missing reply', async () => {
    stubChrome(async () => undefined)
    expect(await queryAutoRedact()).toBe(false)
  })
})
