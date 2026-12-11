type LocalBackupBridge = { listAutoBackups?: () => string }

export type LocalBackup = { name: string; size: number }

const getBridge = () => (window as Window & { AndroidHost?: LocalBackupBridge }).AndroidHost

/**
 * 本机已有的自动备份（新的在前）。原生壳未提供该能力时返回空数组。
 * 只用于判断"库空了但有备份可恢复"，不做任何文件读写。
 */
export const listLocalBackups = (): LocalBackup[] => {
  try {
    const raw = getBridge()?.listAutoBackups?.()
    if (!raw) {
      return []
    }
    const parsed: unknown = JSON.parse(raw)
    if (!Array.isArray(parsed)) {
      return []
    }
    return parsed.flatMap((item) => {
      if (!item || typeof item !== 'object') {
        return []
      }
      const { name, size } = item as { name?: unknown; size?: unknown }
      return typeof name === 'string' && name.length > 0 && name.length <= 80
        ? [{ name, size: typeof size === 'number' && size > 0 ? size : 0 }]
        : []
    })
  } catch {
    return []
  }
}
