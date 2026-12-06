import { inflateEntry, type DeflatedEntry } from './zipInflate.js'

const output = self as unknown as Pick<MessagePort, 'postMessage'>
self.onmessage = ({ data }: MessageEvent<DeflatedEntry[]>) => {
  try {
    const chunks = data.map(inflateEntry)
    output.postMessage(
      chunks,
      chunks.map((chunk) => chunk.buffer)
    )
  } catch {
    output.postMessage(null)
  }
}
