import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createPinia, setActivePinia } from 'pinia'
import { JWT_STORAGE_KEY, USER_STORAGE_KEY } from '../services/api/constants'
import { notificationsApi } from '../services/api/notifications'
import { useAuthStore } from './authStore'
import { useNotificationStore } from './notificationStore'

vi.mock('../services/api/notifications', () => ({
  notificationsApi: {
    unreadCount: vi.fn().mockResolvedValue(0),
    list: vi.fn().mockResolvedValue([])
  }
}))
vi.mock('../services/api/auth', () => ({
  authApi: { startDocumentAssetSession: vi.fn().mockResolvedValue(undefined), logout: vi.fn().mockResolvedValue(undefined) }
}))

function tokenFor(id: number) { return `header.${btoa(JSON.stringify({ sub: String(id) }))}.signature` }

const SSE_RECONNECT_INITIAL_MS = 1000

let instances: MockEventSource[] = []

class MockEventSource {
  url: string
  listeners = new Map<string, () => void>()
  onerror: ((ev: Event) => void) | null = null
  addEventListener(_type: string, cb: () => void) {
    this.listeners.set(_type, cb)
    if (_type === 'open') {
      queueMicrotask(() => cb())
    }
  }
  close = vi.fn()
  constructor(url: string) {
    this.url = url
    instances.push(this)
  }
}

describe('notificationStore SSE', () => {
  beforeEach(() => {
    localStorage.clear()
    localStorage.setItem(JWT_STORAGE_KEY, tokenFor(1))
    localStorage.setItem(USER_STORAGE_KEY, JSON.stringify({ id: 1, username: 'tester' }))
    vi.useFakeTimers({ shouldAdvanceTime: true })
    instances = []
    vi.stubGlobal('EventSource', MockEventSource)
    setActivePinia(createPinia())
  })

  afterEach(() => {
    vi.unstubAllGlobals()
    vi.restoreAllMocks()
    vi.useRealTimers()
  })

  it('releases background connections and catches up on visibility until the subscriber leaves', async () => {
    const visibility = vi.spyOn(document, 'visibilityState', 'get').mockReturnValue('hidden')
    const unread = vi.mocked(notificationsApi.unreadCount)
    unread.mockClear()
    const dispose = useNotificationStore().subscribe()
    expect(instances).toHaveLength(0)

    visibility.mockReturnValue('visible')
    document.dispatchEvent(new Event('visibilitychange'))
    expect(instances).toHaveLength(1)
    expect(unread).toHaveBeenCalledTimes(1)
    visibility.mockReturnValue('hidden')
    document.dispatchEvent(new Event('visibilitychange'))
    expect(instances[0]!.close).toHaveBeenCalledOnce()
    instances[0]!.onerror?.(new Event('error'))
    await vi.advanceTimersByTimeAsync(SSE_RECONNECT_INITIAL_MS)
    expect(instances).toHaveLength(1)

    visibility.mockReturnValue('visible')
    document.dispatchEvent(new Event('visibilitychange'))
    expect(instances).toHaveLength(2)
    expect(unread).toHaveBeenCalledTimes(2)
    dispose()
    expect(instances[1]!.close).toHaveBeenCalledOnce()
    document.dispatchEvent(new Event('visibilitychange'))
    expect(instances).toHaveLength(2)
  })

  it('invalidates in-flight notification reads when project visibility changes', async () => {
    const store = useNotificationStore()
    store.connectStream()
    const row = { id: 7, type: 'assignment', taskKey: 'T-1', projectId: 2, commentId: null,
      summary: 'Archived', readAt: null, createdAt: '' }
    let resolveCount!: (count: number) => void
    let resolveList!: (rows: typeof row[]) => void
    vi.mocked(notificationsApi.unreadCount).mockReturnValueOnce(new Promise(resolve => { resolveCount = resolve }))
    vi.mocked(notificationsApi.list).mockReturnValueOnce(new Promise(resolve => { resolveList = resolve }))
    store.items = [row]
    store.unreadCount = 1
    const stale = Promise.all([store.refreshUnread(), store.fetchList()])
    instances[0]!.listeners.get('notification-visibility')!()
    await Promise.resolve()
    resolveCount(1)
    resolveList([row])
    await stale
    expect(store.items).toEqual([])
    expect(store.unreadCount).toBe(0)
    expect(store.loading).toBe(false)
    store.disconnectStream()
  })

  it('schedules reconnect after EventSource error', async () => {
    const dispose = useNotificationStore().subscribe()
    await Promise.resolve()
    await Promise.resolve()
    expect(instances.length).toBe(1)

    instances[0]!.onerror?.(new Event('error'))
    await vi.advanceTimersByTimeAsync(SSE_RECONNECT_INITIAL_MS)
    expect(instances.length).toBe(2)
    dispose()
  })

  it('cancels pending reconnect on logout', async () => {
    setActivePinia(createPinia())
    const auth = useAuthStore()
    auth.setSession(tokenFor(1), 1, 'tester')
    const dispose = useNotificationStore().subscribe()
    await Promise.resolve()
    await Promise.resolve()
    expect(instances.length).toBe(1)

    instances[0]!.onerror?.(new Event('error'))
    auth.logout()
    await vi.advanceTimersByTimeAsync(120_000)
    expect(instances.length).toBe(1)
    dispose()
  })

  it('does not reconnect using another account token before the storage event', async () => {
    const notifications = useNotificationStore()
    const dispose = notifications.subscribe()
    await Promise.resolve()
    expect(instances).toHaveLength(1)
    localStorage.setItem(JWT_STORAGE_KEY, tokenFor(2))
    notifications.connectStream()
    expect(instances).toHaveLength(1)
    expect(instances[0]!.close).toHaveBeenCalled()
    expect(useAuthStore().currentUser).toBeNull()
    dispose()
  })
})
