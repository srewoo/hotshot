import { beforeEach, describe, expect, test, vi } from 'vitest'

const commitCapture = vi.fn()
const fitForUpload = vi.fn()
const shipToDestination = vi.fn()
const requestShare = vi.fn()

vi.mock('./editor-commit', () => ({ commitCapture: (...a: unknown[]) => commitCapture(...a) }))
vi.mock('./export-image', () => ({ fitForUpload: (...a: unknown[]) => fitForUpload(...a) }))
vi.mock('./ship-request', () => ({ shipToDestination: (...a: unknown[]) => shipToDestination(...a) }))
vi.mock('./share-request', () => ({ requestShare: (...a: unknown[]) => requestShare(...a) }))

const { createDelivery } = await import('./editor-delivery')

function harness() {
  const order: string[] = []
  const bar = {
    setStatus: vi.fn((message: string, tone: string) => order.push(`status:${tone}:${message}`)),
    hidePicker: vi.fn(),
  }
  const deps = {
    canvas: {} as HTMLCanvasElement,
    state: { exportKind: 'png' } as never,
    archive: {
      archived: vi.fn(() => false),
      ensure: vi.fn(async () => void order.push('archive')),
    } as never,
    hideChrome: vi.fn(() => void order.push('hide')),
    syncChrome: vi.fn(),
    destinations: () => bar as never,
    onDone: vi.fn(),
  }
  return { deps, bar, order, delivery: createDelivery(deps) }
}

beforeEach(() => {
  vi.clearAllMocks()
  vi.spyOn(console, 'error').mockImplementation(() => undefined)
})

describe('finish', () => {
  test('a failed export keeps the editor open and says nothing was lost (FR-32)', async () => {
    const { deps, bar, delivery } = harness()
    commitCapture.mockRejectedValueOnce(new Error('toBlob failed'))
    await delivery.finish('download')
    expect(deps.onDone).not.toHaveBeenCalled()
    expect(bar.setStatus).toHaveBeenCalledWith(expect.stringContaining('nothing was lost'), 'error')
  })

  test('exports BEFORE hiding the chrome, then reports the result', async () => {
    const { deps, delivery } = harness()
    commitCapture.mockImplementationOnce(async () => {
      expect(deps.hideChrome).not.toHaveBeenCalled()
      return { action: 'download' }
    })
    await delivery.finish('download')
    expect(deps.onDone).toHaveBeenCalledWith({ action: 'download' })
  })
})

describe('send', () => {
  test('archives before the network is touched, and a failure keeps the work (FR-33)', async () => {
    const { deps, bar, order, delivery } = harness()
    fitForUpload.mockResolvedValueOnce({ blob: new Blob(['x']), note: null })
    shipToDestination.mockImplementationOnce(async () => {
      order.push('ship')
      return { ok: false, message: 'Queued locally — could not reach Jira' }
    })
    await delivery.send('jira', 'ABC-1')
    expect(order.indexOf('archive')).toBeLessThan(order.indexOf('ship'))
    expect(bar.setStatus).toHaveBeenLastCalledWith('Queued locally — could not reach Jira', 'error')
    expect(deps.syncChrome).toHaveBeenCalled()
    expect(deps.onDone).not.toHaveBeenCalled()
  })

  test('a capture that cannot be fitted never reaches the network', async () => {
    const { bar, delivery } = harness()
    fitForUpload.mockRejectedValueOnce(new Error('Too large even at the lowest quality.'))
    await delivery.send('slack', 'C1')
    expect(shipToDestination).not.toHaveBeenCalled()
    expect(bar.setStatus).toHaveBeenLastCalledWith('Too large even at the lowest quality.', 'error')
  })
})

describe('share', () => {
  test('an export failure becomes a typed reply, never a throw', async () => {
    const { delivery } = harness()
    fitForUpload.mockRejectedValueOnce(new Error('boom'))
    await expect(delivery.share('litterbox', true)).resolves.toEqual({
      ok: false,
      kind: 'export',
      message: 'boom',
      queued: false,
    })
    expect(requestShare).not.toHaveBeenCalled()
  })

  test('passes the confirmation flag through and restores the chrome', async () => {
    const { deps, delivery } = harness()
    fitForUpload.mockResolvedValueOnce({ blob: new Blob(['x']), note: null })
    requestShare.mockResolvedValueOnce({ ok: true, url: 'https://litter.catbox.moe/a.png' })
    const reply = await delivery.share('litterbox', false)
    expect(requestShare).toHaveBeenCalledWith('litterbox', expect.any(Blob), false)
    expect(reply).toMatchObject({ ok: true })
    expect(deps.syncChrome).toHaveBeenCalled()
  })
})
