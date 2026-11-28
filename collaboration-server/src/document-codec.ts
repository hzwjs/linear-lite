import { ServerBlockNoteEditor } from '@blocknote/server-util'
import * as Y from 'yjs'
import {
  BLOCKNOTE_FRAGMENT,
  extractImageAssetIds,
  HTML_TEXT_FIELD,
  createDocumentSchema,
} from '../../collaboration-schema.js'
import type { ContentFormat } from './types.js'

const editor = ServerBlockNoteEditor.create({ schema: createDocumentSchema() as never })

function parseBlocks(content: string) {
  const parsed: unknown = JSON.parse(content)
  if (!Array.isArray(parsed)) throw new TypeError('BLOCKNOTE content must be a JSON block array')
  return parsed as Parameters<typeof editor.blocksToYDoc>[0]
}

function blocksFromState(state: Uint8Array) {
  const doc = new Y.Doc()
  try {
    Y.applyUpdate(doc, state)
    return editor.yDocToBlocks(doc, BLOCKNOTE_FRAGMENT)
  } finally {
    doc.destroy()
  }
}

export function createDocumentCodec() {
  return {
    encode(content: string): Uint8Array {
      const doc = editor.blocksToYDoc(parseBlocks(content), BLOCKNOTE_FRAGMENT)
      try {
        return Y.encodeStateAsUpdate(doc)
      } finally {
        doc.destroy()
      }
    },
    decode(state: Uint8Array): string {
      return JSON.stringify(blocksFromState(state))
    },
    inspect(state: Uint8Array) {
      return blocksFromState(state)
    },
  }
}

const blockNoteCodec = createDocumentCodec()

export function materializeDocument(contentFormat: ContentFormat, state: Uint8Array): string {
  if (contentFormat === 'HTML') {
    const doc = new Y.Doc()
    try {
      Y.applyUpdate(doc, state)
      return doc.getText(HTML_TEXT_FIELD).toString()
    } finally {
      doc.destroy()
    }
  }
  return blockNoteCodec.decode(state)
}

export function encodeDocument(contentFormat: ContentFormat, content: string): Uint8Array {
  if (contentFormat === 'HTML') {
    const doc = new Y.Doc()
    try {
      doc.getText(HTML_TEXT_FIELD).insert(0, content)
      return Y.encodeStateAsUpdate(doc)
    } finally {
      doc.destroy()
    }
  }
  return blockNoteCodec.encode(content)
}

export function extractImageAssetIdsFromYDoc(doc: Y.Doc): number[] {
  const ids = new Set<number>()
  const visit = (node: Y.XmlFragment | Y.XmlElement | Y.XmlText) => {
    if (node instanceof Y.XmlElement && node.nodeName.toLowerCase() === 'documentimage') {
      const assetId = Number(node.getAttribute('imageAssetId'))
      if (Number.isSafeInteger(assetId) && assetId > 0) ids.add(assetId)
    }
    if (node instanceof Y.XmlFragment) {
      for (const child of node.toArray()) {
        if (child instanceof Y.XmlElement || child instanceof Y.XmlFragment) visit(child)
      }
    }
  }
  visit(doc.getXmlFragment(BLOCKNOTE_FRAGMENT))
  return [...ids].sort((left, right) => left - right)
}

export function materializeAndInspectDoc(contentFormat: ContentFormat, doc: Y.Doc) {
  if (contentFormat === 'HTML') {
    const content = doc.getText(HTML_TEXT_FIELD).toString()
    return { content, contentBytes: Buffer.byteLength(content, 'utf8'), imageAssetIds: [] as number[] }
  }
  const blocks = editor.yDocToBlocks(doc, BLOCKNOTE_FRAGMENT)
  const content = JSON.stringify(blocks)
  const imageAssetIds = extractImageAssetIds(blocks)
  return { content, contentBytes: Buffer.byteLength(content, 'utf8'), imageAssetIds }
}

export function materializeAndInspect(contentFormat: ContentFormat, state: Uint8Array) {
  const doc = new Y.Doc()
  try {
    Y.applyUpdate(doc, state)
    return materializeAndInspectDoc(contentFormat, doc)
  } finally {
    doc.destroy()
  }
}
