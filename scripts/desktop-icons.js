const fs = require('node:fs');
const path = require('node:path');
const { execFileSync } = require('node:child_process');

const art = process.env.AGENTPULSE_ART_DIR ? path.resolve(process.env.AGENTPULSE_ART_DIR) : '';
const work = art ? '.cache/desktop-personal-icon' : '.cache';
let source = 'media/desktop.svg';
if (art) {
  source = path.join(art, 'icon.png');
  const size = fs.statSync(source).size;
  const head = Buffer.alloc(8);
  const fd = fs.openSync(source, 'r');
  fs.readSync(fd, head, 0, 8, 0);
  fs.closeSync(fd);
  if (size > 8 * 1024 * 1024 || !head.equals(Buffer.from('89504e470d0a1a0a', 'hex'))) {
    throw new Error(`${source} 必须是不超过 8 MB 的 PNG。`);
  }
}

const dir = `${work}/AgentPulse.iconset`;
if (art) fs.rmSync(dir, { force: true, recursive: true });
fs.mkdirSync(dir, { recursive: true });
const images = new Map();
for (const size of [16, 32, 128, 256, 512]) {
  for (const scale of [1, 2]) {
    const file = `${dir}/icon_${size}x${size}${scale === 1 ? '' : '@2x'}.png`;
    const pixels = size * scale;
    execFileSync('sips', ['-s', 'format', 'png', '-Z', String(pixels), source, '--out', file]);
    if (pixels <= 256) images.set(pixels, fs.readFileSync(file));
  }
}
execFileSync('iconutil', ['-c', 'icns', dir, '-o', `${work}/AgentPulse.icns`]);

if (process.argv.includes('--ico')) {
  const header = Buffer.alloc(6 + images.size * 16);
  header.writeUInt16LE(1, 2);
  header.writeUInt16LE(images.size, 4);
  let index = 6;
  let offset = header.length;
  for (const [size, image] of images) {
    header[index] = header[index + 1] = size % 256;
    header.writeUInt16LE(1, index + 4);
    header.writeUInt16LE(32, index + 6);
    header.writeUInt32LE(image.length, index + 8);
    header.writeUInt32LE(offset, index + 12);
    index += 16;
    offset += image.length;
  }
  fs.writeFileSync(art ? `${work}/AgentPulse.ico` : 'media/AgentPulse.ico', Buffer.concat([header, ...images.values()]));
}
