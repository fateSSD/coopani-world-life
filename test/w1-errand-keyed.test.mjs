import test from 'node:test';
import assert from 'node:assert/strict';
import { hubCreateErrandKeyed, hubGetErrandKeyed, hubGetHealthCapabilities } from '../src/hub-client.ts';
import { normFarmHelper, refundExpiredErrand, runFarmHelperCatchup } from '../src/ranch.ts';
import { freshState } from '../src/state.ts';

const REC = {
  id: 'err_1', townId: 'beijing', requesterPetId: 'me', errandKind: 'farm_care', title: '农牧代管',
  rewardPrice: 6, estMinutes: 17, status: 'open', expiresAt: '2026-12-27T21:00:00.000Z', createdAt: '2026-12-27T15:00:00.000Z',
};
const payload = { townId: 'beijing', errandKind: 'farm_care', title: '农牧代管', rewardPrice: 6, estMinutes: 17, payload: { workPlots: 1, workPens: 0 } };

test('keyed 邻里委托：原意图头字段、200/201 回放、封键/冲突/404/查无语义', async () => {
  const orig = globalThis.fetch;
  const calls = [];
  let next = null;
  globalThis.fetch = async (input, init = {}) => {
    calls.push({ url: String(input), method: init.method || 'GET', headers: new Headers(init.headers), body: init.body ? JSON.parse(init.body) : null });
    const r = typeof next === 'function' ? next(String(input), init) : next;
    return r;
  };
  try {
    next = Response.json({ ok: true, data: REC }, { status: 201 });
    const r1 = await hubCreateErrandKeyed('https://hub.invalid', 'tok', payload, 'errand-k1');
    assert.equal(r1.ok, true);
    assert.equal(r1.errand.id, 'err_1');
    assert.equal(calls[0].url, 'https://hub.invalid/v1/errands/keyed');
    assert.equal(calls[0].method, 'POST');
    assert.equal(calls[0].headers.get('idempotency-key'), 'errand-k1');
    assert.equal(calls[0].body.townId, 'beijing');
    assert.equal(calls[0].body.errandKind, 'farm_care');
    assert.equal(calls[0].body.title, '农牧代管');
    assert.equal(calls[0].body.rewardPrice, 6);
    assert.equal(calls[0].body.estMinutes, 17);
    assert.deepEqual(calls[0].body.payload, { workPlots: 1, workPens: 0 });
    assert.equal('sealIfAbsent' in calls[0].body, false);

    next = Response.json({ ok: true, data: { ...REC, status: 'completed' } }, { status: 200 });
    const r2 = await hubCreateErrandKeyed('https://hub.invalid', 'tok', payload, 'errand-k1', { sealIfAbsent: true });
    assert.equal(r2.ok, true);
    assert.equal(r2.errand.status, 'completed');
    assert.equal(calls[1].body.sealIfAbsent, true);
    assert.equal(calls[1].headers.get('idempotency-key'), 'errand-k1');

    next = Response.json({ ok: false, error: { code: 'ERRAND_REQUEST_SEALED', message: 'sealed' } }, { status: 409 });
    const r3 = await hubCreateErrandKeyed('https://hub.invalid', 'tok', payload, 'errand-k1', { sealIfAbsent: true });
    assert.equal(r3.ok, false);
    assert.equal(r3.sealed, true);
    assert.equal(r3.uncertain, undefined);

    next = Response.json({ ok: false, error: { code: 'ERRAND_REQUEST_CONFLICT', message: 'conflict' } }, { status: 409 });
    const r4 = await hubCreateErrandKeyed('https://hub.invalid', 'tok', payload, 'errand-k1');
    assert.equal(r4.ok, false);
    assert.equal(r4.conflict, true);

    next = Response.json({ ok: false, error: { code: 'NOT_FOUND', message: 'route' } }, { status: 404 });
    const r5 = await hubCreateErrandKeyed('https://hub.invalid', 'tok', payload, 'errand-k1');
    assert.equal(r5.ok, false);
    assert.equal(r5.unsupported, true);
    assert.equal(r5.sealed, undefined);

    next = Response.json({ ok: false, error: { code: 'ERRAND_REQUEST_NOT_FOUND', message: 'missing' } }, { status: 404 });
    const g1 = await hubGetErrandKeyed('https://hub.invalid', 'tok', 'errand-k1');
    assert.equal(g1.ok, false);
    assert.equal(g1.notFound, true);
    assert.equal(g1.uncertain, undefined);
    assert.equal(calls.at(-1).method, 'GET');
    assert.equal(calls.at(-1).headers.get('idempotency-key'), 'errand-k1');

    next = Response.json({ ok: false, error: { code: 'ERRAND_REQUEST_SEALED', message: 'sealed' } }, { status: 409 });
    const g2 = await hubGetErrandKeyed('https://hub.invalid', 'tok', 'errand-k1');
    assert.equal(g2.sealed, true);

    next = Response.json({ ok: true, data: { ...REC, status: 'cancelled' } }, { status: 200 });
    const g3 = await hubGetErrandKeyed('https://hub.invalid', 'tok', 'errand-k1');
    assert.equal(g3.ok, true);
    assert.equal(g3.errand.status, 'cancelled');
  } finally {
    globalThis.fetch = orig;
  }
});

test('委托原意图/原键与待单请求在归一化后保留', () => {
  const h = normFarmHelper({
    pendingErrand: { stallId: 'err_old', day: '2026-12-27', mode: 'care', wage: 6, minutes: 17, postedAt: '2026-12-27T15:00:00.000Z', expiresAt: '2026-12-27T21:00:00.000Z', requestKey: 'errand-k1' },
    pendingErrandRequest: {
      key: 'errand-k2', day: '2026-12-27', mode: 'full', townId: 'beijing', errandKind: 'farm_full',
      title: '全托', rewardPrice: 20, estMinutes: 40, payload: { workPlots: 2, workPens: 1 },
      createdAt: '2026-12-27T15:00:00.000Z', reservationId: 'errandreq:errand-k2', originDateKey: '2026-12-27',
    },
  });
  assert.equal(h.pendingErrand.requestKey, 'errand-k1');
  assert.equal(h.pendingErrandRequest.key, 'errand-k2');
  assert.equal(h.pendingErrandRequest.errandKind, 'farm_full');
  assert.equal(h.pendingErrandRequest.rewardPrice, 20);
  assert.deepEqual(h.pendingErrandRequest.payload, { workPlots: 2, workPens: 1 });
});

test('GET /health data.capabilities 仅严格布尔 true 视为支持：两项独立、无缓存、失败/缺失/旧服均为 false', async () => {
  const orig = globalThis.fetch;
  const calls = [];
  let next = null;
  globalThis.fetch = async (input, init = {}) => {
    calls.push({ url: String(input), method: init.method || 'GET', cache: init.cache, headers: new Headers(init.headers) });
    if (typeof next === 'function') return next();
    return next;
  };
  try {
    const health = (caps) => Response.json({ ok: true, data: { service: 'coopanion-hub', version: '1.3.0', status: 'healthy', ...(caps === undefined ? {} : { capabilities: caps }) } });
    next = health({ marketTradeCapped: true, errandsKeyed: true });
    const both = await hubGetHealthCapabilities('https://hub.invalid');
    assert.equal(both.ok, true);
    assert.deepEqual(both.capabilities, { marketTradeCapped: true, errandsKeyed: true });
    assert.equal(calls.at(-1).url, 'https://hub.invalid/health');
    assert.equal(calls.at(-1).cache, 'no-store');
    assert.equal(calls.at(-1).headers.get('authorization'), null, '健康检查免鉴权');

    // 两项能力独立
    next = health({ marketTradeCapped: true });
    assert.deepEqual((await hubGetHealthCapabilities('https://hub.invalid')).capabilities, { marketTradeCapped: true, errandsKeyed: false });
    next = health({ marketTradeCapped: false, errandsKeyed: true });
    assert.deepEqual((await hubGetHealthCapabilities('https://hub.invalid')).capabilities, { marketTradeCapped: false, errandsKeyed: true });

    // 非严格 true / 缺失 / 旧服缺字段 / 错误类型
    for (const caps of [{}, { marketTradeCapped: 'true', errandsKeyed: 1 }, { marketTradeCapped: null, errandsKeyed: true }, undefined]) {
      next = health(caps);
      const r = await hubGetHealthCapabilities('https://hub.invalid');
      assert.equal(r.ok, true);
      assert.deepEqual(r.capabilities, { marketTradeCapped: false, errandsKeyed: caps?.errandsKeyed === true }, '非严格布尔不得放行');
    }

    // 旧服 404 / 500 / 网络异常 / 坏 JSON -> 不支持
    next = () => Response.json({ ok: false, error: { code: 'NOT_FOUND', message: 'no health' } }, { status: 404 });
    assert.deepEqual((await hubGetHealthCapabilities('https://hub.invalid')).capabilities, { marketTradeCapped: false, errandsKeyed: false });
    next = () => new Response('boom', { status: 500 });
    assert.deepEqual((await hubGetHealthCapabilities('https://hub.invalid')).capabilities, { marketTradeCapped: false, errandsKeyed: false });
    next = () => { throw new Error('network down'); };
    const down = await hubGetHealthCapabilities('https://hub.invalid');
    assert.equal(down.ok, false);
    assert.deepEqual(down.capabilities, { marketTradeCapped: false, errandsKeyed: false });

    // 严格信封：必须 HTTP 成功且原始 ok===true 且 data 为对象且 data.capabilities 下对应字段 true；缺 data 不得回落顶层
    const fullCaps = { marketTradeCapped: true, errandsKeyed: true };
    const badEnvelopes = [
      ['root', { ok: true, capabilities: fullCaps }],
      ['nullRoot', { ok: true, data: null, capabilities: fullCaps }],
      ['noOk', { data: fullCaps }],
      ['stringOk', { ok: 'false', data: { capabilities: fullCaps } }],
      ['zeroOk', { ok: 0, data: { capabilities: fullCaps } }],
      ['nullOk', { ok: null, data: { capabilities: fullCaps } }],
      ['falseOk', { ok: false, data: { capabilities: fullCaps } }],
      ['wrongSlot', { ok: true, data: fullCaps }],
      ['partialRoot', { ok: true, capabilities: fullCaps, data: {} }],
      ['noData', { ok: true }],
      ['badArray', { ok: true, data: { capabilities: [fullCaps] } }],
    ];
    for (const [label, body] of badEnvelopes) {
      next = () => Response.json(body, { status: 200 });
      const r = await hubGetHealthCapabilities('https://hub.invalid');
      assert.deepEqual(r.capabilities, { marketTradeCapped: false, errandsKeyed: false }, label + ' 不得放行');
    }
    next = () => Response.json({ ok: true, data: { capabilities: fullCaps } }, { status: 503 });
    assert.deepEqual((await hubGetHealthCapabilities('https://hub.invalid')).capabilities, { marketTradeCapped: false, errandsKeyed: false });
    next = () => new Response(null, { status: 204 });
    assert.deepEqual((await hubGetHealthCapabilities('https://hub.invalid')).capabilities, { marketTradeCapped: false, errandsKeyed: false });

    // 不缓存：同一地址两次探测按本次响应变化（不沿用旧值）
    const before = calls.length;
    next = health({ marketTradeCapped: false, errandsKeyed: false });
    assert.deepEqual((await hubGetHealthCapabilities('https://hub.invalid')).capabilities, { marketTradeCapped: false, errandsKeyed: false });
    next = health({ marketTradeCapped: true, errandsKeyed: true });
    assert.deepEqual((await hubGetHealthCapabilities('https://hub.invalid')).capabilities, { marketTradeCapped: true, errandsKeyed: true });
    assert.equal(calls.length - before, 2, '每次新意图都重新 GET /health，不缓存');
  } finally {
    globalThis.fetch = orig;
  }
});

test('keyed 跨日/到期仅服务器终态或原子取消退预扣，不叠扣本地帮手；本地旧委托保留本地到期兼容', () => {
  const prev = new Date('2026-12-27T21:00:00+08:00');
  const next = new Date('2026-12-28T00:03:00+08:00');
  const mk = () => {
    const st = freshState(prev);
    st.money.ownCash = 386; st.money.allowanceCash = 500; st.money.cash = 886; st.money.spent = 19;
    st.farmHelper.mode = 'care';
    st.farmHelper.dailyWage = 12;
    st.farmHelper.lastRunDay = '2026-12-27';
    st.farmHelper.pendingErrand = {
      stallId: 'err1', day: '2026-12-27', mode: 'care', wage: 6, minutes: 17,
      postedAt: '2026-12-27T14:57:00.000Z', expiresAt: '2026-12-27T20:57:00.000Z', requestKey: 'errand-k',
    };
    st.farm.plots = [{
      id: 'p1', seedId: 'scallion', name: '香葱', plantedAt: prev.toISOString(),
      matureAt: new Date(next.getTime() + 86_400_000).toISOString(), wateredAt: '', wateredDay: '',
      waterCount: 0, baseYield: 2, solarBonus: false, source: 'home',
    }];
    return st;
  };
  // 原单 open/待核跨日：本地到期也不退、不清、不另发；次日不叠扣本地 12 工资、不浇水
  const st = mk();
  assert.equal(refundExpiredErrand(st, next), null);
  assert.equal(st.farmHelper.pendingErrand?.stallId, 'err1');
  assert.equal(st.farmHelper.pendingErrand?.requestKey, 'errand-k');
  assert.equal(st.money.ownCash, 386);
  const run = runFarmHelperCatchup(st, next);
  assert.equal(run, null, '未终结委托占用今日承诺，不运行本地帮手工资/劳作');
  assert.equal(st.money.ownCash, 386);
  assert.equal(st.farm.plants?.length ?? st.farm.plots.length, 1);
  assert.equal(st.farm.plots[0].wateredDay, '');
  assert.equal(st.farmHelper.pendingErrand?.stallId, 'err1');
  // 明确终态/原子取消后的 force 才退预扣一次并冲原桶凭据
  const ref = refundExpiredErrand(st, next, { force: true });
  assert.equal(ref?.refunded, 6);
  assert.equal(st.money.ownCash, 392);
  assert.equal(st.farmHelper.pendingErrand, null);
  assert.equal(refundExpiredErrand(st, next, { force: true }), null, '不得二次退');
  // 未完成的原意图请求（尚未拿到回执）同样占用今日代管承诺：不叠扣本地工资/不重复干活
  const reqState = mk();
  reqState.farmHelper.pendingErrand = null;
  reqState.farmHelper.pendingErrandRequest = {
    key: 'errand-req', day: '2026-12-27', mode: 'care', townId: 'beijing', errandKind: 'farm_care',
    title: '农牧代管', rewardPrice: 6, estMinutes: 17, payload: { workPlots: 1, workPens: 0 }, createdAt: '2026-12-27T14:57:00.000Z',
  };
  assert.equal(runFarmHelperCatchup(reqState, next), null);
  assert.equal(reqState.money.ownCash, 386);
  assert.equal(reqState.farm.plots[0].wateredDay, '');
  assert.equal(reqState.farmHelper.lastRunDay, '2026-12-27');
  // 本地 Town/旧临时委托（无 requestKey 或 localAutoExpire=true）仍按本地到期兼容
  const local = mk();
  local.farmHelper.pendingErrand.localAutoExpire = true;
  assert.equal(refundExpiredErrand(local, next)?.refunded, 6);
  assert.equal(local.farmHelper.pendingErrand, null);
  const legacy = mk();
  delete legacy.farmHelper.pendingErrand.requestKey;
  assert.equal(refundExpiredErrand(legacy, next)?.refunded, 6);
  assert.equal(legacy.farmHelper.pendingErrand, null);
});
