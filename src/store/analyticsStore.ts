import { defineStore } from 'pinia'
import { ref, computed } from 'vue'
import { analyticsApi } from '../services/api/analytics'
import type {
  Granularity,
  AnalyticsSummaryResponse,
  TaskSnapshotPageResponse,
  TaskListScope
} from '../types/analytics'

export const useAnalyticsStore = defineStore('analyticsStore', () => {
  const summary = ref<AnalyticsSummaryResponse | null>(null)
  const summaryLoading = ref(false)
  const summaryError = ref<string | null>(null)

  const taskPage = ref<TaskSnapshotPageResponse | null>(null)
  const taskPageLoading = ref(false)
  const taskPageError = ref<string | null>(null)
  let summaryRevision = 0
  let taskPageRevision = 0

  const granularity = ref<Granularity>('week')
  const currentPage = ref(1)

  const showTrend = computed(() => granularity.value !== 'day')

  async function fetchSummary(projectId: number, from: string, to: string) {
    const revision = ++summaryRevision
    summaryLoading.value = true
    summaryError.value = null
    try {
      const data = await analyticsApi.getSummary({
        projectId,
        granularity: granularity.value,
        from,
        to
      })
      if (revision === summaryRevision) summary.value = data
    } catch (e: any) {
      if (revision === summaryRevision) summaryError.value = e?.message ?? '加载统计失败'
    } finally {
      if (revision === summaryRevision) summaryLoading.value = false
    }
  }

  async function fetchTasks(
    projectId: number,
    from: string,
    to: string,
    page: number,
    taskListScope: TaskListScope
  ) {
    const revision = ++taskPageRevision
    taskPageLoading.value = true
    taskPageError.value = null
    currentPage.value = page
    try {
      const data = await analyticsApi.getTasks({
        projectId,
        granularity: granularity.value,
        from,
        to,
        page,
        pageSize: 50,
        taskListScope
      })
      if (revision === taskPageRevision) taskPage.value = data
    } catch (e: any) {
      if (revision === taskPageRevision) taskPageError.value = e?.message ?? '加载任务列表失败'
    } finally {
      if (revision === taskPageRevision) taskPageLoading.value = false
    }
  }

  function setGranularity(g: Granularity) {
    granularity.value = g
  }

  function $reset() {
    // 项目切换和退出分析页会使在途请求失效。
    summaryRevision++
    taskPageRevision++
    summary.value = null
    taskPage.value = null
    summaryLoading.value = false
    taskPageLoading.value = false
    summaryError.value = null
    taskPageError.value = null
    currentPage.value = 1
  }

  return {
    summary,
    summaryLoading,
    summaryError,
    taskPage,
    taskPageLoading,
    taskPageError,
    granularity,
    currentPage,
    showTrend,
    fetchSummary,
    fetchTasks,
    setGranularity,
    $reset
  }
})
