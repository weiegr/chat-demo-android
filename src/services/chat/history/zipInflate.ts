import { inflateSync } from 'fflate'

/** ZIP 结构损坏或使用了不支持的特性 */
export class ArchiveError extends Error {
  constructor() {
    super('Invalid or unsupported history archive')
    this.name = 'ArchiveError'
  }
}

export const invalid = (): never => {
  throw new ArchiveError()
}

const crcTable = Uint32Array.from({ length: 256 }, (_, value) => {
  let crc = value
  for (let bit = 0; bit < 8; bit++) {
    crc = (crc >>> 1) ^ (crc & 1 ? 0xedb88320 : 0)
  }
  return crc >>> 0
})

/** 8 张查表逐级派生，供 slice-by-8 一次推进 8 字节；校验结果与逐字节实现完全一致。 */
const [crc0, crc1, crc2, crc3, crc4, crc5, crc6, crc7] = (() => {
  const tables = [crcTable]
  for (let level = 1; level < 8; level++) {
    const previous = tables[level - 1]
    const next = new Uint32Array(256)
    for (let index = 0; index < 256; index++) {
      const value = previous[index]
      next[index] = ((value >>> 8) ^ crcTable[value & 0xff]) >>> 0
    }
    tables.push(next)
  }
  return tables
})()

export const crcUpdate = (crc: number, bytes: Uint8Array) => {
  let index = 0
  const whole = bytes.length & ~7
  while (index < whole) {
    const low =
      bytes[index] | (bytes[index + 1] << 8) | (bytes[index + 2] << 16) | (bytes[index + 3] << 24)
    const high =
      bytes[index + 4] |
      (bytes[index + 5] << 8) |
      (bytes[index + 6] << 16) |
      (bytes[index + 7] << 24)
    const merged = crc ^ low
    crc =
      crc7[merged & 0xff] ^
      crc6[(merged >>> 8) & 0xff] ^
      crc5[(merged >>> 16) & 0xff] ^
      crc4[(merged >>> 24) & 0xff] ^
      crc3[high & 0xff] ^
      crc2[(high >>> 8) & 0xff] ^
      crc1[(high >>> 16) & 0xff] ^
      crc0[(high >>> 24) & 0xff]
    index += 8
  }
  while (index < bytes.length) {
    crc = (crc >>> 8) ^ crcTable[(crc ^ bytes[index]) & 0xff]
    index++
  }
  return crc
}

export type DeflatedEntry = { bytes: Uint8Array; size: number; crc: number }

/** 解压到有界缓冲；多留一字节，才能识别声明大小过小、实际输出被截断的条目。 */
export const inflateEntry = ({ bytes, size, crc }: DeflatedEntry): Uint8Array<ArrayBuffer> => {
  let data: Uint8Array<ArrayBuffer>
  try {
    data = inflateSync(bytes, { out: new Uint8Array(size + 1) })
  } catch {
    return invalid()
  }
  if (data.length !== size || (crcUpdate(0xffffffff, data) ^ 0xffffffff) >>> 0 !== crc) {
    return invalid()
  }
  return data
}
