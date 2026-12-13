import { defineStore } from 'pinia'
import { computed, onScopeDispose, ref, watch } from 'vue'
import { useProjectStore } from './projectStore'
import { AUTH_SESSION_CHANGED_EVENT } from '../services/api/constants'
import type { Task } from '../types/domain'
import { taskApi } from '../services/api/task'
import { useTaskStore } from './taskStore'

export const useFavoriteStore = defineStore('favoriteStore', () => {
  const favorites = ref<Task[]>([])
  const isLoading = ref(false)

  let listRevision = 0
  const pendingToggles = new Map<string, symbol>()

  function reset() {
    listRevision++
    pendingToggles.clear()
    favorites.value = []
    isLoading.value = false
  }
  if (typeof window !== 'undefined') {
    window.addEventListener(AUTH_SESSION_CHANGED_EVENT, reset)
    onScopeDispose(() => window.removeEventListener(AUTH_SESSION_CHANGED_EVENT, reset))
  }

  const projects = useProjectStore()
  const visibleIds = computed(() => projects.loaded ? new Set(projects.activeProjects.map(project => project.id)) : null)
  function visible(task: Task) {
    return visibleIds.value == null || (task.projectId != null && visibleIds.value.has(task.projectId))
  }
  watch(visibleIds, () => {
    favorites.value = favorites.value.filter(visible)
  }, { flush: 'sync' })

  const favoriteIds = computed(() => new Set(favorites.value.map((task) => task.id)))

  function isFavorite(taskId: string | null | undefined) {
    return !!taskId && favoriteIds.value.has(taskId)
  }

  function upsertFavorite(task: Task) {
    if (!visible(task)) return
    const nextTask = { ...task, favorited: true }
    const index = favorites.value.findIndex((item) => item.id === task.id)
    if (index === -1) {
      favorites.value = [nextTask, ...favorites.value]
      return
    }
    favorites.value[index] = nextTask
  }

  function removeFavorite(taskId: string) {
    pendingToggles.delete(taskId)
    favorites.value = favorites.value.filter((task) => task.id !== taskId)
  }

  function syncTask(task: Task) {
    if (task.favorited) {
      upsertFavorite(task)
    } else {
      removeFavorite(task.id)
    }
  }

  function syncTaskStore(task: Task) {
    const taskStore = useTaskStore()
    const index = taskStore.tasks.findIndex((item) => item.id === task.id)
    if (index !== -1) {
      taskStore.tasks[index] = {
        ...taskStore.tasks[index],
        ...task
      }
    }
  }

  async function fetchFavorites() {
    const revision = ++listRevision
    isLoading.value = true
    try {
      const next = await taskApi.listFavorites()
      if (revision === listRevision) favorites.value = next.filter(visible)
      return favorites.value
    } finally {
      if (revision === listRevision) isLoading.value = false
    }
  }

  async function toggleFavorite(task: Task) {
    const request = Symbol()
    pendingToggles.set(task.id, request)
    try {
      const updated = isFavorite(task.id)
        ? await taskApi.removeFavorite(task.id)
        : await taskApi.addFavorite(task.id)
      if (pendingToggles.get(task.id) === request && visible(updated)) {
        syncTask(updated)
        syncTaskStore(updated)
      }
      return updated
    } finally {
      if (pendingToggles.get(task.id) === request) pendingToggles.delete(task.id)
    }
  }

  return {
    favorites,
    isLoading,
    favoriteIds,
    isFavorite,
    upsertFavorite,
    removeFavorite,
    syncTask,
    fetchFavorites,
    toggleFavorite
  }
})
