import React, { useState } from 'react'
import { Button, Segmented, Spin, Typography } from 'antd'
import { AppstoreOutlined } from '@ant-design/icons'
import { useStore } from '../stores/useStore'
import { BUILTIN_PACKAGES, CUSTOM_PACKAGE_ID, packageName } from '../data/packages'
import { countByStatus, formatTime, statusMeta } from '../utils/siteStatus'
import SitePicker from './SitePicker'
import { switchPackage } from './siteNotify'

const { Text } = Typography

// 首页顶部的站点栏：配置包切换 + 可用站点快捷切换 + 可用性概览
export default function SiteBar() {
  const store = useStore()
  const [pickerOpen, setPickerOpen] = useState(false)

  const all = store.sources
  const visible = [...store.getVisibleSources()].sort(
    (a, b) => statusMeta(store.getSiteStatus(a)).rank - statusMeta(store.getSiteStatus(b)).rank
  )
  const counts = countByStatus(all, (s) => store.getSiteStatus(s))
  const hidden = all.length - visible.length
  const lastChecked = Math.max(0, ...all.map((s) => store.getSiteResult(s)?.checkedAt || 0))
  const selected = all.find((s) => s.uid === store.selectedSourceUid)
  const selectedResult = selected ? store.getSiteResult(selected) : null
  const busy = store.loading.config || store.testRun.active

  const options = [
    ...BUILTIN_PACKAGES.map((p) => ({ label: p.name, value: p.id })),
    { label: '自定义', value: CUSTOM_PACKAGE_ID },
  ]

  return (
    <div className="site-bar">
      <div className="site-bar-top">
        <Segmented
          size="large"
          value={store.packageId}
          options={options}
          disabled={busy}
          onChange={(id) => switchPackage(store, id)}
        />
        {store.loading.config && (
          <span className="site-bar-loading">
            <Spin size="small" /> 正在加载配置…
          </span>
        )}
      </div>

      <div className="site-bar-row">
        <button type="button" className="site-chip site-chip--more" onClick={() => setPickerOpen(true)}>
          <AppstoreOutlined /> 全部站点 {all.length}
        </button>
        <div className="site-chip-row">
          {visible.map((site) => {
            const status = store.getSiteStatus(site)
            const active = site.uid === store.selectedSourceUid
            return (
              <button
                type="button"
                key={site.uid}
                title={`${site.name} · ${statusMeta(status).label}`}
                className={`site-chip${active ? ' site-chip--active' : ''}`}
                onClick={() => store.selectSource(site.uid)}
              >
                <span className="site-dot" style={{ background: statusMeta(status).dot }} />
                <span className="site-chip-name">{site.name}</span>
              </button>
            )
          })}
          {!store.loading.config && visible.length === 0 && (
            <Text type="secondary" style={{ lineHeight: '36px' }}>还没有加载到站点</Text>
          )}
        </div>
      </div>

      <div className="site-bar-meta">
        <Text type="secondary" style={{ fontSize: 12 }}>
          {packageName(store.packageId)} · 共 {all.length} 个站点，
          <span style={{ color: '#389e0d' }}>{counts.playable} 个可播放</span>
          {counts.untested > 0 && `，${counts.untested} 个未测试`}
          {hidden > 0 && `，已隐藏 ${hidden} 个不可用站点`}
          {lastChecked > 0 && ` · 测试于 ${formatTime(lastChecked)}`}
        </Text>
        {hidden > 0 && (
          <Button type="link" size="small" onClick={() => store.setShowAllSites(true)}>显示全部</Button>
        )}
        {store.showAllSites && (
          <Button type="link" size="small" onClick={() => store.setShowAllSites(false)}>只看可用</Button>
        )}
      </div>

      {selected && selectedResult && selectedResult.status !== 'playable' && selectedResult.status !== 'untested' && (
        <div className="site-bar-warn">
          当前站点「{selected.name}」{statusMeta(selectedResult.status).label}：{selectedResult.reason}
        </div>
      )}

      <SitePicker open={pickerOpen} onClose={() => setPickerOpen(false)} />
    </div>
  )
}
