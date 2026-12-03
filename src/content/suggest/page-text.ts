import type { CssRect } from '../../shared/geometry/device-rect'
import { DEFAULT_WALK_LIMITS, walkPage, type WalkLimits, type WalkStop } from './dom-walk'
import { orderFragments, type TextFragment } from './order-fragments'
import { captureRegionInCss, toCaptureRect, type CaptureView } from './rect-map'
import { isPaintedAt } from './visibility'

/**
 * Tier 1 of "copy text" (PRD FR-46): the page's own text inside the captured
 * rectangle. Instant, exact, and zero bytes processed outside the tab.
 *
 * Words are measured one by one, because a paragraph that is half inside the
 * capture must contribute only the half the screenshot shows.
 */

/** Words measured before giving up; a region has hundreds, a runaway page has millions. */
const MAX_WORDS = 6_000

export interface PageTextOptions {
  readonly ownAttribute: string
  /**
   * Boxes in CAPTURE px the user has redacted. Text under one is left out: the
   * clipboard must never hold what the image has been scrubbed of.
   */
  readonly redacted: readonly CssRect[]
  readonly limits?: WalkLimits
}

export interface PageText {
  readonly text: string
  readonly stop: WalkStop
}

function contains(outer: CssRect, x: number, y: number): boolean {
  return x >= outer.x && x <= outer.x + outer.width && y >= outer.y && y <= outer.y + outer.height
}

function intersects(a: CssRect, b: CssRect): boolean {
  return a.x < b.x + b.width && b.x < a.x + a.width && a.y < b.y + b.height && b.y < a.y + a.height
}

function toPlain(rect: DOMRect): CssRect {
  return { x: rect.x, y: rect.y, width: rect.width, height: rect.height }
}

export function extractPageText(
  doc: Document,
  view: CaptureView,
  options: PageTextOptions,
): PageText {
  const region = captureRegionInCss(view)
  const fragments: TextFragment[] = []
  let words = 0

  const centreOf = (rect: CssRect): { x: number; y: number } => ({
    x: rect.x + rect.width / 2,
    y: rect.y + rect.height / 2,
  })

  /** Whether a page rect's centre falls on a box the user has redacted. */
  const underRedaction = (rect: CssRect): boolean => {
    const { x, y } = centreOf(rect)
    const local = toCaptureRect({ x, y, width: 1, height: 1 }, view)
    return local !== null && options.redacted.some((r) => contains(r, local.x, local.y))
  }

  const range = doc.createRange()
  const { stop } = walkPage(
    doc,
    options.ownAttribute,
    {
      text(node) {
        const owner = node.parentNode instanceof ShadowRoot ? node.parentNode.host : node.parentElement
        if (!owner || words >= MAX_WORDS || !/\S/.test(node.data)) return
        range.selectNodeContents(node)
        if (!intersects(toPlain(range.getBoundingClientRect()), region)) return

        let painted: boolean | null = null
        for (const match of node.data.matchAll(/\S+/g)) {
          if (words >= MAX_WORDS || match.index === undefined) break
          range.setStart(node, match.index)
          range.setEnd(node, match.index + match[0].length)
          const rect = toPlain(range.getBoundingClientRect())
          const middle = centreOf(rect)
          if (!(rect.width > 0) || !contains(region, middle.x, middle.y)) continue
          words++
          // Painted-ness is a property of the node, so it is tested on the
          // first word that lands in the region rather than once per word.
          painted ??= isPaintedAt(owner, middle.x, middle.y, options.ownAttribute)
          if (!painted) return
          if (underRedaction(rect)) continue
          fragments.push({ text: match[0], rect, leading: match.index > 0 ? 'space' : 'auto' })
        }
      },
      field(element) {
        if (element instanceof HTMLInputElement && element.type === 'password') return
        if (element.value.length === 0 || words >= MAX_WORDS) return
        const rect = toPlain(element.getBoundingClientRect())
        const middle = centreOf(rect)
        if (
          !(rect.width > 0) ||
          !contains(region, middle.x, middle.y) ||
          underRedaction(rect) ||
          !isPaintedAt(element, middle.x, middle.y, options.ownAttribute)
        ) {
          return
        }
        words++
        fragments.push({ text: element.value, rect, leading: 'auto' })
      },
    },
    options.limits ?? DEFAULT_WALK_LIMITS,
  )
  range.detach()

  return { text: orderFragments(fragments), stop }
}
