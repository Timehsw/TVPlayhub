import React, { useEffect, useState } from 'react'
import { Layout, Menu, Button, Drawer, Space, Typography, Badge } from 'antd'
import {
  HomeOutlined,
  HistoryOutlined,
  VideoCameraOutlined,
  SettingOutlined,
  MenuFoldOutlined,
  MenuUnfoldOutlined,
  ExperimentOutlined,
} from '@ant-design/icons'
import { useNavigate, useLocation } from 'react-router-dom'
import { useStore } from '../stores/useStore'
import SettingsDrawer from './SettingsDrawer'

const { Sider, Content, Header } = Layout
const { Text, Title } = Typography

const FOOT_SETTINGS = '__settings__'
const FOOT_TOGGLE = '__toggle_nav__'
const NAV_COLLAPSED_KEY = 'playhub:navCollapsed'

const navItems = [
  { key: '/', icon: <HomeOutlined />, label: '首页' },
  { key: '/sites', icon: <ExperimentOutlined />, label: '站点' },
  { key: '/history', icon: <HistoryOutlined />, label: '历史' },
  { key: '/live', icon: <VideoCameraOutlined />, label: '直播' },
]

export default function AppLayout({ children }) {
  const navigate = useNavigate()
  const location = useLocation()
  const bootstrap = useStore((s) => s.bootstrap)
  const history = useStore((s) => s.history)
  // 导航栏折叠状态记在本机，刷新后保持
  const [collapsed, setCollapsed] = useState(() => localStorage.getItem(NAV_COLLAPSED_KEY) === '1')
  const toggleCollapsed = () => {
    setCollapsed((prev) => {
      try { localStorage.setItem(NAV_COLLAPSED_KEY, prev ? '0' : '1') } catch {}
      return !prev
    })
  }
  const [settingsOpen, setSettingsOpen] = useState(false)
  const [mobile, setMobile] = useState(window.innerWidth < 768)
  const [error, setError] = useState(null)

  const footItems = [
    {
      key: '/history',
      icon: <HistoryOutlined />,
      label: (
        <span>
          观看记录
          {history.length > 0 && <span className="nav-badge">{history.length}</span>}
        </span>
      ),
    },
    { key: FOOT_SETTINGS, icon: <SettingOutlined />, label: '设置' },
    // 折叠 / 展开导航放在设置下面，和其它菜单项样式一致
    {
      key: FOOT_TOGGLE,
      icon: collapsed ? <MenuUnfoldOutlined /> : <MenuFoldOutlined />,
      label: collapsed ? '展开导航' : '收起导航',
    },
  ]

  const onFootClick = ({ key }) => {
    if (key === FOOT_SETTINGS) setSettingsOpen(true)
    else if (key === FOOT_TOGGLE) toggleCollapsed()
    else navigate(key)
  }

  useEffect(() => {
    bootstrap().catch((err) => {
      console.error('Bootstrap error:', err)
      setError(err.message)
    })
  }, [bootstrap])

  useEffect(() => {
    const onResize = () => setMobile(window.innerWidth < 768)
    window.addEventListener('resize', onResize)
    return () => window.removeEventListener('resize', onResize)
  }, [])

  // 站点栏等位置需要引导用户去设置里填写自定义配置地址
  useEffect(() => {
    const open = () => setSettingsOpen(true)
    window.addEventListener('playhub:open-settings', open)
    return () => window.removeEventListener('playhub:open-settings', open)
  }, [])

  const isPlayerPage = location.pathname === '/player'

  if (isPlayerPage) {
    return (
      <Layout style={{ minHeight: '100vh', background: '#000' }}>
        <Content>{children}</Content>
      </Layout>
    )
  }

  if (error) {
    return (
      <Layout style={{ minHeight: '100vh', background: '#f5f8ff' }}>
        <Content style={{ display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
          <div style={{ textAlign: 'center', padding: 40 }}>
            <Title level={3} style={{ color: '#ff4d4f' }}>加载出错</Title>
            <Text type="secondary">{error}</Text>
            <br /><br />
            <Button type="primary" onClick={() => window.location.reload()}>刷新页面</Button>
          </div>
        </Content>
      </Layout>
    )
  }

  return (
    <Layout style={{ minHeight: '100vh' }}>
      {!mobile && (
        <Sider
          className="app-sider"
          width={220}
          collapsedWidth={72}
          collapsed={collapsed}
          style={{ position: 'fixed', left: 0, top: 0, bottom: 0, zIndex: 100 }}
        >
          <div
            className="app-sider-brand"
            style={{ padding: collapsed ? '20px 18px' : '20px 20px' }}
            onClick={() => navigate('/')}
          >
            <img src="/tvplayhub.svg" alt="TVPlayhub" width={36} height={36} className="app-logo" />
            {!collapsed && <span className="app-sider-title">TVPlayhub</span>}
          </div>

          <div className="app-sider-nav">
            <Menu
              mode="inline"
              selectedKeys={[location.pathname]}
              items={navItems}
              onClick={({ key }) => navigate(key)}
              style={{ border: 'none', background: 'transparent' }}
            />
          </div>

          {/* 底部两项和上面的导航用同一个 Menu 组件，图标、文字、悬停样式自然对齐 */}
          <div className="app-sider-foot">
            <Menu
              mode="inline"
              selectable={false}
              items={footItems}
              onClick={onFootClick}
              style={{ border: 'none', background: 'transparent' }}
            />
          </div>
        </Sider>
      )}

      <Layout style={{ marginLeft: mobile ? 0 : collapsed ? 72 : 220, transition: 'margin-left 0.25s ease' }}>
        {mobile && (
          <Header
            style={{
              background: '#fff',
              borderBottom: '1px solid #f0f0f0',
              padding: '0 16px',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'space-between',
              position: 'sticky',
              top: 0,
              zIndex: 99,
              height: 56,
            }}
          >
            <Space>
              <img src="/tvplayhub.svg" alt="TVPlayhub" width={32} height={32} className="app-logo" />
              <Text strong style={{ fontSize: 16 }}>TVPlayhub</Text>
            </Space>
            <Space>
              <Button type="text" icon={<SettingOutlined />} onClick={() => setSettingsOpen(true)} />
            </Space>
          </Header>
        )}

        <Content style={{ minHeight: '100vh', paddingBottom: mobile ? 76 : 0 }}>
          {children}
        </Content>

        {mobile && (
          <div
            style={{
              position: 'fixed',
              bottom: 0,
              left: 0,
              right: 0,
              background: '#fff',
              borderTop: '1px solid #f0f0f0',
              display: 'flex',
              justifyContent: 'space-around',
              padding: '6px 0',
              zIndex: 100,
            }}
          >
            {navItems.map((item) => (
              <div
                key={item.key}
                onClick={() => navigate(item.key)}
                style={{
                  display: 'flex',
                  flexDirection: 'column',
                  alignItems: 'center',
                  gap: 2,
                  padding: '4px 12px',
                  borderRadius: 8,
                  cursor: 'pointer',
                  color: location.pathname === item.key ? '#1677ff' : '#6b7280',
                  background: location.pathname === item.key ? '#e6f4ff' : 'transparent',
                  transition: 'all 0.2s ease',
                }}
              >
                <span style={{ fontSize: 20 }}>{item.icon}</span>
                <span style={{ fontSize: 11, fontWeight: 500 }}>{item.label}</span>
              </div>
            ))}
          </div>
        )}
      </Layout>

      <Drawer
        title="设置"
        placement="right"
        width={mobile ? '100%' : 480}
        open={settingsOpen}
        onClose={() => setSettingsOpen(false)}
      >
        <SettingsDrawer onClose={() => setSettingsOpen(false)} />
      </Drawer>
    </Layout>
  )
}
