import type { AnnotationPresetsRepo, PresetStyle } from '../../storage/annotation-presets-repo'
import type { AnnotationTool } from './command-list'
import { nextCropMode } from './crop'
import {
  BUILTIN_PRESETS,
  nextUserSlot,
  presetStyle,
  resolvePresets,
  styleToPreset,
} from './style-presets'
import { addCustomLabel, allStampLabels, cycleStampLabel } from './stamps'
import { buildToolbarExtras, type ToolbarExtras } from './toolbar-extras'
import type { ToolbarState } from './toolbar'

/**
 * Presets, stamp labels and crop mode: the editor's saved-style state.
 *
 * Owns what the second toolbar row shows and what persists. Kept out of
 * editor.ts, which is about wiring the editor together, and out of the row
 * itself, which is only DOM.
 *
 * Every storage failure is logged AND shown in the row: a preset the user
 * believes is saved but is not would be found out at the worst moment.
 */

export interface StyleDeps {
  readonly state: ToolbarState
  readonly repo: AnnotationPresetsRepo
  /** Applies colour/weight to the live style and any selected mark. */
  restyle(patch: { color?: string; weight?: number }): void
}

export interface StyleController {
  readonly extras: ToolbarExtras
  load(): Promise<void>
  applyPreset(index: number): void
  saveCurrent(slot?: number): Promise<void>
  /** A tool key pressed while its tool is already armed: cycle its variant. */
  repress(tool: AnnotationTool): void
  isTyping(): boolean
}

export function createStyleController(deps: StyleDeps): StyleController {
  const { state, repo } = deps
  let userSlots: readonly (PresetStyle | null)[] = []
  let customLabels: readonly string[] = []
  let lastWritten: number | null = null

  const extras = buildToolbarExtras({
    onPreset: (index, save) => {
      if (!save) return controller.applyPreset(index)
      if (index < BUILTIN_PRESETS.length) {
        return extras.setStatus('Built-in presets cannot be overwritten.', 'error')
      }
      void controller.saveCurrent(index - BUILTIN_PRESETS.length)
    },
    onStampCycle: () => cycleLabel(),
    onStampAdd: (raw) => void addLabel(raw),
    onCropCycle: () => cycleCrop(),
  })

  function report(message: string, error: unknown): void {
    console.error(`[Hotshot] ${message}: ${error instanceof Error ? error.message : String(error)}`)
    extras.setStatus(message, 'error')
  }

  function cycleLabel(): void {
    state.stampLabel = cycleStampLabel(allStampLabels(customLabels), state.stampLabel)
    extras.setStampLabel(state.stampLabel)
  }

  function cycleCrop(): void {
    state.cropMode = nextCropMode(state.cropMode)
    extras.setCropMode(state.cropMode)
  }

  async function addLabel(raw: string): Promise<void> {
    const result = addCustomLabel(customLabels, raw)
    if (!result.ok) return extras.setStatus(result.reason, 'error')
    try {
      const saved = await repo.saveStampLabels(result.labels)
      customLabels = saved.stampLabels
      state.stampLabel = result.labels[result.labels.length - 1] as string
      extras.setStampLabel(state.stampLabel)
      extras.setStatus(`Added "${state.stampLabel}"`, 'ok')
    } catch (error: unknown) {
      report('Could not save the label', error)
    }
  }

  const controller: StyleController = {
    extras,

    async load() {
      extras.setStampLabel(state.stampLabel)
      extras.setCropMode(state.cropMode)
      extras.setPresets(resolvePresets(userSlots))
      try {
        const stored = await repo.read()
        userSlots = stored.slots
        customLabels = stored.stampLabels
        extras.setPresets(resolvePresets(userSlots))
      } catch (error: unknown) {
        // The built-ins still work, so the editor is usable; say what is missing.
        report('Could not load your saved presets', error)
      }
    },

    applyPreset(index) {
      const preset = resolvePresets(userSlots)[index] ?? null
      if (!preset) {
        return extras.setStatus(`Preset ${index + 1} is empty - press U to save this style`, 'idle')
      }
      deps.restyle(presetStyle(preset))
      extras.setStatus(`Style: ${preset.name}`, 'ok')
    },

    async saveCurrent(slot) {
      const target = slot ?? nextUserSlot(userSlots, lastWritten)
      const position = BUILTIN_PRESETS.length + target + 1
      const style = styleToPreset(`Style ${position}`, state.color, state.weight)
      if (!style) return extras.setStatus('This colour is not in the palette - pick one first.', 'error')
      try {
        const saved = await repo.saveSlot(target, style)
        userSlots = saved.slots
        lastWritten = target
        extras.setPresets(resolvePresets(userSlots))
        extras.setStatus(`Saved to Shift+${position}`, 'ok')
      } catch (error: unknown) {
        report('Could not save the preset', error)
      }
    },

    repress(tool) {
      if (tool === 'stamp') cycleLabel()
      else if (tool === 'crop') cycleCrop()
    },

    isTyping: () => extras.isTyping(),
  }

  return controller
}
