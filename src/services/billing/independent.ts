import { openDB, type DBSchema } from 'idb'
import type { BillEntry } from './model.js'

/**
 * Speech, draft uploads, cross-mode conversion and deferred memory work need not have a reply.
 * Never attach them to whichever chat happens to be active when a request finishes.
 * A bounded, device-only log avoids changing the app database version and old readers.
 */
export const independentLimit = 1000
interface LogDB extends DBSchema {
  calls: { key: number; value: BillEntry }
}
let opening: ReturnType<typeof openDB<LogDB>> | undefined
const database = () =>
  (opening ??= openDB<LogDB>('chat-demo:independent-costs-v1', 1, {
    upgrade(db) {
      db.createObjectStore('calls', { autoIncrement: true })
    },
  }))

let pending = Promise.resolve()
let volatile: BillEntry[] = []
let degraded = false

export const saveIndependent = (event: BillEntry) => {
  pending = pending
    .then(async () => {
      const tx = (await database()).transaction('calls', 'readwrite')
      void tx.done.catch(() => {})
      const key = await tx.store.add(event)
      if (key > independentLimit) {
        await tx.store.delete(IDBKeyRange.upperBound(key - independentLimit))
      }
      await tx.done
    })
    .catch(() => {
      degraded = true
      volatile = [...volatile.slice(1 - independentLimit), event]
    })
}

export const readIndependent = async () => {
  await pending
  try {
    const entries = await (await database()).getAll('calls')
    return { entries: entries.concat(volatile).slice(-independentLimit), degraded }
  } catch {
    return { entries: volatile, degraded: true }
  }
}

export const clearIndependent = () => {
  pending = pending
    .then(async () => {
      volatile = []
      await (await database()).clear('calls')
      degraded = false
    })
    .catch(() => {
      degraded = true
    })
  return pending
}
