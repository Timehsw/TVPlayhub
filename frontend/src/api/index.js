import { getJson, postJson } from './client'

const quiet = { silent: true }
const sitePath = (uid, action) => `/api/source/${encodeURIComponent(uid)}/${action}`
export const sourceSearch = (uid, wd, sourceId) =>
  getJson(sitePath(uid, 'search'), { ...quiet, timeout: 30000, params: { wd, quick: false, sourceId } })
export const sourceDetail = (uid, id, sourceId) =>
  getJson(sitePath(uid, 'detail'), { ...quiet, params: { id, sourceId } })
export const sourcePlay = (uid, flag, id, sourceId) =>
  getJson(sitePath(uid, 'play'), { ...quiet, params: { flag, id, sourceId } })
export const liveBootstrap = (playlistUrl, epgUrl) => postJson('/api/live/bootstrap', { playlistUrl, epgUrl })
