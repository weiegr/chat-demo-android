import './app/compat.js'
import { createRoot } from 'react-dom/client'
import { App } from './app/App.js'
import { ErrorBoundary } from './app/ErrorBoundary.js'
import { setupTheme } from './app/theme.js'
import { setupFontScale } from './app/fontScale.js'
import { setupGlassGuard } from './app/glassGuard.js'
import { setupPerfTier } from './app/perfTier.js'
import { reportStorageError } from './services/chat/db.js'
import { initChat } from './services/chat/store.js'
import { initChatBackgrounds } from './services/chatBackground.js'
import { startDiagnostics } from './services/diagnostics.js'
import { initPortableData } from './services/portableData.js'
import './app/theme.css'
import './app/global.css'

startDiagnostics()
setupPerfTier()
setupTheme()
setupFontScale()

void initPortableData()
  .catch((error: unknown) => {
    reportStorageError('init portable data')(error)
    // 迁移失败时仍可通过原有存储显示用户的背景。
    void initChatBackgrounds()
  })
  .then(() => {
    // 先确定快照版本，再让会话摘要读取与 React 首次挂载并行。
    setupGlassGuard()
    void initChat()
    createRoot(document.getElementById('root') as HTMLElement).render(
      <ErrorBoundary>
        <App />
      </ErrorBoundary>
    )
  })
