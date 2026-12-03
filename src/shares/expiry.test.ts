import { describe, expect, test } from 'vitest'
import { dueRecords, nextWakeTime, pendingDeleteSchema, RETRY_DELAY_MS } from './expiry'

const NOW = 1_000_000
const rec = (path: string, expiresAt: number, attempts = 0) => ({ path, expiresAt, attempts })

describe('dueRecords', () => {
  test('returns only records at or past their expiry', () => {
    const due = dueRecords([rec('/a', NOW - 1), rec('/b', NOW), rec('/c', NOW + 1)], NOW)
    expect(due.map((r) => r.path)).toEqual(['/a', '/b'])
  })

  test('is empty for no records', () => {
    expect(dueRecords([], NOW)).toEqual([])
  })
})

describe('nextWakeTime', () => {
  test('is null with nothing pending', () => {
    expect(nextWakeTime([], NOW, false)).toBeNull()
  })

  test('is the earliest future expiry', () => {
    expect(nextWakeTime([rec('/a', NOW + 500), rec('/b', NOW + 100)], NOW, false)).toBe(NOW + 100)
  })

  test('something already overdue wakes almost immediately', () => {
    expect(nextWakeTime([rec('/a', NOW - 5)], NOW, false)).toBe(NOW + 1_000)
  })

  test('after a failed sweep, retries are spaced so a dead token cannot spin', () => {
    expect(nextWakeTime([rec('/a', NOW - 5)], NOW, true)).toBe(NOW + RETRY_DELAY_MS)
  })
})

describe('pendingDeleteSchema', () => {
  test('defaults attempts so older records still parse', () => {
    expect(pendingDeleteSchema.parse({ path: '/a', expiresAt: 5 }).attempts).toBe(0)
  })

  test('rejects an empty path', () => {
    expect(pendingDeleteSchema.safeParse({ path: '', expiresAt: 5 }).success).toBe(false)
  })
})
