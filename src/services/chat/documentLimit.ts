import type { MessageParam } from '../api/types.js'

export const MAX_DOCUMENTS = 20

/** Work on the outgoing blocks only. Repeated file IDs each consume a slot. */
export const documentPlan = (
  messages: MessageParam[],
  priority: (id: string) => 'cached' | 'ocr' | 'other'
) => {
  const ids: string[] = []
  for (const message of messages) {
    if (message.role !== 'user' || typeof message.content === 'string') {
      continue
    }
    for (const block of message.content) {
      if (block.type === 'document') {
        ids.push(block.source.file_id)
      }
    }
  }
  if (ids.length <= MAX_DOCUMENTS) {
    return
  }
  const unique = [...new Set(ids)]
  const excess = Math.max(0, unique.length - MAX_DOCUMENTS)
  const ranked = { cached: [] as string[], ocr: [] as string[], other: [] as string[] }
  for (const id of unique) {
    ranked[priority(id)].push(id)
  }
  // Prefer existing text. Among equally suitable files, keep newer originals.
  const inline = [...ranked.cached, ...ranked.ocr].slice(0, excess)
  const skipped = ranked.other.slice(0, excess - inline.length)
  return {
    total: ids.length,
    duplicates: ids.length - unique.length,
    inline,
    skipped,
    recognize: Math.max(0, inline.length - ranked.cached.length),
  }
}

export const replaceDocuments = (
  messages: MessageParam[],
  replacements: ReadonlyMap<string, string>,
  repeated: (id: string) => string
): MessageParam[] => {
  const seen = new Set<string>()
  return messages.map((message): MessageParam => {
    if (message.role !== 'user' || typeof message.content === 'string') {
      return message
    }
    return {
      ...message,
      content: message.content.map((block) => {
        if (block.type !== 'document') {
          return block
        }
        const id = block.source.file_id
        const text = seen.has(id) ? repeated(id) : replacements.get(id)
        seen.add(id)
        return text ? { type: 'text' as const, text } : block
      }),
    }
  })
}
