const fs = require('fs');
const vm = require('vm');
const path = require('path');

const root = path.join(__dirname, '..');
const sandbox = { window: {} };
vm.runInNewContext(fs.readFileSync(path.join(root, 'media/skins.js'), 'utf8'), sandbox);
const skins = sandbox.window.PET_SKINS;
const themes = sandbox.window.PET_THEMES;
if (!Array.isArray(skins) || skins.length !== 35) {
  throw new Error('expected 35 skins');
}
if (!Array.isArray(themes) || themes.length !== 6) {
  throw new Error('expected 6 themes');
}
const ids = skins.map((skin) => skin.id);
if (new Set(ids).size !== ids.length) {
  throw new Error('duplicate skin id');
}
for (const skin of skins) {
  if (!themes.some((theme) => theme.id === skin.theme)) {
    throw new Error('missing theme for ' + skin.id);
  }
  const art = sandbox.window.skinArt(skin, '-live');
  if (art.includes('{id}') || !art.includes('eyes--idle') || !art.includes(skin.id + '-live')) {
    throw new Error('skin art did not render ' + skin.id);
  }
}
const ts = fs.readFileSync(path.join(root, 'src/companion/skinIds.ts'), 'utf8');
for (const id of ids) {
  if (!ts.includes("'" + id + "'")) {
    throw new Error('skinIds.ts missing ' + id);
  }
}
for (const id of Object.values(sandbox.window.PET_LEGACY_SKIN)) {
  if (!ids.includes(id)) {
    throw new Error('legacy target missing ' + id);
  }
}
if (sandbox.window.resolveSkinId('e') !== 'duo' || sandbox.window.resolveSkinId('capsule') !== 'capsule') {
  throw new Error('legacy resolve failed');
}
console.log('skins ok', ids.length);
