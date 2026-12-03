import { toDeviceRect, type CssRect, type ScaleFactors } from '../../shared/geometry/device-rect'

/**
 * Page coordinates → capture-image coordinates (PRD FR-40, FR-45).
 *
 * A text rect from the DOM is in viewport CSS px. The capture is a crop of the
 * viewport bitmap, which is in device px, so the path is the one the crop
 * itself took: `toDeviceRect` (CSS × DPR, edges rounded) and then the crop's
 * own origin subtracted. Using the same function — not a re-derivation — is
 * what keeps a redaction box on the glyphs rather than a pixel to one side.
 *
 * This is valid only for captures cut straight from one viewport bitmap
 * (region and element). A full-page stitch is composed from scrolled tiles,
 * with fixed elements frozen and inner scrollers re-based, so no single scroll
 * offset maps the DOM onto it; those captures do not use this module.
 */

export interface CaptureView {
  /** The crop in device px, relative to the viewport bitmap. */
  readonly crop: CssRect
  readonly scale: ScaleFactors
}

/** Ink overhangs the advance box (descenders, italics); redaction pads for it. */
export const REDACT_PAD_DEVICE_PX = 2

function intersect(a: CssRect, b: CssRect): CssRect | null {
  const left = Math.max(a.x, b.x)
  const top = Math.max(a.y, b.y)
  const right = Math.min(a.x + a.width, b.x + b.width)
  const bottom = Math.min(a.y + a.height, b.y + b.height)
  return right > left && bottom > top
    ? { x: left, y: top, width: right - left, height: bottom - top }
    : null
}

/** One viewport-CSS rect → capture px, clipped to the capture. Null when outside it. */
export function toCaptureRect(rect: CssRect, view: CaptureView, pad = 0): CssRect | null {
  if (!(rect.width > 0) || !(rect.height > 0)) return null
  const device = toDeviceRect(rect, view.scale)
  const local = {
    x: device.x - view.crop.x - pad,
    y: device.y - view.crop.y - pad,
    width: device.width + pad * 2,
    height: device.height + pad * 2,
  }
  return intersect(local, { x: 0, y: 0, width: view.crop.width, height: view.crop.height })
}

/** True when two rects sit on one line and touch or overlap horizontally. */
function sameLineAndTouching(a: CssRect, b: CssRect): boolean {
  const top = Math.max(a.y, b.y)
  const bottom = Math.min(a.y + a.height, b.y + b.height)
  const overlap = bottom - top
  if (overlap < Math.min(a.height, b.height) * 0.6) return false
  return b.x <= a.x + a.width + 2 && a.x <= b.x + b.width + 2
}

function union(a: CssRect, b: CssRect): CssRect {
  const x = Math.min(a.x, b.x)
  const y = Math.min(a.y, b.y)
  return {
    x,
    y,
    width: Math.max(a.x + a.width, b.x + b.width) - x,
    height: Math.max(a.y + a.height, b.y + b.height) - y,
  }
}

/** Collapses the fragments `getClientRects` returns for one line into one box. */
export function mergeLineRects(rects: readonly CssRect[]): CssRect[] {
  const merged: CssRect[] = []
  for (const rect of [...rects].sort((a, b) => a.y - b.y || a.x - b.x)) {
    const index = merged.findIndex((m) => sameLineAndTouching(m, rect))
    if (index === -1) merged.push(rect)
    else merged[index] = union(merged[index] as CssRect, rect)
  }
  return merged
}

/**
 * The capture-px boxes to redact for a set of page rects: mapped, padded,
 * clipped to the capture, and merged per line.
 */
export function toCaptureRects(
  rects: Iterable<CssRect>,
  view: CaptureView,
  pad = REDACT_PAD_DEVICE_PX,
): CssRect[] {
  const mapped: CssRect[] = []
  for (const rect of rects) {
    const local = toCaptureRect(rect, view, pad)
    if (local) mapped.push(local)
  }
  return mergeLineRects(mapped)
}

/** The inverse direction, for "is this page rect inside the captured region". */
export function captureRegionInCss(view: CaptureView): CssRect {
  const { crop, scale } = view
  return {
    x: crop.x / scale.dpr,
    y: crop.y / scale.dpr,
    width: crop.width / scale.dpr,
    height: crop.height / scale.dpr,
  }
}
