import { create } from 'zustand'

export type MessageRevealTarget = {
  sessionId: string
  messageId: string
  nonce: number
}

type MessageRevealState = {
  target: MessageRevealTarget | null
}

let nextNonce = 0

export const useMessageReveal = create<MessageRevealState>(() => ({
  target: null,
}))

/** 请求定位到指定会话的特定消息，用于搜索直达时提前展开消息窗口。 */
export const requestMessageReveal = (sessionId: string, messageId: string) => {
  useMessageReveal.setState({
    target: { sessionId, messageId, nonce: ++nextNonce },
  })
}

export const clearMessageReveal = (expectedNonce?: number) => {
  const current = useMessageReveal.getState().target
  if (!current) {
    return
  }
  if (expectedNonce !== undefined && current.nonce !== expectedNonce) {
    return
  }
  useMessageReveal.setState({ target: null })
}
