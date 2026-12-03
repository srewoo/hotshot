import type { CssRect } from '../../shared/geometry/device-rect'
import type { AnnotationCommand } from '../annotate/command-list'
import { AUTO_REDACT_QUERY, readAutoRedactReply } from '../../shared/messaging/auto-redact'

/** The boxes, in capture px, that the live `redact` commands cover. */
export function redactedRects(commands: readonly AnnotationCommand[]): CssRect[] {
  const rects: CssRect[] = []
  for (const command of commands) {
    const [a, b] = command.points
    if (command.tool !== 'redact' || !a || !b) continue
    rects.push({
      x: Math.min(a.x, b.x),
      y: Math.min(a.y, b.y),
      width: Math.abs(b.x - a.x),
      height: Math.abs(b.y - a.y),
    })
  }
  return rects
}

/**
 * Whether the user opted into auto-applying suggestions (PRD FR-45).
 *
 * Any failure resolves to OFF: this setting turns on a destructive edit, so an
 * unreadable answer must never be read as consent. The failure is logged — not
 * swallowed — with a message that carries no page content.
 */
export async function queryAutoRedact(): Promise<boolean> {
  try {
    return readAutoRedactReply(await chrome.runtime.sendMessage(AUTO_REDACT_QUERY))
  } catch (error: unknown) {
    console.warn(
      `[Hotshot] could not read the auto-redact setting, leaving it off: ${
        error instanceof Error ? error.message : String(error)
      }`,
    )
    return false
  }
}
