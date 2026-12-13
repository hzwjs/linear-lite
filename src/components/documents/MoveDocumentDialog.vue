<script setup lang="ts">
import { useI18n } from 'vue-i18n'
import { documentApi, type DocumentMoveResult } from '../../services/api/documents'
import { useDocumentFavoriteStore } from '../../store/documentFavoriteStore'
import { useDocumentTabsStore } from '../../store/documentTabsStore'
import { useAuthStore } from '../../store/authStore'
import type { ProjectDocumentTreeNode } from '../../types/document'
import MoveProjectDialog from '../MoveProjectDialog.vue'

const props = defineProps<{
  document: ProjectDocumentTreeNode
  beforeMove?: () => Promise<boolean>
}>()
const emit = defineEmits<{ close: []; moved: [result: DocumentMoveResult] }>()
const { t } = useI18n()
const auth = useAuthStore()
const ownerId = auth.currentUser?.id
const tabs = useDocumentTabsStore()
const favorites = useDocumentFavoriteStore()

async function loadParents(projectId: number) {
  const nodes = await documentApi.listTree(projectId)
  const byId = new Map(nodes.map(node => [node.id, node]))
  return nodes.map(node => {
    const titles = [node.title]
    let parentId = node.parentDocumentId
    while (parentId != null && titles.length <= nodes.length) {
      const parent = byId.get(parentId)
      if (!parent) break
      titles.unshift(parent.title)
      parentId = parent.parentDocumentId
    }
    return { id: node.id, title: titles.join(' / ') }
  })
}

function preview(targetProjectId: number, targetParentDocumentId: number | null) {
  return documentApi.previewMoveProject(props.document.id, { targetProjectId, targetParentDocumentId })
}

async function move(targetProjectId: number, targetParentDocumentId: number | null) {
  if (props.beforeMove && !(await props.beforeMove())) throw new Error(t('documentWorkspace.waitForSave'))
  if (ownerId == null || ownerId !== auth.currentUser?.id) throw new Error(t('documentWorkspace.unavailable'))
  const result = await documentApi.moveProject(props.document.id, { targetProjectId, targetParentDocumentId })
  if (ownerId !== auth.currentUser?.id) throw new Error(t('documentWorkspace.unavailable'))
  // 协同连接可能先收到版本变化并卸载弹窗，仍需同步整棵子树的归属。
  tabs.relocate(result.documentIds, result.targetProjectId)
  for (const id of result.documentIds) favorites.removeDocument(id)
  // 提交成功与导航/索引刷新分开处理，避免客户端刷新失败时重复执行移动。
  void favorites.fetchFavorites().catch(() => undefined)
  return result
}
</script>

<template>
  <MoveProjectDialog kind="document" :title="document.title" :source-project-id="document.projectId"
    :preview="preview" :move="move" :load-parents="loadParents" @close="emit('close')" @moved="emit('moved', $event)" />
</template>
