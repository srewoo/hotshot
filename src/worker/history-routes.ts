import { idbHistoryStore } from '../storage/idb-history'
import { enforceQuota, listLibrary, updateCapture } from './library'

/**
 * Writes to capture history: a finished capture (FR-25/FR-26) and where it was
 * sent. Split from the library routes, which only read and edit what is there.
 */
export function registerHistoryRoutes(): void {
  /**
   * Records where the most recent capture was sent (FR-25).
   *
   * Attached to the newest entry rather than carried through the ship request:
   * the editor writes history and ships as two independent steps, and threading
   * an id between them would couple them for one label.
   */
  chrome.runtime.onMessage.addListener((message: unknown, sender) => {
    const msg = message as { kind?: string; destination?: unknown }
    if (msg?.kind !== 'history/destination') return undefined
    if (sender.tab?.incognito) return undefined

    const destination = msg.destination as {
      provider?: unknown
      key?: unknown
      url?: unknown
      queued?: unknown
    }
    if (typeof destination?.provider !== 'string' || typeof destination.key !== 'string') {
      return undefined
    }

    void (async () => {
      const [newest] = await listLibrary()
      if (!newest) return
      await updateCapture(newest.id, {
        destination: {
          provider: destination.provider as string,
          key: destination.key as string,
          ...(typeof destination.url === 'string' ? { url: destination.url } : {}),
          // FR-33: the ship could not reach the service; "Send again" is the retry.
          ...(destination.queued === true ? { queued: true } : {}),
        },
      })
    })()

    return undefined
  })


  /**
   * Records a finished capture into history (FR-25/FR-26).
   *
   * The Incognito test happens here, at the single write path, because the
   * content script cannot tell whether its own window is incognito — and a
   * caller that forgets would be a privacy incident, not a bug.
   */
  chrome.runtime.onMessage.addListener((message: unknown, sender, sendResponse) => {
    const msg = message as {
      kind?: string
      dataUrl?: unknown
      widthDevicePx?: number
      heightDevicePx?: number
      sourceUrl?: string
      title?: string
    }
    if (msg?.kind !== 'history/record') return undefined

    // A PNG data URL, and nothing else. `sendMessage` is JSON-serialised, so an
    // ArrayBuffer would arrive as `{}` and be written as the string
    // "[object Object]" — which is exactly what used to happen. Pinning the
    // shape here means a malformed record is refused rather than stored.
    const dataUrl = msg.dataUrl
    if (typeof dataUrl !== 'string' || !/^data:image\/png;base64,[A-Za-z0-9+/=]+$/.test(dataUrl)) {
      console.error('[Hotshot] refused a history record that was not a PNG data URL.')
      return undefined
    }

    // Checked BEFORE any write. Writing then deleting would still put the
    // bytes on disk, which is exactly what FR-26 forbids.
    if (sender.tab?.incognito) return undefined

    void (async () => {
      const blob = await (await fetch(dataUrl)).blob()
      const store = idbHistoryStore()
      await store.putWithBlob({
        id: `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
        capturedAt: Date.now(),
        sourceUrl: msg.sourceUrl ?? '',
        title: msg.title ?? '',
        widthDevicePx: msg.widthDevicePx ?? 0,
        heightDevicePx: msg.heightDevicePx ?? 0,
        bytes: blob.size,
        incognito: false,
        blob,
      })

      // Quota, at the single write path: count AND bytes, sparing favourites.
      await enforceQuota()
      // Acknowledged AFTER the write, so a caller that must not proceed until
      // the capture is safe (FR-33: a failed ship) can wait for it.
      sendResponse({ ok: true })
    })().catch((error: unknown) => {
      console.error('[Hotshot] could not write the capture to history.', error)
      sendResponse({ ok: false })
    })

    return true
  })
}
