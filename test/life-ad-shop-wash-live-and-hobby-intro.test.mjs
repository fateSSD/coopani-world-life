/**
 * 单 40 · v3.8.0 三项生产修复验收（判据 6 招贴 + 5 五维 + 6 爱好引导）。
 * 全部纯单仓可测：联机路径打桩 fetch，面板走无头 DOM，零真实网络。
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, writeFileSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { LIFE_DEFAULTS, lifeConfigGroups } from '../src/config.ts';
import { LifeWorld, LIFE_DESCRIBE } from '../src/world.ts';
// 三期（career_phase3）默认关闭：既有 26 工具契约按关闭态比对
const DESCRIBE_TOOLS_DLC3_OFF = LIFE_DESCRIBE.tools.filter((t) => t.optionalDlc !== 'career_phase3');
import { writeHubAuthAtomic, hubListFishShops } from '../src/hub-client.ts';
import {
  freshState, advance, snapshot, applyAct,
  effectiveActivityVitalRatesPerSec, effectiveSleepVitalRatesPerSec, DECAY_PER_HOUR, SLEEP_DECAY_PER_HOUR,
  resolveSleepArbitrationSlice,
} from '../src/state.ts';
import { readWhaleLedger } from '../src/ledger.ts';
import { computeAdFee, adCoveredCap } from '../src/street-ads.ts';

const T0 = Date.parse('2026-12-21T04:00:00Z');
const ok = (data, status = 200) => Response.json({ ok: true, data }, { status });
const fail = (status, code, message = code) => Response.json({ ok: false, error: { code, message } }, { status });
const near = (a, b, eps = 1e-6) => assert.ok(Math.abs(a - b) <= eps, `${a} ≈ ${b} (eps=${eps})`);

function estTokens(s) {
  let nonAscii = 0, ascii = 0;
  for (const ch of s) ch.codePointAt(0) > 0x7f ? nonAscii++ : ascii++;
  return Math.round(nonAscii * 0.7 + ascii * 0.28);
}
const payloadOf = (tools) => JSON.stringify(
  tools.map((t) => ({ name: t.name, description: t.description, parameters: t.parameters })),
);
const budgetCfg = (extra = {}) => ({
  ...LIFE_DEFAULTS(), enabled: true, dlcEstateEnabled: true,
  hubUrl: 'https://hub.example.test', imageEnabled: true, diaryEnabled: true,
  allowModelManageMedia: false, ...extra,
});

/* ------------------------------------------------------------------ *
 * 招贴：Hub fetch 桩
 * ------------------------------------------------------------------ */
function makeHub() {
  const hub = {
    url: 'https://ad-shop.hub.invalid', petId: 'pet_me', token: 'tok_life',
    listings: [], shops: [], campaignPosts: [], calls: [],
    malformedShops: false, listingTruncated: false, listingFails: false, shopFails: false,
  };
  const listingView = (l) => ({
    id: l.id, townId: 'lanzhou-reedpond', townName: '兰州·芦花塘',
    sellerPetId: l.sellerPetId ?? hub.petId, sellerName: l.sellerName ?? '测试鱼',
    isMine: (l.sellerPetId ?? hub.petId) === hub.petId,
    category: 'food', itemCode: null, isSpecialty: false,
    itemName: l.itemName, unitPrice: l.unitPrice, stockTotal: l.stockLeft,
    stockLeft: l.stockLeft, isCrossTown: false, estimatedShippingFee: 0,
    effects: {}, meta: { payCurrency: 'whale', quality: 'good' },
    createdAt: new Date(T0).toISOString(),
    expiresAt: new Date(T0 + 2 * 86_400_000).toISOString(),
  });
  const campaignOf = (body, itemName, stock, unit) => ({
    id: `ad_${hub.campaignPosts.length + 1}`, adId: `ad_${hub.campaignPosts.length + 1}`,
    townId: 'lanzhou-reedpond', tier: body.tier, scope: body.tier,
    targetKind: body.targetKind, targetId: body.targetId, sellerPetId: hub.petId,
    itemTemplateId: 'tpl', itemName, quality: 'good', qualityLabel: '良品',
    slogan: String(body.slogan ?? ''), currency: 'whale', feePaid: computeAdFee(body.tier, unit * stock, 0),
    coveredStock: stock, coveredCap: adCoveredCap(stock), adCoveredSoldTotal: 0,
    initialListPrice: unit, refPrice: unit, currentUnitPrice: unit, currentStock: stock,
    markupPct: 0, effectiveMultiplier: 1, circuitBroken: false, meltdown: false,
    remainingMs: 86_400_000, expiresAt: new Date(T0 + 86_400_000).toISOString(),
    createdAt: new Date(T0).toISOString(), stats: {}, status: 'active',
  });
  const originalFetch = globalThis.fetch;
  hub.install = () => {
    globalThis.fetch = async (input, init = {}) => {
      const u = new URL(String(input));
      if (u.origin !== hub.url) throw new Error(`unexpected origin ${u.origin}`);
      const path = u.pathname;
      const method = String(init.method || 'GET').toUpperCase();
      const body = init.body ? JSON.parse(String(init.body)) : {};
      const mine = u.searchParams.get('mine') === '1';
      hub.calls.push({ method, path, mine, body });
      if (path === '/v1/whale-bank/info' && method === 'GET') {
        return ok({ balance: 100, deposits: [], barometer: { marketTemp: '平稳', buybackRatePct: 2 } });
      }
      if (path === '/v1/ads/board' && method === 'GET') {
        return ok({ capabilities: { streetAds: true, couponRedeem: true, adCurrency: 'whale' },
          townId: 'lanzhou-reedpond', serverTime: new Date(T0).toISOString(), ads: [], coupons: [] });
      }
      if (path === '/v1/ads/campaigns' && method === 'POST') {
        hub.campaignPosts.push(body);
        let itemName = '未知货品', stock = 1, unit = 10;
        if (body.targetKind === 'listing') {
          const l = hub.listings.find((x) => x.id === body.targetId);
          if (l) { itemName = l.itemName; stock = l.stockLeft; unit = l.unitPrice; }
        } else {
          for (const s of hub.shops) {
            const it = (s.items ?? []).find((x) => x.id === body.targetId);
            if (it) { itemName = it.itemName; stock = it.stock; unit = it.unitPrice; break; }
          }
        }
        return ok(campaignOf(body, itemName, stock, unit), 201);
      }
      if (path === '/v1/market/listings' && method === 'GET') {
        if (hub.listingFails) return fail(500, 'SERVER_ERROR', '市场接口挂了');
        const all = hub.listings.map(listingView);
        const rows = mine ? all.filter((x) => x.isMine) : all;
        return ok({ buyerTownId: 'lanzhou-reedpond', total: hub.listingTruncated ? 999 : rows.length, listings: rows });
      }
      if (path === '/v1/shops' && method === 'GET') {
        if (hub.shopFails) return fail(500, 'SERVER_ERROR', '小店接口挂了');
        if (hub.malformedShops) return ok({ shops: 'not-an-array' });
        return ok({ shops: mine ? hub.shops.filter((s) => s.ownerPetId === hub.petId) : hub.shops });
      }
      if (path === '/v1/towns/lanzhou-reedpond' && method === 'GET') {
        return ok({ id: 'lanzhou-reedpond', name: '兰州·芦花塘', streets: ['南滨河路'], buffs: {}, metaVersion: 2 });
      }
      if (path === '/v1/towns' && method === 'GET') return ok({ towns: [{ id: 'lanzhou-reedpond', name: '兰州·芦花塘' }] });
      if (path === '/v1/core/catalog/snapshot' && method === 'GET') return ok({ version: 1, items: [], jobs: [] });
      if (path === '/v1/inbox/sync' && method === 'GET') return ok({ events: [], nextAfterId: 0 });
      if (method === 'GET') return ok({});
      return ok({});
    };
  };
  hub.uninstall = () => { globalThis.fetch = originalFetch; };
  hub.install();
  return hub;
}

function makeAdWorld(t, hub, opts = {}) {
  const dir = mkdtempSync(join(tmpdir(), 'life-ad-shop-'));
  t.after(() => { try { rmSync(dir, { recursive: true, force: true }); } catch { /* ignore */ } });
  writeHubAuthAtomic(dir, {
    schema: 1, hubUrl: hub.url, petId: hub.petId, token: hub.token,
    displayName: '测试鱼', updatedAt: new Date(T0).toISOString(),
  });
  const world = new LifeWorld({
    cfg: { ...LIFE_DEFAULTS(), enabled: true, hubUrl: hub.url, hubTownId: 'lanzhou-reedpond' },
    dataDir: dir, botName: '测试鱼', now: () => new Date(T0),
  });
  world.host = {
    log: { trace() {}, debug() {}, info() {}, warn() {}, error() {} },
    pushEvent: async (e) => ({ ...e, cursor: 1 }),
    pushDeferred: () => {},
    store: {}, drainPendingEvents: async () => [],
  };
  world.log = world.host.log;
  if (opts.setup) opts.setup(world, dir);
  const call = (args = {}) => world.tools().find((x) => x.name === 'life_stall')
    .handler({ action: 'ad_post', tier: 'chalkboard', slogan: '现烙门钉肉饼香', ...args });
  return { world, dir, call };
}

const shop = (over = {}) => ({
  id: 'shp_me', ownerPetId: 'pet_me', ownerName: '测试鱼', townId: 'lanzhou-reedpond',
  shopType: 'restaurant', shopTypeName: '餐馆', sizeTier: 'small', maxSlots: 8, name: '自家小店',
  status: 'open', starRating: 0, starExp: 0, visitCount: 0, myStampCount: 0,
  isRegular: false, items: [...(over.items ?? [])], ...over,
});
const item = (id, itemName, over = {}) => ({
  id, shopId: 'shp_me', itemName, itemKind: 'main_meal', quality: 'good',
  unitPrice: 18, stock: 4, ...over,
});

/* ------------------------------ 招贴 ① ------------------------------ */
test('招贴①：自家小店在售按名命中 shop_item 并回传 shi_；显式 target_kind / shi_ / lst_ 精准命中；非法 target_kind 零扣款', async (t) => {
  const hub = makeHub();
  t.after(() => hub.uninstall());
  hub.shops = [shop({ items: [item('shi_bing', '现烙门钉肉饼', { unitPrice: 20, stock: 3 })] })];
  hub.listings = [{ id: 'lst_cha', itemName: '安神茶包', unitPrice: 12, stockLeft: 5 }];
  const { call } = makeAdWorld(t, hub);

  // 按名命中自家小店（无 target_kind、无前缀）——旧实现会锁死 listing 并拒单。
  const byName = await call({ stall_id: '现烙门钉肉饼' });
  assert.match(byName.text, /招贴挂上了/);
  assert.equal(hub.campaignPosts.length, 1);
  assert.equal(hub.campaignPosts[0].targetKind, 'shop_item');
  assert.equal(hub.campaignPosts[0].targetId, 'shi_bing');

  // 显式 target_kind=shop_item + shi_ 前缀
  hub.campaignPosts.length = 0;
  const byKind = await call({ stall_id: 'shi_bing', target_kind: 'shop_item' });
  assert.match(byKind.text, /招贴挂上了/);
  assert.equal(hub.campaignPosts[0].targetId, 'shi_bing');
  assert.equal(hub.campaignPosts[0].targetKind, 'shop_item');

  // lst_ 精准命中摊位
  hub.campaignPosts.length = 0;
  const byLst = await call({ stall_id: 'lst_cha' });
  assert.match(byLst.text, /招贴挂上了/);
  assert.equal(hub.campaignPosts[0].targetKind, 'listing');
  assert.equal(hub.campaignPosts[0].targetId, 'lst_cha');

  // 非法 target_kind：零 POST、零扣款
  const bad = await call({ stall_id: '现烙门钉肉饼', target_kind: 'bogus' });
  assert.match(bad.text, /target_kind/);
  assert.match(bad.text, /未扣款未投广/);
  assert.equal(hub.campaignPosts.length, 1, '非法 target_kind 必须零新增投广 POST');
});

/* ------------------------------ 招贴 ② ------------------------------ */
test('招贴②：同分支多条同名与跨分支同名均严拒零扣款并列出全部候选 id', async (t) => {
  const hub = makeHub();
  t.after(() => hub.uninstall());
  const { call } = makeAdWorld(t, hub);

  // 同分支（摊位）两条同名
  hub.listings = [
    { id: 'lst_a', itemName: '现烙门钉肉饼', unitPrice: 12, stockLeft: 3 },
    { id: 'lst_b', itemName: '现烙门钉肉饼', unitPrice: 12, stockLeft: 3 },
  ];
  hub.shops = [];
  const dualStall = await call({ stall_id: '现烙门钉肉饼' });
  assert.match(dualStall.text, /共命中 2 条/);
  assert.match(dualStall.text, /lst_a/);
  assert.match(dualStall.text, /lst_b/);
  assert.match(dualStall.text, /target_kind|精确 stall_id/);
  assert.equal(hub.campaignPosts.length, 0);

  // 同分支（自家小店）两条同名
  hub.listings = [];
  hub.shops = [shop({ items: [item('shi_a', '现烙门钉肉饼'), item('shi_b', '现烙门钉肉饼')] })];
  const dualShop = await call({ stall_id: '现烙门钉肉饼', target_kind: 'shop_item' });
  assert.match(dualShop.text, /共命中 2 条/);
  assert.match(dualShop.text, /shi_a/);
  assert.match(dualShop.text, /shi_b/);
  assert.equal(hub.campaignPosts.length, 0);

  // 跨分支同名（一摊一店）
  hub.listings = [{ id: 'lst_x', itemName: '同名货', unitPrice: 12, stockLeft: 2 }];
  hub.shops = [shop({ items: [item('shi_x', '同名货')] })];
  const cross = await call({ stall_id: '同名货' });
  assert.match(cross.text, /共命中 2 条/);
  assert.match(cross.text, /lst_x/);
  assert.match(cross.text, /shi_x/);
  assert.equal(hub.campaignPosts.length, 0, '歧义必须零扣款零投广');
});

/* ------------------------------ 招贴 ③ ------------------------------ */
test('招贴③：shops 畸形返回 {ok:false,incomplete:true}；摊位截断/失败与小店失败均整次中止零扣款', async (t) => {
  const hub = makeHub();
  t.after(() => hub.uninstall());
  // 直接验证 hubListFishShops 不静默吞畸形 shops
  hub.malformedShops = true;
  const malformed = await hubListFishShops(hub.url, hub.token, {}, 100);
  assert.equal(malformed.ok, false);
  assert.equal(malformed.incomplete, true);
  assert.deepEqual(malformed.shops, []);
  assert.equal(malformed.reason, 'INVALID_SHOPS_PAYLOAD');

  hub.malformedShops = false;
  hub.shops = [shop({ items: [item('shi_bing', '现烙门钉肉饼')] })];
  const { call } = makeAdWorld(t, hub);
  hub.malformedShops = true;
  const badShop = await call({ stall_id: '现烙门钉肉饼', target_kind: 'shop_item' });
  assert.match(badShop.text, /残缺|中止|未扣款未投广/);
  assert.equal(hub.campaignPosts.length, 0);

  // 摊位截断：complete=false 必须整次拒扣
  hub.malformedShops = false;
  hub.listingTruncated = true;
  hub.listings = [{ id: 'lst_cha', itemName: '安神茶包', unitPrice: 12, stockLeft: 3 }];
  const truncated = await call({ stall_id: '安神茶包', target_kind: 'listing' });
  assert.match(truncated.text, /残缺|中止|未扣款未投广/);
  assert.equal(hub.campaignPosts.length, 0);

  // 小店请求失败
  hub.listingTruncated = false;
  hub.shopFails = true;
  const failedShop = await call({ stall_id: '现烙门钉肉饼', target_kind: 'shop_item' });
  assert.match(failedShop.text, /残缺|中止|未扣款未投广/);
  assert.equal(hub.campaignPosts.length, 0);
});

/* ------------------------------ 招贴 ④ ------------------------------ */
test('招贴④：他人小店不命中；歇业/售罄据实报错；两分支空时据实说明并给出两种合法用法', async (t) => {
  const hub = makeHub();
  t.after(() => hub.uninstall());
  const { call } = makeAdWorld(t, hub);

  // 他人小店同名：绝不命中
  hub.shops = [shop({ id: 'shp_other', ownerPetId: 'pet_other', items: [item('shi_other', '现烙门钉肉饼')] })];
  const other = await call({ stall_id: '现烙门钉肉饼', target_kind: 'shop_item' });
  assert.match(other.text, /未在自家小店在售货架查到/);
  assert.equal(hub.campaignPosts.length, 0);

  // 自家小店歇业
  hub.shops = [shop({ status: 'hibernating', items: [item('shi_hib', '现烙门钉肉饼')] })];
  const closed = await call({ stall_id: '现烙门钉肉饼', target_kind: 'shop_item' });
  assert.match(closed.text, /小店未营业|未营业/);
  assert.equal(hub.campaignPosts.length, 0);

  // 售罄
  hub.shops = [shop({ items: [item('shi_oos', '现烙门钉肉饼', { stock: 0 })] })];
  const soldout = await call({ stall_id: '现烙门钉肉饼', target_kind: 'shop_item' });
  assert.match(soldout.text, /售罄/);
  assert.equal(hub.campaignPosts.length, 0);

  // 两分支均空
  hub.shops = [];
  hub.listings = [];
  const empty = await call({ stall_id: '根本不存在的货' });
  assert.match(empty.text, /未在你的在售摊位或自家小店在售货架查到/);
  assert.match(empty.text, /下架|售罄|名称不符/);
  assert.match(empty.text, /lst_/);
  assert.match(empty.text, /shi_|target_kind/);
  assert.equal(hub.campaignPosts.length, 0);
});

/* ------------------------------ 招贴 ⑤ ------------------------------ */
test('招贴⑤：预算门禁 OFF_18<=15380 / ON_23<=20000·6500tok / describe 1:1 / ENV_PROMPT 0 字节 / market-revival 断言同步', () => {
  const off = new LifeWorld({ cfg: budgetCfg({ dlcCompanionEnabled: false }), dataDir: mkdtempSync(join(tmpdir(), 'life-ad-off-')), botName: '大肥鱼' }).tools();
  assert.equal(off.length, 18);
  const offP = payloadOf(off);
  assert.ok(offP.length <= 15_380, `OFF_18 chars 超标：${offP.length}`);

  const on = new LifeWorld({ cfg: budgetCfg({ dlcCompanionEnabled: true }), dataDir: mkdtempSync(join(tmpdir(), 'life-ad-on-')), botName: '大肥鱼' }).tools();
  assert.equal(on.length, 23);
  const onP = payloadOf(on);
  assert.ok(onP.length <= 20_000, `ON_23 chars 超标：${onP.length}`);
  assert.ok(estTokens(onP) <= 6_500, `ON_23 tok 超标：${estTokens(onP)}`);

  const all = new LifeWorld({ cfg: budgetCfg({ dlcCompanionEnabled: true, allowModelManageMedia: true }), dataDir: mkdtempSync(join(tmpdir(), 'life-ad-all-')), botName: '大肥鱼' }).tools();
  assert.equal(all.length, 26);
  assert.equal(DESCRIBE_TOOLS_DLC3_OFF.length, all.length);
  for (let i = 0; i < all.length; i += 1) {
    assert.equal(DESCRIBE_TOOLS_DLC3_OFF[i].name, all[i].name);
    assert.deepEqual(DESCRIBE_TOOLS_DLC3_OFF[i].parameters, all[i].parameters, `${all[i].name} parameters 不同步`);
  }
  const stall = DESCRIBE_TOOLS_DLC3_OFF.find((t) => t.name === 'life_stall');
  assert.deepEqual(stall.parameters.properties.target_kind, {
    type: 'string', enum: ['listing', 'shop_item'], description: 'ad_post目标(摊位/小店)',
  });
  assert.equal(stall.parameters.properties.stall_id.description, 'ad_post/delist/reprice/shop 摊位或小店货品 id/名。');

  const envDiff = execFileSync('git', ['diff', '--', 'ENV_PROMPT.md'], { encoding: 'utf8' });
  assert.equal(envDiff, '', 'ENV_PROMPT.md 必须 0 字节 diff');
  const revival = readFileSync(new URL('./market-revival.test.mjs', import.meta.url), 'utf8');
  assert.ok(revival.includes("'ad_post/delist/reprice/shop 摊位或小店货品 id/名。'"), 'market-revival 字面断言需同步');
  assert.ok(revival.includes("find((t) => t.name === 'life_buy').parameters.properties.action.description, '操作类型'"), 'L280 不得改动');
});

/* ------------------------------ 招贴 ⑥ ------------------------------ */
test('招贴⑥：显式 target_kind 只查对应分支；lst_/shi_ 前缀收窄；两分支完整查询互不降级', async (t) => {
  const hub = makeHub();
  t.after(() => hub.uninstall());
  hub.listings = [{ id: 'lst_cha', itemName: '安神茶包', unitPrice: 12, stockLeft: 5 }];
  hub.shops = [shop({ items: [item('shi_bing', '现烙门钉肉饼')] })];
  const { call } = makeAdWorld(t, hub);

  hub.calls.length = 0;
  await call({ stall_id: '安神茶包', target_kind: 'listing' });
  assert.ok(hub.calls.some((c) => c.path === '/v1/market/listings' && c.mine), 'listing 必须查 mine 摊位');
  assert.equal(hub.calls.some((c) => c.path === '/v1/shops'), false, 'listing 不得查小店分支');

  hub.calls.length = 0;
  await call({ stall_id: 'shi_bing', target_kind: 'shop_item' });
  assert.ok(hub.calls.some((c) => c.path === '/v1/shops' && c.mine), 'shop_item 必须查 mine:true 自家小店');
  assert.equal(hub.calls.some((c) => c.path === '/v1/market/listings'), false, 'shop_item 不得查摊位分支');

  hub.calls.length = 0;
  await call({ stall_id: '无前缀同名货' });
  // 两分支都查：即便没命中也必须完整查完（不降级猜）
  assert.ok(hub.calls.some((c) => c.path === '/v1/market/listings'), '无 target_kind 应查摊位');
  assert.ok(hub.calls.some((c) => c.path === '/v1/shops'), '无 target_kind 应查自家小店');
});

/* ------------------------------------------------------------------ *
 * 五维实时净速
 * ------------------------------------------------------------------ */
test('五维①：wash/sleep 及宿醉/熬夜/心情倍率下 rates 与 advance 实际净速一致(<1e-6)，且与 vitalsExact/snapshotAtMs 同刻对齐', async () => {
  const now = new Date('2026-12-21T12:00:00Z');
  const s = freshState(now);
  s.conditions.push({ id: 'hangover', until: new Date(now.getTime() + 3_600_000).toISOString(), text: '宿醉' });
  s.conditions.push({ id: 'sleep_deprived', until: new Date(now.getTime() + 3_600_000).toISOString(), text: '熬夜' });
  s.activity = {
    kind: 'act', id: 'paint', label: '作画', from: new Date(now.getTime() - 60_000).toISOString(),
    until: new Date(now.getTime() + 29 * 60_000).toISOString(), minutes: 30,
    perMin: { fun: 0.9, clean: 1.1, energy: -0.2, food: -DECAY_PER_HOUR.food / 60 },
  };
  const rates = effectiveActivityVitalRatesPerSec(s, s.activity, now);
  const direct = snapshot(s, now, undefined, undefined, { strictHome: true });
  for (const k of ['food', 'energy', 'clean', 'fun', 'social']) {
    near(direct.activity.vitalRatesPerSec[k], rates[k], 1e-9);
  }
  const before = { ...s.vitals };
  advance(s, new Date(now.getTime() + 1000), { strictHome: true });
  for (const k of ['food', 'energy', 'clean', 'fun', 'social']) near(s.vitals[k] - before[k], rates[k], 1e-6);

  // 睡眠同源（含居家卧室加成）
  const sn = new Date('2026-12-21T23:00:00Z');
  const ss = freshState(sn);
  ss.asleepFrom = new Date(sn.getTime() - 3_600_000).toISOString();
  ss.asleepUntil = new Date(sn.getTime() + 7 * 3_600_000).toISOString();
  const sleepRates = effectiveSleepVitalRatesPerSec(ss, sn, { ext: { phase: 'home', strictHome: true }, atHomeTown: true });
  const sleepSnap = snapshot(ss, sn, undefined, { phase: 'home' }, { strictHome: true });
  for (const k of ['food', 'energy', 'clean', 'fun', 'social']) {
    near(sleepSnap.asleep.vitalRatesPerSec[k], sleepRates[k], 1e-9);
  }
  const sb = { ...ss.vitals };
  advance(ss, new Date(sn.getTime() + 1000), { phase: 'home', strictHome: true });
  for (const k of ['food', 'energy', 'clean', 'fun', 'social']) near(ss.vitals[k] - sb[k], sleepRates[k], 1e-6);

  // 面板同刻字段
  const w = new LifeWorld({ cfg: { ...LIFE_DEFAULTS(), enabled: true, dlcCompanionEnabled: false }, dataDir: mkdtempSync(join(tmpdir(), 'life-vital-panel-')), botName: '大肥鱼', now: () => now });
  const snap = await w.panelInvoke('now', 'snapshot', []);
  assert.equal(snap.snapshotAtMs, now.getTime());
  for (const k of ['food', 'energy', 'clean', 'fun', 'social']) {
    assert.ok(Number.isFinite(snap.vitalsExact[k]));
    near(snap.vitalsExact[k], snap.vitals[k].value, 0.5);
  }
});

/* ---------------- 招贴⑦：双向残缺零扣款（等价探针） ---------------- */
test('招贴⑦：摊位 data={} / 自家店 items 缺失 / isMine 字符串 false 均零 POST 零鲸账；正常仅扣一次', async (t) => {
  const run = async (mode) => {
    const hub = makeHub();
    t.after(() => hub.uninstall());
    hub.listings = [{ id: 'lst_1', itemName: '饼', stockLeft: 4, unitPrice: 22 }];
    hub.shops = [shop({ items: [item('shi_1', '饼')] })];
    const f = globalThis.fetch;
    globalThis.fetch = async (u, o) => {
      const s = String(u);
      if (mode === 'missingListings' && s.includes('/market/listings')) return ok({});
      if (mode === 'missingItems' && s.includes('/shops')) return ok({ shops: [{ ...shop({}), items: undefined }] });
      if (mode === 'nullItems' && s.includes('/shops')) return ok({ shops: [{ ...shop({}), items: null }] });
      if (mode === 'isMineStringFalse' && s.includes('/market/listings')) {
        return ok({ total: 1, listings: [{
          id: 'lst_1', townId: 'lanzhou-reedpond', townName: '兰州·芦花塘', sellerPetId: 'other',
          sellerName: '他人', isMine: 'false', itemName: '饼', unitPrice: 22, stockLeft: 4,
          stockTotal: 4, expiresAt: new Date(T0 + 86_400_000).toISOString(),
        }] });
      }
      return f(u, o);
    };
    const { call, dir } = makeAdWorld(t, hub);
    const res = await call({ stall_id: '饼' });
    assert.match(res.text, /残缺|中止|未扣款未投广/, `${mode} 应整次拒绝`);
    assert.equal(hub.campaignPosts.length, 0, `${mode} 必须零 POST`);
    assert.equal(readWhaleLedger(dir).length, 0, `${mode} 必须零鲸账`);
  };
  for (const mode of ['missingListings', 'missingItems', 'nullItems', 'isMineStringFalse']) await run(mode);

  // 正常：同名自家店货恰好一条，按名命中并只扣一次
  const hub = makeHub();
  t.after(() => hub.uninstall());
  hub.listings = [];
  hub.shops = [shop({ items: [item('shi_1', '饼')] })];
  const { call, dir } = makeAdWorld(t, hub);
  const res = await call({ stall_id: '饼' });
  assert.match(res.text, /招贴挂上了/);
  assert.equal(hub.campaignPosts.length, 1);
  assert.equal(hub.campaignPosts[0].targetId, 'shi_1');
  assert.equal(readWhaleLedger(dir).length, 1, '正常路径只扣一次鲸账');
});

/* ------------- 招贴⑧：归属矛盾 / 旧服缺省 isMine / 数值与分页严验 ------------- */
test('招贴⑧：归属矛盾、旧服缺 isMine、stock=null、total=bad、分页漂移均零 POST 零鲸账；正常仅 1 POST', async (t) => {
  const rowOf = (hub, id, itemName, over = {}) => ({
    id, townId: 'lanzhou-reedpond', townName: '兰州·芦花塘', sellerName: '测试鱼',
    sellerPetId: hub.petId, isMine: true, itemName, unitPrice: 18, stockLeft: 6,
    category: 'food', expiresAt: new Date(T0 + 86_400_000).toISOString(), meta: {}, ...over,
  });
  const expectReject = async (mode, wrap) => {
    const hub = makeHub();
    t.after(() => hub.uninstall());
    hub.shops = [shop({ items: [item('shi_1', '饼')] })];
    const f = globalThis.fetch;
    globalThis.fetch = async (u, o) => {
      const s = String(u);
      if (s.includes('/market/listings') || s.includes('/shops')) {
        const r = wrap ? wrap(s, hub, f) : null;
        if (r) return r;
      }
      return f(u, o);
    };
    const { call, dir } = makeAdWorld(t, hub);
    const res = await call({ stall_id: '饼' });
    assert.match(res.text, /残缺|中止|矛盾|PAGINATION|INVALID|未扣款未投广/, `${mode} 应整次拒绝：${res.text}`);
    assert.equal(hub.campaignPosts.length, 0, `${mode} 必须零 POST`);
    assert.equal(readWhaleLedger(dir).length, 0, `${mode} 必须零鲸账`);
  };

  // 1) 归属矛盾：isMine=true 但 sellerPetId=他人 → 整次拒绝
  await expectReject('conflict', (s, hub) => s.includes('/market/listings')
    ? ok({ total: 1, listings: [rowOf(hub, 'lst_x', '饼', { sellerPetId: 'other' })] }) : null);
  // 1b) 反向矛盾：isMine=false 但 sellerPetId=本人 → 整次拒绝
  await expectReject('conflictOwnFalse', (s, hub) => s.includes('/market/listings')
    ? ok({ total: 1, listings: [rowOf(hub, 'lst_x', '饼', { isMine: false })] }) : null);
  // 2) 旧服缺省 isMine（sellerPetId=本鱼）→ 按本人归属计入同支/跨支歧义 → 拒
  await expectReject('missingMine', (s, hub) => s.includes('/market/listings')
    ? ok({ total: 1, listings: [rowOf(hub, 'lst_x', '饼', { isMine: undefined })] }) : null);
  // 3) 自家店 items[].stock=null → 数值严验拒绝
  await expectReject('nullStock', (s, hub) => s.includes('/shops')
    ? ok({ shops: [shop({ items: [item('shi_1', '饼'), { ...item('shi_2', '饼'), stock: null }] })] }) : null);
  // 4) 显式 total='bad' → 拒绝而非当缺省
  await expectReject('totalBad', (s) => s.includes('/market/listings')
    ? ok({ total: 'bad', listings: [] }) : null);
  // 5) 分页漂移：首页 200/total=201，次页空/total=0 → 拒绝
  await expectReject('shrink', (s, hub) => {
    if (!s.includes('/market/listings')) return null;
    const url = new URL(s);
    const offset = Number(url.searchParams.get('offset') || 0);
    if (offset === 0) {
      return ok({ total: 201, listings: Array.from({ length: 200 }, (_, i) => rowOf(hub, `lst_${i}`, `无关${i}`, { stockLeft: 1 })) });
    }
    return ok({ total: 0, listings: [] });
  });

  // good：正常仅 1 POST / 1 鲸账
  const hub = makeHub();
  t.after(() => hub.uninstall());
  hub.shops = [shop({ items: [item('shi_1', '饼')] })];
  const { call, dir } = makeAdWorld(t, hub);
  const res = await call({ stall_id: '饼' });
  assert.match(res.text, /招贴挂上了/);
  assert.equal(hub.campaignPosts.length, 1);
  assert.equal(readWhaleLedger(dir).length, 1);
});

/* -------- 招贴⑨：旧服忽略 mine 时重复/超额/显式 null/空串 total -------- */
test('招贴⑨：旧服忽略 mine 时 dup/over/nil/blank 均零 POST 零鲸账；稳定 200+1 分页仍 1 POST', async (t) => {
  const own = (hub, id, name, over = {}) => ({
    id, townId: 'lanzhou-reedpond', townName: '兰州·芦花塘', sellerName: '测试鱼',
    sellerPetId: hub.petId, isMine: true, itemName: name, unitPrice: 18, stockLeft: 6,
    expiresAt: new Date(T0 + 86_400_000).toISOString(), meta: {}, ...over,
  });
  const expectReject = async (mode, wrap) => {
    const hub = makeHub();
    t.after(() => hub.uninstall());
    hub.shops = [shop({ items: [item('shi_1', '茶')] })];
    const f = globalThis.fetch;
    globalThis.fetch = async (u, o) => {
      if (String(u).includes('/market/listings')) {
        const r = wrap(String(u), hub);
        if (r) return r;
      }
      return f(u, o);
    };
    const { call, dir } = makeAdWorld(t, hub);
    const res = await call({ stall_id: '茶' });
    assert.match(res.text, /残缺|中止|INVALID|未扣款未投广/, `${mode} 应拒绝：${res.text}`);
    assert.equal(hub.campaignPosts.length, 0, `${mode} 必须零 POST`);
    assert.equal(readWhaleLedger(dir).length, 0, `${mode} 必须零鲸账`);
  };
  const other = (hub) => ({ ...own(hub, 'lst_o', '别家茶'), isMine: false, sellerPetId: 'other' });

  // dup：total=2 但同一他人 ID 重复两行（唯一数 1）
  await expectReject('dup', (s, hub) => ok({ total: 2, listings: [other(hub), other(hub)] }));
  // over：total=0 却有一行
  await expectReject('over', (s, hub) => ok({ total: 0, listings: [other(hub)] }));
  // nil：空列表显式 total=null
  await expectReject('nil', () => ok({ total: null, listings: [] }));
  // blank：空列表显式 total=''
  await expectReject('blank', () => ok({ total: '', listings: [] }));

  // stable：200+1 稳定分页各页 total=201 → 仅 1 POST / 1 鲸账
  const hub = makeHub();
  t.after(() => hub.uninstall());
  hub.shops = [shop({ items: [item('shi_1', '茶')] })];
  const f = globalThis.fetch;
  globalThis.fetch = async (u, o) => {
    const s = String(u);
    if (s.includes('/market/listings')) {
      const url = new URL(s);
      const offset = Number(url.searchParams.get('offset') || 0);
      if (offset === 0) return ok({ total: 201, listings: Array.from({ length: 200 }, (_, i) => own(hub, `lst_${i}`, `无关${i}`)) });
      return ok({ total: 201, listings: [own(hub, 'lst_x', '末项')] });
    }
    return f(u, o);
  };
  const { call, dir } = makeAdWorld(t, hub);
  const res = await call({ stall_id: '茶' });
  assert.match(res.text, /招贴挂上了/);
  assert.equal(hub.campaignPosts.length, 1);
  assert.equal(readWhaleLedger(dir).length, 1);
});

/* ------------------- 睡眠仲裁同源（P1 / 非 P1） ------------------- */
const sleepState = (now, session, decor = []) => {
  const s = freshState(now);
  const from = now.getTime() - 3_600_000;
  s.asleepFrom = new Date(from).toISOString();
  s.asleepUntil = new Date(now.getTime() + 7 * 3_600_000).toISOString();
  s.sleepSessionId = session;
  for (const id of decor) {
    s.homeDecor.ownedIds.push(id);
    /* 居家被动只认已摆放条目（computeHomePassiveBonuses 遍历 placed）。 */
    s.homeDecor.placed[id.startsWith('bd_bed_') ? 'bedroom.furniture' : 'bedroom.appliance'] = id;
  }
  return { s, from };
};
const compareSleepRates = (opts) => {
  const { now, phase, strictHome, journeySleep, hotelTier, modeId, decor = [], session = 'sess_x' } = opts;
  const { s } = sleepState(now, session, decor);
  const city = { phase, ...(modeId ? { modeId } : {}) };
  const snap = snapshot(s, now, undefined, city, { strictHome, journeySleep, hotelTier });
  assert.ok(snap.asleep, `${opts.label}: 应在睡眠中`);
  const rates = snap.asleep.vitalRatesPerSec;
  const before = { ...s.vitals };
  advance(s, new Date(now.getTime() + 1000), {
    phase, strictHome, hotelTier, journeySleep, ...(modeId ? { modeId } : {}),
  });
  for (const k of ['food', 'energy', 'clean', 'fun', 'social']) {
    near(s.vitals[k] - before[k], rates[k], 1e-6);
  }
  return rates;
};

test('五维①-a：旅途睡眠 P1 生效时 snapshot.asleep.vitalRatesPerSec 与 advance() 完全同源（<1e-6，居家卧室加成被 P1 归零）', () => {
  const now = new Date('2026-12-21T23:00:00Z');
  const { s, from } = sleepState(now, 'sess_p1', ['bd_bed_whale', 'bd_ac_sleep']);
  const slice = {
    active: true, sleepSessionId: 'sess_p1', sleepTag: 'sleep_travel', roomTypeId: 'comfort_king',
    startedAtMs: from, expiresAtMs: from + 14 * 3_600_000,
  };
  const journeySleep = { phase: 'traveling', travelSleepSlice: slice, roomTypeId: 'comfort_king' };
  const arb = resolveSleepArbitrationSlice(
    s, { ...journeySleep, appliedSleepSessionIds: s.appliedSleepRecoverySessionIds ?? [] }, now.getTime(),
  );
  assert.equal(arb.level, 'P1_travel');
  assert.equal(arb.applyHomeBedBonus, false, 'P1 必须强制关闭居家卧室加成');
  const rates = compareSleepRates({
    label: 'P1 旅途睡眠', now, phase: 'traveling', strictHome: false, modeId: 'hsr',
    journeySleep, decor: ['bd_bed_whale', 'bd_ac_sleep'], session: 'sess_p1',
  });
  // 卧室加成确已归零：P1 下的 clean 净速等于「无卧室家具」的居家倍率基线（HOME_TIER_RELIEF，不叠加 nightDecayRelief）。
  assert.ok(rates.clean < 0, 'P1 下清爽仍按睡眠衰减为负');
});

test('五维①-b：非 P1（无有效 travelSleepSlice / 住店 hotel）与居家卧室加成三情形均与 advance() 误差 <1e-6', () => {
  const now = new Date('2026-12-21T23:00:00Z');
  // ① 旅途中但无有效 slice：P1 不成立
  compareSleepRates({
    label: '旅途无 slice', now, phase: 'traveling', strictHome: false, modeId: 'hsr',
    journeySleep: { phase: 'traveling', travelSleepSlice: null, roomTypeId: null },
  });
  // ② 住店（view 房型）：P1 不成立，hotelSleepBonus 与房型 relief 必须与 advance 同源
  compareSleepRates({
    label: '住店 view', now, phase: 'staying', strictHome: false, hotelTier: 'view',
    journeySleep: { phase: 'staying', travelSleepSlice: null, roomTypeId: null },
  });
  // ③ 居家睡眠且带卧室家具：P2 生效，nightDecayRelief 必须参与净速
  const homeRates = compareSleepRates({
    label: '居家卧室', now, phase: 'home', strictHome: true,
    journeySleep: { phase: 'home', travelSleepSlice: null, roomTypeId: null },
    decor: ['bd_bed_whale', 'bd_ac_sleep'],
  });
  const { s, from } = sleepState(now, 'sess_plain', []);
  const plain = snapshot(s, now, undefined, { phase: 'home' }, {
    strictHome: true, journeySleep: { phase: 'home', travelSleepSlice: null, roomTypeId: null },
  });
  assert.ok(homeRates.clean > plain.asleep.vitalRatesPerSec.clean, '居家卧室加成应让清爽衰减更慢（净速更大）');
  assert.ok(Number.isFinite(from));
});

/* ---------------- 街道倍率：panelSnapshot 同源透传 ---------------- */
test('五维①-c：街道正/负倍率经 panelSnapshot 透传，wash 与 sleep 展示净速与 advance 实结 <1e-6（居家/住店）', async () => {
  const now = new Date('2026-12-21T12:00:00Z');
  const mk = (cfg = {}) => new LifeWorld({
    cfg: { ...LIFE_DEFAULTS(), enabled: true, weatherMode: 'builtin', ...cfg },
    dataDir: mkdtempSync(join(tmpdir(), 'life-street-rate-')), botName: '大肥鱼', now: () => now,
  });

  // ① 居家皋兰路 clean +10：洗澡展示净速必须等于 advance 实结，且高于无街道
  const w = mk();
  const s = freshState(now);
  s.vitals = { food: 50, energy: 40, clean: 20, fun: 50, social: 50 };
  w.state = s;
  w.state.street = '皋兰路';
  applyAct(w.state, 'wash', now);
  const mods = w.currentStreetMods();
  assert.equal(mods?.clean, 10, '皋兰路 clean 倍率必须为 +10');
  const snap = await w.panelInvoke('now', 'snapshot', []);
  const rates = snap.activity.vitalRatesPerSec;
  const before = { ...s.vitals };
  advance(s, new Date(now.getTime() + 1000), { phase: 'home', strictHome: true, streetMods: mods });
  for (const k of ['food', 'energy', 'clean', 'fun', 'social']) near(s.vitals[k] - before[k], rates[k], 1e-6);
  assert.ok(rates.clean > 0.03055, `正街道倍率应抬高 clean 净速，实际 ${rates.clean}`);
  const noStreet = effectiveActivityVitalRatesPerSec(s, s.activity, now);
  assert.ok(rates.clean > noStreet.clean, '皋兰路 clean 净速应高于无街道');

  // ② 负街道倍率 social -10：直接给 snapshot 传 streetMods，对照 advance
  const s2 = freshState(now);
  s2.vitals = { food: 50, energy: 40, clean: 50, fun: 50, social: 20 };
  s2.activity = {
    kind: 'act', id: 'chat', label: '闲聊', from: now.toISOString(),
    until: new Date(now.getTime() + 20 * 60_000).toISOString(), minutes: 20,
    perMin: { social: 0.9, fun: 0.2 },
  };
  const negMods = { social: -10 };
  const snap2 = snapshot(s2, now, undefined, { phase: 'home' }, { strictHome: true, streetMods: negMods });
  const rates2 = snap2.activity.vitalRatesPerSec;
  const before2 = { ...s2.vitals };
  advance(s2, new Date(now.getTime() + 1000), { phase: 'home', strictHome: true, streetMods: negMods });
  for (const k of ['food', 'energy', 'clean', 'fun', 'social']) near(s2.vitals[k] - before2[k], rates2[k], 1e-6);
  assert.ok(rates2.social < 0.9 / 60, `负街道倍率应压低 social 净速，实际 ${rates2.social}`);

  // ③ 居家睡眠 clean +10：snapshot 净速与 advance 实结一致
  const s3 = freshState(now);
  s3.asleepFrom = new Date(now.getTime() - 3_600_000).toISOString();
  s3.asleepUntil = new Date(now.getTime() + 7 * 3_600_000).toISOString();
  const sleepSnap = snapshot(s3, now, undefined, { phase: 'home' }, {
    strictHome: true, streetMods: mods, journeySleep: { phase: 'home', travelSleepSlice: null, roomTypeId: null },
  });
  const sleepRates = sleepSnap.asleep.vitalRatesPerSec;
  const before3 = { ...s3.vitals };
  advance(s3, new Date(now.getTime() + 1000), { phase: 'home', strictHome: true, streetMods: mods });
  for (const k of ['food', 'energy', 'clean', 'fun', 'social']) near(s3.vitals[k] - before3[k], sleepRates[k], 1e-6);
  assert.ok(sleepRates.clean > -SLEEP_DECAY_PER_HOUR.clean / 3600, '正街道倍率应让睡眠清爽衰减更慢');

  // ④ 住店：街道倍率必须被 atHomeTown 过滤掉，与 advance（无 streetMods）一致
  const s4 = freshState(now);
  s4.vitals = { food: 50, energy: 40, clean: 20, fun: 50, social: 50 };
  applyAct(s4, 'wash', now);
  const staySnap = snapshot(s4, now, undefined, { phase: 'staying', modeId: 'hsr' }, {
    strictHome: false, streetMods: mods, hotelTier: 'view',
  });
  const stayRates = staySnap.activity.vitalRatesPerSec;
  const before4 = { ...s4.vitals };
  advance(s4, new Date(now.getTime() + 1000), { phase: 'staying', strictHome: false, hotelTier: 'view' });
  for (const k of ['food', 'energy', 'clean', 'fun', 'social']) near(s4.vitals[k] - before4[k], stayRates[k], 1e-6);
  assert.equal(stayRates.clean, effectiveActivityVitalRatesPerSec(s4, s4.activity, now).clean, '住店不得叠加居家街道加成');
});

/* ------------------------- 无头 DOM 工具 ------------------------- */
function makeDom() {
  class Node {
    constructor(tag = 'div') {
      this.tagName = String(tag).toUpperCase(); this.children = []; this.parentNode = null;
      this.attrs = {}; this.style = {}; this.className = ''; this.hidden = false;
      this._text = ''; this.listeners = {}; this.ownerDocument = null;
    }
    setAttribute(k, v) { this.attrs[k] = String(v); }
    getAttribute(k) { return this.attrs[k] ?? null; }
    append(...nodes) {
      for (const n of nodes) {
        if (n === null || n === undefined) continue;
        if (typeof n === 'string' || typeof n === 'number') {
          const t = new Node('#text'); t._text = String(n); this.children.push(t);
        } else { n.parentNode = this; this.children.push(n); }
      }
    }
    querySelector(sel) { return this.querySelectorAll(sel)[0] ?? null; }
    querySelectorAll(sel) {
      const m = /^\[([^\]=]+)(?:=["']?([^\]"']*)["']?)?\]$/.exec(sel);
      const out = [];
      const walk = (n) => {
        for (const c of n.children ?? []) {
          if (c.tagName === '#text') continue;
          if (m && c.getAttribute(m[1]) !== null && (m[2] === undefined || c.getAttribute(m[1]) === m[2])) out.push(c);
          else if (sel === '.fill' && c.className?.includes?.('fill')) out.push(c);
          else if (sel === '.n' && c.className === 'n') out.push(c);
          walk(c);
        }
      };
      walk(this);
      return out;
    }
    addEventListener() {}
    set innerHTML(v) { this.children = []; this._text = String(v ?? ''); }
    get innerHTML() { return this.textContent; }
    set textContent(v) { this.children = []; this._text = String(v ?? ''); }
    get textContent() { return this._text + this.children.map((c) => c.textContent).join(''); }
  }
  const doc = { head: new Node('head'), body: new Node('body'), createElement: (t) => new Node(t) };
  doc.head.ownerDocument = doc; doc.body.ownerDocument = doc;
  return { doc, Node };
}
function makeTimers() {
  const timers = [];
  let next = 1;
  return {
    timeout: (fn, ms) => { timers.push({ id: next, fn, ms, dead: false }); return next++; },
    clearTimeout: (id) => { const t = timers.find((x) => x.id === id); if (t) t.dead = true; },
    fire: (ms) => { for (const t of [...timers]) if (!t.dead && t.ms === ms) { t.dead = true; t.fn(); } },
    pending: () => timers.filter((t) => !t.dead).length,
  };
}
function vitalRow(doc, key, value) {
  const row = doc.createElement('div');
  row.setAttribute('data-live-vital', key);
  const fill = doc.createElement('div'); fill.className = 'fill';
  const num = doc.createElement('span'); num.className = 'n'; num.textContent = String(value);
  row.append(fill, num);
  return { row, fill, num };
}

test('五维②：无头 DOM bindLiveTicker 在 10s/60s 按净速平滑推进 clean 数值与进度条', async (t) => {
  const prevNow = Date.now;
  const timers = makeTimers();
  try {
    const { doc } = makeDom();
    const { row, fill, num } = vitalRow(doc, 'clean', 20);
    const root = doc.createElement('div'); root.append(row);
    const header = doc.createElement('div');
    const bar = doc.createElement('div');
    bar.setAttribute('data-live-type', 'act');
    bar.setAttribute('data-live-until', new Date(T0 + 120_000).toISOString());
    bar.setAttribute('data-live-from', new Date(T0).toISOString());
    const info = doc.createElement('span'); info.className = 'lf-live-info'; bar.append(info);
    header.append(bar);
    const base = T0;
    Date.now = () => base;
    const snap = {
      activity: { until: new Date(T0 + 120_000).toISOString(), vitalRatesPerSec: { clean: 0.1 } },
      vitalsExact: { clean: 20 }, snapshotAtMs: base,
    };
    const mod = await import(`../web/panel-3.17.1-cdcaefce3fb7.js?live=${Date.now()}`);
    const pulse = mod.bindLiveTicker({ root, timeout: timers.timeout, clearTimeout: timers.clearTimeout, invoke: async () => snap }, header, () => snap, () => {});
    pulse();
    assert.equal(num.textContent, '20');

    Date.now = () => base + 10_000;
    timers.fire(1000);
    assert.equal(num.textContent, '21');
    assert.ok(parseFloat(fill.style.width) > 20);

    Date.now = () => base + 60_000;
    timers.fire(1000);
    assert.equal(num.textContent, '26');
    assert.ok(parseFloat(fill.style.width) > 25);
    pulse.dispose();
  } finally {
    Date.now = prevNow;
  }
});

/* 真实活动条 + 可控 20s Promise：不手填 seq、不直接调 applySync。 */
function liveSyncFixture(suffix, untilMs, invoke, onFinished = () => {}) {
  return (async () => {
    const prevNow = Date.now;
    const timers = makeTimers();
    const { doc } = makeDom();
    const { row, num, fill } = vitalRow(doc, 'clean', 20);
    const root = doc.createElement('div'); root.append(row);
    const header = doc.createElement('div');
    const bar = doc.createElement('div');
    bar.setAttribute('data-live-type', 'act');
    bar.setAttribute('data-live-from', new Date(T0).toISOString());
    bar.setAttribute('data-live-until', new Date(untilMs).toISOString());
    header.append(bar);
    const snap = {
      activity: { until: new Date(untilMs).toISOString(), vitalRatesPerSec: { clean: 0.1 } },
      vitalsExact: { clean: 20 }, snapshotAtMs: T0,
    };
    const mod = await import(`../web/panel-3.17.1-cdcaefce3fb7.js?${suffix}=${Date.now()}`);
    const pulse = mod.bindLiveTicker({
      root, timeout: timers.timeout, clearTimeout: timers.clearTimeout, invoke,
    }, header, () => snap, onFinished);
    return { prevNow, timers, snap, pulse, num, fill };
  })();
}
const flush = async () => { await Promise.resolve(); await Promise.resolve(); await Promise.resolve(); };
const freshSnap = (base, atMs, clean) => ({
  activity: base.activity, asleep: null, vitalsExact: { clean }, snapshotAtMs: atMs,
});

test('五维③：真实 20s 定时链单在途；await 才解锁；旧时点响应不覆盖新基点', async (t) => {
  const resolvers = [];
  const f = await liveSyncFixture('sync', T0 + 120_000, () => new Promise((r) => resolvers.push(r)));
  const { prevNow, timers, snap, pulse } = f;
  try {
    Date.now = () => T0;
    pulse();
    // req#1 发出后 await 未结束：再触发 20s 不得并发重入
    timers.fire(20_000);
    assert.equal(resolvers.length, 1);
    timers.fire(20_000);
    assert.equal(resolvers.length, 1, 'await 期间不得并发发第二个请求');
    resolvers[0](freshSnap(snap, T0 + 20_000, 20.611));
    await flush();
    assert.equal(snap.snapshotAtMs, T0 + 20_000);
    assert.equal(snap.vitalsExact.clean, 20.611);

    // req#2 建立 40s/21.222 新基点
    timers.fire(20_000);
    assert.equal(resolvers.length, 2);
    resolvers[1](freshSnap(snap, T0 + 40_000, 21.222));
    await flush();
    assert.equal(snap.snapshotAtMs, T0 + 40_000);

    // 旧时点（20s）响应迟到：不得回滚到 20s/20.611
    timers.fire(20_000);
    assert.equal(resolvers.length, 3);
    resolvers[2](freshSnap(snap, T0 + 20_000, 20.611));
    await flush();
    assert.equal(snap.snapshotAtMs, T0 + 40_000, '旧时点响应绝不能覆盖新基点');
    assert.equal(snap.vitalsExact.clean, 21.222);
    pulse.dispose();
  } finally {
    Date.now = prevNow;
  }
});

test('五维④：动作到期与 unmount 同停两类计时器，迟到回执不写不重挂', async (t) => {
  const resolvers = [];
  let finished = 0;
  const f = await liveSyncFixture('stop', T0 + 30_000, () => new Promise((r) => resolvers.push(r)), () => { finished += 1; });
  const { prevNow, timers, snap, pulse, num } = f;
  try {
    Date.now = () => T0;
    pulse();
    assert.ok(timers.pending() >= 2, '活动期间应有 1s 与 20s 两类计时器');
    timers.fire(20_000);
    assert.equal(resolvers.length, 1);
    // 到期：1s 秒表触发 onFinished
    Date.now = () => T0 + 60_000;
    timers.fire(1_000);
    assert.equal(num.textContent, '23', '外推停在动作到期的 30 秒（+3）');
    assert.equal(finished, 1);
    assert.equal(timers.pending(), 0, '到期必须同时清掉两类计时器');
    // 迟到回执：epoch 已换代次，既不写入也不重挂
    resolvers[0](freshSnap(snap, T0 + 20_000, 40));
    await flush();
    assert.equal(snap.vitalsExact.clean, 20, '迟到回执不得写入');
    assert.equal(timers.pending(), 0, '迟到回执不得重挂计时器');
    for (let i = 0; i < 4; i += 1) timers.fire(20_000);
    assert.equal(resolvers.length, 1, '到期后不再发新请求');
    pulse.dispose();
    assert.doesNotThrow(() => timers.fire(1_000));
  } finally {
    Date.now = prevNow;
  }
});

test('五维④-b：同毫秒 cancel+study 替换后，旧 20s 洗澡回执不得把面板改回 wash', async () => {
  const prevNow = Date.now;
  const timers = makeTimers();
  try {
    const now = new Date(T0);
    const w = new LifeWorld({
      cfg: { ...LIFE_DEFAULTS(), enabled: true, weatherMode: 'builtin' },
      dataDir: mkdtempSync(join(tmpdir(), 'life-swap-')), botName: '鱼', now: () => new Date(T0),
    });
    w.state = freshState(now);
    w.state.street = '';
    w.state.vitals.clean = 20;
    applyAct(w.state, 'wash', now);
    const washSnap = await w.panelInvoke('now', 'snapshot', []);
    assert.equal(washSnap.activity.id, 'wash');
    Date.now = () => T0;
    // 同毫秒取消洗澡并开始学习
    assert.equal(applyAct(w.state, 'cancel', now).ok, true);
    assert.equal(applyAct(w.state, 'study', now).ok, true);
    const studySnap = await w.panelInvoke('now', 'snapshot', []);
    assert.equal(studySnap.activity.id, 'study');
    assert.equal(studySnap.snapshotAtMs, washSnap.snapshotAtMs, '边界：同毫秒快照');

    const { doc } = makeDom();
    const root = doc.createElement('div');
    const header = doc.createElement('div');
    const bar = doc.createElement('div');
    bar.setAttribute('data-live-type', 'act');
    bar.setAttribute('data-live-from', washSnap.activity.from);
    bar.setAttribute('data-live-until', washSnap.activity.until);
    header.append(bar);
    const resolvers = [];
    let current = washSnap;
    const mod = await import(`../web/panel-3.17.1-cdcaefce3fb7.js?swap=${Date.now()}`);
    const pulse = mod.bindLiveTicker({
      root, timeout: timers.timeout, clearTimeout: timers.clearTimeout,
      invoke: () => new Promise((r) => resolvers.push(r)),
    }, header, () => current, () => {});
    pulse();
    timers.fire(20_000);
    assert.equal(resolvers.length, 1, '旧 20s 请求在途');

    // 替换活动：render 产出新快照对象并再次 pulse
    current = studySnap;
    bar.setAttribute('data-live-from', studySnap.activity.from);
    bar.setAttribute('data-live-until', studySnap.activity.until);
    pulse();
    // 旧洗澡回执迟到
    resolvers[0](washSnap);
    await flush();
    assert.equal(current, studySnap);
    assert.equal(current.activity.id, 'study', '旧回执不得把面板改回 wash');
    pulse.dispose();
  } finally {
    Date.now = prevNow;
  }
});

test('五维④-c：旧请求跨活动长期未决时换代释放 inFlight，新活动同步不被饿死', async () => {
  const prevNow = Date.now;
  const timers = makeTimers();
  try {
    const now = new Date(T0);
    const w = new LifeWorld({
      cfg: { ...LIFE_DEFAULTS(), enabled: true, weatherMode: 'builtin' },
      dataDir: mkdtempSync(join(tmpdir(), 'life-inflight-')), botName: '鱼', now: () => new Date(T0),
    });
    w.state = freshState(now);
    w.state.street = '';
    applyAct(w.state, 'wash', now);
    const washSnap = await w.panelInvoke('now', 'snapshot', []);
    Date.now = () => T0;
    applyAct(w.state, 'cancel', now);
    applyAct(w.state, 'study', now);
    const studySnap = await w.panelInvoke('now', 'snapshot', []);
    const { doc } = makeDom();
    const root = doc.createElement('div');
    const header = doc.createElement('div');
    const bar = doc.createElement('div');
    bar.setAttribute('data-live-type', 'act');
    bar.setAttribute('data-live-from', washSnap.activity.from);
    bar.setAttribute('data-live-until', washSnap.activity.until);
    header.append(bar);
    const resolvers = [];
    let current = washSnap;
    const mod = await import(`../web/panel-3.17.1-cdcaefce3fb7.js?inflight=${Date.now()}`);
    const pulse = mod.bindLiveTicker({
      root, timeout: timers.timeout, clearTimeout: timers.clearTimeout,
      invoke: () => new Promise((r) => resolvers.push(r)),
    }, header, () => current, () => {});
    pulse();
    timers.fire(20_000);
    assert.equal(resolvers.length, 1);
    // 换活动（旧请求永不结算）
    current = studySnap;
    bar.setAttribute('data-live-from', studySnap.activity.from);
    bar.setAttribute('data-live-until', studySnap.activity.until);
    pulse();
    // 新活动应在下一个 20s 周期独立发请求，即便旧请求仍悬挂
    for (let i = 0; i < 3; i += 1) {
      timers.fire(20_000);
      if (resolvers.length >= 2) break;
    }
    assert.equal(resolvers.length, 2, '换代必须释放 inFlight 并按新活动独立调度');
    // 新请求回执生效
    resolvers[1](studySnap);
    await flush();
    assert.equal(current.activity.id, 'study');
    pulse.dispose();
  } finally {
    Date.now = prevNow;
  }
});

test('五维④-d：首次 pulse 即已到期时不再挂秒表或同步（expiredMount 0 定时器）', async () => {
  const prevNow = Date.now;
  const timers = makeTimers();
  try {
    const { doc } = makeDom();
    const root = doc.createElement('div');
    const header = doc.createElement('div');
    const bar = doc.createElement('div');
    bar.setAttribute('data-live-type', 'act');
    bar.setAttribute('data-live-from', new Date(T0 - 1_800_000).toISOString());
    bar.setAttribute('data-live-until', new Date(T0 - 1000).toISOString());
    header.append(bar);
    const snap = {
      activity: {
        kind: 'act', id: 'wash', from: new Date(T0 - 1_800_000).toISOString(),
        until: new Date(T0 - 1000).toISOString(), vitalRatesPerSec: { clean: 0.1 },
      },
      asleep: null, vitalsExact: { clean: 20 }, snapshotAtMs: T0 - 2_000,
    };
    const resolvers = [];
    Date.now = () => T0;
    const mod = await import(`../web/panel-3.17.1-cdcaefce3fb7.js?expiredmount=${Date.now()}`);
    const pulse = mod.bindLiveTicker({
      root, timeout: timers.timeout, clearTimeout: timers.clearTimeout,
      invoke: () => new Promise((r) => resolvers.push(r)),
    }, header, () => snap, () => {});
    pulse();
    assert.equal(timers.pending(), 0, '首次挂载即到期不得留下秒表/同步定时器');
    assert.equal(resolvers.length, 0, '不得为已到期活动发起同步');
    pulse.dispose();
  } finally {
    Date.now = prevNow;
  }
});

test('五维⑤：node --check 通过且顶栏净恢复提示零英文键名泄露', async () => {
  const src = readFileSync(new URL('../web/panel-3.17.1-cdcaefce3fb7.js', import.meta.url), 'utf8');
  assert.match(src, /data-live-vital/);
  assert.match(src, /clamp100\(exact \+ elapsedSec/);
  assert.match(src, /VITAL_CN/);
  assert.match(src, /净恢复/);
  assert.doesNotMatch(src, /净恢复[^\n]*(food|clean|energy|fun|social)\b/);
  const { execFileSync: ex } = await import('node:child_process');
  ex(process.execPath, ['--check', new URL('../web/panel-3.17.1-cdcaefce3fb7.js', import.meta.url).pathname.replace(/^\/(\w:)/, '$1')], { stdio: 'ignore' });
});

/* ------------------------------------------------------------------ *
 * 爱好引导跨机触达
 * ------------------------------------------------------------------ */
function hobbyHost(opts = {}) {
  const deferred = [];
  const pushed = [];
  const warns = [];
  const host = {
    deferred, pushed, warns,
    log: { trace() {}, debug() {}, info() {}, warn: (m) => warns.push(String(m)), error() {} },
    pushEvent: opts.pushEvent ?? (async (e) => ({ ...e, cursor: pushed.length + 1 })),
    store: {}, drainPendingEvents: async () => [],
  };
  if (!opts.legacy) host.pushDeferred = opts.pushDeferred ?? ((spec) => { deferred.push({ spec }); });
  return host;
}
async function hobbyWorld(t, opts = {}) {
  const dir = mkdtempSync(join(tmpdir(), 'life-hobby-intro-'));
  t.after(() => { try { rmSync(dir, { recursive: true, force: true }); } catch { /* ignore */ } });
  const now = new Date('2026-12-21T10:00:00Z');
  if (opts.journey) writeFileSync(join(dir, 'journey-public.json'), JSON.stringify(opts.journey), 'utf8');
  const world = new LifeWorld({
    cfg: { ...LIFE_DEFAULTS(), enabled: true, dlcCompanionEnabled: true, weatherMode: 'builtin', ...(opts.cfg ?? {}) },
    dataDir: dir, botName: '大肥鱼', now: () => now,
  });
  const host = opts.host ?? hobbyHost({ legacy: opts.legacy, pushEvent: opts.pushEvent });
  await world.start(host);
  return { world, host, dir, now };
}
const introCount = (host) => (host.deferred ?? []).filter((d) => d.spec?.senderKey === 'hobby:intro').length;
const introSpec = (host) => (host.deferred ?? []).find((d) => d.spec?.senderKey === 'hobby:intro')?.spec;
const introEnvelope = (spec, cursor) => ({ cursor, meta: spec.meta, type: spec.type });

test('爱好①：设置页暴露中文 dlcCompanionEnabled；显式 false 保 15/18/21 隔离契约', () => {
  const groups = lifeConfigGroups();
  const entry = groups[0].schema.properties['worlds.life.dlcCompanionEnabled'];
  assert.ok(entry, '必须注册 dlcCompanionEnabled');
  assert.equal(entry.title, '启用伴居与爱好系统（二期扩展）');
  assert.ok(entry.description.length >= 10);
  const base = { ...LIFE_DEFAULTS(), enabled: true, dlcCompanionEnabled: false };
  assert.equal(new LifeWorld({ cfg: base, dataDir: mkdtempSync(join(tmpdir(), 'life-hb-iso-')), botName: '大肥鱼' }).tools().length, 15);
  const full = { ...base, dlcEstateEnabled: true, hubUrl: 'https://hub.example.test', imageEnabled: true, diaryEnabled: true, allowModelManageMedia: false };
  assert.equal(new LifeWorld({ cfg: full, dataDir: mkdtempSync(join(tmpdir(), 'life-hb-iso-')), botName: '大肥鱼' }).tools().length, 18);
  const all = { ...base, hubUrl: 'https://hub.example.test', allowModelManageMedia: true };
  assert.equal(new LifeWorld({ cfg: all, dataDir: mkdtempSync(join(tmpdir(), 'life-hb-iso-')), botName: '大肥鱼' }).tools().length, 21);
});

test('爱好②：notify=off 不拦截、在家空闲立推；旅途中不推不烧键，归家后触达', async (t) => {
  const host = hobbyHost();
  const { world } = await hobbyWorld(t, { host, cfg: { notify: 'off' } });
  assert.equal(introCount(host), 1, "notify='off' 不得拦截爱好引导（start() 即触达）");
  await world.stop();

  const travel = { installed: true, phase: 'traveling', cityId: 'x', cityName: '外地', clockStale: false, staleSec: 0, modeId: 'hsr' };
  const h2 = hobbyHost();
  const w2 = (await hobbyWorld(t, { host: h2, journey: travel })).world;
  h2.deferred.length = 0;
  await w2.tick();
  assert.equal(introCount(h2), 0, '旅途中不推');
  assert.equal(w2.state.nagged['hobby:intro'], undefined, '旅途中不烧键');
  // 归家
  writeFileSync(join(w2.opts.dataDir, 'journey-public.json'), JSON.stringify({ ...travel, phase: 'home' }), 'utf8');
  await w2.tick();
  assert.equal(introCount(h2), 1, '归家后触达');
  await w2.stop();
});

test('爱好③：现代 discarded 与旧宿主 pushEvent 拒收(false/{ok:false}/{status:rejected}/抛错)均不写 nagged', async (t) => {
  // 现代 discarded
  const hm = hobbyHost();
  const wm = (await hobbyWorld(t, { host: hm })).world;
  const spec = introSpec(hm);
  assert.ok(spec, '现代宿主应入队');
  wm.onEventsSettled([introEnvelope(spec, 1)], 'discarded');
  assert.equal(wm.state.nagged['hobby:intro'], undefined, 'discarded 不落键');
  await wm.stop();

  // 旧宿主拒收三种
  for (const rejected of [false, { ok: false }, { accepted: false }, { status: 'rejected' }]) {
    const hl = hobbyHost({ legacy: true, pushEvent: async () => rejected });
    const wl = (await hobbyWorld(t, { host: hl })).world;
    assert.equal(wl.state.nagged['hobby:intro'], undefined, `拒收 ${JSON.stringify(rejected)} 不得落键`);
    assert.equal(wl.deliveryAttempts.size, 0, '拒收必须 forgetAttempt');
    await wl.stop();
  }
  // 抛错
  const he = hobbyHost({ legacy: true, pushEvent: async () => { throw new Error('network down'); } });
  const we = (await hobbyWorld(t, { host: he })).world;
  assert.equal(we.state.nagged['hobby:intro'], undefined, '抛错不得落键');
  await we.stop();
});

test('爱好④：15 分钟超时重试 + 迟到确认代次幂等去重 + 跨重启不再重推', async (t) => {
  const host = hobbyHost();
  const { world, dir } = await hobbyWorld(t, { host });
  const spec1 = introSpec(host);
  assert.ok(spec1, '尝试 #1 应入队');
  const id1 = spec1.meta.lifeAttempt;
  const attempt1 = world.deliveryAttempts.get(id1);
  assert.ok(attempt1, 'attempt #1 必须在册');
  // 把 acceptedAt 拨到 15 分钟前，触发 marketPending 超时放行
  attempt1.acceptedAt = Date.now() - 16 * 60_000;
  host.deferred.length = 0;
  await world.tick();
  const spec2 = introSpec(host);
  assert.ok(spec2, '尝试 #2 应发起');
  assert.equal(spec2.meta.lifeAttempt === id1, false);
  assert.ok(world.deliveryAttempts.has(id1), '尝试 #1 的识别能力不得被清空');

  // 尝试 #1 迟到 delivered：写键一次并清掉同代次全部在途
  world.onEventsSettled([introEnvelope(spec1, 1)], 'delivered');
  assert.equal(world.state.nagged['hobby:intro'], '1');
  assert.equal(world.deliveryAttempts.size, 0, '同代次在途 attempt 必须全部清理');

  // 尝试 #2 的迟到 ack 幂等去重：不双写、不吞确认
  host.deferred.length = 0;
  world.onEventsSettled([introEnvelope(spec2, 2)], 'delivered');
  assert.equal(world.state.nagged['hobby:intro'], '1');
  await world.tick();
  assert.equal(introCount(host), 0, '已落键后不再重推');
  await world.stop();

  // 跨重启：同一 dataDir 重新 start 不再推
  const again = new LifeWorld({
    cfg: { ...LIFE_DEFAULTS(), enabled: true, dlcCompanionEnabled: true, weatherMode: 'builtin' },
    dataDir: dir, botName: '大肥鱼', now: () => new Date('2026-12-21T10:05:00Z'),
  });
  const h2 = hobbyHost();
  await again.start(h2);
  assert.equal(introCount(h2), 0, '跨重启不得重推 hobby:intro');
  await again.stop();
});

test('爱好⑤：旧宿主每周预告仅首推 1 次且拒收不占键，跨重启不刷屏', async (t) => {
  let pushes = 0;
  const host = hobbyHost({
    legacy: true,
    pushEvent: async (e) => {
      if (e.type === 'life.hobby_venues' && String(e.senderKey).startsWith('hobby-venues:')) pushes++;
      return { ...e, cursor: pushes + 1 };
    },
  });
  const { world, dir } = await hobbyWorld(t, { host });
  await world.tick();
  await world.tick();
  assert.equal(pushes, 1, '每周预告每会话仅 1 次');
  await world.stop();

  // 跨重启：持久键保住，不再推
  const h2 = hobbyHost({
    legacy: true,
    pushEvent: async (e) => {
      if (e.type === 'life.hobby_venues' && String(e.senderKey).startsWith('hobby-venues:')) pushes++;
      return { ...e, cursor: pushes + 1 };
    },
  });
  const again = new LifeWorld({
    cfg: { ...LIFE_DEFAULTS(), enabled: true, dlcCompanionEnabled: true, weatherMode: 'builtin' },
    dataDir: dir, botName: '大肥鱼', now: () => new Date('2026-12-21T11:00:00Z'),
  });
  await again.start(h2);
  await again.tick();
  assert.equal(pushes, 1, '跨重启不刷屏');
  await again.stop();
});

test('爱好⑦：旧宿主周预告首次拒收后释放内存在途键，下一轮重试且仅成功落持久键', async (t) => {
  let weekCalls = 0;
  const host = hobbyHost({
    legacy: true,
    pushEvent: async (e) => {
      if (String(e.senderKey).startsWith('hobby-venues:')) {
        weekCalls += 1;
        return weekCalls === 1 ? false : { ...e, cursor: weekCalls };
      }
      return { ...e, cursor: weekCalls + 100 };
    },
  });
  const { world } = await hobbyWorld(t, { host });
  // start 阶段的第一次被拒；在途键必须释放
  assert.equal(weekCalls, 1);
  assert.equal(world.lastHobbyVenuePreviewKey, '', '拒收后内存在途键必须释放');
  await world.tick();
  assert.equal(weekCalls, 2, '下一轮必须重试');
  const naggedWeeks = Object.keys(world.state.nagged).filter((k) => k.startsWith('hobby:week:'));
  assert.equal(naggedWeeks.length, 1, '仅成功才落持久键');
  await world.tick();
  assert.equal(weekCalls, 2, '成功后同周同城不再重推');
  await world.stop();
});

test('爱好⑧：await 投递期间切旅途，返回成功也不落 intro=1 并释放 attempt 待归家重试', async (t) => {
  let introCalls = 0;
  const dir = mkdtempSync(join(tmpdir(), 'life-hobby-away-'));
  t.after(() => { try { rmSync(dir, { recursive: true, force: true }); } catch { /* ignore */ } });
  const now = new Date('2026-12-21T10:00:00Z');
  const world = new LifeWorld({
    cfg: { ...LIFE_DEFAULTS(), enabled: true, dlcCompanionEnabled: true, weatherMode: 'builtin' },
    dataDir: dir, botName: '大肥鱼', now: () => now,
  });
  const host = hobbyHost({
    legacy: true,
    pushEvent: async (e) => {
      if (e.senderKey === 'hobby:intro') {
        introCalls += 1;
        /* 模拟 await 背后行程切 traveling */
        world.journey = { installed: true, phase: 'traveling', cityName: '外地', modeId: 'hsr' };
        writeFileSync(join(dir, 'journey-public.json'), JSON.stringify(world.journey), 'utf8');
        return { ...e, cursor: 1 };
      }
      return { ...e, cursor: 1 };
    },
  });
  await world.start(host);
  assert.equal(introCalls, 1, '引导确实发起过');
  assert.equal(world.state.nagged['hobby:intro'], undefined, '投递成功但已切旅途，不得落键');
  assert.equal(world.deliveryAttempts.size, 0, '失效 attempt 必须释放');
  // 归家后下一轮可重试
  writeFileSync(join(dir, 'journey-public.json'), JSON.stringify({ installed: true, phase: 'home', cityName: '兰州' }), 'utf8');
  await world.tick();
  assert.equal(introCalls, 2, '归家后应重试');
  await world.stop();
});

test('爱好⑥：全量回归零新增失败（由本文件之外 test/*.test.mjs 覆盖，本用例校验关键契约不回归）', async () => {
  // 能力判据唯一哨兵：统一以 hasDeferredHost（typeof host?.pushDeferred === 'function'）判定，严禁按 .length 或把 onEventsSettled 当宿主能力
  const src = readFileSync(new URL('../src/world.ts', import.meta.url), 'utf8');
  assert.ok(src.includes("typeof host?.pushDeferred === 'function'"), '宿主能力必须统一通过 hasDeferredHost 判定');
  assert.ok(src.includes('const modernDelivery = this.hasDeferredHost(host);'), '通用 push 必须统一复用 hasDeferredHost');
  assert.equal(/pushDeferred\??\.length/.test(src), false, 'src/world.ts 不得再出现 pushDeferred.length 或 pushDeferred?.length');
  assert.ok(src.includes("epoch: this.hobbyIntroEpoch"), '引导必须带代次');
  assert.ok(src.includes("key === 'hobby:intro'") && src.includes('pendingExpired'), '15 分钟白名单与代次保留必须在册');
  assert.ok(src.includes("marketKey === 'hobby:intro'") && src.includes('other.epoch === attempt.epoch'), '代次幂等去重必须在册');
  assert.ok(src.includes('env.accepted === false') && src.includes("env.status === 'rejected'"), '旧宿主拒收守卫必须在册');
});
