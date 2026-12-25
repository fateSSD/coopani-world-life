import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { LifeWorld } from '../src/world.ts';
import { LIFE_DEFAULTS } from '../src/config.ts';
import { STYLE_AXES, STYLE_AXIS_TAGS, STYLE_TAG_LABEL } from '../src/style-profile.ts';
import { HOBBY_IDS, HOBBY_LABEL, COMP_TRACKS, COMP_TRACK_LABEL } from '../src/hobbies-comp.ts';

function makeDom() {
  const docListeners = {};
  const mkNode = (tag) => {
    const node = {
      tagName: String(tag || 'DIV').toUpperCase(),
      className: '',
      children: [],
      attrs: {},
      style: {},
      hidden: false,
      disabled: false,
      checked: false,
      open: false,
      value: '',
      type: '',
      title: '',
      listeners: {},
      _text: '',
      get innerHTML() { return this._text; },
      set innerHTML(v) { this.children = []; this._text = String(v ?? ''); },
      get textContent() {
        if (this.children.length) return this.children.map((c) => c.textContent).join('');
        return this._text;
      },
      set textContent(v) { this.children = []; this._text = String(v ?? ''); },
      get lastChild() { return this.children[this.children.length - 1] || null; },
      append(...xs) {
        for (const x of xs) {
          if (x == null || x === false) continue;
          const child = typeof x === 'string'
            ? { tagName: '#TEXT', children: [], textContent: x }
            : x;
          child.parentNode = this;
          this.children.push(child);
        }
      },
      appendChild(x) { this.append(x); return x; },
      setAttribute(k, v) {
        this.attrs[k] = String(v);
        if (k === 'class') this.className = String(v);
      },
      getAttribute(k) { return k in this.attrs ? this.attrs[k] : null; },
      removeAttribute(k) { delete this.attrs[k]; },
      addEventListener(ev, fn) { (this.listeners[ev] ||= []).push(fn); },
      removeEventListener(ev, fn) {
        if (!this.listeners[ev]) return;
        this.listeners[ev] = this.listeners[ev].filter((f) => f !== fn);
      },
      dispatch(ev, payload = {}) {
        const evt = { target: this, preventDefault() {}, stopPropagation() {}, ...payload };
        for (const fn of (this.listeners[ev] || [])) fn(evt);
      },
      click() { this.dispatch('click', { target: this }); },
      focus() {},
      querySelector() { return null; },
    };
    return node;
  };
  const doc = {
    head: mkNode('head'),
    body: mkNode('body'),
    createElement: (tag) => mkNode(tag),
    createTextNode: (t) => ({ tagName: '#TEXT', children: [], textContent: String(t ?? '') }),
    getElementById: () => null,
    addEventListener(ev, fn) { (docListeners[ev] ||= []).push(fn); },
    removeEventListener(ev, fn) {
      if (!docListeners[ev]) return;
      docListeners[ev] = docListeners[ev].filter((f) => f !== fn);
    },
    dispatchDoc(ev, payload = {}) {
      const evt = { preventDefault() {}, stopPropagation() {}, ...payload };
      for (const fn of (docListeners[ev] || [])) fn(evt);
    },
  };
  return { doc };
}

function findAll(root, pred, out = []) {
  if (!root || typeof root !== 'object') return out;
  if (pred(root)) out.push(root);
  for (const c of (root.children || [])) findAll(c, pred, out);
  return out;
}

function findOne(root, pred) {
  return findAll(root, pred)[0] || null;
}

function makeHost() {
  return {
    log: { trace() {}, debug() {}, info() {}, warn() {}, error() {} },
    pushEvent: async () => ({ cursor: 1 }),
  };
}

function makeWorld(dir, extraCfg = {}) {
  return new LifeWorld({
    dataDir: dir,
    cfg: { ...LIFE_DEFAULTS(), enabled: true, homeCity: '兰州', weatherMode: 'builtin', ...extraCfg },
    log: () => {},
  });
}

test('1. 风格画像 4 维全部 15 个枚举均有清晰中文名称与释义，DOM 选项与回显零裸英文代码且保留原 value 提交', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'life-ui-cn-style-'));
  const prevDoc = globalThis.document;
  const prevWin = globalThis.window;
  try {
    const panelMod = await import(`../web/panel-3.11.0.js?stylecn=${Date.now()}`);
    const { STYLE_TAG_META, formatStyleTagLabel, formatStyleTagOption } = panelMod;
    const { panels } = panelMod.default;

    // 1) 静态全量对齐校验：4 维 15 个枚举 1:1 覆盖
    const allTags = [];
    for (const axis of STYLE_AXES) {
      for (const tag of STYLE_AXIS_TAGS[axis]) {
        allTags.push(tag);
        const meta = STYLE_TAG_META[tag];
        assert.ok(meta, `STYLE_TAG_META 缺少枚举 ${axis}.${tag}`);
        assert.equal(meta.axis, axis, `${tag} 所属维度不一致`);
        assert.equal(meta.label, STYLE_TAG_LABEL[tag], `${tag} 中文短名应与后端 STYLE_TAG_LABEL 一致`);
        assert.ok(/[\u4e00-\u9fa5]/.test(meta.label), `${tag} label 必须为中文`);
        assert.ok(meta.desc && /[\u4e00-\u9fa5]/.test(meta.desc), `${tag} 必须含中文风格释义`);
        const lbl = formatStyleTagLabel(tag);
        const opt = formatStyleTagOption(tag);
        assert.equal(lbl.includes(tag), false, `展示标签不得包含裸代码 ${tag}`);
        assert.equal(opt.includes(tag), false, `下拉选项不得包含裸代码 ${tag}`);
        assert.equal(/[a-z]+_[a-z]+/i.test(opt), false, `下拉选项不得含英文下划线代码：${opt}`);
      }
    }
    assert.equal(allTags.length, 15);

    // 2) 真实无头 DOM 渲染校验：设 4 维种子后，选项、种子回显与当前风格标签全部中文且无裸枚举
    const world = makeWorld(dir, { dlcCompanionEnabled: true });
    await world.start(makeHost());
    await world.panelInvoke('extensions', 'setStyleSeed', [{ axis: 'outfit', seed: 'moto_sleek' }]);
    await world.panelInvoke('extensions', 'setStyleSeed', [{ axis: 'living', seed: 'reed_calm' }]);
    await world.panelInvoke('extensions', 'setStyleSeed', [{ axis: 'taste', seed: 'spicy_savory' }]);
    await world.panelInvoke('extensions', 'setStyleSeed', [{ axis: 'travel', seed: 'street_food' }]);

    const { doc } = makeDom();
    globalThis.document = doc;
    globalThis.window = { document: doc };

    const extRoot = doc.createElement('div');
    const cleanup = await panels.extensions.mount({
      root: extRoot,
      language: 'zh',
      invoke: (method, args) => world.panelInvoke('extensions', method, args ?? []),
      timeout: () => 0,
    });

    const spCard = findOne(extRoot, (n) => n.attrs?.['data-style-profile-card'] === '1');
    assert.ok(spCard, '应渲染风格画像卡片');

    // 每个维度下拉 <option> 保留原 value，显示中文人话
    for (const axis of STYLE_AXES) {
      const sel = findOne(spCard, (n) => n.attrs?.['data-style-seed-select'] === axis);
      assert.ok(sel, `应渲染 ${axis} 种子下拉`);
      const opts = findAll(sel, (n) => n.tagName === 'OPTION');
      const expectedValues = ['', ...STYLE_AXIS_TAGS[axis]];
      assert.deepEqual(opts.map((o) => o.value), expectedValues, `${axis} 下拉 value 必须原样保留协议枚举`);
      for (const op of opts.slice(1)) {
        assert.ok(op.textContent.includes(STYLE_TAG_LABEL[op.value]), `${op.value} 选项应含中文名`);
        assert.equal(op.textContent.includes(op.value), false, `${op.value} 选项展示不得暴露裸英文代码`);
        assert.equal(/[a-z]+_[a-z]+/i.test(op.textContent), false, `选项不得含下划线代码：${op.textContent}`);
      }
    }

    // 整张风格画像卡片可见文本：含 4 个已设中文标签，不含任何裸英文枚举
    const cardText = spCard.textContent;
    assert.match(cardText, /当前风格标签：.*利落机车/);
    assert.match(cardText, /穿搭种子：利落机车/);
    assert.match(cardText, /居家种子：芦苇清静/);
    assert.match(cardText, /口味种子：香辣咸鲜/);
    assert.match(cardText, /旅行种子：街头烟火/);
    for (const tag of allTags) {
      assert.equal(cardText.includes(tag), false, `风格画像卡片文本不得暴露裸英文枚举：${tag}`);
    }

    // 切换下拉并点击保存，确认提交给后端的仍是原枚举 value（wa_relaxed）
    const outfitSel = findOne(spCard, (n) => n.attrs?.['data-style-seed-select'] === 'outfit');
    const outfitRow = findOne(spCard, (n) => n.attrs?.['data-style-axis'] === 'outfit');
    const saveOutfitBtn = findOne(outfitRow, (n) => n.tagName === 'BUTTON' && n.textContent === '保存种子');
    outfitSel.value = 'wa_relaxed';
    saveOutfitBtn.click();
    await new Promise((r) => setTimeout(r, 30));
    const afterSnap = await world.panelInvoke('extensions', 'snapshot', []);
    assert.equal(afterSnap.dlcCompanion.styleProfile.seeds.outfit, 'wa_relaxed');
    const updatedSpCard = findOne(extRoot, (n) => n.attrs?.['data-style-profile-card'] === '1');
    assert.ok(updatedSpCard);
    assert.match(updatedSpCard.textContent, /穿搭种子：和风松弛/);
    assert.equal(updatedSpCard.textContent.includes('wa_relaxed'), false);

    // 清除种子（选空串）并点击保存：回显恢复「未设」且反馈中文，后端清空对应种子
    const clearOutfitSel = findOne(updatedSpCard, (n) => n.attrs?.['data-style-seed-select'] === 'outfit');
    const clearOutfitRow = findOne(updatedSpCard, (n) => n.attrs?.['data-style-axis'] === 'outfit');
    const clearOutfitBtn = findOne(clearOutfitRow, (n) => n.tagName === 'BUTTON' && n.textContent === '保存种子');
    clearOutfitSel.value = '';
    clearOutfitBtn.click();
    await new Promise((r) => setTimeout(r, 30));
    const clearedSnap = await world.panelInvoke('extensions', 'snapshot', []);
    assert.equal(clearedSnap.dlcCompanion.styleProfile.seeds.outfit || '', '');
    const clearedSpCard = findOne(extRoot, (n) => n.attrs?.['data-style-profile-card'] === '1');
    assert.ok(clearedSpCard);
    assert.match(clearedSpCard.textContent, /穿搭种子：未设/);
    assert.match(clearedSpCard.textContent, /穿搭种子已清除/);
    assert.equal(clearedSpCard.textContent.includes('wa_relaxed'), false);

    cleanup?.();
    await world.stop();
  } finally {
    globalThis.document = prevDoc;
    globalThis.window = prevWin;
    rmSync(dir, { recursive: true, force: true });
  }
});

test('2. 爱好 / 双周雅集赛道 / 每日创作配额 / 水印等其他枚举全量走中文兜底，无裸下划线代码', async () => {
  const prevDoc = globalThis.document;
  const prevWin = globalThis.window;
  try {
    const panelMod = await import(`../web/panel-3.11.0.js?othercn=${Date.now()}`);
    const { HOBBY_LABEL_MAP, COMP_TRACK_LABEL_MAP, formatHobbyLabel, formatCompTrackLabel } = panelMod;
    const { panels } = panelMod.default;

    for (const id of HOBBY_IDS) {
      assert.equal(HOBBY_LABEL_MAP[id], HOBBY_LABEL[id], `爱好 ${id} 映射缺失或不一致`);
      assert.equal(formatHobbyLabel(id), HOBBY_LABEL[id]);
    }
    for (const tr of COMP_TRACKS) {
      assert.equal(COMP_TRACK_LABEL_MAP[tr], COMP_TRACK_LABEL[tr], `赛道 ${tr} 映射缺失或不一致`);
      assert.equal(formatCompTrackLabel(tr), COMP_TRACK_LABEL[tr]);
    }

    // 即使后端快照未提供 label 字段，前端渲染也走中文兜底
    const { doc } = makeDom();
    globalThis.document = doc;
    globalThis.window = { document: doc };

    const strippedGrowthSnap = {
      town: { name: '兰州' },
      money: { ownCash: 300, allowanceCash: 50, cash: 350 },
      knowledgeSystem: { unspentPoints: 1, poolProgress: 0.4, allocated: {}, lastActiveAtMs: {}, activeCourses: [] },
      uiV2: {
        schemaVersion: 2,
        header: { locationLabel: '🏡 兰州', currentPlaceLabel: '📍 在主城居家', homeTownLabel: '🏡 主城：兰州', ownCash: 300, allowanceCash: 50, totalCashMirror: 350, inTrip: false, isSleeping: false },
        noticeBoard: [],
        hobbiesAndCompetition: {
          hobbies: HOBBY_IDS.map((hobbyId) => ({ hobbyId, value: 30 })),
          weeklyVenues: [{ venueId: 'v1', venueName: '河岸旧书摊', hobbyId: 'reading_journal', kind: 'shop', ticketPrice: 10, durationMin: 30, lootItem: '旧书签' }],
          competition: {
            title: '兰州双周雅集',
            cycleId: '2026-C1',
            daysLeft: 5,
            entryFee: 30,
            tracks: COMP_TRACKS.map((track) => ({ track, entered: false, submitted: false, settled: false })),
          },
          works: [],
        },
      },
    };
    const growthRoot = doc.createElement('div');
    const cleanupG = await panels.growth.mount({
      root: growthRoot,
      language: 'zh',
      invoke: () => Promise.resolve(strippedGrowthSnap),
      timeout: () => 0,
    });
    const hbCard = findOne(growthRoot, (n) => n.attrs?.['data-hobbies-card'] === '1');
    assert.ok(hbCard);
    for (const id of HOBBY_IDS) {
      assert.ok(hbCard.textContent.includes(HOBBY_LABEL[id]), `应渲染中文爱好名 ${HOBBY_LABEL[id]}`);
      assert.equal(hbCard.textContent.includes(id), false, `不得暴露裸爱好 ID ${id}`);
    }
    for (const tr of COMP_TRACKS) {
      assert.ok(hbCard.textContent.includes(`${COMP_TRACK_LABEL[tr]}：`), `应渲染中文赛道名 ${COMP_TRACK_LABEL[tr]}`);
    }
    cleanupG?.();

    // 扩展面板水印下拉保留 auto/crop/off 原 value，展示纯中文文案
    const extRoot = doc.createElement('div');
    const cleanupE = await panels.extensions.mount({
      root: extRoot,
      language: 'zh',
      invoke: () => Promise.resolve({
        town: { name: '兰州' },
        money: { ownCash: 300, allowanceCash: 0, cash: 300 },
        image: { enabled: false, protocol: 'openai', preset: 'doubao', watermark: 'auto', promptSource: 'builtin' },
        uiV2: {
          schemaVersion: 2,
          header: { locationLabel: '🏡 兰州', currentPlaceLabel: '📍 在主城居家', homeTownLabel: '🏡 主城：兰州', ownCash: 300, allowanceCash: 0, totalCashMirror: 300, inTrip: false, isSleeping: false },
          noticeBoard: [],
        },
      }),
      timeout: () => 0,
    });
    const watermarkSel = findAll(extRoot, (n) => n.tagName === 'SELECT').find((sel) => {
      const vals = findAll(sel, (o) => o.tagName === 'OPTION').map((o) => o.value);
      return vals.join(',') === 'auto,crop,off';
    });
    assert.ok(watermarkSel, '应渲染水印下拉选择框');
    const wmOpts = findAll(watermarkSel, (o) => o.tagName === 'OPTION');
    assert.deepEqual(wmOpts.map((o) => o.value), ['auto', 'crop', 'off']);
    assert.match(wmOpts[0].textContent, /水印：自动/);
    assert.match(wmOpts[1].textContent, /水印：强制裁剪 8%/);
    assert.match(wmOpts[2].textContent, /水印：关闭/);
    for (const o of wmOpts) {
      assert.equal(/水印:(auto|off)/.test(o.textContent), false, `水印选项不得暴露裸英文：${o.textContent}`);
    }
    cleanupE?.();
  } finally {
    globalThis.document = prevDoc;
    globalThis.window = prevWin;
  }
});

test('3. 帮助词典覆盖全 6 主导航主要卡片，标题带「？」按钮与弹窗键盘交互，且只读卡片零写按钮', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'life-ui-help-modal-'));
  const prevDoc = globalThis.document;
  const prevWin = globalThis.window;
  try {
    const panelMod = await import(`../web/panel-3.11.0.js?help=${Date.now()}`);
    const { HELP_TOPICS } = panelMod;
    const { panels } = panelMod.default;

    // 1) 帮助词典完整性与双段结构校验（这是干嘛的 + 该怎么做）
    const requiredTopics = [
      'now_overview', 'now_vitals_mood', 'now_intent_rhythm', 'ad_plaza', 'whale_barometer', 'hobbies_overview',
      'home_overview', 'home_pets', 'home_honor_cabinet', 'home_photo_wall', 'home_travel_corner', 'home_furniture_market', 'home_moves',
      'career_profile', 'career_city_featured', 'career_available_jobs', 'career_studios', 'career_kitchen_recipes',
      'career_market_stall', 'career_fish_shop', 'career_live_house', 'career_estate_dlc', 'career_farm_plots', 'career_ranch_pens', 'career_farm_helper',
      'growth_knowledge', 'growth_courses', 'growth_assets', 'growth_ledger', 'growth_whale_ledger', 'growth_loan',
      'growth_diary', 'growth_artifacts', 'growth_social_visits', 'growth_journey_link', 'growth_allowance', 'growth_hobbies_comp',
      'mail_inbox',
      'ext_workshop', 'ext_image_config', 'ext_auto_photo_policy', 'ext_prompt_center', 'ext_local_prompts',
      'ext_album_manual', 'ext_ref_library', 'ext_dlc_estate', 'ext_dlc_companion', 'ext_rhythm_config', 'ext_style_profile', 'ext_creative_quota',
    ];
    for (const key of requiredTopics) {
      const topic = HELP_TOPICS[key];
      assert.ok(topic, `HELP_TOPICS 缺少词条 ${key}`);
      assert.ok(typeof topic.title === 'string' && topic.title.trim().length >= 2, `${key} 缺少标题`);
      assert.ok(typeof topic.what === 'string' && topic.what.trim().length >= 10, `${key} 缺少「这是干嘛的」说明`);
      assert.ok(Array.isArray(topic.how) && topic.how.length >= 2, `${key} 「该怎么做」至少 2 条指引`);
      for (const step of topic.how) {
        assert.ok(typeof step === 'string' && step.trim().length >= 8, `${key} 操作步骤过短`);
      }
    }

    // 2) CSS 样式与窄屏 380px 适配校验
    const panelSrc = readFileSync(new URL('../web/panel-3.11.0.js', import.meta.url), 'utf8');
    assert.match(panelSrc, /\.lf-help-btn\s*\{/);
    assert.match(panelSrc, /\.lf-help-btn:hover\s*\{/);
    assert.match(panelSrc, /\.lf-help-btn:focus-visible\s*\{/);
    assert.match(panelSrc, /\.lf-h-help\s*\{[^}]*flex-wrap:\s*nowrap/);
    assert.match(panelSrc, /\.lf-select\s*\{[^}]*max-width:\s*100%/);
    assert.match(panelSrc, /@media\s*\(max-width:\s*420px\)/);

    // 3) 真实 LifeWorld（开启一期+二期+领养宠物+写一篇作品）挂载全部 6 个主导航
    const world = makeWorld(dir, { dlcEstateEnabled: true, dlcCompanionEnabled: true });
    await world.start(makeHost());
    world.state.money.ownCash = 1200;
    world.state.money.cash = 1200;
    await world.tools().find((t) => t.name === 'life_pet_manage').handler({ action: 'adopt', breed: 'orange_cat', name: '小橘' });
    await world.tools().find((t) => t.name === 'life_hobby_act').handler({
      action: 'write_artifact',
      hobbyId: 'reading_journal',
      title: '河畔笔记',
      content: '傍晚河风很轻，路灯一盏盏亮起来。',
    });

    const uiDef = world.webUi();
    assert.deepEqual(uiDef.panels.map((p) => p.id), ['now', 'home', 'career', 'growth', 'mail', 'extensions', 'schedule'], '7 主导航不变');

    const { doc } = makeDom();
    globalThis.document = doc;
    globalThis.window = { document: doc };

    const mounted = {};
    const cleanups = [];
    for (const tabId of ['now', 'home', 'career', 'growth', 'mail', 'extensions', 'schedule']) {
      const root = doc.createElement('div');
      const stop = await panels[tabId].mount({
        root,
        language: 'zh',
        invoke: (method, args) => world.panelInvoke(tabId, method, args ?? []),
        timeout: () => 0,
      });
      mounted[tabId] = root;
      if (typeof stop === 'function') cleanups.push(stop);
      const triggers = findAll(root, (n) => n.attrs?.['data-help-trigger'] === '1');
      assert.ok(triggers.length >= 1, `${tabId} 面板应至少渲染 1 个「？」帮助按钮`);
      for (const tr of triggers) {
        assert.equal(tr.textContent, '?');
        assert.equal(tr.attrs?.role, 'button');
        assert.equal(tr.attrs?.tabindex, '0');
        assert.ok(tr.attrs?.['aria-label'] && tr.attrs['aria-label'].includes('帮助说明'));
        assert.ok(HELP_TOPICS[tr.attrs?.['data-help-key']], `未知帮助词条 ${tr.attrs?.['data-help-key']}`);
      }
    }

    // 关键功能卡片均已挂上「？」
    const assertHasHelp = (tabId, key) => {
      const found = findOne(mounted[tabId], (n) => n.attrs?.['data-help-key'] === key);
      assert.ok(found, `${tabId} 面板应挂载帮助图标 ${key}`);
      return found;
    };
    assertHasHelp('now', 'now_overview');
    assertHasHelp('now', 'now_vitals_mood');
    assertHasHelp('now', 'now_intent_rhythm');
    assertHasHelp('now', 'hobbies_overview');
    assertHasHelp('home', 'home_overview');
    const petHelp = assertHasHelp('home', 'home_pets');
    assertHasHelp('home', 'home_honor_cabinet');
    assertHasHelp('home', 'home_photo_wall');
    assertHasHelp('home', 'home_travel_corner');
    assertHasHelp('home', 'home_furniture_market');
    assertHasHelp('home', 'home_moves');
    assertHasHelp('career', 'career_profile');
    assertHasHelp('career', 'career_studios');
    assertHasHelp('career', 'career_kitchen_recipes');
    assertHasHelp('career', 'career_market_stall');
    assertHasHelp('career', 'career_fish_shop');
    assertHasHelp('career', 'career_estate_dlc');
    assertHasHelp('career', 'career_farm_plots');
    assertHasHelp('career', 'career_ranch_pens');
    assertHasHelp('career', 'career_farm_helper');
    assertHasHelp('growth', 'growth_knowledge');
    assertHasHelp('growth', 'growth_assets');
    assertHasHelp('growth', 'growth_ledger');
    assertHasHelp('growth', 'growth_loan');
    assertHasHelp('growth', 'growth_diary');
    assertHasHelp('growth', 'growth_artifacts');
    assertHasHelp('growth', 'growth_allowance');
    assertHasHelp('growth', 'growth_hobbies_comp');
    assertHasHelp('mail', 'mail_inbox');
    assertHasHelp('extensions', 'ext_workshop');
    assertHasHelp('extensions', 'ext_image_config');
    assertHasHelp('extensions', 'ext_prompt_center');
    assertHasHelp('extensions', 'ext_local_prompts');
    assertHasHelp('extensions', 'ext_album_manual');
    assertHasHelp('extensions', 'ext_ref_library');
    assertHasHelp('extensions', 'ext_dlc_estate');
    assertHasHelp('extensions', 'ext_dlc_companion');
    assertHasHelp('extensions', 'ext_rhythm_config');
    const styleHelp = assertHasHelp('extensions', 'ext_style_profile');
    const quotaHelp = assertHasHelp('extensions', 'ext_creative_quota');

    // 验证每日配额文案不含裸代码 write_artifact
    const quotaCard = findOne(mounted.extensions, (n) => n.attrs?.['data-creative-quota-card'] === '1');
    assert.ok(quotaCard);
    assert.equal(quotaCard.textContent.includes('write_artifact'), false, '每日配额卡片不得暴露 write_artifact');

    // 4) 弹窗交互：点击打开 → Escape 关闭 → Enter 打开 → 遮罩关闭 → Space 打开 → 关闭按钮关闭
    const extModal = findOne(mounted.extensions, (n) => n.attrs?.['data-modal-viewer'] === '1');
    assert.equal(extModal.hidden, true);
    styleHelp.click();
    assert.equal(extModal.hidden, false, '点击「？」应弹出帮助弹窗');
    assert.equal(extModal.attrs?.['data-help-modal-open'], 'ext_style_profile');
    assert.match(extModal.textContent, /这是干嘛的/);
    assert.match(extModal.textContent, /该怎么做/);
    assert.match(extModal.textContent, /风格画像与初始种子/);
    doc.dispatchDoc('keydown', { key: 'Escape' });
    assert.equal(extModal.hidden, true, '按 Esc 应关闭帮助弹窗');

    quotaHelp.dispatch('keydown', { key: 'Enter' });
    assert.equal(extModal.hidden, false, '按 Enter 应打开帮助弹窗');
    assert.equal(extModal.attrs?.['data-help-modal-open'], 'ext_creative_quota');
    assert.match(extModal.textContent, /每日创作配额/);
    extModal.dispatch('click', { target: extModal });
    assert.equal(extModal.hidden, true, '点击遮罩层应关闭帮助弹窗');

    const homeModal = findOne(mounted.home, (n) => n.attrs?.['data-modal-viewer'] === '1');
    petHelp.dispatch('keydown', { key: ' ' });
    assert.equal(homeModal.hidden, false, '按 Space 应打开居家宠物帮助弹窗');
    assert.equal(homeModal.attrs?.['data-help-modal-open'], 'home_pets');
    assert.match(homeModal.textContent, /居家宠物角/);
    const closeBtn = findOne(homeModal, (n) => n.tagName === 'BUTTON' && n.textContent.includes('关闭'));
    closeBtn.click();
    assert.equal(homeModal.hidden, true, '点击关闭按钮应关闭弹窗');

    // 5) 只读红线复核：居家宠物角、首页爱好速览零写按钮；成长爱好与赛事仅允许阅读全文按钮
    const homePetSlot = findOne(mounted.home, (n) => n.attrs?.['data-mod-slot'] === 'home_room_extra');
    assert.ok(homePetSlot);
    assert.equal(findAll(homePetSlot, (n) => n.tagName === 'BUTTON').length, 0, '居家宠物只读卡不得混入任何写操作按钮');

    const nowHobbySlot = findOne(mounted.now, (n) => n.attrs?.['data-mod-slot'] === 'overview_widgets');
    assert.ok(nowHobbySlot);
    assert.equal(findAll(nowHobbySlot, (n) => n.tagName === 'BUTTON').length, 0, '首页爱好速览只读卡不得混入任何写操作按钮');

    const hbCard = findOne(mounted.growth, (n) => n.attrs?.['data-hobbies-card'] === '1');
    assert.ok(hbCard);
    const hbButtons = findAll(hbCard, (n) => n.tagName === 'BUTTON');
    assert.ok(hbButtons.length >= 1);
    for (const b of hbButtons) {
      assert.equal(b.attrs?.['data-artifact-read'], '1', '爱好与赛事卡片仅允许阅读全文按钮');
      assert.doesNotMatch(b.textContent, /一键|替她|练习|报名|交稿|出门|逛店|喂食|领养/);
    }

    for (const stop of cleanups) stop();
    await world.stop();
  } finally {
    globalThis.document = prevDoc;
    globalThis.window = prevWin;
    rmSync(dir, { recursive: true, force: true });
  }
});
