import clsx from 'clsx'
import { useIsMobile } from '../../app/viewport.js'
import { useTranslate, type TranslationKey } from '../../i18n/index.js'
import {
  setToolAppGuideEnabled,
  setToolBalanceEnabled,
  setToolCurrentTimeEnabled,
  setToolDrawImageEnabled,
  setToolImageGenerationEnabled,
  setToolReadLinkEnabled,
  setToolRenderHtmlEnabled,
  setToolWritingLengthEnabled,
  useSettings,
} from '../../services/settings.js'
import { Switch } from '../base/Switch.js'
import { InfoModalButton } from './InfoModalButton.js'
import styles from './Settings.module.css'

type ToolSettingKey =
  | 'toolReadLinkEnabled'
  | 'toolCurrentTimeEnabled'
  | 'toolBalanceEnabled'
  | 'toolAppGuideEnabled'
  | 'toolDrawImageEnabled'
  | 'toolImageGenerationEnabled'
  | 'toolWritingLengthEnabled'
  | 'toolRenderHtmlEnabled'

type ToolSettingItem = {
  settingId: string
  key: ToolSettingKey
  labelKey: TranslationKey
  descKey: TranslationKey
  onChange: (enabled: boolean) => void
}

type ToolSettingGroup = {
  id: string
  titleKey: TranslationKey
  items: readonly ToolSettingItem[]
}

const TOOL_SETTING_GROUPS: readonly ToolSettingGroup[] = [
  {
    id: 'fast',
    titleKey: 'settingsToolGroupFast',
    items: [
      {
        settingId: 'toolReadLink',
        key: 'toolReadLinkEnabled',
        labelKey: 'settingsToolReadLink',
        descKey: 'settingsToolReadLinkDesc',
        onChange: setToolReadLinkEnabled,
      },
      {
        settingId: 'toolCurrentTime',
        key: 'toolCurrentTimeEnabled',
        labelKey: 'settingsToolCurrentTime',
        descKey: 'settingsToolCurrentTimeDesc',
        onChange: setToolCurrentTimeEnabled,
      },
      {
        settingId: 'toolBalance',
        key: 'toolBalanceEnabled',
        labelKey: 'settingsToolBalance',
        descKey: 'settingsToolBalanceDesc',
        onChange: setToolBalanceEnabled,
      },
      {
        settingId: 'toolAppGuide',
        key: 'toolAppGuideEnabled',
        labelKey: 'settingsToolAppGuide',
        descKey: 'settingsToolAppGuideDesc',
        onChange: setToolAppGuideEnabled,
      },
      {
        settingId: 'toolDrawImage',
        key: 'toolDrawImageEnabled',
        labelKey: 'settingsToolDrawImage',
        descKey: 'settingsToolDrawImageDesc',
        onChange: setToolDrawImageEnabled,
      },
      {
        settingId: 'toolImageGeneration',
        key: 'toolImageGenerationEnabled',
        labelKey: 'settingsToolImageGeneration',
        descKey: 'settingsToolImageGenerationDesc',
        onChange: setToolImageGenerationEnabled,
      },
      {
        settingId: 'toolWritingLength',
        key: 'toolWritingLengthEnabled',
        labelKey: 'settingsToolWritingLength',
        descKey: 'settingsToolWritingLengthDesc',
        onChange: setToolWritingLengthEnabled,
      },
    ],
  },
  {
    id: 'global',
    titleKey: 'settingsToolGroupGlobal',
    items: [
      {
        settingId: 'toolRenderHtml',
        key: 'toolRenderHtmlEnabled',
        labelKey: 'settingsToolRenderHtml',
        descKey: 'settingsToolRenderHtmlDesc',
        onChange: setToolRenderHtmlEnabled,
      },
    ],
  },
]

/** 「工具」设置子页：按模式与类别分组管理内置工具与自动触发能力 */
export const ChatToolsPage = () => {
  const t = useTranslate()
  const isMobile = useIsMobile()
  const toolReadLinkEnabled = useSettings((state) => state.toolReadLinkEnabled)
  const toolCurrentTimeEnabled = useSettings((state) => state.toolCurrentTimeEnabled)
  const toolBalanceEnabled = useSettings((state) => state.toolBalanceEnabled)
  const toolAppGuideEnabled = useSettings((state) => state.toolAppGuideEnabled)
  const toolDrawImageEnabled = useSettings((state) => state.toolDrawImageEnabled)
  const toolImageGenerationEnabled = useSettings((state) => state.toolImageGenerationEnabled)
  const toolWritingLengthEnabled = useSettings((state) => state.toolWritingLengthEnabled)
  const toolRenderHtmlEnabled = useSettings((state) => state.toolRenderHtmlEnabled)

  const values: Record<ToolSettingKey, boolean> = {
    toolReadLinkEnabled,
    toolCurrentTimeEnabled,
    toolBalanceEnabled,
    toolAppGuideEnabled,
    toolDrawImageEnabled,
    toolImageGenerationEnabled,
    toolWritingLengthEnabled,
    toolRenderHtmlEnabled,
  }

  const renderItem = (item: ToolSettingItem) => {
    const label = t(item.labelKey)
    const description = t(item.descKey)
    const checked = values[item.key]

    if (isMobile) {
      return (
        <div
          key={item.settingId}
          data-setting-id={item.settingId}
          className={clsx(styles.cell, styles.switchHeader)}
        >
          <div className={styles.labelRow}>
            <span className={styles.label}>{label}</span>
            <InfoModalButton ariaLabel={label} description={description} />
          </div>
          <Switch checked={checked} ariaLabel={label} onChange={item.onChange} />
        </div>
      )
    }

    return (
      <div
        key={item.settingId}
        data-setting-id={item.settingId}
        className={clsx(styles.cell, styles.row)}
      >
        <div className={styles.text}>
          <div className={styles.labelRow}>
            <span className={styles.label}>{label}</span>
            <InfoModalButton ariaLabel={label} description={description} />
          </div>
        </div>
        <Switch checked={checked} ariaLabel={label} onChange={item.onChange} />
      </div>
    )
  }

  if (isMobile) {
    return (
      <div className={clsx(styles.content, styles.mobileLocationContent)}>
        {TOOL_SETTING_GROUPS.map((group) => (
          <section key={group.id} className={styles.mobileGroup}>
            <div className={styles.mobileGroupTitle}>{t(group.titleKey)}</div>
            <div className={styles.mobileCard}>{group.items.map(renderItem)}</div>
          </section>
        ))}
      </div>
    )
  }

  return (
    <div className={styles.desktopSubScroll}>
      {TOOL_SETTING_GROUPS.map((group) => (
        <section key={group.id} className={styles.desktopGroup}>
          <div className={styles.desktopGroupTitle}>{t(group.titleKey)}</div>
          {group.items.map(renderItem)}
        </section>
      ))}
    </div>
  )
}
