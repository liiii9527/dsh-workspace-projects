/**
 * Workspace projects — Host half (v0.3).
 *
 * Read routes:
 *   GET  /workspace-projects/api/ping
 *   GET  /workspace-projects/api/state   (?fresh=1 rescans)
 *   GET  /workspace-projects/api/handshake
 *   GET  /workspace-projects/api/trash
 *
 * Write routes (require the handshake token in `x-wsp-token`):
 *   POST /workspace-projects/api/delete   { key, confirm }
 *   POST /workspace-projects/api/restore  { id }
 *   POST /workspace-projects/api/purge    { id, confirm: 'DELETE' }
 */
import crypto from 'node:crypto'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { spawn } from 'node:child_process'
import { scan, measureProject, ROOT_SKIP, WINDOW_DAYS } from './lib/scan.js'
import { listTrash, moveToTrash, purgeFromTrash, restoreFromTrash, trashPath } from './lib/trash.js'
import { sessionIndex, latestSessionByProject } from './lib/sessions.js'

export const name = 'dsh-workspace-projects'

/** The web server is the only hard dependency. */
export const inject = ['webServer']

const API = '/workspace-projects/api'
const HARNESS_HOME = process.env.DSH_HOME || path.join(os.homedir(), '.dsh')
const DATA_DIR = path.join(HARNESS_HOME, 'workspace-projects')
const CACHE_FILE = path.join(DATA_DIR, 'scan.json')
const SESSION_CACHE = path.join(DATA_DIR, 'session-index.json')
const META_FILE = path.join(DATA_DIR, 'meta.json')
const CONFIG_FILE = path.join(DATA_DIR, 'config.json')
const AUDIT_FILE = path.join(DATA_DIR, 'delete.log')
const DEFAULT_MAX_AGE_MS = 10 * 60 * 1000
const DEFAULT_PROTECTED = []
const TRASH_NAME = '.trash'

/**
 * Read and parse a JSON file, or return null.
 * @param {string} file - absolute path.
 * @returns {any} parsed value or null.
 */
function readJson(file) {
  try {
    return JSON.parse(fs.readFileSync(file, 'utf8'))
  } catch {
    return null
  }
}

/**
 * Write JSON atomically (tmp + rename).
 * @param {string} file - absolute path.
 * @param {unknown} value - serializable value.
 */
function writeJson(file, value) {
  fs.mkdirSync(path.dirname(file), { recursive: true })
  const tmp = `${file}.${process.pid}.tmp`
  fs.writeFileSync(tmp, JSON.stringify(value, null, 2))
  fs.renameSync(tmp, file)
}

/**
 * One JSON response.
 * @param {import('node:http').ServerResponse} res - response.
 * @param {number} status - HTTP status.
 * @param {unknown} payload - body.
 */
function sendJson(res, status, payload) {
  const body = JSON.stringify(payload)
  res.writeHead(status, {
    'content-type': 'application/json; charset=utf-8',
    'cache-control': 'no-store',
    'content-length': Buffer.byteLength(body),
    'x-content-type-options': 'nosniff',
  })
  res.end(body)
}

/**
 * Read a bounded JSON request body.
 * @param {import('node:http').IncomingMessage} req - request.
 * @param {number} [limit] - max bytes.
 * @returns {Promise<any>} parsed body.
 */
function readBody(req, limit = 16 * 1024) {
  return new Promise((resolve, reject) => {
    let size = 0
    const chunks = []
    req.on('data', chunk => {
      size += chunk.length
      if (size > limit) {
        reject(new Error('request body too large'))
        req.destroy()
        return
      }
      chunks.push(chunk)
    })
    req.on('end', () => {
      try {
        resolve(JSON.parse(Buffer.concat(chunks).toString('utf8') || '{}'))
      } catch {
        reject(new Error('invalid JSON body'))
      }
    })
    req.on('error', reject)
  })
}

/**
 * Effective options: the patch config, overridden by `data/config.json`.
 * The file lets users change options without editing the profile patch.
 * @param {object} patchConfig - plugin row config.
 * @returns {object} merged options.
 */
function readConfig(patchConfig) {
  return { ...(patchConfig ?? {}), ...(readJson(CONFIG_FILE) ?? {}) }
}

/**
 * Resolve the directory to scan: first registered workspace, else config root.
 * @param {import('@deepseek-ai/cordis').Context} ctx - host context.
 * @param {{ root?: string }} config - plugin config.
 * @returns {string} absolute directory.
 */
function resolveRoot(ctx, config) {
  try {
    const list = ctx.get('workspaceRegistry')?.list?.() ?? []
    if (Array.isArray(list) && list.length > 0 && list[0]?.path) return list[0].path
  } catch {
    // Registry unavailable: fall through.
  }
  return config?.root || process.cwd()
}

/**
 * Directories that must never be deleted through this panel.
 * @param {{ protected?: string[] }} config - plugin config.
 * @returns {Set<string>} protected directory names.
 */
function protectedNames(config) {
  const list = Array.isArray(config?.protected) ? config.protected : DEFAULT_PROTECTED
  return new Set(list)
}

/**
 * Whether a project directory is a registered DSH workspace.
 * @param {import('@deepseek-ai/cordis').Context} ctx - host context.
 * @param {string} real - canonical directory.
 * @returns {boolean} true when registered.
 */
function isRegisteredWorkspace(ctx, real) {
  try {
    const list = ctx.get('workspaceRegistry')?.list?.() ?? []
    return list.some(workspace => {
      try {
        return fs.realpathSync(workspace.path) === real
      } catch {
        return false
      }
    })
  } catch {
    return false
  }
}

/**
 * Compare two paths ignoring separator style and, on Windows, case.
 * @param {string} a - first path.
 * @param {string} b - second path.
 * @returns {boolean} true when they name the same location.
 */
function samePath(a, b) {
  const normalize = value => {
    const resolved = path.resolve(value)
    return process.platform === 'win32' ? resolved.toLowerCase() : resolved
  }
  return normalize(a) === normalize(b)
}

/**
 * Resolve a project key to an existing direct child directory.
 * @param {string} root - workspace root.
 * @param {string} key - project key.
 * @returns {string} canonical directory.
 */
function resolveProjectDir(root, key) {
  if (typeof key !== 'string' || !key || /[\\/]/.test(key) || key === '.' || key === '..') {
    throw new Error('invalid project key')
  }
  const dir = path.join(root, key)
  const real = fs.realpathSync(dir)
  if (!samePath(path.dirname(real), fs.realpathSync(root))) {
    throw new Error('not a direct child of the workspace root')
  }
  if (!fs.statSync(real).isDirectory()) throw new Error('not a directory')
  return real
}

/**
 * Validate that a key names a deletable direct child of the root.
 * @param {import('@deepseek-ai/cordis').Context} ctx - host context.
 * @param {{ protected?: string[] }} config - plugin config.
 * @param {string} root - workspace root.
 * @param {string} key - project key.
 * @returns {{ dir: string }} canonical directory.
 */
function assertDeletable(ctx, config, root, key) {
  if (typeof key !== 'string' || !key || /[\\/]/.test(key) || key === '.' || key === '..') {
    throw new Error('invalid project key')
  }
  if (key === TRASH_NAME) throw new Error('the trash directory is protected')

  const dir = path.join(root, key)
  let info
  try {
    info = fs.lstatSync(dir)
  } catch {
    throw new Error('project directory not found')
  }
  if (!info.isDirectory()) throw new Error('not a directory')
  if (info.isSymbolicLink()) throw new Error('refusing to delete a linked directory')

  const realRoot = fs.realpathSync(root)
  const real = fs.realpathSync(dir)
  if (!samePath(path.dirname(real), realRoot)) throw new Error('not a direct child of the workspace root')
  if (protectedNames(config).has(key)) throw new Error(`“${key}” is in the protected list`)
  if (isRegisteredWorkspace(ctx, real)) throw new Error('this directory is a registered DSH workspace')

  return { dir: real }
}

/**
 * Append one audit record.
 * @param {Record<string, unknown>} entry - record fields.
 */
function audit(entry) {
  try {
    fs.mkdirSync(DATA_DIR, { recursive: true })
    fs.appendFileSync(AUDIT_FILE, `${JSON.stringify({ at: new Date().toISOString(), ...entry })}\n`)
  } catch {
    // Audit failure must not mask the operation result.
  }
}

/**
 * Drop the scan cache so the next read re-measures the directory.
 */
function invalidateCache() {
  try {
    fs.rmSync(CACHE_FILE, { force: true })
  } catch {
    // Ignore.
  }
}

/**
 * Merge scan facts with labels, policy, and trash state.
 * @param {import('@deepseek-ai/cordis').Context} ctx - host context.
 * @param {{ protected?: string[], allowPermanentDelete?: boolean, keepDays?: number }} config - plugin config.
 * @param {{ root: string, scannedAt: string, projects: object[] }} state - raw scan.
 * @param {Record<string, any>} meta - labels.
 * @returns {object} decorated payload.
 */
function decorate(ctx, config, state, meta, sessionMap = {}) {
  const projects = []
  for (const project of state.projects) {
    const label = meta[project.key] ?? {}
    if (label.hidden === true) continue

    let isProtected = protectedNames(config).has(project.key)
    if (!isProtected) {
      try {
        isProtected = isRegisteredWorkspace(ctx, fs.realpathSync(project.path))
      } catch {
        isProtected = false
      }
    }

    projects.push({
      ...project,
      name: label.title || project.key,
      category: label.category ?? null,
      status: label.status ?? null,
      stage: Number.isInteger(label.stage) ? label.stage : null,
      summary: label.summary ?? null,
      next: label.next ?? null,
      order: Number.isFinite(label.order) ? label.order : 999,
      protected: isProtected,
      session: sessionMap[project.key] ?? null,
    })
  }
  projects.sort((a, b) => a.order - b.order || (b.lastActive ?? '').localeCompare(a.lastActive ?? ''))

  const totalMB = projects.reduce((sum, project) => sum + (project.totalMB || 0), 0)
  return {
    root: state.root,
    scannedAt: state.scannedAt,
    error: state.error,
    projects,
    stats: { count: projects.length, totalMB, windowDays: WINDOW_DAYS },
    policy: {
      permanentDelete: config?.allowPermanentDelete === true,
      keepDays: config?.keepDays ?? 7,
      protectedNames: [...protectedNames(config)],
    },
    trash: listTrash(state.root).map(entry => ({
      id: entry.id, key: entry.key, at: entry.at, files: entry.files, bytes: entry.bytes,
    })),
  }
}

/**
 * Serve a cached or fresh decorated state.
 * @param {import('@deepseek-ai/cordis').Context} ctx - host context.
 * @param {{ root?: string, maxAgeMs?: number }} config - plugin config.
 * @param {boolean} force - ignore the cache.
 * @returns {object} payload.
 */
function loadState(ctx, config, force) {
  const root = resolveRoot(ctx, config)
  const maxAge = config?.maxAgeMs ?? DEFAULT_MAX_AGE_MS
  const cache = readJson(CACHE_FILE)
  const usable = cache
    && cache.root === root
    && Array.isArray(cache.projects)
    && !force
    && Date.now() - Date.parse(cache.scannedAt) < maxAge

  let state = usable ? cache : null
  const cached = Boolean(usable)
  if (!state) {
    state = scan(root, { windowDays: WINDOW_DAYS })
    writeJson(CACHE_FILE, state)
  }

  const meta = readJson(META_FILE) ?? {}
  let sessionMap = {}
  try {
    const index = sessionIndex(root, { cacheFile: SESSION_CACHE })
    sessionMap = latestSessionByProject(state.projects, index)
  } catch {
    sessionMap = {}
  }
  return { cached, ...decorate(ctx, config, state, meta, sessionMap) }
}

/**
 * Mount the routes.
 * @param {import('@deepseek-ai/cordis').Context} ctx - host context.
 * @param {{ root?: string, maxAgeMs?: number, protected?: string[], allowPermanentDelete?: boolean, keepDays?: number }} config - plugin config.
 */
export function apply(ctx, patchConfig) {
  const token = crypto.randomUUID()
  let config = readConfig(patchConfig)
  /** Re-read data/config.json so edits apply without reloading the plugin. */
  const refresh = () => {
    config = readConfig(patchConfig)
    return config
  }

  ctx.inject(['webServer'], (hostCtx) => {
    const server = hostCtx.get('webServer')
    if (!server || typeof server.register !== 'function') return

    const authorized = req => req.headers['x-wsp-token'] === token

    /** @param {(req: import('node:http').IncomingMessage, res: import('node:http').ServerResponse) => Promise<void>} fn */
    const post = fn => (req, res) => {
      if (req.method !== 'POST') return sendJson(res, 405, { error: 'method not allowed' })
      if (!authorized(req)) return sendJson(res, 403, { error: 'missing or invalid token' })
      fn(req, res).catch(error => sendJson(res, 400, { error: String(error?.message ?? error) }))
    }

    const routes = [
      {
        kind: 'exact',
        path: `${API}/ping`,
        handler: (req, res) => {
          if (req.method !== 'GET') return sendJson(res, 405, { error: 'method not allowed' })
          refresh()
          sendJson(res, 200, { ok: true, root: resolveRoot(ctx, config), at: new Date().toISOString() })
        },
      },
      {
        kind: 'exact',
        path: `${API}/handshake`,
        handler: (req, res) => {
          if (req.method !== 'GET') return sendJson(res, 405, { error: 'method not allowed' })
          refresh()
          sendJson(res, 200, {
            token,
            permanentDelete: config?.allowPermanentDelete === true,
            keepDays: config?.keepDays ?? 7,
          })
        },
      },
      {
        kind: 'exact',
        path: `${API}/state`,
        handler: (req, res) => {
          if (req.method !== 'GET') return sendJson(res, 405, { error: 'method not allowed' })
          refresh()
          let force = false
          try {
            force = new URL(req.url ?? '/', 'http://localhost').searchParams.get('fresh') === '1'
          } catch {
            // Malformed URL: normal read.
          }
          try {
            sendJson(res, 200, loadState(ctx, config, force))
          } catch (error) {
            sendJson(res, 500, { error: String(error?.message ?? error) })
          }
        },
      },
      {
        kind: 'exact',
        path: `${API}/reveal`,
        handler: post(async (req, res) => {
          refresh()
          const body = await readBody(req)
          const root = resolveRoot(ctx, config)
          const key = String(body.key ?? '').trim()
          const dir = resolveProjectDir(root, key)
          const command = process.platform === 'win32'
            ? 'explorer.exe'
            : process.platform === 'darwin' ? 'open' : 'xdg-open'
          const child = spawn(command, [dir], { detached: true, stdio: 'ignore', windowsHide: false })
          child.on('error', () => {})
          child.unref()
          sendJson(res, 200, { ok: true, key, path: dir })
        }),
      },
      {
        kind: 'exact',
        path: `${API}/trash`,
        handler: (req, res) => {
          if (req.method !== 'GET') return sendJson(res, 405, { error: 'method not allowed' })
          refresh()
          sendJson(res, 200, {
            entries: listTrash(resolveRoot(ctx, config)),
            permanentDelete: config?.allowPermanentDelete === true,
          })
        },
      },
      {
        kind: 'exact',
        path: `${API}/delete`,
        handler: post(async (req, res) => {
          refresh()
          const body = await readBody(req)
          const root = resolveRoot(ctx, config)
          const key = String(body.key ?? '').trim()
          const meta = readJson(META_FILE) ?? {}
          const label = meta[key] ?? {}

          const { dir } = assertDeletable(ctx, config, root, key)
          if (label.hidden === true) {
            return sendJson(res, 400, { error: 'this directory is hidden in meta.json' })
          }

          const stat = fs.lstatSync(dir)
          if (!stat.isDirectory()) throw new Error('not a directory')

          const title = label.title || key
          if (String(body.confirm ?? '').trim() !== title) {
            return sendJson(res, 409, { error: `confirmation must match “${title}”` })
          }

          const measured = measureProject(dir)
          const moved = moveToTrash(root, dir, key, measured)
          invalidateCache()
          audit({
            action: 'delete', key, path: dir, files: measured.totalFiles,
            bytes: measured.bytes, result: 'ok', trashId: moved.id,
          })
          sendJson(res, 200, {
            ok: true, id: moved.id, key,
            files: measured.totalFiles, bytes: measured.bytes,
            keepDays: config?.keepDays ?? 7,
          })
        }),
      },
      {
        kind: 'exact',
        path: `${API}/restore`,
        handler: post(async (req, res) => {
          refresh()
          const body = await readBody(req)
          const root = resolveRoot(ctx, config)
          const result = restoreFromTrash(root, String(body.id ?? ''))
          invalidateCache()
          audit({ action: 'restore', id: result.id, path: result.path, result: 'ok' })
          sendJson(res, 200, { ok: true, ...result })
        }),
      },
      {
        kind: 'exact',
        path: `${API}/purge`,
        handler: post(async (req, res) => {
          refresh()
          const body = await readBody(req)
          if (config?.allowPermanentDelete !== true) {
            return sendJson(res, 403, { error: 'permanent delete is disabled by config' })
          }
          if (String(body.confirm ?? '').trim().toUpperCase() !== 'DELETE') {
            return sendJson(res, 409, { error: 'confirmation must be DELETE' })
          }
          const root = resolveRoot(ctx, config)
          const result = purgeFromTrash(root, String(body.id ?? ''))
          audit({ action: 'purge', id: result.id, result: 'ok' })
          sendJson(res, 200, { ok: true, ...result })
        }),
      },
    ]

    ctx.effect(() => {
      const disposers = routes.map(route => server.register(route))
      return () => {
        for (const dispose of disposers) {
          try {
            dispose?.()
          } catch {
            // Best-effort disposal.
          }
        }
      }
    }, 'workspace-projects: routes')
  })
}
