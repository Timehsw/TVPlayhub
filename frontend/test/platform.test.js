import test from 'node:test'
import assert from 'node:assert/strict'
import {
  availableSites,
  detailLink,
  legacySources,
  locateEpisode,
  playerLink,
  searchLink,
  watchMatches,
} from '../src/utils/platform.js'

const catalog = {
  sites: [
    { key: 'site-A', uid: '0', searchable: 1 },
    { key: 'site-B', uid: '1', searchable: 1 },
    { key: 'site-C', uid: '2', searchable: 0 },
    { key: 'site-D', uid: '3' },
  ],
  settings: { searchScope: 'all' },
  results: { 'site-A': { status: 'error' } },
}

test('搜索采用全站设置，服务器站测结果优先，已知失效站点不参与', () => {
  assert.deepEqual(
    availableSites(catalog, { 'site-A': { status: 'playable' } }).map((x) => x.uid),
    ['1', '3'],
  )
  assert.deepEqual(
    availableSites({ ...catalog, settings: { searchScope: 'current', currentSiteKey: 'site-B' } }).map(
      (x) => x.uid,
    ),
    ['1'],
  )
  assert.deepEqual(
    availableSites({ ...catalog, settings: { searchScope: 'current', currentSiteKey: 'missing' } }),
    [],
  )
})
test('旧地址引导合并中文域名和内置源，并排除已忽略的地址', () => {
  const values = {
    'playhub:config-history': JSON.stringify([
      'http://肥猫.net/tv',
      'https://example.com/a',
      'https://example.com/a',
      'file:///abc',
    ]),
    'playhub:configUrl': 'https://example.com/skip',
    'playhub:dismissed-source-urls': '["https://example.com/skip"]',
  }
  assert.deepEqual(legacySources({ getItem: (k) => values[k] }, [{ url: 'http://xn--z7x900a.net/tv' }]), [
    'https://example.com/a',
  ])
})
test('不同配置下的相同站点和影片 ID 不共用进度', () => {
  const entry = { packageId: 'old', sourceUid: '01', vodId: '2' }
  assert.equal(watchMatches(entry, 'old', '01', 2), true)
  assert.equal(watchMatches(entry, 'new', '01', '2'), false)
})
test('线路、剧集须能精确匹配，剧集重新排序后仍按标题续播', () => {
  const detail = { playGroups: [{ flag: 'hls', episodes: [{ name: '第2集' }, { name: '第1集' }] }] }
  const saved = { episodeIndex: 1, episodeName: '第2集', flagName: 'hls' }
  assert.equal(locateEpisode(detail, saved).index, 0)
  assert.equal(locateEpisode(detail, { ...saved, episodeName: '第3集' }), null)
  assert.equal(locateEpisode(detail, { ...saved, flagName: 'other' }), null)
})
test('影片与搜索链接保留特殊字符，播放地址和观看进度不会写入路由', () => {
  const entry = {
    packageId: 'user-a',
    sourceUid: 'x=&',
    vodId: 'vod#02',
    url: 'https://example.com/a?token=private',
    currentTime: 127,
  }
  const link = new URL(playerLink(entry), 'https://example.org')
  assert.equal(link.searchParams.get('source'), 'x=&')
  assert.equal(link.searchParams.get('vod'), 'vod#02')
  assert.equal(link.searchParams.has('url'), false)
  assert.equal(link.searchParams.has('seek'), false)
  assert.equal(new URL(detailLink('a', 'b', 'c?&'), link).searchParams.get('vod'), 'c?&')
  assert.equal(new URL(searchLink('星河 & 夜'), link).searchParams.get('q'), '星河 & 夜')
})
