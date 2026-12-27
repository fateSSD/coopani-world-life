/**
 * Life 3.15.0 审计回归：日预算大文件漏计与夏令时归日
 * - usage.jsonl 超过 2 MiB 时 tailTruncated 仍为 true，但必须完整扫描，不得漏掉当日已花费 USD 1
 * - 纽约 2026-11-01 夏令时切换日 13:00 EST（18:00Z）查看本地日，04:30Z（00:30 EDT）的 USD 0.50 必须计入
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { LIFE_DEFAULTS } from '../src/config.ts';
import { clearLocalUsageCache, readLocalDailyUsageUsd } from '../src/curiosity-heartbeat.ts';
import { LifeWorld } from '../src/world.ts';

function makeCuriosityHost() {
  const deferred = [];
  return {
    deferred,
    host: {
      log: { trace() {}, debug() {}, info() {}, warn() {}, error() {} },
      store: {},
      drainPendingEvents: async () => [],
      pushEvent: async (e) => e,
      pushDeferred: (item, opts) => { deferred.push({ item, opts }); },
    },
  };
}

test('3.15.0 缺陷6：usage.jsonl 超 2 MiB 标记 tailTruncated 仍全量计费并暂停超预算送达', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'life-315-tail-'));
  try {
    const clock = new Date('2026-12-27T15:00:00+08:00');
    const ts = clock.toISOString();
    const first = JSON.stringify({ version: 2, ts, costUsd: 1 }) + '\n';
    const padLine = JSON.stringify({ version: 2, ts, costUsd: 0, pad: 'x'.repeat(480) }) + '\n';
    writeFileSync(join(dir, 'usage.jsonl'), first + padLine.repeat(4100), 'utf8');
    clearLocalUsageCache();
    const usage = readLocalDailyUsageUsd(dir, '2026-12-27', 480, 'Asia/Shanghai');
    assert.equal(usage.tailTruncated, true);
    assert.ok(Math.abs(usage.spentUsd - 1) < 0.0001, `超限文件不得漏计当日 USD 1，实际 ${usage.spentUsd}`);

    const { deferred, host } = makeCuriosityHost();
    const world = new LifeWorld({
      cfg: {
        ...LIFE_DEFAULTS(), enabled: true, weatherMode: 'builtin',
        curiosityHeartbeatMode: 'active', curiosityDailyCap: 6, curiosityDailyBudgetUsd: 0.35,
      },
      dataDir: dir, botName: '测试鱼', now: () => clock,
    });
    await world.start(host);
    world.state.vitals = { food: 82, energy: 85, clean: 80, fun: 52, social: 55 };
    world.state.job.lastAt = '2026-12-27';
    world.state.wants = [{
      id: '去河边拍一组冬日剪影', what: '去河边拍一组冬日剪影', scale: 'small', kind: 'thing',
      since: new Date(clock.getTime() - 10 * 3_600_000).toISOString(), note: '',
    }];
    await world.tick();
    assert.equal(deferred.filter((x) => x.item.type === 'life.curiosity').length, 0, '超限漏计修复后超预算不得送达');
    assert.equal(world.state.curiosityHeartbeat?.lastEval?.decision, 'budget_paused');
    await world.stop();
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('3.15.0 缺陷6：夏令时切换日按 IANA 时区归日不漏计 04:30Z 的 USD 0.50', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'life-315-dst-'));
  try {
    const record = JSON.stringify({ version: 2, ts: '2026-11-01T04:30:00Z', costUsd: 0.5 }) + '\n';
    writeFileSync(join(dir, 'usage.jsonl'), record, 'utf8');
    clearLocalUsageCache();
    const zoned = readLocalDailyUsageUsd(dir, '2026-11-01', -300, 'America/New_York');
    assert.ok(Math.abs(zoned.spentUsd - 0.5) < 0.0001, `纽约 11-01 本地日应计入 0.50，实际 ${zoned.spentUsd}`);

    const clockRef = { now: new Date('2026-11-01T18:00:00Z') }; // 纽约 13:00 EST
    writeFileSync(join(dir, 'journey-public.json'), JSON.stringify({
      schema: 1,
      phase: 'home',
      city: { id: 'newyork', name: '纽约', timezone: 'America/New_York' },
      updatedAt: clockRef.now.toISOString(),
      clock: { worldNow: clockRef.now.toISOString(), speed: 1 },
    }), 'utf8');
    const { deferred, host } = makeCuriosityHost();
    const world = new LifeWorld({
      cfg: {
        ...LIFE_DEFAULTS(), enabled: true, weatherMode: 'builtin',
        curiosityHeartbeatMode: 'active', curiosityDailyCap: 6, curiosityDailyBudgetUsd: 0.35,
      },
      dataDir: dir, botName: '测试鱼', now: () => clockRef.now,
    });
    await world.start(host);
    world.state.vitals = { food: 82, energy: 85, clean: 80, fun: 52, social: 55 };
    world.state.job.lastAt = '2026-11-01';
    world.state.wants = [{
      id: '去河边拍一组冬日剪影', what: '去河边拍一组冬日剪影', scale: 'small', kind: 'thing',
      since: new Date(clockRef.now.getTime() - 10 * 3_600_000).toISOString(), note: '',
    }];
    await world.tick();
    assert.equal(deferred.filter((x) => x.item.type === 'life.curiosity').length, 0, '夏令时归日正确后 0.50 应触发预算暂停');
    assert.equal(world.state.curiosityHeartbeat?.lastEval?.decision, 'budget_paused');
    await world.stop();
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
