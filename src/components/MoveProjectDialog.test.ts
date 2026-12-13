import { createApp, nextTick, type App } from 'vue'
import { createPinia } from 'pinia'
import { beforeEach, afterEach, describe, expect, it, vi } from 'vitest'
import { i18n } from '../i18n'
import { useProjectStore } from '../store/projectStore'
import { useAuthStore } from '../store/authStore'
import MoveProjectDialog from './MoveProjectDialog.vue'

const project = { id: 1, name: 'Design', identifier: 'DES', createdAt: '', creatorId: 7, kind: 'STANDARD' as const, archivedAt: null, pinned: true }
function previewFor(id: number) {
  return {
    sourceProjectId: 1, targetProjectId: id, attachmentCount: 4, descendantCount: 2,
    tasks: [{ oldTaskKey: 'DES-1', newTaskKey: id === 3 ? 'PER0000000000007-4' : 'ENG-2' }],
    removedAssignees: ['Li']
  }
}

describe('project move confirmation', () => {
  let app: App
  let store: ReturnType<typeof useProjectStore>
  const preview = vi.fn(async (id: number, _parent: number | null) => previewFor(id))
  const move = vi.fn(async (id: number, _parent: number | null) => previewFor(id))
  const moved = vi.fn()
  function mount(asDocument = false, owner = 7) {
    const pinia = createPinia()
    useAuthStore(pinia).currentUser = { id: owner, username: 'user' }
    store = useProjectStore(pinia)
    store.projects = [
      project, { ...project, id: 2, name: 'Engineering', identifier: 'ENG' },
      { ...project, id: 3, name: 'Private', kind: 'PERSONAL', identifier: 'PER0000000000007', pinned: false },
      { ...project, id: 4, name: 'Archive', archivedAt: '2026-12-13' }
    ]
    app = createApp(MoveProjectDialog, {
      sourceProjectId: 1, kind: asDocument ? 'document' : 'task', preview, move,
      loadParents: asDocument ? async () => [{ id: 25, title: 'Folder' }] : undefined,
      onMoved: moved
    }).use(pinia).use(i18n)
    app.mount(document.createElement('div'))
  }
  function change(id: number, index = 0) {
    const select = document.querySelectorAll('dialog select')[index]!
    select.value = String(id)
    select.dispatchEvent(new Event('change'))
  }
  const confirm = () => document.querySelector<HTMLButtonElement>('dialog .confirm')!

  beforeEach(() => {
    vi.clearAllMocks()
    i18n.global.locale.value = 'en'
    Object.defineProperty(HTMLDialogElement.prototype, 'showModal', { configurable: true, value(this: HTMLDialogElement) { this.open = true } })
    Object.defineProperty(HTMLDialogElement.prototype, 'close', { configurable: true, value(this: HTMLDialogElement) { this.open = false } })
  })
  afterEach(() => {
    app.unmount()
    Reflect.deleteProperty(HTMLDialogElement.prototype, 'showModal')
    Reflect.deleteProperty(HTMLDialogElement.prototype, 'close')
  })

  it('only offers active destinations and cannot submit before a matching preview', async () => {
    let release!: (data: ReturnType<typeof previewFor>) => void
    preview.mockImplementationOnce(() => new Promise(resolve => { release = resolve }))
    mount()
    expect([...document.querySelectorAll('select option')].map(o => o.textContent)).toEqual([
      'Choose a destination', 'Engineering · ENG', 'Personal · Only you'
    ])
    change(2)
    await nextTick()
    expect(confirm().disabled).toBe(true)
    change(3)
    await vi.waitFor(() => expect(confirm().disabled).toBe(false))
    release(previewFor(2))
    await nextTick()
    expect(document.body.textContent).toContain('DES-1 → #4')
    expect(document.body.textContent).not.toContain('PER000')
    expect(document.body.textContent).toContain('Li')
    confirm().click()
    confirm().click()
    await vi.waitFor(() => expect(moved).toHaveBeenCalledWith(previewFor(3)))
    expect(move).toHaveBeenCalledExactlyOnceWith(3, null)
  })

  it('re-previews the chosen parent and invalidates once destination is archived', async () => {
    mount(true)
    change(2)
    await vi.waitFor(() => expect(preview).toHaveBeenCalledWith(2, null))
    change(25, 1)
    await vi.waitFor(() => expect(preview).toHaveBeenCalledWith(2, 25))
    store.projects[1]!.archivedAt = '2026-12-13'
    await nextTick()
    expect(confirm().disabled).toBe(true)
    expect(move).not.toHaveBeenCalled()
  })

  it('prevents non-owners and displays preview failures without submitting', async () => {
    mount(false, 99)
    expect(document.querySelector('dialog select')).toBeNull()
    expect(confirm().disabled).toBe(true)
    app.unmount()
    preview.mockRejectedValueOnce(new Error('Active upload'))
    mount(true)
    change(2)
    await vi.waitFor(() => expect(document.body.textContent).toContain('Active upload'))
    expect(confirm().disabled).toBe(true)
    expect(move).not.toHaveBeenCalled()
  })
})
