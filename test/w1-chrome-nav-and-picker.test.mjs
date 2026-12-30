/**
 * 真无头 Chrome 验收（不 mock ctx.onSelectTab）：真实 hash 路由 + 双缓存导航 + 混源选料展示。
 * 使用本机 Chrome + DevTools Protocol（零 npm 依赖）。
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { spawn } from 'node:child_process';
import { mkdtempSync, rmSync, readFileSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { LifeWorld } from '../src/world.ts';
import { LIFE_DEFAULTS } from '../src/config.ts';

const CHROME_CANDIDATES = [
  process.env.CHROME_PATH,
  'C:/Program Files/Google/Chrome/Application/chrome.exe',
  'C:/Program Files (x86)/Google/Chrome/Application/chrome.exe',
  'C:/Program Files/Microsoft/Edge/Application/msedge.exe',
].filter(Boolean);
const CHROME = CHROME_CANDIDATES.find((p) => existsSync(p));

function sleep(ms) { return new Promise((r) => setTimeout(r, ms)); }

async function buildSnaps() {
  const now = new Date('2026-12-27T12:00:00+08:00');
  const dir = mkdtempSync(join(tmpdir(), 'life-w1-chrome-'));
  try {
    const world = new LifeWorld({
      cfg: { ...LIFE_DEFAULTS(), enabled: true, townUrl: '', weatherMode: 'builtin', homeCity: '兰州' },
      dataDir: dir, botName: '测试鱼', now: () => new Date(now),
    });
    await world.start({
      log: { trace() {}, debug() {}, info() {}, warn() {}, error() {} },
      pushEvent: async (e) => e, pushDeferred() {}, store: {}, drainPendingEvents: async () => [],
    });
    world.state.money.ownCash = world.state.money.cash = 800;
    world.state.money.allowanceCash = 0;
    world.state.vitals.energy = 90;
    world.state.pantry = [
      {
        id: 'p-cocoon', itemId: 'silk_cocoon', name: '羽化空蚕茧', qty: 5, kind: 'craft_mat',
        freshVeg: false, origin: 'ranch', unitCost: 10, acquiredAt: '2026-12-27T01:00:00Z',
        quality: 'exquisite', qualityLabel: '臻品',
      },
      {
        id: 'p-tuer', itemId: 'bj_tuer_blank', name: '素坯兔儿爷', qty: 1, kind: 'craft_mat',
        freshVeg: false, origin: 'town-buy', unitCost: 8, acquiredAt: '2026-12-27T01:00:00Z',
      },
    ];
    const snaps = {};
    for (const panel of ['now', 'home', 'career', 'growth', 'extensions', 'mail']) {
      try {
        snaps[panel] = await world.panelInvoke(panel, 'snapshot');
      } catch {
        snaps[panel] = world.panelSnapshot(now);
      }
    }
    // 保证选料面板场景：工坊配方含多候选槽（蚕茧/葫芦坯/素坯）
    const career = snaps.career;
    if (!career || !career.workbenches) {
      const base = world.panelSnapshot(now);
      snaps.career = { ...base, ...(career || {}) };
    }
    await world.stop();
    return snaps;
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

class CdpClient {
  constructor(ws) {
    this.ws = ws;
    this.seq = 0;
    this.pending = new Map();
    ws.addEventListener('message', (ev) => {
      const msg = JSON.parse(typeof ev.data === 'string' ? ev.data : Buffer.from(ev.data).toString('utf8'));
      if (msg.id && this.pending.has(msg.id)) {
        const { resolve, reject } = this.pending.get(msg.id);
        this.pending.delete(msg.id);
        if (msg.error) reject(new Error(JSON.stringify(msg.error)));
        else resolve(msg.result);
      }
    });
  }
  send(method, params = {}) {
    const id = ++this.seq;
    return new Promise((resolve, reject) => {
      this.pending.set(id, { resolve, reject });
      this.ws.send(JSON.stringify({ id, method, params }));
    });
  }
  async eval(expr) {
    const res = await this.send('Runtime.evaluate', { expression: expr, awaitPromise: true, returnByValue: true });
    if (res.exceptionDetails) {
      throw new Error(`页面脚本异常：${res.exceptionDetails.exception?.description || res.exceptionDetails.text}`);
    }
    return res.result?.value;
  }
}

async function launchChrome(port) {
  const profile = mkdtempSync(join(tmpdir(), 'life-w1-chrome-profile-'));
  const proc = spawn(CHROME, [
    '--headless=new', '--disable-gpu', '--no-first-run', '--no-default-browser-check',
    '--remote-debugging-port=' + port, '--user-data-dir=' + profile, '--hide-scrollbars',
    'about:blank',
  ], { stdio: ['ignore', 'ignore', 'pipe'] });
  let stderr = '';
  proc.stderr.on('data', (d) => { stderr += d.toString(); });
  for (let i = 0; i < 80; i += 1) {
    try {
      const res = await fetch(`http://127.0.0.1:${port}/json/list`);
      if (res.ok) {
        const list = await res.json();
        const page = list.find((x) => x.type === 'page') || list[0];
        if (page?.webSocketDebuggerUrl) return { proc, profile, wsUrl: page.webSocketDebuggerUrl };
      }
    } catch { /* retry */ }
    await sleep(100);
  }
  proc.kill();
  throw new Error(`Chrome 启动失败：${stderr.slice(0, 400)}`);
}

test('真无头 Chrome：无 ctx.onSelectTab 的 hash 路由、7 枚去看看、看菜谱、同页驾校→厨房、整改/后退/多实例与混源选料', async (t) => {
  if (!CHROME) {
    t.skip('本机未找到 Chrome');
    return;
  }
  const pkg = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8'));
  const panelCode = readFileSync(fileURLToPath(new URL(`../${pkg.cortico.webUiClient}`, import.meta.url)), 'utf8');
  const snaps = await buildSnaps();
  const server = createServer((req, res) => {
    const url = new URL(req.url, 'http://localhost');
    if (url.pathname === '/panel-3.17.1-cdcaefce3fb7.js') {
      res.writeHead(200, { 'content-type': 'text/javascript; charset=utf-8' });
      res.end(panelCode);
      return;
    }
    if (url.pathname.startsWith('/snap/')) {
      const panel = url.pathname.slice('/snap/'.length);
      const body = snaps[panel] ?? snaps.now;
      res.writeHead(200, { 'content-type': 'application/json; charset=utf-8' });
      res.end(JSON.stringify(body));
      return;
    }
    if (url.pathname === '/') {
      res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' });
      res.end(`<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width"></head><body><div id="root"></div></body></html>`);
      return;
    }
    res.writeHead(404); res.end('not found');
  });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  const srvPort = server.address().port;
  const devtoolsPort = 9300 + Math.floor(Math.random() * 400);
  const launched = await launchChrome(devtoolsPort);
  let ws;
  try {
    ws = new WebSocket(launched.wsUrl);
    await new Promise((resolve, reject) => { ws.addEventListener('open', resolve); ws.addEventListener('error', reject); });
    const cdp = new CdpClient(ws);
    await cdp.send('Runtime.enable');
    await cdp.send('Page.enable');
    await cdp.send('Page.navigate', { url: `http://127.0.0.1:${srvPort}/` });
    for (let i = 0; i < 60; i += 1) {
      const ready = await cdp.eval('document.readyState');
      if (ready === 'complete') break;
      await sleep(50);
    }
    // 安装接近真实 Cortico 的 hash 路由（无 ctx.onSelectTab，无 initialSubTab 透传）
    await cdp.eval(`(async () => {
      window.__mod = await import('/panel-3.17.1-cdcaefce3fb7.js');
      window.__panels = window.__mod.default.panels;
      window.__unmount = null;
      window.__routerReject = false;
      window.__routerDelayMs = 0;
      window.__mountLog = [];
      window.__currentPanel = '';
      window.__prevHash = '#/provider/world%3Alife/now';
      history.replaceState(null, '', window.__prevHash);
      window.__mountSeq = 0;
      window.__mountPanel = async (panelId, opts = {}) => {
        const seq = ++window.__mountSeq;
        const root = document.querySelector('#root');
        const ctx = {
          root, pageId: 'world:life', panelId, language: 'zh',
          invoke: async (method, args) => {
            const delay = opts.slow ? 260 : 0;
            if (delay) await new Promise((r) => setTimeout(r, delay));
            const r = await fetch('/snap/' + panelId);
            return r.json();
          },
          timeout: (fn, ms) => setTimeout(fn, ms),
          clearTimeout: (id) => clearTimeout(id),
        };
        const dispose = await window.__panels[panelId].mount(ctx);
        if (seq === window.__mountSeq) {
          window.__unmount = typeof dispose === 'function' ? dispose : null;
          window.__currentPanel = panelId;
          window.__mountLog.push(panelId);
        }
        return dispose;
      };
      window.__route = async (hash) => {
        const m = String(hash || '').match(/^#?\\/provider\\/([^/]+)\\/([^/?#]+)/);
        if (!m) return;
        const panel = decodeURIComponent(m[2]);
        if (window.__routerDelayMs) await new Promise((r) => setTimeout(r, window.__routerDelayMs));
        if (location.hash !== hash) return; // 已被改道
        if (window.__routerReject) {
          window.__routerReject = false;
          window.__prevHash = '#/provider/world%3Alife/' + (window.__currentPanel || 'now');
          location.hash = window.__prevHash;
          return;
        }
        if (window.__unmount) { try { window.__unmount(); } catch {} window.__unmount = null; }
        document.querySelector('#root').innerHTML = '';
        window.__prevHash = location.hash;
        await window.__mountPanel(panel);
      };
      window.addEventListener('hashchange', () => { void window.__route(location.hash); });
      window.__reloadNow = async () => {
        if (window.__unmount) { try { window.__unmount(); } catch {} window.__unmount = null; }
        document.querySelector('#root').innerHTML = '';
        window.__prevHash = '#/provider/world%3Alife/now';
        history.replaceState(null, '', window.__prevHash);
        await window.__mountPanel('now');
      };
      await window.__mountPanel('now');
      window.__ready = true;
      return true;
    })()`);

    const waitFor = async (expr, label, timeoutMs = 4000) => {
      const start = Date.now();
      while (Date.now() - start < timeoutMs) {
        try { if (await cdp.eval(expr)) return; } catch { /* retry */ }
        await sleep(50);
      }
      throw new Error(`等待超时：${label}`);
    };
    const activeSub = () => cdp.eval(`(() => { const b = document.querySelector('.lf-subcap[data-on="1"]'); return b ? b.getAttribute('data-sub-tab') : ''; })()`);
    const activeStudio = () => cdp.eval(`(() => { const b = document.querySelector('.lf-studio-tabs [data-on="1"], [data-studio-tab][data-on="1"]'); return b ? b.getAttribute('data-studio-tab') : ''; })()`);
    const clickGuide = async (jump) => {
      await cdp.eval(`(() => {
        const trig = document.querySelector('[data-feature-guide-trigger]');
        if (!trig) throw new Error('missing feature guide trigger');
        trig.click();
      })()`);
      await waitFor(`Boolean(document.querySelector('[data-guide-jump="${jump}"]'))`, `弹窗按钮 ${jump}`);
      await cdp.eval(`document.querySelector('[data-guide-jump="${jump}"]').click()`);
    };
    await waitFor(`window.__ready === true`, '页面就绪');
    await waitFor(`document.body.innerText.includes('此刻') || document.querySelector('.lf-subcap')`, 'now 面板渲染');

    // 1) 关院时全部 7 枚「去看看 →」真实 hash 导航
    const guideCases = [
      ['career:jobs', 'career', 'jobs'],
      ['career:workbenches', 'career', 'workbenches'],
      ['extensions:prefs', 'extensions', 'prefs'],
      ['extensions:library_rules', 'extensions', 'library'],
      ['extensions:workshop', 'extensions', 'workshop'],
      ['home:move', 'home', 'move'],
      ['growth:social', 'growth', 'social'],
    ];
    for (const [jump, panel, sub] of guideCases) {
      await cdp.eval(`window.__reloadNow()`);
      await waitFor(`window.__currentPanel === 'now'`, '回到 now');
      await clickGuide(jump);
      await waitFor(`window.__currentPanel === '${panel}'`, `跳转 ${panel}`);
      await waitFor(`document.querySelector('.lf-subcap[data-on="1"]')?.getAttribute('data-sub-tab') === '${sub}'`, `${jump} 子页签 ${sub}`);
      const hash = await cdp.eval('location.hash');
      assert.match(hash, new RegExp(`^#/provider/world%3Alife/${panel}\\?nav=`), `${jump} 必须走真实 hash 且 nonce 绑定`);
      if (jump === 'extensions:workshop' || jump === 'extensions:library_rules') {
        const tab = jump === 'extensions:workshop' ? 'blueprints' : 'library_rules';
        await waitFor(`document.querySelector('[data-sub-tab="${tab}"][data-on="1"]')?.offsetWidth`, tab);
      }
      if (jump === 'career:workbenches') {
        await waitFor(`document.querySelector('[data-studio-tab][data-on="1"]')?.getAttribute('data-studio-tab') === 'cooking'`, '工坊三级子页签 cooking');
      }
    }

    // 2) 首页「看菜谱」按钮（真实 hash 导航至 career / workbenches / cooking）
    await cdp.eval(`window.__reloadNow()`);
    await waitFor(`Boolean(document.querySelector('[data-fest-jump-cook]'))`, '看菜谱按钮');
    await cdp.eval(`document.querySelector('[data-fest-jump-cook]').click()`);
    await waitFor(`window.__currentPanel === 'career'`, '看菜谱跳转 career');
    await waitFor(`document.querySelector('.lf-subcap[data-on="1"]')?.getAttribute('data-sub-tab') === 'workbenches'`, '看菜谱 → workbenches');
    await waitFor(`document.querySelector('[data-studio-tab][data-on="1"]')?.getAttribute('data-studio-tab') === 'cooking'`, '看菜谱 → cooking');

    // 3) 同页二级/三级切换：驾驶 → 厨房（不丢工坊容器）
    await cdp.eval(`document.querySelector('[data-studio-tab="driving"]').click()`);
    await waitFor(`document.querySelector('[data-studio-tab][data-on="1"]')?.getAttribute('data-studio-tab') === 'driving'`, '切到驾驶');
    await cdp.eval(`document.querySelector('[data-studio-tab="cooking"]').click()`);
    await waitFor(`document.querySelector('[data-studio-tab][data-on="1"]')?.getAttribute('data-studio-tab') === 'cooking'`, '同页切回厨房');
    assert.equal(await activeSub(), 'workbenches');

    // 4) 浏览器后退无残留：后退回 now 后手动 plain 进 career 应落默认 jobs
    await cdp.eval(`history.back()`);
    await waitFor(`window.__currentPanel === 'now'`, '后退回 now');
    await cdp.eval(`location.hash = '#/provider/world%3Alife/career'`);
    await waitFor(`window.__currentPanel === 'career'`, '手动 plain 进 career');
    await waitFor(`document.querySelector('.lf-subcap[data-on="1"]')?.getAttribute('data-sub-tab') === 'jobs'`, '后退后 plain career 应无 workbenches 残留');
    assert.equal(await activeSub(), 'jobs');

    // 5) 拒离 10 秒内手动重进无残留
    await cdp.eval(`window.__reloadNow()`);
    await cdp.eval(`window.__routerReject = true`);
    await clickGuide('career:workbenches');
    await sleep(150);
    assert.equal(await cdp.eval('window.__currentPanel'), 'now', '拒离后仍停留在 now');
    // 立即手动重进同一目标面板（10 秒内）应回到默认 jobs（旧意图被清）
    await cdp.eval(`location.hash = '#/provider/world%3Alife/career'`);
    await waitFor(`window.__currentPanel === 'career'`, '拒离后手动重进 career');
    await waitFor(`document.querySelector('.lf-subcap[data-on="1"]')?.getAttribute('data-sub-tab') === 'jobs'`, '拒离后无残留意图');

    // 6) 改道：点击跳 career 后，在路由处理前改道 home，最终落 home 且 career 后续 plain 不残留
    await cdp.eval(`window.__reloadNow()`);
    await cdp.eval(`window.__routerDelayMs = 120`);
    await cdp.eval(`(() => { const trig = document.querySelector('[data-feature-guide-trigger]'); trig.click(); })()`);
    await waitFor(`Boolean(document.querySelector('[data-guide-jump="career:workbenches"]'))`, '改道按钮');
    await cdp.eval(`document.querySelector('[data-guide-jump="career:workbenches"]').click()`);
    await cdp.eval(`window.__routerDelayMs = 0; location.hash = '#/provider/world%3Alife/home?nav=other'`);
    await waitFor(`window.__currentPanel === 'home'`, '改道落 home');
    await cdp.eval(`location.hash = '#/provider/world%3Alife/career'`);
    await waitFor(`window.__currentPanel === 'career'`, '改道后 plain career');
    await waitFor(`document.querySelector('.lf-subcap[data-on="1"]')?.getAttribute('data-sub-tab') === 'jobs'`, '改道后 career 默认 jobs');

    // 7) 多实例与旧 mount 迟返：慢快照旧 mount 不得覆盖新 mount
    await cdp.eval(`window.__reloadNow()`);
    await cdp.eval(`(() => {
      const root = document.querySelector('#root');
      if (window.__unmount) { try { window.__unmount(); } catch {} window.__unmount = null; }
      root.innerHTML = '';
      const slow = window.__mountPanel('now', { slow: true });
      window.__slowPromise = slow;
      setTimeout(() => {
        if (window.__unmount) { try { window.__unmount(); } catch {} window.__unmount = null; }
        root.innerHTML = '';
        window.__mountPanel('home');
      }, 20);
    })()`);
    await waitFor(`window.__currentPanel === 'home'`, '新 mount home');
    await cdp.eval('window.__slowPromise');
    await sleep(320);
    assert.equal(await cdp.eval('window.__currentPanel'), 'home');
    assert.ok(await cdp.eval(`!document.body.innerText.includes('此刻') || document.querySelector('.lf-subcap[data-on="1"]')?.getAttribute('data-sub-tab') === 'rooms'`), '旧 mount 迟返不得覆盖新面板');

    // 8) 混源选料展示：臻品自产蚕茧 vs 无级外购素坯，展示分品质库存与默认选料，不泄 lz_gourd_blank×0
    await cdp.eval(`window.__reloadNow()`);
    await waitFor(`window.__currentPanel === 'now'`, '选料前 now');
    await cdp.eval(`location.hash = '#/provider/world%3Alife/career'`);
    await waitFor(`window.__currentPanel === 'career'`, '选料 career');
    await waitFor(`document.querySelector('.lf-subcap[data-sub-tab="workbenches"]')`, '工坊子页签');
    await cdp.eval(`document.querySelector('.lf-subcap[data-sub-tab="workbenches"]').click()`);
    await waitFor(`document.querySelector('[data-studio-tab][data-on="1"]')?.getAttribute('data-studio-tab') === 'cooking'`, '厨房工坊');
    const text = await cdp.eval('document.body.innerText');
    assert.match(text, /羽化空蚕茧/, '应展示蚕茧中文名');
    assert.equal(/lz_gourd_blank\s*×\s*0/i.test(text), false, '严禁泄露内部 ID×0');
    assert.equal(/lz_gourd_blank/.test(text), false, '严禁裸露内部 ID');
    assert.ok(/臻品|无级/.test(text), '应展示分品质库存/默认选料品质');
  } finally {
    try { ws?.close(); } catch { /* ignore */ }
    try { launched?.proc?.kill(); } catch { /* ignore */ }
    try { rmSync(launched?.profile ?? '', { recursive: true, force: true }); } catch { /* ignore */ }
    await new Promise((r) => server.close(r));
  }
});
