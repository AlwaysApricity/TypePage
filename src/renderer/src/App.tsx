import { t } from '@shared/i18n'
import { getLocale, setLocale } from '@shared/i18n'
import * as React from 'react'
import * as TooltipPrimitive from '@radix-ui/react-tooltip'
import { useAppearance } from './components/Appearance'
import { AboutDialog } from './components/AboutDialog'
import { OpeningOverlay } from './components/OpeningOverlay'
import { StartPage } from './components/StartPage'
import { Toasts } from './components/Toasts'
import { Workbench } from './components/Workbench'
import { useAppStore } from './store/app'

setLocale(localStorage.getItem('language'))

function hasFiles(event: React.DragEvent): boolean {
  return Array.from(event.dataTransfer.types).includes('Files')
}

class ErrorBoundary extends React.Component<{ children: React.ReactNode }, { message: string | null }> {
  override state: { message: string | null } = { message: null }

  static getDerivedStateFromError(error: unknown): { message: string } {
    return { message: error instanceof Error ? error.message : String(error) }
  }

  override render(): React.ReactNode {
    if (!this.state.message) return this.props.children
    return (
      <div className="flex h-full flex-col items-center justify-center gap-3 bg-canvas p-8 text-center">
        <p className="text-base font-medium text-ink">{t('界面出现了问题')}</p>
        <p className="max-w-md break-words text-sm text-ink-2">{this.state.message}</p>
        <button
          type="button"
          onClick={() => window.location.reload()}
          className="h-9 rounded border border-line bg-paper px-3.5 text-sm text-ink hover:bg-canvas focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand/40"
        >
          {t('重新加载')}
        </button>
      </div>
    )
  }
}

/** 整个窗口的拖放接收区：拖入 EPUB 或 TXT 即打开，失败时保留当前书籍 */
function Shell({ children }: { children: React.ReactNode }): React.JSX.Element {
  const dropActive = useAppStore((s) => s.dropActive)
  const setDropActive = useAppStore((s) => s.setDropActive)
  const openDropped = useAppStore((s) => s.openDropped)

  return (
    <div
      className="relative h-full"
      onDragOver={(event) => {
        if (!hasFiles(event)) return
        event.preventDefault()
        if (!dropActive) setDropActive(true)
      }}
      onDragLeave={(event) => {
        if (event.currentTarget.contains(event.relatedTarget as Node | null)) return
        setDropActive(false)
      }}
      onDrop={(event) => {
        if (!hasFiles(event)) return
        event.preventDefault()
        setDropActive(false)
        const files = Array.from(event.dataTransfer.files)
        if (files.length > 0) void openDropped(files)
      }}
    >
      {children}
      {dropActive ? (
        <div className="pointer-events-none absolute inset-2 z-30 flex items-center justify-center rounded-lg border-2 border-dashed border-brand bg-brand-soft/70">
          <p className="text-sm font-medium text-brand">{t('松开鼠标，打开这本书')}</p>
        </div>
      ) : null}
    </div>
  )
}

export function App(): React.JSX.Element {
  useAppearance()
  const [locale, changeLanguage] = React.useState(getLocale)
  React.useEffect(() => {
    const update = (): void => changeLanguage(getLocale())
    window.addEventListener('typepage-locale', update)
    return () => window.removeEventListener('typepage-locale', update)
  }, [])
  React.useLayoutEffect(() => {
    document.documentElement.lang = locale
    void window.typepage.setLanguage(locale)
  }, [locale])
  const initialized = useAppStore((s) => s.initialized)
  const book = useAppStore((s) => s.book)

  React.useEffect(() => {
    void useAppStore.getState().init()
  }, [])

  React.useEffect(() => {
    const offMenu = window.typepage.onMenuAction((action) => useAppStore.getState().handleMenuAction(action))
    const offProgress = window.typepage.onProgress((event) => useAppStore.getState().handleProgress(event))
    return () => {
      offMenu()
      offProgress()
    }
  }, [])

  return (
    <ErrorBoundary>
      <TooltipPrimitive.Provider delayDuration={350}>
        <Shell key={locale}>
          {initialized ? (
            book ? (
              <Workbench key={book.bookId} />
            ) : (
              <StartPage />
            )
          ) : (
            <div className="flex h-full items-center justify-center bg-canvas">
              <span className="text-sm text-ink-2">{t('正在启动…')}</span>
            </div>
          )}
        </Shell>
        <OpeningOverlay />
        <Toasts />
        <AboutDialog />
      </TooltipPrimitive.Provider>
    </ErrorBoundary>
  )
}
