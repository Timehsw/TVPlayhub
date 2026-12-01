import React, { useState } from 'react'
import { Alert, Button, Form, Input, Typography } from 'antd'
import { useLocation } from 'react-router-dom'
import { authenticate } from '../api/platform'

export default function AuthView({ setup, onSuccess }) {
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const location = useLocation()
  const submit = async ({ username, password }) => {
    setBusy(true)
    setError('')
    try {
      const data = await authenticate(setup, {
        username: username.trim(),
        password,
      })
      onSuccess(data, location.state?.requested)
    } catch (err) {
      setError(err.message)
      if (setup && err.status === 409) window.location.reload()
    } finally {
      setBusy(false)
    }
  }
  return (
    <main className="auth-shell">
      <section className="auth-card panel-card">
        <div className="brand-line">
          <img src="/tvplayhub.svg" alt="" width="36" /> TVPlayhub
        </div>
        <Typography.Title level={2}>{setup ? '创建管理员账号' : '登录'}</Typography.Title>
        {setup && <p>设置你的管理员账号和密码。以后使用这个账号登录。</p>}
        {error && <Alert type="error" showIcon message={error} role="alert" />}
        <Form layout="vertical" onFinish={submit}>
          <Form.Item name="username" label="账号" rules={[{ required: true, whitespace: true }]}>
            <Input autoComplete="username" maxLength={64} autoFocus />
          </Form.Item>
          <Form.Item
            name="password"
            label="密码"
            rules={[
              { required: true },
              ...(setup ? [{ min: 8, max: 128, message: '请输入 8–128 位密码' }] : []),
            ]}
          >
            <Input.Password autoComplete={setup ? 'new-password' : 'current-password'} />
          </Form.Item>
          {setup && (
            <Form.Item
              name="confirm"
              label="确认密码"
              dependencies={['password']}
              rules={[
                { required: true },
                ({ getFieldValue }) => ({
                  validator: (_, value) =>
                    value === getFieldValue('password')
                      ? Promise.resolve()
                      : Promise.reject(new Error('两次输入的密码不一致')),
                }),
              ]}
            >
              <Input.Password autoComplete="new-password" />
            </Form.Item>
          )}
          <Button type="primary" block htmlType="submit" loading={busy}>
            {setup ? '创建管理员并进入' : '登录'}
          </Button>
        </Form>
      </section>
    </main>
  )
}
