import { describe, expect, test } from 'vitest'
import { createCommandList, type AnnotationCommand } from './command-list'

/**
 * PRD FR-10 / review finding B4.
 *
 * Undo is a COMMAND LIST, never raster snapshots: 20 snapshots of a large
 * capture is ~640 MB, which is how the original memory budget became
 * impossible. A command is a description of a mark, not a copy of the canvas.
 */

const arrow = (id: string): AnnotationCommand => ({
  id,
  tool: 'arrow',
  color: '#FF5A00',
  weight: 2,
  points: [
    { x: 0, y: 0 },
    { x: 10, y: 10 },
  ],
})

const badge = (id: string): AnnotationCommand => ({
  id,
  tool: 'number',
  color: '#FF5A00',
  weight: 2,
  points: [{ x: 5, y: 5 }],
})

describe('command list', () => {
  test('starts empty', () => {
    const list = createCommandList()
    expect(list.commands()).toEqual([])
    expect(list.canUndo()).toBe(false)
    expect(list.canRedo()).toBe(false)
  })

  test('records commands in order', () => {
    const list = createCommandList()
    list.push(arrow('a'))
    list.push(arrow('b'))
    expect(list.commands().map((c) => c.id)).toEqual(['a', 'b'])
  })

  test('undo removes the most recent command', () => {
    const list = createCommandList()
    list.push(arrow('a'))
    list.push(arrow('b'))
    list.undo()
    expect(list.commands().map((c) => c.id)).toEqual(['a'])
  })

  test('redo restores an undone command', () => {
    const list = createCommandList()
    list.push(arrow('a'))
    list.undo()
    list.redo()
    expect(list.commands().map((c) => c.id)).toEqual(['a'])
  })

  test('a new command after undo discards the redo branch', () => {
    // Standard editor behaviour: branching history surprises people.
    const list = createCommandList()
    list.push(arrow('a'))
    list.push(arrow('b'))
    list.undo()
    list.push(arrow('c'))
    expect(list.commands().map((c) => c.id)).toEqual(['a', 'c'])
    expect(list.canRedo()).toBe(false)
  })

  test('undo on an empty list is a no-op rather than an error', () => {
    const list = createCommandList()
    expect(() => list.undo()).not.toThrow()
    expect(list.commands()).toEqual([])
  })

  test('redo with nothing undone is a no-op', () => {
    const list = createCommandList()
    list.push(arrow('a'))
    list.redo()
    expect(list.commands().map((c) => c.id)).toEqual(['a'])
  })

  test('keeps at least 20 levels of undo (FR-10)', () => {
    const list = createCommandList()
    for (let i = 0; i < 25; i++) list.push(arrow(`a${i}`))
    for (let i = 0; i < 20; i++) list.undo()
    expect(list.commands()).toHaveLength(5)
  })

  test('remove deletes a specific command by id', () => {
    const list = createCommandList()
    list.push(arrow('a'))
    list.push(arrow('b'))
    list.push(arrow('c'))
    list.remove('b')
    expect(list.commands().map((c) => c.id)).toEqual(['a', 'c'])
  })

  test('removing is itself undoable', () => {
    const list = createCommandList()
    list.push(arrow('a'))
    list.remove('a')
    list.undo()
    expect(list.commands().map((c) => c.id)).toEqual(['a'])
  })
})

describe('numbered badges (FR-8)', () => {
  test('numbers badges in the order they were placed', () => {
    const list = createCommandList()
    list.push(badge('x'))
    list.push(arrow('a'))
    list.push(badge('y'))
    expect(list.badgeNumbers()).toEqual({ x: 1, y: 2 })
  })

  test('renumbers after a badge is deleted', () => {
    // FR-8: badges auto-increment AND renumber on delete. A gap in the
    // sequence makes the screenshot wrong, not just untidy.
    const list = createCommandList()
    list.push(badge('x'))
    list.push(badge('y'))
    list.push(badge('z'))
    list.remove('y')
    expect(list.badgeNumbers()).toEqual({ x: 1, z: 2 })
  })

  test('renumbers after undo', () => {
    const list = createCommandList()
    list.push(badge('x'))
    list.push(badge('y'))
    list.undo()
    expect(list.badgeNumbers()).toEqual({ x: 1 })
  })

  test('ignores non-badge commands when numbering', () => {
    const list = createCommandList()
    list.push(arrow('a'))
    list.push(badge('x'))
    expect(list.badgeNumbers()).toEqual({ x: 1 })
  })
})

describe('replace', () => {
  const moved = (id: string): AnnotationCommand => ({
    ...arrow(id),
    points: [
      { x: 100, y: 100 },
      { x: 140, y: 160 },
    ],
  })

  test('rewrites a mark in place', () => {
    const list = createCommandList()
    list.push(arrow('a'))
    list.replace(moved('a'))
    expect(list.commands()).toEqual([moved('a')])
  })

  test('keeps draw order, so an edited mark does not jump to the front', () => {
    const list = createCommandList()
    list.push(arrow('a'))
    list.push(arrow('b'))
    list.replace(moved('a'))
    expect(list.commands().map((c) => c.id)).toEqual(['a', 'b'])
  })

  /**
   * The reason `replace` exists at all. Remove-then-add would move an edited
   * badge to the end of the list and silently renumber every badge after it —
   * FR-8's exact failure, where the screenshot becomes wrong rather than
   * untidy just because someone nudged a badge.
   */
  test('moving a badge does not renumber the sequence', () => {
    const list = createCommandList()
    list.push(badge('x'))
    list.push(badge('y'))
    list.push(badge('z'))
    list.replace({ ...badge('x'), points: [{ x: 400, y: 400 }] })
    expect(list.badgeNumbers()).toEqual({ x: 1, y: 2, z: 3 })
  })

  test('is undoable, back to the mark as it was drawn', () => {
    const list = createCommandList()
    list.push(arrow('a'))
    list.replace(moved('a'))
    list.undo()
    expect(list.commands()).toEqual([arrow('a')])
    expect(list.canRedo()).toBe(true)
  })

  test('redo re-applies the edit', () => {
    const list = createCommandList()
    list.push(arrow('a'))
    list.replace(moved('a'))
    list.undo()
    list.redo()
    expect(list.commands()).toEqual([moved('a')])
  })

  test('successive edits each undo one step, so a drag then a recolour rewinds twice', () => {
    const list = createCommandList()
    list.push(arrow('a'))
    list.replace(moved('a'))
    list.replace({ ...moved('a'), color: '#1F6FEB' })
    expect(list.commands()[0]?.color).toBe('#1F6FEB')
    list.undo()
    expect(list.commands()[0]?.color).toBe('#FF5A00')
    list.undo()
    expect(list.commands()).toEqual([arrow('a')])
  })

  test('an edit to a mark that was never added is ignored', () => {
    const list = createCommandList()
    list.push(arrow('a'))
    list.replace(moved('ghost'))
    expect(list.commands()).toEqual([arrow('a')])
  })

  test('an edit does not resurrect a deleted mark', () => {
    const list = createCommandList()
    list.push(arrow('a'))
    list.remove('a')
    list.replace(moved('a'))
    expect(list.commands()).toEqual([])
  })

  test('a new edit after undo discards the redo branch', () => {
    const list = createCommandList()
    list.push(arrow('a'))
    list.replace(moved('a'))
    list.undo()
    list.replace({ ...arrow('a'), weight: 7 })
    expect(list.canRedo()).toBe(false)
    expect(list.commands()[0]?.weight).toBe(7)
  })
})

describe('grouped additions (FR-45)', () => {
  const redact = (id: string) => ({ ...arrow(id), tool: 'redact' as const })

  test('a group is added in order and undone as one step', () => {
    const list = createCommandList()
    list.push(arrow('a'))
    list.pushGroup([redact('r1'), redact('r2'), redact('r3')])
    expect(list.commands().map((c) => c.id)).toEqual(['a', 'r1', 'r2', 'r3'])

    list.undo()
    expect(list.commands().map((c) => c.id)).toEqual(['a'])
    list.redo()
    expect(list.commands().map((c) => c.id)).toEqual(['a', 'r1', 'r2', 'r3'])
  })

  test('an empty group records nothing, so it cannot cost an undo step', () => {
    const list = createCommandList()
    list.push(arrow('a'))
    list.pushGroup([])
    expect(list.canUndo()).toBe(true)
    list.undo()
    expect(list.commands()).toEqual([])
  })

  test('a member of a group can still be edited or removed individually', () => {
    const list = createCommandList()
    list.pushGroup([redact('r1'), redact('r2')])
    list.remove('r1')
    expect(list.commands().map((c) => c.id)).toEqual(['r2'])
  })
})
