import { createServer } from 'node:http';
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { LIFE_DEFAULTS } from '../src/config.ts';
import { FEED_CATALOG, applySpecialFeedPen } from '../src/ranch.ts';
import { FERTILIZER_CATALOG, applyFertilizePlot, applyPlant } from '../src/farm.ts';
import { WORKBENCH_RECIPES, buildCareerOverview, evaluateWorkbenchRecipe } from '../src/recipes.ts';
import { CERTS, certPrepScore } from '../src/jobs.ts';
import { appendLedgerV2, buildLedgerView, readLedgerV2, summarizeLedger } from '../src/ledger.ts';
import {
  KNOWLEDGE_DOMAINS, addKnowledgeProgress, allocateKnowledgePoints, decayKnowledge, normKnowledgeSystem,
} from '../src/knowledge.ts';
import {
  applyMoodFacetDelta, computeTotalMood, defaultMoodFacets, moodDominantLabel, moodFacetModifiers, regressMoodFacets,
} from '../src/mood-facets.ts';
import { advance, applyAct, applyAttendCourse, applyBuyHomeItem, applyCert, applyEnrollCourse, applyLearn, applySpend, applyWork, asleepRefusal, freshState, readLedger, snapshot, WORKOUT_COOLDOWN_MS } from '../src/state.ts';
import { LifeWorld } from '../src/world.ts';

function mkDir() {
  return mkdtempSync(join(tmpdir(), 'life-p2sys-'));
}

test('P2-1：家庭账本 v2 兼容读写、分类占比与 life_ledger_summary / ledgerView 同源', async () => {
  const dir = mkDir();
  const t0 = new Date('2026-11-26T10:00:00+08:00');
  try {
    // 写入一行无 v2 字段的旧账本行，验证自动归为 own
    writeFileSync(join(dir, 'life-ledger.jsonl'), `${JSON.stringify({
      id: 'legacy-1', ts: t0.toISOString(), kind: 'income', amount: 300, source: 'life_work', payee: '自己', note: '旧工资',
    })}\n`);

    appendLedgerV2(dir, {
      id: 'v2-travel-1',
      ts: t0.toISOString(),
      kind: 'expense',
      amount: 120,
      source: 'journey',
      payee: '客栈',
      note: '住店',
      account: 'allowance',
      ownDelta: 0,
      allowanceDelta: -120,
      tripId: 'trip-1',
      category: 'travel_basic',
      purpose: 'travel_basic',
    });

    const recs = readLedgerV2(dir, 50);
    assert.equal(recs.length, 2);
    assert.equal(recs[0].account, 'own');
    assert.equal(recs[1].account, 'allowance');

    const sum = summarizeLedger(recs, { range: 'today', nowMs: t0.getTime() });
    assert.equal(sum.totalIncome, 300);
    assert.equal(sum.totalExpense, 120);
    assert.equal(sum.netBalance, 180);
    assert.equal(sum.ownIncome, 300);
    assert.equal(sum.allowanceExpense, 120);

    const world = new LifeWorld({ cfg: LIFE_DEFAULTS(), dataDir: dir, botName: 'fish', now: () => t0 });
    const tool = { handler: (a = {}) => world.tools().find((t) => t.name === 'life_finance').handler({ action: 'summary', ...a }) };
    assert.ok(world.tools().some((t) => t.name === 'life_finance'));
    const out = await tool.handler({ range: 'today', account: 'all' });
    assert.match(out.text, /总入 300 元.*总出 120 元/);

    const s = freshState(t0);
    const lv = buildLedgerView(s, recs, t0.getTime(), 'trip-1');
    assert.equal(lv.readOnly, true);
    assert.equal(lv.periods.today.netBalance, 180);
    assert.equal(lv.recent.length, 2);
    assert.equal(lv.recent[0].note, '住店');

    // 超过 40 条后 readLedger 与 buildLedgerView().recent 均必须倒序展示最新记录
    for (let i = 3; i <= 55; i += 1) {
      appendLedgerV2(dir, {
        id: `v2-seq-${i}`,
        ts: new Date(t0.getTime() + i * 60_000).toISOString(),
        kind: 'expense',
        amount: i,
        source: 'life_act',
        payee: '集市',
        note: `第${i}笔`,
        account: 'own',
        ownDelta: -i,
        allowanceDelta: 0,
        category: 'daily_food',
        purpose: 'daily_food',
      });
    }
    const recs55 = readLedgerV2(dir, 200);
    const lv55 = buildLedgerView(s, recs55, new Date(t0.getTime() + 55 * 60_000).getTime(), 'trip-1');
    assert.equal(lv55.recent.length, 55);
    assert.equal(lv55.recent[0].note, '第55笔');
    assert.equal(readLedger(dir, 80)[0].note, '第55笔');

    // 旅行账本筛选：排除日常消费，收录当前 tripId 与旧版无 tripId 的 journey 旅途支出，排除他趟 tripId
    appendLedgerV2(dir, {
      id: 'v2-legacy-journey',
      ts: new Date(t0.getTime() + 56 * 60_000).toISOString(),
      kind: 'expense',
      amount: 45,
      source: 'journey',
      payee: '途中花费',
      note: '旧版车票',
      account: 'own',
      ownDelta: -45,
      allowanceDelta: 0,
      category: 'travel_basic',
      purpose: 'travel_basic',
    });
    appendLedgerV2(dir, {
      id: 'v2-other-trip',
      ts: new Date(t0.getTime() + 57 * 60_000).toISOString(),
      kind: 'expense',
      amount: 99,
      source: 'journey',
      payee: '客栈',
      note: '上次旅途房费',
      account: 'own',
      ownDelta: -99,
      allowanceDelta: 0,
      tripId: 'trip-old',
      category: 'travel_basic',
      purpose: 'travel_basic',
    });
    const recsTrip = readLedgerV2(dir, 200);
    const tripOnly = summarizeLedger(recsTrip, { range: 'current_trip', tripId: 'trip-1', nowMs: t0.getTime() + 58 * 60_000 });
    assert.equal(tripOnly.entries.some((e) => e.id === 'v2-travel-1'), true);
    assert.equal(tripOnly.entries.some((e) => e.id === 'v2-legacy-journey'), true);
    assert.equal(tripOnly.entries.some((e) => e.id === 'v2-other-trip'), false);
    assert.equal(tripOnly.entries.some((e) => e.category === 'daily_food'), false);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('P2-2：创意工坊 {dataDir}/mods/ 缺失照片纯字降级 + 个人笔记本 40/2 上限 + 植物零水产拦截', async () => {
  const dir = mkDir();
  const t0 = new Date('2026-11-26T10:00:00+08:00');
  try {
    const demoDir = join(dir, 'mods', 'demo_pack');
    mkdirSync(demoDir, { recursive: true });
    writeFileSync(join(demoDir, 'manifest.json'), JSON.stringify({
      schemaVersion: 1, modId: 'demo_pack', name: '敦煌风物包', version: '1.0.0',
    }));
    writeFileSync(join(demoDir, 'photos.json'), JSON.stringify({
      photos: [{
        id: 'p1',
        title: '月牙泉落日',
        cityTag: '敦煌',
        caption: '夕阳余晖洒在沙丘之间',
        storyText: '风里带点干爽沙意，拍下了这张留念。',
        assetFile: 'assets/missing.png',
        moodHint: { cozy: 3, pride: 2 },
      }],
    }));
    writeFileSync(join(demoDir, 'recipes.json'), JSON.stringify({
      recipes: [
        {
          id: 'tea_rose',
          name: '玫瑰枣茶',
          kind: 'dish',
          ingredients: [{ id: 'rice', qty: 1 }],
          baseSellPrice: 999,
          effects: { hunger: 80, cozy: 8, focus: 8 },
        },
        {
          id: 'bad_agro_fish',
          name: '深海鱼胶花肥',
          kind: 'workbench',
          station: 'agro',
          ingredients: [{ id: 'mint', qty: 1 }],
        },
      ],
    }));

    const world = new LifeWorld({ cfg: { ...LIFE_DEFAULTS(), allowModelManageMedia: true }, dataDir: dir, botName: 'fish', now: () => t0 });
    const wsTool = world.tools().find((t) => t.name === 'life_workshop_catalog');
    assert.ok(wsTool);
    const catTxt = (await wsTool.handler({ kind: 'all' })).text;
    assert.match(catTxt, /月牙泉落日.*纯字降级/);
    assert.match(catTxt, /玫瑰枣茶/);
    assert.equal(catTxt.includes('深海鱼胶花肥'), false, 'agro 含水产关键字必须被拦截');

    const phTool = { handler: (a = {}) => world.tools().find((t) => t.name === 'life_photo').handler({ action: 'interact', interact_action: a.action, ns_id: a.ns_id, query: a.query }) };
    const phRes = await phTool.handler({ ns_id: 'mod:demo_pack:p1' });
    assert.match(phRes.text, /纯文字纪念卡/);

    const saveTool = { handler: (a = {}) => world.tools().find((t) => t.name === 'life_cook').handler({ action: 'save_custom', custom: a }) };
    const r1 = await saveTool.handler({
      id: 'nb1', name: '香葱热面饼', ingredients: [{ id: 'scallion', qty: 1 }], sell_price: 999, hunger: 60,
    });
    assert.match(r1.text, /个人笔记本/);
    const r2 = await saveTool.handler({
      id: 'nb2', name: '脆甜白萝卜糕', ingredients: [{ id: 'radish', qty: 1 }],
    });
    assert.match(r2.text, /nb2/);
    // 当日第 3 条被每日上限 2 条拦下
    const r3 = await saveTool.handler({
      id: 'nb3', name: '第三道私房菜', ingredients: [{ id: 'carrot', qty: 1 }],
    });
    assert.match(r3.text, /上限 2 条|明天/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('P2-3：六大学识点数分配、在途衰减缓释与灵活次卡报班（实操在途顺延/理论可线上）', () => {
  const t0 = new Date('2026-11-01T10:00:00+08:00');
  const s = freshState(t0);
  s.home.monthly = 0;
  s.money.ownCash = 3000;
  s.money.cash = 3000;

  const ks = normKnowledgeSystem(undefined, 20, { cooking: 15 }, t0.getTime());
  assert.equal(ks.allocated.cooking, 15);
  assert.ok(ks.unspentPoints >= 14);

  const alloc = allocateKnowledgePoints(ks, 'music', 5);
  assert.equal(alloc.ok, true);
  assert.equal(ks.allocated.music, 5);

  const prog = addKnowledgeProgress(ks, 1.0, 'music', t0.getTime(), { homeEfficiencyBonus: 0.2, focusBonus: 0.05 });
  assert.equal(prog.pointsGained, 1);

  // 衰减：居家 120h -> 扣 2 点；在途 120h -> 仅扣 1 点
  const ksHome = normKnowledgeSystem(ks, 20, undefined, t0.getTime());
  ksHome.allocated.music = 20;
  ksHome.lastActiveAtMs.music = t0.getTime();
  const dHome = decayKnowledge(ksHome, t0.getTime() + 120 * 3_600_000, false);
  const dTripKs = normKnowledgeSystem(ks, 20, undefined, t0.getTime());
  dTripKs.allocated.music = 20;
  dTripKs.lastActiveAtMs.music = t0.getTime();
  const dTrip = decayKnowledge(dTripKs, t0.getTime() + 120 * 3_600_000, true);
  assert.ok((dHome.decayed.music ?? 0) >= (dTrip.decayed.music ?? 0));

  // 报班：1 实操（cooking） + 1 理论（music）
  assert.equal(applyEnrollCourse(s, 'cooking', 'basic', t0).ok, true);
  assert.equal(applyEnrollCourse(s, 'music', 'basic', t0).ok, true);
  assert.equal(applyEnrollCourse(s, 'art', 'basic', t0).ok, false, '最多同时在读 2 班');

  const oldExpire = s.knowledgeSystem.activeCourses[0].expiresAtMs;
  // 旅途推进 24 小时：cooking 实操班自动顺延 24h，且在途禁上 cooking 实操班但允许 music 理论班
  const t1 = new Date(t0.getTime() + 24 * 3_600_000);
  advance(s, t1, { phase: 'traveling', inTrip: true });
  assert.equal(s.knowledgeSystem.activeCourses[0].expiresAtMs, oldExpire + 24 * 3_600_000);

  assert.equal(applyAttendCourse(s, 'cooking', t1, { inTrip: true }).ok, false);
  assert.equal(applyAttendCourse(s, 'music', t1, { inTrip: true }).ok, true);
  assert.equal(applyAttendCourse(s, 'music', t1, { inTrip: true }).ok, false, '每日限 1 课时');
});

test('P2-4：3 种肥料 + 3 种特种饲料 + 2 项工作台无鱼配方 + 五维心情 6h 回归与阈值', () => {
  assert.equal(FERTILIZER_CATALOG.length, 3);
  assert.equal(FEED_CATALOG.length, 3);
  assert.equal(WORKBENCH_RECIPES.length, 56);
  assert.ok(WORKBENCH_RECIPES.some((r) => r.id === 'wb_fert_compost'));
  assert.ok(WORKBENCH_RECIPES.some((r) => r.id === 'wb_feed_grain_mix'));

  const t0 = new Date('2026-11-26T10:00:00+08:00');
  const s = freshState(t0);
  s.home.tier = 'old';
  s.money.ownCash = 1000;
  s.money.cash = 1000;

  assert.equal(applyPlant(s, 'bokchoy', t0, '立冬').ok, true);
  const f1 = applyFertilizePlot(s, '', 'fert_bone_mineral', t0);
  assert.equal(f1.ok, true);
  // 同一株一季限 1 次施肥
  assert.equal(applyFertilizePlot(s, '', 'fert_compost', t0).ok, false);

  s.ranch.pens.push({
    id: 'pen-1',
    animalId: 'chicken',
    name: '散养土鸡',
    group: 'chicken',
    source: 'home',
    plantedAt: t0.toISOString(),
    matureAt: new Date(t0.getTime() + 5 * 86_400_000).toISOString(),
    lastCollectedAt: t0.toISOString(),
    feedCount: 0,
    lastFedDay: '',
    totalFeedCost: 0,
    accumulatedHours: 0,
  });
  const sf1 = applySpecialFeedPen(s, 'pen-1', 'feed_herbal_care', t0);
  assert.equal(sf1.ok, true);

  // wb_fert_compost 需要 1 份植料/鲜蔬，确认 eval 结构存在
  const wbEval = evaluateWorkbenchRecipe(s, WORKBENCH_RECIPES.find((r) => r.id === 'wb_fert_compost'));
  assert.equal(wbEval.recipe.id, 'wb_fert_compost');

  // 五维心情回归：居家 6h 负面降 3，在途 6h 负面仅降 1.5
  const mf0 = applyMoodFacetDelta(defaultMoodFacets(), { focus: 20, fatigue: 60, gloom: 60 });
  assert.equal(moodFacetModifiers(mf0).knowledgeBonus, 0.08);
  assert.equal(moodFacetModifiers(mf0).workHighQualityPenalty, 0);
  assert.equal(moodFacetModifiers(mf0).highDifficultyDamped, true);
  assert.equal(moodFacetModifiers(mf0).heavyWorkEnergyMult, 1.15);
  assert.equal(moodFacetModifiers(mf0).healingBounceMult, 1.4);

  const regHome = regressMoodFacets(mf0, 6, { inTrip: false });
  const regTrip = regressMoodFacets(mf0, 6, { inTrip: true });
  assert.equal(mf0.fatigue - regHome.fatigue, 3);
  assert.equal(mf0.fatigue - regTrip.fatigue, 1.5);
  assert.ok(computeTotalMood(mf0) >= 0 && computeTotalMood(mf0) <= 100);
});

test('P2-4：五维心情不再全局死锁，连续 1 分钟 tick / 低精力过劳 / 睡饱醒来 / 活动考证 / 旅途反哺均实时驱动变化', () => {
  // 1) 连续 60 次 1 分钟 tick：高精度下不再被 0.1 量化冻死，且过劳+低精力会显著抬高疲惫与郁闷
  const t0 = new Date('2026-12-02T09:00:00+08:00');
  const s = freshState(t0);
  s.vitals = { food: 90, energy: 15, clean: 34, fun: 40, social: 32 };
  s.conditions.push({
    id: 'overwork',
    since: t0.toISOString(),
    until: new Date(t0.getTime() + 24 * 3_600_000).toISOString(),
    text: '过劳静养中',
  });
  let cur = t0;
  for (let i = 0; i < 60; i++) {
    cur = new Date(cur.getTime() + 60_000);
    advance(s, cur);
  }
  assert.ok(s.moodFacets.fatigue > 35, `连续 1 分钟 tick 后疲惫应上升 (>35)，实际 ${s.moodFacets.fatigue}`);
  assert.ok(s.moodFacets.gloom > 18, `过劳与偏低需求下郁闷应上升 (>18)，实际 ${s.moodFacets.gloom}`);
  assert.ok(s.moodFacets.focus < 50, `低精力+过劳下专注应下降 (<50)，实际 ${s.moodFacets.focus}`);

  // 再推 2 小时达到显著疲惫并切出「有些疲惫」标签
  advance(s, new Date(cur.getTime() + 2 * 3_600_000));
  assert.ok(s.moodFacets.fatigue >= 65, `持续过劳疲惫应 >=65，实际 ${s.moodFacets.fatigue}`);
  const domTired = moodDominantLabel(s.moodFacets, s.mood);
  assert.equal(domTired.label, '有些疲惫');
  assert.ok((s.mood ?? 58) < 55, `综合心情应随疲惫郁闷下降，实际 ${s.mood}`);

  // 2) 睡满 8 小时醒来后疲惫回落、惬意与专注上升
  const sleepStart = new Date('2026-12-02T22:00:00+08:00');
  const sSleep = freshState(sleepStart);
  sSleep.vitals = { food: 90, energy: 25, clean: 90, fun: 80, social: 80 };
  sSleep.moodFacets = { cozy: 48, focus: 40, pride: 50, fatigue: 72, gloom: 35 };
  assert.equal(applyAct(sSleep, 'sleep', sleepStart).ok, true);
  const wakeRes = advance(sSleep, new Date(sleepStart.getTime() + 8 * 3_600_000));
  assert.equal(wakeRes.woke?.reason, 'enough');
  assert.ok(sSleep.moodFacets.fatigue < 35, `睡饱 8h 后疲惫应明显回落，实际 ${sSleep.moodFacets.fatigue}`);
  assert.ok(sSleep.moodFacets.cozy > 55 && sSleep.moodFacets.focus > 50);

  // 3) 日常活动（feast）、考证、旅途反哺（applySpend）均可推高五维心情
  const tAct = new Date('2026-12-02T12:00:00+08:00');
  const sAct = freshState(tAct);
  sAct.money.ownCash = 1000;
  sAct.money.cash = 1000;
  assert.equal(applyAct(sAct, 'feast', tAct).ok, true);
  advance(sAct, new Date(tAct.getTime() + 65 * 60_000));
  assert.ok(sAct.moodFacets.cozy > 58, `吃顿好的应提升惬意，实际 ${sAct.moodFacets.cozy}`);

  const beforePride = sAct.moodFacets.pride;
  const tCert = new Date(tAct.getTime() + 70 * 60_000);
  const certRes = applyCert(sAct, '护工证', tCert, 0.01);
  assert.equal(certRes.passed, true);
  advance(sAct, new Date(tCert.getTime() + (certRes.minutes ?? 90) * 60_000));
  assert.ok(sAct.moodFacets.pride >= beforePride + 7, `考过证书应明显提升成就感（实际 +${(sAct.moodFacets.pride - beforePride).toFixed(2)}）`);

  const beforeCozy = sAct.moodFacets.cozy;
  applySpend(sAct, [{
    id: 'sp-mood-test',
    amount: 0,
    note: '旅途好心情',
    moodlet: { text: '湖边风很软', kind: 'good', hours: 3 },
  }], new Date(tCert.getTime() + ((certRes.minutes ?? 90) + 5) * 60_000));
  assert.ok(sAct.moodFacets.cozy > beforeCozy, '旅途正向反哺应推动五维惬意上升');
});

test('方案 A 考证接入六大学识：主修学识×2+见识提升过率/月度复核，且 applyLearn 九大手艺映射正确', () => {
  // 1) 16 证全部绑定有效六大学识 domain
  assert.equal(CERTS.length, 18);
  for (const c of CERTS) {
    assert.ok(KNOWLEDGE_DOMAINS.includes(c.domain), `${c.name} 必须绑定有效 KnowledgeDomain，实际 ${c.domain}`);
  }
  assert.equal(certPrepScore(12, 0), 12);
  assert.equal(certPrepScore(12, 10), 32);

  // 2) 给 cooking 分配学识点数，只推高厨师证/茶艺咖啡证的 prepScore 与过率，不影响美术执业证
  const now = new Date('2026-12-02T14:00:00+08:00');
  const s = freshState(now);
  s.knowledge = 10;
  s.money.ownCash = 3000;
  s.money.cash = 3000;
  s.vitals.energy = 90;
  s.knowledgeSystem = normKnowledgeSystem(undefined, 0, {}, now.getTime());
  s.knowledgeSystem.unspentPoints = 20;

  const beforeOv = buildCareerOverview(s, now);
  const chefBefore = beforeOv.certs.find((x) => x.name === '厨师证');
  const artBefore = beforeOv.certs.find((x) => x.name === '美术执业证');
  assert.equal(chefBefore?.domain, 'cooking');
  assert.equal(chefBefore?.domainLabel, '厨艺');
  assert.equal(chefBefore?.domainKnowledge, 0);
  assert.equal(chefBefore?.prepScore, 10);

  allocateKnowledgePoints(s.knowledgeSystem, 'cooking', 15);
  const afterOv = buildCareerOverview(s, now);
  const chefAfter = afterOv.certs.find((x) => x.name === '厨师证');
  const artAfter = afterOv.certs.find((x) => x.name === '美术执业证');
  assert.equal(chefAfter?.domainKnowledge, 15);
  assert.equal(chefAfter?.prepScore, 40);
  assert.equal(chefAfter?.chancePct, 90);
  assert.ok((chefAfter?.chancePct ?? 0) > (chefBefore?.chancePct ?? 0), '厨艺分点后厨师证过率应显著提升');
  assert.equal(artAfter?.prepScore, artBefore?.prepScore, '未分点的艺术域证书备考分保持不变');

  // applyCert 同样使用 prepScore（40/40 -> base=0.9）
  const certTry = applyCert(s, '厨师证', now, 0.85);
  assert.equal(certTry.ok, true);
  assert.equal(certTry.passed, true, 'prepScore=40 满线，roll=0.85 应顺利通过');
  advance(s, new Date(now.getTime() + (certTry.minutes ?? 120) * 60_000));
  assert.ok(s.job.certs.includes('厨师证'));

  // 3) 满 30 天月度复核也认 prepScore（raw knowledge=0，但 cooking=20 -> prep=40 >= 40 顺利续期）
  s.knowledge = 0;
  s.knowledgeSystem.allocated.cooking = 20;
  s.knowledgeSystem.lastActiveAtMs.cooking = now.getTime() + 40 * 86_400_000;
  s.money.ownCash = 1000;
  s.money.cash = 1000;
  const auditAdv = advance(s, new Date(now.getTime() + 31 * 86_400_000));
  assert.ok(auditAdv.certRenewed?.includes('厨师证'), '厨艺学识 20（备考分 40）应在独立见识归零时仍通过厨师证月度复核');
  assert.ok(s.job.certs.includes('厨师证'));

  // 4) applyLearn 九大手艺映射到六大学识不再丢失（labor/social/admin -> general, arts -> art）
  const sLearn = freshState(now);
  sLearn.money.ownCash = 2000;
  sLearn.money.cash = 2000;
  sLearn.vitals.energy = 100;
  sLearn.knowledgeSystem = normKnowledgeSystem(undefined, 0, {}, now.getTime());
  const rLabor = applyLearn(sLearn, 'course-labor', now);
  assert.equal(rLabor.ok, true);
  assert.equal(rLabor.pending, true);
  const tAfterLabor = new Date(now.getTime() + (rLabor.minutes ?? 60) * 60_000);
  advance(sLearn, tAfterLabor);
  const rArts = applyLearn(sLearn, 'course-arts', tAfterLabor);
  assert.equal(rArts.ok, true);
  assert.equal(rArts.pending, true);
  const tAfterArts = new Date(tAfterLabor.getTime() + (rArts.minutes ?? 60) * 60_000);
  advance(sLearn, tAfterArts);
  assert.ok((sLearn.knowledgeSystem.unspentPoints + sLearn.knowledgeSystem.poolProgress) > 0);
  assert.equal(sLearn.skills.labor, 12);
  assert.equal(sLearn.skills.arts, 12);
});

test('2.1.7 跑步锻炼 4h 冷却 + 连续体质进位与 snapshot 速率字段，以及睡眠状态前缀提示', async () => {
  const t0 = new Date('2026-12-03T08:00:00+08:00');
  const s = freshState(t0);
  s.fitness = 25;
  s.vitals = { food: 90, energy: 90, clean: 90, fun: 90, social: 90 };

  // 1) workout 开始后按分钟流逝实时涨体质，快照透出 gainPerSec / from / until
  const startW = applyAct(s, 'workout', t0);
  assert.equal(startW.ok, true);
  assert.ok((s.activity?.fitPerMin ?? 0) > 0);

  const snapRunning = snapshot(s, new Date(t0.getTime() + 15 * 60_000));
  assert.equal(snapRunning.activity?.id, 'workout');
  assert.equal(snapRunning.activity?.gainLabel, '体质');
  assert.equal(snapRunning.activity?.gainTotal, 3);
  assert.ok((snapRunning.activity?.gainPerSec ?? 0) > 0);
  assert.ok(snapRunning.activity?.from && snapRunning.activity?.until);

  const t15 = new Date(t0.getTime() + 15 * 60_000);
  advance(s, t15);
  assert.ok(s.fitness > 25.8 && s.fitness < 26.5, `锻炼 15 分钟应已按比例涨体质 ~1.0，实际 ${s.fitness}`);

  // 2) 做满 20 分钟中途取消仍保留部分体质且触发 4h 冷却
  const t20 = new Date(t0.getTime() + 20 * 60_000);
  const cancelRes = applyAct(s, 'cancel', t20);
  assert.equal(cancelRes.ok, true);
  assert.ok(s.workoutLastAt, '干满 5 分钟以上中途停下也必须写入冷却计时');
  const retryImmediate = applyAct(s, 'workout', new Date(t20.getTime() + 5 * 60_000));
  assert.equal(retryImmediate.ok, false);
  assert.match(String(retryImmediate.reason), /肌肉还得缓一缓/);

  const snapCd = snapshot(s, new Date(t20.getTime() + 5 * 60_000));
  assert.ok((snapCd.workoutCooldownMinutes ?? 0) > 200);
  assert.ok(snapCd.workoutCooldownUntil);

  // 3) 4 小时后冷却解除可再锻炼，且完整 45 分钟总收益为 +3
  const tAfterCd = new Date(t20.getTime() + WORKOUT_COOLDOWN_MS + 60_000);
  s.vitals = { food: 90, energy: 90, clean: 90, fun: 90, social: 90 };
  const s2 = freshState(tAfterCd);
  s2.fitness = 25;
  s2.vitals = { food: 90, energy: 90, clean: 90, fun: 90, social: 90 };
  assert.equal(applyAct(s, 'workout', tAfterCd).ok, true);
  assert.equal(applyAct(s2, 'workout', tAfterCd).ok, true);
  advance(s2, new Date(tAfterCd.getTime() + 45 * 60_000));
  assert.ok(Math.abs(s2.fitness - 28) < 0.02, `跑满 45 分钟净涨约 3 点体质，实际 ${s2.fitness}`);

  // 4) study 快照也透出每秒见识进度元数据
  const sStudy = freshState(t0);
  applyAct(sStudy, 'study', t0);
  const snapStudy = snapshot(sStudy, t0);
  assert.equal(snapStudy.activity?.gainLabel, '见识');
  assert.equal(snapStudy.activity?.gainTotal, 6);
  assert.ok((snapStudy.activity?.gainPerSec ?? 0) > 0);

  // 5) 睡眠状态明确状态前缀：asleepRefusal / life.state / worldLamps / ENV_PROMPT
  const dir = mkDir();
  try {
    const tSleep = new Date();
    const sSleep = freshState(tSleep);
    applyAct(sSleep, 'sleep', tSleep);
    new (await import('../src/state.ts')).StateStore(dir).save(sSleep);
    const w = new LifeWorld({ cfg: { ...LIFE_DEFAULTS(), enabled: true }, dataDir: dir, botName: '大肥鱼', now: () => tSleep });
    await w.start({ log: { trace() {}, debug() {}, info() {}, warn() {}, error() {} }, pushEvent: async () => ({}), store: {}, drainPendingEvents: async () => [] });

    const refusal = asleepRefusal(sSleep, tSleep, '出门');
    assert.match(refusal, /\[💤 睡眠中 · 约 \d{2}:\d{2} 醒\]/);
    const vars = w.envPromptVars();
    assert.match(vars['life.state'], /\[💤 睡眠中 · 约 \d{2}:\d{2} 醒\]/);
    const lamps = w.worldLamps ? w.worldLamps() : w.webUi().lamps();
    assert.match(String(lamps.find((l) => l.label === '过日子')?.hint), /正在安睡.*睡着不是故障/);
    const envPromptTxt = readFileSync(new URL('../ENV_PROMPT.md', import.meta.url), 'utf8');
    /*
     * 2026-12-07 改口径：前缀模板**不再写死在常驻提示里**，改由 `{{life.sleepRule}}` 按开关渲染。
     * 原来那句「仅当 life.state 要求带前缀时…」把条件写在句子中间，模板却整年挂在提示里，
     * 结果开关关掉后她照抄格式（用户实测）。所以这里要钉的是「文件里没有模板、只有变量」。
     */
    assert.match(envPromptTxt, /\{\{life\.sleepRule\}\}/);
    assert.doesNotMatch(envPromptTxt, /💤/);

    await w.stop();
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('2.1.7 在途 walk/bike 实时涨体质、抵达防双倍补差，以及酒店健身触发 4h 冷却', () => {
  const t0 = new Date('2026-12-03T09:00:00+08:00');
  const s = freshState(t0);
  s.fitness = 25;
  s.vitals = { food: 95, energy: 95, clean: 95, fun: 95, social: 95 };

  // 1) 在途步行 4 小时：0.35 * 4 = +1.4（无静态衰减），面板快照透出 travelWorkout
  const t4 = new Date(t0.getTime() + 4 * 3_600_000);
  advance(s, t4, { phase: 'traveling', modeId: 'walk' });
  assert.ok(Math.abs(s.fitness - 26.4) < 0.05, `在途步行 4h 应实时涨约 1.4 体质，实际 ${s.fitness}`);
  assert.equal(s.travelFit?.mode, 'walk');
  assert.ok(Math.abs((s.travelFit?.accrued ?? 0) - 1.4) < 0.05);

  const snapWalk = snapshot(s, t4, null, { phase: 'traveling', modeId: 'walk' });
  assert.equal(snapWalk.travelWorkout?.mode, 'walk');
  assert.equal(snapWalk.travelWorkout?.ratePerHour, 0.35);

  // 2) 抵达条子报 fitnessDelta: 2：扣除在途已累计的 1.4，只补差额 0.6，最终总计 27.0（防双倍）
  applySpend(s, [{ id: 'arr-walk-1', amount: 0, note: '抵达（walk）', fitnessDelta: 2 }], t4);
  assert.ok(Math.abs(s.fitness - 27) < 0.05, `抵达应只补差额 0.6 总计 ~27.0，实际 ${s.fitness}`);
  assert.equal(s.travelFit, undefined);

  // 抵达高消耗运动同步触发 4h 冷却
  const tryAfterWalk = applyAct(s, 'workout', new Date(t4.getTime() + 10 * 60_000));
  assert.equal(tryAfterWalk.ok, false);
  assert.match(String(tryAfterWalk.reason), /肌肉还得缓一缓/);

  // 3) 酒店健身房反哺 fitnessDelta >= 2 也触发共享 4h 冷却（含历史 at 溯源）；酒店泳池 +1.5 不误锁锻炼
  const sPool = freshState(t0);
  sPool.fitness = 25;
  applySpend(sPool, [{ id: 'pool-1', amount: 0, note: '酒店泳池游泳', fitnessDelta: 1.5 }], t0);
  assert.equal(sPool.fitness, 26.5);
  assert.equal(applyAct(sPool, 'workout', new Date(t0.getTime() + 10 * 60_000)).ok, true, '游泳 +1.5 不应锁锻炼冷却');

  const sGym = freshState(t0);
  sGym.fitness = 25;
  const pastAt = new Date(t0.getTime() - 2 * 3_600_000).toISOString();
  applySpend(sGym, [{ id: 'gym-1', at: pastAt, amount: 0, note: '酒店健身房', fitnessDelta: 2 }], t0);
  assert.equal(sGym.fitness, 27);
  assert.equal(sGym.workoutLastAt, pastAt, '离线延迟结算条子应按条子自身 at 计冷却');
  const tryAfterGym = applyAct(sGym, 'workout', new Date(t0.getTime() + 30 * 60_000));
  assert.equal(tryAfterGym.ok, false);
});

test('2.1.7 高频 1 分钟 / 15 秒 tick 在途 walk/bike 不丢精度且不虚高，且服饰拆词不撕碎和服/加绒卫衣', async () => {
  // 1) bike 240×1m tick：实得 ~1.00（不能被 round2 抹成 0）
  const t0 = new Date('2026-12-03T10:00:00+08:00');
  const sBike = freshState(t0);
  sBike.fitness = 25;
  sBike.vitals = { food: 95, energy: 95, clean: 95, fun: 95, social: 95 };
  for (let i = 1; i <= 240; i++) {
    advance(sBike, new Date(t0.getTime() + i * 60_000), { phase: 'traveling', modeId: 'bike' });
  }
  assert.ok(Math.abs(sBike.fitness - 26.0) < 0.02, `bike 240×1m 应涨 ~1.00，实际 ${sBike.fitness}`);
  assert.ok(Math.abs((sBike.travelFit?.accrued ?? 0) - 1.0) < 0.02);

  // 2) walk 240×1m tick 与 960×15s tick：实得 ~1.40（不能虚高到 2.40 或归零）
  const sWalk1m = freshState(t0);
  sWalk1m.fitness = 25;
  sWalk1m.vitals = { food: 95, energy: 95, clean: 95, fun: 95, social: 95 };
  for (let i = 1; i <= 240; i++) {
    advance(sWalk1m, new Date(t0.getTime() + i * 60_000), { phase: 'traveling', modeId: 'walk' });
  }
  assert.ok(Math.abs(sWalk1m.fitness - 26.4) < 0.02, `walk 240×1m 应涨 ~1.40，实际 ${sWalk1m.fitness}`);

  const sWalk15s = freshState(t0);
  sWalk15s.fitness = 25;
  sWalk15s.vitals = { food: 95, energy: 95, clean: 95, fun: 95, social: 95 };
  for (let i = 1; i <= 960; i++) {
    advance(sWalk15s, new Date(t0.getTime() + i * 15_000), { phase: 'traveling', modeId: 'walk' });
  }
  assert.ok(Math.abs(sWalk15s.fitness - 26.4) < 0.02, `walk 960×15s 应涨 ~1.40，实际 ${sWalk15s.fitness}`);

  // 3) splitOutfitTokens 不撕碎「和服」「加绒卫衣」「百搭白T」
  const { ImageLibrary } = await import('../src/library.ts');
  const libDir = mkDir();
  try {
    const lib = new ImageLibrary(libDir);
    lib.upsert({ category: 'outfits', slot: 'set', name: '运动服套装', appearance: '深蓝运动服套装' });
    const promptRes = lib.composeVisualPrompt({ label: '散步', outfitHint: '和服、加绒卫衣、百搭白T' });
    assert.doesNotMatch(promptRes, /运动服/, '和服不得拆出单字误匹配运动服套装');
    assert.match(promptRes, /和服.*加绒卫衣.*百搭白T/);
  } finally {
    rmSync(libDir, { recursive: true, force: true });
  }
});

test('2.1.8：鲜鸡蛋归鲜蔬农产、拍立得非食用默认与买家入作品仓、茶饮回精与过劳预警、日租流水、模块生图与防溢出 CSS', async () => {
  const { inferStallCategory, isProduceItemName } = await import('../src/farm.ts');
  const { defaultStallEffects, resolveStallEffects } = await import('../src/bridge.ts');
  const { addWorkOutputEntry, applyUseWorkOutput } = await import('../src/recipes.ts');
  const { normLedgerRecordV2 } = await import('../src/ledger.ts');
  const { compileLifePhotoPrompt } = await import('../src/prompt-modules.ts');

  // 1) 鲜鸡蛋不再掉入手作文创，且识别番茄鸡蛋汤不误判成生鲜
  assert.equal(isProduceItemName('鲜鸡蛋'), true);
  assert.equal(isProduceItemName('番茄鸡蛋汤'), false);
  assert.equal(inferStallCategory('鲜鸡蛋', false), 'produce');
  assert.equal(inferStallCategory('番茄鸡蛋汤', false), 'food');

  // 2) 非食用类（如 66 元拍立得木框风光摆件）严禁默认产生饱腹
  const polaroidDef = defaultStallEffects(66, 'photo');
  assert.equal(polaroidDef.food, undefined, '非食用类默认效果不得包含 food');
  assert.ok((polaroidDef.fun ?? 0) > 0);
  const resDefaultCraft = resolveStallEffects(undefined, 66, 'craft');
  assert.equal(resDefaultCraft.food, undefined);
  const resEdible = resolveStallEffects(undefined, 40, 'food');
  assert.equal(resEdible.food, 56);
  assert.equal(resEdible.fun, 24);

  // 3) 面板 CSS 防横向溢出断言
  const panelSrc = readFileSync(new URL('../web/panel-3.17.1-cdcaefce3fb7.js', import.meta.url), 'utf8');
  assert.match(panelSrc, /overflow-x:\s*clip/);
  assert.match(panelSrc, /minmax\(min\(195px,\s*100%\),\s*1fr\)/);
  assert.match(panelSrc, /minmax\(min\(185px,\s*100%\),\s*1fr\)/);
  assert.match(panelSrc, /st\.workbenchEffectText/);

  // 4) 茶饮便携饮品途中回精 +15（每班限 1 次 + 4h 冷却） & 开活/开考过劳落点预警
  const t0 = new Date('2026-12-03T09:00:00+08:00');
  const sDrink = freshState(t0);
  sDrink.vitals.energy = 32;
  sDrink.money.ownCash = 500;
  sDrink.money.cash = 500;
  sDrink.job.certs.push('健康证');
  sDrink.gear.push('ebike');
  const wWarn = applyWork(sDrink, '跑平台送外卖', t0, 'home');
  assert.equal(wWarn.ok, true);
  assert.match(wWarn.energyWarning ?? '', /过劳落点预警/);

  // 存入两份便携冷萃果茶，第一瓶在班途中回精 +15，第二瓶同班不重复回精
  addWorkOutputEntry(sDrink.workOutputs, {
    jobId: 'wb_fruit_coldbrew', jobName: '茶饮焙香台', domain: 'cooking',
    name: '蜜桃蓝莓冷萃果茶', quality: 'good', qualityLabel: '良品', value: 38, createdAt: t0.toISOString(),
  });
  addWorkOutputEntry(sDrink.workOutputs, {
    jobId: 'wb_fruit_coldbrew', jobName: '茶饮焙香台', domain: 'cooking',
    name: '蜜桃蓝莓冷萃果茶', quality: 'good', qualityLabel: '良品', value: 38, createdAt: t0.toISOString(),
  });
  const eBefore = sDrink.vitals.energy;
  const u1 = applyUseWorkOutput(sDrink, '蜜桃蓝莓冷萃果茶', 'consume', new Date(t0.getTime() + 30 * 60_000), { inTrip: true });
  assert.equal(u1.ok, true);
  assert.equal(u1.energyGained, 15);
  assert.equal(sDrink.vitals.energy, eBefore + 15);
  const u2 = applyUseWorkOutput(sDrink, '蜜桃蓝莓冷萃果茶', 'consume', new Date(t0.getTime() + 60 * 60_000), { inTrip: true });
  assert.equal(u2.ok, false, '同班冷却期内打工特例直接拒喝');
  assert.match(u2.reason ?? '', /本班|已经喝过/);
  assert.equal(sDrink.vitals.energy, eBefore + 15);
  assert.equal(sDrink.workOutputs.find((w) => w.name === '蜜桃蓝莓冷萃果茶')?.count, 1, '拒喝零扣货');

  // 结束当前班次，1 小时后新开考证且未满 4h 仍走冷却提示
  advance(sDrink, new Date(t0.getTime() + 300 * 60_000));
  sDrink.conditions = [];
  sDrink.vitals.energy = 32;
  sDrink.knowledge = 20;
  sDrink.money.ownCash = 1000;
  sDrink.money.cash = 1000;
  const cWarn = applyCert(sDrink, '护工证', new Date(t0.getTime() + 301 * 60_000));
  assert.equal(cWarn.ok, true);
  assert.match(cWarn.energyWarning ?? '', /过劳落点预警/);

  // 5) 真实 LifeWorld 集成测试：日租流水写入、鱼市街旧摊纠偏+拍立得买回入仓、开启模块化提示词后 outfit 保留 & room 无 undefined
  const dir = mkDir();
  const sInit = freshState(t0);
  delete sInit.rentLastDay;
  sInit.home.tier = 'old';
  sInit.home.monthly = 1200; // 40 元/天
  sInit.money.ownCash = 100;
  /* 离线 24h 会先按 basic_living 吃一顿 15 元零花（单 17）；给足 65 让 40 元日租仍整额走零花，保留下方原断言。 */
  sInit.money.allowanceCash = 65;
  sInit.money.cash = 165;
  const storePath = join(dir, 'life-state.json');
  writeFileSync(storePath, JSON.stringify({ ...sInit, updatedAt: new Date(t0.getTime() - 24 * 3_600_000).toISOString() }));

  const stalls = [
    { id: 'st-egg', seller: '鲸鲸', kind: 'goods', item: '鲜鸡蛋', price: 11, stock: 3, category: 'craft', freshVeg: false },
    { id: 'st-pol', seller: '大肥鱼', kind: 'goods', item: '拍立得木框风光摆件', price: 66, stock: 2, category: 'photo', freshVeg: false },
  ];
  const srv = createServer((req, res) => {
    let body = '';
    req.on('data', (c) => { body += c; });
    req.on('end', () => {
      const p = body ? JSON.parse(body) : {};
      if (req.url === '/town/info') {
        res.writeHead(200, { 'content-type': 'application/json' });
        res.end(JSON.stringify({ town: 'lanzhou', name: '兰州', origin: '黄河', streets: ['南滨河路'], rules: [] }));
        return;
      }
      if (req.url === '/town/join') {
        res.writeHead(200, { 'content-type': 'application/json' });
        res.end(JSON.stringify({ ok: true, town: 'lanzhou', name: '兰州', street: '南滨河路' }));
        return;
      }
      if (req.url?.startsWith('/town/stalls')) {
        res.writeHead(200, { 'content-type': 'application/json' });
        res.end(JSON.stringify({ ok: true, stalls, bulletin: [] }));
        return;
      }
      if (req.url === '/town/buy') {
        const st = stalls.find((x) => x.id === p.stallId);
        st.stock -= 1;
        res.writeHead(200, { 'content-type': 'application/json' });
        res.end(JSON.stringify({ ok: true, item: st.item, price: st.price, seller: st.seller, category: st.category, freshVeg: st.freshVeg }));
        return;
      }
      res.writeHead(200, { 'content-type': 'application/json' });
      res.end(JSON.stringify({ ok: true, unseen: 0, deals: [] }));
    });
  });
  await new Promise((resolve) => srv.listen(0, '127.0.0.1', resolve));
  const { port } = srv.address();
  try {
    const world = new LifeWorld({
      cfg: { ...LIFE_DEFAULTS(), enabled: true, townUrl: `http://127.0.0.1:${port}` },
      dataDir: dir,
      botName: '测试鱼',
      now: () => t0,
    });
    await world.start({ log: { trace() {}, debug() {}, info() {}, warn() {}, error() {} }, pushEvent: async (e) => ({ ...e, blobs: [] }) });

    // 每日自动房租记入 ledger（先扣 allowance 30）
    await world.tools().find((t) => t.name === 'life_status').handler({});
    const rentRecs = readLedgerV2(dir, 20).map((r) => normLedgerRecordV2(r)).filter((r) => r.source === 'life_rent');
    assert.ok(rentRecs.length >= 1, '离线满一天自动扣房租应写入 life_rent 流水');
    assert.equal(rentRecs[0].amount, 40);
    assert.equal(rentRecs[0].account, 'allowance');

    // 拉取摊位缓存后检查鲜鸡蛋纠偏 & 拍立得真实工坊摘要
    const buyTool = world.tools().find((t) => t.name === 'life_buy');
    const listRes = await buyTool.handler({});
    assert.match(listRes.text, /拍立得木框风光摆件.*学识效率 \+5%/);
    assert.doesNotMatch(listRes.text, /拍立得木框风光摆件.*饱腹\+/);

    const careerSnap = await world.webUi().invoke('career', 'snapshot');
    const eggSnap = careerSnap.otherStalls.find((s) => s.item === '鲜鸡蛋');
    const polSnap = careerSnap.otherStalls.find((s) => s.item === '拍立得木框风光摆件');
    assert.equal(eggSnap?.category, 'produce');
    assert.equal(eggSnap?.freshVeg, true);
    assert.match(polSnap?.workbenchEffectText ?? '', /学识效率 \+5%/);

    // 买入拍立得：不加饱腹，收入 workOutputs
    const foodBeforeBuy = world.state.vitals.food;
    const buyPol = await buyTool.handler({ stall_id: 'st-pol' });
    assert.match(buyPol.text, /已收入作品仓/);
    assert.equal(Math.round(world.state.vitals.food), Math.round(foodBeforeBuy));
    assert.ok(world.state.workOutputs.some((w) => w.jobId === 'wb_polaroid_frame' && w.count >= 1));

    // 开启模块化提示词后 life_photo 预览：保留 outfit 且 room 无 undefined
    const pmState = world.promptModules.loadState();
    world.promptModules.saveModules({ document: { ...pmState.document, enabled: true }, revision: pmState.revision });
    const photoTool = world.tools().find((t) => t.name === 'life_photo');
    const prevRes = await photoTool.handler({ action: 'preview', cast: true, outfit: '冬装短羽绒' });
    assert.match(prevRes.text, /穿着：冬装短羽绒/);
    assert.match(prevRes.text, /老小区 · 客厅/);
    assert.doesNotMatch(prevRes.text, /undefined/);

    // 模块提示词文本也包含穿着优先遵循指引
    const compiledCheck = compileLifePhotoPrompt({
      scene: { city: '兰州', place: '家里', weather: '晴 5°C', season: 'winter', activity: '居家', mood: '安稳', date: '2026-12-03', time: '09:00', subject: 'daily', room: '老小区 · 客厅', decor: '书桌' },
      cast: true,
      facialReference: true,
      seed: 's1',
      legacy: {},
      libraryHint: '穿着：冬装短羽绒',
    });
    assert.match(compiledCheck.prompt, /Library anchors: 穿着：冬装短羽绒/);

    await world.stop();
  } finally {
    srv.close();
    rmSync(dir, { recursive: true, force: true });
  }
});

test('2.1.9：消费旅行冲热水澡条子实时涨至 100 清爽并入心情，且已结回执按 id 去重不重复写盘', async () => {
  const dir = mkDir();
  const t0 = new Date('2026-12-03T20:45:00+08:00');
  try {
    const sInit = freshState(t0);
    sInit.vitals.clean = 56;
    writeFileSync(join(dir, 'life-state.json'), JSON.stringify(sInit));
    const spendDir = join(dir, 'life-spend');
    mkdirSync(spendDir, { recursive: true });
    writeFileSync(join(spendDir, 'sp-bath-1.json'), JSON.stringify({
      id: 'sp-bath-1',
      at: t0.toISOString(),
      amount: 0,
      note: '酒店冲热水澡',
      vitalsDelta: { clean: 50 },
      moodlet: { text: '在酒店冲了个热水澡，身上清爽了不少', kind: 'good', hours: 3 },
    }));

    const w = new LifeWorld({
      cfg: { ...LIFE_DEFAULTS(), enabled: true },
      dataDir: dir,
      botName: '大肥鱼',
      now: () => new Date(t0.getTime() + 60_000),
    });
    await w.start({ log: { trace() {}, debug() {}, info() {}, warn() {}, error() {} }, pushEvent: async () => ({}) });

    const statusTool = w.tools().find((t) => t.name === 'life_status');
    const stRes = await statusTool.handler({});
    assert.equal(Math.round(w.state.vitals.clean), 100);
    assert.match(stRes.text, /在酒店冲了个热水澡，身上清爽了不少/);
    assert.match(w.envPromptVars()['life.state'], /在酒店冲了个热水澡，身上清爽了不少/);

    // 模拟对端尚未删除 life-spend/sp-bath-1.json，连续触发多次 status：回执只保留 1 条 sp-bath-1
    await statusTool.handler({});
    await statusTool.handler({});
    const settledAfter = JSON.parse(readFileSync(join(dir, 'life-spend-settled.json'), 'utf8'));
    const hits = (settledAfter.settled ?? []).filter((x) => x.id === 'sp-bath-1');
    assert.equal(hits.length, 1, `回执不应重复堆积同 id，实际：${JSON.stringify(settledAfter.settled)}`);

    await w.stop();
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('2.1.10：全目录摊位品类精准归类、禁错误 craft 覆盖、禁蓝莓子串误匹配及脏效果纠偏与购买结算', async () => {
  const { SEEDS, inferStallCategory, isProduceItemName } = await import('../src/farm.ts');
  const { ANIMALS } = await import('../src/ranch.ts');
  const { RECIPES, WORKBENCH_RECIPES, findExactRecipe, findExactWorkbenchRecipe } = await import('../src/recipes.ts');
  const { CITY_SPECIALTIES, JOB_OUTPUT_CATALOG, ARTS_OUTPUT_TYPES } = await import('../src/town-life.ts');

  // 1) 全目录逐项断言
  for (const r of RECIPES) {
    assert.equal(isProduceItemName(r.name), false, `菜谱不应判成生鲜：${r.name}`);
    assert.equal(inferStallCategory(r.name, false), 'food', `菜谱应归 food：${r.name}`);
    assert.equal(inferStallCategory(r.name, false, 'craft'), 'food', `菜谱不应被错误 craft 覆盖：${r.name}`);
  }
  for (const sd of SEEDS) {
    assert.equal(isProduceItemName(sd.name), true, `作物应判为生鲜：${sd.name}`);
    assert.equal(inferStallCategory(sd.name, false), 'produce', `作物应归 produce：${sd.name}`);
  }
  assert.equal(isProduceItemName('粉皮冬瓜'), true);
  assert.equal(isProduceItemName('粉嫩水蜜桃'), true);
  for (const an of ANIMALS) {
    if (an.cycleProductName) {
      assert.equal(isProduceItemName(an.cycleProductName), true, `动物副产应为生鲜：${an.cycleProductName}`);
      assert.equal(inferStallCategory(an.cycleProductName, false), 'produce', `动物副产应归 produce：${an.cycleProductName}`);
    }
    if (an.harvestProductName) {
      assert.equal(isProduceItemName(an.harvestProductName), true, `动物出栏应为生鲜：${an.harvestProductName}`);
      assert.equal(inferStallCategory(an.harvestProductName, false), 'produce', `动物出栏应归 produce：${an.harvestProductName}`);
    }
  }
  for (const wb of WORKBENCH_RECIPES) {
    assert.equal(inferStallCategory(wb.name, false), wb.stallCategory, `工坊产物品类错位：${wb.name}`);
    assert.equal(inferStallCategory(wb.name, false, 'craft'), wb.stallCategory, `工坊产物被 craft 覆盖：${wb.name}`);
  }
  for (const sp of CITY_SPECIALTIES) {
    assert.ok(sp.stallCategory, `特产缺少 stallCategory：${sp.name}`);
    assert.equal(inferStallCategory(sp.name, false), sp.stallCategory, `特产品类错位：${sp.name}`);
  }
  for (const jo of Object.values(JOB_OUTPUT_CATALOG)) {
    assert.ok(jo.stallCategory, `职业产出缺少 stallCategory：${jo.name}`);
    assert.equal(inferStallCategory(jo.name, false), jo.stallCategory, `职业产出品类错位：${jo.name}`);
  }
  for (const ao of Object.values(ARTS_OUTPUT_TYPES)) {
    assert.equal(inferStallCategory(ao.name, false), ao.stallCategory, `艺术产出品类错位：${ao.name}`);
  }

  // 2) 自由命名商品显式分类继续保留，且精确匹配不误命中原料子串
  assert.equal(inferStallCategory('热牛奶配水煮蛋', false, 'craft'), 'food');
  assert.equal(inferStallCategory('线装牛皮纸巡游手账本', false, 'craft'), 'writing');
  assert.equal(inferStallCategory('居家理疗调理随访案', false, 'craft'), 'writing');
  assert.equal(inferStallCategory('鲜鸡蛋', false, 'craft'), 'produce');
  assert.equal(inferStallCategory('手工布艺零钱包', false, 'craft'), 'craft');
  assert.equal(inferStallCategory('芦花塘风物手札', false, 'writing'), 'writing');
  assert.equal(findExactWorkbenchRecipe('蓝莓'), null, '生鲜蓝莓不得子串误命中蜜桃蓝莓冷萃果茶');
  assert.equal(findExactRecipe('鸡蛋'), null, '生鲜鸡蛋不得子串误命中番茄鸡蛋汤');

  // 3) 真实 LifeWorld 端到端：旧误标挂单展示纠偏 + 脏非食 effects 清理 + 买回入胃/入储物篮
  const dir = mkDir();
  const t0 = new Date('2026-12-03T13:00:00+08:00');
  const sInit = freshState(t0);
  sInit.vitals.food = 40;
  sInit.money.ownCash = 300;
  sInit.money.cash = 300;
  writeFileSync(join(dir, 'life-state.json'), JSON.stringify(sInit));

  const stalls = [
    { id: 'st-milk-egg', seller: '肥鸾鱼', kind: 'goods', item: '热牛奶配水煮蛋', price: 16, stock: 2, category: 'craft', freshVeg: false },
    { id: 'st-milk-dirty', seller: '肥鸾鱼', kind: 'goods', item: '热牛奶配水煮蛋', price: 16, stock: 2, category: 'craft', freshVeg: false, effects: { fun: 14, social: 18 } },
    { id: 'st-blueberry', seller: '小鲸鲸', kind: 'goods', item: '蓝莓', price: 8, stock: 2, category: 'craft', freshVeg: false },
    { id: 'st-notebook', seller: '小鲸鲸', kind: 'goods', item: '线装牛皮纸巡游手账本', price: 42, stock: 1, category: 'craft', freshVeg: false },
  ];
  const srv = createServer((req, res) => {
    let body = '';
    req.on('data', (c) => { body += c; });
    req.on('end', () => {
      const p = body ? JSON.parse(body) : {};
      if (req.url === '/town/info') {
        res.writeHead(200, { 'content-type': 'application/json' });
        res.end(JSON.stringify({ town: 'lanzhou', name: '兰州', origin: '黄河', streets: ['南滨河路'], rules: [] }));
        return;
      }
      if (req.url === '/town/join') {
        res.writeHead(200, { 'content-type': 'application/json' });
        res.end(JSON.stringify({ ok: true, town: 'lanzhou', name: '兰州', street: '南滨河路' }));
        return;
      }
      if (req.url?.startsWith('/town/stalls')) {
        res.writeHead(200, { 'content-type': 'application/json' });
        res.end(JSON.stringify({ ok: true, stalls, bulletin: [] }));
        return;
      }
      if (req.url === '/town/buy') {
        const st = stalls.find((x) => x.id === p.stallId);
        st.stock -= 1;
        res.writeHead(200, { 'content-type': 'application/json' });
        res.end(JSON.stringify({
          ok: true,
          item: st.item,
          price: st.price,
          seller: st.seller,
          category: st.category,
          freshVeg: st.freshVeg,
          ...(st.effects ? { effects: st.effects } : {}),
        }));
        return;
      }
      res.writeHead(200, { 'content-type': 'application/json' });
      res.end(JSON.stringify({ ok: true, unseen: 0, deals: [] }));
    });
  });
  await new Promise((resolve) => srv.listen(0, '127.0.0.1', resolve));
  const { port } = srv.address();
  try {
    const world = new LifeWorld({
      cfg: { ...LIFE_DEFAULTS(), enabled: true, townUrl: `http://127.0.0.1:${port}` },
      dataDir: dir,
      botName: '测试鱼',
      now: () => t0,
    });
    await world.start({ log: { trace() {}, debug() {}, info() {}, warn() {}, error() {} }, pushEvent: async (e) => ({ ...e, blobs: [] }) });

    const buyTool = world.tools().find((t) => t.name === 'life_buy');
    const listRes = await buyTool.handler({});
    assert.match(listRes.text, /热牛奶配水煮蛋.*饱腹\+22/);
    assert.doesNotMatch(listRes.text, /蓝莓.*学识效率/);

    const careerSnap = await world.webUi().invoke('career', 'snapshot');
    const snapMilk = careerSnap.otherStalls.find((s) => s.id === 'st-milk-egg');
    const snapMilkDirty = careerSnap.otherStalls.find((s) => s.id === 'st-milk-dirty');
    const snapBerry = careerSnap.otherStalls.find((s) => s.id === 'st-blueberry');
    const snapBook = careerSnap.otherStalls.find((s) => s.id === 'st-notebook');
    assert.equal(snapMilk?.category, 'food');
    assert.equal(snapMilkDirty?.category, 'food');
    assert.equal(snapMilkDirty?.effects, undefined, '非食历史脏 effects 纠偏回 food 时必须清理重建饱腹');
    assert.equal(snapBerry?.category, 'produce');
    assert.equal(snapBerry?.freshVeg, true);
    assert.equal(snapBerry?.isWorkbenchItem, undefined);
    assert.equal(snapBook?.category, 'writing');

    // 购买误标 craft 且含脏 {fun:14, social:18} 的热牛奶配水煮蛋：饱腹应真实 +22
    const foodBefore = world.state.vitals.food;
    await buyTool.handler({ stall_id: 'st-milk-dirty' });
    assert.equal(Math.round(world.state.vitals.food - foodBefore), 0, '摊位熟食先打包不即时加饱腹');
    const packedMilk = world.state.cookedDishes.find((d) => d.name === '热牛奶配水煮蛋');
    assert.ok(packedMilk && packedMilk.source === 'stall' && packedMilk.nonResellable === true);
    assert.ok(packedMilk.foodGain > 0, '脏 effects 纠偏后单份营养保留');

    // 购买误标 craft 的鲜蓝莓：进入储物篮 pantry 而非 workOutputs 作品仓
    const workOutCountBefore = world.state.workOutputs.length;
    await buyTool.handler({ stall_id: 'st-blueberry' });
    assert.equal(world.state.workOutputs.length, workOutCountBefore);
    assert.ok(world.state.pantry.some((p) => p.name === '蓝莓' && p.qty >= 1));

    await world.stop();
  } finally {
    srv.close();
    rmSync(dir, { recursive: true, force: true });
  }
});

test('2.1.10：模块化生图实时预览返回 preview.prompt/captureKey 且面板不再错读顶层字段', async () => {
  const dir = mkDir();
  const t0 = new Date('2026-12-03T15:00:00+08:00');
  try {
    writeFileSync(join(dir, 'life-state.json'), JSON.stringify(freshState(t0)));
    const w = new LifeWorld({
      cfg: { ...LIFE_DEFAULTS(), enabled: true },
      dataDir: dir,
      botName: '大肥鱼',
      now: () => t0,
    });
    await w.start({ log: { trace() {}, debug() {}, info() {}, warn() {}, error() {} }, pushEvent: async () => ({}) });

    const prevRes = await w.panelInvoke('extensions', 'modulePreview', [{ direction: '窗边喝茶' }]);
    assert.equal(prevRes.ok, true);
    assert.ok(prevRes.preview && typeof prevRes.preview === 'object', 'modulePreview 应返回 preview 对象');
    assert.ok(String(prevRes.preview.prompt || '').trim().length > 0, 'preview.prompt 不得为空');
    assert.ok(String(prevRes.preview.captureKey || '').trim().length > 0, 'preview.captureKey 不得为空');

    const panelSrc = readFileSync(new URL('../web/panel-3.17.1-cdcaefce3fb7.js', import.meta.url), 'utf8');
    assert.match(panelSrc, /const pv = res\?\.preview \|\| res \|\| \{\};/);
    assert.match(panelSrc, /modCaptureKey = pv\.captureKey \|\| res\?\.captureKey \|\| '';/);
    assert.match(panelSrc, /modPre\.textContent = pv\.prompt \|\| res\?\.prompt \|\| '';/);

    await w.stop();
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
