import { spawn } from 'node:child_process';
import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import http from 'node:http';
import { dirname, extname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = dirname(__filename);
const PROMO_DIR = resolve(__dirname, '..');
const REPO_ROOT = resolve(PROMO_DIR, '..');
const DIST_DIR = join(REPO_ROOT, 'dist');
const OUT_FOOTAGE_DIR = join(PROMO_DIR, 'public/footage');

const MIME_MAP = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.mjs': 'application/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.webp': 'image/webp',
  '.png': 'image/png',
  '.svg': 'image/svg+xml',
  '.mp3': 'audio/mpeg',
  '.woff2': 'font/woff2',
};

function findChromeHeadlessShell() {
  const base = join(PROMO_DIR, 'node_modules/.remotion/chrome-headless-shell');
  if (!existsSync(base)) {
    throw new Error(`chrome-headless-shell dir not found at ${base}`);
  }
  for (const ver of readdirSync(base)) {
    const candidate = join(base, ver, 'mac-arm64/chrome-headless-shell-mac-arm64/chrome-headless-shell');
    if (existsSync(candidate)) return candidate;
    const candidateX64 = join(base, ver, 'mac-x64/chrome-headless-shell-mac-x64/chrome-headless-shell');
    if (existsSync(candidateX64)) return candidateX64;
  }
  throw new Error('Could not locate chrome-headless-shell binary under node_modules/.remotion');
}

// Minimal native WebSocket CDP Client (Node 24 global WebSocket)
class CdpClient {
  constructor(wsUrl) {
    this.ws = new WebSocket(wsUrl);
    this.nextId = 1;
    this.pending = new Map();
    this.events = new Map();
  }

  async connect() {
    await new Promise((resolveOpen, rejectOpen) => {
      this.ws.addEventListener('open', resolveOpen, { once: true });
      this.ws.addEventListener('error', rejectOpen, { once: true });
    });
    this.ws.addEventListener('message', (ev) => {
      const msg = JSON.parse(String(ev.data));
      if (msg.id && this.pending.has(msg.id)) {
        const { resolve: res, reject: rej } = this.pending.get(msg.id);
        this.pending.delete(msg.id);
        if (msg.error) rej(new Error(`CDP ${msg.error.code}: ${msg.error.message}`));
        else res(msg.result);
      } else if (msg.method && this.events.has(msg.method)) {
        for (const fn of this.events.get(msg.method)) fn(msg.params);
      }
    });
  }

  send(method, params = {}, sessionId = undefined) {
    const id = this.nextId++;
    const payload = sessionId ? { id, method, params, sessionId } : { id, method, params };
    return new Promise((resolveCmd, rejectCmd) => {
      this.pending.set(id, { resolve: resolveCmd, reject: rejectCmd });
      this.ws.send(JSON.stringify(payload));
    });
  }

  close() {
    try {
      this.ws.close();
    } catch {}
  }
}

function startDistServer() {
  const sseClients = new Set();
  const server = http.createServer((req, res) => {
    const reqUrl = new URL(req.url || '/', 'http://127.0.0.1');
    if (reqUrl.pathname === '/obs/events') {
      res.writeHead(200, {
        'Content-Type': 'text/event-stream; charset=utf-8',
        'Cache-Control': 'no-cache',
        Connection: 'keep-alive',
      });
      res.write(': connected\n\n');
      sseClients.add(res);
      req.on('close', () => sseClients.delete(res));
      return;
    }

    let relPath = decodeURIComponent(reqUrl.pathname);
    if (relPath === '/') relPath = '/obs.html';
    const filePath = resolve(DIST_DIR, `.${relPath}`);
    if (!filePath.startsWith(DIST_DIR) || !existsSync(filePath)) {
      res.writeHead(404);
      res.end('Not found');
      return;
    }
    const mime = MIME_MAP[extname(filePath).toLowerCase()] || 'application/octet-stream';
    res.writeHead(200, { 'Content-Type': mime });
    res.end(readFileSync(filePath));
  });

  const emitSse = (event, data) => {
    const chunk = `event: ${event}\ndata: ${JSON.stringify(data)}\n\n`;
    for (const c of sseClients) {
      try {
        c.write(chunk);
      } catch {}
    }
  };

  return new Promise((resolveSrv) => {
    server.listen(0, '127.0.0.1', () => {
      const addr = server.address();
      resolveSrv({
        port: addr.port,
        baseUrl: `http://127.0.0.1:${addr.port}`,
        sseClients,
        emitSse,
        close: () =>
          new Promise((done) => {
            for (const c of sseClients) {
              try {
                c.end();
              } catch {}
            }
            server.close(() => done());
          }),
      });
    });
  });
}

async function launchChrome(chromePath) {
  const proc = spawn(
    chromePath,
    [
      '--remote-debugging-port=0',
      '--no-sandbox',
      '--disable-gpu-sandbox',
      '--autoplay-policy=no-user-gesture-required',
      '--mute-audio',
    ],
    { stdio: ['ignore', 'pipe', 'pipe'] },
  );

  const wsUrl = await new Promise((resolveWs, rejectWs) => {
    let buf = '';
    const timer = setTimeout(() => rejectWs(new Error(`Timeout waiting for DevTools wsUrl. Logs:\n${buf}`)), 15000);
    const onData = (chunk) => {
      buf += chunk.toString('utf8');
      const m = buf.match(/DevTools listening on (ws:\/\/[^\s]+)/);
      if (m) {
        clearTimeout(timer);
        resolveWs(m[1]);
      }
    };
    proc.stderr.on('data', onData);
    proc.stdout.on('data', onData);
    proc.once('exit', (code) => {
      clearTimeout(timer);
      rejectWs(new Error(`chrome-headless-shell exited early with ${code}:\n${buf}`));
    });
  });

  return { proc, wsUrl };
}

// Deterministic virtual clock shim injected into every page from t=0.
// Starts in real-time passthrough while modules, locales, sprites & SSE connect,
// then switches to deterministic stepping via window.__enterCaptureMode().
const VIRTUAL_CLOCK_SCRIPT = `
(() => {
  const origPerfNow = performance.now.bind(performance);
  const origDateNow = Date.now.bind(Date);
  const origRaf = window.requestAnimationFrame.bind(window);
  const origCaf = window.cancelAnimationFrame.bind(window);
  const origSetTimeout = window.setTimeout.bind(window);
  const origClearTimeout = window.clearTimeout.bind(window);
  const origSetInterval = window.setInterval.bind(window);
  const origClearInterval = window.clearInterval.bind(window);

  let captureMode = false;
  let vNow = 0;
  let vDate = 0;
  let nextRafId = 1000;
  let nextTimerId = 10000;
  const rafQueue = new Map();
  const realRafToVirtual = new Map();
  const timers = new Map();

  Object.defineProperty(performance, 'now', {
    configurable: true,
    value: () => (captureMode ? vNow : origPerfNow()),
  });
  Date.now = () => (captureMode ? Math.floor(vDate) : origDateNow());

  window.requestAnimationFrame = (cb) => {
    const id = nextRafId++;
    rafQueue.set(id, cb);
    if (!captureMode) {
      const realId = origRaf((ts) => {
        if (captureMode) return;
        realRafToVirtual.delete(id);
        const fn = rafQueue.get(id);
        rafQueue.delete(id);
        if (fn) fn(ts);
      });
      realRafToVirtual.set(id, realId);
    }
    return id;
  };

  window.cancelAnimationFrame = (id) => {
    rafQueue.delete(id);
    const realId = realRafToVirtual.get(id);
    if (realId !== undefined) {
      realRafToVirtual.delete(id);
      origCaf(realId);
    }
  };

  window.setTimeout = (fn, delay = 0, ...args) => {
    if (!captureMode) {
      return origSetTimeout(fn, delay, ...args);
    }
    const id = nextTimerId++;
    timers.set(id, { fn, args, due: vNow + Math.max(0, Number(delay) || 0), interval: null });
    return id;
  };

  window.clearTimeout = (id) => {
    timers.delete(id);
    origClearTimeout(id);
  };

  window.setInterval = (fn, delay = 0, ...args) => {
    if (!captureMode) {
      return origSetInterval(fn, delay, ...args);
    }
    const id = nextTimerId++;
    const step = Math.max(4, Number(delay) || 16);
    timers.set(id, { fn, args, due: vNow + step, interval: step });
    return id;
  };

  window.clearInterval = (id) => {
    timers.delete(id);
    origClearInterval(id);
  };

  window.__enterCaptureMode = () => {
    if (captureMode) return;
    vNow = origPerfNow();
    vDate = origDateNow();
    for (const [, realId] of realRafToVirtual) {
      origCaf(realId);
    }
    realRafToVirtual.clear();
    captureMode = true;
  };

  window.__stepFrame = async (stepMs = 1000 / 30, subSteps = 2) => {
    const dt = stepMs / subSteps;
    for (let s = 0; s < subSteps; s++) {
      vNow += dt;
      vDate += dt;

      // Flush due timers deterministically
      const dueList = [];
      for (const [tid, t] of timers.entries()) {
        if (t.due <= vNow) dueList.push([tid, t]);
      }
      dueList.sort((a, b) => a[1].due - b[1].due);
      for (const [tid, t] of dueList) {
        if (!timers.has(tid)) continue;
        if (t.interval !== null) {
          t.due += t.interval;
        } else {
          timers.delete(tid);
        }
        try {
          if (typeof t.fn === 'function') t.fn(...t.args);
        } catch (err) {
          console.error('[VirtualTimerError]', err);
        }
      }

      // Flush queued rAF callbacks once per sub-step
      const batch = Array.from(rafQueue.entries());
      rafQueue.clear();
      for (const [, cb] of batch) {
        try {
          cb(vNow);
        } catch (err) {
          console.error('[VirtualRafError]', err);
        }
      }
    }
    await new Promise((r) => origSetTimeout(r, 4));
  };
})();
`;

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const VK = {
  A: 0x41,
  D: 0x44,
  E: 0x45,
  F: 0x46,
  H: 0x48,
  I: 0x49,
  J: 0x4a,
  K: 0x4b,
  L: 0x4c,
  O: 0x4f,
  Q: 0x51,
  R: 0x52,
  S: 0x53,
  U: 0x55,
  W: 0x57,
  SPACE: 0x20,
  TAB: 0x09,
  ENTER: 0x0d,
  ESC: 0x1b,
  BS: 0x08,
  NUM_5: 0x65,
  F1: 0x70,
  F2: 0x71,
  F3: 0x72,
  F4: 0x73,
  F5: 0x74,
};

async function createSession(cdp, width, height, transparent = true) {
  const { targetId } = await cdp.send('Target.createTarget', { url: 'about:blank' });
  const { sessionId } = await cdp.send('Target.attachToTarget', { targetId, flatten: true });
  await cdp.send('Page.enable', {}, sessionId);
  await cdp.send('Runtime.enable', {}, sessionId);
  await cdp.send('Page.addScriptToEvaluateOnNewDocument', { source: VIRTUAL_CLOCK_SCRIPT }, sessionId);
  await cdp.send(
    'Emulation.setDeviceMetricsOverride',
    { width, height, deviceScaleFactor: 2, mobile: false },
    sessionId,
  );
  if (transparent) {
    await cdp.send(
      'Emulation.setDefaultBackgroundColorOverride',
      { color: { r: 0, g: 0, b: 0, a: 0 } },
      sessionId,
    );
  }
  return { targetId, sessionId };
}

async function openAndReady(cdp, sessionId, url, sseClients = null, expectedLang = 'zh-CN') {
  const prevCount = sseClients ? sseClients.size : 0;
  await cdp.send('Page.navigate', { url }, sessionId);

  const deadline = Date.now() + 12000;
  while (Date.now() < deadline) {
    const res = await cdp.send(
      'Runtime.evaluate',
      {
        expression: `(() => ({
          ready: document.readyState,
          lang: document.documentElement.lang,
          imgsDone: Array.from(document.images).every(i => i.complete)
        }))()`,
        returnByValue: true,
      },
      sessionId,
    );
    const val = res?.result?.value;
    const sseOk = !sseClients || sseClients.size > prevCount;
    if (val && val.ready === 'complete' && val.lang === expectedLang && val.imgsDone && sseOk) {
      break;
    }
    await sleep(60);
  }

  // Wait briefly for dynamic locale import + WebP sprite decode inside KuroCatEngine
  await sleep(550);
  await cdp.send('Runtime.evaluate', { expression: 'window.__enterCaptureMode()' }, sessionId);
}

async function stepAndSnap(cdp, sessionId, outPath, omitBackground = true, subSteps = 2) {
  await cdp.send(
    'Runtime.evaluate',
    { expression: `window.__stepFrame(1000 / 30, ${subSteps})`, awaitPromise: true },
    sessionId,
  );
  const { data } = await cdp.send(
    'Page.captureScreenshot',
    { format: 'webp', quality: 92, omitBackground },
    sessionId,
  );
  writeFileSync(outPath, Buffer.from(data, 'base64'));
}

async function stepOnly(cdp, sessionId, count = 1) {
  for (let i = 0; i < count; i++) {
    await cdp.send(
      'Runtime.evaluate',
      { expression: 'window.__stepFrame(1000 / 30, 2)', awaitPromise: true },
      sessionId,
    );
  }
}

function makeState(settingsOverrides = {}, topOverrides = {}) {
  return {
    resolvedLocale: 'zh-CN',
    privacy: false,
    gameActive: false,
    tabletActive: false,
    gamepadActive: false,
    ...topOverrides,
    settings: {
      scale: 1,
      showKeyBubbles: true,
      catBreed: 'jianxiake',
      keyboardLayout: '65',
      trackpadEnabled: false,
      whiteKeyboard: false,
      keyboardOrientation: 'cat',
      tabletMode: 'auto',
      gamepadMode: 'auto',
      liveChromaColor: 'green',
      language: 'zh-CN',
      ...settingsOverrides,
    },
  };
}

async function main() {
  if (!existsSync(join(DIST_DIR, 'obs.html')) || !existsSync(join(DIST_DIR, 'menu.html'))) {
    throw new Error('dist/obs.html or dist/menu.html missing — run npm run build at repo root first.');
  }

  const menuOnly = process.argv.includes('--menu-only');
  const onlyArg = process.argv.find((a) => a.startsWith('--only='));
  const onlySet = onlyArg
    ? new Set(
        onlyArg
          .slice('--only='.length)
          .split(',')
          .map((s) => s.trim())
          .filter(Boolean),
      )
    : null;
  const shouldCapture = (name) => {
    if (menuOnly) return name === 'menu';
    if (onlySet) return onlySet.has(name);
    return true;
  };
  const partialUpdate = menuOnly || Boolean(onlySet);
  if (!partialUpdate) {
    rmSync(OUT_FOOTAGE_DIR, { recursive: true, force: true });
  } else if (onlySet && onlySet.has('jianxiake-gaming')) {
    rmSync(join(OUT_FOOTAGE_DIR, 'ai-companion'), { recursive: true, force: true });
  }
  mkdirSync(OUT_FOOTAGE_DIR, { recursive: true });

  const chromePath = findChromeHeadlessShell();
  const srv = await startDistServer();
  const { proc, wsUrl } = await launchChrome(chromePath);
  const cdp = new CdpClient(wsUrl);
  await cdp.connect();

  const manifestPath = join(OUT_FOOTAGE_DIR, 'manifest.json');
  const manifest =
    partialUpdate && existsSync(manifestPath)
      ? JSON.parse(readFileSync(manifestPath, 'utf8'))
      : { fps: 30, clips: {}, stills: {} };
  if (!menuOnly && (!onlySet || onlySet.has('jianxiake-gaming'))) {
    delete manifest.clips['ai-companion'];
  }

  const captureSequence = async ({
    name,
    width,
    height,
    frames,
    query = '?lang=zh-CN',
    transparent = true,
    onStart,
    onFrame,
  }) => {
    const dir = join(OUT_FOOTAGE_DIR, name);
    mkdirSync(dir, { recursive: true });
    const { targetId, sessionId } = await createSession(cdp, width, height, transparent);
    await openAndReady(cdp, sessionId, `${srv.baseUrl}/obs.html${query}`, srv.sseClients, 'zh-CN');
    if (onStart) await onStart(sessionId);

    for (let f = 0; f < frames; f++) {
      if (onFrame) await onFrame(f, sessionId);
      const outPath = join(dir, `f_${String(f).padStart(4, '0')}.webp`);
      await stepAndSnap(cdp, sessionId, outPath, transparent);
    }

    await cdp.send('Target.closeTarget', { targetId });
    manifest.clips[name] = { frameCount: frames, fps: 30, width, height };
    console.log(`[capture] ${name}: ${frames} frames (${width}x${height} @2x)`);
  };

  try {
    const gjlKeys = [VK.F, VK.H, VK.R, VK.U, VK.SPACE, VK.A, VK.L, VK.ENTER, VK.W, VK.O];
    // 1. 剑侠客真实打字 + 键鼠交互 (65% 键盘 + 真实按键气泡 + 光波)
    const jxkKeys = [VK.W, VK.J, VK.A, VK.K, VK.SPACE, VK.D, VK.L, VK.ENTER, VK.E, VK.I, VK.S, VK.O, VK.F, VK.ENTER];
    if (shouldCapture('jianxiake-typing')) {
      await captureSequence({
      name: 'jianxiake-typing',
      width: 440,
      height: 460,
      frames: 90,
      onStart: async (sid) => {
        srv.emitSse('state', makeState({ catBreed: 'jianxiake', keyboardLayout: '65', showKeyBubbles: true }));
        await stepOnly(cdp, sid, 8);
      },
      onFrame: async (f) => {
        if (f % 4 === 0) {
          const vk = jxkKeys[(f / 4) % jxkKeys.length];
          srv.emitSse('input', { kind: 'keyDown', vk, scan: 0, repeat: false });
        }
        if (f % 4 === 2) {
          const vk = jxkKeys[((f - 2) / 4) % jxkKeys.length];
          srv.emitSse('input', { kind: 'keyUp', vk, scan: 0 });
        }
        if (f === 28 || f === 62) {
          srv.emitSse('input', { kind: 'mouseMove', x: 0, y: 0, nx: 0.35 + (f % 3) * 0.15, ny: 0.45 });
          srv.emitSse('input', { kind: 'mouseDown', button: 'left' });
        }
        if (f === 32 || f === 66) {
          srv.emitSse('input', { kind: 'mouseUp', button: 'left' });
        }
        if (f === 45) {
          srv.emitSse('petInteraction', { kind: 'emotion', emotion: 'happy', durationMs: 1600 });
        }
      },
    });
    }

    // 2. 骨精灵 MacBook 银白键盘 + 开心/比心真实互动
    if (shouldCapture('gujingling-macbook')) {
      await captureSequence({
      name: 'gujingling-macbook',
      width: 440,
      height: 460,
      frames: 75,
      onStart: async (sid) => {
        srv.emitSse(
          'state',
          makeState({
            catBreed: 'gujingling',
            keyboardLayout: 'macbook',
            whiteKeyboard: true,
            showKeyBubbles: true,
          }),
        );
        await stepOnly(cdp, sid, 8);
      },
      onFrame: async (f) => {
        if (f < 42) {
          if (f % 4 === 0) srv.emitSse('input', { kind: 'keyDown', vk: gjlKeys[(f / 4) % gjlKeys.length], scan: 0, repeat: false });
          if (f % 4 === 2) srv.emitSse('input', { kind: 'keyUp', vk: gjlKeys[((f - 2) / 4) % gjlKeys.length], scan: 0 });
        }
        if (f === 22) srv.emitSse('petInteraction', { kind: 'emotion', emotion: 'happy', durationMs: 1200 });
        if (f === 44) srv.emitSse('petInteraction', { kind: 'emotion', emotion: 'chin', durationMs: 1800 });
      },
    });
    }

    // 3. 6组真实微表情短片段 (每组 16 帧 @30fps)
    const emotionSpecs = [
      { name: 'emo-happy', breed: 'jianxiake', setup: () => srv.emitSse('petInteraction', { kind: 'emotion', emotion: 'happy', durationMs: 2500 }), warm: 4 },
      { name: 'emo-love', breed: 'gujingling', setup: () => srv.emitSse('petInteraction', { kind: 'emotion', emotion: 'chin', durationMs: 2500 }), warm: 5 },
      { name: 'emo-angry', breed: 'gujingling', setup: () => srv.emitSse('petInteraction', { kind: 'emotion', emotion: 'angry', durationMs: 2500 }), warm: 4 },
      { name: 'emo-dizzy', breed: 'jianxiake', setup: () => srv.emitSse('petInteraction', { kind: 'emotion', emotion: 'dizzy', durationMs: 2500 }), warm: 4 },
      { name: 'emo-curious', breed: 'jianxiake', setup: () => srv.emitSse('petInteraction', { kind: 'emotion', emotion: 'curious', durationMs: 2500 }), warm: 4 },
    ];
    for (const emo of emotionSpecs) {
      if (!shouldCapture(emo.name)) continue;
      await captureSequence({
        name: emo.name,
        width: 440,
        height: 460,
        frames: 16,
        onStart: async (sid) => {
          srv.emitSse('state', makeState({ catBreed: emo.breed, keyboardLayout: '65', showKeyBubbles: false }));
          await stepOnly(cdp, sid, 6);
          emo.setup();
          await stepOnly(cdp, sid, emo.warm);
        },
      });
    }

    // emo-shy: 快速连击触发真实 moodTier=1 害羞泛红
    if (shouldCapture('emo-shy')) {
      await captureSequence({
      name: 'emo-shy',
      width: 440,
      height: 460,
      frames: 16,
      onStart: async (sid) => {
        srv.emitSse('state', makeState({ catBreed: 'gujingling', keyboardLayout: '65', showKeyBubbles: true }));
        await stepOnly(cdp, sid, 4);
        // Simulate ~1.65s of fast typing (4-5 CPS) so typingHeat crosses 0.40 & dwell >= 1.4s
        for (let i = 0; i < 52; i++) {
          if (i % 3 === 0) srv.emitSse('input', { kind: 'keyDown', vk: jxkKeys[(i / 3) % jxkKeys.length], scan: 0, repeat: false });
          if (i % 3 === 1) srv.emitSse('input', { kind: 'keyUp', vk: jxkKeys[((i - 1) / 3) % jxkKeys.length], scan: 0 });
          await stepOnly(cdp, sid, 1);
        }
      },
      onFrame: async (f) => {
        if (f % 4 === 0) srv.emitSse('input', { kind: 'keyDown', vk: jxkKeys[(f / 4) % jxkKeys.length], scan: 0, repeat: false });
        if (f % 4 === 2) srv.emitSse('input', { kind: 'keyUp', vk: jxkKeys[((f - 2) / 4) % jxkKeys.length], scan: 0 });
      },
    });
    }

    // 4. 四套真实键盘布局切换 (65% -> 98% -> 108 -> MacBook 白)
    if (shouldCapture('keyboards-switch')) {
      await captureSequence({
      name: 'keyboards-switch',
      width: 560,
      height: 476,
      frames: 96,
      onStart: async (sid) => {
        srv.emitSse('state', makeState({ catBreed: 'jianxiake', keyboardLayout: '65', whiteKeyboard: false, showKeyBubbles: true }));
        await stepOnly(cdp, sid, 8);
      },
      onFrame: async (f) => {
        if (f === 24) srv.emitSse('settings', { keyboardLayout: '98', whiteKeyboard: false });
        if (f === 48) srv.emitSse('settings', { keyboardLayout: '108', whiteKeyboard: false });
        if (f === 72) srv.emitSse('settings', { keyboardLayout: 'macbook', whiteKeyboard: true });
        if (f % 5 === 0) {
          const vk = f >= 48 && f < 72 && f % 10 === 0 ? VK.NUM_5 : jxkKeys[(f / 5) % jxkKeys.length];
          srv.emitSse('input', { kind: 'keyDown', vk, scan: 0, repeat: false });
        }
        if (f % 5 === 2) {
          const prevF = f - 2;
          const vk = prevF >= 48 && prevF < 72 && prevF % 10 === 0 ? VK.NUM_5 : jxkKeys[(prevF / 5) % jxkKeys.length];
          srv.emitSse('input', { kind: 'keyUp', vk, scan: 0 });
        }
      },
    });
    }

    // 5. 触控板真实多指触点轨迹
    if (shouldCapture('peripheral-trackpad')) {
      await captureSequence({
      name: 'peripheral-trackpad',
      width: 440,
      height: 460,
      frames: 60,
      onStart: async (sid) => {
        srv.emitSse('state', makeState({ catBreed: 'jianxiake', keyboardLayout: 'macbook', trackpadEnabled: true, whiteKeyboard: true, showKeyBubbles: false }));
        await stepOnly(cdp, sid, 8);
      },
      onFrame: async (f) => {
        const ang = (f / 60) * Math.PI * 2.5;
        const cx = 0.5 + Math.cos(ang) * 0.24;
        const cy = 0.5 + Math.sin(ang) * 0.22;
        const points = [
          { id: 1, x: cx, y: cy },
          { id: 2, x: Math.min(0.92, cx + 0.14), y: Math.min(0.92, cy + 0.06) },
        ];
        srv.emitSse('input', { kind: 'trackpad', points });
        if (f === 18 || f === 42) srv.emitSse('input', { kind: 'mouseDown', button: 'left', point: points[0] });
        if (f === 22 || f === 46) srv.emitSse('input', { kind: 'mouseUp', button: 'left' });
      },
    });
    }

    // 6. 数位板真实执笔压感绘制
    if (shouldCapture('peripheral-tablet')) {
      await captureSequence({
      name: 'peripheral-tablet',
      width: 440,
      height: 460,
      frames: 60,
      onStart: async (sid) => {
        srv.emitSse(
          'state',
          makeState(
            { catBreed: 'jianxiake', keyboardLayout: '65', tabletMode: 'tablet', showKeyBubbles: false },
            { tabletActive: true },
          ),
        );
        await stepOnly(cdp, sid, 8);
        srv.emitSse('input', { kind: 'mouseDown', button: 'left' });
      },
      onFrame: async (f) => {
        const t = (f / 60) * Math.PI * 2;
        const nx = 0.5 + Math.sin(t) * 0.34;
        const ny = 0.5 + Math.sin(t * 2) * 0.28;
        srv.emitSse('input', { kind: 'mouseMove', x: 0, y: 0, nx, ny });
      },
    });
    }

    // 7. 游戏手柄真实双摇杆与 ABXY 按键联动
    if (shouldCapture('peripheral-gamepad')) {
      await captureSequence({
      name: 'peripheral-gamepad',
      width: 440,
      height: 460,
      frames: 60,
      onStart: async (sid) => {
        srv.emitSse(
          'state',
          makeState(
            { catBreed: 'jianxiake', keyboardLayout: '65', gamepadMode: 'on', showKeyBubbles: false },
            { gamepadActive: true },
          ),
        );
        await stepOnly(cdp, sid, 8);
      },
      onFrame: async (f) => {
        const a = (f / 60) * Math.PI * 4;
        const btnCycle = Math.floor(f / 6) % 4;
        const buttons = 1 << btnCycle; // A, B, X, Y cycling
        srv.emitSse('gamepad', {
          active: true,
          lx: Math.cos(a) * 0.85,
          ly: Math.sin(a) * 0.85,
          rx: Math.sin(a * 0.7) * 0.7,
          ry: Math.cos(a * 0.7) * 0.7,
          lt: f % 20 < 10 ? 0.8 : 0,
          rt: f % 20 >= 10 ? 0.9 : 0,
          buttons,
        });
      },
    });
    }

    // 8. 梦幻西游玩家常用快捷键实机录屏 (98 键 F1-F5 / Q / Tab / A / E / W / Space + 左右键点击)
    const xyqKeys = [VK.F1, VK.F2, VK.Q, VK.TAB, VK.F3, VK.A, VK.E, VK.F4, VK.W, VK.F1, VK.Q, VK.SPACE, VK.F2, VK.E, VK.TAB, VK.F5];
    if (shouldCapture('jianxiake-gaming')) {
      await captureSequence({
        name: 'jianxiake-gaming',
        width: 500,
        height: 460,
        frames: 75,
        onStart: async (sid) => {
          srv.emitSse(
            'state',
            makeState({ catBreed: 'jianxiake', keyboardLayout: '98', whiteKeyboard: false, showKeyBubbles: true }),
          );
          await stepOnly(cdp, sid, 8);
        },
        onFrame: async (f) => {
          if (f % 4 === 0) {
            const vk = xyqKeys[(f / 4) % xyqKeys.length];
            srv.emitSse('input', { kind: 'keyDown', vk, scan: 0, repeat: false });
          }
          if (f % 4 === 2) {
            const vk = xyqKeys[((f - 2) / 4) % xyqKeys.length];
            srv.emitSse('input', { kind: 'keyUp', vk, scan: 0 });
          }
          if (f === 22) {
            srv.emitSse('input', { kind: 'mouseMove', x: 0, y: 0, nx: 0.42, ny: 0.48 });
            srv.emitSse('input', { kind: 'mouseDown', button: 'left' });
          }
          if (f === 26) {
            srv.emitSse('input', { kind: 'mouseUp', button: 'left' });
          }
          if (f === 52) {
            srv.emitSse('input', { kind: 'mouseMove', x: 0, y: 0, nx: 0.64, ny: 0.44 });
            srv.emitSse('input', { kind: 'mouseDown', button: 'right' });
          }
          if (f === 56) {
            srv.emitSse('input', { kind: 'mouseUp', button: 'right' });
          }
          if (f === 42) {
            srv.emitSse('petInteraction', { kind: 'emotion', emotion: 'happy', durationMs: 1400 });
          }
        },
      });
    }

    // 9. 密码隐私保护真实状态 (闭眼遮挡 + 真实隐私遮罩条)
    if (shouldCapture('privacy-guard')) {
      await captureSequence({
      name: 'privacy-guard',
      width: 440,
      height: 460,
      frames: 60,
      onStart: async (sid) => {
        srv.emitSse('state', makeState({ catBreed: 'jianxiake', keyboardLayout: '65', showKeyBubbles: true }, { privacy: false }));
        await stepOnly(cdp, sid, 6);
      },
      onFrame: async (f) => {
        if (f === 6) srv.emitSse('privacy', true);
        if (f >= 14 && f % 6 === 0) srv.emitSse('input', { kind: 'privacyTyping' });
      },
    });
    }

    // 10. 梦幻桌宠 Live 实色幕布 + 工具条真实切换 (非透明抓屏)
    if (shouldCapture('obs-live')) {
      await captureSequence({
      name: 'obs-live',
      width: 460,
      height: 480,
      frames: 60,
      query: '?live=1&bg=green&lang=zh-CN',
      transparent: false,
      onStart: async (sid) => {
        await cdp.send(
          'Runtime.evaluate',
          {
            expression: `(() => {
              const s = document.createElement('style');
              s.textContent = '#live-toolbar { opacity: 1 !important; pointer-events: auto !important; }';
              document.head.appendChild(s);
            })()`,
          },
          sid,
        );
        srv.emitSse(
          'state',
          makeState({
            catBreed: 'gujingling',
            keyboardLayout: 'macbook',
            whiteKeyboard: true,
            liveChromaColor: 'green',
            showKeyBubbles: true,
          }),
        );
        await stepOnly(cdp, sid, 8);
      },
      onFrame: async (f, sid) => {
        if (f % 5 === 0) srv.emitSse('input', { kind: 'keyDown', vk: gjlKeys[(f / 5) % gjlKeys.length], scan: 0, repeat: false });
        if (f % 5 === 2) srv.emitSse('input', { kind: 'keyUp', vk: gjlKeys[((f - 2) / 5) % gjlKeys.length], scan: 0 });
        if (f === 22) {
          await cdp.send('Runtime.evaluate', { expression: `document.querySelector('[data-chroma="blue"]')?.click()` }, sid);
        }
        if (f === 42) {
          await cdp.send('Runtime.evaluate', { expression: `document.querySelector('[data-chroma="magenta"]')?.click()` }, sid);
        }
      },
    });
    }

    // 11. 真实悬浮设置面板 menu.html 3 个标签页截图 (298x608 @2x)
    if (shouldCapture('menu')) {
      const menuDir = join(OUT_FOOTAGE_DIR, 'menu');
      mkdirSync(menuDir, { recursive: true });
      const menuTabs = [
        { key: 'appearance', query: '?lang=zh-CN&tab=appearance&live=1&obs=1', expand: false, collapseMcp: false },
        { key: 'interact', query: '?lang=zh-CN&tab=interact&live=1&obs=1', expand: true, collapseMcp: false },
        { key: 'system', query: '?lang=zh-CN&tab=system&obs=1&live=1', expand: false, collapseMcp: true },
      ];
      for (const tab of menuTabs) {
        const { targetId, sessionId } = await createSession(cdp, 298, 608, true);
        await openAndReady(cdp, sessionId, `${srv.baseUrl}/menu.html${tab.query}`, null, 'zh-CN');
        await cdp.send(
          'Runtime.evaluate',
          {
            expression: `(() => {
              const h = document.getElementById('update-hint');
              if (h) h.textContent = '检查更新 v0.0.2';
              ${tab.expand ? `document.querySelector('[data-collapse-toggle="keyboard"]')?.click(); document.querySelector('[data-collapse-toggle="emotions"]')?.click();` : ''}
              ${tab.collapseMcp ? `const swMcp = document.getElementById('sw-mcp'); const mcpBody = document.getElementById('mcp-card-body'); if (swMcp) { swMcp.setAttribute('aria-checked', 'false'); swMcp.classList.remove('is-on'); } if (mcpBody) mcpBody.classList.add('hidden');` : ''}
            })()`,
          },
          sessionId,
        );
        if (tab.collapseMcp) await sleep(350);
        await stepAndSnap(cdp, sessionId, join(menuDir, `${tab.key}.webp`), true, 2);
        await cdp.send('Target.closeTarget', { targetId });
        manifest.stills[`menu/${tab.key}`] = { width: 298, height: 608 };
        console.log(`[capture] menu/${tab.key}: 298x608 @2x`);
      }
    }

    writeFileSync(join(OUT_FOOTAGE_DIR, 'manifest.json'), JSON.stringify(manifest, null, 2));
    console.log('All real-app footage captured cleanly.');
  } finally {
    cdp.close();
    try {
      proc.kill('SIGTERM');
    } catch {}
    await srv.close();
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
