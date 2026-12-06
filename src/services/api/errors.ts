import { ApiError } from './client.js'

/**
 * 接口失败的统一分类。各调用方按自己的场景给同一种情况配不同文案，
 * 例如余额不足在回答、上传、朗读里措辞不同，所以这里只归类，不生成文案。
 */
export type ApiErrorCondition =
  | 'unauthorized'
  | 'insufficientBalance'
  | 'tooLarge'
  | 'rateLimited'
  | 'serverBusy'
  | 'network'
  | 'other'

/** 按 HTTP 状态码归类；没有状态码（请求没到达服务端）时按网络问题处理 */
export const classifyStatus = (status: number | undefined): ApiErrorCondition => {
  if (status === 401) {
    return 'unauthorized'
  }
  if (status === 402) {
    return 'insufficientBalance'
  }
  if (status === 413) {
    return 'tooLarge'
  }
  if (status === 429) {
    return 'rateLimited'
  }
  if ((status ?? 0) >= 500) {
    return 'serverBusy'
  }
  return 'other'
}

export const classifyApiError = (error: unknown): ApiErrorCondition => {
  if (!(error instanceof ApiError)) {
    return 'other'
  }
  if (error.status === undefined) {
    return error.kind === 'network' ? 'network' : 'other'
  }
  return classifyStatus(error.status)
}

/** 重试可能成功的情况：网络、限流、服务端繁忙；参数或鉴权类错误重试无用 */
export const isRetryableApiError = (error: unknown): boolean => {
  const condition = classifyApiError(error)
  return (
    !(error instanceof ApiError) ||
    condition === 'network' ||
    condition === 'rateLimited' ||
    condition === 'serverBusy'
  )
}

/** 服务端判定附件失效的情况：本地有原件时重新上传即可自愈 */
export type FileErrorCode =
  | 'fileIdMissing'
  | 'fileDataMissing'
  | 'invalidFileId'
  | 'invalidImageData'

/** 请求校验错误和 SSE 错误帧可能返回相同的附件错误文案。 */
const FILE_ERROR_PATTERNS: ReadonlyArray<readonly [FileErrorCode, RegExp]> = [
  ['fileIdMissing', /file_ids do not exist or are not created under your account/i],
  ['fileDataMissing', /file data not found for file_id/i],
  ['invalidFileId', /\.source\.file_id: invalid file_id/i],
  ['invalidImageData', /You have uploaded an invalid image/i],
]

/**
 * HTTP 400 和 SSE 错误帧都用明确的附件失效文案识别，避免把其他生成错误当成无效文件。
 */
export const getFileErrorCode = (error: unknown): FileErrorCode | null => {
  if (!(error instanceof ApiError)) {
    return null
  }
  if (error.status !== 400 && !(error.kind === 'stream' && error.status === undefined)) {
    return null
  }
  return FILE_ERROR_PATTERNS.find(([, pattern]) => pattern.test(error.message))?.[0] ?? null
}

/** 从报错文案里取出服务端 file_id，用于只重置真正失效的附件 */
export const extractFileIds = (message: string): string[] => [
  ...new Set(message.match(/file-api-[\w-]+/g) ?? []),
]

/** 部分错误只返回 messages 下标和内容块下标。 */
export const extractMessageContentRef = (message: string) => {
  const match = /messages\.(\d+)\.content\.(\d+)/.exec(message)
  return match ? { message: Number(match[1]), content: Number(match[2]) } : null
}

/** 服务端单次输入上限：单条消息超过 max 时返回 400，而不是静默截断 */
export type InputTooLongInfo = { used: number; max: number }

const INPUT_TOO_LONG_PATTERN =
  /user input too long,\s*(\d+)\s*tokens?\s*exceeds\s*max\s*(\d+)\s*tokens?/i

/** 识别「user input too long, N tokens exceeds max M tokens」这类 400 */
export const getInputTooLongInfo = (message: string): InputTooLongInfo | null => {
  const match = INPUT_TOO_LONG_PATTERN.exec(message)
  if (!match) {
    return null
  }
  return { used: Number(match[1]), max: Number(match[2]) }
}

/** 优先匹配明确原因，再匹配无法识别文件的通用报错。 */
const PARSE_FAILURES = [
  [/password-protected/i, 'uploadParsePasswordProtected'],
  [/more than 1[ ,]?000 pages/i, 'uploadParseTooManyPages'],
  [/The image is too large to process/i, 'uploadParseImageTooLarge'],
  [/file is too large/i, 'uploadParseFileTooLarge'],
  [/OCR did not finish (?:in time|within \d+ seconds)/i, 'uploadParseTimeout'],
  [/You have uploaded an unsupported (file|image)|the file format is not supported/i, 'uploadParseUnsupported'],
  [/You have uploaded an invalid (file|image)/i, 'uploadParseInvalid'],
  [/Failed to recognize the file/i, 'uploadParseUnreadable'],
] as const

export type UploadErrorInfo =
  | { code: 'fileCountLimit' | 'storageLimit'; limit: string }
  | { code: 'parseFailed'; reasonKey: (typeof PARSE_FAILURES)[number][1] }

/**
 * 识别文件上传的 400，或 OCR 成功建立响应后返回的错误。配额类文案带上限数值。
 */
export const getUploadErrorInfo = (
  error: unknown,
  includeOcrError = false
): UploadErrorInfo | null => {
  if (
    !(error instanceof ApiError) ||
    (error.status !== 400 && !(includeOcrError && error.kind === 'ocr'))
  ) {
    return null
  }
  const { message } = error
  const count = /User file count limit exceeded.*?limit (\d+)/i.exec(message)
  if (count) {
    return { code: 'fileCountLimit', limit: count[1] }
  }
  const storage = /User storage quota exceeded.*?limit ([\d.]+) GB/i.exec(message)
  if (storage) {
    return { code: 'storageLimit', limit: storage[1] }
  }
  const failure = PARSE_FAILURES.find(([pattern]) => pattern.test(message))
  return failure ? { code: 'parseFailed', reasonKey: failure[1] } : null
}
