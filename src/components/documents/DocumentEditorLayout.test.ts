import { describe, expect, it } from 'vitest'
import source from './DocumentEditor.vue?raw'
import minimapSource from './DocumentMinimap.vue?raw'

describe('DocumentEditor long-form layout', () => {
  it('lets the document page use the available width as the flex scroll owner', () => {
    expect(source).toMatch(/\.document-editor__page\s*\{[^}]*width: 100%/s)
    expect(source).toMatch(/\.document-editor__page\s*\{[^}]*min-height: 0/s)
    expect(source).toMatch(/\.document-editor__page\s*\{[^}]*flex: 1/s)
    expect(source).toMatch(/\.document-editor__page\s*\{[^}]*overflow-y: auto/s)
    expect(source).toContain('--document-page-horizontal-inset: max(clamp(40px, 6vw, 96px), calc((100cqw - 1100px) / 2))')
    expect(source).toContain('padding: 40px var(--document-page-horizontal-inset) 120px')
  })

  it('forwards project document mentions into the structured editor', () => {
    expect(source).toContain('mentionDocuments: Array<{ id: number; title: string; projectId: number }>')
    expect(source).toContain(':mention-documents="mentionDocuments"')
  })

  it('renders ancestor breadcrumbs above the document title and moves favorite into compact header actions', () => {
    expect(source).toMatch(/class="document-editor__heading"[\s\S]*<nav v-if="ancestorBreadcrumbs\.length > 0" class="document-editor__breadcrumbs"[\s\S]*<\/nav>[\s\S]*class="document-editor__title"/)
    expect(source).toMatch(/class="document-editor__actions"[\s\S]*class="document-editor__favorite"/)
    expect(source).not.toContain('document-editor__toolbar-meta')
  })

  it('keeps exportPdf, history, and archive actions inside the toolbar more menu', () => {
    expect(source).toContain('class="document-editor__more"')
    expect(source).toContain('class="document-editor__more-menu" role="menu"')
    const moreMenuSource = source.slice(source.indexOf('class="document-editor__more-menu"'))
    const toolbarActionsSource = source.slice(
      source.indexOf('class="document-editor__actions"'),
      source.indexOf('class="document-editor__more"')
    )
    expect(moreMenuSource).toContain("t('documents.exportPdf')")
    expect(moreMenuSource).toContain("t('documents.history')")
    expect(moreMenuSource).toContain("t('documents.archive')")
    expect(toolbarActionsSource).not.toContain("t('documents.exportPdf')")
    expect(toolbarActionsSource).not.toContain("t('documents.history')")
    expect(toolbarActionsSource).not.toContain("t('documents.archive')")
  })

  it('mounts the minimap against the single document scroll owner', () => {
    expect(source).toContain('ref="documentPageRef" class="document-editor__page"')
    expect(source).toContain('<DocumentMinimap :scroll-element="documentPageRef" :controls="`document-scroll-${document.id}`" />')
    expect(source).toMatch(/\.document-editor\s*\{[^}]*container: document-editor \/ inline-size/s)
  })

  it('keeps the compact minimap inside the responsive document gutter', () => {
    expect(source).not.toContain('--document-page-max-width')
    expect(source).toMatch(/\.document-editor__page\s*\{[^}]*margin: 0/s)
    expect(minimapSource).toContain('--document-minimap-width: 24px')
    expect(minimapSource).toContain('--document-minimap-height: 140px')
    expect(minimapSource).toContain('left: calc(var(--document-page-horizontal-inset) / 2 - var(--document-minimap-width) / 2);')
    expect(minimapSource).toContain('@container document-editor (min-width: 920px)')
    expect(minimapSource).toContain('highlighted ? palette.active : palette.inactive')
    expect(minimapSource).toContain('documentMinimapTickWidth(Math.abs(y - hoverPointerY), 8, width)')
  })
})
