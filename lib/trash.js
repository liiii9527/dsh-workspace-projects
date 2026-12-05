/**
 * Workspace projects — trash.
 *
 * Deleting a project renames its directory into `<root>/.trash/<id>/` and
 * writes a manifest beside it (`<id>.json`). Same-volume rename is atomic and
 * cheap, and keeps a recovery path until the trash is purged.
 */
import fs from 'node:fs'
import path from 'node:path'

const TRASH_NAME = '.trash'
const ID_RE = /^[0-9A-Za-z_.-]+$/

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
 * Absolute trash directory for a workspace root.
 * @param {string} root - workspace root.
 * @returns {string} directory path.
 */
export function trashPath(root) {
  return path.join(root, TRASH_NAME)
}

/**
 * Whether a trash id is safe to join into a path.
 * @param {string} id - candidate id.
 * @returns {boolean} true when safe.
 */
function isValidId(id) {
  return typeof id === 'string' && id.length > 0 && id.length <= 120 && ID_RE.test(id) && !id.includes('..')
}

/**
 * Build a unique trash id like `20261205-120500-worldsim`.
 * @param {string} root - workspace root.
 * @param {string} key - project directory name.
 * @returns {string} unused id.
 */
function makeId(root, key) {
  const now = new Date()
  const pad = value => String(value).padStart(2, '0')
  const stamp = `${now.getFullYear()}${pad(now.getMonth() + 1)}${pad(now.getDate())}` +
    `-${pad(now.getHours())}${pad(now.getMinutes())}${pad(now.getSeconds())}`
  const slug = key.replace(/[\\/:*?"<>|\s]+/g, '_').slice(0, 40) || 'project'
  let id = `${stamp}-${slug}`
  let suffix = 2
  while (fs.existsSync(path.join(trashPath(root), id)) || fs.existsSync(path.join(trashPath(root), `${id}.json`))) {
    id = `${stamp}-${slug}-${suffix++}`
  }
  return id
}

/**
 * Read one manifest.
 * @param {string} root - workspace root.
 * @param {string} id - trash id.
 * @returns {any|null} manifest.
 */
function readManifest(root, id) {
  try {
    return JSON.parse(fs.readFileSync(path.join(trashPath(root), `${id}.json`), 'utf8'))
  } catch {
    return null
  }
}

/**
 * Move a project directory into the trash and record its manifest.
 * @param {string} root - workspace root.
 * @param {string} dir - project directory (absolute).
 * @param {string} key - project key (directory name).
 * @param {{ totalFiles: number, bytes: number }} stats - measured stats.
 * @returns {{ id: string, originalPath: string }} result.
 */
export function moveToTrash(root, dir, key, stats) {
  const trash = trashPath(root)
  fs.mkdirSync(trash, { recursive: true })
  const id = makeId(root, key)
  const target = path.join(trash, id)

  // Atomic on the same volume; a failure here leaves the project untouched.
  fs.renameSync(dir, target)

  const manifest = {
    id,
    key,
    originalPath: dir,
    at: new Date().toISOString(),
    files: stats.totalFiles,
    bytes: stats.bytes,
    mode: 'trash',
  }
  fs.writeFileSync(path.join(trash, `${id}.json`), JSON.stringify(manifest, null, 2))
  return { id, originalPath: dir }
}

/**
 * Move a trashed project back to its original path.
 * @param {string} root - workspace root.
 * @param {string} id - trash id.
 * @returns {{ id: string, path: string }} result.
 */
export function restoreFromTrash(root, id) {
  if (!isValidId(id)) throw new Error('invalid trash id')
  const manifest = readManifest(root, id)
  if (!manifest) throw new Error('trash record not found')

  const source = path.join(trashPath(root), id)
  if (!fs.existsSync(source)) throw new Error('trashed directory is missing')

  const target = manifest.originalPath
  if (!samePath(path.dirname(target), root)) throw new Error('refusing to restore outside the workspace root')
  if (!fs.existsSync(path.dirname(target))) throw new Error('original parent directory no longer exists')
  if (fs.existsSync(target)) throw new Error('a directory already exists at the original path')

  fs.renameSync(source, target)
  fs.rmSync(path.join(trashPath(root), `${id}.json`), { force: true })
  return { id, path: target }
}

/**
 * Permanently remove one trashed project.
 * @param {string} root - workspace root.
 * @param {string} id - trash id.
 * @returns {{ id: string }} result.
 */
export function purgeFromTrash(root, id) {
  if (!isValidId(id)) throw new Error('invalid trash id')
  const manifest = readManifest(root, id)
  if (!manifest) throw new Error('trash record not found')
  fs.rmSync(path.join(trashPath(root), id), { recursive: true, force: false })
  fs.rmSync(path.join(trashPath(root), `${id}.json`), { force: true })
  return { id }
}

/**
 * List recoverable trash entries, newest first.
 * @param {string} root - workspace root.
 * @returns {object[]} manifests.
 */
export function listTrash(root) {
  const trash = trashPath(root)
  let names
  try {
    names = fs.readdirSync(trash)
  } catch {
    return []
  }
  const entries = []
  for (const name of names) {
    if (!name.endsWith('.json')) continue
    const id = name.slice(0, -5)
    if (!isValidId(id)) continue
    const manifest = readManifest(root, id)
    if (!manifest) continue
    if (!fs.existsSync(path.join(trash, id))) continue
    entries.push(manifest)
  }
  entries.sort((a, b) => String(b.at).localeCompare(String(a.at)))
  return entries
}
