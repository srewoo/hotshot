/** The subset of `chrome.alarms` used here, injected for testing. */
export interface AlarmsLike {
  create(name: string, info: { when: number }): Promise<void> | void
  clear(name: string): Promise<boolean> | void
}

export const SHARE_ALARM = 'hotshot-share-expiry'

/** Chrome rejects or clamps `when` values in the past; keep a floor. */
const MIN_LEAD_MS = 1_000

/**
 * Points the single expiry alarm at the next deletion, or clears it.
 *
 * One alarm for all shares: the sweep re-reads the records, so the alarm only
 * needs to say "look again at this time".
 */
export async function scheduleShareAlarm(
  alarms: AlarmsLike,
  when: number | null,
  now: number,
): Promise<void> {
  if (when === null) {
    await alarms.clear(SHARE_ALARM)
    return
  }
  await alarms.create(SHARE_ALARM, { when: Math.max(when, now + MIN_LEAD_MS) })
}
