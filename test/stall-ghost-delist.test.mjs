/**
 * 单 35 反馈《鱼市摆摊异常报告》回归：
 * 1) stock=0 的幽灵摊位不再占格；
 * 2) 同名多条时按名字下架优先命中仍在售那条，多个在售同名要求 stall_id；
 * 3) Hub 返回 LISTING_NOT_OPEN / LISTING_NOT_FOUND 时按终态结清本地缓存与台账并释放格位；
 * 4) 真正的网络/服务端失败仍原样报错、不清缓存、不写结算。
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { LIFE_DEFAULTS } from '../src/config.ts';
import { LifeWorld } from '../src/world.ts';
import { writeHubAuthAtomic } from '../src/hub-client.ts';

function makeHost() {
  let cursor = 0;
  return {
    pushed: [],
    log: { trace() {}, debug() {}, info() {}, warn() {}, error() {} },
    pushEvent: async (e) => { cursor += 1; return { cursor, e }; },
    store: {},
    drainPendingEvents: async () => [],
    broadcastState() {},
  };
}

function jsonResp(body, status = 200) {
  return new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
}

function baseBankInfo(balance = 200) {
  return {
    balance,
    todayBuyUsed: 0, todayBuyLimit: 100, todaySellUsed: 0, todaySellLimit: 100,
    deposits: [],
    barometer: {
      exchangeRate: 1, buyFeeRate: 0, marketTaxRate: 0.05, sellFeeRate: 0.02,
      depositRates: { d7: 0.01, d30: 0.03 }, cpiIndex: 100, cpiDeltaPct: 0,
      marketTemp: '平稳', yesterdayGmv: 100, yesterdayCount: 5, circulatingSupply: 1000,
      centralTreasury: 500, buybackRatePct: 60, townTreasury: 200, townName: '北京',
    },
  };
}

test('幽灵占位不占格；同名下架避开已售罄条；Hub 终态结清本地；500 失败不动本地', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'life-stall-ghost-'));
  const now = new Date('2026-12-19T10:30:00.000+08:00');
  const origFetch = globalThis.fetch;
  const cancelCalls = [];
  const listings = [];
  let world;

  globalThis.fetch = async (url, init) => {
    const u = String(url);
    const method = String(init?.method || 'GET').toUpperCase();
    if (u.includes('/v1/core/pets/me')) return jsonResp({ ok: true, data: { petId: 'pet_me', displayName: '克罗艾', townId: 'beijing' } });
    if (u.includes('/v1/towns/')) return jsonResp({ ok: true, data: { id: 'beijing', name: '北京', streets: [], buffs: {}, metaVersion: 1 } });
    if (u.includes('/v1/whale-bank/info')) return jsonResp({ ok: true, data: baseBankInfo() });
    if (u.includes('/v1/inbox/sync')) return jsonResp({ ok: true, data: { events: [], nextAfterId: 0 } });
    if (u.includes('/v1/market/orders')) return jsonResp({ ok: true, data: { orders: [] } });
    if (u.includes('/v1/market/errands')) return jsonResp({ ok: true, data: { errands: [] } });
    if (u.includes('/v1/social/conversations')) return jsonResp({ ok: true, data: { conversations: [] } });
    if (u.includes('/v1/market/listings') && method === 'GET') {
      return jsonResp({ ok: true, data: { buyerTownId: 'beijing', listings } });
    }
    const delMatch = u.match(/\/v1\/market\/listings\/([^/?]+)$/);
    if (delMatch && method === 'DELETE') {
      const id = decodeURIComponent(delMatch[1]);
      cancelCalls.push(id);
      if (id === 'lst_ghost') {
        return jsonResp({ ok: false, error: { code: 'LISTING_NOT_OPEN', message: '该摊位已处于终态，无需重复下架' } }, 409);
      }
      if (id === 'lst_err') {
        return jsonResp({ ok: false, error: { code: 'HTTP_500', message: 'Hub 暂时抽风' } }, 500);
      }
      return jsonResp({ ok: true, data: { id, status: 'cancelled', stockLeft: 1 } });
    }
    return jsonResp({ ok: true, data: {} });
  };

  try {
    writeFileSync(join(dir, 'meet-uid.txt'), 'uid-test-0000000000000001', 'utf8');
    writeHubAuthAtomic(dir, {
      schema: 1, hubUrl: 'https://hub.example.test', petId: 'pet_me', token: 'tok_me',
      legacyUid: null, displayName: '克罗艾', updatedAt: now.toISOString(),
    });
    const mkListing = (id, itemName, stockLeft, unitPrice) => ({
      id, townId: 'beijing', townName: '北京', sellerPetId: 'pet_me', sellerName: '克罗艾',
      isMine: true, category: 'craft', itemCode: null, isSpecialty: false, itemName, unitPrice,
      stockTotal: 1, stockLeft, isCrossTown: false, estimatedShippingFee: 0, effects: {},
      meta: { payCurrency: 'whale', quality: 'good' },
      createdAt: now.toISOString(), expiresAt: new Date(now.getTime() + 3 * 86_400_000).toISOString(),
    });
    listings.push(
      mkListing('lst_ghost', '全天安全接送台账', 0, 45),
      mkListing('lst_live', '全天安全接送台账', 1, 45),
      mkListing('lst_egg', '鲜鸽蛋', 4, 6),
      mkListing('lst_err', '全天安全接送台账', 1, 50),
    );

    world = new LifeWorld({
      cfg: { ...LIFE_DEFAULTS(), enabled: true, hubUrl: 'https://hub.example.test', hubTownId: 'beijing', weatherMode: 'builtin', homeCity: '北京' },
      dataDir: dir, botName: '克罗艾', now: () => now,
    });
    await world.start(makeHost());
    await new Promise((r) => setTimeout(r, 20));

    const retItem = {
      kind: 'work', name: '全天安全接送台账', qty: 1, jobId: 'driver', jobName: '代驾司机',
      domain: 'driving', quality: 'good', qualityLabel: '良品', value: 45,
    };
    const mkRec = (id, stock, item = '全天安全接送台账') => ({
      id, item, category: 'craft', unitPrice: 45, stock, unitCost: 5, totalCost: 5, usedPantry: 0,
      postedAt: now.toISOString(), expiresAt: new Date(now.getTime() + 3 * 86_400_000).toISOString(),
      returnItems: [{ ...retItem, ...(item === '鲜鸽蛋' ? { kind: 'pantry', name: '鲜鸽蛋' } : {}) }],
    });
    world.state.stallRecords = [
      mkRec('lst_ghost', 0),
      mkRec('lst_live', 1),
      mkRec('lst_err', 1),
      mkRec('lst_egg', 4, '鲜鸽蛋'),
    ];
    world.state.workOutputs = [];

    const stallTool = world.tools().find((t) => t.name === 'life_stall');

    // 1) 列表：幽灵 stock=0 不计入有效摊位，不显示为可下架的在架摊
    const listed = await stallTool.handler({ action: 'list' });
    assert.match(listed.text, /3\/3 格/, '有效摊位只应当算 3 条（鲜鸽蛋 + 2 条在售台账），幽灵不计格');
    assert.equal((listed.text.match(/全天安全接送台账/g) || []).length, 2, '列表只应显示两条在售台账（不显示幽灵）');

    // 2) 按名字下架：同名的幽灵 + 在售 + 另一条在售(err) → 多个在售同名，要求传 stall_id，不乱删
    const amb = await stallTool.handler({ action: 'delist', stall_id: '全天安全接送台账' });
    assert.match(amb.text, /有 2 条同名在售摊位/);
    assert.match(amb.text, /lst_live/);
    assert.match(amb.text, /lst_err/);
    assert.equal(cancelCalls.length, 0, '同名歧义时不得发出下架请求');

    // 3) 显式下架在售那条：成功并退回余货
    const delOk = await stallTool.handler({ action: 'delist', stall_id: 'lst_live' });
    assert.match(delOk.text, /已将摊位「全天安全接送台账」（id:lst_live）从鱼市街下架/);
    assert.match(delOk.text, /未卖出的 1 份已退回仓库：作品仓「全天安全接送台账」×1/);
    assert.deepEqual(cancelCalls, ['lst_live']);
    assert.ok(world.state.stallRecords.find((r) => r.id === 'lst_live')?.returnedAt, '下架成功必须写 returnedAt');
    assert.ok(world.state.workOutputs.some((w) => w.name === '全天安全接送台账' && w.count === 1), '余货必须退回作品仓');

    // 4) 幽灵按 id 下架：Hub 回 409 LISTING_NOT_OPEN → 结清本地并释放格位，不当成失败卡死
    const delGhost = await stallTool.handler({ action: 'delist', stall_id: 'lst_ghost' });
    assert.match(delGhost.text, /已处于结束\/售罄状态/);
    assert.match(delGhost.text, /已清理本地缓存与台账并释放格位/);
    assert.ok(world.state.stallRecords.find((r) => r.id === 'lst_ghost')?.returnedAt, '终态也必须写 returnedAt');
    // 列表改名后由 Hub 只返回仍开放的条目（真实 Hub 不会再把终态条目放进 mine 列表）
    for (const id of ['lst_ghost', 'lst_live']) {
      const i = listings.findIndex((l) => l.id === id);
      if (i >= 0) listings.splice(i, 1);
    }
    const listed2 = await stallTool.handler({ action: 'list' });
    assert.match(listed2.text, /2\/3 格/, '清理后在售应剩 2 条（鲜鸽蛋 + 待测 500 的那条）');

    // 5) 真 500 失败：不动缓存、不写结算、不退货
    const recBefore = world.state.stallRecords.find((r) => r.id === 'lst_err');
    const woBefore = world.state.workOutputs.length;
    const delErr = await stallTool.handler({ action: 'delist', stall_id: 'lst_err' });
    assert.match(delErr.text, /Hub 暂时抽风|没成功/);
    assert.equal(recBefore?.returnedAt, undefined, '500 失败不得写 returnedAt');
    assert.equal(world.state.workOutputs.length, woBefore, '500 失败不得退余货');
    assert.equal(world.state.stallRecords.some((r) => r.id === 'lst_err' && r.returnedAt), false);
    assert.equal(world.myStallsCache.some((s) => s.id === 'lst_err'), true, '500 失败不得清缓存');
    assert.equal(listings.some((l) => l.id === 'lst_err'), true);
  } finally {
    globalThis.fetch = origFetch;
    if (world) await world.stop();
    rmSync(dir, { recursive: true, force: true });
  }
});
