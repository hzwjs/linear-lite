import { defineStore } from 'pinia'
import { ref, watch } from 'vue'
import { notificationsApi, type InAppNotificationDto } from '../services/api/notifications'
import { useAuthStore } from './authStore'

function streamUrl(token: string): string {
  const q = new URLSearchParams({ access_token: token })
  return `${typeof window !== 'undefined' ? window.location.origin : ''}/api/me/notifications/stream?${q.toString()}`
}

const SSE_RECONNECT_INITIAL_MS = 1000
const SSE_RECONNECT_CAP_MS = 30_000

export const useNotificationStore = defineStore('notificationStore', () => {
  const unreadCount = ref(0)
  const items = ref<InAppNotificationDto[]>([])
  const loading = ref(false)
  let eventSource: EventSource | null = null
  let reconnectTimer: ReturnType<typeof setTimeout> | null = null
  let reconnectBackoffMs = SSE_RECONNECT_INITIAL_MS
  let unreadRevision = 0
  let listRevision = 0

  function clearReconnectSchedule() {
    if (reconnectTimer != null) {
      clearTimeout(reconnectTimer)
      reconnectTimer = null
    }
  }

  function closeEventSourceOnly() {
    if (eventSource) {
      eventSource.close()
      eventSource = null
    }
  }

  function disconnectStream() {
    clearReconnectSchedule()
    reconnectBackoffMs = SSE_RECONNECT_INITIAL_MS
    closeEventSourceOnly()
  }

  function scheduleReconnect() {
    clearReconnectSchedule()
    const token = authStore.getConsistentAccessToken()
    if (!token) return
    const delay = reconnectBackoffMs
    reconnectBackoffMs = Math.min(reconnectBackoffMs * 2, SSE_RECONNECT_CAP_MS)
    reconnectTimer = setTimeout(() => {
      reconnectTimer = null
      connectStream()
    }, delay)
  }

  function connectStream() {
    clearReconnectSchedule()
    closeEventSourceOnly()
    const token = authStore.getConsistentAccessToken()
    if (!token) return
    try {
      const es = new EventSource(streamUrl(token))
      eventSource = es
      es.addEventListener('open', () => {
        reconnectBackoffMs = SSE_RECONNECT_INITIAL_MS
      })
      es.addEventListener('notification', () => {
        void refreshUnread()
      })
      es.addEventListener('notification-visibility', () => {
        if (eventSource !== es) return
        items.value = []
        void refreshUnread()
        void fetchList()
      })
      es.onerror = () => {
        if (eventSource !== es) return
        es.close()
        eventSource = null
        scheduleReconnect()
      }
    } catch {
      closeEventSourceOnly()
      scheduleReconnect()
    }
  }

  async function refreshUnread() {
    const revision = ++unreadRevision
    try {
      const count = await notificationsApi.unreadCount()
      if (revision === unreadRevision) unreadCount.value = count
    } catch {
      if (revision === unreadRevision) unreadCount.value = 0
    }
  }

  async function fetchList() {
    const revision = ++listRevision
    loading.value = true
    try {
      const rows = await notificationsApi.list({ limit: 40 })
      if (revision === listRevision) items.value = rows
    } catch {
      if (revision === listRevision) items.value = []
    } finally {
      if (revision === listRevision) loading.value = false
    }
  }

  async function markRead(id: number) {
    await notificationsApi.markRead(id)
    await refreshUnread()
    const row = items.value.find((x) => x.id === id)
    if (row) row.readAt = new Date().toISOString()
  }

  async function markAllRead() {
    await notificationsApi.markAllRead()
    await refreshUnread()
    for (const row of items.value) {
      row.readAt = row.readAt ?? new Date().toISOString()
    }
  }

  const authStore = useAuthStore()
  function subscribe() {
    // 后台标签页释放同源 HTTP 连接，回到前台时补取未读数。
    function syncVisibility() {
      if (document.visibilityState !== 'visible') {
        disconnectStream()
        return
      }
      void refreshUnread()
      connectStream()
    }
    document.addEventListener('visibilitychange', syncVisibility)
    syncVisibility()
    return () => {
      document.removeEventListener('visibilitychange', syncVisibility)
      disconnectStream()
    }
  }

  watch(
    () => authStore.currentUser?.id,
    () => {
      disconnectStream()
      unreadRevision++
      listRevision++
      loading.value = false
      unreadCount.value = 0
      items.value = []
    },
    { flush: 'sync' }
  )

  return {
    unreadCount,
    items,
    loading,
    refreshUnread,
    fetchList,
    subscribe,
    connectStream,
    disconnectStream,
    markRead,
    markAllRead
  }
})
