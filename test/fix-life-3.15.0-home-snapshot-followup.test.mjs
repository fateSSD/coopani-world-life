/**
 * Life v3.15.0 续修回归：
 *   - P1-1 runMove 并发晚结算/失败/reject 后解除搬家按钮禁用态；
 *   - P1-2 早发重拉或瞬时失败重拉后的补拉恢复（路径 A/B + 残缺重拉）；
 *   - P2-1 未开启二期时 hirePetSitter/unhirePetSitter 仍返回完整 homeSnapshotPayload。
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { LIFE_DEFAULTS } from '../src/config.ts';
import { LifeWorld } from '../src/world.ts';
import { recordCompletedCourseArchive } from '../src/knowledge.ts';
import { freshHomeDecor } from '../src/home-decor.ts';

const T0 = new Date('2026-12-26T10:00:00+08:00');
const flush = (ms = 15) => new Promise((r) => setTimeout(r, ms));
const waitTicks = async (n = 5) => { for (let i = 0; i < n; i += 1) await new Promise((r) => setImmediate(r)); };

function deferred() {
  let resolve, reject;
  const promise = new Promise((res, rej) => { resolve = res; reject = rej; });
  return { promise, resolve, reject };
}

async function mkWorld(extraCfg = {}) {
  const dir = mkdtempSync(join(tmpdir(), 'life-home-follow-'));
  const host = {
    pushed: [], deferred: [],
    log: { trace() {}, debug() {}, info() {}, warn() {}, error() {} },
    store: {}, drainPendingEvents: async () => [],
    pushEvent: async (e) => e, pushDeferred() {},
  };
  const world = new LifeWorld({
    cfg: { ...LIFE_DEFAULTS(), enabled: true, weatherMode: 'builtin', ...extraCfg },
    dataDir: dir, botName: '大肥鱼', now: () => T0, persist() {},
  });
  await world.start(host);
  return { world, dir };
}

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
    head: new Node('head'), body: new Node('body'),
    createElement(t) { const n = new Node(t); n.ownerDocument = doc; return n; },
    createTextNode(txt) { const n = new Node('#text'); n._text = String(txt ?? ''); return n; },
    getElementById() { return null; },
    execCommand() { return true; },
    addEventListener() {}, removeEventListener() {},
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
const findButton = (root, text) => findAll(root, (n) => n.tagName === 'BUTTON'
  && (typeof text === 'string' ? n.textContent === text : text.test(n.textContent)));
const removals = (root) => findButton(root, '撤下').length;

async function loadPanel(tag) {
  const { doc } = makeDom();
  globalThis.document = doc;
  globalThis.window = { document: doc, localStorage: { getItem: () => null, setItem() {}, removeItem() {} } };
  const mod = await import(`../web/panel-3.17.1-cdcaefce3fb7.js?homeFollow=${tag}=${Date.now()}`);
  return { doc, panels: mod.default.panels };
}

async function setupWorldWithCabinet() {
  const { world, dir } = await mkWorld();
  const s = world.state;
  s.money.cash = 20000;
  s.money.ownCash = 20000;
  s.home.tier = 'villa';
  s.homeDecor = freshHomeDecor();
  s.homeDecor.ownedIds.push('lr_cabinet_honor');
  s.homeDecor.placed['living_room.furniture'] = 'lr_cabinet_honor';
  for (const id of ['course_cooking_basic', 'course_cooking_adv', 'course_agri_basic', 'course_agri_adv']) {
    recordCompletedCourseArchive(s.knowledgeSystem, id, +T0);
  }
  s.coreProficiency = { agriExp: 180, ranchExp: 120, agriHours: 12, ranchHours: 8 };
  for (const id of ['course_agri_basic', 'course_agri_adv', 'course_cooking_adv']) {
    const r = await world.panelInvoke('home', 'honorCabinetPlace', { itemId: `cert:${id}` });
    assert.equal(r.ok, true, r.reason);
  }
  return { world, dir, s };
}

function downgradedSnap(snap) {
  const d = structuredClone(snap);
  d.coreProficiency = {
    agriExp: 0, ranchExp: 0, agriHours: 0, ranchHours: 0,
    agriLevel: { level: 1, exquisiteRate: 0.03, bonusPct: 3, nextExp: 20 },
    ranchLevel: { level: 1, exquisiteRate: 0.03, bonusPct: 3, nextExp: 20 },
  };
  return d;
}

test('FIX3150-13 runMove 与 runOp 交错晚结算：失败完整/无快照与 reject 均解除搬家按钮禁用态', async () => {
  const variants = ['fail-no-snap', 'fail-complete-old', 'reject'];
  for (const variant of variants) {
    const base = await setupWorldWithCabinet();
    const { world, dir } = base;
    const newerSnap = await world.panelInvoke('home', 'snapshot', []);
    const olderSnap = downgradedSnap(newerSnap);
    const { doc, panels } = await loadPanel(`move-${variant}`);
    const root = doc.createElement('div');
    const movePending = deferred();
    const invoke = (method) => {
      if (method === 'snapshot') return Promise.resolve(structuredClone(olderSnap));
      if (method === 'move') return movePending.promise;
      if (method === 'honorCabinetPlace') return Promise.resolve({ ...structuredClone(newerSnap), ok: true, message: 'new action' });
      return Promise.resolve({ ok: true, message: 'ok' });
    };
    const unmount = await panels.home.mount({ root, initialSubTab: 'move', invoke, timeout: () => 0, clearTimeout() {} });
    try {
      const moveBtns = () => findButton(root, '搬过去');
      assert.equal(moveBtns().length, 3, `${variant}: 应有 3 个搬家按钮`);
      assert.equal(moveBtns().filter((b) => !b.disabled).length, 3);
      moveBtns()[0].click();
      assert.equal(moveBtns().filter((b) => !b.disabled).length, 0, `${variant}: 在途应禁用全部搬家按钮`);
      const placeBtn = findButton(root, '入柜')[0];
      assert.ok(placeBtn, `${variant}: 应有入柜按钮`);
      placeBtn.click();
      await flush(30);
      assert.match(root.textContent, /new action/);
      assert.match(root.textContent, /农植熟练 Lv\.5（臻品基准 33%）/);
      assert.equal(moveBtns().filter((b) => !b.disabled).length, 0, `${variant}: 在途 runOp 后仍禁用`);
      if (variant === 'fail-no-snap') movePending.resolve({ ok: false, reason: '没搬成' });
      else if (variant === 'fail-complete-old') movePending.resolve({ ...structuredClone(olderSnap), ok: false, reason: '没搬成' });
      else movePending.reject(new Error('搬家失败'));
      await flush(30);
      const total = moveBtns().length;
      const enabled = moveBtns().filter((b) => !b.disabled).length;
      assert.equal(total, 3, `${variant}: totalMoveBtns 应保持 3`);
      assert.equal(enabled, 3, `${variant}: enabledAfterSettle 应为 3（实际 ${enabled}）`);
      assert.match(root.textContent, /农植熟练 Lv\.5（臻品基准 33%）/, `${variant}: 新数据不得被旧完整回包覆盖`);
      assert.doesNotMatch(root.textContent, /农植熟练 Lv\.1（臻品基准 3%）/);
      assert.match(root.textContent, /new action/, `${variant}: 新提示不得被旧失败/reject 覆盖`);
      assert.doesNotMatch(root.textContent, /没搬成|搬家失败/);
    } finally {
      unmount?.();
      await world.stop();
      rmSync(dir, { recursive: true, force: true });
    }
  }
});

test('FIX3150-14 早发在途重拉遇无快照失败/reject：R1 交付后补拉，最终 4 证（路径 A/B/残缺）', async () => {
  const cases = [
    { name: 'path-a-old-complete', r1: 'old', fail: 'fail' },
    { name: 'path-b-reject', r1: 'reject', fail: 'reject' },
    { name: 'incomplete-r1', r1: 'incomplete', fail: 'fail' },
  ];
  for (const c of cases) {
    const { world, dir } = await setupWorldWithCabinet();
    const oldSnap = await world.panelInvoke('home', 'snapshot', []);
    await world.panelInvoke('home', 'honorCabinetPlace', { itemId: 'cert:course_cooking_basic' });
    const newSnap = await world.panelInvoke('home', 'snapshot', []);
    const { doc, panels } = await loadPanel(`refresh-${c.name}`);
    const root = doc.createElement('div');
    const held = deferred();
    const staleSuccess = deferred();
    let reads = 0;
    let removes = 0;
    const invoke = async (method, args) => {
      if (method === 'snapshot') {
        reads += 1;
        if (reads === 1) return structuredClone(oldSnap);
        if (reads === 2) {
          await held.promise;
          if (c.r1 === 'reject') throw new Error('r1 offline');
          if (c.r1 === 'incomplete') return { ...structuredClone(oldSnap), coreProficiency: undefined };
          return structuredClone(oldSnap);
        }
        return structuredClone(newSnap);
      }
      if (method === 'honorCabinetRemove') {
        removes += 1;
        if (removes === 1) return staleSuccess.promise;
        if (c.fail === 'reject') throw new Error('网络拒绝');
        return { ok: false, reason: '无快照拒绝' };
      }
      if (method === 'honorCabinetPlace') {
        return { ...structuredClone(newSnap), ok: true, message: 'newer action' };
      }
      return world.panelInvoke('home', method, args ?? []);
    };
    const unmount = await panels.home.mount({ root, initialSubTab: 'display', invoke, timeout: () => 0, clearTimeout() {} });
    try {
      assert.equal(removals(root), 3, `${c.name}: 初载应 3 证`);
      findButton(root, '撤下')[0].click();
      findButton(root, '入柜')[0].click();
      await flush(30);
      assert.equal(removals(root), 4, `${c.name}: 新状态应 4 证`);
      staleSuccess.resolve({ ...structuredClone(oldSnap), ok: true, message: 'stale success' });
      for (let i = 0; i < 20 && reads < 2; i += 1) await new Promise((r) => setImmediate(r));
      assert.equal(reads, 2, `${c.name}: 应发起早发在途重拉 R1`);
      findButton(root, '撤下')[0].click();
      await flush(30);
      assert.equal(reads, 2, `${c.name}: R1 交付前不得抢跑新重拉`);
      assert.match(root.textContent, c.fail === 'reject' ? /网络拒绝/ : /无快照拒绝/);
      held.resolve();
      for (let i = 0; i < 30 && reads < 3; i += 1) await new Promise((r) => setImmediate(r));
      await waitTicks(8);
      assert.equal(reads, 3, `${c.name}: R1 结算后应自动补拉一次权威快照`);
      assert.equal(removals(root), 4, `${c.name}: 最终 DOM 应为 4 证`);
      assert.match(root.textContent, c.fail === 'reject' ? /网络拒绝/ : /无快照拒绝/, `${c.name}: 失败提示应保留`);
      assert.match(root.textContent, /农植熟练 Lv\.5（臻品基准 33%）/);
      assert.doesNotMatch(root.textContent, /Lv\.1（臻品基准 3%）/);
    } finally {
      held.resolve();
      staleSuccess.resolve({ ...structuredClone(oldSnap), ok: true, message: 'stale success' });
      unmount?.();
      await world.stop();
      rmSync(dir, { recursive: true, force: true });
    }
  }
});

test('FIX3150-15 未开启二期宠物模块时 hirePetSitter/unhirePetSitter 失败回包仍附完整 homeSnapshotPayload', async () => {
  const { world, dir } = await mkWorld({ dlcCompanionEnabled: false });
  try {
    const snap = await world.panelInvoke('home', 'snapshot', []);
    for (const method of ['hirePetSitter', 'unhirePetSitter']) {
      const res = await world.panelInvoke('home', method, method === 'hirePetSitter' ? { plan: 'feed' } : {});
      assert.equal(res.ok, false);
      assert.match(res.reason, /未开启/);
      for (const k of Object.keys(snap)) {
        assert.ok(k in res, `${method} 回包缺字段 ${k}`);
      }
      assert.deepEqual(res.coreProficiency, snap.coreProficiency);
      assert.deepEqual(res.seeds, snap.seeds);
      assert.match(res.reason, /未开启/);
    }
  } finally {
    await world.stop();
    rmSync(dir, { recursive: true, force: true });
  }
});
