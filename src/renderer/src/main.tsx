import * as React from 'react'
import { createRoot } from 'react-dom/client'
import { App } from './App'
import { installCsp } from './lib/csp'
import { setCspNonce } from './lib/nonce'
import './styles/index.css'

// 页面级 CSP 必须在任何脚本插入之前安装；快速预览 iframe 里的可信脚本要带上同一个 nonce
setCspNonce(installCsp())

const container = document.getElementById('root')
if (!container) throw new Error('缺少 #root 容器')

createRoot(container).render(
  <React.StrictMode>
    <App />
  </React.StrictMode>
)
