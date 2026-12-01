import React, { useEffect, useRef, useImperativeHandle, forwardRef } from 'react'
import Hls from 'hls.js'
import Plyr from 'plyr'
import 'plyr/dist/plyr.css'
import controlsIcon from '../../node_modules/plyr/dist/plyr.svg?url'
import { resolveMediaUrl } from '../utils/mediaUrl'

const PlyrPlayer = forwardRef(({ url, poster, onTimeUpdate, onError, onReady, style }, ref) => {
  const videoRef = useRef(null)
  const playerRef = useRef(null)
  const hlsRef = useRef(null)

  // Expose video element to parent
  useImperativeHandle(ref, () => ({
    getVideoElement: () => videoRef.current,
    seekTo: (time) => {
      const video = videoRef.current
      if (video && time > 0) {
        if (video.readyState >= 2 && video.duration > 0) {
          video.currentTime = Math.min(time, video.duration - 1)
        } else {
          const onCanPlay = () => {
            video.currentTime = Math.min(time, video.duration - 1 || time)
            video.removeEventListener('canplay', onCanPlay)
          }
          video.addEventListener('canplay', onCanPlay)
          setTimeout(() => {
            video.currentTime = time
            video.removeEventListener('canplay', onCanPlay)
          }, 3000)
        }
      }
    },
  }))

  useEffect(() => {
    if (!url || !videoRef.current) return
    const video = videoRef.current

    if (hlsRef.current) { hlsRef.current.destroy(); hlsRef.current = null }
    if (playerRef.current) { playerRef.current.destroy(); playerRef.current = null }

    let mediaUrl
    try {
      mediaUrl = resolveMediaUrl(url, window.location.href)
    } catch (error) {
      onError?.(error.message)
      return
    }
    const isHls = /\.m3u8(?:$|[?&#])/i.test(mediaUrl)
    let destroyed = false
    let errorCount = 0

    const handleError = (msg) => {
      if (!destroyed) {
        errorCount++
        if (errorCount <= 3) onError?.(msg || '播放出错')
      }
    }

    const initPlayer = () => {
      if (destroyed || playerRef.current) return
      try {
        playerRef.current = new Plyr(video, {
          iconUrl: controlsIcon,
          blankVideo: '',
          controls: ['play-large', 'play', 'progress', 'current-time', 'duration', 'mute', 'volume', 'settings', 'pip', 'fullscreen'],
          settings: ['speed'],
          speed: { selected: 1, options: [0.5, 0.75, 1, 1.25, 1.5, 2] },
          ratio: '16:9',
          tooltips: { controls: true, seek: true },
          keyboard: { focused: true, global: false },
        })
        onReady?.()
      } catch {}
    }

    // 把浏览器的媒体错误码翻译成用户看得懂的原因
    const onVideoError = () => {
      const code = video.error?.code
      if (code === 2) handleError('视频服务器连接失败，可能是链接已过期或服务器拒绝了请求。可以换一条线路试试。')
      else if (code === 3) handleError('这个视频的格式当前浏览器无法解码。可以换一条线路或换个浏览器试试。')
      else if (code === 4) handleError('浏览器无法播放这个地址：链接可能已失效、不是视频文件，或视频编码（如 H.265）当前浏览器不支持。可以换一条线路试试。')
      else handleError('视频加载失败。可以换一条线路试试。')
    }
    video.addEventListener('error', onVideoError)
    video.addEventListener('loadedmetadata', initPlayer)

    if (isHls && Hls.isSupported()) {
      const hls = new Hls({ enableWorker: true, lowLatencyMode: true, backBufferLength: 90 })
      hlsRef.current = hls
      hls.loadSource(mediaUrl)
      hls.attachMedia(video)
      hls.on(Hls.Events.MANIFEST_PARSED, () => { initPlayer(); video.play().catch(() => {}) })
      hls.on(Hls.Events.ERROR, (_, data) => {
        if (data.fatal) {
          if (data.type === Hls.ErrorTypes.NETWORK_ERROR) {
            hls.startLoad()
            setTimeout(() => {
              if (!destroyed && video.readyState < 2) {
                handleError('视频服务器无法连接，或不允许在网页里播放（跨域限制）。可以换一条线路或换一个站点试试。')
              }
            }, 8000)
          } else if (data.type === Hls.ErrorTypes.MEDIA_ERROR) {
            hls.recoverMediaError()
          } else {
            handleError('视频播放出错，可以换一条线路试试。')
          }
        }
      })
    } else {
      video.src = mediaUrl
    }

    const onTime = () => { if (video.currentTime > 0) onTimeUpdate?.(video.currentTime, video.duration || 0) }
    video.addEventListener('timeupdate', onTime)

    return () => {
      destroyed = true
      video.removeEventListener('timeupdate', onTime)
      video.removeEventListener('error', onVideoError)
      video.removeEventListener('loadedmetadata', initPlayer)
      if (playerRef.current) { playerRef.current.destroy(); playerRef.current = null }
      if (hlsRef.current) { hlsRef.current.destroy(); hlsRef.current = null }
    }
  }, [url])

  return (
    <div style={{ width: '100%', background: '#000', borderRadius: 12, overflow: 'hidden', ...style }}>
      <video ref={videoRef} poster={poster} style={{ width: '100%', display: 'block' }} playsInline />
    </div>
  )
})

PlyrPlayer.displayName = 'PlyrPlayer'

export default PlyrPlayer
