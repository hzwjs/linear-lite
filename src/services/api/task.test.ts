import { afterEach, describe, expect, it, vi } from 'vitest'
import { api } from './index'
import { taskApi } from './task'

describe('task API project scope and assignee mapping', () => {
  afterEach(() => vi.restoreAllMocks())

  it('sends a project intersection as one CSV filter and preserves the parent locator', async () => {
    const get = vi.spyOn(api, 'get').mockResolvedValue({
      data: { code: 200, data: [{ id: 12, taskKey: 'ENG-2', projectKind: 'STANDARD', projectName: 'Engineering',
        projectIdentifier: 'ENG', projectId: 2, parentId: 10, parentTaskKey: 'ENG-1', assignees: [] }] }
    } as never)
    const rows = await taskApi.list({ scope: 'mine', projectIds: [2, 7], topLevelOnly: false })
    expect(get).toHaveBeenCalledWith('/tasks', { params: { scope: 'mine', projectIds: '2,7', topLevelOnly: false } })
    expect(rows[0]).toMatchObject({ id: 'ENG-2', projectId: 2, projectKind: 'STANDARD', projectName: 'Engineering',
      projectIdentifier: 'ENG', parentId: '10', parentTaskKey: 'ENG-1' })
    await taskApi.list({ scope: 'all', projectIds: [] })
    expect(get).toHaveBeenLastCalledWith('/tasks', { params: { scope: 'all' } })
    await taskApi.list({ scope: 'all', projectIds: [7], parentId: 10 })
    expect(get).toHaveBeenLastCalledWith('/tasks', { params: { scope: 'all', projectIds: '7', parentId: 10 } })
  })

  it('previews separately and accepts the final server-assigned task key', async () => {
    const post = vi.spyOn(api, 'post')
      .mockResolvedValueOnce({ data: { code: 200, data: { tasks: [{ newTaskKey: 'T-2' }] } } } as never)
      .mockResolvedValueOnce({ data: { code: 200, data: { tasks: [{ newTaskKey: 'T-3' }] } } } as never)
    expect((await taskApi.previewMove('ENG-1', 3)).tasks[0]?.newTaskKey).toBe('T-2')
    expect(post).toHaveBeenNthCalledWith(1, '/tasks/ENG-1/move-project/preview', { targetProjectId: 3 })
    expect((await taskApi.move('ENG-1', 3)).tasks[0]?.newTaskKey).toBe('T-3')
    expect(post).toHaveBeenNthCalledWith(2, '/tasks/ENG-1/move-project', { targetProjectId: 3 })
  })

  it('preserves all assignees from the service response', async () => {
    vi.spyOn(api, 'get').mockResolvedValue({
      data: {
        code: 200,
        data: {
          id: 1,
          taskKey: 'ENG-1',
          title: 'Task',
          status: 'todo',
          priority: 'medium',
          projectId: 2,
          assignees: [{ key: 'user:1', name: 'User 1' }, { key: 'user:2', name: 'User 2' }],
          createdAt: '2026-10-25T00:00:00',
          updatedAt: '2026-10-25T00:00:00'
        }
      }
    } as never)

    await expect(taskApi.get('ENG-1')).resolves.toMatchObject({
      assignees: [{ key: 'user:1', name: 'User 1' }, { key: 'user:2', name: 'User 2' }]
    })
  })
})
