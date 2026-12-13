<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { ChevronRight, Clock3, Code2, FileText, FolderTree, LockKeyhole, PanelsTopLeft } from 'lucide-vue-next'
import { useI18n } from 'vue-i18n'
import { documentApi } from '../../services/api/documents'
import { useProjectStore } from '../../store/projectStore'
import { useAuthStore } from '../../store/authStore'
import type { ProjectDocumentTreeNode } from '../../types/document'
import { formatRelativeTime } from '../../utils/beijingTime'
import DocumentTree from './DocumentTree.vue'

const props = defineProps<{ activeId: number | null; spaceNames: Map<number, string> }>()
const emit = defineEmits<{ open: [id: number] }>()
const { t } = useI18n()
const projects = useProjectStore()
const auth = useAuthStore()
const view = ref<'recent' | 'tree'>('recent')
const spaces = computed(() => projects.personalProject
  ? [projects.personalProject, ...projects.standardProjects] : projects.standardProjects)
const visibleIds = computed(() => spaces.value.map(project => project.id).join(','))
const expanded = ref(new Set<number>())
const trees = ref(new Map<number, ProjectDocumentTreeNode[]>())
const loading = ref(new Set<number>())
const errors = ref(new Set<number>())
const recent = ref<ProjectDocumentTreeNode[]>([])
const page = ref(0)
const total = ref(0)
const pageSize = 40
const clock = ref(Date.now())
let timer: number | undefined
let revision = 0

async function loadRecent() {
  if (loading.value.has(0) || !projects.loaded || projects.loadFailed) return
  const version = revision
  const nextPage = page.value + 1
  loading.value.add(0)
  errors.value.delete(0)
  try {
    const result = await documentApi.index({ view: 'recent', page: nextPage, pageSize })
    if (revision !== version) return
    const ids = new Set(recent.value.map(document => document.id))
    const allowed = new Set(spaces.value.map(project => project.id))
    recent.value.push(...result.items.filter(document => allowed.has(document.projectId) && !ids.has(document.id)))
    total.value = result.total
    page.value = nextPage
  } catch {
    if (revision === version) errors.value.add(0)
  } finally {
    if (revision === version) loading.value.delete(0)
  }
}

async function loadTree(id: number) {
  if (loading.value.has(id) || trees.value.has(id)) return
  const version = revision
  loading.value.add(id)
  errors.value.delete(id)
  try {
    const nodes = await documentApi.listTree(id)
    if (revision === version) trees.value.set(id, nodes)
  } catch {
    if (revision === version) errors.value.add(id)
  } finally {
    if (revision === version) loading.value.delete(id)
  }
}

function toggleProject(id: number) {
  if (expanded.value.has(id)) expanded.value.delete(id)
  else {
    expanded.value.add(id)
    void loadTree(id)
  }
}

function refresh() {
  revision++
  recent.value = []
  total.value = 0
  page.value = 0
  trees.value.clear()
  loading.value.clear()
  errors.value.clear()
  if (!projects.loaded || projects.loadFailed || !auth.currentUser) return
  if (view.value === 'recent') void loadRecent()
  else {
    // 只按用户展开的项目读取目录，个人目录默认展开。
    for (const space of spaces.value) {
      if (expanded.value.has(space.id)) void loadTree(space.id)
    }
  }
}

watch([() => auth.currentUser?.id, visibleIds, () => projects.loaded, () => projects.loadFailed], () => {
  expanded.value = new Set(projects.personalProject ? [projects.personalProject.id] : [])
  refresh()
}, { immediate: true, flush: 'sync' })
watch(view, refresh)
onMounted(() => { timer = window.setInterval(() => { clock.value = Date.now() }, 60_000) })
onBeforeUnmount(() => { revision++; window.clearInterval(timer) })
defineExpose({ refresh })
</script>

<template>
  <aside class="workspace-index" :class="{ 'workspace-index--wide': !props.activeId }" :aria-label="t('documents.title')">
    <header>
      <h1>{{ t('documents.title') }}</h1>
      <div class="workspace-index__modes">
        <button type="button" :aria-pressed="view === 'recent'" @click="view = 'recent'">
          <Clock3 />{{ t('documentWorkspace.recent') }}
        </button>
        <button type="button" :aria-pressed="view === 'tree'" @click="view = 'tree'">
          <FolderTree />{{ t('documentWorkspace.directory') }}
        </button>
      </div>
    </header>
    <div class="workspace-index__list">
      <p v-if="projects.loadFailed" role="alert">{{ t('documentWorkspace.loadFailed') }}
        <button type="button" @click="projects.fetchProjects()">{{ t('common.retry') }}</button>
      </p>
      <p v-else-if="!projects.loaded" role="status">{{ t('documents.loadingTree') }}</p>
      <template v-else-if="view === 'recent'">
        <button v-for="doc in recent" :key="doc.id" class="workspace-index__row" type="button"
          :aria-current="doc.id === activeId ? 'page' : undefined" :title="doc.title" @click="emit('open', doc.id)">
          <Code2 v-if="doc.contentFormat === 'HTML'" /><FileText v-else />
          <strong>{{ doc.title }}</strong>
          <span>{{ spaceNames.get(doc.projectId) }}</span>
          <time :datetime="doc.updatedAt">{{ formatRelativeTime(doc.updatedAt, t, 'documents.updatedTime', clock) }}</time>
        </button>
        <p v-if="errors.has(0)" role="alert">{{ t('documentWorkspace.loadFailed') }}
          <button type="button" @click="loadRecent">{{ t('common.retry') }}</button>
        </p>
        <p v-else-if="loading.has(0)" role="status">{{ t('documents.loadingTree') }}</p>
        <p v-else-if="!recent.length">{{ t('documentWorkspace.empty') }}</p>
        <button v-else-if="page * pageSize < total" class="workspace-index__more" type="button" @click="loadRecent">
          {{ t('documentWorkspace.more') }}
        </button>
      </template>
      <template v-else>
        <section v-for="space in spaces" :key="space.id">
          <button type="button" class="workspace-index__project" :aria-expanded="expanded.has(space.id)" @click="toggleProject(space.id)">
            <ChevronRight /><LockKeyhole v-if="space.kind === 'PERSONAL'" /><PanelsTopLeft v-else />
            <strong>{{ spaceNames.get(space.id) }}</strong>
          </button>
          <template v-if="expanded.has(space.id)">
            <p v-if="errors.has(space.id)" role="alert">{{ t('documentWorkspace.loadFailed') }}
              <button type="button" @click="loadTree(space.id)">{{ t('common.retry') }}</button>
            </p>
            <p v-else-if="loading.has(space.id)" role="status">{{ t('documents.loadingTree') }}</p>
            <DocumentTree v-else-if="trees.get(space.id)?.length" :project-id="space.id"
              :nodes="trees.get(space.id)!" :active-id="activeId" :moving="false" read-only inline-html @select="emit('open', $event)" />
            <p v-else>{{ t('documentWorkspace.empty') }}</p>
          </template>
        </section>
      </template>
    </div>
  </aside>
</template>

<style scoped>
.workspace-index { --row-pad: 10px; display: flex; flex: none; flex-direction: column; width: 268px; min-width: 0; min-height: 0; color: var(--color-text-primary); }
.workspace-index--wide { width: auto; flex: 1; }
header, button { display: flex; align-items: center; gap: 6px; }
header { flex: none; justify-content: space-between; min-height: 50px; padding: 0 4px; }
h1 { margin: 0; font-size: var(--font-size-subhead); font-weight: var(--font-weight-semibold); }
button { min-width: 0; font: inherit; color: inherit; border-radius: var(--radius-sm); padding: 6px; }
button:hover { background: var(--color-bg-hover); }
button:focus-visible { outline: 2px solid var(--color-accent); }
svg { width: 15px; height: 15px; flex: none; color: var(--color-text-secondary); }
.workspace-index__modes { display: flex; gap: 2px; border-radius: var(--radius-md); background: var(--color-bg-tray); padding: 3px; color: var(--color-text-secondary); font-size: var(--font-size-caption); }
.workspace-index__modes button[aria-pressed=true], button[aria-current=page] { color: var(--color-text-primary); background: var(--color-bg-elevated); }
.workspace-index__list { min-height: 0; overflow: auto; flex: 1; border-radius: var(--radius-tray); background: var(--color-bg-tray); border: 1px solid var(--color-border-specular); padding: var(--row-pad); }
.workspace-index--wide .workspace-index__list { background: var(--color-bg-elevated); }
.workspace-index__row { display: grid; width: 100%; grid-template-columns: auto minmax(0, 1fr) auto; padding: var(--row-pad); gap: 4px 8px; text-align: left; }
.workspace-index__row strong { grid-column: 2 / -1; }
.workspace-index__row span { grid-column: 2; }
.workspace-index__row span, time, p { font-size: var(--font-size-caption); color: var(--color-text-muted); }
strong, span { min-width: 0; overflow: hidden; white-space: nowrap; text-overflow: ellipsis; }
strong { font-weight: var(--font-weight-medium); }
.workspace-index--wide .workspace-index__row { grid-template-columns: auto minmax(0, 1fr) minmax(120px, 22%) minmax(95px, 14%); }
.workspace-index--wide .workspace-index__row :is(strong,span) { grid-column: auto; }
.workspace-index--wide .workspace-index__list button:hover { background: var(--color-bg-active); }
.workspace-index__project { width: 100%; padding: var(--row-pad) 4px; }
.workspace-index__project[aria-expanded=true] svg:first-child { transform: rotate(90deg); }
.workspace-index__more, p { margin: var(--row-pad) auto; text-align: center; }
p button { display: inline-flex; color: var(--color-accent); }
</style>
