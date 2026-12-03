import type { CssRect } from '../../shared/geometry/device-rect'
import type { AnnotationPoint } from './command-list'

/**
 * Callout crop geometry and modes (PRD FR-12).
 *
 * `replace` is the destructive crop: the canvas becomes the selection and the
 * previous baseline is snapshotted (FR-10, max 3). The two `extract` modes are
 * the FR-12 "second, separate image": the region is emitted as its own file or
 * clipboard image and the original is left untouched, so they need no snapshot.
 */

export type CropMode = 'replace' | 'extract-download' | 'extract-copy'

const MODES: readonly CropMode[] = ['replace', 'extract-download', 'extract-copy']

export const CROP_MODE_LABEL: Record<CropMode, string> = {
  replace: 'Crop (replaces the image)',
  'extract-download': 'Crop to a second image - download, keep original',
  'extract-copy': 'Crop to a second image - copy, keep original',
}

export function nextCropMode(mode: CropMode): CropMode {
  return MODES[(MODES.indexOf(mode) + 1) % MODES.length] as CropMode
}

/** Below this a "crop" is a stray click, and cropping to it would destroy the capture. */
export const MIN_CROP_PX = 8

/**
 * The drag as a pixel-aligned rect inside the canvas, or null when unusable.
 *
 * Clamped to the canvas (a drag that overshoots the edge still crops to the
 * edge) and rounded OUTWARD so no sliver the user enclosed is lost. Integer
 * bounds matter: `drawImage` with fractional source rects antialiases the edge.
 */
export function cropRect(
  a: AnnotationPoint,
  b: AnnotationPoint,
  size: { readonly width: number; readonly height: number },
): CssRect | null {
  const left = Math.max(0, Math.floor(Math.min(a.x, b.x)))
  const top = Math.max(0, Math.floor(Math.min(a.y, b.y)))
  const right = Math.min(size.width, Math.ceil(Math.max(a.x, b.x)))
  const bottom = Math.min(size.height, Math.ceil(Math.max(a.y, b.y)))
  const width = right - left
  const height = bottom - top
  if (width < MIN_CROP_PX || height < MIN_CROP_PX) return null
  return { x: left, y: top, width, height }
}
