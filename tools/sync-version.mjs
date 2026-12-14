// v1.17.0 (audit ARC-01): package.json is the only place a release number is typed.
// `npm version <x.y.z> --no-git-tag-version` bumps package.json / package-lock.json and then runs this script (npm "version"
// lifecycle), which writes the same number into src/config.js (APP_VERSION) and sw.js (PWA cache VERSION).
// Run by hand after editing package.json: node tools/sync-version.mjs. test/release-contract.mjs checks they match.
import fs from 'node:fs';

const root = new URL('../', import.meta.url);
const v = JSON.parse(fs.readFileSync(new URL('package.json', root), 'utf8')).version;
if (!/^\d+\.\d+\.\d+$/.test(v)) throw new Error(`package.json version "${v}" is not x.y.z`);
const edit = (file, re, line) => {
  const p = new URL(file, root); const s = fs.readFileSync(p, 'utf8');
  if (!re.test(s)) throw new Error(`${file}: version line not found`);
  fs.writeFileSync(p, s.replace(re, line));
};
edit('src/config.js', /export const APP_VERSION = '[^'\n]*';/, `export const APP_VERSION = 'web ${v}';`);
edit('sw.js', /const VERSION = 'v[^'\n]*';/, `const VERSION = 'v${v}';`);
const log = fs.readFileSync(new URL('CHANGELOG.md', root), 'utf8');
console.log(`version ${v} → src/config.js, sw.js${log.includes(`**v${v} `) ? '' : `\n⚠ CHANGELOG.md has no entry "**v${v} (…)" yet – add it before the release`}`);
