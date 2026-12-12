import type { ChatMode, useSettings } from '../settings.js'

export const utilityCommands = [
  { zh: '/时间', en: '/time', name: 'get_current_time', setting: 'toolCurrentTimeEnabled' },
  { zh: '/余额', en: '/balance', name: 'get_balance', setting: 'toolBalanceEnabled' },
  { zh: '/应用功能文档', en: '/app-guide', name: 'get_app_guide', setting: 'toolAppGuideEnabled' },
  {
    zh: '/压缩上下文',
    en: '/compress',
    name: 'compress_context',
    setting: 'toolRpCompressionEnabled',
  },
] as const

export const commandModeError = (mode: ChatMode, rpOnly: boolean) => {
  if (rpOnly) {
    return mode === 'rp' ? undefined : 'slashRpOnly'
  }
  return mode === 'fast' ? undefined : 'slashFastOnly'
}

export const parseUtilityCommand = (text: string) => {
  const value = text.trim()
  if (!value.startsWith('/')) {
    return
  }
  const token = value.split(/\s/u, 1)[0].toLowerCase()
  const command = utilityCommands.find(({ zh, en }) => token === zh || token === en)
  if (!command) {
    return
  }
  const topic = value.slice(token.length).trim()
  if (topic && command.name !== 'get_app_guide') {
    return
  }
  return { ...command, topic }
}

export const utilityCommandError = (
  command: NonNullable<ReturnType<typeof parseUtilityCommand>>,
  mode: ChatMode,
  settings: ReturnType<typeof useSettings.getState>,
  hasAttachments: boolean
) => {
  const modeError = commandModeError(mode, command.name === 'compress_context')
  if (modeError) {
    return modeError
  }
  if (!settings[command.setting]) {
    return 'slashToolDisabled'
  }
  if (hasAttachments) {
    return 'slashTextOnly'
  }
  if (command.name === 'get_app_guide' && !command.topic) {
    return 'slashGuideQuestion'
  }
  return undefined
}
