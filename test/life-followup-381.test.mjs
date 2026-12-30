/**
 * Life 3.8.1 后续返修回归（单 44 并发事务/实例排锁/重复引用 + 单 43 金额精度/出游统一口径）。
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { LifeWorld } from '../src/world.ts';
import { LIFE_DEFAULTS } from '../src/config.ts';
import { StateStore, freshState, normalize, applyUseSpecialty, applyCabinetRemove, classifyDurablePendingPayment } from '../src/state.ts';
import { freshHomeDecor } from '../src/home-decor.ts';
import { defaultDlcEstateState } from '../src/dlc-estate.ts';
import { ingestJourneyReturnBundles, unpackJourneyItem } from '../src/journey-unpack.ts';
import { scheduleDay, dueScheduleReminders } from '../src/schedule.ts';
import { creditWallet } from '../src/wallet.ts';

const T = new Date('2026-12-21T10:00:00+08:00');
const quietLog = { trace() {}, debug() {}, info() {}, warn() {}, error() {} };
function makeHost() {
  const host = {
    pushed: [],
    log: quietLog,
    pushEvent: async (e) => { host.pushed.push(e); return e; },
    pushDeferred() {},
    store: {},
    drainPendingEvents: async () => [],
  };
  return host;
}
function withCabinet() {
  const d = freshHomeDecor();
  d.ownedIds.push('lr_cabinet_honor');
  d.placed['living_room.furniture'] = 'lr_cabinet_honor';
  return d;
}
function cabinetWorld(dir, now = T) {
  return new LifeWorld({
    cfg: { ...LIFE_DEFAULTS(), enabled: true, dlcCompanionEnabled: true, homeCity: '兰州', weatherMode: 'builtin' },
    dataDir: dir, botName: '大肥鱼', now: () => now,
  });
}
const row = (id, extra = {}) => ({
  id, category: 'souvenir', catalogId: 'jp_fukuoka_souv_1', name: '测试纪念品',
  city: '福冈', charges: 1, nonResellable: true, tripId: 't', ...extra,
});
const honorRefs = (state) => (state.homeDecor?.honorCabinet ?? []).map((e) => e.sourceId ?? e.id);
const diskRefs = (dir) => honorRefs(JSON.parse(readFileSync(join(dir, 'life-state.json'), 'utf8')));

test('41a 并发两笔 cab 入柜均落盘并各广播一次；方法不永久失效，撤柜/停止/重载一致', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'life-381-conc-'));
  const host = makeHost();
  const w = cabinetWorld(dir);
  try {
    await w.start(host);
    w.state.homeDecor = withCabinet();
    w.state.specialties = [row('A'), row('B')];
    w.store.save(w.state);
    const origSave = w.store.save;
    const origBroadcast = w.broadcastLife;
    let saves = 0;
    let casts = 0;
    const saveSpy = (s) => { saves += 1; return origSave.call(w.store, s); };
    const castSpy = (now, opts) => { casts += 1; return origBroadcast.call(w, now, opts); };
    w.store.save = saveSpy;
    w.broadcastLife = castSpy;
    const tool = w.tools().find((t) => t.name === 'life_item_use');
    const use = (mode, id) => tool.handler({ mode, item_id: mode === 'uncabinet' ? id : `souvenir:${id}` });
    const res = await Promise.all([use('cabinet', 'A'), use('cabinet', 'B')]);
    assert.equal(res.every((r) => r.ok), true, JSON.stringify(res));
    assert.deepEqual(honorRefs(w.state).sort(), ['A', 'B']);
    assert.deepEqual(diskRefs(dir).sort(), ['A', 'B'], '并发成功后磁盘应有 A+B');
    assert.equal(casts, 2, '每次成功提交各广播一次');
    assert.equal(w.store.save, saveSpy, 'store.save 不得被替换为空函数');
    assert.equal(w.broadcastLife, castSpy, 'broadcastLife 不得被替换为空函数');
    assert.ok(saves >= 2);
    const next = await use('uncabinet', 'A');
    assert.equal(next.ok, true, next.text);
    assert.deepEqual(honorRefs(w.state), ['B']);
    assert.deepEqual(diskRefs(dir), ['B'], '后续单独撤柜仍需落盘且保留 B');
    assert.ok(saves >= 3, '后续写操作仍在调用真实 store.save');
    const state = w.state;
    await w.stop();
    assert.deepEqual(diskRefs(dir), ['B'], 'stop 后磁盘仍余 B');
    const reloaded = new StateStore(dir).load(T).state;
    assert.equal(reloaded.homeDecor.honorCabinet.length, 1);
    assert.equal(reloaded.homeDecor.honorCabinet[0].sourceId, 'B');
    assert.equal(reloaded.specialties.find((x) => x.id === 'B').lockedInCabinet, true);
    assert.notEqual(reloaded.specialties.find((x) => x.id === 'A').lockedInCabinet, true);
    void state;
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('41b 并发工具失败与面板成功互不抹除：失败仅丢本请求草稿，内存/磁盘保留 B', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'life-381-conc2-'));
  const host = makeHost();
  const w = cabinetWorld(dir);
  try {
    await w.start(host);
    w.state.homeDecor = withCabinet();
    w.state.specialties = [row('A'), row('B')];
    w.store.save(w.state);
    const origSave = w.store.save;
    const origBroadcast = w.broadcastLife;
    let casts = 0;
    w.store.save = (s) => origSave.call(w.store, s);
    w.broadcastLife = (now, opts) => { casts += 1; return origBroadcast.call(w, now, opts); };
    const tool = w.tools().find((t) => t.name === 'life_item_use');
    const [absent, panel] = await Promise.all([
      tool.handler({ mode: 'cabinet', item_id: 'souvenir:absent' }),
      w.panelInvoke('home', 'honorCabinetPlace', [{ itemId: 'souvenir:B' }]),
    ]);
    assert.equal(absent.ok, false);
    assert.equal(absent.errorCode, 'SOUVENIR_NOT_FOUND');
    assert.equal(panel.ok, true, panel.reason || panel.message);
    assert.deepEqual(honorRefs(w.state), ['B']);
    assert.deepEqual(diskRefs(dir), ['B']);
    assert.equal(casts, 1, '仅成功面板提交广播一次');
    const later = await tool.handler({ mode: 'cabinet', item_id: 'souvenir:A' });
    assert.equal(later.ok, true, later.text);
    assert.deepEqual(honorRefs(w.state).sort(), ['A', 'B']);
    assert.deepEqual(diskRefs(dir).sort(), ['A', 'B']);
    await w.stop();
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('41c 指定实例 ID 缺失明确拒绝且不锁同五元组另一件；无实例键旧条目仍可回退', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'life-381-sametuple-'));
  const host = makeHost();
  const w = cabinetWorld(dir);
  try {
    await w.start(host);
    w.state.homeDecor = withCabinet();
    w.state.specialties = [row('A'), row('B')];
    const bundleItem = {
      kind: 'souvenir', bundleItemId: 'bb', instanceId: 'B', tripId: 't', name: '测试纪念品',
      city: '福冈', catalogId: 'jp_fukuoka_souv_1', nonResellable: true,
    };
    ingestJourneyReturnBundles(w.state, [{ tripId: 't', souvenirs: [bundleItem], photos: [], tasteNotes: [], specialtyPacks: [] }], +T);
    assert.equal(w.state.dlcCompanion.unpackQueue[0].alreadyOwned, true);
    assert.equal(applyUseSpecialty(w.state, 'B', T).ok, true);
    w.store.save(w.state);
    const res = await w.tools().find((t) => t.name === 'life_journey_unpack')
      .handler({ action: 'display_cabinet', bundleItemId: 'bb' });
    assert.equal(res.ok, false);
    assert.equal(res.errorCode, 'ALREADY_OWNED_MISSING');
    assert.equal(w.state.specialties.find((x) => x.id === 'A').lockedInCabinet, undefined, 'A 不得被错锁');
    assert.equal(w.state.homeDecor.honorCabinet.length, 0);
    assert.equal(w.state.dlcCompanion.unpackQueue.length, 1);
    const disk = JSON.parse(readFileSync(join(dir, 'life-state.json'), 'utf8'));
    assert.equal(disk.specialties.find((x) => x.id === 'A').lockedInCabinet, undefined);
    assert.equal(disk.homeDecor.honorCabinet.length, 0);
    await w.stop();
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
  // 无实例键旧条目：仍按五元组证据回退锁定唯一未锁件
  const s = freshState(T);
  s.homeDecor = withCabinet();
  s.specialties = [row('L', { nonResellable: true, tripId: 't' })];
  ingestJourneyReturnBundles(s, [{
    tripId: 't', photos: [], tasteNotes: [], specialtyPacks: [],
    souvenirs: [{ kind: 'souvenir', bundleItemId: 'legacy-1', catalogId: 'jp_fukuoka_souv_1', name: '测试纪念品', city: '福冈', tripId: 't', nonResellable: true }],
  }], +T);
  const r = unpackJourneyItem(s, 'display_cabinet', 'legacy-1', +T);
  assert.equal(r.ok, true, r.text);
  assert.equal(s.specialties.find((x) => x.id === 'L').lockedInCabinet, true);
  assert.equal(s.homeDecor.honorCabinet[0].sourceId, 'L');
});

test('41d 重复 sourceId 老档：normalize 只留一份有效绑定并脱钩悬空格，二次重载撤格不会解掉存续格锁', () => {
  for (const kind of ['work_output', 'souvenir']) {
    let s = freshState(T);
    s.homeDecor = withCabinet();
    s.homeDecor.honorCabinet = ['X', 'Y'].map((id) => ({ id, sourceId: 'B', title: '同名', kind }));
    if (kind === 'work_output') {
      s.workOutputs = [{ id: 'B', jobId: 'wb_art_concept_artbook', name: '同名', count: 1, quality: 'exquisite', lockedInCabinet: true }];
    } else {
      s.specialties = [row('B', { lockedInCabinet: true })];
    }
    s = normalize(normalize(s, T), T);
    const kept = s.homeDecor.honorCabinet.filter((e) => e.sourceId === 'B');
    assert.equal(kept.length, 1, `${kind}：重复引用只保留一份有效绑定`);
    assert.equal(s.homeDecor.honorCabinet.find((e) => e.id === 'Y').sourceId, undefined, `${kind}：悬空格脱钩`);
    const items = kind === 'work_output' ? s.workOutputs : s.specialties;
    assert.equal(items.find((x) => x.id === 'B').lockedInCabinet, true);
    assert.equal(applyCabinetRemove(s, 'honor', 'Y', T).ok, true);
    assert.equal(items.find((x) => x.id === 'B').lockedInCabinet, true, `${kind}：撤 Y 不得解掉 X 存续格的锁`);
    assert.equal(s.homeDecor.honorCabinet.length, 1);
    assert.equal(s.homeDecor.honorCabinet[0].sourceId, 'B');
    const reload = normalize(normalize(JSON.parse(JSON.stringify(s)), T), T);
    assert.equal((kind === 'work_output' ? reload.workOutputs : reload.specialties).find((x) => x.id === 'B').lockedInCabinet, true);
    assert.equal(reload.homeDecor.honorCabinet[0].sourceId, 'B');
    assert.equal(applyCabinetRemove(reload, 'honor', reload.homeDecor.honorCabinet[0].id, T).ok, true);
    assert.equal((kind === 'work_output' ? reload.workOutputs : reload.specialties).find((x) => x.id === 'B').lockedInCabinet, false, '撤最后存续格才解锁');
  }
  // 未经 normalize 的重复引用直接撤一格也不得提前解锁
  const raw = freshState(T);
  raw.homeDecor = withCabinet();
  raw.homeDecor.honorCabinet = ['X', 'Y'].map((id) => ({ id, sourceId: 'B', title: '同名', kind: 'souvenir' }));
  raw.specialties = [row('B', { lockedInCabinet: true })];
  assert.equal(applyCabinetRemove(raw, 'honor', 'Y', T).ok, true);
  assert.equal(raw.specialties.find((x) => x.id === 'B').lockedInCabinet, true, '释放前复查存续格引用');
});

function writeJourney(dir, o) {
  writeFileSync(join(dir, 'journey-public.json'), JSON.stringify({
    schema: 1, phase: 'staying', city: { id: 'tk', name: '东京', timezone: 'Asia/Tokyo' }, updatedAt: new Date().toISOString(), ...o,
  }), 'utf8');
}

test('43a 出游判定统一：新鲜在途/停留、无城市均 done；断更/错城不 done 且提醒；面板/工具/日历一致', async () => {
  const T0 = new Date('2026-12-16T02:00:00Z');
  const run = async (journey, cityName) => {
    const dir = mkdtempSync(join(tmpdir(), 'life-381-travel-'));
    const host = makeHost();
    const w = new LifeWorld({
      cfg: { ...LIFE_DEFAULTS(), enabled: true, homeCity: '兰州', weatherMode: 'builtin' },
      dataDir: dir, botName: '大肥鱼', log: () => {}, now: () => T0,
    });
    try {
      writeJourney(dir, journey);
      await w.start(host);
      await w.panelInvoke('schedule', 'saveEvent', [{ kind: 'travel', dateKey: '2026-12-16', cityName, title: '去玩', remindTime: '09:00' }]);
      const snap = await w.panelInvoke('schedule', 'snapshot');
      const list = await w.tools().find((t) => t.name === 'life_intent').handler({ topic: 'schedule', action: 'list' });
      const due = dueScheduleReminders(w.state, snap.today, w.journey);
      return { snap, list, due, w };
    } finally {
      await w.stop?.();
      rmSync(dir, { recursive: true, force: true });
    }
  };
  const freshTravel = { updatedAt: T0.toISOString(), phase: 'traveling', city: { id: 'lanzhou', name: '兰州', timezone: 'Asia/Shanghai' }, leg: { toName: '西安', toId: 'xian' } };
  {
    const { snap, list, due } = await run(freshTravel, '西安');
    assert.equal(snap.today.events[0].done, true, '指定城市新鲜在途差 西安→done');
    assert.equal(snap.calendar.find((c) => c.title === '去玩').done, true, 'calendar done 同口径');
    assert.equal(snap.travelToday[0].done, true, 'travelToday.done 同口径');
    assert.equal(snap.travelToday[0].cityMatch, true);
    assert.deepEqual(due, [], '已匹配不再逾期提醒');
    assert.equal(list.text.includes('去玩'), false, 'life_intent list 不列已匹配项');
  }
  {
    const { snap, list, due } = await run(freshTravel, '');
    assert.equal(snap.today.events[0].done, true, '无城市新鲜在途也 done');
    assert.equal(snap.calendar.find((c) => c.title === '去玩').done, true);
    assert.equal(snap.travelToday[0].done, true);
    assert.deepEqual(due, []);
    assert.equal(list.text.includes('去玩'), false);
  }
  {
    const staleTravel = { ...freshTravel, updatedAt: new Date(+T0 - 86_400_000).toISOString() };
    const { snap, list, due } = await run(staleTravel, '西安');
    assert.equal(snap.today.events[0].done, false, '断更不 done');
    assert.equal(snap.calendar.find((c) => c.title === '去玩').done, false);
    assert.equal(snap.travelToday[0].done, false);
    assert.ok(due.some((x) => x.includes('去玩')), '断更照常提醒');
    assert.equal(list.text.includes('去玩'), true);
  }
  {
    const { snap, due } = await run(freshTravel, '上海');
    assert.equal(snap.today.events[0].done, false, '错城不 done');
    assert.equal(snap.calendar.find((c) => c.title === '去玩').done, false);
    assert.equal(snap.travelToday[0].done, false);
    assert.ok(due.some((x) => x.includes('去玩')));
  }
  {
    const stay = { updatedAt: T0.toISOString(), phase: 'staying', city: { id: 'xian', name: '西安', timezone: 'Asia/Shanghai' } };
    const { snap, due } = await run(stay, '西安');
    assert.equal(snap.today.events[0].done, true, '新鲜停留同城也 done');
    assert.deepEqual(due, []);
  }
});

test('43b 自有资金与门槛保留到分：快照/公开投影/面板文案不再取整，差额精确到 0.25', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'life-381-money-'));
  const host = makeHost();
  const w = new LifeWorld({
    cfg: { ...LIFE_DEFAULTS(), enabled: true, homeCity: '兰州', weatherMode: 'builtin' },
    dataDir: dir, botName: '大肥鱼', now: () => T,
  });
  try {
    await w.start(host);
    w.state.money.ownCash = 1999.75;
    w.state.money.allowanceCash = 5000;
    w.state.money.cash = 6999.75;
    const res = await w.panelInvoke('schedule', 'setTravelGate', [{ minOwnCashForTravel: 2000 }]);
    assert.equal(res.ok, true, res.message);
    assert.equal(res.ownCash, 1999.75, '快照 ownCash 不得四舍五入为整数');
    assert.equal(res.shortfall, 0.25);
    const pub = JSON.parse(readFileSync(join(dir, 'life-public.json'), 'utf8'));
    assert.equal(pub.ledger.ownCash, 1999.75);
    assert.equal(pub.travelGate.minOwnCash, 2000);
    const decimal = await w.panelInvoke('schedule', 'setTravelGate', [{ minOwnCashForTravel: 2000.5 }]);
    assert.equal(decimal.ok, true, decimal.message);
    assert.equal(decimal.minOwnCashForTravel, 2000.5);
    assert.equal(decimal.ownCash, 1999.75);
    assert.equal(decimal.shortfall, 0.75);
    const pub2 = JSON.parse(readFileSync(join(dir, 'life-public.json'), 'utf8'));
    assert.equal(pub2.travelGate.minOwnCash, 2000.5, 'travelGate.minOwnCash 保留到分');
    const card = w.scheduleTodayCard(T);
    assert.match(card.travelGateLabel, /1999\.75/);
    assert.match(card.travelGateLabel, /还差 0\.75/);
    // 当前面板（web/panel-3.17.1-cdcaefce3fb7.js）带出门资金门槛「还差」提示；3.7.0 / 3.8.0 旧面板已是冻结的历史文件，不再镜像
    const panel = readFileSync(new URL('../web/panel-3.17.1-cdcaefce3fb7.js', import.meta.url), 'utf8');
    assert.match(panel, /还差 \$\{d\.shortfall\} 元/);
  } finally {
    await w.stop?.();
    rmSync(dir, { recursive: true, force: true });
  }
});

test('44a 事务前置结算挂起期间，日程面板写门槛/日程各自落盘并广播；失败的入柜事务不抹除、life-public.json 门槛不丢', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'life-381-txgate-'));
  const host = makeHost();
  const w = cabinetWorld(dir);
  let release = () => {};
  try {
    await w.start(host);
    w.state.homeDecor = withCabinet();
    w.state.specialties = [row('A')];
    w.store.save(w.state);
    /* 让工具前结算停在一个真实的 await 上（Hub 小店状态同步），模拟慢网。 */
    const est = defaultDlcEstateState(false);
    est.frozenAt = T.toISOString();
    est.shop = { status: 'hibernating', shopId: 'shop-1', pendingSyncStatus: 'hibernating' };
    w.state.dlcEstate = est;
    let syncCalls = 0;
    w.syncShopStatusToHub = () => { syncCalls += 1; return new Promise((r) => { release = r; }); };
    const pubGate = () => JSON.parse(readFileSync(join(dir, 'life-public.json'), 'utf8')).travelGate?.minOwnCash;
    const diskGate = () => JSON.parse(readFileSync(join(dir, 'life-state.json'), 'utf8')).schedule?.minOwnCashForTravel ?? 0;
    const origBroadcast = w.broadcastLife;
    const publishedGates = [];
    w.broadcastLife = function (now, opts) { const r = origBroadcast.call(w, now, opts); publishedGates.push(pubGate()); return r; };
    const tool = w.tools().find((t) => t.name === 'life_item_use');
    const flush = () => new Promise((r) => setImmediate(r));

    /* 第一轮：事务挂起 → 面板写门槛 2500 + 存一条日程 → 事务失败（找不到成品）。 */
    const failing = tool.handler({ mode: 'cabinet', item_id: 'souvenir:absent' });
    await flush();
    assert.equal(syncCalls, 1, '入柜事务已停在工具前结算的 await 上');
    const gateRes = await w.panelInvoke('schedule', 'setTravelGate', [{ minOwnCashForTravel: 2500 }]);
    const evRes = await w.panelInvoke('schedule', 'saveEvent', [{ kind: 'travel', dateKey: '2026-12-25', cityName: '西安', title: '去西安玩' }]);
    assert.equal(gateRes.ok, true, gateRes.message);
    assert.equal(evRes.ok, true, evRes.message);
    assert.equal(pubGate(), 2500, '事务挂起期间门槛已进 life-public.json（Journey 跨仓读到的就是它）');
    assert.equal(diskGate(), 2500, '事务挂起期间门槛已落盘');
    assert.deepEqual(publishedGates, [2500, 2500], '两次写入各广播一次，且都带新门槛');
    release();
    const failed = await failing;
    assert.equal(failed.ok, false);
    assert.equal(w.state.schedule.minOwnCashForTravel, 2500, '失败事务的回滚不得抹掉门槛');
    assert.equal(diskGate(), 2500, '失败事务后磁盘门槛不丢');
    assert.equal(pubGate(), 2500, '失败事务后公开投影门槛不丢');
    assert.ok(w.state.schedule.events.some((e) => e.title === '去西安玩'), '失败事务的回滚不得抹掉并发存入的日程');
    assert.ok(JSON.parse(readFileSync(join(dir, 'life-state.json'), 'utf8')).schedule.events.some((e) => e.title === '去西安玩'));
    assert.deepEqual(publishedGates, [2500, 2500], '失败事务零广播，且不得用旧门槛覆盖公开投影');

    /* 第二轮：同样的挂起，面板再改门槛 → 合法入柜与并发日程写入都成功，互不覆盖。 */
    const passing = tool.handler({ mode: 'cabinet', item_id: 'souvenir:A' });
    await flush();
    assert.equal(syncCalls, 2);
    const raised = await w.panelInvoke('schedule', 'setTravelGate', [{ minOwnCashForTravel: 3000 }]);
    assert.equal(raised.ok, true, raised.message);
    release();
    const passed = await passing;
    assert.equal(passed.ok, true, passed.text);
    assert.deepEqual(honorRefs(w.state), ['A']);
    assert.equal(w.state.schedule.minOwnCashForTravel, 3000, '成功提交不得抹掉结算期间的并发写入');
    assert.equal(diskGate(), 3000);
    assert.equal(pubGate(), 3000);
    await w.stop();
    assert.equal(diskGate(), 3000, 'stop 后磁盘门槛仍为 3000');
  } finally {
    release();
    await w.stop?.().catch(() => {});
    rmSync(dir, { recursive: true, force: true });
  }
});

test('44b clear() 后排在队列里的旧事务不执行、不提交进新档案', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'life-381-txclear-'));
  const host = makeHost();
  const w = cabinetWorld(dir);
  let release = () => {};
  try {
    await w.start(host);
    w.state.homeDecor = withCabinet();
    w.state.specialties = [row('A')];
    w.store.save(w.state);
    const est = defaultDlcEstateState(false);
    est.frozenAt = T.toISOString();
    est.shop = { status: 'hibernating', shopId: 'shop-1', pendingSyncStatus: 'hibernating' };
    w.state.dlcEstate = est;
    let syncCalls = 0;
    w.syncShopStatusToHub = () => { syncCalls += 1; return new Promise((r) => { release = r; }); };
    const tool = w.tools().find((t) => t.name === 'life_item_use');
    const flush = () => new Promise((r) => setImmediate(r));
    /* 第一笔停在前置结算里占住写队列，第二笔只能排队。 */
    const first = tool.handler({ mode: 'cabinet', item_id: 'souvenir:absent' });
    await flush();
    assert.equal(syncCalls, 1);
    const queued = tool.handler({ mode: 'cabinet', item_id: 'souvenir:A' });
    await flush();
    w.webUi().storage.find((p) => p.key === 'life.state').clear();
    const generation = w.stateGeneration;
    release();
    /* 结算中被清理的那一笔照旧抛错取消（既有行为）；这里只验排队的那一笔。 */
    const [, r2] = await Promise.allSettled([first, queued]);
    assert.equal(w.stateGeneration, generation, 'clear 之后不再有新的换代');
    assert.equal(r2.status, 'fulfilled');
    assert.match(r2.value.text ?? '', /清理/, '排队的旧请求不得在新档案上执行');
    assert.equal(syncCalls, 1, '排队的旧请求连工具前结算都不再跑');
    assert.equal(w.state.homeDecor.honorCabinet.length, 0, '旧请求不得把旧展品提交进新档案');
    assert.deepEqual(honorRefs(w.state), []);
    await w.stop();
  } finally {
    release();
    await w.stop?.().catch(() => {});
    rmSync(dir, { recursive: true, force: true });
  }
});

test('44c 结算期间并发写入落盘失败：之后的入柜失败不清脏标记，下一跳补存', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'life-381-txdirty-'));
  const host = makeHost();
  const w = cabinetWorld(dir);
  let release = () => {};
  try {
    await w.start(host);
    w.state.homeDecor = withCabinet();
    w.store.save(w.state);
    const est = defaultDlcEstateState(false);
    est.frozenAt = T.toISOString();
    est.shop = { status: 'hibernating', shopId: 'shop-1', pendingSyncStatus: 'hibernating' };
    w.state.dlcEstate = est;
    w.syncShopStatusToHub = () => new Promise((r) => { release = r; });
    const tool = w.tools().find((t) => t.name === 'life_item_use');
    const pending = tool.handler({ mode: 'cabinet', item_id: 'souvenir:absent' });
    await new Promise((r) => setImmediate(r));
    /* 事务挂起期间，门槛 1800 已提交。另一笔入账落盘失败只剩内存 + 脏标记。
     * 日程新契约要求门槛保存失败时明确拒绝，不能再断言失败的写入也返回成功。 */
    const res = await w.panelInvoke('schedule', 'setTravelGate', [{ minOwnCashForTravel: 1800 }]);
    assert.equal(res.ok, true);
    const disk = () => JSON.parse(readFileSync(join(dir, 'life-state.json'), 'utf8'));
    const pubGate = () => JSON.parse(readFileSync(join(dir, 'life-public.json'), 'utf8')).travelGate?.minOwnCash;
    const realSave = w.store.save;
    w.store.save = () => { throw new Error('EIO'); };
    const { ownAfter } = creditWallet(w.state, 17);
    assert.equal(w.saveDeliveredState(), false);
    assert.equal(disk().money.ownCash, ownAfter - 17);
    const refused = await w.panelInvoke('schedule', 'setTravelGate', [{ minOwnCashForTravel: 2400 }]);
    assert.equal(refused.ok, false);
    assert.match(refused.message, /未保存/);
    assert.equal(refused.minOwnCashForTravel, 1800);
    assert.equal(pubGate(), 1800);
    assert.equal(disk().schedule.minOwnCashForTravel, 1800);
    assert.equal(w.stateSaveDirty, true, '落盘失败必须留脏标记');
    release();
    assert.equal((await pending).ok, false);
    assert.equal(w.stateSaveDirty, true, '事务内被压下的补存不得清掉真实档案的脏标记');
    assert.equal(w.state.schedule.minOwnCashForTravel, 1800, '之前成功的门槛不被回滚，失败的修改不夹带进补存');
    assert.equal(w.state.money.ownCash, ownAfter, '仅剩内存的并发写入不得被回滚抹掉');
    /* 脏标记还在，恢复后下一跳补存，磁盘与内存一致。 */
    w.store.save = realSave;
    w.syncShopStatusToHub = async () => {};
    await w.panelInvoke('schedule', 'snapshot');
    assert.equal(JSON.parse(readFileSync(join(dir, 'life-state.json'), 'utf8')).schedule.minOwnCashForTravel, 1800, '下一跳必须补存');
    assert.equal(disk().money.ownCash, ownAfter, '真实脏写入必须补存');
    assert.equal(pubGate(), 1800);
    assert.equal(w.stateSaveDirty, false);
  } finally {
    release();
    await w.stop?.().catch(() => {});
    rmSync(dir, { recursive: true, force: true });
  }
});

test('43c 今日在途/停留时，life_intent list 仍列出未来 7 天同城与未填城的出游日程（与日历 done:false 一致）', async () => {
  const T0 = new Date('2026-12-16T02:00:00Z');
  const dir = mkdtempSync(join(tmpdir(), 'life-381-week-'));
  const host = makeHost();
  const w = new LifeWorld({
    cfg: { ...LIFE_DEFAULTS(), enabled: true, homeCity: '兰州', weatherMode: 'builtin' },
    dataDir: dir, botName: '大肥鱼', log: () => {}, now: () => T0,
  });
  try {
    writeJourney(dir, { phase: 'traveling', city: { id: 'lanzhou', name: '兰州', timezone: 'Asia/Shanghai' }, leg: { toName: '西安', toId: 'xian' } });
    await w.start(host);
    const save = (event) => w.panelInvoke('schedule', 'saveEvent', [event]);
    assert.equal((await save({ kind: 'travel', dateKey: '2026-12-16', cityName: '西安', title: '今日去西安' })).ok, true);
    assert.equal((await save({ kind: 'travel', dateKey: '2026-12-19', cityName: '西安', title: '再去西安' })).ok, true);
    assert.equal((await save({ kind: 'travel', dateKey: '2026-12-21', title: '随便逛逛' })).ok, true);
    assert.equal((await save({ kind: 'task', dateKey: '2026-12-20', title: '买特产' })).ok, true);
    const snap = await w.panelInvoke('schedule', 'snapshot');
    const done = (title) => snap.calendar.find((c) => c.title === title).done;
    assert.equal(done('今日去西安'), true, '今日出游在途去西安：已完成');
    assert.equal(done('再去西安'), false, '未来的同城出游不算完成');
    assert.equal(done('随便逛逛'), false, '未来的未填城出游不算完成');
    const list = await w.tools().find((t) => t.name === 'life_intent').handler({ topic: 'schedule', action: 'list' });
    assert.equal(list.text.includes('今日去西安'), false, '今日已匹配的出游不再列出');
    assert.equal(list.text.includes('再去西安'), true, '未来 7 天同城出游必须列出');
    assert.equal(list.text.includes('随便逛逛'), true, '未来 7 天未填城出游必须列出');
    assert.equal(list.text.includes('买特产'), true, '普通日程照常列出');
    await w.stop();
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('41e 持久判重：分账 null/负数/非数不得洗成 0 后误判 match', () => {
  const rec = (extra) => ({ id: 'pay-x', kind: 'travel_basic', source: 'journey', ...extra });
  const ask = (r) => classifyDurablePendingPayment(r, { amount: 100, source: 'journey', channel: 'life-pending' });
  assert.equal(ask(rec({ ownPaid: 100, allowancePaid: 0 })).status, 'match');
  assert.equal(ask(rec({ ownPaid: 100 })).status, 'unknown', '缺 allowancePaid');
  assert.equal(ask(rec({ ownPaid: null, allowancePaid: 100 })).status, 'unknown', 'null 不得当作 0');
  assert.equal(ask(rec({ ownPaid: -50, allowancePaid: 150 })).status, 'unknown', '负数不得与正数相抵后匹配');
  assert.equal(ask(rec({ ownPaid: 100, allowancePaid: '0' })).status, 'unknown', '字符串不得被强转');
});

/** 来票 + 入柜失败的共用夹具：真实余额 9950 自有 + 300 零花，一张 397 元票，然后入柜一个不存在的纪念品。 */
async function ticketThenFailedCabinet(dir, writeTicket) {
  const host = makeHost();
  const w = cabinetWorld(dir);
  try {
    await w.start(host);
    Object.assign(w.state.money, { ownCash: 9950, allowanceCash: 300, cash: 10250 });
    w.store.save(w.state);
    writeTicket();
    const res = await w.tools().find((t) => t.name === 'life_item_use').handler({ mode: 'cabinet', item_id: 'souvenir:absent' });
    assert.equal(res.ok, false, '入柜失败才会走到丢弃草稿的分支');
    return w;
  } catch (e) {
    await w.stop?.().catch(() => {});
    throw e;
  }
}

test('1G life-pending 新票 + 入柜失败：票照常扣真实余额、留 pendingPayments、写 applied 回执，磁盘与内存一致', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'life-381-ticket-pending-'));
  const id = 'lp-tr-buy-mx-xian';
  const pendDir = join(dir, 'life-pending');
  const w = await ticketThenFailedCabinet(dir, () => {
    mkdirSync(pendDir, { recursive: true });
    writeFileSync(join(pendDir, `${id}.json`), JSON.stringify({ id, at: T.toISOString(), source: 'journey', kind: 'travel_basic', amount: 397, note: '路费' }), 'utf8');
  });
  try {
    const disk = JSON.parse(readFileSync(join(dir, 'life-state.json'), 'utf8'));
    assert.deepEqual([w.state.money.cash, w.state.money.ownCash, w.state.money.allowanceCash], [9853, 9853, 0], '先扣零花钱 300，再扣自有 97');
    assert.deepEqual([disk.money.cash, disk.money.ownCash, disk.money.allowanceCash], [9853, 9853, 0], '磁盘余额必须已扣 397');
    assert.equal(w.state.pendingPayments[id]?.ownPaid + w.state.pendingPayments[id]?.allowancePaid, 397, '内存保留持久支付台账');
    assert.equal(disk.pendingPayments[id]?.ownPaid + disk.pendingPayments[id]?.allowancePaid, 397, '磁盘保留持久支付台账');
    const receipt = JSON.parse(readFileSync(join(pendDir, 'receipts', `${id}.json`), 'utf8'));
    assert.equal(receipt.status, 'applied');
    assert.equal(receipt.ownPaid + receipt.allowancePaid, 397);
    assert.equal(existsSync(join(pendDir, 'done', `${id}.json`)), true, '原票已归档');
    assert.equal(existsSync(join(pendDir, `${id}.json`)), false, '原票不再留在待处理');
  } finally {
    await w.stop?.();
    rmSync(dir, { recursive: true, force: true });
  }
});

test('1H 旧 life-spend 票 + 入柜失败：life-spend-settled.json 与真实余额、spendApplied 一致', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'life-381-ticket-spend-'));
  const id = 'lp-tr-buy-legacy';
  const w = await ticketThenFailedCabinet(dir, () => {
    mkdirSync(join(dir, 'life-spend'), { recursive: true });
    writeFileSync(join(dir, 'life-spend', `${id}.json`), JSON.stringify({ id, at: T.toISOString(), amount: 397, note: '路费' }), 'utf8');
  });
  try {
    assert.equal(w.state.spendApplied.includes(id), true, '内存记为已入账');
    assert.equal(w.state.money.cash, 9853);
    const disk = JSON.parse(readFileSync(join(dir, 'life-state.json'), 'utf8'));
    assert.equal(disk.spendApplied.includes(id), true, '磁盘记为已入账');
    assert.equal(disk.money.cash, 9853, '磁盘余额已扣 397');
    assert.equal(readFileSync(join(dir, 'life-spend-settled.json'), 'utf8').includes(id), true, '已结票简表与真实入账一致');
  } finally {
    await w.stop?.();
    rmSync(dir, { recursive: true, force: true });
  }
});

test('1I 只读日程快照的结算在途时并发合法入柜：不重跑结算、入柜成功、没有误报并发', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'life-381-snapcab-'));
  const host = makeHost();
  let nowMs = +T;
  const w = cabinetWorld(dir, new Date(nowMs));
  w.opts.now = () => new Date(nowMs);
  let release = () => {};
  try {
    await w.start(host);
    w.state.homeDecor = withCabinet();
    w.state.specialties = [row('A')];
    w.store.save(w.state);
    const est = defaultDlcEstateState(false);
    est.frozenAt = T.toISOString();
    est.shop = { status: 'hibernating', shopId: 'shop-1', pendingSyncStatus: 'hibernating' };
    w.state.dlcEstate = est;
    /* 只读快照的结算停在一个真实的 await 上（Hub 小店状态同步）；期间时钟前进，结算会推进 updatedAt。 */
    nowMs += 60_000;
    w.syncShopStatusToHub = () => new Promise((r) => { release = r; });
    let settles = 0;
    const origInner = w.settleBeforeToolInner.bind(w);
    w.settleBeforeToolInner = (now, generation, opts) => { settles += 1; return origInner(now, generation, opts); };
    const snap = w.panelInvoke('schedule', 'snapshot');
    await new Promise((r) => setImmediate(r));
    assert.equal(settles, 1, '快照已开始工具前结算');
    const cab = w.tools().find((t) => t.name === 'life_item_use').handler({ mode: 'cabinet', item_id: 'souvenir:A' });
    await new Promise((r) => setImmediate(r));
    release();
    const [snapRes, cabRes] = await Promise.all([snap, cab]);
    assert.equal(snapRes.ok, true);
    assert.equal(cabRes.ok, true, cabRes.text);
    assert.equal(cabRes.errorCode, undefined);
    assert.deepEqual(honorRefs(w.state), ['A']);
    assert.deepEqual(diskRefs(dir), ['A']);
    assert.equal(settles, 1, '入柜复用在途的结算，不重跑 settleBeforeToolInner');
  } finally {
    release();
    await w.stop?.().catch(() => {});
    rmSync(dir, { recursive: true, force: true });
  }
});
