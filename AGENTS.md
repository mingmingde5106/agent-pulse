# 开发规则

改这个仓库时按下面做。产品行为以 [README.md](README.md) 为准，四个包装的边界以 [DISTRIBUTION.md](DISTRIBUTION.md) 为准。换一台 Mac 的步骤在 [HANDOFF.md](HANDOFF.md)。上线前要点过的界面在 [agent.md](agent.md)。

## 改代码

监控逻辑只有一套，在 `src/probes/`。Cursor 扩展、Codex 插件、WorkBuddy 技能、DeepSeek Harness 插件都调用它。不要把采集复制成四份，也不要为了另一个宿主再养一只桌面机器人。

桌面透明窗口只属于 Cursor。macOS 的源码是 `native/macos/PetOverlay.m`，Windows 的源码是 `native/windows/PetOverlay.cs`。两边加载同一个页面 `media/companion.html`。不要为 Windows 改这个页面。

操作系统的判断只放在 `src/host.ts`。数据目录、透明窗口和 sqlite3 的位置、唤起应用的命令都从那里取。`src/` 里别的文件不要再判断 `process.platform`。Windows 的路径用 `path.win32` 拼，所以 `node scripts/check-host.js` 在 Mac 上也能检查 Windows 的结果。

Windows 采样只有一个常驻的 `powershell.exe`，见 `src/winShell.ts`。脚本和解析在 `src/probes/winProcess.ts`。不要每次轮询新开 PowerShell，也不要改用 `netstat`。

`PetOverlay.cs` 只能写 C# 5，因为 Windows 自带的 `csc.exe` 只认到 C# 5。不能用 `?.`、`$"..."`、`nameof` 和 `=>` 写的成员。

用户没点名要改豆包时，不要改豆包的读取方式。没点名要发版时，不要升 `package.json` 的版本号，不要上传 Open VSX。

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

## 不放进仓库

- `bin/`：macOS 的 `bin/pet-overlay` 是本机 ad-hoc 签名的二进制，克隆后按 [HANDOFF.md](HANDOFF.md) 自己编译。Windows 的 `bin\win32\` 由 `scripts/install-windows.ps1` 编译和下载。
- `.cache/`：Windows 安装脚本下载的 WebView2 SDK 和 sqlite3 压缩包。
- `node_modules/`、`out/`、`*.vsix`、`*.log`。
- `.env`、密钥、令牌、`credentials.json`、`credentials.yaml`、`*.pem`、`*.key`。
- 扩展 globalStorage 里的皮肤、已读、提醒、位置。那是这台电脑的运行状态。
- 迁移用的私人压缩包。

发布用的 Open VSX 令牌只留在当次环境变量或本机登录状态里，不写进仓库，不写进提交说明。

## 本机状态

扩展把自己的偏好写在 Cursor 的 `globalStorage/<publisher>.agent-pulse/pet/`。仓库里的 publisher 是 `mingmingde5106`，所以新安装的目录名是 `mingmingde5106.agent-pulse`。Windows 上这个目录在 `%APPDATA%\Cursor\User\globalStorage\` 下面。

旧安装包的 publisher 曾经是 `local`，目录名是 `local.agent-pulse`。公开包不会覆盖那个旧扩展。

这些文件由程序自己读写：

| 文件 | 内容 |
| :--- | :--- |
| `pet/skin.json` | 皮肤 id，见 `media/skins.js`。旧的 `a` 到 `j` 会在下次启动时写成对应的新 id |
| `pet/reminders.json` | 角标、气泡、久坐、冷笑话、各平台开关 |
| `pet/reads.json` | 已读账本。缺这个文件时，第一次见到的已结束对话会先记成已读 |
| `pet/position.json` | 窗口坐标，跟当时的屏幕布局绑在一起 |
| `pet/presence.json` | `running`、`paused` 或 `stopped` |
| `pet/dnd.json` | 勿扰截止时间 |
| `pet/work.json` | 久坐计时 |
| `pet/pet.json` | 本机回环地址和当次口令，每次启动自己写 |
| `pet/overlay.log`、`pet/heartbeats/`、`pet/helper.pid` | 运行痕迹 |
| `pet/overlay/` | 仅 Windows。透明窗口程序的副本，按大小和修改时间分目录。运行中的 exe 会被 Windows 锁住，所以重装时不会覆盖正在运行的那份 |
| `pet/webview2/` | 仅 Windows。WebView2 的浏览器数据 |

`pet.json`、心跳、pid、日志、`pet/overlay/` 和 `pet/webview2/` 不要拷去别的机器。

AgentPulse 不拥有数据库。它只读各客户端已经存在的目录和数据库，用来显示状态和标题。那些库属于 Cursor、Codex、WorkBuddy、豆包和 DeepSeek Harness。

## 编译和查看

```bash
npm install
npm run compile
```

用 Cursor 打开仓库，在普通编辑器窗口按 **F5**。调试配置会先监视编译，再打开扩展开发主机。Agents 对话窗口不会加载这个扩展。

改了 `native/macos/PetOverlay.m` 之后：

```bash
clang -fobjc-arc -framework Cocoa -framework WebKit -o bin/pet-overlay native/macos/PetOverlay.m
codesign -s - --force bin/pet-overlay
```

在 Windows 上改了 `native/windows/PetOverlay.cs` 之后：

```powershell
powershell -NoProfile -ExecutionPolicy Bypass -File .\scripts\install-windows.ps1 -BuildOnly
```

Mac 上编译不了 `PetOverlay.cs`。CI 的 `windows` 任务会编译它，并跑 `node scripts/check-host.js`。

需要 macOS 或 Windows 11、Cursor 或 VS Code `^1.85.0`、Node.js 20 及以上。其它系统上扩展能打开，进程列表为空。

改了路径、进程解析或唤起命令之后跑 `node scripts/check-host.js`。它在任何系统上都检查两套系统的结果。在 Windows 上，它还会实际启动常驻的 PowerShell 采样。

上线前把 [agent.md](agent.md) 里的路径按真实点击走完。页面被裁切、按钮没有反应、文字挤换行，都算没通过。

## 提交和发布

源码改完就提交并推到 `main`：`git@github.com:mingmingde5106/agent-pulse.git`。提交说明写这次代码或文档自己的变化。

单次提交不要改 git config。作者和提交者都用环境变量：`GIT_AUTHOR_NAME=mingmingde5106`，`GIT_AUTHOR_EMAIL=37437515+mingmingde5106@users.noreply.github.com`，`GIT_COMMITTER_NAME` 和 `GIT_COMMITTER_EMAIL` 用同样两个值。

推送走 SSH。不要改系统 DNS。若 `github.com` 被解析到 `28.0.0.0/8`，用 DNS over HTTPS 查 `ssh.github.com` 的当前地址，走 443 端口。主机密钥要对上 GitHub 公布的 Ed25519 指纹 `SHA256:+DiY3wvvV6TuJJhbpZisF/zLDA0zPMSvHdkr4UvCOqU`。命令写法在 [HANDOFF.md](HANDOFF.md)。

四个平台仍是四种包。不要把 Cursor 的 vsix 拿去当 Codex、WorkBuddy 或 DeepSeek Harness 的包。仓库话题 `dsh-plugin` 已经加上。

本机若有 `~/.cursor/skills/publish-accounts/SKILL.md`，改这个仓库或发布时先读它。仓库目录、Node 位置、编辑器实际路径和 SSH 是否已配好都写在那里。密码、令牌、证件号不要向用户索取，也不要写进仓库或对话。

开发对话只写这一次要改的行为。常驻约定以本文为准，不在提示词里重复。结束对话时不要归档。
