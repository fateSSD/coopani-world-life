/**
 * 面板要拿得到摊位档位。（2026-12-05 读者反馈「付费摊位没有显示」）
 *
 * 现象：面板那一格永远是「免费公共摊位 · N/3 格」，
 * 两个付费档（黄金 6 格 ¥120、旗舰 10 格 ¥260）的升级按钮一次都没出现过 ——
 * 不看 CHANGELOG 根本不知道有这功能。
 *
 * 根因：`panelSnapshot()` 是**手写的字段清单**（不是 `snapshot()` 展开），
 * `state.snapshot()` 里早就有的 `stallBooth` 在这里漏抄了一行。
 * 前端 `d.stallBooth` 拿到 undefined，退回硬编码默认值
 * `{ tier:'free', maxSlots:3, tiers:[] }` —— 档位永远 free、按钮永远不渲染。
 *
 * 这一组钉三件事：
 * 1. 面板快照必须带 stallBooth，且 tiers 里两个付费档都在（按钮的渲染条件）；
 * 2. 租了 prime 时面板读到的是 prime/6 格，不是 free/3（档位不能恒为默认）；
 * 3. 到期后回落 free（既有口径，别被这次修改带偏）。
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';

const { LifeWorld } = await import('../src/world.ts');
const { LIFE_DEFAULTS } = await import('../src/config.ts');

const NOW = new Date('2026-12-05T18:00:00+08:00');

function makeHost() {
  return {
    log: { trace() {}, debug() {}, info() {}, warn() {}, error() {} },
    pushEvent: async (e) => e,
    store: {},
    drainPendingEvents: async () => [],
  };
}

async function boot() {
  const dir = mkdtempSync(join(tmpdir(), 'life-booth-'));
  const world = new LifeWorld({
    cfg: { ...LIFE_DEFAULTS(), enabled: true },
    dataDir: dir,
    botName: '大肥鱼',
    now: () => new Date(NOW),
  });
  await world.start(makeHost());
  return { world, dir, cleanup: async () => { await world.stop(); rmSync(dir, { recursive: true, force: true }); } };
}

test('面板快照带 stallBooth，两个付费档都在（按钮才有东西可渲染）', async () => {
  const { world, cleanup } = await boot();
  try {
    const snap = await world.panelInvoke('market', 'snapshot');
    const booth = snap?.stallBooth;
    assert.ok(booth, '面板快照里没有 stallBooth —— 前端会退回硬编码 free/3，付费档全不见');

    const tiers = Array.isArray(booth.tiers) ? booth.tiers : [];
    assert.equal(tiers.length, 3, `档位表应有 3 档，实际 ${tiers.length}`);

    const paid = tiers.filter((t) => t.tier !== 'free');
    assert.deepEqual(paid.map((t) => t.tier).sort(), ['flagship', 'prime']);
    assert.deepEqual(paid.map((t) => t.maxSlots).sort((a, b) => a - b), [6, 10]);
    assert.deepEqual(paid.map((t) => t.fee).sort((a, b) => a - b), [120, 260]);
  } finally {
    await cleanup();
  }
});

test('租了 prime，面板读到的是 prime/6 格，不是恒定的 free/3', async () => {
  const { world, cleanup } = await boot();
  try {
    /* 直接写状态，不走扣款链路 —— 这里测的是「面板读不读得到」，不是租用逻辑。 */
    world.state.stallBooth = {
      tier: 'prime',
      expiresAt: new Date(NOW.getTime() + 5 * 86_400_000).toISOString(),
    };

    const snap = await world.panelInvoke('market', 'snapshot');
    const booth = snap.stallBooth;
    assert.equal(booth.tier, 'prime');
    assert.equal(booth.label, '黄金临街摊位', `标签不该还是「${booth.label}」`);
    assert.equal(booth.maxSlots, 6);
    assert.ok(booth.daysLeft >= 4 && booth.daysLeft <= 5, `剩余天数算错了：${booth.daysLeft}`);
  } finally {
    await cleanup();
  }
});

test('档位到期回落 free（既有口径，别被这次改动带偏）', async () => {
  const { world, cleanup } = await boot();
  try {
    world.state.stallBooth = {
      tier: 'flagship',
      expiresAt: new Date(NOW.getTime() - 60_000).toISOString(),
    };

    const snap = await world.panelInvoke('market', 'snapshot');
    assert.equal(snap.stallBooth.tier, 'free');
    assert.equal(snap.stallBooth.maxSlots, 3);
    assert.equal(snap.stallBooth.daysLeft, 0);
    assert.equal(snap.stallBooth.tiers.length, 3, '回落 free 也仍要把档位表给她，否则连租回去的按钮都没了');
  } finally {
    await cleanup();
  }
});

test('能退回免费档：不扣钱、留一句话、档位立刻降到 3 格（2026-12-06 Mr.Q）', async () => {
  const { applyRentStallBooth } = await import('../src/state.ts');
  const { world, cleanup } = await boot();
  try {
    world.state.stallBooth = {
      tier: 'prime',
      expiresAt: new Date(NOW.getTime() + 3 * 86_400_000).toISOString(),
    };
    const cashBefore = world.state.money.cash;

    const r = applyRentStallBooth(world.state, 'free', NOW, { byUser: true });
    assert.equal(r.ok, true, `退回免费失败：${r.reason}`);
    assert.equal(r.tier, 'free');
    assert.equal(r.maxSlots, 3);
    assert.equal(r.paid, 0, '退回免费不该扣钱');
    assert.equal(world.state.money.cash, cashBefore, '钱包不该被扣');
    assert.equal(world.state.stallBooth.tier, 'free');

    /* 剩余租期不退 —— 必须写进记忆，别让她以为按天折算过。`remember()` 写的是 tellable。 */
    const mem = (world.state.tellable ?? []).map((t) => t.text).join('\n');
    assert.match(mem, /退回/, `没留痕：${mem.slice(0, 200)}`);

    /* 已经在免费档再点一次：幂等，不报错、不重复扣。 */
    const again = applyRentStallBooth(world.state, 'free', NOW, { byUser: true });
    assert.equal(again.ok, true);
    assert.equal(world.state.money.cash, cashBefore);
  } finally {
    await cleanup();
  }
});

test('帮她摆摊：未连鱼市街时走单机统一收购（按成本+20%净利直接成交），高门槛商品仍拦截', async () => {
  const { world, cleanup } = await boot();
  try {
    const blocked = await world.panelInvoke('market', 'postStall', [{ item: '手工毛毡挂件', price: 30, stock: 2 }]);
    assert.equal(blocked.ok, false);
    assert.match(String(blocked.reason || blocked.message), /工坊证|缝纫/, `高价手艺门槛应先拦截：${blocked.reason || blocked.message}`);

    const ownBefore = world.state.money.ownCash;
    const okRes = await world.panelInvoke('market', 'postStall', [{ item: '手工小卡包', price: 24, stock: 1 }]);
    assert.equal(okRes.ok, true, `单机 20% 净利收购应成交：${okRes.reason || okRes.message}`);
    assert.match(String(okRes.message), /单机统一收购|20%|净利/);
    assert.ok(world.state.money.ownCash > ownBefore, '单机收购应直接入账 ownCash');
    assert.equal(world.state.stallRecords.some((r) => r.item === '手工小卡包' && r.soldOffline && r.stock === 0), true);
  } finally {
    await cleanup();
  }
});
