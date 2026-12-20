import * as path from 'path';
import { createInterface } from 'readline';
import { setTimeout as delay } from 'timers/promises';
import { collectSnapshot } from './collect';
import { PetHost } from './companion/petHost';
import { HOST, desktopDataDir } from './host';
import { focusDesktop } from './launch';
import { DashboardPayload } from './types';
import { sharedWinShell } from './winShell';

const storage = process.env.AGENTPULSE_DATA_DIR || desktopDataDir(HOST);
const input = createInterface({ input: process.stdin, terminal: false });
let latest: DashboardPayload | undefined;
let closing = false;
let timer: NodeJS.Timeout | undefined;
let collecting: Promise<void> | undefined;

const pet = new PetHost(storage, path.resolve(__dirname, '..'), {
  focus(id, dialogId) {
    const agent = latest?.agents.find(item => item.id === id);
    if (agent) void focusDesktop(agent, dialogId).catch(console.error);
  },
  wake() {},
  presence(mode) {
    process.stdout.write(`${mode}\n`);
    if (mode === 'stopped') void shutdown(true);
  },
}, 'desktop');

async function collect(): Promise<void> {
  const snapshot = await collectSnapshot();
  if (!closing) latest = await pet.annotate(snapshot);
}

async function tick(): Promise<void> {
  if (closing) return;
  try {
    collecting ??= collect().catch(console.error).finally(() => { collecting = undefined; });
    await Promise.race([collecting, delay(4000, undefined, { ref: false })]);
    if (!closing && latest) await pet.sync(latest);
  } catch (error) {
    console.error('[AgentPulse] 同步失败', error);
  }
  if (!closing) timer = setTimeout(tick, 2000);
}

async function shutdown(alreadyStopped = false): Promise<void> {
  if (closing) return;
  closing = true;
  clearTimeout(timer);
  setTimeout(() => process.exit(1), 4000).unref();
  try {
    if (!alreadyStopped) await pet.quit();
  } finally {
    pet.dispose();
    sharedWinShell().dispose();
    input.close();
    process.stdin.destroy();
  }
}

async function main(): Promise<void> {
  pet.start();
  input.on('close', () => { void shutdown(); });
  process.stdout.on('error', () => { void shutdown(); });
  for (const signal of ['SIGTERM', 'SIGINT', 'SIGHUP'] as const) {
    process.on(signal, () => { void shutdown(); });
  }
  void tick();
  for await (const line of input) {
    if (closing) break;
    switch (line.trim()) {
      case 'pause': await pet.pause(); break;
      case 'resume': await pet.resume(); break;
      case 'quit': await shutdown(); return;
    }
  }
}

main().catch(error => {
  console.error('[AgentPulse] 启动失败', error);
  process.exitCode = 1;
  void shutdown();
});
