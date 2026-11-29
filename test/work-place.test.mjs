/**
 * 工种「在哪儿能干」这三档，以及被拒时说的话（2026-11-29 读者来信）
 *
 * ## 来信
 *
 * 「回到常驻城市后 `life_work` 一直提示『你现在不在常驻家里』，但 `life_status` 显示
 * 位置：在家（兰州），`journey_now` 也说在家休息。两个模块对『在不在家』判断打架。」
 *
 * ## 查下来
 *
 * **状态没有打架，是那句文案说反了。** `place` 有三档：
 * `home`（本地）/ `destination`（外地短活）/ `anywhere`（随地可接）。
 * 在家想接一份「外地短活」时，`jobGate` 落到了那条兜底文案上，说成「你现在不在常驻家里」——
 * 而人明明在家。读者照着这句话去清 `lodging`、改城市 id、全文检索，全白费。
 *
 * 另外「发传单」在 0.11.0 重建职业表时被从 `home` 改成了 `destination`，
 * 而它是最典型的本地零工 —— 这一条也一并改回来了。
 *
 * ## 这里守什么
 *
 * 1. 发传单在家能接（回归）；
 * 2. 在家接「外地短活」，理由必须指向「这份活在外地」，不许说成「她不在家」；
 * 3. 在外地接「本地活」，理由指向「这份活在家那头」；
 * 4. 在家能接的活占多数 —— 这一条防止将来又有人把一批活顺手改成 destination。
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';

const { freshState, applyWork, jobGate } = await import('../src/state.ts');
const { JOBS, jobAllowedAt } = await import('../src/jobs.ts');

const NOW = new Date('2026-11-29T08:30:00+08:00');
const fresh = () => {
  const s = freshState(NOW);
  s.money.cash = 3000;
  return s;
};
const jobNamed = (name) => {
  const j = JOBS.find((x) => x.name === name);
  assert.ok(j, `职业表里没有「${name}」`);
  return j;
};

test('发传单是本地零工 —— 在家就该接得到', () => {
  const def = jobNamed('发传单');
  assert.equal(def.place, 'home', `发传单被定成了 ${def.place}，它是本地零工`);
  assert.equal(jobGate(fresh(), def, 'home', '兰州'), null, '在家被拦下了');

  const r = applyWork(fresh(), '发传单', NOW, 'home', undefined, '兰州');
  assert.equal(r.ok, true, `在家接不到发传单：${r.reason}`);
});

test('在家接「外地短活」：理由说「这份活在外地」，不许说成「她不在家」', () => {
  const def = jobNamed('端盘子');
  assert.equal(def.place, 'destination', '端盘子这条用例的前提变了，检查一下职业表');

  const why = jobGate(fresh(), def, 'home', '兰州');
  assert.ok(why, '外地短活在家应该被拒');
  /*
   * 这一条是本次的要害：读者收到的正是「你现在不在常驻家里（兰州外或旅途中）」，
   * 而他当时人在兰州家里。凡是这种「状态判断被套上错误理由」的写法，
   * 都会让用户去排查一个不存在的状态问题。
   */
  assert.doesNotMatch(why, /不在常驻家里|不在兰州家里|不在家/, `把「活在外地」说成「她不在家」：${why}`);
  assert.match(why, /外地|别的城/, `没说清这份活在外地：${why}`);
});

test('在外地接「本地活」：理由指向「这份活在家那头」', () => {
  const def = jobNamed('看店');
  assert.equal(def.place, 'home');
  const why = jobGate(fresh(), def, 'staying', '西宁');
  assert.ok(why, '在外地不该接得到本地活');
  assert.match(why, /家那头|在家/, `没说清这份活在家那头：${why}`);
});

test('在家能接的活必须占多数 —— 别把一批活顺手改成外地短活', () => {
  const allowedAtHome = JOBS.filter((j) => jobAllowedAt(j, 'home', '兰州'));
  assert.ok(
    allowedAtHome.length >= Math.floor(JOBS.length * 0.7),
    `在家只能接 ${allowedAtHome.length}/${JOBS.length} 项，太少了`,
  );
});
