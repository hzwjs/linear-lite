import { createApp, nextTick } from 'vue'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { Task } from '../../types/domain'
import MobileTaskRow from './MobileTaskRow.vue'

const taskBase: Task = {
  id: 'ENG-1',
  title: 'Test task',
  status: 'todo',
  priority: 'medium',
  createdAt: 0,
  updatedAt: 0,
  assigneeKey: 'external:1',
  assigneeName: null
}

afterEach(() => {
  vi.useRealTimers()
  document.body.innerHTML = ''
})

describe('MobileTaskRow assignee display', () => {
  it('uses the key for avatar presence and does not label an unresolved owner as unassigned', async () => {
    const host = document.createElement('div')
    document.body.appendChild(host)
    const app = createApp(MobileTaskRow, { task: taskBase })
    app.mount(host)
    await nextTick()

    expect(host.querySelector('.mobile-avatar--small')).not.toBeNull()
    expect(host.querySelector('.mobile-avatar--small')?.getAttribute('aria-label')).toBe('负责人：')
    app.unmount()
  })

  it('shows the unassigned label and no avatar when the key is null', async () => {
    const host = document.createElement('div')
    document.body.appendChild(host)
    const app = createApp(MobileTaskRow, { task: { ...taskBase, assigneeKey: null } })
    app.mount(host)
    await nextTick()

    expect(host.querySelector('.mobile-avatar--small')).toBeNull()
    app.unmount()
  })

  it('keeps the task identifier and metadata together beneath the title', async () => {
    const host = document.createElement('div')
    document.body.appendChild(host)
    const app = createApp(MobileTaskRow, {
      task: { ...taskBase, id: 'COLLABORATION-PREVIEW-1001', dueDate: new Date('2026-11-20T12:00:00').getTime() }
    })
    app.mount(host)
    await nextTick()

    const metadata = host.querySelector('.mobile-task-meta')!
    expect(metadata.querySelector('.mobile-task-key')?.getAttribute('dir')).toBe('rtl')
    expect(metadata.querySelector('.mobile-task-key bdi')?.textContent).toBe('COLLABORATION-PREVIEW-1001')
    expect(metadata.querySelector('.mobile-avatar--small')).not.toBeNull()
    expect(metadata.querySelector('.mobile-priority-icon')).not.toBeNull()
    expect(metadata.querySelector('.mobile-task-due')).not.toBeNull()
    app.unmount()
  })

  it('opens the task and its actions through separate buttons', async () => {
    const host = document.createElement('div')
    document.body.appendChild(host)
    const onOpen = vi.fn()
    const onMore = vi.fn()
    const app = createApp(MobileTaskRow, { task: taskBase, onOpen, onMore })
    app.mount(host)

    host.querySelector<HTMLButtonElement>('.mobile-task-row-more')!.click()
    expect(onMore).toHaveBeenCalledWith(taskBase)
    expect(onOpen).not.toHaveBeenCalled()

    host.querySelector<HTMLButtonElement>('.mobile-task-row-main')!.click()
    expect(onOpen).toHaveBeenCalledWith(taskBase)
    app.unmount()
  })
})

describe('MobileTaskRow due-date tone', () => {
  it.each([
    ['todo', '2026-11-29T12:00:00', 'is-danger'],
    ['in_progress', '2026-11-30T12:00:00', 'is-attention'],
    ['todo', '2026-12-01T12:00:00', 'is-neutral'],
    ['done', '2026-11-29T12:00:00', 'is-neutral'],
    ['canceled', '2026-11-29T12:00:00', 'is-neutral'],
    ['duplicate', '2026-11-29T12:00:00', 'is-neutral']
  ] as const)('shows %s due on %s with %s', async (status, date, tone) => {
    vi.useFakeTimers()
    vi.setSystemTime(new Date('2026-11-30T12:00:00'))
    const host = document.createElement('div')
    document.body.appendChild(host)
    const app = createApp(MobileTaskRow, {
      task: { ...taskBase, status, dueDate: new Date(date).getTime() }
    })
    app.mount(host)
    await nextTick()

    expect(host.querySelector('.mobile-task-due')?.classList.contains(tone)).toBe(true)
    app.unmount()
  })
})
