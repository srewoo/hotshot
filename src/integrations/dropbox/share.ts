import { z } from 'zod'
import { err, isErr, ok, type Result } from '../../shared/result'
import type { ProviderError } from '../provider'
import { request } from '../http'
import { deleteDropboxFile } from './delete-file'
import { escapeApiArg } from './client'

/**
 * A temporary public link on Dropbox, no Hotshot backend involved.
 *
 * Flow (verified against dropbox/dropbox-api-spec, sharing.stone and
 * files.stone):
 *   1. `files/upload` (scope files.content.write) to an app-folder path.
 *   2. `sharing/create_shared_link_with_settings` (scope sharing.write) with NO
 *      custom settings: the default visibility is public, and Dropbox returns
 *      the existing link's metadata for `shared_link_already_exists` only when
 *      no custom settings were sent — another reason to send none.
 *   3. If a link already exists, `sharing/list_shared_links` (scope
 *      sharing.read) with `direct_only` reads it.
 *   4. The link is converted to a direct-view URL (`raw=1`).
 *
 * Expiry is by DELETING the file (see share-sweep), not by a link `expires`
 * setting: link expiry is not available on every plan, and a deleted file
 * leaves nothing behind either way.
 */

const API = 'https://api.dropboxapi.com/2'
const CONTENT = 'https://content.dropboxapi.com/2'
export const SHARE_FOLDER = '/Hotshot shares'
export const DROPBOX_SHARE_TTL_MS = 3 * 24 * 60 * 60 * 1000

export interface DropboxShare {
  readonly url: string
  /** The path Dropbox actually stored (after autorename); the delete target. */
  readonly path: string
  readonly expiresAt: number
}

const uploadSchema = z.object({ path_display: z.string().min(1) })
const linkSchema = z.object({ url: z.string().url() })
const listSchema = z.object({ links: z.array(linkSchema) })

const NETWORK = 'Could not reach Dropbox. Check your connection and try again.'

function messageFor(status: number): string {
  switch (status) {
    case 401: return 'Dropbox rejected the token. Check the access token in Settings.'
    case 403: return 'This Dropbox token is not allowed to do that.'
    case 409: return 'Dropbox could not complete the share.'
    case 413: return 'Dropbox rejected the image as too large.'
    case 429: return 'Dropbox is rate-limiting this token. Wait a moment and retry.'
    default: return `Dropbox returned an unexpected status ${status}.`
  }
}

/** A token created before sharing existed lacks the scope; say which one. */
function withScopeHint(error: ProviderError): ProviderError {
  const match = /missing_scope[^]*?"required_scope":\s*"([\w.]+)"/.exec(error.detail ?? '')
  if (error.status !== 401 || !match) return error
  return {
    ...error,
    message:
      `This Dropbox token is missing the ${match[1]} scope. Enable files.content.write and ` +
      'sharing.write on the app, generate a new token, and reconnect Dropbox in Settings.',
  }
}

/** `?dl=0` opens Dropbox's preview page; `raw=1` serves the image itself. */
export function toDirectViewUrl(shareUrl: string): Result<string, ProviderError> {
  try {
    const url = new URL(shareUrl)
    const host = url.hostname
    if (url.protocol !== 'https:' || !(host === 'dropbox.com' || host.endsWith('.dropbox.com'))) {
      throw new Error('not a dropbox link')
    }
    url.searchParams.delete('dl')
    url.searchParams.set('raw', '1')
    return ok(url.toString())
  } catch {
    return err({ kind: 'schema', message: 'Dropbox returned a link that is not on dropbox.com.' })
  }
}

type Fetch = typeof globalThis.fetch

async function rpc(token: string, route: string, body: unknown, fetchImpl: Fetch) {
  return await request(
    fetchImpl,
    `${API}/${route}`,
    {
      method: 'POST',
      headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    },
    messageFor,
    NETWORK,
  )
}

async function existingLink(token: string, path: string, fetchImpl: Fetch): Promise<Result<string, ProviderError>> {
  const listed = await rpc(token, 'sharing/list_shared_links', { path, direct_only: true }, fetchImpl)
  if (isErr(listed)) return err(withScopeHint(listed.error))
  const parsed = listSchema.safeParse(await listed.value.json())
  const first = parsed.success ? parsed.data.links[0] : undefined
  if (!first) {
    return err({ kind: 'schema', message: 'Dropbox says a link exists but did not return it.' })
  }
  return ok(first.url)
}

async function linkFor(token: string, path: string, fetchImpl: Fetch): Promise<Result<string, ProviderError>> {
  const created = await rpc(token, 'sharing/create_shared_link_with_settings', { path }, fetchImpl)
  if (!isErr(created)) {
    const parsed = linkSchema.safeParse(await created.value.json())
    if (!parsed.success) return err({ kind: 'schema', message: 'Dropbox replied in an unrecognised shape.' })
    return ok(parsed.data.url)
  }
  if (created.error.status === 409 && /shared_link_already_exists/.test(created.error.detail ?? '')) {
    return await existingLink(token, path, fetchImpl)
  }
  return err(withScopeHint(created.error))
}

export async function createDropboxShare(
  token: string,
  blob: Blob,
  filename: string,
  now: number,
  fetchImpl: Fetch,
): Promise<Result<DropboxShare, ProviderError>> {
  const uploaded = await request(
    fetchImpl,
    `${CONTENT}/files/upload`,
    {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${token}`,
        'Content-Type': 'application/octet-stream',
        'Dropbox-API-Arg': escapeApiArg(
          JSON.stringify({ path: `${SHARE_FOLDER}/${filename}`, mode: 'add', autorename: true, mute: true }),
        ),
      },
      body: blob,
    },
    messageFor,
    NETWORK,
  )
  if (isErr(uploaded)) return err(withScopeHint(uploaded.error))

  const stored = uploadSchema.safeParse(await uploaded.value.json())
  if (!stored.success) {
    return err({ kind: 'schema', message: 'Dropbox accepted the upload but replied in an unrecognised shape.' })
  }
  const path = stored.data.path_display

  const link = await linkFor(token, path, fetchImpl)
  const direct = isErr(link) ? link : toDirectViewUrl(link.value)
  if (isErr(direct)) {
    // The file is uploaded but nobody can reach it: remove it rather than
    // leave an orphan with no expiry record.
    await deleteDropboxFile(token, path, fetchImpl)
    return direct
  }
  return ok({ url: direct.value, path, expiresAt: now + DROPBOX_SHARE_TTL_MS })
}
