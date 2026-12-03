import { el, TOKENS } from '../overlay/overlay-chrome'
import { screenRectFrom, type Box, type Size } from '../annotate/view-transform'
import type { DetectionKind } from './detectors'
import type { Suggestion } from './find-suggestions'

/**
 * The dashed outlines a user reviews before anything is hidden (PRD FR-45).
 *
 * DOM above the canvas, never drawn into it — the same rule as the selection
 * chrome — so a suggestion cannot leak into an export, and one that is
 * dismissed leaves the pixels exactly as captured.
 */

export const KIND_LABEL: Readonly<Record<DetectionKind, string>> = {
  email: 'email',
  phone: 'phone',
  card: 'card no.',
  iban: 'IBAN',
  ssn: 'SSN',
  jwt: 'token',
  secret: 'key',
  ipv4: 'IP address',
  password: 'password',
}

export interface SuggestionLayer {
  readonly node: HTMLElement
  /** Positions one outline per pending suggestion; everything else is removed. */
  render(pending: readonly Suggestion[], box: Box, canvas: Size): void
}

interface Entry {
  readonly wrap: HTMLElement
  readonly outlines: HTMLElement[]
  readonly label: HTMLButtonElement
}

function buildEntry(suggestion: Suggestion, onDismiss: (id: string) => void): Entry {
  const wrap = el('div', { position: 'absolute', inset: '0', pointerEvents: 'none' })
  const outlines = suggestion.rects.map(() => {
    const outline = el('div', {
      position: 'absolute',
      boxSizing: 'border-box',
      // Dashed on both a dark and a light stroke so it reads on any pixels the
      // capture could contain, like the selection chrome's rule pair.
      border: `2px dashed ${TOKENS.flare}`,
      boxShadow: `0 0 0 1px rgba(255,255,255,.85)`,
      pointerEvents: 'none',
    })
    wrap.append(outline)
    return outline
  })

  const label = el('button', {
    position: 'absolute',
    transform: 'translate(-100%, -100%)',
    padding: '1px 5px',
    border: '0',
    borderRadius: '3px 3px 0 0',
    background: TOKENS.flare,
    color: '#FFFFFF',
    font: `600 10px/14px ${TOKENS.mono}`,
    cursor: 'pointer',
    whiteSpace: 'nowrap',
    pointerEvents: 'auto',
  })
  label.type = 'button'
  label.textContent = `${KIND_LABEL[suggestion.kind]} ×`
  label.title = `Dismiss this suggestion (${KIND_LABEL[suggestion.kind]})`
  label.setAttribute('aria-label', `Dismiss suggested redaction: ${KIND_LABEL[suggestion.kind]}`)
  label.addEventListener('click', (event) => {
    event.stopPropagation()
    onDismiss(suggestion.id)
  })
  wrap.append(label)

  return { wrap, outlines, label }
}

export function buildSuggestionLayer(onDismiss: (id: string) => void): SuggestionLayer {
  const node = el('div', {
    position: 'fixed',
    inset: '0',
    // Pointer hits belong to the canvas; only the dismiss labels opt back in.
    pointerEvents: 'none',
    zIndex: '3',
  })
  node.setAttribute('aria-label', 'Suggested redactions')

  const entries = new Map<string, Entry>()

  return {
    node,
    render(pending, box, canvas) {
      const live = new Set(pending.map((s) => s.id))
      for (const [id, entry] of entries) {
        if (!live.has(id)) {
          entry.wrap.remove()
          entries.delete(id)
        }
      }

      for (const suggestion of pending) {
        let entry = entries.get(suggestion.id)
        if (!entry) {
          entry = buildEntry(suggestion, onDismiss)
          entries.set(suggestion.id, entry)
          node.append(entry.wrap)
        }
        suggestion.rects.forEach((rect, index) => {
          const screen = screenRectFrom(rect, box, canvas)
          Object.assign((entry as Entry).outlines[index]?.style ?? {}, {
            left: `${screen.x}px`,
            top: `${screen.y}px`,
            width: `${screen.width}px`,
            height: `${screen.height}px`,
          })
          if (index === 0) {
            Object.assign((entry as Entry).label.style, {
              left: `${screen.x + screen.width}px`,
              top: `${screen.y}px`,
            })
          }
        })
      }
    },
  }
}
