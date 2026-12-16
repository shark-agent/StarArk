import { defineConfig, type Plugin } from 'vite'
import react from '@vitejs/plugin-react'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { exec, execFile, spawn, type ChildProcess } from 'node:child_process'
import { promisify } from 'node:util'
import type { IncomingMessage } from 'node:http'

const execAsync = promisify(exec)
const execFileAsync = promisify(execFile)
const activeStreamCmds = new Map<string, ChildProcess>()
const liveBrowserSessions = new Map<
  string,
  {
    child: ChildProcess
    ws: WebSocket
    tempProfile: string
    keepProfile?: boolean
    cdp: (method: string, params?: Record<string, unknown>) => Promise<Record<string, unknown>>
    consoleErrors: string[]
    failedRequests: string[]
    idleTimer: NodeJS.Timeout
  }
>()

function persistentBrowserProfileDir(sessionId: string): string {
  const home = process.env.USERPROFILE || process.env.HOME || os.homedir()
  const safeId = sessionId.replace(/[^a-zA-Z0-9_-]/g, '_') || 'default'
  const dir = path.join(home, '.starark-workbench', 'browser-profile', safeId)
  fs.mkdirSync(dir, { recursive: true })
  return dir
}

function closeLiveBrowserSession(id: string) {
  const s = liveBrowserSessions.get(id)
  if (!s) return
  liveBrowserSessions.delete(id)
  clearTimeout(s.idleTimer)
  try { s.ws.close() } catch { /* ignore */ }
  try { s.child.kill('SIGKILL') } catch { /* ignore */ }
  if (!s.keepProfile) {
    try { fs.rmSync(s.tempProfile, { recursive: true, force: true }) } catch { /* ignore */ }
  }
}

function sharedStatePath(): string {
  const home = process.env.USERPROFILE || process.env.HOME || os.homedir()
  const dir = path.join(home, '.starark-workbench')
  fs.mkdirSync(dir, { recursive: true })
  return path.join(dir, 'state.json')
}

async function readJsonBody(req: IncomingMessage): Promise<Record<string, unknown>> {
  const chunks: Buffer[] = []
  for await (const c of req) chunks.push(Buffer.from(c))
  const text = Buffer.concat(chunks).toString('utf8')
  return text ? (JSON.parse(text) as Record<string, unknown>) : {}
}

function parseRetryAfterMs(r: Response): number | undefined {
  const ra = r.headers.get('retry-after') || r.headers.get('x-ratelimit-reset-requests')
  if (!ra) return undefined
  const sec = Number(ra)
  if (Number.isFinite(sec) && sec > 0) return Math.round(sec * 1000)
  const dt = Date.parse(ra)
  if (Number.isFinite(dt) && dt > Date.now()) return Math.min(dt - Date.now(), 30000)
  return undefined
}

function buildProviderErrorPayload(r: Response, text: string, latencyMs: number) {
  let msg = text.slice(0, 360)
  let rawCode = ''
  try {
    const j = JSON.parse(text) as { error?: { message?: string; code?: string; type?: string; status?: string }; message?: string }
    const errObj = j.error
    msg = errObj?.message || j.message || msg
    rawCode = String(errObj?.code || errObj?.type || errObj?.status || '')
  } catch {
    if (/<!doctype|<html/i.test(text)) {
      msg = text.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 220)
    }
  }
  const lower = `${rawCode} ${msg}`.toLowerCase()
  const retryAfterMs = parseRetryAfterMs(r)
  let errorCode = 'unknown'
  let retryable = false
  if (/insufficient_quota|exceeded your current quota|billing|credit balance/.test(lower)) {
    errorCode = 'quota_exceeded'
  } else if (r.status === 401 || r.status === 403 || /invalid_api_key|authentication_error|unauthenticated/.test(lower)) {
    errorCode = 'auth_failed'
  } else if (/context_length_exceeded|maximum context length|too many tokens|prompt is too long/.test(lower)) {
    errorCode = 'context_overflow'
  } else if (r.status === 404 || /model_not_found|does not exist/.test(lower)) {
    errorCode = 'model_not_found'
  } else if (r.status === 429 || /rate_limit|resource_exhausted|too many requests/.test(lower)) {
    errorCode = 'rate_limit'
    retryable = true
  } else if ([500, 502, 503, 504, 529].includes(r.status) || /overloaded/.test(lower)) {
    errorCode = 'server_overloaded'
    retryable = true
  } else if (r.status === 408) {
    errorCode = 'timeout'
    retryable = true
  } else if (r.status === 400) {
    errorCode = 'bad_request'
  }
  return {
    ok: false,
    status: r.status,
    latencyMs,
    content: '',
    errorCode,
    retryable,
    ...(retryAfterMs ? { retryAfterMs } : {}),
    message: `HTTP ${r.status}${rawCode ? ` [${rawCode}]` : ''}: ${msg}`,
  }
}

function buildUrl(kind: string, baseUrl: string, apiKey: string): string {
  const base = baseUrl.trim().replace(/\/+$/, '')
  if (kind === 'ollama') return `${base}/api/tags`
  if (kind === 'gemini') return `${base}/models?key=${encodeURIComponent(apiKey.trim())}`
  return `${base}/models`
}

function parseModels(kind: string, json: Record<string, unknown>): string[] {
  if (kind === 'ollama') {
    const arr = Array.isArray(json.models) ? json.models : []
    return arr.map((m) => String((m as { name?: string }).name ?? '')).filter(Boolean)
  }
  if (kind === 'gemini') {
    const arr = Array.isArray(json.models) ? json.models : []
    return arr
      .map((m) => String((m as { name?: string }).name ?? '').replace(/^models\//, ''))
      .filter(Boolean)
  }
  const arr = Array.isArray(json.data) ? json.data : []
  return arr.map((m) => String((m as { id?: string }).id ?? '')).filter(Boolean)
}

function desktopBridgePlugin(): Plugin {
  const watchers = new Map<string, { watcher: fs.FSWatcher; changed: Set<string> }>()
  return {
    name: 'starark-desktop-bridge',
    configureServer(server) {
      server.middlewares.use(async (req, res, next) => {
        const urlPath = (req.url || '').split('?')[0]
        if (!urlPath.startsWith('/api/')) return next()

        res.setHeader('Content-Type', 'application/json; charset=utf-8')
        try {
          if (urlPath === '/api/state' && req.method === 'GET') {
            const p = sharedStatePath()
            const raw = fs.existsSync(p) ? fs.readFileSync(p, 'utf8') : ''
            res.end(JSON.stringify({ state: raw.trim() ? JSON.parse(raw) : null }))
            return
          }


          if (urlPath === '/api/state' && req.method === 'POST') {
            const body = await readJsonBody(req)
            const p = sharedStatePath()
            if (body.payload === null || body.payload === '') {
              if (fs.existsSync(p)) fs.unlinkSync(p)
            } else {
              fs.writeFileSync(p, JSON.stringify(body.payload, null, 2), 'utf8')
            }
            res.end(JSON.stringify({ ok: true, path: p }))
            return
          }


          if (urlPath === '/api/provider/models' && req.method === 'POST') {
            const { kind = 'openai', baseUrl = '', apiKey = '' } = (await readJsonBody(req)) as {
              kind?: string
              baseUrl?: string
              apiKey?: string
            }
            const headers: Record<string, string> = {}
            if (kind === 'anthropic') {
              headers['x-api-key'] = apiKey.trim()
              headers['anthropic-version'] = '2023-06-01'
            } else if (kind !== 'gemini' && kind !== 'ollama' && apiKey.trim()) {
              headers.Authorization = `Bearer ${apiKey.trim()}`
            }
            const requestModels = async (targetUrl: string) => {
              const ctrl = new AbortController()
              const timer = setTimeout(() => ctrl.abort(), 12000)
              try {
                const r = await fetch(targetUrl, { headers, signal: ctrl.signal })
                const text = await r.text()
                return { r, text }
              } finally {
                clearTimeout(timer)
              }
            }

            const t0 = Date.now()
            try {
              let target = buildUrl(kind, baseUrl, apiKey)
              let { r, text } = await requestModels(target)

              // 若输入根域名（如 https://openuse.work）且 /models 返回 404 或 HTML，自动尝试 /v1/models
              if ((kind === 'openai' || kind === 'anthropic') && (!r.ok || !text.trim().startsWith('{'))) {
                try {
                  const u = new URL(baseUrl.trim())
                  if (u.pathname === '/' || u.pathname === '') {
                    const v1Target = `${baseUrl.trim().replace(/\/+$/, '')}/v1/models`
                    const v1Res = await requestModels(v1Target)
                    if (v1Res.r.ok || v1Res.text.trim().startsWith('{')) {
                      r = v1Res.r
                      text = v1Res.text
                    }
                  }
                } catch {
                  // ignore URL parse error
                }
              }

              const latencyMs = Date.now() - t0
              if (!r.ok) {
                let detail = `HTTP ${r.status}`
                try {
                  const j = JSON.parse(text) as { error?: { message?: string } | string }
                  detail =
                    typeof j.error === 'string'
                      ? j.error
                      : j.error?.message || `HTTP ${r.status}`
                } catch {
                  // ignore non-json error
                }
                res.end(JSON.stringify({ ok: false, status: r.status, latencyMs, models: [], message: `HTTP ${r.status}: ${detail}` }))
                return
              }
              const parsed = JSON.parse(text) as Record<string, unknown>
              const models = parseModels(kind, parsed)
              res.end(
                JSON.stringify({
                  ok: true,
                  status: r.status,
                  latencyMs,
                  models,
                  message: `HTTP ${r.status} · 拉取到 ${models.length} 个模型 (${latencyMs}ms)`,
                }),
              )
            } catch (e) {
              const latencyMs = Date.now() - t0
              const msg = e instanceof Error ? e.message : String(e)
              res.end(JSON.stringify({ ok: false, status: 0, latencyMs, models: [], message: `网络请求失败: ${msg}` }))
            }
            return
          }


          if (urlPath === '/api/repo/pick-folder' && req.method === 'POST') {
            try {
              let selected = ''
              if (process.platform === 'win32') {
                const script = `Add-Type -AssemblyName System.Windows.Forms; $f=New-Object Windows.Forms.Form -Property @{TopMost=$true;ShowInTaskbar=$false;Opacity=0}; $d=New-Object Windows.Forms.FolderBrowserDialog; $d.Description='选择本地项目文件夹'; $d.UseDescriptionForTitle=$true; if($d.ShowDialog($f) -eq 'OK'){[Console]::Out.Write($d.SelectedPath)}; $f.Dispose()`
                const { stdout } = await execFileAsync('powershell', ['-NoProfile', '-STA', '-Command', script], { timeout: 120000 })
                selected = stdout.trim()
              } else if (process.platform === 'darwin') {
                const { stdout } = await execFileAsync('osascript', ['-e', 'POSIX path of (choose folder with prompt "选择本地项目文件夹")'], { timeout: 120000 })
                selected = stdout.trim()
              } else {
                const { stdout } = await execFileAsync('zenity', ['--file-selection', '--directory', '--title=选择本地项目文件夹'], { timeout: 120000 })
                selected = stdout.trim()
              }
              res.end(JSON.stringify({ ok: Boolean(selected), path: selected }))
            } catch {
              res.end(JSON.stringify({ ok: false, path: '' }))
            }
            return
          }


          if (urlPath === '/api/repo/inspect' && req.method === 'POST') {
            const { path: repoPath = '' } = (await readJsonBody(req)) as { path?: string }
            const trimmed = repoPath.trim()
            const tools: string[] = []
            for (const [cmd, args, label] of [
              ['git', ['--version'], 'git'],
              ['node', ['-v'], 'node'],
              ['cargo', ['-V'], 'cargo'],
            ] as const) {
              try {
                const { stdout } = await execFileAsync(cmd, [...args], { timeout: 2000 })
                const line = stdout.split(/\r?\n/)[0]?.trim()
                if (line) tools.push(`${label}: ${line}`)
              } catch {
                // tool absent
              }
            }
            if (!trimmed || !fs.existsSync(trimmed) || !fs.statSync(trimmed).isDirectory()) {
              res.end(
                JSON.stringify({
                  ok: false,
                  isDir: false,
                  hasGit: false,
                  hasCommits: false,
                  branch: '',
                  dirtyCount: 0,
                  gitUserName: '',
                  gitUserEmail: '',
                  remoteUrl: '',
                  tools,
                  message: trimmed ? `目录不存在: ${trimmed}` : '请选择或输入本地项目目录',
                }),
              )
              return
            }

            const gitVal = async (args: string[]) => {
              try {
                const { stdout } = await execFileAsync('git', ['-C', trimmed, ...args], { timeout: 3000 })
                return stdout.trim()
              } catch {
                return ''
              }
            }

            const hasGit = fs.existsSync(path.join(trimmed, '.git')) || (await gitVal(['rev-parse', '--is-inside-work-tree'])) === 'true'
            const gitUserName = await gitVal(['config', 'user.name'])
            const gitUserEmail = await gitVal(['config', 'user.email'])

            if (!hasGit) {
              res.end(
                JSON.stringify({
                  ok: true,
                  isDir: true,
                  hasGit: false,
                  hasCommits: false,
                  branch: '',
                  dirtyCount: 0,
                  gitUserName,
                  gitUserEmail,
                  remoteUrl: '',
                  tools,
                  message: '目录有效，但尚未初始化 Git（可直接接入或一键 git init）',
                }),
              )
              return
            }

            const branch = (await gitVal(['symbolic-ref', '--short', 'HEAD'])) || (await gitVal(['rev-parse', '--abbrev-ref', 'HEAD'])) || 'main'
            const hasCommits = Boolean(await gitVal(['rev-parse', '--verify', 'HEAD']))
            const stOut = await gitVal(['status', '--porcelain'])
            const dirtyCount = stOut ? stOut.split(/\r?\n/).filter(Boolean).length : 0
            const remoteUrl = await gitVal(['remote', 'get-url', 'origin'])

            res.end(
              JSON.stringify({
                ok: true,
                isDir: true,
                hasGit: true,
                hasCommits,
                branch,
                dirtyCount,
                gitUserName,
                gitUserEmail,
                remoteUrl,
                tools,
                message: hasCommits ? 'Git 仓库校验通过' : '已初始化 Git，但尚无提交记录（建议创建空初始提交以启用 worktree 隔离）',
              }),
            )
            return
          }


          if (urlPath === '/api/repo/files' && req.method === 'POST') {
            const { path: repoPath = '' } = (await readJsonBody(req)) as { path?: string }
            const root = repoPath.trim()
            if (!root || !fs.existsSync(root) || !fs.statSync(root).isDirectory()) {
              res.end(JSON.stringify({ ok: false, files: [], message: '项目目录不存在' }))
              return
            }
            const ignore = new Set(['node_modules', '.git', 'dist', 'build', 'target', '.next', '.vite', 'coverage'])
            const exts = new Set(['.ts', '.tsx', '.js', '.jsx', '.rs', '.py', '.go', '.json', '.toml', '.css', '.html', '.md'])
            const out: string[] = []
            const walk = (dir: string, rel: string) => {
              if (out.length >= 160) return
              for (const ent of fs.readdirSync(dir, { withFileTypes: true })) {
                if (out.length >= 160) break
                if (ignore.has(ent.name)) continue
                const nextRel = rel ? `${rel}/${ent.name}` : ent.name
                const full = path.join(dir, ent.name)
                if (ent.isDirectory()) walk(full, nextRel)
                else if (exts.has(path.extname(ent.name).toLowerCase())) out.push(nextRel)
              }
            }
            walk(root, '')
            let gitDiff = ''
            try {
              const { stdout } = await execFileAsync('git', ['-C', root, 'diff'], { timeout: 3000 })
              gitDiff = stdout.slice(0, 12000)
            } catch {
              // non-git or empty
            }
            res.end(JSON.stringify({ ok: true, files: out, gitDiff }))
            return
          }


          if (urlPath === '/api/repo/search' && req.method === 'POST') {
            const { path: repoPath = '', terms = [] } = (await readJsonBody(req)) as { path?: string; terms?: string[] }
            const root = repoPath.trim()
            if (!root || !fs.existsSync(root)) {
              res.end(JSON.stringify({ ok: false, hits: [] }))
              return
            }
            const ignore = new Set(['node_modules', '.git', 'dist', 'build', 'target', '.next', '.vite', 'coverage'])
            const exts = new Set(['.ts', '.tsx', '.js', '.jsx', '.rs', '.py', '.go', '.json', '.css', '.html'])
            const cleanTerms = terms.map((t) => t.trim().toLowerCase()).filter((t) => t.length >= 2).slice(0, 10)
            const hits: { file: string; line: number; text: string }[] = []
            const walkSearch = (dir: string, rel: string) => {
              if (hits.length >= 30) return
              for (const ent of fs.readdirSync(dir, { withFileTypes: true })) {
                if (hits.length >= 30) break
                if (ignore.has(ent.name)) continue
                const nextRel = rel ? `${rel}/${ent.name}` : ent.name
                const full = path.join(dir, ent.name)
                if (ent.isDirectory()) {
                  walkSearch(full, nextRel)
                } else if (exts.has(path.extname(ent.name).toLowerCase()) && cleanTerms.length > 0) {
                  try {
                    const raw = fs.readFileSync(full, 'utf8')
                    if (raw.length > 160000) continue
                    const lines = raw.split(/\r?\n/)
                    for (let i = 0; i < lines.length; i++) {
                      const lower = lines[i].toLowerCase()
                      if (cleanTerms.some((t) => lower.includes(t))) {
                        hits.push({ file: nextRel, line: i + 1, text: lines[i].trim().slice(0, 120) })
                        if (hits.length >= 30) break
                      }
                    }
                  } catch { /* ignore */ }
                }
              }
            }
            walkSearch(root, '')
            res.end(JSON.stringify({ ok: true, hits }))
            return
          }


          if (urlPath === '/api/repo/read-files' && req.method === 'POST') {
            const { path: repoPath = '', files = [] } = (await readJsonBody(req)) as { path?: string; files?: string[] }
            const root = path.resolve(repoPath.trim())
            const items: { file: string; content: string; truncated: boolean }[] = []
            const maxChars = 160000
            for (const f of files.slice(0, 8)) {
              const abs = path.resolve(root, f)
              if (!abs.startsWith(root + path.sep) && abs !== root) continue
              if (fs.existsSync(abs) && fs.statSync(abs).isFile()) {
                const raw = fs.readFileSync(abs, 'utf8')
                const truncated = raw.length > maxChars
                items.push({ file: f.replace(/\\/g, '/'), content: truncated ? raw.slice(0, maxChars) : raw, truncated })
              }
            }
            res.end(JSON.stringify({ ok: true, items }))
            return
          }


          if (urlPath === '/api/repo/run' && req.method === 'POST') {
            const { path: repoPath = '', command = '' } = (await readJsonBody(req)) as { path?: string; command?: string }
            const root = repoPath.trim()
            if (!root || !fs.existsSync(root)) {
              res.end(JSON.stringify({ ok: false, exitCode: 1, stdout: '', stderr: '目录不存在', durationMs: 0 }))
              return
            }
            const t0 = Date.now()
            try {
              const { stdout, stderr } = await execAsync(command, { cwd: root, timeout: 45000, maxBuffer: 2 * 1024 * 1024 })
              res.end(JSON.stringify({ ok: true, exitCode: 0, stdout: stdout.slice(-8000), stderr: stderr.slice(-8000), durationMs: Date.now() - t0 }))
            } catch (e: unknown) {
              const err = e as { code?: number; stdout?: string; stderr?: string; message?: string }
              res.end(
                JSON.stringify({
                  ok: false,
                  exitCode: typeof err.code === 'number' ? err.code : 1,
                  stdout: String(err.stdout ?? '').slice(-8000),
                  stderr: String(err.stderr || err.message || '').slice(-8000),
                  durationMs: Date.now() - t0,
                }),
              )
            }
            return
          }


          if (urlPath === '/api/repo/run-stream' && req.method === 'POST') {
            const { path: repoPath = '', command = '' } = (await readJsonBody(req)) as { path?: string; command?: string }
            const root = repoPath.trim()
            if (!root || !fs.existsSync(root) || !command.trim()) {
              res.end(JSON.stringify({ type: 'done', ok: false, exitCode: 1, stdout: '', stderr: '目录或命令无效', durationMs: 0 }) + '\n')
              return
            }
            const runId = `cmd-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`
            const t0 = Date.now()
            res.setHeader('Content-Type', 'application/x-ndjson; charset=utf-8')
            res.setHeader('Cache-Control', 'no-cache')
            res.write(JSON.stringify({ type: 'start', runId, command }) + '\n')
            const child = spawn(command, { cwd: root, shell: true })
            activeStreamCmds.set(runId, child)
            let stdoutAcc = ''
            let stderrAcc = ''
            const timer = setTimeout(() => {
              try {
                child.kill('SIGTERM')
              } catch {
                // ignore
              }
            }, 60000)

            child.stdout?.on('data', (buf: Buffer) => {
              const text = buf.toString('utf8')
              stdoutAcc = (stdoutAcc + text).slice(-12000)
              res.write(JSON.stringify({ type: 'chunk', stream: 'stdout', text }) + '\n')
            })
            child.stderr?.on('data', (buf: Buffer) => {
              const text = buf.toString('utf8')
              stderrAcc = (stderrAcc + text).slice(-12000)
              res.write(JSON.stringify({ type: 'chunk', stream: 'stderr', text }) + '\n')
            })
            child.on('close', (code) => {
              clearTimeout(timer)
              activeStreamCmds.delete(runId)
              const exitCode = typeof code === 'number' ? code : 1
              res.end(
                JSON.stringify({
                  type: 'done',
                  ok: exitCode === 0,
                  exitCode,
                  stdout: stdoutAcc.slice(-8000),
                  stderr: stderrAcc.slice(-8000),
                  durationMs: Date.now() - t0,
                }) + '\n',
              )
            })
            child.on('error', (err) => {
              clearTimeout(timer)
              activeStreamCmds.delete(runId)
              res.end(
                JSON.stringify({
                  type: 'done',
                  ok: false,
                  exitCode: 1,
                  stdout: stdoutAcc.slice(-8000),
                  stderr: err.message,
                  durationMs: Date.now() - t0,
                }) + '\n',
              )
            })
            return
          }


          if (urlPath === '/api/repo/run-kill' && req.method === 'POST') {
            const { runId = '' } = (await readJsonBody(req)) as { runId?: string }
            const child = activeStreamCmds.get(runId)
            if (!child) {
              res.end(JSON.stringify({ ok: false, message: '未找到运行中的命令或已结束' }))
              return
            }
            try {
              child.kill('SIGTERM')
              activeStreamCmds.delete(runId)
              res.end(JSON.stringify({ ok: true, message: '已中止命令执行' }))
            } catch (e) {
              res.end(JSON.stringify({ ok: false, message: e instanceof Error ? e.message : '中止失败' }))
            }
            return
          }


          if (urlPath === '/api/provider/chat' && req.method === 'POST') {
            const {
              kind = 'openai',
              baseUrl = '',
              apiKey = '',
              model = '',
              strength = 'medium',
              systemPrompt = '',
              userPrompt = '',
              messages: rawMessages,
            } = (await readJsonBody(req)) as {
              kind?: string
              baseUrl?: string
              apiKey?: string
              model?: string
              strength?: string
              systemPrompt?: string
              userPrompt?: string
              messages?: { role: string; content: string; images?: { mimeType?: string; dataUrl?: string }[] }[]
            }

            const convMessages =
              Array.isArray(rawMessages) && rawMessages.length > 0
                ? rawMessages.map((m) => ({
                    role: m.role === 'assistant' ? 'assistant' : 'user',
                    content: String(m.content ?? ''),
                    images: Array.isArray(m.images)
                      ? m.images.filter((im) => typeof im?.dataUrl === 'string' && im.dataUrl.startsWith('data:image/'))
                      : [],
                  }))
                : [{ role: 'user', content: userPrompt, images: [] as { mimeType?: string; dataUrl?: string }[] }]

            const parseDataUrl = (dataUrl: string, fallbackMime = 'image/png') => {
              const m = dataUrl.match(/^data:([^;]+);base64,(.+)$/)
              return m ? { mimeType: m[1], base64: m[2] } : { mimeType: fallbackMime, base64: '' }
            }

            const base = baseUrl.trim().replace(/\/+$/, '')
            const effort = strength === 'max' ? 'high' : strength
            let usage: { inputTokens: number; outputTokens: number } | undefined
            const t0 = Date.now()

            const postJson = async (target: string, hdrs: Record<string, string>, payload: unknown) => {
              const ctrl = new AbortController()
              const timer = setTimeout(() => ctrl.abort(), 90000)
              const onReqClose = () => ctrl.abort()
              req.on('close', onReqClose)
              try {
                const r = await fetch(target, {
                  method: 'POST',
                  headers: { 'Content-Type': 'application/json', ...hdrs },
                  body: JSON.stringify(payload),
                  signal: ctrl.signal,
                })
                const text = await r.text()
                return { r, text }
              } finally {
                req.off('close', onReqClose)
                clearTimeout(timer)
              }
            }

            try {
              if (kind === 'anthropic') {
                const antMsgs = convMessages.map((m) =>
                  m.role === 'user' && m.images.length > 0
                    ? {
                        role: 'user',
                        content: [
                          ...m.images.map((im) => {
                            const { mimeType, base64 } = parseDataUrl(im.dataUrl ?? '', im.mimeType)
                            return { type: 'image', source: { type: 'base64', media_type: mimeType, data: base64 } }
                          }),
                          { type: 'text', text: m.content },
                        ],
                      }
                    : { role: m.role, content: m.content },
                )
                let target = `${base}/messages`
                let { r, text } = await postJson(
                  target,
                  { 'x-api-key': apiKey.trim(), 'anthropic-version': '2023-06-01' },
                  { model, max_tokens: 4096, system: systemPrompt, messages: antMsgs },
                )
                if (!r.ok && !text.trim().startsWith('{')) {
                  try {
                    const u = new URL(base)
                    if (u.pathname === '/' || u.pathname === '') {
                      const retry = await postJson(
                        `${base}/v1/messages`,
                        { 'x-api-key': apiKey.trim(), 'anthropic-version': '2023-06-01' },
                        { model, max_tokens: 4096, system: systemPrompt, messages: antMsgs },
                      )
                      r = retry.r
                      text = retry.text
                    }
                  } catch { /* ignore */ }
                }
                const latencyMs = Date.now() - t0
                if (!r.ok) {
                  res.end(JSON.stringify(buildProviderErrorPayload(r, text, latencyMs)))
                  return
                }
                const j = JSON.parse(text) as { content?: { text?: string }[]; usage?: { input_tokens?: number; output_tokens?: number } }
                usage = j.usage ? { inputTokens: j.usage.input_tokens ?? 0, outputTokens: j.usage.output_tokens ?? 0 } : undefined
                const content = (j.content ?? []).map((c) => c.text ?? '').join('')
                res.end(JSON.stringify({ ok: true, status: r.status, latencyMs, content, ...(usage ? { usage } : {}), message: `HTTP ${r.status} (${latencyMs}ms)` }))
                return
              }

              if (kind === 'gemini') {
                const target = `${base}/models/${encodeURIComponent(model)}:generateContent?key=${encodeURIComponent(apiKey.trim())}`
                const { r, text } = await postJson(target, {}, {
                  systemInstruction: { parts: [{ text: systemPrompt }] },
                  contents: convMessages.map((m) => ({
                    role: m.role === 'assistant' ? 'model' : 'user',
                    parts: [
                      ...(m.role === 'user'
                        ? m.images.map((im) => {
                            const { mimeType, base64 } = parseDataUrl(im.dataUrl ?? '', im.mimeType)
                            return { inlineData: { mimeType, data: base64 } }
                          })
                        : []),
                      { text: m.content },
                    ],
                  })),
                })
                const latencyMs = Date.now() - t0
                if (!r.ok) {
                  res.end(JSON.stringify(buildProviderErrorPayload(r, text, latencyMs)))
                  return
                }
                const j = JSON.parse(text) as { candidates?: { content?: { parts?: { text?: string }[] } }[]; usageMetadata?: { promptTokenCount?: number; candidatesTokenCount?: number } }
                usage = j.usageMetadata ? { inputTokens: j.usageMetadata.promptTokenCount ?? 0, outputTokens: j.usageMetadata.candidatesTokenCount ?? 0 } : undefined
                const content = j.candidates?.[0]?.content?.parts?.map((p) => p.text ?? '').join('') ?? ''
                res.end(JSON.stringify({ ok: true, status: r.status, latencyMs, content, ...(usage ? { usage } : {}), message: `HTTP ${r.status} (${latencyMs}ms)` }))
                return
              }

              if (kind === 'ollama') {
                const target = `${base}/api/chat`
                const { r, text } = await postJson(target, {}, {
                  model,
                  stream: false,
                  messages: [
                    { role: 'system', content: systemPrompt },
                    ...convMessages.map((m) =>
                      m.role === 'user' && m.images.length > 0
                        ? {
                            role: 'user',
                            content: m.content,
                            images: m.images.map((im) => parseDataUrl(im.dataUrl ?? '', im.mimeType).base64).filter(Boolean),
                          }
                        : { role: m.role, content: m.content },
                    ),
                  ],
                })
                const latencyMs = Date.now() - t0
                if (!r.ok) {
                  res.end(JSON.stringify(buildProviderErrorPayload(r, text, latencyMs)))
                  return
                }
                const j = JSON.parse(text) as { message?: { content?: string }; prompt_eval_count?: number; eval_count?: number }
                usage = j.prompt_eval_count !== undefined || j.eval_count !== undefined ? { inputTokens: j.prompt_eval_count ?? 0, outputTokens: j.eval_count ?? 0 } : undefined
                res.end(JSON.stringify({ ok: true, status: r.status, latencyMs, content: j.message?.content ?? '', ...(usage ? { usage } : {}), message: `HTTP ${r.status} (${latencyMs}ms)` }))
                return
              }

              // OpenAI 兼容协议
              const oaiMsgs = convMessages.map((m) =>
                m.role === 'user' && m.images.length > 0
                  ? {
                      role: 'user',
                      content: [
                        { type: 'text', text: m.content },
                        ...m.images.map((im) => ({ type: 'image_url', image_url: { url: im.dataUrl } })),
                      ],
                    }
                  : { role: m.role, content: m.content },
              )
              const hdrs = apiKey.trim() ? { Authorization: `Bearer ${apiKey.trim()}` } : {}
              const bodyWithEffort = {
                model,
                reasoning_effort: effort,
                messages: [
                  { role: 'system', content: systemPrompt },
                  ...oaiMsgs,
                ],
              }
              const bodyPlain = {
                model,
                messages: [
                  { role: 'system', content: systemPrompt },
                  ...oaiMsgs,
                ],
              }
              let target = `${base}/chat/completions`
              let { r, text } = await postJson(target, hdrs, bodyWithEffort)
              if ((!r.ok && !text.trim().startsWith('{')) || r.status === 404) {
                try {
                  const u = new URL(base)
                  if (u.pathname === '/' || u.pathname === '') {
                    target = `${base}/v1/chat/completions`
                    const v1Res = await postJson(target, hdrs, bodyWithEffort)
                    r = v1Res.r
                    text = v1Res.text
                  }
                } catch { /* ignore */ }
              }
              if (!r.ok && r.status === 400 && /reasoning_effort|unsupported/i.test(text)) {
                const retry = await postJson(target, hdrs, bodyPlain)
                r = retry.r
                text = retry.text
              }
              const latencyMs = Date.now() - t0
              if (!r.ok) {
                res.end(JSON.stringify(buildProviderErrorPayload(r, text, latencyMs)))
                return
              }
              const j = JSON.parse(text) as { choices?: { message?: { content?: string } }[]; usage?: { prompt_tokens?: number; completion_tokens?: number } }
              usage = j.usage ? { inputTokens: j.usage.prompt_tokens ?? 0, outputTokens: j.usage.completion_tokens ?? 0 } : undefined
              const content = j.choices?.[0]?.message?.content ?? ''
              res.end(JSON.stringify({ ok: true, status: r.status, latencyMs, content, ...(usage ? { usage } : {}), message: `HTTP ${r.status} (${latencyMs}ms)` }))
            } catch (e) {
              res.end(JSON.stringify({ ok: false, status: 0, latencyMs: Date.now() - t0, content: '', message: `请求失败: ${e instanceof Error ? e.message : String(e)}` }))
            }
            return
          }


          if (urlPath === '/api/web/fetch' && req.method === 'POST') {
            const { url = '' } = (await readJsonBody(req)) as { url?: string }
            const trimmed = url.trim()
            if (!/^https?:\/\/.+/i.test(trimmed)) {
              res.end(JSON.stringify({ ok: false, status: 0, title: '', content: '', message: '仅支持 http:// 或 https:// 链接' }))
              return
            }
            const ctrl = new AbortController()
            const timer = setTimeout(() => ctrl.abort(), 15000)
            try {
              const r = await fetch(trimmed, {
                headers: { 'User-Agent': 'StarArk-Workbench/1.0' },
                signal: ctrl.signal,
              })
              const raw = await r.text()
              if (!r.ok) {
                res.end(JSON.stringify({ ok: false, status: r.status, title: '', content: '', message: `HTTP ${r.status}` }))
                return
              }
              const titleMatch = raw.match(/<title[^>]*>([\s\S]*?)<\/title>/i)
              const title = titleMatch ? titleMatch[1].replace(/\s+/g, ' ').trim() : ''
              const cleaned = raw
                .replace(/<script[\s\S]*?<\/script>/gi, ' ')
                .replace(/<style[\s\S]*?<\/style>/gi, ' ')
                .replace(/<noscript[\s\S]*?<\/noscript>/gi, ' ')
                .replace(/<\/(p|div|li|h[1-6]|tr|pre|br)\s*>/gi, '\n')
                .replace(/<[^>]+>/g, ' ')
                .replace(/&nbsp;/gi, ' ')
                .replace(/&amp;/gi, '&')
                .replace(/&lt;/gi, '<')
                .replace(/&gt;/gi, '>')
                .replace(/&quot;/gi, '"')
                .replace(/[ \t]+/g, ' ')
                .replace(/\n\s*\n+/g, '\n\n')
                .trim()
              const truncated = cleaned.slice(0, 12000)
              res.end(JSON.stringify({ ok: true, status: r.status, title, content: truncated, message: `HTTP ${r.status} (${truncated.length} 字符)` }))
            } catch (e) {
              res.end(JSON.stringify({ ok: false, status: 0, title: '', content: '', message: `抓取失败: ${e instanceof Error ? e.message : String(e)}` }))
            } finally {
              clearTimeout(timer)
            }
            return
          }


          if (urlPath === '/api/repo/worktree-verify' && req.method === 'POST') {
            const { path: repoPath = '', command = '', patches = [] } = (await readJsonBody(req)) as {
              path?: string
              command?: string
              patches?: { file: string; content: string }[]
            }
            const root = path.resolve(repoPath.trim())
            if (!fs.existsSync(root)) {
              res.end(JSON.stringify({ ok: false, isolated: false, exitCode: 1, stdout: '', stderr: '目录不存在', durationMs: 0, message: '目录不存在' }))
              return
            }
            const shell = process.platform === 'win32' ? 'cmd.exe' : 'sh'
            const t0 = Date.now()
            let hasCommits = false
            try {
              await execFileAsync('git', ['-C', root, 'rev-parse', '--verify', 'HEAD'], { timeout: 3000 })
              hasCommits = true
            } catch {
              hasCommits = false
            }

            if (!hasCommits) {
              // 无 Git 提交时，执行只读命令校验
              try {
                const { stdout, stderr } = await execFileAsync(shell, [process.platform === 'win32' ? '/c' : '-c', command], { cwd: root, timeout: 45000 })
                res.end(JSON.stringify({ ok: true, isolated: false, exitCode: 0, stdout: stdout.slice(-4000), stderr: stderr.slice(-4000), durationMs: Date.now() - t0, message: '非 Git/无提交仓库：已执行当前目录校验' }))
              } catch (e: unknown) {
                const err = e as { code?: number; stdout?: string; stderr?: string; message?: string }
                res.end(JSON.stringify({ ok: false, isolated: false, exitCode: err.code ?? 1, stdout: String(err.stdout ?? ''), stderr: String(err.stderr || err.message || ''), durationMs: Date.now() - t0, message: '校验命令未通过' }))
              }
              return
            }

            const wtDir = path.join(os.tmpdir(), `starark-wt-${Date.now()}`)
            try {
              await execFileAsync('git', ['-C', root, 'worktree', 'add', '--detach', wtDir, 'HEAD'], { timeout: 15000 })
              // 将主工作区当前未提交/未追踪的源码同步到影子目录（含 tsconfig/package.json 等），确保沙箱基于最新工作态
              try {
                const { stdout: stOut } = await execFileAsync('git', ['-C', root, 'status', '--porcelain'], { timeout: 5000 })
                for (const line of stOut.split(/\r?\n/)) {
                  if (!line || line.length < 4) continue
                  const rel = line.slice(3).trim().replace(/^"|"$/g, '')
                  if (!rel || /(^|\/)(node_modules|\.git|dist|target|\.vite)(\/|$)/.test(rel)) continue
                  const srcAbs = path.resolve(root, rel)
                  const dstAbs = path.resolve(wtDir, rel)
                  if (!srcAbs.startsWith(root + path.sep) || !dstAbs.startsWith(wtDir + path.sep)) continue
                  if (fs.existsSync(srcAbs) && fs.statSync(srcAbs).isDirectory()) {
                    fs.cpSync(srcAbs, dstAbs, { recursive: true, filter: (p) => !/(node_modules|\.git|dist|target)/.test(p) })
                  } else if (fs.existsSync(srcAbs)) {
                    fs.mkdirSync(path.dirname(dstAbs), { recursive: true })
                    fs.copyFileSync(srcAbs, dstAbs)
                  }
                }
              } catch { /* ignore */ }
              // 仅把当前补丁写入临时影子 worktree，主工作区零污染
              for (const p of patches) {
                const abs = path.resolve(wtDir, p.file)
                if (!abs.startsWith(wtDir + path.sep) && abs !== wtDir) continue
                fs.mkdirSync(path.dirname(abs), { recursive: true })
                fs.writeFileSync(abs, p.content, 'utf8')
              }
              // 若为 Node 项目且影子目录无 node_modules，软链过去以支持 tsc/test
              const nmSrc = path.join(root, 'node_modules')
              const nmDst = path.join(wtDir, 'node_modules')
              if (fs.existsSync(nmSrc) && !fs.existsSync(nmDst)) {
                try {
                  fs.symlinkSync(nmSrc, nmDst, process.platform === 'win32' ? 'junction' : 'dir')
                } catch { /* ignore */ }
              }
              const { stdout, stderr } = await execFileAsync(shell, [process.platform === 'win32' ? '/c' : '-c', command], { cwd: wtDir, timeout: 45000, maxBuffer: 2 * 1024 * 1024 })
              res.end(JSON.stringify({ ok: true, isolated: true, exitCode: 0, stdout: stdout.slice(-4000), stderr: stderr.slice(-4000), durationMs: Date.now() - t0, message: `Worktree 影子沙箱校验通过 (${Date.now() - t0}ms)` }))
            } catch (e: unknown) {
              const err = e as { code?: number; stdout?: string; stderr?: string; message?: string }
              res.end(JSON.stringify({ ok: false, isolated: true, exitCode: err.code ?? 1, stdout: String(err.stdout ?? '').slice(-4000), stderr: String(err.stderr || err.message || '').slice(-4000), durationMs: Date.now() - t0, message: 'Worktree 影子沙箱校验失败' }))
            } finally {
              try {
                const nmDst = path.join(wtDir, 'node_modules')
                if (fs.existsSync(nmDst)) fs.rmSync(nmDst, { recursive: true, force: true })
              } catch { /* ignore */ }
              try {
                await execFileAsync('git', ['-C', root, 'worktree', 'remove', '--force', wtDir], { timeout: 10000 })
              } catch {
                try { fs.rmSync(wtDir, { recursive: true, force: true }) } catch { /* ignore */ }
              }
            }
            return
          }


          if (urlPath === '/api/repo/open-ide' && req.method === 'POST') {
            const { path: repoPath = '', file = '', line = 1, ide = 'Cursor' } = (await readJsonBody(req)) as {
              path?: string
              file?: string
              line?: number
              ide?: string
            }
            const root = path.resolve(repoPath.trim())
            const abs = file ? path.resolve(root, file) : root
            const cmd = ide === 'VS Code' ? 'code' : ide === 'Zed' ? 'zed' : 'cursor'
            const loc = `${abs}:${line}`
            const cliArgs = ide === 'Zed' ? [loc] : ['-g', loc]
            try {
              if (process.platform === 'win32') {
                let resolved = ''
                try {
                  const { stdout } = await execFileAsync('where.exe', [cmd], { timeout: 2000 })
                  resolved = stdout.split(/\r?\n/)[0]?.trim() || ''
                } catch {
                  const localApp = process.env.LOCALAPPDATA || ''
                  const fallbacks =
                    ide === 'Cursor'
                      ? [path.join(localApp, 'Programs', 'cursor', 'Cursor.exe')]
                      : ide === 'VS Code'
                        ? [path.join(localApp, 'Programs', 'Microsoft VS Code', 'bin', 'code.cmd')]
                        : []
                  resolved = fallbacks.find((p) => p && fs.existsSync(p)) || ''
                }
                if (!resolved) {
                  res.end(
                    JSON.stringify({
                      ok: false,
                      message: `未检测到 ${ide} 命令行（可在「设置 → 仓库与沙箱」切换为已安装的 VS Code，或在 ${ide} 内安装 CLI）`,
                    }),
                  )
                  return
                }
                const isCmd = /\.(cmd|bat)$/i.test(resolved) || !/\.[a-z]+$/i.test(resolved)
                if (isCmd) {
                  execFile('cmd.exe', ['/c', resolved, ...cliArgs], { windowsHide: true }, () => {})
                } else {
                  execFile(resolved, cliArgs, { windowsHide: true }, () => {})
                }
              } else {
                await execFileAsync('which', [cmd], { timeout: 2000 })
                execFile(cmd, cliArgs, () => {})
              }
              res.end(JSON.stringify({ ok: true, message: `已调用 ${ide} 打开 ${file || root}:${line}` }))
            } catch {
              res.end(JSON.stringify({ ok: false, message: `未检测到 ${ide} 命令行工具，请在设置中切换编辑器` }))
            }
            return
          }


          if (urlPath === '/api/repo/commit' && req.method === 'POST') {
            const { path: repoPath = '', files = [], message = '', stageAll = false } = (await readJsonBody(req)) as {
              path?: string
              files?: string[]
              message?: string
              stageAll?: boolean
            }
            const root = repoPath.trim()
            if (!root || !message.trim()) {
              res.end(JSON.stringify({ ok: false, hash: '', message: '缺少仓库路径或 Commit 说明' }))
              return
            }
            try {
              if (stageAll) {
                await execFileAsync('git', ['-C', root, 'add', '-A'], { timeout: 5000 })
              } else if (files.length > 0) {
                await execFileAsync('git', ['-C', root, 'add', '--', ...files], { timeout: 5000 })
              }
              await execFileAsync('git', ['-C', root, 'commit', '-m', message.trim()], { timeout: 8000 })
              const { stdout } = await execFileAsync('git', ['-C', root, 'rev-parse', '--short', 'HEAD'], { timeout: 3000 })
              const hash = stdout.trim()
              res.end(JSON.stringify({ ok: true, hash, message: `已提交至 Git (${hash})` }))
            } catch (e: unknown) {
              const err = e as { stderr?: string; message?: string }
              res.end(JSON.stringify({ ok: false, hash: '', message: (err.stderr || err.message || 'Git 提交失败').trim() }))
            }
            return
          }


          if (urlPath === '/api/repo/git-branches' && req.method === 'POST') {
            const { path: repoPath = '' } = (await readJsonBody(req)) as { path?: string }
            const root = repoPath.trim()
            if (!root || !fs.existsSync(root)) {
              res.end(JSON.stringify({ ok: false, hasGit: false, current: '', branches: [], message: '仓库目录不存在' }))
              return
            }
            if (!fs.existsSync(path.join(root, '.git'))) {
              res.end(JSON.stringify({ ok: true, hasGit: false, current: '', branches: [], message: '未初始化 Git 仓库' }))
              return
            }
            try {
              const { stdout: curOut } = await execFileAsync('git', ['-C', root, 'branch', '--show-current'], { timeout: 3000 })
              const current = curOut.trim()
              const { stdout: listOut } = await execFileAsync(
                'git',
                ['-C', root, 'for-each-ref', '--sort=-committerdate', '--format=%(refname:short)|%(HEAD)|%(upstream:short)|%(upstream:track,nobracket)|%(subject)', 'refs/heads', 'refs/remotes'],
                { timeout: 4000 },
              )
              const branches = listOut
                .split(/\r?\n/)
                .map((line) => line.trim())
                .filter(Boolean)
                .filter((line) => !line.includes('/HEAD|'))
                .map((line) => {
                  const [name = '', head = '', upstream = '', track = '', subject = ''] = line.split('|')
                  const isRemote = !upstream && name.includes('/') && !line.startsWith(current + '|') && !name.startsWith('feat/') && !name.startsWith('fix/') && !name.startsWith('chore/')
                  return {
                    name,
                    isCurrent: head === '*' || name === current,
                    isRemote: name.startsWith('origin/') || isRemote,
                    upstream: upstream || '',
                    track: track || '',
                    lastCommit: subject || '',
                  }
                })
              const safeGitConfig = async (args: string[]) => {
                try {
                  return (await execFileAsync('git', ['-C', root, ...args], { timeout: 2500 })).stdout.trim()
                } catch {
                  return ''
                }
              }
              const [remoteUrl, userName, userEmail] = await Promise.all([
                safeGitConfig(['remote', 'get-url', 'origin']),
                safeGitConfig(['config', 'user.name']),
                safeGitConfig(['config', 'user.email']),
              ])
              res.end(JSON.stringify({ ok: true, hasGit: true, current, branches, config: { remoteUrl, userName, userEmail } }))
            } catch (e: unknown) {
              const err = e as { stderr?: string; message?: string }
              res.end(JSON.stringify({ ok: false, hasGit: true, current: '', branches: [], message: (err.stderr || err.message || '读取分支失败').trim() }))
            }
            return
          }


          if (urlPath === '/api/repo/git-branch-action' && req.method === 'POST') {
            const {
              path: repoPath = '',
              action = '',
              branch = '',
              newName = '',
              force = false,
              remoteUrl = '',
              userName = '',
              userEmail = '',
            } = (await readJsonBody(req)) as {
              path?: string
              action?: 'checkout' | 'create' | 'rename' | 'delete' | 'fetch' | 'pull' | 'push' | 'merge-main' | 'set-config'
              branch?: string
              newName?: string
              force?: boolean
              remoteUrl?: string
              userName?: string
              userEmail?: string
            }
            const root = repoPath.trim()
            if (!root || !fs.existsSync(path.join(root, '.git'))) {
              res.end(JSON.stringify({ ok: false, current: '', message: '未检测到有效 Git 仓库' }))
              return
            }
            try {
              let output = ''
              let message = ''
              if (action === 'checkout') {
                const target = branch.replace(/^origin\//, '').trim()
                if (!target) throw new Error('缺少目标分支名')
                const r = await execFileAsync('git', ['-C', root, 'checkout', target], { timeout: 8000 })
                output = (r.stdout + '\n' + r.stderr).trim()
                message = `已切换到分支 ${target}`
              } else if (action === 'create') {
                const target = branch.trim()
                if (!target) throw new Error('请输入新分支名称')
                const r = await execFileAsync('git', ['-C', root, 'checkout', '-b', target], { timeout: 8000 })
                output = (r.stdout + '\n' + r.stderr).trim()
                message = `已创建并切换到分支 ${target}`
              } else if (action === 'rename') {
                const from = branch.trim()
                const to = newName.trim()
                if (!from || !to) throw new Error('缺少原分支名或新分支名')
                const r = await execFileAsync('git', ['-C', root, 'branch', '-m', from, to], { timeout: 5000 })
                output = (r.stdout + '\n' + r.stderr).trim()
                message = `已将分支 ${from} 重命名为 ${to}`
              } else if (action === 'delete') {
                const target = branch.trim()
                if (!target) throw new Error('缺少要删除的分支名')
                const r = await execFileAsync('git', ['-C', root, 'branch', force ? '-D' : '-d', target], { timeout: 5000 })
                output = (r.stdout + '\n' + r.stderr).trim()
                message = `已删除本地分支 ${target}`
              } else if (action === 'fetch') {
                const r = await execFileAsync('git', ['-C', root, 'fetch', '--all', '--prune'], { timeout: 20000 })
                output = (r.stdout + '\n' + r.stderr).trim()
                message = '已完成远端分支同步 (fetch --all --prune)'
              } else if (action === 'set-config') {
                const url = remoteUrl.trim()
                if (url) {
                  let hasOrigin = false
                  try {
                    await execFileAsync('git', ['-C', root, 'remote', 'get-url', 'origin'], { timeout: 2500 })
                    hasOrigin = true
                  } catch {
                    hasOrigin = false
                  }
                  await execFileAsync('git', ['-C', root, 'remote', hasOrigin ? 'set-url' : 'add', 'origin', url], { timeout: 4000 })
                }
                if (userName.trim()) {
                  await execFileAsync('git', ['-C', root, 'config', '--local', 'user.name', userName.trim()], { timeout: 3000 })
                }
                if (userEmail.trim()) {
                  await execFileAsync('git', ['-C', root, 'config', '--local', 'user.email', userEmail.trim()], { timeout: 3000 })
                }
                message = '已保存仓库 Git 配置'
              } else if (action === 'pull') {
                const r = await execFileAsync('git', ['-C', root, 'pull', '--rebase'], { timeout: 20000 })
                output = (r.stdout + '\n' + r.stderr).trim()
                message = '已完成拉取同步 (pull --rebase)'
              } else if (action === 'push') {
                const cur = (await execFileAsync('git', ['-C', root, 'branch', '--show-current'], { timeout: 3000 })).stdout.trim()
                const r = await execFileAsync('git', ['-C', root, 'push', '-u', 'origin', cur || 'HEAD'], { timeout: 20000 })
                output = (r.stdout + '\n' + r.stderr).trim()
                message = `已推送 ${cur || 'HEAD'} 到远端`
              } else if (action === 'merge-main') {
                const target = branch.trim() || 'main'
                const r = await execFileAsync('git', ['-C', root, 'merge', target], { timeout: 15000 })
                output = (r.stdout + '\n' + r.stderr).trim()
                message = `已将 ${target} 合并到当前分支`
              } else {
                throw new Error(`不支持的分支操作: ${action}`)
              }
              const current = (await execFileAsync('git', ['-C', root, 'branch', '--show-current'], { timeout: 3000 })).stdout.trim()
              res.end(JSON.stringify({ ok: true, current, message, output }))
            } catch (e: unknown) {
              const err = e as { stderr?: string; stdout?: string; message?: string }
              const raw = (err.stderr || err.stdout || err.message || 'Git 分支操作失败').trim()
              let friendly = raw
              if (/does not appear to be a git repository|No configured push destination|No such remote/i.test(raw)) {
                friendly = `未配置远端仓库 origin：请先在下方「Git 配置」中填写 Remote URL。\n(${raw})`
              } else if (/Authentication failed|Permission denied|could not read Username/i.test(raw)) {
                friendly = `远端鉴权失败：请检查系统 SSH Key 或 Git Credential Manager 登录状态。\n(${raw})`
              }
              res.end(JSON.stringify({
                ok: false,
                current: '',
                message: friendly,
                output: raw,
              }))
            }
            return
          }


          if (urlPath === '/api/repo/git-status-detail' && req.method === 'POST') {
            const { path: repoPath = '' } = (await readJsonBody(req)) as { path?: string }
            const root = repoPath.trim()
            if (!root || !fs.existsSync(path.join(root, '.git'))) {
              res.end(JSON.stringify({ ok: true, hasGit: false, branch: '', staged: [], unstaged: [], untracked: [] }))
              return
            }
            try {
              const branch = (await execFileAsync('git', ['-C', root, 'branch', '--show-current'], { timeout: 3000 })).stdout.trim()
              const st = (await execFileAsync('git', ['-C', root, 'status', '--porcelain=v1'], { timeout: 5000 })).stdout
              const staged: { status: string; file: string }[] = []
              const unstaged: { status: string; file: string }[] = []
              const untracked: string[] = []
              for (const line of st.split(/\r?\n/)) {
                if (!line || line.length < 4) continue
                const x = line[0]
                const y = line[1]
                const file = line.slice(3).trim().replace(/^"|"$/g, '')
                if (x === '?' && y === '?') {
                  untracked.push(file)
                } else {
                  if (x !== ' ') staged.push({ status: x, file })
                  if (y !== ' ') unstaged.push({ status: y, file })
                }
              }
              res.end(JSON.stringify({ ok: true, hasGit: true, branch, staged, unstaged, untracked }))
            } catch (e: unknown) {
              const err = e as { stderr?: string; message?: string }
              res.end(JSON.stringify({ ok: false, hasGit: true, branch: '', staged: [], unstaged: [], untracked: [], message: (err.stderr || err.message || '读取状态失败').trim() }))
            }
            return
          }


          if (urlPath === '/api/repo/git-file-diff' && req.method === 'POST') {
            const { path: repoPath = '', file = '', staged = false, untracked = false } = (await readJsonBody(req)) as {
              path?: string
              file?: string
              staged?: boolean
              untracked?: boolean
            }
            const root = repoPath.trim()
            if (!root || !file.trim()) {
              res.end(JSON.stringify({ ok: false, diff: '' }))
              return
            }
            try {
              if (untracked) {
                const abs = path.resolve(root, file)
                const raw = fs.existsSync(abs) ? fs.readFileSync(abs, 'utf8').slice(0, 12000) : ''
                res.end(JSON.stringify({ ok: true, diff: raw.split(/\r?\n/).map((l) => `+${l}`).join('\n') }))
                return
              }
              const args = staged ? ['-C', root, 'diff', '--cached', '--no-color', '--', file] : ['-C', root, 'diff', '--no-color', '--', file]
              const r = await execFileAsync('git', args, { timeout: 5000 })
              res.end(JSON.stringify({ ok: true, diff: (r.stdout || '').slice(0, 16000) || '(无文本差异)' }))
            } catch (e: unknown) {
              const err = e as { stderr?: string; message?: string }
              res.end(JSON.stringify({ ok: false, diff: (err.stderr || err.message || '读取 Diff 失败').trim() }))
            }
            return
          }


          if (urlPath === '/api/repo/git-stage-action' && req.method === 'POST') {
            const { path: repoPath = '', action = 'stage', file = '' } = (await readJsonBody(req)) as {
              path?: string
              action?: 'stage' | 'unstage'
              file?: string
            }
            const root = repoPath.trim()
            if (!root || !file.trim()) {
              res.end(JSON.stringify({ ok: false, message: '缺少仓库路径或文件' }))
              return
            }
            try {
              const args = file === '*'
                ? action === 'stage'
                  ? ['-C', root, 'add', '-A']
                  : ['-C', root, 'reset', 'HEAD']
                : action === 'stage'
                  ? ['-C', root, 'add', '--', file]
                  : ['-C', root, 'reset', 'HEAD', '--', file]
              await execFileAsync('git', args, { timeout: 5000 })
              res.end(
                JSON.stringify({
                  ok: true,
                  message: file === '*' ? (action === 'stage' ? '已暂存全部更改' : '已取消全部暂存') : action === 'stage' ? `已暂存 ${file}` : `已取消暂存 ${file}`,
                }),
              )
            } catch (e: unknown) {
              const err = e as { stderr?: string; message?: string }
              res.end(JSON.stringify({ ok: false, message: (err.stderr || err.message || '暂存操作失败').trim() }))
            }
            return
          }


          if (urlPath === '/api/repo/git-log' && req.method === 'POST') {
            const { path: repoPath = '', limit = 25 } = (await readJsonBody(req)) as { path?: string; limit?: number }
            const root = repoPath.trim()
            if (!root || !fs.existsSync(path.join(root, '.git'))) {
              res.end(JSON.stringify({ ok: true, commits: [] }))
              return
            }
            try {
              const lim = Math.min(Math.max(Number(limit) || 25, 1), 60)
              const r = await execFileAsync(
                'git',
                ['-C', root, 'log', `-n${lim}`, '--pretty=format:%H%x1f%h%x1f%an%x1f%ar%x1f%s'],
                { timeout: 5000 },
              )
              const commits = (r.stdout || '')
                .split(/\r?\n/)
                .filter(Boolean)
                .map((line) => {
                  const [hash = '', shortHash = '', author = '', date = '', subject = ''] = line.split('\x1f')
                  return { hash, shortHash, author, date, subject }
                })
              res.end(JSON.stringify({ ok: true, commits }))
            } catch {
              res.end(JSON.stringify({ ok: true, commits: [] }))
            }
            return
          }


          if (urlPath === '/api/repo/git-commit-detail' && req.method === 'POST') {
            const { path: repoPath = '', hash = '' } = (await readJsonBody(req)) as { path?: string; hash?: string }
            const root = repoPath.trim()
            if (!root || !hash.trim()) {
              res.end(JSON.stringify({ ok: false, files: [], diff: '' }))
              return
            }
            try {
              const stat = await execFileAsync('git', ['-C', root, 'show', '--name-status', '--pretty=format:', hash.trim()], { timeout: 5000 })
              const files = (stat.stdout || '')
                .split(/\r?\n/)
                .map((l) => l.trim())
                .filter(Boolean)
                .map((l) => {
                  const [status = 'M', ...rest] = l.split(/\s+/)
                  return { status, file: rest.join(' ') }
                })
              const diffRes = await execFileAsync('git', ['-C', root, 'show', '--no-color', '--pretty=format:', hash.trim()], { timeout: 6000 })
              res.end(JSON.stringify({ ok: true, files, diff: (diffRes.stdout || '').slice(0, 16000) }))
            } catch (e: unknown) {
              const err = e as { stderr?: string; message?: string }
              res.end(JSON.stringify({ ok: false, files: [], diff: (err.stderr || err.message || '读取提交详情失败').trim() }))
            }
            return
          }


          if (urlPath === '/api/repo/git-snapshot' && req.method === 'POST') {
            const { path: repoPath = '', action = 'create', ref = '' } = (await readJsonBody(req)) as {
              path?: string
              action?: 'create' | 'restore'
              ref?: string
            }
            const root = repoPath.trim()
            if (!root || !fs.existsSync(path.join(root, '.git'))) {
              res.end(JSON.stringify({ ok: false, ref: '', message: '未检测到有效 Git 仓库' }))
              return
            }
            try {
              if (action === 'create') {
                const st = (await execFileAsync('git', ['-C', root, 'stash', 'create'], { timeout: 5000 })).stdout.trim()
                const snapRef = st || (await execFileAsync('git', ['-C', root, 'rev-parse', 'HEAD'], { timeout: 3000 })).stdout.trim()
                res.end(JSON.stringify({ ok: true, ref: snapRef, message: '已创建工作区安全还原点' }))
              } else {
                const target = ref.trim()
                if (!target) throw new Error('缺少快照引用')
                await execFileAsync('git', ['-C', root, 'checkout', target, '--', '.'], { timeout: 8000 })
                res.end(JSON.stringify({ ok: true, ref: target, message: '已恢复至自动写入前的安全快照' }))
              }
            } catch (e: unknown) {
              const err = e as { stderr?: string; message?: string }
              res.end(JSON.stringify({ ok: false, ref: '', message: (err.stderr || err.message || '快照操作失败').trim() }))
            }
            return
          }


          if (urlPath === '/api/repo/git-inspect' && req.method === 'POST') {
            const { path: repoPath = '', mode = 'status' } = (await readJsonBody(req)) as { path?: string; mode?: 'status' | 'diff' }
            const root = repoPath.trim()
            if (!root || !fs.existsSync(path.join(root, '.git'))) {
              res.end(JSON.stringify({ ok: false, output: '未检测到有效 Git 仓库' }))
              return
            }
            try {
              const args = mode === 'diff' ? ['-C', root, 'diff', '--no-color'] : ['-C', root, 'status', '--short', '-b']
              const r = await execFileAsync('git', args, { timeout: 6000 })
              const out = (r.stdout || r.stderr || '').trim().slice(0, 8000)
              res.end(JSON.stringify({ ok: true, output: out || (mode === 'diff' ? '工作区当前无未提交 Diff' : '工作区干净') }))
            } catch (e: unknown) {
              const err = e as { stderr?: string; message?: string }
              res.end(JSON.stringify({ ok: false, output: (err.stderr || err.message || 'Git 检查失败').trim() }))
            }
            return
          }


          if (urlPath === '/api/web-search' && req.method === 'POST') {
            const { query = '', limit = 6 } = (await readJsonBody(req)) as { query?: string; limit?: number }
            const q = query.trim()
            const maxItems = Math.min(Math.max(Number(limit) || 6, 1), 10)
            if (!q) {
              res.end(JSON.stringify({ ok: false, engine: '', results: [], message: '搜索关键词不能为空' }))
              return
            }
            const decodeHtml = (s: string) =>
              s
                .replace(/<[^>]+>/g, ' ')
                .replace(/&amp;/g, '&')
                .replace(/&lt;/g, '<')
                .replace(/&gt;/g, '>')
                .replace(/&quot;/g, '"')
                .replace(/&#39;/g, "'")
                .replace(/&nbsp;/g, ' ')
                .replace(/\s+/g, ' ')
                .trim()
            const ua = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36'
            const results: { title: string; url: string; snippet: string }[] = []
            let engine = ''

            try {
              const ddgResp = await fetch(`https://html.duckduckgo.com/html/?q=${encodeURIComponent(q)}`, {
                headers: { 'User-Agent': ua, 'Accept-Language': 'zh-CN,zh;q=0.9,en;q=0.8' },
                signal: AbortSignal.timeout(8000),
              })
              if (ddgResp.ok) {
                const html = await ddgResp.text()
                const blockRe = /<a[^>]*class="[^"]*result__a[^"]*"[^>]*href="([^"]+)"[^>]*>([\s\S]*?)<\/a>[\s\S]*?(?:<a[^>]*class="[^"]*result__snippet[^"]*"[^>]*>([\s\S]*?)<\/a>|<div[^>]*class="[^"]*result__snippet[^"]*"[^>]*>([\s\S]*?)<\/div>)?/gi
                let m: RegExpExecArray | null
                while ((m = blockRe.exec(html)) && results.length < maxItems) {
                  let href = m[1]
                  const uddg = href.match(/[?&]uddg=([^&]+)/)
                  if (uddg) {
                    try { href = decodeURIComponent(uddg[1]) } catch { /* ignore */ }
                  }
                  const title = decodeHtml(m[2] || '')
                  const snippet = decodeHtml(m[3] || m[4] || '')
                  if (title && /^https?:\/\//i.test(href)) {
                    results.push({ title, url: href, snippet })
                  }
                }
                if (results.length > 0) engine = 'duckduckgo'
              }
            } catch {
              // fallback to Bing
            }

            if (results.length === 0) {
              try {
                const bingResp = await fetch(`https://www.bing.com/search?q=${encodeURIComponent(q)}`, {
                  headers: { 'User-Agent': ua, 'Accept-Language': 'zh-CN,zh;q=0.9,en;q=0.8' },
                  signal: AbortSignal.timeout(8000),
                })
                if (bingResp.ok) {
                  const html = await bingResp.text()
                  const liRe = /<li[^>]*class="[^"]*b_algo[^"]*"[^>]*>([\s\S]*?)<\/li>/gi
                  let m: RegExpExecArray | null
                  while ((m = liRe.exec(html)) && results.length < maxItems) {
                    const block = m[1]
                    const aMatch = block.match(/<h2[^>]*>[\s\S]*?<a[^>]*href="([^"]+)"[^>]*>([\s\S]*?)<\/a>/i)
                    if (!aMatch) continue
                    const href = aMatch[1]
                    const title = decodeHtml(aMatch[2] || '')
                    const pMatch = block.match(/<p[^>]*>([\s\S]*?)<\/p>/i)
                    const snippet = decodeHtml(pMatch ? pMatch[1] : '')
                    if (title && /^https?:\/\//i.test(href)) {
                      results.push({ title, url: href, snippet })
                    }
                  }
                  if (results.length > 0) engine = 'bing'
                }
              } catch {
                // ignore
              }
            }

            res.end(
              JSON.stringify(
                results.length > 0
                  ? { ok: true, engine, results }
                  : { ok: false, engine: engine || 'none', results: [], message: '未获取到搜索结果（可能是网络受限或被目标搜索引擎限流）' },
              ),
            )
            return
          }


          if (urlPath === '/api/browser/inspect' && req.method === 'POST') {
            const { url = '' } = (await readJsonBody(req)) as { url?: string }
            const target = url.trim()
            if (!/^https?:\/\//i.test(target)) {
              res.end(JSON.stringify({ ok: false, status: 0, title: '', textPreview: '', message: '仅支持 http:// 或 https:// URL' }))
              return
            }
            try {
              const resp = await fetch(target, { signal: AbortSignal.timeout(8000) })
              const html = await resp.text()
              const titleMatch = html.match(/<title[^>]*>([^<]*)<\/title>/i)
              const title = titleMatch ? titleMatch[1].trim() : ''
              const stripped = html
                .replace(/<script[\s\S]*?<\/script>/gi, ' ')
                .replace(/<style[\s\S]*?<\/style>/gi, ' ')
                .replace(/<[^>]+>/g, ' ')
                .replace(/\s+/g, ' ')
                .trim()
                .slice(0, 3000)
              res.end(JSON.stringify({ ok: resp.ok, status: resp.status, title, textPreview: stripped }))
            } catch (e) {
              res.end(JSON.stringify({ ok: false, status: 0, title: '', textPreview: '', message: e instanceof Error ? e.message : '页面检查失败' }))
            }
            return
          }


          if (urlPath === '/api/browser/session' && req.method === 'POST') {
            const { url = '', steps = [] } = (await readJsonBody(req)) as {
              url?: string
              steps?: { type: 'click' | 'type' | 'wait'; selector?: string; text?: string; ms?: number }[]
            }
            const targetUrl = url.trim()
            if (!/^https?:\/\//i.test(targetUrl)) {
              res.end(JSON.stringify({ ok: false, url: targetUrl, title: '', textPreview: '', consoleErrors: [], failedRequests: [], screenshotDataUrl: '', message: '仅支持 http:// 或 https:// URL' }))
              return
            }
            try {
              const parsed = new URL(targetUrl)
              const reqOrigin = req.headers.host ? `http://${req.headers.host}` : 'http://localhost:5173'
              if (parsed.origin === reqOrigin) {
                res.end(JSON.stringify({ ok: false, url: targetUrl, title: '', textPreview: '', consoleErrors: [], failedRequests: [], screenshotDataUrl: '', message: '已拦截对工作台自身端口的递归浏览器操作' }))
                return
              }
            } catch {
              // ignore
            }
            const browserBin = [
              'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe',
              'C:\\Program Files\\Microsoft\\Edge\\Application\\msedge.exe',
              'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',
              'C:\\Program Files (x86)\\Google\\Chrome\\Application\\chrome.exe',
            ].find((p) => fs.existsSync(p))
            if (!browserBin) {
              res.end(JSON.stringify({ ok: false, url: targetUrl, title: '', textPreview: '', consoleErrors: [], failedRequests: [], screenshotDataUrl: '', message: '未检测到本地 Edge / Chrome 浏览器可执行文件' }))
              return
            }

            const tempProfile = fs.mkdtempSync(path.join(os.tmpdir(), 'starark-browser-'))
            let child: ChildProcess | null = null
            let ws: WebSocket | null = null
            try {
              child = spawn(
                browserBin,
                [
                  '--headless=new',
                  '--disable-gpu',
                  '--no-first-run',
                  '--no-default-browser-check',
                  '--window-size=1280,800',
                  '--remote-debugging-port=0',
                  `--user-data-dir=${tempProfile}`,
                  'about:blank',
                ],
                { stdio: ['ignore', 'ignore', 'pipe'] },
              )
              const devPort = await new Promise<number>((resolve, reject) => {
                const timer = setTimeout(() => reject(new Error('启动无头浏览器超时')), 8000)
                let errBuf = ''
                child!.stderr?.on('data', (d: Buffer) => {
                  errBuf += d.toString('utf8')
                  const m = errBuf.match(/ws:\/\/127\.0\.0\.1:(\d+)\//)
                  if (m) {
                    clearTimeout(timer)
                    resolve(Number(m[1]))
                  }
                })
                child!.on('exit', (code) => {
                  clearTimeout(timer)
                  reject(new Error(`浏览器提前退出 (${code})`))
                })
              })

              const listResp = await fetch(`http://127.0.0.1:${devPort}/json/list`, { signal: AbortSignal.timeout(4000) })
              const targets = (await listResp.json()) as { type: string; webSocketDebuggerUrl?: string }[]
              const pageTarget = targets.find((t) => t.type === 'page' && t.webSocketDebuggerUrl)
              if (!pageTarget?.webSocketDebuggerUrl) throw new Error('未找到可用浏览器标签页')

              const consoleErrors: string[] = []
              const failedRequests: string[] = []
              let nextId = 1
              const pending = new Map<number, { resolve: (v: Record<string, unknown>) => void; reject: (e: Error) => void }>()

              ws = new WebSocket(pageTarget.webSocketDebuggerUrl)
              await new Promise<void>((resolve, reject) => {
                const t = setTimeout(() => reject(new Error('CDP 连接超时')), 5000)
                ws!.addEventListener('open', () => { clearTimeout(t); resolve() })
                ws!.addEventListener('error', () => { clearTimeout(t); reject(new Error('CDP WebSocket 错误')) })
              })
              ws.addEventListener('message', (ev) => {
                try {
                  const msg = JSON.parse(String(ev.data)) as { id?: number; method?: string; params?: Record<string, unknown>; result?: Record<string, unknown>; error?: { message?: string } }
                  if (typeof msg.id === 'number') {
                    const p = pending.get(msg.id)
                    if (p) {
                      pending.delete(msg.id)
                      if (msg.error) p.reject(new Error(msg.error.message || 'CDP error'))
                      else p.resolve(msg.result || {})
                    }
                  } else if (msg.method === 'Runtime.exceptionThrown') {
                    const ex = (msg.params?.exceptionDetails as { text?: string } | undefined)?.text || 'Runtime exception'
                    consoleErrors.push(ex)
                  } else if (msg.method === 'Runtime.consoleAPICalled' && msg.params?.type === 'error') {
                    const args = Array.isArray(msg.params.args) ? msg.params.args.map((a: { value?: unknown; description?: string }) => String(a.value ?? a.description ?? '')).join(' ') : ''
                    consoleErrors.push(args || 'console.error')
                  } else if (msg.method === 'Network.loadingFailed') {
                    const errText = String(msg.params?.errorText || 'Network loading failed')
                    if (errText !== 'net::ERR_ABORTED') {
                      failedRequests.push(errText)
                    }
                  }
                } catch {
                  // ignore malformed CDP event
                }
              })

              const cdp = (method: string, params: Record<string, unknown> = {}) =>
                new Promise<Record<string, unknown>>((resolve, reject) => {
                  const id = nextId++
                  const t = setTimeout(() => {
                    pending.delete(id)
                    reject(new Error(`CDP ${method} 超时`))
                  }, 10000)
                  pending.set(id, {
                    resolve: (v) => { clearTimeout(t); resolve(v) },
                    reject: (e) => { clearTimeout(t); reject(e) },
                  })
                  ws!.send(JSON.stringify({ id, method, params }))
                })

              await cdp('Page.enable')
              await cdp('Runtime.enable')
              await cdp('Network.enable')
              await cdp('Page.navigate', { url: targetUrl })
              await new Promise((r) => setTimeout(r, 900))

              for (const st of Array.isArray(steps) ? steps.slice(0, 8) : []) {
                if (st.type === 'wait') {
                  await new Promise((r) => setTimeout(r, Math.min(Math.max(Number(st.ms) || 500, 100), 4000)))
                } else if (st.type === 'click' && st.selector) {
                  const selJson = JSON.stringify(st.selector)
                  await cdp('Runtime.evaluate', {
                    expression: `(() => { const el = document.querySelector(${selJson}); if (el) el.click(); return Boolean(el); })()`,
                  })
                  await new Promise((r) => setTimeout(r, 400))
                } else if (st.type === 'type' && st.selector) {
                  const selJson = JSON.stringify(st.selector)
                  const txtJson = JSON.stringify(st.text ?? '')
                  await cdp('Runtime.evaluate', {
                    expression: `(() => { const el = document.querySelector(${selJson}); if (!el) return false; el.focus(); el.value = ${txtJson}; el.dispatchEvent(new Event('input', { bubbles: true })); el.dispatchEvent(new Event('change', { bubbles: true })); return true; })()`,
                  })
                  await new Promise((r) => setTimeout(r, 300))
                }
              }

              const domEval = await cdp('Runtime.evaluate', {
                expression: `JSON.stringify({ title: document.title || '', text: (document.body?.innerText || '').replace(/\\s+/g, ' ').trim().slice(0, 3000) })`,
                returnByValue: true,
              })
              const rawVal = String((domEval.result as { value?: string } | undefined)?.value || '{}')
              const parsedDom = JSON.parse(rawVal) as { title?: string; text?: string }
              const shot = await cdp('Page.captureScreenshot', { format: 'png' })
              const screenshotDataUrl = shot.data ? `data:image/png;base64,${String(shot.data)}` : ''

              res.end(
                JSON.stringify({
                  ok: true,
                  url: targetUrl,
                  title: parsedDom.title || '',
                  textPreview: parsedDom.text || '',
                  consoleErrors: consoleErrors.slice(0, 20),
                  failedRequests: failedRequests.slice(0, 20),
                  screenshotDataUrl,
                }),
              )
            } catch (e) {
              res.end(
                JSON.stringify({
                  ok: false,
                  url: targetUrl,
                  title: '',
                  textPreview: '',
                  consoleErrors: [],
                  failedRequests: [],
                  screenshotDataUrl: '',
                  message: e instanceof Error ? e.message : '受控浏览器执行失败',
                }),
              )
            } finally {
              try { ws?.close() } catch { /* ignore */ }
              try { child?.kill('SIGKILL') } catch { /* ignore */ }
              try { fs.rmSync(tempProfile, { recursive: true, force: true }) } catch { /* ignore */ }
            }
            return
          }


          if (urlPath === '/api/browser/live' && req.method === 'POST') {
            const {
              sessionId = 'default',
              action = 'open',
              url = '',
              x = 0,
              y = 0,
              deltaY = 0,
              text = '',
              selector = '',
              value = '',
              key = '',
              ms = 500,
              submit = false,
            } = (await readJsonBody(req)) as {
              sessionId?: string
              action?: 'open' | 'click' | 'hover' | 'scroll' | 'type' | 'select' | 'press_key' | 'wait' | 'back' | 'refresh' | 'close'
              url?: string
              x?: number
              y?: number
              deltaY?: number
              text?: string
              selector?: string
              value?: string
              key?: string
              ms?: number
              submit?: boolean
            }

            if (action === 'close') {
              closeLiveBrowserSession(sessionId)
              res.end(JSON.stringify({ ok: true }))
              return
            }

            const getOrCreateSession = async () => {
              const existing = liveBrowserSessions.get(sessionId)
              if (existing && existing.ws.readyState === WebSocket.OPEN) {
                clearTimeout(existing.idleTimer)
                existing.idleTimer = setTimeout(() => closeLiveBrowserSession(sessionId), 5 * 60 * 1000)
                return existing
              }
              closeLiveBrowserSession(sessionId)
              const browserBin = [
                'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe',
                'C:\\Program Files\\Microsoft\\Edge\\Application\\msedge.exe',
                'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',
                'C:\\Program Files (x86)\\Google\\Chrome\\Application\\chrome.exe',
              ].find((p) => fs.existsSync(p))
              if (!browserBin) throw new Error('未检测到本地 Edge / Chrome 可执行文件')

              const launchWithProfile = async (profileDir: string) => {
                for (const lockName of ['SingletonLock', 'SingletonCookie', 'SingletonSocket', 'lockfile']) {
                  try { fs.rmSync(path.join(profileDir, lockName), { force: true }) } catch { /* ignore */ }
                }
                const c = spawn(
                  browserBin,
                  [
                    '--headless=new',
                    '--disable-gpu',
                    '--no-first-run',
                    '--no-default-browser-check',
                    '--window-size=1280,800',
                    '--remote-debugging-port=0',
                    `--user-data-dir=${profileDir}`,
                    'about:blank',
                  ],
                  { stdio: ['ignore', 'ignore', 'pipe'] },
                )
                try {
                  const port = await new Promise<number>((resolve, reject) => {
                    const timer = setTimeout(() => reject(new Error('启动实时浏览器超时')), 8000)
                    let errBuf = ''
                    c.stderr?.on('data', (d: Buffer) => {
                      errBuf += d.toString('utf8')
                      const m = errBuf.match(/ws:\/\/127\.0\.0\.1:(\d+)\//)
                      if (m) {
                        clearTimeout(timer)
                        resolve(Number(m[1]))
                      }
                    })
                    c.on('exit', (code) => {
                      clearTimeout(timer)
                      reject(new Error(`浏览器退出 (${code})`))
                    })
                  })
                  return { child: c, devPort: port }
                } catch (err) {
                  try { c.kill('SIGKILL') } catch { /* ignore */ }
                  throw err
                }
              }

              let tempProfile = persistentBrowserProfileDir(sessionId)
              let keepProfile = true
              let child: ChildProcess
              let devPort: number
              try {
                const launched = await launchWithProfile(tempProfile)
                child = launched.child
                devPort = launched.devPort
              } catch {
                // If persistent profile is locked by an external process (e.g. exit code 21), fall back to a fresh temp profile
                tempProfile = fs.mkdtempSync(path.join(os.tmpdir(), 'starark-live-'))
                keepProfile = false
                const launched = await launchWithProfile(tempProfile)
                child = launched.child
                devPort = launched.devPort
              }
              const listResp = await fetch(`http://127.0.0.1:${devPort}/json/list`, { signal: AbortSignal.timeout(4000) })
              const targets = (await listResp.json()) as { type: string; webSocketDebuggerUrl?: string }[]
              const pageTarget = targets.find((t) => t.type === 'page' && t.webSocketDebuggerUrl)
              if (!pageTarget?.webSocketDebuggerUrl) throw new Error('未找到可用浏览器标签页')

              let nextId = 1
              const consoleErrors: string[] = []
              const failedRequests: string[] = []
              const pending = new Map<number, { resolve: (v: Record<string, unknown>) => void; reject: (e: Error) => void }>()
              const ws = new WebSocket(pageTarget.webSocketDebuggerUrl)
              await new Promise<void>((resolve, reject) => {
                const t = setTimeout(() => reject(new Error('CDP 连接超时')), 5000)
                ws.addEventListener('open', () => { clearTimeout(t); resolve() })
                ws.addEventListener('error', () => { clearTimeout(t); reject(new Error('CDP WebSocket 错误')) })
              })
              ws.addEventListener('message', (ev) => {
                try {
                  const msg = JSON.parse(String(ev.data)) as {
                    id?: number
                    method?: string
                    params?: Record<string, unknown>
                    result?: Record<string, unknown>
                    error?: { message?: string }
                  }
                  if (typeof msg.id === 'number') {
                    const p = pending.get(msg.id)
                    if (p) {
                      pending.delete(msg.id)
                      if (msg.error) p.reject(new Error(msg.error.message || 'CDP error'))
                      else p.resolve(msg.result || {})
                    }
                  } else if (msg.method === 'Runtime.exceptionThrown') {
                    const ex = (msg.params?.exceptionDetails as { text?: string } | undefined)?.text || 'Runtime exception'
                    consoleErrors.push(ex)
                  } else if (msg.method === 'Runtime.consoleAPICalled' && msg.params?.type === 'error') {
                    const args = Array.isArray(msg.params.args)
                      ? msg.params.args.map((a: { value?: unknown; description?: string }) => String(a.value ?? a.description ?? '')).join(' ')
                      : ''
                    consoleErrors.push(args || 'console.error')
                  } else if (msg.method === 'Network.loadingFailed') {
                    const errText = String(msg.params?.errorText || 'Network loading failed')
                    if (errText !== 'net::ERR_ABORTED') {
                      failedRequests.push(errText)
                    }
                  }
                } catch { /* ignore */ }
              })
              const cdp = (method: string, params: Record<string, unknown> = {}) =>
                new Promise<Record<string, unknown>>((resolve, reject) => {
                  const id = nextId++
                  const t = setTimeout(() => {
                    pending.delete(id)
                    reject(new Error(`CDP ${method} 超时`))
                  }, 12000)
                  pending.set(id, {
                    resolve: (v) => { clearTimeout(t); resolve(v) },
                    reject: (e) => { clearTimeout(t); reject(e) },
                  })
                  ws.send(JSON.stringify({ id, method, params }))
                })

              await cdp('Page.enable')
              await cdp('Runtime.enable')
              await cdp('Network.enable')
              const sess = {
                child,
                ws,
                tempProfile,
                keepProfile,
                cdp,
                consoleErrors,
                failedRequests,
                idleTimer: setTimeout(() => closeLiveBrowserSession(sessionId), 5 * 60 * 1000),
              }
              liveBrowserSessions.set(sessionId, sess)
              return sess
            }

            try {
              const sess = await getOrCreateSession()
              let cursor: { x: number; y: number; action: string } | undefined
              let highlightRect: { left: number; top: number; width: number; height: number } | undefined

              const locateSelector = async (sel: string) => {
                const locRes = await sess.cdp('Runtime.evaluate', {
                  expression: `(() => {
                    const el = document.querySelector(${JSON.stringify(sel)});
                    if (!el) return null;
                    el.scrollIntoView({ block: 'center', inline: 'center' });
                    const r = el.getBoundingClientRect();
                    return JSON.stringify({
                      x: Math.round(r.left + r.width / 2),
                      y: Math.round(r.top + r.height / 2),
                      rect: { left: Math.round(r.left), top: Math.round(r.top), width: Math.round(r.width), height: Math.round(r.height) }
                    });
                  })()`,
                  returnByValue: true,
                })
                const raw = (locRes.result as { value?: string | null } | undefined)?.value
                if (!raw) return null
                return JSON.parse(String(raw)) as { x: number; y: number; rect: { left: number; top: number; width: number; height: number } }
              }

              const waitForPageStable = async (minDelayMs = 450, maxWaitMs = 4000) => {
                await new Promise((r) => setTimeout(r, minDelayMs))
                const deadline = Date.now() + maxWaitMs
                while (Date.now() < deadline) {
                  try {
                    const stateEval = await sess.cdp('Runtime.evaluate', {
                      expression: 'document.readyState',
                      returnByValue: true,
                    })
                    const rs = String((stateEval.result as { value?: unknown } | undefined)?.value || '')
                    if (rs === 'complete') break
                  } catch {
                    // Page context may be mid-navigation; retry until ready
                  }
                  await new Promise((r) => setTimeout(r, 200))
                }
                await new Promise((r) => setTimeout(r, 250))
              }

              if (action === 'open') {
                const targetUrl = url.trim()
                if (!/^https?:\/\//i.test(targetUrl)) throw new Error('仅支持 http:// 或 https:// URL')
                try {
                  const parsed = new URL(targetUrl)
                  const reqOrigin = req.headers.host ? `http://${req.headers.host}` : 'http://localhost:5173'
                  if (parsed.origin === reqOrigin) {
                    throw new Error('已拦截对工作台自身端口的递归浏览器操作')
                  }
                } catch (err) {
                  if (err instanceof Error && err.message.includes('工作台自身端口')) throw err
                }
                sess.consoleErrors.length = 0
                sess.failedRequests.length = 0
                await sess.cdp('Page.navigate', { url: targetUrl })
                await waitForPageStable(600, 4500)
              } else if (action === 'refresh') {
                sess.consoleErrors.length = 0
                sess.failedRequests.length = 0
                await sess.cdp('Page.reload', {})
                await waitForPageStable(500, 4000)
              } else if (action === 'back') {
                await sess.cdp('Runtime.evaluate', { expression: 'history.back()' })
                await waitForPageStable(400, 3000)
              } else if (action === 'click' || action === 'hover') {
                let cx = x
                let cy = y
                if (selector.trim()) {
                  const loc = await locateSelector(selector)
                  if (!loc) throw new Error(`未找到目标元素: ${selector}`)
                  cx = loc.x
                  cy = loc.y
                  highlightRect = loc.rect
                }
                await sess.cdp('Input.dispatchMouseEvent', { type: 'mouseMoved', x: cx, y: cy })
                if (action === 'click') {
                  await sess.cdp('Input.dispatchMouseEvent', { type: 'mousePressed', x: cx, y: cy, button: 'left', clickCount: 1 })
                  await sess.cdp('Input.dispatchMouseEvent', { type: 'mouseReleased', x: cx, y: cy, button: 'left', clickCount: 1 })
                }
                cursor = { x: cx, y: cy, action }
                if (action === 'click') {
                  await waitForPageStable(450, 3500)
                } else {
                  await new Promise((r) => setTimeout(r, 250))
                }
              } else if (action === 'scroll') {
                await sess.cdp('Input.dispatchMouseEvent', { type: 'mouseWheel', x: x || 640, y: y || 400, deltaX: 0, deltaY })
                cursor = { x: x || 640, y: y || 400, action: 'scroll' }
                await new Promise((r) => setTimeout(r, 250))
              } else if (action === 'type') {
                if (selector.trim()) {
                  const loc = await locateSelector(selector)
                  if (!loc) throw new Error(`未找到可输入元素: ${selector}`)
                  highlightRect = loc.rect
                  cursor = { x: loc.x, y: loc.y, action: 'type' }
                  await sess.cdp('Input.dispatchMouseEvent', { type: 'mouseMoved', x: loc.x, y: loc.y })
                  await sess.cdp('Input.dispatchMouseEvent', { type: 'mousePressed', x: loc.x, y: loc.y, button: 'left', clickCount: 1 })
                  await sess.cdp('Input.dispatchMouseEvent', { type: 'mouseReleased', x: loc.x, y: loc.y, button: 'left', clickCount: 1 })
                  await sess.cdp('Runtime.evaluate', {
                    expression: `(() => { const el = document.querySelector(${JSON.stringify(selector)}); if (el) { el.focus(); if ('value' in el) { el.value = ''; el.dispatchEvent(new Event('input', { bubbles: true })); } } })()`,
                  })
                }
                if (text) await sess.cdp('Input.insertText', { text })
                if (submit) {
                  await sess.cdp('Input.dispatchKeyEvent', { type: 'keyDown', key: 'Enter', code: 'Enter', windowsVirtualKeyCode: 13, nativeVirtualKeyCode: 13, text: '\r' })
                  await sess.cdp('Input.dispatchKeyEvent', { type: 'keyUp', key: 'Enter', code: 'Enter', windowsVirtualKeyCode: 13, nativeVirtualKeyCode: 13 })
                  await waitForPageStable(500, 4000)
                } else {
                  await new Promise((r) => setTimeout(r, 350))
                }
              } else if (action === 'select') {
                const targetVal = value || text
                if (!selector.trim()) throw new Error('select 动作需要提供 selector')
                const loc = await locateSelector(selector)
                if (!loc) throw new Error(`未找到下拉框元素: ${selector}`)
                highlightRect = loc.rect
                cursor = { x: loc.x, y: loc.y, action: 'select' }
                const selRes = await sess.cdp('Runtime.evaluate', {
                  expression: `(() => {
                    const el = document.querySelector(${JSON.stringify(selector)});
                    if (!el) return false;
                    el.value = ${JSON.stringify(targetVal)};
                    el.dispatchEvent(new Event('input', { bubbles: true }));
                    el.dispatchEvent(new Event('change', { bubbles: true }));
                    return true;
                  })()`,
                  returnByValue: true,
                })
                if (!Boolean((selRes.result as { value?: unknown } | undefined)?.value)) {
                  throw new Error(`设置下拉框值失败: ${selector}`)
                }
                await new Promise((r) => setTimeout(r, 300))
              } else if (action === 'press_key') {
                const k = (key || text || 'Enter').trim()
                const keyMap: Record<string, number> = {
                  Enter: 13,
                  Escape: 27,
                  Tab: 9,
                  Backspace: 8,
                  ArrowDown: 40,
                  ArrowUp: 38,
                  Space: 32,
                }
                const code = keyMap[k] ?? k.charCodeAt(0)
                const keyChar = k === 'Enter' ? '\r' : k === 'Space' ? ' ' : undefined
                await sess.cdp('Input.dispatchKeyEvent', {
                  type: 'keyDown',
                  key: k === 'Space' ? ' ' : k,
                  code: k.length === 1 ? `Key${k.toUpperCase()}` : k,
                  windowsVirtualKeyCode: code,
                  nativeVirtualKeyCode: code,
                  ...(keyChar ? { text: keyChar } : {}),
                })
                await sess.cdp('Input.dispatchKeyEvent', {
                  type: 'keyUp',
                  key: k === 'Space' ? ' ' : k,
                  code: k.length === 1 ? `Key${k.toUpperCase()}` : k,
                  windowsVirtualKeyCode: code,
                  nativeVirtualKeyCode: code,
                })
                if (k === 'Enter') {
                  await waitForPageStable(500, 4000)
                } else {
                  await new Promise((r) => setTimeout(r, 300))
                }
              } else if (action === 'wait') {
                const waitMs = Math.min(Math.max(Number(ms) || 500, 100), 5000)
                await new Promise((r) => setTimeout(r, waitMs))
              }

              const infoEval = await sess.cdp('Runtime.evaluate', {
                expression: `(() => {
                  const els = Array.from(document.querySelectorAll('input,textarea,select,button,[role="button"],a[href]'))
                    .filter((el) => {
                      const r = el.getBoundingClientRect();
                      const st = getComputedStyle(el);
                      return r.width > 0 && r.height > 0 && st.visibility !== 'hidden' && st.display !== 'none';
                    })
                    .slice(0, 50)
                    .map((el, idx) => {
                      const tag = el.tagName.toLowerCase();
                      const id = el.id ? '#' + el.id : '';
                      const name = el.getAttribute('name') ? '[name="' + el.getAttribute('name') + '"]' : '';
                      const rawHref = tag === 'a' ? (el.getAttribute('href') || '').trim() : '';
                      const hrefSel = rawHref && !rawHref.startsWith('javascript:') && rawHref.length <= 120 && !rawHref.includes('"')
                        ? 'a[href="' + rawHref + '"]'
                        : '';
                      const cls = !id && !name && !hrefSel && typeof el.className === 'string' && el.className.trim()
                        ? '.' + el.className.trim().split(/\\s+/).slice(0, 2).join('.')
                        : '';
                      const selector = id || (tag + name) || hrefSel || (tag + cls) || tag;
                      const txt = (el.textContent || el.getAttribute('placeholder') || el.getAttribute('aria-label') || el.getAttribute('value') || '').replace(/\\s+/g, ' ').trim().slice(0, 48);
                      return { index: idx + 1, tag, text: txt, selector, href: rawHref ? rawHref.slice(0, 120) : undefined, type: el.getAttribute('type') || undefined };
                    });
                  return JSON.stringify({
                    url: location.href,
                    title: document.title || '',
                    textPreview: (document.body?.innerText || '').replace(/\\s+/g, ' ').trim().slice(0, 1200),
                    interactiveElements: els
                  });
                })()`,
                returnByValue: true,
              })
              const info = JSON.parse(String((infoEval.result as { value?: string } | undefined)?.value || '{}')) as {
                url?: string
                title?: string
                textPreview?: string
                interactiveElements?: { index: number; tag: string; text: string; selector: string; href?: string; type?: string }[]
              }
              const shot = await sess.cdp('Page.captureScreenshot', { format: 'png' })
              res.end(
                JSON.stringify({
                  ok: true,
                  url: info.url || url,
                  title: info.title || '',
                  textPreview: info.textPreview || '',
                  consoleErrors: [...sess.consoleErrors],
                  failedRequests: [...sess.failedRequests],
                  screenshotDataUrl: shot.data ? `data:image/png;base64,${String(shot.data)}` : '',
                  cursor,
                  highlightRect,
                  viewportWidth: 1280,
                  viewportHeight: 800,
                  interactiveElements: info.interactiveElements || [],
                }),
              )
            } catch (e) {
              closeLiveBrowserSession(sessionId)
              res.end(
                JSON.stringify({
                  ok: false,
                  url,
                  title: '',
                  screenshotDataUrl: '',
                  message: e instanceof Error ? e.message : '实时浏览器会话失败',
                }),
              )
            }
            return
          }
          if (urlPath === '/api/repo/git-ssh-inspect' && req.method === 'POST') {
            const home = process.env.USERPROFILE || process.env.HOME || os.homedir()
            const sshDir = path.join(home, '.ssh')
            const candidates = [
              { type: 'ed25519', file: path.join(sshDir, 'id_ed25519.pub') },
              { type: 'rsa', file: path.join(sshDir, 'id_rsa.pub') },
            ]
            let found: { type: string; file: string; pub: string } | null = null
            for (const c of candidates) {
              if (fs.existsSync(c.file)) {
                try {
                  const pub = fs.readFileSync(c.file, 'utf8').trim()
                  if (pub) {
                    found = { type: c.type, file: c.file, pub }
                    break
                  }
                } catch {
                  // ignore unreadable key
                }
              }
            }
            let ghInstalled = false
            let ghAuthed = false
            let ghUser = ''
            try {
              await execFileAsync('gh', ['--version'], { timeout: 2500 })
              ghInstalled = true
              const st = await execFileAsync('gh', ['auth', 'status'], { timeout: 3500 })
              const combined = `${st.stdout}\n${st.stderr}`
              ghAuthed = /Logged in to/i.test(combined)
              const userMatch = combined.match(/account\s+([^\s(]+)/i)
              ghUser = userMatch ? userMatch[1] : ''
            } catch {
              // gh missing or not logged in
            }
            res.end(
              JSON.stringify({
                ok: true,
                hasKey: Boolean(found),
                keyType: found?.type || '',
                keyPath: found?.file || '',
                publicKey: found?.pub || '',
                ghInstalled,
                ghAuthed,
                ghUser,
              }),
            )
            return
          }


          if (urlPath === '/api/repo/git-ssh-keygen' && req.method === 'POST') {
            const { email = '', force = false } = (await readJsonBody(req)) as { email?: string; force?: boolean }
            const home = process.env.USERPROFILE || process.env.HOME || os.homedir()
            const sshDir = path.join(home, '.ssh')
            fs.mkdirSync(sshDir, { recursive: true })
            const privPath = path.join(sshDir, 'id_ed25519')
            const pubPath = `${privPath}.pub`
            if (fs.existsSync(pubPath) && !force) {
              res.end(
                JSON.stringify({
                  ok: true,
                  keyPath: pubPath,
                  publicKey: fs.readFileSync(pubPath, 'utf8').trim(),
                  message: '检测到已有 id_ed25519 公钥，已直接读取（未覆盖）',
                }),
              )
              return
            }
            try {
              const comment = email.trim() || 'starark-workbench'
              await execFileAsync('ssh-keygen', ['-t', 'ed25519', '-C', comment, '-f', privPath, '-N', ''], { timeout: 8000 })
              const publicKey = fs.existsSync(pubPath) ? fs.readFileSync(pubPath, 'utf8').trim() : ''
              res.end(JSON.stringify({ ok: true, keyPath: pubPath, publicKey, message: '已生成新的 ed25519 SSH 密钥对' }))
            } catch (e: unknown) {
              const err = e as { stderr?: string; message?: string }
              res.end(JSON.stringify({ ok: false, keyPath: '', publicKey: '', message: (err.stderr || err.message || 'SSH 密钥生成失败').trim() }))
            }
            return
          }


          if (urlPath === '/api/repo/git-remote-create' && req.method === 'POST') {
            const { path: repoPath = '', repoName = '', visibility = 'private', remoteUrl = '' } = (await readJsonBody(req)) as {
              path?: string
              repoName?: string
              visibility?: 'private' | 'public'
              remoteUrl?: string
            }
            const root = repoPath.trim()
            if (!root || !fs.existsSync(path.join(root, '.git'))) {
              res.end(JSON.stringify({ ok: false, remoteUrl: '', message: '未检测到有效 Git 仓库，请先初始化 Git' }))
              return
            }
            try {
              const url = remoteUrl.trim()
              if (url) {
                let hasOrigin = false
                try {
                  await execFileAsync('git', ['-C', root, 'remote', 'get-url', 'origin'], { timeout: 2500 })
                  hasOrigin = true
                } catch {
                  hasOrigin = false
                }
                await execFileAsync('git', ['-C', root, 'remote', hasOrigin ? 'set-url' : 'add', 'origin', url], { timeout: 4000 })
                await execFileAsync('git', ['-C', root, 'push', '-u', 'origin', 'HEAD'], { timeout: 20000 })
                res.end(JSON.stringify({ ok: true, remoteUrl: url, message: `已绑定远端 ${url} 并推送当前分支` }))
                return
              }
              const name = repoName.trim() || path.basename(root)
              const visFlag = visibility === 'public' ? '--public' : '--private'
              const r = await execFileAsync('gh', ['repo', 'create', name, visFlag, '--source=.', '--remote=origin', '--push'], {
                cwd: root,
                timeout: 25000,
              })
              const out = (await execFileAsync('git', ['-C', root, 'remote', 'get-url', 'origin'], { timeout: 2500 })).stdout.trim()
              res.end(JSON.stringify({ ok: true, remoteUrl: out, message: `已通过 gh 创建${visibility === 'public' ? '公开' : '私有'}仓库并推送 (${(r.stdout || '').trim()})` }))
            } catch (e: unknown) {
              const err = e as { stderr?: string; stdout?: string; message?: string }
              res.end(
                JSON.stringify({
                  ok: false,
                  remoteUrl: '',
                  message: (err.stderr || err.stdout || err.message || '远端仓库创建/推送失败，请确认 gh 已登录或填写 Remote URL').trim(),
                }),
              )
            }
            return
          }


          if (urlPath === '/api/repo/watch' && req.method === 'POST') {
            const { path: repoPath = '', active = true } = (await readJsonBody(req)) as { path?: string; active?: boolean }
            const root = repoPath.trim()
            if (!active) {
              for (const [k, v] of watchers.entries()) {
                if (!root || k === root) {
                  v.watcher.close()
                  watchers.delete(k)
                }
              }
              res.end(JSON.stringify({ ok: true, watching: false, changed: [] }))
              return
            }
            if (!root || !fs.existsSync(root)) {
              res.end(JSON.stringify({ ok: false, watching: false, changed: [] }))
              return
            }
            let entry = watchers.get(root)
            if (!entry) {
              const changed = new Set<string>()
              const watcher = fs.watch(root, { recursive: true }, (_ev, fname) => {
                if (!fname) return
                const norm = String(fname).replace(/\\/g, '/')
                if (/(^|\/)(node_modules|\.git|dist|target|\.vite)(\/|$)/.test(norm)) return
                if (/\.(ts|tsx|js|jsx|rs|py|go|css|json)$/i.test(norm)) changed.add(norm)
              })
              entry = { watcher, changed }
              watchers.set(root, entry)
            }
            const list = Array.from(entry.changed)
            entry.changed.clear()
            res.end(JSON.stringify({ ok: true, watching: true, changed: list }))
            return
          }


          if (urlPath === '/api/repo/task-worktree/prepare' && req.method === 'POST') {
            const { path: repoPath = '', threadId = '' } = (await readJsonBody(req)) as { path?: string; threadId?: string }
            const root = path.resolve(repoPath.trim())
            if (!fs.existsSync(root)) {
              res.end(JSON.stringify({ ok: false, isolated: false, worktreePath: '', message: '项目目录不存在' }))
              return
            }
            const safeId = threadId.replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 48) || String(Date.now())
            const wtDir = path.join(os.tmpdir(), `starark-task-wt-${safeId}`)
            try {
              await execFileAsync('git', ['-C', root, 'rev-parse', '--verify', 'HEAD'], { timeout: 3000 })
            } catch {
              res.end(JSON.stringify({ ok: false, isolated: false, worktreePath: '', message: '非 Git 或尚无提交记录，无法创建 Worktree，将使用文件基线锁保护' }))
              return
            }
            try {
              if (!fs.existsSync(wtDir)) {
                await execFileAsync('git', ['-C', root, 'worktree', 'add', '--detach', wtDir, 'HEAD'], { timeout: 15000 })
                try {
                  const { stdout: stOut } = await execFileAsync('git', ['-C', root, 'status', '--porcelain'], { timeout: 5000 })
                  for (const line of stOut.split(/\r?\n/)) {
                    if (!line || line.length < 4) continue
                    const rel = line.slice(3).trim().replace(/^"|"$/g, '')
                    if (!rel || /(^|\/)(node_modules|\.git|dist|target|\.vite)(\/|$)/.test(rel)) continue
                    const srcAbs = path.resolve(root, rel)
                    const dstAbs = path.resolve(wtDir, rel)
                    if (!srcAbs.startsWith(root + path.sep) || !dstAbs.startsWith(wtDir + path.sep)) continue
                    if (fs.existsSync(srcAbs) && fs.statSync(srcAbs).isDirectory()) {
                      fs.cpSync(srcAbs, dstAbs, { recursive: true, filter: (p) => !/(node_modules|\.git|dist|target)/.test(p) })
                    } else if (fs.existsSync(srcAbs)) {
                      fs.mkdirSync(path.dirname(dstAbs), { recursive: true })
                      fs.copyFileSync(srcAbs, dstAbs)
                    }
                  }
                } catch { /* ignore */ }
              }
              const nmSrc = path.join(root, 'node_modules')
              const nmDst = path.join(wtDir, 'node_modules')
              if (fs.existsSync(nmSrc) && !fs.existsSync(nmDst)) {
                try {
                  fs.symlinkSync(nmSrc, nmDst, process.platform === 'win32' ? 'junction' : 'dir')
                } catch { /* ignore */ }
              }
              res.end(JSON.stringify({ ok: true, isolated: true, worktreePath: wtDir, message: '已创建任务独立 Git Worktree 沙箱' }))
            } catch (e: unknown) {
              res.end(JSON.stringify({ ok: false, isolated: false, worktreePath: '', message: e instanceof Error ? e.message : String(e) }))
            }
            return
          }


          if (urlPath === '/api/repo/task-worktree/cleanup' && req.method === 'POST') {
            const { path: repoPath = '', worktreePath = '' } = (await readJsonBody(req)) as { path?: string; worktreePath?: string }
            const root = path.resolve(repoPath.trim())
            const wtDir = worktreePath.trim() ? path.resolve(worktreePath.trim()) : ''
            if (!wtDir || !wtDir.startsWith(os.tmpdir())) {
              res.end(JSON.stringify({ ok: true, message: '无需清理' }))
              return
            }
            try {
              const nmDst = path.join(wtDir, 'node_modules')
              if (fs.existsSync(nmDst)) fs.rmSync(nmDst, { recursive: true, force: true })
            } catch { /* ignore */ }
            try {
              await execFileAsync('git', ['-C', root, 'worktree', 'remove', '--force', wtDir], { timeout: 10000 })
            } catch {
              try { fs.rmSync(wtDir, { recursive: true, force: true }) } catch { /* ignore */ }
            }
            res.end(JSON.stringify({ ok: true, message: '已清理任务 Worktree' }))
            return
          }


          if (urlPath === '/api/repo/write-file' && req.method === 'POST') {
            const { path: repoPath = '', file = '', content = '' } = (await readJsonBody(req)) as {
              path?: string
              file?: string
              content?: string
            }
            const root = path.resolve(repoPath.trim())
            const abs = path.resolve(root, file)
            if (!fs.existsSync(root) || (!abs.startsWith(root + path.sep) && abs !== root)) {
              res.end(JSON.stringify({ ok: false, message: '非法路径或项目目录不存在' }))
              return
            }
            fs.mkdirSync(path.dirname(abs), { recursive: true })
            fs.writeFileSync(abs, content, 'utf8')
            res.end(JSON.stringify({ ok: true, message: `已保存 ${file}` }))
            return
          }


          if (urlPath === '/api/repo/merge-preview' && req.method === 'POST') {
            const { path: repoPath = '', files = [] } = (await readJsonBody(req)) as {
              path?: string
              files?: { file: string; originalContent: string; patchedContent: string; isNew?: boolean }[]
            }
            const root = path.resolve(repoPath.trim())
            const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'starark-merge-'))
            try {
              const results: {
                file: string
                status: 'unchanged' | 'clean_merged' | 'conflict'
                mergedContent: string
                diskContent: string
              }[] = []
              for (let i = 0; i < files.length; i++) {
                const item = files[i]
                const abs = path.resolve(root, item.file)
                if (!abs.startsWith(root + path.sep) && abs !== root) continue
                const diskExists = fs.existsSync(abs)
                const diskContent = diskExists ? fs.readFileSync(abs, 'utf8') : ''
                if (!item.isNew && diskExists && diskContent === item.originalContent) {
                  results.push({ file: item.file, status: 'unchanged', mergedContent: item.patchedContent, diskContent })
                  continue
                }
                if (item.isNew && !diskExists) {
                  results.push({ file: item.file, status: 'unchanged', mergedContent: item.patchedContent, diskContent: '' })
                  continue
                }
                if (diskContent === item.patchedContent) {
                  results.push({ file: item.file, status: 'clean_merged', mergedContent: item.patchedContent, diskContent })
                  continue
                }
                const fMine = path.join(tmpDir, `${i}-mine`)
                const fBase = path.join(tmpDir, `${i}-base`)
                const fDisk = path.join(tmpDir, `${i}-disk`)
                fs.writeFileSync(fMine, item.patchedContent, 'utf8')
                fs.writeFileSync(fBase, item.originalContent, 'utf8')
                fs.writeFileSync(fDisk, diskContent, 'utf8')
                try {
                  const { stdout } = await execFileAsync('git', ['merge-file', '-p', fMine, fBase, fDisk], { timeout: 5000 })
                  results.push({ file: item.file, status: 'clean_merged', mergedContent: stdout, diskContent })
                } catch {
                  results.push({ file: item.file, status: 'conflict', mergedContent: '', diskContent })
                }
              }
              res.end(JSON.stringify({ ok: true, results }))
            } finally {
              fs.rmSync(tmpDir, { recursive: true, force: true })
            }
            return
          }


          if (urlPath === '/api/repo/apply' && req.method === 'POST') {
            const {
              path: repoPath = '',
              taskId = '',
              patches = [],
              expectedOriginals = [],
              force = false,
            } = (await readJsonBody(req)) as {
              path?: string
              taskId?: string
              patches?: { file: string; content: string }[]
              expectedOriginals?: { file: string; expectedContent: string; isNew?: boolean }[]
              force?: boolean
            }
            const root = path.resolve(repoPath.trim())
            if (!fs.existsSync(root)) {
              res.end(JSON.stringify({ ok: false, message: '项目目录不存在' }))
              return
            }
            if (!force && Array.isArray(expectedOriginals) && expectedOriginals.length > 0) {
              const conflicts: string[] = []
              for (const exp of expectedOriginals) {
                const abs = path.resolve(root, exp.file)
                if (!abs.startsWith(root + path.sep) && abs !== root) continue
                const existsNow = fs.existsSync(abs)
                if (exp.isNew) {
                  if (existsNow) {
                    const diskNow = fs.readFileSync(abs, 'utf8')
                    const targetPatch = patches.find((p) => p.file === exp.file)
                    if (!targetPatch || diskNow !== targetPatch.content) conflicts.push(exp.file)
                  }
                } else {
                  if (!existsNow || fs.readFileSync(abs, 'utf8') !== exp.expectedContent) {
                    conflicts.push(exp.file)
                  }
                }
              }
              if (conflicts.length > 0) {
                res.end(
                  JSON.stringify({
                    ok: false,
                    conflictFiles: conflicts,
                    message: `检测到 ${conflicts.length} 个文件自读取基线后已被其他任务或编辑器修改（${conflicts.join(', ')}），已阻止盲目覆盖。`,
                  }),
                )
                return
              }
            }
            const backupDir = path.join(path.dirname(sharedStatePath()), 'backups', taskId.replace(/[^a-zA-Z0-9_-]/g, '_'))
            fs.mkdirSync(backupDir, { recursive: true })
            const backups: { file: string; existed: boolean; content: string }[] = []
            const written: string[] = []
            for (const p of patches) {
              const abs = path.resolve(root, p.file)
              if (!abs.startsWith(root + path.sep) && abs !== root) {
                res.end(JSON.stringify({ ok: false, message: `非法路径越界: ${p.file}` }))
                return
              }
              const existed = fs.existsSync(abs)
              const prev = existed ? fs.readFileSync(abs, 'utf8') : ''
              backups.push({ file: p.file, existed, content: prev })
            }
            fs.writeFileSync(path.join(backupDir, 'manifest.json'), JSON.stringify({ repoPath: root, files: backups }, null, 2), 'utf8')
            for (const p of patches) {
              const abs = path.resolve(root, p.file)
              fs.mkdirSync(path.dirname(abs), { recursive: true })
              fs.writeFileSync(abs, p.content, 'utf8')
              written.push(p.file)
            }
            res.end(JSON.stringify({ ok: true, writtenFiles: written, message: `已写入 ${written.length} 个文件并保存原文件备份` }))
            return
          }


          if (urlPath === '/api/repo/rollback' && req.method === 'POST') {
            const { taskId = '' } = (await readJsonBody(req)) as { taskId?: string }
            const manifestPath = path.join(path.dirname(sharedStatePath()), 'backups', taskId.replace(/[^a-zA-Z0-9_-]/g, '_'), 'manifest.json')
            if (!fs.existsSync(manifestPath)) {
              res.end(JSON.stringify({ ok: false, message: '未找到该任务的备份快照' }))
              return
            }
            const manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf8')) as {
              repoPath: string
              files: { file: string; existed: boolean; content: string }[]
            }
            const restored: string[] = []
            for (const f of manifest.files) {
              const abs = path.resolve(manifest.repoPath, f.file)
              if (f.existed) fs.writeFileSync(abs, f.content, 'utf8')
              else if (fs.existsSync(abs)) fs.unlinkSync(abs)
              restored.push(f.file)
            }
            res.end(JSON.stringify({ ok: true, restoredFiles: restored, message: `已从备份还原 ${restored.length} 个文件` }))
            return
          }


          if (urlPath === '/api/repo/setup-git' && req.method === 'POST') {
            const { path: repoPath = '', branch = 'main', userName = '', userEmail = '', createInitialCommit = false } = (await readJsonBody(req)) as {
              path?: string
              branch?: string
              userName?: string
              userEmail?: string
              createInitialCommit?: boolean
            }
            const dir = repoPath.trim()
            if (!dir || !fs.existsSync(dir) || !fs.statSync(dir).isDirectory()) {
              res.end(JSON.stringify({ ok: false, message: '目录不存在' }))
              return
            }
            const gitExists = fs.existsSync(path.join(dir, '.git'))
            if (!gitExists) {
              try {
                await execFileAsync('git', ['-C', dir, 'init', '-b', branch.trim() || 'main'], { timeout: 4000 })
              } catch {
                await execFileAsync('git', ['-C', dir, 'init'], { timeout: 4000 })
              }
            }
            if (userName.trim()) {
              await execFileAsync('git', ['-C', dir, 'config', '--local', 'user.name', userName.trim()], { timeout: 3000 })
            }
            if (userEmail.trim()) {
              await execFileAsync('git', ['-C', dir, 'config', '--local', 'user.email', userEmail.trim()], { timeout: 3000 })
            }
            if (createInitialCommit) {
              let hasHead = false
              try {
                await execFileAsync('git', ['-C', dir, 'rev-parse', '--verify', 'HEAD'], { timeout: 3000 })
                hasHead = true
              } catch {
                hasHead = false
              }
              if (!hasHead) {
                try {
                  await execFileAsync('git', ['-C', dir, 'commit', '--allow-empty', '-m', 'chore: initialize repository'], { timeout: 4000 })
                } catch (e) {
                  res.end(JSON.stringify({ ok: false, message: e instanceof Error ? e.message : '创建初始提交失败，请先填写 user.name 和 user.email' }))
                  return
                }
              }
            }
            res.end(JSON.stringify({ ok: true, message: 'Git 配置已完成' }))
            return
          }

        } catch (err) {
          res.statusCode = 500
          res.end(JSON.stringify({ ok: false, message: err instanceof Error ? err.message : String(err) }))
          return
        }
        next()
      })
    },
  }
}

export default defineConfig({
  plugins: [react(), desktopBridgePlugin()],
  resolve: {
    alias: {
      'lucide-react': path.resolve(__dirname, 'src/components/ui/LucideIcons.tsx'),
    },
  },
  server: {
    hmr: {
      overlay: false,
    },
  },
})
