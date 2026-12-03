import type { CssRect } from '../../shared/geometry/device-rect'
import { detectSensitive, type DetectionKind } from './detectors'
import { DEFAULT_WALK_LIMITS, walkPage, type WalkLimits, type WalkStop } from './dom-walk'
import { toCaptureRects, type CaptureView } from './rect-map'
import { isPaintedAt } from './visibility'

/**
 * Redaction suggestions, found in the PAGE rather than in the pixels
 * (PRD FR-45).
 *
 * Hotshot captures from a live DOM, so the text is already there as text:
 * reading it is exact where OCR would guess, free where OCR would cost
 * seconds, and needs no model. Nothing here is stored or sent anywhere — the
 * output is rectangles, and a kind label to say why each one is drawn.
 */

export interface Suggestion {
  readonly id: string
  readonly kind: DetectionKind
  /** One box per line the match spans, in capture-image px. */
  readonly rects: readonly CssRect[]
}

export interface SuggestionScan {
  readonly suggestions: readonly Suggestion[]
  readonly stop: WalkStop
  readonly scanned: number
}

/** More than this is a page of data, not a handful of secrets worth reviewing. */
export const MAX_SUGGESTIONS = 200

/** Input types whose value is typed text. Everything else (checkbox, file…) has none worth scanning. */
const TEXT_FIELD_TYPES = new Set(['', 'text', 'search', 'email', 'tel', 'url', 'password', 'number'])

/** `autocomplete` tokens that mark a field as sensitive whatever it contains. */
const SENSITIVE_AUTOCOMPLETE = /\b(cc-number|cc-csc|cc-exp|one-time-code|current-password|new-password)\b/

function centre(rect: CssRect): { x: number; y: number } {
  return { x: rect.x + rect.width / 2, y: rect.y + rect.height / 2 }
}

function ownerElement(node: Text): Element | null {
  const parent = node.parentNode
  if (parent instanceof Element) return parent
  return parent instanceof ShadowRoot ? parent.host : null
}

function fieldKind(field: HTMLInputElement | HTMLTextAreaElement): DetectionKind | null {
  const type = field instanceof HTMLInputElement ? field.type.toLowerCase() : ''
  if (field instanceof HTMLInputElement && !TEXT_FIELD_TYPES.has(type)) return null
  if (field.value.length === 0) return null
  // A password is sensitive by construction; there is no pattern to match.
  if (type === 'password') return 'password'
  if (SENSITIVE_AUTOCOMPLETE.test(field.autocomplete)) return 'password'
  return detectSensitive(field.value)[0]?.kind ?? null
}

export interface FindOptions {
  readonly limits?: WalkLimits
  /** Attribute marking Hotshot's own UI, which is never scanned or hit. */
  readonly ownAttribute: string
}

export function findSuggestions(
  doc: Document,
  view: CaptureView,
  options: FindOptions,
): SuggestionScan {
  const found: Suggestion[] = []
  const push = (kind: DetectionKind, pageRects: readonly CssRect[], owner: Element): void => {
    if (found.length >= MAX_SUGGESTIONS) return
    const first = pageRects.find((r) => r.width > 0 && r.height > 0)
    if (!first) return
    const point = centre(first)
    if (!isPaintedAt(owner, point.x, point.y, options.ownAttribute)) return
    const rects = toCaptureRects(pageRects, view)
    if (rects.length > 0) found.push({ id: `s${found.length}`, kind, rects })
  }

  const range = doc.createRange()
  const { stop, visited } = walkPage(
    doc,
    options.ownAttribute,
    {
      text(node) {
        const owner = ownerElement(node)
        if (!owner) return
        for (const hit of detectSensitive(node.data)) {
          range.setStart(node, hit.start)
          range.setEnd(node, hit.end)
          push(hit.kind, Array.from(range.getClientRects(), toPlain), owner)
        }
      },
      field(element) {
        const kind = fieldKind(element)
        // The field's own box: the DOM exposes no rects for characters inside
        // an input, so a match redacts the whole field.
        if (kind) push(kind, [toPlain(element.getBoundingClientRect())], element)
      },
    },
    options.limits ?? DEFAULT_WALK_LIMITS,
  )
  range.detach()

  return { suggestions: found, stop, scanned: visited }
}

function toPlain(rect: DOMRect): CssRect {
  return { x: rect.x, y: rect.y, width: rect.width, height: rect.height }
}
