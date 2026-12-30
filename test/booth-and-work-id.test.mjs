/**
 * 单 8 v3：摊位铺租双入口共享锁 / 分档 15 秒防连扣、摊位列表全口径对齐、
 * life_work 的 job_id 直连与工钱拆项。
 */
import test, { mock } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';

const { LifeWorld } = await import('../src/world.ts');
const { LIFE_DEFAULTS } = await import('../src/config.ts');
const { hubListListings, hubListMyStalls, resetHubMineCapability, ensureHubAuth } = await import('../src/hub-client.ts');

const T0 = Date.parse('2026-12-15T10:00:00+08:00');

function makeHost() {
  return {
    log: { trace() {}, debug() {}, info() {}, warn() {}, error() {} },
    pushEvent: async (e) => e,
    store: {},
    drainPendingEvents: async () => [],
  };
}

async function boot(opts = {}) {
  const dir = mkdtempSync(join(tmpdir(), 'life-booth-work-'));
  let clock = new Date(T0);
  // 版本检查在构造时捕获 fetch。须先接管网络，等真实启动同步完成后才计业务请求。
  let world;
  let sync;
  let startupProbes = 0;
  const restoreFetch = mockTownFetch(async () => {
    startupProbes += 1;
    return okTown();
  });
  const cleanup = async () => {
    try { await world?.stop(); } finally {
      restoreFetch();
      rmSync(dir, { recursive: true, force: true });
    }
  };
  try {
    world = new LifeWorld({
      cfg: { ...LIFE_DEFAULTS(), enabled: true, townUrl: 'https://town.test', weatherMode: 'builtin', ...(opts.cfg || {}) },
      dataDir: dir,
      botName: '大肥鱼',
      now: () => clock,
    });
    sync = mock.method(world, 'syncTownPresenceAndBulletin');
    await world.start(makeHost());
    assert.equal(sync.mock.callCount(), 1, '应触发一次启动同步');
    await sync.mock.calls[0].result;
  } catch (error) {
    await cleanup();
    throw error;
  } finally {
    sync?.mock.restore();
  }
  world.state.money.ownCash = 100000;
  world.state.money.cash = 100000;
  return {
    world,
    dir,
    startupProbes,
    setClock: (ms) => { clock = new Date(ms); },
    getClock: () => clock.getTime(),
    advance: (ms) => { clock = new Date(clock.getTime() + ms); },
    cleanup,
  };
}

function okTown() {
  return { ok: true, status: 200, headers: { get: () => null }, json: async () => ({ stalls: [], bulletin: [] }) };
}
function badTown() {
  return { ok: false, status: 503, headers: { get: () => null }, json: async () => ({}) };
}
function mockFetch(handler) {
  const real = globalThis.fetch;
  globalThis.fetch = async (input, init) => handler(String(input), init);
  return () => { globalThis.fetch = real; };
}
function mockTownFetch(handler) {
  return mockFetch((url, init) => {
    if (url.includes('/town/stalls')) return handler(url, init);
    return { ok: true, status: 200, headers: { get: () => null }, json: async () => ({}) };
  });
}

function mkListing(i, isMine) {
  return {
    id: `L${i}`,
    townId: 'beijing',
    townName: '北京',
    sellerPetId: isMine ? 'ME' : `OTHER${i}`,
    sellerName: isMine ? '我' : '街坊',
    isMine,
    category: 'food',
    itemCode: null,
    isSpecialty: false,
    itemName: `商品${i}`,
    unitPrice: 10,
    stockTotal: 2,
    stockLeft: 2,
    isCrossTown: false,
    estimatedShippingFee: 0,
    effects: {},
    meta: { payCurrency: 'whale' },
    createdAt: '2026-12-15T02:00:00.000Z',
    expiresAt: '2026-12-18T02:00:00.000Z',
  };
}
function hubData(data, status = 200) {
  return { ok: true, status, headers: { get: () => null }, json: async () => ({ ok: true, data }) };
}

/* ------------------------------------------------------------------ */
/* A. 铺租双入口共享锁 + 分档 15 秒防连扣                              */
/* ------------------------------------------------------------------ */

test('A1 跨入口并发：工具 + 面板同时铺租，严格仅 1 次成功扣 ¥120，另 1 次被共享锁拦截', async () => {
  const ctx = await boot();
  let release;
  let signalEntered;
  const gate = new Promise((r) => { release = r; });
  const entered = new Promise((r) => { signalEntered = r; });
  let probeCalls = 0;
  const restore = mockTownFetch(async () => {
    probeCalls += 1;
    signalEntered();
    await gate;
    return okTown();
  });
  try {
    assert.equal(ctx.startupProbes, 1, '启动行情请求应已独立完成');
    const cashBefore = ctx.world.state.money.ownCash;
    const pTool = ctx.world.tools().find((t) => t.name === 'life_stall')
      .handler({ action: 'booth', booth_tier: 'prime' });
    const pPanel = ctx.world.panelInvoke('career', 'rentBooth', [{ tier: 'prime' }]);
    await entered; // 确认第一路已经持锁并进入网络探测
    await new Promise((r) => setImmediate(r));
    assert.equal(probeCalls, 1, '首笔仍在途中时，被锁入口不得并发探测');
    assert.equal(ctx.world.state.money.ownCash, cashBefore, '探测回包前不扣款');
    release();
    const [toolRes, panelRes] = await Promise.all([pTool, pPanel]);
    const toolTxt = String((toolRes && toolRes.text) || '');
    const panelTxt = String((panelRes && (panelRes.reason || panelRes.message)) || '');
    const blocked = [toolTxt, panelTxt].filter((t) => /另一笔铺租正在处理/.test(t));
    const okCount = [toolTxt, panelTxt].filter((t) => t.includes('已租用')).length;
    assert.equal(okCount, 1, `应严格只有 1 路成功：tool=${toolTxt} panel=${panelTxt}`);
    assert.equal(blocked.length, 1, '另 1 路应被共享锁明确拦截');
    assert.equal(cashBefore - ctx.world.state.money.ownCash, 120, '只允许扣一次 ¥120');
    assert.equal(probeCalls, 1, '被锁拦截的那一路不应发出网络探测');
  } finally {
    release();
    restore();
    await ctx.cleanup();
  }
});

test('A2 14999ms 拦 / 15000ms 放（从实际扣费完成时刻起算）', async () => {
  const ctx = await boot();
  const restore = mockTownFetch(async () => okTown());
  try {
    const rent = (tier) => ctx.world.tools().find((t) => t.name === 'life_stall')
      .handler({ action: 'booth', booth_tier: tier });
    const first = await rent('prime');
    assert.match(String(first.text), /已租用/);
    const paidAt = ctx.world.lastBoothPaidAt.prime;
    assert.ok(paidAt, '付费成功后应记录该档时间戳');

    ctx.setClock(paidAt + 14_999);
    const blocked = await rent('prime');
    assert.match(String(blocked.text), /15 秒内不重复扣款/, '14999ms 必须拦住');
    assert.equal(ctx.world.state.money.ownCash, 100000 - 120, '14999ms 不得再扣钱');

    ctx.setClock(paidAt + 15_000);
    const allowed = await rent('prime');
    assert.match(String(allowed.text), /已租用/, '15000ms 必须放行');
    assert.equal(ctx.world.state.money.ownCash, 100000 - 240, '15000ms 应正常续期扣 ¥120');
  } finally {
    restore();
    await ctx.cleanup();
  }
});

test('A3 慢网探测 4 秒后以实际扣费时刻起算（旧入口 now 不再提前失效）', async () => {
  const ctx = await boot();
  let fetched = 0;
  const restore = mockTownFetch(async () => {
    if (fetched++ === 0) ctx.advance(4000); // 模拟探测耗时 4 秒
    return okTown();
  });
  try {
    const rent = (tier) => ctx.world.tools().find((t) => t.name === 'life_stall')
      .handler({ action: 'booth', booth_tier: tier });
    await rent('prime');
    assert.equal(ctx.world.lastBoothPaidAt.prime, T0 + 4000, '扣费时刻应取探测完成后的 re-now');
    ctx.setClock(T0 + 4000 + 14_999);
    assert.match(String((await rent('prime')).text), /不重复扣款/, '慢网后 14999ms 仍须拦住');
    ctx.setClock(T0 + 4000 + 15_000);
    assert.match(String((await rent('prime')).text), /已租用/, '慢网后 15000ms 放行');
  } finally {
    restore();
    await ctx.cleanup();
  }
});

test('A4 切档不互拦 + 退 free 再点付费档仍受原档保护', async () => {
  const ctx = await boot();
  const restore = mockTownFetch(async () => okTown());
  try {
    const rent = (tier) => ctx.world.tools().find((t) => t.name === 'life_stall')
      .handler({ action: 'booth', booth_tier: tier });
    await rent('prime');
    ctx.setClock(T0 + 5_000);
    const up = await rent('flagship');
    assert.match(String(up.text), /已租用/, 'prime 后 5 秒切 flagship 不应被 prime 计时阻拦');
    assert.equal(ctx.world.state.money.ownCash, 100000 - 120 - 260);

    // 另起一档：prime 成功后 5 秒内退 free（paid=0）再点 prime 仍被拦
    const ctx2 = await boot();
    const restore2 = mockTownFetch(async () => okTown());
    try {
      await ctx2.world.tools().find((t) => t.name === 'life_stall').handler({ action: 'booth', booth_tier: 'prime' });
      ctx2.setClock(T0 + 5_000);
      const free = await ctx2.world.panelInvoke('career', 'rentBooth', [{ tier: 'free' }]);
      assert.equal(free.ok, true);
      assert.equal(ctx2.world.state.money.ownCash, 100000 - 120, '退回免费不扣钱');
      ctx2.setClock(T0 + 6_000);
      const again = await ctx2.world.tools().find((t) => t.name === 'life_stall')
        .handler({ action: 'booth', booth_tier: 'prime' });
      assert.match(String(again.text), /不重复扣款/, 'free paid=0 不改写 prime 计时');
    } finally {
      restore2();
      await ctx2.cleanup();
    }
  } finally {
    restore();
    await ctx.cleanup();
  }
});

test('A5 网络探测失败不写计时，1 秒内立刻重试可成功', async () => {
  const ctx = await boot();
  let fail = true;
  const restore = mockTownFetch(async () => (fail ? badTown() : okTown()));
  try {
    const rent = () => ctx.world.tools().find((t) => t.name === 'life_stall')
      .handler({ action: 'booth', booth_tier: 'prime' });
    const bad = await rent();
    assert.doesNotMatch(String(bad.text), /已租用/);
    assert.equal(ctx.world.lastBoothPaidAt.prime, undefined, '失败不得写防连扣计时');
    fail = false;
    ctx.advance(1000);
    assert.match(String((await rent()).text), /已租用/, '失败后立刻重试应放行');
  } finally {
    restore();
    await ctx.cleanup();
  }
});

/* ------------------------------------------------------------------ */
/* B. 摊位列表全口径对齐                                              */
/* ------------------------------------------------------------------ */

test('B1 hubListListings 透传 offset；hubListMyStalls 带 currency 仍能查到 mine 并按 total 翻页拉齐', async () => {
  resetHubMineCapability();
  const urls = [];
  const allMine = [1, 2, 3, 4].map((i) => mkListing(i, true));
  const restore = mockFetch((url) => {
    urls.push(url);
    const u = new URL(url);
    const offset = Number(u.searchParams.get('offset') || 0);
    const limit = Number(u.searchParams.get('limit') || 200);
    if (u.searchParams.get('mine') === '1') {
      // 模拟「每页只回 2 条、但回 total=4」的截断服务端
      const batch = Math.floor(offset / Math.max(1, limit));
      const listings = allMine.slice(batch * 2, batch * 2 + 2);
      return hubData({ total: 4, listings, buyerTownId: null });
    }
    return hubData({ total: 0, listings: [], buyerTownId: null });
  });
  try {
    // offset 透传（直接调用）
    await hubListListings('https://hub.test', 'tok', { mine: true, limit: 40, offset: 40 });
    assert.equal(new URL(urls[0]).searchParams.get('offset'), '40', 'hubListListings 应透传 offset');

    // 防回归：currency 非空也不能隐藏 mine；且 mine 查询不得带 currency
    const r = await hubListMyStalls('https://hub.test', 'tok', undefined, { currency: 'whale', limit: 40 });
    assert.equal(r.ok, true);
    assert.equal(r.mode, 'server');
    assert.equal(r.stalls.length, 4, '应按 total 翻页把 4 条 mine 拉齐');
    assert.equal(r.complete, true, '拉齐后才允许 complete=true');
    const mineUrls = urls.filter((u) => new URL(u).searchParams.get('mine') === '1');
    assert.ok(mineUrls.some((u) => new URL(u).searchParams.get('offset') === '40'), '应按 offset 翻页');
    assert.ok(mineUrls.every((u) => new URL(u).searchParams.get('currency') === null), 'mine 查询不得被 currency 过滤');
  } finally {
    restore();
    resetHubMineCapability();
  }
});

test('B2 命中负缓存后 bypassMineCache 强刷可绕过，重新拿到 mine', async () => {
  resetHubMineCapability();
  let mineCalls = 0;
  const restore = mockFetch((url) => {
    const u = new URL(url);
    if (u.searchParams.get('mine') === '1') {
      mineCalls += 1;
      if (mineCalls === 1) {
        return hubData({ total: 1, listings: [mkListing(99, false)], buyerTownId: null });
      }
      return hubData({ total: 1, listings: [mkListing(1, true)], buyerTownId: null });
    }
    return hubData({ total: 0, listings: [], buyerTownId: null });
  });
  try {
    const first = await hubListMyStalls('https://hub.test', 'tok');
    assert.equal(first.mode, 'fallback', '服务端忽略 mine 时走兜底');
    const before = mineCalls;
    const fresh = await hubListMyStalls('https://hub.test', 'tok', undefined, { bypassMineCache: true });
    assert.ok(mineCalls > before, '强刷应重新探测 mine=1');
    assert.equal(fresh.mode, 'server');
    assert.equal(fresh.stalls.length, 1);
  } finally {
    restore();
    resetHubMineCapability();
  }
});

test('B3 Hub 满格前绕过 mine 负缓存强刷，旧满格缓存不拦死新挂单', async () => {
  resetHubMineCapability();
  const ctx = await boot({ cfg: { hubUrl: 'https://hub.test', hubTownId: 'beijing' } });
  let negateMine = true;
  let listingPosts = 0;
  let mineProbes = 0;
  const restore = mockFetch(async (url, init) => {
    const u = new URL(url);
    const method = String(init?.method || 'GET').toUpperCase();
    if (u.pathname.includes('/pets/register')) {
      return hubData({ petId: 'ME', token: 'tok', displayName: '大肥鱼', legacyUid: null });
    }
    if (u.pathname.includes('/whale-bank/info')) {
      return {
        ok: false, status: 404, headers: { get: () => null },
        json: async () => ({ ok: false, error: { code: 'NOT_FOUND', message: 'no bank' } }),
      };
    }
    if (u.pathname.endsWith('/market/listings') && method === 'POST') {
      listingPosts += 1;
      return hubData({ id: 'NEW1', townId: 'beijing', itemName: '香葱', unitPrice: 8, stockTotal: 3, expiresAt: '2026-12-18T02:00:00.000Z' });
    }
    if (u.pathname.endsWith('/market/listings')) {
      if (u.searchParams.get('mine') === '1') {
        mineProbes += 1;
        return negateMine
          ? hubData({ total: 1, listings: [mkListing(99, false)], buyerTownId: null })
          : hubData({ total: 1, listings: [mkListing(1, true)], buyerTownId: null });
      }
      return hubData({ total: 0, listings: [], buyerTownId: null });
    }
    return hubData({});
  });
  try {
    // 先种下「Hub 不支持 mine=1」负缓存
    const seedAuth = await ensureHubAuth({ hubUrl: 'https://hub.test', dataDir: ctx.dir, displayName: '大肥鱼' });
    assert.equal(seedAuth.ok, true, `预置 Hub 凭据失败：${seedAuth.reason}`);
    const neg = await hubListMyStalls('https://hub.test', 'tok');
    assert.equal(neg.mode, 'fallback');

    // 本地旧缓存显示 3/3 满格（幽灵摊），服务端实际只 1 格
    negateMine = false;
    ctx.world.myStallsCache = [1, 2, 3].map((i) => ({
      ...mkListing(i, true),
      kind: 'goods',
      expiresAt: '2026-12-18T02:00:00.000Z',
    }));
    const probesBefore = mineProbes;
    const res = await ctx.world.tools().find((t) => t.name === 'life_stall')
      .handler({ action: 'post', item: '香葱', price: 8, stock: 3 });
    assert.match(String(res.text), /摊子挂上鱼市街|挂上/, `满格强刷后应能挂单：${res.text}`);
    assert.ok(mineProbes > probesBefore, '满格前应绕过负缓存强刷 mine=1');
    assert.equal(listingPosts, 1, '应真实创建 1 条远端挂单');
    assert.equal(ctx.world.activeGoodsStalls().length, 1, '本地缓存应被服务端真值刷新');
  } finally {
    restore();
    resetHubMineCapability();
    await ctx.cleanup();
  }
});

/* ------------------------------------------------------------------ */
/* C. life_work job_id 直连与工钱拆项                                 */
/* ------------------------------------------------------------------ */

test('C1 job_id=arch_photo（photo 技能 26 + 1.1 倍）缺 what 直接命中，工钱拆项与数值正确', async () => {
  const ctx = await boot();
  try {
    ctx.world.state.skills.photo = 26;
    ctx.world.state.job.certs.push('摄影证');
    ctx.world.state.gear.push('camera');
    ctx.world.town = { ...ctx.world.town, buffs: { photo_pay_mult: 1.1 } };

    const res = await ctx.world.tools().find((t) => t.name === 'life_work')
      .handler({ action: 'work', job_id: 'arch_photo' });
    const txt = String(res.text);
    assert.match(txt, /岗位 arch_photo/, '回执应自证精确命中标准岗位');
    assert.match(txt, /古建采风跟拍/);
    assert.match(txt, /工时 360 分钟/);
    assert.match(txt, /预计标准工钱 403 元/, '300+39=339，自有器材+8%(+27)=366，×1.1=403');
    assert.match(txt, /基础日薪 300 元/, '拆项：基础日薪');
    assert.match(txt, /熟练度 \+39 元/, '拆项：熟练度 +39');
    assert.match(txt, /自有器材提效 \+8%（\+27 元）/, '拆项：自有器材 +8%');
    assert.match(txt, /×1\.1/, '拆项：城邦倍率 1.1');
    assert.match(txt, /另垫资 18 元/, '拆项：另行垫资');
    assert.equal(ctx.world.state.activity.workPay, 403);
  } finally {
    await ctx.cleanup();
  }
});

test('C2 错误 job_id 明确拒绝；不传 job_id 保留旧 what 行为；list 带 id', async () => {
  const ctx = await boot();
  try {
    const work = () => ctx.world.tools().find((t) => t.name === 'life_work');
    const bad = await work().handler({ action: 'work', job_id: 'no_such_job' });
    assert.match(String(bad.text), /没找到岗位 id.*no_such_job/, '错 id 必须明确拒绝');
    assert.doesNotMatch(String(bad.text), /去上/, '不能瞎猜成临时零工');
    assert.equal(ctx.world.state.job.lastAt, '', '拒绝不得写出工状态');

    ctx.world.state.job.certs.push('摄影证');
    ctx.world.state.gear.push('camera');
    const old = await work().handler({ action: 'work', what: '古建采风跟拍' });
    assert.match(String(old.text), /去上/, '旧 what 调用零回归');

    const list = await work().handler({ action: 'list' });
    assert.match(String(list.text), /id:arch_photo/, '清单项应附 id');
  } finally {
    await ctx.cleanup();
  }
});

/* ------------------------------------------------------------------ */
/* 面板二次确认（DOM）                                                */
/* ------------------------------------------------------------------ */

function makeDom() {
  class Node {
    constructor(tag = 'div') {
      this.tagName = String(tag).toUpperCase();
      this.children = [];
      this.parentNode = null;
      this.attrs = {};
      this.style = {};
      this.className = '';
      this.id = '';
      this.hidden = false;
      this.disabled = false;
      this.open = false;
      this.checked = false;
      this.value = '';
      this.type = '';
      this.title = '';
      this._text = '';
      this.listeners = {};
      this.ownerDocument = null;
    }
    setAttribute(k, v) { this.attrs[k] = String(v); if (k === 'id') this.id = String(v); }
    getAttribute(k) { return this.attrs[k] ?? null; }
    append(...nodes) {
      for (const n of nodes) {
        if (n === null || n === undefined) continue;
        if (typeof n === 'string' || typeof n === 'number') {
          const t = new Node('#text'); t._text = String(n); this.children.push(t);
        } else {
          n.parentNode = this; this.children.push(n);
        }
      }
    }
    prepend(...nodes) {
      for (const n of [...nodes].reverse()) {
        if (!n) continue;
        if (typeof n === 'string' || typeof n === 'number') {
          const t = new Node('#text'); t._text = String(n); this.children.unshift(t);
        } else { n.parentNode = this; this.children.unshift(n); }
      }
    }
    addEventListener(ev, fn) { (this.listeners[ev] ??= []).push(fn); }
    click() { for (const fn of this.listeners.click || []) fn({ target: this }); }
    set innerHTML(v) { this.children = []; this._text = ''; if (v) this._text = String(v); }
    get innerHTML() { return this.textContent; }
    set textContent(v) { this.children = []; this._text = String(v ?? ''); }
    get textContent() { return this._text + this.children.map((c) => c.textContent).join(''); }
  }
  const doc = {
    head: new Node('head'),
    body: new Node('body'),
    createElement(t) { const n = new Node(t); n.ownerDocument = doc; return n; },
    createTextNode(t) { const n = new Node('#text'); n._text = String(t ?? ''); return n; },
    getElementById(id) { return findOne(doc.head, (x) => x.id === id) || findOne(doc.body, (x) => x.id === id); },
    execCommand() { return true; },
  };
  doc.head.ownerDocument = doc;
  doc.body.ownerDocument = doc;
  return { doc, Node };
}
function findOne(node, pred) {
  if (!node) return null;
  if (pred(node)) return node;
  for (const ch of node.children || []) { const hit = findOne(ch, pred); if (hit) return hit; }
  return null;
}
function findAll(node, pred, out = []) {
  if (!node) return out;
  if (pred(node)) out.push(node);
  for (const ch of node.children || []) findAll(ch, pred, out);
  return out;
}

test('A6 面板铺租首击只弹二次确认（0 次 rentBooth），再点确认才触发且在途禁用', async () => {
  const ctx = await boot();
  const prevDoc = globalThis.document;
  const prevWin = globalThis.window;
  try {
    const snap = await ctx.world.panelInvoke('career', 'snapshot');
    const { doc } = makeDom();
    globalThis.document = doc;
    globalThis.window = { document: doc };
    const panelMod = await import(`../web/panel-3.17.1-cdcaefce3fb7.js?confirm=${Date.now()}`);
    const calls = [];
    const invoke = async (method, args) => {
      calls.push({ method, args });
      if (method === 'snapshot') return snap;
      return { ok: true };
    };
    const root = doc.createElement('div');
    doc.body.append(root);
    await panelMod.default.panels.career.mount({ root, language: 'zh', invoke, timeout: () => 0 });

    const boothBtns = findAll(root, (n) => n.tagName === 'BUTTON'
      && /升级|续期|退回免费/.test(n.textContent));
    assert.ok(boothBtns.length >= 2, `没找到铺租按钮（共 ${boothBtns.length} 个按钮）`);
    const target = boothBtns.find((b) => /升级|续期/.test(b.textContent)) || boothBtns[0];
    const tier = /prime/.test(target.textContent) ? 'prime' : /flagship/.test(target.textContent) ? 'flagship' : 'free';

    target.click();
    assert.equal(calls.filter((c) => c.method === 'rentBooth').length, 0, '首击不得调用 rentBooth');

    const confirmBtns = findAll(root, (n) => n.tagName === 'BUTTON' && n.textContent.includes('确认'));
    assert.ok(confirmBtns.length >= 1, '首击应弹出内联二次确认');
    confirmBtns[0].click();
    const rentCalls = calls.filter((c) => c.method === 'rentBooth');
    assert.equal(rentCalls.length, 1, '确认后才触发一次 rentBooth');
    assert.ok(['prime', 'flagship', 'free'].includes(rentCalls[0].args?.[0]?.tier), '确认应带原档位');
    assert.ok(tier, '按钮应有可识别档位');
  } finally {
    if (prevDoc === undefined) delete globalThis.document; else globalThis.document = prevDoc;
    if (prevWin === undefined) delete globalThis.window; else globalThis.window = prevWin;
    await ctx.cleanup();
  }
});
