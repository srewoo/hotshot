import { describe, expect, test } from 'vitest'
import { ANONYMOUS_WARNING, anonymousChoice, formatExpiry } from './share-format'

describe('anonymousChoice', () => {
  test('is not actionable until enabled in Settings', () => {
    const choice = anonymousChoice({ enabled: false, acknowledged: false }, false)
    expect(choice.actionable).toBe(false)
    expect(choice.label).toMatch(/Settings/)
  })

  test('the first upload goes through an explicit confirm step', () => {
    expect(anonymousChoice({ enabled: true, acknowledged: false }, false).label).toBe('Anonymous, 72 hours')
    expect(anonymousChoice({ enabled: true, acknowledged: false }, true).label).toMatch(/^Confirm/)
  })

  test('once acknowledged there is no extra step', () => {
    expect(anonymousChoice({ enabled: true, acknowledged: true }, true).label).toBe('Anonymous, 72 hours')
  })
})

describe('copy', () => {
  test('the warning is the exact disclosure the product owner specified', () => {
    expect(ANONYMOUS_WARNING).toBe(
      'Uploads to a third-party anonymous host. Anyone with the link can view it for 72 hours. It cannot be deleted early.',
    )
  })

  test('formatExpiry renders a short date and time', () => {
    expect(formatExpiry(Date.UTC(2026, 11, 6, 14, 3), 'en-US')).toMatch(/Dec 6/)
  })
})
