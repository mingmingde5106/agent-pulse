import { promises as fs } from 'fs';
import * as os from 'os';
import * as path from 'path';

const CACHE_MS = 1500;
const LIST_LIMIT = 8;
const MAX_JSON_BYTES = 2 * 1024 * 1024;

export interface HarnessDialogRow {
  id: string;
  title: string;
  lastActiveAt: number;
  waiting: boolean;
  running: boolean;
  detail: string;
}

export interface HarnessScan {
  lastWriteAt: number;
  title: string;
  dialogs: HarnessDialogRow[];
}

interface CacheFile {
  id: string;
  full: string;
  mtimeMs: number;
}

let cached: { at: number; value: HarnessScan } | undefined;

export async function scanHarness(limit = LIST_LIMIT): Promise<HarnessScan> {
  const now = Date.now();
  if (cached && now - cached.at < CACHE_MS) {
    return cached.value;
  }
  const value = await scan(limit);
  cached = { at: now, value };
  return value;
}

async function scan(limit: number): Promise<HarnessScan> {
  const home = os.homedir();
  const logs = await sessionWrites(path.join(home, '.dsh', 'sessions'));
  const caches = await cacheFiles(path.join(home, '.dsh', 'storages', 'session_projcache', 'sessions'));
  let lastWriteAt = 0;
  for (const stamp of logs.values()) {
    if (stamp > lastWriteAt) {
      lastWriteAt = stamp;
    }
  }
  for (const file of caches) {
    if (file.mtimeMs > lastWriteAt) {
      lastWriteAt = file.mtimeMs;
    }
  }
  const dialogs: HarnessDialogRow[] = [];
  let title = '';
  for (const file of caches.slice(0, limit)) {
    const session = await readSession(file.full);
    if (!title && session.title) {
      title = session.title;
    }
    if (!session.title) {
      continue;
    }
    dialogs.push({
      id: file.id,
      title: session.title,
      lastActiveAt: Math.max(file.mtimeMs, logs.get(file.id) ?? 0),
      waiting: session.waiting,
      running: session.running,
      detail: session.detail,
    });
  }
  return { lastWriteAt, title, dialogs };
}

async function sessionWrites(root: string): Promise<Map<string, number>> {
  const writes = new Map<string, number>();
  let projects: string[];
  try {
    projects = await fs.readdir(root);
  } catch {
    return writes;
  }
  for (const project of projects) {
    if (!isSafeName(project)) {
      continue;
    }
    let sessions: string[];
    try {
      sessions = await fs.readdir(path.join(root, project));
    } catch {
      continue;
    }
    for (const session of sessions) {
      if (!isSafeName(session)) {
        continue;
      }
      const dir = path.join(root, project, session);
      const stamp = Math.max(
        await mtime(path.join(dir, 'session.v4.jsonl.zstd')),
        await mtime(path.join(dir, 'session.jsonl.zstd'))
      );
      const previous = writes.get(session) ?? 0;
      if (stamp > previous) {
        writes.set(session, stamp);
      }
    }
  }
  return writes;
}

async function cacheFiles(dir: string): Promise<CacheFile[]> {
  let names: string[];
  try {
    names = await fs.readdir(dir);
  } catch {
    return [];
  }
  const files: CacheFile[] = [];
  for (const name of names) {
    if (!name.endsWith('.json') || !isSafeName(name)) {
      continue;
    }
    const full = path.join(dir, name);
    const stamp = await mtime(full);
    if (stamp <= 0) {
      continue;
    }
    files.push({ id: name.slice(0, -'.json'.length), full, mtimeMs: stamp });
  }
  files.sort((left, right) => right.mtimeMs - left.mtimeMs);
  return files;
}

interface SessionRead {
  title: string;
  waiting: boolean;
  running: boolean;
  detail: string;
}

async function readSession(file: string): Promise<SessionRead> {
  const empty: SessionRead = { title: '', waiting: false, running: false, detail: '' };
  try {
    const stat = await fs.stat(file);
    if (!stat.isFile() || stat.size > MAX_JSON_BYTES) {
      return empty;
    }
    const raw = await fs.readFile(file, 'utf8');
    const data = JSON.parse(raw) as { record?: { rows?: Record<string, { val?: unknown }> } };
    const rows = data.record?.rows ?? {};
    const titleValue = rows.title?.val;
    const title = typeof titleValue === 'string' ? titleValue.replace(/\s+/g, ' ').trim() : '';
    const questions = activeQuestions(rows.userQuestions?.val);
    const turn = rows.turnBoundary?.val;
    const plan = rows.plan?.val;
    const openTurn = Boolean(turn && typeof turn === 'object' && (turn as { openTurnStartSeq?: unknown }).openTurnStartSeq != null);
    const planRecord = plan && typeof plan === 'object' ? plan as { running?: unknown; active?: unknown } : undefined;
    const planRunning = Boolean(planRecord && (planRecord.running != null || planRecord.active === true));
    const waiting = questions.length > 0;
    const running = !waiting && (openTurn || planRunning);
    let detail = '';
    if (waiting) {
      detail = questions[0] ? `在等你回答：${questions[0]}` : '在等你回答';
    } else if (running) {
      detail = '正在进行';
    }
    return { title, waiting, running, detail };
  } catch {
    return empty;
  }
}

function activeQuestions(value: unknown): string[] {
  if (!value || typeof value !== 'object') {
    return [];
  }
  const questions = (value as { questions?: { active?: unknown } }).questions?.active;
  if (!Array.isArray(questions)) {
    return [];
  }
  const found: string[] = [];
  for (const item of questions) {
    const text = questionText(item);
    if (text) {
      found.push(text);
    }
    if (found.length >= 2) {
      break;
    }
  }
  return found;
}

function questionText(value: unknown): string {
  if (typeof value === 'string') {
    return clipQuestion(value);
  }
  if (!value || typeof value !== 'object') {
    return '';
  }
  const record = value as Record<string, unknown>;
  for (const key of ['prompt', 'question', 'text', 'title', 'content']) {
    const picked = record[key];
    if (typeof picked === 'string' && picked.trim()) {
      return clipQuestion(picked);
    }
  }
  return '';
}

function clipQuestion(value: string): string {
  const clean = value.replace(/\s+/g, ' ').trim();
  const chars = Array.from(clean);
  if (chars.length <= 42) {
    return clean;
  }
  return `${chars.slice(0, 41).join('')}…`;
}

async function mtime(file: string): Promise<number> {
  try {
    const stat = await fs.stat(file);
    return stat.isFile() ? stat.mtimeMs : 0;
  } catch {
    return 0;
  }
}

function isSafeName(name: string): boolean {
  return name !== '.' && name !== '..' && /^[A-Za-z0-9._-]+$/.test(name);
}
