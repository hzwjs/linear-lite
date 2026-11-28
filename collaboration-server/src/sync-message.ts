export const isDocumentUpdateSyncType = (type: number): boolean => type === 1 || type === 2

/** Yjs v1 空更新编码固定为 [0, 0]（0 个 struct 列表、0 个 delete 集合）；握手空 SyncStep2 可直接跳过。 */
export const isEmptyYjsUpdate = (payload: Uint8Array): boolean =>
  payload.length === 0 || (payload.length === 2 && payload[0] === 0 && payload[1] === 0)
