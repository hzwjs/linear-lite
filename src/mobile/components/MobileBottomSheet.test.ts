import { createApp, defineComponent, h, nextTick, ref } from 'vue'
import { afterEach, describe, expect, it, vi } from 'vitest'
import MobileBottomSheet from './MobileBottomSheet.vue'

describe('mobile bottom sheet', () => {
  afterEach(() => { document.body.innerHTML = '' })

  it('closes on Escape and returns focus without forwarding Escape', async () => {
    const open = ref(false)
    const host = document.createElement('div')
    document.body.appendChild(host)
    const app = createApp(defineComponent({
      setup() {
        return () => h('div', { class: 'mobile-app' }, [
          h('button', { onClick: () => { open.value = true } }, '打开'),
          h(MobileBottomSheet, {
            modelValue: open.value,
            title: '筛选任务',
            'onUpdate:modelValue': (value: boolean) => { open.value = value }
          })
        ])
      }
    }))
    app.mount(host)
    const trigger = host.querySelector<HTMLButtonElement>('button')!
    trigger.focus()
    trigger.click()
    await nextTick()
    await nextTick()
    const laterListener = vi.fn()
    document.addEventListener('keydown', laterListener)

    expect(document.activeElement?.getAttribute('aria-label')).toBe('关闭')
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))
    await nextTick()

    expect(open.value).toBe(false)
    expect(document.activeElement).toBe(trigger)
    expect(laterListener).not.toHaveBeenCalled()
    document.removeEventListener('keydown', laterListener)
    app.unmount()
  })
})
