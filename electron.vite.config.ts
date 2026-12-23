import { resolve } from 'node:path'
import { defineConfig } from 'electron-vite'
import react from '@vitejs/plugin-react'
import tailwindcss from 'tailwindcss'
import autoprefixer from 'autoprefixer'

const root = __dirname
const shared = resolve(root, 'src/shared')
const rendererSrc = resolve(root, 'src/renderer/src')

export default defineConfig({
  main: {
    resolve: { alias: { '@shared': shared } },
    build: {
      externalizeDeps: true,
      rollupOptions: {
        // 书籍解析放在独立的 utilityProcess 里，主进程入口之外再产出一个解析进程入口
        input: {
          index: resolve(root, 'src/main/index.ts'),
          'book-worker': resolve(root, 'src/main/book-worker.ts')
        }
      }
    }
  },
  preload: {
    build: { externalizeDeps: false },
    resolve: { alias: { '@shared': shared } }
  },
  renderer: {
    root: resolve(root, 'src/renderer'),
    resolve: { alias: { '@shared': shared, '@renderer': rendererSrc } },
    plugins: [react()],
    css: {
      postcss: {
        plugins: [tailwindcss(resolve(root, 'tailwind.config.js')), autoprefixer()]
      }
    },
    build: {
      // PDF.js 的 worker 必须以独立文件存在，不能被内联
      assetsInlineLimit: 0
    }
  }
})
