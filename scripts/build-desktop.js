const fs = require('node:fs');
const path = require('node:path');
const { execFileSync } = require('node:child_process');

const art = process.env.AGENTPULSE_ART_DIR ? path.resolve(process.env.AGENTPULSE_ART_DIR) : '';
if (art) process.env.AGENTPULSE_ART_DIR = art;
process.chdir(path.join(__dirname, '..'));
const mac = process.platform === 'darwin';
if (!mac && process.platform !== 'win32') throw new Error('请在 macOS 或 Windows 上构建。');
if (Number(process.versions.node.split('.')[0]) < 20) throw new Error('需要 Node.js 20 或更新版本。');

const output = path.resolve(art ? '.cache/desktop-personal' : '.cache/desktop');
const app = path.join(output, mac ? 'AgentPulse.app' : 'AgentPulse');
const resources = path.join(app, mac ? 'Contents/Resources' : 'resources');
const archive = path.join(output, `AgentPulse-${mac ? 'macOS' : 'Windows'}-${process.arch}.zip`);

function run(file, ...args) {
  if (!process.env.GITHUB_ACTIONS) return execFileSync(file, args, { stdio: 'inherit' });
  try {
    process.stdout.write(execFileSync(file, args, { stdio: 'pipe' }));
  } catch (error) {
    const output = [error.stdout, error.stderr].filter(Boolean).map(buffer => buffer.toString().trim()).join('\n');
    const reason = output.trim().split(/\r?\n/).slice(-18).join(' ').slice(-1700);
    console.error(`::error::${path.basename(file)}: ${reason.replaceAll('%', '%25')}`);
    throw error;
  }
}

const png = Buffer.from('89504e470d0a1a0a', 'hex');
function readArt(name, limit, signature) {
  const file = path.join(art, name);
  if (fs.statSync(file).size > limit) throw new Error(`${file} 超过 ${limit / 1024} KB。`);
  const data = fs.readFileSync(file);
  if (!data.subarray(0, signature.length).equals(signature)) throw new Error(`${file} 格式不对。`);
  return data;
}

function copy(source, dest = source) {
  const target = path.join(resources, dest);
  fs.mkdirSync(path.dirname(target), { recursive: true });
  fs.copyFileSync(source, target);
}

fs.rmSync(app, { force: true, recursive: true });
fs.mkdirSync(resources, { recursive: true });
if (mac) {
  run(process.execPath, require.resolve('typescript/bin/tsc'), '-p', '.');
  const bin = path.join(app, 'Contents/MacOS');
  const overlay = path.join(resources, 'bin/pet-overlay');
  fs.mkdirSync(bin);
  fs.mkdirSync(path.dirname(overlay));
  run(process.execPath, 'scripts/desktop-icons.js');
  copy(art ? '.cache/desktop-personal-icon/AgentPulse.icns' : '.cache/AgentPulse.icns', 'AgentPulse.icns');
  if (art) fs.writeFileSync(path.join(resources, 'AgentPulseMenu.png'), readArt('menu.png', 1024 * 1024, png));
  fs.copyFileSync('native/macos/Info.plist', path.join(app, 'Contents/Info.plist'));
  fs.copyFileSync(process.execPath, path.join(bin, 'node'));
  const flags = ['-fobjc-arc', '-O2', '-mmacosx-version-min=13.5', '-framework', 'Cocoa', '-framework'];
  run('clang', ...flags, 'ServiceManagement', 'native/macos/AgentPulse.m', '-o', path.join(bin, 'AgentPulse'));
  run('clang', ...flags, 'WebKit', 'native/macos/PetOverlay.m', '-o', overlay);
  run('codesign', '--force', '-s', '-', overlay);
} else {
  run('powershell.exe', '-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', 'scripts/install-windows.ps1', '-BuildOnly');
  const icon = art ? path.join(art, 'icon.ico') : path.resolve('media', 'AgentPulse.ico');
  if (art) readArt('icon.ico', 4 * 1024 * 1024, Buffer.from([0, 0, 1, 0]));
  const csc = path.join(process.env.WINDIR, 'Microsoft.NET/Framework64/v4.0.30319/csc.exe');
  run(csc, '/nologo', '/target:winexe', '/codepage:65001', '/optimize+', `/win32icon:${icon}`,
    '/r:System.Windows.Forms.dll', '/r:System.Drawing.dll', `/out:${path.join(app, 'AgentPulse.exe')}`,
    path.resolve('native', 'windows', 'AgentPulse.cs'));
  copy(process.execPath, 'node.exe');
  for (const file of ['pet-overlay.exe', 'Microsoft.Web.WebView2.Core.dll', 'WebView2Loader.dll',
    'WebView2-LICENSE.txt', 'WebView2-NOTICE.txt', 'sqlite3.exe']) copy(`bin/win32/${file}`);
}

copy('LICENSE');
const nodeRoot = path.dirname(process.execPath);
const license = ['LICENSE', 'LICENSE.txt', '../LICENSE'].map(name => path.resolve(nodeRoot, name)).find(fs.existsSync);
if (license) {
  copy(license, 'Node-LICENSE.txt');
} else {
  if (process.env.GITHUB_ACTIONS) console.log(`::notice::Node ${process.version} has no local LICENSE; fetching the matching license.`);
  run('curl', '-fsSL', '--max-time', '30', `https://raw.githubusercontent.com/nodejs/node/${process.version}/LICENSE`,
    '-o', path.join(resources, 'Node-LICENSE.txt'));
}
copy('media/companion.html');
copy('media/skins.js');
if (art) {
  const name = JSON.parse(readArt('skin.json', 64 * 1024, Buffer.alloc(0)).toString('utf8')).name;
  const label = typeof name === 'string' ? name.trim() : '';
  if (!label || [...label].length > 32 || /[\u0000-\u001f\u007f]/.test(label)) {
    throw new Error('skin.json 的 name 必须是 1 到 32 个字符的单行文字。');
  }
  const frames = {};
  for (const state of ['idle', 'blink', 'running', 'done', 'alert', 'asleep', 'dnd']) {
    frames[state] = `data:image/png;base64,${readArt(`${state}.png`, 1024 * 1024, png).toString('base64')}`;
  }
  fs.writeFileSync(path.join(resources, 'media/personal.json'), JSON.stringify({ name: label, frames }));
}
for (const entry of ['desktop', 'collect', 'host', 'launch', 'types', 'winShell']) copy(`out/${entry}.js`);
for (const dir of ['companion', 'probes']) {
  for (const file of fs.readdirSync(`src/${dir}`)) {
    if (file.endsWith('.ts')) copy(`out/${dir}/${file.slice(0, -3)}.js`);
  }
}

fs.rmSync(archive, { force: true });
if (mac) {
  run('codesign', '--force', '-s', '-', app);
  run('codesign', '--verify', '--deep', '--strict', app);
  run('ditto', '-c', '-k', '--norsrc', '--keepParent', app, archive);
} else {
  run('tar.exe', '-a', '-cf', archive, '-C', output, path.basename(app));
}
console.log(archive);
