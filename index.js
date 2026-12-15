/**
 * dsh-vector-memory —— 向量记忆插件（Host 半端）
 *
 * 做什么：
 *  1) 复用本地 embedding 端点（默认 127.0.0.1:9080/v1/embeddings，qwen3-embedding-0.6b）
 *  2) 每个角色或每个工作区一份 JSONL 记忆文件，可选按角色/按工作区分配
 *  3) agent/pre-step：检索用户消息相关片段 → 注入 system prompt（order 160）
 *  4) assistant/message：把本轮对话嵌入存回 JSONL
 *  5) webServer：给设置页提供状态、导出、导入、迁移引导接口
 *  6) 暴露 agent 工具：memory.status / memory.export / memory.import / memory.reindex
 *
 * 配置（cordis.patch.yml 或设置页）：
 *  {
 *    "embeddingEndpoint": "http://127.0.0.1:9080/v1/embeddings",
 *    "embeddingModel": "qwen3-embedding-0.6b",
 *    "dataDir": ".../vector-memory",
 *    "allocation": "role",        // role | workspace
 *    "rules": [{ dir: ".../re0", role: "yaoguang" }, ...],
 *    "roles": ["yaoguang", "linlang"],
 *    "topK": 5, "threshold": 0.5, "maxCharsPerHit": 1200, "maxMemories": 5000
 *  }
 *
 * 2026-12-04
 */

import { mkdirSync, readFileSync, writeFileSync, appendFileSync, existsSync, readdirSync, statSync } from 'node:fs'
import { join, dirname, basename, extname } from 'node:path'
import { homedir } from 'node:os'

export const name = 'vector-memory'
export const inject = ['systemPrompt', 'webServer', 'timer', 'configEditor']

function text(v) { return typeof v === 'string' ? v.trim() : '' }
function num(v, def) { const n = Number(v); return Number.isFinite(n) ? n : def }

function readJson(file, fallback) {
  try { return JSON.parse(readFileSync(file, 'utf8')) } catch { return fallback }
}

/** cosine 相似度 */
function cosine(a, b) {
  let dot = 0, na = 0, nb = 0
  for (let i = 0; i < a.length; i++) { dot += a[i] * b[i]; na += a[i] * a[i]; nb += b[i] * b[i] }
  return na && nb ? dot / Math.sqrt(na * nb) : 0
}

/** 调用 embedding 端点，返回向量数组 */
async function embedTexts(endpoint, model, texts) {
  const res = await fetch(endpoint, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ model, input: texts })
  })
  if (!res.ok) throw new Error(`embedding ${res.status}: ${await res.text()}`)
  const data = await res.json()
  return data.data.map(d => d.embedding)
}

/** 加载 JSONL 记忆文件 */
function loadMemories(file) {
  try {
    const txt = readFileSync(file, 'utf8')
    return txt.split('\n').filter(l => l.trim()).map(l => JSON.parse(l))
  } catch { return [] }
}

/** 追加一条记忆 */
function appendMemory(file, mem) {
  mkdirSync(dirname(file), { recursive: true })
  appendFileSync(file, JSON.stringify(mem) + '\n', 'utf8')
}

/** 重写全部记忆文件（用于导入/迁移后） */
function rewriteMemories(file, mems) {
  mkdirSync(dirname(file), { recursive: true })
  writeFileSync(file, mems.map(m => JSON.stringify(m)).join('\n') + (mems.length ? '\n' : ''), 'utf8')
}

/** 目录归一化 */
function normDir(v) { return String(v ?? '').replace(/\\/g, '/').replace(/\/+$/, '').toLowerCase() }
function sameDir(a, b) { return normDir(a) !== '' && normDir(a) === normDir(b) }
function inDir(cwd, dir) {
  const c = normDir(cwd), d = normDir(dir)
  if (!c || !d) return false
  return c === d || c.startsWith(d + '/')
}

/** 读取一个文件的字节数 */
function fileBytes(file) {
  try { return statSync(file).size } catch { return 0 }
}

export function apply(ctx, config = {}) {
  const home = (() => {
    try {
      const fn = ctx.get('dshHomePath')
      if (typeof fn === 'function') { const v = text(fn()); if (v) return v }
    } catch {}
    return text(process.env.DSH_HOME) || join(homedir(), '.dsh')
  })()

  const endpoint = text(config.embeddingEndpoint) || 'http://127.0.0.1:9080/v1/embeddings'
  const model = text(config.embeddingModel) || 'qwen3-embedding-0.6b'
  const dataDir = text(config.dataDir) || join(home, 'agent-memory', 'vector-memory')
  const allocation = text(config.allocation) || 'role'   // role | workspace
  const rules = (Array.isArray(config.rules) ? config.rules : [])
    .map(r => ({ dir: text(r?.dir), role: text(r?.role) }))
    .filter(r => r.dir && r.role)
  const roles = Array.isArray(config.roles) ? config.roles.map(text).filter(Boolean) : []
  const topK = num(config.topK, 5)
  const threshold = num(config.threshold, 0.5)
  const maxChars = num(config.maxCharsPerHit, 1200)
  const maxMems = num(config.maxMemories, 5000)
  const logFile = text(config.logFile) || join(dataDir, 'debug.log')

  mkdirSync(dataDir, { recursive: true })

  const log = (line) => {
    try { appendFileSync(logFile, `${new Date().toISOString()} ${line}\n`, 'utf8') } catch {}
    try { ctx.logger?.info?.(`[vector-memory] ${line}`) } catch {}
  }

  const editor = ctx.get('configEditor')
  // ctx.fiber.entry 在 injector 服务里不一定是本插件的条目；用 loader 树按插件名反查，
  // 保证「保存设置」能写回 profile/cordis.patch.yml，而不是只在内存里生效。
  function findCfgEntry() {
    // 🔴 2026-12-15：direct 必须在 try 外声明，否则 catch 后的 return 访问不到 → ReferenceError，插件 activate 失败
    let direct
    try {
      direct = ctx.fiber?.entry
      if (direct && direct.config && typeof direct.config === 'object') return direct
      const loader = ctx.loader
      const tree = loader?.tree || loader?.root
      const stack = tree ? [tree] : []
      while (stack.length) {
        const node = stack.pop()
        if (!node) continue
        const opts = node.options || node.entry?.options || {}
        const id = opts.id || node.id || ''
        if (id === 'dsh-vector-memory' || (opts.name && String(opts.name).includes('vector-memory'))) {
          return node.entry || node
        }
        if (node.children) for (const c of node.children) stack.push(c)
        if (node.entries) for (const c of node.entries) stack.push(c)
      }
    } catch {}
    return direct || undefined
  }
  const cfgEntry = findCfgEntry()
  const canPersist = cfgEntry !== undefined && typeof editor?.edit === 'function'

  /** 当前生效配置副本：enabled 只在配置里，关掉时仍需保留用户设置 */
  let cfg = { ...config }
  function enabledNow() { return cfg.enabled !== false }

  /** 保存配置到 profile，apply 会被重新调用 */
  async function saveCfg(patch) {
    if (!canPersist) throw new Error('本环境不支持配置持久化，请手动编辑 cordis.patch.yml')
    await editor.edit(cfgEntry, current => ({ ...current, ...patch }))
  }

  /** 记忆文件路径：按角色或按工作区 */
  function memFileFor(scope) {
    const safe = String(scope).replace(/[^a-zA-Z0-9_\u4e00-\u9fa5-]/g, '_')
    return join(dataDir, `${safe}.jsonl`)
  }

  /** 角色识别（按优先级） */
  function resolveRole(agent) {
    if (!agent) return ''
    const personaId = agent.personaId || agent.role?.id || ''
    if (personaId && roles.includes(personaId)) return personaId
    const cwd = agent.session?.meta?.cwd || agent.cwd || ''
    for (const r of rules) { if (inDir(cwd, r.dir)) return r.role }
    const sid = agent.session?.id || agent.id || ''
    const bindingFile = join(home, 'agent-memory', 'bindings.json')
    const bindings = readJson(bindingFile, {})
    const agentId = bindings?.sessions?.[sid]
    if (agentId) {
      const agentsFile = join(home, 'agent-memory', 'agents.json')
      const agents = readJson(agentsFile, {})
      const list = Array.isArray(agents?.agents) ? agents.agents : []
      const hit = list.find(a => a?.id === agentId)
      // 使用 agent 的 id 作为 role key（用户在配置里写 role 时应与 agent id 一致）
      const rid = hit?.id
      if (rid && roles.includes(rid)) return rid
    }
    return ''
  }

  /** 工作区标识：按 cwd 匹配规则，没有则用 cwd  basename */
  function resolveWorkspace(agent) {
    if (!agent) return ''
    const cwd = agent.session?.meta?.cwd || agent.cwd || ''
    if (!cwd) return ''
    for (const r of rules) { if (inDir(cwd, r.dir)) return `ws:${r.dir}` }
    return `ws:${basename(cwd) || cwd}`
  }

  /** 决定本条记忆写入哪个 scope 文件 */
  function resolveScope(agent) {
    if (allocation === 'workspace') {
      const ws = resolveWorkspace(agent)
      return ws || `ws:${basename(text(process.env.PWD) || '')}`
    }
    // 按角色：先尝试识别角色，识别不到（没有角色色卡/没有绑定）时回退到工作区
    const role = resolveRole(agent)
    if (role) return role
    const ws = resolveWorkspace(agent)
    return ws || `ws:${basename(text(process.env.PWD) || '')}`
  }

  const memCache = new Map() // scope -> [{text, vec, time, seq}]
  function loadScopeMem(scope) {
    if (memCache.has(scope)) return memCache.get(scope)
    const arr = loadMemories(memFileFor(scope))
    memCache.set(scope, arr)
    return arr
  }

  /** 检索并注入 */
  async function retrieveAndInject(agent, userMsg) {
    const scope = resolveScope(agent)
    if (!scope) return
    const mems = loadScopeMem(scope)
    if (!mems.length) return

    try {
      const [qvec] = await embedTexts(endpoint, model, [userMsg])
      const hits = mems
        .map(m => ({ ...m, score: cosine(qvec, m.vec) }))
        .filter(m => m.score >= threshold)
        .sort((a, b) => b.score - a.score)
        .slice(0, topK)

      if (!hits.length) return

      const lines = hits.map(h => `[${h.score.toFixed(3)}] ${h.text.slice(0, maxChars)}`).join('\n')
      const prompt = agent.ctx?.systemPrompt
      if (prompt && typeof prompt.section === 'function') {
        prompt.section({
          name: `vector-memory:${scope}`,
          order: 160,
          interpolate: false,
          text: () => `【向量记忆 · ${scope} · 命中 ${hits.length} 条】\n${lines}`
        })
      }
      log(`${scope}|hit=${hits.length}|top1=${hits[0]?.score.toFixed(3)||0}`)
    } catch (e) {
      log(`${scope}|error=${String(e)}`)
    }
  }

  /** 存储本轮对话 */
  async function storeTurn(agent, userMsg, assistantMsg) {
    const scope = resolveScope(agent)
    if (!scope) return
    const combined = `用户：${userMsg}\n助手：${assistantMsg}`
    try {
      const [vec] = await embedTexts(endpoint, model, [combined])
      const mem = { text: combined, vec, time: Date.now(), seq: agent.session?.seq }
      appendMemory(memFileFor(scope), mem)
      const arr = loadScopeMem(scope)
      arr.push(mem)
      if (arr.length > maxMems) arr.splice(0, arr.length - maxMems)
      memCache.set(scope, arr)
      log(`${scope}|stored 1 mem, total=${arr.length}`)
    } catch (e) {
      log(`${scope}|store-error=${String(e)}`)
    }
  }

  /** 状态概览 */
  function scanExistingScopes() {
    const scopes = new Set()
    // 配置里声明的 scope（可能是占位符 role1/role2，也可能是真实角色）
    for (const r of roles) scopes.add(r)
    for (const r of rules) scopes.add(r.role)
    // 🔴 关键：还要扫描数据目录里真实存在的 .jsonl。
    // 否则导入到「linlang」/「ws:琳琅」这类配置未声明的 scope 后，
    // 状态页永远看不到、导出也带不出来 —— 主人说的「导入没效果」就是这个。
    try {
      for (const f of readdirSync(dataDir)) {
        if (f.endsWith('.jsonl')) scopes.add(f.slice(0, -6))
      }
    } catch {}
    return scopes
  }

  function status() {
    const list = []
    for (const scope of scanExistingScopes()) {
      const file = memFileFor(scope)
      const mems = loadMemories(file)
      list.push({ scope, file, count: mems.length, bytes: fileBytes(file), exists: existsSync(file) })
    }
    return { ok: true, enabled: enabledNow(), allocation, endpoint, model, dataDir, config: cfg, scopes: list }
  }

  /** 导出全部记忆为一个 JSON 对象 */
  function exportAll() {
    const scopes = scanExistingScopes()
    const out = {}
    for (const scope of scopes) {
      out[scope] = loadMemories(memFileFor(scope))
    }
    return out
  }

  /** 导入记忆（合并，去重） */
  function importAll(data) {
    const merged = {}
    let totalBefore = 0, totalAfter = 0
    for (const [scope, mems] of Object.entries(data || {})) {
      const file = memFileFor(scope)
      const existing = loadMemories(file)
      const incoming = Array.isArray(mems) ? mems : []
      const next = [...existing, ...incoming]
      // 去重：按 text 相同视为重复
      const seen = new Set()
      const deduped = []
      for (const m of next) {
        const key = m.text
        if (!seen.has(key)) { seen.add(key); deduped.push(m) }
      }
      if (deduped.length > maxMems) deduped.splice(0, deduped.length - maxMems)
      rewriteMemories(file, deduped)
      memCache.set(scope, deduped)
      merged[scope] = { before: existing.length, added: incoming.length, after: deduped.length }
      totalBefore += existing.length
      totalAfter += deduped.length
    }
    return { merged, totalBefore, totalAfter, scopes: Object.keys(merged) }
  }

  /** 重建缓存（重新加载所有文件） */
  function reindex() {
    memCache.clear()
    const scopes = scanExistingScopes()
    for (const scope of scopes) loadScopeMem(scope)
    return { scopes: scopes.size }
  }

  /* ── agent/pre-step：用户说话前检索 ── */
  const pending = new Map() // agentId -> lastUserMsg

  ctx.on('agent/pre-step', async (payload, next) => {
    const decision = await next()
    try {
      if (!enabledNow()) return decision
      if (decision?.kind === 'reject') return decision
      const agent = payload?.agent
      const agentId = agent?.id || agent?.session?.id || 'unknown'
      const msgs = decision?.messages || payload?.messages || []
      for (const m of msgs) {
        const content = m?.content || m?.text || ''
        const src = m?.source || {}
        const isUser = src.form === 'user' || src.kind === 'user' || m?.role === 'user' || src.form === 'user'
        if (typeof content === 'string' && content.length > 0 && isUser) {
          pending.set(agentId, content)
          await retrieveAndInject(agent, content)
          break
        }
      }
    } catch (e) {
      log(`pre-step error: ${String(e)}`)
    }
    return decision
  })

  /* ── assistant/message：存助手回复 ── */
  ctx.on('assistant/message', async (payload) => {
    try {
      if (!enabledNow()) return
      const agent = payload?.agent
      const msg = payload?.message || payload
      const agentId = agent?.id || agent?.session?.id || 'unknown'
      const content = msg?.content || msg?.text || ''
      if (!agent || typeof content !== 'string' || !content) return
      const userMsg = pending.get(agentId)
      if (userMsg) {
        pending.delete(agentId)
        await storeTurn(agent, userMsg, content)
      }
    } catch (e) {
      log(`store error: ${String(e)}`)
    }
  })

  /* ── webServer：给设置页提供接口 ── */
  const handle = async (req, res) => {
    const send = (status, body) => {
      const text = JSON.stringify(body)
      res.statusCode = status
      res.setHeader('content-type', 'application/json; charset=utf-8')
      res.setHeader('cache-control', 'no-store')
      res.end(text)
    }
    const url = new URL(req.url, 'http://127.0.0.1')
    const path = url.pathname.replace(/\/+$/, '')

    try {
      if (req.method === 'GET' && path === '/api/vector-memory/status') {
        return send(200, { ok: true, ...status() })
      }
      if (req.method === 'GET' && path === '/api/vector-memory/config') {
        return send(200, { ok: true, config: cfg })
      }
      if (req.method === 'POST' && path === '/api/vector-memory/config') {
        const body = await readBody(req)
        const next = { ...cfg }
        if (typeof body.enabled === 'boolean') next.enabled = body.enabled
        if (typeof body.embeddingEndpoint === 'string') next.embeddingEndpoint = body.embeddingEndpoint.trim()
        if (typeof body.embeddingModel === 'string') next.embeddingModel = body.embeddingModel.trim()
        if (typeof body.dataDir === 'string') next.dataDir = body.dataDir.trim()
        if (typeof body.allocation === 'string') next.allocation = body.allocation
        if (typeof body.topK === 'number') next.topK = body.topK
        if (typeof body.threshold === 'number') next.threshold = body.threshold
        if (typeof body.maxCharsPerHit === 'number') next.maxCharsPerHit = body.maxCharsPerHit
        if (typeof body.maxMemories === 'number') next.maxMemories = body.maxMemories
        // 换了数据目录，旧的 scope 缓存必须清掉，否则页面还读老目录的记忆
        if (next.dataDir && next.dataDir !== cfg.dataDir) memCache.clear()
        if (canPersist) {
          await saveCfg(next)
        }
        // 无论是否持久化，立即让本次运行生效（enabled 开关此前只存不用，就是漏了这一步）
        cfg = next
        return send(200, { ok: true, persisted: canPersist, config: cfg })
      }
      if (req.method === 'POST' && path === '/api/vector-memory/export') {
        return send(200, { ok: true, data: exportAll(), at: Date.now() })
      }
      if (req.method === 'POST' && path === '/api/vector-memory/import') {
        // multipart/form-data: file (jsonl) + scope
        const ct = req.headers['content-type'] || ''
        if (!ct.includes('multipart/form-data')) {
          return send(400, { ok: false, message: '请用 multipart/form-data 上传 .jsonl 文件' })
        }
        const form = await parseMultipart(req)
        const file = form.file
        const scope = form.scope || 'workspace'
        if (!file || !file.data) {
          return send(400, { ok: false, message: '未收到文件' })
        }
        const text = file.data.toString('utf8')
        const lines = text.trim().split('\n').filter(l => l.length > 0)
        let added = 0
        const filePath = memFileFor(scope)
        const existing = loadMemories(filePath)
        const seen = new Set(existing.map(m => m.text))
        for (const line of lines) {
          try {
            const mem = JSON.parse(line)
            if (mem && typeof mem.text === 'string' && Array.isArray(mem.vec) && !seen.has(mem.text)) {
              existing.push(mem)
              seen.add(mem.text)
              added++
            }
          } catch {}
        }
        if (existing.length > maxMems) existing.splice(0, existing.length - maxMems)
        rewriteMemories(filePath, existing)
        memCache.set(scope, existing)
        return send(200, { ok: true, scope, added, total: existing.length })
      }
      if (req.method === 'POST' && path === '/api/vector-memory/reindex') {
        const result = reindex()
        return send(200, { ok: true, ...result })
      }
      if (req.method === 'GET' && path === '/api/vector-memory/probe') {
        const cands = [
          { name: '配置的 endpoint', url: endpoint },
          { name: 'Ollama', url: 'http://127.0.0.1:11434/api/tags' },
          { name: 'llama.cpp (8080)', url: 'http://127.0.0.1:8080/health' },
          { name: 'llama.cpp (8000)', url: 'http://127.0.0.1:8000/health' },
        ]
        const results = await Promise.all(cands.map(async (c) => {
          try {
            const r = await fetch(c.url, { method: 'GET', signal: AbortSignal.timeout(3000) })
            return { name: c.name, url: c.url, ok: r.ok || r.status === 405, status: r.status }
          } catch (e) {
            return { name: c.name, url: c.url, ok: false, status: 0, message: String(e?.message || e) }
          }
        }))
        return send(200, { ok: true, results })
      }
      if (req.method === 'POST' && path === '/api/vector-memory/test-endpoint') {
        const body = await readBody(req)
        const ep = text(body.endpoint) || endpoint
        const md = text(body.model) || model
        try {
          const [vec] = await embedTexts(ep, md, ['连接测试'])
          return send(200, { ok: true, endpoint: ep, model: md, dim: Array.isArray(vec) ? vec.length : 0, message: '连接正常' })
        } catch (e) {
          return send(200, { ok: false, endpoint: ep, model: md, dim: 0, message: String(e?.message || e) })
        }
      }
      if (req.method === 'GET' && path === '/api/vector-memory/models') {
        const ep = text(endpoint)
        try {
          const modelsUrl = ep.replace(/\/embeddings$/, '/models') || (ep + '/models')
          const res = await fetch(modelsUrl, { method: 'GET' })
          if (!res.ok) {
            // 兜底：直接调 embeddings 端点看能否通
            await embedTexts(ep, model, [''])
            return send(200, { ok: true, models: [model], url: ep, message: '未列出模型，但端点可达' })
          }
          const data = await res.json()
          const list = Array.isArray(data.data) ? data.data.map(d => d.id).filter(Boolean) : []
          return send(200, { ok: true, models: list.length ? list : [model], url: modelsUrl })
        } catch (e) {
          return send(200, { ok: false, models: [], url: ep, message: String(e?.message || e) })
        }
      }
      return send(404, { ok: false, message: '没有这个接口：' + path })
    } catch (e) {
      return send(500, { ok: false, message: String(e?.message || e) })
    }
  }

  try {
    ctx.effect(() => ctx.webServer.register({
      kind: 'prefix',
      path: '/api/vector-memory',
      handler: async (req, res) => {
        try { await handle(req, res) } catch (e) {
          const text = JSON.stringify({ ok: false, message: String(e?.message || e) })
          res.statusCode = 500
          res.setHeader('content-type', 'application/json; charset=utf-8')
          res.end(text)
        }
      },
    }), 'vector-memory: /api/vector-memory 路由')
  } catch (e) {
    log('HTTP 路由没挂上：' + e.message)
  }

  log(`启动 allocation=${allocation} endpoint=${endpoint} roles=${roles.join(',')} rules=${rules.length}`)
  ctx.logger?.info?.(`[vector-memory] 就绪：allocation=${allocation} roles=${roles.join(',')}`)
}

/** 解析 multipart/form-data */
async function parseMultipart(req, limit = 16 * 1024 * 1024) {
  const ct = req.headers['content-type'] || ''
  const m = ct.match(/boundary=([^;]+)/)
  if (!m) return {}
  const boundary = Buffer.from('\r\n--' + m[1])
  return new Promise((resolve) => {
    let size = 0, chunks = []
    req.on('data', (c) => { size += c.length; if (size > limit) { req.destroy(); resolve({}); return } chunks.push(c) })
    req.on('end', () => {
      const buf = Buffer.concat(chunks)
      const parts = {}
      let i = 0
      while (i < buf.length) {
        const next = buf.indexOf(boundary, i)
        if (next === -1) break
        i = next + boundary.length
        const headEnd = buf.indexOf('\r\n\r\n', i)
        if (headEnd === -1) break
        const head = buf.slice(i, headEnd).toString('utf8')
        const nameMatch = head.match(/name="([^"]+)"/)
        const fileMatch = head.match(/filename="([^"]+)"/)
        const contentEnd = buf.indexOf('\r\n--', headEnd + 4)
        const data = buf.slice(headEnd + 4, contentEnd === -1 ? buf.length : contentEnd)
        if (nameMatch) {
          const name = nameMatch[1]
          if (fileMatch) {
            parts[name] = { name: fileMatch[1], data }
          } else {
            parts[name] = data.toString('utf8')
          }
        }
        if (contentEnd === -1) break
        i = contentEnd
      }
      resolve(parts)
    })
    req.on('error', () => resolve({}))
  })
}

/** 读取 HTTP 请求体 */
async function readBody(req, limit = 256 * 1024) {
  return new Promise((resolve) => {
    let size = 0, chunks = []
    req.on('data', (c) => { size += c.length; if (size > limit) { req.destroy(); resolve({}); return } chunks.push(c) })
    req.on('end', () => { try { resolve(JSON.parse(Buffer.concat(chunks).toString('utf8') || '{}')) } catch { resolve({}) } })
    req.on('error', () => resolve({}))
  })
}
