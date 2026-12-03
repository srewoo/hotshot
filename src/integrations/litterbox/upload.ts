import { z } from 'zod'
import { err, ok, type Result } from '../../shared/result'
import type { ProviderError } from '../provider'
import { request } from '../http'

/**
 * Litterbox, catbox.moe's anonymous temporary host.
 *
 * API (docs page "API - Litterbox - Catbox", https://litterbox.catbox.moe/tools.php):
 * `POST https://litterbox.catbox.moe/resources/internals/api.php`, multipart
 * `reqtype=fileupload`, `time=1h|12h|24h|72h`, `fileToUpload=<file>`; the
 * response body is the file URL as plain text. No account, no delete.
 *
 * This is the one path where a capture leaves the machine for a host Hotshot
 * did not choose on the user's behalf, so the response is validated hard: it
 * must be an https URL on the expected host before the UI shows it. A
 * rate-limit or error page from the host is text too, and must never be
 * presented as a link.
 */

export const LITTERBOX_ENDPOINT = 'https://litterbox.catbox.moe/resources/internals/api.php'
export const LITTERBOX_ORIGIN = 'https://litterbox.catbox.moe/*'
export const LITTERBOX_TTL_MS = 72 * 60 * 60 * 1000

const ALLOWED_HOSTS: readonly string[] = ['litter.catbox.moe', 'litterbox.catbox.moe']

export const litterboxUrlSchema = z
  .string()
  .trim()
  .url()
  .refine((value) => {
    // Refinements run even when `.url()` failed, so parsing must not throw.
    try {
      const url = new URL(value)
      return url.protocol === 'https:' && ALLOWED_HOSTS.includes(url.hostname) && url.username === ''
    } catch {
      return false
    }
  }, 'Not an https URL on the Litterbox host.')

export interface LitterboxUpload {
  readonly url: string
  readonly expiresAt: number
}

const messageFor = (status: number): string =>
  status === 413
    ? 'Litterbox rejected the image as too large.'
    : `Litterbox returned an unexpected status ${status}.`

export async function uploadToLitterbox(
  blob: Blob,
  filename: string,
  now: number,
  fetchImpl: typeof globalThis.fetch,
): Promise<Result<LitterboxUpload, ProviderError>> {
  const form = new FormData()
  form.append('reqtype', 'fileupload')
  form.append('time', '72h')
  form.append('fileToUpload', blob, filename)

  const response = await request(
    fetchImpl,
    LITTERBOX_ENDPOINT,
    { method: 'POST', body: form },
    messageFor,
    'Could not reach Litterbox. Check your connection and try again.',
  )
  if (!response.ok) return response

  const parsed = litterboxUrlSchema.safeParse(await response.value.text())
  if (!parsed.success) {
    return err({
      kind: 'schema',
      // The body is deliberately not echoed: it is untrusted text from a
      // third-party host.
      message: 'Litterbox did not return a valid link, so nothing was shared.',
    })
  }
  return ok({ url: parsed.data, expiresAt: now + LITTERBOX_TTL_MS })
}
