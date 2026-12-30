import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const { LIFE_DEFAULTS } = await import('../src/config.ts');
const {
  advance,
  applyAct,
  freshState,
  OFFLINE_VITAL_FLOOR,
} = await import('../src/state.ts');
const { applyEatCookedDish } = await import('../src/recipes.ts');
const { barometerCard } = await import('../src/whale.ts');
const { LifeWorld } = await import('../src/world.ts');

const L = (y, mo, d, h, mi = 0) => new Date(y, mo - 1, d, h, mi, 0, 0);

function makeHost() {
  return {
    log: { trace() {}, debug() {}, info() {}, warn() {}, error() {} },
    pushEvent: async (e) => e,
    store: {},
    drainPendingEvents: async () => [],
  };
}

function makeFakeDom() {
  const makeNode = (tagName = 'div') => {
    const attrs = {};
    const node = {
      tagName: String(tagName).toUpperCase(),
      className: '',
      id: '',
      title: '',
      hidden: false,
      disabled: false,
      value: '',
      checked: false,
      type: '',
      src: '',
      alt: '',
      scrollTop: 0,
      scrollHeight: 600,
      style: {},
      children: [],
      listeners: {},
      attrs,
      _text: '',
      _html: '',
      append(...items) {
        for (const it of items) {
          if (typeof it === 'string') this.children.push({ tagName: '#text', children: [], textContent: it });
          else if (it) this.children.push(it);
        }
      },
      addEventListener(ev, fn) { (this.listeners[ev] ||= []).push(fn); },
      click() { for (const fn of (this.listeners.click || [])) fn(); },
      setAttribute(k, v) { attrs[k] = String(v); },
      getAttribute(k) { return attrs[k] ?? null; },
      scrollIntoView() {},
      get innerHTML() { return this._html; },
      set innerHTML(v) { this._html = String(v ?? ''); if (!v) this.children = []; this._text = ''; },
      get textContent() {
        if (this.tagName === '#text') return this._text ?? '';
        return (this._text || '') + this.children.map((c) => c.textContent || '').join('');
      },
      set textContent(v) { this.children = []; this._text = String(v ?? ''); },
    };
    node.ownerDocument = null;
    return node;
  };
  const doc = {
    head: makeNode('head'),
    body: makeNode('body'),
    createElement: (tag) => {
      const n = makeNode(tag);
      n.ownerDocument = doc;
      return n;
    },
    createTextNode: (txt) => ({ tagName: '#text', children: [], textContent: String(txt ?? '') }),
    getElementById: () => null,
  };
  return { doc, makeNode };
}

function walk(root, pred, acc = []) {
  if (!root) return acc;
  if (pred(root)) acc.push(root);
  for (const c of (root.children || [])) walk(c, pred, acc);
  return acc;
}

test('1. 相册快照元数据瘦身 + photoPreview 按需读图 + 面板兼容与分页', async (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'life-v2213-photo-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));

  const photoDir = join(dir, 'album');
  mkdirSync(photoDir, { recursive: true });
  const pngBytes = Buffer.from(
    'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=',
    'base64',
  );
  const w = new LifeWorld({
    dataDir: dir,
    botName: '大肥鱼',
    cfg: { ...LIFE_DEFAULTS(), enabled: true, dataDir: dir, photoDir },
  });
  await w.start(makeHost());

  // 注入 15 条有实体文件的照片记录 + 1 条缺文件的无图记录
  for (let i = 0; i < 15; i += 1) {
    const file = `p-${i}.png`;
    writeFileSync(join(photoDir, file), pngBytes);
    w.photoBook.add({
      id: `p-${i}`,
      handle: `life:p-${i}`,
      takenAt: new Date(Date.now() - i * 60_000).toISOString(),
      dateKey: '2026-12-12',
      city: '芦花塘',
      place: '小书桌',
      subject: 'daily',
      title: `日常照片${i}`,
      caption: `图注${i}`,
      storyText: `手账${i}`,
      prompt: 'daily test photo',
      model: 'mock',
      refs: [],
      file,
      mime: 'image/png',
      pinnedToWall: i < 2,
      auto: false,
    });
  }
  w.photoBook.add({
    id: 'p-missing-file',
    handle: 'life:p-missing-file',
    takenAt: new Date(Date.now() - 20 * 60_000).toISOString(),
    dateKey: '2026-12-12',
    city: '芦花塘',
    place: '小书桌',
    subject: 'daily',
    title: '无图卡片',
    caption: '文件缺失',
    storyText: '只剩文字记忆',
    prompt: 'missing test photo',
    model: 'mock',
    refs: [],
    file: 'does-not-exist.png',
    mime: 'image/png',
    pinnedToWall: false,
    auto: false,
  });

  for (const tab of ['now', 'home', 'mail', 'growth', 'extensions']) {
    const snap = await w.panelInvoke(tab, 'snapshot', []);
    const serialized = JSON.stringify(snap);
    assert.equal(serialized.includes('data:image/'), false, `${tab} 快照严禁内联 base64 图片`);
    const galPhotos = snap.uiV2?.artifactsGallery?.photos || [];
    assert.equal(galPhotos.length, 16);
    assert.equal(galPhotos.filter((p) => p.hasImage === true).length, 15);
    assert.equal(galPhotos.filter((p) => p.hasImage === false).length, 1);
    assert.equal(galPhotos.every((p) => p.previewUrl === null), true);
  }

  // 按需读取最多 4 张高清图
  const pv = await w.panelInvoke('extensions', 'photoPreview', [{ ids: ['p-0', 'p-1', 'p-2', 'p-3', 'p-4', 'p-missing-file'] }]);
  assert.ok(pv.previews['p-0'].startsWith('data:image/png;base64,'));
  assert.ok(pv.previews['p-3'].startsWith('data:image/png;base64,'));
  assert.equal(pv.previews['p-4'], undefined, '单次最多返回 4 张');

  // UI 挂载兼容 fake DOM + extensions 每页 12 张分页 + hydratePhotoImages 按需补图
  const { doc, makeNode } = makeFakeDom();
  const prevDoc = globalThis.document;
  const prevWin = globalThis.window;
  globalThis.document = doc;
  globalThis.window = { document: doc };
  try {
    const mod = await import(`../web/panel-3.17.1-cdcaefce3fb7.js?v2213p=${Date.now()}`);
    const panels = mod.default.panels;
    const extRoot = makeNode('div');
    await panels.extensions.mount({
      root: extRoot,
      language: 'zh',
      initialSubTab: 'library',
      invoke: (m, a) => w.panelInvoke('extensions', m, a),
      timeout: () => 0,
    });
    const albumCards = walk(extRoot, (n) => typeof n.className === 'string' && n.className.includes('lf-photo-card'));
    assert.equal(albumCards.length, 12, 'extensions 相册默认每页 12 张');
    assert.match(extRoot.textContent, /第 1 \/ 2 页/);
    await new Promise((r) => setTimeout(r, 30));
    const hydratedImgs = walk(extRoot, (n) => n.tagName === 'IMG' && String(n.src || '').startsWith('data:image/'));
    assert.ok(hydratedImgs.length >= 2, 'hydratePhotoImages 应通过 photoPreview 异步把缩略图补齐');
  } finally {
    globalThis.document = prevDoc;
    globalThis.window = prevWin;
  }
});

test('2. 白天离线 >=4h 五维地板 30 保护且不误补整夜睡眠精力', async (t) => {
  const start = L(2026, 12, 12, 10, 0);
  const end = L(2026, 12, 12, 19, 0); // 白天离线 9h，无夜间睡眠时段
  const s = freshState(start);
  s.updatedAt = start.toISOString();
  s.vitals = { energy: 45, food: 35, fun: 40, clean: 32, social: 42 };

  const res = advance(s, end, { awayMs: 9 * 3_600_000 });
  assert.ok(res.hours >= 8.9);
  assert.equal(Boolean(res.sleptOvernight), false);
  for (const k of ['energy', 'food', 'fun', 'clean', 'social']) {
    assert.ok(s.vitals[k] >= OFFLINE_VITAL_FLOOR, `白天离线 9h 后 ${k} 不应跌破地板 30 (实际 ${s.vitals[k]})`);
  }
  assert.ok(s.vitals.energy < 85, '白天离线不应按整夜睡醒补到 85');
  assert.equal(s.conditions.some((c) => c.id === 'cold'), false, '五维地板保护下不应因离线直接感冒');

  // 修复 LifeWorld.pendingAwayMs 取代未定义的 this.awayMs
  const dir = mkdtempSync(join(tmpdir(), 'life-v2213-away-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const saved = freshState(start);
  saved.updatedAt = start.toISOString();
  saved.vitals = { energy: 45, food: 35, fun: 40, clean: 32, social: 42 };
  writeFileSync(join(dir, 'life-state.json'), JSON.stringify(saved));

  const w = new LifeWorld({
    dataDir: dir,
    botName: '大肥鱼',
    now: () => end,
    cfg: { ...LIFE_DEFAULTS(), enabled: true, dataDir: dir },
  });
  await w.start(makeHost());
  assert.ok(w.pendingAwayMs >= 4 * 3_600_000, '启动时应记录真实离线时长 pendingAwayMs');
  const snap = await w.panelInvoke('now', 'snapshot', []);
  assert.equal(w.pendingAwayMs, 0, '推进结算后应清零 pendingAwayMs');
  for (const k of ['energy', 'food', 'fun', 'clean', 'social']) {
    const val = typeof snap.vitals[k] === 'object' ? snap.vitals[k].value : snap.vitals[k];
    assert.ok(val >= OFFLINE_VITAL_FLOOR, `冷启动白天离线后 ${k} 不应跌破地板 30 (实际 ${val})`);
  }
  assert.equal((snap.conditions || []).some((c) => c.id === 'cold'), false);
});

test('3. 满腹禁食 + 用餐满 100 提前收尾 + 高五维打断琐事无负面情绪', () => {
  const t = L(2026, 12, 12, 12, 0);
  const s = freshState(t);
  s.vitals.food = 99;
  s.money.ownCash = 1000;
  s.money.allowanceCash = 500;
  s.money.cash = 1500;

  const rEat = applyAct(s, 'eat', t);
  assert.equal(rEat.ok, false);
  assert.match(rEat.reason || '', /饱|不饿/);
  assert.equal(s.active ?? null, null);
  assert.equal(s.money.allowanceCash, 500);

  s.cookedDishes = [{
    id: 'cd-1',
    recipeId: 'baked_sweet_potato',
    name: '炭烤红薯',
    servings: 2,
    unitCost: 2,
    cookedAt: t.toISOString(),
  }];
  const rDish = applyEatCookedDish(s, 'cd-1', t);
  assert.equal(rDish.ok, false);
  assert.match(rDish.reason || '', /饱|不饿/);
  assert.equal(s.cookedDishes[0].servings, 2);

  // 饥饿开始吃大餐，吃到饱腹度 100 且已过 >=5 分钟自动提前收尾
  s.vitals.food = 80;
  const rGood = applyAct(s, 'feast', t);
  assert.equal(rGood.ok, true);
  assert.equal(Boolean(s.active?.startedFull), false);
  advance(s, new Date(t.getTime() + 30 * 60_000));
  assert.ok(s.vitals.food >= 100);
  assert.equal(s.active ?? null, null, '饱腹达到 100 后应自然提前结束用餐');

  // 饱腹 >= 80 时打断吃饭无负面情绪
  const t2 = L(2026, 12, 12, 14, 0);
  s.vitals.food = 60;
  applyAct(s, 'feast', t2);
  advance(s, new Date(t2.getTime() + 25 * 60_000));
  assert.ok(s.vitals.food >= 80);
  const cancelFood = applyAct(s, 'cancel', new Date(t2.getTime() + 26 * 60_000));
  assert.equal(cancelFood.ok, true);
  assert.doesNotMatch(String(cancelFood.mood?.text || ''), /扫兴/);
  assert.equal(s.moodlets.some((m) => m.source === 'interrupt'), false);

  // 清爽 >= 80 时打断洗澡无负面情绪
  const t3 = L(2026, 12, 12, 16, 0);
  s.vitals.clean = 85;
  applyAct(s, 'wash', t3);
  const cancelWash = applyAct(s, 'cancel', new Date(t3.getTime() + 2 * 60_000));
  assert.equal(cancelWash.ok, true);
  assert.equal(s.moodlets.some((m) => m.source === 'interrupt'), false);

  // 精力 >= 80 时提前睡醒不挂睡眠不足/被打断负面心情
  const t4 = L(2026, 12, 12, 22, 0);
  s.vitals.energy = 82;
  applyAct(s, 'sleep', t4);
  const woke = applyAct(s, 'wake', new Date(t4.getTime() + 10 * 60_000));
  assert.equal(woke.ok, true);
  assert.equal(s.moodlets.some((m) => m.kind === 'bad' && (m.source === 'interrupt' || m.source === 'sleep')), false);
  assert.equal(woke.mood?.kind, 'good');
});

test('4. 鲸联券主面板晴雨表 + 全服流通文案 + 顶栏与账本内联 SVG 展示', async () => {
  const card = barometerCard({
    balance: 80,
    deposits: [],
    barometer: {
      exchangeRate: 1,
      cpiIndex: 100,
      marketTemp: '平稳',
      yesterdayCount: 5,
      depositRates: { d7: 0.02, d30: 0.05 },
      sellFeeRate: 0.03,
      buyFeeRate: 0.02,
      marketTaxRate: 0.05,
      circulatingSupply: 1520,
      treasuryBalance: 5000,
    },
  }, '芦花塘');
  assert.equal(card.slot, 'overview_widgets');
  assert.equal(card.badgeText, '全服流通：1520 鲸');
  const kvItems = card.blocks[0].items;
  assert.ok(kvItems.some((it) => it.label === '我的鲸联券' && it.value === '80 鲸'));
  assert.equal(JSON.stringify(card).includes('🪙'), false, '晴雨表卡片不得包含豆腐块 Emoji');

  const { doc, makeNode } = makeFakeDom();
  const prevDoc = globalThis.document;
  const prevWin = globalThis.window;
  globalThis.document = doc;
  globalThis.window = { document: doc };
  try {
    const mod = await import(`../web/panel-3.17.1-cdcaefce3fb7.js?v2213w=${Date.now()}`);
    const nowRoot = makeNode('div');
    await mod.default.panels.now.mount({
      root: nowRoot,
      language: 'zh',
      invoke: async () => ({
        version: '3.0.2',
        vitals: { energy: 90, food: 85, fun: 80, hygiene: 90, social: 75 },
        money: { ownCash: 320, allowanceCash: 80, whaleBalance: 80, monthlyRent: 450, dailyRent: 15 },
        home: { tier: 'old_apt', tierLabel: '老小区', room: 'bedroom', rooms: [] },
        town: { id: 'luhuatang', name: '芦花塘' },
        uiV2: {
          header: {
            locationLabel: '芦花塘',
            currentPlaceLabel: '📍 在主城居家',
            homeTownLabel: '🏡 主城：芦花塘（老小区）',
            inTrip: false,
            isSleeping: false,
            activeBuffs: [],
            ownCash: 320,
            allowanceCash: 80,
            whaleBalance: 80,
          },
          modSlotCards: [card],
        },
        recent: [],
        goals: [],
      }),
      timeout: () => 0,
    });
    const whalePill = walk(nowRoot, (n) => typeof n.className === 'string' && n.className.includes('lf-cash-pill whale'))[0];
    assert.ok(whalePill, '顶栏应在自有和零花旁显示鲸联券余额胶囊');
    assert.match(whalePill.textContent, /鲸 80/);
    const ico = walk(whalePill, (n) => typeof n.className === 'string' && n.className.includes('lf-whale-ico'))[0];
    assert.ok(ico && String(ico.innerHTML).includes('<svg'), '鲸联券图标必须为内联 SVG');
    const baroBtn = walk(nowRoot, (n) => n.attrs && n.attrs['data-barometer-trigger'] === '1')[0];
    assert.ok(baroBtn, '顶栏鲸联券胶囊应支持点击打开晴雨表浮层');
    baroBtn.click();
    const modal = walk(nowRoot, (n) => n.attrs && n.attrs['data-modal-viewer'] === '1')[0];
    assert.ok(modal && modal.hidden === false, '点击鲸联券应打开晴雨表浮层');
    assert.match(modal.textContent, /全服流通：1520 鲸/);
    assert.equal(nowRoot.textContent.includes('🪙'), false);
  } finally {
    globalThis.document = prevDoc;
    globalThis.window = prevWin;
  }
});

test('5. 信箱 UI 优化：默认最新在上 + 排序切换 + 跳到最新', async () => {
  const { doc, makeNode } = makeFakeDom();
  const prevDoc = globalThis.document;
  const prevWin = globalThis.window;
  globalThis.document = doc;
  globalThis.window = { document: doc };
  try {
    const mod = await import(`../web/panel-3.17.1-cdcaefce3fb7.js?v2213m=${Date.now()}`);
    const mailRoot = makeNode('div');
    const msgs = [
      { id: 'm-1', senderPetId: 'peer-1', body: '旧消息正文', createdAt: '2026-12-10T09:00:00.000Z' },
      { id: 'm-2', senderPetId: 'peer-1', body: '最新消息正文', createdAt: '2026-12-12T10:00:00.000Z' },
    ];
    const convs = [
      { id: 'conv-1', peer: { petId: 'peer-1', displayName: '邻居小金' }, unreadCount: 1, lastMessage: msgs[1] },
    ];
    await mod.default.panels.mail.mount({
      root: mailRoot,
      language: 'zh',
      invoke: async (method) => {
        if (method === 'mailMessages') return { messages: msgs };
        return {
          version: '3.0.2',
          money: { ownCash: 100, allowanceCash: 50, whaleBalance: 20 },
          hub: { enabled: true, petId: 'pet-self', displayName: '大肥鱼', unreadMail: 1, conversations: convs },
          recent: [],
          goals: [],
        };
      },
      timeout: () => 0,
    });
    await new Promise((r) => setTimeout(r, 20));
    const msgPane1 = walk(mailRoot, (n) => typeof n.className === 'string' && n.className.includes('lf-mail-msgs'))[0];
    const bubbles1 = walk(msgPane1, (n) => typeof n.className === 'string' && n.className.includes('lf-bubble'));
    assert.equal(bubbles1.length, 2);
    assert.match(bubbles1[0].textContent, /最新消息正文/, '信箱消息默认应按最新在上排列');

    const sortBtn = walk(mailRoot, (n) => n.tagName === 'BUTTON' && n.textContent.includes('最新在上'))[0];
    assert.ok(sortBtn, '应提供排序切换按钮');
    sortBtn.click();
    const msgPane2 = walk(mailRoot, (n) => typeof n.className === 'string' && n.className.includes('lf-mail-msgs'))[0];
    const bubbles2 = walk(msgPane2, (n) => typeof n.className === 'string' && n.className.includes('lf-bubble'));
    assert.match(bubbles2[0].textContent, /旧消息正文/, '切换为按时间正序后较早消息应排第一');

    msgPane2.scrollTop = 10;
    const jumpBtn = walk(mailRoot, (n) => n.tagName === 'BUTTON' && n.textContent.includes('跳到最新'))[0];
    assert.ok(jumpBtn, '应提供跳到最新按钮');
    jumpBtn.click();
    assert.equal(msgPane2.scrollTop, msgPane2.scrollHeight, '按时间正序下点击跳到最新应滚到底部');
  } finally {
    globalThis.document = prevDoc;
    globalThis.window = prevWin;
  }
});
