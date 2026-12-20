// 不带参数时只跑纯函数。Windows 上，或给了 --shell <可执行文件> 时，再拉起真的常驻 PowerShell。
const assert = require('assert');
const { spawn } = require('child_process');
const fs = require('fs');
const os = require('os');
const path = require('path');

const out = path.join(__dirname, '..', 'out');
const host = require(path.join(out, 'host.js'));
const { dataDirFor, defaultDataDir } = require(path.join(out, 'types.js'));
const probe = require(path.join(out, 'probes', 'processProbe.js'));
const win = require(path.join(out, 'probes', 'winProcess.js'));
const { HOST, appDataDir, hostFor } = host;

const mac = hostFor('darwin', '/Users/u', {});
assert.strictEqual(host.desktopDataDir(mac), '/Users/u/Library/Application Support/AgentPulse');
for (const name of ['Cursor', 'Workbuddy', 'Doubao']) {
  assert.strictEqual(appDataDir(mac, name), '/Users/u/Library/Application Support/' + name);
}
assert.strictEqual(dataDirFor(mac, 'cursor'), '/Users/u/Library/Application Support/Cursor/User/workspaceStorage');
assert.strictEqual(dataDirFor(mac, 'workbuddy'), '/Users/u/Library/Application Support/Workbuddy');
assert.strictEqual(dataDirFor(mac, 'doubao'), '/Users/u/Library/Application Support/Doubao');
assert.strictEqual(dataDirFor(mac, 'codex'), '/Users/u/.codex');
assert.strictEqual(dataDirFor(mac, 'harness'), '/Users/u/.dsh');

if (process.platform === 'darwin') {
  const support = path.join(os.homedir(), 'Library', 'Application Support');
  assert.strictEqual(HOST.os, 'darwin');
  assert.strictEqual(defaultDataDir('cursor'), path.join(support, 'Cursor', 'User', 'workspaceStorage'));
  assert.strictEqual(defaultDataDir('workbuddy'), path.join(support, 'Workbuddy'));
  assert.strictEqual(defaultDataDir('doubao'), path.join(support, 'Doubao'));
}

const pc = hostFor('win32', 'C:\\Users\\蔡徐坤', { APPDATA: 'C:\\Users\\蔡徐坤\\AppData\\Roaming' });
assert.strictEqual(host.desktopDataDir(pc), 'C:\\Users\\蔡徐坤\\AppData\\Roaming\\AgentPulse');
assert.strictEqual(dataDirFor(pc, 'cursor'), 'C:\\Users\\蔡徐坤\\AppData\\Roaming\\Cursor\\User\\workspaceStorage');
assert.strictEqual(dataDirFor(pc, 'doubao'), 'C:\\Users\\蔡徐坤\\AppData\\Roaming\\Doubao');
assert.strictEqual(dataDirFor(pc, 'codex'), 'C:\\Users\\蔡徐坤\\.codex');
assert.strictEqual(hostFor('win32', 'C:\\Users\\x', {}).appData, 'C:\\Users\\x\\AppData\\Roaming');
const linux = hostFor('linux', '/home/u', {});
assert.strictEqual(linux.os, 'other');
assert.strictEqual(appDataDir(linux, 'Cursor'), '/home/u/.config/Cursor');

assert.strictEqual(host.sqliteBinary(mac, '/x'), '/usr/bin/sqlite3');
assert.strictEqual(host.sqliteBinary(pc, 'C:\\ext'), 'C:\\ext\\bin\\win32\\sqlite3.exe');
assert.strictEqual(host.sqliteBinary(linux, '/x'), 'sqlite3');

const psFixture = [
  '  PID  %CPU    RSS ELAPSED COMM             ARGS',
  '  612  14.2 412340 1-02:03:04 /Applications/Cursor.app/Contents/MacOS/Cursor /Applications/Cursor.app/Contents/MacOS/Cursor',
  ' 9001   0.0   2048   00:07 ps               ps -axo pid,pcpu,rss,etime,comm,args',
  ' 7310   3.5  88000   12:30 node             node /Users/u/.npm/bin/codex exec',
].join('\n');
assert.deepStrictEqual(probe.parsePsOutput(psFixture), [
  { pid: 612, cpu: 14.2, rssKb: 412340, etime: '1-02:03:04', command: '/Applications/Cursor.app/Contents/MacOS/Cursor /Applications/Cursor.app/Contents/MacOS/Cursor' },
  { pid: 7310, cpu: 3.5, rssKb: 88000, etime: '12:30', command: 'node             node /Users/u/.npm/bin/codex exec' },
]);

const AT = 1700000001000;
const sampleText = [
  'stray line before the header',
  'AP1\t' + AT,
  'P\t100\t' + (AT - 90061000) + '\t15000000\t1048576\tC:\\Users\\蔡徐坤\\AppData\\Local\\Programs\\cursor\\Cursor.exe --type=renderer',
  'P\tbad\tline',
  'P\t200\t' + (AT - 5000) + '\t-1\t10\tbroken.exe',
  'P\t300\t' + (AT - 10000) + '\t20000000\t2048\tcodex.exe',
  'N\t100',
  'N\tnope',
  'END',
  '',
].join('\n');
const sample = win.parseWinSample(sampleText);
assert.ok(sample);
assert.strictEqual(sample.atMs, AT);
assert.deepStrictEqual(sample.rows.map((row) => row.pid), [100, 300]);
assert.strictEqual(sample.rows[0].command, 'C:\\Users\\蔡徐坤\\AppData\\Local\\Programs\\cursor\\Cursor.exe --type=renderer');
assert.deepStrictEqual([...sample.established443], [100]);
assert.strictEqual(win.parseWinSample(sampleText.replace('END\n', '')), null);
assert.strictEqual(win.parseWinSample('P\t1\t1\t1\t1\tx\nEND\n'), null);

function winRow(pid, startedAtMs, cpuTicks) {
  return { pid, startedAtMs, cpuTicks, workingSetBytes: 1048576, command: 'x.exe' };
}
function winSample(atMs, rows) {
  return { atMs, rows, established443: new Set() };
}
const t0 = AT - 1000;
const before = winSample(t0, [winRow(1, 1, 0), winRow(2, 1, 0), winRow(3, 1, 9000000), winRow(4, 1, 1e9)]);
const after = winSample(AT, [winRow(1, 1, 5000000), winRow(2, 1, 25000000), winRow(3, 1, 1000), winRow(4, AT - 10000, 20000000)]);
const cpu = win.toParsedProcesses(after, before).map((row) => row.cpu);
assert.deepStrictEqual(cpu, [50, 250, 0, 20]);
const lifetime = win.toParsedProcesses(winSample(AT, [winRow(5, AT - 4000, 8000000)]), undefined)[0];
assert.strictEqual(lifetime.cpu, 20);
assert.strictEqual(lifetime.rssKb, 1024);
assert.strictEqual(lifetime.etime, '00:00:04');

const old = win.toParsedProcesses(sample, undefined)[0];
assert.strictEqual(old.etime, '1-01:01:01');
const psLine = probe.parsePsLine(`${old.pid} ${old.cpu} ${old.rssKb} ${old.etime} ${old.command}`);
assert.ok(psLine, 'Windows etime must pass the ps etime pattern');
assert.strictEqual(probe.formatElapsed(old.etime).text, '1天1小时');
assert.strictEqual(win.formatEtime(59.9), '00:00:59');
assert.strictEqual(win.formatEtime(-5), '00:00:00');

const encoded = Buffer.from(win.WIN_SHELL_SCRIPT, 'utf16le').toString('base64');
assert.ok(/^[\x09\x0a\x0d\x20-\x7e]*$/.test(win.WIN_SHELL_SCRIPT), 'PowerShell source must be ASCII');
assert.ok(encoded.length < 30000, 'encoded command too long: ' + encoded.length);
const classify = (command) => probe.classifyCommand(command, {});
assert.strictEqual(classify('C:\\Users\\x\\AppData\\Local\\Programs\\cursor\\Cursor.exe --type=renderer'), 'cursor');
assert.strictEqual(classify('"C:\\Users\\x\\AppData\\Local\\Programs\\cursor\\Cursor.exe" --type=utility'), 'cursor');
assert.strictEqual(classify('C:\\Users\\x\\AppData\\Roaming\\npm\\node_modules\\@openai\\codex\\vendor\\codex-x86_64-pc-windows-msvc.exe'), 'codex');
assert.strictEqual(classify('C:\\Program Files\\DeepSeek Harness\\DeepSeek Harness.exe'), 'harness');
assert.strictEqual(classify('C:\\Users\\x\\AppData\\Local\\Programs\\WorkBuddy\\WorkBuddy.exe'), 'workbuddy');
assert.strictEqual(classify('C:\\Users\\x\\AppData\\Local\\Doubao\\Application\\Doubao.exe'), 'doubao');
assert.strictEqual(classify('C:\\Windows\\System32\\svchost.exe -k netsvcs'), null);
assert.strictEqual(classify('C:\\WINDOWS\\SysWOW64\\cmd.exe /k codex resume abc'), null);
assert.strictEqual(classify('powershell.exe -NoLogo -NoProfile -NonInteractive -ExecutionPolicy Bypass -EncodedCommand ' + encoded), null);
assert.strictEqual(classify('/Applications/Cursor.app/Contents/MacOS/Cursor'), 'cursor');
assert.strictEqual(classify('/Applications/DeepSeek Harness.app/Contents/MacOS/DeepSeek Harness'), 'harness');
assert.strictEqual(classify('/System/Library/CoreServices/CursorUIViewService'), null);

assert.strictEqual(win.parseWinIdle('I\t1234\nEND\n'), 1234);
assert.strictEqual(win.parseWinIdle('I\t-1\nEND\n'), -1);
assert.strictEqual(win.parseWinIdle('garbage'), -1);
assert.strictEqual(win.parseWinImage('X\tC:\\Users\\蔡徐坤\\AppData\\Local\\Programs\\cursor\\Cursor.exe\r\nEND\r\n'), 'C:\\Users\\蔡徐坤\\AppData\\Local\\Programs\\cursor\\Cursor.exe');
assert.strictEqual(win.parseWinImage('X\t\nEND\n'), null);

const id = 'a1b2c3d4-e5f6-7890-abcd-ef0123456789';
assert.strictEqual(host.isCodexDialogId(id), true);
assert.strictEqual(host.isCodexDialogId('short-id'), false);
assert.strictEqual(host.isCodexDialogId('a1b2c3d4e5f67890" & calc & "'), false);
assert.deepStrictEqual(host.codexResumeLaunches(mac, id), [
  { file: 'osascript', args: ['-e', `tell application "Terminal" to do script "codex resume ${id}"`], wait: true },
]);
assert.deepStrictEqual(host.codexResumeLaunches(pc, id), [
  { file: 'wt.exe', args: ['-w', '0', 'new-tab', 'cmd', '/k', 'codex', 'resume', id], wait: false },
  { file: 'cmd.exe', args: ['/c', 'start', '', 'cmd', '/k', 'codex', 'resume', id], wait: true },
]);
assert.deepStrictEqual(host.codexResumeLaunches(linux, id), []);
assert.deepStrictEqual(host.appLaunches(mac, ['豆包', 'Doubao'], null), [
  { file: 'open', args: ['-a', '豆包'], wait: true },
  { file: 'open', args: ['-a', 'Doubao'], wait: true },
]);
assert.deepStrictEqual(host.appLaunches(pc, ['Doubao'], 'C:\\Apps\\Doubao.exe'), [
  { file: 'C:\\Apps\\Doubao.exe', args: [], wait: false },
]);
assert.deepStrictEqual(host.appLaunches(pc, ['Doubao'], null), []);
const env = { ELECTRON_RUN_AS_NODE: '1', Electron_No_Attach_Console: '1', VSCODE_PID: '7', VSCODE_IPC_HOOK: 'x', PATH: 'C:\\bin' };
assert.deepStrictEqual(host.launchEnv(pc, env), { PATH: 'C:\\bin' });
assert.strictEqual(host.launchEnv(mac, env).ELECTRON_RUN_AS_NODE, '1');

assert.strictEqual(host.overlayBinary(mac, '/ext'), '/ext/bin/pet-overlay');
assert.strictEqual(host.overlayBinary(pc, 'C:\\ext'), 'C:\\ext\\bin\\win32\\pet-overlay.exe');
assert.strictEqual(host.overlayBinary(linux, '/ext'), null);

const installer = fs.readFileSync(path.join(__dirname, 'install-windows.ps1'));
assert.ok(installer[0] === 0xef && installer[1] === 0xbb && installer[2] === 0xbf, 'install-windows.ps1 must keep its UTF-8 BOM for Windows PowerShell 5.1');

const shellFlag = process.argv.indexOf('--shell');
const shellExe = shellFlag > 0 ? process.argv[shellFlag + 1] : process.platform === 'win32' ? 'powershell.exe' : '';
main().then(() => console.log(shellExe ? 'host ok, live shell ok' : 'host ok'), (error) => {
  console.error('check-host:', error.message);
  process.exit(1);
});

async function main() {
  await checkStage();
  if (shellExe) {
    await live(shellExe);
  }
}

async function checkStage() {
  const { stageOverlay } = require(path.join(out, 'companion', 'petHost.js'));
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'agent-pulse-stage-'));
  try {
    const bin = path.join(tmp, 'ext', 'bin', 'win32');
    fs.mkdirSync(bin, { recursive: true });
    const exe = path.join(bin, 'pet-overlay.exe');
    fs.writeFileSync(exe, 'one');
    fs.writeFileSync(path.join(bin, 'Microsoft.Web.WebView2.Core.dll'), 'core');
    fs.writeFileSync(path.join(bin, 'WebView2Loader.dll'), 'loader');
    fs.writeFileSync(path.join(bin, 'sqlite3.exe'), 'sqlite');
    const pet = path.join(tmp, 'pet');
    fs.mkdirSync(path.join(pet, 'overlay', 'left-from-a-crash.tmp-1'), { recursive: true });
    const first = await stageOverlay(exe, pet);
    assert.strictEqual(await stageOverlay(exe, pet), first);
    assert.notStrictEqual(path.dirname(first), bin);
    assert.deepStrictEqual(fs.readdirSync(path.dirname(first)).sort(), ['Microsoft.Web.WebView2.Core.dll', 'WebView2Loader.dll', 'pet-overlay.exe']);
    assert.deepStrictEqual(fs.readdirSync(path.join(pet, 'overlay')), [path.basename(path.dirname(first))]);
    fs.writeFileSync(exe, 'rebuilt');
    const second = await stageOverlay(exe, pet);
    assert.notStrictEqual(second, first);
    assert.strictEqual(fs.readFileSync(second, 'utf8'), 'rebuilt');
    assert.ok(!fs.existsSync(path.dirname(first)), 'old staged copy was not removed');
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
}

async function live(executable) {
  const { WinShell } = require(path.join(out, 'winShell.js'));
  const shell = new WinShell(executable);
  const marker = spawn(process.execPath, ['-e', 'setTimeout(() => {}, 30000)', '蔡徐坤-agent-pulse'], { stdio: 'ignore' });
  try {
    const first = await shell.request({ kind: 'sample' }, 30000);
    const a = win.parseWinSample(first);
    assert.ok(a, 'first sample did not parse');
    assert.ok(a.rows.length >= 50, 'only ' + a.rows.length + ' rows');
    assert.ok(a.rows.some((row) => row.pid === shell.pid), 'shell pid missing from its own sample');
    const before = process.cpuUsage();
    const burnUntil = Date.now() + 1000;
    while (Date.now() < burnUntil) {
      // 两次采样之间还包括 PowerShell 查询的耗时。
    }
    const usage = process.cpuUsage(before);
    const b = win.parseWinSample(await shell.request({ kind: 'sample' }, 15000));
    assert.ok(b, 'second sample did not parse');
    const self = win.toParsedProcesses(b, a).find((row) => row.pid === process.pid);
    assert.ok(self, 'own pid missing');
    assert.ok(self.rssKb > 0, 'own rss is 0');
    assert.ok(probe.parsePsLine(`${self.pid} ${self.cpu} ${self.rssKb} ${self.etime} node`), 'own etime did not parse');
    const usedMs = (usage.user + usage.system) / 1000;
    const sampledMs = self.cpu * (b.atMs - a.atMs) / 100;
    assert.ok(usedMs > 0 && Math.abs(sampledMs - usedMs) <= Math.max(50, usedMs * 0.15),
      `CPU time: probe ${sampledMs}ms, node ${usedMs}ms, sample interval ${b.atMs - a.atMs}ms`);
    if (process.platform === 'win32') {
      const tagged = b.rows.find((row) => row.pid === marker.pid);
      assert.ok(tagged && tagged.command.includes('蔡徐坤-agent-pulse'), 'Chinese command line did not survive: ' + (tagged && tagged.command));
      const image = win.parseWinImage(await shell.request({ kind: 'image', pids: [process.pid] }, 15000));
      assert.ok(image && /node\.exe$/i.test(image), 'image ' + image);
    }
    const idle = await shell.request({ kind: 'idle' }, 30000);
    assert.ok(/^I\t-?\d+\r?$/m.test(idle), 'idle reply ' + JSON.stringify(idle));
    const killed = shell.pid;
    process.kill(killed);
    // 刚被杀掉时这一问可能拿到空串，下一问必须换一个新进程答上。
    let again = win.parseWinSample(await shell.request({ kind: 'sample' }, 30000));
    if (!again) {
      again = win.parseWinSample(await shell.request({ kind: 'sample' }, 30000));
    }
    assert.ok(again && shell.pid !== killed, 'shell did not respawn after a kill');
    console.log('live rows', a.rows.length, 'own cpu', self.cpu.toFixed(1), 'idle', win.parseWinIdle(idle));
  } finally {
    marker.kill();
    shell.dispose();
  }
}
