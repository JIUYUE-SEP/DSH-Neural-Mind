/**
 * P2 注入标注(§14 / D5)服务端半:
 *  - `lib/feedback.js`:覆盖写、撤销、人工准确率、2000 条上限、store 异常不抛;
 *  - `injections` 动作:逐条明细(摘要 / 相关度 / 标注)、hitIds 退回、正文按需读取、
 *    环形缓冲裁剪与非法 limit;
 *  - 新动作 `annotateInjection` / `clearInjectionFeedback`:透传与「未接线」如实报错。
 *
 * 这里的路由用真的 `registerApi` 分发(只把宿主依赖替身化),不开整个插件:
 * 标注是纯观测数据,不该为了测它拖进 boot 的异步链。
 */
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { registerApi } from '../lib/api.js'
import { createFeedback } from '../lib/feedback.js'
import { createInjectionLog } from '../lib/injectionlog.js'
import { createSeenWorkspaceRegistry } from '../lib/workspace.js'
import { createFakeCtx, memoryTable } from './helpers.mjs'
import { domainSpec, globalState } from '../lib/schema.js'

// ── 替身 ────────────────────────────────────────────────────────────────────

/** 一个可手动放行的闸门:用来把某笔 `global.set` 卡在"落盘还没完成"。 */
function deferred() {
  let release
  const promise = new Promise((resolve) => { release = resolve })
  return { promise, release }
}

/**
 * store.global 的替身,语义对齐宿主:
 *  - `get()` 只返回**已提交**的内存值;
 *  - `set(value)` 在写链上排队,等一个微任务(默认实现)落盘后才改内存 —— 不再是"同步提交";
 *  - `gates[i]` 让第 i 笔 set 停在闸门上(模拟真实落盘中位 5.45ms),用于构造两笔读改写交错;
 *  - `onSet(index)` 在 set 被调用时同步回调:测试靠它确认"第一笔已经卡进慢 set",
 *    而不是靠 setTimeout 猜时序;
 *  - `failGet` / `failSet` 用来验"观测失败"分支。
 */
function fakeGlobal(initial = {}, { failGet = false, failSet = false, gates = [], onSet } = {}) {
  let state = initial
  let chain = Promise.resolve()
  const slot = {
    writes: 0,
    get() {
      if (failGet) throw new Error('global.get boom')
      return state
    },
    set(value) {
      const index = slot.writes
      slot.writes += 1
      onSet?.(index)
      if (failSet) return Promise.reject(new Error('global.set boom'))
      // 写链:上一笔提交之后才轮到自己(宿主就是这样保证 set 顺序的)
      const commit = chain.then(async () => {
        if (gates[index] !== undefined) await gates[index]
        state = value
      })
      chain = commit.then(() => {}, () => {})
      return commit
    },
    peek: () => state,
  }
  return slot
}

function captureLogger() {
  const messages = []
  const push = (message) => messages.push(String(message))
  return { messages, info: push, warn: push, error: push, debug: push }
}

/** 最小记忆:注入明细只读 `content`,其余字段不参与。 */
function record(id, content) {
  return { id, content }
}

/** 与 api-console 同形的同源 JSON 请求替身。 */
function fakeReqRes(body) {
  const req = {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'x-neural-mind-client': '1' },
    listeners: {},
    on(event, cb) { this.listeners[event] = cb },
    destroy() {},
  }
  const res = {
    status: 0,
    body: '',
    writeHead(status) { this.status = status },
    end(text) { this.body = text },
  }
  process.nextTick(() => {
    req.listeners.data?.(Buffer.from(JSON.stringify(body)))
    req.listeners.end?.()
  })
  return { req, res }
}

/**
 * 只挂 `/neural-mind/api` 的最小宿主:依赖按需给,没给的保持 undefined
 * (正好也覆盖「feedback 未接线」)。
 */
function bootRoute({ store, injectionLog, feedback } = {}) {
  let route = null
  const logger = captureLogger()
  const webServer = { register: (definition) => { route = definition; return () => {} } }
  const ctx = { get: (name) => (name === 'webServer' ? webServer : undefined) }
  registerApi({ ctx, cfg: {}, store, injectionLog, feedback, logger })
  assert.equal(typeof route?.handler, 'function', '路由已注册')
  return async (body) => {
    const { req, res } = fakeReqRes(body)
    await route.handler(req, res)
    return { status: res.status, body: JSON.parse(res.body) }
  }
}

// ── feedback 模块 ────────────────────────────────────────────────────────────

test('feedback:标注可读回,同一 key 覆盖不追加,verdict=null 撤销后统计归零', async () => {
  const global = fakeGlobal({ version: 1, onboardedAt: '2026-01-01T00:00:00.000Z' })
  const fb = createFeedback({ store: { global }, logger: captureLogger() })
  assert.deepEqual(fb.read(), {})
  assert.equal(fb.verdictOf('t1', 'm1'), null)

  const first = await fb.annotate({ ts: 't1', recordId: 'm1', verdict: 'useful' })
  assert.deepEqual(first, { ok: true, stats: { useful: 1, useless: 0, total: 1, accuracy: 1 }, persisted: true })
  assert.deepEqual(fb.read(), { 't1|m1': 'useful' })
  assert.equal(fb.verdictOf('t1', 'm1'), 'useful')
  // 落盘:key = `ts|recordId`;global 里别的字段原样保留(标注不是 global 的唯一写者)
  assert.deepEqual(global.peek().injectionFeedback, { 't1|m1': 'useful' })
  assert.equal(global.peek().onboardedAt, '2026-01-01T00:00:00.000Z')

  const override = await fb.annotate({ ts: 't1', recordId: 'm1', verdict: 'useless' })
  assert.equal(override.ok, true)
  assert.equal(override.stats.total, 1, '同一 key 是覆盖,不是追加第二行')
  assert.equal(override.stats.useless, 1)
  assert.equal(fb.verdictOf('t1', 'm1'), 'useless')

  const undo = await fb.annotate({ ts: 't1', recordId: 'm1', verdict: null })
  assert.deepEqual(undo.stats, { useful: 0, useless: 0, total: 0, accuracy: 0 })
  assert.equal(fb.verdictOf('t1', 'm1'), null)
  assert.deepEqual(fb.read(), {})
  assert.deepEqual(global.peek().injectionFeedback, {}, '撤销后盘上也不留这条')
  assert.equal(global.peek().onboardedAt, '2026-01-01T00:00:00.000Z', '撤销只删标注,不碰其它 global 字段')
})

test('feedback:accuracy = useful/(useful+useless),无标注为 0,保留 3 位小数', async () => {
  const fb = createFeedback({ store: { global: fakeGlobal({}) }, logger: captureLogger() })
  assert.deepEqual(fb.stats(), { useful: 0, useless: 0, total: 0, accuracy: 0 }, '没有标注时不准除零')
  await fb.annotate({ ts: 't', recordId: 'a', verdict: 'useful' })
  assert.equal(fb.stats().accuracy, 1, '全标有用 = 1')
  await fb.annotate({ ts: 't', recordId: 'b', verdict: 'useless' })
  assert.equal(fb.stats().accuracy, 0.5, '对半 = 0.5')
  await fb.annotate({ ts: 't', recordId: 'c', verdict: 'useless' })
  assert.deepEqual(fb.stats(), { useful: 1, useless: 2, total: 3, accuracy: 0.333 }, '1/3 收敛到 3 位小数')
  await fb.annotate({ ts: 't', recordId: 'b', verdict: 'useful' })
  assert.equal(fb.stats().accuracy, 0.667, '改主意后重算(2/3)')
})

test('feedback:2000 条上限,超出按 ts 最旧丢弃(不是按写入顺序)', async () => {
  const global = fakeGlobal({})
  const fb = createFeedback({ store: { global }, logger: captureLogger() })
  const tsOf = (ms) => new Date(Date.UTC(2026, 0, 1, 0, 0, 0, ms)).toISOString()
  // 先写 ts=1..2000(最旧的那批先写进 Map)。之后插入 ts=0:它是最旧的,应被立刻丢掉;
  // 再插入 ts=2001 时,被丢的必须是现存里 ts 最小的 1,而不是最早写进 Map 的 2000——
  // 这一条区分「按 ts 淘汰」和「按写入顺序淘汰」。
  for (let i = 2000; i >= 1; i -= 1) await fb.annotate({ ts: tsOf(i), recordId: 'm', verdict: 'useful' })
  assert.equal(Object.keys(fb.read()).length, 2000, '正好 2000 条不裁剪')

  // 此时再插入一条 ts 比现有全部都旧的:应被"最旧优先"的规则立刻丢掉(它自己就是最旧的)
  await fb.annotate({ ts: tsOf(0), recordId: 'm', verdict: 'useful' })
  const keys = Object.keys(fb.read())
  assert.equal(keys.length, 2000, '超出上限后仍保持 2000 条')
  assert.equal(keys.includes(`${tsOf(0)}|m`), false, 'ts 最旧的那条被丢弃')
  assert.equal(keys.includes(`${tsOf(2000)}|m`), true, '最新 ts 还在')

  // 再插一条 ts 最新的:丢的必须是现存里 ts 最小的(1),不是"最早写进内存的"(2000)
  await fb.annotate({ ts: tsOf(2001), recordId: 'm', verdict: 'useful' })
  const after = Object.keys(fb.read())
  assert.equal(after.length, 2000)
  assert.equal(after.includes(`${tsOf(2001)}|m`), true, '新标注保留')
  assert.equal(after.includes(`${tsOf(1)}|m`), false, '现存里 ts 最旧的被丢')
  assert.equal(after.includes(`${tsOf(2000)}|m`), true, '先写但 ts 新的不能丢')
  assert.equal(Object.keys(global.peek().injectionFeedback).length, 2000, '落盘同步裁剪,不是只裁内存')
})

test('feedback:store.global 缺席 / get 或 set 抛错都不 reject,内存镜像照常可读,并如实回 ok:false', async () => {
  const cases = [
    // [说明, store 替身, 这一笔能不能落盘]
    ['store 缺席', undefined, false],
    ['global 缺席', {}, false],
    ['get 返回 null', { global: { get: () => null, set: async () => {} } }, true],
    ['get 抛错', { global: fakeGlobal({}, { failGet: true }) }, false],
    ['set 抛错', { global: fakeGlobal({ version: 1 }, { failSet: true }) }, false],
    ['set 同步抛错', { global: { get: () => ({ version: 1 }), set: () => { throw new Error('sync boom') } } }, false],
  ]
  for (const [label, store, saved] of cases) {
    const logger = captureLogger()
    const fb = createFeedback({ store, logger })
    const result = await fb.annotate({ ts: 't', recordId: 'm', verdict: 'useful' })
    // 0.7.0 复审:落盘失败必须回 ok:false(以前一律 ok:true,用户以为存住了,重启全丢)。
    assert.equal(result.ok, saved, `${label}: 是否落盘成功`)
    if (saved) {
      assert.deepEqual(result.stats, { useful: 1, useless: 0, total: 1, accuracy: 1 }, label)
      assert.equal(result.persisted, true, `${label}: 落盘成功要显式 persisted:true`)
    } else {
      assert.equal(result.error, '标注未保存(磁盘写入失败,重启后会丢失)', `${label}: 失败要说清后果`)
      assert.equal(result.persisted, false, `${label}: 已接受但未落盘要显式 persisted:false`)
    }
    // 不管落盘成败,内存镜像都照常更新:用户这一眼要看到自己点了什么
    assert.equal(fb.verdictOf('t', 'm'), 'useful', `${label}: 内存镜像照常可读`)
    assert.deepEqual(fb.read(), { 't|m': 'useful' }, label)
    if (!saved) {
      assert.ok(logger.messages.some((message) => message.includes('标注')), `${label}: 观测失败留了一行日志`)
    }
  }
})

test('落盘失败:annotate / clear 回 ok:false 并明说重启会丢,但内存镜像照样更新', async () => {
  const global = fakeGlobal({ version: 1 }, { failSet: true })
  const fb = createFeedback({ store: { global }, logger: captureLogger() })

  const annotated = await fb.annotate({ ts: 't1', recordId: 'm1', verdict: 'useless' })
  // 客户端按显式 persisted 标志识别"内存已改、只是没落盘",不再匹配中文错误后缀。
  assert.deepEqual(annotated, { ok: false, error: '标注未保存(磁盘写入失败,重启后会丢失)', persisted: false })
  assert.deepEqual(fb.read(), { 't1|m1': 'useless' }, '内存镜像仍要更新:用户这一眼还能看到自己点了什么')
  assert.equal(fb.verdictOf('t1', 'm1'), 'useless')
  assert.deepEqual(fb.stats(), { useful: 0, useless: 1, total: 1, accuracy: 0 }, '统计照常计入这一票')
  assert.equal(global.peek().injectionFeedback, undefined, '盘上确实没写进去(失败是真的)')

  const cleared = await fb.clear()
  assert.deepEqual(cleared, { ok: false, error: '清空未保存(磁盘写入失败,重启后会丢失)', removed: 1, persisted: false })
  assert.deepEqual(fb.read(), {}, '清空同理:内存已清,只是没落盘')
})

test('竞态:标注落盘在途时记录工作区,两个字段都不丢(旧的 get→{...}→set 会整份覆盖)', async () => {
  const gate = deferred()
  const firstSet = deferred()
  const global = fakeGlobal(
    { version: 1, onboardedAt: '2026-11-01T00:00:00.000Z' },
    { gates: [gate.promise], onSet: (index) => { if (index === 0) firstSet.release() } },
  )
  const logger = captureLogger()
  const feedback = createFeedback({ store: { global }, logger })
  const noteWorkspace = createSeenWorkspaceRegistry({ store: { global }, logger })

  // 第一笔(标注)卡在慢 set 里;此时另一处(工作区登记)也来做读改写。
  const annotated = feedback.annotate({ ts: '2026-11-27T00:00:00.000Z', recordId: 'm_race', verdict: 'useful' })
  const noted = noteWorkspace({ id: '/repo/a', label: 'a' })
  // 等"第一笔真的进了 set"再放行:不靠 setTimeout 猜时序
  await firstSet.promise
  gate.release()

  assert.equal((await annotated).ok, true)
  await noted
  // 旧写法(链外先 get、再排队 set)在这里会丢掉 injectionFeedback:第二笔读到的 base 是
  // 第一笔落盘前的旧值,它的 set 排在第一笔之后整份写回,后写覆盖先写。
  assert.deepEqual(global.peek().injectionFeedback, { '2026-11-27T00:00:00.000Z|m_race': 'useful' }, '标注不能丢')
  assert.deepEqual(global.peek().seenWorkspaces.map((w) => w.id), ['/repo/a'], '工作区登记也不能丢')
  assert.equal(global.peek().onboardedAt, '2026-11-01T00:00:00.000Z', '两笔都没碰别人的字段')
})


test('feedback:懒加载已有标注,写入保留 global 其它字段,clear 只清标注', async () => {
  const global = fakeGlobal({
    version: 1,
    seenWorkspaces: [{ id: 'ws-a', label: 'a' }],
    injectionFeedback: { 'old|m': 'useless', 'junk|m': 'maybe' },
  })
  const fb = createFeedback({ store: { global }, logger: captureLogger() })
  assert.deepEqual(fb.read(), { 'old|m': 'useless' }, '只认 useful / useless,脏值按未标注')
  assert.equal(global.writes, 0, 'read() 懒加载不写盘')

  await fb.annotate({ ts: 'new', recordId: 'm', verdict: 'useful' })
  assert.deepEqual(global.peek().injectionFeedback, { 'old|m': 'useless', 'new|m': 'useful' }, '旧标注与其它字段都在')
  assert.deepEqual(global.peek().seenWorkspaces, [{ id: 'ws-a', label: 'a' }])

  const cleared = await fb.clear()
  assert.deepEqual(cleared, { ok: true, removed: 2, persisted: true })
  assert.deepEqual(global.peek().injectionFeedback, {}, '用户显式清空')
  assert.deepEqual(global.peek().seenWorkspaces, [{ id: 'ws-a', label: 'a' }], '清空只清标注')
})

test('feedback:非法入参如实报错(不抛),统计不受影响', async () => {
  const fb = createFeedback({ store: { global: fakeGlobal({}) }, logger: captureLogger() })
  const rejected = [
    [undefined, /ts/],
    [null, /ts/],
    [{ recordId: 'm1', verdict: 'useful' }, /ts/],
    [{ ts: '', recordId: 'm1', verdict: 'useful' }, /ts/],
    [{ ts: 't', verdict: 'useful' }, /recordId/],
    [{ ts: 't', recordId: '', verdict: 'useful' }, /recordId/],
    [{ ts: 't', recordId: 'm', verdict: 'useful ' }, /verdict/],
    [{ ts: 't', recordId: 'm' }, /verdict/],
  ]
  for (const [params, pattern] of rejected) {
    const result = await fb.annotate(params)
    assert.equal(result.ok, false, `入参 ${JSON.stringify(params)} 应被拒`)
    assert.match(result.error, pattern)
  }
  assert.equal(fb.stats().total, 0)
})

// ── injections 动作 ──────────────────────────────────────────────────────────

test('injections:紧凑 items 用相关度 r(不是排序分 s);记录已不在时 excerpt 为空且整行保留', async () => {
  const store = { memories: memoryTable(), hotbuffer: memoryTable() }
  store.memories.put('mem_1', record('mem_1', '用 pnpm 管理 workspace 依赖'))
  const injectionLog = createInjectionLog({ max: 60 })
  const ts = '2026-11-26T03:00:00.000Z'
  injectionLog.record({
    ts,
    mode: 'inject',
    records: 2,
    chars: 88,
    hitIds: ['mem_1', 'mem_gone'],
    items: [
      { id: 'mem_1', r: 0.8123, s: 9.5, c: 0.8, e: 0, src: 'user', k: 'fact' },
      { id: 'mem_gone', r: 0.61, s: 8.2, c: 0.5, e: 0, src: 'assistant', k: 'lesson' },
    ],
  })
  const call = bootRoute({ store, injectionLog })

  const { status, body } = await call({ action: 'injections', limit: 8 })
  assert.equal(status, 200)
  assert.equal(body.ok, true)
  assert.equal(body.rows.length, 1)
  const row = body.rows[0]
  // 原有字段一个不少
  assert.equal(row.ts, ts)
  assert.equal(row.mode, 'inject')
  assert.equal(row.reason, null)
  assert.equal(row.records, 2)
  assert.equal(row.chars, 88)
  assert.deepEqual(row.hitIds, ['mem_1', 'mem_gone'])
  assert.deepEqual(row.items.map((item) => item.id), ['mem_1', 'mem_gone'])
  assert.equal(row.items[0].score, 0.8123, '取相关度 r;s=9.5 是排序总分,面板不显示它')
  assert.equal(row.items[0].excerpt, '用 pnpm 管理 workspace 依赖')
  assert.equal(row.items[1].excerpt, '', '记录不在了:空摘要,不报错')
  assert.equal(row.items[0].verdict, null)
  assert.deepEqual(body.feedback, { useful: 0, useless: 0, total: 0, accuracy: 0 }, '还没有人标注')
})

test('injections:没有紧凑 items 的老行退回 hitIds(score=null);热缓冲记录也能取到摘要', async () => {
  const store = { memories: memoryTable(), hotbuffer: memoryTable() }
  store.hotbuffer.put('hot_1', { id: 'hot_1', content: '本轮对话里的片段' })
  const injectionLog = createInjectionLog({ max: 60 })
  injectionLog.record({ ts: '2026-11-26T03:01:00.000Z', mode: 'inject', records: 1, chars: 20, hitIds: ['hot_1', 'mem_gone'] })
  const call = bootRoute({ store, injectionLog })

  const body = (await call({ action: 'injections' })).body
  assert.deepEqual(body.rows[0].items, [
    { id: 'hot_1', score: null, excerpt: '本轮对话里的片段', verdict: null },
    { id: 'mem_gone', score: null, excerpt: '', verdict: null },
  ])
})

test('injections:excerpt 截到 160 字符,长正文不整段下发', async () => {
  const long = '甲'.repeat(300)
  const store = { memories: memoryTable(), hotbuffer: memoryTable() }
  store.memories.put('mem_long', record('mem_long', long))
  const injectionLog = createInjectionLog({ max: 60 })
  injectionLog.record({
    ts: '2026-11-26T03:02:00.000Z',
    mode: 'inject',
    records: 1,
    chars: 300,
    hitIds: ['mem_long'],
    items: [{ id: 'mem_long', r: 0.9, s: 9, c: 0.9, e: 0, src: 'user', k: 'fact' }],
  })
  const body = (await bootRoute({ store, injectionLog })({ action: 'injections' })).body
  const excerpt = body.rows[0].items[0].excerpt
  assert.ok(excerpt.startsWith('甲'.repeat(160)), '保留正文前 160 字符')
  assert.ok(excerpt.length < long.length, '不是整段正文')
})

test('injections:limit 小于日志条数正常裁剪;非法 limit 回默认;最新在前;环形缓冲裁剪不报错', async () => {
  const store = { memories: memoryTable(), hotbuffer: memoryTable() }
  const injectionLog = createInjectionLog({ max: 60 })
  for (let i = 1; i <= 5; i += 1) {
    injectionLog.record({ ts: `2026-11-26T03:0${i}:00.000Z`, mode: 'skip', reason: 'no-hits' })
  }
  const call = bootRoute({ store, injectionLog })

  const small = (await call({ action: 'injections', limit: 2 })).body
  assert.equal(small.ok, true)
  assert.deepEqual(small.rows.map((row) => row.ts), ['2026-11-26T03:05:00.000Z', '2026-11-26T03:04:00.000Z'], '最新在前')
  for (const bad of [0, 'abc', null, undefined, 2.9]) {
    const body = (await call({ action: 'injections', limit: bad })).body
    assert.equal(body.ok, true, `limit=${String(bad)} 不报错`)
    if (bad === 2.9) assert.equal(body.rows.length, 2, '小数向下取整')
    else assert.equal(body.rows.length, 5, `limit=${String(bad)} 回默认 30(日志只有 5 条,不补齐、不报错)`)
  }
  const huge = (await call({ action: 'injections', limit: 999 })).body
  assert.equal(huge.ok, true)
  assert.equal(huge.rows.length, 5, '夹紧到 60 后仍少于日志条数时正常返回')

  // 环形缓冲裁剪:日志最多 3 条,按 limit=60 请求只回 3 条
  const clippedLog = createInjectionLog({ max: 3 })
  for (let i = 1; i <= 6; i += 1) clippedLog.record({ ts: `2026-11-26T04:0${i}:00.000Z`, mode: 'skip', reason: 'no-hits' })
  const clipped = (await bootRoute({ store, injectionLog: clippedLog })({ action: 'injections', limit: 60 })).body
  assert.equal(clipped.ok, true)
  assert.equal(clipped.rows.length, 3, '缓冲裁剪后 rows 少于 limit 不算错')
  assert.equal(clipped.rows[0].ts, '2026-11-26T04:06:00.000Z')
})

// ── 新动作:标注 / 清空 ──────────────────────────────────────────────────────

test('annotateInjection:标注后 items.verdict 与 feedback 统计一起变化;null 撤销;clear 归零', async () => {
  const store = { memories: memoryTable(), hotbuffer: memoryTable() }
  store.memories.put('mem_1', record('mem_1', '第一条'))
  store.memories.put('mem_2', record('mem_2', '第二条'))
  const injectionLog = createInjectionLog({ max: 60 })
  const ts = '2026-11-26T03:03:00.000Z'
  injectionLog.record({
    ts,
    mode: 'inject',
    records: 2,
    chars: 40,
    hitIds: ['mem_1', 'mem_2'],
    items: [
      { id: 'mem_1', r: 0.8, s: 8, c: 0.8, e: 0, src: 'user', k: 'fact' },
      { id: 'mem_2', r: 0.7, s: 7, c: 0.7, e: 0, src: 'user', k: 'lesson' },
    ],
  })
  const feedback = createFeedback({ store: { global: fakeGlobal({}) }, logger: captureLogger() })
  const call = bootRoute({ store, injectionLog, feedback })

  const annotated = await call({ action: 'annotateInjection', ts, recordId: 'mem_1', verdict: 'useful' })
  assert.equal(annotated.status, 200)
  assert.deepEqual(annotated.body, { ok: true, stats: { useful: 1, useless: 0, total: 1, accuracy: 1 }, persisted: true })

  const reread = (await call({ action: 'injections' })).body
  assert.deepEqual(reread.rows[0].items.map((item) => item.verdict), ['useful', null], '标注回读进这一轮的明细')
  assert.deepEqual(reread.feedback, { useful: 1, useless: 0, total: 1, accuracy: 1 })

  await call({ action: 'annotateInjection', ts, recordId: 'mem_2', verdict: 'useless' })
  const both = (await call({ action: 'injections' })).body
  assert.deepEqual(both.rows[0].items.map((item) => item.verdict), ['useful', 'useless'])
  assert.equal(both.feedback.accuracy, 0.5)

  const undone = await call({ action: 'annotateInjection', ts, recordId: 'mem_1', verdict: null })
  assert.equal(undone.body.stats.total, 1, '撤销一条')
  assert.equal((await call({ action: 'injections' })).body.rows[0].items[0].verdict, null)

  const cleared = await call({ action: 'clearInjectionFeedback' })
  assert.deepEqual(cleared, { status: 200, body: { ok: true, removed: 1, persisted: true } })
  const after = (await call({ action: 'injections' })).body
  assert.deepEqual(after.feedback, { useful: 0, useless: 0, total: 0, accuracy: 0 })
  assert.deepEqual(after.rows[0].items.map((item) => item.verdict), [null, null])
})

test('annotateInjection:参数非法回 {ok:false,error}(HTTP 200,不 500)', async () => {
  const store = { memories: memoryTable(), hotbuffer: memoryTable() }
  const feedback = createFeedback({ store: { global: fakeGlobal({}) }, logger: captureLogger() })
  const call = bootRoute({ store, injectionLog: createInjectionLog(), feedback })

  const rejected = [
    [{ action: 'annotateInjection', recordId: 'm1', verdict: 'useful' }, /ts/],
    [{ action: 'annotateInjection', ts: '2026-11-26T03:00:00.000Z', verdict: 'useful' }, /recordId/],
    [{ action: 'annotateInjection', ts: '2026-11-26T03:00:00.000Z', recordId: 'm1', verdict: 'yes' }, /verdict/],
    [{ action: 'annotateInjection', ts: '2026-11-26T03:00:00.000Z', recordId: 'm1' }, /verdict/],
  ]
  for (const [payload, pattern] of rejected) {
    const { status, body } = await call(payload)
    assert.equal(status, 200, `${JSON.stringify(payload)} 不该是 500`)
    assert.equal(body.ok, false)
    assert.match(body.error, pattern)
  }
  assert.deepEqual((await call({ action: 'injections' })).body.feedback, { useful: 0, useless: 0, total: 0, accuracy: 0 }, '被拒的标注不留痕')
})

test('annotateInjection / clearInjectionFeedback:feedback 未接线时如实报错,injections 照常工作', async () => {
  const store = { memories: memoryTable(), hotbuffer: memoryTable() }
  const injectionLog = createInjectionLog({ max: 60 })
  injectionLog.record({ ts: '2026-11-26T03:04:00.000Z', mode: 'skip', reason: 'no-hits' })
  const call = bootRoute({ store, injectionLog }) // 不传 feedback

  for (const action of ['annotateInjection', 'clearInjectionFeedback']) {
    const { status, body } = await call({ action })
    assert.equal(status, 200, `${action} 不 500`)
    assert.deepEqual(body, { ok: false, error: '标注未接线' })
  }
  const log = (await call({ action: 'injections' })).body
  assert.equal(log.ok, true, '注入日志不受标注未接线影响')
  assert.deepEqual(log.rows[0].items, [], 'skip 行没有条目')
  assert.deepEqual(log.feedback, { useful: 0, useless: 0, total: 0, accuracy: 0 })
})

/**
 * 跨重启:标注写进 global 之后要经过宿主 open 的 schema 解析。
 * 这一条走真实 `globalState`,而不是 fakeGlobal 的直通——0.7.0 的事故正是
 * 「fake 不跑 schema」让"写了没声明"在 598 条测试里全绿。
 */
test('跨重启:标注经过 globalState 解析后仍能被读回(漏声明会在这里红)', async () => {
  const global = fakeGlobal({ version: 1, onboardedAt: '2026-11-01T00:00:00.000Z' })
  const feedback = createFeedback({ store: { global }, logger: captureLogger() })
  const verdict = await feedback.annotate({ ts: '2026-11-27T00:00:00.000Z', recordId: 'm_restart', verdict: 'useful' })
  assert.equal(verdict.ok, true)
  assert.equal(feedback.verdictOf('2026-11-27T00:00:00.000Z', 'm_restart'), 'useful')

  // 宿主的 open:用真实 schema 解析落盘值(zod 会 strip 未声明的键)
  const reopened = globalState.parse(global.peek())
  assert.equal(
    Object.hasOwn(reopened, 'injectionFeedback'),
    true,
    '标注字段没在 globalState 声明 → 重启后被 strip',
  )

  // 新一代实例读到的是解析后的值,而不是丢了标注的空对象
  const next = createFeedback({ store: { global: fakeGlobal(reopened) }, logger: captureLogger() })
  assert.equal(next.verdictOf('2026-11-27T00:00:00.000Z', 'm_restart'), 'useful', '重启后标注必须还在')
  assert.deepEqual(next.stats(), { useful: 1, useless: 0, total: 1, accuracy: 1 })
})

/**
 * fake storage 的门禁自检:它的 `open` 必须和宿主一样用 `spec.global.schema` 解析 global 槽。
 *
 * 不跑 schema 的替身会制造一个盲区:字段写进去、测试读得到,只有真实 open/热重建才把它 strip 掉
 * ——0.7.0 的 `injectionFeedback` 事故就是这么在 617 条测试里全绿的。
 */
test('fake storage 的 open 真的跑 spec.global.schema:未声明的键在 open 时被 strip', async () => {
  const fake = createFakeCtx()
  const first = await fake.fakeStorageDomain.open(domainSpec())
  await first.global.set({ version: 1, onboardedAt: '2026-11-01T00:00:00.000Z', notDeclared: 1 })
  await first.close()

  const reopened = await fake.fakeStorageDomain.open(domainSpec())
  const global = reopened.global.get()
  assert.equal(Object.hasOwn(global, 'notDeclared'), false, 'open 不跑 schema 的话这个键会一直留着')
  assert.equal(global.onboardedAt, '2026-11-01T00:00:00.000Z', '声明的字段跨 open 原样保留')
  await reopened.close()
})

/**
 * global 槽对账(0.7.0 复审门禁):凡**写进** `store.global` 的字段名,都必须先在 `globalState` 里声明。
 *
 * 为什么需要这条:zod 默认 strip 未声明的键,漏声明不报错、不抛异常,只是每次 open(含热重建)
 * 把字段从内存态剥掉,随后任意一次 global 写(每回合的工作区登记就够)再把剥离后的对象整份写回,
 * 盘上那份一起没——用户点了半天的标注白点,全程无报错。`test/schema.test.mjs` 逐字段断言了
 * 「声明了就保留」,但**没写却忘了声明**这种顺序错误只有这份写侧清单能抓到。
 *
 * 清单是手工 grep 出来的写点,加/删 global 字段时必须同步改这里(否则门禁会漏):
 *  - `version`            — `lib/schema.js` 的 `global.initial` + `lib/index.js` 首启引导
 *  - `onboardedAt`        — `lib/index.js` 首启引导(写完就不再写)
 *  - `seenWorkspaces`     — `lib/workspace.js` 的 `noteWorkspace`(每回合,走 globalstate)
 *  - `sourceRemapVersion` — `lib/index.js` R13b 旧记录来源回填
 *  - `migratedDomains`    — `lib/store.js` 域迁移标记
 *  - `injectionFeedback`  — `lib/feedback.js` 的 `persist`
 *
 * 只查"写了没声明"这个方向;schema 多声明一个字段不算错(读侧向后兼容,老 profile 也可能有)。
 */
const GLOBAL_WRITE_FIELDS = [
  ['version', 'lib/schema.js global.initial + lib/index.js 首启引导'],
  ['onboardedAt', 'lib/index.js 首启引导'],
  ['seenWorkspaces', 'lib/workspace.js noteWorkspace'],
  ['sourceRemapVersion', 'lib/index.js R13b 回填'],
  ['injectionFeedback', 'lib/feedback.js persist'],
]

test('global 对账:每个写进 store.global 的字段都在 globalState.shape 里声明', () => {
  const declared = new Set(Object.keys(globalState.shape))
  const missing = GLOBAL_WRITE_FIELDS
    .filter(([field]) => !declared.has(field))
    .map(([field, where]) => `${field}(${where})`)
  assert.deepEqual(
    missing,
    [],
    `这些字段写进了 global 却没在 globalState 声明,open 时会被 strip、随后被整份写回抹掉:${missing.join('、')}`,
  )
})
