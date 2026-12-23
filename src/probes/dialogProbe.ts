import { execFile } from 'child_process';
import { promises as fs } from 'fs';
import { createRequire } from 'module';
import * as os from 'os';
import * as path from 'path';
import { HOST, appDataDir, sqliteBinary } from '../host';
import { AgentId, DialogInsight, plainHint, truncateText } from '../types';
import { describeCodexRollout, notedCodexRollout } from './fileProbe';
import { inGb2312 } from './gb2312';
import { scanHarness } from './harnessProbe';

const HOT_WINDOW_MS = 20000;
const HOT_HOLD_MS = 45000;
const LIST_LIMIT = 8;

const DOUBAO_LIST_KEY = Buffer.from('conversation-list-data-non-project-v2');
const DOUBAO_TAIL_BYTES = 1024 * 1024;

const nodeRequire = createRequire(__filename);
const stickyHot = new Map<string, number>();
let codexRunningCache = new Map<string, number>();
let codexRunningCacheAt = 0;
let cursorCache: RawDialog[] = [];
let codexCache: RawDialog[] = [];
let workbuddyCache: RawDialog[] = [];
let doubaoCache: RawDialog[] = [];
let doubaoCacheKey = '';
let harnessCache: RawDialog[] = [];

interface RawDialog {
  id: string;
  title: string;
  lastActiveAt: number;
  forceHot?: boolean;
  waiting?: boolean;
  detail?: string;
}

const WORKBUDDY_RUNNING = new Set(['working', 'planning', 'running', 'generating']);
const WORKBUDDY_WAITING = new Set([
  'waiting',
  'awaiting',
  'awaiting_approval',
  'needs_approval',
  'pending_approval',
  'waiting_confirm',
  'blocked',
  'input_required',
]);

const TRANSCRIPT_INDEX_MS = 30000;
let transcriptPaths: { at: number; map: Map<string, string> } = { at: 0, map: new Map() };
const cursorTailCache = new Map<string, { mtimeMs: number; pending: string; lastText: string }>();
const codexCueCache = new Map<string, { mtimeMs: number; waiting: boolean; command: string; note: string }>();

export async function probeDialogs(now: number): Promise<Record<AgentId, DialogInsight[]>> {
  const [cursor, codex, workbuddy, doubao, harness] = await Promise.all([
    loadCursor(now),
    loadCodex(now),
    loadWorkbuddy(now),
    loadDoubao(now),
    loadHarness(now),
  ]);
  return { cursor, codex, workbuddy, doubao, harness };
}

async function loadCursor(now: number): Promise<DialogInsight[]> {
  const rows = await readCursorRows();
  const info = await cursorTranscripts(rows.map((row) => row.id), now);
  return rows.map((row) => {
    const hit = info.get(row.id);
    const fileMtime = hit?.mtimeMs ?? 0;
    const lastActiveAt = Math.max(row.lastActiveAt, fileMtime);
    const writing = fileMtime > 0 && now - fileMtime <= HOT_WINDOW_MS;
    return toInsight({
      agentId: 'cursor',
      id: row.id,
      title: row.title,
      lastActiveAt,
      now,
      hot: hit?.waiting !== true && writing,
      exact: true,
      waiting: hit?.waiting === true,
      detail: hit?.detail ?? '',
    });
  });
}

export function codexRoot(id: string, parentOf: ReadonlyMap<string, string>): string {
  const seen = new Set<string>();
  let current = id;
  while (parentOf.has(current) && !seen.has(current)) {
    seen.add(current);
    const parent = parentOf.get(current);
    if (!parent) {
      break;
    }
    current = parent;
  }
  return current;
}

async function loadCodex(now: number): Promise<DialogInsight[]> {
  const indexed = await readCodexRows();
  const parentOf = await readCodexParents();
  const rows = indexed.filter((row) => codexRoot(row.id, parentOf) === row.id);
  const turns = await codexRunningTurns();
  const running = new Map<string, number>();
  for (const [id, started] of turns) {
    const root = codexRoot(id, parentOf);
    running.set(root, Math.max(running.get(root) ?? 0, started));
  }
  const lookupIds = [
    ...rows.slice(0, LIST_LIMIT * 3).map((row) => row.id),
    ...running.keys(),
  ];
  const touched = await codexThreads([...new Set(lookupIds)]);
  for (const [id, started] of running) {
    if (!rows.some((row) => row.id === id)) {
      rows.push({
        id,
        title: touched.get(id)?.title || 'Codex 对话',
        lastActiveAt: started,
        forceHot: true,
      });
    }
  }
  let newestId = '';
  let newestAt = 0;
  for (const row of rows) {
    const started = running.get(row.id);
    if (started) {
      row.lastActiveAt = Math.max(row.lastActiveAt, started);
      row.forceHot = true;
    } else {
      const extra = touched.get(row.id)?.updatedAt ?? 0;
      row.lastActiveAt = Math.max(row.lastActiveAt, extra);
      row.forceHot = false;
    }
    if (row.lastActiveAt >= newestAt) {
      newestAt = row.lastActiveAt;
      newestId = row.id;
    }
  }
  const cueIds = new Set<string>([...running.keys()]);
  if (newestId) {
    cueIds.add(newestId);
  }
  const notedId = await codexIdForRollout(notedCodexRollout(), rows, touched, parentOf);
  if (notedId) {
    cueIds.add(notedId);
  }
  for (let index = rows.length - 1; index >= 0; index -= 1) {
    if (codexRoot(rows[index].id, parentOf) !== rows[index].id) {
      rows.splice(index, 1);
    }
  }
  await Promise.all([...cueIds].map(async (id) => {
    const row = rows.find((item) => item.id === id);
    const rollout = safeRollout(touched.get(id)?.rollout ?? '');
    if (!row || !rollout) {
      return;
    }
    const cue = await cachedCodexCue(rollout);
    const runningTurn = running.has(id);
    if (cue.waiting) {
      row.waiting = true;
      row.forceHot = false;
      const command = plainHint(cue.command);
      const note = plainHint(cue.note);
      row.detail = command
        ? `要跑 ${command}`
        : (note ? `在等你确认：${note}` : '在等你确认');
      return;
    }
    if (runningTurn) {
      row.forceHot = true;
      row.detail = '正在进行';
      return;
    }
  }));
  rows.sort((left, right) => Number(Boolean(right.waiting)) - Number(Boolean(left.waiting))
    || Number(Boolean(right.forceHot)) - Number(Boolean(left.forceHot))
    || right.lastActiveAt - left.lastActiveAt);
  const limited = rows.slice(0, LIST_LIMIT);
  if (limited.length > 0) {
    codexCache = limited;
  }
  const source = limited.length > 0 ? limited : codexCache;
  return source.map((row) => toInsight({
    agentId: 'codex',
    id: row.id,
    title: row.title,
    lastActiveAt: row.lastActiveAt,
    now,
    hot: row.waiting !== true && row.forceHot === true,
    exact: true,
    waiting: row.waiting === true,
    detail: row.detail ?? '',
  }));
}

async function loadWorkbuddy(now: number): Promise<DialogInsight[]> {
  const db = path.join(os.homedir(), '.workbuddy', 'workbuddy.db');
  const sql = [
    'SELECT id,',
    "replace(replace(coalesce(nullif(custom_title, ''), nullif(title, ''), ''), char(10), ' '), char(31), ' '),",
    'status,',
    'CASE WHEN ifnull(last_activity_at, 0) > ifnull(updated_at, 0) THEN last_activity_at ELSE updated_at END',
    'FROM sessions',
    'WHERE deleted_at IS NULL',
    "AND status != 'archived'",
    "AND coalesce(nullif(custom_title, ''), nullif(title, '')) IS NOT NULL",
    'ORDER BY updated_at DESC',
    `LIMIT ${LIST_LIMIT}`,
  ].join(' ');
  try {
    const stdout = await sqlite(db, sql);
    const rows = parseWorkbuddy(stdout);
    if (rows.length > 0) {
      workbuddyCache = rows;
    }
    const source = rows.length > 0 ? rows : workbuddyCache;
    return source.map((row) => toInsight({
      agentId: 'workbuddy',
      id: row.id,
      title: row.title,
      lastActiveAt: row.lastActiveAt,
      now,
      hot: row.waiting !== true && row.forceHot === true,
      exact: true,
      waiting: row.waiting === true,
      detail: row.detail ?? '',
    }));
  } catch (error) {
    console.error('[AgentPulse] WorkBuddy 对话索引读取失败', error);
    return workbuddyCache.map((row) => toInsight({
      agentId: 'workbuddy',
      id: row.id,
      title: row.title,
      lastActiveAt: row.lastActiveAt,
      now,
      hot: row.waiting !== true && row.forceHot === true,
      exact: true,
      waiting: row.waiting === true,
      detail: row.detail ?? '',
    }));
  }
}

function parseWorkbuddy(stdout: string): RawDialog[] {
  const rows: RawDialog[] = [];
  for (const line of stdout.split(/\n/)) {
    if (!line.trim()) {
      continue;
    }
    const [id, title, status, stamp] = line.split('\u001f');
    const lastActiveAt = Number(stamp);
    if (!id || !title || !Number.isFinite(lastActiveAt)) {
      continue;
    }
    const normalized = status.trim().toLowerCase();
    const waiting = WORKBUDDY_WAITING.has(normalized);
    const running = WORKBUDDY_RUNNING.has(normalized);
    rows.push({
      id,
      title,
      lastActiveAt,
      forceHot: running,
      waiting,
      detail: waiting ? '在等你确认' : (running ? '正在进行' : ''),
    });
  }
  return rows;
}

async function loadHarness(now: number): Promise<DialogInsight[]> {
  try {
    const scan = await scanHarness();
    if (scan.dialogs.length > 0) {
      harnessCache = scan.dialogs.map((row) => ({
        id: row.id,
        title: row.title,
        lastActiveAt: row.lastActiveAt,
        waiting: row.waiting,
        forceHot: row.running,
        detail: row.detail,
      }));
    }
    return harnessCache.map((row) => harnessInsight(row, now));
  } catch (error) {
    console.error('[AgentPulse] DeepSeek Harness 对话索引读取失败', error);
    return harnessCache.map((row) => harnessInsight(row, now));
  }
}

function harnessInsight(row: RawDialog, now: number): DialogInsight {
  const writing = freshlyWritten(row.lastActiveAt, now);
  return toInsight({
    agentId: 'harness',
    id: row.id,
    title: row.title,
    lastActiveAt: row.lastActiveAt,
    now,
    hot: row.waiting !== true && (row.forceHot === true || writing),
    exact: true,
    waiting: row.waiting === true,
    detail: row.detail || (writing && row.waiting !== true ? '正在进行' : ''),
  });
}

async function loadDoubao(now: number): Promise<DialogInsight[]> {
  const dir = path.join(appDataDir(HOST, 'Doubao'), 'Default', 'IndexedDB', 'chrome_doubao-chat_0.indexeddb.leveldb');
  try {
    const file = await newestDoubaoLog(dir);
    if (file) {
      const cacheKey = `${file.mtimeMs}:${file.size}`;
      if (cacheKey !== doubaoCacheKey) {
        const tail = await readTail(file.full, Math.min(file.size, DOUBAO_TAIL_BYTES));
        const titles = extractDoubaoTitles(tail);
        if (titles.length > 0) {
          doubaoCache = titles.map((title) => ({ id: title, title, lastActiveAt: 0 }));
          doubaoCacheKey = cacheKey;
        }
      }
    }
    return doubaoCache.map((row) => toInsight({
      agentId: 'doubao',
      id: row.id,
      title: row.title,
      lastActiveAt: 0,
      now,
    }));
  } catch (error) {
    console.error('[AgentPulse] 豆包对话索引读取失败', error);
    return doubaoCache.map((row) => toInsight({
      agentId: 'doubao',
      id: row.id,
      title: row.title,
      lastActiveAt: 0,
      now,
    }));
  }
}

async function newestDoubaoLog(dir: string): Promise<{ full: string; mtimeMs: number; size: number } | undefined> {
  const names = await fs.readdir(dir);
  const logs = names.filter((name) => name.endsWith('.log'));
  const candidates = logs.length > 0 ? logs : names.filter((name) => name.endsWith('.ldb'));
  const stats = await Promise.all(candidates.map(async (name) => {
    const full = path.join(dir, name);
    const stat = await fs.stat(full);
    return { full, mtimeMs: stat.mtimeMs, size: stat.size };
  }));
  stats.sort((left, right) => right.mtimeMs - left.mtimeMs);
  return stats[0];
}

function extractDoubaoTitles(buffer: Buffer): string[] {
  const keyAt = buffer.lastIndexOf(DOUBAO_LIST_KEY);
  const start = keyAt >= 0 ? keyAt : Math.max(0, buffer.length - 256 * 1024);
  const end = Math.min(buffer.length, start + 120000);
  const found: string[] = [];
  const seen = new Set<string>();
  for (let index = start; index < end - 4; index += 1) {
    const length = buffer[index];
    if (length < 6 || length > 44 || length % 2 !== 0) {
      continue;
    }
    const title = buffer.toString('utf16le', index + 1, index + 1 + length);
    if (!isDoubaoTitle(title) || seen.has(title)) {
      continue;
    }
    seen.add(title);
    found.push(title);
    if (found.length >= LIST_LIMIT) {
      break;
    }
    index += length;
  }
  return found;
}

function isDoubaoTitle(text: string): boolean {
  const chars = Array.from(text);
  if (chars.length < 3 || chars.length > 22 || text.startsWith('豆包') || text.startsWith('的')) {
    return false;
  }
  let cjk = 0;
  let latin = 0;
  let latinRun = 0;
  let longestLatin = 0;
  for (const char of chars) {
    const code = char.codePointAt(0) ?? 0;
    if (code >= 0x4e00 && code <= 0x9fff) {
      if (!inGb2312(code)) {
        return false;
      }
      cjk += 1;
      longestLatin = Math.max(longestLatin, latinRun);
      latinRun = 0;
      continue;
    }
    if (code < 128 && /[A-Za-z0-9 ._-]/.test(char)) {
      if (/[A-Za-z]/.test(char)) {
        latin += 1;
        latinRun += 1;
      } else {
        longestLatin = Math.max(longestLatin, latinRun);
        latinRun = 0;
      }
      continue;
    }
    if (' ，。！？、：；（）()《》·-~～/&'.includes(char)) {
      longestLatin = Math.max(longestLatin, latinRun);
      latinRun = 0;
      continue;
    }
    return false;
  }
  longestLatin = Math.max(longestLatin, latinRun);
  if (cjk < 2 || (latin > 0 && longestLatin < 3)) {
    return false;
  }
  return true;
}

async function readTail(file: string, bytes: number): Promise<Buffer> {
  const handle = await fs.open(file, 'r');
  try {
    const stat = await handle.stat();
    const length = Math.min(bytes, stat.size);
    const start = Math.max(0, stat.size - length);
    const buffer = Buffer.alloc(length);
    if (length > 0) {
      await handle.read(buffer, 0, length, start);
    }
    return buffer;
  } finally {
    await handle.close();
  }
}

function freshlyWritten(stamp: number, now: number): boolean {
  return stamp > 0 && now - stamp <= HOT_WINDOW_MS;
}

interface InsightInput {
  agentId: AgentId;
  id: string;
  title: string;
  lastActiveAt: number;
  now: number;
  hot?: boolean;
  exact?: boolean;
  waiting?: boolean;
  detail?: string;
  fileMtime?: number;
}

function toInsight(input: InsightInput): DialogInsight {
  const key = `${input.agentId}:${input.id}`;
  const fileMtime = input.fileMtime ?? 0;
  const timed = (fileMtime > 0 && input.now - fileMtime <= HOT_WINDOW_MS)
    || (input.lastActiveAt > 0 && input.now - input.lastActiveAt <= HOT_WINDOW_MS);
  const waiting = input.waiting === true;
  const detail = truncateText((input.detail ?? '').replace(/\s+/g, ' ').trim(), 48);
  if (input.exact) {
    if (!input.hot) {
      stickyHot.delete(key);
    }
    return {
      id: input.id,
      title: truncateText(input.title.replace(/\s+/g, ' ').trim(), 48),
      lastActiveAt: input.lastActiveAt,
      hot: waiting ? false : input.hot === true,
      waiting,
      detail,
    };
  }
  return {
    id: input.id,
    title: truncateText(input.title, 48),
    lastActiveAt: input.lastActiveAt,
    hot: waiting ? false : rememberHot(key, input.hot === true || timed, input.now),
    waiting,
    detail,
  };
}

function rememberHot(key: string, fresh: boolean, now: number): boolean {
  if (fresh) {
    stickyHot.set(key, now + HOT_HOLD_MS);
  }
  if (stickyHot.size > 300) {
    for (const [name, until] of stickyHot) {
      if (until <= now) {
        stickyHot.delete(name);
      }
    }
  }
  return (stickyHot.get(key) ?? 0) > now;
}

async function readCursorRows(): Promise<RawDialog[]> {
  const db = path.join(appDataDir(HOST, 'Cursor'), 'User', 'globalStorage', 'conversation-search.db');
  const sql = [
    'SELECT id,',
    "replace(replace(replace(title, char(10), ' '), char(13), ' '), char(31), ' '),",
    'updated_at',
    'FROM conversations',
    "WHERE source = 'local'",
    'AND ifnull(is_archived, 0) = 0',
    'AND title IS NOT NULL',
    'AND length(trim(title)) > 0',
    'ORDER BY updated_at DESC',
    `LIMIT ${LIST_LIMIT}`,
  ].join(' ');
  try {
    const stdout = await sqlite(db, sql);
    const rows = parseCursor(stdout);
    if (rows.length > 0) {
      cursorCache = rows;
    }
    return rows.length > 0 ? rows : cursorCache;
  } catch (error) {
    console.error('[AgentPulse] Cursor 对话索引读取失败', error);
    return cursorCache;
  }
}

function parseCursor(stdout: string): RawDialog[] {
  const rows: RawDialog[] = [];
  for (const line of stdout.split(/\n/)) {
    if (!line.trim()) {
      continue;
    }
    const [id, title, stamp] = line.split('\u001f');
    const lastActiveAt = Number(stamp);
    if (!id || !title || !Number.isFinite(lastActiveAt)) {
      continue;
    }
    rows.push({ id, title, lastActiveAt });
  }
  return rows;
}

async function readCodexRows(): Promise<RawDialog[]> {
  const file = path.join(os.homedir(), '.codex', 'session_index.jsonl');
  try {
    const text = await fs.readFile(file, 'utf8');
    const rows: RawDialog[] = [];
    for (const line of text.split(/\n/)) {
      if (!line.trim()) {
        continue;
      }
      try {
        const parsed = JSON.parse(line) as { id?: unknown; thread_name?: unknown; updated_at?: unknown };
        const id = typeof parsed.id === 'string' ? parsed.id : '';
        const title = typeof parsed.thread_name === 'string' ? codexDisplayTitle(parsed.thread_name) : '';
        const updated = typeof parsed.updated_at === 'string' ? Date.parse(parsed.updated_at) : Number.NaN;
        if (!id || !title || !Number.isFinite(updated)) {
          continue;
        }
        rows.push({ id, title, lastActiveAt: updated });
      } catch {
        // 跳过坏行。
      }
    }
    rows.sort((left, right) => right.lastActiveAt - left.lastActiveAt);
    const unique: RawDialog[] = [];
    const seenIds = new Set<string>();
    for (const row of rows) {
      if (seenIds.has(row.id)) {
        continue;
      }
      seenIds.add(row.id);
      unique.push(row);
    }
    if (unique.length > 0) {
      codexCache = unique;
    }
    return unique.length > 0 ? unique : codexCache;
  } catch (error) {
    console.error('[AgentPulse] Codex 会话索引读取失败', error);
    return codexCache;
  }
}

async function cursorTranscripts(
  ids: string[],
  now: number,
): Promise<Map<string, { mtimeMs: number; waiting: boolean; detail: string }>> {
  const wanted = new Set(ids.filter((id) => isSafeId(id)));
  const found = new Map<string, { mtimeMs: number; waiting: boolean; detail: string }>();
  if (wanted.size === 0) {
    return found;
  }
  const missing = [...wanted].some((id) => !transcriptPaths.map.has(id));
  if (missing || now - transcriptPaths.at > TRANSCRIPT_INDEX_MS) {
    transcriptPaths = { at: now, map: await indexTranscripts(wanted) };
  }
  await Promise.all([...wanted].map(async (id) => {
    const file = transcriptPaths.map.get(id);
    if (!file) {
      return;
    }
    try {
      const stat = await fs.stat(file);
      const ageMs = Math.max(0, now - stat.mtimeMs);
      const cached = cursorTailCache.get(file);
      const facts = cached && cached.mtimeMs === stat.mtimeMs
        ? cached
        : await readCursorFacts(file, stat.mtimeMs);
      found.set(id, {
        mtimeMs: stat.mtimeMs,
        ...cursorCue(facts.pending, facts.lastText, ageMs),
      });
    } catch {
      // 这条记录暂时读不到。
    }
  }));
  return found;
}

async function indexTranscripts(wanted: Set<string>): Promise<Map<string, string>> {
  const found = new Map<string, string>();
  const root = path.join(os.homedir(), '.cursor', 'projects');
  let projects: string[] = [];
  try {
    const entries = await fs.readdir(root, { withFileTypes: true });
    projects = entries.filter((entry) => entry.isDirectory()).map((entry) => entry.name).slice(0, 80);
  } catch {
    return found;
  }
  await Promise.all(projects.map(async (project) => {
    if (project === '.' || project === '..' || project.includes('/') || project.includes('\0')) {
      return;
    }
    const dir = path.join(root, project, 'agent-transcripts');
    let entries: string[] = [];
    try {
      entries = await fs.readdir(dir);
    } catch {
      return;
    }
    await Promise.all(entries.filter((id) => wanted.has(id) && isSafeId(id)).map(async (id) => {
      const file = path.join(dir, id, `${id}.jsonl`);
      try {
        const stat = await fs.stat(file);
        const prev = found.get(id);
        if (!prev) {
          found.set(id, file);
          return;
        }
        const previous = await fs.stat(prev);
        if (stat.mtimeMs >= previous.mtimeMs) {
          found.set(id, file);
        }
      } catch {
        // 这个对话没有落盘记录。
      }
    }));
  }));
  return found;
}

async function readCursorFacts(file: string, mtimeMs: number): Promise<{ pending: string; lastText: string }> {
  const tail = await readTail(file, 16384);
  const facts = { mtimeMs, ...inspectCursorTail(tail.toString('utf8')) };
  cursorTailCache.set(file, facts);
  if (cursorTailCache.size > 40) {
    const oldest = cursorTailCache.keys().next().value;
    if (oldest) {
      cursorTailCache.delete(oldest);
    }
  }
  return facts;
}

function cursorCue(pending: string, lastText: string, ageMs: number): { waiting: boolean; detail: string } {
  if (pending && ageMs > 8000) {
    const command = plainHint(pending);
    return { waiting: true, detail: command ? `要跑 ${command}` : '在等你确认' };
  }
  if (ageMs <= HOT_WINDOW_MS) {
    return { waiting: false, detail: '正在进行' };
  }
  return { waiting: false, detail: plainHint(lastText) };
}

function inspectCursorTail(text: string): { pending: string; lastText: string } {
  const events: Array<Record<string, unknown>> = [];
  for (const line of text.split(/\n/)) {
    const trimmed = line.trim();
    if (!trimmed.startsWith('{')) {
      continue;
    }
    try {
      const parsed = JSON.parse(trimmed) as unknown;
      if (parsed && typeof parsed === 'object') {
        events.push(parsed as Record<string, unknown>);
      }
    } catch {
      // 半行忽略。
    }
  }
  let pending = '';
  let lastText = '';
  let ended = false;
  for (const event of events.slice(-40)) {
    if (event.type === 'turn_ended') {
      pending = '';
      ended = true;
      continue;
    }
    if (event.role === 'user') {
      pending = '';
      ended = false;
      continue;
    }
    if (event.role !== 'assistant') {
      continue;
    }
    const message = event.message;
    if (!message || typeof message !== 'object') {
      continue;
    }
    const content = (message as { content?: unknown }).content;
    if (!Array.isArray(content)) {
      continue;
    }
    ended = false;
    let shell = '';
    for (const part of content) {
      if (!part || typeof part !== 'object') {
        continue;
      }
      const block = part as { type?: unknown; text?: unknown; name?: unknown; input?: unknown };
      if (block.type === 'text' && typeof block.text === 'string') {
        lastText = block.text;
      }
      if (block.type === 'tool_use' && typeof block.name === 'string' && block.name.toLowerCase() === 'shell') {
        shell = commandLine(block.input);
      }
    }
    pending = shell;
  }
  if (ended) {
    pending = '';
  }
  return { pending, lastText: oneLine(lastText) };
}

function commandLine(input: unknown): string {
  if (!input || typeof input !== 'object') {
    return '';
  }
  const command = (input as { command?: unknown }).command;
  return typeof command === 'string' ? oneLine(command) : '';
}

function oneLine(value: string): string {
  return truncateText(value.replace(/[\u0000-\u001f]+/g, ' '), 42);
}

async function readCodexParents(): Promise<Map<string, string>> {
  const parentOf = new Map<string, string>();
  const db = path.join(os.homedir(), '.codex', 'state_5.sqlite');
  try {
    const stdout = await sqlite(db, 'SELECT child_thread_id, parent_thread_id FROM thread_spawn_edges');
    for (const line of stdout.split(/\n/)) {
      if (!line.trim()) {
        continue;
      }
      const [child, parent] = line.split('\u001f');
      if (child && parent) {
        parentOf.set(child, parent);
      }
    }
  } catch (error) {
    console.error('[AgentPulse] Codex 子线程关系读取失败', error);
  }
  return parentOf;
}

async function codexRunningTurns(): Promise<Map<string, number>> {
  const found = new Map<string, number>();
  const db = path.join(os.homedir(), '.codex', 'thread_history_1.sqlite');
  try {
    const stdout = await sqlite(db, "SELECT thread_id, started_at FROM thread_turns WHERE status = 'inProgress'");
    for (const line of stdout.split(/\n/)) {
      if (!line.trim()) {
        continue;
      }
      const [id, stamp] = line.split('\u001f');
      const started = asMs(Number(stamp));
      if (!id || !started) {
        continue;
      }
      if (started > (found.get(id) ?? 0)) {
        found.set(id, started);
      }
    }
    codexRunningCache = found;
    codexRunningCacheAt = Date.now();
    return found;
  } catch (error) {
    console.error('[AgentPulse] Codex 进行中回合读取失败', error);
    if (codexRunningCacheAt > 0 && Date.now() - codexRunningCacheAt <= HOT_WINDOW_MS) {
      return codexRunningCache;
    }
    return new Map();
  }
}

interface CodexThreadRow {
  title: string;
  updatedAt: number;
  rollout: string;
  preview: string;
}

function codexDisplayTitle(raw: string): string {
  let clean = raw.replace(/\s+/g, ' ').trim();
  if (!clean) {
    return '';
  }
  clean = clean.replace(/^\[\$[^\]]+\]\([^)]+\)\s*/, '');
  clean = clean.replace(/^\$pm\s+/i, '');
  const cut = clean.search(/(?:^|\s)(?:项目目录|工作目录)[:：]|\/Users\/|\/home\//);
  if (cut > 8) {
    clean = clean.slice(0, cut).replace(/[。.\s]+$/, '').trim();
  }
  clean = clean.replace(/\s+/g, ' ').trim();
  return clean ? truncateText(clean, 48) : 'Codex 对话';
}

function parseCodexThreadLine(line: string): { id: string; thread: CodexThreadRow } | null {
  const [id, title, stamp, rollout, preview] = line.split('\u001f');
  if (!id || !isSafeId(id)) {
    return null;
  }
  return {
    id,
    thread: {
      title: codexDisplayTitle(title || ''),
      updatedAt: asMs(Number(stamp)),
      rollout: rollout || '',
      preview: truncateText((preview || '').replace(/\s+/g, ' ').trim(), 42),
    },
  };
}

async function codexIdForRollout(
  file: string,
  rows: RawDialog[],
  touched: Map<string, CodexThreadRow>,
  parentOf: ReadonlyMap<string, string>,
): Promise<string> {
  const noted = safeRollout(file);
  if (!noted) {
    return '';
  }
  for (const [id, thread] of touched) {
    if (safeRollout(thread.rollout) === noted) {
      return codexRoot(id, parentOf);
    }
  }
  const extra = await codexThreadByRollout(noted);
  if (!extra) {
    return '';
  }
  const root = codexRoot(extra.id, parentOf);
  if (root === extra.id) {
    touched.set(extra.id, extra.thread);
  }
  if (!rows.some((row) => row.id === root)) {
    const parent = root === extra.id ? extra.thread : (await codexThreads([root])).get(root);
    rows.push({
      id: root,
      title: parent?.title || 'Codex 对话',
      lastActiveAt: parent?.updatedAt || extra.thread.updatedAt,
    });
  }
  return root;
}

async function codexThreadByRollout(file: string): Promise<{ id: string; thread: CodexThreadRow } | null> {
  const db = path.join(os.homedir(), '.codex', 'state_5.sqlite');
  const escaped = file.replace(/'/g, "''");
  try {
    const stdout = await sqlite(
      db,
      [
        'SELECT id,',
        "replace(replace(coalesce(nullif(name, ''), nullif(title, ''), ''), char(10), ' '), char(13), ' '),",
        'updated_at_ms,',
        'rollout_path,',
        "replace(replace(substr(preview, 1, 80), char(10), ' '), char(31), ' ')",
        'FROM threads',
        `WHERE rollout_path = '${escaped}'`,
        'LIMIT 1',
      ].join(' '),
    );
    const line = stdout.split(/\n/).find((item) => item.trim());
    return line ? parseCodexThreadLine(line) : null;
  } catch (error) {
    console.error('[AgentPulse] Codex 会话路径读取失败', error);
    return null;
  }
}

async function codexThreads(ids: string[]): Promise<Map<string, CodexThreadRow>> {
  const found = new Map<string, CodexThreadRow>();
  const unique = [...new Set(ids.filter((id) => isSafeId(id) && id.length > 8))];
  if (unique.length === 0) {
    return found;
  }
  const db = path.join(os.homedir(), '.codex', 'state_5.sqlite');
  const list = unique.map((id) => `'${id.replace(/'/g, "''")}'`).join(',');
  try {
    const stdout = await sqlite(
      db,
      [
        'SELECT id,',
        "replace(replace(coalesce(nullif(name, ''), nullif(title, ''), ''), char(10), ' '), char(13), ' '),",
        'updated_at_ms,',
        'rollout_path,',
        "replace(replace(substr(preview, 1, 80), char(10), ' '), char(31), ' ')",
        `FROM threads WHERE id IN (${list})`,
      ].join(' '),
    );
    for (const line of stdout.split(/\n/)) {
      if (!line.trim()) {
        continue;
      }
      const parsed = parseCodexThreadLine(line);
      if (!parsed) {
        continue;
      }
      found.set(parsed.id, parsed.thread);
    }
  } catch (error) {
    console.error('[AgentPulse] Codex 会话时间读取失败', error);
  }
  return found;
}

async function cachedCodexCue(file: string): Promise<{ waiting: boolean; command: string; note: string }> {
  try {
    const stat = await fs.stat(file);
    const cached = codexCueCache.get(file);
    if (cached && cached.mtimeMs === stat.mtimeMs) {
      return cached;
    }
    const cue = await describeCodexRollout(file);
    const stored = { mtimeMs: stat.mtimeMs, ...cue };
    codexCueCache.set(file, stored);
    if (codexCueCache.size > 20) {
      const oldest = codexCueCache.keys().next().value;
      if (oldest) {
        codexCueCache.delete(oldest);
      }
    }
    return stored;
  } catch {
    return { waiting: false, command: '', note: '' };
  }
}

function safeRollout(file: string): string {
  if (!file || file.includes('\0')) {
    return '';
  }
  const root = path.join(os.homedir(), '.codex');
  const resolved = path.resolve(file);
  // Windows 盘符和目录不分大小写，Codex 记下的 c:\Users 和 homedir 的 C:\Users 是同一处。
  const fold = (value: string): string => (HOST.os === 'win32' ? value.toLowerCase() : value);
  if (fold(resolved) !== fold(root) && !fold(resolved).startsWith(fold(root + path.sep))) {
    return '';
  }
  return resolved.endsWith('.jsonl') ? resolved : '';
}

function isSafeId(value: string): boolean {
  return /^[A-Za-z0-9._-]{1,80}$/.test(value);
}

function asMs(value: number): number {
  if (!Number.isFinite(value) || value <= 0) {
    return 0;
  }
  return value < 1e12 ? value * 1000 : value;
}

function sqlite(db: string, sql: string): Promise<string> {
  try {
    const text = readWithNodeSqlite(db, sql);
    if (text !== undefined) {
      return Promise.resolve(text);
    }
  } catch {
    // 内置模块打不开时，改用系统 sqlite3。
  }
  return new Promise((resolve, reject) => {
    execFile(sqliteBinary(HOST, path.join(__dirname, '..', '..')), ['-readonly', '-separator', '\u001f', db, sql], {
      timeout: 3000,
      maxBuffer: 1024 * 1024,
      windowsHide: true,
    }, (error, stdout) => {
      if (error) {
        reject(error);
        return;
      }
      resolve(stdout);
    });
  });
}

function readWithNodeSqlite(db: string, sql: string): string | undefined {
  let loaded: { DatabaseSync?: NodeSqlite };
  try {
    loaded = nodeRequire('node:sqlite') as { DatabaseSync?: NodeSqlite };
  } catch {
    return undefined;
  }
  const DatabaseSync = loaded.DatabaseSync;
  if (!DatabaseSync) {
    return undefined;
  }
  const database = new DatabaseSync(db, { readOnly: true, timeout: 1500 });
  try {
    const rows = database.prepare(sql).all();
    return rows.map((row) => Object.values(row).map((value) => (value == null ? '' : String(value))).join('\u001f')).join('\n');
  } finally {
    database.close();
  }
}

interface NodeSqlite {
  new (filename: string, options: { readOnly: boolean; timeout: number }): {
    prepare(source: string): { all(): Array<Record<string, unknown>> };
    close(): void;
  };
}
