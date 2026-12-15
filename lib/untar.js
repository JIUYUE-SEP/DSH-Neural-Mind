/**
 * 极简 tar 解析(只读):把 npm 包 tarball(gzip 后的 tar)拆成文件列表。
 *
 * 为什么自己写:安装运行时**不能经过 pnpm**(它会连带装 400+ MB 的平台变体,且禁用 optional
 * 会踩到它自己的 lockfile bug),而 Node 没有内置 tar。这里只需要覆盖 npm 包实际会用到的
 * 子集:ustar 头 + pax 扩展头(`x`)处理超过 100 字节的路径 + 目录项。
 *
 * 刻意**不支持**的东西:npm 包 tarball 里不会出现硬链接/设备文件/符号链接;遇到就跳过,
 * 而不是猜测语义。安全边界:任何绝对路径、盘符/UNC、带 `..` 或依赖 Windows 路径归一
 * (尾随点/空格、混合分隔符)的条目一律拒绝,防止恶意 tarball 写穿目录。
 * 条目数与文件数据总量也有上限:防止压缩炸弹用极小的 tarball 解出几十万条目的条目表。
 */

/** 512 字节头里各字段的偏移与长度。 */
const FIELDS = {
  name: [0, 100],
  mode: [100, 8],
  size: [124, 12],
  type: [156, 1],
  linkname: [157, 100],
  magic: [257, 6],
  prefix: [345, 155],
}

/** 八进制字段(可能带前导空格/结尾 NUL)。 */
function octal(buf, [offset, length]) {
  const text = buf.subarray(offset, offset + length).toString('latin1').replace(/\0.*$/, '').trim()
  if (text === '') return 0
  const value = Number.parseInt(text, 8)
  return Number.isFinite(value) ? value : 0
}

/** 字符串字段:截到第一个 NUL。 */
function text(buf, [offset, length]) {
  return buf.subarray(offset, offset + length).toString('utf8').replace(/\0.*$/, '')
}

/** pax 扩展头:`<长度> <键>=<值>\n` 序列。 */
function parsePax(buf) {
  const out = {}
  let index = 0
  while (index < buf.length) {
    const space = buf.indexOf(0x20, index)
    if (space < 0) break
    const length = Number.parseInt(buf.subarray(index, space).toString('ascii'), 10)
    if (!Number.isFinite(length) || length <= 0) break
    const record = buf.subarray(space + 1, index + length - 1).toString('utf8')
    const eq = record.indexOf('=')
    if (eq > 0) out[record.slice(0, eq)] = record.slice(eq + 1)
    index += length
  }
  return out
}

/** 默认上限:单包条目数(每个 512 字节头都计数,含 pax/长路径扩展头)与文件数据总量。 */
export const UNTAR_LIMITS = Object.freeze({
  maxEntries: 50_000,
  maxTotalBytes: 256 * 1024 * 1024,
})

/**
 * 路径必须是相对且不能跳出根目录。
 *
 * 不能只查字面 `..`:Windows 会剥掉每段尾部的点和空格,`.. `、`.. .` 都会归一到 `..`;
 * 反斜杠在 Windows 上是分隔符,`\\server\share` 是 UNC,`C:foo` 是盘符相对路径。
 * 这里统一把 `\` 换成分隔符、剥掉前导 `./`,再逐段拒绝:
 *   - `.` / `..`(含前导 `./` 剥离后露出来的盘符);
 *   - 任何以 `.` 或空格结尾的段(Windows 归一后会变成另一个名字或 `..`);
 *   - 含 `:` 的段(盘符相对路径 / NTFS 备用数据流);
 *   - Windows 非法文件名字符与控制字符。
 * 普通文件名(`.hidden`、`a..b`、`with space.txt`、`@scope/name`)不受影响。
 */
function safePath(raw) {
  if (typeof raw !== 'string' || raw.includes('\0')) return null
  let path = raw.replace(/\\/g, '/')
  // 开头的 `/` 覆盖 POSIX 绝对路径、根相对路径(`\foo`)与 UNC(`\\server\share` → `//server/share`)。
  if (path.startsWith('/')) return null
  while (path.startsWith('./')) path = path.slice(2)
  if (path === '' || path === '.') return null
  if (/^[a-zA-Z]:/.test(path)) return null
  const parts = path.split('/')
  for (const part of parts) {
    if (part === '') continue
    if (part === '.' || part === '..') return null
    if (/[. ]$/.test(part)) return null
    if (part.includes(':')) return null
    if (/[<>"|?*\u0000-\u001f]/.test(part)) return null
  }
  return path
}

function limitOf(value, fallback) {
  return typeof value === 'number' && Number.isFinite(value) && value >= 0 ? Math.floor(value) : fallback
}

/**
 * @param buffer 已 gunzip 的 tar 内容
 * @param options 可选:`maxEntries`(条目数上限)/ `maxTotalBytes`(文件数据总量上限),缺省用 UNTAR_LIMITS
 * @returns {{ path: string, type: 'file'|'dir', mode: number, data: Buffer|null }[]}
 */
export function untar(buffer, options = {}) {
  const maxEntries = limitOf(options.maxEntries, UNTAR_LIMITS.maxEntries)
  const maxTotalBytes = limitOf(options.maxTotalBytes, UNTAR_LIMITS.maxTotalBytes)
  const entries = []
  let offset = 0
  let headers = 0
  let totalBytes = 0
  /** pax 覆盖项,作用于**下一条**真实条目。 */
  let pending = null
  while (offset + 512 <= buffer.length) {
    const header = buffer.subarray(offset, offset + 512)
    // 全零块 = 归档结束。
    if (header.every((byte) => byte === 0)) break
    headers += 1
    // 条目表炸弹:每个头都要计数(包括 pax/LongLink 扩展头),不能等解出对象再算。
    if (headers > maxEntries) throw new Error(`tar 条目数超过上限(${maxEntries})`)
    const size = octal(header, FIELDS.size)
    const type = text(header, FIELDS.type) || '0'
    const dataStart = offset + 512
    const dataEnd = dataStart + size
    if (dataEnd > buffer.length) break
    totalBytes += size
    if (totalBytes > maxTotalBytes) throw new Error(`tar 数据总量超过上限(${maxTotalBytes} 字节)`)
    const body = size > 0 ? buffer.subarray(dataStart, dataEnd) : null
    offset = dataStart + Math.ceil(size / 512) * 512

    if (type === 'x') { pending = { ...(pending ?? {}), ...parsePax(body ?? Buffer.alloc(0)) }; continue }
    if (type === 'g') continue
    if (type === 'L') { pending = { ...(pending ?? {}), path: (body ?? Buffer.alloc(0)).toString('utf8').replace(/\0.*$/, '') }; continue }

    let path = text(header, FIELDS.name)
    const prefix = text(header, FIELDS.prefix)
    if (prefix !== '') path = `${prefix}/${path}`
    if (pending?.path !== undefined) path = pending.path
    const mode = octal(header, FIELDS.mode)
    const applied = pending
    pending = null

    const safe = safePath(path)
    if (safe === null) continue
    // 硬链接/符号链接/设备文件:npm 包里不该出现,跳过而不是猜。
    if (type === '5') { entries.push({ path: safe, type: 'dir', mode: mode || 0o755, data: null }); continue }
    if (type !== '0' && type !== '') continue
    void applied
    entries.push({ path: safe, type: 'file', mode: mode || 0o644, data: body })
  }
  return entries
}

/** npm tarball 的条目都带 `package/` 前缀,去掉它才是包内相对路径。 */
export function stripPackagePrefix(entries) {
  return entries.map((entry) => {
    const path = entry.path.startsWith('package/') ? entry.path.slice('package/'.length) : entry.path
    return { ...entry, path }
  })
}
