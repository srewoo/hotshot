import type { Result } from '../shared/result'

/**
 * The seam OAuth drops into in v2 (Architecture §4.2).
 *
 * If a v2 change forces edits outside a provider's own `client.ts`, this
 * interface was drawn wrong.
 */
export type ProviderErrorKind =
  | 'auth' | 'forbidden' | 'not-found' | 'too-large'
  | 'rate-limited' | 'network' | 'schema' | 'unknown'

export interface ProviderError {
  readonly kind: ProviderErrorKind
  /** Plain language, shown to the user. Never contains a token. */
  readonly message: string
  readonly status?: number
  /**
   * The service's own response body, truncated.
   *
   * Kept separate from `message` so a connector can distinguish causes that
   * share a status — a Notion 400 is an expired upload OR a malformed request,
   * and telling the user the wrong one sends them chasing the wrong problem.
   */
  readonly detail?: string
}

export interface Identity {
  readonly accountId: string
  readonly displayName: string
}

export interface TargetRef { readonly key: string }

/**
 * A destination the user could plausibly mean (PRD FR-41).
 *
 * The point of the type is the `title`: asking someone to type `ABC-412` from
 * memory sends them to another tab to look it up, which is the exact app
 * switch the product exists to remove. A picker needs something human to show.
 */
export interface TargetCandidate {
  /** The identifier `attachImage` takes. */
  readonly key: string
  readonly title: string
  /** Secondary line — project, list, or status. Never required. */
  readonly hint?: string | undefined
}

/**
 * The auto-context (FR-17), ready to be written wherever the service puts
 * prose next to a file.
 *
 * `body` is plain text with one fact per line, already filtered by the user's
 * toggles — a connector decides where it goes and how it is marked up, never
 * what is in it. `filename` is carried because the two connectors with no
 * comment surface identify the note by the file it belongs to.
 */
export interface ContextNote {
  readonly body: string
  /** The name `attachImage` stored the image under. */
  readonly filename: string
}

export interface IntegrationProvider {
  testConnection(): Promise<Result<Identity, ProviderError>>
  attachImage(target: TargetRef, blob: Blob, filename: string): Promise<Result<{ id: string }, ProviderError>>
  /**
   * Writes the capture's context next to the image just attached (FR-17).
   *
   * REQUIRED, not optional, and that is the point. This started as six
   * checkboxes in Settings whose value was computed, returned, and dropped,
   * because no connector had anywhere to put it — a setting that changes
   * nothing observable is worse than no setting. An optional method would let
   * the ninth connector reintroduce exactly that.
   *
   * Called only after `attachImage` has succeeded, and its failure never fails
   * the ship: the screenshot has already landed, and reporting that as a
   * failure would send the user to re-send a capture that is already there.
   */
  postContext(target: TargetRef, note: ContextNote): Promise<Result<void, ProviderError>>
  /**
   * Plausible targets for a query (FR-41).
   *
   * An EMPTY query means "what would I most likely want right now" — recently
   * viewed or assigned work — which is what makes the picker useful before the
   * user has typed anything. Searching happens service-side wherever the API
   * supports it, so the result reflects the whole account rather than a local
   * cache of whatever was seen before.
   */
  searchTargets(query: string): Promise<Result<readonly TargetCandidate[], ProviderError>>
}
