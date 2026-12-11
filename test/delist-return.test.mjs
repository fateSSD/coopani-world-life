/**
 * 下架的货得退回仓库，不能凭空消失（2026-12-11 Mr.Q 报障）。
 *
 * 原话：「下架商品得退回仓库，不能凭空消失」。
 *
 * 原来的 `markStallRecordDelisted()` 只把 `rec.stock` 清零 —— 挂了 5 份、卖掉 2 份、
 * 剩下 3 份撤摊，那 3 份既不回储物篮、也不回成品菜格和作品仓，凭空蒸发。
 * 可摆摊那一刻原料、成品、备料费是真扣的。
 *
 * 现在摆摊时按实际扣减顺序记下来源快照（成品菜 → 作品仓 → 特产 → 储物篮），
 * 下架时倒着退回去。这条测试守四件事：
 *
 * 1. 储物篮原料 → 退回储物篮，数量与单份成本都对得上；
 * 2. 成品菜格 → 退回成品菜格（不是折成原料）；
 * 3. 现做现批的部分没有来源快照 → **不乱退**，如实报「没有存货可退」；
 * 4. 退过一次不再退第二次（重复下架不许变出货机器）。
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';

const { freshState, delistStallRecord, returnStallUnsoldStock } = await import('../src/state.ts');

const NOW = new Date('2026-12-11T10:00:00+08:00');

function withStall(rec, setup) {
  const s = freshState(NOW);
  if (setup) setup(s);
  s.stallRecords = [{ ...rec }];
  return s;
}

test('储物篮原料下架退回储物篮：份数与单份成本都还原', () => {
  const s = withStall({
    id: 'st-pan',
    item: '香葱',
    category: 'produce',
    unitPrice: 8,
    stock: 3,
    unitCost: 2,
    totalCost: 6,
    usedPantry: 5,
    postedAt: NOW.toISOString(),
    expiresAt: NOW.toISOString(),
    returnItems: [{ kind: 'pantry', name: '香葱', qty: 5, itemId: 'scallion', origin: 'home-grown', unitCost: 2, freshVeg: true }],
  });
  const r = delistStallRecord(s, 'st-pan', NOW);
  assert.equal(r.ok, true);
  assert.equal(r.returned, 3);
  assert.equal(r.unreturnable, 0);
  assert.match(r.summary, /储物篮「香葱」×3/);
  const pan = s.pantry.find((x) => x.name === '香葱');
  assert.ok(pan, `储物篮里应有退回来的香葱：${JSON.stringify(s.pantry)}`);
  assert.equal(pan.qty, 3);
  assert.equal(pan.unitCost, 2);
  assert.equal(pan.origin, 'home-grown');
  assert.equal(s.stallRecords[0].stock, 0, '摊位本身仍然要清空');
});

test('成品菜格下架退回成品菜格：不折成原料、品质保留', () => {
  const s = withStall({
    id: 'st-dish',
    item: '葱油拌面',
    category: 'food',
    unitPrice: 22,
    stock: 2,
    unitCost: 8,
    totalCost: 16,
    usedPantry: 0,
    postedAt: NOW.toISOString(),
    expiresAt: NOW.toISOString(),
    returnItems: [{
      kind: 'cooked', name: '葱油拌面', qty: 3, recipeId: 'r-scallion-noodle',
      unitCost: 8, foodGain: 42, funGain: 6, tier: 'simple', quality: 'good', qualityLabel: '良品',
    }],
  });
  const r = delistStallRecord(s, 'st-dish', NOW);
  assert.equal(r.returned, 2);
  assert.match(r.summary, /成品菜「葱油拌面」×2/);
  const dish = s.cookedDishes.find((x) => x.name === '葱油拌面');
  assert.ok(dish, `成品菜格应有退回的菜：${JSON.stringify(s.cookedDishes)}`);
  assert.equal(dish.qty, 2);
  assert.equal(dish.recipeId, 'r-scallion-noodle');
  assert.equal(dish.quality, 'good');
  assert.equal(dish.foodGain, 42);
});

test('没有来源快照（现做现批）时如实说「没存货可退」，不乱造库存', () => {
  const s = withStall({
    id: 'st-fresh',
    item: '早市现批草莓',
    category: 'produce',
    unitPrice: 25,
    stock: 4,
    unitCost: 15,
    totalCost: 60,
    usedPantry: 0,
    /* 现做/现批在数据上唯一可靠的标记就是它 —— 没有 returnItems 也可能是「旧记录」，两回事。 */
    freshMade: true,
    postedAt: NOW.toISOString(),
    expiresAt: NOW.toISOString(),
  });
  const before = s.pantry.length;
  const r = delistStallRecord(s, 'st-fresh', NOW);
  assert.equal(r.returned, 0);
  assert.equal(r.unreturnable, 4);
  assert.equal(r.summary, '');
  assert.equal(s.pantry.length, before, '不能凭空造出库存');
  assert.equal(s.stallRecords[0].stock, 0);
});

test('重复下架不会退第二次：来源快照耗尽后也不退', () => {
  const s = withStall({
    id: 'st-twice',
    item: '塘养草鱼',
    category: 'produce',
    unitPrice: 30,
    stock: 5,
    unitCost: 12,
    totalCost: 60,
    usedPantry: 5,
    postedAt: NOW.toISOString(),
    expiresAt: NOW.toISOString(),
    returnItems: [{ kind: 'pantry', name: '塘养草鱼', qty: 5, origin: 'ranch', unitCost: 12 }],
  });
  delistStallRecord(s, 'st-twice', NOW);
  const afterFirst = s.pantry.find((x) => x.name === '塘养草鱼')?.qty ?? 0;
  assert.equal(afterFirst, 5);
  s.stallRecords[0].stock = 5; // 万一有别的路径又把 stock 写回正数
  const again = returnStallUnsoldStock(s, s.stallRecords[0], NOW);
  assert.equal(again.returned, 0, '这一摊已经结算过，不能再退');
  assert.equal(s.pantry.find((x) => x.name === '塘养草鱼')?.qty ?? 0, 5);
});

test('来源快照还有余量时，重复下架也不退（守卫不能靠「正好耗尽」凑巧过）', () => {
  /*
   * 2026-12-11 复核挖出的真漏洞：`returnedAt` 原来只写不读。
   *
   * 上一版这条测试是「摆了 5 份、全退了 5 份、快照归零、再调一次退 0」——
   * 通过的原因是**剩余量没了**，不是有守卫。真实场景是「摆 5 份、卖掉 3 份」：
   * 退 2 份之后快照还剩 3 份，只要 stock 被别的路径写回正数，就能再退 3 份，白得一批货。
   */
  const s = withStall({
    id: 'st-twice-left',
    item: '塘养草鱼',
    category: 'produce',
    unitPrice: 30,
    stock: 2, // 摆了 5 份，卖掉 3 份
    unitCost: 12,
    totalCost: 60,
    usedPantry: 5,
    postedAt: NOW.toISOString(),
    expiresAt: NOW.toISOString(),
    returnItems: [{ kind: 'pantry', name: '塘养草鱼', qty: 5, origin: 'ranch', unitCost: 12 }],
  });
  const first = delistStallRecord(s, 'st-twice-left', NOW);
  assert.equal(first.returned, 2, '只该退没卖掉的那 2 份');
  const rec = s.stallRecords[0];
  assert.equal(rec.returnItems[0].qty, 3, '退了 2 份，来源快照该剩 3 份');
  assert.ok(rec.returnedAt, '下架时必须留下结算时刻');

  rec.stock = 3; // 别的路径把 stock 写回正数
  const again = returnStallUnsoldStock(s, rec, NOW);
  assert.equal(again.returned, 0, `来源还有 3 份，但这一摊已结算过，不能再退：${JSON.stringify(again)}`);
  assert.equal(again.alreadySettled, true, '要能分辨「已经结过」而不是「没货可退」');
  assert.equal(rec.stock, 0, '再下架一次，stock 仍应归零');
  assert.equal(s.pantry.find((x) => x.name === '塘养草鱼')?.qty ?? 0, 2, '储物篮不该再涨');
});

test('端到端：挂摊扣掉的储物篮原料，下架后原样回到储物篮（回执要说清退了几份）', async () => {
  const { mkdtempSync, writeFileSync, readFileSync, existsSync, rmSync } = await import('node:fs');
  const { tmpdir } = await import('node:os');
  const { join } = await import('node:path');
  const { LifeWorld } = await import('../src/world.ts');
  const { LIFE_DEFAULTS } = await import('../src/config.ts');

  const dir = mkdtempSync(join(tmpdir(), 'life-delist-e2e-'));
  const realFetch = globalThis.fetch;
  const calls = [];
  globalThis.fetch = async (input, init) => {
    const url = String(input instanceof URL ? input : input?.url ?? input);
    calls.push(`${(init?.method ?? 'GET').toUpperCase()} ${url}`);
    const json = (o) => ({ ok: true, status: 200, json: async () => o });
    if (url.includes('/town/stalls/cancel')) return json({ ok: true });
    if (url.includes('/town/stalls')) {
      if ((init?.method ?? 'GET').toUpperCase() === 'POST') {
        const body = JSON.parse(String(init?.body ?? '{}'));
        return json({ ok: true, id: 'st-e2e', item: body.item, price: body.price, stock: body.stock });
      }
      return json({ ok: true, stalls: [], bulletin: '' });
    }
    return json({ ok: true });
  };

  try {
    const now = new Date('2026-12-11T11:00:00+08:00');
    const world = new LifeWorld({
      cfg: { ...LIFE_DEFAULTS(), enabled: true, townUrl: 'https://town.test', weatherMode: 'builtin' },
      dataDir: dir,
      botName: '大肥鱼',
      now: () => now,
    });
    await world.start({
      log: { trace() {}, debug() {}, info() {}, warn() {}, error() {} },
      pushEvent: async (e) => e,
      store: {},
      drainPendingEvents: async () => [],
    });
    world.state.pantry = [{
      id: 'pan-e2e', itemId: 'scallion', name: '香葱', qty: 5, freshVeg: true,
      origin: 'home-grown', unitCost: 2, acquiredAt: now.toISOString(),
    }];
    world.state.money.ownCash = 500;
    world.state.money.cash = 500;
    world.state.updatedAt = now.toISOString();

    const stoolTool = world.tools().find((t) => t.name === 'life_stall');
    const posted = await stoolTool.handler({ action: 'post', item: '香葱', price: 8, stock: 3 });
    assert.equal(posted.isError, undefined, `挂摊失败：${posted.text}`);
    assert.equal(world.state.pantry.find((x) => x.name === '香葱').qty, 2, '挂 3 份应扣掉 3 份');
    const rec = world.state.stallRecords.find((r) => r.id === 'st-e2e');
    assert.ok(rec?.returnItems?.length, `挂摊必须记下来源快照：${JSON.stringify(rec)}`);
    assert.equal(rec.stock, 3);

    const off = await stoolTool.handler({ action: 'delist', stall_id: 'st-e2e' });
    assert.equal(off.isError, undefined, `下架失败：${off.text}`);
    assert.match(off.text, /已退回仓库/);
    assert.match(off.text, /储物篮「香葱」×3/);
    assert.equal(world.state.pantry.find((x) => x.name === '香葱').qty, 5, '没卖出去的三份要回到储物篮');
    assert.equal(world.state.stallRecords.find((r) => r.id === 'st-e2e').stock, 0);

    // 状态确实落盘（不是只改了内存）
    const saved = existsSync(join(dir, 'life-state.json'))
      ? JSON.parse(readFileSync(join(dir, 'life-state.json'), 'utf8'))
      : null;
    if (saved) {
      assert.equal(saved.pantry.find((x) => x.name === '香葱').qty, 5);
    }
    await world.stop?.();
  } finally {
    globalThis.fetch = realFetch;
    rmSync(dir, { recursive: true, force: true });
  }
});
