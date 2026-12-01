# SPEC.md — AgentPulse：macOS 本地多端 AI Agent 中文监控看板插件

## 1. 项目目标与交付标准

开发一款专为 macOS 设计的 Cursor / VS Code 扩展插件（名称：**AgentPulse**），用于实时监控本地同时运行的 **Cursor、Codex、Workbuddy、豆包（Doubao）** 四个 AI Agent 工具的运行状态、资源占用、活跃任务摘要，并提供“等待人工确认/任务完成”的防漏看桌面提醒。

**一站式交付要求：**

1. 一次性创建完整项目结构，无需用户手动干预或补充脚手架。
2. **UI 零打包踩坑设计**：Webview 前端直接使用内置 HTML5 + CSS3（适配 VS Code 主题变量 `--vscode-*`）+ 原生 ES6 JavaScript 实现响应式卡片看板，**不要引入 React/Vue/Vite/Webpack**，确保 `tsc` 编译后即可直接按 `F5` 运行。
3. 零外部重型 npm 依赖：底层探针全部基于 Node.js 原生模块（`child_process`、`fs`、`path`、`os`）与 `@types/vscode`、`typescript`，确保 `npm install` 极速完成且无原生 C++ 编译报错。
4. 生成完毕后，必须自动执行 `npm install` 与 `npm run compile`，确保零 TypeScript 编译错误。

## 2. 完整目录结构

```text
agent-pulse/
├── package.json              # 插件清单、侧边栏容器、视图、命令及用户配置项
├── tsconfig.json             # TypeScript 编译配置（输出到 out/）
├── media/
│   └── icon.svg              # 侧边栏 Activity Bar 极简矢量图标（雷达/脉冲造型）
├── src/
│   ├── extension.ts          # 插件生命周期入口、定时器调度、状态栏更新、系统通知
│   ├── types.ts              # 全局数据模型与通信消息协议定义
│   ├── probes/
│   │   ├── processProbe.ts   # macOS 进程、CPU、内存及活跃网络连接探针
│   │   ├── fileProbe.ts      # 本地日志/工作区/Codex 会话文件变更与摘要提取探针
│   │   └── aggregator.ts     # 状态机推断引擎（运行中 / 待确认 / 空闲 / 未启动）
│   └── webview/
│       ├── sidebarProvider.ts # WebviewViewProvider 控制器（前后端消息路由与快捷操作）
│       └── dashboardHtml.ts  # 完整中文监控看板 HTML + CSS + JS 模板生成器
└── README.md                 # 中文安装、调试、打包（vsce）及自定义进程名配置指南
```

为使当前工作区可直接按 F5 调试，上述文件放在工作区根目录（根目录即插件根）。另附 `.vscode/launch.json` 与 `.vscode/tasks.json`，保证调试宿主能启动。

## 3. 核心配置文件规范

### 3.1 package.json

- 基本信息：
  - `"name": "agent-pulse"`
  - `"displayName": "AgentPulse - 本地 AI Agent 监控看板"`
  - `"description": "实时监控 macOS 本地 Cursor、Codex、Workbuddy、豆包的运行状态与任务进度"`
  - `"version": "0.1.0"`
  - `"engines": { "vscode": "^1.85.0" }`
  - `"main": "./out/extension.js"`
- 激活事件 `activationEvents`：`["onStartupFinished"]`（Cursor 启动后自动在后台开始监控并显示状态栏）
- 贡献点 `contributes`：
  1. `viewsContainers.activitybar`
     - id: `agent-pulse-sidebar`
     - title: `Agent 监控`
     - icon: `media/icon.svg`
  2. `views.agent-pulse-sidebar`
     - type: `webview`
     - id: `agentPulse.dashboardView`
     - name: `本地 Agent 看板`
  3. commands：
     - `agentPulse.openDashboard`（标题：`AgentPulse: 打开本地 Agent 监控看板`）
     - `agentPulse.refreshNow`（标题：`AgentPulse: 立即刷新状态`）
     - `agentPulse.toggleMute`（标题：`AgentPulse: 切换状态变更提醒静音`）
  4. configuration：
     - `agentPulse.pollIntervalMs`（number，默认 2000，描述：状态轮询间隔（毫秒））
     - `agentPulse.enableMacNotification`（boolean，默认 true，描述：当 Agent 完成任务或等待人工确认时发送 macOS 系统通知）
     - `agentPulse.cpuActiveThreshold`（number，默认 12，描述：判定 Agent 处于思考/执行中的 CPU 占用率阈值（%））
     - `agentPulse.customProcessKeywords`（object，默认 `{ "cursor": "Cursor", "codex": "codex", "workbuddy": "Workbuddy", "doubao": "Doubao" }`，描述：各客户端的 macOS 进程匹配关键字（不区分大小写））
- scripts：
  - `"compile": "tsc -p ./"`
  - `"watch": "tsc -watch -p ./"`
- devDependencies：
  - `@types/node`: `^20.11.0`
  - `@types/vscode`: `^1.85.0`
  - `typescript`: `^5.3.3`

### 3.2 tsconfig.json

- target: `ES2022`
- module: `commonjs`
- lib: `["ES2022"]`
- outDir: `out`
- rootDir: `src`
- strict: true
- esModuleInterop: true
- skipLibCheck: true
- moduleResolution: `node`（保证 Node 与 VS Code 类型可被 `tsc` 解析）

## 4. 数据模型（src/types.ts）

```ts
export type AgentId = 'cursor' | 'codex' | 'workbuddy' | 'doubao';

export type AgentStatus =
  | 'running'           // 思考/执行中
  | 'waiting_approval'  // 等待人工确认 / 阻塞挂起
  | 'idle'              // 空闲待命
  | 'offline';          // 未启动

export interface AgentSnapshot {
  id: AgentId;
  displayName: string;       // Cursor / Codex CLI / Workbuddy / 豆包
  category: string;          // IDE Agent / 终端 Agent / 桌面助手
  status: AgentStatus;
  statusLabel: string;
  pidCount: number;
  cpuPercent: number;        // 保留 1 位小数
  memoryMB: number;          // MB，取整
  uptime: string;            // 如 "2小时15分" 或 "45分钟"
  lastActiveAt: number;      // Unix ms，0 表示无记录
  lastActiveText: string;    // "刚刚"、"15秒前"、"3分钟前"
  taskSummary: string;
  appName: string;           // macOS `open -a` 应用名
  dataDir: string;
  hasActiveNetwork: boolean;
}

export interface DashboardPayload {
  updatedAt: string;         // HH:mm:ss
  isMuted: boolean;
  summary: {
    running: number;
    waiting: number;
    idle: number;
    offline: number;
    totalCpu: number;
    totalMemoryMB: number;
  };
  agents: AgentSnapshot[];
}
```

通信消息：

- Webview → Extension：`{ command: 'focusApp' | 'openDir' | 'refresh' | 'toggleMute', agentId? }`
- Extension → Webview：`{ type: 'snapshot', payload: DashboardPayload }`

## 5. 底层探针与状态推断（macOS）

### 5.1 进程与网络探针（src/probes/processProbe.ts）

1. 单次进程快照：执行 `ps -axo pid,pcpu,rss,etime,comm,args`。
   - 排除探测命令自身（`ps -axo`、`lsof`、`osascript`、`grep`）。
   - 按关键字忽略大小写匹配四个 Agent：
     - cursor：匹配 `/Applications/Cursor.app`（或路径中的 `Cursor.app`），或进程名包含 `Cursor`。必须排除 `/System/` 与 `CursorUIViewService` 等 macOS 原生干扰项。
     - codex：命令行包含 `codex`。
     - workbuddy：包含配置中的 Workbuddy 关键字。
     - doubao：包含 `Doubao` 或 `豆包`，并支持自定义关键字。
   - 多个子进程聚合求和 `cpuPercent` 与 `memoryMB`（rss / 1024），取最长 `etime` 格式化为中文运行时长。
2. 网络活跃检测：仅当某 Agent 存在进程时，异步执行 `lsof -nP -iTCP:443 -sTCP:ESTABLISHED -a -p <PID列表>`，超时 800ms。有 `ESTABLISHED` 即视为正在与大模型 API 通信。

### 5.2 文件与任务摘要探针（src/probes/fileProbe.ts）

所有文件读取使用 try/catch，目录不存在时安全降级。

1. Cursor：`~/Library/Application Support/Cursor/User/workspaceStorage`
   - 找出最近修改的子目录，读取 `workspace.json` 得到项目文件夹名。
   - 摘要：`活跃工作区: <项目名>`；若无项目名但进程存在，显示 `IDE 运行中`。
2. Codex：`~/.codex`（扫描 `sessions` 或 `history.jsonl`）
   - 找到最新 `.jsonl`，读取最后 4KB，逆向解析最新一条包含用户指令或工具调用的 JSON 行。
   - `taskSummary` 截断至 60 字符。
   - 待确认识别：最新日志包含 `approval`、`waiting`、`confirm`，或文件修改停滞超过 8 秒但进程仍存活且非空闲，则 `isWaitingApproval = true`。
3. Workbuddy：`~/Library/Application Support/Workbuddy`
   - 递归 2 层，取最近修改的日志/缓存时间戳。目录不存在时仅依赖进程指标。
4. 豆包：`~/Library/Application Support/Doubao`
   - 检查最近修改时间。CPU 达到活跃阈值或存在 443 连接，且文件在 5 秒内有写入时，摘要为 `正在进行对话生成 / 处理任务`。

### 5.3 状态机（src/probes/aggregator.ts）

按优先级判定：

1. `offline`：`pidCount === 0`。
2. `waiting_approval`：
   - 命中 Codex 日志待确认标记；或
   - 此前为 `running`，随后文件写入停滞超过 10 秒且 CPU 降至 3% 以下，但 CLI 进程仍持有未结束交互会话。
3. `running`：
   - `cpuPercent >= cpuActiveThreshold`（默认 12）；或
   - 数据目录在最近 4 秒内有写入；或
   - 存在 443 `ESTABLISHED` 且 CPU > 5%。
4. `idle`：进程存活但不满足上述活跃条件。

等待确认的卡片在看板中置顶。

## 6. 中文看板 UI 与交互

### 6.1 看板（src/webview/dashboardHtml.ts）

- 使用 `--vscode-editor-background`、`--vscode-sideBar-background`、`--vscode-panel-border`、`--vscode-foreground` 等主题变量。
- 顶部：标题 `AgentPulse 本地监控台` + `HH:mm:ss`。
- 四格统计：运行中 `#10b981`、待确认 `#f59e0b`、空闲 `#64748b`、总 CPU/内存。
- 工具栏：`立即刷新`、`🔔 提醒已开启` / `🔕 已静音`。
- 卡片纵向响应式网格（窄屏单列，宽屏双列）。等待确认卡片使用琥珀色边框与脉冲呼吸灯，并视觉置顶。
- 每张卡片：
  1. 中文名称 + 分类标签 + 呼吸灯状态胶囊：`🟢 思考/执行中` / `🟡 等待确认` / `⚪ 空闲待命` / `⚫ 未启动`
  2. `CPU: xx% | 内存: xxx MB | 已运行: xx | 活跃: xx前`
  3. 等宽字体任务摘要
  4. `唤起窗口` 发送 `{ command: 'focusApp', agentId }`；`打开目录` 发送 `{ command: 'openDir', agentId }`

### 6.2 状态栏与防漏看通知（src/extension.ts）

- `StatusBarItem` 位于右下角（`StatusBarAlignment.Right`, `100`）。
- 文案：`$(pulse) 运行:2 | 待确认:1 | 空闲:1`；无运行且无待确认时为 `$(pulse) AgentPulse: 待命`。
- 点击执行 `agentPulse.dashboardView.focus`。
- 内存记录每个 Agent 的上一次状态。未静音时：
  - `running` → `waiting_approval`：警告 `⚠️ [名称] 正在等待你的人工确认！`，按钮 `立即查看`。
  - `running` → `idle`，且本次运行持续超过 6 秒：提示 `✅ [名称] 任务已执行完毕`。
- `enableMacNotification` 为 true 时，同步执行：

```bash
osascript -e 'display notification "..." with title "AgentPulse 监控提醒" sound name "Glass"'
```

- `唤起窗口`：`execFile('open', ['-a', appName])`。Codex 改为聚焦 Cursor 集成终端 `workbench.action.terminal.focus`（失败时再 `open -a Terminal`）。
- `打开目录`：`vscode.env.openExternal(vscode.Uri.file(dataDir))`。目录不存在时给出友好提示。

## 7. 验收清单

1. [x] 所有 `.ts` 文件与 `media/icon.svg`、`package.json`、`tsconfig.json`、`README.md` 均已落盘。
2. [x] 已运行 `npm install`。
3. [x] 已运行 `npm run compile`，`out/extension.js` 生成且无报错。
4. [x] 已打包 `agent-pulse-0.1.0.vsix`，并安装到本机 Cursor（`local.agent-pulse@0.1.0`）。

## 8. 实现交接（后续按反馈改功能）

`0.1.0` 是已安装的基线。下一轮只根据用户反馈改行为，不要重做脚手架，也不要引入 React、Vue、Vite、Webpack 或新的重型依赖。

已落地、且与原文略有差别的实现选择：

- 插件根目录就是工作区根目录，另有 `.vscode/launch.json` 与 `.vscode/tasks.json`，按 F5 调试。
- `tsconfig.json` 增加 `moduleResolution: node`，否则 `tsc` 无法解析 Node 与 VS Code 类型。
- `package.json` 含 `publisher: local`、`extensionKind: ["ui"]`，保证本机 UI 进程监控，并让 `vsce package` 可以打包。
- 看板 CSS 在 `--vscode-*` 变量之外提供深色兜底，窄屏单列、宽屏双列。
- 进程匹配以本机实测为准：Cursor 匹配 `Cursor.app` 及其 Helper，排除 `/System/` 与 `CursorUIViewService`；Codex 匹配命令行中的 `codex`（含 `~/.codex` 与 ChatGPT.app 内的 Codex）；Workbuddy 匹配 `WorkBuddy.app`；豆包匹配 `Doubao.app` 或「豆包」。
- Codex「文件停滞且非空闲」不会在 CPU 高于活跃阈值时盖过「思考/执行中」。CPU 低于 3%、文件停滞超过 10 秒、且仍有未结束工具会话时，才从运行中转入等待确认。
- 静音状态写入 `globalState` 键 `agentPulse.muted`。静音或勿扰时机器人不冒气泡，角标先不亮。
- 编辑器提示和 macOS 通知已经关掉。`emitNotice` 是空的。`notify-latch.json` 仍会被写，但不会再弹出任何提醒。不要把弹窗加回去。
- 看板不再放在活动栏侧边。命令和状态栏打开 Webview 面板后，执行 `workbench.action.moveEditorToNewWindow`，把看板移到只有编辑器的独立窗口。
- 每张客户端卡片下列出最近对话：标题、状态、最近活跃。Cursor 读 `conversation-search.db` 和 `~/.cursor/projects/*/agent-transcripts`。Codex 的标题来自 `~/.codex/session_index.jsonl`，在跑只认 `~/.codex/thread_history_1.sqlite` 的 `thread_turns.status = 'inProgress'`（侧边栏转圈）；进行中的 `lastActiveAt` 用这一回合的 `started_at`，结束后改用 `state_5.sqlite` 的 `updated_at_ms`。WorkBuddy 读 `~/.workbuddy/workbuddy.db` 的 `sessions`。本机状态实际是 `active` / `completed` / `error` / `archived`，没有 `working`；只有这一条自己的最近活动落在热窗口里才算在跑，完成很久的会话保持结束。豆包读聊天 IndexedDB 里最新的 `conversation-list-data-non-project-v2` 列表，顺序与侧边栏一致；这条索引没有可靠的逐条时间，最近活跃显示为无记录。应用处于等待确认时，最新一条会话标为等待确认。应用进程或配置目录在忙，不会把最新一条已经结束的对话再标成在跑。

- 桌面小伙伴：插件启动一个透明置顶窗口（`bin/pet-overlay`，源码是 `native/macos/PetOverlay.m`，用 `clang -fobjc-arc -framework Cocoa -framework WebKit` 编译后 ad-hoc 签名。这台机器没有 Xcode，Swift 编不过，不要改回 Swift）。页面是 `media/companion.html`，宿主是 `src/companion/petHost.ts`。机器人在主屏右下角，点开就是此刻概览（在跑 + 跑完未读，每条可点「知道了」），再点「打开同屏」进入此刻 / 一览。状态来自现有采集；勿扰 1 小时写入 `globalStorage/pet/dnd.json`，期间不再发系统提醒。点一条对话只 `open -a` 对应 App（Codex 聚焦终端），没有逐条深链。拖动贴边，位置记在 `globalStorage/pet/position.json`。
- 宠物的生命周期：`extensionKind` 是 `ui`，只有普通编辑器窗口会加载它。Agents 对话窗口的扩展宿主不加载第三方插件，在那里执行「重新加载窗口」不会启动机器人。多个普通窗口共用一只宠物，各自写 `globalStorage/pet/heartbeats/<pid>`；超过 12 秒没有新心跳，宠物自己退出。因此最后一个普通窗口关掉后机器人会消失，Agents 窗口留着也不算数。启动方式：`cursor --classic -n <项目目录>`。本机 CLI 不在 PATH，用 `/Applications/Cursor.app/Contents/Resources/app/bin/cursor`。
- 同屏小窗按住标题栏拖动，位移记在页面里的 `--wx` / `--wy`，关掉重开会回到居中。关闭按钮不参与拖动。
- 等待确认和任务完成不再调用 `showWarningMessage` / `showInformationMessage`，也不再 `display notification`。对话分在跑、跑完未读、已读。已读记在 `globalStorage/pet/reads.json`，只在机器人或看板里点「知道了」才写入；`lastActiveAt` 往后走了会重新变成未读。第一次见到的已结束对话先记成已读。跑完只冒一次气泡；没点知道了时，右上角的点一直亮、默认可闪，点开面板不会清掉。提醒开关在 `reminders.json`。右键暂停写入 `presence.json` 的 `paused`，机器人隐藏，状态栏显示「恢复机器人」，点它恢复；退出是 `stopped`，并关掉 overlay 进程。应用正在跑不会再套到最新一条已经结束的对话上。Codex 的在跑只认 `thread_history_1.sqlite` 里 `thread_turns.status = 'inProgress'`（侧边栏转圈那一条），不用会话文件的修改时间。豆包不再用配置目录的 mtime 判断执行中，也没有时间戳的对话不会继承「应用正在跑」。

重新安装：

```bash
npm run compile
clang -fobjc-arc -framework Cocoa -framework WebKit -o bin/pet-overlay native/macos/PetOverlay.m
codesign -s - --force bin/pet-overlay
npx @vscode/vsce package
/Applications/Cursor.app/Contents/Resources/app/bin/cursor --install-extension ./agent-pulse-0.1.0.vsix --force
```

覆盖安装后，在一个留着不关的普通编辑器窗口里重载，或用 `--classic -n` 新开一个。不要只重载 Agents 对话窗口。本机重载时输入法是搜狗拼音，命令面板要用 ABC 输入英文，完成后切回搜狗。不要归档这条对话。

2026-12-01 功能已经收口，带皮肤和活动提醒的 vsix 已覆盖安装。普通窗口的重载当天下午留给用户自己做，对话里没有确认重载成功。不要重做下面这些：

- 同屏只有此刻、一览。单击机器人就是此刻：在跑和跑完未读，每条有「知道了」，点了写入 `reads.json` 并标成已读。
- 跑完只冒一次气泡。没点知道了时，右上角的点一直亮。点开面板不会把点清掉。
- 右键暂停后机器人隐藏，Cursor 状态栏显示「恢复机器人」，点它恢复。退出也从这一项打开。
- Codex 的在跑等于侧边栏转圈。WorkBuddy 已经完成的会话不再因为应用还开着就被标成在跑。
- 皮肤六款，对应造型稿 `bot-design-options.html` 的 a–f：胶囊方头、圆球、竖胶囊、折纸方、双段塔、墨点。默认 `a`。选择记在 `globalStorage/pet/skin.json` 的 `{ id }`。右键「皮肤」，或此刻面板底部的「皮肤」。只换形态，眼睛（半睁 / 睁开 / 睁大 / 微笑 / 勿扰 / 闭合）和角标语义不变。纯 CSS，没有图片。
- 身体活动提醒和偶尔一句，记在 `globalStorage/pet/work.json`。宿主每 20 秒用 `ioreg -c IOHIDSystem` 读 `HIDIdleTime`（纳秒）。键盘或鼠标停满约 8 分钟，这一轮工作时长清零，下一次满一小时再提醒。人还在（闲置少于 3 分钟）且连续满 1 / 2 / 3 / 4 小时，各冒一次：起来走、看远处、活动肩膀、去倒水。句子短、平静、不催、不用感叹号，像贴在屏幕边上的一块鹅卵石。有对话在等你时不说俏皮话。俏皮话最早在加载 2 分钟后、连续活动 8 分钟后，之后大约 28 分钟一句，并且让开刚冒出来的任务气泡。提醒设置里「连续坐满一小时」和「偶尔说一句」可以单独关。勿扰、暂停、面板打开时都不说。任务气泡的开关不管这两句。

功能反馈这一轮已经收口。下一轮做开源和分发，读第 9 节，不要再按使用反馈改行为。豆包「刚生成完就变成未读」仍未做，没有新的证据不要改采集。

下一轮还没做、不要当成已经完成：

- 豆包仍不能按「这一条刚刚生成完」自动变成未读。列表在 `~/Library/Application Support/Doubao/Default/IndexedDB/chrome_doubao-chat_0.indexeddb.leveldb`，键是 `conversation-list-data-non-project-v2`。值是 V8 序列化对象，不是 JSON；标题是 UTF-16，`update_time` 有时是十进制字符串。`.ldb` 是压缩过的表，当前采集在有 `.log` 时不读 `.ldb`，只从最新 `.log` 末尾猜标题，`lastActiveAt` 固定为 0。因此已读一旦记下，豆包这条不会因为新回复而再次变成未读。
- `sdk_storage` 里的 `messages.db`、`im.db` 不是普通 SQLite，打不开，不要走那条路。
- 用户确认过的模型是：在跑、跑完、已读。已读只由机器人或看板里的点击产生。豆包若要自动区分「刚跑完」，需要先把这份列表按 LevelDB 序号读出最新值，再解出每条对话的 id、标题、`update_time`。`read` 字段名出现过，语义还没核对，不要直接当成已读。
- 真正的「正在生成」可能不在这条列表里。要在一次真实生成时看哪个键在持续增长，再决定要不要接。

## 9. 下一轮：开源，并按四个宿主各自的包格式分发

2026-12-01 下午用户要求结束这一轮对话，不归档。下一轮的目标是把 AgentPulse 做成开源项目，并同步准备 DeepSeek Harness、Cursor、Codex、WorkBuddy 的发布物。不要重做第 8 节已落地的行为，不要改豆包采集，不要引入 React、Vue、Vite、Webpack 或新的重型依赖。

工作区当时还不是 git 仓库。`package.json` 的 `publisher` 是 `local`，许可证是 MIT，打包时用了 `--allow-missing-repository`。公开之前先定仓库地址和发布者标识，再改 `publisher` 与 `repository`。密钥、令牌、本机路径不要进仓库。`bin/pet-overlay` 是本机 ad-hoc 签名的 macOS 二进制，公开仓库以源码和编译命令为准。

四个市场不是同一种包。不要把 `agent-pulse-0.1.0.vsix` 原样投到后三个市场。

- Cursor：扩展面板走 Open VSX（`open-vsx.org`），不是微软 Marketplace。需要 Eclipse 账号、Publisher Agreement、命名空间和访问令牌，再用 `ovsx` 发布。现有 VSIX 是这一路的包。发布者不能继续叫 `local`。
- Codex：公开目录是 ChatGPT 与 Codex 共用的插件目录，包是带 `plugin.json` 的 ZIP（技能、MCP，或两者），上传后要过检查和审核。不经审核就能分发的做法是仓库里的 `.agents/plugins/marketplace.json`，用 `codex plugin marketplace add` 安装。桌面机器人和采集逻辑不能原样当成一个 Codex 插件。
- WorkBuddy：入口是开放平台 `open.workbuddy.cn`。市场上的「插件」是技能（`SKILL.md`）、专家（`plugin.json`）或连接器（HTTPS MCP），要开发者认证后提交审核。这和本机 WorkBuddy 应用被 AgentPulse 监控是两回事。个人认证做不了 Buddy 应用。
- DeepSeek Harness：插件是另一套运行时，入口是 `apply(ctx)`，用 npm 包或 git 地址安装。官方插件市场当时还没上线；能做的是公开仓库（话题 `dsh-plugin`）、一份 HTTPS 插件索引，或社区索引。不要把它写成已经能上官方市场。

下一轮先写出分发对照：哪些逻辑可以共用（状态模型和各端采集），哪些必须按宿主重做（macOS 透明窗口只属于 Cursor 这条线）。对照写清之前不要注册账号、不要上传、不要为了“四个市场各有一份”复制四套源码。需要用户本人完成的只有账号、认证和最终点击发布。

2026-12-01 下午这一轮已经按上面的边界做完，没有注册、没有上传、没有复制四套源码，也没有改豆包采集：

- 对照写在 `DISTRIBUTION.md`。
- 共用采集仍在 `src/probes/`。一次性文本快照是 `src/collect.ts`，命令是 `npm run snapshot`。Cursor 扩展自己的轮询、已读和机器人没有改走这条命令。
- DeepSeek Harness 作为第五个监控对象：`AgentId` 是 `harness`。进程只认 `DeepSeek Harness.app`，避免把路径里带 `deepseek_harness` 的 Cursor agent worker 算进来。对话标题读 `~/.dsh/storages/session_projcache/sessions/*.json` 的 `record.rows.title.val`，时间用该文件和 `~/.dsh/sessions/<项目>/<id>/session*.jsonl.zstd` 的修改时间。不读 `.credentials.yaml`，不解开压缩会话。
- Cursor 发布物是 Open VSX 的 VSIX。`publisher` 已改为 `mingmingde5106`，仓库地址是 `https://github.com/mingmingde5106/agent-pulse.git`。本机旧安装 `local.agent-pulse` 不会被这个公开 ID 覆盖。
- Codex 走 `.agents/plugins/marketplace.json`，插件在 `plugins/agent-pulse/`（技能 + stdio MCP）。
- WorkBuddy 走 `distrib/workbuddy/skill/` 这一份技能。没有做专家包，也没有做 HTTPS 连接器。
- DeepSeek Harness 插件入口是 `distrib/deepseek/index.mjs` 的 `apply(ctx)`，补丁是 `distrib/deepseek/cordis.patch.yml`。`distrib/deepseek/index.json` 只是一份可放到 HTTPS 的索引，官方市场仍未作为发布渠道。
- `bin/pet-overlay` 已写入 `.gitignore`。公开仓库以 `native/macos/PetOverlay.m` 和 SPEC 第 8 节的编译命令为准。
