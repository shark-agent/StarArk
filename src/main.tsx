import React from 'react'
import ReactDOM from 'react-dom/client'
import App from './App'
import ErrorBoundary from './components/ErrorBoundary'
import './styles/remix-font.css'
import './index.css'
import { ThemeProvider } from './theme/ThemeContext'
import { initializeTheme } from './theme/themeStore'

// Restore appearance before the first React render.
initializeTheme()

ReactDOM.createRoot(document.getElementById('root')!).render(
  <React.StrictMode>
    <ThemeProvider>
      <ErrorBoundary name="StarArk 全局工作台">
        <App />
      </ErrorBoundary>
    </ThemeProvider>
  </React.StrictMode>,
)
