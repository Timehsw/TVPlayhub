import { create } from 'zustand'
import { message } from 'antd'
import * as api from '../api'
import * as platform from '../api/platform'
import { normalizeList, normalizeVideoCard, mergeVideosByName } from '../utils'
import { baselineFor } from '../utils/siteStatus'
import { availableSites, watchMatches } from '../utils/platform'

// Serialize writes from a tab so an older timeupdate cannot overwrite a later pause or clear.
let writes = Promise.resolve()
let personalRevision = 0
let readSequence = 0
function persist(action) {
  personalRevision++
  const result = writes.then(action)
  writes = result.catch((error) =>
    message.error({ key: 'personal-sync', content: `个人记录同步失败：${error.message}` }),
  )
  return result
}
export const useStore = create((set, get) => ({
  searchKeyword: '',
  wallVideos: [],
  searchReport: null,
  searchProgress: null,
  searchError: '',
  resultCatalog: null,
  searchHistory: [],
  history: [],
  personalError: '',
  liveChannels: [],
  liveGroups: [],
  currentLiveChannelId: '',
  currentLiveSourceIndex: 0,
  flushWrites: () => writes,
  async refreshPersonal() {
    const request = ++readSequence
    await writes
    const revision = personalRevision
    try {
      const data = await platform.personal()
      if (request === readSequence && revision === personalRevision)
        set({ history: data.watchHistory || [], searchHistory: data.searchHistory || [], personalError: '' })
      return data
    } catch (error) {
      set({ personalError: error.message })
      throw error
    }
  },
  async clearHistory() {
    await persist(platform.clearWatch)
    set({ history: [] })
  },
  async clearSearchHistory() {
    await persist(platform.clearSearch)
    set({ searchHistory: [] })
  },
  upsertHistory(entry) {
    const next = { ...entry, timestamp: Date.now() }
    const rest = get().history.filter((h) => !watchMatches(h, entry.packageId, entry.sourceUid, entry.vodId))
    set({ history: [next, ...rest].slice(0, 120) })
    return persist(() => platform.watch(next))
  },
  updateHistoryTime(packageId, uid, vodId, episodeName, time) {
    const entry = get().history.find(
      (h) => watchMatches(h, packageId, uid, vodId) && h.episodeName === episodeName,
    )
    const currentTime = Math.floor(time)
    if (!entry || !Number.isFinite(currentTime) || currentTime <= 0 || entry.currentTime === currentTime)
      return
    get()
      .upsertHistory({ ...entry, currentTime })
      .catch(() => {})
  },
  async searchVideos(value) {
    const keyword = value.trim()
    if (!keyword || get().searchProgress) return
    set({
      searchKeyword: keyword,
      searchProgress: { done: 0, total: 0 },
      wallVideos: [],
      searchError: '',
      searchReport: null,
      resultCatalog: null,
    })
    try {
      // Pin the source for all requests in this search. A new search always reads the server again.
      const catalog = await platform.current()
      const queue = availableSites(catalog, baselineFor(catalog.id)),
        total = queue.length
      const cards = [],
        failures = []
      let done = 0,
        hits = 0
      set({
        resultCatalog: catalog,
        searchProgress: { done, total },
        searchHistory: [keyword, ...get().searchHistory.filter((k) => k !== keyword)].slice(0, 20),
      })
      persist(() => platform.recordSearch(keyword)).catch(() => {})
      const worker = async () => {
        while (queue.length) {
          const site = queue.shift()
          try {
            const payload = await api.sourceSearch(site.uid, keyword, catalog.id)
            const found = normalizeList(payload).map((v) => ({
              ...normalizeVideoCard(v, site),
              sourceUid: site.uid,
            }))
            if (found.length) hits++
            cards.push(...found)
          } catch (e) {
            failures.push({ site: site.name, reason: e.message })
          }
          done++
          set({ searchProgress: { done, total }, wallVideos: [...cards] })
        }
      }
      await Promise.all(Array.from({ length: Math.min(4, total) }, worker))
      if (catalog.settings?.aiEnabled && cards.length > 1) {
        set({ searchProgress: { done, total, ai: true } })
        try {
          const names = [...new Set(cards.map((c) => c.name))]
          const { content } = await platform.aiChat(
            `搜索词：${keyword}。将列表中同一影片的不同名称映射到标准片名，保留不同季、续集的区别。只返回 JSON 对象 {"mapping":{"原名":"标准名"},"best":"最匹配标准名"}。片名：${JSON.stringify(names)}`,
          )
          const result = JSON.parse(content.match(/\{[\s\S]*\}/)?.[0] || '{}')
          const merged = mergeVideosByName(cards, result.mapping)
          set({ wallVideos: merged.map((c) => ({ ...c, isBestMatch: c.name === result.best })) })
        } catch {
          /* Ordinary results remain available if the optional AI service is offline. */
        }
      }
      set({ searchReport: { total, hits, failures } })
    } catch (e) {
      set({ searchError: e.message })
    } finally {
      set({ searchProgress: null })
    }
  },
  clearResults() {
    set({ searchKeyword: '', wallVideos: [], searchReport: null, searchError: '', resultCatalog: null })
  },
  async loadLiveData(playlistUrl, epgUrl) {
    const res = await api.liveBootstrap(playlistUrl, epgUrl),
      map = new Map()
    for (const ch of res.channels || []) {
      const name = String(ch.name || '').trim()
      if (!name) continue
      if (!map.has(name))
        map.set(name, {
          id: ch.id || name,
          name,
          group: ch.group || '未分组',
          logo: ch.logo,
          programmes: [],
          sources: [],
        })
      const item = map.get(name)
      if (ch.url) item.sources.push({ url: ch.url, label: `源${item.sources.length + 1}` })
      if (ch.programmes?.length) item.programmes = ch.programmes
    }
    const channels = [...map.values()],
      groups = new Map()
    for (const ch of channels) groups.set(ch.group, (groups.get(ch.group) || 0) + 1)
    set({
      liveChannels: channels,
      liveGroups: [...groups].map(([name, count]) => ({ name, count })),
      currentLiveChannelId: channels[0]?.id || '',
      currentLiveSourceIndex: 0,
    })
  },
  selectLiveChannel(id) {
    set({ currentLiveChannelId: id, currentLiveSourceIndex: 0 })
  },
  selectLiveSource(index) {
    set({ currentLiveSourceIndex: index })
  },
  selectNextLiveSource() {
    const s = get(),
      ch = s.liveChannels.find((c) => c.id === s.currentLiveChannelId),
      next = s.currentLiveSourceIndex + 1
    if (!ch || next >= ch.sources.length) return false
    set({ currentLiveSourceIndex: next })
    return true
  },
}))
