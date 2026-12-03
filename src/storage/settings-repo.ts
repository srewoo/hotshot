import { z } from 'zod'
import type { StorageArea } from './token-repo'
import { DEFAULT_TICKET_TEMPLATES, ticketTemplatesSchema } from '../shared/ticket-template'
import { DEFAULT_MAX_LOAD_ROUNDS, MAX_LOAD_ROUNDS_LIMIT } from '../shared/geometry/growth-plan'

/**
 * User settings (PRD FR-17, FR-24, FR-26).
 *
 * Stored data is validated on every read. An older extension version, a
 * hand-edited profile, or a partially-written record can put anything here,
 * and falling back to defaults beats crashing on every capture.
 */

const KEY = 'hotshot.settings'

export const settingsSchema = z.object({
  defaultMode: z.enum(['region', 'fullpage', 'element']),
  defaultDestination: z.enum(['clipboard', 'download', 'jira', 'notion', 'clickup']),
  retention: z.enum(['session', '7d', '30d']),
  filenameTemplate: z.string().min(1),
  titleTemplate: z.string().min(1),
  /** FR-17: each field individually toggleable. */
  autoContext: z.object({
    url: z.boolean(),
    title: z.boolean(),
    viewport: z.boolean(),
    devicePixelRatio: z.boolean(),
    timestamp: z.boolean(),
    userAgent: z.boolean(),
  }),
  /**
   * FR-2: how many times a full-page capture scrolls to the bottom and waits
   * for more content before it measures the page.
   *
   * `.catch()` rather than a plain number, because this field did not exist in
   * 1.1. A required field would fail the whole-object parse for every user who
   * upgraded, and `read()` answers a failed parse by discarding ALL of their
   * settings — a new capture option is not worth resetting someone's
   * destinations and templates.
   */
  maxLoadRounds: z
    .number()
    .int()
    .min(0)
    .max(MAX_LOAD_ROUNDS_LIMIT)
    .catch(DEFAULT_MAX_LOAD_ROUNDS),
  /**
   * Preferred recording container. `.catch()` for the same reason as
   * `maxLoadRounds`: absent in older stored settings, and a new field must not
   * reset the rest. MP4 is a preference only; the recorder falls back to WebM
   * where Chrome cannot encode it.
   */
  recordFormat: z.enum(['mp4', 'webm']).catch('mp4'),
  /**
   * Description template and per-service overrides (FR-18 extended). `.catch`
   * for the same reason as `maxLoadRounds`: a field added after 1.1 must not
   * reset an upgrader's other settings.
   */
  ticketTemplates: ticketTemplatesSchema.catch(DEFAULT_TICKET_TEMPLATES),
  /**
   * FR-45: apply suggested redactions the moment the editor opens, instead of
   * waiting for the user to review and press the key. Off by default — it is a
   * destructive action — and `.catch(false)` so an older stored record, which
   * lacks the field, keeps the rest of its settings.
   */
  autoApplyRedactions: z.boolean().catch(false),
  anonymousStats: z.boolean(),
})

export type Settings = z.infer<typeof settingsSchema>

export const DEFAULT_SETTINGS: Settings = {
  defaultMode: 'region',
  defaultDestination: 'clipboard',
  retention: '7d',
  filenameTemplate: '{host}-{date}-{time}',
  titleTemplate: '{title} — {date}',
  maxLoadRounds: DEFAULT_MAX_LOAD_ROUNDS,
  recordFormat: 'mp4',
  ticketTemplates: DEFAULT_TICKET_TEMPLATES,
  autoContext: {
    url: true,
    title: true,
    viewport: true,
    devicePixelRatio: true,
    timestamp: true,
    // PII-adjacent in some organisations, so this is the one opt-in field.
    userAgent: false,
  },
  autoApplyRedactions: false,
  // PRD §9: default-off is the entire basis of the privacy claim. Turning
  // this on must always be a deliberate act by the user.
  anonymousStats: false,
}

export interface SettingsRepo {
  read(): Promise<Settings>
  update(patch: Partial<Settings>): Promise<void>
}

export function createSettingsRepo(area: StorageArea): SettingsRepo {
  async function read(): Promise<Settings> {
    const stored = await area.get([KEY])
    const parsed = settingsSchema.safeParse(stored[KEY])
    return parsed.success ? parsed.data : DEFAULT_SETTINGS
  }

  return {
    read,
    async update(patch) {
      const current = await read()
      await area.set({ [KEY]: { ...current, ...patch } })
    },
  }
}
