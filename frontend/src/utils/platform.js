// Only the administrator's source migration dialog reads these device-local V1.0 keys.
export function canonicalAddress(raw) {
  try {
    const url = new URL(String(raw).trim())
    if (!['http:', 'https:'].includes(url.protocol)) return ''
    url.hash = ''
    return url.href.replace(/\/$/, '')
  } catch {
    return ''
  }
}
export function legacySources(storage, saved) {
  try {
    const ignored = new Set(
      [
        ...saved.map((x) => x.url),
        ...JSON.parse(storage.getItem('playhub:dismissed-source-urls') || '[]'),
      ].map(canonicalAddress),
    )
    const history = JSON.parse(storage.getItem('playhub:config-history') || '[]')
    return [
      ...new Set(
        [
          storage.getItem('playhub:customConfigUrl'),
          storage.getItem('playhub:configUrl'),
          ...(Array.isArray(history) ? history : []),
        ].map(canonicalAddress),
      ),
    ].filter((url) => url && !ignored.has(url))
  } catch {
    return []
  }
}
export function watchMatches(entry, sourceId, uid, vodId) {
  return entry.packageId === sourceId && entry.sourceUid === uid && String(entry.vodId) === String(vodId)
}
export function searchLink(title) {
  return `/?${new URLSearchParams({ q: title })}`
}
export function detailLink(sourceId, source, vod, group = false) {
  return `/detail?${new URLSearchParams({ sourceId, source, vod, ...(group ? { group: '1' } : {}) })}`
}
export function playerLink(entry) {
  return `/player?${new URLSearchParams({ sourceId: entry.packageId, source: entry.sourceUid, vod: entry.vodId })}`
}

export function locateEpisode(detail, previous) {
  const group = detail.playGroups.find((line) => line.flag === previous.flagName)
  if (!group) return null
  const savedIndex = previous.episodeIndex ?? 0
  const index =
    group.episodes[savedIndex]?.name === previous.episodeName
      ? savedIndex
      : group.episodes.findIndex((ep) => ep.name === previous.episodeName)
  return index < 0 ? null : { group, index }
}

export function availableSites(catalog, baseline = {}) {
  const sites = catalog.sites.filter((site) => Number(site.searchable ?? 1) !== 0)
  if (catalog.settings?.searchScope === 'current') {
    const key = catalog.settings.currentSiteKey
    return sites.filter((site) => site.key === key || site.uid === key)
  }
  const results = { ...baseline, ...catalog.results }
  return sites.filter((site) => {
    const status = results[site.key || site.uid]?.status || 'untested'
    return status === 'playable' || status === 'untested'
  })
}
