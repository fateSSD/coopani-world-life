/**
 * Phase A 纯单机速赢三项聚合回归（A1 外出折叠 / A2-1 动物保留 / A2-2 田地枯萎与雨浇 / A3 私家车与驾驶岗）。
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { LIFE_DEFAULTS } from '../src/config.ts';
import { LifeWorld } from '../src/world.ts';
import {
  freshState, advance, applyLearn, applyWork, applyMaintainEquip, snapshot,
} from '../src/state.ts';
import {
  normFarm, settleFarmMoisture, applyHarvest, applyWater, applyFertilizePlot, farmPlotView,
} from '../src/farm.ts';
import {
  normRanch, isAutoHarvestFishPen, applyToggleKeepPen, applyHarvestRanch,
  applyCollectRanch, ranchPenView, applyFeedAnimal, runFarmHelperCatchup, countPendingFarmWork,
} from '../src/ranch.ts';
import { buildCareerOverview } from '../src/recipes.ts';
import { jobMaintainKey, CAR_BOOST_JOB_IDS } from '../src/town-life.ts';
import { JOBS } from '../src/jobs.ts';

const NOW = new Date('2026-12-20T10:00:00+08:00');
const H = 3_600_000;

function baseState(now = NOW) {
  const s = freshState(now);
  s.money.cash = 50000;
  s.money.ownCash = 50000;
  s.money.allowanceCash = 0;
  s.vitals = { food: 90, energy: 90, clean: 90, fun: 90, social: 90 };
  return s;
}
function pen(id, animalId, matureAt, extra = {}) {
  return {
    id, animalId, name: id, group: animalId === 'hen' ? 'chicken' : 'fish',
    startedAt: new Date(Date.parse(matureAt) - 100 * H).toISOString(), matureAt,
    lastCollectedAt: new Date(Date.parse(matureAt) - 72 * H).toISOString(),
    fedAt: '', fedDay: '', feedCount: 0, source: 'home', ...extra,
  };
}
function plot(id, plantedAt, matureAt, extra = {}) {
  return {
    id, seedId: 'bokchoy', name: '小油菜', plantedAt, matureAt,
    wateredAt: plantedAt, wateredDay: '', waterCount: 0, baseYield: 3, solarBonus: false,
    source: 'home', ...extra,
  };
}

/* --------------------------- 无头 DOM 迷你实现 --------------------------- */
function makeDom() {
  class Node {
    constructor(tag = 'div') {
      this.tagName = String(tag).toUpperCase(); this.children = []; this.parentNode = null;
      this.attrs = {}; this.style = {}; this.className = ''; this.id = '';
      this.hidden = false; this.disabled = false; this.open = false; this.checked = false;
      this.value = ''; this.type = ''; this.title = ''; this._text = ''; this.listeners = {};
      this.ownerDocument = null;
    }
    setAttribute(k, v) { this.attrs[k] = String(v); if (k === 'id') this.id = String(v); }
    getAttribute(k) { return this.attrs[k] ?? null; }
    append(...nodes) {
      for (const n of nodes) {
        if (n == null) continue;
        if (typeof n === 'string' || typeof n === 'number') {
          const t = new Node('#text'); t._text = String(n); this.children.push(t);
        } else { n.parentNode = this; this.children.push(n); }
      }
    }
    prepend(...nodes) { for (const n of [...nodes].reverse()) { if (n == null) continue; if (typeof n === 'string') { const t = new Node('#text'); t._text = n; this.children.unshift(t); } else { n.parentNode = this; this.children.unshift(n); } } }
    addEventListener(ev, fn) { (this.listeners[ev] ??= []).push(fn); }
    click() { for (const fn of this.listeners.click || []) fn({ target: this }); }
    set innerHTML(v) { this.children = []; this._text = String(v); }
    get innerHTML() { return this.textContent; }
    set textContent(v) { this.children = []; this._text = String(v ?? ''); }
    get textContent() { return this._text + this.children.map((c) => c.textContent).join(''); }
  }
  const doc = {
    head: new Node('head'), body: new Node('body'),
    createElement(t) { const n = new Node(t); n.ownerDocument = doc; return n; },
    createTextNode(t) { const n = new Node('#text'); n._text = String(t ?? ''); return n; },
    getElementById(id) { return findOne(doc.head, (x) => x.id === id) || findOne(doc.body, (x) => x.id === id); },
    execCommand() { return true; },
  };
  doc.head.ownerDocument = doc; doc.body.ownerDocument = doc;
  return { doc };
}
function findAll(node, pred, out = []) {
  if (!node) return out;
  if (pred(node)) out.push(node);
  for (const ch of node.children || []) findAll(ch, pred, out);
  return out;
}
function findOne(node, pred) { return findAll(node, pred)[0] ?? null; }
async function withDom(fn) {
  const prevDoc = globalThis.document; const prevWin = globalThis.window;
  const { doc } = makeDom(); globalThis.document = doc; globalThis.window = { document: doc };
  try { return await fn(doc); } finally {
    if (prevDoc === undefined) delete globalThis.document; else globalThis.document = prevDoc;
    if (prevWin === undefined) delete globalThis.window; else globalThis.window = prevWin;
  }
}

test('A1 无头 DOM：离家态原生 details 默认折叠 + 未生效徽章与住所摘要；居家态不变且按钮数一致', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'life-phase-a-a1-'));
  try {
    const world = new LifeWorld({
      cfg: { ...LIFE_DEFAULTS(), enabled: true, weatherMode: 'builtin', homeCity: '北京' },
      dataDir: dir, botName: '大肥鱼', now: () => NOW,
    });
    await world.start({ log: { trace() {}, debug() {}, info() {}, warn() {}, error() {} }, pushEvent: async (e) => e, store: {}, drainPendingEvents: async () => [] });
    world.town = { ...world.town, name: '北京' };
    world.state.homeDecor = { ownedIds: ['bd_bed_single'], placed: { 'bedroom.furniture': 'bd_bed_single' } };
    world.state.updatedAt = new Date(NOW.getTime() - H).toISOString();
    const writeJourney = (obj) => writeFileSync(join(dir, 'journey-public.json'), JSON.stringify({ updatedAt: NOW.toISOString(), clock: { worldNow: NOW.toISOString(), speed: 1 }, ...obj }), 'utf8');
    writeJourney({ phase: 'staying', city: { id: 'shenzhen', name: '深圳' }, home: { id: 'beijing', name: '北京' } });
    const snapAway = await world.panelInvoke('home', 'snapshot');
    await withDom(async (doc) => {
      const panelMod = await import(`../web/panel-3.17.1-cdcaefce3fb7.js?phaseA=${Date.now()}`);
      const panels = panelMod.default.panels;
      const awayRoot = doc.createElement('div'); doc.body.append(awayRoot);
      await panels.home.mount({ root: awayRoot, language: 'zh', invoke: async () => snapAway, timeout: () => 0 });
      const details = findOne(awayRoot, (n) => n.tagName === 'DETAILS');
      assert.ok(details, '离家态应有 details 房间折叠卡');
      assert.equal(details.getAttribute('data-away-rooms'), '1');
      assert.equal(details.getAttribute('open'), null, '默认折叠，不得带 open 属性');
      assert.equal(details.open, false);
      assert.equal(details.children[0]?.tagName, 'SUMMARY');
      // 展开后切换 rTabs 触发 render()，折叠区必须保持展开（P1-2）
      details.open = true;
      for (const fn of details.listeners.toggle || []) fn();
      const tabs = findAll(awayRoot, (n) => typeof n.className === 'string' && n.className.includes('lf-tab'));
      assert.ok(tabs.length > 1, 'rTabs 应可切换多个房间');
      tabs[1].click();
      const again = findOne(awayRoot, (n) => n.tagName === 'DETAILS');
      assert.ok(again, '切房间后仍是 details');
      assert.equal(again.open, true, '切 rTabs 后保持展开');
      assert.match(awayRoot.textContent, /名下住所/);
      assert.match(awayRoot.textContent, /外出暂不生效/);
      assert.ok(findOne(awayRoot, (n) => n.tagName === 'BUTTON'), 'rTabs 等既有按钮仍在 DOM');
      const awayButtons = findAll(awayRoot, (n) => n.tagName === 'BUTTON');

      writeJourney({ phase: 'home', city: { id: 'beijing', name: '北京' }, home: { id: 'beijing', name: '北京' } });
      const snapHome = await world.panelInvoke('home', 'snapshot');
      const homeRoot = doc.createElement('div'); doc.body.append(homeRoot);
      await panels.home.mount({ root: homeRoot, language: 'zh', invoke: async () => snapHome, timeout: () => 0 });
      assert.equal(findOne(homeRoot, (n) => n.attrs?.['data-away-rooms'] === '1'), null, '居家态房间卡不得折叠为 details');
      assert.doesNotMatch(homeRoot.textContent, /外出暂不生效/);
      assert.equal(findAll(homeRoot, (n) => n.tagName === 'BUTTON').length, awayButtons.length, '按钮数一致');
    });
    await world.stop();
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test('A2-1 动物保留：保留鱼塘跳过批量/帮手/显式起塘，喂食与产蛋奶照常，取消后恢复，老档默认 false', () => {
  const now = NOW;
  const mature = new Date(now.getTime() - 24 * H).toISOString();
  const mk = (keep) => {
    const s = baseState(now);
    s.ranch = normRanch({ leased: false, pens: [
      pen('fish-kept', 'grass_carp', mature, keep ? { keep } : {}),
      pen('fish-free', 'grass_carp', mature),
      pen('hen-a', 'hen', mature),
    ] });
    return s;
  };
  const s = mk(true);
  assert.equal(normRanch({ pens: [pen('legacy', 'grass_carp', mature)] }).pens[0].keep, undefined, '老档无 keep 默认 false');
  assert.equal(isAutoHarvestFishPen(s.ranch.pens[0], now), false, '保留鱼塘不参与自动起塘');
  assert.equal(isAutoHarvestFishPen(s.ranch.pens[2], now), false, '鸡舍本就不自动起塘');
  assert.equal(snapshot(s, now).ranch.readyHarvestCount, 1, '快照可起塘数排除保留栏');

  const batch = applyHarvestRanch(s, '', now, {});
  assert.equal(batch.ok, true);
  assert.deepEqual(batch.harvested.map((h) => h.name), ['塘养鲜鱼'], '省略 pen_id 批量起塘跳过保留鱼塘、只收未保留的');
  const explicit = applyHarvestRanch(s, 'fish-kept', now, {});
  assert.equal(explicit.ok, false);
  assert.match(explicit.reason, /已标记保留.*取消保留/);
  assert.equal(applyFeedAnimal(s, 'fish-kept', now, { byUser: true }).ok, true, '保留动物照常喂食');

  // 帮手全托管（mode=full）自动起塘也跳过保留栏
  const helper = mk(true);
  helper.farmHelper.mode = 'full';
  helper.farmHelper.lastRunDay = '';
  const hr = runFarmHelperCatchup(helper, now);
  assert.ok(hr, '帮手应执行');
  assert.ok(helper.ranch.pens.some((p) => p.id === 'fish-kept'), '帮手起塘跳过保留鱼塘');

  // 产蛋奶 collect 不受影响
  const hen = mk(true);
  hen.ranch.pens[2].lastCollectedAt = new Date(now.getTime() - 72 * H).toISOString();
  const before = hen.ranch.pens.find((p) => p.id === 'hen-a');
  assert.ok(ranchPenView(before, now).collectableQty > 0);
  const col = applyCollectRanch(hen, 'hen-a', now, { byUser: true });
  assert.equal(col.ok, true, '保留标记不影响产蛋奶收集');

  // 取消保留后恢复起塘
  const off = applyToggleKeepPen(s, 'fish-kept', undefined, now);
  assert.equal(off.ok, true);
  assert.equal(off.keep, false);
  assert.equal(s.ranch.pens[0].keep, undefined, '取消保留删键保持存档干净');
  assert.equal(isAutoHarvestFishPen(s.ranch.pens[0], now), true);
  assert.equal(applyHarvestRanch(s, 'fish-kept', now, {}).ok, true, '取消保留后可起塘');
});

test('A2-2 田地：老档锚定宽限、48h 枯萎、小雨/托管豁免、成熟不枯、枯苗清理产出 0', () => {
  const now = NOW;
  const planted = new Date(now.getTime() - 72 * H).toISOString();
  const mature = new Date(now.getTime() + 72 * H).toISOString();

  // ① 老档缺 moistureAnchorAt：升级首轮只锚定，不瞬枯；满 48h 才枯
  const legacy = baseState(now);
  legacy.farm.plots = normFarm({ plots: [plot('p1', planted, mature)] }).plots;
  const t1 = new Date(now.getTime() + H);
  advance(legacy, t1, { weatherSky: '晴' });
  assert.equal(legacy.farm.plots[0].withered, undefined, '老档首轮不瞬枯');
  assert.equal(legacy.farm.plots[0].moistureAnchorAt, t1.toISOString(), '首轮锚定 now');
  advance(legacy, new Date(t1.getTime() + 49 * H), { weatherSky: '晴' });
  assert.equal(legacy.farm.plots[0].withered, true, '锚定后满 48h 枯萎');

  // ② 小雨视同浇水且不枯萎（直接复用现网天气判定）
  const rain = baseState(now);
  rain.farm.plots = [plot('p2', planted, mature, { moistureAnchorAt: planted })];
  const r = settleFarmMoisture(rain, new Date(now.getTime() + 60 * H), { isRaining: true, protectedFromNeglect: false });
  assert.equal(r.watered.length, 1);
  assert.equal(rain.farm.plots[0].withered, undefined);
  assert.equal(rain.farm.plots[0].waterCount, 1, '降雨每日记一次水');
  // 集成：advance 传 weatherSky='小雨' 时同样不枯
  const rainAdv = baseState(now);
  rainAdv.farm.plots = [plot('p3', planted, mature, { moistureAnchorAt: planted })];
  advance(rainAdv, new Date(now.getTime() + 60 * H), { weatherSky: '小雨' });
  assert.equal(rainAdv.farm.plots[0].withered, undefined, 'advance 的小雨路径不枯萎');

  // ③ 帮手 / 庄园雇员 / 在途临托豁免（走 advance 的真实结算口径）
  for (const kind of ['helper', 'estate', 'trip']) {
    const s = baseState(now);
    s.farm.plots = [plot('p4', planted, mature, { moistureAnchorAt: planted })];
    if (kind === 'helper') s.farmHelper.mode = 'full';
    const staff = (role) => [{ role, status: 'active', nextPayAt: new Date(now.getTime() + 24 * H).toISOString(), payPerHalfMonth: 100 }];
    if (kind === 'estate') s.dlcEstate = { ...(s.dlcEstate ?? {}), staffContracts: staff('estate_hand') };
    if (kind === 'trip') s.dlcEstate = { ...(s.dlcEstate ?? {}), staffContracts: staff('trip_caretaker') };
    advance(s, new Date(now.getTime() + 60 * H), {
      weatherSky: '晴', inTrip: kind === 'trip', phase: kind === 'trip' ? 'staying' : 'home',
    });
    assert.equal(s.farm.plots[0]?.withered, undefined, `${kind} 豁免不枯萎`);
  }

  // ④ 成熟地块超 48h 不枯萎
  const ripe = baseState(now);
  const ripeAt = new Date(now.getTime() - 72 * H).toISOString();
  ripe.farm.plots = [plot('p5', planted, ripeAt, { moistureAnchorAt: planted })];
  settleFarmMoisture(ripe, now, { isRaining: false, protectedFromNeglect: false });
  assert.equal(ripe.farm.plots[0].withered, undefined);

  // ⑤ 枯萎后 water/fertilize 被拒，harvest 清理移除地块产出 0 份不入篮
  const dead = baseState(now);
  dead.farm.plots = [plot('p6', planted, mature, { moistureAnchorAt: planted, withered: true })];
  assert.equal(applyWater(dead, 'p6', now, { byUser: true }).ok, false);
  assert.equal(applyFertilizePlot(dead, 'p6', 'fert_compost', now, { byUser: true }).ok, false);
  const pantryBefore = dead.pantry.length;
  const cleared = applyHarvest(dead, 'p6', now, { byUser: true });
  assert.equal(cleared.ok, true);
  assert.equal(cleared.totalQty, 0);
  assert.match(cleared.harvested[0].name, /已清理枯萎/);
  assert.equal(dead.farm.plots.length, 0);
  assert.equal(dead.pantry.length, pantryBefore, '枯苗清理不入储物篮');
  assert.equal(dead.coreProficiency?.agriExp ?? 0, 0, '枯苗清理不长农艺熟练度');

  // 混合批次：成熟正常收 + 枯苗清零，并带清晰回执
  const mix = baseState(now);
  mix.farm.plots = [
    plot('ripe', planted, new Date(now.getTime() - H).toISOString(), { moistureAnchorAt: planted }),
    plot('dead', planted, mature, { moistureAnchorAt: planted, withered: true }),
  ];
  const mixed = applyHarvest(mix, '', now, { byUser: true });
  assert.equal(mixed.ok, true);
  assert.ok(mixed.totalQty > 0, '成熟作物照常收获');
  assert.ok(mixed.harvested.some((h) => /已清理枯萎/.test(h.name)), '同时清理枯苗并给出清单一回执');
  assert.equal(mix.farm.plots.length, 0);
});

test('A3 私家车：驾照门槛、换购折价与禁降级、驾驶岗加成范围、8 次保养拦截与修复', () => {
  const now = NOW;
  // ① 无驾照购车失败
  const noCert = baseState(now);
  assert.equal(applyLearn(noCert, 'car_compact', now).ok, false);
  assert.match(applyLearn(noCert, 'car_compact', now).reason, /驾照/);

  // ② 有驾照购车扣 ownCash 不动零花钱；升级自动 15% 回收旧车入 ownCash
  const withCert = baseState(now);
  withCert.job.certs = ['驾照'];
  withCert.money.allowanceCash = 500;
  const buy = applyLearn(withCert, 'car_compact', now);
  assert.equal(buy.ok, true);
  assert.equal(withCert.money.allowanceCash, 500, '购车不动零花钱');
  assert.equal(buy.paid, 8800);
  const up = applyLearn(withCert, 'car_sedan', now);
  assert.equal(up.ok, true);
  assert.equal(up.paid, 18000);
  assert.equal(up.tradeIn?.amount, 1320, '旧车按 15% 折价 ¥1,320');
  assert.equal(withCert.gear.includes('car_compact'), false, '旧车移出装备栏');
  assert.equal(applyLearn(withCert, 'car_compact', new Date(now.getTime() + H)).ok, false, '禁止从 car_sedan 降级回购 car_compact');

  // ③ 驾驶岗加成范围：仅三岗生效，cargo_captain 与电动车配送不沾
  const def = (id) => JOBS.find((j) => j.id === id);
  const mkCarState = () => {
    const s = baseState(now);
    s.job.certs = ['驾照', '商用飞行执照'];
    s.job.days = 40;
    s.gear = ['car_compact', 'folding_bike'];
    return s;
  };
  assert.equal(CAR_BOOST_JOB_IDS.has('driver'), true);
  assert.equal(CAR_BOOST_JOB_IDS.has('cargo_captain'), false);
  for (const id of ['driver', 'designated_driver', 'charter_captain']) {
    const s = mkCarState();
    const w = applyWork(s, id, now, 'home', undefined, '兰州');
    assert.equal(w.ok, true, `${id} 应可接`);
    assert.equal(w.expectedPay, Math.round(def(id).pay * 1.10), `${id} 单价 +10%`);
    const withCarDrain = -s.activity.perMin.energy * w.minutes;
    const control = mkCarState(); control.gear = ['folding_bike'];
    const wc = applyWork(control, id, now, 'home', undefined, '兰州');
    const plainDrain = -control.activity.perMin.energy * wc.minutes;
    assert.ok(Math.abs(withCarDrain / plainDrain - 0.85) < 0.01, `${id} 精力 -15% 生效（${withCarDrain}/${plainDrain}）`);
  }
  const cargo = mkCarState();
  const wCargo = applyWork(cargo, 'cargo_captain', now, 'home', undefined, '兰州');
  assert.equal(wCargo.ok, true);
  assert.equal(wCargo.expectedPay, def('cargo_captain').pay, 'cargo_captain 不吃私家车单价加成');

  // ④ 8 次保养：复用 jobMaintainKey 与既有计数/欠费/修复链路
  assert.equal(jobMaintainKey('driver', undefined, ['car_compact']), 'car_compact');
  assert.equal(jobMaintainKey('charter_captain', undefined, ['car_sedan']), 'car_sedan');
  assert.equal(jobMaintainKey('driver', undefined, []), 'vehicle_car', '无私家车时保持原行为');
  const m = mkCarState();
  m.gear = ['car_compact'];
  m.equipUsage = { car_compact: 7 };
  const wm = applyWork(m, 'driver', now, 'home', undefined, '兰州');
  assert.equal(wm.ok, true);
  advance(m, new Date(now.getTime() + wm.minutes * 60_000), { weatherSky: '晴', gradeRoll: 0.6 });
  assert.equal(m.equipUsage.car_compact, 0, '第 8 次完工清计数');
  assert.ok((m.tellable || []).some((t) => /¥65|65 元|自动扣/.test(t.text)), '第 8 次自动扣保养费 ¥65');

  const low = mkCarState(); low.gear = ['car_compact'];
  low.equipUsage = { car_compact: 7 }; low.money.ownCash = 50; low.money.cash = 50;
  const wLow = applyWork(low, 'driver', now, 'home', undefined, '兰州');
  assert.equal(wLow.ok, true);
  const covered = structuredClone(low);
  const finish = advance(covered, new Date(now.getTime() + wLow.minutes * 60_000), { weatherSky: '晴', gradeRoll: 0 }).completed[0];
  assert.equal(finish.workEarned, 260);
  assert.equal(finish.maintainPaid, 65);
  assert.equal(covered.money.ownCash, 50 - 45 + 260 - 65);
  // 低价在途单，发薪后仍不足 65，保留原有欠费拦截和补缴断言。
  low.activity.workPay = 70;
  advance(low, new Date(now.getTime() + wLow.minutes * 60_000), { weatherSky: '晴', gradeRoll: 0 });
  assert.equal(low.money.ownCash, 61);
  assert.ok(low.equipPendingMaintain.includes('car_compact'), '自有资金不足记入待保养');
  const nextDay = new Date(now.getTime() + 24 * H);
  const blocked = applyWork(low, 'driver', nextDay, 'home', undefined, '兰州');
  assert.equal(blocked.ok, false, '待保养拦截接活');
  assert.match(blocked.reason, /car_compact|经济代步小车|保养/);
  low.money.ownCash = 200; low.money.cash = 200;
  const fixed = applyMaintainEquip(low, 'car_compact', nextDay);
  assert.equal(fixed.ok, true);
  assert.equal(fixed.paid, 65);
  assert.equal(low.equipPendingMaintain.includes('car_compact'), false);
  assert.equal(applyWork(low, 'driver', new Date(nextDay.getTime() + 24 * H), 'home', undefined, '兰州').ok, true, '修好后恢复接活');
});

test('P0 回归：枯苗从视图/帮手/待办/提醒来源全面隔离，既不被收割也不被浇水', () => {
  const now = NOW;
  const planted = new Date(now.getTime() - 72 * H).toISOString();
  const mature = new Date(now.getTime() + 72 * H).toISOString();
  const dead = plot('pw', planted, mature, { moistureAnchorAt: planted, withered: true });
  const view = farmPlotView(dead, now);
  assert.equal(view.ready, false, '枯苗视图不得标记为可收');
  assert.equal(view.expectedYield, 0, '枯苗预估产量为 0');

  const full = baseState(now);
  full.farm.plots = [{ ...dead }];
  full.farmHelper.mode = 'full';
  full.farmHelper.lastRunDay = '';
  const pantryBefore = full.pantry.length;
  assert.ok(runFarmHelperCatchup(full, now));
  assert.equal(full.farm.plots.length, 1, '全托管不得收走枯苗');
  assert.equal(full.pantry.length, pantryBefore, '全托管不得把枯苗入储物篮');
  assert.equal(full.farm.plots[0].waterCount, 0);

  const care = baseState(now);
  care.farm.plots = [{ ...dead }];
  care.farmHelper.mode = 'care';
  care.farmHelper.lastRunDay = '';
  runFarmHelperCatchup(care, now);
  assert.equal(care.farm.plots[0].waterCount, 0, '照料帮手不得给枯苗浇水');
  assert.equal(countPendingFarmWork(care, 'care', now).total, 0, '待办不含枯苗，提醒不会循环');
  assert.equal(countPendingFarmWork(care, 'full', now).total, 0, '全托管待办不含枯苗');
});

test('P1 回归：职业总览按私家车保养欠费拦截驾驶岗，clean 清理回执不写 ×0/储物篮', async () => {
  const now = NOW;
  const ovState = baseState(now);
  ovState.job.certs = ['驾照'];
  ovState.gear = ['car_compact'];
  ovState.equipPendingMaintain = ['car_compact'];
  const ov = buildCareerOverview(ovState, now);
  const driver = ov.jobs.find((j) => j.id === 'driver');
  assert.ok(driver, '职业总览含网约车司机');
  assert.ok(driver.missing.some((m) => /经济代步小车.*待保养/.test(m)), '总览按私家车欠费标记不可接');
  assert.ok(!driver.missing.some((m) => /运营车辆|折叠自行车/.test(m)), '总览不再误用旧载具口径');

  const planted = new Date(now.getTime() - 72 * H).toISOString();
  const mature = new Date(now.getTime() + 72 * H).toISOString();
  const pure = baseState(now);
  pure.farm.plots = [plot('pw', planted, mature, { moistureAnchorAt: planted, withered: true })];
  const cleared = applyHarvest(pure, 'pw', now, { byUser: true });
  assert.equal(cleared.totalQty, 0);
  assert.ok(!(pure.tellable || []).some((t) => /×0/.test(t.text)), '清理记忆不写 ×0');
  assert.ok(!(pure.moodlets || []).some((m) => m.source === 'farm-harvest'), '纯清理不写收成心情');

  const mixed = baseState(now);
  mixed.farm.plots = [
    plot('ripe', planted, new Date(now.getTime() - H).toISOString(), { moistureAnchorAt: planted }),
    plot('dead', planted, mature, { moistureAnchorAt: planted, withered: true }),
  ];
  const both = applyHarvest(mixed, '', now, { byUser: true });
  assert.ok(both.totalQty > 0);
  const mood = mixed.moodlets.find((m) => m.source === 'farm-harvest');
  assert.ok(mood);
  assert.doesNotMatch(mood.text, /×0/, '混合批次心情文案不写 ×0');

  const dir = mkdtempSync(join(tmpdir(), 'life-phase-a-clear-'));
  try {
    const world = new LifeWorld({
      cfg: { ...LIFE_DEFAULTS(), enabled: true, weatherMode: 'builtin' },
      dataDir: dir, botName: '大肥鱼', now: () => now,
    });
    await world.start({ log: { trace() {}, debug() {}, info() {}, warn() {}, error() {} }, pushEvent: async (e) => e, store: {}, drainPendingEvents: async () => [] });
    world.state.farm.plots = [plot('pw', planted, mature, { moistureAnchorAt: planted, withered: true })];
    const res = await world.panelInvoke('career', 'harvest', { plotId: 'pw' });
    assert.match(res.message, /已清理枯萎的「小油菜」，空出地块可重新播种/);
    assert.doesNotMatch(res.message, /储物篮|收成/);
    await world.stop();
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test('P1 回归：脏 moistureAnchorAt 按老档宽限，不绕过 48h 直接瞬枯', () => {
  const now = NOW;
  const planted = new Date(now.getTime() - 72 * H).toISOString();
  const mature = new Date(now.getTime() + 72 * H).toISOString();
  const s = baseState(now);
  s.farm.plots = normFarm({ plots: [plot('dirty', planted, mature, { moistureAnchorAt: 'not-a-date' })] }).plots;
  assert.equal(s.farm.plots[0].moistureAnchorAt, undefined, '非法日期锚点被丢弃');
  settleFarmMoisture(s, now, { isRaining: false, protectedFromNeglect: false });
  assert.equal(s.farm.plots[0].withered, undefined, '老档首轮宽限，不瞬枯');
});
