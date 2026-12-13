import { beforeEach, describe, expect, it, vi } from 'vitest'
import { createPinia, setActivePinia } from 'pinia'
import { analyticsApi } from '../services/api/analytics'
import type { AnalyticsSummaryResponse, TaskSnapshotPageResponse } from '../types/analytics'
import { useAnalyticsStore } from './analyticsStore'

vi.mock('../services/api/analytics', () => ({
  analyticsApi: {
    getSummary: vi.fn(),
    getTasks: vi.fn()
  }
}))

describe('analyticsStore', () => {
  beforeEach(() => {
    setActivePinia(createPinia())
    vi.mocked(analyticsApi.getSummary).mockReset()
    vi.mocked(analyticsApi.getTasks).mockReset()
  })

  it('starts in the weekly review mode', () => {
    expect(useAnalyticsStore().granularity).toBe('week')
  })

  it('sends the selected metric as the only task-list scope', async () => {
    vi.mocked(analyticsApi.getTasks).mockResolvedValue({ items: [], total: 0, page: 1, pageSize: 50 })
    const store = useAnalyticsStore()

    await store.fetchTasks(7, '2026-07-27T00:00:00', '2026-08-02T23:59:59', 1, 'overdue')

    expect(analyticsApi.getTasks).toHaveBeenCalledWith({
      projectId: 7,
      granularity: 'week',
      from: '2026-07-27T00:00:00',
      to: '2026-08-02T23:59:59',
      page: 1,
      pageSize: 50,
      taskListScope: 'overdue'
    })
  })

  it('discards late project data and errors after clearing the selection', async () => {
    const from = '2026-07-27T00:00:00'
    const to = '2026-08-02T23:59:59'
    let resolveSummary!: (value: AnalyticsSummaryResponse) => void
    let rejectPage!: (reason: Error) => void
    vi.mocked(analyticsApi.getSummary).mockImplementationOnce(() => new Promise(resolve => {
      resolveSummary = resolve
    }))
    vi.mocked(analyticsApi.getTasks).mockImplementationOnce(() => new Promise((_, reject) => {
      rejectPage = reject
    }))
    const store = useAnalyticsStore()
    const pendingSummary = store.fetchSummary(7, from, to)
    const pendingPage = store.fetchTasks(7, from, to, 2, 'completed')

    store.$reset()

    resolveSummary({
      meta: { projectId: 7, timezone: 'Asia/Shanghai', bucketUnit: 'day', weekStartDay: 'MONDAY' },
      trend: [],
      currentSnapshot: { totalCount: 7, statusBreakdown: [], overdueCount: 0 },
      statusBreakdown: [],
      assigneeBreakdown: [],
      priorityBreakdown: []
    })
    rejectPage(new Error('Former project request failed'))
    await Promise.all([pendingSummary, pendingPage])

    expect(store.summary).toBeNull()
    expect(store.taskPageError).toBeNull()
    expect(store.summaryLoading).toBe(false)
    expect(store.taskPageLoading).toBe(false)
    expect(store.currentPage).toBe(1)
  })

  it('only uses the latest snapshot response when metric requests overlap', async () => {
    const from = '2026-07-27T00:00:00'
    const to = '2026-08-02T23:59:59'
    const page: TaskSnapshotPageResponse = { items: [], total: 0, page: 1, pageSize: 50 }
    let resolveFirst!: (value: TaskSnapshotPageResponse) => void
    let resolveSecond!: (value: TaskSnapshotPageResponse) => void
    vi.mocked(analyticsApi.getTasks)
      .mockImplementationOnce(() => new Promise(resolve => { resolveFirst = resolve }))
      .mockImplementationOnce(() => new Promise(resolve => { resolveSecond = resolve }))
    const store = useAnalyticsStore()
    const first = store.fetchTasks(7, from, to, 1, 'completed')
    const second = store.fetchTasks(7, from, to, 1, 'overdue')

    resolveFirst({ ...page, total: 7 })
    await first
    expect(store.taskPage).toBeNull()
    expect(store.taskPageLoading).toBe(true)

    resolveSecond(page)
    await second
    expect(store.taskPage).toEqual(page)
    expect(store.taskPageLoading).toBe(false)
  })
})
