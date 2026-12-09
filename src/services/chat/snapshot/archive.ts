import type { StoredChatBackground } from '../../chatBackground.js'
import {
  LIVE_AVATAR_STATES,
  type LiveAvatarState,
  type StoredLiveAvatarSet,
} from '../../liveAvatar.js'
import {
  parsePortablePreferences,
  snapshot32Preferences,
  UnsupportedPortablePreferenceError,
} from '../../portableData.js'
import type { StoredFile } from '../db.js'
import { fail } from '../history/errors.js'
import {
  ArchiveError,
  isZipFile,
  readArchive,
  readEntry,
  type ArchiveEntry,
} from '../history/zipReader.js'
import type { ArchiveWriteEntry } from '../history/zipWriter.js'
import type { MemoryProfile, MemorySource } from '../memoryModel.js'
import type { Session } from '../types.js'
import {
  count,
  id,
  invalidSnapshot,
  object,
  oneOf,
  portableProfile,
  portableSession,
  readSnapshotProfile,
  readSnapshotSession,
  readSnapshotSource,
  shape,
  snapshot32Session,
  string,
  unsupportedSnapshotData,
} from './schema.js'

export const SNAPSHOT_MANIFEST_PATH = 'abyss_snapshot.json'
const FOOTER_PATH = 'abyss_snapshot_end.json'
const FORMAT = 'abyss-snapshot'
const VERSION = 1

export type SnapshotExportMode = 'full' | 'compatible32'

export type SnapshotRecord =
  | { kind: 'preferences'; values: Record<string, string> }
  | { kind: 'session'; session: Session }
  | { kind: 'file'; file: StoredFile }
  | { kind: 'profile'; profile: MemoryProfile }
  | { kind: 'source'; source: MemorySource }
  | { kind: 'background'; background: StoredChatBackground }
  | { kind: 'avatar'; avatar: StoredLiveAvatarSet }

type BlobInfo = { size: number; type: string }

const jsonEntry = (name: string, value: unknown): ArchiveWriteEntry => ({
  name,
  blob: new Blob([JSON.stringify(value)], { type: 'application/json' }),
})

export const snapshotManifest = (date: Date): ArchiveWriteEntry =>
  jsonEntry(SNAPSHOT_MANIFEST_PATH, {
    format: FORMAT,
    version: VERSION,
    createdAt: date.toISOString(),
  })

export const snapshotFooter = (recordCount: number): ArchiveWriteEntry =>
  jsonEntry(FOOTER_PATH, { recordCount })

const recordPath = (index: number) => `records/${index}`

/** Each media item stays binary and retains its original size and MIME type. */
export const snapshotRecordEntries = (
  record: SnapshotRecord,
  index: number,
  mode: SnapshotExportMode = 'full'
): ArchiveWriteEntry[] => {
  const path = recordPath(index)
  const files: ArchiveWriteEntry[] = []
  const addBlob = (name: string, blob: Blob): BlobInfo => {
    files.push({ name: `${path}/${name}`, blob })
    return { size: blob.size, type: blob.type }
  }
  let value
  switch (record.kind) {
    case 'session':
      value = {
        session:
          mode === 'compatible32'
            ? snapshot32Session(record.session)
            : portableSession(record.session),
      }
      break
    case 'file':
      value = { id: record.file.id, data: addBlob('data', record.file.blob) }
      break
    case 'profile':
      value = { profile: portableProfile(record.profile) }
      break
    case 'background': {
      const { id, createdAt, imageBlob, thumbBlob } = record.background
      value = {
        id,
        createdAt,
        image: addBlob('image', imageBlob),
        thumb: addBlob('thumb', thumbBlob),
      }
      break
    }
    case 'avatar': {
      const { id, name, createdAt, images, thumbs } = record.avatar
      value = {
        id,
        name,
        createdAt,
        images: Object.fromEntries(
          LIVE_AVATAR_STATES.map((state) => [state, addBlob(`image-${state}`, images[state])])
        ),
        thumbs: Object.fromEntries(
          LIVE_AVATAR_STATES.map((state) => [state, addBlob(`thumb-${state}`, thumbs[state])])
        ),
      }
      break
    }
    case 'preferences': {
      const values = readPreferences(record.values)
      value = { values: mode === 'compatible32' ? snapshot32Preferences(values) : values }
      break
    }
    case 'source':
      value = { source: record.source }
      break
  }
  return [jsonEntry(`${path}.json`, { kind: record.kind, ...value }), ...files]
}

const readJson = async (entry: ArchiveEntry): Promise<unknown> => {
  const decoder = new TextDecoder('utf-8', { fatal: true })
  let text = ''
  try {
    for await (const bytes of entry.stream) {
      text += decoder.decode(bytes, { stream: true })
    }
    return JSON.parse(text + decoder.decode())
  } catch (error) {
    if (error instanceof SyntaxError || error instanceof TypeError) {
      return invalidSnapshot()
    }
    throw error
  }
}

const readPreferences = (value: unknown): Record<string, string> => {
  try {
    return parsePortablePreferences(value)
  } catch (error) {
    if (error instanceof UnsupportedPortablePreferenceError) {
      return unsupportedSnapshotData()
    }
    return invalidSnapshot()
  }
}

const timestamp = (value: unknown): number =>
  typeof value === 'number' && Number.isFinite(value) ? value : invalidSnapshot()

const blobInfo = shape({
  size: count,
  type: (value) => /^[\x20-\x7e]*$/.test(string(value)) || invalidSnapshot(),
})
const avatarImages = shape(Object.fromEntries(LIVE_AVATAR_STATES.map((state) => [state, blobInfo])))
type ReadBlob = (suffix: string, info: unknown) => Promise<Blob>

const readImages = async (type: 'image' | 'thumb', value: unknown, readBlob: ReadBlob) => {
  const descriptors = avatarImages(value)
  const images = {} as Record<LiveAvatarState, Blob>
  for (const state of LIVE_AVATAR_STATES) {
    images[state] = await readBlob(`${type}-${state}`, descriptors[state])
  }
  return images
}

const readRecord = async (value: unknown, readBlob: ReadBlob): Promise<SnapshotRecord> => {
  const { kind, ...fields } = object(value)
  switch (kind) {
    case 'preferences':
      return { kind, values: readPreferences(shape({ values: object })(fields).values) }
    case 'session':
      return { kind, session: readSnapshotSession(shape({ session: object })(fields).session) }
    case 'file':
      shape({ id, data: blobInfo })(fields)
      return { kind, file: { id: id(fields.id), blob: await readBlob('data', fields.data) } }
    case 'profile':
      return { kind, profile: readSnapshotProfile(shape({ profile: object })(fields).profile) }
    case 'source':
      return { kind, source: readSnapshotSource(shape({ source: object })(fields).source) }
    case 'background':
      shape({ id, createdAt: timestamp, image: blobInfo, thumb: blobInfo })(fields)
      return {
        kind,
        background: {
          id: id(fields.id),
          createdAt: timestamp(fields.createdAt),
          imageBlob: await readBlob('image', fields.image),
          thumbBlob: await readBlob('thumb', fields.thumb),
        },
      }
    case 'avatar':
      shape({ id, createdAt: timestamp, images: object, thumbs: object }, { name: string })(fields)
      return {
        kind,
        avatar: {
          id: id(fields.id),
          name: fields.name === undefined ? undefined : string(fields.name),
          createdAt: timestamp(fields.createdAt),
          images: await readImages('image', fields.images, readBlob),
          thumbs: await readImages('thumb', fields.thumbs, readBlob),
        },
      }
    default:
      return typeof kind === 'string' ? unsupportedSnapshotData() : invalidSnapshot()
  }
}

const recordIdentity = (record: SnapshotRecord): string => {
  switch (record.kind) {
    case 'preferences':
    case 'profile':
      return record.kind
    case 'session':
      return `session:${record.session.id}`
    case 'file':
      return `file:${record.file.id}`
    case 'source':
      return `source:${record.source.id}`
    case 'background':
      return `background:${record.background.id}`
    case 'avatar':
      return `avatar:${record.avatar.id}`
  }
}

/** Consume and verify every ZIP entry before a caller can commit the staged snapshot. */
export async function* readSnapshot(
  file: File,
  onRead?: (bytesRead: number) => void
): AsyncGenerator<SnapshotRecord> {
  if (!(await isZipFile(file))) {
    fail('snapshotWrongFormat')
  }
  const entries = readArchive(file, onRead)
  const seen = new Set<string>()
  let expandedBytes = 0
  const nextEntry = async () => {
    const next = await entries.next()
    if (next.done) {
      return undefined
    }
    expandedBytes += next.value.size
    // Native snapshots use STORE. Even if repacked with deflate, do not expand beyond the ZIP size.
    if (expandedBytes > file.size) {
      return invalidSnapshot()
    }
    return next.value
  }
  try {
    const first = await nextEntry()
    if (first?.path !== SNAPSHOT_MANIFEST_PATH) {
      return fail('snapshotWrongFormat')
    }
    const manifest = object(await readJson(first))
    if (manifest.format !== FORMAT) {
      fail('snapshotWrongFormat')
    }
    if (manifest.version !== VERSION) {
      fail('snapshotUnsupportedVersion')
    }
    shape({ format: oneOf(FORMAT), version: count, createdAt: string })(manifest)

    for (let index = 0; ; index++) {
      const entry = (await nextEntry()) ?? invalidSnapshot()
      if (entry.path === FOOTER_PATH) {
        const footer = shape({ recordCount: count })(await readJson(entry))
        if (footer.recordCount !== index || !seen.has('preferences') || (await nextEntry())) {
          invalidSnapshot()
        }
        return
      }
      const path = recordPath(index)
      if (entry.path !== `${path}.json`) {
        invalidSnapshot()
      }
      const record = await readRecord(await readJson(entry), async (suffix, info) => {
        const { size, type } = blobInfo(info) as BlobInfo
        const media = (await nextEntry()) ?? invalidSnapshot()
        if (media.path !== `${path}/${suffix}` || media.size !== size) {
          invalidSnapshot()
        }
        return (await readEntry(media)).slice(0, size, type)
      })
      const key = recordIdentity(record)
      if (seen.has(key)) {
        invalidSnapshot()
      }
      seen.add(key)
      yield record
    }
  } catch (error) {
    if (error instanceof ArchiveError) {
      invalidSnapshot()
    }
    throw error
  } finally {
    await entries.return(undefined)
  }
}
