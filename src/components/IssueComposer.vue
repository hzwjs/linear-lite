<script setup lang="ts">
import { computed, nextTick, ref, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import { useTaskStore } from '../store/taskStore'
import type { Priority, Status } from '../types/domain'
import { useTaskDestination } from '../composables/useTaskDestination'
import { parseDateInputValue, todayDateInputValue } from '../utils/taskDate'
import { randomClientId } from '../utils/clientId'
import { attachmentsApi } from '../services/api/attachments'
import { toApiError } from '../services/api/index'
import { getPriorityLabel, getStatusLabel } from '../utils/enumLabels'
import { blockNoteDocHasPersistableContent, parseBlockNoteStoredBlocks } from '../utils/blockNoteDescription'
import TaskTitleField from './TaskTitleField.vue'
import BlockNoteEditorWrapper from './BlockNoteEditorWrapper.vue'
import CustomSelect from './ui/CustomSelect.vue'
import CustomDatePicker from './ui/CustomDatePicker.vue'
import AssigneeSelect from './ui/AssigneeSelect.vue'
import TaskLabelCombobox from './TaskLabelCombobox.vue'
import type { CustomSelectOption } from './ui/CustomSelect.vue'
import TaskStatusIcon from './TaskStatusIcon.vue'
import {
  PriorityUrgentIcon,
  PriorityHighIcon,
  PriorityMediumIcon,
  PriorityLowIcon
} from './icons/PriorityIcons'
import {
  CheckCircle,
  Circle,
  CircleDashed,
  CircleX,
  Copy,
  Eye,
  Folder,
  Loader2,
  LockKeyhole,
  Paperclip,
  X
} from 'lucide-vue-next'

const props = defineProps<{
  open: boolean
  projectId: number
  global?: boolean
  defaultStatus?: Status
  /** Phase 7: 创建子任务时传入父任务数据库 id */
  parentNumericId?: number | null
}>()

const emit = defineEmits<{
  close: []
  created: [taskId: string, projectId: number]
}>()

const store = useTaskStore()
const { t } = useI18n()
const {
  destinations, destinationId, target, rememberDestination,
  assignees, selectedAssignees, pickAssignees, resetAssigneeToDefault
} = useTaskDestination(props)
const destinationOptions = computed(() => destinations.value.map(project => ({
  value: project.id,
  label: project.kind === 'PERSONAL' ? t('sidebar.private') : t('issueComposer.team', { name: project.name }),
  icon: project.kind === 'PERSONAL' ? LockKeyhole : Folder
})))
const title = ref('')
const description = ref('')
const descriptionUploadState = ref({ hasPending: false, hasFailed: false })
const status = ref<Status>('todo')
const priority = ref<Priority>('medium')
const plannedStartDate = ref('')
const dueDate = ref('')
type ComposerLabel = { id?: number; name: string }
const labels = ref<ComposerLabel[]>([])
const labelInput = ref('')
const createMore = ref(false)
const isSaving = ref(false)
const createError = ref('')
const descriptionEditorRef = ref<InstanceType<typeof BlockNoteEditorWrapper> | null>(null)
const composerAttachmentInputRef = ref<HTMLInputElement | null>(null)
const MAX_ATTACHMENT_SIZE = 10 * 1024 * 1024

type ComposerAttachmentItem = {
  localId: string
  file: File
  progress: number
  phase: 'queued' | 'uploading' | 'done' | 'error'
  errorMessage?: string
}
const composerAttachmentQueue = ref<ComposerAttachmentItem[]>([])
const composerAttachmentPickError = ref('')

function focusDescription() {
  nextTick(() => descriptionEditorRef.value?.focus())
}

function onDescriptionUploadStateChange(state: { hasPending: boolean; hasFailed: boolean }) {
  descriptionUploadState.value = state
}

function pickLabel(label: { id: number; name: string }) {
  if (labels.value.some((selected) => selected.id === label.id)) return
  labels.value = [...labels.value, label]
}

function createLabel(name: string) {
  const normalizedName = name.trim()
  if (!normalizedName || labels.value.some((label) => label.name.toLowerCase() === normalizedName.toLowerCase())) return
  labels.value = [...labels.value, { name: normalizedName }]
}

function removeLabel(index: number) {
  labels.value = labels.value.filter((_, currentIndex) => currentIndex !== index)
}

const statusOptions = computed<CustomSelectOption[]>(() => [
  { value: 'backlog', label: getStatusLabel('backlog'), icon: CircleDashed, shortcut: '1' },
  { value: 'todo', label: getStatusLabel('todo'), icon: Circle, shortcut: '2' },
  { value: 'in_progress', label: getStatusLabel('in_progress'), icon: Loader2, shortcut: '3' },
  { value: 'in_review', label: getStatusLabel('in_review'), icon: Eye, shortcut: '4' },
  { value: 'done', label: getStatusLabel('done'), icon: CheckCircle, shortcut: '5' },
  { value: 'canceled', label: getStatusLabel('canceled'), icon: CircleX, shortcut: '6' },
  { value: 'duplicate', label: getStatusLabel('duplicate'), icon: Copy, shortcut: '7' }
])
const priorityOptions = computed<CustomSelectOption[]>(() => [
  { value: 'low', label: getPriorityLabel('low'), icon: PriorityLowIcon },
  { value: 'medium', label: getPriorityLabel('medium'), icon: PriorityMediumIcon },
  { value: 'high', label: getPriorityLabel('high'), icon: PriorityHighIcon },
  { value: 'urgent', label: getPriorityLabel('urgent'), icon: PriorityUrgentIcon }
])

function descriptionForSave(desc: string | undefined): string {
  const s = (desc ?? '').trim()
  if (!s) return ''
  const blockDoc = parseBlockNoteStoredBlocks(s)
  if (blockDoc !== undefined) {
    return blockNoteDocHasPersistableContent(blockDoc) ? s : ''
  }
  const emptyListLine = /^\s*[-*+]\s*$|^\s*\d+\.\s*$/
  const onlyEmptyLists = s.split(/\n/).every((line) => !line.trim() || emptyListLine.test(line.trim()))
  return onlyEmptyLists ? '' : s
}

function resetForm() {
  title.value = ''
  description.value = ''
  status.value = props.defaultStatus ?? 'todo'
  priority.value = 'medium'
  resetAssigneeToDefault()
  plannedStartDate.value = todayDateInputValue()
  dueDate.value = ''
  labels.value = []
  labelInput.value = ''
  composerAttachmentQueue.value = []
  composerAttachmentPickError.value = ''
  createError.value = ''
}

function openComposerAttachmentInput() {
  if (isSaving.value) return
  composerAttachmentInputRef.value?.click()
}

function onComposerAttachmentInputChange(event: Event) {
  const input = event.target as HTMLInputElement
  const files = input.files
  if (!files?.length) return
  composerAttachmentPickError.value = ''
  for (let i = 0; i < files.length; i++) {
    const file = files[i]
    if (!file) continue
    if (file.size > MAX_ATTACHMENT_SIZE) {
      composerAttachmentPickError.value = `"${file.name}" ${t('attachments.fileTooLargeSkipped', { size: '10MB' })}`
      continue
    }
    composerAttachmentQueue.value = [
      ...composerAttachmentQueue.value,
      { localId: randomClientId(), file, progress: 0, phase: 'queued' }
    ]
  }
  input.value = ''
}

function removeComposerQueuedAttachment(localId: string) {
  composerAttachmentQueue.value = composerAttachmentQueue.value.filter(
    (x) => !(x.localId === localId && x.phase === 'queued')
  )
}

function formatComposerAttachmentSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`
}

async function uploadQueuedAttachments(taskKey: string): Promise<void> {
  const queued = composerAttachmentQueue.value.filter((x) => x.phase === 'queued')
  for (const item of queued) {
    const { localId, file } = item
    composerAttachmentQueue.value = composerAttachmentQueue.value.map((x) =>
      x.localId === localId ? { ...x, phase: 'uploading', progress: 0 } : x
    )
    try {
      await attachmentsApi.upload(taskKey, file, (pct) => {
        composerAttachmentQueue.value = composerAttachmentQueue.value.map((x) =>
          x.localId === localId ? { ...x, progress: pct } : x
        )
      })
      composerAttachmentQueue.value = composerAttachmentQueue.value.map((x) =>
        x.localId === localId ? { ...x, phase: 'done', progress: 100 } : x
      )
    } catch (e) {
      const msg = toApiError(e).message || t('attachments.uploadFailed')
      composerAttachmentQueue.value = composerAttachmentQueue.value.map((x) =>
        x.localId === localId ? { ...x, phase: 'error', errorMessage: msg } : x
      )
      throw e
    }
  }
}

watch(
  () => props.open,
  (open) => {
    if (open) resetForm()
  },
  { immediate: true }
)

watch(
  () => props.defaultStatus,
  (value) => {
    if (props.open) status.value = value ?? 'todo'
  }
)

watch(() => target.value?.id, () => {
  labels.value = []
  labelInput.value = ''
  createError.value = ''
})

async function handleCreate() {
  const projectId = target.value?.id
  if (projectId == null || !title.value.trim() || isSaving.value) return
  if (descriptionUploadState.value.hasPending || descriptionUploadState.value.hasFailed) return

  createError.value = ''
  isSaving.value = true
  const plannedStartMs = parseDateInputValue(plannedStartDate.value)
  const dueDateMs = parseDateInputValue(dueDate.value)

  try {
    const task = await store.createTask({
      projectId,
      title: title.value.trim(),
      description: descriptionForSave(description.value) || undefined,
      status: status.value,
      priority: priority.value,
      assigneeKeys: selectedAssignees.value.map(({ key }) => key),
      plannedStartDate: plannedStartMs,
      dueDate: dueDateMs,
      labels: labels.value.map((label) => (label.id != null ? { id: label.id, name: label.name } : { name: label.name })),
      parentId: props.parentNumericId ?? undefined
    })
    rememberDestination(projectId)

    let attachmentErr: string | null = null
    try {
      if (composerAttachmentQueue.value.some((x) => x.phase === 'queued')) {
        await uploadQueuedAttachments(task.id)
      }
    } catch (e) {
      attachmentErr = toApiError(e).message || t('attachments.uploadFailed')
    } finally {
      composerAttachmentQueue.value = []
    }
    if (attachmentErr) {
      alert(attachmentErr)
    }

    if (createMore.value) {
      resetForm()
    } else {
      emit('created', task.id, projectId)
      emit('close')
    }
  } catch (error) {
    createError.value = toApiError(error).message || t('taskStore.errors.createFailed')
  } finally {
    isSaving.value = false
  }
}
</script>

<template>
  <Teleport to="body">
    <div
      v-if="open"
      class="composer-overlay"
      role="dialog"
      aria-modal="true"
      :aria-label="t('issueComposer.dialogLabel')"
    >
      <div class="composer-panel" @keydown.esc.prevent.stop="emit('close')">
        <div class="composer-header">
          <div class="composer-title">
            {{ t('issueComposer.title') }}
            <CustomSelect
              v-if="parentNumericId == null && !isSaving"
              class="composer-destination"
              :model-value="target?.id ?? null"
              :options="destinationOptions"
              :aria-label="t('issueComposer.destination')"
              :placeholder="t('moveProject.choose')"
              filterable
              @update:model-value="id => { if (typeof id === 'number') destinationId = id }"
            />
            <span v-else class="composer-destination-label">{{ destinationOptions.find(p => p.value === destinationId)?.label }}</span>
          </div>
          <button class="composer-close" type="button" :aria-label="t('common.close')" @click="emit('close')">
            <X :size="16" aria-hidden="true" />
            <span>{{ t('common.close') }}</span>
          </button>
        </div>

        <div class="composer-body">
          <section class="content-section content-section--title">
            <TaskTitleField
              v-model="title"
              input-class="composer-title-input"
              :placeholder="t('issueComposer.issueTitlePlaceholder')"
              @enter="focusDescription"
            />
          </section>
          <section class="content-section description-section">
            <BlockNoteEditorWrapper
              ref="descriptionEditorRef"
              v-model="description"
              :block-chrome="true"
              @upload-state-change="onDescriptionUploadStateChange"
              :placeholder="t('issueComposer.descriptionPlaceholder')"
              :min-height="96"
            />
          </section>
          <input
            ref="composerAttachmentInputRef"
            type="file"
            class="composer-attachment-input"
            multiple
            tabindex="-1"
            @change="onComposerAttachmentInputChange"
          />
          <div class="content-actions">
            <button
              type="button"
              class="content-action-btn"
              :disabled="isSaving"
              :aria-label="t('common.attach')"
              @click="openComposerAttachmentInput"
            >
              <Paperclip class="icon-14" />
            </button>
          </div>
          <p v-if="composerAttachmentPickError" class="composer-attachment-banner composer-attachment-banner--error">
            {{ composerAttachmentPickError }}
          </p>
          <ul v-if="composerAttachmentQueue.length" class="composer-attachment-list" :aria-label="t('taskEditor.attachments')">
            <li
              v-for="item in composerAttachmentQueue"
              :key="item.localId"
              class="composer-attachment-row"
            >
              <span class="composer-attachment-name" :title="item.file.name">{{ item.file.name }}</span>
              <span class="composer-attachment-meta">{{ formatComposerAttachmentSize(item.file.size) }}</span>
              <template v-if="item.phase === 'queued'">
                <button
                  type="button"
                  class="composer-attachment-remove"
                  :aria-label="t('common.close')"
                  @click="removeComposerQueuedAttachment(item.localId)"
                >
                  ×
                </button>
              </template>
              <span v-else-if="item.phase === 'uploading'" class="composer-attachment-status">
                {{ t('attachments.uploading') }} {{ item.progress }}%
              </span>
              <span v-else-if="item.phase === 'error'" class="composer-attachment-status composer-attachment-status--error">
                {{ item.errorMessage }}
              </span>
            </li>
          </ul>

          <div class="composer-props">
            <CustomSelect
              class="composer-property composer-property--status"
              id="composer-status"
              v-model="status"
              :options="statusOptions"
              :search-placeholder="t('boardView.filterByStatus')"
              search-shortcut-badge="S"
              :aria-label="t('common.status')"
              trigger-class="composer-trigger"
            >
              <template #icon="{ option, size }">
                <TaskStatusIcon :status="option.value as Status" :size="size" />
              </template>
            </CustomSelect>
            <CustomSelect
              class="composer-property composer-property--priority"
              id="composer-priority"
              v-model="priority"
              :options="priorityOptions"
              :aria-label="t('common.priority')"
              trigger-class="composer-trigger"
            />
            <AssigneeSelect
              class="composer-property composer-property--assignee"
              id="composer-assignee"
              :model-value="selectedAssignees"
              @update:model-value="pickAssignees"
              :assignees="assignees"
              :placeholder="t('common.unassigned')"
              :aria-label="t('common.assignee')"
              trigger-class="composer-trigger"
            />
            <CustomDatePicker
              class="composer-property composer-property--planned-start"
              id="composer-planned-start"
              v-model="plannedStartDate"
              :placeholder="t('common.plannedStartDate')"
              :aria-label="t('common.plannedStartDate')"
              trigger-class="composer-trigger"
            />
            <CustomDatePicker
              class="composer-property composer-property--due-date"
              id="composer-due-date"
              v-model="dueDate"
              :placeholder="t('common.dueDate')"
              :aria-label="t('common.dueDate')"
              trigger-class="composer-trigger"
            />
            <TaskLabelCombobox
              v-if="target"
              :key="target.id"
              class="composer-property composer-property--labels"
              v-model="labelInput"
              :labels="labels"
              :project-id="target.id"
              :disabled="isSaving"
              task-id="new-task"
              :placeholder="t('taskEditor.addLabel')"
              :ariaLabel="t('taskEditor.addLabel')"
              :remove-label-aria-label="t('taskEditor.removeLabel')"
              :delete-definition-aria-label="t('taskEditor.deleteProjectLabelDefinition')"
              :no-matches-text="t('boardView.noLabelsMatch')"
              popover-placement="top"
              @pick="pickLabel"
              @create="createLabel"
              @remove="removeLabel"
            />
          </div>
        </div>

        <p v-if="createError" class="composer-create-error" role="alert">{{ createError }}</p>
        <div class="composer-footer">
          <label class="composer-more">
            <input v-model="createMore" type="checkbox" />
            <span>{{ t('issueComposer.createMore') }}</span>
          </label>
          <button
            class="composer-submit"
            type="button"
            :disabled="!target || !title.trim() || isSaving || descriptionUploadState.hasPending || descriptionUploadState.hasFailed"
            :aria-busy="isSaving"
            @click="handleCreate"
          >
            {{ isSaving ? t('issueComposer.creatingIssue') : t('issueComposer.createIssue') }}
          </button>
        </div>
      </div>
    </div>
  </Teleport>
</template>

<style scoped>
.composer-overlay {
  --composer-width: 680px;
  --composer-desktop-top-offset: clamp(56px, 12dvh, 120px);
  --composer-header-height: 52px;
  --composer-footer-height: 60px;
  --composer-inset: 20px;
  --composer-control-height: 32px;
  position: fixed;
  inset: 0;
  z-index: 220;
  background: rgba(17, 24, 39, 0.18);
  display: flex;
  align-items: flex-start;
  justify-content: center;
  padding: var(--composer-desktop-top-offset) 24px 24px;
}

.composer-panel {
  width: min(var(--composer-width), 100%);
  max-height: min(720px, calc(100dvh - var(--composer-desktop-top-offset) - 24px));
  display: flex;
  flex-direction: column;
  background: var(--color-bg-main);
  border: 1px solid var(--color-border);
  border-radius: var(--radius-lg);
  box-shadow: var(--shadow-popover);
  overflow: hidden;
}

.composer-header,
.composer-footer {
  display: flex;
  align-items: center;
  justify-content: space-between;
  flex: 0 0 var(--composer-header-height);
  gap: 12px;
  padding: 0 var(--composer-inset);
}

.composer-header {
  border-bottom: 1px solid var(--color-border);
}

.composer-title {
  display: flex;
  align-items: center;
  gap: 8px;
  min-width: 0;
  white-space: nowrap;
  font-size: var(--font-size-body);
  font-weight: 600;
  color: var(--color-text-secondary);
}

.composer-destination {
  min-width: 0;
}

.composer-destination :deep(.custom-select-trigger) {
  max-width: 100%;
  min-width: 0;
  border-radius: var(--radius-md);
}

.composer-destination :deep(.trigger-label),
.composer-destination-label {
  overflow: hidden;
  text-overflow: ellipsis;
}

.composer-close {
  flex-shrink: 0;
  min-height: 44px;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 8px;
  padding: 0 10px;
  border: 0;
  border-radius: var(--radius-md);
  color: var(--color-text-secondary);
  background: transparent;
  font: inherit;
  cursor: pointer;
  transition: color var(--transition-fast), background var(--transition-fast);
}

.composer-close:hover {
  background: var(--color-bg-hover);
  color: var(--color-text-primary);
}

.composer-close:focus-visible {
  outline: 2px solid var(--color-focus-ring);
  outline-offset: 1px;
}

.composer-body {
  min-height: 0;
  overflow-y: auto;
  display: flex;
  flex-direction: column;
  gap: 0;
  padding: var(--composer-inset);
}

/* 内容超出面板高度时由 composer-body 滚动，子区块不能被 flex 压缩，否则图片等内容会溢出到属性栏上。 */
.composer-body > * {
  flex-shrink: 0;
}

.content-section {
  display: flex;
  flex-direction: column;
  gap: 6px;
}
.content-section--title {
  margin-bottom: 0;
  padding-bottom: 2px;
}
.content-section--title .task-title-field {
  font-size: 24px;
  font-weight: 600;
  line-height: 1.25;
  letter-spacing: -0.025em;
}
.content-section.description-section {
  margin-top: 6px;
  padding-top: 0;
  min-height: 0;
}

.description-section {
  position: relative;
}
/* 去掉 BlockNote 默认 54px 水平 padding，使文字与标题左对齐 */
.description-section :deep(.bn-editor .bn-block-content) {
  padding-inline: 0 !important;
}

.content-actions {
  display: flex;
  align-items: center;
  gap: 4px;
  margin-top: -4px;
  margin-bottom: 16px;
}
.content-action-btn {
  display: flex;
  align-items: center;
  justify-content: center;
  padding: 6px;
  border: none;
  background: transparent;
  color: var(--color-text-muted);
  border-radius: var(--radius-sm, 6px);
  cursor: pointer;
  transition: color 0.15s, background 0.15s;
}
.content-action-btn:hover {
  color: var(--color-text-secondary);
  background: var(--color-bg-hover);
}
.content-action-btn .icon-14 {
  width: 14px;
  height: 14px;
  flex-shrink: 0;
}

.content-action-btn:disabled {
  opacity: 0.45;
  cursor: not-allowed;
}

.composer-attachment-input {
  position: absolute;
  width: 0;
  height: 0;
  opacity: 0;
  pointer-events: none;
}

.composer-attachment-banner {
  margin: 0 0 10px;
  font-size: 12px;
  line-height: 1.4;
}
.composer-attachment-banner--error {
  color: var(--color-danger, #c53030);
}

.composer-attachment-list {
  list-style: none;
  margin: 0 0 14px;
  padding: 0;
  display: flex;
  flex-direction: column;
  gap: 6px;
}
.composer-attachment-row {
  display: flex;
  align-items: center;
  gap: 8px;
  font-size: 12px;
  color: var(--color-text-secondary);
}
.composer-attachment-name {
  flex: 1;
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.composer-attachment-meta {
  flex-shrink: 0;
  color: var(--color-text-muted);
}
.composer-attachment-remove {
  flex-shrink: 0;
  width: 24px;
  height: 24px;
  padding: 0;
  border: none;
  background: transparent;
  color: var(--color-text-muted);
  border-radius: 4px;
  cursor: pointer;
  font-size: 16px;
  line-height: 1;
}
.composer-attachment-remove:hover {
  background: var(--color-bg-hover);
  color: var(--color-text-secondary);
}
.composer-attachment-status {
  flex-shrink: 0;
  font-size: 11px;
  color: var(--color-text-muted);
}
.composer-attachment-status--error {
  color: var(--color-danger, #c53030);
}

.composer-props {
  display: flex;
  flex-wrap: wrap;
  gap: 8px;
}

:deep(.composer-trigger) {
  min-width: 0;
  height: var(--composer-control-height);
  padding: 0 8px;
  background: transparent;
  border: 1px solid transparent;
  border-radius: var(--radius-sm);
  font-size: var(--font-size-body);
}

:deep(.composer-trigger:hover) {
  background: var(--color-bg-hover);
  border-color: var(--color-border-subtle);
}

:deep(.composer-trigger[aria-expanded='true']) {
  background: var(--color-accent-muted);
  border-color: var(--color-accent-muted-border);
  color: var(--color-accent-text);
}

:deep(.composer-trigger:focus-visible),
.composer-submit:focus-visible,
.content-action-btn:focus-visible {
  outline: 2px solid var(--color-focus-ring);
  outline-offset: 1px;
}

:deep(.composer-property) {
  flex: 0 0 auto;
  width: auto;
  min-width: 0;
}

:deep(.composer-property--assignee .assignee-trigger) {
  max-width: 160px;
}

:deep(.composer-property--planned-start .custom-date-picker-trigger),
:deep(.composer-property--due-date .custom-date-picker-trigger) {
  width: auto;
}

:deep(.composer-property--labels) {
  flex: 1 0 100%;
  width: 100%;
  margin-top: 2px;
}

:deep(.composer-property--labels .label-trigger) {
  min-height: var(--composer-control-height);
  padding-inline: 8px;
}

.composer-create-error {
  margin: 0;
  padding: 8px var(--composer-inset);
  color: var(--color-danger);
  font-size: var(--font-size-caption);
}

.composer-footer {
  flex: 0 0 var(--composer-footer-height);
  background: var(--color-bg-subtle);
  border-top: 1px solid var(--color-border);
}

.composer-more {
  display: inline-flex;
  align-items: center;
  gap: 8px;
  color: var(--color-text-secondary);
  font-size: var(--font-size-body);
  cursor: pointer;
  user-select: none;
}

/* 与看板筛选弹层复选框保持同一套控件样式，避免回落到浏览器原生蓝色复选框 */
.composer-more input[type="checkbox"] {
  appearance: none;
  -webkit-appearance: none;
  position: relative;
  width: 15px;
  height: 15px;
  margin: 0;
  flex-shrink: 0;
  border: 1px solid var(--color-border-strong);
  border-radius: var(--radius-xs);
  background: var(--color-bg-base);
  cursor: pointer;
  transition: background var(--transition-fast), border-color var(--transition-fast);
}

.composer-more input[type="checkbox"]:checked {
  border-color: var(--color-accent);
  background: var(--color-accent);
}

.composer-more input[type="checkbox"]:checked::after {
  content: "";
  position: absolute;
  left: 4px;
  top: 1px;
  width: 4px;
  height: 8px;
  border: solid var(--color-text-on-accent);
  border-width: 0 1.8px 1.8px 0;
  transform: rotate(45deg);
}

.composer-submit {
  background: var(--color-accent);
  color: var(--color-text-on-accent);
  min-height: 32px;
  border-radius: var(--radius-sm);
  padding: 7px 12px;
  font-size: 13px;
  font-weight: 600;
}

.composer-submit:hover:not(:disabled) {
  background: var(--color-accent-hover);
}

.composer-submit:disabled {
  opacity: 0.5;
  cursor: not-allowed;
}

@media (max-width: 640px) {
  .composer-overlay {
    --composer-inset: 16px;
    padding: 12px;
  }

  .composer-panel {
    max-height: calc(100dvh - 24px);
  }

  .composer-property--assignee {
    flex-basis: 100%;
  }

  :deep(.composer-property--assignee .assignee-trigger) {
    max-width: none;
  }
}

@media (max-width: 720px) {
  .composer-overlay {
    padding: 16px;
    align-items: stretch;
  }

  .composer-panel {
    width: 100%;
  }

  .content-section--title .task-title-field {
    font-size: 1.25rem;
  }
}
</style>
