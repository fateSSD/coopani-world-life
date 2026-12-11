/**
 * 2026-12-11 反馈：旧摊位记录（来源快照上线之前挂的）没有 `returnItems`，
 * 下架时一份货都不退、却写上 `returnedAt` 标记已结算，回执还说「另有 N 份是现做/现批的」——
 * 那句对作品仓成品、成品菜完全错（丢的是【臻品】级成品）。
 *
 * 四条回归：
 * 1. 旧记录 + 池子里还有同名作品仓件 → 按名称并回（数量 +N，不新建条目）；
 * 2. 旧记录 + 没有同名库存 → 按记录成本折成自有资金，如实报「折价补偿」；
 * 3. 旧记录 + 成本为 0 + 无同名 → 一份都不补，如实报「退不回原件」，不许假称现做/现批；
 * 4. 有快照的新记录不受影响（照常倒着退，文案仍是「已退回仓库」）。
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';

const { freshState, delistStallRecord } = await import('../src/state.ts');

const NOW = new Date('2026-12-11T20:00:00+08:00');

function legacyStall(extra = {}) {
  return {
    id: 'lst-legacy-1',
    item: '时令鲜果采摘篮',
    category: 'produce',
    unitPrice: 43,
    stock: 1,
    unitCost: 3,
    totalCost: 3,
    postedAt: '2026-12-10T11:25:45.553Z',
    expiresAt: '2026-12-13T11:25:45.553Z',
    /* 关键：没有 returnItems */
    ...extra,
  };
}

test('旧记录 + 作品仓还有同名件：按名称并回，不新建条目', () => {
  const s = freshState(NOW);
  s.stallRecords = [legacyStall({ stock: 1 })];
  s.workOutputs = [{
    id: 'wo-exist', jobId: 'job-pick', jobName: '果园采摘帮工', domain: 'farming',
    name: '时令鲜果采摘篮', quality: 'excellent', qualityLabel: '臻品', value: 43,
    count: 1, createdAt: NOW.toISOString(),
  }];
  const before = s.workOutputs.length;

  const r = delistStallRecord(s, 'lst-legacy-1', NOW);

  assert.equal(r.returned, 1, `该并回 1 份：${JSON.stringify(r)}`);
  assert.equal(r.noSnapshot, true, '要标明这是旧记录');
  assert.equal(s.workOutputs.length, before, '不该新建条目，应该并进已有的那条');
  assert.equal(s.workOutputs[0].count, 2, `数量该 +1：${s.workOutputs[0].count}`);
  assert.match(r.summary, /作品仓/, `summary 要说是并回作品仓：${r.summary}`);
});

test('旧记录 + 没有同名库存：按记录成本折成自有资金，如实说折价补偿', () => {
  const s = freshState(NOW);
  s.stallRecords = [legacyStall({ stock: 2, unitCost: 3 })];
  const before = s.money.ownCash;

  const r = delistStallRecord(s, 'lst-legacy-1', NOW);

  assert.equal(r.returned, 0);
  assert.equal(r.refunded, 6, `2 份 × 成本 3 = 6：${JSON.stringify(r)}`);
  assert.equal(s.money.ownCash, before + 6, '自有资金该补 6 元');
  assert.match(r.summary, /折价补偿/, `要写明是折价：${r.summary}`);
  assert.equal(r.unreturnable, 0, '折过价就不再算「退不回」');
});

test('旧记录 + 零成本 + 无同名：一份不补，如实说退不回原件（不许假称现做/现批）', () => {
  const s = freshState(NOW);
  s.stallRecords = [legacyStall({ stock: 1, unitCost: 0, totalCost: 0 })];
  const beforeCash = s.money.ownCash;
  const beforeWo = s.workOutputs.length;

  const r = delistStallRecord(s, 'lst-legacy-1', NOW);

  assert.equal(r.returned, 0);
  assert.equal(r.refunded, undefined, '没有成本就不该折钱');
  assert.equal(r.unreturnable, 1, '要如实报有 1 份没回来');
  assert.equal(r.noSnapshot, true);
  assert.equal(s.money.ownCash, beforeCash, '不许凭空入账');
  assert.equal(s.workOutputs.length, beforeWo, '不许凭空造货');
});

test('有快照的新记录不受影响：照常倒着退', () => {
  const s = freshState(NOW);
  s.stallRecords = [{
    ...legacyStall({ id: 'st-new', item: '香葱', category: 'produce', stock: 3, unitCost: 2 }),
    returnItems: [{ kind: 'pantry', name: '香葱', qty: 5, itemId: 'scallion', origin: 'home-grown', unitCost: 2, freshVeg: true }],
  }];

  const r = delistStallRecord(s, 'st-new', NOW);

  assert.equal(r.returned, 3);
  assert.equal(r.noSnapshot, undefined, '新记录不该被标成旧记录');
  assert.equal(s.pantry.find((x) => x.name === '香葱')?.qty, 3);
});
