import { ChildProcess, execFile, spawn } from 'child_process';
import { randomBytes, timingSafeEqual } from 'crypto';
import { promises as fs } from 'fs';
import { createServer, IncomingMessage, Server, ServerResponse } from 'http';
import { Socket, connect as connectNet } from 'net';
import * as path from 'path';
import { HOST, Host, desktopDataDir, overlayBinary } from '../host';
import { parseWinIdle } from '../probes/winProcess';
import { AGENT_COLOR, AgentId, AgentSnapshot, DashboardPayload, isAgentId } from '../types';
import { sharedWinShell } from '../winShell';
import { DEFAULT_SKIN, PERSONAL_SKIN, PetSkin, resolveSkin } from './skinIds';

const HEARTBEAT_STALE_MS = 12000;
const DND_MS = 60 * 60 * 1000;
const WORK_BREAK_MS = 8 * 60 * 1000;
const WORK_SAMPLE_MS = 20000;
const PERSONAL_FRAMES = ['idle', 'blink', 'running', 'done', 'alert', 'asleep', 'dnd'] as const;
const PNG_DATA_URL = 'data:image/png;base64,';

const PLATFORM: Record<AgentId, { name: string; abbr: string; color: string; tint: string }> = {
  cursor: { name: 'Cursor', abbr: 'C', ...AGENT_COLOR.cursor },
  codex: { name: 'Codex', abbr: 'X', ...AGENT_COLOR.codex },
  workbuddy: { name: 'WorkBuddy', abbr: 'W', ...AGENT_COLOR.workbuddy },
  doubao: { name: '豆包', abbr: '豆', ...AGENT_COLOR.doubao },
  harness: { name: 'Harness', abbr: 'H', ...AGENT_COLOR.harness },
};

type PetDialogStatus = 'needs' | 'running' | 'unread' | 'read';
type PetBot = 'idle' | 'active' | 'needs' | 'dnd' | 'asleep';
type Presence = 'running' | 'paused' | 'stopped';

export type { PetSkin } from './skinIds';

export interface ReminderSettings {
  dot: boolean;
  pulse: boolean;
  needsCount: boolean;
  bubble: boolean;
  stretch: boolean;
  quip: boolean;
  platforms: Record<AgentId, boolean>;
}

export interface WellnessClock {
  workMs: number;
  idleMs: number;
  markedHour: number;
  quipAt: number;
  quipIndex: number;
}

interface PetPosition {
  x: number;
  y: number;
}

export interface PetDialog {
  id: string;
  dialogId: string;
  agentId: AgentId;
  title: string;
  status: PetDialogStatus;
  time: string;
  preview: string;
  detail: string;
  /** 能回到这一条对话本身。做不到的应用只打开窗口。 */
  open: boolean;
  activeAt: number;
}

export interface PetState {
  desktop: boolean;
  bot: PetBot;
  dndTimed: boolean;
  dndUntil: number;
  syncedText: string;
  position: PetPosition | null;
  presence: Presence;
  skin: PetSkin;
  reminders: ReminderSettings;
  wellness: WellnessClock;
  agents: Array<{ id: AgentId; name: string; abbr: string; color: string; tint: string; dot: 'w' | 'r' | 'g' | 'o' }>;
  dialogs: PetDialog[];
}

interface ReadLedger {
  ready: boolean;
  items: Record<string, number>;
}

interface PetHandlers {
  focus(agentId: AgentId, dialogId?: string): void;
  wake(): void;
  presence(mode: Presence): void;
}

export class PetHost {
  private readonly token = randomBytes(18).toString('hex');
  private readonly directory: string;
  private readonly binary: string | null;
  private readonly page: string;
  private server: Server | undefined;
  private helper: ChildProcess | undefined;
  private port = 0;
  private owner = false;
  private payload: DashboardPayload | undefined;
  private dndUntil = 0;
  private position: PetPosition | null = null;
  private presence: Presence = 'running';
  private skin: PetSkin = DEFAULT_SKIN;
  private reminders: ReminderSettings = defaultReminders();
  private workAnchor = 0;
  private markedHour = 0;
  private quipAt = 0;
  private quipIndex = 0;
  private idleMs = -1;
  private skinLoaded = false;
  private personal = false;
  private personalBody: Buffer | undefined;
  private workLoaded = false;
  private sampling = false;
  private idleTimer: ReturnType<typeof setInterval> | undefined;
  private ledger: ReadLedger = { ready: false, items: {} };
  private ready: Promise<void> = Promise.resolve();
  private launches: number[] = [];
  private warnedMissing = false;
  private disposed = false;
  private booted = false;

  constructor(
    storageDir: string,
    extensionPath: string,
    private readonly handlers: PetHandlers,
    private readonly mode: 'extension' | 'desktop' = 'extension',
  ) {
    this.directory = path.join(storageDir, 'pet');
    this.binary = overlayBinary(HOST, extensionPath);
    this.page = path.join(extensionPath, 'media', 'companion.html');
  }

  start(): void {
    this.ready = this.boot();
  }

  async sync(payload: DashboardPayload): Promise<void> {
    this.payload = payload;
    await this.ready;
    if (this.disposed) {
      return;
    }
    await this.readLocal();
    if (this.mode === 'extension' && await desktopActive()) {
      await this.removeHeartbeat();
      return;
    }
    await this.writeHeartbeat();
    await this.ensureServer();
    await this.ensureHelper();
  }

  noticesBlocked(now: number): boolean {
    return this.dndUntil > now;
  }

  dispose(): void {
    this.disposed = true;
    this.owner = false;
    if (this.idleTimer) {
      clearInterval(this.idleTimer);
      this.idleTimer = undefined;
    }
    void this.removeHeartbeat();
    this.server?.close();
    this.server = undefined;
  }

  private async boot(): Promise<void> {
    await fs.mkdir(path.join(this.directory, 'heartbeats'), { recursive: true });
    if (this.mode === 'desktop') {
      await fs.writeFile(path.join(this.directory, 'presence.json'), JSON.stringify({ mode: 'running' }));
    }
    await this.loadPersonal();
    await this.readLocal();
    this.booted = true;
    this.handlers.presence(this.presence);
  }

  async annotate(payload: DashboardPayload): Promise<DashboardPayload> {
    await this.ready;
    await this.readLocal();
    if (!this.ledger.ready) {
      for (const agent of payload.agents) {
        for (const dialog of agent.dialogs) {
          if (dialog.status !== 'running' && dialog.status !== 'waiting_approval') {
            this.ledger.items[dialogKey(agent.id, dialog.id)] = dialog.lastActiveAt;
          }
        }
      }
      this.ledger.ready = true;
      await this.saveLedger();
    }
    stampSeen(payload, this.ledger);
    this.payload = payload;
    return payload;
  }

  async markRead(ids: string[]): Promise<void> {
    await this.ready;
    const payload = this.payload;
    if (!payload) {
      return;
    }
    const all = ids.length === 0;
    for (const agent of payload.agents) {
      for (const dialog of agent.dialogs) {
        const id = dialogKey(agent.id, dialog.id);
        if (!all && !ids.includes(id)) {
          continue;
        }
        if (dialog.lastActiveAt <= 0 && (dialog.status === 'running' || dialog.status === 'waiting_approval')) {
          continue;
        }
        this.ledger.items[id] = dialog.lastActiveAt;
      }
    }
    this.ledger.ready = true;
    await this.saveLedger();
    stampSeen(payload, this.ledger);
  }

  async resume(): Promise<void> {
    await this.ready;
    await this.setPresence('running');
    if (this.mode === 'extension' && await desktopActive()) return;
    await this.ensureHelper();
  }

  async pause(): Promise<void> {
    await this.ready;
    await this.setPresence('paused');
  }

  async quit(): Promise<void> {
    await this.ready;
    await this.setPresence('stopped');
    await this.stopHelper();
  }

  private async loadPersonal(): Promise<void> {
    this.personal = false;
    this.personalBody = undefined;
    try {
      const body = await fs.readFile(path.join(path.dirname(this.page), 'personal.json'));
      const pack = JSON.parse(body.toString('utf8')) as { name?: unknown; frames?: unknown };
      if (!validPersonal(pack)) {
        return;
      }
      this.personal = true;
      this.personalBody = body;
    } catch {
    }
  }

  private async readLocal(): Promise<void> {
    const previous = this.presence;
    this.dndUntil = await readNumber(path.join(this.directory, 'dnd.json'), 'until');
    const position = await readJson<{ x?: unknown; y?: unknown }>(path.join(this.directory, 'position.json'));
    if (typeof position?.x === 'number' && typeof position.y === 'number') {
      this.position = { x: position.x, y: position.y };
    }
    if (this.mode === 'extension') {
      const mode = await readJson<{ mode?: unknown }>(path.join(this.directory, 'presence.json'));
      this.presence = mode?.mode === 'paused' || mode?.mode === 'stopped' ? mode.mode : 'running';
    }
    this.reminders = normalizeReminders(await readJson<Partial<ReminderSettings>>(path.join(this.directory, 'reminders.json')));
    if (!this.skinLoaded) {
      const saved = await readJson<{ id?: unknown }>(path.join(this.directory, 'skin.json'));
      const resolved = resolveSkin(saved?.id, this.personal);
      this.skin = resolved ?? (this.personal ? PERSONAL_SKIN : DEFAULT_SKIN);
      if (resolved && saved?.id !== resolved) {
        await fs.writeFile(path.join(this.directory, 'skin.json'), JSON.stringify({ id: resolved }));
      }
      this.skinLoaded = true;
    }
    if (!this.workLoaded) {
      await this.loadWork();
      this.workLoaded = true;
      this.startWorkSampler();
    }
    this.ledger = normalizeLedger(await readJson<Partial<ReadLedger>>(path.join(this.directory, 'reads.json')));
    if (this.booted && this.presence !== previous) {
      this.handlers.presence(this.presence);
    }
  }

  private async writeHeartbeat(): Promise<void> {
    const file = path.join(this.directory, 'heartbeats', String(process.pid));
    await fs.writeFile(file, String(Date.now()));
  }

  private async removeHeartbeat(): Promise<void> {
    const file = path.join(this.directory, 'heartbeats', String(process.pid));
    await fs.unlink(file).catch(() => undefined);
  }

  private async ensureServer(): Promise<void> {
    if (this.owner && this.server) {
      return;
    }
    if (this.mode === 'desktop') {
      await this.listen();
      return;
    }
    const published = await readJson<{ port?: unknown }>(path.join(this.directory, 'pet.json'));
    const port = typeof published?.port === 'number' ? published.port : 0;
    if (port > 0 && await portOpen(port)) {
      return;
    }
    const lockPath = path.join(this.directory, 'server.lock');
    let handle: Awaited<ReturnType<typeof fs.open>> | undefined;
    try {
      handle = await fs.open(lockPath, 'wx');
    } catch {
      return;
    }
    try {
      const again = await readJson<{ port?: unknown }>(path.join(this.directory, 'pet.json'));
      const againPort = typeof again?.port === 'number' ? again.port : 0;
      if (againPort > 0 && await portOpen(againPort)) {
        return;
      }
      await this.listen();
    } finally {
      await handle.close();
      await fs.unlink(lockPath).catch(() => undefined);
    }
  }

  private listen(): Promise<void> {
    const server = createServer((req, res) => {
      void this.handle(req, res).catch((error) => {
        console.error('[AgentPulse] 桌面小伙伴请求失败', error);
        if (!res.headersSent) {
          res.writeHead(500).end();
        }
      });
    });
    this.server = server;
    return new Promise((resolve, reject) => {
      server.once('error', reject);
      server.listen(0, '127.0.0.1', () => {
        const address = server.address();
        this.port = address && typeof address === 'object' ? address.port : 0;
        this.owner = this.port > 0;
        void this.publishEndpoint().then(resolve, reject);
      });
    });
  }

  private async publishEndpoint(): Promise<void> {
    const body = JSON.stringify({ url: `http://127.0.0.1:${this.port}/?t=${this.token}`, port: this.port, pid: process.pid });
    await fs.writeFile(path.join(this.directory, 'pet.json'), body);
  }

  private canLaunch(): boolean {
    return this.owner && !this.disposed && !this.helper && this.presence !== 'stopped';
  }

  private async ensureHelper(): Promise<void> {
    if (!this.binary || !this.canLaunch() ||
        (this.mode === 'extension' && await helperAlive(this.directory))) {
      return;
    }
    const now = Date.now();
    this.launches = this.launches.filter((stamp) => now - stamp < 60000);
    if (this.launches.length >= 3) {
      return;
    }
    try {
      await fs.access(this.binary);
    } catch {
      if (!this.warnedMissing) {
        this.warnedMissing = true;
        console.error('[AgentPulse] 未找到桌面小伙伴程序', this.binary);
      }
      return;
    }
    this.launches.push(now);
    let program = this.binary;
    if (HOST.os === 'darwin' && this.mode === 'extension') {
      await clearQuarantine(this.binary);
    }
    if (HOST.os === 'win32') {
      try {
        program = await stageOverlay(this.binary, this.directory);
      } catch (error) {
        console.error('[AgentPulse] 桌面小伙伴程序复制失败', error);
        return;
      }
    }
    const log = await fs.open(path.join(this.directory, 'overlay.log'), 'a');
    if (!this.canLaunch()) {
      await log.close();
      return;
    }
    const child = spawn(program, ['--dir', this.directory], {
      detached: true,
      stdio: ['ignore', log.fd, log.fd],
    });
    this.helper = child;
    child.once('close', () => {
      if (this.helper === child) this.helper = undefined;
    });
    child.on('error', (error) => {
      console.error('[AgentPulse] 桌面小伙伴启动失败', error);
    });
    child.unref();
    await log.close();
  }

  private async handle(req: IncomingMessage, res: ServerResponse): Promise<void> {
    const url = new URL(req.url ?? '/', 'http://127.0.0.1');
    if (!this.authorized(req, url)) {
      res.writeHead(403).end();
      return;
    }
    if (req.method === 'GET' && (url.pathname === '/' || url.pathname === '/index.html')) {
      const html = await fs.readFile(this.page);
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store' }).end(html);
      return;
    }
    if (req.method === 'GET' && url.pathname === '/skins.js') {
      const js = await fs.readFile(path.join(path.dirname(this.page), 'skins.js'));
      res.writeHead(200, { 'Content-Type': 'text/javascript; charset=utf-8', 'Cache-Control': 'no-store' }).end(js);
      return;
    }
    if (req.method === 'GET' && url.pathname === '/personal.json') {
      if (!this.personal || !this.personalBody) {
        res.writeHead(404).end();
        return;
      }
      res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' }).end(this.personalBody);
      return;
    }
    if (req.method === 'GET' && url.pathname === '/state') {
      const body = JSON.stringify(this.view());
      res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' }).end(body);
      return;
    }
    if (req.method === 'POST' && url.pathname === '/command') {
      const command = await readBody(req);
      await this.runCommand(command);
      res.writeHead(204).end();
      return;
    }
    res.writeHead(404).end();
  }

  private authorized(req: IncomingMessage, url: URL): boolean {
    const host = req.headers.host;
    if (host !== `127.0.0.1:${this.port}`) {
      return false;
    }
    const given = Buffer.from(url.searchParams.get('t') ?? '');
    const want = Buffer.from(this.token);
    return given.length === want.length && timingSafeEqual(given, want);
  }

  private async runCommand(command: PetCommand): Promise<void> {
    if (command.type === 'focus' && isAgentId(command.agentId)) {
      const dialogId = typeof command.dialogId === 'string' ? command.dialogId : undefined;
      this.handlers.focus(command.agentId, dialogId);
      return;
    }
    if (command.type === 'dnd') {
      this.dndUntil = Date.now() + DND_MS;
      await fs.writeFile(path.join(this.directory, 'dnd.json'), JSON.stringify({ until: this.dndUntil }));
      return;
    }
    if (command.type === 'wake') {
      this.dndUntil = 0;
      await fs.writeFile(path.join(this.directory, 'dnd.json'), JSON.stringify({ until: 0 }));
      this.handlers.wake();
      return;
    }
    if (command.type === 'position' && typeof command.x === 'number' && typeof command.y === 'number') {
      const x = clamp(command.x);
      const y = clamp(command.y);
      this.position = { x, y };
      await fs.writeFile(path.join(this.directory, 'position.json'), JSON.stringify({ x, y }));
      return;
    }
    if (command.type === 'read') {
      if (Array.isArray(command.ids)) {
        const ids = stringList(command.ids, 500);
        if (ids.length > 0) {
          await this.markRead(ids);
        }
        return;
      }
      const ids = command.id === '*' ? [] : typeof command.id === 'string' && command.id.length > 0 ? [command.id] : [];
      if (command.id === '*' || ids.length > 0) {
        await this.markRead(ids);
      }
      return;
    }
    if (command.type === 'reminders') {
      this.reminders = normalizeReminders({ ...this.reminders, ...command.reminders });
      await fs.writeFile(path.join(this.directory, 'reminders.json'), JSON.stringify(this.reminders));
      return;
    }
    if (command.type === 'skin') {
      const next = resolveSkin(command.id, this.personal);
      if (!next) {
        return;
      }
      this.skin = next;
      await fs.writeFile(path.join(this.directory, 'skin.json'), JSON.stringify({ id: this.skin }));
      return;
    }
    if (command.type === 'wellness') {
      const hour = command.markedHour;
      if (typeof hour === 'number' && Number.isFinite(hour)) {
        const next = Math.max(0, Math.min(24, Math.floor(hour)));
        if (next >= this.markedHour) {
          this.markedHour = next;
        }
      }
      if (command.quip === true) {
        this.quipAt = Date.now();
        this.quipIndex += 1;
      }
      await this.saveWork();
      return;
    }
    if (command.type === 'pause') {
      await this.pause();
      return;
    }
    if (command.type === 'quit') {
      await this.quit();
    }
  }

  private async setPresence(mode: Presence): Promise<void> {
    this.presence = mode;
    await fs.writeFile(path.join(this.directory, 'presence.json'), JSON.stringify({ mode }));
    this.handlers.presence(mode);
  }

  private async saveLedger(): Promise<void> {
    await fs.writeFile(path.join(this.directory, 'reads.json'), JSON.stringify(this.ledger));
  }

  private workMs(now: number): number {
    if (this.idleMs < 0 || this.workAnchor <= 0 || this.idleMs >= WORK_BREAK_MS) {
      return 0;
    }
    return Math.max(0, now - this.workAnchor);
  }

  private startWorkSampler(): void {
    if (this.idleTimer) {
      return;
    }
    void this.sampleWork();
    this.idleTimer = setInterval(() => {
      void this.sampleWork();
    }, WORK_SAMPLE_MS);
    this.idleTimer.unref();
  }

  private async loadWork(): Promise<void> {
    const file = await readJson<WorkFile>(path.join(this.directory, 'work.json'));
    const now = Date.now();
    const updated = typeof file?.updated === 'number' ? file.updated : 0;
    const age = now - updated;
    const fresh = age >= 0 && age < WORK_BREAK_MS;
    const anchor = typeof file?.anchor === 'number' ? file.anchor : now;
    this.workAnchor = fresh && anchor > 0 && anchor <= now ? anchor : now;
    this.markedHour = fresh && typeof file?.markedHour === 'number' ? clampHour(file.markedHour) : 0;
    this.quipAt = typeof file?.quipAt === 'number' && file.quipAt > 0 && file.quipAt <= now ? file.quipAt : 0;
    this.quipIndex = typeof file?.quipIndex === 'number' && file.quipIndex > 0 ? Math.floor(file.quipIndex) : 0;
  }

  private async saveWork(): Promise<void> {
    const body = {
      anchor: this.workAnchor,
      updated: Date.now(),
      markedHour: this.markedHour,
      quipAt: this.quipAt,
      quipIndex: this.quipIndex,
    };
    await fs.writeFile(path.join(this.directory, 'work.json'), JSON.stringify(body));
  }

  private async sampleWork(): Promise<void> {
    if (this.disposed || this.sampling) {
      return;
    }
    this.sampling = true;
    try {
      const idle = await idleMs(HOST);
      if (idle < 0) {
        return;
      }
      this.idleMs = idle;
      const now = Date.now();
      if (this.workAnchor <= 0 || this.workAnchor > now) {
        this.workAnchor = now;
      }
      if (idle >= WORK_BREAK_MS) {
        this.workAnchor = now;
        this.markedHour = 0;
      }
      await this.saveWork();
    } finally {
      this.sampling = false;
    }
  }

  private async stopHelper(): Promise<void> {
    if (this.mode === 'desktop') {
      this.helper?.kill();
      return;
    }
    const text = await fs.readFile(path.join(this.directory, 'helper.pid'), 'utf8').catch(() => '');
    const pid = Number(text);
    if (!Number.isInteger(pid) || pid <= 0) {
      return;
    }
    try {
      process.kill(pid, 'SIGTERM');
    } catch {
      // 进程已经不在。
    }
  }

  private view(): PetState {
    const payload = this.payload;
    const agents = payload?.agents ?? [];
    const dialogs = agents.flatMap((agent) => dialogsOf(agent));
    dialogs.sort((left, right) => statusRank(left.status) - statusRank(right.status));
    const needs = dialogs.some((item) => item.status === 'needs');
    const running = dialogs.some((item) => item.status === 'running');
    const online = agents.some((agent) => agent.status !== 'offline');
    const now = Date.now();
    const dndTimed = this.dndUntil > now;
    let bot: PetBot = 'idle';
    if (dndTimed || payload?.isMuted) {
      bot = 'dnd';
    } else if (!online) {
      bot = 'asleep';
    } else if (needs) {
      bot = 'needs';
    } else if (running) {
      bot = 'active';
    }
    return {
      desktop: this.mode === 'desktop',
      bot,
      dndTimed,
      dndUntil: this.dndUntil,
      syncedText: '刚刚同步',
      position: this.position,
      presence: this.presence,
      skin: this.skin,
      reminders: this.reminders,
      wellness: {
        workMs: this.workMs(now),
        idleMs: this.idleMs,
        markedHour: this.markedHour,
        quipAt: this.quipAt,
        quipIndex: this.quipIndex,
      },
      agents: agents.map((agent) => {
        const meta = PLATFORM[agent.id];
        const dot = agent.status === 'waiting_approval' ? 'w' : agent.status === 'running' ? 'r' : agent.status === 'offline' ? 'o' : 'g';
        return { id: agent.id, ...meta, dot };
      }),
      dialogs,
    };
  }
}

function dialogsOf(agent: AgentSnapshot): PetDialog[] {
  return agent.dialogs.map((dialog) => {
    const status = toPetStatus(dialog);
    const detail = (dialog.detail || '').replace(/\s+/g, ' ').trim();
    return {
      id: dialogKey(agent.id, dialog.id),
      dialogId: dialog.id,
      agentId: agent.id,
      title: dialog.title,
      status,
      time: dialog.lastActiveText === '无记录' ? '—' : dialog.lastActiveText,
      detail,
      preview: detail || previewFor(status),
      open: agent.id === 'codex',
      activeAt: dialog.lastActiveAt,
    };
  });
}

function toPetStatus(dialog: AgentSnapshot['dialogs'][number]): PetDialogStatus {
  if (dialog.status === 'waiting_approval') {
    return 'needs';
  }
  if (dialog.seen) {
    return 'read';
  }
  if (dialog.status === 'running') {
    return 'running';
  }
  return 'unread';
}

function statusRank(status: PetDialogStatus): number {
  if (status === 'needs') return 0;
  if (status === 'running') return 1;
  if (status === 'unread') return 2;
  return 3;
}

function previewFor(status: PetDialogStatus): string {
  if (status === 'needs') {
    return '有一件事等你确认';
  }
  if (status === 'running') {
    return '正在进行';
  }
  if (status === 'unread') {
    return '跑完了，点知道了就放下';
  }
  return '已读';
}

function dialogKey(agentId: AgentId, dialogId: string): string {
  return `${agentId}:${dialogId}`;
}

function stampSeen(payload: DashboardPayload, ledger: ReadLedger): void {
  for (const agent of payload.agents) {
    for (const dialog of agent.dialogs) {
      const stamp = ledger.items[dialogKey(agent.id, dialog.id)];
      const finished = dialog.status !== 'running' && dialog.status !== 'waiting_approval';
      const covered = typeof stamp === 'number' && stamp >= dialog.lastActiveAt;
      dialog.seen = dialog.lastActiveAt > 0 ? covered : finished && covered;
    }
  }
}

function defaultReminders(): ReminderSettings {
  return {
    dot: true,
    pulse: true,
    needsCount: true,
    bubble: true,
    stretch: true,
    quip: true,
    platforms: { cursor: true, codex: true, workbuddy: true, doubao: true, harness: true },
  };
}

function normalizeReminders(value: Partial<ReminderSettings> | undefined): ReminderSettings {
  const base = defaultReminders();
  if (!value) {
    return base;
  }
  const platforms = { ...base.platforms };
  if (value.platforms && typeof value.platforms === 'object') {
    for (const id of Object.keys(platforms) as AgentId[]) {
      if (typeof value.platforms[id] === 'boolean') {
        platforms[id] = value.platforms[id];
      }
    }
  }
  return {
    dot: value.dot !== false,
    pulse: value.pulse !== false,
    needsCount: value.needsCount !== false,
    bubble: value.bubble !== false,
    stretch: value.stretch !== false,
    quip: value.quip !== false,
    platforms,
  };
}

function normalizeLedger(value: Partial<ReadLedger> | undefined): ReadLedger {
  const items: Record<string, number> = {};
  if (value?.items && typeof value.items === 'object') {
    for (const [key, stamp] of Object.entries(value.items)) {
      if (typeof stamp === 'number' && Number.isFinite(stamp)) {
        items[key] = stamp;
      }
    }
  }
  return { ready: value?.ready === true, items };
}

interface WorkFile {
  anchor?: unknown;
  updated?: unknown;
  markedHour?: unknown;
  quipAt?: unknown;
  quipIndex?: unknown;
}

interface PetCommand {
  type?: unknown;
  agentId?: unknown;
  dialogId?: unknown;
  x?: unknown;
  y?: unknown;
  id?: unknown;
  ids?: unknown;
  reminders?: Partial<ReminderSettings>;
  markedHour?: unknown;
  quip?: unknown;
}

function stringList(value: unknown[], limit: number): string[] {
  const ids: string[] = [];
  for (const item of value) {
    if (typeof item !== 'string' || item.length === 0 || item.length > 240) {
      continue;
    }
    ids.push(item);
    if (ids.length >= limit) {
      break;
    }
  }
  return ids;
}

function clampHour(value: number): number {
  if (!Number.isFinite(value)) {
    return 0;
  }
  return Math.max(0, Math.min(24, Math.floor(value)));
}

/** 距上一次键盘或鼠标操作的毫秒数，读不到时是 -1。 */
function idleMs(host: Host): Promise<number> {
  switch (host.os) {
    case 'darwin':
      return ioregIdleMs();
    case 'win32':
      return sharedWinShell().request({ kind: 'idle' }, 10000).then(parseWinIdle);
    case 'other':
      return Promise.resolve(-1);
  }
}

function ioregIdleMs(): Promise<number> {
  return new Promise((resolve) => {
    execFile('ioreg', ['-c', 'IOHIDSystem'], { timeout: 4000, maxBuffer: 1024 * 1024 }, (error, stdout) => {
      if (error) {
        resolve(-1);
        return;
      }
      const match = /"HIDIdleTime"\s*=\s*(\d+)/.exec(stdout);
      if (!match) {
        resolve(-1);
        return;
      }
      const ns = Number(match[1]);
      resolve(Number.isFinite(ns) ? ns / 1e6 : -1);
    });
  });
}

function clamp(value: number): number {
  if (!Number.isFinite(value)) {
    return 0;
  }
  return Math.max(-200, Math.min(20000, Math.round(value)));
}

function validPersonal(pack: { name?: unknown; frames?: unknown }): boolean {
  if (typeof pack.name !== 'string') {
    return false;
  }
  const length = [...pack.name].length;
  if (length < 1 || length > 32) {
    return false;
  }
  if (!pack.frames || typeof pack.frames !== 'object') {
    return false;
  }
  const frames = pack.frames as Record<string, unknown>;
  for (const key of PERSONAL_FRAMES) {
    const value = frames[key];
    if (typeof value !== 'string' || !value.startsWith(PNG_DATA_URL) || value.length <= PNG_DATA_URL.length) {
      return false;
    }
  }
  return true;
}

async function readJson<T>(file: string): Promise<T | undefined> {
  try {
    return JSON.parse(await fs.readFile(file, 'utf8')) as T;
  } catch {
    return undefined;
  }
}

async function readNumber(file: string, key: string): Promise<number> {
  const body = await readJson<Record<string, unknown>>(file);
  const value = body?.[key];
  return typeof value === 'number' && Number.isFinite(value) ? value : 0;
}

async function desktopActive(): Promise<boolean> {
  const dir = path.join(desktopDataDir(HOST), 'pet');
  const state = await readJson<{ pid: number }>(path.join(dir, 'pet.json'));
  if (!state || !Number.isInteger(state.pid)) return false;
  const beat = await fs.stat(path.join(dir, 'heartbeats', String(state.pid))).catch(() => null);
  return !!beat && Date.now() - beat.mtimeMs < HEARTBEAT_STALE_MS;
}

function portOpen(port: number): Promise<boolean> {
  return new Promise((resolve) => {
    const socket: Socket = connectNet({ host: '127.0.0.1', port });
    const done = (open: boolean) => {
      socket.destroy();
      resolve(open);
    };
    socket.setTimeout(400, () => done(false));
    socket.once('connect', () => done(true));
    socket.once('error', () => done(false));
  });
}

function helperAlive(directory: string): Promise<boolean> {
  return fs.readFile(path.join(directory, 'helper.pid'), 'utf8').then((text) => {
    const pid = Number(text);
    if (!Number.isInteger(pid) || pid <= 0) {
      return false;
    }
    try {
      process.kill(pid, 0);
      return true;
    } catch (error) {
      return (error as NodeJS.ErrnoException).code === 'EPERM';
    }
  }).catch(() => false);
}

/**
 * Windows 锁住正在运行的 exe 和 DLL。复制到 <pet>/overlay/<大小>-<修改时间>/ 再启动，
 * 重装扩展时就不会碰到被锁的文件。先写临时目录再改名，半途崩溃留下的临时目录下次不认。
 */
export async function stageOverlay(binary: string, petDir: string): Promise<string> {
  const stat = await fs.stat(binary);
  const key = `${stat.size}-${Math.floor(stat.mtimeMs)}`;
  const root = path.join(petDir, 'overlay');
  const target = path.join(root, key);
  const staged = path.join(target, path.basename(binary));
  if (!await exists(staged)) {
    const temp = `${target}.tmp-${process.pid}`;
    await fs.rm(temp, { recursive: true, force: true });
    await fs.mkdir(temp, { recursive: true });
    const source = path.dirname(binary);
    for (const name of await fs.readdir(source)) {
      if (name === path.basename(binary) || name.toLowerCase().endsWith('.dll')) {
        await fs.copyFile(path.join(source, name), path.join(temp, name));
      }
    }
    try {
      await fs.rename(temp, target);
    } catch (error) {
      await fs.rm(temp, { recursive: true, force: true });
      if (!await exists(staged)) {
        throw error;
      }
    }
  }
  for (const name of await fs.readdir(root)) {
    if (name !== key && !name.startsWith(`${key}.tmp-`)) {
      await fs.rm(path.join(root, name), { recursive: true, force: true }).catch(() => undefined);
    }
  }
  return staged;
}

function exists(file: string): Promise<boolean> {
  return fs.access(file).then(() => true, () => false);
}

function clearQuarantine(file: string): Promise<void> {
  return new Promise((resolve) => {
    execFile('xattr', ['-d', 'com.apple.quarantine', file], () => resolve());
  });
}

function readBody(req: IncomingMessage): Promise<PetCommand> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = [];
    let size = 0;
    req.on('data', (chunk: Buffer) => {
      size += chunk.length;
      if (size > 8192) {
        reject(new Error('body too large'));
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on('end', () => {
      try {
        resolve(JSON.parse(Buffer.concat(chunks).toString('utf8') || '{}') as PetCommand);
      } catch {
        resolve({});
      }
    });
    req.on('error', reject);
  });
}
