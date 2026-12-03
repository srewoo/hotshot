import { describe, expect, test } from 'vitest'
import { keyIntent } from './editor-keys'
import { TOOLS } from './toolbar'

/**
 * Bindings added with blur, stamps, crop and presets (FR-44 audit, DESIGN
 * §7.2). X, Y, Q and W belong to the auto-redact and OCR work and must stay
 * free; bare S and C are reserved (S = re-enter selection, C = deliberately
 * unbound everywhere, because copy is always modified).
 */
describe('blur, stamp, crop and presets', () => {
  test('blur is G, stamp is I, crop is J', () => {
    expect(keyIntent({ code: 'KeyG' })).toEqual({ kind: 'tool', tool: 'blur' })
    expect(keyIntent({ code: 'KeyI' })).toEqual({ kind: 'tool', tool: 'stamp' })
    expect(keyIntent({ code: 'KeyJ' })).toEqual({ kind: 'tool', tool: 'crop' })
  })

  test('redact stays K: blur is not the secure option and must not take its key', () => {
    expect(keyIntent({ code: 'KeyK' })).toEqual({ kind: 'tool', tool: 'redact' })
  })

  test('U saves the live style into a preset slot', () => {
    expect(keyIntent({ code: 'KeyU' })).toEqual({ kind: 'savePreset' })
    expect(keyIntent({ code: 'KeyU', metaKey: true })).toBeNull()
  })

  test('Shift+1..6 apply presets while bare 1..6 stay the palette', () => {
    for (let i = 0; i < 6; i++) {
      expect(keyIntent({ code: `Digit${i + 1}`, shiftKey: true })).toEqual({
        kind: 'preset',
        index: i,
      })
      expect(keyIntent({ code: `Digit${i + 1}` })).toEqual({ kind: 'colour', index: i })
    }
  })

  test('Shift+digit beyond the preset slots is unbound, and Shift+0 still fits', () => {
    expect(keyIntent({ code: 'Digit7', shiftKey: true })).toBeNull()
    expect(keyIntent({ code: 'Digit0', shiftKey: true })).toEqual({ kind: 'fit' })
  })

  test('a modified Shift+digit belongs to the browser or OS, as ever', () => {
    expect(keyIntent({ code: 'Digit3', shiftKey: true, metaKey: true })).toBeNull()
    expect(keyIntent({ code: 'Digit3', shiftKey: true, altKey: true })).toBeNull()
  })

  test('KeyY stays reserved and unbound', () => {
    expect(keyIntent({ code: 'KeyY' })).toBeNull()
  })

  test.each(['KeyX', 'KeyQ', 'KeyW'])(
    '%s belongs to the text/suggestion feature, never to a tool',
    (code) => {
      expect(keyIntent({ code })?.kind).not.toBe('tool')
    },
  )

  test.each(['KeyS', 'KeyC'])('%s stays unbound: DESIGN §7.2 reserves it', (code) => {
    expect(keyIntent({ code })).toBeNull()
  })

  test('every bare letter binding in the editor is unique and none is a reserved key', () => {
    const letters = [...TOOLS.map((t) => t.code), 'KeyU']
    expect(new Set(letters).size).toBe(letters.length)
    const reserved = ['X', 'Y', 'Q', 'W', 'S', 'C', 'R', 'D', 'E', 'M', 'V', 'P', 'Z']
    for (const key of reserved) expect(letters).not.toContain(`Key${key}`)
  })

  test('the toolbar tooltip key matches the bound code for every tool', () => {
    for (const spec of TOOLS) expect(spec.code).toBe(`Key${spec.key}`)
  })

  test('blur warns that it is not secure and points at Redact', () => {
    const blur = TOOLS.find((t) => t.tool === 'blur')
    expect(blur?.hint).toMatch(/NOT secure/)
    expect(blur?.hint).toMatch(/Redact \(K\)/)
  })
})
