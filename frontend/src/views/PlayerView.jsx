import React, { useCallback, useEffect, useRef, useState } from 'react'
import { Button, Typography } from 'antd'
import { ArrowLeftOutlined, InfoCircleOutlined } from '@ant-design/icons'
import { motion } from 'framer-motion'
import { useLocation, useNavigate, useSearchParams } from 'react-router-dom'
import { detailLink } from '../utils/platform'
import PlyrPlayer from '../components/PlyrPlayer'
import { useStore } from '../stores/useStore'

const { Text } = Typography

const pageVariants = {
  initial: { opacity: 0 },
  animate: { opacity: 1, transition: { duration: 0.3 } },
  exit: { opacity: 0, transition: { duration: 0.2 } },
}

export default function PlayerView() {
  const navigate = useNavigate()
  const [params] = useSearchParams()
  const {state} = useLocation()
  const updateHistoryTime = useStore(s => s.updateHistoryTime)
  const packageId = params.get('sourceId') || ''
  const player = useRef(null)
  const lastTime = useRef(0)
  // Resolve this route only against the authenticated account's own history.
  // Freeze the selected episode while playing so periodic progress saves never reset the player.
  const ownEntry = useStore(s => s.history.find(h => h.packageId === packageId && h.sourceUid === params.get('source') && String(h.vodId) === params.get('vod')))
  const [entry, setEntry] = useState(ownEntry || null)
  useEffect(() => { if (!entry && ownEntry) setEntry(ownEntry) }, [ownEntry,entry])
  const videoUrl = entry?.url || ''
  const title = entry?.title || ''
  const episode = entry?.episodeName || ''
  const source = params.get('source') || ''
  const vod = params.get('vod') || ''
  const isGroup = Boolean(state?.video?.isGroup)
  const seekTime = Number(entry?.currentTime || 0)

  const [speedBoost, setSpeedBoost] = useState(false)
  const [playerKey, setPlayerKey] = useState(0)
  const [playError, setPlayError] = useState('')
  const longPressTimer = useRef(null)
  useEffect(() => {
    const video = player.current?.getVideoElement()
    if (!video) return
    let seeked = !seekTime
    const restore = () => {
      if (!seeked && video.readyState >= 1 && Number.isFinite(video.duration)) {
        seeked = true
        video.currentTime = Math.min(seekTime, Math.max(0,video.duration - 0.1))
      }
    }
    const save = () => {
      const time = video.currentTime || lastTime.current
      if (seeked && time > 0) updateHistoryTime(packageId, source, vod, episode, time)
    }
    const hidden = () => { if (document.visibilityState === 'hidden') save() }
    const tick = setInterval(save, 5000)
    restore()
    video.addEventListener('loadedmetadata', restore)
    video.addEventListener('durationchange', restore)
    video.addEventListener('pause', save)
    video.addEventListener('seeked', save)
    window.addEventListener('pagehide', save)
    document.addEventListener('visibilitychange', hidden)
    return () => {
      clearInterval(tick);save()
      video.removeEventListener('loadedmetadata', restore)
      video.removeEventListener('durationchange', restore)
      video.removeEventListener('pause', save)
      video.removeEventListener('seeked', save)
      window.removeEventListener('pagehide', save)
      document.removeEventListener('visibilitychange', hidden)
    }
  }, [packageId, source, vod, episode, seekTime, playerKey, updateHistoryTime])

  const handleBack = useCallback(() => {
    if (source && vod) navigate(detailLink(packageId,source,vod,isGroup), {state})
    else navigate('/')
  }, [packageId, source, vod, isGroup, navigate, state])

  // Keyboard shortcuts
  useEffect(() => {
    const handleKeyDown = (e) => {
      if (e.code === 'Space') {
        e.preventDefault()
        const video = document.querySelector('video')
        if (video) {
          if (video.paused) video.play()
          else video.pause()
        }
      }
    }
    window.addEventListener('keydown', handleKeyDown)
    return () => window.removeEventListener('keydown', handleKeyDown)
  }, [])

  // Long press for speed boost
  const handleMouseDown = useCallback(() => {
    longPressTimer.current = setTimeout(() => {
      const video = document.querySelector('video')
      if (video) {
        video.playbackRate = 3
        setSpeedBoost(true)
      }
    }, 500)
  }, [])

  const handleMouseUp = useCallback(() => {
    if (longPressTimer.current) {
      clearTimeout(longPressTimer.current)
      longPressTimer.current = null
    }
    if (speedBoost) {
      const video = document.querySelector('video')
      if (video) video.playbackRate = 1
      setSpeedBoost(false)
    }
  }, [speedBoost])

  useEffect(() => {
    return () => {
      if (longPressTimer.current) clearTimeout(longPressTimer.current)
    }
  }, [])

  return (
    <motion.div
      variants={pageVariants}
      initial="initial"
      animate="animate"
      exit="exit"
      style={{ background: '#000', height: '100vh', display: 'flex', flexDirection: 'column', overflow: 'hidden' }}
    >
      <div style={{ padding: '12px 16px', display: 'flex', alignItems: 'center', gap: 12, background: 'rgba(0,0,0,0.8)', flexShrink: 0 }}>
        <Button type="text" icon={<ArrowLeftOutlined />} onClick={handleBack} style={{ color: '#fff' }} />
        <div style={{ flex: 1 }}>
          <Text style={{ color: '#fff', fontSize: 15, fontWeight: 500 }}>{title}</Text>
          {episode && <Text style={{ color: 'rgba(255,255,255,0.7)', fontSize: 13, marginLeft: 8 }}>{episode}</Text>}
        </div>
        {source && vod && (
          <Button type="text" icon={<InfoCircleOutlined />} onClick={handleBack} style={{ color: 'rgba(255,255,255,0.7)' }}>
            详情
          </Button>
        )}
      </div>

      <div
        style={{ flex: 1, display: 'flex', alignItems: 'center', justifyContent: 'center', padding: 16, overflow: 'hidden' }}
        onMouseDown={handleMouseDown}
        onMouseUp={handleMouseUp}
        onMouseLeave={handleMouseUp}
        onTouchStart={handleMouseDown}
        onTouchEnd={handleMouseUp}
      >
        {videoUrl ? (
          <div style={{ position: 'relative', width: '100%', maxWidth: 1200 }}>
            <PlyrPlayer
              key={playerKey}
              ref={player}
              onTimeUpdate={time => {lastTime.current=time}}
              url={videoUrl}
              onError={setPlayError}
              onReady={() => setPlayError('')}
              style={{ borderRadius: 12, overflow: 'hidden' }}
            />
            {playError && (
              <div className="play-error">
                <div style={{ fontWeight: 600, marginBottom: 4 }}>这条线路暂时播放不了</div>
                <div style={{ opacity: 0.85, marginBottom: 12 }}>{playError}</div>
                <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
                  <Button size="small" onClick={() => { setPlayError(''); setPlayerKey((k) => k + 1) }}>重试</Button>
                  {source && vod && <Button size="small" type="primary" onClick={handleBack}>回到选集，换一条线路</Button>}
                </div>
              </div>
            )}
            {speedBoost && (
              <div style={{
                position: 'absolute',
                top: 16,
                right: 16,
                background: 'rgba(255, 77, 79, 0.9)',
                color: '#fff',
                padding: '6px 16px',
                borderRadius: 8,
                fontSize: 14,
                fontWeight: 600,
                zIndex: 10,
              }}>
                3x 倍速
              </div>
            )}
          </div>
        ) : (
          <Text style={{ color: '#fff' }}>无可用播放地址</Text>
        )}
      </div>

      <div style={{ padding: '8px 16px', background: 'rgba(0,0,0,0.6)', textAlign: 'center', flexShrink: 0 }}>
        <Text style={{ color: 'rgba(255,255,255,0.5)', fontSize: 12 }}>
          长按屏幕加速播放 · 空格键暂停/播放
        </Text>
      </div>
    </motion.div>
  )
}
