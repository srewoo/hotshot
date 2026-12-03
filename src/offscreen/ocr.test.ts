import { describe, expect, test, vi } from 'vitest'
import {
  createOcrService,
  ocrAssetUrls,
  tesseractFactory,
  type OcrWorker,
} from './ocr'

const PNG = 'data:image/png;base64,iVBORw0KGgo='

function fakeWorker(text = 'recognised', confidence = 87.5) {
  return {
    recognize: vi.fn(async (_image: Blob) => ({ data: { text, confidence } })),
    terminate: vi.fn(async () => undefined),
  } satisfies OcrWorker
}

/** A controllable timer, so "idle for a minute" needs no minute. */
function fakeTimers() {
  const pending = new Map<number, () => void>()
  let next = 1
  return {
    setTimer: (cb: () => void) => {
      pending.set(next, cb)
      return next++
    },
    clearTimer: (h: unknown) => void pending.delete(h as number),
    fire: () => {
      for (const [id, cb] of [...pending]) {
        pending.delete(id)
        cb()
      }
    },
    count: () => pending.size,
  }
}

describe('ocrAssetUrls', () => {
  const urls = ocrAssetUrls((path) => `chrome-extension://abc123/${path}`)

  test('every path is inside the extension — never a remote origin', () => {
    for (const url of Object.values(urls)) {
      expect(url.startsWith('chrome-extension://abc123/ocr')).toBe(true)
      expect(url).not.toMatch(/^https?:/)
    }
  })

  test('points the worker, core and language data at the bundled directory', () => {
    expect(urls.workerPath).toBe('chrome-extension://abc123/ocr/worker.min.js')
    expect(urls.corePath).toBe('chrome-extension://abc123/ocr')
    expect(urls.langPath).toBe('chrome-extension://abc123/ocr')
    expect(urls.library).toBe('chrome-extension://abc123/ocr/tesseract.esm.min.js')
  })
})

describe('tesseractFactory', () => {
  test('configures a local, LSTM-only English worker with no blob worker and no cache', async () => {
    const createWorker = vi.fn(async () => fakeWorker())
    const load = vi.fn(async () => ({ createWorker }))
    const urls = ocrAssetUrls((p) => `chrome-extension://abc123/${p}`)

    await tesseractFactory(urls, load)()

    expect(load).toHaveBeenCalledWith(urls.library)
    expect(createWorker).toHaveBeenCalledWith('eng', 1, {
      workerPath: urls.workerPath,
      corePath: urls.corePath,
      langPath: urls.langPath,
      workerBlobURL: false,
      cacheMethod: 'none',
      gzip: true,
    })
  })

  test('never lets a remote URL into the options', async () => {
    let options: Record<string, unknown> = {}
    const load = async () => ({
      createWorker: async (_l: string, _o: number, opts: Record<string, unknown>) => {
        options = opts
        return fakeWorker()
      },
    })
    await tesseractFactory(ocrAssetUrls((p) => `chrome-extension://abc123/${p}`), load)()
    for (const value of Object.values(options)) {
      if (typeof value === 'string') expect(value).not.toMatch(/^https?:/)
    }
  })
})

describe('createOcrService', () => {
  test('starts the engine lazily — not at construction, once at first use', async () => {
    const factory = vi.fn(async () => fakeWorker())
    const service = createOcrService(factory, { idleMs: 1_000, ...fakeTimers() })
    expect(factory).not.toHaveBeenCalled()

    await service.run(PNG)
    await service.run(PNG)
    expect(factory).toHaveBeenCalledOnce()
  })

  test('returns text and a confidence clamped to 0–100', async () => {
    const worker = fakeWorker('hello', 140)
    const service = createOcrService(async () => worker, { idleMs: 1_000, ...fakeTimers() })
    expect(await service.run(PNG)).toEqual({ text: 'hello', confidence: 100 })
    expect(worker.recognize).toHaveBeenCalledWith(expect.any(Blob))
  })

  test('runs requests one at a time, in order', async () => {
    const order: string[] = []
    let release: () => void = () => undefined
    const worker = {
      recognize: vi.fn(async () => {
        order.push('start')
        await new Promise<void>((resolve) => (release = resolve))
        order.push('end')
        return { data: { text: 't', confidence: 1 } }
      }),
      terminate: vi.fn(async () => undefined),
    }
    const service = createOcrService(async () => worker, { idleMs: 1_000, ...fakeTimers() })

    const first = service.run(PNG)
    const second = service.run(PNG)
    await vi.waitFor(() => expect(worker.recognize).toHaveBeenCalledTimes(1))
    release()
    await first
    await vi.waitFor(() => expect(worker.recognize).toHaveBeenCalledTimes(2))
    release()
    await second
    expect(order).toEqual(['start', 'end', 'start', 'end'])
  })

  test('a failed start is reported, and the next request tries again', async () => {
    const good = fakeWorker('ok')
    const factory = vi
      .fn<() => Promise<OcrWorker>>()
      .mockRejectedValueOnce(new Error('core failed to load'))
      .mockResolvedValue(good)
    const service = createOcrService(factory, { idleMs: 1_000, ...fakeTimers() })

    await expect(service.run(PNG)).rejects.toThrow('core failed to load')
    expect((await service.run(PNG)).text).toBe('ok')
    expect(factory).toHaveBeenCalledTimes(2)
  })

  test('a failed recognition does not wedge the queue', async () => {
    const worker = fakeWorker()
    worker.recognize.mockRejectedValueOnce(new Error('bad image'))
    const service = createOcrService(async () => worker, { idleMs: 1_000, ...fakeTimers() })

    await expect(service.run(PNG)).rejects.toThrow('bad image')
    expect((await service.run(PNG)).text).toBe('recognised')
  })

  test('terminates an idle worker to free its memory, and restarts on demand', async () => {
    const timers = fakeTimers()
    const first = fakeWorker()
    const second = fakeWorker('again')
    const factory = vi
      .fn<() => Promise<OcrWorker>>()
      .mockResolvedValueOnce(first)
      .mockResolvedValueOnce(second)
    const service = createOcrService(factory, { idleMs: 60_000, ...timers })

    await service.run(PNG)
    expect(timers.count()).toBe(1)
    timers.fire()
    await vi.waitFor(() => expect(first.terminate).toHaveBeenCalledOnce())

    expect((await service.run(PNG)).text).toBe('again')
  })

  test('a new request cancels the pending idle shutdown', async () => {
    const timers = fakeTimers()
    const worker = fakeWorker()
    const service = createOcrService(async () => worker, { idleMs: 60_000, ...timers })
    await service.run(PNG)
    await service.run(PNG)
    // Still exactly one timer: the first was cleared, not leaked.
    expect(timers.count()).toBe(1)
  })

  test('dispose is safe with no worker and terminates one that exists', async () => {
    const worker = fakeWorker()
    const service = createOcrService(async () => worker, { idleMs: 1_000, ...fakeTimers() })
    await service.dispose()
    await service.run(PNG)
    await service.dispose()
    expect(worker.terminate).toHaveBeenCalledOnce()
  })
})
