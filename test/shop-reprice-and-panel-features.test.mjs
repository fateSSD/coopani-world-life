import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { LIFE_DEFAULTS } from '../src/config.ts';
import { LifeWorld } from '../src/world.ts';
import { freshState, syncDlcEstateToggle } from '../src/state.ts';
import { buildUiSnapshotV2 } from '../src/ui-v2.ts';
import { computeHomePassiveBonuses } from '../src/home-decor.ts';
import {
  TRIP_CARETAKER_DAILY_FEE,
  applyHireDlcStaff,
  settleDlcEstateDaily,
} from '../src/estate-farming.ts';
import {
  buildRhythmUiSnapshot,
  computeRhythmSoftWeights,
  normRhythmPrefs,
} from '../src/rhythm.ts';
import { hubUpdateFishShopItemPrice } from '../src/hub-client.ts';

const panelSrc = readFileSync(new URL('../web/panel-3.17.1-cdcaefce3fb7.js', import.meta.url), 'utf8');

function mkDir(tag = 'life-reprice-') {
  return mkdtempSync(join(tmpdir(), tag));
}

/* --------------------------- 无头 DOM 迷你实现 --------------------------- */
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
async function withPanelDom(fn) {
  const prevDoc = globalThis.document;
  const prevWin = globalThis.window;
  const { doc } = makeDom();
  globalThis.document = doc;
  globalThis.window = { document: doc };
  try {
    return await fn(doc);
  } finally {
    if (prevDoc === undefined) delete globalThis.document; else globalThis.document = prevDoc;
    if (prevWin === undefined) delete globalThis.window; else globalThis.window = prevWin;
  }
}

function makeWorld(dir, now = new Date('2026-12-15T10:00:00+08:00'), cfg = {}) {
  return new LifeWorld({ cfg: { ...LIFE_DEFAULTS(), ...cfg }, botName: 'fish', dataDir: dir, now: () => now });
}

/* ------------------------------- 判据 1 ---------------------------------- */
test('判据1A 小店调价 E2E：工具与面板都能改价并刷新展示（Hub-backed）', { skip: !process.env.HUB_ROOT }, async (t) => {
  const load = (p) => import(pathToFileURL(join(process.env.HUB_ROOT, p)));
  const { createApp } = await load('dist/app.js');
  const { loadConfig } = await load('dist/config.js');
  const { runSeed } = await load('dist/db/seed.js');
  const { runMigrations } = await load('dist/db/migrate.js');
  const { createPglitePool } = await load('tests/helpers/pglite-pool.ts');

  const pool = createPglitePool();
  const dir = mkDir('life-reprice-e2e-');
  const originalFetch = globalThis.fetch;
  const hubUrl = 'https://hub.invalid';
  let oldServerPatch = false;
  const calls = [];
  t.after(async () => {
    globalThis.fetch = originalFetch;
    await pool.close();
    rmSync(dir, { recursive: true, force: true });
  });

  await runMigrations(pool);
  await runSeed(pool);
  const { app } = createApp({ pool, config: loadConfig({ enableRateLimit: false }) });
  globalThis.fetch = async (input, init) => {
    const u = String(input);
    calls.push({ u, method: init?.method });
    if (oldServerPatch && init?.method === 'PATCH' && u.includes('/items/')) {
      return new Response('404 Not Found', { status: 404 });
    }
    return app.request(u, init);
  };

  const world = makeWorld(dir, new Date('2026-12-15T10:00:00+08:00'), {
    enabled: true, hubUrl, hubTownId: 'beijing', dlcEstateEnabled: true,
  });
  const auth = await world.ensureHubReady(world.stateGeneration);
  assert.ok(auth, world.hubAuthError);
  const joinRes = await app.request(`${hubUrl}/v1/towns/beijing/join`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${auth.token}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ street: 'qianmen' }),
  });
  assert.equal(joinRes.ok, true);

  const stallTool = world.tools().find((x) => x.name === 'life_stall');
  const openRes = await stallTool.handler({ action: 'shop', shop: { op: 'open', shop_type: 'agro_shop', size_tier: 'small' } });
  assert.match(openRes.text, /开门营业/, openRes.text);
  const shopId = world.state.dlcEstate.shop.shopId;
  assert.ok(shopId);

  // 直接经 Hub 上架一件 12 鲸 / 库存 5 的货品，避免真实货源依赖；调价只动单价。
  const itemRes = await app.request(`${hubUrl}/v1/shops/${shopId}/items`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${auth.token}`, 'Content-Type': 'application/json', 'Idempotency-Key': `reprice-setup-${Date.now()}` },
    body: JSON.stringify({ itemName: '调价测试水蜜桃', itemKind: 'produce', quality: 'good', unitPrice: 12, stock: 5 }),
  });
  assert.equal(itemRes.ok, true);
  const item = (await itemRes.json()).data;
  const itemId = item.id;

  const toolRes = await stallTool.handler({ action: 'shop', shop: { op: 'reprice', item_id: itemId, unit_price: 18 } });
  assert.match(toolRes.text, /已调价 12 鲸 → 18 鲸/, toolRes.text);
  assert.match(toolRes.text, /库存与货品信息不变/);

  const readItem = async () => {
    const r = await app.request(`${hubUrl}/v1/shops?mine=1`, { headers: { Authorization: `Bearer ${auth.token}` } });
    const shops = (await r.json()).data.shops;
    return shops.find((s) => s.id === shopId).items.find((x) => x.id === itemId);
  };
  let fresh = await readItem();
  assert.equal(fresh.unitPrice, 18);
  assert.equal(fresh.stock, 5, '调价后库存纹丝不动');

  const panelRes = await world.panelInvoke('career', 'repriceShopItem', { shopId, itemId, unitPrice: 25 });
  assert.equal(panelRes.ok, true, panelRes.reason);
  assert.match(panelRes.message, /18 鲸 → 25 鲸/);
  fresh = await readItem();
  assert.equal(fresh.unitPrice, 25);
  assert.equal(fresh.stock, 5);

  // 旧服无 PATCH 路由：工具清晰报错，且绝不发 POST 覆盖库存。
  oldServerPatch = true;
  const before = calls.length;
  const oldRes = await stallTool.handler({ action: 'shop', shop: { op: 'reprice', item_id: itemId, unit_price: 30 } });
  assert.match(oldRes.text, /当前总服暂不支持在线调价，请升级 Hub 或下架重挂/, oldRes.text);
  const during = calls.slice(before);
  assert.equal(during.filter((c) => c.method === 'POST').length, 0, '旧服 404 绝不能回退 POST 覆盖库存');
  assert.equal(during.filter((c) => c.method === 'PATCH').length, 1);
  oldServerPatch = false;
});

test('判据1B 旧服 404 直达 hubUpdateFishShopItemPrice：只发 PATCH，不发 POST 且不覆盖库存', async () => {
  const originalFetch = globalThis.fetch;
  const seen = [];
  globalThis.fetch = async (url, init) => {
    seen.push({ url: String(url), method: init?.method });
    return new Response('404 Not Found', { status: 404 });
  };
  try {
    const res = await hubUpdateFishShopItemPrice('https://hub.invalid', 'tok', 'shp_x', 'shi_x', 18);
    assert.equal(res.ok, false);
    assert.equal(res.unsupported, true);
    assert.match(res.reason, /当前总服暂不支持在线调价，请升级 Hub 或下架重挂/);
    assert.equal(seen.filter((x) => x.method === 'PATCH').length, 1);
    assert.equal(seen.filter((x) => x.method === 'POST').length, 0);
  } finally {
    globalThis.fetch = originalFetch;
  }
});

/* ------------------------------- 判据 2 ---------------------------------- */
test('判据2A 荣誉展示柜：未摆 baselineBonus=0 且面板显式提示；摆放后按四档计分、一档子上限 +2、全柜封顶 +8', async () => {
  const dir = mkDir('life-cabinet-');
  const now = new Date('2026-12-15T10:00:00+08:00');
  try {
    const world = makeWorld(dir, now);
    const mkInput = (placed, certCount) => ({
      now,
      dataDir: dir,
      townName: '芦花塘',
      homeTierLabel: '市区公寓',
      inTrip: false,
      journeyPhase: 'home',
      journeyCity: '',
      isSleeping: false,
      activeItemBuffs: [],
      effectivePassives: { decayRelief: 0, loadRelief: 0, knowledgeEfficiency: 0, craftQualityBonus: 0 },
      ownCash: 10000,
      allowanceCash: 0,
      totalCash: 10000,
      noticeBoard: [],
      homeDecor: {
        ownedIds: ['lr_cabinet_honor'],
        placed,
        honorCabinet: Array.from({ length: certCount }, (_, i) => ({
          id: `cert-${i}`, kind: 'certificate', title: `证书${i}`, note: '总心情基线 +1（摆放荣誉展示柜生效）',
        })),
        photoWallIds: [],
      },
    });

    const unplacedInput = mkInput({}, 1);
    const unplaced = buildUiSnapshotV2(unplacedInput);
    assert.equal(unplaced.honorCabinet.owned, false, '买了但没摆，不算已拥有展柜');
    assert.equal(unplaced.honorCabinet.baselineBonus, 0, '未摆展柜不得虚标 +1');
    assert.equal(computeHomePassiveBonuses(unplacedInput.homeDecor).cabinetMoodBonus, 0);

    const placedInput = mkInput({ 'living_room.furniture': 'lr_cabinet_honor' }, 1);
    const placed = buildUiSnapshotV2(placedInput);
    assert.equal(placed.honorCabinet.owned, true);
    assert.equal(placed.honorCabinet.baselineBonus, 1);
    assert.equal(computeHomePassiveBonuses(placedInput.homeDecor).cabinetMoodBonus, 1);

    /* 单 44：6 张证书全落一档，一档子上限 +2（第 6 格不再 +0 死格，但同档不叠加）。 */
    const full = buildUiSnapshotV2(mkInput({ 'living_room.furniture': 'lr_cabinet_honor' }, 7));
    assert.equal(full.honorCabinet.baselineBonus, 2, '一档子上限 +2');
    assert.equal(full.honorCabinet.baselineCap, 8, '全柜封顶 +8');

    // 面板：未摆时显式提示；摆放后展品徽章齐全。
    const snap = await world.panelInvoke('home', 'snapshot', []);
    await withPanelDom(async (doc) => {
      const panelMod = await import(`../web/panel-3.17.1-cdcaefce3fb7.js?cab=${Date.now()}`);
      const root = doc.createElement('div');
      doc.body.append(root);
      snap.uiV2 = unplaced;
      await panelMod.default.panels.home.mount({ root, language: 'zh', invoke: async () => snap, timeout: () => 0 });
      assert.ok(findOne(root, (n) => n.attrs?.['data-display-empty-grid'] === '1'), '四项全空时应显示 2×2 紧凑灰卡');
      assert.match(root.textContent, /荣誉展示柜/);
      assert.match(root.textContent, /未置办/);

      const root2 = doc.createElement('div');
      doc.body.append(root2);
      snap.uiV2 = placed;
      await panelMod.default.panels.home.mount({ root: root2, language: 'zh', invoke: async () => snap, timeout: () => 0 });
      assert.match(root2.textContent, /一档·纪念入门/);
      assert.match(root2.textContent, /心情基线 \+1/);
      assert.match(root2.textContent, /🔒 展柜锁定（禁摆摊\/禁小店上架）/);
      assert.match(root2.textContent, /撤下/);
    });
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('判据2B setRhythmMode 全部模式落盘且 pick 权重生效', async () => {
  const dir = mkDir('life-rhythm-');
  const now = new Date('2026-12-15T10:00:00+08:00');
  try {
    const world = makeWorld(dir, now);
    const states = [
      { mode: 'fixed_rhythm', archetype: 'early_bird' },
      { mode: 'fixed_rhythm', archetype: 'lazy_morning' },
      { mode: 'fixed_rhythm', archetype: 'afternoon_focus' },
      { mode: 'fixed_rhythm', archetype: 'night_creator' },
      { mode: 'random_rhythm' },
      { mode: 'off' },
    ];
    for (const s of states) {
      const res = await world.panelInvoke('extensions', 'setRhythmMode', [{
        mode: s.mode, ...(s.archetype ? { archetype: s.archetype } : {}),
      }]);
      assert.equal(res.ok, true, `${s.mode}: ${res.reason}`);
      assert.ok(Array.isArray(res.workshop.blueprints.rows));
      assert.ok(Array.isArray(res.dressingSets.sets));
      assert.ok(res.imageConfig.dressing);
      assert.equal(world.state.rhythmPrefs.mode, s.mode);
      if (s.archetype) assert.equal(world.state.rhythmPrefs.fixedArchetype, s.archetype);
    }

    // 固定夜猫型：21 点 craft_create 权重应为 1.15，且全量钳制在 [0.85,1.15]。
    await world.panelInvoke('extensions', 'setRhythmMode', [{ mode: 'fixed_rhythm', archetype: 'night_creator' }]);
    const saved = JSON.parse(readFileSync(join(dir, 'life-state.json'), 'utf8'));
    assert.equal(saved.rhythmPrefs.mode, 'fixed_rhythm');
    assert.equal(saved.rhythmPrefs.fixedArchetype, 'night_creator');
    const candidates = [
      { id: 'a', tag: 'craft_create' }, { id: 'b', tag: 'study_learn' },
      { id: 'c', tag: 'work' }, { id: 'd', tag: 'leisure_rest' },
    ];
    const ctx = { localHour: 21, dateKey: '2026-12-15', saveSalt: 'fish' };
    const w = computeRhythmSoftWeights(candidates, world.state.rhythmPrefs, ctx);
    assert.equal(w.find((x) => x.tag === 'craft_create').multiplier, 1.15);
    assert.ok(w.every((x) => x.multiplier >= 0.85 && x.multiplier <= 1.15));
    // 老档兼容：只有 fixedArchetype 也能生效
    assert.equal(normRhythmPrefs({ mode: 'self_rhythm', fixedArchetype: 'early_bird' }).mode, 'fixed_rhythm');
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('判据2C 无头 DOM：6 个节律按钮一键点击切换并高亮', async () => {
  const dir = mkDir('life-rhythm-dom-');
  const now = new Date('2026-12-15T10:00:00+08:00');
  try {
    const world = makeWorld(dir, now);
    const snap = await world.panelInvoke('extensions', 'snapshot', []);
    snap.rhythm = buildRhythmUiSnapshot({ mode: 'off' }, { localHour: 10, dateKey: '2026-12-15', saveSalt: 'fish' });
    const calls = [];
    const fakeInvoke = async (method, args) => {
      calls.push({ method, args });
      const a = args?.[0] ?? {};
      const prefs = a.mode ? { mode: a.mode, ...(a.archetype ? { fixedArchetype: a.archetype } : {}) } : { mode: 'off' };
      snap.rhythm = buildRhythmUiSnapshot(prefs, { localHour: 10, dateKey: '2026-12-15', saveSalt: 'fish' });
      return snap;
    };
    await withPanelDom(async (doc) => {
      const panelMod = await import(`../web/panel-3.17.1-cdcaefce3fb7.js?rhythm=${Date.now()}`);
      const root = doc.createElement('div');
      doc.body.append(root);
      await panelMod.default.panels.extensions.mount({ root, language: 'zh', invoke: fakeInvoke, timeout: () => 0 });

      const labels = ['自然随缘', '每日随机', '早起清爽型', '慵懒上午型', '午后专注型', '夜猫创作型'];
      const btns = findAll(root, (n) => n.tagName === 'BUTTON' && labels.includes(n.textContent.replace(/^✓ /, '')));
      assert.equal(btns.length, 6, `应有 6 个节律按钮，实际 ${btns.length}`);
      for (const b of btns) {
        b.click();
        await new Promise((r) => setTimeout(r, 0));
      }
      const rhythmCalls = calls.filter((c) => c.method === 'setRhythmMode');
      assert.equal(rhythmCalls.length, 6);
      assert.deepEqual(rhythmCalls.map((c) => c.args[0].mode), [
        'off', 'random_rhythm', 'fixed_rhythm', 'fixed_rhythm', 'fixed_rhythm', 'fixed_rhythm',
      ]);
      assert.deepEqual(rhythmCalls.slice(2).map((c) => c.args[0].archetype), [
        'early_bird', 'lazy_morning', 'afternoon_focus', 'night_creator',
      ]);
      assert.ok(!panelSrc.includes('日常节律模式（只读）与创作配置'), '标题应去掉「（只读）」');
    });
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('判据2D home_catalog 全 45 件（含第 13–45 件）与 room 精准筛选', async () => {
  const dir = mkDir('life-catalog-');
  try {
    const world = makeWorld(dir);
    const tool = world.tools().find((x) => x.name === 'life_move');
    const all = await tool.handler({ action: 'home_catalog' });
    const ids = [...all.text.matchAll(/id:([^·)]+)/g)].map((m) => m[1].trim());
    assert.ok(ids.length >= 45, `应列出全部未购家具 >=45 件，实际 ${ids.length}`);
    assert.equal(new Set(ids).size, ids.length, '目录不得重复');
    assert.ok(ids.includes('lr_cabinet_honor'), '必须含第 13–45 件中的展示柜');
    assert.equal(all.text.includes('.slice(0, 12)'), false);

    const living = await tool.handler({ action: 'home_catalog', room: 'living' });
    assert.match(living.text, /客厅/);
    assert.doesNotMatch(living.text, /【卧室】/, 'room=living 只列客厅');
    assert.doesNotMatch(living.text, /【厨房】/);
    const bedroom = await tool.handler({ action: 'home_catalog', room: 'bedroom' });
    assert.match(bedroom.text, /卧室/);
    assert.doesNotMatch(bedroom.text, /【客厅】/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('判据2E 面板 buyHomeItem 扣 ownCash 记元账并可 placeHomeItem', async () => {
  const dir = mkDir('life-home-buy-');
  const now = new Date('2026-12-15T10:00:00+08:00');
  try {
    const world = makeWorld(dir, now);
    world.state.money.ownCash = 9000;
    world.state.money.cash = 9000;
    const before = world.state.money.ownCash;
    const buy = await world.panelInvoke('home', 'buyHomeItem', { itemId: 'lr_cabinet_honor' });
    assert.equal(buy.ok, true, buy.reason);
    assert.equal(world.state.money.ownCash, before - 3200);
    assert.ok(world.state.homeDecor.ownedIds.includes('lr_cabinet_honor'));
    const ledger = readFileSync(join(dir, 'life-ledger.jsonl'), 'utf8');
    assert.ok(ledger.includes('life_home_decor'), '购置须记元账 life_home_decor');
    assert.ok(ledger.includes('面板购置家居'));

    // 清空摆放后再用面板摆放，验证 RPC 生效
    world.state.homeDecor.placed = {};
    const place = await world.panelInvoke('home', 'placeHomeItem', { itemId: 'lr_cabinet_honor' });
    assert.equal(place.ok, true, place.reason);
    assert.ok(Object.values(world.state.homeDecor.placed).includes('lr_cabinet_honor'));
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('判据2F 出游临托 ¥38→¥10：在家 ¥0 / 出游 ¥10，面板大白话与叠加 ¥130 齐全', async () => {
  assert.equal(TRIP_CARETAKER_DAILY_FEE, 10);
  const t0 = new Date('2026-12-15T11:00:00+08:00');
  const s = freshState(t0);
  s.money.ownCash = 1000;
  s.money.cash = 1000;
  syncDlcEstateToggle(s, true, t0);
  const hire = applyHireDlcStaff(s, 'trip_caretaker', t0);
  assert.equal(hire.ok, true, hire.reason);
  const contract = s.dlcEstate.staffContracts.find((x) => x.role === 'trip_caretaker');
  assert.ok(contract);
  const due = new Date(t0.getTime() - 5000).toISOString();
  contract.nextPayAt = due;
  const atHome = settleDlcEstateDaily(s, t0, { inTrip: false });
  assert.equal(atHome.tripCaretakerPaid, 0, '在家不扣费');
  contract.nextPayAt = due;
  const onTrip = settleDlcEstateDaily(s, t0, { inTrip: true });
  assert.equal(onTrip.tripCaretakerPaid, 10, '出游按 ¥10/天扣费');

  for (const frag of ['在家 ¥0', '合计 ¥130', '+4 块地', '+3 禽/+3 畜/+3 鱼', '每日限 8 份 / 3 笔 / ¥120']) {
    assert.ok(panelSrc.includes(frag), `面板应包含「${frag}」`);
  }
  assert.equal(panelSrc.includes('合计 ¥158'), false, '不得残留旧的 ¥158 叠加文案');
  assert.equal(panelSrc.includes('¥38/天'), false, '不得残留旧的 ¥38/天 文案');
});

test('判据2G 面板接线：改价 RPC、家具市场与 6 钮配置均已接入', () => {
  for (const frag of [
    'repriceShopItem', '已调价', '🛋️ 家具市场', 'buyHomeItem', 'placeHomeItem',
    'setRhythmMode', '日常节律模式与创作配置', '自然随缘', '夜猫创作型',
    '✨ 总心情基线 +1', '🔒 展柜锁定（禁摆摊/禁小店上架）',
    '.v31-goods-row > .lf-row-main { grid-column: 1 / -1;',
    '.v31-goods-row > .lf-muted { grid-column: 1 / -1;',
    '.v31-goods-row > .lf-chips, .v31-goods-row > .v31-row-actions { grid-column: 1; justify-self: start;',
  ]) {
    assert.ok(panelSrc.includes(frag), `面板源码应包含「${frag}」`);
  }
});
