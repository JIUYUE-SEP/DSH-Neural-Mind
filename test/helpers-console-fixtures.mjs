/** §18 控制台测试共用的健康 overview 响应夹具。 */
export function healthyOverview(overrides = {}) {
  const base = {
    ok: true,
    now: '2026-12-16T08:00:00.000Z',
    stats: {
      active: 3, staged: 1, archived: 1,
      hotTotal: 2, hotUndigested: 0, outboxPending: 1, outboxDead: 0, persisted: true,
    },
    memoryStats: { active: 3, staged: 1, archived: 1 },
    kinds: { event: 3, pending: 1, rule: 2, soul: 1 },
    embedded: { records: 3, total: 4, model: 'bge-m3', dimension: 1024 },
    workspaces: { total: 3, enabled: 3, disabled: 0 },
    embedding: { enabled: true, configured: true, available: true, model: 'bge-m3', dimension: 1024, baseUrl: 'http://127.0.0.1:11434/v1', keyless: false, lastFailure: '' },
    gate: { enabled: true, soloCos: 0.55 },
    extract: { enabled: true },
    injection: {
      autoRecall: true,
      openingDigest: false,
      budgets: { injectMaxItems: 6, injectMaxChars: 1600, sessionInjectMaxChars: 6000, excerptChars: 160 },
      recent: [],
      counts: { inject: 0, resident: 0, skip: 0, chars: 0, records: 0 },
    },
    soul: { enabled: true, chars: 420, versions: 3, dailyUsed: 0, dailyBudget: 5 },
    profile: { configured: true, path: 'C:/x/neural-mind-profile.md', injectionChars: 1200, maxChars: 20000 },
    decisions: {
      rules: { count: 2, items: [{ id: 'r1', content: '先读再改', workspaceLabel: 'dsh-memory', createdAt: '2026-12-16T07:00:00.000Z' }] },
      soul: { count: 1, items: [{ id: 'proposal_1', content: '更克制', reason: '更克制', mode: 'replace', chars: 420, createdAt: '2026-12-16T07:10:00.000Z' }] },
    },
    recentLearned: [],
    usage: { available: true, persisted: true, today: {}, retention: { days: 30, recentDays: 7, recentMax: 2000 } },
    audit: { recent: [] },
  }
  return { ...base, ...overrides }
}
