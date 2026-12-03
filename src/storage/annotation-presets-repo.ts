import type { StorageArea } from './token-repo'
import {
  MAX_PRESET_NAME_CHARS,
  MAX_STAMP_LABEL_CHARS,
  MAX_STAMP_LABELS,
  PALETTE_SIZE,
  USER_PRESET_SLOTS,
  WEIGHT_COUNT,
} from '../shared/annotation-style'

/**
 * Annotation style presets and custom stamp labels.
 *
 * Follows the settings-repo pattern: everything read back is validated, because
 * an older build, a hand-edited profile or a half-written record can put
 * anything here. Validation is PER ITEM rather than whole-object: one corrupt
 * slot should cost the user that slot, not their other presets and labels
 * (settings-repo needs `.catch` for the same reason).
 *
 * Its own storage key rather than a field on `Settings`: these are editor
 * state, written from the content script on every "save style", and folding
 * them into the settings object would make each preset save a read-modify-write
 * of destination and retention config the editor has no business touching.
 * Nothing here is sensitive, so the content script reads it directly.
 *
 * Validated by hand rather than with zod, deliberately: this module ships in
 * the editor chunk, and zod alone cost ~55 KB of it (PRD §6 budgets). Same
 * rules a zod schema would apply — trimmed, length- and range-checked, and
 * unknown keys rejected (`.strict()` semantics) — pinned by the repo tests.
 */

const KEY = 'hotshot.annotationPresets'

export interface PresetStyle {
  readonly name: string
  readonly colorIndex: number
  readonly weightIndex: number
}

const PRESET_KEYS: ReadonlySet<string> = new Set(['name', 'colorIndex', 'weightIndex'])

const isIndex = (value: unknown, size: number): value is number =>
  typeof value === 'number' && Number.isInteger(value) && value >= 0 && value < size

/** A trimmed, non-empty string of at most `max` characters, or null. */
function boundedText(value: unknown, max: number): string | null {
  if (typeof value !== 'string') return null
  const trimmed = value.trim()
  return trimmed.length >= 1 && trimmed.length <= max ? trimmed : null
}

/** Returns the validated style, or null for anything malformed or with extra keys. */
export function parsePresetStyle(raw: unknown): PresetStyle | null {
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) return null
  const record = raw as Record<string, unknown>
  if (Object.keys(record).some((key) => !PRESET_KEYS.has(key))) return null
  const name = boundedText(record.name, MAX_PRESET_NAME_CHARS)
  if (name === null) return null
  if (!isIndex(record.colorIndex, PALETTE_SIZE) || !isIndex(record.weightIndex, WEIGHT_COUNT)) {
    return null
  }
  return { name, colorIndex: record.colorIndex, weightIndex: record.weightIndex }
}

export const parseStampLabel = (raw: unknown): string | null =>
  boundedText(raw, MAX_STAMP_LABEL_CHARS)

export interface AnnotationPresets {
  /** Always exactly USER_PRESET_SLOTS long; null = empty slot. */
  readonly slots: readonly (PresetStyle | null)[]
  readonly stampLabels: readonly string[]
}

export const EMPTY_PRESETS: AnnotationPresets = {
  slots: Array.from({ length: USER_PRESET_SLOTS }, () => null),
  stampLabels: [],
}

/** Parses untrusted stored data, salvaging every valid item. */
export function parsePresets(raw: unknown): AnnotationPresets {
  if (typeof raw !== 'object' || raw === null) return EMPTY_PRESETS
  const record = raw as Record<string, unknown>

  const rawSlots: unknown[] = Array.isArray(record.slots) ? record.slots : []
  const slots = Array.from({ length: USER_PRESET_SLOTS }, (_, i) => {
    return parsePresetStyle(rawSlots[i])
  })

  const rawLabels: unknown[] = Array.isArray(record.stampLabels) ? record.stampLabels : []
  const stampLabels: string[] = []
  for (const candidate of rawLabels) {
    const label = parseStampLabel(candidate)
    if (label !== null && !stampLabels.includes(label)) stampLabels.push(label)
  }

  return { slots, stampLabels: stampLabels.slice(0, MAX_STAMP_LABELS) }
}

export interface AnnotationPresetsRepo {
  read(): Promise<AnnotationPresets>
  /** Writes one user slot. Throws on an invalid slot index or style - never clamps. */
  saveSlot(index: number, style: PresetStyle): Promise<AnnotationPresets>
  /** Replaces the custom stamp labels. Throws when any label is invalid. */
  saveStampLabels(labels: readonly string[]): Promise<AnnotationPresets>
}

export function createAnnotationPresetsRepo(area: StorageArea): AnnotationPresetsRepo {
  async function read(): Promise<AnnotationPresets> {
    const stored = await area.get([KEY])
    return parsePresets(stored[KEY])
  }

  async function write(next: AnnotationPresets): Promise<AnnotationPresets> {
    await area.set({ [KEY]: next })
    return next
  }

  return {
    read,

    async saveSlot(index, style) {
      if (!Number.isInteger(index) || index < 0 || index >= USER_PRESET_SLOTS) {
        throw new RangeError(`Preset slot ${index} does not exist.`)
      }
      const valid = parsePresetStyle(style)
      // Fail loudly: the input is never echoed (it is user-typed text).
      if (valid === null) throw new TypeError('That preset style is not valid.')
      const current = await read()
      const slots = current.slots.map((slot, i) => (i === index ? valid : slot))
      return write({ ...current, slots })
    },

    async saveStampLabels(labels) {
      if (labels.length > MAX_STAMP_LABELS) {
        throw new RangeError(`At most ${MAX_STAMP_LABELS} stamp labels can be saved.`)
      }
      const valid = labels.map(parseStampLabel)
      if (valid.some((label) => label === null)) {
        throw new TypeError('Every stamp label must be 1–' + MAX_STAMP_LABEL_CHARS + ' characters.')
      }
      return write({ ...(await read()), stampLabels: valid as string[] })
    },
  }
}
