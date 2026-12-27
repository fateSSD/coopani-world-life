/**
 * Life 3.15.0 审计回归：当前宿主 usage.jsonl 的 charges 计费记录必须计入日预算
 * - attempt.charges 与顶层 charges（World 自报）都按 knownAmount 累计，与宿主 billingBalances 对齐
 * - 同一条记录同时有 attempt.charges 与顶层 charges 时只听 attempt，避免重复计费
 * - 预算 0.35 USD：两条 0.40 USD 记录必须暂停入队（active 也不得送达）
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { LIFE_DEFAULTS } from '../src/config.ts';
import { clearLocalUsageCache, readLocalDailyUsageUsd } from '../src/curiosity-heartbeat.ts';
import { LifeWorld } from '../src/world.ts';

const CHARGE = { quote: { currency: 'USD', basis: 'marginal' }, amount: 0.4, knownAmount: 0.4, missing: [], lines: [] };

test('3.15.0 缺陷2：宿主 attempt.charges 与顶层 charges 按 knownAmount 累计且不重复计费', () => {
  const dir = mkdtempSync(join(tmpdir(), 'life-315-charges-'));
  try {
    const ts = '2026-12-27T07:00:00.000Z';
    const rows = [
      { version: 2, ts, attempt: { charges: [CHARGE] } },
      { version: 2, ts, charges: [CHARGE] },
      // 同一条记录两个位置都有 charges：宿主 recordCharges 只取 attempt.charges，不能算成 0.80
      { version: 2, ts, attempt: { charges: [{ ...CHARGE, knownAmount: 0.3, amount: 0.3 }] }, charges: [CHARGE] },
      // 单条多条 charge 与 CNY 报价按 knownAmount 折算
      { version: 2, ts, charges: [
        { quote: { currency: 'USD', basis: 'marginal' }, knownAmount: 0.1 },
        { quote: { currency: 'CNY', basis: 'marginal' }, knownAmount: 0.72 },
      ] },
    ];
    writeFileSync(join(dir, 'usage.jsonl'), rows.map((r) => JSON.stringify(r)).join('\n') + '\n', 'utf8');
    clearLocalUsageCache();
    const usage = readLocalDailyUsageUsd(dir, '2026-12-27', 480);
    assert.equal(usage.records, 4);
    // 0.4 + 0.4 + 0.3 + (0.1 + 0.1) = 1.3
    assert.ok(Math.abs(usage.spentUsd - 1.3) < 0.0001, `应累计 1.3 USD，实际 ${usage.spentUsd}`);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('3.15.0 缺陷2：当前宿主两条 USD 0.40 记录 -> 日预算 0.35 暂停入队且不送达', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'life-315-budget-'));
  try {
    const clock = new Date('2026-12-27T15:00:00+08:00');
    const ts = clock.toISOString();
    const rows = [
      { version: 2, ts, attempt: { charges: [CHARGE] } },
      { version: 2, ts, charges: [CHARGE] },
    ];
    writeFileSync(join(dir, 'usage.jsonl'), rows.map((r) => JSON.stringify(r)).join('\n') + '\n', 'utf8');
    clearLocalUsageCache();
    const usage = readLocalDailyUsageUsd(dir, '2026-12-27', 480);
    assert.equal(usage.records, 2);
    assert.ok(Math.abs(usage.spentUsd - 0.8) < 0.0001, `Life 统计应得 0.80 USD，实际 ${usage.spentUsd}`);

    const deferred = [];
    const world = new LifeWorld({
      cfg: {
        ...LIFE_DEFAULTS(), enabled: true, weatherMode: 'builtin',
        curiosityHeartbeatMode: 'active', curiosityDailyCap: 6, curiosityDailyBudgetUsd: 0.35,
      },
      dataDir: dir, botName: '测试鱼', now: () => clock,
    });
    await world.start({
      log: { trace() {}, debug() {}, info() {}, warn() {}, error() {} },
      store: {},
      drainPendingEvents: async () => [],
      pushEvent: async (e) => e,
      pushDeferred: (item, opts) => { deferred.push({ item, opts }); },
    });
    world.state.vitals = { food: 82, energy: 85, clean: 80, fun: 52, social: 55 };
    world.state.job.lastAt = '2026-12-27';
    world.state.wants = [{
      id: '去河边拍一组冬日剪影', what: '去河边拍一组冬日剪影', scale: 'small', kind: 'thing',
      since: new Date(clock.getTime() - 10 * 3_600_000).toISOString(), note: '',
    }];
    await world.tick();
    assert.equal(deferred.filter((x) => x.item.type === 'life.curiosity').length, 0, '超预算不得入队');
    assert.equal(world.state.curiosityHeartbeat?.lastEval?.decision, 'budget_paused');
    assert.equal(world.state.curiosityHeartbeat?.deliveredToday ?? 0, 0);
    await world.stop();
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
