/**
 * 轨道二单测：零算力「闲暇好奇心心跳」引擎
 * 覆盖：配置默认值、三道本地门控、当地时区跨日与夜间静默、usage.jsonl 损坏行/多币种/预算熔断、
 * Shadow 模式落盘且零唤醒、Active 模式 delivered 结算与实例 UUID 防串号、闲暇自主消费护栏与面板纯中文只读展示。
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { assertConversationOnly, frameRows } from './fixtures/curiosity-input.mjs';
import { mkdtempSync, readFileSync, rmSync, utimesSync, writeFileSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { LIFE_DEFAULTS, lifeConfigGroups } from '../src/config.ts';
import {
  MAX_USAGE_TAIL_BYTES,
  clearLocalUsageCache,
  computeComfortScore,
  evaluateCuriosityHeartbeat,
  evaluateCuriositySpendGuardrail,
  freshCuriosityHeartbeatState,
  normalizeCuriosityConfig,
  readLocalDailyUsageUsd,
} from '../src/curiosity-heartbeat.ts';
import { LifeWorld } from '../src/world.ts';
import { freshState, normalize } from '../src/state.ts';

function makeDom() {
  class Node {
    constructor(tag = 'div') {
      this.tagName = String(tag).toUpperCase();
      this.children = [];
      this.parentNode = null;
      this.attrs = {};
      this.style = { cssText: '' };
      this.className = '';
      this.id = '';
      this.hidden = false;
      this.disabled = false;
      this.value = '';
      this.selected = false;
      this._text = '';
      this.listeners = {};
      this.ownerDocument = null;
      this.classList = { add() {}, remove() {}, toggle() {}, contains: () => false };
    }
    setAttribute(k, v) { this.attrs[k] = String(v); if (k === 'id') this.id = String(v); }
    getAttribute(k) { return this.attrs[k] ?? null; }
    removeAttribute(k) { delete this.attrs[k]; }
    append(...nodes) {
      for (const n of nodes) {
        if (n === null || n === undefined) continue;
        if (typeof n === 'string' || typeof n === 'number') {
          const t = new Node('#text');
          t._text = String(n);
          this.children.push(t);
        } else {
          n.parentNode = this;
          this.children.push(n);
        }
      }
    }
    prepend(...nodes) { this.children.unshift(...nodes); }
    addEventListener(ev, fn) { (this.listeners[ev] ??= []).push(fn); }
    removeEventListener(ev, fn) { this.listeners[ev] = (this.listeners[ev] || []).filter((f) => f !== fn); }
    click() { for (const fn of this.listeners.click || []) fn({ target: this, stopPropagation() {}, preventDefault() {} }); }
    focus() { if (this.ownerDocument) this.ownerDocument.activeElement = this; }
    remove() {
      if (!this.parentNode) return;
      this.parentNode.children = this.parentNode.children.filter((c) => c !== this);
      this.parentNode = null;
    }
    get textContent() { return this.tagName === '#TEXT' ? this._text : this.children.map((c) => c.textContent).join(''); }
    set textContent(v) { this.children = []; this._text = String(v ?? ''); if (this.tagName !== '#TEXT') this.append(this._text); }
    get innerHTML() { return this.textContent; }
    set innerHTML(v) { this.children = []; this._text = ''; if (v) this.append(String(v)); }
    querySelector(sel) {
      const m = /^\[([a-z0-9_-]+)=["']?([^"'\]]+)["']?\]$/i.exec(String(sel || '').trim());
      if (!m) return null;
      const walk = (n) => {
        if (n.attrs && n.attrs[m[1]] === m[2]) return n;
        for (const c of n.children || []) { const r = walk(c); if (r) return r; }
        return null;
      };
      return walk(this);
    }
  }
  const doc = {
    head: new Node('head'),
    body: new Node('body'),
    activeElement: null,
    listeners: {},
    createElement(tag) { const n = new Node(tag); n.ownerDocument = doc; return n; },
    getElementById(id) {
      const walk = (n) => (n.id === id ? n : (n.children || []).map(walk).find(Boolean) || null);
      return walk(doc.head) || walk(doc.body);
    },
    addEventListener(ev, fn) { (doc.listeners[ev] ??= []).push(fn); },
    removeEventListener(ev, fn) { this.listeners[ev] = (this.listeners[ev] || []).filter((f) => f !== fn); },
  };
  return { doc };
}

const findAll = (root, pred, out = []) => {
  if (!root) return out;
  if (pred(root)) out.push(root);
  for (const c of root.children || []) findAll(c, pred, out);
  return out;
};
const findOne = (root, pred) => findAll(root, pred)[0] ?? null;

function baseEvalInput(overrides = {}) {
  const now = new Date('2026-12-27T14:30:00+08:00');
  return {
    now,
    localMoment: { dateKey: '2026-12-27', hour: 14, minute: 30, dayPartLabel: '午后', tzOffsetMin: 480 },
    cityName: '兰州',
    weatherSky: '晴',
    phase: 'home',
    asleep: false,
    busy: false,
    sick: false,
    lastInteractionMs: now.getTime() - 30 * 60_000,
    vitals: { food: 80, energy: 82, clean: 78, fun: 55, social: 58 },
    wants: [{ id: 'w1', what: '画一套黄河铁桥水彩明信片', since: new Date(now.getTime() - 8 * 3_600_000).toISOString(), kind: 'thing' }],
    watches: [],
    asks: [],
    skills: { cooking: 20 },
    upcomingFestival: { id: 'new_years_eve', name: '跨年夜', daysLeft: 4, recipeCount: 3 },
    localSpecialtyCount: 8,
    marketOpenCount: 0,
    state: freshCuriosityHeartbeatState('2026-12-27'),
    config: normalizeCuriosityConfig({ curiosityHeartbeatMode: 'active' }),
    dailyUsageUsd: 0.05,
    ...overrides,
  };
}

test('2.1 配置默认值与三道本地零算力门控（静默时段/互动避让/舒适度硬底线/主题24h冷却）', () => {
  const defs = LIFE_DEFAULTS();
  assert.equal(defs.curiosityHeartbeatMode, 'shadow');
  assert.equal(defs.curiosityDailyCap, 6);
  assert.equal(defs.curiosityDailyBudgetUsd, 0.35);
  assert.equal(defs.curiositySingleSpendCap, 30);

  const schemaProps = lifeConfigGroups()[0].schema.properties;
  assert.ok(schemaProps['worlds.life.curiosityHeartbeatMode']);
  assert.deepEqual(schemaProps['worlds.life.curiosityHeartbeatMode'].enum, ['off', 'shadow', 'active']);

  // 闸门 1：当地夜间 23:00–08:00（即使 UTC 是白天也不触发）
  const nightRes = evaluateCuriosityHeartbeat(baseEvalInput({
    localMoment: { dateKey: '2026-12-27', hour: 23, minute: 15, dayPartLabel: '深夜', tzOffsetMin: 480 },
  }));
  assert.equal(nightRes.code, 'HEARTBEAT_SILENT');
  assert.match(nightRes.reason, /23:00–08:00/);

  const earlyRes = evaluateCuriosityHeartbeat(baseEvalInput({
    localMoment: { dateKey: '2026-12-27', hour: 7, minute: 59, dayPartLabel: '清晨', tzOffsetMin: 480 },
  }));
  assert.equal(earlyRes.code, 'HEARTBEAT_SILENT');

  // 闸门 1：睡眠/生病/忙碌/在途/互动 <10 分钟一律静默
  for (const patch of [
    { asleep: true },
    { sick: true },
    { busy: true },
    { phase: 'traveling' },
    { lastInteractionMs: new Date('2026-12-27T14:30:00+08:00').getTime() - 5 * 60_000 },
  ]) {
    const r = evaluateCuriosityHeartbeat(baseEvalInput(patch));
    assert.equal(r.code, 'HEARTBEAT_SILENT');
  }

  // 闸门 2：生存硬底线任一不足强制 G_comfort = 0
  assert.equal(computeComfortScore({ food: 39, energy: 90, clean: 90 }), 0);
  assert.equal(computeComfortScore({ food: 90, energy: 44, clean: 90 }), 0);
  assert.equal(computeComfortScore({ food: 90, energy: 90, clean: 39 }), 0);
  const lowComfort = evaluateCuriosityHeartbeat(baseEvalInput({
    vitals: { food: 40, energy: 45, clean: 40, fun: 55, social: 55 },
  }));
  assert.equal(lowComfort.code, 'HEARTBEAT_SILENT');
  assert.ok(lowComfort.comfortScore > 0 && lowComfort.comfortScore < 0.60);

  // 闸门 3：全部条件满足 → ACTIVE_READY，且正文无命令式语与打分模板
  const okRes = evaluateCuriosityHeartbeat(baseEvalInput());
  assert.equal(okRes.code, 'ACTIVE_READY');
  assert.ok(okRes.comfortScore >= 0.60);
  assert.ok(okRes.curiosityScore >= 0.58);
  assert.ok(okRes.observation && okRes.observation.includes('兰州'));
  assert.doesNotMatch(okRes.observation, /她|芦花塘|🪙|必须|快去|立刻|G_comfort|C_score|\d+\.\d{2}/);

  // 闸门 3：24 小时主题防重冷却
  const stCooled = freshCuriosityHeartbeatState('2026-12-27');
  stCooled.topicCooldowns[okRes.topicKey] = new Date('2026-12-27T14:30:00+08:00').getTime() + 12 * 3_600_000;
  const secondRes = evaluateCuriosityHeartbeat(baseEvalInput({
    state: stCooled,
    upcomingFestival: null,
    localSpecialtyCount: 0,
    skills: { cooking: 10, photo: 10, writing: 10, craft: 10, labor: 10, social: 10, admin: 10, driving: 10, arts: 10 },
    vitals: { food: 80, energy: 82, clean: 78, fun: 90, social: 90 },
  }));
  assert.equal(secondRes.code, 'HEARTBEAT_SILENT');
  assert.match(secondRes.reason, /24 小时冷却/);
});

test('2.2 usage.jsonl 只读日预算解析（兼容缺失/损坏行/多币种/当地时区跨日）与熔断', () => {
  const dir = mkdtempSync(join(tmpdir(), 'life-t2-usage-'));
  try {
    // 缺失文件不抛异常
    const missing = readLocalDailyUsageUsd(dir, '2026-12-27', 480);
    assert.equal(missing.fileExists, false);
    assert.equal(missing.spentUsd, 0);

    // 写入损坏行、多币种、跨时区时间点：
    // 2026-12-26T17:00:00Z 在东八区(+480) 已是 2026-12-27 01:00，必须计入 2026-12-27！
    // 2026-12-26T15:30:00Z 在东八区(+480) 仍是 2026-12-26 23:30，不计入 2026-12-27！
    writeFileSync(join(dir, 'usage.jsonl'), [
      '{broken json line',
      '',
      JSON.stringify({ ts: '2026-12-26T15:30:00Z', costUsd: 0.99 }),
      JSON.stringify({ ts: '2026-12-26T17:00:00Z', costUsd: 0.15 }),
      JSON.stringify({ ts: '2026-12-27T05:00:00Z', cost: 1.44, currency: 'CNY' }), // 1.44 / 7.2 = 0.20 USD
      JSON.stringify({ ts: '2026-12-27T06:00:00Z', amount: 0.05, currency: 'EUR' }), // 0.05 * 1.08 = 0.054 USD
    ].join('\n'), 'utf8');

    const parsed = readLocalDailyUsageUsd(dir, '2026-12-27', 480);
    assert.equal(parsed.fileExists, true);
    assert.equal(parsed.parseErrors, 1);
    assert.equal(parsed.records, 3);
    assert.ok(Math.abs(parsed.spentUsd - 0.404) < 0.001, `应合计 0.404 USD，实际 ${parsed.spentUsd}`);

    const paused = evaluateCuriosityHeartbeat(baseEvalInput({
      dailyUsageUsd: parsed.spentUsd,
      config: normalizeCuriosityConfig({ curiosityHeartbeatMode: 'active', curiosityDailyBudgetUsd: 0.35 }),
    }));
    assert.equal(paused.code, 'BUDGET_PAUSED');
    assert.match(paused.reason, /预算上限/);

    // 预算设为 0 表示不限制
    const unlimited = evaluateCuriosityHeartbeat(baseEvalInput({
      dailyUsageUsd: 9.99,
      config: normalizeCuriosityConfig({ curiosityHeartbeatMode: 'active', curiosityDailyBudgetUsd: 0 }),
    }));
    assert.equal(unlimited.code, 'ACTIVE_READY');

    // P1-2：新增保守折算币种（KRW/HKD）与未知非美元币种（XYZ/ZZZ）跳过防误熔断
    clearLocalUsageCache();
    writeFileSync(join(dir, 'usage.jsonl'), [
      JSON.stringify({ ts: '2026-12-27T04:00:00Z', cost: 135, currency: 'KRW' }), // 135 / 1350 = 0.10 USD
      JSON.stringify({ ts: '2026-12-27T04:10:00Z', amount: 0.78, currency: 'HKD' }), // 0.78 / 7.8 = 0.10 USD
      JSON.stringify({ ts: '2026-12-27T04:20:00Z', cost: 999, currency: 'XYZ' }), // 未知币种：跳过，绝不按 1:1 误算
      JSON.stringify({ ts: '2026-12-27T04:30:00Z', cost: { total: 500, currency: 'ZZZ' } }), // 嵌套未知币种：跳过
    ].join('\n'), 'utf8');
    const curParsed = readLocalDailyUsageUsd(dir, '2026-12-27', 480);
    assert.equal(curParsed.records, 2);
    assert.equal(curParsed.unknownCurrencyLines, 2, '两条未知币种必须计数跳过');
    assert.ok(Math.abs(curParsed.spentUsd - 0.20) < 0.001, `KRW+HKD 应折算为 0.20 USD，实际 ${curParsed.spentUsd}`);
    const notPaused = evaluateCuriosityHeartbeat(baseEvalInput({
      dailyUsageUsd: curParsed.spentUsd,
      config: normalizeCuriosityConfig({ curiosityHeartbeatMode: 'active', curiosityDailyBudgetUsd: 0.35 }),
    }));
    assert.equal(notPaused.code, 'ACTIVE_READY', '未知币种不得触发误熔断');

    // P2-2：缓存命中一致性 + 文件更新自动失效 + >2MiB 大文件尾读保护
    const curCached = readLocalDailyUsageUsd(dir, '2026-12-27', 480);
    assert.equal(curCached.fromCache, true, '同 mtime+size 二次读取应命中缓存');
    assert.equal(curCached.spentUsd, curParsed.spentUsd);

    const bigPaddingLine = `${JSON.stringify({ ts: '2026-12-20T01:00:00Z', costUsd: 0.01, pad: 'x'.repeat(1800) })}\n`;
    const repeatCount = Math.ceil((MAX_USAGE_TAIL_BYTES + 200_000) / bigPaddingLine.length);
    const tailLine = `${JSON.stringify({ ts: '2026-12-27T08:00:00Z', costUsd: 0.1234 })}\n`;
    writeFileSync(join(dir, 'usage.jsonl'), bigPaddingLine.repeat(repeatCount) + tailLine, 'utf8');
    const bigParsed = readLocalDailyUsageUsd(dir, '2026-12-27', 480);
    assert.equal(bigParsed.fromCache, false, '文件变更后缓存应失效');
    assert.equal(bigParsed.tailTruncated, true, '超过 2 MiB 时应走尾读保护');
    assert.equal(bigParsed.records, 1);
    assert.ok(Math.abs(bigParsed.spentUsd - 0.1234) < 0.0001, `大文件尾部记录应准确解析为 0.1234，实际 ${bigParsed.spentUsd}`);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('2.3 Shadow 模式落盘零唤醒 + Active 模式 delivered 结算、discarded 不扣额与实例 UUID 防串号', async () => {
  const dirShadow = mkdtempSync(join(tmpdir(), 'life-t2-shadow-'));
  try {
    let clock = new Date('2026-12-27T14:30:00+08:00');
    const deferredCalls = [];
    const pushedCalls = [];
    const host = {
      log: { trace() {}, debug() {}, info() {}, warn() {}, error() {} },
      store: {},
      drainPendingEvents: async () => [],
      pushEvent: async (e) => { pushedCalls.push(e); return e; },
      pushDeferred: (item, opts) => { deferredCalls.push({ item, opts }); },
    };
    const world = new LifeWorld({
      cfg: { ...LIFE_DEFAULTS(), enabled: true, weatherMode: 'builtin', curiosityHeartbeatMode: 'shadow' },
      dataDir: dirShadow,
      botName: '大肥鱼',
      now: () => clock,
    });
    await world.start(host);
    world.state.vitals = { food: 82, energy: 85, clean: 80, fun: 52, social: 55 };
    world.state.wants = [{ id: 'w-sh', what: '整理一本民谣和弦手账', scale: 'small', kind: 'thing', since: new Date(clock.getTime() - 9 * 3_600_000).toISOString(), note: '' }];
    // 跳过当日打工提醒，聚焦测试好奇心心跳
    world.state.job.lastAt = '2026-12-27';
    await world.tick();

    const curioDeferred = deferredCalls.filter((x) => x.item.type === 'life.curiosity');
    assert.equal(curioDeferred.length, 0, 'Shadow 模式严禁调用 pushDeferred 唤醒模型');
    assert.equal(pushedCalls.filter((x) => x.type === 'life.curiosity').length, 0);
    const shadowFile = join(dirShadow, 'curiosity-shadow.jsonl');
    assert.equal(existsSync(shadowFile), true, 'Shadow 模式命中应落盘 curiosity-shadow.jsonl');
    const rec = JSON.parse(readFileSync(shadowFile, 'utf8').trim().split('\n')[0]);
    assert.equal(rec.localDateKey, '2026-12-27');
    assert.equal(rec.decision, 'shadow_hit');
    assert.ok(rec.comfortScore >= 0.60 && rec.curiosityScore >= 0.58);
    assert.equal(world.state.curiosityHeartbeat?.shadowHitsToday, 1);
    assert.equal(world.state.curiosityHeartbeat?.deliveredToday, 0);
    await world.stop();
  } finally {
    rmSync(dirShadow, { recursive: true, force: true });
  }

  // Active 模式：debounce 投递、discarded 不扣次、错实例 UUID 不串号、真 delivered 提交次数与冷却
  const dirActive = mkdtempSync(join(tmpdir(), 'life-t2-active-'));
  try {
    let clock = new Date('2026-12-27T15:00:00+08:00');
    const deferredCalls = [];
    const host = {
      log: { trace() {}, debug() {}, info() {}, warn() {}, error() {} },
      store: {},
      drainPendingEvents: async () => [],
      pushEvent: async (e) => e,
      pushDeferred: (item, opts) => {
        const rendered = item.render();
        deferredCalls.push({ item, opts, rendered });
      },
    };
    const world = new LifeWorld({
      cfg: { ...LIFE_DEFAULTS(), enabled: true, weatherMode: 'builtin', curiosityHeartbeatMode: 'active', curiosityDailyCap: 2 },
      dataDir: dirActive,
      botName: '大肥鱼',
      now: () => clock,
    });
    await world.start(host);
    world.state.vitals = { food: 82, energy: 85, clean: 80, fun: 52, social: 55 };
    world.state.job.lastAt = '2026-12-27';
    world.state.wants = [{ id: 'w-act', what: '去河边拍一组冬日剪影', scale: 'small', kind: 'thing', since: new Date(clock.getTime() - 10 * 3_600_000).toISOString(), note: '' }];

    await world.tick();
    const c1 = deferredCalls.find((x) => x.item.type === 'life.curiosity');
    assert.ok(c1, 'Active 模式应通过 pushDeferred 入队 life.curiosity');
    assert.equal(c1.opts.trigger, 'debounce');
    assert.match(c1.item.senderKey, /^life\.curiosity:2026-12-27:/);
    assert.ok(c1.item.meta?.lifeInstanceId, 'meta 必须绑定实例 UUID');
    assert.ok(c1.rendered?.text && !/她|芦花塘|🪙|必须|快去/.test(c1.rendered.text));

    // 尚未收到 delivered 前，绝不提前提交计数或冷却
    assert.equal(world.state.curiosityHeartbeat?.deliveredToday ?? 0, 0);
    assert.equal(Object.keys(world.state.curiosityHeartbeat?.topicCooldowns ?? {}).length, 0);

    // 伪造其他实例 UUID 回执 → 忽略，不提交
    world.onEventsSettled([{
      type: 'life.curiosity',
      cursor: 101,
      meta: { ...c1.item.meta, lifeInstanceId: 'other-reloaded-instance-uuid' },
    }], 'delivered');
    assert.equal(world.state.curiosityHeartbeat?.deliveredToday ?? 0, 0, '不同实例 UUID 回执严禁串号提交');

    // discarded 回执 → 释放占位且不消费当日配额与主题冷却
    world.onEventsSettled([{ type: 'life.curiosity', cursor: 102, meta: c1.item.meta }], 'discarded');
    assert.equal(world.state.curiosityHeartbeat?.deliveredToday ?? 0, 0);
    assert.equal(Object.keys(world.state.curiosityHeartbeat?.topicCooldowns ?? {}).length, 0);

    // 下一跳应能再次入队并由匹配实例 UUID 的 delivered 正式提交
    await world.tick();
    const c2 = deferredCalls.filter((x) => x.item.type === 'life.curiosity')[1];
    assert.ok(c2, 'discarded 释放后下一跳应允许重试');
    world.onEventsSettled([{ type: 'life.curiosity', cursor: 103, meta: c2.item.meta }], 'delivered');
    assert.equal(world.state.curiosityHeartbeat?.deliveredToday, 1);
    {
      const cd = world.state.curiosityHeartbeat?.topicCooldowns ?? {};
      const ck = Object.keys(cd).sort();
      assert.equal(ck.length, 2);
      assert.ok(ck.includes(world.state.curiosityHeartbeat?.lastEval?.topicKey), '主展示主题键必须入冷却');
      for (const exp of Object.values(cd)) assert.equal(exp, clock.getTime() + 86_400_000, '主次展示键均锁 24h');
    }

    // 闲暇自主消费护栏验证：刚送达 2 分钟内，自有资金 ¥80（15% = ¥12，留 ¥50 底线可用 ¥30 → 联合上限 ¥12），
    // 零花钱 ¥500 绝不被触碰；尝试花 ¥45/¥25 的非必要付费活动被护栏拦截
    clock = new Date(clock.getTime() + 2 * 60_000);
    world.state.money.ownCash = 80;
    world.state.money.allowanceCash = 500;
    world.state.money.cash = 580;
    const actTool = world.tools().find((t) => t.name === 'life_act');
    const actRes = await actTool.handler({ kind: 'feast' }); // feast 成本 ¥45 > ¥12
    assert.match(actRes.text, /闲暇自主消费护栏拦截/);
    assert.equal(world.state.money.ownCash, 80);
    assert.equal(world.state.money.allowanceCash, 500, '零花钱绝不可被闲暇消费触碰');

    await world.stop();
  } finally {
    rmSync(dirActive, { recursive: true, force: true });
  }
});

for (const direct of [true, false]) test(direct ? '2.5 P0-1/P0-2 对抗单测：实时 sessionMtime 解除窗口、onRunPhase 解除窗口、life_act 与旅居特产 own_only 隔离'
  : '2.5 P0-1/P0-2 原旧格式 user 加 mtime 只让位，idle 与两项 own_only 隔离仍成立', async () => {
  // 场景 A（P0-1）：15:00:00 delivered 后 15:00:20（未跑下一跳 tick）写入 session-main.jsonl，立即调用 feast（¥45 > ¥30）必须正常放行
  const dirA = mkdtempSync(join(tmpdir(), 'life-t2-p01a-'));
  try {
    let clock = new Date('2026-12-27T15:00:00+08:00');
    const deferredCalls = [];
    const world = new LifeWorld({
      cfg: { ...LIFE_DEFAULTS(), enabled: true, weatherMode: 'builtin', curiosityHeartbeatMode: 'active', curiositySingleSpendCap: 30 },
      dataDir: dirA,
      botName: '大肥鱼',
      now: () => clock,
    });
    await world.start({
      log: { trace() {}, debug() {}, info() {}, warn() {}, error() {} },
      store: {},
      drainPendingEvents: async () => [],
      pushEvent: async (e) => e,
      pushDeferred: (item, opts) => { deferredCalls.push({ item, opts, rendered: item.render() }); },
    });
    world.state.vitals = { food: 82, energy: 85, clean: 80, fun: 52, social: 55 };
    world.state.job.lastAt = '2026-12-27';
    world.state.wants = [{ id: 'w-p01', what: '找本画集翻一翻', scale: 'small', kind: 'thing', since: new Date(clock.getTime() - 10 * 3_600_000).toISOString(), note: '' }];
    await world.tick();
    const ev = deferredCalls.find((x) => x.item.type === 'life.curiosity');
    assert.ok(ev);
    world.onEventsSettled([{ type: 'life.curiosity', cursor: 201, meta: ev.item.meta }], 'delivered');

    // 保留历史测试名。20 秒后未跑 tick，文件 mtime 相同，只有本条直接来源可以接管。
    clock = new Date('2026-12-27T15:00:20+08:00');
    const sessPath = join(dirA, 'session-main.jsonl');
    writeFileSync(sessPath, direct ? frameRows(clock, { format: 'tool' }) : '{"role":"user","content":"今晚吃顿好的"}\n', 'utf8');
    utimesSync(sessPath, clock, clock);
    world.state.money.ownCash = 200;
    world.state.money.allowanceCash = 500;
    world.state.money.cash = 700;
    const actTool = world.tools().find((t) => t.name === 'life_act');
    const feastRes = await actTool.handler({ kind: 'feast' });
    if (direct) {
      assert.doesNotMatch(feastRes.text, /闲暇自主消费护栏拦截/, '人类新消息到达后即使未跑 tick 也必须立即解除闲暇窗口');
      assert.equal(world.state.activity?.id, 'feast', '人类正常大额消费 feast 必须放行');
      assert.equal(world.state.activity?.walletScope, undefined, '常规人类会话不应挂 own_only 闲暇锁');
      assert.equal(world.lastDirectInputMs, +clock);
    } else {
      assertConversationOnly(world, clock);
      assert.match(feastRes.text, /闲暇自主消费护栏拦截/);
      assert.equal(world.state.activity?.id, undefined);
      assert.equal(world.state.money.allowanceCash, 500);
    }
    await world.stop();
  } finally {
    rmSync(dirA, { recursive: true, force: true });
  }

  // 场景 B（P0-1）：无 session-main.jsonl 且 onRunPhase('idle') 结束闲暇回合后，后续正常大额消费放行；重启后也不盲锁
  const dirB = mkdtempSync(join(tmpdir(), 'life-t2-p01b-'));
  try {
    let clock = new Date('2026-12-27T15:00:00+08:00');
    const deferredCalls = [];
    const world = new LifeWorld({
      cfg: { ...LIFE_DEFAULTS(), enabled: true, weatherMode: 'builtin', curiosityHeartbeatMode: 'active', curiositySingleSpendCap: 30 },
      dataDir: dirB,
      botName: '大肥鱼',
      now: () => clock,
    });
    await world.start({
      log: { trace() {}, debug() {}, info() {}, warn() {}, error() {} },
      store: {},
      drainPendingEvents: async () => [],
      pushEvent: async (e) => e,
      pushDeferred: (item, opts) => { deferredCalls.push({ item, opts, rendered: item.render() }); },
    });
    world.state.vitals = { food: 82, energy: 85, clean: 80, fun: 52, social: 55 };
    world.state.job.lastAt = '2026-12-27';
    world.state.wants = [{ id: 'w-p01b', what: '整理明信片', scale: 'small', kind: 'thing', since: new Date(clock.getTime() - 10 * 3_600_000).toISOString(), note: '' }];
    await world.tick();
    const ev = deferredCalls.find((x) => x.item.type === 'life.curiosity');
    world.onEventsSettled([{ type: 'life.curiosity', cursor: 202, meta: ev.item.meta }], 'delivered');

    // 回合结束回归 idle，立即解除闲暇窗口
    world.onRunPhase('idle');
    clock = new Date('2026-12-27T15:01:00+08:00');
    world.state.money.ownCash = 200;
    world.state.money.cash = 200;
    const feastRes = await world.tools().find((t) => t.name === 'life_act').handler({ kind: 'feast' });
    assert.doesNotMatch(feastRes.text, /闲暇自主消费护栏拦截/);
    assert.equal(world.state.activity?.id, 'feast');
    await world.stop();
  } finally {
    rmSync(dirB, { recursive: true, force: true });
  }

  // 场景 C（P0-2）：闲暇窗口内 ownCash=200, allowanceCash=500：
  //   ① life_act({ kind: 'cook' }) 完工后 allowanceCash 保持 500、ownCash 实扣 ¥10（190）；
  //   ② 旅居 staying 态 life_buy(action="buy_specialty") 买 <=¥30 特产后 allowanceCash 保持 500、ownCash 实扣 ¥22
  const dirC = mkdtempSync(join(tmpdir(), 'life-t2-p02-'));
  try {
    let clock = new Date('2026-12-27T15:00:00+08:00');
    const deferredCalls = [];
    const world = new LifeWorld({
      cfg: { ...LIFE_DEFAULTS(), enabled: true, weatherMode: 'builtin', curiosityHeartbeatMode: 'active', curiositySingleSpendCap: 30 },
      dataDir: dirC,
      botName: '大肥鱼',
      now: () => clock,
    });
    await world.start({
      log: { trace() {}, debug() {}, info() {}, warn() {}, error() {} },
      store: {},
      drainPendingEvents: async () => [],
      pushEvent: async (e) => e,
      pushDeferred: (item, opts) => { deferredCalls.push({ item, opts, rendered: item.render() }); },
    });
    world.state.home.monthly = 0;
    world.state.pantry = [];
    world.state.vitals = { food: 75, energy: 85, clean: 80, fun: 52, social: 55 };
    world.state.job.lastAt = '2026-12-27';
    world.state.wants = [{ id: 'w-p02', what: '自己做一碗热面', scale: 'small', kind: 'thing', since: new Date(clock.getTime() - 10 * 3_600_000).toISOString(), note: '' }];
    await world.tick();
    const ev = deferredCalls.find((x) => x.item.type === 'life.curiosity');
    world.onEventsSettled([{ type: 'life.curiosity', cursor: 203, meta: ev.item.meta }], 'delivered');

    world.state.money.ownCash = 200;
    world.state.money.allowanceCash = 500;
    world.state.money.cash = 700;
    clock = new Date('2026-12-27T15:01:00+08:00');
    const cookRes = await world.tools().find((t) => t.name === 'life_act').handler({ kind: 'cook' });
    assert.equal(world.state.activity?.id, 'cook', `cook 应正常启动，实际回执：${cookRes.text}`);
    assert.equal(world.state.activity?.walletScope, 'own_only', '闲暇窗口启动的活动必须持久化 walletScope=own_only');
    // 归一化读档不丢 walletScope
    const normAct = normalize(JSON.parse(JSON.stringify(world.state)), clock).activity;
    assert.equal(normAct?.walletScope, 'own_only');

    // 推进至 cook 完工
    clock = new Date(Date.parse(world.state.activity.until) + 60_000);
    await world.tools().find((t) => t.name === 'life_status').handler({});
    assert.equal(world.state.money.allowanceCash, 500, '闲暇窗口内 life_act(cook) 完工绝不得扣减零花钱');
    assert.equal(world.state.money.ownCash, 190, '闲暇窗口内 life_act(cook) 应实扣 ownCash ¥10');

    // 重新进入闲暇窗口 + 旅居 staying 北京态，购买 ¥22 怀柔板栗仁（<= ¥30）
    writeFileSync(join(dirC, 'journey-public.json'), JSON.stringify({
      phase: 'staying',
      city: { id: 'beijing', name: '北京' },
      tripId: 'trip-bj-01',
      hotelTier: 'comfort',
      updatedAt: clock.toISOString(),
    }), 'utf8');
    world.state.vitals = { food: 78, energy: 85, clean: 80, fun: 52, social: 55 };
    world.state.money.ownCash = 200;
    world.state.money.allowanceCash = 500;
    world.state.money.cash = 700;
    world.state.wants.push({ id: 'w-p02-bj', what: '逛北京老巷风物', scale: 'small', kind: 'thing', since: new Date(clock.getTime() - 10 * 3_600_000).toISOString(), note: '' });
    // 清除距上次互动 10 分钟限制并推进一跳激活新的闲暇回合
    clock = new Date(clock.getTime() + 15 * 60_000);
    await world.tick();
    const ev2 = deferredCalls.filter((x) => x.item.type === 'life.curiosity').slice(-1)[0];
    assert.ok(ev2);
    world.onEventsSettled([{ type: 'life.curiosity', cursor: 204, meta: ev2.item.meta }], 'delivered');

    clock = new Date(clock.getTime() + 60_000);
    const buyTool = world.tools().find((t) => t.name === 'life_buy');
    const specRes = await buyTool.handler({ action: 'buy_specialty', itemId: 'bj_chestnut' });
    assert.match(specRes.text, /买下了「怀柔去壳熟板栗仁」/, `特产购买应成功，实际回执：${specRes.text}`);
    assert.equal(world.state.money.allowanceCash, 500, '旅居态闲暇窗口买特产绝不得触碰零花钱');
    assert.equal(world.state.money.ownCash, 178, '旅居态闲暇窗口买 ¥22 特产应实扣 ownCash ¥22');

    await world.stop();
  } finally {
    rmSync(dirC, { recursive: true, force: true });
  }
});

test('2.4 自主消费护栏边界、状态归一化与扩展面板只读纯中文展示', async () => {
  // 联合约束：min(singleCap=30, ownCash*15%, ownCash-50)
  assert.equal(evaluateCuriositySpendGuardrail({ ownCash: 400, amount: 30, singleSpendCap: 30 }).allowed, true);
  assert.equal(evaluateCuriositySpendGuardrail({ ownCash: 400, amount: 31, singleSpendCap: 30 }).allowed, false);
  // ownCash=100 -> 15%=15, reserve=50 -> effectiveCap=15
  const g100 = evaluateCuriositySpendGuardrail({ ownCash: 100, amount: 16, singleSpendCap: 30 });
  assert.equal(g100.allowed, false);
  assert.equal(g100.effectiveCap, 15);
  // ownCash=58 -> 15%=8, reserve=8 -> effectiveCap=8; ownCash=52 -> reserve=2 -> effectiveCap=2
  const g52 = evaluateCuriositySpendGuardrail({ ownCash: 52, amount: 3, singleSpendCap: 30 });
  assert.equal(g52.allowed, false);
  assert.equal(g52.effectiveCap, 2);

  // LifeState.curiosityHeartbeat 持久化归一化
  const s0 = freshState(new Date('2026-12-27T10:00:00+08:00'));
  s0.curiosityHeartbeat = { dayKey: '2026-12-27', deliveredToday: 2, shadowHitsToday: 1, filteredToday: 3, topicCooldowns: { 'want:a': Date.now() + 3600_000 } };
  const sNorm = normalize(JSON.parse(JSON.stringify(s0)), new Date('2026-12-27T10:00:00+08:00'));
  assert.equal(sNorm.curiosityHeartbeat?.deliveredToday, 2);
  assert.equal(sNorm.curiosityHeartbeat?.filteredToday, 3);

  // 面板只读状态卡渲染（纯中文，零裸英文）
  const dir = mkdtempSync(join(tmpdir(), 'life-t2-ui-'));
  const prevDoc = globalThis.document;
  const prevWin = globalThis.window;
  const { doc } = makeDom();
  globalThis.document = doc;
  globalThis.window = { document: doc };
  try {
    const now = new Date('2026-12-27T14:00:00+08:00');
    const world = new LifeWorld({ cfg: { ...LIFE_DEFAULTS(), enabled: true, weatherMode: 'builtin' }, dataDir: dir, botName: '大肥鱼', now: () => now });
    await world.start({
      log: { trace() {}, debug() {}, info() {}, warn() {}, error() {} },
      store: {},
      drainPendingEvents: async () => [],
      pushEvent: async (e) => e,
      pushDeferred: () => {},
    });
    const panelMod = await import(`../web/panel-3.17.1-cdcaefce3fb7.js?t2=${Date.now()}`);
    const root = doc.createElement('div');
    doc.body.append(root);
    await panelMod.default.panels.extensions.mount({
      root,
      language: 'zh',
      initialSubTab: 'prefs',
      invoke: (method, args) => world.webUi().invoke('extensions', method, ...(args ?? [])),
      timeout: () => 0,
    });
    const card = findOne(root, (n) => n.attrs?.['data-curiosity-heartbeat-card'] === '1');
    assert.ok(card, '扩展 → 创作与偏好页应渲染闲暇好奇心心跳只读状态卡');
    assert.match(card.textContent, /闲暇好奇心心跳/);
    assert.match(card.textContent, /影子观察/);
    assert.match(card.textContent, /今日预算进度/);
    assert.doesNotMatch(card.textContent, /shadow|active|usage\.jsonl|G_comfort|C_score|她|芦花塘|🪙/);
    await world.stop();
  } finally {
    globalThis.document = prevDoc;
    globalThis.window = prevWin;
    rmSync(dir, { recursive: true, force: true });
  }
});
