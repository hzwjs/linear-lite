<script setup lang="ts">
import { computed, ref } from 'vue'
import { useI18n } from 'vue-i18n'
import { Archive, ArchiveRestore, FileText, Folder, FolderArchive, Pin, PinOff, Plus, Search, Settings } from 'lucide-vue-next'
import { useProjectStore } from '../store/projectStore'
import { useAuthStore } from '../store/authStore'
import { toApiError } from '../services/api'
import type { Project } from '../types/domain'
import CreateProjectModal from '../components/CreateProjectModal.vue'
import WorkspaceDialog from '../components/WorkspaceDialog.vue'

defineProps<{ mobile?: boolean }>()
const store = useProjectStore()
const auth = useAuthStore()
const { t } = useI18n()
const query = ref('')
const archived = ref(false)
const confirming = ref<Project | null>(null)
const creating = ref(false)
const busy = ref(false)
const error = ref('')
const notice = ref('')
const rows = computed(() => {
  const needle = query.value.trim().toLocaleLowerCase()
  const source = archived.value ? store.archivedProjects : store.standardProjects
  return source.filter(p => p.name.toLocaleLowerCase().includes(needle) || p.identifier.toLocaleLowerCase().includes(needle))
})

function switchList(showArchived: boolean) {
  archived.value = showArchived
  notice.value = ''
  error.value = ''
}

async function run(action: () => Promise<unknown>) {
  if (busy.value) return
  busy.value = true
  error.value = ''
  notice.value = ''
  try {
    await action()
  } catch (reason) {
    error.value = toApiError(reason).message
  } finally {
    busy.value = false
  }
}

function archive(project: Project, next: boolean) {
  if (auth.currentUser?.id !== project.creatorId) return
  void run(async () => {
    await store.setArchived(project.id, next)
    confirming.value = null
    notice.value = t(next ? 'projectDirectory.archivedDone' : 'projectDirectory.restored', { name: project.name })
  })
}
</script>

<template>
  <section class="directory" aria-labelledby="project-directory-heading">
    <header>
      <h1 id="project-directory-heading">{{ t('projectDirectory.heading') }}</h1>
      <button type="button" class="new" @click="creating = true">
        <Plus aria-hidden="true" />{{ t('sidebar.newProjectTitle') }}
      </button>
    </header>
    <div class="tray">
      <div class="tools">
        <div class="views" role="group" :aria-label="t('sidebar.projects')">
          <button type="button" :aria-pressed="!archived" @click="switchList(false)">
            {{ t('projectDirectory.active') }} <span>{{ store.standardProjects.length }}</span>
          </button>
          <button type="button" :aria-pressed="archived" @click="switchList(true)">
            {{ t('projectDirectory.archived') }} <span>{{ store.archivedProjects.length }}</span>
          </button>
        </div>
        <label class="search">
          <Search aria-hidden="true" />
          <input v-model="query" type="search" :placeholder="t('projectDirectory.filter')" :aria-label="t('projectDirectory.filter')" />
        </label>
      </div>

      <p v-if="store.loadFailed" role="alert">
        {{ t('projectDirectory.loadFailed') }}
        <button type="button" :disabled="busy" @click="run(store.fetchProjects)">{{ t('common.retry') }}</button>
      </p>
      <p v-else-if="!confirming && error" role="alert">{{ error }}</p>
      <p v-else-if="notice" role="status">{{ notice }}</p>
      <div class="surface" :aria-busy="busy || !store.loaded">
        <p v-if="!store.loaded" class="empty">{{ t('common.loading') }}</p>
        <p v-else-if="!rows.length" class="empty">
          <FolderArchive v-if="archived" aria-hidden="true" /><Folder v-else aria-hidden="true" />
          {{ t(query.trim() ? 'projectDirectory.noMatch' : archived ? 'projectDirectory.noArchive' : 'projectDirectory.empty') }}
        </p>
        <ul v-else>
          <li v-for="project in rows" :key="project.id">
            <RouterLink class="project" :to="`/projects/${project.id}/tasks`" :aria-label="t('projectDirectory.projectTasks', { name: project.name })">
              <FolderArchive v-if="archived" aria-hidden="true" /><Folder v-else aria-hidden="true" />
              <strong :title="project.name">{{ project.name }}</strong>
              <code>{{ project.identifier }}</code>
            </RouterLink>
            <span v-if="archived" class="annotation">{{ t('projectDirectory.readOnly') }}</span>
            <span v-else-if="project.creatorId === auth.currentUser?.id" class="annotation">{{ t('projectDirectory.owner') }}</span>
            <div class="actions">
              <RouterLink :to="`/projects/${project.id}/documents`" :title="t('sidebar.documents')"
                :aria-label="t('projectDirectory.projectDocs', { name: project.name })"><FileText aria-hidden="true" /></RouterLink>
              <template v-if="!archived">
                <button type="button" :disabled="busy" :aria-pressed="project.pinned"
                  :title="t(project.pinned ? 'projectDirectory.unpin' : 'projectDirectory.pin')"
                  :aria-label="project.name + ' · ' + t(project.pinned ? 'projectDirectory.unpin' : 'projectDirectory.pin')"
                  @click="run(() => store.setPinned(project.id, !project.pinned))">
                  <Pin v-if="project.pinned" fill="currentColor" aria-hidden="true" /><PinOff v-else aria-hidden="true" />
                </button>
                <RouterLink v-if="!mobile" :to="`/projects/${project.id}/settings`" :title="t('sidebar.projectSettings')"
                  :aria-label="project.name + ' · ' + t('sidebar.projectSettings')"><Settings aria-hidden="true" /></RouterLink>
              </template>
              <template v-if="project.creatorId === auth.currentUser?.id">
                <button v-if="archived" type="button" :disabled="busy" @click="archive(project, false)">
                  <ArchiveRestore aria-hidden="true" />{{ t('projectDirectory.restore') }}
                </button>
                <button v-else type="button" :disabled="busy" @click="error = ''; confirming = project">
                  <Archive aria-hidden="true" />{{ t('projectDirectory.archive') }}
                </button>
              </template>
            </div>
          </li>
        </ul>
      </div>
    </div>
    <CreateProjectModal :open="creating" @close="creating = false" @created="query = ''; switchList(false)" />
    <WorkspaceDialog v-if="confirming" :heading="t('projectDirectory.archiveTitle', { name: confirming.name })"
      :action="t(busy ? 'projectDirectory.saving' : 'projectDirectory.archive')" :pending="busy" :error="error"
      @close="confirming = null; error = ''" @confirm="archive(confirming, true)">
      <p>{{ t('projectDirectory.archiveBody') }}</p>
    </WorkspaceDialog>
  </section>
</template>

<style scoped>
.directory {
  --directory-inset: clamp(12px, 2vw, 24px);
  --row-inset: 16px;
  --tool-size: 34px;
  --tool-icon: 16px;
  --gap: 10px;
  --row-size: 56px;
  --search-size: 248px;
  flex: 1;
  display: flex;
  flex-direction: column;
  gap: var(--gap);
  min-width: 0;
  min-height: 0;
  padding: var(--directory-inset);
  padding-bottom: max(var(--directory-inset), env(safe-area-inset-bottom));
  background: var(--color-bg-base);
  color: var(--color-text-primary);
  font-size: var(--font-size-body);
}
header, .tools, .views, .actions, .search, li, button, a {
  display: flex;
  align-items: center;
  gap: var(--gap);
}
header, .tools { justify-content: space-between; flex-wrap: wrap; }
header { min-height: var(--header-height); }
h1, ul, p { margin: 0; padding: 0; }
h1 { font-size: 1.45em; letter-spacing: -.02em; font-weight: var(--font-weight-semibold); }
svg { width: var(--tool-icon); height: var(--tool-icon); flex-shrink: 0; }
.tray {
  flex: 1;
  min-height: 0;
  display: flex;
  flex-direction: column;
  gap: var(--gap);
  padding: var(--gap);
  background: var(--color-bg-tray);
  border: 1px solid var(--color-border-specular);
  border-radius: var(--radius-tray);
}
.views, .actions { gap: var(--control-padding-y); }
button, a {
  color: var(--color-text-secondary);
  min-width: var(--tool-size);
  min-height: var(--tool-size);
  border-radius: var(--radius-sm);
  justify-content: center;
  text-decoration: none;
  font-size: inherit;
  transition: background var(--transition-fast);
}
.directory button { min-height: var(--tool-size); }
.directory .new, .directory .views button, .directory .actions button:not([aria-pressed]) {
  padding-inline: var(--control-padding-x);
}
button:disabled { opacity: .5; }
.actions > :hover, .views button:hover { background: var(--color-bg-active); }
.new, .new:hover { background: var(--color-accent); color: var(--color-text-on-accent); }
.new:hover { background: var(--color-accent-hover); }
.views button[aria-pressed="true"], .search, .surface {
  background: var(--color-bg-elevated);
  color: var(--color-text-primary);
  box-shadow: var(--shadow-subtle);
}
.views span, code, .annotation { font-size: var(--font-size-caption); color: var(--color-text-secondary); }
.views span { font-variant-numeric: tabular-nums; }
.search {
  padding-inline: var(--control-padding-x);
  border-radius: var(--radius-sm);
  min-height: var(--tool-size);
  width: min(100%, var(--search-size));
  color: var(--color-text-secondary);
}
.search:focus-within { outline: 2px solid var(--color-focus-ring); }
.search input { width: 100%; min-width: 0; outline: none; }
.surface { flex: 1; min-height: 0; overflow: auto; border-radius: var(--radius-lg); }
li { min-height: var(--row-size); padding: var(--control-padding-y) var(--row-inset); }
li + li { border-top: 1px solid var(--color-border-subtle); }
li:hover { background: var(--color-bg-hover); }
.project { min-width: 0; flex: 1; justify-content: flex-start; color: var(--color-text-primary); }
.project strong { font-weight: var(--font-weight-medium); overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.project:hover strong { text-decoration: underline; }
.actions [aria-pressed="true"] { color: var(--color-accent); }
.empty { display: grid; justify-items: center; gap: var(--gap); margin: 10vh auto; color: var(--color-text-secondary); }
[role="alert"] { color: var(--color-danger); }
[role="status"] { color: var(--color-success); }
@media (max-width: 1099px), (pointer: coarse) {
  .directory { --tool-size: 44px; --row-inset: 10px; --tool-icon: 18px; font-size: 15px; }
}
@media (max-width: 680px) {
  .search { width: 100%; }
  li { flex-wrap: wrap; gap: 0; }
  .project { flex-basis: 100%; }
  .actions { margin-left: auto; }
  .annotation { display: none; }
  .search input { font-size: 16px; }
}
@media (prefers-reduced-motion: reduce) {
  button, a { transition: none; }
}
</style>
