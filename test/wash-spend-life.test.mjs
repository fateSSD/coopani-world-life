/**
 * 酒店洗浴读条：journey 的 life-spend 票据 act:'wash' 由 applySpend 放行。
 * 覆盖调查报告 §5 的 Life 侧 1-4：
 * 1. staying（含瞬态 atSpot）→ applied，30 分钟「酒店浴室」读条，不瞬时加值；
 *    推进后 clean+55 / energy+6、写 remember、触发 moodFacets.wash；
 * 2. busy / asleep → rejected + spendRejectedReasons，activity / 五维不动；
 * 3. amount!==0 / 未知 act → rejected；
 * 4. ENV_PROMPT.md <=3010 字符、tools() 预算不变（token-budget.test.mjs 已守门，这里复核字符数）。
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { LIFE_DEFAULTS } from '../src/config.ts';
import { actMoodFacetDelta } from '../src/mood-facets.ts';
import { advance, applyAct, applySpend, freshState } from '../src/state.ts';
import { LifeWorld } from '../src/world.ts';

const L = (y, mo, d, h, mi = 0) => new Date(y, mo - 1, d, h, mi, 0, 0);

function neutral(now) {
  const s = freshState(now);
  s.vitals = { food: 60, energy: 40, clean: 20, fun: 60, social: 60 };
  s.street = '';
  s.conditions = [];
  s.moodlets = [];
  return s;
}

test('§5-1 wash 票据（staying + 瞬态 atSpot）→ applied，30 分钟酒店浴室读条，推进后联动五维/记忆/情绪', () => {
  const now = L(2026, 12, 20, 21);
  const s = neutral(now);
  const facetsBefore = { ...s.moodFacets };
  const tellableBefore = s.tellable.length;
  const r = applySpend(
    s,
    [{ id: 'sp-wash-1', amount: 0, note: '酒店冲热水澡', act: 'wash' }],
    now,
    { journey: { phase: 'staying', cityName: '九寨沟', hotelTier: 'budget', atSpot: { name: '漳扎镇', until: '22:00' } } },
  );
  assert.equal(r.changed, true);
  assert.equal(r.settled.length, 1);
  assert.equal(r.settled[0].id, 'sp-wash-1');
  assert.equal(r.settled[0].status, 'applied');
  assert.equal(s.activity?.id, 'wash');
  assert.equal(s.activity?.label, '洗澡');
  assert.equal(Date.parse(s.activity.until), now.getTime() + 30 * 60_000);
  assert.equal(s.activity?.scene, '酒店浴室');
  // 不瞬时加值、不扣钱
  assert.equal(s.vitals.clean, 20, '启动当刻 clean 不应瞬时补满');
  assert.equal(s.vitals.energy, 40, '启动当刻 energy 不应瞬时变化');
  assert.equal(s.money.ownCash, 3000, 'amount=0 票据不扣钱');
  assert.equal(s.spendApplied.includes('sp-wash-1'), true);
  assert.equal(s.tellable.length, tellableBefore, '启动当刻不写记忆');

  // 推进 30 分钟：clean +55 / energy +6，写 remember 与 moodFacets.wash
  const end = new Date(now.getTime() + 30 * 60_000);
  const res = advance(s, end);
  assert.ok(res.hours >= 0.5, `应推进 30 分钟，实际 ${res.hours}`);
  assert.equal(s.activity, null, '到点后活动应结算清空');
  assert.ok(Math.abs(s.vitals.clean - 75) < 1.5, `clean 应约 75（20+55），实际 ${s.vitals.clean}`);
  assert.ok(s.vitals.energy > 40, `energy 应回升（约 +6），实际 ${s.vitals.energy}`);
  assert.ok(s.tellable.length > tellableBefore, '完成后应写 remember');
  assert.match(s.tellable[s.tellable.length - 1].text, /洗澡/, '记忆内容应提到洗澡');
  const washDelta = actMoodFacetDelta('wash');
  assert.ok(Math.abs((s.moodFacets.cozy ?? 0) - (facetsBefore.cozy ?? 0) - (washDelta.cozy ?? 0)) < 1.5,
    `moodFacets.cozy 应增加约 ${washDelta.cozy}，实际 ${s.moodFacets.cozy}`);
  assert.ok((s.moodFacets.gloom ?? 0) <= (facetsBefore.gloom ?? 0), 'moodFacets.gloom 应不升');
});

test('§5-1 同 id 重复投递幂等：不重启、不叠加', () => {
  const now = L(2026, 12, 20, 21);
  const s = neutral(now);
  const opts = { journey: { phase: 'staying', cityName: '九寨沟', hotelTier: 'budget' } };
  const ticket = [{ id: 'sp-wash-dup', amount: 0, note: '酒店冲热水澡', act: 'wash' }];
  applySpend(s, ticket, now, opts);
  const from = s.activity.from;
  const until = s.activity.until;
  const dup = applySpend(s, ticket, new Date(now.getTime() + 10 * 60_000), opts);
  assert.equal(dup.settled[0].status, 'applied');
  assert.equal(dup.changed, false);
  assert.equal(s.activity.from, from);
  assert.equal(s.activity.until, until);
});

test('§5-2 wash 票据在 busy / asleep 时 → rejected 且写 spendRejectedReasons，activity 与五维不变', () => {
  const now = L(2026, 12, 20, 21);
  const ticket = [{ id: 'sp-wash-busy', amount: 0, note: '酒店冲热水澡', act: 'wash' }];
  const opts = { journey: { phase: 'staying', cityName: '九寨沟', hotelTier: 'budget' } };

  // 正在读条
  const sBusy = neutral(now);
  assert.equal(applyAct(sBusy, 'eat', now, { phase: 'staying' }).ok, true);
  const actRef = sBusy.activity;
  const vitalsSnap = { ...sBusy.vitals };
  const r1 = applySpend(sBusy, ticket, new Date(now.getTime() + 5 * 60_000), opts);
  assert.equal(r1.settled[0].status, 'rejected');
  assert.equal(r1.changed, true);
  assert.equal(typeof sBusy.spendRejectedReasons?.['sp-wash-busy'], 'string');
  assert.equal(sBusy.activity, actRef, '不打断当前活动');
  assert.deepEqual(sBusy.vitals, vitalsSnap, '五维不变');

  // 睡着
  const sSleep = neutral(now);
  sSleep.asleepFrom = now.toISOString();
  sSleep.asleepUntil = new Date(now.getTime() + 8 * 3_600_000).toISOString();
  const vitalsSleep = { ...sSleep.vitals };
  const r2 = applySpend(sSleep, [{ id: 'sp-wash-asleep', amount: 0, note: '酒店冲热水澡', act: 'wash' }], now, opts);
  assert.equal(r2.settled[0].status, 'rejected');
  assert.equal(typeof sSleep.spendRejectedReasons?.['sp-wash-asleep'], 'string');
  assert.equal(sSleep.activity, null);
  assert.deepEqual(sSleep.vitals, vitalsSleep);
});

test('§5-2 wash 被拒票落终态后忙完同 id 再投仍 rejected，不启动', () => {
  const now = L(2026, 12, 20, 21);
  const s = neutral(now);
  assert.equal(applyAct(s, 'eat', now, { phase: 'staying' }).ok, true);
  const ticket = [{ id: 'sp-wash-late', amount: 0, note: '酒店冲热水澡', act: 'wash' }];
  const opts = { journey: { phase: 'staying', cityName: '九寨沟', hotelTier: 'budget' } };
  const first = applySpend(s, ticket, new Date(now.getTime() + 5 * 60_000), opts);
  assert.equal(first.settled[0].status, 'rejected');
  const reason = first.settled[0].reason;
  advance(s, new Date(now.getTime() + 45 * 60_000));
  assert.equal(s.activity, null);
  const vitalsAfter = { ...s.vitals };
  const second = applySpend(s, ticket, new Date(now.getTime() + 45 * 60_000), opts);
  assert.equal(second.settled[0].status, 'rejected');
  assert.equal(second.settled[0].reason, reason);
  assert.equal(second.changed, false);
  assert.equal(s.activity, null);
  assert.deepEqual(s.vitals, vitalsAfter);
});

test('§5-3 wash 金额非 0 或未知 act → rejected', () => {
  const now = L(2026, 12, 20, 21);
  const opts = { journey: { phase: 'staying', cityName: '九寨沟', hotelTier: 'budget' } };
  const s1 = neutral(now);
  const r1 = applySpend(s1, [{ id: 'sp-wash-amount', amount: 10, note: '酒店冲热水澡', act: 'wash' }], now, opts);
  assert.equal(r1.settled[0].status, 'rejected');
  assert.equal(s1.activity, null);

  const s2 = neutral(now);
  const r2 = applySpend(s2, [{ id: 'sp-act-unknown', amount: 0, note: '乱写动作', act: 'swim' }], now, opts);
  assert.equal(r2.settled[0].status, 'rejected');
  assert.equal(s2.activity, null);
});

test('§5-3 traveling bus 场景 wash 仍按在途规则拒绝（清 atSpot/onWay 不改 phase）', () => {
  const now = L(2026, 12, 20, 21);
  const s = neutral(now);
  const r = applySpend(s, [{ id: 'sp-wash-travel', amount: 0, note: '酒店冲热水澡', act: 'wash' }], now,
    { journey: { phase: 'traveling', modeId: 'bus', toName: '西安', cityName: '兰州', atSpot: { name: '服务区', until: '22:00' } } });
  assert.equal(r.settled[0].status, 'rejected');
  assert.equal(s.activity, null);
});

test('§5-4 ENV_PROMPT.md 字符数守门 + tools() 预算未增加', async () => {
  const envMd = readFileSync(new URL('../ENV_PROMPT.md', import.meta.url), 'utf8');
  assert.ok(envMd.length <= 3010, `ENV_PROMPT.md 应 <=3010 字符，实际 ${envMd.length}`);
  assert.equal(envMd.replace(/\r/g, '').length, 2968, '本次改动应保持 ENV_PROMPT.md 为 d7599ada LF 基线 2968 字符（零字节改动）');

  const dir = mkdtempSync(join(tmpdir(), 'life-wash-budget-'));
  try {
    const w = new LifeWorld({ cfg: { ...LIFE_DEFAULTS(), enabled: true }, dataDir: dir, botName: '大肥鱼' });
    const tools = w.tools();
    assert.equal(tools.length, 20, `默认工具数应为 20（二期默认开启，<=20），实际 ${tools.length}`);
    const coreW = new LifeWorld({ cfg: { ...LIFE_DEFAULTS(), enabled: true, dlcCompanionEnabled: false }, dataDir: dir, botName: '大肥鱼' });
    assert.equal(coreW.tools().length, 15, '显式关闭二期时核心工具仍为 15');
    await coreW.stop();
    await w.stop();
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
