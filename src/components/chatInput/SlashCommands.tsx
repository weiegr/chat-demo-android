import clsx from 'clsx'
import {
  useCallback,
  useEffect,
  useId,
  useLayoutEffect,
  useRef,
  useState,
  type RefObject,
} from 'react'
import { useIsMobile } from '../../app/viewport.js'
import { useTranslate } from '../../i18n/index.js'
import { commandModeError, utilityCommands } from '../../services/chat/utilityCommands.js'
import { setDraftText, useDrafts } from '../../services/chat/drafts.js'
import {
  initializeImageGateway,
  resolveActiveGateways,
  useImageGateway,
} from '../../services/image/gateway.js'
import { initializeImageKeys, useImageKeys } from '../../services/image/keys.js'
import {
  availableImageProviders,
  findImageModel,
  IMAGE_MODELS,
} from '../../services/image/models.js'
import { useSettings, type ChatMode } from '../../services/settings.js'
import { showToast } from '../base/toastState.js'
import { usePresence } from '../base/usePresence.js'
import styles from './ChatInput.module.css'

type Props = {
  active?: boolean
  draftKey: string | null
  mode: ChatMode
  inputRef: RefObject<HTMLTextAreaElement>
  isSession: boolean
  onSend: () => void
}

const EXIT_DURATION_MS = 440

export function SlashCommands({ active = true, ...props }: Props) {
  const query = useDrafts((state) => {
    if (!active) {
      return null
    }
    const text = state.drafts.get(props.draftKey)?.text ?? ''
    return /^\/[^\s/]*$/u.test(text) ? text : null
  })
  return <CommandList {...props} query={query} />
}

type CommandItem = {
  text: string
  enabled: boolean
  rpOnly?: boolean
  modeError?: ReturnType<typeof commandModeError>
  action?: 'send' | 'ask'
  aliases?: readonly string[]
}

/** 别名参与过滤，这样输入旧命令 `/字数` 的前缀仍能找到改名后的条目 */
const matchesCommandPrefix = (item: CommandItem, prefix: string) =>
  [item.text, ...(item.aliases ?? [])].some((text) => text.toLowerCase().startsWith(prefix))

function useCommands(mode: ChatMode, query: string | null): CommandItem[] {
  const locale = useSettings((state) => state.locale)
  const pixel = useSettings((state) => state.toolDrawImageEnabled)
  const image = useSettings((state) => state.toolImageGenerationEnabled)
  const length = useSettings((state) => state.toolWritingLengthEnabled)
  const time = useSettings((state) => state.toolCurrentTimeEnabled)
  const balance = useSettings((state) => state.toolBalanceEnabled)
  const guide = useSettings((state) => state.toolAppGuideEnabled)
  const compression = useSettings((state) => state.toolRpCompressionEnabled)
  const keys = useImageKeys()
  const settings = useImageGateway()
  const pixelCommand = locale === 'en-US' ? '/pixel-art' : '/像素画'
  const imageCommand = locale === 'en-US' ? '/image' : '/生成图片'
  const lengthCommand = locale === 'en-US' ? '/writing' : '/写作工具'
  const lengthAliases = locale === 'en-US' ? ['/length'] : ['/字数', '/精准字数']
  const prefix = (query ?? '').toLowerCase().replace('/pixelart', '/pixel-art')
  const offerImages = Boolean(query) && mode === 'fast' && image && imageCommand.startsWith(prefix)

  useEffect(() => {
    if (offerImages) {
      void initializeImageKeys()
      void initializeImageGateway()
    }
  }, [offerImages])

  if (!query) {
    return []
  }

  const commands: CommandItem[] = [{ text: pixelCommand, enabled: pixel }]
  commands.push({ text: imageCommand, enabled: image })
  if (offerImages) {
    const models = availableImageProviders().flatMap((p) => (keys[p].apiKey ? IMAGE_MODELS[p] : []))
    const { providers, preferred } = resolveActiveGateways(settings)
    for (const model of models) {
      commands.push({ text: `${imageCommand} ${model}`, enabled: true })
    }
    // 内置型号优先匹配。相同的网关型号只展示一次，避免插入无法确定服务商的命令。
    const custom = new Map<string, number>()
    for (const provider of providers) {
      for (const model of settings.gateways[provider]?.modelIds ?? []) {
        custom.set(model, (custom.get(model) ?? 0) + 1)
      }
    }
    const defaults = new Set(preferred ? settings.gateways[preferred]?.modelIds : [])
    for (const [model, count] of custom) {
      if (!findImageModel(model) && (count === 1 || defaults.has(model))) {
        commands.push({ text: `${imageCommand} ${model}`, enabled: true })
      }
    }
  }
  commands.push({ text: lengthCommand, enabled: length, aliases: lengthAliases })
  const enabled = {
    toolCurrentTimeEnabled: time,
    toolBalanceEnabled: balance,
    toolAppGuideEnabled: guide,
    toolRpCompressionEnabled: compression,
  }
  for (const command of utilityCommands) {
    commands.push({
      text: locale === 'en-US' ? command.en : command.zh,
      aliases: [locale === 'en-US' ? command.zh : command.en],
      enabled: enabled[command.setting],
      rpOnly: command.name === 'compress_context',
      action: command.name === 'get_app_guide' ? 'ask' : 'send',
    })
  }
  return commands
    .filter((item) => matchesCommandPrefix(item, prefix))
    .map((item): CommandItem => {
      const modeError = commandModeError(mode, Boolean(item.rpOnly))
      return { ...item, modeError, enabled: item.enabled && !modeError }
    })
    .sort((a, b) => Number(Boolean(a.modeError)) - Number(Boolean(b.modeError)))
}

function CommandList({
  draftKey,
  mode,
  inputRef,
  isSession,
  onSend,
  query,
}: Props & { query: string | null }) {
  const t = useTranslate()
  const isMobile = useIsMobile()
  const listRef = useRef<HTMLDivElement>(null)
  const id = useId()
  const [listState, setListState] = useState({ query, selected: -1, dismissed: false })
  if (listState.query !== query) {
    setListState({ query, selected: -1, dismissed: false })
  }
  const matches = useCommands(mode, query)
  const hint =
    query === '/' && !matches.length ? t(mode === 'fast' ? 'slashDisabled' : 'slashFastOnly') : null
  const open = Boolean(query) && !listState.dismissed && (matches.length > 0 || Boolean(hint))
  const { mounted, visible } = usePresence(open, EXIT_DURATION_MS)
  const [contentHeight, setContentHeight] = useState(0)
  const [scrollMask, setScrollMask] = useState<'none' | 'bottom' | 'top' | 'both'>('none')

  /** 列表被裁成两行后，测一次上下溢出，按滚动位置渐隐提示 */
  const measure = useCallback(() => {
    const list = listRef.current
    if (!list) {
      return
    }
    const next = list.offsetHeight
    if (next > 0) {
      setContentHeight((prev) => (prev === next ? prev : next))
    }
    // 列表可能被父级裁到 0 高度，此时量不出溢出，等下一次可见再测
    const canScroll = list.clientHeight > 0 && list.scrollHeight > list.clientHeight + 1
    const hasPrev = canScroll && list.scrollTop > 2
    const hasMore = canScroll && list.scrollHeight - list.scrollTop - list.clientHeight > 2
    const nextMask = hasPrev && hasMore ? 'both' : hasMore ? 'bottom' : hasPrev ? 'top' : 'none'
    setScrollMask((prev) => (prev === nextMask ? prev : nextMask))
  }, [])

  const snapshotRef = useRef<{ matches: CommandItem[]; hint: string | null }>({
    matches: [],
    hint: null,
  })
  if (open) {
    snapshotRef.current = { matches, hint }
  } else if (!mounted) {
    snapshotRef.current = { matches: [], hint: null }
  }

  const displayMatches = open ? matches : snapshotRef.current.matches
  const displayHint = open ? hint : snapshotRef.current.hint

  // 展开动画结束后再量一次：挂载瞬间列表可能还被父级裁着，量不出真实溢出
  useEffect(() => {
    if (!visible) {
      return
    }
    const frame = requestAnimationFrame(measure)
    return () => cancelAnimationFrame(frame)
  }, [visible, displayMatches, measure])
  const firstEnabled = matches.findIndex((item) => item.enabled)
  const defaultSelected = firstEnabled >= 0 ? firstEnabled : 0
  const active = matches.length
    ? listState.selected < 0
      ? defaultSelected
      : Math.min(listState.selected, matches.length - 1)
    : -1
  const choose = (item: CommandItem, completeOnly = false) => {
    if (!item.enabled) {
      showToast({ key: item.modeError ?? 'slashToolDisabled' }, { placement: 'center' })
      inputRef.current?.focus({ preventScroll: true })
      return
    }
    if (item.action === 'send' && !completeOnly) {
      setDraftText(draftKey, item.text)
      onSend()
      return
    }
    setDraftText(draftKey, item.text + ' ')
    if (item.action === 'ask') {
      showToast({ key: 'slashGuideQuestion' }, { placement: 'center' })
    }
    inputRef.current?.focus({ preventScroll: true })
  }

  useLayoutEffect(() => {
    if (!mounted || isSession) {
      return
    }
    const list = listRef.current
    if (!list) {
      return
    }
    const syncHeight = () => {
      measure()
    }
    syncHeight()
    const observer = new ResizeObserver(syncHeight)
    observer.observe(list)
    return () => observer.disconnect()
  }, [mounted, isSession, displayMatches, displayHint, measure])

  useLayoutEffect(() => {
    const input = inputRef.current
    const list = listRef.current
    if (!open || !input || !list) {
      return
    }
    if (active >= 0) {
      input.setAttribute('aria-controls', id)
      input.setAttribute('aria-activedescendant', id + '-' + active)
    }
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.isComposing || event.shiftKey || event.altKey || event.metaKey || event.ctrlKey) {
        return
      }
      if (event.key === 'Escape') {
        setListState((prev) => ({ ...prev, dismissed: true }))
      } else if (active >= 0 && (event.key === 'ArrowUp' || event.key === 'ArrowDown')) {
        const next = (active + (event.key === 'ArrowUp' ? -1 : 1) + matches.length) % matches.length
        setListState((prev) => ({ ...prev, selected: next }))
        list.children[next]?.scrollIntoView({ block: 'nearest' })
      } else if (active >= 0 && (event.key === 'Tab' || (!isMobile && event.key === 'Enter'))) {
        choose(matches[active], event.key === 'Tab')
      } else {
        return
      }
      event.preventDefault()
      event.stopPropagation()
    }
    input.addEventListener('keydown', onKeyDown)
    return () => {
      input.removeEventListener('keydown', onKeyDown)
      input.removeAttribute('aria-controls')
      input.removeAttribute('aria-activedescendant')
    }
  })

  if (!mounted || (!displayMatches.length && !displayHint)) {
    return null
  }
  return (
    <div
      data-slash-commands
      aria-hidden={!open || undefined}
      className={clsx(
        styles.commandPanel,
        isSession && styles.commandPanelFloating,
        visible && styles.commandPanelVisible
      )}
      onMouseDown={(event) => event.preventDefault()}
    >
      <div aria-hidden="true" className={styles.commandFrost} />
      <div
        className={styles.commandSlotClip}
        style={!isSession ? { height: visible ? contentHeight : 0 } : undefined}
      >
        <div
          ref={listRef}
          id={id}
          role={displayHint ? 'status' : 'listbox'}
          aria-label={t('slashCommands')}
          className={clsx(
            styles.commandList,
            scrollMask === 'bottom' && styles.commandListOverflow,
            scrollMask === 'top' && styles.commandListOverflowTop,
            scrollMask === 'both' && styles.commandListOverflowBoth
          )}
          onScroll={measure}
        >
          {displayHint ? <div className={styles.commandHint}>{displayHint}</div> : null}
          {displayMatches.map((item, index) => (
            <button
              key={item.text}
              type="button"
              role="option"
              id={id + '-' + index}
              aria-selected={open && index === active}
              aria-disabled={!item.enabled || undefined}
              tabIndex={-1}
              className={clsx(styles.commandOption, !item.enabled && styles.commandOptionDisabled)}
              onClick={() => open && choose(item)}
            >
              <strong>{item.text}</strong>
              {item.modeError && <small>{t(item.modeError)}</small>}
            </button>
          ))}
        </div>
      </div>
    </div>
  )
}
