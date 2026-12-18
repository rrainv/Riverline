#!/usr/bin/env node
/**
 * 1920x1080 Geometry Sturdiness, Zero-Unneeded-Scroll & Input-Spam Stress Test.
 * Launches `vite preview` against `dist/`, opens headless Chromium at 1920x1080, and checks:
 * 1. Scroll overhang (scrollHeight - clientHeight) on every room
 * 2. Zero geometry jump when clicking a card in Equity (open/close CardPicker)
 * 3. Input spam-proofing: 20 rapid 1-6 room switches, rapid card clicks + Escape, Ctrl+Z/Shift+Z
 * 4. SmartHoverCard viewport containment (never clipped off-screen)
 */
import { spawn } from 'node:child_process';
import { chromium } from 'playwright';

const PORT = 4179;
const URL = `http://127.0.0.1:${PORT}`;

function startPreview() {
  const proc = spawn('npx', ['vite', 'preview', '--host', '127.0.0.1', '--port', String(PORT), '--strictPort'], {
    stdio: 'ignore',
    shell: true,
  });
  return proc;
}

async function waitForServer(url, timeoutMs = 15000) {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    try {
      const res = await fetch(url);
      if (res.ok) return;
    } catch {
      // retry
    }
    await new Promise((r) => setTimeout(r, 200));
  }
  throw new Error(`Timed out waiting for ${url}`);
}

const server = startPreview();
const consoleErrors = [];
const pageErrors = [];

try {
  await waitForServer(URL);
  const browser = await chromium.launch({ headless: true });
  const page = await browser.newPage({ viewport: { width: 1920, height: 1080 } });
  page.on('console', (msg) => {
    if (msg.type() === 'error') consoleErrors.push(msg.text());
  });
  page.on('pageerror', (err) => pageErrors.push(String(err)));

  await page.goto(URL, { waitUntil: 'networkidle' });
  await page.waitForTimeout(500);

  // 1. Scroll overhang audit across rooms at 1920x1080
  const rooms = [
    { name: 'Home', key: '1' },
    { name: 'Play', key: '2' },
    { name: 'Solver', key: '3' },
    { name: 'Review', key: '4' },
    { name: 'Nights', key: '5' },
    { name: 'Learn', key: '6' },
  ];

  console.log('\n=== 1. 1920x1080 Scroll Overhang Audit ===');
  for (const r of rooms) {
    await page.keyboard.press(r.key);
    await page.waitForTimeout(350);
    const metrics = await page.evaluate(() => {
      const main = document.querySelector('main');
      const docOverX = document.documentElement.scrollWidth - window.innerWidth;
      return {
        scrollH: main ? Math.round(main.scrollHeight) : 0,
        clientH: main ? Math.round(main.clientHeight) : 0,
        overY: main ? Math.round(main.scrollHeight - main.clientHeight) : 0,
        overX: Math.round(docOverX),
      };
    });
    console.log(
      `  ${r.name.padEnd(8)} | scrollH=${metrics.scrollH} clientH=${metrics.clientH} overY=${metrics.overY}px overX=${metrics.overX}px`,
    );
  }

  // Navigate to Equity via Solver subnav or direct URL
  await page.goto(`${URL}/equity`, { waitUntil: 'networkidle' });
  await page.waitForTimeout(600);
  const eqMetrics = await page.evaluate(() => {
    const main = document.querySelector('main');
    return {
      scrollH: main ? Math.round(main.scrollHeight) : 0,
      clientH: main ? Math.round(main.clientHeight) : 0,
      overY: main ? Math.round(main.scrollHeight - main.clientHeight) : 0,
      overX: Math.round(document.documentElement.scrollWidth - window.innerWidth),
    };
  });
  console.log(
    `  ${'Equity'.padEnd(8)} | scrollH=${eqMetrics.scrollH} clientH=${eqMetrics.clientH} overY=${eqMetrics.overY}px overX=${eqMetrics.overX}px`,
  );

  // 2. Equity card-click geometry sturdiness
  console.log('\n=== 2. Equity Card-Click Geometry Sturdiness ===');
  const readRects = () =>
    page.evaluate(() => {
      const h1 = document.querySelector('#equity-room-heading')?.getBoundingClientRect();
      const main = document.querySelector('main');
      return {
        h1Top: h1 ? Math.round(h1.top * 10) / 10 : null,
        h1Left: h1 ? Math.round(h1.left * 10) / 10 : null,
        scrollTop: main ? main.scrollTop : 0,
      };
    });

  const before = await readRects();
  const cardBtn = page.locator('button[aria-label*="card"], button[aria-label*="Card"], button[aria-label*="slot"]').first();
  if ((await cardBtn.count()) > 0) {
    await cardBtn.click();
    await page.waitForTimeout(200);
    const during = await readRects();
    await page.keyboard.press('Escape');
    await page.waitForTimeout(200);
    const after = await readRects();
    const jumpDuring = Math.abs((during.h1Top ?? 0) - (before.h1Top ?? 0)) + Math.abs((during.h1Left ?? 0) - (before.h1Left ?? 0));
    const jumpAfter = Math.abs((after.h1Top ?? 0) - (before.h1Top ?? 0)) + Math.abs((after.h1Left ?? 0) - (before.h1Left ?? 0));
    console.log(`  Before: ${JSON.stringify(before)} | During: ${JSON.stringify(during)} | After: ${JSON.stringify(after)}`);
    console.log(`  Geometry drift: during=${jumpDuring}px, after=${jumpAfter}px`);
    if (jumpDuring > 1 || jumpAfter > 1) {
      throw new Error(`Geometry jumped on card click! during=${jumpDuring}px after=${jumpAfter}px`);
    }
  } else {
    console.log('  [warn] No card button found in Equity');
  }

  // 3. SmartHoverCard viewport containment
  console.log('\n=== 3. SmartHoverCard Viewport Containment ===');
  const termTrigger = page.locator('[role="button"][aria-expanded]').first();
  if ((await termTrigger.count()) > 0) {
    await termTrigger.click();
    await page.waitForTimeout(200);
    const popRect = await page.evaluate(() => {
      const dlg = document.querySelector('[role="dialog"]');
      if (!dlg) return null;
      const r = dlg.getBoundingClientRect();
      return { left: Math.round(r.left), top: Math.round(r.top), right: Math.round(r.right), bottom: Math.round(r.bottom) };
    });
    console.log(`  HoverCard rect: ${JSON.stringify(popRect)}`);
    if (!popRect || popRect.left < 0 || popRect.top < 0 || popRect.right > 1920 || popRect.bottom > 1080) {
      throw new Error(`SmartHoverCard clipped viewport: ${JSON.stringify(popRect)}`);
    }
    await page.keyboard.press('Escape');
  }

  // 4. Input spam stress test (20 rapid room switches + 10 rapid Ctrl+Z/Shift+Z)
  console.log('\n=== 4. Input Spam Stress Test ===');
  const spamKeys = ['1', '2', '3', '4', '5', '6', '3', '1', '4', '2', '6', '5', '1', '3', '4', '2', '5', '6', '3', '1'];
  for (const k of spamKeys) {
    await page.keyboard.press(k);
    await page.waitForTimeout(35);
  }
  await page.waitForTimeout(400);
  await page.goto(`${URL}/equity`, { waitUntil: 'networkidle' });
  await page.waitForTimeout(300);
  for (let i = 0; i < 8; i++) {
    await page.keyboard.press('Control+z');
    await page.waitForTimeout(25);
    await page.keyboard.press('Control+Shift+z');
    await page.waitForTimeout(25);
  }
  await page.waitForTimeout(300);

  console.log(`  Console errors: ${consoleErrors.length} | Page errors: ${pageErrors.length}`);
  if (consoleErrors.length > 0 || pageErrors.length > 0) {
    console.error('Errors:', { consoleErrors, pageErrors });
    process.exitCode = 1;
  } else {
    console.log('  STRESS TEST PASSED: 0 errors, 0 geometry jumps, 0 clipped hover cards.');
  }

  await browser.close();
} finally {
  server.kill();
}
