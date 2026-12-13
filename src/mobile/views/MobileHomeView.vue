<script setup lang="ts">
import { computed, nextTick, ref, watch } from 'vue'
import { ChevronDown, ChevronRight, FileText, Folder, Plus, Search, SlidersHorizontal, UserRound } from 'lucide-vue-next'
import { useAuthStore } from '../../store/authStore'
import { useProjectStore } from '../../store/projectStore'
import { useTaskStore } from '../../store/taskStore'
import type { Status, Task } from '../../types/domain'
import { getAvatarColorByUsername, getInitials } from '../../utils/avatar'
import { getStatusLabel } from '../../utils/enumLabels'
import MobileBottomSheet from '../components/MobileBottomSheet.vue'
import MobileEmptyState from '../components/MobileEmptyState.vue'
import MobileStatusGlyph from '../components/MobileStatusGlyph.vue'
import MobileTaskRow from '../components/MobileTaskRow.vue'

const props = defineProps<{ focusSearchToken: number }>()
const emit = defineEmits<{
  'open-task': [task: Task]
  'open-parent': [key: string, projectId: number]
  'open-projects': []
  'open-documents': []
  'open-account': []
  'more-task': [task: Task]
  'filter-projects': [projectIds: number[]]
  create: [projectId: number]
}>()

const authStore = useAuthStore()
const projectStore = useProjectStore()
const taskStore = useTaskStore()
const searchInput = ref<HTMLInputElement | null>(null)
const query = ref('')
const filterOpen = ref(false)
const selectedStatuses = ref<Status[]>([])
const groupByProject = ref(false)
const collapsed = ref<Record<string, boolean>>({})

const projects = computed(() => new Map(projectStore.projects.map(p => [p.id, p])))
const activeProject = computed(() => projectStore.activeProjectId == null ? null : projects.value.get(projectStore.activeProjectId))
const isGlobal = computed(() => projectStore.activeProjectId == null)
const filterIds = computed(() => isGlobal.value ? taskStore.globalProjectIds : [])
const readOnly = computed(() => activeProject.value?.archivedAt != null)
const createTarget = computed(() => isGlobal.value ? projectStore.personalProject : activeProject.value)
const heading = computed(() => {
  if (isGlobal.value) return taskStore.globalScope === 'mine' ? '我的任务' : '全部任务'
  return activeProject.value?.kind === 'PERSONAL' ? '个人任务' : activeProject.value?.name
})
const username = computed(() => authStore.currentUser?.username || '')
const avatarColor = computed(() => getAvatarColorByUsername(username.value))

const statusOrder: Status[] = ['in_progress', 'in_review', 'todo', 'backlog', 'done', 'canceled', 'duplicate']
const visibleTasks = computed(() => {
  const needle = query.value.trim().toLowerCase()
  // 负责人、项目交集由服务端确定。只分配给本人的子任务也要独立显示。
  return taskStore.tasks.filter((task) => {
    if (selectedStatuses.value.length && !selectedStatuses.value.includes(task.status)) return false
    return !needle || `${task.title} ${task.id}`.toLowerCase().includes(needle)
  })
})

interface TaskGroup { key: string; status?: Status; label: string; tasks: Task[] }
const groups = computed<TaskGroup[]>(() => {
  if (isGlobal.value && groupByProject.value) {
    const byProject = new Map<number, TaskGroup>()
    for (const task of visibleTasks.value) {
      if (task.projectId == null) continue
      const project = projects.value.get(task.projectId)
      if (!project) continue
      if (!byProject.has(project.id)) {
        byProject.set(project.id, {
          key: 'p' + project.id,
          label: project.kind === 'PERSONAL' ? '个人 · 仅自己' : project.name,
          tasks: []
        })
      }
      byProject.get(project.id)!.tasks.push(task)
    }
    return [...byProject.values()]
  }
  return statusOrder
    .map((status) => ({ key: status, status, label: getStatusLabel(status), tasks: visibleTasks.value.filter((task) => task.status === status) }))
    .filter((group) => group.tasks.length > 0)
})

const filtered = computed(() => Boolean(query.value || selectedStatuses.value.length || filterIds.value.length))
const filterSummary = computed(() => {
  const parts: string[] = []
  if (isGlobal.value) {
    const single = filterIds.value.length === 1 ? projects.value.get(filterIds.value[0]!) : null
    if (single) parts.push(single.kind === 'PERSONAL' ? '个人 · 仅自己' : single.name)
    else parts.push(filterIds.value.length ? `${filterIds.value.length} 个空间` : '全部空间')
  }
  if (readOnly.value) parts.push('已归档 · 只读')
  if (selectedStatuses.value.length === 0) parts.push('全部状态')
  else if (selectedStatuses.value.length === 1) parts.push(getStatusLabel(selectedStatuses.value[0]!))
  else parts.push(`${selectedStatuses.value.length} 个状态`)
  return parts.join(' · ')
})

function toggleProject(id: number) {
  const ids = filterIds.value
  emit('filter-projects', ids.includes(id) ? ids.filter(item => item !== id) : [...ids, id])
}

function toggleStatus(status: Status) {
  selectedStatuses.value = selectedStatuses.value.includes(status)
    ? selectedStatuses.value.filter((item) => item !== status)
    : [...selectedStatuses.value, status]
}

function clearFilters() {
  selectedStatuses.value = []
  groupByProject.value = false
  if (filterIds.value.length) emit('filter-projects', [])
}

function onEmptyAction() {
  if (filtered.value) {
    query.value = ''
    clearFilters()
  } else if (createTarget.value && !readOnly.value) {
    emit('create', createTarget.value.id)
  }
}

watch(() => props.focusSearchToken, async (token) => {
  if (!token) return
  await nextTick()
  searchInput.value?.focus()
}, { immediate: true })
</script>

<template>
  <main class="mobile-home">
    <header class="mobile-topbar">
      <button class="mobile-project-switch" type="button" @click="emit('open-projects')">
        <span>{{ heading }}</span><ChevronDown :size="17" aria-hidden="true" />
      </button>
      <div class="mobile-nav-actions">
        <button v-if="activeProject && !readOnly" type="button" class="mobile-icon-button" :aria-label="`在${activeProject.name}新建任务`" @click="emit('create', activeProject.id)">
          <Plus :size="21" aria-hidden="true" />
        </button>
        <button type="button" class="mobile-icon-button" aria-label="文档" @click="emit('open-documents')"><FileText :size="20" aria-hidden="true" /></button>
        <button type="button" class="mobile-avatar-button" aria-label="账户" @click="emit('open-account')">
          <span class="mobile-avatar" :style="avatarColor">{{ getInitials(username || '?') }}</span>
        </button>
      </div>
    </header>

    <section class="mobile-home-controls" aria-label="任务查找与筛选">
      <label class="mobile-search-field">
        <Search :size="19" aria-hidden="true" />
        <input ref="searchInput" v-model="query" type="search" placeholder="搜索任务" aria-label="搜索任务">
      </label>
      <button type="button" class="mobile-filter-summary" @click="filterOpen = true">
        <SlidersHorizontal :size="18" aria-hidden="true" />
        <span>{{ filterSummary }}</span>
        <ChevronRight :size="18" aria-hidden="true" />
      </button>
    </section>

    <div v-if="taskStore.isLoading && taskStore.tasks.length === 0" class="mobile-loading-list" aria-label="任务加载中">
      <div v-for="n in 5" :key="n" class="mobile-loading-row" />
    </div>

    <MobileEmptyState
      v-else-if="taskStore.error"
      title="任务加载失败"
      :description="taskStore.error"
      action="重新加载"
      @action="taskStore.fetchTasks()"
    />
    <MobileEmptyState
      v-else-if="visibleTasks.length === 0"
      :title="filtered ? '没有符合条件的任务' : '暂无任务'"
      :action="filtered ? '清除筛选' : createTarget && !readOnly ? '新建任务' : undefined"
      @action="onEmptyAction"
    />

    <section v-else class="mobile-task-groups" aria-label="任务">
      <article v-for="group in groups" :key="group.key" class="mobile-task-group">
        <button
          type="button"
          class="mobile-task-group-header"
          :aria-expanded="!collapsed[group.key]"
          @click="collapsed[group.key] = !collapsed[group.key]"
        >
          <span class="mobile-group-title">
            <MobileStatusGlyph v-if="group.status" :status="group.status" :size="20" />
            <Folder v-else :size="18" aria-hidden="true" />
            <strong>{{ group.label }}</strong><span>{{ group.tasks.length }}</span>
          </span>
          <ChevronDown :size="18" :class="{ 'is-collapsed': collapsed[group.key] }" aria-hidden="true" />
        </button>
        <div v-if="!collapsed[group.key]" class="mobile-task-group-list">
          <MobileTaskRow
            v-for="task in group.tasks"
            :key="task.id"
            :personal="task.projectKind === 'PERSONAL'"
            :space-label="group.status ? (task.projectKind === 'PERSONAL' ? '个人 · 仅自己' : task.projectName) : undefined"
            :read-only="readOnly"
            show-parent
            :task="task"
            @open="emit('open-task', $event)"
            @parent="(key, id) => emit('open-parent', key, id)"
            @more="emit('more-task', $event)"
          />
        </div>
      </article>
    </section>

    <MobileBottomSheet v-model="filterOpen" title="筛选任务">
      <section v-if="isGlobal" class="mobile-sheet-section">
        <h3>分组</h3>
        <div class="mobile-segmented">
          <button type="button" :class="{ active: !groupByProject }" :aria-pressed="!groupByProject" @click="groupByProject = false">状态</button>
          <button type="button" :class="{ active: groupByProject }" :aria-pressed="groupByProject" @click="groupByProject = true">项目</button>
        </div>
      </section>
      <section v-if="isGlobal" class="mobile-sheet-section">
        <h3>空间</h3>
        <div class="mobile-choice-list">
          <button
            v-for="project in projectStore.activeProjects"
            :key="project.id"
            type="button"
            :class="{ active: filterIds.includes(project.id) }"
            :aria-pressed="filterIds.includes(project.id)"
            @click="toggleProject(project.id)"
          >
            <UserRound v-if="project.kind === 'PERSONAL'" :size="19" aria-hidden="true" />
            <Folder v-else :size="19" aria-hidden="true" />
            <span>{{ project.kind === 'PERSONAL' ? '个人 · 仅自己' : project.name }}</span>
            <span class="mobile-choice-check" aria-hidden="true">✓</span>
          </button>
        </div>
      </section>
      <section class="mobile-sheet-section">
        <h3>状态</h3>
        <div class="mobile-choice-list">
          <button
            v-for="status in statusOrder"
            :key="status"
            type="button"
            :class="{ active: selectedStatuses.includes(status) }"
            :aria-pressed="selectedStatuses.includes(status)"
            @click="toggleStatus(status)"
          >
            <MobileStatusGlyph :status="status" :size="19" />
            <span>{{ getStatusLabel(status) }}</span>
            <span class="mobile-choice-check" aria-hidden="true">✓</span>
          </button>
        </div>
      </section>
      <button type="button" class="mobile-secondary-button mobile-sheet-reset" @click="clearFilters">恢复默认筛选</button>
    </MobileBottomSheet>
  </main>
</template>
