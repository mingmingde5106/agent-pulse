import { aggregate, createMemory } from './probes/aggregator';
import { probeDialogs } from './probes/dialogProbe';
import { probeFiles } from './probes/fileProbe';
import { probeProcesses } from './probes/processProbe';
import { AgentId, AgentMemory, DashboardPayload } from './types';

let memory: Record<AgentId, AgentMemory> = createMemory();

export async function collectSnapshot(): Promise<DashboardPayload> {
  const now = Date.now();
  const cpuActiveThreshold = 12;
  const processes = await probeProcesses({});
  const files = await probeFiles(processes, cpuActiveThreshold, now);
  const dialogs = await probeDialogs(now);
  const result = aggregate({
    processes,
    files,
    dialogs,
    memory,
    cpuActiveThreshold,
    isMuted: false,
    now,
  });
  memory = result.memory;
  return result.payload;
}

export function formatSnapshot(payload: DashboardPayload): string {
  const lines = [`更新 ${payload.updatedAt}`];
  for (const agent of payload.agents) {
    lines.push(`${agent.displayName}　${agent.statusLabel}　CPU ${agent.cpuPercent}%　内存 ${agent.memoryMB} MB`);
    if (agent.taskSummary) {
      lines.push(agent.taskSummary);
    }
    for (const dialog of agent.dialogs) {
      lines.push(`- ${dialog.statusLabel}　${dialog.title}　${dialog.lastActiveText}${dialog.detail ? `　${dialog.detail}` : ''}`);
    }
  }
  return lines.join('\n');
}

if (require.main === module) {
  const asText = process.argv.includes('--text');
  collectSnapshot()
    .then((payload) => {
      process.stdout.write(asText ? `${formatSnapshot(payload)}\n` : JSON.stringify(payload));
    })
    .catch((error: unknown) => {
      const message = error instanceof Error ? error.message : String(error);
      process.stderr.write(`${message}\n`);
      process.exitCode = 1;
    });
}
