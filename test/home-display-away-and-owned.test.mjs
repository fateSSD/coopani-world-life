import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { LIFE_DEFAULTS } from '../src/config.ts';
import { LifeWorld } from '../src/world.ts';
import { buildUiSnapshotV2 } from '../src/ui-v2.ts';
import { computeHomePassiveBonuses } from '../src/home-decor.ts';

const AWAY_IDS = [
  'lr_cabinet_honor', 'lr_lamp_floor', 'lr_photo_wall',
  'kt_rack_spice', 'kt_fridge_double', 'kt_herbs_window',
  'bt_tub_ceramic', 'bt_washer_drum', 'bt_mirror_led',
  'bd_bed_single', 'bd_ac_sleep', 'bd_dreamcatcher',
  'bl_corner_pet', 'bl_tea_bar', 'bl_telescope',
];

const AWAY_PLACED = {
  'living_room.furniture': 'lr_cabinet_honor',
  'living_room.appliance': 'lr_lamp_floor',
  'living_room.decor': 'lr_photo_wall',
  'kitchen.furniture': 'kt_rack_spice',
  'kitchen.appliance': 'kt_fridge_double',
  'kitchen.decor': 'kt_herbs_window',
  'bathroom.furniture': 'bt_tub_ceramic',
  'bathroom.appliance': 'bt_washer_drum',
  'bathroom.decor': 'bt_mirror_led',
  'bedroom.furniture': 'bd_bed_single',
  'bedroom.appliance': 'bd_ac_sleep',
  'bedroom.decor': 'bd_dreamcatcher',
  'balcony.furniture': 'bl_corner_pet',
  'balcony.appliance': 'bl_tea_bar',
  'balcony.decor': 'bl_telescope',
};

/** 15 件合计舒适度 233（>=180 雅致居所，四条被动均 >0），含展柜、照片墙、单人床。 */
function homeDecorFixture({ placeCabinet = true, placeBed = true } = {}) {
  const placed = { ...AWAY_PLACED };
  if (!placeCabinet) delete placed['living_room.furniture'];
  if (!placeBed) delete placed['bedroom.furniture'];
  return {
    ownedIds: [...AWAY_IDS],
    placed,
    honorCabinet: [
      { id: 'h-trophy', kind: 'trophy', title: '城市手作奖杯', note: '总心情基线 +1' },
      { id: 'h-souvenir', kind: 'souvenir', title: '深圳的旅途纪念章', note: '总心情基线 +1' },
    ],
    photoWallIds: [],
    legacyKitchenSlots: [],
  };
}

function makeHost() {
  let cursor = 0;
  return {
    pushed: [],
    log: { trace() {}, debug() {}, info() {}, warn() {}, error() {} },
    pushEvent: async (e) => { cursor += 1; return { cursor, e }; },
    store: {},
    drainPendingEvents: async () => [],
    broadcastState() {},
  };
}

function makeWorld(dir, now) {
  const world = new LifeWorld({
    cfg: { ...LIFE_DEFAULTS(), enabled: true, weatherMode: 'builtin', homeCity: '北京' },
    dataDir: dir,
    botName: '大肥鱼',
    now: () => now,
  });
  const host = makeHost();
  world.host = host;
  world.log = host.log;
  world.town = { ...world.town, name: '北京' };
  return world;
}

function writeJourney(dir, obj, now) {
  writeFileSync(join(dir, 'journey-public.json'), JSON.stringify({
    updatedAt: now.toISOString(),
    clock: { worldNow: now.toISOString(), speed: 1 },
    ...obj,
  }), 'utf8');
}

function setupWorld(dir, now) {
  const world = makeWorld(dir, now);
  const st = world.state;
  st.homeDecor = homeDecorFixture();
  st.specialties = [];
  st.updatedAt = new Date(now.getTime() - 3_600_000).toISOString();
  st.vitals = { food: 80, energy: 80, clean: 80, fun: 80, social: 80 };
  return world;
}

/* --------------------------- 无头 DOM 迷你实现 --------------------------- */
function makeDom() {
  class Node {
    constructor(tag = 'div') {
      this.tagName = String(tag).toUpperCase();
      this.children = [];
      this.parentNode = null;
      this.attrs = {};
      this.style = {};
      this.className = '';
      this.id = '';
      this.hidden = false;
      this.disabled = false;
      this.open = false;
      this.checked = false;
      this.value = '';
      this.type = '';
      this.title = '';
      this._text = '';
      this.listeners = {};
      this.ownerDocument = null;
    }
    setAttribute(k, v) { this.attrs[k] = String(v); if (k === 'id') this.id = String(v); }
    getAttribute(k) { return this.attrs[k] ?? null; }
    append(...nodes) {
      for (const n of nodes) {
        if (n === null || n === undefined) continue;
        if (typeof n === 'string' || typeof n === 'number') {
          const t = new Node('#text'); t._text = String(n); this.children.push(t);
        } else {
          n.parentNode = this; this.children.push(n);
        }
      }
    }
    prepend(...nodes) {
      for (const n of [...nodes].reverse()) {
        if (!n) continue;
        if (typeof n === 'string' || typeof n === 'number') {
          const t = new Node('#text'); t._text = String(n); this.children.unshift(t);
        } else { n.parentNode = this; this.children.unshift(n); }
      }
    }
    addEventListener(ev, fn) { (this.listeners[ev] ??= []).push(fn); }
    click() { for (const fn of this.listeners.click || []) fn({ target: this }); }
    set innerHTML(v) { this.children = []; this._text = ''; if (v) this._text = String(v); }
    get innerHTML() { return this.textContent; }
    set textContent(v) { this.children = []; this._text = String(v ?? ''); }
    get textContent() { return this._text + this.children.map((c) => c.textContent).join(''); }
  }
  const doc = {
    head: new Node('head'),
    body: new Node('body'),
    createElement(t) { const n = new Node(t); n.ownerDocument = doc; return n; },
    createTextNode(txt) { const n = new Node('#text'); n._text = String(txt ?? ''); return n; },
    getElementById(id) { return findOne(doc.head, (x) => x.id === id) || findOne(doc.body, (x) => x.id === id); },
    execCommand() { return true; },
  };
  doc.head.ownerDocument = doc;
  doc.body.ownerDocument = doc;
  return { doc, Node };
}
function findOne(node, pred) {
  if (!node) return null;
  if (pred(node)) return node;
  for (const ch of node.children || []) {
    const hit = findOne(ch, pred);
    if (hit) return hit;
  }
  return null;
}
function findAll(node, pred, out = []) {
  if (!node) return out;
  if (pred(node)) out.push(node);
  for (const ch of node.children || []) findAll(ch, pred, out);
  return out;
}
async function withPanelDom(fn) {
  const prevDoc = globalThis.document;
  const prevWin = globalThis.window;
  const { doc } = makeDom();
  globalThis.document = doc;
  globalThis.window = { document: doc };
  try {
    return await fn(doc);
  } finally {
    if (prevDoc === undefined) delete globalThis.document; else globalThis.document = prevDoc;
    if (prevWin === undefined) delete globalThis.window; else globalThis.window = prevWin;
  }
}

test('离家旅居：居家值与当前生效值拆分、展柜/照片墙/床拥有态直接判定、回主城恢复', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'life-home-away-'));
  const now = new Date('2026-12-17T10:00:00+08:00');
  try {
    const world = setupWorld(dir, now);
    const expectedHome = computeHomePassiveBonuses(homeDecorFixture(), undefined, { atHome: true });
    assert.equal(expectedHome.comfortScore, 233);
    assert.equal(expectedHome.comfortTitle, '雅致居所');
    assert.ok(expectedHome.decayRelief > 0 && expectedHome.loadRelief > 0
      && expectedHome.knowledgeEfficiency > 0 && expectedHome.craftQualityBonus > 0);

    // 主城北京、旅居 staying 在深圳
    writeJourney(dir, { phase: 'staying', city: { id: 'shenzhen', name: '深圳' }, home: { id: 'beijing', name: '北京' } }, now);
    const snapAway = await world.panelInvoke('home', 'snapshot');
    const u2Away = snapAway.uiV2;
    const hr = u2Away.homeRooms;
    assert.equal(hr.homeEffectActive, false);
    assert.equal(hr.homeComfortScore, 233, '居家舒适度应为真实摆放合计 233');
    assert.equal(hr.homeComfortTitle, '雅致居所');
    assert.equal(hr.effectiveComfortScore, 0, '离家当前生效舒适度应为 0');
    assert.equal(hr.comfortScore, 0, '既有 comfortScore 保持当前生效值语义（离家 0）');
    assert.equal(hr.effectiveComfortTitle, '朴素小家');
    assert.equal(hr.comfortTitle, '朴素小家');
    assert.match(u2Away.header.currentPlaceLabel, /外地旅居 · 深圳/);

    for (const k of ['decayRelief', 'loadRelief', 'knowledgeEfficiency', 'craftQualityBonus']) {
      assert.ok(hr.mergedCaps[k].home > 0, `${k}.home 应为居家正值`);
      assert.equal(hr.mergedCaps[k].home, expectedHome[k], `${k}.home 与居家计算一致`);
      assert.equal(hr.mergedCaps[k].current, 0, `${k}.current 离家应为 0`);
      assert.ok(hr.mergedCaps[k].max > 0);
    }

    // 拥有态：直接按已购+已摆放判定，不经过居家被动归零结果
    assert.equal(u2Away.honorCabinet.owned, true, '离家但已摆展柜仍应算已拥有');
    assert.equal(u2Away.honorCabinet.baselineBonus, expectedHome.cabinetMoodBonus);
    assert.equal(u2Away.honorCabinet.baselineBonus, 2, '两条展品居家加成 +2');
    assert.equal(u2Away.honorCabinet.slots.length, 6, '已拥有展柜应正常渲染 6 格');
    assert.equal(u2Away.honorCabinet.slots[0].empty, false);
    assert.equal(u2Away.honorCabinet.slots[0].title, '城市手作奖杯');
    assert.equal(u2Away.photoWall.owned, true, '已购照片墙离家仍算已拥有');
    assert.equal(hr.sleepLinkUnlocked, true, '单人床已摆放，离家仍显示已解锁');
    const livingRoom = hr.rooms.find((r) => r.id === 'living_room');
    const bedroom = hr.rooms.find((r) => r.id === 'bedroom');
    assert.equal(livingRoom.slots.find((s) => s.slot === 'furniture').itemId, 'lr_cabinet_honor');
    assert.equal(livingRoom.slots.find((s) => s.slot === 'decor').itemId, 'lr_photo_wall');
    assert.equal(bedroom.slots.find((s) => s.slot === 'furniture').itemId, 'bd_bed_single');
    assert.equal(hr.ownedIds.length, 15);
    assert.equal(hr.ownedCount, 15);

    // 对照：买了展柜但真实未摆放 → owned=false / baselineBonus=0
    const controlDecor = homeDecorFixture({ placeCabinet: false });
    const control = buildUiSnapshotV2({
      now,
      dataDir: dir,
      townName: '北京',
      streetName: '鼓楼东大街',
      homeTierLabel: '新小区',
      inTrip: true,
      journeyPhase: 'staying',
      journeyCity: '深圳',
      isSleeping: false,
      activeItemBuffs: [],
      effectivePassives: { decayRelief: 0, loadRelief: 0, knowledgeEfficiency: 0, craftQualityBonus: 0 },
      ownCash: 1000,
      allowanceCash: 0,
      totalCash: 1000,
      noticeBoard: [],
      homeDecor: controlDecor,
      strictHome: false,
    });
    assert.equal(control.honorCabinet.owned, false, '已购未摆展柜仍不算已拥有');
    assert.equal(control.honorCabinet.baselineBonus, 0, '已购未摆不得虚标 +1/+2');
    assert.equal(control.honorCabinet.slots.length, 0);
    assert.equal(control.homeRooms.homeEffectActive, false);
    assert.equal(control.homeRooms.homeComfortScore, 208, '去掉展柜 25 舒适度后为 208');
    assert.equal(control.homeRooms.homeComfortTitle, '雅致居所');
    assert.equal(control.photoWall.owned, true);

    // 切回主城居家：生效值恢复为居家值
    writeJourney(dir, { phase: 'home', city: { id: 'beijing', name: '北京' }, home: { id: 'beijing', name: '北京' } }, now);
    const snapHome = await world.panelInvoke('home', 'snapshot');
    const hrH = snapHome.uiV2.homeRooms;
    assert.equal(hrH.homeEffectActive, true);
    assert.equal(hrH.homeComfortScore, 233);
    assert.equal(hrH.homeComfortTitle, '雅致居所');
    assert.equal(hrH.effectiveComfortScore, 233);
    assert.equal(hrH.effectiveComfortTitle, '雅致居所');
    assert.equal(hrH.comfortScore, 233);
    assert.equal(hrH.comfortTitle, '雅致居所');
    for (const k of ['decayRelief', 'loadRelief', 'knowledgeEfficiency', 'craftQualityBonus']) {
      assert.equal(hrH.mergedCaps[k].current, hrH.mergedCaps[k].home, `${k} 居家时生效值与居家值一致`);
      assert.ok(hrH.mergedCaps[k].current > 0);
    }
    assert.equal(snapHome.uiV2.honorCabinet.owned, true);
    assert.equal(snapHome.uiV2.honorCabinet.baselineBonus, 2);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('无头 DOM：家园总览离家提示居家值与展柜拥有态，展开合并上限同显居家/生效，在家恢复且主导航只读不变', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'life-home-away-dom-'));
  const now = new Date('2026-12-17T10:00:00+08:00');
  try {
    const world = setupWorld(dir, now);
    const uiBefore = world.webUi();
    assert.deepEqual(uiBefore.panels.map((p) => p.id), ['now', 'home', 'career', 'growth', 'mail', 'extensions', 'schedule']);

    writeJourney(dir, { phase: 'staying', city: { id: 'shenzhen', name: '深圳' }, home: { id: 'beijing', name: '北京' } }, now);
    const snapAway = await world.panelInvoke('home', 'snapshot');
    await withPanelDom(async (doc) => {
      const panelMod = await import(`../web/panel-3.11.0.js?homeAway=${Date.now()}`);
      const panels = panelMod.default.panels;
      assert.ok(panels.wants && panels.relation && panels.market && panels.diary && panels.library, '5 条旧别名保持');

      const root = doc.createElement('div');
      doc.body.append(root);
      await panels.home.mount({ root, language: 'zh', invoke: async () => snapAway, timeout: () => 0 });
      const awayText = root.textContent;
      assert.match(awayText, /🏡 家园总览：雅致居所（居家舒适度 233）/);
      assert.doesNotMatch(awayText, /家园总览：朴素小家/);
      assert.match(awayText, /当前不在主城居家/);
      assert.match(awayText, /外地旅居 · 深圳/);
      assert.match(awayText, /居家被动暂不生效/);
      assert.match(awayText, /当前生效舒适度 0/);
      assert.match(awayText, /回主城居家后自动恢复/);
      assert.doesNotMatch(awayText, /未摆放展示柜/);
      assert.doesNotMatch(awayText, /未购置/);
      assert.doesNotMatch(awayText, /请到家具市场购置并摆放后生效/);
      assert.match(awayText, /回家后再整理展柜/);
      assert.match(awayText, /离家期间展柜加成暂不生效，回主城居家自动恢复，居家 \+2\/\+8/);
      assert.match(awayText, /城市手作奖杯/);
      assert.match(awayText, /二档·进阶精品/);
      assert.match(awayText, /一档·纪念入门/);
      assert.match(awayText, /桌宠睡眠联动已解锁/);

      const capsBtn = findOne(root, (n) => n.tagName === 'BUTTON' && /展开合并上限/.test(n.textContent));
      assert.ok(capsBtn, '应有展开合并上限按钮');
      capsBtn.click();
      const capsAway = root.textContent;
      assert.match(capsAway, /衰减 居家-10% \/ 当前生效0% \/ 上限30%/);
      assert.match(capsAway, /负荷 居家-25% \/ 当前生效0% \/ 上限30%/);
      assert.match(capsAway, /学识 居家\+15% \/ 当前生效0% \/ 上限25%/);
      assert.match(capsAway, /品质 居家\+5% \/ 当前生效0% \/ 上限22%/);
      const awayButtons = findAll(root, (n) => n.tagName === 'BUTTON');
      assert.doesNotMatch(capsAway, /一键吃饭|替她上班|替她考证|立即去做菜|立即买卖股票|手动喂宠/);
      assert.ok(awayButtons.every((b) => !/一键|替她|立即|自动恢复/.test(b.textContent)), '不新增遥控按钮');

      // 回主城居家：无离家提示，居家值与生效值一致
      writeJourney(dir, { phase: 'home', city: { id: 'beijing', name: '北京' }, home: { id: 'beijing', name: '北京' } }, now);
      const snapHome = await world.panelInvoke('home', 'snapshot');
      const rootHome = doc.createElement('div');
      doc.body.append(rootHome);
      await panels.home.mount({ root: rootHome, language: 'zh', invoke: async () => snapHome, timeout: () => 0 });
      const homeText = rootHome.textContent;
      assert.match(homeText, /🏡 家园总览：雅致居所（居家舒适度 233）/);
      assert.doesNotMatch(homeText, /当前不在主城居家/);
      assert.doesNotMatch(homeText, /居家被动暂不生效/);
      assert.doesNotMatch(homeText, /未摆放展示柜/);
      const capsBtnHome = findOne(rootHome, (n) => n.tagName === 'BUTTON' && /展开合并上限/.test(n.textContent));
      assert.ok(capsBtnHome);
      capsBtnHome.click();
      const capsHome = rootHome.textContent;
      assert.match(capsHome, /衰减 居家-10% \/ 当前生效-10% \/ 上限30%/);
      assert.match(capsHome, /负荷 居家-25% \/ 当前生效-25% \/ 上限30%/);
      assert.match(capsHome, /学识 居家\+15% \/ 当前生效\+15% \/ 上限25%/);
      assert.match(capsHome, /品质 居家\+5% \/ 当前生效\+5% \/ 上限22%/);
      const homeButtons = findAll(rootHome, (n) => n.tagName === 'BUTTON');
      assert.equal(homeButtons.length, awayButtons.length, '离家与居家面板按钮数量一致（未新增遥控按钮）');
      assert.doesNotMatch(capsHome, /一键吃饭|替她上班|替她考证|立即去做菜|立即买卖股票|手动喂宠/);
    });
    const uiAfter = world.webUi();
    assert.deepEqual(uiAfter.panels.map((p) => p.id), ['now', 'home', 'career', 'growth', 'mail', 'extensions', 'schedule']);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
