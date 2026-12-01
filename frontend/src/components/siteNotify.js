import { message } from 'antd'

// 单个站点测试完成后的提示：成功简短，失败说明原因和建议
export function notifyResult(site, result) {
  if (!result) return
  const name = site?.name || '站点'
  if (result.status === 'playable') {
    message.success(`「${name}」可以播放${result.title ? `：《${result.title}》已读到视频数据` : ''}`)
    return
  }
  const hint = result.hint ? ` ${result.hint}` : ''
  message.warning({ content: `「${name}」${result.reason || '暂时不可用'}${hint}`, duration: 5 })
}
