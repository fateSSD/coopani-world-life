/**
 * 单 44：荣誉展示柜（6 格）+ 街坊珍藏角（3 格）分层、换展与全链路排锁/草稿事务。
 * 覆盖 plan 判据 1（显式白名单/四档分层/珍藏角独立性/下游接线）、
 * 判据 2（实例排锁/永久课程索引/雅集归属/草稿事务/互斥/11 处心情/串格）、
 * 判据 3（无头 DOM 四档视口与预算红线）。
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { LIFE_DEFAULTS } from '../src/config.ts';
import { LifeWorld, LIFE_DESCRIBE } from '../src/world.ts';
// 三期（career_phase3）默认关闭：既有 26 工具契约按关闭态比对
const DESCRIBE_TOOLS_DLC3_OFF = LIFE_DESCRIBE.tools.filter((t) => t.optionalDlc !== 'career_phase3');
import {
  freshState, normalize, addWorkOutputEntry, applyVisitNeighbor,
  applyCabinetPlace, applyCabinetRemove, applyCabinetReplace, listCabinetCandidates,
  collectedSouvenirCatalogIds, applyPlaceTravelDisplay, applyRemoveTravelDisplay,
  applyUseSpecialty, returnStallUnsoldStock,
} from '../src/state.ts';
import { addSpecialtyItem, evaluateStallPlan } from '../src/farm.ts';
import { reserveVisitGift } from '../src/hub-visits.ts';
import {
  freshHomeDecor, normHomeDecor, computeHomePassiveBonuses, resolveWorkCraftTier, resolveCabinetEntryMeta,
  cabinetSlotGain, CABINET_CAPS, MASTER_CABINET_RECIPE_IDS, HOME_DECOR_CATALOG,
} from '../src/home-decor.ts';
import { computeTotalMood, defaultMoodFacets, computeMoodBaselineOpts } from '../src/mood-facets.ts';
import { qualityOdds } from '../src/town-life.ts';
import { decayKnowledge, COURSE_CATALOG } from '../src/knowledge.ts';
import { archiveMissingModReferences } from '../src/workshop.ts';
import { unpackJourneyItem, ingestJourneyReturnBundles } from '../src/journey-unpack.ts';
import { buildUiSnapshotV2 } from '../src/ui-v2.ts';

const T = new Date('2026-12-21T10:00:00.000+08:00');

function withCabinet() {
  const d = freshHomeDecor();
  d.ownedIds.push('lr_cabinet_honor');
  d.placed['living_room.furniture'] = 'lr_cabinet_honor';
  return d;
}
function cabinetState() {
  const s = freshState(T);
  s.homeDecor = withCabinet();
  return s;
}
const entry = (e) => ({ id: e.id ?? 'x', title: e.title ?? 'x', ...e });
const souvenirRow = (id, extra = {}) => ({
  id, catalogId: 'jp_fukuoka_souv_1', name: '测试纪念品', city: '福冈', category: 'souvenir', charges: 1, ...extra,
});
const workRow = (id, extra = {}) => ({
  id, jobId: 'wb_art_concept_artbook', jobName: '丹青画案', domain: 'arts', name: '精装个人世界观概念设定画集',
  quality: 'exquisite', qualityLabel: '臻品', value: 232, count: 1, createdAt: T.toISOString(), ...extra,
});

/* ============================== 判据 1 ============================== */

test('1① 显式 8 项大师白名单：可选证书解锁品绝不误升大师，JOB/ARTS 按 basePrice 分档', () => {
  assert.equal(MASTER_CABINET_RECIPE_IDS.size, 8);
  for (const id of ['wb_beeswax_candle', 'wb_cyanotype_art', 'wb_polaroid_frame', 'wb_photo_lantern_slide']) {
    assert.notEqual(resolveWorkCraftTier({ jobId: id }), 'master', `${id} 不得误升大师`);
  }
  assert.equal(resolveWorkCraftTier({ jobId: 'wb_photo_lantern_slide' }), 'specialist', '¥96 幻灯片落专精');
  assert.equal(resolveWorkCraftTier({ jobId: 'wb_beeswax_candle' }), 'entry');
  assert.equal(resolveWorkCraftTier({ jobId: 'wb_cyanotype_art' }), 'entry');
  assert.equal(resolveWorkCraftTier({ jobId: 'wb_polaroid_frame' }), 'entry');
  for (const id of MASTER_CABINET_RECIPE_IDS) assert.equal(resolveWorkCraftTier({ jobId: id }), 'master', `${id} 应为大师`);
  assert.equal(resolveWorkCraftTier({ jobId: 'photo_column' }), 'specialist', 'basePrice 145 >= 140');
  assert.equal(resolveWorkCraftTier({ jobId: 'kitchen' }), 'entry', 'basePrice 28');
  assert.equal(resolveWorkCraftTier({ jobId: 'arts_oil_2', name: '小幅框装布面油画' }), 'specialist', 'ARTS basePrice 168');
  assert.equal(resolveWorkCraftTier({ jobId: 'arts_ink_2', name: '工笔水墨手绘折扇' }), 'entry', 'ARTS basePrice 136');
  assert.equal(resolveWorkCraftTier({ jobId: 'mod:pack:custom', suggestedPrice: 180 }), 'master', '自定义 >=180 落大师');
  assert.equal(resolveWorkCraftTier({ jobId: 'mod:pack:custom', suggestedPrice: 120 }), 'specialist');

  /* 可选证书解锁品臻品严格落三档；仅白名单大师臻品落四档。 */
  const lowExq = cabinetSlotGain(entry({ kind: 'work_output', sourceId: 'wb_beeswax_candle', title: '【臻品】苦水玫瑰蜂蜡香薰蜡烛', quality: 'exquisite' }));
  assert.deepEqual([lowExq.tier, lowExq.mood, lowExq.craftQuality, lowExq.graceHours], [3, 2, 0.02, 12]);
  const masterExq = cabinetSlotGain(entry({ kind: 'work_output', sourceId: 'wb_desk_gilded_anthology', title: '【臻品】烫金布面精装金城年鉴', quality: 'exquisite' }));
  assert.deepEqual([masterExq.tier, masterExq.mood, masterExq.craftQuality, masterExq.graceHours], [4, 3, 0.03, 24]);
  const masterFine = cabinetSlotGain(entry({ kind: 'work_output', sourceId: 'wb_art_gallery_canvas', title: '【精品】装框主题油画', quality: 'fine' }));
  assert.equal(masterFine.tier, 3, '大师精品落三档');
});

test('1② 6 张基础班证书 / 6 件 ¥16 纪念品受一档子上限仅 +2、0% 高品、0h 保鲜；第 6 格不再是死格', () => {
  const d = withCabinet();
  d.honorCabinet = Array.from({ length: 6 }, (_, i) => ({ id: `cert-${i}`, kind: 'certificate', title: '城里烟火厨艺基础班结业证书' }));
  let hb = computeHomePassiveBonuses(d, undefined, { atHome: true });
  assert.deepEqual([hb.cabinetMoodBonus, hb.cabinetCraftQualityBonus, hb.cabinetGraceBonusHours], [2, 0, 0]);
  d.honorCabinet = Array.from({ length: 6 }, (_, i) => ({ id: `souv-${i}`, kind: 'souvenir', title: '小纪念章', refPrice: 16 }));
  hb = computeHomePassiveBonuses(d, undefined, { atHome: true });
  assert.deepEqual([hb.cabinetMoodBonus, hb.cabinetCraftQualityBonus, hb.cabinetGraceBonusHours], [2, 0, 0]);
  /* 进阶班证书 / 贵重手信落二档，不占一档子上限。 */
  assert.equal(cabinetSlotGain(entry({ kind: 'certificate', title: '名厨风味进阶研修班结业证书' })).tier, 2);
  assert.equal(cabinetSlotGain(entry({ kind: 'souvenir', title: '贵重手信', refPrice: 120 })).tier, 2);
  /* 6 格全有效：两件四档 + 两件三档 + 一档子上限 2 + 套装 1 触发全柜 +8 封顶。 */
  d.honorCabinet = [
    entry({ id: 'a', kind: 'work_output', sourceId: 'wb_desk_gilded_anthology', title: '【臻品】年鉴', quality: 'exquisite' }),
    entry({ id: 'b', kind: 'work_output', sourceId: 'wb_art_concept_artbook', title: '【臻品】画集', quality: 'exquisite' }),
    entry({ id: 'c', kind: 'trophy', title: '金奖杯', awardScore: 88 }),
    entry({ id: 'd', kind: 'souvenir', title: '小纪念章', refPrice: 16 }),
    entry({ id: 'e', kind: 'souvenir', title: '小纪念章2', refPrice: 16 }),
    entry({ id: 'f', kind: 'certificate', title: '城里烟火厨艺基础班结业证书' }),
  ];
  hb = computeHomePassiveBonuses(d, undefined, { atHome: true });
  assert.equal(hb.cabinetMoodBonus, 8, '全柜封顶 +8（6 格全有效）');
  assert.equal(hb.setBonusReady, true);
  assert.equal(hb.setBonusActive, true);
});

test('1③ 雅集奖杯入柜写 kind:trophy 且不污染 specialties/纪念品册/陈列角；金奖+自制+纪念品激活套装', () => {
  const s = cabinetState();
  s.dlcCompanion.competitions = [{
    cycleId: 'hc-1', track: 'craft', entrantId: 'e1', score: 86, trophyName: '芦花塘手作雅集·手作赛道奖杯', unpackItemId: 'hobby-comp:hc-1:craft:abcd1234',
  }];
  s.dlcCompanion.unpackQueue = [{
    bundleItemId: 'hobby-comp:hc-1:craft:abcd1234', kind: 'souvenir', instanceId: 'hc-hc-1-craft-abcd1234',
    catalogId: 'hobby-comp-craft', name: '芦花塘手作雅集·手作赛道奖杯', city: '兰州', nonResellable: true,
    tripId: 'hobby-comp:hc-1', status: 'queued', queuedAtMs: T.getTime(), score: 86, track: 'craft',
  }];
  const pl = applyCabinetPlace(s, 'honor', 'trophy:hobby-comp:hc-1:craft:abcd1234', T);
  assert.equal(pl.ok, true, pl.reason ?? '');
  const slot = s.homeDecor.honorCabinet[0];
  assert.equal(slot.kind, 'trophy');
  assert.equal(slot.sourceId, 'hobby-comp:hc-1:craft:abcd1234');
  assert.equal(slot.awardGrade, 'gold');
  assert.equal(slot.awardScore, 86);
  assert.equal(s.dlcCompanion.unpackQueue.length, 0, '入柜同步结清队列');
  assert.equal(s.dlcCompanion.unpackedHistory.length, 1);
  assert.equal(s.specialties.some((x) => /^hc-/.test(x.id) || /^hobby-comp/.test(x.tripId ?? '')), false, '绝不写入 specialties');
  assert.equal(collectedSouvenirCatalogIds(s).has('hobby-comp-craft'), false, '不污染纪念品收集册');
  assert.equal(applyPlaceTravelDisplay(s, 'hc-hc-1-craft-abcd1234', T).ok, false, '不能上旅行陈列角');

  s.workOutputs = [workRow('wo-1')];
  const pw = applyCabinetPlace(s, 'honor', 'wo-1', T);
  assert.equal(pw.ok, true, pw.reason ?? '');
  s.specialties = [souvenirRow('sp-1')];
  assert.equal(applyCabinetPlace(s, 'honor', 'souvenir:sp-1', T).ok, true);
  const hb = computeHomePassiveBonuses(s.homeDecor, undefined, { atHome: true });
  assert.equal(hb.setBonusReady && hb.setBonusActive, true, '「满柜烟火与远方」激活');
  assert.equal(hb.cabinetMoodRecoveryBonus, 0.07, '金奖杯 +3% + 套装 +4%');
  assert.equal(hb.cabinetInspirationBonus, 0.07, '金奖杯 +3% + 套装 +4%');
});

test('1④ 下游实测：大师臻品入柜真实抬升高品率并把学识宽限期 72h 延到 96h（封顶 +48h）', () => {
  const base = qualityOdds(50, {});
  const boosted = qualityOdds(50, { luckBonus: 0.03 });
  assert.ok((boosted.fine + boosted.exquisite) > (base.fine + base.exquisite), '高品率真实抬升');
  const ks1 = { version: 2, allocated: { cooking: 50, agri: 0, craft: 0, music: 0, art: 0, general: 0 }, unspentPoints: 0, poolProgress: 0, insight: 0, lastActiveAtMs: {}, activeCourses: [], completedCourses: [], inspirationNotes: [] };
  const at = (h) => T.getTime() - h * 3_600_000;
  const mk = () => ({ ...ks1, allocated: { ...ks1.allocated }, lastActiveAtMs: { cooking: at(95), agri: at(0), craft: at(0), music: at(0), art: at(0), general: at(0) } });
  const noGrace = mk();
  decayKnowledge(noGrace, T.getTime(), false, 0);
  assert.ok(noGrace.allocated.cooking < 50, '72h 后已衰减');
  const withGrace = mk();
  decayKnowledge(withGrace, T.getTime(), false, 24);
  assert.equal(withGrace.allocated.cooking, 50, '宽限 +24h 时 95h 仍不衰减（72 → 96h）');
  const capped = mk();
  decayKnowledge(capped, T.getTime(), false, 48);
  assert.equal(capped.allocated.cooking, 50, '宽限封顶 +48h（72 → 120h）');
  assert.equal(CABINET_CAPS.graceHours, 48);
  assert.equal(CABINET_CAPS.craftQuality, 0.08);
  assert.equal(CABINET_CAPS.moodRecovery, 0.08);
  assert.equal(CABINET_CAPS.inspiration, 0.08);
});

test('1⑤ 只摆街坊珍藏角（未购未摆荣誉柜）独立生效；离家严格归零', () => {
  const d = freshHomeDecor();
  d.neighborCollection = [
    entry({ id: 'n1', kind: 'work_output', title: '【精品】街坊手作甲', quality: 'fine' }),
    entry({ id: 'n2', kind: 'work_output', title: '【臻品】街坊手作乙', quality: 'exquisite' }),
    entry({ id: 'n3', kind: 'work_output', title: '【臻品】街坊手作丙', quality: 'exquisite' }),
  ];
  const hb = computeHomePassiveBonuses(d, undefined, { atHome: true });
  assert.equal(hb.honorSlotsUnlocked, 0, '未购未摆荣誉柜');
  assert.equal(hb.neighborCollectionBonus, 5, '精品 1 + 臻品 2 + 2 = 5（封顶 +5）');
  assert.equal(hb.neighborMoodRecoveryBonus, 0.04);
  const away = computeHomePassiveBonuses(d, undefined, { atHome: false });
  assert.equal(away.neighborCollectionBonus, 0);
  assert.equal(away.neighborMoodRecoveryBonus, 0);
  assert.equal(CABINET_CAPS.neighborMood, 5);
  assert.equal(CABINET_CAPS.neighborMoodRecovery, 0.06);
});

test('1⑥ 离家 / 未摆柜 / 风物包 archived 全归零；停用与重新启用同步联动柜、角与底层作品仓', () => {
  const d = withCabinet();
  d.honorCabinet = [entry({ id: 'a', kind: 'work_output', sourceId: 'wo-mod', title: '【臻品】风物包作品', quality: 'exquisite', craftTier: 'master' })];
  d.neighborCollection = [entry({ id: 'n1', kind: 'work_output', sourceId: 'wo-mod', title: '【臻品】风物包手作', quality: 'exquisite' })];
  assert.ok(computeHomePassiveBonuses(d, undefined, { atHome: true }).cabinetMoodBonus > 0);
  assert.equal(computeHomePassiveBonuses(d, undefined, { atHome: false }).cabinetMoodBonus, 0, '离家归零');
  const unplaced = { ...d, placed: {} };
  assert.equal(computeHomePassiveBonuses(unplaced, undefined, { atHome: true }).cabinetMoodBonus, 0, '未摆柜归零');
  d.honorCabinet[0].archived = true;
  d.neighborCollection[0].archived = true;
  const hb = computeHomePassiveBonuses(d, undefined, { atHome: true });
  assert.deepEqual([hb.cabinetMoodBonus, hb.neighborCollectionBonus, hb.setBonusReady], [0, 0, false], 'archived 全不计');

  const state = { homeDecor: normHomeDecor(withCabinet()), workOutputs: [{ id: 'wo-mod', jobId: 'mod:pack:recipe_x', name: '风物包作品', archived: false }] };
  state.homeDecor.honorCabinet = [entry({ id: 'a', kind: 'work_output', sourceId: 'wo-mod', title: '【臻品】风物包作品' })];
  state.homeDecor.neighborCollection = [entry({ id: 'n1', kind: 'work_output', sourceId: 'wo-mod', title: '【臻品】风物包手作' })];
  const off = { recipes: [], jobs: [], photos: [] };
  archiveMissingModReferences(state, off);
  assert.equal(state.workOutputs[0].archived, true);
  assert.equal(state.homeDecor.honorCabinet[0].archived, true, '荣誉柜随底层作品仓归档');
  assert.equal(state.homeDecor.neighborCollection[0].archived, true, '珍藏角随底层作品仓归档');
  const on = { recipes: [{ nsId: 'mod:pack:recipe_x' }], jobs: [], photos: [] };
  archiveMissingModReferences(state, on);
  assert.equal(state.workOutputs[0].archived, false);
  assert.equal(state.homeDecor.honorCabinet[0].archived, false, '重新启用同步恢复');
  assert.equal(state.homeDecor.neighborCollection[0].archived, false);
});

test('1⑦ 基线天花板：原生最高舒适度 + 荣誉柜顶 +8 + 珍藏角顶 +5 === 71 < 72', () => {
  const d = freshHomeDecor();
  d.ownedIds = HOME_DECOR_CATALOG.map((x) => x.id);
  for (const it of HOME_DECOR_CATALOG) d.placed[`${it.room}.${it.slot}`] = it.id;
  d.honorCabinet = [
    entry({ id: 'a', kind: 'work_output', sourceId: 'wb_desk_gilded_anthology', title: '【臻品】年鉴', quality: 'exquisite' }),
    entry({ id: 'b', kind: 'work_output', sourceId: 'wb_art_concept_artbook', title: '【臻品】画集', quality: 'exquisite' }),
    entry({ id: 'c', kind: 'work_output', sourceId: 'wb_music_theater_ost', title: '【臻品】原声套盒', quality: 'exquisite' }),
  ];
  d.neighborCollection = [
    entry({ id: 'n1', kind: 'work_output', title: '【臻品】甲', quality: 'exquisite' }),
    entry({ id: 'n2', kind: 'work_output', title: '【臻品】乙', quality: 'exquisite' }),
    entry({ id: 'n3', kind: 'work_output', title: '【臻品】丙', quality: 'exquisite' }),
  ];
  const hb = computeHomePassiveBonuses(d, undefined, { atHome: true });
  assert.equal(hb.comfortTitleMoodBonus, 3, '原生最高舒适称号 +3');
  assert.equal(hb.cabinetMoodBonus, 8);
  assert.equal(hb.neighborCollectionBonus, 5);
  /* 纯基线口径 = 公式常数 55 + 舒适称号 3 + 荣誉柜顶 8 + 珍藏角顶 5 = 71 < 72（默认正态分面另加自身偏移，不计入纯基线）。 */
  const baseline = 55 + hb.comfortTitleMoodBonus + hb.cabinetMoodBonus + hb.neighborCollectionBonus;
  assert.equal(baseline, 71);
  assert.ok(baseline < 72);
  const opts = computeMoodBaselineOpts({ homeDecor: d }, true);
  assert.equal(computeTotalMood(defaultMoodFacets(), opts) - computeTotalMood(defaultMoodFacets()), 16, '三项加成合计 +16');
  assert.equal(computeTotalMood(defaultMoodFacets(), opts) < 72 + 3, true);
});

/* ============================== 判据 2 ============================== */

test('2① 同名锁件排首：出售/赠送/消耗/摆摊/陈列/串门礼/退摊 8 处入口均跳过锁件只动未锁件', () => {
  const mk = () => {
    const s = freshState(T);
    s.homeDecor = withCabinet();
    s.specialties = [
      souvenirRow('lock-1', { lockedInCabinet: true }),
      souvenirRow('free-1'),
    ];
    s.homeDecor.honorCabinet = [entry({ id: 'lock-1', kind: 'souvenir', sourceId: 'lock-1', title: '测试纪念品' })];
    return s;
  };
  // 1) 消耗
  let s = mk();
  const used = applyUseSpecialty(s, '测试纪念品', T);
  assert.equal(used.ok, true, used.reason ?? '');
  assert.equal(s.specialties.find((x) => x.id === 'free-1'), undefined, '只消耗未锁件');
  assert.equal(s.specialties.find((x) => x.id === 'lock-1').lockedInCabinet, true, '锁件不动');
  // 2) 串门伴手礼（state.ts applyVisitNeighbor 排锁）
  s = mk();
  s.vitals.energy = 80;
  const visit = applyVisitNeighbor(s, { target: '邻居阿婆', giftQuery: '测试纪念品' }, T);
  assert.equal(visit.ok, true, visit.reason ?? '');
  assert.equal(visit.giftName, '测试纪念品');
  assert.equal(s.specialties.some((x) => x.id === 'free-1'), false, '只送未锁件');
  assert.ok(s.specialties.some((x) => x.id === 'lock-1'), '锁件保留');
  // 3) 摆摊预检（farm.ts 排锁）
  s = mk();
  const plan = evaluateStallPlan(s, { item: '测试纪念品', price: 20, stock: 1, freshVeg: false, specIds: ['lock-1', 'free-1'] });
  assert.equal(plan.specialtyUsed, 1, '锁件不计入可售库存，只扣未锁件');
  s.specialties = [souvenirRow('lock-1', { lockedInCabinet: true })];
  const planLocked = evaluateStallPlan(s, { item: '测试纪念品', price: 20, stock: 1, freshVeg: false, specIds: ['lock-1'] });
  assert.equal(planLocked.ok, false, '只剩锁件时直接拒摆摊');
  // 4) 串门礼（hub-visits.ts 排锁）
  s = mk();
  const gift = reserveVisitGift(s, { name: '测试纪念品', qty: 1, kind: 'specialty' });
  assert.equal(gift.taken.length, 1);
  assert.equal(gift.taken[0].item.id, 'free-1', '只预留未锁件');
  // 5) 旅行陈列角（state.ts 排锁）
  s = mk();
  assert.equal(applyPlaceTravelDisplay(s, 'lock-1', T).ok, false, '锁件不得上陈列角');
  // 6) 退摊回仓（state.ts）：同 ID 冲突另分配唯一 ID，总数守恒
  s = mk();
  const rec = { id: 'st-1', item: '测试纪念品', category: 'craft', unitPrice: 20, qty: 1, cashCost: 0, unitCost: 0, totalCost: 0, cashUnitCost: 0, energyCost: 0, postedAt: T.toISOString(), listedAtMs: T.getTime(), stock: 1, returnItems: [{ kind: 'spec', name: '测试纪念品', qty: 1, instanceId: 'lock-1', specId: 'lock-1', catalogId: 'jp_fukuoka_souv_1', city: '福冈', category: 'souvenir' }] };
  returnStallUnsoldStock(s, rec, T);
  const ids = s.specialties.map((x) => x.id);
  assert.equal(new Set(ids).size, ids.length, '零重复 ID');
  assert.equal(ids.includes('lock-1'), true);
  assert.equal(s.specialties.filter((x) => x.id === 'lock-1').length, 1, '锁定实例 ID 绝不复用');
  assert.equal(s.specialties.reduce((n, x) => n + x.charges, 0), 3, '件数守恒（锁 1 + 未锁 1 + 退回 1）');
  // 7) farm.ts 入堆入口：绝不并入锁堆
  s = mk();
  addSpecialtyItem(s.specialties, souvenirRow('new-1'));
  assert.equal(s.specialties.find((x) => x.id === 'lock-1').charges, 1, '绝不并入锁堆');
  assert.equal(s.specialties.find((x) => x.id === 'free-1').charges, 2, '只并入非锁堆');
  // 8) world.ts 三处排锁（摆摊候选/上架扣货/跨鱼小店）以源码门禁守住
  const worldSrc = readFileSync(new URL('../src/world.ts', import.meta.url), 'utf8');
  assert.ok((worldSrc.match(/lockedInCabinet/g) || []).length >= 8, 'world.ts 排锁与锁定守卫齐全');
  // 无未锁件时直接拒
  s = freshState(T);
  s.specialties = [souvenirRow('lock-1', { lockedInCabinet: true })];
  assert.equal(applyUseSpecialty(s, '测试纪念品', T).ok, false, '无未锁件直接拒');
});

test('2①b 退摊同 ID 冲突双入口 + 作品退回碰撞：零重复 ID、件数与非转卖标记守恒、二次重载仍唯一', () => {
  /* 同堆 S 2 件 → 摆摊 1 件（记原 ID）→ 剩 1 件锁入荣誉柜 → 退摊归还 */
  const s = freshState(T);
  s.homeDecor = withCabinet();
  s.specialties = [souvenirRow('S', { charges: 2 })];
  const lock = applyCabinetPlace(s, 'honor', 'souvenir:S', T);
  assert.equal(lock.ok, true, lock.reason ?? '');
  assert.equal(s.specialties.find((x) => x.id === 'S').charges, 1);
  const lockedId = s.homeDecor.honorCabinet[0].sourceId;
  assert.notEqual(lockedId, 'S', 'charges>1 时拆出独立唯一实例');
  const rec = { id: 'st-2', item: '测试纪念品', category: 'craft', unitPrice: 20, qty: 1, cashCost: 0, unitCost: 0, totalCost: 0, cashUnitCost: 0, energyCost: 0, postedAt: T.toISOString(), listedAtMs: T.getTime(), stock: 1, returnItems: [{ kind: 'spec', name: '测试纪念品', qty: 1, instanceId: lockedId, specId: lockedId, catalogId: 'jp_fukuoka_souv_1', city: '福冈', category: 'souvenir', nonResellable: true }] };
  returnStallUnsoldStock(s, rec, T);
  /* state.ts 入口 */
  let ids = s.specialties.map((x) => x.id);
  assert.equal(new Set(ids).size, ids.length, 'state.ts 退摊入口零重复 ID');
  assert.equal(s.specialties.reduce((n, x) => n + x.charges, 0), 3, '件数守恒（锁 1 + 未锁 1 + 退回 1）');
  assert.equal(s.specialties.find((x) => x.id === lockedId).lockedInCabinet, true, '锁件未被覆盖');
  /* farm.ts 入口 */
  addSpecialtyItem(s.specialties, souvenirRow(lockedId, { nonResellable: true }));
  ids = s.specialties.map((x) => x.id);
  assert.equal(new Set(ids).size, ids.length, 'farm.ts 入口零重复 ID');
  assert.equal(s.specialties.filter((x) => x.id === lockedId).length, 1);
  assert.equal(s.specialties.reduce((n, x) => n + x.charges, 0), 4, '件数守恒（再退回 1 件）');
  /* 作品退回碰撞 */
  s.workOutputs = [workRow('wo-1', { count: 1, lockedInCabinet: true })];
  const recW = { ...rec, id: 'st-3', returnedAt: undefined, stock: 1, returnItems: [{ kind: 'work', name: '精装个人世界观概念设定画集', qty: 1, jobId: 'wb_art_concept_artbook', jobName: '丹青画案', domain: 'arts', quality: 'exquisite', qualityLabel: '臻品', value: 232 }] };
  returnStallUnsoldStock(s, recW, T);
  const wids = s.workOutputs.map((x) => x.id);
  assert.equal(new Set(wids).size, wids.length, '作品仓零重复 ID');
  assert.equal(s.workOutputs.reduce((n, x) => n + x.count, 0), 2, '作品件数守恒');
  /* 二次重载全库 ID 唯一 */
  let raw = JSON.parse(JSON.stringify(s));
  for (let i = 0; i < 2; i += 1) raw = normalize(raw, T);
  assert.equal(new Set(raw.specialties.map((x) => x.id)).size, raw.specialties.length);
  assert.equal(new Set(raw.workOutputs.map((x) => x.id)).size, raw.workOutputs.length);
});

test('2①c 老档错锁（柜格指 A 实锁同款 B）与整堆锁迁移：按可证实例修正/拆件，歧义绝不造物，二次重载无死锁', () => {
  const base = freshState(T);
  base.homeDecor = withCabinet();
  base.homeDecor.honorCabinet = [entry({ id: 'A', kind: 'souvenir', title: '测试纪念品' })];
  base.specialties = [souvenirRow('B', { lockedInCabinet: true }), souvenirRow('A')];
  let st = normalize(JSON.parse(JSON.stringify(base)), T);
  assert.equal(st.homeDecor.honorCabinet[0].sourceId, 'B', '改绑到实际锁定的 B');
  assert.equal(st.specialties.find((x) => x.id === 'B').lockedInCabinet, true);
  assert.notEqual(st.specialties.find((x) => x.id === 'A').lockedInCabinet, true, 'A 解除错锁');

  /* 整堆锁 charges>1：拆出单件锁件，剩余解除锁标并保留五元组 */
  const whole = JSON.parse(JSON.stringify(base));
  whole.specialties = [souvenirRow('B', { lockedInCabinet: true, charges: 3, nonResellable: true })];
  st = normalize(whole, T);
  const lockedRow = st.specialties.find((x) => x.lockedInCabinet);
  assert.equal(lockedRow.charges, 1, '拆出单件锁件');
  assert.equal(st.specialties.find((x) => x.id === 'B').charges, 2);
  assert.notEqual(st.specialties.find((x) => x.id === 'B').lockedInCabinet, true);
  assert.equal(st.specialties.find((x) => x.id === 'B').nonResellable, true, '保留不可转卖');
  assert.equal(st.homeDecor.honorCabinet[0].sourceId, lockedRow.id);

  /* 歧义：两个候选都不可证 → 绝不造物，残留错锁全部解除 */
  const amb = JSON.parse(JSON.stringify(base));
  amb.specialties = [souvenirRow('B', { lockedInCabinet: true }), souvenirRow('C', { lockedInCabinet: true }), souvenirRow('A')];
  st = normalize(amb, T);
  assert.equal(st.specialties.length, 3, '绝不凭空造物');
  assert.deepEqual(st.specialties.filter((x) => x.lockedInCabinet).map((x) => x.id), ['A'], '歧义时只锁柜格明确指向的 A，B/C 残留错锁全部解除');

  /* 二次重载无死锁、零重复 ID */
  let raw = normalize(whole, T);
  raw = normalize(JSON.parse(JSON.stringify(raw)), T);
  assert.equal(raw.specialties.filter((x) => x.lockedInCabinet).length, 1);
  assert.equal(new Set(raw.specialties.map((x) => x.id)).size, raw.specialties.length);
});

test('2② 31 次结业三源合并（未截断 31 条 / 只剩柜内旧首证）+ 不可核验野串绝不补证 + 撤下后重载两次仍可重摆', () => {
  const courses = COURSE_CATALOG;
  const mkCompleted = (n) => Array.from({ length: n }, (_, i) => {
    const c = courses[i % courses.length];
    return { courseId: c.id, name: c.name, domain: c.domain, tier: c.tier, completedAtMs: T.getTime() - (n - i) * 3_600_000 };
  });
  /* ① 尚未截断含 31 条原始 completedCourses */
  const s1 = freshState(T);
  const raw1 = JSON.parse(JSON.stringify(s1));
  raw1.knowledgeSystem = { ...raw1.knowledgeSystem, completedCourses: mkCompleted(31) };
  let st = normalize(raw1, T);
  assert.equal(Object.keys(st.knowledgeSystem.completedCourseArchive).length, courses.length, '12 门课全部进永久索引');
  assert.equal(st.knowledgeSystem.completedCourses.length, 30, '展示列表仍按 30 条截断');
  /* ② 已截断仅剩后 30 条，第 1 门课仅存于旧 cert-* 展位 */
  const raw2 = JSON.parse(JSON.stringify(s1));
  raw2.knowledgeSystem = { ...raw2.knowledgeSystem, completedCourses: mkCompleted(31).slice(1) };
  raw2.homeDecor = withCabinet();
  const first = courses[0];
  raw2.homeDecor.honorCabinet = [{ id: `cert-${first.id}-${(T.getTime()).toString(36)}`, kind: 'certificate', title: `${first.name}结业证书` }];
  raw2.homeDecor.honorCabinet.push({ id: 'cert-course_fake-zzz', kind: 'certificate', title: '野鸡课程结业证书' });
  st = normalize(raw2, T);
  assert.ok(st.knowledgeSystem.completedCourseArchive[first.id], '旧首证补回永久索引');
  assert.equal(st.knowledgeSystem.completedCourseArchive.course_fake, undefined, '不可核验野串绝不补证');
  /* 撤下首证 → 重载两次 → 仍可重摆 */
  const rm = applyCabinetRemove(st, 'honor', st.homeDecor.honorCabinet[0].id, T);
  assert.equal(rm.ok, true);
  let raw = JSON.parse(JSON.stringify(st));
  for (let i = 0; i < 2; i += 1) raw = normalize(raw, T);
  assert.ok(raw.knowledgeSystem.completedCourseArchive[first.id]);
  assert.equal(applyCabinetPlace(raw, 'honor', `cert:${first.id}`, T).ok, true, '重摆成功');
});

test('2②b 雅集奖杯在 unpackQueue 待拆时直接入柜同步结清；满柜重试不丢队；撤下后重摆成功', () => {
  const s = cabinetState();
  s.dlcCompanion.unpackQueue = [{
    bundleItemId: 'hobby-comp:hc-2:photo:ffff0000', kind: 'souvenir', instanceId: 'hc-hc-2-photo-ffff0000',
    catalogId: 'hobby-comp-photo', name: '摄影赛道奖杯', city: '兰州', nonResellable: true, tripId: 'hobby-comp:hc-2',
    status: 'queued', queuedAtMs: T.getTime(), score: 70, track: 'photo',
  }];
  s.homeDecor.honorCabinet = Array.from({ length: 6 }, (_, i) => ({ id: `occ-${i}`, kind: 'certificate', title: `证书${i}` }));
  const full = applyCabinetPlace(s, 'honor', 'trophy:hobby-comp:hc-2:photo:ffff0000', T);
  assert.equal(full.ok, false);
  assert.equal(full.errorCode, 'CABINET_FULL');
  assert.equal(s.dlcCompanion.unpackQueue.length, 1, '满柜不丢队');
  s.homeDecor.honorCabinet.pop();
  const ok = applyCabinetPlace(s, 'honor', 'trophy:hobby-comp:hc-2:photo:ffff0000', T);
  assert.equal(ok.ok, true, ok.reason ?? '');
  assert.equal(s.dlcCompanion.unpackQueue.length, 0);
  assert.equal(s.homeDecor.honorCabinet.at(-1).awardGrade, 'silver', '70 分银奖');
  const slotId = ok.slotId;
  assert.equal(applyCabinetRemove(s, 'honor', slotId, T).ok, true);
  const again = applyCabinetPlace(s, 'honor', 'trophy:hobby-comp:hc-2:photo:ffff0000', T);
  assert.equal(again.ok, true, '撤下后可重摆');
});

test('2③ 老档迁移：未锁艺术出工回填、hc-* 奖杯正名、悬空展位零造物、无过早错算', () => {
  const s = freshState(T);
  const raw = JSON.parse(JSON.stringify(s));
  raw.homeDecor = withCabinet();
  raw.homeDecor.honorCabinet = [
    { id: 'wo-art', kind: 'work_output', title: '【精品】小幅框装布面油画' },
    { id: 'hc-hc-3-craft-11112222', kind: 'souvenir', title: '手作赛道奖杯' },
    { id: 'ghost-1', kind: 'souvenir', title: '早已卖掉的纪念品' },
  ];
  raw.workOutputs = [{ id: 'wo-art', jobId: 'arts_oil_2', jobName: '油画', domain: 'arts', name: '小幅框装布面油画', quality: 'fine', qualityLabel: '精品', value: 168, count: 1, createdAt: T.toISOString() }];
  raw.specialties = [souvenirRow('hc-hc-3-craft-11112222', { nonResellable: true, tripId: 'hobby-comp:hc-3', catalogId: 'hobby-comp-craft' })];
  raw.dlcCompanion = { ...raw.dlcCompanion, competitions: [{ cycleId: 'hc-3', track: 'craft', entrantId: 'e', score: 90, trophyName: '手作赛道奖杯', unpackItemId: 'hobby-comp:hc-3:craft:11112222' }] };
  delete raw.mood;
  const st = normalize(raw, T);
  assert.equal(st.workOutputs.find((w) => w.id === 'wo-art').lockedInCabinet, true, '历史未锁艺术出工补锁');
  const trophy = st.homeDecor.honorCabinet.find((e) => e.kind === 'trophy');
  assert.ok(trophy, 'hc-* 奖杯正名 trophy');
  assert.equal(trophy.awardScore, 90);
  assert.equal(trophy.awardGrade, 'gold');
  assert.equal(trophy.sourceId, 'hobby-comp:hc-3:craft:11112222');
  assert.equal(st.specialties.some((x) => /^hc-/.test(x.id)), false, '清理 specialties 镜像');
  assert.equal(st.homeDecor.honorCabinet.some((e) => e.id === 'ghost-1'), true, '悬空展位保留');
  assert.equal(st.specialties.length, 0, '绝不造物');
  assert.equal(Number.isFinite(st.mood), true, '迁移后 mood 兜底重算');
  /* 撤下悬空项安全清格零造物 */
  assert.equal(applyCabinetRemove(st, 'honor', 'ghost-1', T).ok, true);
  assert.equal(st.specialties.length, 0);
});

test('2④ 工具 replace_id + list 与草稿事务回滚（store.save 抛错时零变更、不广播、重载还原）', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'life-hct-tool-'));
  const now = T;
  const host = { pushed: [], log: { trace() {}, debug() {}, info() {}, warn() {}, error() {} }, pushEvent: async (e) => { host.pushed.push(e); return e; }, pushDeferred() {}, store: {}, drainPendingEvents: async () => [] };
  try {
    const world = new LifeWorld({ cfg: { ...LIFE_DEFAULTS(), enabled: true, dlcCompanionEnabled: true }, dataDir: dir, botName: '大肥鱼', now: () => now });
    await world.start(host);
    world.state.homeDecor = withCabinet();
    world.state.workOutputs = [workRow('wo-1'), workRow('wo-2', { name: '节气手冲单品拼配礼盒', jobId: 'wb_tea_grand_tasting_box' })];
    world.stateSaveDirty = true;
    const tool = world.tools().find((t) => t.name === 'life_item_use');
    const list = await tool.handler({ mode: 'list' });
    assert.match(list.text, /荣誉展示柜 6 格/);
    assert.match(list.text, /街坊珍藏角 3 格/);
    assert.match(list.text, /可入柜/);
    assert.match(list.text, /四档·大师臻品/);

    assert.equal((await tool.handler({ mode: 'cabinet', item_id: 'wo-1' })).ok, true);
    const placed = world.state.homeDecor.honorCabinet.length;
    assert.equal(placed, 1);

    /* 满柜不传 replace_id 拒单并列出 6 格 ID */
    world.state.homeDecor.honorCabinet = Array.from({ length: 6 }, (_, i) => ({ id: `occ-${i}`, kind: 'certificate', title: `证书${i}` }));
    const fullRes = await tool.handler({ mode: 'cabinet', item_id: 'wo-2' });
    assert.match(fullRes.text, /已满/);
    assert.match(fullRes.text, /occ-0/);
    /* 传失效目标拒单 */
    const badReplace = await tool.handler({ mode: 'cabinet', item_id: 'wo-2', replace_id: 'no-such-slot' });
    assert.equal(badReplace.ok, false);
    /* 传有效 replace_id 原子替换 */
    const replaced = await tool.handler({ mode: 'cabinet', item_id: 'wo-2', replace_id: 'occ-5' });
    assert.ok(world.state.homeDecor.honorCabinet.some((e) => /手冲单品拼配礼盒/.test(e.title)), replaced.text);
    assert.equal(world.state.homeDecor.honorCabinet.length, 6);
    /* uncabinet 撤下 */
    const slot = world.state.homeDecor.honorCabinet.find((e) => /手冲单品拼配礼盒/.test(e.title));
    assert.equal((await tool.handler({ mode: 'uncabinet', item_id: slot.id })).ok, true);
    assert.equal(world.state.homeDecor.honorCabinet.length, 5);
    assert.notEqual(world.state.workOutputs.find((w) => w.id === 'wo-2').lockedInCabinet, true, '撤下后解除锁标');

    /* 草稿事务回滚：store.save 抛错 → this.state / 展位 / 库存 / mood / 队列零变更且不广播 */
    const before = JSON.stringify(world.state);
    const pushedBefore = host.pushed.length;
    world.store.save = () => { throw new Error('disk full'); };
    const failed = await tool.handler({ mode: 'cabinet', item_id: 'wo-2' });
    assert.equal(failed.ok, false);
    assert.equal(failed.errorCode, 'SAVE_FAILED');
    assert.equal(JSON.stringify(world.state), before, '内存状态零变更');
    assert.equal(host.pushed.length, pushedBefore, '不广播');
    delete world.store.save;
    world.stop?.();
    const reloaded = JSON.parse(readFileSync(join(dir, 'life-state.json'), 'utf8'));
    assert.equal(reloaded.homeDecor.honorCabinet.length, 5, '重载完全还原');
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('2⑤ 街坊臻品撤下后 lockedInCabinet=false 且 nonResellable=true 禁转卖', () => {
  const s = freshState(T);
  s.workOutputs = [workRow('nc-1', { makerName: '街坊阿婆', nonResellable: true })];
  const pl = applyCabinetPlace(s, 'neighbor', 'nc-1', T);
  assert.equal(pl.ok, true, pl.reason ?? '');
  assert.equal(s.homeDecor.neighborCollection.length, 1);
  assert.equal(s.workOutputs[0].lockedInCabinet, true);
  const rm = applyCabinetRemove(s, 'neighbor', pl.slotId, T);
  assert.equal(rm.ok, true);
  assert.equal(s.workOutputs[0].lockedInCabinet, false);
  assert.equal(s.workOutputs[0].nonResellable, true, '严禁洗白转卖');
  assert.equal(s.workOutputs[0].makerName, '街坊阿婆');
});

test('2⑥ 荣誉柜与旅行陈列角双向互斥；未购荣誉柜拆箱报 CABINET_NOT_OWNED 不吞队列', () => {
  const s = cabinetState();
  s.specialties = [souvenirRow('sp-1'), souvenirRow('sp-2', { catalogId: 'jp_tokyo_souv_1', name: '测试纪念品乙' })];
  assert.equal(applyCabinetPlace(s, 'honor', 'souvenir:sp-1', T).ok, true);
  assert.equal(applyPlaceTravelDisplay(s, 'sp-2', T).ok, true);
  const blockedTravel = applyPlaceTravelDisplay(s, 'sp-1', T);
  assert.equal(blockedTravel.ok, false, '柜内同款不可上陈列角');
  assert.equal(applyCabinetPlace(s, 'honor', 'souvenir:sp-2', T).errorCode, 'MUTUAL_EXCLUSION', '陈列角同款不可入柜');
  /* 双向对称：撤下柜内件后可上陈列角 */
  assert.equal(applyCabinetRemove(s, 'honor', s.homeDecor.honorCabinet[0].id, T).ok, true);
  assert.equal(applyPlaceTravelDisplay(s, 'sp-1', T).ok, true);
  assert.equal(applyRemoveTravelDisplay(s, 'sp-1', T).ok, true);

  const noCab = freshState(T);
  noCab.dlcCompanion.unpackQueue = [{
    bundleItemId: 'B-1', kind: 'souvenir', instanceId: 'inst-9', catalogId: 'jp_fukuoka_souv_1', name: '测试纪念品',
    city: '福冈', nonResellable: true, tripId: 'trip-9', status: 'queued', queuedAtMs: T.getTime(),
  }];
  const res = unpackJourneyItem(noCab, 'display_cabinet', 'B-1', T.getTime());
  assert.equal(res.ok, false);
  assert.equal(res.errorCode, 'CABINET_NOT_OWNED');
  assert.equal(noCab.dlcCompanion.unpackQueue.length, 1, '不吞队列');
});

test('2⑦ 11 处原漏传 computeTotalMood 调用点统一走 computeMoodBaselineOpts：保留舒适称号与柜加成，离家归零', () => {
  // 单 47：小店 main_meal/drink 不再当场改心情 facets（打包延后到消费完工），fish-shop 仅保留 lounge_ticket 即时夜色余韵一处。
  const expect = { 'fish-shop.ts': 1, 'hobbies-comp.ts': 2, 'home-pets.ts': 1, 'hub-visits.ts': 1, 'recipes.ts': 2, 'state.ts': 4 };
  for (const [file, n] of Object.entries(expect)) {
    const src = readFileSync(new URL(`../src/${file}`, import.meta.url), 'utf8');
    assert.ok((src.match(/computeMoodBaselineOpts\(/g) || []).length >= n, `${file} 至少 ${n} 处统一入口`);
  }
  const d = withCabinet();
  d.honorCabinet = [entry({ id: 'a', kind: 'work_output', sourceId: 'wb_desk_gilded_anthology', title: '【臻品】年鉴', quality: 'exquisite' })];
  for (const it of HOME_DECOR_CATALOG) { d.ownedIds.push(it.id); d.placed[`${it.room}.${it.slot}`] = it.id; }
  const home = computeMoodBaselineOpts({ homeDecor: d }, true);
  assert.ok(home.comfortTitleBonus > 0 && home.cabinetBonus > 0 && home.neighborCollectionBonus === 0);
  const away = computeMoodBaselineOpts({ homeDecor: d }, false);
  assert.deepEqual(away, { comfortTitleBonus: 0, cabinetBonus: 0, neighborCollectionBonus: 0 }, '离家全归零');
  assert.ok(computeTotalMood(defaultMoodFacets(), home) > computeTotalMood(defaultMoodFacets(), away));
});

test('2⑧ ui-v2 荣誉柜快照不把街坊手作（makerName / 已在珍藏角）串格显示', () => {
  const snap = buildUiSnapshotV2({
    now: T, dataDir: tmpdir(), townName: '兰州', homeTierLabel: '城中村', inTrip: false, journeyPhase: 'home', journeyCity: '',
    isSleeping: false, activeItemBuffs: [],
    effectivePassives: { decayRelief: 0, loadRelief: 0, knowledgeEfficiency: 0, craftQualityBonus: 0 },
    ownCash: 0, allowanceCash: 0, totalCash: 0, noticeBoard: [],
    homeDecor: {
      ...withCabinet(),
      honorCabinet: [],
      neighborCollection: [entry({ id: 'nc-1', kind: 'work_output', sourceId: 'nc-1', title: '【臻品】街坊手作' })],
    },
    workOutputs: [
      { id: 'nc-1', name: '街坊手作', qualityLabel: '臻品', lockedInCabinet: true, makerName: '街坊阿婆' },
      { id: 'wo-2', name: '自家作品', qualityLabel: '臻品', lockedInCabinet: true },
    ],
    strictHome: true,
  });
  const ids = snap.honorCabinet.slots.map((s) => s.id).filter(Boolean);
  assert.equal(ids.includes('nc-1'), false, '街坊手作不得补位进荣誉柜');
  assert.deepEqual(snap.honorCabinet.slots.map((s) => s.title).filter(Boolean), ['自家作品']);
  assert.equal(snap.neighborCollection.slots[0].title, '【臻品】街坊手作');
});

/* ============================== 判据 3 ============================== */

function makeDom() {
  const listeners = new WeakMap();
  class Node {
    constructor(tag) { this.tagName = String(tag).toUpperCase(); this.children = []; this._text = ''; this.style = {}; this.attributes = {}; this.className = ''; }
    get classList() { return { add: (c) => { this.className = `${this.className} ${c}`.trim(); } }; }
    setAttribute(k, v) { this.attributes[k] = v; }
    getAttribute(k) { return this.attributes[k] ?? null; }
    removeAttribute(k) { delete this.attributes[k]; }
    append(...nodes) { for (const n of nodes) { if (!n) continue; if (typeof n === 'string' || typeof n === 'number') this.children.push(new Node('#text')), this.children.at(-1)._text = String(n); else { n.parentNode = this; this.children.push(n); } } }
    appendChild(n) { this.append(n); return n; }
    prepend(...nodes) { this.children.unshift(...nodes.filter(Boolean)); }
    addEventListener(ev, fn) { const l = listeners.get(this) ?? {}; (l[ev] ??= []).push(fn); listeners.set(this, l); }
    removeEventListener() {}
    querySelector() { return null; }
    querySelectorAll() { return []; }
    focus() {}
    click() { for (const f of (listeners.get(this)?.click ?? [])) f({ preventDefault() {}, stopPropagation() {} }); }
    set innerHTML(v) { this.children = []; this._text = v ? String(v) : ''; }
    get innerHTML() { return this.textContent; }
    set textContent(v) { this.children = []; this._text = String(v ?? ''); }
    get textContent() { return this._text + this.children.map((c) => c.textContent).join(''); }
  }
  const doc = {
    head: new Node('head'), body: new Node('body'),
    createElement(t) { const n = new Node(t); n.ownerDocument = doc; return n; },
    createTextNode(t) { const n = new Node('#text'); n._text = String(t ?? ''); return n; },
    getElementById() { return null; },
    execCommand() { return true; },
    addEventListener() {}, removeEventListener() {},
  };
  doc.head.ownerDocument = doc;
  doc.body.ownerDocument = doc;
  return doc;
}

test('3① 无头 DOM：中文分档徽章/单格收益/套装态/入柜替换撤下/「？」帮助，零英文枚举，1280/900/640/380 零横向溢出', async () => {
  execFileSync(process.execPath, ['--check', new URL('../web/panel-3.14.3.js', import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1')], { stdio: 'pipe' });
  const panelSrc = readFileSync(new URL('../web/panel-3.14.3.js', import.meta.url), 'utf8');
  /* 零横向溢出的 CSS 守卫：根容器裁切、展柜网格 minmax(0,1fr)、候选行可换行、归档格灰显。 */
  assert.match(panelSrc, /overflow-x: clip/);
  assert.match(panelSrc, /\.lf-cabinet-grid \{ display: grid; grid-template-columns: repeat\(2, minmax\(0, 1fr\)\)/);
  assert.match(panelSrc, /\.lf-cabinet-cand \{ display: flex; flex-wrap: wrap/);
  assert.match(panelSrc, /\.lf-cabinet-cell\.archived/);
  assert.match(panelSrc, /home_neighbor_collection/);
  const dir = mkdtempSync(join(tmpdir(), 'life-hct-dom-'));
  try {
    const world = new LifeWorld({ cfg: { ...LIFE_DEFAULTS(), enabled: true }, dataDir: dir, botName: '大肥鱼', now: () => T });
    world.state.homeDecor = withCabinet();
    world.state.workOutputs = [workRow('wo-1')];
    world.state.specialties = [souvenirRow('sp-1')];
    world.state.knowledgeSystem.completedCourseArchive = { course_cooking_basic: { courseId: 'course_cooking_basic', name: '城里烟火厨艺基础班', domain: 'cooking', tier: 'basic', firstCompletedAtMs: 1, latestCompletedAtMs: 1 } };
    const snap = await world.panelInvoke('home', 'snapshot', []);
    const prevDoc = globalThis.document;
    const prevWin = globalThis.window;
    const doc = makeDom();
    globalThis.document = doc;
    try {
      const panelMod = await import(`../web/panel-3.14.3.js?hct=${Date.now()}`);
      for (const vw of [1280, 900, 640, 380]) {
        globalThis.window = { document: doc, innerWidth: vw, innerHeight: 800 };
        const root = doc.createElement('div');
        doc.body.append(root);
        await panelMod.default.panels.home.mount({ root, language: 'zh', invoke: async () => snap, timeout: () => 0 });
        const text = root.textContent;
        assert.match(text, /一档·纪念入门|二档·进阶精品|三档·臻品金奖|四档·大师臻品/, `视口 ${vw} 应有中文分档徽章`);
        assert.match(text, /心情基线 \+/, `视口 ${vw} 应有单格收益`);
        assert.match(text, /满柜烟火与远方/, `视口 ${vw} 应有套装态`);
        assert.match(text, /入柜/, `视口 ${vw} 应有入柜操作`);
        assert.match(text, /撤下/, `视口 ${vw} 应有撤下操作`);
        assert.match(text, /替换/, `视口 ${vw} 应有替换操作`);
        assert.match(text, /街坊珍藏角/);
        assert.doesNotMatch(text, /\b(work_output|souvenir|trophy|certificate|specialist|master|entry|honorCabinet|neighborCollection|setBonusReady)\b/, `视口 ${vw} 不得露出英文枚举`);
        root.remove?.();
      }
    } finally {
      if (prevDoc === undefined) delete globalThis.document; else globalThis.document = prevDoc;
      if (prevWin === undefined) delete globalThis.window; else globalThis.window = prevWin;
    }
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('3② 预算实测：life_item_use <= 548、整库净增 <= 0、OFF_18 <= 15,500/5,200、ON_23 <= 20,000/6,500、describe.json 1:1、ENV_PROMPT 0 字节', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'life-hct-budget-'));
  function estTokens(s) {
    let nonAscii = 0; let ascii = 0;
    for (const ch of s) { if (ch.codePointAt(0) > 0x7f) nonAscii++; else ascii++; }
    return Math.round(nonAscii * 0.7 + ascii * 0.28);
  }
  const payload = (tools) => JSON.stringify(tools.map((t) => ({ name: t.name, description: t.description, parameters: t.parameters })));
  try {
    const mk = (cfg) => new LifeWorld({ cfg: { ...LIFE_DEFAULTS(), enabled: true, ...cfg }, dataDir: dir, botName: '大肥鱼' });
    const full = { dlcEstateEnabled: true, hubUrl: 'https://hub.example.test', imageEnabled: true, diaryEnabled: true, allowModelManageMedia: false };
    const all = { hubUrl: 'https://hub.example.test', allowModelManageMedia: true };
    const off15 = mk({ dlcCompanionEnabled: false }).tools();
    const off18 = mk({ ...full, dlcCompanionEnabled: false }).tools();
    const off21 = mk({ ...all, dlcCompanionEnabled: false }).tools();
    const on20 = mk({ dlcCompanionEnabled: true }).tools();
    const on23 = mk({ ...full, dlcCompanionEnabled: true }).tools();
    const on26 = mk({ ...all, dlcCompanionEnabled: true }).tools();
    assert.deepEqual([off15.length, off18.length, off21.length, on20.length, on23.length, on26.length], [15, 18, 21, 20, 23, 26], '工具数不变');
    const off18Chars = payload(off18).length;
    const on23Chars = payload(on23).length;
    assert.ok(off18Chars <= 15_500, `OFF_18 chars ${off18Chars}`);
    assert.ok(estTokens(payload(off18)) <= 5_200, `OFF_18 tok ${estTokens(payload(off18))}`);
    assert.ok(on23Chars <= 20_000, `ON_23 chars ${on23Chars}`);
    assert.ok(estTokens(payload(on23)) <= 6_500, `ON_23 tok ${estTokens(payload(on23))}`);
    /* P3 提前开席扩展：life_social action 描述追加 settle/（+7 chars；ON_23 19,561 / 全 26 工具 21,454 chars）。 */
    assert.ok(off18Chars <= 15_377, `OFF_18 净增必须 <= 0：${off18Chars}`);
    assert.ok(on23Chars <= 19_561, `ON_23 不得超过提前开席基线：${on23Chars}`);
    assert.ok(payload(on26).length <= 21_454, `全 26 工具不得超过提前开席基线：${payload(on26).length}`);
    const item = on26.find((t) => t.name === 'life_item_use');
    const itemChars = JSON.stringify({ name: item.name, description: item.description, parameters: item.parameters }).length;
    assert.ok(itemChars <= 548, `life_item_use ${itemChars}`);
    assert.deepEqual(item.parameters.properties.mode.enum, ['list', 'consume', 'enjoy', 'equip_buff', 'cabinet', 'uncabinet']);
    assert.equal(typeof item.parameters.properties.replace_id, 'object');
    /* describe.json 1:1 */
    assert.equal(DESCRIBE_TOOLS_DLC3_OFF.length, on26.length);
    for (let i = 0; i < on26.length; i += 1) {
      assert.equal(DESCRIBE_TOOLS_DLC3_OFF[i].name, on26[i].name);
      assert.equal(DESCRIBE_TOOLS_DLC3_OFF[i].description, on26[i].description, `${on26[i].name} description 不同步`);
      assert.deepEqual(DESCRIBE_TOOLS_DLC3_OFF[i].parameters, on26[i].parameters, `${on26[i].name} parameters 不同步`);
      assert.deepEqual(DESCRIBE_TOOLS_DLC3_OFF[i].tags, [...on26[i].tags]);
    }
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
  /* ENV_PROMPT.md 0 字节差异（与基线 ae22e61 逐字节相同） */
  const env = readFileSync(new URL('../ENV_PROMPT.md', import.meta.url));
  assert.ok(env.length > 0);
  assert.equal(execFileSync('git', ['diff', 'ae22e61', '--', 'ENV_PROMPT.md'], { cwd: new URL('..', import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1'), encoding: 'utf8' }).trim(), '', 'ENV_PROMPT.md 必须 0 字节差异');
});

/* ============================== 复审返修回归 ============================== */

function reviewHost() {
  const host = {
    pushed: [],
    log: { trace() {}, debug() {}, info() {}, warn() {}, error() {} },
    pushEvent: async (e) => { host.pushed.push(e); return e; },
    pushDeferred() {},
    store: {},
    drainPendingEvents: async () => [],
  };
  return host;
}

test('2⑨ 归途精确实例排锁：已锁幂等/消耗后不补造/禁售不错锁可售，真实工具与双重重载稳定', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'life-hct-journey-'));
  const world = new LifeWorld({ cfg: { ...LIFE_DEFAULTS(), enabled: true, dlcCompanionEnabled: true }, dataDir: dir, botName: '大肥鱼', now: () => T });
  try {
    await world.start(reviewHost());
    const tool = world.tools().find((t) => t.name === 'life_journey_unpack');
    const bundleItem = (extra = {}) => ({
      kind: 'souvenir', instanceId: 'B', catalogId: 'jp_fukuoka_souv_1', name: '测试纪念品',
      city: '福冈', tripId: 't', bundleItemId: 'bb', nonResellable: true, ...extra,
    });
    const reloadTwiceFromDisk = () => {
      let disk = JSON.parse(readFileSync(join(dir, 'life-state.json'), 'utf8'));
      for (let i = 0; i < 2; i += 1) disk = normalize(JSON.parse(JSON.stringify(disk)), T);
      return disk;
    };

    /* ① 同一实例已在柜里 → 幂等只留 1 件 1 格，不造 B-ret-*，队列结清 */
    let s = cabinetState();
    s.specialties = [souvenirRow('B', { nonResellable: true, tripId: 't' })];
    ingestJourneyReturnBundles(s, [{ tripId: 't', souvenirs: [bundleItem()], photos: [], tasteNotes: [], specialtyPacks: [] }], +T);
    assert.equal(s.dlcCompanion.unpackQueue[0].alreadyOwned, true);
    assert.equal(applyCabinetPlace(s, 'honor', 'souvenir:B', T).ok, true);
    world.state = s;
    world.store.save(world.state);
    let res = await tool.handler({ action: 'display_cabinet', bundleItemId: 'bb' });
    assert.equal(res.ok, true, res.text);
    assert.equal(world.state.specialties.length, 1);
    assert.equal(world.state.specialties[0].id, 'B');
    assert.equal(world.state.specialties[0].lockedInCabinet, true);
    assert.equal(world.state.homeDecor.honorCabinet.length, 1);
    assert.equal(world.state.homeDecor.honorCabinet[0].sourceId, 'B');
    assert.equal(world.state.dlcCompanion.unpackQueue.length, 0);
    assert.equal(world.state.dlcCompanion.unpackedHistory.length, 1);
    let disk = reloadTwiceFromDisk();
    assert.equal(disk.specialties.length, 1);
    assert.equal(disk.specialties.filter((x) => x.lockedInCabinet).length, 1);
    assert.equal(new Set(disk.specialties.map((x) => x.id)).size, 1);
    assert.equal(disk.homeDecor.honorCabinet.length, 1);
    assert.equal(disk.dlcCompanion.unpackQueue.length, 0);

    /* ② 同款可售 A 在前，不得替禁售/带行程的 B 顶锁 */
    s = cabinetState();
    s.specialties = [souvenirRow('A'), souvenirRow('B', { nonResellable: true, tripId: 't' })];
    ingestJourneyReturnBundles(s, [{ tripId: 't', souvenirs: [bundleItem()], photos: [], tasteNotes: [], specialtyPacks: [] }], +T);
    world.state = s;
    world.store.save(world.state);
    res = await tool.handler({ action: 'display_cabinet', bundleItemId: 'bb' });
    assert.equal(res.ok, true, res.text);
    const aRow = world.state.specialties.find((x) => x.id === 'A');
    const bRow = world.state.specialties.find((x) => x.id === 'B');
    assert.equal(aRow.lockedInCabinet, undefined, 'A 不被错锁');
    assert.equal(Boolean(aRow.nonResellable), false);
    assert.equal(bRow.lockedInCabinet, true, '精确锁 B');
    assert.equal(bRow.nonResellable, true);
    assert.equal(world.state.homeDecor.honorCabinet.length, 1);
    disk = reloadTwiceFromDisk();
    assert.equal(disk.specialties.length, 2);
    assert.equal(disk.specialties.find((x) => x.id === 'A').lockedInCabinet, undefined);
    assert.equal(disk.specialties.find((x) => x.id === 'B').lockedInCabinet, true);
    assert.equal(disk.dlcCompanion.unpackQueue.length, 0);

    /* ③ 实物先被消耗/售出 → 绝不补造，队列保留 */
    s = cabinetState();
    s.specialties = [souvenirRow('B', { nonResellable: true, tripId: 't' })];
    ingestJourneyReturnBundles(s, [{ tripId: 't', souvenirs: [bundleItem()], photos: [], tasteNotes: [], specialtyPacks: [] }], +T);
    assert.equal(applyUseSpecialty(s, 'B', T).ok, true);
    assert.equal(s.specialties.length, 0);
    world.state = s;
    world.store.save(world.state);
    res = await tool.handler({ action: 'display_cabinet', bundleItemId: 'bb' });
    assert.equal(res.ok, false);
    assert.equal(res.errorCode, 'ALREADY_OWNED_MISSING');
    assert.equal(world.state.specialties.length, 0, '绝不凭空再造');
    assert.equal(world.state.homeDecor.honorCabinet.length, 0);
    assert.equal(world.state.dlcCompanion.unpackQueue.length, 1, '条目完整保留');
    disk = reloadTwiceFromDisk();
    assert.equal(disk.specialties.length, 0);
    assert.equal(disk.homeDecor.honorCabinet.length, 0);
    assert.equal(disk.dlcCompanion.unpackQueue.length, 1);
  } finally {
    await world.stop?.();
    rmSync(dir, { recursive: true, force: true });
  }
});

test('2⑩ 雅集奖杯写入校验：普通照片伪造 trophy 必拒、真实奖杯可入柜且历史/归属一致', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'life-hct-trophy-'));
  const world = new LifeWorld({ cfg: { ...LIFE_DEFAULTS(), enabled: true, dlcCompanionEnabled: true }, dataDir: dir, botName: '大肥鱼', now: () => T });
  try {
    await world.start(reviewHost());
    const tool = world.tools().find((t) => t.name === 'life_item_use');
    const unpackTool = world.tools().find((t) => t.name === 'life_journey_unpack');
    world.state.homeDecor = withCabinet();
    ingestJourneyReturnBundles(world.state, [{
      tripId: 't', souvenirs: [], photos: [{ kind: 'photo', bundleItemId: 'photo-123', photoId: 'p', tripId: 't' }], tasteNotes: [], specialtyPacks: [],
    }], +T);
    world.state.dlcCompanion.unpackedHistory = [{
      bundleItemId: 'photo-123', kind: 'photo', tripId: 't', physicalKey: 'souvenir:photo-123', unpackAction: 'display_cabinet',
    }];
    world.store.save(world.state);
    const fake = await tool.handler({ mode: 'cabinet', item_id: 'trophy:photo-123' });
    assert.equal(fake.ok, false);
    assert.equal(fake.errorCode, 'TROPHY_NOT_FOUND');
    assert.equal(world.state.homeDecor.honorCabinet.length, 0, '不得凭照片造奖杯');
    assert.equal(world.state.dlcCompanion.unpackQueue.length, 1, '照片队列不得被吞');
    assert.equal(world.state.dlcCompanion.unpackedHistory[0].kind, 'photo');
    assert.equal(applyCabinetPlace(world.state, 'honor', 'trophy:photo-123', T).ok, false, '写入口同样拒绝伪造历史');

    /* 真实雅集结算：真实工具拆箱入柜并同步结清队列、历史键一致 */
    const key = 'hobby-comp:hc-2:photo:ffff0000';
    world.state.dlcCompanion.unpackQueue = [{
      bundleItemId: key, kind: 'souvenir', instanceId: 'hc-hc-2-photo-ffff0000', catalogId: 'hobby-comp-photo',
      name: '摄影赛道奖杯', city: '兰州', nonResellable: true, tripId: 'hobby-comp:hc-2', status: 'queued',
      queuedAtMs: T.getTime(), score: 70, track: 'photo',
    }];
    world.state.dlcCompanion.competitions = [{
      cycleId: 'hc-2', track: 'photo', entrantId: 'e1', score: 70, trophyName: '摄影赛道奖杯', unpackItemId: key,
    }];
    world.state.dlcCompanion.unpackedHistory = [];
    world.store.save(world.state);
    const real = await unpackTool.handler({ action: 'display_cabinet', bundleItemId: key });
    assert.equal(real.ok, true, real.text);
    const slot = world.state.homeDecor.honorCabinet[0];
    assert.equal(slot.kind, 'trophy');
    assert.equal(slot.sourceId, key);
    assert.equal(slot.awardGrade, 'silver');
    assert.equal(slot.awardScore, 70);
    assert.equal(world.state.dlcCompanion.unpackQueue.length, 0);
    const hist = world.state.dlcCompanion.unpackedHistory[0];
    assert.equal(hist.kind, 'trophy');
    assert.equal(hist.physicalKey, `trophy:${key}`);
    assert.equal(world.state.specialties.some((x) => /^hc-/.test(x.id) || /hobby-comp/.test(x.tripId ?? '')), false);

    /* 撤下后删掉 competitions 仅凭已写 history 重载两次仍可重摆 */
    assert.equal(applyCabinetRemove(world.state, 'honor', slot.id, T).ok, true);
    world.state.dlcCompanion.competitions = [];
    world.store.save(world.state);
    let disk = JSON.parse(readFileSync(join(dir, 'life-state.json'), 'utf8'));
    for (let i = 0; i < 2; i += 1) disk = normalize(JSON.parse(JSON.stringify(disk)), T);
    const re = applyCabinetPlace(disk, 'honor', `trophy:${key}`, T);
    assert.equal(re.ok, true, re.reason ?? '');
    assert.equal(disk.homeDecor.honorCabinet[0].kind, 'trophy');
  } finally {
    await world.stop?.();
    rmSync(dir, { recursive: true, force: true });
  }
});

test('2①d 旧档同款两格与同 ID 双行迁移：全库独占分配、零悬空、零重复 ID、二次重载稳定', () => {
  const base = freshState(T);
  base.homeDecor = withCabinet();
  const raw = JSON.parse(JSON.stringify(base));
  raw.homeDecor.honorCabinet = [
    { id: 'A', kind: 'souvenir', title: '测试纪念品' },
    { id: 'B', kind: 'souvenir', title: '测试纪念品' },
  ];
  raw.specialties = [souvenirRow('A'), souvenirRow('B', { lockedInCabinet: true })];
  let st = normalize(normalize(raw, T), T);
  const refs = st.homeDecor.honorCabinet.map((e) => e.sourceId ?? e.id);
  assert.deepEqual(refs, ['A', 'B'], '两格各绑本人实例，不抢占');
  assert.equal(new Set(refs).size, 2);
  assert.deepEqual(st.specialties.map((x) => [x.id, x.lockedInCabinet]), [['A', true], ['B', true]]);
  assert.equal(applyCabinetRemove(st, 'honor', 'A', T).ok, true);
  st = normalize(normalize(st, T), T);
  assert.equal(new Set(st.homeDecor.honorCabinet.map((e) => e.sourceId)).size, 1);
  assert.equal(st.homeDecor.honorCabinet[0].id, 'B');
  const remainSp = st.specialties.find((x) => x.id === st.homeDecor.honorCabinet[0].sourceId);
  assert.ok(remainSp, '格 B 不悬空');
  assert.equal(remainSp.lockedInCabinet, true);
  assert.equal(st.specialties.find((x) => x.id === 'A').lockedInCabinet, undefined, '撤 A 后 A 解锁');
  assert.equal(new Set(st.specialties.map((x) => x.id)).size, st.specialties.length);

  /* 同 ID 双行（一锁一自由）→ 拆唯一 ID、锁引用一致、重载不再重复 */
  const raw2 = JSON.parse(JSON.stringify(base));
  raw2.homeDecor.honorCabinet = [{ id: 'S', kind: 'souvenir', title: '测试纪念品' }];
  raw2.specialties = [souvenirRow('S', { lockedInCabinet: true }), souvenirRow('S', { nonResellable: true })];
  st = normalize(normalize(raw2, T), T);
  assert.equal(st.specialties.length, 2);
  assert.equal(new Set(st.specialties.map((x) => x.id)).size, 2, '同 ID 双行拆分为唯一 ID');
  assert.equal(st.specialties.filter((x) => x.lockedInCabinet).length, 1);
  const lockedRow = st.specialties.find((x) => x.lockedInCabinet);
  assert.equal(st.homeDecor.honorCabinet[0].sourceId, lockedRow.id);
  const freeRow = st.specialties.find((x) => !x.lockedInCabinet);
  assert.equal(freeRow.charges, 1);
  assert.equal(Boolean(freeRow.nonResellable), true);
  const st2 = normalize(normalize(st, T), T);
  assert.deepEqual(st2.specialties.map((x) => x.id), st.specialties.map((x) => x.id), '二载稳定');
});

test('2⑩b 双柜跨区准入：街坊臻品进不了荣誉柜、证书/奖杯/自家作品进不了珍藏角（面板+工具）', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'life-hct-dual-'));
  const world = new LifeWorld({ cfg: { ...LIFE_DEFAULTS(), enabled: true, dlcCompanionEnabled: true }, dataDir: dir, botName: '大肥鱼', now: () => T });
  try {
    await world.start(reviewHost());
    world.state.homeDecor = withCabinet();
    world.state.workOutputs = [workRow('market', { makerName: '阿鱼', orderId: 'ord-1', nonResellable: true })];
    world.store.save(world.state);

    const honorCands = listCabinetCandidates(world.state, 'honor').map((c) => c.key);
    const neighCands = listCabinetCandidates(world.state, 'neighbor');
    assert.equal(honorCands.includes('market'), false, '街坊手作不得出现在荣誉柜候选');
    const nc = neighCands.find((c) => c.key === 'market');
    assert.ok(nc);
    assert.equal(nc.gain.mood, 2);
    assert.equal(nc.gain.moodRecovery, 0.02, '邻居候选按 +2/+2% 预告而非荣誉柜 +3');
    assert.equal(/大师|四档/.test(nc.tierLabel), false);

    let r = await world.panelInvoke('home', 'honorCabinetPlace', { itemId: 'market' });
    assert.equal(r.ok, false);
    assert.equal(r.errorCode, 'NEIGHBOR_ONLY');
    assert.match(r.reason, /街坊珍藏角/);
    assert.equal(world.state.homeDecor.honorCabinet.length, 0);
    assert.equal(computeHomePassiveBonuses(world.state.homeDecor).cabinetMoodBonus, 0);

    const tool = world.tools().find((t) => t.name === 'life_item_use');
    r = await tool.handler({ mode: 'cabinet', item_id: 'market' });
    assert.equal(r.ok, true, r.text);
    assert.equal(world.state.homeDecor.honorCabinet.length, 0, '工具自动路由到珍藏角');
    assert.equal(world.state.homeDecor.neighborCollection.length, 1);
    const hb = computeHomePassiveBonuses(world.state.homeDecor, undefined, { atHome: true });
    assert.equal(hb.neighborCollectionBonus, 2);
    assert.equal(hb.neighborMoodRecoveryBonus, 0.02);
    assert.equal(hb.cabinetMoodBonus, 0);

    /* 反向：证书/奖杯不得进珍藏角；工具把证书路由进荣誉柜 */
    world.state.homeDecor = withCabinet();
    world.state.knowledgeSystem.completedCourseArchive = {
      course_cooking_basic: { courseId: 'course_cooking_basic', name: '城里烟火厨艺基础班', domain: 'cooking', tier: 'basic', firstCompletedAtMs: 1, latestCompletedAtMs: 1 },
    };
    world.store.save(world.state);
    r = await world.panelInvoke('home', 'neighborCollectionPlace', { itemId: 'cert:course_cooking_basic' });
    assert.equal(r.ok, false);
    assert.match(r.reason, /荣誉展示柜/);
    assert.equal(world.state.homeDecor.neighborCollection.length, 0);
    assert.equal(applyCabinetPlace(world.state, 'neighbor', 'cert:course_cooking_basic', T).ok, false);
    assert.equal(applyCabinetPlace(world.state, 'neighbor', 'trophy:hobby-comp:hc-1:craft:abcd1234', T).ok, false, '奖杯不得进角落');

    r = await tool.handler({ mode: 'cabinet', item_id: 'cert:course_cooking_basic' });
    assert.equal(r.ok, true, r.text);
    assert.equal(world.state.homeDecor.honorCabinet.length, 1);
    assert.equal(world.state.homeDecor.honorCabinet[0].kind, 'certificate');
    assert.equal(world.state.homeDecor.neighborCollection.length, 0);

    world.state.workOutputs = [workRow('own-1')];
    world.store.save(world.state);
    r = await world.panelInvoke('home', 'neighborCollectionPlace', { itemId: 'own-1' });
    assert.equal(r.ok, false);
    assert.equal(r.errorCode, 'NOT_NEIGHBOR');
  } finally {
    await world.stop?.();
    rmSync(dir, { recursive: true, force: true });
  }
});

test('2⑪ 工具失败事务：工具前结算是既成事实先做完；提交段失败零变更零广播，成功才提交并广播一次', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'life-hct-tx-'));
  let nowMs = +T;
  const host = reviewHost();
  const world = new LifeWorld({ cfg: { ...LIFE_DEFAULTS(), enabled: true, dlcCompanionEnabled: true }, dataDir: dir, botName: '大肥鱼', now: () => new Date(nowMs) });
  try {
    await world.start(host);
    world.state.homeDecor = withCabinet();
    world.state.workOutputs = [workRow('new')];
    world.state.specialties = Array.from({ length: 6 }, (_, i) => souvenirRow(`id${i}`, { name: `纪念品${i}` }));
    const tool = world.tools().find((t) => t.name === 'life_item_use');
    for (let i = 0; i < 6; i += 1) {
      const r = await tool.handler({ mode: 'cabinet', item_id: `souvenir:id${i}` });
      assert.equal(r.ok, true, r.text);
    }
    nowMs += 60_000;
    /* 工具前结算在真实档案上先行完成（时间推进/来票扣款不随提交段回滚）；下面只量提交段。 */
    await world.settleBeforeTool(new Date(nowMs));
    world.store.save(world.state);
    const diskBefore = readFileSync(join(dir, 'life-state.json'), 'utf8');
    const before = JSON.stringify(world.state);
    let casts = 0;
    const origBroadcast = world.broadcastLife;
    const origSave = world.store.save;
    world.broadcastLife = () => { casts += 1; };
    let saves = 0;
    world.store.save = () => { saves += 1; throw new Error('EIO'); };
    try {
      let r = await tool.handler({ mode: 'cabinet', item_id: 'new', replace_id: 'id4' });
      assert.equal(r.ok, false);
      assert.equal(r.errorCode, 'SAVE_FAILED');
      assert.equal(casts, 0, '失败工具调用不得广播');
      assert.ok(saves >= 1);
      assert.equal(JSON.stringify(world.state), before, '提交段失败零变更');
      assert.equal(readFileSync(join(dir, 'life-state.json'), 'utf8'), diskBefore, '磁盘不变');
      const delta = Object.keys(JSON.parse(before)).filter((k) => JSON.stringify(JSON.parse(before)[k]) !== JSON.stringify(world.state[k]));
      assert.deepEqual(delta, [], 'updatedAt/vitals/fitness/moodFacets/homeDecor 零变更');

      const p = await world.panelInvoke('home', 'honorCabinetReplace', { itemId: 'new', replaceId: 'id4' });
      assert.equal(p.ok, false);
      assert.equal(casts, 0);
      assert.equal(JSON.stringify(world.state), before);
      assert.equal(readFileSync(join(dir, 'life-state.json'), 'utf8'), diskBefore);
    } finally {
      world.store.save = origSave;
      world.broadcastLife = origBroadcast;
    }
    world.broadcastLife = () => { casts += 1; };
    const ok = await tool.handler({ mode: 'cabinet', item_id: 'new', replace_id: 'id4' });
    assert.equal(ok.ok, true, ok.text);
    assert.equal(casts, 1, '成功提交恰好广播一次');
    assert.ok(world.state.homeDecor.honorCabinet.some((e) => /精装个人世界观/.test(e.title)));
    const saved = JSON.parse(readFileSync(join(dir, 'life-state.json'), 'utf8'));
    assert.ok(saved.homeDecor.honorCabinet.some((e) => /精装个人世界观/.test(e.title)));

    /* 非宿主拆箱：睡眠签名变化也不得在最终存盘失败时广播或改内存 */
    const dir2 = mkdtempSync(join(tmpdir(), 'life-hct-tx2-'));
    try {
      const w = new LifeWorld({ cfg: { ...LIFE_DEFAULTS(), enabled: true, dlcCompanionEnabled: true }, dataDir: dir2, botName: '大肥鱼', now: () => T });
      w.state.homeDecor = withCabinet();
      w.state.specialties = [souvenirRow('B', { nonResellable: true, tripId: 't' })];
      ingestJourneyReturnBundles(w.state, [{
        tripId: 't', souvenirs: [{ kind: 'souvenir', instanceId: 'B', catalogId: 'jp_fukuoka_souv_1', name: '测试纪念品', city: '福冈', tripId: 't', bundleItemId: 'bb', nonResellable: true }],
        photos: [], tasteNotes: [], specialtyPacks: [],
      }], +T);
      w.store.save(w.state);
      await w.settleBeforeTool(T);
      w.store.save(w.state);
      const disk2 = readFileSync(join(dir2, 'life-state.json'), 'utf8');
      const before2 = JSON.stringify(w.state);
      let casts2 = 0;
      w.broadcastLife = () => { casts2 += 1; };
      w.store.save = () => { throw new Error('EIO'); };
      const res = await w.tools().find((t) => t.name === 'life_journey_unpack').handler({ action: 'display_cabinet', bundleItemId: 'bb' });
      assert.equal(res.ok, false);
      assert.equal(res.errorCode, 'SAVE_FAILED');
      assert.equal(casts2, 0, '非宿主拆箱失败也不广播');
      assert.equal(JSON.stringify(w.state), before2);
      assert.equal(readFileSync(join(dir2, 'life-state.json'), 'utf8'), disk2);
      assert.equal(w.state.dlcCompanion.unpackQueue.length, 1);
    } finally {
      rmSync(dir2, { recursive: true, force: true });
    }
  } finally {
    await world.stop?.();
    rmSync(dir, { recursive: true, force: true });
  }
});

test('2⑫ 退摊同 ID 冲突保禁售：可售 S×1 + 禁售退回绝不并成 S×2，双向重载稳定', () => {
  const s = freshState(T);
  s.specialties = [souvenirRow('S')];
  const r = returnStallUnsoldStock(s, {
    id: 'st-1', item: '测试纪念品', category: 'craft', unitPrice: 20, qty: 1, stock: 1,
    returnItems: [{ kind: 'spec', name: '测试纪念品', qty: 1, instanceId: 'S', specId: 'S', catalogId: 'jp_fukuoka_souv_1', city: '福冈', category: 'souvenir', nonResellable: true }],
  }, T);
  assert.equal(r.returned, 1);
  let st = normalize(normalize(s, T), T);
  assert.equal(st.specialties.length, 2);
  assert.equal(new Set(st.specialties.map((x) => x.id)).size, 2);
  const sell = st.specialties.find((x) => x.id === 'S');
  assert.equal(sell.charges, 1);
  assert.equal(Boolean(sell.nonResellable), false);
  const non = st.specialties.find((x) => x.id !== 'S');
  assert.equal(non.charges, 1);
  assert.equal(non.nonResellable, true);
  assert.equal(non.id.startsWith('S-ret-'), true);
  assert.equal(st.specialties.reduce((n, x) => n + (x.nonResellable ? 0 : x.charges), 0), 1, '可售总数不膨胀');

  const s2 = freshState(T);
  s2.specialties = [souvenirRow('S', { nonResellable: true })];
  const r2 = returnStallUnsoldStock(s2, {
    id: 'st-2', item: '测试纪念品', category: 'craft', unitPrice: 20, qty: 1, stock: 1,
    returnItems: [{ kind: 'spec', name: '测试纪念品', qty: 1, instanceId: 'S', specId: 'S', catalogId: 'jp_fukuoka_souv_1', city: '福冈', category: 'souvenir' }],
  }, T);
  assert.equal(r2.returned, 1);
  const st2 = normalize(normalize(s2, T), T);
  assert.equal(st2.specialties.length, 2);
  assert.equal(new Set(st2.specialties.map((x) => x.id)).size, 2);
  assert.equal(st2.specialties.find((x) => x.id === 'S').nonResellable, true);
  assert.equal(Boolean(st2.specialties.find((x) => x.id !== 'S').nonResellable), false);
});

test('2⑬ 满柜候选可替换、模糊替换拒绝、候选完整列出与邻居收益预览', async () => {
  const s = cabinetState();
  s.homeDecor.honorCabinet = Array.from({ length: 6 }, (_, i) => ({ id: `id${i}`, kind: 'souvenir', title: `纪念品${i}` }));
  s.workOutputs = [workRow('new')];
  const cand = listCabinetCandidates(s, 'honor').find((c) => c.key === 'new');
  assert.ok(cand, '满柜仍暴露可替换候选');
  assert.equal(cand.canPlace, false);
  assert.equal(cand.replaceable, true);
  assert.equal(cand.needsReplace, true);
  assert.match(cand.blockedReason, /已满/);
  const amb = applyCabinetRemove(s, 'honor', '纪念品', T);
  assert.equal(amb.ok, false);
  assert.equal(amb.errorCode, 'AMBIGUOUS_SLOT');
  assert.equal(s.homeDecor.honorCabinet.length, 6);
  assert.equal(s.homeDecor.honorCabinet[0].id, 'id0', '模糊替换不得静默撤第 0 格');
  assert.equal(applyCabinetReplace(s, 'honor', '纪念品', 'new', T).ok, false);
  assert.equal(s.homeDecor.honorCabinet.length, 6);
  assert.equal(applyCabinetReplace(s, 'honor', 'id4', 'new', T).ok, true);
  assert.equal(s.homeDecor.honorCabinet.length, 6);
  assert.ok(s.homeDecor.honorCabinet.some((e) => /精装个人世界观/.test(e.title)));

  const dir = mkdtempSync(join(tmpdir(), 'life-hct-list-'));
  const world = new LifeWorld({ cfg: { ...LIFE_DEFAULTS(), enabled: true, dlcCompanionEnabled: true }, dataDir: dir, botName: '大肥鱼', now: () => T });
  const prevDoc = globalThis.document;
  const prevWin = globalThis.window;
  try {
    await world.start(reviewHost());
    world.state.homeDecor = withCabinet();
    world.state.homeDecor.honorCabinet = [{ id: 'wo-original-abc', sourceId: 'wo-original-abc', kind: 'work_output', title: '【臻品】已摆珍品', quality: 'exquisite', craftTier: 'master' }];
    world.state.workOutputs = [
      ...Array.from({ length: 14 }, (_, i) => workRow(`w${i}`, { name: `测试作品${i}` })),
      workRow('market', { makerName: '阿鱼', orderId: 'ord', nonResellable: true, quality: 'exquisite', qualityLabel: '臻品', name: '街坊大师作品' }),
    ];
    world.store.save(world.state);
    const tool = world.tools().find((t) => t.name === 'life_item_use');
    const list = await tool.handler({ mode: 'list' });
    assert.match(list.text, /测试作品0/);
    assert.match(list.text, /测试作品13/, '工具 list 不得截断 12 项');
    assert.match(list.text, /街坊大师作品/);
    assert.match(list.text, /街坊臻品/);
    assert.match(list.text, /居家心情恢复 \+2%/, '邻居候选预览真实恢复收益');
    assert.doesNotMatch(list.text, /四档·大师臻品（[^）]*街坊大师作品/, '邻居候选不得套用荣誉柜四档');

    const snap = await world.panelInvoke('home', 'snapshot', []);
    const ncc = snap.uiV2.neighborCollection.candidates.find((c) => c.key === 'market');
    assert.ok(ncc);
    assert.equal(ncc.gain.mood, 2);
    assert.equal(ncc.gain.moodRecovery, 0.02);
    assert.equal(/大师|四档/.test(ncc.tierLabel), false);

    const doc = makeDom();
    globalThis.document = doc;
    try {
      globalThis.window = { document: doc, innerWidth: 1280, innerHeight: 800 };
      const panelMod = await import(`../web/panel-3.14.3.js?hctFix=${Date.now()}`);
      const root = doc.createElement('div');
      doc.body.append(root);
      await panelMod.default.panels.home.mount({ root, language: 'zh', invoke: async () => snap, timeout: () => 0 });
      assert.match(root.textContent, /测试作品13/, '面板不得截断 12 项候选');
      assert.match(root.textContent, /居家心情恢复 \+2%/);
      const walk = (n) => [n, ...(n.children || []).flatMap(walk)];
      const replaceBtn = walk(root).find((n) => n.tagName === 'BUTTON' && n.textContent === '替换');
      assert.ok(replaceBtn);
      replaceBtn.click();
      assert.match(root.textContent, /已选要替换的展位：【臻品】已摆珍品/);
      assert.doesNotMatch(root.textContent, /已选要替换的展位：wo-original-abc/, '替换目标显示中文标题而非裸 ID');
    } finally {
      if (prevDoc === undefined) delete globalThis.document; else globalThis.document = prevDoc;
      if (prevWin === undefined) delete globalThis.window; else globalThis.window = prevWin;
    }
  } finally {
    await world.stop?.();
    rmSync(dir, { recursive: true, force: true });
  }
});

test('2⑭ 旧证书补证收紧与套装 ready/active 语义（ui-v2 同口径）', () => {
  const c = COURSE_CATALOG[0];
  const raw = JSON.parse(JSON.stringify(freshState(T)));
  raw.homeDecor = withCabinet();
  raw.homeDecor.honorCabinet = [{ id: c.id, kind: 'certificate', title: '无效' }];
  let st = normalize(raw, T);
  assert.equal(st.knowledgeSystem.completedCourseArchive?.[c.id], undefined, '裸课程 ID/无效标题绝不补证');
  assert.deepEqual(Object.keys(st.knowledgeSystem.completedCourseArchive ?? {}), []);
  assert.equal(listCabinetCandidates(st, 'honor').some((x) => x.key.startsWith('cert:')), false);
  st = normalize(normalize(st, T), T);
  assert.equal(st.knowledgeSystem.completedCourseArchive?.[c.id], undefined);

  const raw2 = JSON.parse(JSON.stringify(freshState(T)));
  raw2.homeDecor = withCabinet();
  raw2.homeDecor.honorCabinet = [{ id: `cert-${c.id}-abc`, kind: 'certificate', title: '旧首证' }];
  assert.equal(normalize(raw2, T).knowledgeSystem.completedCourseArchive[c.id].courseId, c.id);

  const raw3 = JSON.parse(JSON.stringify(freshState(T)));
  raw3.homeDecor = withCabinet();
  raw3.homeDecor.honorCabinet = [{ id: 'slot-x', kind: 'certificate', title: `${c.name}结业证书` }];
  assert.equal(normalize(raw3, T).knowledgeSystem.completedCourseArchive[c.id].courseId, c.id);

  const d = withCabinet();
  d.honorCabinet = [
    { id: 't', kind: 'trophy', title: '金奖杯', awardScore: 88 },
    { id: 'w', kind: 'work_output', title: '【臻品】画集', quality: 'exquisite', sourceId: 'wb_art_concept_artbook', craftTier: 'master' },
    { id: 's', kind: 'souvenir', title: '纪念章', refPrice: 16, catalogId: 'jp_fukuoka_souv_1' },
  ];
  const home = computeHomePassiveBonuses(d, undefined, { atHome: true });
  assert.equal(home.setBonusReady, true);
  assert.equal(home.setBonusActive, true);
  assert.ok(home.cabinetMoodBonus >= 4);
  const away = computeHomePassiveBonuses(d, undefined, { atHome: false });
  assert.equal(away.setBonusReady, true, '离家仍保留 ready');
  assert.equal(away.setBonusActive, false);
  assert.deepEqual([
    away.cabinetMoodBonus, away.cabinetCraftQualityBonus, away.cabinetGraceBonusHours,
    away.cabinetMoodRecoveryBonus, away.cabinetInspirationBonus,
  ], [0, 0, 0, 0, 0], '离家收益全零');
  const unplaced = { ...d, placed: {} };
  const up = computeHomePassiveBonuses(unplaced, undefined, { atHome: true });
  assert.equal(up.setBonusReady, true, '未摆柜也保留 ready');
  assert.equal(up.setBonusActive, false);
  assert.deepEqual([up.cabinetMoodBonus, up.cabinetCraftQualityBonus, up.cabinetGraceBonusHours], [0, 0, 0]);
  assert.equal(computeHomePassiveBonuses({ ...d, honorCabinet: d.honorCabinet.slice(0, 2) }, undefined, { atHome: true }).setBonusReady, false);

  const baseInput = {
    now: T, dataDir: tmpdir(), townName: '兰州', homeTierLabel: '城中村', inTrip: false, journeyPhase: 'home', journeyCity: '',
    isSleeping: false, activeItemBuffs: [],
    effectivePassives: { decayRelief: 0, loadRelief: 0, knowledgeEfficiency: 0, craftQualityBonus: 0 },
    ownCash: 0, allowanceCash: 0, totalCash: 0, noticeBoard: [],
  };
  const snapAway = buildUiSnapshotV2({ ...baseInput, inTrip: true, journeyPhase: 'staying', journeyCity: '外地', homeDecor: { ...d }, strictHome: false });
  assert.equal(snapAway.honorCabinet.setBonusReady, true);
  assert.equal(snapAway.honorCabinet.setBonusActive, false);
  const snapUnplaced = buildUiSnapshotV2({ ...baseInput, homeDecor: { ...unplaced }, strictHome: true });
  assert.equal(snapUnplaced.honorCabinet.setBonusReady, true);
  assert.equal(snapUnplaced.honorCabinet.setBonusActive, false);
});
