import { AllSelection, NodeSelection, TextSelection } from '@tiptap/pm/state'
import type { EditorView } from '@tiptap/pm/view'
import type { UndoManager } from 'yjs'
import {
  getRelativeSelection, relativePositionToAbsolutePosition, ySyncPluginKey, yUndoPluginKey,
  type ProsemirrorBinding,
} from 'y-prosemirror'

export interface DocumentEditingState {
  selection: ReturnType<typeof getRelativeSelection>
  undoStack: UndoManager['undoStack']
  redoStack: UndoManager['redoStack']
  scrollTop: number
}

// y-prosemirror 用当前 binding 标记每条撤销记录的光标。挂起时移除对旧视图的引用。
const savedSelection = Symbol('document-tab-selection')

// BlockNote 挂载时会重建插件视图，yUndoPlugin 的 destroy 会解绑仍被新视图复用的 UndoManager。
export function activateDocumentHistory(view: EditorView) {
  const manager = yUndoPluginKey.getState(view.state)?.undoManager
  if (!manager || manager.trackedOrigins.has(manager)) return
  manager.addTrackedOrigin(manager)
  manager.doc.on('afterTransaction', manager.afterTransactionHandler)
  manager.doc.on('destroy', manager.destroy)
}

function rebindHistory(state: DocumentEditingState, from: unknown, to: unknown) {
  for (const stack of [state.undoStack, state.redoStack]) {
    for (const item of stack) {
      if (!item.meta.has(from)) continue
      item.meta.set(to, item.meta.get(from))
      item.meta.delete(from)
    }
  }
}

export function captureDocumentEditing(view: EditorView, scrollTop: number): DocumentEditingState | undefined {
  const binding: ProsemirrorBinding | undefined = ySyncPluginKey.getState(view.state)?.binding
  const manager = yUndoPluginKey.getState(view.state)?.undoManager
  if (!binding || !manager) return
  const state = {
    selection: getRelativeSelection(binding, view.state),
    undoStack: manager.undoStack, redoStack: manager.redoStack, scrollTop,
  }
  rebindHistory(state, binding, savedSelection)
  return state
}

export function restoreDocumentEditing(view: EditorView, state: DocumentEditingState) {
  const binding: ProsemirrorBinding | undefined = ySyncPluginKey.getState(view.state)?.binding
  const manager = yUndoPluginKey.getState(view.state)?.undoManager
  if (!binding || !manager) return
  rebindHistory(state, savedSelection, binding)
  manager.undoStack = state.undoStack
  manager.redoStack = state.redoStack
  // 使用 Yjs 相对位置，允许其他协作者在离开页签后增删光标前的文本。
  const { doc, type, mapping } = binding
  const { selection } = state
  const anchor = relativePositionToAbsolutePosition(doc, type, selection.anchor, mapping)
  const head = relativePositionToAbsolutePosition(doc, type, selection.head, mapping)
  if (anchor == null || head == null) return
  const tr = view.state.tr
  const node = tr.doc.nodeAt(anchor)
  if (selection.type === 'all') tr.setSelection(new AllSelection(tr.doc))
  else if (selection.type === 'node' && node && NodeSelection.isSelectable(node)) {
    tr.setSelection(NodeSelection.create(tr.doc, anchor))
  } else {
    tr.setSelection(TextSelection.between(tr.doc.resolve(anchor), tr.doc.resolve(head)))
  }
  view.dispatch(tr.setMeta('addToHistory', false))
}
