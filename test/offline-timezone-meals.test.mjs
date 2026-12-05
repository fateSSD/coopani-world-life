/**
 * 2026-12-05 两件事（Mr.Q 定：时差按 A，离线自理按方案 3）：
 *
 * A. 离线补睡要按**她所在城市**的钟数夜。旧实现读本机时区 —— 她在伦敦（UTC+0）、
 *    主人在北京（UTC+8）时，北京 23:00–07:00 会被当成她的夜，于是白补一整觉。
 * B. 离线期间她醒着、到当地饭点、会饿又有钱，会自己吃一顿：扣真钱、饱腹 +30、写进记忆。
 *    **不是凭空补**，钱是从她账上扣的。
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';

const { freshState, advance } = await import('../src/state.ts');

const L = (y, m, d, h, mi = 0) => new Date(y, m - 1, d, h, mi, 0, 0);
const fresh = (from) => {
  const s = freshState(from);
  s.vitals = { food: 80, energy: 80, clean: 80, fun: 75, social: 75 };
  return s;
};

test('A：她在伦敦时，北京那八小时不是她的夜 —— 不许白补一觉', () => {
  const from = L(2026, 11, 24, 23); // 北京 23:00（伦敦 15:00）
  const to = L(2026, 11, 25, 7);    // 北京 07:00（伦敦 23:00）

  const home = fresh(from);
  advance(home, to);
  assert.equal(Math.round(home.vitals.energy), 85, '按本机钟会走「跨夜补睡」这条路');

  const london = fresh(from);
  advance(london, to, { tzOffsetMin: -480 });
  assert.ok(
    london.vitals.energy < 60,
    `她那八小时是当地下午到傍晚，不该补睡；实际精力 ${london.vitals.energy}`,
  );
});

test('A：偏移为 0 时与旧行为逐位一致（国内用户无感）', () => {
  const from = L(2026, 11, 24, 23);
  const to = L(2026, 11, 25, 7);
  const a = fresh(from);
  const b = fresh(from);
  advance(a, to);
  advance(b, to, { tzOffsetMin: 0 });
  assert.deepEqual(a.vitals, b.vitals);
});

test('B：离线跨过饭点、有钱又饿了，她自己吃 —— 钱真扣、记在 tellable', () => {
  const from = L(2026, 11, 20, 17);
  const to = L(2026, 11, 23, 9);
  const s = fresh(from);
  s.vitals = { food: 18, energy: 60, clean: 12, fun: 80, social: 80 };
  const cash0 = s.money.cash;

  const r = advance(s, to, { awayMs: to.getTime() - from.getTime() });
  const meals = r.selfMeals?.count ?? 0;
  assert.ok(meals > 0, '离线两天、饱腹很低，应该吃过饭');
  assert.equal(cash0 - s.money.cash >= 15 * meals, true, `吃了 ${meals} 顿，现金必须真扣（实际扣了 ${cash0 - s.money.cash}）`);
  assert.ok(
    s.tellable.some((t) => /吃了\s*\d+\s*顿/.test(t.text)),
    '吃过就要留一条记忆，别凭空涨',
  );
});

test('B：手上没钱就不吃 —— 不许白涨回地板', () => {
  const from = L(2026, 11, 20, 17);
  const to = L(2026, 11, 23, 9);
  const s = fresh(from);
  s.vitals = { food: 18, energy: 60, clean: 12, fun: 80, social: 80 };
  s.money.cash = 0;

  const r = advance(s, to, { awayMs: to.getTime() - from.getTime() });
  assert.equal(r.selfMeals, undefined, '没钱就不该有吃饭记录');
  assert.equal(s.vitals.food, 18, `离线前 18，没钱就该停在 18，实际 ${s.vitals.food}`);
});

test('B：离开不到四小时不算一餐', () => {
  const from = L(2026, 11, 21, 11, 30); // 11:30 关，跨过 12:00 只有三小时
  const to = L(2026, 11, 21, 14, 30);
  const s = fresh(from);
  s.vitals.food = 10;
  const r = advance(s, to, { awayMs: 3 * 3_600_000 });
  assert.equal(r.selfMeals, undefined);
});
