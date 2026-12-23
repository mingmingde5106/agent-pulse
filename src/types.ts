import { HOST, Host, appDataDir, hostPath } from './host';

export type AgentId = 'cursor' | 'codex' | 'workbuddy' | 'doubao' | 'harness';

export type AgentStatus =
  | 'running'
  | 'waiting_approval'
  | 'idle'
  | 'offline';

export type DialogBoard = 'needs' | 'running' | 'unread' | 'read';

export function dialogBoard(status: AgentStatus, seen: boolean): DialogBoard {
  if (status === 'waiting_approval') {
    return 'needs';
  }
  if (status === 'running') {
    return 'running';
  }
  if (seen) {
    return 'read';
  }
  return 'unread';
}

export interface AgentSnapshot {
  id: AgentId;
  displayName: string;
  category: string;
  status: AgentStatus;
  statusLabel: string;
  pidCount: number;
  cpuPercent: number;
  memoryMB: number;
  uptime: string;
  lastActiveAt: number;
  lastActiveText: string;
  taskSummary: string;
  appName: string;
  dataDir: string;
  hasActiveNetwork: boolean;
  dialogs: DialogSnapshot[];
}

export interface DialogSnapshot {
  id: string;
  title: string;
  status: AgentStatus;
  statusLabel: string;
  lastActiveAt: number;
  lastActiveText: string;
  seen: boolean;
  board: DialogBoard;
  /** 给人看的状态句。内部脚本、路径和用户第一条原文不放在这里。 */
  detail: string;
}

export interface DialogInsight {
  id: string;
  title: string;
  lastActiveAt: number;
  hot: boolean;
  /** 这条对话自己卡在确认上。 */
  waiting: boolean;
  detail: string;
}

export interface DashboardSummary {
  running: number;
  waiting: number;
  idle: number;
  offline: number;
  totalCpu: number;
  totalMemoryMB: number;
}

export interface DashboardPayload {
  updatedAt: string;
  isMuted: boolean;
  summary: DashboardSummary;
  agents: AgentSnapshot[];
}

export type WebviewCommandName = 'focusApp' | 'openDir' | 'refresh' | 'toggleMute' | 'markRead';

export interface WebviewCommand {
  command: WebviewCommandName;
  agentId?: AgentId;
  dialogId?: string;
}

export interface HostToWebviewMessage {
  type: 'snapshot';
  payload: DashboardPayload;
}

export interface ProcessAggregate {
  pidCount: number;
  pids: number[];
  cpuPercent: number;
  memoryMB: number;
  uptime: string;
  uptimeSeconds: number;
  hasActiveNetwork: boolean;
}

export interface FileInsight {
  taskSummary: string;
  lastWriteAt: number;
  isWaitingApproval: boolean;
  hasOpenSession: boolean;
  dataDir: string;
  dirExists: boolean;
}

export interface AgentMemory {
  status: AgentStatus;
  lastActiveAt: number;
  runningSince: number;
  initialized: boolean;
  /** 等待确认的信号第一次消失的时间。单次抖动还不算离开等待。 */
  waitMissSince: number;
}

export interface StatusTransition {
  id: AgentId;
  displayName: string;
  notifyName: string;
  from: AgentStatus;
  to: AgentStatus;
  runningDurationMs: number;
}

export interface AgentMeta {
  displayName: string;
  notifyName: string;
  category: string;
  appName: string;
}

export const AGENT_IDS: AgentId[] = ['cursor', 'codex', 'workbuddy', 'doubao', 'harness'];

/** 五个平台各用一种差得开的颜色。豆包避开等待确认的琥珀色。 */
export const AGENT_COLOR: Record<AgentId, { color: string; tint: string }> = {
  cursor: { color: '#2F6BFF', tint: '#E7EEFF' },
  codex: { color: '#12805A', tint: '#E3F5EC' },
  workbuddy: { color: '#7A45E6', tint: '#F1EAFF' },
  doubao: { color: '#D6336C', tint: '#FDE8F0' },
  harness: { color: '#0C8AAB', tint: '#E3F5F9' },
};

export const STATUS_LABEL: Record<AgentStatus, string> = {
  running: '思考/执行中',
  waiting_approval: '等待确认',
  idle: '空闲待命',
  offline: '未启动',
};

export const AGENT_META: Record<AgentId, AgentMeta> = {
  cursor: {
    displayName: 'Cursor',
    notifyName: 'Cursor',
    category: 'IDE Agent',
    appName: 'Cursor',
  },
  codex: {
    displayName: 'Codex CLI',
    notifyName: 'Codex',
    category: '终端 Agent',
    appName: 'Terminal',
  },
  workbuddy: {
    displayName: 'Workbuddy',
    notifyName: 'Workbuddy',
    category: '桌面助手',
    appName: 'Workbuddy',
  },
  doubao: {
    displayName: '豆包',
    notifyName: '豆包',
    category: '桌面助手',
    appName: 'Doubao',
  },
  harness: {
    displayName: 'DeepSeek Harness',
    notifyName: 'DeepSeek Harness',
    category: '桌面 Agent',
    appName: 'DeepSeek Harness',
  },
};

export function isAgentId(value: unknown): value is AgentId {
  return value === 'cursor' || value === 'codex' || value === 'workbuddy' || value === 'doubao' || value === 'harness';
}

export function dataDirFor(host: Host, id: AgentId): string {
  const paths = hostPath(host);
  switch (id) {
    case 'cursor':
      return paths.join(appDataDir(host, 'Cursor'), 'User', 'workspaceStorage');
    case 'codex':
      return paths.join(host.home, '.codex');
    case 'workbuddy':
      return appDataDir(host, 'Workbuddy');
    case 'doubao':
      return appDataDir(host, 'Doubao');
    case 'harness':
      return paths.join(host.home, '.dsh');
  }
}

export function defaultDataDir(id: AgentId): string {
  return dataDirFor(HOST, id);
}

export function relativeTime(timestamp: number, now = Date.now()): string {
  if (!timestamp) {
    return '无记录';
  }
  const seconds = Math.floor(Math.max(0, now - timestamp) / 1000);
  if (seconds < 5) {
    return '刚刚';
  }
  if (seconds < 60) {
    return `${seconds}秒前`;
  }
  const minutes = Math.floor(seconds / 60);
  if (minutes < 60) {
    return `${minutes}分钟前`;
  }
  const hours = Math.floor(minutes / 60);
  if (hours < 24) {
    return `${hours}小时前`;
  }
  return `${Math.floor(hours / 24)}天前`;
}

export function clockTime(date = new Date()): string {
  const pad = (value: number): string => String(value).padStart(2, '0');
  return `${pad(date.getHours())}:${pad(date.getMinutes())}:${pad(date.getSeconds())}`;
}

export function round1(value: number): number {
  if (!Number.isFinite(value)) {
    return 0;
  }
  return Math.round(value * 10) / 10;
}

export function truncateText(input: string, max: number): string {
  const clean = input.replace(/\s+/g, ' ').trim();
  const chars = Array.from(clean);
  if (chars.length <= max) {
    return clean;
  }
  return `${chars.slice(0, Math.max(0, max - 1)).join('')}…`;
}

/** 留下人能看懂的一句。脚本、路径、技能标记和 Markdown 链接丢掉。 */
export function plainHint(input: string): string {
  const clean = input.replace(/\s+/g, ' ').trim();
  if (!clean) {
    return '';
  }
  if (/^(?:await|eval|load|store|text)\b/i.test(clean)) {
    return '';
  }
  if (/\b(?:eval|load|store)\s*\(/.test(clean)) {
    return '';
  }
  if (/\[[^\]]*\]\([^)]*\)/.test(clean)) {
    return '';
  }
  if (/^\$[A-Za-z_]/.test(clean) || /^\[\$/.test(clean)) {
    return '';
  }
  if (/\/Users\/|\/home\/|~\//.test(clean) || /[A-Za-z]:\\/.test(clean)) {
    return '';
  }
  const marks = clean.match(/[`$\\{}[\]]/g);
  if (marks && marks.length >= 2) {
    return '';
  }
  return clean;
}
