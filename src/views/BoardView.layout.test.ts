import { describe, expect, it } from 'vitest'
import boardViewSource from './BoardView.vue?raw'

describe('BoardView toolbar layout', () => {
  it('only renders the toolbar outside task detail routes', () => {
    expect(boardViewSource).toMatch(
      /<div\s+v-if="!isEditorOpen"\s+class="board-toolbar board-toolbar--single-row"[\s\S]*?>/
    )
  })

  it('keeps every task view in one toolbar row', () => {
    expect(boardViewSource).toContain('class="board-toolbar board-toolbar--single-row"')
    expect(boardViewSource).toContain('grid-template-areas: "scope actions spacer options view"')
    expect(boardViewSource).toContain('class="toolbar-actions"')
    expect(boardViewSource).toContain('class="toolbar-scope"')
    expect(boardViewSource).not.toContain('class="toolbar-search"')
    expect(boardViewSource).toContain('class="toolbar-options"')
  })

  it('uses the approved list-first layout without duplicate create/import controls', () => {
    expect(boardViewSource.indexOf('class="toolbar-scope"')).toBeLessThan(
      boardViewSource.indexOf('class="toolbar-actions"')
    )
    expect(boardViewSource).not.toContain('class="command-bar-add"')
    expect(boardViewSource).not.toContain('class="btn-import"')
    expect(boardViewSource).not.toContain('openImportModal')
  })

  it('reserves space for the active filter badge instead of letting it overflow into view tabs', () => {
    const optionsLayout = boardViewSource.match(/\.toolbar-options\s*\{([^}]+)\}/)?.[1]
    const commandStyle = boardViewSource.match(/\.command-btn\s*\{([^}]+)\}/)?.[1]
    expect(optionsLayout).toContain('display: flex')
    expect(commandStyle).toContain('flex-shrink: 0')
    expect(commandStyle).not.toMatch(/^\s*(?:inline-)?width:/m)
  })

  it('opens the task workspace before detail-only preloading can block it', () => {
    const resolvedTask = boardViewSource.indexOf('const task = await ensureTaskProjectResolved(taskId, projectId)')
    const taskWorkspaceOpen = boardViewSource.indexOf('store.currentTaskId = taskId', resolvedTask)
    const detailPreload = boardViewSource.indexOf('void preloadTaskDetail(task, store.fetchSubIssues)', resolvedTask)

    expect(resolvedTask).toBeGreaterThan(-1)
    expect(taskWorkspaceOpen).toBeGreaterThan(-1)
    expect(detailPreload).toBeGreaterThan(-1)
    expect(taskWorkspaceOpen).toBeLessThan(detailPreload)
    expect(boardViewSource).not.toContain('await preloadTaskDetail(')
  })
})
