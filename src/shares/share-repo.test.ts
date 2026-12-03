import { describe, expect, test } from 'vitest'
import { createShareRepo, SHARE_HISTORY_LIMIT } from './share-repo'
import type { StorageArea } from '../storage/token-repo'

function area(initial: Record<string, unknown> = {}): StorageArea {
  const data = { ...initial }
  return {
    get: async (keys) => Object.fromEntries(keys.filter((k) => k in data).map((k) => [k, data[k]])),
    set: async (items) => void Object.assign(data, items),
    remove: async (keys) => void keys.forEach((k) => delete data[k]),
  }
}

const entry = (n: number, expiresAt: number) => ({
  url: `https://litter.catbox.moe/${n}.png`,
  provider: 'litterbox' as const,
  expiresAt,
  createdAt: n,
})

describe('share repo', () => {
  test('persists {path, expiresAt} for pending deletes', async () => {
    const repo = createShareRepo(area())
    await repo.addPending({ path: '/a', expiresAt: 10, attempts: 0 })
    expect(await repo.pending()).toEqual([{ path: '/a', expiresAt: 10, attempts: 0 }])
  })

  test('drops malformed stored rows instead of trusting them', async () => {
    const repo = createShareRepo(area({ 'hotshot.shares.pending': [{ nope: 1 }, { path: '/ok', expiresAt: 3 }, 'x'] }))
    expect((await repo.pending()).map((r) => r.path)).toEqual(['/ok'])
  })

  test('history hides expired links, newest first, and is capped', async () => {
    const repo = createShareRepo(area())
    for (let n = 1; n <= SHARE_HISTORY_LIMIT + 5; n++) await repo.addHistory(entry(n, 1_000_000))
    const live = await repo.history(500)
    expect(live.length).toBe(SHARE_HISTORY_LIMIT)
    expect(live[0]?.createdAt).toBe(SHARE_HISTORY_LIMIT + 5)
    expect(await repo.history(2_000_000)).toEqual([])
  })
})
