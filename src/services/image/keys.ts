import { create } from 'zustand'
import { loadStoredImageKey, saveStoredImageKey, type ApiKeyStorageMode } from '../apiKeyStorage.js'
import { availableImageProviders, type BuiltinImageProvider } from './models.js'

type ImageCredential = {
  apiKey: string | null
  mode: ApiKeyStorageMode | 'loading' | 'error'
}

const loading: ImageCredential = { apiKey: null, mode: 'loading' }

export const useImageKeys = create<Record<BuiltinImageProvider, ImageCredential>>(() => ({
  ark: loading,
  qwen: loading,
  openai: loading,
  agnes: loading,
}))

let initialization: Promise<void> | undefined
let writes = Promise.resolve()

export const initializeImageKeys = () =>
  (initialization ??= Promise.all(
    availableImageProviders().map(async (provider) => {
      const value = await loadStoredImageKey(provider).catch(
        (): ImageCredential => ({ apiKey: null, mode: 'error' })
      )
      useImageKeys.setState({ [provider]: value })
    })
  ).then(() => {}))

export const setImageKey = (provider: BuiltinImageProvider, apiKey: string | null) => {
  const write = writes.then(async () => {
    await initializeImageKeys()
    const mode = await saveStoredImageKey(provider, apiKey)
    useImageKeys.setState({ [provider]: { apiKey, mode } })
  })
  writes = write.catch(() => {})
  return write
}

export const configuredImageKeys = () => {
  const keys = useImageKeys.getState()
  return availableImageProviders().flatMap((provider) => {
    const { apiKey } = keys[provider]
    return apiKey ? [{ provider, apiKey }] : []
  })
}
