import { createApp, nextTick, type App } from 'vue'
import { createPinia } from 'pinia'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { i18n } from '../i18n'
import { analyticsApi } from '../services/api/analytics'
import { useProjectStore } from '../store/projectStore'
import type { AnalyticsSummaryResponse, TaskSnapshotPageResponse } from '../types/analytics'
import type { Project } from '../types/domain'
import AnalyticsView from './AnalyticsView.vue'

vi.mock('../services/api/analytics', () => ({
  analyticsApi: { getSummary: vi.fn(), getTasks: vi.fn() }
}))

const website: Project = {
  id: 1, name: 'Website', identifier: 'WEB', creatorId: 8,
  kind: 'STANDARD', archivedAt: null, createdAt: '', pinned: false
}
const mobile: Project = { ...website, id: 2, name: 'Mobile', identifier: 'APP' }
const privateSpace: Project = { ...website, id: 3, name: 'Private', kind: 'PERSONAL' }
const archived: Project = { ...website, id: 4, name: 'Archived', archivedAt: '2026-12-13' }
const snapshot: TaskSnapshotPageResponse = { items: [], total: 0, page: 1, pageSize: 50 }

function summary(projectId: number, overdueCount = 0): AnalyticsSummaryResponse {
  return {
    meta: { projectId, timezone: 'Asia/Shanghai', bucketUnit: 'day', weekStartDay: 'MONDAY' },
    trend: [],
    currentSnapshot: { totalCount: overdueCount, statusBreakdown: [], overdueCount },
    statusBreakdown: [],
    assigneeBreakdown: [],
    priorityBreakdown: []
  }
}

describe('AnalyticsView', () => {
  let app: App
  let host: HTMLDivElement
  let store: ReturnType<typeof useProjectStore>

  beforeEach(() => {
    i18n.global.locale.value = 'en'
    vi.mocked(analyticsApi.getSummary).mockImplementation(async ({ projectId }) => summary(projectId))
    vi.mocked(analyticsApi.getTasks).mockResolvedValue(snapshot)
  })

  afterEach(() => {
    app.unmount()
    host.remove()
    vi.resetAllMocks()
  })

  function mount(projects: Project[], activeProjectId: number | null = null) {
    const pinia = createPinia()
    store = useProjectStore(pinia)
    store.projects = projects
    store.loaded = true
    store.activeProjectId = activeProjectId
    app = createApp(AnalyticsView).use(pinia).use(i18n)
      .component('RouterLink', { template: '<span><slot /></span>' })
    host = document.createElement('div')
    document.body.append(host)
    app.mount(host)
  }

  async function openProjectPicker() {
    host.querySelector<HTMLButtonElement>('[aria-haspopup="listbox"]')!.click()
    await nextTick()
    return Array.from(document.querySelectorAll<HTMLButtonElement>('[role="option"]'))
  }

  it('starts unselected and opens analytics for a sole active standard project', async () => {
    mount([privateSpace, website, archived])
    expect(analyticsApi.getSummary).not.toHaveBeenCalled()
    expect(analyticsApi.getTasks).not.toHaveBeenCalled()
    expect(host.querySelector('[aria-haspopup="listbox"]')!.textContent).toContain('Select a project')

    const options = await openProjectPicker()
    expect(options.map(option => option.textContent?.trim())).toEqual(['Website'])
    options[0]!.click()

    await vi.waitFor(() => expect(host.querySelector('.health-ledger')).toBeTruthy())
    expect(host.querySelector('[aria-haspopup="listbox"]')!.textContent).toContain('Website')
    expect(analyticsApi.getSummary).toHaveBeenCalledWith(expect.objectContaining({ projectId: website.id }))
    expect(analyticsApi.getTasks).toHaveBeenCalledWith(expect.objectContaining({ projectId: website.id }))
  })

  it('shows the empty state without requesting excluded projects', () => {
    mount([privateSpace, archived], archived.id)
    expect(host.textContent).toContain('No projects yet')
    expect(host.querySelector('[aria-haspopup="listbox"]')).toBeNull()
    expect(analyticsApi.getSummary).not.toHaveBeenCalled()
    expect(analyticsApi.getTasks).not.toHaveBeenCalled()
  })

  it('keeps the project switcher and hides the former project while the next one loads', async () => {
    mount([website, mobile], website.id)
    await vi.waitFor(() => expect(host.querySelector('.health-ledger')).toBeTruthy())

    let resolveSummary!: (value: AnalyticsSummaryResponse) => void
    vi.mocked(analyticsApi.getSummary).mockImplementationOnce(() => new Promise(resolve => {
      resolveSummary = resolve
    }))
    const options = await openProjectPicker()
    options.find(option => option.textContent?.trim() === 'Mobile')!.click()
    await nextTick()
    expect(host.querySelector('[aria-haspopup="listbox"]')!.textContent).toContain('Mobile')
    expect(host.querySelector('.health-ledger')).toBeNull()

    resolveSummary(summary(mobile.id, 9))
    await vi.waitFor(() => expect(host.querySelector('.health-ledger')?.getAttribute('data-tone')).toBe('critical'))
    expect(analyticsApi.getTasks).toHaveBeenLastCalledWith(expect.objectContaining({ projectId: mobile.id }))

    store.projects = [website, { ...mobile, archivedAt: '2026-12-13' }]
    await nextTick()
    expect(host.querySelector('.health-ledger')).toBeNull()
    expect(host.querySelector('[aria-haspopup="listbox"]')!.textContent).toContain('Select a project')
    expect(analyticsApi.getSummary).toHaveBeenCalledTimes(2)
    expect(analyticsApi.getTasks).toHaveBeenCalledTimes(2)
  })
})
