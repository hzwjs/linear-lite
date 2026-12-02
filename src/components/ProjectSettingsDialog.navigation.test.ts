import { createApp, defineComponent, h, nextTick, ref } from 'vue'
import { describe, expect, it, vi } from 'vitest'
import { i18n } from '../i18n'
import ProjectSettingsDialog from './ProjectSettingsDialog.vue'

vi.mock('./ProjectLocalExecutionSettings.vue', async () => {
  const { defineComponent, h, ref } = await import('vue')
  return { default: defineComponent({ setup() { const value = ref(''); return () => h('section', { id: 'settings-local-execution' }, [h('input', { value: value.value, onInput: (event: Event) => { value.value = (event.target as HTMLInputElement).value } })]) } }) }
})
vi.mock('./ProjectRemoteTerminalSettings.vue', async () => {
  const { defineComponent, h } = await import('vue')
  return { default: defineComponent({ setup: () => () => h('div', { id: 'settings-remote-terminal' }) }) }
})

describe('project settings navigation', () => {
  it('preserves inputs across sections and hides owner actions for other members', async () => {
    const host = document.createElement('div')
    document.body.appendChild(host)
    const app = createApp(defineComponent({
      setup() {
        const name = ref('EasyGo')
        return () => h(ProjectSettingsDialog, {
          open: true, projectId: 1, name: name.value, identifier: 'EASYGO', inviteEmail: '', error: '', inviteMessage: '', saveMessage: '',
          isSubmitting: false, isInviting: false, canDelete: false, dailySummaryEnabled: false, isEmailSaving: false,
          gitlabRepositories: [], gitlabRepositoryUrl: '', gitlabWebhookToken: '', isGitLabLoading: false,
          githubRepositories: [], githubRepositoryUrl: '', githubWebhookSecret: '', isGitHubLoading: false,
          'onUpdate:name': (value: string) => { name.value = value },
        })
      },
    }))
    app.use(i18n).mount(host)
    const page = host.querySelector('.settings-page') as HTMLElement
    page.scrollTo = vi.fn()
    try {
      const name = host.querySelector('#project-settings-name') as HTMLInputElement
      name.value = 'Changed project'
      name.dispatchEvent(new Event('input'))
      ;(host.querySelector('a[href="#settings-local-execution"]') as HTMLAnchorElement).click()
      await nextTick()
      const local = host.querySelector('#settings-local-execution input') as HTMLInputElement
      local.value = '/draft/path'
      local.dispatchEvent(new Event('input'))
      ;(host.querySelector('a[href="#settings-general"]') as HTMLAnchorElement).click()
      await nextTick()
      expect(name.value).toBe('Changed project')
      expect((host.querySelector('#settings-local-execution') as HTMLElement).style.display).toBe('none')
      expect(host.querySelector('a[href="#settings-danger"]')).toBeNull()
      ;(host.querySelector('a[href="#settings-local-execution"]') as HTMLAnchorElement).click()
      await nextTick()
      expect(local.value).toBe('/draft/path')
      expect((host.querySelector('#settings-general') as HTMLElement).style.display).toBe('none')
      expect(host.querySelector('a[href="#settings-local-execution"]')?.getAttribute('aria-current')).toBe('location')
    } finally {
      app.unmount()
      host.remove()
    }
  })
})
