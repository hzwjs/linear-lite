<script setup lang="ts">
import { computed, defineAsyncComponent, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { Bell, Check, ChevronLeft, FolderCog, FolderInput, ListTodo, LogOut, Plus, Search, Star, UserRound, X } from 'lucide-vue-next'
import { useRoute, useRouter } from 'vue-router'
import { useSpaceContext } from '../composables/useSpaceContext'
import { taskApi, type TaskMoveResult } from '../services/api/task'
import { useAuthStore } from '../store/authStore'
import { useFavoriteStore } from '../store/favoriteStore'
import { useNotificationStore } from '../store/notificationStore'
import { useProjectStore } from '../store/projectStore'
import { useTaskStore } from '../store/taskStore'
import type { Task } from '../types/domain'
import { buildTaskRoute, getRouteTaskId } from '../utils/taskRoute'
import MobileBottomSheet from './components/MobileBottomSheet.vue'
import MobileEmptyState from './components/MobileEmptyState.vue'
import MobileHomeView from './views/MobileHomeView.vue'
import MobileNotificationsView from './views/MobileNotificationsView.vue'
import './mobile.css'

const MobileCreateTaskView = defineAsyncComponent(() => import('./views/MobileCreateTaskView.vue'))
const MobileDocumentReadView = defineAsyncComponent(() => import('./views/MobileDocumentReadView.vue'))
const MobileDocumentsView = defineAsyncComponent(() => import('./views/MobileDocumentsView.vue'))
const MobileTaskDetailView = defineAsyncComponent(() => import('./views/MobileTaskDetailView.vue'))
const MoveProjectDialog = defineAsyncComponent(() => import('../components/MoveProjectDialog.vue'))

const route = useRoute()
const router = useRouter()
const authStore = useAuthStore()
const projectStore = useProjectStore()
const taskStore = useTaskStore()
const favoriteStore = useFavoriteStore()
const notificationStore = useNotificationStore()
const personalUnavailable = useSpaceContext()
const activeTab = ref<'tasks' | 'notifications'>('tasks')
const createProjectId = ref<number | null>(null)
const createdTask = ref<Task | null>(null)
const projectSheetOpen = ref(false)
const accountSheetOpen = ref(false)
const focusSearchToken = ref(0)
const createDirty = ref(false)
const taskForActions = ref<Task | null>(null)
const movingTask = ref<Task | null>(null)
const favoritePending = ref(false)
const favoriteError = ref('')
let createdTimer: number | undefined

watch(() => authStore.isLoggedIn ? authStore.currentUser?.id : null, (userId, _, onCleanup) => {
  activeTab.value = 'tasks'
  createProjectId.value = null
  createdTask.value = null
  taskForActions.value = null
  movingTask.value = null
  accountSheetOpen.value = false
  projectSheetOpen.value = false
  if (userId != null) {
    onCleanup(notificationStore.subscribe())
    void favoriteStore.fetchFavorites()
  }
}, { immediate: true })

const isLogin = computed(() => route.path === '/login')
const routeTaskId = computed(() => getRouteTaskId(route))
const isDocuments = computed(() => route.name === 'global-documents' || route.name === 'personal-documents' ||
  route.name === 'project-documents' || route.name === 'project-document-detail')
const routeDocumentContext = computed(() => {
  if (route.name !== 'project-document-detail' && route.name !== 'personal-documents' && route.name !== 'global-documents') return null
  const documentId = Number(route.params.documentId)
  if (!Number.isSafeInteger(documentId) || documentId <= 0) return null
  return { projectId: projectStore.activeProjectId, documentId }
})

const globalIds = computed(() => {
  if (route.name !== 'global-tasks' || route.query.projectIds == null) return []
  return String(route.query.projectIds).split(',').map(Number)
})
const invalidView = computed(() => {
  if (route.params.projectId && projectStore.activeProjectId == null) return true
  return globalIds.value.some(id => !projectStore.activeProjects.some(p => p.id === id))
})
const globalScopes = [
  { scope: 'mine', label: '我的任务', icon: UserRound },
  { scope: 'all', label: '全部任务', icon: ListTodo }
] as const

// 列表的筛选状态保存在地址中，返回时从原范围重新加载，详情不触发整项目查询。
watch([
  () => authStore.currentUser?.id, () => projectStore.loaded, () => route.fullPath,
  () => projectStore.activeProjectId, invalidView, personalUnavailable,
  () => projectStore.projects.map(p => [p.id, p.name, p.archivedAt]).join('|')
], () => {
  if (!authStore.isLoggedIn || !projectStore.loaded || invalidView.value || personalUnavailable.value) return
  if (routeTaskId.value || isDocuments.value || isLogin.value) return
  if (route.name === 'global-tasks') {
    taskStore.setGlobalView(route.query.scope === 'all' ? 'all' : 'mine', globalIds.value)
  } else if (route.name !== 'project-tasks' && route.name !== 'personal-tasks') return
  void taskStore.fetchTasks()
}, { immediate: true })

function selectGlobal(scope: 'mine' | 'all') {
  projectSheetOpen.value = false
  void router.push({ path: '/tasks', query: scope === 'all' ? { scope } : {} })
}

function filterProjects(ids: number[]) {
  void router.replace({
    path: '/tasks',
    query: { scope: taskStore.globalScope === 'all' ? 'all' : undefined, projectIds: ids.length ? ids.join(',') : undefined }
  })
}

function selectProject(projectId: number) {
  projectSheetOpen.value = false
  void router.push(projectStore.spacePath(projectId) + '/tasks')
}

function openDocuments() {
  const id = projectStore.activeProjectId
  void router.push(id == null ? '/documents' : projectStore.spacePath(id) + '/documents')
}

function taskPath(key: string, id: number | undefined) {
  return buildTaskRoute(key, id, projectStore.personalProject?.id)
}

function openTask(task: Task) {
  createdTask.value = null
  void router.push(taskPath(task.id, task.projectId))
}

function openTaskKey(key: string, projectId: number) {
  void router.push(taskPath(key, projectId))
}

function resolveDetail(task: Task) {
  if (routeTaskId.value !== task.id) return
  const canonical = taskPath(task.id, task.projectId)
  if (route.path !== canonical) void router.replace(canonical)
}

const actionProject = computed(() => projectStore.projects.find(p => p.id === taskForActions.value?.projectId))
const canMove = computed(() => {
  const source = actionProject.value
  return source != null && source.archivedAt == null && source.creatorId === authStore.currentUser?.id &&
    projectStore.activeProjects.some(p => p.id !== source.id)
})
watch(() => actionProject.value != null && actionProject.value.archivedAt == null, available => {
  if (!available) taskForActions.value = null
})

function openTaskActions(task: Task) {
  if (!projectStore.projects.some(p => p.id === task.projectId && p.archivedAt == null)) return
  taskForActions.value = task
  favoriteError.value = ''
}

function startMove() {
  if (!canMove.value) return
  movingTask.value = taskForActions.value
  taskForActions.value = null
}

function moved(result: TaskMoveResult) {
  const root = result.tasks[0]
  movingTask.value = null
  if (!root) return
  const path = taskPath(root.newTaskKey, root.projectId)
  if (routeTaskId.value === root.oldTaskKey) void router.replace(path)
  else void router.push(path)
}

async function toggleTaskFavorite() {
  const task = taskForActions.value
  if (!task || favoritePending.value || !actionProject.value || actionProject.value.archivedAt != null) return
  favoritePending.value = true
  favoriteError.value = ''
  try {
    await favoriteStore.toggleFavorite(task)
    if (taskForActions.value === task) taskForActions.value = null
  } catch {
    if (taskForActions.value === task) favoriteError.value = '收藏状态更新失败，请重试。'
  } finally {
    favoritePending.value = false
  }
}

function closeDetail() {
  if (window.history.state?.back) {
    router.back()
    return
  }
  if (routeDocumentContext.value || routeTaskId.value) {
    const id = projectStore.activeProjectId
    const root = id == null ? '' : projectStore.spacePath(id)
    void router.replace(root + (routeDocumentContext.value ? '/documents' : '/tasks'))
    return
  }
  void router.replace('/tasks')
}

function activateSearch() {
  activeTab.value = 'tasks'
  focusSearchToken.value += 1
}

const globalCreate = computed(() => activeTab.value === 'notifications' || route.name === 'global-tasks')
const createOrigin = computed(() => globalCreate.value
  ? projectStore.personalProject
  : projectStore.activeProjects.find(p => p.id === projectStore.activeProjectId))

function openCreate() {
  if (createProjectId.value != null || !createOrigin.value) return
  createDirty.value = false
  createdTask.value = null
  createProjectId.value = createOrigin.value.id
  window.history.pushState({ ...window.history.state, mobileCreate: true }, '')
}

function closeCreate() {
  if (createDirty.value && !window.confirm('放弃当前编辑内容？')) return
  createDirty.value = false
  if (window.history.state?.mobileCreate) window.history.back()
  else createProjectId.value = null
}

function onPopState() {
  if (createProjectId.value == null) return
  if (createDirty.value && !window.confirm('放弃当前编辑内容？')) {
    window.history.pushState({ ...window.history.state, mobileCreate: true }, '')
    return
  }
  createDirty.value = false
  createProjectId.value = null
}

function onCreated(task: Task) {
  if (createProjectId.value == null) return
  createDirty.value = false
  closeCreate()
  createdTask.value = task
  window.clearTimeout(createdTimer)
  createdTimer = window.setTimeout(() => { createdTask.value = null }, 6000)
}

function logout() {
  accountSheetOpen.value = false
  authStore.logout()
  void router.push('/login')
}

watch(() => route.path, path => {
  createdTask.value = null
  taskForActions.value = null
  movingTask.value = null
  projectSheetOpen.value = false
  if (route.name === 'project-settings') void router.replace('/projects')
  else if (path === '/analytics') void router.replace('/tasks')
}, { immediate: true })

onMounted(() => window.addEventListener('popstate', onPopState))
onBeforeUnmount(() => {
  window.removeEventListener('popstate', onPopState)
  window.clearTimeout(createdTimer)
})
</script>

<template>
  <router-view v-if="isLogin" />
  <div v-else class="mobile-app">
    <div class="mobile-shell">
      <div v-if="!projectStore.loaded" class="mobile-detail-loading" role="status">加载中…</div>
      <MobileEmptyState
        v-else-if="projectStore.loadFailed && !projectStore.projects.length"
        title="空间加载失败"
        action="重试"
        @action="projectStore.fetchProjects().catch(() => {})"
      />
      <MobileEmptyState
        v-else-if="invalidView || personalUnavailable"
        :title="personalUnavailable ? '个人空间尚未就绪' : '无法访问此空间'"
        action="我的任务"
        @action="selectGlobal('mine')"
      />
      <div v-else-if="route.name === 'projects'" class="mobile-fullscreen mobile-project-management">
        <header class="mobile-navigation-bar">
          <button type="button" class="mobile-nav-back" aria-label="返回" @click="closeDetail"><ChevronLeft :size="24" /></button>
          <strong>项目</strong>
        </header>
        <router-view mobile />
      </div>
      <template v-else>
        <MobileDocumentReadView
          v-if="routeDocumentContext"
          :project-id="routeDocumentContext.projectId"
          :document-id="routeDocumentContext.documentId"
          @back="closeDetail"
        />
        <MobileTaskDetailView
          v-else-if="routeTaskId"
          :key="routeTaskId"
          :task-id="routeTaskId"
          @back="closeDetail"
          @resolved="resolveDetail"
          @open-task="openTask"
          @open-parent="openTaskKey"
          @more-task="openTaskActions"
        />
        <MobileDocumentsView
          v-else-if="isDocuments"
          :project-id="projectStore.activeProjectId"
          @back="closeDetail"
        />
        <template v-else>
          <MobileHomeView
            v-if="activeTab === 'tasks'"
            :key="route.path"
            :inert="createProjectId != null"
            :focus-search-token="focusSearchToken"
            @open-task="openTask"
            @open-parent="openTaskKey"
            @more-task="openTaskActions"
            @open-projects="projectSheetOpen = true"
            @open-documents="openDocuments"
            @open-account="accountSheetOpen = true"
            @filter-projects="filterProjects"
            @create="openCreate"
          />
          <MobileNotificationsView v-else :inert="createProjectId != null" @open="openTaskKey" />
          <div v-if="createdTask" class="mobile-created" role="status">
            <span>任务已创建</span>
            <button type="button" @click="openTask(createdTask)">查看</button>
            <button type="button" aria-label="关闭" @click="createdTask = null"><X :size="16" /></button>
          </div>
          <nav class="mobile-tabbar" aria-label="主要导航" :inert="createProjectId != null">
            <button type="button" :class="{ active: activeTab === 'tasks' }" :aria-current="activeTab === 'tasks' ? 'page' : undefined" @click="activeTab = 'tasks'">
              <ListTodo :size="21" /><span>任务</span>
            </button>
            <button type="button" @click="activateSearch"><Search :size="21" /><span>搜索</span></button>
            <button type="button" class="mobile-create-tab" :disabled="!createOrigin" aria-label="新建任务" @click="openCreate"><Plus :size="27" /></button>
            <button type="button" :class="{ active: activeTab === 'notifications' }" :aria-current="activeTab === 'notifications' ? 'page' : undefined" @click="activeTab = 'notifications'">
              <span class="mobile-tab-icon"><Bell :size="21" /><i v-if="notificationStore.unreadCount">{{ notificationStore.unreadCount > 9 ? '9+' : notificationStore.unreadCount }}</i></span>
              <span>通知</span>
            </button>
          </nav>
          <MobileCreateTaskView v-if="createProjectId != null" :project-id="createProjectId" :global="globalCreate" @close="closeCreate" @created="onCreated" @dirty="createDirty = $event" />
        </template>
      </template>
    </div>

    <MobileBottomSheet v-model="projectSheetOpen" title="切换视角">
      <section class="mobile-sheet-section mobile-project-list">
        <button v-for="view in globalScopes" :key="view.scope" type="button" :class="{ active: route.name === 'global-tasks' && taskStore.globalScope === view.scope }" @click="selectGlobal(view.scope)">
          <span class="mobile-project-mark"><component :is="view.icon" :size="17" /></span>
          <span><strong>{{ view.label }}</strong></span>
          <Check v-if="route.name === 'global-tasks' && taskStore.globalScope === view.scope" :size="19" />
        </button>
        <button v-if="projectStore.personalProject" type="button" :class="{ active: route.name === 'personal-tasks' }" @click="selectProject(projectStore.personalProject.id)">
          <span class="mobile-project-mark"><UserRound :size="17" /></span>
          <span><strong>个人任务</strong><small>仅自己</small></span>
          <Check v-if="route.name === 'personal-tasks'" :size="19" />
        </button>
        <p v-else class="mobile-form-error" role="status">个人空间尚未就绪</p>
      </section>
      <div class="mobile-project-list">
        <button v-for="project in projectStore.standardProjects" :key="project.id" type="button" :class="{ active: project.id === projectStore.activeProjectId }" :aria-current="project.id === projectStore.activeProjectId ? 'true' : undefined" @click="selectProject(project.id)">
          <span class="mobile-project-mark">{{ project.identifier.slice(0, 2) }}</span>
          <span><strong>{{ project.name }}</strong><small>{{ project.identifier }}</small></span>
          <Check v-if="project.id === projectStore.activeProjectId" :size="19" />
        </button>
        <button type="button" @click="router.push('/projects')">
          <span class="mobile-project-mark"><FolderCog :size="17" /></span>
          <span><strong>管理项目</strong></span>
        </button>
      </div>
    </MobileBottomSheet>

    <MobileBottomSheet v-model="accountSheetOpen" title="账户">
      <div class="mobile-account-summary"><strong>{{ authStore.currentUser?.username }}</strong><span>Linear Lite</span></div>
      <button type="button" class="mobile-danger-row" @click="logout"><LogOut :size="19" />退出登录</button>
    </MobileBottomSheet>

    <MobileBottomSheet :model-value="taskForActions !== null" title="任务操作" @update:model-value="taskForActions = null">
      <button v-if="taskForActions" type="button" class="mobile-task-action" :disabled="favoritePending" @click="toggleTaskFavorite">
        <Star :size="19" :fill="favoriteStore.isFavorite(taskForActions.id) ? 'currentColor' : 'none'" aria-hidden="true" />
        {{ favoriteStore.isFavorite(taskForActions.id) ? '取消收藏' : '收藏任务' }}
      </button>
      <button v-if="canMove" type="button" class="mobile-task-action" :disabled="favoritePending" @click="startMove">
        <FolderInput :size="19" aria-hidden="true" />{{ actionProject?.kind === 'PERSONAL' ? '归入项目' : '移动至其他空间' }}
      </button>
      <p v-if="favoriteError" class="mobile-form-error" role="alert">{{ favoriteError }}</p>
    </MobileBottomSheet>
    <MoveProjectDialog
      v-if="movingTask?.projectId != null"
      :source-project-id="movingTask.projectId"
      :title="movingTask.title"
      :preview="id => taskApi.previewMove(movingTask!.id, id)"
      :move="id => taskStore.moveTask(movingTask!.id, id)"
      @close="movingTask = null"
      @moved="moved"
    />
  </div>
</template>
