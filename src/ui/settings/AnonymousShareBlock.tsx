import { useEffect, useState } from 'preact/hooks'
import { ANONYMOUS_WARNING } from '../../shares/copy'

/**
 * Opt-in for the anonymous 72-hour share host (Litterbox).
 *
 * This is the one place an image can leave the machine for a host that is not
 * a service the user connected, so it is off until switched on here, and the
 * permission is requested from this button — a user gesture, on an extension
 * page, which is the only place Chrome lets it be asked. The editor cannot
 * request it.
 */

const ORIGINS = ['https://litterbox.catbox.moe/*']

export function AnonymousShareBlock() {
  const [enabled, setEnabled] = useState<boolean | null>(null)
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    void chrome.permissions.contains({ origins: ORIGINS }).then(setEnabled)
  }, [])

  async function turnOn(): Promise<void> {
    const granted = await chrome.permissions.request({ origins: ORIGINS })
    setError(granted ? null : 'Permission was not granted, so anonymous sharing stays off.')
    setEnabled(granted)
  }

  async function turnOff(): Promise<void> {
    await chrome.permissions.remove({ origins: ORIGINS })
    setEnabled(false)
  }

  return (
    <div style={{ border: '1px solid var(--hs-border)', borderRadius: 'var(--hs-r-2)', marginTop: 10, padding: 14 }}>
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'baseline' }}>
        <strong style={{ fontSize: 13 }}>Anonymous temporary host (Litterbox)</strong>
        <span class="dim" style={{ fontSize: 11 }}>{enabled ? 'On' : 'Off'}</span>
      </div>
      <p class="dim" style={{ fontSize: 11, margin: '8px 0' }}>{ANONYMOUS_WARNING}</p>
      <p class="dim" style={{ fontSize: 11, margin: '0 0 8px' }}>
        Needs no account. Hotshot only contacts litterbox.catbox.moe when you press “Share link” in
        the editor and choose Anonymous; the first upload asks you to confirm.
      </p>
      {enabled ? (
        <button onClick={() => void turnOff()}>Turn off and remove access</button>
      ) : (
        <button class="primary" onClick={() => void turnOn()}>Turn on…</button>
      )}
      {error ? <span class="err" style={{ fontSize: 11, marginLeft: 8 }}>{error}</span> : null}
    </div>
  )
}
