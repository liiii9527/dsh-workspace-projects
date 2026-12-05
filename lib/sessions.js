/**
 * Workspace projects — session index.
 *
 * DSH stores one session per directory under `<DSH_HOME>/sessions/<encoded
 * cwd>/`. There is no per-project session record, so "which session worked on
 * this project" is derived from the session logs: a log that mentions
 * `<workspace>/<project>` counts for that project.
 *
 * The index is cached per session file (size + mtime), so only changed logs are
 * decompressed. Archived session ids come from the workspace domain store.
 */
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import zlib from 'node:zlib'

const CACHE_VERSION = 3
const SESSION_FILE = /^session\.v\d+\.jsonl(\.zstd)?$/
const ZSTD_MAGIC = Buffer.from([0x28, 0xb5, 0x2f, 0xfd])

/** Mentions below this count are passing references, not project work. */
const MIN_HITS = 5

/**
 * Encode a cwd the way DSH names its session directory.
 * @param {string} dir - absolute workspace directory.
 * @returns {string} directory name, e.g. `--E-deepseek-harness-default-workspace--`.
 */
export function encodeWorkspaceDir(dir) {
  return `--${dir.replace(/[:]/g, '').replace(/[\\/]/g, '-')}--`
}

/**
 * Resolve the harness home directory.
 * @returns {string} absolute path.
 */
function harnessHome() {
  return process.env.DSH_HOME || path.join(os.homedir(), '.dsh')
}

/**
 * Read the archived session ids from the workspace domain store.
 * @returns {Set<string>} archived ids.
 */
function archivedIds() {
  try {
    const file = path.join(harnessHome(), 'storages', 'workspace.json')
    const data = JSON.parse(fs.readFileSync(file, 'utf8'))
    const ids = data?.global?.archivedSessionIds
    return new Set(Array.isArray(ids) ? ids : [])
  } catch {
    return new Set()
  }
}

/**
 * Decompress a session log.
 *
 * DSH appends one zstd frame per checkpoint, so the file holds many
 * concatenated frames. Node's decompressor stops after the first one; split on
 * the frame magic and decode every frame.
 * @param {string} file - log path.
 * @returns {string|null} text.
 */
function readLog(file) {
  try {
    const buffer = fs.readFileSync(file)
    if (!file.endsWith('.zstd')) return buffer.toString('utf8')
    if (typeof zlib.zstdDecompressSync !== 'function') return null

    const positions = []
    let index = 0
    while ((index = buffer.indexOf(ZSTD_MAGIC, index)) !== -1) {
      positions.push(index)
      index += 4
    }
    if (positions.length === 0) return buffer.toString('utf8')

    let text = ''
    for (let i = 0; i < positions.length; i += 1) {
      const end = i + 1 < positions.length ? positions[i + 1] : buffer.length
      try {
        text += zlib.zstdDecompressSync(buffer.subarray(positions[i], end)).toString('utf8')
      } catch {
        // A false magic match inside compressed bytes; skip that slice.
      }
    }
    return text
  } catch {
    return null
  }
}

/**
 * Count references to `<root>/<project>` in a log.
 * @param {string} text - session log text.
 * @param {string} rootName - workspace directory's final segment.
 * @returns {Record<string, number>} per-directory-name hit counts.
 */
function projectCounts(text, rootName) {
  const escaped = rootName.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
  const pattern = new RegExp(`${escaped}[\\\\/]+([^\\s"'<>|\\\\/]+)`, 'gi')
  const counts = {}
  let match
  while ((match = pattern.exec(text)) !== null) {
    const key = match[1].replace(/[.,:;)\]}]+$/, '')
    if (key) counts[key] = (counts[key] ?? 0) + 1
  }
  return counts
}

/**
 * Read the header createdAt from a log's first line.
 * @param {string} text - log text.
 * @returns {number} epoch ms, or 0.
 */
function createdAt(text) {
  const line = text.slice(0, text.indexOf('\n') === -1 ? undefined : text.indexOf('\n'))
  try {
    const header = JSON.parse(line)
    return Number(header.createdAt) || 0
  } catch {
    return 0
  }
}

/**
 * Build or refresh the session index.
 * @param {string} root - workspace root.
 * @param {{ cacheFile: string }} options - cache location.
 * @returns {{ entries: { id: string, at: number, keys: string[] }[], archived: Set<string> }}
 */
export function sessionIndex(root, { cacheFile }) {
  const dir = path.join(harnessHome(), 'sessions', encodeWorkspaceDir(root))
  const rootName = path.basename(root)
  const archived = archivedIds()
  const cache = readJson(cacheFile) ?? {}
  const files = cache.version === CACHE_VERSION && cache.files ? cache.files : {}
  const next = {}
  let changed = cache.version !== CACHE_VERSION

  let names = []
  try {
    names = fs.readdirSync(dir)
  } catch {
    return { entries: [], archived }
  }

  for (const name of names) {
    const sessionDir = path.join(dir, name)
    let stat
    try {
      stat = fs.statSync(sessionDir)
    } catch {
      continue
    }
    if (!stat.isDirectory()) continue

    let logFile = null
    try {
      logFile = fs.readdirSync(sessionDir).find(file => SESSION_FILE.test(file))
    } catch {
      continue
    }
    if (!logFile) continue

    const full = path.join(sessionDir, logFile)
    let logStat
    try {
      logStat = fs.statSync(full)
    } catch {
      continue
    }

    const previous = files[name]
    if (previous && previous.mtimeMs === logStat.mtimeMs && previous.size === logStat.size) {
      next[name] = previous
      continue
    }

    const text = readLog(full)
    const entry = {
      mtimeMs: logStat.mtimeMs,
      size: logStat.size,
      at: text ? (createdAt(text) || Math.round(logStat.mtimeMs)) : Math.round(logStat.mtimeMs),
      counts: text ? projectCounts(text, rootName) : {},
    }
    next[name] = entry
    changed = true
  }

  if (changed) {
    try {
      fs.mkdirSync(path.dirname(cacheFile), { recursive: true })
      fs.writeFileSync(cacheFile, JSON.stringify({ version: CACHE_VERSION, files: next }))
    } catch {
      // A read-only data dir still leaves the in-memory index usable.
    }
  }

  const entries = Object.entries(next).map(([id, value]) => ({ id, at: value.at, counts: value.counts ?? {} }))
  return { entries, archived }
}

/**
 * Pick the session that references a project the most, excluding archived ones.
 * @param {object[]} projects - project records (need `key`).
 * @param {{ entries: { id: string, at: number, counts: Record<string, number> }[], archived: Set<string> }} index - session index.
 * @returns {Record<string, { id: string, at: string, hits: number } | null>} per-key session.
 */
export function latestSessionByProject(projects, index) {
  const map = {}
  for (const project of projects) {
    let best = null
    let bestHits = 0
    for (const entry of index.entries) {
      if (index.archived.has(entry.id)) continue
      const hits = entry.counts?.[project.key] ?? 0
      if (hits < MIN_HITS) continue
      if (hits > bestHits || (best && hits === bestHits && entry.at > best.at)) {
        best = entry
        bestHits = hits
      }
    }
    map[project.key] = best
      ? { id: best.id, at: new Date(best.at).toISOString().slice(0, 10), hits: bestHits }
      : null
  }
  return map
}

/**
 * Read JSON, returning null on failure.
 * @param {string} file - path.
 * @returns {any} parsed value.
 */
function readJson(file) {
  try {
    return JSON.parse(fs.readFileSync(file, 'utf8'))
  } catch {
    return null
  }
}
