import type { AnnotationCommand, AnnotationPoint } from './command-list'
import type { ToolbarState } from './toolbar'

/**
 * Marks placed with a single click, with no drag.
 *
 * Separate from mark-editing so adding a placed tool (the step badge, then the
 * callout stamp) does not grow the gesture state machine. Text is placed too,
 * but goes through an inline input first, so it is not here.
 *
 * Returns null for any tool that needs a drag.
 */
export function pointMark(
  state: ToolbarState,
  id: string,
  at: AnnotationPoint,
): AnnotationCommand | null {
  const base = { id, color: state.color, weight: state.weight, points: [at] }
  if (state.tool === 'number') return { ...base, tool: 'number' }
  // The label is copied onto the command, not referenced: cycling the active
  // label afterwards must not rewrite stamps that are already on the image.
  if (state.tool === 'stamp') return { ...base, tool: 'stamp', text: state.stampLabel }
  return null
}
