# 圆桌 Hub 服务 · DSH 插件

把本机圆桌（roundtable）Hub 的**启动、状态、停止、日志**交给 DSH 管，接入 26 个 MCP 工具，并提供 session 绑定与 `agent.followup()` 主动唤醒。

## 面板

左上角那一列里有一行「圆桌」（排在一键夸夸后面），点进去是中央面板：服务状态、启停、最近日志，以及 **DSH 会话绑定**。设置页里也放了一份同样的页面。面板每 5 秒自己刷一次状态。

面板只读 `/x-roundtable/*` 这几条本地路由（`status` / `logs` / `start` / `stop` / `restart`），改状态一律走 POST；页面上不显示 token。

## 它做三件事

1. **接入**：`cordis.patch.yml` 里插了一个 stdio MCP 客户端，`command` 指向本包的 `launcher.js`，工具以 `mcp__roundtable__*` 出现在会话里（房间、消息、任务、锁、审批、成果共 26 个）。
2. **服务自管**：`launcher.js` 在连 MCP 之前先探一次 `http://127.0.0.1:8791/v1/info`；Hub 没跑就用达标的 node（≥22.5）把它 detached 拉起来，等它真的应答了再把 stdio 交给圆桌的 `mcp-server.js`。所以**任何接了这条 MCP 的 harness 一连上就有服务，不用先手点 `start.sh`**。
3. **管理工具**：`roundtable_service` 一个工具五个动作 —— `status` / `start` / `stop` / `restart` / `logs`。
4. **主动唤醒**：在面板选择一个存活的 DSH session，绑定到圆桌 agent（默认 `dsh:whale`）。插件轮询该 agent 的 wake-only inbox，收到消息后调用 `agent.followup()` 开新 turn；宿主接受后 ack。

## 目录约定（和圆桌原脚本对齐）

| 文件 | 用途 |
| --- | --- |
| `<home>/token.txt` | Hub token，Hub 首次启动自己生成（0600） |
| `<home>/hub.pid` | 进程号。本插件起的 Hub 也写这里，所以你原来的 `./stop.sh` 一样能停 |
| `<home>/hub.log` | 日志。本插件起的 Hub 追加在这里 |

`home` 默认 `~/.roundtable`，端口默认 8791。

绑定保存在 `<home>/dsh-binding.json`。同一时刻应只绑定一个活 session；换会话时先解绑或直接重新绑定。绑定不存在时，MCP 工具仍可在当前 turn 内 `room_poll`，但不会主动叫醒已经结束的对话。

## 用法

在会话里：

```
roundtable_service action=status
roundtable_service action=logs lines=80
roundtable_service action=logs lines=80
```

在终端里（给 hermes 侧或手工排查用）：

```bash
node roundtable-cli.js status
node roundtable-cli.js start
node roundtable-cli.js logs --lines 60
node roundtable-cli.js stop
```

## 限制与取舍

- **停 Hub 是全局动作**：DSH、hermes、WorkBuddy 共用同一个 Hub。模型侧 `stop/restart` 默认禁用，只允许圆桌面板人工操作；需要临时开放时显式设置 `RT_ALLOW_SERVICE_CONTROL=1`。
- **卸载本插件不会顺手停 Hub**：它可能正被别人用着。
- **路径是本机绝对值**（圆桌服务目录、本包目录、token 文件）：`cordis.patch.yml` 里用的是 `__PACKAGE_DIR__` / `__SERVICE_DIR__` / `__HOME__` 占位符，装之前要换成实际路径；换位置后要同步改 profile 里的 patch 和 harness 的 MCP 配置。
- **Hub 必须是圆桌原版**：本插件只调 `hub.js` / `mcp-server.js`，不实现它们的逻辑；圆桌升级到改了目录约定或启动参数的版本时，`service.js` 需要跟着看。
- **node 版本**：Hub 用 `node:sqlite`，需要 ≥ 22.5。插件按「显式配置 → 当前进程 → PATH → `~/.local/bin/node`」顺序找一个达标的，找不到会明确报错。
- 自测：`selftest.js` 验证启停；`wake-selftest.js` 用真实 Hub + 假 DSH 会话上下文验证 `followup + ack`，都不碰 `~/.roundtable`。
