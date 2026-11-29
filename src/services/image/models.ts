export const BUILTIN_IMAGE_PROVIDERS = ['ark', 'qwen', 'openai', 'agnes'] as const
export const IMAGE_PROVIDERS = [...BUILTIN_IMAGE_PROVIDERS, 'custom'] as const
export type BuiltinImageProvider = (typeof BUILTIN_IMAGE_PROVIDERS)[number]
export type ImageProvider = (typeof IMAGE_PROVIDERS)[number]

export const IMAGE_PROVIDER_LABELS = {
  ark: 'imageProviderArk',
  qwen: 'imageProviderQwen',
  openai: 'imageProviderOpenAI',
  agnes: 'imageProviderAgnes',
  custom: 'imageProviderCustom',
} as const satisfies Record<ImageProvider, string>

// The first model for each provider is its default. Provider order is the automatic fallback.
export const IMAGE_MODELS = {
  ark: ['doubao-seedream-5-0-flash-260915', 'doubao-seedream-5-5-261028'],
  qwen: ['qwen-image-3.0', 'qwen-image-3.0-pro'],
  openai: ['gpt-image-2.6-flare', 'gpt-image-2.6-sunburst'],
  agnes: ['agnes-image-2.5-flash'],
} as const satisfies Record<BuiltinImageProvider, readonly string[]>

export type BuiltinImageModel = { provider: BuiltinImageProvider; id: string }
export type ImageGatewayTarget = { baseUrl: string; id: string }
export type CustomImageModel = ImageGatewayTarget & {
  provider: 'custom'
  protocol: BuiltinImageProvider
}
export type ImageModel = BuiltinImageModel | CustomImageModel
export const MAX_IMAGE_MODEL_ID_LENGTH = 256
export const MAX_IMAGE_REFERENCES = 3
export const IMAGE_MIME_TYPES = ['image/png', 'image/jpeg', 'image/webp'] as const
export type ImageMime = (typeof IMAGE_MIME_TYPES)[number]
export const imageExtension = (mime: ImageMime) => (mime === 'image/jpeg' ? 'jpg' : mime.slice(6))

export const isImageProvider = (value: unknown): value is ImageProvider =>
  IMAGE_PROVIDERS.some((provider) => provider === value)

export const findImageModel = (value: string): BuiltinImageModel | undefined => {
  const id = value.toLowerCase()
  const provider = BUILTIN_IMAGE_PROVIDERS.find((item) =>
    IMAGE_MODELS[item].some((model) => model === id)
  )
  return provider ? { provider, id } : undefined
}

type AgnesHost = { connectImageGeneration?: (requestId: string) => void }

export const getAgnesHost = () => {
  const host = (globalThis as typeof globalThis & { AndroidHost?: AgnesHost }).AndroidHost
  return typeof host?.connectImageGeneration === 'function'
    ? host.connectImageGeneration.bind(host)
    : undefined
}

export const availableImageProviders = (): readonly BuiltinImageProvider[] =>
  getAgnesHost()
    ? BUILTIN_IMAGE_PROVIDERS
    : BUILTIN_IMAGE_PROVIDERS.filter((provider) => provider !== 'agnes')
