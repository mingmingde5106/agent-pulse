---
name: agent-pulse-status
display_name: 本地 Agent 状态
display_name_en: Local Agent Status
description: 读取本机 AgentPulse 对 Cursor、Codex、WorkBuddy、豆包和 DeepSeek Harness 的状态。当用户询问这些客户端是否在跑、是否在等确认、最近对话是什么时使用。
description_zh: 读取本机五个 Agent 客户端的运行状态和最近对话
description_en: Read local status for Cursor, Codex, WorkBuddy, Doubao, and DeepSeek Harness
version: 0.1.0
author: AgentPulse
---

# 读取本机 Agent 状态

这是给 WorkBuddy 开放平台的技能包。它和「本机 WorkBuddy 被 AgentPulse 监控」不是同一件事。这里没有 macOS 透明窗口。

1. 在装有 AgentPulse 源码的机器上执行 `node scripts/snapshot.js --text`。当前目录不是仓库时，设置 `AGENT_PULSE_ROOT` 为仓库根目录后再执行。技能目录里的 `scripts/snapshot.js` 做的是同一件事。
2. 若提示还没有 `out/collect.js`，先在仓库里执行 `npm run compile`，然后重试一次。
3. 按输出说明每个客户端的状态和最近对话。命令失败时说明原因，不要编造状态。
4. 不要读取 `~/.dsh/.credentials.yaml`，也不要打开会话正文。

上传时，压缩包根目录就是本文件和 `scripts/`，不要再套一层目录。个人认证可以提交技能。专家包还要你自己的头像、行业分类和双语文案；连接器要一个你自己的 HTTPS MCP。这两样不要用这份技能包冒充。
