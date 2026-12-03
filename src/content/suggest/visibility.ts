import { pageElementFromPoint } from '../overlay/deep-hit'

/**
 * Is this text actually painted at this point?
 *
 * A DOM text rect says where text WOULD be. Text clipped by an `overflow`
 * ancestor, covered by a modal, or `visibility: hidden` still reports a rect,
 * and suggesting a redaction over whatever else happens to be there — or
 * copying text the screenshot does not show — would be wrong in the way users
 * notice. A hit test at the rect's centre is the cheapest honest answer.
 */

/** `a` contains `b`, crossing open shadow boundaries. */
export function composedContains(a: Node, b: Node): boolean {
  for (let node: Node | null = b; node; ) {
    if (node === a) return true
    node = node.parentNode ?? (node instanceof ShadowRoot ? node.host : null)
  }
  return false
}

/**
 * True when `owner` (or something inside it, or something it sits inside) is
 * what the browser would paint at the point.
 *
 * `pointer-events: none` text is invisible to hit testing yet fully visible,
 * so it is trusted rather than tested: a missed redaction is worse than a
 * redundant one.
 */
export function isPaintedAt(owner: Element, x: number, y: number, ownAttribute: string): boolean {
  if (getComputedStyle(owner).pointerEvents === 'none') return true
  const hit = pageElementFromPoint(x, y, ownAttribute)
  if (!hit) return false
  return composedContains(owner, hit) || composedContains(hit, owner)
}
