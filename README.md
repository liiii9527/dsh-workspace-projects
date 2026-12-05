# dsh-workspace-projects

A project panel for DeepSeek Harness: one row in the left sidebar, one card per
directory of the current workspace.

It scans the first level of a workspace, shows what is in each directory, and
gives you the actions you usually need next — open the folder, jump to the
session that worked on it, or move it to a trash you can restore from.

![status](https://img.shields.io/badge/DSH-0.2.2--rc.5%2B-blue)

## What it shows

For every direct child of the workspace root:

- size on disk (including dependencies) and file count
- activity span: files changed in the last 120 days
- git branch, commit count and dirty file count, when the directory is a repo
- optional labels from `meta.json`: title, category, status, stage, one-line
  summary, next step

Nothing is watched and nothing is polled. The panel reads a cached scan on
open, and rescans when you press **Refresh**.

## Actions

| Action | What happens |
|---|---|
| Open folder | Hands the directory to the system file manager (`explorer.exe`, `open`, `xdg-open`). |
| Go to session | Opens the non-archived session that references this directory the most. See [Session mapping](#session-mapping). |
| Delete project… | Shows path, size and file count, then requires typing the project name. The directory is renamed into `<workspace>/.trash/<timestamp>-<name>/`, not deleted in place. |
| Restore | Moves a trashed directory back to its original path. |
| Delete permanently | Optional; disabled by default. Requires typing `DELETE`, and runs only on a directory already in the trash. |

### Safety

- Deletion only accepts a key that is a direct child of the scanned root,
  verified again through `realpath` at request time.
- Refused: the workspace root, `.trash`, path separators, `..`, symlinks and
  junctions, directories registered as DSH workspaces, and directories marked
  `hidden` in `meta.json`.
- Write routes require a per-activation token from `GET /api/handshake`. The
  page cannot read it cross-origin; the token is never persisted.
- Every delete, restore and purge is appended to
  `<DSH_HOME>/workspace-projects/delete.log` (JSONL).
- A project can be listed in `protected` (config) to keep it out of deletion
  entirely; `tools`-style directories are a good candidate.

## Session mapping

DSH keeps every session under the workspace root, not per subdirectory. The
panel therefore derives the mapping from session logs: it decompresses
``session.v*.jsonl.zstd`` logs (multiple zstd frames per file), counts
`<workspace>/<name>` mentions, ignores sessions with fewer than 5 mentions and
sessions that are archived, and links the highest-count remaining one.

This is best-effort. It reads DSH's storage layout (`~/.dsh/sessions`,
`storages/workspace.json`) which is not a public contract, so a future DSH
release may need an update. If the mapping cannot be built, the button simply
does not appear.

## Install

From the plugin market (once listed), or from this repository:

```sh
dsh plugin --profile <profile> add github:<owner>/dsh-workspace-projects
```

Local development:

```sh
dsh plugin --profile <profile> add /absolute/path/to/dsh-workspace-projects
```

Requires DSH 0.2.2-rc.5 or newer. The panel registers the global `projects`
panel and its `sidebar.panellist` entry, the same mechanism the built-in
Plugins page uses.

## Configuration

Options are read from `<DSH_HOME>/workspace-projects/config.json`, and are
re-read on every request, so an edit applies on the next refresh:

```json
{
  "root": "D:\\work",
  "protected": ["tools", "vendor"],
  "allowPermanentDelete": false,
  "keepDays": 7,
  "maxAgeMs": 600000
}
```

| Key | Default | Meaning |
|---|---|---|
| `root` | first registered workspace | Directory whose first-level children are the projects |
| `protected` | `[]` | Directory names that cannot be deleted |
| `allowPermanentDelete` | `false` | Enables the purge button and route |
| `keepDays` | `7` | Shown in the trash hint; no automatic purge |
| `maxAgeMs` | `600000` | Scan cache age before an automatic rescan |

## Data files

All under `<DSH_HOME>/workspace-projects/` (`DSH_HOME` defaults to `~/.dsh`):

| File | Purpose |
|---|---|
| `scan.json` | Scan cache, 10 minutes |
| `session-index.json` | Per-session mention counts, incremental by mtime/size |
| `meta.json` | Optional labels; `hidden: true` hides a directory |
| `config.json` | Options above |
| `delete.log` | Audit trail |

`meta.json` example:

```json
{
  "worldsim": {
    "title": "WorldSim",
    "category": "Game",
    "status": "active",
    "stage": 4,
    "summary": "Four-era settlement simulation.",
    "next": "Finish the evaluation checklist."
  },
  "scratch": { "hidden": true }
}
```

`status` is one of `active`, `done`, `wait`, `exp`, `arch`. `stage` is 1–5
(idea, prototype, build, release, maintain).

## Limits

- Scanning is approximate: it follows directory links never, skips dependency
  caches for the activity window, and caps nothing else — on very large trees
  the first scan takes a few seconds.
- Sizes include dependencies, so a project with `node_modules` looks large.
- Session mapping is heuristic and depends on DSH internals.
- Opening a folder uses the host's platform opener; Windows is the tested path.
- The panel never runs project code and never modifies a project except through
  delete/restore.

## Development

```
index.js            Host: routes, scan cache, labels, trash, session index
lib/scan.js         Directory measurement and git summary
lib/sessions.js     Session log index and project matching
lib/trash.js        Move / restore / purge
client.js           Browser panel and sidebar entry
```

Host changes need the bundle to be disabled and enabled again (the module is
cached); client changes need a page reload.

## 中文

左侧栏里的项目面板：扫描工作区的一级目录，显示体量、文件数、git 摘要和最近活跃；
可以打开文件夹、定位到相关会话、把项目移入工作区内的 `.trash/` 后恢复或彻底删除。

删除默认只进回收区，彻底删除需要在 `config.json` 里打开 `allowPermanentDelete`；
删除接口要求输入项目名，并带每次激活生成的 token。所有操作写入审计日志。

## License

MIT
