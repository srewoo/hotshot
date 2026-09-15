import { describe, expect, it } from 'vitest'
import {
  DEFAULT_MAX_LOAD_ROUNDS,
  GROWTH_EPSILON_PX,
  MAX_LOAD_ROUNDS_LIMIT,
  resolveMaxLoadRounds,
  shouldExpandAgain,
} from './growth-plan'

describe('shouldExpandAgain', () => {
  const base = { round: 1, maxRounds: 5, previousHeight: 4_000 }

  it('continues while the page is still growing', () => {
    expect(shouldExpandAgain({ ...base, currentHeight: 9_000 })).toBe(true)
  })

  it('stops as soon as the page stops growing', () => {
    expect(shouldExpandAgain({ ...base, currentHeight: 4_000 })).toBe(false)
  })

  it('treats sub-pixel and scrollbar churn as no growth', () => {
    expect(shouldExpandAgain({ ...base, currentHeight: 4_000 + GROWTH_EPSILON_PX })).toBe(false)
    expect(shouldExpandAgain({ ...base, currentHeight: 4_000 + GROWTH_EPSILON_PX + 1 })).toBe(true)
  })

  it('stops a page that shrank', () => {
    expect(shouldExpandAgain({ ...base, currentHeight: 1_200 })).toBe(false)
  })

  it('stops at the cap however fast the feed is still growing', () => {
    // The termination guarantee: an infinite feed always reports growth, so
    // the round count is the only thing that ends this loop.
    expect(shouldExpandAgain({ round: 5, maxRounds: 5, previousHeight: 1, currentHeight: 1e6 })).toBe(
      false,
    )
  })

  it('allows exactly maxRounds rounds, not one fewer', () => {
    expect(shouldExpandAgain({ round: 4, maxRounds: 5, previousHeight: 1, currentHeight: 1e6 })).toBe(
      true,
    )
  })
})

describe('resolveMaxLoadRounds', () => {
  it('keeps a sane stored value', () => {
    expect(resolveMaxLoadRounds(3)).toBe(3)
  })

  it('keeps zero, which opts out of the pre-pass entirely', () => {
    expect(resolveMaxLoadRounds(0)).toBe(0)
  })

  it('falls back to the default for anything that is not a number', () => {
    for (const bad of [undefined, null, 'five', {}, NaN, Infinity]) {
      expect(resolveMaxLoadRounds(bad)).toBe(DEFAULT_MAX_LOAD_ROUNDS)
    }
  })

  it('clamps rather than trusting a hand-edited profile', () => {
    expect(resolveMaxLoadRounds(-4)).toBe(0)
    expect(resolveMaxLoadRounds(10_000)).toBe(MAX_LOAD_ROUNDS_LIMIT)
  })

  it('floors a fractional value', () => {
    expect(resolveMaxLoadRounds(2.9)).toBe(2)
  })
})
