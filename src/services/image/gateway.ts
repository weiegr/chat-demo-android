import { create } from 'zustand'
import { loadStoredImageKey, saveStoredImageKey, type ApiKeyStorageMode } from '../apiKeyStorage.js'
import {
  BUILTIN_IMAGE_PROVIDERS,
  MAX_IMAGE_MODEL_ID_LENGTH,
  type BuiltinImageProvider,
} from './models.js'

export type ImageGateway = {
  baseUrl: string
  modelIds: string[]
  apiKey: string | null
}

export type ImageConnectionMode = 'official' | 'gateway'

type GatewaySettings = {
  gateways: Partial<Record<BuiltinImageProvider, ImageGateway>>
  defaultProvider: BuiltinImageProvider | null
  /** 缺省时按是否已保存网关推导，兼容旧数据。 */
  modes: Partial<Record<BuiltinImageProvider, ImageConnectionMode>>
}

export const normalizeImageGatewayUrl = (value: string): string | undefined => {
  const input = value.trim()
  const authority = /^https?:\/\/([^/]+)/i.exec(input)?.[1]
  if (!authority || authority.includes('@') || /[\s\\?#]/u.test(input)) {
    return
  }
  try {
    const url = new URL(input)
    if (
      url.username ||
      url.password ||
      (url.protocol === 'http:' && !['127.0.0.1', 'localhost', '[::1]'].includes(url.hostname))
    ) {
      return
    }
    return url.origin + url.pathname.replace(/\/+$/, '')
  } catch {
    return
  }
}

export const imageGatewayModelId = (value: string) => {
  const id = value.trim()
  return id && id.length <= MAX_IMAGE_MODEL_ID_LENGTH && !/[\s`<>]/u.test(id) ? id : undefined
}

const validateModelIds = (values: unknown[]): string[] | undefined => {
  const result = new Set<string>()
  for (const value of values) {
    const id = typeof value === 'string' ? imageGatewayModelId(value) : undefined
    if (!id) {
      return
    }
    result.add(id)
  }
  return result.size ? [...result] : undefined
}

export const parseImageGatewayModelIds = (text: string) =>
  validateModelIds(
    text
      .split(/[,，]/u)
      .map((part) => part.trim())
      .filter(Boolean)
  )

const emptySettings: GatewaySettings = { gateways: {}, defaultProvider: null, modes: {} }

const readGateway = (value: unknown): ImageGateway => {
  const record = value as Partial<ImageGateway> & { id?: unknown }
  const url =
    typeof record?.baseUrl === 'string' ? normalizeImageGatewayUrl(record.baseUrl) : undefined
  const modelIds = validateModelIds(
    Array.isArray(record?.modelIds) ? record.modelIds : [record?.id]
  )
  if (!url || !modelIds || (record.apiKey !== null && typeof record.apiKey !== 'string')) {
    throw new Error('Invalid image gateway settings')
  }
  return { baseUrl: url, modelIds, apiKey: record.apiKey }
}

const readModes = (value: unknown): GatewaySettings['modes'] => {
  const modes: GatewaySettings['modes'] = {}
  if (value === undefined || value === null) {
    return modes
  }
  if (typeof value !== 'object') {
    throw new Error('Invalid image gateway settings')
  }
  for (const provider of BUILTIN_IMAGE_PROVIDERS) {
    const mode = (value as Record<string, unknown>)[provider]
    if (mode === undefined) {
      continue
    }
    if (mode !== 'official' && mode !== 'gateway') {
      throw new Error('Invalid image gateway settings')
    }
    modes[provider] = mode
  }
  return modes
}

const readSettings = (value: string | null): GatewaySettings => {
  if (value === null) {
    return emptySettings
  }
  const record = JSON.parse(value) as Partial<GatewaySettings> & {
    protocol?: BuiltinImageProvider
    useAsDefault?: boolean
  }
  const gateways: GatewaySettings['gateways'] = {}
  if (!record.gateways) {
    const { protocol, useAsDefault } = record
    if (
      !protocol ||
      !BUILTIN_IMAGE_PROVIDERS.includes(protocol) ||
      typeof useAsDefault !== 'boolean'
    ) {
      throw new Error('Invalid image gateway settings')
    }
    gateways[protocol] = readGateway(record)
    return { gateways, defaultProvider: useAsDefault ? protocol : null, modes: {} }
  }
  for (const provider of BUILTIN_IMAGE_PROVIDERS) {
    const gateway = record.gateways[provider]
    if (gateway !== undefined) {
      gateways[provider] = readGateway(gateway)
    }
  }
  const { defaultProvider } = record
  if (
    defaultProvider !== null &&
    (!defaultProvider ||
      !BUILTIN_IMAGE_PROVIDERS.includes(defaultProvider) ||
      !gateways[defaultProvider])
  ) {
    throw new Error('Invalid default image gateway')
  }
  return { gateways, defaultProvider, modes: readModes(record.modes) }
}

/** 未显式保存过连接方式时，按「是否已保存网关」推导，兼容旧版本数据。 */
export const imageGatewayMode = (
  provider: BuiltinImageProvider,
  settings: {
    gateways: Partial<Record<BuiltinImageProvider, ImageGateway>>
    modes: Partial<Record<BuiltinImageProvider, ImageConnectionMode>>
  }
): ImageConnectionMode =>
  settings.modes[provider] ?? (settings.gateways[provider] ? 'gateway' : 'official')

export const resolveActiveGateways = (settings: GatewaySettings) => {
  const providers = BUILTIN_IMAGE_PROVIDERS.filter(
    (provider) => settings.gateways[provider] && imageGatewayMode(provider, settings) === 'gateway'
  )
  const { defaultProvider } = settings
  // 唯一启用的网关可直接使用，多个网关才需要指定默认值。
  const preferred =
    defaultProvider && providers.includes(defaultProvider)
      ? defaultProvider
      : providers.length === 1
        ? providers[0]
        : null
  return { providers, preferred }
}

/** 只记录与推导值不同的连接方式，避免把界面状态写进网关配置。 */
const serializeSettings = (settings: GatewaySettings): string | null => {
  const modes: GatewaySettings['modes'] = {}
  for (const provider of BUILTIN_IMAGE_PROVIDERS) {
    const mode = settings.modes[provider]
    const fallback = settings.gateways[provider] ? 'gateway' : 'official'
    if (mode && mode !== fallback) {
      modes[provider] = mode
    }
  }
  if (
    !Object.values(settings.gateways).some(Boolean) &&
    settings.defaultProvider === null &&
    !Object.values(modes).some(Boolean)
  ) {
    return null
  }
  return JSON.stringify({
    gateways: settings.gateways,
    defaultProvider: settings.defaultProvider,
    modes,
  })
}

type GatewayState = GatewaySettings & { mode: ApiKeyStorageMode | 'loading' | 'error' }
export const useImageGateway = create<GatewayState>(() => ({ ...emptySettings, mode: 'loading' }))

let initialization: Promise<void> | undefined
let writes = Promise.resolve()

export const initializeImageGateway = () =>
  (initialization ??= loadStoredImageKey('custom')
    .then(({ apiKey, mode }) => useImageGateway.setState({ ...readSettings(apiKey), mode }))
    .catch(() => useImageGateway.setState({ ...emptySettings, mode: 'error' })))

export const setImageGateway = (
  provider: BuiltinImageProvider,
  gateway: ImageGateway | null,
  useAsDefault: boolean
) => {
  const write = writes.then(async () => {
    await initializeImageGateway()
    const current = useImageGateway.getState()
    const gateways = { ...current.gateways, [provider]: gateway ?? undefined }
    const modes = { ...current.modes }
    // 保存即启用、清除即停用，都回到由配置推导的默认连接方式。
    modes[provider] = undefined
    const defaultProvider =
      gateway && useAsDefault
        ? provider
        : current.defaultProvider === provider
          ? null
          : current.defaultProvider
    const next = { gateways, defaultProvider, modes }
    const mode = await saveStoredImageKey('custom', serializeSettings(next))
    useImageGateway.setState({ ...next, mode })
  })
  writes = write.catch(() => {})
  return write
}

/** 只切换连接方式，保留该提供商的官方 Key 与网关配置。 */
export const setImageGatewayMode = (
  provider: BuiltinImageProvider,
  connection: ImageConnectionMode
) => {
  const write = writes.then(async () => {
    await initializeImageGateway()
    const current = useImageGateway.getState()
    const modes = { ...current.modes }
    const fallback = current.gateways[provider] ? 'gateway' : 'official'
    if (connection === fallback) {
      modes[provider] = undefined
    } else {
      modes[provider] = connection
    }
    const next = { gateways: current.gateways, defaultProvider: current.defaultProvider, modes }
    const mode = await saveStoredImageKey('custom', serializeSettings(next))
    useImageGateway.setState({ ...next, mode })
  })
  writes = write.catch(() => {})
  return write
}
