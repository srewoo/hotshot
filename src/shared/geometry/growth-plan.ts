/**
 * Letting a lazy page finish loading before it is measured (PRD FR-2).
 *
 * A page that appends content as you approach its bottom has no single true
 * height — it has a height per amount of scrolling you have done. Measuring
 * once and tiling against that number captures the page as it was before the
 * capture started, which on an infinite feed is a small fraction of it.
 *
 * So the capture scrolls to the bottom first, waits, and measures again,
 * repeating while the page keeps growing. The round cap is what makes that
 * terminate: a genuinely infinite feed grows forever, and the user asked for a
 * screenshot, not a crawler.
 */

export const DEFAULT_MAX_LOAD_ROUNDS = 5

/** The widest the setting is allowed to go. 20 rounds is already ~14s. */
export const MAX_LOAD_ROUNDS_LIMIT = 20

/**
 * Time given to a lazy loader after a scroll to the bottom.
 *
 * Longer than the per-tile `SETTLE_MS` on purpose: that one absorbs images
 * decoding into a viewport that is already laid out, this one waits on a
 * network round trip that has not been started yet.
 */
export const GROWTH_SETTLE_MS = 700

/** Growth smaller than this is a scrollbar or a sub-pixel reflow, not content. */
export const GROWTH_EPSILON_PX = 16

export interface GrowthRound {
  /** 1-based: the round that has just completed. */
  readonly round: number
  readonly maxRounds: number
  readonly previousHeight: number
  readonly currentHeight: number
}

/**
 * Whether the page earned another scroll-to-bottom.
 *
 * Stops early when the page stopped growing, which is the common case and the
 * reason a finite page pays for one extra round rather than all five.
 */
export function shouldExpandAgain({
  round,
  maxRounds,
  previousHeight,
  currentHeight,
}: GrowthRound): boolean {
  if (round >= maxRounds) return false
  return currentHeight > previousHeight + GROWTH_EPSILON_PX
}

/**
 * Coerces a stored or user-supplied round count into a usable one.
 *
 * Zero is meaningful and kept: it opts out of the pre-pass entirely, for
 * someone who wants the page captured exactly as it sits.
 */
export function resolveMaxLoadRounds(value: unknown): number {
  if (typeof value !== 'number' || !Number.isFinite(value)) return DEFAULT_MAX_LOAD_ROUNDS
  const floored = Math.floor(value)
  if (floored < 0) return 0
  return Math.min(floored, MAX_LOAD_ROUNDS_LIMIT)
}
