# 换一台 Mac

这份说明给下一台开发机。仓库地址：https://github.com/mingmingde5106/agent-pulse ，分支 `main`。产品说明在 [README.md](README.md)，开发约定在 [AGENTS.md](AGENTS.md)。

私人迁移包不在 git 里。2026-12-08 这一次的包名是 `agent-pulse-migrate-2026-12-08.zip`，放在两台 Mac 共用的 WPS 共享文件夹。包里的 `MANIFEST.md` 写着每个文件在新 Mac 上的恢复路径。

## 先装这些

- macOS
- Cursor 或 VS Code `^1.85.0`
- Node.js 20 及以上，以及 npm
- Xcode Command Line Tools（提供 `clang`）
- 系统自带的 `/usr/bin/sqlite3`。采集在打不开 Node 内置 `node:sqlite` 时用它只读查询，不需要另装数据库服务

编写这份说明时，开发机是 Node.js 24.14.1、npm 11.11.0、Apple clang 16、sqlite 3.43.2。

GitHub 账号是 `mingmingde5106`。在新 Mac 上新建一对 ed25519 密钥，把公钥加到这个账号。私钥自己保管，不要放进仓库，也不要放进 WPS 共享文件夹。远程使用 SSH：

```bash
git clone git@github.com:mingmingde5106/agent-pulse.git
```

目录可以自定。沿用旧机器时，仓库在 `~/Documents/11.agent-dash-board`。

普通 `git push` 若在 SSH 握手阶段超时，先看 `github.com` 是不是被解析进了 `28.0.0.0/8`。是的话，用 DNS over HTTPS 查 `ssh.github.com` 的 A 记录，确认主机密钥指纹是 `SHA256:+DiY3wvvV6TuJJhbpZisF/zLDA0zPMSvHdkr4UvCOqU`，然后只对这一次推送指定 443 端口，不要改 git config：

```bash
GIT_SSH_COMMAND='ssh -p 443 -o HostName=<ssh.github.com 的当前地址> -o HostKeyAlias=ssh.github.com' git push origin main
```

## 编译并让机器人出现

在仓库根目录执行安装脚本。它会安装依赖、编译、在这台 Mac 上签名透明窗口、打成 VSIX 并装进 Cursor 或 VS Code，然后打开一个普通编辑器窗口。加上 `--no-launch` 时不打开窗口。这条只安装带桌面机器人的编辑器扩展。

```bash
./scripts/install-macos.sh
```

脚本会依次找 `cursor`、`/Applications/Cursor.app` 和 VS Code 的命令行。应用包不叫 `Cursor.app` 时，用那个包里的 `Contents/Resources/app/bin/cursor`。这台已经接手的机器上，实际路径写在 `~/.cursor/skills/publish-accounts/SKILL.md`，不写进公开仓库。安装和重载都在**普通编辑器窗口**里做。Agents 对话窗口重载不会把机器人调出来。

要自己分步做时，命令就是脚本里的这几步：

```bash
npm install
npm run compile
node scripts/check-skins.js
clang -fobjc-arc -framework Cocoa -framework WebKit -o bin/pet-overlay native/macos/PetOverlay.m
codesign -s - --force bin/pet-overlay
npx @vscode/vsce package
/Applications/Cursor.app/Contents/Resources/app/bin/cursor --install-extension ./agent-pulse-0.1.0.vsix --force
/Applications/Cursor.app/Contents/Resources/app/bin/cursor --classic -n .
```

`node scripts/check-skins.js` 核对 `media/skins.js` 和 `src/companion/skinIds.ts` 是同一份 35 款皮肤。GitHub Actions 也会跑它。

也可以不打包，直接用 Cursor 打开仓库后按 **F5**。调试行为和已安装扩展是两条路径。比较差异时用 F5，不必先覆盖已经装上的版本。

装好后执行 **Developer: Reload Window**。这个普通窗口要留着。关掉最后一个加载了本扩展的窗口后，大约 12 秒机器人会自己退出。

本机以前装过的 `local.agent-pulse` 是另一个扩展。仓库里的 publisher 是 `mingmingde5106`，新机器上的扩展 ID 是 `mingmingde5106.agent-pulse`。不要把旧机器 `~/.cursor/extensions/local.agent-pulse-0.1.0` 整份拷过来：那份安装包旧于当前源码，里面的 `bin/pet-overlay` 也是在旧 Mac 上 ad-hoc 签名的。

## 恢复本机偏好

完全退出 Cursor 之后，再把迁移包里的状态放进新目录：

```text
~/Library/Application Support/Cursor/User/globalStorage/mingmingde5106.agent-pulse/pet/
```

包内 `restore-state.sh` 会复制皮肤、提醒和已读账本。屏幕坐标默认不恢复。旧机器上的位置是 `{x: 2477, y: 1354}`，对应那台机器当时的屏幕；新屏幕对不上时，机器人会停在画面外面。确认显示器布局相同之后，才用 `RESTORE_POSITION=1 ./restore-state.sh`。

`pet.json`、心跳、pid 和 `overlay.log` 不恢复。程序下次启动会自己写新的本机地址和口令。

Cursor 的用户设置里没有改过 `agentPulse.*`，新机器保持 `package.json` 里的默认值即可。

同一份包里还有接手开发用的 Cursor 规则，恢复到：

| 包内路径 | 新 Mac 路径 |
| :--- | :--- |
| `cursor/rules/publish-accounts.mdc` | `~/.cursor/rules/publish-accounts.mdc` |
| `cursor/skills/publish-accounts/SKILL.md` | `~/.cursor/skills/publish-accounts/SKILL.md` |

规则里的本机目录若仍是旧路径，改成新仓库所在的目录后再用。

## 密钥要自己配

迁移包和仓库都不含明文密钥。

| 项目 | 新 Mac 上怎么做 |
| :--- | :--- |
| GitHub SSH | 新建密钥，公钥加到 `mingmingde5106`。不要复制旧私钥进共享文件夹 |
| Open VSX 令牌 | 只有在明确要发扩展时才需要。放进当次环境变量，用完不落仓库。没有这份要求时不要发版 |
| `pet.json` 里的口令 | 不迁移。扩展每次自己生成 |
| `~/.npmrc` | 旧机器上只有 `prefix=~/.npm-global`，不是令牌。新机器自己的 npm 前缀不用搬 |
| `.env`、`credentials.yaml`、证书 | 这个仓库里没有。DeepSeek Harness 的 `~/.dsh/.credentials.yaml` 也不要打包 |

## 不要搬的文件

这些在新机器上重新生成：

- `node_modules/`、`out/`、`*.vsix`
- `bin/pet-overlay`
- `pet/work.json`、`pet/dnd.json`、`pet/presence.json`、`notify-latch.json`。当前勿扰是关闭，在席状态是运行，和程序默认一致
- 编辑器的 `workspaceStorage`。里面只有工作区路径

这些不要放进迁移包，也不要直接复制正在写入的数据库。AgentPulse 没有自己的库。下面这些属于别的客户端，体积大，而且可能含有对话内容。新 Mac 上装好对应应用之后，它们会自己产生。AgentPulse 只读它们：

| 客户端数据 | 旧机器上的位置 | 2026-12-08 大约体积 |
| :--- | :--- | :--- |
| Codex | `~/.codex`，含 `state_5.sqlite`、`thread_history_1.sqlite`、`session_index.jsonl` | 1.0G |
| WorkBuddy 数据库 | `~/.workbuddy/workbuddy.db` | 5.1M，当天仍在写入 |
| WorkBuddy 应用支持目录 | `~/Library/Application Support/Workbuddy` | 68K |
| 豆包 | `~/Library/Application Support/Doubao` | 1.9G |
| DeepSeek Harness | `~/.dsh` | 395M |
| Cursor 工作区存储 | `~/Library/Application Support/Cursor/User/workspaceStorage` | 13M |
| Cursor 对话索引 | `~/Library/Application Support/Cursor/User/globalStorage/conversation-search.db` | 7.0M |

如果以后确实要带走某一份 SQLite，在源应用停止写入之后执行 `sqlite3 <库> ".backup '<目标文件>'"`，不要在文件正在被写入时用 `cp`。这次迁移没有带走上面任何一份库。

`~/.cursor/skills` 和 `~/.agents/skills` 里除 `publish-accounts` 以外的技能，不属于 AgentPulse 的运行数据，这次没有打包。

## 已经接手的开发机

2026-12-08 这次迁移已经完成。同一天，桌面机器人换成 `media/skins.js` 里的六套主题、共 35 款，分享安装改成仓库里的 `scripts/install-macos.sh`，这两项都在 `main` 上。继续开发时不要重做克隆、安装依赖、编译签名、恢复状态、生成密钥，也不要重做皮肤目录或安装脚本。

本机仓库目录、Node 安装位置、编辑器实际路径、当前皮肤、屏幕范围，以及 SSH 公钥是否已经加到 GitHub，写在 `~/.cursor/skills/publish-accounts/SKILL.md` 的 AgentPulse 一节。这些属于这台 Mac，不写进公开仓库。某个客户端没安装时，卡片显示未启动，不表示接手失败。发给别人时给仓库链接，让对方自己跑安装脚本。不要把本机的 `globalStorage` 或 ad-hoc 签名的 `bin/pet-overlay` 发给对方。

之后的开发对话只写这一次要改的行为。

## 接手后先确认

1. `npm run compile` 和 `node scripts/check-skins.js` 通过。
2. `bin/pet-overlay` 是在这台 Mac 上刚刚编译并签名的。
3. 普通编辑器窗口里能看到机器人，皮肤是 `skin.json` 里的那一款。旧的 `a` 到 `j` 会在启动时写成新 id，其中 `e` 变成 `duo`（双段）。已经写成新 id 之后，不要再改回去。
4. 提醒里呼吸灯和等待数量是关的，气泡是开的。久坐提醒和偶尔说一句在旧账本里没有记录，当前源码会按默认打开。
5. `git status` 干净，`git rev-parse HEAD` 与 `origin/main` 相同。
6. 五个客户端没装全时，对应卡片显示未启动。这不表示迁移失败。
