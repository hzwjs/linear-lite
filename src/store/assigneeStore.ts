import { defineStore } from 'pinia'
import { onScopeDispose, ref } from 'vue'
import { AUTH_SESSION_CHANGED_EVENT } from '../services/api/constants'
import { projectApi } from '../services/api/project'
import type { AssigneeOption } from '../types/domain'

export const useAssigneeStore = defineStore('assigneeStore', () => {
  const optionsByProject = ref<Record<number, AssigneeOption[]>>({})
  const pending = new Map<number, Promise<void>>()

  if (typeof window !== 'undefined') {
    function reset() {
      optionsByProject.value = {}
      pending.clear()
    }
    window.addEventListener(AUTH_SESSION_CHANGED_EVENT, reset)
    onScopeDispose(() => window.removeEventListener(AUTH_SESSION_CHANGED_EVENT, reset))
  }

  async function fetchProjectAssignees(projectId: number): Promise<void> {
    if (optionsByProject.value[projectId] != null) return
    const current = pending.get(projectId)
    if (current) return current

    const request = projectApi.listAssignees(projectId).then((options) => {
      if (pending.get(projectId) !== request) return
      optionsByProject.value = { ...optionsByProject.value, [projectId]: options }
    }).finally(() => {
      if (pending.get(projectId) === request) pending.delete(projectId)
    })
    pending.set(projectId, request)
    return request
  }

  function invalidateProjectAssignees(projectId: number) {
    pending.delete(projectId)
    const next = { ...optionsByProject.value }
    delete next[projectId]
    optionsByProject.value = next
  }

  return { optionsByProject, fetchProjectAssignees, invalidateProjectAssignees }
})
