import type { ReactNode } from 'react'
import type { TranslationKey } from '../../i18n/index.js'
import type { ChatMode } from '../../services/settings.js'
import {
  IconBoltFill16,
  IconBoltOutline16,
  IconDiamondFill16,
  IconDiamondOutline16,
  IconDocumentOutline16,
} from '../base/icons.js'

export interface ChatModeMeta {
  value: ChatMode
  labelKey: TranslationKey
  titleKey: TranslationKey
  switchTitleKey: TranslationKey
  hintKey: TranslationKey
  icon: ReactNode
  outlineIcon: ReactNode
}

export const CHAT_MODE_OPTIONS: readonly ChatModeMeta[] = [
  {
    value: 'fast',
    labelKey: 'chatModeFast',
    titleKey: 'welcomeModeTitleFast',
    switchTitleKey: 'sessionModeSwitchTitleFast',
    hintKey: 'chatModeFastHint',
    icon: <IconBoltFill16 />,
    outlineIcon: <IconBoltOutline16 />,
  },
  {
    value: 'expert',
    labelKey: 'chatModeExpert',
    titleKey: 'welcomeModeTitleExpert',
    switchTitleKey: 'sessionModeSwitchTitleExpert',
    hintKey: 'chatModeExpertHint',
    icon: <IconDiamondFill16 />,
    outlineIcon: <IconDiamondOutline16 />,
  },
  {
    value: 'rp',
    labelKey: 'chatModeRp',
    titleKey: 'welcomeModeTitleRp',
    switchTitleKey: 'sessionModeSwitchTitleRp',
    hintKey: 'chatModeRpHint',
    icon: <IconDocumentOutline16 />,
    outlineIcon: <IconDocumentOutline16 />,
  },
]

export const getChatModeMeta = (mode: ChatMode): ChatModeMeta =>
  CHAT_MODE_OPTIONS.find((item) => item.value === mode) ?? CHAT_MODE_OPTIONS[0]
