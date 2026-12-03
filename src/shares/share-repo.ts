import { z } from 'zod'
import type { StorageArea } from '../storage/token-repo'
import { pendingDeleteSchema, type PendingDelete } from './expiry'

/**
 * Where shares are remembered, in `chrome.storage.local` only.
 *
 *   - `pending`: {path, expiresAt} for each Dropbox file awaiting deletion.
 *   - `history`: every link handed out (url, provider, expiresAt), kept so the
 *     user can find a link again and see when it dies.
 *
 * A share URL is a capability: anyone holding it can view the image. It is
 * stored locally, never logged, and dropped from history once expired.
 */

const PENDING_KEY = 'hotshot.shares.pending'
const HISTORY_KEY = 'hotshot.shares.history'
export const SHARE_HISTORY_LIMIT = 50

export const shareEntrySchema = z.object({
  url: z.string().url(),
  provider: z.enum(['dropbox', 'litterbox']),
  expiresAt: z.number().int().nonnegative(),
  createdAt: z.number().int().nonnegative(),
})
export type ShareEntry = z.infer<typeof shareEntrySchema>

export interface ShareRepo {
  pending(): Promise<PendingDelete[]>
  addPending(record: PendingDelete): Promise<void>
  setPending(records: readonly PendingDelete[]): Promise<void>
  history(now: number): Promise<ShareEntry[]>
  addHistory(entry: ShareEntry): Promise<void>
}

/** Invalid rows are dropped rather than trusted: storage can hold anything. */
function parseList<T>(schema: z.ZodType<T, z.ZodTypeDef, unknown>, value: unknown): T[] {
  if (!Array.isArray(value)) return []
  return value.flatMap((row) => {
    const parsed = schema.safeParse(row)
    return parsed.success ? [parsed.data] : []
  })
}

export function createShareRepo(area: StorageArea): ShareRepo {
  async function read<T>(key: string, schema: z.ZodType<T, z.ZodTypeDef, unknown>): Promise<T[]> {
    return parseList(schema, (await area.get([key]))[key])
  }

  return {
    pending: () => read(PENDING_KEY, pendingDeleteSchema),
    async addPending(record) {
      const rows = await read(PENDING_KEY, pendingDeleteSchema)
      await area.set({ [PENDING_KEY]: [...rows, record] })
    },
    async setPending(records) {
      await area.set({ [PENDING_KEY]: [...records] })
    },
    async history(now) {
      const rows = await read(HISTORY_KEY, shareEntrySchema)
      return rows.filter((row) => row.expiresAt > now).sort((a, b) => b.createdAt - a.createdAt)
    },
    async addHistory(entry) {
      const rows = await read(HISTORY_KEY, shareEntrySchema)
      const live = rows.filter((row) => row.expiresAt > entry.createdAt)
      await area.set({ [HISTORY_KEY]: [entry, ...live].slice(0, SHARE_HISTORY_LIMIT) })
    },
  }
}
