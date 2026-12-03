import { browserClipboard, writeImageToClipboard } from '../clipboard'
import { isErr } from '../../shared/result'
import type { AnnotationPoint } from './command-list'
import { cropRect } from './crop'
import { downloadBlob } from '../download'
import { cropFilename, regionBitmap, regionBlob } from './crop-canvas'
import { createCropController } from './crop-controller'
import type { EditorHistory } from './editor-history'
import type { EditorView } from './editor-view'
import type { ToolbarState } from './toolbar'

/**
 * Binds the crop controller to the real editor (PRD FR-12).
 *
 * The one place that knows a bitmap is an `ImageBitmap` and that releasing one
 * means `close()`; the controller and the history only see an opaque type.
 */

export interface EditorCropDeps {
  readonly view: EditorView
  readonly history: EditorHistory<ImageBitmap>
  readonly state: ToolbarState
  getSource(): ImageBitmap
  setSource(bitmap: ImageBitmap): void
  say(message: string, tone: 'ok' | 'error'): void
  repaint(): void
}

export interface EditorCrop {
  /** The crop tool was released over `from`..`to`. */
  crop(from: AnnotationPoint, to: AnnotationPoint): void
  /** See `CropController.undoCrop`. */
  undoCrop(): boolean
}

export function createEditorCrop(deps: EditorCropDeps): EditorCrop {
  const { view } = deps
  const controller = createCropController<ImageBitmap>({
    history: deps.history,
    mode: () => deps.state.cropMode,
    currentSource: deps.getSource,
    makeBitmap: (rect) => regionBitmap(view.canvas, rect),
    makeBlob: (rect) => regionBlob(view.canvas, rect),
    swapSource: (bitmap) => {
      deps.setSource(bitmap)
      view.setSource(bitmap)
    },
    release: (bitmap) => bitmap.close(),
    download: (blob) => downloadBlob(blob, cropFilename()),
    copy: async (blob) => {
      const written = await writeImageToClipboard(blob, browserClipboard())
      // Thrown, so the controller reports it; a copy that silently did nothing
      // would leave the user pasting a stale clipboard.
      if (isErr(written)) throw new Error(written.error.detail)
    },
    status: deps.say,
    repaint: deps.repaint,
  })

  return {
    crop(from, to) {
      const rect = cropRect(from, to, view.size)
      if (!rect) return deps.say('Drag a larger area to crop.', 'error')
      void controller.apply(rect)
    },
    undoCrop: () => controller.undoCrop(),
  }
}
