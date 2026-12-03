import { USER_PRESET_SLOTS } from '../../shared/annotation-style'
import type { PresetStyle } from '../../storage/annotation-presets-repo'
import { PALETTE, WEIGHTS } from './palette'

/**
 * Style presets: a saved colour + stroke weight, applied in one keypress.
 *
 * The editor has no text-size control (free text is a fixed 15px), so a preset
 * is colour and weight only. The first three slots are built in and fixed - the
 * three styles a bug report actually needs - and the rest are the user's.
 * Applied with Shift+1..6 (see editor-keys), saved with `U`.
 */

export const BUILTIN_PRESETS: readonly PresetStyle[] = [
  // Red, heaviest: "this is wrong".
  { name: 'Bug', colorIndex: 1, weightIndex: 2 },
  // Amber, medium: "look at this".
  { name: 'Review', colorIndex: 2, weightIndex: 1 },
  // Blue, lightest: "for context".
  { name: 'Note', colorIndex: 4, weightIndex: 0 },
]

export const PRESET_SLOT_COUNT = BUILTIN_PRESETS.length + USER_PRESET_SLOTS

/** All slots in key order: built-ins, then the user's (null = empty). */
export function resolvePresets(
  user: readonly (PresetStyle | null)[],
): readonly (PresetStyle | null)[] {
  return [...BUILTIN_PRESETS, ...Array.from({ length: USER_PRESET_SLOTS }, (_, i) => user[i] ?? null)]
}

/** The concrete colour and weight a preset stands for. */
export function presetStyle(preset: PresetStyle): { color: string; weight: number } {
  return {
    color: PALETTE[preset.colorIndex] as string,
    weight: WEIGHTS[preset.weightIndex] as number,
  }
}

/**
 * Captures the live style as a preset, or null when it does not match the
 * palette (a stale colour from an older build must not be saved as index -1).
 */
export function styleToPreset(name: string, color: string, weight: number): PresetStyle | null {
  const colorIndex = PALETTE.indexOf(color)
  const weightIndex = WEIGHTS.indexOf(weight)
  if (colorIndex === -1 || weightIndex === -1) return null
  return { name, colorIndex, weightIndex }
}

/**
 * Which user slot `U` writes to: the first empty one, else the slot after the
 * one written last, so repeated saves rotate instead of always clobbering slot 1.
 */
export function nextUserSlot(user: readonly (PresetStyle | null)[], lastWritten: number | null): number {
  const empty = Array.from({ length: USER_PRESET_SLOTS }, (_, i) => i).find((i) => !user[i])
  if (empty !== undefined) return empty
  return lastWritten === null ? 0 : (lastWritten + 1) % USER_PRESET_SLOTS
}
