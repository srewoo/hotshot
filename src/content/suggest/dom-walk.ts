/**
 * A bounded walk over the page's text and form fields (PRD FR-45, FR-46).
 *
 * Shared by the redaction scan and the page-text extractor so both agree on
 * what "the page" is: the light DOM plus every OPEN shadow root, the same
 * reach as `deep-hit.ts`. A CLOSED root cannot be entered by anyone, us
 * included, so text inside one is invisible to both features — stated in the
 * docs rather than hidden.
 *
 * Bounded twice, on purpose. A node cap alone does not bound time (one huge
 * text node), and a time cap alone is not deterministic enough to test, so a
 * walk stops at whichever limit it reaches first and says which.
 */

export interface WalkLimits {
  /** Text nodes plus fields visited before the walk gives up. */
  readonly maxNodes: number
  /** Wall-clock budget in milliseconds. */
  readonly budgetMs: number
  /** Injected so tests can drive the clock. */
  readonly now: () => number
}

export const DEFAULT_WALK_LIMITS: WalkLimits = {
  maxNodes: 8_000,
  budgetMs: 100,
  now: () => performance.now(),
}

export type WalkStop = 'complete' | 'node-cap' | 'time-budget'

export interface WalkVisitor {
  text?(node: Text): void
  field?(element: HTMLInputElement | HTMLTextAreaElement): void
}

/** Never contains user-visible text, so descending only costs budget. */
const SKIPPED_TAGS = new Set(['SCRIPT', 'STYLE', 'NOSCRIPT', 'TEMPLATE', 'HEAD'])

/** Guards against a shadow tree that nests without end. */
const MAX_SHADOW_DEPTH = 20

const TIME_CHECK_EVERY = 64

export function isFormField(node: Element): node is HTMLInputElement | HTMLTextAreaElement {
  return node.tagName === 'INPUT' || node.tagName === 'TEXTAREA'
}

interface Pending {
  readonly root: Node
  readonly depth: number
}

/**
 * Visits text nodes and `<input>`/`<textarea>` elements in document order,
 * descending into open shadow roots. Elements carrying `ownAttribute` (the
 * extension's own UI hosts) are skipped with their whole subtree.
 */
export function walkPage(
  doc: Document,
  ownAttribute: string,
  visitor: WalkVisitor,
  limits: WalkLimits = DEFAULT_WALK_LIMITS,
): { readonly stop: WalkStop; readonly visited: number } {
  const started = limits.now()
  const queue: Pending[] = [{ root: doc, depth: 0 }]
  let visited = 0
  let steps = 0

  while (queue.length > 0) {
    const next = queue.shift() as Pending
    const walker = doc.createTreeWalker(next.root, NodeFilter.SHOW_ELEMENT | NodeFilter.SHOW_TEXT, {
      acceptNode(node) {
        if (node.nodeType === Node.TEXT_NODE) return NodeFilter.FILTER_ACCEPT
        const element = node as Element
        if (SKIPPED_TAGS.has(element.tagName) || element.hasAttribute(ownAttribute)) {
          return NodeFilter.FILTER_REJECT
        }
        return NodeFilter.FILTER_ACCEPT
      },
    })

    for (let node = walker.nextNode(); node; node = walker.nextNode()) {
      steps++
      if (node.nodeType === Node.TEXT_NODE) {
        visited++
        visitor.text?.(node as Text)
      } else {
        const element = node as Element
        if (isFormField(element)) {
          visited++
          visitor.field?.(element)
        }
        if (element.shadowRoot && next.depth < MAX_SHADOW_DEPTH) {
          queue.push({ root: element.shadowRoot, depth: next.depth + 1 })
        }
      }

      if (visited >= limits.maxNodes) return { stop: 'node-cap', visited }
      if (steps % TIME_CHECK_EVERY === 0 && limits.now() - started > limits.budgetMs) {
        return { stop: 'time-budget', visited }
      }
    }
  }
  return { stop: 'complete', visited }
}
