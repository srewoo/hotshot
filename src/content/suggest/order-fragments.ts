import type { CssRect } from '../../shared/geometry/device-rect'

/**
 * Reading order for text fragments (PRD FR-46).
 *
 * DOM order is not reading order: a flex row, a CSS grid, an absolutely
 * positioned label and a table all lay out differently from how their nodes
 * are written. The screenshot shows the LAYOUT, so the text is ordered by
 * where it is — top to bottom into lines, left to right within a line — which
 * is also what OCR would produce, so the two tiers read alike.
 *
 * Pure geometry, so it is tested without a browser.
 */

export interface TextFragment {
  readonly text: string
  /** Any consistent coordinate space; only relative position matters. */
  readonly rect: CssRect
  /**
   * `space` when the source text had whitespace here, so the join is certain.
   * `auto` at a node boundary, where a gap in the layout is the only evidence.
   */
  readonly leading: 'space' | 'auto'
}

/** A gap at least this many line-heights wide is a column or table cell. */
const COLUMN_GAP_LINES = 2.5
/** Below this fraction of a line height, adjacent nodes are one word. */
const WORD_GAP_LINES = 0.1
/** A vertical gap over this fraction of a line height starts a new paragraph. */
const PARAGRAPH_GAP_LINES = 0.6

interface Line {
  top: number
  bottom: number
  members: TextFragment[]
}

function groupIntoLines(fragments: readonly TextFragment[]): Line[] {
  const lines: Line[] = []
  for (const fragment of [...fragments].sort((a, b) => a.rect.y - b.rect.y)) {
    const middle = fragment.rect.y + fragment.rect.height / 2
    const line = lines.find((l) => middle >= l.top && middle <= l.bottom)
    if (line) {
      line.members.push(fragment)
      line.top = Math.min(line.top, fragment.rect.y)
      line.bottom = Math.max(line.bottom, fragment.rect.y + fragment.rect.height)
    } else {
      lines.push({
        top: fragment.rect.y,
        bottom: fragment.rect.y + fragment.rect.height,
        members: [fragment],
      })
    }
  }
  return lines.sort((a, b) => a.top - b.top)
}

function joinLine(line: Line): string {
  const members = [...line.members].sort((a, b) => a.rect.x - b.rect.x)
  let out = ''
  let previous: TextFragment | null = null
  for (const fragment of members) {
    if (previous) {
      const height = Math.max(previous.rect.height, 1)
      const gap = fragment.rect.x - (previous.rect.x + previous.rect.width)
      if (gap > height * COLUMN_GAP_LINES) out += '\t'
      else if (fragment.leading === 'space' || gap > height * WORD_GAP_LINES) out += ' '
    }
    out += fragment.text
    previous = fragment
  }
  return out
}

/** Joins fragments into lines of text, with a blank line between paragraphs. */
export function orderFragments(fragments: readonly TextFragment[]): string {
  const lines = groupIntoLines(fragments)
  const out: string[] = []
  let previous: Line | null = null
  for (const line of lines) {
    if (previous) {
      const height = Math.max(previous.bottom - previous.top, 1)
      if (line.top - previous.bottom > height * PARAGRAPH_GAP_LINES) out.push('')
    }
    out.push(joinLine(line))
    previous = line
  }
  return out.join('\n')
}

/** Whether text is worth putting on the clipboard instead of falling back to OCR. */
export function isSufficientText(text: string): boolean {
  // Three letters or digits: a lone "OK" button label inside a screenshot of a
  // canvas is not the text the user is after.
  return (text.match(/[\p{L}\p{N}]/gu) ?? []).length >= 3
}
