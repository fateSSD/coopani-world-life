/**
 * 单 27 Life 侧：洗澡改为放松动作，读条期间缓慢回精力。
 *
 * 覆盖：
 * 1. ACTS.wash 数值：30 分钟 / 免费 / clean+55 / energy+6，perMin.energy≈+0.2；
 * 2. neutral 状态（phase home、strictHome、无病/宿醉/熬夜、街道无衰减修正）
 *    energy=40、clean=20 开洗：10/20/30 分钟 energy≈42/44/46 单调上升，
 *    clean 同步上升，全程不下降；
 * 3. energy=98 起洗 30 分钟后 clamp ≤100；
 * 4. 10 分钟 cancel 时按已读分钟保留 energy≈+2，不倒扣；
 * 5. 场景不回归：staying 酒店浴室 ok；onWay / atSpot 仍拦；
 *    游轮 / 内河游轮 / 观光专列在途仍可 wash，普通列车在途仍拦。
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { ACTS, advance, applyAct, freshState } from '../src/state.ts';

const L = (y, mo, d, h, mi = 0) => new Date(y, mo - 1, d, h, mi, 0, 0);
const HOME = { phase: 'home', strictHome: true };

function neutral(now, energy = 40, clean = 20) {
  const s = freshState(now);
  s.vitals = { food: 60, energy, clean, fun: 60, social: 60 };
  s.street = '';
  s.conditions = [];
  s.moodlets = [];
  s.activity = null;
  return s;
}

test('单27：ACTS.wash 为 30 分钟免费、clean+55、energy+6，perMin.energy≈+0.2', () => {
  const w = ACTS.wash;
  assert.equal(w.minutes, 30);
  assert.equal(w.cost, 0);
  assert.equal(w.gain.clean, 55);
  assert.equal(w.gain.energy, 6);
  assert.ok(
    Math.abs((w.perMin?.energy ?? 0) - 0.2) < 1e-3,
    `wash perMin.energy 应≈+0.2，实际 ${w.perMin?.energy}`,
  );
});

test('单27：neutral 洗完 10/20/30 分钟 energy≈42/44/46、clean 同步上升且全程不下降', () => {
  const t0 = L(2026, 12, 15, 10, 0);
  const s = neutral(t0, 40, 20);
  const started = applyAct(s, 'wash', t0, HOME);
  assert.equal(started.ok, true, `wash 应能启动：${started.reason}`);
  assert.equal(s.activity?.id, 'wash');

  let prevEnergy = s.vitals.energy;
  let prevClean = s.vitals.clean;
  const expected = [
    { mins: 10, energy: 42, clean: 20 + (55 / 30) * 10 },
    { mins: 20, energy: 44, clean: 20 + (55 / 30) * 20 },
    { mins: 30, energy: 46, clean: 20 + (55 / 30) * 30 },
  ];
  for (const p of expected) {
    advance(s, new Date(t0.getTime() + p.mins * 60_000));
    assert.ok(
      Math.abs(s.vitals.energy - p.energy) < 0.1,
      `第 ${p.mins} 分钟 energy 应≈${p.energy}，实际 ${s.vitals.energy}`,
    );
    assert.ok(
      Math.abs(s.vitals.clean - p.clean) < 0.1,
      `第 ${p.mins} 分钟 clean 应≈${p.clean.toFixed(2)}，实际 ${s.vitals.clean}`,
    );
    assert.ok(s.vitals.energy >= prevEnergy, `energy 不得下降：${prevEnergy} → ${s.vitals.energy}`);
    assert.ok(s.vitals.clean >= prevClean, `clean 不得下降：${prevClean} → ${s.vitals.clean}`);
    prevEnergy = s.vitals.energy;
    prevClean = s.vitals.clean;
  }
  assert.equal(s.activity ?? null, null, '30 分钟到点应结束活动');
});

test('单27：energy=98 起洗 30 分钟后 clamp 不超过 100', () => {
  const t0 = L(2026, 12, 15, 16, 0);
  const s = neutral(t0, 98, 20);
  const started = applyAct(s, 'wash', t0, HOME);
  assert.equal(started.ok, true, `wash 应能启动：${started.reason}`);
  advance(s, new Date(t0.getTime() + 30 * 60_000));
  assert.ok(s.vitals.energy <= 100, `energy 不得超过 100，实际 ${s.vitals.energy}`);
  assert.ok(Math.abs(s.vitals.energy - 100) < 0.1, `应被 clamp 到约 100，实际 ${s.vitals.energy}`);
  assert.ok(s.vitals.clean > 20, 'clean 仍应上升');
});

test('单27：读条 10 分钟 cancel，energy 按已读分钟保留约 +2，不倒扣', () => {
  const t0 = L(2026, 12, 15, 14, 0);
  const s = neutral(t0, 40, 20);
  const started = applyAct(s, 'wash', t0, HOME);
  assert.equal(started.ok, true, `wash 应能启动：${started.reason}`);
  const cancelled = applyAct(s, 'cancel', new Date(t0.getTime() + 10 * 60_000), HOME);
  assert.equal(cancelled.ok, true, `cancel 应成功：${cancelled.reason}`);
  assert.equal(s.activity ?? null, null);
  assert.ok(
    Math.abs(s.vitals.energy - 42) < 0.1,
    `10 分钟 cancel 后 energy 应≈42（+2，不倒扣），实际 ${s.vitals.energy}`,
  );
  assert.ok(s.vitals.energy > 40, `energy 不得倒扣到初值以下，实际 ${s.vitals.energy}`);
  assert.ok(Math.abs(s.vitals.clean - (20 + (55 / 30) * 10)) < 0.1, `clean 应按已读分钟保留，实际 ${s.vitals.clean}`);
});

test('单27：场景不回归——staying 酒店浴室 ok；onWay/atSpot 仍拦；游轮/内河/观光专列在途仍可 wash', () => {
  const now = L(2026, 12, 15, 9, 10);

  const hotel = neutral(now);
  const okHotel = applyAct(hotel, 'wash', now, { phase: 'staying' });
  assert.equal(okHotel.ok, true, `住店洗澡应放行：${okHotel.reason}`);
  assert.equal(hotel.activity?.scene, '酒店浴室');

  const onWayState = neutral(now);
  const blockedOnWay = applyAct(onWayState, 'wash', now, {
    phase: 'staying',
    onWay: { what: '坐公交去宽窄巷子', arriveAt: '09:30', leftMin: 20 },
  });
  assert.equal(blockedOnWay.ok, false, '通勤车上不应能洗澡');
  assert.match(String(blockedOnWay.reason ?? ''), /坐公交/, '拦截原因应说明在坐车');

  const atSpotState = neutral(now);
  const blockedAtSpot = applyAct(atSpotState, 'wash', now, {
    phase: 'staying',
    atSpot: { name: '宽窄巷子', until: '17:00' },
  });
  assert.equal(blockedAtSpot.ok, false, '景区里不应能洗澡');
  assert.match(String(blockedAtSpot.reason ?? ''), /宽窄巷子/, '拦截原因应说明在景区');

  const cruise = neutral(now);
  const okCruise = applyAct(cruise, 'wash', now, {
    phase: 'traveling', modeId: 'ship', seatId: 'inside-cabin', seat: '游轮内舱房', toName: '上海',
  });
  assert.equal(okCruise.ok, true, `游轮在途应可 wash：${okCruise.reason}`);
  assert.equal(cruise.activity?.scene, '游轮客舱浴室');

  const river = neutral(now);
  const okRiver = applyAct(river, 'wash', now, {
    phase: 'traveling', modeId: 'ship', seatId: 'river-cruise', seat: '内河峡谷游轮', toName: '宜昌',
  });
  assert.equal(okRiver.ok, true, `内河游轮在途应可 wash：${okRiver.reason}`);
  assert.equal(river.activity?.scene, '内河游轮客舱浴室');

  const scenic = neutral(now);
  const okScenic = applyAct(scenic, 'wash', now, {
    phase: 'traveling', modeId: 'train', seatId: 'scenic-train', seat: '全景观光专列', toName: '拉萨',
  });
  assert.equal(okScenic.ok, true, `观光专列在途应可 wash：${okScenic.reason}`);
  assert.equal(scenic.activity?.scene, '观光专列包厢独立洗漱间');

  const plainTrain = neutral(now);
  const blockedTrain = applyAct(plainTrain, 'wash', now, {
    phase: 'traveling', modeId: 'train', seatId: 'second-class', seat: '硬座车厢', toName: '西安',
  });
  assert.equal(blockedTrain.ok, false, '普通列车在途仍不应能洗澡');
});
