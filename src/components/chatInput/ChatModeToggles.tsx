import clsx from 'clsx'
import { memo, useLayoutEffect, useRef } from 'react'
import { useTranslate } from '../../i18n/index.js'
import { changeSessionModeSettings, useChatStore } from '../../services/chat/store.js'
import {
  setSearch,
  setThinking,
  usesBypassSearch,
  useSettings,
  type ChatMode,
} from '../../services/settings.js'
import { IconGlobeLanguageOutline14, IconThinkOutline14 } from '../base/icons.js'
import { LiquidGlassToggleSurface } from '../base/LiquidGlassToggleSurface.js'
import { Tooltip } from '../base/Tooltip.js'
import styles from './ChatInput.module.css'

export const ChatModeToggles = memo(function ChatModeToggles({
  mode,
  sessionId = null,
  disabled = false,
}: { mode: ChatMode; sessionId?: string | null; disabled?: boolean }) {
  const t = useTranslate()
  const defaultThinking = useSettings((state) => state.thinking)
  const defaultSearch = useSettings((state) => state.search)
  const showSearch = useSettings((state) => mode !== 'rp' || state.toolRpBypassSearchEnabled)
  const options = useChatStore((state) =>
    sessionId === null ? undefined : state.sessionCache[sessionId]?.modeSettings?.[mode]
  )
  const thinking = options?.thinking ?? defaultThinking
  const search = options?.search ?? defaultSearch
  const togglesRef = useRef<HTMLDivElement>(null)
  const shownBypass = usesBypassSearch(mode)
  const localSettings = sessionId !== null && (options !== undefined || mode === 'rp')

  useLayoutEffect(() => {
    const toggles = togglesRef.current
    if (!toggles) {
      return
    }

    const updateLabels = () => {
      toggles.classList.remove(styles.collapsedToggles)
      toggles.classList.toggle(styles.collapsedToggles, toggles.scrollWidth > toggles.clientWidth)
    }

    updateLabels()
    const observer = new ResizeObserver(updateLabels)
    observer.observe(toggles)
    return () => observer.disconnect()
  }, [showSearch, shownBypass, t])

  const smartLabel = t('search')
  const bypassLabel = t('bypassSearch')
  const activeSearchLabel = shownBypass ? bypassLabel : smartLabel

  return (
    <div ref={togglesRef} className={styles.toggles}>
      <Tooltip content={t('deactivatedThinkTooltip')}>
        <button
          type="button"
          className={clsx(styles.toggle, thinking && styles.selected)}
          aria-label={t('thinkingSwitch')}
          aria-pressed={thinking}
          disabled={disabled}
          // 保持焦点，避免切换开关时收起输入法。
          onMouseDown={(event) => event.preventDefault()}
          onClick={() => {
            if (localSettings) {
              changeSessionModeSettings(sessionId, mode, { thinking: !thinking })
            } else {
              setThinking(!thinking)
            }
          }}
        >
          <LiquidGlassToggleSurface checked={thinking} />
          <IconThinkOutline14 active={thinking} />
          <span className={styles.toggleLabel}>{t('thinkingSwitch')}</span>
        </button>
      </Tooltip>
      {showSearch && (
        <Tooltip content={t(shownBypass ? 'bypassSearchTooltip' : 'deactivatedSearchTooltip')}>
          <button
            type="button"
            className={clsx(styles.toggle, search && styles.selected)}
            aria-label={activeSearchLabel}
            aria-pressed={search}
            disabled={disabled}
            onMouseDown={(event) => event.preventDefault()}
            onClick={() => {
              if (localSettings) {
                changeSessionModeSettings(sessionId, mode, { search: !search })
              } else {
                setSearch(!search)
              }
            }}
          >
            <LiquidGlassToggleSurface checked={search} />
            <IconGlobeLanguageOutline14 active={search} />
            <span className={clsx(styles.toggleLabel, styles.searchLabelSwap)}>
              <span
                aria-hidden={shownBypass}
                className={clsx(
                  styles.searchLabelText,
                  shownBypass ? styles.searchLabelExitUp : styles.searchLabelActive
                )}
              >
                {smartLabel}
              </span>
              <span
                aria-hidden={!shownBypass}
                className={clsx(
                  styles.searchLabelText,
                  shownBypass ? styles.searchLabelActive : styles.searchLabelExitDown
                )}
              >
                {bypassLabel}
              </span>
            </span>
          </button>
        </Tooltip>
      )}
    </div>
  )
})
