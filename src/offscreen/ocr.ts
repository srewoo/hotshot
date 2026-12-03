/**
 * Local text recognition (PRD FR-46, tier 2).
 *
 * Tesseract.js runs here, in the offscreen document, because it needs an
 * extension-origin Worker and a content script runs in the page's origin. It is
 * loaded LAZILY — the first recognition pays for it, a session that never
 * asks for OCR never fetches a byte of it — and it is loaded from files bundled
 * in the extension (`dist/ocr/`). Nothing is fetched from a CDN: the library's
 * own defaults point at one, so every path is overridden explicitly below, and
 * `e2e/ocr.spec.ts` asserts that no request leaves the extension origin.
 *
 * The engine is injected so the queueing, lazy start and idle shutdown — the
 * logic — are tested without a 3.9 MB WebAssembly module.
 */

export interface RecognizedText {
  readonly text: string
  /** Mean word confidence, 0–100. */
  readonly confidence: number
}

/** The part of a Tesseract worker this module uses. */
export interface OcrWorker {
  recognize(image: Blob): Promise<{ data: { text: string; confidence: number } }>
  terminate(): Promise<unknown>
}

export type WorkerFactory = () => Promise<OcrWorker>

export interface OcrAssetUrls {
  readonly library: string
  readonly workerPath: string
  readonly corePath: string
  readonly langPath: string
}

/**
 * Where the bundled files live. `getUrl` is `chrome.runtime.getURL`, so every
 * URL is `chrome-extension://<id>/ocr/…` — never a remote origin.
 */
export function ocrAssetUrls(getUrl: (path: string) => string): OcrAssetUrls {
  const dir = getUrl('ocr/').replace(/\/$/, '')
  return {
    library: `${dir}/tesseract.esm.min.js`,
    workerPath: `${dir}/worker.min.js`,
    // A directory: the library picks the relaxed-SIMD or SIMD core by feature
    // detection, and both are bundled.
    corePath: dir,
    langPath: dir,
  }
}

interface TesseractModule {
  createWorker(
    langs: string,
    oem: number,
    options: Record<string, unknown>,
  ): Promise<OcrWorker>
}

/** `OEM.LSTM_ONLY` — the bundled core and model are the LSTM-only builds. */
const OEM_LSTM_ONLY = 1

/** Loads the bundled library through a dynamic import of an extension URL. */
export async function importTesseract(url: string): Promise<TesseractModule> {
  const module = (await import(/* @vite-ignore */ url)) as { default?: Partial<TesseractModule> }
  const createWorker = module.default?.createWorker
  if (typeof createWorker !== 'function') {
    throw new Error('The bundled text-recognition library did not load as expected.')
  }
  return { createWorker: createWorker.bind(module.default) }
}

export function tesseractFactory(
  urls: OcrAssetUrls,
  load: (url: string) => Promise<TesseractModule> = importTesseract,
): WorkerFactory {
  return async () => {
    const tesseract = await load(urls.library)
    return await tesseract.createWorker('eng', OEM_LSTM_ONLY, {
      workerPath: urls.workerPath,
      corePath: urls.corePath,
      langPath: urls.langPath,
      // A blob: worker would run in an opaque origin that cannot load the
      // bundled core; the worker must be spawned from its extension URL.
      workerBlobURL: false,
      // The model is already local; caching a second copy in IndexedDB would
      // only double the footprint.
      cacheMethod: 'none',
      gzip: true,
    })
  }
}

export interface OcrService {
  run(dataUrl: string): Promise<RecognizedText>
  /** Terminates the worker now. Safe to call with none running. */
  dispose(): Promise<void>
}

export interface OcrServiceOptions {
  /** How long an idle worker is kept; it holds ~100 MB. */
  readonly idleMs: number
  readonly setTimer?: (callback: () => void, ms: number) => unknown
  readonly clearTimer?: (handle: unknown) => void
}

export const DEFAULT_IDLE_MS = 60_000

export function createOcrService(factory: WorkerFactory, options: OcrServiceOptions): OcrService {
  const setTimer = options.setTimer ?? ((cb, ms) => setTimeout(cb, ms))
  const clearTimer = options.clearTimer ?? ((h) => clearTimeout(h as ReturnType<typeof setTimeout>))

  let worker: Promise<OcrWorker> | null = null
  let idle: unknown = null
  // Recognition is serial: one worker, one image at a time.
  let queue: Promise<unknown> = Promise.resolve()

  async function dispose(): Promise<void> {
    if (idle !== null) clearTimer(idle)
    idle = null
    const current = worker
    worker = null
    if (current) await (await current).terminate()
  }

  function ensureWorker(): Promise<OcrWorker> {
    if (!worker) {
      const started = factory()
      // A failed start must not be remembered, or one bad load would disable
      // OCR until the document is recreated.
      started.catch(() => {
        if (worker === started) worker = null
      })
      worker = started
    }
    return worker
  }

  async function recognize(dataUrl: string): Promise<RecognizedText> {
    if (idle !== null) clearTimer(idle)
    idle = null
    const engine = await ensureWorker()
    const blob = await (await fetch(dataUrl)).blob()
    const { data } = await engine.recognize(blob)
    idle = setTimer(() => void dispose(), options.idleMs)
    return { text: data.text, confidence: Math.max(0, Math.min(100, data.confidence)) }
  }

  return {
    run(dataUrl) {
      const result = queue.then(() => recognize(dataUrl))
      // The queue continues past a failure; the caller still sees it.
      queue = result.catch(() => undefined)
      return result
    },
    dispose,
  }
}
