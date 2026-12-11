import { createContext, useContext } from 'react'

/** 渲染更新后请求滚到底部；用户上滑离开底部时由列表忽略 */
export const ScrollToBottomContext = createContext<() => void>(() => {})

export const useScrollToBottom = () => useContext(ScrollToBottomContext)

/** 思考区吸顶状态变更回调：由列表顶部连续柔化层接管背景延伸，零重渲染 */
export const ThinkStuckContext = createContext<(id: string, stuck: boolean) => void>(() => {})

export const useReportThinkStuck = () => useContext(ThinkStuckContext)

export interface ThinkTransitionHandle {
  /** 代码同步修改 scrollTop 后调用，对齐 MessageList 的 scrollTopRef/topFrost 状态，避免 onScroll 误判 */
  syncScroll: () => void
  /** 过渡结束或被取消时调用（幂等） */
  end: () => void
}

export type BeginThinkTransition = (options?: {
  /** 是否解除自动跟底（用户手动展开/收起非正在流式思考中的思考链时传 true） */
  detachBottom?: boolean
}) => ThinkTransitionHandle

const NOOP_THINK_TRANSITION: ThinkTransitionHandle = {
  syncScroll: () => {},
  end: () => {},
}

/** 协调思考链展开/收起过渡与列表自动跟底、滚动位置状态同步 */
export const ThinkTransitionContext = createContext<BeginThinkTransition>(() => NOOP_THINK_TRANSITION)

export const useBeginThinkTransition = () => useContext(ThinkTransitionContext)
