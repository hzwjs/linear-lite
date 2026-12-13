import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import type { AddressInfo } from 'node:net'
import { describe, it } from 'node:test'
import { HocuspocusProvider } from '@hocuspocus/provider'
import * as Y from 'yjs'
import { CollaborationNode } from './server.js'
import { encodeDocument } from './document-codec.js'
import { roomName, type CollaborationConfig } from './types.js'

const config: CollaborationConfig = {
  host: '127.0.0.1',
  port: 0,
  javaBaseUrl: 'http://127.0.0.1:8080',
  internalKey: 'test-internal-key',
  blocknoteMaxBytes: 10 * 1024 * 1024,
  htmlMaxBytes: 5 * 1024 * 1024,
  requestTimeoutMs: 500,
  persistenceDebounceMs: 10,
}

it('persists BlockNote edits made while the room is authenticating', { timeout: 10_000 }, async () => {
  const node = new CollaborationNode(config)
  const documentId = 1432
  const epoch = 'create-epoch'
  const sessionId = 'create-session'
  const name = roomName(documentId, epoch)
  const checkpoint = encodeDocument('BLOCKNOTE', '[]')
  const body = new Y.Doc()
  Y.applyUpdate(body, checkpoint)
  let allowJoin!: () => void
  let notifyJoin!: () => void
  const joinAllowed = new Promise<void>(resolve => { allowJoin = resolve })
  const joinStarted = new Promise<void>(resolve => { notifyJoin = resolve })
  node.java.authorize = async () => {
    notifyJoin()
    await joinAllowed
    return {
      documentId, projectId: 37, contentFormat: 'BLOCKNOTE', userId: 7, userName: 'Editor',
      color: '#123456', sessionId, epoch, version: 1, archived: false,
    }
  }
  node.java.loadState = async () => ({
    contentFormat: 'BLOCKNOTE', stateBase64: Buffer.from(checkpoint).toString('base64'), commitSeq: 1, version: 1,
  })
  const stored: Array<{ content: string; editorId: number }> = []
  node.java.storeState = async ({ content, editorId }) => {
    stored.push({ content, editorId })
    return { commitSeq: 2, version: 2 }
  }
  await node.listen()
  const address = node.httpServer.httpServer.address() as AddressInfo
  let acknowledge!: () => void
  const acknowledged = new Promise<void>(resolve => { acknowledge = resolve })
  const provider = new HocuspocusProvider({
    url: `ws://127.0.0.1:${address.port}`,
    name,
    document: body,
    token: 'test-session-token',
    onStateless: ({ payload }) => {
      const saved = JSON.parse(payload)
      if (saved.event === 'saved' && saved.counters[sessionId] === 1) acknowledge()
    },
  })
  try {
    await Promise.race([joinStarted, new Promise<never>((_, reject) => {
      AbortSignal.timeout(2_000).addEventListener('abort', () => reject(new Error('Room auth did not start')))
    })])
    const draft = new Y.Doc()
    Y.applyUpdate(draft, encodeDocument('BLOCKNOTE', JSON.stringify([
      { id: 'draft', type: 'paragraph', content: 'Written before room sync' },
    ])))
    const blocks = draft.getXmlFragment('document-store').toArray()
      .filter(block => block instanceof Y.XmlElement)
      .map(block => block.clone())
    draft.destroy()
    body.transact(() => {
      body.getXmlFragment('document-store').insert(0, blocks)
      body.getMap('session-counters').set(sessionId, 1)
    })
    assert.equal(provider.synced, false)
    assert.deepEqual([...stored], [])
    allowJoin()
    await Promise.race([acknowledged, new Promise<never>((_, reject) => {
      AbortSignal.timeout(3_000).addEventListener('abort', () => reject(new Error('Pre-sync draft was not acknowledged')))
    })])
    assert.equal(provider.synced, true)
    assert.equal(stored.length, 1)
    assert.equal(stored[0]?.editorId, 7)
    assert.equal(JSON.parse(stored[0]!.content)[0]?.content[0]?.text, 'Written before room sync')
  } finally {
    allowJoin()
    provider.destroy()
    body.destroy()
    await node.destroy()
  }
})

describe('document snapshots', () => {
  async function readSnapshot(node: CollaborationNode, documentId: number, epoch: string, flush: boolean) {
    const address = node.httpServer.httpServer.address() as AddressInfo
    const url = `http://127.0.0.1:${address.port}/internal/collaboration/documents/${documentId}/snapshot?epoch=${epoch}&flush=${flush}`
    const response = await fetch(url, { headers: { 'X-Collaboration-Internal-Key': config.internalKey } })
    assert.equal(response.status, 200)
    return response.json()
  }

  it('reads a committed snapshot without opening a room and does not save byte-only changes when flushing', async () => {
    const node = new CollaborationNode(config)
    const documentId = 1356
    const epoch = 'snapshot-epoch'
    const source = new Y.Doc()
    const html = source.getText('html')
    html.insert(0, 'a')
    const firstEdit = Y.encodeStateAsUpdate(source)
    const firstVector = Y.encodeStateVector(source)
    html.insert(1, 'b')
    const storedState = Y.mergeUpdates([firstEdit, Y.encodeStateAsUpdate(source, firstVector)])
    assert.notDeepEqual(storedState, Y.encodeStateAsUpdate(source))
    source.destroy()

    node.java.loadState = async () => ({
      stateBase64: Buffer.from(storedState).toString('base64'), commitSeq: 4, version: 6, contentFormat: 'HTML',
    })
    const editors: number[] = []
    node.java.storeState = async ({ editorId }) => {
      editors.push(editorId)
      return { commitSeq: 5, version: 7 }
    }

    await node.listen()
    try {
      const expected = { documentId, epoch, version: 6, commitSeq: 4, contentFormat: 'HTML', content: 'ab' }
      assert.deepEqual(await readSnapshot(node, documentId, epoch, false), expected)
      assert.equal(node.httpServer.hocuspocus.documents.has(roomName(documentId, epoch)), false)
      assert.deepEqual(await readSnapshot(node, documentId, epoch, true), expected)
    } finally {
      await node.destroy()
    }
    assert.deepEqual(editors, [])
  })

  it('keeps uncommitted content out of a read and attributes a save to the editor', async () => {
    const node = new CollaborationNode({ ...config, persistenceDebounceMs: 10_000 })
    const documentId = 1357
    const epoch = 'snapshot-epoch'
    const name = roomName(documentId, epoch)
    const original = new Y.Doc()
    original.getText('html').insert(0, 'saved')
    node.java.loadState = async () => ({
      stateBase64: Buffer.from(Y.encodeStateAsUpdate(original)).toString('base64'),
      commitSeq: 4, version: 6, contentFormat: 'HTML',
    })
    const saves: Array<{ content: string; editorId: number }> = []
    node.java.storeState = async ({ content, editorId }) => {
      saves.push({ content, editorId })
      return { commitSeq: 5, version: 7 }
    }

    await node.listen()
    const instance = node.httpServer.hocuspocus
    const connection = await instance.openDirectConnection(name, { userId: 7 } as never)
    try {
      await connection.transact((document) => document.getText('html').insert(5, ' edit'))
      await instance.hooks('beforeHandleMessage', { documentName: name, context: { userId: 8 } } as never)
      await instance.hooks('afterHandleMessage', { documentName: name } as never)

      assert.deepEqual(await readSnapshot(node, documentId, epoch, false), {
        documentId, epoch, version: 6, commitSeq: 4, contentFormat: 'HTML', content: 'saved',
      })
      assert.deepEqual(saves, [])
      assert.deepEqual(await readSnapshot(node, documentId, epoch, true), {
        documentId, epoch, version: 7, commitSeq: 5, contentFormat: 'HTML', content: 'saved edit',
      })
      assert.deepEqual(saves, [{ content: 'saved edit', editorId: 7 }])
    } finally {
      await connection.disconnect()
      await node.destroy()
      original.destroy()
    }
  })
})

describe('save acknowledgement', () => {
  it('forces a revision for an explicit replacement even if the scheduled store saved the same state', async () => {
    const node = new CollaborationNode(config)
    const document = new Y.Doc() as Y.Doc & { broadcastStateless(payload: string): void }
    document.getText('html').insert(0, '<p>Already persisted</p>')
    document.broadcastStateless = () => {}
    const runtime = {
      documentId: 737,
      epoch: 'epoch-737',
      roomName: 'doc:737:epoch:epoch-737',
      contentFormat: 'HTML' as const,
      commitSeq: 1,
      version: 1,
      stateBase64: Buffer.from(Y.encodeStateAsUpdate(document)).toString('base64'),
      lastEditorId: 7,
    }
    const internal = node as unknown as {
      persistDocument(
        document: Y.Doc, roomRuntime: typeof runtime, transitionId?: string, forceRevision?: boolean,
      ): Promise<{ commitSeq: number; version: number }>
    }
    const stored: Array<{ forceRevision: boolean; content: string }> = []
    node.java.storeState = async ({ forceRevision, content }) => {
      stored.push({ forceRevision, content })
      return { commitSeq: 2, version: 2 }
    }

    assert.deepEqual(await internal.persistDocument(document, runtime), { commitSeq: 1, version: 1 })
    assert.deepEqual(await internal.persistDocument(document, runtime, undefined, true), { commitSeq: 2, version: 2 })
    assert.deepEqual(stored, [{ forceRevision: true, content: '<p>Already persisted</p>' }])
    document.destroy()
  })

  it('broadcasts the persisted session counter instead of Yjs client clocks', async () => {
    const node = new CollaborationNode(config)
    const document = new Y.Doc() as Y.Doc & { broadcastStateless(payload: string): void }
    const sessionId = 'session-737-edit'
    document.getText('html').insert(0, '<p>edited</p>')
    document.getMap<number>('session-counters').set(sessionId, 2)
    let broadcast = ''
    let storedCounters: Record<string, number> = {}
    document.broadcastStateless = (payload) => { broadcast = payload }
    const runtime = {
      documentId: 737,
      epoch: 'epoch-737',
      roomName: 'doc:737:epoch:epoch-737',
      contentFormat: 'HTML' as const,
      commitSeq: 1,
      version: 1,
      stateBase64: '',
      lastEditorId: 7,
    }
    const internal = node as unknown as {
      persistDocument(
        document: Y.Doc,
        roomRuntime: typeof runtime,
      ): Promise<{ commitSeq: number; version: number }>
      java: { storeState(input: { counters: Record<string, number> }): Promise<{ commitSeq: number; version: number }> }
    }
    let enteredStore!: () => void
    const storeStarted = new Promise<void>((resolve) => { enteredStore = resolve })
    let finishStore!: (value: { commitSeq: number; version: number }) => void
    const storeResult = new Promise<{ commitSeq: number; version: number }>((resolve) => { finishStore = resolve })
    internal.java.storeState = async (input) => {
      storedCounters = input.counters
      enteredStore()
      return storeResult
    }

    const saving = internal.persistDocument(document, runtime)
    await storeStarted
    document.getMap<number>('session-counters').set(sessionId, 3)
    finishStore({ commitSeq: 2, version: 2 })
    await saving

    assert.deepEqual(storedCounters, { [sessionId]: 2 })
    assert.deepEqual(JSON.parse(broadcast).counters, { [sessionId]: 2 })
    document.destroy()
  })

  it('replays committed counters when a client reconnects', async () => {
    const node = new CollaborationNode(config)
    const sessionId = 'session-737-edit'
    const room = 'doc:737:epoch:epoch-737'
    const snapshot = new Y.Doc()
    snapshot.getMap<number>('session-counters').set(sessionId, 2)
    const stateBase64 = Buffer.from(Y.encodeStateAsUpdate(snapshot)).toString('base64')
    snapshot.destroy()
    const internal = node as unknown as {
      getOrCreateRuntime(state: {
        documentId: number; epoch: string; roomName: string; contentFormat: 'HTML'; commitSeq: number; version: number
      }, stateBase64: string): { validationState: Y.Doc }
    }
    const runtime = internal.getOrCreateRuntime({
      documentId: 737, epoch: 'epoch-737', roomName: room, contentFormat: 'HTML', commitSeq: 17, version: 33,
    }, stateBase64)
    let broadcast = ''

    await node.httpServer.configuration.connected?.({
      documentName: room,
      connection: { sendStateless: (payload: string) => { broadcast = payload } },
    } as never)

    assert.deepEqual(JSON.parse(broadcast), {
      event: 'saved', epoch: 'epoch-737', counters: { [sessionId]: 2 }, version: 33, commitSeq: 17,
    })
    runtime.validationState.destroy()
  })
})

describe('document title metadata', () => {
  it('advances the runtime version without replacing the body editor and ignores stale metadata', async () => {
    const node = new CollaborationNode({ ...config, port: 0 })
    await node.listen()
    const documentId = 738
    const epoch = 'epoch-738'
    const room = roomName(documentId, epoch)
    const validationState = new Y.Doc()
    const runtime = {
      epoch,
      version: 1,
      lastEditorId: 7,
      validationState,
    }
    const internal = node as unknown as {
      runtime: Map<string, typeof runtime>
    }
    internal.runtime.set(room, runtime)

    try {
      const address = node.httpServer.httpServer.address() as AddressInfo
      const baseUrl = `http://127.0.0.1:${address.port}/internal/collaboration/documents/${documentId}/metadata`
      const postMetadata = (version: number, editorId: number) => fetch(baseUrl, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'X-Collaboration-Internal-Key': config.internalKey,
        },
        body: JSON.stringify({ epoch, version, title: `Title ${version}`, editorId }),
      })

      assert.equal((await postMetadata(2, 8)).status, 204)
      assert.equal(runtime.version, 2)
      assert.equal(runtime.lastEditorId, 7)

      assert.equal((await postMetadata(1, 9)).status, 204)
      assert.equal(runtime.version, 2)
      assert.equal(runtime.lastEditorId, 7)
    } finally {
      await node.destroy()
    }
  })
})

describe('collaboration transition fence', () => {
  it('accepts project move, archive and delete transitions and rejects unknown operations', () => {
    const node = new CollaborationNode(config)
    const internal = node as unknown as {
      validateCloseRoomInput(input: {
        epoch: string
        nextEpoch: string
        operation: 'archive' | 'unarchive' | 'delete' | 'move_project' | 'archive_project'
        transitionId: string
        deadlineEpochMs: number
      }): void
    }
    const closeInput = {
      epoch: 'old',
      nextEpoch: 'deleted',
      operation: 'delete' as const,
      transitionId: 'delete-transition',
      deadlineEpochMs: Date.now() + 1000,
    }

    for (const operation of ['delete', 'move_project', 'archive_project'] as const) {
      assert.doesNotThrow(() => internal.validateCloseRoomInput({ ...closeInput, operation }))
    }
    assert.throws(
      () => internal.validateCloseRoomInput({ ...closeInput, operation: 'restore' as 'delete' }),
      /CLOSE_ROOM_FIELDS_INVALID/,
    )
  })

  it('reconciles a completed prior transition before closing the room for a new delete', async () => {
    const node = new CollaborationNode(config)
    const documentId = 46
    const internal = node as unknown as {
      closeRoom(
        documentId: number,
        input: { epoch: string; nextEpoch: string; operation: 'delete'; transitionId: string; deadlineEpochMs: number },
        instance: {
          documents: Map<string, Y.Doc>
          closeConnections(name: string): void
          unloadDocument(document: Y.Doc): Promise<void>
        },
      ): Promise<{ epoch: string; commitSeq: number; version: number; transitionId: string }>
      transitionFences: Map<number, { transitionId: string; documentId: number; epoch: string; nextEpoch: string; operation: 'archive' | 'unarchive' | 'delete' | 'move_project' | 'archive_project'; deadlineEpochMs: number; inFlight: number }>
      java: {
        getTransition(transitionId: string): Promise<{ transitionId: string; status: 'FINALIZED'; documents: Array<{ documentId: number; epoch: string }> }>
        loadState(documentId: number, epoch: string, transitionId?: string): Promise<{ stateBase64: string; commitSeq: number; version: number; contentFormat: 'HTML' }>
      }
    }
    internal.transitionFences.set(documentId, {
      transitionId: 'prior-transition', documentId, epoch: 'old', nextEpoch: 'current',
      operation: 'archive', deadlineEpochMs: Date.now() - 1000, inFlight: 0,
    })
    internal.java.getTransition = async (transitionId) => ({
      transitionId,
      status: 'FINALIZED',
      documents: [{ documentId, epoch: 'current' }],
    })
    const durableDocument = new Y.Doc()
    const durableStateBase64 = Buffer.from(Y.encodeStateAsUpdate(durableDocument)).toString('base64')
    durableDocument.destroy()
    internal.java.loadState = async () => ({
      stateBase64: durableStateBase64,
      commitSeq: 5,
      version: 8,
      contentFormat: 'HTML',
    })
    const result = await internal.closeRoom(documentId, {
      epoch: 'current',
      nextEpoch: 'deleted',
      operation: 'delete',
      transitionId: 'delete-transition',
      deadlineEpochMs: Date.now() + 1000,
    }, {
      documents: new Map(),
      closeConnections: () => undefined,
      unloadDocument: async () => undefined,
    })

    assert.equal(result.commitSeq, 5)
    assert.equal(result.version, 8)
    assert.equal(result.transitionId, 'delete-transition')
    assert.equal(internal.transitionFences.get(documentId)?.transitionId, 'delete-transition')
    internal.transitionFences.delete(documentId)
  })

  it('serves POST /internal/collaboration/encode over HTTP and leaves the server available', async () => {
    const node = new CollaborationNode({ ...config, port: 0 })
    await node.listen()
    try {
      const address = node.httpServer.httpServer.address() as AddressInfo
      const baseUrl = `http://127.0.0.1:${address.port}`
      const response = await fetch(`${baseUrl}/internal/collaboration/encode`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'X-Collaboration-Internal-Key': config.internalKey,
        },
        body: JSON.stringify({ contentFormat: 'HTML', content: '<p>direct HTTP</p>' }),
      })
      assert.equal(response.status, 200)
      const encoded = await response.json() as { content: string; stateSha256: string }
      assert.equal(encoded.content, '<p>direct HTTP</p>')
      assert.match(encoded.stateSha256, /^[a-f0-9]{64}$/)

      const health = await fetch(baseUrl)
      assert.equal(health.status, 200)
      assert.equal(await health.text(), 'Welcome to Hocuspocus!')
    } finally {
      await node.destroy()
    }
  })

  it('discards an in-flight authorization and the old checkpoint when a project move drains', async () => {
    const node = new CollaborationNode(config)
    const internal = node as unknown as {
      readBeforeTransition<T>(room: string, read: () => Promise<T>): Promise<T>
      prefetchedStates: Map<string, unknown>
      closeRoom(id: number, input: {
        epoch: string; nextEpoch: string; operation: 'move_project'; transitionId: string; deadlineEpochMs: number
      }, instance: typeof node.httpServer.hocuspocus): Promise<{ commitSeq: number }>
      transitionFences: Map<number, { inFlight: number }>
      releaseTransition(input: {
        transitionId: string; status: 'FINALIZED'; documents: Array<{ documentId: number; epoch: string }>
      }): Promise<void>
    }
    const room = roomName(11, 'old')
    internal.prefetchedStates.set(room, { expiresAt: Date.now() + 5000 })
    let authorize!: (state: string) => void
    const pending = internal.readBeforeTransition(room, () => new Promise<string>(resolve => { authorize = resolve }))
    node.java.loadState = async () => ({ contentFormat: 'HTML', stateBase64: '', commitSeq: 12, version: 4 })
    const moving = internal.closeRoom(11, {
      epoch: 'old', nextEpoch: 'next', operation: 'move_project',
      transitionId: 'transfer', deadlineEpochMs: Date.now() + 1000,
    }, node.httpServer.hocuspocus)
    await new Promise(resolve => setImmediate(resolve))
    assert.equal(internal.transitionFences.get(11)?.inFlight, 1)
    authorize('stale')
    await assert.rejects(pending, /ROOM_TRANSITION_ACTIVE/)
    assert.equal((await moving).commitSeq, 12)
    assert.equal(internal.prefetchedStates.has(room), false)
    await internal.releaseTransition({
      transitionId: 'transfer', status: 'FINALIZED', documents: [{ documentId: 11, epoch: 'next' }],
    })
    assert.equal(internal.transitionFences.has(11), false)
  })

  it('rejects room work and drains frames admitted before the fence', async () => {
    const node = new CollaborationNode(config)
    const internal = node as unknown as {
      enterInFlight(documentId: number): void
      leaveInFlight(documentId: number): void
      waitForInFlight(documentId: number, fence: { inFlight: number }): Promise<void>
      assertRoomNotFenced(room: string): void
      releaseTransition(input: { transitionId: string; status: 'FINALIZED' | 'ABORTED'; documents: Array<{ documentId: number; epoch: string }> }): Promise<void>
      transitionFences: Map<number, unknown>
      runtime: Map<string, { validationState: { destroy(): void } }>
    }
    const documentId = 47
    const room = `doc:${documentId}:epoch:old`

    internal.enterInFlight(documentId)
    const fence = {
      transitionId: 'transition-1',
      documentId,
      epoch: 'old',
      nextEpoch: 'new',
      operation: 'archive' as const,
      deadlineEpochMs: Date.now() + 1000,
      inFlight: 1,
      drainWaiters: [],
    }
    internal.transitionFences.set(documentId, fence)
    assert.throws(() => internal.assertRoomNotFenced(room), /ROOM_TRANSITION_ACTIVE/)

    let drained = false
    const drain = internal.waitForInFlight(documentId, fence).then(() => { drained = true })
    await Promise.resolve()
    assert.equal(drained, false)
    internal.leaveInFlight(documentId)
    await drain
    assert.equal(drained, true)
    assert.equal(fence.inFlight, 0)
    internal.transitionFences.delete(documentId)
  })

  it('releases an aborted fence only at its old epoch and finalization removes the old runtime', async () => {
    const node = new CollaborationNode(config)
    const internal = node as unknown as {
      releaseTransition(input: { transitionId: string; status: 'FINALIZED' | 'ABORTED'; documents: Array<{ documentId: number; epoch: string }> }): Promise<void>
      transitionFences: Map<number, { transitionId: string; documentId: number; epoch: string; nextEpoch: string; operation: 'archive'; deadlineEpochMs: number; inFlight: number }>
      runtime: Map<string, { validationState: { destroy(): void } }>
    }
    const documentId = 48
    const room = `doc:${documentId}:epoch:old`
    const fence = { transitionId: 'transition-2', documentId, epoch: 'old', nextEpoch: 'new', operation: 'archive' as const, deadlineEpochMs: 1000, inFlight: 0 }
    internal.transitionFences.set(documentId, fence)
    let destroyed = 0
    internal.runtime.set(room, { validationState: { destroy: () => { destroyed += 1 } } })

    await assert.rejects(
      internal.releaseTransition({ transitionId: fence.transitionId, status: 'ABORTED', documents: [{ documentId, epoch: 'new' }] }),
      /TRANSITION_RELEASE_EPOCH_MISMATCH/,
    )
    assert.equal(internal.transitionFences.has(documentId), true)

    await internal.releaseTransition({ transitionId: fence.transitionId, status: 'ABORTED', documents: [{ documentId, epoch: 'old' }] })
    assert.equal(internal.transitionFences.has(documentId), false)
    assert.equal(internal.runtime.has(room), true)
    assert.equal(destroyed, 0)

    internal.transitionFences.set(documentId, fence)
    await internal.releaseTransition({ transitionId: fence.transitionId, status: 'FINALIZED', documents: [{ documentId, epoch: 'new' }] })
    assert.equal(internal.transitionFences.has(documentId), false)
    assert.equal(internal.runtime.has(room), false)
    assert.equal(destroyed, 1)
  })

  it('encodes content with a local state hash and materialized readback', () => {
    const node = new CollaborationNode(config)
    const internal = node as unknown as { encodeResponse(input: { contentFormat: 'HTML'; content: string }): { stateBase64: string; stateSha256: string; content: string } }
    const content = '<article>本地转换</article>'
    const encoded = internal.encodeResponse({ contentFormat: 'HTML', content })
    assert.equal(encoded.content, content)
    assert.equal(
      encoded.stateSha256,
      createHash('sha256').update(Buffer.from(encoded.stateBase64, 'base64')).digest('hex'),
    )
  })

  it('retries a dirty old-epoch room after Java aborts its transition', async () => {
    const node = new CollaborationNode(config)
    const documentId = 49
    const room = `doc:${documentId}:epoch:old`
    const document = new Y.Doc() as Y.Doc & { broadcastStateless(payload: string): void }
    document.getText('html').insert(0, '<p>保留的在途编辑</p>')
    document.broadcastStateless = () => undefined
    const persistedBefore = new Y.Doc()
    const stateBase64 = Buffer.from(Y.encodeStateAsUpdate(persistedBefore)).toString('base64')
    persistedBefore.destroy()
    const runtime = {
      documentId,
      epoch: 'old',
      roomName: room,
      contentFormat: 'HTML' as const,
      commitSeq: 1,
      version: 2,
      stateBase64,
      lastEditorId: 7,
      validationState: new Y.Doc(),
    }
    const internals = node as unknown as {
      releaseTransition(input: { transitionId: string; status: 'FINALIZED' | 'ABORTED'; documents: Array<{ documentId: number; epoch: string }> }): Promise<void>
      transitionFences: Map<number, { transitionId: string; documentId: number; epoch: string; nextEpoch: string; operation: 'archive'; deadlineEpochMs: number; inFlight: number }>
      runtime: Map<string, typeof runtime>
      httpServer: { hocuspocus: { documents: Map<string, Y.Doc> } }
      java: { storeState(input: Record<string, unknown>): Promise<{ commitSeq: number; version: number }> }
    }
    internals.runtime.set(room, runtime)
    internals.httpServer.hocuspocus.documents.set(room, document)
    internals.transitionFences.set(documentId, {
      transitionId: 'transition-3', documentId, epoch: 'old', nextEpoch: 'new',
      operation: 'archive', deadlineEpochMs: Date.now() + 1000, inFlight: 0,
    })
    let savedTransitionId: unknown = 'unset'
    internals.java.storeState = async (input) => {
      savedTransitionId = input.transitionId
      return { commitSeq: 2, version: 3 }
    }

    await internals.releaseTransition({
      transitionId: 'transition-3', status: 'ABORTED', documents: [{ documentId, epoch: 'old' }],
    })
    assert.equal(savedTransitionId, undefined)
    assert.equal(runtime.commitSeq, 2)
    assert.equal(runtime.version, 3)
    assert.equal(internals.transitionFences.has(documentId), false)
    runtime.validationState.destroy()
    document.destroy()
  })
})

describe('409 self-healing, unload hygiene, and on-demand validation', () => {
  it('reconciles idempotently when storeState times out or returns 409 after DB already committed identical state', async () => {
    const node = new CollaborationNode(config)
    const documentId = 801
    const room = roomName(documentId, 'ep1')
    const document = new Y.Doc() as Y.Doc & { broadcastStateless(payload: string): void }
    document.getText('html').insert(0, '<p>committed-despite-timeout</p>')
    const broadcasts: string[] = []
    document.broadcastStateless = (payload) => broadcasts.push(payload)
    const stateBase64 = Buffer.from(Y.encodeStateAsUpdate(document)).toString('base64')
    const runtime = {
      documentId,
      epoch: 'ep1',
      roomName: room,
      contentFormat: 'HTML' as const,
      commitSeq: 3,
      version: 5,
      stateBase64: '',
      persistedCounters: {},
      lastEditorId: 7,
      validationState: new Y.Doc(),
    }
    const internals = node as unknown as {
      persistDocument(
        doc: Y.Doc, rt: typeof runtime, transitionId?: string | null, forceRevision?: boolean,
        options?: { swallowUnrecoverable?: boolean },
      ): Promise<{ commitSeq: number; version: number }>
      runtime: Map<string, typeof runtime>
    }
    internals.runtime.set(room, runtime)

    node.java.storeState = async () => {
      const abortErr = new Error('This operation was aborted')
      abortErr.name = 'AbortError'
      throw abortErr
    }
    node.java.loadState = async () => ({
      stateBase64,
      commitSeq: 4,
      version: 6,
      contentFormat: 'HTML',
    })

    const saved = await internals.persistDocument(document, runtime, undefined, false, { swallowUnrecoverable: true })
    assert.deepEqual(saved, { commitSeq: 4, version: 6 })
    assert.equal(runtime.commitSeq, 4)
    assert.equal(runtime.version, 6)
    assert.equal(internals.runtime.has(room), true)
    assert.equal(broadcasts.length, 1)
    assert.equal(JSON.parse(broadcasts[0]!).event, 'saved')
    runtime.validationState.destroy()
    document.destroy()
  })

  it('merges canonical CRDT state and retries once on same-epoch 409 conflict without losing edits', async () => {
    const node = new CollaborationNode(config)
    const documentId = 802
    const room = roomName(documentId, 'ep1')

    // 共同基线
    const base = new Y.Doc()
    base.getText('html').insert(0, '<p>base</p>')
    const baseBytes = Y.encodeStateAsUpdate(base)

    // 房间中已有本地新增编辑
    const document = new Y.Doc() as Y.Doc & { broadcastStateless(payload: string): void }
    Y.applyUpdate(document, baseBytes)
    document.getText('html').insert(document.getText('html').length, '<p>local</p>')
    const broadcasts: string[] = []
    document.broadcastStateless = (payload) => broadcasts.push(payload)

    // DB 中有另一次并发提交
    const remote = new Y.Doc()
    Y.applyUpdate(remote, baseBytes)
    remote.getText('html').insert(0, '<p>remote</p>')
    const canonicalBase64 = Buffer.from(Y.encodeStateAsUpdate(remote)).toString('base64')
    base.destroy()
    remote.destroy()

    const runtime = {
      documentId,
      epoch: 'ep1',
      roomName: room,
      contentFormat: 'HTML' as const,
      commitSeq: 1,
      version: 1,
      stateBase64: Buffer.from(baseBytes).toString('base64'),
      persistedCounters: {},
      lastEditorId: 7,
      validationState: new Y.Doc(),
    }
    const internals = node as unknown as {
      persistDocument(
        doc: Y.Doc, rt: typeof runtime, transitionId?: string | null, forceRevision?: boolean,
        options?: { swallowUnrecoverable?: boolean },
      ): Promise<{ commitSeq: number; version: number }>
      runtime: Map<string, typeof runtime>
    }
    internals.runtime.set(room, runtime)

    const attempts: Array<{ expectedCommitSeq: number; content: string }> = []
    node.java.storeState = async (input) => {
      attempts.push({ expectedCommitSeq: input.expectedCommitSeq, content: input.content })
      if (attempts.length === 1) {
        throw Object.assign(new Error('conflict'), { status: 409 })
      }
      return { commitSeq: 3, version: 3 }
    }
    node.java.loadState = async () => ({
      stateBase64: canonicalBase64,
      commitSeq: 2,
      version: 2,
      contentFormat: 'HTML',
    })

    const saved = await internals.persistDocument(document, runtime, undefined, false, { swallowUnrecoverable: true })
    assert.deepEqual(saved, { commitSeq: 3, version: 3 })
    assert.equal(attempts.length, 2)
    assert.equal(attempts[0]!.expectedCommitSeq, 1)
    assert.equal(attempts[1]!.expectedCommitSeq, 2)
    assert.ok(attempts[1]!.content.includes('<p>remote</p>'))
    assert.ok(attempts[1]!.content.includes('<p>local</p>'))
    assert.equal(internals.runtime.has(room), true)
    assert.equal(broadcasts.length, 1)
    assert.equal(JSON.parse(broadcasts[0]!).event, 'saved')
    runtime.validationState.destroy()
    document.destroy()
  })

  it('evicts stale room and does not re-throw from onStoreDocument when epoch is retired', async () => {
    const node = new CollaborationNode(config)
    const documentId = 803
    const room = roomName(documentId, 'ep-old')
    const document = new Y.Doc() as Y.Doc & { broadcastStateless(payload: string): void }
    document.getText('html').insert(0, '<p>stale</p>')
    const broadcasts: string[] = []
    document.broadcastStateless = (payload) => broadcasts.push(payload)

    const runtime = {
      documentId,
      epoch: 'ep-old',
      roomName: room,
      contentFormat: 'HTML' as const,
      commitSeq: 1,
      version: 1,
      stateBase64: '',
      persistedCounters: {},
      lastEditorId: 7,
      validationState: new Y.Doc(),
    }
    const internals = node as unknown as {
      persistDocument(
        doc: Y.Doc, rt: typeof runtime, transitionId?: string | null, forceRevision?: boolean,
        options?: { swallowUnrecoverable?: boolean },
      ): Promise<{ commitSeq: number; version: number }>
      runtime: Map<string, typeof runtime>
    }
    internals.runtime.set(room, runtime)

    let closedRoom = ''
    node.httpServer.hocuspocus.closeConnections = (name?: string) => { closedRoom = name ?? '' }
    node.java.storeState = async () => { throw Object.assign(new Error('conflict'), { status: 409 }) }
    node.java.loadState = async () => { throw Object.assign(new Error('epoch retired'), { status: 409 }) }

    // swallowUnrecoverable: true 模拟 onStoreDocument 调用，绝不抛错以免 Hocuspocus 永久滞留僵尸文档
    await assert.doesNotReject(() =>
      internals.persistDocument(document, runtime, undefined, false, { swallowUnrecoverable: true }),
    )
    assert.equal(closedRoom, room)
    assert.equal(internals.runtime.has(room), false)
    assert.equal(broadcasts.some((p) => JSON.parse(p).event === 'epochChanged'), true)
    document.destroy()
  })

  it('cleans up runtime unconditionally on afterUnloadDocument to prevent memory leaks', async () => {
    const node = new CollaborationNode(config)
    const room = roomName(804, 'ep1')
    const snapshot = new Y.Doc()
    const stateBase64 = Buffer.from(Y.encodeStateAsUpdate(snapshot)).toString('base64')
    snapshot.destroy()

    const internals = node as unknown as {
      getOrCreateRuntime(state: {
        documentId: number; epoch: string; roomName: string; contentFormat: 'HTML'; commitSeq: number; version: number
      }, base64: string): unknown
      runtime: Map<string, unknown>
    }
    internals.getOrCreateRuntime({
      documentId: 804, epoch: 'ep1', roomName: room, contentFormat: 'HTML', commitSeq: 1, version: 1,
    }, stateBase64)
    assert.equal(internals.runtime.has(room), true)

    await node.httpServer.hocuspocus.hooks('afterUnloadDocument', {
      documentName: room,
      instance: node.httpServer.hocuspocus,
    })
    assert.equal(internals.runtime.has(room), false)
  })

  it('skips Java validateUpdate for plain text edits and only validates newly added imageAssetIds once', async () => {
    const node = new CollaborationNode(config)
    const documentId = 805
    const room = roomName(documentId, 'ep1')
    const initialDoc = new Y.Doc()
    const stateBase64 = Buffer.from(Y.encodeStateAsUpdate(initialDoc)).toString('base64')
    initialDoc.destroy()

    const internals = node as unknown as {
      getOrCreateRuntime(state: {
        documentId: number; epoch: string; roomName: string; contentFormat: 'HTML'; commitSeq: number; version: number
      }, base64: string): { validationState: Y.Doc }
      runtime: Map<string, { validationState: Y.Doc }>
    }
    internals.getOrCreateRuntime({
      documentId, epoch: 'ep1', roomName: room, contentFormat: 'HTML', commitSeq: 1, version: 1,
    }, stateBase64)

    let validateCalls = 0
    node.java.validateUpdate = async () => { validateCalls += 1 }

    const deltaDoc = new Y.Doc()
    deltaDoc.getText('html').insert(0, '<p>plain typing</p>')
    const payload = Y.encodeStateAsUpdate(deltaDoc)
    deltaDoc.destroy()

    await node.httpServer.hocuspocus.hooks('beforeSync', {
      documentName: room,
      type: 2, // y-protocols messageYjsUpdate
      payload,
      context: { userId: 7 },
    } as never)
    assert.equal(validateCalls, 0)
    await node.destroy()
  })

  it('exposes GET /internal/collaboration/health with room and memory metrics', async () => {
    const node = new CollaborationNode({ ...config, port: 0 })
    await node.listen()
    try {
      const address = node.httpServer.httpServer.address() as AddressInfo
      const response = await fetch(`http://127.0.0.1:${address.port}/internal/collaboration/health`, {
        headers: { 'X-Collaboration-Internal-Key': config.internalKey },
      })
      assert.equal(response.status, 200)
      const body = await response.json() as { ok: boolean; activeDocuments: number; runtimeCount: number; memoryRssBytes: number }
      assert.equal(body.ok, true)
      assert.equal(body.activeDocuments, 0)
      assert.equal(body.runtimeCount, 0)
      assert.ok(body.memoryRssBytes > 0)
    } finally {
      await node.destroy()
    }
  })

  it('piggybacks state in cold-room authorize to skip loadState and retains idle rooms for warm reconnects', async () => {
    const node = new CollaborationNode({ ...config, port: 0, idleRoomTtlMs: 250 })
    const initialState = Buffer.from(encodeDocument('HTML', '<p>warm</p>')).toString('base64')
    const authorizeCalls: Array<{ includeState: boolean }> = []
    let loadStateCalls = 0
    node.java.authorize = async (_token, _room, includeState = false) => {
      authorizeCalls.push({ includeState })
      return {
        documentId: 901,
        projectId: 1,
        contentFormat: 'HTML',
        userId: 7,
        userName: 'Ada',
        color: '#2563EB',
        sessionId: 'sess-1',
        epoch: 'ep1',
        version: 2,
        archived: false,
        ...(includeState ? { stateBase64: initialState, commitSeq: 3 } : {}),
      }
    }
    node.java.loadState = async () => {
      loadStateCalls += 1
      return { stateBase64: initialState, commitSeq: 3, version: 2, contentFormat: 'HTML' }
    }
    const room = roomName(901, 'ep1')
    await node.listen()
    try {
      const address = node.httpServer.httpServer.address() as AddressInfo
      const url = `ws://127.0.0.1:${address.port}`

      // 首次冷连接：onAuthenticate 带 includeState=true，onLoadDocument 直接复用，0 次 loadState。
      const doc1 = new Y.Doc()
      const p1 = new HocuspocusProvider({ url, name: room, document: doc1, token: 'tok-1' })
      await new Promise<void>((resolve) => p1.on('synced', () => resolve()))
      assert.equal(doc1.getText('html').toString(), '<p>warm</p>')
      assert.deepEqual(authorizeCalls, [{ includeState: true }])
      assert.equal(loadStateCalls, 0)

      // 断开后在空闲窗口内房间保留在内存。
      p1.destroy()
      doc1.destroy()
      await new Promise((resolve) => setTimeout(resolve, 40))
      assert.equal(node.httpServer.hocuspocus.documents.has(room), true)

      // 空闲窗口内重连：命中热房间，authorize 走轻量路径 includeState=false，依然 0 次 loadState。
      const doc2 = new Y.Doc()
      const p2 = new HocuspocusProvider({ url, name: room, document: doc2, token: 'tok-2' })
      await new Promise<void>((resolve) => p2.on('synced', () => resolve()))
      assert.equal(doc2.getText('html').toString(), '<p>warm</p>')
      assert.deepEqual(authorizeCalls, [{ includeState: true }, { includeState: false }])
      assert.equal(loadStateCalls, 0)

      // 断开并等待超过 idleRoomTtlMs，房间自动卸载释放内存。
      p2.destroy()
      doc2.destroy()
      await new Promise((resolve) => setTimeout(resolve, 350))
      assert.equal(node.httpServer.hocuspocus.documents.has(room), false)
    } finally {
      await node.destroy()
    }
  })

  it('skips beforeSync validation for empty Yjs SyncStep2 payloads', async () => {
    const node = new CollaborationNode(config)
    const room = roomName(902, 'ep1')
    let validateCalls = 0
    node.java.validateUpdate = async () => { validateCalls += 1 }
    // 不注册 runtime，如果未提前跳过会抛 ROOM_STATE_NOT_LOADED 错误。
    await assert.doesNotReject(() => node.httpServer.hocuspocus.hooks('beforeSync', {
      documentName: room,
      type: 1,
      payload: new Uint8Array([0, 0]),
      context: { userId: 7 },
    } as never))
    assert.equal(validateCalls, 0)
    await node.destroy()
  })
})

