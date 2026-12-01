import React, { useEffect, useState } from 'react'
import { Button, Dropdown, Layout, Menu, Grid } from 'antd'
import {
  SearchOutlined,
  HistoryOutlined,
  ExperimentOutlined,
  VideoCameraOutlined,
  SettingOutlined,
  TeamOutlined,
  UserOutlined,
  LogoutOutlined,
  MenuFoldOutlined,
  MenuUnfoldOutlined,
} from '@ant-design/icons'
import { useNavigate, useLocation } from 'react-router-dom'
import { useStore } from '../stores/useStore'

const nav = [
  { key: '/', label: '搜索', icon: <SearchOutlined /> },
  { key: '/history', label: '我的历史', icon: <HistoryOutlined /> },
  { key: '/sites', label: '站点管理', icon: <ExperimentOutlined />, admin: true },
  { key: '/live', label: '直播', icon: <VideoCameraOutlined />, admin: true },
  { key: '/settings', label: '设置', icon: <SettingOutlined />, admin: true },
  { key: '/users', label: '用户管理', icon: <TeamOutlined />, admin: true },
]
export default function AppLayout({ user, onLogout, children }) {
  const navigate = useNavigate(),
    { pathname } = useLocation()
  const mobile = !Grid.useBreakpoint().md
  const [collapsed, setCollapsed] = useState(false)
  const items = nav.filter((i) => !i.admin || user.role === 'admin').map(({ admin, ...rest }) => rest)
  useEffect(() => {
    useStore
      .getState()
      .refreshPersonal()
      .catch(() => {})
  }, [user.id])
  if (pathname === '/player') return <main>{children}</main>
  const account = (
    <Dropdown
      menu={{ items: [{ key: 'logout', label: '退出登录', icon: <LogoutOutlined /> }], onClick: onLogout }}
      trigger={['click']}
    >
      <Button type="text" icon={<UserOutlined />} aria-label={`${user.username}，账号菜单`}>
        {(!collapsed || mobile) && user.username}
      </Button>
    </Dropdown>
  )
  return (
    <Layout style={{ minHeight: '100vh' }}>
      {mobile ? (
        <header className="mobile-top">
          <strong>TVPlayhub</strong>
          {account}
        </header>
      ) : (
        <Layout.Sider
          className="app-sider"
          width={210}
          collapsedWidth={72}
          collapsed={collapsed}
          style={{ position: 'fixed', inset: '0 auto 0 0', zIndex: 100 }}
        >
          <div className="app-sider-brand">
            <img src="/tvplayhub.svg" width="36" alt="" />
            {!collapsed && <span className="app-sider-title">TVPlayhub</span>}
          </div>
          <Menu
            mode="inline"
            className="app-sider-nav"
            selectedKeys={[pathname]}
            items={items}
            onClick={({ key }) => navigate(key)}
          />
          <div className="app-sider-foot">
            {account}
            <Button
              type="text"
              aria-label="折叠或展开导航"
              onClick={() => setCollapsed(!collapsed)}
              icon={collapsed ? <MenuUnfoldOutlined /> : <MenuFoldOutlined />}
            />
          </div>
        </Layout.Sider>
      )}
      <Layout.Content
        style={{
          minWidth: 0,
          marginLeft: mobile ? 0 : collapsed ? 72 : 210,
          padding: mobile ? '54px 0 72px' : 0,
        }}
      >
        {children}
      </Layout.Content>
      {mobile && (
        <nav className="mobile-nav">
          {items.map((i) => (
            <button
              key={i.key}
              className={pathname === i.key ? 'active' : ''}
              onClick={() => navigate(i.key)}
            >
              {i.icon}
              <span>{i.label}</span>
            </button>
          ))}
        </nav>
      )}
    </Layout>
  )
}
