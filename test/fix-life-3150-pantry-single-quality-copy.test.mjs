import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { LifeWorld } from '../src/world.ts';
import { LIFE_DEFAULTS } from '../src/config.ts';
import { findStallSingleQuality } from '../src/farm.ts';

const NOW = new Date('2026-12-20T10:00:00+08:00');

test('普通批可售数不虚报：旧批无品质与显式 common 分两批各 1 如实提示，且锁批不混扣', async () => {
  const now = NOW;
  const sq = findStallSingleQuality(
    [
      { id: 'p-bound', itemId: 'grape', name: '巨峰紫葡萄', qty: 2, origin: 'town-buy', nonResellable: true, quality: 'common', unitCost: 5, acquiredAt: now.toISOString() },
      { id: 'p-legacy', itemId: 'grape', name: '巨峰紫葡萄', qty: 1, origin: 'home-grown', unitCost: 3, acquiredAt: now.toISOString() },
      { id: 'p-common', itemId: 'grape', name: '巨峰紫葡萄', qty: 1, origin: 'home-grown', quality: 'common', unitCost: 3, acquiredAt: now.toISOString() },
    ],
    2,
    { homeOnly: true, resellableOnly: true, ingredientIds: ['grape'] },
  );
  assert.equal(sq.ok, false);
  assert.match(sq.reason ?? '', /普通\(旧批无品质\)×1/);
  assert.match(sq.reason ?? '', /普通\(显式\)×1/);
  assert.match(sq.reason ?? '', /分属两批不可混挂/);
  assert.doesNotMatch(sq.reason ?? '', /普通×2|common(?!\()/);

  const dir = mkdtempSync(join(tmpdir(), 'life-315-sqc-'));
  const world = new LifeWorld({
    cfg: { ...LIFE_DEFAULTS(), enabled: true, townUrl: '', weatherMode: 'builtin' },
    dataDir: dir, botName: '测试鱼', now: () => new Date(now),
  });
  await world.start({
    log: { trace() {}, debug() {}, info() {}, warn() {}, error() {} },
    pushEvent: async (e) => e, pushDeferred() {}, store: {}, drainPendingEvents: async () => [],
  });
  try {
    Object.assign(world.state.money, { cash: 500, ownCash: 500, allowanceCash: 0 });
    world.state.vitals.energy = 90;
    const pan = (id, qty, quality, nonResellable) => ({
      id, qty, quality, name: '巨峰紫葡萄', itemId: 'grape', kind: 'fruit',
      origin: nonResellable ? 'town-buy' : 'home-grown', nonResellable,
      unitCost: 3, acquiredAt: now.toISOString(),
    });
    world.state.pantry = [
      pan('p0', 2, 'common', true),
      pan('p1', 1, undefined, false),
      pan('p2', 1, 'common', false),
    ];
    const before = structuredClone(world.state.pantry);
    const call = (name, args = {}) => world.tools().find((t) => t.name === name).handler(args);
    const r = await call('life_stall', { action: 'post', item: '巨峰紫葡萄', price: 25, stock: 2, use_pantry: true });
    assert.match(r.text, /普通\(旧批无品质\)×1/);
    assert.match(r.text, /普通\(显式\)×1/);
    assert.doesNotMatch(r.text, /普通×2/);
    assert.deepEqual(world.state.pantry, before, '锁批拒绝不得扣任何库存');
    assert.equal(world.state.money.cash, 500);
    assert.equal(world.state.vitals.energy, 90);
    assert.equal(world.state.stallRecords.length, 0);

    // 正例：显式精品足量时只扣精品，普通与旧批完整保留
    world.state.pantry = [
      pan('p0', 2, 'common', true),
      pan('p1', 1, undefined, false),
      pan('p2', 2, 'fine', false),
    ];
    const rOk = await call('life_stall', { action: 'post', item: '巨峰紫葡萄', price: 25, stock: 2, use_pantry: true });
    assert.match(rOk.text, /直接卖出/, rOk.text);
    const left = world.state.pantry.map((p) => [p.id, p.qty]);
    assert.deepEqual(left, [['p0', 2], ['p1', 1]], '精品足量只扣精品，绑定与旧批保留');
  } finally {
    await world.stop().catch(() => {});
    rmSync(dir, { recursive: true, force: true });
  }
});
