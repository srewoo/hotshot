import { describe, expect, it } from 'vitest'
import { MIN_OVERFLOW_PX, pickScroller, type ScrollerCandidate } from './scroll-target'

const candidate = (patch: Partial<ScrollerCandidate> & { index: number }): ScrollerCandidate => ({
  top: 0,
  left: 0,
  width: 1000,
  height: 800,
  scrollHeight: 8000,
  ...patch,
})

describe('pickScroller', () => {
  it('returns null when the page offered nothing', () => {
    expect(pickScroller([])).toBeNull()
  })

  it('returns the only real scroller', () => {
    const only = candidate({ index: 0 })
    expect(pickScroller([only])).toBe(only)
  })

  it('ignores an overflow too small to be a scroll', () => {
    // One pixel under the threshold is a rounding artefact, not content.
    const noise = candidate({ index: 0, height: 800, scrollHeight: 800 + MIN_OVERFLOW_PX })
    expect(pickScroller([noise])).toBeNull()
  })

  it('accepts an overflow just past the threshold', () => {
    const real = candidate({ index: 0, height: 800, scrollHeight: 800 + MIN_OVERFLOW_PX + 1 })
    expect(pickScroller([real])).toBe(real)
  })

  it('ignores a container with no box on screen', () => {
    const collapsed = candidate({ index: 0, width: 0 })
    const hidden = candidate({ index: 1, height: 0 })
    expect(pickScroller([collapsed, hidden])).toBeNull()
  })

  it('prefers the largest visible pane over the tallest content', () => {
    // The regression this exists for: an off-screen virtualised list reports a
    // colossal scrollHeight and would win any height-based ranking, taking the
    // capture with it.
    const drawer = candidate({ index: 0, width: 240, height: 300, scrollHeight: 90_000 })
    const main = candidate({ index: 1, width: 1130, height: 1020, scrollHeight: 4_200 })
    expect(pickScroller([drawer, main])).toBe(main)
  })

  it('breaks an area tie on scroll height', () => {
    const shallow = candidate({ index: 0, scrollHeight: 2_000 })
    const deep = candidate({ index: 1, scrollHeight: 9_000 })
    expect(pickScroller([shallow, deep])).toBe(deep)
  })

  it('keeps the first of two identical panes rather than churning', () => {
    const first = candidate({ index: 0 })
    const second = candidate({ index: 1 })
    expect(pickScroller([first, second])).toBe(first)
  })

  it('carries the index back, since that is how the page is told which won', () => {
    const chosen = pickScroller([
      candidate({ index: 0, width: 100, height: 100, scrollHeight: 1_000 }),
      candidate({ index: 7 }),
    ])
    expect(chosen?.index).toBe(7)
  })
})
