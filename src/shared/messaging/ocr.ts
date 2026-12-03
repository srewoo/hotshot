import { z } from 'zod'
import { err, ok, type Result } from '../result'
import type { ProtocolError } from './protocol'

/**
 * The OCR route's wire format (PRD FR-46, Architecture §4.1).
 *
 * Three hops, three trust levels:
 *
 *   content script ──ocr/request──▶ service worker ──ocr/run──▶ offscreen doc
 *
 * The content script runs on an arbitrary page, so its request is untrusted
 * input; the worker re-validates it and only then forwards a run request the
 * offscreen document accepts from the worker alone. The image travels as a PNG
 * data URL — `runtime.sendMessage` serialises through JSON, so a Blob or
 * ArrayBuffer would arrive empty — and a data URL cannot name a remote host,
 * so no hop can be turned into a fetch of someone else's URL.
 *
 * zod lives here, not in the content script: this module is imported by the
 * worker and the offscreen page only. The content script's own half is
 * `ocr-reply.ts`, validated by hand for the budget reason documented there.
 */

/** Roughly 36 MB of PNG. Larger is refused at the first hop, before any work. */
export const OCR_MAX_DATA_URL_CHARS = 48_000_000

const pngDataUrl = z
  .string()
  .max(OCR_MAX_DATA_URL_CHARS, { message: 'image is too large to recognise' })
  .regex(/^data:image\/png;base64,[A-Za-z0-9+/=]+$/, { message: 'image must be a PNG data URL' })

export const ocrRequestSchema = z
  .object({ kind: z.literal('ocr/request'), dataUrl: pngDataUrl })
  .strict()

export const ocrRunSchema = z.object({ kind: z.literal('ocr/run'), dataUrl: pngDataUrl }).strict()

export const ocrReplySchema = z.discriminatedUnion('ok', [
  z
    .object({
      ok: z.literal(true),
      text: z.string(),
      /** Tesseract's mean word confidence, 0–100. */
      confidence: z.number().min(0).max(100),
    })
    .strict(),
  z.object({ ok: z.literal(false), error: z.string().min(1) }).strict(),
])

export type OcrRequest = z.infer<typeof ocrRequestSchema>
export type OcrRun = z.infer<typeof ocrRunSchema>
export type OcrReply = z.infer<typeof ocrReplySchema>

function parseWith<S extends z.ZodTypeAny>(schema: S, raw: unknown): Result<z.infer<S>, ProtocolError> {
  const parsed = schema.safeParse(raw)
  if (parsed.success) return ok(parsed.data as z.infer<S>)
  return err({
    issues: parsed.error.issues.map((i) =>
      i.path.length > 0 ? `${i.path.join('.')}: ${i.message}` : i.message,
    ),
  })
}

export const parseOcrRequest = (raw: unknown): Result<OcrRequest, ProtocolError> =>
  parseWith(ocrRequestSchema, raw)

export const parseOcrRun = (raw: unknown): Result<OcrRun, ProtocolError> =>
  parseWith(ocrRunSchema, raw)

export const parseOcrReply = (raw: unknown): Result<OcrReply, ProtocolError> =>
  parseWith(ocrReplySchema, raw)
