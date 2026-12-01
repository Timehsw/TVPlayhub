import React, { useEffect, useMemo, useRef, useState } from 'react'
import {
  Alert,
  Button,
  Collapse,
  Grid,
  Input,
  List,
  Popconfirm,
  Progress,
  Select,
  Segmented,
  Space,
  Table,
  Typography,
  message,
} from 'antd'
import { DownloadOutlined, ExperimentOutlined, ThunderboltOutlined, StopOutlined } from '@ant-design/icons'
import { motion } from 'framer-motion'
import { useSearchParams } from 'react-router-dom'
import * as api from '../api/platform'
import { TEST_KEYWORDS, baselineFor, siteId } from '../utils/siteStatus'
import {
  STATUS_ORDER,
  baselineInfo,
  buildCsv,
  countByStatus,
  downloadText,
  formatTime,
  statusMeta,
} from '../utils/siteStatus'
import SiteStatusTag from '../components/SiteStatusTag'
import { notifyResult } from '../components/siteNotify'

const { Title, Text } = Typography

const pageVariants = {
  initial: { opacity: 0, y: 16 },
  animate: { opacity: 1, y: 0, transition: { duration: 0.35, ease: [0.4, 0, 0.2, 1] } },
  exit: { opacity: 0, y: -8, transition: { duration: 0.2 } },
}

function Detail({ result }) {
  if (!result) return <Text type="secondary">还没有测试记录，点「测试」开始。</Text>
  const tried = Array.isArray(result.tried) ? result.tried : []
  return (
    <div className="site-detail">
      {result.title && (
        <div>
          测试影片：《{result.title}》{result.flag ? ` · 线路 ${result.flag}` : ''}
          {result.episode ? ` · ${result.episode}` : ''}
        </div>
      )}
      {result.hint && <div>建议：{result.hint}</div>}
      {tried.length > 0 && (
        <List
          size="small"
          header={<Text strong>测试过程</Text>}
          dataSource={tried}
          renderItem={(t) => (
            <List.Item style={{ padding: '4px 0', border: 'none' }}>
              <Text>
                {t.ok ? '✅' : '❌'} {t.flag || '—'}
                {t.episode ? ` · ${t.episode}` : ''}：{t.reason}
              </Text>
            </List.Item>
          )}
        />
      )}
      {result.detail && (
        <Collapse
          ghost
          size="small"
          items={[
            {
              key: 'detail',
              label: (
                <Text type="secondary" style={{ fontSize: 12 }}>
                  技术细节（排查问题时才需要看）
                </Text>
              ),
              children: <pre className="site-detail-pre">{result.detail}</pre>,
            },
          ]}
        />
      )}
      <Text type="secondary" style={{ fontSize: 12 }}>
        测试片名：{result.keywords || result.keyword || '—'}
        {result.elapsedMs ? ` · 耗时 ${Math.round(result.elapsedMs / 1000)} 秒` : ''}
        {' · '}
        {result.origin === 'server' ? '服务器重测结果' : '随版本内置的结果'}
      </Text>
    </div>
  )
}

export default function SitesView() {
  const [params, setParams] = useSearchParams()
  const [catalog, setCatalog] = useState(null)
  const [sites, setSites] = useState([]),
    [results, setResults] = useState({})
  const [loading, setLoading] = useState(true),
    [error, setError] = useState('')
  const [retry, setRetry] = useState(0),
    [testing, setTesting] = useState({})
  const [keywords, setKeywords] = useState(TEST_KEYWORDS)
  const [run, setRun] = useState({ active: false, total: 0, done: 0 })
  const stopped = useRef(false),
    live = useRef(true),
    generation = useRef(0)
  const screens = Grid.useBreakpoint(),
    mobile = !screens.md
  const [filter, setFilter] = useState('all')
  const sourceId = params.get('sourceId') || catalog?.activeId
  const source = catalog?.sources.find((s) => s.id === sourceId)
  const base = baselineInfo()
  useEffect(() => {
    live.current = true
    return () => {
      live.current = false
      stopped.current = true
    }
  }, [])
  useEffect(() => {
    api
      .listSources()
      .then(setCatalog)
      .catch((e) => {
        setError(e.message)
        setLoading(false)
      })
  }, [retry])
  useEffect(() => {
    generation.current++
    if (!sourceId) return
    let current = true
    stopped.current = true
    setLoading(true)
    setError('')
    setSites([])
    setResults({})
    setRun({ active: false, total: 0, done: 0 })
    setTesting({})
    api
      .inspectSites(sourceId)
      .then((data) => {
        if (current) {
          setSites(data.sites)
          setResults(data.results || {})
        }
      })
      .catch((e) => {
        if (current) setError(e.message)
      })
      .finally(() => {
        if (current) setLoading(false)
      })
    return () => {
      current = false
      stopped.current = true
    }
  }, [sourceId, retry])
  const rows = useMemo(
    () =>
      sites.map((site, index) => {
        const key = siteId(site),
          saved = results[key],
          result = saved ? { ...saved, origin: 'server' } : baselineFor(sourceId)[key]
        return { key: site.uid, site, result, status: result?.status || 'untested', index }
      }),
    [sites, sourceId, results],
  )
  const counts = countByStatus(rows, (r) => r.status)
  const shown = rows
    .filter((r) => filter === 'all' || r.status === filter)
    .sort((a, b) => statusMeta(a.status).rank - statusMeta(b.status).rank || a.index - b.index)

  const probe = async (row) => {
    const key = siteId(row.site),
      started = generation.current
    setTesting((old) => ({ ...old, [row.key]: true }))
    try {
      const result = await api.probe(sourceId, row.site.uid, keywords)
      if (live.current && generation.current === started) setResults((old) => ({ ...old, [key]: result }))
      return result
    } finally {
      if (live.current && generation.current === started) setTesting((old) => ({ ...old, [row.key]: false }))
    }
  }
  const test = async (row) => {
    try {
      notifyResult(row.site, await probe(row))
    } catch (e) {
      message.error(e.message)
    }
  }
  const startAll = async (onlyUntested) => {
    const queue = rows.filter((r) => !onlyUntested || r.status === 'untested')
    stopped.current = false
    setRun({ active: true, total: queue.length, done: 0, stopped: false, error: '' })
    const worker = async () => {
      while (queue.length && !stopped.current && live.current) {
        const row = queue.shift()
        setRun((r) => ({ ...r, current: row.site.name }))
        try {
          await probe(row)
        } catch (e) {
          stopped.current = true
          if (live.current) setRun((r) => ({ ...r, error: e.message }))
        }
        if (live.current) setRun((r) => ({ ...r, done: r.done + 1 }))
      }
    }
    await Promise.all([worker(), worker()])
    if (live.current) setRun((r) => ({ ...r, active: false, current: '' }))
  }
  const exportCsv = () => {
    const data = rows.map((r) => [
      source?.name || sourceId,
      r.site.name,
      statusMeta(r.status).label,
      r.result?.reason || '',
      r.result?.keyword || r.result?.keywords || '',
      r.result?.title || '',
      r.result?.flag || '',
      r.result?.checkedAt ? formatTime(r.result.checkedAt) : '',
    ])
    downloadText(`playhub-sites-${sourceId}-${new Date().toISOString().slice(0, 10)}.csv`, buildCsv(data))
  }

  const estimateMinutes = Math.max(1, Math.ceil((rows.length * 10) / 2 / 60))
  const percent = run.total ? Math.round((run.done / run.total) * 100) : 0

  const columns = [
    {
      title: '站点',
      dataIndex: 'site',
      key: 'name',
      width: 230,
      render: (site) => (
        <Text strong style={{ whiteSpace: 'nowrap' }}>
          {site.name}
        </Text>
      ),
    },
    { title: '状态', key: 'status', width: 130, render: (_, r) => <SiteStatusTag status={r.status} /> },
    {
      title: '说明',
      key: 'reason',
      render: (_, r) => (
        <Text type={r.status === 'playable' ? undefined : 'secondary'}>
          {r.result?.reason || statusMeta(r.status).hint}
        </Text>
      ),
    },
    { title: '最近测试', key: 'time', width: 120, render: (_, r) => formatTime(r.result?.checkedAt) },
    {
      title: '操作',
      key: 'actions',
      width: 190,
      render: (_, r) => (
        <Space>
          <Button
            size="small"
            icon={<ExperimentOutlined />}
            loading={!!testing[r.site.uid]}
            disabled={run.active}
            onClick={() => test(r)}
          >
            测试
          </Button>
        </Space>
      ),
    },
  ]

  return (
    <motion.div variants={pageVariants} initial="initial" animate="animate" exit="exit" className="page-wrap">
      <div className="panel-card">
        <div style={{ display: 'flex', gap: 12, alignItems: 'center', flexWrap: 'wrap', marginBottom: 8 }}>
          <Title level={3} style={{ margin: 0, fontWeight: 700 }}>
            站点管理
          </Title>
          <Select
            aria-label="正在查看的数据源"
            style={{ minWidth: 180 }}
            value={sourceId}
            disabled={run.active || Object.values(testing).some(Boolean)}
            options={catalog?.sources.map((s) => ({
              value: s.id,
              label: s.name + (s.active ? '（全站使用中）' : ''),
            }))}
            onChange={(id) => setParams({ sourceId: id })}
          />
          {error && (
            <Alert
              type="error"
              message={error}
              action={<Button onClick={() => setRetry((i) => i + 1)}>重试</Button>}
            />
          )}
        </div>
        <Text type="secondary">正在查看：{source?.name || '…'}。测试这个源不会改变全站使用的源。</Text>

        {source?.builtin && base.generatedAt > 0 && (
          <Alert
            style={{ marginTop: 12 }}
            type="info"
            showIcon
            message={`内置结果测试于 ${formatTime(base.generatedAt)}，测试片名：${base.keywords}。上游站点会随时变化，需要时可以重新测试并保存到服务器。`}
          />
        )}

        <div style={{ display: 'flex', gap: 12, flexWrap: 'wrap', marginTop: 16, alignItems: 'center' }}>
          <Input
            addonBefore="测试片名"
            value={keywords}
            onChange={(e) => setKeywords(e.target.value)}
            placeholder="仙逆,庆余年（逗号分隔，搜到即可）"
            style={{ flex: '1 1 260px', maxWidth: 420 }}
            disabled={run.active}
          />
          <Popconfirm
            title="测试当前配置包的全部站点？"
            description={`${rows.length} 个站点，同时测 2 个，预计约 ${estimateMinutes} 分钟，离开此页将停止后续测试。`}
            okText="开始测试"
            cancelText="取消"
            onConfirm={() => startAll(false)}
            disabled={run.active || rows.length === 0}
          >
            <Button type="primary" icon={<ThunderboltOutlined />} disabled={run.active || rows.length === 0}>
              一键测试全部
            </Button>
          </Popconfirm>
          {counts.untested > 0 && (
            <Button disabled={run.active} onClick={() => startAll(true)}>
              只测未测试的（{counts.untested}）
            </Button>
          )}
          <Button icon={<DownloadOutlined />} onClick={exportCsv} disabled={rows.length === 0}>
            导出 CSV
          </Button>
        </div>

        {(run.active || run.done > 0) && (
          <div className="run-panel">
            <Progress percent={percent} status={run.active ? 'active' : run.error ? 'exception' : 'normal'} />
            <div style={{ display: 'flex', alignItems: 'center', gap: 12, flexWrap: 'wrap' }}>
              <Text type="secondary" style={{ flex: 1, minWidth: 160 }}>
                {run.active
                  ? `正在测试：${run.current || '…'}（${run.done}/${run.total}）`
                  : run.error
                    ? `已中断：${run.error}`
                    : `${run.stopped ? '已停止' : '已完成'} ${run.done}/${run.total}`}
              </Text>
              {run.active && (
                <Button
                  danger
                  size="small"
                  icon={<StopOutlined />}
                  onClick={() => {
                    stopped.current = true
                    setRun((r) => ({ ...r, stopped: true }))
                  }}
                  disabled={run.stopped}
                >
                  {run.stopped ? '正在停止…' : '停止'}
                </Button>
              )}
            </div>
          </div>
        )}
      </div>

      <div className="panel-card" style={{ marginTop: 16 }}>
        <div style={{ overflowX: 'auto', marginBottom: 12 }}>
          <Segmented
            value={filter}
            onChange={setFilter}
            options={[
              { label: `全部 ${rows.length}`, value: 'all' },
              ...STATUS_ORDER.map((s) => ({ label: `${statusMeta(s).label} ${counts[s]}`, value: s })),
            ]}
          />
        </div>

        {mobile ? (
          <List
            loading={loading}
            dataSource={shown}
            locale={{ emptyText: '没有符合条件的站点' }}
            renderItem={(r) => (
              <List.Item style={{ display: 'block', padding: '12px 0' }}>
                <div style={{ display: 'flex', alignItems: 'center', gap: 8, marginBottom: 4 }}>
                  <Text strong style={{ flex: 1, minWidth: 0 }} ellipsis>
                    {r.site.name}
                  </Text>
                  <SiteStatusTag status={r.status} />
                </div>
                <Text type="secondary" style={{ display: 'block', fontSize: 13, marginBottom: 8 }}>
                  {r.result?.reason || statusMeta(r.status).hint}
                  {r.result?.checkedAt ? ` · ${formatTime(r.result.checkedAt)}` : ''}
                </Text>
                <Space wrap>
                  <Button
                    size="small"
                    icon={<ExperimentOutlined />}
                    loading={!!testing[r.site.uid]}
                    disabled={run.active}
                    onClick={() => test(r)}
                  >
                    测试
                  </Button>
                </Space>
                <Collapse
                  ghost
                  size="small"
                  items={[
                    {
                      key: 'd',
                      label: (
                        <Text type="secondary" style={{ fontSize: 12 }}>
                          查看详情
                        </Text>
                      ),
                      children: <Detail result={r.result} />,
                    },
                  ]}
                />
              </List.Item>
            )}
          />
        ) : (
          <Table
            size="middle"
            rowKey="key"
            loading={loading}
            columns={columns}
            dataSource={shown}
            pagination={{ pageSize: 20, hideOnSinglePage: true, showSizeChanger: false }}
            expandable={{ expandedRowRender: (r) => <Detail result={r.result} /> }}
            locale={{ emptyText: '没有符合条件的站点' }}
          />
        )}
      </div>
    </motion.div>
  )
}
