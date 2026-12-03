/**
 * Wording for the share UI, as pure functions so it can be tested.
 */

export { ANONYMOUS_WARNING, DROPBOX_NOTE } from '../../shares/copy'

/** "Dec 6, 14:03" in the user's locale and zone. */
export function formatExpiry(expiresAt: number, locale?: string): string {
  return new Date(expiresAt).toLocaleString(locale, {
    month: 'short',
    day: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  })
}

export interface AnonymousChoice {
  readonly label: string
  /** The click would upload. False when the user must first enable or confirm. */
  readonly actionable: boolean
}

/**
 * What the anonymous option says and does right now.
 *
 * Enabling is a Settings action (a content script cannot request permissions),
 * and the first upload needs one more explicit click.
 */
export function anonymousChoice(
  state: { readonly enabled: boolean; readonly acknowledged: boolean },
  confirming: boolean,
): AnonymousChoice {
  if (!state.enabled) {
    return { label: 'Anonymous, 72 hours — turn on in Settings first', actionable: false }
  }
  if (!state.acknowledged && confirming) {
    return { label: 'Confirm: upload this image anonymously', actionable: true }
  }
  return { label: 'Anonymous, 72 hours', actionable: true }
}
