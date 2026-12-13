import { recentWritingContext } from './state.js'

const RETRY_INTERVAL = 5 * 60_000

function clockParts(now, timeZone) {
  const format = new Intl.DateTimeFormat('en-GB', {
    timeZone, year: 'numeric', month: '2-digit', day: '2-digit',
    hour: '2-digit', minute: '2-digit', hourCycle: 'h23'
  })
  const value = Object.fromEntries(format.formatToParts(now).map(part => [part.type, part.value]))
  const month = value.year + '-' + value.month
  return { month, date: month + '-' + value.day, day: Number(value.day), time: value.hour + ':' + value.minute }
}

function due(config, kind, clock) {
  if (kind === 'daily') return config.dailyAutoPrompt && clock.time >= config.dailyTime
  const end = new Date(Date.UTC(Number(clock.month.slice(0, 4)), Number(clock.month.slice(5)), 0)).getUTCDate()
  const day = Math.min(config.monthlyCronDay, end)
  return config.monthlyAutoDraft && (clock.day > day || clock.day === day && clock.time >= config.monthlyTime)
}

export function scheduleNote(config) {
  const parts = []
  if (config.monthlyAutoDraft) parts.push(`每月 ${config.monthlyCronDay} 日 ${config.monthlyTime} 起草月题`)
  if (config.dailyAutoPrompt) parts.push(`每日 ${config.dailyTime} 预生成日题`)
  return parts.join(' · ') || '定时任务已暂停'
}

export function createScheduler({ store, ai, timeZone, now = () => new Date(), warn = () => {} }) {
  const stop = new AbortController()
  const lastAttempt = new Map()
  let pending

  async function generate(kind) {
    const db = await store.read()
    const config = db.settings.schedule
    const clock = clockParts(now(), timeZone)
    const date = kind === 'daily' ? clock.date : clock.month
    const key = 'personal:' + date
    const field = kind === 'daily' ? 'prompts' : 'monthThemes'
    if (!due(config, kind, clock) || db[field][key]) return
    const at = now().getTime()
    const retryKey = JSON.stringify([key, config])
    const previous = lastAttempt.get(kind)
    if (previous?.key === retryKey && at >= previous.at && at - previous.at < RETRY_INTERVAL) return
    lastAttempt.set(kind, { key: retryKey, at })

    const stylePreference = config.stylePreference
    const monthTheme = db.monthThemes['personal:' + clock.month]?.text ?? ''
    const recentEntries = recentWritingContext(db, kind === 'daily' ? 7 : 10)
    const text = kind === 'daily'
      ? await ai.daily({
        date, monthTheme, stylePreference, recentEntries,
        avoid: Object.values(db.prompts).filter(prompt => prompt.scopeKey === 'personal')
          .sort((left, right) => right.date.localeCompare(left.date)).slice(0, 12).map(prompt => prompt.text)
      }, stop.signal)
      : await ai.month({ month: date, stylePreference, recentEntries }, stop.signal)

    await store.update(current => {
      const local = clockParts(now(), timeZone)
      const expected = kind === 'daily' ? local.date : local.month
      const latest = current.settings.schedule
      if (stop.signal.aborted || expected !== date || current[field][key] || !due(latest, kind, local) ||
          latest.useRecentWriting !== config.useRecentWriting || latest.stylePreference !== stylePreference) return current
      // An earlier run using a different monthly theme must not claim today's slot.
      if (kind === 'daily' && (current.monthThemes['personal:' + clock.month]?.text ?? '') !== monthTheme) {
        lastAttempt.delete(kind)
        return current
      }
      const topic = kind === 'daily'
        ? { date, scopeKey: 'personal', text, source: 'schedule', history: [text] }
        : { key, month: date, text, source: 'schedule' }
      return { ...current, [field]: { ...current[field], [key]: topic } }
    })
  }

  async function run() {
    for (const kind of ['month', 'daily']) {
      if (stop.signal.aborted) return
      try { await generate(kind) } catch (error) {
        if (!stop.signal.aborted) warn(kind, error)
      }
    }
  }

  function tick() {
    if (!stop.signal.aborted) pending ??= run().finally(() => { pending = undefined })
    return pending
  }

  async function close() {
    stop.abort()
    await pending
  }

  function currentDate() { return clockParts(now(), timeZone).date }

  return { tick, close, currentDate }
}
