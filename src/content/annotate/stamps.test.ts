import { describe, expect, test } from 'vitest'
import { createCommandList, type AnnotationCommand } from './command-list'
import { renderCommands, type DrawSurface } from './render'
import { boundsOf, hitTest, isResizable, translateCommand } from './object-edit'
import { pointMark } from './point-marks'
import { isMeaningfulDraft } from './draft'
import type { ToolbarState } from './toolbar'
import {
  addCustomLabel,
  allStampLabels,
  BUILTIN_STAMP_LABELS,
  cycleStampLabel,
  normaliseStampLabel,
  stampBounds,
  stampText,
  STAMP_HEIGHT,
} from './stamps'

const measure = (v: string): number => v.length * 8

const stamp = (over: Partial<AnnotationCommand> = {}): AnnotationCommand => ({
  id: 's1',
  tool: 'stamp',
  color: '#C4321E',
  weight: 4,
  points: [{ x: 100, y: 50 }],
  text: 'Actual',
  ...over,
})

describe('stamp labels', () => {
  test('ships the six built-ins from the spec, in order', () => {
    expect(BUILTIN_STAMP_LABELS).toEqual(['Expected', 'Actual', 'Bug', 'Fixed', 'Before', 'After'])
  })

  test('custom labels follow the built-ins, deduplicated case-insensitively', () => {
    expect(allStampLabels(['Repro', 'bug', 'repro'])).toEqual([...BUILTIN_STAMP_LABELS, 'Repro'])
  })

  test('cycling wraps in both directions and recovers from an unknown label', () => {
    const labels = allStampLabels(['Repro'])
    expect(cycleStampLabel(labels, 'Repro')).toBe('Expected')
    expect(cycleStampLabel(labels, 'Expected', -1)).toBe('Repro')
    expect(cycleStampLabel(labels, 'Actual')).toBe('Bug')
    expect(cycleStampLabel(labels, 'gone')).toBe('Expected')
    expect(cycleStampLabel([], 'x')).toBe('x')
  })

  test('normalising collapses whitespace and refuses empty or over-long labels', () => {
    expect(normaliseStampLabel('  Needs   fix ')).toBe('Needs fix')
    expect(normaliseStampLabel('   ')).toBeNull()
    expect(normaliseStampLabel('x'.repeat(24))).not.toBeNull()
    expect(normaliseStampLabel('x'.repeat(25))).toBeNull()
  })

  test('adding refuses duplicates (incl. built-ins), blanks and a ninth label, loudly', () => {
    expect(addCustomLabel([], 'Repro step')).toEqual({ ok: true, labels: ['Repro step'] })
    expect(addCustomLabel([], 'bug')).toMatchObject({ ok: false })
    expect(addCustomLabel(['A'], ' a ')).toMatchObject({ ok: false })
    expect(addCustomLabel([], '  ')).toMatchObject({ ok: false })
    const full = Array.from({ length: 8 }, (_, i) => `L${i}`)
    expect(addCustomLabel(full, 'One more')).toMatchObject({ ok: false })
  })
})

describe('stamp as a vector command', () => {
  test('is placed with one click and carries its label, not a reference to it', () => {
    const state = { tool: 'stamp', color: '#D9A400', weight: 4, stampLabel: 'Before' } as ToolbarState
    const placed = pointMark(state, 'id1', { x: 3, y: 4 })
    expect(placed).toEqual({
      id: 'id1',
      tool: 'stamp',
      color: '#D9A400',
      weight: 4,
      points: [{ x: 3, y: 4 }],
      text: 'Before',
    })
    state.stampLabel = 'After'
    expect(placed?.text).toBe('Before')
  })

  test('other tools are not point marks, except the step badge', () => {
    const base = { color: 'c', weight: 2, stampLabel: 'x' }
    expect(pointMark({ ...base, tool: 'arrow' } as ToolbarState, 'i', { x: 0, y: 0 })).toBeNull()
    expect(pointMark({ ...base, tool: 'number' } as ToolbarState, 'i', { x: 0, y: 0 })?.tool).toBe('number')
  })

  test('a click-placed stamp is a meaningful draft with no drag', () => {
    expect(isMeaningfulDraft(stamp())).toBe(true)
  })

  test('undo, redo and delete work through the ordinary command list', () => {
    const list = createCommandList()
    list.push(stamp())
    expect(list.commands()).toHaveLength(1)
    list.undo()
    expect(list.commands()).toHaveLength(0)
    list.redo()
    list.remove('s1')
    expect(list.commands()).toHaveLength(0)
    list.undo()
    expect(list.commands()).toHaveLength(1)
  })

  test('moves by translation, and is not resizable (a label resizes by editing it)', () => {
    const moved = translateCommand(stamp(), 10, -5)
    expect(moved.points[0]).toEqual({ x: 110, y: 45 })
    expect(isResizable(stamp())).toBe(false)
  })

  test('its box is the measured plate, so the visible badge is the clickable one', () => {
    const box = stampBounds('Actual', { x: 100, y: 50 }, measure)
    expect(box).toEqual({ x: 100, y: 50, width: stampText('Actual').length * 8 + 16, height: STAMP_HEIGHT })
    expect(boundsOf(stamp(), measure)).toEqual(box)
  })

  test('is grabbed anywhere inside its plate and missed outside', () => {
    const marks = [stamp()]
    expect(hitTest(marks, { x: 110, y: 60 }, 2, measure)?.id).toBe('s1')
    expect(hitTest(marks, { x: 100, y: 200 }, 2, measure)).toBeNull()
    expect(hitTest(marks, { x: 5, y: 5 }, 2, measure)).toBeNull()
  })
})

describe('stamp rendering', () => {
  function recorder() {
    const ops: string[] = []
    const noop = () => {}
    const surface: DrawSurface = {
      setStroke: noop,
      setFill: (c) => ops.push(`fill:${c}`),
      setAlpha: noop,
      line: noop,
      polyline: noop,
      rect: noop,
      ellipse: noop,
      disc: noop,
      text: noop,
      stamp: (label, at) => ops.push(`stamp:${label}@${at.x},${at.y}`),
      pixels: () => new Uint8ClampedArray(0),
      putPixels: noop,
      width: 10,
      height: 10,
    }
    return { ops, surface }
  }

  test('draws the upper-cased label in the mark colour at its anchor', () => {
    const { ops, surface } = recorder()
    renderCommands(surface, [stamp()], {})
    expect(ops).toEqual(['fill:#C4321E', 'stamp:ACTUAL@100,50'])
  })

  test('draws nothing for a stamp with no label or no anchor', () => {
    const { ops, surface } = recorder()
    renderCommands(surface, [stamp({ text: '' }), stamp({ points: [] })], {})
    expect(ops).toEqual([])
  })
})
