# dsh-workspace-projects

A left-sidebar panel that turns the workspace's first-level directories into
project cards.

## What it does

- Scans the first level of the active workspace (or `root` from config).
- Each card shows total size, file count, the 120-day activity span, and a git
  summary (branch, commits, dirty files) when the directory is a repository.
- Optional labels from `meta.json`: title, category, status, stage, summary,
  next step.
- **Refresh** rescans on demand. Nothing is watched or polled.

## Actions

- **Open folder** — hands the directory to the system file manager.
- **Go to session** — opens the non-archived session that references the
  directory the most (at least 5 path mentions). Hidden when only archived
  sessions match.
- **Delete project…** — requires typing the project name; the directory is
  moved into `<workspace>/.trash/<timestamp>-<name>/` and can be restored.
- **Delete permanently** — optional, off by default, requires typing `DELETE`,
  and only applies to directories already in the trash.

## Safety

- Deletion accepts only direct children of the scanned root, re-checked with
  `realpath` at request time; symlinks, junctions, the root itself, `.trash`,
  registered DSH workspaces and `meta.json`-hidden directories are refused.
- Write routes require a per-activation token from `GET /api/handshake`.
- Every delete, restore and purge is written to an audit log.

## Configuration

`<DSH_HOME>/workspace-projects/config.json`:

```json
{
  "root": "D:\\work",
  "protected": ["tools"],
  "allowPermanentDelete": false,
  "keepDays": 7
}
```

## Limits

- Sizes include dependencies; scanning large trees takes a few seconds the
  first time.
- Session mapping is best-effort and reads DSH's storage layout, which is not a
  public contract.
- The panel never runs project code.
