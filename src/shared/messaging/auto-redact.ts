/**
 * The editor's one question to the worker about settings (PRD FR-45).
 *
 * Settings are zod-validated on read in the worker (`settings-repo`). The
 * editor chunk is a content script and must not carry zod, so it asks the
 * worker and receives a bare boolean. Anything other than an explicit `true`
 * is treated as OFF: an unreadable setting must never turn a destructive
 * action on.
 */

export const AUTO_REDACT_QUERY = { kind: 'settings/auto-redact' } as const

export function isAutoRedactQuery(raw: unknown): boolean {
  return (
    typeof raw === 'object' &&
    raw !== null &&
    (raw as { kind?: unknown }).kind === AUTO_REDACT_QUERY.kind
  )
}

export function readAutoRedactReply(raw: unknown): boolean {
  return (
    typeof raw === 'object' &&
    raw !== null &&
    (raw as { ok?: unknown }).ok === true &&
    (raw as { autoRedact?: unknown }).autoRedact === true
  )
}
