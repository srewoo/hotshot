import type { CssRect } from '../../shared/geometry/device-rect'
import { MAX_STAMP_LABELS, MAX_STAMP_LABEL_CHARS } from '../../shared/annotation-style'
import type { AnnotationPoint } from './command-list'

/**
 * Callout stamps: reusable labelled badges ("Expected", "Actual", "Bug"…).
 *
 * A stamp is a vector command like any other — `tool: 'stamp'`, one anchor
 * point, the label in `text` — so it is undoable, movable and deletable through
 * the existing object-edit paths with no special cases. Bug reports are the
 * motivating use: an Expected/Actual or Before/After pair is the same few
 * seconds of typing every time, and a stamp makes it one keypress.
 */

export const BUILTIN_STAMP_LABELS: readonly string[] = [
  'Expected',
  'Actual',
  'Bug',
  'Fixed',
  'Before',
  'After',
]

const PAD_X = 8
export const STAMP_HEIGHT = 24

/** Measures a string in canvas pixels. Same contract as object-edit's. */
type Measure = (value: string) => number

/** The label as drawn. Upper-cased so every stamp reads as a badge, not prose. */
export function stampText(label: string): string {
  return label.toUpperCase()
}

export function stampBounds(label: string, at: AnnotationPoint, measure: Measure): CssRect {
  return { x: at.x, y: at.y, width: measure(stampText(label)) + PAD_X * 2, height: STAMP_HEIGHT }
}

/**
 * Cleans a user-typed label, or returns null when it is unusable.
 *
 * Collapses whitespace so "  Needs   fix " and "Needs fix" are one label. An
 * over-long label is refused rather than cut: a clipped label would be stored
 * and drawn as something the user did not type.
 */
export function normaliseStampLabel(raw: string): string | null {
  const label = raw.replace(/\s+/g, ' ').trim()
  if (label.length === 0 || label.length > MAX_STAMP_LABEL_CHARS) return null
  return label
}

/** Built-ins first, then the user's, without duplicates (case-insensitive). */
export function allStampLabels(custom: readonly string[]): string[] {
  const seen = new Set<string>()
  const out: string[] = []
  for (const label of [...BUILTIN_STAMP_LABELS, ...custom]) {
    const key = label.toLowerCase()
    if (seen.has(key)) continue
    seen.add(key)
    out.push(label)
  }
  return out
}

/** Steps through the labels with wrap-around; an unknown current starts at 0. */
export function cycleStampLabel(labels: readonly string[], current: string, step = 1): string {
  if (labels.length === 0) return current
  const at = labels.indexOf(current)
  const next = at === -1 ? 0 : (at + step + labels.length) % labels.length
  return labels[next] as string
}

export type AddLabelResult =
  | { readonly ok: true; readonly labels: readonly string[] }
  | { readonly ok: false; readonly reason: string }

/**
 * Adds a custom label, or reports why it cannot be added.
 *
 * A duplicate of a built-in is refused rather than stored: it would never
 * appear (see `allStampLabels`) and the user would think the save had failed.
 */
export function addCustomLabel(custom: readonly string[], raw: string): AddLabelResult {
  const label = normaliseStampLabel(raw)
  if (!label) {
    return { ok: false, reason: `Labels are 1–${MAX_STAMP_LABEL_CHARS} characters.` }
  }
  if (allStampLabels(custom).some((l) => l.toLowerCase() === label.toLowerCase())) {
    return { ok: false, reason: `"${label}" already exists.` }
  }
  if (custom.length >= MAX_STAMP_LABELS) {
    return { ok: false, reason: `At most ${MAX_STAMP_LABELS} custom labels.` }
  }
  return { ok: true, labels: [...custom, label] }
}
