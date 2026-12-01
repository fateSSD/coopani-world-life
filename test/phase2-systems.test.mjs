import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { LIFE_DEFAULTS } from '../src/config.ts';
import { FEED_CATALOG, applySpecialFeedPen } from '../src/ranch.ts';
import { FERTILIZER_CATALOG, applyFertilizePlot, applyPlant } from '../src/farm.ts';
import { WORKBENCH_RECIPES, evaluateWorkbenchRecipe } from '../src/recipes.ts';
import { appendLedgerV2, buildLedgerView, readLedgerV2, summarizeLedger } from '../src/ledger.ts';
import {
  addKnowledgeProgress, allocateKnowledgePoints, decayKnowledge, normKnowledgeSystem,
} from '../src/knowledge.ts';
import {
  applyMoodFacetDelta, computeTotalMood, defaultMoodFacets, moodFacetModifiers, regressMoodFacets,
} from '../src/mood-facets.ts';
import { advance, applyAttendCourse, applyEnrollCourse, freshState } from '../src/state.ts';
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
    const tool = world.tools().find((t) => t.name === 'life_ledger_summary');
    assert.ok(tool);
    const out = await tool.handler({ range: 'today', account: 'all' });
    assert.match(out.text, /总入 300 元.*总出 120 元/);

    const s = freshState(t0);
    const lv = buildLedgerView(s, recs, t0.getTime(), 'trip-1');
    assert.equal(lv.readOnly, true);
    assert.equal(lv.periods.today.netBalance, 180);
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

    const world = new LifeWorld({ cfg: LIFE_DEFAULTS(), dataDir: dir, botName: 'fish', now: () => t0 });
    const wsTool = world.tools().find((t) => t.name === 'life_workshop_catalog');
    assert.ok(wsTool);
    const catTxt = (await wsTool.handler({ kind: 'all' })).text;
    assert.match(catTxt, /月牙泉落日.*纯字降级/);
    assert.match(catTxt, /玫瑰枣茶/);
    assert.equal(catTxt.includes('深海鱼胶花肥'), false, 'agro 含水产关键字必须被拦截');

    const phTool = world.tools().find((t) => t.name === 'life_photo_interact');
    const phRes = await phTool.handler({ ns_id: 'mod:demo_pack:p1' });
    assert.match(phRes.text, /纯文字纪念卡/);

    const saveTool = world.tools().find((t) => t.name === 'life_custom_recipe_save');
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
  assert.equal(moodFacetModifiers(mf0).knowledgeBonus, 0.05);
  assert.equal(moodFacetModifiers(mf0).workHighQualityPenalty, -0.08);
  assert.equal(moodFacetModifiers(mf0).highDifficultyDamped, true);

  const regHome = regressMoodFacets(mf0, 6, { inTrip: false });
  const regTrip = regressMoodFacets(mf0, 6, { inTrip: true });
  assert.equal(mf0.fatigue - regHome.fatigue, 3);
  assert.equal(mf0.fatigue - regTrip.fatigue, 1.5);
  assert.ok(computeTotalMood(mf0) >= 0 && computeTotalMood(mf0) <= 100);
});
