import { Dirent, promises as fs } from 'fs';
import * as path from 'path';
import {
  AGENT_IDS,
  AgentId,
  FileInsight,
  ProcessAggregate,
  defaultDataDir,
  plainHint,
  relativeTime,
  truncateText,
} from '../types';
import { scanHarness } from './harnessProbe';

let latestCodexRollout = '';

export function notedCodexRollout(): string {
  return latestCodexRollout;
}

export async function probeFiles(
  processes: Record<AgentId, ProcessAggregate>,
  cpuActiveThreshold: number,
  now: number
): Promise<Record<AgentId, FileInsight>> {
  const result = emptyInsights();
  await Promise.all(
    AGENT_IDS.map(async (id) => {
      try {
        result[id] = await probeOne(id, processes[id], cpuActiveThreshold, now);
      } catch (error) {
        console.error(`[AgentPulse] 文件探针失败: ${id}`, error);
        result[id] = emptyInsight(defaultDataDir(id), false);
      }
    })
  );
  return result;
}

async function probeOne(
  id: AgentId,
  proc: ProcessAggregate,
  cpuActiveThreshold: number,
  now: number
): Promise<FileInsight> {
  switch (id) {
    case 'cursor':
      return probeCursor(proc);
    case 'codex':
      return probeCodex(proc, cpuActiveThreshold, now);
    case 'workbuddy':
      return probeWorkbuddy(now);
    case 'doubao':
      return probeDoubao(proc, cpuActiveThreshold, now);
    case 'harness':
      return probeHarness(proc);
    default:
      return emptyInsight(defaultDataDir(id), false);
  }
}

async function probeCursor(proc: ProcessAggregate): Promise<FileInsight> {
  const dir = defaultDataDir('cursor');
  const insight = emptyInsight(dir, false);
  let entries: Dirent[];
  try {
    entries = await fs.readdir(dir, { withFileTypes: true });
    insight.dirExists = true;
  } catch {
    insight.taskSummary = proc.pidCount > 0 ? 'IDE 运行中' : '';
    return insight;
  }

  let bestDir = '';
  let bestMtime = 0;
  for (const entry of entries) {
    if (!entry.isDirectory() || entry.isSymbolicLink()) {
      continue;
    }
    try {
      const full = path.join(dir, entry.name);
      const stat = await fs.lstat(full);
      if (stat.mtimeMs >= bestMtime) {
        bestMtime = stat.mtimeMs;
        bestDir = full;
      }
    } catch {
      // 单个工作区目录不可读时跳过。
    }
  }

  if (!bestDir) {
    insight.taskSummary = proc.pidCount > 0 ? 'IDE 运行中' : '未检测到工作区记录';
    return insight;
  }

  let project = '';
  try {
    const raw = await fs.readFile(path.join(bestDir, 'workspace.json'), 'utf8');
    project = readProjectName(raw) || '';
  } catch {
    project = '';
  }
  bestMtime = Math.max(bestMtime, await safeMtime(path.join(bestDir, 'workspace.json')));
  bestMtime = Math.max(bestMtime, await safeMtime(path.join(bestDir, 'state.vscdb')));
  insight.lastWriteAt = bestMtime;
  insight.taskSummary = project
    ? `活跃工作区: ${project}`
    : proc.pidCount > 0
      ? 'IDE 运行中'
      : '未检测到工作区记录';
  return insight;
}

async function probeCodex(
  proc: ProcessAggregate,
  cpuActiveThreshold: number,
  now: number
): Promise<FileInsight> {
  const dir = defaultDataDir('codex');
  const insight = emptyInsight(dir, await directoryExists(dir));
  if (!insight.dirExists) {
    return insight;
  }

  const newest = await findNewestJsonl(dir);
  if (!newest) {
    latestCodexRollout = '';
    insight.taskSummary = proc.pidCount > 0 ? 'Codex 会话监控中' : '未发现 Codex 会话日志';
    return insight;
  }
  latestCodexRollout = newest.file;

  insight.lastWriteAt = newest.mtimeMs;
  const tail = await readTail(newest.file, 16384);
  const event = interpretCodexTail(tail.text, tail.trimmedPartial);
  const cue = cueFromRollout(tail.text, tail.trimmedPartial);
  const ageMs = now - newest.mtimeMs;
  const stalled = ageMs > 8000 && ageMs < 90000;
  const notIdle = proc.cpuPercent >= 3 || proc.hasActiveNetwork;
  const quietEnough = proc.cpuPercent < cpuActiveThreshold;
  insight.hasOpenSession = event.openSession || cue.waiting;
  insight.isWaitingApproval =
    cue.waiting || (stalled && proc.pidCount > 0 && notIdle && quietEnough);
  if (cue.waiting) {
    const reason = plainHint(cue.command) || plainHint(cue.note);
    insight.taskSummary = truncateText(reason ? `等待确认: ${reason}` : '正在等待命令执行确认', 60);
  } else {
    insight.taskSummary = buildCodexSummary(event, insight.isWaitingApproval, proc.pidCount > 0);
  }
  return insight;
}

async function probeWorkbuddy(now: number): Promise<FileInsight> {
  const dir = defaultDataDir('workbuddy');
  const insight = emptyInsight(dir, await directoryExists(dir));
  if (!insight.dirExists) {
    return insight;
  }
  const recent = await scanRecent(dir, 2);
  if (!recent) {
    insight.taskSummary = '暂无日志记录';
    return insight;
  }
  insight.lastWriteAt = recent.mtimeMs;
  insight.taskSummary = truncateText(`最近活跃: ${recent.label} · ${relativeTime(recent.mtimeMs, now)}`, 60);
  return insight;
}

async function probeDoubao(
  proc: ProcessAggregate,
  cpuActiveThreshold: number,
  now: number
): Promise<FileInsight> {
  const dir = defaultDataDir('doubao');
  const insight = emptyInsight(dir, await directoryExists(dir));
  if (!insight.dirExists) {
    return insight;
  }
  const recent = await scanRecent(dir, 2);
  if (recent) {
    insight.lastWriteAt = recent.mtimeMs;
  }
  const fresh = insight.lastWriteAt > 0 && now - insight.lastWriteAt <= 5000;
  const busy = proc.cpuPercent >= cpuActiveThreshold || proc.hasActiveNetwork;
  if (busy && fresh) {
    insight.taskSummary = '正在进行对话生成 / 处理任务';
    return insight;
  }
  if (recent) {
    insight.taskSummary = truncateText(`最近活动: ${recent.label} · ${relativeTime(recent.mtimeMs, now)}`, 60);
    return insight;
  }
  insight.taskSummary = proc.pidCount > 0 ? '桌面助手运行中' : '未检测到豆包数据目录';
  return insight;
}

async function probeHarness(proc: ProcessAggregate): Promise<FileInsight> {
  const dir = defaultDataDir('harness');
  const insight = emptyInsight(dir, await directoryExists(dir));
  if (!insight.dirExists) {
    insight.taskSummary = proc.pidCount > 0 ? 'Harness 运行中' : '';
    return insight;
  }
  const scan = await scanHarness();
  if (scan.lastWriteAt > 0) {
    insight.lastWriteAt = scan.lastWriteAt;
  }
  if (scan.title) {
    insight.taskSummary = truncateText(scan.title, 60);
    return insight;
  }
  insight.taskSummary = proc.pidCount > 0 ? 'Harness 运行中' : '未发现 Harness 会话';
  return insight;
}

function buildCodexSummary(
  event: CodexEvent,
  waiting: boolean,
  processAlive: boolean
): string {
  const text = plainHint(event.text);
  if (waiting) {
    return truncateText(text ? `等待确认: ${text}` : '正在等待命令执行确认', 60);
  }
  if (event.openSession && text) {
    return truncateText(`正在执行: ${text}`, 60);
  }
  if (text) {
    return truncateText(text, 60);
  }
  return processAlive ? 'Codex 会话监控中' : '未发现可解析的会话指令';
}

interface CodexEvent {
  text: string;
  waiting: boolean;
  openSession: boolean;
}

export interface CodexCue {
  waiting: boolean;
  command: string;
  note: string;
}

export async function describeCodexRollout(file: string): Promise<CodexCue> {
  try {
    const tail = await readTail(file, 16384);
    return cueFromRollout(tail.text, tail.trimmedPartial);
  } catch {
    return { waiting: false, command: '', note: '' };
  }
}

function cueFromRollout(text: string, trimmedPartial: boolean): CodexCue {
  let lines = text.split(/\r?\n/).map((line) => line.trim()).filter(Boolean);
  if (trimmedPartial && lines.length > 1) {
    lines = lines.slice(1);
  }
  const recent: Array<Record<string, unknown>> = [];
  for (const line of lines) {
    try {
      const parsed = JSON.parse(line) as unknown;
      if (parsed && typeof parsed === 'object') {
        recent.push(parsed as Record<string, unknown>);
      }
    } catch {
      // 半行忽略。
    }
  }
  let command = '';
  let pending = false;
  let approval = false;
  let note = '';
  for (const record of recent.slice(-8)) {
    const payload = record.payload && typeof record.payload === 'object'
      ? record.payload as Record<string, unknown>
      : record;
    const type = typeof payload.type === 'string' ? payload.type : '';
    const status = typeof payload.status === 'string' ? payload.status : '';
    const name = typeof payload.name === 'string' ? payload.name : '';
    const kind = `${type} ${status} ${name}`.toLowerCase();
    if (type === 'item_completed' || type === 'custom_tool_call_output' || /turn_complete|task_complete|session_end/.test(kind)) {
      pending = false;
      approval = false;
      continue;
    }
    if (/approval|request_user_input|needs_approval|待确认|等待确认/.test(kind)) {
      approval = true;
      note = firstPlainText(payload) || note;
    }
    if (type === 'custom_tool_call' && name === 'exec') {
      const input = typeof payload.input === 'string' ? payload.input : '';
      const first = input.split(/\r?\n/).map((item) => item.trim()).find((item) => item && !item.startsWith('{') && !item.startsWith('[')) || '';
      if (first) {
        command = first;
      }
      const done = status === 'completed' || status === 'failed' || status === 'cancelled';
      pending = !done;
    }
  }
  return {
    waiting: approval || pending,
    command: truncateText(command.replace(/\s+/g, ' ').trim(), 42),
    note: truncateText(note, 42),
  };
}

function firstPlainText(value: unknown): string {
  const texts: string[] = [];
  collectTexts(value, 0, texts);
  return texts.find((item) => item.length > 1 && !item.startsWith('{') && !item.startsWith('[')) || '';
}

function interpretCodexTail(text: string, trimmedPartial: boolean): CodexEvent {
  let lines = text.split(/\r?\n/).map((line) => line.trim()).filter(Boolean);
  if (trimmedPartial) {
    lines = lines.slice(1);
  }
  for (let index = lines.length - 1; index >= 0; index -= 1) {
    try {
      const event = interpretCodexValue(JSON.parse(lines[index]));
      if (event) {
        return event;
      }
    } catch {
      // 半行或非 JSON 行忽略，继续往前找。
    }
  }
  return { text: '', waiting: false, openSession: false };
}

function interpretCodexValue(value: unknown): CodexEvent | null {
  let raw = '';
  try {
    raw = JSON.stringify(value);
  } catch {
    return null;
  }
  if (!raw || raw.length < 5) {
    return null;
  }
  const lower = raw.toLowerCase();
  const texts: string[] = [];
  collectTexts(value, 0, texts);
  const text = texts.map((item) => item.replace(/\s+/g, ' ').trim()).find((item) => item.length > 1) || '';
  const waiting = /\bapproval\b|\bwaiting\b|\bconfirm\b|待确认|等待确认/.test(lower);
  const done = /task_complete|turn_complete|session_end|exec_end|tool_result|function_call_output/.test(lower);
  const tool = /tool_use|tool_call|function_call|exec_approval|exec_command|shell_command|apply_patch|command_execution/.test(lower);
  if (!text && !waiting && !tool && !done) {
    return null;
  }
  return {
    text,
    waiting,
    openSession: (waiting || tool) && !done,
  };
}

const TEXT_KEYS = ['message', 'text', 'content', 'prompt', 'input', 'command', 'cmd', 'query', 'description', 'arguments', 'summary'];

function collectTexts(value: unknown, depth: number, out: string[]): void {
  if (depth > 6 || out.length > 8 || value == null) {
    return;
  }
  if (typeof value === 'string') {
    const trimmed = value.trim();
    if (!trimmed) {
      return;
    }
    if ((trimmed.startsWith('{') || trimmed.startsWith('[')) && trimmed.length < 4000) {
      try {
        collectTexts(JSON.parse(trimmed), depth + 1, out);
        return;
      } catch {
        // 普通字符串继续收集。
      }
    }
    if (trimmed.length < 2000) {
      out.push(trimmed);
    }
    return;
  }
  if (Array.isArray(value)) {
    for (const item of value) {
      collectTexts(item, depth + 1, out);
    }
    return;
  }
  if (typeof value !== 'object') {
    return;
  }
  const record = value as Record<string, unknown>;
  for (const key of TEXT_KEYS) {
    if (key in record) {
      collectTexts(record[key], depth + 1, out);
    }
  }
}

function readProjectName(raw: string): string | null {
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return null;
  }
  if (!parsed || typeof parsed !== 'object') {
    return null;
  }
  const record = parsed as { folder?: unknown; workspace?: unknown };
  const uri = typeof record.folder === 'string'
    ? record.folder
    : typeof record.workspace === 'string'
      ? record.workspace
      : '';
  if (!uri) {
    return null;
  }
  const withoutScheme = uri.replace(/^file:\/\//, '');
  let decoded = withoutScheme;
  try {
    decoded = decodeURIComponent(withoutScheme);
  } catch {
    decoded = withoutScheme;
  }
  const base = path.basename(decoded).replace(/\.code-workspace$/i, '').trim();
  return base || null;
}

async function findNewestJsonl(root: string): Promise<{ file: string; mtimeMs: number } | null> {
  let best: { file: string; mtimeMs: number } | null = await statFile(path.join(root, 'history.jsonl'));
  const fromSessions = await walkJsonl(path.join(root, 'sessions'), 3);
  if (fromSessions && (!best || fromSessions.mtimeMs >= best.mtimeMs)) {
    best = fromSessions;
  }
  if (!best) {
    best = await walkJsonl(root, 2);
  }
  return best;
}

async function walkJsonl(
  root: string,
  maxDepth: number
): Promise<{ file: string; mtimeMs: number } | null> {
  let best: { file: string; mtimeMs: number } | null = null;
  const stack: Array<{ dir: string; depth: number }> = [{ dir: root, depth: 0 }];
  let visited = 0;
  while (stack.length > 0 && visited < 800) {
    const current = stack.pop();
    if (!current) {
      break;
    }
    let entries: Dirent[];
    try {
      entries = await fs.readdir(current.dir, { withFileTypes: true });
    } catch {
      continue;
    }
    for (const entry of entries.slice(0, 250)) {
      visited += 1;
      if (entry.isSymbolicLink() || entry.name === 'node_modules' || entry.name === '.git') {
        continue;
      }
      const full = path.join(current.dir, entry.name);
      try {
        const stat = await fs.lstat(full);
        if (stat.isFile() && entry.name.endsWith('.jsonl') && (!best || stat.mtimeMs >= best.mtimeMs)) {
          best = { file: full, mtimeMs: stat.mtimeMs };
        } else if (stat.isDirectory() && current.depth < maxDepth) {
          stack.push({ dir: full, depth: current.depth + 1 });
        }
      } catch {
        // 跳过无法读取的会话文件。
      }
    }
  }
  return best;
}

interface RecentHit {
  mtimeMs: number;
  label: string;
}

async function scanRecent(root: string, maxDepth: number): Promise<RecentHit | null> {
  let best: RecentHit | null = null;
  const consider = (mtimeMs: number, label: string): void => {
    if (!best || mtimeMs >= best.mtimeMs) {
      best = { mtimeMs, label };
    }
  };
  try {
    const rootStat = await fs.lstat(root);
    if (!rootStat.isDirectory()) {
      return null;
    }
    consider(rootStat.mtimeMs, path.basename(root));
  } catch {
    return null;
  }

  const stack: Array<{ dir: string; depth: number }> = [{ dir: root, depth: 0 }];
  let visited = 0;
  while (stack.length > 0 && visited < 700) {
    const current = stack.pop();
    if (!current) {
      break;
    }
    let entries: Dirent[];
    try {
      entries = await fs.readdir(current.dir, { withFileTypes: true });
    } catch {
      continue;
    }
    const limited = entries.filter((entry) => !entry.isSymbolicLink()).slice(0, 220);
    const stats = await Promise.all(
      limited.map(async (entry) => {
        const full = path.join(current.dir, entry.name);
        try {
          const stat = await fs.lstat(full);
          return { entry, full, stat };
        } catch {
          return null;
        }
      })
    );
    for (const item of stats) {
      visited += 1;
      if (!item || item.entry.name === 'node_modules' || item.entry.name === '.git') {
        continue;
      }
      consider(item.stat.mtimeMs, item.entry.name);
      if (item.stat.isDirectory() && current.depth < maxDepth) {
        stack.push({ dir: item.full, depth: current.depth + 1 });
      }
    }
  }
  return best;
}

async function readTail(file: string, bytes: number): Promise<{ text: string; trimmedPartial: boolean }> {
  const handle = await fs.open(file, 'r');
  try {
    const stat = await handle.stat();
    const length = Math.min(bytes, stat.size);
    const start = Math.max(0, stat.size - length);
    const buffer = Buffer.alloc(length);
    if (length > 0) {
      await handle.read(buffer, 0, length, start);
    }
    return { text: buffer.toString('utf8'), trimmedPartial: start > 0 };
  } finally {
    await handle.close();
  }
}

async function statFile(file: string): Promise<{ file: string; mtimeMs: number } | null> {
  try {
    const stat = await fs.lstat(file);
    if (!stat.isFile()) {
      return null;
    }
    return { file, mtimeMs: stat.mtimeMs };
  } catch {
    return null;
  }
}

async function safeMtime(file: string): Promise<number> {
  try {
    const stat = await fs.lstat(file);
    return stat.mtimeMs;
  } catch {
    return 0;
  }
}

async function directoryExists(dir: string): Promise<boolean> {
  try {
    const stat = await fs.lstat(dir);
    return stat.isDirectory();
  } catch {
    return false;
  }
}

function emptyInsights(): Record<AgentId, FileInsight> {
  return {
    cursor: emptyInsight(defaultDataDir('cursor'), false),
    codex: emptyInsight(defaultDataDir('codex'), false),
    workbuddy: emptyInsight(defaultDataDir('workbuddy'), false),
    doubao: emptyInsight(defaultDataDir('doubao'), false),
    harness: emptyInsight(defaultDataDir('harness'), false),
  };
}

function emptyInsight(dataDir: string, dirExists: boolean): FileInsight {
  return {
    taskSummary: '',
    lastWriteAt: 0,
    isWaitingApproval: false,
    hasOpenSession: false,
    dataDir,
    dirExists,
  };
}
