import { Zip, ZipPassThrough } from 'fflate'

// ZIP32 字段中的哨兵值表示需要 ZIP64；当前格式不支持 ZIP64。
const ZIP64_SIZE = 0xffffffff
const ZIP64_COUNT = 0xffff
// 顺序预读多个条目，原生桥接仍以最多 256 KiB 接收并确认每次写入。
const READ_CHUNK_SIZE = 1024 * 1024
const WRITE_CHUNK_SIZE = 256 * 1024
const MAX_BLOB_PARTS = 128
const encoder = new TextEncoder()
const decoder = new TextDecoder()

export class ArchiveLimitError extends Error {
  constructor() {
    super('History archive requires unsupported ZIP64 fields')
    this.name = 'ArchiveLimitError'
  }
}

export type ArchiveWriteEntry =
  | { name: string; blob: Blob }
  | { name: string; size: number; load: () => Promise<Blob | undefined> | Blob | undefined }

const invalid = (): never => {
  throw new Error('Invalid history archive entry')
}

/** 与读取端保持相同路径规则，成品必须能再次导入。 */
const entryName = (name: string) => {
  const normalized = name.normalize('NFC')
  if (
    !normalized ||
    normalized.includes('\\') ||
    normalized.includes('\0') ||
    /^[A-Za-z]:/.test(normalized) ||
    normalized.split('/').some((part) => !part || part === '.' || part === '..')
  ) {
    invalid()
  }
  const bytes = encoder.encode(normalized)
  if (bytes.length > 0xffff) {
    throw new ArchiveLimitError()
  }
  // 拒绝孤立代理项，避免编码时替换成 U+FFFD 后改变附件的关联路径。
  if (decoder.decode(bytes) !== normalized) {
    invalid()
  }
  return { name: normalized, byteLength: bytes.length }
}

/** 合并相邻 Blob 的引用；延迟加载的条目只在轮到写它时取出并校验。 */
const loadPayloadBatch = async (entries: readonly ArchiveWriteEntry[], start: number) => {
  const entry = entries[start]
  let end = start + 1
  if ('load' in entry) {
    const blob = (await entry.load()) ?? invalid()
    if (blob.size !== entry.size) {
      invalid()
    }
    return { end, blob }
  }
  const parts = [entry.blob]
  while (end < entries.length && parts.length < MAX_BLOB_PARTS) {
    const next = entries[end]
    if (!('blob' in next)) {
      break
    }
    parts.push(next.blob)
    end++
  }
  return { end, blob: parts.length === 1 ? entry.blob : new Blob(parts) }
}

/** STORE 流式写出。归档只引用原始 Blob，JS 分块取出字节，写入端逐块确认。 */
export const writeArchiveToSink = async (
  entries: readonly ArchiveWriteEntry[],
  writeChunk: (chunk: Uint8Array<ArrayBuffer>) => Promise<void> | void
): Promise<void> => {
  if (entries.length >= ZIP64_COUNT) {
    throw new ArchiveLimitError()
  }
  const names = new Set<string>()
  let dataSize = 0
  let directorySize = 0
  const prepared = entries.map((entry) => {
    const normalized = entryName(entry.name)
    if (names.has(normalized.name)) {
      invalid()
    }
    names.add(normalized.name)
    const entrySize = 'blob' in entry ? entry.blob.size : entry.size
    if (!Number.isSafeInteger(entrySize) || entrySize < 0) {
      invalid()
    }
    if (entrySize >= ZIP64_SIZE) {
      throw new ArchiveLimitError()
    }
    dataSize += entrySize + 46 + normalized.byteLength
    directorySize += 46 + normalized.byteLength
    if (dataSize >= ZIP64_SIZE || directorySize >= ZIP64_SIZE) {
      throw new ArchiveLimitError()
    }
    return { name: normalized.name, size: entrySize }
  })

  const expectedSize = dataSize + directorySize + 22
  const pending: Uint8Array[] = []
  let size = 0
  let completed = false
  const zip = new Zip((error, chunk, final) => {
    if (error) {
      throw error
    }
    size += chunk.byteLength
    if (size > expectedSize) {
      invalid()
    }
    if (chunk.byteLength) {
      pending.push(chunk)
    }
    completed = final
  })

  let output = new Uint8Array(Math.min(WRITE_CHUNK_SIZE, expectedSize))
  let used = 0
  let written = 0
  const drain = async () => {
    for (const part of pending) {
      let offset = 0
      while (offset < part.length) {
        const count = Math.min(output.length - used, part.length - offset)
        output.set(part.subarray(offset, offset + count), used)
        used += count
        offset += count
        if (used === output.length) {
          await writeChunk(output)
          written += used
          output = new Uint8Array(Math.min(WRITE_CHUNK_SIZE, expectedSize - written))
          used = 0
        }
      }
    }
    pending.length = 0
  }

  try {
    for (let index = 0; index < prepared.length; ) {
      const batch = await loadPayloadBatch(entries, index)
      let block = new Uint8Array()
      let cursor = 0
      let nextRead = 0
      for (; index < batch.end; index++) {
        const entry = prepared[index]
        const member = new ZipPassThrough(entry.name)
        member.mtime = new Date(1980, 0, 1)
        zip.add(member)
        let remaining = entry.size
        do {
          if (remaining && cursor === block.length) {
            const end = Math.min(nextRead + READ_CHUNK_SIZE, batch.blob.size)
            block = new Uint8Array(await batch.blob.slice(nextRead, end).arrayBuffer())
            if (!block.length || block.length !== end - nextRead) {
              invalid()
            }
            nextRead = end
            cursor = 0
          }
          const count = Math.min(remaining, block.length - cursor)
          remaining -= count
          member.push(block.subarray(cursor, cursor + count), remaining === 0)
          cursor += count
          if (size - written >= WRITE_CHUNK_SIZE) {
            await drain()
          }
        } while (remaining)
      }
    }
    zip.end()
    if (!completed || size !== expectedSize) {
      invalid()
    }
    await drain()
  } finally {
    zip.terminate()
  }
}

/** 浏览器下载使用不可变 Blob 分片，避免额外复制每段输出。 */
export const writeArchive = async (
  entries: readonly ArchiveWriteEntry[],
  onWrite?: (bytes: number) => void
): Promise<Blob> => {
  const chunks: Blob[] = []
  await writeArchiveToSink(entries, (chunk) => {
    chunks.push(new Blob([chunk]))
    onWrite?.(chunk.byteLength)
  })
  return new Blob(chunks, { type: 'application/zip' })
}
