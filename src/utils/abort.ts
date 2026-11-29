export const getAbortReason = (signal: AbortSignal): unknown =>
  'reason' in signal ? signal.reason : new DOMException('The operation was aborted.', 'AbortError')

export const throwIfAborted = (signal?: AbortSignal): void => {
  if (signal?.aborted) {
    throw getAbortReason(signal)
  }
}

export const waitForAbortable = <T>(task: Promise<T>, signal: AbortSignal): Promise<T> =>
  new Promise((resolve, reject) => {
    const onAbort = () => reject(getAbortReason(signal))
    const cleanup = () => signal.removeEventListener('abort', onAbort)
    if (signal.aborted) {
      onAbort()
    } else {
      signal.addEventListener('abort', onAbort, { once: true })
    }
    void task.then(
      (result) => {
        cleanup()
        resolve(result)
      },
      (error: unknown) => {
        cleanup()
        reject(error)
      }
    )
  })

export const withAbortDeadline = async <T>(
  signal: AbortSignal | undefined,
  timeoutMs: number,
  task: (signal: AbortSignal) => Promise<T>
): Promise<T> => {
  throwIfAborted(signal)
  const controller = new AbortController()
  const onAbort = () => controller.abort(signal && getAbortReason(signal))
  signal?.addEventListener('abort', onAbort, { once: true })
  const timeout = globalThis.setTimeout(() => {
    controller.abort(new DOMException('The operation timed out.', 'TimeoutError'))
  }, timeoutMs)
  try {
    return await task(controller.signal)
  } finally {
    globalThis.clearTimeout(timeout)
    signal?.removeEventListener('abort', onAbort)
  }
}
