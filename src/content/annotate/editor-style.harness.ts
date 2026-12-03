import { vi } from 'vitest'
import {
  EMPTY_PRESETS,
  parsePresets,
  type AnnotationPresets,
  type AnnotationPresetsRepo,
} from '../../storage/annotation-presets-repo'
import { createStyleController } from './editor-style'
import type { ToolbarState } from './toolbar'

/**
 * Test fixture for `editor-style`: an in-memory presets repo with spies, and a
 * live toolbar state. Lives beside the test (not under a test glob) so both the
 * style tests and any future editor tests can share it.
 */
export function createEditorStyleHarness(initial: unknown = EMPTY_PRESETS) {
  let stored: AnnotationPresets = parsePresets(initial)

  const repo = {
    read: vi.fn(async () => stored),
    saveSlot: vi.fn(async (index: number, style) => {
      stored = { ...stored, slots: stored.slots.map((s, i) => (i === index ? style : s)) }
      return stored
    }),
    saveStampLabels: vi.fn(async (labels: readonly string[]) => {
      stored = { ...stored, stampLabels: labels }
      return stored
    }),
  } satisfies AnnotationPresetsRepo

  const state: ToolbarState = {
    tool: 'arrow',
    color: '#FF5A00',
    weight: 2,
    exportKind: 'png',
    stampLabel: 'Expected',
    cropMode: 'replace',
  }
  const restyle = vi.fn()
  const controller = createStyleController({ state, repo, restyle })
  return { controller, state, repo, restyle }
}
