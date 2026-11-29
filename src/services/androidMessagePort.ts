import { createId } from '../utils/id.js'
import { getAbortReason } from '../utils/abort.js'

/** Accept a Chromium-delivered port for the native bridge's origin-targeted message. */
export const openAndroidMessagePort = (
  connect: (requestId: string) => void,
  channel: string,
  signal?: AbortSignal
): Promise<MessagePort> =>
  new Promise((resolve, reject) => {
    if (signal?.aborted) {
      reject(getAbortReason(signal))
      return
    }
    const requestId = createId()
    const cleanup = () => {
      window.clearTimeout(timeout)
      window.removeEventListener('message', receive)
      signal?.removeEventListener('abort', abort)
    }
    const fail = (error: unknown) => {
      cleanup()
      reject(error)
    }
    const abort = () => {
      if (signal) {
        fail(getAbortReason(signal))
      }
    }
    const receive = (event: MessageEvent) => {
      if (!event.isTrusted || event.source !== null || event.data !== `${channel}:${requestId}`) {
        return
      }
      const port = event.ports[0]
      if (port) {
        cleanup()
        resolve(port)
      }
    }
    const timeout = window.setTimeout(() => fail(new Error('Native bridge timed out')), 10_000)
    window.addEventListener('message', receive)
    signal?.addEventListener('abort', abort, { once: true })
    try {
      connect(requestId)
    } catch (error) {
      fail(error)
    }
  })
