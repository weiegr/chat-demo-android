import { modelCalls, previousRateCard, rateCard, toolCalls } from '../../billing/model.js'
import { isTranslationKey, translate } from '../../../i18n/index.js'
import { BUILTIN_IMAGE_PROVIDERS, IMAGE_MIME_TYPES, IMAGE_PROVIDERS } from '../../image/models.js'
import { IMAGE_GENERATION_PHASES, IMAGE_MODEL_SELECTIONS } from '../../image/trace.js'
import { fail } from '../history/errors.js'
import type { MemoryProfile, MemorySource } from '../memoryModel.js'
import { hasValidMediaReferences, type FileAttachment, type Session } from '../types.js'

export const invalidSnapshot = (): never => fail('snapshotInvalid')
export const unsupportedSnapshotData = (): never => fail('snapshotUnsupportedData')
export type SnapshotObject = Record<string, unknown>
type Check = (value: unknown) => unknown

export const object = (value: unknown): SnapshotObject =>
  value && typeof value === 'object' && !Array.isArray(value)
    ? (value as SnapshotObject)
    : invalidSnapshot()

export const string = (value: unknown): string =>
  typeof value === 'string' ? value : invalidSnapshot()

export const id = (value: unknown): string => {
  const text = string(value)
  // Local IDs are also used as keys in in-memory session and upload tables.
  return text && !text.includes('\0') && !Object.hasOwn(Object.prototype, text)
    ? text
    : invalidSnapshot()
}

const boolean = (value: unknown): boolean =>
  typeof value === 'boolean' ? value : invalidSnapshot()

const finite = (value: unknown): number =>
  typeof value === 'number' && Number.isFinite(value) ? value : invalidSnapshot()

export const count = (value: unknown): number => {
  const number = finite(value)
  return Number.isSafeInteger(number) && number >= 0 ? number : invalidSnapshot()
}

const positive = (value: unknown): number => count(value) || invalidSnapshot()
const nonnegative = (value: unknown): number => {
  const number = finite(value)
  return number >= 0 ? number : invalidSnapshot()
}

export const oneOf =
  <T extends string>(...values: T[]) =>
  (value: unknown): T =>
    values.includes(value as T) ? (value as T) : invalidSnapshot()

const array = (check: Check) => (value: unknown) => {
  if (!Array.isArray(value)) {
    return invalidSnapshot()
  }
  for (const item of value) {
    check(item)
  }
  return value as unknown[]
}

const nullable = (check: Check) => (value: unknown) => value === null || check(value)

export const shape =
  (
    required: Record<string, Check>,
    optional: Record<string, Check> = {},
    allowExtensions = false
  ) =>
  (value: unknown): SnapshotObject => {
    const fields = object(value)
    if (!allowExtensions) {
      for (const key of Object.keys(fields)) {
        if (!Object.hasOwn(required, key) && !Object.hasOwn(optional, key)) {
          unsupportedSnapshotData()
        }
      }
    }
    for (const [key, check] of Object.entries(required)) {
      check(fields[key])
    }
    for (const [key, check] of Object.entries(optional)) {
      if (Object.hasOwn(fields, key)) {
        check(fields[key])
      }
    }
    return fields
  }

const consent = shape({ epoch: count, sourceRevision: count })
const memoryState = { enabled: boolean, active: boolean }
const memoryTurn = shape({ questionId: id, replyId: id, epoch: count, sourceRevision: count })
const source = shape(
  { ...memoryState, id, revision: count },
  { publicId: id, processed: array(id), pending: array(memoryTurn), dueAt: finite, attempts: count }
)
const profile = shape(
  { id: oneOf('profile'), enabled: boolean, epoch: count, markdown: string },
  {
    updatedAt: finite,
    lastUsage: shape({ cached: nonnegative, uncached: nonnegative, output: nonnegative }),
    lease: shape({ id, expires: finite }),
  }
)

export const portableProfile = (profile: MemoryProfile): MemoryProfile => {
  const saved = { ...profile }
  delete saved.lease
  return saved
}

export const readSnapshotProfile = (value: unknown): MemoryProfile =>
  portableProfile(profile(value) as MemoryProfile)

export const readSnapshotSource = (value: unknown): MemorySource => source(value) as MemorySource

const audio = shape({
  spectrogramId: id,
  analysis: shape({
    durationMs: finite,
    rmsDbfs: finite,
    peakDbfs: finite,
    activeMs: finite,
    clippedPercent: finite,
    charactersPerMinute: finite,
    wordsPerMinute: finite,
    segments: array(shape({ startMs: finite, endMs: finite, text: string })),
  }),
})
const file = shape(
  { id, serverId: nullable(id), name: string, size: count, isImage: boolean, mimeType: string },
  { imageSizeChecked: boolean, ocrText: string, description: string, audio }
)
const video = shape(
  { id, name: string, size: count, mimeType: string, frameIds: array(id) },
  { transcript: string, description: string }
)

const writingLength = { target: positive, unit: oneOf('letters', 'characters', 'words') }
// The stream parser preserves service-added fields and accepts missing nullable metadata.
const citation = shape(
  { type: oneOf('web_search_result_location'), url: string },
  { title: nullable(string), cited_text: string, encrypted_index: string },
  true
)
const searchKinds = ['search', 'deep_search', 'image_search', 'deep_image_search'] as const
const searchToolResult = shape(
  {
    type: oneOf('web_search_result'),
    title: string,
    url: string,
  },
  {
    snippet: nullable(string),
    site_icon: nullable(string),
    site_name: nullable(string),
    encrypted_content: string,
    page_age: nullable(string),
    image_url: nullable(string),
  },
  true
)
const searchToolError = shape(
  { type: oneOf('web_search_tool_result_error'), error_code: string },
  {},
  true
)
const fetchToolResult = shape(
  {
    type: oneOf('web_fetch_result'),
    url: string,
    content: shape(
      {},
      {
        type: string,
        title: nullable(string),
        source: shape({}, { type: string, media_type: string, data: string }, true),
      },
      true
    ),
  },
  { published_at: nullable(string) },
  true
)
const fetchToolError = shape(
  { type: oneOf('web_fetch_tool_result_error'), error_code: string },
  {},
  true
)
const serverToolInput = (value: unknown) => {
  const action = object(value).action
  if (action === 'search') {
    shape({ action: oneOf('search'), queries: array(string) }, { query: string }, true)(value)
  } else if (action === 'find_in_page') {
    shape({ action: oneOf('find_in_page'), url: string, pattern: string }, {}, true)(value)
  } else {
    shape({ action: oneOf('open_page', 'read_link'), url: string }, {}, true)(value)
  }
}

const generatedImage = shape(
  {
    id,
    stage: oneOf('blockout', 'refine'),
    width: positive,
    height: positive,
    dataUrl: (value) =>
      /^data:image\/png;base64,[A-Za-z0-9+/]+=*$/.test(string(value)) || invalidSnapshot(),
  },
  { title: string }
)
const cloudImage = shape({
  fileId: id,
  provider: oneOf(...IMAGE_PROVIDERS),
  model: id,
  mimeType: oneOf(...IMAGE_MIME_TYPES),
  width: positive,
  height: positive,
  size: positive,
})
const imageGeneration = shape(
  { phase: oneOf(...IMAGE_GENERATION_PHASES) },
  {
    chatFallback: boolean,
    target: shape({
      provider: oneOf(...IMAGE_PROVIDERS),
      model: string,
      protocol: oneOf(...BUILTIN_IMAGE_PROVIDERS),
      selection: oneOf(...IMAGE_MODEL_SELECTIONS),
    }),
    prompt: string,
    references: shape({ attachments: count, previous: boolean }),
    endpoint: string,
    httpStatus: count,
  }
)
const clientToolState = { tool_use_id: id, name: string }
const blockReaders = {
  text: shape({ text: string }, { citations: array(citation), isTemplate: boolean }),
  thinking: shape(
    { thinking: string },
    { signature: string, startedAt: finite, endedAt: finite, elapsedSeconds: finite }
  ),
  server_tool_use: shape(
    {
      id,
      name: oneOf('deepseek_web_search', 'deepseek_read_url'),
      input: serverToolInput,
      kind: oneOf(...searchKinds, 'read_link'),
    },
    { caller: object },
    true
  ),
  web_search_tool_result: shape(
    {
      tool_use_id: id,
      kind: oneOf(...searchKinds),
      content: array((value) =>
        object(value).type === 'web_search_result'
          ? searchToolResult(value)
          : searchToolError(value)
      ),
    },
    {},
    true
  ),
  web_fetch_tool_result: shape(
    {
      tool_use_id: id,
      kind: oneOf('read_link', 'deep_search'),
      content: (value) =>
        object(value).type === 'web_fetch_result' ? fetchToolResult(value) : fetchToolError(value),
    },
    { signature: string },
    true
  ),
  tool_use: shape(
    { id, name: string, input: object },
    { partialJson: string, invalidInput: boolean }
  ),
  client_tool_result: shape(
    { ...clientToolState, status: oneOf('done', 'failed'), content: string },
    {
      is_error: boolean,
      summary: string,
      errorCode: string,
      matchCount: count,
      image: generatedImage,
      cloudImage,
    }
  ),
  memory_tool_step: shape(
    { id, action: oneOf('search', 'read'), status: oneOf('wip', 'done', 'failed', 'stopped') },
    { matchCount: count }
  ),
}

const block = (value: unknown) => {
  const { type, ...fields } = object(value)
  if (typeof type !== 'string') {
    return invalidSnapshot()
  }
  if (!Object.hasOwn(blockReaders, type)) {
    return unsupportedSnapshotData()
  }
  blockReaders[type as keyof typeof blockReaders](fields)
}

const messageFields = { id, createdAt: finite }
const chatMode = oneOf('fast', 'expert', 'rp')
const chatModel = oneOf('deepseek-flash', 'deepseek-v4-pro')
const branch = { parentId: nullable(id), selectedChildId: id, mode: chatMode, inherited: boolean }
const userMessage = shape(
  { ...messageFields, role: oneOf('user'), content: string, files: array(file) },
  { ...branch, video, writingLength: nullable(shape(writingLength)), memoryConsent: consent }
)
const usage = shape(
  {
    input_tokens: nonnegative,
    cache_creation_input_tokens: nonnegative,
    cache_read_input_tokens: nonnegative,
    output_tokens: nonnegative,
  },
  {
    server_tool_use: shape(
      {},
      { web_search_requests: nonnegative, tool_search: nonnegative },
      true
    ),
  },
  true
)
const billingEntry = shape(
  {
    id,
    kind: oneOf(...modelCalls, ...toolCalls, 'legacy'),
    source: oneOf('deepseek', 'other', 'unknown'),
    status: oneOf('done', 'partial', 'legacy'),
  },
  {
    model: oneOf('flash', 'pro', 'unknown'),
    at: nullable(finite),
    card: oneOf(previousRateCard, rateCard),
    read: count,
    fresh: count,
    write: count,
    output: count,
    thinking: count,
    safety: count,
    serverSearch: count,
    serverFetch: count,
    searchResults: count,
    fetchBlocks: count,
    imageSearch: count,
    units: count,
  }
)
const rpCompaction = shape({ before: count, after: count, window: positive, summary: string })
const rpContext = shape(
  {
    fingerprint: count,
    messageCount: count,
    estimate: nonnegative,
    projected: nonnegative,
    prefillLength: count,
    window: count,
  },
  { inputTokens: nonnegative }
)
const error = shape(
  {
    kind: oneOf('http', 'stream', 'network', 'interrupted', 'protocol', 'upload'),
    message: string,
  },
  {
    status: count,
    retryable: boolean,
    localMessage: shape(
      { key: string },
      {
        params: (value) =>
          Object.values(object(value)).forEach((item) => typeof item === 'string' || finite(item)),
      }
    ),
  }
)
const assistantMessage = shape(
  {
    ...messageFields,
    role: oneOf('assistant'),
    model: nullable(chatModel),
    prefix: boolean,
    status: oneOf('pending', 'streaming', 'done', 'stopped', 'error'),
    blocks: array(block),
  },
  {
    ...branch,
    edited: boolean,
    thinking: boolean,
    search: boolean,
    latestReminder: string,
    stopReason: oneOf('end_turn', 'max_tokens', 'tool_use', 'refusal'),
    stopDetails: shape({
      type: oneOf('refusal'),
      category: (value) => value === null || invalidSnapshot(),
      explanation: (value) => value === null || invalidSnapshot(),
    }),
    usage,
    billing: array(billingEntry),
    inheritedBilling: array(billingEntry),
    archivedContext: count,
    writingLength: shape({ ...writingLength, attempt: count }, { actual: count }),
    imageGeneration,
    rpSummary: string,
    rpContext,
    rpCompaction,
    rpNextCompaction: rpCompaction,
    error,
  }
)

const session = shape(
  {
    id,
    title: string,
    createdAt: finite,
    updatedAt: finite,
    messages: array((message) =>
      object(message).role === 'user' ? userMessage(message) : assistantMessage(message)
    ),
  },
  {
    rootMessageId: nullable(id),
    forkNumber: count,
    mode: chatMode,
    initialMode: chatMode,
    rpModel: chatModel,
    modeSettings: shape({}, {
      fast: shape({ thinking: boolean, search: boolean }),
      expert: shape({ thinking: boolean, search: boolean }),
      rp: shape({ thinking: boolean, search: boolean }),
    }),
    origin: oneOf('chat', 'live'),
    pinned: boolean,
    liveMemory: shape({ enabled: boolean }, { sourceId: id }),
    memoryRestore: shape(memoryState, { processed: array(id) }),
  }
)

/** Stored originals are portable. Files API references belong to the source credential. */
const portableFile = (file: FileAttachment): FileAttachment => {
  const fields = { ...file, serverId: null }
  delete fields.imageSizeChecked
  return fields
}

export const portableSession = (session: Session): Session => {
  const saved = { ...session }
  delete saved.memoryRestore
  return {
    ...saved,
    messages: saved.messages.map((message) =>
      message.role === 'user' ? { ...message, files: message.files.map(portableFile) } : message
    ),
  }
}

export const snapshot32Session = (session: Session): Session => {
  const saved = portableSession(session)
  delete saved.pinned
  delete saved.forkNumber
  delete saved.initialMode
  delete saved.rpModel
  delete saved.modeSettings
  saved.messages = saved.messages.map((message) => {
    const legacy = { ...message }
    delete legacy.mode
    delete legacy.inherited
    if (legacy.role === 'user') {
      legacy.files = legacy.files.map((file) => {
        const copy = { ...file }
        delete copy.description
        return copy
      })
      if (legacy.video) {
        legacy.video = { ...legacy.video }
        delete legacy.video.description
      }
      return legacy
    }
    // 3.2 的助手消息白名单里没有 RP 压缩记录，留着会被整包拒绝。
    delete legacy.edited
    delete legacy.billing
    delete legacy.inheritedBilling
    delete legacy.archivedContext
    delete legacy.rpCompaction
    delete legacy.rpNextCompaction
    if (!legacy.error?.localMessage) {
      return legacy
    }
    const { localMessage, ...error } = legacy.error
    if (isTranslationKey(localMessage.key)) {
      error.message = translate(localMessage.key, localMessage.params) || error.message
    }
    return { ...legacy, error }
  })
  return saved
}

export const readSnapshotSession = (value: unknown): Session => {
  const parsed = session(value) as Session
  const messages = new Map<string, Session['messages'][number]>()
  for (const message of parsed.messages) {
    if (
      messages.has(message.id) ||
      (message.role === 'user' && !hasValidMediaReferences(message.files, message.video))
    ) {
      invalidSnapshot()
    }
    // All native and official-imported trees store ancestors before children.
    if (parsed.rootMessageId !== undefined && message.parentId !== null) {
      const parent = message.parentId === undefined ? undefined : messages.get(message.parentId)
      if (!parent) {
        invalidSnapshot()
      }
    }
    messages.set(message.id, message)
  }
  if (parsed.rootMessageId !== undefined) {
    if (
      parsed.rootMessageId === null
        ? messages.size !== 0
        : messages.get(parsed.rootMessageId)?.parentId !== null
    ) {
      invalidSnapshot()
    }
    for (const message of messages.values()) {
      if (
        message.selectedChildId !== undefined &&
        messages.get(message.selectedChildId)?.parentId !== message.id
      ) {
        invalidSnapshot()
      }
    }
  }
  return portableSession(parsed)
}
