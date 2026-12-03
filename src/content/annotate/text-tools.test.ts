// @vitest-environment happy-dom
import { beforeEach, describe, expect, test, vi } from 'vitest'
import { createTextTools, OCR_MAX_PIXELS, type TextToolsDeps } from './text-tools'
import { err, ok } from '../../shared/result'
import type { Toast } from './toast'

/**
 * The tier rules of FR-46: page text first, OCR when the page has none or the
 * user asks, and the toast always says which. The recogniser, the clipboard
 * and the DOM are doubles; what is asserted is the decision and the message.
 */

const capture = {
  crop: { x: 0, y: 0, width: 400, height: 200 },
  scale: { zoom: 1, dpr: 1 },
}

function setup(overrides: Partial<TextToolsDeps> = {}) {
  const shown: Array<{ message: string; tone: string | undefined }> = []
  const toast: Toast = {
    element: document.createElement('div'),
    show: (message, tone) => void shown.push({ message, tone }),
  }
  const writeText = vi.fn(async (_text: string) => undefined)
  const recognise = vi.fn(async (_url: string) => ok({ text: 'from pixels', confidence: 91.4 }))
  const canvas = Object.assign(document.createElement('canvas'), { width: 100, height: 50 })

  const tools = createTextTools({
    canvas,
    capture,
    redacted: () => [],
    toast,
    clipboard: { hasFocus: () => true, writeText },
    recognise,
    snapshot: async () => 'data:image/png;base64,AAAA',
    extract: () => ({ text: 'Invoice 4412 total 99.00', stop: 'complete' }),
    ...overrides,
  })
  return { tools, shown, writeText, recognise, canvas }
}

beforeEach(() => {
  document.body.innerHTML = ''
})

describe('copyPageText (tier 1)', () => {
  test('copies the page text and says it was page text, with the way to OCR instead', async () => {
    const { tools, shown, writeText, recognise } = setup()
    await tools.copyPageText()

    expect(writeText).toHaveBeenCalledWith('Invoice 4412 total 99.00')
    expect(recognise).not.toHaveBeenCalled()
    const last = shown.at(-1)
    expect(last?.message).toContain('page text')
    expect(last?.message).toContain('W')
    expect(last?.tone).toBe('ok')
  })

  test('passes the redacted boxes to the extractor so scrubbed text cannot be copied', async () => {
    const extract = vi.fn(() => ({ text: 'safe text here', stop: 'complete' as const }))
    const box = { x: 1, y: 2, width: 3, height: 4 }
    const { tools } = setup({ extract, redacted: () => [box] })
    await tools.copyPageText()
    expect(extract).toHaveBeenCalledWith(capture, [box])
  })

  test('falls back to OCR when the page has no text there, and says so', async () => {
    const { tools, shown, writeText, recognise } = setup({
      extract: () => ({ text: '', stop: 'complete' }),
    })
    await tools.copyPageText()

    expect(recognise).toHaveBeenCalledOnce()
    expect(writeText).toHaveBeenCalledWith('from pixels')
    expect(shown.some((s) => s.message.includes('No page text'))).toBe(true)
    expect(shown.at(-1)?.message).toContain('OCR')
  })

  test('treats a few stray characters as no text', async () => {
    const { tools, recognise } = setup({ extract: () => ({ text: 'OK', stop: 'complete' }) })
    await tools.copyPageText()
    expect(recognise).toHaveBeenCalledOnce()
  })

  test('a full-page capture goes straight to OCR — the DOM cannot be mapped onto a stitch', async () => {
    const extract = vi.fn()
    const { tools, recognise, shown } = setup({ capture: null, extract })
    await tools.copyPageText()

    expect(extract).not.toHaveBeenCalled()
    expect(recognise).toHaveBeenCalledOnce()
    expect(shown[0]?.message).toContain('Full-page')
  })

  test('flags a partial scan rather than implying the text is complete', async () => {
    const { tools, shown } = setup({
      extract: () => ({ text: 'Some real text', stop: 'time-budget' }),
    })
    await tools.copyPageText()
    expect(shown.at(-1)?.message).toContain('some text may be missing')
  })
})

describe('ocrPixels (tier 2)', () => {
  test('reads the pixels on request even when the page has text, and reports confidence', async () => {
    const { tools, shown, writeText, recognise } = setup()
    await tools.ocrPixels()

    expect(recognise).toHaveBeenCalledWith('data:image/png;base64,AAAA')
    expect(writeText).toHaveBeenCalledWith('from pixels')
    expect(shown.at(-1)?.message).toContain('OCR')
    expect(shown.at(-1)?.message).toContain('91%')
  })

  test('says when nothing was recognised and copies nothing', async () => {
    const { tools, shown, writeText } = setup({
      recognise: async () => ok({ text: '  \n ', confidence: 10 }),
    })
    await tools.ocrPixels()
    expect(writeText).not.toHaveBeenCalled()
    expect(shown.at(-1)?.message).toContain('No text was recognised')
  })

  test('surfaces the recogniser\'s own reason, as an error', async () => {
    const { tools, shown, writeText } = setup({
      recognise: async () => err({ issues: ['the model failed to load'] }),
    })
    await tools.ocrPixels()
    expect(writeText).not.toHaveBeenCalled()
    expect(shown.at(-1)).toEqual({
      message: 'Could not read the pixels: the model failed to load',
      tone: 'error',
    })
  })

  test('refuses an oversize selection before doing any work', async () => {
    const { tools, shown, recognise, canvas } = setup()
    canvas.width = Math.ceil(Math.sqrt(OCR_MAX_PIXELS)) + 1
    canvas.height = Math.ceil(Math.sqrt(OCR_MAX_PIXELS)) + 1
    await tools.ocrPixels()
    expect(recognise).not.toHaveBeenCalled()
    expect(shown.at(-1)?.tone).toBe('error')
  })

  test('ignores a second request while one is running', async () => {
    let release: () => void = () => undefined
    const gate = new Promise<void>((resolve) => (release = resolve))
    const recognise = vi.fn(async () => {
      await gate
      return ok({ text: 'done', confidence: 80 })
    })
    const { tools } = setup({ recognise })
    const first = tools.ocrPixels()
    await tools.ocrPixels()
    release()
    await first
    expect(recognise).toHaveBeenCalledOnce()
  })

  test('reports a clipboard refusal instead of claiming success', async () => {
    const { tools, shown } = setup({
      clipboard: { hasFocus: () => false, writeText: async () => undefined },
    })
    await tools.ocrPixels()
    expect(shown.at(-1)?.tone).toBe('error')
    expect(shown.at(-1)?.message).toContain('lost focus')
  })

  test('never puts the recognised text in a toast or the console', async () => {
    const spy = vi.spyOn(console, 'error').mockImplementation(() => undefined)
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined)
    const { tools, shown } = setup({
      recognise: async () => ok({ text: 'SECRET-ACCOUNT-4411', confidence: 90 }),
    })
    await tools.ocrPixels()
    expect(shown.every((s) => !s.message.includes('SECRET'))).toBe(true)
    expect(spy).not.toHaveBeenCalled()
    expect(warn).not.toHaveBeenCalled()
  })
})
