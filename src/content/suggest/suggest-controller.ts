import type { AnnotationCommand, CommandList } from '../annotate/command-list'
import type { Toast } from '../annotate/toast'
import type { Box, Size } from '../annotate/view-transform'
import { HOTSHOT_HOST_ATTRIBUTE } from '../overlay/element-chain'
import { findSuggestions, type Suggestion, type SuggestionScan } from './find-suggestions'
import type { CaptureView } from './rect-map'
import { buildSuggestionLayer } from './suggestion-layer'

/**
 * Review → apply → undo for suggested redactions (PRD FR-45).
 *
 * "Apply" does not invent a second redaction mechanism. Each box becomes an
 * ordinary `redact` command, so it is rendered by the one destructive
 * pixelation path (`redact.ts`), exports like any other mark, and undoes
 * through the same command list. All of them go in as ONE undo step.
 */

export interface SuggestDeps {
  readonly commands: CommandList
  readonly view: { box(): Box; readonly size: Size }
  /** Null for captures the page cannot be mapped onto (full-page stitches). */
  readonly capture: CaptureView | null
  readonly toast: Toast
  readonly repaint: () => void
  /** Asked once, after the scan: should suggestions apply without review? */
  readonly autoApply: () => Promise<boolean>
  readonly colour: string
  readonly find?: (doc: Document, view: CaptureView, ownAttribute: string) => SuggestionScan
}

export interface SuggestController {
  readonly node: HTMLElement
  /** Scans the page and announces — or, if the user opted in, applies. */
  start(): Promise<void>
  applyAll(): void
  /** Repositions outlines; call on scroll, zoom and after any repaint. */
  sync(): void
  pendingCount(): number
}

const idPrefix = (id: string): string => `suggest-${id}-`

export function createSuggestController(deps: SuggestDeps): SuggestController {
  const dismissed = new Set<string>()
  let all: readonly Suggestion[] = []

  const layer = buildSuggestionLayer((id) => {
    dismissed.add(id)
    sync()
  })

  /** A suggestion is applied while its commands are live, so undo restores it to review. */
  function appliedIds(): Set<string> {
    const live = new Set(deps.commands.commands().map((c) => c.id))
    return new Set(all.filter((s) => live.has(`${idPrefix(s.id)}0`)).map((s) => s.id))
  }

  function pending(): Suggestion[] {
    const applied = appliedIds()
    return all.filter((s) => !dismissed.has(s.id) && !applied.has(s.id))
  }

  function sync(): void {
    layer.render(pending(), deps.view.box(), deps.view.size)
  }

  function applyAll(): void {
    if (!deps.capture) {
      deps.toast.show('Redaction suggestions are not available for full-page captures.', 'info')
      return
    }
    const todo = pending()
    if (todo.length === 0) {
      deps.toast.show('No suggested redactions to apply.', 'info')
      return
    }
    const commands: AnnotationCommand[] = todo.flatMap((s) =>
      s.rects.map((rect, i) => ({
        id: `${idPrefix(s.id)}${i}`,
        tool: 'redact' as const,
        color: deps.colour,
        weight: 2,
        points: [
          { x: rect.x, y: rect.y },
          { x: rect.x + rect.width, y: rect.y + rect.height },
        ],
      })),
    )
    deps.commands.pushGroup(commands)
    deps.repaint()
    sync()
    deps.toast.show(
      `Redacted ${todo.length} sensitive ${todo.length === 1 ? 'item' : 'items'} — ⌘Z to undo.`,
      'ok',
    )
  }

  async function start(): Promise<void> {
    if (!deps.capture) return
    const find =
      deps.find ?? ((doc, view, own) => findSuggestions(doc, view, { ownAttribute: own }))
    const scan = find(document, deps.capture, HOTSHOT_HOST_ATTRIBUTE)
    all = scan.suggestions
    sync()

    const partial =
      scan.stop === 'complete'
        ? ''
        : ' The page was too large to scan completely — check for anything it missed.'
    const count = pending().length
    if (count > 0 && (await deps.autoApply())) {
      applyAll()
      if (partial) deps.toast.show(`Auto-redacted ${count}.${partial}`, 'info')
    } else if (count > 0) {
      deps.toast.show(
        `${count} suggested ${count === 1 ? 'redaction' : 'redactions'} — press X to apply all, or × to dismiss one.${partial}`,
        'info',
      )
    } else if (partial) {
      deps.toast.show(partial.trim(), 'info')
    }
  }

  return { node: layer.node, start, applyAll, sync, pendingCount: () => pending().length }
}
