// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest'
import { extractPageText } from './page-text'
import type { CaptureView } from './rect-map'

/**
 * Layout is supplied, as in `find-suggestions.test.ts`: a range reports a box
 * at `x = 10 + 8 × offset`, on the line named by its parent's `data-y`. The
 * point under test is selection (which words are in the capture), ordering and
 * the redaction guarantee — not the browser's layout, which the e2e covers.
 */

const OWN = 'data-hotshot-overlay'
const CHAR = 8

const view: CaptureView = {
  crop: { x: 0, y: 0, width: 400, height: 200 },
  scale: { zoom: 1, dpr: 1 },
}

function stubLayout(): void {
  vi.spyOn(Range.prototype, 'getBoundingClientRect').mockImplementation(function (this: Range) {
    const y = Number(this.startContainer.parentElement?.getAttribute('data-y') ?? 0)
    const x = Number(this.startContainer.parentElement?.getAttribute('data-x') ?? 10)
    return {
      x: x + this.startOffset * CHAR,
      y,
      width: (this.endOffset - this.startOffset) * CHAR,
      height: 16,
    } as DOMRect
  })
}

beforeEach(() => {
  document.body.innerHTML = ''
  stubLayout()
  Object.defineProperty(document, 'elementsFromPoint', {
    configurable: true,
    value: () => [document.body],
  })
})

afterEach(() => vi.restoreAllMocks())

const extract = (redacted: Array<{ x: number; y: number; width: number; height: number }> = []) =>
  extractPageText(document, view, { ownAttribute: OWN, redacted })

describe('extractPageText', () => {
  test('returns the text in reading order, one line per row', () => {
    document.body.innerHTML =
      '<p data-y="36">second line</p><p data-y="20">first line</p>'
    expect(extract().text).toBe('first line\nsecond line')
  })

  test('orders a row by position even when the DOM lists it backwards', () => {
    document.body.innerHTML =
      '<span data-y="20" data-x="200">right</span><span data-y="20" data-x="10">left</span>'
    expect(extract().text).toBe('left\tright')
  })

  test('keeps only the words inside the captured rectangle', () => {
    // 60 chars wide: the last words run past the 400px crop.
    document.body.innerHTML =
      '<p data-y="20">aaaa bbbb cccc dddd eeee ffff gggg hhhh iiii jjjj kkkk lll</p>'
    const { text } = extract()
    expect(text.startsWith('aaaa bbbb')).toBe(true)
    // Word k starts at 10 + 5k×8; the crop ends at 400, so late words are cut.
    expect(text).not.toContain('lll')
    expect(text).toContain('iiii')
  })

  test('drops text on lines outside the crop', () => {
    document.body.innerHTML = '<p data-y="20">visible</p><p data-y="500">offscreen</p>'
    expect(extract().text).toBe('visible')
  })

  test('REDACTED text is never copied', () => {
    document.body.innerHTML = '<p data-y="20">public jane@example.com public</p>'
    // The email starts at char 7: x = 10 + 56 = 66 .. 66 + 128 = 194.
    const text = extract([{ x: 60, y: 10, width: 140, height: 30 }]).text
    expect(text).not.toContain('jane')
    expect(text).toContain('public')
  })

  test('text that is not painted there (covered or clipped) is excluded', () => {
    document.body.innerHTML = '<p data-y="20">hidden</p><div id="cover"></div>'
    Object.defineProperty(document, 'elementsFromPoint', {
      configurable: true,
      value: () => [document.getElementById('cover') as Element],
    })
    expect(extract().text).toBe('')
  })

  test('includes the value of a text input but never a password', () => {
    document.body.innerHTML = '<input value="typed value"><input type="password" value="hunter2">'
    vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockReturnValue({
      x: 20,
      y: 30,
      width: 200,
      height: 24,
    } as DOMRect)
    const { text } = extract()
    expect(text).toContain('typed value')
    expect(text).not.toContain('hunter2')
  })

  test("never includes Hotshot's own UI", () => {
    document.body.innerHTML = `<div ${OWN}><p data-y="20">our toast</p></div><p data-y="60">page</p>`
    expect(extract().text).toBe('page')
  })

  test('reads open shadow roots', () => {
    const host = document.createElement('div')
    document.body.append(host)
    host.attachShadow({ mode: 'open' }).innerHTML = '<p data-y="20">inside shadow</p>'
    expect(extract().text).toBe('inside shadow')
  })

  test('is empty when the region holds no text, so the caller can fall back to OCR', () => {
    document.body.innerHTML = '<canvas></canvas>'
    expect(extract().text).toBe('')
  })
})
