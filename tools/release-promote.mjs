#!/usr/bin/env node
// Promote an audit build (a GitHub pre-release) to the stable channel (AK-8).
//
//   npm run release:promote -- v0.3.0              promote and mark it "Latest"
//   npm run release:promote -- v0.3.0 --dry-run    only run the checks
//   npm run release:promote -- v0.2.34 --not-latest  clear the pre-release flag, leave "Latest" alone
//
// Installed copies update from releases/latest/download/latest.json. GitHub's "Latest" skips
// pre-releases, so a build reaches installed copies only once it is promoted with "Latest".
// Needs the GitHub CLI (`gh`), signed in locally or given GH_TOKEN in Actions.
import { execFileSync } from 'node:child_process';

const args = process.argv.slice(2);
const tag = args.find((a) => !a.startsWith('--'));
const dryRun = args.includes('--dry-run');
const notLatest = args.includes('--not-latest');

function fail(message) {
  console.error(`release:promote: ${message}`);
  process.exit(1);
}

function gh(ghArgs) {
  return execFileSync('gh', ghArgs, { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });
}

if (!tag || !/^v\d+\.\d+\.\d+$/.test(tag)) {
  fail('give a release tag such as v0.3.0');
}

let release;
try {
  release = JSON.parse(gh(['release', 'view', tag, '--json', 'tagName,isDraft,isPrerelease,assets,url']));
} catch {
  fail(`no release named ${tag}`);
}

const assetNames = release.assets.map((a) => a.name);
if (release.isDraft) fail(`${tag} is still a draft; publish it first`);
if (!assetNames.includes('latest.json')) {
  fail(`${tag} has no latest.json, so installed copies would find nothing to update to`);
}
if (!assetNames.some((n) => n.endsWith('_x64-setup.exe'))) {
  fail(`${tag} has no Windows installer (*_x64-setup.exe)`);
}

console.log(`${tag}: pre-release=${release.isPrerelease}, assets ok (${assetNames.length} files)`);
if (dryRun) {
  console.log('dry run: nothing changed');
  process.exit(0);
}

gh(['release', 'edit', tag, '--prerelease=false', notLatest ? '--latest=false' : '--latest']);
const after = JSON.parse(gh(['release', 'view', tag, '--json', 'isPrerelease']));
if (after.isPrerelease) fail(`${tag} is still marked pre-release after the edit`);
console.log(
  notLatest
    ? `${tag} is no longer a pre-release; "Latest" was left as it was`
    : `${tag} is now the stable "Latest" release; installed copies will offer it`,
);
console.log(release.url);
