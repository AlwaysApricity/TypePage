import { t } from '@shared/i18n'
import * as React from 'react'
import icon from '../../../../resources/icon.svg'
import { ArrowLeft, Layers3, BookImage, BookOpenText, FileText, PenLine, FileDown, FolderOpen, Redo2, SlidersHorizontal, Undo2 } from 'lucide-react'
import { truncateMiddle } from '@shared/util/text'
import { shortcut } from '../lib/shortcut'
import { useBatch } from '../store/batch'
import { useAppStore } from '../store/app'
import { Appearance } from './Appearance'
import { PresetMenu } from './PresetMenu'
import { Button, IconButton, Segmented, Spinner, Tip } from './ui/primitives'

const ICON = 'h-[17px] w-[17px]'

export function Toolbar({
  onEdit,
  onDetails,
  compact,
  narrow,
  inspectorOpen,
  onToggleInspector
}: {
  onEdit: () => void
  onDetails: () => void
  compact: boolean
  narrow: boolean
  inspectorOpen: boolean
  onToggleInspector: () => void
}): React.JSX.Element {
  const book = useAppStore((s) => s.book)
  const mode = useAppStore((s) => s.mode)
  const exporting = useAppStore((s) => s.exporting)
  const canUndo = useAppStore((s) => s.history.past.length > 0)
  const canRedo = useAppStore((s) => s.history.future.length > 0)
  const openDialog = useAppStore((s) => s.openDialog)
  const undo = useAppStore((s) => s.undo)
  const redo = useAppStore((s) => s.redo)
  const setMode = useAppStore((s) => s.setMode)
  const exportPdf = useAppStore((s) => s.exportPdf)

  const title = book ? book.metadata.title || book.fileName : 'TypePage'
  const fullTitle = book ? `${title}${book.metadata.author ? ` · ${book.metadata.author}` : ''}` : 'TypePage'

  return (
    <header className="tp-titlebar tp-header grid h-[62px] shrink-0 grid-cols-[minmax(0,1fr)_auto_minmax(0,1fr)] items-center gap-2 border-b border-line bg-toolbar px-3">
      <div className="flex min-w-0 items-center gap-1">
        <IconButton label={t('回到首页')} onClick={() => void useAppStore.getState().closeBook()}><ArrowLeft size={18} /></IconButton>
        <img src={icon} className="tp-title-icon mx-1 hidden h-8 w-8 min-[840px]:block" alt="TypePage" />
        <Tip label={fullTitle} side="bottom">
          <div className="mr-2 min-w-0 flex-1">
            <span data-testid="book-title" className="block truncate text-base font-semibold text-ink">
              {truncateMiddle(title, 48)}
            </span>
            <span className="block truncate text-[11px] font-medium text-ink-2">
              {book?.format.toUpperCase()} · {book?.metadata.author || 'TypePage'}
            </span>
          </div>
        </Tip>
        <Tip label={t('打开电子书')} shortcut={shortcut('O')}>
          <Button variant="ghost" size="icon" onClick={() => void openDialog()} aria-label={t('打开电子书')}>
            <FolderOpen className={ICON} />
          </Button>
        </Tip>
        <IconButton label={t('批量转换')} disabled={exporting} onClick={() => useBatch.getState().show()}><Layers3 className={ICON}/></IconButton>
        <div className="mx-1 h-4 w-px shrink-0 bg-line" />
        <IconButton label={t('撤销')} shortcut={shortcut('Z')} disabled={!canUndo} disabledReason={t('没有可撤销的操作')} onClick={undo}>
          <Undo2 className={ICON} />
        </IconButton>
        <IconButton label={t('重做')} shortcut={shortcut('Z', { shift: true })} disabled={!canRedo} disabledReason={t('没有可重做的操作')} onClick={redo}>
          <Redo2 className={ICON} />
        </IconButton>
      </div>

      <Segmented
        ariaLabel={t('预览方式')}
        value={mode}
        onChange={setMode}
        options={[
          { value: 'quick', label: <span className="flex items-center justify-center gap-1.5"><BookOpenText size={16}/><span className="tp-mode-label hidden min-[960px]:inline">{t('快速预览')}</span></span>, title: t('快速预览') + ' (' + shortcut('1') + ')' },
          { value: 'pdf', label: <span className="flex items-center justify-center gap-1.5"><FileText size={16}/><span className="tp-mode-label hidden min-[960px]:inline">{t('PDF 预览')}</span></span>, title: t('PDF 预览') + ' (' + shortcut('2') + ')' }
        ]}
      />

      <div className="flex min-w-0 items-center justify-end gap-1.5">
        <Button onClick={onEdit} aria-label={t('编辑章节')} title={t('编辑章节')} variant="ghost" size={compact ? 'icon' : 'sm'} className="shrink-0">
          <PenLine className={ICON}/><span className="hidden xl:inline">{t('编辑章节')}</span>
        </Button>
        <IconButton label={t('书籍与封面')} onClick={onDetails}><BookImage className={ICON}/></IconButton>
        <Appearance />
        {narrow ? (
          <IconButton label={t('版式设置')} active={inspectorOpen} onClick={onToggleInspector}>
            <SlidersHorizontal className={ICON} />
          </IconButton>
        ) : null}
        <span className="mx-1 h-5 w-px shrink-0 bg-line" />
        <PresetMenu compact={compact} />
        <Button
          variant="primary"
          size="md"
          onClick={() => void exportPdf()}
          disabled={!book || exporting}
          aria-label={t('导出 PDF')}
          title={book ? t('导出 PDF') + ' (' + shortcut('E') + ')' : t('请先打开一本书')}
        >
          {exporting ? <Spinner /> : <FileDown className={ICON} />}
          <span className="tp-export-label">{exporting ? t('正在导出…') : t('导出 PDF')}</span>
        </Button>
      </div>
    </header>
  )
}
