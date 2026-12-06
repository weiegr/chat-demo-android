import { create } from 'zustand'
import type { TranslationMessage } from '../../i18n/index.js'
import {
  clearAttachmentImagePreviews,
  createAttachmentImagePreview,
  type AttachmentImagePreview,
} from '../../utils/attachmentImagePreview.js'
import { createId } from '../../utils/id.js'
import { isOcrSupportedAttachment } from '../api/ocr.js'
import {
  cancelUpload,
  isImage,
  resolveMimeType,
  uploadAttachment,
  useUploads,
  validateFiles,
  type UploadTask,
} from '../attachments.js'
import type { PreparedAudio } from '../audio/analyze.js'
import { getAudioMimeType } from '../audio/format.js'
import { canUploadVideo, type ChatMode } from '../settings.js'
import { releaseVideoAudioSelection } from '../video/audio.js'
import { canInlineTextAttachment } from './inlineFiles.js'
import type { FileAttachment, VideoAttachment } from './types.js'

export type DraftAttachment = {
  /** 本地标识，也是 IndexedDB 原件与上传任务的 key */
  id: string
  file: File
  isImage: boolean
  preview: AttachmentImagePreview | null
  audio?: { spectrogramId: string; result?: PreparedAudio }
}

export type DraftVideo = VideoAttachment & { file: File; audioSelectionId?: string }
export type DraftVideoTranscript = { videoId: string; text: string }

type Draft = { text: string; attachments: DraftAttachment[]; video?: DraftVideo }

export const EMPTY_DRAFT: Draft = { text: '', attachments: [] }

/** 草稿只保存在本次页面的内存中，独立于会话详情缓存；null 是新对话的草稿。 */
export const useDrafts = create<{ drafts: Map<string | null, Draft> }>(() => ({
  drafts: new Map(),
}))

export const getDraft = (sessionId: string | null): Draft =>
  useDrafts.getState().drafts.get(sessionId) ?? EMPTY_DRAFT

export const getEditDraftKey = (sessionId: string, messageId: string) =>
  `edit:${sessionId}:${messageId}`

const updateDraft = (sessionId: string | null, update: (draft: Draft) => Draft) =>
  useDrafts.setState((state) => {
    const draft = update(state.drafts.get(sessionId) ?? EMPTY_DRAFT)
    const drafts = new Map(state.drafts)
    if (draft.text || draft.attachments.length > 0) {
      drafts.set(sessionId, draft)
    } else {
      drafts.delete(sessionId)
    }
    return { drafts }
  })

export const setDraftText = (sessionId: string | null, text: string) =>
  updateDraft(sessionId, (draft) => ({ ...draft, text }))

/**
 * 判断草稿附件在当前模式下是否无需经 Files API 上传：
 * - 静态图片先留在本地，提交后才能区分普通看图和第三方图生图；
 * - 纯文本附件（≤8 MiB）始终本地读出正文内联；
 * - Pro 模型（无原生识图）下图片与 PDF/Office 发送时走 OCR 提取文字，同样无需预上传。
 */
export const shouldSkipDraftUpload = (
  file: Pick<FileAttachment, 'name' | 'size' | 'isImage'>,
  useOcrModel = false
): boolean => file.isImage || canInlineTextAttachment(file) || (useOcrModel && isOcrSupportedAttachment(file))

const upload = (attachment: DraftAttachment, apiKey: string) => {
  // 上传任务负责记录错误，输入框的附件卡片展示失败及重试入口。
  void uploadAttachment(
    apiKey,
    attachment.id,
    attachment.file,
    attachment.file.name,
    attachment.isImage
  ).catch(() => {})
}

const appendDraftFiles = (
  sessionId: string | null,
  files: File[],
  apiKey: string,
  {
    useOcrModel = false,
    audioAllowed = false,
    video,
  }: { useOcrModel?: boolean; audioAllowed?: boolean; video?: Omit<DraftVideo, 'frameIds'> } = {}
): { error: TranslationMessage | null; ids: string[] } => {
  if (files.length === 0) {
    return { error: null, ids: [] }
  }
  const error = validateFiles(files, getDraft(sessionId).attachments.length, audioAllowed)
  if (error) {
    return { error, ids: [] }
  }
  const added = files.map((file): DraftAttachment => {
    const audioType = audioAllowed ? getAudioMimeType(file) : undefined
    if (audioType) {
      return {
        id: createId(),
        file: file.type === audioType ? file : new File([file], file.name, { type: audioType }),
        isImage: false,
        preview: null,
        audio: { spectrogramId: createId() },
      }
    }
    const image = isImage(resolveMimeType(file))
    const id = createId()
    return {
      id,
      file,
      isImage: image,
      preview: image && !video ? createAttachmentImagePreview(id, file) : null,
    }
  })
  const ids = added.map((item) => item.id)
  updateDraft(sessionId, (draft) => ({
    ...draft,
    attachments: [...draft.attachments, ...added],
    ...(video ? { video: { ...video, frameIds: ids } } : {}),
  }))
  // 纯文本附件与 Pro 模型下的 OCR 附件发送时本地读取/识别，无需提前占用 Files API 配额。
  added.forEach((attachment) => {
    if (
      !attachment.audio &&
      (video || !shouldSkipDraftUpload(
        { name: attachment.file.name, size: attachment.file.size, isImage: attachment.isImage },
        useOcrModel
      ))
    ) {
      upload(attachment, apiKey)
    }
  })
  return { error: null, ids }
}

/** 整批校验通过后才创建预览和开始上传，返回校验错误与新增附件 ID。 */
export const addDraftFilesWithIds = (
  sessionId: string | null,
  files: File[],
  apiKey: string,
  useOcrModel = false,
  audioAllowed = false
) => appendDraftFiles(sessionId, files, apiKey, { useOcrModel, audioAllowed })

export const addDraftVideoFrames = (
  sessionId: string | null,
  source: File,
  frames: File[],
  apiKey: string,
  mode: ChatMode,
  audioSelectionId?: string
): TranslationMessage | null => {
  if (!canUploadVideo(mode)) {
    return { key: 'videoEnableToSend' }
  }
  if (getDraft(sessionId).video) {
    return { key: 'videoLimitOne' }
  }
  return appendDraftFiles(sessionId, frames, apiKey, {
    video: {
      id: createId(),
      name: source.name,
      size: source.size,
      mimeType: source.type,
      file: source,
      audioSelectionId,
    },
  }).error
}

/** 整批校验通过后才创建预览和开始上传。 */
export const addDraftFiles = (
  sessionId: string | null,
  files: File[],
  apiKey: string,
  useOcrModel = false,
  audioAllowed = false
): TranslationMessage | null =>
  addDraftFilesWithIds(sessionId, files, apiKey, useOcrModel, audioAllowed).error

export const saveDraftAudio = (
  sessionId: string | null,
  results: ReadonlyMap<string, PreparedAudio>
) =>
  updateDraft(sessionId, (draft) => ({
    ...draft,
    attachments: draft.attachments.map((item) => {
      const result = results.get(item.id)
      return item.audio && result ? { ...item, audio: { ...item.audio, result } } : item
    }),
  }))

/** 从 Pro 切回 Flash 模式时，为草稿中此前跳过预上传的图片/文档补发上传 */
export const ensureDraftUploads = (
  sessionId: string | null,
  apiKey: string,
  useOcrModel: boolean
) => {
  if (useOcrModel || !apiKey) {
    return
  }
  const tasks = useUploads.getState().tasks
  const draft = getDraft(sessionId)
  for (const attachment of draft.attachments) {
    if (
      !attachment.audio &&
      !draft.video?.frameIds.includes(attachment.id) &&
      !tasks[attachment.id] &&
      !shouldSkipDraftUpload(
        { name: attachment.file.name, size: attachment.file.size, isImage: attachment.isImage },
        false
      )
    ) {
      upload(attachment, apiKey)
    }
  }
}

export const retryDraftAttachment = (
  sessionId: string | null,
  attachmentId: string,
  apiKey: string,
  videoAllowed: boolean
) => {
  const draft = getDraft(sessionId)
  const attachment = draft.attachments.find((item) => item.id === attachmentId)
  if (
    attachment &&
    !attachment.audio &&
    (videoAllowed || !draft.video?.frameIds.includes(attachment.id))
  ) {
    upload(attachment, apiKey)
  }
}

/** 发送按钮和实际提交共用规则：有内容，且全部需要上传的附件已上传成功。 */
export const prepareDraftMessage = (
  draft: Draft,
  tasks: Record<string, UploadTask>,
  {
    useOcrModel,
    videoAllowed,
    audioAllowed,
    existingFiles = [],
  }: {
    useOcrModel: boolean
    videoAllowed: boolean
    audioAllowed: boolean
    existingFiles?: FileAttachment[]
  }
) => {
  const text = draft.text.trim()
  if (
    (!text && existingFiles.length === 0 && draft.attachments.length === 0) ||
    (draft.video && !videoAllowed) ||
    (!audioAllowed &&
      (draft.attachments.some((file) => file.audio) || existingFiles.some((file) => file.audio)))
  ) {
    return null
  }
  const files: (FileAttachment & { blob: Blob })[] = []
  let audioPending = false
  for (const attachment of draft.attachments) {
    const meta = {
      name: attachment.file.name,
      size: attachment.file.size,
      isImage: attachment.isImage,
    }
    if (attachment.audio) {
      const { spectrogramId, result } = attachment.audio
      if (!result) {
        audioPending = true
        continue
      }
      files.push(
        {
          ...meta,
          id: attachment.id,
          serverId: null,
          mimeType: attachment.file.type,
          blob: attachment.file,
          audio: { spectrogramId, analysis: result.analysis },
        },
        {
          id: spectrogramId,
          serverId: null,
          name: 'spectrogram.png',
          size: result.spectrogram.size,
          isImage: true,
          mimeType: 'image/png',
          blob: result.spectrogram,
        }
      )
      continue
    }
    const inlineText = canInlineTextAttachment(meta)
    const skipUpload = !draft.video?.frameIds.includes(attachment.id) &&
      shouldSkipDraftUpload(meta, useOcrModel)
    const task = tasks[attachment.id]
    if (!skipUpload && (task?.status !== 'done' || !task.serverId)) {
      return null
    }
    const serverId = inlineText ? null : task?.status === 'done' ? task.serverId : null
    files.push({
      id: attachment.id,
      serverId,
      // 草稿图片已通过 Files API 上传完成时，上传前已做过长边检查与超限缩小。
      imageSizeChecked: attachment.isImage && serverId !== null,
      name: attachment.file.name,
      size: attachment.file.size,
      isImage: attachment.isImage,
      mimeType: resolveMimeType(attachment.file),
      blob: attachment.file,
    })
  }
  return { text, files, video: draft.video, audioPending }
}

const discardAttachment = (attachment: DraftAttachment) => {
  if (!attachment.audio) {
    cancelUpload(attachment.id)
  }
  attachment.preview?.release()
}

export const removeDraftAttachment = (sessionId: string | null, attachmentId: string) => {
  const draft = getDraft(sessionId)
  const video = draft.video
  const ids = video?.id === attachmentId ? video.frameIds : [attachmentId]
  if (video?.id === attachmentId) {
    releaseVideoAudioSelection(video.audioSelectionId)
  }
  draft.attachments
    .filter((item) => ids.includes(item.id))
    .forEach(discardAttachment)
  updateDraft(sessionId, (draft) => ({
    ...draft,
    video: video?.id === attachmentId ? undefined : draft.video,
    attachments: draft.attachments.filter((item) => !ids.includes(item.id)),
  }))
}

/** 会话保存期间保留草稿的预览引用，消息气泡可在首帧接过同一个地址。 */
export const clearSentDraft = (sessionId: string | null, saving: Promise<boolean> | undefined) => {
  const draft = getDraft(sessionId)
  for (const { preview } of draft.attachments) {
    if (preview) {
      void Promise.resolve(saving).then(preview.release, preview.release)
    }
  }
  releaseVideoAudioSelection(draft.video?.audioSelectionId)
  updateDraft(sessionId, () => EMPTY_DRAFT)
}

/** 删除会话或替换历史成功后，释放尚未发送的草稿及上传任务。 */
export const clearDraft = (sessionId: string | null) => {
  const draft = getDraft(sessionId)
  draft.attachments.forEach(discardAttachment)
  releaseVideoAudioSelection(draft.video?.audioSelectionId)
  updateDraft(sessionId, () => EMPTY_DRAFT)
}

export const clearAllDrafts = () => {
  for (const draft of useDrafts.getState().drafts.values()) {
    draft.attachments.forEach(discardAttachment)
    releaseVideoAudioSelection(draft.video?.audioSelectionId)
  }
  clearAttachmentImagePreviews()
  useDrafts.setState({ drafts: new Map() })
}
