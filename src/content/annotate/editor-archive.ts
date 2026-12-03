import { blobToDataUrl, canvasToBlob, historyRecord } from './editor-commit'

/**
 * Puts the capture in the Library once, before any network send (FR-32/FR-33).
 *
 * Copy and download already record history; the destination and share paths
 * did not, so a failed send left nothing to retry. Calling `ensure()` first
 * means a capture is in the Library whatever happens next, and that it is
 * written once however many times the user sends it.
 *
 * Resolves when the worker has WRITTEN the row — not when the message is
 * posted — because the caller marks that row "queued" if the send fails, and
 * would otherwise race its own insert.
 */
export interface Archiver {
  ensure(): Promise<void>
  /** True once a row was requested; commit uses it to avoid a duplicate. */
  readonly archived: () => boolean
}

export function createArchiver(canvas: HTMLCanvasElement): Archiver {
  let archived = false

  return {
    archived: () => archived,
    async ensure() {
      if (archived) return
      try {
        const png = await canvasToBlob(canvas)
        await chrome.runtime.sendMessage(
          historyRecord(
            await blobToDataUrl(png),
            { width: canvas.width, height: canvas.height },
            { url: location.href, title: document.title },
          ),
        )
        archived = true
      } catch (error: unknown) {
        // Never blocks the send, but never silent either: without the row the
        // Library has nothing to retry from.
        console.error(
          `[Hotshot] the capture could not be saved to the Library: ${
            error instanceof Error ? error.message : String(error)
          }`,
        )
      }
    },
  }
}
