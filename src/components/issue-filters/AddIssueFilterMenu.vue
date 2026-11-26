<script setup lang="ts">
import { computed, nextTick, onUnmounted, ref, watch, type Component } from 'vue'
import { useI18n } from 'vue-i18n'
import {
  BarChart3,
  Check,
  ChevronRight,
  CircleDashed,
  Tag,
  Type as TypeIcon,
  User as UserIcon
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

type SubKey = 'title' | 'status' | 'priority' | 'assignee' | 'labels'

const props = defineProps<{
  projectId: number | null
  assignees: AssigneeOption[]
}>()

defineEmits<{ clear: [] }>()

const store = useTaskStore()
const { t } = useI18n()

const menuSearch = ref('')
const searchInputRef = ref<HTMLInputElement | null>(null)
const activeSub = ref<SubKey | null>(null)
const menuRef = ref<HTMLElement | null>(null)
const submenuRef = ref<HTMLElement | null>(null)
const itemRefs = ref<Map<SubKey, HTMLElement>>(new Map())
let leaveTimer: ReturnType<typeof setTimeout> | null = null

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
  const subWidth = activeSub.value === 'assignee' || activeSub.value === 'title' ? 268 : 180
  let left = menuRect.left - subWidth - 4
  if (left < 8) left = menuRect.right + 4
  return {
    top: `${Math.max(8, itemRect.top - 4)}px`,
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

function scheduleCloseSub() {
  cancelLeaveTimer()
  leaveTimer = setTimeout(() => {
    if (!submenuRef.value?.contains(document.activeElement)) activeSub.value = null
  }, 150)
}

function onRowEnter(key: SubKey) {
  cancelLeaveTimer()
  activeSub.value = key
}

function onRowLeave() {
  scheduleCloseSub()
}

function onSubEnter() {
  cancelLeaveTimer()
}

function onSubLeave() {
  scheduleCloseSub()
}

async function focusSubmenu(key: SubKey) {
  onRowEnter(key)
  await nextTick()
  const panel = submenuRef.value
  if (!panel) return
  const focusTarget = panel.querySelector<HTMLElement>('input, button') ?? panel
  focusTarget.focus()
}

function closeSubmenu(): boolean {
  const key = activeSub.value
  cancelLeaveTimer()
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

const allDimensions = computed<DimRow[]>(() => [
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

/** 与 TaskRowAssigneePicker 一致：搜索成员 + 彩色 initials 头像 */
const assigneeSearch = ref('')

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
        @mouseleave="onRowLeave"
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
        <template v-if="activeSub === 'status'">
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
            <div class="filter-assignee-search">
              <input
                v-model="assigneeSearch"
                type="search"
                class="filter-assignee-search-input"
                :placeholder="t('taskList.assigneeSearchPlaceholder')"
                :aria-label="t('taskList.assigneeSearchPlaceholder')"
                autocomplete="off"
                @click.stop
              />
            </div>
            <ul class="filter-assignee-list">
              <li v-if="showAssigneeUnassignedRow">
                <button type="button"
                class="filter-assignee-row"
                :class="{ selected: isAssigneeChecked('unassigned') }"
                :aria-pressed="isAssigneeChecked('unassigned')"
                @click="selectAssignee('unassigned')"
              >
                <span class="filter-assignee-row-inner">
                  <UserIcon class="filter-assignee-icon" :size="18" aria-hidden="true" />
                  <span class="filter-assignee-label">{{ t('common.unassigned') }}</span>
                </span>
                <Check v-if="isAssigneeChecked('unassigned')" class="filter-assignee-check" :size="16" />
                </button>
              </li>
              <li v-for="assignee in filteredAssignees" :key="assignee.key">
                <button type="button"
                class="filter-assignee-row"
                :class="{ selected: isAssigneeChecked(assignee.key) }"
                :aria-pressed="isAssigneeChecked(assignee.key)"
                @click="selectAssignee(assignee.key)"
              >
                <span class="filter-assignee-row-inner">
                  <img
                    v-if="assignee.avatarUrl"
                    :src="assignee.avatarUrl"
                    :alt="assignee.name"
                    class="filter-assignee-avatar-img"
                  />
                  <span
                    v-else
                    class="filter-assignee-avatar fallback"
                    :style="getAvatarColorByUsername(assignee.name)"
                    >{{ getInitials(assignee.name) }}</span
                  >
                  <span class="filter-assignee-label">{{ assignee.name }}</span>
                  <span v-if="assignee.principalType === 'external'" class="filter-assignee-type">{{ t('assigneeSelect.external') }}</span>
                </span>
                <Check v-if="isAssigneeChecked(assignee.key)" class="filter-assignee-check" :size="16" />
                </button>
              </li>
            </ul>
          </div>
        </template>

        <template v-else-if="activeSub === 'labels'">
          <div v-if="projectId == null" class="filter-submenu-empty">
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
  width: 190px;
}

.filter-menu-search-wrap {
  display: flex;
  align-items: center;
  gap: 8px;
  padding: 8px 12px;
  border-bottom: 1px solid var(--color-border-subtle);
}

.filter-menu-search {
  flex: 1;
  min-width: 0;
  border: none;
  background: transparent;
  font-size: 13px;
  color: var(--color-text-primary);
  outline: none;
}

.filter-menu-search::placeholder {
  color: var(--color-text-muted);
}

.filter-menu-list {
  list-style: none;
  margin: 0;
  padding: 4px 0;
}

.filter-menu-item {
  display: flex;
  align-items: center;
  gap: 10px;
  padding: 5px 12px;
  cursor: pointer;
  transition: background 0.08s;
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
  background: var(--color-bg-hover);
}

.filter-menu-item.active {
  background: var(--color-accent-muted);
}

.filter-menu-item.active .filter-menu-label {
  color: var(--color-accent-text);
}

.filter-menu-icon {
  width: 15px;
  height: 15px;
  color: var(--color-text-muted);
  flex-shrink: 0;
}

.filter-menu-label {
  flex: 1;
  font-size: 13px;
  color: var(--color-text-primary);
}

.filter-menu-arrow {
  width: 14px;
  height: 14px;
  color: var(--color-text-muted);
  opacity: 0.5;
}

.filter-submenu {
  position: fixed;
  box-sizing: border-box;
  max-height: 320px;
  overflow-y: auto;
  background: var(--color-bg-base);
  border: 1px solid var(--color-border-subtle);
  border-radius: 8px;
  box-shadow: 0 4px 16px rgba(0, 0, 0, 0.12), 0 1px 3px rgba(0, 0, 0, 0.08);
  z-index: 9999;
}

.filter-submenu--assignee-panel {
  overflow: hidden;
  display: flex;
  flex-direction: column;
  padding: 0;
}

.filter-submenu--title-panel {
  padding: 10px;
}

.filter-title-wrap {
  display: grid;
  gap: 6px;
}

.filter-title-label {
  color: var(--color-text-secondary);
  font-size: 12px;
  font-weight: 500;
}

.filter-title-input {
  width: 100%;
  box-sizing: border-box;
  padding: 7px 8px;
  color: var(--color-text-primary);
  background: var(--color-bg-base);
  border: 1px solid var(--color-border-subtle);
  border-radius: 6px;
  outline: none;
  font: inherit;
  font-size: 13px;
}

.filter-title-input:focus {
  border-color: var(--color-focus-ring);
}

.filter-assignee-wrap {
  display: flex;
  flex-direction: column;
  min-height: 0;
  max-height: 320px;
}

.filter-assignee-search {
  flex-shrink: 0;
  padding: 6px 10px 8px;
  border-bottom: 1px solid var(--color-border-subtle);
  background: var(--color-bg-base);
}

.filter-assignee-search-input {
  width: 100%;
  box-sizing: border-box;
  padding: 6px 8px;
  font-size: 13px;
  color: var(--color-text-primary);
  background: var(--color-bg-base);
  border: 1px solid var(--color-border-subtle);
  border-radius: 6px;
  outline: none;
}

.filter-assignee-search-input:focus {
  border-color: var(--color-focus-ring);
}

.filter-assignee-list {
  list-style: none;
  margin: 0;
  padding: 4px 0;
  overflow-y: auto;
  min-height: 0;
  flex: 1;
}

.filter-assignee-row {
  display: flex;
  align-items: center;
  gap: 8px;
  padding: 8px 12px;
  cursor: pointer;
  transition: background 0.08s;
}

.filter-assignee-row:hover {
  background: var(--color-bg-hover);
}
.filter-assignee-row.selected {
  background: var(--color-accent-muted);
}

.filter-assignee-row-inner {
  display: flex;
  align-items: center;
  gap: 8px;
  flex: 1;
  min-width: 0;
}

.filter-assignee-icon {
  flex-shrink: 0;
  color: var(--color-text-muted);
}

.filter-assignee-avatar-img {
  width: 22px;
  height: 22px;
  border-radius: 50%;
  object-fit: cover;
  flex-shrink: 0;
}

.filter-assignee-avatar.fallback {
  width: 22px;
  height: 22px;
  border-radius: 50%;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  font-size: 10px;
  font-weight: 600;
  flex-shrink: 0;
}

.filter-assignee-label {
  font-size: 13px;
  color: var(--color-text-primary);
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.filter-assignee-type {
  color: var(--color-text-muted);
  font-size: 10px;
}

.filter-assignee-check {
  flex-shrink: 0;
  color: var(--color-text-primary);
}

.filter-assignee-row.selected .filter-assignee-label {
  font-weight: 500;
}

.filter-submenu-list {
  list-style: none;
  margin: 0;
  padding: 4px 0;
}

.filter-submenu-item {
  display: flex;
  align-items: center;
  gap: 10px;
  padding: 6px 12px;
  cursor: pointer;
  transition: background 0.08s;
}

.filter-submenu-item:hover {
  background: var(--color-bg-hover);
}

.filter-submenu-item.selected {
  background: var(--color-accent-muted);
}

.filter-submenu-icon {
  width: 15px;
  height: 15px;
  color: var(--color-text-muted);
  flex-shrink: 0;
}

.filter-submenu-avatar {
  width: 20px;
  height: 20px;
  border-radius: 50%;
  background: linear-gradient(135deg, #667eea 0%, #764ba2 100%);
  color: #fff;
  font-size: 10px;
  font-weight: 600;
  display: flex;
  align-items: center;
  justify-content: center;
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
  font-size: 13px;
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
}

.filter-submenu-empty,
.filter-submenu-error {
  padding: 16px 12px;
  font-size: 12px;
  color: var(--color-text-muted);
  text-align: center;
}

.filter-submenu-error {
  color: var(--color-danger, #dc2626);
}
</style>
