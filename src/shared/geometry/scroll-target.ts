/**
 * Choosing WHAT scrolls (PRD FR-2).
 *
 * The full-page pipeline originally assumed the document scrolls. On a large
 * class of application shells — Jira's issue view, Gmail, Linear, anything
 * with a fixed sidebar and a scrolling pane — it does not: the document is
 * exactly viewport-tall and the content scrolls inside a nested container.
 * `documentElement.scrollHeight` then reports one viewport, `planTiles`
 * returns a single tile, and the capture silently produces a screenshot of
 * the fold rather than of the page. Silently, because nothing errored.
 *
 * The DOM walk itself has to run inside the page (a service worker has no
 * document), but the CHOICE does not, and the choice is the part with the
 * judgement in it. The page returns candidates; this module ranks them.
 */

/** Below this, an overflow is a rounding artefact rather than a scroll. */
export const MIN_OVERFLOW_PX = 32

/**
 * A scrollable container the page offered, measured in CSS px.
 *
 * `top`/`left` are viewport-relative, because that is what a `captureVisibleTab`
 * frame is relative to and therefore what the compositor has to crop against.
 */
export interface ScrollerCandidate {
  /** Position in the page's candidate list; how the page is told which won. */
  readonly index: number
  readonly top: number
  readonly left: number
  readonly width: number
  readonly height: number
  readonly scrollHeight: number
}

/**
 * The container the capture should drive, or null to scroll the document.
 *
 * Ranked by VISIBLE AREA, not by scroll height. The tallest scroller on a page
 * is frequently a hidden virtualised list or an off-screen drawer; the one the
 * user means is the one they are looking at, which is the biggest box on
 * screen. Scroll height breaks ties, so of two panes the same size the one
 * with more to show wins.
 */
export function pickScroller(candidates: readonly ScrollerCandidate[]): ScrollerCandidate | null {
  let best: ScrollerCandidate | null = null

  for (const candidate of candidates) {
    if (candidate.width <= 0 || candidate.height <= 0) continue
    if (candidate.scrollHeight <= candidate.height + MIN_OVERFLOW_PX) continue

    if (best === null) {
      best = candidate
      continue
    }

    const area = candidate.width * candidate.height
    const bestArea = best.width * best.height
    if (area > bestArea || (area === bestArea && candidate.scrollHeight > best.scrollHeight)) {
      best = candidate
    }
  }

  return best
}
