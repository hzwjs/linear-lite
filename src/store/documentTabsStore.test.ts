import { createPinia, setActivePinia } from 'pinia'
import { Doc } from 'yjs'
import { beforeEach, describe, expect, it } from 'vitest'
import { useAuthStore } from './authStore'
import { useProjectStore } from './projectStore'
import { useDocumentTabsStore } from './documentTabsStore'

describe('documentTabsStore', () => {
  beforeEach(() => {
    setActivePinia(createPinia())
    localStorage.clear()
    useAuthStore().currentUser = { id: 10, username: 'Test' }
    const projects = useProjectStore()
    projects.projects = [1, 2].map(id => ({
      id, name: 'Team', identifier: 'T' + id, kind: 'STANDARD', creatorId: 10,
      createdAt: '', archivedAt: null, pinned: true
    }))
    projects.loaded = true
  })

  it('opens new tabs and persists to localStorage', () => {
    const store = useDocumentTabsStore()
    expect(store.tabs).toEqual([])

    store.openTab({ id: 10, projectId: 1, title: 'Doc 10', contentFormat: 'BLOCKNOTE' })
    store.openTab({ id: 20, projectId: 1, title: 'Doc 20', contentFormat: 'BLOCKNOTE' })

    const tabs = store.tabs
    expect(tabs).toHaveLength(2)
    expect(tabs[0]?.id).toBe(10)
    expect(tabs[1]?.id).toBe(20)

    const raw = localStorage.getItem('linear-lite:account-document-tabs:10')
    expect(JSON.parse(raw!)).toHaveLength(2)
  })

  it.each(['close', 'move', 'archive', 'account', 'epoch'] as const)('releases suspended editing state on %s', change => {
    const store = useDocumentTabsStore()
    store.openTab({ id: 10, projectId: 1, title: 'Doc', contentFormat: 'BLOCKNOTE' })
    const doc = new Doc()
    doc.getText('private').insert(0, 'memory only')
    expect(store.suspendEditor(10, { projectId: 1, epoch: 'a', doc })).toBe(true)
    if (change === 'close') store.closeTab(10)
    if (change === 'move') store.relocate([10], 2)
    if (change === 'archive') useProjectStore().projects[0]!.archivedAt = '2026-12-13'
    if (change === 'account') useAuthStore().currentUser = null
    if (change === 'epoch') expect(store.takeEditor(10, 1, 'b')).toBeUndefined()
    expect(doc.isDestroyed).toBe(true)
    expect(store.takeEditor(10, 1, 'a')).toBeUndefined()
    expect(localStorage.getItem('linear-lite:account-document-tabs:10')).not.toContain('memory only')
  })

  it('does not duplicate existing tab and updates title/format', () => {
    const store = useDocumentTabsStore()
    store.openTab({ id: 10, projectId: 1, title: 'Old Title', contentFormat: 'BLOCKNOTE' })
    store.openTab({ id: 10, projectId: 1, title: 'New Title', contentFormat: 'BLOCKNOTE' })

    const tabs = store.tabs
    expect(tabs).toHaveLength(1)
    expect(tabs[0]?.title).toBe('New Title')
  })

  it('closes a tab and returns adjacent tab id', () => {
    const store = useDocumentTabsStore()
    store.openTab({ id: 10, projectId: 1, title: 'Doc 10', contentFormat: 'BLOCKNOTE' })
    store.openTab({ id: 20, projectId: 1, title: 'Doc 20', contentFormat: 'BLOCKNOTE' })
    store.openTab({ id: 30, projectId: 1, title: 'Doc 30', contentFormat: 'BLOCKNOTE' })

    // Close middle tab 20 -> next is 30
    const next1 = store.closeTab(20)
    expect(next1).toBe(30)
    expect(store.tabs.map((t) => t.id)).toEqual([10, 30])

    // Close last tab 30 -> next is 10
    const next2 = store.closeTab(30)
    expect(next2).toBe(10)
    expect(store.tabs.map((t) => t.id)).toEqual([10])

    // Close only tab 10 -> returns null
    const next3 = store.closeTab(10)
    expect(next3).toBeNull()
    expect(store.tabs).toEqual([])
  })

  it('closes other tabs and all tabs', () => {
    const store = useDocumentTabsStore()
    store.openTab({ id: 10, projectId: 1, title: 'Doc 10', contentFormat: 'BLOCKNOTE' })
    store.openTab({ id: 20, projectId: 1, title: 'Doc 20', contentFormat: 'BLOCKNOTE' })
    store.openTab({ id: 30, projectId: 1, title: 'Doc 30', contentFormat: 'BLOCKNOTE' })

    store.closeOtherTabs(20)
    expect(store.tabs.map((t) => t.id)).toEqual([20])

    store.closeAllTabs()
    expect(store.tabs).toEqual([])
  })

  it('supports pin tab and preserves pinned tabs when closing other or all tabs', () => {
    const store = useDocumentTabsStore()
    store.openTab({ id: 10, projectId: 1, title: 'Doc 10', contentFormat: 'BLOCKNOTE' })
    store.openTab({ id: 20, projectId: 1, title: 'Doc 20', contentFormat: 'BLOCKNOTE' })
    store.openTab({ id: 30, projectId: 1, title: 'Doc 30', contentFormat: 'BLOCKNOTE' })

    // Pin Doc 10
    const isPinned = store.togglePinTab(10)
    expect(isPinned).toBe(true)
    expect(store.tabs[0]?.pinned).toBe(true)

    // Close other tabs relative to Doc 30: Doc 10 (pinned) and Doc 30 (target) are preserved
    store.closeOtherTabs(30)
    expect(store.tabs.map((t) => t.id)).toEqual([10, 30])

    // Close all tabs: Doc 10 (pinned) is preserved
    const remainingId = store.closeAllTabs()
    expect(remainingId).toBe(10)
    expect(store.tabs.map((t) => t.id)).toEqual([10])
  })

  it('closes unpinned tabs to the right of specified tab', () => {
    const store = useDocumentTabsStore()
    store.openTab({ id: 10, projectId: 1, title: 'Doc 10', contentFormat: 'BLOCKNOTE' })
    store.openTab({ id: 20, projectId: 1, title: 'Doc 20', contentFormat: 'BLOCKNOTE' })
    store.openTab({ id: 30, projectId: 1, title: 'Doc 30', contentFormat: 'BLOCKNOTE' })
    store.openTab({ id: 40, projectId: 1, title: 'Doc 40', contentFormat: 'BLOCKNOTE' })

    // Close tabs to right of 20 -> 30 and 40 are closed
    store.closeTabsToRight(20)
    expect(store.tabs.map((t) => t.id)).toEqual([10, 20])
  })

  it('reorders tabs via moveTab', () => {
    const store = useDocumentTabsStore()
    store.openTab({ id: 10, projectId: 1, title: 'Doc 10', contentFormat: 'BLOCKNOTE' })
    store.openTab({ id: 20, projectId: 1, title: 'Doc 20', contentFormat: 'BLOCKNOTE' })
    store.openTab({ id: 30, projectId: 1, title: 'Doc 30', contentFormat: 'BLOCKNOTE' })

    // Move 30 before 10
    store.moveTab(30, 10, 'before')
    expect(store.tabs.map((t) => t.id)).toEqual([30, 10, 20])

    // Move 30 after 20
    store.moveTab(30, 20, 'after')
    expect(store.tabs.map((t) => t.id)).toEqual([10, 20, 30])
  })

  it('shares a single account queue, relocates subtrees, and removes inaccessible tabs without touching drafts', () => {
    localStorage.setItem('linear-lite:doc-tabs:1', JSON.stringify([{ id: 89, projectId: 1, title: 'Old', contentFormat: 'BLOCKNOTE' }]))
    const store = useDocumentTabsStore()
    expect(store.tabs).toEqual([])
    store.openTab({ id: 10, projectId: 1, title: 'Doc 10', contentFormat: 'BLOCKNOTE' })
    store.openTab({ id: 11, projectId: 2, title: 'Doc 11', contentFormat: 'BLOCKNOTE' })
    store.openTab({ id: 12, projectId: 1, title: 'Doc 12', contentFormat: 'BLOCKNOTE' })
    localStorage.setItem('draft-sentinel', 'unsynced')
    store.relocate([10, 12], 2)
    expect(store.tabs.map(t => [t.id, t.projectId])).toEqual([[10, 2], [11, 2], [12, 2]])
    const auth = useAuthStore()
    auth.currentUser = null
    expect(store.tabs).toEqual([])
    const projects = useProjectStore()
    const visible = projects.projects
    const key = 'linear-lite:account-document-tabs:30'
    const other = [{ id: 24, projectId: 4, title: 'Other project', contentFormat: 'BLOCKNOTE' }]
    localStorage.setItem(key, JSON.stringify(other))
    auth.currentUser = { id: 30, username: 'Other' }
    expect(store.tabs).toEqual([])
    expect(JSON.parse(localStorage.getItem(key)!)).toEqual(other)
    projects.resetSession()
    projects.projects = [{ ...visible[0]!, id: 4 }]
    projects.loaded = true
    expect(store.tabs.map(t => t.id)).toEqual([24])
    auth.currentUser = { id: 10, username: 'Test' }
    expect(store.tabs).toEqual([])
    projects.resetSession()
    projects.projects = visible
    projects.loaded = true
    expect(store.tabs).toHaveLength(3)
    useProjectStore().projects = useProjectStore().projects.filter(p => p.id !== 2)
    expect(store.tabs).toEqual([])
    expect(localStorage.getItem('draft-sentinel')).toBe('unsynced')
  })

  it('keeps persisted tabs during failed project loads and prunes them on archive', () => {
    const projects = useProjectStore()
    const key = 'linear-lite:account-document-tabs:10'
    const tab = { id: 10, projectId: 1, title: 'Team note', contentFormat: 'BLOCKNOTE' } as const
    localStorage.setItem(key, JSON.stringify([tab]))
    projects.loadFailed = true
    const store = useDocumentTabsStore()
    expect(store.tabs).toEqual([])
    expect(JSON.parse(localStorage.getItem(key)!)).toEqual([tab])
    projects.loadFailed = false
    expect(store.tabs).toHaveLength(1)
    projects.projects[0]!.archivedAt = '2026-12-13'
    store.openTab(tab)
    expect(store.tabs).toEqual([])
    expect(JSON.parse(localStorage.getItem(key)!)).toEqual([])
  })

  it('syncs tab titles with tree nodes', () => {
    const store = useDocumentTabsStore()
    store.openTab({ id: 10, projectId: 1, title: 'Initial Title', contentFormat: 'BLOCKNOTE' })

    store.syncTabsWithTree(1, [
      { id: 10, title: 'Updated from Tree', contentFormat: 'BLOCKNOTE' },
      { id: 99, title: 'Other Node', contentFormat: 'BLOCKNOTE' }
    ])

    expect(store.tabs[0]?.title).toBe('Updated from Tree')
  })
})
