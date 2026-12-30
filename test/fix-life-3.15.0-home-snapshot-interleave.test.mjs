/**
 * Life v3.15.0 交错回归：失败/拒绝回包与在途重拉、重复入柜提示、补拉恢复。
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { LIFE_DEFAULTS } from '../src/config.ts';
import { LifeWorld } from '../src/world.ts';
import { recordCompletedCourseArchive } from '../src/knowledge.ts';
import { applyPlant } from '../src/state.ts';
import { freshHomeDecor } from '../src/home-decor.ts';

const T0 = new Date('2026-12-26T10:00:00+08:00');
const flush = (ms = 15) => new Promise((r) => setTimeout(r, ms));
const waitTicks = async (n = 5) => { for (let i = 0; i < n; i += 1) await new Promise((r) => setImmediate(r)); };

function deferred() {
  let resolve, reject;
  const promise = new Promise((res, rej) => { resolve = res; reject = rej; });
  return { promise, resolve, reject };
}

async function mkWorld() {
  const dir = mkdtempSync(join(tmpdir(), 'life-home-interleave-'));
  const host = {
    pushed: [], deferred: [],
    log: { trace() {}, debug() {}, info() {}, warn() {}, error() {} },
    store: {}, drainPendingEvents: async () => [],
    pushEvent: async (e) => e, pushDeferred() {},
  };
  const world = new LifeWorld({
    cfg: { ...LIFE_DEFAULTS(), enabled: true, weatherMode: 'builtin' },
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
const cabRemoveCount = (root) => findButton(root, '撤下').length;

async function loadPanel(tag) {
  const { doc } = makeDom();
  globalThis.document = doc;
  globalThis.window = { document: doc, localStorage: { getItem: () => null, setItem() {}, removeItem() {} } };
  const mod = await import(`../web/panel-3.17.1-cdcaefce3fb7.js?homeInterleave=${tag}=${Date.now()}`);
  return { doc, panels: mod.default.panels };
}

async function setupRaceWorld() {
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
  s.farm.plots = [];
  assert.ok(applyPlant(s, 'sweet_potato', T0, '', { byUser: true }).ok);
  s.farm.plots[0].matureAt = new Date(+T0 - 500).toISOString();
  return { world, dir, s };
}

async function setupInterleaveMount(tag, intercept) {
  const { world, dir, s } = await setupRaceWorld();
  const { doc, panels } = await loadPanel(tag);
  const root = doc.createElement('div');
  const gate = deferred();
  const holdWrite = world.runStateWrite(async () => { await gate.promise; });
  const heldDeferred = deferred();
  let reads = 0;
  const invoke = async (method, args) => {
    const num = method === 'snapshot' ? ++reads : 0;
    const real = () => world.panelInvoke('home', method, args ?? []);
    const result = intercept ? await intercept(method, args, num, real) : structuredClone(await real());
    if (num === 2) await heldDeferred.promise;
    return result;
  };
  const unmount = await panels.home.mount({ root, initialSubTab: 'display', invoke, timeout: () => 0, clearTimeout() {} });
  return { world, dir, s, doc, panels, root, gate, holdWrite, heldDeferred, getReads: () => reads, unmount };
}

async function driveToHeldRefresh(ctx) {
  const click = (re) => {
    const b = findButton(ctx.root, re)[0];
    assert.ok(b && !b.disabled, `按钮应可点：${re}`);
    b.click();
  };
  click('入柜');
  click(/农牧场/);
  click(/收获熟菜/);
  await flush();
  assert.equal(ctx.s.farm.plots.length, 0);
  assert.equal(ctx.s.homeDecor.honorCabinet.length, 3);
  ctx.gate.resolve();
  await ctx.holdWrite;
  for (let i = 0; i < 20 && ctx.getReads() < 2; i += 1) await new Promise((r) => setImmediate(r));
  assert.equal(ctx.getReads(), 2, '应发起第二次权威快照重拉（延迟交付）');
  click(/陈列与相册/);
  return click;
}

test('FIX3150-10 交错：重复入柜被拒携带完整快照期间交付在途重拉，最终 4 证且失败提示保留', async () => {
  const ctx = await setupInterleaveMount('interleave-dup', null);
  try {
    const click = await driveToHeldRefresh(ctx);
    click('入柜');
    await flush(30);
    assert.equal(ctx.s.homeDecor.honorCabinet.length, 4);
    assert.equal(cabRemoveCount(ctx.root), 4, '被拒回包携带完整快照应立即显示 4 证');
    assert.match(ctx.root.textContent, /已经摆在展示柜里了/);
    ctx.heldDeferred.resolve();
    await waitTicks();
    click(/农牧场/);
    click(/陈列与相册/);
    const disk = JSON.parse(readFileSync(join(ctx.dir, 'life-state.json'), 'utf8'));
    assert.equal(disk.homeDecor.honorCabinet.length, 4);
    assert.equal(cabRemoveCount(ctx.root), 4);
    assert.match(ctx.root.textContent, /城里烟火厨艺基础班结业证书/);
    assert.match(ctx.root.textContent, /已经摆在展示柜里了/);
    assert.match(ctx.root.textContent, /农植熟练 Lv\.5（臻品基准 33%）/);
    assert.match(ctx.root.textContent, /养殖熟练 Lv\.4（臻品基准 22%）/);
    assert.doesNotMatch(ctx.root.textContent, /Lv\.1（臻品基准 3%）/);
  } finally {
    ctx.heldDeferred.resolve();
    ctx.gate.resolve();
    await ctx.holdWrite;
    ctx.unmount?.();
    await ctx.world.stop();
    rmSync(ctx.dir, { recursive: true, force: true });
  }
});

test('FIX3150-11 交错：无快照拒绝或 reject 不作废在途重拉，失败提示保留且重拉到 4 证', async () => {
  for (const kind of ['fail', 'reject']) {
    let placeCalls = 0;
    const ctx = await setupInterleaveMount(`interleave-nosnap-${kind}`, async (method, args, num, real) => {
      if (method === 'honorCabinetPlace') {
        placeCalls += 1;
        if (placeCalls === 2) {
          if (kind === 'reject') throw new Error('网络拒绝');
          return { ok: false, reason: '无快照拒绝' };
        }
      }
      return structuredClone(await real());
    });
    try {
      const click = await driveToHeldRefresh(ctx);
      click('入柜');
      await flush(30);
      assert.match(ctx.root.textContent, kind === 'reject' ? /网络拒绝/ : /无快照拒绝/);
      assert.equal(cabRemoveCount(ctx.root), 3, '无快照失败不应假装成 4 证状态');
      ctx.heldDeferred.resolve();
      await waitTicks();
      click(/农牧场/);
      click(/陈列与相册/);
      const disk = JSON.parse(readFileSync(join(ctx.dir, 'life-state.json'), 'utf8'));
      assert.equal(disk.homeDecor.honorCabinet.length, 4);
      assert.equal(cabRemoveCount(ctx.root), 4, '在途重拉应继续生效恢复 4 证');
      assert.match(ctx.root.textContent, kind === 'reject' ? /网络拒绝/ : /无快照拒绝/);
      assert.match(ctx.root.textContent, /农植熟练 Lv\.5（臻品基准 33%）/);
    } finally {
      ctx.heldDeferred.resolve();
      ctx.gate.resolve();
      await ctx.holdWrite;
      ctx.unmount?.();
      await ctx.world.stop();
      rmSync(ctx.dir, { recursive: true, force: true });
    }
  }
});

test('FIX3150-12 无在途重拉时，无快照拒绝或 reject 会补拉权威快照恢复新状态并保留失败提示', async () => {
  for (const kind of ['fail', 'reject']) {
    const { world, dir, s } = await setupRaceWorld();
    const { doc, panels } = await loadPanel(`interleave-supplement-${kind}`);
    const root = doc.createElement('div');
    let reads = 0;
    let snapCalls = 0;
    const invoke = async (method, args) => {
      if (method === 'snapshot') {
        reads += 1;
        return structuredClone(await world.panelInvoke('home', 'snapshot', args ?? []));
      }
      if (method === 'honorCabinetPlace') {
        snapCalls += 1;
        if (kind === 'reject') throw new Error('网络拒绝');
        return { ok: false, reason: '无快照拒绝' };
      }
      return world.panelInvoke('home', method, args ?? []);
    };
    const unmount = await panels.home.mount({ root, initialSubTab: 'display', invoke, timeout: () => 0, clearTimeout() {} });
    try {
      assert.equal(reads, 1);
      assert.equal(cabRemoveCount(root), 3);
      assert.equal(snapCalls, 0);
      await world.panelInvoke('home', 'honorCabinetPlace', { itemId: 'cert:course_cooking_basic' });
      assert.equal(s.homeDecor.honorCabinet.length, 4);
      findButton(root, '入柜')[0].click();
      await flush(40);
      assert.equal(snapCalls, 1);
      assert.ok(reads >= 2, '无快照拒绝/reject 后应补拉权威快照');
      assert.equal(cabRemoveCount(root), 4, '补拉后显示磁盘 4 证');
      assert.match(root.textContent, kind === 'reject' ? /网络拒绝/ : /无快照拒绝/);
      assert.match(root.textContent, /农植熟练 Lv\.5（臻品基准 33%）/);
    } finally {
      unmount?.();
      await world.stop();
      rmSync(dir, { recursive: true, force: true });
    }
  }
});
