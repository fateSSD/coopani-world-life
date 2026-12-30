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
import { writeHubAuthAtomic, safeStallDisplayName } from '../src/hub-client.ts';
import { WORKBENCH_RECIPES, addWorkOutputEntry } from '../src/recipes.ts';
import { addPantryItem } from '../src/farm.ts';
import { readFileSync } from 'node:fs';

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

/* ---------------- P0 库存错配/身份契约回归（诺艾儿首验退回） ---------------- */

function addPantry(world, item = {}) {
  return addPantryItem(world.state.pantry, {
    itemId: item.itemId ?? 'scallion',
    kind: item.kind ?? 'herb',
    name: item.name ?? '香葱与罗勒',
    qty: item.qty ?? 1,
    origin: item.origin ?? 'home-grown',
    unitCost: item.unitCost ?? 3,
    freshVeg: item.freshVeg ?? true,
    acquiredAt: new Date(T0).toISOString(),
    ...(item.quality ? { quality: item.quality, qualityLabel: item.qualityLabel ?? ({ common: '普通', good: '良品', fine: '精品', exquisite: '臻品' })[item.quality] } : {}),
  });
}

test('P0 仅有香葱与罗勒不得冒挂「精选特级鲜百合礼盒」；错配零扣、零 POST', async (t) => {
  const { hub, world, call } = setup(t);
  addPantry(world, { itemId: 'scallion', name: '香葱与罗勒', qty: 1 });
  const moneyBefore = world.state.money.ownCash;
  const energyBefore = world.state.vitals.energy;
  hub.posts.length = 0;
  const res = await call('life_stall', { action: 'post', item: '精选特级鲜百合礼盒', price: 40, stock: 1 });
  assert.match(res.text, /库存里没有可售的规范品「精选特级鲜百合礼盒」/);
  assert.match(res.text, /不能拿别的存货顶数|本次未扣库存/);
  assert.doesNotMatch(res.text, /摊子挂上鱼市街/);
  assert.equal(hub.posts.length, 0, '错配不得发起任何挂单 POST');
  assert.equal(world.state.pantry.find((p) => p.name === '香葱与罗勒')?.qty, 1, '不得扣走香葱顶数');
  assert.equal(world.state.workOutputs?.length ?? 0, 0);
  assert.equal(world.state.money.ownCash, moneyBefore);
  assert.equal(world.state.vitals.energy, energyBefore);
});

test('P0 软绵羊毛不得冒「精品秋剪羊毛」；同 wool 一普一精不得混挂两精品', async (t) => {
  const { hub, world, call } = setup(t);
  addPantry(world, { itemId: 'wool', kind: 'craft_mat', name: '软绵羊毛', qty: 1, origin: 'ranch', freshVeg: false, quality: 'good', qualityLabel: '良品' });
  hub.posts.length = 0;
  const mismatch = await call('life_stall', { action: 'post', item: '精品秋剪羊毛', price: 29, stock: 1, category: 'produce' });
  assert.match(mismatch.text, /库存里没有可售的规范品「精品秋剪羊毛」/);
  assert.equal(hub.posts.length, 0);
  assert.equal(world.state.pantry.find((p) => p.name === '软绵羊毛')?.qty, 1);

  // 同 itemId=wool 但名称为规范 精品秋剪羊毛：一普一精两批各 1 份，不能合并挂 2 份
  addPantry(world, { itemId: 'wool', kind: 'craft_mat', name: '精品秋剪羊毛', qty: 1, origin: 'ranch', freshVeg: false, quality: 'common', qualityLabel: '普通' });
  addPantry(world, { itemId: 'wool', kind: 'craft_mat', name: '精品秋剪羊毛', qty: 1, origin: 'ranch', freshVeg: false, quality: 'fine', qualityLabel: '精品' });
  hub.posts.length = 0;
  const mixed = await call('life_stall', { action: 'post', item: '精品秋剪羊毛', price: 29, stock: 2, category: 'produce' });
  assert.match(mixed.text, /不同品质|单一品质|库存不足|品牌/);
  assert.equal(hub.posts.length, 0, '不同品质批次不得混挂成一摊');
  assert.equal(world.state.pantry.filter((p) => p.name === '精品秋剪羊毛').reduce((s, p) => s + p.qty, 0), 2, '两个批次都不得被扣');
  assert.equal(world.state.pantry.find((p) => p.name === '软绵羊毛')?.qty, 1);
});

test('P0 workOutputId 公开契约：schema/参数/提示一致，锁具体批次与品质；无 ID 多批次拒绝', async (t) => {
  const { hub, world, call } = setup(t);
  const tool = world.tools().find((x) => x.name === 'life_stall');
  assert.ok(tool.parameters.properties.workOutputId, 'life_stall 工具 schema 必须公开声明 workOutputId');
  assert.equal(tool.parameters.properties.workOutputId.type, 'string');
  const desc = readFileSync(new URL('../describe.json', import.meta.url), 'utf8');
  assert.match(desc, /"workOutputId"/, 'describe.json 契约同步声明 workOutputId');

  const good = addWorkOutputEntry(world.state.workOutputs, {
    jobId: 'bakery_assistant', jobName: '烘焙学徒', domain: 'cooking',
    name: '现烤枣泥核桃酥礼盒', quality: 'good', qualityLabel: '良品',
    value: 70, createdAt: new Date(T0).toISOString(),
  });
  good.count = 1;
  const fine = addWorkOutputEntry(world.state.workOutputs, {
    jobId: 'bakery_assistant', jobName: '烘焙学徒', domain: 'cooking',
    name: '现烤枣泥核桃酥礼盒', quality: 'fine', qualityLabel: '精品',
    value: 82, createdAt: new Date(T0).toISOString(),
  });
  fine.count = 1;
  assert.notEqual(good.id, fine.id);

  hub.posts.length = 0;
  const noId = await call('life_stall', { action: 'post', item: '现烤枣泥核桃酥礼盒', price: 70, stock: 1 });
  assert.match(noId.text, /2 个可售批次|workOutputId/);
  assert.equal(hub.posts.length, 0);
  assert.equal(world.state.workOutputs.find((w) => w.id === good.id)?.count, 1);
  assert.equal(world.state.workOutputs.find((w) => w.id === fine.id)?.count, 1);

  // 用公开 workOutputId（非内部 _workOutputId）精确锁良品批次
  const chosen = await call('life_stall', {
    action: 'post', item: '现烤枣泥核桃酥礼盒', price: 70, stock: 1, workOutputId: good.id,
  });
  assert.match(chosen.text, /摊子挂上鱼市街/);
  assert.equal(hub.posts.length, 1);
  assert.equal(hub.posts[0].itemName, '现烤枣泥核桃酥礼盒');
  assert.equal(hub.posts[0].meta.quality, 'good', '锁具体批次品质，不串到精品批次');
  assert.equal(world.state.workOutputs.find((w) => w.id === good.id)?.count ?? 0, 0);
  assert.equal(world.state.workOutputs.find((w) => w.id === fine.id)?.count, 1, '另一品质批次不得被扣');

  // 数量超过指定批次库存→零扣零 POST
  hub.posts.length = 0;
  const over = await call('life_stall', {
    action: 'post', item: '现烤枣泥核桃酥礼盒', price: 70, stock: 2, workOutputId: good.id,
  });
  assert.doesNotMatch(over.text, /摊子挂上鱼市街/);
  assert.match(over.text, /库存|批次|成品|不足/);
  assert.equal(hub.posts.length, 0);
  assert.equal(world.state.workOutputs.find((w) => w.id === fine.id)?.count, 1);
});

test('P0 旧 wo 型内部 ID 安全回退不直显；面板同源兜底', () => {
  assert.equal(safeStallDisplayName('wo-tea-exq'), '未命名手作');
  assert.equal(safeStallDisplayName('wo_abc123'), '未命名手作');
  assert.equal(safeStallDisplayName('123e4567-e89b-12d3-a456-426614174000'), '未命名手作');
  assert.equal(safeStallDisplayName(''), '未命名手作');
  assert.equal(safeStallDisplayName('软羊毛针织杯垫'), '软羊毛针织杯垫');
  const panel = readFileSync(new URL('../web/panel-3.17.1-cdcaefce3fb7.js', import.meta.url), 'utf8');
  assert.match(panel, /function safeStallDisplayName/);
  assert.match(panel, /safeStallDisplayName\(st\.item\)/);
});
