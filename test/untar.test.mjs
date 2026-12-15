/**
 * `lib/untar.js`:极简 tar 解析的边界与安全线。
 *
 * 为什么要测这些:npm tarball 是**外部输入**,解析器又是手写的(没有 tar 依赖)。
 * 一条 `../` 漏过去就是任意写盘;一条 pax 语法错,就是 65 个包里那些长路径文件静默消失
 * (安装"成功"、运行时 `MODULE_NOT_FOUND`)。反过来,截断的 tarball 不该把进程炸掉——
 * 网络断一半、镜像给半个文件都是真实现场。
 *
 * 构造方式:本文件自带一个最小 tar 写入器(512 字节 ustar 头 + 512 对齐 + 全零结束块),
 * 不联网、不依赖打包工具,所以坏输入(伪路径、链接项、截断)能精确构造。
 */
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { stripPackagePrefix, UNTAR_LIMITS, untar } from '../lib/untar.js'

// ---------------------------------------------------------------------------
// 最小 tar 写入器(只够造测试输入;解析侧才是被测对象)
// ---------------------------------------------------------------------------

const BLOCK = 512

/** 八进制字段:数值 → `width-1` 位八进制 + NUL(tar 头的老格式)。 */
const octalField = (value, width) => `${Math.max(0, Math.trunc(value)).toString(8).padStart(width - 1, '0')}\0`

/** 512 字节 ustar 头。`checksum` 先填 8 个空格,算完字节和再回填。 */
function header({ name = '', size = 0, type = '0', mode = 0o644, prefix = '', linkname = '' } = {}) {
  const block = Buffer.alloc(BLOCK)
  Buffer.from(String(name), 'utf8').subarray(0, 100).copy(block, 0)
  block.write(octalField(mode, 8), 100, 8, 'latin1')
  block.write(octalField(0, 8), 108, 8, 'latin1')
  block.write(octalField(0, 8), 116, 8, 'latin1')
  block.write(octalField(size, 12), 124, 12, 'latin1')
  block.write(octalField(0, 12), 136, 12, 'latin1')
  block.write('        ', 148, 8, 'latin1')
  block.write(String(type).slice(0, 1), 156, 1, 'latin1')
  Buffer.from(String(linkname), 'utf8').subarray(0, 100).copy(block, 157)
  block.write('ustar\0', 257, 6, 'latin1')
  block.write('00', 263, 2, 'latin1')
  Buffer.from(String(prefix), 'utf8').subarray(0, 155).copy(block, 345)
  let sum = 0
  for (const byte of block) sum += byte
  block.write(`${sum.toString(8).padStart(6, '0')}\0 `, 148, 8, 'latin1')
  return block
}

/** 内容补齐到 512 的整数倍。 */
function padToBlock(buffer) {
  const rest = buffer.length % BLOCK
  return rest === 0 ? buffer : Buffer.concat([buffer, Buffer.alloc(BLOCK - rest)])
}

/** pax 记录:`<总长> <key>=<value>\n`,总长包含长度数字自身。 */
function paxRecord(key, value) {
  const body = ` ${key}=${value}\n`
  const bodyLength = Buffer.byteLength(body, 'utf8')
  let total = bodyLength + 1
  while (String(total).length + bodyLength !== total) total += 1
  return `${total}${body}`
}

/** 极简 tar 归档:超过 100 字节的路径用 pax 扩展头(x)承载,结尾两个全零块。 */
function tar(entries) {
  const blocks = []
  for (const entry of entries) {
    const data = Buffer.from(entry.data ?? '', 'utf8')
    const name = String(entry.name)
    if (Buffer.byteLength(name, 'utf8') > 100) {
      const pax = Buffer.from(paxRecord('path', name), 'utf8')
      blocks.push(header({ name: 'PaxHeader', size: pax.length, type: 'x' }))
      blocks.push(padToBlock(pax))
      // 真实条目的 name 字段放不下完整路径,内容由上面的 pax 头覆盖;这里放占位名。
      blocks.push(header({ name: 'placeholder', size: data.length, type: entry.type ?? '0', mode: entry.mode }))
    } else {
      blocks.push(header({
        name,
        size: data.length,
        type: entry.type ?? '0',
        mode: entry.mode,
        prefix: entry.prefix ?? '',
        linkname: entry.linkname ?? '',
      }))
    }
    if (data.length > 0) blocks.push(padToBlock(data))
  }
  blocks.push(Buffer.alloc(BLOCK * 2))
  return Buffer.concat(blocks)
}

// ---------------------------------------------------------------------------
// 正常解析
// ---------------------------------------------------------------------------

test('untar:普通文件与目录项,mode/内容都取出来;空文件 data 为 null', () => {
  const entries = untar(tar([
    { name: 'package/', type: '5', mode: 0o755 },
    { name: 'package/lib/a.js', data: 'module.exports = 1\n' },
    { name: 'package/empty.txt' },
  ]))
  assert.deepEqual(entries.map((entry) => entry.path), ['package/', 'package/lib/a.js', 'package/empty.txt'])
  assert.deepEqual(entries.map((entry) => entry.type), ['dir', 'file', 'file'])
  assert.equal(entries[0].mode, 0o755)
  assert.equal(entries[1].mode, 0o644)
  assert.equal(entries[1].data.toString('utf8'), 'module.exports = 1\n')
  // size 为 0 的文件在 tar 里没有数据块:解析侧给 null,写盘方按空文件处理。
  assert.equal(entries[2].data, null)
})

test('untar:pax 扩展头能给出超过 100 字节的路径(ustar 的 name 字段放不下)', () => {
  const longPath = `package/${'deep-directory/'.repeat(8)}${'x'.repeat(40)}/payload.js`
  assert.ok(Buffer.byteLength(longPath, 'utf8') > 100, '这条用例的路径必须真的超过 100 字节')
  const entries = untar(tar([{ name: longPath, data: 'long-path-content' }]))
  assert.equal(entries.length, 1)
  assert.equal(entries[0].path, longPath)
  assert.equal(entries[0].data.toString('utf8'), 'long-path-content')
})

test('untar:ustar 的 prefix 字段与 name 拼成完整路径', () => {
  const entries = untar(tar([{ name: 'file.js', prefix: 'package/dist/nested', data: 'x' }]))
  assert.equal(entries.length, 1)
  assert.equal(entries[0].path, 'package/dist/nested/file.js')
})

test('stripPackagePrefix:只剥 package/ 前缀(相似前缀不动)', () => {
  const stripped = stripPackagePrefix(untar(tar([
    { name: 'package/a.js', data: 'a' },
    { name: 'other/b.js', data: 'b' },
    { name: 'package2/c.js', data: 'c' },
  ])))
  assert.deepEqual(stripped.map((entry) => entry.path), ['a.js', 'other/b.js', 'package2/c.js'])
})

// ---------------------------------------------------------------------------
// 结束块与截断
// ---------------------------------------------------------------------------

test('untar:遇到全零结束块就停,之后的内容不再解析', () => {
  // 正常归档(tar() 自带结束块)后面再拼一条"看起来合法"的条目:解析侧必须停在前面的结束块。
  const archive = tar([{ name: 'package/a.js', data: 'a' }])
  const afterEnd = Buffer.concat([
    header({ name: 'package/after.js', size: 1 }),
    padToBlock(Buffer.from('z')),
  ])
  const entries = untar(Buffer.concat([archive, afterEnd, Buffer.alloc(BLOCK * 2)]))
  assert.deepEqual(entries.map((entry) => entry.path), ['package/a.js'])
})

test('untar:截断/残块不抛异常(半个头、内容不够)', () => {
  // 比一个头还短:什么都解析不出来,但不该抛。
  assert.deepEqual(untar(Buffer.from('not a real tar')), [])
  assert.deepEqual(untar(Buffer.alloc(0)), [])
  assert.deepEqual(untar(Buffer.alloc(BLOCK * 2)), [])
  // 头声明 100 字节、实际只有 10 字节:这一条整体跳过,前面已解析的条目保留。
  const truncated = Buffer.concat([
    header({ name: 'package/a.js', size: 1 }),
    padToBlock(Buffer.from('a')),
    header({ name: 'package/big.bin', size: 100 }),
    Buffer.alloc(10),
  ])
  assert.deepEqual(untar(truncated).map((entry) => entry.path), ['package/a.js'])
})

// ---------------------------------------------------------------------------
// 安全线
// ---------------------------------------------------------------------------

test('untar:恶意路径(../、绝对路径、Windows 盘符、反斜杠穿越)一律拒绝', () => {
  const entries = untar(tar([
    { name: '../evil.txt', data: 'x' },
    { name: '../../evil2.txt', data: 'x' },
    { name: '/abs.txt', data: 'x' },
    { name: 'C:/win.txt', data: 'x' },
    { name: 'c:\\win2.txt', data: 'x' },
    { name: 'package/../../evil3.txt', data: 'x' },
    { name: 'package\\..\\evil4.txt', data: 'x' },
    { name: 'package/ok.txt', data: 'ok' },
  ]))
  // 只有合法条目活下来;恶意条目的 data 一个字节都不该出现在结果里。
  assert.deepEqual(entries.map((entry) => entry.path), ['package/ok.txt'])
  assert.equal(entries[0].data.toString('utf8'), 'ok')
})

test('untar:链接与设备条目跳过(不猜语义),普通文件不受影响', () => {
  const entries = untar(tar([
    { name: 'package/hardlink', type: '1', linkname: 'target' },
    { name: 'package/symlink', type: '2', linkname: 'target' },
    { name: 'package/chardev', type: '3' },
    { name: 'package/fifo', type: '6' },
    { name: 'package/ok.js', data: 'ok' },
  ]))
  assert.deepEqual(entries.map((entry) => entry.path), ['package/ok.js'])
})

test('untar:Windows 归一(尾随点/空格/.. )、UNC、盘符相对、混合分隔符路径一律拒绝,普通文件名不误伤', () => {
  const malicious = [
    '.. /evil-a.txt',
    '..  /evil-b.txt',
    '.../evil-c.txt',
    '.. ./evil-d.txt',
    'package/.. /evil-e.txt',
    'package/.../evil-f.txt',
    'package/dir./evil-g.txt',
    'package/dir /evil-h.txt',
    'package/trailing-dot.',
    'package/trailing-space ',
    '//server/share/evil-i.txt',
    '\\\\server\\share\\evil-j.txt',
    'C:evil-k.txt',
    'C:/evil-l.txt',
    './C:/evil-m.txt',
    '././C:evil-n.txt',
    'package/C:/evil-o.txt',
    'package/foo:bar.txt',
    'package\\..\\evil-p.txt',
    'package/..\\evil-q.txt',
    'package\\../evil-r.txt',
    '..\\..\\evil-s.txt',
    '././../evil-t.txt',
    '/root-relative.txt',
    '\\root-relative2.txt',
  ]
  const ordinary = [
    'package/ok.js',
    'package/file.name.js',
    'package/with space.txt',
    'package/.hidden',
    'package/a..b.js',
    'package/dir/.keep/file.txt',
    'package/@scope/pkg/index.js',
    'package/中文 名称.txt',
    'package/trailing-dir/',
  ]
  const entries = untar(tar([
    ...malicious.map((name) => ({ name, data: 'bad' })),
    ...ordinary.map((name) => ({ name, data: 'ok', ...(name.endsWith('/') ? { type: '5' } : {}) })),
  ]))
  assert.deepEqual(entries.map((entry) => entry.path), ordinary)
  for (const entry of entries) {
    if (entry.type === 'file') assert.equal(entry.data.toString('utf8'), 'ok')
  }
  assert.equal(entries.some((entry) => entry.data?.toString('utf8').includes('bad')), false)
})

test('untar:pax 长路径里的 Windows 归一穿越同样被拒绝', () => {
  const prefix = `package/${'d/'.repeat(60)}`
  const bad = `${prefix}.. /evil.txt`
  const good = `${prefix}ok.txt`
  assert.ok(Buffer.byteLength(bad, 'utf8') > 100, '这条用例必须真的走 pax 长路径分支')
  const entries = untar(tar([
    { name: bad, data: 'x' },
    { name: good, data: 'ok' },
  ]))
  assert.deepEqual(entries.map((entry) => entry.path), [good])
  assert.equal(entries[0].data.toString('utf8'), 'ok')
})

test('untar:条目数与数据总量上限挡住条目表/压缩炸弹式输入(pax 头也计数)', () => {
  // 20 个普通文件条目:注入 maxEntries=5 必须在第 6 个头就失败,而不是把 20 个对象都建出来。
  const many = Array.from({ length: 20 }, (_, i) => ({ name: `package/f${i}.txt`, data: 'x' }))
  assert.throws(() => untar(tar(many), { maxEntries: 5 }), /条目数超过上限\(5\)/)
  // 刚好不超上限时可以正常解析,证明不是把所有输入都拒了。
  assert.equal(untar(tar(many), { maxEntries: 20 }).length, 20)
  // 数据总量:两个 10 字节文件,上限 15 → 第二个超限即失败。
  const files = tar([
    { name: 'package/a.txt', data: '0123456789' },
    { name: 'package/b.txt', data: '0123456789' },
  ])
  assert.throws(() => untar(files, { maxTotalBytes: 15 }), /数据总量超过上限\(15 字节\)/)
  assert.equal(untar(files, { maxTotalBytes: 20 }).length, 2)
  // pax 扩展头也计入条目数:否则大量 pax 头能绕过条目上限。
  const longName = `package/${'deep/'.repeat(20)}x.js`
  assert.ok(Buffer.byteLength(longName, 'utf8') > 100, '这条用例必须真的产生 pax 扩展头')
  assert.throws(() => untar(tar([{ name: longName, data: 'x' }]), { maxEntries: 1 }), /条目数超过上限/)
  // 默认上限是公开常量,不是隐形的"没有上限"。
  assert.ok(UNTAR_LIMITS.maxEntries > 0)
  assert.ok(UNTAR_LIMITS.maxTotalBytes > 0)
})
