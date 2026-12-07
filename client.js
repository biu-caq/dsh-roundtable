/**
 * dsh-roundtable — Client half.
 *
 * 两块面：
 *   1. 左上角侧栏那一行（sidebar.panellist）：紧跟在「一键夸夸」后面，进中央面板；
 *   2. 中央面板（main）：显示 Hub 状态、启停按钮、日志尾巴。
 *
 * 数据全从 host 半边 /x-roundtable 取，这里不落盘、不碰 token。
 */
window.__ModuleLoader__.load({
  id: '@local/dsh-roundtable',
  factory(require) {
    const React = require('react')
    const h = React.createElement

    const API = '/x-roundtable'
    const SECTION_ID = 'dsh-roundtable'

    /* ---------------- 数据 ---------------- */

    async function getJSON(path, init) {
      const res = await fetch(API + path, { cache: 'no-store', ...init })
      const body = await res.json().catch(() => ({ ok: false, error: 'host 返回的不是 JSON' }))
      if (!res.ok || body.ok === false) throw new Error(body.error || `HTTP ${res.status}`)
      return body
    }

    function fmtUptime(sec) {
      if (!Number.isFinite(sec)) return ''
      const s = Math.max(0, Math.floor(sec))
      if (s < 60) return `${s} 秒`
      if (s < 3600) return `${Math.floor(s / 60)} 分钟`
      return `${Math.floor(s / 3600)} 小时 ${Math.floor((s % 3600) / 60)} 分钟`
    }

    /* ---------------- 图标 ---------------- */

    function Glyph(props) {
      const size = props && Number.isFinite(props.size) ? Math.max(props.size, 18) : 18
      return h('svg', { width: size, height: size, viewBox: '0 0 64 64', 'aria-hidden': 'true' },
        h('circle', { cx: 32, cy: 32, r: 13, fill: 'none', stroke: 'currentColor', strokeWidth: 4 }),
        h('circle', { cx: 32, cy: 13, r: 6, fill: 'currentColor' }),
        h('circle', { cx: 49, cy: 41, r: 6, fill: 'currentColor' }),
        h('circle', { cx: 15, cy: 41, r: 6, fill: 'currentColor' }),
      )
    }

    /* ---------------- 面板 ---------------- */

    const CSS = `
.rt-main { padding: 22px 26px 30px; max-width: 760px; color: var(--dsw-alias-label-primary); }
.rt-title { font-size: 20px; font-weight: 600; margin: 0 0 4px; }
.rt-sub { font-size: 13px; color: var(--dsw-alias-label-secondary); margin: 0 0 18px; }
.rt-card { border: 1px solid var(--dsw-alias-border-l1); border-radius: 12px; background: var(--dsw-alias-bg-layer-1); padding: 16px; margin-bottom: 14px; }
.rt-row { display: flex; align-items: center; gap: 10px; flex-wrap: wrap; }
.rt-dot { width: 10px; height: 10px; border-radius: 50%; background: var(--dsw-alias-state-error-primary); flex: none; }
.rt-dot.on { background: var(--dsw-alias-state-success-primary); }
.rt-state { font-size: 15px; font-weight: 600; }
.rt-meta { font-size: 12.5px; color: var(--dsw-alias-label-secondary); margin-top: 8px; line-height: 1.7; }
.rt-actions { display: flex; gap: 8px; margin-top: 14px; flex-wrap: wrap; }
.rt-btn { font: inherit; font-size: 13px; padding: 6px 14px; border-radius: 8px; cursor: pointer;
  border: 1px solid var(--dsw-alias-border-l1); background: var(--dsw-alias-bg-layer-2); color: var(--dsw-alias-label-primary); }
.rt-btn:hover:not(:disabled) { border-color: var(--dsw-alias-border-l2); }
.rt-btn:disabled { opacity: .45; cursor: default; }
.rt-btn.primary { border-color: transparent; background: var(--dsw-alias-brand-primary); color: #fff; }
.rt-btn.link { text-decoration: none; display: inline-flex; align-items: center; }
.rt-btn.link:hover { border-color: var(--dsw-alias-border-l2); }
.rt-err { color: var(--dsw-alias-state-error-primary); font-size: 13px; margin-top: 10px; }
.rt-log { margin: 0; padding: 12px; border-radius: 10px; background: var(--dsw-alias-bg-layer-2);
  border: 1px solid var(--dsw-alias-border-l1); font-size: 12px; line-height: 1.6;
  max-height: 260px; overflow: auto; white-space: pre-wrap; word-break: break-all; }
.rt-h { display: flex; justify-content: space-between; align-items: baseline; margin: 0 0 8px; }
.rt-h2 { font-size: 13.5px; font-weight: 600; margin: 0; }
.rt-note { font-size: 12px; color: var(--dsw-alias-label-secondary); margin: 10px 0 0; }
`

    function useService() {
      const [state, setState] = React.useState({ loading: true, data: null, error: '' })
      const [log, setLog] = React.useState('')
      const [pending, setPending] = React.useState('')

      const refresh = React.useCallback(async () => {
        try {
          const data = await getJSON('/status')
          setState({ loading: false, data, error: '' })
          const { text } = await getJSON('/logs?lines=40')
          setLog(text)
        } catch (error) {
          setState({ loading: false, data: null, error: String(error.message || error) })
        }
      }, [])

      React.useEffect(() => {
        let live = true
        const tick = () => { if (live) refresh() }
        tick()
        const timer = setInterval(tick, 5000)
        return () => { live = false; clearInterval(timer) }
      }, [refresh])

      const act = React.useCallback(async (action) => {
        setPending(action)
        try {
          await getJSON('/' + action, { method: 'POST' })
          await refresh()
        } catch (error) {
          setState((s) => ({ ...s, error: String(error.message || error) }))
        } finally {
          setPending('')
        }
      }, [refresh])

      const bind = React.useCallback(async (sessionId, action = 'bind') => {
        setPending(action)
        try {
          const init = { method: 'POST' }
          if (action === 'bind') {
            init.headers = { 'content-type': 'application/json' }
            init.body = JSON.stringify({ sessionId })
          }
          await getJSON('/' + action, init)
          await refresh()
        } catch (error) {
          setState((s) => ({ ...s, error: String(error.message || error) }))
        } finally {
          setPending('')
        }
      }, [refresh])

      return { state, log, pending, act, bind, refresh }
    }

    function RoundPanel() {
      const { state, log, pending, act, bind, refresh } = useService()
      const [targetSession, setTargetSession] = React.useState('')
      const data = state.data
      const up = !!(data && data.up)
      const busyPort = !!(data && !data.up && data.busy)
      const sessions = (data && Array.isArray(data.sessions)) ? data.sessions : []

      React.useEffect(() => {
        if (targetSession && sessions.some((s) => s.sessionId === targetSession)) return
        const current = data && data.binding && sessions.find((s) => s.sessionId === data.binding.sessionId)
        setTargetSession((current || sessions[0] || {}).sessionId || '')
      }, [data && data.binding && data.binding.sessionId, sessions.map((s) => s.sessionId).join('|')])

      const stateText = state.loading ? '读取中…'
        : up ? '运行中'
          : busyPort ? `端口 ${data.port} 被别的进程占着` : '未运行'

      const meta = up
        ? [
          `版本 ${data.version || '?'} · 运行 ${fmtUptime(data.uptimeSec)} · 房间 ${data.rooms ?? '?'} 个`,
          data.pid ? `pid ${data.pid} · Home ${data.home}` : `Home ${data.home}（pid 未知，不是本插件起的）`,
        ]
        : [`地址 ${data ? `${data.host}:${data.port}` : '127.0.0.1:8791'} · Home ${data ? data.home : '~/.roundtable'}`]

      return h('div', { className: 'rt-main' },
        h('style', null, CSS),
        h('h1', { className: 'rt-title' }, '圆桌'),
        h('p', { className: 'rt-sub' }, '本机 Hub 的启停与状态。DSH / hermes / WorkBuddy 共用这一个服务，停之前想清楚别人在不在用。'),

        h('div', { className: 'rt-card' },
          h('div', { className: 'rt-row' },
            h('span', { className: 'rt-dot' + (up ? ' on' : '') }),
            h('span', { className: 'rt-state' }, stateText),
          ),
          h('div', { className: 'rt-meta' }, meta.map((line, i) => h('div', { key: i }, line))),
          data && data.up ? h('div', { className: 'rt-meta' }, data.summary.split('\n').slice(1, 2).join('')) : null,
          h('div', { className: 'rt-actions' },
            h('button', { className: 'rt-btn primary', disabled: !!pending || up, onClick: () => act('start') }, pending === 'start' ? '启动中…' : '启动'),
            h('button', { className: 'rt-btn', disabled: !!pending || !up, onClick: () => act('stop') }, pending === 'stop' ? '停止中…' : '停止'),
            h('button', { className: 'rt-btn', disabled: !!pending, onClick: () => act('restart') }, pending === 'restart' ? '重启中…' : '重启'),
            h('button', { className: 'rt-btn', disabled: !!pending, onClick: () => refresh() }, '刷新'),
            up && data && (data.consoleOpenUrl || data.consoleUrl)
              ? h('a', {
                className: 'rt-btn link',
                href: data.consoleOpenUrl || data.consoleUrl,
                target: '_blank',
                rel: 'noreferrer',
                title: '在本机浏览器里打开圆桌控制台',
              }, '打开圆桌')
              : h('button', { className: 'rt-btn', disabled: true, title: 'Hub 没在跑，先启动' }, '打开圆桌'),
          ),
          state.error ? h('div', { className: 'rt-err' }, state.error) : null,
        ),

        h('div', { className: 'rt-card' },
          h('h2', { className: 'rt-h2' }, '会话绑定'),
          h('div', { className: 'rt-meta' },
            h('div', null, `agent：${data ? data.agentId : 'dsh:whale'} · inbox：${data ? data.consumerId : '未读取'}`),
            h('div', null, data && data.binding
              ? `当前：${data.binding.sessionId}${data.binding.live ? '（存活）' : '（已失效）'}`
              : '当前未绑定；房间消息只会在本轮已有 turn 中被拉取，不会主动唤醒。'),
            h('div', null, data && data.lastWakeAt
              ? `最近唤醒：${new Date(data.lastWakeAt).toLocaleTimeString()}`
              : '最近唤醒：无'),
            data && data.lastWakeError ? h('div', { className: 'rt-err' }, data.lastWakeError) : null,
          ),
          h('div', { className: 'rt-actions' },
            h('select', {
              value: targetSession,
              disabled: !sessions.length || !!pending,
              onChange: (e) => setTargetSession(e.target.value),
              style: { minWidth: '260px', padding: '6px 8px', borderRadius: '8px' },
            }, sessions.length
              ? sessions.map((s) => h('option', { key: s.sessionId, value: s.sessionId },
                `${s.title || '(未命名会话)'} · ${s.sessionId}`))
              : h('option', { value: '' }, '没有存活的 DSH 会话')),
            h('button', {
              className: 'rt-btn primary',
              disabled: !!pending || !targetSession,
              onClick: () => bind(targetSession, 'bind'),
            }, pending === 'bind' ? '绑定中…' : '绑定并启用主动唤醒'),
            h('button', {
              className: 'rt-btn',
              disabled: !!pending || !(data && data.binding),
              onClick: () => bind('', 'unbind'),
            }, pending === 'unbind' ? '解绑中…' : '解绑'),
          ),
        ),

        h('div', { className: 'rt-card' },
          h('div', { className: 'rt-h' },
            h('h2', { className: 'rt-h2' }, '日志（最近 40 行）'),
            whenUpConsole(up, data),
          ),
          h('pre', { className: 'rt-log' }, log || '(日志为空)'),
          h('p', { className: 'rt-note' }, '控制台要带 token：打开 ' + (data ? data.consoleUrl : 'http://127.0.0.1:8791/') +
            '?token=<token> ，token 在 ' + (data ? data.tokenFile : '~/.roundtable/token.txt') + '（0600）。'),
        ),
      )
    }

    function whenUpConsole(up, data) {
      if (!up || !data) return null
      return h('a', { href: data.consoleOpenUrl || data.consoleUrl, target: '_blank', rel: 'noreferrer', style: { fontSize: '12px', color: 'var(--dsw-alias-brand-primary)' } }, '打开控制台')
    }

    /* ---------------- 入口 ---------------- */

    return {
      inject: ['slots'],
      apply(ctx) {
        const slot = (target, options, Component) => {
          try {
            ctx.slots.inject(target, () => ctx.slots.register(options, Component))
          } catch (error) {
            try { console.warn(`[dsh-roundtable] 挂 ${target} 失败:`, error) } catch {}
          }
        }

        // 侧栏那一列：排在一键夸夸（60）后面、更多之前
        slot('sidebar.panellist', { name: 'sidebar.panellist', id: SECTION_ID, order: 61, label: '圆桌' }, (props) =>
          h(Glyph, props))
        slot('main', { name: 'main', key: SECTION_ID, label: '圆桌' }, () =>
          h(RoundPanel))

        // 设置页里也放一份，和别的插件一致
        slot('settings.section', { name: 'settings.section', id: SECTION_ID, order: 63, label: '圆桌' }, () =>
          h(RoundPanel))
      },
    }
  },
})
