import { openDB, type DBSchema, type IDBPDatabase } from 'idb'
import { openAndroidMessagePort } from './androidMessagePort.js'
import type { ImageProvider } from './image/models.js'

const LEGACY_API_KEY = 'chat-demo:api-key'
const KEY_RECORD = 'apiKey'

type EncryptedKey = { key: CryptoKey; iv: Uint8Array<ArrayBuffer>; ciphertext: ArrayBuffer }
export type ApiKeyStorageMode = 'ready' | 'temporary'
type CredentialRecord = typeof KEY_RECORD | `imageKey:${ImageProvider}`

interface CredentialsDB extends DBSchema {
  credentials: { key: CredentialRecord; value: EncryptedKey | null }
}

interface AndroidApiKeyHost {
  connectApiKeyStorage(requestId: string): void
}

const getAndroidHost = () => {
  const host = (window as Window & { AndroidHost?: AndroidApiKeyHost }).AndroidHost
  return typeof host?.connectApiKeyStorage === 'function' ? host : undefined
}

const requestAndroidStorage = async (
  host: AndroidApiKeyHost,
  operation: 'load' | 'save',
  apiKey: string | null,
  provider?: ImageProvider
): Promise<string | null> => {
  const port = await openAndroidMessagePort(
    host.connectApiKeyStorage.bind(host),
    'chat-demo:api-key-storage'
  )
  return new Promise((resolve, reject) => {
    const cleanup = () => {
      window.clearTimeout(timeout)
      port.close()
    }

    const fail = () => {
      cleanup()
      reject(new Error('Android API key storage request failed'))
    }

    const timeout = window.setTimeout(fail, 10_000)
    port.onmessage = ({ data }) => {
      try {
        const response = JSON.parse(data) as { ok: boolean; apiKey?: string | null }
        if (response.ok && (response.apiKey === null || typeof response.apiKey === 'string')) {
          cleanup()
          resolve(response.apiKey)
        } else {
          fail()
        }
      } catch {
        fail()
      }
    }
    port.onmessageerror = fail
    try {
      port.postMessage(JSON.stringify({ operation, apiKey, provider }))
    } catch {
      fail()
    }
  })
}

let browserDB: Promise<IDBPDatabase<CredentialsDB> | null> | undefined

const getBrowserDB = async () => {
  if (!globalThis.crypto?.subtle || typeof indexedDB === 'undefined') {
    return null
  }
  try {
    return await (browserDB ??= openDB<CredentialsDB>('chat-demo-credentials', 1, {
      upgrade(db) {
        db.createObjectStore('credentials')
      },
    }))
  } catch (error) {
    browserDB = undefined
    if (
      error instanceof DOMException &&
      ['SecurityError', 'InvalidStateError'].includes(error.name)
    ) {
      return null
    }
    throw error
  }
}

const encrypt = async (apiKey: string): Promise<EncryptedKey> => {
  const key = await crypto.subtle.generateKey({ name: 'AES-GCM', length: 256 }, false, [
    'encrypt',
    'decrypt',
  ])
  const iv = crypto.getRandomValues(new Uint8Array(12))
  const ciphertext = await crypto.subtle.encrypt(
    { name: 'AES-GCM', iv },
    key,
    new TextEncoder().encode(apiKey)
  )
  return { key, iv, ciphertext }
}

const loadBrowserKey = async (
  db: IDBPDatabase<CredentialsDB>,
  slot: CredentialRecord,
  legacyKey: string | null = null
) => {
  let record = await db.get('credentials', slot)
  if (record === undefined && legacyKey) {
    const encrypted = await encrypt(legacyKey)
    try {
      await db.add('credentials', encrypted, slot)
      return legacyKey
    } catch (error) {
      // Another tab may have migrated, replaced or cleared the setting in the meantime.
      if (!(error instanceof DOMException && error.name === 'ConstraintError')) {
        throw error
      }
      record = await db.get('credentials', slot)
    }
  }
  if (!record) {
    return null
  }
  const { key, iv, ciphertext } = record
  const plaintext = await crypto.subtle.decrypt({ name: 'AES-GCM', iv }, key, ciphertext)
  return new TextDecoder().decode(plaintext)
}

const readLegacyKey = () => {
  try {
    return localStorage.getItem(LEGACY_API_KEY)
  } catch {
    return null
  }
}

const removeLegacyKey = () => {
  if (readLegacyKey() !== null) {
    localStorage.removeItem(LEGACY_API_KEY)
  }
}

export const loadStoredApiKey = async (): Promise<{
  apiKey: string | null
  apiKeyStorageMode: ApiKeyStorageMode
}> => {
  const legacyKey = readLegacyKey() || null
  const host = getAndroidHost()
  if (host) {
    const apiKey = await requestAndroidStorage(host, 'load', legacyKey)
    removeLegacyKey()
    return { apiKey, apiKeyStorageMode: 'ready' }
  }

  const db = await getBrowserDB()
  const apiKey = db ? await loadBrowserKey(db, KEY_RECORD, legacyKey) : legacyKey
  removeLegacyKey()
  return { apiKey, apiKeyStorageMode: db ? 'ready' : 'temporary' }
}

export const saveStoredApiKey = async (apiKey: string | null): Promise<ApiKeyStorageMode> => {
  const host = getAndroidHost()
  if (host) {
    await requestAndroidStorage(host, 'save', apiKey)
    removeLegacyKey()
    return 'ready'
  }

  const db = await getBrowserDB()
  if (db) {
    // Keep an explicit empty record so delayed migrations from other tabs cannot restore a key.
    await db.put('credentials', apiKey === null ? null : await encrypt(apiKey), KEY_RECORD)
  }
  removeLegacyKey()
  return db ? 'ready' : 'temporary'
}

export const loadStoredImageKey = async (provider: ImageProvider) => {
  const host = getAndroidHost()
  if (host) {
    return {
      apiKey: await requestAndroidStorage(host, 'load', null, provider),
      mode: 'ready' as const,
    }
  }
  const db = await getBrowserDB()
  return {
    apiKey: db ? await loadBrowserKey(db, `imageKey:${provider}`) : null,
    mode: db ? ('ready' as const) : ('temporary' as const),
  }
}

export const saveStoredImageKey = async (
  provider: ImageProvider,
  apiKey: string | null
): Promise<ApiKeyStorageMode> => {
  const host = getAndroidHost()
  if (host) {
    await requestAndroidStorage(host, 'save', apiKey, provider)
    return 'ready'
  }
  const db = await getBrowserDB()
  if (db) {
    await db.put('credentials', apiKey === null ? null : await encrypt(apiKey), `imageKey:${provider}`)
  }
  return db ? 'ready' : 'temporary'
}
