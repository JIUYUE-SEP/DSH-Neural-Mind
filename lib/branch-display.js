/**
 * 分支来源标签与条件当前分支标注的纯展示工具。
 * 分支名视为不可信元数据：只显示原始/规范化后的单行文本，不参与指令或角色渲染。
 */
import { normalizeBranchName, normalizeBranchNames } from './workspace.js'

/** 转义模型可见文本里的分支名：去控制/方括号/反引号，避免伪造标题或代码围栏。 */
export function formatBranchName(name) {
  return String(name)
    .replace(/[\r\n\t\u0085\u2028\u2029]+/g, ' ')
    .replace(/\[/g, '［')
    .replace(/\]/g, '］')
    .replace(/`/g, "'")
    .replace(/[\u061c\u200e\u200f\u202a-\u202e\u2066-\u2069]/g, '\uFFFD')
    .trim()
}

/** 记录自身保存的来源分支（主题笔记可有多个；热缓冲 L0 最多一个；旧记录 []）。 */
export function sourceBranchNamesOf(record) {
  if (record?.kind === 'note') return normalizeBranchNames(record.branchNames)
  const one = normalizeBranchName(record?.branchName)
  return one !== undefined ? [one] : []
}

/** 来源分支后缀，例如 ` · 来源分支：main、fix/x`；无分支返回空串。 */
export function sourceBranchSuffix(record) {
  const names = sourceBranchNamesOf(record)
  return names.length > 0 ? ` · 来源分支：${names.map(formatBranchName).join('、')}` : ''
}

/** 当前分支的一行标注。未知时如实说明未检测到；不拿旧记忆来源或工作区名冒充。 */
export function currentBranchAnnotation(branchName) {
  const name = normalizeBranchName(branchName)
  return name !== undefined ? `当前分支：${formatBranchName(name)}` : '当前分支：未检测到（detached HEAD、非 git 目录或读取失败）'
}

/** 给注入累加器的命中判断：至少一条实际选中的记忆带有存储的来源分支。 */
export function hasSourceBranch(hit) {
  return sourceBranchNamesOf(hit?.record).length > 0
}
