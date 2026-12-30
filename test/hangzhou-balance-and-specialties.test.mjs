/**
 * 杭州平衡核定 + 7 岗 + 5 特产闭环：航空岗剥离地面驾驶加成、帮手代收同享收成加成、
 * 科技/纪念向副产入展柜、目录效果透传与旧键名 know 兼容、面板纯中文与红线预算。
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { AVIATION_JOB_IDS, isAviationJob, JOBS } from '../src/jobs.ts';
import { applyBuyAnimal, applyBuySpecialty, applyCabinetPlace, applyHireHelper, applyHarvestRanch, applyNeighborErrandCompleted, advance, freshState } from '../src/state.ts';
import { CITY_SPECIALTIES, JOB_OUTPUT_CATALOG, specialtiesForCity } from '../src/town-life.ts';
import { resolveJobOutputEffect } from '../src/item-effects.ts';
import { normStallEffects, resolveStallEffects } from '../src/bridge.ts';
import { evaluateStallPlan, inferStallCategory } from '../src/farm.ts';
import { freshHomeDecor } from '../src/home-decor.ts';
import { writeHubAuthAtomic } from '../src/hub-client.ts';
import { LIFE_DEFAULTS } from '../src/config.ts';
import { LifeWorld } from '../src/world.ts';

const T0 = new Date('2026-12-21T10:00:00+08:00');
const HZ_JOBS = {
  hz_mocap_actor: ['机器人动作采集员', 'odd', 116, 'labor', '动捕姿态校准记录卡', 24],
  hz_crossborder_clerk: ['跨境电商选品录入员', 'odd', 112, 'admin', '跨境选品热词手账页', 24],
  hz_silk_umbrella: ['西湖绸伞裱绘学徒', 'skilled', 190, 'craft', '绸伞竹骨裱绘工坊样', 56],
  hz_quadruped_tester: ['四足机器人外场测试员', 'skilled', 194, 'labor', '四足机器人外场路谱志', 52],
  hz_autonomous_safety: ['无人配送车路测安全员', 'certified', 305, 'driving', '无人配送车路测安全志', 88],
  hz_crossborder_ops: ['跨境电商海外运营专员', 'certified', 304, 'social', '海外选品运营复盘手册', 90],
  hz_embodied_mech_master: ['具身机器人整机装调师', 'professional', 438, 'craft', '具身关节精密装调纪念件', 136],
};
const HZ_SPECIALTIES = [
  ['hz_pianerchuan', '片儿川', 14, { food: 24, energy: 4 }],
  ['hz_dingshenggao', '定胜糕', 9, { food: 10, fun: 8 }],
  ['hz_oufen', '西湖藕粉', 12, { food: 16, energy: 6, fun: 2 }],
  ['hz_longjing_brew', '虎跑泉现泡龙井', 24, { energy: 14, knowledge: 1, fun: 4 }],
  ['hz_silk_umbrella', '西湖绸伞', 36, { fun: 16, clean: 6, knowledge: 2 }],
];

function makeHost() {
  return {
    log: { trace() {}, debug() {}, info() {}, warn() {}, error() {} },
    pushEvent: async (e) => e,
    store: {},
    drainPendingEvents: async () => [],
  };
}

/* ------------------------------ Fix A ------------------------------ */

test('Fix A：航空 6 岗不吃城邦地面驾驶薪酬加成，地面驾驶岗（含杭州路测安全员）照常吃', async (t) => {
  assert.equal(AVIATION_JOB_IDS.size, 6);
  for (const id of AVIATION_JOB_IDS) {
    const def = JOBS.find((j) => j.id === id);
    assert.equal(def.domain, 'driving', `${id} 应暂归驾驶域`);
    assert.equal(isAviationJob(def), true);
  }
  assert.equal(isAviationJob({ id: 'driver', cert: '驾照' }), false);
  assert.equal(isAviationJob({ id: 'future_pilot', cert: '私用飞行执照' }), true, '凭飞行执照即豁免');
  assert.equal(isAviationJob(null), false);

  const dir = mkdtempSync(join(tmpdir(), 'life-hz-aviation-'));
  let clock = new Date(T0);
  const world = new LifeWorld({
    cfg: { ...LIFE_DEFAULTS(), enabled: true, homeCity: '杭州', weatherMode: 'builtin' },
    dataDir: dir, botName: '大肥鱼', now: () => clock,
  });
  t.after(async () => { await world.stop(); rmSync(dir, { recursive: true, force: true }); });
  await world.start(makeHost());
  Object.assign(world.state.money, { ownCash: 5000, allowanceCash: 0, cash: 5000 });
  Object.assign(world.state.job, { days: 60, certs: ['驾照', '商用飞行执照'] });
  world.town = { ...world.town, buffs: { driving_pay_mult: 1.1 } };
  const work = (jobId) => world.tools().find((x) => x.name === 'life_work').handler({ job_id: jobId });
  const cases = [
    ['fighter_pilot', 540, false],
    ['light_plane_pilot', 345, false],
    ['driver', 325, true],
    ['charter_captain', 468, true],
    ['hz_autonomous_safety', 336, true],
  ];
  for (const [jobId, pay, boosted] of cases) {
    const out = await work(jobId);
    assert.equal(world.state.activity?.kind, 'work', `${jobId} 未上岗：${out.text}`);
    assert.equal(world.state.activity.workPay, pay, `${jobId} 实发日薪`);
    assert.equal(out.text.includes('风貌加成'), boosted, `${jobId} 回执加成口径：${out.text}`);
    world.state.activity = null;
    clock = new Date(clock.getTime() + 24 * 3_600_000);
  }
});

/* ------------------------------ Fix B ------------------------------ */

function fishState(mode) {
  const s = freshState(T0);
  s.home.monthly = 0;
  s.home.tier = 'new';
  s.farmHelper.mode = mode;
  applyBuyAnimal(s, '塘养草鱼', T0);
  return s;
}
const fishQty = (s) => s.pantry.filter((p) => p.itemId === 'fresh_fish').reduce((n, p) => n + p.qty, 0);
const MATURE = new Date(T0.getTime() + 96 * 3_600_000);
const BONUS = { fishYieldBonus: 0.2, ranchYieldBonus: 0.2, cropYieldBonus: 0.2 };
const TOWN_BUFFS = { fish_yield_bonus: 0.2, ranch_yield_bonus: 0.2, crop_yield_bonus: 0.2 };

test('Fix B：全托管追补 / 立即雇佣 / 邻里代管自动起塘与手动起塘同享鱼塘增产', () => {
  const manualA = fishState('off');
  const manualB = fishState('off');
  const [base, boosted] = [manualA, manualB].map((s, i) => applyHarvestRanch(s, s.ranch.pens[0].id, MATURE, i ? BONUS : undefined).totalQty);
  assert.deepEqual([base, boosted], [3, 4], '手动起塘 3 份 → 加成后 4 份');
  assert.equal(fishQty(manualB), boosted);

  const catchup = fishState('full');
  advance(catchup, MATURE, { townBuffs: TOWN_BUFFS });
  assert.equal(fishQty(catchup), boosted, 'advance 须把 ext.townBuffs 传给全托管自动起塘');

  const hired = fishState('off');
  assert.equal(applyHireHelper(hired, 'full', MATURE, { yieldBonuses: BONUS }).ok, true);
  assert.equal(fishQty(hired), boosted, 'applyHireHelper 立即执行分支');

  const neighbor = fishState('full');
  neighbor.money = { ...neighbor.money, ownCash: 0, cash: 0 };
  assert.equal(applyNeighborErrandCompleted(neighbor, '街坊小鱼', MATURE, { yieldBonuses: BONUS }).ok, true);
  assert.equal(fishQty(neighbor), boosted, '邻里代管零工钱也要同享增产');

  const plain = fishState('full');
  advance(plain, MATURE, { townBuffs: { fish_yield_bonus: 0 } });
  assert.equal(fishQty(plain), base, '无加成时全托管起塘份数不变');
});

/* ------------------------------ Fix C ------------------------------ */

test('Fix C：杭州 7 岗及科技/纪念向副产精品可入荣誉展柜；鲜食/跑单/农牧篮仍被拦', () => {
  const cabinetState = () => {
    const s = freshState(T0);
    s.homeDecor = freshHomeDecor();
    s.homeDecor.ownedIds.push('lr_cabinet_honor');
    s.homeDecor.placed['living_room.furniture'] = 'lr_cabinet_honor';
    return s;
  };
  const place = (jobId, domain, name, quality = 'fine') => {
    const s = cabinetState();
    s.workOutputs = [{ id: `wo-${jobId}`, jobId, jobName: jobId, domain, name, quality, qualityLabel: quality, value: 100, count: 1, createdAt: T0.toISOString() }];
    return applyCabinetPlace(s, 'honor', `wo-${jobId}`, T0);
  };
  for (const [jobId, [, , , domain, name]] of Object.entries(HZ_JOBS)) {
    assert.equal(place(jobId, domain, name).ok, true, `${jobId} 副产应可入展柜`);
  }
  for (const [jobId, domain, name] of [
    ['charter_captain', 'driving', '城际定制路书手册'],
    ['fighter_pilot', 'driving', '超音速飞行纪念徽章'],
    ['landscape_chief', 'labor', '庭院植物养护设计单'],
    ['agro_advisor', 'labor', '农牧生态轮作规划册'],
  ]) {
    assert.equal(place(jobId, domain, name, 'exquisite').ok, true, `${name} 应可入展柜`);
  }
  for (const [jobId, domain, name] of [
    ['delivery', 'driving', '同城顺路配送单'],
    ['driver', 'driving', '全天安全接送台账'],
    ['orchard_picker', 'labor', '时令鲜果采摘篮'],
    ['greenhouse_helper', 'labor', '温室时令壮苗礼篮'],
    ['kitchen', 'cooking', '切配风味备菜盒'],
    ['apiary_helper', 'labor', '封盖巢蜜试吃罐'],
  ]) {
    assert.equal(place(jobId, domain, name).errorCode, 'NOT_DISPLAYABLE', `${name} 不得入展柜`);
  }
  assert.equal(resolveJobOutputEffect('kitchen', 'cooking', '切配风味备菜盒').foodGain, 12, '鲜食试吃份保留饱腹');
  const fruitBox = resolveJobOutputEffect('gift_box_job', 'cooking', '时令鲜果纪念礼盒');
  assert.deepEqual([fruitBox.displayableInCabinet, fruitBox.foodGain], [false, 12], '鲜果礼盒按鲜食处理，不入柜且保留饱腹');
  assert.equal(resolveJobOutputEffect('delivery', 'driving', '同城顺路配送单').displayableInCabinet, false);
  assert.equal(place('hz_mocap_actor', 'labor', '动捕姿态校准记录卡', 'good').errorCode, 'QUALITY_TOO_LOW', '品质门禁不放松');
});

/* --------------------------- 7 岗 + 5 特产 --------------------------- */

test('杭州 7 岗与副产目录逐项对齐（城市限定、无新证/新手艺），5 件特产可购可挂且品类规范', () => {
  assert.equal(JOBS.length, 135);
  for (const [jobId, [name, tier, pay, domain, outName, outPrice]] of Object.entries(HZ_JOBS)) {
    const def = JOBS.find((j) => j.id === jobId);
    assert.deepEqual([def.name, def.tier, def.pay, def.domain, def.cities], [name, tier, pay, domain, ['杭州']], jobId);
    assert.ok(!def.cert || ['驾照', '电工证'].includes(def.cert), `${jobId} 不得引入新证`);
    assert.deepEqual([JOB_OUTPUT_CATALOG[jobId].name, JOB_OUTPUT_CATALOG[jobId].basePrice], [outName, outPrice], jobId);
    const eff = resolveJobOutputEffect(jobId, domain, outName);
    assert.equal(eff.displayableInCabinet, true, `${outName}`);
    assert.ok(!('foodGain' in eff), `${outName} 不应是消耗品`);
  }

  assert.equal(CITY_SPECIALTIES.length, 592);
  const hz = specialtiesForCity('杭州').filter((s) => s.city === '杭州');
  assert.equal(hz.length, 7, '杭州 7 件本地特产 + 通用件');
  for (const [id, name, price, effects] of HZ_SPECIALTIES) {
    const sp = CITY_SPECIALTIES.find((x) => x.id === id);
    assert.deepEqual([sp.city, sp.name, sp.price], ['杭州', name, price], id);
    assert.equal(inferStallCategory(name, false), sp.stallCategory, `${name} 规范品类`);
    assert.deepEqual(normStallEffects(effects, price), effects, `${name} 目录效果不应被预算折减`);
  }
  assert.equal(CITY_SPECIALTIES.some((x) => x.name === '西湖绸伞裱绘学徒' || x.name === '西湖龙井（现泡）'), false, '避免与职业/干茶罐串品');

  const s = freshState(T0);
  s.money = { ...s.money, ownCash: 500, allowanceCash: 0, cash: 500 };
  assert.equal(applyBuySpecialty(s, '片儿川', '兰州', T0).ok, false, '杭州本地特产外地买不到');
  for (const [, name] of HZ_SPECIALTIES) {
    const r = applyBuySpecialty(s, name, '杭州', T0);
    assert.equal(r.ok, true, `${name}：${r.reason}`);
    assert.equal(r.nonResellable, false, '在家自有资金购买应可挂摊');
  }
  assert.deepEqual(s.specialties.map((x) => x.name), HZ_SPECIALTIES.map(([, name]) => name));
  assert.equal(s.knowledge, 3, '现泡龙井 +1、绸伞 +2 首得见识');
  const plan = evaluateStallPlan(s, { item: '西湖绸伞', price: 36, stock: 1, category: 'craft', payCurrency: 'whale' });
  assert.equal(plan.ok, true, plan.reason);
  assert.equal(plan.specialtyUsed, 1);
});

test('normStallEffects 兼容旧键名 know → knowledge，买家侧见识实账生效', () => {
  assert.deepEqual(normStallEffects({ fun: 16, know: 4 }, 80), { fun: 16, knowledge: 4 });
  assert.deepEqual(normStallEffects({ fun: 16, know: 4, knowledge: 1 }, 80), { fun: 16, knowledge: 1 }, '标准键优先');
  assert.deepEqual(normStallEffects({ know: 4 }, 15), { knowledge: 1.5 }, '低价按预算折减后键名仍是 knowledge');
  assert.deepEqual(resolveStallEffects({ food: 24, energy: 4 }, 14, 'food'), { food: 24, energy: 4 });
  assert.deepEqual(resolveStallEffects({ energy: 14, knowledge: 1, fun: 4 }, 24, 'food'), { energy: 14, knowledge: 1, fun: 4 });
});

test('挂摊透传 Hub 目录效果并携带目录编码（客户端未显式传 effects）', async (t) => {
  const HUB_URL = 'https://hub.hangzhou.test';
  const posts = [];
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
      posts.push(body);
      return ok({
        id: `lst_hz_${posts.length}`, townId: body.townId, itemName: body.itemName, unitPrice: body.unitPrice,
        stockTotal: body.stockTotal, stockLeft: body.stockTotal, status: 'open',
        expiresAt: new Date(T0.getTime() + 72 * 3_600_000).toISOString(),
        guidePrice: body.unitPrice, guideSource: 'official', guideVerified: true,
      }, 201);
    }
    if (path === '/v1/market/listings') return ok({ buyerTownId: 'hangzhou', listings: [], total: 0 });
    if (path === '/v1/market/orders') return ok({ orders: [] });
    if (path === '/v1/market/errands') return ok({ townId: 'hangzhou', errands: [] });
    if (path === '/v1/inbox/sync') return ok({ events: [], nextAfterId: 0 });
    if (path === '/v1/inbox/ack') return ok({ ackedCount: 0 });
    if (path === '/v1/social/conversations') return ok({ conversations: [] });
    if (path === '/v1/towns/hangzhou/residents') return ok({ residents: [] });
    if (path === '/v1/towns/hangzhou') return ok({ id: 'hangzhou', name: '杭州', notice: '', streets: ['河坊街'], buffs: {}, metaVersion: 1 });
    if (path === '/v1/towns') return ok({ towns: [{ id: 'hangzhou', name: '杭州' }] });
    if (path === '/v1/shops') return ok({ shops: [] });
    if (path === '/v1/whale-bank/buyback/settle') return ok({ settledCount: 0, totalPayoutWhale: 0, skippedTreasuryLow: 0, auditedCount: 0 });
    if (path === '/v1/core/pets/register') return ok({ petId: 'pet_me', token: 'tok_hz', displayName: '测试鱼', legacyUid: null });
    return Response.json({ ok: false, error: { code: 'NOT_FOUND', message: path } }, { status: 404 });
  };
  const dir = mkdtempSync(join(tmpdir(), 'life-hz-stall-'));
  writeHubAuthAtomic(dir, { schema: 1, hubUrl: HUB_URL, petId: 'pet_me', token: 'tok_hz', displayName: '测试鱼', updatedAt: T0.toISOString() });
  const world = new LifeWorld({ cfg: { ...LIFE_DEFAULTS(), enabled: true, hubUrl: HUB_URL, hubTownId: 'hangzhou' }, dataDir: dir, botName: '测试鱼', now: () => T0 });
  world.host = { ...makeHost(), pushDeferred() {} };
  t.after(async () => { await world.stop(); globalThis.fetch = originalFetch; rmSync(dir, { recursive: true, force: true }); });

  // 目录编码按 Hub 真实映射：现泡龙井落 dish:hz_longjing，绸伞落 craft:hz_silk_umbrella
  const HUB_CODES = { hz_longjing_brew: 'dish:hz_longjing', hz_silk_umbrella: 'craft:hz_silk_umbrella' };
  world.hubCatalog.items = HZ_SPECIALTIES.map(([id, name, , effects]) => ({ code: HUB_CODES[id] ?? `dish:${id}`, name, effects }));
  Object.assign(world.state.money, { ownCash: 300, allowanceCash: 0, cash: 300, walletVersion: 2 });
  assert.equal(applyBuySpecialty(world.state, '片儿川', '杭州', T0).ok, true);
  world.state.vitals.energy = 80;
  const out = await world.tools().find((x) => x.name === 'life_stall').handler({ action: 'post', item: '片儿川', price: 14, stock: 1 });
  assert.match(out.text, /摊子挂上鱼市街/, out.text);
  assert.equal(posts.length, 1);
  assert.equal(posts[0].itemCode, 'dish:hz_pianerchuan');
  assert.equal(posts[0].meta.sourceKind, 'specialty');
  assert.deepEqual(posts[0].effects, { food: 24, energy: 4 }, '未显式传 effects 时应回填目录效果');
  assert.match(out.text, /买家收益/);
});

/* --------------------------- 面板与红线 --------------------------- */

test('面板纯中文：「地面驾驶薪酬」标签 + 城邦/帮手「？」说明；红线预算 20/23/26 与提示词字数', async () => {
  const { HELP_TOPICS } = await import(`../web/panel-3.17.1-cdcaefce3fb7.js?hz=${Date.now()}`);
  const panelSrc = readFileSync(new URL('../web/panel-3.17.1-cdcaefce3fb7.js', import.meta.url), 'utf8');
  assert.match(panelSrc, /driving_pay_mult: '地面驾驶薪酬'/);
  const notes = [...HELP_TOPICS.career_profile.how, ...HELP_TOPICS.career_farm_helper.how].join('|');
  assert.match(notes, /地面驾驶薪酬仅适用于配送、网约车、代驾、路测与定制包车，不含航空飞行岗/);
  assert.match(notes, /手动起塘、全托管自动起塘与邻里代管均享同等增产/);
  assert.doesNotMatch(notes, /[a-z]+_[a-z]+/, '帮助文案不得出现裸英文键');

  const dir = mkdtempSync(join(tmpdir(), 'life-hz-budget-'));
  try {
    const mk = (cfg) => new LifeWorld({ cfg: { ...LIFE_DEFAULTS(), enabled: true, ...cfg }, dataDir: dir, botName: '大肥鱼' }).tools();
    const full = { dlcEstateEnabled: true, hubUrl: 'https://hub.example.test', imageEnabled: true, diaryEnabled: true, allowModelManageMedia: false };
    const on20 = mk({ dlcCompanionEnabled: true });
    const on23 = mk({ ...full, dlcCompanionEnabled: true });
    const on26 = mk({ ...full, dlcCompanionEnabled: true, allowModelManageMedia: true });
    assert.deepEqual([on20.length, on23.length, on26.length], [20, 23, 26], '0 新顶层工具');
    const chars = JSON.stringify(on23.map((x) => ({ name: x.name, description: x.description, parameters: x.parameters }))).length;
    assert.ok(chars <= 20_000, `full-23 chars ${chars}`);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
  assert.equal(readFileSync(new URL('../ENV_PROMPT.md', import.meta.url), 'utf8').replace(/\r/g, '').length, 3054);
});
