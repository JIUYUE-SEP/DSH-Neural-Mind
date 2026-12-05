/**
 * 模型路由(§3.2 / §16.8.6;2026-12-05)的纯函数测试。
 *
 * 用例注释里写「破坏点」:把 lib/llmroute.js 的哪一行故意改坏会让它变红。
 * 这一层是「配置优先、不许静默回退」的唯一实现处,所以正反两面都要锁:
 *  - 配了就用配的(不能被会话请求头 / 默认模型顶掉);
 *  - 配错了就报错(不能降级成"没配"再悄悄走老链路)。
 */
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { LLM_ROUTE_FORM, isRouteConfigError, parseLlmRoute, resolveExtractRoute, resolveOverviewRoute } from '../lib/llmroute.js'

test('parseLlmRoute:空值 = 没配(三种空形态)', () => {
  for (const raw of [undefined, null, '', '   ']) {
    assert.deepEqual(parseLlmRoute(raw), { configured: false }, `${String(raw)} 应视为没配`)
  }
})

test('parseLlmRoute:按第一个 / 切,模型 id 里剩下的 / 原样保留', () => {
  // 破坏点:改成 lastIndexOf 或 split('/') 取前两段 → 第二条会红。
  assert.deepEqual(parseLlmRoute(' qwen4 / qwen3-8b '), {
    configured: true, route: { provider: 'qwen4', model: 'qwen3-8b' },
  })
  assert.deepEqual(parseLlmRoute('opencode/deepseek-ai/DeepSeek-V3'), {
    configured: true, route: { provider: 'opencode', model: 'deepseek-ai/DeepSeek-V3' },
  })
})

test('parseLlmRoute:格式不对 → error,且不降级成"没配"', () => {
  // 破坏点:把 error 分支改成 return { configured: false } → 调用方会悄悄回退,全部红。
  for (const raw of ['qwen4', 'qwen4/', '/model', '  /  ']) {
    const picked = parseLlmRoute(raw)
    assert.equal(picked.configured, true, `「${raw}」配了就是配了`)
    assert.equal(picked.route, undefined, `「${raw}」不该给出路由`)
    assert.ok(
      picked.error.includes(LLM_ROUTE_FORM),
      `「${raw}」的报错要写清正确形态,实际:${picked.error}`,
    )
  }
})

test('parseLlmRoute:provider id 自带 / 时按最长前缀消歧', () => {
  // 破坏点:去掉 longestProviderMatch → 第一条被切成 provider 'a',红。
  assert.deepEqual(parseLlmRoute('a/b/model-x', ['a', 'a/b']), {
    configured: true, route: { provider: 'a/b', model: 'model-x' },
  })
  // 清单里只有 'a' 时,按 'a' 切,剩余部分整体当 model(旧行为)。
  assert.deepEqual(parseLlmRoute('a/b/model-x', ['a']), {
    configured: true, route: { provider: 'a', model: 'b/model-x' },
  })
  // 清单没给 / 为空:退回第一个 /。
  assert.deepEqual(parseLlmRoute('a/b/model-x'), {
    configured: true, route: { provider: 'a', model: 'b/model-x' },
  })
  // 配了已知 provider 但 model 为空:仍然是 error,不降级。
  const emptyModel = parseLlmRoute('a/', ['a'])
  assert.equal(emptyModel.route, undefined)
  assert.ok(emptyModel.error.includes('缺少 model'), emptyModel.error)
})

test('isRouteConfigError:只认配置类码,未知/缺失一律交给普通重试', () => {
  // 破坏点:把集合判断改成"有 code 就算配置错" → TIMEOUT 那条会红。
  for (const code of ['UNKNOWN_MODEL', 'MISSING_CREDENTIAL', 'MODEL_METADATA_UNAVAILABLE']) {
    assert.equal(isRouteConfigError(code), true, code)
  }
  for (const code of [undefined, null, '', 'TIMEOUT', 'RATE_LIMIT', 42]) {
    assert.equal(isRouteConfigError(code), false, String(code))
  }
})

test('resolveExtractRoute:配了路由时 provider 清单透传,带 / 的 provider 不被切错', () => {
  assert.deepEqual(
    resolveExtractRoute({ configured: 'a/b/model-x', providers: ['a', 'a/b'] }),
    { configured: true, route: { provider: 'a/b', model: 'model-x' } },
  )
})

test('resolveExtractRoute:配置独占——配了就不看会话请求头与默认模型', () => {
  // 破坏点:把 picked 分支改成"仅当会话路由缺席时才用配置" → 这里 provider 变 session-p,红。
  assert.deepEqual(
    resolveExtractRoute({
      configured: 'cfg-provider/cfg-model',
      sessionRoute: { provider: 'session-p', model: 'session-m' },
      defaultSelection: { provider: 'default-p', model: 'default-m' },
    }),
    { configured: true, route: { provider: 'cfg-provider', model: 'cfg-model' } },
  )
})

test('resolveExtractRoute:配置错 → error,不回退到会话/默认模型', () => {
  const picked = resolveExtractRoute({
    configured: 'no-slash',
    sessionRoute: { provider: 'session-p', model: 'session-m' },
    defaultSelection: { provider: 'default-p', model: 'default-m' },
  })
  assert.equal(picked.route, undefined, '配错了不许回退')
  assert.ok(picked.error.length > 0, '必须给出可读原因')
})

test('resolveExtractRoute:没配时回退链 = 会话请求头 > 默认模型', () => {
  assert.deepEqual(
    resolveExtractRoute({
      sessionRoute: { provider: 'session-p', model: 'session-m' },
      defaultSelection: { provider: 'default-p', model: 'default-m' },
    }),
    { configured: false, route: { provider: 'session-p', model: 'session-m' } },
  )
  // 会话那一环缺席(新进程 / 旧会话)时才轮到默认模型。
  assert.deepEqual(
    resolveExtractRoute({ defaultSelection: { provider: 'default-p', model: 'default-m' } }),
    { configured: false, route: { provider: 'default-p', model: 'default-m' } },
  )
  // 两环都没有:无路由、无 error,由调用方按"留待下批"处理。
  assert.deepEqual(resolveExtractRoute({}), { configured: false })
})

test('resolveOverviewRoute:配置独占;没配才走默认;配置错直接报错', () => {
  // 破坏点:让 error 分支回落到 defaultSelection → 第三条的 route 不为 undefined,红。
  assert.deepEqual(
    resolveOverviewRoute({ configured: 'ov-p/ov-m', defaultSelection: { provider: 'default-p', model: 'default-m' } }),
    { configured: true, route: { provider: 'ov-p', model: 'ov-m' } },
  )
  assert.deepEqual(
    resolveOverviewRoute({ defaultSelection: { provider: 'default-p', model: 'default-m' } }),
    { configured: false, route: { provider: 'default-p', model: 'default-m' } },
  )
  const broken = resolveOverviewRoute({ configured: 'ov-p/', defaultSelection: { provider: 'default-p', model: 'default-m' } })
  assert.equal(broken.route, undefined)
  assert.ok(broken.error.length > 0)
  // 概览不认会话路由(它没有会话),所以两环都没有时不能凭空造一个。
  assert.deepEqual(resolveOverviewRoute({}), { configured: false })
})
