import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { LIFE_DEFAULTS } from '../src/config.ts';
import { LifeWorld } from '../src/world.ts';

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
      this.open = false;
      this.checked = false;
      this.value = '';
      this.type = '';
      this.title = '';
      this.src = '';
      this.alt = '';
      this._text = '';
      this.listeners = {};
      this.ownerDocument = null;
    }
    setAttribute(k, v) { this.attrs[k] = String(v); if (k === 'id') this.id = String(v); }
    removeAttribute(k) { delete this.attrs[k]; }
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
    createTextNode(t) { const n = new Node('#text'); n._text = String(t ?? ''); return n; },
    getElementById(id) { return findOne(doc.head, (x) => x.id === id) || findOne(doc.body, (x) => x.id === id); },
    execCommand() { return true; },
  };
  doc.head.ownerDocument = doc;
  doc.body.ownerDocument = doc;
  return { doc };
}

function findOne(node, pred) {
  if (!node) return null;
  if (pred(node)) return node;
  for (const ch of node.children || []) { const hit = findOne(ch, pred); if (hit) return hit; }
  return null;
}
function findAll(node, pred, out = []) {
  if (!node) return out;
  if (pred(node)) out.push(node);
  for (const ch of node.children || []) findAll(ch, pred, out);
  return out;
}

test('面板 panel-3.14.2 店铺区：城市分面筛选本地收窄且跨 render/刷新保持，报错明示非实时旧缓存、自定义配方透传', async (t) => {
  const tmp = mkdtempSync(join(tmpdir(), 'life-panel-shop-'));
  const prevDoc = globalThis.document;
  const prevWin = globalThis.window;
  t.after(() => {
    globalThis.document = prevDoc;
    globalThis.window = prevWin;
    rmSync(tmp, { recursive: true, force: true });
  });

  const now = new Date('2026-12-24T14:00:00+08:00');
  const world = new LifeWorld({
    cfg: { ...LIFE_DEFAULTS(), enabled: true, weatherMode: 'builtin' },
    dataDir: tmp,
    botName: '面板测试鱼',
    now: () => now,
  });
  world.host = { log: { info() {}, warn() {}, error() {}, debug() {} }, pushEvent: async (e) => e, pushDeferred() {}, broadcastState() {} };

  const baseSnap = structuredClone(await world.panelInvoke('career', 'snapshot'));
  const townShops = [
    {
      id: 'shp_lz_1', name: '兰州牛肉面茶铺', townId: 'lanzhou-reedpond', townName: '兰州', shopType: 'drink_shop',
      shopTypeName: '茶饮铺', starRating: 4, ownerName: '兰老板', myStampCount: 0, isRegular: false,
      items: [{ id: 'shi_lz_1', itemName: '黑枸杞蜂蜜茶', quality: 'good', unitPrice: 18, stock: 4, effectSummary: '【自定义配方】枸杞蜜润：夜间衰减-6%' }],
    },
    {
      id: 'shp_bj_1', name: '北京同福茶铺', townId: 'beijing', townName: '北京', shopType: 'drink_shop',
      shopTypeName: '茶饮铺', starRating: 4.5, ownerName: '京老板', myStampCount: 1, isRegular: false,
      items: [{ id: 'shi_bj_1', itemName: '茉莉花茶', quality: 'good', unitPrice: 20, stock: 6, effectSummary: '精力+9 娱乐+7' }],
    },
    {
      id: 'shp_bj_2', name: '京城另一家店', townId: 'beijing', townName: '北京', shopType: 'drink_shop',
      shopTypeName: '茶饮铺', starRating: 3.5, ownerName: '京二号', myStampCount: 0, isRegular: false, items: [],
    },
  ];
  const shopTowns = [
    { townId: 'beijing', townName: '北京', count: 2 },
    { townId: 'lanzhou-reedpond', townName: '兰州', count: 1 },
  ];

  const snapAll = {
    ...baseSnap,
    currentTownId: 'lanzhou-reedpond',
    currentTownName: '兰州',
    townShops,
    shopTowns,
    townShopsLoading: false,
    townShopsError: '',
    townShopsUpdatedAt: now.getTime(),
    townShopsTotal: 3,
    myShopTownNotice: '',
  };

  let failNextRefresh = false;
  const { doc } = makeDom();
  globalThis.document = doc;
  globalThis.window = { document: doc };
  const panelMod = await import(`../web/panel-3.17.1-cdcaefce3fb7.js?shopfilter=${Date.now()}`);
  const root = doc.createElement('div');
  doc.body.append(root);

  const invokeCalls = [];
  const invoke = async (method, args) => {
    invokeCalls.push({ method, args });
    if (method === 'snapshot') return structuredClone(snapAll);
    if (method === 'listShops') {
      if (failNextRefresh) {
        return {
          ...structuredClone(snapAll),
          ok: false,
          reason: '鱼的小店目录这次没拉成功：模拟总服拒绝。本地保留上次旧缓存。',
          townShopsError: '模拟总服拒绝',
          myShopTownNotice: '自家店仍挂在旧城（townId:beijing），自动对齐失败',
        };
      }
      return structuredClone(snapAll);
    }
    return { ok: true };
  };

  await panelMod.default.panels.career.mount({
    root, language: 'zh', initialSubTab: 'shop', invoke, timeout: () => 0,
  });

  const bodyText = () => root.textContent;
  const filterButtons = () => findAll(root, (n) => n.tagName === 'BUTTON' && /^(全部城市|本城·|北京（|兰州（)/.test(n.textContent));

  // 1) 默认全部城市：3 家都展示，城市标签、shop_id、自定义配方摘要都透传
  assert.ok(bodyText().includes('全部城市（3）'), '存在全部城市分面按钮');
  assert.ok(bodyText().includes('本城·兰州（1）'), '存在本城分面按钮');
  assert.ok(bodyText().includes('北京（2）'), '存在北京分面按钮');
  assert.ok(bodyText().includes('筛选命中 3 家（缓存总计 3 家）'));
  assert.ok(bodyText().includes('「北京同福茶铺」【北京】'), '他城店带城市标签');
  assert.ok(bodyText().includes('「兰州牛肉面茶铺」【兰州·本城】'), '本城店标注本城');
  assert.ok(bodyText().includes('复制店号'), '展示复制店号按钮');
  assert.ok(findAll(root, (n) => n.tagName === 'BUTTON' && String(n.title || '').includes('shp_bj_1')).length >= 1, '按钮 title 携带小店编号');
  assert.ok(bodyText().includes('【自定义配方】枸杞蜜润'), '展示快照自定义配方效果摘要');

  // 2) 点击「本城·兰州（1）」本地筛选：不发起新网络请求、列表只剩兰州店
  invokeCalls.length = 0;
  const btnLocal = filterButtons().find((b) => b.textContent.startsWith('本城·兰州'));
  assert.ok(btnLocal, '找到本城筛选按钮');
  btnLocal.click();
  assert.equal(invokeCalls.length, 0, '本地城市筛选不发任何 invoke 请求');
  assert.ok(bodyText().includes('筛选命中 1 家（缓存总计 3 家）'));
  assert.ok(bodyText().includes('兰州牛肉面茶铺'));
  assert.ok(!bodyText().includes('「北京同福茶铺」'), '筛选后北京店不再渲染');

  // 3) 跨完整 render（模拟点击刷新重新拉到新 snapshot）筛选状态仍保持
  const btnRefresh = findOne(root, (n) => n.tagName === 'BUTTON' && n.textContent === '刷新小店与演出目录');
  assert.ok(btnRefresh, '存在刷新按钮');
  btnRefresh.click();
  await new Promise((r) => setTimeout(r, 30));
  assert.equal(invokeCalls.filter((c) => c.method === 'listShops').length, 1, '刷新按钮触发 listShops');
  assert.ok(bodyText().includes('筛选命中 1 家（缓存总计 3 家）'), '重新拉取 snapshot 重绘后仍保持「本城·兰州」筛选状态');

  // 4) 点击「北京（2）」切到北京 -> 2 家北京店显示、兰州店不显示
  const btnBj = filterButtons().find((b) => b.textContent.startsWith('北京（2）'));
  btnBj.click();
  assert.ok(bodyText().includes('筛选命中 2 家（缓存总计 3 家）'));
  assert.ok(bodyText().includes('「北京同福茶铺」'));
  assert.ok(bodyText().includes('「京城另一家店」'));
  assert.ok(!bodyText().includes('兰州牛肉面茶铺'));

  // 5) 模拟刷新失败：切回全部城市后触发失败 listShops -> 红条明示「非实时最新数据」、myShopTownNotice 显示、旧缓存仍可见
  filterButtons().find((b) => b.textContent.startsWith('全部城市')).click();
  failNextRefresh = true;
  btnRefresh.click();
  await new Promise((r) => setTimeout(r, 30));
  const errBar = findOne(root, (n) => n.className.includes('lf-feedback') && n.className.includes('err') && n.textContent.includes('店铺目录刷新失败'));
  assert.ok(errBar, '刷新失败时出现 lf-feedback err 红条');
  assert.ok(errBar.textContent.includes('模拟总服拒绝'));
  assert.ok(errBar.textContent.includes('非实时最新数据') && errBar.textContent.includes('缓存'), '红条明确说明下方是上次缓存非实时数据');
  assert.ok(bodyText().includes('自家店城市同步：自家店仍挂在旧城'), '展示自家店城市同步异常提示');
  assert.ok(bodyText().includes('筛选命中 3 家'), '失败时旧缓存仍在页面上可见');
  assert.ok(bodyText().includes('上次成功拉取：') && !bodyText().includes('上次成功拉取：尚未成功拉取'), '显示上次成功拉取时间');
});
