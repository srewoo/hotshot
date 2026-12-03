import { el, TOKENS } from '../overlay/overlay-chrome'

/**
 * A transient message over the editor (PRD FR-45, FR-46).
 *
 * The editor's own status line lives in the destination strip, which is not
 * rendered when no destination is connected — and Sam, the user most likely to
 * use suggestions and copy-text, has none. A toast needs no other surface.
 *
 * `role="status"` so a screen reader announces it without stealing focus.
 */

export type ToastTone = 'info' | 'ok' | 'error'

export interface Toast {
  readonly element: HTMLElement
  show(message: string, tone?: ToastTone, ms?: number): void
}

const TONE_COLOUR: Record<ToastTone, string> = {
  info: TOKENS.graphite25,
  ok: '#3FA46A',
  error: '#F2604C',
}

export const TOAST_MS = 4_500

export function buildToast(): Toast {
  const node = el('div', {
    position: 'fixed',
    top: '16px',
    left: '50%',
    transform: 'translateX(-50%)',
    maxWidth: 'min(560px, calc(100vw - 32px))',
    padding: '8px 12px',
    borderRadius: '4px',
    background: TOKENS.graphite950,
    boxShadow: `0 0 0 1px ${TOKENS.ruleOuter}, 0 6px 16px rgba(0,0,0,.28)`,
    font: `500 12px/1.4 ${TOKENS.sans}`,
    pointerEvents: 'none',
    display: 'none',
    zIndex: '5',
  })
  node.setAttribute('role', 'status')
  // The editor has more than one live region (the style row reports too); this
  // names the toast so tests and assistive-tech audits can tell them apart.
  node.dataset.hotshot = 'toast'
  node.setAttribute('aria-live', 'polite')

  let timer: ReturnType<typeof setTimeout> | null = null

  return {
    element: node,
    show(message, tone = 'info', ms = TOAST_MS) {
      if (timer !== null) clearTimeout(timer)
      node.textContent = message
      node.style.color = TONE_COLOUR[tone]
      node.style.display = 'block'
      timer = setTimeout(() => {
        node.style.display = 'none'
        timer = null
      }, ms)
    },
  }
}
