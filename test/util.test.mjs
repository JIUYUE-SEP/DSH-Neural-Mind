import assert from 'node:assert/strict'
import { test } from 'node:test'
import { mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises'
import { homedir, tmpdir } from 'node:os'
import { join } from 'node:path'
import {
  charCount, embedAfterWrite, expandUserPath, localDate, parseTimeWindow, sliceSafe, toGraphemes,
  truncateChars, truncatePlain, writeFileAtomic,
} from '../lib/util.js'

const flush = () => new Promise((resolve) => setTimeout(resolve, 0))

/** 在固定时区下跑 fn,结束后还原(日界与 UTC 切片的分歧只在非 UTC 时区显现)。 */
async function withTz(tz, fn) {
  const previous = process.env.TZ
  process.env.TZ = tz
  try {
    return await fn()
  } finally {
    if (previous === undefined) delete process.env.TZ
    else process.env.TZ = previous
  }
}

/** 文本里有没有孤立代理对(UTF-16 坏字符的判据,与渲染无关)。 */
function hasLoneSurrogate(text) {
  for (let i = 0; i < text.length; i += 1) {
    const code = text.charCodeAt(i)
    if (code >= 0xd800 && code <= 0xdbff) {
      const next = text.charCodeAt(i + 1)
      if (!(next >= 0xdc00 && next <= 0xdfff)) return true
      i += 1
    } else if (code >= 0xdc00 && code <= 0xdfff) {
      return true
    }
  }
  return false
}

function fakeDeps({ available = true, fail = false } = {}) {
  const calls = { update: [], upsert: [], embed: [] }
  // 状态化的替身:真 store 的 update 基于**已存记录**改,连续两次写不同模型键要能累积。
  // 以前这里每次从空白记录开始,双写测试就永远只看到最后一次(假绿)。
  const records = new Map()
  const store = {
    memories: {
      update: async (id, fn) => {
        calls.update.push(id)
        const current = records.get(id) ?? { id, content: 'x' }
        const next = fn(current)
        records.set(id, next)
        return next
      },
    },
  }
  const search = { upsertMemory: (r) => calls.upsert.push(r) }
  const embedder = {
    model: 'test-model',
    available: async () => available,
    // 写入入口只有带工作区的这一路(C2):没有 embedChunksFor 的旧嵌入器不再被静默兜底。
    embedChunksFor: async (workspaceId, c) => {
      calls.embed.push(c)
      return fail ? [] : [{ model: 'test-model', chunks: [{ text: c, embedding: [0.1, 0.2] }] }]
    },
  }
  const logger = { info: () => {} }
  return { calls, deps: { embedder, store, search, logger } }
}

test('embedAfterWrite:回填 vectors[当前模型] 并同步语料;各降级路径零动作(D2)', async () => {
  // 正常:向量写进 `vectors[模型]` 组(0.7.0),内存语料同步。
  // 旧字段 chunks/embeddingModel 不能再写:它们不参与检索,写了只会让人误以为向量已在。
  const ok = fakeDeps()
  await embedAfterWrite(ok.deps, { id: 'm_1' }, '内容', 'test')
  await flush()
  assert.deepEqual(ok.calls.embed, ['内容'])
  assert.deepEqual(ok.calls.update, ['m_1'])
  assert.equal(ok.calls.upsert.length, 1)
  const group = ok.calls.upsert[0].vectors['test-model']
  assert.deepEqual(group.chunks, [{ text: '内容', embedding: [0.1, 0.2] }], '向量落在当前模型的组里')
  assert.equal(group.dim, 2, 'dim 随写入算好(检索侧靠它做维度防呆,不必逐段量)')
  assert.match(group.at, /^\d{4}-\d{2}-\d{2}T/, 'at 是 ISO 时间(缺了会写成空串,面板就无法说明"什么时候嵌的")')
  assert.equal(ok.calls.upsert[0].embeddingModel, undefined, '旧模型字段不再写入')
  assert.equal(ok.calls.upsert[0].chunks, undefined, '旧 chunks 字段不再写入')

  // embed 失败(chunks === undefined):不回填,留给重嵌入兜底
  const failed = fakeDeps({ fail: true })
  await embedAfterWrite(failed.deps, { id: 'm_2' }, '内容', 'test')
  await flush()
  assert.equal(failed.calls.update.length, 0)

  // 向量路不可用:零动作
  const off = fakeDeps({ available: false })
  await embedAfterWrite(off.deps, { id: 'm_3' }, '内容', 'test')
  await flush()
  assert.equal(off.calls.embed.length, 0)
  assert.equal(off.calls.update.length, 0)

  // 记录已并发删除(update → undefined):不同步语料,也不抛
  const gone = fakeDeps()
  gone.deps.store.memories.update = async () => undefined
  await embedAfterWrite(gone.deps, { id: 'm_4' }, '内容', 'test')
  await flush()
  assert.equal(gone.calls.upsert.length, 0)
})

test('embedAfterWrite:hidden/archived 不出站;隐私由路由决定(双写公开、只写内置隐私)', async () => {
  const d = fakeDeps()
  await embedAfterWrite(d.deps, { id: 'm_hidden', hidden: true }, 'HIDDEN', 'test')
  await embedAfterWrite(d.deps, { id: 'm_arch', status: 'archived' }, 'ARCHIVED', 'test')
  await flush()
  assert.deepEqual(d.calls.embed, [], 'hidden/archived 均不出站')
  assert.equal(d.calls.update.length, 0)

  // 隐私判定从本函数挪到路由:这里要证明"路由给几路就写几路",而不是自己再判一次。
  // 之前 skip 参数的做法有个坑——隐私记录被整条跳过,连内置那一套向量都没有。
  const routed = {
    ...d.deps,
    embedder: {
      model: 'external-model',
      available: async () => true,
      // 路由语义:公开两路(外部优先+内置),隐私只有内置
      embedChunksFor: async (workspaceId, text) => (workspaceId === '/priv'
        ? [{ model: 'local-model', chunks: [{ text, embedding: [0.5, 0.5] }] }]
        : [
          { model: 'external-model', chunks: [{ text, embedding: [1, 0] }] },
          { model: 'local-model', chunks: [{ text, embedding: [0, 1] }] },
        ]),
    },
  }
  await embedAfterWrite(routed, { id: 'm_pub', workspaceId: '/pub' }, 'PUBLIC', 'test')
  await embedAfterWrite(routed, { id: 'm_priv', workspaceId: '/priv' }, 'PRIVATE', 'test')
  await flush()
  const byId = new Map(d.calls.upsert.map((record) => [record.id, record]))
  const pub = byId.get('m_pub')
  assert.deepEqual(Object.keys(pub.vectors).sort(), ['external-model', 'local-model'], '公开记录两套向量都落盘(键不同)')
  assert.deepEqual(pub.vectors['external-model'].chunks[0].embedding, [1, 0])
  assert.deepEqual(pub.vectors['local-model'].chunks[0].embedding, [0, 1])
  const priv = byId.get('m_priv')
  assert.deepEqual(Object.keys(priv.vectors), ['local-model'], '隐私记录只存内置那一套')
})

test('写入入口只有 embedChunksFor:没有它的旧嵌入器不再被悄悄兜底去嵌正文(C2)', async () => {
  // 旧的 embedChunks(text) 没有工作区参数,靠"调用方都已过滤隐私"的注释兜底。
  // 现在它已删除:缺 embedChunksFor 的嵌入器只会让本轮不写向量(重嵌入补齐),
  // 绝不能退回到"不带工作区也能出站"的那条路——那正是隐私正文外发的口子。
  const legacyCalls = []
  const d = fakeDeps()
  d.deps.embedder = {
    model: 'legacy-model',
    available: async () => true,
    embedChunks: async (text) => {
      legacyCalls.push(text)
      return [{ text, embedding: [9, 9] }]
    },
  }
  await embedAfterWrite(d.deps, { id: 'm_legacy', workspaceId: '/pub' }, 'LEGACY', 'test')
  await flush()
  assert.deepEqual(legacyCalls, [], '没有工作区参数的旧入口不得被调用')
  assert.equal(d.calls.update.length, 0, '本轮不写向量:宁可缺,也不写错')
})

test('writeFileAtomic:成功覆盖、不留临时文件、内容逐字一致', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'util-atomic-'))
  try {
    const file = join(dir, 'SOUL.md')
    await writeFile(file, '旧内容', 'utf8')
    await writeFileAtomic(file, '新内容\n')
    assert.equal(await readFile(file, 'utf8'), '新内容\n', '内容被替换')
    const leftovers = (await readdir(dir)).filter((n) => n.includes('.tmp-'))
    assert.deepEqual(leftovers, [], '不该留下临时文件')
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
})

test('writeFileAtomic:目标不存在时也能建立(画像首写路径)', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'util-atomic-new-'))
  try {
    const file = join(dir, 'profile.md')
    await writeFileAtomic(file, '## 本人\n')
    assert.equal(await readFile(file, 'utf8'), '## 本人\n')
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
})

test('writeFileAtomic:写入失败时清掉临时文件,并把错误抛给调用方', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'util-atomic-fail-'))
  try {
    // 目标是一个**目录**:rename 到已存在的非空目录必然失败(EXDEV/EPERM/EISDIR 视平台)
    const target = join(dir, 'adir')
    await (await import('node:fs/promises')).mkdir(target)
    await writeFile(join(target, 'inner'), 'x', 'utf8') // 非空,确保 rename 不被允许
    await assert.rejects(() => writeFileAtomic(target, '内容'), '错误必须抛出去,不能静默')
    const leftovers = (await readdir(dir)).filter((n) => n.includes('.tmp-'))
    assert.deepEqual(leftovers, [], '失败路径也必须清掉半成品')
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
})

test('R26:配置路径展开 ~/…;光写 ~ 判非法;空串表示未配置', () => {
  const home = homedir()
  assert.deepEqual(expandUserPath(''), { path: '', invalid: false })
  assert.deepEqual(expandUserPath('   '), { path: '', invalid: false })
  assert.deepEqual(expandUserPath('~'), { path: '~', invalid: true })
  assert.deepEqual(expandUserPath('~/'), { path: '~/', invalid: true })
  assert.deepEqual(expandUserPath('~\\'), { path: '~\\', invalid: true })
  assert.deepEqual(expandUserPath('~/neural-mind-profile.md'), { path: join(home, 'neural-mind-profile.md'), invalid: false })
  assert.deepEqual(expandUserPath('~\\neural-mind-profile.md'), { path: join(home, 'neural-mind-profile.md'), invalid: false })
  assert.deepEqual(expandUserPath('/abs/path.md'), { path: '/abs/path.md', invalid: false })
  assert.equal(expandUserPath(undefined).path, '')
})

// ── P2-B 字素截断(旧实现按 UTF-16 下标 slice,会切坏字符)────────────────────

test('truncateChars:按字素切,不切出孤立代理对 / 断 ZWJ / 丢组合符', () => {
  // 1) 孤立代理对:旧实现 slice(0, 1) 只留高代理(渲染成 �),落盘后无法还原。
  const emoji = '😀😀😀'
  const first = truncateChars(emoji, 1)
  assert.ok(first.startsWith('😀'), `不能在代理对中间切:${JSON.stringify(first)}`)
  assert.equal(hasLoneSurrogate(first), false, '不得留下孤立代理对')
  assert.match(first, /\[截断,原 3 字符\]/)
  for (const n of [0, 1, 2, 3, 4]) {
    assert.equal(hasLoneSurrogate(truncateChars(emoji, n)), false, `n=${n} 也不得切出坏字符`)
  }

  // 2) ZWJ 序列:👨‍👩‍👧‍👦 是一个字素(11 个 UTF-16 码元);旧实现切在任意下标都会断字。
  const family = '\u{1F468}\u200D\u{1F469}\u200D\u{1F467}\u200D\u{1F466}'
  const familyCut = truncateChars(`${family}尾巴`, 1)
  assert.ok(familyCut.startsWith(family), '整个 ZWJ 簇必须一起保留')
  assert.equal(familyCut.includes('\u200d…'), false, '不得以 ZWJ 结尾(断开的字素簇)')

  // 3) 组合符:e + U+0301 是一个字素;旧实现 n=1 会切掉重音。
  const combining = 'e\u0301x'
  assert.ok(truncateChars(combining, 1).startsWith('e\u0301'), '组合符必须跟着基字符')
  assert.equal(truncateChars(combining, 1).startsWith('e…'), false, '不能只剩没有重音的 e')

  // 4) 语义:n 是字素数,不是 UTF-16 码元数;任意 n 覆盖不截断时原文原样返回。
  assert.equal(charCount(emoji), 3)
  assert.equal(toGraphemes(family).length, 1)
  assert.equal(truncateChars('短文本', 3), '短文本')
  assert.equal(truncateChars('短文本', 300), '短文本')
  assert.equal(truncatePlain(emoji, 1), '😀…', '短摘要同样按字素切,单个省略号')
  assert.equal(truncateChars(null, 5), '')
})

test('sliceSafe:切点挪到字素边界,且片段只会更短(长度预算不受影响)', () => {
  const family = '\u{1F468}\u200D\u{1F469}\u200D\u{1F467}'
  const text = `aa${family}bb`
  // family 👨‍👩‍👧 占 [2, 10):从 3 这种字符内部起切,必须挪到整个簇之外。
  assert.equal(sliceSafe(text, 3, 9).includes('\u200d'), false, '不得切出半个 ZWJ 簇')
  assert.equal(hasLoneSurrogate(sliceSafe(text, 2, 6)), false)
  // emoji 占两个码元:终点落在中间时后退一格,结果不会变长。
  const emojiText = '😀😀😀'
  for (let end = 1; end <= emojiText.length; end += 1) {
    const part = sliceSafe(emojiText, 0, end)
    assert.equal(hasLoneSurrogate(part), false, `end=${end} 不得切出孤立代理对`)
    assert.ok(part.length <= end, '片段只会更短')
  }
})

// ── P2-B 日界:统一本地时区(旧实现 recall 用 UTC、周回顾按 UTC 跨天)──────────

test('parseTimeWindow:ISO 日期按本地日界解释(UTC+8 下不是 UTC 零点)', () => withTz('Asia/Shanghai', () => {
  const day = parseTimeWindow('2026-11-27')
  // 本地 11-27 00:00:00.000 = UTC 11-26 16:00;旧实现从 11-27T00:00Z 起算,差 8 小时。
  assert.equal(new Date(day.from).getHours(), 0, '左端必须是本地零点')
  assert.equal(day.from, Date.parse('2026-11-26T16:00:00.000Z'))
  assert.equal(day.to, Date.parse('2026-11-27T15:59:59.999Z'))
  assert.equal(new Date(day.from).getDate(), 27)

  const range = parseTimeWindow('2026-12-31..2027-01-01')
  assert.equal(range.from, new Date(2026, 11, 31, 0, 0, 0, 0).getTime(), '跨年区间左端是本地零点')
  assert.equal(range.to, new Date(2027, 0, 2, 0, 0, 0, 0).getTime() - 1, '右端含最后一天末')

  // 相对窗口是滚动 N×24h,不受时区影响;坏格式仍返回 null。
  const w7 = parseTimeWindow('7d', Date.parse('2026-11-27T00:00:00.000Z'))
  assert.equal(w7.to - w7.from, 7 * 86_400_000)
  assert.equal(parseTimeWindow('胡说'), null)
}))

test('localDate:本地日历日,不是 UTC 切片', () => withTz('Asia/Shanghai', () => {
  // UTC 11-26 16:30 = 本地 11-27 00:30:UTC 切片会差一天。
  assert.equal(localDate('2026-11-26T16:30:00.000Z'), '2026-11-27')
  assert.notEqual(localDate('2026-11-26T16:30:00.000Z'), '2026-11-26')
  assert.equal(localDate(Date.parse('2026-11-26T15:59:59.999Z')), '2026-11-26', '本地前一天仍是前一天')
  assert.equal(localDate('坏时间'), '', '坏值不猜日期')
  assert.equal(localDate(undefined), localDate(Date.now()), '缺省 = 当前时刻')
}))
