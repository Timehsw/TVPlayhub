import React, { useEffect, useState } from 'react'
import { Alert, Button, Form, Input, List, Modal, Popconfirm, Space, Tag, Typography, message } from 'antd'
import { useNavigate } from 'react-router-dom'
import * as api from '../api/platform'
import { legacySources } from '../utils/platform'

function SourceEditor({ source, onClose, onSaved }) {
  const [form] = Form.useForm()
  const [check, setCheck] = useState(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const url = Form.useWatch('url', form)
  const checked = check && check.url === url?.trim()
  const submit = async (save) => {
    const values = await form.validateFields().catch(() => null)
    if (!values) return
    const data = { name: values.name.trim(), url: values.url.trim() }
    setBusy(true)
    setError('')
    try {
      if (save) {
        if (!checked) return
        const result = await api.saveSource(source.id, data)
        onSaved(result)
        message.success('数据源已保存')
        onClose()
      } else {
        const result = await api.validateSource({ url: data.url, ...(source.id ? { id: source.id } : {}) })
        setCheck({ url: data.url, count: result.siteCount })
      }
    } catch (err) {
      setError(err.message)
    } finally {
      setBusy(false)
    }
  }
  return (
    <Modal
      open
      title={source.id ? '编辑数据源' : '添加数据源'}
      onCancel={onClose}
      footer={
        <Space>
          <Button onClick={onClose}>取消</Button>
          <Button onClick={() => submit(false)} loading={busy}>
            验证地址
          </Button>
          <Button type="primary" disabled={!checked} onClick={() => submit(true)} loading={busy}>
            保存
          </Button>
        </Space>
      }
    >
      <Form form={form} layout="vertical" initialValues={source} disabled={busy}>
        <Form.Item name="name" label="数据源名称" rules={[{ required: true, whitespace: true }]}>
          <Input autoFocus placeholder="例如：家庭片库" maxLength={80} />
        </Form.Item>
        <Form.Item name="url" label="配置地址" rules={[{ required: true, whitespace: true }]}>
          <Input placeholder="TVBox 配置地址（支持中文域名）" />
        </Form.Item>
      </Form>
      {error && <Alert type="error" message={error} showIcon />}
      {checked && (
        <Alert
          type="success"
          message={`地址有效，识别到 ${check.count} 个站点。保存后可前往站点管理测试播放。`}
          showIcon
        />
      )}
    </Modal>
  )
}
export default function SourceManager({ catalog, onChange }) {
  const navigate = useNavigate()
  const [editor, setEditor] = useState(null)
  const [legacy, setLegacy] = useState([])
  const [busy, setBusy] = useState('')
  useEffect(() => {
    setLegacy(legacySources(localStorage, catalog.sources))
  }, [catalog])
  const act = async (fn, row) => {
    setBusy(row.id)
    try {
      onChange(await fn(row.id))
      message.success(fn === api.activate ? '已切换全站数据源' : '已删除数据源')
    } catch (err) {
      message.error(err.message)
    } finally {
      setBusy('')
    }
  }
  const dismiss = () => {
    try {
      const old = JSON.parse(localStorage.getItem('playhub:dismissed-source-urls') || '[]')
      localStorage.setItem('playhub:dismissed-source-urls', JSON.stringify([...new Set([...old, ...legacy])]))
    } catch {}
    setLegacy([])
  }
  return (
    <>
      <div className="section-heading">
        <div>
          <Typography.Title level={4}>数据源</Typography.Title>
          <span className="muted">全站共用一个数据源。只有切换后，新的搜索才会使用它。</span>
        </div>
        <Button type="primary" onClick={() => setEditor({})}>
          添加数据源
        </Button>
      </div>
      {legacy.length > 0 && (
        <Alert
          type="info"
          showIcon
          message="发现本浏览器旧版保存的自定义地址"
          description={
            <>
              <p>选择要迁移的地址，命名并验证后保存。</p>
              {legacy.map((url) => (
                <p key={url}>
                  <Button size="small" onClick={() => setEditor({ url })}>
                    迁移
                  </Button>{' '}
                  <Typography.Text style={{ wordBreak: 'break-all' }}>{url}</Typography.Text>
                </p>
              ))}
              <Button size="small" onClick={dismiss}>
                忽略剩余地址
              </Button>
            </>
          }
        />
      )}
      <List
        dataSource={catalog.sources}
        renderItem={(row) => (
          <List.Item style={{ display: 'block' }}>
            <Space wrap>
              <strong>{row.name}</strong>
              <Tag>{row.builtin ? '内置' : '自定义'}</Tag>
              {row.active && <Tag color="blue">全站使用中</Tag>}
              <Typography.Text type="secondary">{row.siteCount ?? '—'} 个站点</Typography.Text>
            </Space>
            <div className="source-address">{row.url}</div>
            <Space wrap>
              <Button
                size="small"
                onClick={() => navigate(`/sites?${new URLSearchParams({ sourceId: row.id })}`)}
              >
                查看站点
              </Button>
              {!row.active && (
                <Popconfirm
                  title={`设「${row.name}」为全站使用的数据源？`}
                  description="所有用户的下一次搜索将使用该源，当前播放继续。"
                  okText="确认切换"
                  onConfirm={() => act(api.activate, row)}
                >
                  <Button size="small" disabled={!!busy}>
                    设为全站使用
                  </Button>
                </Popconfirm>
              )}
              {!row.builtin && (
                <>
                  <Button size="small" onClick={() => setEditor(row)}>
                    编辑
                  </Button>
                  <Popconfirm title={`删除「${row.name}」？`} onConfirm={() => act(api.removeSource, row)}>
                    <Button
                      size="small"
                      disabled={row.active || !!busy}
                      title={row.active ? '请先切换至其他数据源' : undefined}
                      danger
                    >
                      删除
                    </Button>
                  </Popconfirm>
                </>
              )}
            </Space>
          </List.Item>
        )}
      />
      {editor && <SourceEditor source={editor} onClose={() => setEditor(null)} onSaved={onChange} />}
    </>
  )
}
