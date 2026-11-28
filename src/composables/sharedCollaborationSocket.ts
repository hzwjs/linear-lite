import { HocuspocusProviderWebsocket } from '@hocuspocus/provider'
import { AUTH_SESSION_CHANGED_EVENT, JWT_STORAGE_KEY, USER_STORAGE_KEY } from '../services/api/constants'

const IDLE_CLOSE_MS = 15_000

type SharedSocket = {
  key: string
  socket: HocuspocusProviderWebsocket
  leases: Set<symbol>
  idleTimer: ReturnType<typeof setTimeout> | null
}

let shared: SharedSocket | null = null
const lastWebsocketUrlByUser = new Map<number, string>()

export function destroySharedCollaborationSocket() {
  if (shared == null) return
  if (shared.idleTimer != null) clearTimeout(shared.idleTimer)
  shared.socket.destroy()
  shared = null
}

function clearSharedCollaborationState() {
  lastWebsocketUrlByUser.clear()
  destroySharedCollaborationSocket()
}

export function resetSharedCollaborationSocket(websocketUrl: string, userId: number) {
  const key = `${userId}:${websocketUrl}`
  if (shared != null && shared.key === key) {
    destroySharedCollaborationSocket()
  }
}

if (typeof window !== 'undefined') {
  window.addEventListener(AUTH_SESSION_CHANGED_EVENT, clearSharedCollaborationState)
  window.addEventListener('storage', (event) => {
    if (event.key === JWT_STORAGE_KEY || event.key === USER_STORAGE_KEY) clearSharedCollaborationState()
  })
}

export function acquireSharedCollaborationSocket(websocketUrl: string, userId: number) {
  lastWebsocketUrlByUser.set(userId, websocketUrl)
  const key = `${userId}:${websocketUrl}`
  if (shared != null && shared.key !== key) destroySharedCollaborationSocket()
  if (shared == null) {
    shared = {
      key,
      socket: new HocuspocusProviderWebsocket({ url: websocketUrl }),
      leases: new Set(),
      idleTimer: null,
    }
  }
  const current = shared
  if (current.idleTimer != null) clearTimeout(current.idleTimer)
  current.idleTimer = null
  const lease = Symbol('collaboration room')
  current.leases.add(lease)
  let released = false
  return {
    socket: current.socket,
    release() {
      if (released) return
      released = true
      current.leases.delete(lease)
      if (current.leases.size > 0 || shared !== current) return
      // Keep the transport through a document switch; close it after the idle window.
      current.idleTimer = setTimeout(() => {
        if (shared === current && current.leases.size === 0) destroySharedCollaborationSocket()
      }, IDLE_CLOSE_MS)
    },
  }
}

/** 在挂载编辑器前提前建立或保持共享 WebSocket 传输，让 TCP/TLS/WS 握手与 HTTP 请求并行。 */
export function warmSharedCollaborationSocket(websocketUrl: string | undefined | null, userId: number | undefined | null) {
  if (!websocketUrl || userId == null || typeof WebSocket === 'undefined') return
  const lease = acquireSharedCollaborationSocket(websocketUrl, userId)
  lease.release()
}

/** 若当前账号此前已建立过协作通道，则使用已知地址立即预热 WebSocket，无需等待 session 返回。 */
export function warmKnownCollaborationSocket(userId: number | undefined | null) {
  if (userId == null) return
  const websocketUrl = lastWebsocketUrlByUser.get(userId)
  if (websocketUrl) warmSharedCollaborationSocket(websocketUrl, userId)
}
