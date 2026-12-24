/**
 * 拉通道工具注册表(§4.3):memory_recall / memory_remember / memory_forget,
 * 以及 SOUL 提议通道 soul_propose(§4.4)。
 *
 * v1.27 结构重构:四个工具的实现、描述与参数 schema 分别搬进 `lib/tools/`,本文件
 * 只保留注册表职责——常量、canonical JSON 输出适配、一次性探测与延迟注册/注销。
 * 公开入口仍是 `registerTools`;测试与调用方只 import 这一处。
 */
import { bestEffort } from './util.js'
import { createMemoryOps } from './ops.js'
import { isWorkspaceDisabled } from './workspace.js'
import { createForgetTool } from './tools/forget.js'
import { createRecallTool } from './tools/recall.js'
import { createRememberTool } from './tools/remember.js'
import { createSoulProposeTool } from './tools/soul-propose.js'

/** 工具 output.schema 的对象壳;textOutput 映射成模型可读文本。 */
const JSON_OBJECT = { type: 'object' }

function textOutput(args, value) {
  return [{ type: 'text', text: typeof value?.text === 'string' ? value.text : JSON.stringify(value) }]
}

export function registerTools({ ctx, cfg, rankCfg, search, store, hotbuffer, workspace, audit, embedder, logger, soul, turns, usage, curator, ops: providedOps }) {
  // tools 是宿主注册表;一次性探测落空会静默丢掉全部记忆工具 → 晚到时用 ctx.inject 补注册
  const tools = ctx.get('tools')
  // R1a:写操作/来源展开与控制台共用 lib/ops.js;测试或单独装配时允许缺省,从这里补一个。
  const ops = providedOps ?? createMemoryOps({ ctx, cfg, rankCfg, store, search, hotbuffer, audit, turns, workspace, logger })

  // 工作区停用(v1.14):该工作区完全不介入。工具给模型可行动的说明,不静默成功。
  const disabledText = '该工作区已停用记忆插件(主侧栏「记忆」→ 配置 → 工作区):本次不做记忆读写。如需使用,请在配置里启用该工作区。'
  const isDisabledHere = (ws) => isWorkspaceDisabled(ws.id, cfg.disabledWorkspaces)
  const shared = { isDisabledHere, disabledText }

  const buildDisposers = (tools) => {
    const definitions = [
      createRecallTool({ ctx, cfg, rankCfg, search, store, workspace, audit, usage, logger, ops, ...shared }),
      createRememberTool({ ctx, cfg, rankCfg, search, store, workspace, audit, embedder, logger, curator, ...shared }),
      createForgetTool({ search, store, workspace, audit, ops, ...shared }),
      // SOUL 提议通道(0.7.0,§4.4):agent **不再直接写 SOUL**——只暂存一条整篇提议,
      // 用户在主侧栏「记忆」 → SOUL 里采纳才落笔。总开关关闭时不注册(整层停用)
      ...(soul === undefined || cfg.soulEnabled === false
        ? []
        : [createSoulProposeTool({ cfg, store, search, workspace, audit, soul, ...shared })]),
    ]
    return definitions.map((definition) => tools.register({
      name: definition.name,
      description: definition.description,
      parameters: definition.parameters,
      output: { schema: JSON_OBJECT, render: textOutput },
      execute: definition.execute,
    }))
  }

  if (tools !== undefined) {
    const disposers = buildDisposers(tools)
    return () => {
      for (const dispose of disposers) dispose()
    }
  }
  const fiber = ctx.inject(['tools'], (scope) => { buildDisposers(scope.tools) })
  if (fiber === undefined) {
    process.stderr.write('[memory] tools 服务缺席:记忆工具未注册(检索与注入照常)\n')
    return () => {}
  }
  return () => { bestEffort(Promise.resolve(fiber?.dispose?.())) }
}
