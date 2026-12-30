import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';

import { LIFE_DEFAULTS } from '../src/config.ts';
import { applyPlant, applyWater, applyFertilizePlot, applyHarvest } from '../src/farm.ts';
import { applyBuyAnimal, applyFeedAnimal, applySpecialFeedPen, applyCollectRanch } from '../src/ranch.ts';
import { applyCookRecipe, applyWorkbenchCraft } from '../src/recipes.ts';
import { decayKnowledge, normKnowledgeSystem, knowledgeDomainForJob, knowledgeDomainForAct, knowledgeDomainForWorkbench } from '../src/knowledge.ts';
import { readLedgerV2, summarizeLedger } from '../src/ledger.ts';
import { hubListMyStalls, resetHubMineCapability, writeHubAuthAtomic } from '../src/hub-client.ts';
import { advance, applyAct, applyVisitNeighbor, applyWork, asleepRefusal, busyRefusal, freshState } from '../src/state.ts';
import { LifeWorld } from '../src/world.ts';

function mkDir() {
  return mkdtempSync(join(tmpdir(), 'life-v222-'));
}

function makeHost() {
  const events = [];
  return {
    events,
    host: {
      log: { trace() {}, debug() {}, info() {}, warn() {}, error() {} },
      pushEvent: async (e) => { events.push(e); return e; },
      store: {},
      drainPendingEvents: async () => [],
    },
  };
}

test('Bug #1：做饭/工作台/农牧/活动/打工均刷新并累积对应六大学识（不再空转生疏）', () => {
  const t0 = new Date('2026-12-01T10:00:00+08:00');
  const t0Ms = t0.getTime();
  const s = freshState(t0);
  s.home.tier = 'old';
  s.money.cash = 2000;
  s.money.ownCash = 2000;
  s.skills.cooking = 40;
  s.vitals.energy = 100;
  s.vitals.food = 90;

  s.knowledgeSystem = normKnowledgeSystem({
    version: 2,
    poolProgress: 0,
    insight: 0,
    allocated: { cooking: 10, agri: 10, craft: 10, music: 5, art: 5, general: 10 },
    lastActiveAtMs: { cooking: t0Ms - 100 * 3_600_000, agri: t0Ms - 100 * 3_600_000, craft: t0Ms - 100 * 3_600_000 },
    lastDecayAtMs: { cooking: t0Ms - 10_000, agri: t0Ms - 10_000, craft: t0Ms - 10_000 },
  }, 50, undefined, t0Ms);

  // 域映射校验
  assert.equal(knowledgeDomainForJob('kitchen', 'cooking'), 'cooking');
  assert.equal(knowledgeDomainForJob('courier_ebike', 'driving'), 'general');
  assert.equal(knowledgeDomainForJob('agro_advisor', 'labor', '园艺花艺证'), 'agri');
  assert.equal(knowledgeDomainForJob('landscape_chief', 'labor', '园艺花艺证'), 'agri');
  assert.equal(knowledgeDomainForAct('paint'), 'art');
  assert.equal(knowledgeDomainForWorkbench('tea'), 'cooking');

  // 1) 种植 + 浇水 + 施肥（刷新 agri）
  s.pantry.push(
    { itemId: 'tomato', name: '番茄', qty: 3, freshVeg: true, origin: 'home-grown', unitCost: 2, ingredientKind: 'veg', acquiredAt: t0.toISOString() },
    { itemId: 'egg', name: '鸡蛋', qty: 2, freshVeg: false, origin: 'home-grown', unitCost: 2, ingredientKind: 'protein', acquiredAt: t0.toISOString() },
    { itemId: 'sweet_potato', name: '红薯', qty: 2, freshVeg: true, origin: 'home-grown', unitCost: 2, ingredientKind: 'starch', acquiredAt: t0.toISOString() },
    { itemId: 'mint', name: '薄荷', qty: 2, freshVeg: true, origin: 'home-grown', unitCost: 2, ingredientKind: 'herb', acquiredAt: t0.toISOString() },
    { itemId: 'chamomile', name: '洋甘菊', qty: 2, freshVeg: true, origin: 'home-grown', unitCost: 2, ingredientKind: 'herb', acquiredAt: t0.toISOString() },
  );
  const pl = applyPlant(s, 'bokchoy', t0, '立冬');
  assert.equal(pl.ok, true);
  assert.equal(s.knowledgeSystem.lastActiveAtMs.agri, t0Ms);
  assert.equal(s.knowledgeSystem.lastDecayAtMs?.agri, undefined);

  const t1 = new Date(t0Ms + 60_000);
  assert.equal(applyWater(s, '', t1).ok, true);
  assert.equal(applyFertilizePlot(s, '', 'fert_bone_mineral', t1).ok, true);

  // 收获成熟作物应推进 poolProgress（+0.08）
  s.farm.plots[0].matureAt = new Date(t1.getTime() - 1000).toISOString();
  const progBeforeHarvest = s.knowledgeSystem.poolProgress;
  assert.equal(applyHarvest(s, s.farm.plots[0].id, t1).ok, true);
  assert.ok(s.knowledgeSystem.poolProgress > progBeforeHarvest, '收获成熟作物应推进学识池进度');

  // 2) 养牧喂食/收成刷新 agri 并推进 poolProgress
  const hen = applyBuyAnimal(s, 'hen', t1);
  assert.equal(hen.ok, true);
  const t2 = new Date(t1.getTime() + 60_000);
  assert.equal(applyFeedAnimal(s, hen.pen.id, t2).ok, true);
  assert.equal(applySpecialFeedPen(s, hen.pen.id, 'feed_herbal_care', t2).ok, true);
  assert.equal(s.knowledgeSystem.lastActiveAtMs.agri, t2.getTime());

  s.ranch.pens[0].lastCollectedAt = new Date(t2.getTime() - 72 * 3_600_000).toISOString();
  const progBeforeEgg = s.knowledgeSystem.poolProgress;
  assert.equal(applyCollectRanch(s, hen.pen.id, t2).ok, true);
  assert.ok(s.knowledgeSystem.poolProgress > progBeforeEgg, '牧场收蛋应推进学识池进度');

  // 3) 做饭入库（+0.08）与工作台（+0.12）
  const progBeforeCook = s.knowledgeSystem.poolProgress;
  assert.equal(applyCookRecipe(s, 'roast_sweet_potato', 'store', t2).ok, true);
  const cookedAt = new Date(s.activity.until);
  advance(s, cookedAt);
  assert.ok(s.knowledgeSystem.poolProgress > progBeforeCook, '做饭应推进厨艺/池进度');
  assert.equal(s.knowledgeSystem.lastActiveAtMs.cooking, cookedAt.getTime());
  assert.equal(s.knowledgeSystem.lastDecayAtMs?.cooking, undefined);

  const progBeforeWb = s.knowledgeSystem.poolProgress;
  assert.equal(applyWorkbenchCraft(s, 'wb_calm_tea', 'store', cookedAt).ok, true);
  const craftedAt = new Date(s.activity.until);
  advance(s, craftedAt);
  assert.ok(s.knowledgeSystem.poolProgress > progBeforeWb, '工作台制作应推进学识池进度');

  // 4) 做手工/画画活动与打工收工也应刷新并推进（工作中的 knowPerMin 不得误刷 general）
  const progBeforeAct = s.knowledgeSystem.poolProgress;
  const actRes = applyAct(s, 'paint', craftedAt);
  assert.equal(actRes.ok, true);
  const t3 = new Date(craftedAt.getTime() + 90 * 60_000);
  advance(s, t3);
  assert.ok(s.knowledgeSystem.poolProgress > progBeforeAct, '画画收工应推进学识池进度');
  assert.equal(s.knowledgeSystem.lastActiveAtMs.art, t3.getTime());

  // 5) 打工（厨艺/艺匠岗等含 know）收工刷新真实域且不在 advance() 误刷新 general
  s.knowledgeSystem.lastActiveAtMs.general = t0Ms - 100 * 3_600_000;
  s.knowledgeSystem.lastActiveAtMs.cooking = t0Ms - 100 * 3_600_000;
  s.job.days = 30;
  const t4Start = new Date(t3.getTime() + 60_000);
  const wChef = applyWork(s, 'kitchen', t4Start, 'staying');
  assert.equal(wChef.ok, true, `kitchen 应可接工：${wChef.reason}`);
  const t4End = new Date(t4Start.getTime() + 300 * 60_000);
  advance(s, t4End);
  assert.equal(s.knowledgeSystem.lastActiveAtMs.cooking, t4End.getTime());
  assert.equal(s.knowledgeSystem.lastActiveAtMs.general, t0Ms - 100 * 3_600_000, '工作期间不得误刷新 general 活跃时间戳');
});

test('Bug #3：垫本工作办砸时生成实发 work_smash 流水、沮丧心情条、公告、记忆与事件说明', async () => {
  const dir = mkDir();
  try {
    let cur = new Date('2026-12-01T09:00:00+08:00');
    const { host, events } = makeHost();
    const world = new LifeWorld({
      cfg: { ...LIFE_DEFAULTS(), enabled: true },
      dataDir: dir,
      botName: '大肥鱼',
      now: () => cur,
    });
    await world.start(host);
    world.state.home.tier = 'old';
    world.state.money.cash = 500;
    world.state.money.ownCash = 500;
    world.state.job.days = 30;
    world.state.vitals.energy = 100;

    // 早市摆摊开工先垫 25 元，砸了按约定 185 元保底发 148 元。
    world.state.street = world.state.home.street = '南滨河路';
    const wRes = await world.tools().find(t => t.name === 'life_work').handler({ job_id: 'stall' });
    assert.match(wRes.text, /完班保底 ¥148＋达标绩效 ¥37/);
    assert.equal(world.state.money.ownCash, 475);

    cur = new Date(cur.getTime() + 270 * 60_000);
    const origMathRandom = Math.random;
    Math.random = () => 0.01;
    try {
      await world.tick();
    } finally {
      Math.random = origMathRandom;
    }

    const ledger = readLedgerV2(dir);
    const smashRow = ledger.find((r) => r.purpose === 'work_smash');
    assert.ok(
      smashRow && smashRow.amount === 148 && smashRow.kind === 'income' && smashRow.category === 'work' && smashRow.note.includes('已垫材料 25 元'),
      '实发只记一笔 work_smash，不再补写零元流水',
    );
    assert.deepEqual(ledger.filter(r => r.source === 'life_work').map(r => [r.ownDelta, r.allowanceDelta]).sort((a, b) => a[0] - b[0]), [[-25, 0], [148, 0]]);
    assert.equal(world.state.money.ownCash, 623);
    const ownSum = summarizeLedger(ledger, { range: '30d', account: 'own', nowMs: cur.getTime() });
    assert.equal(ownSum.count, ledger.filter((r) => r.purpose === 'work_smash' || r.ownDelta !== 0).length);
    assert.ok(world.state.moodlets.some((m) => m.source === 'work-smash'), '应产生 work-smash 沮丧心情条');
    assert.ok(world.state.noticeBoard.some(n => n.title.includes('未获绩效') && n.body.includes('净得 123 元')));
    assert.ok(world.state.tellable.some(t => /砸了.*保底 ¥148.*净得 123 元/.test(t.text)));
    const ev = events.find((e) => e.type === 'life.work_done');
    assert.match(ev.text, /砸了.*保底 ¥148＋绩效 ¥0.*入账 148 元，已垫材料 25 元，净得 123 元/);

    // 无垫本的装修队小工也保底。
    cur = new Date('2026-12-02T09:00:00+08:00');
    world.state.vitals.energy = 100;
    const wRenov = applyWork(world.state, '装修队小工', cur, 'home');
    assert.equal(wRenov.ok, true);
    cur = new Date(cur.getTime() + 300 * 60_000);
    const prevMathRandom = Math.random;
    Math.random = () => 0.01;
    try {
      await world.tick();
    } finally {
      Math.random = prevMathRandom;
    }
    assert.ok(
      world.state.noticeBoard.some(n => n.title.includes('装修队小工') && /保底 ¥154＋绩效 ¥0.*入账 154 元/.test(n.body)),
      '无垫本也应实际保底',
    );

    await world.stop();
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('Bug #4：72h 宽限期后严格每 48h 扣 1 点（不再每分钟扣至清零），且 0 点未分配不标红警', () => {
  const t0 = Date.parse('2026-12-01T00:00:00+08:00');
  const ks = normKnowledgeSystem({
    version: 2,
    poolProgress: 0,
    insight: 0,
    allocated: { cooking: 15, agri: 0, craft: 0, music: 0, art: 0, general: 0 },
    lastActiveAtMs: { cooking: t0, agri: t0 },
  }, 15, undefined, t0);
  ks.allocated.cooking = 15;
  ks.lastActiveAtMs.cooking = t0;

  // 1) 72h + 1min 起连续 60 次每分钟 tick：超过宽限期仅扣第 1 点，绝不每分钟连扣清零
  const tAfter72h = t0 + 72 * 3_600_000 + 60_000;
  let totalDecayed = 0;
  for (let i = 0; i < 60; i++) {
    const r = decayKnowledge(ks, tAfter72h + i * 60_000);
    totalDecayed += r.decayed.cooking ?? 0;
  }
  assert.equal(ks.lastActiveAtMs.cooking, t0, 'lastActiveAtMs 不得在 decayKnowledge 里被篡改');
  assert.equal(totalDecayed, 1, '超过 72h 后连续 60 次 1 分钟 tick 至多扣 1 点，绝不连扣清零');
  assert.equal(ks.allocated.cooking, 14);

  // 2) 到 72h + 48h + 1min：扣第 2 点（剩余 13），同周期下一分钟不再重复扣
  const tStep1 = t0 + (72 + 48) * 3_600_000 + 60_000;
  const r1 = decayKnowledge(ks, tStep1);
  assert.equal(r1.decayed.cooking, 1);
  assert.equal(ks.allocated.cooking, 13);

  const r1Repeat = decayKnowledge(ks, tStep1 + 60_000);
  assert.equal(r1Repeat.decayed.cooking ?? 0, 0, '同 48h 周期下一分钟不得再扣');
  assert.equal(ks.allocated.cooking, 13);

  // 3) 再到 72h + 96h + 1min：扣第 3 点（剩余 12）
  const tStep2 = t0 + (72 + 96) * 3_600_000 + 60_000;
  const r2 = decayKnowledge(ks, tStep2);
  assert.equal(r2.decayed.cooking, 1);
  assert.equal(ks.allocated.cooking, 12);

  // 4) 面板 0 点不标每48h扣1
  const panelCode = readFileSync(new URL('../web/panel-3.17.1-cdcaefce3fb7.js', import.meta.url), 'utf8');
  assert.match(panelCode, /val\s*<=\s*0[\s\S]{0,80}未分配/, '0 点未学学识不得再显示每48h扣1');
});

test('Bug #5：Hub 忽略 total 截断时不误报 complete=true，错位时排除跑腿与过期摊，409 触发强刷自述', async () => {
  resetHubMineCapability();
  const fixedNowMs = Date.parse('2026-12-06T12:00:00+08:00');
  const pool = Array.from({ length: 50 }, (_, i) => ({
    id: `lst_other_${i}`,
    townId: 'lanzhou-reedpond',
    townName: '兰州·芦花塘',
    sellerPetId: `pet_${i}`,
    sellerName: `鱼${i}`,
    isMine: false,
    category: 'food',
    itemCode: null,
    isSpecialty: false,
    itemName: `糕点${i}`,
    unitPrice: 12,
    stockTotal: 2,
    stockLeft: 2,
    isCrossTown: false,
    estimatedShippingFee: 0,
    effects: {},
    meta: {},
    expiresAt: new Date(fixedNowMs + 86_400_000).toISOString(),
  }));

  const origFetch = globalThis.fetch;
  let createCalls = 0;
  globalThis.fetch = async (url, init = {}) => {
    const u = new URL(String(url), 'http://127.0.0.1');
    if (u.pathname === '/v1/market/listings' && (!init.method || init.method === 'GET')) {
      if (u.searchParams.get('mine') === '1') {
        return new Response(JSON.stringify({
          ok: true,
          data: { buyerTownId: 'lanzhou-reedpond', listings: pool },
        }), { status: 200, headers: { 'content-type': 'application/json' } });
      }
      if (u.searchParams.get('town_id') === 'lanzhou-reedpond') {
        return new Response(JSON.stringify({
          ok: true,
          data: { buyerTownId: 'lanzhou-reedpond', listings: pool },
        }), { status: 200, headers: { 'content-type': 'application/json' } });
      }
      return new Response(JSON.stringify({
        ok: true,
        data: { buyerTownId: 'lanzhou-reedpond', listings: [
          ...pool.slice(0, 49),
          {
            id: 'lst_mine_real_1',
            townId: 'beijing',
            townName: '北京',
            sellerPetId: 'pet_self_01',
            sellerName: '大肥鱼',
            isMine: true,
            category: 'food',
            itemCode: null,
            isSpecialty: false,
            itemName: '12份土鸡肉',
            unitPrice: 18,
            stockTotal: 12,
            stockLeft: 12,
            isCrossTown: true,
            estimatedShippingFee: 6,
            effects: {},
            meta: {},
            expiresAt: new Date(fixedNowMs + 86_400_000).toISOString(),
          },
        ] },
      }), { status: 200, headers: { 'content-type': 'application/json' } });
    }
    if (u.pathname === '/v1/whale-bank/info') {
      return Response.json({ ok: true, data: { balance: 80, deposits: [], barometer: {
        exchangeRate: 1, buyFeeRate: 0, sellFeeRate: 0.1, marketTaxRate: 0.05, depositRates: { d7: 0.015, d30: 0.06 },
        yesterdayCount: 0, marketTemp: '冷清', cpiIndex: 100, townName: '北京',
      } } });
    }
    if (u.pathname === '/v1/market/listings' && init.method === 'POST') {
      createCalls += 1;
      return new Response(JSON.stringify({
        ok: false,
        error: { code: 'STALL_LIMIT_REACHED', message: '当前摊位档位最多同时挂 3 个活跃摊位' },
      }), { status: 409, headers: { 'content-type': 'application/json' } });
    }
    return new Response(JSON.stringify({ ok: true, data: {} }), {
      status: 200, headers: { 'content-type': 'application/json' },
    });
  };

  const dir = mkDir();
  try {
    // 无 total + >=50 条时绝不能判 complete=true
    const res = await hubListMyStalls('http://127.0.0.1:1', 'tok', 'lanzhou-reedpond');
    assert.equal(res.ok, true);
    assert.equal(res.complete, false, '老版 Hub 省略 total 且满 50 条截断时不得判 complete=true');

    writeHubAuthAtomic(dir, {
      schema: 1,
      hubUrl: 'http://127.0.0.1:1',
      petId: 'pet_self_01',
      token: 'tok',
      displayName: '大肥鱼',
      updatedAt: new Date(fixedNowMs).toISOString(),
    });
    const { host } = makeHost();
    const world = new LifeWorld({
      cfg: { ...LIFE_DEFAULTS(), enabled: true, hubUrl: 'http://127.0.0.1:1', hubTownId: 'lanzhou-reedpond' },
      dataDir: dir,
      botName: '大肥鱼',
      now: () => new Date(fixedNowMs),
    });
    await world.start(host);
    world.state.workOutputs.push({
      id: 'wo_test_1',
      name: '香辣锅巴',
      kind: 'food',
      jobId: 'wb_test_1',
      jobName: '测试工坊',
      domain: 'general',
      count: 1,
      value: 12,
      quality: 'common',
      tier: 'common',
      qualityLabel: '家常',
      sellPrice: 12,
      effects: { food: 18 },
      createdAt: '2026-12-06T11:00:00+08:00',
    });
    world.myStallsCache = [
      { id: 'errand_1', kind: 'errand', item: '跑腿帮买', price: 10, stock: 1, seller: '大肥鱼', expiresAt: new Date(fixedNowMs + 86_400_000).toISOString() },
      { id: 'expired_1', kind: 'food', item: '过期肉饼', price: 10, stock: 1, seller: '大肥鱼', expiresAt: new Date(fixedNowMs - 10_000).toISOString() },
      { id: 'lst_mine_real_1', townId: 'beijing', townName: '北京', kind: 'food', item: '12份土鸡肉', price: 18, stock: 12, seller: '大肥鱼', expiresAt: new Date(fixedNowMs + 86_400_000).toISOString() },
    ];
    assert.equal(world.activeGoodsStalls().length, 1, 'activeGoodsStalls 必须排除 errand 和过期摊位');

    const stallTool = world.tools().find((t) => t.name === 'life_stall');
    const postRes = await stallTool.handler({ action: 'post', item: '香辣锅巴', price: 12, stock: 1 });
    assert.equal(createCalls, 1);
    assert.match(postRes.text, /当前已查到名下在架/);
    assert.match(postRes.text, /12份土鸡肉/, '远端报 409 STALL_LIMIT_REACHED 时应回显当前已挂着的真实摊位');

    await world.stop();
  } finally {
    globalThis.fetch = origFetch;
    rmSync(dir, { recursive: true, force: true });
  }
});

test('Bug #6：sleepPrefix 配置开关（默认 true 带睡眠前缀；关闭 false 全链路剥离前缀与硬规则）', async () => {
  assert.equal(LIFE_DEFAULTS().sleepPrefix, true);

  const tSleep = new Date('2026-12-06T23:30:00+08:00');
  const s = freshState(tSleep);
  assert.equal(applyAct(s, 'sleep', tSleep).ok, true);

  const visitAsleep = applyVisitNeighbor(s, { target: '小银鱼' }, tSleep);
  assert.equal(visitAsleep.ok, false);
  assert.doesNotMatch(visitAsleep.reason || '', /undefined/);

  assert.match(asleepRefusal(s, tSleep, '出门', { sleepPrefix: true }), /\[💤 睡眠中 · 约 \d{2}:\d{2} 醒\]/);
  assert.doesNotMatch(asleepRefusal(s, tSleep, '出门', { sleepPrefix: false }), /睡眠中 · 约/);

  // 睡着期间被当作 busy 时的 refusal 开关同样生效
  assert.match(busyRefusal(s, tSleep, '出门', { sleepPrefix: true }), /\[💤 睡眠中/);
  assert.doesNotMatch(busyRefusal(s, tSleep, '出门', { sleepPrefix: false }), /\[💤 睡眠中/);

  const dirOn = mkDir();
  const dirOff = mkDir();
  try {
    const wOn = new LifeWorld({
      cfg: { ...LIFE_DEFAULTS(), enabled: true, sleepPrefix: true },
      dataDir: dirOn,
      botName: '大肥鱼',
      now: () => tSleep,
    });
    await wOn.start(makeHost().host);
    assert.equal(applyAct(wOn.state, 'sleep', tSleep).ok, true);
    const varsOn = wOn.envPromptVars();
    assert.match(varsOn['life.state'], /\[💤 睡眠中 · 约 \d{2}:\d{2} 醒\]/);
    const statusOn = await wOn.tools().find((t) => t.name === 'life_status').handler({});
    assert.match(statusOn.text, /\[💤 睡眠中 · 约 \d{2}:\d{2} 醒\]/);
    await wOn.stop();

    const wOff = new LifeWorld({
      cfg: { ...LIFE_DEFAULTS(), enabled: true, sleepPrefix: false },
      dataDir: dirOff,
      botName: '大肥鱼',
      now: () => tSleep,
    });
    await wOff.start(makeHost().host);
    assert.equal(applyAct(wOff.state, 'sleep', tSleep).ok, true);
    const varsOff = wOff.envPromptVars();
    assert.doesNotMatch(varsOff['life.state'], /\[💤 睡眠中/);
    assert.match(varsOff['life.state'], /已关闭睡眠前缀/);
    const statusOff = await wOff.tools().find((t) => t.name === 'life_status').handler({});
    assert.doesNotMatch(statusOff.text, /\[💤 睡眠中/);
    const extRes = await wOff.webUi('zh').invoke('extensions', 'savePolicy', [{ cooldownMin: 30 }]);
    assert.equal(extRes.ok, true);
    assert.equal(extRes.sleepPrefix, false);
    assert.ok(extRes.money && typeof extRes.money.cash === 'number' && Array.isArray(extRes.ledger), 'extensions 写操作必须携带完整 panelSnapshot 防顶栏清零');
    await wOff.stop();
  } finally {
    rmSync(dirOn, { recursive: true, force: true });
    rmSync(dirOff, { recursive: true, force: true });
  }
});
