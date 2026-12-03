import { describe, expect, test } from 'vitest'
import { toDeviceRect } from '../../shared/geometry/device-rect'
import {
  captureRegionInCss,
  mergeLineRects,
  toCaptureRect,
  toCaptureRects,
  type CaptureView,
} from './rect-map'

/**
 * The mapping is the feature's correctness kernel: a box one pixel off hides
 * half a glyph and shows the rest. Every case here pins an arithmetic claim
 * made in the module header, across the zoom × DPR matrix FR-40 cares about.
 */

const view = (dpr: number, crop = { x: 200, y: 100, width: 400, height: 300 }): CaptureView => ({
  crop,
  scale: { zoom: 1, dpr },
})

describe('toCaptureRect', () => {
  test('at DPR 1 it is a plain translation by the crop origin', () => {
    expect(toCaptureRect({ x: 250, y: 120, width: 80, height: 16 }, view(1))).toEqual({
      x: 50,
      y: 20,
      width: 80,
      height: 16,
    })
  })

  test.each([1.25, 1.5, 2, 3])('at DPR %s it uses the same rounding the crop did', (dpr) => {
    const css = { x: 210.4, y: 111.7, width: 33.3, height: 17.9 }
    const crop = toDeviceRect({ x: 200, y: 100, width: 400, height: 300 }, { zoom: 1, dpr })
    const mapped = toCaptureRect(css, { crop, scale: { zoom: 1, dpr } })
    const device = toDeviceRect(css, { zoom: 1, dpr })
    // Same edges as `toDeviceRect`, shifted by the crop origin — nothing re-derived.
    expect(mapped).toEqual({
      x: device.x - crop.x,
      y: device.y - crop.y,
      width: device.width,
      height: device.height,
    })
  })

  test('pads on every side to cover ink that overhangs the advance box', () => {
    expect(toCaptureRect({ x: 250, y: 120, width: 80, height: 16 }, view(1), 2)).toEqual({
      x: 48,
      y: 18,
      width: 84,
      height: 20,
    })
  })

  test('clips a rect that straddles the crop edge', () => {
    expect(toCaptureRect({ x: 180, y: 120, width: 60, height: 10 }, view(1))).toEqual({
      x: 0,
      y: 20,
      width: 40,
      height: 10,
    })
  })

  test('drops a rect entirely outside the crop, and empty rects', () => {
    expect(toCaptureRect({ x: 0, y: 0, width: 50, height: 20 }, view(1))).toBeNull()
    expect(toCaptureRect({ x: 700, y: 120, width: 50, height: 20 }, view(1))).toBeNull()
    expect(toCaptureRect({ x: 250, y: 120, width: 0, height: 20 }, view(1))).toBeNull()
  })

  test('a one-pixel sliver survives rounding rather than vanishing', () => {
    const sliver = toCaptureRect({ x: 250, y: 120, width: 0.2, height: 16 }, view(1))
    expect(sliver?.width).toBeGreaterThanOrEqual(1)
  })
})

describe('mergeLineRects', () => {
  test('joins fragments of one line that touch', () => {
    expect(
      mergeLineRects([
        { x: 0, y: 0, width: 50, height: 16 },
        { x: 50, y: 1, width: 30, height: 16 },
      ]),
    ).toEqual([{ x: 0, y: 0, width: 80, height: 17 }])
  })

  test('keeps separate lines and separate columns apart', () => {
    expect(
      mergeLineRects([
        { x: 0, y: 0, width: 50, height: 16 },
        { x: 0, y: 40, width: 50, height: 16 },
        { x: 300, y: 0, width: 50, height: 16 },
      ]),
    ).toHaveLength(3)
  })
})

describe('toCaptureRects', () => {
  test('maps, pads, clips and merges in one call, skipping what is outside', () => {
    const rects = toCaptureRects(
      [
        { x: 250, y: 120, width: 40, height: 16 },
        { x: 290, y: 120, width: 40, height: 16 },
        { x: 0, y: 0, width: 10, height: 10 },
      ],
      view(1),
      0,
    )
    expect(rects).toEqual([{ x: 50, y: 20, width: 80, height: 16 }])
  })
})

describe('captureRegionInCss', () => {
  test.each([1, 1.5, 2])('is the crop divided back by DPR %s', (dpr) => {
    expect(captureRegionInCss(view(dpr))).toEqual({
      x: 200 / dpr,
      y: 100 / dpr,
      width: 400 / dpr,
      height: 300 / dpr,
    })
  })
})
