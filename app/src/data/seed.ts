import type { CustomPalette, DB, ThemeMode } from './types'
import { addDays, countWords, monthOf, shiftMonth, today } from './util'

export const CLASSICAL_NAV_DEFAULTS = {
  write: '落笔',
  themes: '题笺',
  records: '岁时',
  partners: '同砚',
  settings: '案头',
} as const

export const MODERN_NAV_DEFAULTS = {
  write: '写作',
  themes: '主题',
  records: '记录',
  partners: '搭档',
  settings: '设置',
} as const

export interface StationeryPreset {
  readonly mode: Exclude<ThemeMode, 'custom'>
  readonly label: string
  readonly subtitle: string
  readonly frame: string
  readonly paper: string
  readonly ink: string
  readonly accent: string
}

export const STATIONERY_PRESETS: readonly StationeryPreset[] = [
  {
    mode: 'paper',
    label: '温润宣纸（默认）',
    subtitle: '米白宣纸 · 朱砂印泥',
    frame: '#F3EFE9',
    paper: '#FAF7F2',
    ink: '#24211D',
    accent: '#8C4A32',
  },
  {
    mode: 'pine',
    label: '松烟古笺（暖褐）',
    subtitle: '旧书暖褐 · 赭石落款',
    frame: '#EAE2D6',
    paper: '#F4EDE2',
    ink: '#2B241D',
    accent: '#7C4B2B',
  },
  {
    mode: 'eyecare',
    label: '竹青护眼（豆沙绿）',
    subtitle: '低蓝光柔绿 · 黛青印泥',
    frame: '#E6ECE5',
    paper: '#EFF4EE',
    ink: '#1F2A22',
    accent: '#3B6E52',
  },
  {
    mode: 'celadon',
    label: '天青汝瓷（淡青灰）',
    subtitle: '雨过天青 · 沉靛书卷',
    frame: '#E6ECEF',
    paper: '#F1F5F7',
    ink: '#1E282E',
    accent: '#3A5E75',
  },
  {
    mode: 'autumn',
    label: '秋香洒金（暖杏黄）',
    subtitle: '暖杏羊皮 · 琥珀印色',
    frame: '#EFE6D5',
    paper: '#FAF2E1',
    ink: '#2C2418',
    accent: '#9A5F25',
  },
  {
    mode: 'night',
    label: '寒夜松炭（护眼暗夜）',
    subtitle: '深炭暖纸 · 暖金夜读',
    frame: '#161513',
    paper: '#1E1C19',
    ink: '#DED8CE',
    accent: '#C68B59',
  },
]

export const DEFAULT_CUSTOM_PALETTE: CustomPalette = {
  id: 'custom-default',
  name: '自调素笺',
  frame: '#F3EFE9',
  paper: '#FAF7F2',
  ink: '#24211D',
  accent: '#8C4A32',
}

export const AI_PERSONA_TEMPLATES = [
  {
    label: '温润知己',
    monogram: '温',
    persona: '像一位多年通信的旧友，语气温和克制，善于捕捉日常里细微的光亮，从不说教。',
  },
  {
    label: '夜航老船长',
    monogram: '航',
    persona: '像一位见惯风浪与星空的老船长，喜欢从远方、海雾与旧事切入，文字沉静有余味。',
  },
  {
    label: '犀利编校',
    monogram: '校',
    persona: '像文学副刊的老编辑，目光敏锐、言辞干净克制，回应简短却总能点破事情的另一面。',
  },
  {
    label: '晚唐诗客',
    monogram: '诗',
    persona: '偏爱节气物候、雨声灯影与古典意象，用清雅散文笔调与你同题唱和。',
  },
] as const

export function createSeedDB(): DB {
  const t = today()
  const m = monthOf(t)
  const prevM = shiftMonth(m, -1)
  const dayNum = Number(t.slice(8, 10))
  const d1 = dayNum >= 3 ? `${m}-01` : addDays(t, -2)
  const dToday = t

  const personalDay1Body =
    '月初的第一天，把书案重新收拾了一遍。旧的便签揭去，只留下一支惯用的钢笔与半册未写完的空白簿子。\n\n窗外的树叶落得差不多了，风吹过枝桠的声音比上个月更清脆。夜里早早熄了顶灯，只留一盏暖黄台灯，读了几页闲书便睡下。'

  const personalTodayBody =
    '早晨烧水时，没有像往常那样顺手抓起手机回消息，而是站在窗边等壶口慢慢冒出白气。冬日的阳光斜斜地落进厨房，把水雾照得像一层极薄的纱。\n\n手冲注水的时候，刻意把水流压得很细，看着咖啡粉在滤杯里一点点鼓起来，再缓缓塌下去。不过三分钟的光景，却把一整天的心绪都定下来了。'

  const collabMyMorning =
    '嗨林溪：\n\n今早出门时看见巷口那家修表铺子居然还开着，玻璃柜台里摆满了停在不同时刻的旧怀表。突然觉得，我们每个月在同一张纸上写字，也像是在给日子校对时间。你那边今天入冬了吗？'

  const collabPartnerAfternoon =
    '见字如面，墨客：\n\n武汉这几日也起风了，傍晚路过江滩时风里已经带着冬天的清冽。很喜欢你说的「校对时间」——白天的忙乱像走快的秒针，晚上回到这页纸上写几句，才觉得今天真正落了地。这个月我们就以「秘密」或「日常的停顿」为题慢慢写吧。'

  const collabDay1Me =
    '十二月开卷大吉。约好了这个月不论长短，哪怕只有三五行字，也来这张纸上打个照面。'

  const collabDay1Partner =
    '一言为定。若是哪天忙忘了留了白也不必焦虑，留白也是岁时的一部分。'

  return {
    entries: [
      {
        id: `p:${d1}`,
        kind: 'personal',
        date: d1,
        author: 'me',
        authorName: '墨客',
        title: '写一件月初让你觉得重新开始的小事。',
        body: personalDay1Body,
        wordCount: countWords(personalDay1Body),
        countsTowardMine: true,
        isBackfill: false,
        createdAt: `${d1}T21:15:00.000Z`,
        updatedAt: `${d1}T21:15:00.000Z`,
      },
      {
        id: `p:${dToday}`,
        kind: 'personal',
        date: dToday,
        author: 'me',
        authorName: '墨客',
        title: '写一件你今天特意放慢去做的小事。',
        body: personalTodayBody,
        wordCount: countWords(personalTodayBody),
        countsTowardMine: true,
        isBackfill: false,
        createdAt: `${dToday}T08:30:00.000Z`,
        updatedAt: `${dToday}T08:42:00.000Z`,
      },
      {
        id: `c:nb-linxi:${d1}:1`,
        kind: 'collab',
        notebookId: 'nb-linxi',
        date: d1,
        author: 'me',
        authorName: '墨客',
        title: '本月开卷：给同砚的一句问候',
        body: collabDay1Me,
        wordCount: countWords(collabDay1Me),
        countsTowardMine: true,
        isBackfill: false,
        createdAt: `${d1}T09:10:00.000Z`,
        updatedAt: `${d1}T09:10:00.000Z`,
      },
      {
        id: `c:nb-linxi:${d1}:2`,
        kind: 'collab',
        notebookId: 'nb-linxi',
        date: d1,
        author: 'partner',
        authorName: '林溪',
        title: '本月开卷：给同砚的一句问候',
        body: collabDay1Partner,
        wordCount: countWords(collabDay1Partner),
        countsTowardMine: false,
        isBackfill: false,
        createdAt: `${d1}T21:05:00.000Z`,
        updatedAt: `${d1}T21:05:00.000Z`,
      },
      {
        id: `c:nb-linxi:${dToday}:1`,
        kind: 'collab',
        notebookId: 'nb-linxi',
        date: dToday,
        author: 'me',
        authorName: '墨客',
        title: '记录今天路过却平时未曾留意的一处角落。',
        body: collabMyMorning,
        wordCount: countWords(collabMyMorning),
        countsTowardMine: true,
        isBackfill: false,
        createdAt: `${dToday}T08:20:00.000Z`,
        updatedAt: `${dToday}T08:20:00.000Z`,
      },
      {
        id: `c:nb-linxi:${dToday}:2`,
        kind: 'collab',
        notebookId: 'nb-linxi',
        date: dToday,
        author: 'partner',
        authorName: '林溪',
        title: '记录今天路过却平时未曾留意的一处角落。',
        body: collabPartnerAfternoon,
        wordCount: countWords(collabPartnerAfternoon),
        countsTowardMine: false,
        isBackfill: false,
        createdAt: `${dToday}T14:20:00.000Z`,
        updatedAt: `${dToday}T14:20:00.000Z`,
      },
    ],
    prompts: {
      [`personal:${dToday}`]: {
        date: dToday,
        scopeKey: 'personal',
        text: '写一件你今天特意放慢去做的小事。',
        source: 'schedule',
        history: ['写一件你今天特意放慢去做的小事。'],
      },
      [`nb-linxi:${dToday}`]: {
        date: dToday,
        scopeKey: 'nb-linxi',
        text: '记录今天路过却平时未曾留意的一处角落。',
        source: 'schedule',
        history: ['记录今天路过却平时未曾留意的一处角落。'],
      },
      [`nb-ship:${dToday}`]: {
        date: dToday,
        scopeKey: 'nb-ship',
        text: '如果今晚停电一小时，你会点起什么、想起谁？',
        source: 'schedule',
        history: ['如果今晚停电一小时，你会点起什么、想起谁？'],
      },
    },
    monthThemes: {
      [`personal:${prevM}`]: {
        key: `personal:${prevM}`,
        month: prevM,
        text: '旧物与风声',
        source: 'ai',
      },
      [`personal:${m}`]: {
        key: `personal:${m}`,
        month: m,
        text: '慢下来',
        source: 'schedule',
      },
      [`nb-linxi:${m}`]: {
        key: `nb-linxi:${m}`,
        month: m,
        text: '秘密与停顿',
        source: 'ai',
      },
      [`nb-ship:${m}`]: {
        key: `nb-ship:${m}`,
        month: m,
        text: '夜航随笔',
        source: 'ai',
      },
    },
    notebooks: [
      {
        id: 'nb-linxi',
        name: '冬日通信集',
        partner: {
          type: 'human',
          name: '林溪',
          monogram: '林',
          email: 'linxi@example.com',
        },
        theme: '秘密与停顿',
        archived: false,
        createdAt: `${d1}T08:00:00.000Z`,
      },
      {
        id: 'nb-ayuan',
        name: '旧城拾遗',
        partner: {
          type: 'human',
          name: '阿远',
          monogram: '远',
          email: 'ayuan@example.com',
        },
        theme: '日常微光',
        archived: false,
        createdAt: `${d1}T09:00:00.000Z`,
      },
      {
        id: 'nb-ship',
        name: '甲板夜话',
        partner: {
          type: 'ai',
          name: '夜航船',
          monogram: '航',
          persona: '像一位爱讲旧事的老船长，语气温和沉静，偏爱夜色、潮汐与远方。',
        },
        theme: '夜航随笔',
        archived: false,
        createdAt: `${d1}T10:00:00.000Z`,
      },
    ],
    savedPrompts: [
      {
        id: 'sp-1',
        text: '写一件你今天特意放慢去做的小事。',
        source: 'ai',
        createdAt: `${d1}T08:00:00.000Z`,
      },
      {
        id: 'sp-2',
        text: '记下今天窗外光线变化的一个瞬间，不必写感悟，只写所见。',
        source: 'ai',
        createdAt: `${d1}T08:05:00.000Z`,
      },
      {
        id: 'sp-3',
        text: '写一样你案头用了很久、却从未认真端详过的旧物。',
        source: 'manual',
        createdAt: `${d1}T08:10:00.000Z`,
      },
      {
        id: 'sp-4',
        text: '如果把今天写成一封不寄出的短笺，开头第一句会写给谁？',
        source: 'ai',
        createdAt: `${d1}T08:15:00.000Z`,
      },
    ],
    settings: {
      title: '日笺',
      penName: '墨客',
      navLabels: { ...CLASSICAL_NAV_DEFAULTS },
      theme: 'paper',
      customPalette: { ...DEFAULT_CUSTOM_PALETTE },
      savedPalettes: [],
      fontFamily: 'song',
      fontSize: 'md',
      ambientFocus: true,
      schedule: {
        monthlyAutoDraft: true,
        monthlyCronDay: 1,
        monthlyTime: '07:30',
        dailyAutoPrompt: true,
        dailyTime: '08:00',
        desktopNotify: true,
        stylePreference: '大白话、自然接地气、贴近日常生活与真实感受，一看就能直接写',
      },
      onboarded: true,
    },
  }
}
