import type { DailyPrompt, Entry, Notebook, DB } from './types'

// Keep this sequence stable across installations. A full cycle visits every question.
const questions = [
  '今天哪一刻，你很想拉我一起看看？',
  '最近一次走了条不同的路，遇到了什么？',
  '如果把今天装进一个小盒子，你会放进哪三样东西？',
  '小时候放学回家，你最盼着闻到什么味道？',
  '最近哪件小事比想象中顺利？',
  '你今天拍了什么，又有什么没来得及拍？',
  '最近你常把哪句话挂在嘴边？',
  '如果明天多出一小时，你打算怎么用？',
  '今天哪一种声音让你停下来听了一会儿？',
  '家里哪件旧东西，你一直舍不得换？',
  '最近有谁让你觉得被惦记着？',
  '如果今天的心情是一道菜，会是什么？',
  '你上一次笑出声是因为什么？',
  '今天你在哪里待得最舒服？',
  '有哪件以前嫌麻烦的事，你现在做得挺开心？',
  '如果带我在你附近散步，你会先往哪儿走？',
  '最近什么小变化让你感觉季节换了？',
  '今天有什么事，你想留到明天再说？',
  '你记得的第一笔零花钱花在了哪里？',
  '最近有没有一件小事，让你对某个人改观了？',
  '今天你给自己省了什么麻烦？',
  '如果能重温一顿饭，你会选哪一顿？',
  '最近有没有一句话，你在心里回味了好几遍？',
  '今天哪一段时间过得特别快？',
  '你小时候最喜欢躲在哪儿？',
  '最近你重新喜欢上了什么？',
  '今天出门时，你第一眼注意到了什么？',
  '如果给今天起个电影名，你会怎么取？',
  '最近你学会了什么值得教给我的小窍门？',
  '今天做的哪件事，明天的你会感谢自己？',
  '最近有哪件事，你很想找个人一起试试？',
  '你今天见到的最鲜亮的颜色在哪里？',
  '上一次临时改变计划，后来怎么样了？',
  '如果能寄来一缕气味，你会选什么？',
  '最近你常想起哪位很久没见的人？',
  '今天有什么东西刚好派上了用场？',
  '你记得小时候过周末最爱做什么吗？',
  '最近哪件小事让你松了口气？',
  '今天你和谁说了第一句话？',
  '如果可以在一座小店里待一下午，你会去哪家？',
  '最近你做过最有耐心的事是什么？',
  '今天哪一幕让你想起了从前？',
  '你最喜欢自己房间里的哪个角落？',
  '最近你有什么舍不得一下子看完的东西？',
  '今天你差点忘了什么？',
  '如果我们明天一起吃早饭，你想点什么？',
  '最近一次被陌生人逗笑，是怎么回事？',
  '今天有没有一瞬间，你觉得可以慢一点？',
  '你最近最期待日历上的哪一天？',
  '今天你做了什么和平常不太一样的事？',
  '最近有什么东西，你用过才发现真方便？',
  '你上次抬头看天空时，天是什么样的？',
  '今天有哪件事，你愿意再做一遍？'
]

export function sharedQuestion(scope: string, date: string) {
  // Older manually paired notebooks have unrelated local IDs.
  let seed = 0
  if (scope.startsWith('invite:')) {
    for (const c of scope) seed = (Math.imul(seed, 31) + c.charCodeAt(0)) >>> 0
  }
  const day = Date.parse(date + 'T00:00:00Z') / 86400000
  return questions[((day * 17 + seed) % questions.length + questions.length) % questions.length]
}

export function revisionOf(p?: DailyPrompt) {
  return p?.sharedRevision ?? (p && (p.source === 'manual' || p.history.length > 1) ? 1 : 0)
}

export function reconcilePrompts(prompts: DB['prompts'], books: readonly Notebook[], entries: readonly Entry[], today: string) {
  const next = { ...prompts }
  const human = new Set(books.filter(b => b.partner.type === 'human' && !b.archived).map(b => b.id))
  function apply(scopeKey: string, date: string, text: string, revision: number) {
    const key = scopeKey + ':' + date
    const old = next[key]
    const version = revisionOf(old)
    // Concurrent edits use a stable tie break, independent of delivery order and locale.
    const legacyDefault = version === 0 && old?.sharedRevision === undefined
    if (old && !legacyDefault && (version > revision || (version === revision && old.text >= text))) return
    next[key] = { ...old, scopeKey, date, text, source: revision ? 'manual' : 'schedule',
      history: [...new Set([...(old?.history ?? []), text])], sharedRevision: revision }
  }
  for (const id of human) {
    const p = next[id + ':' + today]
    if (p && p.sharedRevision === undefined && !revisionOf(p)) apply(id, today, sharedQuestion(id, today), 0)
  }
  for (const e of entries) {
    if (e.notebookId && human.has(e.notebookId) && e.id.startsWith('mail:') && e.sharedPrompt) {
      apply(e.notebookId, e.date, e.sharedPrompt.text, e.sharedPrompt.revision)
    }
  }
  return Object.keys(next).some(key => next[key] !== prompts[key]) ? next : prompts
}
