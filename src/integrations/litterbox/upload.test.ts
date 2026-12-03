import { describe, expect, test } from 'vitest'
import { litterboxUrlSchema, uploadToLitterbox, LITTERBOX_TTL_MS } from './upload'
import { isErr, isOk } from '../../shared/result'
import { stubFetch } from '../../shares/stub-fetch'

const png = new Blob([new Uint8Array([1, 2, 3])], { type: 'image/png' })
const NOW = 1_800_000_000_000

describe('uploadToLitterbox', () => {
  test('posts the documented multipart fields and returns the url with a 72h expiry', async () => {
    const { fetch, calls } = stubFetch([{ text: 'https://litter.catbox.moe/abc123.png\n' }])
    const result = await uploadToLitterbox(png, 'a.png', NOW, fetch)

    expect(isOk(result)).toBe(true)
    if (!isOk(result)) return
    expect(result.value.url).toBe('https://litter.catbox.moe/abc123.png')
    expect(result.value.expiresAt).toBe(NOW + LITTERBOX_TTL_MS)

    expect(calls[0]?.url).toBe('https://litterbox.catbox.moe/resources/internals/api.php')
    const form = calls[0]?.init.body as FormData
    expect(form.get('reqtype')).toBe('fileupload')
    expect(form.get('time')).toBe('72h')
    expect(form.get('fileToUpload')).toBeInstanceOf(Blob)
  })

  test.each([
    ['an error page', '<html>Rate limited</html>'],
    ['plain error text', 'Error: file too large'],
    ['http', 'http://litter.catbox.moe/a.png'],
    ['another host', 'https://evil.example/a.png'],
    ['a lookalike host', 'https://litter.catbox.moe.evil.example/a.png'],
    ['embedded credentials', 'https://user:pw@litter.catbox.moe/a.png'],
    ['empty', ''],
  ])('refuses %s instead of showing it as a link', async (_name, body) => {
    const { fetch } = stubFetch([{ text: body }])
    const result = await uploadToLitterbox(png, 'a.png', NOW, fetch)

    expect(isErr(result) && result.error.kind).toBe('schema')
    // The untrusted body is never echoed back to the user.
    expect(JSON.stringify(result)).not.toContain('Rate limited')
  })

  test('an http error status is reported', async () => {
    const { fetch } = stubFetch([{ status: 413, text: 'too big' }])
    const result = await uploadToLitterbox(png, 'a.png', NOW, fetch)
    expect(isErr(result) && result.error.kind).toBe('too-large')
  })

  test('offline is a network error', async () => {
    const { fetch } = stubFetch([{ reject: true }])
    const result = await uploadToLitterbox(png, 'a.png', NOW, fetch)
    expect(isErr(result) && result.error.kind).toBe('network')
  })
})

describe('litterboxUrlSchema', () => {
  test('trims whitespace around the body', () => {
    expect(litterboxUrlSchema.safeParse('  https://litter.catbox.moe/x.png \n').success).toBe(true)
  })
})
