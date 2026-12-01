import React, { useEffect, useState, useCallback } from 'react'
import { Input, Tabs, Typography, Spin, Empty, Button, AutoComplete, Collapse, Space } from 'antd'
import { SearchOutlined, RobotOutlined, ClockCircleOutlined, ReloadOutlined, ExperimentOutlined } from '@ant-design/icons'
import { motion } from 'framer-motion'
import { useNavigate } from 'react-router-dom'
import { useStore } from '../stores/useStore'
import VideoCard from '../components/VideoCard'
import SiteBar from '../components/SiteBar'
import { classIdOf, classNameOf } from '../utils'
import { isUsable } from '../utils/siteStatus'

const { Text, Title } = Typography

const pageVariants = {
  initial: { opacity: 0, y: 16 },
  animate: { opacity: 1, y: 0, transition: { duration: 0.35, ease: [0.4, 0, 0.2, 1] } },
  exit: { opacity: 0, y: -8, transition: { duration: 0.2 } },
}

// 把失败的站点按原因分组，避免几十行重复文字
function groupFailures(failed) {
  const groups = new Map()
  for (const f of failed) {
    const key = f.message
    if (!groups.has(key)) groups.set(key, { message: f.message, hint: f.hint, names: [] })
    groups.get(key).names.push(f.name)
  }
  return [...groups.values()].sort((a, b) => b.names.length - a.names.length)
}

function SearchReport({ report, onManage }) {
  if (!report) return null
  const failedCount = report.failed.length
  const groups = groupFailures(report.failed)
  return (
    <div className="search-report">
      <Text style={{ fontSize: 13, color: '#1677ff' }}>
        搜索「{report.keyword}」：共搜了 {report.total} 个站点，
        {report.hit} 个有结果，{report.empty} 个没找到
        {failedCount > 0 ? `，${failedCount} 个出错` : ''}
      </Text>
      {failedCount > 0 && (
        <Collapse
          ghost
          size="small"
          items={[{
            key: 'failed',
            label: <Text type="secondary" style={{ fontSize: 12 }}>查看出错的站点和原因</Text>,
            children: (
              <div>
                {groups.map((g) => (
                  <div key={g.message} style={{ marginBottom: 10 }}>
                    <Text strong style={{ fontSize: 13 }}>{g.message}{g.hint ? ` ${g.hint}` : ''}</Text>
                    <div style={{ color: '#6b7280', fontSize: 12 }}>{g.names.join('、')}</div>
                  </div>
                ))}
                <Button size="small" icon={<ExperimentOutlined />} onClick={onManage}>去站点管理重新测试</Button>
              </div>
            ),
          }]}
        />
      )}
    </div>
  )
}

export default function HomeView() {
  const navigate = useNavigate()
  const store = useStore()
  const [searchValue, setSearchValue] = useState('')

  useEffect(() => {
    if (store.bootstrapped && store.sources.length > 0 && store.wallVideos.length === 0 && !store.loading.wall && !store.wallError) {
      store.loadHome()
    }
  }, [store.bootstrapped, store.sources.length])

  const handleSearch = useCallback(
    (value) => {
      const kw = value.trim()
      if (!kw) return
      store.searchVideos(kw)
    },
    [store]
  )

  const handleClearSearch = useCallback(() => {
    setSearchValue('')
    store.loadHome()
  }, [store])

  const handleVideoClick = useCallback(
    (video) => {
      if (video.isGroup) {
        const sourceUid = video.sources?.[0]?.uid || ''
        const vodId = video.sources?.[0]?.vodId || ''
        navigate(`/detail?source=${sourceUid}&vod=${vodId}&group=1`)
      } else {
        const sourceUid = video.sourceUid || ''
        const vodId = video.id
        navigate(`/detail?source=${sourceUid}&vod=${vodId}`)
      }
    },
    [navigate]
  )

  const handleTabChange = useCallback(
    (key) => {
      if (key === '__home__') {
        store.loadHome()
      } else {
        store.loadCategory(key)
      }
    },
    [store]
  )

  const { wallVideos, loading, classes, activeClassId, wallTitle, searchProgress, wallMode, searchKeyword, searchHistory, sources, configUrl, wallError, searchReport } = store
  const isSearching = wallMode === 'search'
  const selected = store.getSelectedSource()
  // 所有站点都被判定为不可用时，getUsableSources 会退回显示全部，这里额外提示一下原因
  const allHidden = sources.length > 0 && sources.every((s) => !isUsable(store.getSiteStatus(s)))

  const tabItems = [
    { key: '__home__', label: '推荐' },
    ...classes.map((c) => ({
      key: classIdOf(c),
      label: classNameOf(c),
    })),
  ]

  const emptyBlock = () => {
    if (store.configError && sources.length === 0) {
      return (
        <Empty
          description={
            <span>
              配置没有加载成功：{store.configError.message}
              {store.configError.hint && <><br /><Text type="secondary" style={{ fontSize: 13 }}>{store.configError.hint}</Text></>}
            </span>
          }
          className="empty-card"
        >
          <Space wrap>
            <Button type="primary" icon={<ReloadOutlined />} onClick={() => store.loadConfig(configUrl).catch(() => {})}>
              重新加载
            </Button>
            <Text type="secondary" style={{ fontSize: 13 }}>也可以在上面切换到另一个配置包</Text>
          </Space>
        </Empty>
      )
    }
    if (!configUrl && sources.length === 0) {
      return (
        <Empty
          description={<span>还没有加载配置<br /><Text type="secondary" style={{ fontSize: 13 }}>请在上面选择「东篱」或「肥猫」，或在设置里输入配置地址</Text></span>}
          className="empty-card"
        />
      )
    }
    if (wallError) {
      return (
        <Empty
          description={
            <span>
              「{selected?.name || '这个站点'}」暂时打不开：{wallError.message}
              {wallError.hint && <><br /><Text type="secondary" style={{ fontSize: 13 }}>{wallError.hint}</Text></>}
            </span>
          }
          className="empty-card"
        >
          <Space wrap>
            <Button icon={<ReloadOutlined />} onClick={() => store.loadHome()}>重试</Button>
            <Text type="secondary" style={{ fontSize: 13 }}>或在上面换一个站点</Text>
          </Space>
        </Empty>
      )
    }
    return (
      <Empty
        description={
          <span>
            {searchKeyword && isSearching ? `没有找到「${searchKeyword}」` : '这个站点的首页没有内容'}
            <br />
            <Text type="secondary" style={{ fontSize: 13 }}>
              {searchKeyword && isSearching ? '换个关键词，或看看上面的搜索报告里有没有站点出错' : '可以直接搜索片名，或在上面换一个站点'}
            </Text>
          </span>
        }
        className="empty-card"
      />
    )
  }

  return (
    <motion.div variants={pageVariants} initial="initial" animate="animate" exit="exit" className="page-wrap home-wrap">
      <div className="panel-card home-card">
        <SiteBar />

        {allHidden && (
          <div className="site-bar-warn" style={{ marginBottom: 12 }}>
            这个配置里的站点测试后都没有读到视频数据，已显示全部站点。可以去「站点」页重新测试。
          </div>
        )}

        {(isSearching || wallMode === 'category') && (
          <Title level={4} style={{ margin: '4px 0 12px', fontWeight: 700 }}>
            {isSearching ? `搜索：${searchKeyword}` : `${selected?.name || ''} · ${wallTitle}`}
          </Title>
        )}

        <AutoComplete
          value={searchValue}
          options={searchHistory.map((kw) => ({
            value: kw,
            label: (
              <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                <ClockCircleOutlined style={{ color: '#999', fontSize: 12 }} />
                <span>{kw}</span>
              </div>
            ),
          }))}
          onChange={setSearchValue}
          onSelect={(val) => { setSearchValue(val); store.searchVideos(val) }}
          style={{ width: '100%', marginBottom: isSearching ? 0 : 16 }}
          disabled={searchProgress.active}
        >
          <Input.Search
            placeholder={store.settings.searchScope === 'current' ? `在「${selected?.name || '当前站点'}」里搜索…` : '搜索视频名称（搜索全部可用站点）…'}
            allowClear
            enterButton={<><SearchOutlined /> 搜索</>}
            size="large"
            onSearch={handleSearch}
          />
        </AutoComplete>

        {searchProgress.active && (
          <div className="info-strip info-strip--busy">
            <Spin size="small" />
            <Text style={{ fontWeight: 500 }}>
              正在搜索 {searchProgress.completed}/{searchProgress.total} 个站点...
            </Text>
          </div>
        )}

        {searchProgress.aiProcessing && (
          <div className="rainbow-border info-strip" style={{ background: '#fff' }}>
            <RobotOutlined style={{ fontSize: 18, color: '#722ed1' }} />
            <span className="rainbow-text" style={{ fontWeight: 600, fontSize: 14 }}>
              AI 正在分析和合并搜索结果...
            </span>
          </div>
        )}

        {isSearching && !searchProgress.active && (
          <div className="info-strip info-strip--done">
            <Text style={{ fontSize: 13, color: '#1677ff' }}>
              搜索 "{searchKeyword}" 的结果 · {wallVideos.length} 个视频
            </Text>
            <Button type="link" size="small" onClick={handleClearSearch}>
              清除搜索
            </Button>
          </div>
        )}

        {isSearching && !searchProgress.active && (
          <SearchReport report={searchReport} onManage={() => navigate('/sites')} />
        )}

        {!isSearching && (
          <Tabs
            activeKey={wallMode === 'home' ? '__home__' : activeClassId}
            items={tabItems}
            onChange={handleTabChange}
            style={{ marginBottom: 0 }}
          />
        )}
      </div>

      {(loading.wall || loading.config) && wallVideos.length === 0 ? (
        <div className="video-grid">
          {Array.from({ length: 12 }).map((_, i) => (
            <div key={i} style={{ borderRadius: 16, overflow: 'hidden' }}>
              <div className="skeleton-shimmer" style={{ aspectRatio: '2/3', borderRadius: 16 }} />
              <div style={{ padding: '12px 0' }}>
                <div className="skeleton-shimmer" style={{ height: 16, width: '80%', borderRadius: 4, marginBottom: 8 }} />
                <div className="skeleton-shimmer" style={{ height: 12, width: '40%', borderRadius: 4 }} />
              </div>
            </div>
          ))}
        </div>
      ) : wallVideos.length === 0 ? (
        emptyBlock()
      ) : (
        <div className="video-grid">
          {wallVideos.map((video, i) => (
            <VideoCard
              key={`${video.sourceUid}-${video.id}-${i}`}
              video={video}
              index={i}
              onClick={handleVideoClick}
            />
          ))}
        </div>
      )}
    </motion.div>
  )
}
