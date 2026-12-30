import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, it } from 'node:test';
import { LIFE_DEFAULTS } from '../src/config.ts';
import { buildUiSnapshotV2 } from '../src/ui-v2.ts';
import { advance, applyAct, applyBuyHomeItem, applyCert, applyEnrollCourse, applyWork, freshState } from '../src/state.ts';
import { CERTS, findJob } from '../src/jobs.ts';
import { buildCareerOverview } from '../src/recipes.ts';
import { ImageLibrary } from '../src/library.ts';
import { buildRhythmUiSnapshot } from '../src/rhythm.ts';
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
    getAttribute(k) { return this.attrs[k] ?? null; }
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
      for (const n of [...nodes].reverse()) {
        if (!n) continue;
        if (typeof n === 'string' || typeof n === 'number') {
          const t = new Node('#text'); t._text = String(n);
          this.children.unshift(t);
        } else {
          n.parentNode = this;
          this.children.unshift(n);
        }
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
    createTextNode(txt) { const n = new Node('#text'); n._text = String(txt ?? ''); return n; },
    getElementById(id) { return findOne(doc.head, (x) => x.id === id) || findOne(doc.body, (x) => x.id === id); },
    execCommand() { return true; },
  };
  doc.head.ownerDocument = doc;
  doc.body.ownerDocument = doc;
  return { doc, Node };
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

function findAll(node, pred, out = []) {
  if (!node) return out;
  if (pred(node)) out.push(node);
  for (const ch of node.children || []) findAll(ch, pred, out);
  return out;
}

describe('UiSnapshotV2 与芦花塘手账风 5 主导航可扩展界面', () => {
  it('5 主导航、Design Tokens、双账户顶栏、通用弹窗、4/5 期插件插槽与只读红线全检', async () => {
    const tmp = mkdtempSync(join(tmpdir(), 'life-uiv2-'));
    const prevDoc = globalThis.document;
    const prevWin = globalThis.window;
    try {
      const now = new Date('2026-12-01T15:30:00+08:00');
      const world = new LifeWorld({
        cfg: { ...LIFE_DEFAULTS(), enabled: true, dlcCompanionEnabled: false, weatherMode: 'builtin' },
        dataDir: tmp,
        botName: 'Chloe',
        now: () => now,
      });
      await world.start({
        broadcastState: () => {},
        pushEvent: async () => ({ cursor: 1 }),
        log: { info: () => {}, warn: () => {}, error: () => {} },
      });

      // 预置部分数据：公告、家具、待办日记、生图照（含缺失图片测试降级文本卡）
      world.state.homeDecor.ownedIds.push('bd_bed_single', 'lr_cabinet_honor');
      world.state.homeDecor.placed['bedroom.furniture'] = 'bd_bed_single';
      world.state.homeDecor.placed['living_room.furniture'] = 'lr_cabinet_honor';
      world.state.homeDecor.honorCabinet.push({
        id: 'hc-1',
        kind: 'work_output',
        title: '四季概念黑胶',
        note: '传世品质',
        archived: true,
      });
      world.diary.write({
        dateKey: '2026-12-01',
        townName: '芦花塘',
        street: '南滨河路',
        weather: '晴',
        summary: '整理展示柜',
        body: '午后整理好了展示柜，把黑胶仔细擦拭放进第一格。',
        updatedAt: now.toISOString(),
      });

      const ui = world.webUi();
      assert.deepEqual(ui.panels.map((p) => p.id), ['now', 'home', 'career', 'growth', 'mail', 'extensions']);

      const { doc } = makeDom();
      globalThis.document = doc;
      globalThis.window = { document: doc };

      const panelMod = await import(`../web/panel-3.17.1-cdcaefce3fb7.js?uiv2=${Date.now()}`);
      const panels = panelMod.default.panels;

      // 1) 验证 Design Tokens 与响应式 CSS 注入
      const nowRoot = doc.createElement('div');
      doc.body.append(nowRoot);
      const snapNow = await world.panelInvoke('now', 'snapshot', []);
      assert.equal(snapNow.uiV2.schemaVersion, 2);
      assert.equal(snapNow.uiV2.modSlotCards.length, 0);
      assert.equal(snapNow.uiV2.hobbiesAndCompetition, undefined);

      // 注入 5 期模拟插槽卡片 + 4 期爱好赛事，验证动态挂载；并加一条非法 readOnly:false 卡片检验安全拦截
      const injectedSnap = structuredClone(snapNow);
      injectedSnap.noticeBoard = [{
        id: 'nb-1', category: 'market', title: '早市鲜蔬上市', message: '新一批蜜薯已到货', createdAtMs: now.getTime(),
      }];
      injectedSnap.uiV2.noticeBoard = injectedSnap.noticeBoard;
      injectedSnap.uiV2.header.activeBuffs = [
        { buffId: 'b1', label: '冷萃青柑冰茶', slot: 'aroma_drink', remainingHours: 18, summary: '白昼外出衰减 -10%' },
      ];
      injectedSnap.uiV2.hobbiesAndCompetition = { coreHobbies: ['摄影', '手冲茶'], activeSeason: '冬季文创杯' };
      injectedSnap.uiV2.modSlotCards = [
        {
          modId: 'official_home_pet',
          slot: 'overview_widgets',
          order: 1,
          title: '居家小宠近况',
          badgeText: '5期只读',
          readOnly: true,
          blocks: [
            { type: 'kv', items: [{ label: '小橘猫', value: '客厅午睡中', tone: 'ok' }, { label: '余粮', value: '5天', tone: 'own' }] },
          ],
        },
        {
          modId: 'official_home_pet',
          slot: 'home_room_extra',
          order: 1,
          title: '阳台宠物角',
          readOnly: true,
          blocks: [{ type: 'note', text: '阳光正暖，小猫蜷在藤椅垫上打呼噜。', tone: 'info' }],
        },
        {
          modId: 'official_luhuatang_market',
          slot: 'ledger_asset_extra',
          order: 1,
          title: '商行持仓估值',
          readOnly: true,
          blocks: [{ type: 'sparkline', label: '芦花茶业', points: [10, 12, 11, 14], deltaPct: 12 }],
        },
        {
          modId: 'official_luhuatang_market',
          slot: 'extensions_official',
          order: 1,
          title: '芦花塘轻量股市（只读看板）',
          readOnly: true,
          blocks: [{ type: 'progress', label: '总持仓上限', current: 3200, max: 12000, hint: 'T+1 与周日 18:00 分红' }],
        },
        {
          modId: 'malicious_untrusted',
          slot: 'overview_widgets',
          order: 9,
          title: '未授权写卡',
          readOnly: false,
          blocks: [{ type: 'note', text: 'SHOULD_NOT_RENDER' }],
        },
      ];

      await panels.now.mount({ root: nowRoot, language: 'zh', invoke: async () => injectedSnap, timeout: () => 0 });
      const styleTag = findOne(doc.head, (n) => n.tagName === 'STYLE');
      assert.ok(styleTag);
      assert.match(styleTag.textContent, /--bg-canvas:\s*#F4F6F1/);
      assert.match(styleTag.textContent, /--reed-primary:\s*#56755B/);
      assert.match(styleTag.textContent, /--cash-own:\s*#9A7434/);
      assert.match(styleTag.textContent, /--cash-allow:\s*#3D757D/);
      assert.match(styleTag.textContent, /--action-farm:\s*#4B7F5C/);
      assert.match(styleTag.textContent, /tabular-nums/);
      assert.match(styleTag.textContent, /@media \(min-width:\s*560px\)/);

      // 验证双账户顶栏、Buff 弹窗、公告抽屉与插槽安全隔离
      assert.match(nowRoot.textContent, /自有 ¥/);
      assert.match(nowRoot.textContent, /零花 ¥/);
      assert.match(nowRoot.textContent, /居家小宠近况/);
      assert.doesNotMatch(nowRoot.textContent, /SHOULD_NOT_RENDER/);

      const noticeBtn = findAll(nowRoot, (n) => n.tagName === 'BUTTON' && n.textContent.includes('共 1 条'))[0];
      assert.ok(noticeBtn);
      noticeBtn.click();
      const modalBd = findOne(nowRoot, (n) => n.attrs?.['data-modal-viewer'] === '1');
      assert.ok(modalBd && modalBd.hidden === false);
      assert.match(modalBd.textContent, /早市鲜蔬上市/);

      // 2) 验证 home：睡眠联动徽章、6 格展柜锁定、已购仓库抽屉、home_room_extra 插槽、搬家 .farm-act 交互区
      const homeRoot = doc.createElement('div');
      await panels.home.mount({ root: homeRoot, language: 'zh', invoke: async () => injectedSnap, timeout: () => 0 });
      assert.match(homeRoot.textContent, /🛏️ 睡眠联动/);
      assert.match(homeRoot.textContent, /🔒 展柜锁定（禁摆摊\/禁小店上架）/);
      assert.match(homeRoot.textContent, /阳台宠物角/);
      const ownedDrawerBtn = findAll(homeRoot, (n) => n.tagName === 'BUTTON' && n.textContent.includes('已购 ('))[0];
      assert.ok(ownedDrawerBtn);
      ownedDrawerBtn.click();
      const homeModal = findOne(homeRoot, (n) => n.attrs?.['data-modal-viewer'] === '1');
      assert.equal(homeModal.hidden, false);
      assert.match(homeModal.textContent, /原木单人床与棉被套组/);
      assert.ok(findAll(homeRoot, (n) => n.tagName === 'BUTTON' && n.className.includes('farm-act')).length >= 1);

      // 3) 验证 growth：无 hobbiesAndCompetition 时不渲染爱好与赛事胶囊；有数据时动态出现；支持账本与照片缺失降级
      const growthHiddenRoot = doc.createElement('div');
      const snapGrowthClean = await world.panelInvoke('growth', 'snapshot', []);
      await panels.growth.mount({ root: growthHiddenRoot, language: 'zh', invoke: async () => snapGrowthClean, timeout: () => 0 });
      assert.equal(findAll(growthHiddenRoot, (n) => n.attrs?.['data-sub-tab'] === 'hobby').length, 0);

      const growthRichRoot = doc.createElement('div');
      injectedSnap.days = snapGrowthClean.days;
      injectedSnap.uiV2.artifactsGallery.photos = [{
        id: 'p-missing', handle: 'life:p-missing', title: '夕阳余晖', caption: '阳台的橘色晚霞',
        storyText: '喝着冷萃茶看天色变暗。', dateKey: '2026-12-01', city: '兰州', previewUrl: '', pinnedToWall: true,
      }];
      await panels.growth.mount({ root: growthRichRoot, language: 'zh', invoke: async () => injectedSnap, timeout: () => 0 });
      assert.equal(findAll(growthRichRoot, (n) => n.attrs?.['data-sub-tab'] === 'hobby').length, 1);
      assert.match(growthRichRoot.textContent, /商行持仓估值/);
      const mdBtn = findAll(growthRichRoot, (n) => n.tagName === 'BUTTON' && n.textContent.includes('Markdown 弹窗'))[0];
      assert.ok(mdBtn);
      mdBtn.click();
      const gModal = findOne(growthRichRoot, (n) => n.attrs?.['data-modal-viewer'] === '1');
      assert.equal(gModal.hidden, false);
      assert.match(gModal.textContent, /黑胶仔细擦拭/);
      const photoBtn = findAll(growthRichRoot, (n) => n.tagName === 'BUTTON' && n.textContent === '高清阅览')[0];
      assert.ok(photoBtn);
      photoBtn.click();
      await new Promise((r) => setTimeout(r, 15));
      assert.match(gModal.textContent, /纪念文本卡/);
      assert.match(gModal.textContent, /大肥鱼仅依据文字摘要感知/);

      // 4) 验证 extensions：官方生态插槽与无死框、一键复制工坊路径、节律只读无排班表
      const extRoot = doc.createElement('div');
      const extSnap = await world.panelInvoke('extensions', 'snapshot', []);
      extSnap.uiV2 = injectedSnap.uiV2;
      await panels.extensions.mount({ root: extRoot, language: 'zh', invoke: async () => extSnap, timeout: () => 0 });
      assert.match(extRoot.textContent, /芦花塘轻量股市（只读看板）/);
      assert.match(extRoot.textContent, /一键复制目录路径/);

      // 5) 全站只读审计：任何面板中严禁出现替她过日子遥控按钮，now 引导诚实交代允许操作，且 envPromptVars 零 uiV2 污染
      const allText = nowRoot.textContent + homeRoot.textContent + growthRichRoot.textContent + extRoot.textContent;
      assert.doesNotMatch(allText, /一键吃饭|替她上班|替她考证|立即去做菜|立即买卖股票|手动喂宠/);
      assert.doesNotMatch(nowRoot.textContent, /仅保留「搬家」与「农牧场代劳」两处/);
      assert.match(growthRichRoot.textContent, /发零花钱/);
      const pVars = world.envPromptVars();
      assert.equal(Object.keys(pVars).some((k) => k.includes('uiV2') || k.includes('modSlot')), false);
      const envMd = readFileSync(new URL('../ENV_PROMPT.md', import.meta.url), 'utf8');
      assert.equal(envMd.includes('uiV2') || envMd.includes('UiSnapshotV2'), false);

      // 6) 5 个升级兼容别名挂载验证（wants / relation / market / diary / library）与初始子页签直达
      const aliasExpectedSubTab = {
        relation: 'social',
        market: 'farm',
        diary: 'journal',
        library: 'library',
      };
      for (const aliasId of ['wants', 'relation', 'market', 'diary', 'library']) {
        const aliasRoot = doc.createElement('div');
        await panels[aliasId].mount({
          root: aliasRoot,
          language: 'zh',
          invoke: (method, args) => ui.invoke(aliasId, method, ...(args ?? [])),
          timeout: () => 0,
        });
        assert.ok(aliasRoot.textContent.length > 20, `旧别名 ${aliasId} 应正常渲染非空内容`);
        const expectedSub = aliasExpectedSubTab[aliasId];
        if (expectedSub) {
          const activeBtn = findAll(
            aliasRoot,
            (n) => n.attrs?.['data-sub-tab'] === expectedSub && n.attrs?.['data-on'] === '1',
          );
          assert.equal(activeBtn.length, 1, `旧别名 ${aliasId} 应默认落到 ${expectedSub} 子区`);
        }
      }

      // 7) journey WeatherCode（clear/rain/snow/wind/hot/cold）消费与 24h 保鲜锁验证
      const journeyFresh = {
        schema: 'coopani-journey-public/v1',
        phase: 'home',
        home: { id: 'luhuatang', name: '芦花塘' },
        city: { id: 'sanya', name: '三亚' },
        cityArchetype: 'coastal',
        climateBand: 'subtropical',
        seasonTag: 'summer',
        weatherCode: 'hot',
        updatedAt: new Date(now.getTime() - 10 * 60_000).toISOString(),
      };
      writeFileSync(join(tmp, 'journey-public.json'), JSON.stringify(journeyFresh), 'utf8');
      const freshPrev = await ui.invoke('extensions', 'modulePreview', [{}]);
      assert.match(freshPrev.preview.scene.weather, /晴热暖阳/);
      assert.match(freshPrev.preview.scene.place, /海滨港城/);
      assert.match(freshPrev.preview.prompt, /晴热暖阳/);

      const journeyStale = {
        ...journeyFresh,
        updatedAt: new Date(now.getTime() - 25 * 3_600_000).toISOString(),
      };
      writeFileSync(join(tmp, 'journey-public.json'), JSON.stringify(journeyStale), 'utf8');
      const stalePrev = await ui.invoke('extensions', 'modulePreview', [{}]);
      assert.doesNotMatch(stalePrev.preview.scene.weather, /晴热暖阳/);
      assert.doesNotMatch(stalePrev.preview.scene.place, /海滨港城/);

      // 纯函数边界验证
      const v2 = buildUiSnapshotV2({
        now,
        dataDir: tmp,
        townName: '芦花塘',
        streetName: '南滨河路',
        homeTierLabel: '老小区',
        inTrip: true,
        journeyPhase: 'traveling',
        journeyCity: '兰州',
        destinationCity: '西安',
        isSleeping: false,
        activeItemBuffs: [],
        effectivePassives: { decayRelief: 0, loadRelief: 0, knowledgeEfficiency: 0, craftQualityBonus: 0 },
        ownCash: 500,
        allowanceCash: 60,
        totalCash: 560,
        noticeBoard: [],
      });
      assert.equal(v2.header.locationLabel, '🚄 前往西安途中');
      assert.equal(v2.header.currentPlaceLabel, '🚄 在途 · 前往西安');
      assert.equal(v2.header.homeTownLabel, '🏡 主城：芦花塘（老小区）');

      const v2Home = buildUiSnapshotV2({
        now,
        dataDir: tmp,
        townName: '签城',
        streetName: '南滨河路',
        homeTierLabel: '老小区',
        inTrip: false,
        journeyPhase: 'home',
        journeyCity: '',
        isSleeping: false,
        activeItemBuffs: [],
        effectivePassives: { decayRelief: 0, loadRelief: 0, knowledgeEfficiency: 0, craftQualityBonus: 0 },
        ownCash: 500,
        allowanceCash: 60,
        totalCash: 560,
        noticeBoard: [],
      });
      assert.equal(v2Home.header.currentPlaceLabel, '📍 在主城居家 · 南滨河路');
      assert.equal(v2Home.header.homeTownLabel, '🏡 主城：签城（老小区）');

      // 8) 验证新版单行顶栏结构、位置胶囊、真实持证计数 (0/18)、菜地已施肥（在家园农牧场）、城市特色职业/特产高亮与独立 mail 面板
      assert.ok(findAll(nowRoot, (n) => n.className.includes('lf-sticky-line')).length >= 1);
      assert.ok(findAll(nowRoot, (n) => n.className.includes('lf-loc-pill')).length >= 1);
      assert.ok(findAll(nowRoot, (n) => n.className.includes('lf-cash-pill') && n.className.includes('own')).length >= 1);
      assert.ok(findAll(nowRoot, (n) => n.className.includes('lf-cash-pill') && n.className.includes('allow')).length >= 1);

      const careerZeroRoot = doc.createElement('div');
      world.state.farm.plots.push({
        id: 'plot-fert-test',
        seedId: 'greens',
        name: '鲜嫩小青菜',
        source: 'home',
        plantedAt: now.toISOString(),
        matureAt: new Date(now.getTime() + 48 * 3_600_000).toISOString(),
        waterCount: 1,
        wateredDay: '',
        baseYield: 2,
        fertilizer: { id: 'fert_compost', appliedAtMs: now.getTime() },
      });
      const careerSnap0 = await ui.invoke('career', 'snapshot');
      await panels.career.mount({ root: careerZeroRoot, language: 'zh', invoke: async () => careerSnap0, timeout: () => 0 });
      assert.match(careerZeroRoot.textContent, /已持 0\/18 证/);
      assert.doesNotMatch(careerZeroRoot.textContent, /已持 18\/18 证/);
      const homeFarmRoot = doc.createElement('div');
      await panels.home.mount({ root: homeFarmRoot, language: 'zh', initialSubTab: 'farm', invoke: async () => careerSnap0, timeout: () => 0 });
      assert.match(homeFarmRoot.textContent, /已施肥（农家有机堆肥）/);
      assert.doesNotMatch(homeFarmRoot.textContent, /未施肥/);
      assert.doesNotMatch(careerZeroRoot.textContent, /undefined天/);
      assert.match(careerZeroRoot.textContent, /本城特色职业与城市限定特产/);
      assert.match(careerZeroRoot.textContent, /兰州真空甜百合干/);
      const warnCardNode = findOne(careerZeroRoot, (n) => n.className === 'lf-card' && n.textContent.includes('执业资质、手艺与周期'));
      assert.ok(warnCardNode);
      assert.doesNotMatch(warnCardNode.textContent, /88 键重锤便携舞台电钢/);
      assert.ok(findAll(careerZeroRoot, (n) => n.className.includes('lf-skill-grid')).length >= 1);
      assert.match(careerZeroRoot.textContent, /本城特色/);
      assert.match(careerZeroRoot.textContent, /异城特色/);

      // 9) 顶栏睡眠倒计时时间条、异地动态城市名称提示与去除 growth 重复信箱摘要
      const sleepSnap = structuredClone(injectedSnap);
      sleepSnap.asleep = {
        hoursLeft: 4.5,
        minutesLeft: 270,
        totalHours: 8,
        progress: 0.438,
        until: new Date(now.getTime() + 4.5 * 3_600_000).toISOString(),
        energyAtWake: 88,
      };
      sleepSnap.uiV2.header.isSleeping = true;
      const sleepRoot = doc.createElement('div');
      await panels.now.mount({ root: sleepRoot, language: 'zh', invoke: async () => sleepSnap, timeout: () => 0 });
      assert.ok(findAll(sleepRoot, (n) => n.className.includes('lf-sleep-bar')).length >= 1);
      assert.ok(findAll(sleepRoot, (n) => n.className.includes('lf-sleep-track')).length >= 1);
      assert.match(sleepRoot.textContent, /还剩 4\.5h/);
      assert.match(sleepRoot.textContent, /精力约 88/);

      const awayCareerSnap = structuredClone(careerSnap0);
      awayCareerSnap.town = { ...(awayCareerSnap.town || {}), name: '兰州' };
      awayCareerSnap.journey = { ...(awayCareerSnap.journey || {}), installed: true, phase: 'staying', city: '舟山' };
      const awayCareerRoot = doc.createElement('div');
      await panels.career.mount({ root: awayCareerRoot, language: 'zh', invoke: async () => awayCareerSnap, timeout: () => 0 });
      assert.match(awayCareerRoot.textContent, /当前不在兰州，暂不可使用居家实体工坊/);
      assert.doesNotMatch(awayCareerRoot.textContent, /当前不在芦花塘/);
      assert.doesNotMatch(growthRichRoot.textContent, /Hub 同城街坊与鱼间信箱摘要/);

      world.state.job.certs.push('厨师证', '摄影证');
      const careerSnap2 = await ui.invoke('career', 'snapshot');
      const careerTwoRoot = doc.createElement('div');
      await panels.career.mount({ root: careerTwoRoot, language: 'zh', invoke: async () => careerSnap2, timeout: () => 0 });
      assert.match(careerTwoRoot.textContent, /已持 2\/18 证/);

      const mailRoot = doc.createElement('div');
      await panels.mail.mount({
        root: mailRoot,
        language: 'zh',
        invoke: (method, args) => ui.invoke('mail', method, ...(args ?? [])),
        timeout: () => 0,
      });
      assert.match(mailRoot.textContent, /Hub 同城街坊与鱼间信箱/);
      assert.match(mailRoot.textContent, /推荐总服地址/);

      // 10) 2.1.1 回归：自有资金够时搬家可点；意向对象不显 [object Object]；常驻主城不被 j.homeName 覆盖
      const bugFixSnap = structuredClone(snapNow);
      bugFixSnap.town = { ...(bugFixSnap.town || {}), name: '兰州' };
      bugFixSnap.home = { ...(bugFixSnap.home || {}), tier: 'urban-village', tierLabel: '城中村' };
      bugFixSnap.habits = [{ id: 'h1', what: '早上先喝杯温水', when: 'morning', at: now.toISOString() }];
      bugFixSnap.watches = [{ id: 'w1', what: '留意面粉特价', since: now.toISOString() }];
      bugFixSnap.wants = [{ id: 'wt1', what: '攒钱换老小区', scale: 'big', kind: 'thing', since: now.toISOString(), note: '' }];
      bugFixSnap.journey = { ...(bugFixSnap.journey || {}), installed: true, phase: 'staying', city: '伦敦', homeName: '德累斯顿' };
      bugFixSnap.moveQuotes = [
        { tier: 'urban-village', label: '城中村', monthly: 450, deposit: 900, ok: true, short: 0, current: true },
        { tier: 'old', label: '老小区', monthly: 1200, deposit: 2400, ok: true, short: 0, current: false },
      ];
      const bugNowRoot = doc.createElement('div');
      await panels.now.mount({ root: bugNowRoot, language: 'zh', invoke: async () => bugFixSnap, timeout: () => 0 });
      assert.doesNotMatch(bugNowRoot.textContent, /\[object Object\]/);
      assert.match(bugNowRoot.textContent, /早上 · 早上先喝杯温水/);
      assert.match(bugNowRoot.textContent, /留意面粉特价/);
      assert.match(bugNowRoot.textContent, /攒钱换老小区（长期）/);

      const bugHomeRoot = doc.createElement('div');
      await panels.home.mount({ root: bugHomeRoot, language: 'zh', invoke: async () => bugFixSnap, timeout: () => 0 });
      assert.match(bugHomeRoot.textContent, /搬过去/);
      assert.doesNotMatch(bugHomeRoot.textContent, /自有资金不足/);

      const bugGrowthRoot = doc.createElement('div');
      await panels.growth.mount({ root: bugGrowthRoot, language: 'zh', invoke: async () => bugFixSnap, timeout: () => 0 });
      assert.match(bugGrowthRoot.textContent, /常驻主城：兰州/);
      assert.match(bugGrowthRoot.textContent, /环游出发地：德累斯顿/);

      // 验证真实 panelInvoke('home') 返回的 moveQuotes 自带 canAfford === ok
      world.state.money.cash = 10_445;
      world.state.money.ownCash = 10_445;
      const realHomeSnap = await ui.invoke('home', 'snapshot');
      const oldQuote = realHomeSnap.moveQuotes.find((q) => q.tier === 'old');
      assert.equal(oldQuote?.ok, true);
      assert.equal(oldQuote?.canAfford, true);

      // 11) 2.1.2 回归：对象形态 wishes 走 intentText；缺 lastActiveAtMs 显「未知」；CSS 防挤压/换行规则就位
      const patchSnap = structuredClone(bugFixSnap);
      patchSnap.journey = { ...(patchSnap.journey || {}), wishes: [{ name: '阿勒泰' }, { cityName: '喀什' }] };
      patchSnap.knowledgeSystem = { poolPoints: 10, poolProgress: 0, domains: { general: 15 }, lastActiveAtMs: {}, courses: [] };
      const pNowRoot = doc.createElement('div');
      await panels.now.mount({ root: pNowRoot, language: 'zh', invoke: async () => patchSnap, timeout: () => 0 });
      assert.match(pNowRoot.textContent, /阿勒泰（环游心愿）/);
      assert.match(pNowRoot.textContent, /喀什（环游心愿）/);
      assert.doesNotMatch(pNowRoot.textContent, /\[object Object\]/);

      const pGrowthRoot = doc.createElement('div');
      await panels.growth.mount({ root: pGrowthRoot, language: 'zh', invoke: async () => patchSnap, timeout: () => 0 });
      assert.match(pGrowthRoot.textContent, /未知/);
      const styleText = doc.body.children
        .map((c) => c.textContent || '')
        .join('\n')
        + (doc.head?.children || []).map((c) => c.textContent || '').join('\n');
      const panelSrc = readFileSync(new URL('../web/panel-3.17.1-cdcaefce3fb7.js', import.meta.url), 'utf8');
      assert.ok(panelSrc.includes('.lf-move .lf-chip, .lf-vital .lf-chip { white-space: nowrap; flex: 0 0 auto; }'));
      assert.ok(panelSrc.includes('.lf-chips .lf-chip, .lf-form-row .lf-chip { max-width: 100%; overflow-wrap: anywhere; word-break: break-word; }'));
      assert.ok(typeof styleText === 'string');

      // 12) 五维心情标签、长期目标 goal、生活想头不被环游心愿挤丢、软节律 summaryText 对齐、差钱自动写 want 与 life.has 内容透出
      const rhySnap = buildRhythmUiSnapshot({ mode: 'self_rhythm', morningBias: 'study_learn', preferredBedHour: 23 }, { localHour: 9, dateKey: '2026-12-02', saveSalt: 'fish' });
      assert.equal(rhySnap.summaryText, rhySnap.summary);
      assert.equal(rhySnap.modeLabel, '自主时段偏好');

      patchSnap.goals = [{ id: 'g-home-new', what: '攒够 5200，搬到新小区', need: 5200, done: false }];
      patchSnap.wants = [{ id: 'w-life-1', what: '买一把机械键盘', scale: 'big', kind: 'thing', since: now.toISOString(), note: '' }];
      patchSnap.journey = { ...(patchSnap.journey || {}), wishes: ['1', '2', '3', '4', '5', '6', '7'].map((n) => `城市${n}`) };
      patchSnap.rhythm = rhySnap;
      patchSnap.moodFacets = { cozy: 50, focus: 45, pride: 50, fatigue: 72, gloom: 25, dominantLabel: '有些疲惫', dominantTone: 'warn' };
      const pRhythmRoot = doc.createElement('div');
      await panels.now.mount({ root: pRhythmRoot, language: 'zh', invoke: async () => patchSnap, timeout: () => 0 });
      assert.match(pRhythmRoot.textContent, /有些疲惫/);
      assert.match(pRhythmRoot.textContent, /长期目标：/);
      assert.match(pRhythmRoot.textContent, /攒够 5200，搬到新小区（3000\/5200）/);
      assert.match(pRhythmRoot.textContent, /生活想头：/);
      assert.match(pRhythmRoot.textContent, /买一把机械键盘（长期）/);
      assert.match(pRhythmRoot.textContent, /环游心愿/);
      assert.match(pRhythmRoot.textContent, /今日体感倾向：/);
      assert.match(pRhythmRoot.textContent, /看书进修/);

      // 关闭软节律时也显式告知「自然随缘」
      const pOffSnap = structuredClone(patchSnap);
      pOffSnap.rhythm = buildRhythmUiSnapshot({ mode: 'off' }, { localHour: 9, dateKey: '2026-12-02', saveSalt: 'fish' });
      const pOffRoot = doc.createElement('div');
      await panels.now.mount({ root: pOffRoot, language: 'zh', invoke: async () => pOffSnap, timeout: () => 0 });
      assert.match(pOffRoot.textContent, /软节律：自然随缘/);

      // 买家具/报班差钱自动写 want 并在 envPromptVars()['life.has'] 透出真实内容
      world.state.money.allowanceCash = 0;
      world.state.money.ownCash = 10;
      world.state.money.cash = 10;
      const buyFail = applyBuyHomeItem(world.state, 'lr_sofa_fabric', now);
      assert.equal(buyFail.ok, false);
      assert.ok(world.state.wants.some((w) => w.what.includes('置办')), '买家具差钱应自动记入 wants');
      const enrollFail = applyEnrollCourse(world.state, 'cooking', 'basic', now);
      assert.equal(enrollFail.ok, false);
      assert.ok(world.state.wants.some((w) => w.what.includes('报名')), '报班差钱应自动记入 wants');

      const vars = world.envPromptVars();
      assert.match(String(vars['life.has']), /想要/);
      assert.match(String(vars['life.has']), /置办/);
      assert.match(String(vars['life.has']), /常态\/留意账本还空着/);

      // 补足资金买下家具后，自动消除对应 w-auto want
      world.state.money.ownCash = 5000;
      world.state.money.cash = 5000;
      const buyOk = applyBuyHomeItem(world.state, 'lr_sofa_fabric', now);
      assert.equal(buyOk.ok, true);
      assert.equal(world.state.wants.some((w) => w.id.startsWith('w-auto-') && w.what.includes(buyOk.item.name)), false);

      // 13) 2.1.3+ 还原厨师做菜系统与 56 项工坊真实原料/成本展示
      const careerSnap13 = await world.panelInvoke('career', 'snapshot', []);
      assert.equal(careerSnap13.career.recipes.length, 45);
      const careerRoot13 = doc.createElement('div');
      await panels.career.mount({ root: careerRoot13, language: 'zh', invoke: async () => careerSnap13, timeout: () => 0 });
      assert.doesNotMatch(careerRoot13.textContent, /垫资\s*¥0（ownCash）/);
      const recipeBtns = findAll(careerRoot13, (n) => Boolean(n.attrs?.['data-recipe-tab']));
      assert.equal(recipeBtns.length, 5);
      const recipeCardsBefore = findAll(careerRoot13, (n) => typeof n.className === 'string' && n.className.includes('lf-studio-card') && n.textContent.includes('油盐费 ¥'));
      assert.equal(recipeCardsBefore.length, 45);
      const allRecipeTxt = recipeCardsBefore.map((n) => n.textContent).join('\n');
      assert.match(allRecipeTxt, /炭烤红薯/);
      assert.match(allRecipeTxt, /西红柿炖牛腩/);
      assert.match(allRecipeTxt, /一清二白牛肉面/);

      // 切换宴席硬菜筛选只显示 feast 级菜谱
      const feastBtn = recipeBtns.find((b) => b.attrs['data-recipe-tab'] === 'feast');
      assert.ok(feastBtn);
      feastBtn.click();
      const feastCards = findAll(careerRoot13, (n) => typeof n.className === 'string' && n.className.includes('lf-studio-card') && n.textContent.includes('油盐费 ¥'));
      assert.ok(feastCards.length > 0 && feastCards.length < 45);
      assert.ok(feastCards.every((c) => c.textContent.includes('宴席硬菜')));
      assert.ok(!feastCards.some((c) => c.textContent.includes('炭烤红薯')));

      // 茶饮等工坊真实展示辅料费、精力/耗时、建议摊价、原料 have/need、门槛与便携/展柜
      const teaCards = findAll(careerRoot13, (n) => typeof n.className === 'string' && n.className.includes('lf-studio-card') && n.textContent.includes('辅料费 ¥'));
      assert.equal(teaCards.length, 8);
      const teaTxt = teaCards.map((n) => n.textContent).join('\n');
      assert.match(teaTxt, /辅料费 ¥3 · 精-5 · 建议价 ¥34/);
      assert.match(teaTxt, /辅料费 ¥16/);
      assert.match(teaTxt, /清凉薄荷 0\/1/);
      assert.match(teaTxt, /洋甘菊与桂花 0\/1/);
      assert.match(teaTxt, /门槛：/);
      assert.match(teaTxt, /🎒 便携/);
      assert.match(teaTxt, /🖼️ 可入展柜/);
      assert.match(teaTxt, /厨艺学识 ≥ 15/);

      // 14) 五项修复全覆盖：居家耗时考证/外地禁接本地活/8色分类标签/素材库单品自由搭配与传图编辑/不满30m取消释放名额与5m内退垫资
      const tExam = new Date('2026-12-02T10:00:00+08:00');
      const sCert = freshState(tExam);
      sCert.home.monthly = 0;
      sCert.knowledge = 50;
      sCert.money.ownCash = 3000;
      sCert.money.cash = 3000;
      assert.notEqual(CERTS.find((c) => c.name === '健康证')?.minutes, CERTS.find((c) => c.name === '执业医师证')?.minutes);
      assert.equal(applyCert(sCert, '健康证', tExam, 0.01, { phase: 'staying' }).ok, false, '外地旅居不能考证');
      assert.equal(applyCert(sCert, '健康证', tExam, 0.01, { phase: 'traveling' }).ok, false, '在途不能考证');

      const examGo = applyCert(sCert, '厨师证', tExam, 0.01, { phase: 'home' });
      assert.equal(examGo.ok, true);
      assert.equal(examGo.started, true);
      assert.equal(examGo.minutes, 120);
      assert.equal(sCert.job.certs.includes('厨师证'), false, '刚进考场尚未到点发证');
      advance(sCert, new Date(tExam.getTime() + 120 * 60_000));
      assert.equal(sCert.job.certs.includes('厨师证'), true, '考完 120 分钟到点发证');

      const examCancel = applyCert(sCert, '健康证', new Date(tExam.getTime() + 130 * 60_000), 0.01, { phase: 'home' });
      assert.equal(examCancel.ok, true);
      const quitRes = applyAct(sCert, 'cancel', new Date(tExam.getTime() + 140 * 60_000));
      assert.equal(quitRes.ok, true);
      assert.equal(sCert.job.certs.includes('健康证'), false, '中途弃考不得拿证');

      // 旅游阶段禁接 place=home 本地活与未知自由零工；"端盘子赚钱" 命中 waiter
      assert.equal(findJob('端盘子赚钱')?.id, 'waiter');
      const sStay = freshState(tExam);
      sStay.vitals.energy = 90;
      sStay.money.ownCash = 1000;
      sStay.money.cash = 1000;
      assert.equal(applyWork(sStay, '看店', tExam, 'staying', undefined, '新加坡').ok, false);
      assert.equal(applyWork(sStay, '随便干点不知名的活', tExam, 'staying', undefined, '新加坡').ok, false);
      const stayOv = buildCareerOverview(sStay, tExam, { phase: 'staying', currentCity: '新加坡' });
      const homeShop = stayOv.jobs.find((j) => j.id === 'shopkeeper');
      assert.equal(homeShop?.qualified, false);
      assert.ok(homeShop?.missing.some((m) => m.includes('常驻家')));

      // 出工 <5 分钟退垫资且释放 lastAt 可改接 310 元厨师；5~30m 也释放 lastAt；>=30m 拿6折仍锁名额
      const sWorkRule = freshState(tExam);
      sWorkRule.home.monthly = 0;
      sWorkRule.vitals.energy = 90;
      sWorkRule.job.certs = ['厨师证'];
      sWorkRule.money.ownCash = 500;
      sWorkRule.money.cash = 500;
      const wMat = applyWork(sWorkRule, '跑腿代办', new Date(tExam.getTime()), 'home');
      // 跑腿代办要 30 天工龄，换不需要工龄但有垫资的送外卖(mat=8)
      assert.equal(wMat.ok, false);
      const wDeliv = applyWork(sWorkRule, '送外卖', tExam, 'home');
      assert.equal(wDeliv.ok, true);
      assert.equal(sWorkRule.money.ownCash, 492);
      const t2m = new Date(tExam.getTime() + 2 * 60_000);
      advance(sWorkRule, t2m);
      const c2m = applyAct(sWorkRule, 'cancel', t2m);
      assert.equal(c2m.ok, true);
      assert.equal(c2m.releasedWorkSlot, true);
      assert.equal(c2m.workRefunded, 8);
      assert.equal(sWorkRule.money.ownCash, 500, '5分钟内误接撤回全额退还垫资');
      const wWaiter = applyWork(sWorkRule, '端盘子赚钱', new Date(t2m.getTime() + 60_000), 'staying', undefined, '新加坡');
      assert.equal(wWaiter.ok, true);
      const t18m = new Date(t2m.getTime() + 19 * 60_000);
      advance(sWorkRule, t18m);
      const c18m = applyAct(sWorkRule, 'cancel', t18m);
      assert.equal(c18m.releasedWorkSlot, true);
      assert.equal(c18m.workEarned, 0);
      const wCook = applyWork(sWorkRule, '厨师', new Date(t18m.getTime() + 60_000), 'staying', undefined, '新加坡');
      assert.equal(wCook.ok, true, '18分钟取消不锁名额，下午照常接 310 元厨师');

      // 鱼市街 8 色标签（CSS + data-cat）
      const pSrc14 = readFileSync(new URL('../web/panel-3.17.1-cdcaefce3fb7.js', import.meta.url), 'utf8');
      for (const catKey of ['errand', 'produce', 'food', 'craft', 'writing', 'photo', 'music_media', 'art_print']) {
        assert.ok(pSrc14.includes(`.lf-cat-pill[data-cat="${catKey}"]`), `缺少分类彩色样式: ${catKey}`);
      }
      const stallSnap = structuredClone(careerSnap13);
      stallSnap.myStalls = [
        { id: 'st-1', category: 'food', item: '炭烤红薯', price: 12, stock: 2 },
        { id: 'st-2', category: 'craft', item: '手工蜡烛', price: 40, stock: 1 },
      ];
      stallSnap.otherStalls = [
        { id: 'st-3', kind: 'errand', item: '农牧代管·全托(8菜1禽)', seller: '邻鱼', price: 18, stock: 1 },
      ];
      const stallRoot14 = doc.createElement('div');
      await panels.career.mount({ root: stallRoot14, language: 'zh', invoke: async () => stallSnap, timeout: () => 0 });
      const catPills = findAll(stallRoot14, (n) => typeof n.className === 'string' && n.className.includes('lf-cat-pill') && Boolean(n.attrs?.['data-cat']));
      assert.ok(catPills.some((n) => n.attrs['data-cat'] === 'food'));
      assert.ok(catPills.some((n) => n.attrs['data-cat'] === 'craft'));
      assert.ok(catPills.some((n) => n.attrs['data-cat'] === 'errand'));

      // 参考素材库：场景 key 修复、上传/清空图片 + 单品多部位自由搭配
      const libDir = mkdtempSync(join(tmpdir(), 'life-lib-mix-'));
      try {
        const lib = new ImageLibrary(libDir);
        assert.ok(lib.list('scenes', false).length >= 3, '默认场景条目应有 3 条');
        const tinyPng = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=';
        lib.upsert({ id: 'top_shirt', category: 'outfits', slot: 'top', name: '白衬衫', appearance: '挺括纯棉白衬衫', imageDataUrls: [tinyPng] });
        lib.upsert({ id: 'bot_skirt', category: 'outfits', slot: 'bottom', name: '深蓝百褶裙', appearance: '及膝深蓝羊毛百褶裙', imageDataUrls: [tinyPng] });
        lib.upsert({ id: 'sho_loafers', category: 'outfits', slot: 'shoes', name: '棕色乐福鞋', appearance: '复古低跟棕皮乐福鞋', imageDataUrls: [tinyPng] });
        lib.upsert({ id: 'sck_white', category: 'outfits', slot: 'socks', name: '白色堆堆袜', appearance: '柔软棉质白色中筒堆堆袜' });
        lib.upsert({ id: 'scf_red', category: 'outfits', slot: 'scarf', name: '酒红羊绒围巾', appearance: '宽松蓬松酒红色羊绒围巾' });
        const promptOut = lib.composeVisualPrompt({
          label: '散步',
          scene: '滨河木栈道',
          outfitHint: '白衬衫配深蓝百褶裙，白色堆堆袜，棕色乐福鞋，酒红羊绒围巾',
        });
        assert.match(promptOut, /挺括纯棉白衬衫/);
        assert.match(promptOut, /及膝深蓝羊毛百褶裙/);
        assert.match(promptOut, /复古低跟棕皮乐福鞋/);
        assert.match(promptOut, /柔软棉质白色中筒堆堆袜/);
        assert.match(promptOut, /宽松蓬松酒红色羊绒围巾/);
        const cleared = lib.upsert({ id: 'top_shirt', category: 'outfits', slot: 'top', name: '白衬衫', appearance: '挺括纯棉白衬衫', clearImages: true });
        assert.equal(cleared.images.length, 0, 'clearImages 应清空原有参考图');

        // 验证 extensions 面板「场景」计数不为 0 且存在参考图上传控件
        const extSnap14 = await world.panelInvoke('extensions', 'snapshot', []);
        const extRoot14 = doc.createElement('div');
        await panels.extensions.mount({ root: extRoot14, language: 'zh', invoke: async () => extSnap14, timeout: () => 0 });
        assert.match(extRoot14.textContent, /场景 \(3\)/);
        assert.match(extRoot14.textContent, /点击选择或拖入/);
        const outfitsCatBtn = findAll(extRoot14, (n) => n.attrs?.['data-lib-cat'] === 'outfits')[0];
        assert.ok(outfitsCatBtn);
        outfitsCatBtn.click();
        assert.ok(findAll(extRoot14, (n) => n.attrs?.['data-outfit-slot'] === 'scarf').length === 1);
      } finally {
        rmSync(libDir, { recursive: true, force: true });
      }

      // 15) 真实 KnowledgeSystemState（unspentPoints / allocated / activeCourses）展示与 Hub 自身名片展示
      const realKnowSnap = structuredClone(bugFixSnap);
      realKnowSnap.knowledge = 22.7;
      realKnowSnap.knowledgeSystem = {
        version: 2,
        allocated: { cooking: 5, agri: 4, craft: 3, music: 5, art: 0, general: 0 },
        unspentPoints: 2,
        poolProgress: 0.35,
        insight: 22.7,
        lastActiveAtMs: {
          cooking: Date.now(),
          agri: Date.now(),
          craft: Date.now(),
          music: Date.now(),
          art: Date.now(),
          general: Date.now(),
        },
        activeCourses: [
          {
            courseId: 'course_music_basic',
            domain: 'music',
            tier: 'basic',
            name: '声乐乐理入门基础班',
            sessionsTotal: 3,
            sessionsLeft: 2,
            enrolledAtMs: Date.now(),
            expiresAtMs: Date.now() + 14 * 86_400_000,
          },
        ],
        completedCourses: [],
        inspirationNotes: [],
      };
      const realKnowRoot = doc.createElement('div');
      await panels.growth.mount({ root: realKnowRoot, language: 'zh', invoke: async () => realKnowSnap, timeout: () => 0 });
      assert.match(realKnowRoot.textContent, /未分配学识点.*2/);
      assert.match(realKnowRoot.textContent, /音乐.*5/);
      assert.match(realKnowRoot.textContent, /厨艺.*5/);
      assert.match(realKnowRoot.textContent, /农牧.*4/);
      assert.match(realKnowRoot.textContent, /手作.*3/);
      assert.match(realKnowRoot.textContent, /灵活次卡班 · 在读 1\/2/);
      assert.match(realKnowRoot.textContent, /声乐乐理入门基础班/);
      assert.match(realKnowRoot.textContent, /余 2\/3 课时/);

      const mailSnap15 = structuredClone(bugFixSnap);
      mailSnap15.hub = {
        enabled: true,
        configured: true,
        url: 'https://hub.example.test',
        petId: 'pet_self_88',
        displayName: '克罗艾的小银鱼',
        authError: '',
        residents: [],
        conversations: [],
        unreadMail: 0,
      };
      const mailRoot15 = doc.createElement('div');
      await panels.mail.mount({ root: mailRoot15, language: 'zh', invoke: async () => mailSnap15, timeout: () => 0 });
      assert.match(mailRoot15.textContent, /我的 Hub 名片：克罗艾的小银鱼/);
      assert.match(mailRoot15.textContent, /ID：pet_self_88/);
      assert.match(mailRoot15.textContent, /复制 ID/);

      // 16) 2.1.5 审查修复回归：外地不填 what 调 life_work 不死循环 / findJob 结尾匹配防误判 / 穿搭部分命中不丢单品
      assert.equal(findJob('端盘子赚钱')?.id, 'waiter');
      assert.equal(findJob('菜市场搬货')?.id, 'porter');
      assert.equal(findJob('去街上发传单打工')?.id, 'flyer');
      assert.equal(findJob('电工师傅来修灯'), null);
      assert.equal(findJob('听厨师讲做菜'), null);
      assert.equal(findJob('看店里新到的书'), null);

      const libPartialDir = mkdtempSync(join(tmpdir(), 'life-lib-partial-'));
      const stayWorkDir = mkdtempSync(join(tmpdir(), 'life-stay-work-'));
      try {
        const libP = new ImageLibrary(libPartialDir);
        libP.upsert({ id: 'top_sw', category: 'outfits', slot: 'top', name: '米白毛衣', appearance: '蓬松米白色麻花毛衣' });
        libP.upsert({ id: 'bot_pl', category: 'outfits', slot: 'bottom', name: '百褶裙', appearance: '深咖色中长百褶裙' });
        const partialPrompt = libP.composeVisualPrompt({
          label: '散步',
          outfitHint: '米白毛衣、百褶裙、乐福鞋、珍珠耳钉',
        });
        assert.match(partialPrompt, /蓬松米白色麻花毛衣/);
        assert.match(partialPrompt, /深咖色中长百褶裙/);
        assert.match(partialPrompt, /乐福鞋/);
        assert.match(partialPrompt, /珍珠耳钉/);

        writeFileSync(join(stayWorkDir, 'journey-public.json'), JSON.stringify({
          schema: 1,
          phase: 'staying',
          cityId: 'singapore',
          cityName: '新加坡',
          homeName: '兰州',
        }));
        const wStay = new LifeWorld({ cfg: { ...LIFE_DEFAULTS(), enabled: true }, dataDir: stayWorkDir, botName: '大肥鱼' });
        await wStay.start({ log: { trace() {}, debug() {}, info() {}, warn() {}, error() {} }, pushEvent: async (e) => ({ ...e, blobs: [] }) });
        wStay.state.job.id = 'book';
        wStay.state.job.what = '看店';
        const workTool = wStay.tools().find((t) => t.name === 'life_work');
        const listRes = await workTool.handler({});
        assert.match(listRes.text, /当前可接/);
        assert.doesNotMatch(listRes.text, /不填 what 调一次 life_work/);
        await wStay.stop();
      } finally {
        rmSync(libPartialDir, { recursive: true, force: true });
        rmSync(stayWorkDir, { recursive: true, force: true });
      }

      // 17) 2.1.6 回归：深色模式 CSS 双通道变量 + 旅行账本标签过滤 + 装备分组卡片
      const pSrc16 = readFileSync(new URL('../web/panel-3.17.1-cdcaefce3fb7.js', import.meta.url), 'utf8');
      assert.ok(pSrc16.includes('@media (prefers-color-scheme: dark)'), '缺少系统深色模式媒体查询');
      assert.ok(pSrc16.includes(':root[style*="color-scheme: dark"]'), '缺少宿主深色模式变量覆盖');
      assert.ok(pSrc16.includes('.lf-hub-self'), '缺少 Hub 自身名片语义类');

      const tripLedgerSnap = structuredClone(bugFixSnap);
      tripLedgerSnap.journey = { ...(tripLedgerSnap.journey || {}), phase: 'staying', cityId: 'xiamen', city: '厦门' };
      tripLedgerSnap.ledgerView = {
        ...(tripLedgerSnap.ledgerView || {}),
        recent: [
          { id: 'e-travel', ts: new Date().toISOString(), kind: 'expense', amount: 88, source: 'journey', tripId: 'xiamen', category: 'travel_basic', purpose: 'travel_basic', note: '鼓浪屿渡轮', account: 'allowance' },
          { id: 'e-local', ts: new Date().toISOString(), kind: 'expense', amount: 15, source: 'life_act', category: 'daily_food', purpose: 'daily_food', note: '在家买菜', account: 'own' },
        ],
      };
      const growthTripRoot = doc.createElement('div');
      await panels.growth.mount({ root: growthTripRoot, language: 'zh', invoke: async () => tripLedgerSnap, timeout: () => 0 });
      const ledgerCap = findAll(growthTripRoot, (n) => n.tagName === 'BUTTON' && n.textContent.includes('家庭账本'))[0];
      assert.ok(ledgerCap);
      ledgerCap.click();
      const tripTabBtn = findAll(growthTripRoot, (n) => n.tagName === 'BUTTON' && n.textContent === '旅行账本')[0];
      assert.ok(tripTabBtn);
      tripTabBtn.click();
      assert.match(growthTripRoot.textContent, /鼓浪屿渡轮/);
      assert.doesNotMatch(growthTripRoot.textContent, /在家买菜/);

      const gearSnap = structuredClone(careerSnap13);
      const gearRoot = doc.createElement('div');
      await panels.career.mount({ root: gearRoot, language: 'zh', invoke: async () => gearSnap, timeout: () => 0 });
      const gearFoldBtn = findAll(gearRoot, (n) => n.tagName === 'BUTTON' && n.textContent.includes('展开全部装备'))[0];
      assert.ok(gearFoldBtn);
      gearFoldBtn.click();
      assert.match(gearRoot.textContent, /生活与通用工具/);
      assert.match(gearRoot.textContent, /轻载具与代步/);
      assert.match(gearRoot.textContent, /音乐器材/);
      assert.match(gearRoot.textContent, /美术画材/);
      assert.ok(findAll(gearRoot, (n) => typeof n.className === 'string' && n.className.includes('lf-gear-card')).length >= 10);

      await world.stop();
    } finally {
      globalThis.document = prevDoc;
      globalThis.window = prevWin;
      rmSync(tmp, { recursive: true, force: true });
    }
  });

  it('一期庄园扩展开关已移出配置页，在「扩展 → 官方生态包」卡片热切换并持久化', async () => {
    const { lifeConfigGroups, LIFE_DEFAULTS } = await import('../src/config.ts');
    const cfgProps = lifeConfigGroups()[0].schema.properties;
    assert.equal('worlds.life.dlcEstateEnabled' in cfgProps, false, '设置页不再暴露 dlcEstateEnabled');

    const tmp = mkdtempSync(join(tmpdir(), 'life-official-dlc-'));
    const prevDoc = globalThis.document;
    const prevWin = globalThis.window;
    const persisted = [];
    try {
      const world = new LifeWorld({
        cfg: { ...LIFE_DEFAULTS(), enabled: true, dlcEstateEnabled: false, weatherMode: 'builtin' },
        dataDir: tmp,
        botName: '大肥鱼',
        persist: (patch) => persisted.push(patch),
      });
      await world.start({
        broadcastState: () => {},
        log: { trace() {}, debug() {}, info() {}, warn() {}, error() {} },
        pushEvent: async () => ({ cursor: 1 }),
        store: {},
        drainPendingEvents: async () => [],
      });

      const initSnap = await world.panelInvoke('extensions', 'snapshot', []);
      assert.equal(initSnap.dlcEstate.enabled, false);
      assert.equal(initSnap.dlcEstate.configured, false);

      const onRes = await world.panelInvoke('extensions', 'toggleDlcEstate', [{ enabled: true }]);
      assert.equal(onRes.ok, true);
      assert.equal(onRes.enabled, true);
      assert.equal(onRes.dlcEstate.enabled, true);
      assert.equal(world.cfg.dlcEstateEnabled, true);
      assert.deepEqual(persisted.at(-1), { dlcEstateEnabled: true });

      const offRes = await world.panelInvoke('extensions', 'toggleDlcEstate', [{ enabled: false }]);
      assert.equal(offRes.ok, true);
      assert.equal(offRes.enabled, false);
      assert.equal(offRes.dlcEstate.enabled, false);
      assert.ok(offRes.dlcEstate.frozenAt, '关闭时应记录冬眠冻结时间戳');
      assert.equal(world.cfg.dlcEstateEnabled, false);
      assert.deepEqual(persisted.at(-1), { dlcEstateEnabled: false });

      const ui = world.webUi();
      const { doc } = makeDom();
      globalThis.document = doc;
      globalThis.window = { document: doc };
      const panelMod = await import(`../web/panel-3.17.1-cdcaefce3fb7.js?dlc=${Date.now()}`);
      const panels = panelMod.default.panels;
      const root = doc.createElement('div');
      await panels.extensions.mount({
        root,
        language: 'zh',
        invoke: (method, args) => ui.invoke('extensions', method, ...(args ?? [])),
        timeout: () => 0,
      });
      const offTab = findAll(root, (n) => n.tagName === 'BUTTON' && n.textContent.includes('官方生态包'))[0];
      assert.ok(offTab);
      offTab.click();
      assert.match(root.textContent, /一期庄园扩展模块（官方生态包）/);
      const toggleBtn = findAll(root, (n) => n.tagName === 'BUTTON' && n.textContent.includes('开启一期庄园模块'))[0];
      assert.ok(toggleBtn, '官方生态包页签应展示开启按钮');
      toggleBtn.click();
      await new Promise((r) => setTimeout(r, 20));
      assert.match(root.textContent, /关闭并冬眠模块/);
      assert.equal(world.cfg.dlcEstateEnabled, true);

      await world.stop();
    } finally {
      globalThis.document = prevDoc;
      globalThis.window = prevWin;
      rmSync(tmp, { recursive: true, force: true });
    }
  });
});
