import { translate } from '../../i18n/index.js'
import type {
  ServerToolKind,
  TextCitation,
  WebFetchToolResultBlock,
  WebSearchResult,
  WebSearchToolResultBlock,
} from '../api/types.js'
import {
  CLIENT_FETCH_ID_PREFIX,
  type AssistantMessage,
  type ClientToolResultBlock,
  type MemoryToolStepBlock,
  type RpCompactionResult,
  type ThinkingPart,
} from './types.js'

/**
 * 由回复的内容块推导界面需要的结构：思考与工具步骤的时间线、带引用角标的正文、可引用的来源列表。
 * 只做纯计算，不改动内容块（内容块要原样回传）。
 */

export type Source = {
  url: string
  title: string
  /** 优先使用服务端站点名，没有时使用域名（去掉 www.） */
  siteName: string
  /** 搜索结果为 RFC 3339，阅读链接为爬虫提取的原始日期 */
  publishedAt: string | null
  /** 明文摘要与站点图标；缺少元数据时为 null */
  snippet: string | null
  siteIcon: string | null
  /** 引用角标与搜索结果列表上的编号，从 1 开始 */
  index: number
}

export type ToolStatus = 'wip' | 'done' | 'failed'

export const isDeepSearchKind = (kind: ServerToolKind) =>
  kind === 'deep_search' || kind === 'deep_image_search'

export const isImageSearchKind = (kind: ServerToolKind) =>
  kind === 'image_search' || kind === 'deep_image_search'

export type SearchStep = {
  type: 'search'
  /** 该步骤首次调用的 ID，空查询的图搜也有稳定标识 */
  key: string
  kind: ServerToolKind
  queries: string[]
  results: Source[]
  status: ToolStatus
}

export type PageItem = {
  id: string
  url: string
  title: string
  status: ToolStatus
}

export type OpenStep = { type: 'open'; pages: PageItem[] }

export type FindStep = {
  type: 'find'
  patterns: { id: string; pattern: string; status: ToolStatus }[]
}

export type ReadLinkStep = {
  type: 'read_link'
  links: PageItem[]
  status: ToolStatus | 'stopped'
}

type ToolSummaryStep = {
  id: string
  status: ToolStatus
  summary?: string
  errorCode?: string
}

export type LocationStep = ToolSummaryStep & { type: 'location' }
export type TimeStep = ToolSummaryStep & { type: 'time' }

export type BalanceStep = {
  type: 'balance'
  id: string
  status: ToolStatus
  /** 多币种余额摘要，如「¥110.00」 */
  summary?: string
  /** 接口返回的 is_available，false 表示余额不足 */
  available?: boolean
  errorCode?: string
}

export type GuideItem = {
  id: string
  title: string
  summary: string
  steps?: string
  /** app://settings?page=...，由设置页链接组件校验后打开 */
  settingsUrl?: string
}

export type GuideOverview = {
  title: string
  categories: string[]
}

export type GuideStep = {
  type: 'guide'
  id: string
  status: ToolStatus
  items: GuideItem[]
  overview?: GuideOverview
  errorCode?: string
}

/** 本地绘制的像素画：第一轮是构图，第二轮是成品，两轮都保留在时间线里 */
export type ImageStep = {
  type: 'image'
  id: string
  status: ToolStatus
  stage: 'blockout' | 'refine'
  title?: string
  /** 64×64 PNG 的 data URL */
  dataUrl?: string
  errorCode?: string
}

/** 最终成品图：随正文展示在回复里，而不是只留在时间线 */
export type GeneratedImageItem = {
  id: string
  dataUrl: string
  title?: string
}

export type ThinkingStep = { type: 'thinking'; key: string; blocks: ThinkingPart[] }

/** 工具调用前输出的说明文字 */
export type PreambleStep = { type: 'text'; key: string; markdown: string }

export type Step =
  | { type: 'rp_compaction'; result: RpCompactionResult }
  | SearchStep
  | OpenStep
  | FindStep
  | ReadLinkStep
  | LocationStep
  | TimeStep
  | BalanceStep
  | GuideStep
  | ImageStep
  | MemoryToolStepBlock
  | ThinkingStep
  | PreambleStep

export type ReplyView = {
  steps: Step[]
  /** 最后一个思考或工具块之后的正文；markdown 里在引用处插入了 [citation:N] */
  answer: { markdown: string; text: string } | null
  /** 正文引用可指向的全部来源，按编号排列 */
  sources: Source[]
  /** 搜索到的网页（去重），用于底部汇总与搜索结果列表 */
  searchResults: Source[]
  /** 本轮生成的最终像素画，按出现顺序排在正文后面 */
  finalImages: GeneratedImageItem[]
}

export const getSafeHttpUrl = (value: unknown): string | null => {
  if (typeof value !== 'string') {
    return null
  }
  const trimmed = value.trim()
  if (!trimmed) {
    return null
  }
  try {
    const parsed = new URL(trimmed)
    return parsed.protocol === 'http:' || parsed.protocol === 'https:' ? parsed.toString() : null
  } catch {
    return null
  }
}

export const getSiteName = (url: string) => {
  try {
    return new URL(url).hostname.replace(/^www\./, '')
  } catch {
    return ''
  }
}

const getStatus = (
  result: WebSearchToolResultBlock | WebFetchToolResultBlock | undefined,
  streaming: boolean
): ToolStatus => {
  if (!result) {
    return streaming ? 'wip' : 'failed'
  }
  if (result.type === 'web_search_tool_result') {
    return result.content.some((item) => item.type === 'web_search_tool_result_error')
      ? 'failed'
      : 'done'
  }
  return result.content.type === 'web_fetch_result' ? 'done' : 'failed'
}

const mergeStatus = (statuses: ToolStatus[]): ToolStatus =>
  statuses.includes('wip') ? 'wip' : statuses.every((s) => s === 'failed') ? 'failed' : 'done'

/** 来源登记：同一 URL 只编号一次，编号按首次出现的顺序 */
class SourceRegistry {
  readonly list: Source[] = []
  private byUrl = new Map<string, Source>()

  add(
    url: string,
    title: string | null,
    publishedAt: string | null,
    metadata?: Pick<WebSearchResult, 'snippet' | 'site_icon' | 'site_name'>
  ): Source {
    const siteName = metadata?.site_name?.trim() || getSiteName(url)
    const snippet = metadata?.snippet?.trim() || null
    const siteIcon = getSafeHttpUrl(metadata?.site_icon)
    const existing = this.byUrl.get(url)
    if (existing) {
      // 同一网页可能先被打开，或先返回不完整元数据；后续结果补齐，不覆盖已有正文信息。
      if (existing.title === url && title) {
        existing.title = title
      }
      if (existing.siteName === getSiteName(url)) {
        existing.siteName = siteName
      }
      existing.publishedAt ||= publishedAt
      existing.snippet ||= snippet
      existing.siteIcon ||= siteIcon
      return existing
    }
    const source: Source = {
      url,
      title: title || url,
      siteName,
      publishedAt,
      snippet,
      siteIcon,
      index: this.list.length + 1,
    }
    this.list.push(source)
    this.byUrl.set(url, source)
    return source
  }
}

/**
 * 文本块拼成一份 markdown：服务端在挂过引用的块之后另起新块，引用位置即块尾。
 * 引用之后的空白（含换行）仍留在被引用的块里，所以 [citation:N] 插在块尾空白之前。
 */
const joinTextBlocks = (
  blocks: { text: string; citations?: TextCitation[] }[],
  registry: SourceRegistry
) => {
  let markdown = ''
  let text = ''
  for (const block of blocks) {
    text += block.text
    const indexes = new Set<number>()
    for (const citation of block.citations ?? []) {
      indexes.add(registry.add(citation.url, citation.title, null).index)
    }
    const body = indexes.size > 0 ? block.text.trimEnd() : block.text
    markdown += body
    for (const index of indexes) {
      markdown += `[citation:${index}]`
    }
    markdown += block.text.slice(body.length)
  }
  return { markdown, text }
}

const readGuideItem = (value: unknown): GuideItem | null => {
  if (typeof value !== 'object' || value === null) {
    return null
  }
  const item = value as Record<string, unknown>
  if (
    typeof item.id !== 'string' ||
    typeof item.title !== 'string' ||
    typeof item.summary !== 'string'
  ) {
    return null
  }
  return {
    id: item.id,
    title: item.title,
    summary: item.summary,
    ...(typeof item.steps === 'string' && item.steps.trim() ? { steps: item.steps } : {}),
    ...(typeof item.settingsUrl === 'string' && item.settingsUrl
      ? { settingsUrl: item.settingsUrl }
      : {}),
  }
}

const readGuideOverview = (value: unknown): GuideOverview | null => {
  if (typeof value !== 'object' || value === null) {
    return null
  }
  const overview = value as Record<string, unknown>
  const title = typeof overview.title === 'string' ? overview.title : ''
  const categories = Array.isArray(overview.categories)
    ? overview.categories.flatMap((category) => {
        if (typeof category !== 'object' || category === null) {
          return []
        }
        const categoryTitle = (category as Record<string, unknown>).title
        return typeof categoryTitle === 'string' && categoryTitle ? [categoryTitle] : []
      })
    : []
  return title && categories.length > 0 ? { title, categories } : null
}

export const buildReplyView = (reply: AssistantMessage, streaming: boolean): ReplyView => {
  const results = new Map<string, WebSearchToolResultBlock | WebFetchToolResultBlock>()
  const clientResults = new Map<string, ClientToolResultBlock>()
  for (const block of reply.blocks) {
    if (block.type === 'web_search_tool_result' || block.type === 'web_fetch_tool_result') {
      results.set(block.tool_use_id, block)
    } else if (block.type === 'client_tool_result') {
      clientResults.set(block.tool_use_id, block)
    }
  }

  const registry = new SourceRegistry()
  const searchResults: Source[] = []
  const finalImages: GeneratedImageItem[] = []
  const steps: Step[] = []
  if (reply.rpCompaction) {
    steps.push({ type: 'rp_compaction', result: reply.rpCompaction })
  }
  const mergedSearch = new Map<ServerToolKind, SearchStep>()
  let mergedThinking: ThinkingStep | null = null
  let pendingText: { index: number; text: string; citations?: TextCitation[] }[] = []

  // 来源编号按搜索结果、打开的网页在回复中出现的顺序，与正文引用无关
  for (const block of reply.blocks) {
    if (block.type !== 'server_tool_use') {
      continue
    }
    const result = results.get(block.id)
    if (result?.type === 'web_search_tool_result') {
      for (const item of result.content) {
        if (item.type === 'web_search_result') {
          const source = registry.add(item.url, item.title, item.page_age, item)
          if (!searchResults.includes(source)) {
            searchResults.push(source)
          }
        }
      }
    } else if (
      result?.type === 'web_fetch_tool_result' &&
      result.content.type === 'web_fetch_result' &&
      (block.kind === 'deep_search' ||
        (block.kind === 'read_link' && result.content.content.source?.data))
    ) {
      registry.add(result.content.url, result.content.content.title, result.content.published_at)
    }
  }

  const flushPreamble = () => {
    if (pendingText.length === 0) {
      return
    }
    const { markdown } = joinTextBlocks(pendingText, registry)
    if (markdown.trim()) {
      steps.push({ type: 'text', key: `text-${pendingText[0].index}`, markdown })
    }
    pendingText = []
  }

  reply.blocks.forEach((block, index) => {
    // 模板统一由 describeReply 展示，不能混入模型正文或工具步骤前的说明文字。
    if (block.type === 'text' && block.isTemplate) {
      return
    }
    if (block.type !== 'thinking') {
      mergedThinking = null
    }
    if (block.type === 'text') {
      pendingText.push({ index, text: block.text, citations: block.citations })
      return
    }
    if (block.type === 'thinking') {
      // 相邻思考块沿用同一个圆点和 Markdown；原始块与签名不变。
      if (mergedThinking) {
        mergedThinking.blocks.push(block)
      } else if (block.thinking) {
        flushPreamble()
        mergedThinking = { type: 'thinking', key: `thinking-${index}`, blocks: [block] }
        steps.push(mergedThinking)
      }
      return
    }
    if (
      block.type === 'tool_use' &&
      (block.name === 'get_location' || block.name === 'get_current_time')
    ) {
      // 设备工具前的过场提示不单独成节点，与搜索工具一致。
      pendingText = []
      const res = clientResults.get(block.id)
      const status: ToolStatus = !res
        ? streaming
          ? 'wip'
          : 'failed'
        : res.is_error || res.status === 'failed'
          ? 'failed'
          : 'done'
      steps.push({
        type: block.name === 'get_location' ? 'location' : 'time',
        id: block.id,
        status,
        summary: res?.summary,
        errorCode: res?.errorCode,
      })
      return
    }
    if (block.type === 'tool_use' && block.name === 'get_balance') {
      // 与定位工具一致：模型调用前的过场提示语不单独成节点
      pendingText = []
      const res = clientResults.get(block.id)
      const status: ToolStatus = !res
        ? streaming
          ? 'wip'
          : 'failed'
        : res.is_error || res.status === 'failed'
          ? 'failed'
          : 'done'
      let available: boolean | undefined
      if (res?.status === 'done') {
        try {
          const parsed = JSON.parse(res.content) as { is_available?: unknown }
          if (typeof parsed.is_available === 'boolean') {
            available = parsed.is_available
          }
        } catch {
          // 结果不是合法 JSON 时只展示摘要，不影响时间线
        }
      }
      steps.push({
        type: 'balance',
        id: block.id,
        status,
        summary: res?.summary,
        available,
        errorCode: res?.errorCode,
      })
      return
    }
    if (block.type === 'tool_use' && block.name === 'get_app_guide') {
      // 功能文档查询与其它工具一致：调用前的过场提示语不单独成节点
      pendingText = []
      const res = clientResults.get(block.id)
      const status: ToolStatus = !res
        ? streaming
          ? 'wip'
          : 'failed'
        : res.is_error || res.status === 'failed'
          ? 'failed'
          : 'done'
      const items: GuideItem[] = []
      let overview: GuideOverview | undefined
      if (res?.status === 'done') {
        try {
          const parsed = JSON.parse(res.content) as { matches?: unknown; overview?: unknown }
          overview = readGuideOverview(parsed.overview) ?? undefined
          if (Array.isArray(parsed.matches)) {
            for (const value of parsed.matches) {
              const item = readGuideItem(value)
              if (item) {
                items.push(item)
              }
            }
          }
        } catch {
          // 结果不是合法 JSON 时按空列表展示，不影响时间线
        }
      }
      steps.push({
        type: 'guide',
        id: block.id,
        status,
        items,
        ...(overview ? { overview } : {}),
        errorCode: res?.errorCode,
      })
      return
    }
    if (block.type === 'tool_use' && block.name === 'draw_image') {
      // 绘图同理：发起绘制前的过场提示语不单独成节点，只保留两轮画面
      pendingText = []
      const res = clientResults.get(block.id)
      const status: ToolStatus = !res
        ? streaming
          ? 'wip'
          : 'failed'
        : res.is_error || res.status === 'failed'
          ? 'failed'
          : 'done'
      const title = res?.image?.title ?? res?.summary
      if (res?.status === 'done' && res.image?.stage === 'refine' && res.image.dataUrl) {
        finalImages.push({
          id: res.image.id,
          dataUrl: res.image.dataUrl,
          ...(title ? { title } : {}),
        })
      }
      steps.push({
        type: 'image',
        id: block.id,
        status,
        stage: res?.image?.stage ?? (block.input.stage === 'refine' ? 'refine' : 'blockout'),
        ...(title ? { title } : {}),
        ...(res?.image?.dataUrl ? { dataUrl: res.image.dataUrl } : {}),
        errorCode: res?.errorCode,
      })
      return
    }
    if (block.type === 'memory_tool_step') {
      flushPreamble()
      const status =
        block.status === 'wip' && !streaming
          ? reply.status === 'stopped'
            ? 'stopped'
            : 'failed'
          : block.status
      steps.push(status === block.status ? block : { ...block, status })
      return
    }
    if (block.type !== 'server_tool_use') {
      return
    }
    const result = results.get(block.id)
    const fetchResult = result?.type === 'web_fetch_tool_result' ? result : undefined
    const fetched =
      fetchResult?.content.type === 'web_fetch_result' ? fetchResult.content : undefined
    // 只有签名、没有明文 URL 的网页仍用于请求，但没有可展示的链接。
    if (block.input.action === 'read_link' && !block.input.url && !fetched?.url) {
      return
    }
    flushPreamble()
    const { kind, input } = block
    const status = getStatus(result, streaming)
    const last = steps.at(-1)

    if (input.action === 'search') {
      const { queries } = input
      const found =
        result?.type === 'web_search_tool_result'
          ? result.content.flatMap((item) =>
              item.type === 'web_search_result'
                ? [registry.add(item.url, item.title, item.page_age, item)]
                : []
            )
          : []
      // 普通搜索按种类聚合到首次出现的位置；边想边搜只合并相邻、同种类的调用。
      const target = isDeepSearchKind(kind)
        ? last?.type === 'search' && last.kind === kind
          ? last
          : null
        : mergedSearch.get(kind)
      if (target) {
        target.queries.push(...queries)
        target.results.push(...found.filter((source) => !target.results.includes(source)))
        target.status = mergeStatus([target.status, status])
      } else {
        const step: SearchStep = {
          type: 'search',
          key: block.id,
          kind,
          queries: [...queries],
          results: found,
          status,
        }
        steps.push(step)
        if (!isDeepSearchKind(kind)) {
          mergedSearch.set(kind, step)
        }
      }
      return
    }

    const url = input.url || fetched?.url || ''
    const page: PageItem = {
      id: block.id,
      url,
      title: fetched?.content.title || url,
      status,
    }
    if (input.action === 'read_link') {
      // 独立 Fetch 保留最终状态。旧导入记录通过无签名的网页摘录识别。
      const clientFetch =
        block.id.startsWith(CLIENT_FETCH_ID_PREFIX) ||
        (fetched?.content.source?.data && !fetchResult?.signature?.trim())
      if (status !== 'wip' && !clientFetch) {
        return
      }
      const readStatus = !result && !streaming && reply.status === 'stopped' ? 'stopped' : status
      if (last?.type === 'read_link' && last.status === readStatus) {
        last.links.push(page)
      } else {
        steps.push({ type: 'read_link', links: [page], status: readStatus })
      }
    } else if (input.action === 'open_page') {
      if (last?.type === 'open') {
        last.pages.push(page)
      } else {
        steps.push({ type: 'open', pages: [page] })
      }
    } else {
      const item = { id: block.id, pattern: input.pattern, status }
      if (last?.type === 'find') {
        last.patterns.push(item)
      } else {
        steps.push({ type: 'find', patterns: [item] })
      }
    }
  })

  const answer = pendingText.length > 0 ? joinTextBlocks(pendingText, registry) : null
  return {
    steps,
    answer: answer && answer.text ? answer : null,
    sources: registry.list,
    searchResults,
    finalImages,
  }
}

/** 思考总用时（秒）：各思考块用时之和，至少 1 秒；有块缺少用时时返回 null。 */
export const getTotalThinkingSeconds = (steps: Step[], now: number) => {
  let total = 0
  for (const step of steps) {
    if (step.type === 'thinking') {
      for (const block of step.blocks) {
        if (block.elapsedSeconds !== undefined) {
          total += block.elapsedSeconds * 1000
          continue
        }
        if (block.startedAt === undefined) {
          return null
        }
        total += (block.endedAt ?? now) - block.startedAt
      }
    }
  }
  return Math.max(1, Math.round(total / 1000))
}

/** 折叠区标题 */
export const getAreaTitle = (
  view: ReplyView,
  streaming: boolean,
  now: number,
  hasResponse = view.answer !== null
) => {
  if (hasResponse) {
    const count = getTotalThinkingSeconds(view.steps, now)
    if (count === null) {
      return translate('thinkingSwitch')
    }
    return translate(count === 1 ? 'messageThinkDuration' : 'messageThinkDurationPlural', { count })
  }
  if (!streaming) {
    return translate('messageThinkStopped')
  }
  const last = view.steps.at(-1)
  if (last?.type === 'search' && last.status === 'wip') {
    return translate(isImageSearchKind(last.kind) ? 'imageSearching' : 'deepSearchSearching')
  }
  if (
    (last?.type === 'open' && last.pages.some((page) => page.status === 'wip')) ||
    (last?.type === 'find' && last.patterns.some((item) => item.status === 'wip'))
  ) {
    return translate('groupTitleToolOpen')
  }
  if (last?.type === 'read_link' && last.status === 'wip') {
    return translate('readingLink')
  }
  if (last?.type === 'location' && last.status === 'wip') {
    return translate('toolLocationFetchingTitle')
  }
  if (last?.type === 'time' && last.status === 'wip') {
    return translate('toolCurrentTimePending')
  }
  if (last?.type === 'memory_tool_step' && last.status === 'wip') {
    return translate(
      last.action === 'search' ? 'toolHistorySearchPending' : 'toolHistoryReadPending'
    )
  }
  return translate('messageThinking')
}
