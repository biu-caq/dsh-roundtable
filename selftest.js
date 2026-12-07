#!/usr/bin/env node
// 在临时 home + 临时端口上把 service.js 走一遍：status → start → status → logs → stop → status。
// 不碰 ~/.roundtable，不影响正在使用的 Hub。
//
//   node selftest.js [服务目录]

import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import net from 'node:net'
import { configFromEnv, logs, start, status, stop } from './service.js'

const serviceDir = process.argv[2] || process.env.ROUNDTABLE_SERVICE_DIR || ''
const home = fs.mkdtempSync(path.join(os.tmpdir(), 'rt-selftest-'))
const port = await new Promise((resolve, reject) => {
  const probe = net.createServer()
  probe.once('error', reject)
  probe.listen(0, '127.0.0.1', () => {
    const p = probe.address().port
    probe.close(() => resolve(p))
  })
})
const config = configFromEnv({ serviceDir, home, port, tokenFile: path.join(home, 'token.txt') })

const results = []
const check = (label, ok, extra = '') => {
  results.push(ok)
  console.log(`  ${ok ? '✅' : '❌'} ${label}${extra ? ' — ' + extra : ''}`)
}

try {
  const s0 = await status(config)
  check('初始未运行', s0.up === false && s0.busy === false)

  const r1 = await start(config)
  check('start 拉起 Hub', r1.started === true && typeof r1.pid === 'number', `pid=${r1.pid ?? '-'}`)

  const s1 = await status(config)
  check('status 读到 roundtable-hub', s1.up === true && s1.info?.name === 'roundtable-hub', `v${s1.info?.version ?? '?'}`)
  check('pid 文件与进程一致', s1.pid === r1.pid, `文件=${s1.pid}`)
  check('token 文件已生成', fs.existsSync(config.tokenFile))

  const r2 = await start(config)
  check('重复 start 不抢服务', r2.started === false && r2.already === true)

  const roomOk = await (async () => {
    try {
      const token = fs.readFileSync(config.tokenFile, 'utf8').trim()
      const res = await fetch(`http://${config.host}:${config.port}/v1/rooms`, { headers: { authorization: `Bearer ${token}` } })
      return res.ok
    } catch {
      return false
    }
  })()
  check('带 token 能读房间列表', roomOk)

  check('logs 能读到启动行', /listening/.test(logs(config, 50)))

  const r3 = await stop(config)
  check('stop 停掉 Hub', r3.stopped === true, `forced=${r3.forced}`)

  const s2 = await status(config)
  check('停止后探测为 down', s2.up === false)
  check('pid 文件已清理', !fs.existsSync(path.join(config.home, 'hub.pid')))
} catch (error) {
  console.log(`  ❌ 抛错：${String(error.message || error)}`)
  results.push(false)
} finally {
  try {
    await stop(config)
  } catch {}
  fs.rmSync(home, { recursive: true, force: true })
}

const passed = results.filter(Boolean).length
console.log(`\n===== 自测 ${passed}/${results.length} 通过 =====`)
process.exitCode = passed === results.length ? 0 : 1
