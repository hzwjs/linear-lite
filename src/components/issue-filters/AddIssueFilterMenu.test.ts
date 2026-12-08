import { createPinia } from 'pinia'
import { createApp, nextTick } from 'vue'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { i18n } from '../../i18n'
import AddIssueFilterMenu from './AddIssueFilterMenu.vue'

describe('AddIssueFilterMenu', () => {
  let host: HTMLDivElement
  let app: ReturnType<typeof createApp>
  let mounted: boolean

  beforeEach(() => {
    vi.useFakeTimers()
    host = document.createElement('div')
    document.body.appendChild(host)
    app = createApp(AddIssueFilterMenu, { projectId: null, assignees: [] })
    app.use(createPinia())
    app.use(i18n)
    app.mount(host)
    mounted = true
  })

  afterEach(() => {
    if (mounted) app.unmount()
    host.remove()
    vi.useRealTimers()
  })

  function row(index: number) {
    return host.querySelectorAll<HTMLLIElement>('.filter-menu-list > li')[index]!
  }

  function expanded(index: number) {
    return row(index).querySelector('button')!.getAttribute('aria-expanded') === 'true'
  }

  it('opens and closes on delay and cancels a pending open on leave', async () => {
    row(1).dispatchEvent(new MouseEvent('mouseenter'))
    await vi.advanceTimersByTimeAsync(159)
    expect(expanded(1)).toBe(false)
    row(1).dispatchEvent(new MouseEvent('mouseleave'))
    await vi.advanceTimersByTimeAsync(200)
    expect(expanded(1)).toBe(false)

    row(1).dispatchEvent(new MouseEvent('mouseenter'))
    await vi.advanceTimersByTimeAsync(160)
    expect(expanded(1)).toBe(true)
    const submenu = document.querySelector<HTMLElement>('.filter-submenu')!
    submenu.dispatchEvent(new MouseEvent('mouseenter'))
    submenu.dispatchEvent(new MouseEvent('mouseleave'))
    await vi.advanceTimersByTimeAsync(199)
    expect(expanded(1)).toBe(true)
    await vi.advanceTimersByTimeAsync(1)
    expect(expanded(1)).toBe(false)
  })

  it.each(['left', 'right'])('keeps the submenu open while the pointer moves %s through its triangle', async (side) => {
    row(1).dispatchEvent(new MouseEvent('mouseenter'))
    await vi.advanceTimersByTimeAsync(160)
    const submenu = document.querySelector<HTMLElement>('.filter-submenu')!
    const edge = side === 'left' ? 200 : 400
    vi.spyOn(submenu, 'getBoundingClientRect').mockReturnValue({
      left: side === 'left' ? 20 : edge,
      right: side === 'left' ? edge : 580,
      top: 80,
      bottom: 220,
      width: 180,
      height: 140,
      x: side === 'left' ? 20 : edge,
      y: 80,
      toJSON: () => ({})
    })

    row(1).dispatchEvent(new MouseEvent('mouseleave', { clientX: 300, clientY: 120 }))
    row(2).dispatchEvent(new MouseEvent('mouseenter'))
    document.dispatchEvent(new MouseEvent('mousemove', { clientX: side === 'left' ? 250 : 350, clientY: 140 }))
    await vi.advanceTimersByTimeAsync(400)
    expect(expanded(1)).toBe(true)
    expect(expanded(2)).toBe(false)

    document.dispatchEvent(new MouseEvent('mousemove', { clientX: side === 'left' ? 250 : 350, clientY: 240 }))
    await vi.advanceTimersByTimeAsync(160)
    expect(expanded(2)).toBe(true)
  })

  it('opens from click or keyboard and restores focus on escape', async () => {
    const trigger = row(1).querySelector<HTMLButtonElement>('button')!
    trigger.click()
    await nextTick()
    expect(expanded(1)).toBe(true)
    const submenu = document.querySelector<HTMLElement>('.filter-submenu')!
    submenu.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))
    await nextTick()
    expect(expanded(1)).toBe(false)
    expect(document.activeElement).toBe(trigger)

    trigger.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true }))
    await nextTick()
    expect(expanded(1)).toBe(true)
    document.querySelector<HTMLElement>('.filter-submenu')!.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowLeft', bubbles: true }))
    await nextTick()
    expect(expanded(1)).toBe(false)
  })

  it('removes pointer tracking and timers when unmounted', async () => {
    row(1).dispatchEvent(new MouseEvent('mouseenter'))
    await vi.advanceTimersByTimeAsync(160)
    const submenu = document.querySelector<HTMLElement>('.filter-submenu')!
    vi.spyOn(submenu, 'getBoundingClientRect').mockReturnValue({
      left: 20, right: 200, top: 80, bottom: 220, width: 180, height: 140,
      x: 20, y: 80, toJSON: () => ({})
    })
    row(1).dispatchEvent(new MouseEvent('mouseleave', { clientX: 300, clientY: 120 }))
    const removeListener = vi.spyOn(document, 'removeEventListener')
    app.unmount()
    mounted = false
    expect(removeListener).toHaveBeenCalledWith('mousemove', expect.any(Function))
    expect(vi.getTimerCount()).toBe(0)
    removeListener.mockRestore()
  })

  it('renders assignee search clear button, divider, initials, and empty state', async () => {
    app.unmount()
    app = createApp(AddIssueFilterMenu, {
      projectId: null,
      assignees: [
        { key: 'user:1', name: '黄志文', principalType: 'human' },
        { key: 'external:1', name: '外部成员', principalType: 'external' }
      ]
    })
    app.use(createPinia())
    app.use(i18n)
    app.mount(host)
    await nextTick()

    row(3).querySelector<HTMLButtonElement>('button')!.click()
    await nextTick()

    const submenu = document.querySelector<HTMLElement>('.filter-submenu--assignee-panel')!
    expect(submenu).not.toBeNull()
    expect(submenu.querySelector('.filter-assignee-avatar--placeholder')).not.toBeNull()
    expect(submenu.querySelector('.filter-assignee-divider')).not.toBeNull()
    const avatars = [...submenu.querySelectorAll('.filter-assignee-avatar.fallback')].map((el) => el.textContent?.trim())
    expect(avatars).toContain('志文')

    const input = submenu.querySelector<HTMLInputElement>('.filter-assignee-search-input')!
    input.value = '不存在的人'
    input.dispatchEvent(new Event('input', { bubbles: true }))
    await nextTick()

    expect(submenu.querySelector('.filter-assignee-divider')).toBeNull()
    expect(submenu.querySelector('.filter-submenu-empty')).not.toBeNull()

    submenu.querySelector<HTMLButtonElement>('.filter-assignee-search-clear')!.click()
    await nextTick()

    expect(input.value).toBe('')
    expect(submenu.querySelector('.filter-submenu-empty')).toBeNull()
    expect(submenu.querySelectorAll('.filter-assignee-row')).toHaveLength(3)
  })
})
