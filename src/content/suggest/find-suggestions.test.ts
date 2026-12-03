// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest'
import { findSuggestions } from './find-suggestions'
import type { CaptureView } from './rect-map'

/**
 * happy-dom has no layout, so the geometry is supplied: a text range reports a
 * box at `x = 100 + 8 × offset` on the line named by its parent's `data-y`.
 * That is enough to check what this module is responsible for — which matches
 * become suggestions, and that they land through the shared mapping — while
 * the real layout engine is exercised by `e2e/suggestions.spec.ts`.
 */

const OWN = 'data-hotshot-overlay'
const CHAR = 8
const LINE_H = 16

const view = (dpr = 1): CaptureView => ({
  crop: { x: 0, y: 0, width: 800 * dpr, height: 600 * dpr },
  scale: { zoom: 1, dpr },
})

function stubLayout(): void {
  vi.spyOn(Range.prototype, 'getClientRects').mockImplementation(function (this: Range) {
    const y = Number(this.startContainer.parentElement?.getAttribute('data-y') ?? 0)
    return [
      { x: 100 + this.startOffset * CHAR, y, width: (this.endOffset - this.startOffset) * CHAR, height: LINE_H },
    ] as unknown as DOMRectList
  })
}

function stubPainted(hit: () => Element[]): void {
  Object.defineProperty(document, 'elementsFromPoint', { configurable: true, value: hit })
}

beforeEach(() => {
  document.body.innerHTML = ''
  stubLayout()
  stubPainted(() => [document.body])
})

afterEach(() => vi.restoreAllMocks())

function scan(dpr = 1) {
  return findSuggestions(document, view(dpr), { ownAttribute: OWN })
}

describe('findSuggestions', () => {
  test('finds an email and a card and maps each to a padded capture box', () => {
    document.body.innerHTML =
      '<p data-y="40">jane@example.com</p><p data-y="80">4111 1111 1111 1111</p>'
    const { suggestions } = scan()

    expect(suggestions.map((s) => s.kind)).toEqual(['email', 'card'])
    // email: 16 chars from offset 0 → x 100, w 128; padded by 2px each side.
    expect(suggestions[0]?.rects).toEqual([{ x: 98, y: 38, width: 132, height: 20 }])
    expect(suggestions[1]?.rects[0]).toEqual({ x: 98, y: 78, width: 19 * CHAR + 4, height: 20 })
  })

  test('maps through the device pixel ratio', () => {
    document.body.innerHTML = '<p data-y="40">jane@example.com</p>'
    const [only] = scan(2).suggestions
    expect(only?.rects[0]).toEqual({ x: 198, y: 78, width: 128 * 2 + 4, height: 16 * 2 + 4 })
  })

  test('finds only the sensitive substring within a longer text node', () => {
    document.body.innerHTML = '<p data-y="40">Mail jane@example.com now</p>'
    const [only] = scan().suggestions
    // "Mail " is 5 chars, so the box starts at x = 100 + 5×8, less 2px padding.
    expect(only?.rects[0]?.x).toBe(100 + 5 * CHAR - 2)
  })

  test('skips text that lies outside the capture', () => {
    document.body.innerHTML = '<p data-y="900">jane@example.com</p>'
    expect(scan().suggestions).toEqual([])
  })

  test('skips text that is not painted at its position (covered, clipped, hidden)', () => {
    document.body.innerHTML = '<p data-y="40">jane@example.com</p><div id="modal"></div>'
    stubPainted(() => [document.getElementById('modal') as Element])
    expect(scan().suggestions).toEqual([])
  })

  test('suggests a password field whatever it contains, and uses the field box', () => {
    document.body.innerHTML = '<input type="password" value="hunter2">'
    vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockReturnValue({
      x: 20,
      y: 30,
      width: 200,
      height: 24,
    } as DOMRect)
    const { suggestions } = scan()
    expect(suggestions.map((s) => s.kind)).toEqual(['password'])
    expect(suggestions[0]?.rects[0]).toEqual({ x: 18, y: 28, width: 204, height: 28 })
  })

  test('ignores an empty password field and a checkbox', () => {
    document.body.innerHTML = '<input type="password"><input type="checkbox" value="4111111111111111">'
    expect(scan().suggestions).toEqual([])
  })

  test('suggests a text field only when its VALUE matches a detector', () => {
    document.body.innerHTML =
      '<input type="text" value="jane@example.com"><input type="text" value="just a name">'
    vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockReturnValue({
      x: 20,
      y: 30,
      width: 200,
      height: 24,
    } as DOMRect)
    expect(scan().suggestions.map((s) => s.kind)).toEqual(['email'])
  })

  test('treats autocomplete=cc-number as sensitive even for an unmatched value', () => {
    document.body.innerHTML = '<input autocomplete="cc-number" value="9999">'
    vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockReturnValue({
      x: 20,
      y: 30,
      width: 200,
      height: 24,
    } as DOMRect)
    expect(scan().suggestions.map((s) => s.kind)).toEqual(['password'])
  })

  test('reaches into an open shadow root', () => {
    const host = document.createElement('div')
    document.body.append(host)
    host.attachShadow({ mode: 'open' }).innerHTML = '<p data-y="40">jane@example.com</p>'
    expect(scan().suggestions.map((s) => s.kind)).toEqual(['email'])
  })

  test("never reports Hotshot's own UI", () => {
    document.body.innerHTML = `<div ${OWN}><p data-y="40">jane@example.com</p></div>`
    expect(scan().suggestions).toEqual([])
  })

  test('gives each suggestion a stable id and reports a truncated scan', () => {
    document.body.innerHTML = Array.from(
      { length: 30 },
      (_, i) => `<p data-y="${i * 4}">user${i}@example.com</p>`,
    ).join('')
    const result = findSuggestions(document, view(), {
      ownAttribute: OWN,
      limits: { maxNodes: 12, budgetMs: 1_000, now: () => 0 },
    })
    expect(result.stop).toBe('node-cap')
    expect(new Set(result.suggestions.map((s) => s.id)).size).toBe(result.suggestions.length)
  })
})
