import { computed, watch, onMounted, onUnmounted } from 'vue'
import { useRoute } from 'vue-router'
import { useAuthStore } from '../store/authStore'
import { useProjectStore } from '../store/projectStore'

// 浏览空间由路由和当前账户的项目列表决定，与新建任务表单的归属选择分开。
export function useSpaceContext() {
  const auth = useAuthStore()
  const store = useProjectStore()
  const route = useRoute()
  const personal = computed(() => route.path.startsWith('/personal/'))
  watch(() => auth.jwtToken, token => {
    store.resetSession()
    if (token) void store.fetchProjects().catch(() => {})
  }, { immediate: true })

  // 另一个标签页归档或撤权后，重新聚焦时使项目目录与权限同步。
  function refresh() {
    if (auth.isLoggedIn && store.loaded) void store.fetchProjects().catch(() => {})
  }
  onMounted(() => window.addEventListener('focus', refresh))
  onUnmounted(() => window.removeEventListener('focus', refresh))

  watch(() => [route.path, store.personalProject?.id, store.loaded, auth.jwtToken] as const, () => {
    if (!auth.jwtToken) return store.setActiveProject(null)
    if (personal.value) store.setActiveProject(store.personalProject?.id ?? null)
    else if (route.params.projectId) {
      const id = Number(route.params.projectId)
      store.setActiveProject(!store.loaded || store.projects.some(p => p.id === id) ? id : null)
    }
    else if (route.name !== 'analytics' || store.activeProjectId === store.personalProject?.id) {
      store.setActiveProject(null)
    }
  }, { immediate: true, flush: 'sync' })

  return computed(() => personal.value && !store.personalProject)
}
