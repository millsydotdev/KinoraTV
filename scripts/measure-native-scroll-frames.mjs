// scripts/measure-native-scroll-frames.mjs
// Measures real-world scroll frame times and FPS in native WebKitGTK with 10,000 channels.
// Strictly adheres to typography standards: zero em-dashes across all code and comments.

import { spawn } from 'node:child_process';
import path from 'node:path';
import fs from 'node:fs';
import os from 'node:os';
import { evaluateScrollBudget, readPerformanceBudget } from './native-smoke/performance-budget.mjs';

const W = 'http://127.0.0.1:4444';
const DEV_URL = 'http://localhost:5199';
const wait = (ms) => new Promise((r) => setTimeout(r, ms));

async function wd(method, endpoint, body) {
  const res = await fetch(W + endpoint, {
    method,
    headers: { 'content-type': 'application/json' },
    body: body ? JSON.stringify(body) : undefined,
  });
  const data = await res.json();
  if (data.value && data.value.error) {
    throw new Error(`${method} ${endpoint}: ${data.value.error} ${data.value.message}`);
  }
  return data.value;
}

function generateSavedSources(count) {
  const groups = ['Entertainment', 'Sports', 'News', 'Movies', 'Documentary', 'Kids', 'Music'];
  const channels = [];
  for (let i = 0; i < count; i++) {
    channels.push({
      key: `synth-ch-${i}`,
      tvgId: `synth-tvg-${i}`,
      name: `Synthetic Channel ${i + 1}`,
      group: groups[i % groups.length],
      chno: i + 1,
    });
  }
  return {
    version: 3,
    sources: [
      {
        id: `pl-synth-${count}`,
        name: `Synthetic Scale ${count}`,
        origin: 'file',
        url: null,
        label: `synth-${count}.m3u`,
        addedAt: Date.now(),
        lastSuccess: Date.now(),
        skipped: 0,
        duplicates: 0,
        channels,
      },
    ],
    guides: [],
    mappings: [],
    xtreamSources: [],
  };
}

async function run() {
  const repoRoot = path.resolve(import.meta.dirname, '..');
  const binaryPath = path.resolve(repoRoot, 'src-tauri/target/debug/kinora');
  if (!fs.existsSync(binaryPath)) throw new Error(`Binary not found at ${binaryPath}`);
  console.log('Environment:', JSON.stringify({
    platform: os.platform(),
    release: os.release(),
    architecture: os.arch(),
    cpu: os.cpus()[0]?.model ?? 'unknown',
    memoryBytes: os.totalmem(),
    renderer: 'native WebKitGTK debug build',
    channels: 10000,
  }));

  const smokeDir = fs.mkdtempSync(path.join(os.tmpdir(), 'kinora-native-scroll-'));
  const sourcesDir = `${smokeDir}/data/io.github.millsydotdev.kinora/sources`;
  fs.mkdirSync(sourcesDir, { recursive: true });
  fs.mkdirSync(`${smokeDir}/cache`, { recursive: true });
  fs.mkdirSync(`${smokeDir}/config`, { recursive: true });

  // Pre-seed with 10,000 channels
  fs.writeFileSync(`${sourcesDir}/sources.json`, JSON.stringify(generateSavedSources(10000), null, 2));

  console.log('Starting tauri-driver on port 4444...');
  const driver = spawn('tauri-driver', ['--port', '4444'], {
    env: {
      ...process.env,
      WAYLAND_DISPLAY: 'wayland-0',
      DISPLAY: ':0',
      XDG_DATA_HOME: `${smokeDir}/data`,
      XDG_CACHE_HOME: `${smokeDir}/cache`,
      XDG_CONFIG_HOME: `${smokeDir}/config`,
    },
    stdio: 'pipe',
  });

  await wait(2000);

  let session = null;
  try {
    session = await wd('POST', '/session', {
      capabilities: {
        alwaysMatch: {
          browserName: 'wry',
          'tauri:options': { application: binaryPath },
        },
      },
    });

    const S = `/session/${session.sessionId}`;
    const js = (script, ...args) => wd('POST', `${S}/execute/sync`, { script, args });
    const jsAsync = (script, ...args) => wd('POST', `${S}/execute/async`, { script, args });
    let lastReadyError
    const until = async (cond, ms = 60000) => {
      const end = Date.now() + ms;
      while (Date.now() < end) {
        try {
          const v = await js(`try { return (${cond}) } catch (e) { return null }`);
          if (v) return v;
        } catch (error) { lastReadyError = error; }
        await wait(250);
      }
      return null;
    };

    await wd('POST', `${S}/window/rect`, { width: 1440, height: 900 }).catch(() => {});
    await wait(2500);

    const nav = (p) => js(`history.pushState({}, '', arguments[0]); window.dispatchEvent(new PopStateEvent('popstate'))`, p);
    const go = async (p) => { await nav(p); await wait(1500); };

    const ready = await until(`location.href !== 'about:blank' && (document.querySelector('.sidebar') || document.querySelector('.setup'))`);
    if (!ready) {
      const state = await js(`return { url: location.href, title: document.title, body: document.body?.innerText?.slice(0, 400) ?? '' }`).catch((error) => ({ error: String(error) }));
      throw new Error(`Native application did not reach its ready screen: ${JSON.stringify(state)}; last WebDriver error: ${String(lastReadyError ?? 'none')}`);
    }

    // Bypass setup if present
    const isSetup = await js(`return Boolean(document.querySelector('.setup'))`);
    if (isSetup) {
      await js(`
        const btn = [...document.querySelectorAll('.setup-actions button')].find(b => b.textContent.includes('sample data') || b.textContent.includes('Look around'));
        if (btn) btn.click();
      `);
      await wait(1500);
    }

    // The native store was pre-seeded from disk; wait for that exact fixture to restore.
    const loaded = await until(`window.__kinora_store?.channels?.length === 10000`, 15000);
    if (!loaded) {
      const actual = await js(`return window.__kinora_store?.channels?.length ?? 0`);
      throw new Error(`Expected 10,000 seeded channels, loaded ${actual}`);
    }

    // Navigate to /live
    await go('/live');
    await until(`Boolean(document.querySelector('.guide-scroll'))`, 15000);
    await wait(1000);

    const totalChannels = await js(`return window.__kinora_store?.channels?.length ?? 0`);
    if (totalChannels !== 10000) throw new Error(`Expected 10,000 channels on Live TV, found ${totalChannels}`);
    console.log(`Loaded ${totalChannels} channels in native WebKitGTK.`);

    console.log('Measuring vertical scroll frame budget over 2000ms...');
    const result = await jsAsync(`
      const done = arguments[arguments.length - 1];
      const el = document.querySelector('.guide-scroll');
      if (!el) {
        done({ error: 'no scroller found' });
        return;
      }
      const times = [];
      let last = performance.now();
      const t0 = last;
      const step = () => {
        const now = performance.now();
        times.push(now - last);
        last = now;
        el.scrollBy(0, 16);
        if (now - t0 < 2000) {
          requestAnimationFrame(step);
        } else {
          times.sort((a, b) => a - b);
          const median = Math.round(times[times.length >> 1] * 10) / 10;
          const p95 = Math.round(times[Math.floor(times.length * 0.95)] * 10) / 10;
          const max = Math.round(times[times.length - 1] * 10) / 10;
          const fps = Math.round(times.length / 2);
          done({ frames: times.length, median, p95, max, fps });
        }
      };
      requestAnimationFrame(step);
    `);

    console.log('Scroll frame measurement results:');
    if (!result || result.error || !Number.isInteger(result.frames) || result.frames < 1) {
      throw new Error(`Scroll measurement did not produce frame samples: ${JSON.stringify(result)}`);
    }
    console.log(JSON.stringify(result, null, 2));
    if (process.env.KINORA_PERFORMANCE_BUDGET_FILE) {
      const budget = readPerformanceBudget(fs.readFileSync(process.env.KINORA_PERFORMANCE_BUDGET_FILE, 'utf8'));
      const failures = evaluateScrollBudget(result, budget.scroll);
      if (failures.length) throw new Error(`Performance budget failed: ${failures.join('; ')}`);
      console.log('Scroll performance budget passed.');
    }

  } finally {
    if (session) {
      await wd('DELETE', `/session/${session.sessionId}`).catch(() => {});
    }
    driver.kill('SIGTERM');
    if (fs.existsSync(smokeDir)) {
      fs.rmSync(smokeDir, { recursive: true, force: true });
    }
  }
}

run().catch((err) => {
  console.error('Error during scroll frame measurement:', err);
  process.exit(1);
});
