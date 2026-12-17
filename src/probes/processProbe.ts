import { execFile } from 'child_process';
import { HOST } from '../host';
import {
  AGENT_IDS,
  AgentId,
  ProcessAggregate,
} from '../types';
import { sharedWinShell } from '../winShell';
import { WinSample, parseWinSample, toParsedProcesses } from './winProcess';

const WIN_SAMPLE_TIMEOUT_MS = 8000;

export interface ParsedProcess {
  pid: number;
  cpu: number;
  rssKb: number;
  etime: string;
  command: string;
}

export interface ElapsedTime {
  seconds: number;
  text: string;
}

const DEFAULT_KEYWORDS: Record<AgentId, string> = {
  cursor: 'Cursor',
  codex: 'codex',
  workbuddy: 'Workbuddy',
  doubao: 'Doubao',
  harness: 'DeepSeek Harness',
};

export function emptyProcess(): ProcessAggregate {
  return {
    pidCount: 0,
    pids: [],
    cpuPercent: 0,
    memoryMB: 0,
    uptime: '—',
    uptimeSeconds: 0,
    hasActiveNetwork: false,
  };
}

export function parsePsOutput(stdout: string): ParsedProcess[] {
  const rows: ParsedProcess[] = [];
  for (const line of stdout.split(/\n/)) {
    const parsed = parsePsLine(line);
    if (parsed) {
      rows.push(parsed);
    }
  }
  return rows;
}

export function parsePsLine(line: string): ParsedProcess | null {
  const trimmed = line.trim();
  if (!trimmed) {
    return null;
  }
  const match = /^(\d+)\s+([0-9.]+)\s+(\d+)\s+(\S+)\s+([\s\S]+)$/.exec(trimmed);
  if (!match) {
    return null;
  }
  const etime = match[4];
  const command = match[5].trim();
  if (!/^(\d+-)?\d+:\d{2}(:\d{2})?$/.test(etime) || !command || isProbeCommand(command)) {
    return null;
  }
  const pid = Number(match[1]);
  const cpu = Number(match[2]);
  const rssKb = Number(match[3]);
  if (!Number.isFinite(pid) || !Number.isFinite(cpu) || !Number.isFinite(rssKb)) {
    return null;
  }
  return { pid, cpu, rssKb, etime, command };
}

export function formatElapsed(etime: string): ElapsedTime {
  let days = 0;
  let clock = etime;
  const dayParts = etime.split('-');
  if (dayParts.length === 2) {
    days = Number(dayParts[0]) || 0;
    clock = dayParts[1] || '';
  }
  const parts = clock.split(':').map((part) => Number(part) || 0);
  let hours = 0;
  let minutes = 0;
  let seconds = 0;
  if (parts.length === 3) {
    hours = parts[0] || 0;
    minutes = parts[1] || 0;
    seconds = parts[2] || 0;
  } else if (parts.length === 2) {
    minutes = parts[0] || 0;
    seconds = parts[1] || 0;
  }
  const totalSeconds = ((days * 24 + hours) * 60 + minutes) * 60 + seconds;
  let text: string;
  if (days > 0) {
    text = `${days}天${hours}小时`;
  } else if (hours > 0) {
    text = `${hours}小时${minutes}分`;
  } else if (minutes > 0) {
    text = `${minutes}分钟`;
  } else {
    text = `${seconds}秒`;
  }
  return { seconds: totalSeconds, text };
}

export function classifyCommand(command: string, keywords: Partial<Record<AgentId, string>>): AgentId | null {
  const resolved = resolveKeywords(keywords);
  const lower = command.toLowerCase().replace(/\\/g, '/');
  if (
    lower.includes('/system/')
    || lower.includes('com.apple.')
    || lower.includes('cursoruiviewservice')
    || lower.includes('/windows/system32/')
    || lower.includes('/windows/syswow64/')
  ) {
    return null;
  }
  if (lower.includes('/cursor.app/') || lower.includes('cursor.app/contents') || lower.includes('/cursor.exe')) {
    return 'cursor';
  }
  if (isHarnessApp(lower)) {
    return 'harness';
  }
  if (includesKeyword(lower, resolved.codex)) {
    return 'codex';
  }
  if (includesKeyword(lower, resolved.workbuddy)) {
    return 'workbuddy';
  }
  if (includesKeyword(lower, resolved.doubao) || lower.includes('doubao') || command.includes('豆包')) {
    return 'doubao';
  }
  if (isCursorProcessName(command, resolved.cursor)) {
    return 'cursor';
  }
  if (isHarnessKeyword(lower, resolved.harness)) {
    return 'harness';
  }
  return null;
}

export async function probeProcesses(
  keywords: Partial<Record<AgentId, string>>
): Promise<Record<AgentId, ProcessAggregate>> {
  const result = blankProcesses();
  const sample = await sampleHost();
  if (!sample) {
    return result;
  }
  for (const parsed of sample.rows) {
    const agentId = classifyCommand(parsed.command, keywords);
    if (!agentId) {
      continue;
    }
    absorb(result[agentId], parsed);
  }
  for (const id of AGENT_IDS) {
    finalize(result[id]);
  }
  await Promise.all(
    AGENT_IDS.map(async (id) => {
      if (result[id].pidCount === 0) {
        return;
      }
      result[id].hasActiveNetwork = await sample.established443(result[id].pids);
    })
  );
  return result;
}

interface HostSample {
  rows: ParsedProcess[];
  established443(pids: readonly number[]): Promise<boolean>;
}

function sampleHost(): Promise<HostSample | null> {
  switch (HOST.os) {
    case 'darwin':
      return sampleMac();
    case 'win32':
      return sampleWindows();
    case 'other':
      return Promise.resolve(null);
  }
}

async function sampleMac(): Promise<HostSample> {
  const stdout = await runCommand('ps', ['-axo', 'pid,pcpu,rss,etime,comm,args'], 5000);
  if (!stdout.trim()) {
    throw new Error('ps 未返回进程列表');
  }
  return { rows: parsePsOutput(stdout), established443: detectNetwork };
}

let lastWinSample: WinSample | undefined;

async function sampleWindows(): Promise<HostSample> {
  const shell = sharedWinShell();
  let previous = lastWinSample;
  let current = parseWinSample(await shell.request({ kind: 'sample' }, WIN_SAMPLE_TIMEOUT_MS));
  if (current && !previous) {
    // 第一次没有上一轮可减，隔半秒再采一次，CPU 才是这一刻的占用。
    await delay(500);
    previous = current;
    current = parseWinSample(await shell.request({ kind: 'sample' }, WIN_SAMPLE_TIMEOUT_MS));
  }
  if (!current) {
    throw new Error('PowerShell 未返回进程列表');
  }
  lastWinSample = current;
  const established = current.established443;
  return {
    rows: toParsedProcesses(current, previous).filter((row) => row.pid !== shell.pid),
    established443: async (pids) => pids.some((pid) => established.has(pid)),
  };
}

function delay(ms: number): Promise<void> {
  return new Promise((resolve) => {
    setTimeout(resolve, ms);
  });
}

function blankProcesses(): Record<AgentId, ProcessAggregate> {
  return {
    cursor: emptyProcess(),
    codex: emptyProcess(),
    workbuddy: emptyProcess(),
    doubao: emptyProcess(),
    harness: emptyProcess(),
  };
}

function resolveKeywords(keywords: Partial<Record<AgentId, string>>): Record<AgentId, string> {
  return {
    cursor: keywords.cursor?.trim() || DEFAULT_KEYWORDS.cursor,
    codex: keywords.codex?.trim() || DEFAULT_KEYWORDS.codex,
    workbuddy: keywords.workbuddy?.trim() || DEFAULT_KEYWORDS.workbuddy,
    doubao: keywords.doubao?.trim() || DEFAULT_KEYWORDS.doubao,
    harness: keywords.harness?.trim() || DEFAULT_KEYWORDS.harness,
  };
}

function isHarnessApp(lower: string): boolean {
  return lower.includes('/deepseek harness.app/')
    || lower.includes('deepseek harness.app/contents')
    || lower.includes('/deepseek harness.exe');
}

function isHarnessKeyword(lower: string, keyword: string): boolean {
  if (lower.includes('cursor-agent') || lower.includes('/cursor.app/')) {
    return false;
  }
  return includesKeyword(lower, keyword);
}

function includesKeyword(haystack: string, keyword: string): boolean {
  const needle = keyword.trim().toLowerCase();
  return needle.length > 0 && haystack.includes(needle);
}

function isCursorProcessName(command: string, keyword: string): boolean {
  const needle = keyword.trim().toLowerCase();
  if (!needle) {
    return false;
  }
  const head = command.slice(0, 96).toLowerCase();
  if (head.includes('cursoruiviewservice') || head.includes('/system/')) {
    return false;
  }
  return head.includes(needle);
}

function isProbeCommand(command: string): boolean {
  const name = leadingName(command);
  return name === 'ps' || name === 'lsof' || name === 'osascript' || name === 'grep' || name === 'rg';
}

function leadingName(command: string): string {
  const first = command.trim().split(/\s+/)[0] || '';
  const base = first.split('/').pop() || '';
  return base.toLowerCase();
}

function absorb(bucket: ProcessAggregate, parsed: ParsedProcess): void {
  const elapsed = formatElapsed(parsed.etime);
  bucket.pidCount += 1;
  bucket.pids.push(parsed.pid);
  bucket.cpuPercent += parsed.cpu;
  bucket.memoryMB += parsed.rssKb / 1024;
  if (elapsed.seconds >= bucket.uptimeSeconds) {
    bucket.uptimeSeconds = elapsed.seconds;
    bucket.uptime = elapsed.text;
  }
}

function finalize(bucket: ProcessAggregate): void {
  bucket.memoryMB = Math.round(bucket.memoryMB);
  if (bucket.pidCount === 0) {
    bucket.uptime = '—';
    bucket.uptimeSeconds = 0;
  }
  if (bucket.pids.length > 40) {
    bucket.pids = bucket.pids.slice(0, 40);
  }
}

async function detectNetwork(pids: readonly number[]): Promise<boolean> {
  if (pids.length === 0) {
    return false;
  }
  const stdout = await runCommand(
    'lsof',
    ['-nP', '-iTCP:443', '-sTCP:ESTABLISHED', '-a', '-p', pids.join(',')],
    800
  );
  return stdout.split(/\n/).some((line) => line.includes('ESTABLISHED'));
}

function runCommand(command: string, args: string[], timeout: number): Promise<string> {
  return new Promise((resolve) => {
    execFile(
      command,
      args,
      {
        timeout,
        maxBuffer: 16 * 1024 * 1024,
        encoding: 'utf8',
        env: { ...process.env, LC_ALL: 'C', LANG: 'C' },
      },
      (_error, stdout) => {
        resolve(typeof stdout === 'string' ? stdout : '');
      }
    );
  });
}
