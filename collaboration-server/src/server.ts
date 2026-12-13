import { createHash, timingSafeEqual } from 'node:crypto'
import type { IncomingMessage, ServerResponse } from 'node:http'
import { isTransactionOrigin, Server, type Document } from '@hocuspocus/server'
import * as Y from 'yjs'
import { encodeDocument, extractImageAssetIdsFromYDoc, materializeAndInspect, materializeAndInspectDoc } from './document-codec.js'
import { JavaCollaborationClient } from './java-client.js'
import { KeyedSerialQueue } from './serial-queue.js'
import { isDocumentUpdateSyncType, isEmptyYjsUpdate } from './sync-message.js'
import { parseRoomName, roomName, type CollaborationConfig, type ContentFormat, type DocumentRoomContext, type RoomState, type StoredRoomState } from './types.js'

type RoomRuntime = RoomState & {
  stateBase64: string
  persistedCounters: Record<string, number>
  lastEditorId: number | null
  validationState: Y.Doc
  validatedImageAssetIds?: Set<number>
  retired?: boolean
}

const transitionOperations = ['archive', 'unarchive', 'delete', 'move_project', 'archive_project'] as const
type TransitionOperation = typeof transitionOperations[number]

type TransitionFence = {
  transitionId: string
  documentId: number
  epoch: string
  nextEpoch: string
  operation: TransitionOperation
  deadlineEpochMs: number
  inFlight: number
}

type CommandRequest = {
  operationId: string
  actorId: number
  epoch: string
  expectedVersion: number
  type: 'replace' | 'restore'
  contentFormat: ContentFormat
  content: string
  title?: string
}

type EncodeInput = { contentFormat: ContentFormat; content: string; key?: string }
type CloseRoomInput = { epoch: string; nextEpoch: string; operation: TransitionOperation; transitionId: string; deadlineEpochMs: number }

export class CollaborationNode {
  readonly httpServer: Server<DocumentRoomContext>
  readonly java: JavaCollaborationClient
  private readonly runtime = new Map<string, RoomRuntime>()
  private readonly roomLocks = new KeyedSerialQueue()
  private readonly validationQueues = new KeyedSerialQueue()
  private readonly persistenceQueues = new KeyedSerialQueue()
  private readonly transitionFences = new Map<number, TransitionFence>()
  private readonly inFlightByDocument = new Map<number, number>()
  private readonly inFlightWaiters = new Map<number, Array<() => void>>()
  private readonly prefetchedStates = new Map<string, { state: StoredRoomState; expiresAt: number }>()
  private readonly idleUnloadTimers = new Map<string, ReturnType<typeof setTimeout>>()
  private readonly forcedUnloadRooms = new Set<string>()
  private readonly idleRoomTtlMs: number
  private readonly maxIdleRooms: number

  constructor(readonly config: CollaborationConfig) {
    this.idleRoomTtlMs = config.idleRoomTtlMs ?? 45_000
    this.maxIdleRooms = config.maxIdleRooms ?? 50
    this.java = new JavaCollaborationClient(config)
    this.httpServer = new Server<DocumentRoomContext>({
      address: config.host,
      port: config.port,
      quiet: true,
      stopOnSignals: false,
      debounce: config.persistenceDebounceMs,
      maxDebounce: Math.max(1000, config.persistenceDebounceMs * 4),
      onAuthenticate: async ({ documentName, token }) => {
        this.cancelIdleUnload(documentName)
        await this.reconcileRoomFence(documentName)
        this.assertRoomNotFenced(documentName)
        if (this.runtime.get(documentName)?.retired) {
          throw new Error('Collaboration room is refreshing after a state conflict')
        }
        // 冷房间在鉴权时顺带拉取持久状态，消除 onLoadDocument 的第二次串行 HTTP 往返；热房间仅走无 BLOB 轻量鉴权。
        const needsState = !this.httpServer.hocuspocus.documents.has(documentName)
        const authorized = await this.readBeforeTransition(documentName,
          () => this.java.authorize(token, documentName, needsState))
        this.assertRoomNotFenced(documentName)
        if (authorized.archived || roomName(authorized.documentId, authorized.epoch) !== documentName) {
          throw new Error('Collaboration session is no longer valid')
        }
        if (needsState && authorized.stateBase64 != null && authorized.commitSeq != null) {
          this.prefetchedStates.set(documentName, {
            state: {
              stateBase64: authorized.stateBase64,
              commitSeq: authorized.commitSeq,
              version: authorized.version,
              contentFormat: authorized.contentFormat,
            },
            expiresAt: Date.now() + 10_000,
          })
        }
        const { stateBase64: _stateBase64, commitSeq: _commitSeq, ...context } = authorized
        return context
      },
      onTokenSync: async ({ documentName, token, context }) => {
        await this.reconcileRoomFence(documentName)
        this.assertRoomNotFenced(documentName)
        const refreshed = await this.readBeforeTransition(documentName,
          () => this.java.authorize(token, documentName, false))
        this.assertRoomNotFenced(documentName)
        if (refreshed.sessionId !== context.sessionId || refreshed.epoch !== context.epoch || refreshed.archived) {
          throw new Error('Collaboration session expired or changed')
        }
        const { stateBase64: _stateBase64, commitSeq: _commitSeq, ...nextContext } = refreshed
        return nextContext
      },
      onLoadDocument: async ({ document, documentName }) => {
        this.cancelIdleUnload(documentName)
        await this.reconcileRoomFence(documentName)
        this.assertRoomNotFenced(documentName)
        const { documentId, epoch } = parseRoomName(documentName)
        const prefetched = this.consumePrefetchedState(documentName)
        const stored = prefetched ?? await this.readBeforeTransition(documentName,
          () => this.java.loadState(documentId, epoch))
        this.assertRoomNotFenced(documentName)
        const state: RoomState = {
          documentId,
          epoch,
          roomName: documentName,
          contentFormat: stored.contentFormat,
          commitSeq: stored.commitSeq,
          version: stored.version,
        }
        Y.applyUpdate(document, Buffer.from(stored.stateBase64, 'base64'))
        // Use the loaded Y.Doc as the baseline since decoding can change the binary representation.
        const runtime = this.getOrCreateRuntime(state, Y.encodeStateAsUpdate(document), true, document)
        document.on('update', (_update, origin) => {
          if (!isTransactionOrigin(origin)) return
          if (origin.source === 'connection') runtime.lastEditorId = origin.connection.context.userId
          if (origin.source === 'local' && origin.context?.userId > 0) runtime.lastEditorId = origin.context.userId
        })
      },
      connected: async ({ documentName, connection }) => {
        this.cancelIdleUnload(documentName)
        const runtime = this.requireRuntime(documentName)
        connection.sendStateless(JSON.stringify({
          event: 'saved',
          epoch: runtime.epoch,
          counters: runtime.persistedCounters,
          version: runtime.version,
          commitSeq: runtime.commitSeq,
        }))
      },
      beforeHandleMessage: async ({ documentName }) => {
        this.assertRoomNotFenced(documentName)
        const documentId = parseRoomName(documentName).documentId
        this.enterInFlight(documentId)
        try {
          const runtime = this.requireRuntime(documentName)
          if (runtime.retired) throw this.httpError(409, 'ROOM_REFRESH_REQUIRED')
        } catch (error) {
          this.leaveInFlight(documentId)
          throw error
        }
      },
      afterHandleMessage: async ({ documentName }) => {
        this.leaveInFlight(parseRoomName(documentName).documentId)
      },
      beforeSync: async ({ documentName, type, payload, context }) => {
        if (!isDocumentUpdateSyncType(type) || isEmptyYjsUpdate(payload)) return
        const runtime = this.requireRuntime(documentName)
        await this.validationQueues.run(documentName, async () => {
          if (runtime.retired) throw this.httpError(409, 'ROOM_REFRESH_REQUIRED')
          const candidate = new Y.Doc()
          try {
            Y.applyUpdate(candidate, Y.encodeStateAsUpdate(runtime.validationState))
            Y.applyUpdate(candidate, payload)
            const projection = materializeAndInspectDoc(runtime.contentFormat, candidate)
            this.assertContentSize(runtime.contentFormat, projection.contentBytes)
            // 仅当本次编辑引入尚未校验过的新图片资源时才同步请求 Java，避免普通打字频繁 HTTP 往返导致超时与 409。
            const validated = runtime.validatedImageAssetIds ?? (runtime.validatedImageAssetIds = new Set<number>())
            const unvalidatedAssetIds = projection.imageAssetIds.filter((id) => !validated.has(id))
            if (unvalidatedAssetIds.length > 0) {
              await this.java.validateUpdate({
                documentId: runtime.documentId,
                epoch: runtime.epoch,
                userId: context.userId,
                imageAssetIds: unvalidatedAssetIds,
                contentFormat: runtime.contentFormat,
                contentBytes: projection.contentBytes,
              })
              for (const id of unvalidatedAssetIds) validated.add(id)
            }
            runtime.validationState.destroy()
            runtime.validationState = candidate
          } catch (error) {
            candidate.destroy()
            throw error
          }
        })
      },
      onStoreDocument: async ({ document, documentName }) => {
        const runtime = this.runtime.get(documentName)
        if (!runtime || runtime.retired) {
          // 房间已废弃：关闭残余连接并正常返回，让 Hocuspocus 按契约执行 unloadDocument，绝不留在内存形成僵尸房间。
          this.httpServer.hocuspocus.closeConnections(documentName)
          this.destroyRuntime(documentName)
          this.scheduleForceUnload(document, documentName)
          return
        }
        await this.persistDocument(document, runtime, undefined, false, { swallowUnrecoverable: true })
      },
      beforeUnloadDocument: async ({ document, documentName }) => {
        if (this.shouldUnloadRoomImmediately(documentName)) return
        this.scheduleIdleUnload(documentName, document)
        // Hocuspocus 通过 beforeUnloadDocument reject 取消本次立即卸载；空 Error 不触发框架 error 日志。
        throw new Error()
      },
      afterUnloadDocument: async ({ documentName }) => {
        this.cancelIdleUnload(documentName)
        this.prefetchedStates.delete(documentName)
        this.destroyRuntime(documentName)
      },
    })
    this.installHttpRequestHandler()
  }

  async listen(): Promise<void> {
    await this.httpServer.listen(this.config.port)
  }

  async destroy(): Promise<void> {
    for (const timer of this.idleUnloadTimers.values()) clearTimeout(timer)
    this.idleUnloadTimers.clear()
    this.prefetchedStates.clear()
    for (const name of this.httpServer.hocuspocus.documents.keys()) {
      this.forcedUnloadRooms.add(name)
      try { this.httpServer.hocuspocus.closeConnections(name) } catch { /* ignore during shutdown */ }
    }
    let shutdownTimer: ReturnType<typeof setTimeout> | undefined
    try {
      await Promise.race([
        this.httpServer.destroy(),
        new Promise<void>((resolve) => {
          shutdownTimer = setTimeout(resolve, 4000)
          shutdownTimer.unref?.()
        }),
      ])
    } finally {
      if (shutdownTimer) clearTimeout(shutdownTimer)
      for (const runtime of this.runtime.values()) runtime.validationState.destroy()
      this.runtime.clear()
      this.forcedUnloadRooms.clear()
    }
  }

  private async handleInternalRequest(request: IncomingMessage, response: ServerResponse, url: URL, instance: Server<DocumentRoomContext>['hocuspocus']): Promise<void> {
    if (request.method === 'GET' && url.pathname === '/internal/collaboration/health') {
      this.respond(response, 200, {
        ok: true,
        activeDocuments: instance.documents.size,
        runtimeCount: this.runtime.size,
        idleCachedRooms: this.idleUnloadTimers.size,
        activeTransitions: this.transitionFences.size,
        memoryRssBytes: process.memoryUsage().rss,
        uptimeSeconds: Math.floor(process.uptime()),
      })
      return
    }
    if (request.method === 'POST' && url.pathname === '/internal/collaboration/encode') {
      const input = await this.readJson<EncodeInput>(request)
      this.respond(response, 200, this.encodeResponse(input))
      return
    }
    if (request.method === 'POST' && url.pathname === '/internal/collaboration/encode/batch') {
      const body = await this.readJson<{ documents: EncodeInput[] }>(request, 64 * 1024 * 1024)
      if (!Array.isArray(body.documents) || body.documents.length > 100) throw this.httpError(400, 'BATCH_SIZE_INVALID')
      const documents = body.documents.map((input) => this.encodeResponse(input))
      const responseBytes = documents.reduce((total, item) => total + Buffer.byteLength(item.stateBase64, 'utf8'), 0)
      if (responseBytes > 64 * 1024 * 1024) throw this.httpError(413, 'BATCH_RESPONSE_TOO_LARGE')
      this.respond(response, 200, { documents })
      return
    }
    if (request.method === 'POST' && url.pathname === '/internal/collaboration/transitions/release') {
      const input = await this.readJson<{ transitionId: string; status: 'FINALIZED' | 'ABORTED'; documents: Array<{ documentId: number; epoch: string }> }>(request)
      await this.releaseTransition(input)
      this.respond(response, 204)
      return
    }
    const match = /^\/internal\/collaboration\/documents\/(\d+)\/(snapshot|commands|metadata|close-room)$/.exec(url.pathname)
    if (!match) {
      this.respond(response, 404, { error: 'NOT_FOUND' })
      return
    }
    const documentId = Number(match[1])
    const route = match[2]
    if (request.method === 'POST' && route === 'close-room') {
      const input = await this.readJson<CloseRoomInput>(request)
      const result = await this.closeRoom(documentId, input, instance)
      this.respond(response, 200, result)
      return
    }
    if (request.method === 'GET' && route === 'snapshot') {
      const epoch = url.searchParams.get('epoch')
      if (!epoch) throw this.httpError(400, 'EPOCH_REQUIRED')
      const snapshot = await this.snapshot(documentId, epoch, url.searchParams.get('flush') === 'true', instance)
      this.respond(response, 200, snapshot)
      return
    }
    if (request.method === 'POST' && route === 'commands') {
      const command = await this.readJson<CommandRequest>(request)
      const result = await this.command(documentId, command, instance)
      this.respond(response, 200, result)
      return
    }
    if (request.method === 'POST' && route === 'metadata') {
      const metadata = await this.readJson<{ epoch: string; version: number; title: string; editorId: number }>(request)
      const name = roomName(documentId, metadata.epoch)
      await this.roomLocks.run(String(documentId), async () => {
        const runtime = this.runtime.get(name)
        if (runtime && (runtime.epoch !== metadata.epoch || metadata.version < runtime.version)) return
        if (runtime && metadata.version > runtime.version) {
          // 标题保存会推进文档版本，但不改 Yjs 状态；房间缓存版本必须跟随持久版本单调前进。
          runtime.version = metadata.version
        }
        instance.documents.get(name)?.broadcastStateless(JSON.stringify({ event: 'metadata', ...metadata }))
      })
      this.respond(response, 204)
      return
    }
    this.respond(response, 404, { error: 'NOT_FOUND' })
  }

  private installHttpRequestHandler(): void {
    const server = this.httpServer.httpServer
    server.removeListener('request', this.httpServer.requestHandler)
    server.on('request', (request, response) => {
      void this.handleHttpRequest(request, response).catch((error: unknown) => {
        if (response.headersSent) {
          response.destroy(error instanceof Error ? error : undefined)
          return
        }
        const status = this.statusFor(error)
        this.respond(response, status, { error: this.publicError(error, status) })
      })
    })
  }

  private async handleHttpRequest(request: IncomingMessage, response: ServerResponse): Promise<void> {
    const url = new URL(request.url ?? '/', `http://${request.headers.host ?? 'localhost'}`)
    if (!url.pathname.startsWith('/internal/collaboration/')) {
      response.statusCode = 200
      response.setHeader('Content-Type', 'text/plain')
      response.end('Welcome to Hocuspocus!')
      return
    }
    if (!this.hasInternalKey(request)) {
      this.respond(response, 401, { error: 'UNAUTHORIZED' })
      return
    }
    await this.handleInternalRequest(request, response, url, this.httpServer.hocuspocus)
  }

  private encodeResponse(input: EncodeInput) {
    if (input.contentFormat !== 'BLOCKNOTE' && input.contentFormat !== 'HTML') throw this.httpError(400, 'CONTENT_FORMAT_INVALID')
    const state = encodeDocument(input.contentFormat, input.content)
    const projection = materializeAndInspect(input.contentFormat, state)
    this.assertContentSize(input.contentFormat, projection.contentBytes)
    return {
      ...(input.key === undefined ? {} : { key: input.key }),
      contentFormat: input.contentFormat,
      stateBase64: Buffer.from(state).toString('base64'),
      stateSha256: createHash('sha256').update(state).digest('hex'),
      content: projection.content,
      contentBytes: projection.contentBytes,
      imageAssetIds: projection.imageAssetIds,
    }
  }

  private async snapshot(documentId: number, epoch: string, flush: boolean, instance: Server<DocumentRoomContext>['hocuspocus']) {
    if (!flush) return this.projectSnapshot(documentId, epoch, await this.java.loadState(documentId, epoch))

    const name = roomName(documentId, epoch)
    return this.roomLocks.run(String(documentId), async () => {
      this.assertRoomNotFenced(name)
      const connection = await instance.openDirectConnection(name, {} as DocumentRoomContext)
      try {
        const document = instance.documents.get(name)
        if (!document) throw new Error('Collaboration room failed to load')
        const runtime = this.requireRuntime(name)
        await this.flushScheduledStore(name, instance)
        await this.persistDocument(document, runtime)
        return this.projectSnapshot(documentId, epoch, runtime)
      } finally {
        await connection.disconnect({ unloadImmediately: false })
      }
    })
  }

  private projectSnapshot(documentId: number, epoch: string, state: StoredRoomState) {
    return {
      documentId,
      epoch,
      version: state.version,
      commitSeq: state.commitSeq,
      contentFormat: state.contentFormat,
      content: materializeAndInspect(state.contentFormat, Buffer.from(state.stateBase64, 'base64')).content,
    }
  }

  private async closeRoom(documentId: number, input: CloseRoomInput, instance: Server<DocumentRoomContext>['hocuspocus']) {
    this.validateCloseRoomInput(input)
    const name = roomName(documentId, input.epoch)
    const existingFence = this.transitionFences.get(documentId)
    if (existingFence && existingFence.transitionId !== input.transitionId) {
      await this.reconcileRoomFence(name)
    }
    return this.roomLocks.run(String(documentId), async () => {
      let fence = this.transitionFences.get(documentId)
      if (fence && fence.transitionId !== input.transitionId) throw this.httpError(409, 'ROOM_TRANSITION_ACTIVE')
      if (!fence) {
        fence = {
          transitionId: input.transitionId,
          documentId,
          epoch: input.epoch,
          nextEpoch: input.nextEpoch,
          operation: input.operation,
          deadlineEpochMs: input.deadlineEpochMs,
          inFlight: this.inFlightByDocument.get(documentId) ?? 0,
        }
        // Java's persistent fence blocks new sessions before this process fence is installed.
        this.transitionFences.set(documentId, fence)
      }
      if (fence.epoch !== input.epoch || fence.nextEpoch !== input.nextEpoch || fence.operation !== input.operation
        || fence.deadlineEpochMs !== input.deadlineEpochMs) {
        throw this.httpError(409, 'ROOM_TRANSITION_FIELDS_CONFLICT')
      }
      await this.waitForInFlight(documentId, fence)
      this.prefetchedStates.delete(name)
      const document = instance.documents.get(name)
      let result: { epoch: string; commitSeq: number; version: number; transitionId: string }
      if (document) {
        const runtime = this.requireRuntime(name)
        await this.flushScheduledStore(name, instance)
        await this.persistDocument(document, runtime, input.transitionId)
        result = { epoch: runtime.epoch, commitSeq: runtime.commitSeq, version: runtime.version, transitionId: input.transitionId }
      } else {
        const stored = await this.java.loadState(documentId, input.epoch, input.transitionId)
        result = { epoch: input.epoch, commitSeq: stored.commitSeq, version: stored.version, transitionId: input.transitionId }
      }
      instance.closeConnections(name)
      if (document) {
        if (!await this.waitForConnectionsClosed(document)) throw this.httpError(503, 'ROOM_CONNECTIONS_STILL_OPEN')
        await this.forceUnloadDocument(document, name, instance)
      }
      return result
    })
  }

  private validateCloseRoomInput(input: CloseRoomInput): void {
    if (!/^[a-zA-Z0-9_-]+$/.test(input.epoch) || !/^[a-zA-Z0-9_-]+$/.test(input.nextEpoch)
      || input.epoch === input.nextEpoch || !transitionOperations.includes(input.operation)
      || !input.transitionId || !Number.isSafeInteger(input.deadlineEpochMs) || input.deadlineEpochMs <= 0) {
      throw this.httpError(400, 'CLOSE_ROOM_FIELDS_INVALID')
    }
  }

  private async releaseTransition(input: {
    transitionId: string
    status: 'FINALIZED' | 'ABORTED'
    documents: Array<{ documentId: number; epoch: string }>
  }): Promise<void> {
    if (!input.transitionId || !['FINALIZED', 'ABORTED'].includes(input.status) || !Array.isArray(input.documents)) {
      throw this.httpError(400, 'TRANSITION_RELEASE_FIELDS_INVALID')
    }
    for (const item of input.documents) {
      if (!Number.isSafeInteger(item.documentId) || item.documentId <= 0 || !/^[a-zA-Z0-9_-]+$/.test(item.epoch)) {
        throw this.httpError(400, 'TRANSITION_RELEASE_DOCUMENT_INVALID')
      }
      const fence = this.transitionFences.get(item.documentId)
      if (fence?.transitionId === input.transitionId) {
        const expectedEpoch = input.status === 'FINALIZED' ? fence.nextEpoch : fence.epoch
        if (item.epoch !== expectedEpoch) throw this.httpError(409, 'TRANSITION_RELEASE_EPOCH_MISMATCH')
      }
    }
    for (const item of input.documents) {
      await this.roomLocks.run(String(item.documentId), async () => {
        const fence = this.transitionFences.get(item.documentId)
        if (!fence || fence.transitionId !== input.transitionId) return
        if (input.status === 'FINALIZED') {
          const oldRoom = roomName(item.documentId, fence.epoch)
          this.destroyRuntime(oldRoom)
        } else {
          const oldRoom = roomName(item.documentId, fence.epoch)
          const document = this.httpServer.hocuspocus.documents.get(oldRoom)
          const runtime = this.runtime.get(oldRoom)
          if (document && runtime && !runtime.retired) {
            await this.persistDocument(document, runtime, null)
          }
        }
        this.transitionFences.delete(item.documentId)
      })
    }
  }

  private async reconcileRoomFence(room: string): Promise<void> {
    const { documentId } = parseRoomName(room)
    const fence = this.transitionFences.get(documentId)
    if (!fence) return
    const transition = await this.java.getTransition(fence.transitionId)
    if (transition.status === 'ACTIVE') throw this.httpError(409, 'ROOM_TRANSITION_ACTIVE')
    await this.releaseTransition({
      transitionId: transition.transitionId,
      status: transition.status,
      documents: transition.documents.map(({ documentId: id, epoch }) => ({ documentId: id, epoch })),
    })
  }

  private async flushScheduledStore(name: string, instance: Server<DocumentRoomContext>['hocuspocus']): Promise<void> {
    await instance.debouncer.executeNow(`onStoreDocument-${name}`)
  }

  private async waitForConnectionsClosed(document: Document): Promise<boolean> {
    const deadline = Date.now() + this.config.requestTimeoutMs
    while (document.getConnectionsCount() > 0 && Date.now() < deadline) {
      await new Promise((resolve) => setTimeout(resolve, 10))
    }
    return document.getConnectionsCount() === 0
  }

  private async command(documentId: number, command: CommandRequest, instance: Server<DocumentRoomContext>['hocuspocus']) {
    if (!command.operationId || command.actorId <= 0 || !Number.isSafeInteger(command.expectedVersion)) {
      throw this.httpError(400, 'COMMAND_FIELDS_INVALID')
    }
    if (command.type !== 'replace' && command.type !== 'restore') throw this.httpError(400, 'COMMAND_TYPE_INVALID')
    if (command.contentFormat !== 'BLOCKNOTE' && command.contentFormat !== 'HTML') throw this.httpError(400, 'CONTENT_FORMAT_INVALID')
    return this.roomLocks.run(String(documentId), async () => {
      const name = roomName(documentId, command.epoch)
      this.assertRoomNotFenced(name)
      const connection = await instance.openDirectConnection(name, {} as DocumentRoomContext)
      try {
        const document = instance.documents.get(name)
        if (!document) throw new Error('Collaboration room failed to load')
        const runtime = this.requireRuntime(name)
        await this.flushScheduledStore(name, instance)
        await this.persistDocument(document, runtime)
        if (runtime.version !== command.expectedVersion) throw this.httpError(409, 'VERSION_CONFLICT')
        if (runtime.contentFormat !== command.contentFormat) throw this.httpError(409, 'CONTENT_FORMAT_CONFLICT')
        const binary = encodeDocument(command.contentFormat, command.content)
        const projection = materializeAndInspect(command.contentFormat, binary)
        this.assertContentSize(command.contentFormat, projection.contentBytes)
        await this.java.validateUpdate({
          documentId,
          epoch: runtime.epoch,
          userId: command.actorId,
          imageAssetIds: projection.imageAssetIds,
          contentFormat: runtime.contentFormat,
          contentBytes: projection.contentBytes,
        })
        if (command.type === 'restore') {
          const previous = materializeAndInspect(runtime.contentFormat, Buffer.from(runtime.stateBase64, 'base64'))
          const next = await this.java.restoreEpoch(documentId, {
            expectedEpoch: runtime.epoch,
            expectedCommitSeq: runtime.commitSeq,
            expectedVersion: command.expectedVersion,
            contentFormat: runtime.contentFormat,
            stateBase64: Buffer.from(binary).toString('base64'),
            content: projection.content,
            previousContent: previous.content,
            editorId: command.actorId,
            operationId: command.operationId,
            title: command.title,
          })
          document.broadcastStateless(JSON.stringify({ event: 'epochChanged', epoch: next.epoch }))
          runtime.retired = true
          instance.closeConnections(name)
          return { epoch: next.epoch, commitSeq: next.commitSeq, version: next.version, contentFormat: command.contentFormat, content: projection.content, title: command.title }
        }
        runtime.lastEditorId = command.actorId
        await connection.transact((target) => this.replaceDocumentContents(target, command.contentFormat, binary, command.content))
        const persisted = await this.persistDocument(document, runtime, undefined, true)
        this.syncValidationState(runtime, Buffer.from(runtime.stateBase64, 'base64'), projection.imageAssetIds)
        return { epoch: runtime.epoch, commitSeq: persisted.commitSeq, version: persisted.version, contentFormat: runtime.contentFormat, content: projection.content }
      } finally {
        if (command.type === 'restore') {
          this.cancelIdleUnload(name)
          this.forcedUnloadRooms.add(name)
        }
        try {
          await connection.disconnect({ unloadImmediately: command.type === 'restore' })
        } finally {
          if (command.type === 'restore') {
            this.forcedUnloadRooms.delete(name)
            this.destroyRuntime(name)
          }
        }
      }
    })
  }

  private replaceDocumentContents(document: Y.Doc, contentFormat: ContentFormat, binary: Uint8Array, content: string): void {
    if (contentFormat === 'HTML') {
      const text = document.getText('html')
      text.delete(0, text.length)
      if (content.length) text.insert(0, content)
      return
    }
    const fragment = document.getXmlFragment('document-store')
    fragment.delete(0, fragment.length)
    Y.applyUpdate(document, binary)
  }

  private async persistDocument(
    document: Document,
    runtime: RoomRuntime,
    requestedTransitionId?: string | null,
    forceRevision = false,
    options: { swallowUnrecoverable?: boolean } = {},
  ): Promise<{ commitSeq: number; version: number }> {
    return this.persistenceQueues.run(runtime.roomName, async () => {
      if (runtime.retired) {
        if (options.swallowUnrecoverable) {
          this.evictStaleRoom(document, runtime, 'retired-before-persist')
          return { commitSeq: runtime.commitSeq, version: runtime.version }
        }
        throw this.httpError(409, 'ROOM_REFRESH_REQUIRED')
      }
      const transitionId = requestedTransitionId === undefined
        ? this.transitionFences.get(runtime.documentId)?.transitionId
        : requestedTransitionId ?? undefined
      const state = Y.encodeStateAsUpdate(document)
      const counters = this.counters(document)
      const stateBase64 = Buffer.from(state).toString('base64')
      if (stateBase64 === runtime.stateBase64 && !forceRevision) {
        return { commitSeq: runtime.commitSeq, version: runtime.version }
      }
      if (runtime.lastEditorId == null) throw this.httpError(409, 'MISSING_DOCUMENT_EDITOR')
      const projection = materializeAndInspectDoc(runtime.contentFormat, document)
      this.assertContentSize(runtime.contentFormat, projection.contentBytes)
      const startedAt = Date.now()
      try {
        const saved = await this.java.storeState({
          documentId: runtime.documentId,
          epoch: runtime.epoch,
          contentFormat: runtime.contentFormat,
          expectedCommitSeq: runtime.commitSeq,
          stateBase64,
          content: projection.content,
          editorId: runtime.lastEditorId,
          counters,
          transitionId,
          forceRevision,
        })
        return this.recordPersisted(document, runtime, stateBase64, saved, counters)
      } catch (error) {
        if (this.isTransitionConflict(error)) throw error
        const status = (error as { status?: number })?.status
        const isAbort = this.isAbortOrTimeoutError(error)
        if (status !== 409 && !isAbort) throw error

        // 一级自愈：拉取权威状态做无条件幂等对账（覆盖超时已落盘和 409 重复提交）。
        let canonical: Awaited<ReturnType<JavaCollaborationClient['loadState']>> | undefined
        try {
          canonical = await this.java.loadState(runtime.documentId, runtime.epoch, transitionId)
        } catch (readError) {
          if (this.isTransitionConflict(readError)) throw readError
          const readStatus = (readError as { status?: number })?.status
          if (readStatus === 404 || readStatus === 409) {
            // epoch 已变更或文档已归档：彻底驱逐旧房间，永不滞留僵尸房间。
            this.evictStaleRoom(document, runtime, `load-state-${readStatus}`)
            if (options.swallowUnrecoverable) return { commitSeq: runtime.commitSeq, version: runtime.version }
          }
          throw error
        }

        if (canonical.stateBase64 === stateBase64) {
          console.info(JSON.stringify({
            event: 'collab_reconcile',
            outcome: 'idempotent_hit',
            documentId: runtime.documentId,
            epoch: runtime.epoch,
            commitSeq: canonical.commitSeq,
            durationMs: Date.now() - startedAt,
          }))
          return this.recordPersisted(document, runtime, stateBase64, {
            commitSeq: canonical.commitSeq,
            version: canonical.version,
          }, counters)
        }

        // 超时但 DB commitSeq 根本没前进：说明上次提交未生效，交给调用方或下一次防抖正常重试。
        if (isAbort && canonical.commitSeq === runtime.commitSeq) {
          throw error
        }

        // 二级自愈：同 epoch 下 DB 被其他提交推进，利用 Yjs CRDT 无损合并后以最新 commitSeq 重试一次。
        if (!transitionId) {
          try {
            const canonicalBytes = Buffer.from(canonical.stateBase64, 'base64')
            Y.applyUpdate(document, canonicalBytes, 'server-reconcile')
            runtime.commitSeq = canonical.commitSeq
            runtime.version = canonical.version
            runtime.contentFormat = canonical.contentFormat
            runtime.stateBase64 = canonical.stateBase64

            const mergedState = Y.encodeStateAsUpdate(document)
            const mergedBase64 = Buffer.from(mergedState).toString('base64')
            const mergedCounters = this.counters(document)
            const mergedProjection = materializeAndInspect(runtime.contentFormat, mergedState)
            this.assertContentSize(runtime.contentFormat, mergedProjection.contentBytes)
            this.syncValidationState(runtime, mergedState, mergedProjection.imageAssetIds)

            const retried = await this.java.storeState({
              documentId: runtime.documentId,
              epoch: runtime.epoch,
              contentFormat: runtime.contentFormat,
              expectedCommitSeq: canonical.commitSeq,
              stateBase64: mergedBase64,
              content: mergedProjection.content,
              editorId: runtime.lastEditorId,
              counters: mergedCounters,
              transitionId,
              forceRevision,
            })
            console.info(JSON.stringify({
              event: 'collab_reconcile',
              outcome: 'crdt_merged_retry_ok',
              documentId: runtime.documentId,
              epoch: runtime.epoch,
              commitSeq: retried.commitSeq,
              durationMs: Date.now() - startedAt,
            }))
            return this.recordPersisted(document, runtime, mergedBase64, retried, mergedCounters)
          } catch (retryError) {
            if (this.isTransitionConflict(retryError)) throw retryError
            console.warn(JSON.stringify({
              event: 'collab_reconcile',
              outcome: 'crdt_merge_retry_failed',
              documentId: runtime.documentId,
              epoch: runtime.epoch,
              commitSeq: canonical.commitSeq,
              durationMs: Date.now() - startedAt,
              error: retryError instanceof Error ? retryError.message : String(retryError),
            }))
          }
        }

        // 三级兜底：不可恢复冲突 -> 广播刷新、断开连接、销毁 runtime 并强制卸载房间。
        this.evictStaleRoom(document, runtime, 'unrecoverable-conflict')
        if (options.swallowUnrecoverable) {
          return { commitSeq: canonical.commitSeq, version: canonical.version }
        }
        throw error
      }
    })
  }

  private recordPersisted(
    document: Document,
    runtime: RoomRuntime,
    stateBase64: string,
    saved: { commitSeq: number; version: number },
    counters: Record<string, number>,
  ): { commitSeq: number; version: number } {
    runtime.commitSeq = saved.commitSeq
    runtime.version = saved.version
    runtime.stateBase64 = stateBase64
    runtime.persistedCounters = counters
    document.broadcastStateless(JSON.stringify({
      event: 'saved',
      epoch: runtime.epoch,
      counters,
      version: saved.version,
      commitSeq: saved.commitSeq,
    }))
    return saved
  }

  private isTransitionConflict(error: unknown): boolean {
    const text = (error as { responseBody?: string })?.responseBody
    if (!text) return false
    try {
      const body = JSON.parse(text) as { errorType?: string }
      return body.errorType === 'TRANSITION_FENCE_ACTIVE' || body.errorType === 'TRANSITION_EXPIRED'
    } catch {
      return false
    }
  }

  private assertRoomNotFenced(room: string): void {
    const { documentId } = parseRoomName(room)
    if (this.transitionFences.has(documentId)) throw this.httpError(409, 'ROOM_TRANSITION_ACTIVE')
  }

  // 鉴权与冷启动也参与排空，避免旧空间的延迟响应在切换提交后重新装入缓存。
  private async readBeforeTransition<T>(room: string, read: () => Promise<T>): Promise<T> {
    const { documentId } = parseRoomName(room)
    this.assertRoomNotFenced(room)
    this.enterInFlight(documentId)
    try {
      const result = await read()
      this.assertRoomNotFenced(room)
      return result
    } finally {
      this.leaveInFlight(documentId)
    }
  }

  private enterInFlight(documentId: number): void {
    this.inFlightByDocument.set(documentId, (this.inFlightByDocument.get(documentId) ?? 0) + 1)
    const fence = this.transitionFences.get(documentId)
    if (fence) fence.inFlight += 1
  }

  private leaveInFlight(documentId: number): void {
    const count = this.inFlightByDocument.get(documentId) ?? 0
    if (count <= 1) this.inFlightByDocument.delete(documentId)
    else this.inFlightByDocument.set(documentId, count - 1)
    const fence = this.transitionFences.get(documentId)
    if (fence && fence.inFlight > 0) fence.inFlight -= 1
    if ((this.inFlightByDocument.get(documentId) ?? 0) === 0) {
      for (const resolve of this.inFlightWaiters.get(documentId) ?? []) resolve()
      this.inFlightWaiters.delete(documentId)
    }
  }

  private async waitForInFlight(documentId: number, fence: TransitionFence): Promise<void> {
    while (fence.inFlight > 0) {
      await new Promise<void>((resolve, reject) => {
        const waiters = this.inFlightWaiters.get(documentId) ?? []
        const done = () => {
          clearTimeout(timeout)
          resolve()
        }
        const timeout = setTimeout(() => {
          const current = this.inFlightWaiters.get(documentId) ?? []
          this.inFlightWaiters.set(documentId, current.filter((waiter) => waiter !== done))
          reject(this.httpError(503, 'ROOM_DRAIN_TIMEOUT'))
        }, this.config.requestTimeoutMs)
        waiters.push(done)
        this.inFlightWaiters.set(documentId, waiters)
      })
    }
    if (fence.inFlight !== 0) throw this.httpError(500, 'ROOM_DRAIN_COUNTER_MISMATCH')
  }

  private counters(document: Y.Doc): Record<string, number> {
    return Object.fromEntries(document.getMap<number>('session-counters').entries())
  }

  private isAbortOrTimeoutError(error: unknown): boolean {
    if (!error || typeof error !== 'object') return false
    const name = (error as { name?: string }).name
    return name === 'AbortError' || name === 'TimeoutError'
  }

  private evictStaleRoom(document: Document, runtime: RoomRuntime, reason: string): void {
    runtime.retired = true
    console.warn(JSON.stringify({
      event: 'collab_room_evicted',
      reason,
      documentId: runtime.documentId,
      epoch: runtime.epoch,
      commitSeq: runtime.commitSeq,
    }))
    try {
      document.broadcastStateless(JSON.stringify({ event: 'epochChanged', epoch: '' }))
    } catch { /* ignore broadcast failure while evicting */ }
    try {
      this.httpServer.hocuspocus.closeConnections(runtime.roomName)
    } catch { /* ignore */ }
    this.destroyRuntime(runtime.roomName)
    this.scheduleForceUnload(document, runtime.roomName)
  }

  private scheduleForceUnload(document: Document, room: string): void {
    this.cancelIdleUnload(room)
    const timer = setTimeout(() => {
      const hocuspocus = this.httpServer.hocuspocus
      if (hocuspocus.documents.get(room) !== document) return
      try { hocuspocus.closeConnections(room) } catch { /* ignore */ }
      void this.forceUnloadDocument(document, room, hocuspocus).catch(() => undefined)
    }, 50)
    timer.unref?.()
  }

  private consumePrefetchedState(room: string): StoredRoomState | undefined {
    const entry = this.prefetchedStates.get(room)
    if (!entry) return undefined
    this.prefetchedStates.delete(room)
    return Date.now() <= entry.expiresAt ? entry.state : undefined
  }

  private shouldUnloadRoomImmediately(room: string): boolean {
    if (this.forcedUnloadRooms.has(room) || this.idleRoomTtlMs <= 0 || this.maxIdleRooms <= 0) return true
    const runtime = this.runtime.get(room)
    if (!runtime || runtime.retired) return true
    const { documentId } = parseRoomName(room)
    return this.transitionFences.has(documentId)
  }

  private cancelIdleUnload(room: string): void {
    const existing = this.idleUnloadTimers.get(room)
    if (!existing) return
    clearTimeout(existing)
    this.idleUnloadTimers.delete(room)
  }

  private scheduleIdleUnload(room: string, document: Document): void {
    this.cancelIdleUnload(room)
    const timer = setTimeout(() => {
      this.idleUnloadTimers.delete(room)
      const hocuspocus = this.httpServer.hocuspocus
      if (hocuspocus.documents.get(room) !== document) return
      if (document.getConnectionsCount() > 0) return
      void this.forceUnloadDocument(document, room, hocuspocus).catch(() => undefined)
    }, this.idleRoomTtlMs)
    timer.unref?.()
    this.idleUnloadTimers.set(room, timer)
    this.evictExcessIdleRooms()
  }

  private evictExcessIdleRooms(): void {
    const hocuspocus = this.httpServer.hocuspocus
    while (this.idleUnloadTimers.size > this.maxIdleRooms) {
      const oldestRoom = this.idleUnloadTimers.keys().next().value
      if (!oldestRoom) break
      this.cancelIdleUnload(oldestRoom)
      const doc = hocuspocus.documents.get(oldestRoom)
      if (doc && doc.getConnectionsCount() === 0) {
        void this.forceUnloadDocument(doc, oldestRoom, hocuspocus).catch(() => undefined)
      }
    }
  }

  private async forceUnloadDocument(
    document: Document,
    room: string,
    instance: Server<DocumentRoomContext>['hocuspocus'] = this.httpServer.hocuspocus,
  ): Promise<void> {
    this.cancelIdleUnload(room)
    this.forcedUnloadRooms.add(room)
    try {
      await instance.unloadDocument(document)
    } finally {
      this.forcedUnloadRooms.delete(room)
    }
  }

  private destroyRuntime(room: string): void {
    const existing = this.runtime.get(room)
    if (!existing) return
    existing.retired = true
    existing.validationState?.destroy()
    this.runtime.delete(room)
  }

  private syncValidationState(runtime: RoomRuntime, state: Uint8Array, validatedAssetIds?: number[]): void {
    const next = new Y.Doc()
    Y.applyUpdate(next, state)
    runtime.validationState?.destroy()
    runtime.validationState = next
    if (validatedAssetIds) {
      const validated = runtime.validatedImageAssetIds ?? (runtime.validatedImageAssetIds = new Set<number>())
      for (const id of validatedAssetIds) validated.add(id)
    }
  }

  private getOrCreateRuntime(
    state: RoomState,
    stateInput: string | Uint8Array,
    reset = false,
    sourceDoc?: Y.Doc,
  ): RoomRuntime {
    const existing = this.runtime.get(state.roomName)
    if (existing && !reset && !existing.retired) {
      existing.commitSeq = state.commitSeq
      existing.version = state.version
      existing.contentFormat = state.contentFormat
      return existing
    }
    if (existing) this.destroyRuntime(state.roomName)
    const stateBytes = typeof stateInput === 'string' ? Buffer.from(stateInput, 'base64') : stateInput
    const stateBase64 = typeof stateInput === 'string' ? stateInput : Buffer.from(stateInput).toString('base64')
    const validationState = new Y.Doc()
    Y.applyUpdate(validationState, stateBytes)
    const validatedImageAssetIds = new Set<number>()
    if (state.contentFormat === 'BLOCKNOTE' && stateBytes.length > 0) {
      // 直接遍历 Y.XmlFragment 提取已存在的图片资源 ID，避免冷加载阶段同步调用 ServerBlockNoteEditor。
      for (const id of extractImageAssetIdsFromYDoc(sourceDoc ?? validationState)) {
        validatedImageAssetIds.add(id)
      }
    }
    const runtime: RoomRuntime = {
      ...state,
      stateBase64,
      persistedCounters: this.counters(sourceDoc ?? validationState),
      lastEditorId: null,
      validationState,
      validatedImageAssetIds,
    }
    this.runtime.set(state.roomName, runtime)
    return runtime
  }

  private requireRuntime(room: string): RoomRuntime {
    const runtime = this.runtime.get(room)
    if (!runtime) throw new Error('Collaboration room state is not loaded')
    return runtime
  }

  private assertContentSize(format: ContentFormat, bytes: number): void {
    const max = format === 'HTML' ? this.config.htmlMaxBytes : this.config.blocknoteMaxBytes
    if (bytes > max) throw this.httpError(413, 'CONTENT_TOO_LARGE')
  }

  private hasInternalKey(request: IncomingMessage): boolean {
    const value = request.headers['x-collaboration-internal-key']
    if (typeof value !== 'string') return false
    const provided = Buffer.from(value)
    const expected = Buffer.from(this.config.internalKey)
    return provided.length === expected.length && timingSafeEqual(provided, expected)
  }

  private async readJson<T>(request: IncomingMessage, maxBytes = 12 * 1024 * 1024): Promise<T> {
    const chunks: Buffer[] = []
    let bytes = 0
    for await (const chunk of request) {
      const buffer = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk)
      bytes += buffer.length
      if (bytes > maxBytes) throw this.httpError(413, 'REQUEST_TOO_LARGE')
      chunks.push(buffer)
    }
    try {
      return JSON.parse(Buffer.concat(chunks).toString('utf8')) as T
    } catch {
      throw this.httpError(400, 'JSON_INVALID')
    }
  }

  private respond(response: ServerResponse, status: number, body?: unknown): void {
    response.statusCode = status
    response.setHeader('Cache-Control', 'no-store')
    if (body === undefined) {
      response.end()
      return
    }
    response.setHeader('Content-Type', 'application/json; charset=utf-8')
    response.end(JSON.stringify(body))
  }

  private httpError(status: number, code: string): Error {
    return Object.assign(new Error(code), { status, code })
  }

  private statusFor(error: unknown): number {
    const status = Number((error as { status?: number })?.status)
    return status >= 400 && status < 600 ? status : 502
  }

  private publicError(error: unknown, status: number): string {
    const code = (error as { code?: string })?.code
    if (code) return code
    if (status === 409) return 'STATE_CONFLICT'
    if (status === 404) return 'STATE_NOT_FOUND'
    if (status === 413) return 'CONTENT_TOO_LARGE'
    return 'COLLABORATION_BACKEND_ERROR'
  }
}
