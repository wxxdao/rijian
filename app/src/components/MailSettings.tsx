import { useEffect, useState, type FormEvent } from 'react'
import { dshAdapter, type ImapSettings, type MailSettings as Config } from '../services/dshAdapter'
import { store } from '../data/store'

const defaults: Config = { from: '', host: '', port: 465, security: 'tls', username: '' }
const imapDefaults: ImapSettings = { host: '', port: 993, security: 'tls', username: '', reuseSmtpPassword: true }
const knownImap = [
  { domain: 'qq.com', smtp: 'smtp.qq.com', imap: 'imap.qq.com' },
  { domain: '163.com', smtp: 'smtp.163.com', imap: 'imap.163.com' },
  { domain: '126.com', smtp: 'smtp.126.com', imap: 'imap.126.com' },
  { domain: 'gmail.com', smtp: 'smtp.gmail.com', imap: 'imap.gmail.com' },
] as const
const labelStyle = { display: 'block', color: 'var(--graphite)', fontSize: 12 }
const presets = {
  qq: {
    label: 'QQ 邮箱', host: 'smtp.qq.com', url: 'https://mail.qq.com/',
    instructions: '登录 QQ 邮箱，打开「设置 → 账户」，开启 SMTP 服务并生成授权码。',
  },
  netease: {
    label: '网易邮箱', host: 'smtp.163.com', url: 'https://mail.163.com/',
    instructions: '登录网易邮箱，打开「设置 → POP3/SMTP/IMAP」，开启 IMAP/SMTP 并按提示获取授权码。',
  },
  gmail: {
    label: 'Google Gmail', host: 'smtp.gmail.com', url: 'https://myaccount.google.com/apppasswords',
    instructions: '先开启 Google 两步验证，再在应用专用密码页面创建一个密码。有些受组织管理的账号没有这个选项。',
  },
  microsoft: {
    label: '微软 Outlook', url: 'https://support.microsoft.com/zh-cn/outlook/pop-imap-and-smtp-settings-for-outlook-com',
    instructions: '通过微软页面授权收发邮件。请登录下面填写的同一个 Outlook 邮箱。',
  },
} as const

type Provider = keyof typeof presets | 'custom'
const guidedProviders = ['qq', 'netease', 'gmail', 'microsoft'] as const
const manualDefaults = ['from', 'host', 'port', 'security', 'username'] as const

function providerFrom(config: Config): Provider {
  if (config.microsoftClientId) return 'microsoft'
  if (config.imap) return 'custom'
  if (config.port !== 465 || config.security !== 'tls' || config.username !== config.from) return 'custom'
  if (config.host === presets.qq.host) return 'qq'
  if (['smtp.163.com', 'smtp.126.com'].includes(config.host)) return 'netease'
  if (config.host === presets.gmail.host) return 'gmail'
  return 'custom'
}

function neteaseHost(email: string) {
  return email.trim().toLowerCase().endsWith('@126.com') ? 'smtp.126.com' : 'smtp.163.com'
}

export function MailSettings() {
  const [form, setForm] = useState<Config>(defaults)
  const [provider, setProvider] = useState<Provider>('custom')
  const [saved, setSaved] = useState<Config | null>(null)
  const [password, setPassword] = useState('')
  const [imapPassword, setImapPassword] = useState('')
  const [defaultClientId, setDefaultClientId] = useState('')
  const [clientId, setClientId] = useState('')
  const [challenge, setChallenge] = useState<{ id: string; code: string; interval: number } | null>(null)
  const [loading, setLoading] = useState(true)
  const [saving, setSaving] = useState(false)
  const [testing, setTesting] = useState(false)
  const [syncing, setSyncing] = useState(false)
  const [message, setMessage] = useState<{ text: string; error?: boolean } | null>(null)
  const isHost = Boolean(window.__DSH_PLUGIN_BASE__)

  useEffect(() => {
    let active = true
    void dshAdapter.loadMailSettings().then(result => {
      if (!active) return
      if (result.settings) {
        setForm(result.settings)
        setSaved(result.settings)
        setProvider(providerFrom(result.settings))
      }
      setDefaultClientId(result.outlookClientId ?? '')
      setClientId(result.settings?.microsoftClientId ?? result.outlookClientId ?? '')
      if (result.message) setMessage({ text: result.message, error: isHost })
    }).catch(error => {
      if (active) setMessage({ text: error.message, error: true })
    }).finally(() => {
      if (active) setLoading(false)
    })
    return () => { active = false }
  }, [isHost])

  useEffect(() => {
    if (!challenge) return
    let active = true
    const timer = window.setTimeout(() => {
      void dshAdapter.microsoftMail({ action: 'poll', id: challenge.id }).then(result => {
        if (!active) return
        if (result.settings) {
          setForm(result.settings)
          setSaved(result.settings)
          setChallenge(null)
          setMessage({ text: 'Outlook 已授权。可以测试 SMTP 和 IMAP 连接。' })
        } else {
          setChallenge({ ...challenge, interval: result.interval ?? challenge.interval })
        }
      }).catch(error => {
        if (!active) return
        setChallenge(null)
        setMessage({ text: error.message, error: true })
      })
    }, challenge.interval * 1000)
    return () => { active = false; window.clearTimeout(timer) }
  }, [challenge])

  const standard = provider === 'qq' || provider === 'netease' || provider === 'gmail'
  const from = form.from.trim()
  const domain = from.slice(from.lastIndexOf('@') + 1).toLowerCase()
  const known = knownImap.find(item => from.includes('@') && item.domain === domain)
    ?? knownImap.find(item => item.smtp === form.host.trim().toLowerCase())
  const imap = form.imap ?? { ...imapDefaults, host: known?.imap ?? '' }
  const customImap = provider === 'custom' && (form.inboxEnabled || form.imap?.host)
    ? { ...imap, host: imap.host.trim().toLowerCase(), username: imap.username.trim() || from } : undefined
  const effective = standard
    ? { ...form, from, host: provider === 'netease' ? neteaseHost(from) : presets[provider].host,
      port: 465, security: 'tls' as const, username: from, imap: undefined, microsoftClientId: undefined }
    : { ...form, from, host: form.host.trim().toLowerCase(), username: form.username.trim() || from,
      imap: customImap, microsoftClientId: provider === 'microsoft' ? form.microsoftClientId : undefined }
  const sameAccount = Boolean(saved && manualDefaults.every(key => saved[key] === effective[key]))
    && effective.microsoftClientId === saved?.microsoftClientId
  const sameImap = customImap === undefined ? saved?.imap === undefined :
    !!saved?.imap && (['host', 'port', 'security', 'username', 'reuseSmtpPassword'] as const)
      .every(key => saved.imap?.[key] === customImap[key])
  const canTest = sameAccount && sameImap && Boolean(saved?.inboxEnabled) === Boolean(form.inboxEnabled) &&
    !password && !imapPassword && !challenge
  const netease126 = effective.host === 'smtp.126.com'

  function choose(next: Provider) {
    if (next === provider || challenge || saving) return
    setForm({ ...effective, inboxEnabled: false })
    if (next === 'netease' && provider !== 'netease') {
      setForm({ ...effective, inboxEnabled: false, from: /@(163|126)\.com$/i.test(from) ? from : '' })
    }
    setProvider(next)
    setPassword('')
    setImapPassword('')
    setMessage(null)
  }

  async function save(event: FormEvent) {
    event.preventDefault()
    setSaving(true)
    setMessage(null)
    try {
      const result = await dshAdapter.saveMailSettings({
        ...effective, password: provider === 'gmail' ? password.replace(/\s/g, '') : password.trim(),
        imap: customImap ? { ...customImap, password: imapPassword.trim() } : undefined,
      })
      if (result.settings) {
        setForm(result.settings)
        setSaved(result.settings)
      }
      setPassword('')
      setImapPassword('')
      setMessage({ text: '设置已保存。' })
    } catch (error) {
      setMessage({ text: error instanceof Error ? error.message : '保存发件设置失败', error: true })
    } finally {
      setSaving(false)
    }
  }

  async function startOutlook(event: FormEvent) {
    event.preventDefault()
    setSaving(true)
    setMessage(null)
    try {
      const result = await dshAdapter.microsoftMail({ action: 'start', from, clientId: clientId.trim() || defaultClientId })
      if (!result.id || !result.code) throw new Error('微软未返回授权码')
      setChallenge({ id: result.id, code: result.code, interval: result.interval ?? 5 })
    } catch (error) {
      setMessage({ text: error instanceof Error ? error.message : '无法连接 Outlook', error: true })
    } finally { setSaving(false) }
  }

  async function cancelOutlook() {
    if (!challenge) return
    try {
      await dshAdapter.microsoftMail({ action: 'cancel', id: challenge.id })
      setChallenge(null)
    } catch (error) {
      setMessage({ text: error instanceof Error ? error.message : '无法取消微软授权', error: true })
    }
  }

  async function checkConnections() {
    setTesting(true)
    setMessage(null)
    try {
      const { smtp, imap: incoming } = await dshAdapter.checkMailConnections()
      if (!saved?.inboxEnabled) {
        setMessage({ text: smtp.ok ? 'SMTP 连接成功。开启自动收录后可测试 IMAP。' : smtp.message || 'SMTP 连接失败', error: !smtp.ok })
      } else {
        setMessage({ text: [smtp.ok ? 'SMTP 发信连接成功' : smtp.message || 'SMTP 发信连接失败',
          incoming.ok ? 'IMAP 收信连接成功' : incoming.message || 'IMAP 收信连接失败'].join('。'),
          error: !smtp.ok || !incoming.ok })
      }
    } catch (error) {
      setMessage({ text: error instanceof Error ? error.message : '连接测试失败', error: true })
    } finally { setTesting(false) }
  }

  async function testMail() {
    if (!saved || !sameAccount || password || testing) return
    setTesting(true)
    setMessage(null)
    try {
      await dshAdapter.sendMail({
        to: saved.from, subject: '日笺发信测试', body: '这是一封来自日笺的测试邮件。',
      })
      setMessage({ text: '发信服务器已接收。请在你的邮箱里查看测试邮件。' })
    } catch (error) {
      setMessage({ text: error instanceof Error ? error.message : '测试邮件发送失败', error: true })
    } finally {
      setTesting(false)
    }
  }

  async function checkInbox() {
    setSyncing(true)
    setMessage(null)
    try {
      const result = await dshAdapter.syncInbox()
      await store.refreshInbox()
      const updates = [
        result.invitations ? `${result.invitations} 封邀请` : '',
        result.confirmations ? `${result.confirmations} 封确认` : '',
        result.imported ? `${result.imported} 封共写来信` : '',
      ].filter(Boolean)
      setMessage({ text: result.enabled ? updates.length ? '已收取 ' + updates.join('、') + '。' : '收件箱里没有新的共写来信。'
        : '请先保存并开启共写收信。' })
    } catch (error) {
      setMessage({ text: error instanceof Error ? error.message : '同步共写来信失败', error: true })
    } finally {
      setSyncing(false)
    }
  }

  return (
    <section className="section-block" aria-labelledby="mail-settings-title">
      <h2 className="section-label" id="mail-settings-title">共写邮箱</h2>
      <p className="page-sub" style={{ marginBottom: 12 }}>常用邮箱会自动带入服务器设置。其他邮箱可按服务商提供的参数填写。</p>
      <div role="group" aria-label="邮箱服务商" style={{ display: 'flex', flexWrap: 'wrap', gap: 8 }}>
        {guidedProviders.map(key => (
          <a key={key} className={`btn${provider === key ? ' primary' : ''}`}
            aria-current={provider === key ? 'true' : undefined} target="_blank" rel="noopener noreferrer"
            href={key === 'netease' && netease126 ? 'https://mail.126.com/' : presets[key].url}
            onClick={() => choose(key)}>{presets[key].label} ↗</a>
        ))}
        <button className={`btn${provider === 'custom' ? ' primary' : ''}`} type="button"
          aria-pressed={provider === 'custom'} onClick={() => choose('custom')}>其他邮箱</button>
      </div>
      {provider !== 'custom' && <p className="page-sub" style={{ marginTop: 12 }}>{presets[provider].instructions}</p>}
      {provider === 'netease' && <p className="page-sub" style={{ marginTop: 6 }}>
        使用 126 邮箱？<a href="https://mail.126.com/" target="_blank" rel="noopener noreferrer">打开 126 邮箱 ↗</a>
      </p>}
      {provider === 'microsoft' && <>
        <form onSubmit={event => void startOutlook(event)} style={{ marginTop: 14 }}>
          <fieldset disabled={!isHost || loading || saving || testing || syncing || !!challenge}
            style={{ padding: 0, border: 0, minWidth: 0 }}>
            <div className="two-col">
              <label style={labelStyle}>Outlook 邮箱
                <input className="underline-input" type="email" required maxLength={254} value={form.from}
                  onChange={event => setForm({ ...form, from: event.target.value })} />
              </label>
              {!defaultClientId && <label style={labelStyle}>微软应用客户端 ID
                <input className="underline-input" required maxLength={36} placeholder="Microsoft Entra 应用注册的客户端 ID"
                  value={clientId} onChange={event => setClientId(event.target.value)} />
                <a href="https://learn.microsoft.com/entra/identity-platform/quickstart-register-app" target="_blank"
                  rel="noopener noreferrer">查看微软应用注册说明 ↗</a>
              </label>}
            </div>
            <button className="btn primary" type="submit" style={{ marginTop: 12 }}>
              {saving ? '正在开始授权…' : saved?.microsoftClientId ? '重新连接 Outlook' : '连接 Outlook'}
            </button>
          </fieldset>
        </form>
        {challenge && <div style={{ marginTop: 12 }}>
          <p className="page-sub">在微软页面输入此代码，并登录上面填写的邮箱。</p>
          <p><strong>{challenge.code}</strong></p>
          <a className="btn" href="https://www.microsoft.com/devicelogin" target="_blank" rel="noopener noreferrer">打开微软授权页面 ↗</a>
          <button className="btn ghost" type="button" onClick={() => void cancelOutlook()}>取消授权</button>
        </div>}
        {sameAccount && saved?.microsoftClientId && !challenge && <form onSubmit={event => void save(event)} style={{ marginTop: 12 }}>
          <label style={labelStyle}><input type="checkbox" checked={Boolean(form.inboxEnabled)}
            disabled={saving || testing || syncing}
            onChange={event => setForm({ ...form, inboxEnabled: event.target.checked })} /> 自动收录共写来信</label>
          {Boolean(form.inboxEnabled) !== Boolean(saved.inboxEnabled) &&
            <button className="btn" type="submit" disabled={saving}>保存收信设置</button>}
        </form>}
      </>}
      {provider !== 'microsoft' && (
        <form onSubmit={event => void save(event)} style={{ marginTop: 14 }}>
          <fieldset disabled={!isHost || loading || saving || testing || syncing} style={{ padding: 0, border: 0, minWidth: 0 }}>
            <div className="two-col">
              <label style={labelStyle}>发件邮箱
                <input className="underline-input" name="from" type="email" placeholder="name@example.com" required
                  maxLength={254} value={form.from} onChange={e => setForm({ ...form, from: e.target.value })} />
              </label>
              <label style={labelStyle}>{provider === 'gmail' ? 'Google 应用专用密码' : 'SMTP 授权码或应用密码'}
                <input className="underline-input" name="smtp-password" type="password" autoComplete="off"
                  required={!sameAccount} maxLength={1024} value={password}
                  placeholder={sameAccount ? '留空保留原授权码' : '粘贴从邮箱服务商取得的授权码'}
                  onChange={e => setPassword(e.target.value)} />
              </label>
              {!standard && <>
                <label style={labelStyle}>SMTP 登录账号（可选）
                  <input className="underline-input" name="smtp-user" placeholder="留空时使用发件邮箱" autoComplete="off"
                    maxLength={512} value={form.username} onChange={e => setForm({ ...form, username: e.target.value })} />
                </label>
                <label style={labelStyle}>SMTP 服务器
                  <input className="underline-input" name="smtp-host" placeholder="smtp.example.com" required autoComplete="off"
                    maxLength={253} value={form.host} onChange={e => setForm({ ...form, host: e.target.value })} />
                </label>
                <label style={labelStyle}>加密方式
                  <select className="underline-input" name="smtp-security" value={form.security} onChange={e => {
                    const security = e.target.value === 'starttls' ? 'starttls' : 'tls'
                    const port = form.port === (form.security === 'tls' ? 465 : 587)
                      ? (security === 'tls' ? 465 : 587) : form.port
                    setForm({ ...form, security, port })
                  }}>
                    <option value="tls">TLS</option>
                    <option value="starttls">STARTTLS</option>
                  </select>
                </label>
                <label style={labelStyle}>SMTP 端口
                  <input className="underline-input" name="smtp-port" type="number" min={1} max={65535} required
                    value={form.port || ''} onChange={e => setForm({ ...form, port: Number(e.target.value) })} />
                </label>
              </>}
            </div>
            <div style={{ marginTop: 16 }}>
              <label style={labelStyle}>
                <input type="checkbox" checked={Boolean(form.inboxEnabled)}
                  onChange={event => setForm({ ...form, inboxEnabled: event.target.checked })} />
                {' '}自动收录共写来信
              </label>
              <p className="page-sub">开启后可以在「同砚」收取邀请、确认和共写来信。需要邮箱服务商开启 IMAP。</p>
            </div>
            {!standard && form.inboxEnabled && <div className="two-col" style={{ marginTop: 12 }}>
              <label style={labelStyle}>IMAP 服务器
                <input className="underline-input" required maxLength={253} value={imap.host} placeholder="imap.example.com"
                  onChange={event => setForm({ ...form, imap: { ...imap, host: event.target.value } })} />
              </label>
              <label style={labelStyle}>IMAP 端口
                <input className="underline-input" type="number" min={1} max={65535} required value={imap.port || ''}
                  onChange={event => setForm({ ...form, imap: { ...imap, port: Number(event.target.value) } })} />
              </label>
              <label style={labelStyle}>IMAP 加密方式
                <select className="underline-input" value={imap.security} onChange={event => {
                  const security = event.target.value === 'starttls' ? 'starttls' : 'tls'
                  const port = imap.port === (imap.security === 'tls' ? 993 : 143) ? (security === 'tls' ? 993 : 143) : imap.port
                  setForm({ ...form, imap: { ...imap, security, port } })
                }}>
                  <option value="tls">TLS</option><option value="starttls">STARTTLS</option>
                </select>
              </label>
              <label style={labelStyle}>IMAP 登录账号（选填）
                <input className="underline-input" maxLength={512} value={imap.username} placeholder="留空时使用邮箱地址"
                  onChange={event => setForm({ ...form, imap: { ...imap, username: event.target.value } })} />
              </label>
              <label style={labelStyle}><input type="checkbox" checked={imap.reuseSmtpPassword}
                onChange={event => {
                  setImapPassword('')
                  setForm({ ...form, imap: { ...imap, reuseSmtpPassword: event.target.checked } })
                }} /> IMAP 使用同一个授权码</label>
              {!imap.reuseSmtpPassword && <label style={labelStyle}>IMAP 授权码或应用密码
                <input className="underline-input" type="password" maxLength={1024} autoComplete="off" value={imapPassword}
                  required={!sameAccount || !sameImap || !saved?.imap?.hasPassword}
                  placeholder={sameAccount && sameImap && saved?.imap?.hasPassword ? '留空保留原授权码' : '填写收信授权码'}
                  onChange={event => setImapPassword(event.target.value)} />
              </label>}
            </div>}
            <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8, marginTop: 16 }}>
              <button className="btn primary" type="submit">{saving ? '保存中…' : '保存邮箱设置'}</button>
            </div>
          </fieldset>
        </form>
      )}
      {canTest && <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8, marginTop: 12 }}>
        <button className="btn" type="button" disabled={loading || saving || testing || syncing}
          onClick={() => void checkConnections()}>测试收发连接</button>
        <button className="btn" type="button" disabled={loading || saving || testing || syncing}
          onClick={() => void testMail()}>寄一封测试邮件给自己</button>
        {saved?.inboxEnabled && <button className="btn" type="button" disabled={loading || saving || testing || syncing}
          onClick={() => void checkInbox()}>{syncing ? '同步中…' : '立即收取共写来信'}</button>}
      </div>}
      {loading && <p role="status" className="page-sub">正在读取发件设置…</p>}
      {message && <p role={message.error ? 'alert' : 'status'}
        style={{ marginTop: 10, color: message.error ? 'var(--danger)' : 'var(--graphite)' }}>{message.text}</p>}
      {sameAccount && provider !== 'microsoft' && !message && <p className="page-sub" style={{ marginTop: 10 }}>发件邮箱已配置</p>}
    </section>
  )
}
