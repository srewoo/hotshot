import { describe, expect, test, vi } from 'vitest'
import { scheduleShareAlarm, SHARE_ALARM } from './share-alarm'

const NOW = 10_000

describe('scheduleShareAlarm', () => {
  test('creates the single named alarm at the requested time', async () => {
    const alarms = { create: vi.fn(), clear: vi.fn() }
    await scheduleShareAlarm(alarms, NOW + 60_000, NOW)
    expect(alarms.create).toHaveBeenCalledWith(SHARE_ALARM, { when: NOW + 60_000 })
  })

  test('never schedules in the past', async () => {
    const alarms = { create: vi.fn(), clear: vi.fn() }
    await scheduleShareAlarm(alarms, NOW - 5_000, NOW)
    expect(alarms.create).toHaveBeenCalledWith(SHARE_ALARM, { when: NOW + 1_000 })
  })

  test('clears the alarm when nothing is pending', async () => {
    const alarms = { create: vi.fn(), clear: vi.fn() }
    await scheduleShareAlarm(alarms, null, NOW)
    expect(alarms.clear).toHaveBeenCalledWith(SHARE_ALARM)
    expect(alarms.create).not.toHaveBeenCalled()
  })
})
