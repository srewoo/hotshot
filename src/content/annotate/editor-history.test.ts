import { describe, expect, test } from 'vitest'
import { createEditorHistory, MAX_DESTRUCTIVE_SNAPSHOTS } from './editor-history'
import type { AnnotationCommand } from './command-list'

/** PRD FR-10 / FR-12: at most 3 destructive snapshots; the 4th undo is refused, loudly. */

const mark = (id: string): AnnotationCommand => ({
  id,
  tool: 'rect',
  color: '#000',
  weight: 2,
  points: [
    { x: 0, y: 0 },
    { x: 5, y: 5 },
  ],
})

describe('editor history', () => {
  test('behaves as a plain command list before any crop', () => {
    const h = createEditorHistory<string>()
    h.push(mark('a'))
    h.push(mark('b'))
    h.undo()
    expect(h.commands().map((c) => c.id)).toEqual(['a'])
    expect(h.canRedo()).toBe(true)
    expect(h.restoreBaseline()).toEqual({ kind: 'nothing' })
  })

  test('a crop starts a fresh list on the new baseline and keeps the old one restorable', () => {
    const h = createEditorHistory<string>()
    h.push(mark('a'))
    expect(h.pushBaseline('original')).toEqual([])
    expect(h.commands()).toEqual([])
    h.push(mark('after-crop'))
    h.undo()

    expect(h.restoreBaseline()).toEqual({ kind: 'restored', bitmap: 'original' })
    // The marks drawn before the crop come back, exactly as they were.
    expect(h.commands().map((c) => c.id)).toEqual(['a'])
  })

  test('marks after a crop undo normally and never touch the snapshot', () => {
    const h = createEditorHistory<string>()
    h.pushBaseline('b0')
    h.push(mark('x'))
    h.undo()
    expect(h.canUndo()).toBe(false)
    expect(h.snapshotCount()).toBe(1)
  })

  test('retains at most three snapshots and hands back the evicted one to release', () => {
    const h = createEditorHistory<string>()
    expect(MAX_DESTRUCTIVE_SNAPSHOTS).toBe(3)
    expect(h.pushBaseline('b0')).toEqual([])
    expect(h.pushBaseline('b1')).toEqual([])
    expect(h.pushBaseline('b2')).toEqual([])
    expect(h.pushBaseline('b3')).toEqual(['b0'])
    expect(h.snapshotCount()).toBe(3)
  })

  test('undoing past the oldest retained snapshot is refused with a named message', () => {
    const h = createEditorHistory<string>()
    for (const b of ['b0', 'b1', 'b2', 'b3']) h.pushBaseline(b)

    expect(h.restoreBaseline()).toEqual({ kind: 'restored', bitmap: 'b3' })
    expect(h.restoreBaseline()).toEqual({ kind: 'restored', bitmap: 'b2' })
    expect(h.restoreBaseline()).toEqual({ kind: 'restored', bitmap: 'b1' })
    const refused = h.restoreBaseline()
    expect(refused.kind).toBe('refused')
    if (refused.kind === 'refused') expect(refused.message).toMatch(/last 3 crops/)
  })

  test('with no crop ever evicted, an exhausted stack is a plain nothing, not a refusal', () => {
    const h = createEditorHistory<string>()
    h.pushBaseline('b0')
    h.restoreBaseline()
    expect(h.restoreBaseline()).toEqual({ kind: 'nothing' })
  })

  test('step badge numbers are derived from the current list only', () => {
    const h = createEditorHistory<string>()
    h.push({ ...mark('n1'), tool: 'number' })
    h.pushBaseline('b0')
    h.push({ ...mark('n2'), tool: 'number' })
    expect(h.badgeNumbers()).toEqual({ n2: 1 })
    h.restoreBaseline()
    expect(h.badgeNumbers()).toEqual({ n1: 1 })
  })
})
