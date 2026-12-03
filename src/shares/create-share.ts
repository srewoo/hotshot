import { createDropboxShare } from '../integrations/dropbox/share'
import { uploadToLitterbox } from '../integrations/litterbox/upload'
import { queuedLocallyMessage } from '../integrations/offline'
import type { ProviderError } from '../integrations/provider'
import { ANONYMOUS_WARNING } from './copy'
import { nextWakeTime } from './expiry'
import type { ShareRepo } from './share-repo'

/**
 * Creates one share link (Dropbox, auto-expiring; or Litterbox, anonymous).
 *
 * Everything that touches Chrome or the network is injected, so the rules —
 * the anonymous-host confirmation, the permission check, the expiry record —
 * are testable without a browser.
 */

export type ShareTarget = 'dropbox' | 'litterbox'

export interface CreateShareDeps {
  readonly repo: ShareRepo
  readonly now: () => number
  readonly fetch: typeof globalThis.fetch
  readonly dropboxToken: () => Promise<string | null>
  readonly anonymousPermitted: () => Promise<boolean>
  readonly anonymousAcknowledged: () => Promise<boolean>
  readonly acknowledgeAnonymous: () => Promise<void>
  readonly schedule: (when: number | null) => Promise<void>
}

export type ShareOutcome =
  | { readonly ok: true; readonly url: string; readonly expiresAt: number; readonly provider: ShareTarget }
  | {
      readonly ok: false
      readonly kind: string
      readonly message: string
      /** FR-33: offline — saved locally, retry by hand. */
      readonly queued?: boolean
    }

const failure = (kind: string, message: string): ShareOutcome => ({ ok: false, kind, message })

function fromProviderError(error: ProviderError, label: string): ShareOutcome {
  if (error.kind === 'network') {
    return { ok: false, kind: 'network', message: queuedLocallyMessage(label, 'Share'), queued: true }
  }
  return failure(error.kind, error.message)
}

async function shareToDropbox(blob: Blob, filename: string, deps: CreateShareDeps): Promise<ShareOutcome> {
  const token = await deps.dropboxToken()
  if (!token) return failure('not-connected', 'Dropbox is not connected. Add a token in Settings.')

  const now = deps.now()
  const made = await createDropboxShare(token, blob, filename, now, deps.fetch)
  if (!made.ok) return fromProviderError(made.error, 'Dropbox')

  // The expiry record is written BEFORE the link is returned: a link that is
  // live with no record to delete it would outlive its promised three days.
  await deps.repo.addPending({ path: made.value.path, expiresAt: made.value.expiresAt, attempts: 0 })
  await deps.repo.addHistory({
    url: made.value.url, provider: 'dropbox', expiresAt: made.value.expiresAt, createdAt: now,
  })
  await deps.schedule(nextWakeTime(await deps.repo.pending(), now, false))
  return { ok: true, url: made.value.url, expiresAt: made.value.expiresAt, provider: 'dropbox' }
}

async function shareAnonymously(
  blob: Blob, filename: string, confirmed: boolean, deps: CreateShareDeps,
): Promise<ShareOutcome> {
  if (!(await deps.anonymousPermitted())) {
    return failure(
      'permission',
      'Anonymous sharing is not enabled. Turn it on under "Anonymous temporary host" in Settings.',
    )
  }
  // Checked here, in the worker, not only in the UI: the confirmation is the
  // consent for sending the image to a third party, so it cannot be a button
  // that a different caller could skip.
  if (!confirmed && !(await deps.anonymousAcknowledged())) {
    return failure('needs-confirmation', ANONYMOUS_WARNING)
  }

  const now = deps.now()
  const made = await uploadToLitterbox(blob, filename, now, deps.fetch)
  if (!made.ok) return fromProviderError(made.error, 'Litterbox')

  if (confirmed) await deps.acknowledgeAnonymous()
  await deps.repo.addHistory({
    url: made.value.url, provider: 'litterbox', expiresAt: made.value.expiresAt, createdAt: now,
  })
  return { ok: true, url: made.value.url, expiresAt: made.value.expiresAt, provider: 'litterbox' }
}

export async function createShare(
  target: ShareTarget,
  blob: Blob,
  filename: string,
  confirmedAnonymous: boolean,
  deps: CreateShareDeps,
): Promise<ShareOutcome> {
  return target === 'dropbox'
    ? await shareToDropbox(blob, filename, deps)
    : await shareAnonymously(blob, filename, confirmedAnonymous, deps)
}
