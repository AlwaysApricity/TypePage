import type { TypePageApi } from '@shared/ipc'

declare global {
  interface Window {
    typepage: TypePageApi
  }
}

export {}
