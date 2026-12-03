import { el, TOKENS } from '../overlay/overlay-chrome'
import {
  ANONYMOUS_WARNING,
  DROPBOX_NOTE,
  anonymousChoice,
  formatExpiry,
} from './share-format'
import type { ShareReply, ShareState, ShareTarget } from './share-request'

/**
 * "Share link" in the destination strip.
 *
 * No key is bound for it: the destination strip is `S4` in FR-44, where no
 * bare letter may be bound, and every free letter in the editor scope is being
 * claimed by other work. It is reachable by Tab and Enter/Space like any
 * button, and the editor's keymap stands down while focus is inside it
 * (`hasFocus`), which is also what lets Escape close the panel rather than the
 * editor.
 */

export interface ShareMenu {
  readonly element: HTMLElement
  /** True while focus is inside the menu; the editor keymap yields. */
  hasFocus(): boolean
}

export interface ShareMenuHandlers {
  loadState(): Promise<ShareState>
  share(target: ShareTarget, confirmedAnonymous: boolean): Promise<ShareReply>
}

const buttonStyle = {
  font: `500 12px/1.3 ${TOKENS.sans}`,
  color: TOKENS.graphite25,
  background: 'transparent',
  border: `1px solid ${TOKENS.ruleOuter}`,
  borderRadius: '3px',
  padding: '7px 9px',
  cursor: 'pointer',
  textAlign: 'left',
} as const

const noteStyle = {
  font: `400 11px/1.35 ${TOKENS.sans}`,
  color: TOKENS.graphite400,
  margin: '0 0 8px',
} as const

export function buildShareMenu(handlers: ShareMenuHandlers): ShareMenu {
  const root = el('div', { position: 'relative', display: 'inline-block' })
  const toggle = el('button', { ...buttonStyle, padding: '7px 11px' })
  toggle.type = 'button'
  toggle.textContent = 'Share link'
  toggle.setAttribute('aria-haspopup', 'true')
  toggle.setAttribute('aria-expanded', 'false')

  const panel = el('div', {
    position: 'absolute',
    bottom: 'calc(100% + 8px)',
    right: '0',
    width: '300px',
    padding: '10px',
    background: TOKENS.graphite950,
    borderRadius: '4px',
    boxShadow: `0 0 0 1px ${TOKENS.ruleOuter}, 0 6px 16px rgba(0,0,0,.28)`,
    display: 'none',
  })
  panel.setAttribute('role', 'group')
  panel.setAttribute('aria-label', 'Share a link')

  const dropbox = el('button', { ...buttonStyle, display: 'block', width: '100%' })
  const dropboxNote = el('p', { ...noteStyle, margin: '4px 0 10px' })
  const anonymous = el('button', { ...buttonStyle, display: 'block', width: '100%' })
  // Always visible, never collapsed: this is the disclosure.
  const warning = el('p', { ...noteStyle, margin: '4px 0 0', color: '#F2B84C' })
  warning.textContent = ANONYMOUS_WARNING
  const result = el('div', { margin: '10px 0 0', font: `400 11px/1.4 ${TOKENS.sans}`, color: TOKENS.graphite25 })
  result.setAttribute('role', 'status')
  dropbox.type = 'button'
  anonymous.type = 'button'
  dropboxNote.textContent = DROPBOX_NOTE
  panel.append(dropbox, dropboxNote, anonymous, warning, result)
  root.append(toggle, panel)

  let state: ShareState = { dropbox: false, anonymous: { enabled: false, acknowledged: false } }
  let confirming = false
  let busy = false
  let focused = false

  function paint(): void {
    dropbox.textContent = state.dropbox ? 'Dropbox, 3 days' : 'Dropbox, 3 days — connect it in Settings first'
    dropbox.disabled = !state.dropbox || busy
    const choice = anonymousChoice(state.anonymous, confirming)
    anonymous.textContent = choice.label
    anonymous.disabled = !choice.actionable || busy
    for (const button of [dropbox, anonymous]) button.style.opacity = button.disabled ? '0.55' : '1'
  }

  function show(message: string, url?: string): void {
    result.replaceChildren()
    result.append(message)
    if (!url) return
    const link = el('div', { font: `400 11px/1.4 ${TOKENS.mono}`, wordBreak: 'break-all', margin: '4px 0' })
    link.textContent = url
    const copy = el('button', { ...buttonStyle, padding: '4px 8px' })
    copy.type = 'button'
    copy.textContent = 'Copy link'
    copy.addEventListener('click', () => void copyText(url).then((done) => {
      copy.textContent = done ? 'Copied' : 'Select the link and copy it'
    }))
    result.append(link, copy)
  }

  async function run(target: ShareTarget): Promise<void> {
    busy = true
    paint()
    show('Uploading…')
    const confirmed = target === 'litterbox' && confirming
    const reply = await handlers.share(target, confirmed).catch(
      (): ShareReply => ({ ok: false, kind: 'unknown', message: 'The share failed unexpectedly.', queued: false }),
    )
    busy = false
    confirming = false
    if (!reply.ok) {
      // A refusal for lack of confirmation re-arms the confirm step.
      if (reply.kind === 'needs-confirmation') confirming = true
      show(reply.message)
      paint()
      return
    }
    // Copy may be refused: the upload outlasted the click's activation. The
    // link is shown with a Copy button either way.
    const copied = await copyText(reply.url)
    state = await handlers.loadState().catch(() => state)
    show(`${copied ? 'Link copied. ' : ''}Expires ${formatExpiry(reply.expiresAt)}.`, reply.url)
    paint()
  }

  dropbox.addEventListener('click', () => void run('dropbox'))
  anonymous.addEventListener('click', () => {
    if (!state.anonymous.acknowledged && !confirming) {
      confirming = true
      paint()
      return
    }
    void run('litterbox')
  })

  toggle.addEventListener('click', () => {
    const open = panel.style.display === 'none'
    panel.style.display = open ? 'block' : 'none'
    toggle.setAttribute('aria-expanded', String(open))
    if (open) void handlers.loadState().then((next) => { state = next; paint() }).catch(() => paint())
  })

  root.addEventListener('keydown', (event) => {
    event.stopPropagation()
    if (event.key === 'Escape') {
      panel.style.display = 'none'
      toggle.setAttribute('aria-expanded', 'false')
      toggle.focus()
    }
  })
  root.addEventListener('focusin', () => { focused = true })
  root.addEventListener('focusout', () => { focused = false })

  paint()
  return { element: root, hasFocus: () => focused }
}

async function copyText(text: string): Promise<boolean> {
  try {
    await navigator.clipboard.writeText(text)
    return true
  } catch {
    return false
  }
}
