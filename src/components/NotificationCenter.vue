<script setup lang="ts">
import { ref, watch, onUnmounted } from 'vue'
import { useRouter } from 'vue-router'
import { useI18n } from 'vue-i18n'
import { Bell } from 'lucide-vue-next'
import { useNotificationStore } from '../store/notificationStore'
import { useProjectStore } from '../store/projectStore'
import { buildTaskRoute, displayTaskKey } from '../utils/taskRoute'
import { bodyToPlainText } from '../utils/blockNoteHtml'

const { t } = useI18n()
const router = useRouter()
const store = useNotificationStore()
const projectStore = useProjectStore()

const open = ref(false)
const rootRef = ref<HTMLElement | null>(null)

watch(open, (v) => {
  if (v) void store.fetchList()
})

function toggle() {
  open.value = !open.value
}

function onClickOutside(ev: MouseEvent) {
  const el = rootRef.value
  if (!el || !open.value) return
  if (!el.contains(ev.target as Node)) open.value = false
}

function detachClickOutside() {
  document.removeEventListener('click', onClickOutside, true)
}

watch(open, (v) => {
  if (v) document.addEventListener('click', onClickOutside, true)
  else detachClickOutside()
})

onUnmounted(() => {
  detachClickOutside()
})

async function onItemClick(id: number, taskKey: string, projectId: number) {
  await store.markRead(id)
  open.value = false
  await router.push(buildTaskRoute(taskKey, projectId, projectStore.personalProject?.id))
}

async function onMarkAll() {
  await store.markAllRead()
}
</script>

<template>
  <div ref="rootRef" class="notification-center">
    <button
      type="button"
      class="notification-bell"
      :aria-label="t('notifications.title')"
      :title="t('notifications.title')"
      @click.stop="toggle"
    >
      <Bell class="notification-bell-icon" />
      <span v-if="store.unreadCount > 0" class="notification-badge">{{ store.unreadCount > 99 ? '99+' : store.unreadCount }}</span>
    </button>
    <div v-if="open" class="notification-dropdown" role="menu">
      <div class="notification-dropdown-head">
        <span>{{ t('notifications.title') }}</span>
        <button type="button" class="notification-mark-all" @click="onMarkAll">
          {{ t('notifications.markAllRead') }}
        </button>
      </div>
      <div v-if="store.loading" class="notification-empty">{{ t('common.loading') }}</div>
      <div v-else-if="!store.items.length" class="notification-empty">{{ t('notifications.empty') }}</div>
      <ul v-else class="notification-list">
        <li v-for="n in store.items" :key="n.id">
          <button
            type="button"
            class="notification-item"
            :class="{ unread: !n.readAt }"
            @click="onItemClick(n.id, n.taskKey, n.projectId)"
          >
            <span v-if="n.type === 'assignment'" class="notification-item-type">{{ t('notifications.assignedIssue', { key: displayTaskKey(n.taskKey, n.projectId === projectStore.personalProject?.id) }) }}</span>
            <span v-else-if="n.type === 'mention'" class="notification-item-type">{{ t('notifications.mentionInIssue', { key: displayTaskKey(n.taskKey, n.projectId === projectStore.personalProject?.id) }) }}</span>
            <span v-if="n.summary" class="notification-item-summary">{{ n.type === 'mention' ? bodyToPlainText(n.summary) : n.summary }}</span>
          </button>
        </li>
      </ul>
    </div>
  </div>
</template>

<style scoped>
.notification-center {
  position: relative;
}
.notification-bell {
  position: relative;
  display: flex;
  align-items: center;
  justify-content: center;
  width: 32px;
  height: 32px;
  padding: 0;
  border: none;
  border-radius: 6px;
  background: transparent;
  color: var(--color-text-muted, #888);
  cursor: pointer;
}
.notification-bell:hover {
  background: var(--color-bg-hover, rgba(0, 0, 0, 0.06));
  color: var(--color-text, #111);
}
.notification-bell-icon {
  width: 18px;
  height: 18px;
}
.notification-badge {
  position: absolute;
  top: 2px;
  right: 2px;
  min-width: 16px;
  height: 16px;
  padding: 0 4px;
  border-radius: 8px;
  background: var(--color-accent);
  color: var(--color-text-on-accent);
  font-size: 10px;
  font-weight: 600;
  line-height: 16px;
  text-align: center;
}
.notification-dropdown {
  position: absolute;
  top: calc(100% + 6px);
  left: 0;
  z-index: 200;
  width: min(360px, 90vw);
  max-height: 420px;
  overflow: auto;
  border-radius: var(--radius-lg);
  border: 1px solid var(--color-border);
  background: var(--color-bg-elevated);
  box-shadow: var(--shadow-popover);
}
.notification-dropdown-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  padding: 10px 12px;
  font-size: var(--font-size-body);
  font-weight: var(--font-weight-semibold);
  color: var(--color-text-primary);
  border-bottom: 1px solid var(--color-border-subtle);
}
.notification-mark-all {
  border: none;
  background: none;
  color: var(--color-accent-text);
  font-size: var(--font-size-caption);
  cursor: pointer;
}
.notification-empty {
  padding: 20px 12px;
  font-size: var(--font-size-body);
  color: var(--color-text-muted);
  text-align: center;
}
.notification-list {
  list-style: none;
  margin: 0;
  padding: 0;
}
.notification-item {
  display: flex;
  flex-direction: column;
  align-items: flex-start;
  width: 100%;
  padding: 10px 12px;
  border: none;
  border-bottom: 1px solid var(--color-border-subtle);
  background: transparent;
  text-align: left;
  cursor: pointer;
  font-size: var(--font-size-body);
}
.notification-item:hover {
  background: var(--color-bg-hover);
}
.notification-item.unread {
  background: var(--color-bg-subtle);
}
.notification-item-type {
  font-weight: var(--font-weight-semibold);
  color: var(--color-text-primary);
}
.notification-item-summary {
  margin-top: 4px;
  color: var(--color-text-secondary);
  display: -webkit-box;
  -webkit-line-clamp: 2;
  -webkit-box-orient: vertical;
  overflow: hidden;
}
</style>
