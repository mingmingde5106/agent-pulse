const fs = require('node:fs');
const path = require('node:path');
const { execFileSync } = require('node:child_process');

process.chdir(path.join(__dirname, '..'));
const mac = process.platform === 'darwin';
if (!mac && process.platform !== 'win32') throw new Error('请在 macOS 或 Windows 上构建。');
if (Number(process.versions.node.split('.')[0]) < 20) throw new Error('需要 Node.js 20 或更新版本。');

const output = path.resolve('.cache/desktop');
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
  copy('.cache/AgentPulse.icns', 'AgentPulse.icns');
  fs.copyFileSync('native/macos/Info.plist', path.join(app, 'Contents/Info.plist'));
  fs.copyFileSync(process.execPath, path.join(bin, 'node'));
  const flags = ['-fobjc-arc', '-O2', '-mmacosx-version-min=13.5', '-framework', 'Cocoa', '-framework'];
  run('clang', ...flags, 'ServiceManagement', 'native/macos/AgentPulse.m', '-o', path.join(bin, 'AgentPulse'));
  run('clang', ...flags, 'WebKit', 'native/macos/PetOverlay.m', '-o', overlay);
  run('codesign', '--force', '-s', '-', overlay);
} else {
  run('powershell.exe', '-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', 'scripts/install-windows.ps1', '-BuildOnly');
  const csc = path.join(process.env.WINDIR, 'Microsoft.NET/Framework64/v4.0.30319/csc.exe');
  run(csc, '/nologo', '/target:winexe', '/codepage:65001', '/optimize+', `/win32icon:${path.resolve('media', 'AgentPulse.ico')}`,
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
