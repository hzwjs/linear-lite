<script setup lang="ts">
import { computed, nextTick, onMounted, onUnmounted, ref, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import type { Project, Task } from '../types/domain'
import type { ProjectDocumentTreeNode } from '../types/document'
import {
  Files,
  Folders,
  ListChecks,
  FilePlus2,
  SquarePen,
  BarChart3,
  Bot,
  CheckCircle,
  ChevronDown,
  ChevronRight,
  Circle,
  CircleDashed,
  CircleX,
  Copy,
  Eye,
  FileText,
  Folder,
  Loader2,
  LogOut,
  Monitor,
  Moon,
  PanelLeftClose,
  PanelLeftOpen,
  Plus,
  Search,
  Settings,
  Sun,
  ListTodo,
  Star
} from 'lucide-vue-next'
import { useTheme } from '../composables/useTheme'

export type SidebarMode = 'expanded' | 'compact'

const props = defineProps<{
  mode: SidebarMode
  personalReady?: boolean
  taskReady?: boolean
  personalProjectId?: number
  spaces?: Project[]
  creatingDocument?: boolean
  userName?: string | null
  userInitial: string
  locale: 'zh-CN' | 'en'
  favoritesCollapsed: boolean
  projectsCollapsed: boolean
  favorites: Task[]
  favoriteDocuments: ProjectDocumentTreeNode[]
  projects: Project[]
  routePath: string
  routeTaskId: string | null
  activeProjectId: number | null
}>()

const emit = defineEmits<{
  'set-mode': [mode: SidebarMode]
  'quick-task': []
  'quick-document': []
  'navigate-workspace': [path: string]
  'personal-tasks': []
  'personal-documents': []
  'focus-search': []
  'set-locale': [locale: 'zh-CN' | 'en']
  logout: []
  'toggle-favorites-collapsed': []
  'open-favorite-task': [taskId: string, projectId?: number]
  'open-favorite-document': [documentId: number, projectId: number]
  'open-analytics': []
  'open-agent-connections': []
  'toggle-projects-collapsed': []
  'reorder-projects': [projectIds: number[]]
  'create-project': []
  'select-project': [projectId: number]
  'open-project-documents': [projectId: number]
  'open-project-settings': [projectId: number]
}>()

const { t } = useI18n()
const workspaceActions = [
  { name: 'globalTasks', icon: ListChecks, path: '/tasks' },
  { name: 'globalDocuments', icon: Files, path: '/documents' },
  { name: 'projectDirectory', icon: Folders, path: '/projects' }
]
function currentWorkspace(path: string) {
  return props.routePath === path || (path === '/documents' && props.routePath.startsWith('/documents/'))
}
function spaceLabel(id?: number) {
  if (id == null) return ''
  if (id === props.personalProjectId) return t('sidebar.private')
  return props.spaces?.find(p => p.id === id)?.name
}
const personalActions = [
  { name: 'quickTask', icon: SquarePen, shortcut: 'C', path: '', run: () => emit('quick-task') },
  { name: 'quickDocument', icon: FilePlus2, shortcut: '⇧N', path: '', run: () => emit('quick-document') },
  { name: 'personalTasks', icon: ListTodo, shortcut: '', path: '/personal/tasks', run: () => emit('personal-tasks') },
  { name: 'personalDocuments', icon: FileText, shortcut: '', path: '/personal/documents', run: () => emit('personal-documents') }
]
const { themeMode, isDark, toggleTheme, setThemeMode } = useTheme()
const themeToggleLabel = computed(() => {
  if (themeMode.value === 'system') {
    return props.locale === 'zh-CN' ? '外观：跟随系统（点击切换）' : 'Theme: System (click to switch)'
  }
  if (themeMode.value === 'dark') {
    return props.locale === 'zh-CN' ? '外观：深色（点击恢复跟随系统）' : 'Theme: Dark (click for System)'
  }
  return props.locale === 'zh-CN' ? '外观：浅色（点击切深色）' : 'Theme: Light (click for Dark)'
})
const userMenuOpen = ref(false)
const userMenuRef = ref<HTMLElement | null>(null)
const sidebarRef = ref<HTMLElement | null>(null)
const compactPopover = ref<'favorites' | 'projects' | null>(null)
const compactPopoverRef = ref<HTMLElement | null>(null)
const compactPopoverTop = ref(8)
const POPOVER_VIEWPORT_MARGIN = 8
let compactPopoverTrigger: HTMLElement | null = null
const openingFavoriteId = ref<string | null>(null)

const hasFavorites = computed(() => props.favorites.length > 0 || props.favoriteDocuments.length > 0)
const activeProject = computed(() => props.projects.find((project) => project.id === props.activeProjectId) ?? null)
const draggedProjectId = ref<number | null>(null)
const dragOverProjectId = ref<number | null>(null)
const dragOverPlacement = ref<'before' | 'after'>('before')

const statusIcons: Record<Task['status'], typeof Circle> = {
  backlog: CircleDashed,
  todo: Circle,
  in_progress: Loader2,
  in_review: Eye,
  done: CheckCircle,
  canceled: CircleX,
  duplicate: Copy
}

function markFavoriteOpening(task: Task) {
  if (openingFavoriteId.value != null || props.routeTaskId === task.id) return
  openingFavoriteId.value = task.id
}

function openFavoriteTask(task: Task) {
  if (props.routeTaskId === task.id) {
    emit('open-favorite-task', task.id, task.projectId)
    return
  }
  if (openingFavoriteId.value != null && openingFavoriteId.value !== task.id) return
  markFavoriteOpening(task)
  // 本地选中态已在 pointerdown 阶段建立，父层可以立即开始路由切换。
  emit('open-favorite-task', task.id, task.projectId)
}

function isFavoriteDocumentActive(document: ProjectDocumentTreeNode): boolean {
  if (props.routePath === `/documents/${document.id}`) return true
  const base = props.personalProjectId === document.projectId ? '/personal' : `/projects/${document.projectId}`
  return props.routePath === `${base}/documents/${document.id}`
}

watch(
  () => [props.routePath, props.routeTaskId] as const,
  ([routePath, taskId], previous) => {
    if (taskId === openingFavoriteId.value) openingFavoriteId.value = null
    else if (previous && routePath !== previous[0]) openingFavoriteId.value = null
  }
)

function toggleUserMenu() {
  closeCompactPopover()
  userMenuOpen.value = !userMenuOpen.value
}

function closeUserMenu() {
  userMenuOpen.value = false
}

async function toggleCompactPopover(target: 'favorites' | 'projects', event: MouseEvent) {
  closeUserMenu()
  if (compactPopover.value === target) {
    closeCompactPopover()
    return
  }
  const trigger = event.currentTarget as HTMLElement
  compactPopoverTrigger = trigger
  compactPopover.value = target
  // 浮层需要 fixed 才能越过可滚动的 rail，因此按触发按钮位置定位，再按实际高度收进视口。
  compactPopoverTop.value = trigger.getBoundingClientRect().top
  await nextTick()
  const popover = compactPopoverRef.value
  if (!popover) return
  const maxTop = window.innerHeight - popover.offsetHeight - POPOVER_VIEWPORT_MARGIN
  compactPopoverTop.value = Math.max(POPOVER_VIEWPORT_MARGIN, Math.min(compactPopoverTop.value, maxTop))
  // 焦点落在第一项而非标题栏的「新建」按钮，避免回车误建项目。
  const firstItem = popover.querySelector<HTMLElement>('.sidebar-nav__compact-item') ?? popover.querySelector<HTMLElement>('button')
  firstItem?.focus()
}

function closeCompactPopover() {
  compactPopover.value = null
  compactPopoverTrigger = null
}

function onSidebarEscape(event: KeyboardEvent) {
  if (compactPopover.value != null) {
    const trigger = compactPopoverTrigger
    closeCompactPopover()
    trigger?.focus()
  } else if (userMenuOpen.value) {
    closeUserMenu()
    userMenuRef.value?.querySelector<HTMLElement>('.sidebar-nav__identity')?.focus()
  } else {
    return
  }
  // 侧栏浮层未注册到全局浮层栈，阻止冒泡，避免 App 的 Esc 同时关闭其他浮层。
  event.stopPropagation()
}

function openCompactSearch() {
  closeCompactPopover()
  emit('focus-search')
}

function openCompactTasks(projectId: number) {
  closeCompactPopover()
  emit('select-project', projectId)
}

function openCompactDocuments(projectId: number) {
  closeCompactPopover()
  emit('open-project-documents', projectId)
}

function openCompactAnalytics() {
  closeCompactPopover()
  emit('open-analytics')
}

function openCompactAgentConnections() {
  closeCompactPopover()
  emit('open-agent-connections')
}

watch(
  () => props.mode,
  (mode) => {
    if (mode === 'expanded') closeCompactPopover()
  }
)

function onClickOutsideUserMenu(event: MouseEvent) {
  const el = userMenuRef.value
  const target = event.target as Node
  if (el && !el.contains(target)) closeUserMenu()
  if (sidebarRef.value && !sidebarRef.value.contains(target)) closeCompactPopover()
}

function handleOpenProjectSettings(event: Event, projectId: number) {
  event.stopPropagation()
  closeCompactPopover()
  emit('open-project-settings', projectId)
}

function openCompactFavoriteDocument(document: ProjectDocumentTreeNode) {
  closeCompactPopover()
  emit('open-favorite-document', document.id, document.projectId)
}

function selectCompactProject(projectId: number) {
  closeCompactPopover()
  emit('select-project', projectId)
}

function isProjectDocumentsRoute(projectId: number): boolean {
  const documentRoot = `/projects/${projectId}/documents`
  return props.routePath === documentRoot || props.routePath.startsWith(`${documentRoot}/`)
}

function isProjectTasksRoute(projectId: number): boolean {
  if (props.activeProjectId !== projectId) return false
  return props.routePath === '/projects/' + projectId + '/tasks'
    || props.routePath.startsWith(`/projects/${projectId}/tasks/`)
    || props.routePath.startsWith('/tasks/')
}

function resetProjectDragState() {
  draggedProjectId.value = null
  dragOverProjectId.value = null
  dragOverPlacement.value = 'before'
}

function onProjectDragStart(event: DragEvent, projectId: number) {
  draggedProjectId.value = projectId
  dragOverProjectId.value = null
  if (event.dataTransfer) {
    event.dataTransfer.effectAllowed = 'move'
    event.dataTransfer.setData('text/plain', String(projectId))
  }
}

function onProjectDragOver(event: DragEvent, projectId: number) {
  if (draggedProjectId.value == null || draggedProjectId.value === projectId) return
  event.preventDefault()
  if (event.dataTransfer) event.dataTransfer.dropEffect = 'move'
  dragOverProjectId.value = projectId
  const target = event.currentTarget as HTMLElement | null
  const bounds = target?.getBoundingClientRect()
  dragOverPlacement.value = bounds && event.clientY > bounds.top + bounds.height / 2 ? 'after' : 'before'
}

function onProjectDrop(event: DragEvent, targetProjectId: number) {
  event.preventDefault()
  const sourceProjectId = draggedProjectId.value
  const placement = dragOverPlacement.value
  resetProjectDragState()
  if (sourceProjectId == null || sourceProjectId === targetProjectId) return

  const sourceIndex = props.projects.findIndex((project) => project.id === sourceProjectId)
  const targetIndex = props.projects.findIndex((project) => project.id === targetProjectId)
  if (sourceIndex < 0 || targetIndex < 0) return

  const nextProjects = [...props.projects]
  const [movedProject] = nextProjects.splice(sourceIndex, 1)
  const rawInsertionIndex = placement === 'after' ? targetIndex + 1 : targetIndex
  const insertionIndex = sourceIndex < rawInsertionIndex ? rawInsertionIndex - 1 : rawInsertionIndex
  nextProjects.splice(insertionIndex, 0, movedProject!)
  emit('reorder-projects', nextProjects.map((project) => project.id))
}

onMounted(() => {
  document.addEventListener('click', onClickOutsideUserMenu, true)
})

onUnmounted(() => {
  document.removeEventListener('click', onClickOutsideUserMenu, true)
})
</script>

<template>
  <aside
    ref="sidebarRef"
    class="sidebar-nav"
    :class="{ 'sidebar-nav--compact': mode === 'compact' }"
    :aria-label="t('sidebar.workspaceNavigation')"
    @keydown.esc="onSidebarEscape"
  >
    <div ref="userMenuRef" class="sidebar-nav__header">
      <button
        type="button"
        class="sidebar-nav__identity"
        :class="{ 'sidebar-nav__identity--active': userMenuOpen }"
        :title="userName ?? undefined"
        :aria-expanded="userMenuOpen"
        @click="toggleUserMenu"
      >
        <span class="sidebar-nav__avatar">{{ userInitial }}</span>
        <span class="sidebar-nav__brand">
          <span class="sidebar-nav__brand-name">{{ t('app.name') }}</span>
          <ChevronDown class="sidebar-nav__identity-chevron" />
        </span>
      </button>

      <div class="sidebar-nav__header-actions" @click="closeCompactPopover">
        <slot name="notification" />
        <button
          type="button"
          class="sidebar-nav__icon-button"
          :title="themeToggleLabel"
          :aria-label="themeToggleLabel"
          data-testid="sidebar-theme-toggle"
          @click="toggleTheme"
        >
          <Monitor v-if="themeMode === 'system'" class="sidebar-nav__icon sidebar-nav__icon--sm" aria-hidden="true" />
          <Sun v-else-if="isDark" class="sidebar-nav__icon sidebar-nav__icon--sm" aria-hidden="true" />
          <Moon v-else class="sidebar-nav__icon sidebar-nav__icon--sm" aria-hidden="true" />
        </button>
        <button
          type="button"
          class="sidebar-nav__icon-button"
          :title="mode === 'expanded' ? t('sidebar.compactSidebar') : t('sidebar.expandSidebar')"
          :aria-label="mode === 'expanded' ? t('sidebar.compactSidebar') : t('sidebar.expandSidebar')"
          data-testid="sidebar-toggle-mode"
          @click="emit('set-mode', mode === 'expanded' ? 'compact' : 'expanded')"
        >
          <PanelLeftClose v-if="mode === 'expanded'" class="sidebar-nav__icon sidebar-nav__icon--sm" />
          <PanelLeftOpen v-else class="sidebar-nav__icon sidebar-nav__icon--sm" />
        </button>
      </div>

      <div v-show="userMenuOpen" class="sidebar-nav__menu">
        <div class="sidebar-nav__menu-header">
          <span class="sidebar-nav__menu-name">{{ userName ?? '—' }}</span>
        </div>
        <div class="sidebar-nav__menu-divider" />
        <div class="sidebar-nav__menu-row">
          <span class="sidebar-nav__menu-label">{{ locale === 'zh-CN' ? '外观' : 'Mode' }}</span>
          <div class="sidebar-nav__locale-switcher" role="radiogroup" :aria-label="locale === 'zh-CN' ? '外观模式' : 'Appearance mode'">
            <button
              type="button"
              role="radio"
              class="sidebar-nav__locale-pill"
              :class="{ 'sidebar-nav__locale-pill--active': themeMode === 'system' }"
              :aria-checked="themeMode === 'system'"
              data-testid="sidebar-theme-mode-system"
              @click="setThemeMode('system')"
            >
              {{ locale === 'zh-CN' ? '自动' : 'Auto' }}
            </button>
            <button
              type="button"
              role="radio"
              class="sidebar-nav__locale-pill"
              :class="{ 'sidebar-nav__locale-pill--active': themeMode === 'light' }"
              :aria-checked="themeMode === 'light'"
              data-testid="sidebar-theme-mode-light"
              @click="setThemeMode('light')"
            >
              {{ locale === 'zh-CN' ? '浅色' : 'Light' }}
            </button>
            <button
              type="button"
              role="radio"
              class="sidebar-nav__locale-pill"
              :class="{ 'sidebar-nav__locale-pill--active': themeMode === 'dark' }"
              :aria-checked="themeMode === 'dark'"
              data-testid="sidebar-theme-mode-dark"
              @click="setThemeMode('dark')"
            >
              {{ locale === 'zh-CN' ? '深色' : 'Dark' }}
            </button>
          </div>
        </div>
        <div class="sidebar-nav__menu-row">
          <span class="sidebar-nav__menu-label">{{ t('common.language') }}</span>
          <div class="sidebar-nav__locale-switcher">
            <button
              type="button"
              class="sidebar-nav__locale-pill"
              :class="{ 'sidebar-nav__locale-pill--active': locale === 'zh-CN' }"
              @click="emit('set-locale', 'zh-CN')"
            >
              ZH
            </button>
            <button
              type="button"
              class="sidebar-nav__locale-pill"
              :class="{ 'sidebar-nav__locale-pill--active': locale === 'en' }"
              @click="emit('set-locale', 'en')"
            >
              EN
            </button>
          </div>
        </div>
        <div class="sidebar-nav__menu-divider" />
        <button type="button" class="sidebar-nav__menu-item" @click="emit('logout')">
          <LogOut class="sidebar-nav__icon sidebar-nav__icon--xs" />
          <span>{{ t('sidebar.signOut') }}</span>
        </button>
      </div>
    </div>

    <!-- DOM 顺序即视觉与 Tab 顺序：全局入口在分隔线上方，当前项目入口在下方，与展开态分组一致。 -->
    <div v-if="mode === 'compact'" class="sidebar-nav__rail" :aria-label="t('sidebar.compactNavigation')">
      <button v-for="item in personalActions" :key="item.name" type="button"
        class="sidebar-nav__rail-item" :class="{ 'sidebar-nav__rail-item--active': item.path && routePath.startsWith(item.path) }"
        :aria-label="t('sidebar.' + item.name)"
        :data-tooltip="item.name === 'quickTask' || personalReady ? t('sidebar.' + item.name) : t('sidebar.personalMissing')"
        :disabled="item.name === 'quickTask' ? !taskReady : !personalReady || (item.name === 'quickDocument' && creatingDocument)"
        @click="item.run">
        <component :is="item.icon" class="sidebar-nav__rail-icon" aria-hidden="true" />
      </button>
      <button
        type="button"
        class="sidebar-nav__rail-item"
        :aria-label="t('sidebar.globalSearchTitle')"
        :data-tooltip="t('sidebar.globalSearchTitle')"
        data-testid="sidebar-rail-search"
        @click="openCompactSearch"
      >
        <Search class="sidebar-nav__rail-icon" aria-hidden="true" />
      </button>

      <button v-for="item in workspaceActions" :key="item.path" type="button"
        class="sidebar-nav__rail-item" :class="{ 'sidebar-nav__rail-item--active': currentWorkspace(item.path) }"
        :aria-label="t('sidebar.' + item.name)" :aria-current="currentWorkspace(item.path) ? 'page' : undefined"
        :data-tooltip="t('sidebar.' + item.name)" @click="closeCompactPopover(); emit('navigate-workspace', item.path)">
        <component :is="item.icon" class="sidebar-nav__rail-icon" aria-hidden="true" />
      </button>

      <div v-if="hasFavorites" class="sidebar-nav__rail-group">
        <button
          type="button"
          class="sidebar-nav__rail-item"
          :class="{ 'sidebar-nav__rail-item--active': compactPopover === 'favorites' }"
          :aria-expanded="compactPopover === 'favorites'"
          aria-haspopup="dialog"
          :aria-label="t('sidebar.favorites')"
          :data-tooltip="t('sidebar.favorites')"
          data-testid="sidebar-rail-favorites"
          @click="toggleCompactPopover('favorites', $event)"
        >
          <Star class="sidebar-nav__rail-icon" aria-hidden="true" />
        </button>

        <div
          v-if="compactPopover === 'favorites'"
          ref="compactPopoverRef"
          class="sidebar-nav__rail-popover sidebar-nav__rail-popover--favorites"
          :style="{ top: `${compactPopoverTop}px` }"
          role="dialog"
          :aria-label="t('sidebar.favorites')"
        >
          <div class="sidebar-nav__rail-popover-header">{{ t('sidebar.favorites') }}</div>
          <nav class="sidebar-nav__rail-popover-list">
            <button
              v-for="task in favorites"
              :key="task.id"
              type="button"
              class="sidebar-nav__compact-item"
              :class="{ 'sidebar-nav__compact-item--active': routeTaskId === task.id }"
              :title="task.title"
              @click="closeCompactPopover(); openFavoriteTask(task)"
            >
              <component
                :is="statusIcons[task.status]"
                class="sidebar-nav__icon sidebar-nav__item-icon sidebar-nav__item-icon--favorite"
                :class="`sidebar-nav__item-icon--status-${task.status}`"
                aria-hidden="true"
              />
              <span class="sidebar-nav__compact-item-label">{{ task.title }}</span>
            </button>
            <button
              v-for="document in favoriteDocuments"
              :key="`document-${document.id}`"
              type="button"
              class="sidebar-nav__compact-item"
              :class="{ 'sidebar-nav__compact-item--active': isFavoriteDocumentActive(document) }"
              :title="document.title"
              @click="openCompactFavoriteDocument(document)"
            >
              <FileText class="sidebar-nav__icon sidebar-nav__item-icon sidebar-nav__item-icon--favorite-document" aria-hidden="true" />
              <span class="sidebar-nav__compact-item-label">{{ document.title }}</span>
            </button>
          </nav>
        </div>
      </div>

      <button
        type="button"
        class="sidebar-nav__rail-item"
        :class="{ 'sidebar-nav__rail-item--active': routePath === '/analytics' }"
        :aria-label="t('sidebar.analytics')"
        :aria-current="routePath === '/analytics' ? 'page' : undefined"
        :data-tooltip="t('sidebar.analytics')"
        data-testid="sidebar-rail-analytics"
        @click="openCompactAnalytics"
      >
        <BarChart3 class="sidebar-nav__rail-icon" aria-hidden="true" />
      </button>

      <button
        type="button"
        class="sidebar-nav__rail-item"
        :class="{ 'sidebar-nav__rail-item--active': routePath === '/settings/agent-connections' }"
        :aria-label="t('sidebar.agentConnections')"
        :aria-current="routePath === '/settings/agent-connections' ? 'page' : undefined"
        :data-tooltip="t('sidebar.agentConnections')"
        data-testid="sidebar-rail-agent-connections"
        @click="openCompactAgentConnections"
      >
        <Bot class="sidebar-nav__rail-icon" aria-hidden="true" />
      </button>

      <div class="sidebar-nav__rail-divider" aria-hidden="true" />

      <button
        v-if="activeProject != null"
        type="button"
        class="sidebar-nav__rail-item"
        :class="{ 'sidebar-nav__rail-item--active': isProjectTasksRoute(activeProject.id) }"
        :aria-label="t('sidebar.projectTasksTitle', { project: activeProject.name })"
        :aria-current="isProjectTasksRoute(activeProject.id) ? 'page' : undefined"
        :data-tooltip="t('sidebar.projectTasksTitle', { project: activeProject.name })"
        data-testid="sidebar-rail-tasks"
        @click="openCompactTasks(activeProject.id)"
      >
        <ListTodo class="sidebar-nav__rail-icon" aria-hidden="true" />
      </button>

      <button
        v-if="activeProject != null"
        type="button"
        class="sidebar-nav__rail-item"
        :class="{ 'sidebar-nav__rail-item--active': isProjectDocumentsRoute(activeProject.id) }"
        :aria-label="t('sidebar.projectDocumentsTitle', { project: activeProject.name })"
        :aria-current="isProjectDocumentsRoute(activeProject.id) ? 'page' : undefined"
        :data-tooltip="t('sidebar.projectDocumentsTitle', { project: activeProject.name })"
        data-testid="sidebar-rail-documents"
        @click="openCompactDocuments(activeProject.id)"
      >
        <FileText class="sidebar-nav__rail-icon" aria-hidden="true" />
      </button>

      <div class="sidebar-nav__rail-group">
        <button
          type="button"
          class="sidebar-nav__rail-item"
          :class="{ 'sidebar-nav__rail-item--active': compactPopover === 'projects' }"
          :aria-expanded="compactPopover === 'projects'"
          aria-haspopup="dialog"
          :aria-label="t('sidebar.projects')"
          :data-tooltip="t('sidebar.projects')"
          data-testid="sidebar-rail-projects"
          @click="toggleCompactPopover('projects', $event)"
        >
          <Folder class="sidebar-nav__rail-icon" aria-hidden="true" />
        </button>

        <div
          v-if="compactPopover === 'projects'"
          ref="compactPopoverRef"
          class="sidebar-nav__rail-popover sidebar-nav__rail-popover--projects"
          :style="{ top: `${compactPopoverTop}px` }"
          role="dialog"
          :aria-label="t('sidebar.projects')"
        >
          <div class="sidebar-nav__rail-popover-header">
            <span>{{ t('sidebar.projects') }}</span>
            <button
              type="button"
              class="sidebar-nav__icon-button sidebar-nav__icon-button--ghost"
              :title="t('sidebar.newProjectTitle')"
              :aria-label="t('sidebar.newProjectTitle')"
              @click="closeCompactPopover(); emit('create-project')"
            >
              <Plus class="sidebar-nav__icon sidebar-nav__icon--xs" />
            </button>
          </div>
          <nav v-if="projects.length" class="sidebar-nav__rail-popover-list">
            <div v-for="project in projects" :key="project.id" class="sidebar-nav__compact-project">
              <button
                type="button"
                class="sidebar-nav__compact-item"
                :class="{ 'sidebar-nav__compact-item--active': activeProjectId === project.id }"
                :title="project.name"
                @click="selectCompactProject(project.id)"
              >
                <Folder class="sidebar-nav__icon sidebar-nav__item-icon" aria-hidden="true" />
                <span class="sidebar-nav__compact-item-label">{{ project.name }}</span>
              </button>
              <button
                type="button"
                class="sidebar-nav__compact-project-action"
                :title="t('sidebar.projectSettings')"
                :aria-label="t('sidebar.projectSettings')"
                @click="handleOpenProjectSettings($event, project.id)"
              >
                <Settings class="sidebar-nav__icon sidebar-nav__icon--xs" />
              </button>
            </div>
          </nav>
          <p v-else class="sidebar-nav__rail-empty">{{ t('emptyState.noProjects') }}</p>
        </div>
      </div>
    </div>

    <div v-else class="sidebar-nav__content">
      <!-- 全局能力固定在侧栏首位，避免被误解为某个项目或文档模块的局部搜索。 -->
      <section class="sidebar-nav__section sidebar-nav__section--search">
        <nav class="sidebar-nav__list" :aria-label="t('sidebar.globalSearch')">
          <button
            type="button"
            class="sidebar-nav__item sidebar-nav__search-entry"
            :title="t('sidebar.globalSearchTitle')"
            :aria-label="t('sidebar.globalSearchTitle')"
            data-testid="sidebar-global-search"
            @click="emit('focus-search')"
          >
            <Search class="sidebar-nav__icon sidebar-nav__item-icon" aria-hidden="true" />
            <span class="sidebar-nav__item-label">{{ t('sidebar.globalSearch') }}</span>
            <kbd class="sidebar-nav__shortcut" aria-hidden="true">⌘K</kbd>
          </button>

          <button v-for="item in personalActions.slice(0, 2)" :key="item.name" type="button"
            class="sidebar-nav__item" :aria-label="t('sidebar.' + item.name)"
            :title="item.name === 'quickTask' ? t('sidebar.quickTask') : personalReady ? t('sidebar.private') : t('sidebar.personalMissing')"
            :disabled="item.name === 'quickTask' ? !taskReady : !personalReady || creatingDocument"
            @click="item.run">
            <component :is="item.icon" class="sidebar-nav__icon sidebar-nav__item-icon" aria-hidden="true" />
            <span class="sidebar-nav__item-label">{{ t('sidebar.' + item.name) }}</span>
            <kbd class="sidebar-nav__shortcut">{{ item.shortcut }}</kbd>
          </button>
          <button v-for="item in workspaceActions" :key="item.path" type="button"
            class="sidebar-nav__item" :class="{ 'sidebar-nav__item--active': currentWorkspace(item.path) }"
            :aria-current="currentWorkspace(item.path) ? 'page' : undefined"
            @click="emit('navigate-workspace', item.path)">
            <component :is="item.icon" class="sidebar-nav__icon sidebar-nav__item-icon" aria-hidden="true" />
            <span class="sidebar-nav__item-label">{{ t('sidebar.' + item.name) }}</span>
          </button>
          <div class="sidebar-nav__section-header sidebar-nav__section-header--static">
            <span class="sidebar-nav__section-label">{{ t('sidebar.personal') }}</span>
          </div>
          <button v-for="item in personalActions.slice(2)" :key="item.name" type="button"
            class="sidebar-nav__item" :class="{ 'sidebar-nav__item--active': item.path && routePath.startsWith(item.path) }"
            :aria-label="t('sidebar.' + item.name)"
            :title="personalReady ? t('sidebar.private') : t('sidebar.personalMissing')"
            :disabled="!personalReady || (item.name === 'quickDocument' && creatingDocument)"
            @click="item.run">
            <component :is="item.icon" class="sidebar-nav__icon sidebar-nav__item-icon" aria-hidden="true" />
            <span class="sidebar-nav__item-label">{{ t('sidebar.' + item.name) }}</span>

          </button>
        </nav>
      </section>

      <section v-if="hasFavorites" class="sidebar-nav__section" data-sidebar-section="favorites">
        <div class="sidebar-nav__section-header">
          <button
            type="button"
            class="sidebar-nav__section-trigger"
            :aria-expanded="!favoritesCollapsed"
            data-testid="sidebar-favorites-toggle"
            @click="emit('toggle-favorites-collapsed')"
          >
            <span class="sidebar-nav__section-label">{{ t('sidebar.favorites') }}</span>
            <ChevronDown
              v-if="!favoritesCollapsed"
              class="sidebar-nav__icon sidebar-nav__chevron"
            />
            <ChevronRight
              v-else
              class="sidebar-nav__icon sidebar-nav__chevron"
            />
          </button>
        </div>

        <nav v-show="!favoritesCollapsed" class="sidebar-nav__list">
          <button
            v-for="task in favorites"
            :key="task.id"
            type="button"
            class="sidebar-nav__item"
            :class="{
              // 点击确认后立即显示选中态，不能等待右侧任务详情路由完成。
              'sidebar-nav__item--active': routeTaskId === task.id || openingFavoriteId === task.id,
              'sidebar-nav__item--opening': openingFavoriteId === task.id
            }"
            :aria-busy="openingFavoriteId === task.id"
            :title="task.title"
            data-item-kind="favorite"
            :data-testid="`sidebar-favorite-${task.id}`"
            @pointerdown="markFavoriteOpening(task)"
            @click="openFavoriteTask(task)"
          >
            <Loader2
              v-if="openingFavoriteId === task.id"
              class="sidebar-nav__icon sidebar-nav__item-icon sidebar-nav__opening-spinner"
              :size="16"
              :aria-label="t('sidebar.openingTask')"
            />
            <component
              v-else
              :is="statusIcons[task.status]"
              class="sidebar-nav__icon sidebar-nav__item-icon sidebar-nav__item-icon--favorite"
              :class="`sidebar-nav__item-icon--status-${task.status}`"
              :title="t(`status.${task.status}`)"
              aria-hidden="true"
            />
            <span class="sidebar-nav__item-label">{{ task.title }}</span>
            <span class="sidebar-nav__source">{{ spaceLabel(task.projectId) }}</span>
          </button>
          <button
            v-for="document in favoriteDocuments"
            :key="`document-${document.id}`"
            type="button"
            class="sidebar-nav__item"
            :class="{ 'sidebar-nav__item--active': isFavoriteDocumentActive(document) }"
            :title="document.title"
            data-item-kind="favorite-document"
            :data-testid="`sidebar-favorite-document-${document.id}`"
            @click="emit('open-favorite-document', document.id, document.projectId)"
          >
            <FileText class="sidebar-nav__icon sidebar-nav__item-icon sidebar-nav__item-icon--favorite-document" aria-hidden="true" />
            <span class="sidebar-nav__item-label">{{ document.title }}</span>
            <span class="sidebar-nav__source">{{ spaceLabel(document.projectId) }}</span>
          </button>
        </nav>
      </section>

      <section class="sidebar-nav__section" data-sidebar-section="workspace">
        <div class="sidebar-nav__section-header sidebar-nav__section-header--static">
          <span class="sidebar-nav__section-label">{{ t('sidebar.workspace') }}</span>
        </div>

        <nav class="sidebar-nav__list">
          <button
            type="button"
            class="sidebar-nav__item"
            :class="{ 'sidebar-nav__item--active': routePath === '/analytics' }"
            :aria-current="routePath === '/analytics' ? 'page' : undefined"
            data-item-kind="analytics"
            data-testid="sidebar-analytics"
            @click="emit('open-analytics')"
          >
            <BarChart3 class="sidebar-nav__icon sidebar-nav__item-icon" />
            <span class="sidebar-nav__item-label">{{ t('sidebar.analytics') }}</span>
          </button>
          <button
            type="button"
            class="sidebar-nav__item"
            :class="{ 'sidebar-nav__item--active': routePath === '/settings/agent-connections' }"
            :title="t('sidebar.agentConnections')"
            :aria-current="routePath === '/settings/agent-connections' ? 'page' : undefined"
            data-item-kind="agent-connections"
            data-testid="sidebar-agent-connections"
            @click="emit('open-agent-connections')"
          >
            <Bot class="sidebar-nav__icon sidebar-nav__item-icon" aria-hidden="true" />
            <span class="sidebar-nav__item-label">{{ t('sidebar.agentConnections') }}</span>
          </button>
        </nav>
      </section>

      <section class="sidebar-nav__section sidebar-nav__section--fill" data-sidebar-section="projects">
        <div class="sidebar-nav__section-header">
          <button
            type="button"
            class="sidebar-nav__section-trigger"
            :aria-expanded="!projectsCollapsed"
            data-testid="sidebar-projects-toggle"
            @click="emit('toggle-projects-collapsed')"
          >
            <span class="sidebar-nav__section-label">{{ t('sidebar.projects') }}</span>
            <ChevronDown
              v-if="!projectsCollapsed"
              class="sidebar-nav__icon sidebar-nav__chevron"
            />
            <ChevronRight
              v-else
              class="sidebar-nav__icon sidebar-nav__chevron"
            />
          </button>

          <button
            type="button"
            class="sidebar-nav__icon-button sidebar-nav__icon-button--ghost"
            :title="t('sidebar.newProjectTitle')"
            :aria-label="t('sidebar.newProjectTitle')"
            data-testid="sidebar-create-project"
            @click="emit('create-project')"
          >
            <Plus class="sidebar-nav__icon sidebar-nav__icon--xs" />
          </button>
        </div>

        <nav v-show="!projectsCollapsed" class="sidebar-nav__list sidebar-nav__list--projects">
          <div
            v-for="project in projects"
            :key="project.id"
            class="sidebar-nav__project-group"
          >
            <div
              class="sidebar-nav__item sidebar-nav__item--project"
              :class="{
                'sidebar-nav__item--dragging': draggedProjectId === project.id,
                'sidebar-nav__item--drag-over': dragOverProjectId === project.id,
                'sidebar-nav__item--drag-over-after':
                  dragOverProjectId === project.id && dragOverPlacement === 'after'
              }"
              :data-testid="`sidebar-project-${project.id}`"
              data-item-kind="project"
              :title="project.name"
              draggable="true"
              :aria-grabbed="draggedProjectId === project.id"
              @dragstart="onProjectDragStart($event, project.id)"
              @dragover="onProjectDragOver($event, project.id)"
              @dragleave="dragOverProjectId === project.id && (dragOverProjectId = null)"
              @drop="onProjectDrop($event, project.id)"
              @dragend="resetProjectDragState"
            >
              <button
                type="button"
                class="sidebar-nav__item-main"
                :aria-expanded="activeProjectId === project.id"
                @click="emit('select-project', project.id)"
              >
                <Folder class="sidebar-nav__icon sidebar-nav__item-icon" />
                <span class="sidebar-nav__item-label">{{ project.name }}</span>
              </button>

              <button
                type="button"
                class="sidebar-nav__item-action"
                :title="t('sidebar.projectSettings')"
                :aria-label="t('sidebar.projectSettings')"
                :data-testid="`sidebar-project-settings-${project.id}`"
                @click="handleOpenProjectSettings($event, project.id)"
              >
                <Settings class="sidebar-nav__icon sidebar-nav__icon--xs" />
              </button>
            </div>

            <!-- 项目子导航只展开当前项目，避免多项目文档入口挤占侧栏纵向空间。 -->
            <div
              v-if="activeProjectId === project.id"
              class="sidebar-nav__project-children"
              role="group"
              :aria-label="t('sidebar.projectNavigation', { project: project.name })"
            >
              <button
                type="button"
                class="sidebar-nav__project-child"
                :class="{ 'sidebar-nav__project-child--active': isProjectTasksRoute(project.id) }"
                :aria-current="isProjectTasksRoute(project.id) ? 'page' : undefined"
                :data-testid="`sidebar-project-tasks-${project.id}`"
                @click="emit('select-project', project.id)"
              >
                <ListTodo class="sidebar-nav__icon sidebar-nav__project-child-icon" aria-hidden="true" />
                <span class="sidebar-nav__item-label">{{ t('sidebar.tasks') }}</span>
              </button>
              <button
                type="button"
                class="sidebar-nav__project-child"
                :class="{ 'sidebar-nav__project-child--active': isProjectDocumentsRoute(project.id) }"
                :aria-current="isProjectDocumentsRoute(project.id) ? 'page' : undefined"
                :data-testid="`sidebar-project-documents-${project.id}`"
                @click="emit('open-project-documents', project.id)"
              >
                <FileText class="sidebar-nav__icon sidebar-nav__project-child-icon" aria-hidden="true" />
                <span class="sidebar-nav__item-label">{{ t('sidebar.documents') }}</span>
              </button>
            </div>
          </div>
        </nav>
      </section>
    </div>
  </aside>
</template>

<style scoped>
.sidebar-nav__rail-item:disabled, .sidebar-nav__item:disabled { opacity: .5; cursor: not-allowed; }

.sidebar-nav {
  --sidebar-ease-out: cubic-bezier(0.23, 1, 0.32, 1);
  position: relative;
  z-index: 120;
  width: 260px;
  flex-shrink: 0;
  padding: 0 0 18px 18px;
  display: flex;
  flex-direction: column;
  background: var(--color-bg-base);
  border-right: none;
  transition: width 160ms var(--sidebar-ease-out);
}

.sidebar-nav--compact {
  width: 56px;
  padding: 0;
  background: var(--color-bg-rail);
  border-right: 1px solid var(--sidebar-divider);
  box-shadow: 1px 0 12px rgba(15, 23, 42, 0.03);
  overflow: visible;
}

.sidebar-nav__header {
  position: relative;
  min-height: 50px;
  padding: 10px 2px 6px 2px;
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
}

.sidebar-nav--compact .sidebar-nav__header {
  min-height: auto;
  padding: 10px 4px 8px;
  flex-direction: column;
  justify-content: flex-start;
  gap: 6px;
}

.sidebar-nav__identity {
  min-width: 0;
  min-height: 32px;
  padding: 0 4px;
  flex: 1;
  display: flex;
  align-items: center;
  gap: 8px;
  color: var(--sidebar-text);
  border-radius: 6px;
  text-align: left;
  transition: background 120ms ease, transform 120ms var(--sidebar-ease-out);
}

.sidebar-nav--compact .sidebar-nav__identity {
  width: 40px;
  flex: none;
  justify-content: center;
  padding: 0;
}

.sidebar-nav--compact .sidebar-nav__brand {
  display: none;
}

.sidebar-nav__avatar {
  width: 28px;
  height: 28px;
  display: flex;
  align-items: center;
  justify-content: center;
  flex-shrink: 0;
  font-size: 11px;
  font-weight: 600;
  color: var(--color-text-on-accent);
  background: var(--sidebar-accent);
  border-radius: 9px;
  box-shadow: var(--shadow-subtle);
}

.sidebar-nav__identity:active {
  transform: scale(0.98);
}

.sidebar-nav__identity--active {
  background: var(--sidebar-item-hover);
}

.sidebar-nav__brand {
  min-width: 0;
  display: flex;
  align-items: center;
  gap: 4px;
}

.sidebar-nav__brand-name {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  font-size: 13px;
  font-weight: 600;
  line-height: 1.2;
  color: var(--sidebar-text);
}

.sidebar-nav__identity-chevron {
  width: 12px;
  height: 12px;
  flex-shrink: 0;
  color: var(--sidebar-muted);
  stroke-width: 2;
}

.sidebar-nav__header-actions {
  display: flex;
  align-items: center;
  gap: 2px;
}

.sidebar-nav--compact .sidebar-nav__header-actions {
  flex-direction: column;
  gap: 4px;
}

.sidebar-nav__icon-button {
  width: 28px;
  height: 28px;
  padding: 0;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  flex-shrink: 0;
  color: var(--sidebar-muted);
  background: transparent;
  border-radius: 8px;
  transition: color var(--transition-fast), background var(--transition-fast), box-shadow var(--transition-fast), transform 120ms var(--sidebar-ease-out);
}

.sidebar-nav__icon-button:active {
  transform: scale(0.94);
}

.sidebar-nav__icon-button--ghost {
  width: 24px;
  height: 24px;
  border-radius: 7px;
}

.sidebar-nav__menu {
  position: absolute;
  left: 4px;
  top: 48px;
  width: 212px;
  padding: 8px;
  background: var(--sidebar-popover-bg);
  border: 1px solid var(--color-border-specular);
  border-radius: var(--radius-lg);
  box-shadow: var(--shadow-popover);
  z-index: 100;
}

.sidebar-nav--compact .sidebar-nav__menu {
  left: 54px;
  top: 8px;
}

.sidebar-nav__menu-header,
.sidebar-nav__menu-row,
.sidebar-nav__menu-item {
  padding: 8px 10px;
}

.sidebar-nav__menu-name {
  font-size: 13px;
  font-weight: 500;
  color: var(--sidebar-text);
}

.sidebar-nav__menu-divider {
  height: 1px;
  margin: 4px 0;
  background: var(--sidebar-border-muted);
}

.sidebar-nav__menu-row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
}

.sidebar-nav__menu-label {
  font-size: 12px;
  color: var(--sidebar-subtle-text);
}

.sidebar-nav__locale-switcher {
  display: inline-flex;
  align-items: center;
  gap: 2px;
  padding: 2px;
  border-radius: 8px;
  background: var(--color-bg-tray);
}

.sidebar-nav__locale-pill {
  min-height: 22px;
  padding: 0 7px;
  border: 1px solid transparent;
  border-radius: 6px;
  background: transparent;
  color: var(--sidebar-subtle-text);
  font-size: 11px;
  font-weight: 500;
  transition: border-color var(--transition-fast), background var(--transition-fast), color var(--transition-fast), box-shadow var(--transition-fast);
}

.sidebar-nav__locale-pill:hover {
  color: var(--sidebar-text);
}

.sidebar-nav__locale-pill--active {
  color: var(--sidebar-text);
  background: var(--color-bg-elevated);
  border-color: var(--color-border-specular);
  box-shadow: var(--shadow-subtle);
  font-weight: var(--font-weight-semibold);
}

.sidebar-nav__menu-item {
  width: 100%;
  display: flex;
  align-items: center;
  gap: 8px;
  border-radius: 8px;
  color: var(--sidebar-subtle-text);
  transition: background var(--transition-fast), color var(--transition-fast), transform 120ms var(--sidebar-ease-out);
}

.sidebar-nav__menu-item:hover {
  background: var(--sidebar-item-hover);
  color: var(--sidebar-text);
}

.sidebar-nav__source {
  max-width: 42%;
  font-size: var(--font-size-xs);
  color: var(--sidebar-subtle-text);
  white-space: nowrap;
  text-overflow: ellipsis;
  overflow: hidden;
}
.sidebar-nav__content {
  flex: 1;
  min-height: 0;
  margin-top: 6px;
  overflow-y: auto;
  padding: 12px 10px 14px;
  display: flex;
  flex-direction: column;
  gap: 14px;
  background: var(--color-bg-tray);
  border: 1px solid var(--color-border-specular);
  border-radius: var(--radius-tray);
  scrollbar-width: thin;
  scrollbar-color: transparent transparent;
}

.sidebar-nav__rail {
  flex: 1;
  min-height: 0;
  overflow-y: auto;
  padding: 8px 4px 12px;
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 4px;
  scrollbar-width: none;
}

.sidebar-nav__rail-item {
  position: relative;
  width: 40px;
  min-height: 40px;
  flex-shrink: 0;
  padding: 0;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  color: var(--sidebar-muted);
  background: transparent;
  border: 0;
  border-radius: 10px;
  transition: color var(--transition-fast), background var(--transition-fast), transform 120ms var(--sidebar-ease-out);
}

.sidebar-nav__rail-item:hover,
.sidebar-nav__rail-item:focus-visible {
  color: var(--sidebar-text);
  background: var(--sidebar-item-hover);
}

.sidebar-nav__rail-item:active {
  transform: scale(0.94);
}

.sidebar-nav__rail-item::after {
  content: attr(data-tooltip);
  position: absolute;
  top: 50%;
  left: calc(100% + 8px);
  z-index: 120;
  width: max-content;
  max-width: 220px;
  padding: 6px 8px;
  color: var(--sidebar-text);
  background: var(--sidebar-popover-bg);
  border: 1px solid var(--sidebar-border);
  border-radius: 6px;
  box-shadow: var(--shadow-popover);
  font-size: 12px;
  line-height: 1.3;
  pointer-events: none;
  opacity: 0;
  transform: translateY(-50%) translateX(-4px);
  transition: opacity 120ms ease, transform 120ms ease;
}

.sidebar-nav__rail-item:hover::after,
.sidebar-nav__rail-item:focus-visible::after {
  opacity: 1;
  transform: translateY(-50%) translateX(0);
}

.sidebar-nav__rail-icon {
  width: 18px;
  height: 18px;
  stroke-width: 1.8;
}

.sidebar-nav__rail-divider {
  width: 24px;
  height: 1px;
  flex-shrink: 0;
  margin: 4px 0;
  background: var(--sidebar-border-muted);
}

.sidebar-nav__rail-group {
  position: relative;
  width: 40px;
  flex-shrink: 0;
}

.sidebar-nav__rail-popover {
  /* top 由脚本按触发按钮位置写入，并收进视口。 */
  position: fixed;
  left: 56px;
  z-index: 110;
  width: 272px;
  max-height: min(480px, calc(100vh - 16px));
  overflow: auto;
  padding: 8px;
  background: var(--sidebar-popover-bg);
  border: 1px solid var(--sidebar-border);
  border-radius: 10px;
  box-shadow: var(--shadow-popover);
}

.sidebar-nav__rail-popover-header {
  min-height: 28px;
  padding: 0 8px;
  display: flex;
  align-items: center;
  justify-content: space-between;
  color: var(--sidebar-text);
  font-size: 13px;
  font-weight: 600;
}

.sidebar-nav__rail-popover-list {
  display: flex;
  flex-direction: column;
  gap: 2px;
}

.sidebar-nav__compact-item {
  width: 100%;
  min-height: 36px;
  padding: 0 8px;
  display: flex;
  align-items: center;
  gap: 9px;
  color: var(--sidebar-subtle-text);
  background: transparent;
  border: 0;
  border-radius: 6px;
  text-align: left;
}

.sidebar-nav__compact-item:hover,
.sidebar-nav__compact-item:focus-visible {
  color: var(--sidebar-text);
  background: var(--sidebar-item-hover);
}

.sidebar-nav__compact-item-label {
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  font-size: 13px;
  line-height: 1.3;
}

.sidebar-nav__compact-project {
  display: flex;
  align-items: center;
  gap: 2px;
}

.sidebar-nav__compact-project .sidebar-nav__compact-item {
  min-width: 0;
  flex: 1;
}

.sidebar-nav__compact-project-action {
  width: 30px;
  height: 30px;
  flex-shrink: 0;
  padding: 0;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  color: var(--sidebar-muted);
  background: transparent;
  border: 0;
  border-radius: 6px;
}

.sidebar-nav__compact-project-action:hover,
.sidebar-nav__compact-project-action:focus-visible {
  color: var(--sidebar-text);
  background: var(--sidebar-item-hover);
}

.sidebar-nav__rail-empty {
  margin: 0;
  padding: 12px 8px;
  color: var(--sidebar-muted);
  font-size: 13px;
}

.sidebar-nav__content:hover {
  scrollbar-color: var(--sidebar-border) transparent;
}

.sidebar-nav__section {
  display: flex;
  flex-direction: column;
  gap: 3px;
}

.sidebar-nav__section--search {
  flex: none;
}

.sidebar-nav__section--fill {
  flex: 1;
  min-height: 0;
}

.sidebar-nav__section-header {
  min-height: 24px;
  padding: 0 4px 0 8px;
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
}

.sidebar-nav__section-header--static {
  padding-right: 6px;
  color: var(--sidebar-muted);
}

.sidebar-nav__section-trigger {
  width: auto;
  min-height: 24px;
  padding: 0;
  display: flex;
  align-items: center;
  gap: 4px;
  border-radius: 4px;
  color: var(--sidebar-muted);
  transition: color var(--transition-fast);
}

.sidebar-nav__section-label {
  /* 分组标题与导航项保持同一字号，仅用字重拉开层级，避免侧栏出现生硬的大标题。 */
  font-size: var(--font-size-body);
  font-weight: var(--font-weight-semibold);
  line-height: 1.25;
  letter-spacing: 0;
}

.sidebar-nav__list {
  display: flex;
  flex-direction: column;
  gap: 1px;
}

.sidebar-nav__list--projects {
  min-height: 0;
}

.sidebar-nav__project-group {
  display: flex;
  flex-direction: column;
  gap: 1px;
}

.sidebar-nav__item {
  width: 100%;
  min-height: 32px;
  padding: 0 10px;
  display: flex;
  align-items: center;
  gap: 9px;
  color: var(--sidebar-subtle-text);
  border: 1px solid transparent;
  border-radius: 10px;
  transition: background var(--transition-fast), color var(--transition-fast), border-color var(--transition-fast), box-shadow var(--transition-fast);
}

.sidebar-nav__search-entry {
  min-height: 36px;
  padding: 0 10px;
  text-align: left;
  background: var(--color-bg-hover);
  border: 1px solid var(--color-border-specular);
  border-radius: var(--radius-md);
  box-shadow: var(--shadow-subtle);
}

.sidebar-nav__search-entry:hover {
  background: var(--color-bg-elevated);
  box-shadow: var(--shadow-pill);
}

.sidebar-nav__shortcut {
  min-width: 28px;
  height: 20px;
  margin-left: auto;
  padding: 0 6px;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  flex-shrink: 0;
  color: var(--sidebar-subtle-text);
  background: var(--color-bg-chip);
  border: none;
  border-radius: var(--radius-xs);
  font-family: inherit;
  font-size: 10px;
  font-weight: var(--font-weight-medium);
  line-height: 1;
}
.sidebar-nav__item--opening {
  background: var(--sidebar-item-hover-strong);
}
.sidebar-nav__item[data-item-kind="favorite"]:active {
  background: var(--sidebar-item-hover-strong);
  transform: scale(0.985);
}

.sidebar-nav__item--project {
  position: relative;
  padding-right: 4px;
  cursor: grab;
}

.sidebar-nav__item--project:active {
  cursor: grabbing;
}

.sidebar-nav__project-children {
  margin: 3px 0 4px 18px;
  padding-left: 10px;
  display: flex;
  flex-direction: column;
  gap: 2px;
  border-left: 1.5px solid var(--sidebar-border-muted);
}

.sidebar-nav__project-child {
  width: 100%;
  min-height: 30px;
  padding: 0 10px;
  display: flex;
  align-items: center;
  gap: 8px;
  color: var(--sidebar-muted);
  border: 1px solid transparent;
  border-radius: 10px;
  text-align: left;
  transition: background var(--transition-fast), color var(--transition-fast), border-color var(--transition-fast), box-shadow var(--transition-fast);
}

.sidebar-nav__project-child-icon {
  width: 14px;
  height: 14px;
  color: currentColor;
  stroke-width: 1.8;
}

.sidebar-nav__item--dragging {
  opacity: 0.45;
}

.sidebar-nav__item--drag-over::before {
  content: '';
  position: absolute;
  top: -2px;
  right: 8px;
  left: 8px;
  height: 2px;
  border-radius: 999px;
  background: var(--sidebar-accent);
  pointer-events: none;
}

.sidebar-nav__item--drag-over-after::before {
  top: auto;
  bottom: -2px;
}

.sidebar-nav__item-main {
  min-width: 0;
  flex: 1;
  min-height: 28px;
  padding: 0;
  display: flex;
  align-items: center;
  gap: 9px;
  color: inherit;
  background: transparent;
  text-align: left;
}

.sidebar-nav__item-action {
  width: 22px;
  height: 22px;
  padding: 0;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  flex-shrink: 0;
  color: var(--sidebar-muted);
  border-radius: 6px;
  opacity: 0;
  transition: opacity var(--transition-fast), background var(--transition-fast), color var(--transition-fast), transform 120ms var(--sidebar-ease-out);
}

.sidebar-nav__item:hover .sidebar-nav__item-action,
.sidebar-nav__item:focus-within .sidebar-nav__item-action {
  opacity: 1;
}

/* 触屏没有悬停，设置按钮需常显，否则看不见却仍能点到。 */
@media (hover: none) {
  .sidebar-nav__item-action {
    opacity: 1;
  }
}

.sidebar-nav__item-action:hover {
  color: var(--sidebar-text);
  background: var(--sidebar-item-hover-strong);
}

.sidebar-nav__item-action:active {
  transform: scale(0.92);
}

.sidebar-nav__item-label {
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  font-size: 13px;
  line-height: 1.25;
}

.sidebar-nav__icon {
  flex-shrink: 0;
}

.sidebar-nav__icon--sm {
  width: 16px;
  height: 16px;
}

.sidebar-nav__icon--xs {
  width: 14px;
  height: 14px;
}

.sidebar-nav__item-icon {
  width: 16px;
  height: 16px;
  color: var(--sidebar-muted);
  stroke-width: 1.8;
}

.sidebar-nav__item--active .sidebar-nav__item-icon {
  color: var(--sidebar-text);
}

.sidebar-nav__item-icon--favorite {
  width: 15px;
  height: 15px;
  stroke-width: 2;
}
.sidebar-nav__opening-spinner {
  animation: sidebar-nav-opening-spin 700ms linear infinite;
}
@keyframes sidebar-nav-opening-spin {
  to { transform: rotate(360deg); }
}
@media (prefers-reduced-motion: reduce) {
  .sidebar-nav__opening-spinner { animation: none; }
}

.sidebar-nav__item-icon--status-backlog,
.sidebar-nav__item-icon--status-todo {
  color: var(--color-text-secondary);
}

.sidebar-nav__item-icon--status-in_progress,
.sidebar-nav__item-icon--status-in_review {
  color: var(--color-status-in-progress);
}

.sidebar-nav__item-icon--status-done {
  color: var(--color-status-done);
}

.sidebar-nav__item-icon--status-canceled,
.sidebar-nav__item-icon--status-duplicate {
  color: var(--color-text-muted);
}

.sidebar-nav__chevron {
  width: 12px;
  height: 12px;
  color: var(--sidebar-muted);
}

.sidebar-nav__identity:focus-visible,
.sidebar-nav__icon-button:focus-visible,
.sidebar-nav__section-trigger:focus-visible,
.sidebar-nav__item:focus-visible,
.sidebar-nav__project-child:focus-visible,
.sidebar-nav__item-main:focus-visible,
.sidebar-nav__item-action:focus-visible,
.sidebar-nav__rail-item:focus-visible,
.sidebar-nav__compact-item:focus-visible,
.sidebar-nav__compact-project-action:focus-visible {
  outline: 2px solid var(--color-focus-ring);
  outline-offset: 1px;
}

:deep(.notification-bell) {
  width: 26px;
  height: 26px;
  border-radius: 6px;
  color: var(--sidebar-muted);
  transition: color var(--transition-fast), background var(--transition-fast), transform 120ms var(--sidebar-ease-out);
}

:deep(.notification-bell-icon) {
  width: 16px;
  height: 16px;
}

:deep(.notification-bell:active) {
  transform: scale(0.94);
}

@media (hover: hover) and (pointer: fine) {
  .sidebar-nav__identity:hover,
  .sidebar-nav__icon-button:hover,
  .sidebar-nav__menu-item:hover,
  .sidebar-nav__item:hover,
  .sidebar-nav__project-child:hover {
    color: var(--sidebar-text);
    background: var(--color-bg-hover);
  }

  .sidebar-nav__section-trigger:hover {
    color: var(--sidebar-text);
  }
}

.sidebar-nav :is(.sidebar-nav__item--active, .sidebar-nav__project-child--active) {
  color: var(--sidebar-text);
  background: var(--color-bg-elevated);
  border-color: var(--color-border-specular);
  box-shadow: var(--shadow-pill);
  font-weight: var(--font-weight-semibold);
}

.sidebar-nav :is(.sidebar-nav__rail-item--active, .sidebar-nav__compact-item--active) {
  color: var(--sidebar-text);
  background: var(--sidebar-item-active-bg);
  font-weight: var(--font-weight-semibold);
}

@media (prefers-reduced-motion: reduce) {
  .sidebar-nav,
  .sidebar-nav__identity,
  .sidebar-nav__icon-button,
  .sidebar-nav__item-action,
  .sidebar-nav__rail-item,
  .sidebar-nav__rail-item::after,
  .sidebar-nav__compact-project-action,
  :deep(.notification-bell) {
    transition-duration: 0ms;
  }
}
</style>
