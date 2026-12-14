import { create } from 'zustand'
import { clearDraft, getEditDraftKey, setDraftText } from '../../services/chat/drafts.js'
import type { FileAttachment, UserMessage, VideoAttachment } from '../../services/chat/types.js'

export type ActiveUserMessageEdit = {
  kind: 'user'
  sessionId: string
  messageId: string
  files: FileAttachment[]
  video?: VideoAttachment
}

export type ActiveReplyEdit = {
  kind: 'assistant'
  sessionId: string
  messageId: string
  originalText: string
}

export type ActiveUserEdit = ActiveUserMessageEdit | ActiveReplyEdit

export const useUserEdit = create<{ active: ActiveUserEdit | null }>(() => ({
  active: null,
}))

const beginEditDraft = (sessionId: string, messageId: string, text: string) => {
  const previous = useUserEdit.getState().active
  if (previous) {
    clearDraft(getEditDraftKey(previous.sessionId, previous.messageId))
  }
  const draftKey = getEditDraftKey(sessionId, messageId)
  clearDraft(draftKey)
  setDraftText(draftKey, text)
}

export const startUserEdit = (sessionId: string, message: UserMessage) => {
  beginEditDraft(sessionId, message.id, message.content)
  useUserEdit.setState({
    active: {
      kind: 'user',
      sessionId,
      messageId: message.id,
      files: message.files,
      video: message.video,
    },
  })
}

export const startReplyEdit = (sessionId: string, messageId: string, text: string) => {
  beginEditDraft(sessionId, messageId, text)
  useUserEdit.setState({
    active: {
      kind: 'assistant',
      sessionId,
      messageId,
      originalText: text,
    },
  })
}

export const removeUserEditExistingFile = (fileId: string) => {
  useUserEdit.setState((state) => {
    const active = state.active
    if (!active || active.kind !== 'user') {
      return state
    }
    const video = active.video?.id === fileId ? active.video : undefined
    const audio = active.files.find((file) => file.id === fileId)?.audio
    const ids = video?.frameIds ?? (audio ? [fileId, audio.spectrogramId] : [fileId])
    return {
      active: {
        ...active,
        video: video ? undefined : active.video,
        files: active.files.filter((file) => !ids.includes(file.id)),
      },
    }
  })
}

export const cancelUserEdit = () => {
  const current = useUserEdit.getState().active
  if (!current) {
    return
  }
  clearDraft(getEditDraftKey(current.sessionId, current.messageId))
  useUserEdit.setState({ active: null })
}
