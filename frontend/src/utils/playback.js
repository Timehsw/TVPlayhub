import * as api from '../api'
import { buildPlayableUrl, normalizeDetail } from '../utils'

export async function readDetail(catalog, uid, vodId) {
  const site = catalog.sites.find((row) => row.uid === uid)
  if (!site) throw new Error('原站点已变更，请在当前源重新搜索。')
  const detail = normalizeDetail(await api.sourceDetail(uid, vodId, catalog.id), site)
  if (!detail?.playGroups?.length) throw new Error('站点未返回可用的播放线路。')
  return detail
}
export async function resolveEpisode(packageId, detail, group, episodeIndex) {
  const ep = group.episodes[episodeIndex]
  const reply = await api.sourcePlay(detail.sourceUid, group.flag, ep.id || ep.url, packageId)
  const url = buildPlayableUrl(reply, ep.id || ep.url)
  if (!url) throw new Error('这条线路没有返回播放地址。')
  return {
    packageId,
    sourceUid: detail.sourceUid,
    sourceKey: detail.sourceKey,
    vodId: detail.id,
    title: detail.name,
    poster: detail.pic,
    flagName: group.flag,
    episodeIndex,
    episodeName: ep.name,
    url,
  }
}
export { locateEpisode } from './platform'
