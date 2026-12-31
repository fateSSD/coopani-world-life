import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { LIFE_DEFAULTS } from '../src/config.ts';
import {
  JOBS, CERTS, evaluateJobEligibility, formatJobEligibilityList, partitionAndSortJobs,
} from '../src/jobs.ts';
import { normStallRecords } from '../src/farm.ts';
import { normNoticeBoard, NOTICE_BOARD_MAX, NOTICE_RETENTION_MS, pushNotice } from '../src/notice-board.ts';
import {
  advance, applyCert, applyRenewCert, freshState, fullMarketPrices, settleStallAutoBuybacks, snapshot,
} from '../src/state.ts';
import { buildDreamSlice, marketCatalogOf, resolveCitySceneRoute, streetWindowOf } from '../src/town-life.ts';
import { LifeWorld } from '../src/world.ts';

function mkDir() {
  return mkdtempSync(join(tmpdir(), 'life-p1-'));
}

test('TC-P1-01~03：四级城景路由绝不错误回落兰州（在途禁用外食、内置双城、第三城与通用兜底）', () => {
  const day = '2026-11-25';
  const morning = new Date('2026-11-25T08:00:00+08:00');

  // Tier 1: 在途禁用外食与地摊，返回交通工具场景
  const routeT1 = resolveCitySceneRoute({ phase: 'traveling', transportMode: 'ship', city: '兰州' });
  assert.equal(routeT1.tier, 1);
  assert.equal(marketCatalogOf(morning, day, { phase: 'traveling', transportMode: 'ship', city: '兰州' }).length, 0);
  const winT1 = streetWindowOf(morning, { phase: 'traveling', transportMode: 'ship', city: '兰州' });
  assert.ok(winT1 && (winT1.place.includes('客轮') || winT1.place.includes('甲板')) && !winT1.place.includes('南滨河路'));

  // Tier 2: 内置 5 主城（兰州 / 北京 / 杭州 / 成都 / 广州），均命中内置且不误回落兰州
  for (const [city, street] of [
    ['兰州', '南滨河路'],
    ['北京', '鼓楼西大街'],
    ['杭州', '河坊街'],
    ['成都', '玉林西路'],
    ['广州', '永庆坊恩宁路'],
  ]) {
    assert.equal(resolveCitySceneRoute(city).tier, 2, `${city} 应命中 Tier 2 内置城`);
    const win = streetWindowOf(morning, city);
    assert.equal(win?.street, street, `${city} 晨集街道`);
    if (city !== '兰州') {
      assert.ok(!JSON.stringify(win).includes('兰州') && !JSON.stringify(win).includes('南滨河路') && !JSON.stringify(win).includes('张掖路'), `${city} 不得回落兰州`);
    }
  }

  // Tier 3: 第三城（非内置城，如苏州）与城景原型，不回落兰州或张掖路
  const winSuzhou = streetWindowOf(morning, { phase: 'staying', city: '苏州', cityArchetype: 'watertown' });
  assert.ok(winSuzhou && winSuzhou.tier === 3);
  assert.ok(!JSON.stringify(winSuzhou).includes('兰州') && !JSON.stringify(winSuzhou).includes('张掖路'));
  const mktSuzhou = fullMarketPrices(morning, { phase: 'staying', city: '苏州', cityArchetype: 'watertown' });
  assert.ok(mktSuzhou.length >= 3);
  assert.ok(mktSuzhou.every((m) => !m.item.includes('牛肉面') && m.tag !== '张掖路'));

  // Tier 4: 未知小城通用兜底，除非显式传 legacyDefaultCity: 'lanzhou'
  const routeT4 = resolveCitySceneRoute({ phase: 'staying', city: '不知名小驿站' });
  assert.equal(routeT4.tier, 4);
  const winT4 = streetWindowOf(morning, { phase: 'staying', city: '不知名小驿站' });
  assert.ok(winT4 && !winT4.place.includes('南滨河路') && !winT4.place.includes('张掖路'));
  assert.equal(resolveCitySceneRoute({ phase: 'staying', city: '' }, { legacyDefaultCity: 'lanzhou' }).tier, 2);

  // 梦境文本同样遵循四级路由
  const dreamT3 = buildDreamSlice({
    wants: [], pledges: [], overdueCount: 0, recentTexts: [],
    phase: 'staying', journeyCity: '大理', cityArchetype: 'plateau', weatherCode: 'clear', roll: 0.9,
  });
  if (dreamT3) {
    assert.ok(!dreamT3.includes('黄河铁桥'), '第三城梦境不应回落兰州黄河铁桥');
  }
});

test('TC-P1-04~05：岗位两段稳定排序（dailyPay DESC -> netPay DESC -> jobId ASC）与不合门槛第二段隔离', () => {
  const t0 = new Date('2026-11-25T10:00:00+08:00');
  const s = freshState(t0);
  s.job.days = 0;
  s.job.certs = [];
  s.gear = [];
  s.vitals.energy = 80;

  const part = partitionAndSortJobs(s, { phase: 'home', city: '兰州' }, JOBS, t0.getTime());
  assert.ok(part.eligible.length > 0 && part.ineligible.length > 0);
  // 第一段全部无阻断理由
  assert.ok(part.eligible.every((x) => x.blockReasons.length === 0));
  // 第一段严格遵守 dailyPay DESC -> netPay DESC -> jobId ASC
  for (let i = 1; i < part.eligible.length; i++) {
    const prev = part.eligible[i - 1];
    const cur = part.eligible[i];
    if (prev.dailyPay !== cur.dailyPay) {
      assert.ok(prev.dailyPay > cur.dailyPay);
    } else if (prev.netPay !== cur.netPay) {
      assert.ok(prev.netPay > cur.netPay);
    } else {
      assert.ok(prev.job.id.localeCompare(cur.job.id) <= 0);
    }
  }
  // 第二段每条都有清晰缺口原因
  assert.ok(part.ineligible.every((x) => x.blockReasons.length > 0));
  const txt = formatJobEligibilityList(part, { eligibleLimit: 3, ineligibleLimit: 2 });
  assert.match(txt, /当前可接/);
  assert.match(txt, /暂不可接/);
});

test('TC-P1-06~07：在途 30 天持证绝不吊销（转入待续期）+ 在途线上续期（仅扣 ownCash）', () => {
  const t0 = new Date('2026-11-01T10:00:00+08:00');
  const s = freshState(t0);
  s.home.monthly = 0;
  s.knowledge = 15;
  const exam = applyCert(s, '健康证', t0, 0.05);
  assert.equal(exam.ok, true);
  assert.equal(exam.started, true);
  assert.equal(exam.passed, true);
  advance(s, new Date(t0.getTime() + (exam.minutes ?? 45) * 60_000));
  assert.ok(s.job.certs.includes('健康证'));

  // 推进 31 天但正处于旅途中，且见识掉到低于 10
  s.knowledge = 2;
  const t31 = new Date(t0.getTime() + 31 * 86_400_000);
  const advRes = advance(s, t31, { phase: 'traveling', inTrip: true });
  assert.ok(s.job.certs.includes('健康证'), '在途期间证书绝不得被吊销');
  assert.ok(Boolean(s.certExpiredPendingRenew?.['健康证']), '应进入 certExpiredPendingRenew 待续期');
  assert.equal(advRes.certRevoked?.length ?? 0, 0);

  // 未续期前持证岗应被拦截
  const healthJob = JOBS.find((j) => j.cert === '健康证');
  assert.ok(healthJob);
  const elig = evaluateJobEligibility(s, { phase: 'staying', city: '大理' }, healthJob, t31.getTime());
  assert.equal(elig.eligible, false);
  assert.ok(elig.blockReasons.some((b) => b.includes('续期')));

  // 若备考分未达标（2 < 10），即使自有资金充足也必须拒绝续期、不扣费且保留待续期锁
  s.money.ownCash = 200;
  s.money.allowanceCash = 5000;
  s.money.cash = 5200;
  const lowKnowRenew = applyRenewCert(s, '健康证', t31);
  assert.equal(lowKnowRenew.ok, false);
  assert.match(lowKnowRenew.reason, /备考分达到 10/);
  assert.equal(s.money.ownCash, 200);
  assert.ok(Boolean(s.certExpiredPendingRenew?.['健康证']), '备考分不足拒续时不得清待续期锁');

  // 补足备考分后，若自有资金不足而只有大量零花钱，线上续期也应拒绝
  s.knowledge = 12;
  s.money.ownCash = 1;
  s.money.allowanceCash = 5000;
  s.money.cash = 5001;
  const failRenew = applyRenewCert(s, '健康证', t31);
  assert.equal(failRenew.ok, false);

  // 补足自有资金后，在途直接线上续期成功并解除待续期锁
  s.money.ownCash = 200;
  s.money.cash = 5200;
  const okRenew = applyRenewCert(s, '健康证', t31);
  assert.equal(okRenew.ok, true);
  assert.equal(s.certExpiredPendingRenew?.['健康证'], undefined);
  assert.equal(okRenew.paid, 8);

  // 刚续完未进入临期窗口（0 天 < 25 天），再次手动续期必须拒绝且不扣费
  const earlyRenew = applyRenewCert(s, '健康证', t31);
  assert.equal(earlyRenew.ok, false);
  assert.match(earlyRenew.reason, /暂无需提前续期/);
  assert.equal(s.money.ownCash, 192);
});

test('TC-P1-08~09：摊位满 72 小时自动统购（max(1, 单价-1) × 余量进 ownCash + 幂等防重 + 历史存档兜底）', () => {
  const t0 = new Date('2026-11-10T10:00:00+08:00');
  const s = freshState(t0);
  s.home.monthly = 0;

  // 老存档缺 listedAtMs：normalize / normStallRecords 用 nowMs 兜底，不会一升级就被立即清空
  const legacyNormalized = normStallRecords([{ id: 'st-old', item: '老烤红薯', category: 'food', unitPrice: 12, stock: 2 }], t0.getTime());
  assert.equal(legacyNormalized[0].listedAtMs, t0.getTime());
  assert.equal(legacyNormalized[0].autoBuybackHours, 72);

  s.stallRecords = [
    {
      id: 'st-1',
      item: '糖炒栗子',
      category: 'food',
      unitPrice: 15,
      stock: 3,
      unitCost: 8,
      totalCost: 24,
      usedPantry: 0,
      postedAt: t0.toISOString(),
      expiresAt: new Date(t0.getTime() + 3 * 86_400_000).toISOString(),
      listedAtMs: t0.getTime(),
      autoBuybackHours: 72,
    },
    {
      id: 'st-min',
      item: '一元小茶包',
      category: 'craft',
      unitPrice: 1,
      stock: 2,
      unitCost: 1,
      totalCost: 2,
      usedPantry: 0,
      postedAt: t0.toISOString(),
      expiresAt: new Date(t0.getTime() + 3 * 86_400_000).toISOString(),
      listedAtMs: t0.getTime(),
      autoBuybackHours: 72,
    },
  ];

  // 71 小时不触发
  const before72 = settleStallAutoBuybacks(s, t0.getTime() + 71 * 3_600_000);
  assert.equal(before72.length, 0);

  // 72 小时精确触发：st-1 按成本 8 + 净利润(15-8)*20% = 9 元/份×3=27，st-min 保底按 1×2=2，共入 ownCash 29 元
  const ownBefore = s.money.ownCash;
  const at72 = settleStallAutoBuybacks(s, t0.getTime() + 72 * 3_600_000);
  assert.equal(at72.length, 2);
  assert.equal(at72[0].unitPrice, 9);
  assert.equal(at72[0].total, 27);
  assert.equal(at72[1].unitPrice, 1);
  assert.equal(at72[1].total, 2);
  assert.equal(s.money.ownCash, ownBefore + 29);
  assert.ok((s.noticeBoard ?? []).some((n) => n.dedupeKey === 'stall-buyback-st-1'));

  // 再次执行幂等，不重复打款
  const dup = settleStallAutoBuybacks(s, t0.getTime() + 73 * 3_600_000);
  assert.equal(dup.length, 0);
  assert.equal(s.money.ownCash, ownBefore + 29);
});

test('TC-P1-10：只读 noticeBoard（上限 10 条、7 天保留、dedupeKey 去重）与零静态提示词污染', async () => {
  const dir = mkDir();
  try {
    const t0 = new Date('2026-11-01T10:00:00+08:00');
    let board = normNoticeBoard([], t0.getTime());

    // 推入 12 条，验证截断到 10 条；同 dedupeKey 覆盖不重复
    for (let i = 1; i <= 12; i++) {
      board = pushNotice(board, {
        category: 'system',
        title: `通知 ${i}`,
        body: `正文 ${i}`,
        createdAtMs: t0.getTime() + i * 60_000,
        dedupeKey: `k-${i}`,
      }, t0.getTime() + 12 * 60_000);
    }
    assert.equal(board.length, NOTICE_BOARD_MAX);
    assert.equal(board[0].dedupeKey, 'k-12');

    // 去重覆盖
    board = pushNotice(board, {
      category: 'system',
      title: '通知 12 更新',
      body: '新正文 12',
      createdAtMs: t0.getTime() + 13 * 60_000,
      dedupeKey: 'k-12',
    }, t0.getTime() + 13 * 60_000);
    assert.equal(board.length, NOTICE_BOARD_MAX);
    assert.equal(board[0].title, '通知 12 更新');

    // 超过 7 天自动过期清理
    const after7d = normNoticeBoard(board, t0.getTime() + NOTICE_RETENTION_MS + 20 * 60_000);
    assert.equal(after7d.length, 0);

    // 确认 noticeBoard 绝不写入静态 ENV_PROMPT.md
    const envPrompt = readFileSync(new URL('../ENV_PROMPT.md', import.meta.url), 'utf8');
    assert.equal(envPrompt.includes('noticeBoard'), false);
    assert.equal(envPrompt.includes('dailySeedTag'), false);

    // LifeWorld 快照暴露只读 noticeBoard
    const world = new LifeWorld({ cfg: LIFE_DEFAULTS(), dataDir: dir, botName: 'fish', now: () => t0 });
    world.state.noticeBoard = board;
    const snap = await world.panelInvoke('now', 'snapshot', []);
    assert.equal(snap.noticeBoard.length, NOTICE_BOARD_MAX);
    assert.equal(snapshot(world.state, t0).noticeBoard.length, NOTICE_BOARD_MAX);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
