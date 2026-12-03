import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import type { Page } from '@playwright/test'
import { test, expect } from './fixtures'
import { countNear, decodePng } from './png'

/**
 * Suggested redactions and copy-text, end to end through the REAL overlay and
 * editor (PRD FR-45, FR-46).
 *
 * As in `smoke.spec.ts`, only `captureVisibleTab` is stubbed — the one call
 * that needs a user gesture Playwright cannot synthesise. The scan, the review
 * outlines, the destructive pixelation, undo and the clipboard are all real.
 * The editor lives in a closed shadow root, so `attachShadow` is wrapped to
 * keep a handle on it, and the PIXELS are the proof that a redaction is
 * destructive rather than a rectangle drawn on top.
 */

const contentScriptPath = fileURLToPath(new URL('../dist/content.js', import.meta.url))
const editorScriptPath = fileURLToPath(new URL('../dist/editor.js', import.meta.url))
const fixtureHtml = readFileSync(
  fileURLToPath(new URL('./fixtures/sensitive/sensitive.html', import.meta.url)),
  'utf8',
)
/** localhost is a secure context, so `navigator.clipboard` exists. */
const URL_UNDER_TEST = 'http://localhost:4173/sensitive.html'

/** The backdrop's marker colour. Not in the annotation palette. */
const GREEN: readonly [number, number, number] = [0, 224, 0]

async function prepare(page: Page, options: { autoRedact?: boolean } = {}): Promise<void> {
  await page.route(URL_UNDER_TEST, (route) =>
    route.fulfill({ contentType: 'text/html', body: fixtureHtml }),
  )
  await page.route('http://localhost:4173/**', (route) =>
    route.request().url() === URL_UNDER_TEST ? route.fallback() : route.fulfill({ status: 204 }),
  )

  await page.addInitScript((autoRedact) => {
    // Keep a handle on closed shadow roots so the test can query the editor.
    const roots: ShadowRoot[] = []
    const attach = Element.prototype.attachShadow
    Element.prototype.attachShadow = function (init) {
      const root = attach.call(this, init)
      roots.push(root)
      return root
    }
    // @ts-expect-error — test hook.
    window.__roots = roots

    type Listener = (m: unknown, s: unknown, r: (x: unknown) => void) => boolean | undefined
    const listeners: Listener[] = []
    const sent: Array<Record<string, unknown>> = []

    /** Stripes in the sensitive elements' boxes: pixelating stripes visibly changes them. */
    function backdrop(): string {
      const canvas = document.createElement('canvas')
      canvas.width = window.innerWidth
      canvas.height = window.innerHeight
      const c = canvas.getContext('2d')!
      c.fillStyle = '#ffffff'
      c.fillRect(0, 0, canvas.width, canvas.height)
      c.fillStyle = 'rgb(0,224,0)'
      for (const id of ['email', 'card']) {
        const r = document.getElementById(id)!.getBoundingClientRect()
        for (let x = r.left; x < r.right; x += 4) c.fillRect(x, r.top, 2, r.height)
      }
      return canvas.toDataURL('image/png')
    }

    // @ts-expect-error — deliberately partial stand-in for the extension APIs.
    window.chrome = {
      // Real content scripts always have chrome.storage.local; the editor's
      // style presets read it on open (empty = built-ins only).
      storage: {
        local: {
          get: async () => ({}),
          set: async () => undefined,
          remove: async () => undefined,
        },
      },
      runtime: {
        onMessage: { addListener: (fn: Listener) => listeners.push(fn) },
        async sendMessage(message: { kind?: string }) {
          sent.push(message as Record<string, unknown>)
          switch (message?.kind) {
            case 'capture/request-backdrop':
              return { ok: true, dataUrl: backdrop(), zoom: 1, dpr: window.devicePixelRatio }
            case 'destinations/list':
              return { configured: [], remembered: {} }
            case 'settings/auto-redact':
              return { ok: true, autoRedact }
            case 'ocr/request':
              return { ok: true, text: 'RECOGNISED BY THE STUB', confidence: 88.4 }
            default:
              return undefined
          }
        },
      },
    }
    // @ts-expect-error — test hooks.
    window.__deliver = (m: unknown) => listeners.forEach((fn) => fn(m, { tab: { id: 1 } }, () => undefined))
    // @ts-expect-error — test hook.
    window.__sent = sent
  }, options.autoRedact === true)

  await page.setViewportSize({ width: 1280, height: 720 })
  await page.goto(URL_UNDER_TEST)
  await page.addScriptTag({ path: contentScriptPath })
  await page.addScriptTag({ path: editorScriptPath })
}

/** Drag a region over the sensitive rows and commit it to the editor. */
async function openEditor(page: Page): Promise<void> {
  await page.evaluate(() =>
    // @ts-expect-error — test hook.
    window.__deliver({ kind: 'capture/begin', mode: 'region', tabId: 1 }),
  )
  await page.waitForTimeout(400)
  await page.mouse.move(20, 20)
  await page.mouse.down()
  await page.mouse.move(700, 300, { steps: 8 })
  await page.mouse.up()
  await page.waitForTimeout(200)
  await page.keyboard.press('Enter')
}

const dismissLabels = (page: Page): Promise<string[]> =>
  page.evaluate(() =>
    // @ts-expect-error — test hook.
    (window.__roots as ShadowRoot[]).flatMap((r) =>
      [...r.querySelectorAll('button[aria-label^="Dismiss suggested redaction"]')].map(
        (b) => b.textContent ?? '',
      ),
    ),
  )

const toastText = (page: Page): Promise<string> =>
  page.evaluate(
    () =>
      // @ts-expect-error — test hook.
      (window.__roots as ShadowRoot[])
        .map((r) => r.querySelector('[data-hotshot="toast"]')?.textContent ?? '')
        .find(Boolean) ?? '',
  )

async function greenPixels(page: Page): Promise<number> {
  return countNear(decodePng(await page.screenshot()), GREEN, 12)
}

test.describe('suggested redactions in the editor', () => {
  test('outlines appear, dismiss is per item, X redacts destructively, ⌘Z restores', async ({
    context,
  }) => {
    await context.grantPermissions(['clipboard-read', 'clipboard-write'])
    const page = await context.newPage()
    await prepare(page)
    await openEditor(page)

    // 1. Suggestions appear as reviewable outlines — and change nothing yet.
    await page.waitForFunction(
      // @ts-expect-error — test hook.
      () => (window.__roots as ShadowRoot[]).some((r) => r.querySelector('button[aria-label^="Dismiss"]')),
    )
    expect((await dismissLabels(page)).sort()).toEqual(
      ['IP address', 'card no.', 'email', 'password', 'token'].map((l) => `${l} ×`).sort(),
    )
    expect(await toastText(page)).toContain('5 suggested redactions')
    const before = await greenPixels(page)
    expect(before, 'the capture must show the stripes the redaction has to destroy').toBeGreaterThan(300)

    // 2. Dismiss the email only, then apply the rest with X.
    await page.evaluate(() =>
      // @ts-expect-error — test hook.
      (window.__roots as ShadowRoot[])
        .flatMap((r) => [...r.querySelectorAll('button[aria-label^="Dismiss suggested redaction: email"]')])
        .forEach((b) => (b as HTMLButtonElement).click()),
    )
    expect(await dismissLabels(page)).toHaveLength(4)
    await page.keyboard.press('KeyX')
    await page.waitForTimeout(150)

    expect(await dismissLabels(page), 'applied suggestions must leave review').toEqual([])
    const after = await greenPixels(page)
    // The card's stripes are gone (pixelated away) and the dismissed email's
    // are untouched: roughly half the marker pixels remain.
    expect(after).toBeLessThan(before * 0.75)
    expect(after).toBeGreaterThan(before * 0.25)

    // 3. Text copied now omits what was redacted, and names its tier.
    await page.keyboard.press('KeyQ')
    await page.waitForTimeout(300)
    const copied = await page.evaluate(() => navigator.clipboard.readText())
    expect(copied).toContain('Contact: jane.doe@example.com') // dismissed → still there
    expect(copied, 'redacted card text reached the clipboard').not.toContain('4111')
    expect(copied, 'a password value reached the clipboard').not.toContain('hunter2')
    expect(await toastText(page)).toContain('page text')

    // 4. One ⌘Z takes the whole batch back, and the suggestions return for review.
    await page.keyboard.press('Control+KeyZ')
    await page.waitForTimeout(150)
    expect(await dismissLabels(page)).toHaveLength(4)
    expect(await greenPixels(page)).toBeGreaterThan(before * 0.9)

    await page.close()
  })

  test('W reads the pixels through the OCR route and says that is what it did', async ({ context }) => {
    await context.grantPermissions(['clipboard-read', 'clipboard-write'])
    const page = await context.newPage()
    await prepare(page)
    await openEditor(page)
    await page.waitForTimeout(500)

    await page.keyboard.press('KeyW')
    await page.waitForFunction(
      // @ts-expect-error — test hook.
      () => (window.__sent as Array<{ kind?: string }>).some((m) => m.kind === 'ocr/request'),
    )
    await page.waitForTimeout(300)

    const request = await page.evaluate(
      // @ts-expect-error — test hook.
      () => (window.__sent as Array<{ kind?: string; dataUrl?: string }>).find((m) => m.kind === 'ocr/request'),
    )
    expect(request?.dataUrl?.startsWith('data:image/png;base64,')).toBe(true)
    expect(await page.evaluate(() => navigator.clipboard.readText())).toBe('RECOGNISED BY THE STUB')
    expect(await toastText(page)).toMatch(/OCR \(88% confidence\)/)
    await page.close()
  })

  test('auto-apply setting redacts on open, in one undo step', async ({ context }) => {
    const page = await context.newPage()
    await prepare(page, { autoRedact: true })
    await openEditor(page)

    await page.waitForFunction(
      // @ts-expect-error — test hook.
      () => (window.__roots as ShadowRoot[]).some((r) => r.querySelector('[data-hotshot="toast"]')?.textContent?.includes('Redacted')),
    )
    expect(await dismissLabels(page)).toEqual([])
    expect(await greenPixels(page), 'auto-apply left the sensitive pixels intact').toBeLessThan(150)
    expect(await toastText(page)).toContain('⌘Z')

    await page.keyboard.press('Control+KeyZ')
    await page.waitForTimeout(150)
    expect(await dismissLabels(page)).toHaveLength(5)
    await page.close()
  })

  test('with the setting off, nothing is redacted until the user says so', async ({ context }) => {
    const page = await context.newPage()
    await prepare(page, { autoRedact: false })
    await openEditor(page)
    await page.waitForTimeout(800)

    expect(await dismissLabels(page)).toHaveLength(5)
    expect(await greenPixels(page)).toBeGreaterThan(300)
    await page.close()
  })
})
