import {
  CAPTURE_INTERVAL_MS,
  planTiles,
  progressFrom,
  SETTLE_MS,
  type CaptureBand,
} from '../offscreen/tile-plan'
import { createStitchSession } from '../offscreen/stitch-state'
import { MIN_OVERFLOW_PX, pickScroller, type ScrollerCandidate } from '../shared/geometry/scroll-target'
import {
  GROWTH_SETTLE_MS,
  resolveMaxLoadRounds,
  shouldExpandAgain,
} from '../shared/geometry/growth-plan'

/**
 * Full-page capture orchestration (PRD FR-2, FR-31).
 *
 * The 500ms cadence is this loop's design basis, not an error path. The 250ms
 * lazy-load settle runs INSIDE that gap rather than after it, which is why a
 * page costs ~500ms per tile and not ~750ms.
 *
 * Two things happen before the loop starts, and both exist because a modern
 * application shell does not behave like a document: the capture works out
 * WHAT scrolls (`scroll-target.ts`), and it scrolls that to the bottom a
 * bounded number of times so a lazy page is measured at its real height
 * (`growth-plan.ts`).
 */

const OFFSCREEN_PATH = 'src/offscreen/index.html'

/** Marks the chosen scroll container so later injections can re-find it. */
const SCROLLER_MARK = 'data-hotshot-scroller'

export interface PageGeometry {
  readonly documentHeight: number
  readonly viewportHeight: number
  readonly viewportWidth: number
  readonly dpr: number
  /** Where the user was, so they can be put back (see `unfreeze`). */
  readonly scrollY: number
}

/**
 * The resolved answer to "what scrolls here".
 *
 * `document` keeps the original pipeline exactly: the whole frame is the
 * capture, and a tile's scroll offset is its canvas offset. `element` crops
 * every frame to the container's box, which is also what removes the fixed
 * sidebar and site header from the output instead of repeating them.
 */
export interface ScrollTarget {
  readonly kind: 'document' | 'element'
  readonly scrollHeight: number
  /** Viewport-relative box of the scrollport, in CSS px. */
  readonly top: number
  readonly left: number
  readonly width: number
  readonly height: number
  /** Where the user was within this scroller. */
  readonly scrollTop: number
}

export interface StitchProgress {
  readonly captured: number
  readonly total: number
  readonly etaMs: number
}

/**
 * A bounded capture: one element's box rather than the whole document (FR-5).
 *
 * All four numbers are CSS px — `top` from the document's top, `left` from the
 * viewport's left, since horizontal scrolling is not part of this pipeline.
 */
export interface ElementBox {
  readonly top: number
  readonly left: number
  readonly width: number
  readonly height: number
}

export interface StitchOptions {
  /** FR-5: bound the stitch to one element instead of the whole scroller. */
  readonly box?: ElementBox | undefined
  /**
   * How many times to scroll to the bottom and wait for more content.
   * Defaults to the setting's default; 0 opts out of the pre-pass.
   */
  readonly maxLoadRounds?: number | undefined
}

/** MV3 allows exactly one offscreen document, so creation is idempotent. */
async function ensureOffscreen(): Promise<void> {
  const existing = await chrome.runtime.getContexts({
    contextTypes: [chrome.runtime.ContextType.OFFSCREEN_DOCUMENT],
  })
  if (existing.length > 0) return

  await chrome.offscreen.createDocument({
    url: OFFSCREEN_PATH,
    reasons: [chrome.offscreen.Reason.DOM_PARSER],
    justification: 'Compositing full-page screenshot tiles onto a single canvas.',
  })
}

async function readGeometry(tabId: number): Promise<PageGeometry> {
  const [result] = await chrome.scripting.executeScript({
    target: { tabId },
    func: () => ({
      documentHeight: Math.max(
        document.documentElement.scrollHeight,
        document.body?.scrollHeight ?? 0,
      ),
      viewportHeight: window.innerHeight,
      viewportWidth: window.innerWidth,
      dpr: window.devicePixelRatio,
      scrollY: window.scrollY,
    }),
  })
  const value = result?.result as PageGeometry | undefined
  if (!value) throw new Error('Could not measure the page; capture aborted.')
  return value
}

/**
 * Finds every scrollable container in the page and lets `pickScroller` choose.
 *
 * The walk has to happen here, inside the page, because the worker has no DOM.
 * The RANKING deliberately does not: it is the part with a judgement call in
 * it, and a judgement call that only runs inside a live Chrome tab is a
 * judgement call nobody can test. So the page reports measurements and the
 * worker decides, then marks the winner in a second pass.
 */
async function collectScrollers(tabId: number): Promise<ScrollerCandidate[]> {
  const [result] = await chrome.scripting.executeScript({
    target: { tabId },
    args: [MIN_OVERFLOW_PX],
    func: (minOverflow: number) => {
      const found: Array<Record<string, number>> = []
      let index = 0
      for (const node of document.querySelectorAll<HTMLElement>('*')) {
        // Cheap test first: the overflow check is a style read per element and
        // a large application page has tens of thousands of them.
        if (node.scrollHeight <= node.clientHeight + minOverflow) continue
        if (node.clientHeight <= 0 || node.clientWidth <= 0) continue

        const overflowY = getComputedStyle(node).overflowY
        if (overflowY !== 'auto' && overflowY !== 'scroll') continue

        const rect = node.getBoundingClientRect()
        found.push({
          index: index++,
          top: rect.top,
          left: rect.left,
          // clientWidth/Height, not the rect: the rect includes the border and
          // the scrollbar gutter, and neither is content we want in the crop.
          width: node.clientWidth,
          height: node.clientHeight,
          scrollHeight: node.scrollHeight,
        })
        node.setAttribute('data-hotshot-candidate', String(index - 1))
      }
      return found
    },
  })
  return (result?.result as ScrollerCandidate[] | undefined) ?? []
}

/** Tags the winner and clears the scratch attributes from everything else. */
async function markScroller(tabId: number, chosenIndex: number | null): Promise<void> {
  await chrome.scripting.executeScript({
    target: { tabId },
    args: [chosenIndex, SCROLLER_MARK],
    func: (chosen: number | null, mark: string) => {
      for (const node of document.querySelectorAll<HTMLElement>('[data-hotshot-candidate]')) {
        if (chosen !== null && node.getAttribute('data-hotshot-candidate') === String(chosen)) {
          node.setAttribute(mark, '')
        }
        node.removeAttribute('data-hotshot-candidate')
      }
    },
  })
}

/**
 * Re-measures the chosen scroller (or the document, when none was chosen).
 *
 * Called again after every growth round, because the number this returns is
 * exactly the number that was wrong before: a lazy page's height.
 */
async function readScrollTarget(tabId: number, hasScroller: boolean): Promise<ScrollTarget> {
  const [result] = await chrome.scripting.executeScript({
    target: { tabId },
    args: [hasScroller, SCROLLER_MARK],
    func: (useScroller: boolean, mark: string) => {
      const node = useScroller ? document.querySelector<HTMLElement>(`[${mark}]`) : null
      if (node) {
        const rect = node.getBoundingClientRect()
        return {
          kind: 'element' as const,
          scrollHeight: node.scrollHeight,
          top: rect.top,
          left: rect.left,
          width: node.clientWidth,
          height: node.clientHeight,
          scrollTop: node.scrollTop,
        }
      }
      return {
        kind: 'document' as const,
        scrollHeight: Math.max(
          document.documentElement.scrollHeight,
          document.body?.scrollHeight ?? 0,
        ),
        top: 0,
        left: 0,
        width: window.innerWidth,
        height: window.innerHeight,
        scrollTop: window.scrollY,
      }
    },
  })
  const value = result?.result as ScrollTarget | undefined
  if (!value) throw new Error('Could not measure the page; capture aborted.')
  return value
}

/** Drives the scroller — element or document — to an absolute offset. */
async function scrollTargetTo(tabId: number, top: number, useScroller: boolean): Promise<void> {
  await chrome.scripting.executeScript({
    target: { tabId },
    args: [top, useScroller, SCROLLER_MARK],
    func: (y: number, scroller: boolean, mark: string) => {
      const node = scroller ? document.querySelector<HTMLElement>(`[${mark}]`) : null
      const options = { top: y, behavior: 'instant' as ScrollBehavior }
      if (node) node.scrollTo(options)
      else window.scrollTo(options)
    },
  })
}

/**
 * Scrolls to the bottom repeatedly until the page stops growing (FR-2).
 *
 * The cap is the whole safety argument. An infinite feed never stops growing,
 * so without it this loop is unbounded and the canvas guard eventually refuses
 * a capture the user waited minutes for. With it, the worst case is a bounded
 * prefix of the feed and a screenshot that arrives.
 *
 * Returns the settled target. Its `scrollTop` is the BOTTOM of the page, not
 * the user's place — the caller keeps `initial.scrollTop` for the restore.
 */
async function expandLazyContent(
  tabId: number,
  initial: ScrollTarget,
  hasScroller: boolean,
  maxRounds: number,
  isCancelled: () => boolean,
): Promise<ScrollTarget> {
  if (maxRounds <= 0) return initial

  let target = initial
  let previousHeight = target.scrollHeight

  for (let round = 1; round <= maxRounds; round++) {
    if (isCancelled()) break

    await scrollTargetTo(tabId, previousHeight, hasScroller)
    await wait(GROWTH_SETTLE_MS)

    target = await readScrollTarget(tabId, hasScroller)
    const grew = shouldExpandAgain({
      round,
      maxRounds,
      previousHeight,
      currentHeight: target.scrollHeight,
    })
    previousHeight = target.scrollHeight
    if (!grew) break
  }

  return target
}

/**
 * Scrolls, and freezes fixed/sticky elements after the first tile (FR-2).
 *
 * `skipFreeze` is set for the first tile — which needs no freeze because
 * nothing has repeated yet — and for every tile of a bounded capture or a
 * nested-scroller capture, neither of which may be reflowed at all.
 */
async function positionForTile(
  tabId: number,
  scrollY: number,
  skipFreeze: boolean,
  useScroller: boolean,
): Promise<void> {
  await chrome.scripting.executeScript({
    target: { tabId },
    args: [scrollY, skipFreeze, useScroller, SCROLLER_MARK],
    func: (y: number, skip: boolean, scroller: boolean, mark: string) => {
      const STYLE_ID = 'hotshot-freeze'
      if (!skip && !document.getElementById(STYLE_ID)) {
        // Without this, a sticky header is captured once per tile and the
        // stitched image shows it repeating down the page.
        const style = document.createElement('style')
        style.id = STYLE_ID
        style.textContent =
          '*{position:static !important;}html,body{position:static !important;}'
        document.head.append(style)
      }
      const node = scroller ? document.querySelector<HTMLElement>(`[${mark}]`) : null
      const options = { top: y, behavior: 'instant' as ScrollBehavior }
      if (node) node.scrollTo(options)
      else window.scrollTo(options)
    },
  })
}

/**
 * Hides fixed and sticky elements WITHOUT reflowing the page.
 *
 * The whole-page path forces `position: static`, which is fine when the target
 * is the document itself. It is not fine for a bounded element capture: the
 * reflow moves the element, and the box measured before the capture no longer
 * describes where the element is. Nor for a nested scroller, whose scrollport
 * is usually held in place by the very `position: fixed` the freeze would
 * destroy. Hiding via `visibility` leaves layout untouched — a fixed element
 * is out of flow, and a hidden sticky one still occupies its space — so the
 * measured box stays true for every tile.
 */
async function hideOverlays(tabId: number): Promise<void> {
  await chrome.scripting.executeScript({
    target: { tabId },
    args: [SCROLLER_MARK],
    func: (mark: string) => {
      const MARK = 'data-hotshot-was-visible'
      // `visibility` inherits. Hiding an ancestor of the scrollport would
      // blank the capture rather than de-clutter it, and on an app shell the
      // scrollport's ancestor is very often the fixed layout root.
      const scroller = document.querySelector<HTMLElement>(`[${mark}]`)
      for (const node of document.querySelectorAll<HTMLElement>('*')) {
        if (scroller && (node === scroller || node.contains(scroller))) continue
        const position = getComputedStyle(node).position
        if (position !== 'fixed' && position !== 'sticky') continue
        node.setAttribute(MARK, node.style.visibility)
        node.style.visibility = 'hidden'
      }
    },
  })
}

async function showOverlays(tabId: number): Promise<void> {
  await chrome.scripting.executeScript({
    target: { tabId },
    func: () => {
      const MARK = 'data-hotshot-was-visible'
      for (const node of document.querySelectorAll<HTMLElement>(`[${MARK}]`)) {
        node.style.visibility = node.getAttribute(MARK) ?? ''
        node.removeAttribute(MARK)
      }
    },
  })
}

/**
 * Undoes the freeze and puts the user back where they were.
 *
 * Scrolling to the top would be a second surprise on top of the capture: for a
 * tall element halfway down a long page, the user's place is the thing they
 * most need back. The scroller's own offset is restored for the same reason —
 * on an app shell that offset IS the user's place, and the window's is zero.
 */
async function unfreeze(
  tabId: number,
  restoreScrollY: number,
  restoreScrollTop: number | null,
): Promise<void> {
  await chrome.scripting.executeScript({
    target: { tabId },
    args: [restoreScrollY, restoreScrollTop, SCROLLER_MARK],
    func: (y: number, innerTop: number | null, mark: string) => {
      document.getElementById('hotshot-freeze')?.remove()
      const scroller = document.querySelector<HTMLElement>(`[${mark}]`)
      if (scroller && innerTop !== null) {
        scroller.scrollTo({ top: innerTop, behavior: 'instant' as ScrollBehavior })
      }
      // Scratch attributes must not outlive the capture: a stale mark would
      // make the NEXT capture drive a container this one happened to pick.
      scroller?.removeAttribute(mark)
      for (const node of document.querySelectorAll('[data-hotshot-candidate]')) {
        node.removeAttribute('data-hotshot-candidate')
      }
      window.scrollTo({ top: y, behavior: 'instant' as ScrollBehavior })
    },
  })
}

const wait = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms))

/** Set by the worker when the user presses Esc during a stitch. */
let cancelRequested = false

export function requestStitchCancel(): void {
  cancelRequested = true
}

export interface FullPageResult {
  readonly dataUrl: string
  /** Non-null when the stitch was cut short and delivered partially. */
  readonly partialWarning: string | null
}

/**
 * Scroll-and-stitch, over the whole page or one element's box.
 *
 * `box` is what FR-5 adds: the same scheduler, the same throttle, the same
 * canvas guard, bounded to an element. Nothing about the loop changes — which
 * is the point, because the loop is where the hard-won correctness lives. A
 * bounded capture keeps scrolling the document: an element's `top` is a
 * document coordinate, measured by the page, and re-basing it onto a nested
 * scroller is a separate change from this one.
 */
export async function captureFullPage(
  tabId: number,
  windowId: number,
  onProgress: (progress: StitchProgress) => void,
  options: StitchOptions = {},
): Promise<FullPageResult> {
  const { box } = options
  cancelRequested = false

  // Read once, up front. The window offset in particular must be the user's,
  // and `expandLazyContent` is about to move it.
  const geometry = await readGeometry(tabId)
  const { dpr } = geometry
  const restoreScrollY = geometry.scrollY

  // A bounded capture is measured in document coordinates by the page, so it
  // stays on the document-scrolling path it was written for.
  let target: ScrollTarget
  let hasScroller = false
  // On a nested scroller the window offset is usually zero and meaningless;
  // the scroller's own offset is the user's place, so both are restored.
  let restoreScrollTop: number | null = null

  if (box) {
    target = {
      kind: 'document',
      scrollHeight: geometry.documentHeight,
      top: 0,
      left: 0,
      width: geometry.viewportWidth,
      height: geometry.viewportHeight,
      scrollTop: geometry.scrollY,
    }
  } else {
    const chosen = pickScroller(await collectScrollers(tabId))
    hasScroller = chosen !== null
    await markScroller(tabId, chosen?.index ?? null)

    // Measured before the expansion, because the expansion scrolls to the
    // bottom and the offset read afterwards is the bottom, not the user.
    const before = await readScrollTarget(tabId, hasScroller)
    restoreScrollTop = hasScroller ? before.scrollTop : null

    target = await expandLazyContent(
      tabId,
      before,
      hasScroller,
      resolveMaxLoadRounds(options.maxLoadRounds),
      () => cancelRequested,
    )
  }

  const band: CaptureBand | undefined = box ? { top: box.top, height: box.height } : undefined
  const tiles = planTiles({
    documentHeight: target.scrollHeight,
    viewportHeight: target.height,
    band,
  })
  const session = createStitchSession(tiles.length)
  const startedAt = Date.now()

  await ensureOffscreen()

  const send = async (message: unknown): Promise<{ ok: boolean; error?: string; dataUrl?: string }> =>
    (await chrome.runtime.sendMessage(message)) as { ok: boolean; error?: string; dataUrl?: string }

  const cssWidth = box ? box.width : target.width
  const cssHeight = box ? box.height : target.scrollHeight

  const begun = await send({
    kind: 'stitch/begin',
    widthDevicePx: Math.round(cssWidth * dpr),
    totalHeightDevicePx: Math.round(cssHeight * dpr),
    cssWidth,
    dpr,
    originXDevicePx: Math.round((box ? box.left : target.left) * dpr),
    // Only a nested scrollport starts partway down the frame, and only it
    // needs the frame bounded from below as well — see
    // `CompositorSpec.sourceHeightDevicePx`. Both stay at their defaults for a
    // document scroll and for FR-5, whose tile IS the frame.
    originYDevicePx: hasScroller ? Math.round(target.top * dpr) : 0,
    ...(hasScroller ? { sourceHeightDevicePx: Math.round(target.height * dpr) } : {}),
  })
  if (!begun.ok) throw new Error(begun.error ?? 'The stitch could not be started.')

  // Neither a bounded capture nor a nested scroller may be reflowed; both hide
  // overlays instead of freezing (see `hideOverlays`).
  const mustNotReflow = box !== undefined || hasScroller
  if (mustNotReflow) await hideOverlays(tabId)

  try {
    for (const [index, tile] of tiles.entries()) {
      // Esc stops and KEEPS what has been captured (FR-31).
      if (cancelRequested) {
        session.cancel()
        break
      }
      if (!session.running()) break

      // Only the whole-document path freezes by forcing static positioning.
      await positionForTile(tabId, tile.scrollY, index === 0 || mustNotReflow, hasScroller)

      // The settle runs inside the throttle gap, not in addition to it.
      await wait(index === 0 ? SETTLE_MS : Math.max(SETTLE_MS, CAPTURE_INTERVAL_MS - 120))

      let dataUrl: string
      try {
        dataUrl = await chrome.tabs.captureVisibleTab(windowId, { format: 'png' })
      } catch {
        // Chrome refused the capture, almost always the per-second quota.
        // Deliver what we have rather than losing a long stitch (FR-31).
        session.quotaExhausted()
        break
      }

      const added = await send({
        kind: 'stitch/tile',
        dataUrl,
        offsetDevicePx: Math.round(tile.offsetCssPx * dpr),
      })
      if (!added.ok) throw new Error(added.error ?? 'A tile could not be added.')

      session.tileDone()
      onProgress(
        progressFrom({
          captured: index + 1,
          total: tiles.length,
          elapsedMs: Date.now() - startedAt,
        }),
      )
    }

    if (!session.shouldDeliver()) {
      throw new Error('The capture was cancelled before anything was captured.')
    }

    const finished = await send({ kind: 'stitch/finish' })
    if (!finished.ok || !finished.dataUrl) {
      throw new Error(finished.error ?? 'The stitched image could not be encoded.')
    }
    return { dataUrl: finished.dataUrl, partialWarning: session.summary() }
  } finally {
    // Always restore the page, even on failure: leaving a page with every
    // element forced to `position: static`, its header invisible, or a scratch
    // attribute still attached would look like we broke the site.
    if (mustNotReflow) await showOverlays(tabId)
    await unfreeze(tabId, restoreScrollY, restoreScrollTop)
  }
}
