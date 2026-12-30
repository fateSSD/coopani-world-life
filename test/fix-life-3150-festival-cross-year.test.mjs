import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { LifeWorld } from '../src/world.ts';
import { LIFE_DEFAULTS } from '../src/config.ts';
import { freshState, applyCookRecipe } from '../src/state.ts';
import {
  FESTIVAL_DATES, getUpcomingFestivals, resolveActiveFestivals, resolveFestivalWindowForIds,
} from '../src/festivals.ts';
import {
  buildAllFestivalRecipeGroups, buildFestivalBrowseText, buildUpcomingFestivalRecipePreviews,
  FESTIVAL_RECIPES,
} from '../src/festival-recipes.ts';

const NYE_DISH = '跨年十二颗紫葡萄许愿饮';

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
    prepend(...nodes) {
      for (const n of nodes) {
        if (n && typeof n === 'object') n.parentNode = this;
        this.children.unshift(n);
      }
    }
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
    set textContent(v) { this.children = []; this._text = String(v ?? ''); if (this.tagName !== '#TEXT') { const t = new Node('#text'); t._text = this._text; this.children.push(t); } }
    get innerHTML() { return this.textContent; }
    set innerHTML(v) { this.children = []; this._text = ''; if (v) { const t = new Node('#text'); t._text = String(v); this.children.push(t); } }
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
    removeEventListener(ev, fn) { doc.listeners[ev] = (doc.listeners[ev] || []).filter((f) => f !== fn); },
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

function mkPrep(day) {
  const now = new Date(`${day}T12:00:00+08:00`);
  const s = freshState(now);
  s.money.cash = 500;
  s.money.ownCash = 500;
  s.vitals.energy = 90;
  s.pantry = ['grape', 'mint'].map((itemId, i) => ({
    itemId, id: `p${i}`, name: ['巨峰紫葡萄', '清凉薄荷'][i], qty: 2,
    origin: 'home-grown', kind: i === 0 ? 'fruit' : 'herb', unitCost: 3, acquiredAt: `${day}T01:00:00Z`,
  }));
  return { s, now };
}

async function bootWorld(day, withIngredients = true) {
  const now = new Date(`${day}T12:00:00+08:00`);
  const dir = mkdtempSync(join(tmpdir(), 'life-315-festival-'));
  const world = new LifeWorld({
    cfg: { ...LIFE_DEFAULTS(), enabled: true, townUrl: '', weatherMode: 'builtin' },
    dataDir: dir, botName: '测试鱼', now: () => new Date(now),
  });
  const host = {
    log: { trace() {}, debug() {}, info() {}, warn() {}, error() {} },
    pushEvent: async (e) => e, pushDeferred() {}, store: {}, drainPendingEvents: async () => [],
  };
  await world.start(host);
  Object.assign(world.state.money, { cash: 500, ownCash: 500, allowanceCash: 0 });
  world.state.vitals.energy = 90;
  world.state.pantry = withIngredients
    ? ['grape', 'mint'].map((itemId, i) => ({
        itemId, id: `p${i}`, name: ['巨峰紫葡萄', '清凉薄荷'][i], qty: 2,
        origin: 'home-grown', kind: i === 0 ? 'fruit' : 'herb', unitCost: 3, acquiredAt: `${day}T01:00:00Z`,
      }))
    : [];
  const call = (name, args = {}) => world.tools().find((t) => t.name === name).handler(args);
  return { world, call, cleanup: async () => { await world.stop().catch(() => {}); rmSync(dir, { recursive: true, force: true }); } };
}

test('跨年窗口门禁：12-16 无预告、12-17 有预告、12-29 拒、12-30～01-02 可起锅、01-03 拒', () => {
  const recipe = FESTIVAL_RECIPES.find((r) => r.name === NYE_DISH);
  assert.ok(recipe);
  const win27 = resolveFestivalWindowForIds(['new_years_eve', 'new_year'], '2026-12-27');
  assert.equal(win27.windowText, '12-30～01-02');
  assert.equal(win27.daysLeft, 4, '倒计时以节日本日（12-31）为基准');
  assert.equal(win27.isActive, false);
  const win17 = resolveFestivalWindowForIds(['new_years_eve', 'new_year'], '2026-12-17');
  assert.equal(win17.daysLeft, 14);
  assert.equal(win17.windowText, '12-30～01-02');
  const win16 = resolveFestivalWindowForIds(['new_years_eve', 'new_year'], '2026-12-16');
  assert.equal(win16.daysLeft, 15);
  const win0102 = resolveFestivalWindowForIds(['new_years_eve', 'new_year'], '2027-01-02');
  assert.equal(win0102.isActive, true);
  assert.equal(win0102.daysLeft, 0);
  assert.equal(win0102.windowText, '12-30～01-02');
  const win0103 = resolveFestivalWindowForIds(['new_years_eve', 'new_year'], '2027-01-03');
  assert.equal(win0103.isActive, false);
  assert.equal(win0103.daysLeft, 362);

  for (const [day, expectOpen] of [
    ['2026-12-16', false], ['2026-12-17', false], ['2026-12-27', false], ['2026-12-29', false],
    ['2026-12-30', true], ['2026-12-31', true], ['2027-01-01', true], ['2027-01-02', true], ['2027-01-03', false],
  ]) {
    const { s, now } = mkPrep(day);
    const res = applyCookRecipe(s, NYE_DISH, 'store', now, { customRecipes: [recipe], dateKey: day, roll: 0.5 });
    assert.equal(res.ok, expectOpen, `${day} 烹饪门禁应为 ${expectOpen ? '可起锅' : '拒绝'}：${res.reason ?? ''}`);
    if (!expectOpen) assert.match(res.reason ?? '', /节庆限定菜，仅在 12-30～01-02 开放烹饪/);
  }
  const { s: s16 } = mkPrep('2026-12-16');
  const { s: s17 } = mkPrep('2026-12-17');
  const { s: s27 } = mkPrep('2026-12-27');
  const up16 = buildUpcomingFestivalRecipePreviews(s16, '2026-12-16', 14);
  const up17 = buildUpcomingFestivalRecipePreviews(s17, '2026-12-17', 14);
  const up27 = buildUpcomingFestivalRecipePreviews(s27, '2026-12-27', 14);
  assert.equal(up16.some((r) => r.name === NYE_DISH), false, '12-16 超出 14 天预告窗口应为无');
  const r17 = up17.find((r) => r.name === NYE_DISH);
  assert.ok(r17, '12-17 应出现跨年预告');
  assert.equal(r17.daysLeft, 14);
  assert.equal(r17.windowText, '12-30～01-02');
  const r27 = up27.find((r) => r.name === NYE_DISH);
  assert.ok(r27);
  assert.equal(r27.daysLeft, 4);
});

test('2027-01-02 图鉴/菜单/门禁一致：跨年组开放、窗口不拼明年、缺料不标材料齐', async () => {
  const { world, call, cleanup } = await bootWorld('2027-01-02', true);
  try {
    const snap = await world.panelInvoke('career', 'snapshot');
    const c = snap.career;
    assert.equal(c.recipes.some((r) => r.name === NYE_DISH), true, '窗口内应进入可做列表');
    assert.equal(c.upcomingFestivalRecipes.some((r) => r.name === NYE_DISH), false, '已开放菜不应混入未来预告');
    const menu = (await call('life_cook', { action: 'menu' })).text;
    assert.ok(menu.includes(NYE_DISH), '菜单应列许愿饮');
    const cook = await call('life_cook', { action: 'cook', recipe: NYE_DISH });
    assert.match(cook.text, /起锅用巨峰紫葡萄/, '窗口内应允许起锅');
    assert.equal(c.allFestivalRecipes.filter((g) => !g.openForCooking && g.recipes.some((r) => r.openForCooking)).length, 0,
      '不得再出现组未开放但组内菜开放');
    const grp = c.allFestivalRecipes.find((g) => g.festivalName === '跨年夜');
    assert.ok(grp);
    assert.equal(grp.openForCooking, true);
    assert.equal(grp.daysLeft, 0);
    assert.equal(grp.windowText, '12-30～01-02');
    const drink = grp.recipes.find((r) => r.name === NYE_DISH);
    assert.equal(drink.openForCooking, true);
    assert.equal(drink.windowText, '12-30～01-02');
    assert.equal(drink.windowText.includes('/'), false, '窗口不得混入下一年度窗口');
    assert.equal(drink.missingLabels.length, 0);
    const browse = buildFestivalBrowseText(world.state, '2027-01-02');
    assert.match(browse, /独立共 149 道/);
    assert.match(browse, /◆ 元旦\(new_year\) 7道｜节窗12-31～01-02\[开放中\]｜跨节菜窗12-30～01-02\[共享开放中\]/);
    assert.match(browse, /◆ 跨年夜\(new_years_eve\) 7道｜节窗12-30～01-01\[本节已闭\]｜跨节菜窗12-30～01-02\[跨节开放2道\]/);
    assert.doesNotMatch(browse, /当前可做|距今 \d+ 天|363 天/);
    const detail = buildFestivalBrowseText(world.state, '2027-01-02', 'new_years_eve');
    assert.match(detail, /【节庆菜谱详情 · 跨年夜（new_years_eve）· 本节 7 道 \/ 全年独立共 149 道】/);
    assert.match(detail, /^节庆组窗口：12-30～01-01（本节庆窗口已闭，组内跨节共享菜开放中）$/m);
    assert.match(detail, /^跨节共享菜窗口：12-30～01-02（跨节共享菜开放中，共 2 道）$/m);
    assert.match(detail, /跨年十二颗紫葡萄许愿饮\[家常\]\[材料齐·可做\]（菜窗 12-30～01-02·跨节:跨年夜\/元旦）/);
    assert.match(detail, /跨年清汤荞麦长寿面\[家常\]\[缺料待备\]/);
    assert.doesNotMatch(detail, /当前可做|距今 \d+ 天|2028/);
  } finally {
    await cleanup();
  }

  const empty = await bootWorld('2027-01-02', false);
  try {
    const snap = await empty.world.panelInvoke('career', 'snapshot');
    const c = snap.career;
    const grp = c.allFestivalRecipes.find((g) => g.festivalName === '跨年夜');
    const drink = grp.recipes.find((r) => r.name === NYE_DISH);
    assert.equal(drink.openForCooking, true, '空仓时窗口开放仍应为真');
    assert.ok(drink.missingLabels.length > 0, '空仓应明确缺料');
    const detailEmpty = buildFestivalBrowseText(empty.world.state, '2027-01-02', 'new_years_eve');
    assert.match(detailEmpty, /跨年十二颗紫葡萄许愿饮\[家常\]\[缺料待备\]/);
    assert.doesNotMatch(detailEmpty, /跨年十二颗紫葡萄许愿饮\[家常\]\[材料齐·可做\]/);
  } finally {
    await empty.cleanup();
  }
});

test('2027-02-06 北方小年/南方小年/除夕组状态一致，且 2029-12-27 跨年预告恢复', async () => {
  const { world, cleanup } = await bootWorld('2027-02-06', false);
  try {
    const snap = await world.panelInvoke('career', 'snapshot');
    const c = snap.career;
    assert.equal(c.allFestivalRecipes.filter((g) => !g.openForCooking && g.recipes.some((r) => r.openForCooking)).length, 0);
    for (const name of ['北方小年', '南方小年', '除夕']) {
      const grp = c.allFestivalRecipes.find((g) => g.festivalName === name);
      assert.ok(grp, `应存在${name}组`);
      assert.equal(grp.openForCooking, true, `${name}组在春节窗口内应显示组内窗口开放`);
      assert.equal(grp.windowText.includes('2028'), false);
      assert.equal(grp.windowText.includes('01-18') || grp.windowText.includes('01-19'), false, `${name}组窗口不得混入下一年度`);
    }
    const browse = buildFestivalBrowseText(world.state, '2027-02-06');
    assert.match(browse, /◆ 北方小年\(xiaonian_north\) 7道｜节窗01-29～01-31\[本节已闭\]｜跨节菜窗01-29～02-01 \/ 02-03～02-14\[跨节开放\d+道\]/);
    assert.match(browse, /◆ 除夕\(chuxi\) 12道｜节窗02-03～02-05\[本节已闭\]｜跨节菜窗01-29～02-01 \/ 02-03～02-14\[跨节开放\d+道\]/);
    const detailChuxi = buildFestivalBrowseText(world.state, '2027-02-06', 'chuxi');
    assert.match(detailChuxi, /【节庆菜谱详情 · 除夕（chuxi）· 本节 12 道 \/ 全年独立共 149 道】/);
    assert.match(detailChuxi, /^节庆组窗口：02-03～02-05（本节庆窗口已闭，组内跨节共享菜开放中）$/m);
    assert.match(detailChuxi, /^跨节共享菜窗口：01-29～02-01 \/ 02-03～02-14（跨节共享菜开放中，共 12 道）$/m);
    assert.doesNotMatch(browse, /当前可做|距今 \d+ 天|2028|01-18|01-19/);
    assert.doesNotMatch(detailChuxi, /2028|01-18|01-19/);
  } finally {
    await cleanup();
  }

  assert.equal(FESTIVAL_DATES.new_year[2030], '2030-01-01');
  const { s, now } = mkPrep('2029-12-27');
  const up = buildUpcomingFestivalRecipePreviews(s, '2029-12-27', 14);
  const nye = up.find((r) => r.name === NYE_DISH);
  assert.ok(nye, '2029-12-27 静态表末端仍应有跨年预告');
  assert.equal(nye.daysLeft, 4);
  assert.equal(nye.windowText, '12-30～01-02');
  const win = resolveFestivalWindowForIds(['new_years_eve', 'new_year'], '2029-12-27');
  assert.equal(win.windowText, '12-30～01-02');
  assert.equal(win.daysLeft, 4);
  const upcoming = getUpcomingFestivals('2029-12-27', 2);
  assert.equal(upcoming[0]?.id, 'new_years_eve');
  assert.equal(upcoming[0]?.daysLeft, 4);
  const recipe = FESTIVAL_RECIPES.find((r) => r.name === NYE_DISH);
  const cook = applyCookRecipe(s, NYE_DISH, 'store', now, { customRecipes: [recipe], dateKey: '2029-12-27', roll: 0.5 });
  assert.equal(cook.ok, false);
  assert.match(cook.reason ?? '', /仅在 12-30～01-02 开放烹饪/, '12-29/27 门禁仍应拒绝起锅');
  const browse2029 = buildFestivalBrowseText(s, '2029-12-27');
  assert.match(browse2029, /独立共 149 道/);
  assert.match(browse2029, /◆ 跨年夜\(new_years_eve\) 7道｜节窗12-30～01-01\[距正日4天\]｜跨节菜窗12-30～01-02\[未开\]/);
  assert.match(browse2029, /【14 天内将开预告/);
  assert.match(browse2029, /跨年十二颗紫葡萄许愿饮/);
});

test('panel-3.17.1-cdcaefce3fb7.js 图鉴状态区分：主节日/开放窗口/材料齐备，不再误标当前可做', async () => {
  const prevDoc = globalThis.document;
  const prevWin = globalThis.window;
  const { doc } = makeDom();
  globalThis.document = doc;
  globalThis.window = { document: doc };
  try {
    const panelSrc = readFileSync(new URL('../web/panel-3.17.1-cdcaefce3fb7.js', import.meta.url), 'utf8');
    assert.doesNotMatch(panelSrc, /当前可做|距今 \$\{grp\.daysLeft\}/);
    assert.match(panelSrc, /主节日：\$\{grp\.festivalName\}/);
    assert.match(panelSrc, /距节日本日 \$\{rc\.daysLeft\} 天/);

    const panelMod = await import(`../web/panel-3.17.1-cdcaefce3fb7.js?festival315=${Date.now()}`);
    for (const [day, checks] of [
      ['2027-01-02', ['主节日：跨年夜', '组内开放窗口 12-30～01-02', '组内菜谱窗口开放中', '缺料待备']],
      ['2027-02-06', ['主节日：北方小年', '组内开放窗口 01-29～02-01 / 02-03～02-14', '组内菜谱窗口开放中', '缺料待备']],
    ]) {
      const { world, cleanup } = await bootWorld(day, false);
      let root;
      try {
        const snap = await world.panelInvoke('career', 'snapshot');
        root = doc.createElement('div');
        doc.body.append(root);
        await panelMod.default.panels.career.mount({
          root, language: 'zh', initialSubTab: 'workbenches', initialStudioTab: 'cooking',
          invoke: async () => snap, timeout: () => 0,
        });
        const text = root.textContent;
        for (const c of checks) assert.ok(text.includes(c), `${day} 面板应包含「${c}」`);
        assert.equal(text.includes('当前可做'), false, `${day} 面板不得标当前可做`);
        assert.equal(text.includes('距今'), false, `${day} 面板不再以模糊「距今」标注窗口`);
        if (day === '2027-01-02') {
          assert.ok(findOne(root, (n) => n.attrs?.['data-all-fest-recipes'] === '1'), '应渲染全年节庆菜谱图鉴折叠区');
        }
      } finally {
        await cleanup();
        root?.remove();
      }
    }
  } finally {
    globalThis.document = prevDoc;
    globalThis.window = prevWin;
  }
});
