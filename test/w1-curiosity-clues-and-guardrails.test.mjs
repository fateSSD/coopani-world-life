import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, writeFileSync, readFileSync, existsSync, statSync, mkdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { LIFE_DEFAULTS } from '../src/config.ts';
import { LifeWorld } from '../src/world.ts';
import { advance, applyAct, freshState } from '../src/state.ts';
import { RECIPES } from '../src/recipes.ts';
import {
  readDuoPublicClues, buildDuoClueTopicKey, evaluateCuriosityHeartbeat,
} from '../src/curiosity-heartbeat.ts';
import {
  checkCuriositySpendGate, reserveCuriositySpend, releaseCuriosityReservation,
  normalizeCuriositySpendState, pruneCuriositySpendBuckets, appendGuardrailAudit,
  GUARDRAIL_AUDIT_MAX_BYTES, GUARDRAIL_AUDIT_MAX_ENTRY_BYTES,
} from '../src/curiosity-guardrails.ts';

const NOW = new Date('2026-12-27T15:00:00+08:00');

function hostWithDeferred() {
  const deferred = [];
  const pushed = [];
  const host = {
    log: { trace() {}, debug() {}, info() {}, warn() {}, error() {} },
    store: {},
    drainPendingEvents: async () => [],
    pushEvent: async (e) => { pushed.push(e); return e; },
    pushDeferred: (item, opts) => { deferred.push({ item, opts }); },
  };
  return { host, deferred, pushed };
}

async function startWorld(dir, clockRef, overrides = {}, host = null) {
  const world = new LifeWorld({
    cfg: {
      ...LIFE_DEFAULTS(), enabled: true, weatherMode: 'builtin',
      curiosityHeartbeatMode: 'active', curiosityDailyCap: 3,
      curiosityDailyBudgetUsd: 0, curiositySingleSpendCap: 30,
      ...overrides,
    },
    dataDir: dir, botName: '测试鱼', now: () => clockRef.now,
  });
  await world.start(host ?? hostWithDeferred().host);
  world.state.vitals = { food: 82, energy: 85, clean: 80, fun: 52, social: 55 };
  world.state.job.lastAt = '2026-12-27';
  world.state.skills = { cooking: 1, farming: 1, ranching: 1, craft: 1, writing: 1, music: 1, art: 1, photo: 1, social: 1, fitness: 1 };
  return world;
}

async function enterIdleWindow(world, clockRef) {
  world.state.wants = [{
    id: 'w-idle', what: '去河边拍一组冬日剪影', scale: 'small', kind: 'thing',
    since: new Date(clockRef.now.getTime() - 10 * 3_600_000).toISOString(), note: '',
  }];
  const deferred = [];
  const oldPush = world.host?.pushDeferred;
  void oldPush;
  await world.tick();
  // 用公开回执通道进入真实 delivered 驱动的闲暇回合
  const attempts = world.deliveryAttempts;
  const cur = [...attempts.values()].find((a) => a.kind === 'curiosity');
  if (!cur) throw new Error('未能入队 curiosity 事件');
  for (const item of deferred) void item;
  const meta = { lifeInstanceId: world.instanceUuid, lifeDayDate: cur.date, lifeAttempt: cur.id, lifeGeneration: cur.generation };
  world.onEventsSettled([{ type: 'life.curiosity', cursor: 1, meta }], 'delivered');
  return cur;
}

test('需求5：好奇心节庆正日/活跃窗口优先 + 沿用 diffDays/countdownText + 注入本城特色菜名 + 解除鱼市/特产互斥', () => {
  const state = { dayKey: '2026-12-27', deliveredToday: 0, shadowHitsToday: 0, filteredToday: 0, topicCooldowns: {} };
  const base = {
    now: NOW,
    localMoment: { dateKey: '2027-02-05', hour: 12, minute: 0, dayPartLabel: '午后', tzOffsetMin: 480 },
    cityName: '兰州', weatherSky: '晴', phase: 'home', asleep: false, busy: false, sick: false,
    lastInteractionMs: 0, vitals: { food: 85, energy: 85, clean: 85, fun: 52, social: 55 },
    wants: [], watches: [], asks: [], skills: { cooking: 1, farming: 1, ranching: 1, craft: 1, writing: 1, music: 1, art: 1, photo: 1, social: 1, fitness: 1 },
    state, config: { mode: 'active', dailyCap: 3, dailyBudgetUsd: 0.35, singleSpendCap: 30 }, dailyUsageUsd: 0,
  };
  const res = evaluateCuriosityHeartbeat({
    ...base,
    upcomingFestival: {
      id: 'chuxi', name: '除夕', daysLeft: 0, recipeCount: 5,
      countdownText: '今天是除夕', cityDishes: ['金城糟肉夹馍年盘'], isActiveWindow: true,
    },
    marketOpenCount: 0, localSpecialtyCount: 0,
  });
  assert.ok(res.code === 'ACTIVE_READY' || res.code === 'SHADOW_HIT', `${res.code} ${res.reason}`);
  assert.equal(res.topicKey, 'festival:chuxi');
  assert.match(res.observation ?? '', /今天正值「除夕」/);
  assert.match(res.observation ?? '', /金城糟肉夹馍年盘/, '应注入本城特色节庆菜名');
  assert.ok(!/must|快去|她|芦花塘/.test(res.observation ?? ''));

  // 无活跃窗口时才查未来 1..14 天
  const future = evaluateCuriosityHeartbeat({
    ...base,
    vitals: { ...base.vitals, fun: 32, social: 55 },
    upcomingFestival: { id: 'lantern', name: '元宵节', daysLeft: 5, recipeCount: 3, isActiveWindow: false },
  });
  assert.equal(future.topicKey, 'festival:lantern');
  assert.match(future.observation ?? '', /再过 5 天就是「元宵节」/);

  // 节后余韵沿用 diffDays/countdownText 不走未来分支
  const after = evaluateCuriosityHeartbeat({
    ...base,
    upcomingFestival: { id: 'spring_festival', name: '春节', daysLeft: 3, countdownText: '春节第 4 天', recipeCount: 4, isActiveWindow: true },
  });
  assert.equal(after.topicKey, 'festival:spring_festival');
  assert.match(after.observation ?? '', /春节第 4 天/);
});

test('需求5：世界层节庆正日（除夕）影子评估确实产生节庆线索 + 本城菜名', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'life-fest-clue-'));
  const clockRef = { now: new Date('2027-02-05T12:00:00+08:00') };
  try {
    const world = await startWorld(dir, clockRef, { curiosityHeartbeatMode: 'shadow', homeCity: '兰州' }, hostWithDeferred().host);
    await world.tick();
    const shadowPath = join(dir, 'life-curiosity-shadow.jsonl');
    assert.equal(existsSync(shadowPath), true);
    const lines = readFileSync(shadowPath, 'utf8').trim().split('\n').filter(Boolean);
    const last = JSON.parse(lines[lines.length - 1]);
    assert.equal(last.topicKey, 'festival:chuxi', `正日应命中除夕：${last.topicKey} / ${last.reason}`);
    assert.match(last.observation ?? '', /今天正值「除夕」/);
    assert.match(last.observation ?? '', /金城糟肉夹馍年盘/);
    await world.stop();
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('需求5：M_duo_clue 只消费 duo-public 白名单（零原文/真实 expiresAtMs/定长密钥防截断/到期前排队离线过期不投递/空轮询不刷互动时刻）', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'life-duoclue-'));
  const clockRef = { now: new Date(NOW.getTime()) };
  try {
    const { host, deferred } = hostWithDeferred();
    const world = await startWorld(dir, clockRef, {}, host);
    const noteExp = clockRef.now.getTime() + 60_000;
    writeFileSync(join(dir, 'duo-public.json'), JSON.stringify({
      protocolVersion: 2, schemaVersion: 1, updatedAtMs: Date.now(), mode: 'local',
      selfPetId: 'duoA', partnerPetId: 'duoB', roomUuid: 'room-1', roomGeneration: 7,
      unreadFridgeNotes: [{
        noteId: 'note-1', targetPetId: 'duoA', eligible: true, authorKind: 'human',
        createdAtMs: clockRef.now.getTime() - 1000, expiresAtMs: noteExp,
        body: '这是绝不允许泄露的便签原文秘密', text: '秘密原文',
      }],
      partnerSick: null,
      digests: { latestDigestId: 0, pendingSecondCount: 0, items: [] },
      pendingCoopOps: [],
    }), 'utf8');
    const clues = readDuoPublicClues(dir, clockRef.now.getTime());
    assert.equal(clues.length, 1);
    assert.equal(clues[0].clueType, 'fridge_note');
    assert.equal(clues[0].topicKey.length, 40, '定长 SHA-256 短哈希 <=40');
    assert.ok(!JSON.stringify(clues).includes('秘密'), '线索结构零原文');
    // 同房间换代/换伙伴/换事件 ID 不截断碰撞
    const k1 = buildDuoClueTopicKey({ roomUuid: 'r'.repeat(80) + 'A', roomGeneration: 1, partnerPetId: 'p'.repeat(80), clueType: 'fridge_note', stableEventId: 'e'.repeat(80) + '1' });
    const k2 = buildDuoClueTopicKey({ roomUuid: 'r'.repeat(80) + 'B', roomGeneration: 1, partnerPetId: 'p'.repeat(80), clueType: 'fridge_note', stableEventId: 'e'.repeat(80) + '1' });
    assert.equal(k1.length, 40);
    assert.notEqual(k1, k2, '超长字段不得因截断失锁');
    // 到期前 1 分钟可排队
    const lastToolBefore = world.lastToolInteractionMs;
    await world.tick();
    assert.equal(world.lastToolInteractionMs, lastToolBefore, '后台空轮询绝不刷新 lastToolInteractionMs');
    const ev = deferred.find((x) => x.item.type === 'life.curiosity');
    assert.ok(ev, '应入队一条 duo 线索');
    const rendered = ev.item.render();
    assert.ok(rendered && /便签/.test(rendered.text));
    assert.ok(!/秘密/.test(rendered.text), '观察正文零原文');
    // 离线跨过 expiresAtMs 后复验真实到期：渲染返回 null，不投递、不记次
    clockRef.now = new Date(clockRef.now.getTime() + 61_000);
    assert.equal(ev.item.render(), null, '离线过期后渲染必须返回 null');
    world.onEventsSettled([{ type: 'life.curiosity', cursor: 2, meta: ev.item.meta }], 'delivered');
    assert.equal(world.state.curiosityHeartbeat?.deliveredToday ?? 0, 0, '过期未投递不计次');
    assert.equal(Object.keys(world.state.curiosityHeartbeat?.topicCooldowns ?? {}).length, 0, '未投递不锁冷却');
    await world.stop();
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('需求5：M_duo_clue 真实 delivered 后记 1 次并锁全量主/次展示键；旧宿主假 delivered 不计次', async () => {
  // 真现代宿主 delivered
  const dir = mkdtempSync(join(tmpdir(), 'life-duoclue-ok-'));
  const clockRef = { now: new Date(NOW.getTime()) };
  try {
    const { host, deferred } = hostWithDeferred();
    const world = await startWorld(dir, clockRef, {}, host);
    const noteExp = clockRef.now.getTime() + 60_000;
    writeFileSync(join(dir, 'duo-public.json'), JSON.stringify({
      protocolVersion: 2, schemaVersion: 1, updatedAtMs: Date.now(), mode: 'local',
      selfPetId: 'duoA', partnerPetId: 'duoB', roomUuid: 'room-1', roomGeneration: 2,
      unreadFridgeNotes: [{ noteId: 'note-2', targetPetId: 'duoA', eligible: true, authorKind: 'pet', createdAtMs: clockRef.now.getTime() - 1000, expiresAtMs: noteExp }],
      partnerSick: null, digests: { latestDigestId: 0, pendingSecondCount: 0, items: [] }, pendingCoopOps: [],
    }), 'utf8');
    await world.tick();
    const ev = deferred.find((x) => x.item.type === 'life.curiosity');
    assert.ok(ev);
    const clueKey = buildDuoClueTopicKey({ roomUuid: 'room-1', roomGeneration: 2, partnerPetId: 'duoB', clueType: 'fridge_note', stableEventId: 'note-2' });
    assert.ok(ev.item.render());
    world.onEventsSettled([{ type: 'life.curiosity', cursor: 3, meta: ev.item.meta }], 'delivered');
    const hb = world.state.curiosityHeartbeat;
    assert.equal(hb?.deliveredToday, 1);
    assert.equal(hb?.topicCooldowns[clueKey], clockRef.now.getTime() + 24 * 3_600_000, 'duo 主题键应从夹具投递时间起锁定 24h');
    assert.ok(Object.keys(hb?.topicCooldowns ?? {}).length >= 2, '主/次展示到的主题键应全部锁定');
    await world.stop();
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }

  // 旧宿主无 pushDeferred：绝不因 pushEvent 成功假以 delivered 计次
  const dirLegacy = mkdtempSync(join(tmpdir(), 'life-duoclue-legacy-'));
  try {
    const clockRef = { now: new Date(NOW.getTime()) };
    const legacyHost = {
      log: { trace() {}, debug() {}, info() {}, warn() {}, error() {} },
      store: {}, drainPendingEvents: async () => [],
      pushEvent: async (e) => e,
    };
    const world = await startWorld(dirLegacy, clockRef, {}, legacyHost);
    writeFileSync(join(dirLegacy, 'duo-public.json'), JSON.stringify({
      protocolVersion: 2, schemaVersion: 1, updatedAtMs: Date.now(), mode: 'local',
      selfPetId: 'duoA', partnerPetId: 'duoB', roomUuid: 'room-1', roomGeneration: 2,
      unreadFridgeNotes: [{ noteId: 'note-3', targetPetId: 'duoA', eligible: true, authorKind: 'pet', createdAtMs: clockRef.now.getTime() - 1000, expiresAtMs: clockRef.now.getTime() + 60_000 }],
      partnerSick: null, digests: { latestDigestId: 0, pendingSecondCount: 0, items: [] }, pendingCoopOps: [],
    }), 'utf8');
    await world.tick();
    assert.equal(world.state.curiosityHeartbeat?.deliveredToday ?? 0, 0, '旧宿主假回执绝不记次');
    assert.equal(Object.keys(world.state.curiosityHeartbeat?.topicCooldowns ?? {}).length, 0, '旧宿主假回执绝不锁冷却');
    await world.stop();
  } finally {
    rmSync(dirLegacy, { recursive: true, force: true });
  }
});

test('需求5：统一消费护栏 30/15%/留50/日限60 + 14 天日桶 + 未结预占不受淘汰 + 审计轮转脱敏', () => {
  const mk = () => ({ curiositySpendBuckets: {}, curiositySpendReservations: [] });
  const s = mk();
  const g1 = checkCuriositySpendGate({ state: s, ownCash: 400, amountYuan: 30, dateKey: '2026-12-27', singleSpendCap: 30 });
  assert.equal(g1.allowed, true);
  assert.equal(g1.effectiveCapCents, 3000);
  const g2 = checkCuriositySpendGate({ state: s, ownCash: 400, amountYuan: 31, dateKey: '2026-12-27', singleSpendCap: 50 });
  assert.equal(g2.allowed, false, '用户配置更高仍受硬上限 30 约束');
  assert.equal(g2.singleCapCents, 3000);
  const g3 = checkCuriositySpendGate({ state: s, ownCash: 52, amountYuan: 3, dateKey: '2026-12-27', singleSpendCap: 30 });
  assert.equal(g3.allowed, false, '留 50 后仅可用 2 元');
  const g4 = checkCuriositySpendGate({ state: s, ownCash: 100, amountYuan: 16, dateKey: '2026-12-27', singleSpendCap: 30 });
  assert.equal(g4.allowed, false, '15% 上限 15 元');
  // 日限 60：30 + 30 预占后第 3 笔 1 元拒
  // 日限 60：20+20 可，+21 拒（合计 61）
  {
    const s20 = mk();
    reserveCuriositySpend(s20, { reservationId: 'a', dateKey: '2026-12-27', amountCents: 2000, nowMs: 1 });
    reserveCuriositySpend(s20, { reservationId: 'b', dateKey: '2026-12-27', amountCents: 2000, nowMs: 1 });
    const ok20 = checkCuriositySpendGate({ state: s20, ownCash: 400, amountYuan: 20, dateKey: '2026-12-27', singleSpendCap: 30 });
    assert.equal(ok20.allowed, true, '20+20+20 恰好 60 应可');
    reserveCuriositySpend(s20, { reservationId: 'c', dateKey: '2026-12-27', amountCents: 2000, nowMs: 1 });
    const no21 = checkCuriositySpendGate({ state: s20, ownCash: 400, amountYuan: 21, dateKey: '2026-12-27', singleSpendCap: 30 });
    assert.equal(no21.allowed, false, '20+20+20+21 超日限必拒');
  }
  reserveCuriositySpend(s, { reservationId: 'r1', dateKey: '2026-12-27', amountCents: 3000, nowMs: 1, scope: 'coop' });
  reserveCuriositySpend(s, { reservationId: 'r2', dateKey: '2026-12-27', amountCents: 3000, nowMs: 1, scope: 'coop' });
  const g5 = checkCuriositySpendGate({ state: s, ownCash: 400, amountYuan: 1, dateKey: '2026-12-27', singleSpendCap: 30 });
  assert.equal(g5.allowed, false);
  assert.match(g5.reason ?? '', /日限/);
  assert.equal(g5.dailyReservedCents, 6000);
  releaseCuriosityReservation(s, 'r1', 2);
  const g6 = checkCuriositySpendGate({ state: s, ownCash: 400, amountYuan: 20, dateKey: '2026-12-27', singleSpendCap: 30 });
  assert.equal(g6.allowed, true, '释放后额度应恢复');
  // 14 天日桶淘汰不抹除独立未结预占
  s.curiositySpendBuckets['2026-12-01'] = 500;
  s.curiositySpendBuckets['2026-12-27'] = 100;
  pruneCuriositySpendBuckets(s, '2026-12-27');
  assert.equal(s.curiositySpendBuckets['2026-12-01'], undefined, '超 14 天日桶应淘汰');
  assert.equal(s.curiositySpendReservations.some((r) => r.reservationId === 'r2'), true, '未结预占表绝不随 14 天淘汰');
  normalizeCuriositySpendState(s);

  // 审计轮转：128KiB × 3 代，单条 <=1KiB，脱敏 token，写失败可见
  const auditDir = mkdtempSync(join(tmpdir(), 'life-audit-'));
  try {
    for (let i = 0; i < 320; i += 1) {
      const r = appendGuardrailAudit(auditDir, {
        kind: 'test', seq: i, token: 'super-secret-token', reason: `通道 authorization: Bearer abcdef.${i} ${'很长'.repeat(120)}`,
      });
      assert.equal(r.ok, true);
    }
    const files = ['life-guardrail-audit.jsonl', 'life-guardrail-audit.jsonl.1', 'life-guardrail-audit.jsonl.2'];
    for (const f of files) {
      const fp = join(auditDir, f);
      assert.equal(existsSync(fp), true, `${f} 应存在`);
      assert.ok(statSync(fp).size <= GUARDRAIL_AUDIT_MAX_BYTES, `${f} 不应超过 128KiB`);
      const lines = readFileSync(fp, 'utf8').split('\n').filter(Boolean);
      for (const line of lines) {
        assert.ok(Buffer.byteLength(line, 'utf8') <= GUARDRAIL_AUDIT_MAX_ENTRY_BYTES, '单条审计行 <=1KiB');
        assert.ok(!line.includes('super-secret-token'), 'token 必须脱敏');
      }
    }
    const blocker = join(auditDir, 'not-a-dir');
    writeFileSync(blocker, 'x', 'utf8');
    const bad = appendGuardrailAudit(blocker, { kind: 'test' });
    assert.equal(bad.ok, false, '审计写失败必须可见返回 false');
  } finally {
    rmSync(auditDir, { recursive: true, force: true });
  }
});

test('需求5：全付费入口闲暇护栏 + 跨端 coop_preauth 30+30+1 / 20+20+21 / 真人自报拒绝', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'life-guard-world-'));
  const clockRef = { now: new Date(NOW.getTime()) };
  try {
    const { host, deferred } = hostWithDeferred();
    const world = await startWorld(dir, clockRef, { curiosityDailyCap: 5 }, host);
    world.state.money.ownCash = 400;
    world.state.money.allowanceCash = 500;
    world.state.money.cash = 900;
    world.state.wants = [{
      id: 'w-idle', what: '去河边拍一组冬日剪影', scale: 'small', kind: 'thing',
      since: new Date(clockRef.now.getTime() - 10 * 3_600_000).toISOString(), note: '',
    }];
    await world.tick();
    const ev = deferred.find((x) => x.item.type === 'life.curiosity');
    assert.ok(ev && ev.item.render());
    world.onEventsSettled([{ type: 'life.curiosity', cursor: 1, meta: ev.item.meta }], 'delivered');
    clockRef.now = new Date(clockRef.now.getTime() + 2 * 60_000);
    world.state.money.ownCash = 400;
    world.state.money.allowanceCash = 500;
    world.state.money.cash = 900;

    const ident = await world.panelInvoke('now', 'coop_identity');
    assert.equal(ident.ok, true);
    const mkReq = (n, amt, extra = {}) => {
      const pk = `hub:${ident.saveInstanceId}:1:r${n}:initiator`;
      return {
        preauthKey: pk, role: 'initiator',
        preauthEnvelope: {
          preauthKey: pk, role: 'initiator', originHubUuid: 'hub', roomUuid: 'room', roomGeneration: 1, leaseId: 'lease',
          initiatorDuoId: 'duoA', initiatorSaveId: ident.saveInstanceId, initiatorSaveGen: ident.saveGeneration,
          targetDuoId: 'duoB', targetSaveId: 'saveB', targetSaveGen: 1,
          actionType: 'gift_roommate', paramsHash: `ph${n}`, trustedAmountCents: amt * 100, originDateKey: ident.dateKey,
        },
        params: { giftKind: 'cash', amount: amt },
        ...extra,
      };
    };
    // 即使本机存在 ACTIVE 租约，面板直调仍缺肯定性可信来源：预授权一律拒绝，绝不预占/记账。
    world.state.sharedLease = {
      leaseId: 'lease', status: 'ACTIVE', active: true, stale: false,
      partnerId: 'duoB', partnerName: 'B', splitRatio: 0.5, myMonthlyShare: 0, myDailyRent: 0,
      fullMonthly: 0, homeTier: 'old', townName: '兰州', allowRentAdvance: false,
      updatedAtMs: clockRef.now.getTime(), appliedIds: ['lock:lease'], leaseReceipts: [],
      transferReceipts: [], rentShortfallRequests: [], lastReceiptWriteMs: 0,
    };
    for (const [idx, amt] of [[1, 30], [2, 30], [3, 1]]) {
      const r = await world.panelInvoke('now', 'coop_preauth', mkReq(idx, amt));
      assert.equal(r.ok, false, '面板直调 coop_preauth 无肯定性来源必须拒绝');
      assert.equal(r.code, 'COOP_UNTRUSTED_SOURCE');
    }
    // 自报真人 / 乱写来源同样拒绝
    const badHuman = await world.panelInvoke('now', 'coop_preauth', mkReq(6, 1, { byHuman: true }));
    assert.equal(badHuman.ok, false);
    const badTrust = await world.panelInvoke('now', 'coop_preauth', mkReq(7, 1, { source: 'arbitrary', trustedSource: false }));
    assert.equal(badTrust.ok, false);
    assert.equal(world.state.curiositySpendReservations?.length ?? 0, 0, '被拒预授权不得占用任何额度');
    // 无原信封/封键证明的释放同样拒绝且绝不落墓碑
    const rel = await world.panelInvoke('now', 'coop_release', { preauthKey: mkReq(1, 30).preauthKey, role: 'target' });
    assert.equal(rel.ok, false);
    assert.equal(Object.keys(world.state.duoCoopReleasedSealed ?? {}).length, 0);

    // 全付费入口代表性门禁：把自有现金调至 52（留 50 后仅 2 元可用）
    world.state.money.ownCash = 52;
    world.state.money.allowanceCash = 500;
    world.state.money.cash = 552;
    const call = async (name, args) => world.tools().find((t) => t.name === name).handler(args);
    const blockedChecks = [
      ['cert', await call('life_growth', { kind: 'cert', action: 'exam', cert: '厨师证' })],
      ['course', await call('life_growth', { kind: 'enroll', domain: 'cooking', tier: 'basic' })],
      ['home', await call('life_move', { action: 'buy_home_item', item: 'lr_sofa_fabric' })],
      ['farmRent', await call('life_estate', { domain: 'farm', action: 'rent' })],
      ['ranchRent', await call('life_estate', { domain: 'ranch', action: 'rent' })],
      ['party', await call('life_social', { kind: 'party', action: 'host', what: '窗边清茶' })],
      ['petAdopt', await call('life_pet_manage', { action: 'adopt', breed: '橘猫' })],
      ['workbench', await call('life_cook', { action: 'workbench', recipe: '手绘真丝团扇', mode: 'store' })],
    ];
    for (const [label, res] of blockedChecks) {
      assert.match(res.text ?? '', /闲暇自主消费护栏拦截|闲暇.*护栏|自有资金不足/, `${label} 应被拦截：${res.text}`);
    }
    assert.equal(world.state.money.allowanceCash, 500, '所有被拦入口均不得触碰零花钱');

    // applyCookRecipe(eat) 分时扣费：先预占、完工记原日桶、零花钱不变
    world.state.money.ownCash = 400;
    world.state.money.allowanceCash = 500;
    world.state.money.cash = 900;
    world.state.wants = [];
    const yam = RECIPES.find((r) => r.name === '炭烤红薯');
    assert.ok(yam);
    world.state.pantry = [{ id: 'p-yam', itemId: 'sweet_potato', name: '蜜薯红薯', qty: 2, kind: 'starch', freshVeg: true, origin: 'home-grown', unitCost: 3, acquiredAt: clockRef.now.toISOString() }];
    const cookRes = await call('life_cook', { action: 'cook', recipe: '炭烤红薯', mode: 'eat' });
    assert.equal(/护栏/.test(cookRes.text), false, cookRes.text);
    assert.equal(world.state.activity?.id, 'cook');
    assert.ok(world.state.activity?.curiosityReservationId);
    const rsv = world.state.curiositySpendReservations.find((r) => r.reservationId === world.state.activity.curiosityReservationId);
    assert.ok(rsv && rsv.status === 'active');
    assert.equal(rsv.amountCents, yam.fuelCost * 100);
    const ownBefore = world.state.money.ownCash;
    advance(world.state, new Date(clockRef.now.getTime() + (yam.minutes + 2) * 60_000));
    assert.equal(world.state.money.allowanceCash, 500, '分时烤红薯绝不触碰零花钱');
    assert.ok(Math.abs((ownBefore - world.state.money.ownCash) - yam.fuelCost) < 0.01, '实扣油盐炭火费');
    assert.equal(world.state.curiositySpendBuckets?.[ident.dateKey], yam.fuelCost * 100, '原服务日整数分日桶入账');
    assert.ok(world.state.activity === null);
    // applyCookRecipe(eat) 分时扣费中断：只退未消费余量，已扣进度留原日桶，零花不变
    const soup = RECIPES.find((r) => r.name === '番茄鸡蛋汤');
    assert.ok(soup && soup.fuelCost >= 2);
    clockRef.now = new Date(clockRef.now.getTime() + (yam.minutes + 2) * 60_000);
    // 保持同一闲暇回合窗口有效（测试内时间跳过了 15 分钟）
    world.state.curiosityHeartbeat.lastDeliveredAtMs = clockRef.now.getTime();
    world.curiosityIdleTurnActive = true;
    world.curiosityIdleTurnStartedMs = clockRef.now.getTime();
    world.state.vitals.food = 40;
    world.state.money.ownCash = 400;
    world.state.money.allowanceCash = 500;
    world.state.money.cash = 900;
    world.state.pantry = [
      { id: 'p-tomato', itemId: 'tomato', name: '沙瓤西红柿', qty: 2, kind: 'fruit', freshVeg: true, origin: 'home-grown', unitCost: 3, acquiredAt: clockRef.now.toISOString() },
      { id: 'p-egg', itemId: 'egg', name: '鲜鸡蛋', qty: 2, kind: 'egg_dairy', freshVeg: false, origin: 'ranch', unitCost: 3, acquiredAt: clockRef.now.toISOString() },
    ];
    const bucketBefore = world.state.curiositySpendBuckets?.[ident.dateKey] ?? 0;
    const ownBefore2 = world.state.money.ownCash;
    const res2 = await call('life_cook', { action: 'cook', recipe: '番茄鸡蛋汤', mode: 'eat' });
    assert.equal(/护栏/.test(res2.text), false, res2.text);
    const rsv2Id = world.state.activity?.curiosityReservationId;
    assert.ok(rsv2Id);
    const rsv2 = world.state.curiositySpendReservations.find((r) => r.reservationId === rsv2Id);
    assert.equal(rsv2.amountCents, soup.fuelCost * 100);
    const partialMs = Math.max(60_000, Math.round((soup.minutes * 60_000) * 0.6));
    advance(world.state, new Date(clockRef.now.getTime() + partialMs));
    assert.ok(world.state.activity?.id === 'act' || world.state.activity?.id === 'cook' || world.state.activity !== null, '中途仍在制作');
    const rsv2Now = world.state.curiositySpendReservations.find((r) => r.reservationId === rsv2Id);
    const consumedBeforeCancel = rsv2Now?.consumedCents ?? 0;
    assert.ok(consumedBeforeCancel > 0 && consumedBeforeCancel < soup.fuelCost * 100, `中途应已分时扣一部分：${consumedBeforeCancel}/${soup.fuelCost * 100} own=${world.state.money.ownCash}`);
    const cancelRes = applyAct(world.state, 'cancel', new Date(clockRef.now.getTime() + partialMs + 1000));
    assert.equal(cancelRes.ok, true, cancelRes.reason);
    const rsv2After = world.state.curiositySpendReservations.find((r) => r.reservationId === rsv2Id);
    assert.equal(rsv2After.status, 'released');
    assert.equal(rsv2After.remainingCents, 0, '中断释放未消费余量');
    assert.equal(world.state.money.allowanceCash, 500, '中断不退零花、也绝不动零花');
    assert.ok(Math.abs((ownBefore2 - world.state.money.ownCash) - consumedBeforeCancel / 100) < 0.011, '只扣已消费进度，仅退未消费余量');
    assert.equal((world.state.curiositySpendBuckets?.[ident.dateKey] ?? 0) - bucketBefore, consumedBeforeCancel, '已扣进度留原服务日桶不抹除');
    await world.stop();
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
