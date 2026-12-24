/**
 * Shared parser for `npm pack --json` output.
 *
 * npm versions differ: npm 10 prints an array, npm 12 prints an object keyed by package name,
 * and lifecycle scripts (for example prepack) may print log lines before or after the JSON.
 * Scan for a JSON object/array value, validate that it looks like npm's pack result (entry with
 * filename/name/version/files), and return only the valid packed-entry list.
 */

function isPackEntry(item) {
  return item !== null
    && typeof item === 'object'
    && typeof item.filename === 'string'
    && item.filename.trim() !== ''
    && typeof item.name === 'string'
    && typeof item.version === 'string'
    && Array.isArray(item.files)
    && item.files.every((file) => file !== null && typeof file === 'object' && typeof file.path === 'string')
}

function jsonValueEnd(text, start) {
  const stack = []
  let inString = false
  let escaped = false
  for (let index = start; index < text.length; index += 1) {
    const char = text[index]
    if (inString) {
      if (escaped) escaped = false
      else if (char === '\\') escaped = true
      else if (char === '"') inString = false
      continue
    }
    if (char === '"') {
      inString = true
      continue
    }
    if (char === '{' || char === '[') {
      stack.push(char)
      continue
    }
    if (char === '}' || char === ']') {
      const expected = char === '}' ? '{' : '['
      if (stack.pop() !== expected) return -1
      if (stack.length === 0) return index + 1
    }
  }
  return -1
}

export function parseNpmPackJson(stdout) {
  const text = String(stdout ?? '').replace(/^\uFEFF/, '')
  for (let start = 0; start < text.length; start += 1) {
    if (text[start] !== '{' && text[start] !== '[') continue
    const end = jsonValueEnd(text, start)
    if (end <= start) continue
    let parsed
    try {
      parsed = JSON.parse(text.slice(start, end))
    } catch {
      continue
    }
    if (parsed !== null && typeof parsed === 'object') {
      const raw = Array.isArray(parsed) ? parsed : Object.values(parsed)
      const entries = raw.filter(isPackEntry)
      if (entries.length > 0) {
        return entries
      }
    }
  }
  throw new Error(`npm pack --json 没有返回合法 JSON 输出: ${text.trim().slice(-1000)}`)
}
