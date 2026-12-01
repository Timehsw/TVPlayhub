import React, { useCallback, useEffect, useState } from 'react'
import { Alert, Button, Form, Input, List, Modal, Popconfirm, Space, Tag, Typography, message } from 'antd'
import * as api from '../api/platform'

export default function UsersView() {
  const [rows, setRows] = useState([])
  const [error, setError] = useState('')
  const [loading, setLoading] = useState(true)
  const [editor, setEditor] = useState(null)
  const [saving, setSaving] = useState(false)
  const [form] = Form.useForm()
  const refresh = useCallback(async () => {
    setLoading(true)
    try {
      setRows((await api.users()).users)
      setError('')
    } catch (e) {
      setError(e.message)
    } finally {
      setLoading(false)
    }
  }, [])
  useEffect(() => {
    refresh()
  }, [refresh])
  const open = (row) => {
    form.resetFields()
    setEditor(row)
  }
  const save = async () => {
    const fields = await form.validateFields().catch(() => null)
    if (!fields) return
    setSaving(true)
    try {
      if (editor.id) await api.changeUser(editor.id, { password: fields.password })
      else await api.addUser({ username: fields.username.trim(), password: fields.password })
      setEditor(null)
      message.success(editor.id ? '密码已重置，请告知用户重新登录' : '已创建普通用户')
      await refresh()
    } catch (e) {
      message.error(e.message)
    } finally {
      setSaving(false)
    }
  }
  const toggle = async (row) => {
    try {
      await api.changeUser(row.id, { enabled: !row.enabled })
      await refresh()
    } catch (e) {
      message.error(e.message)
    }
  }
  return (
    <main className="page-wrap">
      <section className="panel-card">
        <div className="section-heading">
          <Typography.Title level={3}>用户管理</Typography.Title>
          <Button type="primary" onClick={() => open({})}>
            新增普通用户
          </Button>
        </div>
        {error && <Alert message={error} type="error" action={<Button onClick={refresh}>重试</Button>} />}
        <List
          loading={loading}
          dataSource={rows}
          renderItem={(row) => (
            <List.Item>
              <Space wrap>
                <strong>{row.username}</strong>
                <Tag>{row.role === 'admin' ? '管理员' : '普通用户'}</Tag>
                <Tag color={row.enabled ? 'green' : 'red'}>{row.enabled ? '已启用' : '已停用'}</Tag>
              </Space>
              {row.role !== 'admin' && (
                <Space wrap>
                  <Button onClick={() => open(row)}>重置密码</Button>
                  <Popconfirm
                    title={row.enabled ? '停用后，该用户将不能继续访问。确定停用？' : '重新启用该用户？'}
                    onConfirm={() => toggle(row)}
                  >
                    <Button danger={row.enabled}>{row.enabled ? '停用' : '启用'}</Button>
                  </Popconfirm>
                </Space>
              )}
            </List.Item>
          )}
        />
        <Modal
          title={editor?.id ? `重置 ${editor.username} 的密码` : '新增普通用户'}
          open={!!editor}
          onCancel={() => setEditor(null)}
          onOk={save}
          confirmLoading={saving}
          okText="保存"
          destroyOnClose
        >
          <Form form={form} layout="vertical" preserve={false} onFinish={save}>
            {!editor?.id && (
              <Form.Item name="username" label="账号" rules={[{ required: true, whitespace: true }]}>
                <Input autoComplete="off" maxLength={64} />
              </Form.Item>
            )}
            <Form.Item
              name="password"
              label={editor?.id ? '新密码' : '初始密码'}
              rules={[{ required: true }, { min: 8, max: 128, message: '请输入 8–128 位密码' }]}
            >
              <Input.Password autoComplete="new-password" />
            </Form.Item>
          </Form>
        </Modal>
      </section>
    </main>
  )
}
