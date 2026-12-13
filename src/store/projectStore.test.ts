import { beforeEach, describe, expect, it, vi } from 'vitest'
import { createPinia, setActivePinia } from 'pinia'
import { useProjectStore } from './projectStore'
import { projectApi } from '../services/api/project'

vi.mock('../services/api/project', () => ({
  projectApi: {
    list: vi.fn(),
    create: vi.fn(),
    update: vi.fn(),
    delete: vi.fn(),
    invite: vi.fn(),
    reorder: vi.fn(),
    setPinned: vi.fn(),
    setArchived: vi.fn()
  }
}))

describe('projectStore', () => {
  beforeEach(() => {
    setActivePinia(createPinia())
    vi.mocked(projectApi.list).mockReset()
    vi.mocked(projectApi.create).mockReset()
    vi.mocked(projectApi.update).mockReset()
    vi.mocked(projectApi.delete).mockReset()
    vi.mocked(projectApi.invite).mockReset()
    vi.mocked(projectApi.reorder).mockReset()
  })

  it('does not silently switch to a team after fetching', async () => {
    vi.mocked(projectApi.list).mockResolvedValue([
      { kind: 'STANDARD', pinned: true, archivedAt: null, id: 2, name: 'Design', identifier: 'DES', creatorId: 8, createdAt: '2026-03-14T00:00:00' }
    ])

    const store = useProjectStore()
    store.activeProjectId = 999

    await store.fetchProjects()

    expect(store.projects.map((project) => project.id)).toEqual([2])
    expect(store.activeProjectId).toBeNull()
  })

  it('clears selection when deleting the active project', async () => {
    const store = useProjectStore()
    store.projects = [
      { kind: 'STANDARD', pinned: true, archivedAt: null, id: 1, name: 'Engineering', identifier: 'ENG', creatorId: 7, createdAt: '2026-03-14T00:00:00' },
      { kind: 'STANDARD', pinned: true, archivedAt: null, id: 2, name: 'Design', identifier: 'DES', creatorId: 8, createdAt: '2026-03-14T00:00:00' }
    ]
    store.activeProjectId = 1

    vi.mocked(projectApi.delete).mockResolvedValue(undefined)

    await store.deleteProject(1)

    expect(store.projects.map((project) => project.id)).toEqual([2])
    expect(store.activeProjectId).toBeNull()
  })

  it('clears the active project when deleting the last project', async () => {
    const store = useProjectStore()
    store.projects = [
      { kind: 'STANDARD', pinned: true, archivedAt: null, id: 1, name: 'Engineering', identifier: 'ENG', creatorId: 7, createdAt: '2026-03-14T00:00:00' }
    ]
    store.activeProjectId = 1

    vi.mocked(projectApi.delete).mockResolvedValue(undefined)

    await store.deleteProject(1)

    expect(store.projects).toEqual([])
    expect(store.activeProjectId).toBeNull()
  })

  it('keeps personal space separate from the sortable team list', async () => {
    const store = useProjectStore()
    const team = { pinned: true, archivedAt: null, id: 1, name: 'Team', identifier: 'T', creatorId: 7, createdAt: '' }
    vi.mocked(projectApi.list).mockResolvedValue([
      { ...team, kind: 'STANDARD' }, { ...team, id: 2, kind: 'PERSONAL' }
    ])
    await store.fetchProjects()
    expect(store.personalProject?.id).toBe(2)
    expect(store.spacePath(2)).toBe('/personal')
    await expect(store.reorderProjects([1, 2])).rejects.toThrow()
    await store.reorderProjects([1])
    expect(store.personalProject?.id).toBe(2)
    expect(store.standardProjects.map(p => p.id)).toEqual([1])
  })

  it('only sorts the latest pinned active team set without discarding the rest of the directory', async () => {
    const store = useProjectStore()
    const project = { id: 1, kind: 'STANDARD' as const, name: 'A', creatorId: 1, identifier: 'A', createdAt: '', pinned: true, archivedAt: null }
    store.projects = [
      project,
      { ...project, id: 2, pinned: false },
      { ...project, id: 3, archivedAt: '2026-12-13' },
      { ...project, id: 4, kind: 'PERSONAL', pinned: false },
      { ...project, id: 5 }
    ]
    expect(store.activeProjects.map(p => p.id)).toEqual([1, 2, 4, 5])
    expect(store.archivedProjects.map(p => p.id)).toEqual([3])
    await expect(store.reorderProjects([1, 2, 5])).rejects.toThrow()
    await expect(store.reorderProjects([1, 3, 5])).rejects.toThrow()
    await expect(store.reorderProjects([5, 5])).rejects.toThrow()
    await store.reorderProjects([5, 1])
    expect(store.projects.map(p => p.id)).toEqual([5, 2, 3, 4, 1])
    expect(projectApi.reorder).toHaveBeenCalledWith([5, 1])
  })

  it('ignores stale loads and failed previous-session reorder responses', async () => {
    const store = useProjectStore()
    const team = { id: 3, kind: 'STANDARD' as const, name: 'A', creatorId: 1, identifier: 'A', createdAt: '', pinned: true, archivedAt: null }
    let resolve!: (rows: typeof team[]) => void
    vi.mocked(projectApi.list).mockReturnValueOnce(new Promise(done => { resolve = done }))
    const read = store.fetchProjects()
    store.resetSession()
    resolve([team])
    await read
    expect(store.loaded).toBe(false)
    expect(store.projects).toEqual([])
    store.projects = [team]
    vi.mocked(projectApi.reorder).mockRejectedValueOnce(new Error('stale response'))
    const write = store.reorderProjects([3])
    store.resetSession()
    await expect(write).rejects.toThrow('stale response')
    expect(store.projects).toEqual([])
  })

  it('invites a user by email through the project api', async () => {
    vi.mocked(projectApi.invite).mockResolvedValue(undefined)

    const store = useProjectStore()
    await store.inviteToProject(3, 'new@example.com')

    expect(projectApi.invite).toHaveBeenCalledWith(3, { email: 'new@example.com' })
  })

  it('optimistically reorders projects and persists the complete project id list', async () => {
    const store = useProjectStore()
    store.projects = [
      { kind: 'STANDARD', pinned: true, archivedAt: null, id: 1, name: 'Engineering', identifier: 'ENG', creatorId: 7, createdAt: '2026-03-14T00:00:00' },
      { kind: 'STANDARD', pinned: true, archivedAt: null, id: 2, name: 'Design', identifier: 'DES', creatorId: 8, createdAt: '2026-03-14T00:00:00' }
    ]
    vi.mocked(projectApi.reorder).mockResolvedValue(undefined)

    await store.reorderProjects([2, 1])

    expect(store.projects.map((project) => project.id)).toEqual([2, 1])
    expect(projectApi.reorder).toHaveBeenCalledWith([2, 1])
  })

  it('rolls back the optimistic order when persistence fails', async () => {
    const store = useProjectStore()
    store.projects = [
      { kind: 'STANDARD', pinned: true, archivedAt: null, id: 1, name: 'Engineering', identifier: 'ENG', creatorId: 7, createdAt: '2026-03-14T00:00:00' },
      { kind: 'STANDARD', pinned: true, archivedAt: null, id: 2, name: 'Design', identifier: 'DES', creatorId: 8, createdAt: '2026-03-14T00:00:00' }
    ]
    vi.mocked(projectApi.reorder).mockRejectedValue(new Error('network'))

    await expect(store.reorderProjects([2, 1])).rejects.toThrow('network')
    expect(store.projects.map((project) => project.id)).toEqual([1, 2])
  })
})
