import { inflateEntry, invalid, type DeflatedEntry } from './zipInflate.js'

/** 复用解压线程。每个线程每批只接一项工作，输出按归档顺序交还读取端。 */
export class ArchiveInflaters {
  private workers: Worker[] = []
  private available = typeof Worker !== 'undefined'

  async decode(entries: DeflatedEntry[]): Promise<Uint8Array[]> {
    const cores = typeof navigator !== 'undefined' ? navigator.hardwareConcurrency || 2 : 1
    const count = Math.min(4, cores, Math.floor(entries.length / 8))
    if (!__SINGLE_FILE__ && this.available && count >= 2) {
      try {
        while (this.workers.length < count) {
          this.workers.push(
            new Worker(new URL('./zipInflateWorker.ts', import.meta.url), {
              name: 'history-zip-inflate',
            })
          )
        }
      } catch {
        this.available = false
        return entries.map(inflateEntry)
      }
      const width = Math.ceil(entries.length / count)
      const groups = this.workers
        .slice(0, count)
        .map((worker, index) =>
          this.decodeGroup(worker, entries.slice(index * width, (index + 1) * width))
        )
      try {
        return (await Promise.all(groups)).flat()
      } catch (error) {
        await Promise.allSettled(groups)
        throw error
      }
    }
    return entries.map(inflateEntry)
  }

  private async decodeGroup(worker: Worker, entries: DeflatedEntry[]): Promise<Uint8Array[]> {
    let result: Uint8Array[] | null
    try {
      result = await new Promise<Uint8Array[] | null>((resolve, reject) => {
        worker.onmessage = ({ data }: MessageEvent<Uint8Array[] | null>) => resolve(data)
        worker.onerror = (event) => {
          event.preventDefault()
          reject()
        }
        worker.onmessageerror = () => reject()
        // 保留有界输入，线程加载失败时可在本页重试同一批。
        worker.postMessage(entries)
      })
    } catch {
      this.available = false
      return entries.map(inflateEntry)
    } finally {
      worker.onmessage = worker.onerror = worker.onmessageerror = null
    }
    return result ?? invalid()
  }

  close() {
    for (const worker of this.workers) {
      worker.terminate()
    }
  }
}
