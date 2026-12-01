import client from './client'

const request = async (method, url, data, options) =>
  (await client({ method, url, data, silent: true, ...options })).data
const admin = '/api/admin'
const sources = `${admin}/sources`
const history = '/api/me/history'
const id = encodeURIComponent

export const status = () => request('get', '/api/auth/status')
export const authenticate = (setup, values) =>
  request('post', `/api/auth/${setup ? 'setup' : 'login'}`, values)
export const logout = () => request('post', '/api/auth/logout', {})
export const users = () => request('get', `${admin}/users`)
export const addUser = (data) => request('post', `${admin}/users`, data)
export const changeUser = (userId, data) => request('patch', `${admin}/users/${id(userId)}`, data)
export const current = () => request('get', '/api/catalog/current')
export const listSources = () => request('get', sources)
export const validateSource = (data) => request('post', `${sources}/validate`, data)
export const saveSource = (sourceId, data) =>
  sourceId ? request('put', `${sources}/${id(sourceId)}`, data) : request('post', sources, data)
export const activate = (sourceId) => request('post', `${sources}/${id(sourceId)}/activate`, {})
export const removeSource = (sourceId) => request('delete', `${sources}/${id(sourceId)}`)
export const inspectSites = (sourceId) => request('get', `${sources}/${id(sourceId)}/sites`)
export const probe = (sourceId, key, keywords) =>
  request('post', `${sources}/${id(sourceId)}/probe`, { key, keywords }, { timeout: 120000 })
export const settings = () => request('get', `${admin}/settings`)
export const saveSettings = (patch) => request('put', `${admin}/settings`, patch)
export const testAi = () => request('post', `${admin}/settings/test-ai`, {})
export const aiChat = (prompt) =>
  request('post', '/api/ai/chat', { messages: [{ role: 'user', content: prompt }] })
export const backup = () => request('get', `${admin}/settings/backup`)
export const restore = (data) => request('post', `${admin}/settings/restore`, data)
export const personal = () => request('get', history)
export const watch = (entry) => request('put', `${history}/watch`, entry)
export const clearWatch = () => request('delete', `${history}/watch`)
export const recordSearch = (keyword) => request('post', `${history}/search`, { keyword })
export const clearSearch = () => request('delete', `${history}/search`)
