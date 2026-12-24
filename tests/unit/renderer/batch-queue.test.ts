import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { BATCH_LIMIT, type BatchEvent, type BatchRequest } from '../../../src/shared/batch'
import type { TypePageApi } from '../../../src/shared/ipc'
import { makeSettingsState } from '../../../src/shared/settings/defaults'
import { summary, useBatch } from '../../../src/renderer/src/store/batch'

const state = useBatch.getState
const paths = ['D:/书架/第一本.epub', 'D:/书架/第二本.azw3', 'D:/书架/第三本.mobi']
const settings = makeSettingsState()
const directory = 'D:/PDF'
const cancel = vi.fn<TypePageApi['batchCancel']>()
const choose = vi.fn<TypePageApi['batchDirectory']>()
const run = vi.fn<TypePageApi['batchRun']>()
const unsubscribe = vi.fn()
let progress: (event: BatchEvent) => void

function finish(request: BatchRequest, path: string, error?: string) {
  const outcome = error
    ? { stage: 'failed' as const, error }
    : { stage: 'done' as const, outputPath: directory + '/' + path.split('/').pop() + '.pdf' }
  progress({ runId: request.runId, path, percent: 100, ...outcome })
}

describe('批量队列', () => {
  beforeEach(() => {
    vi.stubGlobal('navigator', { platform: 'Win32' })
    const api: Pick<TypePageApi, 'batchRun' | 'batchCancel' | 'batchDirectory' | 'onBatchProgress'> = {
      batchRun: run.mockImplementation(async request => {
        for (const file of request.paths) finish(request, file)
      }),
      batchCancel: cancel.mockResolvedValue(undefined),
      batchDirectory: choose.mockResolvedValue(directory),
      onBatchProgress(handler) { progress = handler; return unsubscribe }
    }
    vi.stubGlobal('window', { typepage: api })
    state().show({ paths, skipped: 0 })
  })

  afterEach(() => {
    useBatch.setState(useBatch.getInitialState(), true)
    vi.unstubAllGlobals()
    vi.resetAllMocks()
  })

  it('在 Windows 忽略大小写去重，超限不会破坏当前队列', () => {
    state().show({ paths: [paths[1].toUpperCase(), 'D:/书架/第四本.txt'], skipped: 1 })
    expect(state().rows.map(r => r.path)).toEqual([...paths, 'D:/书架/第四本.txt'])
    expect(state().skipped).toBe(2)
    state().show({ paths: Array.from({ length: BATCH_LIMIT }, (_, i) => i + '.epub'), skipped: 0 })
    expect(state().error).toBeTruthy()
    expect(state().rows).toHaveLength(4)
  })

  it('只保留指定格式，拒绝空选择和转换后移除记录', async () => {
    state().retainFormats([])
    expect(state().rows).toHaveLength(3)
    state().retainFormats(['epub', 'mobi'])
    await state().start(settings, 'waiting')
    expect(run.mock.calls[0][0].paths).toEqual([paths[0], paths[2]])
    state().retainFormats(['mobi'])
    expect(summary(state().rows).done).toBe(2)
  })

  it('应用试排后，已转换、失败和新加入的书籍一同进入下一次转换', async () => {
    run.mockImplementationOnce(request => {
      finish(request, paths[0])
      finish(request, paths[1], '读取失败')
      state().prepareAll()
      expect(summary(state().rows)).toMatchObject({ done: 1, failed: 1 })
      return Promise.resolve()
    })
    await state().start(settings, 'waiting')
    expect(state().rows.map(r => r.stage)).toEqual(['done', 'failed', 'canceled'])
    const fourth = 'D:/书架/第四本.txt'
    state().show({ paths: [fourth], skipped: 0 })
    state().prepareAll()
    expect(summary(state().rows)).toMatchObject({ done: 0, failed: 0, waiting: 4, percent: 0 })
    expect(state().directory).toBe(directory)
    await state().start(settings, 'waiting')
    expect(run.mock.calls[1][0].paths).toEqual([...paths, fourth])
    expect(summary(state().rows).done).toBe(4)
  })

  it('取消目录对话框后不启动任务，重试采用新选的目录、草稿和版式', async () => {
    choose.mockResolvedValueOnce(null)
    await state().start(settings, 'waiting')
    expect(run).not.toHaveBeenCalled()
    expect(state().busy).toBe(false)
    useBatch.setState({ useDrafts: true })
    await state().start(settings, 'waiting')
    expect(run).toHaveBeenCalledWith(expect.objectContaining({ paths, directory, settings, useDrafts: true }))
    expect(summary(state().rows)).toMatchObject({ done: 3, waiting: 0, percent: 100 })
    state().leave()
    state().show()
    expect(state().directory).toBe(directory)
    expect(state().rows.every(row => row.stage === 'done')).toBe(true)
  })

  it('取消时保留已完成项，仅重跑未完成的书，忽略上一次运行的延迟消息', async () => {
    useBatch.setState({ directory })
    let release!: () => void
    run.mockImplementationOnce(request => {
      finish(request, paths[0])
      progress({ runId: request.runId, path: paths[1], stage: 'printing', percent: 60 })
      return new Promise(resolve => { release = resolve })
    })
    const first = state().start(settings, 'waiting')
    const prior = run.mock.calls[0][0]
    const saved = state().rows[0]
    expect(summary(state().rows)).toMatchObject({ done: 1, waiting: 2, current: { path: paths[1] }, percent: 53 })
    state().remove()
    state().leave()
    await state().start(settings, 'all')
    expect(state().visible).toBe(true)
    expect(state().rows).toHaveLength(3)
    expect(run).toHaveBeenCalledTimes(1)
    await state().cancel()
    await state().cancel()
    expect(cancel).toHaveBeenCalledTimes(1)
    expect(state().stopping).toBe(true)
    release()
    await first
    expect(state().runId).toBeNull()
    expect(state().stopping).toBe(false)
    expect(state().rows.map(r => r.stage)).toEqual(['done', 'canceled', 'canceled'])
    run.mockImplementationOnce(async request => {
      expect(request.paths).toEqual(paths.slice(1))
      finish(prior, paths[1], '旧任务')
      finish(request, paths[0], '不在本次列表中')
      expect(state().rows.map(row => row.stage)).toEqual(['done', 'pending', 'pending'])
      for (const file of request.paths) finish(request, file)
    })
    await state().start(settings, 'waiting')
    expect(state().rows[0]).toBe(saved)
    expect(summary(state().rows)).toMatchObject({ done: 3, waiting: 0, percent: 100 })
    expect(unsubscribe).toHaveBeenCalledTimes(2)
  })

  it('仅重试失败项，整批异常恢复之前的失败信息，已发布的 PDF 保持成功', async () => {
    run.mockImplementationOnce(async request => {
      finish(request, paths[0])
      finish(request, paths[1], '文件损坏')
      finish(request, paths[2])
    })
    await state().start(settings, 'waiting')
    expect(summary(state().rows)).toMatchObject({ done: 2, failed: 1, percent: 100 })
    const previous = state().rows
    run.mockRejectedValueOnce(new Error('目录已移动'))
    await state().start(settings, 'failed')
    expect(state().error).toBe('目录已移动')
    expect(state().rows).toEqual(previous)
    await state().start(settings, 'failed')
    expect(run.mock.calls.map(([request]) => request.paths)).toEqual([paths, [paths[1]], [paths[1]]])
    expect(state().rows.every(r => r.stage === 'done' && !r.error)).toBe(true)
    expect(state().rows[0]).toBe(previous[0])
    expect(state().rows[2]).toBe(previous[2])
    expect(state().error).toBe('')
    await state().start(settings, 'failed')
    expect(run).toHaveBeenCalledTimes(3)
  })
})
