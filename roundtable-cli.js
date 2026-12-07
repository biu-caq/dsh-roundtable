#!/usr/bin/env node
// 命令行管理 Hub（给 hermes 侧、或你想在终端里手动管的时候用）。
//
//   node roundtable-cli.js status
//   node roundtable-cli.js start | stop | restart
//   node roundtable-cli.js logs --lines 60
//
// 参数：--service-dir <圆桌目录>  --home <数据目录>  --port <端口>

import { configFromEnv, logs, restart, start, status, stop } from './service.js'

function parseArgs(argv) {
  const out = { _: [] }
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i]
    if (a === '--service-dir') out.serviceDir = argv[++i]
    else if (a === '--home') out.home = argv[++i]
    else if (a === '--port') out.port = Number(argv[++i])
    else if (a === '--lines') out.lines = Number(argv[++i])
    else if (a.startsWith('-')) throw new Error(`未知参数：${a}`)
    else out._.push(a)
  }
  return out
}

const args = parseArgs(process.argv.slice(2))
const action = args._[0] || 'status'
const config = configFromEnv({
  ...(args.serviceDir ? { serviceDir: args.serviceDir } : {}),
  ...(args.home ? { home: args.home } : {}),
  ...(args.port ? { port: args.port } : {}),
})

try {
  if (action === 'status') {
    const st = await status(config)
    if (st.up) {
      const info = st.info || {}
      console.log(`up   ${st.host}:${st.port} v${info.version} uptime=${info.uptime_sec}s rooms=${info.rooms} pid=${st.pid || '?'}`)
      console.log(`     home=${config.home}`)
      console.log(`     console=http://${st.host}:${st.port}/?token=<${st.tokenFile}>`)
    } else if (st.busy) {
      console.log(`down (端口 ${st.port} 被别的进程占着)`)
      process.exitCode = 2
    } else {
      console.log(`down ${st.host}:${st.port}`)
      process.exitCode = 1
    }
  } else if (action === 'start') {
    const r = await start(config)
    console.log(r.started ? `started pid=${r.pid} node=${r.node}` : 'already running')
  } else if (action === 'stop') {
    const r = await stop(config)
    if (r.unknownOwner) console.log(r.hint)
    else console.log(r.stopped ? `stopped pid=${r.pid}${r.forced ? ' (forced)' : ''}` : 'not running')
  } else if (action === 'restart') {
    const r = await restart(config)
    console.log(`restarted：${r.start.started ? `pid=${r.start.pid}` : 'reused'}`)
  } else if (action === 'logs') {
    console.log(logs(config, Math.max(1, Math.min(400, args.lines || 40))) || '(空)')
  } else {
    console.log('用法: roundtable-cli.js <status|start|stop|restart|logs> [--lines N] [--port N] [--home DIR] [--service-dir DIR]')
    process.exitCode = 64
  }
} catch (error) {
  console.error(String(error.message || error))
  process.exitCode = 1
}
