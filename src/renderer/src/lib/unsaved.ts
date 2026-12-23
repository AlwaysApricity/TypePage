import { useLayoutEffect } from 'react'

/** Let the main window ask before an OS close drops a pending chapter or cover edit. */
export function useUnsavedChanges(dirty: boolean): void {
  useLayoutEffect(() => {
    if (!dirty) return
    const prevent = (event: BeforeUnloadEvent): void => {
      event.preventDefault()
      event.returnValue = true
    }
    window.addEventListener('beforeunload', prevent)
    return () => window.removeEventListener('beforeunload', prevent)
  }, [dirty])
}
