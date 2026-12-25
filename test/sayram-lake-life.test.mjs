/**
 * 单 42 Life：第 267 城「赛里木湖（sailimuhu）」静态标签 + 2 条专属伴手礼（575 → 577）。
 *
 * - city-tags 与 Journey CITIES 逐城 1:1（跨仓路径用 JOURNEY_ROOT 指定，缺路径时跳过并提示）；
 * - 伴手礼分档：冷熏高白鲑鱼干礼盒 <=80（小额档）、赛湖蓝冰晶玻璃镇纸 >80（高价档，仅自有资金、可转售）；
 * - 自有资金购入的两条都能在鱼市以鲸联券挂单，回执给出与 Hub 目录一致的官方指导价。
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { CITY_TAGS, CITY_TAGS_COUNT, cityTagOf } from '../src/city-tags.ts';
import { CITY_SPECIALTIES, specialtiesForCity } from '../src/town-life.ts';
import { LIFE_DEFAULTS } from '../src/config.ts';
import { LifeWorld } from '../src/world.ts';
import { applyBuySpecialty, freshState } from '../src/state.ts';
import { writeHubAuthAtomic } from '../src/hub-client.ts';
import { inferStallCategory } from '../src/farm.ts';

const T0 = new Date('2026-12-21T04:00:00Z');
const HUB_URL = 'https://hub.sayram.test';
const SMALL = { name: '冷熏高白鲑鱼干礼盒', price: 68 };
const LARGE = { name: '赛湖蓝冰晶玻璃镇纸', price: 128 };

test('单 42 Life：CITY_TAGS_COUNT === 267，赛里木湖标签与 Journey CITIES 逐城 1:1', async (t) => {
  assert.equal(CITY_TAGS_COUNT, 267);
  assert.equal(Object.keys(CITY_TAGS).length, 267);
  const info = cityTagOf('赛里木湖');
  assert.equal(info?.id, 'sailimuhu');
  assert.equal(info?.country, 'CN');
  assert.deepEqual([...info.tags], ['高山湖泊', '雪山环抱', '环湖草原', '冷水鱼', '冬季蓝冰']);
  assert.equal(info.isCoastal, false, '高山湖泊不沿海');
  assert.equal(info.isHistoric, false);
  assert.equal(cityTagOf('赛里木湖市')?.id, 'sailimuhu', '「市」后缀归一化仍可查');

  const journeyRoot = process.env.JOURNEY_ROOT;
  const journeyCities = journeyRoot
    ? join(journeyRoot, 'src/geo/cities.ts')
    : fileURLToPath(new URL('../../../2026-10-31-11-15-27/coopani-world-journey/src/geo/cities.ts', import.meta.url));
  if (!existsSync(journeyCities)) {
    t.diagnostic('未找到 Journey src/geo/cities.ts（可设 JOURNEY_ROOT 指向 Journey 仓根），跳过跨仓逐城对读');
    t.skip('Journey 仓不可达');
    return;
  }
  const mod = await import(pathToFileURL(journeyCities).href);
  assert.equal(mod.CITIES.length, 267);
  const journeyIds = new Set(mod.CITIES.map((c) => c.id));
  const lifeIds = new Set(Object.values(CITY_TAGS).map((x) => x.id));
  assert.equal(lifeIds.size, 267, 'Life city id 零重复');
  for (const c of mod.CITIES) {
    const x = CITY_TAGS[c.name];
    assert.ok(x, `city-tags 缺少 Journey 城 ${c.name}`);
    assert.equal(x.id, c.id, `${c.name} id`);
    assert.equal(x.country, c.country, `${c.name} country`);
    assert.deepEqual([...x.tags], [...c.tags], `${c.name} tags`);
    assert.equal(x.isCoastal, Boolean(mod.terrainOf(c).sea), `${c.name} isCoastal`);
    assert.equal(x.isHistoric, c.tags.includes('古都') || c.tags.includes('古城'), `${c.name} isHistoric`);
  }
  for (const id of lifeIds) assert.ok(journeyIds.has(id), `Life city-tags 多出 Journey 不存在的城 ${id}`);
});

test('单 42 Life：CITY_SPECIALTIES.length === 582，赛里木湖 2 条专属伴手礼分档与价格', () => {
  assert.equal(CITY_SPECIALTIES.length, 582);
  assert.equal(new Set(CITY_SPECIALTIES.map((s) => s.id)).size, 582, 'id 全局唯一');
  assert.equal(new Set(CITY_SPECIALTIES.map((s) => s.name)).size, 582, '名称全局唯一');
  const own = CITY_SPECIALTIES.filter((s) => s.city === '赛里木湖');
  assert.equal(own.length, 2, '赛里木湖应恰好 2 条专属伴手礼');
  assert.deepEqual(specialtiesForCity('赛里木湖').filter((s) => s.city === '赛里木湖').length, 2);
  for (const sp of own) assert.equal(inferStallCategory(sp.name, false), sp.stallCategory, `品类错位：${sp.name}`);

  const small = own.find((s) => s.name === SMALL.name);
  const large = own.find((s) => s.name === LARGE.name);
  assert.ok(small && large, '两条伴手礼名称必须与 Hub 指导价目录逐字一致');
  assert.equal(small.price, SMALL.price);
  assert.ok(small.price <= 80);
  assert.equal(small.bundleCategory, 'travel_souvenir_small');
  const t0 = T0;
  const stLargeOnly = freshState(t0);
  stLargeOnly.money = { ...stLargeOnly.money, ownCash: 0, allowanceCash: 1000, cash: 1000 };
  const denied = applyBuySpecialty(stLargeOnly, large.name, large.city, t0, undefined, { inTrip: true, tripId: 'sayram' });
  assert.equal(denied.ok, false, '>80 元高价档不得动用零花');

  assert.equal(large.price, LARGE.price);
  assert.ok(large.price > 80);
  assert.equal(large.bundleCategory, 'travel_shopping');
  assert.equal(large.payRule, 'own_only');

  // 自有资金购入：两条都可转售（nonResellable 不为 true），高价档只扣自有资金
  const st = freshState(t0);
  st.money = { ...st.money, ownCash: 300, allowanceCash: 0, cash: 300 };
  for (const sp of [small, large]) {
    const r = applyBuySpecialty(st, sp.name, sp.city, t0);
    assert.equal(r.ok, true, `${sp.name} 自有资金购入失败：${r.reason}`);
    assert.equal(r.account, 'own');
    assert.equal(r.nonResellable, false, `${sp.name} 自有资金购入应可转售`);
    const inst = st.specialties.find((x) => x.catalogId === sp.id);
    assert.ok(inst && inst.charges > 0, `${sp.name} 应进入随身特产`);
    assert.notEqual(inst.nonResellable, true);
  }
  assert.equal(st.money.ownCash, 300 - small.price - large.price);
});

function makeHub() {
  const guides = { [SMALL.name]: { price: SMALL.price, category: 'food' }, [LARGE.name]: { price: LARGE.price, category: 'craft' } };
  const hub = { posts: [], next: 0 };
  const originalFetch = globalThis.fetch;
  const ok = (data, status = 200) => Response.json({ ok: true, data }, { status });
  globalThis.fetch = async (input, init = {}) => {
    const path = new URL(String(input)).pathname;
    const method = String(init.method || 'GET').toUpperCase();
    const body = init.body ? JSON.parse(String(init.body)) : {};
    if (path === '/v1/whale-bank/info') {
      return ok({
        balance: 120, todayBuyUsed: 0, todayBuyLimit: 86, todaySellUsed: 0, todaySellLimit: 120, deposits: [],
        barometer: {
          exchangeRate: 1, buyFeeRate: 0, sellFeeRate: 0.12, marketTaxRate: 0.05,
          depositRates: { d7: 0.015, d30: 0.06 }, cpiIndex: 100, cpiDeltaPct: 0,
          marketTemp: '平稳', yesterdayGmv: 0, yesterdayCount: 0, weekCount: 0,
          circulatingSupply: 1000, centralTreasury: 10000, buybackRatePct: 80,
          updatedAt: T0.toISOString(),
        },
      });
    }
    if (path === '/v1/market/listings' && method === 'POST') {
      hub.posts.push(body);
      const guide = guides[body.itemName] ?? { price: 1, category: body.category };
      return ok({
        id: `lst_sayram_${++hub.next}`, townId: body.townId, itemName: body.itemName, unitPrice: body.unitPrice,
        stockTotal: body.stockTotal, stockLeft: body.stockTotal, status: 'open',
        expiresAt: new Date(T0.getTime() + 72 * 3_600_000).toISOString(),
        guidePrice: guide.price, guideSource: guide.price > 1 ? 'official' : 'unverified', guideVerified: guide.price > 1,
      }, 201);
    }
    if (path === '/v1/market/listings') return ok({ buyerTownId: 'beijing', listings: [], total: 0 });
    if (path === '/v1/market/orders') return ok({ orders: [] });
    if (path === '/v1/market/errands') return ok({ townId: 'beijing', errands: [] });
    if (path === '/v1/inbox/sync') return ok({ events: [], nextAfterId: 0 });
    if (path === '/v1/inbox/ack') return ok({ ackedCount: 0 });
    if (path === '/v1/social/conversations') return ok({ conversations: [] });
    if (path === '/v1/towns/beijing/residents') return ok({ residents: [] });
    if (path === '/v1/towns/beijing') return ok({ id: 'beijing', name: '北京', notice: '', streets: ['前门'], buffs: {}, metaVersion: 1 });
    if (path === '/v1/towns') return ok({ towns: [{ id: 'beijing', name: '北京' }] });
    if (path === '/v1/core/catalog/snapshot') return ok({ version: 1, items: [], jobs: [] });
    if (path === '/v1/shops') return ok({ shops: [] });
    if (path === '/v1/whale-bank/buyback/settle') return ok({ settledCount: 0, totalPayoutWhale: 0, skippedTreasuryLow: 0, auditedCount: 0 });
    if (path === '/v1/core/pets/register') return ok({ petId: 'pet_me', token: 'tok_sayram', displayName: '测试鱼', legacyUid: null });
    return Response.json({ ok: false, error: { code: 'NOT_FOUND', message: path } }, { status: 404 });
  };
  return { hub, restore: () => { globalThis.fetch = originalFetch; } };
}

test('单 42 Life：赛里木湖 2 条伴手礼自有资金购入后可在鱼市以鲸联券挂单，回执官方指导价与目录一致', async (t) => {
  const { hub, restore } = makeHub();
  const dir = mkdtempSync(join(tmpdir(), 'life-sayram-'));
  writeHubAuthAtomic(dir, {
    schema: 1, hubUrl: HUB_URL, petId: 'pet_me', token: 'tok_sayram',
    displayName: '测试鱼', updatedAt: T0.toISOString(),
  });
  const world = new LifeWorld({
    cfg: { ...LIFE_DEFAULTS(), enabled: true, hubUrl: HUB_URL, hubTownId: 'beijing' },
    dataDir: dir, botName: '测试鱼', now: () => T0,
  });
  world.host = {
    log: { trace() {}, debug() {}, info() {}, warn() {}, error() {} },
    pushEvent: async (e) => e,
    pushDeferred() {},
    drainPendingEvents: async () => [],
  };
  t.after(async () => {
    try { await world.stop(); } catch { /* ignore */ }
    restore();
    rmSync(dir, { recursive: true, force: true });
  });

  // 自有资金真实购入两条（非在途），再挂到鱼市
  Object.assign(world.state.money, { ownCash: 300, allowanceCash: 0, cash: 300, walletVersion: 2 });
  const call = (name, args = {}) => world.tools().find((x) => x.name === name).handler(args);
  for (const name of [SMALL.name, LARGE.name]) {
    const r = applyBuySpecialty(world.state, name, '赛里木湖', T0);
    assert.equal(r.ok, true, r.reason);
  }
  world.state.vitals.energy = 80;
  for (const [name, price] of [[SMALL.name, SMALL.price], [LARGE.name, LARGE.price]]) {
    hub.posts.length = 0;
    const out = await call('life_stall', { action: 'post', item: name, price, stock: 1 });
    assert.match(out.text, /摊子挂上鱼市街/, `${name} 挂单失败：${out.text}`);
    assert.equal(hub.posts.length, 1);
    assert.equal(hub.posts[0].itemName, name, '挂单品名须与 Hub 目录逐字一致');
    assert.equal(hub.posts[0].meta.payCurrency, 'whale', '应以鲸联券结算');
    assert.equal(hub.posts[0].meta.sourceKind, 'specialty', '真实库存来源为特产');
    assert.ok(out.text.includes(`官方指导价 ${price} 鲸`), `回执指导价应为 ${price}：${out.text}`);
  }
});
