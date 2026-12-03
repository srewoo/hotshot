import { describe, expect, test } from 'vitest'
import { renderCommands, type DrawSurface } from './render'
import type { AnnotationCommand } from './command-list'

/** Rendering of blur (FR-10: pixel buffer, never a shape) and the crop draft outline. */

function recorder(width = 64, height = 48) {
  const ops: string[] = []
  const noop = () => {}
  const buffer = new Uint8ClampedArray(width * height * 4)
  for (let i = 0; i < buffer.length; i += 4) {
    buffer[i] = (i / 4) % 2 === 0 ? 255 : 0
    buffer[i + 3] = 255
  }
  const surface: DrawSurface = {
    setStroke: (c, w) => ops.push(`stroke:${c}:${w}`),
    setFill: noop,
    setAlpha: noop,
    line: noop,
    polyline: noop,
    rect: (r) => ops.push(`rect:${r.x},${r.y},${r.width},${r.height}`),
    ellipse: noop,
    disc: noop,
    text: noop,
    stamp: noop,
    pixels: () => buffer,
    putPixels: (data) => ops.push(data === buffer ? 'putPixels:same-buffer' : 'putPixels:other'),
    width,
    height,
  }
  return { ops, surface, buffer }
}

const cmd = (over: Partial<AnnotationCommand>): AnnotationCommand => ({
  id: 'c1',
  tool: 'blur',
  color: '#FF5A00',
  weight: 2,
  points: [
    { x: 4, y: 4 },
    { x: 44, y: 34 },
  ],
  ...over,
})

describe('blur rendering', () => {
  test('rewrites the pixel buffer and puts it back, drawing no shape over it', () => {
    const { ops, surface, buffer } = recorder()
    const before = buffer.slice()
    renderCommands(surface, [cmd({})], {})
    expect(ops).toEqual(['putPixels:same-buffer'])
    expect(buffer).not.toEqual(before)
  })

  test('normalises a drag in any direction', () => {
    const forward = recorder()
    const backward = recorder()
    renderCommands(forward.surface, [cmd({})], {})
    renderCommands(
      backward.surface,
      [cmd({ points: [{ x: 44, y: 34 }, { x: 4, y: 4 }] })],
      {},
    )
    expect(backward.buffer).toEqual(forward.buffer)
  })

  test('a blur with one point draws nothing', () => {
    const { ops, surface } = recorder()
    renderCommands(surface, [cmd({ points: [{ x: 1, y: 1 }] })], {})
    expect(ops).toEqual([])
  })
})

describe('crop draft rendering', () => {
  test('only outlines the draft and never touches pixels', () => {
    const { ops, surface, buffer } = recorder()
    const before = buffer.slice()
    renderCommands(surface, [cmd({ tool: 'crop' })], {})
    expect(ops).toEqual(['stroke:#FFFFFF:2', 'rect:4,4,40,30'])
    expect(buffer).toEqual(before)
  })
})
