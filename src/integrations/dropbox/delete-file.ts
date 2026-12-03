import { err, ok, type Result } from '../../shared/result'
import type { ProviderError } from '../provider'
import { request } from '../http'

/**
 * `files/delete_v2` (scope `files.content.write`), used to expire a share.
 *
 * A path that is already gone counts as DONE: Dropbox answers 409 with a
 * `path_lookup/not_found` summary, and the user having deleted the file by
 * hand must not leave a record retrying forever.
 */

const API = 'https://api.dropboxapi.com/2'

const message = (status: number): string =>
  status === 401
    ? 'Dropbox rejected the token while deleting an expired share.'
    : `Dropbox could not delete the expired share (status ${status}).`

export async function deleteDropboxFile(
  token: string,
  path: string,
  fetchImpl: typeof globalThis.fetch,
): Promise<Result<'deleted' | 'already-gone', ProviderError>> {
  const response = await request(
    fetchImpl,
    `${API}/files/delete_v2`,
    {
      method: 'POST',
      headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ path }),
    },
    message,
    'Could not reach Dropbox to delete an expired share.',
  )
  if (response.ok) return ok('deleted')

  const { error } = response
  if (error.status === 409 && /not_found/.test(error.detail ?? '')) {
    return ok('already-gone')
  }
  return err(error)
}
