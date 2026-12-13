import { defineStore } from 'pinia'
import { useAuthStore } from './authStore'
import { useProjectStore } from './projectStore'
import { ref, watch } from 'vue'
import { documentApi } from '../services/api/documents'
import type { ProjectDocumentTreeNode } from '../types/document'

export const useDocumentFavoriteStore = defineStore('documentFavoriteStore', () => {
  const favorites = ref<ProjectDocumentTreeNode[]>([])
  const isLoading = ref(false)
  const auth = useAuthStore()
  const projects = useProjectStore()
  let revision = 0

  watch(() => auth.currentUser?.id, () => {
    revision++
    favorites.value = []
    isLoading.value = false
  }, { flush: 'sync' })
  function visible(node: ProjectDocumentTreeNode) {
    return !projects.loaded || projects.activeProjects.some(p => p.id === node.projectId)
  }
  watch(() => [projects.loaded, projects.activeProjects] as const, () => {
    favorites.value = favorites.value.filter(visible)
  }, { flush: 'sync' })

  function syncDocument(document: ProjectDocumentTreeNode) {
    const index = favorites.value.findIndex((item) => item.id === document.id)
    if (document.favorited && visible(document)) {
      if (index === -1) favorites.value = [document, ...favorites.value]
      else favorites.value[index] = document
      return
    }
    if (index !== -1) favorites.value = favorites.value.filter((item) => item.id !== document.id)
  }

  function removeDocument(documentId: number) {
    favorites.value = favorites.value.filter((item) => item.id !== documentId)
  }

  async function fetchFavorites() {
    const ticket = ++revision
    isLoading.value = true
    try {
      const result = await documentApi.listFavorites()
      if (ticket === revision) favorites.value = result.filter(visible)
      return favorites.value
    } finally {
      if (ticket === revision) isLoading.value = false
    }
  }

  return { favorites, isLoading, syncDocument, removeDocument, fetchFavorites }
})
