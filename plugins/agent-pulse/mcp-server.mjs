import { spawn } from 'node:child_process';
import { existsSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));

function send(message) {
  const body = Buffer.from(JSON.stringify(message), 'utf8');
  process.stdout.write(`Content-Length: ${body.length}\r\n\r\n`);
  process.stdout.write(body);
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

function snapshotText() {
  const collect = findCollect();
  if (!collect) {
    return Promise.resolve('还没有 out/collect.js。在 AgentPulse 仓库里执行 npm run compile，或设置 AGENT_PULSE_ROOT。');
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

const tool = {
  name: 'agent_pulse_status',
  description: '读取本机 Cursor、Codex、WorkBuddy、豆包和 DeepSeek Harness 的运行状态与最近对话。',
  inputSchema: {
    type: 'object',
    properties: {},
    additionalProperties: false,
  },
};

async function handle(message) {
  if (!message || message.jsonrpc !== '2.0') {
    return;
  }
  if (message.method === 'notifications/initialized' || message.id === undefined) {
    return;
  }
  if (message.method === 'initialize') {
    send({
      jsonrpc: '2.0',
      id: message.id,
      result: {
        protocolVersion: message.params?.protocolVersion || '2024-11-05',
        capabilities: { tools: {} },
        serverInfo: { name: 'agent-pulse', version: '0.1.0' },
      },
    });
    return;
  }
  if (message.method === 'tools/list') {
    send({ jsonrpc: '2.0', id: message.id, result: { tools: [tool] } });
    return;
  }
  if (message.method === 'tools/call') {
    const text = await snapshotText();
    send({
      jsonrpc: '2.0',
      id: message.id,
      result: { content: [{ type: 'text', text }] },
    });
    return;
  }
  if (message.method === 'ping') {
    send({ jsonrpc: '2.0', id: message.id, result: {} });
    return;
  }
  send({
    jsonrpc: '2.0',
    id: message.id,
    error: { code: -32601, message: 'Method not found' },
  });
}

let buffer = Buffer.alloc(0);
process.stdin.on('data', (chunk) => {
  buffer = Buffer.concat([buffer, chunk]);
  for (;;) {
    const headerEnd = buffer.indexOf('\r\n\r\n');
    if (headerEnd < 0) {
      return;
    }
    const header = buffer.slice(0, headerEnd).toString('utf8');
    const match = /Content-Length:\s*(\d+)/i.exec(header);
    if (!match) {
      buffer = buffer.slice(headerEnd + 4);
      continue;
    }
    const length = Number(match[1]);
    const start = headerEnd + 4;
    if (buffer.length < start + length) {
      return;
    }
    const body = buffer.slice(start, start + length).toString('utf8');
    buffer = buffer.slice(start + length);
    try {
      void handle(JSON.parse(body));
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      process.stderr.write(`[agent-pulse] ${message}\n`);
    }
  }
});
