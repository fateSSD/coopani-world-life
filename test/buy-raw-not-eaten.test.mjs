/**
 * 鱼市街买回来的生鲜原料，当场不下肚（2026-12-11 Mr.Q 转来的反馈）。
 *
 * 反馈原文：「鱼市街购买食材后未食用即获得饱腹等七维恢复，形成『货 + 效果』双重结算」。
 * 现场：12-10 12:35 买「巨峰紫葡萄」15 元 + 快递 5 元 → 葡萄进储物篮 ×2，
 * 饱腹一次 +21、娱乐 +9、社交 +4，全程没有任何进食记录。
 *
 * ## 病根
 *
 * 购买分支跟熟食走同一条 `resolveStallEffects`：按挂价算出一整套五维当场结算，
 * 货再照常进储物篮 —— **同一份物资被算了两回**（买的时候一次，做成菜吃的时候又一次）。
 *
 * ## 这条测试守三件事
 *
 * 1. 买生鲜原料 → 饱腹、娱乐、精力的值**一点不动**；
 * 2. 只留社交那 4 点（逛摊、跟摊主搭话也是件事）；
 * 3. 回执必须把「只是买回来了，还没下肚」说在明面上 —— 玩家困惑的正是这一点。
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const { LifeWorld } = await import('../src/world.ts');
const { LIFE_DEFAULTS } = await import('../src/config.ts');

const NOW = new Date('2026-12-10T12:35:00+08:00');

/** 城服只回答两件事：摊位列表、买单成功。 */
function stubTown() {
  const real = globalThis.fetch;
  globalThis.fetch = async (input) => {
    const url = String(input instanceof URL ? input : input?.url ?? input);
    const json = (o) => ({ ok: true, status: 200, json: async () => o });
    if (url.includes('/town/stalls')) {
      return json({
        stalls: [{
          id: 'st-grape',
          item: '巨峰紫葡萄',
          price: 15,
          stock: 5,
          seller: '猫猫',
          category: 'produce',
          freshVeg: true,
        }],
      });
    }
    if (url.includes('/town/buy')) {
      return json({ ok: true, item: '巨峰紫葡萄', price: 15, category: 'produce', freshVeg: true });
    }
    return json({ ok: true });
  };
  return () => { globalThis.fetch = real; };
}

async function buyOne() {
  const dir = mkdtempSync(join(tmpdir(), 'life-buy-raw-'));
  writeFileSync(join(dir, 'meet-uid.txt'), 'uid-test-0000001', 'utf8');
  const w = new LifeWorld({
    cfg: { ...LIFE_DEFAULTS(), enabled: true, townUrl: 'https://town.test' },
    dataDir: dir,
    botName: '大肥鱼',
    now: () => NOW,
  });
  await w.start({
    log: { trace() {}, debug() {}, info() {}, warn() {}, error() {} },
    pushEvent: async (e) => e,
    store: {},
    drainPendingEvents: async () => [],
  });
  w.state.vitals.food = 50;
  w.state.vitals.fun = 50;
  w.state.vitals.energy = 50;
  w.state.vitals.social = 50;
  w.state.money.cash = 500;
  w.state.money.ownCash = 500;
  w.state.updatedAt = NOW.toISOString();

  const r = await w.tools().find((t) => t.name === 'life_buy').handler({ stall_id: 'st-grape' });
  return { w, dir, r };
}

test('买生鲜原料：饱腹/娱乐/精力一点不动，只涨社交', async () => {
  const restore = stubTown();
  const { w, dir, r } = await buyOne();
  try {
    assert.equal(r.isError, undefined, `不该报错：${r.text}`);
    assert.equal(w.state.vitals.food, 50, `买了没吃不该饱：${r.text}`);
    assert.equal(w.state.vitals.fun, 50, '买了没玩不该开心');
    assert.equal(w.state.vitals.energy, 50, '买了没喝不该提神');
    assert.equal(w.state.vitals.social, 54, '逛摊跟摊主搭两句话，社交 +4 是合理的');
    assert.ok(w.state.pantry.some((x) => x.name === '巨峰紫葡萄' && x.qty > 0), '货得进储物篮');
  } finally {
    restore();
    await w.stop?.();
    rmSync(dir, { recursive: true, force: true });
  }
});

test('回执把「还没下肚」说清楚（玩家困惑的正是这一点）', async () => {
  const restore = stubTown();
  const { w, dir, r } = await buyOne();
  try {
    assert.match(r.text, /还没下肚/, `回执要说明白：${r.text}`);
    assert.match(r.text, /储物篮/, `得说货去哪了：${r.text}`);
    assert.doesNotMatch(r.text, /饱腹\+\d+/, `不许再播报凭空来的饱腹：${r.text}`);
  } finally {
    restore();
    await w.stop?.();
    rmSync(dir, { recursive: true, force: true });
  }
});
