import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import {
  ACTS,
  CRITICAL,
  EXHAUST_ROLL_COOLDOWN_MS,
  SLEEP_DEPRIVED_HOURS,
  SLEEP_ENOUGH_HOURS,
  STAY_UP_SICK_PROB_ESCALATE,
  applyAct,
  advance,
  freshState,
  isHouseboundSick,
  normalize,
} from '../src/state.ts';
import { defaultMoodFacets, driftMoodFacetsFromBody } from '../src/mood-facets.ts';
import { describeShopItemEffect, applyShopVisitEffects } from '../src/fish-shop.ts';
import { LIFE_DEFAULTS } from '../src/config.ts';
import { LifeWorld } from '../src/world.ts';

const H = 3_600_000;
const at = (iso, ms) => new Date(Date.parse(iso) + ms);

function mkLowEnergyState(now) {
  const s = freshState(now);
  s.vitals = { food: 95, energy: 12, clean: 85, fun: 60, social: 60 };
  return s;
}

function mkDeprCondition(now, hours = SLEEP_DEPRIVED_HOURS) {
  return {
    id: 'sleep_deprived',
    since: now.toISOString(),
    until: new Date(now.getTime() + hours * H).toISOString(),
    text: '昨夜没睡踏实，昏昏沉沉的；早些补个 6 小时整觉就能缓过来。',
  };
}

test('判据1：熬夜窗 20% / 白天 10% 概率分流（固定 RNG），健康返回 null', () => {
  // 02:00 熬夜窗：0.10 < 0.20 -> 闭门病倒
  {
    const t0 = new Date('2026-12-14T02:00:00+08:00');
    const s = mkLowEnergyState(t0);
    const t1 = new Date(t0.getTime() + 5 * 60_000);
    advance(s, t1, { rnd: () => 0.10 });
    assert.equal(s.conditions.some((c) => c.id === 'exhausted'), true, '熬夜窗 0.10 应病倒');
    assert.notEqual(isHouseboundSick(s, t1), null, 'exhausted 必须闭门');
  }
  // 02:00 熬夜窗：0.50 >= 0.20 -> 14h sleep_deprived，非闭门
  {
    const t0 = new Date('2026-12-14T02:00:00+08:00');
    const s = mkLowEnergyState(t0);
    const t1 = new Date(t0.getTime() + 5 * 60_000);
    advance(s, t1, { rnd: () => 0.50 });
    const dep = s.conditions.find((c) => c.id === 'sleep_deprived');
    assert.ok(dep, '熬夜窗 0.50 应挂 sleep_deprived');
    assert.equal(Math.round((Date.parse(dep.until) - t1.getTime()) / H), SLEEP_DEPRIVED_HOURS);
    assert.equal(isHouseboundSick(s, t1), null, '健康/轻量态必须返回 null（勘误）');
  }
  // 14:00 白天：0.15 >= 0.10 -> sleep_deprived
  {
    const t0 = new Date('2026-12-14T14:00:00+08:00');
    const s = mkLowEnergyState(t0);
    const t1 = new Date(t0.getTime() + 5 * 60_000);
    advance(s, t1, { rnd: () => 0.15 });
    assert.equal(s.conditions.some((c) => c.id === 'sleep_deprived'), true, '白天 0.15 应挂 sleep_deprived');
    assert.equal(isHouseboundSick(s, t1), null);
  }
  // 14:00 白天：0.05 < 0.10 -> exhausted
  {
    const t0 = new Date('2026-12-14T14:00:00+08:00');
    const s = mkLowEnergyState(t0);
    const t1 = new Date(t0.getTime() + 5 * 60_000);
    advance(s, t1, { rnd: () => 0.05 });
    assert.equal(s.conditions.some((c) => c.id === 'exhausted'), true, '白天 0.05 应病倒');
    assert.notEqual(isHouseboundSick(s, t1), null);
  }
});

test('判据2：4h 持久化冷却 + 睡眠期禁掷 + 连熬升级 50%', () => {
  const t0 = new Date('2026-12-14T14:00:00+08:00');
  const rollAt = new Date(t0.getTime() + 5 * 60_000);
  // 首掷挂 sleep_deprived
  const s = mkLowEnergyState(t0);
  advance(s, rollAt, { rnd: () => 0.50 });
  assert.equal(s.conditions.some((c) => c.id === 'sleep_deprived'), true);
  assert.equal(EXHAUST_ROLL_COOLDOWN_MS, 4 * H);

  // save + load 重启读档，冷却时间戳必须保留
  const loaded = normalize(JSON.parse(JSON.stringify(s)), rollAt);
  assert.equal(loaded.lastExhaustRollAt, s.lastExhaustRollAt, 'lastExhaustRollAt 必须持久化');
  assert.equal(Number.isFinite(Date.parse(loaded.lastExhaustRollAt)), true);

  // 1 小时内每分钟推进 60 次，即便注入 0.01 也绝不提前升级病倒
  let cur = rollAt;
  for (let i = 0; i < 60; i++) {
    cur = new Date(cur.getTime() + 60_000);
    advance(loaded, cur, { rnd: () => 0.01 });
  }
  assert.equal(loaded.conditions.some((c) => c.id === 'exhausted'), false, '冷却期内严禁重复掷骰');
  assert.equal(loaded.conditions.some((c) => c.id === 'sleep_deprived'), true);

  // 睡眠期即使已过 4h 且 energy <= CRITICAL、注入 0.01，也禁止掷骰
  const sleepNow = new Date('2026-12-14T20:00:00+08:00');
  const sleeping = mkLowEnergyState(at(sleepNow.toISOString(), -30 * 60_000));
  sleeping.asleepFrom = at(sleepNow.toISOString(), -H).toISOString();
  sleeping.asleepUntil = at(sleepNow.toISOString(), 8 * H).toISOString();
  sleeping.lastExhaustRollAt = at(sleepNow.toISOString(), -10 * H).toISOString(); // 早已过冷却
  advance(sleeping, sleepNow, { rnd: () => 0.01 });
  assert.equal(sleeping.conditions.some((c) => c.id === 'exhausted'), false, '睡眠期间严禁掷骰');
  assert.equal(sleeping.conditions.some((c) => c.id === 'sleep_deprived'), false, '睡眠期间严禁新增轻量态');

  // 醒着满 4h 冷却后仍低精力，rnd=0.40 < 0.50 -> 升级 exhausted 并移除 sleep_deprived
  const esc = mkLowEnergyState(t0);
  esc.conditions.push(mkDeprCondition(t0));
  esc.lastExhaustRollAt = at(rollAt.toISOString(), -5 * H).toISOString();
  const escNow = new Date(rollAt.getTime() + 5 * H);
  advance(esc, escNow, { rnd: () => 0.40 });
  assert.equal(esc.conditions.some((c) => c.id === 'exhausted'), true, '连熬升级应病倒');
  assert.equal(esc.conditions.some((c) => c.id === 'sleep_deprived'), false, '升级后应移除 sleep_deprived');
  assert.equal(STAY_UP_SICK_PROB_ESCALATE, 0.50);
});

test('判据3：逐分钟推进睡满整觉自愈（防 sleepHours 陷阱）+ 主动 wake 两种时长', () => {
  const t0 = new Date('2026-12-14T22:00:00+08:00');
  // 8h 睡眠，每分钟推进一次；每拍增量远小于 6h，只有 woke.hours 能判自愈
  const s = mkLowEnergyState(t0);
  s.vitals.food = 100;
  s.conditions.push(mkDeprCondition(t0));
  assert.equal(applyAct(s, 'sleep', t0).ok, true);
  let cur = t0;
  let r = null;
  for (let i = 0; i < 9 * 60; i++) {
    cur = new Date(cur.getTime() + 60_000);
    r = advance(s, cur, { rnd: () => 0.01 });
    if (r.woke) break;
  }
  assert.ok(r && r.woke, '应自然醒来');
  assert.ok(r.woke.hours >= SLEEP_ENOUGH_HOURS, `整觉应 >=6h，实际 ${r.woke?.hours}`);
  assert.equal(r.woke.reason, 'enough');
  assert.equal(s.conditions.some((c) => c.id === 'sleep_deprived'), false, '自然醒整觉 >=6h 必须自愈');

  // 主动醒：睡 6.1h -> 自愈
  const sEnough = mkLowEnergyState(t0);
  sEnough.conditions.push(mkDeprCondition(t0));
  assert.equal(applyAct(sEnough, 'sleep', t0).ok, true);
  applyAct(sEnough, 'wake', at(t0.toISOString(), 6.1 * H));
  assert.equal(sEnough.conditions.some((c) => c.id === 'sleep_deprived'), false, '主动醒满 6h 应自愈');
  assert.ok(sEnough.tellable.some((m) => m.text.includes('睡够了一觉，熬夜的昏沉缓过来了')));

  // 主动醒：睡 3h -> 仍保留
  const sShort = mkLowEnergyState(t0);
  sShort.conditions.push(mkDeprCondition(t0));
  assert.equal(applyAct(sShort, 'sleep', t0).ok, true);
  applyAct(sShort, 'wake', at(t0.toISOString(), 3 * H));
  assert.equal(sShort.conditions.some((c) => c.id === 'sleep_deprived'), true, '只睡 3h 不应自愈');
});

test('判据4：0.85 收益倍率、心情专注降/疲惫升、通知不含闭门话术', async () => {
  const t0 = new Date('2026-12-14T10:00:00+08:00');
  const mkActState = (withDepr) => {
    const s = freshState(t0);
    s.vitals = { food: 80, energy: 80, clean: 80, fun: 20, social: 20 };
    if (withDepr) s.conditions.push(mkDeprCondition(t0));
    s.activity = {
      kind: 'act', id: 'tea', label: '喝下午茶',
      from: t0.toISOString(), until: at(t0.toISOString(), 45 * 60_000).toISOString(),
      minutes: 45, perMin: ACTS.tea.perMin,
    };
    return s;
  };
  const plain = mkActState(false);
  const depr = mkActState(true);
  advance(plain, at(t0.toISOString(), 45 * 60_000), { rnd: () => 0.99 });
  advance(depr, at(t0.toISOString(), 45 * 60_000), { rnd: () => 0.99 });
  const plainGain = plain.vitals.fun - 20;
  const deprGain = depr.vitals.fun - 20;
  assert.ok(plainGain > 0);
  assert.ok(Math.abs(deprGain / plainGain - 0.85) < 0.02, `收益应乘 0.85，实际 ${deprGain / plainGain}`);

  const base = defaultMoodFacets();
  const ctx = { vitals: { food: 80, energy: 20, clean: 80, fun: 60, social: 60 }, conditionsCount: 1, sleepHours: 0 };
  const withD = driftMoodFacetsFromBody(base, 1, { ...ctx, hasSleepDeprived: true });
  const without = driftMoodFacetsFromBody(base, 1, ctx);
  assert.ok(withD.focus < without.focus, 'sleep_deprived 应降专注');
  assert.ok(withD.fatigue > without.fatigue, 'sleep_deprived 应升疲惫');

  const dir = mkdtempSync(join(tmpdir(), 'life-sleep-deprived-'));
  try {
    const world = new LifeWorld({ cfg: { ...LIFE_DEFAULTS(), enabled: true }, dataDir: dir, botName: '大肥鱼' });
    const cond = mkDeprCondition(t0);
    await world.settleAdvanceEffects({
      hours: 0, crossed: [], critical: [], bottomed: [], recovered: [], caught: [cond],
      rentMissed: false, rent: 0, woke: null, sleptHours: 0, completed: [],
    }, t0);
    const text = (world.state.pendingNotices ?? []).filter((n) => n.type === 'life.sick').map((n) => n.text).join('\n');
    assert.ok(text.includes('昏沉') || text.includes('sleep_deprived'), '应推送 sleep_deprived 温和提示');
    assert.doesNotMatch(text, /闭门静养|不能出门|看病/, '轻量态通知严禁闭门话术');
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('判据5：农副铺文案清晰化，买 3 份入篮 6 份且社交只加一次 +4', () => {
  const txt = describeShopItemEffect({ itemName: '鲜羊奶', itemKind: 'produce', quality: 'fine' });
  assert.equal(txt, '每份入储物篮×2（自用原料）· 逛店搭话 社交+4');
  assert.ok(describeShopItemEffect({ itemName: '木雕', itemKind: 'craft', quality: 'fine' }).includes('· 逛店搭话 社交+4'));
  assert.ok(describeShopItemEffect({ itemName: '果茶', itemKind: 'drink', quality: 'fine' }).includes('· 逛店搭话 社交+4'));

  const t0 = new Date('2026-12-14T12:00:00Z');
  const s = freshState(t0);
  s.vitals.social = 30;
  const beforePantry = s.pantry.reduce((n, x) => n + x.qty, 0);
  const res = applyShopVisitEffects(s, {
    shopId: 'shp_agro', shopName: '鲜羊奶铺', shopType: 'agro_shop',
    itemName: '鲜羊奶', itemKind: 'produce', quality: 'fine', qty: 3,
    totalWhale: 30, makerName: '阿青',
  }, t0);
  const afterPantry = s.pantry.reduce((n, x) => n + x.qty, 0);
  assert.equal(afterPantry - beforePantry, 6, '买 3 份原料应入篮 6 份');
  assert.equal(s.vitals.social - 30, 4, '社交只加一次 +4，绝不按份数叠乘');
  assert.ok(res.summaryParts.some((x) => x.includes('逛店跟店主搭了几句话（社交+4）')));
});
