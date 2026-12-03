import { renderCommands } from './render'
import { canvasSurface, TEXT_FONT } from './canvas-surface'
import { buildToolbar, PALETTE, type ToolbarState } from './toolbar'
import { createEditorHistory } from './editor-history'
import { createEditorCrop } from './editor-crop'
import { createStyleController } from './editor-style'
import { chromeLocalArea } from '../../storage/token-repo'
import { createAnnotationPresetsRepo } from '../../storage/annotation-presets-repo'
import { buildToast } from './toast'
import { createTextTools } from './text-tools'
import { createSuggestController } from '../suggest/suggest-controller'
import { queryAutoRedact, redactedRects } from '../suggest/redacted-rects'
import { keyIntent, stepWeight } from './editor-keys'
import { buildEditorView } from './editor-view'
import { buildObjectChrome } from './object-chrome'
import { createMarkEditing } from './mark-editing'
import type { MeasureText } from './object-edit'
import type { DeviceRect, ScaleFactors } from '../../shared/geometry/device-rect'
import { mountDestinations } from './destinations-mount'
import { createArchiver } from './editor-archive'
import type { EditorResult } from './editor-commit'
import { createDelivery } from './editor-delivery'
import { fetchShareState } from './share-request'
import { buildShareMenu } from './share-menu'

/**
 * The in-page annotation editor (PRD FR-7, FR-34, DESIGN §3.3).
 *
 * Stays ON the page rather than opening an editor tab — keeping the user where
 * they were is the entire speed thesis, and opening a tab is what makes the
 * incumbents slow.
 *
 * Marks remain editable after they are drawn: the command list holds
 * descriptions, not pixels, so select/move/resize/recolour are transformations
 * of a few points. Responsibilities are split deliberately — geometry in
 * `object-edit`, the keymap in `editor-keys`, the stage and its transforms in
 * `editor-view`, selection and gestures in `mark-editing`, delivery in
 * `editor-commit` / `editor-delivery` — and this file wires them to the toolbar and destinations.
 */

export type { EditorResult } from './editor-commit'

export async function openEditor(
  root: ShadowRoot,
  source: ImageBitmap,
  rect: DeviceRect,
  onDone: (result: EditorResult) => void,
  /**
   * The scale the crop was cut at. Present only for captures taken straight
   * from one viewport bitmap (region, element), which is what lets the page's
   * DOM be mapped onto the pixels for suggestions and copy-text (FR-45/46).
   */
  scale: ScaleFactors | null = null,
): Promise<void> {
  const commands = createEditorHistory<ImageBitmap>()
  // The displayed baseline. Only a crop (FR-12) ever replaces it.
  let baseline = source
  const state: ToolbarState = {
    tool: 'arrow',
    color: PALETTE[0] as string,
    weight: 2,
    exportKind: 'png',
    stampLabel: 'Expected',
    cropMode: 'replace',
  }

  let view: ReturnType<typeof buildEditorView>
  try {
    view = buildEditorView(source)
  } catch (error: unknown) {
    // A canvas we cannot draw into is a dead end, and a silent one would leave
    // an opaque overlay the user cannot dismiss.
    console.error(`[Hotshot] ${error instanceof Error ? error.message : String(error)}`)
    onDone({ action: 'cancel' })
    return
  }

  const { canvas, context, size } = view
  const archive = createArchiver(canvas)
  const chrome = buildObjectChrome()

  /** Measures in the renderer's own font, so hit boxes match drawn ink. */
  const measure: MeasureText = (value) => {
    context.font = TEXT_FONT
    return context.measureText(value).width
  }

  // The bitmap's own size, not `rect`'s: the crop may have been clamped to the
  // viewport, and the mapping must match the pixels that actually exist.
  const capture = scale
    ? { crop: { x: rect.x, y: rect.y, width: source.width, height: source.height }, scale }
    : null
  const toast = buildToast()
  const suggest = createSuggestController({
    commands,
    view,
    capture,
    toast,
    repaint: () => repaint(),
    autoApply: queryAutoRedact,
    colour: PALETTE[0] as string,
  })
  const textTools = createTextTools({
    canvas,
    capture,
    redacted: () => redactedRects(commands.commands()),
    toast,
  })

  const marks = createMarkEditing({
    root,
    view,
    commands,
    state,
    measure,
    chrome,
    newId,
    repaint: () => repaint(),
    onCrop: (from, to) => crop.crop(from, to),
  })

  function repaint(): void {
    context.clearRect(0, 0, canvas.width, canvas.height)
    context.drawImage(baseline, 0, 0)
    const surface = canvasSurface(context, canvas.width, canvas.height)
    const numbers = commands.badgeNumbers()
    const draftId = marks.draftId()
    renderCommands(
      surface,
      marks.visible(),
      // A badge being dragged out still shows the digit it will get.
      draftId ? { ...numbers, [draftId]: Object.keys(numbers).length + 1 } : numbers,
    )
    marks.syncChrome()
    suggest.sync()
  }

  function restyle(patch: { color?: string; weight?: number }): void {
    Object.assign(state, patch)
    if (patch.color) toolbar.setColor(patch.color)
    // A palette press with something selected recolours it AND becomes the
    // active style for the next mark. Both, because either alone surprises.
    marks.restyleSelected(patch)
  }

  function rewind(direction: 'undo' | 'redo'): void {
    // Out of marks to undo: the next step back is over a crop, if there is one (FR-10).
    if (direction === 'undo' && !commands.canUndo() && crop.undoCrop()) return marks.reset()
    direction === 'undo' ? commands.undo() : commands.redo()
    // The selection may not exist on the other side of an undo.
    marks.reset()
    repaint()
  }

  function onKey(event: KeyboardEvent): void {
    // While a text field owns the keyboard, the keymap stands down — this
    // listener is capture-phase on `window`, so it sees keys first and would
    // otherwise eat letters that happen to be tool bindings.
    if (marks.isTyping() || destinations.isTyping() || styles.isTyping() || shareMenu.hasFocus()) return

    const intent = keyIntent(event)
    if (!intent) return
    event.preventDefault()
    event.stopPropagation()

    switch (intent.kind) {
      case 'cancel':
        return onDone({ action: 'cancel' })
      case 'undo':
      case 'redo':
        return rewind(intent.kind)
      case 'commit':
        return void finish(intent.action)
      case 'tool':
        // A second press of an armed tool cycles its variant (stamp label, crop mode).
        if (state.tool === intent.tool) styles.repress(intent.tool)
        state.tool = intent.tool
        return toolbar.setTool(intent.tool)
      case 'preset':
        return styles.applyPreset(intent.index)
      case 'savePreset':
        return void styles.saveCurrent()
      case 'colour':
        return restyle({ color: PALETTE[intent.index] as string })
      case 'weight':
        return restyle({ weight: stepWeight(state.weight, intent.index) })
      case 'zoom':
        return view.zoom(intent.direction)
      case 'fit':
        return view.fitAll()
      case 'delete':
        marks.deleteSelected()
        return
      case 'suggest-apply':
        return suggest.applyAll()
      case 'copy-text':
        return void (intent.source === 'page' ? textTools.copyPageText() : textTools.ocrPixels())
    }
  }

  const { finish, send, share } = createDelivery({
    canvas,
    state,
    archive,
    hideChrome: () => chrome.hide(),
    syncChrome: () => marks.syncChrome(),
    destinations: () => destinations,
    onDone,
  })

  const shareMenu = buildShareMenu({ loadState: fetchShareState, share })

  const toolbar = buildToolbar(
    state,
    (next) => {
      if (next.tool) {
        state.tool = next.tool
        toolbar.setTool(next.tool)
      }
      if (next.color) restyle({ color: next.color })
      if (next.weight) restyle({ weight: next.weight })
      if (next.exportKind) {
        state.exportKind = next.exportKind
        toolbar.setExportKind(next.exportKind)
      }
    },
    (action) => {
      if (action === 'undo' || action === 'redo') return rewind(action)
      if (action === 'suggest') return suggest.applyAll()
      if (action === 'copy-text') return void textTools.copyPageText()
      if (action === 'ocr') return void textTools.ocrPixels()
      void finish(action)
    },
  )

  const crop = createEditorCrop({
    view,
    history: commands,
    state,
    getSource: () => baseline,
    setSource: (bitmap) => {
      baseline = bitmap
    },
    say: (message, tone) => styles.extras.setStatus(message, tone),
    repaint,
  })

  const styles = createStyleController({
    state,
    repo: createAnnotationPresetsRepo(chromeLocalArea()),
    restyle,
  })
  toolbar.setRow(styles.extras.element)
  void styles.load()

  const destinations = await mountDestinations(root, {
    onSend: (id, key) => void send(id, key),
  })

  destinations.element.append(shareMenu.element)
  marks.bind(canvas)
  window.addEventListener('keydown', onKey, true)
  view.onLayout(marks.syncChrome)
  view.onLayout(suggest.sync)
  view.dock(toolbar, destinations.element)

  root.append(
    view.stage,
    toolbar.element,
    styles.extras.element,
    destinations.element,
    ...chrome.nodes,
    suggest.node,
    toast.element,
  )

  // Fit the WIDTH by default and let the capture scroll: fitting both axes
  // showed a full-page stitch at 27%, which is annotating a thumbnail.
  view.fitWidth()
  repaint()
  // The toolbar can only be measured once it has been laid out.
  requestAnimationFrame(() => view.dock(toolbar, destinations.element))

  // After first paint, so the scan (bounded to ~100 ms) never delays the editor.
  setTimeout(() => {
    suggest.start().catch((error: unknown) => {
      console.error(`[Hotshot] suggested redactions failed: ${error instanceof Error ? error.message : String(error)}`)
      toast.show('Suggested redactions are unavailable on this page.', 'error')
    })
  }, 0)

  void size
}

function newId(): string {
  return `c${Date.now()}${Math.random().toString(36).slice(2, 6)}`
}
