import { describe, it, expect, beforeEach, vi } from 'vitest'
import { searchApi } from '../src/services/api/search'
import { taskApi } from '../src/services/api/task'

const mockApiResponse = <T>(data: T) => ({
  data: { code: 200, data }
})

const MOCK_PROJECT_ID = 1

const mockApiTask = {
  id: 1,
  taskKey: 'ENG-1',
  title: 'Seed',
  description: null,
  status: 'todo',
  priority: 'low',
  projectId: 1,
  creatorId: 1,
  assignees: [],
  createdAt: '2025-01-01T00:00:00',
  updatedAt: '2025-01-01T00:00:00'
}

vi.mock('../src/services/api/index', () => ({
  api: {
    get: vi.fn(),
    post: vi.fn(),
    put: vi.fn(),
    delete: vi.fn()
  },
  unwrap: vi.fn((res: { data: { data: unknown } }) => res.data.data)
}))

const { api } = await import('../src/services/api/index')

beforeEach(() => {
  vi.mocked(api.get).mockReset()
  vi.mocked(api.post).mockReset()
  vi.mocked(api.put).mockReset()
  vi.mocked(api.delete).mockReset()
})

describe('taskApi', () => {
  it('list: GET /tasks?scope=all&projectIds=1', async () => {
    vi.mocked(api.get).mockResolvedValue(mockApiResponse([mockApiTask]))

    const tasks = await taskApi.list({ scope: 'all', projectIds: [MOCK_PROJECT_ID] })

    expect(api.get).toHaveBeenCalledWith('/tasks', { params: { scope: 'all', projectIds: '1' } })
    expect(tasks).toHaveLength(1)
    expect(tasks[0].id).toBe('ENG-1')
    expect(tasks[0].title).toBe('Seed')
    expect(tasks[0].status).toBe('todo')
    expect(tasks[0].priority).toBe('low')
  })

  it('search: GET /search with the cross-project query', async () => {
    const result = {
      contentType: 'task', resourceId: mockApiTask.taskKey, projectId: MOCK_PROJECT_ID,
      projectIdentifier: 'ENG', projectName: 'Engineering', title: mockApiTask.title,
      contentFormat: null, excerpt: 'login failure'
    }
    vi.mocked(api.get).mockResolvedValue(mockApiResponse([result]))
    const tasks = await searchApi.search('login failure')
    expect(api.get).toHaveBeenCalledWith('/search', {
      params: { query: 'login failure' },
      timeout: 10000
    })
    expect(tasks).toEqual([result])
  })

  it('create: POST /tasks', async () => {
    const created = { ...mockApiTask, taskKey: 'ENG-2', title: 'Test Create' }
    vi.mocked(api.post).mockResolvedValue(mockApiResponse({
      task: created,
      autoCompletedAncestors: []
    }))

    const result = await taskApi.create({
      projectId: MOCK_PROJECT_ID,
      title: 'Test Create',
      status: 'todo',
      priority: 'low'
    })

    expect(api.post).toHaveBeenCalledWith('/tasks', {
      projectId: MOCK_PROJECT_ID,
      title: 'Test Create',
      status: 'todo',
      priority: 'low'
    })
    expect(result.task.id).toBe('ENG-2')
    expect(result.task.title).toBe('Test Create')
  })

  it('update: PUT /tasks/ENG-1', async () => {
    const updated = { ...mockApiTask, title: 'New Title', priority: 'high' }
    vi.mocked(api.put).mockResolvedValue(mockApiResponse({
      task: updated,
      autoCompletedAncestors: []
    }))

    const result = await taskApi.update('ENG-1', {
      title: 'New Title',
      priority: 'high'
    })

    expect(api.put).toHaveBeenCalledWith('/tasks/ENG-1', {
      title: 'New Title',
      priority: 'high'
    })
    expect(result.task.title).toBe('New Title')
    expect(result.task.priority).toBe('high')
  })

  it('transition: PUT /tasks/ENG-1 with status', async () => {
    const transitioned = { ...mockApiTask, status: 'done' }
    vi.mocked(api.put).mockResolvedValue(mockApiResponse({
      task: transitioned,
      autoCompletedAncestors: []
    }))

    const result = await taskApi.update('ENG-1', { status: 'done' })

    expect(api.put).toHaveBeenCalledWith('/tasks/ENG-1', { status: 'done' })
    expect(result.task.status).toBe('done')
  })

  it('maps explicit auto-completed ancestor state from a mutation response', async () => {
    vi.mocked(api.put).mockResolvedValue(mockApiResponse({
      task: { ...mockApiTask, taskKey: 'ENG-2', status: 'done' },
      autoCompletedAncestors: [{
        id: 1,
        taskKey: 'ENG-1',
        status: 'done',
        progressPercent: 100,
        completedAt: '2026-07-28T12:00:00',
        updatedAt: '2026-07-28T12:00:00'
      }]
    }))

    const result = await taskApi.update('ENG-2', { status: 'done' })

    expect(result.autoCompletedAncestors).toEqual([
      expect.objectContaining({ id: 'ENG-1', numericId: 1, status: 'done', progressPercent: 100 })
    ])
  })

  it('maps favorited field from task payload', async () => {
    vi.mocked(api.get).mockResolvedValue(mockApiResponse([{ ...mockApiTask, favorited: true }]))

    const tasks = await taskApi.list({ scope: 'all', projectIds: [MOCK_PROJECT_ID] })

    expect(tasks[0].favorited).toBe(true)
  })

  it('listFavorites: GET /tasks/favorites', async () => {
    vi.mocked(api.get).mockResolvedValue(mockApiResponse([{ ...mockApiTask, favorited: true }]))

    const tasks = await taskApi.listFavorites()

    expect(api.get).toHaveBeenCalledWith('/tasks/favorites')
    expect(tasks[0]).toMatchObject({
      id: 'ENG-1',
      title: 'Seed',
      favorited: true
    })
  })

  it('addFavorite: POST /tasks/ENG-1/favorite', async () => {
    vi.mocked(api.post).mockResolvedValue(mockApiResponse({ ...mockApiTask, favorited: true }))

    const task = await taskApi.addFavorite('ENG-1')

    expect(api.post).toHaveBeenCalledWith('/tasks/ENG-1/favorite')
    expect(task.favorited).toBe(true)
  })

  it('removeFavorite: DELETE /tasks/ENG-1/favorite', async () => {
    vi.mocked(api.delete).mockResolvedValue(mockApiResponse({ ...mockApiTask, favorited: false }))

    const task = await taskApi.removeFavorite('ENG-1')

    expect(api.delete).toHaveBeenCalledWith('/tasks/ENG-1/favorite')
    expect(task.favorited).toBe(false)
  })
})
