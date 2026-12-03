import { isAutoRedactQuery } from '../shared/messaging/auto-redact'
import { createSettingsRepo } from '../storage/settings-repo'
import { chromeLocalArea } from '../storage/token-repo'

/**
 * Answers the editor's settings question (PRD FR-45).
 *
 * The editor is a content script and cannot carry zod, so the worker reads the
 * zod-validated settings and replies with the single boolean it needs.
 */
export function registerSettingsRoutes(): void {
  chrome.runtime.onMessage.addListener((message: unknown, sender, sendResponse) => {
    if (!isAutoRedactQuery(message)) return undefined
    if (sender.tab === undefined) return undefined

    void createSettingsRepo(chromeLocalArea())
      .read()
      .then(
        (settings) => sendResponse({ ok: true, autoRedact: settings.autoApplyRedactions }),
        (error: unknown) => {
          // Off, and loud: the editor treats anything but an explicit `true`
          // as disabled, and this says why in the worker's console.
          console.error(
            `[Hotshot] could not read settings: ${error instanceof Error ? error.message : String(error)}`,
          )
          sendResponse({ ok: false })
        },
      )
    return true
  })
}
