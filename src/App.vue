<script setup lang="ts">
import { computed, watch, onMounted, onUnmounted, ref } from 'vue'
import { useRoute } from 'vue-router'
import { useAuthStore } from './store/authStore'
import { useProjectStore } from './store/projectStore'
import { useTaskStore } from './store/taskStore'
import { useFavoriteStore } from './store/favoriteStore'
import { useDocumentFavoriteStore } from './store/documentFavoriteStore'
import { useOverlayStore } from './store/overlayStore'
import { useViewModeStore } from './store/viewModeStore'
import NotificationCenter from './components/NotificationCenter.vue'
import { htmlDocumentPath } from './utils/htmlDocument'
import SidebarNavigation, { type SidebarMode } from './components/SidebarNavigation.vue'
import CreateProjectModal from './components/CreateProjectModal.vue'
import CommandPalette from './components/CommandPalette.vue'
import GlobalSearchModal from './components/GlobalSearchModal.vue'
import type { CommandItem } from './components/CommandPalette.vue'
import type { ProjectContentSearchResult } from './types/search'
import { useRouter } from 'vue-router'
import { useI18n } from 'vue-i18n'
import { useLocaleStore } from './store/localeStore'
import { useNotificationStore } from './store/notificationStore'
import { useIssuePanelStore } from './store/issuePanelStore'
import { buildTaskRoute, getRouteTaskId } from './utils/taskRoute'
import {
  Plus,
  LayoutGrid,
  List,
  Settings,
  Search,
  PanelLeft
} from 'lucide-vue-next'

const SIDEBAR_MODE_KEY = 'linear-lite.sidebarMode'
const SIDEBAR_COLLAPSED_KEY = 'linear-lite.sidebarCollapsed'

function readSidebarMode(): SidebarMode {
  if (typeof window === 'undefined' || typeof window.localStorage === 'undefined') return 'expanded'
  return window.localStorage.getItem(SIDEBAR_MODE_KEY) === 'compact' ? 'compact' : 'expanded'
}

function persistSidebarMode(mode: SidebarMode) {
  if (typeof window === 'undefined' || typeof window.localStorage === 'undefined') return
  window.localStorage.setItem(SIDEBAR_MODE_KEY, mode)
}

function readSidebarCollapsed(): { favorites: boolean; projects: boolean } {
  if (typeof window === 'undefined' || typeof window.localStorage === 'undefined') {
    return { favorites: false, projects: false }
  }
  try {
    const raw = window.localStorage.getItem(SIDEBAR_COLLAPSED_KEY)
    if (!raw) return { favorites: false, projects: false }
    return JSON.parse(raw)
  } catch {
    return { favorites: false, projects: false }
  }
}

function persistSidebarCollapsed(collapsed: { favorites: boolean; projects: boolean }) {
  if (typeof window === 'undefined' || typeof window.localStorage === 'undefined') return
  window.localStorage.setItem(SIDEBAR_COLLAPSED_KEY, JSON.stringify(collapsed))
}

const route = useRoute()
/** 深链任务页：主列需允许块编辑器左侧 chrome 溢出，不再用 overflow:hidden 裁切 */
const isTaskWorkspaceRoute = computed(
  () => getRouteTaskId(route) != null
)
const routeTaskId = computed(() => getRouteTaskId(route))
const router = useRouter()
const authStore = useAuthStore()
const projectStore = useProjectStore()
const taskStore = useTaskStore()
const favoriteStore = useFavoriteStore()
const documentFavoriteStore = useDocumentFavoriteStore()
const overlayStore = useOverlayStore()
const viewModeStore = useViewModeStore()
const localeStore = useLocaleStore()
const notifications = useNotificationStore()
const issuePanelStore = useIssuePanelStore()
const { t } = useI18n()

const createProjectOpen = ref(false)
const commandPaletteOpen = ref(false)
const globalSearchOpen = ref(false)
const sidebarMode = ref<SidebarMode>(readSidebarMode())
const sidebarCollapsed = ref(readSidebarCollapsed())

const userInitial = computed(() => {
  const name = authStore.currentUser?.username
  if (!name) return '?'
  return name.charAt(0).toUpperCase()
})

function setSidebarMode(mode: SidebarMode) {
  sidebarMode.value = mode
}

function toggleSidebarMode() {
  setSidebarMode(sidebarMode.value === 'expanded' ? 'compact' : 'expanded')
}

function toggleFavoritesCollapsed() {
  sidebarCollapsed.value = { ...sidebarCollapsed.value, favorites: !sidebarCollapsed.value.favorites }
  persistSidebarCollapsed(sidebarCollapsed.value)
}

function toggleProjectsCollapsed() {
  sidebarCollapsed.value = { ...sidebarCollapsed.value, projects: !sidebarCollapsed.value.projects }
  persistSidebarCollapsed(sidebarCollapsed.value)
}

function openProjectSettings(projectId: number) {
  const project = projectStore.projects.find((item) => item.id === projectId)
  if (project) void router.push(`/projects/${project.id}/settings`)
}

function onLogout() {
  authStore.logout()
  router.push('/login')
}

function openActiveProjectSettings() {
  const id = projectStore.activeProjectId
  if (id == null) return
  const p = projectStore.projects.find((x) => x.id === id)
  if (p) void router.push(`/projects/${p.id}/settings`)
}

function triggerNewTask() {
  window.dispatchEvent(new CustomEvent('command-palette:new-task'))
}

function triggerFocusSearch() {
  commandPaletteOpen.value = false
  globalSearchOpen.value = true
}

async function openGlobalSearchResult(result: ProjectContentSearchResult) {
  globalSearchOpen.value = false
  if (result.contentType === 'document') {
    if (result.contentFormat === 'HTML') {
      window.open(htmlDocumentPath(result.projectId, Number(result.resourceId)), '_blank', 'noopener,noreferrer')
      return
    }
    projectStore.setActiveProject(result.projectId)
    await router.push(`/projects/${result.projectId}/documents/${result.resourceId}`)
    return
  }
  projectStore.setActiveProject(result.projectId)
  await taskStore.fetchTasks()
  await router.push(buildTaskRoute(result.resourceId, result.projectId))
}

const paletteCommands = computed<CommandItem[]>(() => [
  {
    id: 'new-task',
    label: t('command.newTask'),
    keywords: ['new', 'task', 'issue', 'create'],
    icon: Plus,
    run: () => {
      commandPaletteOpen.value = false
      triggerNewTask()
    }
  },
  {
    id: 'view-board',
    label: t('command.viewBoard'),
    keywords: ['board', 'view', 'kanban'],
    icon: LayoutGrid,
    run: () => viewModeStore.setView('board')
  },
  {
    id: 'view-list',
    label: t('command.viewList'),
    keywords: ['list', 'view'],
    icon: List,
    run: () => viewModeStore.setView('list')
  },
  {
    id: 'project-settings',
    label: t('command.projectSettings'),
    keywords: ['project', 'settings', 'open'],
    icon: Settings,
    run: openActiveProjectSettings
  },
  {
    id: 'focus-search',
    label: t('command.focusSearch'),
    keywords: ['search', 'focus', 'filter'],
    icon: Search,
    run: () => {
      triggerFocusSearch()
    }
  },
  {
    id: 'toggle-sidebar',
    label: t('command.toggleSidebar'),
    keywords: ['sidebar', 'compact', 'expand', 'panel', 'navigation'],
    icon: PanelLeft,
    run: () => {
      commandPaletteOpen.value = false
      toggleSidebarMode()
    }
  }
])

const isLoginRoute = computed(() => route.path === '/login')
const isStandaloneRoute = computed(() => route.meta.standalone === true)
const isDocumentTab = computed(() =>
  route.name === 'html-document-read'
  || ((route.name === 'project-documents' || route.name === 'project-document-detail')
    && (route.query.documentView === 'directory' || route.query.documentView === 'article'))
)

const sidebarUserId = computed(() =>
  authStore.isLoggedIn && !isLoginRoute.value && !isDocumentTab.value ? authStore.currentUser?.id : null
)

watch([() => route.path, () => authStore.isLoggedIn], () => {
  if (authStore.isLoggedIn && !isLoginRoute.value) void projectStore.fetchProjects()
}, { immediate: true })

watch([() => route.path, sidebarUserId], () => {
  if (sidebarUserId.value == null) return
  void favoriteStore.fetchFavorites()
  void documentFavoriteStore.fetchFavorites()
}, { immediate: true })

watch(sidebarUserId, (userId, _, onCleanup) => {
  if (userId != null) onCleanup(notifications.subscribe())
}, { immediate: true })

/** 进入登录页时清空主布局浮层状态；Pinia/App ref 在路由切换后仍保留，否则会随重新登录再次打开。 */
watch(
  () => route.path,
  (path) => {
    if (path !== '/login') return
    createProjectOpen.value = false
    commandPaletteOpen.value = false
    globalSearchOpen.value = false
    issuePanelStore.closeComposer()
    issuePanelStore.closeWorkspace()
    issuePanelStore.setSelectedTask(null)
  }
)

function selectProject(id: number) {
  projectStore.setActiveProject(id)
  if (route.path !== '/') {
    router.push('/')
  }
}

function openProjectDocuments(id: number) {
  window.open(`/projects/${id}/documents?documentView=directory`, '_blank', 'noopener,noreferrer')
}

async function reorderProjects(projectIds: number[]) {
  try {
    await projectStore.reorderProjects(projectIds)
  } catch (error) {
    console.error('Failed to reorder projects:', error)
  }
}

function openFavoriteTask(taskId: string, projectId?: number) {
  const targetProjectId = projectId ?? projectStore.activeProjectId
  // 先提交导航，让侧栏确认与右侧任务详情加载并行；详情附属数据由 BoardView 后台预取。
  void router.push(buildTaskRoute(taskId, targetProjectId)).catch((error) => {
    console.error(`Failed to open favorite task ${taskId}:`, error)
  })
}

async function openFavoriteDocument(documentId: number, projectId: number) {
  const document = documentFavoriteStore.favorites.find((item) => item.id === documentId)
  if (document?.contentFormat === 'HTML') {
    window.open(htmlDocumentPath(projectId, documentId), '_blank', 'noopener,noreferrer')
    return
  }
  projectStore.setActiveProject(projectId)
  await router.push(`/projects/${projectId}/documents/${documentId}`)
}

// 文档详情的项目由路由确定，项目列表只提供名称，文档接口负责鉴权。
const needsProjectSelection = computed(() =>
  !isLoginRoute.value && !isStandaloneRoute.value && route.name !== 'project-document-detail' && authStore.isLoggedIn
)
const showEmptyProjects = computed(
  () =>
    needsProjectSelection.value &&
    projectStore.projects.length === 0
)

// 有项目但未选中任一：右侧显示「请选择项目」，避免空白
const showSelectProject = computed(
  () =>
    needsProjectSelection.value &&
    projectStore.projects.length > 0 &&
    projectStore.activeProjectId == null
)

// 有项目列表时若当前未选中任一，自动选中第一项，避免主内容区长期处于「请选择项目」
watch(
  () =>
    projectStore.projects.length > 0 && projectStore.activeProjectId == null,
  (needsSelection) => {
    if (needsSelection && projectStore.projects[0]) {
      projectStore.setActiveProject(projectStore.projects[0].id)
      taskStore.fetchTasks()
    }
  },
  { immediate: true }
)
watch(globalSearchOpen, (open) => {
  if (open) {
    overlayStore.push('global-search-modal', () => {
      globalSearchOpen.value = false
    })
  } else {
    overlayStore.remove('global-search-modal')
  }
})

// P4-7.4: 浮层注册，供 Esc 关闭
watch(createProjectOpen, (open) => {
  if (open) {
    overlayStore.push('create-project-modal', () => {
      createProjectOpen.value = false
    })
  } else {
    overlayStore.remove('create-project-modal')
  }
})

// P4-7.1 / P4-7.3 / P4-7.4: 全局快捷键 ⌘/Ctrl+K、C、Esc
function isInputElement(el: EventTarget | null): boolean {
  if (!el || !(el instanceof HTMLElement)) return false
  const tag = el.tagName.toLowerCase()
  return tag === 'input' || tag === 'textarea' || (el as HTMLElement).isContentEditable
}

function onGlobalKeydown(e: KeyboardEvent) {
  if (isLoginRoute.value || e.defaultPrevented) return
  if (e.key === 'Escape') {
    if (overlayStore.stack.length > 0) {
      e.preventDefault()
      overlayStore.popAndClose()
    }
    return
  }
  if (e.key === 'k' && (e.metaKey || e.ctrlKey)) {
    e.preventDefault()
    // 搜索属于 App 壳层能力；快捷键始终执行“打开”，连续触发不能反向关闭搜索。
    triggerFocusSearch()
    return
  }
  if (e.key === 'c' && !e.metaKey && !e.ctrlKey && !e.altKey && !isInputElement(e.target)) {
    e.preventDefault()
    if (commandPaletteOpen.value) commandPaletteOpen.value = false
    triggerNewTask()
  }
}

onMounted(() => {
  document.addEventListener('keydown', onGlobalKeydown)
  window.addEventListener('global-search:open', triggerFocusSearch)
})
watch(sidebarMode, persistSidebarMode)
onUnmounted(() => {
  document.removeEventListener('keydown', onGlobalKeydown)
  window.removeEventListener('global-search:open', triggerFocusSearch)
})
</script>

<template>
  <template v-if="isLoginRoute">
    <router-view />
  </template>
  <div v-else class="app-layout" :class="{ 'app-layout--task-workspace': isTaskWorkspaceRoute }">
    <SidebarNavigation
      v-if="!isDocumentTab"
      :mode="sidebarMode"
      :user-name="authStore.currentUser?.username"
      :user-initial="userInitial"
      :locale="localeStore.locale"
      :favorites-collapsed="sidebarCollapsed.favorites"
      :projects-collapsed="sidebarCollapsed.projects"
      :favorites="favoriteStore.favorites"
      :favorite-documents="documentFavoriteStore.favorites"
      :projects="projectStore.projects"
      :route-path="route.path"
      :route-task-id="routeTaskId"
      :active-project-id="projectStore.activeProjectId"
      @set-mode="setSidebarMode"
      @focus-search="triggerFocusSearch"
      @set-locale="localeStore.setLocale"
      @logout="onLogout"
      @toggle-favorites-collapsed="toggleFavoritesCollapsed"
      @open-favorite-task="openFavoriteTask"
      @open-favorite-document="openFavoriteDocument"
      @open-analytics="router.push('/analytics')"
      @open-agent-connections="router.push('/settings/agent-connections')"
      @toggle-projects-collapsed="toggleProjectsCollapsed"
      @reorder-projects="reorderProjects"
      @create-project="createProjectOpen = true"
      @select-project="selectProject"
      @open-project-documents="openProjectDocuments"
      @open-project-settings="openProjectSettings"
    >
      <template #notification>
          <NotificationCenter />
      </template>
    </SidebarNavigation>
    <CreateProjectModal
      :open="createProjectOpen"
      @close="createProjectOpen = false"
      @created="() => {}"
    />
    <CommandPalette
      :open="commandPaletteOpen"
      :commands="paletteCommands"
      @close="commandPaletteOpen = false"
    />
    <GlobalSearchModal
      :open="globalSearchOpen"
      @close="globalSearchOpen = false"
      @select="openGlobalSearchResult"
    />
    <main class="main" :class="{ 'main--task-workspace': isTaskWorkspaceRoute }">
      <div v-if="showEmptyProjects" class="empty-projects">
        <p>{{ t('emptyState.noProjects') }}</p>
      </div>
      <div v-else-if="showSelectProject" class="empty-projects">
        <p>{{ t('emptyState.selectProject') }}</p>
      </div>
      <router-view v-else />
    </main>
  </div>
</template>

<style scoped>
.app-layout {
  display: flex;
  height: 100vh;
  /* 紧凑侧栏的项目/收藏浮层需要越过 48px 导航栏显示到主列上方。 */
  overflow: visible;
}
/* 与 main--task-workspace 配套：深链任务页允许主列内块编辑器 chrome 溢出到根壳外缘 */
.app-layout--task-workspace {
  overflow: visible;
}
.main {
  flex: 1;
  min-height: 0;
  overflow: hidden;
  display: flex;
  flex-direction: column;
}
.main--task-workspace {
  overflow: visible;
}
.empty-projects {
  flex: 1;
  display: flex;
  align-items: center;
  justify-content: center;
  color: var(--color-text-secondary);
  font-size: 14px;
}
</style>

<!-- P4-6.2: 视图切换（Board/List）150ms 动效，仅样式不改业务 -->
<style>
.view-toggle button {
  transition: background-color 150ms ease, color 150ms ease, border-color 150ms ease;
}
</style>
