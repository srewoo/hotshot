import type { CssRect } from '../../shared/geometry/device-rect'
import type { CropMode } from './crop'
import type { EditorHistory } from './editor-history'

/**
 * Applies a crop to the editor (PRD FR-12, FR-10).
 *
 * Everything that touches a canvas or the clipboard is injected, so the
 * ordering rules here - snapshot BEFORE swapping the baseline, release evicted
 * bitmaps, refuse loudly past the cap - are unit-testable without a browser.
 * `B` is the bitmap type (ImageBitmap in the editor).
 */

export interface CropDeps<B> {
  readonly history: EditorHistory<B>
  mode(): CropMode
  currentSource(): B
  /** The flattened (marks included) pixels of `rect`, as a new baseline. */
  makeBitmap(rect: CssRect): Promise<B>
  /** The flattened pixels of `rect` encoded as a PNG. */
  makeBlob(rect: CssRect): Promise<Blob>
  /** Makes `bitmap` the displayed baseline, resizing the canvas to it. */
  swapSource(bitmap: B): void
  /** Frees a bitmap nothing references any more. */
  release(bitmap: B): void
  download(blob: Blob): void
  copy(blob: Blob): Promise<void>
  status(message: string, kind: 'ok' | 'error'): void
  repaint(): void
}

export interface CropController {
  apply(rect: CssRect): Promise<void>
  /**
   * Steps back over a crop. Returns true when it handled the undo - restored a
   * baseline OR refused with a message - so the caller does not also treat the
   * keypress as a no-op.
   */
  undoCrop(): boolean
}

export function createCropController<B>(deps: CropDeps<B>): CropController {
  async function replace(rect: CssRect): Promise<void> {
    const cropped = await deps.makeBitmap(rect)
    // Snapshot the OLD baseline first: if swapping threw after discarding it,
    // the capture would be unrecoverable.
    const evicted = deps.history.pushBaseline(deps.currentSource())
    for (const bitmap of evicted) deps.release(bitmap)
    deps.swapSource(cropped)
    deps.repaint()
    deps.status(`Cropped to ${rect.width}×${rect.height} - ⌘Z undoes`, 'ok')
  }

  async function extract(rect: CssRect, mode: 'extract-download' | 'extract-copy'): Promise<void> {
    const blob = await deps.makeBlob(rect)
    if (mode === 'extract-download') {
      deps.download(blob)
      deps.status(`Saved ${rect.width}×${rect.height} crop as a second image`, 'ok')
    } else {
      await deps.copy(blob)
      deps.status(`Copied ${rect.width}×${rect.height} crop as a second image`, 'ok')
    }
  }

  return {
    async apply(rect) {
      const mode = deps.mode()
      try {
        await (mode === 'replace' ? replace(rect) : extract(rect, mode))
      } catch (error: unknown) {
        // The editor stays as it was: nothing above mutates state until its
        // bitmap/blob has been produced.
        const message = error instanceof Error ? error.message : String(error)
        console.error(`[Hotshot] crop failed: ${message}`)
        deps.status('Could not crop - nothing was changed.', 'error')
      }
    },

    undoCrop() {
      const outcome = deps.history.restoreBaseline()
      if (outcome.kind === 'nothing') return false
      if (outcome.kind === 'refused') {
        deps.status(outcome.message, 'error')
        return true
      }
      const cropped = deps.currentSource()
      deps.swapSource(outcome.bitmap)
      deps.release(cropped)
      deps.repaint()
      return true
    },
  }
}
