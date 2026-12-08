import { createApp, defineComponent, h, nextTick, ref } from 'vue'
import { expect, it, vi } from 'vitest'
import TaskTitleField from './TaskTitleField.vue'

it('keeps wrapped titles single-line in the model and leaves IME confirmation in the field', async () => {
  const title = ref('任务标题')
  const onEnter = vi.fn()
  const host = document.createElement('div')
  document.body.appendChild(host)
  const app = createApp(defineComponent(() => () => h(TaskTitleField, {
    modelValue: title.value,
    'onUpdate:modelValue': (value: string) => { title.value = value },
    inputClass: 'task-title-test-input',
    placeholder: '任务标题',
    onEnter
  })))
  app.mount(host)

  try {
    const field = host.querySelector<HTMLTextAreaElement>('textarea')!
    field.value = '第一段\n第二段'
    field.setSelectionRange(4, 4)
    field.dispatchEvent(new Event('input', { bubbles: true }))
    await nextTick()

    expect(title.value).toBe('第一段第二段')
    expect(field.value).toBe(title.value)
    expect(field.selectionStart).toBe(3)
    expect(host.querySelector('.task-title-field')?.getAttribute('data-title')).toBe(title.value)

    const composingEnter = new KeyboardEvent('keydown', { key: 'Enter', isComposing: true, cancelable: true })
    field.dispatchEvent(composingEnter)
    expect(onEnter).not.toHaveBeenCalled()
    expect(composingEnter.defaultPrevented).toBe(false)

    const enter = new KeyboardEvent('keydown', { key: 'Enter', cancelable: true })
    field.dispatchEvent(enter)
    expect(onEnter).toHaveBeenCalledOnce()
    expect(enter.defaultPrevented).toBe(true)
  } finally {
    app.unmount()
    host.remove()
  }
})
