import { describe, expect, test, vi } from 'vitest'
import { createShare, type CreateShareDeps } from './create-share'
import { createShareRepo } from './share-repo'
import { ANONYMOUS_WARNING } from './copy'
import { stubFetch, type StubReply } from './stub-fetch'
import type { StorageArea } from '../storage/token-repo'

const NOW = 2_000_000_000_000
const png = new Blob([new Uint8Array([1])], { type: 'image/png' })

function area(): StorageArea {
  const data: Record<string, unknown> = {}
  return {
    get: async (keys) => Object.fromEntries(keys.filter((k) => k in data).map((k) => [k, data[k]])),
    set: async (items) => void Object.assign(data, items),
    remove: async () => undefined,
  }
}

function setup(replies: StubReply[], over: Partial<CreateShareDeps> = {}) {
  const { fetch, calls } = stubFetch(replies)
  const repo = createShareRepo(area())
  const deps: CreateShareDeps = {
    repo,
    now: () => NOW,
    fetch,
    dropboxToken: async () => 'sl.TOKEN',
    anonymousPermitted: async () => true,
    anonymousAcknowledged: async () => true,
    acknowledgeAnonymous: vi.fn(async () => undefined),
    schedule: vi.fn(async () => undefined),
    ...over,
  }
  return { deps, repo, calls }
}

describe('dropbox share', () => {
  const dropboxReplies: StubReply[] = [
    { json: { path_display: '/Hotshot shares/a.png' } },
    { json: { url: 'https://www.dropbox.com/scl/fi/x/a.png?dl=0' } },
  ]

  test('records {path, expiresAt}, schedules the alarm, and keeps history', async () => {
    const { deps, repo } = setup(dropboxReplies)
    const out = await createShare('dropbox', png, 'a.png', false, deps)

    expect(out.ok).toBe(true)
    const pending = await repo.pending()
    expect(pending).toEqual([{ path: '/Hotshot shares/a.png', expiresAt: NOW + 3 * 86_400_000, attempts: 0 }])
    expect(deps.schedule).toHaveBeenCalledWith(NOW + 3 * 86_400_000)
    expect((await repo.history(NOW))[0]?.provider).toBe('dropbox')
  })

  test('is refused plainly when Dropbox is not connected', async () => {
    const { deps, calls } = setup(dropboxReplies, { dropboxToken: async () => null })
    const out = await createShare('dropbox', png, 'a.png', false, deps)

    expect(!out.ok && out.kind).toBe('not-connected')
    expect(calls).toHaveLength(0)
  })

  test('offline: queued locally, nothing recorded, nothing scheduled (FR-33)', async () => {
    const { deps, repo } = setup([{ reject: true }])
    const out = await createShare('dropbox', png, 'a.png', false, deps)

    expect(!out.ok && out.queued).toBe(true)
    expect(!out.ok && out.message).toMatch(/Queued locally/)
    expect(await repo.pending()).toEqual([])
    expect(deps.schedule).not.toHaveBeenCalled()
  })
})

describe('anonymous share', () => {
  const ok = [{ text: 'https://litter.catbox.moe/z.png' }]

  test('refuses without the host permission, before any request', async () => {
    const { deps, calls } = setup(ok, { anonymousPermitted: async () => false })
    const out = await createShare('litterbox', png, 'a.png', true, deps)

    expect(!out.ok && out.kind).toBe('permission')
    expect(calls).toHaveLength(0)
  })

  test('the first upload needs an explicit confirmation, enforced in the worker', async () => {
    const { deps, calls } = setup(ok, { anonymousAcknowledged: async () => false })
    const out = await createShare('litterbox', png, 'a.png', false, deps)

    expect(!out.ok && out.kind).toBe('needs-confirmation')
    expect(!out.ok && out.message).toBe(ANONYMOUS_WARNING)
    expect(calls).toHaveLength(0)
  })

  test('a confirmed first upload proceeds and remembers the acknowledgement', async () => {
    const { deps, repo } = setup(ok, { anonymousAcknowledged: async () => false })
    const out = await createShare('litterbox', png, 'a.png', true, deps)

    expect(out.ok && out.url).toBe('https://litter.catbox.moe/z.png')
    expect(deps.acknowledgeAnonymous).toHaveBeenCalledOnce()
    // Litterbox cannot be deleted early, so no delete record is created.
    expect(await repo.pending()).toEqual([])
    expect((await repo.history(NOW))[0]?.expiresAt).toBe(NOW + 72 * 3_600_000)
  })

  test('later uploads need no confirmation', async () => {
    const { deps } = setup(ok)
    expect((await createShare('litterbox', png, 'a.png', false, deps)).ok).toBe(true)
    expect(deps.acknowledgeAnonymous).not.toHaveBeenCalled()
  })

  test('a non-url reply is never shown as a link and does not acknowledge', async () => {
    const { deps } = setup([{ text: 'Error: blocked' }], { anonymousAcknowledged: async () => false })
    const out = await createShare('litterbox', png, 'a.png', true, deps)

    expect(!out.ok && out.kind).toBe('schema')
    expect(deps.acknowledgeAnonymous).not.toHaveBeenCalled()
  })
})
