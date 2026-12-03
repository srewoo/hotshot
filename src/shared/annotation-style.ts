/**
 * The shape of the annotation style space, shared by the editor and storage.
 *
 * Presets store INDICES into the palette and weight ladder rather than hex
 * values and pixel widths: if a palette colour is ever retuned, a saved
 * "Bug" preset follows it instead of freezing the old shade. The sizes live
 * here (not in the toolbar) so the storage layer can validate ranges without
 * importing editor code; a test pins them to the toolbar's real arrays.
 */
export const PALETTE_SIZE = 6
export const WEIGHT_COUNT = 3
/** Slots the user can overwrite; the 3 built-ins are fixed. */
export const USER_PRESET_SLOTS = 3
export const MAX_STAMP_LABELS = 8
export const MAX_STAMP_LABEL_CHARS = 24
export const MAX_PRESET_NAME_CHARS = 16
