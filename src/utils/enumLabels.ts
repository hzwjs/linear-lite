import type { Priority, Status } from '../types/domain'
import type { TaskDueTone } from './taskDueState'
import { translate } from './i18n'

export function getStatusLabel(value: Status | string): string {
  return translate(`status.${value}`, undefined, value)
}

export function getPriorityLabel(value: Priority | string): string {
  return translate(`priority.${value}`, undefined, value)
}

export function getTaskDueHint(tone: TaskDueTone, dayCount: number): string {
  if (tone === 'attention') return translate('taskEditor.dueToday')
  if (tone === 'danger') return translate('taskEditor.dueOverdueDays', { count: dayCount })
  return ''
}
