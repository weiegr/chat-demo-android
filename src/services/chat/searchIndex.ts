import { throwIfAborted } from '../../utils/abort.js'
import { loadSession, readSessionBatches } from './db.js'
import { indexMemorySession, searchMemoryIndex, type MemorySearchHit } from './memorySearch.js'
import { loadMemoryProfile, readMemorySessionBatches, readMemorySessions } from './memoryStorage.js'
import { indexSession, searchChats, type ChatSearchHit, type IndexedSession } from './search.js'

export type SearchRequest = {
  query: string
  reset: boolean
  changedIds: string[]
  scope: 'chat' | 'memory'
  excludeId?: string
}

export type SearchResults = { hits: ChatSearchHit[] } | { memoryHits: MemorySearchHit[] }
export type SearchResponse = SearchResults | { error: string }

let index: Map<string, IndexedSession> | null = null
let memoryIndex: Map<string, ReturnType<typeof indexMemorySession>> | null = null
let memoryEpoch = -1

const yieldForInput = async () => {
  if (typeof window !== 'undefined') {
    await new Promise<void>((resolve) => window.setTimeout(resolve, 0))
  }
}

/** Worker 与单文件版共用索引逻辑，已索引的会话仅在写入后重读。 */
const querySearchIndex = async (
  { query, reset, changedIds }: SearchRequest,
  signal?: AbortSignal
): Promise<ChatSearchHit[]> => {
  if (reset || index === null) {
    const nextIndex = new Map<string, IndexedSession>()
    for await (const sessions of readSessionBatches()) {
      throwIfAborted(signal)
      for (const session of sessions) {
        const entry = indexSession(session)
        if (entry.title || entry.messages.length > 0) {
          nextIndex.set(entry.id, entry)
        }
      }
      // 没有 Worker 的构建也要在批次间给界面一次处理输入的机会。
      await yieldForInput()
    }
    throwIfAborted(signal)
    index = nextIndex
  } else if (changedIds.length > 0) {
    const sessions = await Promise.all(changedIds.map(loadSession))
    throwIfAborted(signal)
    for (const [position, session] of sessions.entries()) {
      if (session) {
        index.set(session.id, indexSession(session))
      } else {
        index.delete(changedIds[position])
      }
    }
  }
  return searchChats(index.values(), query)
}

const queryMemoryIndex = async (
  { query, reset, changedIds, excludeId }: SearchRequest,
  signal?: AbortSignal
) => {
  const profile = await loadMemoryProfile()
  throwIfAborted(signal)
  if (!profile.enabled) {
    memoryIndex = null
    return []
  }
  if (reset || !memoryIndex || profile.epoch !== memoryEpoch) {
    const entries = new Map<string, ReturnType<typeof indexMemorySession>>()
    for await (const batch of readMemorySessionBatches(profile)) {
      throwIfAborted(signal)
      for (const entry of batch) {
        entries.set(entry.session.id, indexMemorySession(entry))
      }
      await yieldForInput()
    }
    throwIfAborted(signal)
    memoryIndex = entries
    memoryEpoch = profile.epoch
  } else if (changedIds.length > 0) {
    const sessions = await readMemorySessions(changedIds, profile.epoch)
    throwIfAborted(signal)
    for (const id of changedIds) {
      memoryIndex.delete(id)
    }
    for (const entry of sessions) {
      memoryIndex.set(entry.session.id, indexMemorySession(entry))
    }
  }
  return searchMemoryIndex(memoryIndex.values(), query, excludeId)
}

export const runSearchIndex = async (
  request: SearchRequest,
  signal?: AbortSignal
): Promise<SearchResults> =>
  request.scope === 'memory'
    ? { memoryHits: await queryMemoryIndex(request, signal) }
    : { hits: await querySearchIndex(request, signal) }
