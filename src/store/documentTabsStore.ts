import { defineStore } from 'pinia'
import { onScopeDispose, ref, watch } from 'vue'
import type { Doc } from 'yjs'
import type { DocumentEditingState } from '../utils/documentTabEditing'
import { useAuthStore } from './authStore'
import { useProjectStore } from './projectStore'
import type { DocumentContentFormat, ProjectDocumentTreeNode } from '../types/document'

export interface DocumentTabItem {
  id: number
  projectId: number
  title: string
  contentFormat: DocumentContentFormat
  pinned?: boolean
}

interface SuspendedEditor {
  projectId: number
  epoch: string
  doc: Doc
  editing?: DocumentEditingState
}

// 旧键按项目存储，无法确认所属账户，不读取也不迁移。
function storageKey(userId: number) {
  return `linear-lite:account-document-tabs:${userId}`
}

function readTabs(userId: number): DocumentTabItem[] {
  try {
    const raw = localStorage.getItem(storageKey(userId))
    if (!raw) return []
    const parsed: unknown = JSON.parse(raw)
    if (!Array.isArray(parsed)) return []
    const valid = new Map<number, DocumentTabItem>()
    for (const tab of parsed) {
      if (!Number.isSafeInteger(tab?.id) || tab.id <= 0 || !Number.isSafeInteger(tab.projectId) || tab.projectId <= 0 ||
          typeof tab.title !== 'string' || !['BLOCKNOTE', 'HTML'].includes(tab.contentFormat)) continue
      valid.set(tab.id, {
        id: tab.id, projectId: tab.projectId, title: tab.title, contentFormat: tab.contentFormat, pinned: Boolean(tab.pinned)
      })
    }
    return [...valid.values()]
  } catch {
    return []
  }
}

export const useDocumentTabsStore = defineStore('documentTabsStore', () => {
  const auth = useAuthStore()
  const projects = useProjectStore()
  const tabs = ref<DocumentTabItem[]>([])
  let loadedFor: number | null = null
  // 只持有已断开连接的页签。Yjs 的撤销记录依赖原 Doc 中保留的删除项，不能序列化到标签偏好。
  const suspended = new Map<number, SuspendedEditor>()

  function forgetEditor(id: number) {
    suspended.get(id)?.doc.destroy()
    suspended.delete(id)
  }

  function clearEditors() {
    suspended.forEach((_, id) => forgetEditor(id))
  }
  onScopeDispose(clearEditors)

  function ownsTab(id: number, projectId: number) {
    return loadedFor != null && loadedFor === auth.currentUser?.id &&
      tabs.value.some(tab => tab.id === id && tab.projectId === projectId && tab.contentFormat === 'BLOCKNOTE')
  }

  function suspendEditor(id: number, editor: SuspendedEditor) {
    if (!ownsTab(id, editor.projectId)) return false
    forgetEditor(id)
    suspended.set(id, editor)
    return true
  }

  function takeEditor(id: number, projectId: number, epoch: string) {
    const editor = suspended.get(id)
    if (!editor) return
    if (!ownsTab(id, projectId) || editor.projectId !== projectId || editor.epoch !== epoch) {
      forgetEditor(id)
      return
    }
    suspended.delete(id)
    return editor
  }

  function persist() {
    suspended.forEach(({ projectId }, id) => {
      if (!ownsTab(id, projectId)) forgetEditor(id)
    })
    if (loadedFor == null || loadedFor !== auth.currentUser?.id) return
    try {
      localStorage.setItem(storageKey(loadedFor), JSON.stringify(tabs.value))
    } catch {
      // 本地存储不可用时仍允许当前会话管理标签。
    }
  }

  watch(() => auth.currentUser?.id, () => {
    clearEditors()
    loadedFor = null
    tabs.value = []
  }, { flush: 'sync' })

  // 切换账号后必须等待新账号的项目列表，不能用旧账号的权限删改新账号的页签。
  watch([() => projects.loaded && !projects.loadFailed, () => projects.activeProjects.map(project => project.id)],
    ([ready, ids]) => {
      const userId = auth.currentUser?.id
      if (userId == null || !ready) return
      const allowed = new Set(ids)
      const queue = loadedFor === userId ? tabs.value : readTabs(userId)
      loadedFor = userId
      tabs.value = queue.filter(tab => allowed.has(tab.projectId))
      if (queue.length !== tabs.value.length) persist()
    }, { immediate: true, flush: 'sync' })

  function openTab(tab: DocumentTabItem) {
    if (loadedFor == null || !projects.activeProjects.some(project => project.id === tab.projectId)) return
    const index = tabs.value.findIndex(item => item.id === tab.id)
    // 只保存页签字段，禁止把文档正文、附件或会话写入本地偏好。
    const { id, projectId, title, contentFormat } = tab
    const pinned = tab.pinned ?? tabs.value[index]?.pinned ?? false
    const item = { id, projectId, title, contentFormat, pinned }
    if (index >= 0) tabs.value.splice(index, 1, item)
    else if (pinned) tabs.value.splice(tabs.value.filter(t => t.pinned).length, 0, item)
    else tabs.value.push(item)
    persist()
  }

  function togglePinTab(documentId: number): boolean {
    const target = tabs.value.find(tab => tab.id === documentId)
    if (!target) return false
    target.pinned = !target.pinned
    tabs.value = [...tabs.value.filter(tab => tab.pinned), ...tabs.value.filter(tab => !tab.pinned)]
    persist()
    return target.pinned
  }

  function moveTab(sourceId: number, targetId: number, place: 'before' | 'after' = 'before') {
    if (sourceId === targetId) return
    const index = tabs.value.findIndex(tab => tab.id === sourceId)
    const target = tabs.value.find(tab => tab.id === targetId)
    if (index < 0 || !target) return
    const source = tabs.value.splice(index, 1)[0]!
    source.pinned = target.pinned
    const position = tabs.value.indexOf(target)
    tabs.value.splice(position + (place === 'after' ? 1 : 0), 0, source)
    persist()
  }

  function closeTab(documentId: number): number | null {
    const index = tabs.value.findIndex(tab => tab.id === documentId)
    if (index < 0) return null
    tabs.value.splice(index, 1)
    persist()
    return tabs.value[Math.min(index, tabs.value.length - 1)]?.id ?? null
  }

  function closeOtherTabs(documentId: number) {
    if (!tabs.value.some(tab => tab.id === documentId)) return
    tabs.value = tabs.value.filter(tab => tab.id === documentId || tab.pinned)
    persist()
  }

  function closeTabsToRight(documentId: number) {
    const index = tabs.value.findIndex(tab => tab.id === documentId)
    if (index < 0) return
    tabs.value = tabs.value.filter((tab, position) => position <= index || tab.pinned)
    persist()
  }

  function closeAllTabs(): number | null {
    tabs.value = tabs.value.filter(tab => tab.pinned)
    persist()
    return tabs.value[0]?.id ?? null
  }

  function updateTabTitle(documentId: number, title: string) {
    const target = tabs.value.find(tab => tab.id === documentId)
    if (target && target.title !== title) {
      target.title = title
      persist()
    }
  }

  function syncTabsWithTree(projectId: number, nodes: Pick<ProjectDocumentTreeNode, 'id' | 'title' | 'contentFormat'>[]) {
    const byId = new Map(nodes.map(node => [node.id, node]))
    let changed = false
    for (const tab of tabs.value) {
      if (tab.projectId !== projectId) continue
      const node = byId.get(tab.id)
      if (node && (tab.title !== node.title || tab.contentFormat !== node.contentFormat)) {
        tab.title = node.title
        tab.contentFormat = node.contentFormat
        changed = true
      }
    }
    if (changed) persist()
  }

  function relocate(documentIds: number[], projectId: number) {
    const moved = new Set(documentIds)
    for (const tab of tabs.value) {
      if (moved.has(tab.id)) tab.projectId = projectId
    }
    persist()
  }

  return {
    suspendEditor, takeEditor, forgetEditor,
    tabs, openTab, togglePinTab, moveTab, closeTab, closeOtherTabs, closeTabsToRight,
    closeAllTabs, updateTabTitle, syncTabsWithTree, relocate
  }
})
