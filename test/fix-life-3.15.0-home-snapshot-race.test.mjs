/**
 * Life v3.15.0 热修复验增量回归：
 *   - 阻塞写事务期间的并发操作：晚提交写回包不丢弃，自动重取权威快照使面板与磁盘一致；
 *   - 初载/后续缺字段或无效等级重拉失败保留同步中/前值；
 *   - 过期 reject/晚成功与过期重拉结果不覆盖较新提示与数据。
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

function deferred() {
  let resolve, reject;
  const promise = new Promise((res, rej) => { resolve = res; reject = rej; });
  return { promise, resolve, reject };
}

async function mkWorld(extraCfg = {}) {
  const dir = mkdtempSync(join(tmpdir(), 'life-home-race-'));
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

function setupHighProficiency(world) {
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
  return s;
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

async function loadPanel(tag) {
  const { doc } = makeDom();
  globalThis.document = doc;
  globalThis.window = { document: doc, localStorage: { getItem: () => null, setItem() {}, removeItem() {} } };
  const mod = await import(`../web/panel-3.17.1-cdcaefce3fb7.js?homeRace=${tag}=${Date.now()}`);
  return { doc, panels: mod.default.panels };
}

async function setupRaceWorld() {
  const { world, dir } = await mkWorld();
  const s = setupHighProficiency(world);
  for (const id of ['course_agri_basic', 'course_agri_adv', 'course_cooking_adv']) {
    const r = await world.panelInvoke('home', 'honorCabinetPlace', { itemId: `cert:${id}` });
    assert.equal(r.ok, true, r.reason);
  }
  s.farm.plots = [];
  assert.ok(applyPlant(s, 'sweet_potato', T0, '', { byUser: true }).ok);
  s.farm.plots[0].matureAt = new Date(+T0 - 500).toISOString();
  return { world, dir, s };
}

async function runRaceOrder(order) {
  const { world, dir, s } = await setupRaceWorld();
  const { doc, panels } = await loadPanel(`race-${order}`);
  const root = doc.createElement('div');
  const gate = deferred();
  const holdWrite = world.runStateWrite(async () => { await gate.promise; });
  let cabinetDone;
  const invoke = (method, args) => {
    const p = world.panelInvoke('home', method, args ?? []);
    if (method === 'honorCabinetPlace') cabinetDone = p;
    return p;
  };
  const unmount = await panels.home.mount({ root, initialSubTab: 'display', invoke, timeout: () => 0, clearTimeout() {} });
  try {
    const click = (re) => {
      const b = findButton(root, re)[0];
      assert.ok(b && !b.disabled, `按钮应可点：${re}`);
      b.click();
    };
    const harvest = async () => {
      click(/农牧场/);
      click(/收获熟菜/);
      await flush();
      assert.equal(s.farm.plots.length, 0, '收获应已完成');
      assert.equal(s.homeDecor.honorCabinet.length, 3, '此时展柜事务尚被屏障阻塞');
    };
    const place = () => click('入柜');
    if (order === 'place-then-harvest') {
      place();
      await harvest();
    } else {
      await harvest();
      place();
    }
    assert.ok(cabinetDone, '应发起入柜请求');
    gate.resolve();
    await holdWrite;
    await cabinetDone;
    await flush(40);
    click(/陈列与相册/);
    await flush();
    const disk = JSON.parse(readFileSync(join(dir, 'life-state.json'), 'utf8'));
    assert.equal(s.homeDecor.honorCabinet.length, 4, '内存最终应 4 张证书');
    assert.equal(disk.homeDecor.honorCabinet.length, 4, '磁盘最终应 4 张证书');
    assert.equal(findButton(root, '撤下').length, 4, '面板应显示 4 个撤下按钮');
    assert.match(root.textContent, /城里烟火厨艺基础班结业证书/, '面板应显示晚提交的厨艺证书');
    assert.match(root.textContent, /农植熟练 Lv\.5（臻品基准 33%）/);
    assert.match(root.textContent, /养殖熟练 Lv\.4（臻品基准 22%）/);
    assert.doesNotMatch(root.textContent, /Lv\.1（臻品基准 3%）/);
  } finally {
    gate.resolve();
    await holdWrite;
    unmount?.();
    await world.stop();
    rmSync(dir, { recursive: true, force: true });
  }
}

test('FIX3150-6 并发竞态：先入柜后收获，晚提交入柜回包重取权威快照且面板/磁盘一致', async () => {
  await runRaceOrder('place-then-harvest');
});

test('FIX3150-7 并发反向顺序：先收获后入柜，最终面板/磁盘同样一致', async () => {
  await runRaceOrder('harvest-then-place');
});

test('FIX3150-8 缺字段与无效等级：初载/后续重拉失败保留同步中或前值，嵌套空等级触发重拉', async () => {
  const { world, dir } = await mkWorld();
  try {
    setupHighProficiency(world);
    await world.panelInvoke('home', 'honorCabinetPlace', { itemId: 'cert:course_cooking_basic' });
    const baseSnap = await world.panelInvoke('home', 'snapshot', []);
    const { doc, panels } = await loadPanel('fallback');
    try {
      // 1) 初载缺字段且重拉失败：显示同步中，不显示 Lv.1/3%
      {
        const root = doc.createElement('div');
        let snapCalls = 0;
        const invoke = async (method, args) => {
          if (method === 'snapshot') {
            snapCalls += 1;
            if (snapCalls === 1) return { ...baseSnap, coreProficiency: undefined };
            throw new Error('offline');
          }
          return world.panelInvoke('home', method, args ?? []);
        };
        const unmount = await panels.home.mount({ root, initialSubTab: 'farm', invoke, timeout: () => 0, clearTimeout() {} });
        await flush();
        assert.equal(snapCalls, 2, '初载缺字段应重拉一次 snapshot');
        assert.match(root.textContent, /农植熟练 同步中…/);
        assert.match(root.textContent, /养殖熟练 同步中…/);
        assert.doesNotMatch(root.textContent, /Lv\.1（臻品基准 3%）/);
        unmount?.();
      }
      // 2) 已有完整前快照，操作回包缺字段且重拉失败：保留原等级
      {
        const root = doc.createElement('div');
        let snapCalls = 0;
        const invoke = async (method, args) => {
          if (method === 'snapshot') {
            snapCalls += 1;
            if (snapCalls > 1) throw new Error('offline');
            return baseSnap;
          }
          if (method === 'honorCabinetPlace') return { ok: true, message: 'partial' };
          return world.panelInvoke('home', method, args ?? []);
        };
        const unmount = await panels.home.mount({ root, initialSubTab: 'display', invoke, timeout: () => 0, clearTimeout() {} });
        assert.match(root.textContent, /农植熟练 Lv\.5（臻品基准 33%）/);
        findButton(root, '入柜')[0].click();
        await flush();
        assert.equal(snapCalls, 2);
        assert.match(root.textContent, /农植熟练 Lv\.5（臻品基准 33%）/);
        assert.match(root.textContent, /养殖熟练 Lv\.4（臻品基准 22%）/);
        assert.doesNotMatch(root.textContent, /同步中/);
        assert.doesNotMatch(root.textContent, /Lv\.1（臻品基准 3%）/);
        unmount?.();
      }
      // 3) 回包 agriLevel 为空对象（结构无效）且重拉失败：同样按缺字段重拉并保留前值
      {
        const root = doc.createElement('div');
        let snapCalls = 0;
        const invoke = async (method, args) => {
          if (method === 'snapshot') {
            snapCalls += 1;
            if (snapCalls > 1) throw new Error('offline');
            return baseSnap;
          }
          if (method === 'honorCabinetPlace') {
            return { ...baseSnap, ok: true, message: 'nested', coreProficiency: { ...baseSnap.coreProficiency, agriLevel: {} } };
          }
          return world.panelInvoke('home', method, args ?? []);
        };
        const unmount = await panels.home.mount({ root, initialSubTab: 'display', invoke, timeout: () => 0, clearTimeout() {} });
        findButton(root, '入柜')[0].click();
        await flush();
        assert.equal(snapCalls, 2, '空 agriLevel 对象必须按缺字段重拉');
        assert.match(root.textContent, /农植熟练 Lv\.5（臻品基准 33%）/);
        assert.match(root.textContent, /养殖熟练 Lv\.4（臻品基准 22%）/);
        unmount?.();
      }
      // 4) 同上但重拉成功：恢复真实等级而不是停在同步中
      {
        const root = doc.createElement('div');
        let snapCalls = 0;
        const invoke = async (method, args) => {
          if (method === 'snapshot') {
            snapCalls += 1;
            if (snapCalls === 1) return baseSnap;
            return world.panelInvoke('home', 'snapshot', []);
          }
          if (method === 'honorCabinetPlace') {
            return { ...baseSnap, ok: true, message: 'nested', coreProficiency: { ...baseSnap.coreProficiency, agriLevel: {} } };
          }
          return world.panelInvoke('home', method, args ?? []);
        };
        const unmount = await panels.home.mount({ root, initialSubTab: 'display', invoke, timeout: () => 0, clearTimeout() {} });
        findButton(root, '入柜')[0].click();
        await flush(30);
        assert.equal(snapCalls, 2);
        assert.match(root.textContent, /农植熟练 Lv\.5（臻品基准 33%）/);
        assert.doesNotMatch(root.textContent, /同步中/);
        unmount?.();
      }
    } finally {
      delete globalThis.document;
      delete globalThis.window;
    }
  } finally {
    await world.stop();
    rmSync(dir, { recursive: true, force: true });
  }
});

test('FIX3150-9 旧请求 reject/晚成功不覆盖新提示与新数据，过期重拉结果同样不覆盖', async () => {
  const { world, dir } = await mkWorld();
  try {
    setupHighProficiency(world);
    await world.panelInvoke('home', 'honorCabinetPlace', { itemId: 'cert:course_cooking_basic' });
    const baseSnap = await world.panelInvoke('home', 'snapshot', []);
    const { doc, panels } = await loadPanel('stale-msg');
    try {
      // 1) 旧请求 reject 不得覆盖较新的成功提示与数据
      {
        const root = doc.createElement('div');
        const pending = deferred();
        const invoke = (method) => {
          if (method === 'snapshot') return Promise.resolve(baseSnap);
          if (method === 'honorCabinetRemove') return pending.promise;
          if (method === 'honorCabinetPlace') return Promise.resolve({ ...baseSnap, ok: true, message: 'new success' });
          return Promise.resolve({ ok: true, message: 'ok' });
        };
        const unmount = await panels.home.mount({ root, initialSubTab: 'display', invoke, timeout: () => 0, clearTimeout() {} });
        findButton(root, '撤下')[0].click();
        findButton(root, '入柜')[0].click();
        await flush();
        assert.match(root.textContent, /new success/);
        pending.reject(new Error('old failure'));
        await flush();
        assert.match(root.textContent, /new success/);
        assert.doesNotMatch(root.textContent, /old failure/);
        assert.match(root.textContent, /农植熟练 Lv\.5（臻品基准 33%）/);
        assert.match(root.textContent, /养殖熟练 Lv\.4（臻品基准 22%）/);
        unmount?.();
      }
      // 2) 旧成功晚到不得覆盖较新的失败提示，且触发权威快照重取（重取失败保留前值）
      {
        const root = doc.createElement('div');
        const pending = deferred();
        let snapCalls = 0;
        const invoke = (method) => {
          if (method === 'snapshot') {
            snapCalls += 1;
            return snapCalls === 1 ? Promise.resolve(baseSnap) : Promise.reject(new Error('offline'));
          }
          if (method === 'honorCabinetRemove') return pending.promise;
          if (method === 'honorCabinetPlace') return Promise.resolve({ ok: false, reason: 'new failure' });
          return Promise.resolve({ ok: true, message: 'ok' });
        };
        const unmount = await panels.home.mount({ root, initialSubTab: 'display', invoke, timeout: () => 0, clearTimeout() {} });
        findButton(root, '撤下')[0].click();
        findButton(root, '入柜')[0].click();
        await flush();
        assert.match(root.textContent, /new failure/);
        pending.resolve({ ...baseSnap, ok: true, message: 'old success', coreProficiency: { ...baseSnap.coreProficiency, agriLevel: { level: 4, bonusPct: 22 } } });
        await flush(30);
        assert.match(root.textContent, /new failure/);
        assert.doesNotMatch(root.textContent, /old success/);
        assert.match(root.textContent, /农植熟练 Lv\.5（臻品基准 33%）/);
        assert.match(root.textContent, /养殖熟练 Lv\.4（臻品基准 22%）/);
        assert.doesNotMatch(root.textContent, /农植熟练 Lv\.4（臻品基准 22%）/);
        assert.ok(snapCalls >= 2, '旧成功响应晚到应触发权威快照重取');
        unmount?.();
      }
      // 3) 过期重拉结果晚到不得覆盖其间已完成的更新状态与提示
      {
        const root = doc.createElement('div');
        const refreshDeferred = deferred();
        let snapCalls = 0;
        const newerSnap = structuredClone(baseSnap);
        newerSnap.coreProficiency = {
          agriExp: 21, ranchExp: 100.5, agriHours: 0, ranchHours: 0,
          agriLevel: { level: 2, exquisiteRate: 0.07, bonusPct: 7, nextExp: 50 },
          ranchLevel: { level: 4, exquisiteRate: 0.22, bonusPct: 22, nextExp: 180 },
        };
        const invoke = (method) => {
          if (method === 'snapshot') {
            snapCalls += 1;
            return snapCalls === 1 ? Promise.resolve(baseSnap) : refreshDeferred.promise;
          }
          if (method === 'honorCabinetPlace') return Promise.resolve({ ok: true, message: 'partial' });
          if (method === 'honorCabinetRemove') return Promise.resolve({ ...newerSnap, ok: true, message: 'newer remove' });
          return Promise.resolve({ ok: true, message: 'ok' });
        };
        const unmount = await panels.home.mount({ root, initialSubTab: 'display', invoke, timeout: () => 0, clearTimeout() {} });
        findButton(root, '入柜')[0].click();
        await flush();
        assert.equal(snapCalls, 2, '缺字段操作应发起重拉');
        findButton(root, '撤下')[0].click();
        await flush();
        assert.match(root.textContent, /newer remove/);
        assert.match(root.textContent, /农植熟练 Lv\.2（臻品基准 7%）/);
        refreshDeferred.resolve({ ...baseSnap, ok: true, message: 'stale refresh' });
        await flush(30);
        assert.match(root.textContent, /newer remove/);
        assert.doesNotMatch(root.textContent, /stale refresh/);
        assert.match(root.textContent, /农植熟练 Lv\.2（臻品基准 7%）/);
        assert.match(root.textContent, /养殖熟练 Lv\.4（臻品基准 22%）/);
        unmount?.();
      }
    } finally {
      delete globalThis.document;
      delete globalThis.window;
    }
  } finally {
    await world.stop();
    rmSync(dir, { recursive: true, force: true });
  }
});
