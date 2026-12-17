type DiagnosticEvent =
  | 'db_upgrade'
  | 'session_inventory'
  | 'session_mismatch'
  | 'session_saved'
  | 'session_deleted'
  | 'session_missing'
  | 'history_replaced'
  | 'history_appended'
  | 'mirror_recovery'
  | 'upload_error'
  | 'document_limit'
  | 'document_ready'
  | 'app_start'
  | 'glass_start'
  | 'glass_preference'
  | 'glass_fallback'
  | 'render_error'
  | 'script_error'
  | 'unhandled_rejection'
  | 'storage_error'
  | 'session_read_error'
  | 'session_write_error'
  | 'api_network_error'
  | 'api_http_error'
  | 'api_stream_error'
  | 'session_store_empty'
  | 'mirror_error'
  | 'storage_memory_mode'
  | 'storage_usage'
  | 'log_export'
  | 'log_export_error'

const numericKeys = [
  'enabled',
  'active',
  'sessionTag',
  'sessions',
  'summaries',
  'mirrors',
  'missingBody',
  'missingIndex',
  'missingMirror',
  'mirrorOnly',
  'restored',
  'messages',
  'files',
  'pending',
  'usageMiB',
  'quotaMiB',
  'previousVersion',
  'dbVersion',
  'documents',
  'duplicates',
  'converted',
  'skipped',
  'sizeKiB',
  'backups',
] as const
const actions = [
  'save',
  'read',
  'list',
  'rename',
  'pin',
  'delete',
  'fork',
  'replace',
  'append',
  'recover',
  'startup',
  'export',
  'inventory',
  'upload',
  'ocr',
  'chat',
  'other',
] as const
const reasons = [
  'QuotaExceededError',
  'AbortError',
  'TimeoutError',
  'InvalidStateError',
  'DataCloneError',
  'UnknownError',
  'NotFoundError',
  'SecurityError',
  'VersionError',
  'ConstraintError',
  'TransactionInactiveError',
  'DataError',
  'ReadOnlyError',
  'TypeError',
  'RangeError',
  'missingBody',
  'missingIndex',
  'missingMirror',
  'mirrorOnly',
  'fileCountLimit',
  'storageLimit',
  'parseFailed',
  'network',
  'http',
  'protocol',
  'stream',
  'ocr',
  'other',
] as const
const glassReasons = ['device', 'recovery', 'gpu', 'init', 'context', 'draw'] as const
type Details = Partial<Record<(typeof numericKeys)[number], number>> & {
  gpu?: string
  glass?: (typeof glassReasons)[number]
  action?: (typeof actions)[number]
  reason?: (typeof reasons)[number]
}

export const diagnosticReason = (error: unknown): Details['reason'] =>
  error instanceof Error && reasons.some((name) => name === error.name)
    ? (error.name as Details['reason'])
    : 'other'

// A device-local, salted correlation tag. Never persist or export the session ID here.
let salt: number | undefined
export const sessionTag = (id: string) => {
  try {
    if (salt === undefined) {
      const key = 'abyss:log-salt'
      const saved = localStorage.getItem(key)
      salt = saved ? Number(saved) : crypto.getRandomValues(new Uint32Array(1))[0]
      if (!saved) {
        localStorage.setItem(key, String(salt))
      }
    }
    let hash = salt
    for (let i = 0; i < id.length; i++) {
      hash = Math.imul(hash ^ id.charCodeAt(i), 16777619)
    }
    return hash >>> 0
  } catch {
    return undefined
  }
}

type DiagnosticBridge = {
  appendDiagnosticDetails?: (
    event: string,
    status: number,
    durationMs: number,
    fields: string
  ) => void
  appendDiagnosticEvent?: (event: string, status: number, durationMs: number) => void
}

const STORAGE_KEY = 'chat-demo:diagnostics'
const MAX_WEB_LOG_LENGTH = 64 * 1024
const REPEAT_DELAY_MS = 5_000
const lastEvent = new Map<DiagnosticEvent, number>()
let webLog: string | undefined

export const readWebDiagnosticLog = () => {
  try {
    webLog ??= (localStorage.getItem(STORAGE_KEY) ?? '').slice(-MAX_WEB_LOG_LENGTH)
  } catch {
    webLog ??= ''
  }
  return webLog
}

/** 只记录约定的事件与数字字段，避免采集异常正文、URL、请求数据或用户标识。 */
export const recordDiagnostic = (
  event: DiagnosticEvent,
  status = 0,
  durationMs = 0,
  details?: Details
) => {
  try {
    const now = Date.now()
    const fields: Details = {}
    if (details) {
      for (const key of numericKeys) {
        const value = details[key]
        if (value !== undefined && Number.isSafeInteger(value) && value >= 0) {
          fields[key] = value
        }
      }
      if (
        details.gpu &&
        /^(adreno|mali|xclipse|immortalis|powervr)-[a-z]{0,3}\d{2,4}[a-z]?$/.test(details.gpu)
      ) {
        fields.gpu = details.gpu
      }
      if (details.glass && glassReasons.includes(details.glass)) {
        fields.glass = details.glass
      }
      if (details.action && actions.includes(details.action)) {
        fields.action = details.action
      }
      if (details.reason && reasons.includes(details.reason)) {
        fields.reason = details.reason
      }
    }
    const previous = details ? undefined : lastEvent.get(event)
    if (previous !== undefined && now - previous >= 0 && now - previous < REPEAT_DELAY_MS) {
      return
    }
    lastEvent.set(event, now)
    const code = Number.isInteger(status) && status >= 100 && status < 600 ? status : 0
    const elapsed = Number.isFinite(durationMs) ? Math.min(86_400_000, Math.round(durationMs)) : 0
    const bridge = (window as Window & { AndroidHost?: DiagnosticBridge }).AndroidHost
    if (bridge?.appendDiagnosticDetails && details) {
      bridge.appendDiagnosticDetails(event, code, elapsed, JSON.stringify(fields))
      return
    }
    if (bridge?.appendDiagnosticEvent) {
      bridge.appendDiagnosticEvent(event, code, elapsed)
      return
    }

    const version = document
      .querySelector('meta[name="application-version"]')
      ?.getAttribute('content')
    const line = JSON.stringify({
      time: new Date(now).toISOString(),
      event,
      source: 'web',
      ...fields,
      ...(/^[\d.]{1,24}$/.test(version ?? '') && { version }),
      ...(code && { status: code }),
      ...(elapsed > 0 && { durationMs: elapsed }),
    })
    webLog = `${readWebDiagnosticLog()}${line}\n`
    if (webLog.length > MAX_WEB_LOG_LENGTH) {
      webLog = webLog.slice(webLog.indexOf('\n', webLog.length - MAX_WEB_LOG_LENGTH) + 1)
    }
    localStorage.setItem(STORAGE_KEY, webLog)
  } catch {
    // 诊断功能不能影响业务或错误处理。
  }
}

export const startDiagnostics = () => {
  recordDiagnostic('app_start')
  window.addEventListener('error', () => recordDiagnostic('script_error'))
  window.addEventListener('unhandledrejection', () => recordDiagnostic('unhandled_rejection'))
}
