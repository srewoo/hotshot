import { el, TOKENS } from '../overlay/overlay-chrome'
import { MAX_STAMP_LABEL_CHARS } from '../../shared/annotation-style'
import type { PresetStyle } from '../../storage/annotation-presets-repo'
import { CROP_MODE_LABEL, type CropMode } from './crop'
import { PALETTE, WEIGHTS } from './palette'
import { PRESET_SLOT_COUNT } from './style-presets'

/**
 * The toolbar's second row: style presets, the stamp label, and crop mode.
 *
 * A row of its own, above the main bar, because the main bar already carries
 * twelve tools, six swatches and the export controls - appending three more
 * groups made it wider than a laptop viewport. It is pure DOM with callbacks;
 * the logic (what a preset means, where labels are stored) is in
 * `editor-style`.
 */

export interface ExtrasHandlers {
  /** A preset chip was clicked; `save` is true for Alt+click (write the live style into it). */
  onPreset(index: number, save: boolean): void
  onStampCycle(): void
  onStampAdd(label: string): void
  onCropCycle(): void
}

export type StatusTone = 'ok' | 'error' | 'idle'

export interface ToolbarExtras {
  readonly element: HTMLDivElement
  setPresets(presets: readonly (PresetStyle | null)[]): void
  setStampLabel(label: string): void
  setCropMode(mode: CropMode): void
  setStatus(message: string, tone: StatusTone): void
  /** True while the label field owns the keyboard, so tool keys must stand down. */
  isTyping(): boolean
}

const CROP_SHORT: Record<CropMode, string> = {
  replace: '⌗ replace',
  'extract-download': '⌗ → file',
  'extract-copy': '⌗ → clipboard',
}

function chip(text: string, title: string): HTMLButtonElement {
  const button = el('button', {
    minWidth: '24px',
    height: '24px',
    padding: '0 6px',
    border: `1px solid ${TOKENS.ruleOuter}`,
    borderRadius: '3px',
    background: 'transparent',
    color: TOKENS.graphite25,
    font: `500 11px/1 ${TOKENS.mono}`,
    cursor: 'pointer',
  })
  button.type = 'button'
  button.textContent = text
  button.title = title
  return button
}

function buildRow(): HTMLDivElement {
  return el('div', {
    position: 'fixed',
    height: '32px',
    display: 'flex',
    alignItems: 'center',
    gap: '4px',
    padding: '4px',
    boxSizing: 'border-box',
    borderRadius: '4px',
    background: TOKENS.graphite950,
    boxShadow: `0 0 0 1px ${TOKENS.ruleOuter}, 0 6px 16px rgba(0,0,0,.28)`,
    zIndex: '2',
  })
}

/** One chip per preset slot; their look is set later by `paintPresets`. */
function buildPresetChips(handlers: ExtrasHandlers): HTMLButtonElement[] {
  return Array.from({ length: PRESET_SLOT_COUNT }, (_, index) => {
    const button = chip(String(index + 1), '')
    button.addEventListener('click', (event) => handlers.onPreset(index, event.altKey))
    return button
  })
}

function paintPresets(
  chips: readonly HTMLButtonElement[],
  presets: readonly (PresetStyle | null)[],
): void {
  chips.forEach((button, index) => {
    const preset = presets[index] ?? null
    const keyHint = `Shift+${index + 1}`
    const owner = index < 3 ? 'built in' : 'Alt+click saves the current style here'
    if (!preset) {
      button.style.background = 'transparent'
      button.style.color = TOKENS.graphite400
      button.title = `Empty preset slot (${keyHint}) - ${owner}`
      return
    }
    button.style.background = PALETTE[preset.colorIndex] as string
    // The amber swatch needs dark ink or its digit disappears.
    button.style.color = preset.colorIndex === 2 ? '#0E0E0D' : '#FFFFFF'
    button.style.borderBottom = `${WEIGHTS[preset.weightIndex]}px solid rgba(255,255,255,.85)`
    button.title = `${preset.name} (${keyHint}) - ${owner}`
  })
}

interface LabelField {
  readonly input: HTMLInputElement
  readonly open: HTMLButtonElement
}

/** The "+" chip and its inline field for a custom stamp label. */
function buildLabelField(onAdd: (label: string) => void): LabelField {
  const open = chip('+', 'Add a custom stamp label')
  const input = el('input', {
    display: 'none',
    width: '110px',
    height: '24px',
    boxSizing: 'border-box',
    padding: '0 6px',
    border: `1px solid ${TOKENS.flare}`,
    borderRadius: '3px',
    background: 'transparent',
    color: TOKENS.graphite25,
    font: `500 11px/1 ${TOKENS.mono}`,
  })
  input.maxLength = MAX_STAMP_LABEL_CHARS
  input.placeholder = 'new label'
  input.setAttribute('aria-label', 'New stamp label')

  const close = (): void => {
    input.style.display = 'none'
    input.value = ''
  }
  open.addEventListener('click', () => {
    input.style.display = 'block'
    input.focus()
  })
  input.addEventListener('keydown', (event) => {
    // Everything typed here belongs to the field, not to the page or the keymap.
    event.stopPropagation()
    if (event.key === 'Enter') {
      onAdd(input.value)
      close()
    } else if (event.key === 'Escape') {
      close()
    }
  })
  input.addEventListener('blur', close)
  return { input, open }
}

function buildStatus(): HTMLSpanElement {
  const status = el('span', {
    marginLeft: '6px',
    font: `500 11px/1 ${TOKENS.sans}`,
    color: TOKENS.graphite400,
    whiteSpace: 'nowrap',
  })
  status.setAttribute('role', 'status')
  return status
}

export function buildToolbarExtras(handlers: ExtrasHandlers): ToolbarExtras {
  const row = buildRow()
  const presetChips = buildPresetChips(handlers)
  const stamp = chip('', '')
  stamp.addEventListener('click', () => handlers.onStampCycle())
  const field = buildLabelField(handlers.onStampAdd)
  const crop = chip('', '')
  crop.addEventListener('click', () => handlers.onCropCycle())
  const status = buildStatus()

  row.append(...presetChips, stamp, field.open, field.input, crop, status)

  return {
    element: row,
    setPresets: (presets) => paintPresets(presetChips, presets),

    setStampLabel(label) {
      stamp.textContent = `⚑ ${label}`
      stamp.title = 'Stamp label - click or press I again to cycle'
    },

    setCropMode(mode) {
      crop.textContent = CROP_SHORT[mode]
      crop.title = `${CROP_MODE_LABEL[mode]} - click or press J again to change`
    },

    setStatus(message, tone) {
      status.textContent = message
      status.style.color =
        tone === 'error' ? '#F2604C' : tone === 'ok' ? '#3FA46A' : TOKENS.graphite400
    },

    isTyping: () => field.input.style.display !== 'none',
  }
}
