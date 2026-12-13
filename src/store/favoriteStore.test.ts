import { beforeEach, describe, expect, it, vi } from 'vitest'
import { createPinia, setActivePinia } from 'pinia'
import { useFavoriteStore } from './favoriteStore'
import { useProjectStore } from './projectStore'
import { AUTH_SESSION_CHANGED_EVENT } from '../services/api/constants'
import { taskApi } from '../services/api/task'
import { useTaskStore } from './taskStore'
import type { Task } from '../types/domain'

vi.mock('../services/api/task', () => ({
  taskApi: {
    listFavorites: vi.fn(),
    addFavorite: vi.fn(),
    removeFavorite: vi.fn()
  }
}))

describe('favoriteStore', () => {
  beforeEach(() => {
    setActivePinia(createPinia())
    vi.mocked(taskApi.listFavorites).mockReset()
    vi.mocked(taskApi.addFavorite).mockReset()
    vi.mocked(taskApi.removeFavorite).mockReset()
  })

  it('loads favorites from API', async () => {
    vi.mocked(taskApi.listFavorites).mockResolvedValue([
      {
        id: 'ENG-2',
        numericId: 2,
        title: 'Favorited issue',
        status: 'todo',
        priority: 'medium',
        createdAt: 1,
        updatedAt: 1,
        favorited: true
      }
    ])

    const store = useFavoriteStore()
    await store.fetchFavorites()

    expect(store.favorites).toHaveLength(1)
    expect(store.isFavorite('ENG-2')).toBe(true)
  })

  it('drops revoked and archived projects immediately, including late favorite responses', async () => {
    const store = useFavoriteStore()
    const projects = useProjectStore()
    const project = { kind: 'STANDARD' as const, id: 1, identifier: 'T', name: 'Team', pinned: true, createdAt: '', creatorId: 1, archivedAt: null }
    projects.projects = [project, { ...project, id: 2 }]
    projects.loaded = true
    const task: Task = { id: 'T-1', title: 'Private', status: 'todo', priority: 'medium', projectId: 1,
      createdAt: 1, updatedAt: 1, favorited: true, assignees: [] }
    const tasks = [task, { ...task, id: 'A-1', projectId: 2 }]
    vi.mocked(taskApi.listFavorites).mockResolvedValue(tasks)
    await store.fetchFavorites()
    expect(store.favorites).toHaveLength(2)
    const late = store.fetchFavorites()
    projects.projects = [{ ...project, archivedAt: '2026-12-13' }]
    expect(store.favorites).toEqual([])
    await late
    expect(store.favorites).toEqual([])
  })

  it('does not resurrect a moved task from a stale list or toggle, or after sign out', async () => {
    const store = useFavoriteStore()
    const old: Task = { id: 'ENG-1', title: 'Before', status: 'todo', priority: 'medium',
      createdAt: 1, updatedAt: 1, favorited: true, assignees: [] }
    const moved = { ...old, id: 'NEW-2' }
    let finishList!: (items: Task[]) => void
    let finishToggle!: (item: Task) => void
    vi.mocked(taskApi.listFavorites).mockReturnValueOnce(new Promise(resolve => { finishList = resolve }))
    vi.mocked(taskApi.addFavorite).mockReturnValueOnce(new Promise(resolve => { finishToggle = resolve }))
    const list = store.fetchFavorites()
    const toggle = store.toggleFavorite(old)
    store.removeFavorite(old.id)
    vi.mocked(taskApi.listFavorites).mockResolvedValueOnce([moved])
    await store.fetchFavorites()
    finishList([old])
    finishToggle(old)
    await Promise.all([list, toggle])
    expect(store.favorites.map(task => task.id)).toEqual([moved.id])
    vi.mocked(taskApi.listFavorites).mockReturnValueOnce(new Promise(resolve => { finishList = resolve }))
    const late = store.fetchFavorites()
    window.dispatchEvent(new Event(AUTH_SESSION_CHANGED_EVENT))
    finishList([moved])
    await late
    expect(store.favorites).toEqual([])
    expect(store.isLoading).toBe(false)
  })

  it('toggleFavorite adds and removes favorite while syncing task store state', async () => {
    const favoriteStore = useFavoriteStore()
    const taskStore = useTaskStore()
    const baseTask: Task = {
      id: 'ENG-3',
      numericId: 3,
      title: 'Favorite me',
      status: 'todo',
      priority: 'medium',
      createdAt: 1,
      updatedAt: 1,
      favorited: false
    }
    taskStore.tasks = [baseTask]

    vi.mocked(taskApi.addFavorite).mockResolvedValue({
      ...baseTask,
      favorited: true
    })
    vi.mocked(taskApi.removeFavorite).mockResolvedValue({
      ...baseTask,
      favorited: false
    })

    await favoriteStore.toggleFavorite(baseTask)

    expect(favoriteStore.isFavorite('ENG-3')).toBe(true)
    expect(taskStore.tasks[0]?.favorited).toBe(true)

    await favoriteStore.toggleFavorite({ ...baseTask, favorited: true })

    expect(favoriteStore.isFavorite('ENG-3')).toBe(false)
    expect(taskStore.tasks[0]?.favorited).toBe(false)
  })
})
