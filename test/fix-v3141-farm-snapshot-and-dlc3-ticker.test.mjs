/**
 * 热修专项回归（v3.14.1）：
 *   1. home 快照补齐 10+ 农牧场只读字段（单一数据源 farmRanchPayload）+ 前端 3 处顺手修正；
 *   2. 三期职业学院与执业体系 8 类进程统一实时读条（careerActivity + 顶栏/卡片 + 20s 轮询）+ 3 处时间戳/标签修补。
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { LIFE_DEFAULTS } from '../src/config.ts';
import { LifeWorld } from '../src/world.ts';
import { freshDlcCareerState, pauseDlcCareerTimers, resumeDlcCareerTimers } from '../src/dlc-career-types.ts';
import { startCareerShift, settleDlcCareerAt } from '../src/dlc-career-engine.ts';
import { computeCoreProficiencyLevel } from '../src/dlc-estate.ts';

const MIN = 60_000;
const DAY = 24 * 60 * MIN;
const T0 = new Date('2026-12-26T10:00:00+08:00');
const FORBIDDEN = /她|\b(she|her|hers)\b|芦花塘|\u{1FA99}/iu;

function makeDom() {
  const docListeners = {};
  const makeNode = (tag) => {
    const attrs = {};
    const node = {
      tagName: String(tag).toUpperCase(),
      className: '',
      id: '',
      title: '',
      hidden: false,
      disabled: false,
      open: false,
      value: '',
      checked: false,
      type: '',
      style: {},
      children: [],
      listeners: {},
      attrs,
      _text: '',
      _html: '',
      append(...items) {
        for (const it of items) {
          if (it === null || it === undefined) continue;
          if (typeof it === 'string' || typeof it === 'number') {
            this.children.push({ tagName: '#text', children: [], textContent: String(it), parentNode: this });
          } else {
            it.parentNode = this;
            this.children.push(it);
          }
        }
      },
      prepend(...items) {
        for (let i = items.length - 1; i >= 0; i--) {
          const it = items[i];
          if (it === null || it === undefined) continue;
          if (typeof it === 'string' || typeof it === 'number') {
            this.children.unshift({ tagName: '#text', children: [], textContent: String(it), parentNode: this });
          } else {
            it.parentNode = this;
            this.children.unshift(it);
          }
        }
      },
      remove() {
        if (this.parentNode && Array.isArray(this.parentNode.children)) {
          this.parentNode.children = this.parentNode.children.filter((c) => c !== this);
        }
      },
      addEventListener(ev, fn) { (this.listeners[ev] ||= []).push(fn); },
      removeEventListener(ev, fn) {
        this.listeners[ev] = (this.listeners[ev] || []).filter((x) => x !== fn);
      },
      dispatch(ev, payload = {}) {
        const e = { target: this, preventDefault() {}, stopPropagation() {}, ...payload };
        for (const fn of [...(this.listeners[ev] || [])]) fn(e);
      },
      click() { this.dispatch('click', { target: this }); },
      focus() { doc.activeElement = this; },
      setAttribute(k, v) { attrs[k] = String(v); },
      getAttribute(k) { return attrs[k] ?? null; },
      removeAttribute(k) { delete attrs[k]; },
      querySelector(sel) { return this.querySelectorAll(sel)[0] || null; },
      querySelectorAll(sel) {
        const attrMatch = /^\[([a-z0-9-]+)(?:="([^"]*)")?\]$/i.exec(sel);
        const clsMatch = /^\.([a-z0-9_-]+)$/i.exec(sel);
        const pred = attrMatch
          ? (n) => n.attrs && (attrMatch[2] !== undefined ? n.attrs[attrMatch[1]] === attrMatch[2] : attrMatch[1] in n.attrs)
          : clsMatch
            ? (n) => typeof n.className === 'string' && n.className.split(/\s+/).includes(clsMatch[1])
            : () => false;
        return findAll(this, pred);
      },
      get innerHTML() { return this._html; },
      set innerHTML(v) { this._html = String(v ?? ''); if (!v) this.children = []; this._text = ''; },
      get textContent() {
        if (this.tagName === '#text') return this._text ?? '';
        return (this._text || '') + this.children.map((c) => c.textContent || '').join('');
      },
      set textContent(v) { this.children = []; this._text = String(v ?? ''); },
      scrollIntoView() {},
    };
    node.ownerDocument = doc;
    return node;
  };
  const doc = {
    head: null,
    body: null,
    activeElement: null,
    createElement: (tag) => makeNode(tag),
    createTextNode: (txt) => ({ tagName: '#text', children: [], _text: String(txt), textContent: String(txt) }),
    getElementById: () => null,
    addEventListener: (ev, fn) => { (docListeners[ev] ||= []).push(fn); },
    removeEventListener: (ev, fn) => {
      if (!docListeners[ev]) return;
      docListeners[ev] = docListeners[ev].filter((x) => x !== fn);
    },
  };
  doc.head = makeNode('head');
  doc.body = makeNode('body');
  return { doc };
}

function findAll(node, pred, acc = []) {
  if (!node) return acc;
  if (pred(node)) acc.push(node);
  for (const c of (node.children || [])) findAll(c, pred, acc);
  return acc;
}
function findOne(node, pred) { return findAll(node, pred)[0] || null; }

async function loadPanel(tag) {
  const { doc } = makeDom();
  globalThis.document = doc;
  globalThis.window = { localStorage: { getItem: () => null, setItem() {}, removeItem() {} } };
  const mod = await import(`../web/panel-3.17.1-cdcaefce3fb7.js?fix3141=${tag}=${Date.now()}`);
  return { doc, panels: mod.default.panels };
}

function createFakeTimers() {
  let nextId = 1;
  const tasks = new Map();
  return {
    tasks,
    timeout(fn, ms) {
      const id = nextId++;
      tasks.set(id, { id, fn, ms, cleared: false });
      return id;
    },
    clearTimeout(id) {
      const t = tasks.get(id);
      if (t) t.cleared = true;
      tasks.delete(id);
    },
    byDelay(ms) {
      return [...tasks.values()].filter((t) => !t.cleared && t.ms === ms);
    },
    runOnce(ms) {
      const list = this.byDelay(ms);
      for (const t of list) {
        tasks.delete(t.id);
        if (!t.cleared) t.fn();
      }
      return list.length;
    },
  };
}

async function mkWorld(extraCfg = {}, nowInit = T0) {
  const dir = mkdtempSync(join(tmpdir(), 'life-fix3141-'));
  const host = {
    pushed: [],
    deferred: [],
    log: { trace() {}, debug() {}, info() {}, warn() {}, error() {} },
    store: {},
    drainPendingEvents: async () => [],
    pushEvent: async (e, opts) => { const env = { ...e, opts }; host.pushed.push(env); return env; },
    pushDeferred: (e, opts) => { host.deferred.push({ ...e, opts }); },
  };
  let clock = nowInit;
  const world = new LifeWorld({
    cfg: { ...LIFE_DEFAULTS(), enabled: true, weatherMode: 'builtin', ...extraCfg },
    dataDir: dir,
    botName: '大肥鱼',
    now: () => clock,
    persist() {},
  });
  await world.start(host);
  return { world, dir, setClock: (d) => { clock = d; } };
}

/* ------------------------------------------------ 修复一：home 快照与农牧场前端 ------------------------------------------------ */

test('FIX3141-1 home 快照含全部农牧场字段并正确渲染空菜地/签约费/放养条/庄园卡/熟练度/攻略/sellNpc 防连点', async () => {
  const { world, dir } = await mkWorld({ dlcEstateEnabled: true });
  try {
    const s = world.state;
    s.home.tier = 'old';
    s.farm.plots = [];
    s.farm.leased = false;
    s.ranch.pens = [];
    s.ranch.leased = true;
    s.coreProficiency = { agriExp: 180, ranchExp: 120, agriHours: 12, ranchHours: 8 };
    s.pantry = [{ itemId: 'tomato', name: '番茄', qty: 3, unitCost: 10, origin: 'home-grown' }];

    const expectedAgriLv = computeCoreProficiencyLevel(180);
    const expectedRanchLv = computeCoreProficiencyLevel(120);

    const homeSnap = await world.panelInvoke('home', 'snapshot', []);
    const careerSnap = await world.panelInvoke('career', 'snapshot', []);
    const sharedKeys = [
      'seeds', 'animals', 'coreProficiency', 'dlcEstate', 'fertilizers', 'feeds',
      'leaseConfig', 'homeSlotsMap', 'ranchLeaseConfig', 'homeRanchSlotsMap',
      'animalGroupLabels', 'helperPlans', 'pendingWork', 'neighborQuotes', 'errandTtlHours',
    ];
    for (const k of sharedKeys) {
      assert.ok(k in homeSnap, `home snapshot 必须包含 ${k}`);
      assert.deepEqual(homeSnap[k], careerSnap[k], `home 与 career 的 ${k} 必须同源一致`);
    }
    assert.equal(homeSnap.leaseConfig.signupFee, 100);
    assert.equal(homeSnap.leaseConfig.monthly, 150);
    assert.equal(homeSnap.ranchLeaseConfig.signupFee, 180);
    assert.equal(homeSnap.ranchLeaseConfig.monthly, 240);

    const { doc, panels } = await loadPanel('farm');
    const root = doc.createElement('div');
    let resolveSell;
    let sellCalls = 0;
    const ctx = {
      root,
      initialSubTab: 'farm',
      invoke: (method, args) => {
        if (method === 'snapshot' || !method) return Promise.resolve(homeSnap);
        if (method === 'sellNpc') {
          sellCalls += 1;
          return new Promise((res) => { resolveSell = res; });
        }
        return world.panelInvoke('career', method, args);
      },
      timeout: () => 0,
      clearTimeout() {},
    };
    const unmount = await panels.home.mount(ctx);
    const text = root.textContent;

    assert.match(text, /空闲菜地 \(2 块可用\)/, '老小区空地必须渲染 2 块空闲菜地');
    assert.match(text, /签城郊菜地 ¥100/, '菜地首签费必须是 ¥100 而非 ¥120');
    assert.doesNotMatch(text, /签城郊菜地 ¥120/);
    assert.match(text, new RegExp(`农植熟练 Lv\\.${expectedAgriLv.level}（臻品基准 ${expectedAgriLv.bonusPct}%）`));
    assert.match(text, new RegExp(`养殖熟练 Lv\\.${expectedRanchLv.level}（臻品基准 ${expectedRanchLv.bonusPct}%）`));
    assert.match(text, /城郊菜地首签 ¥100 \/ 月租 ¥150，城郊牧场首签 ¥180 \/ 月租 ¥240/);
    const farmSecNode = findOne(root, (n) => n.className === 'lf-subpanel' && !n.hidden);
    assert.ok(farmSecNode, '农牧场子区必须可见');
    assert.doesNotMatch(farmSecNode.textContent, FORBIDDEN);

    const idleBar = findOne(root, (n) => n.attrs && n.attrs['data-idle-pens-bar'] === '1');
    assert.ok(idleBar, '牧场放养条必须出现');
    assert.match(idleBar.textContent, /禽舍空/);
    assert.match(idleBar.textContent, /畜棚空/);
    assert.match(idleBar.textContent, /鱼塘空/);

    const estateFold = findOne(root, (n) => n.attrs && n.attrs['data-estate-fold'] === '1');
    assert.ok(estateFold, 'dlcEstate 折叠卡必须可见');

    const npcBtn = findOne(root, (n) => n.tagName === 'BUTTON' && n.textContent.includes('行商保底清仓 1 份'));
    assert.ok(npcBtn, '应有行商保底清仓按钮');
    assert.equal(npcBtn.disabled, false);
    npcBtn.click();
    assert.equal(sellCalls, 1);
    assert.equal(npcBtn.disabled, true, '点击后按钮立即禁用');
    npcBtn.click();
    assert.equal(sellCalls, 1, '在途期间重复点击必须被丢弃');

    // 触发一次子区切换重渲染，验证 fUi.inflightOps 与 runOp 共用同一 Set
    const moveTab = findOne(root, (n) => n.tagName === 'BUTTON' && n.textContent.includes('住处'));
    const farmTab = findOne(root, (n) => n.tagName === 'BUTTON' && n.textContent.includes('农牧'));
    if (moveTab && farmTab) {
      moveTab.click();
      farmTab.click();
      const npcBtnAfter = findOne(root, (n) => n.tagName === 'BUTTON' && n.textContent.includes('行商保底清仓 1 份'));
      assert.ok(npcBtnAfter);
      assert.equal(npcBtnAfter.disabled, true, '重渲染后共用 Set 仍保持 sellNpc 禁用态');
    }
    resolveSell({ ...homeSnap, ok: true, message: '清仓成功' });
    await new Promise((r) => setTimeout(r, 10));
    const npcBtnDone = findOne(root, (n) => n.tagName === 'BUTTON' && n.textContent.includes('行商保底清仓 1 份'));
    assert.ok(npcBtnDone);
    assert.equal(npcBtnDone.disabled, false, '请求完成后解除禁用态');

    if (typeof unmount === 'function') unmount();
  } finally {
    await world.stop();
    rmSync(dir, { recursive: true, force: true });
  }
});

test('FIX3141-1b home 缺少 leaseConfig 时兜底签约费为 ¥100（非 ¥120）', async () => {
  const { world, dir } = await mkWorld();
  try {
    const snap = await world.panelInvoke('home', 'snapshot', []);
    delete snap.leaseConfig;
    snap.farm = { ...(snap.farm || {}), leased: false, plots: [] };
    const { doc, panels } = await loadPanel('farm-fallback');
    const root = doc.createElement('div');
    const unmount = await panels.home.mount({
      root,
      initialSubTab: 'farm',
      invoke: () => Promise.resolve(snap),
      timeout: () => 0,
      clearTimeout() {},
    });
    assert.match(root.textContent, /签城郊菜地 ¥100/);
    assert.doesNotMatch(root.textContent, /签城郊菜地 ¥120/);
    if (typeof unmount === 'function') unmount();
  } finally {
    await world.stop();
    rmSync(dir, { recursive: true, force: true });
  }
});

/* ------------------------------------------------ 修复二：三期 8 类进程实时读条 ------------------------------------------------ */

test('FIX3141-2 三期全部 8 类进程产出准确 careerActivity 并渲染顶栏与三期卡片实时读条', async () => {
  const { world, dir } = await mkWorld({ dlcCareerAcademyEnabled: true });
  const nowMs = T0.getTime();
  const baseStart = nowMs - 10 * MIN;
  const baseEnd = nowMs + 20 * MIN;
  const cases = [
    {
      name: '插班考',
      setup: (c) => {
        c.school.activeSchoolExam = { kind: 'placement', major: 'craft', tier: 'hobby', startedAtMs: baseStart, endsAtMs: baseEnd, startedDay: '2026-12-26', passChance: 70 };
      },
      kind: 'dlc_career_school_exam',
      mode: 'exclusive',
      labelRe: /手作业余级插班考/,
      liveType: 'career',
    },
    {
      name: '理论课',
      setup: (c) => {
        c.school.activeClass = { enrollmentId: 'e1', major: 'craft', tier: 'basic', lessonIndex: 1, startedAtMs: baseStart, endsAtMs: baseEnd, startedDay: '2026-12-26' };
      },
      kind: 'dlc_career_class',
      mode: 'exclusive',
      labelRe: /手作启蒙班第 1 节理论课/,
      liveType: 'career',
    },
    {
      name: '实操课',
      setup: (c) => {
        c.school.activeClass = { enrollmentId: 'e1', major: 'cooking', tier: 'hobby', lessonIndex: 2, startedAtMs: baseStart, endsAtMs: baseEnd, startedDay: '2026-12-26' };
      },
      kind: 'dlc_career_class',
      mode: 'exclusive',
      labelRe: /生活烹饪班第 2 节实操课/,
      liveType: 'career',
    },
    {
      name: '毕业考',
      setup: (c) => {
        c.school.activeSchoolExam = { kind: 'graduation', major: 'writing', tier: 'professional', enrollmentId: 'e2', startedAtMs: baseStart, endsAtMs: baseEnd, startedDay: '2026-12-26', passChance: 80 };
      },
      kind: 'dlc_career_school_exam',
      mode: 'exclusive',
      labelRe: /专业文字学校毕业考/,
      liveType: 'career',
    },
    {
      name: '执业资格首考/复核/补考',
      setup: (c) => {
        c.activeExam = { examId: 'ex1', major: 'photo', level: 'mid', examKind: 'retake', startedAtMs: baseStart, endsAtMs: baseEnd, startedDay: '2026-12-26', passChance: 75, paidFee: 80, usedLegacyDiscount: false };
      },
      kind: 'dlc_career_exam',
      mode: 'exclusive',
      labelRe: /影像中级执业资格补考/,
      liveType: 'career',
    },
    {
      name: '正式班',
      setup: (c) => {
        c.activeShift = {
          shiftInstanceId: 'sh1', major: 'craft', shiftId: 'craft-typical-duty', tier: 'typical', mode: 'duty', phase: 'working',
          startedAtMs: baseStart, baseEndsAtMs: baseEnd, startedDay: '2026-12-26',
          lockedCertLevel: 'mid', lockedCertStatus: 'formal', lockedIdentity: 'skilled', viaExperienceAlt: false,
          equippedToolIds: [], materialPaid: 0, effectiveMinutes: 30, effectiveEnergyCost: 10, effectiveFatigueGain: 8,
        };
      },
      kind: 'dlc_career_shift',
      mode: 'exclusive',
      labelRe: /手作·街坊缝补服务点值守/,
      liveType: 'career',
    },
    {
      name: '值守工间休整',
      setup: (c) => {
        c.activeShift = {
          shiftInstanceId: 'sh2', major: 'craft', shiftId: 'craft-typical-duty', tier: 'typical', mode: 'duty', phase: 'duty_break',
          startedAtMs: nowMs - 100 * MIN, baseEndsAtMs: baseStart, dutyBreakEndsAtMs: baseEnd, startedDay: '2026-12-26',
          lockedCertLevel: 'mid', lockedCertStatus: 'formal', lockedIdentity: 'skilled', viaExperienceAlt: false,
          equippedToolIds: [], materialPaid: 0, effectiveMinutes: 90, effectiveEnergyCost: 10, effectiveFatigueGain: 8,
        };
      },
      kind: 'dlc_career_duty_break',
      mode: 'duty-break',
      labelRe: /手作值守工间休整/,
      liveType: 'career-break',
    },
    {
      name: '续班',
      setup: (c) => {
        c.activeShift = {
          shiftInstanceId: 'sh3', major: 'craft', shiftId: 'craft-typical-duty', tier: 'typical', mode: 'duty', phase: 'overtime',
          startedAtMs: nowMs - 120 * MIN, baseEndsAtMs: nowMs - 30 * MIN, overtimeStartedAtMs: baseStart, overtimeEndsAtMs: baseEnd, overtimeMinutesPlanned: 30, startedDay: '2026-12-26',
          lockedCertLevel: 'mid', lockedCertStatus: 'formal', lockedIdentity: 'skilled', viaExperienceAlt: false,
          equippedToolIds: [], materialPaid: 0, effectiveMinutes: 90, effectiveEnergyCost: 10, effectiveFatigueGain: 8,
        };
      },
      kind: 'dlc_career_shift',
      mode: 'exclusive',
      labelRe: /手作值守续班/,
      liveType: 'career',
    },
    {
      name: '专业兼职',
      setup: (c) => {
        c.partTime.activeOffer = {
          offerId: 'pt-photo-id', name: '证件照快修外拍单', major: 'photo', startedAtMs: baseStart, endsAtMs: baseEnd,
          pay: 65, minutes: 30, energyCost: 8, startedDay: '2026-12-26',
        };
      },
      kind: 'dlc_career_part_time',
      mode: 'exclusive',
      labelRe: /证件照快修外拍单/,
      liveType: 'career',
    },
  ];

  // 再额外校验首考与复核文案
  const examVariants = [
    { examKind: 'initial', re: /影像初级执业资格首考/, level: 'junior' },
    { examKind: 'renew', re: /影像高级执业资格复核/, level: 'senior' },
  ];

  try {
    const { doc, panels } = await loadPanel('dlc3-all');
    for (const tc of cases) {
      world.state.activity = null;
      world.state.asleep = null;
      world.state.dlcCareer = freshDlcCareerState(nowMs);
      tc.setup(world.state.dlcCareer);

      const snap = await world.panelInvoke('career', 'snapshot', []);
      const ca = snap.careerActivity;
      assert.ok(ca, `${tc.name} 必须产出 careerActivity`);
      assert.equal(ca.kind, tc.kind, tc.name);
      assert.equal(ca.mode, tc.mode, tc.name);
      assert.match(ca.label, tc.labelRe, tc.name);
      assert.equal(ca.from, new Date(baseStart).toISOString(), `${tc.name} from 必须精准`);
      assert.equal(ca.until, new Date(baseEnd).toISOString(), `${tc.name} until 必须精准`);
      assert.doesNotMatch(ca.label, FORBIDDEN);

      const root = doc.createElement('div');
      const unmount = await panels.career.mount({
        root,
        invoke: () => Promise.resolve(snap),
        timeout: () => 0,
        clearTimeout() {},
      });
      const hdrBar = findOne(root, (n) => n.attrs && n.attrs['data-live-type'] === tc.liveType);
      assert.ok(hdrBar, `${tc.name} 顶栏应渲染 data-live-type="${tc.liveType}"`);
      assert.equal(hdrBar.getAttribute('data-live-from'), ca.from);
      assert.equal(hdrBar.getAttribute('data-live-until'), ca.until);
      const cardBar = findOne(root, (n) => n.attrs && n.attrs['data-live-type'] === 'career-card');
      assert.ok(cardBar, `${tc.name} 三期卡片应渲染 data-live-type="career-card"`);
      assert.equal(cardBar.getAttribute('data-live-from'), ca.from);
      assert.equal(cardBar.getAttribute('data-live-until'), ca.until);
      assert.doesNotMatch(cardBar.textContent, FORBIDDEN);
      if (typeof unmount === 'function') unmount();
    }

    for (const ev of examVariants) {
      world.state.dlcCareer = freshDlcCareerState(nowMs);
      world.state.dlcCareer.activeExam = {
        examId: 'ex-v', major: 'photo', level: ev.level, examKind: ev.examKind,
        startedAtMs: baseStart, endsAtMs: baseEnd, startedDay: '2026-12-26',
        passChance: 75, paidFee: 80, usedLegacyDiscount: false,
      };
      const snap = await world.panelInvoke('career', 'snapshot', []);
      assert.match(snap.careerActivity.label, ev.re);
    }
  } finally {
    await world.stop();
    rmSync(dir, { recursive: true, force: true });
  }
});

test('FIX3141-3 仅靠 careerActivity 启动 bindLiveTicker（秒表推进 + 20s 同步 + 归零触发刷新）', async () => {
  const realNow = Date.now;
  let fakeNowMs = T0.getTime();
  Date.now = () => fakeNowMs;
  const { world, dir } = await mkWorld({ dlcCareerAcademyEnabled: true });
  try {
    world.state.activity = null;
    world.state.dlcCareer = freshDlcCareerState(fakeNowMs);
    world.state.dlcCareer.school.activeClass = {
      enrollmentId: 'e1', major: 'craft', tier: 'basic', lessonIndex: 1,
      startedAtMs: fakeNowMs - 10 * MIN, endsAtMs: fakeNowMs + 60 * 1000, startedDay: '2026-12-26',
    };
    const snap = await world.panelInvoke('career', 'snapshot', []);
    assert.equal(snap.activity, null);
    assert.ok(snap.careerActivity);

    const timers = createFakeTimers();
    let invokeCount = 0;
    let updatedSnap = {
      ...snap,
      snapshotAtMs: fakeNowMs + 20_000,
      careerActivity: { ...snap.careerActivity, label: '手作启蒙班第 1 节理论课' },
    };
    const { doc, panels } = await loadPanel('ticker');
    const root = doc.createElement('div');
    const unmount = await panels.career.mount({
      root,
      invoke: () => {
        invokeCount += 1;
        return Promise.resolve(invokeCount === 1 ? snap : updatedSnap);
      },
      timeout: (fn, ms) => timers.timeout(fn, ms),
      clearTimeout: (id) => timers.clearTimeout(id),
    });

    assert.equal(timers.byDelay(1000).length, 1, '无 state.activity 也必须挂起 1s 秒表');
    assert.equal(timers.byDelay(20_000).length, 1, '无 state.activity 也必须挂起 20s 同步');

    // 推进 20s：触发同步 + 秒表刷新顶栏与卡片
    fakeNowMs += 20_000;
    timers.runOnce(20_000);
    await new Promise((r) => setImmediate(r));
    assert.equal(invokeCount, 2, '20s 同步应调用 snapshot');

    timers.runOnce(1000);
    const hdrInfo = findOne(root, (n) => n.attrs && n.attrs['data-live-type'] === 'career')?.querySelector('.lf-live-info');
    const cardInfo = findOne(root, (n) => n.attrs && n.attrs['data-live-type'] === 'career-card')?.querySelector('.lf-live-info');
    assert.ok(hdrInfo && cardInfo);
    assert.match(hdrInfo.textContent, /00:40/);
    assert.match(cardInfo.textContent, /00:40/);

    // 推进到归零：触发 onFinished 自动刷新 snapshot
    fakeNowMs += 45_000;
    timers.runOnce(1000);
    await new Promise((r) => setImmediate(r));
    assert.equal(invokeCount, 3, '归零后应自动拉取最新快照');

    if (typeof unmount === 'function') unmount();
  } finally {
    Date.now = realNow;
    await world.stop();
    rmSync(dir, { recursive: true, force: true });
  }
});

test('FIX3141-4 duty_break 与进食活动并发双条共存，且 life-public.json 保持 pub.activity === null', async () => {
  const { world, dir } = await mkWorld({ dlcCareerAcademyEnabled: true });
  const nowMs = T0.getTime();
  try {
    world.state.money.ownCash = 500;
    world.state.money.cash = 500;
    world.state.vitals.energy = 100;
    world.state.dlcCareer = freshDlcCareerState(nowMs);
    world.state.dlcCareer.certs.craft = {
      status: 'formal', level: 'mid', obtainedAtMs: nowMs - DAY, expiresAtMs: nowMs + 20 * DAY, retakesLeft: 0,
    };
    const started = startCareerShift(world.state, 'craft', 'craft-typical-duty', T0);
    assert.equal(started.ok, true, started.reason);
    const baseEnd = world.state.dlcCareer.activeShift.baseEndsAtMs;
    // 故意延迟 12 分钟结算，验证 duty_break 租约起点锚定 baseEndsAtMs 而非 nowMs
    const delayed = new Date(baseEnd + 12 * MIN);
    settleDlcCareerAt(world.state, delayed, { rng: () => 0.5 });
    assert.equal(world.state.dlcCareer.activeShift.phase, 'duty_break');
    assert.equal(world.state.busyLease?.kind, 'dlc_career_duty_break');
    assert.equal(world.state.busyLease?.startedAt, new Date(baseEnd).toISOString(), 'duty_break 租约起点应为 baseEndsAtMs');

    // 先检查纯 duty_break 广播：life-public.json 的 activity 必须保持 null
    world.emitLifeBroadcast(delayed);
    const pub = JSON.parse(readFileSync(join(dir, 'life-public.json'), 'utf8'));
    assert.equal(pub.activity, null);
    assert.equal(pub.busyLease?.mode, 'duty-break');

    // 再叠加短活动（吃饭）：顶栏同时渲染 act 与 career-break 双条
    world.state.activity = {
      id: 'eat', kind: 'life', label: '吃热饭', from: delayed.toISOString(), until: new Date(delayed.getTime() + 15 * MIN).toISOString(),
    };
    const snap = await world.panelInvoke('career', 'snapshot', []);
    assert.ok(snap.activity, '短活动必须保留');
    assert.equal(snap.careerActivity?.mode, 'duty-break');

    const { doc, panels } = await loadPanel('dual-bar');
    const root = doc.createElement('div');
    const unmount = await panels.career.mount({
      root,
      invoke: () => Promise.resolve(snap),
      timeout: () => 0,
      clearTimeout() {},
    });
    const actBar = findOne(root, (n) => n.attrs && n.attrs['data-live-type'] === 'act');
    const brkBar = findOne(root, (n) => n.attrs && n.attrs['data-live-type'] === 'career-break');
    assert.ok(actBar, '短活动主条必须保留');
    assert.ok(brkBar, '工间休整轻量条必须并存');
    assert.match(actBar.textContent, /吃热饭/);
    assert.match(brkBar.textContent, /工间休整中/);
    if (typeof unmount === 'function') unmount();
  } finally {
    await world.stop();
    rmSync(dir, { recursive: true, force: true });
  }
});

test('FIX3141-5 关停态 careerActivity 为 null，重开顺延 30 分钟后课程与学校考 startedAtMs 同步顺延且租约准确', async () => {
  const { world, dir } = await mkWorld({ dlcCareerAcademyEnabled: true });
  const nowMs = T0.getTime();
  try {
    // 1) activeClass 顺延
    const c = world.state.dlcCareer = freshDlcCareerState(nowMs);
    const origStart = nowMs - 10 * MIN;
    const origEnd = nowMs + 20 * MIN;
    c.school.activeClass = {
      enrollmentId: 'e1', major: 'craft', tier: 'basic', lessonIndex: 1,
      startedAtMs: origStart, endsAtMs: origEnd, startedDay: '2026-12-26',
    };
    c.school.activeSchoolExam = {
      kind: 'placement', major: 'craft', tier: 'hobby',
      startedAtMs: origStart, endsAtMs: origEnd, startedDay: '2026-12-26', passChance: 70,
    };
    pauseDlcCareerTimers(world.state, nowMs);
    const pausedSnap = await world.panelInvoke('career', 'snapshot', []);
    assert.equal(pausedSnap.careerActivity, null, '停表暂停态 careerActivity 必须为 null');
    const pausedShiftCard = (pausedSnap.uiV2?.modSlotCards || []).find((x) => x.modId === 'dlc_career_shift');
    assert.ok(pausedShiftCard);
    const pausedProgressKv = pausedShiftCard.blocks.flatMap((b) => (b.type === 'kv' ? b.items : [])).find((it) => it.label === '当前进度');
    assert.equal(pausedProgressKv?.value, '已暂停', '停表暂停态 KV 当前进度应显示已暂停');

    resumeDlcCareerTimers(world.state, nowMs + 30 * MIN);
    assert.equal(c.school.activeClass.startedAtMs, origStart + 30 * MIN);
    assert.equal(c.school.activeClass.endsAtMs, origEnd + 30 * MIN);
    assert.equal(c.school.activeSchoolExam.startedAtMs, origStart + 30 * MIN);
    assert.equal(c.school.activeSchoolExam.endsAtMs, origEnd + 30 * MIN);

    // 2) duty_break 与 overtime 与 activeExam 恢复租约 label 与 startedAt 精准
    const sBreak = {
      busyLease: null,
      dlcCareer: freshDlcCareerState(nowMs),
    };
    sBreak.dlcCareer.activeShift = {
      shiftInstanceId: 'sb', major: 'craft', shiftId: 'craft-typical-duty', tier: 'typical', mode: 'duty', phase: 'duty_break',
      startedAtMs: nowMs - 90 * MIN, baseEndsAtMs: nowMs - 10 * MIN, dutyBreakEndsAtMs: nowMs + 50 * MIN, startedDay: '2026-12-26',
      lockedCertLevel: 'mid', lockedCertStatus: 'formal', lockedIdentity: 'skilled', viaExperienceAlt: false,
      equippedToolIds: [], materialPaid: 0, effectiveMinutes: 80, effectiveEnergyCost: 10, effectiveFatigueGain: 8,
    };
    pauseDlcCareerTimers(sBreak, nowMs);
    resumeDlcCareerTimers(sBreak, nowMs + 30 * MIN);
    assert.equal(sBreak.busyLease?.label, '手作值守工间休整');
    assert.equal(sBreak.busyLease?.startedAt, new Date(nowMs - 10 * MIN + 30 * MIN).toISOString());

    const sOt = {
      busyLease: null,
      dlcCareer: freshDlcCareerState(nowMs),
    };
    sOt.dlcCareer.activeShift = {
      shiftInstanceId: 'so', major: 'craft', shiftId: 'craft-typical-duty', tier: 'typical', mode: 'duty', phase: 'overtime',
      startedAtMs: nowMs - 120 * MIN, baseEndsAtMs: nowMs - 40 * MIN, overtimeStartedAtMs: nowMs - 10 * MIN, overtimeEndsAtMs: nowMs + 40 * MIN, overtimeMinutesPlanned: 50, startedDay: '2026-12-26',
      lockedCertLevel: 'mid', lockedCertStatus: 'formal', lockedIdentity: 'skilled', viaExperienceAlt: false,
      equippedToolIds: [], materialPaid: 0, effectiveMinutes: 80, effectiveEnergyCost: 10, effectiveFatigueGain: 8,
    };
    pauseDlcCareerTimers(sOt, nowMs);
    resumeDlcCareerTimers(sOt, nowMs + 30 * MIN);
    assert.equal(sOt.busyLease?.label, '手作值守续班');
    assert.equal(sOt.busyLease?.startedAt, new Date(nowMs - 10 * MIN + 30 * MIN).toISOString());

    const sExam = {
      busyLease: null,
      dlcCareer: freshDlcCareerState(nowMs),
    };
    sExam.dlcCareer.activeExam = {
      examId: 'se', major: 'photo', level: 'senior', examKind: 'renew',
      startedAtMs: nowMs - 5 * MIN, endsAtMs: nowMs + 25 * MIN, startedDay: '2026-12-26',
      passChance: 80, paidFee: 100, usedLegacyDiscount: false,
    };
    pauseDlcCareerTimers(sExam, nowMs);
    resumeDlcCareerTimers(sExam, nowMs + 30 * MIN);
    assert.equal(sExam.busyLease?.label, '影像高级执业资格复核');
    assert.equal(sExam.busyLease?.startedAt, new Date(nowMs - 5 * MIN + 30 * MIN).toISOString());

    // 3) 关闭开关时 careerActivity 必为 null
    const { world: offWorld, dir: offDir } = await mkWorld({ dlcCareerAcademyEnabled: false });
    try {
      const offSnap = await offWorld.panelInvoke('career', 'snapshot', []);
      assert.equal(offSnap.careerActivity, null);
    } finally {
      await offWorld.stop();
      rmSync(offDir, { recursive: true, force: true });
    }
  } finally {
    await world.stop();
    rmSync(dir, { recursive: true, force: true });
  }
});

test('FIX3141-7 20s 同步变更 careerActivity 触发完整重绘（working→duty_break 与 working→null）', async () => {
  const realNow = Date.now;
  let fakeNowMs = T0.getTime();
  Date.now = () => fakeNowMs;
  const { world, dir } = await mkWorld({ dlcCareerAcademyEnabled: true });
  try {
    const baseStart = fakeNowMs - 10 * MIN;
    const baseEnd = fakeNowMs + 20 * MIN;
    const breakEnd = fakeNowMs + 50 * MIN;

    // 场景 A：working -> duty_break
    world.state.activity = null;
    world.state.dlcCareer = freshDlcCareerState(fakeNowMs);
    world.state.dlcCareer.activeShift = {
      shiftInstanceId: 'sh-sync-a', major: 'craft', shiftId: 'craft-typical-duty', tier: 'typical', mode: 'duty', phase: 'working',
      startedAtMs: baseStart, baseEndsAtMs: baseEnd, startedDay: '2026-12-26',
      lockedCertLevel: 'mid', lockedCertStatus: 'formal', lockedIdentity: 'skilled', viaExperienceAlt: false,
      equippedToolIds: [], materialPaid: 0, effectiveMinutes: 30, effectiveEnergyCost: 10, effectiveFatigueGain: 8,
    };
    const workingSnap = await world.panelInvoke('career', 'snapshot', []);
    world.state.dlcCareer.activeShift.phase = 'duty_break';
    world.state.dlcCareer.activeShift.baseEndsAtMs = fakeNowMs + 10_000;
    world.state.dlcCareer.activeShift.dutyBreakEndsAtMs = breakEnd;
    const breakSnap = await world.panelInvoke('career', 'snapshot', []);
    assert.equal(workingSnap.careerActivity?.mode, 'exclusive');
    assert.equal(breakSnap.careerActivity?.mode, 'duty-break');

    const timersA = createFakeTimers();
    let callsA = 0;
    const workingSnapA = structuredClone(workingSnap);
    const { doc: docA, panels: panelsA } = await loadPanel('sync-switch');
    const rootA = docA.createElement('div');
    const unmountA = await panelsA.career.mount({
      root: rootA,
      invoke: () => {
        callsA += 1;
        return Promise.resolve(callsA === 1 ? workingSnapA : breakSnap);
      },
      timeout: (fn, ms) => timersA.timeout(fn, ms),
      clearTimeout: (id) => timersA.clearTimeout(id),
    });
    assert.ok(findOne(rootA, (n) => n.attrs && n.attrs['data-live-type'] === 'career'), '初始应渲染 career 独占条');
    assert.equal(findOne(rootA, (n) => n.attrs && n.attrs['data-live-type'] === 'career-break'), null);

    fakeNowMs += 20_000;
    timersA.runOnce(20_000);
    await new Promise((r) => setImmediate(r));
    await new Promise((r) => setImmediate(r));
    assert.equal(callsA, 3, '同步返回切换后应仅补拉 1 次完整重绘，无风暴');
    assert.equal(findOne(rootA, (n) => n.attrs && n.attrs['data-live-type'] === 'career'), null, '重绘后旧 career 条必须消失');
    assert.ok(findOne(rootA, (n) => n.attrs && n.attrs['data-live-type'] === 'career-break'), '重绘后新 career-break 条必须出现');
    const cardA = findOne(rootA, (n) => n.attrs && n.attrs['data-live-type'] === 'career-card');
    assert.ok(cardA && cardA.getAttribute('data-live-mode') === 'duty-break', '三期卡片也应切到 duty-break');
    assert.equal(timersA.byDelay(1000).length, 1, '新 duty_break 活动应重新挂起 1s 秒表');
    assert.equal(timersA.byDelay(20_000).length, 1, '新 duty_break 活动应重新挂起 20s 同步');
    if (typeof unmountA === 'function') unmountA();

    // 场景 B：working -> null（提前取消/结束）
    world.state.dlcCareer.activeShift = null;
    const idleSnap = await world.panelInvoke('career', 'snapshot', []);
    assert.equal(idleSnap.careerActivity, null);

    const timersB = createFakeTimers();
    let callsB = 0;
    const workingSnapB = structuredClone(workingSnap);
    const { doc: docB, panels: panelsB } = await loadPanel('sync-cancel');
    const rootB = docB.createElement('div');
    const unmountB = await panelsB.career.mount({
      root: rootB,
      invoke: () => {
        callsB += 1;
        return Promise.resolve(callsB === 1 ? workingSnapB : idleSnap);
      },
      timeout: (fn, ms) => timersB.timeout(fn, ms),
      clearTimeout: (id) => timersB.clearTimeout(id),
    });
    assert.ok(findOne(rootB, (n) => n.attrs && n.attrs['data-live-type'] === 'career'));
    assert.ok(findOne(rootB, (n) => n.attrs && n.attrs['data-live-type'] === 'career-card'));

    fakeNowMs += 20_000;
    timersB.runOnce(20_000);
    await new Promise((r) => setImmediate(r));
    await new Promise((r) => setImmediate(r));
    assert.equal(callsB, 3, '提前取消后仅触发 1 次重绘刷新，无额外请求风暴');
    assert.equal(findOne(rootB, (n) => n.attrs && n.attrs['data-live-type'] === 'career'), null, '顶栏旧 career 条必须彻底消失');
    assert.equal(findOne(rootB, (n) => n.attrs && n.attrs['data-live-type'] === 'career-card'), null, '卡片旧 career-card 条必须彻底消失');
    assert.equal(timersB.byDelay(1000).length, 0, '归零/取消后 1s 秒表必须停表');
    // 3.17.0（f1e2caa）：停留在职业页时，空闲与折叠工单统一复用 1 只 20s 低频本地核对计时器，不另启多份轮询。
    assert.equal(timersB.byDelay(20_000).length, 1, '归零/取消后在职业页复用 1 只 20s 低频本地核对计时器');
    const folds = rootB.querySelectorAll('.lf-shift-list');
    assert.equal(folds.length, 4);
    for (const [index, open] of [[0, true], [1, true], [0, false], [1, false]]) {
      folds[index].open = open;
      folds[index].dispatch('toggle');
      assert.equal(timersB.byDelay(20_000).length, 1, '展开或收起工单均仅复用 1 只 20s 只读刷新计时器');
      assert.equal(timersB.byDelay(1000).length, 0, '空闲展开不启动活动秒表');
    }
    if (typeof unmountB === 'function') unmountB();
    assert.equal(timersB.byDelay(20_000).length, 0, '卸载职业页后 20s 同步计时器必须彻底回收');
  } finally {
    Date.now = realNow;
    await world.stop();
    rmSync(dir, { recursive: true, force: true });
  }
});

test('FIX3141-6 旧流程对照：做菜/旧工作/睡眠读条零回归', async () => {
  const { world, dir } = await mkWorld();
  try {
    const { doc, panels } = await loadPanel('legacy');
    const nowMs = T0.getTime();
    const base = await world.panelInvoke('now', 'snapshot', []);

    // 睡眠
    const sSnap = {
      ...base,
      careerActivity: null,
      activity: null,
      asleep: { from: new Date(nowMs - 3600_000).toISOString(), until: new Date(nowMs + 3600_000).toISOString(), hoursLeft: 1, progress: 0.5, energyAtWake: 95 },
    };
    let root = doc.createElement('div');
    let unmount = await panels.now.mount({ root, invoke: () => Promise.resolve(sSnap), timeout: () => 0, clearTimeout() {} });
    assert.ok(findOne(root, (n) => n.attrs && n.attrs['data-live-type'] === 'sleep'));
    assert.equal(findOne(root, (n) => n.attrs && n.attrs['data-live-type'] === 'career'), null);
    if (typeof unmount === 'function') unmount();

    // 做菜 / 旧工作
    const aSnap = {
      ...base,
      careerActivity: null,
      asleep: null,
      activity: { id: 'cook', kind: 'life', label: '做西红柿炒蛋', from: new Date(nowMs - 5 * MIN).toISOString(), until: new Date(nowMs + 10 * MIN).toISOString(), minutesLeft: 10, progress: 0.33 },
    };
    root = doc.createElement('div');
    unmount = await panels.now.mount({ root, invoke: () => Promise.resolve(aSnap), timeout: () => 0, clearTimeout() {} });
    const aBar = findOne(root, (n) => n.attrs && n.attrs['data-live-type'] === 'act');
    assert.ok(aBar);
    assert.match(aBar.textContent, /做西红柿炒蛋/);
    assert.equal(findOne(root, (n) => n.attrs && n.attrs['data-live-type'] === 'career'), null);
    if (typeof unmount === 'function') unmount();
  } finally {
    await world.stop();
    rmSync(dir, { recursive: true, force: true });
  }
});
