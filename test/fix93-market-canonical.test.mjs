/**
 * 单 93 ②⑤ Life 侧：按库存实例规范品名/目录标识/数量/品类锁定，
 * 简称仅检索、歧义/ID冲突不扣货，创作标题与广告词分开传，
 * 上架回执给出官方指导价与 72h 托底预估；Hub 规范映射由 Hub 测试覆盖。
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { LifeWorld } from '../src/world.ts';
import { LIFE_DEFAULTS } from '../src/config.ts';
import { writeHubAuthAtomic } from '../src/hub-client.ts';
import { WORKBENCH_RECIPES, addWorkOutputEntry } from '../src/recipes.ts';

const T0 = Date.parse('2026-12-19T04:00:00Z');
const HUB_URL = 'https://hub.fix93.test';

function ok(data, status = 200) {
  return Response.json({ ok: true, data }, { status });
}
function fail(status, code) {
  return Response.json({ ok: false, error: { code, message: code } }, { status });
}

function makeHub() {
  const hub = {
    url: HUB_URL, petId: 'pet_me', token: 'tok_fix93', clockMs: T0,
    posts: [], listings: new Map(), next: 0,
    guideByItem: {
      '软羊毛针织杯垫': { price: 38, category: 'craft' },
      '现烤枣泥核桃酥礼盒': { price: 82, category: 'food' },
    },
  };
  const originalFetch = globalThis.fetch;
  hub.install = () => {
    globalThis.fetch = async (input, init = {}) => {
      const u = new URL(String(input));
      if (u.origin !== hub.url) throw new Error(`unexpected origin ${u.origin}`);
      const path = u.pathname;
      const method = String(init.method || 'GET').toUpperCase();
      const body = init.body ? JSON.parse(String(init.body)) : {};
      if (path === '/v1/whale-bank/info' && method === 'GET') {
        return ok({
          balance: 120, todayBuyUsed: 0, todayBuyLimit: 86, todaySellUsed: 0, todaySellLimit: 120, deposits: [],
          barometer: {
            exchangeRate: 1, buyFeeRate: 0, sellFeeRate: 0.12, marketTaxRate: 0.05,
            depositRates: { d7: 0.015, d30: 0.06 }, cpiIndex: 100, cpiDeltaPct: 0,
            marketTemp: '平稳', yesterdayGmv: 0, yesterdayCount: 0, weekCount: 0,
            circulatingSupply: 1000, centralTreasury: 10000, buybackRatePct: 60,
            updatedAt: new Date(hub.clockMs).toISOString(),
          },
        });
      }
      if (path === '/v1/market/listings' && method === 'POST') {
        hub.posts.push(body);
        const id = `lst_fix93_${++hub.next}`;
        const guide = hub.guideByItem[body.itemName] ?? { price: 1, category: body.category };
        const qty = Math.max(1, Math.round(Number(body.stockTotal) || 1));
        const payoutCents = Math.round((guide.price * qty * 100 * 6000) / 10000);
        const resp = {
          id, townId: body.townId, sellerPetId: hub.petId, side: 'sell',
          category: body.category, itemCode: body.itemCode ?? null, itemName: body.itemName,
          unitPrice: body.unitPrice, stockTotal: body.stockTotal, stockLeft: body.stockTotal,
          status: 'open', expiresAt: new Date(hub.clockMs + 72 * 3_600_000).toISOString(),
          createdAt: new Date(hub.clockMs).toISOString(),
          guidePrice: guide.price,
          guideSource: 'official',
          guideVerified: true,
          buybackEstimate: {
            qty, baseUnitPrice: guide.price, guideSource: 'official', rateBps: 6000, ratePct: 60,
            payoutCents, payoutWhale: payoutCents / 100, treasuryBalanceWhale: 10000,
            treasuryAlertWhale: 500, treasuryBelowAlert: false,
            formula: 'baseUnitPrice × qty × rateBps / 10000，整单舍分至分',
          },
          meta: body.meta ?? {},
        };
        hub.listings.set(id, resp);
        return ok(resp, 201);
      }
      if (path === '/v1/market/listings' && method === 'GET') {
        return ok({ buyerTownId: 'beijing', listings: [], total: 0 });
      }
      if (path === '/v1/market/orders' && method === 'GET') return ok({ orders: [] });
      if (path === '/v1/market/errands' && method === 'GET') return ok({ townId: 'beijing', errands: [] });
      if (path === '/v1/inbox/sync' && method === 'GET') return ok({ events: [], nextAfterId: 0 });
      if (path === '/v1/inbox/ack' && method === 'POST') return ok({ ackedCount: 0 });
      if (path === '/v1/social/conversations' && method === 'GET') return ok({ conversations: [] });
      if (path === '/v1/towns/beijing/residents' && method === 'GET') return ok({ residents: [] });
      if (path === '/v1/towns/beijing' && method === 'GET') {
        return ok({ id: 'beijing', name: '北京', notice: '', streets: ['前门'], buffs: {}, metaVersion: 1 });
      }
      if (path === '/v1/towns' && method === 'GET') return ok({ towns: [{ id: 'beijing', name: '北京' }] });
      if (path === '/v1/core/catalog/snapshot' && method === 'GET') return ok({ version: 1, items: [], jobs: [] });
      if (path === '/v1/shops' && method === 'GET') return ok({ shops: [] });
      if (path === '/v1/whale-bank/buyback/settle' && method === 'POST') {
        return ok({ settledCount: 0, totalPayoutWhale: 0, skippedTreasuryLow: 0, auditedCount: 0 });
      }
      if (path === '/v1/core/pets/register' && method === 'POST') {
        return ok({ petId: hub.petId, token: hub.token, displayName: '测试鱼', legacyUid: null });
      }
      return fail(404, 'NOT_FOUND');
    };
  };
  hub.uninstall = () => { globalThis.fetch = originalFetch; };
  hub.install();
  return hub;
}

function setup(t) {
  const hub = makeHub();
  const dir = mkdtempSync(join(tmpdir(), 'life-fix93-canon-'));
  writeHubAuthAtomic(dir, {
    schema: 1, hubUrl: HUB_URL, petId: hub.petId, token: hub.token,
    displayName: '测试鱼', updatedAt: new Date(T0).toISOString(),
  });
  const world = new LifeWorld({
    cfg: { ...LIFE_DEFAULTS(), enabled: true, hubUrl: HUB_URL, hubTownId: 'beijing' },
    dataDir: dir, botName: '测试鱼', now: () => new Date(T0),
  });
  world.host = {
    log: { trace() {}, debug() {}, info() {}, warn() {}, error() {} },
    pushEvent: async (e) => e,
    pushDeferred() {},
    drainPendingEvents: async () => [],
  };
  world.state.vitals.energy = 80;
  Object.assign(world.state.money, { ownCash: 500, allowanceCash: 0, cash: 500, walletVersion: 2 });
  const call = (name, args = {}) => world.tools().find((x) => x.name === name).handler(args);
  t.after(async () => {
    try { await world.stop(); } catch { /* ignore */ }
    hub.uninstall();
    rmSync(dir, { recursive: true, force: true });
  });
  return { hub, world, call, dir };
}

function addCoaster(world, count = 2, quality = 'good', qualityLabel = '良品') {
  const wb = WORKBENCH_RECIPES.find((w) => w.name === '软羊毛针织杯垫');
  assert.ok(wb, 'fixture: 软羊毛针织杯垫工坊配方必须存在');
  const wo = addWorkOutputEntry(world.state.workOutputs, {
    jobId: wb.id, jobName: wb.stationLabel, domain: wb.domain, name: wb.name,
    quality, qualityLabel, value: 38, createdAt: new Date(T0).toISOString(),
  });
  wo.count = count;
  return { wo, wb };
}

test('② 全名/简称按实际库存锁定规范名+目录标识+品类+数量，回执给出指导价与托底预估', async (t) => {
  const { hub, world, call } = setup(t);
  const { wo, wb } = addCoaster(world, 2);

  const full = await call('life_stall', { action: 'post', item: '软羊毛针织杯垫', price: 25, stock: 2 });
  assert.match(full.text, /摊子挂上鱼市街/);
  assert.equal(hub.posts.length, 1);
  const p1 = hub.posts[0];
  assert.equal(p1.itemName, '软羊毛针织杯垫');
  assert.equal(p1.category, 'craft');
  assert.equal(p1.stockTotal, 2);
  assert.equal(p1.meta.catalogId, wb.id, '目录标识随挂单传给 Hub（可行时供映射核验）');
  assert.equal(world.state.workOutputs.find((x) => x.id === wo.id)?.count ?? 0, 0, '实扣 2 份库存');
  assert.match(full.text, /官方指导价 38 鲸/);
  assert.match(full.text, /72h 未售托底预估：2 份 × 指导价 38 鲸 × 60% = 45\.6 鲸/);

  // 简称「杯垫」仅用于检索：唯一命中后仍用规范名挂单，指导价不再是 1
  addCoaster(world, 2);
  hub.posts.length = 0;
  const abbrev = await call('life_stall', { action: 'post', item: '杯垫', price: 25, stock: 2 });
  assert.match(abbrev.text, /摊子挂上鱼市街/);
  assert.equal(hub.posts.length, 1);
  assert.equal(hub.posts[0].itemName, '软羊毛针织杯垫', '简称必须规范化为实际库存规范名');
  assert.equal(hub.posts[0].meta.catalogId, wb.id);
  assert.match(abbrev.text, /官方指导价 38 鲸/);
});

test('② 创作标题与广告词分开存/传；商品名里夹带「全名+定制」拒绝且不扣货', async (t) => {
  const { hub, world, call } = setup(t);
  const { wo } = addCoaster(world, 2);

  hub.posts.length = 0;
  const titled = await call('life_stall', {
    action: 'post', item: '软羊毛针织杯垫', title: '冬日限定手作', note: '暖手小广告',
    price: 25, stock: 1,
  });
  assert.match(titled.text, /摊子挂上鱼市街/);
  assert.match(titled.text, /创作标题「冬日限定手作」/);
  assert.equal(hub.posts.length, 1);
  assert.equal(hub.posts[0].itemName, '软羊毛针织杯垫');
  assert.equal(hub.posts[0].meta.customTitle, '冬日限定手作');
  assert.equal(hub.posts[0].meta.note, '暖手小广告');
  assert.equal(world.state.workOutputs.find((x) => x.id === wo.id)?.count, 1);

  hub.posts.length = 0;
  const mixed = await call('life_stall', {
    action: 'post', item: '软羊毛针织杯垫定制', price: 25, stock: 1,
  });
  assert.match(mixed.text, /包含额外文字|规范品名|创作标题/);
  assert.doesNotMatch(mixed.text, /摊子挂上鱼市街/);
  assert.equal(hub.posts.length, 0, '夹带标题不得发挂单请求');
  assert.equal(world.state.workOutputs.find((x) => x.id === wo.id)?.count, 1, '拒绝不扣货');
});

test('② 歧义与 workOutputId 冲突不扣货、不落单', async (t) => {
  const { hub, world, call } = setup(t);
  const { wo, wb } = addCoaster(world, 2);
  const otherWb = WORKBENCH_RECIPES.find((w) => w.name === '安哥拉兔绒软围巾');
  assert.ok(otherWb, 'fixture: 安哥拉兔绒软围巾工坊配方必须存在');
  const scarf = addWorkOutputEntry(world.state.workOutputs, {
    jobId: otherWb.id, jobName: otherWb.stationLabel, domain: otherWb.domain, name: otherWb.name,
    quality: 'good', qualityLabel: '良品', value: 76, createdAt: new Date(T0).toISOString(),
  });
  scarf.count = 1;

  // 歧义：杯垫同时对上作品仓杯垫与随身特产芬兰白桦木几何杯垫
  world.state.specialties.push({
    id: 'sp_nordic_coaster', catalogId: 'hel_souv_birch_coaster',
    name: '芬兰白桦木几何杯垫', city: '赫尔辛基', category: 'souvenir',
    charges: 1, stallCategory: 'craft',
  });
  hub.posts.length = 0;
  const ambiguous = await call('life_stall', { action: 'post', item: '杯垫', price: 25, stock: 1 });
  assert.match(ambiguous.text, /歧义|同时对上了多件库存/);
  assert.doesNotMatch(ambiguous.text, /摊子挂上鱼市街/);
  assert.equal(hub.posts.length, 0);
  assert.equal(world.state.workOutputs.find((x) => x.id === wo.id)?.count, 2, '歧义不扣作品仓库存');
  assert.equal(world.state.specialties.find((x) => x.id === 'sp_nordic_coaster')?.charges, 1, '歧义不扣特产库存');

  // 去掉歧义源后，指定作品仓 ID 但名称指向另一件 → ID 冲突拒绝
  world.state.specialties = world.state.specialties.filter((x) => x.id !== 'sp_nordic_coaster');
  hub.posts.length = 0;
  const conflict = await call('life_stall', {
    action: 'post', item: '安哥拉兔绒软围巾', _workOutputId: wo.id, price: 25, stock: 1,
  });
  assert.match(conflict.text, /ID 冲突|不一致|未扣库存/);
  assert.doesNotMatch(conflict.text, /摊子挂上鱼市街/);
  assert.equal(hub.posts.length, 0);
  assert.equal(world.state.workOutputs.find((x) => x.id === wo.id)?.count, 2);
  assert.equal(world.state.workOutputs.find((x) => x.id === scarf.id)?.count, 1);
  assert.equal(scarf.id !== wo.id, true);
  void wb;
});

test('⑤ 真实礼盒链路回归（脱敏）：现烤枣泥核桃酥礼盒 quality common、无 itemCode → 规范名/目录标识/预估 49.2 鲸', async (t) => {
  const { hub, world, call } = setup(t);
  const wo = addWorkOutputEntry(world.state.workOutputs, {
    jobId: 'bakery_assistant', jobName: '烘焙学徒', domain: 'cooking',
    name: '现烤枣泥核桃酥礼盒', quality: 'common', qualityLabel: '普通',
    value: 70, createdAt: new Date(T0).toISOString(),
  });
  wo.count = 1;

  const res = await call('life_stall', { action: 'post', item: '现烤枣泥核桃酥礼盒', price: 70, stock: 1 });
  assert.match(res.text, /摊子挂上鱼市街/);
  assert.equal(hub.posts.length, 1);
  const body = hub.posts[0];
  assert.equal(body.itemName, '现烤枣泥核桃酥礼盒');
  assert.equal(body.category, 'food');
  assert.equal(body.itemCode, undefined, '职业产出无目录编码时不得硬造 itemCode');
  assert.equal(body.meta.catalogId, 'bakery_assistant');
  assert.equal(body.unitPrice, 70);
  assert.match(res.text, /官方指导价 82 鲸（来源：official）/);
  assert.match(res.text, /72h 未售托底预估：1 份 × 指导价 82 鲸 × 60% = 49\.2 鲸/);
  assert.doesNotMatch(res.text, /预估：1 份 × 指导价 (1|70|96) 鲸/);
  assert.equal(world.state.workOutputs.find((x) => x.id === wo.id)?.count ?? 0, 0);
});
