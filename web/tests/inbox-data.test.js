import test from 'node:test'
import assert from 'node:assert/strict'
import { fetchPage, fetchStats, fetchDevices, cursorFor, tokyoDayBounds } from '../src/inboxData.js'
import { validateConfig } from '../src/appwrite.js'

const owner = 'test-user'
const mock = fn => ({ tables: { listRows: async args => {
  const queries = args.queries.map(JSON.parse)
  assert.deepEqual(queries[0], { method: 'equal', attribute: 'owner_id', values: [owner] })
  return fn(queries, args)
} } })
const rows = Array.from({ length: 100 }, (_, i) => ({ $id: String(i), name: 'demo' }))

test('one lookahead row and stable ordering', async () => {
  const result = await fetchPage(mock((q, args) => {
    assert.equal(args.tableId, 'relay_sms')
    assert.deepEqual(q.slice(1,3).map(x => x.attribute), ['received_at', '$id'])
    assert.equal(q[3].values[0], 21)
    return { rows: rows.slice(0, 21) }
  }), { owner })
  assert.equal(result.messages.length, 20)
  assert.equal(cursorFor(result.messages.at(-1)), '19')
  assert.ok(result.hasNext)
})

test('device, cursor and quoted search', async () => {
  const query = 'a"b'
  const result = await fetchPage(mock(q => {
    assert.deepEqual(q.slice(4,6).map(x => x.values[0]), ['phone', '19'])
    const terms = q.at(-1).values
    assert.deepEqual(terms.map(x => x.attribute), ['sender','recipient','body','device_id'])
    assert.equal(terms[1].values[0], query)
    assert.equal(terms[3].values[0], 'phone')
    return { rows: [] }
  }), { owner, query, device: 'phone', devices: { phone: query }, cursor: '19' })
  assert.equal(result.hasNext, false)
})

test('batch devices', async () => {
  const devices = await fetchDevices(mock((q, args) => {
    assert.equal(args.tableId, 'relay_devices')
    if (q.at(-1).method !== 'cursorAfter') return { rows }
    assert.equal(q.at(-1).values[0], '99')
    return { rows: [{ $id: 'last' }] }
  }), owner)
  assert.equal(devices.last, '未命名设备')
})

test('Tokyo midnight', () => {
  assert.deepEqual(tokyoDayBounds(new Date('2026-01-01T15:00Z')), {
    start: '2026-01-01T15:00:00.000Z', end: '2026-01-02T15:00:00.000Z'
  })
})

test('count only', async () => {
  const stats = await fetchStats(mock((q, args) => {
    assert.ok(args.total)
    assert.deepEqual(q[1].values, ['$id'])
    return { total: q.length > 3 ? 2 : 80 }
  }), owner)
  assert.equal(stats.today, 2)
  assert.equal(stats.total, 80)
})
test('reject missing owner', () => assert.rejects(fetchPage(null, {}), /登录/))
test('discard stale results', async () => {
  const controller = new AbortController()
  await assert.rejects(fetchPage(mock(() => {
    controller.abort()
    return { rows }
  }), { owner, signal: controller.signal }), { name: 'AbortError' })
})
test('public configuration', () => {
  assert.ok(validateConfig('http://example.com/v1', owner))
  assert.ok(validateConfig('https://example.com/v1', 'a'.repeat(100)))
  assert.equal(validateConfig('https://sgp.cloud.appwrite.io/v1', owner), '')
})
