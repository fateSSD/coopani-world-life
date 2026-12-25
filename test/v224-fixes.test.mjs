import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, relative, sep } from 'node:path';
import { LIFE_DEFAULTS } from '../src/config.ts';
import { applyRentFarm, calcProfit20SellUnitPrice } from '../src/farm.ts';
import { readLedgerV2 } from '../src/ledger.ts';
import { enrichWorkOutputForUi } from '../src/recipes.ts';
import { getMergedRecipes } from '../src/workshop.ts';
import {
  advance,
  applyWork,
  freshState,
  settleStallAutoBuybacks,
  sickRefusal,
  sickRestAdvice,
} from '../src/state.ts';
import { createZipBuffer } from '../src/workshop-schema.ts';
import { LifeWorld } from '../src/world.ts';

function collectFilesForZip(rootDir) {
  const out = [];
  const walk = (dir) => {
    for (const ent of readdirSync(dir, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name))) {
      const full = join(dir, ent.name);
      if (ent.isDirectory()) walk(full);
      else if (ent.isFile()) {
        out.push({ path: relative(rootDir, full).split(sep).join('/'), data: readFileSync(full) });
      }
    }
  };
  walk(rootDir);
  return out;
}

function makeFakeHost() {
  return {
    log: { trace() {}, debug() {}, info() {}, warn() {}, error() {} },
    pushEvent: async (e) => e,
    store: {},
    drainPendingEvents: async () => [],
    broadcastState: () => {},
  };
}

function findAll(node, pred, out = []) {
  if (!node) return out;
  if (pred(node)) out.push(node);
  for (const ch of node.children || []) findAll(ch, pred, out);
  return out;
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

function makeRichDom() {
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
      this.accept = '';
      this._text = '';
      this.listeners = {};
      this.ownerDocument = null;
    }
    setAttribute(k, v) {
      this.attrs[k] = String(v);
      if (k === 'id') this.id = String(v);
    }
    getAttribute(k) { return this.attrs[k] ?? null; }
    removeAttribute(k) {
      delete this.attrs[k];
      if (k === 'id') this.id = '';
    }
    append(...nodes) {
      for (const n of nodes) {
        if (n === null || n === undefined) continue;
        if (typeof n === 'string' || typeof n === 'number') {
          const t = new Node('#text');
          t._text = String(n);
          t.parentNode = this;
          this.children.push(t);
        } else if (n.tagName === '#FRAGMENT') {
          this.append(...n.children);
        } else {
          n.parentNode = this;
          this.children.push(n);
        }
      }
    }
    prepend(...nodes) {
      for (const n of [...nodes].reverse()) {
        if (n === null || n === undefined) continue;
        if (typeof n === 'string' || typeof n === 'number') {
          const t = new Node('#text');
          t._text = String(n);
          t.parentNode = this;
          this.children.unshift(t);
        } else {
          n.parentNode = this;
          this.children.unshift(n);
        }
      }
    }
    remove() {
      if (!this.parentNode) return;
      this.parentNode.children = this.parentNode.children.filter((c) => c !== this);
      this.parentNode = null;
    }
    addEventListener(ev, fn) { (this.listeners[ev] ??= []).push(fn); }
    dispatchEvent(evOrType, extra = {}) {
      const evObj = typeof evOrType === 'string'
        ? { type: evOrType, target: this, clientX: 40, clientY: 50, preventDefault() {}, ...extra }
        : { target: this, clientX: 40, clientY: 50, preventDefault() {}, ...evOrType };
      for (const fn of this.listeners[evObj.type] || []) fn(evObj);
    }
    click() { this.dispatchEvent('click'); }
    focus() { this.dispatchEvent('focus'); }
    getBoundingClientRect() {
      return { left: 20, top: 30, right: 160, bottom: 58, width: 140, height: 28 };
    }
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
    createDocumentFragment() { const n = new Node('#FRAGMENT'); n.ownerDocument = doc; return n; },
    getElementById(id) { return findOne(doc.head, (x) => x.id === id) || findOne(doc.body, (x) => x.id === id); },
    addEventListener() {},
    execCommand() { return true; },
  };
  doc.head.ownerDocument = doc;
  doc.body.ownerDocument = doc;
  return { doc, Node };
}

const flushMicrotasks = () => new Promise((resolve) => setTimeout(resolve, 25));

test('v2.2.4 #1：单机 20% 净利直卖、cost 计算、防二次回购与联机 72h 同公式统一收购', async () => {
  // 1) 公式边界核验
  assert.equal(calcProfit20SellUnitPrice(50, 18), 24);
  assert.equal(calcProfit20SellUnitPrice(84, 2), 18);
  assert.equal(calcProfit20SellUnitPrice(1, 1), 1);
  assert.equal(calcProfit20SellUnitPrice(5, 10), 5);

  const tmp = mkdtempSync(join(tmpdir(), 'life-v224-s1-'));
  let now = new Date('2026-12-08T14:00:00+08:00');
  try {
    const world = new LifeWorld({
      cfg: { ...LIFE_DEFAULTS(), enabled: true, weatherMode: 'builtin', hubUrl: '' },
      dataDir: tmp,
      botName: 'Chloe',
      now: () => now,
    });
    await world.start(makeFakeHost());

    // 放入作品仓成品（售价 84，单份材料成本按工坊配方 2 元 -> 预期卖出 2 + round(82 * 0.2) = 18 元）
    world.state.workOutputs.push({
      id: 'wo-tea-exq',
      jobId: 'wb_tea_blend',
      jobName: '草木手信台',
      domain: 'craft',
      name: '节气拼配花果茶罐',
      quality: 'exquisite',
      qualityLabel: '臻品',
      value: 84,
      count: 2,
      createdAt: now.toISOString(),
    });
    // 同时放一件入柜锁定物品，确认摆摊时不会被吞扣
    world.state.workOutputs.push({
      id: 'wo-cab-lock',
      jobId: 'wb_tea_blend',
      jobName: '草木手信台',
      domain: 'craft',
      name: '节气拼配花果茶罐',
      quality: 'exquisite',
      qualityLabel: '臻品',
      value: 90,
      count: 1,
      lockedInCabinet: true,
      createdAt: now.toISOString(),
    });

    const stallTool = world.tools().find((t) => t.name === 'life_stall');
    assert.ok(stallTool);
    const ownBefore = world.state.money.ownCash;
    const res = await stallTool.handler({
      action: 'post',
      item: '节气拼配花果茶罐',
      price: 84,
      stock: 1,
    });
    assert.equal(res.isError, undefined, `单机直卖不应报错：${res.text}`);
    assert.match(res.text, /单机.*20%|按20%净利/);

    const soldRec = world.state.stallRecords.find((r) => r.soldOffline && r.item === '节气拼配花果茶罐');
    assert.ok(soldRec, '应写入已单机直卖完结的 stallRecord');
    assert.equal(soldRec.stock, 0);
    assert.equal(world.state.workOutputs.find((w) => w.id === 'wo-tea-exq')?.count, 1, '应仅扣减 1 份可售成品');
    assert.equal(world.state.workOutputs.find((w) => w.id === 'wo-cab-lock')?.count, 1, '入柜锁死成品绝不可扣减');

    const gained = world.state.money.ownCash - ownBefore;
    assert.equal(gained, 16, `扣 2 元备货成本后净赚应为 16 元（+18 卖出 - 2 成本），实际+${gained}`);

    const ledgerRows = readLedgerV2(tmp, 50).filter((l) => l.source === 'stall_offline_sale');
    assert.equal(ledgerRows.length, 1, '应记入一笔 stall_offline_sale 收入流水');
    assert.equal(ledgerRows[0].amount, 18, '账本毛收入应记单机折算卖出价 18 元');
    assert.equal(ledgerRows[0].kind, 'income');

    // 推进 73h，确认已单机卖出的记录绝不触发 72h 二次回购
    const afterSellOwn = world.state.money.ownCash;
    const doubleBuyback = settleStallAutoBuybacks(world.state, now.getTime() + 73 * 3_600_000);
    assert.equal(doubleBuyback.length, 0);
    assert.equal(world.state.money.ownCash, afterSellOwn);

    // 2) 联机模式下 72h 统一收购也使用 calcProfit20SellUnitPrice + cashUnitCost（50 元成本 18 元 -> 24 元）
    const sOnline = freshState(now);
    const baseOwn = sOnline.money.ownCash;
    sOnline.stallRecords = [{
      id: 'st-online-72h',
      item: '手冲风味单品特调',
      category: 'craft',
      unitPrice: 50,
      stock: 1,
      unitCost: 18,
      totalCost: 18,
      cashUnitCost: 18,
      usedPantry: 0,
      postedAt: now.toISOString(),
      expiresAt: new Date(now.getTime() + 3 * 86_400_000).toISOString(),
      listedAtMs: now.getTime(),
      autoBuybackHours: 72,
    }];
    const settled = settleStallAutoBuybacks(sOnline, now.getTime() + 72 * 3_600_000);
    assert.equal(settled.length, 1);
    assert.equal(settled[0].unitPrice, 24);
    assert.equal(settled[0].total, 24);
    assert.equal(sOnline.money.ownCash, baseOwn + 24);
  } finally {
    rmSync(tmp, { recursive: true, force: true });
  }
});

test('v2.2.4 #2：工坊市场卡片支持停用/启用与两步确认卸载', async () => {
  const repoRoot = join(import.meta.dirname, '..');
  const sampleDir = join(repoRoot, 'examples', 'sample_chengdu_pack');
  const zipB64 = createZipBuffer(collectFilesForZip(sampleDir)).toString('base64');
  const tmp = mkdtempSync(join(tmpdir(), 'life-v224-ws-'));
  const prevDoc = globalThis.document;
  const prevWin = globalThis.window;

  try {
    const world = new LifeWorld({
      cfg: { ...LIFE_DEFAULTS(), enabled: true, weatherMode: 'builtin', workshopCatalogUrl: '' },
      dataDir: tmp,
      botName: 'Chloe',
      now: () => new Date('2026-12-08T15:00:00+08:00'),
    });
    await world.start(makeFakeHost());
    const imp = await world.panelInvoke('extensions', 'importZip', [{ base64: zipB64, fileName: 'sample_chengdu_pack.zip' }]);
    assert.equal(imp.ok, true);

    const { doc } = makeRichDom();
    globalThis.document = doc;
    globalThis.window = { document: doc, innerWidth: 1280, innerHeight: 800 };

    const panelMod = await import(`../web/panel-3.12.0.js?v224ws=${Date.now()}`);
    const panels = panelMod.default.panels;
    const root = doc.createElement('div');
    doc.body.append(root);

    await panels.extensions.mount({
      root,
      language: 'zh',
      invoke: async (method, args) => {
        if (method === 'fetchCatalog') {
          return {
            ok: true,
            catalogUrl: 'mock://catalog',
            packs: [{
              modId: 'sample_chengdu_pack',
              name: '锦城茶馆风物包',
              version: '1.0.0',
              author: 'fateSSD',
              description: '测试工坊市场直接停用/卸载',
              tags: ['city'],
            }],
          };
        }
        return await world.panelInvoke('extensions', method, args || []);
      },
      timeout: () => 0,
    });

    const isVisible = (node) => {
      let cur = node;
      while (cur) {
        if (cur.hidden) return false;
        cur = cur.parentNode;
      }
      return true;
    };

    const wsTab = findOne(root, (n) => n.tagName === 'BUTTON' && n.textContent.includes('创意工坊'));
    assert.ok(wsTab, '应渲染创意工坊顶栏页签');
    wsTab.click();

    const marketTab = findOne(root, (n) => isVisible(n) && n.tagName === 'BUTTON' && n.textContent === '工坊市场');
    assert.ok(marketTab, '应渲染工坊市场页签按钮');
    marketTab.click();
    await flushMicrotasks();

    // 在工坊市场当前可见卡片中直接应渲染「停用」与「卸载」按钮（不依赖切回已装列表）
    const disableBtn = findOne(root, (n) => isVisible(n) && n.tagName === 'BUTTON' && n.textContent === '停用');
    const uninstallBtn = findOne(root, (n) => isVisible(n) && n.tagName === 'BUTTON' && n.textContent === '卸载');
    assert.ok(disableBtn, '工坊市场已装卡片应直接提供停用按钮');
    assert.ok(uninstallBtn, '工坊市场已装卡片应直接提供卸载按钮');

    // 点击工坊市场「停用」-> 卡片当场刷新变成「启用」
    disableBtn.click();
    await flushMicrotasks();
    const enableBtn = findOne(root, (n) => isVisible(n) && n.tagName === 'BUTTON' && n.textContent === '启用');
    assert.ok(enableBtn, '工坊市场停用后应立刻切换为启用');

    // 点击工坊市场「卸载」-> 二次确认「确认卸载」-> 完成卸载，市场恢复可「安装」按钮
    const uninstallBtn2 = findOne(root, (n) => isVisible(n) && n.tagName === 'BUTTON' && n.textContent === '卸载');
    uninstallBtn2.click();
    const confirmBtn = findOne(root, (n) => isVisible(n) && n.tagName === 'BUTTON' && n.textContent === '确认卸载');
    assert.ok(confirmBtn, '点卸载后应展开二次确认按钮');
    confirmBtn.click();
    await flushMicrotasks();

    const snapAfter = await world.panelInvoke('extensions', 'snapshot', []);
    assert.equal(snapAfter.workshop.installedPacks.some((p) => p.modId === 'sample_chengdu_pack'), false, '卸载后工坊包应彻底移除');
    const installBtn = findOne(root, (n) => isVisible(n) && n.tagName === 'BUTTON' && n.textContent === '一键安装');
    assert.ok(installBtn, '卸载后工坊市场卡片应恢复为一键安装按钮');
  } finally {
    globalThis.document = prevDoc;
    globalThis.window = prevWin;
    rmSync(tmp, { recursive: true, force: true });
  }
});

test('v2.2.4 #3 & #4：成品品质标签、悬停明细浮层、下拉栏/点击一键填入与单机卖出按钮', async () => {
  const tmp = mkdtempSync(join(tmpdir(), 'life-v224-ui-'));
  const prevDoc = globalThis.document;
  const prevWin = globalThis.window;
  const now = new Date('2026-12-08T15:30:00+08:00');

  try {
    const world = new LifeWorld({
      cfg: { ...LIFE_DEFAULTS(), enabled: true, weatherMode: 'builtin', hubUrl: '' },
      dataDir: tmp,
      botName: 'Chloe',
      now: () => now,
    });
    await world.start(makeFakeHost());

    // 放入同名不同品质作品仓成品 + 锁定入柜成品 + 成品菜 + 储物篮
    world.state.workOutputs.push(
      {
        id: 'wo-tea-common',
        jobId: 'wb_tea_blend',
        jobName: '草木手信台',
        domain: 'craft',
        name: '节气拼配花果茶罐',
        quality: 'common',
        qualityLabel: '普通',
        value: 46,
        count: 1,
        createdAt: now.toISOString(),
      },
      {
        id: 'wo-tea-exq',
        jobId: 'wb_tea_blend',
        jobName: '草木手信台',
        domain: 'craft',
        name: '节气拼配花果茶罐',
        quality: 'exquisite',
        qualityLabel: '臻品',
        value: 84,
        count: 2,
        createdAt: now.toISOString(),
      },
      {
        id: 'wo-tea-cab',
        jobId: 'wb_tea_blend',
        jobName: '草木手信台',
        domain: 'craft',
        name: '独占陈列茶罐',
        quality: 'fine',
        qualityLabel: '精品',
        value: 72,
        count: 1,
        lockedInCabinet: true,
        createdAt: now.toISOString(),
      },
    );
    world.state.cookedDishes.push({
      id: 'dish-1',
      recipeId: 'scallion_noodles',
      name: '葱油拌面',
      qty: 1,
      unitCost: 4,
      foodGain: 38,
      funGain: 6,
      tier: 'simple',
      quality: 'good',
      qualityLabel: '良品',
      cookedAt: now.toISOString(),
    });
    world.state.pantry.push({
      id: 'pan-1',
      itemId: 'scallion',
      name: '香葱',
      qty: 3,
      freshVeg: true,
      origin: 'home-grown',
      unitCost: 2,
      acquiredAt: now.toISOString(),
    });

    const enriched = enrichWorkOutputForUi(world.state.workOutputs[1]);
    assert.ok(enriched.effectSummary && enriched.effectSummary.length > 0);
    assert.equal(enriched.qualityLabel, '臻品');

    const { doc } = makeRichDom();
    globalThis.document = doc;
    globalThis.window = { document: doc, innerWidth: 1280, innerHeight: 800 };

    const panelMod = await import(`../web/panel-3.12.0.js?v224ui=${Date.now()}`);
    const panels = panelMod.default.panels;
    const root = doc.createElement('div');
    doc.body.append(root);

    await panels.career.mount({
      root,
      language: 'zh',
      invoke: async (method, args) => await world.panelInvoke('career', method, args || []),
      timeout: () => 0,
    });

    // #3 品质标签（区分同名不同品质的茶罐）+ mouseenter 自动显示 .lf-hover-tip 浮层
    const qPills = findAll(root, (n) => typeof n.className === 'string' && n.className.includes('lf-q-pill'));
    assert.ok(qPills.some((n) => n.textContent.includes('普通')), '作品仓同款成品应标明「普通」品质标签');
    assert.ok(qPills.some((n) => n.textContent.includes('臻品')), '作品仓同款成品应标明「臻品」品质标签');

    const tip = findOne(root, (n) => n.getAttribute('data-item-hover-tip') === '1');
    assert.ok(tip, '应挂载统一悬浮详情框');
    assert.equal(tip.hidden, true);

    const woChip = findOne(root, (n) => n.getAttribute('data-quality') === 'exquisite' && n.textContent.includes('节气拼配花果茶罐'));
    assert.ok(woChip, '成品芯片应带 data-quality 与效果属性');
    assert.ok(woChip.title && woChip.title.includes('臻品'), '成品应带原生 title 兜底提示');
    woChip.dispatchEvent('mouseenter');
    assert.equal(tip.hidden, false, '指针悬停作品仓成品时应自动展示详细浮层');
    assert.ok(tip.textContent.includes('臻品') && tip.textContent.includes('估值 ¥84'), `浮层内容缺品质/估值：${tip.textContent}`);

    // #4 下拉栏选择与芯片点击自动填入卖出表单，按钮切换单机直卖并成交
    const picker = findOne(root, (n) => n.getAttribute('data-stall-picker') === '1');
    assert.ok(picker, '卖出栏应渲染自有物品下拉选择器');
    const pickerOpts = findAll(picker, (n) => n.tagName === 'OPTION');
    assert.ok(pickerOpts.some((o) => !o.disabled && o.textContent.includes('节气拼配花果茶罐') && o.textContent.includes('臻品')));
    assert.ok(pickerOpts.some((o) => !o.disabled && o.textContent.includes('葱油拌面')));
    assert.ok(pickerOpts.some((o) => !o.disabled && o.textContent.includes('香葱')));
    assert.ok(pickerOpts.some((o) => o.disabled && o.textContent.includes('独占陈列茶罐')), '入柜锁定物品应在下拉栏禁用');

    const exqOpt = pickerOpts.find((o) => !o.disabled && o.textContent.includes('臻品') && o.textContent.includes('节气拼配花果茶罐'));
    assert.ok(exqOpt);
    picker.value = exqOpt.value;
    picker.dispatchEvent('change');

    const itemIn = findOne(root, (n) => n.tagName === 'INPUT' && String(n.placeholder || '').includes('商品名'));
    const priceIn = findOne(root, (n) => n.tagName === 'INPUT' && n.placeholder === '单价');
    const stockIn = findOne(root, (n) => n.tagName === 'INPUT' && n.placeholder === '份数');
    assert.equal(itemIn.value, '节气拼配花果茶罐');
    assert.equal(priceIn.value, '84');
    assert.equal(stockIn.value, '2');

    // 再点一下摆摊卡里可点击的储物篮香葱芯片 -> 自动覆盖填入
    const stallCard = picker.parentNode.parentNode;
    const panChip = findOne(stallCard, (n) => typeof n.className === 'string' && n.className.includes('clickable') && n.textContent.includes('香葱×3'));
    assert.ok(panChip);
    panChip.click();
    assert.equal(itemIn.value, '香葱');

    // 再切回「臻品」茶罐，点击单机直卖按钮完成 1 份直卖
    picker.value = exqOpt.value;
    picker.dispatchEvent('change');
    stockIn.value = '1';

    const postBtn = findOne(root, (n) => n.tagName === 'BUTTON' && n.textContent === '按20%净利单机卖出');
    assert.ok(postBtn, '未连总服时按钮应显示「按20%净利单机卖出」');
    const ownBefore = world.state.money.ownCash;
    postBtn.click();
    await flushMicrotasks();

    assert.ok(world.state.money.ownCash > ownBefore, '点击单机卖出按钮应真实成交并增加 ownCash');
    assert.equal(world.state.workOutputs.find((w) => w.id === 'wo-tea-exq')?.count, 1, '应精确扣减选中臻品茶罐');
    assert.equal(world.state.cookedDishes.find((d) => d.id === 'dish-1')?.qty, 1, '成品菜葱油拌面绝不应被错扣');
  } finally {
    globalThis.document = prevDoc;
    globalThis.window = prevWin;
    rmSync(tmp, { recursive: true, force: true });
  }
});

test('v2.2.4 #5：房租按本地自然日整日结算，拒绝高频碎扣，且更新每日欠租提示', () => {
  const start = new Date('2026-12-01T10:00:00+08:00');
  const s = freshState(start);
  s.home.monthly = 450; // 每天 15 元
  s.money.cash = 1000;
  s.money.ownCash = 1000;
  s.money.allowanceCash = 0;

  let cur = start;
  const rentEvents = [];
  // 每 30 分钟推进一步，持续 48 小时（跨越 12-02 和 12-03 两个自然日）
  for (let i = 0; i < 96; i++) {
    // 保持体力饮食健康，避免触发昏睡或生病干扰房租计费验证
    s.vitals.food = 80;
    s.vitals.energy = 80;
    s.vitals.clean = 80;
    cur = new Date(cur.getTime() + 30 * 60_000);
    const r = advance(s, cur);
    if (r.rent > 0) rentEvents.push({ iso: cur.toISOString(), rent: r.rent, rentDays: r.rentDays });
  }

  assert.equal(rentEvents.length, 2, `跨 2 个自然日只应扣费 2 次（零碎扣），实际=${JSON.stringify(rentEvents)}`);
  assert.deepEqual(rentEvents.map((e) => e.rent), [15, 15]);
  assert.equal(s.money.cash, 970);
  assert.equal(s.rentLastDay, '2026-12-03');

  // 资金不足时的每日房租提示（非旧版「这个月的房租没凑够」）
  const sLow1 = freshState(start);
  sLow1.home.monthly = 450;
  sLow1.money.cash = 5;
  sLow1.money.ownCash = 5;
  const rMiss1 = advance(sLow1, new Date(start.getTime() + 24 * 3_600_000));
  assert.equal(rMiss1.rentMissed, true);
  assert.ok(sLow1.tellable.some((m) => m.text.includes('今天的每日房租没凑够')));
  assert.ok(!sLow1.tellable.some((m) => m.text.includes('这个月的房租没凑够')));

  const sLow3 = freshState(start);
  sLow3.home.monthly = 450;
  sLow3.money.cash = 5;
  sLow3.money.ownCash = 5;
  const rMiss3 = advance(sLow3, new Date(start.getTime() + 72 * 3_600_000));
  assert.equal(rMiss3.rentMissed, true);
  assert.ok(sLow3.tellable.some((m) => m.text.includes('最近 3 天的每日房租没凑够')));
});

test('v2.2.4 #6：区分 exhausted 与 overwork、旅途用酒店措辞、深夜耗尽自动入睡回精', async () => {
  // A. 非打工低精力触发 exhausted（而非 overwork）
  const dayNow = new Date('2026-12-08T14:00:00+08:00');
  const sIdle = freshState(dayNow);
  sIdle.vitals.food = 75;
  sIdle.vitals.clean = 75;
  sIdle.vitals.energy = 12;
  // 概率生病后此用例靠「必挂 exhausted」断言，显式注入固定 rnd（白天 10% 命中）
  advance(sIdle, new Date(dayNow.getTime() + 5 * 60_000), { rnd: () => 0.01 });
  const condExh = sIdle.conditions.find((c) => c.id === 'exhausted');
  assert.ok(condExh, '非打工低精力应触发 exhausted');
  assert.equal(sIdle.conditions.some((c) => c.id === 'overwork'), false, '非打工低精力不应触发 overwork');
  assert.match(condExh.text, /熬狠累垮静养中/);

  // B. 出工班次收工跌到 15 以下仍触发 overwork
  const workStart = new Date('2026-12-08T10:00:00+08:00');
  const sWork = freshState(workStart);
  sWork.vitals.food = 80;
  sWork.vitals.clean = 80;
  sWork.vitals.energy = 21;
  const wRes = applyWork(sWork, '发传单', workStart);
  assert.equal(wRes.ok, true, `发传单应接上：${wRes.reason}`);
  advance(sWork, new Date(workStart.getTime() + 4 * 3_600_000));
  assert.ok(sWork.conditions.some((c) => c.id === 'overwork'), '出工期间收工累垮应触发 overwork');

  // C. 在途/旅居时使用「酒店」而非「不能出家门」（含把家里得的状态带进外地）
  assert.match(sickRestAdvice(true), /酒店/);
  assert.doesNotMatch(sickRestAdvice(true), /不能出家门/);
  const tripRefusal = sickRefusal(sIdle, dayNow, '去逛书店', true);
  assert.ok(tripRefusal && tripRefusal.includes('酒店') && !tripRefusal.includes('不能出家门'), `旅途拒绝语穿帮：${tripRefusal}`);

  const tmp = mkdtempSync(join(tmpdir(), 'life-v224-trip-'));
  try {
    let tripClock = new Date('2026-12-08T15:00:00+08:00');
    writeFileSync(join(tmp, 'journey-public.json'), JSON.stringify({
      phase: 'staying',
      city: { id: 'chengdu', name: '成都' },
      updatedAt: tripClock.toISOString(),
    }), 'utf8');
    const world = new LifeWorld({
      cfg: { ...LIFE_DEFAULTS(), enabled: true, weatherMode: 'builtin' },
      dataDir: tmp,
      botName: 'Chloe',
      now: () => tripClock,
      // 概率生病后此用例靠「必挂 exhausted 且措辞带酒店」断言，注入固定 rnd
      rnd: () => 0.01,
    });
    await world.start(makeFakeHost());
    world.state.vitals.energy = 12;
    tripClock = new Date(tripClock.getTime() + 60_000);
    const statusRes = await world.tools().find((t) => t.name === 'life_status').handler({});
    assert.ok(world.state.conditions.some((c) => c.id === 'exhausted' && c.text.includes('酒店')));
    assert.match(statusRes.text, /酒店/);
    assert.doesNotMatch(statusRes.text, /不能出家门/);
  } finally {
    rmSync(tmp, { recursive: true, force: true });
  }

  // D. 深夜（01:30）空闲且有饱腹触发 exhausted -> 自动倒头睡觉并回血，不再清醒烧干到 0
  const nightNow = new Date('2026-12-09T01:30:00+08:00');
  const sNight = freshState(nightNow);
  sNight.vitals.food = 70;
  sNight.vitals.clean = 70;
  sNight.vitals.energy = 12;
  // 概率生病后此用例靠「深夜必挂 exhausted 并自动入睡」断言，注入固定 rnd（熬夜窗 20% 命中）
  advance(sNight, new Date(nightNow.getTime() + 5 * 60_000), { rnd: () => 0.01 });
  assert.ok(sNight.conditions.some((c) => c.id === 'exhausted'));
  assert.equal(sNight.activity?.id, 'sleep', '深夜累垮且不饿应自动进入 sleep');
  assert.ok(Boolean(sNight.asleepFrom && sNight.asleepUntil), '深夜自动入睡应设置 asleepFrom / asleepUntil');
  const energyAtSleepStart = sNight.vitals.energy;

  advance(sNight, new Date(nightNow.getTime() + 6 * 3_600_000));
  assert.ok(sNight.vitals.energy > energyAtSleepStart + 30, `入睡 6 小时精力应明显回升（${energyAtSleepStart} -> ${sNight.vitals.energy}）`);

  // E. 饿得极低时（food <= 15）深夜 exhausted 不强行昏睡掩盖饥饿
  const sStarve = freshState(nightNow);
  sStarve.vitals.food = 10;
  sStarve.vitals.energy = 12;
  advance(sStarve, new Date(nightNow.getTime() + 5 * 60_000), { rnd: () => 0.01 });
  assert.notEqual(sStarve.activity?.id, 'sleep');
});

test('v2.2.4 #7：审计 P0/P1/P2 回归（单机防刷限额、特产20%净利含本钱、recipes.dishes、租约锚点、成品ID隔离与悬停清理）', async () => {
  // 1. getMergedRecipes 返回 .dishes 且非空（修复 .recipes 报错）
  const merged = getMergedRecipes([{ id: 'dish_demo', name: '葱油面', cost: 6 }], [], { recipes: [] });
  assert.ok(Array.isArray(merged.dishes) && merged.dishes.length === 1);
  assert.equal(merged.recipes, undefined);

  // 2. farm 签约当天不倒追首日日租（L-P1-1）
  const leaseDay = new Date('2026-12-08T10:00:00+08:00');
  const sFarm = freshState(leaseDay);
  sFarm.money.cash = 1000;
  sFarm.money.ownCash = 1000;
  const rf = applyRentFarm(sFarm, leaseDay);
  assert.equal(rf.ok, true);
  assert.equal(sFarm.farmRentLastDay, '2026-12-08');
  const cashAfterLease = sFarm.money.ownCash;
  sFarm.vitals.food = 80;
  sFarm.vitals.energy = 80;
  sFarm.vitals.clean = 80;
  advance(sFarm, new Date('2026-12-08T22:00:00+08:00'));
  assert.equal(sFarm.money.ownCash, cashAfterLease, '签约当天同日推进不得倒扣首日菜地日租');

  // 3. 单机直卖：特产恢复原进价 + 20% 净利；无库存直卖超过 5 份与同日第 3 单拦截；同品成品按 workOutputId 精确扣减
  const tmp = mkdtempSync(join(tmpdir(), 'life-v224-audit-'));
  try {
    const nowT = new Date('2026-12-08T12:00:00+08:00');
    const world = new LifeWorld({
      cfg: { ...LIFE_DEFAULTS(), enabled: true, weatherMode: 'builtin' },
      dataDir: tmp,
      botName: 'Chloe',
      now: () => nowT,
    });
    await world.start(makeFakeHost());
    world.state.money.cash = 500;
    world.state.money.ownCash = 500;
    world.state.home.tier = 'apartment';
    world.state.skills.craft = 20;
    world.state.specialties = [{ id: 'lz_lily_dry', name: '兰州真空甜百合干', charges: 1, acquiredAt: nowT.toISOString(), fromCity: '兰州' }];
    world.state.workOutputs = [
      { id: 'wo-a', jobId: 'wb_tea_blend', name: '节气拼配花果茶罐', count: 1, quality: 'fine', value: 50, effectSummary: 'craft +5%' },
      { id: 'wo-b', jobId: 'wb_tea_blend', name: '节气拼配花果茶罐', count: 2, quality: 'normal', value: 30, effectSummary: 'craft +2%' },
    ];

    // 特产单机卖出（含本钱24 + 20%净利，不亏本）
    const cashBeforeSpec = world.state.money.ownCash;
    const sellSpec = await world.webUi().invoke('career', 'postStall', { item: '兰州真空甜百合干', price: 60, stock: 1, track: 'goods' });
    assert.equal(sellSpec.ok, true, sellSpec.reason);
    assert.equal(world.state.stallRecords.at(-1)?.soldOffline, true);
    assert.equal(world.state.money.ownCash - cashBeforeSpec, 31, `特产应连本24+20%净利7=净增31，实际净变=${world.state.money.ownCash - cashBeforeSpec}`);

    // 成品按 workOutputId 严格隔离，stock > 目标条库存应被拒
    const badQtyWo = await world.webUi().invoke('career', 'postStall', { item: '节气拼配花果茶罐', price: 50, stock: 2, track: 'craft', workOutputId: 'wo-a' });
    assert.equal(badQtyWo.ok, false, '选中 wo-a(count=1) 时不得越界借用 wo-b 的库存');

    // 无库存直卖：超 5 份拒绝
    const overBatch = await world.webUi().invoke('career', 'postStall', { item: '临时小挂件', price: 20, stock: 6, track: 'craft' });
    assert.equal(overBatch.ok, false);

    // 同日无库存直卖最多 2 单
    const fresh1 = await world.webUi().invoke('career', 'postStall', { item: '临时小挂件甲', price: 20, stock: 2, track: 'craft' });
    const fresh2 = await world.webUi().invoke('career', 'postStall', { item: '临时小挂件乙', price: 20, stock: 2, track: 'craft' });
    const fresh3 = await world.webUi().invoke('career', 'postStall', { item: '临时小挂件丙', price: 20, stock: 1, track: 'craft' });
    assert.equal(fresh1.ok, true);
    assert.equal(fresh2.ok, true);
    assert.equal(fresh3.ok, false, '单机同日无库存现场制作直卖第 3 单必须被限制');
  } finally {
    rmSync(tmp, { recursive: true, force: true });
  }
});
