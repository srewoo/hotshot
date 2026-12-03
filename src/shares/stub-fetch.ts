import { vi } from 'vitest'

/** Test-only fetch stub: replies in order, repeating the last, and records calls. */
export interface StubReply {
  readonly status?: number
  readonly json?: unknown
  /** Raw body; defaults to the JSON, stringified. */
  readonly text?: string
  /** Reject like a dropped connection. */
  readonly reject?: boolean
}

export function stubFetch(replies: readonly StubReply[]) {
  const calls: Array<{ url: string; init: RequestInit }> = []
  let index = 0
  const fetch = vi.fn(async (url: string, init: RequestInit = {}) => {
    calls.push({ url, init })
    const spec = replies[Math.min(index++, replies.length - 1)] ?? {}
    if (spec.reject) throw new TypeError('Failed to fetch https://secret.example/?token=SECRET')
    const status = spec.status ?? 200
    const text = spec.text ?? JSON.stringify(spec.json ?? {})
    return {
      ok: status >= 200 && status < 300,
      status,
      json: async () => spec.json ?? JSON.parse(text),
      text: async () => text,
    } as Response
  })
  return { fetch: fetch as unknown as typeof globalThis.fetch, calls }
}
