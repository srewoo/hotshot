import { describe, expect, test } from 'vitest'
import { MAX_PRESET_NAME_CHARS, PALETTE_SIZE, USER_PRESET_SLOTS, WEIGHT_COUNT } from '../../shared/annotation-style'
import { PALETTE, WEIGHTS } from './palette'
import { PALETTE as TOOLBAR_PALETTE, WEIGHTS as TOOLBAR_WEIGHTS } from './toolbar'
import {
  BUILTIN_PRESETS,
  nextUserSlot,
  PRESET_SLOT_COUNT,
  presetStyle,
  resolvePresets,
  styleToPreset,
} from './style-presets'

describe('shared style constants', () => {
  test('match the real palette and weight ladder the storage layer validates against', () => {
    expect(PALETTE.length).toBe(PALETTE_SIZE)
    expect(WEIGHTS.length).toBe(WEIGHT_COUNT)
    expect(TOOLBAR_PALETTE).toBe(PALETTE)
    expect(TOOLBAR_WEIGHTS).toBe(WEIGHTS)
  })
})

describe('built-in presets', () => {
  test('ship Bug (red/heavy), Review (amber/medium), Note (blue/light)', () => {
    expect(BUILTIN_PRESETS.map((p) => p.name)).toEqual(['Bug', 'Review', 'Note'])
    expect(presetStyle(BUILTIN_PRESETS[0]!)).toEqual({ color: '#C4321E', weight: 7 })
    expect(presetStyle(BUILTIN_PRESETS[1]!)).toEqual({ color: '#D9A400', weight: 4 })
    expect(presetStyle(BUILTIN_PRESETS[2]!)).toEqual({ color: '#1F6FEB', weight: 2 })
  })

  test('every built-in is a valid index pair and fits the name limit', () => {
    for (const p of BUILTIN_PRESETS) {
      expect(p.colorIndex).toBeLessThan(PALETTE_SIZE)
      expect(p.weightIndex).toBeLessThan(WEIGHT_COUNT)
      expect(p.name.length).toBeLessThanOrEqual(MAX_PRESET_NAME_CHARS)
    }
  })

  test('slot count is built-ins plus user slots, and fits the digit row', () => {
    expect(PRESET_SLOT_COUNT).toBe(BUILTIN_PRESETS.length + USER_PRESET_SLOTS)
    expect(PRESET_SLOT_COUNT).toBeLessThanOrEqual(PALETTE_SIZE)
  })
})

describe('resolvePresets', () => {
  test('puts built-ins first and pads empty user slots with null', () => {
    const mine = { name: 'Mine', colorIndex: 0, weightIndex: 0 }
    const all = resolvePresets([mine])
    expect(all).toHaveLength(PRESET_SLOT_COUNT)
    expect(all[3]).toEqual(mine)
    expect(all[4]).toBeNull()
    expect(all[5]).toBeNull()
  })
})

describe('styleToPreset', () => {
  test('captures palette and weight indices', () => {
    expect(styleToPreset('X', PALETTE[3]!, WEIGHTS[1]!)).toEqual({
      name: 'X',
      colorIndex: 3,
      weightIndex: 1,
    })
  })

  test('refuses a colour or weight outside the palette instead of saving index -1', () => {
    expect(styleToPreset('X', '#123456', 2)).toBeNull()
    expect(styleToPreset('X', PALETTE[0]!, 99)).toBeNull()
  })
})

describe('nextUserSlot', () => {
  const p = { name: 'p', colorIndex: 0, weightIndex: 0 }

  test('fills the first empty slot', () => {
    expect(nextUserSlot([], null)).toBe(0)
    expect(nextUserSlot([p, null, p], 2)).toBe(1)
  })

  test('when full, rotates from the last written slot instead of always clobbering slot 0', () => {
    expect(nextUserSlot([p, p, p], null)).toBe(0)
    expect(nextUserSlot([p, p, p], 0)).toBe(1)
    expect(nextUserSlot([p, p, p], 2)).toBe(0)
  })
})
