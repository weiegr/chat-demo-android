import { openDB } from 'idb'
import {
  MIRROR_META_PREFERENCES,
  MIRROR_META_REVISION,
  hasSessionMirror,
  readMirroredMeta,
  writeMirroredMeta,
} from './chat/mirror.js'
import { recordDiagnostic } from './diagnostics.js'
import {
  abortTransaction,
  assertPortableRevision,
  getDB,
  getPortableRevision,
  hasPersistentStorage,
  readPortableRevision,
  reportStorageError,
  markBackupChanged,
  setPortableRevision,
  type ChatDB,
  type SnapshotMeta,
} from './chat/db.js'
import type { StoredChatBackground } from './chatBackground.js'
import type { StoredLiveAvatarSet } from './liveAvatar.js'
import { normalizeLocation } from './location.js'

const snapshot32SettingKeys = {
  locale: 'chat-demo:locale',
  location: 'chat-demo:location',
  locationEnabled: 'chat-demo:location-enabled',
  allowAiLocation: 'chat-demo:allow-ai-location',
  allowVideoUpload: 'chat-demo:allow-video-upload',
  videoAudioEnabled: 'chat-demo:transcribe-video-audio',
  quickCameraShortcut: 'chat-demo:quick-camera-shortcut',
  themePreference: 'chat-demo:theme-preference',
  ttsVoice: 'chat-demo:tts-voice',
  autoReadAloud: 'chat-demo:auto-read-aloud',
  fastSystemPrompt: 'chat-demo:fast-system-prompt',
  expertSystemPrompt: 'chat-demo:expert-system-prompt',
  rpSystemPrompt: 'chat-demo:rp-system-prompt',
  legacySystemPrompt: 'chat-demo:system-prompt',
  chatMode: 'chat-demo:chat-mode',
  rpModel: 'chat-demo:rp-model',
  rpCompressionPercent: 'chat-demo:rp-compression-percent',
  thinking: 'chat-demo:thinking',
  search: 'chat-demo:search',
  siderCollapsed: 'chat-demo:sider-collapsed',
  chatParallaxEnabled: 'chat-demo:chat-parallax',
  personalCenterEnabled: 'chat-demo:personal-center-enabled',
} as const

export const PORTABLE_SETTING_KEYS = {
  ...snapshot32SettingKeys,
  darkBackgroundIntensity: 'chat-demo:dark-background-intensity',
  fontScaleFollowSystem: 'chat-demo:font-scale-follow-system',
  fontScale: 'chat-demo:font-scale',
  rpPresentation: 'chat-demo:rp-presentation',
  rpGuideHintEnabled: 'chat-demo:rp-guide-hint-enabled',
  liquidGlassEnabled: 'chat-demo:liquid-glass-enabled',
  modeHintsEnabled: 'chat-demo:mode-hints-enabled',
  autoCollapseThinking: 'chat-demo:auto-collapse-thinking',
  structuredThinking: 'chat-demo:structured-thinking',
  toolReadLinkEnabled: 'chat-demo:tool-read-link-enabled',
  toolCurrentTimeEnabled: 'chat-demo:tool-current-time-enabled',
  toolBalanceEnabled: 'chat-demo:tool-balance-enabled',
  toolAppGuideEnabled: 'chat-demo:tool-app-guide-enabled',
  toolDrawImageEnabled: 'chat-demo:tool-draw-image-enabled',
  toolImageGenerationEnabled: 'chat-demo:tool-image-generation-enabled',
  toolWritingLengthEnabled: 'chat-demo:tool-writing-length-enabled',
  toolRpCompressionEnabled: 'chat-demo:tool-rp-compression-enabled',
  toolRpBypassSearchEnabled: 'chat-demo:tool-rp-bypass-search-enabled',
  toolRenderHtmlEnabled: 'chat-demo:tool-render-html-enabled',
  autoHideProfileEditButtons: 'chat-demo:auto-hide-profile-edit-buttons',
} as const

export const PORTABLE_ACCOUNT_KEY = 'chat-demo:mock-account-profile'
export const PORTABLE_BACKGROUND_KEY = 'chat-demo:chat-background-id'
export const PORTABLE_AVATAR_KEY = 'chat-demo:live-avatar-id'
export const PORTABLE_MIGRATION_VERSION = 1

// 3.2.x rejects every preference outside this list, even inside an otherwise valid v1 ZIP.
const snapshot32Keys: ReadonlySet<string> = new Set([
  ...Object.values(snapshot32SettingKeys),
  PORTABLE_ACCOUNT_KEY,
  PORTABLE_BACKGROUND_KEY,
  PORTABLE_AVATAR_KEY,
])

export const snapshot32Preferences = (preferences: Record<string, string>) =>
  Object.fromEntries(Object.entries(preferences).filter(([key]) => snapshot32Keys.has(key)))

type SelectionKey = typeof PORTABLE_BACKGROUND_KEY | typeof PORTABLE_AVATAR_KEY
type PortableKey =
  | (typeof PORTABLE_SETTING_KEYS)[keyof typeof PORTABLE_SETTING_KEYS]
  | typeof PORTABLE_ACCOUNT_KEY
  | SelectionKey

const keys = PORTABLE_SETTING_KEYS
const booleanValue = (value: string) => value === 'true' || value === 'false'
const anyString = () => true
const oneOf =
  (...options: string[]) =>
  (value: string) =>
    options.includes(value)
const selectionValue = (value: string) => value.length > 0 && value.length <= 256

const isRecord = (value: unknown): value is Record<string, unknown> =>
  value !== null && typeof value === 'object' && !Array.isArray(value)

const accountFields = {
  email: (value: unknown) => typeof value === 'string',
  nickname: (value: unknown) => typeof value === 'string',
  useNicknameInReply: (value: unknown) => typeof value === 'boolean',
  avatarDataUrl: (value: unknown) =>
    value === null || (typeof value === 'string' && value.startsWith('data:image/')),
  coverDataUrl: (value: unknown) =>
    value === null || (typeof value === 'string' && value.startsWith('data:image/')),
}

const validators: Record<PortableKey, (value: string) => boolean> = {
  [keys.locale]: oneOf('zh-CN', 'en-US'),
  [keys.location]: (value) => {
    const location: unknown = JSON.parse(value)
    return (
      isRecord(location) &&
      Object.keys(location).every(
        (key) => key === 'region' || key === 'province' || key === 'city'
      ) &&
      normalizeLocation(location) !== null
    )
  },
  [keys.locationEnabled]: booleanValue,
  [keys.allowAiLocation]: booleanValue,
  [keys.allowVideoUpload]: booleanValue,
  [keys.videoAudioEnabled]: booleanValue,
  [keys.quickCameraShortcut]: oneOf('on', 'when-occupied', 'off'),
  [keys.themePreference]: oneOf('light', 'dark', 'system'),
  [keys.darkBackgroundIntensity]: oneOf('soft', 'balanced', 'deep', 'oled'),
  [keys.ttsVoice]: oneOf('stella', 'tide'),
  [keys.autoReadAloud]: booleanValue,
  [keys.fastSystemPrompt]: anyString,
  [keys.expertSystemPrompt]: anyString,
  [keys.rpSystemPrompt]: anyString,
  [keys.legacySystemPrompt]: anyString,
  [keys.chatMode]: oneOf('fast', 'expert', 'rp'),
  [keys.rpCompressionPercent]: (value) => /^(?:[1-8]\d|9[0-5])$/.test(value),
  [keys.rpModel]: oneOf('deepseek-flash', 'deepseek-v4-pro'),
  [keys.rpPresentation]: oneOf('text', 'visual-novel'),
  [keys.rpGuideHintEnabled]: booleanValue,
  [keys.thinking]: booleanValue,
  [keys.search]: booleanValue,
  [keys.siderCollapsed]: booleanValue,
  [keys.chatParallaxEnabled]: booleanValue,
  [keys.fontScaleFollowSystem]: booleanValue,
  [keys.fontScale]: (value) => {
    const n = Number(value)
    return /^\d+(?:\.\d{1,2})?$/.test(value) && Number.isFinite(n) && n >= 0.7 && n <= 1.3
  },
  [keys.personalCenterEnabled]: booleanValue,
  [keys.liquidGlassEnabled]: booleanValue,
  [keys.modeHintsEnabled]: booleanValue,
  [keys.autoCollapseThinking]: booleanValue,
  [keys.structuredThinking]: booleanValue,
  [keys.toolReadLinkEnabled]: booleanValue,
  [keys.toolCurrentTimeEnabled]: booleanValue,
  [keys.toolBalanceEnabled]: booleanValue,
  [keys.toolAppGuideEnabled]: booleanValue,
  [keys.toolDrawImageEnabled]: booleanValue,
  [keys.toolImageGenerationEnabled]: booleanValue,
  [keys.toolWritingLengthEnabled]: booleanValue,
  [keys.toolRpCompressionEnabled]: booleanValue,
  [keys.toolRpBypassSearchEnabled]: booleanValue,
  [keys.toolRenderHtmlEnabled]: booleanValue,
  [keys.autoHideProfileEditButtons]: booleanValue,
  [PORTABLE_ACCOUNT_KEY]: (value) => {
    const profile: unknown = JSON.parse(value)
    return (
      isRecord(profile) &&
      Object.entries(profile).every(
        ([key, field]) =>
          Object.hasOwn(accountFields, key) &&
          accountFields[key as keyof typeof accountFields](field)
      )
    )
  },
  [PORTABLE_BACKGROUND_KEY]: selectionValue,
  [PORTABLE_AVATAR_KEY]: selectionValue,
}

const isPortableKey = (key: string): key is PortableKey => Object.hasOwn(validators, key)

const validPreference = (key: string, value: unknown): value is string =>
  typeof value === 'string' && isPortableKey(key) && validators[key](value)

export class UnsupportedPortablePreferenceError extends Error {}

/** Snapshot preferences are deliberately allowlisted. The credential stores are independent. */
export const parsePortablePreferences = (values: unknown): Record<string, string> => {
  if (!isRecord(values)) {
    throw new Error('Invalid snapshot preferences')
  }
  const preferences: Record<string, string> = {}
  for (const [key, value] of Object.entries(values)) {
    if (!isPortableKey(key)) {
      throw new UnsupportedPortablePreferenceError('Unsupported snapshot preference')
    }
    if (typeof value !== 'string' || !validators[key](value)) {
      throw new Error('Invalid snapshot preference')
    }
    preferences[key] = value
  }
  return preferences
}

const readLegacyPreference = (key: PortableKey): string | null => {
  try {
    return localStorage.getItem(key)
  } catch {
    return null
  }
}

let preferences: Record<string, string> | undefined

const cachePreferences = (values: Record<string, string>) => {
  preferences = values
  if (hasSessionMirror()) {
    writeMirroredMeta(MIRROR_META_PREFERENCES, JSON.stringify(values))
  }
}

export const readPortablePreference = (key: PortableKey): string | null =>
  preferences === undefined ? readLegacyPreference(key) : (preferences[key] ?? null)

const pendingWrites = new Set<Promise<unknown>>()

const trackWrite = <T>(write: Promise<T>): Promise<T> => {
  pendingWrites.add(write)
  void write.then(
    () => pendingWrites.delete(write),
    (error: unknown) => {
      pendingWrites.delete(write)
      reportStorageError('save portable data')(error)
    }
  )
  return write
}

export const waitForPortableWrites = async (): Promise<void> => {
  while (pendingWrites.size > 0) {
    await Promise.all(pendingWrites)
  }
}

const withPreference = (
  current: Record<string, string>,
  key: PortableKey,
  value: string | null
) => {
  return value === null
    ? Object.fromEntries(Object.entries(current).filter(([existing]) => existing !== key))
    : { ...current, [key]: value }
}

type MigrationMetaReader = {
  objectStore(name: 'snapshotMeta'): {
    get(key: 'portableMigration'): Promise<SnapshotMeta | undefined>
  }
}

const assertMigrated = async (tx: MigrationMetaReader) => {
  const migration = await tx.objectStore('snapshotMeta').get('portableMigration')
  if (migration?.value !== PORTABLE_MIGRATION_VERSION) {
    throw new Error('Local settings migration is incomplete')
  }
}

export const writePortablePreference = (key: PortableKey, value: string | null): Promise<void> => {
  const revision = getPortableRevision()
  return trackWrite(
    (async () => {
      if (!(await hasPersistentStorage())) {
        if (value === null) {
          localStorage.removeItem(key)
        } else {
          localStorage.setItem(key, value)
        }
        return
      }
      const mediaStore =
        key === PORTABLE_BACKGROUND_KEY
          ? 'customBackgrounds'
          : key === PORTABLE_AVATAR_KEY
            ? 'customAvatarSets'
            : undefined
      const stores = ['portablePreferences', 'snapshotMeta'] as const
      const tx = (await getDB()).transaction(
        mediaStore ? ([...stores, mediaStore] as const) : stores,
        'readwrite'
      )
      const [next] = await Promise.all([
        (async () => {
          try {
            await assertPortableRevision(tx, revision)
            await assertMigrated(tx)
            const store = tx.objectStore('portablePreferences')
            const current = (await store.get('preferences'))?.values ?? {}
            const selected =
              mediaStore && value !== null && !(await tx.objectStore(mediaStore).getKey(value))
                ? null
                : value
            const values = withPreference(current, key, selected)
            await store.put({ id: 'preferences', values })
            if ((current[key] ?? null) !== selected) {
              await markBackupChanged(tx)
            }
            return values
          } catch (error) {
            abortTransaction(tx)
            throw error
          }
        })(),
        tx.done,
      ])
      if (revision === getPortableRevision()) {
        cachePreferences(next)
      }
    })()
  )
}

type MediaStore = 'customBackgrounds' | 'customAvatarSets'
type PortableMediaChange =
  | { store: 'customBackgrounds'; record: StoredChatBackground; select: boolean }
  | { store: 'customAvatarSets'; record: StoredLiveAvatarSet; select: boolean }
  | { store: MediaStore; remove: string }

export const writePortableMedia = (change: PortableMediaChange, revision: number): Promise<void> =>
  trackWrite(
    (async () => {
      const persistent = await hasPersistentStorage()
      const database = await getDB()
      const tx = database.transaction(
        [change.store, 'portablePreferences', 'snapshotMeta'],
        'readwrite'
      )
      const key =
        change.store === 'customBackgrounds' ? PORTABLE_BACKGROUND_KEY : PORTABLE_AVATAR_KEY
      const [next] = await Promise.all([
        (async () => {
          try {
            await assertPortableRevision(tx, revision)
            if (persistent) {
              await assertMigrated(tx)
            }
            const prefs = tx.objectStore('portablePreferences')
            const current = (await prefs.get('preferences'))?.values ?? {}
            let selected: string | null | undefined
            if ('remove' in change) {
              await tx.objectStore(change.store).delete(change.remove)
              if (current[key] === change.remove) {
                selected = null
              }
            } else {
              const { record } = change
              if (change.store === 'customBackgrounds') {
                await tx.objectStore('customBackgrounds').put(change.record)
              } else {
                await tx.objectStore('customAvatarSets').put(change.record)
              }
              if (change.select) {
                selected = record.id
              }
            }
            await markBackupChanged(tx)
            if (selected === undefined) {
              return undefined
            }
            const values = withPreference(current, key, selected)
            await prefs.put({ id: 'preferences', values })
            return values
          } catch (error) {
            abortTransaction(tx)
            throw error
          }
        })(),
        tx.done,
      ])
      if (next !== undefined && preferences !== undefined && revision === getPortableRevision()) {
        cachePreferences(next)
      }
    })()
  )

const readLegacyMedia = async <Store extends MediaStore>(store: Store) => {
  const name = store === 'customBackgrounds' ? 'chat-demo-backgrounds' : 'chat-demo-live-avatars'
  let absent = false
  const database = await openDB<ChatDB>(name, 1, {
    upgrade(_database, oldVersion, _newVersion, tx) {
      if (oldVersion === 0) {
        absent = true
        void tx.done.catch(() => {})
        tx.abort()
      }
    },
  }).catch((error: unknown) => {
    if (absent) {
      return null
    }
    throw error
  })
  if (!database) {
    return []
  }
  try {
    return await database.getAll(store)
  } finally {
    database.close()
  }
}

/** Before a successful migration, allow the old media to be displayed as read-only. */
export const readPortableMedia = async <Store extends MediaStore>(store: Store) => {
  const database = await getDB()
  if (await hasPersistentStorage()) {
    const migration = await database.get('snapshotMeta', 'portableMigration')
    if (migration?.value !== PORTABLE_MIGRATION_VERSION) {
      return readLegacyMedia(store)
    }
  }
  return database.getAll(store)
}

const migratePortableData = async (): Promise<void> => {
  const database = await getDB()
  if (await database.get('snapshotMeta', 'portableMigration')) {
    return
  }
  // 只在首次迁移时读取镜像。旧版 localStorage 可能仍有过时设置，不能覆盖镜像中的删除。
  const raw = readMirroredMeta(MIRROR_META_PREFERENCES)
  let mirrored: Record<string, unknown> | undefined
  if (raw) {
    try {
      const parsed: unknown = JSON.parse(raw)
      if (isRecord(parsed)) {
        mirrored = parsed
      }
    } catch {
      recordDiagnostic('mirror_error')
    }
  }
  const revision = mirrored ? Number(readMirroredMeta(MIRROR_META_REVISION)) : 0
  const values: Record<string, string> = {}
  for (const key of Object.keys(validators) as PortableKey[]) {
    const value = mirrored ? mirrored[key] : readLegacyPreference(key)
    try {
      if (validPreference(key, value)) {
        values[key] = value
      }
    } catch {
      // Preserve the old reader's default when a legacy value is malformed.
    }
  }
  const readMedia = await Promise.all([
    readLegacyMedia('customBackgrounds'),
    readLegacyMedia('customAvatarSets'),
    import('./chatBackground.js'),
    import('./liveAvatar.js'),
  ])
  const tx = database.transaction(
    ['portablePreferences', 'customBackgrounds', 'customAvatarSets', 'snapshotMeta'],
    'readwrite'
  )
  await Promise.all([
    (async () => {
      try {
        const meta = tx.objectStore('snapshotMeta')
        if (await meta.get('portableMigration')) {
          return
        }
        const [backgroundData, avatarData, backgroundsModule, avatarsModule] = readMedia
        const backgrounds = backgroundData.filter(backgroundsModule.isValidStoredChatBackground)
        const avatars = avatarData.filter(avatarsModule.isValidStoredLiveAvatarSet)
        for (const record of backgrounds) {
          await tx.objectStore('customBackgrounds').add(record)
        }
        for (const record of avatars) {
          await tx.objectStore('customAvatarSets').add(record)
        }
        const backgroundSelection = values[PORTABLE_BACKGROUND_KEY]?.trim()
        const avatarSelection = values[PORTABLE_AVATAR_KEY]?.trim()
        const validSelections = withPreference(
          withPreference(
            values,
            PORTABLE_BACKGROUND_KEY,
            backgrounds.some(({ id }) => id === backgroundSelection) ? backgroundSelection : null
          ),
          PORTABLE_AVATAR_KEY,
          avatars.some(({ id }) => id === avatarSelection) ? avatarSelection : null
        )
        await tx
          .objectStore('portablePreferences')
          .add({ id: 'preferences', values: validSelections })
        if (Number.isSafeInteger(revision) && revision > 0 && !(await meta.get('revision'))) {
          await meta.add({ id: 'revision', value: revision })
        }
        await meta.add({ id: 'portableMigration', value: PORTABLE_MIGRATION_VERSION })
      } catch (error) {
        abortTransaction(tx)
        throw error
      }
    })(),
    tx.done,
  ])
}

/** 启动只取当前背景；恢复快照时，从同一事务重建设置及全部媒体缓存。 */
export const refreshPortableData = async (
  scope: 'startup' | 'restore' = 'restore'
): Promise<void> => {
  const [settings, account, backgrounds, avatars] = await Promise.all([
    import('./settings.js'),
    import('./account.js'),
    import('./chatBackground.js'),
    import('./liveAvatar.js'),
  ])
  const tx = (await getDB()).transaction([
    'portablePreferences',
    'customBackgrounds',
    'customAvatarSets',
    'snapshotMeta',
  ])
  const storedPreferences = tx.objectStore('portablePreferences').get('preferences')
  const backgroundStore = tx.objectStore('customBackgrounds')
  const loadCatalogs = scope === 'restore'
  const [stored, backgroundRecords, avatarRecords, revision] = await Promise.all([
    storedPreferences,
    loadCatalogs
      ? backgroundStore.getAll()
      : storedPreferences.then((record) => {
          const selectedId = record?.values[PORTABLE_BACKGROUND_KEY]?.trim()
          return selectedId ? backgroundStore.getAll(selectedId) : []
        }),
    loadCatalogs ? tx.objectStore('customAvatarSets').getAll() : undefined,
    readPortableRevision(tx),
    tx.done,
  ])
  cachePreferences(stored?.values ?? {})
  setPortableRevision(revision)
  settings.refreshPortableSettings()
  account.refreshPortableAccount()
  backgrounds.refreshChatBackgrounds(backgroundRecords, { catalogLoaded: loadCatalogs })
  avatars.refreshLiveAvatars(avatarRecords)
}

export const initPortableData = async (): Promise<void> => {
  if (await hasPersistentStorage()) {
    await migratePortableData()
    await refreshPortableData('startup')
  }
}
