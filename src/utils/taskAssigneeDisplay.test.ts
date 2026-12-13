import { describe, expect, it } from 'vitest'
import { assigneeDisplayLabel } from './taskAssigneeDisplay'

describe('taskAssigneeDisplay', () => {
  it('displays the names of internal and external assignees in response order', () => {
    const task = { assignees: [
      { key: 'external:3', name: '外部负责人' },
      { key: 'user:1', name: 'Alice' }
    ] }
    expect(assigneeDisplayLabel(task, '—')).toBe('外部负责人, Alice')
  })

  it('uses the provided unassigned label when the collection is empty', () => {
    expect(assigneeDisplayLabel({ assignees: [] }, '未分配')).toBe('未分配')
  })
})
