import baseline from '../data/siteStatus.json'

// 测试用片名：依次尝试，搜到即可
export const TEST_KEYWORDS = '仙逆,庆余年'

export const STATUS_META = {
  playable: { label: '可播放', color: 'success', dot: '#52c41a', rank: 0, hint: '能搜索、选集，并读到了视频数据' },
  untested: { label: '未测试', color: 'default', dot: '#bfbfbf', rank: 1, hint: '还没有测试过' },
  no_stream: { label: '搜到但播不了', color: 'warning', dot: '#faad14', rank: 2, hint: '能搜到影片，但没读到视频数据' },
  no_result: { label: '搜不到影片', color: 'default', dot: '#bfbfbf', rank: 3, hint: '测试片名都没有搜到' },
  error: { label: '出错', color: 'error', dot: '#ff4d4f', rank: 4, hint: '搜索或取播放地址时出错' },
}

export const STATUS_ORDER = ['playable', 'untested', 'no_stream', 'no_result', 'error']

export function statusMeta(status) {
  return STATUS_META[status] || STATUS_META.untested
}

// 站点在配置里的稳定标识：不同配置版本下 uid（序号）会变，key 不会
export function siteId(site) {
  return String(site?.key || site?.api || site?.name || site?.uid || '')
}

export function baselineFor(packageId) {
  return baseline.packages?.[packageId] || {}
}

export function baselineInfo() {
  return { generatedAt: baseline.generatedAt || 0, keywords: baseline.keywords || '' }
}

// 可播放 + 未测试的站点默认展示，其余默认隐藏
export function isUsable(status) {
  return status === 'playable' || status === 'untested'
}

export function formatTime(ts) {
  if (!ts) return '—'
  const d = new Date(ts)
  const p = (n) => String(n).padStart(2, '0')
  return `${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}`
}

export function countByStatus(sites, statusOf) {
  const counts = { playable: 0, untested: 0, no_stream: 0, no_result: 0, error: 0 }
  for (const s of sites) counts[statusOf(s)] = (counts[statusOf(s)] || 0) + 1
  return counts
}

function csvCell(value) {
  const text = String(value ?? '')
  const safe = /^[=+\-@\t\r]/.test(text) ? `'${text}` : text
  return `"${safe.replace(/"/g, '""')}"`
}

export function buildCsv(rows) {
  const header = ['配置包', '站点', '状态', '说明', '测试片名', '影片', '线路', '最近测试']
  const lines = [header, ...rows].map((r) => r.map(csvCell).join(','))
  return '\ufeff' + lines.join('\r\n')
}

export function downloadText(filename, text, type = 'text/csv;charset=utf-8') {
  const url = URL.createObjectURL(new Blob([text], { type }))
  const a = document.createElement('a')
  a.href = url
  a.download = filename
  document.body.appendChild(a)
  a.click()
  a.remove()
  URL.revokeObjectURL(url)
}
