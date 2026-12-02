import { createApp, nextTick } from 'vue'
import { describe, expect, it, vi } from 'vitest'
import { i18n } from '../i18n'
import ProjectSettingsModal from './ProjectSettingsModal.vue'

const mocks = vi.hoisted(() => ({
  getEmailSettings: vi.fn().mockResolvedValue([{ scenarioKey: 'daily_summary', enabled: true }]),
  listGitLabRepositories: vi.fn().mockResolvedValue([]),
  listGitHubRepositories: vi.fn().mockResolvedValue([]),
}))

vi.mock('../store/projectStore', () => ({ useProjectStore: () => ({}) }))
vi.mock('../store/authStore', () => ({ useAuthStore: () => ({ currentUser: { id: 9 } }) }))
vi.mock('../store/taskStore', () => ({ useTaskStore: () => ({}) }))
vi.mock('../store/overlayStore', () => ({ useOverlayStore: () => ({ push: vi.fn(), remove: vi.fn() }) }))
vi.mock('../services/api/project', () => ({
  projectApi: mocks,
  gitlabWebhookUrl: () => '',
  githubWebhookUrl: () => '',
}))
vi.mock('./ProjectLocalExecutionSettings.vue', () => ({ default: { template: '<section id="settings-local-execution" />' } }))
vi.mock('./ProjectRemoteTerminalSettings.vue', () => ({ default: { template: '<section id="settings-remote-terminal" />' } }))

describe('ProjectSettingsModal initialization', () => {
  it('loads project identity and saved email settings when mounted open', async () => {
    const host = document.createElement('div')
    document.body.appendChild(host)
    const app = createApp(ProjectSettingsModal, {
      open: true,
      project: { id: 37, name: 'Linear-Lite', identifier: 'LINEAR-LITE', creatorId: 9 },
    })
    app.use(i18n).mount(host)
    try {
      await nextTick()
      await new Promise((resolve) => setTimeout(resolve, 0))
      expect.soft((host.querySelector('#project-settings-name') as HTMLInputElement).value).toBe('Linear-Lite')
      expect.soft((host.querySelector('#project-settings-identifier') as HTMLInputElement).value).toBe('LINEAR-LITE')
      expect.soft(mocks.getEmailSettings).toHaveBeenCalledWith(37)
      expect.soft((host.querySelector('[data-testid="project-settings-daily-summary"]') as HTMLInputElement).checked).toBe(true)
    } finally {
      app.unmount()
      host.remove()
    }
  })

  it('prevents email changes until the saved setting has loaded', async () => {
    let resolveSettings!: (value: { scenarioKey: string; enabled: boolean }[]) => void
    mocks.getEmailSettings.mockReturnValueOnce(new Promise((resolve) => { resolveSettings = resolve }))
    const host = document.createElement('div')
    document.body.appendChild(host)
    const app = createApp(ProjectSettingsModal, {
      open: true,
      project: { id: 37, name: 'Linear-Lite', identifier: 'LINEAR-LITE', creatorId: 9 },
    })
    app.use(i18n).mount(host)
    try {
      await nextTick()
      const checkbox = host.querySelector('[data-testid="project-settings-daily-summary"]') as HTMLInputElement
      expect(checkbox.disabled).toBe(true)
      resolveSettings([{ scenarioKey: 'daily_summary', enabled: true }])
      await new Promise((resolve) => setTimeout(resolve, 0))
      expect(checkbox.checked).toBe(true)
      expect(checkbox.disabled).toBe(false)
    } finally {
      app.unmount()
      host.remove()
    }
  })
})
