import type { CssRect } from '../../shared/geometry/device-rect'
import { captureFilename } from '../download'
import { canvasToBlob } from './editor-commit'

/**
 * Canvas-side halves of the crop (PRD FR-12): reading a region out as a bitmap
 * or a PNG, and naming it. Thin on purpose - the decisions live in
 * `crop-controller`, which takes these as injected functions.
 */

/** The region as a new baseline. `createImageBitmap` copies, so the canvas can be resized after. */
export function regionBitmap(canvas: HTMLCanvasElement, rect: CssRect): Promise<ImageBitmap> {
  return createImageBitmap(canvas, rect.x, rect.y, rect.width, rect.height)
}

/** The region encoded as PNG, via a scratch canvas so the editor canvas is untouched. */
export async function regionBlob(canvas: HTMLCanvasElement, rect: CssRect): Promise<Blob> {
  const scratch = document.createElement('canvas')
  scratch.width = rect.width
  scratch.height = rect.height
  const context = scratch.getContext('2d')
  if (!context) throw new Error('Could not acquire a 2D context to encode the crop.')
  context.drawImage(canvas, rect.x, rect.y, rect.width, rect.height, 0, 0, rect.width, rect.height)
  return canvasToBlob(scratch)
}

/**
 * Named like the main capture, with a `-crop` suffix, so the two files sort
 * together and read as a pair in Downloads.
 */
export function cropFilename(now: Date = new Date()): string {
  return captureFilename(now).replace(/\.png$/, '-crop.png')
}
