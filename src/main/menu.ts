import { Menu, type MenuItemConstructorOptions } from 'electron'
import { t } from '@shared/i18n'
import type { MenuAction } from '@shared/types'

/**
 * 应用菜单。Windows 上按左 Alt 弹出，macOS 上为系统应用菜单。
 * 所有自定义项都转成 MenuAction 发给界面，由界面决定是否可用。
 */
export function buildAppMenu(send: (action: MenuAction) => void, withAccelerators = true): Menu {
  const isMac = process.platform === 'darwin'
  const item = (label: string, action: MenuAction, accelerator?: string): MenuItemConstructorOptions => ({
    label,
    accelerator: withAccelerators ? accelerator : undefined,
    click: () => send(action)
  })

  const fileMenu: MenuItemConstructorOptions = {
    label: t('文件'),
    submenu: [
      item(t('打开电子书…'), 'open', 'CmdOrCtrl+O'),
      item(t('批量转换'), 'batch', 'CmdOrCtrl+Shift+B'),
      item(t('打开示例书'), 'openSample', 'CmdOrCtrl+Shift+O'),
      { type: 'separator' },
      item(t('导出 PDF…'), 'export', 'CmdOrCtrl+E'),
      item(t('关闭书籍'), 'closeBook', 'CmdOrCtrl+Shift+W'),
      { type: 'separator' },
      isMac ? { role: 'close', label: t('关闭窗口') } : { role: 'quit', label: t('退出') }
    ]
  }

  const editMenu: MenuItemConstructorOptions = {
    label: t('编辑'),
    submenu: [
      item(t('撤销'), 'undo', 'CmdOrCtrl+Z'),
      item(t('重做'), 'redo', 'CmdOrCtrl+Shift+Z'),
      { type: 'separator' },
      { role: 'cut', label: t('剪切') },
      { role: 'copy', label: t('复制') },
      { role: 'paste', label: t('粘贴') },
      { role: 'selectAll', label: t('全选') }
    ]
  }

  const viewMenu: MenuItemConstructorOptions = {
    label: t('视图'),
    submenu: [
      item(t('快速预览'), 'quickPreview', 'CmdOrCtrl+1'),
      item(t('PDF 预览'), 'pdfPreview', 'CmdOrCtrl+2'),
      { type: 'separator' },
      item(t('放大'), 'zoomIn', 'CmdOrCtrl+Plus'),
      item(t('缩小'), 'zoomOut', 'CmdOrCtrl+-'),
      item(t('实际大小'), 'zoomReset', 'CmdOrCtrl+0'),
      item(t('适合宽度'), 'fitWidth', 'CmdOrCtrl+9'),
      item(t('整页显示'), 'fitPage', 'CmdOrCtrl+8'),
      { type: 'separator' },
      item(t('显示/隐藏目录'), 'toggleToc', 'CmdOrCtrl+B'),
      { type: 'separator' },
      { role: 'togglefullscreen', label: t('切换全屏') }
    ]
  }

  const helpMenu: MenuItemConstructorOptions = {
    label: t('帮助'),
    submenu: [item(t('关于 TypePage'), 'about')]
  }

  const template: MenuItemConstructorOptions[] = []
  if (isMac) {
    template.push({
      label: 'TypePage',
      submenu: [
        { role: 'about', label: t('关于 TypePage') },
        { type: 'separator' },
        { role: 'hide', label: t('隐藏 {0}', 'TypePage') },
        { role: 'hideOthers', label: t('隐藏其他') },
        { role: 'unhide', label: t('显示全部') },
        { type: 'separator' },
        { role: 'quit', label: t('退出 {0}', 'TypePage') }
      ]
    })
  }
  template.push(fileMenu, editMenu, viewMenu)
  if (isMac) template.push({ role: 'windowMenu', label: t('窗口') })
  template.push(helpMenu)

  return Menu.buildFromTemplate(template)
}
