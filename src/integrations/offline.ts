/**
 * FR-33: an offline / DNS failure is "queued locally, retry".
 *
 * Honest about what a service-worker-only extension can promise: the capture is
 * kept in the Library and can be sent again by hand. Nothing retries in the
 * background, and the wording must not imply it does.
 */
export function queuedLocallyMessage(service: string, action: string = 'Send'): string {
  const name = service.charAt(0).toUpperCase() + service.slice(1)
  return (
    `Queued locally — could not reach ${name}. The capture is saved in your Library; ` +
    `press ${action} to retry, or open it there once you are back online.`
  )
}
