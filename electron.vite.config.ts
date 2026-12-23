import { resolve } from 'node:path'
import { defineConfig, externalizeDepsPlugin } from 'electron-vite'
import react from '@vitejs/plugin-react'
import tailwindcss from 'tailwindcss'
import autoprefixer from 'autoprefixer'

const root = __dirname
const shared = resolve(root, 'src/shared')
const rendererSrc = resolve(root, 'src/renderer/src')

export default defineConfig({
  main: {
    plugins: [externalizeDepsPlugin()],
    resolve: { alias: { '@shared': shared } }
  },
  preload: {
    plugins: [externalizeDepsPlugin()],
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
