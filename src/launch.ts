import { execFile, spawn } from 'child_process';
import {
  HOST, LaunchSpec, appLaunches, codexResumeLaunches, isCodexDialogId, launchEnv, terminalLaunches,
} from './host';
import { probeProcesses } from './probes/processProbe';
import { parseWinImage } from './probes/winProcess';
import { AgentSnapshot } from './types';
import { sharedWinShell } from './winShell';

export async function focusDesktop(agent: AgentSnapshot, dialogId?: string): Promise<boolean> {
  if (agent.id === 'codex') {
    return await resumeCodex(dialogId) || launchFirst(terminalLaunches(HOST));
  }
  const pids = HOST.os === 'win32' ? (await probeProcesses({}))[agent.id].pids : [];
  return focusApplication(agent, pids);
}

export async function resumeCodex(dialogId?: string): Promise<boolean> {
  return !!dialogId && isCodexDialogId(dialogId) && launchFirst(codexResumeLaunches(HOST, dialogId));
}

export async function focusApplication(agent: AgentSnapshot, pids: number[]): Promise<boolean> {
  const image = HOST.os === 'win32' && pids.length
    ? parseWinImage(await sharedWinShell().request({ kind: 'image', pids }, 4000))
    : null;
  const names = [agent.appName];
  if (agent.id === 'cursor') names.push('Grok Build');
  if (agent.id === 'doubao') names.push('豆包', 'Doubao');
  if (agent.id === 'workbuddy') names.push('WorkBuddy', 'Workbuddy');
  return launchFirst(appLaunches(HOST, [...new Set(names)], image));
}

export async function launchFirst(specs: LaunchSpec[]): Promise<boolean> {
  for (const spec of specs) {
    if (await runLaunch(spec)) return true;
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
