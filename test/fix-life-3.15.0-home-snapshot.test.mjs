/**
 * Life v3.15.0 热修回归：
 *   1. 家园快照与家园操作回包统一构造器（含 farmRanchPayload / photos / photoWallIds / photoDir）；
 *   2. 高经验旧档在荣誉柜入柜/撤下、切页、收获后熟练度不回落；
 *   3. 前端缺字段不静默显示 Lv.1/3%，主动重拉快照；乱序旧响应不覆盖新状态。
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { LIFE_DEFAULTS } from '../src/config.ts';
import { LifeWorld } from '../src/world.ts';
import { recordCompletedCourseArchive } from '../src/knowledge.ts';
import { applyHarvest, applyCollectRanch, applyPlant, applyBuyAnimal } from '../src/state.ts';
import { freshHomeDecor } from '../src/home-decor.ts';
import { CITY_SPECIALTIES } from '../src/town-life.ts';

const T0 = new Date('2026-12-26T10:00:00+08:00');
const TINY_PNG_B64 = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=';

async function mkWorld(extraCfg = {}) {
  const dir = mkdtempSync(join(tmpdir(), 'life-home-snap-'));
  const host = {
    pushed: [],
    deferred: [],
    log: { trace() {}, debug() {}, info() {}, warn() {}, error() {} },
    store: {},
    drainPendingEvents: async () => [],
    pushEvent: async (e) => e,
    pushDeferred() {},
  };
  const world = new LifeWorld({
    cfg: { ...LIFE_DEFAULTS(), enabled: true, weatherMode: 'builtin', ...extraCfg },
    dataDir: dir,
    botName: '大肥鱼',
    now: () => T0,
    persist() {},
  });
  await world.start(host);
  return { world, dir };
}

function setupHighProficiency(world) {
  const s = world.state;
  s.money.cash = 20000;
  s.money.ownCash = 20000;
  s.home.tier = 'villa';
  s.homeDecor = freshHomeDecor();
  s.homeDecor.ownedIds.push('lr_cabinet_honor');
  s.homeDecor.placed['living_room.furniture'] = 'lr_cabinet_honor';
  for (const id of ['course_cooking_basic', 'course_cooking_adv', 'course_agri_basic']) {
    recordCompletedCourseArchive(s.knowledgeSystem, id, +T0);
  }
  s.coreProficiency = { agriExp: 180, ranchExp: 120, agriHours: 12, ranchHours: 8 };
  return s;
}

function workRow(id, extra = {}) {
  return {
    id, jobId: 'wb_art_concept_artbook', jobName: '丹青画案', domain: 'arts',
    name: '精装个人世界观概念设定画集', quality: 'exquisite', qualityLabel: '臻品',
    value: 232, count: 1, createdAt: T0.toISOString(), ...extra,
  };
}

function souvenirRow(id, sp) {
  return {
    id, catalogId: sp.id, name: sp.name, city: sp.city, category: 'souvenir',
    charges: 1, stallCategory: sp.stallCategory,
  };
}

/* --------------------------- 无头 DOM 迷你实现 --------------------------- */
function makeDom() {
  const listeners = new WeakMap();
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
      this.ownerDocument = null;
    }
    setAttribute(k, v) { this.attrs[k] = String(v); if (k === 'id') this.id = String(v); }
    getAttribute(k) { return this.attrs[k] ?? null; }
    removeAttribute(k) { delete this.attrs[k]; }
    append(...nodes) {
      for (const n of nodes) {
        if (n === null || n === undefined) continue;
        if (typeof n === 'string' || typeof n === 'number') {
          const t = new Node('#text'); t._text = String(n); this.children.push(t);
        } else { n.parentNode = this; this.children.push(n); }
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
    remove() {
      if (this.parentNode && Array.isArray(this.parentNode.children)) {
        this.parentNode.children = this.parentNode.children.filter((c) => c !== this);
      }
    }
    addEventListener(ev, fn) { const l = listeners.get(this) ?? {}; (l[ev] ??= []).push(fn); listeners.set(this, l); }
    removeEventListener() {}
    querySelector() { return null; }
    querySelectorAll() { return []; }
    focus() {}
    click() { for (const f of (listeners.get(this)?.click ?? [])) f({ target: this, preventDefault() {}, stopPropagation() {} }); }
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
    getElementById() { return null; },
    execCommand() { return true; },
    addEventListener() {},
    removeEventListener() {},
  };
  doc.head.ownerDocument = doc;
  doc.body.ownerDocument = doc;
  return { doc };
}
function findAll(node, pred, out = []) {
  if (!node) return out;
  if (pred(node)) out.push(node);
  for (const ch of node.children || []) findAll(ch, pred, out);
  return out;
}
const findButton = (root, text) => findAll(root, (n) => n.tagName === 'BUTTON' && (typeof text === 'string' ? n.textContent === text : text.test(n.textContent)));
const flush = (ms = 15) => new Promise((r) => setTimeout(r, ms));

async function loadPanel(tag) {
  const { doc } = makeDom();
  globalThis.document = doc;
  globalThis.window = { document: doc, localStorage: { getItem: () => null, setItem() {}, removeItem() {} } };
  const mod = await import(`../web/panel-3.17.1-cdcaefce3fb7.js?home315=${tag}=${Date.now()}`);
  return { doc, panels: mod.default.panels };
}

test('FIX3150-1 家园操作回包统一携带 home snapshot 全部字段且农牧熟练度不丢', async () => {
  const { world, dir } = await mkWorld({
    dlcCompanionEnabled: true,
    imageEnabled: true,
    imageProtocol: 'openai',
    imagePreset: 'doubao',
    imageApi: 'https://api.example.test/v1',
    imageKey: 'sk-test',
    imageModel: 'test-model',
    imageUseRefs: true,
  });
  const origFetch = globalThis.fetch;
  try {
    globalThis.fetch = async () => new Response(JSON.stringify({ data: [{ b64_json: TINY_PNG_B64 }] }), {
      status: 200, headers: { 'Content-Type': 'application/json' },
    });
    const s = setupHighProficiency(world);

    const assertComplete = async (label, res) => {
      const snap = await world.panelInvoke('home', 'snapshot', []);
      for (const k of Object.keys(snap)) {
        assert.ok(k in res, `${label} 回包缺少 home snapshot 字段：${k}`);
      }
      assert.ok(res.coreProficiency?.agriLevel && res.coreProficiency?.ranchLevel, `${label} 回包缺熟练度等级`);
      assert.deepEqual(res.coreProficiency, snap.coreProficiency, `${label} 熟练度与快照不一致`);
      assert.deepEqual(res.seeds, snap.seeds, `${label} 种子表与快照不一致`);
      assert.deepEqual(res.animals, snap.animals, `${label} 动物表与快照不一致`);
      return res;
    };

    let r = await world.panelInvoke('home', 'honorCabinetPlace', { itemId: 'cert:course_cooking_basic' });
    assert.equal(r.ok, true, r.reason);
    await assertComplete('荣誉柜入柜', r);
    assert.equal(r.coreProficiency.agriLevel.level, 5);
    assert.equal(r.coreProficiency.ranchLevel.level, 4);

    const firstSlot = s.homeDecor.honorCabinet[0].id;
    r = await world.panelInvoke('home', 'honorCabinetRemove', { itemId: firstSlot });
    assert.equal(r.ok, true, r.reason);
    await assertComplete('荣誉柜撤下', r);
    assert.equal(r.coreProficiency.agriLevel.bonusPct, 33);
    assert.equal(r.coreProficiency.ranchLevel.bonusPct, 22);

    r = await world.panelInvoke('home', 'honorCabinetPlace', { itemId: 'cert:course_cooking_basic' });
    assert.equal(r.ok, true, r.reason);
    const slot2 = s.homeDecor.honorCabinet[0].id;
    r = await world.panelInvoke('home', 'honorCabinetReplace', { itemId: 'cert:course_cooking_adv', replaceId: slot2 });
    assert.equal(r.ok, true, r.reason);
    await assertComplete('荣誉柜替换', r);

    s.workOutputs = [workRow('market', { makerName: '阿鱼', orderId: 'ord-1', nonResellable: true })];
    r = await world.panelInvoke('home', 'neighborCollectionPlace', { itemId: 'market' });
    assert.equal(r.ok, true, r.reason);
    await assertComplete('街坊珍藏角入角', r);
    r = await world.panelInvoke('home', 'neighborCollectionRemove', { itemId: s.homeDecor.neighborCollection[0].id });
    assert.equal(r.ok, true, r.reason);
    await assertComplete('街坊珍藏角撤下', r);

    r = await world.panelInvoke('home', 'buyHomeItem', { itemId: 'lr_rug_woven' });
    assert.equal(r.ok, true, r.reason);
    await assertComplete('购置家居', r);
    r = await world.panelInvoke('home', 'placeHomeItem', { itemId: 'lr_rug_woven' });
    assert.equal(r.ok, true, r.reason);
    await assertComplete('摆放家居', r);

    const petTool = world.tools().find((t) => t.name === 'life_pet_manage');
    assert.ok(petTool, '应提供 life_pet_manage');
    const adopt = await petTool.handler({ action: 'adopt', breed: 'pet_orange_cat', name: '小橘' });
    assert.match(adopt.text, /领养/);
    r = await world.panelInvoke('home', 'hirePetSitter', { plan: 'feed' });
    assert.equal(r.ok, true, r.reason);
    await assertComplete('雇用宠托', r);
    r = await world.panelInvoke('home', 'unhirePetSitter', {});
    assert.equal(r.ok, true, r.reason);
    await assertComplete('停雇宠托', r);

    const souvenirs = CITY_SPECIALTIES.filter((x) => x.category === 'souvenir');
    assert.ok(souvenirs.length >= 2);
    s.specialties = [souvenirRow('inst-a', souvenirs[0]), souvenirRow('inst-b', souvenirs[1]), souvenirRow('inst-c', souvenirs[0])];
    s.homeDecor.travelDisplaySlots = [];
    r = await world.panelInvoke('home', 'travelDisplayPlace', { instanceId: 'inst-a' });
    assert.equal(r.ok, true, r.reason);
    await assertComplete('旅行陈列上架', r);
    r = await world.panelInvoke('home', 'travelDisplayReplace', { oldInstanceId: 'inst-a', newInstanceId: 'inst-b' });
    assert.equal(r.ok, true, r.reason);
    await assertComplete('旅行陈列替换', r);
    r = await world.panelInvoke('home', 'travelDisplayRemove', { instanceId: 'inst-b' });
    assert.equal(r.ok, true, r.reason);
    await assertComplete('旅行陈列撤下', r);

    r = await world.panelInvoke('home', 'giftPhotoTake', { instanceId: 'inst-c' });
    assert.equal(r.ok, true, r.reason);
    assert.ok(r.photo && Array.isArray(r.photos) && r.photos.length >= 1, '合照回包应带照片与相册');
    await assertComplete('赠礼合照', r);

    r = await world.panelInvoke('home', 'move', { tier: 'old' });
    assert.equal(r.ok, true, r.reason);
    await assertComplete('搬家', r);

    r = await world.panelInvoke('home', 'honorCabinetPlace', {});
    assert.equal(r.ok, false);
    await assertComplete('失败回包', r);

    // 农牧收获：面板代劳零成长，桌宠收获 +3 / +1.5；回包与快照均同步更新且字段完整
    s.farm.plots = [];
    s.ranch.pens = [];
    s.coreProficiency = { agriExp: 180, ranchExp: 120, agriHours: 12, ranchHours: 8 };
    assert.ok(applyPlant(s, 'sweet_potato', T0, '', { byUser: true }).ok);
    assert.ok(applyBuyAnimal(s, 'hen', T0, { byUser: true }).ok);
    const mature = () => {
      if (s.farm.plots[0]) s.farm.plots[0].matureAt = new Date(+T0 - 500).toISOString();
      const hen = s.ranch.pens[0];
      if (hen) hen.startedAt = hen.lastCollectedAt = new Date(+T0 - 86_400_000).toISOString();
    };
    mature();
    r = await world.panelInvoke('home', 'harvest', { plotId: s.farm.plots[0].id });
    assert.equal(r.ok, true, r.reason);
    assert.equal(r.coreProficiency.agriExp, 180, '面板代劳收获零成长');
    await assertComplete('面板收获', r);
    mature();
    r = await world.panelInvoke('home', 'ranchCollect', { penId: s.ranch.pens[0].id });
    assert.equal(r.ok, true, r.reason);
    assert.equal(r.coreProficiency.ranchExp, 120, '面板代劳收蛋零成长');
    await assertComplete('面板收蛋', r);

    assert.ok(applyPlant(s, 'sweet_potato', T0, '', { byUser: true }).ok);
    mature();
    assert.equal(applyHarvest(s, s.farm.plots[0].id, T0).ok, true, '桌宠收获应成功');
    assert.equal(applyCollectRanch(s, s.ranch.pens[0].id, T0).ok, true, '桌宠收蛋应成功');
    assert.equal(s.coreProficiency.agriExp, 183);
    assert.equal(s.coreProficiency.ranchExp, 121.5);
    r = await world.panelInvoke('home', 'snapshot', []);
    assert.equal(r.coreProficiency.agriExp, 183);
    assert.equal(r.coreProficiency.ranchLevel.level, 4);
    assert.equal(r.coreProficiency.agriLevel.bonusPct, 33);
    mature();
    r = await world.panelInvoke('home', 'ranchCollect', { penId: s.ranch.pens[0].id });
    assert.equal(r.ok, true, r.reason);
    assert.equal(r.coreProficiency.agriExp, 183);
    assert.equal(r.coreProficiency.ranchExp, 121.5);
    await assertComplete('桌宠收获后家园回包', r);
  } finally {
    globalThis.fetch = origFetch;
    await world.stop();
    rmSync(dir, { recursive: true, force: true });
  }
});

test('FIX3150-2 高经验旧档入柜/撤下/切页后面板持续显示 Lv.5 33% / Lv.4 22%', async () => {
  const { world, dir } = await mkWorld();
  try {
    const s = setupHighProficiency(world);
    const { doc, panels } = await loadPanel('e2e');
    const root = doc.createElement('div');
    const invoke = (method, args) => world.panelInvoke('home', method, args ?? []);
    const unmount = await panels.home.mount({ root, initialSubTab: 'display', invoke, timeout: () => 0, clearTimeout() {} });
    const assertHigh = (label) => {
      assert.match(root.textContent, /农植熟练 Lv\.5（臻品基准 33%）/, `${label} 农植应保持 Lv.5 33%`);
      assert.match(root.textContent, /养殖熟练 Lv\.4（臻品基准 22%）/, `${label} 养殖应保持 Lv.4 22%`);
      assert.doesNotMatch(root.textContent, /Lv\.1（臻品基准 3%）/, `${label} 不得回落 Lv.1 3%`);
    };
    const clickFarmTab = () => {
      const btn = findButton(root, /农牧场/)[0];
      assert.ok(btn, '应有农牧场子页按钮');
      btn.click();
    };
    assertHigh('初始');
    const placeBtn = findButton(root, '入柜')[0];
    assert.ok(placeBtn, '应有入柜按钮');
    placeBtn.click();
    await flush();
    assert.deepEqual(s.coreProficiency, { agriExp: 180, ranchExp: 120, agriHours: 12, ranchHours: 8 });
    assertHigh('入柜后');
    clickFarmTab();
    assertHigh('入柜后切农牧页');
    const removeBtn = findButton(root, '撤下')[0];
    assert.ok(removeBtn, '应有撤下按钮');
    removeBtn.click();
    await flush();
    assertHigh('撤下后');
    clickFarmTab();
    assertHigh('撤下后切农牧页');
    unmount?.();
  } finally {
    await world.stop();
    rmSync(dir, { recursive: true, force: true });
  }
});

test('FIX3150-3 缺字段回包不静默显示 Lv.1 3% 而是主动重拉 snapshot 恢复真实熟练度', async () => {
  const { world, dir } = await mkWorld();
  try {
    const s = setupHighProficiency(world);
    // 先直接入柜一证，留下另一证作为可入柜候选，以便点击「入柜」
    await world.panelInvoke('home', 'honorCabinetPlace', { itemId: 'cert:course_cooking_basic' });
    const baseSnap = await world.panelInvoke('home', 'snapshot', []);
    const { doc, panels } = await loadPanel('refetch');
    const root = doc.createElement('div');
    let snapCalls = 0;
    let partialServed = false;
    const invoke = async (method, args) => {
      if (method === 'snapshot') {
        snapCalls += 1;
        return world.panelInvoke('home', 'snapshot', args ?? []);
      }
      if (method === 'honorCabinetPlace') {
        await world.panelInvoke('home', method, args);
        partialServed = true;
        // 模拟 v3.15.0 旧后端：成功回包只带 panelSnapshot，漏掉农场/熟练度等字段
        return { ok: true, message: '已入柜（旧版残缺回包）', uiV2: baseSnap.uiV2 };
      }
      return world.panelInvoke('home', method, args ?? []);
    };
    const unmount = await panels.home.mount({ root, initialSubTab: 'display', invoke, timeout: () => 0, clearTimeout() {} });
    assert.equal(snapCalls, 1);
    assert.match(root.textContent, /农植熟练 Lv\.5（臻品基准 33%）/);
    assert.match(root.textContent, /养殖熟练 Lv\.4（臻品基准 22%）/);
    const placeBtn = findButton(root, '入柜')[0];
    assert.ok(placeBtn, '应有入柜按钮');
    placeBtn.click();
    await flush(30);
    assert.equal(partialServed, true, '残缺回包路径应被触发');
    assert.ok(snapCalls >= 2, `缺字段后必须主动重拉 snapshot（实际 ${snapCalls} 次）`);
    assert.notEqual(s.coreProficiency.agriExp, 0);
    assert.match(root.textContent, /农植熟练 Lv\.5（臻品基准 33%）/);
    assert.match(root.textContent, /养殖熟练 Lv\.4（臻品基准 22%）/);
    assert.doesNotMatch(root.textContent, /Lv\.1（臻品基准 3%）/);
    const farmTab = findButton(root, /农牧场/)[0];
    farmTab.click();
    assert.match(root.textContent, /养殖熟练 Lv\.4（臻品基准 22%）/);
    unmount?.();
  } finally {
    await world.stop();
    rmSync(dir, { recursive: true, force: true });
  }
});

test('FIX3150-4 乱序旧响应晚到不覆盖新状态（入柜/撤下并发）', async () => {
  const { world, dir } = await mkWorld();
  try {
    setupHighProficiency(world);
    await world.panelInvoke('home', 'honorCabinetPlace', { itemId: 'cert:course_cooking_basic' });
    const freshSnap = await world.panelInvoke('home', 'snapshot', []);
    const staleSnap = structuredClone(freshSnap);
    staleSnap.coreProficiency = {
      agriExp: 0, ranchExp: 0, agriHours: 0, ranchHours: 0,
      agriLevel: { level: 1, exquisiteRate: 0.03, bonusPct: 3, nextExp: 20 },
      ranchLevel: { level: 1, exquisiteRate: 0.03, bonusPct: 3, nextExp: 20 },
    };
    const { doc, panels } = await loadPanel('stale');
    const root = doc.createElement('div');
    const deferred = () => { let resolve; const promise = new Promise((r) => { resolve = r; }); return { promise, resolve }; };
    const pending = {};
    const invoke = (method) => {
      if (method === 'snapshot') return Promise.resolve(freshSnap);
      if (method === 'honorCabinetRemove' || method === 'honorCabinetPlace') {
        const d = deferred();
        pending[method] = d;
        return d.promise;
      }
      return Promise.resolve({ ok: true, message: 'ok' });
    };
    const unmount = await panels.home.mount({ root, initialSubTab: 'display', invoke, timeout: () => 0, clearTimeout() {} });
    const removeBtn = findButton(root, '撤下')[0];
    assert.ok(removeBtn, '应有撤下按钮');
    const placeBtn = findButton(root, '入柜')[0];
    assert.ok(placeBtn, '应有入柜按钮');
    removeBtn.click();
    placeBtn.click();
    assert.ok(pending.honorCabinetRemove && pending.honorCabinetPlace);
    pending.honorCabinetPlace.resolve(freshSnap);
    await flush();
    assert.match(root.textContent, /农植熟练 Lv\.5（臻品基准 33%）/);
    assert.match(root.textContent, /养殖熟练 Lv\.4（臻品基准 22%）/);
    // 先发起的撤下响应更晚返回（旧状态），不得覆盖已渲染的新状态
    pending.honorCabinetRemove.resolve(staleSnap);
    await flush();
    assert.match(root.textContent, /农植熟练 Lv\.5（臻品基准 33%）/);
    assert.match(root.textContent, /养殖熟练 Lv\.4（臻品基准 22%）/);
    assert.doesNotMatch(root.textContent, /Lv\.1（臻品基准 3%）/);
    unmount?.();
  } finally {
    await world.stop();
    rmSync(dir, { recursive: true, force: true });
  }
});

test('FIX3150-5 收获/桌宠收获后熟练度与经验更新且面板显示正确', async () => {
  const { world, dir } = await mkWorld();
  try {
    const s = setupHighProficiency(world);
    s.farm.plots = [];
    s.ranch.pens = [];
    s.coreProficiency = { agriExp: 18, ranchExp: 99, agriHours: 0, ranchHours: 0 };
    assert.ok(applyPlant(s, 'sweet_potato', T0, '', { byUser: true }).ok);
    assert.ok(applyBuyAnimal(s, 'hen', T0, { byUser: true }).ok);
    const { doc, panels } = await loadPanel('harvest');
    const root = doc.createElement('div');
    const invoke = (method, args) => world.panelInvoke('home', method, args ?? []);
    const unmount = await panels.home.mount({ root, initialSubTab: 'farm', invoke, timeout: () => 0, clearTimeout() {} });
    assert.match(root.textContent, /农植熟练 Lv\.1（臻品基准 3%）/);
    assert.match(root.textContent, /养殖熟练 Lv\.3（臻品基准 13%）/);

    s.farm.plots[0].matureAt = new Date(+T0 - 500).toISOString();
    const hen = s.ranch.pens[0];
    hen.startedAt = hen.lastCollectedAt = new Date(+T0 - 86_400_000).toISOString();
    assert.equal(applyHarvest(s, s.farm.plots[0].id, T0).ok, true);
    assert.equal(applyCollectRanch(s, s.ranch.pens[0].id, T0).ok, true);
    assert.equal(s.coreProficiency.agriExp, 21);
    assert.equal(s.coreProficiency.ranchExp, 100.5);

    const snap = await world.panelInvoke('home', 'snapshot', []);
    assert.equal(snap.coreProficiency.agriLevel.level, 2);
    assert.equal(snap.coreProficiency.agriLevel.bonusPct, 7);
    assert.equal(snap.coreProficiency.ranchLevel.level, 4);
    assert.equal(snap.coreProficiency.ranchLevel.bonusPct, 22);
    for (const k of ['seeds', 'animals', 'coreProficiency', 'dlcEstate', 'fertilizers', 'feeds', 'farm', 'ranch', 'photos', 'photoWallIds', 'photoDir']) {
      assert.ok(k in snap, `收获后快照不得丢字段 ${k}`);
    }
    unmount?.();
    const root2 = doc.createElement('div');
    const unmount2 = await panels.home.mount({ root: root2, initialSubTab: 'farm', invoke, timeout: () => 0, clearTimeout() {} });
    assert.match(root2.textContent, /农植熟练 Lv\.2（臻品基准 7%）/);
    assert.match(root2.textContent, /养殖熟练 Lv\.4（臻品基准 22%）/);
    unmount2?.();
  } finally {
    await world.stop();
    rmSync(dir, { recursive: true, force: true });
  }
});
