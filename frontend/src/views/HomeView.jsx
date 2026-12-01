import React, { useEffect, useState } from 'react'
import {
  Alert,
  AutoComplete,
  Button,
  Collapse,
  Empty,
  Input,
  Popconfirm,
  Space,
  Spin,
  Typography,
} from 'antd'
import { SearchOutlined } from '@ant-design/icons'
import { useNavigate, useSearchParams } from 'react-router-dom'
import { useStore } from '../stores/useStore'
import VideoCard from '../components/VideoCard'
import { detailLink } from '../utils/platform'

export default function HomeView() {
  const store = useStore(),
    navigate = useNavigate()
  const [params, setParams] = useSearchParams()
  const [input, setInput] = useState(store.searchKeyword)
  const {
    searchVideos,
    searchKeyword,
    searchHistory,
    wallVideos,
    searchProgress,
    searchReport,
    searchError,
    resultCatalog,
  } = store
  useEffect(() => {
    const keyword = params.get('q')
    if (keyword) {
      setInput(keyword)
      searchVideos(keyword)
      setParams({}, { replace: true })
    }
  }, [params, searchVideos, setParams])
  const select = (video) => {
    const first = video.sources?.[0]
    navigate(
      detailLink(resultCatalog.id, first?.uid || video.sourceUid, first?.vodId || video.id, video.isGroup),
      { state: { video } },
    )
  }
  return (
    <main className="page-wrap home-wrap">
      <section className="panel-card">
        <Typography.Title level={3}>搜索影片</Typography.Title>
        <AutoComplete
          value={input}
          options={searchHistory.map((k) => ({ value: k }))}
          onChange={setInput}
          onSelect={(k) => {
            setInput(k)
            searchVideos(k)
          }}
          style={{ width: '100%' }}
          disabled={!!searchProgress}
        >
          <Input.Search
            maxLength={256}
            placeholder="输入影片名称"
            allowClear
            enterButton={
              <>
                <SearchOutlined /> 搜索
              </>
            }
            onSearch={searchVideos}
            size="large"
          />
        </AutoComplete>
        {searchHistory.length > 0 && !searchKeyword && (
          <Space wrap style={{ marginTop: 12 }}>
            <Typography.Text type="secondary">最近搜索</Typography.Text>
            {searchHistory.slice(0, 6).map((k) => (
              <Button
                key={k}
                size="small"
                onClick={() => {
                  setInput(k)
                  searchVideos(k)
                }}
              >
                {k}
              </Button>
            ))}
            <Popconfirm
              title="清空我的搜索记录？"
              onConfirm={() => store.clearSearchHistory().catch(() => {})}
            >
              <Button type="link" size="small">
                清空
              </Button>
            </Popconfirm>
          </Space>
        )}
        {searchKeyword && (
          <div className="info-strip">
            <Typography.Text>
              搜索「{searchKeyword}」{resultCatalog ? ` · ${resultCatalog.name}` : ''}
            </Typography.Text>
            {!searchProgress && (
              <Button
                size="small"
                type="link"
                onClick={() => {
                  setInput('')
                  store.clearResults()
                }}
              >
                清除搜索
              </Button>
            )}
          </div>
        )}
        {searchProgress && (
          <Space>
            <Spin size="small" />
            {searchProgress.ai
              ? '正在整理结果…'
              : `正在搜索 ${searchProgress.done}/${searchProgress.total} 个站点…`}
          </Space>
        )}
        {searchError && (
          <Alert
            type="error"
            showIcon
            message={searchError}
            action={<Button onClick={() => searchVideos(searchKeyword)}>重试</Button>}
          />
        )}
        {searchReport && (
          <>
            <Typography.Text type="secondary">
              已搜索 {searchReport.total} 个站点，找到 {wallVideos.length} 条结果。
            </Typography.Text>
            {searchReport.failures.length > 0 && (
              <Collapse
                ghost
                size="small"
                items={[
                  {
                    key: 'fail',
                    label: `${searchReport.failures.length} 个站点出错`,
                    children: searchReport.failures.map((f, i) => (
                      <p key={i}>
                        {f.site}：{f.reason}
                      </p>
                    )),
                  },
                ]}
              />
            )}
          </>
        )}
      </section>
      {wallVideos.length > 0 ? (
        <div className="video-grid">
          {wallVideos.map((v, i) => (
            <VideoCard key={`${v.sourceUid}-${v.id}-${i}`} video={v} index={i} onClick={select} />
          ))}
        </div>
      ) : (
        !searchProgress &&
        !searchError && (
          <Empty
            className="empty-card"
            description={searchKeyword ? '未找到影片，请尝试其他片名' : '输入片名开始搜索'}
          />
        )
      )}
    </main>
  )
}
