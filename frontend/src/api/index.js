import { getJson, postJson } from './client'

// 站点相关请求设置 silent：错误由各页面自己用可读的方式展示，避免一次批量操作弹出一堆提示
const quiet = { silent: true }

export function loadConfig(url) {
  return postJson('/api/config/load', { url })
}

export function getConfig() {
  return getJson('/api/config')
}

export function getHealth() {
  return getJson('/api/health')
}

export function sourceHome(key) {
  return getJson(`/api/source/${encodeURIComponent(key)}/home`, {
    params: { filter: true },
    ...quiet,
  })
}

export function sourceCategory(key, tid, pg = 1, extend = {}) {
  return postJson(`/api/source/${encodeURIComponent(key)}/category`, {
    tid,
    pg: String(pg),
    filter: true,
    extend,
  }, quiet)
}

export function sourceSearch(key, wd, quick = false, config = {}) {
  return getJson(`/api/source/${encodeURIComponent(key)}/search`, {
    params: { wd, quick },
    ...quiet,
    ...config,
  })
}

export function sourceDetail(key, id, config = {}) {
  return getJson(`/api/source/${encodeURIComponent(key)}/detail`, {
    params: { id },
    ...quiet,
    ...config,
  })
}

export function sourcePlay(key, flag, id) {
  return getJson(`/api/source/${encodeURIComponent(key)}/play`, {
    params: { flag, id },
    ...quiet,
  })
}

// 站点可用性探测：服务端依次做 搜索 -> 详情 -> 取播放地址 -> 读取视频数据
export function probeSite(key, keywords, config = {}) {
  return getJson(`/api/source/${encodeURIComponent(key)}/probe`, {
    params: { wd: keywords },
    timeout: 120000,
    ...quiet,
    ...config,
  })
}

export function searchAll(wd, quick = false) {
  return getJson('/api/search/all', {
    params: { wd, quick },
    ...quiet,
  })
}

export function liveBootstrap(playlistUrl, epgUrl) {
  return postJson('/api/live/bootstrap', { playlistUrl, epgUrl })
}

export function batchDetail(items) {
  return postJson('/api/batch/detail', { items }, quiet)
}

export function getProgress(id) {
  return getJson(`/api/progress/${id}`, quiet)
}
