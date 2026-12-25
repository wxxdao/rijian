import { spawn } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { mkdir, mkdtemp, open, rename, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { dateKey, HttpError, record, validSharedPrompt } from './state.js'
import { createMicrosoftMail, microsoftClientId } from './microsoft-mail.js'

export const inboxHosts = new Map([
  ['smtp.qq.com', 'imap.qq.com'],
  ['smtp.163.com', 'imap.163.com'],
  ['smtp.126.com', 'imap.126.com'],
  ['smtp.gmail.com', 'imap.gmail.com']
])

export const address = value => typeof value === 'string' && value.length <= 254 &&
  /^[a-z0-9.!#$%&'*+/=?^_`{|}~-]+@[a-z0-9](?:[a-z0-9.-]*[a-z0-9])?\.[a-z]{2,63}$/i.test(value)

const validHost = value => typeof value === 'string' && /^[a-z0-9](?:[a-z0-9.-]{0,251}[a-z0-9])?$/i.test(value)
const validPort = value => Number.isInteger(value) && value >= 1 && value <= 65535
const validSecurity = value => ['tls', 'starttls'].includes(value)
const validUser = value => typeof value === 'string' && value.length > 0 && value.length <= 512 && !/[:\r\n\0]/.test(value)
const validPassword = value => typeof value === 'string' && value.length > 0 && value.length <= 1024 && !/[\r\n\0]/.test(value)
const outlookSmtp = 'smtp-mail.outlook.com'
const outlookImap = 'outlook.office365.com'

function parseImap(value) {
  if (!record(value) || !validHost(value.host) || !validPort(value.port) || !validSecurity(value.security) ||
      !validUser(value.username) || typeof value.reuseSmtpPassword !== 'boolean' ||
      !value.reuseSmtpPassword && !validPassword(value.password)) return null
  const { host, port, security, username, reuseSmtpPassword } = value
  return { host: host.toLowerCase(), port, security, username, reuseSmtpPassword,
    password: reuseSmtpPassword ? undefined : value.password }
}

function encodedSubject(text) {
  const words = []
  let current = ''
  for (const symbol of text) {
    if (Buffer.byteLength(current + symbol) > 42) {
      words.push(current)
      current = ''
    }
    current += symbol
  }
  if (current) words.push(current)
  return words.map(word => '=?UTF-8?B?' + Buffer.from(word).toString('base64') + '?=').join('\r\n ')
}

function message(from, to, subject, body, collab, invitation) {
  const domain = from.slice(from.lastIndexOf('@') + 1)
  const messageId = '<' + randomUUID() + '@' + domain + '>'
  const invitationCode = invitation && Buffer.from(JSON.stringify(invitation)).toString('base64url')
  const withCode = invitationCode ? body + '\n\nDaily-Book-Invite/1: ' + invitationCode : body
  const content = Buffer.from(withCode.replace(/\r\n|\r|\n/g, '\r\n')).toString('base64').match(/.{1,76}/g).join('\r\n')
  return {
    messageId,
    data: [
      'From: <' + from + '>', 'To: <' + to + '>', 'Subject: ' + encodedSubject(subject),
      'Date: ' + new Date().toUTCString().replace('GMT', '+0000'), 'Message-ID: ' + messageId,
      ...(collab ? ['X-Daily-Book: 1', 'X-Daily-Book-Date: ' + collab.date,
        'X-Daily-Book-Notebook: ' + Buffer.from(collab.notebook).toString('base64url'),
        ...(collab.prompt ? ['X-Daily-Book-Prompt: ' +
          Buffer.from(JSON.stringify(collab.prompt)).toString('base64url').match(/.{1,56}/g).join('\r\n ')] : []),
        ...(collab.bookId ? ['X-Daily-Book-Book: ' + collab.bookId] : [])] : []),
      ...(invitationCode ? ['X-Daily-Book: 1', 'X-Daily-Book-Invitation: ' +
        invitationCode.match(/.{1,64}/g).join('\r\n ')] : []),
      'MIME-Version: 1.0', 'Content-Type: text/plain; charset=UTF-8',
      'Content-Transfer-Encoding: base64', '', content, ''
    ].join('\r\n')
  }
}

function parseConfig(input, allowLoopback) {
  if (!record(input)) return null
  const { host, port, security, from, username, password, inboxEnabled, microsoft } = input
  const local = allowLoopback && security === 'loopback-test' && host === '127.0.0.1'
  if (!validHost(host) || !validPort(port) || !address(from) || !local && !validSecurity(security) ||
      inboxEnabled !== undefined && typeof inboxEnabled !== 'boolean') return null
  if (microsoft !== undefined) {
    if (!record(microsoft) || !microsoftClientId(microsoft.clientId) || typeof microsoft.refreshToken !== 'string' ||
        !microsoft.refreshToken || microsoft.refreshToken.length > 12_000 || host !== outlookSmtp ||
        port !== 587 || security !== 'starttls' || from !== username || input.imap !== undefined) return null
    return { host, port, security, from, username, inboxEnabled, microsoft }
  }
  const imap = input.imap === undefined ? undefined : parseImap(input.imap)
  if (imap === null || inboxEnabled && !imap && (!inboxHosts.has(host.toLowerCase()) || from !== username) ||
      !local && (!validUser(username) || !validPassword(password))) return null
  return { host, port, security, from, username, password, local, inboxEnabled, imap }
}

function publicConfig({ host, port, security, from, username, inboxEnabled, imap, microsoft }) {
  if (imap) {
    const { password, ...settings } = imap
    imap = { ...settings, hasPassword: Boolean(password) }
  }
  return { host, port, security, from, username, inboxEnabled, imap, microsoftClientId: microsoft?.clientId }
}

async function loadConfig(file, allowLoopback) {
  let handle
  try { handle = await open(file, 'r') }
  catch (error) { if (error.code === 'ENOENT') return null; throw error }
  try {
    const stat = await handle.stat()
    if (!stat.isFile() || stat.size > 16_384 || (process.platform !== 'win32' && (stat.mode & 0o077) !== 0)) {
      throw new HttpError(503, 'SMTP 配置必须是权限为 600 的本地文件')
    }
    const config = parseConfig(JSON.parse(await handle.readFile('utf8')), allowLoopback)
    if (!config) throw new Error('invalid config')
    return config
  } catch (error) {
    if (error instanceof HttpError) throw error
    throw new HttpError(503, 'SMTP 配置格式错误，请核对本机发信设置')
  } finally { await handle.close() }
}

function sendFile(config, to, path, curlCommand) {
  const protocol = config.security === 'tls' ? 'smtps' : 'smtp'
  const args = ['--disable', '--silent', '--proxy', '', '--connect-timeout', '10', '--max-time', '40',
    '--write-out', '%{response_code}',
    '--url', protocol + '://' + config.host + ':' + config.port]
  if (path) args.push('--mail-from', config.from, '--mail-rcpt', to, '--upload-file', path)
  else args.push('--request', 'NOOP')
  if (!config.local) args.push('--ssl-reqd', '--tlsv1.2', '--config', '-')
  // QQ advertises other SASL mechanisms, but its server accepts this account via LOGIN.
  const accessToken = config.accessToken
  if (accessToken) args.push('--login-options', 'AUTH=XOAUTH2')
  else if (config.host.toLowerCase() === 'smtp.qq.com') args.push('--login-options', 'AUTH=LOGIN')
  const credentials = config.local ? '' : 'user = ' + JSON.stringify(config.username + ':' + (config.password ?? '')) + '\n' +
    (accessToken ? 'oauth2-bearer = ' + JSON.stringify(accessToken) + '\n' : '')

  return new Promise((resolve, reject) => {
    const process = spawn(curlCommand, args, { stdio: ['pipe', 'pipe', 'ignore'] })
    let response = ''
    process.stdout.setEncoding('ascii').on('data', chunk => { response += chunk })
    process.once('error', () => reject(new HttpError(503, '本机 SMTP 发送组件无法启动')))
    process.once('close', code => {
      if (code === 0) resolve()
      else if (code === 67 || Number(response) === 535) reject(new HttpError(502, accessToken
        ? 'Outlook SMTP 登录失败，请检查微软账号和邮箱授权' : 'SMTP 登录失败，请检查邮箱账号或应用授权码'))
      else if (Number(response) >= 400) reject(new HttpError(502, 'SMTP 拒绝邮件，请核对发信账号和收件邮箱'))
      else if (code === 28 || code === null || code === 55 || code === 56) {
        reject(new HttpError(504, 'SMTP 连接中断，发送结果未确认。请先核对收件情况，再决定是否重试'))
      } else reject(new HttpError(502, 'SMTP 未确认接收邮件，请检查发信设置和收件邮箱'))
    })
    process.stdin.on('error', () => {})
    process.stdin.end(credentials)
  })
}

export function createMail({ directory, configFile = join(directory, 'smtp.json'), allowLoopback = false,
  curlCommand = process.platform === 'darwin' ? '/usr/bin/curl' : 'curl', microsoftAuth = createMicrosoftMail(),
  outlookClientId = process.env.DAILY_BOOK_MICROSOFT_CLIENT_ID }) {
  let configWrites = Promise.resolve()
  let cachedAccess
  let pendingRefresh

  function serialize(change) {
    const write = configWrites.then(change)
    configWrites = write.catch(() => {})
    return write
  }

  async function writeConfig(config) {
    const { local, ...stored } = config
    await mkdir(dirname(configFile), { recursive: true, mode: 0o700 })
    const temporary = configFile + '.' + randomUUID() + '.tmp'
    try {
      await writeFile(temporary, JSON.stringify(stored) + '\n', { flag: 'wx', mode: 0o600, flush: true })
      await rename(temporary, configFile)
    } finally { await rm(temporary, { force: true }).catch(() => {}) }
    return { settings: publicConfig(config) }
  }

  async function settings() {
    try {
      const config = await loadConfig(configFile, allowLoopback)
      return { settings: config && publicConfig(config), outlookClientId: microsoftClientId(outlookClientId) ? outlookClientId : undefined }
    } catch (error) {
      return { settings: null, message: error instanceof HttpError ? error.message : '无法读取本机 SMTP 配置' }
    }
  }

  function saveSettings(input) {
    return serialize(async () => {
      if (!record(input)) throw new HttpError(400, '请填写发件邮箱设置')
      const candidate = { ...input, host: typeof input.host === 'string' ? input.host.trim().toLowerCase() : input.host }
      const previous = await loadConfig(configFile, allowLoopback).catch(error => {
        if (!candidate.password && !candidate.microsoftClientId) throw error
        return null
      })
      const sameSmtp = previous && ['host', 'port', 'security', 'from', 'username'].every(key => previous[key] === candidate[key])
      delete candidate.microsoft
      if (candidate.microsoftClientId) {
        if (!sameSmtp || previous.microsoft?.clientId !== candidate.microsoftClientId) {
          throw new HttpError(400, '请先连接 Outlook')
        }
        candidate.microsoft = previous.microsoft
        delete candidate.imap
      }
      if (candidate.password === undefined || candidate.password === '') {
        if (!candidate.microsoft && (!sameSmtp || !previous.password)) {
          throw new HttpError(400, '首次配置或修改发信账号时，请填写 SMTP 授权码')
        }
        candidate.password = candidate.microsoft ? undefined : previous.password
      }
      if (record(candidate.imap)) {
        const imap = { ...candidate.imap, host: typeof candidate.imap.host === 'string' ? candidate.imap.host.trim().toLowerCase() : '' }
        const old = previous?.imap
        if (!imap.reuseSmtpPassword && !imap.password && sameSmtp && old &&
            ['host', 'port', 'security', 'username'].every(key => old[key] === imap[key])) imap.password = old.password
        if (!parseImap(imap)) throw new HttpError(400, '请核对 IMAP 服务器、端口、登录账号和授权码')
        candidate.imap = imap
      }
      const config = parseConfig(candidate, false)
      if (!config) throw new HttpError(400, '请核对服务器地址、端口、发件人、登录账号及授权码')
      return writeConfig(config)
    })
  }

  async function microsoft(input) {
    const clientId = input?.clientId || outlookClientId
    if (input?.action === 'start' && address(input.from) && microsoftClientId(clientId)) {
      return microsoftAuth.start(clientId, input.from)
    }
    if (input?.action === 'cancel' && typeof input.id === 'string') return microsoftAuth.cancel(input.id)
    if (input?.action !== 'poll' || typeof input.id !== 'string') throw new HttpError(400, '请填写 Outlook 邮箱和应用客户端 ID')
    const result = await microsoftAuth.poll(input.id)
    if (!result.refreshToken) return { interval: result.interval }
    const { from, clientId: authorizedClient, refreshToken, accessToken, expires } = result
    return serialize(async () => {
      const config = parseConfig({ host: outlookSmtp, port: 587, security: 'starttls',
        from, username: from, inboxEnabled: true, microsoft: { clientId: authorizedClient, refreshToken } }, false)
      if (!config) throw new HttpError(400, 'Outlook 授权信息格式不正确')
      const report = await writeConfig(config)
      cachedAccess = { refreshToken, clientId: authorizedClient, accessToken, expires }
      return report
    })
  }

  async function attachAccess(config) {
    if (!config.microsoft) return config
    const { clientId, refreshToken } = config.microsoft
    if (cachedAccess?.clientId === clientId && cachedAccess.refreshToken === refreshToken &&
        cachedAccess.expires > Date.now() + 60_000) return { ...config, accessToken: cachedAccess.accessToken }
    if (pendingRefresh?.clientId !== clientId || pendingRefresh.refreshToken !== refreshToken) {
      const entry = { clientId, refreshToken }
      entry.promise = serialize(async () => {
        const current = await loadConfig(configFile, allowLoopback)
        if (current?.microsoft?.refreshToken !== refreshToken || current.microsoft.clientId !== clientId) {
          throw new HttpError(409, '共写邮箱设置已经更换，请重试')
        }
        const token = await microsoftAuth.refresh(clientId, refreshToken)
        const nextRefresh = token.refreshToken || refreshToken
        if (nextRefresh !== refreshToken) await writeConfig({
          ...current, microsoft: { clientId, refreshToken: nextRefresh }
        })
        cachedAccess = { ...token, clientId, refreshToken: nextRefresh }
        return token.accessToken
      }).finally(() => { if (pendingRefresh === entry) pendingRefresh = undefined })
      pendingRefresh = entry
    }
    return { ...config, accessToken: await pendingRefresh.promise }
  }

  async function status() {
    try {
      const config = await loadConfig(configFile, allowLoopback)
      return config ? { ready: true } : { ready: false, message: '请先在「案头 → 发件邮箱」配置 SMTP' }
    } catch (error) {
      return { ready: false, message: error instanceof HttpError ? error.message : '无法读取本机 SMTP 配置' }
    }
  }

  async function send(input, { invitation, expectedFrom } = {}) {
    if (!record(input) || !address(input.to) || typeof input.subject !== 'string' || !input.subject.trim() ||
        input.subject.length > 240 || /[\x00-\x1f\x7f]/.test(input.subject) ||
        typeof input.body !== 'string' || !input.body.trim() || Buffer.byteLength(input.body) > 256 * 1024) {
      throw new HttpError(400, '请检查单个收件邮箱、邮件主题和正文。正文上限为 256 KB')
    }
    const config = await loadConfig(configFile, allowLoopback)
    if (!config) throw new HttpError(503, '请先在「案头 → 发件邮箱」配置 SMTP')
    if (expectedFrom && config.from.toLowerCase() !== expectedFrom) {
      throw new HttpError(409, '共写邮箱已更换，请刷新后重试')
    }
    const collab = input.collab
    if (collab !== undefined && (!record(collab) || !dateKey(collab.date) ||
        typeof collab.notebook !== 'string' || Buffer.byteLength(collab.notebook) > 400 ||
        collab.bookId !== undefined && !/^invite:[a-f0-9-]{36}$/.test(collab.bookId))) {
      throw new HttpError(400, '共写邮件缺少有效的日期或共写本名称')
    }
    if (collab?.prompt !== undefined && !validSharedPrompt(collab.prompt)) {
      throw new HttpError(400, '共写题引格式无效或超过 2048 字')
    }
    const { data, messageId } = message(config.from, input.to, input.subject.trim(), input.body, collab, invitation)
    const temporary = await mkdtemp(join(tmpdir(), 'daily-book-send-'))
    const path = join(temporary, 'message.eml')
    try {
      await writeFile(path, data, { mode: 0o600, flag: 'wx' })
      await sendFile(await attachAccess(config), input.to, path, curlCommand)
    } finally {
      await rm(temporary, { recursive: true, force: true }).catch(() => {})
    }
    return { accepted: true, messageId }
  }

  async function inboxAccount({ authenticate = false, allowDisabled = false } = {}) {
    const config = await loadConfig(configFile, allowLoopback)
    if (!config || !config.inboxEnabled && !allowDisabled) return null
    const { from, username, password, imap, microsoft } = config
    if (microsoft) return { from, username, host: outlookImap, port: 993, security: 'tls',
      accessToken: authenticate ? (await attachAccess(config)).accessToken : undefined }
    if (imap) return { from, host: imap.host, port: imap.port, security: imap.security, username: imap.username,
      password: imap.reuseSmtpPassword ? password : imap.password }
    const host = inboxHosts.get(config.host.toLowerCase())
    return host && username === from ? { from, username, password, host, port: 993, security: 'tls' } : null
  }

  async function checkSmtp() {
    const config = await loadConfig(configFile, allowLoopback)
    if (!config) throw new HttpError(400, '请先保存发信设置')
    await sendFile(await attachAccess(config), undefined, undefined, curlCommand)
  }

  return { status, settings, saveSettings, send, inboxAccount, microsoft, checkSmtp }
}
