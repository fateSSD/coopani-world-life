import test from 'node:test';
import assert from 'node:assert/strict';
import { hubCreateErrandKeyed, hubGetErrandKeyed } from '../src/hub-client.ts';
import { normFarmHelper } from '../src/ranch.ts';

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
