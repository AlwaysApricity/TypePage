import * as React from 'react'
import { t } from '@shared/i18n'
import { cn } from '../../lib/cn'
import type { InspectorTab } from '../../store/app'
import { useLayoutSettings } from '../../store/batch-settings'
import { Tabs, TabsContent, TabsList, TabsTrigger } from '../ui/select-tabs'
import { PagePanel } from './PagePanel'
import { StylePanel } from './StylePanel'
import { TextPanel } from './TextPanel'

/** 右侧检查器：文字 / 页面 / 样式三个标签，长面板内部独立滚动 */
export function Inspector({ variant }: { variant: 'docked' | 'drawer' }): React.JSX.Element {
  const tab = useLayoutSettings((s) => s.inspectorTab)
  const setTab = useLayoutSettings((s) => s.setInspectorTab)

  return (
    <aside
      className={cn(
        'flex h-full w-[304px] shrink-0 flex-col border-l border-line bg-toolbar',
        variant === 'drawer' && 'absolute bottom-0 right-0 top-0 z-20 shadow-pop'
      )}
      aria-label={t('版式设置')}
    >
      <Tabs
        value={tab}
        onValueChange={(value) => setTab(value as InspectorTab)}
        className="flex h-full min-h-0 flex-col"
      >
        <TabsList>
          <TabsTrigger value="text">{t('文字')}</TabsTrigger>
          <TabsTrigger value="page">{t('页面')}</TabsTrigger>
          <TabsTrigger value="style">{t('样式')}</TabsTrigger>
        </TabsList>
        <div className="min-h-0 flex-1 overflow-y-auto px-4 py-3">
          <TabsContent value="text" className="outline-none">
            <TextPanel />
          </TabsContent>
          <TabsContent value="page" className="outline-none">
            <PagePanel />
          </TabsContent>
          <TabsContent value="style" className="outline-none">
            <StylePanel />
          </TabsContent>
        </div>
      </Tabs>
    </aside>
  )
}
