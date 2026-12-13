<script setup lang="ts">
import { computed, defineAsyncComponent, ref, watch } from 'vue'
import { useRouter } from 'vue-router'
import { ChevronDown, ChevronLeft, ChevronRight, FileText, Folder, FolderInput, Loader2, UserRound } from 'lucide-vue-next'
import { documentApi, type DocumentMoveResult } from '../../services/api/documents'
import { useAuthStore } from '../../store/authStore'
import { useProjectStore } from '../../store/projectStore'
import type { ProjectDocumentTreeNode } from '../../types/document'
import { formatBeijingShortDate } from '../../utils/beijingTime'
import MobileEmptyState from '../components/MobileEmptyState.vue'

const MoveDocumentDialog = defineAsyncComponent(() => import('../../components/documents/MoveDocumentDialog.vue'))
const auth = useAuthStore()
const movingDoc = ref<ProjectDocumentTreeNode | null>(null)
const props = defineProps<{ projectId: number | null }>()
defineEmits<{ back: [] }>()
const router = useRouter()
const projectStore = useProjectStore()
const activeProject = computed(() => projectStore.projects.find(project => project.id === props.projectId))
const spaces = computed(() => {
  if (activeProject.value) return [activeProject.value]
  return projectStore.personalProject
    ? [projectStore.personalProject, ...projectStore.standardProjects]
    : projectStore.standardProjects
})
const names = computed(() => new Map(spaces.value.map(p => [p.id, p.kind === 'PERSONAL' ? '个人 · 仅自己' : p.name])))
const view = ref<'recent' | 'tree'>(props.projectId == null ? 'recent' : 'tree')
const pageSize = 30
const recent = ref<ProjectDocumentTreeNode[]>([])
const total = ref(0)
const page = ref(0)
const recentFailed = ref(false)
const loading = ref(false)
const directories = ref(new Map<number, ProjectDocumentTreeNode[]>())
const pending = ref(new Set<number>())
const errors = ref(new Set<number>())
const expanded = ref(new Set<number>())
const openNodes = ref(new Set<number>())
let version = 0

async function loadRecent() {
  if (loading.value) return
  const owner = version
  loading.value = true
  recentFailed.value = false
  try {
    const next = await documentApi.index({ view: 'recent', page: page.value + 1, pageSize })
    if (version !== owner) return
    const ids = new Set(recent.value.map(item => item.id))
    recent.value.push(...next.items.filter(item => !ids.has(item.id)))
    total.value = next.total
    page.value++
  } catch {
    if (version === owner) recentFailed.value = true
  } finally {
    if (version === owner) loading.value = false
  }
}

// 只在展开项目时读取该项目的轻量目录；个人空间优先。正文由详情页单独请求。
async function expandProject(id: number) {
  expanded.value.add(id)
  if (directories.value.has(id) || pending.value.has(id)) return
  const owner = version
  pending.value.add(id)
  errors.value.delete(id)
  try {
    const { items } = await documentApi.index({ view: 'tree', projectIds: [id] })
    if (version === owner) directories.value.set(id, items)
  } catch {
    if (version === owner) errors.value.add(id)
  } finally {
    if (version === owner) pending.value.delete(id)
  }
}

function toggleProject(id: number) {
  if (expanded.value.has(id)) expanded.value.delete(id)
  else void expandProject(id)
}

function toggleDocument(id: number) {
  if (openNodes.value.has(id)) openNodes.value.delete(id)
  else openNodes.value.add(id)
}

interface TreeRow { document: ProjectDocumentTreeNode; depth: number; hasChildren: boolean }
const rows = computed(() => {
  const result = new Map<number, TreeRow[]>()
  for (const [projectId, nodes] of directories.value) {
    if (!expanded.value.has(projectId)) continue
    const byParent = new Map<number | null, ProjectDocumentTreeNode[]>()
    for (const node of nodes) {
      const list = byParent.get(node.parentDocumentId) ?? []
      list.push(node)
      byParent.set(node.parentDocumentId, list)
    }
    const visible: TreeRow[] = []
    function append(parentId: number | null, depth: number) {
      for (const node of byParent.get(parentId) ?? []) {
        visible.push({ document: node, depth, hasChildren: byParent.has(node.id) })
        if (openNodes.value.has(node.id)) append(node.id, depth + 1)
      }
    }
    append(null, 0)
    result.set(projectId, visible)
  }
  return result
})

const moveSources = computed(() => new Set(projectStore.activeProjects
  .filter(project => project.creatorId === auth.currentUser?.id && projectStore.activeProjects.length > 1)
  .map(project => project.id)))

function onMoved(result: DocumentMoveResult) {
  movingDoc.value = null
  void router.push(projectStore.spacePath(result.targetProjectId) + '/documents/' + result.documentId)
}

function openDocument(document: ProjectDocumentTreeNode) {
  const path = props.projectId == null ? '/documents' : projectStore.spacePath(document.projectId) + '/documents'
  void router.push(path + '/' + document.id)
}

function showDirectory() {
  view.value = 'tree'
  if (!directories.value.size && projectStore.personalProject) void expandProject(projectStore.personalProject.id)
}

watch([() => props.projectId, () => spaces.value.map(p => p.id).join(',')], () => {
  movingDoc.value = null
  version++
  directories.value.clear()
  pending.value.clear()
  errors.value.clear()
  expanded.value.clear()
  openNodes.value.clear()
  recent.value = []
  page.value = 0
  total.value = 0
  loading.value = false
  if (props.projectId != null) {
    view.value = 'tree'
    void expandProject(props.projectId)
  } else {
    view.value = 'recent'
    void loadRecent()
  }
}, { immediate: true })
</script>

<template>
  <main class="mobile-fullscreen mobile-documents-index">
    <header class="mobile-navigation-bar">
      <button class="mobile-nav-back" type="button" aria-label="返回" @click="$emit('back')"><ChevronLeft :size="24" /></button>
      <strong>{{ activeProject ? names.get(activeProject.id) : '文档' }}</strong>
      <button v-if="activeProject" type="button" class="mobile-nav-save" @click="router.push('/documents')">全部文档</button>
    </header>
    <section class="mobile-detail-content">
      <div v-if="!activeProject" class="mobile-segmented">
        <button type="button" :aria-pressed="view === 'recent'" :class="{ active: view === 'recent' }" @click="view = 'recent'">最近编辑</button>
        <button type="button" :aria-pressed="view === 'tree'" :class="{ active: view === 'tree' }" @click="showDirectory">目录</button>
      </div>
      <template v-if="view === 'recent'">
        <div v-if="recent.length" class="mobile-task-group">
          <div v-for="item in recent" :key="item.id" class="mobile-doc-index-row">
            <button class="mobile-doc-open" type="button" @click="openDocument(item)">
              <FileText :size="18" aria-hidden="true" />
              <span><strong>{{ item.title }}</strong><small>{{ names.get(item.projectId) }} · {{ formatBeijingShortDate(item.updatedAt) }}</small></span>
            </button>
            <button v-if="moveSources.has(item.projectId)" type="button" class="mobile-icon-button" :aria-label="'移动文档 ' + item.title" @click="movingDoc = item">
              <FolderInput :size="17" aria-hidden="true" />
            </button>
          </div>
        </div>
        <div v-if="loading" class="mobile-detail-loading" role="status"><Loader2 :size="18" class="mobile-spinner" />加载中…</div>
        <button v-else-if="recentFailed" class="mobile-secondary-button mobile-sheet-reset" type="button" @click="loadRecent">加载失败，重试</button>
        <button v-else-if="page * pageSize < total" class="mobile-secondary-button mobile-sheet-reset" type="button" @click="loadRecent">加载更多</button>
        <MobileEmptyState v-else-if="!recent.length" title="暂无文档" />
      </template>
      <template v-else>
        <article v-for="space in spaces" :key="space.id" class="mobile-task-group">
          <button type="button" class="mobile-task-group-header" :aria-expanded="expanded.has(space.id)" @click="toggleProject(space.id)">
            <span class="mobile-group-title">
              <UserRound v-if="space.kind === 'PERSONAL'" :size="18" />
              <Folder v-else :size="18" />
              <strong>{{ names.get(space.id) }}</strong>
            </span>
            <ChevronDown :size="18" :class="{ 'is-collapsed': !expanded.has(space.id) }" />
          </button>
          <template v-if="expanded.has(space.id)">
            <div v-if="pending.has(space.id)" class="mobile-detail-loading" role="status"><Loader2 class="mobile-spinner" :size="18" />加载中…</div>
            <button v-else-if="errors.has(space.id)" class="mobile-task-action" type="button" @click="expandProject(space.id)">加载失败，重试</button>
            <p v-else-if="!rows.get(space.id)?.length" class="mobile-section-empty">暂无文档</p>
            <div
              v-for="row in rows.get(space.id)"
              :key="row.document.id"
              class="mobile-doc-tree-row"
              :style="{ '--depth': Math.min(row.depth, 6) }"
            >
              <button v-if="row.hasChildren" type="button" class="mobile-icon-button" :aria-expanded="openNodes.has(row.document.id)" :aria-label="row.document.title" @click="toggleDocument(row.document.id)">
                <ChevronDown v-if="openNodes.has(row.document.id)" :size="17" /><ChevronRight v-else :size="17" />
              </button>
              <span v-else class="mobile-icon-button"><FileText :size="16" /></span>
              <button class="mobile-doc-link" type="button" @click="openDocument(row.document)">{{ row.document.title }}</button>
              <button v-if="moveSources.has(space.id)" type="button" class="mobile-icon-button" :aria-label="'移动文档 ' + row.document.title" @click="movingDoc = row.document">
                <FolderInput :size="17" aria-hidden="true" />
              </button>
            </div>
          </template>
        </article>
      </template>
    </section>
    <MoveDocumentDialog v-if="movingDoc" :document="movingDoc" @close="movingDoc = null" @moved="onMoved" />
  </main>
</template>
