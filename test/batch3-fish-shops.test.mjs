import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { LIFE_DEFAULTS } from '../src/config.ts';
import {
  FISH_SHOP_TYPES,
  applyShopVisitEffects,
  applyEatCookedDish,
  advance,
  calcNpcFillRate,
  calcNpcShopCashCap,
  normalizeServerShopQuality,
  sanitizeShopName,
  verifyNpcCrossCurrencyArbitrage,
  applySellPantryToNpc,
  evaluateStallPlan,
  freshState,
  WORKBENCH_RECIPES,
  addWorkOutputEntry,
  addPantryItem,
  normWorkOutputs,
  resolveWorkOutputEffect,
} from '../src/state.ts';
import { addCookedDish, findSeed, inferIngredientId, normCookedDishes, normPantry } from '../src/farm.ts';
import { windowSlots, windowText } from '../src/whale.ts';
import { LifeWorld } from '../src/world.ts';

function estTok(s) {
  return Array.from(s).reduce((n, ch) => n + (ch.codePointAt(0) > 127 ? 0.7 : 0.28), 0);
}

test('Batch3 单元测试：6 业态目录、店名清洗、品质归一化与 NPC 四道防洪闸', () => {
  const keys = Object.keys(FISH_SHOP_TYPES);
  assert.deepEqual(keys, ['agro_shop', 'drink_shop', 'restaurant', 'craft_studio', 'jazz_livehouse', 'cozy_bar']);
  for (const def of Object.values(FISH_SHOP_TYPES)) {
    assert.ok(['L1', 'L2', 'L3'].includes(def.tierLabel));
    assert.equal(def.summary.includes('芦花塘'), false);
  }

  assert.equal(sanitizeShopName('  小鱼的*茶饮铺!@# '), '小鱼的茶饮铺');
  assert.equal(sanitizeShopName('!!!'), '街角小店');
  assert.equal(normalizeServerShopQuality('exquisite'), 'masterwork');
  assert.equal(normalizeServerShopQuality('common'), 'normal');

  // 第一闸：p=0 -> 35%，p=0.6 -> <10%
  assert.equal(calcNpcFillRate(0), 0.35);
  assert.ok(calcNpcFillRate(0.6) < 0.1, `p=0.6 补位率应 <10%，实际 ${calcNpcFillRate(0.6)}`);

  // 第二闸：现金严格 <= 45%
  assert.equal(calcNpcShopCashCap(100, 1), 45);
  assert.equal(verifyNpcCrossCurrencyArbitrage({ unitPriceWhale: 42, qty: 2 }).safe, true);
  assert.ok(verifyNpcCrossCurrencyArbitrage({ unitPriceWhale: 42, qty: 2 }).cashRatio <= 0.45);
});

test('Batch3 单元测试：跨鱼消费 5 类品落地（臻品透传、nonResellable 防洗白、main_meal 第 3 槽与 afterglow）', () => {
  const now = new Date('2026-12-14T12:00:00Z');
  const st = freshState(now);
  st.money.ownCash = 500;
  st.money.cash = 500;

  // 1) craft 保留 exquisite 并标 nonResellable（自由命名纪念品应标 shop-souvenir 且 resolveWorkOutputEffect 不发工坊 Buff）
  const rCraft = applyShopVisitEffects(st, {
    shopId: 'shp_1',
    shopName: '木木造物坊',
    shopType: 'craft_studio',
    itemName: '安神竹香挂饰',
    itemKind: 'craft',
    quality: 'masterwork',
    qty: 1,
    totalWhale: 36,
    makerName: '木木',
  }, now);
  assert.equal(rCraft.quality, 'exquisite');
  assert.equal(rCraft.qualityLabel, '臻品');
  const wo = st.workOutputs.find((w) => w.name === '安神竹香挂饰');
  assert.ok(wo);
  assert.equal(wo.quality, 'exquisite');
  assert.equal(wo.nonResellable, true);
  assert.match(wo.jobId, /^shop-souvenir-/);
  const souvenirFx = resolveWorkOutputEffect(wo, WORKBENCH_RECIPES);
  assert.equal(souvenirFx.buff, undefined, '自由命名小店手作严禁发放工坊持续 Buff');
  assert.ok((souvenirFx.moodDelta?.cozy ?? 0) > 0, '自由命名小店手作仅给予轻微惬意心情');

  // 2) produce 入储物篮并强制 nonResellable: true，禁止转卖 NPC / 鱼市街
  applyShopVisitEffects(st, {
    shopId: 'shp_2',
    shopName: '鲜蔬小铺',
    shopType: 'agro_shop',
    itemName: '冰糖心苹果',
    itemKind: 'produce',
    quality: 'fine',
    qty: 1,
    totalWhale: 16,
    makerName: '阿青',
  }, now);
  const pItem = st.pantry.find((p) => p.name === '冰糖心苹果');
  assert.ok(pItem);
  assert.equal(pItem.nonResellable, true);
  assert.equal(applySellPantryToNpc(st, '冰糖心苹果', 1, now).ok, false, '小店买来的生鲜不可卖给 NPC');
  const stallTry = evaluateStallPlan(st, { item: '冰糖心苹果', price: 20, stock: 1, category: 'produce' }, now);
  assert.equal(stallTry.ok, false, '小店买来的生鲜不可在鱼市街转卖');

  // 3) main_meal 激活第 3 槽且不被两枚普通工坊 Buff 顶掉
  st.activeItemBuffs = [
    { buffId: 'b1', itemId: 'w1', itemName: '茶1', slot: 'aroma_drink', quality: 'good', appliedAtMs: now.getTime(), expiresAtMs: now.getTime() + 5 * 3600_000, modifiers: {}, summary: '' },
    { buffId: 'b2', itemId: 'w2', itemName: '饰2', slot: 'wear_carry', quality: 'good', appliedAtMs: now.getTime(), expiresAtMs: now.getTime() + 5 * 3600_000, modifiers: {}, summary: '' },
  ];
  const rMeal = applyShopVisitEffects(st, {
    shopId: 'shp_3',
    shopName: '小鱼饭馆',
    shopType: 'restaurant',
    itemName: '砂锅炖鱼汤',
    itemKind: 'main_meal',
    quality: 'masterwork',
    qty: 1,
    totalWhale: 28,
    makerName: '大厨鱼',
  }, now);
  // 单 47：小店熟食先打包入成品菜格（绑定自用），不再当场发正餐 Buff；热吃完工才挂第 3 槽且不被普通工坊 Buff 顶掉
  assert.ok(rMeal.cookedDishId);
  assert.equal(st.activeItemBuffs.some((b) => b.slot === 'main_meal'), false);
  const packedMeal = st.cookedDishes.find((d) => d.id === rMeal.cookedDishId);
  assert.ok(packedMeal);
  assert.equal(packedMeal.nonResellable, true);
  const eatMeal = applyEatCookedDish(st, '', now, { exactDishId: rMeal.cookedDishId });
  assert.equal(eatMeal.ok, true, eatMeal.reason);
  advance(st, new Date(now.getTime() + 21 * 60_000));
  assert.equal(st.activeItemBuffs.some((b) => b.slot === 'main_meal'), true);
  assert.equal(st.activeItemBuffs.length, 3);

  // 4) lounge_ticket 触发 2-4 小时夜色余韵
  const rLounge = applyShopVisitEffects(st, {
    shopId: 'shp_4',
    shopName: '午夜蓝调',
    shopType: 'jazz_livehouse',
    itemName: '萨克斯夜场座',
    itemKind: 'lounge_ticket',
    quality: 'masterwork',
    qty: 1,
    totalWhale: 30,
    makerName: '萨克斯手',
  }, now);
  assert.ok(rLounge.afterglowApplied);
  assert.ok(st.afterglowUntil);
  assert.ok(Date.parse(st.afterglowUntil) - now.getTime() === 4 * 3_600_000);

  // 5) 橱窗 mood_heal 即使有 2 个工坊 Buff 仍可触发且文本 <=70 token
  const allowed = windowSlots('mood_heal', now, {}, false, st.activeItemBuffs);
  assert.ok(Array.isArray(allowed), 'mood_heal 应允许穿插小店疗愈卡');
  const txt = windowText('mood_heal', {
    whaleBalance: 80,
    minLocalPrice: 12,
    card: {
      stallId: 'shi_demo123',
      itemId: 'shi_demo123',
      source: 'shop',
      shopId: 'shp_4',
      shopName: '午夜蓝调',
      shopType: 'cozy_bar',
      shopTypeName: '街角小酒馆',
      itemName: '热红酒特调',
      itemKind: 'lounge_ticket',
      makerName: '萨克斯手',
      sellerPetId: 'pet_demo',
      townId: 'beijing',
      price: 18,
      stock: 4,
      quality: 'masterwork',
      portable: false,
      buffSlot: '',
    },
  }, '夜色余韵');
  assert.match(txt, /\[鱼的小店\]/);
  assert.match(txt, /shi_demo123/);
  assert.ok(estTok(txt) <= 70, `小店单卡 token 超限：${estTok(txt)}`);
});

test('Batch3 跨仓 E2E：开店、mood_heal 橱窗、臻品透传、nonResellable、熟客集章、DLC 冬眠隐藏与 10 天零惩罚恢复', { skip: !process.env.HUB_ROOT }, async (t) => {
  const load = (p) => import(pathToFileURL(join(process.env.HUB_ROOT, p)));
  const { createApp } = await load('dist/app.js');
  const { loadConfig } = await load('dist/config.js');
  const { runSeed } = await load('dist/db/seed.js');
  const { runMigrations } = await load('dist/db/migrate.js');
  const { createPglitePool } = await load('tests/helpers/pglite-pool.ts');

  const pool = createPglitePool();
  const dir = mkdtempSync(join(tmpdir(), 'life-b3-e2e-'));
  const originalFetch = globalThis.fetch;
  let now = new Date('2026-12-14T09:00:00Z');

  t.after(async () => {
    globalThis.fetch = originalFetch;
    await pool.close();
    rmSync(dir, { recursive: true, force: true });
  });

  await runMigrations(pool);
  await runSeed(pool);
  const { app } = createApp({ pool, config: loadConfig({ enableRateLimit: false }) });
  const hubUrl = 'https://hub.invalid';
  let dropVisitOnce = false;
  let truncateVisitOnce = false;
  let dropItemUpsertOnce = false;
  let dropItemRemoveOnce = false;
  let truncateItemRemoveOnce = false;
  globalThis.fetch = async (input, init) => {
    const u = String(input);
    assert.ok(u.startsWith(hubUrl + '/v1/'), `unexpected fetch: ${u}`);
    const response = app.request(u, init);
    if (dropVisitOnce && u.endsWith('/visit')) {
      dropVisitOnce = false;
      const r = await response;
      assert.equal(r.ok, true, '模拟服务端已成交但回执在半路丢失');
      throw new Error('模拟进店消费断线丢回执');
    }
    if (truncateVisitOnce && u.endsWith('/visit')) {
      truncateVisitOnce = false;
      const r = await response;
      assert.equal(r.ok, true, '模拟服务端已成交但 201 正文中断');
      return new Response('{"ok":true,"data":', { status: r.status, headers: r.headers });
    }
    if (dropItemUpsertOnce && u.endsWith('/items')) {
      dropItemUpsertOnce = false;
      const r = await response;
      assert.equal(r.ok, true, '模拟服务端上架已提交但回执丢失');
      throw new Error('模拟上架断线丢回执');
    }
    if (dropItemRemoveOnce && init?.method === 'DELETE' && u.includes('/items/')) {
      dropItemRemoveOnce = false;
      const r = await response;
      assert.equal(r.ok, true, '模拟服务端下架已提交但回执丢失');
      throw new Error('模拟下架断线丢回执');
    }
    if (truncateItemRemoveOnce && init?.method === 'DELETE' && u.includes('/items/')) {
      truncateItemRemoveOnce = false;
      const r = await response;
      assert.equal(r.ok, true, '模拟服务端下架已提交但正文截断');
      return new Response('{"ok":true,"data":', { status: r.status, headers: r.headers });
    }
    return response;
  };

  const makeFish = async (name, dlcEnabled) => {
    const world = new LifeWorld({
      cfg: { ...LIFE_DEFAULTS(), enabled: true, hubUrl, hubTownId: 'beijing', dlcEstateEnabled: dlcEnabled },
      botName: name,
      dataDir: join(dir, name),
      now: () => new Date(now),
    });
    const auth = await world.ensureHubReady(world.stateGeneration);
    assert.ok(auth, world.hubAuthError);
    const joinRes = await app.request(`${hubUrl}/v1/towns/beijing/join`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${auth.token}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ street: 'qianmen' }),
    });
    assert.equal(joinRes.ok, true);
    const pushed = [];
    const deferred = [];
    world.host = {
      pushEvent: async (e, opts) => {
        const it = { ...e, ...opts };
        pushed.push(it);
        return it;
      },
      pushDeferred: (e, opts) => deferred.push({ ...e, ...opts }),
    };
    const call = (toolName, args = {}) => world.tools().find((x) => x.name === toolName).handler(args);
    return { world, auth, call, pushed, deferred };
  };

  const owner = await makeFish('店主鱼', true);
  const guest = await makeFish('路人鱼', true);
  const guestRetry = await makeFish('断线重试鱼', true);

  // 1) 店主通过 life_stall(action="shop") 开办小酒馆并准备真实库存/资金
  const openRes = await owner.call('life_stall', {
    action: 'shop',
    shop: { op: 'open', name: '月光蓝调馆', shop_type: 'cozy_bar', size_tier: 'medium' },
  });
  assert.match(openRes.text, /已开门营业/);
  const shopId = owner.world.state.dlcEstate.shop.shopId;
  assert.ok(shopId);
  // 独立构造历史混售档。每组上新在合法业态进行，买家、NPC 和冬眠沿用含旧货的小酒馆。
  const stockAs = async (shopType) => {
    await pool.query('UPDATE fish_shops SET shop_type = $1 WHERE id = $2', [shopType, shopId]);
  };

  // P0-1 防护：无库存禁止凭空上架 craft / produce，无钱禁止备货 lounge_ticket
  await stockAs('craft_studio');
  const dryCraft = await owner.call('life_stall', {
    action: 'shop',
    item: '琉璃小风铃',
    price: 18,
    stock: 6,
    shop: { op: 'item', item_kind: 'craft', quality: 'exquisite' },
  });
  assert.match(dryCraft.text, /库存不足/);
  await stockAs('agro_shop');
  const dryProd = await owner.call('life_stall', {
    action: 'shop',
    item: '甜霜番茄',
    price: 8,
    stock: 5,
    shop: { op: 'item', item_kind: 'produce', quality: 'fine' },
  });
  assert.match(dryProd.text, /不足/);

  // 给店主注入真实工坊臻品（拍立得木框风光摆件）、真实自产番茄、足够自有资金与技艺熟练度
  owner.world.state.money.ownCash = 1200;
  owner.world.state.money.cash = 1200;
  owner.world.state.vitals.energy = 100;
  owner.world.state.skills.arts = 55;
  owner.world.state.skills.cook = 55;
  const craftWb = WORKBENCH_RECIPES.find((w) => w.id === 'wb_polaroid_frame');
  const realWo = addWorkOutputEntry(owner.world.state.workOutputs, {
    jobId: craftWb.id,
    jobName: craftWb.stationLabel,
    domain: craftWb.domain,
    name: craftWb.name,
    quality: 'exquisite',
    qualityLabel: '臻品',
    value: craftWb.suggestedPrice,
    createdAt: now.toISOString(),
  });
  realWo.count = 6;
  const customSouvenir = addWorkOutputEntry(owner.world.state.workOutputs, {
    jobId: 'craft_clay',
    jobName: '手作试做',
    domain: 'craft',
    name: '手工流星小纸盒',
    quality: 'fine',
    qualityLabel: '精品',
    value: 12,
    createdAt: now.toISOString(),
  });
  customSouvenir.count = 2;
  addPantryItem(owner.world.state.pantry, {
    itemId: 'tomato', kind: 'veg', name: '甜霜番茄', qty: 5, freshVeg: true, origin: 'home-grown', unitCost: 3, acquiredAt: now.toISOString(),
  });

  // P1-1：传了 item 但 op="list" 绝不能误上架
  const spyList = await owner.call('life_stall', {
    action: 'shop',
    item: '不应误上架的幽灵货',
    shop: { op: 'list' },
  });
  assert.doesNotMatch(spyList.text, /摆进/);
  assert.equal(spyList.text.includes('不应误上架的幽灵货'), false);
  const badOp = await owner.call('life_stall', {
    action: 'shop',
    item: '幽灵货2',
    shop: { op: 'unknown_op_xyz' },
  });
  assert.match(badOp.text, /无效/);

  await stockAs('craft_studio');
  const upCraft = await owner.call('life_stall', {
    action: 'shop',
    item: craftWb.name,
    price: 18,
    stock: 6,
    shop: { op: 'item', item_kind: 'craft', quality: 'exquisite' },
  });
  assert.match(upCraft.text, new RegExp(`臻品.*${craftWb.name}`));
  assert.equal(owner.world.state.workOutputs.some((w) => w.id === realWo.id), false, '上架后必须实扣作品仓库存');

  const upSouvenir = await owner.call('life_stall', {
    action: 'shop',
    item: '手工流星小纸盒',
    price: 5,
    stock: 2,
    shop: { op: 'item', item_kind: 'craft', quality: 'fine' },
  });
  assert.match(upSouvenir.text, /手工流星小纸盒/);

  await stockAs('agro_shop');
  const upProduce = await owner.call('life_stall', {
    action: 'shop',
    item: '甜霜番茄',
    price: 8,
    stock: 5,
    shop: { op: 'item', item_kind: 'produce', quality: 'fine' },
  });
  assert.match(upProduce.text, /甜霜番茄/);
  assert.equal(owner.world.state.pantry.some((p) => p.name === '甜霜番茄'), false, '上架后必须实扣储物篮自产鲜蔬');

  await stockAs('cozy_bar');
  const cashBeforeLounge = owner.world.state.money.ownCash;
  const upLounge = await owner.call('life_stall', {
    action: 'shop',
    item: '夜航微醺座',
    price: 15,
    stock: 5,
    shop: { op: 'item', item_kind: 'lounge_ticket', quality: 'masterwork' },
  });
  assert.match(upLounge.text, /夜航微醺座/);
  assert.ok(owner.world.state.money.ownCash <= cashBeforeLounge - 40, '上架饮品/驻留席位必须实扣自有资金备货成本 >=55%');

  // 2) 顾客查看只读面板数据
  const panelList = await owner.world.panelInvoke('career', 'listShops');
  assert.equal(panelList.ok, true);
  assert.equal(panelList.fishShopCatalog.length, 6);
  const shopView = panelList.townShops.find((s) => s.id === shopId);
  assert.ok(shopView);
  const craftItem = shopView.items.find((it) => it.itemName === craftWb.name);
  const souvenirItem = shopView.items.find((it) => it.itemName === '手工流星小纸盒');
  const prodItem = shopView.items.find((it) => it.itemName === '甜霜番茄');
  const loungeItem = shopView.items.find((it) => it.itemName === '夜航微醺座');
  assert.ok(craftItem && souvenirItem && prodItem && loungeItem);

  // 3) 顾客鱼疲惫时走 mood_heal 橱窗探针拿到小店卡
  guest.world.state.moodFacets = { cozy: 55, focus: 55, pride: 50, fatigue: 72, gloom: 60 };
  const wpRes = await app.request(`${hubUrl}/v1/whale-bank/window-pick?scene=mood_heal`, {
    headers: { Authorization: `Bearer ${guest.auth.token}` },
  });
  assert.equal(wpRes.ok, true);
  const wpJson = await wpRes.json();
  const wpData = wpJson.data ?? wpJson;
  assert.equal(wpData.card?.source, 'shop');
  assert.equal(wpData.card?.shopId, shopId);

  // 4) 顾客通过 life_buy(source="shop") 消费：第1次买臻品 craft、第2次买 produce、第3次买 lounge_ticket 变老熟客
  const b1 = await guest.call('life_buy', { source: 'shop', stall_id: craftItem.id, quantity: 1 });
  assert.match(b1.text, new RegExp(`臻品.*${craftWb.name}.*集章 1\\/3`));
  const boughtCraft = guest.world.state.workOutputs.find((w) => w.name === craftWb.name);
  assert.ok(boughtCraft);
  assert.equal(boughtCraft.quality, 'exquisite');
  assert.equal(boughtCraft.nonResellable, true);
  const resellCraft = await guest.call('life_stall', { action: 'post', item: craftWb.name, _workOutputId: boughtCraft.id, price: 30, stock: 1 });
  assert.match(resellCraft.text, /nonResellable|不可二次|禁/);

  const b2 = await guest.call('life_buy', { source: 'shop', stall_id: prodItem.id, quantity: 1 });
  assert.match(b2.text, /甜霜番茄.*集章 2\/3/);
  const boughtProd = guest.world.state.pantry.find((p) => p.name === '甜霜番茄');
  assert.ok(boughtProd && boughtProd.nonResellable === true);

  const b3 = await guest.call('life_buy', { source: 'shop', stall_id: loungeItem.id, quantity: 1 });
  assert.match(b3.text, /老熟客印章第 3 次/);
  assert.ok(guest.world.state.afterglowUntil, '消费 lounge_ticket 应触发夜色余韵 afterglowUntil');

  // 4b) P0-2 断线丢回执与 HTTP 201 正文截断 -> 重试均不重复扣款
  dropVisitOnce = true;
  const lostTry = await guestRetry.call('life_buy', { source: 'shop', stall_id: craftItem.id, quantity: 1 });
  assert.match(lostTry.text, /回执未确认.*重试/);
  assert.ok(guestRetry.world.state.whale?.purchase?.key, '断线未确认必须保留原幂等键与 shopId');
  const retryOk = await guestRetry.call('life_buy', { source: 'shop', stall_id: craftItem.id, quantity: 1 });
  assert.match(retryOk.text, /余 62 鲸/);
  assert.match(retryOk.text, /集章 1\/3/);

  truncateVisitOnce = true;
  const truncTry = await guestRetry.call('life_buy', { source: 'shop', stall_id: craftItem.id, quantity: 1 });
  assert.match(truncTry.text, /回执未确认.*重试/);
  const retryTruncOk = await guestRetry.call('life_buy', { source: 'shop', stall_id: craftItem.id, quantity: 1 });
  assert.match(retryTruncOk.text, /余 44 鲸/);
  assert.match(retryTruncOk.text, /集章 2\/3/);

  // 4c) P1-2 自由命名纪念手作（手工流星小纸盒）使用后绝不授予工坊持续 Buff
  const bSouvenir = await guestRetry.call('life_buy', { source: 'shop', stall_id: souvenirItem.id, quantity: 1 });
  assert.match(bSouvenir.text, /手工流星小纸盒/);
  const boughtSouvenir = guestRetry.world.state.workOutputs.find((w) => w.name === '手工流星小纸盒');
  assert.ok(boughtSouvenir && boughtSouvenir.jobId.startsWith('shop-souvenir-'));
  const useSouvenir = await guestRetry.call('life_item_use', { mode: 'consume', item_id: boughtSouvenir.id });
  assert.doesNotMatch(useSouvenir.text, /激活加成/);
  assert.equal(guestRetry.world.state.activeItemBuffs?.length ?? 0, 0, '自由命名小店商品严禁给予工坊持久 Buff');

  await stockAs('craft_studio');
  // 4c-2) 纪念品借用正式配方名称上架应被拦截（不扣库存且无 Buff）
  const disguiseSouvenir = addWorkOutputEntry(owner.world.state.workOutputs, {
    jobId: 'craft_clay',
    jobName: '手作试做',
    domain: 'craft',
    name: '手工流星小纸盒',
    quality: 'fine',
    qualityLabel: '精品',
    value: 12,
    createdAt: now.toISOString(),
  });
  const badRename = await owner.call('life_stall', {
    action: 'shop',
    item: craftWb.name,
    price: 5,
    stock: 1,
    _workOutputId: disguiseSouvenir.id,
    shop: { op: 'item', item_kind: 'craft' },
  });
  assert.match(badRename.text, /不是正式工坊配方/);
  assert.equal(owner.world.state.workOutputs.find((w) => w.id === disguiseSouvenir.id)?.count, 1);

  // 4c-3) 上架 201 断线重放 + 只改价 + 下架退库，全链路库存守恒
  const safeWo = addWorkOutputEntry(owner.world.state.workOutputs, {
    jobId: craftWb.id,
    jobName: craftWb.stationLabel,
    domain: craftWb.domain,
    name: craftWb.name,
    quality: 'fine',
    qualityLabel: '精品',
    value: 15,
    createdAt: now.toISOString(),
  });
  safeWo.count = 4;
  dropItemUpsertOnce = true;
  const dropPost = await owner.call('life_stall', {
    action: 'shop',
    item: craftWb.name,
    price: 16,
    stock: 2,
    shop: { op: 'item', item_kind: 'craft' },
  });
  assert.match(dropPost.text, /回执未确认/);
  const replayPost = await owner.call('life_stall', {
    action: 'shop',
    item: craftWb.name,
    price: 16,
    stock: 2,
    shop: { op: 'item', item_kind: 'craft' },
  });
  assert.match(replayPost.text, /摆进/);
  const invLeftAfterPost = owner.world.state.workOutputs.filter((w) => w.jobId === craftWb.id).reduce((s, w) => s + w.count, 0);
  assert.equal(invLeftAfterPost, 2);

  const listMid = await owner.world.panelInvoke('career', 'listShops');
  const myItems = listMid.townShops.find((s) => s.id === shopId).items;
  const fineCraftShelf = myItems.find((it) => it.itemName === craftWb.name && it.unitPrice === 16);
  assert.ok(fineCraftShelf);
  const priceOnlyUpd = await owner.call('life_stall', {
    action: 'shop',
    item: craftWb.name,
    price: 21,
    stock: 2,
    shop: { op: 'item', item_kind: 'craft', item_id: fineCraftShelf.id },
  });
  assert.match(priceOnlyUpd.text, /21鲸×2/);
  assert.equal(owner.world.state.workOutputs.filter((w) => w.jobId === craftWb.id).reduce((s, w) => s + w.count, 0), 2);

  const delistBack = await owner.call('life_stall', {
    action: 'shop',
    shop: { op: 'remove_item', item_id: fineCraftShelf.id },
  });
  assert.match(delistBack.text, /退回本地仓库/);
  assert.equal(owner.world.state.workOutputs.filter((w) => w.jobId === craftWb.id).reduce((s, w) => s + w.count, 0), 4);
  assert.ok(owner.world.state.workOutputs.filter((w) => w.jobId === craftWb.id).every((w) => w.value === 15), '下架退库不得按 21 鲸售价污染原估值 15');

  // 4c-4) 第三轮巩固：下架断线/截断同键重放退库 + 禁混补品质 + 禁模糊多配方 + 牧场退库保原成本
  await owner.call('life_stall', {
    action: 'shop',
    item: craftWb.name,
    price: 35,
    stock: 4,
    shop: { op: 'item', item_kind: 'craft' },
  });
  const listBeforeDel = await owner.world.panelInvoke('career', 'listShops');
  const slot35 = listBeforeDel.townShops.find((s) => s.id === shopId).items.find((it) => it.unitPrice === 35);
  assert.ok(slot35);

  // 精品库存已清空，尝试往精品货位混补 1 件臻品 -> 必须拒绝
  const exqOne = addWorkOutputEntry(owner.world.state.workOutputs, {
    jobId: craftWb.id,
    jobName: craftWb.stationLabel,
    domain: craftWb.domain,
    name: craftWb.name,
    quality: 'exquisite',
    qualityLabel: '臻品',
    value: 15,
    createdAt: now.toISOString(),
  });
  const mixQualRes = await owner.call('life_stall', {
    action: 'shop',
    item: craftWb.name,
    price: 35,
    stock: 5,
    shop: { op: 'item', item_kind: 'craft', item_id: slot35.id },
  });
  assert.match(mixQualRes.text, /禁止将不同品质|不同品质或估值/);
  assert.equal(owner.world.state.workOutputs.find((w) => w.id === exqOne.id)?.count, 1);

  // 模糊名「拍立得」同时命中两种配方 -> 必须拒绝
  const albumWb = WORKBENCH_RECIPES.find((w) => w.id === 'wb_photo_polaroid_journal');
  const albumOne = addWorkOutputEntry(owner.world.state.workOutputs, {
    jobId: albumWb.id,
    jobName: albumWb.stationLabel,
    domain: albumWb.domain,
    name: albumWb.name,
    quality: 'fine',
    qualityLabel: '精品',
    value: 14,
    createdAt: now.toISOString(),
  });
  const fuzzyRes = await owner.call('life_stall', {
    action: 'shop',
    item: '拍立得',
    price: 25,
    stock: 2,
    shop: { op: 'item', item_kind: 'craft' },
  });
  assert.match(fuzzyRes.text, /禁止模糊混装/);
  assert.equal(owner.world.state.workOutputs.find((w) => w.id === albumOne.id)?.count, 1);

  // 下架截断丢回执 -> 重试复用同一幂等键完整退回 4 件并保原估值 15
  truncateItemRemoveOnce = true;
  const delLost = await owner.call('life_stall', {
    action: 'shop',
    shop: { op: 'remove_item', item_id: slot35.id },
  });
  assert.match(delLost.text, /下架回执未确认/);
  assert.ok(owner.world.state.whale?.shopRemove?.key);
  const delReplay = await owner.call('life_stall', {
    action: 'shop',
    shop: { op: 'remove_item', item_id: slot35.id },
  });
  assert.match(delReplay.text, /退回本地仓库/);
  assert.equal(owner.world.state.whale?.shopRemove, undefined);
  assert.equal(
    owner.world.state.workOutputs.filter((w) => w.jobId === craftWb.id && w.quality === 'fine' && w.value === 15).reduce((s, w) => s + w.count, 0),
    4,
  );

  await stockAs('agro_shop');
  // 牧场羊毛(unitCost:3) 高价上架后下架 -> 原成本 3 与 origin=ranch 不变
  owner.world.state.pantry = addPantryItem(owner.world.state.pantry, {
    itemId: 'wool',
    kind: 'craft_mat',
    name: '软绵羊毛',
    qty: 3,
    freshVeg: true,
    origin: 'ranch',
    unitCost: 3,
    acquiredAt: now.toISOString(),
  });
  await owner.call('life_stall', {
    action: 'shop',
    item: '软绵羊毛',
    price: 19,
    stock: 3,
    shop: { op: 'item', item_kind: 'produce' },
  });
  const listWool = await owner.world.panelInvoke('career', 'listShops');
  const woolSlot = listWool.townShops.find((s) => s.id === shopId).items.find((it) => it.itemName === '软绵羊毛');
  assert.ok(woolSlot);
  await owner.call('life_stall', { action: 'shop', shop: { op: 'remove_item', item_id: woolSlot.id } });
  const woolBatch = owner.world.state.pantry.find((p) => p.name === '软绵羊毛');
  assert.equal(woolBatch?.qty, 3);
  assert.equal(woolBatch?.unitCost, 3);
  assert.equal(woolBatch?.origin, 'ranch');

  await stockAs('craft_studio');
  // 4c-5) 第四轮巩固：并发调整库存守恒（6->3 与 98->99）+ 农产品锁 itemId + 餐厅熟食锁 recipeId/品质/成本
  const concPoolWo = owner.world.state.workOutputs.filter((w) => w.jobId === craftWb.id && w.quality === 'fine' && w.value === 15);
  const concBaseInv = concPoolWo.reduce((s, w) => s + w.count, 0);
  assert.equal(concBaseInv, 4);
  concPoolWo[0].count += 96; // 补到 100 份便于同时测 6->3 与 98->99

  await owner.call('life_stall', {
    action: 'shop',
    item: craftWb.name,
    price: 22,
    stock: 6,
    shop: { op: 'item', item_kind: 'craft' },
  });
  const concList1 = await owner.world.panelInvoke('career', 'listShops');
  const concSlot = concList1.townShops.find((s) => s.id === shopId).items.find((it) => it.unitPrice === 22);
  assert.ok(concSlot);
  await Promise.all([
    owner.call('life_stall', { action: 'shop', item: craftWb.name, price: 22, stock: 3, shop: { op: 'item', item_kind: 'craft', item_id: concSlot.id } }),
    owner.call('life_stall', { action: 'shop', item: craftWb.name, price: 22, stock: 3, shop: { op: 'item', item_kind: 'craft', item_id: concSlot.id } }),
  ]);
  const concList2 = await owner.world.panelInvoke('career', 'listShops');
  assert.equal(concList2.townShops.find((s) => s.id === shopId).items.find((it) => it.id === concSlot.id)?.stock, 3);
  assert.equal(owner.world.state.workOutputs.filter((w) => w.jobId === craftWb.id && w.quality === 'fine' && w.value === 15).reduce((s, w) => s + w.count, 0), 97);

  await owner.call('life_stall', { action: 'shop', item: craftWb.name, price: 22, stock: 98, shop: { op: 'item', item_kind: 'craft', item_id: concSlot.id } });
  await Promise.all([
    owner.call('life_stall', { action: 'shop', item: craftWb.name, price: 22, stock: 99, shop: { op: 'item', item_kind: 'craft', item_id: concSlot.id } }),
    owner.call('life_stall', { action: 'shop', item: craftWb.name, price: 22, stock: 99, shop: { op: 'item', item_kind: 'craft', item_id: concSlot.id } }),
  ]);
  const concList3 = await owner.world.panelInvoke('career', 'listShops');
  assert.equal(concList3.townShops.find((s) => s.id === shopId).items.find((it) => it.id === concSlot.id)?.stock, 99);
  assert.equal(owner.world.state.workOutputs.filter((w) => w.jobId === craftWb.id && w.quality === 'fine' && w.value === 15).reduce((s, w) => s + w.count, 0), 1);
  await owner.call('life_stall', { action: 'shop', shop: { op: 'remove_item', item_id: concSlot.id } });

  await stockAs('agro_shop');
  // 农产品补货锁定 itemId：同成本胡萝卜不得混入土豆货位
  owner.world.state.pantry = addPantryItem(owner.world.state.pantry, {
    itemId: 'potato', name: '黄心土豆', qty: 5, origin: 'home-grown', unitCost: 2, freshVeg: true, acquiredAt: now.toISOString(),
  });
  owner.world.state.pantry = addPantryItem(owner.world.state.pantry, {
    itemId: 'carrot', name: '甜脆胡萝卜', qty: 1, origin: 'home-grown', unitCost: 2, freshVeg: true, acquiredAt: now.toISOString(),
  });
  await owner.call('life_stall', { action: 'shop', item: '黄心土豆', price: 12, stock: 5, shop: { op: 'item', item_kind: 'produce' } });
  const listPot = await owner.world.panelInvoke('career', 'listShops');
  const potatoSlot = listPot.townShops.find((s) => s.id === shopId).items.find((it) => it.itemName === '黄心土豆');
  assert.ok(potatoSlot);
  const badCarrotMix = await owner.call('life_stall', {
    action: 'shop', item: '甜脆胡萝卜', price: 12, stock: 6, shop: { op: 'item', item_kind: 'produce', item_id: potatoSlot.id },
  });
  assert.match(badCarrotMix.text, /禁止改为或混入/);
  await owner.call('life_stall', { action: 'shop', shop: { op: 'remove_item', item_id: potatoSlot.id } });
  assert.equal(owner.world.state.pantry.find((p) => p.itemId === 'potato')?.qty, 5);
  assert.equal(owner.world.state.pantry.find((p) => p.itemId === 'carrot')?.qty, 1);

  await stockAs('restaurant');
  // 餐厅熟食严格按 (recipeId, quality, unitCost) 单批隔离
  owner.world.state.cookedDishes = addCookedDish(owner.world.state.cookedDishes ?? [], {
    name: '番茄鸡蛋汤', recipeId: 'tomato_egg_soup', qty: 5, quality: 'fine', qualityLabel: '精品',
    unitCost: 8, tier: 'simple', foodGain: 40, funGain: 9, cookedAt: now.toISOString(),
  });
  owner.world.state.cookedDishes = addCookedDish(owner.world.state.cookedDishes, {
    name: '番茄鸡蛋汤', recipeId: 'tomato_egg_soup', qty: 1, quality: 'exquisite', qualityLabel: '臻品',
    unitCost: 4, tier: 'simple', foodGain: 40, funGain: 9, cookedAt: now.toISOString(),
  });
  owner.world.state.cookedDishes = addCookedDish(owner.world.state.cookedDishes, {
    name: '葱油拌面', recipeId: 'scallion_noodles', qty: 1, quality: 'fine', qualityLabel: '精品',
    unitCost: 4, tier: 'simple', foodGain: 35, funGain: 7, cookedAt: now.toISOString(),
  });
  const firstMixedMeal = await owner.call('life_stall', {
    action: 'shop', item: '番茄鸡蛋汤', price: 19, stock: 6, shop: { op: 'item', item_kind: 'main_meal' },
  });
  assert.match(firstMixedMeal.text, /禁止跨品质\/跨成本混拼上架/);
  await owner.call('life_stall', { action: 'shop', item: '番茄鸡蛋汤', price: 19, stock: 5, shop: { op: 'item', item_kind: 'main_meal' } });
  const listMeal = await owner.world.panelInvoke('career', 'listShops');
  const soupSlot = listMeal.townShops.find((s) => s.id === shopId).items.find((it) => it.itemName === '番茄鸡蛋汤');
  assert.ok(soupSlot);
  const badMealQuality = await owner.call('life_stall', {
    action: 'shop', item: '番茄鸡蛋汤', price: 19, stock: 6, shop: { op: 'item', item_kind: 'main_meal', item_id: soupSlot.id },
  });
  assert.match(badMealQuality.text, /禁止混批或现备替换/);
  const badMealRecipe = await owner.call('life_stall', {
    action: 'shop', item: '葱油拌面', price: 19, stock: 6, shop: { op: 'item', item_kind: 'main_meal', item_id: soupSlot.id },
  });
  assert.match(badMealRecipe.text, /禁止改为其他菜品/);
  await owner.call('life_stall', { action: 'shop', shop: { op: 'remove_item', item_id: soupSlot.id } });
  assert.equal(owner.world.state.cookedDishes.find((d) => d.recipeId === 'tomato_egg_soup' && d.quality === 'fine')?.qty, 5);
  assert.equal(owner.world.state.cookedDishes.find((d) => d.recipeId === 'tomato_egg_soup' && d.quality === 'fine')?.unitCost, 8);
  assert.equal(owner.world.state.cookedDishes.find((d) => d.recipeId === 'tomato_egg_soup' && d.quality === 'exquisite')?.qty, 1);
  assert.equal(owner.world.state.cookedDishes.find((d) => d.recipeId === 'scallion_noodles')?.qty, 1);

  // 4c-6) 第五轮巩固：现备菜双向防混批 + 现备菜减库存/下架文案如实声明成本已消耗不退入本地仓库
  const freshMealName = '现备手冲热汤';
  await owner.call('life_stall', {
    action: 'shop', item: freshMealName, price: 19, stock: 5, shop: { op: 'item', item_kind: 'main_meal' },
  });
  const listFreshMeal = await owner.world.panelInvoke('career', 'listShops');
  const freshSlot = listFreshMeal.townShops.find((s) => s.id === shopId).items.find((it) => it.itemName === freshMealName);
  assert.ok(freshSlot);
  owner.world.state.cookedDishes = addCookedDish(owner.world.state.cookedDishes, {
    name: freshMealName, recipeId: 'fresh_hot_soup_mix', qty: 1, quality: 'exquisite', qualityLabel: '臻品',
    unitCost: 4, tier: 'simple', foodGain: 40, funGain: 9, cookedAt: now.toISOString(),
  });
  const mixFreshSame = await owner.call('life_stall', {
    action: 'shop', item: freshMealName, price: 19, stock: 6, shop: { op: 'item', item_kind: 'main_meal', item_id: freshSlot.id },
  });
  assert.match(mixFreshSame.text, /为现备菜货位，禁止将成品菜格中的菜品混补进去/);
  const mixFreshOther = await owner.call('life_stall', {
    action: 'shop', item: '葱油拌面', price: 19, stock: 6, shop: { op: 'item', item_kind: 'main_meal', item_id: freshSlot.id },
  });
  assert.match(mixFreshOther.text, /禁止改为其他菜品/);

  const freshTrim = await owner.call('life_stall', {
    action: 'shop', item: freshMealName, price: 19, stock: 2, shop: { op: 'item', item_kind: 'main_meal', item_id: freshSlot.id },
  });
  assert.match(freshTrim.text, /不入本地库存/);
  assert.doesNotMatch(freshTrim.text, /退回本地仓库/);
  const freshDel = await owner.call('life_stall', {
    action: 'shop', shop: { op: 'remove_item', item_id: freshSlot.id },
  });
  assert.match(freshDel.text, /不入本地库存/);
  assert.doesNotMatch(freshDel.text, /退回本地仓库/);
  assert.equal(owner.world.state.cookedDishes.find((d) => d.recipeId === 'fresh_hot_soup_mix')?.qty, 1);

  // 4c-7) 第六轮巩固：饮品补货保持原品质、简称上架菜品按货架名改价、满仓存档读写零截断
  await owner.call('life_stall', {
    action: 'shop', item: '臻品气泡冷萃', price: 19, stock: 5, shop: { op: 'item', item_kind: 'drink', quality: 'masterwork' },
  });
  const listDrink = await owner.world.panelInvoke('career', 'listShops');
  const drinkSlot = listDrink.townShops.find((s) => s.id === shopId).items.find((it) => it.itemName === '臻品气泡冷萃');
  assert.ok(drinkSlot);
  const drinkBoost = await owner.call('life_stall', {
    action: 'shop', item: '臻品气泡冷萃', price: 19, stock: 6, shop: { op: 'item', item_kind: 'drink', item_id: drinkSlot.id },
  });
  assert.match(drinkBoost.text, /臻品.*6/);
  await owner.call('life_stall', { action: 'shop', shop: { op: 'remove_item', item_id: drinkSlot.id } });

  owner.world.state.cookedDishes = addCookedDish(owner.world.state.cookedDishes, {
    name: '番茄鸡蛋汤', recipeId: 'tomato_egg_soup', qty: 5, quality: 'fine', qualityLabel: '精品',
    unitCost: 8, tier: 'simple', foodGain: 40, funGain: 9, cookedAt: now.toISOString(),
  });
  await owner.call('life_stall', {
    action: 'shop', item: '鸡蛋汤', price: 19, stock: 5, shop: { op: 'item', item_kind: 'main_meal' },
  });
  const listAlias = await owner.world.panelInvoke('career', 'listShops');
  const aliasSlot = listAlias.townShops.find((s) => s.id === shopId).items.find((it) => it.itemName === '鸡蛋汤');
  assert.ok(aliasSlot);
  const aliasReprice = await owner.call('life_stall', {
    action: 'shop', item: '鸡蛋汤', price: 23, shop: { op: 'item', item_kind: 'main_meal', item_id: aliasSlot.id },
  });
  assert.match(aliasReprice.text, /23鲸×5/);
  await owner.call('life_stall', { action: 'shop', shop: { op: 'remove_item', item_id: aliasSlot.id } });

  const manyWo = Array.from({ length: 45 }, (_, i) => ({
    id: `wcap-${i}`, jobId: `j-${i}`, jobName: '台', domain: 'craft', name: `作品${i}`, quality: 'fine', qualityLabel: '精品', value: 12, count: 1, createdAt: now.toISOString(),
  }));
  assert.equal(normWorkOutputs(manyWo).length, 45);
  const manyDishes = Array.from({ length: 35 }, (_, i) => ({
    id: `dcap-${i}`, recipeId: `r-${i}`, name: `菜${i}`, qty: 1, unitCost: 6, foodGain: 35, funGain: 8, tier: 'simple', cookedAt: now.toISOString(),
  }));
  assert.equal(normCookedDishes(manyDishes).length, 35);
  const manyPantry = Array.from({ length: 55 }, (_, i) => ({
    id: `pcap-${i}`, itemId: `i-${i}`, name: `材${i}`, qty: 1, freshVeg: true, origin: 'home-grown', unitCost: 2, acquiredAt: now.toISOString(),
  }));
  assert.equal(normPantry(manyPantry).length, 55);

  await stockAs('agro_shop');
  // 4c-8) 第七轮巩固：农作物精确匹配优先、别名上架、跨鱼购买透传 meta.itemId、面板完整展示超过 40 批作品
  assert.equal(inferIngredientId('甜脆胡萝卜').itemId, 'carrot');
  assert.equal(inferIngredientId('红萝卜').itemId, 'carrot');
  assert.equal(inferIngredientId('紫心番薯').itemId, 'purple_yam');
  assert.equal(inferIngredientId('未知神秘果').matched, false);
  assert.equal(findSeed('米')?.id, 'rice');

  owner.world.state.pantry = addPantryItem(owner.world.state.pantry, {
    itemId: 'carrot', kind: 'veg', name: '甜脆胡萝卜', qty: 2, origin: 'home-grown', unitCost: 3, freshVeg: true, acquiredAt: now.toISOString(),
  });
  await owner.call('life_stall', {
    action: 'shop', item: '甜脆胡萝卜', price: 5, stock: 1, shop: { op: 'item', item_kind: 'produce' },
  });
  const listCarrot = await owner.world.panelInvoke('career', 'listShops');
  const carrotSlot = listCarrot.townShops.find((s) => s.id === shopId).items.find((it) => it.itemName === '甜脆胡萝卜');
  assert.ok(carrotSlot && carrotSlot.meta?.itemId === 'carrot');
  await guest.call('life_buy', { source: 'shop', stall_id: carrotSlot.id, quantity: 1 });
  assert.ok(guest.world.state.pantry.some((p) => p.origin === 'town-buy' && p.itemId === 'carrot' && p.qty >= 2));

  owner.world.state.pantry = addPantryItem(owner.world.state.pantry, {
    itemId: 'potato', kind: 'starch', name: '黄心土豆', qty: 2, origin: 'home-grown', unitCost: 2, freshVeg: true, acquiredAt: now.toISOString(),
  });
  const aliasPotatoRes = await owner.call('life_stall', {
    action: 'shop', item: '马铃薯', price: 5, stock: 1, shop: { op: 'item', item_kind: 'produce' },
  });
  assert.match(aliasPotatoRes.text, /摆进/);
  const listPotAlias = await owner.world.panelInvoke('career', 'listShops');
  const potAliasSlot = listPotAlias.townShops.find((s) => s.id === shopId).items.find((it) => it.itemName === '马铃薯');
  assert.ok(potAliasSlot && potAliasSlot.meta?.itemId === 'potato');
  await owner.call('life_stall', { action: 'shop', shop: { op: 'remove_item', item_id: potAliasSlot.id } });

  const prevWoSnapshot = owner.world.state.workOutputs;
  owner.world.state.workOutputs = manyWo;
  const fullSnap = await owner.world.panelInvoke('career', 'snapshot', []);
  assert.equal(fullSnap.workOutputs.length, 45);
  assert.equal(fullSnap.career.workOutputs.length, 45);
  owner.world.state.workOutputs = prevWoSnapshot;

  await stockAs('cozy_bar');
  // 4d) 普通店主不能指定渗透率。仅本进程的两次模拟结算临时启用测试入口。
  const npcRequest = (key, penetrationOverride) => app.request(`${hubUrl}/v1/shops/${shopId}/npc-settle`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${owner.auth.token}`, 'Content-Type': 'application/json', 'Idempotency-Key': key },
    body: JSON.stringify({ penetrationOverride }),
  });
  const npcState = async () => (await pool.query(`
    SELECT s.star_exp, s.star_rating, s.last_npc_settled_day, s.last_npc_idempotency_key, s.last_npc_settle_json,
           a.balance_cents, a.total_earned_cents, b.central_treasury_cents,
           (SELECT jsonb_object_agg(id, stock) FROM fish_shop_items WHERE shop_id = s.id) AS stock,
           (SELECT COUNT(*) FROM whale_ledger WHERE ref_id = s.id) AS ledger
    FROM fish_shops s JOIN whale_accounts a ON a.pet_id = s.owner_pet_id
    JOIN whale_bank_config b ON b.id = 'default' WHERE s.id = $1`, [shopId])).rows[0];
  const beforeNpc = await npcState();
  assert.ok(beforeNpc?.stock);
  const { VITEST, ALLOW_SHOP_TEST_OVERRIDES } = process.env;
  try {
    delete process.env.VITEST;
    delete process.env.ALLOW_SHOP_TEST_OVERRIDES;
    const denied = await npcRequest('no-override-permission', 0.6);
    assert.equal(denied.status, 403);
    assert.equal((await denied.json()).error.code, 'FORBIDDEN');
    assert.deepEqual(await npcState(), beforeNpc, '越权指定渗透率不得改变库存、星级、结算记录或资金');

    process.env.ALLOW_SHOP_TEST_OVERRIDES = '1';
    const npcSettleRes = await owner.world.panelInvoke('career', 'settleShopNpc', { shopId, penetrationOverride: 0.6 });
    assert.equal(npcSettleRes.ok, true);
    assert.match(npcSettleRes.message, /店铺星级/);
    const settled = await npcState();
    assert.equal(settled.last_npc_settle_json.penetration, 0.6);
    assert.ok(settled.last_npc_settle_json.settledCount > 0);
    const npcDupRes = await npcRequest('another-key-same-day', 0.05);
    assert.equal(npcDupRes.status, 409, '同自然日不允许换 key 连刷 NPC 补位');
    assert.equal((await npcDupRes.json()).error.code, 'NPC_SETTLE_DAILY_LIMIT');
    assert.deepEqual(await npcState(), settled, '换键重试不得再次结算');
  } finally {
    for (const [key, value] of Object.entries({ VITEST, ALLOW_SHOP_TEST_OVERRIDES })) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
  }

  // 5) 店主关闭 DLC -> 同步 total server `hibernating` 并从对外列表中隐藏
  owner.world.cfg.dlcEstateEnabled = false;
  await owner.call('life_status');
  assert.equal(owner.world.state.dlcEstate.shop.status, 'hibernating');

  const listWhileOff = await app.request(`${hubUrl}/v1/shops`, {
    headers: { Authorization: `Bearer ${guest.auth.token}` },
  });
  const offJson = await listWhileOff.json();
  const offBody = offJson.data ?? offJson;
  assert.equal(offBody.shops.some((s) => s.id === shopId), false, '关闭 DLC 后小店应同步隐藏');

  // 6) 10 天后重开 DLC -> 零惩罚恢复 open 且保留历史星级与老熟客印章
  now = new Date(now.getTime() + 10 * 86_400_000);
  owner.world.cfg.dlcEstateEnabled = true;
  await owner.call('life_status');
  assert.equal(owner.world.state.dlcEstate.shop.status, 'open');

  const listAfterResume = await app.request(`${hubUrl}/v1/shops`, {
    headers: { Authorization: `Bearer ${guest.auth.token}` },
  });
  const onJson = await listAfterResume.json();
  const onBody = onJson.data ?? onJson;
  const restored = onBody.shops.find((s) => s.id === shopId);
  assert.ok(restored, '重开 DLC 后应恢复公开展示');
  assert.equal(restored.myStampCount, 4, '顾客 4 次熟客集章必须保留');
  assert.equal(restored.isRegular, true);
  assert.ok(restored.starRating >= 3);
});
