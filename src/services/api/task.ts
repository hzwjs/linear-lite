import { api, unwrap } from './index'
import type { ApiResponse } from './types'
import type { Task } from '../../types/domain'
import { parseDateInputValue } from '../../utils/taskDate'
import type {
  ApiTask,
  ApiTaskMutationResponse,
  ApiTaskStateChange,
  CreateTaskRequest,
  TaskImportRequest,
  TaskImportResponse,
  UpdateTaskRequest
} from './types'

export interface TaskAncestorStateChange {
  numericId: number
  id: string
  status: Task['status']
  progressPercent: number
  completedAt: number
  updatedAt: number
}

export interface TaskListQuery {
  scope: 'mine' | 'all'
  projectIds?: number[]
  topLevelOnly?: boolean
  parentId?: number
}

export interface TaskMoveResult {
  sourceProjectId: number
  targetProjectId: number
  descendantCount: number
  attachmentCount: number
  removedAssignees: string[]
  tasks: Array<{ id: number; oldTaskKey: string; newTaskKey: string; projectId: number }>
}

export interface TaskMutationResult {
  task: Task
  autoCompletedAncestors: TaskAncestorStateChange[]
}

function toTask(t: ApiTask): Task {
  return {
    id: t.taskKey,
    numericId: t.id,
    title: t.title,
    description: t.description ?? undefined,
    status: t.status as Task['status'],
    priority: t.priority as Task['priority'],
    projectId: t.projectId,
    projectKind: t.projectKind,
    projectName: t.projectName,
    projectIdentifier: t.projectIdentifier,
    parentTaskKey: t.parentTaskKey,
    creatorId: t.creatorId ?? undefined,
    assignees: t.assignees,
    dueDate: t.dueDate ? parseDateInputValue(t.dueDate) : undefined,
    plannedStartDate: t.plannedStartDate ? parseDateInputValue(t.plannedStartDate) : undefined,
    progressPercent: t.progressPercent != null ? t.progressPercent : 0,
    completedAt: t.completedAt ? new Date(t.completedAt).getTime() : undefined,
    createdAt: t.createdAt ? new Date(t.createdAt).getTime() : 0,
    updatedAt: t.updatedAt ? new Date(t.updatedAt).getTime() : 0,
    parentId: t.parentId != null ? String(t.parentId) : undefined,
    subIssueCount: t.subIssueCount,
    completedSubIssueCount: t.completedSubIssueCount,
    favorited: t.favorited ?? false,
    labels: t.labels?.map((l) => ({ id: l.id, name: l.name })) ?? undefined
  }
}

function asArray<T>(value: T[] | null | undefined): T[] {
  return Array.isArray(value) ? value : []
}

function toAncestorStateChange(change: ApiTaskStateChange): TaskAncestorStateChange {
  return {
    numericId: change.id,
    id: change.taskKey,
    status: change.status as Task['status'],
    progressPercent: change.progressPercent,
    completedAt: new Date(change.completedAt).getTime(),
    updatedAt: new Date(change.updatedAt).getTime()
  }
}

function toMutationResult(response: ApiTaskMutationResponse): TaskMutationResult {
  return {
    task: toTask(response.task),
    autoCompletedAncestors: response.autoCompletedAncestors.map(toAncestorStateChange)
  }
}

export const taskApi = {
  get(taskKey: string): Promise<Task> {
    return api
      .get<ApiResponse<ApiTask>>(`/tasks/${taskKey}`)
      .then((res) => toTask(unwrap(res)))
  },

  list({ scope, projectIds, parentId, topLevelOnly }: TaskListQuery): Promise<Task[]> {
    const query: Record<string, unknown> = { scope }
    if (projectIds?.length) query.projectIds = projectIds.join(',')
    if (topLevelOnly != null) query.topLevelOnly = topLevelOnly
    if (parentId != null) query.parentId = parentId
    return api
      .get<ApiResponse<ApiTask[]>>('/tasks', { params: query })
      .then((res) => asArray(unwrap(res)).map(toTask))
  },

  previewMove(taskKey: string, targetProjectId: number): Promise<TaskMoveResult> {
    return api.post<ApiResponse<TaskMoveResult>>(`/tasks/${taskKey}/move-project/preview`, { targetProjectId }).then(unwrap)
  },

  move(taskKey: string, targetProjectId: number): Promise<TaskMoveResult> {
    return api.post<ApiResponse<TaskMoveResult>>(`/tasks/${taskKey}/move-project`, { targetProjectId }).then(unwrap)
  },

  create(body: CreateTaskRequest): Promise<TaskMutationResult> {
    return api
      .post<ApiResponse<ApiTaskMutationResponse>>('/tasks', body)
      .then((res) => toMutationResult(unwrap(res)))
  },

  import(body: TaskImportRequest): Promise<TaskImportResponse> {
    return api
      .post<ApiResponse<TaskImportResponse>>('/tasks/import', body)
      .then((res) => unwrap(res))
  },

  update(taskKey: string, body: UpdateTaskRequest): Promise<TaskMutationResult> {
    return api
      .put<ApiResponse<ApiTaskMutationResponse>>(`/tasks/${taskKey}`, body)
      .then((res) => toMutationResult(unwrap(res)))
  },

  listFavorites(): Promise<Task[]> {
    return api
      .get<ApiResponse<ApiTask[]>>('/tasks/favorites')
      .then((res) => asArray(unwrap(res)).map(toTask))
  },

  addFavorite(taskKey: string): Promise<Task> {
    return api
      .post<ApiResponse<ApiTask>>(`/tasks/${taskKey}/favorite`)
      .then((res) => toTask(unwrap(res)))
  },

  removeFavorite(taskKey: string): Promise<Task> {
    return api
      .delete<ApiResponse<ApiTask>>(`/tasks/${taskKey}/favorite`)
      .then((res) => toTask(unwrap(res)))
  }
}
