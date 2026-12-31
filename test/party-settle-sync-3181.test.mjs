import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { LifeWorld } from '../src/world.ts';
import { LIFE_DEFAULTS } from '../src/config.ts';
import { normalize } from '../src/state.ts';
import { buildPartyOverviewSlotCard, ensurePartyState, recordPartyHistory } from '../src/party.ts';

const FORBIDDEN = /她|\b(she|her|hers)\b|芦花塘|芦花木|\u{1FA99}/iu;

function jsonRes(data, status = 200) {
  return new Response(JSON.stringify({ ok: status < 400, data }), {
    status,
    headers: { 'content-type': 'application/json' },
  });
}

function errRes(status, code, message) {
  return new Response(JSON.stringify({ ok: false, error: { code, message } }), {
    status,
    headers: { 'content-type': 'application/json' },
  });
}

function mkHubWorld(nowIso = '2026-12-31T18:20:00+08:00') {
  const dir = mkdtempSync(join(tmpdir(), 'life-party-3181-'));
  let clock = new Date(nowIso);
  const events = [];
  const deferred = [];
  const host = {
    log: { trace() {}, debug() {}, info() {}, warn() {}, error() {} },
    store: {},
    drainPendingEvents: async () => [],
    pushEvent: async (ev) => { events.push(ev); return { ok: true }; },
    pushDeferred: (item, meta) => {
      const rendered = typeof item.render === 'function' ? item.render() : null;
      deferred.push({ item, meta, rendered });
    },
  };
  const world = new LifeWorld({
    dataDir: dir,
    botName: '小银鱼',
    cfg: { ...LIFE_DEFAULTS(), enabled: true, weatherMode: 'builtin', hubUrl: 'https://hub.example.test' },
    now: () => new Date(clock),
  });
  world.hubAuth = {
    hubUrl: 'https://hub.example.test',
    petId: 'pet_host_1',
    token: 'tok_party_1',
    displayName: '小银鱼',
    schema: 1,
    updatedAt: clock.toISOString(),
  };
  world.state.money.ownCash = world.state.money.cash = 300;
  world.state.vitals.social = 40;
  world.state.vitals.fun = 40;
  return {
    world, host, events, deferred, dir,
    setNow: (iso) => { clock = new Date(iso); },
    cleanup: async () => {
      await world.stop();
      rmSync(dir, { recursive: true, force: true });
    },
  };
}

function sampleSettledSummary(partyId = 'pty_full_1', createdAt = '2026-12-31T18:10:00+08:00', settledAt = '2026-12-31T18:11:20+08:00') {
  return {
    partyId,
    hostPetId: 'pet_host_1',
    hostName: '小银鱼',
    townId: 'lanzhou-reedpond',
    scope: 'same_town',
    theme: '冬日暖茶会',
    festivalId: '',
    note: '来喝杯热茶',
    maxGuests: 2,
    guestCount: 2,
    hostFeeOwn: 30,
    settleReason: 'full',
    createdAt,
    settledAt,
    guests: [
      {
        guestPetId: 'pet_g1',
        displayName: '阿白\u0007',
        giftName: '桂花糕\u0007\u0008',
        giftValue: 22,
        eggType: 'tea_toast',
        eggResult: { outcome: 'toast', label: '茶签雅句', text: '风轻茶暖', effects: { cozy: 3 } },
        joinedAt: '2026-12-31T18:10:30+08:00',
      },
      {
        guestPetId: 'pet_g2',
        displayName: '团子',
        giftName: '龙井茶',
        giftValue: 28,
        eggType: 'tea_toast',
        eggResult: { outcome: 'toast', label: '茶签雅句', text: '老友常聚', effects: { pride: 2 } },
        joinedAt: '2026-12-31T18:11:20+08:00',
      },
    ],
    summaryText: '「冬日暖茶会」已满员收席，2 位街坊相聚甚欢。',
  };
}

test('Item 296 P0: action=status 无条件同步 recentParties 已收束场次、清 activeHosted、首行播报明细，且后续 inbox 幂等不双发奖', async () => {
  const ctx = mkHubWorld('2026-12-31T18:15:00+08:00');
  const prevFetch = globalThis.fetch;
  try {
    await ctx.world.start(ctx.host);
    // 故意不设 activeHosted / pendingCancelIds，验证即使本地无挂起记录也能同步 recentParties
    const psInit = ensurePartyState(ctx.world.state);
    psInit.activeHosted = null;
    psInit.pendingCancelIds = [];

    const summary = sampleSettledSummary('pty_full_status_1');
    globalThis.fetch = async (input) => {
      const url = new URL(String(input instanceof URL ? input : input?.url ?? input));
      if (url.pathname === '/v1/party/status') {
        return jsonRes({
          activeHosted: null,
          openParties: [],
          recentParties: [{
            partyId: 'pty_full_status_1',
            hostPetId: 'pet_host_1',
            scope: 'same_town',
            theme: '冬日暖茶会',
            festivalId: '',
            note: '来喝杯热茶',
            maxGuests: 2,
            guestCount: 2,
            hostFeeOwn: 30,
            status: 'settled',
            createdAt: '2026-12-31T18:10:00+08:00',
            settledAt: '2026-12-31T18:11:20+08:00',
            summary,
          }],
        });
      }
      if (url.pathname === '/v1/inbox/sync') {
        return jsonRes({
          events: [{
            id: 901,
            eventType: 'party.settled',
            refId: 'pty_full_status_1',
            payload: summary,
            createdAt: '2026-12-31T18:11:21+08:00',
          }],
          nextAfterId: 901,
        });
      }
      if (url.pathname === '/v1/inbox/ack') return jsonRes({ acked: 1 });
      return jsonRes({});
    };

    const social = ctx.world.tools().find((t) => t.name === 'life_social');
    const res = await social.handler({ kind: 'party', action: 'status' });
    const firstLine = res.text.split('\n')[0];
    assert.match(firstLine, /^刚刚同步到已收束聚会：「冬日暖茶会」已于 18:11 满员收席/);
    assert.match(firstLine, /阿白 带了 桂花糕/);
    assert.match(firstLine, /团子 带了 龙井茶/);
    assert.equal(/[\x00-\x1f]/.test(firstLine), false, '外部控制字符应被 sanitizeExternalText 清洗');
    assert.doesNotMatch(res.text, FORBIDDEN);

    assert.equal(ctx.world.state.partyState.history.length, 1);
    const rec = ctx.world.state.partyState.history[0];
    assert.equal(rec.partyId, 'pty_full_status_1');
    assert.equal(rec.createdAt, '2026-12-31T18:10:00+08:00');
    assert.ok(rec.rewardDelta && rec.rewardDelta.social === 24 && rec.rewardDelta.fun === 18);
    // status 同步使用 silentPush，不额外重复推送
    assert.equal(ctx.events.filter((e) => e.type === 'life.party').length, 0);
    assert.equal(ctx.deferred.filter((d) => d.item.type === 'life.party').length, 0);

    const socialAfterStatus = ctx.world.state.vitals.social;
    const funAfterStatus = ctx.world.state.vitals.fun;

    // 后续 inbox 同一 partyId 到达：必须幂等不双发奖、不重复推送
    await ctx.world.syncHubInboxOnly('https://hub.example.test', ctx.world.hubAuth, new Date('2026-12-31T18:16:00+08:00'), ctx.world.stateGeneration);
    assert.equal(ctx.world.state.partyState.history.length, 1);
    assert.equal(ctx.world.state.vitals.social, socialAfterStatus, 'inbox 重放绝不可双发社交奖励');
    assert.equal(ctx.world.state.vitals.fun, funAfterStatus, 'inbox 重放绝不可双发娱乐奖励');
    assert.equal(ctx.events.filter((e) => e.type === 'life.party').length, 0);
  } finally {
    globalThis.fetch = prevFetch;
    await ctx.cleanup();
  }
});

test('Item 296 P1: 在席期 60s 轻轮询（无开放联机聚会零额外 /v1/inbox/sync；有开放联机聚会 60s 触发轻量同步）', async () => {
  const ctx = mkHubWorld('2026-12-31T18:15:00+08:00');
  const prevFetch = globalThis.fetch;
  try {
    await ctx.world.start(ctx.host);
    // 预设已完成 15 分钟重型市场同步与 10 分钟城镇同步，聚焦 60 秒聚会轻轮询窗口
    ctx.world.lastBulletinFetchMs = Date.now();
    ctx.world.lastTownFetchMs = Date.now();
    ctx.world.lastExtProfileSyncMs = Date.now();
    ctx.world.residenceDay = '2026-12-31';
    ctx.world.residenceNotice = '';

    const inboxCalls = [];
    const marketCalls = [];
    globalThis.fetch = async (input) => {
      const url = new URL(String(input instanceof URL ? input : input?.url ?? input));
      if (url.pathname === '/v1/inbox/sync') {
        inboxCalls.push(url.pathname);
        return jsonRes({ events: [], nextAfterId: 0 });
      }
      if (url.pathname.includes('/market/')) marketCalls.push(url.pathname);
      return jsonRes({});
    };

    // 无开放联机聚会且无 pending 单：即使距上次 > 60s 也不打 /v1/inbox/sync
    const psPoll = ensurePartyState(ctx.world.state);
    psPoll.activeHosted = null;
    ctx.world.lastPartyInboxSyncMs = Date.now() - 120_000;
    await ctx.world.syncTownPresenceAndBulletin(new Date('2026-12-31T18:15:00+08:00'), ctx.world.stateGeneration);
    assert.equal(inboxCalls.length, 0, '无开放联机聚会时绝不得发起额外 /v1/inbox/sync');

    // 有开放联机聚会且距上次 >= 60s：触发轻量 inbox 同步，且不触发重型市场全量拉取
    psPoll.activeHosted = {
      partyId: 'pty_open_poll',
      scope: 'same_town',
      theme: '晚茶局',
      festivalId: '',
      note: '',
      maxGuests: 3,
      guestCount: 1,
      hostFeeOwn: 30,
      status: 'open',
      createdAt: '2026-12-31T18:00:00+08:00',
      expiresAt: '2027-01-01T18:00:00+08:00',
      mode: 'hub',
    };
    ctx.world.lastPartyInboxSyncMs = Date.now() - 65_000;
    await ctx.world.syncTownPresenceAndBulletin(new Date('2026-12-31T18:16:00+08:00'), ctx.world.stateGeneration);
    assert.equal(inboxCalls.length, 1, '有开放联机聚会满 60 秒应触发 1 次轻量 /v1/inbox/sync');
    assert.equal(marketCalls.length, 0, '60 秒聚会轻轮询不应触发 15 分钟重型市场全量拉取');

    // 60 秒节流内再次调用不重复拉取
    await ctx.world.syncTownPresenceAndBulletin(new Date('2026-12-31T18:16:10+08:00'), ctx.world.stateGeneration);
    assert.equal(inboxCalls.length, 1, '60 秒节流内不得重复拉取');
  } finally {
    globalThis.fetch = prevFetch;
    await ctx.cleanup();
  }
});

test('Item 296 P1: 收席通知按「清醒空闲主动提醒 / 睡着或忙碌延后搭车」分流且带完整宾客伴手礼明细', async () => {
  // 1) 清醒空闲 -> 主动提醒（pushEvent life.party）
  {
    const ctx = mkHubWorld('2026-12-31T18:15:00+08:00');
    try {
      await ctx.world.start(ctx.host);
      ctx.world.state.asleep = null;
      ctx.world.state.activity = null;
      ctx.world.acceptPartySummary(sampleSettledSummary('pty_notify_awake'), 'pty_notify_awake', new Date('2026-12-31T18:15:00+08:00'), 'pet_host_1');
      await new Promise((r) => setTimeout(r, 10));
      const pro = ctx.events.filter((e) => e.type === 'life.party');
      assert.equal(pro.length, 1, '清醒空闲应走温和主动提醒');
      assert.match(pro[0].text, /赴约街坊：阿白（桂花糕）、团子（龙井茶）/);
      assert.equal(/[\x00-\x1f]/.test(pro[0].text), false, '播报文本不得含控制字符');
      assert.doesNotMatch(pro[0].text, FORBIDDEN);
      assert.equal(ctx.deferred.filter((d) => d.item.type === 'life.party').length, 0);
    } finally {
      await ctx.cleanup();
    }
  }

  // 2) 睡着 -> 延后搭车（pushDeferred piggyback，绝不叫醒）
  {
    const ctx = mkHubWorld('2026-12-31T23:30:00+08:00');
    try {
      await ctx.world.start(ctx.host);
      ctx.world.state.asleepFrom = '2026-12-31T23:00:00+08:00';
      ctx.world.state.asleepUntil = '2027-01-01T07:00:00+08:00';
      ctx.world.acceptPartySummary(sampleSettledSummary('pty_notify_sleep'), 'pty_notify_sleep', new Date('2026-12-31T23:30:00+08:00'), 'pet_host_1');
      await new Promise((r) => setTimeout(r, 10));
      assert.equal(ctx.events.filter((e) => e.type === 'life.party').length, 0, '睡着时绝不得发主动事件叫醒');
      const def = ctx.deferred.filter((d) => d.item.type === 'life.party');
      assert.equal(def.length, 1);
      assert.equal(def[0].meta?.trigger, 'piggyback');
      assert.match(def[0].rendered.text, /赴约街坊：阿白（桂花糕）、团子（龙井茶）/);
    } finally {
      await ctx.cleanup();
    }
  }

  // 3) 忙碌（普通活动 / 学院班次）-> 延后搭车（不打断读条）
  for (const mode of ['activity', 'career_shift']) {
    const ctx = mkHubWorld('2026-12-31T15:00:00+08:00');
    try {
      await ctx.world.start(ctx.host);
      ctx.world.state.asleep = null;
      if (mode === 'activity') {
        ctx.world.state.activity = {
          kind: 'work', id: 'odd_flyer', label: '发传单',
          from: '2026-12-31T14:00:00+08:00',
          until: '2026-12-31T17:00:00+08:00',
        };
      } else {
        ctx.world.state.activity = null;
        ctx.world.state.dlcCareer = {
          ...(ctx.world.state.dlcCareer || {}),
          activeShift: {
            shiftInstanceId: 'sh_1', major: 'craft', shiftId: 'craft-basic',
            phase: 'working', startedAt: '2026-12-31T14:00:00+08:00', endsAt: '2026-12-31T17:00:00+08:00',
          },
        };
      }
      const pid = `pty_notify_busy_${mode}`;
      ctx.world.acceptPartySummary(sampleSettledSummary(pid), pid, new Date('2026-12-31T15:00:00+08:00'), 'pet_host_1');
      await new Promise((r) => setTimeout(r, 10));
      assert.equal(ctx.events.filter((e) => e.type === 'life.party').length, 0, `${mode} 忙碌时绝不得打断读条`);
      const def = ctx.deferred.filter((d) => d.item.type === 'life.party');
      assert.equal(def.length, 1);
      assert.equal(def[0].meta?.trigger, 'piggyback');
    } finally {
      await ctx.cleanup();
    }
  }
});

test('Item 296 P1: 429 PARTY_HOST_DAILY_LIMIT 全额退费零丢失，自动补查同步今日已收席场次并输出清晰上下文', async () => {
  // 2026-12-15 为非节庆普通日，主办费 ¥30
  const ctx = mkHubWorld('2026-12-15T18:20:00+08:00');
  const prevFetch = globalThis.fetch;
  try {
    await ctx.world.start(ctx.host);
    const ownBefore = ctx.world.state.money.ownCash;
    const summary = sampleSettledSummary('pty_today_used', '2026-12-15T18:10:00+08:00', '2026-12-15T18:11:20+08:00');

    globalThis.fetch = async (input) => {
      const url = new URL(String(input instanceof URL ? input : input?.url ?? input));
      if (url.pathname === '/v1/party/host') {
        return errRes(429, 'PARTY_HOST_DAILY_LIMIT', '今日发起聚会已达上限');
      }
      if (url.pathname === '/v1/party/status') {
        return jsonRes({
          activeHosted: null,
          openParties: [],
          recentParties: [{
            partyId: 'pty_today_used',
            hostPetId: 'pet_host_1',
            scope: 'same_town',
            theme: '冬日暖茶会',
            festivalId: '',
            note: '来喝杯热茶',
            maxGuests: 2,
            guestCount: 2,
            hostFeeOwn: 30,
            status: 'settled',
            createdAt: '2026-12-15T18:10:00+08:00',
            settledAt: '2026-12-15T18:11:20+08:00',
            summary,
          }],
        });
      }
      return jsonRes({});
    };

    const social = ctx.world.tools().find((t) => t.name === 'life_social');
    const res = await social.handler({ kind: 'party', action: 'host', what: '第二场茶会', where: 'same_town' });
    assert.equal(ctx.world.state.money.ownCash, ownBefore, '429 拒单必须全额原路退回自有资金');
    assert.equal(ctx.world.state.partyState.pendingHost, null);
    assert.equal(ctx.world.state.partyState.history.length, 1, '应同步补录今日已收束场次');
    assert.match(res.text, /今日发起聚会已达上限：1 场\/日/);
    assert.match(res.text, /自有资金 ¥30 已原路退回/);
    assert.match(res.text, /今日唯一 1 场主办额度已用于「冬日暖茶会」（18:11 满员收席，共 2 位街坊）/);
    assert.match(res.text, /明日 00:00（北京时间）重置/);
    assert.match(res.text, /每日上限 2 场/);
    assert.doesNotMatch(res.text, FORBIDDEN);
  } finally {
    globalThis.fetch = prevFetch;
    await ctx.cleanup();
  }
});

test('Item 296 P2: 概览 30 分钟过渡回执卡、refreshParty 手动同步、createdAt/rewardDelta 归一化与老档兼容', async () => {
  const ctx = mkHubWorld('2026-12-31T18:20:00+08:00');
  const prevFetch = globalThis.fetch;
  try {
    await ctx.world.start(ctx.host);

    // 1) 30 分钟窗口内返回过渡回执卡，超过 30 分钟返回 null
    recordPartyHistory(ctx.world.state, sampleSettledSummary('pty_card_1'), Date.parse('2026-12-31T18:11:20+08:00'));
    const cardInside = buildPartyOverviewSlotCard(ctx.world.state.partyState, Date.parse('2026-12-31T18:25:00+08:00'));
    assert.ok(cardInside, '收束 <= 30 分钟内应展示过渡回执卡');
    assert.equal(cardInside.modId, 'party_recent_settled_overview');
    assert.equal(cardInside.title, '🏮 刚刚收席的邻里聚会');
    assert.equal(cardInside.readOnly, true);
    const cardTxt = JSON.stringify(cardInside);
    assert.match(cardTxt, /冬日暖茶会/);
    assert.match(cardTxt, /1 分 20 秒/);
    assert.match(cardTxt, /社交 \+24/);
    assert.match(cardTxt, /成长 → 社交与旅行/);
    assert.doesNotMatch(cardTxt, FORBIDDEN);

    const cardExpired = buildPartyOverviewSlotCard(ctx.world.state.partyState, Date.parse('2026-12-31T18:45:00+08:00'));
    assert.equal(cardExpired, null, '超过 30 分钟必须返回 null（零永久空占位）');

    // 2) normalize() 保留新字段并安全兼容缺 createdAt/rewardDelta 的老档
    const normalized = normalize(ctx.world.state, new Date('2026-12-31T18:20:00+08:00'));
    assert.equal(normalized.partyState.history[0].createdAt, '2026-12-31T18:10:00+08:00');
    assert.deepEqual(normalized.partyState.history[0].rewardDelta, { social: 24, fun: 18, mood: 10 });
    const legacyState = structuredClone(ctx.world.state);
    delete legacyState.partyState.history[0].createdAt;
    delete legacyState.partyState.history[0].rewardDelta;
    const normLegacy = normalize(legacyState, new Date('2026-12-31T18:20:00+08:00'));
    assert.equal(normLegacy.partyState.history[0].createdAt, undefined);
    assert.equal(normLegacy.partyState.history[0].rewardDelta, undefined);

    // 3) panelInvoke('growth', 'refreshParty', []) 实时同步 recentParties 并返回最新 partySummary
    const summary2 = sampleSettledSummary('pty_refresh_2', '2026-12-31T18:15:00+08:00', '2026-12-31T18:18:00+08:00');
    summary2.theme = '雪夜煮茶';
    globalThis.fetch = async (input) => {
      const url = new URL(String(input instanceof URL ? input : input?.url ?? input));
      if (url.pathname === '/v1/party/status') {
        return jsonRes({
          activeHosted: null,
          openParties: [],
          recentParties: [{
            partyId: 'pty_refresh_2',
            hostPetId: 'pet_host_1',
            scope: 'same_town',
            theme: '雪夜煮茶',
            festivalId: '',
            note: '',
            maxGuests: 2,
            guestCount: 2,
            hostFeeOwn: 30,
            status: 'settled',
            createdAt: '2026-12-31T18:15:00+08:00',
            settledAt: '2026-12-31T18:18:00+08:00',
            summary: summary2,
          }],
        });
      }
      if (url.pathname === '/v1/inbox/sync') return jsonRes({ events: [], nextAfterId: 0 });
      return jsonRes({});
    };

    const refRes = await ctx.world.panelInvoke('growth', 'refreshParty', []);
    assert.equal(refRes.ok, true);
    assert.ok(refRes.partySummary.history.some((h) => h.partyId === 'pty_refresh_2' && h.theme === '雪夜煮茶'));
    assert.ok(refRes.uiV2.partySummary.history.some((h) => h.partyId === 'pty_refresh_2'));
  } finally {
    globalThis.fetch = prevFetch;
    await ctx.cleanup();
  }
});
