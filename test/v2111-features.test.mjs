import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import {
  advance,
  applyAct,
  applyAttendCourse,
  applyCert,
  applyEnrollCourse,
  applyLearn,
  freshState,
  moodSummary,
  snapshot,
} from '../src/state.ts';
import { applyCookRecipe } from '../src/recipes.ts';
import { fetchOpenMeteoWeather } from '../src/bridge.ts';
import { LIFE_DEFAULTS } from '../src/config.ts';
import { LifeWorld } from '../src/world.ts';

const silentHost = {
  pushEvent: async () => ({ cursor: 1 }),
  broadcastState: () => {},
  log: { info: () => {}, warn: () => {}, error: () => {}, debug: () => {} },
};

test('2.1.11-1：不同好心情（惬意舒展/心静专注/干劲满满/心情明快）带来差异化加成与状态影响', () => {
  const t0 = new Date('2026-12-04T10:00:00.000+08:00');
  const expIso = new Date(t0.getTime() + 6 * 3_600_000).toISOString();

  const makeWith = (facets, mood = 75) => {
    const s = freshState(t0);
    s.vitals = { food: 80, energy: 80, clean: 80, fun: 80, social: 80 };
    s.moodFacets = facets;
    s.mood = mood;
    s.moodlets.push({ id: 'mg', source: 'feast', text: '顺心', kind: 'good', expiresAt: expIso });
    return s;
  };

  const sCozy = makeWith({ cozy: 80, focus: 55, pride: 52, fatigue: 18, gloom: 12 }, 70);
  const sFocus = makeWith({ cozy: 60, focus: 82, pride: 54, fatigue: 20, gloom: 12 }, 72);
  const sPride = makeWith({ cozy: 58, focus: 56, pride: 84, fatigue: 22, gloom: 12 }, 74);
  const sBright = makeWith({ cozy: 64, focus: 64, pride: 64, fatigue: 15, gloom: 10 }, 76);

  const mCozy = moodSummary(sCozy, t0);
  const mFocus = moodSummary(sFocus, t0);
  const mPride = moodSummary(sPride, t0);
  const mBright = moodSummary(sBright, t0);

  // 1) 四种好心情标签、profile、加成数值与文案各不相同
  assert.equal(mCozy.profile, 'cozy');
  assert.equal(mCozy.label, '惬意舒展');
  assert.equal(mFocus.profile, 'focus');
  assert.equal(mFocus.label, '心静专注');
  assert.equal(mPride.profile, 'pride');
  assert.equal(mPride.label, '干劲满满');
  assert.equal(mBright.profile, 'bright');
  assert.equal(mBright.label, '心情明快');

  assert.notEqual(mCozy.effectsText, mFocus.effectsText);
  assert.notEqual(mFocus.effectsText, mPride.effectsText);
  assert.notEqual(mPride.effectsText, mBright.effectsText);

  // 惬意舒展：睡眠回精最高；心静专注：读书/考证/工坊高品最高；干劲满满：锻炼与出工加成最高
  assert.ok(mCozy.sleepRegenMult > mFocus.sleepRegenMult);
  assert.ok(mFocus.studyMult > mCozy.studyMult && mFocus.studyMult > mPride.studyMult);
  assert.ok(mFocus.certDelta > mCozy.certDelta && mFocus.certDelta > mPride.certDelta);
  assert.ok(mFocus.craftQualityBonus > mCozy.craftQualityBonus);
  assert.ok(mPride.fitMult > mCozy.fitMult && mPride.fitMult > mFocus.fitMult);
  assert.ok(mPride.workScoreDelta > mFocus.workScoreDelta && mPride.workScoreDelta > mCozy.workScoreDelta);

  // 2) 实际状态影响差异：同睡 3 小时，惬意舒展比心静专注恢复更多精力
  const sleepCozy = makeWith({ cozy: 82, focus: 55, pride: 50, fatigue: 18, gloom: 12 }, 70);
  const sleepFocus = makeWith({ cozy: 55, focus: 82, pride: 50, fatigue: 18, gloom: 12 }, 70);
  sleepCozy.vitals.energy = 30;
  sleepFocus.vitals.energy = 30;
  applyAct(sleepCozy, 'sleep', t0);
  applyAct(sleepFocus, 'sleep', t0);
  const t3h = new Date(t0.getTime() + 3 * 3_600_000);
  advance(sleepCozy, t3h);
  advance(sleepFocus, t3h);
  assert.ok(sleepCozy.vitals.energy > sleepFocus.vitals.energy + 3, '惬意舒展睡眠回精应明显高于心静专注');

  // 3) 实际状态衰减差异：心静专注沉浸做事社交掉更快，干劲满满饱腹掉更快
  const decFocus = makeWith({ cozy: 55, focus: 82, pride: 50, fatigue: 18, gloom: 12 }, 70);
  const decPride = makeWith({ cozy: 55, focus: 55, pride: 82, fatigue: 18, gloom: 12 }, 70);
  const t2h = new Date(t0.getTime() + 2 * 3_600_000);
  advance(decFocus, t2h);
  advance(decPride, t2h);
  assert.ok(decFocus.vitals.social < decPride.vitals.social, '心静专注沉浸做事时社交衰减快于干劲满满');
  assert.ok(decPride.vitals.food < decFocus.vitals.food, '干劲满满时饱腹消耗快于心静专注');

  // 4) 实际考证加成差异：心静专注(+12%) > 惬意舒展(+4%)
  const cFocus = makeWith({ cozy: 55, focus: 82, pride: 50, fatigue: 18, gloom: 12 }, 72);
  const cCozy = makeWith({ cozy: 82, focus: 55, pride: 50, fatigue: 18, gloom: 12 }, 72);
  cFocus.knowledge = 20;
  cCozy.knowledge = 20;
  cFocus.money.ownCash = 1000;
  cFocus.money.cash = 1000;
  cCozy.money.ownCash = 1000;
  cCozy.money.cash = 1000;
  const rFocus = applyCert(cFocus, '厨师证', t0, 0.60);
  const rCozy = applyCert(cCozy, '厨师证', t0, 0.60);
  assert.equal(rFocus.passed, true, '心静专注 +12% 考证过率应通过 roll=0.60');
  assert.equal(rCozy.passed, false, '惬意舒展 +4% 考证过率不足以通过 roll=0.60');
  assert.match(String(rFocus.moodNote), /心静专注.*\+12%/);
  assert.match(String(rCozy.moodNote), /惬意舒展.*\+4%/);

  // 5) 下厨品质差异：心静专注(+10%) 优于 惬意舒展(+3%)
  const cookFocus = makeWith({ cozy: 55, focus: 82, pride: 50, fatigue: 18, gloom: 12 }, 72);
  const cookCozy = makeWith({ cozy: 82, focus: 55, pride: 50, fatigue: 18, gloom: 12 }, 72);
  cookFocus.pantry.push({ itemId: 'sweet_potato', kind: 'veg', name: '蜜薯红薯', qty: 2, unitCost: 3, addedAt: t0.toISOString() });
  cookCozy.pantry.push({ itemId: 'sweet_potato', kind: 'veg', name: '蜜薯红薯', qty: 2, unitCost: 3, addedAt: t0.toISOString() });
  const cf = applyCookRecipe(cookFocus, '炭烤红薯', 'eat', t0, { roll: 0.96 });
  const cc = applyCookRecipe(cookCozy, '炭烤红薯', 'eat', t0, { roll: 0.96 });
  assert.equal(cf.ok, true);
  assert.equal(cc.ok, true);
  assert.ok(['fine', 'exquisite'].includes(String(cf.quality)));
});

test('2.1.11-2：研修班与技能培训班上课改为限时进度条，不再瞬间完成，支持下课结算与中途取消', () => {
  const t0 = new Date('2026-12-04T09:00:00.000+08:00');
  const s = freshState(t0);
  s.money.ownCash = 2000;
  s.money.cash = 2000;
  s.vitals = { food: 90, energy: 90, clean: 90, fun: 90, social: 90 };

  // 1) 研修班报班并开始上课：进入 state.activity（60 分钟），未下课前不扣课时、并发动作被拦截
  assert.equal(applyEnrollCourse(s, 'cooking', 'basic', t0).ok, true);
  const attend = applyAttendCourse(s, 'cooking', t0);
  assert.equal(attend.ok, true);
  assert.equal(attend.pending, true);
  assert.equal(attend.minutes, 60);
  assert.equal(s.activity?.id, 'course_attend');
  assert.equal(s.knowledgeSystem.activeCourses[0].sessionsLeft, 3, '刚开课时不应瞬间扣除课时');

  // 上课途中 30 分钟：快照有进度条 (~50%)，且无法同时干别的
  const t30 = new Date(t0.getTime() + 30 * 60_000);
  advance(s, t30);
  const snapMid = snapshot(s, t30);
  assert.equal(snapMid.activity?.id, 'course_attend');
  assert.ok((snapMid.activity?.progress ?? 0) >= 0.45 && (snapMid.activity?.progress ?? 0) <= 0.55);
  assert.equal(applyAct(s, 'play', t30).ok, false, '上课中不应允许并发做其他活动');

  // 满 60 分钟下课：正式扣减课时、发学识进度并产出 courseResult
  const t60 = new Date(t0.getTime() + 60 * 60_000);
  const advDone = advance(s, t60);
  assert.equal(s.activity, null);
  assert.equal(s.knowledgeSystem.activeCourses[0].sessionsLeft, 2, '下课后应正式扣除 1 课时');
  assert.equal(advDone.completed.some((c) => c.courseResult?.courseName?.includes('厨艺基础班')), true);

  // 2) 技能培训班：开始上课进入 60 分钟限时，5 分钟内取消全额退学费，满 60 分钟正式涨熟练度
  const tNext = new Date(t60.getTime() + 10 * 60_000);
  const cashBefore = s.money.ownCash;
  const startTrain = applyLearn(s, '家常菜与火候班', tNext);
  assert.equal(startTrain.ok, true);
  assert.equal(startTrain.pending, true);
  assert.equal(s.activity?.id, 'train_course');
  assert.equal(s.skills.cooking ?? 0, 0, '刚坐进教室不应瞬间加熟练度');

  // 3 分钟内退课：全额退费
  const tCancel = new Date(tNext.getTime() + 3 * 60_000);
  const cancelRes = applyAct(s, 'cancel', tCancel);
  assert.equal(cancelRes.ok, true);
  assert.equal(s.money.ownCash, cashBefore, '开课 5 分钟内退课应全额退回学费');
  assert.equal(s.activity, null);

  // 重新上课并完整上完 60 分钟
  const startTrain2 = applyLearn(s, '家常菜与火候班', tCancel);
  assert.equal(startTrain2.ok, true);
  const tTrainEnd = new Date(tCancel.getTime() + 60 * 60_000);
  const advTrain = advance(s, tTrainEnd);
  assert.equal(s.activity, null);
  assert.equal(s.skills.cooking, 12, '下课后应正式获得 12 点烹饪熟练度');
  assert.equal(advTrain.completed.some((c) => c.trainResult?.name === '家常菜与火候班'), true);
});

test('2.1.11-3：life 默认天气模式（auto 无 Key）像 journey 一样接入 Open-Meteo，高德失败时自动回退 Open-Meteo', async () => {
  const prevFetch = globalThis.fetch;
  const prevLifeKey = process.env.LIFE_AMAP_KEY;
  const prevJourneyKey = process.env.JOURNEY_AMAP_KEY;
  const dirDefault = mkdtempSync(join(tmpdir(), 'life-om-default-'));
  const dirFallback = mkdtempSync(join(tmpdir(), 'life-om-fb-'));
  try {
    delete process.env.LIFE_AMAP_KEY;
    delete process.env.JOURNEY_AMAP_KEY;
    const seen = [];
    globalThis.fetch = async (url) => {
      const u = String(url);
      seen.push(u);
      if (u.startsWith('https://api.open-meteo.com/v1/forecast')) {
        return new Response(JSON.stringify({
          current: { weather_code: 61, temperature_2m: 14.6, wind_speed_10m: 12 },
        }), { status: 200, headers: { 'content-type': 'application/json' } });
      }
      if (u.startsWith('https://restapi.amap.com/')) {
        return new Response(JSON.stringify({ status: '0', info: 'CUQPS_HAS_EXCEEDED_THE_LIMIT', infocode: '10004' }), { status: 200 });
      }
      return new Response('{}', { status: 404 });
    };

    // 1) 纯函数直查 Open-Meteo
    const direct = await fetchOpenMeteoWeather('兰州', 2000);
    assert.equal(direct.ok, true);
    assert.equal(direct.source, 'Open-Meteo');
    assert.equal(direct.rawWeather, '小雨');
    assert.equal(direct.sky, '小雨');
    assert.equal(direct.temperature, 14.6);

    // 2) LifeWorld 默认配置（weatherMode: 'auto'，无 weatherUrl，无 amapKey）自动走 Open-Meteo
    const fixedNow = new Date('2026-12-04T15:00:00.000+08:00');
    const w1 = new LifeWorld({
      cfg: { ...LIFE_DEFAULTS(), enabled: true },
      dataDir: dirDefault,
      botName: '大肥鱼',
      now: () => fixedNow,
    });
    await w1.start(silentHost);
    await w1.webUi().invoke('now', 'reloadTown');
    const snap1 = await w1.webUi().invoke('now', 'snapshot');
    assert.equal(snap1.weather.external, true);
    assert.equal(snap1.weather.source, 'Open-Meteo');
    assert.equal(snap1.weather.sky, '小雨');
    assert.equal(snap1.weather.temperature, 14.6);
    const lamp1 = w1.webUi().lamps.find((l) => l.label === '外部天气');
    assert.equal(lamp1?.state, 'online');
    assert.match(lamp1?.hint || '', /Open-Meteo/);
    await w1.stop();

    // 3) auto 模式配了高德 Key 但高德限流失败 -> 当场切换 Open-Meteo 兜底
    const w2 = new LifeWorld({
      cfg: { ...LIFE_DEFAULTS(), enabled: true, weatherMode: 'auto', amapKey: 'mock_key' },
      dataDir: dirFallback,
      botName: '大肥鱼',
      now: () => fixedNow,
    });
    await w2.start(silentHost);
    await w2.webUi().invoke('now', 'reloadTown');
    const snap2 = await w2.webUi().invoke('now', 'snapshot');
    assert.equal(snap2.weather.external, true);
    assert.equal(snap2.weather.source, 'Open-Meteo');
    assert.ok(seen.some((u) => u.startsWith('https://restapi.amap.com/')), '应先尝试高德');
    assert.ok(seen.some((u) => u.startsWith('https://api.open-meteo.com/')), '高德失败应切 Open-Meteo');
    await w2.stop();
  } finally {
    globalThis.fetch = prevFetch;
    if (prevLifeKey !== undefined) process.env.LIFE_AMAP_KEY = prevLifeKey;
    if (prevJourneyKey !== undefined) process.env.JOURNEY_AMAP_KEY = prevJourneyKey;
    rmSync(dirDefault, { recursive: true, force: true });
    rmSync(dirFallback, { recursive: true, force: true });
  }
});

test('2.1.11-4：panel-2.1.11.js 准确区分不同好/坏心情前缀（修复旧 kind 错判）并渲染城内通勤进度条', async () => {
  const prevDoc = globalThis.document;
  class MiniNode {
    constructor(tag) {
      this.tagName = String(tag).toUpperCase();
      this.children = [];
      this.className = '';
      this._text = '';
      this.style = {};
      this.dataset = {};
      this.hidden = false;
      this.attributes = {};
      this.classList = { add() {}, remove() {}, toggle() {}, contains() { return false; } };
    }
    set innerHTML(v) { this.children = []; this._text = String(v || ''); }
    get innerHTML() { return this._text; }
    set textContent(v) { this.children = []; this._text = String(v ?? ''); }
    get textContent() { return this.children.length ? this.children.map((c) => c.textContent).join('') : this._text; }
    append(...xs) { for (const x of xs) if (x != null) this.children.push(typeof x === 'string' ? Object.assign(new MiniNode('#text'), { _text: x }) : x); }
    appendChild(x) { this.append(x); return x; }
    remove() {}
    setAttribute(k, v) { this.attributes[k] = String(v); if (k === 'id') this.id = String(v); }
    getAttribute(k) { return this.attributes[k] ?? null; }
    addEventListener() {}
    querySelectorAll() { return []; }
    querySelector() { return null; }
  }
  const head = new MiniNode('head');
  const body = new MiniNode('body');
  const findId = (n, id) => {
    if (n.id === id) return n;
    for (const c of n.children) { const h = findId(c, id); if (h) return h; }
    return null;
  };
  globalThis.document = {
    head,
    body,
    createElement: (t) => new MiniNode(t),
    createTextNode: (s) => Object.assign(new MiniNode('#text'), { _text: String(s) }),
    getElementById: (id) => findId(head, id) || findId(body, id),
  };
  head.ownerDocument = globalThis.document;
  body.ownerDocument = globalThis.document;

  try {
    const mod = await import(`../web/panel-2.1.12.js?v2111=${Date.now()}`);
    const panels = mod.default.panels;
    const baseSnap = {
      version: '2.1.11',
      at: '2026-12-04T12:00:00+08:00',
      herNow: '2026-12-04T12:00:00+08:00',
      clock: '12:00',
      dayPart: '中午',
      town: { name: '兰州', streets: ['安宁西路'], source: 'builtin' },
      street: '安宁西路',
      home: { tier: 'old', tierLabel: '老小区', tenure: 'rent', monthly: 1200 },
      job: { what: '大厨', days: 3, daily: 150, certs: [] },
      money: { cash: 1000, ownCash: 1000, allowanceCash: 0 },
      vitals: {
        food: { label: '饱腹', value: 80 },
        energy: { label: '精力', value: 80 },
        clean: { label: '清爽', value: 80 },
        fun: { label: '娱乐', value: 80 },
        social: { label: '社交', value: 80 },
      },
      mood: 74,
      moodFacets: { cozy: 80, focus: 55, pride: 52, fatigue: 15, gloom: 10, dominantLabel: '惬意舒展', dominantTone: 'good' },
      moodEffect: {
        polarity: 'good',
        profile: 'cozy',
        label: '惬意舒展',
        effectsText: '睡眠回精 +15% · 精力/饱腹/清爽衰减 -10% · 娱乐衰减 -20% · 吃喝玩乐回复 +12% · 读书 +5% · 考证 +4%',
      },
      journey: {
        installed: true,
        phase: 'staying',
        city: '西安',
        onWay: { what: '坐公交去兵马俑', from: '钟楼宾馆', to: '兵马俑', mode: '坐公交', departAt: '11:40', arriveAt: '12:15', totalMin: 35, leftMin: 15, progress: 57 },
        wishes: [],
      },
      weather: { sky: '晴', solarTerm: '大雪', source: 'Open-Meteo', external: true },
      goals: [],
      habits: [],
      watches: [],
      wants: [],
      pending: [],
      conditions: [],
      moodlets: [],
    };

    const root1 = new MiniNode('div');
    body.append(root1);
    await panels.now.mount({ root: root1, language: 'zh', invoke: async () => baseSnap, timeout: () => 0 });
    assert.match(root1.textContent, /惬意舒展加成：睡眠回精 \+15%/);
    assert.match(root1.textContent, /钟楼宾馆 → 兵马俑/);
    assert.match(root1.textContent, /57%/);

    // 负面心情：polarity === 'bad' 必须显示「有点低落影响：」，不再误显「好心情加持：」
    const badSnap = {
      ...baseSnap,
      mood: 35,
      moodFacets: { cozy: 40, focus: 45, pride: 40, fatigue: 30, gloom: 68, dominantLabel: '有点低落', dominantTone: 'bad' },
      moodEffect: {
        polarity: 'bad',
        profile: 'gloom',
        label: '有点低落',
        effectsText: '精力/娱乐衰减 +15% · 读书 -15% · 考证 -8% · 下厨/工坊高品 -5% · 出工更易失手',
      },
    };
    const root2 = new MiniNode('div');
    body.append(root2);
    await panels.now.mount({ root: root2, language: 'zh', invoke: async () => badSnap, timeout: () => 0 });
    assert.match(root2.textContent, /有点低落影响：精力\/娱乐衰减 \+15%/);
    assert.doesNotMatch(root2.textContent, /好心情加持：/);
    // 反馈区文案不再提已移除的「右侧链接 / Issue」
    assert.doesNotMatch(root1.textContent, /点右侧链接可粘贴至 Issue/);
    assert.match(root1.textContent, /QQ 群/);
  } finally {
    if (prevDoc === undefined) delete globalThis.document;
    else globalThis.document = prevDoc;
  }
});

test('2.1.11-5：鸡蛋摊绝不误扣白菜 + 考证精力不足取消退回报名费 + 日记开关热控', async () => {
  const { evaluateStallPlan, consumePantry, addPantryItem } = await import('../src/farm.ts');
  const t0 = new Date('2026-12-04T10:00:00.000+08:00');

  // 1) 鸡蛋摊只扣鲜鸡蛋，绝不扣自种大白菜
  const s = freshState(t0);
  s.money.ownCash = 500;
  s.money.cash = 500;
  s.vitals.energy = 80;
  addPantryItem(s.pantry, { itemId: 'cabbage', kind: 'veg', name: '大白菜', qty: 4, unitCost: 2, origin: 'home-grown', acquiredAt: t0.toISOString() });
  addPantryItem(s.pantry, { itemId: 'egg', kind: 'egg_dairy', name: '鲜鸡蛋', qty: 2, unitCost: 3, origin: 'ranch', acquiredAt: t0.toISOString() });

  // 摆 6 份 8 元鸡蛋摊：只算自家 2 份鸡蛋，其余 4 份早市现批，4 棵大白菜纹丝不动
  const planEgg = evaluateStallPlan(s, { item: '鸡蛋', price: 8, stock: 6, freshVeg: false });
  assert.equal(planEgg.ok, true);
  assert.equal(planEgg.category, 'produce');
  assert.equal(planEgg.pantryUsed, 2, '只应消耗自家 2 份鸡蛋，绝不把 4 棵白菜算进鸡蛋库存');
  assert.deepEqual(planEgg.pantryIngredientIds, ['egg']);
  const consumed = consumePantry(s.pantry, planEgg.pantryUsed, {
    homeOnly: true,
    edibleOnly: true,
    ingredientIds: planEgg.pantryIngredientIds,
  });
  assert.equal(consumed.consumed, 2);
  assert.ok(consumed.sources.every((x) => x.includes('鸡蛋')), `不应消耗非鸡蛋食材：${consumed.sources.join(',')}`);
  const cabLeft = s.pantry.find((x) => x.itemId === 'cabbage');
  assert.equal(cabLeft?.qty, 4, '4 棵大白菜应完整保留');

  // 显式 produce 摆 2 份鸡蛋但鸡蛋已空（仍有 4 棵白菜）：明确拒绝，不拿白菜顶数
  const planNoEgg = evaluateStallPlan(s, { item: '鸡蛋', price: 8, stock: 2, freshVeg: true, category: 'produce' });
  assert.equal(planNoEgg.ok, false);
  assert.match(planNoEgg.reason ?? '', /不会拿其他蔬菜顶数/);

  // 2) 考证精力不足：取消（或中途耗尽精力）全额退回报名费并释放当日考证次数
  const sc = freshState(t0);
  sc.money.ownCash = 1000;
  sc.money.cash = 1000;
  sc.vitals.energy = 18;
  const exam = applyCert(sc, '护工证', t0, 0.99);
  assert.equal(exam.ok, true);
  assert.equal(sc.money.ownCash, 1000 - exam.paid);
  // 推进 10 分钟后精力偏低取消 -> 全额退回报名费且释放今日护工证报考次数
  const t10 = new Date(t0.getTime() + 10 * 60_000);
  const cancelRes = applyAct(sc, 'cancel', t10);
  assert.equal(cancelRes.ok, true);
  assert.equal(cancelRes.certRefunded?.price, exam.paid);
  assert.equal(sc.money.ownCash, 1000, '精力不足取消考证应全额退回报名费');
  assert.equal(sc.certLast?.['护工证'], undefined, '退费取消后应释放当日报考次数');

  // 场景 B：考证途中精力掉到 0 被系统自动中止 -> 同样全额退回报名费
  const sc2 = freshState(t0);
  sc2.money.ownCash = 1000;
  sc2.money.cash = 1000;
  sc2.vitals.energy = 16;
  const exam2 = applyCert(sc2, '护工证', t0, 0.99);
  assert.equal(exam2.ok, true);
  // 推进满考程，期间精力 -20 会跌到 0 触发系统自动中止退费
  const advOut = advance(sc2, new Date(t0.getTime() + (exam2.minutes ?? 45) * 60_000));
  assert.equal(sc2.money.ownCash, 1000 - advOut.rent, '考证中途精力耗尽自动取消应全额退回报名费（仅扣正常期间房租）');
  assert.equal(advOut.completed.some((c) => c.certRefunded?.cert === '护工证' && c.certRefunded?.price === exam2.paid), true);
  assert.equal(sc2.certLast?.['护工证'], undefined);

  // 3) 日记开关关闭后不再提示也不再写入
  const dir = mkdtempSync(join(tmpdir(), 'life-diary-off-'));
  try {
    const world = new LifeWorld({
      cfg: { ...LIFE_DEFAULTS(), enabled: true, weatherMode: 'builtin', diaryEnabled: false },
      dataDir: dir,
      botName: '大肥鱼',
      now: () => t0,
    });
    await world.start(silentHost);
    const vars = world.envPromptVars();
    assert.equal(vars['life.diary'], '', '关闭日记开关后 life.diary 应为空');
    const writeTool = world.tools().find((t) => t.name === 'life_diary_write');
    const wRes = await writeTool.handler({ body: '测试关闭后不写入' });
    assert.match(wRes.text, /已.*关闭/);
    const snap = await world.webUi().invoke('now', 'snapshot');
    assert.equal(snap.diaryEnabled, false);
    await world.stop();
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
