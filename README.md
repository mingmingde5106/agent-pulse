# AgentPulse

> 在 macOS 和 Windows 11 上盯着本机五个 Agent：谁在跑、谁在等你确认、谁刚刚跑完。
>
> *Watch five local agents on macOS and Windows 11: which one is running, which one is waiting for you, and which one just finished.*
>
> 桌面右下角一只小机器人负责提醒。不弹编辑器提示，也不发系统通知。
>
> 采集只发生在本机。进程探针只用 Node.js 自带模块，看板是原生 HTML / CSS / JavaScript，不依赖 React、Vue 或打包器。

## 安装独立 App

从 [GitHub Releases](https://github.com/mingmingde5106/agent-pulse/releases) 下载对应的 ZIP。独立版自带 Node.js，不需要安装编辑器。关闭最后一个编辑器窗口，机器人仍会更新。

- **Mac，macOS 13.5 或更新版本**。苹果芯片选 `AgentPulse-macOS-arm64.zip`，Intel 选 `AgentPulse-macOS-x64.zip`。解压，把 `AgentPulse.app` 拖到「应用程序」，双击打开。菜单栏会出现心电图图标，不显示 Dock 图标。
- **Windows 11 x64**。下载 `AgentPulse-Windows-x64.zip`，解压整个文件夹，打开 `AgentPulse.exe`。保留旁边的 `resources` 目录。图标在系统托盘里，可能收在隐藏图标中。需要 [WebView2 Runtime](https://developer.microsoft.com/microsoft-edge/webview2/)。

单击机器人打开小看板。暂停后从菜单栏或托盘选「恢复机器人」。需要自动启动时勾选「登录时启动」。要停止后台采集，选「退出 AgentPulse」。再次双击应用即可重开。

Mac 下载包只做临时签名，没有 Apple 公证。Windows 包未做代码签名。系统可能拦截下载的应用。可以对照同一发布页的 `SHA256SUMS.txt` 核验压缩包，或按下文在本机编译。不要关闭系统安全保护。

独立版的偏好、已读记录和运行状态保存在 Mac 的 `~/Library/Application Support/AgentPulse/pet/` 或 Windows 的 `%APPDATA%\AgentPulse\pet\`。它不覆盖扩展的数据。以前装过扩展的用户，如果看到两只机器人，先在编辑器里禁用旧扩展并重载窗口。用本仓库新版扩展时，扩展检测到独立版后会让出透明窗口，编辑器看板仍然可用。退出独立版后，仍启用的扩展可以再次显示自己的机器人。

### 从源码构建独立 App

安装官方 Node.js 24 发行包。Mac 还需要 Xcode 命令行工具。Windows 用系统自带的 .NET Framework 4.8 编译，脚本会下载并校验 WebView2 SDK 和 SQLite。每台机器只构建自己的系统和架构。

```bash
git clone https://github.com/mingmingde5106/agent-pulse.git
cd agent-pulse
npm ci
npm run desktop
node scripts/check-desktop.js
```

应用和 ZIP 在 `.cache/desktop/`。最后一条命令从 ZIP 解压并临时启动应用，检查暂停、恢复、单实例、皮肤保存、持续监控和退出。检查前先退出已打开的独立版。

## 安装桌面机器人

下面是 **Cursor 或 VS Code 扩展版** 的安装步骤。只想用独立 App 的用户可以跳过。

### macOS

```bash
git clone https://github.com/mingmingde5106/agent-pulse.git
cd agent-pulse
./scripts/install-macos.sh
```

需要 Node.js 20 及以上、Xcode 命令行工具，以及 Cursor 或 VS Code。脚本会安装依赖、编译、在这台 Mac 上签名透明窗口、打成 VSIX 并装进编辑器，然后打开一个普通编辑器窗口。这个窗口要留着。Agents 对话窗口里不会出现机器人。

### Windows 11

需要 Node.js 20 及以上，以及 Cursor 或 VS Code。不需要 C 编译器、.NET SDK 或管理员权限。WebView2 Runtime 和 .NET Framework 4.8 是 Windows 11 自带的。

1. 取得源码。有 Git 时执行 `git clone https://github.com/mingmingde5106/agent-pulse.git`。没有 Git 时，在仓库页面下载 ZIP 并解压。
2. 在仓库目录里打开 Windows PowerShell。
3. 执行安装脚本：

	```powershell
	powershell -NoProfile -ExecutionPolicy Bypass -File .\scripts\install-windows.ps1
	```

4. 留着脚本打开的普通编辑器窗口，机器人会出现在主屏幕右下角。窗口已经开着时，在那个普通窗口里执行 **Developer: Reload Window**。

脚本会安装依赖、编译、跑 `check-skins` 和 `check-host` 两项检查。然后它从 nuget.org 取 WebView2 SDK 1.0.4402.50，从 sqlite.org 取 sqlite3 3.55.0。每个下载都要对上脚本里写死的 SHA-256，对不上就停下。透明窗口由 Windows 自带的 `csc.exe` 编译成 `bin\win32\pet-overlay.exe`，最后打成 VSIX 装进编辑器。再跑一次会覆盖安装。机器人运行的是复制到扩展数据目录里的那一份，所以它开着时也能重装。加 `-NoLaunch` 不打开窗口。

Windows 版还没有在 Windows 上实际运行过。桌面机器人的透明背景和点击穿透都还没有人在 Windows 上点过。第一台 Windows 11 要按 [上线前检查](agent.md#windows-11) 走一遍。

这条只安装带桌面机器人的编辑器扩展。Codex、WorkBuddy、DeepSeek Harness 仍是另外三种包，见 [快速开始](#快速开始)。

## 目录

| 开始使用 | 功能 | 说明 |
| :--- | :--- | :--- |
| [安装桌面机器人](#安装桌面机器人) [这是什么](#这是什么) [核心能力](#核心能力) [快速开始](#快速开始) | [桌面机器人](#桌面机器人) [看板](#看板) [状态怎么判](#状态怎么判) [设置](#设置) | [已知边界](#已知边界) [它读什么、不读什么](#它读什么不读什么) [开发](#开发) [开发规则](AGENTS.md) [换一台 Mac](HANDOFF.md) [许可证](#许可证) |

## 这是什么

AgentPulse 看的是这台电脑上已经装好的客户端，不是再做一个聊天窗口。

它认五个：Cursor、Codex、WorkBuddy、豆包、DeepSeek Harness。每张卡片给出状态、CPU、内存、已运行时长、最近活跃时间和任务摘要，卡片下面列出最近对话。

某个 Agent 开始等人确认，或一轮任务结束时，桌面机器人亮起角标。点开就是出餐口的订单。

监控逻辑只有一套，写在 `src/probes/`。Cursor、Codex、WorkBuddy、DeepSeek Harness 各有一层薄外壳，四种包装进四个不同的地方。对照表在 [DISTRIBUTION.md](DISTRIBUTION.md)。

## 核心能力

| 你想做的事 | AgentPulse 怎么做 |
| :--- | :--- |
| 一眼看谁在忙 | 每两秒采一次本机进程、CPU、内存和数据目录 |
| 别漏掉等人确认的那一轮 | 等待确认的卡片排到最前，琥珀色边框加呼吸灯，机器人角上显示数量 |
| 知道谁刚刚跑完 | 跑完只冒一次气泡；还没点「知道了」，右上角的点一直亮 |
| 换个形态看着 | 六个主题、三十五款皮肤：纯粹、堆叠机器人、深海、复古电子、纸艺手作、天体。换的是外形。眼睛、执行时的动效和角标的意思不变 |
| 坐太久被轻轻提一下 | 连续操作满一小时，提醒起来活动；中间偶尔说一句，有时是冷笑话。有对话在等你时不插话。两项都可以单独关掉 |
| 在别的宿主里问同一份状态 | Codex 插件、WorkBuddy 技能、DeepSeek Harness 插件都调用同一条采集，不另起一只桌面机器人 |

## 快速开始

独立版见[安装独立 App](#安装独立-app)。扩展版需要 macOS 或 Windows 11、Cursor 或 VS Code `^1.85.0`。编译扩展用 Node.js 20 及以上。

其它系统上扩展仍能打开，进程列表为空，状态栏会说明只支持 macOS 和 Windows。

四种装法互不替代。不要把 Cursor 的 `.vsix` 原样丢进 Codex、WorkBuddy 或 DeepSeek Harness。

### Cursor

公开扩展 ID 是 `mingmingde5106.agent-pulse`，发布者是 `mingmingde5106`。扩展面板走 [Open VSX](https://open-vsx.org)，不走微软 Marketplace。

命名空间所有权还在审核（[EclipseFdn/open-vsx.org#16544](https://github.com/EclipseFdn/open-vsx.org/issues/16544)）。通过之前，商店搜索里找不到它，已上传的 0.1.0 在命名空间页是未激活。安装走仓库里的 [安装脚本](#安装桌面机器人)，不要去商店里搜。

脚本会打开一个普通编辑器窗口。窗口已经开着时，在那个普通窗口里执行 **Developer: Reload Window**（「开发人员: 重新加载窗口」）。Agents 对话窗口不会加载这个插件，在那里重载，机器人不会出现。

这个普通窗口要留着。关掉最后一个加载了本插件的窗口后，大约 12 秒机器人会自己退出。状态栏里的 AgentPulse 仍可打开原来的监控看板。找不到 `cursor` 命令时，脚本会改用本机的 Cursor 或 VS Code。仍然找不到时，VSIX 留在仓库目录，用命令面板 **Extensions: Install from VSIX...** 安装。

以前装过的 `local.agent-pulse` 是另一个扩展，公开包不会覆盖它。

### DeepSeek Harness

这是 `apply(ctx)` 插件，不是官方市场里的一条上架记录。仓库打了话题 `dsh-plugin`。工具名是 `agent_pulse_status`，它读的是本机状态，不会打开那只透明窗口。

在仓库里编译之后本地安装：

```bash
npm run compile
dsh plugin --profile web add <仓库根目录>
```

用 git 地址：

```bash
dsh plugin --profile web add https://github.com/mingmingde5106/agent-pulse.git
```

`--profile` 换成你实际使用的 profile。桌面端（Electron）的 profile 只允许桌面应用自己管理，这种情况请在桌面端的插件管理器里安装。git 安装拿到的是源码，装好后要能跑 `npm run compile`，否则工具会说明还没有 `out/collect.js`。

### Codex

不经审核的入口是本仓库的市场文件。这不是 Codex 公开目录里已审核的插件。

```bash
codex plugin marketplace add mingmingde5106/agent-pulse --ref main
codex plugin add agent-pulse@agent-pulse
```

插件在 `plugins/agent-pulse/`。它通过本机 stdio 调用 `out/collect.js`，没有登录，也没有远程 HTTPS 服务。插件若被复制到缓存、找不到仓库，设置 `AGENT_PULSE_ROOT` 指向仓库根目录。

### WorkBuddy

开放平台上交的是技能「本地 Agent 状态」，不是专家，也不是 HTTPS 连接器。压缩包根目录是 `SKILL.md` 和 `scripts/`，源文件在 `distrib/workbuddy/skill/`。

技能让模型在装有这份源码的机器上读取同一份状态。2026-12-01 已提交，页面状态是审核中，商店里还搜不到。

### 只看一眼文本

不装任何宿主也能打一份快照：

```bash
npm run compile
npm run snapshot
node scripts/snapshot.js --text
```

这条命令每次都是新进程，记不住上一轮的「等待确认」粘滞。Cursor 扩展里的两秒轮询仍用它自己的内存。

## 桌面机器人

启动独立 App 或在普通编辑器窗口加载插件后，桌面右下角出现一只小机器人。空下来的时候它会眨眼，也会轻轻动一动。有对话在等你、或有对话刚跑完时，旁边冒一句。进行中不再另说「有对话正在进行」。

- 气泡按自己的宽度排成一小团。短句收着，长句在里面换行，不会变成一条细条。
- 有对话在等你时，角上显示数量。
- 有对话跑完时只冒一次气泡。还没点「知道了」，右上角的点一直亮、一直闪。点开小看板不会把这个点清掉。
- 点它打开旁边的小看板：在跑的、跑完还没读的，以及五个平台。右上角、点空白、Esc 都能关上。看板保持固定宽度，按钮都能点到。
- 「打开同屏」进入正在做 / 全部订单，只盖住机器人所在的那块屏幕。同屏窗口按住标题栏可以拖开。打开和关上时，屏幕左上角不闪旧画面。点一下机器人也不会闪。看板开着时拖动机器人，窗口跟着走，左上角不闪那张单。
- 右键可以换皮肤、暂停或退出。独立版在菜单栏或托盘恢复，扩展版在 Cursor 状态栏恢复。
- 拖动跟手，松手后停在原地，不贴屏幕边缘。位置会记住。点一下不会把窗口铺满屏幕。看板开着时拖动，窗口仍只包住机器人和看板。
- 点一条 Codex 对话会在终端里恢复那一条。Windows 上用 Windows Terminal，没有它时用 cmd 窗口。Cursor、WorkBuddy、豆包和 DeepSeek Harness 只打开应用，按钮写「打开某应用」。
- 连续操作满一个小时，它会提醒起来走一走、看看远处或活动肩膀。大约每半小时，没事的时候再说一句，有时是一句冷笑话。计时看的是键盘和鼠标有没有停，停大约 8 分钟这一轮重新算。
- 提醒设置里可以分别关掉「连续坐满一小时」和「偶尔说一句」。静音后进入勿扰：不再冒气泡，角标也先不亮。监控本身继续。

皮肤选择记在各自数据目录的 `pet/skin.json`。目录在 `media/skins.js`，六个主题共三十五款，默认是胶囊。以前选过的 `a` 到 `j` 会在下次启动时换成对应的新皮肤，双段塔会变成双段。待命、执行、完成、需要确认、勿扰和休息共用同一套眼睛。执行时，带环的款会转一圈细弧，天线、履带、气泡、扫描线这些只在执行时动。角上仍是等待的数量，或还没点「知道了」的那个点。

独立 App 和编辑器扩展使用同一套透明窗口。Codex、WorkBuddy 和 DeepSeek Harness 的外壳只调用采集，不启动它。

## 看板

状态栏的 `$(pulse)` 项，或命令 **AgentPulse: 打开本地 Agent 监控看板**，在独立窗口打开看板。这个窗口只有看板，不带编辑器和聊天栏。

每张卡片显示状态、CPU、内存、已运行时长、最近活跃时间和任务摘要。五张卡片下面都列出最近对话，每条有标题、状态和最近活跃时间。

- **唤起窗口**：macOS 上，Cursor、WorkBuddy 和豆包执行 `open -a`。Windows 上，AgentPulse 重新启动这个应用正在运行的那个程序，单实例应用会把已有窗口提到前面。应用没在运行时，Windows 只提示，不替你启动。Codex 先聚焦 Cursor 集成终端，macOS 上失败时再打开 Terminal。
- **打开目录**：在访达或资源管理器中打开该 Agent 的本地数据目录。目录还不存在时会提示路径。
- **立即刷新**：不等轮询间隔，马上采集一次。

等待确认的卡片排到最前。

常用命令：

- `AgentPulse: 打开本地 Agent 监控看板`
- `AgentPulse: 立即刷新状态`
- `AgentPulse: 切换状态变更提醒静音`
- `AgentPulse: 恢复桌面机器人`

## 状态怎么判

优先级从高到低：

1. **未启动**：没有匹配到进程。
2. **等待确认**：Codex 最新日志出现审批、等待或确认，或 CLI 从运行中转入「文件超过 10 秒没写、CPU 低于 3%、会话仍未结束」。
3. **思考/执行中**：CPU 达到阈值（默认 12%），或数据目录 4 秒内有写入，或存在 443 已建立连接且 CPU 高于 5%。
4. **空闲待命**：进程还在，但不满足上面的活跃条件。

对话按三条来看：正在跑、跑完还没点知道了、已经点过知道了。一条对话就是用户打开的那个窗口，Codex 的子线程记在那个父窗口上。已读的会变淡。已读只认你在机器人或看板里点「知道了」。正在跑的对话仍显示正在跑，先前点过「知道了」也一样。一条对话之后又有新动静，会重新变成未读。第一次启用时，当时已经停着的对话先记成已读，避免历史对话全部亮点。

应用自己在忙，不会把最新一条已经结束的对话再标成在跑，也不会在还没读到对话时用工作区名字补一条「正在进行」。等待确认标在卡住的那一条上，并带一句原因：Cursor 看这条记录是不是停在一条还没执行的命令上；Codex 看这条会话自己的回合，而不是最新一份日志；WorkBuddy 看会话自己的 working、planning 或等待状态。提示里只放对话标题和人能看懂的状态句。内部脚本、路径、技能标记和用户第一条原文不出现在气泡、小看板或同屏上。Codex 只在回合状态是进行中时把那一条标成在跑。Cursor 只在这条对话的记录还在写入时标成在跑。豆包的配置目录自己在写，不再把整个应用的忙碌记到第一条对话上，也没有逐条完成时刻。等待确认粘住之后，CPU 或网络抖一下不会把它打回执行中；连续几秒不再是等待，并且确实又忙起来，才离开等待。有对话在跑或在等时每两秒采一次，全部空闲时大约十秒。

## 设置

打开设置并搜索 `AgentPulse`。

| 设置 | 默认 | 说明 |
| :--- | :--- | :--- |
| `agentPulse.pollIntervalMs` | `2000` | 有对话在跑或在等时的轮询间隔（毫秒），最小按 500 执行。全部空闲时大约 10 秒 |
| `agentPulse.enableMacNotification` | `true` | 已停用。状态变化不再发 macOS 通知，改由机器人角标表示 |
| `agentPulse.cpuActiveThreshold` | `12` | 判定为思考/执行中的 CPU 阈值（%） |
| `agentPulse.customProcessKeywords` | 见下方 | 五个客户端的进程匹配关键字，忽略大小写 |

CPU 按 `ps` 的算法算：占满一个核是 100%，可以超过 100。Windows 任务管理器会再除以核数，所以 8 核机器上任务管理器显示的 10%，在这里是 80%。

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

某个工具一直显示未启动时，看实际进程名，把对应关键字改成那个名字。macOS 上看「活动监视器」，Windows 上看任务管理器的「详细信息」页。Cursor 会匹配 `Cursor.app` 或 `Cursor.exe`，并排除 `/System/`、`CursorUIViewService` 和 `C:\Windows\System32` 里的程序。豆包额外匹配进程名中的「豆包」。DeepSeek Harness 匹配 `DeepSeek Harness.app` 或 `DeepSeek Harness.exe`，不会把路径里只是带有 `deepseek_harness` 的 Cursor agent worker 算进去。

数据目录：

| 客户端 | macOS | Windows |
| :--- | :--- | :--- |
| Cursor | `~/Library/Application Support/Cursor/User/workspaceStorage` | `%APPDATA%\Cursor\User\workspaceStorage` |
| Codex | `~/.codex` | `%USERPROFILE%\.codex` |
| WorkBuddy | `~/Library/Application Support/Workbuddy` | `%APPDATA%\Workbuddy` |
| 豆包 | `~/Library/Application Support/Doubao` | `%APPDATA%\Doubao` |
| DeepSeek Harness | `~/.dsh` | `%USERPROFILE%\.dsh` |

WorkBuddy 和豆包的 Windows 目录，以及 `DeepSeek Harness.exe` 这个进程名，是照 macOS 版推出来的，还没在 Windows 上核对过。

目录不存在时，看板退回到进程 CPU、内存和运行时长，不会中断监控。

## 已知边界

- **商店里还搜不到 Cursor 扩展。** 0.1.0 已经上传到 Open VSX，命名空间未验证之前保持未激活。本机用上面的 VSIX 安装。
- **WorkBuddy 技能还在审核。** 开放平台页面是审核中，不是已上架。
- **Codex 这条不是公开目录的审核通过记录。** 能装的是本仓库的 marketplace。
- **DeepSeek Harness 没有官方市场条目。** 安装入口是这个公开仓库。
- **豆包没有逐条时间。** 本地索引不带每条对话的时间，最近活跃显示为无记录，顺序与豆包侧边栏一致。豆包侧「刚生成完就变成未读」也还没有单独信号，采集不会为了这件事去猜。
- **只有 Codex 能回到那一条对话。** Cursor、WorkBuddy、豆包和 DeepSeek Harness 只打开应用。
- **只有扩展版需要普通编辑器窗口。** Agents 窗口不加载扩展。关掉最后一个普通窗口，扩展版机器人会退出。独立版不受影响。
- **透明窗口的二进制不在仓库里。** macOS 的 `bin/pet-overlay` 要在使用它的那台 Mac 上编译并 ad-hoc 签名。Windows 的 `bin\win32\` 要在 Windows 上编译。[安装脚本](#安装桌面机器人)会做这件事。命令也可以自己在 [开发](#开发)里执行。
- **VSIX 只带打包那台系统的透明窗口。** 在 Mac 上打的 VSIX 装到 Windows 上，有看板和卡片，没有机器人。反过来也一样。
- **Windows 版还没在 Windows 上运行过。** 透明背景和点击穿透都没有实际点过。CI 只在 Windows Server 上编译透明窗口、跑采集检查。
- **Windows 上机器人只待在启动时的那个虚拟桌面。** Windows 没有公开接口把窗口钉到所有虚拟桌面。
- **Windows 上几块屏幕缩放不同时，机器人一律按主屏的缩放画。** 主屏 150%、副屏 100% 时，副屏上的机器人会大一半。
- **Windows 上只能唤起已经在运行的应用。** 应用没在运行时，看板只提示。
- **WSL 里的 Codex 看不到。** 它的进程和 `~/.codex` 都在 Linux 虚拟机里。

## 它读什么、不读什么

采集只读本机已经存在的进程和数据目录，用来显示状态和标题。

DeepSeek Harness 的标题来自 `~/.dsh/storages/session_projcache/sessions` 里的 `record.rows.title.val`。时间用这份索引和对应 `session.v4.jsonl.zstd`（或 `session.jsonl.zstd`）的修改时间，取较新的一个。不读 `~/.dsh/.credentials.yaml`，不解开压缩会话正文，也不读取令牌。

应用没启动时，卡片是未启动。最近对话仍可列出，但不会被标成正在跑。

## 开发

```bash
npm install
npm run compile
```

用 Cursor 打开本目录，按 **F5**。调试配置会先启动 TypeScript 监视编译，再打开扩展开发主机。调试行为差异时用这一条，不必先覆盖已安装版本。

改了 `native/macos/PetOverlay.m` 之后，打包前重新编译透明窗口：

```bash
clang -fobjc-arc -framework Cocoa -framework WebKit -o bin/pet-overlay native/macos/PetOverlay.m
codesign -s - --force bin/pet-overlay
```

在 Windows 上改了 `native/windows/PetOverlay.cs` 之后，用安装脚本只编译、不安装：

```powershell
powershell -NoProfile -ExecutionPolicy Bypass -File .\scripts\install-windows.ps1 -BuildOnly
```

`PetOverlay.cs` 只能用 C# 5 的写法，因为 Windows 自带的 `csc.exe` 只认到 C# 5。`node scripts/check-host.js` 检查两套系统的路径、进程解析和启动命令。在 Windows 上，它还会启动常驻的 PowerShell 实际采样一次。

功能改动的入口：

| 反馈类型 | 先看 |
| :--- | :--- |
| 状态判错、误报待确认或完成 | `src/probes/aggregator.ts`、`src/probes/fileProbe.ts` |
| 某个 App 未识别或误匹配进程 | `src/probes/processProbe.ts`。Windows 采样还要看 `src/probes/winProcess.ts`、`src/winShell.ts` |
| 某个系统上的数据目录、透明窗口位置、唤起命令 | `src/host.ts` |
| 看板样式、文案、按钮、独立窗口 | `src/webview/dashboardHtml.ts`、`src/webview/sidebarProvider.ts` |
| 对话列表缺了、标题错了、状态不对 | `src/probes/dialogProbe.ts`、`src/probes/aggregator.ts` |
| 通知、状态栏、唤起窗口、打开目录、暂停和恢复机器人 | `src/extension.ts` |
| 已读、提醒设置、暂停和退出 | `src/companion/petHost.ts` |
| 桌面机器人、气泡、小看板、同屏、右键菜单、皮肤、活动提醒 | `media/companion.html`、`media/skins.js`、`src/companion/petHost.ts`、`src/companion/skinIds.ts`、`native/macos/PetOverlay.m`、`native/windows/PetOverlay.cs` |
| 轮询间隔、CPU 阈值、进程关键字 | `package.json` 的 `contributes.configuration` |
| 四个市场各交什么 | [DISTRIBUTION.md](DISTRIBUTION.md) |

仓库里不放 `bin/`、`.cache/`、`node_modules/`、`out/`、`*.vsix`、`.env` 和令牌。透明窗口的二进制在本机编译，命令见上面。

继续开发时的约定在 [AGENTS.md](AGENTS.md)。换一台 Mac、恢复皮肤和已读、以及哪些本地文件不要搬走，见 [HANDOFF.md](HANDOFF.md)。

## 许可证

[MIT](LICENSE)。Copyright (c) 2026 AgentPulse contributors.
