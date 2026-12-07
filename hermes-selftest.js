#!/usr/bin/env node
// 用真实 Hub + 假 Hermes api_server 验证 hermes-runner 的投递、提交和 ack。
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import net from 'node:net'
import http from 'node:http'
import crypto from 'node:crypto'
import { spawn } from 'node:child_process'
import { configFromEnv, start, stop } from './service.js'

const serviceDir = process.argv[2] || process.env.ROUNDTABLE_SERVICE_DIR || ''
const home = fs.mkdtempSync(path.join(os.tmpdir(), 'rt-hermes-test-'))
const freePort = () => new Promise((resolve, reject) => {
  const probe = net.createServer()
  probe.once('error', reject)
  probe.listen(0, '127.0.0.1', () => {
    const p = probe.address().port
    probe.close(() => resolve(p))
  })
})
const hubPort = await freePort()
const hermesPort = await freePort()
const config = configFromEnv({ serviceDir, home, port: hubPort })
const results = []
const check = (label, ok, extra = '') => {
  results.push(ok)
  console.log(`  ${ok ? '✅' : '❌'} ${label}${extra ? ' — ' + extra : ''}`)
}
const agentId = 'hermes:test'
const consumerId = 'hermes:test:hermes'
const sessionId = 'hermes-session-test'
const apiKey = 'hermes-test-key-1234567890'
const token = () => fs.readFileSync(path.join(home, 'token.txt'), 'utf8').trim()
const agentToken = () => crypto.createHmac('sha256', token()).update('agent:' + agentId).digest('hex').slice(0, 32)

let received = null
let hubPid = 0
const fakeHermes = http.createServer(async (req, res) => {
  let body = ''
  for await (const chunk of req) body += chunk
  if (req.method !== 'POST' || req.url !== `/api/sessions/${sessionId}/chat`) {
    res.writeHead(404).end()
    return
  }
  if (req.headers.authorization !== `Bearer ${apiKey}`) {
    res.writeHead(401, { 'content-type': 'application/json' }).end('{"error":"unauthorized"}')
    return
  }
  received = JSON.parse(body || '{}')
  res.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify({
    object: 'hermes.session.chat.completion', status: 'completed',
    session_id: sessionId, message: { role: 'assistant', content: 'ok' },
  }))
})
await new Promise((resolve) => fakeHermes.listen(hermesPort, '127.0.0.1', resolve))

async function api(method, p, body) {
  const res = await fetch(`http://127.0.0.1:${hubPort}${p}`, {
    method,
    headers: {
      authorization: `Bearer ${token()}`,
      'x-rt-agent-token': agentToken(),
      'x-rt-consumer': consumerId,
      'content-type': 'application/json',
    },
    body: body ? JSON.stringify(body) : undefined,
  })
  return { status: res.status, data: await res.json().catch(() => null) }
}

try {
  const started = await start(config)
  hubPid = started.pid || 0
  const room = await api('POST', '/v1/rooms', { name: 'hermes-room-' + Date.now() })
  const rid = room.data.room_id
  await api('POST', `/v1/rooms/${rid}/join`, {
    agent_id: agentId, display_name: 'Hermes Test', platform: 'hermes', kind: 'agent',
    consumer_id: consumerId, session_id: sessionId, capability: 'wake',
  })
  await api('POST', `/v1/rooms/${rid}/join`, {
    agent_id: 'human:test', display_name: 'Test Host', kind: 'human',
  })
  await api('POST', `/v1/rooms/${rid}/messages`, {
    from: 'human:test', to: agentId, text: 'Hermes 主动唤醒测试',
  })

  const runner = spawn(process.execPath, [path.join(import.meta.dirname, 'hermes-runner.js'), '--once'], {
    env: {
      ...process.env,
      ROUNDTABLE_HOME: home,
      RT_TOKEN_FILE: path.join(home, 'token.txt'),
      RT_HUB: `http://127.0.0.1:${hubPort}`,
      RT_AGENT_ID: agentId,
      RT_CONSUMER_ID: consumerId,
      RT_HERMES_SESSION_ID: sessionId,
      HERMES_API_URL: `http://127.0.0.1:${hermesPort}`,
      API_SERVER_KEY: apiKey,
    },
    stdio: ['ignore', 'ignore', 'pipe'],
  })
  let stderr = ''
  runner.stderr.on('data', (d) => { stderr += d })
  const code = await new Promise((resolve) => runner.on('exit', resolve))
  check('Hermes runner 正常退出', code === 0, stderr.trim())
  check('Hermes session 收到宿主消息', !!received && received.message.includes('Hermes 主动唤醒测试'))

  const consumers = await api('GET', `/v1/rooms/${rid}/consumers`)
  const c = (consumers.data || []).find((x) => x.consumer_id === consumerId)
  check('Hermes 接受后 ack 推进 inbox', !!c && c.cursor_seq === c.claim_seq && !c.lease_expires_at)
} finally {
  await new Promise((resolve) => fakeHermes.close(resolve))
  try { await stop(config) } catch {
    if (hubPid) {
      try { process.kill(hubPid, 'SIGTERM') } catch {}
    }
  }
  fs.rmSync(home, { recursive: true, force: true })
}

const pass = results.filter(Boolean).length
console.log(`\n===== Hermes 唤醒自测 ${pass}/${results.length} 通过 =====`)
process.exitCode = pass === results.length ? 0 : 1
