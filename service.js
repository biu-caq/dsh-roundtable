// 圆桌 Hub 的服务管理核心：启动 / 探测 / 停止 / 日志。
//
// 只调用原项目的 hub.js（把它当黑盒子进程），不改它一行。
// 目录约定沿用 start.sh / stop.sh：<home>/token.txt、<home>/hub.pid、<home>/hub.log，
// 所以本模块起的 Hub，你原来的 ./stop.sh 一样能停；反过来也一样。

import { spawn, spawnSync } from 'node:child_process'
import net from 'node:net'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'

const MIN_NODE = [22, 5] // hub.js 用 node:sqlite，要 >= 22.5

/** 默认配置。环境变量优先，便于 launcher / CLI / DSH 插件三方共用同一套参数。 */
export function configFromEnv(overrides = {}) {
  const home = overrides.home || process.env.ROUNDTABLE_HOME || path.join(os.homedir(), '.roundtable')
  const raw = {
    serviceDir: process.env.ROUNDTABLE_SERVICE_DIR || '',
    home,
    host: process.env.ROUNDTABLE_HOST || '127.0.0.1',
    port: Number(process.env.ROUNDTABLE_PORT || 8791),
    nodeBin: process.env.ROUNDTABLE_NODE || '',
    tokenFile: overrides.tokenFile || process.env.RT_TOKEN_FILE || path.join(home, 'token.txt'),
    startTimeoutMs: 15000,
    stopTimeoutMs: 8000,
  }
  return { ...raw, ...overrides }
}

/** hub.js 必须在 serviceDir 里，缺了就直接报清楚，别去全盘找。 */
export function requireHub(config) {
  if (!config.serviceDir) throw new Error('未配置 ROUNDTABLE_SERVICE_DIR（圆桌 roundtable 目录）')
  const hubJs = path.join(config.serviceDir, 'hub.js')
  if (!fs.existsSync(hubJs)) throw new Error(`找不到 Hub 脚本：${hubJs}`)
  return hubJs
}

function versionOk(bin) {
  const r = spawnSync(bin, ['-e', 'const [a,b]=process.versions.node.split(".").map(Number);process.exit(a>22||(a===22&&b>=5)?0:1)'], { timeout: 5000 })
  if (r.status !== 0) return false
  const v = spawnSync(bin, ['--version'], { timeout: 5000, encoding: 'utf8' })
  return v.status === 0
}

/** 找一个达标（>= 22.5）的 node：显式配置 → 当前进程 → PATH → ~/.local/bin。 */
export function resolveNode(config = {}) {
  const tried = []
  const candidates = [
    config.nodeBin,
    process.execPath,
    ...(process.env.PATH || '').split(path.delimiter).map((d) => (d ? path.join(d, 'node') : '')),
    path.join(os.homedir(), '.local', 'bin', 'node'),
  ].filter(Boolean)
  for (const bin of candidates) {
    if (tried.includes(bin)) continue
    tried.push(bin)
    if (!fs.existsSync(bin)) continue
    if (versionOk(bin)) return bin
  }
  throw new Error(`找不到 Node >= ${MIN_NODE.join('.')}；试过：${tried.join(', ')}`)
}

export function readToken(config) {
  try {
    return fs.readFileSync(config.tokenFile, 'utf8').trim()
  } catch {
    return ''
  }
}

export function readPid(config) {
  try {
    return Number(fs.readFileSync(path.join(config.home, 'hub.pid'), 'utf8').trim()) || 0
  } catch {
    return 0
  }
}

function alive(pid) {
  if (!pid) return false
  try {
    process.kill(pid, 0)
    return true
  } catch {
    return false
  }
}

function processCommand(pid) {
  if (!pid) return ''
  try {
    const r = spawnSync('ps', ['-p', String(pid), '-o', 'command='], {
      encoding: 'utf8',
      timeout: 3000,
    })
    return r.status === 0 ? String(r.stdout || '').trim() : ''
  } catch {
    return ''
  }
}

function isHubProcess(pid, hubJs, port) {
  try {
    const r = spawnSync('lsof', ['-nP', '-a', '-p', String(pid), `-iTCP:${port}`, '-sTCP:LISTEN'], {
      encoding: 'utf8',
      timeout: 3000,
    })
    if (r.status === 0 && String(r.stdout || '').includes(`:${port}`)) return true
  } catch {}
  const command = processCommand(pid)
  return command.includes(hubJs) || /(?:^|\/)hub\.js(?:\s|$)/.test(command)
}

async function acquireStartLock(config) {
  const lockFile = path.join(config.home, 'hub.start.lock')
  const deadline = Date.now() + 15000
  fs.mkdirSync(config.home, { recursive: true })
  while (Date.now() < deadline) {
    try {
      const fd = fs.openSync(lockFile, 'wx', 0o600)
      fs.writeFileSync(fd, String(process.pid))
      fs.closeSync(fd)
      return () => {
        try { fs.rmSync(lockFile, { force: true }) } catch {}
      }
    } catch (error) {
      if (error.code !== 'EEXIST') throw error
      try {
        const age = Date.now() - fs.statSync(lockFile).mtimeMs
        if (age > 30000) fs.rmSync(lockFile, { force: true })
      } catch {}
      await new Promise((r) => setTimeout(r, 150))
    }
  }
  throw new Error(`等待 Hub 启动锁超时：${lockFile}`)
}

function portOpen(config, timeoutMs = 700) {
  return new Promise((resolve) => {
    const sock = net.connect({ host: config.host, port: config.port })
    const timer = setTimeout(() => {
      sock.destroy()
      resolve(false)
    }, timeoutMs)
    sock.once('connect', () => {
      clearTimeout(timer)
      sock.destroy()
      resolve(true)
    })
    sock.once('error', () => {
      clearTimeout(timer)
      resolve(false)
    })
  })
}

/** 请求 /v1/info。up=false 时顺带说清是「没人监听」还是「有别的进程占着端口」。 */
export async function status(config) {
  const token = readToken(config)
  const pid = readPid(config)
  try {
    const res = await fetch(`http://${config.host}:${config.port}/v1/info`, {
      headers: token ? { authorization: `Bearer ${token}` } : {},
      signal: AbortSignal.timeout(2500),
    })
    if (res.status === 401) {
      return { up: true, authOk: false, host: config.host, port: config.port, pid, tokenFile: config.tokenFile }
    }
    const body = await res.json()
    return { up: body?.name === 'roundtable-hub', authOk: true, info: body, host: config.host, port: config.port, pid, tokenFile: config.tokenFile }
  } catch {
    const busy = await portOpen(config)
    return { up: false, authOk: false, busy, host: config.host, port: config.port, pid, tokenFile: config.tokenFile }
  }
}

function tail(file, lines = 20) {
  try {
    const text = fs.readFileSync(file, 'utf8').trimEnd().split('\n')
    return text.slice(-lines).join('\n')
  } catch {
    return ''
  }
}

/** 起 Hub。已在跑就直接返回（共享服务，不抢）。 */
export async function start(config) {
  const before = await status(config)
  if (before.up && before.authOk !== false) return { started: false, already: true, status: before }
  if (before.up && before.authOk === false) {
    throw new Error(`端口 ${config.port} 上已有 Hub，但当前 token 无法认证；先确认 HOME/token 是否指向同一个部署`)
  }
  if (before.busy) throw new Error(`端口 ${config.port} 被别的进程占着，不是圆桌 Hub；先腾出端口`)

  const hubJs = requireHub(config)
  const nodeBin = resolveNode(config)
  fs.mkdirSync(config.home, { recursive: true })
  const releaseLock = await acquireStartLock(config)
  try {
    // Another harness may have won the lock while this caller was waiting.
    const afterLock = await status(config)
    if (afterLock.up && afterLock.authOk !== false) return { started: false, already: true, status: afterLock }
    if (afterLock.up && afterLock.authOk === false) {
      throw new Error(`端口 ${config.port} 上已有 Hub，但当前 token 无法认证`)
    }
    if (afterLock.busy) throw new Error(`端口 ${config.port} 被别的进程占着，不是圆桌 Hub；先腾出端口`)

    const logFile = path.join(config.home, 'hub.log')
    const fd = fs.openSync(logFile, 'a')
    const child = spawn(nodeBin, [hubJs, '--port', String(config.port), '--home', config.home, '--host', config.host], {
      detached: true,
      stdio: ['ignore', fd, fd],
      env: { ...process.env, ROUNDTABLE_HOME: config.home },
    })
    child.unref()
    fs.closeSync(fd)

    const deadline = Date.now() + config.startTimeoutMs
    while (Date.now() < deadline) {
      const st = await status(config)
      if (st.up) {
        const pidFile = path.join(config.home, 'hub.pid')
        fs.writeFileSync(pidFile, String(child.pid), { mode: 0o600 })
        return { started: true, pid: child.pid, node: nodeBin, logFile, status: st }
      }
      if (!alive(child.pid)) break
      await new Promise((r) => setTimeout(r, 250))
    }
    throw new Error(`Hub 没起来（pid ${child.pid}，${config.port}）。日志尾部：\n${tail(logFile) || '(空)'}`)
  } finally {
    releaseLock()
  }
}

/** 停 Hub：SIGTERM 优雅退，超时再 KILL（和 stop.sh 一个脾气）。只停认得出的那个 Hub。 */
export async function stop(config) {
  const before = await status(config)
  const pidFile = path.join(config.home, 'hub.pid')
  const pid = readPid(config)

  if (!before.up) {
    if (fs.existsSync(pidFile) && !alive(pid)) fs.rmSync(pidFile, { force: true })
    return { stopped: false, already: true }
  }
  if (!pid || !alive(pid)) {
    return { stopped: false, unknownOwner: true, hint: `Hub 在跑但没找到可用的 pid 文件（${pidFile}）；用原项目 ./stop.sh 或手工处理` }
  }
  const hubJs = path.join(config.serviceDir || '', 'hub.js')
  if (!isHubProcess(pid, hubJs, config.port)) {
    return {
      stopped: false, unknownOwner: true,
      hint: `pid ${pid} 不是可确认的圆桌 Hub（命令：${processCommand(pid) || '未知'}）；拒绝发送信号`,
    }
  }

  try {
    process.kill(pid, 'SIGTERM')
  } catch {}

  const deadline = Date.now() + config.stopTimeoutMs
  while (Date.now() < deadline) {
    if (!alive(pid)) break
    await new Promise((r) => setTimeout(r, 250))
  }
  let forced = false
  if (alive(pid)) {
    try {
      process.kill(pid, 'SIGKILL')
      forced = true
    } catch {}
  }
  try {
    fs.rmSync(pidFile, { force: true })
  } catch {}
  return { stopped: true, pid, forced }
}

export async function restart(config) {
  const s = await stop(config)
  if (s.unknownOwner) throw new Error(s.hint || 'Hub 正在运行，但无法确认它的 PID；拒绝重启')
  const b = await start(config)
  return { stop: s, start: b }
}

export function logs(config, lines = 40) {
  return tail(path.join(config.home, 'hub.log'), lines)
}

/** launcher 用：确保 Hub 在跑；在跑就什么都不做。 */
export async function ensure(config) {
  const st = await status(config)
  if (st.up && st.authOk !== false) return { started: false, already: true }
  if (st.up && st.authOk === false) {
    throw new Error(`端口 ${config.port} 上已有 Hub，但当前 token 无法认证`)
  }
  return start(config)
}
