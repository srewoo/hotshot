import { describe, expect, test } from 'vitest'
import { createDropboxShare, toDirectViewUrl, DROPBOX_SHARE_TTL_MS } from './share'
import { deleteDropboxFile } from './delete-file'
import { isErr, isOk } from '../../shared/result'
import { stubFetch } from '../../shares/stub-fetch'

const png = new Blob([new Uint8Array([1, 2, 3])], { type: 'image/png' })
const TOKEN = 'sl.SECRETTOKEN'
const NOW = 1_800_000_000_000
const SHARE = 'https://www.dropbox.com/scl/fi/abc/hotshot.png?rlkey=k&dl=0'

const uploaded = { json: { path_display: '/Hotshot shares/hotshot (1).png' } }

describe('createDropboxShare', () => {
  test('uploads, creates a public link, and returns a direct-view url with expiry', async () => {
    const { fetch, calls } = stubFetch([uploaded, { json: { url: SHARE } }])
    const result = await createDropboxShare(TOKEN, png, 'hotshot.png', NOW, fetch)

    expect(isOk(result)).toBe(true)
    if (!isOk(result)) return
    expect(result.value.url).toContain('raw=1')
    expect(result.value.url).not.toContain('dl=0')
    // The path Dropbox stored (after autorename) is the delete target.
    expect(result.value.path).toBe('/Hotshot shares/hotshot (1).png')
    expect(result.value.expiresAt).toBe(NOW + DROPBOX_SHARE_TTL_MS)

    expect(calls[0]?.url).toBe('https://content.dropboxapi.com/2/files/upload')
    expect(calls[1]?.url).toBe('https://api.dropboxapi.com/2/sharing/create_shared_link_with_settings')
    // No custom settings: Dropbox's default is public, and only then does it
    // return an existing link's metadata.
    expect(JSON.parse(String(calls[1]?.init.body))).toEqual({ path: '/Hotshot shares/hotshot (1).png' })
  })

  test('reads the existing link when one already exists', async () => {
    const { fetch, calls } = stubFetch([
      uploaded,
      { status: 409, json: { error_summary: 'shared_link_already_exists/..', error: { '.tag': 'shared_link_already_exists' } } },
      { json: { links: [{ url: SHARE }] } },
    ])
    const result = await createDropboxShare(TOKEN, png, 'hotshot.png', NOW, fetch)

    expect(isOk(result) && result.value.url).toContain('raw=1')
    expect(calls[2]?.url).toBe('https://api.dropboxapi.com/2/sharing/list_shared_links')
    expect(JSON.parse(String(calls[2]?.init.body))).toEqual({
      path: '/Hotshot shares/hotshot (1).png',
      direct_only: true,
    })
  })

  test('says which scope is missing, and removes the orphan upload', async () => {
    const { fetch, calls } = stubFetch([
      uploaded,
      { status: 401, json: { error_summary: 'missing_scope/', error: { '.tag': 'missing_scope', required_scope: 'sharing.write' } } },
      { json: {} },
    ])
    const result = await createDropboxShare(TOKEN, png, 'hotshot.png', NOW, fetch)

    expect(isErr(result) && result.error.message).toContain('sharing.write')
    expect(calls[2]?.url).toBe('https://api.dropboxapi.com/2/files/delete_v2')
  })

  test('refuses a link that is not on dropbox.com and cleans up', async () => {
    const { fetch, calls } = stubFetch([uploaded, { json: { url: 'https://evil.example/x' } }, { json: {} }])
    const result = await createDropboxShare(TOKEN, png, 'hotshot.png', NOW, fetch)

    expect(isErr(result) && result.error.kind).toBe('schema')
    expect(calls[2]?.url).toContain('delete_v2')
  })

  test('a dropped connection is a network error that never leaks the token', async () => {
    const { fetch } = stubFetch([{ reject: true }])
    const result = await createDropboxShare(TOKEN, png, 'hotshot.png', NOW, fetch)

    expect(isErr(result) && result.error.kind).toBe('network')
    expect(JSON.stringify(result)).not.toContain('SECRET')
  })

  test('an unrecognised upload reply is a schema error, not a crash', async () => {
    const { fetch } = stubFetch([{ json: { nope: 1 } }])
    const result = await createDropboxShare(TOKEN, png, 'hotshot.png', NOW, fetch)
    expect(isErr(result) && result.error.kind).toBe('schema')
  })
})

describe('toDirectViewUrl', () => {
  test('swaps dl=0 for raw=1 and keeps the key', () => {
    const result = toDirectViewUrl(SHARE)
    expect(isOk(result) && result.value).toBe(
      'https://www.dropbox.com/scl/fi/abc/hotshot.png?rlkey=k&raw=1',
    )
  })

  test('rejects http and lookalike hosts', () => {
    expect(isErr(toDirectViewUrl('http://www.dropbox.com/x'))).toBe(true)
    expect(isErr(toDirectViewUrl('https://dropbox.com.evil.example/x'))).toBe(true)
  })
})

describe('deleteDropboxFile', () => {
  test('deletes via delete_v2', async () => {
    const { fetch, calls } = stubFetch([{ json: {} }])
    const result = await deleteDropboxFile(TOKEN, '/Hotshot shares/a.png', fetch)

    expect(isOk(result) && result.value).toBe('deleted')
    expect(calls[0]?.url).toBe('https://api.dropboxapi.com/2/files/delete_v2')
    expect(JSON.parse(String(calls[0]?.init.body))).toEqual({ path: '/Hotshot shares/a.png' })
  })

  test('a file already gone counts as done', async () => {
    const { fetch } = stubFetch([{ status: 409, json: { error_summary: 'path_lookup/not_found/..' } }])
    const result = await deleteDropboxFile(TOKEN, '/x', fetch)
    expect(isOk(result) && result.value).toBe('already-gone')
  })

  test('other failures are reported so the record is retried', async () => {
    const { fetch } = stubFetch([{ status: 401, json: {} }])
    expect(isErr(await deleteDropboxFile(TOKEN, '/x', fetch))).toBe(true)
  })
})
