#!/usr/bin/env node
// MCP 启动壳：DSH / hermes 的 MCP 配置把 command 指到这里。
//
// 干两件事：
// 1. 连之前先确认 Hub 在跑，没跑就拉起来（所以任何 harness 一连上就有服务，不用手点 start.sh）；
// 2. 把 stdio 原样让给原项目的 mcp-server.js —— stdout 只走 JSON-RPC，不掺一个字。
//
// 诊断信息一律走 stderr，不污染协议流。

import { spawn } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'
import { configFromEnv, ensure, requireHub, resolveNode } from './service.js'

const log = (msg) => process.stderr.write(`[roundtable-launcher] ${msg}\n`)

const config = configFromEnv()

async function main() {
  let nodeBin = process.execPath
  try {
    requireHub(config)
    nodeBin = resolveNode(config)
  } catch (error) {
    log(String(error.message || error))
    process.exit(1)
  }

  try {
    const r = await ensure(config)
    log(r.started ? `Hub 已启动 (pid ${r.pid ?? '?'})` : 'Hub 已在运行，复用')
  } catch (error) {
    // 起不来也让 mcp-server 起来：工具都在，调用时会明确报连接错误，比整个会话没工具好排查
    log(`Hub 未能启动，继续挂上适配器：${String(error.message || error)}`)
  }

  const server = path.join(config.serviceDir, 'mcp-server.js')
  if (!fs.existsSync(server)) {
    log(`找不到适配器：${server}`)
    process.exit(1)
  }

  const child = spawn(nodeBin, [server], { stdio: ['pipe', 'inherit', 'inherit'], env: process.env })
  process.stdin.pipe(child.stdin)
  process.stdin.on('end', () => {
    try {
      child.stdin.end()
    } catch {}
  })

  child.on('exit', (code, signal) => {
    if (signal) log(`适配器被 ${signal} 结束`)
    process.exit(code ?? 0)
  })
  child.on('error', (error) => {
    log(`适配器启动失败：${String(error.message || error)}`)
    process.exit(1)
  })

  for (const sig of ['SIGTERM', 'SIGINT', 'SIGHUP']) {
    process.on(sig, () => {
      try {
        child.kill(sig)
      } catch {}
      setTimeout(() => process.exit(0), 500).unref()
    })
  }
}

main()
