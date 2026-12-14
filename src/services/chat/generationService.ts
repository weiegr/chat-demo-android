interface GenerationHost {
  setGenerating(active: boolean): void
}

let activeReplies = 0

const setGenerating = (active: boolean) => {
  try {
    const host = (window as Window & { AndroidHost?: Partial<GenerationHost> }).AndroidHost
    host?.setGenerating?.(active)
  } catch {
    // 旧版宿主或桥接不可用时，仍走原来的 WebView 请求。
  }
}

/** 同一页面可同时生成多个会话。只让首个请求启动服务，最后一个请求负责释放。 */
export const withGenerationService = async <T>(generate: () => Promise<T>): Promise<T> => {
  if (++activeReplies === 1) {
    setGenerating(true)
  }
  try {
    return await generate()
  } finally {
    if (--activeReplies === 0) {
      setGenerating(false)
    }
  }
}
