/**
 * The offscreen document, created on demand and shared (Architecture §3).
 *
 * MV3 allows exactly ONE offscreen document per extension, and it now has two
 * jobs: compositing full-page tiles (`DOM_PARSER`) and hosting the OCR worker
 * (`WORKERS`) — an extension-origin Worker cannot be spawned from a content
 * script, which runs in the page's origin. Both reasons are declared together
 * because whichever job starts first creates the document, and the reasons
 * cannot be amended afterwards.
 */

const OFFSCREEN_PATH = 'src/offscreen/index.html'

/** Creation is idempotent: a second caller finds the first caller's document. */
export async function ensureOffscreen(): Promise<void> {
  const existing = await chrome.runtime.getContexts({
    contextTypes: [chrome.runtime.ContextType.OFFSCREEN_DOCUMENT],
  })
  if (existing.length > 0) return

  await chrome.offscreen.createDocument({
    url: OFFSCREEN_PATH,
    reasons: [chrome.offscreen.Reason.DOM_PARSER, chrome.offscreen.Reason.WORKERS],
    justification:
      'Compositing full-page screenshot tiles, and running local text recognition in a worker.',
  })
}
