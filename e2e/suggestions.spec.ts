import { fileURLToPath } from 'node:url'
import type { Page } from '@playwright/test'
import { test, expect } from './fixtures'

/**
 * Redaction suggestions and copy-text against a REAL layout engine
 * (PRD FR-45, FR-46).
 *
 * The unit tests supply geometry; this is where the mapping from the DOM's
 * rects to capture pixels meets the browser's own. The assertion that matters
 * is that a suggestion's box lands on the element it names, at the display
 * scales FR-40 worries about, and that the text the scan must NOT flag — an
 * order id, a date, a covered span, loopback — stays unflagged.
 */

const fixture = fileURLToPath(new URL('./fixtures/sensitive/sensitive.html', import.meta.url))
const VIEWPORT = { width: 1280, height: 720 }
/** Padding the scan adds around each box, in capture px (rect-map.REDACT_PAD_DEVICE_PX). */
const PAD = 2

type Rect = { x: number; y: number; width: number; height: number }

async function open(page: Page, dpr: number): Promise<void> {
  await page.goto(`file://${fixture}`)
  await page.waitForFunction(() => typeof window.__hotshotSuggest === 'function')
  // A real device-pixel ratio, set the way DevTools does, so `devicePixelRatio`
  // reads what the capture pipeline would read.
  const cdp = await page.context().newCDPSession(page)
  await cdp.send('Emulation.setDeviceMetricsOverride', {
    width: VIEWPORT.width,
    height: VIEWPORT.height,
    deviceScaleFactor: dpr,
    mobile: false,
  })
  expect(await page.evaluate(() => window.devicePixelRatio)).toBe(dpr)
}

async function scan(page: Page, dpr: number, crop: Rect) {
  return await page.evaluate(([c, d]) => window.__hotshotSuggest(c as Rect, d as number), [crop, dpr] as const)
}

const elementBox = (page: Page, id: string): Promise<Rect> =>
  page.evaluate((target) => {
    const find = (root: Document | ShadowRoot): Element | null =>
      root.getElementById(target) ??
      [...root.querySelectorAll('*')].map((e) => (e.shadowRoot ? find(e.shadowRoot) : null)).find(Boolean) ??
      null
    const r = (find(document) as Element).getBoundingClientRect()
    return { x: r.x, y: r.y, width: r.width, height: r.height }
  }, id)

for (const dpr of [1, 1.5, 2]) {
  test.describe(`at devicePixelRatio ${dpr}`, () => {
    const crop: Rect = { x: 0, y: 0, width: VIEWPORT.width * dpr, height: VIEWPORT.height * dpr }

    test('flags exactly the sensitive items and nothing else', async ({ page }) => {
      await open(page, dpr)
      const { suggestions, stop } = await scan(page, dpr, crop)

      expect(stop).toBe('complete')
      expect(suggestions.map((s) => s.kind).sort()).toEqual(
        // email, card, jwt, ip, password field, and the one inside the shadow root.
        ['card', 'email', 'email', 'ipv4', 'jwt', 'password'],
      )
    })

    test('each box lands on the element it names, within the padding', async ({ page }) => {
      await open(page, dpr)
      const { suggestions } = await scan(page, dpr, crop)

      const expectations: Array<[string, string]> = [
        ['email', 'email'],
        ['card', 'card'],
        ['jwt', 'jwt'],
        ['ipv4', 'ip'],
        ['password', 'password'],
      ]
      for (const [kind, id] of expectations) {
        const suggestion = suggestions.find((s) => s.kind === kind && s.rects.length > 0)!
        const box = await elementBox(page, id)
        const rect = suggestion.rects[0]!
        // Device px of the element, with the scan's padding on every side.
        const tolerance = 1.5
        expect(rect.x, `${kind} x`).toBeGreaterThanOrEqual(box.x * dpr - PAD - tolerance)
        expect(rect.x, `${kind} x`).toBeLessThanOrEqual(box.x * dpr - PAD + tolerance)
        expect(rect.y, `${kind} y`).toBeGreaterThanOrEqual(box.y * dpr - PAD - tolerance)
        expect(rect.y, `${kind} y`).toBeLessThanOrEqual(box.y * dpr - PAD + tolerance)
        // An input's box is the field; a text match is its own glyph run, so
        // width is only bounded loosely from below.
        expect(rect.height, `${kind} height`).toBeGreaterThanOrEqual(box.height * dpr - tolerance)
      }
    })

    test('leaves the order id, the date, loopback, the covered span and off-screen text alone', async ({
      page,
    }) => {
      await open(page, dpr)
      const { suggestions } = await scan(page, dpr, crop)
      const orderBox = await elementBox(page, 'order')
      const coveredBox = await elementBox(page, 'covered')

      const overlaps = (r: Rect, b: Rect) =>
        r.x < (b.x + b.width) * dpr && b.x * dpr < r.x + r.width && r.y < (b.y + b.height) * dpr && b.y * dpr < r.y + r.height

      for (const s of suggestions) {
        for (const r of s.rects) {
          expect(overlaps(r, orderBox), 'the order id was flagged').toBe(false)
          expect(overlaps(r, coveredBox), 'text hidden behind another element was flagged').toBe(false)
        }
      }
      // `far.away@…` sits at y=1400, below the 720px viewport: not in the capture.
      expect(suggestions.every((s) => s.rects.every((r) => r.y < crop.height))).toBe(true)
    })

    test('a crop that excludes an item does not report it, and boxes are crop-relative', async ({ page }) => {
      await open(page, dpr)
      const email = await elementBox(page, 'email')
      // A crop that starts just inside the email's left edge, 10 css px above it.
      const small: Rect = {
        x: Math.round((email.x - 10) * dpr),
        y: Math.round((email.y - 10) * dpr),
        width: Math.round(400 * dpr),
        height: Math.round(45 * dpr),
      }
      const { suggestions } = await scan(page, dpr, small)

      expect(suggestions.map((s) => s.kind)).toEqual(['email'])
      const rect = suggestions[0]!.rects[0]!
      // Relative to the crop origin: ~10 css px in from the left and top.
      expect(rect.x).toBeLessThan(15 * dpr)
      expect(rect.y).toBeLessThan(15 * dpr)
    })
  })
}

test('mapping holds on a scrolled page', async ({ page }) => {
  await open(page, 1)
  await page.evaluate(() => window.scrollTo(0, 1300))
  const crop: Rect = { x: 0, y: 0, ...VIEWPORT }
  const { suggestions } = await scan(page, 1, crop)

  // Scrolled down, only the far item is in view — and it is where the layout puts it.
  expect(suggestions.map((s) => s.kind)).toEqual(['email'])
  const box = await elementBox(page, 'far')
  expect(Math.abs(suggestions[0]!.rects[0]!.y - (box.y - PAD))).toBeLessThanOrEqual(1.5)
})

test('page text: in reading order, only what is in the crop, and never redacted words', async ({ page }) => {
  await open(page, 1)
  const crop: Rect = { x: 0, y: 0, width: VIEWPORT.width, height: 140 }
  const text = await page.evaluate(([c]) => window.__hotshotPageText(c as Rect, 1, []), [crop] as const)

  const lines = text.split('\n').filter(Boolean)
  expect(lines[0]).toBe('Contact: jane.doe@example.com')
  expect(lines[1]).toBe('Card 4111 1111 1111 1111 exp 12/30')
  expect(text).not.toContain('far.away')
  expect(text, 'a line below the crop leaked in').not.toContain('Token')

  // Redact the card's box: its words must disappear from the copied text.
  const card = await elementBox(page, 'card')
  const redacted = await page.evaluate(
    ([c, b]) => window.__hotshotPageText(c as Rect, 1, [b as Rect]),
    [crop, card] as const,
  )
  expect(redacted).not.toContain('4111')
  expect(redacted).toContain('Contact: jane.doe@example.com')
})

test('page text reaches into an open shadow root and skips covered text', async ({ page }) => {
  await open(page, 1)
  const text = await page.evaluate(
    () => window.__hotshotPageText({ x: 0, y: 300, width: 1280, height: 200 }, 1, []),
  )
  expect(text).toContain('shadow.user@example.com')
  expect(text).not.toContain('hidden@example.com')
})
