/**
 * Workspace projects — browser half (v0.3).
 *
 * Registers the `projects` global panel and its left-sidebar entry. Reads the
 * Host's decorated state; writes go through the handshake token. Delete moves
 * the directory into `.trash/`, where it can be restored or purged.
 */
window.__ModuleLoader__.load({
  id: 'dsh-workspace-projects',
  factory(require) {
    const React = require('react')
    const h = React.createElement

    const NS = 'workspaceProjects'
    const PANEL_ID = 'projects'

    const zh = {
      panel: '项目',
      title: '项目总览',
      subtitle: '扫描工作区的一级目录；数据来自文件与 git，判断标注在 meta.json。',
      refresh: '刷新',
      refreshing: '刷新中…',
      scannedAt: '扫描于',
      projects: '个项目',
      total: '合计',
      empty: '这个目录下没有可显示的项目。',
      loading: '正在读取…',
      error: '读取失败',
      retry: '重试',
      files: '文件',
      next: '下一步',
      noActivity: '近期无改动',
      unlabeled: '未标注',
      cached: '缓存',
      stage1: '构想', stage2: '原型', stage3: '开发', stage4: '发布', stage5: '维护',
      statusDone: '已完成', statusActive: '迭代中', statusWait: '待验证',
      statusExp: '实验', statusArch: '归档', statusUnknown: '未标注',
      delete: '删除项目…',
      openFolder: '打开文件夹',
      openFailed: '打开失败',
      locateSession: '定位到会话',
      locateFailed: '找不到会话入口',
      protected: '受保护',
      protectedHint: '该目录在保护名单或已登记为 DSH 工作区，不能从这里删除。',
      deleteTitle: '删除项目',
      deleteWarning: '目录和其中的全部文件会移入工作区内的 .trash/，确认前请检查路径。',
      path: '路径',
      size: '体量',
      keepDays: '可以随时从回收区恢复。',
      confirmLabel: '输入项目名以确认',
      cancel: '取消',
      moveToTrash: '移到回收区',
      deleting: '正在删除…',
      deleted: '已移到回收区',
      undo: '恢复',
      restored: '已恢复到原路径',
      restoreFailed: '恢复失败',
      trash: '回收区',
      trashEmpty: '回收区是空的。',
      trashHint: '回收区在工作区内 .trash/；恢复或彻底删除都由你决定。',
      restore: '恢复',
      purge: '彻底删除',
      purgeTitle: '彻底删除',
      purgeWarning: '这会永久删除该目录，无法恢复。',
      purgeConfirmLabel: '输入 DELETE 以确认',
      purgeAction: '永久删除',
      purging: '正在删除…',
      purged: '已彻底删除',
      permanentOff: '永久删除已在插件配置里关闭。',
      close: '关闭',
    }

    const en = {
      panel: 'Projects',
      title: 'Projects',
      subtitle: 'Scans the first level of the workspace; facts from files and git, labels from meta.json.',
      refresh: 'Refresh',
      refreshing: 'Refreshing…',
      scannedAt: 'Scanned',
      projects: 'projects',
      total: 'total',
      empty: 'No projects under this directory.',
      loading: 'Loading…',
      error: 'Could not load',
      retry: 'Retry',
      files: 'files',
      next: 'Next',
      noActivity: 'No recent changes',
      unlabeled: 'Unlabeled',
      cached: 'cached',
      stage1: 'Idea', stage2: 'Prototype', stage3: 'Build', stage4: 'Release', stage5: 'Maintain',
      statusDone: 'Done', statusActive: 'Active', statusWait: 'To verify',
      statusExp: 'Experiment', statusArch: 'Archived', statusUnknown: 'Unlabeled',
      delete: 'Delete project…',
      openFolder: 'Open folder',
      openFailed: 'Could not open',
      locateSession: 'Go to session',
      locateFailed: 'Session navigation unavailable',
      protected: 'Protected',
      protectedHint: 'This directory is protected or registered as a DSH workspace.',
      deleteTitle: 'Delete project',
      deleteWarning: 'The directory and everything in it move to .trash/ inside the workspace; check the path first.',
      path: 'Path',
      size: 'Size',
      keepDays: 'You can restore it from the trash at any time.',
      confirmLabel: 'Type the project name to confirm',
      cancel: 'Cancel',
      moveToTrash: 'Move to trash',
      deleting: 'Deleting…',
      deleted: 'Moved to trash',
      undo: 'Restore',
      restored: 'Restored to its original path',
      restoreFailed: 'Restore failed',
      trash: 'Trash',
      trashEmpty: 'The trash is empty.',
      trashHint: 'The trash lives in .trash/ inside the workspace; restore or purge explicitly.',
      restore: 'Restore',
      purge: 'Delete permanently',
      purgeTitle: 'Delete permanently',
      purgeWarning: 'This permanently deletes the directory and cannot be undone.',
      purgeConfirmLabel: 'Type DELETE to confirm',
      purgeAction: 'Delete forever',
      purging: 'Deleting…',
      purged: 'Deleted permanently',
      permanentOff: 'Permanent delete is disabled in the plugin config.',
      close: 'Close',
    }

    const STAGE_KEYS = ['stage1', 'stage2', 'stage3', 'stage4', 'stage5']
    const STATUS_KEYS = {
      done: 'statusDone', active: 'statusActive', wait: 'statusWait', exp: 'statusExp', arch: 'statusArch',
    }
    const STATUS_COLORS = {
      done: '#14634f', active: '#23509b', wait: '#8a5a12', exp: '#6a6156', arch: '#8a8175',
    }

    /** Resolve an API path against the page the UI is served from (proxy-safe). */
    function apiPath(target) {
      const relative = String(target).replace(/^\/+/, '')
      if (typeof document === 'undefined' || !document.baseURI) return `/${relative}`
      const url = new URL(relative, document.baseURI)
      return url.pathname + url.search
    }

    async function getJson(target) {
      const response = await fetch(apiPath(target), {
        cache: 'no-store',
        headers: { accept: 'application/json' },
      })
      if (!response.ok) throw new Error(`HTTP ${response.status}`)
      return response.json()
    }

    async function postJson(target, body, token) {
      const response = await fetch(apiPath(target), {
        method: 'POST',
        cache: 'no-store',
        headers: { 'content-type': 'application/json', 'x-wsp-token': token },
        body: JSON.stringify(body),
      })
      const data = await response.json().catch(() => ({}))
      if (!response.ok) throw new Error(data.error || `HTTP ${response.status}`)
      return data
    }

    function formatBytes(bytes) {
      const value = Number(bytes) || 0
      if (value >= 1024 ** 3) return `${(value / 1024 ** 3).toFixed(1)} GB`
      if (value >= 1024 ** 2) return `${Math.round(value / 1024 ** 2)} MB`
      if (value >= 1024) return `${Math.round(value / 1024)} KB`
      return `${value} B`
    }

    const S = {
      page: {
        height: '100%', overflow: 'auto', padding: '28px 32px 44px', boxSizing: 'border-box',
        color: 'var(--dsw-alias-label-primary, inherit)',
        font: '14px/1.6 "Microsoft YaHei", "PingFang SC", system-ui, sans-serif',
      },
      header: { display: 'flex', alignItems: 'flex-start', justifyContent: 'space-between', gap: '16px' },
      title: { margin: '0 0 4px', fontSize: '22px', fontWeight: 700, letterSpacing: '-0.2px' },
      sub: { margin: 0, opacity: 0.62, fontSize: '12.5px', maxWidth: '680px' },
      button: {
        appearance: 'none', border: '1px solid rgba(127,127,127,.35)', background: 'transparent',
        color: 'inherit', borderRadius: '8px', padding: '6px 14px', fontSize: '13px',
        cursor: 'pointer', font: 'inherit', whiteSpace: 'nowrap',
      },
      meta: { margin: '18px 0 16px', fontSize: '12.5px', opacity: 0.72, wordBreak: 'break-all' },
      list: { display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(320px, 1fr))', gap: '14px' },
      card: {
        border: '1px solid rgba(127,127,127,.22)', borderRadius: '12px', padding: '16px 18px',
        display: 'flex', flexDirection: 'column', gap: '10px', minWidth: 0,
      },
      cardHead: { display: 'flex', justifyContent: 'space-between', gap: '10px', alignItems: 'flex-start' },
      cat: { fontSize: '11px', letterSpacing: '.04em', opacity: 0.6, marginBottom: '2px' },
      cardName: { margin: 0, fontSize: '16px', fontWeight: 700, lineHeight: 1.35, wordBreak: 'break-word' },
      chip: { fontSize: '11px', padding: '2px 9px', borderRadius: '99px', whiteSpace: 'nowrap', fontWeight: 700 },
      summary: { margin: 0, fontSize: '12.5px', opacity: 0.85 },
      stageRow: { display: 'flex', alignItems: 'center', gap: '10px' },
      track: { display: 'flex', gap: '4px', flex: 1 },
      seg: { height: '5px', flex: 1, borderRadius: '2px' },
      stageLabel: { fontSize: '11px', opacity: 0.6, whiteSpace: 'nowrap' },
      facts: { display: 'flex', flexWrap: 'wrap', gap: '4px 14px', fontSize: '11.5px', opacity: 0.62 },
      next: { margin: 0, fontSize: '12px', color: 'var(--dsw-alias-state-warn-primary, #8a5a12)' },
      cardFoot: { display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: '10px', marginTop: 'auto' },
      footLeft: { display: 'flex', alignItems: 'center', gap: '14px', minWidth: 0 },
      link: {
        appearance: 'none', border: 0, background: 'transparent', padding: '2px 0',
        color: 'inherit', opacity: 0.8, font: 'inherit', fontSize: '12px', cursor: 'pointer',
      },
      linkDanger: {
        appearance: 'none', border: 0, background: 'transparent', padding: '2px 0',
        color: 'var(--dsw-alias-state-error-primary, #b23a2f)', font: 'inherit', fontSize: '12px', cursor: 'pointer',
      },
      linkMuted: {
        appearance: 'none', border: 0, background: 'transparent', padding: '2px 0',
        color: 'inherit', opacity: 0.55, font: 'inherit', fontSize: '12px', cursor: 'pointer',
      },
      note: { marginTop: '6px', fontSize: '12.5px', opacity: 0.7 },
      overlay: {
        position: 'fixed', inset: 0, background: 'rgba(0,0,0,.38)', display: 'flex',
        alignItems: 'center', justifyContent: 'center', padding: '24px', zIndex: 50,
      },
      dialog: {
        width: '460px', maxWidth: '100%', maxHeight: '82vh', overflow: 'auto',
        background: 'var(--dsw-alias-bg-overlay, #fff)',
        color: 'var(--dsw-alias-label-primary, inherit)', borderRadius: '14px',
        padding: '22px 24px', boxShadow: '0 18px 50px rgba(0,0,0,.28)',
        border: '1px solid rgba(127,127,127,.24)',
      },
      dialogTitle: { margin: '0 0 10px', fontSize: '17px', fontWeight: 700, wordBreak: 'break-word' },
      dialogText: { margin: '0 0 12px', fontSize: '12.8px', opacity: 0.8 },
      kv: { display: 'grid', gridTemplateColumns: '44px 1fr', gap: '6px 10px', fontSize: '12.5px', margin: '10px 0 14px' },
      kvKey: { opacity: 0.55 },
      input: {
        width: '100%', boxSizing: 'border-box', padding: '8px 10px', borderRadius: '8px',
        border: '1px solid rgba(127,127,127,.4)', background: 'transparent', color: 'inherit',
        font: 'inherit', fontSize: '13px',
      },
      label: { display: 'block', fontSize: '12px', opacity: 0.7, margin: '4px 0 6px' },
      dialogFoot: { display: 'flex', justifyContent: 'flex-end', gap: '10px', marginTop: '18px' },
      dangerBtn: {
        appearance: 'none', border: '1px solid var(--dsw-alias-state-error-primary, #b23a2f)',
        background: 'var(--dsw-alias-state-error-primary, #b23a2f)', color: '#fff',
        borderRadius: '8px', padding: '7px 14px', fontSize: '13px', cursor: 'pointer', font: 'inherit',
      },
      dangerBtnDisabled: {
        appearance: 'none', border: '1px solid rgba(127,127,127,.3)', background: 'rgba(127,127,127,.18)',
        color: 'inherit', opacity: 0.45, borderRadius: '8px', padding: '7px 14px', fontSize: '13px',
        cursor: 'not-allowed', font: 'inherit',
      },
      errorText: { color: 'var(--dsw-alias-state-error-primary, #b23a2f)', fontSize: '12.5px', margin: '10px 0 0' },
      toast: {
        position: 'fixed', right: '24px', bottom: '24px', zIndex: 60, display: 'flex',
        alignItems: 'center', gap: '14px', padding: '10px 16px', borderRadius: '10px',
        background: 'var(--dsw-alias-bg-overlay, #fff)',
        color: 'var(--dsw-alias-label-primary, inherit)',
        border: '1px solid rgba(127,127,127,.3)', boxShadow: '0 10px 28px rgba(0,0,0,.22)',
        fontSize: '12.8px',
      },
      section: { marginTop: '30px', borderTop: '1px solid rgba(127,127,127,.22)', paddingTop: '16px' },
      sectionHead: { display: 'flex', alignItems: 'baseline', gap: '10px', marginBottom: '8px' },
      sectionTitle: { margin: 0, fontSize: '15px', fontWeight: 700 },
      trashRow: {
        display: 'grid', gridTemplateColumns: '1fr auto', gap: '10px', alignItems: 'center',
        padding: '8px 0', borderTop: '1px dashed rgba(127,127,127,.2)', fontSize: '12.5px',
      },
      trashMeta: { opacity: 0.6, fontSize: '11.5px' },
      trashActions: { display: 'flex', gap: '12px', alignItems: 'center' },
    }

    function StatusChip({ status, t }) {
      const key = STATUS_KEYS[status] ?? 'statusUnknown'
      const color = STATUS_COLORS[status] ?? '#8a8175'
      return h('span', { style: { ...S.chip, color, background: `${color}1f` } }, t(key))
    }

    function StageTrack({ stage, t }) {
      const value = Number.isInteger(stage) ? stage : 0
      const segments = [1, 2, 3, 4, 5].map(index => h('i', {
        key: index,
        style: {
          ...S.seg,
          background: index <= value
            ? 'var(--dsw-alias-brand-primary, #0f6b5c)'
            : 'rgba(127,127,127,.2)',
        },
      }))
      return h('div', { style: S.stageRow },
        h('div', { style: S.track }, segments),
        h('span', { style: S.stageLabel }, value ? t(STAGE_KEYS[value - 1]) : t('unlabeled')))
    }

    function Dialog({ title, children, onClose }) {
      React.useEffect(() => {
        const onKey = event => { if (event.key === 'Escape') onClose() }
        window.addEventListener('keydown', onKey)
        return () => window.removeEventListener('keydown', onKey)
      }, [onClose])

      return h('div', {
        style: S.overlay,
        role: 'presentation',
        onMouseDown: event => { if (event.target === event.currentTarget) onClose() },
      }, h('div', { style: S.dialog, role: 'dialog', 'aria-modal': 'true', 'aria-label': title }, children))
    }

    function DeleteDialog({ project, token, t, onClose, onDone }) {
      const [value, setValue] = React.useState('')
      const [busy, setBusy] = React.useState(false)
      const [error, setError] = React.useState('')
      const matches = value.trim() === project.name

      const submit = async () => {
        if (!matches || busy) return
        setBusy(true)
        setError('')
        try {
          const result = await postJson('/workspace-projects/api/delete',
            { key: project.key, confirm: value.trim() }, token)
          onDone(result)
        } catch (failure) {
          setError(String(failure?.message ?? failure))
          setBusy(false)
        }
      }

      return h(Dialog, { title: t('deleteTitle'), onClose: busy ? () => {} : onClose },
        h('h2', { style: S.dialogTitle }, `${t('deleteTitle')} “${project.name}”？`),
        h('p', { style: S.dialogText }, t('deleteWarning')),
        h('div', { style: S.kv },
          h('span', { style: S.kvKey }, t('path')), h('span', { style: { wordBreak: 'break-all' } }, project.path),
          h('span', { style: S.kvKey }, t('size')),
          h('span', null, `${project.totalMB} MB · ${project.totalFiles} ${t('files')}`)),
        h('p', { style: { ...S.dialogText, color: 'var(--dsw-alias-state-warn-primary, #8a5a12)' } }, t('keepDays')),
        h('label', { style: S.label, htmlFor: 'wsp-delete-confirm' }, t('confirmLabel')),
        h('input', {
          id: 'wsp-delete-confirm', style: S.input, value, autoFocus: true,
          onChange: event => setValue(event.target.value), spellCheck: false,
          onKeyDown: event => { if (event.key === 'Enter') void submit() },
        }),
        error ? h('p', { style: S.errorText }, error) : null,
        h('div', { style: S.dialogFoot },
          h('button', { type: 'button', style: S.button, onClick: onClose, disabled: busy }, t('cancel')),
          h('button', {
            type: 'button',
            style: matches && !busy ? S.dangerBtn : S.dangerBtnDisabled,
            onClick: submit, disabled: !matches || busy,
          }, busy ? t('deleting') : t('moveToTrash'))))
    }

    function PurgeDialog({ entry, token, t, onClose, onDone }) {
      const [value, setValue] = React.useState('')
      const [busy, setBusy] = React.useState(false)
      const [error, setError] = React.useState('')
      const matches = value.trim().toUpperCase() === 'DELETE'

      const submit = async () => {
        if (!matches || busy) return
        setBusy(true)
        setError('')
        try {
          await postJson('/workspace-projects/api/purge', { id: entry.id, confirm: value.trim() }, token)
          onDone()
        } catch (failure) {
          setError(String(failure?.message ?? failure))
          setBusy(false)
        }
      }

      return h(Dialog, { title: t('purgeTitle'), onClose: busy ? () => {} : onClose },
        h('h2', { style: S.dialogTitle }, `${t('purgeTitle')} “${entry.key}”？`),
        h('p', { style: S.dialogText }, t('purgeWarning')),
        h('div', { style: S.kv },
          h('span', { style: S.kvKey }, t('size')),
          h('span', null, `${formatBytes(entry.bytes)} · ${entry.files} ${t('files')}`)),
        h('label', { style: S.label, htmlFor: 'wsp-purge-confirm' }, t('purgeConfirmLabel')),
        h('input', {
          id: 'wsp-purge-confirm', style: S.input, value, autoFocus: true,
          onChange: event => setValue(event.target.value), spellCheck: false,
          onKeyDown: event => { if (event.key === 'Enter') void submit() },
        }),
        error ? h('p', { style: S.errorText }, error) : null,
        h('div', { style: S.dialogFoot },
          h('button', { type: 'button', style: S.button, onClick: onClose, disabled: busy }, t('cancel')),
          h('button', {
            type: 'button',
            style: matches && !busy ? S.dangerBtn : S.dangerBtnDisabled,
            onClick: submit, disabled: !matches || busy,
          }, busy ? t('purging') : t('purgeAction'))))
    }

    function ProjectCard({ project, t, canDelete, onDelete, onOpen, onLocate }) {
      const facts = [
        h('span', { key: 'size' }, `${project.totalMB} MB · ${project.totalFiles} ${t('files')}`),
        project.firstActive
          ? h('span', { key: 'active' }, `${project.firstActive} → ${project.lastActive}`)
          : h('span', { key: 'active' }, t('noActivity')),
      ]
      if (project.git) {
        facts.push(h('span', { key: 'git' },
          `git ${project.git.branch} · ${project.git.commits} commits` +
          (project.git.dirty ? ` · ${project.git.dirty} dirty` : '')))
      }

      let foot = null
      if (canDelete) {
        const left = [
          h('button', {
            key: 'open', type: 'button', style: S.link, onClick: () => onOpen(project),
          }, t('openFolder')),
        ]
        if (project.session) {
          left.push(h('button', {
            key: 'locate', type: 'button', style: S.link, onClick: () => onLocate(project),
            title: `${t('locateSession')} · ${project.session.at}`,
          }, t('locateSession')))
        }
        foot = [
          h('div', { key: 'left', style: S.footLeft }, left),
          project.protected
            ? h('span', {
              key: 'protected', style: { ...S.linkMuted, cursor: 'default' }, title: t('protectedHint'),
            }, t('protected'))
            : h('button', {
              key: 'delete', type: 'button', style: S.linkDanger, onClick: () => onDelete(project),
            }, t('delete')),
        ]
      }

      return h('article', { style: S.card },
        h('div', { style: S.cardHead },
          h('div', { style: { minWidth: 0 } },
            h('div', { style: S.cat }, project.category || '—'),
            h('h2', { style: S.cardName }, project.name)),
          h(StatusChip, { status: project.status, t })),
        project.summary ? h('p', { style: S.summary }, project.summary) : null,
        h(StageTrack, { stage: project.stage, t }),
        h('div', { style: S.facts }, facts),
        project.next ? h('p', { style: S.next }, `${t('next')}：${project.next}`) : null,
        h('div', { style: S.cardFoot }, foot))
    }

    function ProjectsPage(props) {
      const t = typeof props.t === 'function' ? props.t : key => key
      const openSession = typeof props.openSession === 'function' ? props.openSession : () => false
      const [state, setState] = React.useState({ status: 'loading', data: null, error: '' })
      const [auth, setAuth] = React.useState(null)
      const [dialog, setDialog] = React.useState(null)
      const [toast, setToast] = React.useState(null)
      const requestId = React.useRef(0)

      const load = React.useCallback(async force => {
        const id = ++requestId.current
        setState(current => ({ ...current, status: current.data ? 'refreshing' : 'loading', error: '' }))
        try {
          const data = await getJson(`/workspace-projects/api/state${force ? '?fresh=1' : ''}`)
          if (id !== requestId.current) return
          setState({ status: 'ready', data, error: '' })
        } catch (error) {
          if (id !== requestId.current) return
          setState(current => ({ status: 'error', data: current.data, error: String(error?.message ?? error) }))
        }
      }, [])

      React.useEffect(() => { load(false) }, [load])
      React.useEffect(() => {
        let alive = true
        getJson('/workspace-projects/api/handshake')
          .then(info => { if (alive) setAuth(info) })
          .catch(() => { if (alive) setAuth(false) })
        return () => { alive = false }
      }, [])

      React.useEffect(() => {
        if (!toast) return undefined
        const timer = setTimeout(() => setToast(null), 9000)
        return () => clearTimeout(timer)
      }, [toast])

      const data = state.data
      const projects = Array.isArray(data?.projects) ? data.projects : []
      const trash = Array.isArray(data?.trash) ? data.trash : []
      const keepDays = data?.policy?.keepDays ?? 7
      const canDelete = Boolean(auth && auth.token)
      const busy = state.status === 'loading' || state.status === 'refreshing'
      const scanned = data?.scannedAt ? new Date(data.scannedAt).toLocaleString() : '—'

      const openFolder = async project => {
        if (!auth?.token) return
        try {
          await postJson('/workspace-projects/api/reveal', { key: project.key }, auth.token)
        } catch (error) {
          setToast({ text: `${t('openFailed')}：${String(error?.message ?? error)}` })
        }
      }

      const locate = project => {
        if (!project.session) return
        if (!openSession(project.session.id)) setToast({ text: t('locateFailed') })
      }

      const onDeleted = result => {
        setDialog(null)
        setToast({ text: t('deleted'), restoreId: result?.id })
        load(true)
      }

      const restore = async id => {
        if (!auth?.token) return
        try {
          await postJson('/workspace-projects/api/restore', { id }, auth.token)
          setToast({ text: t('restored') })
          load(true)
        } catch (error) {
          setToast({ text: `${t('restoreFailed')}：${String(error?.message ?? error)}` })
        }
      }

      const onPurged = () => {
        setDialog(null)
        setToast({ text: t('purged') })
        load(true)
      }

      let body
      if (state.status === 'loading' && !data) {
        body = h('p', { style: S.note }, t('loading'))
      } else if (state.status === 'error' && !data) {
        body = h('p', { style: S.note },
          `${t('error')}：${state.error} `,
          h('button', { type: 'button', style: S.button, onClick: () => load(true) }, t('retry')))
      } else if (projects.length === 0) {
        body = h('p', { style: S.note }, t('empty'))
      } else {
        body = h('div', { style: S.list },
          projects.map(project => h(ProjectCard, {
            key: project.key, project, t, canDelete,
            onDelete: () => setDialog({ kind: 'delete', project }),
            onOpen: () => openFolder(project),
            onLocate: () => locate(project),
          })))
      }

      const stats = data?.stats ?? { count: 0, totalMB: 0 }

      return h('div', { style: S.page },
        h('div', { style: S.header },
          h('div', null,
            h('h1', { style: S.title }, t('title')),
            h('p', { style: S.sub }, t('subtitle'))),
          h('button', {
            type: 'button', style: S.button, onClick: () => load(true), disabled: busy,
            'aria-busy': busy ? 'true' : 'false',
          }, busy ? t('refreshing') : t('refresh'))),
        h('div', { style: S.meta },
          `${data?.root ?? '—'} · ${stats.count} ${t('projects')} · ${t('total')} ${stats.totalMB} MB` +
          ` · ${t('scannedAt')} ${scanned}` + (data?.cached ? ` · ${t('cached')}` : '') +
          (state.error && data ? ` · ${t('error')}：${state.error}` : '')),
        body,
        h('section', { style: S.section },
          h('div', { style: S.sectionHead },
            h('h2', { style: S.sectionTitle }, `${t('trash')} (${trash.length})`),
            h('span', { style: S.trashMeta }, t('trashHint'))),
          trash.length === 0
            ? h('p', { style: S.note }, t('trashEmpty'))
            : trash.map(entry => h('div', { key: entry.id, style: S.trashRow },
              h('div', null,
                h('div', null, entry.key),
                h('div', { style: S.trashMeta },
                  `${new Date(entry.at).toLocaleString()} · ${formatBytes(entry.bytes)} · ${entry.files} ${t('files')}`)),
              h('div', { style: S.trashActions },
                h('button', {
                  type: 'button', style: S.linkMuted, disabled: !auth?.token,
                  onClick: () => restore(entry.id),
                }, t('restore')),
                data?.policy?.permanentDelete
                  ? h('button', {
                    type: 'button', style: S.linkDanger,
                    onClick: () => setDialog({ kind: 'purge', entry }),
                  }, t('purge'))
                  : h('span', { style: { ...S.linkMuted, cursor: 'default' }, title: t('permanentOff') }, t('purge')))))),
        dialog?.kind === 'delete'
          ? h(DeleteDialog, {
            project: dialog.project, token: auth?.token, t,
            onClose: () => setDialog(null), onDone: onDeleted,
          })
          : null,
        dialog?.kind === 'purge'
          ? h(PurgeDialog, {
            entry: dialog.entry, token: auth?.token, t,
            onClose: () => setDialog(null), onDone: onPurged,
          })
          : null,
        toast
          ? h('div', { style: S.toast, role: 'status' },
            h('span', null, toast.text),
            toast.restoreId
              ? h('button', {
                type: 'button', style: S.linkMuted,
                onClick: () => { const id = toast.restoreId; setToast(null); void restore(id) },
              }, t('undo'))
              : null,
            h('button', { type: 'button', style: S.linkMuted, onClick: () => setToast(null) }, '×'))
          : null)
    }

    /** Sidebar icon: four rounded cells. */
    function ProjectsIcon({ size }) {
      const s = typeof size === 'number' ? size : 16
      const cell = (x, y, key) => h('rect', {
        key, x, y, width: 6, height: 6, rx: 1.6, fill: 'currentColor',
      })
      return h('svg', {
        width: s, height: s, viewBox: '0 0 16 16', fill: 'none', 'aria-hidden': 'true',
        style: { display: 'block' },
      }, [cell(1.5, 1.5, 'a'), cell(8.5, 1.5, 'b'), cell(1.5, 8.5, 'c'), cell(8.5, 8.5, 'd')])
    }

    return {
      inject: ['slots', 'locale'],
      apply(ctx) {
        ctx.effect(() => ctx.locale.register(NS, { zh, en }), 'workspace-projects: dictionaries')
        const t = ctx.locale.bind(NS)

        const openSession = id => {
          const api = ctx.get('uiWorkspace')
          if (api && typeof api.openSession === 'function') {
            api.openSession(id)
            return true
          }
          return false
        }

        ctx.slots.inject('main', () => ctx.slots.register({
          name: 'main',
          key: PANEL_ID,
          locale: NS,
          inject: () => ({ t, openSession }),
        }, ProjectsPage))

        ctx.slots.inject('sidebar.panellist', () => ctx.slots.register({
          name: 'sidebar.panellist',
          id: PANEL_ID,
          order: 10,
          label: () => t('panel'),
          locale: NS,
        }, ProjectsIcon))
      },
    }
  },
})
