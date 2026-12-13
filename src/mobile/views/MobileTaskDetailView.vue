<script setup lang="ts">
import { displayTaskKey } from '../../utils/taskRoute'
import { computed, onBeforeUnmount, ref, watch } from 'vue'
import { ArrowUpFromLine, CalendarDays, ChevronLeft, ChevronRight, CornerLeftUp, FileText, Loader2, MessageCircle, MoreHorizontal, Paperclip, Pencil, Star, Trash2, UserRound } from 'lucide-vue-next'
import {
  PriorityHighIcon,
  PriorityLowIcon,
  PriorityMediumIcon,
  PriorityUrgentIcon
} from '../../components/icons/PriorityIcons'
import { attachmentsApi } from '../../services/api/attachments'
import type { TaskAttachment } from '../../services/api/types'
import { taskCommentsApi } from '../../services/api/taskComments'
import { useFavoriteStore } from '../../store/favoriteStore'
import { useProjectStore } from '../../store/projectStore'
import { useTaskStore } from '../../store/taskStore'
import { useAssigneeStore } from '../../store/assigneeStore'
import type { Priority, Status, Task } from '../../types/domain'
import type { CommentDto } from '../../types/comment'
import { getInitials, getAvatarColorByUsername } from '../../utils/avatar'
import { getPriorityLabel, getStatusLabel } from '../../utils/enumLabels'
import { assigneeDisplayLabel } from '../../utils/taskAssigneeDisplay'
import { getTaskDueState, getTaskDueTone } from '../../utils/taskDueState'
import { renderBody } from '../../utils/blockNoteHtml'
import { formatBeijingDate, BEIJING_TIME_ZONE } from '../../utils/beijingTime'
import { renderMarkdown } from '../../utils/markdown'
import MobileBottomSheet from '../components/MobileBottomSheet.vue'
import MobileAssigneeField from '../components/MobileAssigneeField.vue'
import MobileEmptyState from '../components/MobileEmptyState.vue'
import MobileStatusGlyph from '../components/MobileStatusGlyph.vue'
import MobileTaskRow from '../components/MobileTaskRow.vue'

const props = defineProps<{ taskId: string }>()
const emit = defineEmits<{
  back: []
  resolved: [task: Task]
  'open-task': [task: Task]
  'open-parent': [key: string, projectId: number]
  'more-task': [task: Task]
}>()
const taskStore = useTaskStore()
const favoriteStore = useFavoriteStore()
const projectStore = useProjectStore()
const assigneeStore = useAssigneeStore()
const loading = ref(true)
const loadError = ref('')
const subtasks = ref<Task[]>([])
const comments = ref<CommentDto[]>([])
const attachments = ref<TaskAttachment[]>([])
const title = ref('')
const description = ref('')
const commentBody = ref('')
const savingComment = ref(false)
const savingField = ref(false)
const uploading = ref(false)
const actionError = ref('')
const retryAction = ref<(() => Promise<void>) | null>(null)
const contentEditing = ref(false)
const descriptionExpanded = ref(false)
const propertiesOpen = ref(false)

const task = computed(() => taskStore.taskByKeyCache[props.taskId])
const project = computed(() => projectStore.projects.find(item => item.id === task.value?.projectId))
const readOnly = computed(() => !project.value || project.value.archivedAt != null)
const dueTone = computed(() => task.value
  ? getTaskDueTone(task.value.status, getTaskDueState(task.value.dueDate))
  : 'neutral'
)
const priorityIcons = { urgent: PriorityUrgentIcon, high: PriorityHighIcon, medium: PriorityMediumIcon, low: PriorityLowIcon } satisfies Record<Priority, typeof PriorityUrgentIcon>
const projectName = computed(() => project.value?.kind === 'PERSONAL' ? '个人 · 仅自己' : project.value?.name)
const assigneeNames = computed(() => {
  if (!task.value) return '未分配'
  return assigneeDisplayLabel(task.value, '未分配')
})
const assigneeOptions = computed(() => {
  const projectId = task.value?.projectId
  return projectId == null ? [] : assigneeStore.optionsByProject[projectId] ?? []
})
const hasLongDescription = computed(() => description.value.trim().length > 170)
const descriptionHtml = computed(() => renderBody(description.value, renderMarkdown))

function toDateInput(value?: number | null) {
  if (!value) return ''
  return new Intl.DateTimeFormat('en-CA', { timeZone: BEIJING_TIME_ZONE }).format(new Date(value))
}

function localizedDate(value?: number | null) {
  return value ? formatBeijingDate(value) : '未设置'
}

function localizedShortDate(value?: number | null) {
  if (!value) return '无日期'
  return new Intl.DateTimeFormat('zh-CN', { timeZone: BEIJING_TIME_ZONE, month: 'numeric', day: 'numeric' }).format(new Date(value))
}

async function runAction(action: () => Promise<unknown>, fallbackMessage: string) {
  actionError.value = ''
  retryAction.value = null
  try {
    await action()
    return true
  } catch (cause) {
    actionError.value = cause instanceof Error ? cause.message : fallbackMessage
    retryAction.value = async () => { await runAction(action, fallbackMessage) }
    return false
  }
}

async function updateField(patch: { status?: Status; priority?: Priority; assigneeKeys?: string[]; dueDate?: number; clearDueDate?: boolean }) {
  if (!task.value || readOnly.value) return
  if (patch.assigneeKeys?.length && contentEditing.value && !title.value.trim()) {
    actionError.value = '任务标题不能为空。'
    retryAction.value = null
    return
  }
  const taskId = task.value.id
  savingField.value = true
  try { await runAction(() => taskStore.updateTask(taskId, patch), '任务属性保存失败，请重试。') } finally { savingField.value = false }
}

async function saveText() {
  if (!task.value || readOnly.value) return false
  if (!title.value.trim()) {
    actionError.value = '任务标题不能为空。'
    retryAction.value = null
    return false
  }
  const patch: { title?: string; description?: string } = {}
  if (title.value.trim() && title.value.trim() !== task.value.title) patch.title = title.value.trim()
  if (description.value !== (task.value.description || '')) patch.description = description.value
  if (!Object.keys(patch).length) return true
  const taskId = task.value.id
  savingField.value = true
  try { return await runAction(() => taskStore.updateTask(taskId, patch), '任务内容保存失败，请重试。') } finally { savingField.value = false }
}

function startContentEdit() {
  if (!task.value || readOnly.value) return
  title.value = task.value.title
  description.value = task.value.description || ''
  contentEditing.value = true
}

function cancelContentEdit() {
  if (!task.value || readOnly.value) return
  title.value = task.value.title
  description.value = task.value.description || ''
  contentEditing.value = false
}

async function saveContentEdit() {
  if (await saveText()) contentEditing.value = false
}

async function addComment() {
  if (!task.value || readOnly.value || !commentBody.value.trim() || savingComment.value) return
  const taskId = task.value.id
  const body = commentBody.value.trim()
  savingComment.value = true
  try {
    await runAction(async () => {
      const created = await taskCommentsApi.create(taskId, { body, mentionedUserIds: [], parentId: null })
      comments.value = [...comments.value, created]
      commentBody.value = ''
    }, '评论发送失败，请重试。')
  } finally { savingComment.value = false }
}

async function deleteComment(commentId: number) {
  if (!task.value || readOnly.value) return
  const taskId = task.value.id
  await runAction(async () => {
    await taskCommentsApi.delete(taskId, commentId)
    comments.value = comments.value.filter((item) => item.id !== commentId)
  }, '评论删除失败，请重试。')
}

async function uploadAttachment(event: Event) {
  if (!task.value || readOnly.value) return
  const input = event.target as HTMLInputElement
  const file = input.files?.[0]
  if (!file) return
  const taskId = task.value.id
  uploading.value = true
  try {
    await runAction(async () => {
      attachments.value = [...attachments.value, await attachmentsApi.upload(taskId, file)]
    }, '附件上传失败，请重试。')
  }
  finally { uploading.value = false; input.value = '' }
}

async function downloadAttachment(attachment: TaskAttachment) {
  if (!task.value) return
  const taskId = task.value.id
  await runAction(() => attachmentsApi.download(taskId, attachment.id, attachment.fileName), '附件下载失败，请重试。')
}

async function toggleFavorite() {
  if (!task.value || readOnly.value) return
  const currentTask = task.value
  await runAction(() => favoriteStore.toggleFavorite(currentTask), '收藏状态更新失败，请重试。')
}

let requestSequence = 0
async function loadTask() {
  const seq = ++requestSequence
  loading.value = true
  loadError.value = ''
  comments.value = []
  attachments.value = []
  subtasks.value = []
  try {
    const loaded = await taskStore.fetchTaskByKey(props.taskId)
    if (seq !== requestSequence) return
    const projectId = loaded.projectId
    if (projectId == null || !projectStore.projects.some(p => p.id === projectId)) {
      loadError.value = '无法访问此任务。'
      return
    }
    emit('resolved', loaded)
    title.value = loaded.title
    description.value = loaded.description || ''
    if (!readOnly.value) void assigneeStore.fetchProjectAssignees(projectId).catch(() => {})
    const [nextChildren, nextComments, nextAttachments] = await Promise.all([
      loaded.numericId ? taskStore.fetchSubIssues(loaded.numericId, projectId).catch(() => []) : [],
      taskCommentsApi.list(loaded.id).catch(() => []),
      attachmentsApi.list(loaded.id).catch(() => [])
    ])
    if (seq !== requestSequence) return
    subtasks.value = nextChildren
    comments.value = nextComments
    attachments.value = nextAttachments
  } catch (cause) {
    if (seq === requestSequence) loadError.value = cause instanceof Error ? cause.message : '任务加载失败。'
  } finally {
    if (seq === requestSequence) loading.value = false
  }
}

watch(readOnly, locked => {
  if (!locked) return
  contentEditing.value = false
  propertiesOpen.value = false
  retryAction.value = null
})
watch(() => props.taskId, loadTask, { immediate: true })
onBeforeUnmount(() => { requestSequence++ })
</script>

<template>
  <main class="mobile-fullscreen mobile-detail-view">
    <header class="mobile-navigation-bar">
      <button type="button" class="mobile-nav-back" aria-label="返回" @click="emit('back')"><ChevronLeft :size="24" /></button>
      <span class="mobile-detail-key" dir="rtl"><bdi v-if="!loading && !loadError && project" dir="ltr">{{ displayTaskKey(taskId, project.kind === 'PERSONAL') }}</bdi></span>
      <div class="mobile-nav-actions">
        <Loader2 v-if="savingField" :size="18" class="mobile-spinner" aria-label="保存中" />
        <button v-if="task && !loading && !loadError && !readOnly" type="button" class="mobile-icon-button" :aria-label="favoriteStore.isFavorite(task.id) ? '取消收藏' : '收藏任务'" @click="toggleFavorite">
          <Star :size="20" :fill="favoriteStore.isFavorite(task.id) ? 'currentColor' : 'none'" />
        </button>
      </div>
    </header>

    <div v-if="loading" class="mobile-detail-loading"><Loader2 :size="24" class="mobile-spinner" />加载任务…</div>
    <MobileEmptyState v-else-if="loadError || !task || !project" title="任务加载失败" :description="loadError || '未找到该任务。'" action="重试" @action="loadTask" />

    <div v-else class="mobile-detail-content">
      <div v-if="actionError && !propertiesOpen" class="mobile-action-error" role="alert">
        <span>{{ actionError }}</span>
        <button v-if="retryAction" type="button" @click="retryAction">重试</button>
      </div>
      <template v-if="contentEditing && !readOnly">
        <section class="mobile-detail-editor">
          <div class="mobile-detail-editor-heading"><span>编辑任务内容</span><button type="button" @click="cancelContentEdit">取消</button></div>
          <input v-model="title" class="mobile-detail-title" aria-label="任务标题">
          <textarea v-model="description" class="mobile-detail-description" rows="8" placeholder="添加任务描述…" aria-label="任务描述" />
          <button type="button" class="mobile-detail-save-content" :disabled="savingField || !title.trim()" @click="saveContentEdit">{{ savingField ? '保存中…' : '保存内容' }}</button>
        </section>
      </template>
      <template v-else>
        <section class="mobile-detail-hero">
          <div class="mobile-detail-state-line">
            <span class="mobile-detail-project-name">{{ projectName }}</span>
            <span v-if="readOnly">已归档 · 只读</span>
            <button v-else type="button" class="mobile-icon-button" aria-label="更多操作" @click="emit('more-task', task)"><MoreHorizontal :size="18" /></button>
          </div>
          <button v-if="task.parentTaskKey && task.projectId != null" type="button" class="mobile-text-action" @click="emit('open-parent', task.parentTaskKey, task.projectId)">
            <CornerLeftUp :size="16" />父任务 {{ displayTaskKey(task.parentTaskKey, project.kind === 'PERSONAL') }}
          </button>
          <div class="mobile-detail-title-line"><h1>{{ title }}</h1><button v-if="!readOnly" type="button" class="mobile-icon-button mobile-detail-edit-button" aria-label="编辑任务内容" @click="startContentEdit"><Pencil :size="19" /></button></div>
          <div v-if="description" class="mobile-detail-description-copy markdown-body" :class="{ 'is-collapsed': hasLongDescription && !descriptionExpanded }" v-html="descriptionHtml" />
          <button v-if="hasLongDescription" type="button" class="mobile-detail-expand" @click="descriptionExpanded = !descriptionExpanded">{{ descriptionExpanded ? '收起描述' : '展开描述' }}</button>
          <button v-else-if="!description && !readOnly" type="button" class="mobile-detail-add-description" @click="startContentEdit"><Pencil :size="16" />添加描述</button>
          <div v-if="task.labels?.length" class="mobile-label-list mobile-detail-labels"><span v-for="label in task.labels" :key="label.id">{{ label.name }}</span></div>
        </section>

        <section class="mobile-detail-info-section" aria-label="任务信息">
          <button type="button" class="mobile-task-facts" :disabled="readOnly" :aria-haspopup="readOnly ? undefined : 'dialog'" :aria-expanded="propertiesOpen" :aria-label="`${readOnly ? '任务信息' : '编辑任务信息'}：${getStatusLabel(task.status)}，${getPriorityLabel(task.priority)}优先级，负责人${assigneeNames}，截止${localizedDate(task.dueDate)}`" @click="propertiesOpen = true">
            <span><MobileStatusGlyph :status="task.status" :size="18" /><strong>{{ getStatusLabel(task.status) }}</strong></span>
            <span><component :is="priorityIcons[task.priority]" :size="17" class="mobile-priority-icon" /><strong>{{ getPriorityLabel(task.priority) }}</strong></span>
            <span><UserRound :size="18" /><strong>{{ assigneeNames }}</strong></span>
            <span class="mobile-task-fact-due" :class="`is-${dueTone}`"><CalendarDays :size="18" /><strong>{{ localizedShortDate(task.dueDate) }}</strong></span>
            <ChevronRight v-if="!readOnly" class="mobile-task-facts-chevron" :size="18" aria-hidden="true" />
          </button>
        </section>
      </template>

      <section class="mobile-detail-section mobile-detail-work-section">
        <h2>子任务 <span>{{ subtasks.length }}</span></h2>
        <div v-if="subtasks.length" class="mobile-subtask-list">
          <MobileTaskRow v-for="subtask in subtasks" :key="subtask.id" :task="subtask" :read-only="readOnly"
            :personal="project.kind === 'PERSONAL'" @open="emit('open-task', $event)" @more="emit('more-task', $event)" />
        </div>
        <p v-else class="mobile-section-empty">暂无子任务</p>
      </section>

      <section class="mobile-detail-section mobile-detail-work-section">
        <div class="mobile-section-heading"><h2>附件 <span>{{ attachments.length }}</span></h2><label v-if="!readOnly" class="mobile-text-action"><Paperclip :size="17" />{{ uploading ? '上传中' : '添加' }}<input type="file" hidden :disabled="uploading" @change="uploadAttachment"></label></div>
        <div v-if="attachments.length" class="mobile-attachment-list">
          <button v-for="attachment in attachments" :key="attachment.id" type="button" @click="downloadAttachment(attachment)"><FileText :size="18" /><span>{{ attachment.fileName }}</span><ArrowUpFromLine :size="16" /></button>
        </div>
        <p v-else class="mobile-section-empty">暂无附件</p>
      </section>

      <section class="mobile-detail-section mobile-comments-section mobile-detail-work-section">
        <h2>评论 <span>{{ comments.length }}</span></h2>
        <div v-if="comments.length" class="mobile-comment-list">
          <article v-for="comment in comments" :key="comment.id">
            <span class="mobile-avatar mobile-avatar--small" :style="getAvatarColorByUsername(comment.authorName)">{{ getInitials(comment.authorName) }}</span>
            <div><header><strong>{{ comment.authorName }}</strong><time>{{ new Date(comment.createdAt).toLocaleDateString('zh-CN') }}</time></header><p>{{ comment.body }}</p></div>
            <button v-if="comment.deletable && !readOnly" type="button" aria-label="删除评论" @click="deleteComment(comment.id)"><Trash2 :size="16" /></button>
          </article>
        </div>
        <form v-if="!readOnly" class="mobile-comment-composer" @submit.prevent="addComment">
          <MessageCircle :size="18" aria-hidden="true" /><textarea v-model="commentBody" rows="2" placeholder="添加评论…" aria-label="评论内容" />
          <button type="submit" :disabled="!commentBody.trim() || savingComment">{{ savingComment ? '发送中' : '发送' }}</button>
        </form>
      </section>
    </div>

    <MobileBottomSheet v-if="!readOnly" v-model="propertiesOpen" title="编辑任务信息">
      <div v-if="actionError" class="mobile-action-error" role="alert">
        <span>{{ actionError }}</span>
        <button v-if="retryAction" type="button" @click="retryAction">重试</button>
      </div>
      <div class="mobile-detail-sheet-fields">
        <label><span><MobileStatusGlyph :status="task?.status || 'todo'" :size="19" />状态</span><select :value="task?.status" @change="updateField({ status: ($event.target as HTMLSelectElement).value as Status })"><option value="backlog">待规划</option><option value="todo">待处理</option><option value="in_progress">进行中</option><option value="in_review">待评审</option><option value="done">已完成</option><option value="canceled">已取消</option><option value="duplicate">重复</option></select></label>
        <label><span><component :is="priorityIcons[task?.priority || 'medium']" :size="17" class="mobile-priority-icon" />优先级</span><select :value="task?.priority" @change="updateField({ priority: ($event.target as HTMLSelectElement).value as Priority })"><option value="low">低</option><option value="medium">中</option><option value="high">高</option><option value="urgent">紧急</option></select></label>
        <MobileAssigneeField v-if="task" :model-value="task.assignees" :options="assigneeOptions" :disabled="savingField" @update:model-value="(assignees) => updateField({ assigneeKeys: assignees.map(({ key }) => key) })" />
        <label><span><CalendarDays :size="18" />截止日期</span><span class="mobile-date-control" :class="`is-${dueTone}`"><span>{{ localizedDate(task?.dueDate) }}</span><input type="date" lang="zh-CN" aria-label="选择截止日期" :value="toDateInput(task?.dueDate)" @change="($event.target as HTMLInputElement).value ? updateField({ dueDate: new Date(`${($event.target as HTMLInputElement).value}T23:59:59`).getTime() }) : updateField({ clearDueDate: true })"></span></label>
      </div>
    </MobileBottomSheet>
  </main>
</template>
