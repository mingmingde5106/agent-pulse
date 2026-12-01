const { spawn } = require('child_process');
const { existsSync, readFileSync } = require('fs');
const path = require('path');

function findRoot(start) {
  if (process.env.AGENT_PULSE_ROOT && process.env.AGENT_PULSE_ROOT.trim()) {
    return process.env.AGENT_PULSE_ROOT.trim();
  }
  let dir = start;
  for (let i = 0; i < 8; i += 1) {
    const manifest = path.join(dir, 'package.json');
    if (existsSync(manifest)) {
      try {
        const data = JSON.parse(readFileSync(manifest, 'utf8'));
        if (data && data.name === 'agent-pulse' && existsSync(path.join(dir, 'src', 'probes', 'aggregator.ts'))) {
          return dir;
        }
      } catch {
        // 继续向上找仓库根。
      }
    }
    const parent = path.dirname(dir);
    if (parent === dir) {
      break;
    }
    dir = parent;
  }
  return '';
}

const root = findRoot(__dirname);
if (!root) {
  process.stderr.write('找不到 AgentPulse 仓库。在仓库里运行，或设置 AGENT_PULSE_ROOT。\n');
  process.exit(1);
}
const collect = path.join(root, 'out', 'collect.js');
if (!existsSync(collect)) {
  process.stderr.write('还没有 out/collect.js。先在仓库里执行 npm run compile。\n');
  process.exit(1);
}
const child = spawn(process.execPath, [collect, ...process.argv.slice(2)], { stdio: 'inherit' });
child.on('exit', (code) => {
  process.exit(code == null ? 1 : code);
});
