import { describe, expect, it, vi } from 'vitest'
import { createImagePasteController } from './documentImagePasteController'
import wrapper from './BlockNoteEditorWrapper.vue?raw'

describe('BlockNote image status', () => {
  it('bounds previews to the editor column, wraps long statuses and keeps preview keyboard focus visible', () => {
    const preview = wrapper.match(/\.bn-pasted-image__preview\)\s*\{([^}]+)\}/)?.[1]
    expect(preview).toContain('max-width: 100%')
    expect(preview).toContain('max-height: var(--paste-image-preview-height)')
    expect(preview).toContain('object-fit: contain')
    expect(wrapper).toContain('.bn-pasted-image__status) { overflow-wrap: anywhere; }')
    expect(wrapper).toContain('.bn-image-preview-button:focus-visible')
  })

  it('aborts uploads when leaving a document and never applies the result to the next workspace', async () => {
    const updateBlock = vi.fn()
    const registerAsset = vi.fn()
    const editor = {
      _tiptapEditor: { registerPlugin: vi.fn(), unregisterPlugin: vi.fn() },
      getBlock: () => ({ type: 'paragraph', content: [] }),
      updateBlock
    }
    let signal!: AbortSignal
    let release!: () => void
    const paused = new Promise<void>(done => { release = done })
    const controller = createImagePasteController(editor, {
      labels: () => ({ importing: 'Importing', source: 'Source' }),
      importImage: async (_, value) => {
        signal = value
        await paused
        return { assetId: 5, contentHash: 'hash', width: null, height: null, thumbnailUrl: null, originalUrl: '/asset/5' }
      },
      registerAsset
    })
    controller.add([{ blockId: '1', caption: '', altText: '', source: { kind: 'asset', assetId: 5 }, pathText: 'image', content: [] }])
    controller.dispose()
    expect(signal.aborted).toBe(true)
    release()
    await paused
    await Promise.resolve()
    expect(updateBlock).not.toHaveBeenCalled()
    expect(registerAsset).not.toHaveBeenCalled()
    expect(editor._tiptapEditor.unregisterPlugin).toHaveBeenCalledOnce()
  })
})
