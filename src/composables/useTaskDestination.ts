import { computed, ref, watch } from 'vue'
import { useAssigneeStore } from '../store/assigneeStore'
import { useAuthStore } from '../store/authStore'
import { useProjectStore } from '../store/projectStore'
import { useDefaultAssigneeToSelf } from './useDefaultAssigneeToSelf'

// 同一标签页内，各账号的全局入口、个人空间、各项目分别记住创建归属。
export function useTaskDestination(origin: {
  projectId: number
  global?: boolean
  parentNumericId?: number | null
}) {
  const auth = useAuthStore()
  const projects = useProjectStore()
  const members = useAssigneeStore()
  const account = auth.currentUser?.id
  const cacheKey = account == null || origin.parentNumericId != null
    ? null
    : `linear-lite:task-destination:${account}:${origin.global ? 'global' : origin.projectId}`
  const destinations = computed(() => auth.currentUser?.id === account ? projects.activeProjects : [])

  function initialProjectId() {
    if (cacheKey) {
      try {
        const saved = sessionStorage.getItem(cacheKey)
        if (saved != null) {
          const id = Number(saved)
          if (destinations.value.some(p => p.id === id)) return id
          sessionStorage.removeItem(cacheKey)
        }
      } catch {
        // 浏览器禁用存储时，使用当前入口的归属。
      }
    }
    return origin.projectId
  }

  const destinationId = ref(initialProjectId())
  const target = computed(() => destinations.value.find(p => p.id === destinationId.value))
  const assignees = computed(() => target.value ? members.optionsByProject[target.value.id] ?? [] : [])
  const selection = useDefaultAssigneeToSelf(assignees)

  watch(() => target.value?.id, id => {
    if (id != null) void members.fetchProjectAssignees(id).catch(error => {
      console.error('Failed to load project members:', error)
    })
    selection.resetAssigneeToDefault()
  }, { immediate: true })

  function rememberDestination(projectId: number) {
    if (!cacheKey || !destinations.value.some(p => p.id === projectId)) return
    try {
      sessionStorage.setItem(cacheKey, String(projectId))
    } catch {
      // 缓存写入失败不影响创建结果和表单内的「继续创建」。
    }
  }

  return { destinations, destinationId, target, rememberDestination, assignees, ...selection }
}
