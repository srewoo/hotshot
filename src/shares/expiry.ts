import { z } from 'zod'

/**
 * Pure rules for expiring Dropbox shares. Deletion can only happen while the
 * browser is running, so the rules are written to be re-evaluated at any time
 * (alarm, worker start) rather than assumed to fire on schedule.
 */

export const pendingDeleteSchema = z.object({
  path: z.string().min(1),
  expiresAt: z.number().int().nonnegative(),
  /** Failed delete attempts so far. Defaulted so older records still parse. */
  attempts: z.number().int().nonnegative().default(0),
})
export type PendingDelete = z.infer<typeof pendingDeleteSchema>

/** How long to wait before retrying a delete that failed. */
export const RETRY_DELAY_MS = 15 * 60 * 1000
/** Past this many failures the record is dropped, loudly (see share-sweep). */
export const MAX_ATTEMPTS = 20

export function dueRecords(records: readonly PendingDelete[], now: number): PendingDelete[] {
  return records.filter((record) => record.expiresAt <= now)
}

/**
 * When the next alarm should fire, or null when nothing is pending.
 *
 * A record that has failed before is not retried before `RETRY_DELAY_MS`
 * after the sweep that failed it, which `lastSweepFailed` stands in for: it
 * keeps a dead token from turning the alarm into a tight loop.
 */
export function nextWakeTime(
  records: readonly PendingDelete[],
  now: number,
  lastSweepFailed: boolean,
): number | null {
  if (records.length === 0) return null
  const earliest = Math.min(...records.map((record) => record.expiresAt))
  if (earliest > now) return earliest
  return lastSweepFailed ? now + RETRY_DELAY_MS : now + 1_000
}
