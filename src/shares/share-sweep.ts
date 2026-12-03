import type { Result } from '../shared/result'
import type { ProviderError } from '../integrations/provider'
import { dueRecords, MAX_ATTEMPTS, nextWakeTime, type PendingDelete } from './expiry'
import type { ShareRepo } from './share-repo'

/**
 * Deletes expired Dropbox shares and reschedules the alarm.
 *
 * Runs from the alarm AND from worker startup: Chrome alarms do not fire while
 * the browser is closed, so a share that expired overnight is only deleted
 * when the browser next starts. The record is the source of truth; the alarm
 * is only a wake-up.
 */

export interface SweepDeps {
  readonly repo: ShareRepo
  readonly now: () => number
  /** Null when Dropbox is no longer connected. */
  readonly deleteFile: (path: string) => Promise<Result<unknown, ProviderError> | null>
  /** `null` clears the alarm. */
  readonly schedule: (when: number | null) => Promise<void>
  /** Loud, but never carries a token or a share URL. */
  readonly warn: (message: string) => void
}

export interface SweepReport {
  readonly deleted: number
  readonly failed: number
  readonly abandoned: number
}

export async function sweepExpiredShares(deps: SweepDeps): Promise<SweepReport> {
  const now = deps.now()
  const records = await deps.repo.pending()
  const due = new Set(dueRecords(records, now).map((record) => record.path))
  const keep: PendingDelete[] = []
  let deleted = 0
  let failed = 0
  let abandoned = 0

  for (const record of records) {
    if (!due.has(record.path)) {
      keep.push(record)
      continue
    }
    const outcome = await deps.deleteFile(record.path)
    if (outcome?.ok) {
      deleted += 1
      continue
    }
    const attempts = record.attempts + 1
    if (attempts >= MAX_ATTEMPTS) {
      // Giving up is a decision the user should be able to see: the link may
      // still be live. The path is not secret; the share URL is not logged.
      deps.warn(`Hotshot could not delete the expired share ${record.path} after ${attempts} attempts.`)
      abandoned += 1
      continue
    }
    failed += 1
    keep.push({ ...record, attempts })
  }

  await deps.repo.setPending(keep)
  await deps.schedule(nextWakeTime(keep, now, failed > 0))
  return { deleted, failed, abandoned }
}
