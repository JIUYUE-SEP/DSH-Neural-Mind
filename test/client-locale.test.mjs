/**
 * 词典完整性(v1.15):源码里所有字面量 `t("key")` / `tt("key")` 必须在 zh 和 en 都存在;
 * 共享 base 与各面板片段之间不允许无声覆盖(同名 key),否则一种语言会「看起来有、其实是旧文案」。
 *
 * 动态拼的 key(如 `f_` + 配置键、`labelKey + "_desc"`)不在此检查:那些由面板自己保证。
 */
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { readdirSync, readFileSync, statSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { zh, en } from '../lib/client/locale.js'
import { zh as zhBase, en as enBase } from '../lib/client/i18n/base.js'
import { zh as zhOverview, en as enOverview } from '../lib/client/i18n/overview.js'
import { zh as zhMemories, en as enMemories } from '../lib/client/i18n/memories.js'
import { zh as zhRecall, en as enRecall } from '../lib/client/i18n/recall.js'
import { zh as zhConfig, en as enConfig } from '../lib/client/i18n/config.js'
import { zh as zhPersona, en as enPersona } from '../lib/client/i18n/persona.js'
import { zh as zhRules, en as enRules } from '../lib/client/i18n/rules.js'
import { createHarness, collectText, collectByProp } from './helpers-client.mjs'
import { initRuntime, setRuntimeLocale } from '../lib/client/runtime.js'
import { OverviewCard } from '../lib/client/overview-card.js'

const CLIENT_DIR = fileURLToPath(new URL('../lib/client', import.meta.url))

function walk(dir, out = []) {
  for (const name of readdirSync(dir)) {
    const full = join(dir, name)
    if (statSync(full).isDirectory()) walk(full, out)
    else if (full.endsWith('.js') && !full.endsWith('legacy.js')) out.push(full)
  }
  return out
}

/** 源码里字面量调用 `t("key")` / `tt("key")` 的 key(先剥掉注释,免得示例代码被误扫)。 */
function usedKeys(source) {
  const code = source
    .replace(/\/\*[\s\S]*?\*\//g, ' ')
    .replace(/(^|[^:])\/\/[^\n]*/g, '$1 ')
  const keys = new Set()
  for (const match of code.matchAll(/\b(?:t|tt)\(\s*["']([A-Za-z][A-Za-z0-9_]*)["']/g)) keys.add(match[1])
  return keys
}

test('词典:源码里用到的每个 key 在 zh 和 en 里都有', () => {
  const files = walk(CLIENT_DIR)
  assert.ok(files.length > 10, '至少扫到外壳与各面板源码')
  const missingZh = new Map()
  const missingEn = new Map()
  for (const file of files) {
    const keys = usedKeys(readFileSync(file, 'utf8'))
    for (const key of keys) {
      if (!(key in zh)) {
        if (!missingZh.has(key)) missingZh.set(key, [])
        missingZh.get(key).push(file.replace(CLIENT_DIR, 'lib/client'))
      }
      if (!(key in en)) {
        if (!missingEn.has(key)) missingEn.set(key, [])
        missingEn.get(key).push(file.replace(CLIENT_DIR, 'lib/client'))
      }
    }
  }
  const format = (missing) => [...missing.entries()].map(([key, where]) => `${key}(${where.join(',')})`).join('; ')
  assert.equal(missingZh.size, 0, `zh 缺 key: ${format(missingZh)}`)
  assert.equal(missingEn.size, 0, `en 缺 key: ${format(missingEn)}`)
})

test('词典:base 与各面板片段之间没有重复 key(避免无声覆盖)', () => {
  const fragments = [
    ['base', zhBase, enBase],
    ['overview', zhOverview, enOverview],
    ['memories', zhMemories, enMemories],
    ['recall', zhRecall, enRecall],
    ['config', zhConfig, enConfig],
    ['persona', zhPersona, enPersona],
    ['rules', zhRules, enRules],
  ]
  // 中文、英文各查一遍:只查中文时,英文片段悄悄覆盖 base 的同名词条不会红。
  for (const [lang, index] of [['zh', 0], ['en', 1]]) {
    const seen = new Map()
    const duplicates = []
    for (const [name, ...dicts] of fragments) {
      for (const key of Object.keys(dicts[index] ?? {})) {
        if (seen.has(key)) duplicates.push(`${key}(${seen.get(key)} vs ${name})`)
        else seen.set(key, name)
      }
    }
    assert.deepEqual(duplicates, [], `${lang} 片段之间重复的 key`)
  }
})

test('词典:十个页签的标签与页面标题都在两种语言里', () => {
  for (const key of ['tab', 'pageIntro', 'navOverview', 'navMemories', 'navRecall', 'navConfig', 'navProfile', 'navAbout', 'navIdentity', 'navSoul', 'navRules', 'navAudit']) {
    assert.ok(typeof zh[key], 'string' && zh[key].trim().length > 0, `zh 缺 ${key}`)
    assert.ok(typeof en[key], 'string' && en[key].trim().length > 0, `en 缺 ${key}`)
  }
  // 词典里不允许空串：空文案会让界面出现“看起来有 key、实际什么也没说”的假通过。
  for (const [lang, dict] of [['zh', zh], ['en', en]]) {
    const blank = Object.entries(dict).filter(([, value]) => typeof value !== 'string' || value.trim() === '').map(([key]) => key)
    assert.deepEqual(blank, [], `${lang} 词典存在空值或非字符串`)
  }
  // 中英文 key 集合必须一致(新增词只写一种语言时当场红)
  const zhKeys = new Set(Object.keys(zh))
  const enKeys = new Set(Object.keys(en))
  const onlyZh = [...zhKeys].filter((key) => !enKeys.has(key))
  const onlyEn = [...enKeys].filter((key) => !zhKeys.has(key))
  assert.deepEqual(onlyZh, [], '只在 zh 里的 key')
  assert.deepEqual(onlyEn, [], '只在 en 里的 key')
})

/**
 * 第 9 条回归:英文界面**渲染出来的文本**不含 CJK。
 *
 * `test/client-locale.test.mjs` 的 key 扫描只能看见字面量 `t("key")`;工具函数里
 * 写死的中文(旧 `fmtCount` 的「万」)它看不见。这里用英文词典真的渲染一次总览
 * (大量计数会走 fmtCount),把可见文本全抓出来查 CJK。
 */
test('英文界面:渲染出的可见文本不含 CJK(工具函数里写死的中文也要抓出来)', () => {
  const t = (key, vars) => {
    let text = en[key] ?? key
    for (const [name, value] of Object.entries(vars ?? {})) text = text.replaceAll(`{${name}}`, String(value))
    return text
  }
  const data = {
    stats: { hotTotal: 3, hotUndigested: 0, outboxPending: 0, outboxDead: 0, persisted: true },
    notes: {
      total: 12_000, active: 11_000, archived: 1_000, hidden: 0,
      global: { total: 100, active: 100, archived: 0 },
      workspace: { total: 11_900, active: 10_900, archived: 1_000 },
    },
    embedded: { records: 0, total: 0, model: '', dimension: null },
    workspaces: { total: 2, enabled: 2, disabled: 0 },
    embedding: { enabled: false, configured: false, available: false },
    gate: { enabled: true },
    extract: { enabled: true },
    injection: {
      autoRecall: true,
      recent: [{ ts: '2026-11-27T04:00:00.000Z', mode: 'inject', records: 2, chars: 15_000 }],
      counts: { inject: 2, skip: 0, chars: 15_000, records: 2 },
    },
    soul: { enabled: true, chars: 0, versions: 0 },
    profile: { configured: false },
    recentNotes: [],
    decisions: { rules: { count: 0, items: [] }, soul: { count: 0, items: [] } },
    audit: { recent: [] },
  }
  const harness = createHarness()
  initRuntime(harness.react)
  try {
    setRuntimeLocale('en-US')
    harness.mount(() => harness.react.createElement(OverviewCard, {
      t,
      form: undefined,
      overview: { data, error: '', loading: false, reload: () => {} },
      refreshKey: 0,
    }))
    // v18:运行详情默认折叠，KPI 数字在展开后渲染；先展开再检查英文可见文本。
    const toggle = collectByProp(harness.rerender(), 'data-action').find((n) => n.props['data-action'] === 'toggle-run-details')
    toggle.props.onClick()
    const texts = collectText(harness.rerender()).map((text) => String(text))
    const cjk = texts.filter((text) => /[\u4e00-\u9fff]/.test(text))
    assert.deepEqual(cjk, [], `英文界面的可见文本出现了中文:${JSON.stringify(cjk.slice(0, 5))}`)
    assert.ok(texts.includes('12K'), '计数按英文缩写(K),不是「1.2万」')
    assert.ok(texts.some((text) => text.includes('15K')), '字符计数同样按英文缩写')
  } finally {
    setRuntimeLocale('')
  }
})
