import * as React from 'react'
import { useUnsavedChanges } from '../lib/unsaved'
import { Check, CloudUpload, RotateCcw } from 'lucide-react'
import type { BookSummary, CoverChoice } from '@shared/types'
import { t } from '@shared/i18n'
import { toResourceUrl } from '@shared/util/path'
import { coverColors, designedCover } from '@shared/typeset/cover'
import { pageGeometry } from '@shared/settings/validate'
import { cn } from '../lib/cn'
import { useAppStore } from '../store/app'
import { Dialog, DialogContent } from './ui/overlays'
import { Button, Input } from './ui/primitives'

const themes = ['pine', 'linen', 'ink'] as const

export function BookDetails({ book, onClose }: { book: BookSummary; onClose: () => void }): React.JSX.Element {
  const [title, setTitle] = React.useState(book.metadata.title)
  const [author, setAuthor] = React.useState(book.metadata.author ?? '')
  const [cover, setCover] = React.useState<CoverChoice>(book.draft?.cover ?? 'original')
  const [image, setImage] = React.useState<string>()
  const [busy, setBusy] = React.useState(false)
  const [error, setError] = React.useState('')
  const [confirm, setConfirm] = React.useState(false)
  useUnsavedChanges(busy || title !== book.metadata.title || author !== (book.metadata.author ?? '') ||
    cover !== (book.draft?.cover ?? 'original') || !!image)
  const editBook = useAppStore((s) => s.editBook)
  const geometry = pageGeometry(useAppStore((s) => s.settings.values.page))
  const aspect = geometry.widthMm / geometry.heightMm
  const filePicker = React.useRef<HTMLInputElement>(null)
  const original = book.draft ? book.draft.originalCover : book.metadata.coverPath
  const chosen = cover === 'original' ? original : cover === 'image' ? book.metadata.coverPath : undefined
  const url = cover === 'image' && image ? image : chosen && toResourceUrl(book.bookId, chosen)
  const theme = cover === 'original' || cover === 'image' ? undefined : cover

  async function upload(file: File): Promise<void> {
    setError('')
    setBusy(true)
    try {
      if (file.size > 12 * 1024 * 1024 || !/^image\/(png|jpeg|webp)$/.test(file.type)) throw new Error(t('请选择不超过 12 MB 的 JPG、PNG 或 WebP 图片'))
      const data = await new Promise<string>((resolve, reject) => {
        const reader = new FileReader()
        reader.onload = () => resolve(String(reader.result))
        reader.onerror = () => reject(new Error(t('无法读取图片')))
        reader.readAsDataURL(file)
      })
      const img = new Image()
      img.src = data
      await img.decode().catch(() => { throw new Error(t('无法读取图片')) })
      if (img.naturalWidth * img.naturalHeight > 40000000) throw new Error(t('图片分辨率过高，请缩小后再试'))
      setImage(data)
      setCover('image')
    } catch (err) { setError(t((err as Error).message)) }
    finally { setBusy(false) }
  }

  async function save(): Promise<void> {
    setBusy(true)
    try {
      await editBook(confirm ? { kind: 'reset' } : { kind: 'details', title, author, cover, image })
      onClose()
    } catch (err) {
      setError(t((err as Error).message))
      setBusy(false)
    }
  }

  return (
    <Dialog open onOpenChange={(open) => { if (!open && !busy) onClose() }}>
      <DialogContent title={t('书籍与封面')} description={t('修改保存在本机，原文件保持不变。')} className="w-[680px] max-w-[95vw] rounded-xl p-6">
        <div className="grid grid-cols-[252px_1fr] gap-6">
          <div className="flex h-[336px] items-center justify-center rounded-lg bg-canvas">
            <div className="overflow-hidden bg-white text-[#202623] shadow-paper" style={{ width: Math.min(212, 296 * aspect), aspectRatio: aspect }}>
              {url ? <img alt={t('封面预览')} src={url} className="h-full w-full object-contain" /> :
                theme ? <div className="h-full" dangerouslySetInnerHTML={{ __html: designedCover({ title, author, coverTheme: theme }) }} /> :
                  <div className="flex h-full flex-col items-center justify-center gap-2 overflow-hidden break-words px-4 text-center">
                    <b className="max-w-full text-lg">{title}</b><span className="h-px w-10 bg-black/40" />
                    <span className="text-xs">{author}</span>
                  </div>}
            </div>
          </div>
          <div className="flex flex-col justify-between">
            <label className="tp-group-title">{t('书名')}<Input className="mt-1.5 h-9 font-normal" maxLength={300} value={title} onChange={(e) => setTitle(e.target.value)} /></label>
            <label className="tp-group-title">{t('作者')}<Input className="mt-1.5 h-9 font-normal" maxLength={300} value={author} onChange={(e) => setAuthor(e.target.value)} /></label>
            <div>
              <h3 className="tp-group-title mb-2">{t('封面样式')}</h3>
              <div className="grid grid-cols-4 gap-1.5">
                {(['original', ...themes] as const).map((key) => (
                  <button key={key} type="button" onClick={() => setCover(key)} aria-pressed={cover === key}
                    className={cn('flex flex-col items-center gap-1.5 rounded-md border py-2 text-xs', cover === key ? 'border-brand bg-brand-soft text-brand' : 'border-line hover:bg-canvas')}>
                    <span className="grid h-8 w-6 place-items-center rounded-sm shadow-sm" style={{ background: key === 'original' ? '#c4ccca' : coverColors[key][0] }}>
                      {cover === key && <Check size={16} color={key === 'linen' || key === 'original' ? '#333' : 'white'} />}
                    </span>
                    {t({ original: '原书', pine: '松林', linen: '陶土', ink: '夜海' }[key])}
                  </button>
                ))}
              </div>
            </div>
            <input ref={filePicker} type="file" hidden accept="image/png,image/jpeg,image/webp" aria-label={t('封面文件')}
              onChange={(e) => {
                const file = e.target.files?.[0]
                e.target.value = ''
                if (file) void upload(file)
              }} />
            <Button className="h-9 w-full" onClick={() => filePicker.current?.click()} disabled={busy}><CloudUpload size={16} />{t('上传封面图片')}</Button>
            <span className="text-center text-xs text-ink-2">JPG · PNG · WebP · ≤ 12 MB</span>
          </div>
        </div>
        {confirm && <p role="alert" className="mt-4 text-sm text-danger">{t('将删除本书的本地草稿，恢复所有章节和封面。确定继续吗？')}</p>}
        {error && <p role="alert" className="mt-4 text-sm text-danger">{error}</p>}
        <div className="mt-5 flex items-center justify-end gap-2 border-t border-line pt-4">
          {book.draft && !confirm && <Button className="mr-auto" variant="ghost" onClick={() => setConfirm(true)}><RotateCcw size={14}/>{t('恢复原书')}</Button>}
          <Button variant="ghost" disabled={busy} onClick={() => confirm ? setConfirm(false) : onClose()}>{t('取消')}</Button>
          <Button variant={confirm ? 'danger' : 'primary'} size="md" disabled={busy || (!confirm && !title.trim())} onClick={() => void save()}>
            {confirm ? t('删除草稿') : t('保存修改')}
          </Button>
        </div>
      </DialogContent>
    </Dialog>
  )
}
