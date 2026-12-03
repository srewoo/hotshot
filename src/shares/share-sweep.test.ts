import { describe, expect, test, vi } from 'vitest'
import { sweepExpiredShares, type SweepDeps } from './share-sweep'
import { createShareRepo } from './share-repo'
import { MAX_ATTEMPTS, RETRY_DELAY_MS } from './expiry'
import { err, ok } from '../shared/result'
import type { StorageArea } from '../storage/token-repo'

const NOW = 5_000_000

function area(): StorageArea {
  const data: Record<string, unknown> = {}
  return {
    get: async (keys) => Object.fromEntries(keys.filter((k) => k in data).map((k) => [k, data[k]])),
    set: async (items) => void Object.assign(data, items),
    remove: async (keys) => void keys.forEach((k) => delete data[k]),
  }
}

async function setup(
  records: Array<{ path: string; expiresAt: number; attempts?: number }>,
  del?: SweepDeps['deleteFile'],
) {
  const repo = createShareRepo(area())
  for (const r of records) await repo.addPending({ attempts: 0, ...r })
  const schedule = vi.fn(async () => undefined)
  const warn = vi.fn()
  const deleteFile = vi.fn(del ?? (async () => ok('deleted' as const) as never))
  const deps: SweepDeps = { repo, now: () => NOW, deleteFile, schedule, warn }
  return { repo, schedule, warn, deleteFile, deps }
}

describe('sweepExpiredShares', () => {
  test('deletes due files, keeps future ones, and schedules the next alarm', async () => {
    const { deps, repo, deleteFile, schedule } = await setup([
      { path: '/old', expiresAt: NOW - 1 },
      { path: '/new', expiresAt: NOW + 10_000 },
    ])
    const report = await sweepExpiredShares(deps)

    expect(report).toEqual({ deleted: 1, failed: 0, abandoned: 0 })
    expect(deleteFile).toHaveBeenCalledTimes(1)
    expect(deleteFile).toHaveBeenCalledWith('/old')
    expect((await repo.pending()).map((r) => r.path)).toEqual(['/new'])
    expect(schedule).toHaveBeenCalledWith(NOW + 10_000)
  })

  test('catches up on a share that expired while the browser was closed', async () => {
    const { deps, repo } = await setup([{ path: '/overnight', expiresAt: NOW - 8 * 3_600_000 }])
    await sweepExpiredShares(deps)
    expect(await repo.pending()).toEqual([])
  })

  test('clears the alarm when nothing is left', async () => {
    const { deps, schedule } = await setup([{ path: '/old', expiresAt: NOW - 1 }])
    await sweepExpiredShares(deps)
    expect(schedule).toHaveBeenCalledWith(null)
  })

  test('a failed delete is kept, counted, and retried later rather than hammered', async () => {
    const { deps, repo, schedule } = await setup(
      [{ path: '/old', expiresAt: NOW - 1 }],
      async () => err({ kind: 'network' as const, message: 'offline' }),
    )
    const report = await sweepExpiredShares(deps)

    expect(report.failed).toBe(1)
    expect((await repo.pending())[0]?.attempts).toBe(1)
    expect(schedule).toHaveBeenCalledWith(NOW + RETRY_DELAY_MS)
  })

  test('no Dropbox token means nothing is attempted and the record survives', async () => {
    const { deps, repo } = await setup([{ path: '/old', expiresAt: NOW - 1 }], async () => null)
    await sweepExpiredShares(deps)
    expect((await repo.pending()).length).toBe(1)
  })

  test('gives up loudly after too many failures, without logging a url', async () => {
    const { deps, repo, warn } = await setup(
      [{ path: '/stuck', expiresAt: NOW - 1, attempts: MAX_ATTEMPTS - 1 }],
      async () => err({ kind: 'auth' as const, message: 'no' }),
    )
    const report = await sweepExpiredShares(deps)

    expect(report.abandoned).toBe(1)
    expect(await repo.pending()).toEqual([])
    expect(warn).toHaveBeenCalledOnce()
    expect(String(warn.mock.calls[0]?.[0])).not.toMatch(/https?:/)
  })
})
