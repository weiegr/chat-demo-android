type DiagnosticEvent =
  | 'app_start'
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

type DiagnosticBridge = {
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
export const recordDiagnostic = (event: DiagnosticEvent, status = 0, durationMs = 0) => {
  try {
    const now = Date.now()
    const previous = lastEvent.get(event)
    if (previous !== undefined && now - previous >= 0 && now - previous < REPEAT_DELAY_MS) {
      return
    }
    lastEvent.set(event, now)
    const code = Number.isInteger(status) && status >= 100 && status < 600 ? status : 0
    const elapsed = Number.isFinite(durationMs) ? Math.min(86_400_000, Math.round(durationMs)) : 0
    const bridge = (window as Window & { AndroidHost?: DiagnosticBridge }).AndroidHost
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
