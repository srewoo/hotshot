/**
 * Sends a message from the popup and only then closes it.
 *
 * `chrome.runtime.sendMessage` merely QUEUES the message: delivery requires the
 * MV3 service worker to be running, and it usually is not — Chrome terminates
 * it after ~30s idle, so a first popup open finds it dead. Closing the popup in
 * the same synchronous turn destroys the sending context while that wake-up is
 * still in flight, the port goes with it, and the message is dropped. The user
 * sees a click that did nothing, and a second popup open — now against a warm
 * worker — that works.
 *
 * The worker's popup listener returns synchronously, so the resolved promise
 * arrives as soon as the worker has booted and run its listeners. That
 * resolution is the delivery receipt this waits for.
 */

/**
 * How long to wait for that receipt.
 *
 * Long enough for a cold worker to boot, short enough that the popup can never
 * be left sitting over the page the user is trying to capture.
 */
export const DISPATCH_TIMEOUT_MS = 1_000

export async function dispatchThenClose(
  send: () => Promise<unknown>,
  close: () => void,
  timeoutMs: number = DISPATCH_TIMEOUT_MS,
): Promise<void> {
  let timer: ReturnType<typeof setTimeout> | undefined
  try {
    await Promise.race([
      send(),
      new Promise<void>((resolve) => {
        timer = setTimeout(resolve, timeoutMs)
      }),
    ])
  } catch (error: unknown) {
    // The popup is about to go, so there is nowhere to show this — but a
    // silently dropped capture is the hardest kind of bug to report, so it
    // must at least leave a trace in the popup's console.
    console.warn(
      `[Hotshot] the popup could not hand its request to the worker. ${
        error instanceof Error ? error.message : String(error)
      }`,
    )
  } finally {
    if (timer !== undefined) clearTimeout(timer)
  }
  close()
}
