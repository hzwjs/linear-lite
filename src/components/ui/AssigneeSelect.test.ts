import { createApp, defineComponent, h, nextTick, ref } from 'vue'
import { afterEach, describe, expect, it } from 'vitest'
import { createI18n } from 'vue-i18n'
import type { AssigneeOption, Task } from '../../types/domain'
import AssigneeSelect from './AssigneeSelect.vue'

const assignees: AssigneeOption[] = [
  { key: 'user:1', name: '李明', principalType: 'human' },
  { key: 'user:2', name: '黄志文', principalType: 'human' },
  { key: 'external:1', name: '李明', principalType: 'external' }
]

async function mountSelect(
  initialSelection: Task['assignees'] = [],
  selectAssignees: AssigneeOption[] = assignees
) {
  const host = document.createElement('div')
  document.body.appendChild(host)
  const onUpdate = vi.fn()
  const modelValue = ref(initialSelection)
  const app = createApp(defineComponent({
    setup: () => () => h(AssigneeSelect, {
      modelValue: modelValue.value,
      assignees: selectAssignees,
      'onUpdate:modelValue': (value: Task['assignees']) => {
        modelValue.value = value
        onUpdate(value)
      }
    })
  }))
  app.use(createI18n({
    legacy: false,
    locale: 'zh-CN',
    messages: {
      'zh-CN': {
        common: { assignee: '负责人', unassigned: '未分配' },
        assigneeSelect: { searchPlaceholder: '搜索负责人…', noResults: '没有匹配的成员', external: '外部', clearSearch: '清除搜索' }
      }
    }
  }))
  app.mount(host)
  await nextTick()
  return { host, app, onUpdate }
}

afterEach(() => {
  document.body.innerHTML = ''
})

describe('AssigneeSelect', () => {
  it('does not mount the member search panel until opened and releases it on close', async () => {
    const view = await mountSelect()
    const trigger = view.host.querySelector<HTMLButtonElement>('.assignee-trigger')!
    expect(document.querySelector('.assignee-popover')).toBeNull()

    trigger.click()
    await nextTick()
    expect(document.querySelector('.assignee-popover')).not.toBeNull()
    expect(document.activeElement).toBe(document.querySelector('.assignee-search-input'))

    document.querySelector<HTMLInputElement>('.assignee-search-input')!.dispatchEvent(
      new KeyboardEvent('keydown', { key: 'Escape', bubbles: true })
    )
    await nextTick()
    expect(document.querySelector('.assignee-popover')).toBeNull()
    expect(document.activeElement).toBe(trigger)
    view.app.unmount()
  })

  it('opens with focused search and filters the member list', async () => {
    const view = await mountSelect()
    view.host.querySelector<HTMLButtonElement>('.assignee-trigger')!.click()
    await nextTick()

    const search = document.querySelector<HTMLInputElement>('.assignee-search-input')!
    expect(document.activeElement).toBe(search)
    search.value = '黄'
    search.dispatchEvent(new Event('input', { bubbles: true }))
    await nextTick()

    const labels = [...document.querySelectorAll('.assignee-option-label')].map((node) => node.textContent)
    expect(labels).toEqual(['黄志文'])
    view.app.unmount()
  })

  it('selects by keyboard and keeps search focused for the next selection', async () => {
    const view = await mountSelect()
    const trigger = view.host.querySelector<HTMLButtonElement>('.assignee-trigger')!
    trigger.click()
    await nextTick()

    const search = document.querySelector<HTMLInputElement>('.assignee-search-input')!
    search.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowDown', bubbles: true }))
    search.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }))
    await nextTick()

    expect(view.onUpdate).toHaveBeenCalledWith([{ key: 'user:1', name: '李明' }])
    expect(document.activeElement).toBe(search)
    expect(document.querySelector('[role="listbox"]')?.getAttribute('aria-multiselectable')).toBe('true')
    view.app.unmount()
  })

  it('toggles each person and clears the full selection without closing the picker', async () => {
    const view = await mountSelect([{ key: 'user:2', name: '黄志文' }])
    view.host.querySelector<HTMLButtonElement>('.assignee-trigger')!.click()
    await nextTick()

    const choices = () => [...document.querySelectorAll<HTMLButtonElement>('.assignee-option')]
    choices()[3]!.click()
    await nextTick()
    expect(view.onUpdate).toHaveBeenLastCalledWith([
      { key: 'user:2', name: '黄志文' }, { key: 'external:1', name: '李明' }
    ])
    expect(view.host.querySelector('.assignee-trigger-label')?.textContent).toBe('黄志文, 李明')
    choices()[2]!.click()
    await nextTick()
    expect(view.onUpdate).toHaveBeenLastCalledWith([{ key: 'external:1', name: '李明' }])
    choices()[0]!.click()
    await nextTick()
    expect(view.onUpdate).toHaveBeenLastCalledWith([])
    expect(view.host.querySelector('.assignee-trigger-label')?.textContent).toBe('未分配')
    view.app.unmount()
  })

  it('separates an external person with the same name from a system user', async () => {
    const view = await mountSelect([], [
      ...assignees,
      { key: 'user:3', name: 'Pi', principalType: 'agent' }
    ])
    view.host.querySelector<HTMLButtonElement>('.assignee-trigger')!.click()
    await nextTick()

    const labels = [...document.querySelectorAll('.assignee-option-label')].map((node) => node.textContent)
    expect(labels).toEqual(['未分配', '李明', '黄志文', '李明'])
    const externalBadge = document.querySelector('.assignee-option-type')
    expect(externalBadge?.textContent).toBe('外部')
    view.app.unmount()
  })

  it('shows and lets users remove an assigned external person absent from the directory', async () => {
    const view = await mountSelect([{ key: 'external:1', name: '导入负责人' }], [])
    expect(view.host.querySelector('.assignee-trigger-label')?.textContent).toBe('导入负责人')
    view.host.querySelector<HTMLButtonElement>('.assignee-trigger')!.click()
    await nextTick()
    document.querySelector<HTMLButtonElement>('.assignee-option--selected')!.click()
    await nextTick()
    expect(view.onUpdate).toHaveBeenLastCalledWith([])
    view.app.unmount()
  })

  it('uses the task DTO name even when the project directory has a different name', async () => {
    const view = await mountSelect([{ key: 'external:1', name: 'DTO 负责人' }], [
      { key: 'external:1', name: '目录负责人' },
      { key: 'external:other', name: '其他负责人' }
    ])
    expect(view.host.querySelector('.assignee-trigger-label')?.textContent).toBe('DTO 负责人')
    view.app.unmount()
  })

  it('renders placeholder avatar for unassigned, initials for members, divider, and clear search action', async () => {
    const view = await mountSelect()
    view.host.querySelector<HTMLButtonElement>('.assignee-trigger')!.click()
    await nextTick()

    const options = [...document.querySelectorAll<HTMLButtonElement>('.assignee-option')]
    expect(options[0]!.querySelector('.assignee-avatar--placeholder')).not.toBeNull()
    expect(options[2]!.querySelector('.assignee-avatar')?.textContent?.trim()).toBe('志文')
    expect(document.querySelector('.assignee-divider')).not.toBeNull()

    const search = document.querySelector<HTMLInputElement>('.assignee-search-input')!
    search.value = '志文'
    search.dispatchEvent(new Event('input', { bubbles: true }))
    await nextTick()

    expect(document.querySelector('.assignee-divider')).toBeNull()
    const clearBtn = document.querySelector<HTMLButtonElement>('.assignee-search-clear')!
    expect(clearBtn).not.toBeNull()
    clearBtn.click()
    await nextTick()

    expect(search.value).toBe('')
    expect(document.querySelector('.assignee-search-clear')).toBeNull()
    expect(document.querySelectorAll('.assignee-option')).toHaveLength(4)
    expect(document.activeElement).toBe(search)
    view.app.unmount()
  })

})
