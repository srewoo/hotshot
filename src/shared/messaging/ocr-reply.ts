import { err, ok, type Result } from '../result'
import type { ProtocolError } from './protocol'

/**
 * The content script's half of the OCR route (PRD FR-46).
 *
 * The request STUB and the reply check, and nothing else: this file is the
 * only OCR code allowed into `editor.js`. Everything that recognises text
 * lives behind the offscreen document.
 *
 * VALIDATED BY HAND, as `backdrop.ts` is and for the same reason — zod would
 * cost tens of KB in an injected chunk to check two fields. The schema these
 * mirror is `ocr.ts`; `ocr-reply.test.ts` asserts the two agree.
 */

export interface OcrText {
  readonly text: string
  readonly confidence: number
}

export function ocrRequestMessage(dataUrl: string): { kind: 'ocr/request'; dataUrl: string } {
  return { kind: 'ocr/request', dataUrl }
}

const isRecord = (v: unknown): v is Record<string, unknown> =>
  typeof v === 'object' && v !== null && !Array.isArray(v)

export function readOcrReply(raw: unknown): Result<OcrText, ProtocolError> {
  if (!isRecord(raw)) {
    return err({ issues: ['no answer from the text-recognition service'] })
  }

  // The worker's own reason is surfaced as written, never replaced.
  if (raw['ok'] === false) {
    const reason = typeof raw['error'] === 'string' && raw['error'].length > 0 ? raw['error'] : null
    return err({ issues: [reason ?? 'text recognition failed without a stated reason'] })
  }

  const text = raw['text']
  const confidence = raw['confidence']
  const issues: string[] = []
  if (raw['ok'] !== true) issues.push('ok: expected true')
  if (typeof text !== 'string') issues.push('text: expected a string')
  if (typeof confidence !== 'number' || !(confidence >= 0 && confidence <= 100)) {
    issues.push('confidence: expected a number from 0 to 100')
  }
  if (issues.length > 0) return err({ issues })

  return ok({ text: text as string, confidence: confidence as number })
}
