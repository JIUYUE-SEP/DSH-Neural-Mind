/**
 * 记忆页「配置 → 本地模型」动作的行为约定(`lib/api/models.js`)。
 *
 * 这三条都对应"以前踩过"的坑,共同点是**面板会因此无声停摆或给出假结论**,
 * 而纯逻辑看起来都没问题:
 *
 *  1. 启动窗口占位:`download()` 的第一件事是 `await mkdir(...)`,在它把真 job 建起来之前
 *     `status()` 还是 null。面板这一拍轮询到"没有任务"就停掉轮询,整个 605 MB 的下载
 *     从此在界面上不存在。API 层必须自己补 `phase:'starting'` 的占位。
 *  2. verifying 相位拒取消:校验(sha256)没有中断点,回 `ok:true` 会让用户以为停掉了。
 *  3. 下载中拒校验:同一个文件正在被写,这时算出来的哈希必然对不上——必须先拒,
 *     不能让用户拿到一条"校验失败"的假结论。
 *
 * 一律用**可控的 models 替身**直接驱动生产实现(`createModelsHandlers`)而不 boot 插件:
 * 这三条是 API 层自己的状态机,与 models store 具体怎么下载无关。替身不是"顶掉被测对象"
 * ——被测对象就是这里的 API 层判定;models 只是它可以精确摆布的协作方。
 *
 * 反例由调用记账给出:被拒的动作一旦落到 store(`cancel` / `verify`),断言立刻红。
 */
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { createModelsHandlers } from '../lib/api/models.js'
import { testConfig, waitFor } from './helpers.mjs'

const cfg = testConfig(undefined)
const quietLogger = { info: () => {} }

/** 与 `lib/models.js` 的 MODEL_CATALOG 同形(只保留 API 层会读的字段)。 */
const catalog = [{
  id: 'm1',
  label: '模型一',
  file: 'm1.gguf',
  bytes: 1024,
  dim: 64,
  contextSize: 4096,
  license: 'MIT',
  note: '',
  installed: false,
  path: '',
}]

/**
 * 可精确控制 `status` / `download` / `cancel` / `verify` 的 models 替身。
 * 每个动作都记账:断言"有没有真的落到 store",而不只看返回值。
 */
function fakeModels({
  status = () => null,
  download = async () => ({ ok: true }),
  cancel = () => true,
  verify = async () => ({ ok: true }),
  list = async () => [],
} = {}) {
  const calls = { download: [], cancel: 0, verify: [] }
  const models = {
    catalog,
    dir: 'C:/models',
    list: () => list(),
    status: () => status(),
    download: (id) => {
      calls.download.push(id)
      return download(id)
    },
    cancel: () => {
      calls.cancel += 1
      return cancel()
    },
    verify: (id) => {
      calls.verify.push(id)
      return verify(id)
    },
  }
  return { models, calls }
}

const handlersFor = (models) => createModelsHandlers({ cfg, logger: quietLogger, models, embedder: undefined })

test('modelDownload 启动窗口:真 job 还没建起来时,models 仍返回 phase:starting 占位', async () => {
  // download() 卡在"内部还没建 job"的窗口里;替身 status 恒 null 模拟这段空窗。
  let release
  const gate = new Promise((resolve) => { release = resolve })
  const { models, calls } = fakeModels({ download: () => gate })
  const { modelsAction, modelDownload } = handlersFor(models)

  const started = modelDownload({ id: 'm1' })
  assert.deepEqual(started, { ok: true, started: true, id: 'm1' }, '下载只回"已开始",不 await 到结束')

  const during = await modelsAction()
  assert.equal(during.ok, true)
  assert.notEqual(during.job, null, '真 job 空窗期不能报"没有任务"(面板会据此停掉轮询)')
  assert.equal(during.job.phase, 'starting', '占位相位必须是轮询认的进行中相位')
  assert.equal(during.job.id, 'm1')
  assert.equal(during.job.total, 1024, '占位带上总字节数,进度条才有分母')
  assert.equal(during.job.received, 0)

  // 占位同时也是去重依据:启动窗口里点第二次不许起第二个下载(否则两个任务抢同一个文件)。
  const again = modelDownload({ id: 'm1' })
  assert.equal(again.ok, false)
  assert.match(again.error, /进行中/)
  assert.deepEqual(calls.download, ['m1'], '第二次点击没有落到 store.download')

  // 收尾后占位必须清掉,否则面板永远显示"正在下载",下一轮下载会被自己的占位挡住。
  release({ ok: true })
  assert.ok(await waitFor(async () => (await modelsAction()).job === null), '任务收尾后占位清除')
})

test('modelCancel:verifying 相位拒取消(如实说不能中断,且一次都没落到 store.cancel)', () => {
  const { models, calls } = fakeModels({
    status: () => ({ id: 'm1', phase: 'verifying', received: 1024, total: 1024, error: '' }),
  })
  const { modelCancel } = handlersFor(models)

  const result = modelCancel()
  assert.equal(result.ok, false, '校验没有中断点,不能回一个假的"已取消"')
  assert.match(result.error, /不能中断/, '按实现文案断言:正在校验文件,这一步不能中断')
  assert.equal(calls.cancel, 0, '拒取消时不许落到 models.cancel(它会对残留任务回 true)')
})

test('modelVerify:下载中拒绝校验,不给"校验失败"的假结论;下载收尾后照常校验', async () => {
  let job = { id: 'm1', phase: 'downloading', received: 512, total: 1024, error: '' }
  const { models, calls } = fakeModels({
    status: () => job,
    verify: async () => ({ ok: true }),
  })
  const { modelVerify } = handlersFor(models)

  const refused = await modelVerify({ id: 'm1' })
  assert.equal(refused.ok, false)
  assert.match(refused.error, /正在下载/)
  assert.deepEqual(calls.verify, [], '文件正在被写时不许真去算哈希(结果必然是假的"校验失败")')

  // 对照:任务结束后同一个请求真的落到 verify 并如实透传结果——证明上面的拒绝是
  // "下载中"这一条件触发的,不是 modelVerify 恒拒。
  job = null
  const accepted = await modelVerify({ id: 'm1' })
  assert.equal(accepted.ok, true)
  assert.deepEqual(calls.verify, ['m1'])
})

test('modelsAction:清单行透出 corrupt 校验结论,刷新后的面板仍能据此显示失败与重下入口', async () => {
  // 旧实现:rowOf 白名单把 list() 透出的 corrupt 剥掉了,页面刷新后同一坏文件又显示成
  // 「已安装/可使用」,重新下载入口也消失。API 必须把这个结论原样带给客户端。
  const { models } = fakeModels({
    list: async () => [
      { ...catalog[0], installed: true, corrupt: true, path: 'C:/models/m1.gguf' },
      { ...catalog[0], id: 'm2', installed: true, path: 'C:/models/m2.gguf' },
    ],
  })
  const { modelsAction } = handlersFor(models)
  const result = await modelsAction()
  assert.equal(result.ok, true)
  assert.equal(result.rows[0].corrupt, true, '宿主实例记下的校验失败必须透出到 models.rows')
  assert.equal(result.rows[1].corrupt, false, '没有校验失败结论的行明确给 false(不是缺字段)')
})
