import {
  AGENT_IDS,
  AGENT_META,
  AgentId,
  AgentMemory,
  AgentSnapshot,
  AgentStatus,
  DashboardPayload,
  DialogInsight,
  DialogSnapshot,
  FileInsight,
  ProcessAggregate,
  STATUS_LABEL,
  StatusTransition,
  clockTime,
  defaultDataDir,
  dialogBoard,
  relativeTime,
  round1,
} from '../types';

export interface AggregateInput {
  processes: Record<AgentId, ProcessAggregate>;
  files: Record<AgentId, FileInsight>;
  dialogs: Record<AgentId, DialogInsight[]>;
  memory: Record<AgentId, AgentMemory>;
  cpuActiveThreshold: number;
  isMuted: boolean;
  now?: number;
}

export interface AggregateResult {
  payload: DashboardPayload;
  memory: Record<AgentId, AgentMemory>;
  transitions: StatusTransition[];
}

export function createMemory(): Record<AgentId, AgentMemory> {
  return {
    cursor: blankMemory(),
    codex: blankMemory(),
    workbuddy: blankMemory(),
    doubao: blankMemory(),
    harness: blankMemory(),
  };
}

export function aggregate(input: AggregateInput): AggregateResult {
  const now = input.now ?? Date.now();
  const nextMemory = createMemory();
  const transitions: StatusTransition[] = [];
  const agents: AgentSnapshot[] = [];

  for (const id of AGENT_IDS) {
    const proc = input.processes[id];
    const file = input.files[id];
    const previous = input.memory[id];
    const cpu = round1(proc.cpuPercent);
    const writeAge = file.lastWriteAt > 0 ? now - file.lastWriteAt : Number.POSITIVE_INFINITY;
    const dialogs = input.dialogs?.[id] ?? [];
    const decision = inferStatus(
      id,
      proc,
      file,
      previous,
      cpu,
      writeAge,
      input.cpuActiveThreshold,
      now,
      dialogs.some((item) => item.waiting),
    );
    const status = decision.status;
    const priorStatus = previous.initialized ? previous.status : null;
    const runningDurationMs = priorStatus === 'running' && previous.runningSince > 0
      ? now - previous.runningSince
      : 0;

    if (priorStatus && priorStatus !== status) {
      transitions.push({
        id,
        displayName: AGENT_META[id].displayName,
        notifyName: AGENT_META[id].notifyName,
        from: priorStatus,
        to: status,
        runningDurationMs,
      });
    }

    let lastActiveAt = previous.lastActiveAt;
    if (file.lastWriteAt > lastActiveAt) {
      lastActiveAt = file.lastWriteAt;
    }
    if (status === 'running' || (status === 'waiting_approval' && priorStatus !== 'waiting_approval')) {
      lastActiveAt = now;
    }

    nextMemory[id] = {
      status,
      lastActiveAt,
      runningSince: status === 'running' ? (priorStatus === 'running' ? previous.runningSince || now : now) : 0,
      initialized: true,
      waitMissSince: decision.waitMissSince,
    };

    agents.push({
      id,
      displayName: AGENT_META[id].displayName,
      category: AGENT_META[id].category,
      status,
      statusLabel: STATUS_LABEL[status],
      pidCount: proc.pidCount,
      cpuPercent: cpu,
      memoryMB: proc.memoryMB,
      uptime: proc.pidCount > 0 ? proc.uptime : '—',
      lastActiveAt,
      lastActiveText: relativeTime(lastActiveAt, now),
      taskSummary: resolveSummary(id, status, file),
      appName: AGENT_META[id].appName,
      dataDir: file.dataDir || defaultDataDir(id),
      hasActiveNetwork: proc.hasActiveNetwork,
      dialogs: presentDialogs(dialogs, status, now, id),
    });
  }

  agents.sort((left, right) => statusRank(left.status) - statusRank(right.status)
    || AGENT_IDS.indexOf(left.id) - AGENT_IDS.indexOf(right.id));

  const summary = {
    running: 0,
    waiting: 0,
    idle: 0,
    offline: 0,
    totalCpu: 0,
    totalMemoryMB: 0,
  };
  for (const agent of agents) {
    if (agent.status === 'running') {
      summary.running += 1;
    } else if (agent.status === 'waiting_approval') {
      summary.waiting += 1;
    } else if (agent.status === 'idle') {
      summary.idle += 1;
    } else {
      summary.offline += 1;
    }
    summary.totalCpu += agent.cpuPercent;
    summary.totalMemoryMB += agent.memoryMB;
  }
  summary.totalCpu = round1(summary.totalCpu);

  return {
    payload: {
      updatedAt: clockTime(new Date(now)),
      isMuted: input.isMuted,
      summary,
      agents,
    },
    memory: nextMemory,
    transitions,
  };
}

interface StatusDecision {
  status: AgentStatus;
  waitMissSince: number;
}

function inferStatus(
  id: AgentId,
  proc: ProcessAggregate,
  file: FileInsight,
  previous: AgentMemory,
  cpu: number,
  writeAge: number,
  cpuActiveThreshold: number,
  now: number,
  dialogWaiting: boolean,
): StatusDecision {
  const decided = (status: AgentStatus, waitMissSince = 0): StatusDecision => ({ status, waitMissSince });
  if (proc.pidCount === 0) {
    return decided('offline');
  }
  const cliHold = id === 'codex'
    && previous.initialized
    && previous.status === 'running'
    && file.lastWriteAt > 0
    && writeAge > 10000
    && cpu < 3
    && file.hasOpenSession;
  const waitingNow = dialogWaiting || file.isWaitingApproval || cliHold;
  // 豆包的配置、Cursor 的工作区状态、WorkBuddy 的日志都会自己改文件。这不是某条对话在执行。
  const recentWrite = id !== 'doubao' && id !== 'cursor' && id !== 'workbuddy'
    && file.lastWriteAt > 0
    && writeAge <= 4000;
  const networkBusy = proc.hasActiveNetwork && cpu > 5;
  const resumed = cpu >= cpuActiveThreshold || networkBusy;
  // 等待确认一旦成立就粘住。CPU、网络或刚写进去的一行日志，都不能立刻把它打回执行中。
  if (previous.initialized && previous.status === 'waiting_approval') {
    if (waitingNow) {
      return decided('waiting_approval');
    }
    const since = previous.waitMissSince > 0 ? previous.waitMissSince : now;
    const sessionEnded = !file.hasOpenSession || writeAge > 120000;
    if (cpu < 3 && writeAge > 20000 && sessionEnded) {
      return decided('idle');
    }
    if (now - since >= 6000 && (resumed || recentWrite)) {
      return decided('running');
    }
    return decided('waiting_approval', since);
  }
  if (waitingNow) {
    return decided('waiting_approval');
  }
  if (resumed || recentWrite) {
    return decided('running');
  }
  return decided('idle');
}

function resolveSummary(id: AgentId, status: AgentStatus, file: FileInsight): string {
  if (status === 'offline') {
    return file.taskSummary ? `应用未启动 · ${file.taskSummary}` : '应用未启动';
  }
  if (file.taskSummary) {
    return file.taskSummary;
  }
  if (id === 'cursor') {
    return 'IDE 运行中';
  }
  if (!file.dirExists) {
    return '运行中（基于进程指标）';
  }
  if (status === 'idle') {
    return '空闲待命';
  }
  return '正在处理任务';
}

function presentDialogs(
  dialogs: DialogInsight[],
  agentStatus: AgentStatus,
  now: number,
  agentId: AgentId,
): DialogSnapshot[] {
  if (dialogs.length === 0) {
    return [];
  }
  const rows = dialogs.map((item) => ({ ...item }));
  if (agentId === 'codex' && agentStatus === 'waiting_approval' && !rows.some((item) => item.waiting)) {
    const hot = rows.find((item) => item.hot);
    if (hot) {
      hot.waiting = true;
      hot.hot = false;
      if (!hot.detail) {
        hot.detail = '在等你确认';
      }
    }
  }
  const ranked = rows.map((item) => ({
    item,
    status: dialogStatus(item, agentStatus),
  }));
  ranked.sort((left, right) => statusRank(left.status) - statusRank(right.status)
    || right.item.lastActiveAt - left.item.lastActiveAt);
  const active = ranked.filter((row) => row.status !== 'idle');
  const rest = ranked.filter((row) => row.status === 'idle');
  return [...active, ...rest].slice(0, Math.max(6, active.length)).slice(0, 8).map((row) => ({
    id: row.item.id,
    title: row.item.title,
    status: row.status,
    statusLabel: STATUS_LABEL[row.status],
    lastActiveAt: row.item.lastActiveAt,
    lastActiveText: relativeTime(row.item.lastActiveAt, now),
    seen: false,
    board: dialogBoard(row.status, false),
    detail: row.item.detail || fallbackDetail(row.status),
  }));
}

function dialogStatus(item: DialogInsight, agentStatus: AgentStatus): AgentStatus {
  if (agentStatus === 'offline') {
    return 'idle';
  }
  if (item.waiting) {
    return 'waiting_approval';
  }
  // 应用自己在忙，不能把最新一条已经结束的对话再标成在跑。
  if (item.hot) {
    return 'running';
  }
  return 'idle';
}

function fallbackDetail(status: AgentStatus): string {
  if (status === 'waiting_approval') {
    return '在等你确认';
  }
  if (status === 'running') {
    return '正在进行';
  }
  return '';
}

function statusRank(status: AgentStatus): number {
  switch (status) {
    case 'waiting_approval':
      return 0;
    case 'running':
      return 1;
    case 'idle':
      return 2;
    default:
      return 3;
  }
}

function blankMemory(): AgentMemory {
  return {
    status: 'offline',
    lastActiveAt: 0,
    runningSince: 0,
    initialized: false,
    waitMissSince: 0,
  };
}
