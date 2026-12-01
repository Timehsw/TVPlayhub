import React, { useEffect, useState } from 'react'
import { Alert, Button, Empty, List, Popconfirm, Space, Spin, Typography } from 'antd'
import { useNavigate } from 'react-router-dom'
import { current } from '../api/platform'
import { useStore } from '../stores/useStore'
import { formatHistoryTime } from '../utils'
import { readDetail, resolveEpisode, locateEpisode } from '../utils/playback'
import { playerLink, searchLink } from '../utils/platform'

export default function HistoryView() {
  const navigate = useNavigate()
  const { history, personalError, refreshPersonal, clearHistory, upsertHistory } = useStore()
  const [loading, setLoading] = useState(true),
    [opening, setOpening] = useState(''),
    [changed, setChanged] = useState(null)
  useEffect(() => {
    let mounted = true
    const refresh = () =>
      refreshPersonal()
        .catch(() => {})
        .finally(() => {
          if (mounted) setLoading(false)
        })
    refresh()
    window.addEventListener('focus', refresh)
    return () => {
      mounted = false
      window.removeEventListener('focus', refresh)
    }
  }, [refreshPersonal])
  const resume = async (entry) => {
    setOpening(entry)
    setChanged(null)
    try {
      const catalog = await current()
      if (entry.packageId !== catalog.id) throw new Error(`片源已变更。当前全站使用「${catalog.name}」。`)
      const d = await readDetail(catalog, entry.sourceUid, entry.vodId)
      const episode = locateEpisode(d, entry)
      if (!episode) throw new Error('原线路或剧集已变更。')
      const resolved = await resolveEpisode(catalog.id, d, episode.group, episode.index)
      const next = { ...entry, ...resolved, packageName: catalog.name, currentTime: entry.currentTime || 0 }
      await upsertHistory(next)
      navigate(playerLink(next))
    } catch (e) {
      setChanged({ title: entry.title, reason: e.message })
    } finally {
      setOpening('')
    }
  }
  return (
    <main className="page-wrap">
      <section className="panel-card">
        <div className="section-heading">
          <Typography.Title level={3}>我的观看历史</Typography.Title>
          {history.length > 0 && (
            <Popconfirm
              title="清空此账号的全部观看记录和进度？"
              onConfirm={() => clearHistory().catch(() => {})}
            >
              <Button danger>清空观看记录</Button>
            </Popconfirm>
          )}
        </div>
        {personalError && (
          <Alert
            type="error"
            message={personalError}
            action={<Button onClick={() => refreshPersonal().catch(() => {})}>重试</Button>}
          />
        )}
        {changed && (
          <Alert
            type="warning"
            showIcon
            message={changed.reason}
            action={
              <Button onClick={() => navigate(searchLink(changed.title))}>
                在当前源搜索《{changed.title}》
              </Button>
            }
          />
        )}
        {loading && history.length === 0 ? (
          <Spin />
        ) : (
          <List
            dataSource={history}
            locale={{
              emptyText: (
                <Empty description="暂无观看记录">
                  <Button onClick={() => navigate('/')}>去搜索</Button>
                </Empty>
              ),
            }}
            renderItem={(entry) => (
              <List.Item>
                <List.Item.Meta
                  title={entry.title}
                  description={
                    <Space wrap>
                      {entry.packageName || entry.packageId} · {entry.episodeName || '影片'} ·{' '}
                      {Math.floor(entry.currentTime || 0)} 秒 · {formatHistoryTime(entry.timestamp)}
                    </Space>
                  }
                />
                <Button
                  loading={opening === entry}
                  disabled={!!opening && opening !== entry}
                  type="primary"
                  onClick={() => resume(entry)}
                >
                  续播
                </Button>
              </List.Item>
            )}
          />
        )}
      </section>
    </main>
  )
}
