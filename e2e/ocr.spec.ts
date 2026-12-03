import { chromium, type BrowserContext } from '@playwright/test'
import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { test as base, expect } from '@playwright/test'

const distPath = fileURLToPath(new URL('../dist', import.meta.url))

/**
 * An extension context with the network CUT: every host except the extension's
 * own origin fails to resolve. If any OCR asset were fetched from a CDN — the
 * library's defaults all point at one — recognition would fail here. Success is
 * therefore proof the engine, worker, WebAssembly core and model are all local,
 * which watching requests cannot show (offscreen documents and their workers
 * are not pages Playwright observes).
 */
const test = base.extend<{ context: BrowserContext; extensionId: string }>({
  // eslint-disable-next-line no-empty-pattern
  context: async ({}, use) => {
    const context = await chromium.launchPersistentContext(
      mkdtempSync(join(tmpdir(), 'hotshot-e2e-ocr-')),
      {
        channel: 'chromium',
        headless: true,
        args: [
          `--disable-extensions-except=${distPath}`,
          `--load-extension=${distPath}`,
          '--host-resolver-rules=MAP * ~NOTFOUND',
        ],
      },
    )
    await use(context)
    await context.close()
  },
  extensionId: async ({ context }, use) => {
    let [worker] = context.serviceWorkers()
    if (!worker) worker = await context.waitForEvent('serviceworker')
    await use(new URL(worker.url()).host)
  },
})

/**
 * Local OCR through the REAL extension: content-side request → service worker
 * → offscreen document → Tesseract (WebAssembly, in a Worker) → text
 * (PRD FR-46, tier 2).
 *
 * The request is sent from an extension TAB rather than a content script,
 * which the worker treats identically (it has a `sender.tab`) and which does
 * not need a user gesture. What is asserted is the part a unit test cannot:
 * that the bundled engine actually loads under the manifest's CSP, recognises
 * rendered text, loads lazily, and never reaches outside the extension.
 */

test('recognises canvas-rendered text locally, lazily, and with no network egress', async ({
  context,
  extensionId,
}) => {
  test.setTimeout(120_000)

  const page = await context.newPage()
  await page.goto(`chrome-extension://${extensionId}/src/ui/settings/index.html`)
  await page.waitForLoadState('networkidle')

  // Lazy: nothing OCR-related exists until the first request — the offscreen
  // document that hosts the engine has not even been created.
  const offscreenCount = () =>
    page.evaluate(
      async () =>
        (await chrome.runtime.getContexts({ contextTypes: ['OFFSCREEN_DOCUMENT' as chrome.runtime.ContextType] })).length,
    )
  expect(await offscreenCount()).toBe(0)

  const reply = await page.evaluate(async () => {
    const canvas = document.createElement('canvas')
    canvas.width = 900
    canvas.height = 220
    const c = canvas.getContext('2d')!
    c.fillStyle = '#ffffff'
    c.fillRect(0, 0, canvas.width, canvas.height)
    c.fillStyle = '#000000'
    c.font = 'bold 64px Arial, Helvetica, sans-serif'
    c.fillText('Hotshot OCR works', 30, 90)
    c.fillText('Invoice 4417', 30, 180)
    return await chrome.runtime.sendMessage({
      kind: 'ocr/request',
      dataUrl: canvas.toDataURL('image/png'),
    })
  })

  expect(reply, JSON.stringify(reply)).toMatchObject({ ok: true })
  const text = String((reply as { text: string }).text)
    .toLowerCase()
    .replace(/\s+/g, ' ')
  expect(text).toContain('hotshot')
  expect(text).toContain('invoice')
  expect(text).toContain('4417')
  expect((reply as { confidence: number }).confidence).toBeGreaterThan(50)

  // The recogniser now exists, and it ran with the network cut (see above).
  expect(await offscreenCount()).toBe(1)

  // A second call reuses the warm worker and is fast.
  const started = Date.now()
  const again = await page.evaluate(async () => {
    const canvas = document.createElement('canvas')
    canvas.width = 600
    canvas.height = 120
    const c = canvas.getContext('2d')!
    c.fillStyle = '#fff'
    c.fillRect(0, 0, 600, 120)
    c.fillStyle = '#000'
    c.font = 'bold 56px Arial, sans-serif'
    c.fillText('second run', 20, 80)
    return await chrome.runtime.sendMessage({ kind: 'ocr/request', dataUrl: canvas.toDataURL('image/png') })
  })
  expect(String((again as { text: string }).text).toLowerCase()).toContain('second')
  expect(Date.now() - started).toBeLessThan(20_000)
})

test('refuses a request that is not a PNG data URL, loudly', async ({ context, extensionId }) => {
  const page = await context.newPage()
  await page.goto(`chrome-extension://${extensionId}/src/ui/settings/index.html`)

  const reply = await page.evaluate(() =>
    chrome.runtime.sendMessage({ kind: 'ocr/request', dataUrl: 'https://example.com/a.png' }),
  )
  expect(reply).toMatchObject({ ok: false })
  expect((reply as { error: string }).error).toContain('PNG data URL')
})

test('the offscreen recogniser rejects a run request that did not come from the worker', async ({
  context,
  extensionId,
}) => {
  const page = await context.newPage()
  await page.goto(`chrome-extension://${extensionId}/src/ui/settings/index.html`)

  // A tab (even one of the extension's own) is not the worker. `ocr/run` sent
  // from here must be refused rather than run — the same path a content script
  // on a hostile page would take.
  const reply = await page.evaluate(async () => {
    await chrome.runtime.sendMessage({
      kind: 'ocr/request',
      dataUrl: 'data:image/png;base64,iVBORw0KGgo=',
    })
    return await chrome.runtime.sendMessage({
      kind: 'ocr/run',
      dataUrl: 'data:image/png;base64,iVBORw0KGgo=',
    })
  })
  expect(reply).toMatchObject({ ok: false })
  expect((reply as { error: string }).error).toContain('extension only')
})
