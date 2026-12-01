import React, { useEffect, useState } from 'react'
import { HashRouter, Routes, Route, Navigate, useNavigate, useLocation } from 'react-router-dom'
import { Result, Button, Spin, message } from 'antd'
import * as platform from './api/platform'
import { bindAccount } from './api/client'
import { useStore } from './stores/useStore'
import AppLayout from './components/AppLayout'
import AuthView from './views/AuthView'
import HomeView from './views/HomeView'
import DetailView from './views/DetailView'
import PlayerView from './views/PlayerView'
import HistoryView from './views/HistoryView'
import LiveView from './views/LiveView'
import SitesView from './views/SitesView'
import SettingsView from './views/SettingsView'
import UsersView from './views/UsersView'

const sessionEvent = 'playhub:account-changed'
function notifyTabs() {
  try {
    localStorage.setItem(sessionEvent, `${Date.now()}:${Math.random()}`)
  } catch {}
}
function GuestRedirect({ to }) {
  const location = useLocation()
  return <Navigate replace to={to} state={{ requested: location.pathname + location.search }} />
}
function Application() {
  const navigate = useNavigate()
  const [auth, setAuth] = useState(null)
  const [error, setError] = useState('')
  useEffect(() => {
    let live = true
    platform
      .status()
      .then((data) => {
        if (!live) return
        bindAccount(data.user)
        setAuth(data)
      })
      .catch((err) => {
        if (live) setError(err.message)
      })
    const reset = () => {
      window.location.hash = '/login'
      window.location.reload()
    }
    const sync = (e) => {
      if (e.key === sessionEvent) reset()
    }
    window.addEventListener('playhub:session-ended', reset)
    window.addEventListener('storage', sync)
    return () => {
      live = false
      window.removeEventListener('playhub:session-ended', reset)
      window.removeEventListener('storage', sync)
    }
  }, [])
  if (error)
    return (
      <Result
        status="warning"
        title="无法读取登录状态"
        subTitle={error}
        extra={<Button onClick={() => window.location.reload()}>重试</Button>}
      />
    )
  if (!auth)
    return (
      <div className="auth-shell">
        <Spin tip="正在连接服务…" size="large">
          <div style={{ padding: 40 }} />
        </Spin>
      </div>
    )
  const setup = !auth.initialized
  if (!auth.user) {
    const path = setup ? '/setup' : '/login'
    return (
      <Routes>
        <Route
          path={path}
          element={
            <AuthView
              setup={setup}
              onSuccess={(data, target) => {
                bindAccount(data.user)
                notifyTabs()
                setAuth(data)
                navigate(setup ? '/settings' : target || '/', { replace: true })
              }}
            />
          }
        />
        <Route path="*" element={<GuestRedirect to={path} />} />
      </Routes>
    )
  }
  const admin = auth.user.role === 'admin'
  const denied = (
    <Result
      status="403"
      title="此页面仅对管理员开放"
      extra={<Button onClick={() => navigate('/')}>返回搜索</Button>}
    />
  )
  const signOut = async () => {
    try {
      await useStore.getState().flushWrites()
      await platform.logout()
      notifyTabs()
      window.location.hash = '/login'
      window.location.reload()
    } catch (err) {
      message.error(err.message)
    }
  }
  return (
    <AppLayout user={auth.user} onLogout={signOut}>
      <Routes>
        <Route path="/" element={<HomeView />} />
        <Route path="/detail" element={<DetailView />} />
        <Route path="/player" element={<PlayerView />} />
        <Route path="/history" element={<HistoryView />} />
        <Route path="/sites" element={admin ? <SitesView /> : denied} />
        <Route path="/settings" element={admin ? <SettingsView /> : denied} />
        <Route path="/users" element={admin ? <UsersView /> : denied} />
        <Route path="/live" element={admin ? <LiveView /> : denied} />
        <Route path="*" element={<Navigate replace to="/" />} />
      </Routes>
    </AppLayout>
  )
}
export default function App() {
  return (
    <HashRouter>
      <Application />
    </HashRouter>
  )
}
