import { Query } from 'appwrite'
import { databaseId } from './appwrite.js'

export const PAGE_SIZE = 20
export const cursorFor = (message) => message.id

// 行权限由 Appwrite 验证，额外按当前账号过滤共享记录。
async function list(client, owner, tableId, queries, signal, total = false) {
  if (!owner) throw new Error('请先登录')
  signal?.throwIfAborted()
  const result = await client.tables.listRows({
    databaseId, tableId, queries: [Query.equal('owner_id', owner), ...queries], total,
  })
  signal?.throwIfAborted()
  return result
}

export async function fetchPage(client, { owner, query = '', device = 'all', devices = {}, cursor, signal }) {
  const queries = [Query.orderDesc('received_at'), Query.orderDesc('$id'), Query.limit(PAGE_SIZE + 1)]
  if (device !== 'all') queries.push(Query.equal('device_id', device))
  if (cursor) queries.push(Query.cursorAfter(cursor))
  const text = query.trim()
  if (text) {
    const terms = ['sender', 'recipient', 'body'].map((field) => Query.contains(field, text))
    const ids = Object.keys(devices).filter((id) => devices[id].toLowerCase().includes(text.toLowerCase()))
    if (ids.length) terms.push(Query.equal('device_id', ids))
    queries.push(Query.or(terms))
  }
  const { rows } = await list(client, owner, 'relay_sms', queries, signal)
  return {
    messages: rows.slice(0, PAGE_SIZE).map((row) => ({ ...row, id: row.$id, created_at: row.$createdAt })),
    hasNext: rows.length > PAGE_SIZE,
  }
}

export function tokyoDayBounds(now = new Date()) {
  const day = new Date(now.getTime() + 9 * 3600000).toISOString().slice(0, 10)
  const start = new Date(`${day}T00:00:00+09:00`)
  return { start: start.toISOString(), end: new Date(start.getTime() + 86400000).toISOString() }
}

export async function fetchStats(client, owner, signal, now = new Date()) {
  const { start, end } = tokyoDayBounds(now)
  const count = async (...filters) => {
    const result = await list(client, owner, 'relay_sms', [Query.select(['$id']), Query.limit(1), ...filters], signal, true)
    if (!Number.isInteger(result.total)) throw new Error('未返回计数')
    return result.total
  }
  const [total, today] = await Promise.all([count(), count(Query.greaterThanEqual('received_at', start), Query.lessThan('received_at', end))])
  return { total, today, updatedAt: now }
}

export async function fetchDevices(client, owner, signal) {
  const devices = Object.create(null)
  let after
  for (;;) {
    const queries = [Query.orderAsc('$id'), Query.limit(100), Query.select(['$id', 'name'])]
    if (after) queries.push(Query.cursorAfter(after))
    const { rows } = await list(client, owner, 'relay_devices', queries, signal)
    for (const row of rows) devices[row.$id] = row.name || '未命名设备'
    if (rows.length < 100) return devices
    after = rows.at(-1).$id
  }
}
