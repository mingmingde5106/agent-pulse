import { execFile, spawn } from 'child_process';
import { promises as fs, watch, type FSWatcher } from 'fs';
import * as path from 'path';
import * as vscode from 'vscode';
import {
  HOST,
  LaunchSpec,
  appDataDir,
  appLaunches,
  codexResumeLaunches,
  isCodexDialogId,
  launchEnv,
} from './host';
import { aggregate, createMemory } from './probes/aggregator';
import { probeFiles } from './probes/fileProbe';
import { probeDialogs } from './probes/dialogProbe';
import { probeProcesses } from './probes/processProbe';
import { parseWinImage } from './probes/winProcess';
import {
  AgentId,
  AgentMemory,
  AgentSnapshot,
  DashboardPayload,
  ProcessAggregate,
  StatusTransition,
} from './types';
import { sharedWinShell } from './winShell';
import { SidebarProvider } from './webview/sidebarProvider';
import { PetHost } from './companion/petHost';

const NOTIFY_COOLDOWN_MS = 3 * 60 * 1000;
const NOTIFY_DWELL_MS = 4000;

interface PendingNotice {
  kind: 'waiting' | 'done';
  since: number;
  notifyName: string;
}

let statusBar: vscode.StatusBarItem | undefined;
let petBar: vscode.StatusBarItem | undefined;
let memory: Record<AgentId, AgentMemory> = createMemory();
let lastPayload: DashboardPayload | undefined;
let lastProcesses: Record<AgentId, ProcessAggregate> | undefined;
let isMuted = false;
let timer: ReturnType<typeof setTimeout> | undefined;
let polling = false;
let queued = false;
let disposed = false;
let provider: SidebarProvider | undefined;
let pet: PetHost | undefined;
let notifyDir = '';
const pendingNotices = new Map<AgentId, PendingNotice>();
const watchers: FSWatcher[] = [];
let wakeTimer: ReturnType<typeof setTimeout> | undefined;

export function activate(context: vscode.ExtensionContext): void {
  disposed = false;
  notifyDir = context.globalStorageUri.fsPath;
  isMuted = context.globalState.get<boolean>('agentPulse.muted', false);
  provider = new SidebarProvider(context.extensionUri, {
    refresh: () => { void pollNow(); },
    toggleMute: () => { void toggleMute(context); },
    focusApp: (agentId) => { void focusApp(agentId); },
    openDir: (agentId) => { void openDir(agentId); },
    markRead: (ids) => { void markDialogs(ids); },
  });

  statusBar = vscode.window.createStatusBarItem(vscode.StatusBarAlignment.Right, 100);
  statusBar.name = 'AgentPulse';
  statusBar.command = 'agentPulse.openDashboard';
  statusBar.text = '$(pulse) AgentPulse: 待命';
  statusBar.tooltip = '正在采集本地 Agent 状态';
  statusBar.show();
  petBar = vscode.window.createStatusBarItem(vscode.StatusBarAlignment.Right, 200);
  petBar.name = 'AgentPulse 机器人';
  petBar.command = 'agentPulse.resumePet';

  context.subscriptions.push(
    statusBar,
    petBar,
    vscode.commands.registerCommand('agentPulse.openDashboard', () => {
      void provider?.open();
    }),
    vscode.commands.registerCommand('agentPulse.refreshNow', () => { void pollNow(); }),
    vscode.commands.registerCommand('agentPulse.toggleMute', () => { void toggleMute(context); }),
    vscode.commands.registerCommand('agentPulse.resumePet', () => { void pet?.resume(); }),
    vscode.workspace.onDidChangeConfiguration((event) => {
      if (event.affectsConfiguration('agentPulse.pollIntervalMs') && !polling) {
        schedule();
      }
    }),
    { dispose: () => { disposed = true; if (timer) { clearTimeout(timer); } } }
  );

  pet = new PetHost(context.globalStorageUri.fsPath, context.extensionPath, {
    focus: (agentId, dialogId) => { void focusApp(agentId, dialogId); },
    wake: () => { void clearMute(context); },
    presence: (mode) => showPetBar(mode),
  });
  pet.start();
  watchIndexes();
  void pollNow();
}

export function deactivate(): void {
  disposed = true;
  if (timer) {
    clearTimeout(timer);
    timer = undefined;
  }
  if (wakeTimer) {
    clearTimeout(wakeTimer);
    wakeTimer = undefined;
  }
  for (const watcher of watchers) {
    watcher.close();
  }
  watchers.length = 0;
  pet?.dispose();
}

async function pollNow(): Promise<void> {
  if (disposed) {
    return;
  }
  if (polling) {
    queued = true;
    return;
  }
  polling = true;
  if (timer) {
    clearTimeout(timer);
    timer = undefined;
  }
  try {
    await probeOnce();
  } catch (error) {
    console.error('[AgentPulse] 本轮采集失败', error);
  } finally {
    polling = false;
    if (disposed) {
      return;
    }
    if (queued) {
      queued = false;
      void pollNow();
    } else {
      schedule();
    }
  }
}

async function probeOnce(): Promise<void> {
  const config = vscode.workspace.getConfiguration('agentPulse');
  const now = Date.now();
  const processes = await probeProcesses(readKeywords(config));
  lastProcesses = processes;
  const cpuActiveThreshold = readNumber(config, 'cpuActiveThreshold', 12);
  const files = await probeFiles(processes, cpuActiveThreshold, now);
  const dialogs = await probeDialogs(now);
  const result = aggregate({
    processes,
    files,
    dialogs,
    memory,
    cpuActiveThreshold,
    isMuted,
    now,
  });
  memory = result.memory;
  const annotated = pet ? await pet.annotate(result.payload) : result.payload;
  publish(annotated);
  await pet?.sync(annotated);
  noteTransitions(result.transitions, now);
  if (isMuted || (pet?.noticesBlocked(now) ?? false)) {
    pendingNotices.clear();
    return;
  }
  await dispatchStableNotices(result.payload, now, config.get<boolean>('enableMacNotification') !== false);
}

function showPetBar(mode: 'running' | 'paused' | 'stopped'): void {
  if (!petBar) {
    return;
  }
  if (mode === 'running') {
    petBar.hide();
    return;
  }
  petBar.text = '$(pulse) 恢复机器人';
  petBar.tooltip = mode === 'paused' ? '机器人已暂停，点击恢复' : '机器人已退出，点击重新打开';
  petBar.show();
}

async function markDialogs(ids: string[]): Promise<void> {
  await pet?.markRead(ids);
  if (lastPayload) {
    publish(lastPayload);
  }
}

function publish(payload: DashboardPayload): void {
  lastPayload = payload;
  provider?.update(payload);
  if (!statusBar) {
    return;
  }
  const { summary } = payload;
  if (summary.running === 0 && summary.waiting === 0) {
    statusBar.text = '$(pulse) AgentPulse: 待命';
  } else {
    statusBar.text = `$(pulse) 运行:${summary.running} | 待确认:${summary.waiting} | 空闲:${summary.idle}`;
  }
  statusBar.tooltip = [
    'AgentPulse 本地监控',
    `运行 ${summary.running} · 待确认 ${summary.waiting} · 空闲 ${summary.idle} · 未启动 ${summary.offline}`,
    `CPU ${summary.totalCpu.toFixed(1)}% · 内存 ${summary.totalMemoryMB} MB`,
    HOST.os === 'other' ? '进程探针仅支持 macOS 和 Windows' : '点击在独立窗口打开监控看板',
  ].join('\n');
  statusBar.backgroundColor = summary.waiting > 0
    ? new vscode.ThemeColor('statusBarItem.warningBackground')
    : undefined;
}

function noteTransitions(transitions: StatusTransition[], now: number): void {
  for (const transition of transitions) {
    if (transition.from === 'running' && transition.to === 'waiting_approval') {
      pendingNotices.set(transition.id, { kind: 'waiting', since: now, notifyName: transition.notifyName });
      continue;
    }
    if (transition.from === 'running' && transition.to === 'idle' && transition.runningDurationMs >= 6000) {
      pendingNotices.set(transition.id, { kind: 'done', since: now, notifyName: transition.notifyName });
      continue;
    }
    const pending = pendingNotices.get(transition.id);
    if (!pending) {
      continue;
    }
    const holds = (pending.kind === 'waiting' && transition.to === 'waiting_approval')
      || (pending.kind === 'done' && transition.to === 'idle');
    if (!holds) {
      pendingNotices.delete(transition.id);
    }
  }
}

async function dispatchStableNotices(
  payload: DashboardPayload,
  now: number,
  enableMacNotification: boolean
): Promise<void> {
  for (const agent of payload.agents) {
    const pending = pendingNotices.get(agent.id);
    if (!pending) {
      continue;
    }
    const holds = (pending.kind === 'waiting' && agent.status === 'waiting_approval')
      || (pending.kind === 'done' && agent.status === 'idle');
    if (!holds) {
      pendingNotices.delete(agent.id);
      continue;
    }
    if (now - pending.since < NOTIFY_DWELL_MS) {
      continue;
    }
    const claim = await claimNotification(`${pending.kind}:${agent.id}`, now);
    if (claim === 'retry') {
      continue;
    }
    pendingNotices.delete(agent.id);
    if (claim === 'send') {
      emitNotice(pending, enableMacNotification);
    }
  }
}

function emitNotice(_pending: PendingNotice, _enableMacNotification: boolean): void {
  // 状态变化不再弹编辑器提示，也不再发 macOS 右上角通知。
  // 等你确认的数量、以及刚结束还没点开的小圆点，画在桌面机器人上。
}

type ClaimResult = 'send' | 'skip' | 'retry';

async function claimNotification(key: string, now: number): Promise<ClaimResult> {
  if (!notifyDir) {
    return 'send';
  }
  try {
    await fs.mkdir(notifyDir, { recursive: true });
  } catch (error) {
    console.error('[AgentPulse] 无法创建通知目录', error);
    return 'retry';
  }
  const lockPath = path.join(notifyDir, 'notify.lock');
  for (let attempt = 0; attempt < 2; attempt += 1) {
    let handle: Awaited<ReturnType<typeof fs.open>> | undefined;
    try {
      handle = await fs.open(lockPath, 'wx');
    } catch (error) {
      const code = (error as NodeJS.ErrnoException).code;
      if (code !== 'EEXIST') {
        console.error('[AgentPulse] 通知锁失败', error);
        return 'retry';
      }
      const stolen = await stealStaleLock(lockPath, now);
      if (!stolen) {
        await delay(150);
      }
      continue;
    }
    try {
      return await writeLatch(key, now);
    } finally {
      await handle.close();
      await fs.unlink(lockPath).catch(() => undefined);
    }
  }
  return 'retry';
}

async function writeLatch(key: string, now: number): Promise<ClaimResult> {
  const latchPath = path.join(notifyDir, 'notify-latch.json');
  let latch: Record<string, number> = {};
  try {
    const parsed: unknown = JSON.parse(await fs.readFile(latchPath, 'utf8'));
    if (parsed && typeof parsed === 'object') {
      for (const [name, value] of Object.entries(parsed as Record<string, unknown>)) {
        if (typeof value === 'number' && Number.isFinite(value)) {
          latch[name] = value;
        }
      }
    }
  } catch {
    latch = {};
  }
  const last = latch[key] ?? 0;
  if (now - last < NOTIFY_COOLDOWN_MS) {
    return 'skip';
  }
  latch[key] = now;
  for (const name of Object.keys(latch)) {
    if (now - latch[name] > 24 * 60 * 60 * 1000) {
      delete latch[name];
    }
  }
  await fs.writeFile(latchPath, JSON.stringify(latch));
  return 'send';
}

async function stealStaleLock(lockPath: string, now: number): Promise<boolean> {
  try {
    const stat = await fs.stat(lockPath);
    if (now - stat.mtimeMs < 4000) {
      return false;
    }
    await fs.unlink(lockPath);
    return true;
  } catch {
    return false;
  }
}

function delay(ms: number): Promise<void> {
  return new Promise((resolve) => {
    setTimeout(resolve, ms);
  });
}

async function clearMute(context: vscode.ExtensionContext): Promise<void> {
  if (!isMuted) {
    if (lastPayload) {
      await pet?.sync({ ...lastPayload, isMuted: false });
    }
    return;
  }
  isMuted = false;
  await context.globalState.update('agentPulse.muted', false);
  if (lastPayload) {
    const next = { ...lastPayload, isMuted: false };
    publish(next);
    await pet?.sync(next);
  }
}

async function toggleMute(context: vscode.ExtensionContext): Promise<void> {
  isMuted = !isMuted;
  await context.globalState.update('agentPulse.muted', isMuted);
  void vscode.window.showInformationMessage(isMuted ? 'AgentPulse 机器人已进入勿扰' : 'AgentPulse 机器人提醒已恢复');
  if (lastPayload) {
    publish({ ...lastPayload, isMuted });
    await pet?.sync({ ...lastPayload, isMuted });
  }
}

async function focusApp(agentId: AgentId, dialogId?: string): Promise<void> {
  const agent = findAgent(agentId);
  if (!agent) {
    void vscode.window.showWarningMessage('状态尚未就绪，请稍后再试。');
    return;
  }
  if (agentId === 'codex') {
    if (dialogId && isCodexDialogId(dialogId) && await launchFirst(codexResumeLaunches(HOST, dialogId))) {
      return;
    }
    try {
      await vscode.commands.executeCommand('workbench.action.terminal.focus');
      return;
    } catch {
      if (!await launchFirst(appLaunches(HOST, ['Terminal'], null))) {
        void vscode.window.showWarningMessage('无法唤起终端，请手动打开 Codex 所在的终端窗口。');
      }
      return;
    }
  }
  const image = HOST.os === 'win32' ? await runningImage(agentId) : null;
  if (await launchFirst(appLaunches(HOST, appCandidates(agent), image))) {
    return;
  }
  void vscode.window.showWarningMessage(`无法唤起 ${agent.displayName}，请确认应用已经安装。`);
}

async function runningImage(agentId: AgentId): Promise<string | null> {
  const pids = lastProcesses?.[agentId].pids ?? [];
  if (pids.length === 0) {
    return null;
  }
  return parseWinImage(await sharedWinShell().request({ kind: 'image', pids }, 4000));
}

async function launchFirst(specs: LaunchSpec[]): Promise<boolean> {
  for (const spec of specs) {
    if (await runLaunch(spec)) {
      return true;
    }
  }
  return false;
}

function runLaunch(spec: LaunchSpec): Promise<boolean> {
  const env = launchEnv(HOST, process.env);
  if (spec.wait) {
    return new Promise((resolve) => {
      execFile(spec.file, spec.args, { timeout: 8000, env, windowsHide: true }, (error) => {
        resolve(!error);
      });
    });
  }
  // 图形程序不加 windowsHide：Windows 会把它当成新程序第一个窗口的显示方式。
  return new Promise((resolve) => {
    const child = spawn(spec.file, spec.args, { detached: true, stdio: 'ignore', env });
    child.once('error', () => resolve(false));
    child.once('spawn', () => {
      child.unref();
      resolve(true);
    });
  });
}

async function openDir(agentId: AgentId): Promise<void> {
  const agent = findAgent(agentId);
  if (!agent) {
    void vscode.window.showWarningMessage('状态尚未就绪，请稍后再试。');
    return;
  }
  try {
    await fs.access(agent.dataDir);
  } catch {
    void vscode.window.showWarningMessage(`目录不存在或尚未创建：${agent.dataDir}`);
    return;
  }
  const opened = await vscode.env.openExternal(vscode.Uri.file(agent.dataDir));
  if (!opened) {
    void vscode.window.showWarningMessage(`系统未能打开目录：${agent.dataDir}`);
  }
}

function findAgent(agentId: AgentId): AgentSnapshot | undefined {
  return lastPayload?.agents.find((agent) => agent.id === agentId);
}

function appCandidates(agent: AgentSnapshot): string[] {
  const names = [agent.appName];
  if (agent.id === 'doubao') {
    names.push('豆包', 'Doubao');
  }
  if (agent.id === 'workbuddy') {
    names.push('WorkBuddy', 'Workbuddy');
  }
  return [...new Set(names.filter((name) => name.trim().length > 0))];
}

function schedule(): void {
  if (disposed) {
    return;
  }
  if (timer) {
    clearTimeout(timer);
  }
  timer = setTimeout(() => { void pollNow(); }, nextDelay());
}

function nextDelay(): number {
  const base = readInterval();
  const payload = lastPayload;
  if (!payload) {
    return base;
  }
  const busy = payload.agents.some((agent) => agent.status === 'running'
    || agent.status === 'waiting_approval'
    || agent.dialogs.some((dialog) => dialog.status === 'running' || dialog.status === 'waiting_approval'));
  return busy ? base : Math.max(base, 10000);
}

function watchIndexes(): void {
  const home = HOST.home;
  const targets = [
    path.join(home, '.codex', 'session_index.jsonl'),
    path.join(home, '.workbuddy', 'workbuddy.db'),
    path.join(appDataDir(HOST, 'Cursor'), 'User', 'globalStorage', 'conversation-search.db'),
    path.join(home, '.dsh', 'storages', 'session_projcache', 'sessions'),
  ];
  for (const target of targets) {
    try {
      const watcher = watch(target, () => wakeSoon());
      watcher.on('error', () => undefined);
      watchers.push(watcher);
    } catch {
      // 索引还不存在时，下一轮空闲轮询仍会扫到。
    }
  }
}

function wakeSoon(): void {
  if (disposed || wakeTimer) {
    return;
  }
  wakeTimer = setTimeout(() => {
    wakeTimer = undefined;
    void pollNow();
  }, 800);
}

function readInterval(): number {
  return Math.max(500, readNumber(vscode.workspace.getConfiguration('agentPulse'), 'pollIntervalMs', 2000));
}

function readNumber(config: vscode.WorkspaceConfiguration, key: string, fallback: number): number {
  const value = config.get<number>(key);
  if (typeof value !== 'number' || !Number.isFinite(value)) {
    return fallback;
  }
  return value;
}

function readKeywords(config: vscode.WorkspaceConfiguration): Partial<Record<AgentId, string>> {
  const value = config.get<Partial<Record<AgentId, string>>>('customProcessKeywords');
  return value && typeof value === 'object' ? value : {};
}
