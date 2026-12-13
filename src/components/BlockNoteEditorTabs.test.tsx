/** @jsxImportSource react */
import { act, createElement } from 'react'
import { createRoot } from 'react-dom/client'
import { TextSelection } from '@tiptap/pm/state'
import type { EditorView } from '@tiptap/pm/view'
import { expect, it, vi } from 'vitest'
import * as Y from 'yjs'
import { redo, undo, yUndoPluginKey } from 'y-prosemirror'
import { captureDocumentEditing, restoreDocumentEditing } from '../utils/documentTabEditing'
import { attachSessionCounterTracking } from '../composables/useDocumentCollaboration'
import BlockNoteEditorReact from './BlockNoteEditorReact'

it('restores the selection and both history stacks on a remounted collaborative tab', async () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
  vi.stubGlobal('matchMedia', () => ({ matches: false, addListener() {}, removeListener() {}, addEventListener() {}, removeEventListener() {} }))
  const host = document.createElement('div')
  document.body.append(host)
  const root = createRoot(host)
  const doc = new Y.Doc()
  let view!: EditorView
  const render = async () => {
    await act(async () => root.render(createElement(BlockNoteEditorReact, {
      documentId: 19,
      collaboration: {
        fragment: doc.getXmlFragment('document-store'), user: { name: 'Ada', color: '#123456' },
        onViewReady: editor => { view = editor },
      },
    })))
  }
  try {
    await render()
    const start = view.state.selection.from
    await act(async () => {
      view.dispatch(view.state.tr.insertText('hello'))
      yUndoPluginKey.getState(view.state)!.undoManager.stopCapturing()
      view.dispatch(view.state.tr.insertText('!'))
      expect(undo(view.state)).toBe(true)
      view.dispatch(view.state.tr.setSelection(TextSelection.create(view.state.doc, start + 1, start + 4)))
    })
    const saved = captureDocumentEditing(view, 125)!
    expect(saved.scrollTop).toBe(125)
    expect(saved.undoStack.length).toBeGreaterThan(0)
    expect(saved.redoStack).toHaveLength(1)
    await act(async () => root.render(null))
    const nextConnection = new Y.Doc()
    doc.clientID = nextConnection.clientID
    nextConnection.destroy()
    await render()
    const updates = vi.fn()
    const detach = attachSessionCounterTracking(doc, () => ({ sessionId: 'resumed' }), () => true, updates)
    await act(async () => restoreDocumentEditing(view, saved))
    expect(updates).not.toHaveBeenCalled()
    expect(view.state.selection.from).toBe(start + 1)
    expect(view.state.selection.to).toBe(start + 4)
    await act(async () => {
      expect(redo(view.state)).toBe(true)
      expect(view.state.doc.textContent).toBe('hello!')
      expect(undo(view.state)).toBe(true)
      expect(view.state.doc.textContent).toBe('hello')
      expect(undo(view.state)).toBe(true)
      expect(view.state.doc.textContent).toBe('')
    })
    expect(updates.mock.calls).toEqual([['resumed', 1], ['resumed', 2], ['resumed', 3]])
    detach()
  } finally {
    await act(async () => root.unmount())
    doc.destroy()
    host.remove()
    vi.unstubAllGlobals()
  }
})
