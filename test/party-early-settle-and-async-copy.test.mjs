import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { LIFE_DEFAULTS } from '../src/config.ts';
import { isBusy } from '../src/state.ts';
import { buildPartyOverviewSlotCard, buildPartyPanelView, normPartyState } from '../src/party.ts';
import { LifeWorld } from '../src/world.ts';

function makeWorld(opts = {}) {
  const dir = mkdtempSync(join(tmpdir(), 'life-party-early-'));
  let curNow = new Date(opts.nowIso ?? '2027-05-10T15:00:00+08:00');
  const deferred = [];
  const pushed = [];
  const world = new LifeWorld({
    cfg: { ...LIFE_DEFAULTS(), enabled: true, hubUrl: 'https://hub.example.test', ...(opts.cfg ?? {}) },
    dataDir: dir,
    botName: '大肥鱼',
    now: () => curNow,
    rnd: opts.rnd ?? (() => 0.2),
  });
  const host = {
    log: { trace() {}, debug() {}, info() {}, warn() {}, error() {} },
    pushEvent: async (e) => { pushed.push(e); return e; },
    pushDeferred: (spec, meta) => deferred.push({ spec, meta }),
    store: {},
    drainPendingEvents: async () => [],
  };
  return {
    dir,
    world,
    host,
    deferred,
    pushed,
    setNow: (iso) => { curNow = new Date(iso); },
    cleanup: () => rmSync(dir, { recursive: true, force: true }),
  };
}

function attachHubAuth(ctx) {
  const auth = {
    schema: 1,
    hubUrl: 'https://hub.example.test',
    petId: 'pet_host',
    token: 'tok_test',
    displayName: '大肥鱼',
    updatedAt: '2027-05-10T00:00:00.000Z',
  };
  writeFileSync(join(ctx.dir, 'coopanion-hub-auth.json'), JSON.stringify(auth));
  ctx.world.hubAuth = auth;
  ctx.world.hubTownReady = true;
}

function jsonOk(data, status = 200) {
  return new Response(JSON.stringify({ ok: true, data }), {
    status,
    headers: { 'content-type': 'application/json' },
  });
}

function jsonErr(code, message, status = 400) {
  return new Response(JSON.stringify({ ok: false, error: { code, message } }), {
    status,
    headers: { 'content-type': 'application/json' },
  });
}

test('1. action="settle" 与别名 "start" 成功提前开席：settleReason=early、清 activeHosted、写历史、面板显示「提前开席」', async () => {
  const prevFetch = globalThis.fetch;
  for (const action of ['settle', 'start']) {
    const ctx = makeWorld();
    const calls = [];
    try {
      await ctx.world.start(ctx.host);
      attachHubAuth(ctx);
      const st = ctx.world.state;
      const partyId = `pty_early_${action}`;
      st.partyState = {
        activeHosted: {
          partyId,
          scope: 'same_town',
          theme: '春末晚茶局',
          festivalId: '',
          note: '早点坐下聊',
          maxGuests: 3,
          guestCount: 1,
          hostFeeOwn: 30,
          status: 'open',
          expiresAt: '2027-05-11T07:00:00.000Z',
          createdAt: '2027-05-10T07:00:00.000Z',
          mode: 'hub',
        },
        pendingHost: null,
        rewardTimestamps: [],
        history: [],
        pendingCancelIds: [],
        refundedPartyIds: [],
      };
      globalThis.fetch = async (url, init = {}) => {
        const u = String(url);
        const headers = Object.fromEntries(new Headers(init.headers).entries());
        calls.push({ url: u, method: init.method ?? 'GET', headers, body: init.body ? JSON.parse(String(init.body)) : null });
        if (u.endsWith('/v1/party/settle')) {
          return jsonOk({
            partyId,
            status: 'settled',
            replayed: false,
            summary: {
              partyId,
              hostPetId: 'pet_host',
              hostName: '大肥鱼',
              townId: 'lanzhou',
              scope: 'same_town',
              theme: '春末晚茶局',
              festivalId: '',
              note: '早点坐下聊',
              maxGuests: 3,
              guestCount: 1,
              hostFeeOwn: 30,
              npcFallback: false,
              settleReason: 'early',
              settledAt: '2027-05-10T08:00:00.000Z',
              guests: [{
                guestPetId: 'pet_g1',
                displayName: '阿青',
                townId: 'lanzhou',
                giftName: '桂花绿豆糕',
                giftValue: 22,
                giftKind: 'dish',
                newbieExempt: false,
                note: '趁热吃',
                eggType: 'tea_toast',
                eggResult: { outcome: 'toast', label: '茶签雅句', text: '风轻茶暖。', effects: { cozy: 3 } },
                joinedAt: '2027-05-10T07:30:00.000Z',
              }],
              eggHighlights: [{ guestPetId: 'pet_g1', displayName: '阿青', eggType: 'tea_toast', label: '茶签雅句' }],
              summaryText: '「春末晚茶局」聚会由 大肥鱼 发起，共 1 位街坊赴约，已提前开席，按当前入座人数收束。',
            },
          });
        }
        return jsonErr('UNEXPECTED', u, 500);
      };

      const social = ctx.world.tools().find((t) => t.name === 'life_social');
      const res = await social.handler({ kind: 'party', action });
      assert.equal(calls.length, 1);
      assert.ok(calls[0].url.endsWith('/v1/party/settle'));
      assert.equal(calls[0].method, 'POST');
      assert.ok(calls[0].headers['idempotency-key'], '必须携带 Idempotency-Key');
      assert.deepEqual(calls[0].body, { partyId });

      assert.match(res.text, /已提前开席/);
      assert.match(res.text, /入座 1 人/);
      assert.match(res.text, /桂花绿豆糕/);
      assert.equal(st.partyState.activeHosted, null, '结算后须清理 activeHosted');
      assert.equal(st.partyState.history.length, 1);
      assert.equal(st.partyState.history[0].settleReason, 'early');

      const norm = normPartyState(st.partyState);
      assert.equal(norm.history[0].settleReason, 'early');

      const panelView = buildPartyPanelView(st.partyState, Date.parse('2027-05-10T08:05:00.000Z'));
      assert.equal(panelView.activeHosted, null);
      assert.equal(panelView.history[0].reasonLabel, '提前开席');
      assert.ok(ctx.deferred.some((d) => String(d.meta?.sender ?? d.spec ?? '').includes(`party-settled:${partyId}`) || JSON.stringify(d).includes(partyId)), '应推送结算延迟消息');
      await ctx.world.stop();
    } finally {
      globalThis.fetch = prevFetch;
      ctx.cleanup();
    }
  }
});

test('2. 本地缓存 guestCount=0 时仍直连 Hub POST /v1/party/settle；400 PARTY_NO_GUESTS 指引取消', async () => {
  const prevFetch = globalThis.fetch;
  const ctx = makeWorld();
  const settleCalls = [];
  try {
    await ctx.world.start(ctx.host);
    attachHubAuth(ctx);
    const st = ctx.world.state;
    st.partyState = {
      activeHosted: {
        partyId: 'pty_zero_cache',
        scope: 'same_town',
        theme: '雨天煮茶',
        festivalId: '',
        note: '',
        maxGuests: 3,
        guestCount: 0,
        hostFeeOwn: 30,
        status: 'open',
        expiresAt: '2027-05-11T07:00:00.000Z',
        createdAt: '2027-05-10T07:00:00.000Z',
        mode: 'hub',
      },
      pendingHost: null,
      rewardTimestamps: [],
      history: [],
      pendingCancelIds: [],
      refundedPartyIds: [],
    };
    globalThis.fetch = async (url, init = {}) => {
      if (String(url).endsWith('/v1/party/settle')) {
        settleCalls.push(JSON.parse(String(init.body)));
        return jsonErr('PARTY_NO_GUESTS', '尚无街坊入席', 400);
      }
      return jsonErr('UNEXPECTED', String(url), 500);
    };

    const social = ctx.world.tools().find((t) => t.name === 'life_social');
    const res = await social.handler({ kind: 'party', action: 'settle' });
    assert.equal(settleCalls.length, 1, '本地 guestCount=0 严禁短路拦截，必须直连 Hub');
    assert.deepEqual(settleCalls[0], { partyId: 'pty_zero_cache' });
    assert.match(res.text, /尚无街坊入席/);
    assert.match(res.text, /cancel|取消/);
    assert.ok(st.partyState.activeHosted, '失败时不得误清 activeHosted');
    await ctx.world.stop();
  } finally {
    globalThis.fetch = prevFetch;
    ctx.cleanup();
  }
});

test('3. cancel 遇 PARTY_HAS_GUESTS 时明确引导调用 action="settle" 提前开席', async () => {
  const prevFetch = globalThis.fetch;
  const ctx = makeWorld();
  try {
    await ctx.world.start(ctx.host);
    attachHubAuth(ctx);
    const st = ctx.world.state;
    st.money.ownCash = 50;
    st.money.cash = 50;
    st.partyState = {
      activeHosted: {
        partyId: 'pty_has_guest',
        scope: 'same_town',
        theme: '桂花午茶',
        festivalId: '',
        note: '',
        maxGuests: 3,
        guestCount: 1,
        hostFeeOwn: 30,
        status: 'open',
        expiresAt: '2027-05-11T07:00:00.000Z',
        createdAt: '2027-05-10T07:00:00.000Z',
        mode: 'hub',
      },
      pendingHost: null,
      rewardTimestamps: [],
      history: [],
      pendingCancelIds: [],
      refundedPartyIds: [],
    };
    globalThis.fetch = async (url) => {
      if (String(url).endsWith('/v1/party/cancel')) {
        return jsonErr('PARTY_HAS_GUESTS', '已有街坊携礼入席，不能单方取消聚会', 409);
      }
      return jsonErr('UNEXPECTED', String(url), 500);
    };

    const social = ctx.world.tools().find((t) => t.name === 'life_social');
    const res = await social.handler({ kind: 'party', action: 'cancel' });
    assert.match(res.text, /action="settle"/);
    assert.match(res.text, /提前开席/);
    assert.equal(st.money.ownCash, 50, '取消失败不得误退款');
    await ctx.world.stop();
  } finally {
    globalThis.fetch = prevFetch;
    ctx.cleanup();
  }
});

test('4. host/status/概览卡/面板文案均声明异步挂起不占时间与提前开席指引，且聚会期间 isBusy() 仍为 false', async () => {
  const prevFetch = globalThis.fetch;
  const ctx = makeWorld();
  try {
    await ctx.world.start(ctx.host);
    attachHubAuth(ctx);
    const st = ctx.world.state;
    st.money.ownCash = 100;
    st.money.cash = 100;
    globalThis.fetch = async (url) => {
      const u = String(url);
      if (u.endsWith('/v1/party/host')) {
        return jsonOk({
          partyId: 'pty_async_1',
          hostPetId: 'pet_host',
          townId: 'lanzhou',
          scope: 'same_town',
          theme: '晚风茶会',
          festivalId: '',
          note: '',
          maxGuests: 3,
          guestCount: 0,
          remainingSeats: 3,
          status: 'open',
          hostFeeOwn: 30,
          summary: {},
          expiresAt: '2027-05-11T07:00:00.000Z',
          settledAt: null,
          createdAt: '2027-05-10T07:00:00.000Z',
          updatedAt: '2027-05-10T07:00:00.000Z',
          guests: [],
          canEarlySettle: false,
          canCancel: true,
          blocksActions: false,
        }, 201);
      }
      if (u.endsWith('/v1/party/status')) {
        return jsonOk({
          activeHosted: {
            partyId: 'pty_async_1',
            hostPetId: 'pet_host',
            townId: 'lanzhou',
            scope: 'same_town',
            theme: '晚风茶会',
            festivalId: '',
            note: '',
            maxGuests: 3,
            guestCount: 1,
            remainingSeats: 2,
            status: 'open',
            hostFeeOwn: 30,
            summary: {},
            expiresAt: '2027-05-11T07:00:00.000Z',
            settledAt: null,
            createdAt: '2027-05-10T07:00:00.000Z',
            updatedAt: '2027-05-10T07:30:00.000Z',
            guests: [],
            role: 'host',
            canEarlySettle: true,
            canCancel: false,
            blocksActions: false,
          },
          openParties: [],
          recentParties: [],
        });
      }
      return jsonErr('UNEXPECTED', u, 500);
    };

    const social = ctx.world.tools().find((t) => t.name === 'life_social');
    const hostRes = await social.handler({ kind: 'party', action: 'host', what: '晚风茶会' });
    assert.match(hostRes.text, /异步挂起不占用桌宠时间/);
    assert.match(hostRes.text, /打工\/出门\/吃饭\/串门/);
    assert.match(hostRes.text, /提前开席/);
    assert.match(hostRes.text, /canEarlySettle=false/);
    assert.match(hostRes.text, /canCancel=true/);
    assert.equal(isBusy(ctx.world.state, new Date('2027-05-10T15:05:00+08:00')), false, '聚会挂起期间 isBusy() 必须为 false');

    const statusRes = await social.handler({ kind: 'party', action: 'status' });
    assert.match(statusRes.text, /异步挂起不占用桌宠时间/);
    assert.match(statusRes.text, /提前开席/);
    assert.match(statusRes.text, /canEarlySettle=true/);
    assert.match(statusRes.text, /canCancel=false/);
    assert.equal(isBusy(ctx.world.state, new Date('2027-05-10T15:35:00+08:00')), false, '有宾客等待中 isBusy() 仍必须为 false');

    // buildPartyOverviewSlotCard：0 人与 >=1 人双分支
    const card0 = buildPartyOverviewSlotCard({
      activeHosted: {
        partyId: 'p0', scope: 'same_town', theme: '早茶', festivalId: '', note: '',
        maxGuests: 3, guestCount: 0, hostFeeOwn: 30, status: 'open',
        expiresAt: '2027-05-11T07:00:00.000Z', createdAt: '2027-05-10T07:00:00.000Z', mode: 'hub',
      },
      pendingHost: null, rewardTimestamps: [], history: [], pendingCancelIds: [], refundedPartyIds: [],
    }, Date.parse('2027-05-10T08:00:00.000Z'));
    assert.match(JSON.stringify(card0), /异步挂起不占时间/);
    assert.match(JSON.stringify(card0), /取消退费/);

    const card1 = buildPartyOverviewSlotCard({
      activeHosted: {
        partyId: 'p1', scope: 'same_town', theme: '早茶', festivalId: '', note: '',
        maxGuests: 3, guestCount: 1, hostFeeOwn: 30, status: 'open',
        expiresAt: '2027-05-11T07:00:00.000Z', createdAt: '2027-05-10T07:00:00.000Z', mode: 'hub',
      },
      pendingHost: null, rewardTimestamps: [], history: [], pendingCancelIds: [], refundedPartyIds: [],
    }, Date.parse('2027-05-10T08:00:00.000Z'));
    assert.match(JSON.stringify(card1), /异步挂起不占时间/);
    assert.match(JSON.stringify(card1), /提前开席/);

    // web/panel-3.17.1-cdcaefce3fb7.js 帮助抽屉与卡片文案
    const panelMod = await import(`../web/panel-3.17.1-cdcaefce3fb7.js?early=${Date.now()}`);
    const helpTxt = JSON.stringify(panelMod.HELP_TOPICS.growth_social_party);
    assert.match(helpTxt, /异步挂起不占桌宠时间/);
    assert.match(helpTxt, /现在提前开席/);
    const panelSrc = readFileSync(new URL('../web/panel-3.17.1-cdcaefce3fb7.js', import.meta.url), 'utf8');
    assert.match(panelSrc, /异步挂起不占桌宠时间，等待期间可照常打工、出门、吃饭或串门/);
    assert.match(panelSrc, /现在提前开席/);
    await ctx.world.stop();
  } finally {
    globalThis.fetch = prevFetch;
    ctx.cleanup();
  }
});
