// Spider runtimes can return a container-loopback URL for PlayHub's own proxy.
// Carry its query unchanged and let the browser supply the public host and scheme.
export function resolveMediaUrl(raw, page) {
  let url
  try { url = new URL(raw, page) } catch { throw new Error('播放地址格式无效，请换一条线路。') }
  if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password) {
    throw new Error('这条线路未提供可在浏览器播放的 HTTP(S) 地址。')
  }
  const loopback = ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname)
  if (loopback && url.pathname === '/proxy') {
    return new URL(url.pathname + url.search, page).href
  }
  if (new URL(page).protocol === 'https:' && url.protocol === 'http:') {
    throw new Error('当前页面使用 HTTPS，这条线路只提供 HTTP。请换用 HTTPS 播放线路。')
  }
  if (loopback && url.origin !== new URL(page).origin) {
    throw new Error('片源返回了设备本机地址，无法从当前设备访问。请换一条线路。')
  }
  return url.href
}
