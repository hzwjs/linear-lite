import { createApp, nextTick, type App } from 'vue'
import { createPinia } from 'pinia'
import { createMemoryHistory, createRouter } from 'vue-router'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { useProjectStore } from '../store/projectStore'
import { useAuthStore } from '../store/authStore'
import { projectApi } from '../services/api/project'
import { i18n } from '../i18n'
import ProjectsView from './ProjectsView.vue'

describe('project directory', () => {
  let host: HTMLElement
  let app: App
  const team = { kind: 'STANDARD' as const, id: 1, creatorId: 8, identifier: 'WEB', name: 'Website', createdAt: '', archivedAt: null, pinned: true }
  beforeEach(async () => {
    i18n.global.locale.value = 'en'
    const pinia = createPinia()
    const store = useProjectStore(pinia)
    useAuthStore(pinia).currentUser = { id: 8, username: 'Owner' }
    store.projects = [
      team,
      { ...team, id: 2, creatorId: 10, name: 'Mobile', identifier: 'APP', pinned: false },
      { ...team, id: 3, kind: 'PERSONAL', name: 'Private', pinned: false }
    ]
    store.loaded = true
    const router = createRouter({ history: createMemoryHistory(), routes: [{ path: '/:pathMatch(.*)*', component: ProjectsView }] })
    await router.push('/projects')
    const dialog = HTMLDialogElement.prototype
    Object.defineProperty(dialog, 'showModal', { configurable: true, value() { this.open = true } })
    Object.defineProperty(dialog, 'close', { configurable: true, value() { this.open = false } })
    app = createApp(ProjectsView).use(pinia).use(router).use(i18n)
    host = document.createElement('div')
    app.mount(host)
  })
  afterEach(() => {
    app.unmount()
    vi.restoreAllMocks()
    Reflect.deleteProperty(HTMLDialogElement.prototype, 'showModal')
    Reflect.deleteProperty(HTMLDialogElement.prototype, 'close')
  })
  it('offers every active team, hides private and requires owner confirmation before archiving', async () => {
    expect(host.querySelectorAll('.project')).toHaveLength(2)
    expect(host.textContent).not.toContain('Private')
    const actions = [...host.querySelectorAll<HTMLButtonElement>('.actions button')].filter(b => b.textContent === 'Archive')
    expect(actions).toHaveLength(1)
    const archive = vi.spyOn(projectApi, 'setArchived').mockResolvedValue(undefined)
    const list = vi.spyOn(projectApi, 'list').mockResolvedValueOnce([{ ...team, pinned: false, archivedAt: '2026-12-13' }])
    actions[0]!.click()
    await nextTick()
    expect(document.body.textContent).toContain('All members keep read-only access')
    expect(archive).not.toHaveBeenCalled()
    document.querySelector<HTMLButtonElement>('dialog .confirm')!.click()
    await vi.waitFor(() => expect(list).toHaveBeenCalledOnce())
    expect(archive).toHaveBeenCalledWith(1, true)
    host.querySelectorAll<HTMLButtonElement>('.views button')[1]!.click()
    await nextTick()
    expect(host.textContent).toContain('Read only')
    expect(host.querySelector('a[href="/projects/1/documents"]')).toBeTruthy()
    expect(host.querySelector('a[href$="/settings"]')).toBeNull()
    expect(host.querySelector('.actions [aria-pressed]')).toBeNull()
    list.mockResolvedValueOnce([{ ...team, pinned: false }])
    host.querySelector<HTMLButtonElement>('.actions button')!.click()
    await vi.waitFor(() => expect(archive).toHaveBeenLastCalledWith(1, false))
    await vi.waitFor(() => expect(host.querySelector('.actions')).toBeNull())
    host.querySelector<HTMLButtonElement>('.views button')!.click()
    await nextTick()
    expect(host.querySelector('.actions [aria-pressed="false"]')).toBeTruthy()
  })

  it('keeps project input on failure, then closes after a committed create even if refreshing fails', async () => {
    const create = vi.spyOn(projectApi, 'create').mockRejectedValueOnce(new Error('Already in use'))
      .mockResolvedValueOnce({ ...team, id: 5, identifier: 'NEW', name: 'New team' })
    const list = vi.spyOn(projectApi, 'list').mockRejectedValueOnce(new Error('Offline'))
    host.querySelector<HTMLButtonElement>('.new')!.click()
    await nextTick()
    const modal = document.querySelector('dialog[open]')!
    const inputs = modal.querySelectorAll('input')
    for (const [index, value] of ['New team', 'new'].entries()) {
      inputs[index]!.value = value
      inputs[index]!.dispatchEvent(new Event('input'))
    }
    modal.querySelector<HTMLButtonElement>('.confirm')!.click()
    await vi.waitFor(() => expect(modal.textContent).toContain('Already in use'))
    expect(inputs[0]!.value).toBe('New team')
    modal.querySelector<HTMLButtonElement>('.confirm')!.click()
    await vi.waitFor(() => expect(document.querySelector('dialog')).toBeNull())
    expect(create).toHaveBeenLastCalledWith({ name: 'New team', identifier: 'NEW' })
    list.mockResolvedValueOnce([team])
    host.querySelector<HTMLButtonElement>('[role="alert"] button')!.click()
    await vi.waitFor(() => expect(host.querySelector('[role="alert"]')).toBeNull())
    expect(create).toHaveBeenCalledTimes(2)
  })

  it('removes a committed archive from writable targets even when the next read fails', async () => {
    const store = useProjectStore()
    vi.spyOn(projectApi, 'setArchived').mockResolvedValueOnce(undefined)
    vi.spyOn(projectApi, 'list').mockRejectedValueOnce(new Error('Offline'))
    await store.setArchived(1, true)
    expect(store.loadFailed).toBe(true)
    expect(store.pinnedProjects).toHaveLength(0)
    expect(store.standardProjects.map(p => p.id)).toEqual([2])
  })

  it('filters by identifier and writes pin preference only for the selected project', async () => {
    const search = host.querySelector('input')!
    search.value = 'app'
    search.dispatchEvent(new Event('input'))
    await nextTick()
    expect(host.querySelectorAll('.project')).toHaveLength(1)
    const pin = vi.spyOn(projectApi, 'setPinned').mockResolvedValue(undefined)
    vi.spyOn(projectApi, 'list').mockResolvedValue([{ ...team, id: 2, identifier: 'APP', name: 'Mobile' }])
    host.querySelector<HTMLButtonElement>('.actions [aria-pressed="false"]')!.click()
    await vi.waitFor(() => expect(pin).toHaveBeenCalledWith(2, true))
    await vi.waitFor(() => expect(host.querySelector('.actions [aria-pressed="true"]')).toBeTruthy())
  })
})
