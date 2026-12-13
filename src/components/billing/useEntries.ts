import { useEffect, useMemo, useState } from 'react'
import { entriesFor, type BillEntry } from '../../services/billing/model.js'
import { readIndependent } from '../../services/billing/independent.js'
import { getVisibleMessages } from '../../services/chat/branches.js'
import { readSessionBatches } from '../../services/chat/db.js'
import { useChatStore } from '../../services/chat/store.js'

export type Scope = 'reply' | 'branch' | 'session' | 'device'
export type Range = 'all' | 'today' | 'week' | 'month'
type Device = { entries: BillEntry[]; degraded: boolean }

const rangeStart = (range: Range) => {
  if (range === 'all') {
    return -Infinity
  }
  // Calendar filters and the time band share the same UTC+8 boundaries.
  const offset = 8 * 3600 * 1000
  const now = new Date(Date.now() + offset)
  const day = range === 'month' ? 1 : now.getUTCDate() - (range === 'week' ? 6 : 0)
  return Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), day) - offset
}

/** Only scan saved sessions on explicit Device selection. Retain counts, never bodies or blobs. */
const loadDevice = async (cancelled: () => boolean): Promise<Device | undefined> => {
  const { sessionCache } = useChatStore.getState()
  const ids = new Set<string>()
  const entries: BillEntry[] = []
  for await (const batch of readSessionBatches()) {
    if (cancelled()) {
      return
    }
    for (const item of batch) {
      ids.add(item.id)
      const current = Object.hasOwn(sessionCache, item.id) ? sessionCache[item.id] : item
      for (const entry of entriesFor(current.messages, 'device')) {
        entries.push(entry)
      }
    }
  }
  for (const item of Object.values(sessionCache)) {
    if (!ids.has(item.id)) {
      for (const entry of entriesFor(item.messages, 'device')) {
        entries.push(entry)
      }
    }
  }
  const extra = await readIndependent()
  return { entries: entries.concat(extra.entries), degraded: extra.degraded }
}

export const useEntries = (scope: Scope, range: Range, sessionId?: string, messageId?: string) => {
  const session = useChatStore((state) => (sessionId ? state.sessionCache[sessionId] : undefined))
  const message = useMemo(
    () => session?.messages.find((item) => item.id === messageId),
    [session, messageId]
  )
  const [device, setDevice] = useState<Device | 'error'>()
  useEffect(() => {
    if (scope !== 'device') {
      setDevice(undefined)
      return
    }
    let closed = false
    void loadDevice(() => closed).then(
      (data) => {
        if (!closed) {
          setDevice(data)
        }
      },
      () => {
        if (!closed) {
          setDevice('error')
        }
      }
    )
    return () => {
      closed = true
    }
  }, [scope])

  const entries = useMemo(() => {
    if (scope === 'device') {
      if (!device || device === 'error') {
        return []
      }
      const start = rangeStart(range)
      return range === 'all'
        ? device.entries
        : device.entries.filter((item) => item.at != null && item.at >= start)
    }
    if (scope === 'reply') {
      return message ? entriesFor([message]) : []
    }
    return !session
      ? []
      : entriesFor(scope === 'branch' ? getVisibleMessages(session) : session.messages)
  }, [scope, range, message, session, device])
  return {
    entries,
    hasSession: !!session,
    message: message?.role === 'assistant' ? message : undefined,
    loading: scope === 'device' && !device,
    failed: scope === 'device' && device === 'error',
    degraded: scope === 'device' && device && device !== 'error' && device.degraded,
  }
}
