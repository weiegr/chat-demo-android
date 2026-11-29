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

type GatewaySettings = {
  gateways: Partial<Record<BuiltinImageProvider, ImageGateway>>
  defaultProvider: BuiltinImageProvider | null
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

const emptySettings: GatewaySettings = { gateways: {}, defaultProvider: null }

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
    return { gateways, defaultProvider: useAsDefault ? protocol : null }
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
  return { gateways, defaultProvider }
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
    const defaultProvider =
      gateway && useAsDefault
        ? provider
        : current.defaultProvider === provider
          ? null
          : current.defaultProvider
    const value = Object.values(gateways).some(Boolean)
      ? JSON.stringify({ gateways, defaultProvider })
      : null
    const mode = await saveStoredImageKey('custom', value)
    useImageGateway.setState({ gateways, defaultProvider, mode })
  })
  writes = write.catch(() => {})
  return write
}
