#!/usr/bin/env node
// 真实 Hub + 假 DSH 会话上下文：验证“绑定 session → 领取定向消息 → agent.followup → ack”。
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import crypto from 'node:crypto'
import net from 'node:net'
import { apply } from './index.js'
import { configFromEnv, start, stop } from './service.js'

const serviceDir = process.argv[2] || process.env.ROUNDTABLE_SERVICE_DIR || ''
const home = fs.mkdtempSync(path.join(os.tmpdir(), 'rt-wake-test-'))
const port = await new Promise((resolve, reject) => {
  const probe = net.createServer()
  probe.once('error', reject)
  probe.listen(0, '127.0.0.1', () => {
    const p = probe.address().port
    probe.close(() => resolve(p))
  })
})
const config = configFromEnv({
  serviceDir,
  home,
  port,
  agentId: 'dsh:test',
  consumerId: 'dsh:test:dsh',
  wakeEnabled: true,
  wakePollMs: 500,
  deliveryLeaseMs: 5000,
})

const results = []
const check = (label, ok, extra = '') => {
  results.push(ok)
  console.log(`  ${ok ? '✅' : '❌'} ${label}${extra ? ' — ' + extra : ''}`)
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))
const token = () => fs.readFileSync(path.join(home, 'token.txt'), 'utf8').trim()
const agentToken = () => crypto.createHmac('sha256', token()).update('agent:' + config.agentId).digest('hex').slice(0, 32)

async function api(method, p, body) {
  const res = await fetch(`http://${config.host}:${config.port}${p}`, {
    method,
    headers: {
      authorization: `Bearer ${token()}`,
      'x-rt-agent-token': agentToken(),
      'x-rt-consumer': config.consumerId,
      'content-type': 'application/json',
    },
    body: body ? JSON.stringify(body) : undefined,
  })
  return { status: res.status, data: await res.json().catch(() => null) }
}

let cleanupWake = () => {}
let cleanupRoute = () => {}

try {
  const started = await start(config)
  check('临时 Hub 启动', started.started || started.already, `pid=${started.pid ?? 'reuse'}`)

  const sessionId = 'session-wake-test'
  const followups = []
  const fakeAgent = {
    id: sessionId,
    session: { id: sessionId },
    async followup(message) { followups.push(message) },
  }
  fs.writeFileSync(path.join(home, 'dsh-binding.json'), JSON.stringify({ sessionId, boundAt: Date.now() }))

  const fakeCtx = {
    logger: { info() {}, warn(...args) { console.log('  [wake warn]', ...args) } },
    tools: { register() {} },
    agents: {
      list() { return [fakeAgent] },
      get(id) { return id === sessionId || id === sessionId.replace(/^session-/, '') ? fakeAgent : undefined },
    },
    sessions: {
      list() { return [fakeAgent.session] },
      get(id) { return id === sessionId ? fakeAgent.session : undefined },
      async flush() {},
    },
    sessionTitle: { get() { return { title: 'Wake Test' } } },
    effect(fn) { return fn() },
    inject(names, cb) {
      if (names.includes('agents') && names.includes('sessions')) cleanupWake = cb(fakeCtx) || (() => {})
      if (names.includes('webServer')) {
        const fakeWeb = { register() { return () => {} } }
        cleanupRoute = cb({ ...fakeCtx, webServer: fakeWeb }) || (() => {})
      }
    },
  }

  apply(fakeCtx, {
    serviceDir: config.serviceDir,
    home: config.home,
    port: config.port,
    agentId: config.agentId,
    consumerId: config.consumerId,
    wakeEnabled: true,
    wakePollMs: 500,
    deliveryLeaseMs: 5000,
    autoStart: false,
  })
  await sleep(100)

  const room = await api('POST', '/v1/rooms', { name: 'wake-room-' + Date.now() })
  const rid = room.data.room_id
  const joined = await api('POST', `/v1/rooms/${rid}/join`, {
    agent_id: config.agentId,
    display_name: 'DSH Test',
    platform: 'dsh',
    kind: 'agent',
    consumer_id: config.consumerId,
    capability: 'wake',
  })
  check('测试 agent 入房并注册 inbox', joined.status === 200 && joined.data.consumer_id === config.consumerId)
  await api('POST', `/v1/rooms/${rid}/join`, {
    agent_id: 'human:test', display_name: 'Test Host', kind: 'human',
  })

  const sent1 = await api('POST', `/v1/rooms/${rid}/messages`, {
    from: 'human:test', to: config.agentId, text: '第一条房间消息',
  })
  check('测试消息写入成功', sent1.status === 200, `HTTP ${sent1.status}`)
  await sleep(1200)
  check('宿主主动创建一次 DSH turn', followups.length >= 1)
  check('followup 包含房间消息', followups.some((m) =>
    JSON.stringify(m).includes('第一条房间消息')))

  await api('POST', `/v1/rooms/${rid}/messages`, {
    from: 'human:test', to: config.agentId, text: '第二条房间消息',
  })

  await sleep(1200)
  check('新消息在后续 tick 继续投递', followups.length >= 2, `followups=${followups.length}`)

  const consumers = await api('GET', `/v1/rooms/${rid}/consumers`)
  const c = (consumers.data || []).find((x) => x.consumer_id === config.consumerId)
  check('followup 后 ack 推进 inbox', !!c && c.cursor_seq === c.claim_seq && !c.lease_expires_at)
} finally {
  try { cleanupWake() } catch {}
  try { await cleanupRoute() } catch {}
  try { await stop(config) } catch {}
  fs.rmSync(home, { recursive: true, force: true })
}

const pass = results.filter(Boolean).length
console.log(`\n===== DSH 唤醒自测 ${pass}/${results.length} 通过 =====`)
process.exitCode = pass === results.length ? 0 : 1
