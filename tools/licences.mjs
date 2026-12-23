// Collects the licence texts of everything that ships in the installer into one file next to the app.
// Run after a dependency changes: npm run licences
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';

const OUT = 'src-tauri/resources/LICENCES.txt';
// The parts named on the About page; the installer's file lists every one.
const ABOUT_OUT = 'src/ui/rooms/settings/thirdParty.json';
const ABOUT_PURPOSE = {
  preact: 'UI component runtime',
  '@preact/signals': 'Reactive signal state',
  '@fontsource-variable/inter': 'Local Inter variable font files',
  '@fontsource-variable/rubik': 'Local Rubik variable font files',
  tauri: 'Desktop window and file access',
  'onnxruntime (microsoft/onnxruntime)': 'Runs the flop network on this computer',
};
// Packages that leave the text out of their release: the copy in their own repository.
const TEXT_IN_REPOSITORY = {
  'alloc-stdlib': 'dropbox/rust-alloc-no-stdlib/master/LICENSE',
  'webview2-com': 'wravery/webview2-rs/main/LICENSE',
  'webview2-com-macros': 'wravery/webview2-rs/main/LICENSE',
  'webview2-com-sys': 'wravery/webview2-rs/main/LICENSE',
};
const ORT_VERSION = /v?(\d+\.\d+\.\d+)/.exec(fs.readFileSync('.github/actions/fetch-onnxruntime/action.yml', 'utf8'))[1];
const parts = [];
const missing = [];
const seen = new Map();
const about = [];

function add({ name, version, licence, source, texts }) {
  if (texts.length === 0) missing.push(`${name} ${version} (${licence})`);
  parts.push({ title: `${name} ${version} · ${licence}${source ? ` · ${source}` : ''}`, texts });
  if (ABOUT_PURPOSE[name]) about.push({ pkg: name, version, purpose: ABOUT_PURPOSE[name], licence });
}
async function download(file) {
  const res = await fetch(`https://raw.githubusercontent.com/${file}`);
  if (!res.ok) throw new Error(`${file}: ${res.status}`);
  return (await res.text()).replace(/\r\n/g, '\n').trim();
}
function licenceFiles(dir) {
  return fs
    .readdirSync(dir)
    .filter((f) => /^(licen[cs]e|copying|notice|unlicense)/i.test(f) && fs.statSync(path.join(dir, f)).isFile())
    .map((f) => fs.readFileSync(path.join(dir, f), 'utf8').replace(/\r\n/g, '\n').trim());
}

for (const name of [...Object.keys(JSON.parse(fs.readFileSync('package.json', 'utf8')).dependencies), '@preact/signals-core']) {
  const dir = path.join('node_modules', name);
  const pkg = JSON.parse(fs.readFileSync(path.join(dir, 'package.json'), 'utf8'));
  add({ name, version: pkg.version, licence: pkg.license, texts: licenceFiles(dir) });
}

const meta = JSON.parse(
  execFileSync(
    'cargo',
    ['metadata', '--format-version', '1', '--locked', '--manifest-path', 'src-tauri/Cargo.toml', '--filter-platform', 'x86_64-pc-windows-msvc'],
    { maxBuffer: 1 << 28 },
  ),
);
const cssparser = meta.packages.find((p) => p.name === 'cssparser' && p.license === 'MPL-2.0');
const mplText = licenceFiles(path.dirname(cssparser.manifest_path))[0];
const nodes = new Map(meta.resolve.nodes.map((n) => [n.id, n]));
const shipped = new Set();
const queue = [meta.resolve.root];
while (queue.length > 0) {
  const id = queue.pop();
  if (shipped.has(id)) continue;
  shipped.add(id);
  for (const dep of nodes.get(id).deps) {
    // Build and test helpers do not end up in the program.
    if (dep.dep_kinds.some((k) => k.kind === null)) queue.push(dep.pkg);
  }
}
for (const pkg of meta.packages.filter((p) => shipped.has(p.id) && p.source).sort((a, b) => a.name.localeCompare(b.name))) {
  let texts = licenceFiles(path.dirname(pkg.manifest_path));
  if (texts.length === 0 && TEXT_IN_REPOSITORY[pkg.name]) texts = [await download(TEXT_IN_REPOSITORY[pkg.name])];
  // MPL-2.0 has one standard text, and asks that people are told where the source is.
  if (texts.length === 0 && pkg.license === 'MPL-2.0') texts = [mplText];
  add({ name: pkg.name, version: pkg.version, licence: pkg.license ?? 'see text', source: pkg.repository, texts });
}

add({
  name: 'onnxruntime (microsoft/onnxruntime)',
  version: ORT_VERSION,
  licence: 'MIT',
  texts: await Promise.all(
    ['LICENSE', 'ThirdPartyNotices.txt'].map((f) => download(`microsoft/onnxruntime/v${ORT_VERSION}/${f}`)),
  ),
});

// The same text ships once, under every name that uses it.
for (const { title, texts } of parts) {
  for (const text of texts) {
    if (!seen.has(text)) seen.set(text, []);
    seen.get(text).push(title);
  }
}
const body = [...seen].map(([text, titles]) => `${titles.join('\n')}\n\n${text}`).join(`\n\n${'='.repeat(78)}\n\n`);
fs.writeFileSync(OUT, `Riverline includes the software below. Each part belongs to its authors and keeps its own licence.\n\n${'='.repeat(78)}\n\n${body}\n`);
fs.writeFileSync(ABOUT_OUT, `${JSON.stringify(about, null, 2)}\n`);
console.log(`${parts.length} parts, ${seen.size} texts, ${Math.round(fs.statSync(OUT).size / 1024)} KB`);
if (missing.length > 0) {
  console.error(`No licence text for:\n  ${missing.join('\n  ')}`);
  process.exit(1);
}
