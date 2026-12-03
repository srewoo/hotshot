import { beforeEach, describe, expect, test } from 'vitest'
import {
  parsePresetStyle,
  parseStampLabel,
  createAnnotationPresetsRepo,
  EMPTY_PRESETS,
  parsePresets,
} from './annotation-presets-repo'
import type { StorageArea } from './token-repo'

function fakeArea(): StorageArea & { data: Record<string, unknown> } {
  const data: Record<string, unknown> = {}
  return {
    data,
    async get(keys) {
      const out: Record<string, unknown> = {}
      for (const k of keys) if (k in data) out[k] = data[k]
      return out
    },
    async set(items) {
      Object.assign(data, items)
    },
    async remove(keys) {
      for (const k of keys) delete data[k]
    },
  }
}

const mine = { name: 'Mine', colorIndex: 1, weightIndex: 2 }

describe('parsePresets', () => {
  test.each([undefined, null, 'x', 42])('%j falls back to empty', (raw) => {
    expect(parsePresets(raw)).toEqual(EMPTY_PRESETS)
  })

  test('always yields exactly three user slots, padding or truncating', () => {
    expect(parsePresets({ slots: [mine] }).slots).toEqual([mine, null, null])
    expect(parsePresets({ slots: [mine, mine, mine, mine, mine] }).slots).toHaveLength(3)
  })

  test('one corrupt slot costs that slot only', () => {
    const parsed = parsePresets({
      slots: [{ name: 'ok', colorIndex: 0, weightIndex: 0 }, { colorIndex: 99 }, mine],
      stampLabels: ['Keep'],
    })
    expect(parsed.slots[0]?.name).toBe('ok')
    expect(parsed.slots[1]).toBeNull()
    expect(parsed.slots[2]).toEqual(mine)
    expect(parsed.stampLabels).toEqual(['Keep'])
  })

  test.each([
    { name: '', colorIndex: 0, weightIndex: 0 },
    { name: 'x', colorIndex: 6, weightIndex: 0 },
    { name: 'x', colorIndex: -1, weightIndex: 0 },
    { name: 'x', colorIndex: 0, weightIndex: 3 },
    { name: 'x', colorIndex: 0.5, weightIndex: 0 },
    { name: 'x'.repeat(17), colorIndex: 0, weightIndex: 0 },
    { name: 'x', colorIndex: 0, weightIndex: 0, extra: true },
  ])('rejects an out-of-range or unknown-field slot %j', (slot) => {
    expect(parsePresets({ slots: [slot] }).slots[0]).toBeNull()
  })

  test('labels are validated individually, deduplicated and capped', () => {
    const many = Array.from({ length: 20 }, (_, i) => `L${i}`)
    expect(
      parsePresets({ stampLabels: ['a', 'a', '', 7, 'x'.repeat(25), 'b'] }).stampLabels,
    ).toEqual(['a', 'b'])
    expect(parsePresets({ stampLabels: many }).stampLabels).toHaveLength(8)
  })
})

describe('annotation presets repo', () => {
  let area: ReturnType<typeof fakeArea>
  beforeEach(() => {
    area = fakeArea()
  })

  test('reads empty defaults when nothing is stored', async () => {
    expect(await createAnnotationPresetsRepo(area).read()).toEqual(EMPTY_PRESETS)
  })

  test('saves a slot and reads it back, leaving the others alone', async () => {
    const repo = createAnnotationPresetsRepo(area)
    await repo.saveSlot(1, mine)
    expect((await repo.read()).slots).toEqual([null, mine, null])
  })

  test('refuses a bad slot index loudly rather than clamping', async () => {
    const repo = createAnnotationPresetsRepo(area)
    await expect(repo.saveSlot(3, mine)).rejects.toThrow(RangeError)
    await expect(repo.saveSlot(-1, mine)).rejects.toThrow(RangeError)
    expect(area.data).toEqual({})
  })

  test('refuses an invalid style and writes nothing', async () => {
    const repo = createAnnotationPresetsRepo(area)
    await expect(repo.saveSlot(0, { ...mine, colorIndex: 9 })).rejects.toThrow()
    expect(area.data).toEqual({})
  })

  test('saving labels keeps the slots, and rejects bad labels loudly', async () => {
    const repo = createAnnotationPresetsRepo(area)
    await repo.saveSlot(0, mine)
    await repo.saveStampLabels(['Repro step'])
    const read = await repo.read()
    expect(read.stampLabels).toEqual(['Repro step'])
    expect(read.slots[0]).toEqual(mine)
    await expect(repo.saveStampLabels([''])).rejects.toThrow()
    await expect(repo.saveStampLabels(Array(9).fill('x'))).rejects.toThrow()
  })

  test('survives a corrupt record in storage', async () => {
    area.data['hotshot.annotationPresets'] = 'garbage'
    expect(await createAnnotationPresetsRepo(area).read()).toEqual(EMPTY_PRESETS)
  })
})

describe('hand validation keeps zod .strict() semantics', () => {
  test('rejects unknown keys, non-integers and out-of-range indices', () => {
    const ok = { name: 'Mine', colorIndex: 0, weightIndex: 0 }
    expect(parsePresetStyle(ok)).toEqual(ok)
    expect(parsePresetStyle({ ...ok, extra: 1 })).toBeNull()
    expect(parsePresetStyle({ ...ok, colorIndex: 1.5 })).toBeNull()
    expect(parsePresetStyle({ ...ok, weightIndex: -1 })).toBeNull()
    expect(parsePresetStyle([ok])).toBeNull()
  })

  test('trims names and labels and enforces their lengths', () => {
    expect(parsePresetStyle({ name: '  Mine  ', colorIndex: 0, weightIndex: 0 })?.name).toBe('Mine')
    expect(parsePresetStyle({ name: '   ', colorIndex: 0, weightIndex: 0 })).toBeNull()
    expect(parseStampLabel('x'.repeat(25))).toBeNull()
    expect(parseStampLabel(' Bug ')).toBe('Bug')
  })
})
