import { describe, expect, test, vi } from 'vitest'
import { cropRect, MIN_CROP_PX, nextCropMode, type CropMode } from './crop'
import { createCropController, type CropDeps } from './crop-controller'
import { createEditorHistory } from './editor-history'

/** PRD FR-12 (callout crop) and FR-10 (destructive snapshots). */

const size = { width: 200, height: 100 }

describe('cropRect', () => {
  test('normalises drag direction', () => {
    const expected = { x: 10, y: 20, width: 50, height: 40 }
    expect(cropRect({ x: 10, y: 20 }, { x: 60, y: 60 }, size)).toEqual(expected)
    expect(cropRect({ x: 60, y: 60 }, { x: 10, y: 20 }, size)).toEqual(expected)
  })

  test('rounds outward to whole pixels so no enclosed sliver is lost', () => {
    expect(cropRect({ x: 10.6, y: 20.2 }, { x: 60.1, y: 60.9 }, size)).toEqual({
      x: 10,
      y: 20,
      width: 51,
      height: 41,
    })
  })

  test('clamps an overshooting drag to the canvas', () => {
    expect(cropRect({ x: -30, y: -30 }, { x: 999, y: 999 }, size)).toEqual({
      x: 0,
      y: 0,
      width: 200,
      height: 100,
    })
  })

  test('refuses a stray click or sliver, which would destroy the capture', () => {
    expect(cropRect({ x: 10, y: 10 }, { x: 10, y: 10 }, size)).toBeNull()
    expect(cropRect({ x: 10, y: 10 }, { x: 10 + MIN_CROP_PX - 1, y: 80 }, size)).toBeNull()
    expect(cropRect({ x: 10, y: 10 }, { x: 80, y: 10 + MIN_CROP_PX - 1 }, size)).toBeNull()
  })

  test('refuses a drag wholly outside the canvas', () => {
    expect(cropRect({ x: 300, y: 300 }, { x: 400, y: 400 }, size)).toBeNull()
  })
})

describe('nextCropMode', () => {
  test('cycles replace -> download -> copy -> replace', () => {
    let mode: CropMode = 'replace'
    const seen: CropMode[] = []
    for (let i = 0; i < 4; i++) {
      mode = nextCropMode(mode)
      seen.push(mode)
    }
    expect(seen).toEqual(['extract-download', 'extract-copy', 'replace', 'extract-download'])
  })
})

function harness(mode: CropMode = 'replace') {
  const history = createEditorHistory<string>()
  let source = 'orig'
  let n = 0
  const log: string[] = []
  const status: Array<[string, string]> = []
  const deps: CropDeps<string> = {
    history,
    mode: () => mode,
    currentSource: () => source,
    makeBitmap: async (r) => `crop${++n}:${r.width}x${r.height}`,
    makeBlob: async () => new Blob(['png']),
    swapSource: (b) => {
      log.push(`swap:${b}`)
      source = b
    },
    release: (b) => log.push(`release:${b}`),
    download: () => log.push('download'),
    copy: async () => {
      log.push('copy')
    },
    status: (m, k) => status.push([m, k]),
    repaint: () => log.push('repaint'),
  }
  return { controller: createCropController(deps), history, log, status, source: () => source, deps }
}

const rect = { x: 0, y: 0, width: 50, height: 40 }

describe('crop controller: replace', () => {
  test('swaps the baseline for the cropped pixels and snapshots the original', async () => {
    const h = harness()
    await h.controller.apply(rect)
    expect(h.source()).toBe('crop1:50x40')
    expect(h.history.snapshotCount()).toBe(1)
    expect(h.status[0]?.[1]).toBe('ok')
  })

  test('undo restores the original and releases the cropped bitmap', async () => {
    const h = harness()
    await h.controller.apply(rect)
    expect(h.controller.undoCrop()).toBe(true)
    expect(h.source()).toBe('orig')
    expect(h.log).toContain('release:crop1:50x40')
  })

  test('the 4th crop evicts and releases the oldest; the 4th undo is refused with a message', async () => {
    const h = harness()
    for (let i = 0; i < 4; i++) await h.controller.apply(rect)
    expect(h.log).toContain('release:orig')

    for (let i = 0; i < 3; i++) expect(h.controller.undoCrop()).toBe(true)
    expect(h.source()).toBe('crop1:50x40')

    h.status.length = 0
    expect(h.controller.undoCrop()).toBe(true)
    expect(h.status).toEqual([[expect.stringMatching(/last 3 crops/), 'error']])
    expect(h.source()).toBe('crop1:50x40')
  })

  test('undo with nothing to undo reports false so the keypress is not swallowed', () => {
    expect(harness().controller.undoCrop()).toBe(false)
  })

  test('a failed bitmap changes nothing, logs, and tells the user', async () => {
    const h = harness()
    const error = vi.spyOn(console, 'error').mockImplementation(() => {})
    h.deps.makeBitmap = async () => {
      throw new Error('boom')
    }
    await createCropController(h.deps).apply(rect)
    expect(h.source()).toBe('orig')
    expect(h.history.snapshotCount()).toBe(0)
    expect(h.status[0]?.[1]).toBe('error')
    expect(error).toHaveBeenCalled()
    error.mockRestore()
  })
})

describe('crop controller: extract (the second, separate image)', () => {
  test('download emits the region and leaves the original, and the history, untouched', async () => {
    const h = harness('extract-download')
    await h.controller.apply(rect)
    expect(h.log).toEqual(['download'])
    expect(h.source()).toBe('orig')
    expect(h.history.snapshotCount()).toBe(0)
  })

  test('copy writes the region to the clipboard', async () => {
    const h = harness('extract-copy')
    await h.controller.apply(rect)
    expect(h.log).toEqual(['copy'])
    expect(h.source()).toBe('orig')
  })

  test('a failed clipboard write is reported, not swallowed', async () => {
    const h = harness('extract-copy')
    const error = vi.spyOn(console, 'error').mockImplementation(() => {})
    h.deps.copy = async () => {
      throw new Error('not focused')
    }
    await createCropController(h.deps).apply(rect)
    expect(h.status[0]?.[1]).toBe('error')
    error.mockRestore()
  })
})
