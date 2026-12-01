import { spawn } from 'node:child_process';
import { existsSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));

export const name = 'agent-pulse';
export const inject = ['tools'];

export function apply(ctx) {
  void register(ctx);
}

async function register(ctx) {
  try {
    const tool = await define();
    ctx.tools.register(tool);
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    process.stderr.write(`[agent-pulse] 工具没有注册：${message}\n`);
  }
}

async function define() {
  const body = {
    name: 'agent_pulse_status',
    description: '读取本机 AgentPulse 快照：Cursor、Codex、WorkBuddy、豆包、DeepSeek Harness 是否在跑、是否在等确认，以及最近对话标题。没有参数。不会打开 macOS 透明窗口。',
    parameters: {},
    timeoutMs: 8000,
    output: {
      schema: { type: 'string' },
      render(_args, value) {
        return [{ type: 'text', text: String(value) }];
      },
    },
    async execute() {
      return readStatus();
    },
  };
  try {
    const tools = await import('@deepseek-ai/dsh-tools');
    if (typeof tools.defineTool === 'function') {
      return tools.defineTool(body);
    }
  } catch {
    // 宿主没把这个包放在可解析路径上时，退回普通对象。
  }
  return body;
}

function readStatus() {
  const collect = findCollect();
  if (!collect) {
    return '还没有 out/collect.js。在 AgentPulse 仓库里执行 npm run compile，或设置 AGENT_PULSE_ROOT。';
  }
  return new Promise((resolve) => {
    const child = spawn(process.execPath, [collect, '--text'], { stdio: ['ignore', 'pipe', 'pipe'] });
    let out = '';
    let err = '';
    const timer = setTimeout(() => {
      child.kill();
      resolve('采集超时');
    }, 8000);
    child.stdout.on('data', (chunk) => {
      out += chunk;
    });
    child.stderr.on('data', (chunk) => {
      err += chunk;
    });
    child.on('close', (code) => {
      clearTimeout(timer);
      if (code !== 0) {
        resolve(err.trim() || `采集退出 ${code}`);
        return;
      }
      resolve(out.trim() || '没有采集到状态');
    });
  });
}

function findCollect() {
  const fromEnv = process.env.AGENT_PULSE_ROOT?.trim();
  const candidates = [];
  if (fromEnv) {
    candidates.push(path.join(fromEnv, 'out', 'collect.js'));
  }
  candidates.push(path.resolve(here, '..', '..', 'out', 'collect.js'));
  return candidates.find((file) => existsSync(file)) || '';
}
