/**
 * Test-only deterministic reranker for isolated DSH E2E / upgrade smoke.
 *
 * `lib/index.js` accepts the test seam service `neuralMindTestReranker`; real installations
 * have no such service and always build the configured local reranker. This fixture never
 * reads model files, launches inference, or touches the network: it scores lexical token
 * overlap only so the actual plugin embedding -> required-rerank -> threshold -> injection
 * path can run deterministically in a temporary home.
 */

export const name = 'neural-mind-test-mock-reranker'

const DIM = 64
const MODEL_PATH = '/test/mock-reranker.gguf'

function tokenize(text) {
  return String(text ?? '').toLowerCase().split(/[^a-z0-9\u4e00-\u9fff]+/).filter(Boolean)
}

function hashToken(token) {
  let hash = 0x811c9dc5
  for (let index = 0; index < token.length; index += 1) {
    hash ^= token.charCodeAt(index)
    hash = Math.imul(hash, 0x01000193)
  }
  return hash >>> 0
}

function vectorOf(text) {
  const vector = new Array(DIM).fill(0)
  for (const token of tokenize(text)) vector[hashToken(token) % DIM] += 1
  let norm = 0
  for (const value of vector) norm += value * value
  norm = Math.sqrt(norm)
  return norm === 0 ? vector : vector.map((value) => value / norm)
}

function cosine(left, right) {
  let sum = 0
  for (let index = 0; index < left.length; index += 1) sum += left[index] * right[index]
  return sum
}

function createMockReranker() {
  return {
    isReady: () => true,
    describe: () => ({ status: 'ready', failure: '', modelPath: MODEL_PATH, contextSize: 1024 }),
    load: async () => true,
    lastFailure: () => '',
    dispose: async () => {},
    rank: async (query, docs) => {
      const queryVector = vectorOf(query)
      const scores = (Array.isArray(docs) ? docs : []).map((doc) => cosine(queryVector, vectorOf(doc)))
      return { scores, elapsedMs: 1 }
    },
  }
}

export function apply(ctx) {
  ctx.effect(
    () => ctx.provide('neuralMindTestReranker', createMockReranker()),
    'mock-reranker: provide deterministic lexical reranker service',
  )
}
