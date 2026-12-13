<script setup lang="ts">
import { computed, nextTick, onUnmounted, ref, watch, type Component } from 'vue'
import { useI18n } from 'vue-i18n'
import {
  BarChart3,
  Check,
  ChevronRight,
  Folder,
  CircleDashed,
  Search,
  Tag,
  Type as TypeIcon,
  User as UserIcon,
  UserRound,
  X
} from 'lucide-vue-next'
import type { AssigneeOption, Status, Priority } from '../../types/domain'
import { useTaskStore } from '../../store/taskStore'
import { projectApi } from '../../services/api/project'
import { getStatusLabel, getPriorityLabel } from '../../utils/enumLabels'
import {
  PriorityUrgentIcon,
  PriorityHighIcon,
  PriorityMediumIcon,
  PriorityLowIcon
} from '../icons/PriorityIcons'
import { getInitials, getAvatarColorByUsername } from '../../utils/avatar'
import TaskStatusIcon from '../TaskStatusIcon.vue'

type SubKey = 'project' | 'title' | 'status' | 'priority' | 'assignee' | 'labels'

const props = defineProps<{
  projectId: number | null
  projects?: Array<{ id: number; name: string }>
  assignees: AssigneeOption[]
}>()

const emit = defineEmits<{ clear: []; projects: [ids: number[]] }>()

const store = useTaskStore()
const { t } = useI18n()

const menuSearch = ref('')
const searchInputRef = ref<HTMLInputElement | null>(null)
const activeSub = ref<SubKey | null>(null)
const menuRef = ref<HTMLElement | null>(null)
const submenuRef = ref<HTMLElement | null>(null)
const itemRefs = ref<Map<SubKey, HTMLElement>>(new Map())
let leaveTimer: ReturnType<typeof setTimeout> | null = null
let openTimer: ReturnType<typeof setTimeout> | null = null
let hoveredRow: SubKey | null = null
let safeTriangle: { x: number; y: number; edgeX: number; top: number; bottom: number } | null = null

function setItemRef(el: HTMLElement | null, key: SubKey) {
  if (el) itemRefs.value.set(key, el)
  else itemRefs.value.delete(key)
}

const subMenuStyle = computed(() => {
  if (!activeSub.value) return { display: 'none' }
  const itemEl = itemRefs.value.get(activeSub.value)
  const menuEl = menuRef.value
  if (!itemEl || !menuEl) return { display: 'none' }
  const menuRect = menuEl.getBoundingClientRect()
  const itemRect = itemEl.getBoundingClientRect()
  const subWidth = activeSub.value === 'assignee' || activeSub.value === 'title' ? 252 : 188
  const gap = 8
  const estimatedMaxHeight = activeSub.value === 'title' ? 116 : 336
  let left = menuRect.left - subWidth - gap
  if (left < 8) left = menuRect.right + gap
  const maxTop = Math.max(8, window.innerHeight - estimatedMaxHeight - 12)
  const top = Math.min(Math.max(8, itemRect.top - 6), maxTop)
  return {
    top: `${top}px`,
    left: `${left}px`,
    width: `${subWidth}px`
  }
})

function cancelLeaveTimer() {
  if (leaveTimer != null) {
    clearTimeout(leaveTimer)
    leaveTimer = null
  }
}

function cancelOpenTimer() {
  if (openTimer != null) {
    clearTimeout(openTimer)
    openTimer = null
  }
}

function stopTrackingPointer() {
  safeTriangle = null
  document.removeEventListener('mousemove', onPointerMove)
}

function isInSafeTriangle(event: MouseEvent) {
  if (!safeTriangle) return false
  const { x, y, edgeX, top, bottom } = safeTriangle
  const progress = (event.clientX - x) / (edgeX - x)
  if (progress < 0 || progress > 1) return false
  const topAtPointer = y + (top - y) * progress
  const bottomAtPointer = y + (bottom - y) * progress
  return event.clientY >= topAtPointer && event.clientY <= bottomAtPointer
}

function scheduleOpenSub(key: SubKey) {
  cancelOpenTimer()
  openTimer = setTimeout(() => {
    openTimer = null
    activeSub.value = key
  }, 160)
}

function scheduleCloseSub() {
  cancelLeaveTimer()
  leaveTimer = setTimeout(() => {
    leaveTimer = null
    if (!submenuRef.value?.contains(document.activeElement)) {
      activeSub.value = null
      stopTrackingPointer()
    }
  }, 200)
}

function onRowEnter(key: SubKey) {
  hoveredRow = key
  cancelLeaveTimer()
  if (key === activeSub.value) {
    cancelOpenTimer()
    stopTrackingPointer()
  } else if (!safeTriangle) {
    scheduleOpenSub(key)
  }
}

function onRowLeave(key: SubKey, event: MouseEvent) {
  hoveredRow = null
  cancelOpenTimer()
  if (key === activeSub.value && submenuRef.value) {
    const rect = submenuRef.value.getBoundingClientRect()
    const edgeX = rect.right < event.clientX ? rect.right : rect.left
    if (edgeX !== event.clientX) {
      safeTriangle = { x: event.clientX, y: event.clientY, edgeX, top: rect.top, bottom: rect.bottom }
      document.addEventListener('mousemove', onPointerMove)
      scheduleCloseSub()
      return
    }
  }
  if (!safeTriangle) scheduleCloseSub()
}

function onPointerMove(event: MouseEvent) {
  if (isInSafeTriangle(event)) {
    cancelLeaveTimer()
    return
  }
  stopTrackingPointer()
  if (hoveredRow && hoveredRow !== activeSub.value) {
    scheduleOpenSub(hoveredRow)
  } else if (!hoveredRow) {
    scheduleCloseSub()
  }
}

function onSubEnter() {
  cancelLeaveTimer()
  cancelOpenTimer()
  stopTrackingPointer()
}

function onSubLeave() {
  stopTrackingPointer()
  scheduleCloseSub()
}

async function focusSubmenu(key: SubKey) {
  cancelLeaveTimer()
  cancelOpenTimer()
  stopTrackingPointer()
  activeSub.value = key
  await nextTick()
  const panel = submenuRef.value
  if (!panel) return
  const focusTarget = panel.querySelector<HTMLElement>('input, button') ?? panel
  focusTarget.focus()
}

function closeSubmenu(): boolean {
  const key = activeSub.value
  cancelLeaveTimer()
  cancelOpenTimer()
  stopTrackingPointer()
  if (!key) return false
  activeSub.value = null
  itemRefs.value.get(key)?.focus()
  return true
}

function onSubmenuKeydown(event: KeyboardEvent) {
  if (event.key !== 'Escape' && event.key !== 'ArrowLeft') return
  if (event.key === 'ArrowLeft' && event.target instanceof HTMLInputElement) return
  event.preventDefault()
  event.stopPropagation()
  closeSubmenu()
}

type DimRow = { key: SubKey; label: string; icon: Component }

function toggleProject(id: number) {
  const ids = store.globalProjectIds
  emit('projects', ids.includes(id) ? ids.filter(item => item !== id) : [...ids, id])
}

const aggregateLabels = computed(() => {
  const labels = new Map<string, number>()
  for (const task of store.tasks) {
    for (const label of task.labels ?? []) labels.set(label.name, label.id)
  }
  return [...labels].sort(([a], [b]) => a.localeCompare(b))
})

function toggleGlobalLabel(name: string) {
  const names = store.filterLabelNames
  store.filterLabelNames = names.includes(name) ? names.filter(item => item !== name) : [...names, name]
}

const allDimensions = computed<DimRow[]>(() => [
  ...(props.projects ? [{ key: 'project' as const, label: t('common.project'), icon: Folder }] : []),
  { key: 'title', label: t('common.title'), icon: TypeIcon },
  { key: 'status', label: t('common.status'), icon: CircleDashed },
  { key: 'priority', label: t('common.priority'), icon: BarChart3 },
  { key: 'assignee', label: t('common.assignee'), icon: UserIcon },
  { key: 'labels', label: t('common.labels'), icon: Tag }
])

const visibleDimensions = computed(() => {
  const q = menuSearch.value.trim().toLowerCase()
  if (!q) return allDimensions.value
  return allDimensions.value.filter((d) => d.label.toLowerCase().includes(q))
})

const statusOptions: Status[] = ['backlog', 'todo', 'in_progress', 'in_review', 'done', 'canceled', 'duplicate']

const priorityOptions: { value: Priority; icon: Component }[] = [
  { value: 'urgent', icon: PriorityUrgentIcon as Component },
  { value: 'high', icon: PriorityHighIcon as Component },
  { value: 'medium', icon: PriorityMediumIcon as Component },
  { value: 'low', icon: PriorityLowIcon as Component }
]

function selectStatus(val: Status) {
  store.toggleFilterStatus(val)
}

function selectPriority(val: Priority) {
  store.toggleFilterPriority(val)
}

function selectAssignee(val: string | 'unassigned') {
  store.toggleFilterAssignee(val)
}

function isStatusChecked(val: Status): boolean {
  return store.filterStatusList.includes(val)
}

function isPriorityChecked(val: Priority): boolean {
  return store.filterPriorityList.includes(val)
}

function isAssigneeChecked(val: string | 'unassigned'): boolean {
  return store.filterAssigneeList.includes(val)
}

/** 与 AssigneeSelect 一致：搜索成员 + 冰雾色阶 initials 头像 */
const assigneeSearch = ref('')
const assigneeSearchInputRef = ref<HTMLInputElement | null>(null)

function assigneeAvatarStyle(assignee: AssigneeOption): { background: string; color: string } | undefined {
  return assignee.principalType !== 'external'
    ? getAvatarColorByUsername(assignee.name)
    : undefined
}

function clearAssigneeSearch() {
  assigneeSearch.value = ''
  nextTick(() => assigneeSearchInputRef.value?.focus())
}

const sortedAssignees = computed(() => {
  const list = [...props.assignees]
  list.sort((a, b) => a.name.localeCompare(b.name, undefined, { sensitivity: 'base' }))
  return list
})

const filteredAssignees = computed(() => {
  const q = assigneeSearch.value.trim().toLowerCase()
  if (!q) return sortedAssignees.value
  return sortedAssignees.value.filter((assignee) => assignee.name.toLowerCase().includes(q))
})

const showAssigneeUnassignedRow = computed(() => {
  const q = assigneeSearch.value.trim().toLowerCase()
  if (!q) return true
  return t('common.unassigned').toLowerCase().includes(q)
})

const showAssigneeDivider = computed(
  () => !assigneeSearch.value.trim() && showAssigneeUnassignedRow.value && filteredAssignees.value.length > 0
)

const labelsSearch = ref('')
const labelsLoading = ref(false)
const labelsError = ref<string | null>(null)
const labelRows = ref<{ id: number; name: string }[]>([])
let labelsSearchTimer: ReturnType<typeof setTimeout> | null = null
const labelsCache = new Map<string, { id: number; name: string }[]>()

function cacheKey(query: string) {
  return `${props.projectId ?? 'none'}:${query.trim().toLowerCase()}`
}

async function loadLabels(query: string) {
  const pid = props.projectId
  if (pid == null) {
    labelRows.value = []
    return
  }
  const key = cacheKey(query)
  const hit = labelsCache.get(key)
  if (hit) {
    labelRows.value = hit
    labelsError.value = null
    return
  }
  labelsLoading.value = true
  labelsError.value = null
  try {
    const list = await projectApi.listLabels(pid, query.trim() || undefined)
    labelsCache.set(key, list)
    labelRows.value = list
  } catch {
    labelsError.value = t('boardView.labelsLoadFailed')
    labelRows.value = []
  } finally {
    labelsLoading.value = false
  }
}

function scheduleLabelsLoad(query: string) {
  if (labelsSearchTimer != null) clearTimeout(labelsSearchTimer)
  labelsSearchTimer = setTimeout(() => loadLabels(query), 250)
}

watch(activeSub, (k) => {
  if (k === 'labels') {
    labelsSearch.value = ''
    loadLabels('')
  }
  if (k === 'assignee') {
    assigneeSearch.value = ''
  }
})

watch(labelsSearch, (q) => {
  if (activeSub.value !== 'labels') return
  scheduleLabelsLoad(q)
})

watch(
  () => props.projectId,
  (pid, prev) => {
    if (pid !== prev) {
      labelsCache.clear()
      if (activeSub.value === 'labels' && pid != null) loadLabels(labelsSearch.value)
    }
  }
)

onUnmounted(() => {
  cancelLeaveTimer()
  cancelOpenTimer()
  stopTrackingPointer()
  if (labelsSearchTimer != null) clearTimeout(labelsSearchTimer)
})

function isLabelChecked(id: number) {
  return store.filterLabelIds.includes(id)
}

const LABEL_COLORS = [
  '#e53935', '#d81b60', '#8e24aa', '#5e35b1',
  '#3949ab', '#1e88e5', '#039be5', '#00acc1',
  '#00897b', '#43a047', '#7cb342', '#c0ca33',
  '#fdd835', '#ffb300', '#fb8c00', '#f4511e'
]

function labelColor(id: number): string {
  return LABEL_COLORS[id % LABEL_COLORS.length] ?? '#6366f1'
}

defineExpose({
  focusMenuSearch: () => searchInputRef.value?.focus(),
  closeSubmenu
})
</script>

<template>
  <div ref="menuRef" class="filter-menu">
    <div class="filter-menu-search-wrap">
      <input
        ref="searchInputRef"
        v-model="menuSearch"
        type="text"
        class="filter-menu-search"
        :placeholder="t('boardView.addFilterPlaceholder')"
        autocomplete="off"
        @keydown.down.prevent="visibleDimensions[0] && itemRefs.get(visibleDimensions[0].key)?.focus()"
      />
    </div>

    <ul class="filter-menu-list">
      <li
        v-for="dim in visibleDimensions"
        :key="dim.key"
        @mouseenter="onRowEnter(dim.key)"
        @mouseleave="onRowLeave(dim.key, $event)"
      >
        <button
          :ref="(el) => setItemRef(el as HTMLElement, dim.key)"
          type="button"
          class="filter-menu-item"
          :class="{ active: activeSub === dim.key }"
          :aria-expanded="activeSub === dim.key"
          @click="focusSubmenu(dim.key)"
          @keydown.right.prevent="focusSubmenu(dim.key)"
        >
          <component :is="dim.icon" class="filter-menu-icon" />
          <span class="filter-menu-label">{{ dim.label }}</span>
          <ChevronRight class="filter-menu-arrow" />
        </button>
      </li>
    </ul>

    <Teleport to="body">
      <div
        v-if="activeSub != null"
        ref="submenuRef"
        class="filter-submenu"
        :class="{
          'filter-submenu--assignee-panel': activeSub === 'assignee',
          'filter-submenu--title-panel': activeSub === 'title'
        }"
        data-filter-submenu
        tabindex="-1"
        :style="subMenuStyle"
        @mouseenter="onSubEnter"
        @mouseleave="onSubLeave"
        @keydown="onSubmenuKeydown"
      >
        <div v-if="activeSub === 'title'" class="filter-title-wrap">
          <label class="filter-title-label" for="issue-title-filter-input">
            {{ t('boardView.filterOp.contains') }}
          </label>
          <input
            id="issue-title-filter-input"
            v-model="store.searchQuery"
            type="search"
            maxlength="200"
            class="filter-title-input"
            :placeholder="t('boardView.titleFilterPlaceholder')"
            :aria-label="t('boardView.titleFilterPlaceholder')"
            autocomplete="off"
            @click.stop
          />
        </div>
        <ul v-if="activeSub === 'project'" class="filter-submenu-list">
          <li v-for="project in projects" :key="project.id">
            <button type="button" class="filter-submenu-item"
              :class="{ selected: store.globalProjectIds.includes(project.id) }"
              :aria-pressed="store.globalProjectIds.includes(project.id)" @click="toggleProject(project.id)">
              <span class="filter-submenu-label">{{ project.name }}</span>
              <Check v-if="store.globalProjectIds.includes(project.id)" class="filter-submenu-check" />
            </button>
          </li>
        </ul>
        <template v-else-if="activeSub === 'status'">
          <ul class="filter-submenu-list">
            <li v-for="status in statusOptions" :key="status">
              <button type="button" class="filter-submenu-item" :class="{ selected: isStatusChecked(status) }" :aria-pressed="isStatusChecked(status)" @click="selectStatus(status)">
                <TaskStatusIcon :status="status" :size="15" />
                <span class="filter-submenu-label">{{ getStatusLabel(status) }}</span>
                <Check v-if="isStatusChecked(status)" class="filter-submenu-check" />
              </button>
            </li>
          </ul>
        </template>

        <template v-else-if="activeSub === 'priority'">
          <ul class="filter-submenu-list">
            <li v-for="opt in priorityOptions" :key="opt.value">
              <button type="button" class="filter-submenu-item" :class="{ selected: isPriorityChecked(opt.value) }" :aria-pressed="isPriorityChecked(opt.value)" @click="selectPriority(opt.value)">
                <component :is="opt.icon" class="filter-submenu-icon" />
                <span class="filter-submenu-label">{{ getPriorityLabel(opt.value) }}</span>
                <Check v-if="isPriorityChecked(opt.value)" class="filter-submenu-check" />
              </button>
            </li>
          </ul>
        </template>

        <template v-else-if="activeSub === 'assignee'">
          <div class="filter-assignee-wrap">
            <label class="filter-assignee-search">
              <Search class="filter-assignee-search-icon" :size="14" aria-hidden="true" />
              <input
                ref="assigneeSearchInputRef"
                v-model="assigneeSearch"
                type="search"
                class="filter-assignee-search-input"
                :placeholder="t('taskList.assigneeSearchPlaceholder')"
                :aria-label="t('taskList.assigneeSearchPlaceholder')"
                autocomplete="off"
                @click.stop
              />
              <button
                v-if="assigneeSearch"
                type="button"
                class="filter-assignee-search-clear no-tight"
                :aria-label="t('assigneeSelect.clearSearch')"
                @click.stop="clearAssigneeSearch"
              >
                <X :size="12" aria-hidden="true" />
              </button>
            </label>
            <ul class="filter-assignee-list">
              <li v-if="showAssigneeUnassignedRow">
                <button
                  type="button"
                  class="filter-assignee-row"
                  :class="{ selected: isAssigneeChecked('unassigned') }"
                  :aria-pressed="isAssigneeChecked('unassigned')"
                  @click="selectAssignee('unassigned')"
                >
                  <span class="filter-assignee-row-inner">
                    <span class="filter-assignee-avatar filter-assignee-avatar--placeholder" aria-hidden="true">
                      <UserRound :size="12" />
                    </span>
                    <span class="filter-assignee-label">{{ t('common.unassigned') }}</span>
                  </span>
                  <Check v-if="isAssigneeChecked('unassigned')" class="filter-assignee-check" :size="14" :stroke-width="2.25" />
                </button>
              </li>
              <li v-if="showAssigneeDivider" class="filter-assignee-divider" role="separator" />
              <li v-for="assignee in filteredAssignees" :key="assignee.key">
                <button
                  type="button"
                  class="filter-assignee-row"
                  :class="{ selected: isAssigneeChecked(assignee.key) }"
                  :aria-pressed="isAssigneeChecked(assignee.key)"
                  @click="selectAssignee(assignee.key)"
                >
                  <span class="filter-assignee-row-inner">
                    <span
                      v-if="assignee.avatarUrl"
                      class="filter-assignee-avatar filter-assignee-avatar--photo"
                      aria-hidden="true"
                    >
                      <img
                        :src="assignee.avatarUrl"
                        :alt="assignee.name"
                        class="filter-assignee-avatar-img"
                      />
                    </span>
                    <span
                      v-else
                      class="filter-assignee-avatar fallback"
                      :style="assigneeAvatarStyle(assignee)"
                      aria-hidden="true"
                      >{{ getInitials(assignee.name) }}</span
                    >
                    <span class="filter-assignee-label">{{ assignee.name }}</span>
                    <span v-if="assignee.principalType === 'external'" class="filter-assignee-type">{{ t('assigneeSelect.external') }}</span>
                  </span>
                  <Check v-if="isAssigneeChecked(assignee.key)" class="filter-assignee-check" :size="14" :stroke-width="2.25" />
                </button>
              </li>
              <li
                v-if="!showAssigneeUnassignedRow && filteredAssignees.length === 0"
                class="filter-submenu-empty"
                role="status"
              >
                {{ t('assigneeSelect.noResults') }}
              </li>
            </ul>
          </div>
        </template>

        <template v-else-if="activeSub === 'labels'">
          <template v-if="projects">
            <ul v-if="aggregateLabels.length" class="filter-submenu-list">
              <li v-for="[name, id] in aggregateLabels" :key="name">
                <button type="button" class="filter-submenu-item"
                  :class="{ selected: store.filterLabelNames.includes(name) }"
                  :aria-pressed="store.filterLabelNames.includes(name)" @click="toggleGlobalLabel(name)">
                  <span class="filter-submenu-dot" :style="{ background: labelColor(id) }" />
                  <span class="filter-submenu-label">{{ name }}</span>
                  <Check v-if="store.filterLabelNames.includes(name)" class="filter-submenu-check" />
                </button>
              </li>
            </ul>
            <div v-else class="filter-submenu-empty">{{ t('boardView.noLabelsMatch') }}</div>
          </template>
          <div v-else-if="projectId == null" class="filter-submenu-empty">
            {{ t('boardView.labelsNeedProject') }}
          </div>
          <div v-else-if="labelsLoading" class="filter-submenu-empty">
            {{ t('boardView.labelsLoading') }}
          </div>
          <div v-else-if="labelsError" class="filter-submenu-error">
            {{ labelsError }}
          </div>
          <template v-else>
            <div v-if="labelRows.length === 0" class="filter-submenu-empty">
              {{ t('boardView.noLabelsMatch') }}
            </div>
            <ul v-else class="filter-submenu-list">
              <li v-for="row in labelRows" :key="row.id">
                <button type="button" class="filter-submenu-item" :class="{ selected: isLabelChecked(row.id) }" :aria-pressed="isLabelChecked(row.id)" @click="store.toggleFilterLabelId(row.id)">
                  <span class="filter-submenu-dot" :style="{ background: labelColor(row.id) }" />
                  <span class="filter-submenu-label">{{ row.name }}</span>
                  <Check v-if="isLabelChecked(row.id)" class="filter-submenu-check" />
                </button>
              </li>
            </ul>
          </template>
        </template>
      </div>
    </Teleport>
  </div>
</template>


<style scoped>
.filter-menu {
  width: 100%;
  min-width: 196px;
}

.filter-menu-search-wrap {
  display: flex;
  align-items: center;
  gap: 8px;
  min-height: 38px;
  padding: 0 12px;
  border-bottom: 1px solid var(--color-border-subtle);
}

.filter-menu-search {
  flex: 1;
  min-width: 0;
  min-height: 34px;
  padding: 4px 0;
  border: none;
  background: transparent;
  font-size: var(--font-size-body);
  color: var(--color-text-primary);
  outline: none;
}

.filter-menu-search::placeholder {
  color: var(--color-text-muted);
}

.filter-menu-list {
  display: flex;
  flex-direction: column;
  gap: 2px;
  list-style: none;
  margin: 0;
  padding: 6px;
}

.filter-menu-item {
  display: flex;
  align-items: center;
  gap: 8px;
  min-height: 32px;
  padding: 5px 8px;
  border-radius: var(--radius-sm);
  cursor: pointer;
  transition: background var(--transition-fast), color var(--transition-fast);
}

.filter-menu-item,
.filter-submenu-item,
.filter-assignee-row {
  width: 100%;
  text-align: start;
}

.filter-menu-item:focus-visible,
.filter-submenu-item:focus-visible,
.filter-assignee-row:focus-visible {
  outline: 2px solid var(--color-focus-ring);
  outline-offset: -2px;
}

.filter-menu-item:hover {
  background: var(--sidebar-item-hover);
}

.filter-menu-item.active {
  background: var(--color-bg-active);
}

.filter-menu-item.active .filter-menu-label {
  color: var(--color-text-primary);
  font-weight: var(--font-weight-medium);
}

.filter-menu-item.active .filter-menu-icon,
.filter-menu-item.active .filter-menu-arrow {
  color: var(--color-text-primary);
  opacity: 0.85;
}

.filter-menu-icon {
  width: 15px;
  height: 15px;
  color: var(--color-text-muted);
  flex-shrink: 0;
  transition: color var(--transition-fast);
}

.filter-menu-label {
  flex: 1;
  font-size: var(--font-size-body);
  color: var(--color-text-primary);
}

.filter-menu-arrow {
  width: 14px;
  height: 14px;
  color: var(--color-text-muted);
  opacity: 0.55;
  transition: color var(--transition-fast), opacity var(--transition-fast), transform var(--transition-fast);
}

.filter-menu-item.active .filter-menu-arrow {
  transform: translateX(1px);
}

.filter-submenu {
  position: fixed;
  box-sizing: border-box;
  max-height: 336px;
  overflow-y: auto;
  background: var(--color-bg-elevated);
  border: 1px solid var(--color-border);
  border-radius: var(--radius-lg);
  box-shadow: var(--shadow-popover), inset 0 1px 0 var(--color-border-specular);
  z-index: 9999;
  animation: filter-submenu-in 150ms cubic-bezier(0.2, 0.9, 0.3, 1);
  transform-origin: top right;
}

@keyframes filter-submenu-in {
  from {
    opacity: 0;
    transform: translateY(-3px) scale(0.985);
  }
  to {
    opacity: 1;
    transform: translateY(0) scale(1);
  }
}

@keyframes filter-check-pop {
  from {
    opacity: 0;
    transform: scale(0.72);
  }
  to {
    opacity: 1;
    transform: scale(1);
  }
}

.filter-submenu--assignee-panel {
  overflow: hidden;
  display: flex;
  flex-direction: column;
  padding: 0;
}

.filter-submenu--title-panel {
  padding: 10px 12px 12px;
}

.filter-title-wrap {
  display: grid;
  gap: 6px;
}

.filter-title-label {
  color: var(--color-text-secondary);
  font-size: var(--font-size-caption);
  font-weight: var(--font-weight-medium);
}

.filter-title-input {
  width: 100%;
  box-sizing: border-box;
  padding: 6px 10px;
  color: var(--color-text-primary);
  background: var(--color-bg-base);
  border: 1px solid var(--color-border);
  border-radius: var(--radius-sm);
  outline: none;
  font: inherit;
  font-size: var(--font-size-body);
  transition: border-color var(--transition-fast), background var(--transition-fast);
}

.filter-title-input:focus {
  border-color: var(--color-focus-ring);
  background: var(--color-bg-elevated);
}

.filter-assignee-wrap {
  display: flex;
  flex-direction: column;
  min-height: 0;
  max-height: 336px;
}

.filter-assignee-search {
  display: flex;
  align-items: center;
  gap: 8px;
  flex-shrink: 0;
  min-height: 38px;
  padding: 0 12px;
  border-bottom: 1px solid var(--color-border-subtle);
  background: var(--color-bg-elevated);
  cursor: text;
}

.filter-assignee-search-icon {
  flex: 0 0 auto;
  color: var(--color-text-muted);
  transition: color var(--transition-fast);
}

.filter-assignee-search:focus-within .filter-assignee-search-icon {
  color: var(--color-text-primary);
}

.filter-assignee-search-input {
  flex: 1;
  width: 100%;
  min-width: 0;
  min-height: 34px;
  padding: 4px 0;
  font-size: var(--font-size-body);
  color: var(--color-text-primary);
  background: transparent;
  border: none;
  outline: none;
}

.filter-assignee-search-input::placeholder {
  color: var(--color-text-muted);
}

.filter-assignee-search-input::-webkit-search-cancel-button {
  display: none;
}

.filter-assignee-search-clear {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 18px;
  height: 18px;
  padding: 0;
  flex: 0 0 18px;
  border-radius: var(--radius-full);
  color: var(--color-text-muted);
  background: transparent;
  transition: background var(--transition-fast), color var(--transition-fast);
}

.filter-assignee-search-clear:hover {
  background: var(--sidebar-item-hover);
  color: var(--color-text-primary);
}

.filter-assignee-list {
  display: flex;
  flex-direction: column;
  gap: 2px;
  list-style: none;
  margin: 0;
  padding: 6px;
  overflow-y: auto;
  min-height: 0;
  flex: 1;
  scrollbar-width: thin;
  scrollbar-color: var(--color-border-strong) transparent;
}

.filter-assignee-divider {
  height: 1px;
  margin: 4px 8px;
  background: var(--color-border-subtle);
  flex-shrink: 0;
}

.filter-assignee-row {
  display: flex;
  align-items: center;
  gap: 8px;
  min-height: 34px;
  padding: 5px 8px;
  border-radius: var(--radius-sm);
  cursor: pointer;
  transition: background var(--transition-fast), color var(--transition-fast), transform 80ms ease;
}

.filter-assignee-row:hover {
  background: var(--sidebar-item-hover);
}

.filter-assignee-row:active {
  transform: scale(0.99);
}

.filter-assignee-row.selected {
  background: var(--color-bg-active);
}

.filter-assignee-row.selected:hover {
  background: var(--sidebar-item-hover-strong);
}

.filter-assignee-row-inner {
  display: flex;
  align-items: center;
  gap: 8px;
  flex: 1;
  min-width: 0;
}

.filter-assignee-avatar {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 24px;
  height: 24px;
  flex: 0 0 24px;
  box-sizing: border-box;
  border-radius: var(--radius-full);
  border: 1px solid var(--color-avatar-border);
  box-shadow: var(--shadow-subtle);
  background: var(--color-avatar-bg);
  color: var(--color-avatar-text);
  font-size: 10px;
  font-weight: var(--font-weight-medium);
  line-height: 1;
  letter-spacing: -0.02em;
  overflow: hidden;
}

.filter-assignee-avatar--photo {
  padding: 0;
}

.filter-assignee-avatar--placeholder {
  background: var(--color-bg-base);
  border: 1px dashed var(--color-border-strong);
  box-shadow: none;
  color: var(--color-text-muted);
}

.filter-assignee-avatar-img {
  width: 100%;
  height: 100%;
  object-fit: cover;
  display: block;
}

.filter-assignee-label {
  font-size: var(--font-size-body);
  color: var(--color-text-primary);
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.filter-assignee-type {
  flex: 0 0 auto;
  padding: 1px 6px;
  border-radius: var(--radius-full);
  background: var(--color-bg-base);
  border: 1px solid var(--color-border-subtle);
  color: var(--color-text-muted);
  font-size: 10px;
  font-weight: var(--font-weight-medium);
  line-height: 1.4;
}

.filter-assignee-check {
  flex-shrink: 0;
  color: var(--color-accent);
  animation: filter-check-pop 150ms cubic-bezier(0.2, 0.9, 0.3, 1);
}

.filter-assignee-row.selected .filter-assignee-label {
  font-weight: var(--font-weight-medium);
}

.filter-submenu-list {
  display: flex;
  flex-direction: column;
  gap: 2px;
  list-style: none;
  margin: 0;
  padding: 6px;
}

.filter-submenu-item {
  display: flex;
  align-items: center;
  gap: 8px;
  min-height: 32px;
  padding: 5px 8px;
  border-radius: var(--radius-sm);
  cursor: pointer;
  transition: background var(--transition-fast), color var(--transition-fast);
}

.filter-submenu-item:hover {
  background: var(--sidebar-item-hover);
}

.filter-submenu-item.selected {
  background: var(--color-bg-active);
}

.filter-submenu-item.selected:hover {
  background: var(--sidebar-item-hover-strong);
}

.filter-submenu-item.selected .filter-submenu-label {
  font-weight: var(--font-weight-medium);
}

.filter-submenu-icon {
  width: 15px;
  height: 15px;
  color: var(--color-text-muted);
  flex-shrink: 0;
}

.filter-submenu-dot {
  width: 8px;
  height: 8px;
  border-radius: 50%;
  flex-shrink: 0;
}

.filter-submenu-label {
  flex: 1;
  font-size: var(--font-size-body);
  color: var(--color-text-primary);
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}

.filter-submenu-check {
  width: 14px;
  height: 14px;
  color: var(--color-accent);
  flex-shrink: 0;
  animation: filter-check-pop 150ms cubic-bezier(0.2, 0.9, 0.3, 1);
}

.filter-submenu-empty,
.filter-submenu-error {
  padding: 20px 12px;
  font-size: var(--font-size-caption);
  color: var(--color-text-muted);
  text-align: center;
}

.filter-submenu-error {
  color: var(--color-danger, #dc2626);
}

@media (prefers-reduced-motion: reduce) {
  .filter-submenu,
  .filter-assignee-check,
  .filter-submenu-check {
    animation: none;
  }
  .filter-assignee-row:active,
  .filter-menu-item.active .filter-menu-arrow {
    transform: none;
  }
}
</style>
