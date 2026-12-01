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
    const text = await readTitle(file.full);
    if (!title && text) {
      title = text;
    }
    if (!text) {
      continue;
    }
    dialogs.push({
      id: file.id,
      title: text,
      lastActiveAt: Math.max(file.mtimeMs, logs.get(file.id) ?? 0),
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

async function readTitle(file: string): Promise<string> {
  try {
    const stat = await fs.stat(file);
    if (!stat.isFile() || stat.size > MAX_JSON_BYTES) {
      return '';
    }
    const raw = await fs.readFile(file, 'utf8');
    const data = JSON.parse(raw) as { record?: { rows?: { title?: { val?: unknown } } } };
    const value = data.record?.rows?.title?.val;
    return typeof value === 'string' ? value.replace(/\s+/g, ' ').trim() : '';
  } catch {
    return '';
  }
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
