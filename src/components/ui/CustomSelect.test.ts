import { createApp, defineComponent, h, nextTick } from 'vue'
import { describe, expect, it, vi } from 'vitest'
import { i18n } from '../../i18n'
import CustomSelect from './CustomSelect.vue'
import TaskStatusIcon from '../TaskStatusIcon.vue'
import type { Status } from '../../types/domain'

describe('CustomSelect', () => {
  it('closes the open menu on Escape, restores focus and leaves a second Escape to the parent', async () => {
    const host = document.createElement('div')
    document.body.appendChild(host)
    const app = createApp(CustomSelect, {
      modelValue: 'todo',
      options: [{ value: 'todo', label: '待处理' }, { value: 'done', label: '已完成' }]
    })
    const parentKeydown = vi.fn()
    document.addEventListener('keydown', parentKeydown)
    app.use(i18n)
    app.mount(host)

    try {
      const trigger = host.querySelector<HTMLButtonElement>('.custom-select-trigger')!
      trigger.click()
      await nextTick()
      const menu = document.querySelector<HTMLElement>('.custom-select-list')!
      menu.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }))
      await nextTick()

      expect(trigger.getAttribute('aria-expanded')).toBe('false')
      expect(document.activeElement).toBe(trigger)
      expect(parentKeydown).not.toHaveBeenCalled()

      trigger.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }))
      expect(parentKeydown).toHaveBeenCalledOnce()
    } finally {
      document.removeEventListener('keydown', parentKeydown)
      app.unmount()
      host.remove()
    }
  })

  it('uses a supplied icon for the selected value and each option', async () => {
    const host = document.createElement('div')
    document.body.appendChild(host)
    const app = createApp(defineComponent({
      render: () => h(CustomSelect, {
        modelValue: 'in_progress',
        options: [{ value: 'in_progress', label: '进行中' }, { value: 'in_review', label: '审核中' }]
      }, {
        icon: ({ option, size }: { option: { value: Status }; size: number }) =>
          h(TaskStatusIcon, { status: option.value, size })
      })
    }))
    app.use(i18n)
    app.mount(host)

    try {
      expect(host.querySelector('.trigger-icon .task-status-icon--in_progress')).not.toBeNull()
      host.querySelector<HTMLButtonElement>('.custom-select-trigger')!.click()
      await nextTick()
      expect(document.querySelector('.custom-select-option .task-status-icon--in_progress')).not.toBeNull()
      expect(document.querySelector('.custom-select-option .task-status-icon--in_review')).not.toBeNull()
    } finally {
      app.unmount()
      host.remove()
    }
  })
})
