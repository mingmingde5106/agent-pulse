const fs = require('node:fs');
const { execFileSync } = require('node:child_process');

const dir = '.cache/AgentPulse.iconset';
fs.mkdirSync(dir, { recursive: true });
const images = new Map();
for (const size of [16, 32, 128, 256, 512]) {
  for (const scale of [1, 2]) {
    const file = `${dir}/icon_${size}x${size}${scale === 1 ? '' : '@2x'}.png`;
    const pixels = size * scale;
    execFileSync('sips', ['-s', 'format', 'png', '-Z', String(pixels), 'media/desktop.svg', '--out', file]);
    if (pixels <= 256) images.set(pixels, fs.readFileSync(file));
  }
}
execFileSync('iconutil', ['-c', 'icns', dir, '-o', '.cache/AgentPulse.icns']);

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
  fs.writeFileSync('media/AgentPulse.ico', Buffer.concat([header, ...images.values()]));
}
