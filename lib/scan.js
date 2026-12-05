/**
 * Workspace projects — scanning.
 *
 * Pure(ish) filesystem + git readers. No caching, no HTTP, no timers: the
 * caller decides when to scan and where to store the result.
 */
import fs from 'node:fs'
import path from 'node:path'
import { execFileSync } from 'node:child_process'

/** Top-level entries that are never projects. */
export const ROOT_SKIP = new Set(['.dsh', '.tmp', '.pnpm-store', '.trash', 'node_modules'])

/** Never walked at all: caches and dependency stores. */
const TOTAL_SKIP = new Set(['.pnpm-store', '__pycache__'])

/** Excluded from "source" size and from the activity window, but still counted in total. */
const SOURCE_SKIP = new Set([
  '.git', 'node_modules', '.pnpm-store', '__pycache__', '.venv', 'venv',
  'dist', 'build', 'target', '.next', '.cache',
])

/** Activity window in days (matches the static report). */
export const WINDOW_DAYS = 120

/**
 * Whether a directory entry is a reparse point (junction / symlink).
 * Node reports Windows junctions as symbolic links from lstat.
 * @param {string} full - absolute path.
 * @returns {boolean} true when walking must not enter it.
 */
function isReparse(full) {
  try {
    return fs.lstatSync(full).isSymbolicLink()
  } catch {
    return true
  }
}

/**
 * Walk one project and accumulate totals, source totals, and activity bounds.
 * @param {string} dir - project root.
 * @param {{ totalFiles: number, totalBytes: number, sourceFiles: number, sourceBytes: number, first: number, last: number }} acc - accumulator.
 * @param {boolean} source - whether this subtree counts as source.
 * @param {number} cutoff - activity window start (ms).
 */
function walk(dir, acc, source, cutoff) {
  let entries
  try {
    entries = fs.readdirSync(dir, { withFileTypes: true })
  } catch {
    return
  }

  for (const entry of entries) {
    if (entry.isSymbolicLink()) continue
    const full = path.join(dir, entry.name)

    if (entry.isDirectory()) {
      if (TOTAL_SKIP.has(entry.name) || isReparse(full)) continue
      walk(full, acc, source && !SOURCE_SKIP.has(entry.name), cutoff)
      continue
    }

    let stat
    try {
      stat = fs.statSync(full)
    } catch {
      continue
    }
    acc.totalFiles += 1
    acc.totalBytes += stat.size
    if (source) {
      acc.sourceFiles += 1
      acc.sourceBytes += stat.size
      if (stat.mtimeMs >= cutoff) {
        if (!acc.first || stat.mtimeMs < acc.first) acc.first = stat.mtimeMs
        if (stat.mtimeMs > acc.last) acc.last = stat.mtimeMs
      }
    }
  }
}

/**
 * Read a small git summary for a project that has a `.git`.
 * @param {string} dir - project directory.
 * @returns {{ branch: string, commits: number, dirty: number, lastCommit: string } | null}
 */
function gitInfo(dir) {
  if (!fs.existsSync(path.join(dir, '.git'))) return null
  const git = args => execFileSync('git', ['-C', dir, ...args], {
    encoding: 'utf8', timeout: 8000, windowsHide: true,
  }).trim()
  try {
    const branch = git(['rev-parse', '--abbrev-ref', 'HEAD'])
    const commits = Number(git(['rev-list', '--count', 'HEAD'])) || 0
    const dirty = git(['status', '--porcelain']).split(/\r?\n/).filter(Boolean).length
    const lastCommit = git(['log', '-1', '--format=%ad', '--date=short'])
    return { branch, commits, dirty, lastCommit }
  } catch {
    return null
  }
}

/**
 * Measure one project directory.
 * @param {string} dir - project root.
 * @param {number} [windowDays] - activity window.
 * @returns {{ totalMB: number, totalFiles: number, sourceMB: number, sourceFiles: number, firstActive: string|null, lastActive: string|null, bytes: number }}
 */
export function measureProject(dir, windowDays = WINDOW_DAYS) {
  const cutoff = Date.now() - windowDays * 86400000
  const acc = { totalFiles: 0, totalBytes: 0, sourceFiles: 0, sourceBytes: 0, first: 0, last: 0 }
  walk(dir, acc, true, cutoff)
  return {
    totalMB: Math.round(acc.totalBytes / 1048576),
    totalFiles: acc.totalFiles,
    sourceMB: Math.round(acc.sourceBytes / 1048576 * 10) / 10,
    sourceFiles: acc.sourceFiles,
    firstActive: acc.first ? new Date(acc.first).toISOString().slice(0, 10) : null,
    lastActive: acc.last ? new Date(acc.last).toISOString().slice(0, 10) : null,
    bytes: acc.totalBytes,
  }
}

/**
 * Scan the direct children of `root` as project records.
 * @param {string} root - workspace directory.
 * @param {{ windowDays?: number }} [options] - scan options.
 * @returns {{ root: string, scannedAt: string, projects: object[], error?: string }}
 */
export function scan(root, options = {}) {
  const windowDays = options.windowDays ?? WINDOW_DAYS
  const scannedAt = new Date().toISOString()

  let entries
  try {
    entries = fs.readdirSync(root, { withFileTypes: true })
  } catch (error) {
    return { root, scannedAt, projects: [], error: String(error?.message ?? error) }
  }

  const projects = []
  for (const entry of entries) {
    if (!entry.isDirectory() || entry.isSymbolicLink()) continue
    if (ROOT_SKIP.has(entry.name)) continue
    const dir = path.join(root, entry.name)
    if (isReparse(dir)) continue

    const measured = measureProject(dir, windowDays)
    projects.push({
      key: entry.name,
      path: dir,
      totalMB: measured.totalMB,
      totalFiles: measured.totalFiles,
      sourceMB: measured.sourceMB,
      sourceFiles: measured.sourceFiles,
      firstActive: measured.firstActive,
      lastActive: measured.lastActive,
      git: gitInfo(dir),
    })
  }

  projects.sort((a, b) =>
    (b.lastActive ?? '').localeCompare(a.lastActive ?? '') || a.key.localeCompare(b.key))

  return { root, scannedAt, projects }
}
