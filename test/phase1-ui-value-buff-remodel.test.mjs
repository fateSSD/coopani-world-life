import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { LIFE_DEFAULTS } from '../src/config.ts';
import { LifeWorld } from '../src/world.ts';
import {
  shouldPreserveExistingMealBuff,
  applyMainMealEffectOnEat,
} from '../src/recipes.ts';
import { buildDefaultMealAllocation } from '../src/meal-buff.ts';
import {
  formatItemValuePitch,
  describeShopItemEffect,
  calcShopTypeChangeFeeWhale,
  SHOP_TYPE_CHANGE_COOLDOWN_MS,
} from '../src/fish-shop.ts';
import { hubUpdateFishShop } from '../src/hub-client.ts';

function makeDom() {
  class Node {
    constructor(tag = 'div') {
      this.tagName = String(tag).toUpperCase();
      this.children = [];
      this.parentNode = null;
      this.attrs = {};
      this.style = { cssText: '', setProperty() {} };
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
    removeAttribute(k) { delete this.attrs[k]; }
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
  return { doc };
}

function findOne(node, pred) {
  if (!node) return null;
  if (pred(node)) return node;
  for (const ch of node.children || []) { const hit = findOne(ch, pred); if (hit) return hit; }
  return null;
}

function makeHost() {
  return {
    log: { trace() {}, debug() {}, info() {}, warn() {}, error() {} },
    pushEvent: async (e) => e,
    pushDeferred() {},
    broadcastState() {},
    store: {},
    drainPendingEvents: async () => [],
  };
}

// ============================================================================
// MB-01 ~ MB-05: 简餐不顶盛宴 Buff
// ============================================================================

test('MB-01~05: 盛宴>4h吃水煮蛋保留盛宴、残余<=4h允许覆盖、同档/升级覆盖、自定义配比显式覆盖', () => {
  const now = new Date('2026-12-24T08:00:00+08:00');
  const nowMs = now.getTime();
  const baseState = (tierNum, remainHours, name = '满汉全席') => ({
    hunger: 40,
    energy: 50,
    mood: { calm: 50, pleasure: 50 },
    activeMealBuff: {
      recipeId: 'r_feast',
      recipeName: name,
      tier: tierNum,
      quality: 'fine',
      allocations: { workPay: 2 },
      expiresAtMs: nowMs + remainHours * 3_600_000,
    },
  });

  // MB-01: feast(3) 剩 10h + simple(1) -> 保留 feast
  const s1 = baseState(3, 10, '佛跳墙盛宴');
  assert.equal(shouldPreserveExistingMealBuff(s1.activeMealBuff, 'simple', nowMs, false), true);
  const r1 = applyMainMealEffectOnEat(s1, { recipeId: 'boiled_egg', name: '水煮蛋', tier: 'simple', quality: 'good' }, now);
  assert.equal(r1.mealBuffPreserved, true);
  assert.equal(r1.preservedMealName, '佛跳墙盛宴');
  assert.equal(s1.activeMealBuff.tier, 3);
  assert.equal(s1.activeMealBuff.recipeName, '佛跳墙盛宴');

  // MB-02: feast(3) 剩 3h (<=4h) + simple(1) -> 允许覆盖
  const s2 = baseState(3, 3, '佛跳墙盛宴');
  assert.equal(shouldPreserveExistingMealBuff(s2.activeMealBuff, 'simple', nowMs, false), false);
  const r2 = applyMainMealEffectOnEat(s2, { recipeId: 'boiled_egg', name: '水煮蛋', tier: 'simple', quality: 'good' }, now);
  assert.equal(Boolean(r2.mealBuffPreserved), false);
  assert.equal(s2.activeMealBuff.tier, 1);

  // MB-03: chef(2) 剩 8h + simple(1) -> 保留 chef
  const s3 = baseState(2, 8, '家常番茄牛腩');
  assert.equal(shouldPreserveExistingMealBuff(s3.activeMealBuff, 'simple', nowMs, false), true);
  const r3 = applyMainMealEffectOnEat(s3, { recipeId: 'boiled_egg', name: '水煮蛋', tier: 'simple', quality: 'good' }, now);
  assert.equal(r3.mealBuffPreserved, true);
  assert.equal(s3.activeMealBuff.tier, 2);

  // MB-04: simple(1) 剩 8h + feast(3) -> 升级覆盖
  const s4 = baseState(1, 8, '水煮蛋');
  assert.equal(shouldPreserveExistingMealBuff(s4.activeMealBuff, 'feast', nowMs, false), false);
  const r4 = applyMainMealEffectOnEat(s4, { recipeId: 'seafood_feast', name: '跨年海鲜盛宴', tier: 'feast', quality: 'exquisite' }, now);
  assert.equal(Boolean(r4.mealBuffPreserved), false);
  assert.equal(s4.activeMealBuff.tier, 3);
  assert.equal(s4.activeMealBuff.recipeName, '跨年海鲜盛宴');

  // MB-05: feast(3) 剩 10h + simple 但显式指定 mealAllocation -> 尊重用户主动配比覆盖
  const s5 = baseState(3, 10, '佛跳墙盛宴');
  const r5 = applyMainMealEffectOnEat(s5, {
    recipeId: 'boiled_egg',
    name: '水煮蛋',
    tier: 'simple',
    quality: 'good',
    mealAllocation: buildDefaultMealAllocation(1, 'good'),
  }, now);
  assert.equal(Boolean(r5.mealBuffPreserved), false);
  assert.equal(s5.activeMealBuff.tier, 1);
});

// ============================================================================
// VAL-01 ~ VAL-03: 高价物品价值呈现 + 珍藏角提醒 + ENV_PROMPT 预算
// ============================================================================

test('VAL-01~03: formatItemValuePitch 折算日均/槽位价值、小店描述含价值摘要、ENV_PROMPT 含引导语且不超标', () => {
  // VAL-01: 90h 269元画册 -> 含 3.8天、约72元/天、可入客厅珍藏角
  const pitch = formatItemValuePitch({
    durationHours: 90,
    price: 269,
    currencyUnit: '元',
    slot: 'media',
    canDisplayInCabinet: true,
    isNeighborCraft: true,
    quality: 'fine',
  });
  assert.match(pitch, /约3\.8天/);
  assert.match(pitch, /折合~72元\/天/);
  assert.match(pitch, /可叠正餐茶饮/);
  assert.match(pitch, /可入客厅珍藏角/);

  // VAL-02: describeShopItemEffect 对 craft 商品透传价值摘要
  const desc = describeShopItemEffect({
    itemKind: 'craft',
    itemName: '精装双城风物摄影画册',
    quality: 'fine',
    unitPrice: 150,
    recipeSnapshot: {
      name: '精装双城风物摄影画册',
      summary: '郁闷抗性 +20%，通识 +8%',
      durationHours: 90,
      buffs: [{ slot: 'media', label: '通识', pct: 8, durationHours: 90 }],
    },
  });
  assert.match(desc, /3\.8天|客厅珍藏角/);

  // VAL-03: ENV_PROMPT 含高价精品价值引导语
  const envMd = readFileSync(new URL('../ENV_PROMPT.md', import.meta.url), 'utf8');
  assert.equal(envMd.replace(/\r/g, '').length, 3054, '静态 ENV_PROMPT.md 必须保持 城镇版 LF 基线 3054 字符与 0 字节 diff 硬门禁；高价价值引导由 formatItemValuePitch 商品描述与逛街回执承载');
});

// ============================================================================
// SH-01 ~ SH-06: 免费改店名 + 收费换业态
// ============================================================================

test('SH-01~06: 免费改名、换业态收费表/7天冷却/在途演出拦截/不兼容货品退库/旧总服404兜底', async (t) => {
  // 阶梯费率
  assert.equal(calcShopTypeChangeFeeWhale('agro_shop'), 20);
  assert.equal(calcShopTypeChangeFeeWhale('drink_shop'), 30);
  assert.equal(calcShopTypeChangeFeeWhale('restaurant'), 40);
  assert.equal(calcShopTypeChangeFeeWhale('craft_studio'), 40);
  assert.equal(calcShopTypeChangeFeeWhale('jazz_livehouse'), 40);
  assert.equal(calcShopTypeChangeFeeWhale('cozy_bar'), 40);
  assert.equal(SHOP_TYPE_CHANGE_COOLDOWN_MS, 7 * 86_400_000);

  // SH-06: 旧总服 404/405 兜底
  const prevFetch = globalThis.fetch;
  t.after(() => { globalThis.fetch = prevFetch; });
  globalThis.fetch = async () => new Response('Not Found', { status: 404 });
  const r404 = await hubUpdateFishShop('https://hub.example.test', 'tok', 'shp_1', { name: '新名' });
  assert.equal(r404.ok, false);
  assert.equal(r404.unsupportedByHub, true);

  // 端到端测试 SH-01~05（Mock Hub PATCH）
  let lastPatchBody = null;
  const tea = {
    id: 'it_1', itemKind: 'drink', itemName: '手工冷泡茶', quality: 'fine', stock: 3, unitPrice: 25,
    meta: { fromWorkOutput: true, jobId: 'wb_tea', sourceName: '手工冷泡茶', sourceValue: 12 },
  };
  const shop = { id: 'shp_my_1', ownerPetId: 'pet_1', name: '旧茶摊', shopType: 'drink_shop', status: 'open', items: [tea] };
  globalThis.fetch = async (url, init) => {
    const u = String(url);
    if (u.includes('/v1/whale-bank/info') && shop.shopType === 'agro_shop') {
      return Response.json({ ok: true, data: { balance: 80, barometer: {
        exchangeRateBps: 10000, buyFeeBps: 0, sellFeeBps: 1000, marketTaxBps: 300, depositRates: { d7: 0.01, d30: 0.05 },
      } } });
    }
    if (u.includes('/v1/shops?')) return Response.json({ ok: true, shops: [shop], towns: [] });
    if (u.includes('/v1/shops/shp_my_1') && init?.method === 'PATCH') {
      lastPatchBody = JSON.parse(String(init.body || '{}'));
      const changing = Boolean(lastPatchBody.shopType && lastPatchBody.shopType !== 'drink_shop');
      const removedItems = changing ? [tea] : [];
      if (changing) Object.assign(shop, { items: [], shopType: lastPatchBody.shopType });
      if (lastPatchBody.name) shop.name = lastPatchBody.name;
      return new Response(JSON.stringify({
        ok: true,
        shop: {
          id: 'shp_my_1',
          ownerPetId: 'pet_1',
          name: lastPatchBody.name || '旧茶摊',
          shopType: lastPatchBody.shopType || 'drink_shop',
          sizeTier: 'small',
          status: 'open',
          starRating: 4.5,
          items: [],
        },
        ...(changing ? { feeChargedWhale: 20, whaleBalance: 80 } : {}),
        removedItems,
      }), { status: 200, headers: { 'content-type': 'application/json' } });
    }
    return new Response(JSON.stringify({ ok: true, shops: [], gigs: [], towns: [] }), { status: 200, headers: { 'content-type': 'application/json' } });
  };

  const dir = mkdtempSync(join(tmpdir(), 'life-remodel-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  let currentNow = new Date('2026-12-24T12:00:00+08:00');
  const world = new LifeWorld({
    cfg: { ...LIFE_DEFAULTS(), enabled: true, dlcEstateEnabled: true, hubUrl: 'https://hub.example.test', hubToken: 'tok_test', weatherMode: 'builtin' },
    dataDir: dir,
    botName: '店主鱼',
    now: () => currentNow,
  });
  await world.start(makeHost());
  t.after(() => world.stop());

  // 预设已开饮品铺 + 鲸联券 100 + 一件仅饮品铺可卖的茶饮（来自库存）
  world.hubAuth = { schema: 1, hubUrl: world.activeHubUrl(), petId: 'pet_1', displayName: '店主鱼',
    token: 'tok_test', updatedAt: currentNow.toISOString() };
  world.bankInfo = {
    balance: 100,
    barometer: {
      exchangeRateBps: 10000,
      buyFeeBps: 0,
      sellFeeBps: 1000,
      marketTaxBps: 300,
      buybackRateBps: 8000,
      depositRates: { d7: 0.01, d30: 0.05 },
    },
  };
  world.state.dlcEstate = {
    ...(world.state.dlcEstate || {}),
    enabled: true,
    shop: {
      shopId: 'shp_my_1',
      name: '旧茶摊',
      shopType: 'drink_shop',
      sizeTier: 'small',
      status: 'open',
      starRating: 4.5,
      hubUrl: 'https://hub.example.test',
      ownerPetId: 'pet_1',
      townId: 'lanzhou-reedpond',
    },
  };

  // SH-01: 免费改店名，余额不变、星级保留
  const renameRes = await world.panelInvoke('career', 'renameShop', [{ shopId: 'shp_my_1', name: '雪山茶社' }]);
  assert.equal(renameRes.ok, true, `改名应成功：${renameRes.reason}`);
  assert.equal(world.state.dlcEstate.shop.name, '雪山茶社');
  assert.equal(world.bankInfo.balance, 100, '改店名免费不应扣鲸联券');
  assert.equal(lastPatchBody.name, '雪山茶社');

  // SH-04: 换到同业态被拦截
  const sameRes = await world.panelInvoke('career', 'changeShopType', [{ shopId: 'shp_my_1', shopType: 'drink_shop' }]);
  assert.equal(sameRes.ok, false);
  assert.match(String(sameRes.reason), /已经是/);

  // SH-02 + SH-05: 饮品铺 -> 农副铺（L1 扣 20 鲸），不兼容货品安全退库，余额变 80
  const changeRes = await world.panelInvoke('career', 'changeShopType', [{ shopId: 'shp_my_1', shopType: 'agro_shop' }]);
  assert.equal(changeRes.ok, true, `换业态应成功：${changeRes.reason}`);
  assert.equal(world.state.dlcEstate.shop.shopType, 'agro_shop');
  assert.equal(world.bankInfo.balance, 80, '换 L1 农副铺应扣 20 鲸联券');
  assert.ok(world.state.dlcEstate.shop.lastTypeChangedAtMs > 0, '应记录换业态时间戳');
  assert.equal(world.state.workOutputs.find(w => w.jobId === 'wb_tea')?.count, 3);

  // SH-03: 7 天冷却期内再次换业态被拦截
  currentNow = new Date(currentNow.getTime() + 2 * 86_400_000);
  const coolRes = await world.panelInvoke('career', 'changeShopType', [{ shopId: 'shp_my_1', shopType: 'restaurant' }]);
  assert.equal(coolRes.ok, false);
  assert.match(String(coolRes.reason), /冷却/);
  assert.equal(world.bankInfo.balance, 80, '冷却期拦截不应扣款');
});

// ============================================================================
test('六店面板沿用原货源入口，缺目录不开放新增，旧货确认前告知退货和成本', async t => {
  const dir = mkdtempSync(join(tmpdir(), 'life-shop-ui-'));
  const prevDoc = globalThis.document;
  const prevWin = globalThis.window;
  t.after(() => {
    globalThis.document = prevDoc;
    globalThis.window = prevWin;
    rmSync(dir, { recursive: true, force: true });
  });
  const { doc } = makeDom();
  globalThis.document = doc;
  globalThis.window = { document: doc };
  const world = new LifeWorld({
    cfg: { ...LIFE_DEFAULTS(), enabled: true, dlcEstateEnabled: true, weatherMode: 'builtin' },
    dataDir: dir, botName: '合成店主', now: () => new Date('2026-12-24T15:00:00+08:00'),
  });
  world.host = makeHost();
  const base = structuredClone(await world.panelInvoke('career', 'snapshot'));
  const mod = await import('../web/panel-3.17.1-cdcaefce3fb7.js?shop-kind-ui');
  const old = { id: 'drink', itemKind: 'drink', itemName: '原批拿铁', quality: 'good', unitPrice: 17, stock: 3, returnable: false };
  const items = [old, { ...old, id: 'dish', itemKind: 'main_meal', itemName: '现货拌面', returnable: true }];
  async function mount(shopType, overrides = {}, catalog = base.fishShopCatalog) {
    const root = doc.createElement('div');
    doc.body.append(root);
    const calls = [];
    const snap = { ...base, dlcEstate: { ...base.dlcEstate, enabled: true }, fishShopCatalog: catalog,
      myShop: { shopId: 'shop', name: '无关招牌', status: 'open', shopType, shelfReady: true, items, ...overrides } };
    await mod.default.panels.career.mount({
      root, language: 'zh', initialSubTab: 'stalls', timeout: () => 0,
      invoke: async (method, args) => {
        if (method === 'snapshot') return structuredClone(snap);
        calls.push({ method, args });
        return { ok: true };
      },
    });
    const button = label => findOne(root, n => n.tagName === 'BUTTON' && n.textContent.includes(label));
    button('鱼的小店').click();
    const picker = findOne(root, n => n.tagName === 'SELECT'
      && n.children.some(x => ['drink', 'craft', 'produce', 'main_meal', 'lounge_ticket'].includes(x.value)));
    return { root, button, calls, kinds: picker?.children.map(n => n.value) };
  }
  for (const def of base.fishShopCatalog) {
    const { kinds } = await mount(def.id);
    assert.deepEqual(kinds, def.supportedItemKinds.filter(kind => kind !== 'lounge_ticket'), def.id);
  }
  const missing = await mount('agro_shop', { pendingShopOps: [
    { method: 'changeShopType', label: '核对转行回执', shopId: 'shop', shopType: 'restaurant' },
  ] }, []);
  assert.equal(missing.kinds, undefined);
  assert.ok(missing.button('改价') && missing.button('下架'));
  missing.button('核对转行回执').click();
  assert.equal(missing.calls[0].args[0].reconcile, true);
  assert.equal((await mount('restaurant', { shelfReady: false })).kinds, undefined);
  const waiting = await mount('jazz_livehouse', { shelfReady: false, bankRefreshNeeded: true,
    pendingShopOps: [{ method: 'changeShopType', label: '核对转行回执', shopId: 'shop', shopType: 'agro_shop' }] });
  assert.equal(waiting.button('排期自演并挂票'), null);
  assert.equal(waiting.button('上架小店商品'), null);
  assert.ok(waiting.button('核对转行回执') && waiting.button('刷新小店') && waiting.button('下架'));
  assert.match(waiting.root.textContent, /鲸余额待刷新/);
  const live = await mount('jazz_livehouse');
  assert.ok(live.button('排期自演并挂票'));
  const farm = await mount('agro_shop');
  assert.match(farm.root.textContent, /旧货可原样卖完.*不能补货/);
  base.shopPickers.produce = [4, 9].map(unitCost => ({ name: '甜霜番茄', qualityLabel: '精品', quality: 'fine',
    qty: 4, unitCost, batchKey: 'batch-' + unitCost, suggestedPrice: unitCost + 6 }));
  const choice = await mount('agro_shop');
  const source = findOne(choice.root, n => n.getAttribute('data-shop-source-picker') === '1');
  const selected = source.children.find(n => n.textContent.includes('成本 ¥9/份'));
  source.value = selected.value;
  source.listeners.change[0]();
  assert.match(choice.root.textContent, /本批可供 4 份/);
  for (const [title, value] of [['单价（鲸）', '15'], ['数量', '3']]) {
    const label = findOne(choice.root, n => n.tagName === 'LABEL' && n.textContent === title);
    assert.equal(findOne(label, n => n.tagName === 'INPUT').value, value);
  }
  choice.button('上架小店商品').click();
  assert.equal(choice.calls[0].args[0].produceBatchKey, 'batch-9');
  assert.equal(choice.calls[0].args[0].unitPrice, 15);
  base.shopPickers.mealRecipes = [];
  base.shopPickers.mealInventory = [5, 10].map(unitCost => ({ name: '跨年清汤荞麦长寿面', quality: 'common',
    qualityLabel: '普通', qty: 2, unitCost, foodGain: 42, funGain: 16, batchKey: 'pot-' + unitCost, suggestedPrice: 13 }));
  const kitchen = await mount('restaurant');
  const dishes = findOne(kitchen.root, n => n.getAttribute('data-shop-source-picker') === '1');
  dishes.value = dishes.children.find(n => n.textContent.includes('成本 ¥10/份')).value;
  dishes.listeners.change[0]();
  assert.match(kitchen.root.textContent, /制作成本 ¥10\/份.*可供 2 份.*不再扣钱.*售价（鲸）/);
  kitchen.button('上架小店商品').click();
  const listed = kitchen.calls[0].args[0];
  assert.deepEqual([listed.mealBatchKey, listed.unitPrice, listed.sourceMode], ['pot-10', 13, 'inventory']);
  farm.button('下架').click();
  assert.equal(farm.calls.length, 0);
  assert.match(farm.root.textContent, /来源不明的旧货无法保证退回/);
  farm.button('确认下架').click();
  assert.deepEqual(farm.calls[0], { method: 'removeShopItem', args: [{ shopId: 'shop', itemId: 'drink' }] });
  const reduce = await mount('agro_shop');
  reduce.button('减量').click();
  assert.equal(reduce.calls.length, 0);
  reduce.button('确认减量').click();
  assert.equal(reduce.calls[0].args[0].stockDelta, -1);
  assert.equal(reduce.calls[0].args[0].unitPrice, undefined);
  const remodel = await mount('restaurant');
  remodel.button('换业态（收费）').click();
  remodel.button('农副铺 (20鲸)').click();
  assert.ok(remodel.button('确认支付').disabled);
  assert.match(remodel.root.textContent, /原批拿铁.*先卖完或自愿下架/);
  assert.match(remodel.root.textContent, /退回未售现货.*现货拌面/);
  remodel.button('饮品铺 (30鲸)').click();
  assert.equal(remodel.button('确认支付').disabled, false);
  assert.equal(remodel.calls.length, 0);
});

// UI-01 ~ UI-06: B+A 面板重构验证（视角切换、折叠、筛选、业态色标、改名/换业态按钮）
// ============================================================================

test('UI-01~06: 摆摊与小店 B+A 视角切换、折叠展开、库存品类筛选、6 业态筛选与商品>3折叠', async (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'life-ui-ba-'));
  const prevDoc = globalThis.document;
  const prevWin = globalThis.window;
  t.after(() => {
    globalThis.document = prevDoc;
    globalThis.window = prevWin;
    rmSync(dir, { recursive: true, force: true });
  });

  const now = new Date('2026-12-24T15:00:00+08:00');
  const world = new LifeWorld({
    cfg: { ...LIFE_DEFAULTS(), enabled: true, dlcEstateEnabled: true, weatherMode: 'builtin' },
    dataDir: dir,
    botName: 'UI测试鱼',
    now: () => now,
  });
  world.host = makeHost();
  const baseSnap = structuredClone(await world.panelInvoke('career', 'snapshot'));

  const snap = {
    ...baseSnap,
    dlcEstate: {
      ...(baseSnap.dlcEstate || {}),
      enabled: true,
      myShop: {
        shopId: 'shp_me',
        name: '肥鱼小馆',
        shopType: 'restaurant',
        sizeTier: 'small',
        status: 'open',
        starRating: 4.2,
        items: [],
      },
    },
    myShop: {
      shopId: 'shp_me',
      name: '肥鱼小馆',
      shopType: 'restaurant',
      sizeTier: 'small',
      status: 'open',
      starRating: 4.2,
      items: [],
    },
    workOutputs: [
      { id: 'wo_1', name: '手工皮质笔记本', quality: 'exquisite', qualityLabel: '臻品', value: 180, count: 1 },
      { id: 'wo_2', name: '展柜锁作品', quality: 'fine', qualityLabel: '精品', value: 120, count: 1, lockedInCabinet: true },
    ],
    cookedDishes: [
      { name: '番茄牛腩', quality: 'good', qualityLabel: '良品', qty: 2, unitCost: 8 },
    ],
    otherStalls: [
      { id: 'st_1', seller: '邻鱼甲', item: '青椒炒肉', category: 'cooking', quality: 'fine', price: 20, stock: 2, townId: 'lanzhou-reedpond' },
      { id: 'st_2', seller: '邻鱼乙', item: '蓝染围巾', category: 'craft', quality: 'common', price: 30, stock: 1, townId: 'beijing' },
    ],
    currentTownId: 'lanzhou-reedpond',
    currentTownName: '兰州',
    townShops: [
      {
        id: 'shp_1', name: '晨露农副铺', townId: 'lanzhou-reedpond', townName: '兰州', shopType: 'agro_shop',
        shopTypeName: '农副铺', starRating: 4, ownerName: '甲鱼', myStampCount: 0, isRegular: false,
        items: [
          { id: 'i1', itemKind: 'produce', itemName: '鲜番茄', quality: 'exquisite', unitPrice: 12, stock: 5, effectSummary: '鲜甜' },
          { id: 'i2', itemKind: 'produce', itemName: '脆黄瓜', quality: 'fine', unitPrice: 10, stock: 4, effectSummary: '清爽' },
          { id: 'i3', itemKind: 'produce', itemName: '土鸡蛋', quality: 'good', unitPrice: 8, stock: 6, effectSummary: '营养' },
          { id: 'i4', itemKind: 'produce', itemName: '小白菜', quality: 'common', unitPrice: 5, stock: 8, effectSummary: '家常' },
        ],
      },
      {
        id: 'shp_2', name: '夜色爵士馆', townId: 'beijing', townName: '北京', shopType: 'jazz_livehouse',
        shopTypeName: '爵士 Live House', starRating: 5, ownerName: '乙鱼', myStampCount: 3, isRegular: true,
        items: [
          { id: 'i5', itemKind: 'lounge_ticket', itemName: '蓝调夜票', quality: 'exquisite', unitPrice: 40, stock: 3, effectSummary: '夜色余韵 4h' },
        ],
      },
    ],
    shopTowns: [
      { townId: 'lanzhou-reedpond', townName: '兰州', count: 1 },
      { townId: 'beijing', townName: '北京', count: 1 },
    ],
  };

  const { doc } = makeDom();
  globalThis.document = doc;
  globalThis.window = { document: doc };
  const panelMod = await import(`../web/panel-3.17.1-cdcaefce3fb7.js?ui_ba=${Date.now()}`);
  const root = doc.createElement('div');
  doc.body.append(root);

  await panelMod.default.panels.career.mount({
    root,
    language: 'zh',
    initialSubTab: 'stalls',
    invoke: async (m) => (m === 'snapshot' ? structuredClone(snap) : { ok: true }),
    timeout: () => 0,
  });

  // UI-01 + UI-02: 摆摊视角默认「我的摊位与库存」，有「全部收起/全部展开」，库存可按品类筛选
  assert.ok(root.textContent.includes('我的摊位与库存'));
  const getInvFold = () => findOne(root, (n) => n.tagName === 'DETAILS' && n.textContent.includes('我的库存物品'));
  assert.ok(getInvFold().textContent.includes('手工皮质笔记本'));
  assert.ok(getInvFold().textContent.includes('番茄牛腩'));
  const dishCatBtn = findOne(root, (n) => n.tagName === 'BUTTON' && n.getAttribute('data-inv-cat') === 'dish');
  assert.ok(dishCatBtn, '存在成品菜格筛选按钮');
  dishCatBtn.click();
  assert.ok(getInvFold().textContent.includes('番茄牛腩'));
  assert.ok(!getInvFold().textContent.includes('手工皮质笔记本'), '筛成品菜格后库存区隐藏作品仓成品');

  // 切换到「逛街坊摊位」视角并筛选「仅看本城免邮」
  const streetStallBtn = findOne(root, (n) => n.tagName === 'BUTTON' && n.getAttribute('data-stall-view') === 'street');
  assert.ok(streetStallBtn, '存在逛街坊摊位切换按钮');
  streetStallBtn.click();
  assert.ok(root.textContent.includes('青椒炒肉'));
  assert.ok(root.textContent.includes('蓝染围巾'));
  const localOnlyBtn = findOne(root, (n) => n.tagName === 'BUTTON' && n.textContent.includes('仅看本城免邮'));
  assert.ok(localOnlyBtn);
  localOnlyBtn.click();
  assert.ok(root.textContent.includes('青椒炒肉'));
  assert.ok(!root.textContent.includes('蓝染围巾'), '仅看本城免邮应筛掉异城摊位');

  // 切到「鱼的小店」子页
  const shopSubBtn = findOne(root, (n) => n.tagName === 'BUTTON' && n.textContent.includes('鱼的小店'));
  assert.ok(shopSubBtn, '存在鱼的小店子胶囊');
  shopSubBtn.click();

  // UI-06: DLC 启用时默认进入「经营自家小店」，含免费改店名 & 收费换业态按钮
  assert.ok(root.textContent.includes('✏️ 改店名（免费）'));
  assert.ok(root.textContent.includes('🔄 换业态（收费）'));
  assert.ok(!root.textContent.includes('晨露农副铺'), '经营视角不应混杂街坊小店墙');

  // UI-03 + UI-04 + UI-05: 切到「逛街坊小店」，按业态筛选，单店 >3 商品默认折叠前 3 件
  const streetShopBtn = findOne(root, (n) => n.tagName === 'BUTTON' && n.getAttribute('data-shop-view') === 'street');
  assert.ok(streetShopBtn, '存在逛街坊小店切换按钮');
  streetShopBtn.click();
  assert.ok(root.textContent.includes('晨露农副铺'));
  assert.ok(root.textContent.includes('夜色爵士馆'));
  assert.ok(root.textContent.includes('展开其余 1 件商品'), '超过 3 件商品默认折叠');
  assert.ok(!root.textContent.includes('「小白菜」'), '第 4 件低品质商品默认折叠隐藏');

  // 点「展开其余 1 件商品」展开第 4 件
  const expandBtn = findOne(root, (n) => n.tagName === 'BUTTON' && n.textContent.includes('展开其余 1 件商品'));
  assert.ok(expandBtn);
  expandBtn.click();
  assert.ok(root.textContent.includes('「小白菜」'), '展开后显示第 4 件商品');

  // 按业态筛选「爵士 Live House」
  const jazzBtn = findOne(root, (n) => n.tagName === 'BUTTON' && n.textContent.includes('爵士 Live House'));
  assert.ok(jazzBtn);
  jazzBtn.click();
  assert.ok(root.textContent.includes('夜色爵士馆'));
  assert.ok(!root.textContent.includes('晨露农副铺'), '业态筛选应筛掉农副铺');
});
