import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { LifeWorld } from '../src/world.ts';
import { LIFE_DEFAULTS } from '../src/config.ts';
import { freshState, StateStore, localDateKey } from '../src/state.ts';
import { applyPlant } from '../src/farm.ts';
import {
  applyBuyAnimal, applyFeedAnimal, applyNeighborErrandCompleted, runFarmHelperCatchup,
} from '../src/ranch.ts';

const SEND_AT = new Date('2026-12-28T23:52:00+08:00');
const NEXT_AT = new Date('2026-12-29T00:10:00+08:00');
const DAY = '2026-12-28';
const NEXT_DAY = '2026-12-29';
const HUB = 'https://hub.invalid';
const AUTH = {
  schema: 1, hubUrl: HUB, petId: 'pet_me', token: 'tok_test', displayName: '测试鱼',
  updatedAt: SEND_AT.toISOString(),
};

function makeHost() {
  return {
    log: { trace() {}, debug() {}, info() {}, warn() {}, error() {} },
    store: {},
    drainPendingEvents: async () => [],
    pushEvent: async (e) => e,
    pushDeferred: () => 1,
  };
}

function legacyState({ own = 50, spent = 6, withPlot = true, withPen = true, withPending = true, stallId = 'err_0my6k490h9efb7cd0e8d7f289', localAutoExpire = false } = {}) {
  const st = freshState(SEND_AT);
  st.home.tier = 'old';
  st.rentLastDay = '2026-12-29';
  st.allowanceCash = 500;
  st.money.ownCash = 2000;
  st.money.cash = 2500;
  st.farmHelper.mode = 'off';
  st.farmHelper.preferNeighbor = true;
  if (withPlot) {
    const p = applyPlant(st, 'scallion', SEND_AT, undefined, { byUser: true });
    assert.equal(p.ok, true, p.reason);
    p.plot.wateredDay = '';
  }
  if (withPen) {
    const b = applyBuyAnimal(st, 'hen', SEND_AT, { byUser: true });
    assert.equal(b.ok, true, b.reason);
    const f = applyFeedAnimal(st, b.pen.id, SEND_AT, { byUser: true });
    assert.equal(f.ok, true, f.reason);
  }
  Object.assign(st.money, { ownCash: own, allowanceCash: 500, cash: own + 500, spent });
  st.updatedAt = SEND_AT.toISOString();
  st.farmHelper.pendingErrand = withPending ? {
    stallId,
    day: DAY,
    mode: 'care',
    wage: 6,
    minutes: 17,
    postedAt: SEND_AT.toISOString(),
    expiresAt: new Date(SEND_AT.getTime() + 6 * 3_600_000).toISOString(),
    ...(localAutoExpire ? { localAutoExpire: true } : {}),
  } : null;
  return st;
}

async function mkLegacyWorld(opts = {}) {
  const dir = mkdtempSync(join(tmpdir(), 'w1-legacy-errand-'));
  new StateStore(dir).save(legacyState(opts));
  const clock = { now: new Date(NEXT_AT) };
  const cfg = {
    ...LIFE_DEFAULTS(), enabled: true, weatherMode: 'builtin',
    homeCity: '兰州', hubUrl: opts.hub === false ? '' : HUB, hubTownId: 'beijing',
    townUrl: opts.hub === false ? 'http://127.0.0.1:1' : '',
    updateNoticeEnabled: false, curiosityHeartbeatMode: 'off',
    dlcEstateEnabled: true, dlcCareerAcademyEnabled: true,
  };
  if (opts.remoteCleared) { cfg.hubUrl = ''; cfg.townUrl = ''; }
  const world = new LifeWorld({ cfg, dataDir: dir, botName: '测试鱼', now: () => clock.now });
  if (opts.hub !== false) {
    world.hubAuth = { ...AUTH };
    world.ensureHubReady = async () => ({ ...AUTH });
  }
  const hub = { events: [], offline: false, cancelOk: true, calls: [] };
  const origFetch = globalThis.fetch;
  globalThis.fetch = async (input, init = {}) => {
    const url = new URL(String(input?.url ?? input));
    const method = String(init.method || 'GET').toUpperCase();
    hub.calls.push([method, url.pathname]);
    if (url.hostname !== 'hub.invalid') throw Error('unexpected network ' + url.origin);
    if (url.pathname === '/v1/inbox/sync') {
      if (hub.offline) throw Error('network down');
      return Response.json({ ok: true, data: { events: hub.events.splice(0), nextAfterId: 99 } });
    }
    if (url.pathname === '/v1/inbox/ack') return Response.json({ ok: true, data: { ackedCount: 1 } });
    if (url.pathname === '/v1/errands' && method === 'GET') return Response.json({ ok: true, data: { errands: [] } });
    if (url.pathname === '/v1/market/listings') return Response.json({ ok: true, data: { buyerTownId: 'beijing', listings: [] } });
    if (url.pathname === '/v1/market/orders') return Response.json({ ok: true, data: { orders: [] } });
    if (url.pathname === '/v1/social/conversations') return Response.json({ ok: true, data: { conversations: [] } });
    if (/^\/v1\/towns\/[^/]+\/residents$/.test(url.pathname)) return Response.json({ ok: true, data: { residents: [] } });
    if (/^\/v1\/market\/stalls\/mine$/.test(url.pathname) || /^\/v1\/market\/mine$/.test(url.pathname)) {
      return Response.json({ ok: true, data: { stalls: [], complete: true, total: 0 } });
    }
    if (method === 'POST' && /^\/v1\/errands\/[^/]+\/cancel$/.test(url.pathname)) {
      return hub.cancelOk
        ? Response.json({ ok: true, data: { id: 'err_0my6k490h9efb7cd0e8d7f289', status: 'cancelled' } })
        : Response.json({ ok: false, error: { code: 'ERRAND_NOT_OPEN', message: 'not open' } }, { status: 409 });
    }
    return Response.json({ ok: false, error: { code: 'NOT_FOUND', message: 'not found' } }, { status: 404 });
  };
  await world.start(makeHost());
  const tool = (name, args) => world.tools().find((t) => t.name === 'life_' + name).handler(args);
  const mailRefresh = () => world.panelInvoke('growth', 'mailRefresh', []);
  const book = () => {
    const p = join(dir, 'life-ledger.jsonl');
    return existsSync(p)
      ? readFileSync(p, 'utf8').trim().split(/\r?\n/).filter(Boolean).map((l) => JSON.parse(l))
      : [];
  };
  const snap = () => ({
    own: world.state.money.ownCash,
    spent: world.state.money.spent,
    allow: world.state.money.allowanceCash,
    pe: world.state.farmHelper.pendingErrand,
    water: world.state.farm.plots.map((p) => p.wateredDay),
    pens: world.state.ranch.pens.map((p) => [p.fedDay, p.feedCount]),
    book: book().map((x) => [x.source, x.amount]),
  });
  return {
    dir, world, clock, hub, tool, mailRefresh, book, snap,
    pushCompleted: (id = 'err_0my6k490h9efb7cd0e8d7f289', title = '农牧代管·照料(1菜0牧/17分)') => hub.events.push({
      id: 1, eventType: 'errand.completed', refId: id, createdAt: NEXT_AT.toISOString(),
      payload: { errandId: id, title, workerName: '街坊小鱼', rewardPrice: 6 },
    }),
    pushExpired: (id = 'err_0my6k490h9efb7cd0e8d7f289') => hub.events.push({
      id: 2, eventType: 'errand.expired', refId: id, createdAt: NEXT_AT.toISOString(),
      payload: { errandId: id, title: '农牧代管·照料(1菜0牧/17分)', rewardPrice: 6 },
    }),
    async close() {
      globalThis.fetch = origFetch;
      await world.stop().catch(() => {});
      rmSync(dir, { recursive: true, force: true });
    },
  };
}

test('升级旧版有号无键单：mailRefresh 先走按同号完成通知只履约一次（浇水一次、无授权不喂、不退已完成工钱）', async () => {
  const env = await mkLegacyWorld();
  try {
    env.pushCompleted();
    await env.mailRefresh();
    let s = env.snap();
    assert.equal(s.pe, null);
    assert.equal(s.water[0], NEXT_DAY, '原单浇水照常履约');
    assert.deepEqual(s.pens, [[DAY, 1]], '原单 0 牧无饲料授权，不得跨日多喂');
    assert.equal(s.own, 50, '已完成工钱不得退回（原自有 56 已扣 6）');
    assert.equal(s.book.some((x) => x[0] === 'farm_errand_refund'), false);
    assert.equal(s.book.some((x) => x[0] === 'farm_helper'), false);
    // 同号通知重复投递/再次刷新：只履约一次
    env.pushCompleted();
    await env.mailRefresh();
    const again = env.snap();
    assert.deepEqual(again, s, '重复完成通知不得二次浇水/扣费/退款');
  } finally { await env.close(); }
});

test('升级旧版有号无键单：工具首走先推进不得先退工钱；随后同号完成通知补水一次且不喂', async () => {
  const env = await mkLegacyWorld();
  try {
    const res = await env.tool('status', {});
    assert.equal(typeof res.text, 'string');
    await env.world.tick();
    let s = env.snap();
    assert.equal(s.pe?.stallId, 'err_0my6k490h9efb7cd0e8d7f289', '推进时保留原票待同号通知');
    assert.equal(s.own, 50, '推进不得先退已完成工钱');
    assert.equal(s.water[0] === '' || s.water[0] === DAY, true);
    assert.equal(s.book.some((x) => x[0] === 'farm_errand_refund'), false);
    env.pushCompleted();
    await env.mailRefresh();
    s = env.snap();
    assert.equal(s.pe, null);
    assert.equal(s.water[0], NEXT_DAY, '后续同号完成通知补履约浇水');
    assert.deepEqual(s.pens, [[DAY, 1]], '不喂未约定的鸡');
    assert.equal(s.own, 50);
    assert.equal(s.book.some((x) => x[0] === 'farm_errand_refund'), false);
  } finally { await env.close(); }
});

test('升级旧版有号无键单：错号/缺号/断线/镇服列表仅空不退款，恢复后同号通知只履约一次', async () => {
  const env = await mkLegacyWorld();
  try {
    await env.tool('status', {});
    assert.equal(env.snap().pe?.stallId, 'err_0my6k490h9efb7cd0e8d7f289');
    // 断线 + 列表为空：都不能当退款证据（断线时未取走的通知不算已确认，重连前清空合成队列专测错号/缺号）
    env.hub.offline = true;
    env.pushCompleted('err_0my6k490h9efb7cd0e8d7f289');
    await env.mailRefresh();
    assert.equal(env.snap().pe?.stallId, 'err_0my6k490h9efb7cd0e8d7f289');
    assert.equal(env.snap().own, 50);
    env.hub.offline = false;
    env.hub.events.length = 0;
    // 错号与无号事件（即使到达）不得履约或退款
    env.pushCompleted('err_other');
    env.hub.events.push({
      id: 3, eventType: 'errand.completed', refId: '', createdAt: NEXT_AT.toISOString(),
      payload: { title: '农牧代管·照料(1菜0牧/17分)' },
    });
    await env.mailRefresh();
    let s = env.snap();
    assert.equal(s.pe?.stallId, 'err_0my6k490h9efb7cd0e8d7f289', '错号/缺号通知不得清原票');
    assert.equal(s.own, 50);
    assert.equal(s.water[0] === '' || s.water[0] === DAY, true, '未完成原单不得提前浇水');
    assert.ok(env.hub.calls.some(([m, p]) => m === 'GET' && p === '/v1/errands'), '镇服列表被拉取仍不构成退款证据');
    // 恢复/重连同号完成通知：履约一次
    env.pushCompleted('err_0my6k490h9efb7cd0e8d7f289');
    await env.mailRefresh();
    s = env.snap();
    assert.equal(s.pe, null);
    assert.equal(s.water[0], NEXT_DAY);
    assert.deepEqual(s.pens, [[DAY, 1]]);
    assert.equal(s.own, 50);
  } finally { await env.close(); }
});

test('升级旧版有号无键单：过期通知退工钱一次且不浇水喂食；先完成后过期的远端重复通知不再退/履约', async () => {
  // 先过期：退 6 一次，不浇水/不喂
  {
    const env = await mkLegacyWorld();
    try {
      await env.tool('status', {});
      assert.equal(env.snap().pe?.stallId, 'err_0my6k490h9efb7cd0e8d7f289');
      assert.equal(env.snap().own, 50);
      env.pushExpired();
      await env.mailRefresh();
      let s = env.snap();
      assert.equal(s.pe, null);
      assert.equal(s.own, 56, '原取消/到期退还预扣工钱 6');
      assert.equal(s.water[0] === '' || s.water[0] === DAY, true);
      assert.deepEqual(s.pens, [[DAY, 1]]);
      assert.equal(s.book.filter((x) => x[0] === 'farm_errand_refund').length, 1);
      // 重复过期与迟到完成通知都不得再动账/履约
      env.pushExpired();
      env.pushCompleted();
      await env.mailRefresh();
      s = env.snap();
      assert.equal(s.own, 56);
      assert.equal(s.book.filter((x) => x[0] === 'farm_errand_refund').length, 1);
      assert.equal(s.water[0] === '' || s.water[0] === DAY, true);
    } finally { await env.close(); }
  }
  // 先完成再过期（同一批通知）：完成履约一次，过期不得退款
  {
    const env = await mkLegacyWorld();
    try {
      await env.tool('status', {});
      env.pushCompleted();
      env.pushExpired();
      await env.mailRefresh();
      const s = env.snap();
      assert.equal(s.pe, null);
      assert.equal(s.own, 50, '完成后迟到过期通知不得退款');
      assert.equal(s.water[0], NEXT_DAY);
      assert.deepEqual(s.pens, [[DAY, 1]]);
      assert.equal(s.book.some((x) => x[0] === 'farm_errand_refund'), false);
    } finally { await env.close(); }
  }
});

test('升级旧版有号无键单：面板主动撤回仍走镇服确认后退款；新挂委托不得先自行退旧单', async () => {
  const env = await mkLegacyWorld();
  try {
    await env.tool('status', {});
    // 发新委托：有未结清旧单时直接拒绝，不退旧工钱、不另发
    const post = await env.tool('estate', { domain: 'ranch', action: 'post_errand', helper_mode: 'care' });
    assert.match(String(post.text ?? post.reason ?? ''), /未结清|已经挂着/);
    assert.equal(env.snap().pe?.stallId, 'err_0my6k490h9efb7cd0e8d7f289');
    assert.equal(env.snap().own, 50);
    // 面板撤回：假镇服确认成功 -> 退款一次
    const cancel = await env.world.panelInvoke('market', 'cancelErrand', { errandId: 'err_0my6k490h9efb7cd0e8d7f289' });
    assert.equal(cancel.ok, true, cancel.reason);
    const s = env.snap();
    assert.equal(s.pe, null);
    assert.equal(s.own, 56);
    assert.equal(s.book.filter((x) => x[0] === 'farm_errand_refund').length, 1);
    assert.equal(s.water[0] === '' || s.water[0] === DAY, true);
  } finally { await env.close(); }
});

test('旧 Hub 有号无键单清 hubUrl/townUrl 后热切/冷启 life_status 不误退不清号；恢复原服同号终态只履约一次', async () => {
  const ID = 'err_0my6k490h9efb7cd0e8d7f289';
  for (const mode of ['hot', 'cold']) {
    const env = mode === 'cold'
      ? await mkLegacyWorld({ remoteCleared: true })
      : await mkLegacyWorld();
    try {
      if (mode === 'hot') {
        env.world.opts.cfg.hubUrl = '';
        env.world.opts.cfg.townUrl = '';
      }
      assert.equal(env.world.hasRemoteServer(), false, '清服后无远端');
      const res = await env.tool('status', {});
      assert.equal(typeof res.text, 'string');
      let s = env.snap();
      assert.equal(s.pe?.stallId, ID, '清服跨日推进不得清号/退款');
      assert.equal(s.own, 50, '不得提前退回已完成工钱');
      assert.equal(s.book.some((x) => x[0] === 'farm_errand_refund'), false);
      assert.equal(s.water[0] === '' || s.water[0] === DAY, true, '未恢复原服前不得凭 ID 形态主动履约/付款');
      assert.deepEqual(s.pens, [[DAY, 1]]);
      // 清服状态发新委托：不得把可信旧原号当本地过期单退掉或改挂
      const post = await env.tool('estate', { domain: 'ranch', action: 'post_errand', helper_mode: 'care' });
      assert.match(String(post.text ?? post.reason ?? ''), /未结清|已经挂着/);
      assert.equal(env.snap().pe?.stallId, ID);
      assert.equal(env.snap().own, 50);
      // 恢复原服同身份收同号完成通知：只履约一次
      env.world.opts.cfg.hubUrl = HUB;
      env.pushCompleted(ID);
      await env.mailRefresh();
      s = env.snap();
      assert.equal(s.pe, null);
      assert.equal(s.own, 50);
      assert.equal(s.water[0], NEXT_DAY);
      assert.deepEqual(s.pens, [[DAY, 1]]);
      assert.equal(s.book.some((x) => x[0] === 'farm_errand_refund'), false);
      assert.equal(s.book.some((x) => x[0] === 'farm_helper'), false);
      // 重复收信与二次推进不得重复履约或退款
      env.pushCompleted(ID);
      await env.mailRefresh();
      await env.tool('status', {});
      const z = env.snap();
      assert.equal(z.own, 50);
      assert.equal(z.water[0], NEXT_DAY);
      assert.equal(z.book.filter((x) => x[0] === 'farm_errand_refund').length, 0);
      assert.equal(z.book.filter((x) => x[0] === 'farm_helper').length, 0);
    } finally { await env.close(); }
  }
});

test('显式本地到期仍本地退款；纯旧镇非可信格式 ID 仍本地到期；旧版 201 丢失无号无预扣保守不追补', async () => {
  // 显式 localAutoExpire=true：即使原号形态可信也按本地到期处理
  {
    const env = await mkLegacyWorld({ localAutoExpire: true });
    try {
      await env.world.settleBeforeTool(new Date(NEXT_AT));
      const s = env.snap();
      assert.equal(s.pe, null, '显式本地到期仍清退');
      assert.equal(s.own, 56, '退回 6');
      assert.equal(s.book.filter((x) => x[0] === 'farm_errand_refund').length, 1);
    } finally { await env.close(); }
  }
  // 纯旧镇/无关 ID（非旧 Hub err_数字小写9+hex16 形态）在无远端时仍按本地到期
  {
    const env = await mkLegacyWorld({ hub: false, stallId: 'local-old-1' });
    try {
      await env.world.settleBeforeTool(new Date(NEXT_AT));
      const s = env.snap();
      assert.equal(s.pe, null, '纯旧镇旧单仍按本地到期清退');
      assert.equal(s.own, 56, '退回 6');
      assert.equal(s.book.some((x) => x[0] === 'farm_errand_refund'), true);
    } finally { await env.close(); }
  }
  // 旧版首次 201 丢失：未存号也未预扣，无凭据不追补、不猜测
  {
    const env = await mkLegacyWorld({ own: 56, spent: 0, withPending: false });
    try {
      env.pushCompleted('err_lost_unknown');
      await env.mailRefresh();
      const s = env.snap();
      assert.equal(s.pe, null);
      assert.equal(s.own, 56, '无号无预扣不得凭通知追扣或退款');
      assert.deepEqual(s.pens, [[DAY, 1]]);
      assert.equal(s.book.length, 0);
      assert.equal(s.water[0] === '' || s.water[0] === DAY, true);
    } finally { await env.close(); }
  }
});

test('旧版缺 feedReserveCents/工作范围升级：只按原预占超工钱余量与原文范围付饲料，保留浇水/领取/取消', () => {
  const now = new Date('2026-12-29T00:10:00+08:00');
  const mk = (peExtra = {}, opts = {}) => {
    const st = freshState(SEND_AT);
    st.home.tier = 'old'; st.rentLastDay = '2026-12-29';
    st.money.ownCash = 2000; st.money.allowanceCash = 500; st.money.cash = 2500;
    const p = applyPlant(st, 'scallion', SEND_AT, undefined, { byUser: true });
    p.plot.wateredDay = '';
    const b = applyBuyAnimal(st, 'hen', SEND_AT, { byUser: true });
    b.pen.fedDay = '';
    const day = DAY;
    st.curiositySpendBuckets = { [day]: 600 };
    st.curiositySpendReservations = opts.res114 === 'none' ? [] : [{
      reservationId: 'errandreq:legacy', dateKey: day,
      amountCents: opts.amountCents ?? 800, remainingCents: opts.remainingCents ?? 200, consumedCents: opts.consumedCents ?? 600,
      status: 'active', ownOnly: true, createdAtMs: SEND_AT.getTime(), updatedAtMs: SEND_AT.getTime(),
      scope: 'farm_errand_post', opId: 'legacy', walletDebited: true,
    }];
    Object.assign(st.money, { ownCash: 50, allowanceCash: 500, cash: 550, spent: 6 });
    st.farmHelper.pendingErrand = {
      stallId: 'err_old_feed', day, mode: 'care', wage: 6, minutes: 17,
      postedAt: SEND_AT.toISOString(), expiresAt: new Date(SEND_AT.getTime() + 6 * 3600_000).toISOString(),
      ...(opts.res114 === 'none' ? {} : { reservationId: 'errandreq:legacy', originDateKey: day }),
      ...peExtra,
    };
    return st;
  };
  // 1) 旧浇水单缺 feedReserveCents：原预占仅 600 工钱（余 0） -> 跨日不喂、仍浇水、不二次记工钱
  {
    const st = mk({}, { amountCents: 600, remainingCents: 0, consumedCents: 600 });
    const r = applyNeighborErrandCompleted(st, '街坊', now, { title: '农牧代管·照料(1菜0牧/17分)' });
    assert.equal(r.feedPaid, 0);
    assert.equal(st.money.ownCash, 50, '不得跨日补扣饲料 2');
    assert.equal(st.farm.plots[0].wateredDay, NEXT_DAY, '原单浇水仍履约');
    assert.deepEqual([st.ranch.pens[0].fedDay, st.ranch.pens[0].feedCount], ['', 0]);
    assert.equal(st.curiositySpendBuckets[DAY], 600, '工钱不二次记桶');
    assert.notEqual(st.curiositySpendReservations[0]?.status, 'active');
  }
  // 2) 旧单缺字段但原预占含 200 饲料余量且原文 0 牧：原文范围封顶，不得喂
  {
    const st = mk({}, { amountCents: 800, remainingCents: 200, consumedCents: 600 });
    const r = applyNeighborErrandCompleted(st, '街坊', now, { title: '农牧代管·照料(1菜0牧/17分)' });
    assert.equal(r.feedPaid, 0, '原文 0 牧不得动用余量');
    assert.equal(st.money.ownCash, 50);
    assert.equal(st.farm.plots[0].wateredDay, NEXT_DAY);
    assert.equal(st.curiositySpendBuckets[DAY], 600);
  }
  // 3) 旧单缺 feedReserveCents、原文 1 牧、原预占余 200：按余量上限实付 2，原日桶记 800
  {
    const st = mk({}, { amountCents: 800, remainingCents: 200, consumedCents: 600 });
    const r = applyNeighborErrandCompleted(st, '街坊', now, { title: '农牧代管·照料(1菜1牧/20分)' });
    assert.equal(r.feedPaid, 2);
    assert.equal(st.money.ownCash, 48);
    assert.equal(st.curiositySpendBuckets[DAY], 800, '实扣饲料记原日桶');
    assert.deepEqual([st.ranch.pens[0].fedDay, st.ranch.pens[0].feedCount], [NEXT_DAY, 1]);
    assert.equal(st.farm.plots[0].wateredDay, NEXT_DAY);
  }
  // 4) 旧单连预占记录也没有：无凭据按 0，不喂也不改普通照料；仍浇水
  {
    const st = mk({}, { res114: 'none' });
    const r = applyNeighborErrandCompleted(st, '街坊', now, {});
    assert.equal(r.feedPaid, 0);
    assert.equal(st.money.ownCash, 50);
    assert.equal(st.farm.plots[0].wateredDay, NEXT_DAY);
    assert.deepEqual([st.ranch.pens[0].fedDay, st.ranch.pens[0].feedCount], ['', 0]);
  }
  // 5) 新单 feedReserveCents=0（正常只浇水跨日单）不喂；=200 的跨日原约按上限喂
  {
    const st0 = mk({ feedReserveCents: 0 }, { amountCents: 600, remainingCents: 0, consumedCents: 600 });
    assert.equal(applyNeighborErrandCompleted(st0, '街坊', now, { title: '农牧代管·照料(1菜0牧/17分)' }).feedPaid, 0);
    assert.equal(st0.money.ownCash, 50);
    const st2 = mk({ feedReserveCents: 200 }, { amountCents: 800, remainingCents: 200, consumedCents: 600 });
    assert.equal(applyNeighborErrandCompleted(st2, '街坊', now, { title: '农牧代管·照料(1菜1牧/20分)' }).feedPaid, 2);
    assert.equal(st2.money.ownCash, 48);
  }
  // 6) 普通本地自动照料（无预算上限字段）仍照常浇水+喂食，不误伤
  {
    const st = freshState(SEND_AT);
    st.home.tier = 'old';
    st.money.ownCash = 2000; st.money.allowanceCash = 500; st.money.cash = 2500;
    const p = applyPlant(st, 'scallion', SEND_AT, undefined, { byUser: true });
    p.plot.wateredDay = '';
    const b = applyBuyAnimal(st, 'hen', SEND_AT, { byUser: true });
    b.pen.fedDay = '';
    st.farmHelper.mode = 'care';
    st.farmHelper.dailyWage = 12;
    st.farmHelper.lastRunDay = DAY;
    const step = runFarmHelperCatchup(st, now);
    assert.equal(step?.watered, 1);
    assert.equal(step?.fed, 1);
    assert.equal(step?.feedPaid, 2);
    assert.equal(step?.wagePaid, 12);
  }
});
