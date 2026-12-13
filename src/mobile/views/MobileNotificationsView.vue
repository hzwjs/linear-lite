<script setup lang="ts">
import { Bell, CheckCheck, ChevronRight } from 'lucide-vue-next'
import { onMounted } from 'vue'
import { useI18n } from 'vue-i18n'
import { useProjectStore } from '../../store/projectStore'
import { displayTaskKey } from '../../utils/taskRoute'
import { useNotificationStore } from '../../store/notificationStore'
import MobileEmptyState from '../components/MobileEmptyState.vue'
import { BEIJING_TIME_ZONE } from '../../utils/beijingTime'

const emit = defineEmits<{ open: [taskKey: string, projectId: number] }>()
const store = useNotificationStore()
const projects = useProjectStore()
const { t } = useI18n()

function dateLabel(value: string) {
  const date = new Date(value)
  return new Intl.DateTimeFormat('zh-CN', { timeZone: BEIJING_TIME_ZONE, month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit' }).format(date)
}

async function openNotification(id: number, taskKey: string, projectId: number, readAt: string | null) {
  if (!readAt) await store.markRead(id)
  emit('open', taskKey, projectId)
}

onMounted(() => store.fetchList())
</script>

<template>
  <main class="mobile-notifications">
    <header class="mobile-screen-header">
      <h1>通知</h1>
      <button v-if="store.items.some((item) => !item.readAt)" type="button" class="mobile-header-action" @click="store.markAllRead()">
        <CheckCheck :size="18" />全部已读
      </button>
    </header>

    <div v-if="store.loading" class="mobile-loading-list"><div v-for="n in 4" :key="n" class="mobile-loading-row" /></div>
    <MobileEmptyState v-else-if="store.items.length === 0" title="没有新通知" />
    <section v-else class="mobile-notification-list">
      <button
        v-for="item in store.items"
        :key="item.id"
        type="button"
        class="mobile-notification-row"
        :class="{ unread: !item.readAt }"
        @click="openNotification(item.id, item.taskKey, item.projectId, item.readAt)"
      >
        <span class="mobile-notification-icon"><Bell :size="18" /></span>
        <span class="mobile-notification-copy">
          <strong>{{ item.summary || '任务有新的动态' }}</strong>
          <span v-if="item.type === 'assignment'">{{ t('notifications.assignedIssue', { key: displayTaskKey(item.taskKey, item.projectId === projects.personalProject?.id) }) }} · {{ dateLabel(item.createdAt) }}</span>
          <span v-else-if="item.type === 'mention'">{{ t('notifications.mentionInIssue', { key: displayTaskKey(item.taskKey, item.projectId === projects.personalProject?.id) }) }} · {{ dateLabel(item.createdAt) }}</span>
        </span>
        <span v-if="!item.readAt" class="mobile-unread-dot" aria-label="未读" />
        <ChevronRight :size="17" aria-hidden="true" />
      </button>
    </section>
  </main>
</template>
