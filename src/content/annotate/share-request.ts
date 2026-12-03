import { blobToDataUrl } from './editor-commit'

/**
 * Asks the worker to create a share link (Dropbox 3-day / anonymous 72 h).
 *
 * Same shape as `ship-request`: the worker owns tokens and network access, the
 * image crosses as a data URL, and a missing reply means the worker died
 * mid-request. Replies come from our own worker, so they are narrowed by hand
 * rather than by zod, which would cost the editor chunk its size budget.
 */

export type ShareTarget = 'dropbox' | 'litterbox'

export interface ShareState {
  readonly dropbox: boolean
  readonly anonymous: { readonly enabled: boolean; readonly acknowledged: boolean }
}

export type ShareReply =
  | { readonly ok: true; readonly url: string; readonly expiresAt: number }
  | { readonly ok: false; readonly kind: string; readonly message: string; readonly queued: boolean }

const LOST = 'Hotshot lost contact with the extension. Try again.'

export async function fetchShareState(): Promise<ShareState> {
  const reply = (await chrome.runtime.sendMessage({ kind: 'shares/state' })) as
    | Partial<ShareState>
    | undefined
  return {
    dropbox: reply?.dropbox === true,
    anonymous: {
      enabled: reply?.anonymous?.enabled === true,
      acknowledged: reply?.anonymous?.acknowledged === true,
    },
  }
}

export async function requestShare(
  target: ShareTarget,
  blob: Blob,
  confirmedAnonymous: boolean,
): Promise<ShareReply> {
  const reply = (await chrome.runtime.sendMessage({
    kind: 'shares/create',
    target,
    dataUrl: await blobToDataUrl(blob),
    confirmedAnonymous,
  })) as
    | { ok?: boolean; url?: string; expiresAt?: number; kind?: string; message?: string; queued?: boolean }
    | undefined

  if (reply?.ok === true && typeof reply.url === 'string' && typeof reply.expiresAt === 'number') {
    return { ok: true, url: reply.url, expiresAt: reply.expiresAt }
  }
  return {
    ok: false,
    kind: reply?.kind ?? 'lost',
    message: reply?.message ?? LOST,
    queued: reply?.queued === true,
  }
}
