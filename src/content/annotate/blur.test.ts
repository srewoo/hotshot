import { describe, expect, test } from 'vitest'
import { BLUR_RADIUS_PX, blurRegion } from './blur'
import { pixelateRegion } from './redact'

/**
 * PRD FR-7 / FR-10: blur is destructive. These assert on raw RGBA so they prove
 * what is actually in the buffer - that the original values are GONE, not
 * covered - and that nothing outside the region was touched or read.
 */

const W = 64
const H = 48

/** High-contrast checkerboard with a per-pixel unique blue channel: nothing is smooth. */
function noisy(width = W, height = H): Uint8ClampedArray {
  const data = new Uint8ClampedArray(width * height * 4)
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const o = (y * width + x) * 4
      const on = (x + y) % 2 === 0
      data[o] = on ? 255 : 0
      data[o + 1] = on ? 0 : 255
      data[o + 2] = (x * 5 + y * 11) % 256
      data[o + 3] = 255
    }
  }
  return data
}

const px = (data: Uint8ClampedArray, width: number, x: number, y: number): number[] => {
  const o = (y * width + x) * 4
  return [data[o]!, data[o + 1]!, data[o + 2]!, data[o + 3]!]
}

const region = { x: 10, y: 8, width: 40, height: 30 }

describe('blurRegion', () => {
  test('leaves no original pixel value in the interior of the region', () => {
    const before = noisy()
    const data = before.slice()
    blurRegion(data, W, region)

    let unchanged = 0
    for (let y = region.y; y < region.y + region.height; y++) {
      for (let x = region.x; x < region.x + region.width; x++) {
        const a = px(before, W, x, y)
        const b = px(data, W, x, y)
        if (a[0] === b[0] && a[1] === b[1] && a[2] === b[2]) unchanged++
      }
    }
    // A checkerboard is the worst case for a coincidental match; a strong blur
    // turns it near-uniform, so (almost) no pixel keeps its value.
    expect(unchanged / (region.width * region.height)).toBeLessThan(0.02)
  })

  test('is strong: contrast inside the region collapses', () => {
    const data = noisy()
    blurRegion(data, W, region)
    const reds: number[] = []
    for (let y = region.y + 12; y < region.y + region.height - 12; y++) {
      for (let x = region.x + 12; x < region.x + region.width - 12; x++) {
        reds.push(px(data, W, x, y)[0]!)
      }
    }
    // The source alternates 0/255; the core of a 3-pass radius-10 blur is ~mean.
    expect(Math.max(...reds) - Math.min(...reds)).toBeLessThan(12)
  })

  test('writes only inside the region', () => {
    const before = noisy()
    const data = before.slice()
    blurRegion(data, W, region)

    for (let y = 0; y < H; y++) {
      for (let x = 0; x < W; x++) {
        const inside =
          x >= region.x && x < region.x + region.width && y >= region.y && y < region.y + region.height
        if (!inside) expect(px(data, W, x, y)).toEqual(px(before, W, x, y))
      }
    }
  })

  test('does not read outside the region: neighbours cannot bleed in', () => {
    const quiet = noisy()
    const loud = noisy()
    // Poison every pixel OUTSIDE the region in one copy.
    for (let y = 0; y < H; y++) {
      for (let x = 0; x < W; x++) {
        const inside =
          x >= region.x && x < region.x + region.width && y >= region.y && y < region.y + region.height
        if (!inside) {
          const o = (y * W + x) * 4
          loud[o] = 123
          loud[o + 1] = 45
          loud[o + 2] = 200
        }
      }
    }
    blurRegion(quiet, W, region)
    blurRegion(loud, W, region)

    for (let y = region.y; y < region.y + region.height; y++) {
      for (let x = region.x; x < region.x + region.width; x++) {
        expect(px(loud, W, x, y)).toEqual(px(quiet, W, x, y))
      }
    }
  })

  test('truncates an overhanging region to the buffer rather than corrupting it', () => {
    const data = noisy()
    expect(() => blurRegion(data, W, { x: W - 10, y: H - 10, width: 100, height: 100 })).not.toThrow()
    expect(data.length).toBe(W * H * 4)
    // The in-bounds part was blurred.
    expect(px(data, W, W - 5, H - 5)).not.toEqual(px(noisy(), W, W - 5, H - 5))
  })

  test.each([
    { x: -50, y: -50, width: 10, height: 10 },
    { x: 5, y: 5, width: 0, height: 10 },
    { x: 5, y: 5, width: 10, height: 0 },
    { x: W + 5, y: 0, width: 10, height: 10 },
  ])('a region wholly outside or empty changes nothing: %j', (r) => {
    const before = noisy()
    const data = before.slice()
    blurRegion(data, W, r)
    expect(data).toEqual(before)
  })

  test('keeps the region opaque', () => {
    const data = noisy()
    blurRegion(data, W, region)
    expect(px(data, W, 30, 20)[3]).toBe(255)
  })

  test('a uniform region is a fixed point', () => {
    const data = new Uint8ClampedArray(W * H * 4).fill(77)
    for (let i = 3; i < data.length; i += 4) data[i] = 255
    const before = data.slice()
    blurRegion(data, W, region)
    expect(data).toEqual(before)
  })

  test('a region narrower than the radius still blurs without NaN or throwing', () => {
    const data = noisy()
    blurRegion(data, W, { x: 4, y: 4, width: 5, height: 5 })
    expect(Array.from(data).every((v) => Number.isFinite(v))).toBe(true)
    expect(px(data, W, 6, 6)).not.toEqual(px(noisy(), W, 6, 6))
  })

  test('is deterministic, so a command-list replay reproduces it exactly', () => {
    const a = noisy()
    const b = noisy()
    blurRegion(a, W, region)
    blurRegion(b, W, region)
    expect(a).toEqual(b)
  })

  test('radius is a real blur radius, not a no-op constant', () => {
    expect(BLUR_RADIUS_PX).toBeGreaterThanOrEqual(8)
  })

  test('differs from redact: blur is smooth, pixelate is blocky', () => {
    const blurred = noisy()
    const pixelated = noisy()
    blurRegion(blurred, W, region)
    pixelateRegion(pixelated, W, region)
    // Pixelate makes adjacent pixels inside a block IDENTICAL; blur does not.
    expect(px(pixelated, W, 11, 9)).toEqual(px(pixelated, W, 12, 9))
    expect(px(blurred, W, 11, 9)).not.toEqual(px(blurred, W, 12, 9))
  })
})
