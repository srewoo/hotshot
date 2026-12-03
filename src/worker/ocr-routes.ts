import { isErr } from '../shared/result'
import { parseOcrReply, parseOcrRequest, type OcrReply } from '../shared/messaging/ocr'
import { ensureOffscreen } from './offscreen'

/**
 * Serves the content script's request to recognise text in pixels (PRD FR-46).
 *
 * The worker is a broker and nothing more: it validates the request, makes
 * sure the offscreen document exists, forwards, and validates what comes back.
 * It never holds the image beyond the call and never logs it — the data URL
 * is the user's screen.
 */

/**
 * Generous because the FIRST run includes loading ~10 MB of WebAssembly and a
 * language model; a warm run takes a second or two.
 */
export const OCR_TIMEOUT_MS = 120_000

function failure(error: string): OcrReply {
  return { ok: false, error }
}

function withTimeout<T>(work: Promise<T>, ms: number): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const timer = setTimeout(
      () => reject(new Error(`Text recognition did not finish within ${Math.round(ms / 1000)} s.`)),
      ms,
    )
    work.then(
      (value) => {
        clearTimeout(timer)
        resolve(value)
      },
      (error: unknown) => {
        clearTimeout(timer)
        reject(error instanceof Error ? error : new Error(String(error)))
      },
    )
  })
}

/** Exported for the unit test; the listener below is the only production caller. */
export async function handleOcrRequest(
  raw: unknown,
  deps: {
    ensure: () => Promise<void>
    forward: (message: unknown) => Promise<unknown>
    timeoutMs?: number
  },
): Promise<OcrReply> {
  const request = parseOcrRequest(raw)
  if (isErr(request)) {
    return failure(`The image could not be recognised: ${request.error.issues.join('; ')}.`)
  }

  try {
    await deps.ensure()
    const answer = await withTimeout(
      deps.forward({ kind: 'ocr/run', dataUrl: request.value.dataUrl }),
      deps.timeoutMs ?? OCR_TIMEOUT_MS,
    )
    const reply = parseOcrReply(answer)
    if (isErr(reply)) {
      return failure(`Text recognition returned an unreadable answer: ${reply.error.issues.join('; ')}.`)
    }
    return reply.value
  } catch (error: unknown) {
    return failure(error instanceof Error ? error.message : 'Text recognition failed.')
  }
}

export function registerOcrRoutes(): void {
  chrome.runtime.onMessage.addListener((message: unknown, sender, sendResponse) => {
    if ((message as { kind?: unknown } | null)?.kind !== 'ocr/request') return undefined

    // Only something running in a tab asks for this; the worker's own
    // forwards and the offscreen document's replies never take this path.
    if (sender.tab === undefined) {
      sendResponse(failure('Text recognition can only be requested from a page.'))
      return undefined
    }

    void handleOcrRequest(message, {
      ensure: ensureOffscreen,
      forward: (forwarded) => chrome.runtime.sendMessage(forwarded),
    }).then(sendResponse)
    return true // keep the channel open for the async response
  })
}
