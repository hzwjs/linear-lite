import type { Task } from '../types/domain'

export function assigneeDisplayLabel(task: Pick<Task, 'assignees'>, unassignedLabel: string): string {
  return task.assignees.length === 0 ? unassignedLabel : task.assignees.map(({ name }) => name).join(', ')
}
