// Motion Sequence 2.0 — Playwright Human-Like E2E Verification & Demo Video Recorder
// Run with NODE_PATH=<playwright_node_modules> node test_e2e_human.cjs <webDir> <outDir> <examplesDir> [--no-video] [--shots=<dir>]
'use strict';

const fs = require('node:fs');
const path = require('node:path');
const http = require('node:http');
const assert = require('node:assert/strict');
const { execFileSync } = require('node:child_process');
const { chromium } = require('playwright');

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.wasm': 'application/wasm'
};

function startStaticServer(rootDir) {
  const root = path.resolve(rootDir);
  const server = http.createServer((req, res) => {
    const cleanUrl = decodeURIComponent((req.url || '/').split('?')[0]);
    let rel = cleanUrl === '/' ? 'index.html' : cleanUrl.replace(/^\/+/, '');
    const full = path.resolve(root, rel);
    if (!full.startsWith(root + path.sep) && full !== root) {
      res.writeHead(403);
      res.end('Forbidden');
      return;
    }
    if (!fs.existsSync(full) || fs.statSync(full).isDirectory()) {
      res.writeHead(404);
      res.end('Not found');
      return;
    }
    const ext = path.extname(full);
    res.writeHead(200, { 'Content-Type': MIME[ext] || 'application/octet-stream' });
    fs.createReadStream(full).pipe(res);
  });
  return new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', () => {
      const addr = server.address();
      resolve({ server, url: `http://127.0.0.1:${addr.port}/` });
    });
  });
}

function transcodeAndTile(webmPath, mp4Path, sheetPath) {
  execFileSync('ffmpeg', [
    '-y', '-i', webmPath,
    '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-crf', '20', '-preset', 'fast', '-movflags', '+faststart',
    mp4Path
  ], { stdio: 'pipe' });

  const durOut = execFileSync('ffprobe', [
    '-v', 'error', '-show_entries', 'format=duration', '-of', 'default=nw=1:nk=1', mp4Path
  ], { encoding: 'utf8' }).trim();
  const dur = Math.max(2.0, Number(durOut) || 8.0);
  const fps = 9 / Math.max(1.5, dur - 0.3);
  execFileSync('ffmpeg', [
    '-y', '-i', mp4Path,
    '-vf', `fps=${fps.toFixed(3)},scale=426:240,tile=3x3`,
    '-frames:v', '1',
    sheetPath
  ], { stdio: 'pipe' });
  fs.rmSync(webmPath, { force: true });
}

function attachErrorGuards(page, errors) {
  page.on('console', msg => {
    if (msg.type() === 'error') errors.console.push(msg.text());
  });
  page.on('pageerror', err => {
    errors.page.push(err.message || String(err));
  });
  page.on('response', res => {
    if (res.status() >= 400) errors.http.push(`${res.status()} ${res.url()}`);
  });
}

async function runFunctionalHumanTests(browser, url, examplesDir, screenshotPath, shotsDir) {
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 800 }, deviceScaleFactor: 2 });
  const page = await ctx.newPage();
  const errors = { console: [], page: [], http: [] };
  attachErrorGuards(page, errors);

  await page.goto(url, { waitUntil: 'networkidle' });
  await page.waitForFunction(() => Boolean(window.MotionStudioAPI));

  // 1. Click through all 6 presets (including standards-bridge) and confirm live canvas animation
  const presetIds = ['bimanual-gate-combo', 'orbit-slingshot', 'palm-pingpong', 'bow-string-arrow', 'hybrid-midi-osc', 'standards-bridge'];
  for (const pid of presetIds) {
    await page.click(`[data-preset="${pid}"]`);
    await page.waitForTimeout(350);
    const st = await page.evaluate(() => window.MotionStudioAPI.getState());
    assert.equal(st.presetId, pid, `Preset mismatch for ${pid}`);

    const img1 = await page.locator('#stageCanvas').screenshot();
    await page.waitForTimeout(450);
    const img2 = await page.locator('#stageCanvas').screenshot();
    assert.ok(!img1.equals(img2), `Canvas stayed static in preset ${pid}`);
  }

  // Screenshot main stage on orbit-slingshot for visual audit
  await page.click('[data-preset="orbit-slingshot"]');
  await page.waitForTimeout(1600);
  await page.screenshot({ path: screenshotPath });

  // 2. Interactive creation & canvas mouse drag on Zones tab (Path B)
  await page.click('[data-preset="bimanual-gate-combo"]');
  await page.click('[data-tab="zones_logic"]');
  await page.waitForTimeout(200);
  const beforeZones = await page.evaluate(() => window.MotionStudioAPI.exportProject().zones.length);
  await page.click('#panelZonesLogic button:has-text("+ 方塊")');
  await page.waitForTimeout(150);
  const afterZones = await page.evaluate(() => {
    const p = window.MotionStudioAPI.exportProject();
    return { count: p.zones.length, last: p.zones[p.zones.length - 1] };
  });
  assert.equal(afterZones.count, beforeZones + 1, 'Expected + 方塊 to add a zone');

  // Drag the newly added rect zone on canvas with real mouse move/down/move/up
  const box = await page.locator('#stageCanvas').boundingBox();
  assert.ok(box && box.width > 200 && box.height > 200);
  const startX = box.x + afterZones.last.x * box.width;
  const startY = box.y + afterZones.last.y * box.height;
  await page.mouse.move(startX, startY);
  await page.mouse.down();
  await page.mouse.move(startX + 90, startY - 50, { steps: 10 });
  await page.mouse.up();
  await page.waitForTimeout(150);
  const movedZone = await page.evaluate(() => {
    const p = window.MotionStudioAPI.exportProject();
    return p.zones[p.zones.length - 1];
  });
  assert.ok(Math.abs(movedZone.x - afterZones.last.x) > 0.05, `Zone X did not move via canvas drag: ${movedZone.x} vs ${afterZones.last.x}`);

  // 3. Layer 2 physics object creation & 1-click bind to MIDI CC
  await page.click('[data-tab="physics"]');
  await page.waitForTimeout(150);
  const beforeObjs = await page.evaluate(() => window.MotionStudioAPI.exportProject().physics.objects.length);
  const beforeRoutes = await page.evaluate(() => window.MotionStudioAPI.exportProject().routes.length);
  await page.click('#panelPhysics button:has-text("+ 彈力球")');
  await page.waitForTimeout(150);
  await page.click('#panelPhysics button:has-text("+ 綁定物理量到輸出")');
  await page.waitForTimeout(150);
  const afterPhys = await page.evaluate(() => {
    const p = window.MotionStudioAPI.exportProject();
    return { objs: p.physics.objects.length, routes: p.routes.length };
  });
  assert.equal(afterPhys.objs, beforeObjs + 1, 'Expected + 彈力球 to add object');
  assert.equal(afterPhys.routes, beforeRoutes + 1, 'Expected 綁定至輸出 to add route');

  // 4. Multi-source I/O injection (virtual MIDI CC 64 + OSC /world/gravity)
  await page.click('[data-preset="hybrid-midi-osc"]');
  await page.click('#btnSimPlay'); // pause sim so we test manual virtual injection cleanly
  await page.click('[data-tab="io"]');
  await page.waitForTimeout(150);
  await page.click('#panelIO button:has-text("切換踏板 CC 64")');
  await page.waitForTimeout(150);
  await page.evaluate(() => window.MotionStudioAPI.stepOnce(100));
  const afterPedal = await page.evaluate(() => window.MotionStudioAPI.getState());
  assert.equal(afterPedal.logic.states.pedalGate, 1, 'Expected virtual CC 64 toggle to open pedalGate');

  // Adjust gravity slider in virtual injector
  const gravInput = page.locator('#panelIO input[type="range"]').last();
  await gravInput.fill('2.4');
  await gravInput.dispatchEvent('input');
  await page.waitForTimeout(100);
  await page.evaluate(() => window.MotionStudioAPI.stepOnce(50));
  const afterGrav = await page.evaluate(() => window.MotionStudioAPI.getState());
  assert.ok(afterGrav.snapshot.signals['osc./world/gravity'] > 2.0, 'Expected /world/gravity OSC signal > 2.0');
  assert.ok(afterGrav.physics.world.gravity > 2.0 || afterGrav.snapshot.signals['osc./world/gravity'] > 2.0);

  // 5. Edit mode isolation check
  await page.click('#btnMidiOut');
  await page.click('#btnOscOut');
  await page.click('#btnEdit');
  await page.waitForTimeout(150);
  const editState = await page.evaluate(() => {
    const before = window.MotionStudioAPI.getState();
    window.MotionStudioAPI.stepOnce(100);
    const after = window.MotionStudioAPI.getState();
    return {
      suppressed: after.workspaceMode === 'edit',
      midiDelta: after.midiOutCount - before.midiOutCount,
      oscDelta: after.oscOutCount - before.oscOutCount
    };
  });
  assert.equal(editState.suppressed, true);
  assert.equal(editState.midiDelta, 0, 'MIDI Out leaked while in edit mode');
  assert.equal(editState.oscDelta, 0, 'OSC Out leaked while in edit mode');
  await page.click('#btnPerform');

  // 6. Real UI JSON import using examples/01-bimanual-gate-combo.json
  const ex1Raw = fs.readFileSync(path.join(examplesDir, '01-bimanual-gate-combo.json'), 'utf8');
  const ex1Obj = JSON.parse(ex1Raw);
  await page.click('#panelIO button:has-text("檢視/貼上")');
  await page.waitForSelector('#jsonModal[open]');
  await page.fill('#jsonModalText', ex1Raw);
  await page.click('#btnApplyJson');
  await page.waitForTimeout(150);
  const imported = await page.evaluate(() => window.MotionStudioAPI.getState());
  assert.equal(imported.presetId, ex1Obj.id);

  // 4b. Open Standards controls (TUIO 2.0, MIDI 2.0 UMP, OSCQuery tree preview)
  await page.click('[data-preset="standards-bridge"]');
  await page.click('#btnSimPlay'); // pause sim to test manual TUIO + UMP injection
  await page.click('[data-tab="io"]');
  await page.waitForTimeout(120);
  await page.click('#panelIO button:has-text("清空 TUIO")');
  await page.click('#panelIO button:has-text("注入 TUIO 2.0")');
  await page.click('#panelIO button:has-text("注入 32-bit UMP")');
  await page.waitForTimeout(100);
  await page.evaluate(() => window.MotionStudioAPI.stepOnce(60));
  const stdState = await page.evaluate(() => {
    const s = window.MotionStudioAPI.getState();
    const oqText = document.querySelector('.oqPre')?.textContent || '';
    return {
      tuioCount: s.snapshot.signals['tuio.count'],
      tuioArm: s.logic.states.tuioArm,
      midi2Cc21: s.snapshot.signals['midi.ch1.cc21'],
      oqHasZones: oqText.includes('"zoneTuio"') && oqText.includes('"FULL_PATH"')
    };
  });
  assert.equal(stdState.tuioCount, 2, 'Virtual TUIO 2.0 injector should register ptr + tok');
  assert.equal(stdState.tuioArm, 1, 'Virtual TUIO token in zoneTuio should open tuioArm');
  assert.ok(Math.abs(stdState.midi2Cc21 - 0.7314) < 1e-3, 'Virtual MIDI 2.0 UMP CC21 should write high-res signal');
  assert.equal(stdState.oqHasZones, true, 'OSCQuery JSON preview should show live zoneTuio node');
  await page.click('#btnSimPlay'); // resume sim

  // 4c. 4-Language UI & 1280x800 zero-overflow verification
  const langChecks = [
    ['zh-TW', 'zh-Hant'],
    ['en', 'en'],
    ['ja', 'ja'],
    ['ko', 'ko']
  ];
  await page.click('[data-tab="routes"]');
  for (const [code, htmlLang] of langChecks) {
    await page.selectOption('#langSelect', code);
    await page.waitForTimeout(180);
    const metrics = await page.evaluate(() => {
      const rootOverflow = document.documentElement.scrollWidth - window.innerWidth;
      const topBar = document.querySelector('#topBar').getBoundingClientRect();
      const inputBar = document.querySelector('#inputBar').getBoundingClientRect();
      const tabBar = document.querySelector('#tabBar').getBoundingClientRect();
      const presetRects = Array.from(document.querySelectorAll('#presetBar button')).map(b => {
        const r = b.getBoundingClientRect();
        return { id: b.dataset.preset, right: r.right, left: r.left, sw: b.scrollWidth, cw: b.clientWidth };
      });
      const tabRects = Array.from(document.querySelectorAll('#tabBar button')).map(b => {
        const r = b.getBoundingClientRect();
        return { id: b.dataset.tab, right: r.right, sw: b.scrollWidth, cw: b.clientWidth };
      });
      const chromeText = ['#topBar', '#inputBar', '#tabBar', '#stageHeader', '#statusBar', '#panelRoutes']
        .map(s => document.querySelector(s)?.innerText || '').join(' ');
      return {
        htmlLang: document.documentElement.lang,
        rootOverflow,
        topBarRight: topBar.right,
        inputBarRight: inputBar.right,
        tabBarRight: tabBar.right,
        winW: window.innerWidth,
        presetRects,
        tabRects,
        hasCjkInChrome: /[\u4e00-\u9fff]/.test(chromeText)
      };
    });
    assert.equal(metrics.htmlLang, htmlLang, `html[lang] mismatch for ${code}`);
    assert.ok(metrics.rootOverflow <= 1, `Horizontal overflow (${metrics.rootOverflow}px) in ${code}`);
    assert.ok(metrics.topBarRight <= metrics.winW + 1, `#topBar clipped in ${code}: ${metrics.topBarRight} > ${metrics.winW}`);
    for (const p of metrics.presetRects) {
      assert.ok(p.sw <= p.cw + 2, `Preset pill ${p.id} clipped in ${code}: scroll=${p.sw} > client=${p.cw}`);
    }
    for (const tb of metrics.tabRects) {
      assert.ok(tb.sw <= tb.cw + 2, `Tab ${tb.id} clipped in ${code}: scroll=${tb.sw} > client=${tb.cw}`);
    }
    if (code === 'en') {
      assert.equal(metrics.hasCjkInChrome, false, 'English mode UI chrome must not contain untranslated CJK text');
    }
    if (shotsDir) {
      fs.mkdirSync(shotsDir, { recursive: true });
      await page.screenshot({ path: path.join(shotsDir, `lang-${code}.png`) });
    }
  }
  await page.selectOption('#langSelect', 'zh-TW');
  await page.waitForTimeout(120);

  // 7. Esc panic stops simulation & zeros outputs
  await page.keyboard.press('Escape');
  await page.waitForTimeout(150);
  const panicked = await page.evaluate(() => window.MotionStudioAPI.getState());
  assert.equal(panicked.simPlaying, false, 'Expected Esc to stop simulation');

  assert.deepEqual(errors.console, [], `Console errors: ${errors.console.join('; ')}`);
  assert.deepEqual(errors.page, [], `Page errors: ${errors.page.join('; ')}`);
  assert.deepEqual(errors.http, [], `HTTP errors: ${errors.http.join('; ')}`);

  await ctx.close();
  console.log('PASS: Human-like Playwright E2E checks passed (0 console/page/HTTP errors)');
}

async function recordDemoVideos(browser, url, outDir) {
  const specs = [
    {
      name: '01-bimanual-gate-combo',
      preset: 'bimanual-gate-combo',
      run: async page => {
        await page.waitForTimeout(3200);
        await page.click('[data-tab="zones_logic"]');
        await page.waitForTimeout(3200);
        await page.click('[data-tab="routes"]');
        await page.waitForTimeout(2600);
      }
    },
    {
      name: '02-orbit-slingshot',
      preset: 'orbit-slingshot',
      run: async page => {
        await page.click('[data-tab="physics"]');
        await page.waitForTimeout(5500);
        await page.click('[data-tab="routes"]');
        await page.waitForTimeout(3500);
      }
    },
    {
      name: '03-palm-pingpong',
      preset: 'palm-pingpong',
      run: async page => {
        await page.click('[data-tab="physics"]');
        await page.waitForTimeout(5200);
        await page.click('[data-tab="routes"]');
        await page.waitForTimeout(3500);
      }
    },
    {
      name: '04-bow-arrow-and-multi-io',
      preset: 'bow-string-arrow',
      run: async page => {
        await page.click('[data-tab="physics"]');
        await page.waitForTimeout(5200);
        await page.click('[data-preset="hybrid-midi-osc"]');
        await page.click('[data-tab="io"]');
        await page.waitForTimeout(1800);
        await page.click('#panelIO button:has-text("切換踏板 CC 64")');
        await page.waitForTimeout(1400);
        const pad = await page.locator('#panelIO .xyPad').boundingBox();
        if (pad) {
          await page.mouse.move(pad.x + pad.width * 0.25, pad.y + pad.height * 0.35);
          await page.mouse.down();
          await page.mouse.move(pad.x + pad.width * 0.75, pad.y + pad.height * 0.65, { steps: 14 });
          await page.mouse.up();
        }
        await page.waitForTimeout(1500);
      }
    },
    {
      name: '05-standards-and-4lang-ui',
      preset: 'standards-bridge',
      run: async page => {
        await page.waitForTimeout(1800);
        await page.selectOption('#langSelect', 'en');
        await page.waitForTimeout(1500);
        await page.selectOption('#langSelect', 'ja');
        await page.waitForTimeout(1500);
        await page.selectOption('#langSelect', 'ko');
        await page.waitForTimeout(1500);
        await page.selectOption('#langSelect', 'zh-TW');
        await page.waitForTimeout(700);
        await page.click('[data-tab="io"]');
        await page.waitForTimeout(900);
        await page.click('#panelIO button:has-text("注入 TUIO 2.0 指標+Token")');
        await page.waitForTimeout(800);
        await page.click('#panelIO button:has-text("注入 32-bit UMP CC21")');
        await page.waitForTimeout(800);
        await page.click('#panelIO button:has-text("重新整理樹狀")');
        await page.waitForTimeout(1200);
      }
    }
  ];

  const results = [];
  for (const spec of specs) {
    const recDir = path.join(outDir, '_raw_' + spec.name);
    fs.mkdirSync(recDir, { recursive: true });
    const ctx = await browser.newContext({
      viewport: { width: 1280, height: 720 },
      recordVideo: { dir: recDir, size: { width: 1280, height: 720 } }
    });
    const page = await ctx.newPage();
    const errors = { console: [], page: [], http: [] };
    attachErrorGuards(page, errors);

    await page.goto(`${url}?preset=${encodeURIComponent(spec.preset)}`, { waitUntil: 'networkidle' });
    await page.waitForFunction(() => Boolean(window.MotionStudioAPI));
    await spec.run(page);

    const video = page.video();
    await ctx.close();
    const webmPath = await video.path();
    const mp4Path = path.join(outDir, `${spec.name}.mp4`);
    const sheetPath = path.join(outDir, `${spec.name}-sheet.png`);
    transcodeAndTile(webmPath, mp4Path, sheetPath);
    fs.rmSync(recDir, { recursive: true, force: true });

    assert.deepEqual(errors.console, [], `${spec.name} console errors`);
    assert.deepEqual(errors.page, [], `${spec.name} page errors`);
    assert.deepEqual(errors.http, [], `${spec.name} HTTP errors`);

    const sizeBytes = fs.statSync(mp4Path).size;
    results.push({ name: spec.name, mp4Path, sheetPath, sizeBytes });
    console.log(`RECORDED: ${spec.name}.mp4 (${(sizeBytes / 1024).toFixed(1)} KB) -> ${sheetPath}`);
  }
  return results;
}

async function main() {
  const positional = [];
  let noVideo = false;
  let shotsDir = null;
  for (const a of process.argv.slice(2)) {
    if (a === '--no-video') noVideo = true;
    else if (a.startsWith('--shots=')) shotsDir = a.slice(8);
    else positional.push(a);
  }
  const [webDir, outDir, examplesDir] = positional;
  if (!webDir || !outDir || !examplesDir) {
    console.error('Usage: node test_e2e_human.cjs <webDir> <outDir> <examplesDir> [--no-video] [--shots=<dir>]');
    process.exit(2);
  }
  fs.mkdirSync(outDir, { recursive: true });
  const { server, url } = await startStaticServer(webDir);
  const browser = await chromium.launch({ headless: true });
  try {
    const uiScreenshot = path.join(outDir, 'studio-ui-2x.png');
    await runFunctionalHumanTests(browser, url, examplesDir, uiScreenshot, shotsDir);
    if (!noVideo) {
      await recordDemoVideos(browser, url, outDir);
    }
  } finally {
    await browser.close();
    await new Promise(resolve => server.close(resolve));
  }
}

main().catch(err => {
  console.error(err);
  process.exit(1);
});
