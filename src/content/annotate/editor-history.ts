import { createCommandList, type CommandList } from './command-list'

/**
 * History across destructive baseline changes (PRD FR-10, FR-12).
 *
 * Vector marks, redact and blur all REPLAY from the command list onto an
 * unchanged baseline, so they cost no snapshots. Crop is the exception: it
 * changes the baseline itself (the canvas gets smaller), and the original
 * pixels outside the crop are gone unless kept. Each crop therefore snapshots
 * the previous baseline plus the command list that was drawn on it - and FR-10
 * caps those at three, because each is a full raster.
 *
 * This object presents the CURRENT list through the ordinary `CommandList`
 * interface, so mark-editing and the keymap are unaware that a crop happened.
 * Generic over the bitmap type so the stack logic is testable without a canvas.
 *
 * Redo does not cross a crop: undoing a crop discards the cropped baseline,
 * and keeping it would be a second raster per level for a rare gesture.
 */

export const MAX_DESTRUCTIVE_SNAPSHOTS = 3

interface Baseline<B> {
  readonly bitmap: B
  readonly commands: CommandList
}

export type RestoreOutcome<B> =
  /** The previous baseline, to be shown again; the caller disposes the one it replaces. */
  | { readonly kind: 'restored'; readonly bitmap: B }
  /** FR-10: a named refusal, not a silent no-op, once the oldest snapshot is gone. */
  | { readonly kind: 'refused'; readonly message: string }
  | { readonly kind: 'nothing' }

export interface EditorHistory<B> extends CommandList {
  /**
   * Records `previous` as a snapshot and starts a fresh command list on the new
   * baseline. Returns any snapshot evicted to stay within the cap, so the
   * caller can release its bitmap.
   */
  pushBaseline(previous: B): readonly B[]
  restoreBaseline(): RestoreOutcome<B>
  snapshotCount(): number
}

export function createEditorHistory<B>(): EditorHistory<B> {
  let current = createCommandList()
  const snapshots: Baseline<B>[] = []
  let evictions = 0

  return {
    commands: () => current.commands(),
    push: (command) => current.push(command),
    pushGroup: (commands) => current.pushGroup(commands),
    replace: (command) => current.replace(command),
    remove: (id) => current.remove(id),
    undo: () => current.undo(),
    redo: () => current.redo(),
    canUndo: () => current.canUndo(),
    canRedo: () => current.canRedo(),
    badgeNumbers: () => current.badgeNumbers(),

    pushBaseline(previous) {
      snapshots.push({ bitmap: previous, commands: current })
      current = createCommandList()
      const evicted: B[] = []
      while (snapshots.length > MAX_DESTRUCTIVE_SNAPSHOTS) {
        const oldest = snapshots.shift() as Baseline<B>
        evicted.push(oldest.bitmap)
        evictions++
      }
      return evicted
    },

    restoreBaseline() {
      const snapshot = snapshots.pop()
      if (!snapshot) {
        return evictions > 0
          ? {
              kind: 'refused',
              message: `Can't undo further - only the last ${MAX_DESTRUCTIVE_SNAPSHOTS} crops are kept.`,
            }
          : { kind: 'nothing' }
      }
      current = snapshot.commands
      return { kind: 'restored', bitmap: snapshot.bitmap }
    },

    snapshotCount: () => snapshots.length,
  }
}
