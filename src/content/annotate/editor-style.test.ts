// @vitest-environment happy-dom
import { beforeEach, describe, expect, test, vi } from 'vitest'
import { createEditorStyleHarness } from './editor-style.harness'

/** Presets, stamp labels and crop mode as the editor drives them. */

let h: ReturnType<typeof createEditorStyleHarness>

beforeEach(async () => {
  h = createEditorStyleHarness()
  await h.controller.load()
})

const status = () => h.controller.extras.element.querySelector('[role=status]')?.textContent

describe('applying presets', () => {
  test('a built-in applies its colour and weight through restyle', () => {
    h.controller.applyPreset(0)
    expect(h.restyle).toHaveBeenCalledWith({ color: '#C4321E', weight: 7 })
    expect(status()).toBe('Style: Bug')
  })

  test('an empty user slot says how to fill it and restyles nothing', () => {
    h.controller.applyPreset(4)
    expect(h.restyle).not.toHaveBeenCalled()
    expect(status()).toMatch(/press U/)
  })

  test('a slot past the end is treated as empty, not a crash', () => {
    expect(() => h.controller.applyPreset(99)).not.toThrow()
    expect(h.restyle).not.toHaveBeenCalled()
  })
})

describe('saving presets', () => {
  test('U saves the live style to the first empty user slot, persisted', async () => {
    h.state.color = '#3FA46A'
    h.state.weight = 4
    await h.controller.saveCurrent()
    expect(h.repo.saveSlot).toHaveBeenCalledWith(0, { name: 'Style 4', colorIndex: 3, weightIndex: 1 })
    expect(status()).toBe('Saved to Shift+4')
    h.controller.applyPreset(3)
    expect(h.restyle).toHaveBeenCalledWith({ color: '#3FA46A', weight: 4 })
  })

  test('saving a colour outside the palette is refused with a message and writes nothing', async () => {
    h.state.color = '#123456'
    await h.controller.saveCurrent()
    expect(h.repo.saveSlot).not.toHaveBeenCalled()
    expect(status()).toMatch(/not in the palette/)
  })

  test('a storage failure is logged and shown, never swallowed', async () => {
    const error = vi.spyOn(console, 'error').mockImplementation(() => {})
    h.repo.saveSlot.mockRejectedValueOnce(new Error('quota'))
    await h.controller.saveCurrent()
    expect(status()).toBe('Could not save the preset')
    expect(error).toHaveBeenCalled()
    error.mockRestore()
  })

  test('Alt+click on a built-in chip refuses to overwrite it', () => {
    const chips = h.controller.extras.element.querySelectorAll('button')
    chips[0]?.dispatchEvent(new MouseEvent('click', { altKey: true }))
    expect(h.repo.saveSlot).not.toHaveBeenCalled()
    expect(status()).toMatch(/cannot be overwritten/)
  })

  test('Alt+click on a user chip saves into exactly that slot', async () => {
    const chips = h.controller.extras.element.querySelectorAll('button')
    chips[5]?.dispatchEvent(new MouseEvent('click', { altKey: true }))
    await vi.waitFor(() => expect(h.repo.saveSlot).toHaveBeenCalledWith(2, expect.anything()))
  })

  test('saved presets are loaded from storage on open', async () => {
    const stored = createEditorStyleHarness({
      slots: [null, { name: 'Mine', colorIndex: 5, weightIndex: 0 }, null],
      stampLabels: ['Repro'],
    })
    await stored.controller.load()
    stored.controller.applyPreset(4)
    expect(stored.restyle).toHaveBeenCalledWith({ color: '#0E0E0D', weight: 2 })
  })

  test('a failed load still leaves the built-ins working, and says so', async () => {
    const error = vi.spyOn(console, 'error').mockImplementation(() => {})
    const broken = createEditorStyleHarness()
    broken.repo.read.mockRejectedValueOnce(new Error('denied'))
    await broken.controller.load()
    expect(broken.controller.extras.element.querySelector('[role=status]')?.textContent).toMatch(
      /Could not load/,
    )
    broken.controller.applyPreset(1)
    expect(broken.restyle).toHaveBeenCalledWith({ color: '#D9A400', weight: 4 })
    error.mockRestore()
  })
})

describe('re-pressing an armed tool', () => {
  test('stamp cycles its label through the built-ins', () => {
    expect(h.state.stampLabel).toBe('Expected')
    h.controller.repress('stamp')
    expect(h.state.stampLabel).toBe('Actual')
  })

  test('crop cycles its mode', () => {
    h.controller.repress('crop')
    expect(h.state.cropMode).toBe('extract-download')
  })

  test('other tools do nothing', () => {
    h.controller.repress('arrow')
    expect(h.state.stampLabel).toBe('Expected')
    expect(h.state.cropMode).toBe('replace')
  })
})

describe('custom stamp labels', () => {
  function typeLabel(value: string): void {
    const el = h.controller.extras.element
    const add = [...el.querySelectorAll('button')].find((b) => b.textContent === '+')
    add?.click()
    const input = el.querySelector('input') as HTMLInputElement
    input.value = value
    input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter' }))
  }

  test('a new label is persisted, selected, and joins the cycle after the built-ins', async () => {
    typeLabel('Repro step')
    await vi.waitFor(() => expect(h.state.stampLabel).toBe('Repro step'))
    expect(h.repo.saveStampLabels).toHaveBeenCalledWith(['Repro step'])
    h.state.stampLabel = 'After'
    h.controller.repress('stamp')
    expect(h.state.stampLabel).toBe('Repro step')
  })

  test('a duplicate or blank label is refused with a reason and not persisted', () => {
    typeLabel('bug')
    expect(h.repo.saveStampLabels).not.toHaveBeenCalled()
    expect(status()).toMatch(/already exists/)
  })

  test('the label field owns the keyboard while it is open', () => {
    expect(h.controller.isTyping()).toBe(false)
    const add = [...h.controller.extras.element.querySelectorAll('button')].find(
      (b) => b.textContent === '+',
    )
    add?.click()
    expect(h.controller.isTyping()).toBe(true)
    const input = h.controller.extras.element.querySelector('input') as HTMLInputElement
    input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }))
    expect(h.controller.isTyping()).toBe(false)
  })

  test('keys typed into the field do not reach the window keymap', () => {
    document.body.append(h.controller.extras.element)
    const seen = vi.fn()
    window.addEventListener('keydown', seen)
    const input = h.controller.extras.element.querySelector('input') as HTMLInputElement
    input.dispatchEvent(new KeyboardEvent('keydown', { key: 'g', bubbles: true }))
    window.removeEventListener('keydown', seen)
    expect(seen).not.toHaveBeenCalled()
  })
})
