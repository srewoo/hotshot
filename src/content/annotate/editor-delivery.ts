import { commitCapture, type EditorResult } from './editor-commit'
import { fitForUpload } from './export-image'
import { ATTACHMENT_LIMIT_BYTES } from '../../integrations/limits'
import { shipToDestination } from './ship-request'
import type { ProviderId } from '../../storage/token-repo'
import type { createArchiver } from './editor-archive'
import type { mountDestinations } from './destinations-mount'
import { requestShare, type ShareReply, type ShareTarget } from './share-request'
import { LITTERBOX_LIMIT_BYTES } from '../../shares/copy'
import type { ToolbarState } from './toolbar'

/**
 * Everything the editor does to get a capture OUT: export (FR-42), ship to a
 * destination (FR-32/FR-33), and share links. Split from `editor.ts` so that
 * file stays the wiring diagram it was meant to be.
 *
 * One rule runs through all three: nothing touches the DOM before the export.
 * Hiding the selection chrome first was observed to leave `toBlob`'s callback
 * unfired, so the capture never encoded and Enter did nothing at all. The
 * chrome is DOM and never reaches the PNG anyway, so it comes down after.
 */

type Destinations = Awaited<ReturnType<typeof mountDestinations>>

export interface DeliveryDeps {
  readonly canvas: HTMLCanvasElement
  readonly state: ToolbarState
  readonly archive: ReturnType<typeof createArchiver>
  readonly hideChrome: () => void
  readonly syncChrome: () => void
  /** A getter: the destination bar mounts asynchronously, after this is built. */
  readonly destinations: () => Destinations
  readonly onDone: (result: EditorResult) => void
}

export interface Delivery {
  finish(action: 'copy' | 'download' | 'pin'): Promise<void>
  send(id: ProviderId, key: string): Promise<void>
  share(target: ShareTarget, confirmed: boolean): Promise<ShareReply>
}

export function createDelivery(deps: DeliveryDeps): Delivery {
  const { canvas, state, archive } = deps

  async function finish(action: 'copy' | 'download' | 'pin'): Promise<void> {
    try {
      const result = await commitCapture(canvas, action, state.exportKind, archive.archived())
      deps.hideChrome()
      deps.onDone(result)
    } catch (error: unknown) {
      // The editor stays open with the work intact, exactly as a failed ship
      // does (FR-32): a failed export must not also discard the capture.
      const message = error instanceof Error ? error.message : String(error)
      console.error(`[Hotshot] the capture could not be delivered: ${message}`)
      deps.destinations().setStatus('Could not save the capture — nothing was lost, try again.', 'error')
    }
  }

  async function send(id: ProviderId, key: string): Promise<void> {
    const bar = deps.destinations()
    bar.setStatus('Sending…', 'busy')

    let blob: Blob
    let note: string | null = null
    try {
      // Compress to the destination's limit BEFORE uploading: a 413 after the
      // work of annotating is the worst place to learn the file is too big.
      const fitted = await fitForUpload(canvas, ATTACHMENT_LIMIT_BYTES[id])
      blob = fitted.blob
      note = fitted.note
    } catch (error: unknown) {
      bar.setStatus(error instanceof Error ? error.message : 'The capture could not be prepared.', 'error')
      return
    }

    // In the Library BEFORE the network is touched (FR-33): whatever happens
    // next, there is a capture to retry from.
    await archive.ensure()
    deps.hideChrome()
    const response = await shipToDestination(id, key, blob)
    if (!response.ok) {
      // The capture stays on screen so a failed ship never loses work (FR-32).
      bar.setStatus(response.message, 'error')
      deps.syncChrome()
      return
    }
    // What was given up to fit is reported, never silent.
    bar.hidePicker()
    bar.setStatus(note ? `Sent — ${note}` : 'Sent', 'ok')
    setTimeout(() => deps.onDone({ action: 'shipped' }), note ? 2200 : 700)
  }

  /** "Share link": Dropbox (3 days) or anonymous (72 h). Same export rules as `send`. */
  async function share(target: ShareTarget, confirmed: boolean): Promise<ShareReply> {
    try {
      const limit = target === 'dropbox' ? ATTACHMENT_LIMIT_BYTES.dropbox : LITTERBOX_LIMIT_BYTES
      const { blob } = await fitForUpload(canvas, limit)
      await archive.ensure()
      deps.hideChrome()
      const reply = await requestShare(target, blob, confirmed)
      deps.syncChrome()
      return reply
    } catch (error: unknown) {
      const message = error instanceof Error ? error.message : 'The capture could not be prepared.'
      return { ok: false, kind: 'export', message, queued: false }
    }
  }

  return { finish, send, share }
}
