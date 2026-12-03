import { execFile } from 'child_process';
import { promises as fs } from 'fs';
import { createRequire } from 'module';
import * as os from 'os';
import * as path from 'path';
import { AgentId, DialogInsight, truncateText } from '../types';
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
}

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
  const mtimes = await transcriptMtimes(rows.map((row) => row.id));
  return rows.map((row) => {
    const fileMtime = mtimes.get(row.id) ?? 0;
    const lastActiveAt = Math.max(row.lastActiveAt, fileMtime);
    const writing = fileMtime > 0 && now - fileMtime <= HOT_WINDOW_MS;
    return toInsight('cursor', row.id, row.title, lastActiveAt, 0, now, writing, true);
  });
}

async function loadCodex(now: number): Promise<DialogInsight[]> {
  const rows = await readCodexRows();
  const running = await codexRunningTurns();
  const lookupIds = [
    ...rows.slice(0, LIST_LIMIT * 3).map((row) => row.id),
    ...running.keys(),
  ];
  const touched = await codexUpdatedAt([...new Set(lookupIds)]);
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
  for (const row of rows) {
    const started = running.get(row.id);
    if (started) {
      row.lastActiveAt = started;
      row.forceHot = true;
      continue;
    }
    const extra = touched.get(row.id)?.updatedAt ?? 0;
    row.lastActiveAt = Math.max(row.lastActiveAt, extra);
    row.forceHot = false;
  }
  rows.sort((left, right) => Number(Boolean(right.forceHot)) - Number(Boolean(left.forceHot))
    || right.lastActiveAt - left.lastActiveAt);
  const limited = rows.slice(0, LIST_LIMIT);
  if (limited.length > 0) {
    codexCache = limited;
  }
  const source = limited.length > 0 ? limited : codexCache;
  return source.map((row) => toInsight(
    'codex',
    row.id,
    row.title,
    row.lastActiveAt,
    0,
    now,
    row.forceHot === true,
    true,
  ));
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
    return source.map((row) => toInsight('workbuddy', row.id, row.title, row.lastActiveAt, 0, now, row.forceHot === true, true));
  } catch (error) {
    console.error('[AgentPulse] WorkBuddy 对话索引读取失败', error);
    return workbuddyCache.map((row) => toInsight('workbuddy', row.id, row.title, row.lastActiveAt, 0, now, row.forceHot === true, true));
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
    rows.push({
      id,
      title,
      lastActiveAt,
      forceHot: status === 'working' || status === 'planning',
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
      }));
    }
    return harnessCache.map((row) => toInsight('harness', row.id, row.title, row.lastActiveAt, 0, now, freshlyWritten(row.lastActiveAt, now), true));
  } catch (error) {
    console.error('[AgentPulse] DeepSeek Harness 对话索引读取失败', error);
    return harnessCache.map((row) => toInsight('harness', row.id, row.title, row.lastActiveAt, 0, now, freshlyWritten(row.lastActiveAt, now), true));
  }
}

async function loadDoubao(now: number): Promise<DialogInsight[]> {
  const dir = path.join(
    os.homedir(),
    'Library',
    'Application Support',
    'Doubao',
    'Default',
    'IndexedDB',
    'chrome_doubao-chat_0.indexeddb.leveldb'
  );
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
    return doubaoCache.map((row) => toInsight('doubao', row.id, row.title, 0, 0, now));
  } catch (error) {
    console.error('[AgentPulse] 豆包对话索引读取失败', error);
    return doubaoCache.map((row) => toInsight('doubao', row.id, row.title, 0, 0, now));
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

function toInsight(
  agentId: AgentId,
  id: string,
  title: string,
  lastActiveAt: number,
  fileMtime: number,
  now: number,
  force = false,
  exact = false,
): DialogInsight {
  const key = `${agentId}:${id}`;
  const timed = (fileMtime > 0 && now - fileMtime <= HOT_WINDOW_MS)
    || (lastActiveAt > 0 && now - lastActiveAt <= HOT_WINDOW_MS);
  if (exact) {
    if (!force) {
      stickyHot.delete(key);
    }
    return {
      id,
      title: truncateText(title.replace(/\s+/g, ' ').trim(), 48),
      lastActiveAt,
      hot: force,
    };
  }
  return {
    id,
    title: truncateText(title, 48),
    lastActiveAt,
    hot: rememberHot(key, force || timed, now),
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
  const db = path.join(
    os.homedir(),
    'Library',
    'Application Support',
    'Cursor',
    'User',
    'globalStorage',
    'conversation-search.db'
  );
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
        const title = typeof parsed.thread_name === 'string' ? parsed.thread_name.trim() : '';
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
    if (rows.length > 0) {
      codexCache = rows;
    }
    return rows.length > 0 ? rows : codexCache;
  } catch (error) {
    console.error('[AgentPulse] Codex 会话索引读取失败', error);
    return codexCache;
  }
}

async function transcriptMtimes(ids: string[]): Promise<Map<string, number>> {
  const wanted = new Set(ids);
  const found = new Map<string, number>();
  if (wanted.size === 0) {
    return found;
  }
  const root = path.join(os.homedir(), '.cursor', 'projects');
  let projects: string[] = [];
  try {
    projects = await fs.readdir(root);
  } catch {
    return found;
  }
  await Promise.all(projects.slice(0, 80).map(async (project) => {
    const dir = path.join(root, project, 'agent-transcripts');
    let entries: string[] = [];
    try {
      entries = await fs.readdir(dir);
    } catch {
      return;
    }
    await Promise.all(entries.filter((id) => wanted.has(id)).map(async (id) => {
      try {
        const stat = await fs.stat(path.join(dir, id, `${id}.jsonl`));
        const prev = found.get(id) ?? 0;
        if (stat.mtimeMs > prev) {
          found.set(id, stat.mtimeMs);
        }
      } catch {
        // 这个对话没有落盘记录。
      }
    }));
  }));
  return found;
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

async function codexUpdatedAt(ids: string[]): Promise<Map<string, { title: string; updatedAt: number }>> {
  const found = new Map<string, { title: string; updatedAt: number }>();
  const unique = [...new Set(ids.filter((id) => id.length > 8))];
  if (unique.length === 0) {
    return found;
  }
  const db = path.join(os.homedir(), '.codex', 'state_5.sqlite');
  const list = unique.map((id) => `'${id.replace(/'/g, "''")}'`).join(',');
  try {
    const stdout = await sqlite(
      db,
      `SELECT id, replace(replace(title, char(10), ' '), char(13), ' '), updated_at_ms FROM threads WHERE id IN (${list})`,
    );
    for (const line of stdout.split(/\n/)) {
      if (!line.trim()) {
        continue;
      }
      const [id, title, stamp] = line.split('\u001f');
      const updatedAt = asMs(Number(stamp));
      if (!id) {
        continue;
      }
      found.set(id, { title: (title || '').replace(/\s+/g, ' ').trim(), updatedAt });
    }
  } catch (error) {
    console.error('[AgentPulse] Codex 会话时间读取失败', error);
  }
  return found;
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
    execFile('/usr/bin/sqlite3', ['-readonly', '-separator', '\u001f', db, sql], {
      timeout: 3000,
      maxBuffer: 1024 * 1024,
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
