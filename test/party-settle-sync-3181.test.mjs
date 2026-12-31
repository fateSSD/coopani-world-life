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

test('Item 296 追加微修: 东道主自 join 本地零扣礼零请求拦截、跨端 SELF_JOIN_FORBIDDEN 退礼兜底、host 回执主位提示', async () => {
  const ctx = mkHubWorld('2026-12-15T18:20:00+08:00');
  const prevFetch = globalThis.fetch;
  try {
    await ctx.world.start(ctx.host);
    const social = ctx.world.tools().find((t) => t.name === 'life_social');

    // 1) 本地 activeHosted 命中：零扣礼、零网络请求，直接返回 ok:false 主位人话
    const ps = ensurePartyState(ctx.world.state);
    ps.activeHosted = {
      partyId: 'pty_self_host_1',
      scope: 'same_town',
      theme: '梅花\u0007煮茶',
      festivalId: '',
      note: '',
      maxGuests: 4,
      guestCount: 0,
      hostFeeOwn: 30,
      status: 'open',
      createdAt: '2026-12-15T18:00:00+08:00',
      expiresAt: '2026-12-16T18:00:00+08:00',
      mode: 'hub',
    };
    ctx.world.state.cookedDishes = [{
      id: 'dish_gift_1',
      recipeId: 'braised_pork',
      name: '红烧肉',
      qty: 1,
      suggestedPrice: 36,
      madeAt: '2026-12-15T12:00:00+08:00',
      expiresAt: '2026-12-18T12:00:00+08:00',
    }];
    let fetchCalls = 0;
    globalThis.fetch = async () => {
      fetchCalls += 1;
      return jsonRes({});
    };

    const localSelfJoin = await social.handler({ kind: 'party', action: 'join', party_id: 'pty_self_host_1', gift: '红烧肉' });
    assert.equal(localSelfJoin.ok, false, '本地自 join 拦截应返回 ok:false');
    assert.equal(fetchCalls, 0, '本地自 join 拦截绝不得发出任何网络请求');
    assert.equal(ctx.world.state.cookedDishes.length, 1);
    assert.equal(ctx.world.state.cookedDishes[0].qty, 1, '伴手礼必须零扣除');
    assert.equal(ps.pendingJoin, undefined);
    assert.equal(
      localSelfJoin.text,
      '你就是这场聚会「梅花煮茶」的东道主，开席起已在主位就座（不占 4 位来宾席，也无需给自己献伴手礼）；收席时照常同享整桌社交、娱乐、心情与全桌彩蛋最高加成，不用再对自己发起的席调 join。',
    );
    assert.doesNotMatch(localSelfJoin.text, FORBIDDEN);

    // 2) 跨端缓存无 activeHosted 时服务端返回 SELF_JOIN_FORBIDDEN：原样退礼并返回主位友好提示
    ps.activeHosted = null;
    let joinCalls = 0;
    globalThis.fetch = async (input) => {
      const url = new URL(String(input instanceof URL ? input : input?.url ?? input));
      if (url.pathname === '/v1/party/join') {
        joinCalls += 1;
        return errRes(400, 'SELF_JOIN_FORBIDDEN', 'cannot join own party');
      }
      return jsonRes({});
    };

    const remoteSelfJoin = await social.handler({ kind: 'party', action: 'join', party_id: 'pty_self_host_remote', gift: '红烧肉' });
    assert.equal(joinCalls, 1);
    assert.equal(remoteSelfJoin.ok, false, 'SELF_JOIN_FORBIDDEN 兜底应返回 ok:false');
    assert.equal(ctx.world.state.cookedDishes.length, 1);
    assert.equal(ctx.world.state.cookedDishes[0].qty, 1, 'SELF_JOIN_FORBIDDEN 必须原样退回伴手礼');
    assert.equal(ps.pendingJoin, undefined);
    assert.match(remoteSelfJoin.text, /你就是这场聚会的东道主，开席起已在主位就座（不占来宾席，也无需给自己献伴手礼），收席时照常同享整桌社交、娱乐、心情与全桌彩蛋最高加成，无需对自己发起的席调 join/);
    assert.match(remoteSelfJoin.text, /伴手礼未扣除/);
    assert.doesNotMatch(remoteSelfJoin.text, FORBIDDEN);

    // 3) action="host" 开席回执明确提示主位就座、不占来宾席、无需对自己场调 join 且保留关键信息
    globalThis.fetch = async (input) => {
      const url = new URL(String(input instanceof URL ? input : input?.url ?? input));
      if (url.pathname === '/v1/party/host') {
        return jsonRes({
          partyId: 'pty_host_new_1',
          hostPetId: 'pet_host_1',
          scope: 'same_town',
          theme: '梅花煮茶',
          festivalId: '',
          note: '',
          maxGuests: 4,
          guestCount: 0,
          hostFeeOwn: 30,
          status: 'open',
          canCancel: true,
          canEarlySettle: false,
          createdAt: '2026-12-15T18:20:00+08:00',
          expiresAt: '2026-12-16T18:20:00+08:00',
        });
      }
      return jsonRes({});
    };

    const hostRes = await social.handler({ kind: 'party', action: 'host', what: '梅花煮茶', where: 'same_town', seats: 4 });
    assert.match(hostRes.text, /已扣自有资金 ¥30 发起同城异步聚会「梅花煮茶」（id:pty_host_new_1，来宾席位 4 位，你作为东道主已在主位就座（另计不占来宾席，无需再对自己场调 join，收席同享整桌收益与全桌彩蛋最高加成），24 小时开放，canEarlySettle=false，canCancel=true）/);
    assert.doesNotMatch(hostRes.text, FORBIDDEN);
    assert.equal(ctx.world.state.partyState.activeHosted.hostPetId, 'pet_host_1');
    assert.equal(ctx.world.state.partyState.activeHosted.hubUrl, 'https://hub.example.test');
  } finally {
    globalThis.fetch = prevFetch;
    await ctx.cleanup();
  }
});

test('Item 296 终轮盲审 R1: P1-1 syncHubInboxOnly 单飞锁并发防重入（三路并发仅 1 次 /v1/inbox/sync，shop.order_created 仅推送/记账 1 次）', async () => {
  const ctx = mkHubWorld('2026-12-15T18:20:00+08:00');
  const prevFetch = globalThis.fetch;
  try {
    await ctx.world.start(ctx.host);
    ctx.world.state.asleepFrom = null;
    ctx.world.state.asleepUntil = null;
    let inboxSyncCalls = 0;
    let ackCalls = 0;

    globalThis.fetch = async (input) => {
      const url = new URL(String(input instanceof URL ? input : input?.url ?? input));
      if (url.pathname === '/v1/inbox/sync') {
        inboxSyncCalls += 1;
        await new Promise((r) => setTimeout(r, 60));
        return jsonRes({
          events: [{
            id: 777,
            eventType: 'shop.order_created',
            refId: 'ord_777',
            createdAt: '2026-12-15T18:19:30+08:00',
            payload: {
              orderId: 'ord_777',
              buyerName: '老周',
              shopName: '银鱼小馆',
              itemName: '桂花拿铁',
              qty: 1,
              netAmount: 18,
            },
          }],
          nextAfterId: 777,
        });
      }
      if (url.pathname === '/v1/inbox/ack') {
        ackCalls += 1;
        return jsonRes({ acked: 1 });
      }
      if (url.pathname === '/v1/party/status') {
        return jsonRes({ activeHosted: null, openParties: [], recentParties: [] });
      }
      if (url.pathname === '/v1/shops') return jsonRes({ items: [], total: 0 });
      if (url.pathname.startsWith('/v1/market/')) return jsonRes({ listings: [], orders: [], errands: [] });
      if (url.pathname.startsWith('/v1/mail/')) return jsonRes({ conversations: [] });
      if (url.pathname.startsWith('/v1/towns/')) return jsonRes({ residents: [], bulletin: [] });
      if (url.pathname.startsWith('/v1/visits/')) return jsonRes({ visits: [] });
      return jsonRes({});
    };

    const now = new Date('2026-12-15T18:20:00+08:00');
    const gen = ctx.world.stateGeneration;
    await Promise.all([
      ctx.world.syncHubInboxOnly('https://hub.example.test', ctx.world.hubAuth, now, gen),
      ctx.world.panelInvoke('growth', 'refreshParty', []),
      ctx.world.refreshTownMarket(gen),
    ]);

    assert.equal(inboxSyncCalls, 1, '并发触发 syncHubInboxOnly / refreshParty / refreshTownMarket 必须合并为仅 1 次 /v1/inbox/sync');
    assert.equal(ackCalls, 1, '只应 ACK 一次');
    const marketPushes = ctx.events.filter((e) => e.type === 'life.market' && e.text.includes('桂花拿铁'));
    assert.equal(marketPushes.length, 1, '同批 shop.order_created 只能推送 1 次');
    assert.equal(ctx.world.hubInboxCursor, 777);
  } finally {
    globalThis.fetch = prevFetch;
    await ctx.cleanup();
  }
});

test('Item 296 终轮盲审 R1: P2-1 换号/换服时本地旧 activeHosted 不误拦其他鱼 join，且 normalize 保留 hostPetId/hubUrl', async () => {
  const ctx = mkHubWorld('2026-12-15T18:20:00+08:00');
  const prevFetch = globalThis.fetch;
  try {
    await ctx.world.start(ctx.host);
    const ps = ensurePartyState(ctx.world.state);
    ps.activeHosted = {
      partyId: 'pty_other_fish_1',
      scope: 'same_town',
      theme: '隔壁鱼的茶会',
      festivalId: '',
      note: '',
      maxGuests: 3,
      guestCount: 0,
      hostFeeOwn: 30,
      status: 'open',
      createdAt: '2026-12-15T18:00:00+08:00',
      expiresAt: '2026-12-16T18:00:00+08:00',
      mode: 'hub',
      hostPetId: 'pet_other_fish',
      hubUrl: 'https://hub.example.test',
    };
    const norm = normalize(ctx.world.state, new Date('2026-12-15T18:20:00+08:00'));
    assert.equal(norm.partyState.activeHosted.hostPetId, 'pet_other_fish');
    assert.equal(norm.partyState.activeHosted.hubUrl, 'https://hub.example.test');

    ctx.world.state.cookedDishes = [{
      id: 'dish_other_1',
      recipeId: 'braised_pork',
      name: '红烧肉',
      qty: 2,
      suggestedPrice: 36,
      madeAt: '2026-12-15T12:00:00+08:00',
      expiresAt: '2026-12-18T12:00:00+08:00',
    }];
    let joinCalls = 0;
    globalThis.fetch = async (input) => {
      const url = new URL(String(input instanceof URL ? input : input?.url ?? input));
      if (url.pathname === '/v1/party/join') {
        joinCalls += 1;
        return jsonRes({
          partyId: 'pty_other_fish_1',
          guestId: `g_${joinCalls}`,
          guestCount: 1,
          maxGuests: 3,
          settled: false,
          eggType: 'tea_toast',
          eggResult: { outcome: 'toast', label: '茶签雅句', text: '清风煮茶' },
        });
      }
      return jsonRes({});
    };

    const social = ctx.world.tools().find((t) => t.name === 'life_social');
    // 1) 不同 hostPetId：不得本地误拦
    const r1 = await social.handler({ kind: 'party', action: 'join', party_id: 'pty_other_fish_1', gift: '红烧肉' });
    assert.equal(joinCalls, 1, '换号后不同 hostPetId 不应被旧 activeHosted 误拦');
    assert.match(r1.text, /入席席位 1\/3/);

    // 2) 同 hostPetId 但不同 hubUrl：不得本地误拦
    ps.activeHosted.hostPetId = 'pet_host_1';
    ps.activeHosted.hubUrl = 'https://other-hub.example.test';
    const r2 = await social.handler({ kind: 'party', action: 'join', party_id: 'pty_other_fish_1', gift: '红烧肉' });
    assert.equal(joinCalls, 2, '换服后不同 hubUrl 不应被旧 activeHosted 误拦');
    assert.match(r2.text, /入席席位 1\/3/);
  } finally {
    globalThis.fetch = prevFetch;
    await ctx.cleanup();
  }
});

test('Item 296 终轮盲审 R1: P2-2 昨晚 23:30 开席今晨 00:30 收席的场次不在今日 429 报错中误报为今日占额场次', async () => {
  const ctx = mkHubWorld('2026-12-16T08:00:00+08:00');
  const prevFetch = globalThis.fetch;
  try {
    await ctx.world.start(ctx.host);
    const ownBefore = ctx.world.state.money.ownCash;
    // 昨晚 23:30 开席，今晨 00:30 收席（跨零点）
    const crossMidnight = sampleSettledSummary(
      'pty_yesterday_night',
      '2026-12-15T23:30:00+08:00',
      '2026-12-16T00:30:00+08:00',
    );
    crossMidnight.theme = '昨夜跨零点茶会';
    recordPartyHistory(ctx.world.state, crossMidnight, Date.parse('2026-12-16T00:30:00+08:00'));

    globalThis.fetch = async (input) => {
      const url = new URL(String(input instanceof URL ? input : input?.url ?? input));
      if (url.pathname === '/v1/party/host') {
        return errRes(429, 'PARTY_HOST_DAILY_LIMIT', '今日发起聚会已达上限');
      }
      if (url.pathname === '/v1/party/status') {
        return jsonRes({ activeHosted: null, openParties: [], recentParties: [] });
      }
      return jsonRes({});
    };

    const social = ctx.world.tools().find((t) => t.name === 'life_social');
    const res = await social.handler({ kind: 'party', action: 'host', what: '今晨新茶会', where: 'same_town' });
    assert.equal(ctx.world.state.money.ownCash, ownBefore, '退费必须完整');
    assert.doesNotMatch(res.text, /昨夜跨零点茶会/, '昨晚开席今晨收席的历史场次不得误报为今日占额场次');
    assert.match(res.text, /今日发起聚会已达上限：1 场\/日，含已满员自动收席场次/);
    assert.match(res.text, /明日 00:00（北京时间）重置/);
    assert.doesNotMatch(res.text, FORBIDDEN);
  } finally {
    globalThis.fetch = prevFetch;
    await ctx.cleanup();
  }
});

test('Item 296 终轮盲审 R1: P2-3 宾客 action=join 满员即刻收席时清醒空闲态不重复发主动 life.party 推送', async () => {
  const ctx = mkHubWorld('2026-12-15T18:20:00+08:00');
  const prevFetch = globalThis.fetch;
  try {
    await ctx.world.start(ctx.host);
    ctx.world.state.asleepFrom = null;
    ctx.world.state.asleepUntil = null;
    ctx.world.state.activity = null;
    ctx.world.state.cookedDishes = [{
      id: 'dish_full_join_1',
      recipeId: 'braised_pork',
      name: '红烧肉',
      qty: 1,
      suggestedPrice: 36,
      madeAt: '2026-12-15T12:00:00+08:00',
      expiresAt: '2026-12-18T12:00:00+08:00',
    }];

    const fullSum = sampleSettledSummary('pty_guest_full_1', '2026-12-15T18:10:00+08:00', '2026-12-15T18:20:00+08:00');
    fullSum.hostPetId = 'pet_other_host';
    globalThis.fetch = async (input) => {
      const url = new URL(String(input instanceof URL ? input : input?.url ?? input));
      if (url.pathname === '/v1/party/join') {
        return jsonRes({
          partyId: 'pty_guest_full_1',
          guestId: 'g_last',
          guestCount: 2,
          maxGuests: 2,
          settled: true,
          eggType: 'tea_toast',
          eggResult: { outcome: 'toast', label: '茶签雅句', text: '满座生辉' },
          summary: fullSum,
        });
      }
      return jsonRes({});
    };

    const social = ctx.world.tools().find((t) => t.name === 'life_social');
    const res = await social.handler({ kind: 'party', action: 'join', party_id: 'pty_guest_full_1', gift: '红烧肉' });
    await new Promise((r) => setTimeout(r, 15));

    assert.match(res.text, /已满员圆满收席/);
    assert.equal(ctx.world.state.partyState.history.some((h) => h.partyId === 'pty_guest_full_1'), true);
    assert.equal(ctx.events.filter((e) => e.type === 'life.party').length, 0, '宾客满员收席交互回执不得在清醒空闲态重复弹主动 life.party 推送');
    assert.equal(ctx.deferred.filter((d) => d.item.type === 'life.party').length, 1, '应走延后搭车备忘而非主动打断推送');
  } finally {
    globalThis.fetch = prevFetch;
    await ctx.cleanup();
  }
});
