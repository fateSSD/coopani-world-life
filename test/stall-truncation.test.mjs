/**
 * 鱼市街「摊位隐身」回归（2026-12-05 读者反馈）。
 *
 * 现象：前天挂的三笔未到期摊位（98 元影集、76 元随访案…）在 `life_stall(action="list")`
 * 与面板里都显示 `0/3`，而 Hub 上还在正常卖。
 *
 * 根因两条，都要在这一组里钉死：
 * 1. 客户端只拉 `/v1/market/listings?limit=40`（全服前 40 条），自己的摊子排在 41 名
 *    之后时，回执里一条 `isMine` 都没有；
 * 2. `updateTownStallsCache()` 拿这一页过滤的结果**无条件覆写** `myStallsCache`，
 *    于是「这一页里没有你」直接变成「你一条都没挂」。
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { hubListMyStalls, resetHubMineCapability } from '../src/hub-client.ts';

const { LifeWorld } = await import('../src/world.ts');
const { LIFE_DEFAULTS } = await import('../src/config.ts');

function mkDir() {
  return mkdtempSync(join(tmpdir(), 'life-stall-trunc-'));
}

function makeHost() {
  return {
    log: { trace() {}, debug() {}, info() {}, warn() {}, error() {} },
    pushEvent: async (e) => e,
    store: {},
    drainPendingEvents: async () => [],
  };
}

function listing(id, { mine = false, townId = 'lanzhou-reedpond', item = '手工毛毡挂件', price = 30, expiresAt } = {}) {
  return {
    id,
    townId,
    townName: '兰州·芦花塘',
    sellerPetId: mine ? 'pet_self_01' : `pet_other_${id}`,
    sellerName: mine ? '大肥鱼' : '街坊',
    isMine: mine,
    category: 'craft',
    itemCode: null,
    isSpecialty: false,
    itemName: item,
    unitPrice: price,
    stockTotal: 3,
    stockLeft: 3,
    isCrossTown: false,
    estimatedShippingFee: 0,
    effects: { fun: 8 },
    meta: { freshVeg: false },
    expiresAt: expiresAt ?? new Date(Date.now() + 86_400_000).toISOString(),
  };
}

/**
 * 桩掉 fetch：`/v1/market/listings` 按 town_id / limit 过滤，并像真 Hub 一样回 `total`。
 * 这是复现「全服前 40 条里没有我」的最小环境。
 */
function stubHub(pool, { honorMine = false } = {}) {
  const calls = [];
  const orig = globalThis.fetch;
  globalThis.fetch = async (url) => {
    const u = new URL(String(url), 'http://127.0.0.1');
    calls.push(u);
    if (u.pathname === '/v1/market/listings') {
      const townId = u.searchParams.get('town_id') || '';
      const limit = Math.max(1, Math.round(Number(u.searchParams.get('limit')) || 40));
      let filtered = townId ? pool.filter((l) => l.townId === townId) : pool;
      /*
       * `honorMine: true` 模拟「Hub 已经加上 ?mine=1」；
       * 默认 false 模拟当前线上 Hub：参数被当空气，照样回全服那一页。
       */
      if (honorMine && u.searchParams.get('mine') === '1') filtered = filtered.filter((l) => l.isMine);
      return new Response(JSON.stringify({
        ok: true,
        data: { buyerTownId: 'lanzhou-reedpond', total: filtered.length, listings: filtered.slice(0, limit) },
      }), { status: 200, headers: { 'content-type': 'application/json' } });
    }
    return new Response(JSON.stringify({ ok: true, data: {} }), {
      status: 200, headers: { 'content-type': 'application/json' },
    });
  };
  return { calls, restore: () => { globalThis.fetch = orig; } };
}

/** 能力缓存是进程级的，每个用例先清一遍，免得互相污染。 */
function freshHub() {
  resetHubMineCapability();
}

/** 造一个「全服 45 条、我的 3 条排在第 41 名之后」的池子。 */
function crowdedPool() {
  const pool = [];
  for (let i = 0; i < 42; i += 1) pool.push(listing(`lst_other_${i}`, { item: `街坊手作${i}`, price: 10 + i }));
  pool.push(listing('lst_mine_1', { mine: true, item: '拍立得四季折页影集', price: 98 }));
  pool.push(listing('lst_mine_2', { mine: true, item: '居家理疗调理随访案', price: 76 }));
  pool.push(listing('lst_mine_3', { mine: true, item: '热牛奶配水煮蛋', price: 16 }));
  return pool;
}

test('1. hubListMyStalls：全服前 40 条里没有我时，用本城大页兜底找齐（本城装得下 → complete=true）', async () => {
   freshHub();
 const hub = stubHub(crowdedPool());
  try {
    const res = await hubListMyStalls('http://127.0.0.1:1', 'tok', 'lanzhou-reedpond');
    assert.equal(res.ok, true);
    assert.deepEqual(res.stalls.map((s) => s.id).sort(), ['lst_mine_1', 'lst_mine_2', 'lst_mine_3']);
    /*
     * 本城 45 条 > 200？不，本城只有 45 条，200 的页装得下 —— 所以 complete 是 true。
     * 这里断言的是「找齐了」，而 complete 反映的是「这一页有没有被截断」。
     */
    assert.equal(res.complete, true);
    assert.ok(res.stalls.every((s) => s.isMine));
  } finally {
    hub.restore();
  }
});

test('2. hubListMyStalls：本城页也被截断时再拉全服大页，仍找得到且 complete=false', async () => {
   freshHub();
 /* 本城 300 条（超过 200 上限），我的 2 条排在很后面。 */
  const pool = [];
  for (let i = 0; i < 300; i += 1) pool.push(listing(`lst_local_${i}`, { item: `同城手作${i}` }));
  pool.splice(5, 0, listing('lst_mine_a', { mine: true, item: '热牛奶配水煮蛋', price: 16 }));
  const hub = stubHub(pool);
  try {
    const res = await hubListMyStalls('http://127.0.0.1:1', 'tok', 'lanzhou-reedpond');
    assert.equal(res.ok, true);
    assert.deepEqual(res.stalls.map((s) => s.id), ['lst_mine_a']);
    assert.equal(res.complete, false, '两页都被截断时必须说「不全」，不能谎报完整');
  } finally {
    hub.restore();
  }
});

test('3. 缓存合并：截断且这页没我 → 保留上一轮未过期的自己摊位，绝不清空成 0/3', async () => {
   freshHub();
 const dir = mkDir();
  try {
    const world = new LifeWorld({
      cfg: { ...LIFE_DEFAULTS(), enabled: true },
      dataDir: dir,
      botName: '大肥鱼',
      now: () => new Date('2026-12-05T10:00:00+08:00'),
    });
    await world.start(makeHost());
    const decorateFree = (st) => st;

    /* 上一轮见过三笔（含一笔已过期）。 */
    world.myStallsCache = [
      { id: 'lst_mine_1', seller: '大肥鱼', item: '拍立得四季折页影集', price: 98, stock: 1, isMine: true, expiresAt: '2026-12-06T00:00:00Z' },
      { id: 'lst_mine_2', seller: '大肥鱼', item: '居家理疗调理随访案', price: 76, stock: 1, isMine: true, expiresAt: '2026-12-06T00:00:00Z' },
      { id: 'lst_mine_old', seller: '大肥鱼', item: '陈年旧单', price: 5, stock: 1, isMine: true, expiresAt: '2026-12-01T00:00:00Z' },
    ];
    /* 这一页全是街坊的，一条我的都没有，而且**已被截断**。 */
    world.updateTownStallsCache(
      [listing('lst_other_1'), listing('lst_other_2')],
      '大肥鱼',
      { stalls: [], complete: false },
    );
    assert.deepEqual(
      world.myStallsCache.map((s) => s.id).sort(),
      ['lst_mine_1', 'lst_mine_2'],
      '截断时清空缓存就是那个 bug 本身；过期那条要摘掉',
    );
    assert.equal(world.myStallsTruncated, true);
    /* 街坊摊位不受影响 */
    assert.equal(world.otherStallsCache.length, 2);

    /* 完整且确实为空 → 这时才允许说「你一条都没有」 */
    world.updateTownStallsCache([listing('lst_other_1')], '大肥鱼', { stalls: [], complete: true });
    assert.equal(world.myStallsCache.length, 0);
    assert.equal(world.myStallsTruncated, false);
    await world.stop();
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('4. 缓存合并：专用查询找到的摊位即便不在全服那一页，也要进 myStalls', async () => {
   freshHub();
 const dir = mkDir();
  try {
    const world = new LifeWorld({
      cfg: { ...LIFE_DEFAULTS(), enabled: true },
      dataDir: dir,
      botName: '大肥鱼',
      now: () => new Date('2026-12-05T10:00:00+08:00'),
    });
    await world.start(makeHost());
    const mine = listing('lst_mine_x', { mine: true, item: '拍立得四季折页影集', price: 98 });
    world.updateTownStallsCache(
      [listing('lst_other_1'), listing('lst_other_2')],
      '大肥鱼',
      { stalls: [mine], complete: true },
    );
    assert.deepEqual(world.myStallsCache.map((s) => s.id), ['lst_mine_x']);
    assert.equal(world.myStallsTruncated, false);
    await world.stop();
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('5. life_stall(action="list") 端到端：自己的摊位排在全服第 41 名之后也要报出来', async () => {
   freshHub();
 const dir = mkDir();
  const pool = crowdedPool();
  const hub = stubHub(pool);
  try {
    const { writeHubAuthAtomic } = await import('../src/hub-client.ts');
    const hubUrl = 'http://127.0.0.1:1';
    writeHubAuthAtomic(dir, {
      schema: 1,
      hubUrl,
      petId: 'pet_self_01',
      token: 'tok',
      displayName: '大肥鱼',
      updatedAt: new Date().toISOString(),
    });

    const world = new LifeWorld({
      cfg: { ...LIFE_DEFAULTS(), enabled: true, hubUrl, hubTownId: 'lanzhou-reedpond' },
      dataDir: dir,
      botName: '大肥鱼',
      now: () => new Date('2026-12-05T10:00:00+08:00'),
    });
    await world.start(makeHost());

    const tool = world.tools().find((t) => t.name === 'life_stall');
    assert.ok(tool, '没注册 life_stall');
    const res = await tool.handler({ action: 'list' });
    assert.doesNotMatch(res.text, /还没有你挂着的摊子/, '还是把「排在第 41 名」说成了「你一条都没挂」');
    assert.match(res.text, /3\/3/, `档位格数不对：${res.text}`);
    assert.match(res.text, /拍立得四季折页影集/, '98 元那笔没列出来');
    assert.match(res.text, /居家理疗调理随访案/, '76 元那笔没列出来');
    await world.stop();
  } finally {
    hub.restore();
    rmSync(dir, { recursive: true, force: true });
  }
});

test('6. Hub 支持 mine=1 时走服务端直取：一次请求、complete=true、mode=server', async () => {
  freshHub();
  const hub = stubHub(crowdedPool(), { honorMine: true });
  try {
    const res = await hubListMyStalls('http://127.0.0.1:1', 'tok', 'lanzhou-reedpond');
    assert.equal(res.ok, true);
    assert.equal(res.mode, 'server');
    assert.equal(res.complete, true, '服务端按 petId 精确回，不存在截断');
    assert.deepEqual(res.stalls.map((s) => s.id).sort(), ['lst_mine_1', 'lst_mine_2', 'lst_mine_3']);
    assert.equal(hub.calls.length, 1, '支持 mine=1 时不该再多问一次本城页');
    assert.equal(hub.calls[0].searchParams.get('mine'), '1');
  } finally {
    hub.restore();
  }
});

test('7. Hub 忽略 mine=1 时自动退回兜底，并记住「这个 Hub 不支持」不再白问', async () => {
  freshHub();
  const hub = stubHub(crowdedPool(), { honorMine: false });
  try {
    const first = await hubListMyStalls('http://127.0.0.1:1', 'tok', 'lanzhou-reedpond');
    assert.equal(first.mode, 'fallback');
    assert.deepEqual(first.stalls.map((s) => s.id).sort(), ['lst_mine_1', 'lst_mine_2', 'lst_mine_3']);
    const mineProbes = hub.calls.filter((u) => u.searchParams.get('mine') === '1').length;
    assert.equal(mineProbes, 1, '第一次要试一下');

    const before = hub.calls.length;
    const second = await hubListMyStalls('http://127.0.0.1:1', 'tok', 'lanzhou-reedpond');
    assert.equal(second.mode, 'fallback');
    const probesAfter = hub.calls.slice(before).filter((u) => u.searchParams.get('mine') === '1').length;
    assert.equal(probesAfter, 0, '记住了不支持就别再问了，每 15 分钟白跑一次请求没意义');
  } finally {
    hub.restore();
  }
});
