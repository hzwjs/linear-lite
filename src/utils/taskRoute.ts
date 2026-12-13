import type { RouteLocationNormalizedLoaded } from 'vue-router'

// 仅缩短个人空间的展示编号；复制、路由和 API 始终用完整 taskKey。
export function displayTaskKey(key: string, personal = false): string {
  return personal ? '#' + key.slice(key.lastIndexOf('-') + 1) : key
}

export function buildTaskRoute(taskId: string, projectId?: number | null, personalProjectId?: number): string {
  const key = encodeURIComponent(taskId)
  if (projectId == null) return `/tasks/${key}`
  if (projectId === personalProjectId) return `/personal/tasks/${key}`
  return `/projects/${projectId}/tasks/${key}`
}

export function getRouteTaskId(route: RouteLocationNormalizedLoaded): string | null {
  const raw = route.params.taskId
  return typeof raw === 'string' && raw.length > 0 ? raw : null
}

export function getRouteProjectId(route: RouteLocationNormalizedLoaded): number | null {
  const raw = route.params.projectId
  if (typeof raw !== 'string' || raw.length === 0) return null
  const parsed = Number(raw)
  return Number.isInteger(parsed) ? parsed : null
}

