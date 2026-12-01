import React, { useMemo, useState } from 'react'
import { Button, Drawer, Empty, Grid, Input, Modal, Segmented } from 'antd'
import { ExperimentOutlined, SearchOutlined } from '@ant-design/icons'
import { useStore } from '../stores/useStore'
import { isUsable, statusMeta } from '../utils/siteStatus'
import SiteStatusTag from './SiteStatusTag'
import { notifyResult } from './siteNotify'

// 站点选择器：桌面端是弹窗，手机端是从底部滑出的抽屉
export default function SitePicker({ open, onClose }) {
  const store = useStore()
  const screens = Grid.useBreakpoint()
  const mobile = !screens.md
  const [filter, setFilter] = useState('usable')
  const [keyword, setKeyword] = useState('')

  const rows = useMemo(() => {
    const kw = keyword.trim().toLowerCase()
    return store.sources
      .map((site, index) => {
        const result = store.getSiteResult(site)
        return { site, result, status: result?.status || 'untested', index }
      })
      .filter((r) => (filter === 'all' ? true : isUsable(r.status)))
      .filter((r) => !kw || String(r.site.name || '').toLowerCase().includes(kw))
      .sort((a, b) => statusMeta(a.status).rank - statusMeta(b.status).rank || a.index - b.index)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [store.sources, store.siteResults, store.packageId, filter, keyword])

  const usableCount = store.sources.filter((s) => isUsable(store.getSiteStatus(s))).length

  const pick = (site) => {
    onClose()
    store.selectSource(site.uid)
  }

  const test = async (event, site) => {
    event.stopPropagation()
    try {
      notifyResult(site, await store.testSite(site.uid))
    } catch (err) {
      notifyResult(site, { status: 'error', reason: err.message, hint: err.hint })
    }
  }

  const body = (
    <div>
      <div style={{ display: 'flex', gap: 12, flexWrap: 'wrap', marginBottom: 12 }}>
        <Input
          allowClear
          prefix={<SearchOutlined />}
          placeholder="按站点名称筛选"
          value={keyword}
          onChange={(e) => setKeyword(e.target.value)}
          style={{ flex: '1 1 200px' }}
        />
        <Segmented
          value={filter}
          onChange={setFilter}
          options={[
            { label: `可用 ${usableCount}`, value: 'usable' },
            { label: `全部 ${store.sources.length}`, value: 'all' },
          ]}
        />
      </div>

      {rows.length === 0 ? (
        <Empty description={filter === 'usable' ? '没有可用站点，切到「全部」可以看到被隐藏的站点' : '没有匹配的站点'} />
      ) : (
        <div className="site-list">
          {rows.map(({ site, result, status }) => {
            const meta = statusMeta(status)
            const active = site.uid === store.selectedSourceUid
            return (
              <div key={site.uid} className={`site-row${active ? ' site-row--active' : ''}`} onClick={() => pick(site)}>
                <span className="site-dot" style={{ background: meta.dot }} />
                <div className="site-row-main">
                  <div className="site-row-name">{site.name}</div>
                  <div className="site-row-sub">{result?.reason || meta.hint}</div>
                </div>
                <SiteStatusTag status={status} />
                <Button
                  size="small"
                  icon={<ExperimentOutlined />}
                  loading={!!store.testing[site.uid]}
                  onClick={(e) => test(e, site)}
                  style={{ height: 32 }}
                >
                  测试
                </Button>
              </div>
            )
          })}
        </div>
      )}
    </div>
  )

  if (mobile) {
    return (
      <Drawer title="选择站点" placement="bottom" height="82%" open={open} onClose={onClose} styles={{ body: { padding: 16 } }}>
        {body}
      </Drawer>
    )
  }
  return (
    <Modal title="选择站点" open={open} onCancel={onClose} footer={null} width={720} styles={{ body: { maxHeight: '68vh', overflowY: 'auto' } }}>
      {body}
    </Modal>
  )
}
