import { isErr } from '../shared/result'
import { parseOcrRun, type OcrReply } from '../shared/messaging/ocr'
import { createOcrService, DEFAULT_IDLE_MS, ocrAssetUrls, tesseractFactory } from './ocr'

/**
 * The offscreen end of the OCR route (PRD FR-46).
 *
 * Accepts `ocr/run` from the service worker ONLY. A content script on a hostile
 * page can reach `runtime.sendMessage` too, and it would otherwise be able to
 * drive the recogniser directly, so the sender is checked rather than assumed:
 * the worker has this extension's id and no tab; a page has a tab.
 */

export function registerOcrRoute(): void {
  const service = createOcrService(tesseractFactory(ocrAssetUrls((path) => chrome.runtime.getURL(path))), {
    idleMs: DEFAULT_IDLE_MS,
  })

  chrome.runtime.onMessage.addListener((message: unknown, sender, sendResponse) => {
    if ((message as { kind?: unknown } | null)?.kind !== 'ocr/run') return undefined

    const reply = (value: OcrReply): void => sendResponse(value)

    if (sender.id !== chrome.runtime.id || sender.tab !== undefined) {
      reply({ ok: false, error: 'Text recognition accepts requests from the extension only.' })
      return undefined
    }

    const run = parseOcrRun(message)
    if (isErr(run)) {
      reply({ ok: false, error: `Invalid recognition request: ${run.error.issues.join('; ')}.` })
      return undefined
    }

    void service.run(run.value.dataUrl).then(
      (result) => reply({ ok: true, text: result.text, confidence: result.confidence }),
      (error: unknown) => {
        // The message names the failure; the image and its text are never logged.
        const detail = error instanceof Error ? error.message : String(error)
        console.error(`[Hotshot] text recognition failed: ${detail}`)
        reply({ ok: false, error: `Text recognition failed: ${detail}` })
      },
    )
    return true // keep the channel open for the async response
  })
}
