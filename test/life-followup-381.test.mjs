/**
 * Life 3.8.1 后续返修回归（单 44 并发事务/实例排锁/重复引用 + 单 43 金额精度/出游统一口径）。
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { LifeWorld } from '../src/world.ts';
import { LIFE_DEFAULTS } from '../src/config.ts';
import { StateStore, freshState, normalize, applyUseSpecialty, applyCabinetRemove } from '../src/state.ts';
import { freshHomeDecor } from '../src/home-decor.ts';
import { ingestJourneyReturnBundles, unpackJourneyItem } from '../src/journey-unpack.ts';
import { scheduleDay, dueScheduleReminders } from '../src/schedule.ts';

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
    // 面板两份保持同一逻辑
    const p37 = readFileSync(new URL('../web/panel-3.7.0.js', import.meta.url), 'utf8');
    const p38 = readFileSync(new URL('../web/panel-3.8.0.js', import.meta.url), 'utf8');
    assert.equal(p37, p38, 'panel-3.7.0.js 与 panel-3.8.0.js 保持同一逻辑');
    assert.match(p38, /还差 \$\{d\.shortfall\} 元/);
  } finally {
    await w.stop?.();
    rmSync(dir, { recursive: true, force: true });
  }
});
