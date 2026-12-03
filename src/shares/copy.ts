/**
 * The disclosure wording, in one place so the editor, Settings, the worker's
 * refusal and the privacy policy cannot drift apart.
 */
export const ANONYMOUS_WARNING =
  'Uploads to a third-party anonymous host. Anyone with the link can view it for 72 hours. It cannot be deleted early.'

export const DROPBOX_NOTE =
  'Your Dropbox. Deleted automatically after 3 days while the browser is open.'

/**
 * Litterbox's per-file cap. Sources disagree (200 MB to 1 GB); a capture is
 * megabytes, so the conservative figure only constrains the absurd. Lives here
 * rather than beside the client because the editor needs it and must not pull
 * the client's validation library into the injected chunk.
 */
export const LITTERBOX_LIMIT_BYTES = 100_000_000
