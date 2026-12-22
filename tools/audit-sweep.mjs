// How both visual audits walk the app: which theme/language/viewport combinations exist, how they are
// split across CI machines (--shard=i/n) and how many pages run at once here (--jobs=n).
import os from 'node:os';
import { LOCALES, THEMES, VIEWPORTS, waitForSettled } from './f1-states.mjs';

// Every selected state for all seven EN themes and RU/HE in midnight and daylight; kit_* states elsewhere.
const FULL = new Set([
  'en|midnight', 'en|felt', 'en|slate', 'en|dusk', 'en|contrast', 'en|daylight', 'en|paper',
  'ru|midnight', 'ru|daylight', 'he|midnight', 'he|daylight',
]);

const numberArg = (argv, name) => argv.find((a) => a.startsWith(`--${name}=`))?.slice(name.length + 3);

export function parseSweepArgs(argv = process.argv.slice(2)) {
  const [shard, shards] = (numberArg(argv, 'shard') ?? '1/1').split('/').map(Number);
  if (!(shards >= 1 && shard >= 1 && shard <= shards)) throw new Error('--shard wants i/n, such as 2/4');
  const jobs = Number(numberArg(argv, 'jobs') ?? Math.max(1, Math.min(4, Math.floor(os.availableParallelism() / 2))));
  return { shard, shards, jobs };
}

/** The combinations this shard checks. Biggest first and dealt to the lightest shard, so shards end together. */
export function sweepCombos(states, { shard, shards }) {
  const combos = VIEWPORTS.flatMap((vp) =>
    THEMES.flatMap((theme) =>
      LOCALES.map((lang) => ({
        vp,
        theme,
        lang,
        states: FULL.has(`${lang}|${theme}`) ? states : states.filter((st) => st.label.startsWith('kit_')),
      })),
    ),
  ).filter((c) => c.states.length > 0);
  const loads = new Array(shards).fill(0);
  const mine = [];
  for (const combo of [...combos].sort((a, b) => b.states.length - a.states.length)) {
    const lightest = loads.indexOf(Math.min(...loads));
    loads[lightest] += combo.states.length;
    if (lightest === shard - 1) mine.push(combo);
  }
  return mine;
}

/** Runs `work` over `items`, `jobs` at a time. */
export async function pool(items, jobs, work) {
  let next = 0;
  await Promise.all(
    Array.from({ length: Math.min(jobs, items.length) }, async () => {
      while (next < items.length) await work(items[next++]);
    }),
  );
}

/** Visits every state of every combination; each worker keeps its own page per viewport. */
export async function sweep({ browser, url, combos, jobs, pageErrors, visit }) {
  const idle = new Map();
  await pool(combos, jobs, async (combo) => {
    const { vp, theme, lang, states } = combo;
    const size = `${vp.width}x${vp.height}`;
    let page = idle.get(size)?.pop();
    if (!page) {
      page = await browser.newPage({ viewport: vp });
      page.on('pageerror', (err) => pageErrors.push(`${size}: ${err.message}`));
      await page.goto(url, { waitUntil: 'networkidle' });
      await waitForSettled(page);
    }
    for (const st of states) {
      await page.evaluate(
        (next) => window.__riverlineTest.setState({ ...next.patch, theme: next.theme, lang: next.lang, motion: 'reduced' }),
        { patch: st.patch, theme, lang },
      );
      await waitForSettled(page);
      await visit(page, combo, st);
    }
    if (!idle.has(size)) idle.set(size, []);
    idle.get(size).push(page);
  });
}
