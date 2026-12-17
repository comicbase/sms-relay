// 隔离 UI 测试：525 条虚构短信，不连接 Appwrite，不读取真实配置。
import React, { useState } from 'react'
import { createRoot } from 'react-dom/client'
import { Dashboard } from '../src/App.jsx'
import '../src/styles.css'

let rows = Array.from({ length: 525 }, (_, index) => ({
  id: `00000000-0000-0000-0000-${String(index + 1).padStart(12, '0')}`,
  client_message_id: `fake-${index + 1}`, sender: '10001',
  recipient: index === 2 ? null : index % 2 ? '09000000000' : '+8613800000000',
  sim_slot: index % 2, device_id: index % 2 ? 'device-b' : 'device-a',
  body: index === 0 ? '最旧测试 slow' : index === 1 ? 'fast' : `虚构分页测试 ${index + 1}`,
  received_at: '2026-09-03T10:00:00.000000+00:00',
}))
const devices = [{ id: 'device-a', name: '虚构手机 A' }, { id: 'device-b', name: '虚构手机 B' }]
let listener = () => {}
let pageRequests = 0
let countRequests = 0
let failNext = false
let notify = () => {}
const client = {
  subscribe(callback, status) { listener = callback; status('SUBSCRIBED'); return () => { listener = () => {} } },
  tables: {
    async listRows({ tableId, queries, total }) {
      const sms = tableId === 'relay_sms'
      if (total) countRequests++
      else if (sms) pageRequests++
      notify()
      if (sms && !total && failNext) { failNext = false; throw Error('虚构网络错误，请重试') }
      let data = (sms ? rows : devices).map((row) => ({ ...row, $id: row.id, owner_id: 'demo' }))
      const parsed = queries.map(JSON.parse)
      function matches(row, { method, attribute, values }) {
        if (method === 'or') return values.some((term) => matches(row, term))
        const value = row[attribute]
        if (method === 'equal') return values.includes(value)
        if (method === 'contains') return value?.toLowerCase().includes(values[0].toLowerCase())
        if (method === 'greaterThanEqual') return Date.parse(value) >= Date.parse(values[0])
        if (method === 'lessThan') return Date.parse(value) < Date.parse(values[0])
        return true
      }
      data = data.filter((row) => parsed.every((q) => matches(row, q)))
      data.sort((a,b) => a.id.localeCompare(b.id) * (sms ? -1 : 1))
      const param = (name) => parsed.find((q) => q.method === name)?.values[0]
      const start = data.findIndex((row) => row.id === param('cursorAfter')) + 1
      await new Promise((resolve) => setTimeout(resolve, queries.join('').includes('slow') ? 1200 : 50))
      return { rows: data.slice(start, start + param('limit')), total: data.length }
    },
  },
}
function Preview() {
  const [, redraw] = useState(0)
  notify = () => queueMicrotask(() => redraw((n) => n + 1))
  const insert = () => {
    const id = rows.length + 1
    rows = [{ ...rows[0], id: `00000000-0000-0000-0000-${String(id).padStart(12, '0')}`, body: `新短信测试 ${id}` }, ...rows]
    for (let i = 0; i < 10; i++) listener()
  }
  return <><div style={{ padding: 12 }}><strong>虚构数据测试</strong> <button onClick={insert}>模拟一批新短信事件</button> <button onClick={() => { failNext = true }}>下次列表请求失败</button> <output>列表请求 {pageRequests} · 统计请求 {countRequests}</output></div><Dashboard client={client} session={{ user: { $id: 'demo', email: 'test@example.invalid' } }} onChangeConfig={() => {}} /></>
}
createRoot(document.getElementById('root')).render(<Preview />)
