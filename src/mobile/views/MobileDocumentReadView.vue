<script setup lang="ts">
import { computed, onBeforeUnmount, ref, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import { ChevronLeft, FileDown, FileText, Loader2, Star } from 'lucide-vue-next'
import HtmlDocumentPreview from '../../components/documents/HtmlDocumentPreview.vue'
import StructuredDocumentEditor from '../../components/StructuredDocumentEditor.vue'
import { documentApi } from '../../services/api/documents'
import { useProjectStore } from '../../store/projectStore'
import type { ProjectDocument } from '../../types/document'
import { startDocumentPdfExport } from '../../utils/documentPdfExport'
import MobileEmptyState from '../components/MobileEmptyState.vue'

const props = defineProps<{ projectId: number | null; documentId: number }>()
const emit = defineEmits<{ back: [] }>()
const { t } = useI18n()
const projectStore = useProjectStore()
const document = ref<ProjectDocument | null>(null)
const loading = ref(true)
const loadError = ref('')
const favoritePending = ref(false)
const favoriteError = ref('')
const exportingPdf = ref(false)
let loadSequence = 0
let restorePdfExportState: (() => void) | null = null

const project = computed(() => projectStore.projects.find(item => item.id === document.value?.projectId))
const projectName = computed(() => project.value?.kind === 'PERSONAL' ? '个人 · 仅自己' : project.value?.name)
const writable = computed(() => project.value != null && project.value.archivedAt == null)

async function loadDocument() {
  const requestId = ++loadSequence
  const expectedProjectId = props.projectId
  const expectedDocumentId = props.documentId
  loading.value = true
  loadError.value = ''
  favoriteError.value = ''
  document.value = null
  try {
    const loaded = await documentApi.get(expectedDocumentId)
    // 路由快速切换时，过期请求不得覆盖新文档。
    if (requestId !== loadSequence) return
    // 路由中的项目是权限与导航上下文，禁止展示其他项目返回的文档。
    if ((expectedProjectId != null && loaded.projectId !== expectedProjectId) ||
        !projectStore.projects.some(item => item.id === loaded.projectId)) {
      loadError.value = t('documents.mobile.projectMismatch')
      return
    }
    document.value = loaded
  } catch (cause) {
    if (requestId !== loadSequence) return
    loadError.value = cause instanceof Error ? cause.message : t('documents.mobile.loadFailed')
  } finally {
    if (requestId === loadSequence) loading.value = false
  }
}

async function toggleFavorite() {
  if (document.value == null || favoritePending.value || !writable.value) return
  const current = document.value
  favoritePending.value = true
  favoriteError.value = ''
  try {
    const updated = current.favorited
      ? await documentApi.removeFavorite(current.id)
      : await documentApi.addFavorite(current.id)
    if (document.value === current && writable.value) document.value = updated
  } catch {
    if (document.value === current) favoriteError.value = '收藏状态更新失败，请重试。'
  } finally {
    favoritePending.value = false
  }
}

function exportPdf() {
  if (document.value == null || exportingPdf.value) return
  exportingPdf.value = true
  restorePdfExportState = startDocumentPdfExport(document.value.title.trim() || t('documents.untitled'), () => {
    exportingPdf.value = false
    restorePdfExportState = null
  })
}

watch(() => [props.projectId, props.documentId], loadDocument, { immediate: true })
watch(project, next => {
  if (!document.value || next) return
  document.value = null
  loadError.value = t('documents.mobile.loadFailed')
})
onBeforeUnmount(() => restorePdfExportState?.())
</script>

<template>
  <main class="mobile-fullscreen mobile-document-view" :aria-busy="loading">
    <header class="mobile-navigation-bar">
      <button type="button" class="mobile-nav-back" :aria-label="t('documents.mobile.back')" @click="emit('back')">
        <ChevronLeft :size="24" />
      </button>
      <span class="mobile-document-nav-title">{{ t('documents.mobile.title') }}</span>
      <div class="mobile-document-nav-actions">
        <button
          v-if="document && writable"
          type="button"
          class="mobile-document-favorite"
          :class="{ 'is-active': document.favorited }"
          :disabled="favoritePending"
          :aria-label="document.favorited ? t('documents.removeFavorite') : t('documents.addFavorite')"
          :aria-pressed="document.favorited"
          @click="toggleFavorite"
        >
          <Loader2 v-if="favoritePending" :size="19" class="mobile-spinner" aria-hidden="true" />
          <Star v-else :size="20" aria-hidden="true" />
        </button>
        <button
          v-if="document?.contentFormat === 'BLOCKNOTE'"
          type="button"
          class="mobile-document-export"
          :disabled="exportingPdf"
          :aria-label="t('documents.exportPdf')"
          :title="t('documents.exportPdf')"
          @click="exportPdf"
        >
          <Loader2 v-if="exportingPdf" :size="19" class="mobile-spinner" aria-hidden="true" />
          <FileDown v-else :size="20" aria-hidden="true" />
        </button>
        <span v-else class="mobile-document-readonly-label">{{ t('documents.mobile.readonly') }}</span>
      </div>
    </header>

    <div v-if="loading" class="mobile-detail-loading" role="status" aria-live="polite">
      <Loader2 :size="24" class="mobile-spinner" aria-hidden="true" />
      {{ t('documents.mobile.loading') }}
    </div>
    <div v-else-if="loadError" role="alert">
      <MobileEmptyState
        :title="t('documents.mobile.loadFailed')"
        :description="loadError"
        :action="t('common.retry')"
        @action="loadDocument"
      />
    </div>

    <article v-else-if="document" class="mobile-document-content">
      <p v-if="favoriteError" class="mobile-form-error" role="alert">{{ favoriteError }}</p>
      <div class="mobile-document-heading">
        <div class="mobile-document-context">
          <FileText :size="15" aria-hidden="true" />
          <span v-if="projectName">{{ projectName }}</span>
          <span v-if="projectName" aria-hidden="true">/</span>
          <span>{{ t('documents.title') }}</span>
        </div>
        <h1>{{ document.title }}</h1>
      </div>
      <section class="mobile-document-body" :aria-label="t('documents.mobile.bodyLabel')">
        <HtmlDocumentPreview v-if="document.contentFormat === 'HTML'" :project-id="document.projectId" :content="document.content" :title="document.title" />
        <StructuredDocumentEditor v-else :model-value="document.content" :document-id="document.id" :image-assets="document.imageAssets" readonly />
      </section>
    </article>
  </main>
</template>
