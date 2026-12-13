import { createApp } from 'vue'
import { describe, expect, it } from 'vitest'
import { i18n } from '../../i18n'
import TaskSnapshotList from './TaskSnapshotList.vue'

describe('TaskSnapshotList', () => {
  it('shows the shared task status symbol with its label', () => {
    const host = document.createElement('div')
    document.body.appendChild(host)
    i18n.global.locale.value = 'zh-CN'
    const app = createApp(TaskSnapshotList, {
      data: {
        items: [{
          taskKey: 'TASK-1',
          title: 'Task',
          status: 'done',
          priority: 'medium',
          assignees: [{ key: 'user:1', name: 'Alice' }, { key: 'external:2', name: 'Bob' }],
          createdAt: '2026-11-26',
          completedAt: '2026-11-26',
          dueDate: null
        }],
        total: 1,
        page: 1,
        pageSize: 10
      },
      from: '2026-11-26',
      to: '2026-11-26',
      metric: 'completed',
      loading: false
    })
    app.use(i18n)
    app.component('RouterLink', { template: '<a><slot /></a>' })
    app.mount(host)
    try {
      const status = host.querySelector('.status-label')
      expect(status?.querySelector('.task-status-icon--done')).not.toBeNull()
      expect(status?.textContent).toContain('已完成')
      expect(host.querySelector('tbody tr')?.textContent).toContain('Alice, Bob')
    } finally {
      app.unmount()
      host.remove()
    }
  })
})
