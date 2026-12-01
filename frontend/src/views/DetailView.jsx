import React, { useEffect, useState } from 'react'
import { Alert, Button, Empty, Select, Space, Spin, Tag, Typography, message } from 'antd'
import { ArrowLeftOutlined, PlayCircleOutlined } from '@ant-design/icons'
import { useLocation, useNavigate, useSearchParams } from 'react-router-dom'
import { current, aiChat } from '../api/platform'
import { useStore } from '../stores/useStore'
import { formatMeta } from '../utils'
import { locateEpisode, readDetail, resolveEpisode } from '../utils/playback'
import { playerLink, searchLink, watchMatches } from '../utils/platform'

export default function DetailView() {
  const [params] = useSearchParams()
  const sourceId = params.get('sourceId'),
    uid = params.get('source'),
    vodId = params.get('vod')
  const { state } = useLocation(),
    navigate = useNavigate()
  const [details, setDetails] = useState([]),
    [description, setDescription] = useState('')
  const [lines, setLines] = useState([]),
    [lineIndex, setLineIndex] = useState(0),
    [epIndex, setEpIndex] = useState(0)
  const [loading, setLoading] = useState(true),
    [playing, setPlaying] = useState(false),
    [error, setError] = useState(''),
    [retry, setRetry] = useState(0)
  const [catalog, setCatalog] = useState(null)
  const upsert = useStore((s) => s.upsertHistory)
  const line = lines[lineIndex],
    detail = line?.detail || details[0]
  const title = detail?.name || state?.video?.name || ''
  useEffect(() => {
    let live = true
    setDetails([])
    setLines([])
    setDescription('')
    setLineIndex(0)
    setEpIndex(0)
    setLoading(true)
    setError('')
    const load = async () => {
      const c = await current()
      if (sourceId && c.id !== sourceId) throw new Error('片源已变更，请在当前源重新搜索。')
      const targets = state?.video?.sources || [{ uid, vodId }]
      const results = []
      for (const site of targets) {
        if (!live) return
        try {
          results.push(await readDetail(c, site.uid, site.vodId))
        } catch (e) {
          if (targets.length === 1) throw e
        }
      }
      if (!results.length) throw new Error('没有找到可以选集的线路，请重新搜索或选择其他站点。')
      const allLines = results.flatMap((detail) =>
        detail.playGroups.filter((g) => g.episodes?.length).map((group) => ({ detail, group })),
      )
      const saved = useStore
        .getState()
        .history.find((h) => results.some((d) => watchMatches(h, c.id, d.sourceUid, d.id)))
      let selected = allLines.findIndex(
        (l) =>
          saved &&
          watchMatches(saved, c.id, l.detail.sourceUid, l.detail.id) &&
          l.group.flag === saved.flagName,
      )
      if (selected < 0)
        selected = allLines.findIndex((l) => c.results?.[l.detail.sourceKey]?.flag === l.group.flag)
      if (!live) return
      setCatalog(c)
      setDetails(results)
      setLines(allLines)
      setLineIndex(Math.max(0, selected))
      setEpIndex((saved && selected >= 0 && locateEpisode(allLines[selected].detail, saved)?.index) || 0)
      if (c.settings?.aiEnabled && results.length > 1) {
        aiChat(
          `根据下列各站点对同一影片的介绍，整理一段简明剧情简介。仅使用给出的事实，不添加评论。${JSON.stringify(results.map((d) => d.desc.slice(0, 600)))}`,
        )
          .then((reply) => {
            if (live) setDescription(reply.content)
          })
          .catch(() => {})
      }
    }
    load()
      .catch((e) => {
        if (live) setError(e.message)
      })
      .finally(() => {
        if (live) setLoading(false)
      })
    return () => {
      live = false
    }
  }, [sourceId, uid, vodId, retry, state])
  const play = async (index) => {
    if (!line || playing) return
    setPlaying(true)
    setEpIndex(index)
    try {
      const entry = await resolveEpisode(catalog.id, line.detail, line.group, index)
      const last = useStore
        .getState()
        .history.find((h) => watchMatches(h, entry.packageId, entry.sourceUid, entry.vodId))
      entry.packageName = catalog.name
      entry.currentTime =
        last?.flagName === entry.flagName && last?.episodeName === entry.episodeName
          ? last.currentTime || 0
          : 0
      await upsert(entry)
      navigate(playerLink(entry), { state: { video: state?.video } })
    } catch (e) {
      message.error(e.message)
    } finally {
      setPlaying(false)
    }
  }
  return (
    <main className="page-wrap detail-wrap">
      <Button type="text" icon={<ArrowLeftOutlined />} onClick={() => navigate('/')}>
        返回搜索
      </Button>
      <section className="panel-card">
        {loading ? (
          <Spin />
        ) : error ? (
          <Alert
            type="warning"
            showIcon
            message={error}
            action={
              <Space wrap>
                <Button onClick={() => setRetry((v) => v + 1)}>重试</Button>
                <Button onClick={() => navigate(searchLink(title))}>重新搜索</Button>
              </Space>
            }
          />
        ) : !detail ? (
          <Empty description="没有影片详情" />
        ) : (
          <>
            <div className="detail-summary">
              {detail.pic && <img alt="" src={detail.pic} />}
              <div>
                <Typography.Title level={2}>{title}</Typography.Title>
                <p className="muted">{formatMeta(detail)}</p>
                {detail.director && <p>导演　{detail.director}</p>}
                {detail.actor && <p>主演　{detail.actor}</p>}
                <Typography.Paragraph ellipsis={{ rows: 4, expandable: true, symbol: '展开' }}>
                  {description || detail.desc}
                </Typography.Paragraph>
                <Tag>{line?.detail.sourceName}</Tag>
              </div>
            </div>
            {line && (
              <>
                <div className="section-heading">
                  <Typography.Title level={4}>选集播放</Typography.Title>
                  <Button
                    type="primary"
                    icon={<PlayCircleOutlined />}
                    loading={playing}
                    onClick={() => play(epIndex)}
                  >
                    播放 {line.group.episodes[epIndex]?.name}
                  </Button>
                </div>
                <Select
                  aria-label="播放线路"
                  value={lineIndex}
                  style={{ minWidth: 180 }}
                  onChange={(v) => {
                    setLineIndex(v)
                    setEpIndex(0)
                  }}
                  options={lines.map((l, i) => ({
                    value: i,
                    label: `${l.detail.sourceName} · ${l.group.flag}`,
                  }))}
                />
                <div className="episode-list">
                  {line.group.episodes.map((ep, i) => (
                    <Button
                      key={`${i}:${ep.name}`}
                      disabled={playing}
                      type={i === epIndex ? 'primary' : 'default'}
                      ghost={i === epIndex}
                      onClick={() => play(i)}
                    >
                      {ep.name}
                    </Button>
                  ))}
                </div>
              </>
            )}
          </>
        )}
      </section>
    </main>
  )
}
