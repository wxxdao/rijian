import { randomUUID } from 'node:crypto'
import { HttpError } from './state.js'

const authority = 'https://login.microsoftonline.com/common/oauth2/v2.0/'
const scope = 'offline_access https://outlook.office.com/IMAP.AccessAsUser.All https://outlook.office.com/SMTP.Send'
export const microsoftClientId = value => typeof value === 'string' &&
  /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i.test(value)

export function createMicrosoftMail(request = fetch, now = Date.now) {
  let challenge
  let polling

  async function exchange(path, params) {
    try {
      const response = await request(authority + path, { method: 'POST', body: new URLSearchParams(params),
        redirect: 'error', signal: AbortSignal.timeout(12_000) })
      return await response.json()
    } catch {
      throw new HttpError(502, '暂时无法连接微软登录服务')
    }
  }

  async function start(clientId, from) {
    const id = randomUUID()
    const pending = { id, clientId, from }
    challenge = pending
    const result = await exchange('devicecode', { client_id: clientId, scope })
    if (challenge !== pending) throw new HttpError(409, '请使用最新的微软授权请求')
    if (typeof result.device_code !== 'string' || typeof result.user_code !== 'string' ||
        !Number.isFinite(result.expires_in) || result.expires_in <= 0) {
      challenge = undefined
      throw new HttpError(400, '微软未开始授权，请核对应用客户端 ID、账号类型和公用客户端流设置')
    }
    const interval = Math.max(5, Number(result.interval) || 5)
    Object.assign(pending, { deviceCode: result.device_code, expires: now() + result.expires_in * 1000,
      interval, next: now() + interval * 1000 })
    return { id, code: result.user_code, interval }
  }

  async function poll(id) {
    const pending = challenge
    if (pending?.id !== id || !pending.deviceCode || now() >= pending.expires) {
      throw new HttpError(400, '这次微软授权已过期，请重新开始')
    }
    if (now() < pending.next) return { interval: pending.interval }
    if (polling === pending) return { interval: pending.interval }
    polling = pending
    try {
      const result = await exchange('token', { client_id: pending.clientId,
        grant_type: 'urn:ietf:params:oauth:grant-type:device_code', device_code: pending.deviceCode })
      if (challenge !== pending) throw new HttpError(409, '请使用最新的微软授权请求')
      if (['authorization_pending', 'slow_down'].includes(result.error)) {
        if (result.error === 'slow_down') pending.interval += 5
        pending.next = now() + pending.interval * 1000
        return { interval: pending.interval }
      }
      challenge = undefined
      if (!result.refresh_token || !result.access_token) {
        throw new HttpError(400, '微软授权未完成，请重新登录并允许收发邮件权限')
      }
      return { clientId: pending.clientId, from: pending.from, ...tokens(result) }
    } finally { if (polling === pending) polling = undefined }
  }

  function tokens(result) {
    return { accessToken: result.access_token, refreshToken: result.refresh_token,
      expires: now() + (Number(result.expires_in) || 3600) * 1000 }
  }

  async function refresh(clientId, refreshToken) {
    const result = await exchange('token', { client_id: clientId, scope,
      grant_type: 'refresh_token', refresh_token: refreshToken })
    if (typeof result.access_token !== 'string' || !result.access_token) {
      throw new HttpError(502, '微软授权已失效或无法续期，请在案头重新连接 Outlook')
    }
    return tokens(result)
  }

  function cancel(id) {
    if (challenge?.id === id) challenge = undefined
    return { cancelled: true }
  }

  return { start, poll, refresh, cancel }
}
