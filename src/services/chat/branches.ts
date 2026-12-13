import { createId } from '../../utils/id.js'
import type { Message, Session, SessionSummary } from './types.js'

/** 将线性消息列表规范化为单分支，保留消息 ID、内容及时间。 */
export const normalizeSession = (session: Session): Session =>
  session.rootMessageId !== undefined
    ? session
    : {
        ...session,
        rootMessageId: session.messages[0]?.id ?? null,
        messages: session.messages.map((message, index, messages) => ({
          ...message,
          parentId: messages[index - 1]?.id ?? null,
          selectedChildId: messages[index + 1]?.id,
        })),
      }

/** 展示内容与请求上下文共用当前选中的分支路径。 */
export const getVisibleMessages = (session: Session): Message[] => {
  if (session.rootMessageId === undefined) {
    return session.messages
  }
  const byId = new Map(session.messages.map((message) => [message.id, message]))
  const path: Message[] = []
  let id = session.rootMessageId
  while (id) {
    const message = byId.get(id)
    if (!message) {
      break
    }
    path.push(message)
    byId.delete(id)
    id = message.selectedChildId ?? null
  }
  return path
}

export type MessageVersions = { ids: string[]; index: number }

export const nextForkName = (source: Session, sessions: SessionSummary[], untitled: string) => {
  const suffix = `（${source.forkNumber}）`
  const base =
    (source.forkNumber && source.title.endsWith(suffix)
      ? source.title.slice(0, -suffix.length)
      : source.title) || untitled
  const occupied = new Set(sessions.map(({ title }) => title))
  let forkNumber = 2
  while (occupied.has(`${base}（${forkNumber}）`)) {
    forkNumber++
  }
  return { title: `${base}（${forkNumber}）`, forkNumber }
}

/** Only the visible path through the selected reply becomes the new conversation. */
export const forkAtReply = (
  source: Session,
  replyId: string,
  name: ReturnType<typeof nextForkName>
): Session | undefined => {
  const path = getVisibleMessages(source)
  const end = path.findIndex((item) => item.id === replyId && item.role === 'assistant')
  if (end < 0) {
    return
  }
  const messages = path.slice(0, end + 1).map((message): Message => {
    const id = createId()
    if (message.role === 'user') {
      const copy = { ...message, id, inherited: true }
      delete copy.memoryConsent
      return copy
    }
    return {
      ...message,
      id,
      inherited: true,
      inheritedBilling: [
        ...(message.inheritedBilling ?? []),
        ...(message.billing ?? []).filter((entry) => entry.kind !== 'legacy'),
      ],
      billing: [],
    }
  })
  const now = Date.now()
  return normalizeSession({
    id: createId(),
    ...name,
    createdAt: now,
    updatedAt: now,
    mode: source.mode,
    initialMode: source.initialMode,
    modeSettings: source.modeSettings,
    rpModel: source.rpModel,
    origin: source.origin,
    liveMemory: source.liveMemory,
    messages,
  })
}

/** 一次遍历收集兄弟版本；版本列表未变化时复用旧对象与索引，避免流式正文更新重绘历史消息。 */
export const buildMessageVersions = (
  session: Session,
  previous: ReadonlyMap<string, MessageVersions>
): ReadonlyMap<string, MessageVersions> => {
  const groups = new Map<string | null | undefined, string[]>()
  for (const message of session.messages) {
    const key = session.rootMessageId === undefined ? message.id : message.parentId
    const ids = groups.get(key)
    if (ids) {
      ids.push(message.id)
    } else {
      groups.set(key, [message.id])
    }
  }

  const versions = new Map<string, MessageVersions>()
  let unchanged = previous.size === session.messages.length
  for (const ids of groups.values()) {
    const cachedIds = previous.get(ids[0])?.ids
    const stableIds =
      cachedIds?.length === ids.length && ids.every((id, index) => id === cachedIds[index])
        ? cachedIds
        : ids
    ids.forEach((id, index) => {
      const cached = previous.get(id)
      const version =
        cached?.ids === stableIds && cached.index === index ? cached : { ids: stableIds, index }
      versions.set(id, version)
      if (version !== cached) {
        unchanged = false
      }
    })
  }
  return unchanged ? previous : versions
}

/** 新消息挂在指定父节点下，并选择新分支；原节点与其后续对话保持不变。 */
export const appendBranch = (
  original: Session,
  parentId: string | null,
  messages: Message[]
): Session => {
  const session = normalizeSession(original)
  const first = messages[0]
  if (!first) {
    return session
  }
  return {
    ...session,
    rootMessageId: parentId === null ? first.id : session.rootMessageId,
    messages: [
      ...session.messages.map((message) =>
        message.id === parentId ? { ...message, selectedChildId: first.id } : message
      ),
      ...messages.map((message, index) => ({
        ...message,
        parentId: messages[index - 1]?.id ?? parentId,
        selectedChildId: messages[index + 1]?.id,
      })),
    ],
  }
}

/** 仅允许切换当前路径上某一节点的兄弟版本，恢复该版本已选中的后续分支。 */
export const selectVersion = (original: Session, messageId: string): Session => {
  const session = normalizeSession(original)
  const message = session.messages.find((item) => item.id === messageId)
  if (!message || !getVisibleMessages(session).some((item) => item.parentId === message.parentId)) {
    return original
  }
  return {
    ...session,
    rootMessageId: message.parentId === null ? message.id : session.rootMessageId,
    messages: session.messages.map((item) =>
      item.id === message.parentId ? { ...item, selectedChildId: message.id } : item
    ),
  }
}
