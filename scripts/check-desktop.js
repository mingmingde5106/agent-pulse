const assert = require('node:assert/strict');
const { execFileSync, spawn } = require('node:child_process');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const { setTimeout: delay } = require('node:timers/promises');

const mac = process.platform === 'darwin';
const archive = path.resolve(__dirname, '../.cache/desktop', `AgentPulse-${mac ? 'macOS' : 'Windows'}-${process.arch}.zip`);

async function until(label, check, timeout = 30000) {
  const end = Date.now() + timeout;
  do {
    const value = await check();
    if (value) return value;
    await delay(200);
  } while (Date.now() < end);
  throw new Error(`Timed out: ${label}`);
}

function alive(pid) {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
}

async function main() {
  const data = await fs.mkdtemp(path.join(os.tmpdir(), 'AgentPulse test '));
  const root = path.join(data, mac ? 'AgentPulse.app/Contents' : 'AgentPulse');
  const launcher = path.join(root, mac ? 'MacOS/AgentPulse' : 'AgentPulse.exe');
  const runtime = path.join(root, mac ? 'MacOS/node' : 'resources/node.exe');
  const script = path.join(root, mac ? 'Resources' : 'resources', 'out/desktop.js');
  const read = file => fs.readFile(path.join(data, 'pet', file), 'utf8').catch(() => '');
  const env = { ...process.env, AGENTPULSE_DATA_DIR: data };
  const start = (file, args = []) => spawn(file, args, { env, cwd: data, stdio: ['pipe', 'pipe', 'ignore'] });
  let child;
  let lastPid;
  let phase = 'extract';
  try {
    if (mac) {
      execFileSync('ditto', ['-x', '-k', archive, data]);
      execFileSync('codesign', ['--verify', '--deep', '--strict', path.dirname(root)]);
    } else {
      execFileSync('tar.exe', ['-xf', archive, '-C', data]);
    }
    for (const native of [false, true]) {
      phase = native ? 'native launcher' : 'bundled node';
      child = native ? start(launcher) : start(runtime, [script]);
      const endpoint = await until('local server', async () => {
        assert.equal(child.exitCode, null, 'App exited before opening the board');
        const text = await read('pet.json');
        if (!text) return;
        const current = JSON.parse(text);
        if (current.pid !== lastPid) return current;
      });
      lastPid = endpoint.pid;
      const url = new URL(endpoint.url);
      assert.equal(url.hostname, '127.0.0.1');
      async function request(route, body) {
        url.pathname = route;
        const res = await fetch(url, body ? { method: 'POST', body: JSON.stringify(body) } : {});
        assert.ok(res.ok, `${route} returned ${res.status}`);
        return res;
      }
      const state = async () => (await request('/state')).json();
      const initial = await state();
      assert.equal(initial.desktop, true);
      assert.equal(initial.presence, 'running');
      assert.equal(initial.agents.length, 5);
      assert.match(await (await request('/')).text(), /id="bot"/);
      assert.ok((await (await request('/skins.js')).text()).includes('luna'));
      if (!native) {
        child.stdin.write('pause\n');
        await until('pause', async () => (await state()).presence === 'paused');
        child.stdin.write('resume\n');
        await until('resume', async () => (await state()).presence === 'running');
        await request('/command', { type: 'skin', id: 'luna' });
        child.stdin.end();
      } else {
        assert.equal(initial.skin, 'luna');
        const duplicate = start(launcher);
        await until('single instance', () => duplicate.exitCode === 0, 8000);
        assert.equal(JSON.parse(await read('pet.json')).pid, endpoint.pid);
        const helper = await until('overlay PID', async () => {
          const pid = Number(await read('helper.pid'));
          return pid > 0 && alive(pid) && pid;
        });
        const firstBeat = Number(await read(`heartbeats/${endpoint.pid}`));
        await until('independent of editor beyond heartbeat timeout', async () =>
          Number(await read(`heartbeats/${endpoint.pid}`)) - firstBeat > 12000);
        assert.ok(alive(helper), 'Overlay quit while the editor was absent');
        assert.match(await read('overlay.log'), /\[agent-pulse-pet\] loaded/);
        await request('/command', { type: 'pause' });
        assert.equal((await state()).presence, 'paused');
        await request('/command', { type: 'quit' });
        await until('overlay exit', () => !alive(helper));
      }
      await until('app and collector exit', () => child.exitCode === 0 && !alive(endpoint.pid));
      console.log(native ? 'Native app: launch, single instance, skin, overlay, heartbeat, quit OK'
        : 'Bundled runtime: board, agents, pause, resume, EOF OK');
    }
  } catch (error) {
    if (process.env.GITHUB_ACTIONS) {
      const failures = (await read('overlay.log')).match(/\[agent-pulse-pet\] (webview2|navigation failed|heartbeat lost)[^\r\n]*/g);
      console.error(`::error::${phase}: ${error.message.split('\n')[0]} ${failures?.at(-1) || ''}`);
    }
    throw error;
  } finally {
    if (child && child.exitCode === null) child.kill();
    await fs.rm(data, { recursive: true, force: true, maxRetries: 5 });
  }
}

main().catch(error => {
  console.error(error);
  process.exitCode = 1;
});
