import React, { useCallback, useEffect, useState } from 'react'
import {
  Alert,
  Button,
  Form,
  Input,
  Modal,
  Select,
  Space,
  Spin,
  Switch,
  Tabs,
  Typography,
  message,
} from 'antd'
import * as api from '../api/platform'
import SourceManager from '../components/SourceManager'
import { downloadText } from '../utils/siteStatus'

function Rules({ type, initial, activeId, onSaved }) {
  const [form] = Form.useForm()
  const [sites, setSites] = useState([])
  const [busy, setBusy] = useState(false)
  const current = Form.useWatch('searchScope', form) === 'current'
  const ai = Form.useWatch('aiEnabled', form)
  useEffect(() => {
    let live = true
    if (type === 'search' && current && activeId)
      api
        .inspectSites(activeId)
        .then((r) => {
          if (live) setSites(r.sites)
        })
        .catch((e) => {
          if (live) message.error(e.message)
        })
    return () => {
      live = false
    }
  }, [type, current, activeId])
  const save = async (values) => {
    setBusy(true)
    try {
      const patch = { ...values }
      if (!patch.aiKey) delete patch.aiKey
      onSaved(await api.saveSettings(patch))
      form.setFieldValue('aiKey', undefined)
      message.success('设置已保存')
    } catch (e) {
      message.error(e.message)
    } finally {
      setBusy(false)
    }
  }
  const test = async () => {
    setBusy(true)
    try {
      await api.testAi()
      message.success('连接成功')
    } catch (e) {
      message.error(e.message)
    } finally {
      setBusy(false)
    }
  }
  return (
    <Form form={form} initialValues={initial} layout="vertical" onFinish={save}>
      {type === 'search' && (
        <>
          <Form.Item name="searchScope" label="默认搜索范围">
            <Select
              options={[
                { value: 'all', label: '全站使用源的全部可用站点' },
                { value: 'current', label: '仅搜索指定站点' },
              ]}
            />
          </Form.Item>
          {current && (
            <Form.Item
              name="currentSiteKey"
              label="指定站点"
              rules={[{ required: true, message: '请选择一个站点' }]}
            >
              <Select options={sites.map((s) => ({ value: s.key, label: s.name }))} />
            </Form.Item>
          )}
        </>
      )}
      {type === 'live' && (
        <>
          <Form.Item name="liveSourceUrl" label="直播源地址">
            <Input placeholder="M3U 地址" />
          </Form.Item>
          <Form.Item name="liveEpgUrl" label="节目单地址（可选）">
            <Input placeholder="EPG XML 地址" />
          </Form.Item>
        </>
      )}
      {type === 'ai' && (
        <>
          <Form.Item name="aiEnabled" valuePropName="checked" label="启用 AI 搜索结果合并与影片信息整理">
            <Switch />
          </Form.Item>
          {ai && (
            <>
              <Form.Item name="aiUrl" label="AI 接口地址" rules={[{ required: true }]}>
                <Input placeholder="https://api.openai.com" />
              </Form.Item>
              <Form.Item name="aiModel" label="模型名称" rules={[{ required: true }]}>
                <Input />
              </Form.Item>
              <Form.Item
                name="aiKey"
                label="API Key"
                extra={initial.aiKeyConfigured ? '已配置；留空保留原值。' : '填写密钥后保存。'}
              >
                <Input.Password autoComplete="new-password" />
              </Form.Item>
            </>
          )}
        </>
      )}
      <Space wrap>
        <Button type="primary" htmlType="submit" loading={busy}>
          保存设置
        </Button>
        {type === 'ai' && ai && (
          <Button onClick={test} disabled={busy}>
            测试已保存的配置
          </Button>
        )}
      </Space>
    </Form>
  )
}
function Backup({ onRestored }) {
  const [preview, setPreview] = useState(null),
    [busy, setBusy] = useState(false)
  const load = async (event) => {
    const file = event.target.files?.[0]
    event.target.value = ''
    if (!file) return
    try {
      if (file.size > 2 * 1024 * 1024) throw new Error('配置文件超过 2 MB')
      const data = JSON.parse(await file.text())
      if (
        data.version !== 1 ||
        !Array.isArray(data.sources) ||
        !data.settings ||
        !data.sources.every(
          (row) => row && ['id', 'name', 'url'].every((key) => typeof row[key] === 'string'),
        ) ||
        !data.sources.some((s) => s.id === data.activeId)
      )
        throw new Error('未识别的配置文件，请选择 V1.1 导出的 JSON 文件。')
      setPreview(data)
    } catch (e) {
      message.error(e.message)
    }
  }
  const apply = async () => {
    setBusy(true)
    try {
      await api.restore(preview)
      setPreview(null)
      await onRestored()
      message.success('系统配置已恢复')
    } catch (e) {
      message.error(e.message)
    } finally {
      setBusy(false)
    }
  }
  return (
    <>
      <p>
        导出数据源列表、全站使用源、搜索、AI
        和直播设置。密钥、账号、站测记录和个人历史不包含在配置文件内。迁移整套服务请备份部署数据目录。
      </p>
      <Space wrap>
        <Button
          onClick={async () => {
            try {
              downloadText(
                'playhub-settings.json',
                JSON.stringify(await api.backup(), null, 2),
                'application/json',
              )
            } catch (e) {
              message.error(e.message)
            }
          }}
        >
          导出配置
        </Button>
        <label className="file-button">
          选择配置文件
          <input type="file" accept=".json,application/json" onChange={load} />
        </label>
      </Space>
      <Modal
        title="恢复配置预览"
        open={!!preview}
        okText="确认覆盖并恢复"
        onCancel={() => setPreview(null)}
        onOk={apply}
        confirmLoading={busy}
      >
        <p>将替换现有数据源及搜索、AI、直播配置，导入 {preview?.sources.length} 个数据源。</p>
        <p>
          恢复后全站使用：<strong>{preview?.sources.find((x) => x.id === preview.activeId)?.name}</strong>
        </p>
        <p>账号和个人历史保留。若更换 AI 接口地址，需要重新录入密钥。</p>
      </Modal>
    </>
  )
}
export default function SettingsView() {
  const [catalog, setCatalog] = useState(null),
    [settings, setSettings] = useState(null),
    [error, setError] = useState('')
  const refresh = useCallback(async () => {
    try {
      const [c, s] = await Promise.all([api.listSources(), api.settings()])
      setCatalog(c)
      setSettings(s)
      setError('')
    } catch (e) {
      setError(e.message)
    }
  }, [])
  useEffect(() => {
    refresh()
  }, [refresh])
  const tabs = catalog &&
    settings && [
      {
        key: 'sources',
        label: '数据源',
        children: (
          <SourceManager
            catalog={catalog}
            onChange={(next) => {
              setCatalog(next)
              if (next.activeId !== catalog.activeId)
                api
                  .settings()
                  .then(setSettings)
                  .catch((e) => setError(e.message))
            }}
          />
        ),
      },
      ...[
        ['search', '搜索规则'],
        ['live', '直播设置'],
        ['ai', 'AI 设置'],
      ].map(([type, label]) => ({
        key: type,
        label,
        children: (
          <Rules
            key={JSON.stringify(settings) + catalog.activeId}
            type={type}
            activeId={catalog.activeId}
            initial={settings}
            onSaved={setSettings}
          />
        ),
      })),
      { key: 'backup', label: '备份与恢复', children: <Backup onRestored={refresh} /> },
    ]
  return (
    <main className="page-wrap settings-page">
      <section className="panel-card">
        <Typography.Title level={3}>设置</Typography.Title>
        {error ? (
          <Alert type="error" message={error} action={<Button onClick={refresh}>重试</Button>} />
        ) : tabs ? (
          <Tabs items={tabs} />
        ) : (
          <Spin />
        )}
      </section>
    </main>
  )
}
