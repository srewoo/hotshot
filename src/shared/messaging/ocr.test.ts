import { describe, expect, test } from 'vitest'
import { isErr, isOk } from '../result'
import {
  OCR_MAX_DATA_URL_CHARS,
  ocrReplySchema,
  parseOcrReply,
  parseOcrRequest,
  parseOcrRun,
} from './ocr'
import { ocrRequestMessage, readOcrReply } from './ocr-reply'
import { AUTO_REDACT_QUERY, isAutoRedactQuery, readAutoRedactReply } from './auto-redact'

const PNG = 'data:image/png;base64,iVBORw0KGgo='

describe('OCR request / run validation (zod side)', () => {
  test('accepts a PNG data URL', () => {
    expect(isOk(parseOcrRequest({ kind: 'ocr/request', dataUrl: PNG }))).toBe(true)
    expect(isOk(parseOcrRun({ kind: 'ocr/run', dataUrl: PNG }))).toBe(true)
  })

  test.each([
    ['a remote URL', 'https://example.com/a.png'],
    ['a non-PNG data URL', 'data:text/html;base64,PGgxPg=='],
    ['a javascript URL', 'javascript:alert(1)'],
    ['a blob URL', 'blob:https://example.com/1234'],
    ['a data URL that is not base64', 'data:image/png,rawbytes'],
    ['an empty string', ''],
  ])('refuses %s — the route can never become a fetch of someone else\'s URL', (_n, dataUrl) => {
    const result = parseOcrRequest({ kind: 'ocr/request', dataUrl })
    expect(isErr(result)).toBe(true)
  })

  test('refuses an image over the size limit with a stated reason', () => {
    const result = parseOcrRequest({
      kind: 'ocr/request',
      dataUrl: 'data:image/png;base64,' + 'A'.repeat(OCR_MAX_DATA_URL_CHARS),
    })
    expect(isErr(result) && result.error.issues.join(' ')).toContain('too large')
  })

  test('is strict: unknown fields and the wrong kind are rejected', () => {
    expect(isErr(parseOcrRequest({ kind: 'ocr/request', dataUrl: PNG, extra: 1 }))).toBe(true)
    expect(isErr(parseOcrRequest({ kind: 'ocr/run', dataUrl: PNG }))).toBe(true)
    expect(isErr(parseOcrRun({ kind: 'ocr/request', dataUrl: PNG }))).toBe(true)
    expect(isErr(parseOcrRequest(null))).toBe(true)
    expect(isErr(parseOcrRequest('ocr/request'))).toBe(true)
  })
})

describe('OCR reply', () => {
  test('accepts success and failure shapes', () => {
    expect(isOk(parseOcrReply({ ok: true, text: 'hi', confidence: 88 }))).toBe(true)
    expect(isOk(parseOcrReply({ ok: false, error: 'nope' }))).toBe(true)
  })

  test.each([
    { ok: true, text: 'hi', confidence: 101 },
    { ok: true, text: 'hi', confidence: -1 },
    { ok: true, text: 5, confidence: 50 },
    { ok: true, text: 'hi' },
    { ok: false, error: '' },
    { ok: 'yes', text: 'hi', confidence: 5 },
  ])('rejects %j', (raw) => expect(isErr(parseOcrReply(raw))).toBe(true))
})

/**
 * The content script validates by hand (no zod in an injected chunk), so the
 * hand-written reader and the schema are checked to agree on the same inputs.
 */
describe('content-script reader agrees with the schema', () => {
  const cases: unknown[] = [
    { ok: true, text: 'hello', confidence: 0 },
    { ok: true, text: '', confidence: 100 },
    { ok: true, text: 'hi', confidence: 100.5 },
    { ok: true, text: 'hi', confidence: Number.NaN },
    { ok: true, text: 1, confidence: 5 },
    { ok: false, error: 'boom' },
    { ok: false, error: '' },
    { ok: false },
    { ok: 1 },
    null,
    undefined,
    'text',
    [],
  ]

  test.each(cases.map((c) => [JSON.stringify(c) ?? 'undefined', c] as const))('%s', (_label, raw) => {
    const hand = readOcrReply(raw)
    const schema = ocrReplySchema.safeParse(raw)
    // The reader is deliberately more forgiving of an `ok:false` with no
    // reason (it supplies one); everywhere else the verdicts must match.
    if (typeof raw === 'object' && raw !== null && (raw as { ok?: unknown }).ok === false) {
      expect(isErr(hand)).toBe(true)
    } else {
      expect(isOk(hand)).toBe(schema.success)
    }
  })

  test('surfaces the worker\'s own failure reason verbatim', () => {
    const result = readOcrReply({ ok: false, error: 'Text recognition did not finish within 120 s.' })
    expect(isErr(result) && result.error.issues).toEqual([
      'Text recognition did not finish within 120 s.',
    ])
  })

  test('builds the request stub the worker\'s schema accepts', () => {
    expect(isOk(parseOcrRequest(ocrRequestMessage(PNG)))).toBe(true)
  })
})

describe('auto-redact query', () => {
  test('the query round-trips through its own recogniser', () => {
    expect(isAutoRedactQuery(AUTO_REDACT_QUERY)).toBe(true)
    expect(isAutoRedactQuery({ kind: 'something/else' })).toBe(false)
    expect(isAutoRedactQuery(null)).toBe(false)
  })

  test('only an explicit true turns the setting on', () => {
    expect(readAutoRedactReply({ ok: true, autoRedact: true })).toBe(true)
    for (const raw of [
      { ok: true, autoRedact: 'true' },
      { ok: true, autoRedact: 1 },
      { ok: true },
      { ok: false, autoRedact: true },
      {},
      null,
      undefined,
      'true',
    ]) {
      expect(readAutoRedactReply(raw), JSON.stringify(raw)).toBe(false)
    }
  })
})
