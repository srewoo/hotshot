import type { CssRect } from '../../shared/geometry/device-rect'
import { boundsOf, type Bounds } from './redact'

/**
 * Destructive blur (PRD FR-7, FR-10).
 *
 * A DE-EMPHASIS tool, not a privacy tool. A box blur is a linear filter, and
 * linear filters are partly invertible: given a known blur kernel, deblurring
 * can recover legible text from a lightly blurred image. This one is strong
 * (three box passes approximate a gaussian; the radius is large) but strength
 * is not the guarantee — Redact (`K`, `pixelateRegion`) discards information
 * by averaging whole blocks and is the only secure option. The tooltip says so.
 *
 * What it shares with redact is the property that matters for FR-10: it writes
 * into the pixel buffer. No CSS filter, no overlay — the exported PNG contains
 * the blurred values and nothing else, so it replays deterministically from
 * the command list like any other destructive op.
 */

export const BLUR_RADIUS_PX = 10
export const BLUR_PASSES = 3

/**
 * One 1-D box blur over `line`, clamping at the ends (edge pixels repeat).
 *
 * Clamping to the REGION, not the image, is what keeps the operation bounded:
 * nothing outside the rectangle is read, so neighbouring pixels cannot bleed in
 * and the region's own edge does not fade toward black.
 */
function boxLine(line: Float32Array, out: Float32Array, radius: number): void {
  const length = line.length
  const window = radius * 2 + 1
  const last = length - 1
  let sum = 0
  for (let i = -radius; i <= radius; i++) sum += line[Math.min(last, Math.max(0, i))]!
  for (let i = 0; i < length; i++) {
    out[i] = sum / window
    sum += line[Math.min(last, i + radius + 1)]! - line[Math.max(0, i - radius)]!
  }
}

/** Runs the blur along rows or columns of one channel of the region. */
function blurAxis(
  channel: Float32Array,
  width: number,
  height: number,
  radius: number,
  vertical: boolean,
): void {
  const count = vertical ? width : height
  const length = vertical ? height : width
  const line = new Float32Array(length)
  const out = new Float32Array(length)

  for (let lane = 0; lane < count; lane++) {
    for (let i = 0; i < length; i++) {
      line[i] = channel[vertical ? i * width + lane : lane * width + i]!
    }
    boxLine(line, out, radius)
    for (let i = 0; i < length; i++) {
      channel[vertical ? i * width + lane : lane * width + i] = out[i]!
    }
  }
}

function blurChannel(plane: Float32Array, w: number, h: number, radius: number): void {
  for (let pass = 0; pass < BLUR_PASSES; pass++) {
    blurAxis(plane, w, h, radius, false)
    blurAxis(plane, w, h, radius, true)
  }
}

function writeBack(data: Uint8ClampedArray, stride: number, b: Bounds, planes: Float32Array[]): void {
  const w = b.right - b.left
  for (let y = b.top; y < b.bottom; y++) {
    for (let x = b.left; x < b.right; x++) {
      const offset = (y * stride + x) * 4
      const local = (y - b.top) * w + (x - b.left)
      data[offset] = Math.round(planes[0]![local]!)
      data[offset + 1] = Math.round(planes[1]![local]!)
      data[offset + 2] = Math.round(planes[2]![local]!)
      data[offset + 3] = 255
    }
  }
}

export function blurRegion(data: Uint8ClampedArray, width: number, region: CssRect): void {
  const bounds = boundsOf(data, width, region)
  if (!bounds) return

  const w = bounds.right - bounds.left
  const h = bounds.bottom - bounds.top
  // A radius wider than the region would just average it to one colour, which
  // is a worse blur than a smaller radius, so it is capped to the short side.
  const radius = Math.max(1, Math.min(BLUR_RADIUS_PX, Math.floor((Math.min(w, h) - 1) / 2)))

  const planes = [0, 1, 2].map((channel) => {
    const plane = new Float32Array(w * h)
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        plane[y * w + x] = data[((bounds.top + y) * width + bounds.left + x) * 4 + channel]!
      }
    }
    return plane
  })

  for (const plane of planes) blurChannel(plane, w, h, radius)
  writeBack(data, width, bounds, planes)
}
