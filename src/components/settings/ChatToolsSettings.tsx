import clsx from 'clsx'
import { useIsMobile } from '../../app/viewport.js'
import { useTranslate, type TranslationKey } from '../../i18n/index.js'
import {
  setAllowAiLocation,
  setToolAppGuideEnabled,
  setToolBalanceEnabled,
  setToolCurrentTimeEnabled,
  setToolDrawImageEnabled,
  setToolImageGenerationEnabled,
  setToolReadLinkEnabled,
  setToolRenderHtmlEnabled,
  setToolRpBypassSearchEnabled,
  setToolRpCompressionEnabled,
  setToolWritingLengthEnabled,
  useSettings,
} from '../../services/settings.js'
import { Switch } from '../base/Switch.js'
import { InfoModalButton } from './InfoModalButton.js'
import styles from './Settings.module.css'
import {
  openDeviceLocationSettings,
  requestPreciseLocationPermission,
} from '../../services/geolocation.js'

type ToolSettingKey =
  | 'toolReadLinkEnabled'
  | 'toolCurrentTimeEnabled'
  | 'allowAiLocation'
  | 'toolBalanceEnabled'
  | 'toolAppGuideEnabled'
  | 'toolDrawImageEnabled'
  | 'toolImageGenerationEnabled'
  | 'toolWritingLengthEnabled'
  | 'toolRpBypassSearchEnabled'
  | 'toolRpCompressionEnabled'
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

/** 与位置设置页一致：打开开关就请求系统定位权限，被系统拒绝时引导去设置页 */
const toggleAiLocation = (enabled: boolean) => {
  setAllowAiLocation(enabled)
  if (!enabled) {
    return
  }
  void requestPreciseLocationPermission().then((result) => {
    if (result.blockedUpgrade && !result.fineGranted) {
      openDeviceLocationSettings()
    }
  })
}

const compressionTool: ToolSettingItem = {
  settingId: 'toolRpCompression',
  key: 'toolRpCompressionEnabled',
  labelKey: 'settingsToolRpCompression',
  descKey: 'settingsToolRpCompressionDesc',
  onChange: setToolRpCompressionEnabled,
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
        settingId: 'toolLocation',
        key: 'allowAiLocation',
        labelKey: 'settingsToolLocation',
        descKey: 'settingsToolLocationDesc',
        onChange: toggleAiLocation,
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
    id: 'rp',
    titleKey: 'settingsToolGroupRp',
    items: [
      {
        settingId: 'toolRpBypassSearch',
        key: 'toolRpBypassSearchEnabled',
        labelKey: 'bypassSearch',
        descKey: 'settingsToolRpBypassSearchDesc',
        onChange: setToolRpBypassSearchEnabled,
      },
      compressionTool,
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
  const renderItem = (item: ToolSettingItem) => <ToolSwitch key={item.settingId} item={item} />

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

export const CompressionToolSwitch = () => <ToolSwitch item={compressionTool} />

function ToolSwitch({ item }: { item: ToolSettingItem }) {
  const isMobile = useIsMobile()
  const t = useTranslate()
  const label = t(item.labelKey)
  const description = t(item.descKey)
  const checked = useSettings((state) => state[item.key])

  if (isMobile) {
    return (
      <div data-setting-id={item.settingId} className={clsx(styles.cell, styles.switchHeader)}>
        <div className={styles.labelRow}>
          <span className={styles.label}>{label}</span>
          <InfoModalButton ariaLabel={label} description={description} />
        </div>
        <Switch checked={checked} ariaLabel={label} onChange={item.onChange} />
      </div>
    )
  }

  return (
    <div data-setting-id={item.settingId} className={clsx(styles.cell, styles.row)}>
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
