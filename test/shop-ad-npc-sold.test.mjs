/**
 * 单 35 反馈《小店广告成交后库存下降、鲸账无流水、桌宠无通知》回归：
 * Hub 广告 NPC 成交发 `shop.npc_sold` 事件后，客户端必须补鲸账（shop_sell）并推送 life.market；
 * 缺金额不 ACK 不越游标不推送，修正后重投只入账一次。
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { LIFE_DEFAULTS } from '../src/config.ts';
import { LifeWorld } from '../src/world.ts';
import { writeHubAuthAtomic } from '../src/hub-client.ts';
import { readWhaleLedger } from '../src/ledger.ts';

function makeHost() {
  const pushed = [];
  return {
    pushed,
    log: { trace() {}, debug() {}, info() {}, warn() {}, error() {} },
    pushEvent: async (e) => { pushed.push(e); return e; },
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

test('shop.npc_sold：补鲸账 shop_sell + 推送 life.market；缺金额不 ACK/不越游标；重复事件不重记', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'life-shop-npc-sold-'));
  const now = new Date('2026-12-19T18:30:00.000+08:00');
  const origFetch = globalThis.fetch;
  const acked = [];
  let inboxEvents = [];
  let inboxNextAfterId = 0;
  let world;

  globalThis.fetch = async (url, init) => {
    const u = String(url);
    if (u.includes('/v1/core/pets/me')) return jsonResp({ ok: true, data: { petId: 'pet_me', displayName: '克罗艾', townId: 'beijing' } });
    if (u.includes('/v1/towns/')) return jsonResp({ ok: true, data: { id: 'beijing', name: '北京', streets: [], buffs: {}, metaVersion: 1 } });
    if (u.includes('/v1/whale-bank/info')) return jsonResp({ ok: true, data: baseBankInfo() });
    if (u.includes('/v1/market/listings')) return jsonResp({ ok: true, data: { buyerTownId: 'beijing', listings: [] } });
    if (u.includes('/v1/market/orders')) return jsonResp({ ok: true, data: { orders: [] } });
    if (u.includes('/v1/market/errands')) return jsonResp({ ok: true, data: { errands: [] } });
    if (u.includes('/v1/social/conversations')) return jsonResp({ ok: true, data: { conversations: [] } });
    if (u.includes('/v1/inbox/sync')) return jsonResp({ ok: true, data: { events: inboxEvents, nextAfterId: inboxNextAfterId } });
    if (u.includes('/v1/inbox/ack')) {
      const body = JSON.parse(String(init?.body ?? '{}'));
      if (Array.isArray(body.eventIds)) acked.push(...body.eventIds);
      return jsonResp({ ok: true, data: { ok: true } });
    }
    return jsonResp({ ok: true, data: {} });
  };

  try {
    writeHubAuthAtomic(dir, {
      schema: 1, hubUrl: 'https://hub.example.test', petId: 'pet_me', token: 'tok_me',
      legacyUid: null, displayName: '克罗艾', updatedAt: now.toISOString(),
    });
    const host = makeHost();
    world = new LifeWorld({
      cfg: { ...LIFE_DEFAULTS(), enabled: true, hubUrl: 'https://hub.example.test', hubTownId: 'beijing', weatherMode: 'builtin' },
      dataDir: dir, botName: '克罗艾', now: () => now,
    });
    await world.start(host);
    await new Promise((r) => setTimeout(r, 20));
    acked.length = 0;
    host.pushed.length = 0;

    // 1) 正常广告 NPC 成交事件：入鲸账 + 推送桌宠
    inboxEvents = [{
      id: 21, eventType: 'shop.npc_sold', refId: 'ad_x:2026-12-19:10', createdAt: now.toISOString(),
      payload: {
        shopId: 'shp_1', shopName: '迪普昔客', itemId: 'shi_1', itemName: '枇杷金桔润喉膏',
        qty: 1, netAmount: 16, adId: 'ad_x', hourBucket: '2026-12-19:10',
      },
    }];
    inboxNextAfterId = 21;
    await world.refreshTownMarket(world.stateGeneration);
    assert.deepEqual(acked, [21]);
    assert.equal(world.hubInboxCursor, 21);
    let recs = readWhaleLedger(dir);
    assert.equal(recs.length, 1);
    assert.equal(recs[0].id, 'whale-inbox-21');
    assert.equal(recs[0].kind, 'income');
    assert.equal(recs[0].amount, 16);
    assert.equal(recs[0].source, 'shop_sell');
    assert.equal(recs[0].itemName, '枇杷金桔润喉膏');
    assert.equal(recs[0].qty, 1);
    assert.match(recs[0].note ?? '', /街口招贴带来成交/);
    const pushed = host.pushed.filter((p) => p.type === 'life.market');
    assert.equal(pushed.length, 1);
    assert.match(String(pushed[0].text), /迪普昔客/);
    assert.match(String(pushed[0].text), /枇杷金桔润喉膏/);
    assert.match(String(pushed[0].text), /16 鲸/);

    // 2) 金额缺失：不 ACK、不推新通知、不推进游标
    acked.length = 0;
    inboxEvents = [{
      id: 22, eventType: 'shop.npc_sold', refId: 'ad_y:2026-12-19:10', createdAt: now.toISOString(),
      payload: { shopName: '迪普昔客', itemName: '枇杷金桔润喉膏', qty: 1, adId: 'ad_y', hourBucket: '2026-12-19:10' },
    }];
    inboxNextAfterId = 22;
    await world.refreshTownMarket(world.stateGeneration);
    assert.deepEqual(acked, []);
    assert.equal(world.hubInboxCursor, 21);
    assert.equal(host.pushed.filter((p) => p.type === 'life.market').length, 1);
    assert.equal(readWhaleLedger(dir).length, 1);

    // 3) 修正金额后重投：入账并 ACK 一次；同事件重投不重复记账
    inboxEvents = [{
      id: 22, eventType: 'shop.npc_sold', refId: 'ad_y:2026-12-19:10', createdAt: now.toISOString(),
      payload: {
        shopId: 'shp_1', shopName: '迪普昔客', itemId: 'shi_1', itemName: '枇杷金桔润喉膏',
        qty: 2, netAmount: 28, adId: 'ad_y', hourBucket: '2026-12-19:10',
      },
    }];
    await world.refreshTownMarket(world.stateGeneration);
    assert.deepEqual(acked, [22]);
    recs = readWhaleLedger(dir);
    assert.equal(recs.length, 2);
    assert.equal(recs.find((r) => r.id === 'whale-inbox-22')?.amount, 28);
    assert.equal(host.pushed.filter((p) => p.type === 'life.market').length, 2);
    await world.refreshTownMarket(world.stateGeneration);
    assert.equal(readWhaleLedger(dir).filter((r) => r.id === 'whale-inbox-22').length, 1);
  } finally {
    globalThis.fetch = origFetch;
    if (world) await world.stop();
    rmSync(dir, { recursive: true, force: true });
  }
});
