import { useEffect, useState } from 'preact/hooks'

/**
 * Links handed out by "Share link" that have not expired yet.
 *
 * Kept as its own small list rather than a field on each capture: a share is
 * made from the editor, which does not know which library row it will become.
 * Expired links drop out of the list in the worker.
 */

interface Share {
  readonly url: string
  readonly provider: 'dropbox' | 'litterbox'
  readonly expiresAt: number
}

function isShare(value: unknown): value is Share {
  const v = value as Partial<Share> | null
  return (
    typeof v?.url === 'string' &&
    (v.provider === 'dropbox' || v.provider === 'litterbox') &&
    typeof v.expiresAt === 'number'
  )
}

export function ShareLinks() {
  const [shares, setShares] = useState<readonly Share[]>([])
  const [copied, setCopied] = useState<string | null>(null)

  useEffect(() => {
    void chrome.runtime.sendMessage({ kind: 'shares/list' }).then((reply: { shares?: unknown[] } | undefined) => {
      setShares(Array.isArray(reply?.shares) ? reply.shares.filter(isShare) : [])
    })
  }, [])

  if (shares.length === 0) return null

  return (
    <section style={{ margin: '14px 0' }} aria-label="Active share links">
      <h2 style={{ fontSize: 13 }}>Share links</h2>
      {shares.map((share) => (
        <div key={share.url} class="row" style={{ gap: 8, fontSize: 11 }}>
          <span class="dim">{share.provider === 'dropbox' ? 'Dropbox' : 'Anonymous'}</span>
          <span class="num">expires {new Date(share.expiresAt).toLocaleString()}</span>
          <button
            onClick={() => void navigator.clipboard.writeText(share.url).then(() => setCopied(share.url))}
          >
            {copied === share.url ? 'Copied' : 'Copy link'}
          </button>
        </div>
      ))}
    </section>
  )
}
