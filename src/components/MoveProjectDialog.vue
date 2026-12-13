<script lang="ts">
interface Preview {
  sourceProjectId: number
  targetProjectId: number
  descendantCount: number
  attachmentCount: number
  removedAssignees?: string[]
  tasks?: { oldTaskKey: string; newTaskKey: string }[]
  revisionCount?: number
}
</script>

<script setup lang="ts" generic="T extends Preview">
import { computed, ref, shallowRef, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import { useProjectStore } from '../store/projectStore'
import { useAuthStore } from '../store/authStore'
import { toApiError } from '../services/api'
import { displayTaskKey } from '../utils/taskRoute'
import type { Project } from '../types/domain'
import WorkspaceDialog from './WorkspaceDialog.vue'

type ParentOption = { id: number; title: string }
const props = defineProps<{
  kind?: 'task' | 'document'
  title?: string
  sourceProjectId: number
  loadParents?: (projectId: number) => Promise<ParentOption[]>
  preview: (targetId: number, parentId: number | null) => Promise<T>
  move: (targetId: number, parentId: number | null) => Promise<T>
}>()
const emit = defineEmits<{ close: []; moved: [value: T] }>()
const { t } = useI18n()
const store = useProjectStore()
const auth = useAuthStore()
const source = computed(() => store.activeProjects.find(p => p.id === props.sourceProjectId))
const allowed = computed(() => source.value != null && source.value.creatorId === auth.currentUser?.id)
const destinations = computed(() => store.activeProjects.filter(p => p.id !== props.sourceProjectId))
const targetId = ref<number | null>(null)
const parentId = ref<number | null>(null)
const target = computed(() => destinations.value.find(p => p.id === targetId.value))
const parents = ref<ParentOption[]>([])
const result = shallowRef<T | null>(null)
const pending = ref(false)
const loading = ref(false)
const error = ref('')
const retry = ref(0)

function label(p: Project) {
  return p.kind === 'PERSONAL' ? t('sidebar.private') : p.name + ' · ' + p.identifier
}

watch(targetId, () => { parentId.value = null; parents.value = [] }, { flush: 'sync' })
// 跳过切换目标前发出的迟到响应，避免用旧预览确认另一棵子树。
watch([target, parentId, allowed, retry, () => props.sourceProjectId], async ([to, parent, canMove], _, onCleanup) => {
  let stale = false
  onCleanup(() => { stale = true })
  result.value = null
  loading.value = false
  error.value = ''
  if (!to || !canMove) return
  loading.value = true
  try {
    if (props.loadParents && parent == null) {
      const nodes = await props.loadParents(to.id)
      if (stale) return
      parents.value = nodes
    }
    const plan = await props.preview(to.id, parent)
    if (stale) return
    if (plan.sourceProjectId !== props.sourceProjectId || plan.targetProjectId !== to.id) {
      error.value = t('moveProject.failed')
      return
    }
    result.value = plan
  } catch (reason) {
    if (!stale) error.value = toApiError(reason).message
  } finally {
    if (!stale) loading.value = false
  }
})

async function confirm() {
  const plan = result.value
  if (!plan || !allowed.value || pending.value || loading.value || target.value?.id !== plan.targetProjectId) return
  pending.value = true
  error.value = ''
  try {
    const moved = await props.move(plan.targetProjectId, parentId.value)
    emit('moved', moved)
  } catch (reason) {
    result.value = null
    error.value = toApiError(reason).message
    pending.value = false
  }
}
</script>

<template>
  <WorkspaceDialog :heading="t(kind === 'document' ? 'moveProject.document' : 'moveProject.task')"
    :action="t(pending ? 'moveProject.pending' : 'moveProject.move')" :disabled="!allowed || !result || loading"
    :pending="pending" @close="emit('close')" @confirm="confirm">
    <p v-if="!source" role="alert">{{ t('moveProject.noSource') }}</p>
    <p v-else-if="!allowed" role="alert">{{ t('moveProject.forbidden') }}</p>
    <p v-else-if="!destinations.length">{{ t('moveProject.empty') }}</p>
    <template v-else>
      <div class="source"><strong v-if="title">{{ title }}</strong>{{ t('moveProject.from') }} · {{ label(source) }}</div>
      <label>{{ t('moveProject.destination') }}
        <select v-model="targetId" :disabled="pending" autofocus>
          <option disabled :value="null">{{ t('moveProject.choose') }}</option>
          <option v-for="space in destinations" :key="space.id" :value="space.id">{{ label(space) }}</option>
        </select>
      </label>
      <label v-if="kind === 'document' && target">{{ t('moveProject.parent') }}
        <select v-model="parentId" :disabled="pending">
          <option :value="null">{{ t('moveProject.root') }}</option>
          <option v-for="node in parents" :key="node.id" :value="node.id">{{ node.title }}</option>
        </select>
      </label>
      <p v-if="loading" role="status">{{ t('moveProject.checking') }}</p>
      <div v-else-if="error" role="alert">
        {{ error }} <button type="button" @click="retry++">{{ t('common.retry') }}</button>
      </div>
      <section v-else-if="target && result" aria-live="polite">
        <strong>{{ t('moveProject.summary', { n: result.descendantCount, a: result.attachmentCount }) }}</strong>
        <span v-if="result.revisionCount != null">{{ t('moveProject.history', { n: result.revisionCount }) }}</span>
        <span v-if="result.removedAssignees?.length">{{ t('moveProject.removed') }} · {{ result.removedAssignees.join(', ') }}</span>
        <details v-if="result.tasks?.length" open>
          <summary>{{ t('moveProject.numbers') }}</summary>
          <ul>
            <li v-for="issue in result.tasks" :key="issue.oldTaskKey">
              {{ displayTaskKey(issue.oldTaskKey, source.kind === 'PERSONAL') }} →
              {{ displayTaskKey(issue.newTaskKey, target.kind === 'PERSONAL') }}
            </li>
          </ul>
          {{ t('moveProject.renumbered') }}
        </details>
        <p>{{ target.kind === 'PERSONAL' ? t('moveProject.toPersonal') : t('moveProject.toTeam', { name: target.name }) }}</p>
      </section>
    </template>
  </WorkspaceDialog>
</template>

<style scoped>
label, .source, section { display: grid; gap: var(--radius-xs); min-width: 0; }
.source, section { color: var(--color-text-secondary); }
strong, section p { color: var(--color-text-primary); }
p, ul { margin: 0; }
section { background: var(--color-bg-base); border-radius: var(--radius-md); padding: var(--dialog-gap); }
ul { list-style: none; padding: 0; max-height: 8em; overflow: auto; font-family: var(--font-family-mono); }
summary { cursor: pointer; }
select {
  width: 100%;
  min-width: 0;
  color: var(--color-text-primary);
  background: var(--color-bg-elevated);
  border: 1px solid var(--color-border);
  border-radius: var(--radius-sm);
  min-height: var(--dialog-control);
  padding-inline: var(--control-padding-x);
}
[role="alert"] { color: var(--color-danger); }
[role="alert"] button { text-decoration: underline; }
</style>
