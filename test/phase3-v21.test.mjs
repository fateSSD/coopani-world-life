import { test } from 'node:test';
import assert from 'node:assert/strict';

import {
  HOME_DECOR_CATALOG, HOME_GLOBAL_CAPS, freshHomeDecor, computeHomePassiveBonuses, placeHomeItem,
} from '../src/home-decor.ts';
import { JOBS, CERTS, jobCycleSpecOf } from '../src/jobs.ts';
import { EQUIP_CATALOG, EQUIP_MAINTAIN } from '../src/town-life.ts';
import { WORKBENCH_RECIPES } from '../src/recipes.ts';
import {
  freshState, normalize, applyBuyHomeItem, applyPlaceHomeItem, applyCert, applyWork, advance,
} from '../src/state.ts';

const NOW = new Date('2026-12-01T10:00:00.000Z');

test('phase3: 家居目录 45 件与三档总价（5660/16530/41380）及四大全局被动上限', () => {
  assert.equal(HOME_DECOR_CATALOG.length, 45);
  const sumTier = (tier) => HOME_DECOR_CATALOG
    .filter((item) => item.tier === tier)
    .reduce((acc, item) => acc + item.price, 0);
  assert.equal(sumTier('starter'), 5660);
  assert.equal(sumTier('advanced'), 16530);
  assert.equal(sumTier('collector'), 41380);

  assert.equal(HOME_GLOBAL_CAPS.decayRelief, 0.25);
  assert.equal(HOME_GLOBAL_CAPS.loadRelief, 0.25);
  assert.equal(HOME_GLOBAL_CAPS.knowledgeEfficiency, 0.20);
  assert.equal(HOME_GLOBAL_CAPS.craftQualityBonus, 0.18);

  const decor = freshHomeDecor();
  for (const item of HOME_DECOR_CATALOG) {
    decor.ownedIds.push(item.id);
    assert.equal(placeHomeItem(decor, item.id).ok, true);
  }
  const bonuses = computeHomePassiveBonuses(decor);
  assert.ok(bonuses.decayRelief <= 0.25 && bonuses.decayRelief > 0);
  assert.ok(bonuses.loadRelief <= 0.25 && bonuses.loadRelief > 0);
  assert.ok(bonuses.knowledgeEfficiency <= 0.20 && bonuses.knowledgeEfficiency > 0);
  assert.ok(bonuses.craftQualityBonus <= 0.18 && bonuses.craftQualityBonus > 0);
});

test('phase3: 舒适度称号档位（80/180/320）与仅用私房钱购买约束（own_only）', () => {
  const s = normalize(freshState(NOW), NOW);
  s.home.monthly = 0;
  s.money.ownCash = 100;
  s.money.allowanceCash = 50000;
  s.money.cash = 50100;

  const expensive = HOME_DECOR_CATALOG.find((item) => item.price > 200);
  assert.ok(expensive);
  const failBuy = applyBuyHomeItem(s, expensive.id, NOW);
  assert.equal(failBuy.ok, false);
  assert.equal(s.money.allowanceCash, 50000);
  assert.equal(s.money.ownCash, 100);

  s.money.ownCash = 5000;
  s.money.cash = 55000;
  const cheap = HOME_DECOR_CATALOG.find((item) => item.price <= 500);
  assert.ok(cheap);
  const okBuy = applyBuyHomeItem(s, cheap.id, NOW);
  assert.equal(okBuy.ok, true);
  assert.equal(s.money.ownCash, 5000 - cheap.price);
  assert.equal(s.money.allowanceCash, 50000);

  const placeRes = applyPlaceHomeItem(s, cheap.id, NOW);
  assert.equal(placeRes.ok, true);

  const d0 = freshHomeDecor();
  const baseTitle = computeHomePassiveBonuses(d0).comfortTitle;
  const bestBySlot = new Map();
  for (const item of HOME_DECOR_CATALOG) {
    const k = `${item.room}.${item.slot}`;
    const prev = bestBySlot.get(k);
    if (!prev || item.comfort > prev.comfort) bestBySlot.set(k, item);
  }
  const titlesAt = [];
  for (const item of bestBySlot.values()) {
    d0.ownedIds.push(item.id);
    placeHomeItem(d0, item.id);
    const b = computeHomePassiveBonuses(d0);
    if (b.comfortScore >= 80 && !titlesAt.some((x) => x.threshold === 80)) {
      titlesAt.push({ threshold: 80, score: b.comfortScore, title: b.comfortTitle, bonus: b.comfortTitleMoodBonus });
    }
    if (b.comfortScore >= 180 && !titlesAt.some((x) => x.threshold === 180)) {
      titlesAt.push({ threshold: 180, score: b.comfortScore, title: b.comfortTitle, bonus: b.comfortTitleMoodBonus });
    }
    if (b.comfortScore >= 320 && !titlesAt.some((x) => x.threshold === 320)) {
      titlesAt.push({ threshold: 320, score: b.comfortScore, title: b.comfortTitle, bonus: b.comfortTitleMoodBonus });
    }
  }
  assert.equal(titlesAt.length, 3);
  assert.notEqual(titlesAt[0].title, baseTitle);
  assert.notEqual(titlesAt[1].title, titlesAt[0].title);
  assert.notEqual(titlesAt[2].title, titlesAt[1].title);
  assert.ok(titlesAt[0].bonus <= titlesAt[1].bonus && titlesAt[1].bonus <= titlesAt[2].bonus);
});

test('phase3: 文艺线 32 岗位（JOBS=135，含成都 2 项艺术岗共 34）、18 证书与工作台/装备扩展', () => {
  assert.equal(JOBS.length, 135);
  const artsJobs = JOBS.filter((j) => j.domain === 'arts');
  assert.equal(artsJobs.filter((j) => j.id.startsWith('arts_')).length, 32);
  assert.equal(artsJobs.length, 34);

  assert.equal(CERTS.length, 18);
  assert.ok(CERTS.some((c) => c.name === '音乐执业证'));
  assert.ok(CERTS.some((c) => c.name === '美术执业证'));
  assert.equal(WORKBENCH_RECIPES.length, 56);
  assert.ok(Object.keys(EQUIP_CATALOG).length >= 7);
  assert.ok(Object.keys(EQUIP_MAINTAIN).length >= 7);
});

test('phase3: 连续工作周期奖金（3/5/7 班入私房钱）与旅行温和重置不扣款', () => {
  const s = normalize(freshState(NOW), NOW);
  s.home.monthly = 0;
  s.money.ownCash = 2000;
  s.money.allowanceCash = 3000;
  s.money.cash = 5000;

  const targetJob = JOBS.find((j) => {
    const spec = jobCycleSpecOf(j);
    return spec && spec.cycleShifts >= 3 && !j.equip && (!j.days || j.days === 0);
  });
  assert.ok(targetJob);
  if (targetJob.cert && !s.job.certs.includes(targetJob.cert)) {
    s.job.certs.push(targetJob.cert);
  }
  const spec = jobCycleSpecOf(targetJob);
  assert.ok(spec);

  const ownBeforeCycle = s.money.ownCash;
  const totalBonuses = [];
  let lastAdvanceAt = NOW;
  for (let i = 0; i < spec.cycleShifts; i++) {
    const shiftStart = new Date(NOW.getTime() + i * 86_400_000);
    s.vitals.energy = 100;
    s.vitals.food = 100;
    s.vitals.clean = 100;
    s.vitals.fun = 100;
    s.vitals.social = 100;
    const wRes = applyWork(s, targetJob.id, shiftStart, 'home');
    assert.equal(wRes.ok, true, wRes.reason);
    const shiftEnd = new Date(shiftStart.getTime() + (targetJob.minutes + 10) * 60_000);
    const advRes = advance(s, shiftEnd, { phase: 'home', inTrip: false });
    if (advRes.cycleBonuses?.length) totalBonuses.push(...advRes.cycleBonuses);
    lastAdvanceAt = shiftEnd;
  }
  assert.ok(totalBonuses.length >= 1);
  assert.ok(s.money.ownCash > ownBeforeCycle);

  // 验证旅行中断周期不会扣钱
  const ownBeforeTrip = s.money.ownCash;
  const allowBeforeTrip = s.money.allowanceCash;
  advance(s, new Date(lastAdvanceAt.getTime() + 3 * 3600_000), {
    phase: 'traveling',
    inTrip: true,
  });
  assert.equal(s.money.ownCash, ownBeforeTrip);
  assert.equal(s.money.allowanceCash, allowBeforeTrip);
});

test('phase3: 音乐/美术执业证可正常考取', () => {
  const s = normalize(freshState(NOW), NOW);
  s.home.monthly = 0;
  s.knowledge = 30;
  s.vitals.energy = 100;
  s.money.ownCash = 3000;
  s.money.cash = 3000;

  const rMusic = applyCert(s, '音乐执业证', NOW, 0.05);
  assert.equal(rMusic.ok, true, rMusic.reason);
  const t2 = new Date(NOW.getTime() + 2 * 3600_000);
  advance(s, t2, { phase: 'home', inTrip: false });
  s.vitals.energy = 100;
  const rArt = applyCert(s, '美术执业证', t2, 0.05);
  assert.equal(rArt.ok, true, rArt.reason);
});
