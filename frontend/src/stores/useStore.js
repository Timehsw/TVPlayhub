import { create } from 'zustand'
import * as api from '../api'
import { isAbortError, setConfigReloader } from '../api/client'
import {
  normalizeList, normalizeClasses, normalizeVideoCard, normalizeDetail,
  buildPlayableUrl, mergeVideosByName, classIdOf,
} from '../utils'
import { CUSTOM_PACKAGE_ID, DEFAULT_PACKAGE_ID, packageById, packageForUrl } from '../data/packages'
import { TEST_KEYWORDS, baselineFor, isUsable, siteId } from '../utils/siteStatus'

const HISTORY_KEY = 'playhub:history'
const SETTINGS_KEY = 'playhub:settings'
const CONFIG_HISTORY_KEY = 'playhub:config-history'
const SEARCH_HISTORY_KEY = 'playhub:search-history'
const SITE_RESULTS_KEY = 'playhub:site-results:v1'
const SHOW_ALL_KEY = 'playhub:show-all-sites'
const TEST_KEYWORDS_KEY = 'playhub:test-keywords'
const PACKAGE_KEY = 'playhub:packageId'
const CUSTOM_URL_KEY = 'playhub:customConfigUrl'
const SELECTED_SITE_PREFIX = 'playhub:selectedSiteId:'
const SEARCH_TIMEOUT_MS = 25000 // 与服务端单次站点调用的 25 秒上限一致
const TRANSIENT_CODES = new Set(['UPSTREAM_TIMEOUT', 'BUSY', 'CLIENT_TIMEOUT'])
const MAX_HISTORY = 120
const MAX_SEARCH_HISTORY = 20
const groupLinesCache = new Map()

function groupKey(entry) {
  if (!entry.isGroup) return `${entry.sourceUid}::${entry.vodId}`
  const sources = entry.sources || []
  const sourceHash = sources.map((s) => s.uid || s.key || '').sort().join(',')
  return `group::${entry.title}::${sourceHash}`
}

function configHistoryKey(url) {
  const raw = String(url || '').trim()
  if (!raw) return HISTORY_KEY
  let h = 0
  for (let i = 0; i < raw.length; i++) {
    h = ((h << 5) - h + raw.charCodeAt(i)) | 0
  }
  return `${HISTORY_KEY}:${Math.abs(h).toString(36)}`
}

function loadLS(key, fallback) {
  try {
    const raw = localStorage.getItem(key)
    return raw ? JSON.parse(raw) : fallback
  } catch {
    return fallback
  }
}

function saveLS(key, value) {
  try { localStorage.setItem(key, JSON.stringify(value)) } catch {}
}

// 把任意错误整理成页面可展示的形式
function errorInfo(err) {
  return {
    message: err?.message || '请求失败',
    hint: err?.hint || '',
    detail: err?.detail || '',
    code: err?.code || 'UNKNOWN',
  }
}

// 站点测试结果 = 内置基线 + 本地重测结果，取较新的一份
function resultFor(state, site) {
  const id = siteId(site)
  const local = state.siteResults?.[state.packageId]?.[id]
  const base = baselineFor(state.packageId)[id]
  if (local && (!base || (local.checkedAt || 0) >= (base.checkedAt || 0))) return { ...local, origin: 'local' }
  return base ? { ...base, origin: 'baseline' } : null
}

async function aiMergeVideos(videos, settings, keyword) {
  const names = [...new Set(videos.map((v) => v.name).filter(Boolean))]
  if (!names.length) return null

  const prompt = `你是视频分析助手。用户搜索了"${keyword}"。

请完成以下任务：
1. 分析下面的视频列表，将"同一部影片"的不同源合并（名字相似有细微差异如"流浪地球2"和"流浪地球2 4K"）
2. 注意区分：vlog、演唱会、复盘、番外、特别篇、续集、不同季数 不算同一部影片
3. 只有正片内容才算同一部，如"流浪地球2"和"流浪地球2 高清版"算同一部，但"流浪地球2"和"流浪地球2番外"不算
4. 从所有合并后的影片中，选出"一个"最符合用户搜索"${keyword}"的影片
5. 没有相似名称的视频映射到自己

只输出JSON：{"mapping": {"原名": "标准名", ...}, "best": "最符合的标准名"}

视频列表：
${names.map((n, i) => `${i + 1}. ${n}`).join('\n')}`

  try {
    const res = await fetch(`${settings.aiUrl}/v1/chat/completions`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'Authorization': `Bearer ${settings.aiKey}` },
      body: JSON.stringify({ model: settings.aiModel || 'gpt-4o-mini', messages: [{ role: 'user', content: prompt }], temperature: 0.1 }),
    })
    const data = await res.json()
    const content = data.choices?.[0]?.message?.content || ''
    const jsonMatch = content.match(/\{[\s\S]*\}/)
    if (!jsonMatch) return null
    const parsed = JSON.parse(jsonMatch[0])
    return { mapping: parsed.mapping || parsed, best: parsed.best || '' }
  } catch (err) {
    console.error('AI merge error:', err)
    return null
  }
}

async function aiMergeDetails(details, settings) {
  const validDetails = details.filter((d) => d && (d.desc || d.director || d.actor))
  if (validDetails.length === 0) return null
  if (validDetails.length === 1) return validDetails[0]

  const prompt = `你是视频信息整合助手。下面是同一部影片从不同源获取的详细信息，请整合成一个最完整的版本。

规则：
1. 保留所有有用的信息（导演、演员、简介、类型、年份、地区等）
2. 如果不同源的信息有冲突，选择最详细、最准确的那个
3. 简介要完整，不要截断
4. 只输出JSON格式

输出格式：
{"name": "影片名", "desc": "完整简介", "director": "导演", "actor": "演员", "type": "类型", "year": "年份", "area": "地区"}

源信息：
${validDetails.map((d, i) => `源${i + 1}: ${JSON.stringify({ name: d.name, desc: d.desc?.substring(0, 200), director: d.director, actor: d.actor, type: d.type, year: d.year, area: d.area })}`).join('\n')}`

  try {
    const res = await fetch(`${settings.aiUrl}/v1/chat/completions`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'Authorization': `Bearer ${settings.aiKey}` },
      body: JSON.stringify({ model: settings.aiModel || 'gpt-4o-mini', messages: [{ role: 'user', content: prompt }], temperature: 0.1 }),
    })
    const data = await res.json()
    const content = data.choices?.[0]?.message?.content || ''
    const jsonMatch = content.match(/\{[\s\S]*\}/)
    if (!jsonMatch) return validDetails[0]
    const parsed = JSON.parse(jsonMatch[0])
    return { ...validDetails[0], ...parsed }
  } catch {
    return validDetails[0]
  }
}

export const useStore = create((set, get) => ({
  configUrl: '',
  config: null,
  configHistory: loadLS(CONFIG_HISTORY_KEY, []),
  bootstrapped: false,

  packageId: localStorage.getItem(PACKAGE_KEY) || DEFAULT_PACKAGE_ID,
  siteResults: loadLS(SITE_RESULTS_KEY, {}),
  showAllSites: loadLS(SHOW_ALL_KEY, false),
  testKeywords: localStorage.getItem(TEST_KEYWORDS_KEY) || TEST_KEYWORDS,
  testing: {},
  testRun: { active: false, total: 0, done: 0, current: '', stopped: false, error: '' },
  wallError: null,
  configError: null,
  detailError: null,
  searchReport: null,

  sources: [],
  selectedSourceUid: '',

  classes: [],
  activeClassId: '',

  wallVideos: [],
  wallMode: 'home',
  wallTitle: '',
  wallPagination: { page: 1, pageCount: 1, total: 0 },
  searchKeyword: '',
  searchProgress: { active: false, total: 0, completed: 0, aiProcessing: false },
  searchCache: null,
  searchHistory: loadLS(SEARCH_HISTORY_KEY, []),

  currentDetail: null,
  detailCache: {},

  currentPlayback: null,

  history: loadLS(configHistoryKey(localStorage.getItem('playhub:configUrl') || ''), []),

  liveGroups: [],
  liveChannels: [],
  currentLiveChannelId: '',
  currentLiveSourceIndex: 0,
  liveSummary: null,

  settings: loadLS(SETTINGS_KEY, {
    searchScope: 'all', liveSourceUrl: '', liveEpgUrl: '',
    aiEnabled: false, aiUrl: '', aiKey: '', aiModel: '',
  }),

  loading: { config: false, wall: false, detail: false, player: false },

  getSelectedSource() {
    return get().sources.find((x) => x.uid === get().selectedSourceUid) || get().sources[0] || null
  },

  getSiteResult(site) {
    return resultFor(get(), site)
  },

  getSiteStatus(site) {
    return resultFor(get(), site)?.status || 'untested'
  },

  // 可用站点：可播放 + 未测试。全部判定为不可用时退回全部，避免出现空白页
  getUsableSources() {
    const all = get().sources
    const usable = all.filter((s) => isUsable(get().getSiteStatus(s)))
    return usable.length ? usable : all
  },

  // 站点栏展示的站点：默认只显示可用站点，可一键切换到全部
  getVisibleSources() {
    return get().showAllSites ? get().sources : get().getUsableSources()
  },

  setShowAllSites(value) {
    set({ showAllSites: value })
    saveLS(SHOW_ALL_KEY, value)
  },

  setTestKeywords(value) {
    set({ testKeywords: value })
    try { localStorage.setItem(TEST_KEYWORDS_KEY, value) } catch {}
  },

  async bootstrap() {
    try {
      const settings = loadLS(SETTINGS_KEY, {
        searchScope: 'all', liveSourceUrl: '', liveEpgUrl: '',
        aiEnabled: false, aiUrl: '', aiKey: '', aiModel: '',
      })
      // 第一次打开时默认加载内置的东篱配置，不需要用户先去设置里粘贴地址
      const configUrl = localStorage.getItem('playhub:configUrl') || packageById(DEFAULT_PACKAGE_ID).url
      const selectedSourceUid = localStorage.getItem('playhub:selectedSourceUid') || ''
      set({ settings, configUrl, selectedSourceUid, bootstrapped: true })
      if (configUrl) {
        try {
          await get().loadConfig(configUrl)
        } catch (err) {
          console.error('loadConfig error in bootstrap:', err)
        }
      }
    } catch (err) {
      console.error('bootstrap error:', err)
      set({ bootstrapped: true })
    }
  },

  async loadConfig(url) {
    set((s) => ({ loading: { ...s.loading, config: true }, wallError: null, configError: null }))
    try {
      const res = await api.loadConfig(url)
      const cfg = res.config || res
      const sites = (cfg.sites || []).filter((s) => s.searchable !== 0)
      const classes = normalizeClasses(cfg)
      const pkg = packageForUrl(url)
      const packageId = pkg ? pkg.id : CUSTOM_PACKAGE_ID

      set({
        configUrl: url, config: cfg, sources: sites, packageId,
        classes: classes.length ? classes : get().classes,
        activeClassId: '', searchCache: null, searchReport: null, bootstrapped: true,
        history: loadLS(configHistoryKey(url), []),
      })
      localStorage.setItem('playhub:configUrl', url)
      localStorage.setItem(PACKAGE_KEY, packageId)
      if (!pkg) localStorage.setItem(CUSTOM_URL_KEY, url)

      // 选站点：优先上次用过的（按稳定标识，不受序号变化影响），其次第一个可播放的站点
      const skipApis = new Set(['csp_Config', 'csp_LocalFile', 'csp_YGP', 'csp_Push', 'csp_Market', 'csp_Douban'])
      const candidates = sites.filter((s) => !skipApis.has(s.api))
      const statusOf = (s) => get().getSiteStatus(s)
      const savedId = localStorage.getItem(SELECTED_SITE_PREFIX + packageId)
      const chosen =
        candidates.find((s) => siteId(s) === savedId && (get().showAllSites || isUsable(statusOf(s)))) ||
        candidates.find((s) => statusOf(s) === 'playable') ||
        candidates.find((s) => isUsable(statusOf(s))) ||
        candidates[0] || sites[0]
      const selectedUid = chosen?.uid || ''

      set({ selectedSourceUid: selectedUid })
      localStorage.setItem('playhub:selectedSourceUid', selectedUid)
      if (chosen) localStorage.setItem(SELECTED_SITE_PREFIX + packageId, siteId(chosen))
      get().addConfigHistory(url)

      if (selectedUid) await get().loadHome()
    } catch (err) {
      console.error('loadConfig error:', err)
      // 配置加载失败时，把真实原因告诉用户（而不是显示一个空的站点首页）
      // 已经有可用的站点时保持原样（切换失败不应清空当前内容），错误由调用方弹窗提示
      set({ configError: errorInfo(err) })
      throw err
    } finally {
      set((s) => ({ loading: { ...s.loading, config: false } }))
    }
  },

  // 切换内置配置包（东篱 / 肥猫 / 自定义）。自定义但还没有地址时返回 'need-url'，由界面引导去设置里填写
  async selectPackage(id) {
    if (get().testRun.active) return false
    if (id === CUSTOM_PACKAGE_ID) {
      const saved = localStorage.getItem(CUSTOM_URL_KEY)
      if (!saved) return 'need-url'
      await get().loadConfig(saved)
      return true
    }
    const pkg = packageById(id)
    if (!pkg) return false
    if (get().packageId === id && get().sources.length) return true
    await get().loadConfig(pkg.url)
    return true
  },

  recordSiteResult(site, result) {
    const entry = { ...result, checkedAt: result.checkedAt || Date.now() }
    set((s) => {
      const next = { ...s.siteResults, [s.packageId]: { ...(s.siteResults[s.packageId] || {}), [siteId(site)]: entry } }
      saveLS(SITE_RESULTS_KEY, next)
      return { siteResults: next }
    })
  },

  // 只清掉本机重测的结果，恢复到随版本内置的测试结果
  clearLocalResults() {
    const next = { ...get().siteResults }
    delete next[get().packageId]
    set({ siteResults: next })
    saveLS(SITE_RESULTS_KEY, next)
  },

  async testSite(uid) {
    const site = get().sources.find((s) => s.uid === uid)
    if (!site || get().testing[uid]) return null
    set((s) => ({ testing: { ...s.testing, [uid]: true } }))
    try {
      let result = await api.probeSite(uid, get().testKeywords)
      // 超时、服务繁忙多半是网络波动或前一个站点占着线程，不能据此断定站点不可用，自动再测一次
      if (result.status === 'error' && TRANSIENT_CODES.has(result.code)) {
        await new Promise((resolve) => setTimeout(resolve, 2000))
        result = await api.probeSite(uid, get().testKeywords)
      }
      get().recordSiteResult(site, result)
      return result
    } catch (err) {
      // 连不上服务时不把站点标成出错，免得一次断网把所有结果都冲掉
      if (err.code === 'NETWORK') throw err
      const result = {
        status: 'error', stage: 'search', code: err.code || 'UNKNOWN',
        reason: err.message || '测试失败', hint: err.hint || '', detail: err.detail || '',
        checkedAt: Date.now(),
      }
      get().recordSiteResult(site, result)
      return result
    } finally {
      set((s) => {
        const testing = { ...s.testing }
        delete testing[uid]
        return { testing }
      })
    }
  },

  // 一键测试当前配置包里的全部站点（并发 2，避免把服务端的爬虫线程池打满）
  async testAll({ onlyUntested = false } = {}) {
    if (get().testRun.active) return
    const targets = get().sources.filter((s) => !onlyUntested || get().getSiteStatus(s) === 'untested')
    if (!targets.length) return
    set({ testRun: { active: true, total: targets.length, done: 0, current: '', stopped: false, error: '' } })

    const queue = [...targets]
    let fatal = ''
    const worker = async () => {
      while (queue.length && !get().testRun.stopped && !fatal) {
        const site = queue.shift()
        set((s) => ({ testRun: { ...s.testRun, current: site.name } }))
        try {
          await get().testSite(site.uid)
        } catch (err) {
          fatal = err.message || '连接中断'
        }
        set((s) => ({ testRun: { ...s.testRun, done: s.testRun.done + 1 } }))
      }
    }
    await Promise.all([worker(), worker()])
    set((s) => ({ testRun: { ...s.testRun, active: false, current: '', error: fatal } }))
  },

  cancelTestAll() {
    set((s) => ({ testRun: { ...s.testRun, stopped: true } }))
  },

  addConfigHistory(url) {
    const list = get().configHistory.filter((u) => u !== url)
    list.unshift(url)
    const trimmed = list.slice(0, 10)
    set({ configHistory: trimmed })
    saveLS(CONFIG_HISTORY_KEY, trimmed)
  },

  removeConfigHistory(url) {
    const list = get().configHistory.filter((u) => u !== url)
    set({ configHistory: list })
    saveLS(CONFIG_HISTORY_KEY, list)
  },

  addSearchHistory(keyword) {
    const list = get().searchHistory.filter((k) => k !== keyword)
    list.unshift(keyword)
    const trimmed = list.slice(0, MAX_SEARCH_HISTORY)
    set({ searchHistory: trimmed })
    saveLS(SEARCH_HISTORY_KEY, trimmed)
  },

  removeSearchHistory(keyword) {
    const list = get().searchHistory.filter((k) => k !== keyword)
    set({ searchHistory: list })
    saveLS(SEARCH_HISTORY_KEY, list)
  },

  clearSearchHistory() {
    set({ searchHistory: [] })
    saveLS(SEARCH_HISTORY_KEY, [])
  },

  async selectSource(uid) {
    set({ selectedSourceUid: uid, searchCache: null, searchReport: null, wallError: null, wallVideos: [], wallMode: 'home', classes: [], activeClassId: '' })
    localStorage.setItem('playhub:selectedSourceUid', uid)
    const site = get().sources.find((s) => s.uid === uid)
    if (site) localStorage.setItem(SELECTED_SITE_PREFIX + get().packageId, siteId(site))
    await get().loadHome()
  },

  async loadHome() {
    const source = get().getSelectedSource()
    if (!source) {
      set({ wallVideos: [], loading: { ...get().loading, wall: false } })
      return
    }
    set((s) => ({ loading: { ...s.loading, wall: true }, wallMode: 'home', wallTitle: source.name, searchCache: null, wallError: null }))
    try {
      const payload = await api.sourceHome(source.uid)
      const classes = normalizeClasses(payload)
      if (classes.length) set({ classes })
      const list = normalizeList(payload).map((v) => normalizeVideoCard(v, source))
      set({ wallVideos: list, wallPagination: { page: 1, pageCount: 1, total: list.length } })
      if (!list.length && classes.length) await get().loadCategory(classIdOf(classes[0]))
    } catch (err) {
      console.error('loadHome error:', err)
      set({ wallVideos: [], wallError: errorInfo(err) })
    } finally {
      set((s) => ({ loading: { ...s.loading, wall: false } }))
    }
  },

  async loadCategory(tid, page = 1) {
    const source = get().getSelectedSource()
    if (!source) return
    set((s) => ({ wallError: null, loading: { ...s.loading, wall: true }, wallMode: 'category', activeClassId: tid, wallTitle: get().classes.find((c) => classIdOf(c) === tid)?.type_name || tid }))
    try {
      const payload = await api.sourceCategory(source.uid, tid, page)
      const list = normalizeList(payload).map((v) => normalizeVideoCard(v, source))
      set({
        wallVideos: page === 1 ? list : [...get().wallVideos, ...list],
        wallPagination: { page: Number(payload.page || payload.pg || 1), pageCount: Number(payload.pagecount || payload.pageCount || 1), total: Number(payload.total || list.length) },
      })
    } catch (err) {
      console.error('loadCategory error:', err)
      set({ wallError: errorInfo(err) })
    } finally {
      set((s) => ({ loading: { ...s.loading, wall: false } }))
    }
  },

  async searchVideos(keyword) {
    if (!keyword?.trim()) return
    if (get().searchProgress.active) return

    const kw = keyword.trim()
    const scope = get().settings.searchScope
    const { settings } = get()
    const useAI = settings.aiEnabled && settings.aiUrl && settings.aiKey

    get().addSearchHistory(kw)

    set({
      wallMode: 'search', searchKeyword: kw, wallTitle: `搜索: ${kw}`,
      wallVideos: [], searchCache: null, searchReport: null, wallError: null,
      searchProgress: { active: true, total: 0, completed: 0, aiProcessing: false },
      loading: { ...get().loading, wall: true },
    })

    // 「全部」只搜可用站点（可播放 + 未测试），不再把已知失效的站点拖进来
    const targetSources = scope === 'current'
      ? [get().getSelectedSource()].filter(Boolean)
      : get().getUsableSources()

    const total = targetSources.length
    set((s) => ({ searchProgress: { ...s.searchProgress, total } }))

    const report = { keyword: kw, total, hit: 0, empty: 0, failed: [] }

    // 返回 { cards, error }：站点出错不再被悄悄吞掉，而是记录原因，搜索结束后给用户看
    const searchWithTimeout = async (src) => {
      const controller = new AbortController()
      const timeout = setTimeout(() => controller.abort(), SEARCH_TIMEOUT_MS)
      try {
        const payload = await api.sourceSearch(src.uid, kw, false, { signal: controller.signal })
        clearTimeout(timeout)
        return { cards: normalizeList(payload).map((v) => normalizeVideoCard(v, src)) }
      } catch (err) {
        clearTimeout(timeout)
        if (isAbortError(err)) {
          return { cards: [], error: { message: `站点响应超过 ${SEARCH_TIMEOUT_MS / 1000} 秒，已跳过。`, hint: '可能是站点较慢或已失效。', code: 'UPSTREAM_TIMEOUT' } }
        }
        return { cards: [], error: err }
      }
    }

    // Use backend multi-threaded searchAll for AI mode
    if (useAI) {
      try {
        const response = await api.searchAll(kw)
        const progressId = response.progressId

        if (progressId) {
          // Poll progress until done
          const results = await new Promise((resolve) => {
            const poll = async () => {
              try {
                const progress = await api.getProgress(progressId)
                if (progress.found) {
                  set((s) => ({ searchProgress: { ...s.searchProgress, completed: progress.completed, total: progress.total } }))
                  if (progress.done) {
                    resolve(progress.results || [])
                  } else {
                    setTimeout(poll, 300)
                  }
                } else {
                  setTimeout(poll, 300)
                }
              } catch { setTimeout(poll, 300) }
            }
            poll()
          })

          const allCards = results.map((v) => normalizeVideoCard(v, { uid: v.source_uid || v.key, name: v.source_name || v.name }))

          set((s) => ({ searchProgress: { ...s.searchProgress, aiProcessing: true } }))
          const aiResult = await aiMergeVideos(allCards, settings, kw)
          let finalVideos = allCards
          if (aiResult) {
            finalVideos = mergeVideosByName(allCards, aiResult.mapping)
            if (aiResult.best) {
              const bestIdx = finalVideos.findIndex((v) => v.name === aiResult.best)
              if (bestIdx >= 0) finalVideos[bestIdx].isBestMatch = true
            }
          }
          set({
            wallVideos: finalVideos,
            searchCache: { keyword: kw, videos: finalVideos },
            searchProgress: { active: false, total, completed: total, aiProcessing: false },
            loading: { ...get().loading, wall: false },
          })
          return
        }
      } catch (err) {
        console.log('searchAll failed, falling back to frontend:', err.message)
      }
    }

    // Frontend concurrent search (fallback or AI mode)
    const allCards = []
    let completed = 0
    const queue = [...targetSources]
    const concurrency = useAI ? 4 : 4

    const worker = async () => {
      while (queue.length > 0) {
        const src = queue.shift()
        if (!src) break
        const { cards, error } = await searchWithTimeout(src)
        if (error) report.failed.push({ uid: src.uid, name: src.name, message: error.message || '搜索失败', hint: error.hint || '', code: error.code || '' })
        else if (cards.length) report.hit++
        else report.empty++
        allCards.push(...cards)
        completed++
        if (!useAI) {
          set((s) => ({
            wallVideos: [...allCards],
            searchProgress: { ...s.searchProgress, completed },
          }))
        } else {
          set((s) => ({ searchProgress: { ...s.searchProgress, completed } }))
        }
      }
    }

    const workers = Array.from({ length: Math.min(concurrency, queue.length) }, () => worker())
    await Promise.allSettled(workers)

    if (useAI) {
      set((s) => ({ searchProgress: { ...s.searchProgress, aiProcessing: true } }))
      try {
        const aiResult = await aiMergeVideos(allCards, settings, kw)
        let finalVideos = allCards
        if (aiResult) {
          finalVideos = mergeVideosByName(allCards, aiResult.mapping)
          if (aiResult.best) {
            const bestIdx = finalVideos.findIndex((v) => v.name === aiResult.best)
            if (bestIdx >= 0) finalVideos[bestIdx].isBestMatch = true
          }
        }
        set({
          wallVideos: finalVideos,
          searchCache: { keyword: kw, videos: finalVideos },
          searchReport: report, searchProgress: { active: false, total, completed, aiProcessing: false },
          loading: { ...get().loading, wall: false },
        })
      } catch (err) {
        console.error('AI merge error:', err)
        set({
          wallVideos: allCards,
          searchCache: { keyword: kw, videos: allCards },
          searchReport: report, searchProgress: { active: false, total, completed, aiProcessing: false },
          loading: { ...get().loading, wall: false },
        })
      }
    } else {
      set({
        searchCache: { keyword: kw, videos: allCards },
        searchReport: report, searchProgress: { active: false, total, completed, aiProcessing: false },
        loading: { ...get().loading, wall: false },
      })
    }
  },

  async ensureDetail(sourceUid, vodId, options = {}) {
    const cacheKey = `${sourceUid}::${vodId}`
    if (!options.force && get().detailCache[cacheKey]) {
      set({ currentDetail: get().detailCache[cacheKey] })
      return get().detailCache[cacheKey]
    }
    set((s) => ({ loading: { ...s.loading, detail: true } }))
    set({ detailError: null })
    try {
      const payload = await api.sourceDetail(sourceUid, vodId)
      const source = get().sources.find((s) => s.uid === sourceUid)
      const detail = normalizeDetail(payload, source)
      if (!detail) throw new Error('站点没有返回这部影片的详情，可能已下架或站点已失效。')
      set((s) => ({ currentDetail: detail, detailCache: { ...s.detailCache, [cacheKey]: detail } }))
      return detail
    } catch (err) {
      console.error('ensureDetail error:', err)
      set({ detailError: errorInfo(err) })
      return null
    } finally {
      set((s) => ({ loading: { ...s.loading, detail: false } }))
    }
  },

  async ensureGroupDetail(sources) {
    set((s) => ({ loading: { ...s.loading, detail: true } }))
    try {
      for (const src of sources) {
        try {
          const payload = await api.sourceDetail(src.uid, src.vodId)
          const source = get().sources.find((s) => s.uid === src.uid) || src
          const detail = normalizeDetail(payload, source)
          if (detail && detail.playGroups?.length > 0) {
            set((s) => ({ currentDetail: detail }))
            return detail
          }
        } catch { continue }
      }
      return null
    } finally {
      set((s) => ({ loading: { ...s.loading, detail: false } }))
    }
  },

  async ensureGroupLines(sources, onProgress, onAiProcessing) {
    const cacheKey = sources.map((s) => `${s.uid}:${s.vodId}`).sort().join('|')
    const cached = groupLinesCache.get(cacheKey)
    if (cached && Date.now() - cached.time < 86400000) return cached

    const allLines = []
    const allDetails = []
    const total = sources.length

    onProgress?.(0, total)

    try {
      const items = sources.map((src) => ({ key: src.uid, id: src.vodId }))
      const response = await api.batchDetail(items)
      const progressId = response.progressId

      if (progressId) {
        // Poll progress until done
        const results = await new Promise((resolve, reject) => {
          const poll = async () => {
            try {
              const progress = await api.getProgress(progressId)
              if (progress.found) {
                onProgress?.(progress.completed, progress.total)
                if (progress.done) {
                  resolve(progress.results || [])
                } else {
                  setTimeout(poll, 300)
                }
              } else {
                setTimeout(poll, 300)
              }
            } catch (err) {
              reject(err)
            }
          }
          poll()
        })

        // Process results
        for (const r of results) {
          if (r.detail) {
            const source = get().sources.find((s) => s.uid === r.key) || { uid: r.key, name: r.key }
            const detail = normalizeDetail(r.detail, source)
            if (detail?.playGroups?.length) {
              allDetails.push(detail)
              for (const group of detail.playGroups) {
                allLines.push({
                  sourceUid: r.key,
                  sourceName: source.name,
                  groupName: group.flag,
                  displayName: `${source.name}-${group.flag}`,
                  episodes: group.episodes || [],
                })
              }
            }
          }
        }
      } else {
        // No progressId, use results directly
        const results = response.results || response
        for (let i = 0; i < results.length; i++) {
          const r = results[i]
          if (r.detail) {
            const source = get().sources.find((s) => s.uid === r.key) || { uid: r.key, name: r.key }
            const detail = normalizeDetail(r.detail, source)
            if (detail?.playGroups?.length) {
              allDetails.push(detail)
              for (const group of detail.playGroups) {
                allLines.push({
                  sourceUid: r.key,
                  sourceName: source.name,
                  groupName: group.flag,
                  displayName: `${source.name}-${group.flag}`,
                  episodes: group.episodes || [],
                })
              }
            }
          }
          onProgress?.(i + 1, total)
        }
      }
    } catch (err) {
      console.error('batchDetail error, falling back:', err)
      let done = 0
      for (const src of sources) {
        try {
          const payload = await api.sourceDetail(src.uid, src.vodId)
          const source = get().sources.find((s) => s.uid === src.uid) || src
          const detail = normalizeDetail(payload, source)
          if (detail?.playGroups?.length) {
            allDetails.push(detail)
            for (const group of detail.playGroups) {
              allLines.push({
                sourceUid: src.uid,
                sourceName: src.name,
                groupName: group.flag,
                displayName: `${src.name}-${group.flag}`,
                episodes: group.episodes || [],
              })
            }
          }
        } catch {}
        done++
        onProgress?.(done, total)
      }
    }

    onProgress?.(total, total)

    let bestDetail = allDetails.find((d) => d.desc && d.director && d.actor) || allDetails[0] || null

    const { settings } = get()
    if (settings.aiEnabled && settings.aiUrl && settings.aiKey && allDetails.length > 1) {
      onAiProcessing?.(true)
      const merged = await aiMergeDetails(allDetails, settings)
      if (merged) bestDetail = merged
      onAiProcessing?.(false)
    }

    const result = { lines: allLines, detail: bestDetail, time: Date.now() }
    groupLinesCache.set(cacheKey, result)
    return result
  },

  async playEpisode(sourceUid, vodId, flagName, episodeIndex) {
    const detail = get().currentDetail
    if (!detail) return null
    set((s) => ({ loading: { ...s.loading, player: true } }))
    try {
      const group = detail.playGroups.find((g) => g.flag === flagName)
      if (!group) return null
      const episode = group.episodes[episodeIndex]
      if (!episode) return null
      let playUrl = episode.id || episode.url
      try {
        const playPayload = await api.sourcePlay(sourceUid, flagName, episode.id || episode.url)
        playUrl = buildPlayableUrl(playPayload, episode.id || episode.url)
      } catch (err) {
        // 剧集本身就是直链时可以直接播；否则把原因告诉用户，而不是跳到一个必然失败的播放页
        if (!/^https?:\/\//i.test(String(playUrl || ''))) throw err
      }
      const playback = { sourceUid, vodId, title: detail.name, poster: detail.pic, flagName, episodeIndex, episodeName: episode.name, url: playUrl }
      set({ currentPlayback: playback })
      get().upsertHistory(playback)
      return playback
    } catch (err) {
      console.error('playEpisode error:', err)
      throw err
    } finally {
      set((s) => ({ loading: { ...s.loading, player: false } }))
    }
  },

  async autoSelectAndPlay(sources, vodId, flagName, episodeIndex) {
    set((s) => ({ loading: { ...s.loading, player: true } }))
    for (const src of sources) {
      try {
        const uid = src.uid || src.key
        const payload = await api.sourceDetail(uid, vodId)
        const source = get().sources.find((s) => s.uid === uid) || src
        const detail = normalizeDetail(payload, source)
        if (!detail) continue
        const group = detail.playGroups.find((g) => g.flag === flagName) || detail.playGroups[0]
        if (!group?.episodes?.length) continue
        const epIdx = Math.min(episodeIndex || 0, group.episodes.length - 1)
        const episode = group.episodes[epIdx]
        let playUrl = episode.id || episode.url
        try {
          const playPayload = await api.sourcePlay(uid, group.flag, episode.id || episode.url)
          playUrl = buildPlayableUrl(playPayload, episode.id || episode.url)
        } catch {}
        const playback = { sourceUid: uid, vodId, title: detail.name, poster: detail.pic, flagName: group.flag, episodeIndex: epIdx, episodeName: episode.name, url: playUrl, detail }
        set({ currentPlayback: playback, currentDetail: detail })
        get().upsertHistory(playback)
        return playback
      } catch { continue }
    }
    set((s) => ({ loading: { ...s.loading, player: false } }))
    return null
  },

  upsertHistory(entry) {
    const historyEntry = {
      ...entry,
      timestamp: Date.now(),
      sources: entry.sources || undefined,
      isGroup: entry.isGroup || undefined,
      lineIndex: entry.lineIndex ?? 0,
      episodeIndex: entry.episodeIndex ?? 0,
      currentTime: entry.currentTime ?? 0,
    }

    const key = groupKey(entry)
    const list = get().history.filter((h) => groupKey(h) !== key)
    list.unshift(historyEntry)
    const trimmed = list.slice(0, MAX_HISTORY)
    set({ history: trimmed })
    saveLS(configHistoryKey(get().configUrl), trimmed)
  },

  updateHistoryEntry(patch) {
    const key = groupKey(patch)
    const list = get().history.map((h) => {
      if (groupKey(h) === key) {
        return { ...h, ...patch, timestamp: Date.now() }
      }
      return h
    })
    set({ history: list })
    saveLS(configHistoryKey(get().configUrl), list)
  },

  updateHistoryTime(sourceUid, vodId, currentTime, isGroup, title) {
    const list = get().history.map((h) => {
      let match = false
      if (isGroup && h.isGroup) {
        match = h.title === title
      } else if (!isGroup && !h.isGroup) {
        match = h.sourceUid === sourceUid && h.vodId === vodId
      }
      if (match) {
        return { ...h, currentTime: Math.floor(currentTime), timestamp: Date.now() }
      }
      return h
    })
    set({ history: list })
    saveLS(configHistoryKey(get().configUrl), list)
  },

  getHistoryEntry(sourceUid, vodId, isGroup, title) {
    return get().history.find((h) => {
      if (isGroup && h.isGroup) return h.title === title
      if (!isGroup && !h.isGroup) return h.sourceUid === sourceUid && h.vodId === vodId
      return false
    })
  },

  clearHistory() {
    set({ history: [] })
    saveLS(configHistoryKey(get().configUrl), [])
  },

  async loadLiveData(playlistUrl, epgUrl) {
    if (!playlistUrl) return
    try {
      const res = await api.liveBootstrap(playlistUrl, epgUrl)
      const rawChannels = res.channels || []
      const channelMap = new Map()
      for (const ch of rawChannels) {
        const name = String(ch.name || '').trim()
        if (!name) continue
        if (!channelMap.has(name)) {
          channelMap.set(name, { id: ch.id || name, name, group: ch.group || '未分组', logo: ch.logo || '', sources: [], programmes: [] })
        }
        const entry = channelMap.get(name)
        if (ch.url) entry.sources.push({ url: ch.url, label: `源${entry.sources.length + 1}` })
        if (ch.programmes?.length) entry.programmes = ch.programmes
      }
      const channels = [...channelMap.values()]
      const groupMap = new Map()
      for (const ch of channels) { groupMap.set(ch.group, (groupMap.get(ch.group) || 0) + 1) }
      const groups = [...groupMap.entries()].map(([name, count]) => ({ name, count }))
      set({ liveGroups: groups, liveChannels: channels, liveSummary: res.summary, currentLiveChannelId: channels[0]?.id || '', currentLiveSourceIndex: 0 })
    } catch (err) { console.error('loadLiveData error:', err) }
  },

  selectLiveChannel(id) { set({ currentLiveChannelId: id, currentLiveSourceIndex: 0 }) },
  selectLiveSource(index) { set({ currentLiveSourceIndex: index }) },

  selectNextLiveSource() {
    const { currentLiveChannelId, currentLiveSourceIndex, liveChannels } = get()
    const ch = liveChannels.find((c) => c.id === currentLiveChannelId)
    if (!ch) return false
    const next = currentLiveSourceIndex + 1
    if (next >= ch.sources.length) return false
    set({ currentLiveSourceIndex: next })
    return true
  },

  updateSettings(patch) {
    const next = { ...get().settings, ...patch }
    set({ settings: next })
    saveLS(SETTINGS_KEY, next)
  },
}))

// 服务端会话里的配置丢失时（比如服务重启），接口层会调用它重新加载当前配置，然后自动重试原请求
setConfigReloader(() => {
  const state = useStore.getState()
  return state.configUrl ? state.loadConfig(state.configUrl) : Promise.reject(new Error('没有可重新加载的配置'))
})
