import type { Task, Status } from '../types/domain'
import { taskApi } from './api/task'

/**
 * 任务请求层：委托 taskApi，供需要 projectId 的调用方使用。
 * 看板数据由 taskStore 按 activeProjectId 拉取，不直接使用此 service。
 */
export const taskService = {
  async listTasks(projectId: number): Promise<Task[]> {
    return taskApi.list({ scope: 'all', projectIds: [projectId] })
  },

  async getTask(projectId: number, taskKey: string): Promise<Task> {
    const task = await taskApi.get(taskKey)
    if (task.projectId !== projectId) throw new Error('Task not found')
    return task
  },

  async createTask(
    data: Omit<Task, 'id' | 'createdAt' | 'updatedAt'> & { projectId: number }
  ): Promise<Task> {
    const mutation = await taskApi.create({
      projectId: data.projectId,
      title: data.title,
      description: data.description,
      status: data.status,
      priority: data.priority,
      assigneeKeys: data.assignees.map((assignee) => assignee.key)
    })
    return mutation.task
  },

  async updateTask(
    id: string,
    updates: Partial<Omit<Task, 'id' | 'createdAt' | 'updatedAt'>>
  ): Promise<Task> {
    const mutation = await taskApi.update(id, {
      title: updates.title,
      description: updates.description,
      status: updates.status,
      priority: updates.priority,
      assigneeKeys: updates.assignees?.map((assignee) => assignee.key)
    })
    return mutation.task
  },

  async transitionTask(id: string, newStatus: Status): Promise<Task> {
    const mutation = await taskApi.update(id, { status: newStatus })
    return mutation.task
  }
}
