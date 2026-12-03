import { describe, expect, test, vi } from 'vitest'
import { shipCapture, type ShipDeps } from './ship'
import { queuedLocallyMessage } from './offline'
import { err, isErr, ok } from '../shared/result'
import { DEFAULT_SETTINGS } from '../storage/settings-repo'
import type { CaptureFacts } from '../shared/capture-context'

/**
 * FR-33: offline / DNS failure is "queued locally, retry" — the capture stays
 * in history, and there is no background retry queue.
 * Also the ticket templates reaching the connectors (FR-18).
 */

const facts: CaptureFacts = {
  url: 'https://example.com/orders/412',
  title: 'Order 412',
  viewportWidth: 1280,
  viewportHeight: 800,
  devicePixelRatio: 2,
  userAgent: 'Chrome/140',
  capturedAt: new Date(Date.UTC(2026, 8, 2, 14, 30, 5)),
}
const png = new Blob([new Uint8Array([1])], { type: 'image/png' })

function deps(attach: ShipDeps['provider']['attachImage'], settings = DEFAULT_SETTINGS) {
  const postContext = vi.fn(async () => ok(undefined))
  const d: ShipDeps = {
    provider: {
      testConnection: vi.fn(async () => ok({ accountId: 'a', displayName: 's' })),
      attachImage: attach,
      searchTargets: vi.fn(async () => ok([])),
      postContext,
    },
    settings,
    rememberTarget: vi.fn(async () => undefined),
    lastTarget: vi.fn(async () => null),
  }
  return { d, postContext }
}

describe('FR-33 offline', () => {
  const offline = vi.fn(async () => err({ kind: 'network' as const, message: 'Could not reach Jira.' }))

  test('a network failure is flagged as queued and says so in plain words', async () => {
    const { d } = deps(offline)
    const result = await shipCapture('jira', { key: 'A-1' }, png, facts, d)

    expect(isErr(result)).toBe(true)
    if (!isErr(result)) return
    expect(result.error.kind).toBe('network')
    expect(result.error.queued).toBe(true)
    expect(result.error.message).toBe(queuedLocallyMessage('jira'))
    expect(result.error.message).toMatch(/Queued locally/)
    expect(result.error.message).toMatch(/Library/)
    expect(result.error.message).toMatch(/retry/i)
  })

  test('does not promise a background retry', () => {
    expect(queuedLocallyMessage('jira')).not.toMatch(/automatic|will retry|in the background/i)
  })

  test('does not remember the target or post context for a failed ship', async () => {
    const { d, postContext } = deps(offline)
    await shipCapture('jira', { key: 'A-1' }, png, facts, d)
    expect(d.rememberTarget).not.toHaveBeenCalled()
    expect(postContext).not.toHaveBeenCalled()
  })

  test('other failures are not marked queued and keep their own message', async () => {
    const { d } = deps(vi.fn(async () => err({ kind: 'auth' as const, message: 'bad token' })))
    const result = await shipCapture('jira', { key: 'A-1' }, png, facts, d)

    expect(isErr(result) && result.error.queued).toBeUndefined()
    expect(isErr(result) && result.error.message).toBe('bad token')
  })
})

describe('ticket templates reach the connector', () => {
  const attached = () => vi.fn(async () => ok({ id: 'x' }))

  test('a description template replaces the standard context lines', async () => {
    const settings = {
      ...DEFAULT_SETTINGS,
      ticketTemplates: { description: 'Seen at {url} on {browser}', perProvider: {} },
    }
    const { d, postContext } = deps(attached(), settings)
    await shipCapture('jira', { key: 'A-1' }, png, facts, d)

    const note = (postContext.mock.calls[0] as unknown as [unknown, { body: string }])[1]
    expect(note.body).toBe('Seen at https://example.com/orders/412 on ')
  })

  test('with no template the standard context lines are posted unchanged', async () => {
    const { d, postContext } = deps(attached())
    await shipCapture('jira', { key: 'A-1' }, png, facts, d)

    const note = (postContext.mock.calls[0] as unknown as [unknown, { body: string }])[1]
    expect(note.body).toContain('URL: https://example.com/orders/412')
  })

  test('the per-service title template names the upload', async () => {
    const settings = {
      ...DEFAULT_SETTINGS,
      filenameTemplate: '{title}',
      ticketTemplates: { description: '', perProvider: { linear: { title: 'bug {host}' } } },
    }
    const { d } = deps(attached(), settings)
    await shipCapture('linear', { key: 'L-1' }, png, facts, d)

    const filename = vi.mocked(d.provider.attachImage).mock.calls[0]?.[2]
    expect(filename).toMatch(/^bug-example\.com/)
  })
})
