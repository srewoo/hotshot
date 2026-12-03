import {
  browserTextClipboard,
  writeTextToClipboard,
  type TextClipboardTarget,
} from '../clipboard'
import { ocrRequestMessage, readOcrReply, type OcrText } from '../../shared/messaging/ocr-reply'
import { isErr, type Result } from '../../shared/result'
import type { ProtocolError } from '../../shared/messaging/protocol'
import type { CssRect } from '../../shared/geometry/device-rect'
import { HOTSHOT_HOST_ATTRIBUTE } from '../overlay/element-chain'
import { extractPageText, type PageText } from '../suggest/page-text'
import { isSufficientText } from '../suggest/order-fragments'
import type { CaptureView } from '../suggest/rect-map'
import { blobToDataUrl, canvasToBlob } from './editor-commit'
import type { Toast } from './toast'

/**
 * Copy text from a capture (PRD FR-46), in two tiers.
 *
 *   1. PAGE TEXT — the DOM's own text inside the captured rectangle. Instant,
 *      exact, nothing processed.
 *   2. OCR — Tesseract, run locally in the offscreen document, when the page
 *      has no text there (a canvas, an image, a PDF viewer) or the user asks.
 *
 * Both write to the clipboard from here, in the content script, with the page
 * focused (FR-42's rule), and the toast says which tier produced the text.
 * Neither logs the text: it is the user's page.
 */

/** Past this the recogniser would run for minutes; ask for a smaller region. */
export const OCR_MAX_PIXELS = 16_000_000

export interface TextToolsDeps {
  readonly canvas: HTMLCanvasElement
  /** Null for full-page stitches, which the DOM cannot be mapped onto. */
  readonly capture: CaptureView | null
  /** Capture-px boxes the user has redacted; their text is never copied. */
  readonly redacted: () => readonly CssRect[]
  readonly toast: Toast
  readonly clipboard?: TextClipboardTarget
  /** Replaceable in tests; production sends to the worker. */
  readonly recognise?: (dataUrl: string) => Promise<Result<OcrText, ProtocolError>>
  /** The canvas as a PNG data URL. Replaceable because happy-dom cannot encode. */
  readonly snapshot?: () => Promise<string>
  /** Replaceable in tests, which have no layout engine. */
  readonly extract?: (view: CaptureView, redacted: readonly CssRect[]) => PageText
}

export interface TextTools {
  /** Tier 1, falling back to tier 2 when the page has no text here. */
  copyPageText(): Promise<void>
  /** Tier 2 on demand: OCR the pixels as they now appear (redactions included). */
  ocrPixels(): Promise<void>
}

async function sendToWorker(dataUrl: string): Promise<Result<OcrText, ProtocolError>> {
  try {
    return readOcrReply(await chrome.runtime.sendMessage(ocrRequestMessage(dataUrl)))
  } catch (error: unknown) {
    return readOcrReply({
      ok: false,
      error: error instanceof Error ? error.message : 'Hotshot could not be reached.',
    })
  }
}

export function createTextTools(deps: TextToolsDeps): TextTools {
  const clipboard = deps.clipboard ?? browserTextClipboard()
  const recognise = deps.recognise ?? sendToWorker
  const snapshot =
    deps.snapshot ?? (async () => blobToDataUrl(await canvasToBlob(deps.canvas)))
  const extract =
    deps.extract ??
    ((view, redacted) =>
      extractPageText(document, view, { ownAttribute: HOTSHOT_HOST_ATTRIBUTE, redacted }))
  let busy = false

  async function copy(text: string, success: string): Promise<void> {
    const written = await writeTextToClipboard(text, clipboard)
    if (isErr(written)) {
      deps.toast.show(written.error.detail, 'error')
      return
    }
    deps.toast.show(success, 'ok')
  }

  async function ocrPixels(): Promise<void> {
    if (busy) return
    if (deps.canvas.width * deps.canvas.height > OCR_MAX_PIXELS) {
      deps.toast.show('That selection is too large to read as text. Select a smaller region.', 'error')
      return
    }
    busy = true
    try {
      deps.toast.show('Reading text from the pixels, on this machine… the first run loads the model.', 'info', 120_000)
      const result = await recognise(await snapshot())
      if (isErr(result)) {
        deps.toast.show(`Could not read the pixels: ${result.error.issues.join('; ')}`, 'error')
        return
      }
      const text = result.value.text.trim()
      if (text.length === 0) {
        deps.toast.show('No text was recognised in the pixels.', 'info')
        return
      }
      await copy(text, `Copied ${text.length} characters via OCR (${Math.round(result.value.confidence)}% confidence).`)
    } catch (error: unknown) {
      deps.toast.show(
        `Could not read the pixels: ${error instanceof Error ? error.message : String(error)}`,
        'error',
      )
    } finally {
      busy = false
    }
  }

  async function copyPageText(): Promise<void> {
    if (!deps.capture) {
      deps.toast.show('Full-page captures have no single page position — reading the pixels instead.', 'info')
      return ocrPixels()
    }
    const page = extract(deps.capture, deps.redacted())
    if (!isSufficientText(page.text)) {
      deps.toast.show('No page text here — reading the pixels instead.', 'info')
      return ocrPixels()
    }
    const note = page.stop === 'complete' ? '' : ' (large page: some text may be missing)'
    await copy(page.text, `Copied ${page.text.length} characters of page text${note}. Press W to OCR the pixels instead.`)
  }

  return { copyPageText, ocrPixels }
}
