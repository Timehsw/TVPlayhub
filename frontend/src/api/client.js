import axios from 'axios'
import { message } from 'antd'

const client = axios.create({
  baseURL: '/',
  timeout: 90000,
  withCredentials: true,
})

/**
 * 统一的接口错误：message 是给用户看的中文说明，hint 是建议，detail 是技术细节（折叠展示）。
 */
export class ApiError extends Error {
  constructor(msg, info = {}) {
    super(msg)
    this.name = 'ApiError'
    this.code = info.code || 'UNKNOWN'
    this.hint = info.hint || ''
    this.detail = info.detail || ''
    this.status = info.status || 0
  }
}

export function isAbortError(err) {
  return axios.isCancel(err) || err?.code === 'ERR_CANCELED'
}

function toApiError(err) {
  if (err instanceof ApiError) return err
  const res = err.response
  const data = res?.data
  if (res && data && typeof data === 'object' && (data.message || data.error)) {
    return new ApiError(data.message || data.error, {
      code: data.code || 'REQUEST_FAILED',
      hint: data.hint,
      detail: data.detail,
      status: res.status,
    })
  }
  if (res) {
    const s = res.status
    let msg = '请求没有成功，请稍后重试。'
    if (s === 404) msg = '请求的页面或资源不存在。服务本身是正常的。'
    else if (s >= 500) msg = '服务暂时不可用，请稍后重试。'
    return new ApiError(msg, { code: `HTTP_${s}`, detail: `HTTP ${s}`, status: s })
  }
  if (err.code === 'ECONNABORTED' || /timeout/i.test(err.message || '')) {
    return new ApiError('请求超时。', { code: 'CLIENT_TIMEOUT', hint: '站点响应较慢时会出现，可稍后重试。', detail: err.message })
  }
  return new ApiError('连接不上 TVPlayhub 服务。', { code: 'NETWORK', hint: '请确认服务正在运行、网络正常。', detail: err.message })
}

export function errorText(err) {
  if (!err) return ''
  return err.hint ? `${err.message}${err.hint}` : err.message || '请求失败'
}

// 配置丢失（比如服务重启）时，由 store 注册重新加载配置的方法，拦截器自动重试一次
let configReloader = null
let reloadPromise = null

export function setConfigReloader(fn) {
  configReloader = fn
}

let messageInitialized = false

export function initMessageHandler() {
  if (messageInitialized) return
  messageInitialized = true

  client.interceptors.response.use(
    (res) => res,
    async (err) => {
      if (isAbortError(err)) return Promise.reject(err)

      const apiErr = toApiError(err)
      const cfg = err.config || {}

      const lost = apiErr.code === 'SITE_NOT_FOUND' || apiErr.code === 'CONFIG_NOT_LOADED'
      if (lost && configReloader && !cfg.__retried && !String(cfg.url || '').includes('/api/config/load')) {
        cfg.__retried = true
        try {
          reloadPromise = reloadPromise || configReloader().finally(() => { reloadPromise = null })
          await reloadPromise
          return client(cfg)
        } catch {
          // 重新加载失败，继续按原错误处理
        }
      }

      // 配置类错误由调用方展示；站点类请求自己展示（silent）
      if (!cfg.silent && !apiErr.code.startsWith('CONFIG_')) {
        message.error({ key: apiErr.code, content: errorText(apiErr), duration: 4 })
      }
      return Promise.reject(apiErr)
    }
  )
}

export async function getJson(url, config) {
  const res = await client.get(url, config)
  return res.data
}

export async function postJson(url, body, config) {
  const res = await client.post(url, body, config)
  return res.data
}

export default client
