import { z } from 'zod'
import { chromeLocalArea, createTokenRepo } from '../storage/token-repo'
import { createShareRepo } from '../shares/share-repo'
import { createShare, type CreateShareDeps, type ShareOutcome } from '../shares/create-share'
import { sweepExpiredShares } from '../shares/share-sweep'
import { SHARE_ALARM, scheduleShareAlarm } from '../shares/share-alarm'
import { deleteDropboxFile } from '../integrations/dropbox/delete-file'
import { LITTERBOX_ORIGIN } from '../integrations/litterbox/upload'
import { IMAGE_DATA_URL } from './destinations'

/**
 * Share links (Dropbox 3-day, anonymous 72 h) and their expiry.
 *
 * The worker owns this for the usual reason — tokens never reach a page — and
 * for a second one: the expiry sweep must run with no page open at all.
 */

const ACK_KEY = 'hotshot.litterbox.acknowledged'
const area = chromeLocalArea()
const tokens = createTokenRepo(area)
const repo = createShareRepo(area)

const requestSchema = z.object({
  kind: z.literal('shares/create'),
  target: z.enum(['dropbox', 'litterbox']),
  dataUrl: z.string().regex(IMAGE_DATA_URL),
  confirmedAnonymous: z.boolean().optional(),
})

const schedule = (when: number | null): Promise<void> =>
  scheduleShareAlarm(chrome.alarms, when, Date.now())

const deps: CreateShareDeps = {
  repo,
  now: () => Date.now(),
  fetch: (input, init) => fetch(input, init),
  dropboxToken: () => tokens.get('dropbox'),
  anonymousPermitted: () => chrome.permissions.contains({ origins: [LITTERBOX_ORIGIN] }),
  anonymousAcknowledged: async () => (await area.get([ACK_KEY]))[ACK_KEY] === true,
  acknowledgeAnonymous: () => area.set({ [ACK_KEY]: true }),
  schedule,
}

export async function runShareSweep(): Promise<void> {
  const token = await tokens.get('dropbox')
  await sweepExpiredShares({
    repo,
    now: () => Date.now(),
    // No token means the delete cannot be attempted; the record stays so a
    // reconnect still cleans up.
    deleteFile: async (path) => (token ? await deleteDropboxFile(token, path, fetch) : null),
    schedule,
    warn: (message) => console.error(`[Hotshot] ${message}`),
  })
}

async function handleCreate(message: unknown): Promise<ShareOutcome> {
  const parsed = requestSchema.safeParse(message)
  if (!parsed.success) {
    return { ok: false, kind: 'invalid', message: 'The capture could not be read for sharing.' }
  }
  const { target, dataUrl, confirmedAnonymous } = parsed.data
  const blob = await (await fetch(dataUrl)).blob()
  const extension = blob.type === 'image/jpeg' ? 'jpg' : 'png'
  // A fixed, ASCII name: nothing from the page ends up in a public URL.
  return await createShare(target, blob, `hotshot-${Date.now()}.${extension}`, confirmedAnonymous === true, deps)
}

async function handleState(): Promise<{
  dropbox: boolean
  anonymous: { enabled: boolean; acknowledged: boolean }
}> {
  return {
    dropbox: (await tokens.get('dropbox')) !== null,
    anonymous: {
      enabled: await deps.anonymousPermitted(),
      acknowledged: await deps.anonymousAcknowledged(),
    },
  }
}

export function registerShareRoutes(): void {
  chrome.alarms.onAlarm.addListener((alarm) => {
    if (alarm.name === SHARE_ALARM) void runShareSweep()
  })
  chrome.runtime.onStartup.addListener(() => void runShareSweep())
  // Also on every worker wake: cheap (one storage read), and covers an
  // install/update where onStartup does not fire.
  void runShareSweep()

  chrome.runtime.onMessage.addListener((message: unknown, _sender, sendResponse) => {
    const kind = (message as { kind?: unknown } | null)?.kind
    if (kind !== 'shares/create' && kind !== 'shares/state' && kind !== 'shares/list') {
      return undefined
    }
    void (async () => {
      try {
        if (kind === 'shares/create') sendResponse(await handleCreate(message))
        else if (kind === 'shares/state') sendResponse(await handleState())
        else sendResponse({ shares: await repo.history(Date.now()) })
      } catch (error: unknown) {
        sendResponse({
          ok: false,
          kind: 'unknown',
          message: error instanceof Error ? error.message : 'The share failed unexpectedly.',
        })
      }
    })()
    return true
  })
}
