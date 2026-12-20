# 分发对照

AgentPulse 0.1.0 只有一套监控逻辑。四个市场要的是四种包。不要把 `agent-pulse-0.1.0.vsix` 原样投到 Codex、WorkBuddy 或 DeepSeek Harness。下面写清边界，以及已经放进仓库的薄外壳。源码没有复制成四套。用户怎么装，见 [README.md](README.md)。

## 独立桌面应用

独立版不投递到下面四个市场。`native/macos/AgentPulse.m` 和 `native/windows/AgentPulse.cs` 提供菜单栏和托盘入口。启动器运行包内的 Node.js 和 `out/desktop.js`，通过标准输入发送 `pause`、`resume`、`quit`。关闭启动器后，采集进程也会退出。

`npm run desktop` 在 `.cache/desktop/` 生成本机应用和 ZIP，不安装编辑器扩展。GitHub Actions 的 `Desktop apps` 工作流可以手动构建测试包。推送 `desktop-v*` 标签后，工作流从每份 ZIP 启动应用并验收，全部通过才在 GitHub Releases 上传三个 ZIP 和 `SHA256SUMS.txt`。不会发布到 Open VSX。

## 可以共用

这些文件不感知自己跑在哪个宿主里，也不引用 `vscode`：

| 逻辑 | 位置 |
| --- | --- |
| 状态模型：未启动、等待确认、思考/执行中、空闲 | `src/types.ts`、`src/probes/aggregator.ts` |
| 每个系统上的数据目录、sqlite3 位置、唤起命令 | `src/host.ts` |
| macOS 和 Windows 的进程、CPU、内存、443 连接 | `src/probes/processProbe.ts`。Windows 采样在 `src/probes/winProcess.ts`、`src/winShell.ts` |
| 各客户端数据目录和任务摘要 | `src/probes/fileProbe.ts` |
| 最近对话 | `src/probes/dialogProbe.ts`、`src/probes/harnessProbe.ts` |
| 一次文本快照 | `src/collect.ts`，编译后是 `out/collect.js` |

监控对象是五个：Cursor、Codex、WorkBuddy、豆包、DeepSeek Harness。豆包的读取方式没有改。

`npm run snapshot` 打出一份 JSON。`node scripts/snapshot.js --text` 打出给人看的文本。这条命令每次启动都是新进程，记不住上一轮的「等待确认」粘滞；Cursor 扩展里的两秒轮询仍用它自己的内存，行为不变。

## 必须按宿主重做

| 宿主 | 用户最终安装的东西 | 本仓库里的外壳 | 不包含 |
| --- | --- | --- | --- |
| Cursor | Open VSX 上的 VSIX | 现有扩展：`package.json`、`src/extension.ts`、看板、`media/companion.html`、`native/macos/PetOverlay.m`、`native/windows/PetOverlay.cs` | 不能把这份 VSIX 当成另外三个市场的包 |
| Codex | 带 `plugin.json` 的插件。不经审核的安装入口是仓库里的 `.agents/plugins/marketplace.json` | `plugins/agent-pulse/`：技能 + 本机 stdio MCP | 桌面机器人和透明窗口 |
| WorkBuddy | 开放平台上的技能、专家或 HTTPS 连接器 | `distrib/workbuddy/skill/`：一份技能 | 专家包、连接器、透明窗口 |
| DeepSeek Harness | `apply(ctx)` 插件，用 npm 包或 git 地址装进 profile | `distrib/deepseek/index.mjs` 和 `cordis.patch.yml` | 官方市场条目、透明窗口 |

独立 App 和 Cursor 扩展共用 `PetHost` 和透明窗口。macOS 上窗口依赖 `bin/pet-overlay` 和 WebKit。Windows 上它依赖 `bin\win32\pet-overlay.exe`、两个 WebView2 DLL 和系统自带的 WebView2 Runtime。Codex 插件、WorkBuddy 技能和 Harness 的 `apply(ctx)` 都叫同一条采集命令，不启动这只机器人。三个外壳用 `process.execPath` 跑 `out/collect.js`，所以在 Windows 上也能拿到状态。

## 四个包分别怎么交

### Cursor：Open VSX

扩展面板走 `open-vsx.org`，不走微软 Marketplace。这一路的包是 VSIX，发布者是命名空间 `mingmingde5106`，扩展 ID 是 `mingmingde5106.agent-pulse`。仓库地址是 `https://github.com/mingmingde5106/agent-pulse.git`。

本机以前装过的 `local.agent-pulse` 是另一个扩展，公开包不会覆盖它。打包命令是 `npx @vscode/vsce package`。0.1.0 已经上传。命名空间所有权还在 [EclipseFdn/open-vsx.org#16544](https://github.com/EclipseFdn/open-vsx.org/issues/16544)，通过之前商店搜索里找不到，命名空间页上是未激活。发布令牌不要写进仓库。

把仓库链接发给别人时，对方在 macOS 上执行 `scripts/install-macos.sh`，在 Windows 11 上执行 `scripts/install-windows.ps1`。脚本在对方机器上编译透明窗口再装进 Cursor 或 VS Code。这不是 Open VSX 上架，也不代替另外三种包。

一份 VSIX 只带打包那台系统的透明窗口。Open VSX 上的 0.1.0 是在 Mac 上打的，装到 Windows 上有看板，没有机器人。按系统分别打包还没有做。

### Codex：插件目录，或仓库市场

公开目录和 ChatGPT 共用，上传的是带 `plugin.json` 的 ZIP，过检查和审核。不审核就能分发的是本仓库的 `.agents/plugins/marketplace.json`。安装方式是 `codex plugin marketplace add`，指向这个仓库。

插件本体在 `plugins/agent-pulse/`：

- `plugin.json` 符合 Agent Plugins 1.0.0，技能由旁边的 `skills/` 发现。
- `mcp.json` 是本机 stdio，工作目录是插件自己。它去调用仓库里的 `out/collect.js`。
- 插件若被复制到缓存、找不到仓库，设置 `AGENT_PULSE_ROOT`。

这份插件没有登录。公开目录要的远程 HTTPS MCP 还没有，因为没有可公开的服务地址。不要把 stdio 包当成已经能过公开目录审核的远程插件。

### WorkBuddy：开放平台上的技能

入口是 `open.workbuddy.cn`。市场上的插件是技能（`SKILL.md`）、专家（`plugin.json`）或连接器（HTTPS MCP）。这和本机 WorkBuddy 应用被 AgentPulse 监控不是一回事。个人认证做不了 Buddy 应用。

交给开放平台的是 `distrib/workbuddy/skill/`。压缩包根目录直接放 `SKILL.md` 和 `scripts/`，不要多套一层。技能让模型在装有源码的机器上运行 `node scripts/snapshot.js --text`。

技能「本地 Agent 状态」已于 2026-12-01 提交，页面状态是审核中，商店里还搜不到。专家包和 HTTPS 连接器没有交：专家要 512×512 头像和展示说明，连接器要一个大约 30 秒内返回的 HTTPS MCP。这两样都还没有。

### DeepSeek Harness：另一套运行时

插件入口是 `apply(ctx)`。根 `package.json` 声明了 `dsh.bundle`，补丁把 `agent-pulse/dsh` 插进 profile。这个子路径导出指向 `distrib/deepseek/index.mjs`。工具名是 `agent_pulse_status`，它调用同一份 `out/collect.js`。

在仓库里编译之后，可以本地安装：

```bash
npm run compile
dsh plugin --profile web add <仓库根目录>
```

git 地址安装用 `dsh plugin --profile web add <git 地址>`。git 安装拿到的是源码，装好后要能跑 `npm run compile`，否则工具会说明还没有 `out/collect.js`。本机看到的 Harness 是 `0.1.1-rc.2`，插件按这个版本的 `ctx.tools.register` 和 `defineTool` 来写，没有把版本范围写死。

官方插件市场当时没有作为这条发布渠道，现在也没有。能做的是：公开仓库并打上话题 `dsh-plugin`，或者把 `distrib/deepseek/index.json` 放到你自己的 HTTPS 地址。那份 JSON 写明 `officialMarketplace` 是 `false`。

## DeepSeek Harness 怎么被监控

这是采集，不是把 AgentPulse 装进 Harness。

- 进程：命令行里出现 `/DeepSeek Harness.app/`。关键字默认是 `DeepSeek Harness`。路径里只有 `deepseek_harness`、或者是 `cursor-agent` 的进程，不算 Harness。
- 数据目录：`~/.dsh`。打开目录时打开的是这一层。
- 对话标题：`~/.dsh/storages/session_projcache/sessions/*.json` 里的 `record.rows.title.val`。
- 最近活跃：这份 JSON 和 `~/.dsh/sessions/<项目>/<会话>/session.v4.jsonl.zstd`（或 `session.jsonl.zstd`）的修改时间，取较新的一个。
- 不读：`.credentials.yaml`、压缩会话正文、`sdk` 之外的任何令牌。应用没启动时卡片是未启动，最近对话仍可列出，但不会被标成正在跑。

## 公开仓库时不要放进去的东西

- `bin/pet-overlay`：本机 ad-hoc 签名的二进制。源码是 `native/macos/PetOverlay.m`，编译命令写在 README 的「开发」一节。
- `bin\win32\`：Windows 上编译出的 `pet-overlay.exe`，以及下载的 WebView2 DLL 和 `sqlite3.exe`。源码是 `native/windows/PetOverlay.cs`。
- `.cache/`：Windows 安装脚本下载的压缩包。
- `node_modules/`、`out/`、`*.vsix`。
- `.env`、密钥、令牌、`credentials.yaml`。发布用的 Open VSX 令牌只留在你本机的 `ovsx` 登录里。

## 现在各在哪一步

1. Cursor：命名空间 `mingmingde5106` 已建，Publisher Agreement 已签，0.1.0 已上传。商店可安装要等 [所有权申请](https://github.com/EclipseFdn/open-vsx.org/issues/16544) 通过。
2. Codex：不审核的用法是把本仓库加进 marketplace。公开目录的审核包还没有交。
3. WorkBuddy：技能已提交，审核中。专家和连接器还没有。
4. DeepSeek Harness：仓库公开，话题是 `dsh-plugin`。官方市场没有这条上架记录。
