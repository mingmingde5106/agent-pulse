# AgentPulse

在 macOS 上实时查看本机 **Cursor、Codex、Workbuddy、豆包、DeepSeek Harness** 的运行状态、CPU / 内存、活跃任务摘要。某个 Agent 开始等待人工确认，或一轮任务结束时，桌面机器人会亮起角标，避免漏看。不再弹出编辑器提示或 macOS 通知。

进程探针只使用 Node.js 自带模块，看板是 Webview 里的原生 HTML / CSS / JavaScript，不依赖 React、Vue 或打包器。

## 环境

- macOS
- Cursor 或 VS Code `^1.85.0`
- Node.js 20 及以上（只用于编译扩展）

非 macOS 上扩展仍能打开，但进程列表为空，状态栏会提示仅支持 macOS。

## 本地调试

在项目根目录：

```bash
npm install
npm run compile
```

用 Cursor 打开本目录，按 **F5**。调试配置会先启动 TypeScript 监视编译，再打开「扩展开发主机」。

右下角状态栏的 `$(pulse)` 项，或命令 **AgentPulse: 打开本地 Agent 监控看板**，会在独立窗口打开看板。这个窗口只有看板，不带编辑器和聊天栏。

常用命令（命令面板）：

- `AgentPulse: 打开本地 Agent 监控看板`
- `AgentPulse: 立即刷新状态`
- `AgentPulse: 切换状态变更提醒静音`
- `AgentPulse: 恢复桌面机器人`

## 当前进度

`0.1.0` 已安装到本机 Cursor。当时装上的是 `local.agent-pulse`；公开包的扩展 ID 是 `mingmingde5106.agent-pulse`，两者不会互相覆盖。状态栏和命令 `AgentPulse: 打开本地 Agent 监控看板` 仍打开原来的独立看板窗口。桌面右下角另有一只小机器人，点开就是此刻的概览，「打开同屏」进入此刻 / 一览。

2026-12-01 又加了两件事：右键或此刻面板里可以换 6 款皮肤，选择记在 `globalStorage/pet/skin.json`，默认仍是胶囊方头。连续操作满一小时，它会提醒起来活动；中间偶尔说一句，短、静、不催。这两项在提醒设置里可以单独关掉，勿扰时都不出声。计时看的是键盘和鼠标有没有停，停大约 8 分钟这一轮重新算。同一天覆盖安装了带这两项的 vsix。普通窗口的重载留给用户自己做，下一轮先看运行中的机器人有没有「皮肤」，不要为了确认再装一遍。

2026-12-01 下午按 `SPEC.md` 第 9 节做了开源和分发准备，没有改已经落地的看板、机器人和豆包采集。分发对照在 `DISTRIBUTION.md`。采集仍是这一套 `src/probes/`，四个市场各有一层薄外壳，没有复制四套源码。macOS 透明窗口仍只属于 Cursor。DeepSeek Harness 已接入采集：进程认 `DeepSeek Harness.app`，对话读 `~/.dsh` 的会话标题和文件时间，不读 `.credentials.yaml`。公开仓库是 https://github.com/mingmingde5106/agent-pulse 。`publisher` 是 `mingmingde5106`，Cursor 扩展面板走 Open VSX。

公开仓库不要提交 `bin/pet-overlay`。它是本机 ad-hoc 签名的二进制，克隆之后按 SPEC 第 8 节的 `clang` 命令自己编译。许可证是仓库根目录的 `LICENSE`（MIT）。

豆包「刚生成完就变成未读」仍未做，没有新证据不要改采集。

功能改动的入口：

| 反馈类型 | 先看 |
| --- | --- |
| 状态判错、误报待确认或完成 | `src/probes/aggregator.ts`、`src/probes/fileProbe.ts` |
| 某个 App 未识别或误匹配进程 | `src/probes/processProbe.ts` |
| 看板样式、文案、按钮、独立窗口 | `src/webview/dashboardHtml.ts`、`src/webview/sidebarProvider.ts` |
| 对话列表缺了、标题错了、状态不对 | `src/probes/dialogProbe.ts`、`src/probes/aggregator.ts` |
| 通知、状态栏、唤起窗口、打开目录、暂停和恢复机器人 | `src/extension.ts` |
| 已读、提醒设置、暂停和退出 | `src/companion/petHost.ts`，数据在 `globalStorage/pet/reads.json`、`reminders.json`、`presence.json` |
| 桌面机器人、气泡、小看板、同屏、右键菜单、皮肤、活动提醒 | `media/companion.html`、`src/companion/petHost.ts`、`native/macos/PetOverlay.m` |
| 轮询间隔、CPU 阈值、进程关键字 | `package.json` 的 `contributes.configuration` |

改完要重新安装到当前 Cursor，而不是只改源码：

```bash
npm run compile
npx @vscode/vsce package
/Applications/Cursor.app/Contents/Resources/app/bin/cursor --install-extension ./agent-pulse-0.1.0.vsix --force
```

改了 `native/macos/PetOverlay.m` 时，打包前还要重新编译 `bin/pet-overlay`（命令见 SPEC 第 8 节）。然后在一个普通编辑器窗口里重新加载；只重载 Agents 对话窗口不会让机器人出现。调试行为差异时用 **F5** 的扩展开发主机，不必先覆盖已安装版本。

## 打包并安装到 Cursor

先编译出 `out/`，再打包：

```bash
npm run compile
npx @vscode/vsce package
```

生成 `agent-pulse-0.1.0.vsix` 后，执行：

```bash
/Applications/Cursor.app/Contents/Resources/app/bin/cursor --install-extension ./agent-pulse-0.1.0.vsix --force
```

本机的 `cursor` 不在 PATH 上，用上面这条完整路径。也可以在命令面板执行 **Extensions: Install from VSIX...**。

安装或覆盖之后，要在**普通编辑器窗口**里执行 **Developer: Reload Window**（中文是「开发人员: 重新加载窗口」）。对话用的 Agents 窗口不会加载这个插件，在那里重载窗口，机器人不会出现。也可以新开一个普通窗口：

```bash
/Applications/Cursor.app/Contents/Resources/app/bin/cursor --classic -n .
```

这个普通窗口要留着。关掉最后一个加载了本插件的窗口后，大约 12 秒机器人会自己退出。状态栏里的 AgentPulse 仍可打开原来的监控看板。

## 看板里能做什么

每张卡片显示状态、CPU、内存、已运行时长、最近活跃时间和任务摘要。Cursor、Codex、WorkBuddy、豆包、DeepSeek Harness 卡片下面都列出最近对话，每条有标题、状态和最近活跃时间。豆包的本地索引没有逐条时间，这些对话的最近活跃显示为无记录，顺序与豆包侧边栏一致。DeepSeek Harness 的标题来自 `~/.dsh/storages/session_projcache/sessions`，时间用这份索引和对应 `session*.jsonl.zstd` 的修改时间。

普通编辑器窗口加载插件后，桌面右下角会出现一只小机器人。它只在有对话等你、或有对话开始进行时冒一句提示。有对话在等你时，机器人角上显示数量。有对话跑完时只冒一次气泡；还没点「知道了」的话，右上角的点会一直亮着、一直闪。点开小看板不会把这个点清掉。点它打开的就是此刻：在跑和跑完未读，每条对话都可以点「知道了」标成已读。里面可以改提醒设置，也可以换皮肤；再点「打开同屏」可以看到此刻、一览。同屏窗口按住标题栏可以拖开。右键机器人可以换皮肤、暂停或退出：暂停后它缩进 Cursor 状态栏，点「恢复机器人」即可回来；退出也从状态栏重新打开。拖动机器人会贴到屏幕左右边缘，并记住位置。点一条对话会打开对应的 App，不会跳进那一条对话。Cursor 全部退出，或最后一个普通编辑器窗口关掉之后，它会跟着消失。

皮肤有六款：胶囊方头、圆球、竖胶囊、折纸方、双段塔、墨点。换的是形态，眼睛和角标的意思不变。连续操作满一个小时，它会提醒起来走一走、看看远处或活动肩膀；大约每半小时，没事的时候再说一句。有对话在等你时它不插科打诨。提醒设置里可以分别关掉「连续坐满一小时」和「偶尔说一句」。

- **唤起窗口**：Cursor / Workbuddy / 豆包会执行 `open -a`。Codex 会聚焦 Cursor 集成终端，失败时再打开 Terminal。
- **打开目录**：在访达中打开该 Agent 的本地数据目录。目录还不存在时会提示路径。
- **立即刷新**：不等轮询间隔，马上采集一次。
- **提醒开关**：静音后机器人进入勿扰，不再冒气泡，角标也先不亮。监控本身继续。

等待确认的卡片会排到最前，并用琥珀色边框和呼吸灯标出。

## 状态是怎么判的

优先级从高到低：

1. **未启动**：没有匹配到进程。
2. **等待确认**：Codex 最新日志出现审批/等待/确认，或 CLI 从运行中转入「文件超过 10 秒没写、CPU 低于 3%、会话仍未结束」。
3. **思考/执行中**：CPU 达到阈值（默认 12%），或数据目录 4 秒内有写入，或存在 443 已建立连接且 CPU 高于 5%。
4. **空闲待命**：进程还在，但不满足上面的活跃条件。

对话按三条来看：正在跑、跑完还没点知道了、已经点过知道了。已读的会变淡。已读只认你在机器人或看板里点「知道了」；一条对话之后又有新动静，会重新变成未读。第一次启用时，当时已经停着的对话先记成已读，避免历史对话全部亮点。应用自己在忙，不会把最新一条已经结束的对话再标成在跑。Codex 只在回合状态是进行中（侧边栏转圈）时把那一条标成在跑。豆包的配置目录自己在写，不再把整个应用的忙碌记到第一条对话上。跑完的气泡只出一次，没点知道了就只留右上角的点。这些都不弹编辑器提示，也不发 macOS 通知。多个窗口不会各画一只机器人。等待确认不会因为日志刚写了一笔就立刻退回执行中。

## 设置

打开设置并搜索 `AgentPulse`。

| 设置 | 默认 | 说明 |
| --- | --- | --- |
| `agentPulse.pollIntervalMs` | `2000` | 轮询间隔（毫秒），最小按 500 执行 |
| `agentPulse.enableMacNotification` | `true` | 已停用。状态变化不再发 macOS 通知，改由机器人角标表示 |
| `agentPulse.cpuActiveThreshold` | `12` | 判定为思考/执行中的 CPU 阈值（%） |
| `agentPulse.customProcessKeywords` | 见下方 | 五个客户端的进程匹配关键字，忽略大小写 |

默认关键字：

```json
"agentPulse.customProcessKeywords": {
  "cursor": "Cursor",
  "codex": "codex",
  "workbuddy": "Workbuddy",
  "doubao": "Doubao",
  "harness": "DeepSeek Harness"
}
```

如果某个工具一直显示未启动，打开「活动监视器」，看实际进程名，把对应关键字改成那个名字。Cursor 会匹配 `Cursor.app`，并排除 `/System/` 与 `CursorUIViewService`，避免把系统光标服务算进来。豆包额外匹配进程名中的「豆包」。DeepSeek Harness 匹配 `DeepSeek Harness.app`，不会把路径里只是带有 `deepseek_harness` 的 Cursor agent worker 算进去。

数据目录：

- Cursor：`~/Library/Application Support/Cursor/User/workspaceStorage`
- Codex：`~/.codex`
- Workbuddy：`~/Library/Application Support/Workbuddy`
- 豆包：`~/Library/Application Support/Doubao`
- DeepSeek Harness：`~/.dsh`

目录不存在时，看板退回到进程 CPU、内存和运行时长，不会中断监控。

## 目录

```text
package.json
tsconfig.json
media/icon.svg
src/extension.ts
src/types.ts
src/probes/processProbe.ts
src/probes/fileProbe.ts
src/probes/aggregator.ts
src/webview/sidebarProvider.ts
src/webview/dashboardHtml.ts
DISTRIBUTION.md
```
