import { message } from 'antd'
import { errorText } from '../api/client'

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

// 切换配置包（东篱 / 肥猫 / 自定义），失败时给出可读的原因
export async function switchPackage(store, id) {
  try {
    const result = await store.selectPackage(id)
    if (result === 'need-url') {
      message.info('还没有自定义配置，请在设置里输入配置地址。')
      window.dispatchEvent(new Event('playhub:open-settings'))
    }
    return result
  } catch (err) {
    message.error({ content: `配置加载失败：${errorText(err)}`, duration: 6 })
    return false
  }
}
