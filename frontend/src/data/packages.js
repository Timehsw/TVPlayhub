// 内置配置包。肥猫的原地址含中文域名，这里直接用转码后的地址，避免部分环境解析失败。
export const BUILTIN_PACKAGES = [
  {
    id: 'dongli',
    name: '东篱',
    url: 'https://16151.kstore.space',
    aliases: [],
    note: '东篱配置包',
  },
  {
    id: 'feimao',
    name: '肥猫',
    url: 'http://xn--z7x900a.net/tv',
    aliases: ['http://肥猫.net/tv'],
    note: '肥猫配置包（原地址 http://肥猫.net/tv）',
  },
]

export const CUSTOM_PACKAGE_ID = 'custom'
export const DEFAULT_PACKAGE_ID = 'dongli'

function normalize(url) {
  return String(url || '').trim().replace(/\/+$/, '').toLowerCase()
}

export function packageForUrl(url) {
  const target = normalize(url)
  if (!target) return null
  return BUILTIN_PACKAGES.find((p) => normalize(p.url) === target || p.aliases.some((a) => normalize(a) === target)) || null
}

export function packageById(id) {
  return BUILTIN_PACKAGES.find((p) => p.id === id) || null
}

export function packageName(id) {
  if (id === CUSTOM_PACKAGE_ID) return '自定义'
  return packageById(id)?.name || id
}
