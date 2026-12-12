export type WritingLengthUnit = 'letters' | 'characters' | 'words'
export type WritingLengthTarget = { target: number; unit: WritingLengthUnit }
export type WritingLengthProgress = WritingLengthTarget & { attempt: number; actual?: number }

export const WRITING_LENGTH_ATTEMPTS = 4

export const writingLengthUnitKey = {
  letters: 'writingLengthLetters',
  characters: 'writingLengthCharacters',
  words: 'writingLengthWords',
} as const

export const readWritingLengthTarget = (value: unknown): WritingLengthTarget | undefined => {
  if (!value || typeof value !== 'object' || !('target' in value) || !('unit' in value)) {
    return undefined
  }
  const { target, unit } = value
  return typeof target === 'number' &&
    Number.isSafeInteger(target) &&
    target > 0 &&
    (unit === 'letters' || unit === 'characters' || unit === 'words')
    ? { target, unit }
    : undefined
}

const chineseDigits = '零一二三四五六七八九'
const chineseDigitValue = (digit?: string) => (digit ? chineseDigits.indexOf(digit) : 0)

const readChineseNumberSection = (value: string): number => {
  if (/^[零一二三四五六七八九]+$/.test(value)) {
    return Number(Array.from(value, chineseDigitValue).join(''))
  }
  const match =
    /^(?:([一二三四五六七八九])千)?(?:零?([一二三四五六七八九])百)?(?:零?([一二三四五六七八九]?十))?(?:零?([一二三四五六七八九]))?$/.exec(
      value
    )
  if (!match) {
    return NaN
  }
  const [, thousands, hundreds, tens, ones] = match
  return (
    chineseDigitValue(thousands) * 1000 +
    chineseDigitValue(hundreds) * 100 +
    (tens === '十' ? 1 : chineseDigitValue(tens?.[0])) * 10 +
    chineseDigitValue(ones)
  )
}

const readWritingLengthNumber = (value: string): number => {
  if (/^(?:\+?\d+|\+?\d{1,3}(?:,\d{3})+)$/.test(value)) {
    return Number(value.replace(/,/g, ''))
  }
  const normalized = value
    .replace(/[两兩]/g, '二')
    .replace(/〇/g, '零')
    .replace(/萬/g, '万')
  // 「两百五」「一万二」在写作要求里通常省略了最后一位的单位。
  const expanded = normalized.replace(
    /[万千百][一二三四五六七八九]$/,
    (ending) => `${ending}${ending[0] === '万' ? '千' : ending[0] === '千' ? '百' : '十'}`
  )
  const parts = expanded.split('万')
  if (parts.length === 2 && parts[0]) {
    return readChineseNumberSection(parts[0]) * 10_000 + readChineseNumberSection(parts[1])
  }
  return readChineseNumberSection(expanded)
}

/**
 * 正文长度只认显式命令：`/写作工具 800`、`/写作工具 800字`、`/写作工具 500单词`、`/writing 800 words`。
 * `/字数`、`/精准字数`、`/length` 是改名前的写法，继续接受，避免已用惯旧命令的人失效。
 * 之前靠自然语言识别「写 300 字左右」这类要求，误触发太多：提问、引用、并列要求都会被当成正文目标。
 */
const LENGTH_COMMAND = /^\/(?:写作工具|字数|精准字数|writing|length)(?=\s|$)/iu
const NUMBER_AT_START = /^(?:[+-]?\d+(?:,\d{3})*|[零〇一二两兩三四五六七八九十百千万萬]+)/u
const UNIT_AT_START = /^(?:个)?(字符|汉字|个字|字|英文单词|单词|词|characters?|chars?|words?|letters?)/iu

export const hasWritingLengthCommand = (text: string) => LENGTH_COMMAND.test(text.trimStart())

export const parseWritingLengthCommand = (text: string): WritingLengthTarget | undefined => {
  const head = LENGTH_COMMAND.exec(text.trimStart())
  if (!head) {
    return undefined
  }
  const rest = text.trimStart().slice(head[0].length).trimStart()
  const number = NUMBER_AT_START.exec(rest)
  if (!number) {
    return undefined
  }
  const unitText = UNIT_AT_START.exec(rest.slice(number[0].length).trimStart())?.[1] ?? ''
  const unit: WritingLengthUnit = /^(?:字符|char)/i.test(unitText)
    ? 'characters'
    : /词|words?/i.test(unitText)
      ? 'words'
      : 'letters'
  const target = readWritingLengthNumber(number[0])
  return readWritingLengthTarget({ target, unit })
}

/** saved 来自上一轮，用于续写沿用同一目标；本轮的新目标只接受显式命令。 */
export const resolveWritingLength = (
  text: string,
  saved?: WritingLengthTarget | null
): WritingLengthTarget | undefined =>
  saved !== undefined ? readWritingLengthTarget(saved) : parseWritingLengthCommand(text)

export const normalizeWritingBody = (text: string) => text.replace(/\r\n?/g, '\n').trim()

/** 计数和定位可修改的正文共用同一套边界。字符模式包含空格和换行。 */
const writingUnits: Record<WritingLengthUnit, RegExp> = {
  letters: /[\p{L}\p{N}]/gu,
  characters: /[\s\S]/gu,
  words: /[\p{L}\p{N}][\p{L}\p{M}\p{N}]*(?:[-'’][\p{L}\p{N}][\p{L}\p{M}\p{N}]*)*/gu,
}

export const matchWritingUnits = (text: string, unit: WritingLengthUnit) =>
  text.matchAll(writingUnits[unit])

export const countWritingBody = (text: string, unit: WritingLengthUnit): number =>
  text.match(writingUnits[unit])?.length ?? 0

export const writingUnitDescription: Record<WritingLengthUnit, string> = {
  letters: 'letters and digits (including Han characters, excluding punctuation and spaces)',
  characters: 'Unicode code points (including punctuation, internal spaces and line breaks)',
  words: 'words (hyphenated words and words with internal apostrophes each count as one)',
}

export const buildWritingLengthPrompt = ({ target, unit }: WritingLengthTarget) =>
  `Write a complete body targeting exactly ${target} ${writingUnitDescription[unit]}. The app measures the final text. Write naturally and leave all counting to the app. Return only the plain-text body in the requested language, without a title, preamble, Markdown wrapper or count report.`
