import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { LIFE_DEFAULTS } from '../src/config.ts';
import { LifeWorld } from '../src/world.ts';
import {
  RECENT_HARVESTS_CAP,
  freshState,
  normalize,
  snapshot,
  advance,
  beginFarmChore,
  applyPlant,
  applyHarvest,
  applyBuyAnimal,
  applyCollectRanch,
  applyHarvestRanch,
  applyHireHelper,
  applyNeighborErrandCompleted,
  runFarmHelperCatchup,
  pushRecentHarvest,
  normRecentHarvests,
  formatHarvestItemsWithQuality,
  OUTPUT_QUALITY_IDS,
} from '../src/state.ts';

const QUALITY_CN_RE = /\[(普通|良品|精品|臻品)\]/;

function makeHost() {
  return {
    pushed: [],
    log: { trace() {}, debug() {}, info() {}, warn() {}, error() {} },
    pushEvent: async (ev) => ({ cursor: 1, ev }),
    pushDeferred() {},
  };
}

function makeWorld(dir, nowFn) {
  return new LifeWorld({
    dataDir: dir,
    cfg: { ...LIFE_DEFAULTS(), enabled: true, homeCity: '兰州', weatherMode: 'builtin' },
    now: nowFn,
    log: () => {},
  });
}

function makeDom() {
  const docListeners = {};
  const mkNode = (tag) => {
    const node = {
      tagName: String(tag || 'DIV').toUpperCase(),
      className: '',
      children: [],
      attrs: {},
      style: {},
      hidden: false,
      disabled: false,
      checked: false,
      open: false,
      value: '',
      type: '',
      title: '',
      listeners: {},
      _text: '',
      get innerHTML() { return this._text; },
      set innerHTML(v) { this.children = []; this._text = String(v ?? ''); },
      get textContent() {
        if (this.children.length) return this.children.map((c) => c.textContent).join('');
        return this._text;
      },
      set textContent(v) { this.children = []; this._text = String(v ?? ''); },
      get lastChild() { return this.children[this.children.length - 1] || null; },
      append(...xs) {
        for (const x of xs) {
          if (x == null || x === false) continue;
          const child = typeof x === 'string'
            ? { tagName: '#TEXT', children: [], textContent: x }
            : x;
          child.parentNode = this;
          this.children.push(child);
        }
      },
      appendChild(x) { this.append(x); return x; },
      setAttribute(k, v) {
        this.attrs[k] = String(v);
        if (k === 'class') this.className = String(v);
      },
      getAttribute(k) { return k in this.attrs ? this.attrs[k] : null; },
      removeAttribute(k) { delete this.attrs[k]; },
      addEventListener(ev, fn) { (this.listeners[ev] ||= []).push(fn); },
      removeEventListener(ev, fn) {
        if (!this.listeners[ev]) return;
        this.listeners[ev] = this.listeners[ev].filter((f) => f !== fn);
      },
      dispatch(ev, payload = {}) {
        const evt = { target: this, preventDefault() {}, stopPropagation() {}, ...payload };
        for (const fn of (this.listeners[ev] || [])) fn(evt);
      },
      click() { this.dispatch('click', { target: this }); },
      focus() {},
      querySelector() { return null; },
    };
    return node;
  };
  const doc = {
    head: mkNode('head'),
    body: mkNode('body'),
    createElement: (tag) => mkNode(tag),
    createTextNode: (t) => ({ tagName: '#TEXT', children: [], textContent: String(t ?? '') }),
    getElementById: () => null,
    addEventListener(ev, fn) { (docListeners[ev] ||= []).push(fn); },
    removeEventListener(ev, fn) {
      if (!docListeners[ev]) return;
      docListeners[ev] = docListeners[ev].filter((f) => f !== fn);
    },
    dispatchDoc(ev, payload = {}) {
      const evt = { preventDefault() {}, stopPropagation() {}, ...payload };
      for (const fn of (docListeners[ev] || [])) fn(evt);
    },
  };
  return { doc };
}

function findAll(root, pred, out = []) {
  if (!root || typeof root !== 'object') return out;
  if (pred(root)) out.push(root);
  for (const c of (root.children || [])) findAll(c, pred, out);
  return out;
}

function findOne(root, pred) {
  return findAll(root, pred)[0] || null;
}

test('1. 全部 6 条农牧收成入口均写入 recentHarvests，含品质/来源/经手人与倒序快照', () => {
  const t0 = new Date('2026-12-20T09:00:00+08:00');
  const s = freshState(t0);
  s.home.tier = 'villa';
  s.money.cash = 5000;
  s.money.ownCash = 5000;

  // ① 菜地手收（user）
  const p1 = applyPlant(s, 'bokchoy', t0, '冬至', { byUser: true });
  assert.equal(p1.ok, true);
  p1.plot.matureAt = new Date(t0.getTime() - 1000).toISOString();
  const t1 = new Date('2026-12-20T10:00:00+08:00');
  const h1 = applyHarvest(s, p1.plot.id, t1, { byUser: true });
  assert.equal(h1.ok, true);
  assert.ok(OUTPUT_QUALITY_IDS.includes(h1.harvested[0].quality));
  assert.ok(h1.harvested[0].qualityLabel);

  // ② 牧场周期采收（pet）
  const bChicken = applyBuyAnimal(s, 'hen', t1, { byUser: true });
  assert.equal(bChicken.ok, true);
  bChicken.pen.matureAt = new Date(t1.getTime() - 48 * 3_600_000).toISOString();
  bChicken.pen.lastCollectedAt = new Date(t1.getTime() - 48 * 3_600_000).toISOString();
  const t2 = new Date('2026-12-20T11:00:00+08:00');
  const col = applyCollectRanch(s, bChicken.pen.id, t2, { byUser: false });
  assert.equal(col.ok, true);
  assert.ok(OUTPUT_QUALITY_IDS.includes(col.collected[0].quality));

  // ③ 牧场出栏（user）
  const t3 = new Date('2026-12-20T12:00:00+08:00');
  const hrCow = applyHarvestRanch(s, bChicken.pen.id, t3, { byUser: true });
  assert.equal(hrCow.ok, true);
  assert.ok(OUTPUT_QUALITY_IDS.includes(hrCow.harvested[0].quality));

  // ④ 鱼塘起塘（pet）
  const bFish = applyBuyAnimal(s, 'grass_carp', t3, { byUser: true });
  assert.equal(bFish.ok, true);
  bFish.pen.matureAt = new Date(t3.getTime() - 1000).toISOString();
  const t4 = new Date('2026-12-20T13:00:00+08:00');
  const hrFish = applyHarvestRanch(s, bFish.pen.id, t4, { byUser: false });
  assert.equal(hrFish.ok, true);

  // ⑤ 帮手全托管（helper）：准备成熟菜地 + 可收蛋奶 + 成熟鱼塘
  const p2 = applyPlant(s, 'tomato', t4, '冬至', { byUser: true });
  assert.equal(p2.ok, true);
  p2.plot.matureAt = new Date(t4.getTime() - 1000).toISOString();
  const bFish2 = applyBuyAnimal(s, 'grass_carp', t4, { byUser: true });
  assert.equal(bFish2.ok, true);
  bFish2.pen.matureAt = new Date(t4.getTime() - 1000).toISOString();
  const t5 = new Date('2026-12-21T10:00:00+08:00');
  const hireRes = applyHireHelper(s, 'full', t5, { byUser: true, preferNeighbor: false });
  assert.equal(hireRes.ok, true);
  assert.match(s.farmHelper.lastSummary, QUALITY_CN_RE, '帮手摘要应包含中文品质');

  // ⑥ 街坊代管完工（neighbor）
  const p3 = applyPlant(s, 'bokchoy', t5, '冬至', { byUser: true });
  assert.equal(p3.ok, true);
  p3.plot.matureAt = new Date(t5.getTime() - 1000).toISOString();
  const t6 = new Date('2026-12-22T10:00:00+08:00');
  const nbRes = applyNeighborErrandCompleted(s, '小海鸥', t6, { mode: 'full' });
  assert.equal(nbRes.ok, true);
  assert.match(nbRes.summary, QUALITY_CN_RE, '街坊代管摘要应包含中文品质');

  // ⑦ 离线追补（runFarmHelperCatchup）
  const p4 = applyPlant(s, 'tomato', t6, '冬至', { byUser: true });
  assert.equal(p4.ok, true);
  p4.plot.matureAt = new Date(t6.getTime() - 1000).toISOString();
  const t7 = new Date('2026-12-23T12:00:00+08:00');
  const catchup = runFarmHelperCatchup(s, t7);
  assert.ok(catchup && catchup.harvestedQty > 0);
  assert.match(catchup.summary, QUALITY_CN_RE, '离线帮手追补摘要应包含中文品质');

  const snap = snapshot(s, t7);
  assert.equal(snap.recentHarvests.length, 8);
  // 时间倒序：最新在 index 0
  assert.equal(snap.recentHarvests[0].at, t7.toISOString());
  assert.equal(snap.recentHarvests[0].actor, 'helper');
  assert.equal(snap.recentHarvests[1].actor, 'neighbor');
  assert.equal(snap.recentHarvests[1].actorName, '小海鸥');

  const sources = new Set(snap.recentHarvests.map((x) => x.source));
  assert.deepEqual([...sources].sort(), ['farm', 'pond', 'ranch_collect', 'ranch_harvest']);
  const actors = new Set(snap.recentHarvests.map((x) => x.actor));
  assert.deepEqual([...actors].sort(), ['helper', 'neighbor', 'pet', 'user']);

  const collectRec = snap.recentHarvests.find((x) => x.source === 'ranch_collect');
  assert.ok(collectRec.plotLabel, '牧场采收应保留原栏位名 plotLabel');
  for (const rec of snap.recentHarvests) {
    assert.ok(OUTPUT_QUALITY_IDS.includes(rec.quality));
    assert.match(rec.qualityLabel, /^(普通|良品|精品|臻品)$/);
    assert.ok(rec.qty > 0);
  }
});

test('2. 旧档零迁移、15 条上限截断、枯萎清理不写入与 quoteState 干跑防污染', async () => {
  const t0 = new Date('2026-12-24T10:00:00+08:00');
  // 旧档缺失 recentHarvests -> 归一为空数组
  const legacyRaw = freshState(t0);
  delete legacyRaw.recentHarvests;
  const restored = normalize(legacyRaw, t0);
  assert.deepEqual(restored.recentHarvests, []);

  // 超 15 条按最新截断保 15 条
  for (let i = 1; i <= 20; i++) {
    pushRecentHarvest(restored, {
      at: new Date(t0.getTime() + i * 60_000).toISOString(),
      source: 'farm',
      itemId: `crop_${i}`,
      name: `作物${i}`,
      qty: 1,
      quality: OUTPUT_QUALITY_IDS[i % 4],
      actor: 'pet',
    });
  }
  assert.equal(restored.recentHarvests.length, RECENT_HARVESTS_CAP);
  assert.equal(restored.recentHarvests[0].name, '作物6');
  assert.equal(restored.recentHarvests[14].name, '作物20');
  assert.equal(normalize(restored, t0).recentHarvests.length, RECENT_HARVESTS_CAP);

  // 损坏输入防御：非字符串 name（含 Object.create(null)）、脏 qualityLabel、非法 source/actor、qty<=0/NaN
  const nullProto = Object.create(null);
  const corruptList = normRecentHarvests([
    null,
    42,
    [],
    { name: { obj: 1 }, qty: 2, at: t0.toISOString(), source: 'farm', actor: 'pet', quality: 'good' },
    { name: nullProto, qty: 2, at: t0.toISOString(), source: 'farm', actor: 'pet', quality: 'good' },
    { name: '空量菜', qty: 0, at: t0.toISOString(), source: 'farm', actor: 'pet', quality: 'good' },
    { name: '负量菜', qty: -3, at: t0.toISOString(), source: 'farm', actor: 'pet', quality: 'good' },
    { name: '坏数菜', qty: Number.NaN, at: t0.toISOString(), source: 'farm', actor: 'pet', quality: 'good' },
    { name: '坏时菜', qty: 2, at: 'not-a-date', source: 'farm', actor: 'pet', quality: 'good' },
    {
      id: nullProto,
      itemId: { bad: 1 },
      plotLabel: nullProto,
      actorName: nullProto,
      name: '脏标菜',
      qty: 3,
      at: t0.toISOString(),
      source: 'bad_source',
      actor: 'bad_actor',
      quality: 'mythic',
      qualityLabel: '伪造品质',
    },
    {
      name: '高品但改标签',
      qty: 1,
      at: t0.toISOString(),
      source: 'pond',
      actor: 'neighbor',
      actorName: '好邻居',
      quality: 'exquisite',
      qualityLabel: '假标签',
    },
  ]);
  assert.equal(corruptList.length, 2, '应过滤全部坏 name/qty/at 条目，仅保留合法记录');
  assert.equal(corruptList[0].name, '脏标菜');
  assert.equal(corruptList[0].source, 'farm', '非法 source 回退 farm');
  assert.equal(corruptList[0].actor, 'pet', '非法 actor 回退 pet');
  assert.equal(corruptList[0].quality, 'common', '非法 quality 回退 common');
  assert.equal(corruptList[0].qualityLabel, '普通', '不得透传脏 qualityLabel');
  assert.equal(corruptList[0].plotLabel, undefined);
  assert.equal(corruptList[0].actorName, undefined);
  assert.equal(corruptList[1].quality, 'exquisite');
  assert.equal(corruptList[1].qualityLabel, '臻品', '合法 quality 仍强制对齐权威标签');

  // 枯萎清理不写入 recentHarvests
  const sWither = freshState(t0);
  sWither.money.cash = 1000;
  sWither.money.ownCash = 1000;
  const pw = applyPlant(sWither, 'bokchoy', t0, '冬至', { byUser: true });
  assert.equal(pw.ok, true);
  pw.plot.withered = true;
  const hw = applyHarvest(sWither, pw.plot.id, new Date(t0.getTime() + 1000), { byUser: true });
  assert.equal(hw.ok, true);
  assert.equal(hw.totalQty, 0);
  assert.equal(sWither.recentHarvests.length, 0, '清理枯苗不应写入 recentHarvests');

  // quoteState 干跑不污染真实状态
  const dir = mkdtempSync(join(tmpdir(), 'life-hv-quote-'));
  try {
    const world = makeWorld(dir, () => t0);
    await world.start(makeHost());
    world.state.money.cash = 2000;
    world.state.money.ownCash = 2000;
    const p = applyPlant(world.state, 'bokchoy', t0, '冬至', { byUser: true });
    assert.equal(p.ok, true);
    p.plot.matureAt = new Date(t0.getTime() - 1000).toISOString();
    const quoted = world.quoteState((draft) => applyHireHelper(draft, 'full', t0, { byUser: true, preferNeighbor: false }));
    assert.equal(quoted.ok, true);
    assert.equal(world.state.recentHarvests.length, 0, 'quoteState 干跑不得污染真实 recentHarvests');
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('3. 面板 RPC 回包 message 含中文品质 & 批量同品/异品聚合格式正确', async () => {
  assert.equal(
    formatHarvestItemsWithQuality([
      { name: '番茄', qty: 2, quality: 'common', qualityLabel: '普通' },
      { name: '番茄', qty: 3, quality: 'common', qualityLabel: '普通' },
      { name: '番茄', qty: 1, quality: 'exquisite', qualityLabel: '臻品' },
      { name: '小油菜', qty: 2, quality: 'fine', qualityLabel: '精品' },
      { name: '已清理枯萎的「青椒」', qty: 0 },
    ]),
    '番茄[普通]×5、番茄[臻品]×1、小油菜[精品]×2',
  );

  const dir = mkdtempSync(join(tmpdir(), 'life-hv-rpc-'));
  const t0 = new Date('2026-12-25T10:00:00+08:00');
  try {
    const world = makeWorld(dir, () => t0);
    await world.start(makeHost());
    world.state.home.tier = 'villa';
    world.state.money.cash = 5000;
    world.state.money.ownCash = 5000;

    // 面板菜地收割 RPC
    const p = applyPlant(world.state, 'tomato', t0, '冬至', { byUser: true });
    assert.equal(p.ok, true);
    p.plot.matureAt = new Date(t0.getTime() - 1000).toISOString();
    const rFarm = await world.panelInvoke('home', 'harvest', [{ plotId: p.plot.id }]);
    assert.equal(rFarm.ok, true);
    assert.match(rFarm.message, new RegExp(`已收成 ${p.plot.name}\\[(普通|良品|精品|臻品)\\]×\\d+ 入储物篮 ✓`));
    assert.equal(rFarm.recentHarvests.length, 1);

    // 面板牧场采收 RPC
    const bHen = applyBuyAnimal(world.state, 'hen', t0, { byUser: true });
    assert.equal(bHen.ok, true);
    bHen.pen.matureAt = new Date(t0.getTime() - 48 * 3_600_000).toISOString();
    bHen.pen.lastCollectedAt = new Date(t0.getTime() - 48 * 3_600_000).toISOString();
    const rCol = await world.panelInvoke('home', 'ranchCollect', [{ penId: bHen.pen.id }]);
    assert.equal(rCol.ok, true);
    assert.match(rCol.message, /已收集 .*\[(普通|良品|精品|臻品)\]×\d+ ✓/);
    assert.equal(rCol.recentHarvests.length, 2);

    // 面板鱼塘起塘 RPC
    const bCarp = applyBuyAnimal(world.state, 'grass_carp', t0, { byUser: true });
    assert.equal(bCarp.ok, true);
    bCarp.pen.matureAt = new Date(t0.getTime() - 1000).toISOString();
    const rPond = await world.panelInvoke('home', 'ranchHarvest', [{ penId: bCarp.pen.id }]);
    assert.equal(rPond.ok, true);
    assert.match(rPond.message, /已收获 .*\[(普通|良品|精品|臻品)\]×\d+ ✓/);
    assert.equal(rPond.recentHarvests.length, 3);
    assert.equal(rPond.recentHarvests[0].source, 'pond');
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('4. 桌宠 FarmChore 完工 choreSummary 保留原前缀并后置带出品质 & toolFarm status 储物篮带品质', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'life-hv-chore-'));
  let now = new Date('2026-12-26T10:00:00+08:00');
  try {
    const world = makeWorld(dir, () => now);
    await world.start(makeHost());
    world.state.home.tier = 'villa';
    world.state.money.cash = 5000;
    world.state.money.ownCash = 5000;
    world.state.vitals.energy = 90;

    const p1 = applyPlant(world.state, 'bokchoy', now, '冬至', { byUser: true });
    const p2 = applyPlant(world.state, 'tomato', now, '冬至', { byUser: true });
    assert.equal(p1.ok && p2.ok, true);
    p1.plot.matureAt = new Date(now.getTime() - 1000).toISOString();
    p2.plot.matureAt = new Date(now.getTime() - 1000).toISOString();

    const startRes = beginFarmChore(world.state, 'farm', 'harvest', now);
    assert.equal(startRes.ok, true);

    now = new Date(now.getTime() + 30 * 60_000);
    const adv = advance(world.state, now);
    assert.equal(adv.completed.length, 1);
    const summary = adv.completed[0].choreSummary;
    assert.match(summary, /^已照顾 2 块，未照顾 0 块保持原样。收获：/, '必须保留既有前缀并后置追加收成明细');
    assert.match(summary, QUALITY_CN_RE, 'FarmChore 完工回执应包含中文品质');
    assert.equal(world.state.recentHarvests.length, 2);
    assert.equal(world.state.recentHarvests[0].actor, 'pet');

    // toolFarm status 储物篮行带品质
    const estateTool = world.tools().find((t) => t.name === 'life_estate');
    const stRes = await estateTool.handler({ domain: 'farm', action: 'status' });
    assert.match(stRes.text, /储物篮（共 \d+ 份）：.*\[(普通|良品|精品|臻品)\]×\d+/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('5. 无头 DOM 挂载 panel-3.17.1-cdcaefce3fb7.js：四档中文色标(含普通)、空态、>5折叠至15、零裸英文与禁词、单页汇总问号抽屉', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'life-hv-dom-'));
  const t0 = new Date('2026-12-27T14:30:00+08:00');
  const prevDoc = globalThis.document;
  const prevWin = globalThis.window;
  try {
    const panelMod = await import(`../web/panel-3.17.1-cdcaefce3fb7.js?hvdom=${Date.now()}`);
    const { HELP_TOPICS } = panelMod;
    const { panels } = panelMod.default;

    // 校验 HELP_TOPICS 新增词条与零禁词
    assert.ok(HELP_TOPICS.career_recent_harvests, 'HELP_TOPICS 缺少 career_recent_harvests');
    assert.ok(HELP_TOPICS.career_recent_harvests.what.length >= 10);
    assert.ok(HELP_TOPICS.career_recent_harvests.how.length >= 2);
    const panelSrc = readFileSync(new URL('../web/panel-3.17.1-cdcaefce3fb7.js', import.meta.url), 'utf8');
    assert.equal(/她|\b(she|her|hers)\b|芦花塘|🪙/.test(HELP_TOPICS.career_recent_harvests.what + HELP_TOPICS.career_recent_harvests.how.join('')), false);

    const world = makeWorld(dir, () => t0);
    await world.start(makeHost());
    const { doc } = makeDom();
    globalThis.document = doc;
    globalThis.window = { document: doc };

    // A) 空态校验
    const emptyRoot = doc.createElement('div');
    const stopEmpty = await panels.home.mount({
      root: emptyRoot,
      language: 'zh',
      initialSubTab: 'farm',
      invoke: (method, args) => world.panelInvoke('home', method, args ?? []),
      timeout: () => 0,
    });
    const emptyCard = findOne(emptyRoot, (n) => n.attrs?.['data-recent-harvests-card'] === '1');
    assert.ok(emptyCard, '农牧页应渲染最近收成卡片');
    assert.match(emptyCard.textContent, /暂无近期收成记录/);
    assert.equal(findAll(emptyCard, (n) => n.attrs?.['data-harvest-row'] === '1').length, 0);
    const emptyTriggers = findAll(emptyRoot, (n) => Boolean(n.attrs?.['data-help-drawer-trigger']));
    assert.equal(emptyTriggers.length, 1, '全页仍恰有 1 个汇总问号按钮');
    if (typeof stopEmpty === 'function') stopEmpty();

    // B) 写入 16 条（触发 15 条上限截断；含四档品质、四种来源、四种经手人，及 XSS / & " 探针）
    const samples = [
      { source: 'farm', name: '被挤掉的最老菜', qty: 1, quality: 'common', actor: 'user' },
      { source: 'farm', name: '小油菜', qty: 3, quality: 'common', actor: 'user' },
      { source: 'ranch_collect', plotLabel: '清水育珠蚌', name: '圆润淡水珠', qty: 2, quality: 'good', actor: 'pet' },
      { source: 'ranch_harvest', plotLabel: '土鸡', name: '冷鲜土鸡肉', qty: 4, quality: 'fine', actor: 'helper' },
      { source: 'pond', plotLabel: '草鱼', name: '鲜活草鱼', qty: 5, quality: 'exquisite', actor: 'neighbor', actorName: 'A & B "测试"' },
      { source: 'farm', name: '番茄', qty: 2, quality: 'good', actor: 'neighbor', actorName: '<img src=x onerror=1>' },
      { source: 'farm', name: '草莓', qty: 3, quality: 'fine', actor: 'user' },
      { source: 'farm', name: '土豆', qty: 4, quality: 'common', actor: 'helper' },
      { source: 'pond', plotLabel: '清江鲈鱼', name: '清江鲜鲈', qty: 3, quality: 'exquisite', actor: 'pet' },
      { source: 'farm', name: '香葱', qty: 2, quality: 'common', actor: 'pet' },
      { source: 'farm', name: '青椒', qty: 3, quality: 'good', actor: 'user' },
      { source: 'farm', name: '萝卜', qty: 2, quality: 'fine', actor: 'helper' },
      { source: 'ranch_collect', plotLabel: '奶牛', name: '鲜牛奶', qty: 2, quality: 'good', actor: 'pet' },
      { source: 'ranch_collect', plotLabel: '土鸡', name: '鲜鸡蛋', qty: 3, quality: 'common', actor: 'user' },
      { source: 'farm', name: '大白菜', qty: 4, quality: 'fine', actor: 'pet' },
      { source: 'pond', plotLabel: '草鱼', name: '鲜活草鱼', qty: 4, quality: 'exquisite', actor: 'user' },
    ];
    for (let i = 0; i < samples.length; i++) {
      pushRecentHarvest(world.state, {
        at: new Date(t0.getTime() + i * 60_000).toISOString(),
        itemId: `item_${i}`,
        ...samples[i],
      });
    }

    const fullRoot = doc.createElement('div');
    const stopFull = await panels.home.mount({
      root: fullRoot,
      language: 'zh',
      initialSubTab: 'farm',
      invoke: (method, args) => world.panelInvoke('home', method, args ?? []),
      timeout: () => 0,
    });
    const card = findOne(fullRoot, (n) => n.attrs?.['data-recent-harvests-card'] === '1');
    assert.ok(card);
    const fold = findOne(card, (n) => n.attrs?.['data-recent-harvests-fold'] === '1');
    assert.ok(fold, '超过 5 条应渲染折叠栏');
    const allRows = findAll(card, (n) => n.attrs?.['data-harvest-row'] === '1');
    const foldRows = findAll(fold, (n) => n.attrs?.['data-harvest-row'] === '1');
    assert.equal(allRows.length, 15, 'DOM 最多渲染 15 条记录');
    assert.equal(allRows.length - foldRows.length, 5, '默认直显最新 5 条');
    assert.equal(foldRows.length, 10, '其余 10 条收进折叠栏');
    assert.equal(card.textContent.includes('被挤掉的最老菜'), false, '超出 15 条的最旧记录不应展示');

    // 四档品质色标全部可见（含「普通」）
    const pills = findAll(card, (n) => Boolean(n.attrs?.['data-harvest-quality']));
    const pillLabels = new Set(pills.map((p) => p.textContent));
    assert.deepEqual([...pillLabels].sort(), ['普通', '良品', '精品', '臻品'].sort());

    // 零裸英文枚举、零禁词、无双重转义且无 XSS 注入节点
    const txt = card.textContent;
    for (const bare of ['ranch_collect', 'ranch_harvest', 'exquisite', 'common', 'helper', 'neighbor']) {
      assert.equal(txt.includes(bare), false, `最近收成卡不得暴露裸英文代码：${bare}`);
    }
    assert.equal(/她|\b(she|her|hers)\b|芦花塘|🪙/.test(txt), false, '最近收成卡不得包含禁词');
    assert.ok(txt.includes('A & B "测试"'), '特殊字符不得被双重转义');
    assert.equal(txt.includes('&amp;') || txt.includes('&quot;'), false);
    assert.equal(findAll(card, (n) => n.tagName === 'IMG').length, 0, 'XSS 载荷不得被解析为 IMG 节点');

    // 打开右上角汇总 ? 抽屉验证包含「最近收成与品质」词条且全页恰 1 个触发器
    const triggers = findAll(fullRoot, (n) => Boolean(n.attrs?.['data-help-drawer-trigger']));
    assert.equal(triggers.length, 1);
    triggers[0].click();
    const modal = findOne(fullRoot, (n) => n.attrs?.['data-modal-viewer'] === '1');
    assert.equal(modal.hidden, false);
    assert.ok(modal.textContent.includes('最近收成与品质'), '农牧页汇总问号抽屉应包含「最近收成与品质」');
    assert.ok(panelSrc.includes('career_recent_harvests'));

    if (typeof stopFull === 'function') stopFull();
  } finally {
    globalThis.document = prevDoc;
    globalThis.window = prevWin;
    rmSync(dir, { recursive: true, force: true });
  }
});
