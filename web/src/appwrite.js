import { Client, Account, TablesDB, Realtime, Channel } from 'appwrite'

export const databaseId = '6b22d5440024db848bcb'
const storage = 'smsrelay.appwrite.config'

export function validateConfig(url, key) {
  try {
    const parsed = new URL(url)
    if (parsed.protocol !== 'https:' || parsed.username || parsed.password ||
        parsed.search || parsed.hash || !/^\/v1\/?$/.test(parsed.pathname)) throw new Error()
  } catch { return '请填写以 /v1 结尾的 HTTPS API Endpoint' }
  return /^[a-zA-Z0-9][a-zA-Z0-9._-]{0,35}$/.test(key) ? '' : '请填写 Project ID，切勿填写 API Key'
}

export function getSavedConfig() {
  const env = import.meta.env || {}
  const config = { url: env.VITE_APPWRITE_URL?.trim(), key: env.VITE_APPWRITE_PROJECT_ID?.trim() }
  if (config.url && config.key && !validateConfig(config.url, config.key)) return config
  try {
    const saved = JSON.parse(localStorage.getItem(storage))
    if (saved?.key && !validateConfig(saved.url, saved.key)) return saved
  } catch { /* 配置损坏时重新填写 */ }
  return { url: '', key: '' }
}

export function saveConfig(url, key) {
  localStorage.setItem(storage, JSON.stringify({ url: url.trim(), key: key.trim() }))
}
export function clearConfig() { localStorage.removeItem(storage) }

export function makeClient({ url, key }) {
  const sdk = new Client().setEndpoint(url.replace(/\/$/, '')).setProject(key)
  const account = new Account(sdk)
  const tables = new TablesDB(sdk)
  return {
    account, tables,
    subscribe(changed, status) {
      const realtime = new Realtime(sdk)
      realtime.onOpen(() => status('SUBSCRIBED'))
      realtime.onClose(() => status('CLOSED'))
      realtime.onError(() => status('CHANNEL_ERROR'))
      const pending = realtime.subscribe(Channel.tablesdb(databaseId).table('relay_sms').row(), ({ events }) => {
        if (events.some((name) => name.endsWith('.create'))) changed()
      }).catch(() => status('CHANNEL_ERROR'))
      return () => { void pending.finally(() => realtime.disconnect()).catch(() => {}) }
    },
  }
}
