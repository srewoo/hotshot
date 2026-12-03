// @vitest-environment happy-dom
import { beforeEach, describe, expect, test, vi } from 'vitest'
import { createCommandList } from '../annotate/command-list'
import type { Toast } from '../annotate/toast'
import { createSuggestController, type SuggestDeps } from './suggest-controller'
import type { Suggestion } from './find-suggestions'
import { redactedRects } from './redacted-rects'

/**
 * FR-45's contract: suggestions are reviewed, then applied as REAL redact
 * commands in one undo step; dismissal is per item; undo brings a suggestion
 * back for review; auto-apply is opt-in.
 */

const SUGGESTIONS: Suggestion[] = [
  { id: 's0', kind: 'email', rects: [{ x: 10, y: 10, width: 100, height: 20 }] },
  {
    id: 's1',
    kind: 'card',
    // A wrapped match: two boxes, one suggestion.
    rects: [
      { x: 10, y: 50, width: 80, height: 20 },
      { x: 10, y: 70, width: 40, height: 20 },
    ],
  },
]

const capture = { crop: { x: 0, y: 0, width: 400, height: 200 }, scale: { zoom: 1, dpr: 1 } }

function setup(overrides: Partial<SuggestDeps> = {}, suggestions = SUGGESTIONS) {
  const commands = createCommandList()
  const shown: string[] = []
  const toast: Toast = {
    element: document.createElement('div'),
    show: (message) => void shown.push(message),
  }
  const repaint = vi.fn()
  const controller = createSuggestController({
    commands,
    view: {
      box: () => ({ left: 0, top: 0, width: 400, height: 200 }),
      size: { width: 400, height: 200 },
    },
    capture,
    toast,
    repaint,
    autoApply: async () => false,
    colour: '#FF5A00',
    find: () => ({ suggestions, stop: 'complete', scanned: 3 }),
    ...overrides,
  })
  document.body.append(controller.node)
  return { controller, commands, shown, repaint }
}

const outlines = () => document.querySelectorAll('button[aria-label^="Dismiss"]')

beforeEach(() => {
  document.body.innerHTML = ''
})

describe('start', () => {
  test('shows a dashed outline per suggestion and announces how to act on them', async () => {
    const { controller, shown, commands } = setup()
    await controller.start()

    expect(controller.pendingCount()).toBe(2)
    expect(outlines()).toHaveLength(2)
    expect(shown.at(-1)).toContain('2 suggested redactions')
    expect(shown.at(-1)).toContain('X')
    // Nothing is destructive until the user says so.
    expect(commands.commands()).toEqual([])
  })

  test('is silent when there is nothing to suggest', async () => {
    const { controller, shown } = setup({}, [])
    await controller.start()
    expect(shown).toEqual([])
  })

  test('says so when the scan was cut short, even with no suggestions', async () => {
    const { controller, shown } = setup({
      find: () => ({ suggestions: [], stop: 'time-budget', scanned: 9 }),
    })
    await controller.start()
    expect(shown.at(-1)).toContain('too large to scan completely')
  })

  test('does nothing for a capture the page cannot be mapped onto', async () => {
    const find = vi.fn()
    const { controller } = setup({ capture: null, find })
    await controller.start()
    expect(find).not.toHaveBeenCalled()
  })
})

describe('applyAll', () => {
  test('adds real redact commands — one per box — and repaints', async () => {
    const { controller, commands, repaint } = setup()
    await controller.start()
    controller.applyAll()

    const marks = commands.commands()
    expect(marks.map((c) => c.tool)).toEqual(['redact', 'redact', 'redact'])
    // Same shape the redact tool produces, so `redact.ts` renders it.
    expect(redactedRects(marks)).toEqual([
      { x: 10, y: 10, width: 100, height: 20 },
      { x: 10, y: 50, width: 80, height: 20 },
      { x: 10, y: 70, width: 40, height: 20 },
    ])
    expect(repaint).toHaveBeenCalled()
    expect(controller.pendingCount()).toBe(0)
    expect(outlines()).toHaveLength(0)
  })

  test('is ONE undo step, and undo returns the suggestions for review', async () => {
    const { controller, commands } = setup()
    await controller.start()
    controller.applyAll()

    commands.undo()
    controller.sync()
    expect(commands.commands()).toEqual([])
    expect(controller.pendingCount()).toBe(2)
    expect(outlines()).toHaveLength(2)

    commands.redo()
    controller.sync()
    expect(controller.pendingCount()).toBe(0)
  })

  test('leaves dismissed suggestions alone', async () => {
    const { controller, commands } = setup()
    await controller.start()
    ;(outlines()[0] as HTMLButtonElement).click()
    controller.applyAll()

    expect(commands.commands()).toHaveLength(2)
    expect(redactedRects(commands.commands())[0]?.y).toBe(50)
  })

  test('says so rather than doing nothing when there is nothing to apply', async () => {
    const { controller, shown, commands } = setup({}, [])
    await controller.start()
    controller.applyAll()
    expect(commands.canUndo()).toBe(false)
    expect(shown.at(-1)).toContain('No suggested redactions')
  })

  test('explains why it is unavailable on a full-page capture', () => {
    const { controller, shown } = setup({ capture: null })
    controller.applyAll()
    expect(shown.at(-1)).toContain('full-page')
  })
})

describe('dismiss', () => {
  test('removes one outline and keeps the rest', async () => {
    const { controller } = setup()
    await controller.start()
    ;(outlines()[0] as HTMLButtonElement).click()
    expect(controller.pendingCount()).toBe(1)
    expect(outlines()).toHaveLength(1)
  })

  test('a dismissal survives undo of an apply', async () => {
    const { controller, commands } = setup()
    await controller.start()
    ;(outlines()[0] as HTMLButtonElement).click()
    controller.applyAll()
    commands.undo()
    controller.sync()
    expect(controller.pendingCount()).toBe(1)
  })
})

describe('auto-apply', () => {
  test('applies on start when the user opted in, and says how to undo', async () => {
    const { controller, commands, shown } = setup({ autoApply: async () => true })
    await controller.start()
    expect(commands.commands()).toHaveLength(3)
    expect(shown.at(-1)).toContain('⌘Z')
  })

  test('does not apply when the setting is off', async () => {
    const { controller, commands } = setup({ autoApply: async () => false })
    await controller.start()
    expect(commands.commands()).toEqual([])
  })

  test('does not even ask when there is nothing to apply', async () => {
    const autoApply = vi.fn(async () => true)
    const { controller } = setup({ autoApply }, [])
    await controller.start()
    expect(autoApply).not.toHaveBeenCalled()
  })
})
