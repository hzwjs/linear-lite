/** @jsxImportSource react */
import { act, createElement } from 'react'
import { createRoot } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import BlockNoteEditorReact from './BlockNoteEditorReact'

let host: HTMLDivElement
let root: ReturnType<typeof createRoot>

beforeEach(() => {
  Object.defineProperty(Range.prototype, 'getClientRects', { configurable: true, value: () => [] })
  Object.defineProperty(Range.prototype, 'getBoundingClientRect', { configurable: true, value: () => new DOMRect() })
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
  vi.stubGlobal('matchMedia', () => ({ matches: false, addListener() {}, removeListener() {}, addEventListener() {}, removeEventListener() {} }))
  host = document.createElement('div')
  document.body.append(host)
  root = createRoot(host)
})

afterEach(async () => {
  await act(async () => root.unmount())
  host.remove()
  vi.unstubAllGlobals()
  delete (Range.prototype as any).getClientRects
  delete (Range.prototype as any).getBoundingClientRect
})

describe('document clipboard', () => {
  it.each(['copy', 'cut'])('%s keeps plain text literal while preserving rich clipboard formats', async action => {
    await act(async () => root.render(createElement(BlockNoteEditorReact, {
      initialContent: JSON.stringify([{ id: 'start', type: 'paragraph', content: [
        { type: 'text', text: 'example 7 ', styles: {} },
        { type: 'text', text: '5', styles: { bold: true } },
        { type: 'text', text: ' 中文 & value ', styles: {} },
        { type: 'mention', props: { userId: '1', label: '成员' } },
      ], children: [] }]),
    })))
    const target = host.querySelector<HTMLElement>('.bn-editor[contenteditable]')!
    const paragraph = target.querySelector<HTMLElement>('[data-content-type="paragraph"]')!
    const range = document.createRange()
    range.selectNodeContents(paragraph)
    target.focus()
    const selection = window.getSelection()!
    selection.removeAllRanges()
    selection.addRange(range)
    document.dispatchEvent(new Event('selectionchange'))
    const values = new Map<string, string>()
    const event = new Event(action, { bubbles: true, cancelable: true })
    Object.defineProperty(event, 'clipboardData', { value: {
      clearData: () => values.clear(),
      setData: (type: string, value: string) => values.set(type, value),
      getData: (type: string) => values.get(type) ?? '',
      get types() { return Array.from(values.keys()) },
    } })
    await act(async () => target.dispatchEvent(event))
    expect(values.get('text/plain')).toBe('example 7 5 中文 & value @成员')
    expect(values.get('text/html')).toContain('<strong>5</strong>')
    expect(values.get('blocknote/html')).toBeTruthy()
    if (action === 'cut') expect(target.textContent).not.toContain('example 7')
  })
})
