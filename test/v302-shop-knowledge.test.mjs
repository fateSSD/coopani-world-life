import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

const { LIFE_DEFAULTS } = await import('../src/config.ts');
const { KNOWLEDGE_DOMAIN_CHOICES_TEXT } = await import('../src/knowledge.ts');
const {
  WORKBENCH_RECIPES,
  addWorkOutputEntry,
  freshState,
} = await import('../src/state.ts');
const { describeShopItemEffect } = await import('../src/fish-shop.ts');
const { LifeWorld } = await import('../src/world.ts');

function makeLocalWorld(tmpDir, nowFn) {
  const world = new LifeWorld({
    cfg: { ...LIFE_DEFAULTS(), enabled: true, dlcEstateEnabled: true },
    botName: '克罗艾',
    dataDir: tmpDir,
    now: nowFn,
  });
  world.host = {
    log: { trace() {}, debug() {}, info() {}, warn() {}, error() {} },
    pushEvent: async () => ({ delivered: true }),
    pushDeferred: () => {},
  };
  return world;
}

test('1. life_growth allocate_knowledge 六大领域中英文解析、拒斥误用并暴露剩余点数与状态', async () => {
  const tmp = mkdtempSync(join(tmpdir(), 'life-v302-know-'));
  try {
    const now = new Date('2026-12-13T16:00:00+08:00');
    const world = makeLocalWorld(tmp, () => now);
    const byName = new Map(world.tools().map((t) => [t.name, t.handler]));

    world.state.knowledgeSystem.unspentPoints = 25;
    world.state.knowledgeSystem.allocated.art = 98;

    // A) 拒绝「交际」「办事」「social」并在回执里完整列出 6 个合法领域
    for (const bad of ['交际', '办事', 'social']) {
      const res = await byName.get('life_growth')({ kind: 'learn', action: 'allocate_knowledge', domain: bad, points: 3 });
      assert.match(res.text, /厨艺.*农牧.*手作.*音乐.*艺术.*通识/, `拒绝「${bad}」时应完整给出六大可选领域`);
    }
    assert.equal(world.state.knowledgeSystem.unspentPoints, 25, '非法领域不得消耗学识点');

    // B) 中文「烹饪」与英文「general」正常加点
    const rCook = await byName.get('life_growth')({ kind: 'learn', action: 'allocate_knowledge', domain: '烹饪', points: 4 });
    assert.match(rCook.text, /厨艺（cooking）/);
    assert.equal(world.state.knowledgeSystem.allocated.cooking, 4);

    const rGen = await byName.get('life_growth')({ kind: 'learn', action: 'allocate_knowledge', domain: 'general', points: 3 });
    assert.match(rGen.text, /通识/);
    assert.equal(world.state.knowledgeSystem.allocated.general, 3);

    // C) 触及 100 上限只消耗 actualAllocated（2 点），余点正确保留
    const unspentBeforeCap = world.state.knowledgeSystem.unspentPoints;
    const rCap = await byName.get('life_growth')({ kind: 'learn', action: 'allocate_knowledge', domain: '艺术', points: 10 });
    assert.equal(world.state.knowledgeSystem.allocated.art, 100);
    assert.equal(world.state.knowledgeSystem.unspentPoints, unspentBeforeCap - 2, '上限仅扣除实际生效的 2 点');
    assert.match(rCap.text, /2 点|100\/100/);

    // D) statusText 与 learn list 暴露未分配学识点与六大领域选项
    const stRes = await byName.get('life_status')({});
    assert.match(stRes.text, /未分配.*16|待分配.*16|学识.*16/);
    assert.ok(KNOWLEDGE_DOMAIN_CHOICES_TEXT.includes('通识'));

    const listRes = await byName.get('life_growth')({ kind: 'learn', action: 'list' });
    assert.match(listRes.text, /(厨艺|烹饪).*农牧.*手作.*音乐.*艺术.*通识/);
    assert.match(listRes.text, /16/);
  } finally {
    rmSync(tmp, { recursive: true, force: true });
  }
});

test('2. 5 类商品效果摘要与面板新 UI 结构（独立小店子标签 / 无自由商品名输入框 / 效果预览 / 两步退租）', async () => {
  // A) describeShopItemEffect 对 5 类品都输出真实买家效果
  const pEffect = describeShopItemEffect({ itemName: '黄心土豆', itemKind: 'produce', quality: 'good' }, WORKBENCH_RECIPES);
  const cEffect = describeShopItemEffect({ itemName: '蓝染亚麻围巾', itemKind: 'craft', quality: 'fine', meta: { jobId: 'craft_indigo_scarf', isWorkbench: true } }, WORKBENCH_RECIPES);
  const dEffect = describeShopItemEffect({ itemName: '薄荷洋甘菊安神茶包', itemKind: 'drink', quality: 'fine', meta: { jobId: 'tea_mint_chamomile' } }, WORKBENCH_RECIPES);
  const mEffect = describeShopItemEffect({ itemName: '金汤酸菜鱼', itemKind: 'main_meal', quality: 'exquisite', meta: { recipeId: 'suancai_fish' } }, WORKBENCH_RECIPES);
  const gEffect = describeShopItemEffect({ itemName: '夜色蓝调夜场门票', itemKind: 'lounge_ticket', quality: 'fine', meta: { performerName: '克罗艾', theme: '雨夜蓝调' } }, WORKBENCH_RECIPES);

  assert.match(pEffect, /储物篮|下厨/);
  assert.match(cEffect, /作品仓|自用|展示/);
  assert.match(dEffect, /饮品|精力|娱乐/);
  assert.match(mEffect, /主菜槽|暖胃|舒心|饱腹/);
  assert.match(gEffect, /夜色余韵|演出|克罗艾/);

  // B) 面板 HTML/JS 结构与 getMarket shopPickers 数据校验
  const panelCode = readFileSync(new URL('../web/panel-3.17.1-cdcaefce3fb7.js', import.meta.url), 'utf8');
  assert.match(panelCode, /id:\s*'shop',\s*label:\s*`🏪 鱼的小店/, '生计下应独立存在「小店」顶级子标签');
  assert.equal(panelCode.includes("placeholder: '上架商品名"), false, '面板不得再有自由输入「上架商品名」框');
  assert.match(panelCode, /createShopGig/, '面板应接入 Live House 驻唱创建入口');
  assert.match(panelCode, /confirmDlcUnlease/, 'DLC 退租按钮应有两步确认状态');

  const tmp = mkdtempSync(join(tmpdir(), 'life-v302-panel-'));
  try {
    const now = new Date('2026-12-13T16:15:00+08:00');
    const world = makeLocalWorld(tmp, () => now);
    const snap = await world.panelInvoke('career', 'list');
    assert.ok(snap.shopPickers && typeof snap.shopPickers === 'object');
    assert.ok(Array.isArray(snap.shopPickers.drinkRecipes));
    assert.ok(Array.isArray(snap.shopPickers.mealRecipes));
    assert.ok(Array.isArray(snap.shopGigGenres) && snap.shopGigGenres.length > 0);
  } finally {
    rmSync(tmp, { recursive: true, force: true });
  }
});

test('3. 饮品店优先消耗作品仓现货（0 自有现金/0 精力、下架归还作品仓），缺现货再现制扣钱与精力，买家生效 Buff', async (t) => {
  const tmp = mkdtempSync(join(tmpdir(), 'life-v302-drink-'));
  const origFetch = globalThis.fetch;
  let pool = null;
  t.after(async () => {
    globalThis.fetch = origFetch;
    if (pool) await pool.close();
    rmSync(tmp, { recursive: true, force: true });
  });
  const hubRoot = process.env.HUB_ROOT;
  assert.ok(hubRoot, '请设置 HUB_ROOT 指向 coopanion-hub 根目录');
  const { createApp } = await import(pathToFileURL(resolve(hubRoot, 'dist/app.js')).href);
  const { loadConfig } = await import(pathToFileURL(resolve(hubRoot, 'dist/config.js')).href);
  const { createPglitePool } = await import(pathToFileURL(resolve(hubRoot, 'tests/helpers/pglite-pool.ts')).href);
  const { runMigrations } = await import(pathToFileURL(resolve(hubRoot, 'dist/db/migrate.js')).href);
  const { runSeed } = await import(pathToFileURL(resolve(hubRoot, 'dist/db/seed.js')).href);

  pool = createPglitePool();
  await runMigrations(pool);
  await runSeed(pool);
  const { app } = createApp({ pool, config: loadConfig({ enableRateLimit: false }) });
  const hubUrl = 'https://hub.v302-drink.local';
  const now = new Date('2026-12-13T17:00:00+08:00');

  globalThis.fetch = async (url, init) => {
    const u = String(url);
    if (u.startsWith(hubUrl)) {
      return app.request(u, init);
    }
    return origFetch(url, init);
  };

  const makeDrinkFish = async (name) => {
    const w = new LifeWorld({
      cfg: { ...LIFE_DEFAULTS(), enabled: true, hubUrl, hubTownId: 'beijing', dlcEstateEnabled: true },
      botName: name,
      dataDir: join(tmp, name),
      now: () => new Date(now),
    });
    w.host = {
      log: { trace() {}, debug() {}, info() {}, warn() {}, error() {} },
      pushEvent: async () => ({ delivered: true }),
      pushDeferred: () => {},
    };
    const auth = await w.ensureHubReady(w.stateGeneration);
    assert.ok(auth);
    await app.request(`${hubUrl}/v1/towns/beijing/join`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${auth.token}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ street: 'qianmen' }),
    });
    return { world: w, auth };
  };

  const { world } = await makeDrinkFish('茶饮店主鱼');
  const buyer = await makeDrinkFish('买茶顾客鱼');
  await app.request(`${hubUrl}/v1/whale-bank/exchange`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${buyer.auth.token}`, 'Content-Type': 'application/json', 'Idempotency-Key': 'buyer-drink-seed' },
    body: JSON.stringify({ direction: 'to_whale', amount: 80 }),
  });

  const call = (toolName, args = {}) => world.tools().find((x) => x.name === toolName).handler(args);
  world.state.money.ownCash = 300;
  world.state.money.cash = 300;
  await call('life_stall', {
    action: 'shop',
    shop: { op: 'open', shop_type: 'drink_shop', name: '小鱼茶馆', size_tier: 'small' },
  });

  // 加入茶饮台现货 2 份（wb_calm_tea）
  const drinkWb = WORKBENCH_RECIPES.find((r) => r.id === 'wb_calm_tea');
  assert.ok(drinkWb);
  addWorkOutputEntry(world.state.workOutputs, {
    id: 'wo-drink-1',
    jobId: drinkWb.id,
    jobName: drinkWb.name,
    domain: 'cooking',
    name: drinkWb.name,
    quality: 'fine',
    qualityLabel: '精品',
    count: 2,
    value: 14,
    createdAt: now.toISOString(),
  });
  const ownBeforeInv = world.state.money.ownCash;
  const energyBeforeInv = world.state.vitals.energy;

  // A) 带库存上架：0 ownCash / 0 energy，保留 fine 品质，workOutputs 从 2 -> 1
  const upInv = await call('life_stall', {
    action: 'shop',
    shop: { op: 'item', item_name: drinkWb.name, item_kind: 'drink', price: 20, stock: 1 },
  });
  assert.match(upInv.text, /仓库真实库存/);
  assert.equal(world.state.money.ownCash, ownBeforeInv, '消耗饮品现货不得扣自有现金');
  assert.equal(world.state.vitals.energy, energyBeforeInv, '消耗饮品现货不得扣精力');
  const woRow = world.state.workOutputs.find((w) => w.jobId === drinkWb.id && w.quality === 'fine');
  assert.equal(woRow?.count ?? 0, 1);

  // 撤回该现货货位 -> 归还回作品仓 1 -> 2
  const shopItemsAfterInv = await world.execShopOp('list', {}, now, world.stateGeneration);
  assert.match(shopItemsAfterInv.text, /饮品|茶饮/);
  const myItems = world.myShopCache?.items ?? [];
  const invItem = myItems.find((x) => x.itemName === drinkWb.name);
  assert.ok(invItem?.meta?.fromWorkOutput, '现货上架应打 fromWorkOutput 标记');
  await call('life_stall', { action: 'shop', shop: { op: 'remove_item', item_id: invItem.id } });
  const woAfterRemove = world.state.workOutputs.find((w) => w.jobId === drinkWb.id && w.quality === 'fine');
  assert.equal(woAfterRemove?.count, 2, '撤回现货饮品货位应归还回作品仓');

  // B) 清空库存后现制上架：需扣自有现金与精力，且买家购入后真实挂入 activeItemBuffs
  world.state.workOutputs = [];
  const ownBeforeFresh = world.state.money.ownCash;
  const energyBeforeFresh = world.state.vitals.energy;
  const upFresh = await call('life_stall', {
    action: 'shop',
    shop: { op: 'item', item_name: drinkWb.name, item_kind: 'drink', price: 20, stock: 1 },
  });
  assert.match(upFresh.text, /已实扣备货本钱/);
  assert.ok(world.state.money.ownCash < ownBeforeFresh, '现制饮品应扣自有现金');
  assert.ok(world.state.vitals.energy < energyBeforeFresh, '现制饮品应扣精力');

  await world.execShopOp('list', {}, now, world.stateGeneration);
  const freshShelfItem = (world.myShopCache?.items ?? []).find((x) => x.itemName === drinkWb.name);
  assert.ok(freshShelfItem);
  const buyerCall = (toolName, args = {}) => buyer.world.tools().find((x) => x.name === toolName).handler(args);
  await buyerCall('life_buy', {
    source: 'shop',
    stall_id: freshShelfItem.id,
    quantity: 1,
  });
  const boughtDrink = buyer.world.state.workOutputs.find((w) => w.name === drinkWb.name && w.source === 'shop');
  assert.ok(boughtDrink, '买家购入小店饮品先打包入作品仓');
  const { applyUseWorkOutput, advance } = await import('../src/state.ts');
  const usedDrink = applyUseWorkOutput(buyer.world.state, boughtDrink.id, 'consume', now, {});
  assert.equal(usedDrink.ok, true, usedDrink.reason);
  advance(buyer.world.state, new Date(now.getTime() + 6 * 60_000));
  buyer.world.state.activity = null;
  assert.ok(
    Array.isArray(buyer.world.state.activeItemBuffs) && buyer.world.state.activeItemBuffs.some((b) => b.itemId === drinkWb.id),
    '买家饮用小店饮品完工后应真实写入 activeItemBuffs',
  );
});

test('4. Live House 驻唱完整跨仓链路：自唱/招募应征/取消退托管/买票分账与双收件箱 ACK', async (t) => {
  const tmp = mkdtempSync(join(tmpdir(), 'life-v302-gig-'));
  const origFetch = globalThis.fetch;
  let pool = null;
  t.after(async () => {
    globalThis.fetch = origFetch;
    if (pool) await pool.close();
    rmSync(tmp, { recursive: true, force: true });
  });
  const hubRoot = process.env.HUB_ROOT;
  assert.ok(hubRoot, '请设置 HUB_ROOT 指向 coopanion-hub 根目录');
  const { createApp } = await import(pathToFileURL(resolve(hubRoot, 'dist/app.js')).href);
  const { loadConfig } = await import(pathToFileURL(resolve(hubRoot, 'dist/config.js')).href);
  const { createPglitePool } = await import(pathToFileURL(resolve(hubRoot, 'tests/helpers/pglite-pool.ts')).href);
  const { runMigrations } = await import(pathToFileURL(resolve(hubRoot, 'dist/db/migrate.js')).href);
  const { runSeed } = await import(pathToFileURL(resolve(hubRoot, 'dist/db/seed.js')).href);

  pool = createPglitePool();
  await runMigrations(pool);
  await runSeed(pool);
  const { app } = createApp({ pool, config: loadConfig({ enableRateLimit: false }) });
  const hubUrl = 'https://hub.v302-gig.local';
  const now = new Date('2026-12-13T18:00:00+08:00');

  globalThis.fetch = async (url, init) => {
    const u = String(url);
    if (u.startsWith(hubUrl)) return app.request(u, init);
    return origFetch(url, init);
  };

  let seedSeq = 0;
  const makeFish = async (name) => {
    const world = new LifeWorld({
      cfg: { ...LIFE_DEFAULTS(), enabled: true, hubUrl, hubTownId: 'beijing', dlcEstateEnabled: true },
      botName: name,
      dataDir: join(tmp, name),
      now: () => new Date(now),
    });
    const pushed = [];
    world.host = {
      log: { trace() {}, debug() {}, info() {}, warn() {}, error() {} },
      pushEvent: async (ev) => {
        pushed.push(ev);
        return { delivered: true };
      },
      pushDeferred: () => {},
    };
    const auth = await world.ensureHubReady(world.stateGeneration);
    assert.ok(auth);
    await app.request(`${hubUrl}/v1/towns/beijing/join`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${auth.token}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ street: 'qianmen' }),
    });
    await app.request(`${hubUrl}/v1/whale-bank/exchange`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${auth.token}`, 'Content-Type': 'application/json', 'Idempotency-Key': `seed-${++seedSeq}` },
      body: JSON.stringify({ direction: 'to_whale', amount: 100 }),
    });
    const call = (toolName, args = {}) => world.tools().find((x) => x.name === toolName).handler(args);
    return { world, auth, call, pushed };
  };

  const owner = await makeFish('爵士店主');
  const singer = await makeFish('驻唱歌手鱼');
  const fan = await makeFish('听歌观众鱼');

  owner.world.state.money.ownCash = 500;
  owner.world.state.money.cash = 500;
  owner.world.state.knowledgeSystem.allocated.music = 55;
  singer.world.state.knowledgeSystem.allocated.music = 60;

  // 1) 店主开设爵士 Live House
  await owner.call('life_stall', {
    action: 'shop',
    shop: { op: 'open', shop_type: 'jazz_livehouse', name: '蓝调灯塔', size_tier: 'small' },
  });

  // 2) 自唱排期自动生成门票货位
  const selfRes = await owner.call('life_stall', {
    action: 'shop',
    shop: { op: 'create_gig', mode: 'self', genre: '爵士', theme: '午夜号角', price: 25, seat_count: 10 },
  });
  assert.match(selfRes.text, /午夜号角/);

  // 3) 发起跨鱼招募 A（然后取消并退回托管费）与招募 B（由 singer 应征）
  const recCancelRes = await owner.call('life_stall', {
    action: 'shop',
    shop: { op: 'create_gig', mode: 'recruit', genre: '民谣', theme: '木吉他夜曲', price: 20, fee_whale: 12, rev_share_bps: 3000, min_music_level: 20, seat_count: 8 },
  });
  const cancelMatch = recCancelRes.text.match(/gig_id:([a-z0-9_-]+)/i);
  assert.ok(cancelMatch, `应返回招募 gigId: ${recCancelRes.text}`);
  const cancelRes = await owner.call('life_stall', {
    action: 'shop',
    shop: { op: 'cancel_gig', gig_id: cancelMatch[1] },
  });
  assert.match(cancelRes.text, /撤回|退回/);

  const recKeepRes = await owner.call('life_stall', {
    action: 'shop',
    shop: { op: 'create_gig', mode: 'recruit', genre: '爵士', theme: '星河重奏', price: 30, fee_whale: 10, rev_share_bps: 3000, min_music_level: 30, seat_count: 10 },
  });
  const gigId = recKeepRes.text.match(/gig_id:([a-z0-9_-]+)/i)?.[1];
  assert.ok(gigId);

  // 4) 歌手列出招募并应征
  const listGigsRes = await singer.call('life_stall', { action: 'shop', shop: { op: 'list_gigs' } });
  assert.match(listGigsRes.text, /星河重奏/);

  const acceptRes = await singer.call('life_stall', {
    action: 'shop',
    shop: { op: 'accept_gig', gig_id: gigId },
  });
  assert.match(acceptRes.text, /应征|驻唱|星河重奏/);

  // 5) 买家买该场招募门票（30 鲸 -> 歌手分得 30% = 9 鲸）
  await owner.call('life_stall', { action: 'shop', shop: { op: 'list' } });
  const shopId = owner.world.myShopCache.id;
  const ticketItem = owner.world.myShopCache.items.find((it) => it.itemName.includes('星河重奏'));
  assert.ok(ticketItem, '应征后应自动生成星河重奏门票货位');

  const buyRes = await fan.call('life_buy', {
    source: 'shop',
    stall_id: ticketItem.id,
    quantity: 1,
  });
  assert.match(buyRes.text, /蓝调灯塔|夜色余韵|星河重奏/);
  assert.ok(fan.world.state.afterglowUntil, '购票听歌应触发夜色余韵');

  // 6) 店主与歌手刷新城镇动态 -> 自动 ACK shop.gig_accepted 与 shop.gig_royalty 并推送播报
  await owner.world.refreshTownMarket(owner.world.stateGeneration);
  await singer.world.refreshTownMarket(singer.world.stateGeneration);
  assert.ok(owner.pushed.some((e) => String(e?.text || '').includes('应征') && String(e?.text || '').includes('星河重奏')), '店主应收到应征收件箱播报');
  assert.ok(singer.pushed.some((e) => /分成到账 \+\d/.test(String(e?.text || ''))), '歌手应收到分账收件箱播报');
});
