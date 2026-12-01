---
name: agent-pulse-status
description: 读取本机 AgentPulse 快照。当用户询问 Cursor、Codex、WorkBuddy、豆包或 DeepSeek Harness 是否在跑、是否在等确认、最近对话是什么时使用。
---

# 读取本机 Agent 状态

这个技能只读取状态。它不会画出 macOS 透明窗口，也不会代替 Cursor 扩展里的桌面机器人。

1. 优先调用 MCP 工具 `agent_pulse_status`。
2. 工具不可用时，在 AgentPulse 仓库根目录执行 `node scripts/snapshot.js --text`。仓库不在当前目录时，先设置 `AGENT_PULSE_ROOT` 再执行同一条命令。
3. 若提示还没有 `out/collect.js`，先在仓库里执行 `npm run compile`，然后重试一次。
4. 按采集结果原样说明每个客户端的状态和最近对话。采集失败时说明失败原因，不要编造状态。
5. 不要读取 `~/.dsh/.credentials.yaml`，也不要打开会话正文。
