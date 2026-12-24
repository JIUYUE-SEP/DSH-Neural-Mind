/**
 * 记忆页 embedding 凭据动作:连接测试、凭据状态、API Key 保存与清除。
 * 只报告"是否已配置 / 来源 / 是否可写",永不回显密钥值;值落 DSH credentials 服务,
 * 不进 config、不写审计明细(服务缺席或未配置该变量时回落进程环境,与 embedder 的读取顺序一致)。
 */
import { reasonOf } from './shared.js'

export function createCredentialsHandlers({ ctx, cfg, audit, embedder }) {
  /** 记忆页 embedding 连接测试:只发一条固定短文本,不读写记忆。 */
  async function embedTest() {
    if (embedder === undefined) return { ok: false, error: 'embedding 运行时缺席(插件未完成启动)' }
    return embedder.probe()
  }

  /** 当前 embedding 凭据引用名(记忆页只存引用,不存值)。 */
  function embedKeyName() {
    return cfg.semanticSearch?.apiKeyEnv ?? ''
  }

  function validKeyName(name) {
    return /^[A-Za-z_][A-Za-z0-9_]*$/.test(name)
  }

  /**
   * 只报告“是否已配置/来源/是否可写”,永不返回值。
   * 读取顺序与 embedder 一致:credentials 服务优先;服务缺席、或服务存在但 describe 报未配置时,
   * 回落进程环境。由环境变量提供的值不在 credentials 里,因此 writable:false(不能从这里清除)。
   */
  async function embedKeyStatus() {
    const name = embedKeyName()
    const optional = cfg.semanticSearch?.apiKeyOptional === true
    if (name === '') {
      return { ok: true, name: '', configured: false, source: undefined, writable: false, optional, credentials: ctx.get('credentials') !== undefined }
    }
    if (!validKeyName(name)) {
      return { ok: false, error: `凭据变量名不合法:${name}` }
    }
    const credentials = ctx.get('credentials')
    if (credentials === undefined) {
      const fromEnv = typeof process.env[name] === 'string' && process.env[name] !== ''
      return {
        ok: true, name, configured: fromEnv, source: fromEnv ? 'environment' : undefined,
        writable: false, optional, credentials: false,
      }
    }
    try {
      const info = await credentials.describe(name)
      if (info?.configured !== true) {
        const fromEnv = typeof process.env[name] === 'string' && process.env[name] !== ''
        if (fromEnv) {
          return {
            ok: true, name, configured: true, source: 'environment',
            writable: false, optional, credentials: true,
          }
        }
      }
      return {
        ok: true, name, configured: info?.configured === true,
        source: info?.source, writable: info?.writable === true,
        optional, credentials: true,
      }
    } catch (error) {
      return { ok: false, error: `读取凭据状态失败: ${reasonOf(error)}` }
    }
  }

  /** 保存 embedding API Key 到 DSH credentials;值不落 config、不写审计明细。 */
  async function embedKeySave(payload) {
    const name = embedKeyName()
    if (name === '') return { ok: false, error: '先在“凭据变量名”里填一个名字并保存' }
    if (!validKeyName(name)) return { ok: false, error: `凭据变量名不合法:${name}` }
    const key = typeof payload?.key === 'string' ? payload.key.trim() : ''
    if (key === '') return { ok: false, error: 'API Key 不能为空' }
    if (key.length > 16_384) return { ok: false, error: 'API Key 过长' }
    const credentials = ctx.get('credentials')
    if (credentials === undefined) return { ok: false, error: 'DSH credentials 服务缺席,无法保存密钥;可改用环境变量' }
    try {
      await credentials.set(name, key)
      await audit.write('embed-key-saved', `${name}(credentials)`)
      return await embedKeyStatus()
    } catch (error) {
      return { ok: false, error: `保存密钥失败: ${reasonOf(error)}` }
    }
  }

  /** 删除 credentials 里存储的 key;环境变量 fallback 可能继续生效。 */
  async function embedKeyClear() {
    const name = embedKeyName()
    if (name === '') return { ok: false, error: '凭据变量名为空,没有可清除的存储值' }
    if (!validKeyName(name)) return { ok: false, error: `凭据变量名不合法:${name}` }
    const credentials = ctx.get('credentials')
    if (credentials === undefined) return { ok: false, error: 'DSH credentials 服务缺席,无法清除密钥' }
    try {
      await credentials.unset(name)
      await audit.write('embed-key-cleared', `${name}(credentials)`)
      return await embedKeyStatus()
    } catch (error) {
      return { ok: false, error: `清除密钥失败: ${reasonOf(error)}` }
    }
  }

  return { embedTest, embedKeyStatus, embedKeySave, embedKeyClear }
}
