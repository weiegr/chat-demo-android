import {
  getAbortReason,
  throwIfAborted,
  waitForAbortable,
  withAbortDeadline,
} from '../../utils/abort.js'
import { hasPersistentStorage, onMemoryChange, onSessionChange } from './db.js'
import type { MemorySearchHit } from './memorySearch.js'
import type { ChatSearchHit } from './search.js'
import type { SearchRequest, SearchResponse, SearchResults } from './searchIndex.js'

const WORKER_RESPONSE_TIMEOUT_MS = 10_000
const LOCAL_SEARCH_TIMEOUT_MS = 15_000
const MEMORY_SEARCH_TIMEOUT_MS = 30_000

let searchWorker: Worker | null | undefined
let searchQueue = Promise.resolve()
let revision = 0
const indexes = {
  chat: { reset: true, changedIds: new Set<string>() },
  memory: { reset: true, changedIds: new Set<string>() },
}
const listeners = new Set<() => void>()

onSessionChange((id) => {
  for (const index of Object.values(indexes)) {
    if (id === null) {
      index.reset = true
      index.changedIds.clear()
    } else if (!index.reset) {
      index.changedIds.add(id)
    }
  }
  revision += 1
  for (const listener of listeners) {
    listener()
  }
})

onMemoryChange((change, sessionId) => {
  if (change === 'sources') {
    if (sessionId === undefined) {
      indexes.memory.reset = true
      indexes.memory.changedIds.clear()
    } else if (!indexes.memory.reset) {
      indexes.memory.changedIds.add(sessionId)
    }
  }
})

export const getSearchRevision = () => revision

export const subscribeToSearchChanges = (listener: () => void) => {
  listeners.add(listener)
  return () => listeners.delete(listener)
}

const getSearchWorker = async (signal: AbortSignal) => {
  if (searchWorker !== undefined) {
    return searchWorker
  }
  if (
    !__SINGLE_FILE__ &&
    typeof Worker !== 'undefined' &&
    (await waitForAbortable(hasPersistentStorage(), signal))
  ) {
    throwIfAborted(signal)
    try {
      searchWorker = new Worker(new URL('./searchWorker.ts', import.meta.url), {
        name: 'chat-history-search',
      })
      return searchWorker
    } catch {
      // 文件来源或受限环境不一定允许加载 Worker，使用当前页面的存储。
    }
  }
  searchWorker = null
  return searchWorker
}

const queryWorker = (
  worker: Worker,
  request: SearchRequest,
  signal: AbortSignal
): Promise<SearchResults> =>
  new Promise((resolve, reject) => {
    const cleanup = () => {
      worker.removeEventListener('message', onMessage)
      worker.removeEventListener('error', onError)
      worker.removeEventListener('messageerror', onError)
      signal.removeEventListener('abort', onAbort)
    }
    const fail = (error: unknown) => {
      cleanup()
      reject(error)
    }
    const onMessage = ({ data }: MessageEvent<SearchResponse>) => {
      cleanup()
      if (!('error' in data)) {
        resolve(data)
      } else {
        reject(new Error(data.error))
      }
    }
    const onError = (event: Event) => {
      event.preventDefault()
      fail(new Error('Search Worker failed'))
    }
    const onAbort = () => fail(getAbortReason(signal))
    worker.addEventListener('message', onMessage)
    worker.addEventListener('error', onError)
    worker.addEventListener('messageerror', onError)
    signal.addEventListener('abort', onAbort, { once: true })
    try {
      worker.postMessage(request)
    } catch (error) {
      fail(error)
    }
  })

/** 串行消费写入变更。连续输入时，排队中已过期的查询会在读库前跳过。 */
const queryIndex = (
  scope: SearchRequest['scope'],
  query: string,
  signal: AbortSignal,
  excludeId?: string
) => {
  // 侧栏连续输入时允许已开始的索引构建完成，下一次能复用缓存。
  const activeSignal = scope === 'memory' ? signal : undefined
  const task = searchQueue.then(async () => {
    throwIfAborted(signal)
    const worker = await withAbortDeadline(activeSignal, LOCAL_SEARCH_TIMEOUT_MS, getSearchWorker)
    throwIfAborted(signal)
    const index = indexes[scope]
    const request: SearchRequest = {
      scope,
      query,
      excludeId,
      reset: index.reset,
      changedIds: [...index.changedIds],
    }
    index.reset = false
    index.changedIds.clear()
    try {
      if (worker) {
        try {
          return await withAbortDeadline(activeSignal, WORKER_RESPONSE_TIMEOUT_MS, (deadline) =>
            queryWorker(worker, request, deadline)
          )
        } catch {
          worker.terminate()
          searchWorker = activeSignal?.aborted ? undefined : null
          indexes.chat.reset = true
          indexes.memory.reset = true
          throwIfAborted(activeSignal)
          request.reset = true
          index.reset = false
          index.changedIds.clear()
        }
      }
      return await withAbortDeadline(activeSignal, LOCAL_SEARCH_TIMEOUT_MS, async (deadline) => {
        const { runSearchIndex } = await waitForAbortable(import('./searchIndex.js'), deadline)
        throwIfAborted(deadline)
        return waitForAbortable(runSearchIndex(request, deadline), deadline)
      })
    } catch (error) {
      index.reset = true
      index.changedIds.clear()
      throw error
    }
  })
  searchQueue = task.then(
    () => {},
    () => {}
  )
  return waitForAbortable(task, signal)
}

export const queryChatHistory = async (
  query: string,
  signal: AbortSignal
): Promise<ChatSearchHit[]> => {
  const result = await queryIndex('chat', query, signal)
  return 'hits' in result ? result.hits : []
}

export const queryMemoryHistory = async (
  query: string,
  signal: AbortSignal,
  excludeId?: string
): Promise<MemorySearchHit[]> => {
  const result = await withAbortDeadline(signal, MEMORY_SEARCH_TIMEOUT_MS, (deadline) =>
    queryIndex('memory', query, deadline, excludeId)
  )
  throwIfAborted(signal)
  return 'memoryHits' in result ? result.memoryHits : []
}
