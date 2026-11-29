import './app/compat.js'
import { createRoot } from 'react-dom/client'
import { App } from './app/App.js'
import { ErrorBoundary } from './app/ErrorBoundary.js'
import { setupTheme } from './app/theme.js'
import { reportStorageError } from './services/chat/db.js'
import { ensureKatex } from './services/markdown/katex.js'
import { initPortableData } from './services/portableData.js'
import './app/theme.css'
import './app/global.css'

ensureKatex()
setupTheme()

void initPortableData()
  .catch(reportStorageError('init portable data'))
  .then(() => {
    createRoot(document.getElementById('root') as HTMLElement).render(
      <ErrorBoundary>
        <App />
      </ErrorBoundary>
    )
  })
