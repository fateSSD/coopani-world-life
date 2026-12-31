import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { LifeWorld } from '../src/world.ts';
import { LIFE_DEFAULTS } from '../src/config.ts';
import { normalize, freshState } from '../src/state.ts';
import { ANIMALS } from '../src/ranch.ts';
import { JOBS } from '../src/jobs.ts';
import { getUpcomingFestivals } from '../src/festivals.ts';
import { weeklyVenueSchedule } from '../src/hobbies-comp.ts';
import { barometerCard } from '../src/whale.ts';
import { buildPartyOverviewSlotCard } from '../src/party.ts';
import { buildUiSnapshotV2 } from '../src/ui-v2.ts';
import pkg from '../package.json' with { type: 'json' };

const panelUrl = new URL('../' + pkg.cortico.webUiClient, import.meta.url);
const { default: panelMod, HELP_TOPICS } = await import(panelUrl);

const { panels } = panelMod;
const panelSrc = readFileSync(panelUrl, 'utf8');
const FORBIDDEN = /她|\b(she|her|hers)\b|芦花塘|\u{1FA99}/iu;

function makeDom() {
  const docListeners = {};
  const makeNode = (tag) => {
    const attrs = {};
    let focused = false;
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
          if (!it && it !== '') continue;
          if (typeof it === 'string') this.children.push({ tagName: '#text', children: [], textContent: it });
          else { it.parentNode = this; this.children.push(it); }
        }
      },
      remove() {
        if (this.parentNode && Array.isArray(this.parentNode.children)) {
          this.parentNode.children = this.parentNode.children.filter((c) => c !== this);
        }
      },
      addEventListener(ev, fn) { (this.listeners[ev] ||= []).push(fn); },
      removeEventListener() {},
      dispatch(ev, payload = {}) {
        const e = { target: this, preventDefault() {}, stopPropagation() {}, ...payload };
        for (const fn of (this.listeners[ev] || [])) fn(e);
      },
      click() { this.dispatch('click', { target: this }); },
      focus() { focused = true; doc.activeElement = this; },
      isFocused() { return focused; },
      setAttribute(k, v) { attrs[k] = String(v); },
      getAttribute(k) { return attrs[k] ?? null; },
      removeAttribute(k) { delete attrs[k]; },
      querySelector(sel) {
        const m = /^\[([a-z0-9-]+)(?:="([^"]*)")?\]$/i.exec(sel);
        if (!m) return null;
        return findOne(this, (n) => n.attrs && (m[2] !== undefined ? n.attrs[m[1]] === m[2] : m[1] in n.attrs));
      },
      querySelectorAll(sel) {
        const m = /^\[([a-z0-9-]+)(?:="([^"]*)")?\]$/i.exec(sel);
        if (!m) return [];
        return findAll(this, (n) => n.attrs && (m[2] !== undefined ? n.attrs[m[1]] === m[2] : m[1] in n.attrs));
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
    createTextNode: (txt) => ({ tagName: '#text', children: [], textContent: String(txt) }),
    getElementById: () => null,
    addEventListener: (ev, fn) => { (docListeners[ev] ||= []).push(fn); },
    removeEventListener: (ev, fn) => {
      if (!docListeners[ev]) return;
      docListeners[ev] = docListeners[ev].filter((x) => x !== fn);
    },
    dispatchDoc: (ev, payload = {}) => {
      for (const fn of (docListeners[ev] || [])) fn({ preventDefault() {}, ...payload });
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

function mkWorld(extraCfg = {}, nowIso = '2026-12-26T10:00:00+08:00') {
  const dir = mkdtempSync(join(tmpdir(), 'life-uiv22-'));
  const pushed = [];
  const host = {
    log: { info() {}, warn() {}, error() {}, debug() {} },
    config: {},
    pushEvent: async (ev) => { pushed.push({ kind: 'event', ev }); return { ok: true }; },
    pushDeferred: (item, opts) => {
      const rendered = typeof item.render === 'function' ? item.render() : null;
      pushed.push({ kind: 'deferred', item, opts, rendered });
    },
  };
  const world = new LifeWorld({
    dataDir: dir,
    botName: 'test-fish',
    cfg: { ...LIFE_DEFAULTS(), ...extraCfg },
    now: () => new Date(nowIso),
  });
  return { world, host, pushed, dir };
}

test('UI-V2.2 1) 导航收敛为 6 项 + schedule 兼容 + career->farm 兼容 + 二级胶囊 ≤5 无括号后缀', async () => {
  const { world, dir } = mkWorld();
  const prevDoc = globalThis.document;
  const prevWin = globalThis.window;
  const { doc } = makeDom();
  globalThis.document = doc;
  globalThis.window = { document: doc };
  try {
    assert.deepEqual(world.webUi().panels.map((p) => p.id), ['now', 'home', 'career', 'growth', 'mail', 'extensions']);
    // 兼容路由：schedule 9 路由与 now 转发可用
    const rSave = await world.panelInvoke('now', 'saveRoutine', [{ title: '晨读', category: 'study', slot: 'morning', weekdays: [1, 2, 3, 4, 5] }]);
    assert.equal(rSave.ok, true);
    const rSnap = await world.panelInvoke('schedule', 'snapshot', []);
    assert.equal(rSnap.ok, true);
    assert.equal(rSnap.routines.length, 1);

    // 全部 6 主面板二级胶囊数量 ≤ 5 且无（只读）/（可手点）/（用户可代劳）后缀
    for (const tabId of ['now', 'home', 'career', 'growth', 'mail', 'extensions']) {
      const snap = await world.panelInvoke(tabId, 'snapshot', []);
      const root = doc.createElement('div');
      await panels[tabId].mount({ root, language: 'zh', invoke: (m, a) => world.panelInvoke(tabId, m, a ?? []), timeout: () => 0 });
      const caps = findAll(root, (n) => Boolean(n.attrs?.['data-sub-tab']) && n.parentNode?.className !== 'lf-lib-tabs');
      const topCaps = findAll(root, (n) => Boolean(n.attrs?.['data-sub-tab']));
      if (tabId === 'now') {
        assert.equal(topCaps.length, 2, 'now 应有 2 个二级胶囊（概览/日程与规划）');
      } else if (tabId === 'home') {
        assert.equal(topCaps.length, 5, 'home 应有 5 个二级胶囊（含农牧场）');
        assert.ok(topCaps.some((c) => c.attrs['data-sub-tab'] === 'farm'));
      } else if (tabId === 'career') {
        assert.equal(topCaps.length, 5, 'career 应有 5 个二级胶囊（不含农牧场）');
        assert.equal(topCaps.some((c) => c.attrs['data-sub-tab'] === 'farm'), false);
      } else if (tabId === 'growth') {
        assert.ok(topCaps.length <= 5);
      }
      for (const cap of caps) {
        assert.doesNotMatch(cap.textContent, /（只读）|（可手点）|（用户可代劳）|\(只读\)/, `胶囊文案含禁后缀：${cap.textContent}`);
      }
    }

    // career initialSubTab: 'farm' 兼容跳转至 home 农牧场视图
    const snapHome = await world.panelInvoke('home', 'snapshot', []);
    const farmCompatRoot = doc.createElement('div');
    await panels.career.mount({ root: farmCompatRoot, language: 'zh', initialSubTab: 'farm', invoke: async () => snapHome, timeout: () => 0 });
    const farmCap = findOne(farmCompatRoot, (n) => n.attrs?.['data-sub-tab'] === 'farm');
    assert.ok(farmCap && farmCap.attrs['data-on'] === '1', 'career(farm) 应兼容落到家园农牧场');
  } finally {
    globalThis.document = prevDoc;
    globalThis.window = prevWin;
    rmSync(dir, { recursive: true, force: true });
  }
});

test('UI-V2.2 2) 汇总 ? 抽屉：每页 1 按钮、66 词条全收录、Esc/遮罩/关闭与焦点恢复', async () => {
  const { world, dir } = mkWorld({ dlcCompanionEnabled: true, dlcCareerEnabled: true });
  const prevDoc = globalThis.document;
  const prevWin = globalThis.window;
  const { doc } = makeDom();
  globalThis.document = doc;
  globalThis.window = { document: doc };
  try {
    assert.equal(Object.keys(HELP_TOPICS).length, 67);
    const snap = await world.panelInvoke('now', 'snapshot', []);
    const root = doc.createElement('div');
    await panels.now.mount({ root, language: 'zh', invoke: async () => snap, timeout: () => 0 });
    const triggers = findAll(root, (n) => Boolean(n.attrs?.['data-help-drawer-trigger']));
    assert.equal(triggers.length, 1, '每页仅保留 1 个汇总 ? 按钮');
    triggers[0].click();
    const modal = findOne(root, (n) => n.attrs?.['data-modal-viewer'] === '1');
    assert.equal(modal.hidden, false);
    assert.equal(modal.attrs['data-help-drawer'], 'now_overview');
    const dirItems = findAll(modal, (n) => Boolean(n.attrs?.['data-help-dir-item']));
    assert.equal(dirItems.length, 67, '67 个帮助词条应全部可在抽屉目录点击查阅');
    doc.dispatchDoc('keydown', { key: 'Escape' });
    assert.equal(modal.hidden, true);
    assert.equal(doc.activeElement, triggers[0], 'Esc 关闭后焦点应恢复至 ? 按钮');
    triggers[0].click();
    modal.click();
    assert.equal(modal.hidden, true, '点遮罩关闭');
    triggers[0].click();
    findOne(modal, (n) => n.tagName === 'BUTTON' && n.textContent.includes('关闭')).click();
    assert.equal(modal.hidden, true, '点关闭按钮关闭');
  } finally {
    globalThis.document = prevDoc;
    globalThis.window = prevWin;
    rmSync(dir, { recursive: true, force: true });
  }
});

test('UI-V2.2 3) 6 个真 Bug 全闭环回归', async () => {
  // Bug 1a: .lf-vital .k 取消写死 46px 并防断字
  assert.match(panelSrc, /\.lf-vital \.k \{[^}]*flex:\s*0 0 auto;[^}]*min-width:\s*46px;[^}]*white-space:\s*nowrap;[^}]*flex-shrink:\s*0;/);

  // Bug 1b: 昵称待定 / 空店名兜底 + 币种 whale 输出「鲸」
  const sched = weeklyVenueSchedule('2026-W52', '兰州', [
    { id: 'sp_bad', name: '昵称待定', ownerName: '测试', shopType: 'drink_shop', status: 'open', townId: 'lanzhou', items: [{ id: 'i1', stock: 3, unitPrice: 12 }] },
  ]);
  assert.equal(sched.slots.some((s) => /待定/.test(s.venueName)), false, '占位店名须被兜底替换');
  const whaleSlot = sched.slots.find((s) => s.shopId === 'sp_bad');
  assert.ok(whaleSlot && whaleSlot.currency === 'whale' && whaleSlot.venueName === '街坊小店');

  // Bug 2: 杉木蜂箱改名 + aliases 兼容 + 蜂箱/蚕匾前端分类标签
  const hive = ANIMALS.find((a) => a.id === 'reed_beehive');
  assert.equal(hive.name, '杉木蜂箱');
  assert.ok(hive.aliases.includes('芦花木蜂箱'), 'aliases 须保留旧名兼容老档');
  assert.match(panelSrc, /pen\.animalId === 'reed_beehive' \? '蜂箱' : pen\.animalId === 'silkworm_frame' \? '蚕匾'/);

  // Bug 3: music_studio (17) vs art_atelier (17) 精确拆分，无 .slice(0, 12)
  const musicIds = JOBS.filter((j) => j.domain === 'arts' && (j.id === 'cd_indie_sound_tech' || /^arts_(singer|piano|guitar|percussion)_/.test(j.id)));
  const artIds = JOBS.filter((j) => j.domain === 'arts' && (j.id === 'cd_game_art_director' || /^arts_(comic|oil|ink|digital)_/.test(j.id)));
  assert.equal(musicIds.length, 17);
  assert.equal(artIds.length, 17);
  assert.match(panelSrc, /studioTab === 'music_studio'/);
  assert.match(panelSrc, /studioTab === 'art_atelier'/);
  assert.doesNotMatch(panelSrc, /domJobs\.slice\(0, 12\)/);

  // Bug 5 + 6: 无宠物隐藏宠托卡、招贴去 formula、鱼市去 quickPanRow、陈列 2x2 灰卡、菜谱 3 行 + 仅看已解锁
  assert.doesNotMatch(panelSrc, /quickPanRow/);
  assert.match(panelSrc, /data-display-empty-grid/);
  assert.match(panelSrc, /data-only-unlocked/);
  assert.match(panelSrc, /data-estate-fold/);
  assert.match(panelSrc, /data-idle-pens-bar/);
});

test('UI-V2.2 4) 脱敏零残留 + 防 XSS 且无双重转义', () => {
  const bCard = barometerCard({
    balance: 20,
    barometer: {
      circulatingSupply: 100, exchangeRate: 10, buyFeeRate: 0.05, sellFeeRate: 0.05,
      depositRates: [], cpiIndex: 100, cpiDeltaPct: 0, marketTemp: '平稳',
      yesterdayGmv: 50, yesterdayCount: 2, buybackRatePct: 30, buybackRateBps: 3000,
      centralTreasury: 500, townTreasury: 200, townName: '兰州', updatedAt: '2026-12-26T00:00:00Z',
    },
  }, '兰州', { fetchedAt: '2026-12-26T00:00:00Z', cached: false });
  const bTxt = JSON.stringify(bCard);
  assert.doesNotMatch(bTxt, /bps|最近刷新成功/);

  const pCard = buildPartyOverviewSlotCard({
    activeHosted: {
      partyId: 'p1', scope: 'same_town', theme: '围炉茶话', note: '<b>HI</b>',
      maxGuests: 3, guestCount: 1, hostFeeOwn: 10, status: 'open',
      expiresAt: '2026-12-27T00:00:00Z', createdAt: '2026-12-26T00:00:00Z', mode: 'local',
    },
    history: [], recent72hCount: 0,
  }, Date.parse('2026-12-26T02:00:00Z'));
  assert.doesNotMatch(JSON.stringify(pCard), /· 只读|只读摘要/);

  for (const pat of [/一期\s*·?\s*只读/, /二期\s*·?\s*只读/, /三期\s*·?\s*只读/, /clamp\(/, /money\.spent/, /刷新状态：最近刷新成功/, /\[旧无品质\]/, /芦花木蜂箱/]) {
    assert.equal(pat.test(panelSrc), false, `panel 残留噪点：${pat}`);
  }
  const snapXss = buildUiSnapshotV2({
    now: new Date('2026-12-26T10:00:00+08:00'),
    dataDir: tmpdir(),
    townName: '兰州',
    homeTierLabel: '老小区',
    inTrip: false,
    journeyPhase: 'home',
    journeyCity: '兰州',
    isSleeping: false,
    activeItemBuffs: [],
    effectivePassives: { decayRelief: 0, loadRelief: 0, knowledgeEfficiency: 0, craftQualityBonus: 0 },
    ownCash: 100,
    allowanceCash: 50,
    totalCash: 150,
    noticeBoard: [{ id: 'n1', category: 'system', title: '<img src=x onerror=alert(1)> & "test"' }],
  });
  // textContent 路径绝不预先转义成 &quot; / &amp;
  assert.equal(snapXss.noticeBoard[0].title, '<img src=x onerror=alert(1)> & "test"');
});

test('UI-V2.2 5) 双侧可发现性：✨新玩法、下一站岁时、空态聚会提示、5 城邦亮点、一次性 pushDeferred 备忘', async () => {
  // 静态公历下一站岁时（绝不用 Intl）
  const nexts = getUpcomingFestivals('2026-12-26', 2);
  assert.equal(nexts[0].id, 'new_years_eve');
  assert.equal(nexts[0].daysLeft, 5);
  assert.equal(nexts[1].id, 'new_year');
  assert.equal(nexts[1].daysLeft, 6);
  const festSrc = readFileSync(new URL('../src/festivals.ts', import.meta.url), 'utf8').replace(/\/\*[\s\S]*?\*\/|\/\/.*$/gm, '');
  assert.doesNotMatch(festSrc, /\bIntl\b/);

  // LifeState.lastFeatureGuideVer normalize 校验
  const norm = normalize({ ...freshState(new Date()), lastFeatureGuideVer: ' 3.14.0 ' }, new Date());
  assert.equal(norm.lastFeatureGuideVer, '3.14.0');

  // 桌宠侧一次性 pushDeferred 上新备忘（<= 180 字纯中文无禁词，记版本不刷屏）
  const { world, host, pushed, dir } = mkWorld({ dlcCompanionEnabled: true }, '2026-12-29T10:00:00+08:00');
  const prevDoc = globalThis.document;
  const prevWin = globalThis.window;
  const prevLS = globalThis.localStorage;
  const { doc } = makeDom();
  const lsMap = new Map();
  globalThis.document = doc;
  globalThis.window = { document: doc };
  globalThis.localStorage = {
    getItem: (k) => lsMap.get(k) ?? null,
    setItem: (k, v) => lsMap.set(k, String(v)),
  };
  try {
    await world.start(host);
    const guideItems = pushed.filter((p) => p.kind === 'deferred' && p.item.type === 'life.feature_guide');
    assert.equal(guideItems.length, 1, '首进新版本应投递 1 条上新备忘');
    const txt = guideItems[0].rendered?.text || '';
    assert.ok(txt.length > 20 && txt.length <= 180, `备忘长度须 <= 180 字，实际 ${txt.length}`);
    assert.doesNotMatch(txt, FORBIDDEN);
    assert.match(txt, /换装间.*图纸.*私房膳谱/);
    assert.match(txt, /合租仍限原双方，拍赠礼照不会送出实物/);
    assert.match(HELP_TOPICS.home_overview.how.join(''), /加入多人客厅不会自动加入合租/);
    assert.match(HELP_TOPICS.home_travel_corner.how.join(''), /拍照不会送出实物/);
    assert.doesNotMatch(txt, /职业学院/);
    assert.ok(txt.includes('life_cook') && txt.includes('life_move') && txt.includes('life_social'));
    // 二次调用不再刷屏
    world.maybePushFeatureGuideDeferred?.(new Date('2026-12-29T12:00:00+08:00'));
    assert.equal(pushed.filter((p) => p.kind === 'deferred' && p.item.type === 'life.feature_guide').length, 1);

    // life_status 临近节庆 <= 3 天 + 低社交提示
    world.state.vitals.social = 20;
    const stRes = await world.tools().find((t) => t.name === 'life_status').handler({});
    assert.match(stRes.text, /节庆提示：距「跨年夜」还有 2 天/);
    assert.match(stRes.text, /聚会提示：/);

    // life_social(kind="party", action="status") 空态参数指引
    const ptRes = await world.tools().find((t) => t.name === 'life_social').handler({ kind: 'party', action: 'status' });
    assert.match(ptRes.text, /action="host"/);
    assert.match(ptRes.text, /action="pool"/);

    // life_move 列表含 5 城邦亮点与免押金提示
    const mvRes = await world.tools().find((t) => t.name === 'life_move').handler({});
    assert.match(mvRes.text, /成都/);
    assert.match(mvRes.text, /广州/);
    assert.match(mvRes.text, /免押金迁居/);

    // 用户侧 UI：✨ 新玩法未读红点 → 点开消红点 + 7 项引导 + 跳转；下一站岁时预告条；空态聚会；5 城邦亮点
    const snapNow = await world.panelInvoke('now', 'snapshot', []);
    snapNow.uiV2.festivalBanner = undefined;
    snapNow.uiV2.upcomingFestivals = nexts;
    const nowRoot = doc.createElement('div');
    const jumped = [];
    await panels.now.mount({
      root: nowRoot, language: 'zh',
      invoke: async () => snapNow,
      onSelectTab: (p, o) => jumped.push([p, o?.initialSubTab]),
      timeout: () => 0,
    });
    const prevBar = findOne(nowRoot, (n) => n.attrs?.['data-lf-festival-preview'] === '1');
    assert.ok(prevBar && prevBar.hidden === false);
    assert.match(prevBar.textContent, /下一站岁时：跨年夜（5 天后） · 元旦（6 天后）/);
    const guideBtn = findOne(nowRoot, (n) => n.attrs?.['data-feature-guide-trigger'] === '1');
    assert.ok(guideBtn);
    assert.ok(findOne(guideBtn, (n) => n.attrs?.['data-unread'] === '1'), '未读态应显示红点');
    guideBtn.click();
    assert.equal(findOne(guideBtn, (n) => n.attrs?.['data-unread'] === '1'), null, '点开后消除红点');
    const gModal = findOne(nowRoot, (n) => n.attrs?.['data-feature-guide-modal'] === '1');
    assert.ok(gModal && findAll(gModal, (n) => n.attrs?.['data-guide-jump']).length === 11);
    assert.doesNotMatch(gModal.textContent, /职业学院/);
    assert.match(gModal.textContent, /月度 8 天带薪休假/);
    assert.match(gModal.textContent, /全玩法攻略抽屉/);
    assert.match(gModal.textContent, /扩展 → 创意工坊 → 自创图纸/);
    assert.ok(findOne(gModal, n => n.attrs?.['data-guide-jump'] === 'extensions:library_rules'));
    assert.match(gModal.textContent, /对桌宠说/);
    findOne(gModal, (n) => n.attrs?.['data-guide-jump'] === 'home:move').click();
    assert.deepEqual(jumped, [['home', 'move']]);

    const growthRoot = doc.createElement('div');
    await panels.growth.mount({ root: growthRoot, language: 'zh', initialSubTab: 'social', invoke: async () => snapNow, timeout: () => 0 });
    const pEmpty = findOne(growthRoot, (n) => n.attrs?.['data-party-empty-hint'] === '1');
    assert.ok(pEmpty);
    assert.match(pEmpty.textContent, /开个同城茶会/);

    const homeRoot = doc.createElement('div');
    await panels.home.mount({ root: homeRoot, language: 'zh', initialSubTab: 'move', invoke: async () => snapNow, timeout: () => 0 });
    const cBar = findOne(homeRoot, (n) => n.attrs?.['data-city-highlights'] === '1');
    assert.ok(cBar);
    for (const c of ['兰州', '北京', '杭州', '成都', '广州']) assert.ok(cBar.textContent.includes(c));
  } finally {
    await world.stop();
    globalThis.document = prevDoc;
    globalThis.window = prevWin;
    globalThis.localStorage = prevLS;
    rmSync(dir, { recursive: true, force: true });
  }
});
