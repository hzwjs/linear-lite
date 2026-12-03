<script setup lang="ts">
import { computed, onUnmounted, ref, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import { githubWebhookUrl, gitlabWebhookUrl, type GitHubRepository, type GitLabRepository } from '../services/api/project'
import { copyTextToClipboard } from '../utils/clipboard'
import ProjectLocalExecutionSettings from './ProjectLocalExecutionSettings.vue'
import ProjectRemoteTerminalSettings from './ProjectRemoteTerminalSettings.vue'
import {
  ArrowLeft,
  Bell,
  Check,
  Copy,
  Download,
  FileSpreadsheet,
  FolderKanban,
  Github,
  Gitlab,
  Info,
  LoaderCircle,
  MonitorCog,
  ServerCog,
  Trash2,
  Users
} from 'lucide-vue-next'

const props = defineProps<{
  open: boolean
  projectId: number
  name: string
  identifier: string
  inviteEmail: string
  error: string
  inviteMessage: string
  saveMessage: string
  isSubmitting: boolean
  isInviting: boolean
  canDelete: boolean
  dailySummaryEnabled: boolean
  isEmailSaving: boolean
  gitlabRepositories: GitLabRepository[]
  gitlabRepositoryUrl: string
  gitlabWebhookToken: string
  isGitLabLoading: boolean
  githubRepositories: GitHubRepository[]
  githubRepositoryUrl: string
  githubWebhookSecret: string
  isGitHubLoading: boolean
}>()

const emit = defineEmits<{
  close: []
  submit: []
  invite: []
  import: []
  delete: []
  'update:name': [value: string]
  'update:identifier': [value: string]
  'update:inviteEmail': [value: string]
  toggleDailySummary: [value: boolean]
  'update:gitlabRepositoryUrl': [value: string]
  addGitLabRepository: []
  resetGitLabWebhookToken: [repositoryId: number]
  deleteGitLabRepository: [repositoryId: number]
  'update:githubRepositoryUrl': [value: string]
  addGitHubRepository: []
  resetGitHubWebhookSecret: [repositoryId: number]
  deleteGitHubRepository: [repositoryId: number]
}>()

const { t } = useI18n()
const settingsPage = ref<HTMLElement | null>(null)
const settingsMain = ref<HTMLElement | null>(null)
const activeSection = ref('settings-general')
const copiedValue = ref<string | null>(null)
const copyState = ref<'idle' | 'success' | 'error'>('idle')
let copyResetTimer: ReturnType<typeof setTimeout> | undefined

const normalizedIdentifier = computed(() => props.identifier.trim().toUpperCase() || 'KEY')

watch(() => props.open, (open) => {
  if (open) activeSection.value = 'settings-general'
})

onUnmounted(() => {
  if (copyResetTimer) clearTimeout(copyResetTimer)
})

function onNameInput(event: Event) {
  emit('update:name', (event.target as HTMLInputElement).value)
}

function onIdentifierInput(event: Event) {
  emit('update:identifier', (event.target as HTMLInputElement).value)
}

function onInviteEmailInput(event: Event) {
  emit('update:inviteEmail', (event.target as HTMLInputElement).value)
}

function onGitLabRepositoryUrlInput(event: Event) {
  emit('update:gitlabRepositoryUrl', (event.target as HTMLInputElement).value)
}

function onGitHubRepositoryUrlInput(event: Event) {
  emit('update:githubRepositoryUrl', (event.target as HTMLInputElement).value)
}

async function copyToClipboard(value: string) {
  copiedValue.value = value
  copyState.value = await copyTextToClipboard(value) ? 'success' : 'error'
  if (copyResetTimer) clearTimeout(copyResetTimer)
  copyResetTimer = setTimeout(() => {
    copiedValue.value = null
    copyState.value = 'idle'
  }, 2400)
}

function copyButtonLabel(value: string) {
  if (copiedValue.value !== value) return t('projectSettingsModal.gitlabCopy')
  return copyState.value === 'success'
    ? t('projectSettingsModal.copied')
    : t('projectSettingsModal.copyFailed')
}

function isCopied(value: string) {
  return copiedValue.value === value && copyState.value === 'success'
}

function navigateToSection(sectionId: string) {
  activeSection.value = sectionId
  settingsMain.value?.scrollTo?.({ top: 0, behavior: 'instant' })
  settingsPage.value?.scrollTo?.({ top: 0, behavior: 'instant' })
}

function onSubmit() {
  emit('submit')
}

function onInvite() {
  emit('invite')
}

function onImport() {
  emit('import')
}

function onDelete() {
  emit('delete')
}

function onClose() {
  emit('close')
}
</script>

<template>
  <section v-if="open" ref="settingsPage" class="settings-page" aria-labelledby="project-settings-title">
    <header class="settings-topbar">
      <div class="settings-topbar__inner">
        <button
          type="button"
          class="back-button"
          data-testid="project-settings-close"
          :aria-label="t('projectSettingsModal.backToProject')"
          @click="onClose"
        >
          <ArrowLeft aria-hidden="true" />
          <span>{{ t('projectSettingsModal.backToProject') }}</span>
        </button>
        <span class="topbar-divider" aria-hidden="true" />
        <div class="settings-heading">
          <h1 id="project-settings-title">{{ t('projectSettingsModal.title') }}</h1>
          <span v-if="name" class="topbar-project-badge" :title="name">{{ name }}</span>
        </div>
      </div>
    </header>

    <div class="settings-layout">
      <aside class="settings-sidebar">
        <div class="project-identity">
          <span class="project-identity__icon"><FolderKanban aria-hidden="true" /></span>
          <span class="project-identity__text">
            <strong :title="name">{{ name }}</strong>
            <span>{{ identifier }}</span>
          </span>
        </div>

        <nav class="settings-nav" :aria-label="t('projectSettingsModal.navigationLabel')">
          <div class="settings-nav-group">
            <a
              href="#settings-general"
              :class="{ 'is-active': activeSection === 'settings-general' }"
              :aria-current="activeSection === 'settings-general' ? 'location' : undefined"
              @click.prevent="navigateToSection('settings-general')"
            >
              <Info aria-hidden="true" />
              <span>{{ t('projectSettingsModal.basicTitle') }}</span>
            </a>
            <a
              href="#settings-members"
              :class="{ 'is-active': activeSection === 'settings-members' }"
              :aria-current="activeSection === 'settings-members' ? 'location' : undefined"
              @click.prevent="navigateToSection('settings-members')"
            >
              <Users aria-hidden="true" />
              <span>{{ t('projectSettingsModal.membersNav') }}</span>
            </a>
            <a
              href="#settings-import"
              :class="{ 'is-active': activeSection === 'settings-import' }"
              :aria-current="activeSection === 'settings-import' ? 'location' : undefined"
              @click.prevent="navigateToSection('settings-import')"
            >
              <Download aria-hidden="true" />
              <span>{{ t('projectSettingsModal.importTitle') }}</span>
            </a>
          </div>

          <div class="settings-nav-group settings-nav-group--separated">
            <a
              href="#settings-local-execution"
              :class="{ 'is-active': activeSection === 'settings-local-execution' }"
              :aria-current="activeSection === 'settings-local-execution' ? 'location' : undefined"
              @click.prevent="navigateToSection('settings-local-execution')"
            >
              <MonitorCog aria-hidden="true" />
              <span>本地执行</span>
            </a>
            <a
              v-if="canDelete"
              href="#settings-remote-terminal"
              :class="{ 'is-active': activeSection === 'settings-remote-terminal' }"
              :aria-current="activeSection === 'settings-remote-terminal' ? 'location' : undefined"
              @click.prevent="navigateToSection('settings-remote-terminal')"
            >
              <ServerCog aria-hidden="true" />
              <span>{{ t('remoteTerminal.nav') }}</span>
            </a>
            <a
              v-if="canDelete"
              href="#settings-integrations"
              :class="{ 'is-active': activeSection === 'settings-integrations' }"
              :aria-current="activeSection === 'settings-integrations' ? 'location' : undefined"
              @click.prevent="navigateToSection('settings-integrations')"
            >
              <Gitlab aria-hidden="true" />
              <span>{{ t('projectSettingsModal.integrationsNav') }}</span>
            </a>
            <a
              v-if="canDelete"
              href="#settings-notifications"
              :class="{ 'is-active': activeSection === 'settings-notifications' }"
              :aria-current="activeSection === 'settings-notifications' ? 'location' : undefined"
              @click.prevent="navigateToSection('settings-notifications')"
            >
              <Bell aria-hidden="true" />
              <span>{{ t('projectSettingsModal.emailTitle') }}</span>
            </a>
          </div>

          <div v-if="canDelete" class="settings-nav-group settings-nav-group--separated">
            <a
              class="settings-nav__danger"
              href="#settings-danger"
              :class="{ 'is-active': activeSection === 'settings-danger' }"
              :aria-current="activeSection === 'settings-danger' ? 'location' : undefined"
              @click.prevent="navigateToSection('settings-danger')"
            >
              <Trash2 aria-hidden="true" />
              <span>{{ t('projectSettingsModal.deleteTitle') }}</span>
            </a>
          </div>
        </nav>
      </aside>

      <div ref="settingsMain" class="settings-main">
        <div class="settings-content">
          <p v-if="error" class="feedback feedback--error" role="alert" aria-live="assertive">{{ error }}</p>
          <p v-if="saveMessage" class="feedback feedback--success" role="status" aria-live="polite">{{ saveMessage }}</p>

          <section v-show="activeSection === 'settings-general'" id="settings-general" class="settings-section basic-section">
            <div class="section-header">
              <h2>{{ t('projectSettingsModal.basicTitle') }}</h2>
              <p>{{ t('projectSettingsModal.basicDescription') }}</p>
            </div>
            <form class="basic-fields" @submit.prevent="onSubmit">
              <div class="form-group">
                <label for="project-settings-name">{{ t('projectModal.form.nameLabel') }}</label>
                <input
                  id="project-settings-name"
                  :value="name"
                  type="text"
                  class="input"
                  data-testid="project-settings-name"
                  @input="onNameInput"
                />
              </div>
              <div class="form-group form-group--identifier">
                <label for="project-settings-identifier">{{ t('projectModal.form.identifierLabel') }}</label>
                <div class="identifier-row">
                  <input
                    id="project-settings-identifier"
                    :value="identifier"
                    type="text"
                    class="input input--mono"
                    maxlength="16"
                    data-testid="project-settings-identifier"
                    @input="onIdentifierInput"
                  />
                  <span class="identifier-preview" aria-hidden="true">{{ normalizedIdentifier }}-1</span>
                </div>
              </div>
              <div class="section-actions">
                <button
                  type="submit"
                  class="btn-primary"
                  :class="{ 'is-loading': isSubmitting }"
                  data-testid="project-settings-submit"
                  :disabled="isSubmitting"
                  :aria-busy="isSubmitting"
                >
                  <LoaderCircle v-if="isSubmitting" class="button-spinner" aria-hidden="true" />
                  {{ isSubmitting ? t('projectSettingsModal.buttons.saving') : t('projectSettingsModal.buttons.save') }}
                </button>
              </div>
            </form>
          </section>

          <section v-show="activeSection === 'settings-members'" id="settings-members" class="settings-section invite-zone">
            <div class="section-header">
              <h2>{{ t('projectSettingsModal.inviteTitle') }}</h2>
              <p>{{ t('projectSettingsModal.inviteDescription') }}</p>
            </div>
            <div class="invite-controls" :aria-busy="isInviting">
              <input
                :value="inviteEmail"
                type="email"
                class="input"
                data-testid="project-settings-invite-email"
                :placeholder="t('projectSettingsModal.invitePlaceholder')"
                :aria-label="t('projectSettingsModal.inviteEmailLabel')"
                :disabled="isInviting || isSubmitting"
                @input="onInviteEmailInput"
              />
              <button
                type="button"
                class="btn-primary"
                data-testid="project-settings-invite"
                :disabled="isInviting || isSubmitting"
                @click="onInvite"
              >
                <LoaderCircle v-if="isInviting" class="button-spinner" aria-hidden="true" />
                {{ isInviting ? t('projectSettingsModal.inviting') : t('projectSettingsModal.inviteButton') }}
              </button>
            </div>
            <p v-if="inviteMessage" class="feedback feedback--success" role="status" aria-live="polite">{{ inviteMessage }}</p>
          </section>

          <section v-show="activeSection === 'settings-import'" id="settings-import" class="settings-section import-zone">
            <div class="section-header">
              <h2>{{ t('projectSettingsModal.importTitle') }}</h2>
              <p>{{ t('projectSettingsModal.importDescription') }}</p>
            </div>
            <div class="action-row-panel">
              <div class="action-row-panel__copy">
                <span class="action-row-panel__icon"><FileSpreadsheet aria-hidden="true" /></span>
                <div>
                  <strong>{{ t('projectSettingsModal.importTitle') }}</strong>
                  <small>CSV / XLSX</small>
                </div>
              </div>
              <button
                type="button"
                class="btn-secondary"
                data-testid="project-settings-import"
                :disabled="isInviting || isSubmitting"
                @click="onImport"
              >
                {{ t('projectSettingsModal.importButton') }}
              </button>
            </div>
          </section>

          <ProjectLocalExecutionSettings
            v-show="activeSection === 'settings-local-execution'"
            class="settings-section"
            :project-id="projectId"
            :project-name="name"
          />

          <ProjectRemoteTerminalSettings
            v-if="canDelete"
            v-show="activeSection === 'settings-remote-terminal'"
            :project-id="projectId"
          />

          <div
            v-if="canDelete"
            v-show="activeSection === 'settings-integrations'"
            id="settings-integrations"
            class="settings-cluster"
          >
            <div class="section-header">
              <h2>{{ t('projectSettingsModal.integrationsNav') }}</h2>
            </div>

            <section class="integration-section">
              <div class="subsection-header">
                <div class="section-title-row">
                  <Gitlab aria-hidden="true" />
                  <h3>{{ t('projectSettingsModal.gitlabTitle') }}</h3>
                  <span class="integration-status" :class="{ 'is-connected': gitlabRepositories.length }">
                    {{ gitlabRepositories.length ? t('projectSettingsModal.connected') : t('projectSettingsModal.notConnected') }}
                  </span>
                </div>
                <p>{{ t('projectSettingsModal.gitlabDescription') }}</p>
              </div>
              <div class="gitlab-controls">
                <input
                  :value="gitlabRepositoryUrl"
                  type="url"
                  class="input"
                  data-testid="project-settings-gitlab-repository-url"
                  :placeholder="t('projectSettingsModal.gitlabPlaceholder')"
                  :aria-label="t('projectSettingsModal.gitlabRepositoryLabel')"
                  :disabled="isGitLabLoading || isSubmitting"
                  @input="onGitLabRepositoryUrlInput"
                />
                <button
                  type="button"
                  class="btn-primary"
                  data-testid="project-settings-gitlab-add"
                  :disabled="isGitLabLoading || isSubmitting || !gitlabRepositoryUrl.trim()"
                  @click="emit('addGitLabRepository')"
                >
                  <LoaderCircle v-if="isGitLabLoading" class="button-spinner" aria-hidden="true" />
                  {{ isGitLabLoading ? t('projectSettingsModal.gitlabAdding') : t('projectSettingsModal.gitlabAdd') }}
                </button>
              </div>
              <div v-if="gitlabRepositories.length" class="gitlab-repository-list">
                <div v-for="repository in gitlabRepositories" :key="repository.id" class="gitlab-repository-row">
                  <div class="gitlab-repository-identity">
                    <code>{{ repository.repositoryUrl }}</code>
                    <span>{{ repository.repositoryPath }}</span>
                  </div>
                  <div class="gitlab-repository-actions">
                    <button type="button" class="btn-secondary" :disabled="isGitLabLoading" @click="emit('resetGitLabWebhookToken', repository.id)">
                      {{ t('projectSettingsModal.gitlabResetToken') }}
                    </button>
                    <button type="button" class="btn-danger-ghost gitlab-delete" :disabled="isGitLabLoading" @click="emit('deleteGitLabRepository', repository.id)">
                      {{ t('projectSettingsModal.gitlabDelete') }}
                    </button>
                  </div>
                </div>
              </div>
              <p v-else class="repository-empty">{{ t('projectSettingsModal.gitlabEmpty') }}</p>
              <div v-if="gitlabWebhookToken" class="gitlab-secret">
                <p>{{ t('projectSettingsModal.gitlabTokenOnce') }}</p>
                <div class="gitlab-secret-row">
                  <code data-testid="project-settings-gitlab-token">{{ gitlabWebhookToken }}</code>
                  <button
                    type="button"
                    class="btn-secondary btn-copy"
                    :class="{ 'is-success': isCopied(gitlabWebhookToken), 'is-error': copiedValue === gitlabWebhookToken && copyState === 'error' }"
                    @click="copyToClipboard(gitlabWebhookToken)"
                  >
                    <Check v-if="isCopied(gitlabWebhookToken)" aria-hidden="true" />
                    <Copy v-else aria-hidden="true" />
                    {{ copyButtonLabel(gitlabWebhookToken) }}
                  </button>
                </div>
              </div>
              <div class="gitlab-webhook-url">
                <span>{{ t('projectSettingsModal.gitlabWebhookUrl') }}</span>
                <div class="gitlab-secret-row">
                  <code>{{ gitlabWebhookUrl() }}</code>
                  <button
                    type="button"
                    class="btn-secondary btn-copy"
                    :class="{ 'is-success': isCopied(gitlabWebhookUrl()), 'is-error': copiedValue === gitlabWebhookUrl() && copyState === 'error' }"
                    @click="copyToClipboard(gitlabWebhookUrl())"
                  >
                    <Check v-if="isCopied(gitlabWebhookUrl())" aria-hidden="true" />
                    <Copy v-else aria-hidden="true" />
                    {{ copyButtonLabel(gitlabWebhookUrl()) }}
                  </button>
                </div>
              </div>
            </section>

            <section class="integration-section">
              <div class="subsection-header">
                <div class="section-title-row">
                  <Github aria-hidden="true" />
                  <h3>{{ t('projectSettingsModal.githubTitle') }}</h3>
                  <span class="integration-status" :class="{ 'is-connected': githubRepositories.length }">
                    {{ githubRepositories.length ? t('projectSettingsModal.connected') : t('projectSettingsModal.notConnected') }}
                  </span>
                </div>
                <p>{{ t('projectSettingsModal.githubDescription') }}</p>
              </div>
              <div class="gitlab-controls">
                <input
                  :value="githubRepositoryUrl"
                  type="url"
                  class="input"
                  data-testid="project-settings-github-repository-url"
                  :placeholder="t('projectSettingsModal.githubPlaceholder')"
                  :aria-label="t('projectSettingsModal.githubRepositoryLabel')"
                  :disabled="isGitHubLoading || isSubmitting"
                  @input="onGitHubRepositoryUrlInput"
                />
                <button
                  type="button"
                  class="btn-primary"
                  data-testid="project-settings-github-add"
                  :disabled="isGitHubLoading || isSubmitting || !githubRepositoryUrl.trim()"
                  :aria-busy="isGitHubLoading"
                  @click="emit('addGitHubRepository')"
                >
                  <LoaderCircle v-if="isGitHubLoading" class="button-spinner" aria-hidden="true" />
                  {{ isGitHubLoading ? t('projectSettingsModal.gitlabAdding') : t('projectSettingsModal.gitlabAdd') }}
                </button>
              </div>
              <div v-if="githubRepositories.length" class="gitlab-repository-list">
                <div v-for="repository in githubRepositories" :key="repository.id" class="gitlab-repository-row">
                  <div class="gitlab-repository-identity">
                    <code>{{ repository.repositoryUrl }}</code>
                    <span>{{ repository.repositoryPath }}</span>
                  </div>
                  <div class="gitlab-repository-actions">
                    <button type="button" class="btn-secondary" :disabled="isGitHubLoading" @click="emit('resetGitHubWebhookSecret', repository.id)">
                      {{ t('projectSettingsModal.gitlabResetToken') }}
                    </button>
                    <button type="button" class="btn-danger-ghost" :disabled="isGitHubLoading" @click="emit('deleteGitHubRepository', repository.id)">
                      {{ t('projectSettingsModal.gitlabDelete') }}
                    </button>
                  </div>
                </div>
              </div>
              <p v-else class="repository-empty">{{ t('projectSettingsModal.githubEmpty') }}</p>
              <div v-if="githubWebhookSecret" class="gitlab-secret">
                <p>{{ t('projectSettingsModal.githubSecretOnce') }}</p>
                <div class="gitlab-secret-row">
                  <code>{{ githubWebhookSecret }}</code>
                  <button
                    type="button"
                    class="btn-secondary btn-copy"
                    :class="{ 'is-success': isCopied(githubWebhookSecret), 'is-error': copiedValue === githubWebhookSecret && copyState === 'error' }"
                    @click="copyToClipboard(githubWebhookSecret)"
                  >
                    <Check v-if="isCopied(githubWebhookSecret)" aria-hidden="true" />
                    <Copy v-else aria-hidden="true" />
                    {{ copyButtonLabel(githubWebhookSecret) }}
                  </button>
                </div>
              </div>
              <div class="gitlab-webhook-url">
                <span>{{ t('projectSettingsModal.webhookUrl') }}</span>
                <div class="gitlab-secret-row">
                  <code>{{ githubWebhookUrl() }}</code>
                  <button
                    type="button"
                    class="btn-secondary btn-copy"
                    :class="{ 'is-success': isCopied(githubWebhookUrl()), 'is-error': copiedValue === githubWebhookUrl() && copyState === 'error' }"
                    @click="copyToClipboard(githubWebhookUrl())"
                  >
                    <Check v-if="isCopied(githubWebhookUrl())" aria-hidden="true" />
                    <Copy v-else aria-hidden="true" />
                    {{ copyButtonLabel(githubWebhookUrl()) }}
                  </button>
                </div>
              </div>
            </section>
          </div>

          <section v-if="canDelete" v-show="activeSection === 'settings-notifications'" id="settings-notifications" class="settings-section email-zone">
            <div class="section-header">
              <h2>{{ t('projectSettingsModal.emailTitle') }}</h2>
              <p>{{ t('projectSettingsModal.emailDescription') }}</p>
            </div>
            <label class="email-toggle">
              <span class="email-toggle__copy">
                <strong>{{ t('projectSettingsModal.dailySummary') }}</strong>
                <small>{{ t('projectSettingsModal.dailySummaryDescription') }}</small>
              </span>
              <input
                type="checkbox"
                class="toggle-switch"
                data-testid="project-settings-daily-summary"
                :checked="dailySummaryEnabled"
                :disabled="isEmailSaving"
                @change="emit('toggleDailySummary', ($event.target as HTMLInputElement).checked)"
              />
            </label>
          </section>

          <section v-if="canDelete" v-show="activeSection === 'settings-danger'" id="settings-danger" class="settings-section danger-zone">
            <div class="section-header">
              <h2>{{ t('projectSettingsModal.deleteTitle') }}</h2>
              <p>{{ t('projectSettingsModal.deleteDescription') }}</p>
            </div>
            <div class="danger-panel">
              <div class="danger-panel__copy">
                <strong>{{ name }}</strong>
                <small>{{ identifier }}</small>
              </div>
              <button
                type="button"
                class="btn-danger"
                data-testid="project-settings-delete"
                :disabled="isSubmitting"
                @click="onDelete"
              >
                <LoaderCircle v-if="isSubmitting" class="button-spinner" aria-hidden="true" />
                {{ isSubmitting ? t('projectSettingsModal.deleting') : t('projectSettingsModal.deleteButton') }}
              </button>
            </div>
          </section>
        </div>
      </div>
    </div>
  </section>
</template>

<style scoped>
/* 全高平面工作台：单行顶栏对齐全局导航，左侧分类栏与右侧纯白编辑画布清晰分区。 */
.settings-page {
  --settings-rail-width: 232px;
  --settings-content-width: 680px;
  container: settings / inline-size;
  flex: 1;
  min-width: 0;
  height: 100%;
  display: flex;
  flex-direction: column;
  overflow: hidden;
  background: var(--color-bg-base);
  color: var(--color-text-primary);
}

.settings-topbar {
  flex: 0 0 auto;
  height: 50px;
  border-bottom: none;
  background: transparent;
}

.settings-topbar__inner {
  height: 100%;
  padding: 10px 18px 6px 14px;
  display: flex;
  align-items: center;
  gap: 10px;
}

.back-button {
  min-height: 28px;
  padding: 4px 8px;
  display: inline-flex;
  align-items: center;
  gap: 6px;
  border-radius: var(--radius-md);
  color: var(--color-text-secondary);
  font-size: var(--font-size-body);
  font-weight: var(--font-weight-medium);
  transition: background var(--transition-fast), color var(--transition-fast);
}

.back-button:hover {
  background: var(--color-bg-hover);
  color: var(--color-text-primary);
}

.back-button svg {
  width: 14px;
  height: 14px;
}

.topbar-divider {
  width: 1px;
  height: 14px;
  background: var(--color-border);
}

.settings-heading {
  min-width: 0;
  display: flex;
  align-items: center;
  gap: 8px;
  overflow: hidden;
}

.settings-heading h1 {
  margin: 0;
  font-size: var(--font-size-subhead);
  font-weight: var(--font-weight-semibold);
  letter-spacing: -0.015em;
  color: var(--color-text-primary);
}

.topbar-project-badge {
  padding: 3px 9px;
  border: 1px solid var(--color-border-specular);
  border-radius: var(--radius-sm);
  background: var(--color-bg-elevated);
  box-shadow: var(--shadow-subtle);
  color: var(--color-text-primary);
  font-size: var(--font-size-caption);
  font-weight: var(--font-weight-medium);
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  max-width: 200px;
}

.settings-layout {
  flex: 1;
  min-height: 0;
  display: grid;
  grid-template-columns: var(--settings-rail-width) minmax(0, 1fr);
  gap: 14px;
  padding: 6px 18px 18px 14px;
}

.settings-sidebar {
  min-width: 0;
  overflow-y: auto;
  padding: 16px 10px 20px;
  border: 1px solid var(--color-border-specular);
  border-radius: var(--radius-tray);
  background: var(--color-bg-tray);
}

.project-identity {
  padding: 2px 8px 14px;
  margin-bottom: 10px;
  display: flex;
  align-items: center;
  gap: 10px;
  border-bottom: 1px solid var(--color-border-subtle);
}

.project-identity__icon {
  width: 32px;
  height: 32px;
  display: grid;
  flex: 0 0 auto;
  place-items: center;
  border: 1px solid var(--color-border-specular);
  border-radius: 10px;
  color: var(--color-text-primary);
  background: var(--color-bg-elevated);
  box-shadow: var(--shadow-subtle);
}

.project-identity__icon svg {
  width: 16px;
  height: 16px;
}

.project-identity__text {
  min-width: 0;
  display: grid;
  gap: 2px;
}

.project-identity__text strong {
  overflow: hidden;
  color: var(--color-text-primary);
  font-size: var(--font-size-body);
  font-weight: var(--font-weight-semibold);
  text-overflow: ellipsis;
  white-space: nowrap;
}

.project-identity__text > span {
  overflow: hidden;
  color: var(--color-text-muted);
  font-size: var(--font-size-xs);
  font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.settings-nav {
  display: grid;
  gap: 0;
}

.settings-nav-group {
  display: grid;
  gap: 2px;
}

.settings-nav-group--separated {
  margin-top: 10px;
  padding-top: 10px;
  border-top: 1px solid var(--color-border-subtle);
}

.settings-nav a {
  min-height: 34px;
  padding: 6px 10px;
  display: flex;
  align-items: center;
  gap: 9px;
  border: 1px solid transparent;
  border-radius: 10px;
  color: var(--color-text-secondary);
  font-size: var(--font-size-body);
  font-weight: var(--font-weight-normal);
  text-decoration: none;
  transition: background var(--transition-fast), color var(--transition-fast), border-color var(--transition-fast), box-shadow var(--transition-fast);
}

.settings-nav a:hover:not(.is-active) {
  background: var(--color-bg-hover);
  color: var(--color-text-primary);
}

.settings-nav a:hover:not(.is-active) svg {
  color: var(--color-text-secondary);
}

.settings-nav a.is-active {
  background: var(--color-bg-elevated);
  border-color: var(--color-border-specular);
  box-shadow: var(--shadow-pill);
  color: var(--color-text-primary);
  font-weight: var(--font-weight-semibold);
}

.settings-nav a.is-active svg {
  color: var(--color-text-primary);
}

.settings-nav svg {
  width: 15px;
  height: 15px;
  flex: 0 0 auto;
  color: var(--color-text-muted);
  transition: color var(--transition-fast);
}

.settings-nav .settings-nav__danger {
  color: var(--project-settings-danger-text);
}

.settings-nav .settings-nav__danger svg {
  color: var(--project-settings-danger-text);
}

.settings-nav .settings-nav__danger:hover:not(.is-active) {
  background: var(--project-settings-danger-bg);
  color: var(--project-settings-danger-text);
}

.settings-nav .settings-nav__danger.is-active {
  background: var(--project-settings-danger-bg);
  color: var(--project-settings-danger-text);
  font-weight: var(--font-weight-medium);
}

.settings-nav .settings-nav__danger.is-active svg {
  color: var(--project-settings-danger-text);
}

.settings-main {
  min-width: 0;
  overflow-y: auto;
  padding: 32px 42px 64px;
  background: var(--color-bg-elevated);
  border: 1px solid var(--color-border-specular);
  border-radius: var(--radius-tray);
  box-shadow: var(--shadow-card);
}

.settings-content {
  width: 100%;
  max-width: var(--settings-content-width);
  display: grid;
  align-content: start;
  gap: 20px;
}

.settings-section {
  min-width: 0;
}

.section-header {
  padding-bottom: 18px;
  margin-bottom: 24px;
  border-bottom: 1px solid var(--color-border-subtle);
}

.section-header h2 {
  margin: 0;
  font-size: 18px;
  font-weight: var(--font-weight-semibold);
  letter-spacing: -0.02em;
  color: var(--color-text-primary);
}

.section-header p {
  margin: 6px 0 0;
  color: var(--color-text-secondary);
  font-size: var(--font-size-body);
  line-height: 1.55;
}

.subsection-header {
  margin-bottom: 14px;
}

.subsection-header h3 {
  margin: 0;
  font-size: var(--font-size-subhead);
  font-weight: var(--font-weight-semibold);
  color: var(--color-text-primary);
}

.subsection-header p {
  margin: 6px 0 0;
  color: var(--color-text-secondary);
  font-size: var(--font-size-body);
  line-height: 1.55;
}

.section-title-row {
  display: flex;
  align-items: center;
  gap: 8px;
  flex-wrap: wrap;
}

.section-title-row svg {
  width: 16px;
  height: 16px;
  color: var(--color-text-muted);
}

.integration-status {
  padding: 2px 8px;
  border: 1px solid var(--color-border);
  border-radius: var(--radius-full);
  color: var(--color-text-muted);
  background: var(--color-bg-subtle);
  font-size: var(--font-size-xs);
  font-weight: var(--font-weight-medium);
}

.integration-status.is-connected {
  border-color: color-mix(in srgb, var(--project-settings-success-text) 24%, transparent);
  color: var(--project-settings-success-text);
  background: var(--project-settings-success-bg);
}

/* 基本信息表单：单列清晰节奏，标识符附实时任务编号预览 */
.basic-fields {
  display: grid;
  gap: 20px;
  max-width: 480px;
}

.form-group {
  display: flex;
  flex-direction: column;
  gap: 7px;
}

.form-group label {
  color: var(--color-text-primary);
  font-size: var(--font-size-caption);
  font-weight: var(--font-weight-medium);
}

.identifier-row {
  display: flex;
  align-items: center;
  gap: 10px;
}

.identifier-row .input {
  max-width: 180px;
}

.identifier-preview {
  padding: 5px 10px;
  border: 1px solid var(--color-border-subtle);
  border-radius: var(--radius-sm);
  background: var(--color-bg-base);
  color: var(--color-text-secondary);
  font-family: var(--font-family-mono);
  font-size: var(--font-size-caption);
  white-space: nowrap;
}

.input {
  width: 100%;
  min-height: 36px;
  padding: 7px 12px;
  border: 1px solid var(--color-border);
  border-radius: 10px;
  background: var(--color-bg-base);
  color: var(--color-text-primary);
  font-size: var(--font-size-body);
  transition: border-color var(--transition-fast), box-shadow var(--transition-fast), background var(--transition-fast);
}

.input:hover:not(:disabled) {
  border-color: var(--color-border-strong);
}

.input:focus {
  background: var(--color-bg-elevated);
  border-color: var(--color-accent);
  box-shadow: 0 0 0 3px var(--color-accent-muted);
}

.input--mono {
  text-transform: uppercase;
  font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
}

.section-actions {
  padding-top: 20px;
  border-top: 1px solid var(--color-border-subtle);
  display: flex;
  justify-content: flex-start;
}

.invite-controls {
  display: flex;
  align-items: center;
  gap: 8px;
  max-width: 480px;
}

.gitlab-controls {
  display: flex;
  align-items: center;
  gap: 8px;
}

.invite-controls .input,
.gitlab-controls .input {
  flex: 1;
  min-width: 0;
}

/* 导入与危险区单层行动行 */
.action-row-panel {
  padding: 16px 18px;
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 16px;
  border: 1px solid var(--color-border-subtle);
  border-radius: var(--radius-lg);
  background: var(--color-bg-base);
}

.action-row-panel__copy {
  display: flex;
  align-items: center;
  gap: 12px;
  min-width: 0;
}

.action-row-panel__icon {
  width: 34px;
  height: 34px;
  display: grid;
  flex: 0 0 auto;
  place-items: center;
  border: 1px solid var(--color-border);
  border-radius: var(--radius-md);
  background: var(--color-bg-base);
  color: var(--color-text-secondary);
}

.action-row-panel__icon svg {
  width: 16px;
  height: 16px;
}

.action-row-panel__copy strong,
.danger-panel__copy strong {
  display: block;
  font-size: var(--font-size-body);
  font-weight: var(--font-weight-medium);
  color: var(--color-text-primary);
}

.action-row-panel__copy small,
.danger-panel__copy small {
  display: block;
  margin-top: 2px;
  color: var(--color-text-muted);
  font-size: var(--font-size-caption);
  font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
}

.danger-panel__copy small {
  color: var(--color-text-secondary);
}

.danger-panel {
  padding: 16px 18px;
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 16px;
  border: 1px solid var(--project-settings-danger-border);
  border-radius: var(--radius-lg);
  background: var(--project-settings-danger-bg);
}

.feedback {
  margin: 0;
  padding: 10px 12px;
  border: 1px solid;
  border-radius: var(--radius-md);
  font-size: var(--font-size-caption);
  line-height: 1.45;
}

.feedback--error {
  color: var(--project-settings-danger-text);
  border-color: var(--project-settings-danger-border);
  background: var(--project-settings-danger-bg);
}

.feedback--success {
  color: var(--project-settings-success-text);
  border-color: color-mix(in srgb, var(--project-settings-success-text) 20%, transparent);
  background: var(--project-settings-success-bg);
}

.invite-zone .feedback {
  margin-top: 12px;
  max-width: 480px;
}

/* 集成区 */
.settings-cluster {
  display: grid;
  gap: 0;
}

.integration-section + .integration-section {
  margin-top: 28px;
  padding-top: 28px;
  border-top: 1px solid var(--color-border-subtle);
}

.gitlab-repository-list {
  display: grid;
  margin-top: 14px;
}

.gitlab-repository-row {
  min-width: 0;
  padding: 10px 0;
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 16px;
  border-top: 1px solid var(--color-border-subtle);
}

.gitlab-repository-identity {
  min-width: 0;
  display: grid;
  gap: 2px;
}

.gitlab-repository-identity code,
.gitlab-secret code,
.gitlab-webhook-url code {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  color: var(--color-text-primary);
  font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
  font-size: var(--font-size-caption);
}

.gitlab-repository-identity span,
.gitlab-webhook-url > span {
  color: var(--color-text-muted);
  font-size: var(--font-size-xs);
}

.gitlab-repository-actions,
.gitlab-secret-row {
  display: flex;
  align-items: center;
  gap: 8px;
  flex-shrink: 0;
}

.repository-empty {
  margin: 12px 0 0;
  color: var(--color-text-muted);
  font-size: var(--font-size-caption);
}

.gitlab-secret,
.gitlab-webhook-url {
  display: grid;
  gap: 6px;
  margin-top: 16px;
}

.gitlab-secret {
  padding: 12px 14px;
  border: 1px solid var(--color-border);
  border-radius: var(--radius-md);
  background: var(--color-bg-subtle);
}

.gitlab-secret p {
  margin: 0;
  color: var(--color-text-secondary);
  font-size: var(--font-size-caption);
}

.gitlab-secret-row code {
  flex: 1;
  min-width: 0;
  padding: 7px 10px;
  border: 1px solid var(--color-border);
  border-radius: var(--radius-md);
  background: var(--color-bg-subtle);
}

.gitlab-secret .gitlab-secret-row code {
  background: var(--color-bg-base);
}

/* 邮件通知开关 */
.email-toggle {
  padding: 14px 0;
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 24px;
  border-bottom: 1px solid var(--color-border-subtle);
  cursor: pointer;
}

.email-toggle__copy {
  display: grid;
  gap: 3px;
}

.email-toggle__copy strong {
  font-size: var(--font-size-body);
  font-weight: var(--font-weight-medium);
  color: var(--color-text-primary);
}

.email-toggle__copy small {
  color: var(--color-text-muted);
  font-size: var(--font-size-caption);
  line-height: 1.45;
}

.toggle-switch {
  position: relative;
  flex: 0 0 auto;
  appearance: none;
  width: 36px;
  height: 20px;
  margin: 0;
  padding: 0;
  border-radius: var(--radius-full);
  background: var(--color-border-strong);
  cursor: pointer;
  transition: background var(--transition-fast);
}

.toggle-switch::after {
  content: '';
  position: absolute;
  top: 2px;
  left: 2px;
  width: 16px;
  height: 16px;
  border-radius: var(--radius-full);
  background: var(--color-bg-base);
  box-shadow: 0 1px 2px rgba(22, 36, 58, 0.18);
  transition: transform var(--transition-fast);
}

.toggle-switch:checked {
  background: var(--color-accent);
}

.toggle-switch:checked::after {
  transform: translateX(16px);
}

.toggle-switch:focus-visible {
  outline: 2px solid var(--color-accent);
  outline-offset: 2px;
}

/* 按钮规范 */
.btn-secondary,
.btn-primary,
.btn-danger,
.btn-danger-ghost {
  min-height: 34px;
  padding: 6px 13px;
  border: 1px solid;
  border-radius: var(--radius-md);
  font-size: var(--font-size-body);
  font-weight: var(--font-weight-medium);
  white-space: nowrap;
  transition: background var(--transition-fast), border-color var(--transition-fast), color var(--transition-fast);
}

.btn-primary,
.btn-secondary,
.btn-danger {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 6px;
}

.btn-copy svg {
  width: 13px;
  height: 13px;
}

.btn-primary {
  border-color: var(--color-accent);
  color: var(--color-text-on-accent);
  background: var(--color-accent);
}

.btn-primary:hover:not(:disabled) {
  border-color: var(--color-accent-hover);
  background: var(--color-accent-hover);
}

.btn-secondary {
  border-color: var(--color-border-strong);
  color: var(--color-text-primary);
  background: var(--color-bg-base);
}

.btn-secondary:hover:not(:disabled) {
  background: var(--color-bg-hover);
}

.btn-secondary.is-success {
  border-color: color-mix(in srgb, var(--project-settings-success-text) 30%, transparent);
  color: var(--project-settings-success-text);
  background: var(--project-settings-success-bg);
}

.btn-secondary.is-error {
  border-color: var(--project-settings-danger-border);
  color: var(--project-settings-danger-text);
  background: var(--project-settings-danger-bg);
}

.btn-danger {
  border-color: var(--project-settings-danger-text);
  color: #fff;
  background: var(--project-settings-danger-text);
}

.btn-danger:hover:not(:disabled) {
  filter: brightness(0.92);
}

.btn-danger-ghost {
  border-color: transparent;
  color: var(--project-settings-danger-text);
  background: transparent;
}

.btn-danger-ghost:hover:not(:disabled) {
  background: var(--project-settings-danger-bg);
}

button:disabled,
input:disabled {
  cursor: not-allowed;
  opacity: 0.55;
}

button:focus-visible,
a:focus-visible {
  outline: 2px solid var(--color-accent);
  outline-offset: 2px;
}

.button-spinner {
  width: 14px;
  height: 14px;
  animation: settings-spin 0.8s linear infinite;
}

@keyframes settings-spin {
  to {
    transform: rotate(360deg);
  }
}

@media (prefers-reduced-motion: reduce) {
  .settings-page,
  .settings-main {
    scroll-behavior: auto;
  }

  .button-spinner {
    animation: none;
  }
}

/* 窄屏与移动端响应式 */
@container settings (max-width: 760px) {
  .settings-layout {
    grid-template-columns: 1fr;
    grid-template-rows: auto minmax(0, 1fr);
  }

  .settings-sidebar {
    overflow-y: visible;
    padding: 12px 16px 0;
    border-right: none;
    border-bottom: 1px solid var(--color-border-subtle);
  }

  .project-identity {
    display: none;
  }

  .settings-nav {
    display: flex;
    align-items: center;
    gap: 4px;
    overflow-x: auto;
    padding-bottom: 10px;
    scrollbar-width: none;
  }

  .settings-nav::-webkit-scrollbar {
    display: none;
  }

  .settings-nav-group {
    flex: 0 0 auto;
    display: flex;
    align-items: center;
    gap: 4px;
  }

  .settings-nav-group--separated {
    margin-top: 0;
    padding-top: 0;
    margin-left: 4px;
    padding-left: 8px;
    border-top: none;
    border-left: 1px solid var(--color-border);
  }

  .settings-nav a {
    flex: 0 0 auto;
    min-height: 32px;
    padding: 5px 10px;
  }

  .settings-main {
    padding: 24px 20px 56px;
  }
}

@container settings (max-width: 520px) {
  .input {
    font-size: 16px;
  }

  .back-button span {
    display: none;
  }

  .topbar-project-badge {
    display: none;
  }

  .invite-controls,
  .gitlab-controls {
    display: grid;
    grid-template-columns: 1fr;
  }

  .identifier-row {
    flex-wrap: wrap;
  }

  .identifier-row .input {
    max-width: none;
  }

  .action-row-panel,
  .danger-panel {
    flex-direction: column;
    align-items: flex-start;
  }

  .action-row-panel .btn-secondary,
  .danger-panel .btn-danger,
  .section-actions .btn-primary {
    width: 100%;
  }

  .gitlab-repository-row {
    align-items: flex-start;
    flex-direction: column;
  }

  .gitlab-repository-actions {
    width: 100%;
    justify-content: flex-end;
  }
}
</style>
