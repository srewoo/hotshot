/**
 * The annotation palette and weight ladder, in a module with no UI imports.
 *
 * They used to live in toolbar.ts, but style presets need them and the toolbar
 * renders presets - leaving them there made an import cycle. `toolbar` still
 * re-exports both, so existing importers are unaffected.
 */

/** FR-11: six opinionated colours, keys 1-6. No picker - a picker is a mouse tax. */
export const PALETTE: readonly string[] = [
  '#FF5A00',
  '#C4321E',
  '#D9A400',
  '#3FA46A',
  '#1F6FEB',
  '#0E0E0D',
]

export const WEIGHTS: readonly number[] = [2, 4, 7]
