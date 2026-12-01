import test from 'node:test'
import assert from 'node:assert/strict'
import { resolveMediaUrl } from '../src/utils/mediaUrl.js'

const publicPage = 'https://video.example.org/#/player'
test('a spider proxy URL follows the public origin without changing its token', () => {
  assert.equal(resolveMediaUrl('http://127.0.0.1:18080/proxy?token=x%2By', publicPage), 'https://video.example.org/proxy?token=x%2By')
})
test('remote HTTPS sources remain direct', () => {
  const media = 'https://cdn.example.org/show.m3u8?token=xyz'
  assert.equal(resolveMediaUrl(media, publicPage), media)
})
test('incompatible streams give a useful error before attempting playback', () => {
  assert.throws(() => resolveMediaUrl('http://cdn.example.org/show.mp4', publicPage), /HTTPS/)
  assert.throws(() => resolveMediaUrl('rtsp://nas.example.org/stream', publicPage), /HTTP/)
})
