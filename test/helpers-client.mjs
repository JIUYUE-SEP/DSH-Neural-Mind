/**
 * 浏览器半(v1.15 记忆控制台)共享测试基建。
 *
 * 从旧 `test/client.test.mjs` 抽出(该文件在重设计期间已移到 `.scratch/ui-redesign/`
 * 作为面板测试的移植来源),供各面板测试文件共用:
 *  - `reactStub()` / `loadClientFactory()`:载入源码入口,复刻打包器行为;
 *  - `createHarness()`:带状态迷你 hooks 运行时(useState 触发重渲染、useEffect 按依赖比较);
 *  - `collectText` / `renderTree` / `collectByProp` / `findByText`:遍历渲染树;
 *  - `makeFetchRouter()`:按 action 路由的 fetch 替身,记录调用;
 *  - `mountMemoryPage()`:一键装配假 ctx + 挂载整页(含 overview 请求)。
 *
 * 渲染器约定见 components.js:组合组件的 children 走 props(不是第三参数)。
 */
import { readFileSync } from 'node:fs'

/** React 替身:同步求值函数组件,hooks 简化实现。 */
export function reactStub() {
  return {
    createElement: (type, props, ...children) => ({ type, props: props ?? {}, children }),
    useState: (v) => [typeof v === 'function' ? v() : v, () => {}],
    useEffect: () => {},
    useCallback: (fn) => fn,
    useSyncExternalStore: (subscribe, getSnapshot) => getSnapshot(),
  }
}

let importSeq = 0

/**
 * 载入客户端模块定义,返回与宿主 `module.exports` 同形的对象。
 * 读的是源码入口 `lib/client/index.js`,不是构建产物 `lib/client.js`
 * (产物契约由 `test/client-bundle.test.mjs` 覆盖)。
 * 绕模块缓存的键用自增序号:同毫秒两次 import 会命中同一 URL(全量跑时偶发假红)。
 */
export function loadClientFactory() {
  importSeq += 1
  return import(`../lib/client/index.js?seq=${importSeq}`).then((mod) => ({
    id: mod.definition.id,
    inject: mod.inject,
    factory: (require) => {
      mod.definition.factory(require)
      return { apply: mod.apply, inject: mod.inject }
    },
  }))
}

/** 收集渲染树里的文本节点。 */
export function collectText(node, out = []) {
  if (node === null || node === undefined || typeof node === 'boolean') return out
  if (typeof node === 'string' || typeof node === 'number') { out.push(String(node)); return out }
  if (Array.isArray(node)) { for (const child of node) collectText(child, out); return out }
  if (typeof node === 'object' && node.children !== undefined) collectText(node.children, out)
  return out
}

/** 迷你渲染器:react 替身的 createElement 只造元素,这里把函数组件展开成纯元素。 */
export function renderTree(node) {
  if (node === null || node === undefined || typeof node === 'boolean') return null
  if (typeof node === 'string' || typeof node === 'number') return node
  if (Array.isArray(node)) return node.map(renderTree)
  if (typeof node === 'object' && typeof node.type === 'function') return renderTree(node.type(node.props ?? {}))
  if (typeof node === 'object') return { ...node, children: renderTree(node.children) }
  return null
}

/** 收集带指定 prop 的节点。 */
export function collectByProp(node, prop, out = []) {
  if (node === null || node === undefined || typeof node !== 'object') return out
  if (Array.isArray(node)) { for (const child of node) collectByProp(child, prop, out); return out }
  if (node.props !== undefined && node.props[prop] !== undefined) out.push(node)
  if (node.children !== undefined) collectByProp(node.children, prop, out)
  return out
}

/** 找到 children 里直接含某段文本的节点(按钮/标签)。 */
export function findByText(node, text, out = []) {
  if (node === null || node === undefined || typeof node !== 'object') return out
  if (Array.isArray(node)) { for (const child of node) findByText(child, text, out); return out }
  if (Array.isArray(node.children) && node.children.includes(text)) out.push(node)
  if (node.children !== undefined) findByText(node.children, text, out)
  return out
}

/**
 * 带状态的迷你 hooks 运行时:useState 触发重渲染,useEffect/useCallback 按依赖比较。
 * 槽位按「实例路径 + 组件类型」分组(等价 React 的 per-fiber):纯路径会在
 * "同一位置条件切换组件"时串槽,纯组件函数又会把同函数多实例(多个 Group)串在一起。
 *
 * effect 生命周期(2026-12-16 补,之前只调用 fn() 并丢弃返回值):
 *  - useEffect 的返回值当 cleanup;依赖变了先执行旧 cleanup 再跑新 effect;
 *  - 一轮渲染里某个槽位没再被访问 = 对应组件已卸载(条件分支切走、页签切换、列表删项),
 *    卸载时执行 effect cleanup 与 useSyncExternalStore 的 unsubscribe;
 *  - `unmount()` 显式卸载整棵树。搞坏防竞态的 cleanup(例如把 `seq.current += 1` 删掉)
 *    或泄漏监听,现在会被真实源码测试抓到。
 */
export function createHarness() {
  const slotsByPath = new Map()
  let current = null
  let currentPath = 'root'
  let invoke = null
  let currentTree = null
  let rendering = false
  let pendingNotify = false
  let passSeq = 0
  /** 已接上的外部订阅(断言"组件真的订阅了",以及未订阅时 notify 不生效)。 */
  const storeSlots = []
  const shallow = (a, b) => Array.isArray(a) && Array.isArray(b) && a.length === b.length && a.every((v, i) => Object.is(v, b[i]))
  const slotsFor = () => {
    const key = `${currentPath}::${current?.name ?? 'anon'}`
    let entry = slotsByPath.get(key)
    if (entry === undefined) { entry = { slots: [], cursor: 0, pass: passSeq }; slotsByPath.set(key, entry) }
    entry.pass = passSeq
    return entry
  }
  /** 执行一个组件的全部清理(effect cleanup 后取消外部订阅);槽位先置空,防止 cleanup 重入时重复执行。 */
  const cleanupEntry = (entry) => {
    for (const slot of entry.slots) {
      if (slot === undefined || slot.kind !== 'effect') continue
      const cleanup = slot.cleanup
      slot.cleanup = undefined
      if (typeof cleanup === 'function') cleanup()
    }
    for (const slot of entry.slots) {
      if (slot === undefined || slot.kind !== 'store') continue
      const unsubscribe = slot.unsubscribe
      slot.unsubscribe = undefined
      slot.subscribed = false
      if (typeof unsubscribe === 'function') unsubscribe()
    }
  }
  /** 本轮渲染没访问到的槽位 = 组件已从树上消失 → 执行 cleanup 并删除槽位。 */
  const flushUnmounted = () => {
    for (const [key, entry] of [...slotsByPath.entries()]) {
      if (entry.pass === passSeq) continue
      slotsByPath.delete(key)
      cleanupEntry(entry)
    }
  }
  function render(node, path = 'root') {
    if (node === null || node === undefined || typeof node === 'boolean') return null
    if (typeof node === 'string' || typeof node === 'number') return node
    if (Array.isArray(node)) return node.map((child, i) => render(child, `${path}/${i}`))
    if (typeof node === 'object' && typeof node.type === 'function') {
      const previous = current
      const previousPath = currentPath
      current = node.type
      currentPath = path
      const entry = slotsFor()
      entry.cursor = 0
      const out = node.type(node.props ?? {})
      current = previous
      currentPath = previousPath
      return render(out, path)
    }
    if (typeof node === 'object') return { ...node, children: render(node.children, `${path}/c`) }
    return null
  }
  /**
   * 重渲染。外部订阅回调也可能在渲染过程中触发(例如 subscribe 立即回调、或
   * useEffect 里读外部 store):这时不能重入,记一笔 pending,由外层循环补渲染。
   */
  const rerender = () => {
    if (invoke === null) return null
    if (rendering) { pendingNotify = true; return currentTree }
    rendering = true
    try {
      do {
        pendingNotify = false
        passSeq += 1
        currentTree = render(invoke())
        flushUnmounted()
      } while (pendingNotify)
    } finally {
      rendering = false
    }
    return currentTree
  }
  const notify = () => { rerender() }
  const react = {
    createElement: (type, props, ...children) => ({ type, props: props ?? {}, children }),
    useState(initial) {
      const entry = slotsFor()
      const i = entry.cursor++
      if (entry.slots[i] === undefined) entry.slots[i] = { kind: 'state', value: typeof initial === 'function' ? initial() : initial }
      const slot = entry.slots[i]
      return [slot.value, (next) => { slot.value = typeof next === 'function' ? next(slot.value) : next; rerender() }]
    },
    useEffect(fn, deps) {
      const entry = slotsFor()
      const i = entry.cursor++
      const prev = entry.slots[i]
      if (prev !== undefined && prev.kind === 'effect' && shallow(prev.deps, deps)) return
      if (prev !== undefined && prev.kind === 'effect' && typeof prev.cleanup === 'function') {
        const cleanup = prev.cleanup
        prev.cleanup = undefined
        cleanup()
      }
      const slot = { kind: 'effect', deps, cleanup: undefined }
      entry.slots[i] = slot
      const result = fn()
      if (typeof result === 'function') slot.cleanup = result
    },
    useCallback(fn, deps) {
      const entry = slotsFor()
      const i = entry.cursor++
      const prev = entry.slots[i]
      if (prev !== undefined && prev.kind === 'callback' && shallow(prev.deps, deps)) return prev.fn
      entry.slots[i] = { kind: 'callback', deps, fn }
      return fn
    },
    /**
     * 真订阅:旧实现只调 `getSnapshot()`,于是组件把订阅换成空函数也全绿
     * (面板永远靠测试里手动 `settle()`/`rerender()` 才更新)。现在按 React 语义
     * 注册 listener,notify 后自动重渲染;未订阅的面板收不到通知。
     */
    useSyncExternalStore(subscribe, getSnapshot) {
      const entry = slotsFor()
      const i = entry.cursor++
      let slot = entry.slots[i]
      if (slot === undefined || slot.kind !== 'store') {
        slot = entry.slots[i] = { kind: 'store', subscribed: false, unsubscribe: undefined }
        storeSlots.push(slot)
      }
      slot.getSnapshot = getSnapshot
      if (!slot.subscribed && typeof subscribe === 'function') {
        slot.subscribed = true
        slot.unsubscribe = subscribe(notify)
      }
      return slot.getSnapshot()
    },
  }
  return {
    react,
    mount(fn) {
      // 重新 mount 时也要先清掉上一棵树:否则旧组件的 cleanup/订阅永远不会执行。
      if (invoke !== null) {
        for (const entry of [...slotsByPath.values()]) cleanupEntry(entry)
      }
      invoke = fn
      slotsByPath.clear()
      storeSlots.length = 0
      return rerender()
    },
    /** 卸载整棵树:执行所有 effect cleanup 与外部订阅退订(等价 React unmount)。 */
    unmount() {
      if (invoke === null) return null
      invoke = null
      for (const entry of [...slotsByPath.values()]) cleanupEntry(entry)
      slotsByPath.clear()
      storeSlots.length = 0
      currentTree = null
      return null
    },
    rerender,
    /** 最近一次渲染结果(订阅触发的自动重渲染也会更新它,不需要手动 rerender)。 */
    get tree() { return currentTree },
    /** 已接上的订阅数:断言"组件真的订阅了外部 store"。 */
    subscriptionCount: () => storeSlots.filter((slot) => slot.subscribed === true).length,
    tick: () => new Promise((resolve) => setTimeout(resolve, 0)),
    /** 等到所有 fetch 落地(固定轮数;测试里数据都是同步 resolve 的假响应)。 */
    async settle(rounds = 8) {
      for (let i = 0; i < rounds; i += 1) {
        // eslint-disable-next-line no-await-in-loop
        await new Promise((resolve) => setTimeout(resolve, 0))
      }
      return rerender()
    },
  }
}

/**
 * 按 action 路由的 fetch 替身。
 *
 * 除了返回数据,还**校验请求契约**:真宿主只接受 `POST /neural-mind/api`、JSON 体、
 * 带同源标记 `x-neural-mind-client: 1`(缺了直接 403,整页无数据)。旧替身不看 URL/
 * method/headers 且永远 200,于是删掉页面半的请求头、改错路径、或 `!res.ok` 分支
 * 全都能全绿 —— 现在这几处坏掉会当场抛。
 *
 * @param payloads - `{ overview: {...}, list: {...} }`,或 `{ overview: (body) => ({...}) }`;
 *   需要模拟 HTTP 失败时返回 Response 替身 `{ ok:false, status:500, json: async () => ({}) }`。
 * @returns `{ fetch, calls }`;`calls` 记录 `{ action, body, url, init }`,断言后端调用序列用。
 */
export function makeFetchRouter(payloads = {}, defaults = {}) {
  const calls = []
  const fetch = async (url, init) => {
    if (url !== '/neural-mind/api') throw new Error(`fetch 打到 ${url},应为 /neural-mind/api`)
    if (init?.method !== 'POST') throw new Error(`fetch method=${String(init?.method)},应为 POST`)
    const headers = init?.headers ?? {}
    if (headers['content-type'] !== 'application/json') throw new Error('fetch 缺少 content-type: application/json')
    if (headers['x-neural-mind-client'] !== '1') throw new Error('fetch 缺少 x-neural-mind-client: 1(宿主同源校验会 403)')
    const body = JSON.parse(init?.body ?? '{}')
    if (headers['x-neural-mind-action'] !== String(body.action ?? '')) {
      throw new Error(`fetch 缺少或写错 x-neural-mind-action(应为 ${String(body.action ?? '')},长文保存会被请求体护栏拒绝)`)
    }
    calls.push({ action: body.action, body, url, init })
    const source = payloads[body.action]
    const value = typeof source === 'function' ? source(body) : source
    if (value instanceof Error) throw value
    // Response 替身(模拟非 200):原样交给被测的 api() 去读 res.ok / res.status。
    if (value !== null && typeof value === 'object' && typeof value.json === 'function') return value
    const payload = value === undefined ? { ok: true, ...defaults } : value
    return {
      ok: true,
      status: 200,
      json: async () => payload,
    }
  }
  return { fetch, calls }
}

/**
 * 装配一个假客户端 ctx,并返回捕获的槽位注册。
 * @param module - loadClientFactory() 的返回值(已 factory 初始化)
 * @param options - `{ form, t, onDefine }`
 */
export function makeClientCtx(module, options = {}) {
  const registered = []
  const form = options.form ?? {
    subscribe: () => () => {},
    getSnapshot: () => ({ status: 'ready', value: {}, user: {}, revision: 1, writable: true }),
    mutate: () => Promise.resolve(true),
  }
  const t = options.t ?? ((key) => key)
  module.apply({
    effect: (fn) => (typeof fn === 'function' ? fn() : undefined),
    locale: { register: () => () => {}, bind: () => t },
    configForms: { get: (ns) => { if (options.assertNs !== false) { if (ns !== 'neural-mind') throw new Error(`unexpected ns: ${ns}`) } return form } },
    slots: {
      inject: (name, fn) => {
        if (options.assertSlots !== false && name !== 'main' && name !== 'sidebar.panellist') throw new Error(`unexpected slot: ${name}`)
        fn()
      },
      register: (descriptor, component) => registered.push({ descriptor, component }),
    },
  })
  return { registered, form, t }
}

/**
 * 一键挂载整页:载入源码、装 fetch 路由、创建 harness、apply、mount。
 * @returns `{ harness, tree, main, registered, calls, form }`
 */
export async function mountMemoryPage(options = {}) {
  const def = await loadClientFactory()
  const harness = createHarness()
  const module = def.factory(() => harness.react)
  const payloads = options.payloads ?? {}
  const router = makeFetchRouter(payloads, options.defaults ?? { ok: true, rows: [], total: 0 })
  const previousFetch = globalThis.fetch
  globalThis.fetch = router.fetch
  const { registered, form, t } = makeClientCtx(module, {
    form: options.form,
    t: options.t,
    assertNs: options.assertNs,
    assertSlots: options.assertSlots,
  })
  const main = registered.find(({ descriptor }) => descriptor.name === 'main')
  const tree = harness.mount(main.component)
  await harness.tick()
  if (options.settle !== false) await harness.settle(options.settleRounds ?? 6)
  const restore = () => { globalThis.fetch = previousFetch }
  return { harness, tree: harness.rerender(), main, registered, calls: router.calls, form, restore, router, payloads }
}

/** 找一个页签按钮(按 data-tab)。 */
export function findTab(tree, id) {
  return collectByProp(tree, 'data-tab').find((node) => node.props['data-tab'] === id)
}

/** 找一个面板(按 data-panel)。 */
export function findPanel(tree, id) {
  return collectByProp(tree, 'data-panel').find((node) => node.props['data-panel'] === id)
}

/** 点页签并等到渲染稳定。 */
export async function clickTab(harness, tree, id) {
  const tab = findTab(tree, id)
  if (tab === undefined) throw new Error(`找不到页签 ${id}`)
  tab.props.onClick()
  await harness.tick()
  return harness.settle(4)
}

/** 读包名(断言 module id 用)。 */
export function packageName() {
  return JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8')).name
}
