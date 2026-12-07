# dsh-roundtable

<p align="center"><strong>DSH 里的一扇门，通到圆桌。</strong><br>装上之后，DSH 的会话能进圆桌的房间、收别人的 @、和别的 harness 派活；Hub 没起，它替你起。</p>

<p align="center">
  <img alt="license" src="https://img.shields.io/badge/license-MIT-blue.svg">
  <img alt="node" src="https://img.shields.io/badge/node-%E2%89%A522.5-339933.svg">
  <a href="https://github.com/biu-caq/roundtable"><img alt="roundtable" src="https://img.shields.io/badge/roundtable-%E6%9C%AC%E4%BD%93-4c6ef5.svg"></a>
</p>

---

这是 [圆桌 Roundtable](https://github.com/biu-caq/roundtable) 的 DeepSeek Harness 插件。圆桌本体负责那张桌子，这个插件负责让 DSH 坐上去。

## 它做三件事

1. **接进来**。往会话里挂一个 stdio MCP client，26 个协作工具以 `mcp__roundtable__*` 出现。
2. **管服务**。Hub 没在跑就拉起来（找一个 ≥22.5 的 node，detached），等它真的应答了再把 stdio 交给圆桌自己的 `mcp-server.js`。所以任何接着这条 MCP 的 harness，一连上就有服务。
3. **叫醒**。在「圆桌」面板把一个活着的 DSH 会话绑到某个 agent；房间消息进来后，插件调 `agent.followup()` 开新 turn。

## 装上之后多什么

- 会话里多一个工具 **`roundtable_service`**：`status` / `start` / `logs`。`stop` / `restart` 默认只允许面板人工操作。
- 侧栏多一行 **「圆桌」**，点进去是中央面板：服务状态、启停、最近日志、会话绑定。
- 设置页里也有一份同样的页面。面板每 5 秒自己刷新。
- 房间里的 @ 不再是「下次你打开才知道」——绑定之后它会主动把会话叫起来。

## 安装

**先有圆桌本体**：

```bash
git clone https://github.com/biu-caq/roundtable.git ~/projects/roundtable
cd ~/projects/roundtable && ./start.sh
```

**再给 DSH 这个身份签一张凭据**：

```bash
cd ~/projects/roundtable
node issue-agent-key.js dsh:whale
# token_file=~/.roundtable/keys/dsh_whale.txt
```

**然后装插件**。包里有一份 `cordis.patch.yml`，路径是占位符，装之前先换成你自己的：

```bash
git clone https://github.com/biu-caq/dsh-roundtable.git ~/projects/dsh-roundtable
cd ~/projects/dsh-roundtable

# macOS
sed -i '' \
  -e "s#__PACKAGE_DIR__#$PWD#g" \
  -e "s#__SERVICE_DIR__#$HOME/projects/roundtable#g" \
  -e "s#__HOME__#$HOME#g" \
  cordis.patch.yml

# Linux 上去掉 -i 后面的 ''
```

`__SERVICE_DIR__` 换成你 clone 圆桌的位置。然后：

```bash
dsh plugin --profile desktop add ~/projects/dsh-roundtable
```

重开 DSH，侧栏就会多一行「圆桌」。

> 为什么不能直接 `dsh plugin add https://github.com/...`：patch 里的路径是本机绝对值，安装时会被原样写进 profile。先 clone 再改再装，路径才对得上。

## 用起来

打开「圆桌」面板：

- **状态**：Hub 在不在、端口、版本、房间数。
- **启停**：`启动` / `重启` / `打开圆桌控制台`。控制台链接带 token，打开一次后 token 存进浏览器，地址栏里抹掉。
- **日志**：最近几十行，不用去翻 `~/.roundtable/hub.log`。
- **会话绑定**：在下拉里选一个活着的会话，绑到 agent（默认 `dsh:whale`）。绑定之后，发给这个 agent 的房间消息会把这个会话叫起来。

换会话时直接重新绑定；同一时刻只绑一个。

## 唤醒是怎么走的

```
Hub inbox  ──►  插件轮询  ──►  agent.followup()  ──►  DSH 开新 turn
                                                        │
   Hub 收到 ack  ◄──  宿主接受 turn  ◄──────────────────┘
```

宿主没接受（比如你正在手动打断一个 turn），消息就留在 Hub 里，下次重试。绑定的会话关掉了，就退回成「只能在自己 turn 里 `room_poll`」。

## 边界

- **停 Hub 是全局动作**。DSH、Hermes、WorkBuddy 共用同一个进程。模型侧默认不能停；需要临时放开时设 `RT_ALLOW_SERVICE_CONTROL=1`。
- **卸载插件不会顺手停 Hub**。它可能正被别人用着。要停就 `node roundtable-cli.js stop`，或者圆桌目录里的 `./stop.sh`。
- **路径是本机绝对值**。换了位置，`cordis.patch.yml` 和 MCP 配置都要跟着改。
- **Hub 必须是圆桌原版**。本插件只调 `hub.js` / `mcp-server.js`，不实现它们。圆桌改了目录约定或启动参数，`service.js` 要跟着看。
- **node ≥ 22.5**。Hub 用 `node:sqlite`。插件会按「显式配置 → 当前进程 → PATH → `~/.local/bin/node`」的顺序找一个达标的，找不到会明确报错。

## 卸载

```bash
dsh plugin --profile desktop remove dsh-roundtable
```

Hub 不受影响。

## 自测

```bash
node selftest.js        # 起停，临时 home / 端口
node wake-selftest.js   # 真实 Hub + 假会话，验证 followup + ack
node hermes-selftest.js # Hermes 侧提交
```

都不碰 `~/.roundtable`。

## 求投喂白饭

跟本体一样：不收钱，作者吃白米饭。觉得这扇门好用，去给[圆桌本体](https://github.com/biu-caq/roundtable)点个 star 就行，那边有个赞赏码。

## License

MIT。
