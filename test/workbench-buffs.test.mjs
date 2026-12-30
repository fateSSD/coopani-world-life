import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, it } from 'node:test';
import {
  advance,
  applyUseWorkOutput,
  applyWorkbenchCraft,
  buildCareerOverview,
  computeEffectivePassives,
  evaluateStallPlan,
  freshState,
  HOME_DECOR_CATALOG,
  MAX_ACTIVE_ITEM_BUFFS,
  MERGED_GLOBAL_CAPS,
  normalize,
  scaleItemMoodDelta,
  WORKBENCH_RECIPES,
} from '../src/state.ts';
import { LIFE_DEFAULTS } from '../src/config.ts';
import { LifeWorld } from '../src/world.ts';

function createFakeDom(docTitle = 'life') {
  class FakeEl {
    constructor(tag) {
      this.tagName = tag.toUpperCase();
      this.children = [];
      this.className = '';
      this.attrs = {};
      this.style = { cssText: '' };
      this._text = '';
      this.hidden = false;
      this.open = false;
      this.value = '';
      this.checked = false;
      this.listeners = {};
    }
    setAttribute(k, v) { this.attrs[k] = String(v); }
    getAttribute(k) { return this.attrs[k] ?? null; }
    append(...nodes) {
      for (const n of nodes) {
        if (n === null || n === undefined) continue;
        this.children.push(typeof n === 'string' || typeof n === 'number' ? { textContent: String(n) } : n);
      }
    }
    addEventListener(ev, fn) { (this.listeners[ev] = this.listeners[ev] || []).push(fn); }
    set innerHTML(v) { this.children = []; this._text = ''; if (v) this._text = String(v); }
    get innerHTML() { return this.textContent; }
    set textContent(v) { this._text = String(v ?? ''); this.children = []; }
    get textContent() {
      return this._text + this.children.map((c) => c.textContent || '').join(' ');
    }
    /* 面板渲染活动进度条时用 `querySelector`（真 DOM 有，这个桩原来只写了 All 版）。 */
    querySelector(sel) {
      return this.querySelectorAll(sel)[0] ?? null;
    }
    querySelectorAll(sel) {
      const m = /^\[([a-zA-Z0-9-]+)(?:="([^"]*)")?\]$/.exec(sel);
      const out = [];
      const walk = (n) => {
        if (!n || typeof n !== 'object') return;
        if (m && n.attrs && Object.hasOwn(n.attrs, m[1]) && (!m[2] || n.attrs[m[1]] === m[2])) out.push(n);
        if (Array.isArray(n.children)) for (const c of n.children) walk(c);
      };
      walk(this);
      return out;
    }
    closest() { return null; }
  }
  const head = new FakeEl('head');
  const root = new FakeEl('div');
  const doc = {
    title: docTitle,
    head,
    body: new FakeEl('body'),
    getElementById: () => null,
    createElement: (tag) => new FakeEl(tag),
    createTextNode: (t) => ({ textContent: String(t) }),
  };
  return {
    root,
    doc,
    window: { document: doc },
  };
}

describe('七大职业工坊 56 项产出、统一 Buff/心情引擎、出工复用与 UI 提示', () => {
  it('7 座工坊严格各 8 项 = 56 项，零重复 ID、全部挂 effect 且零无脑回精力', () => {
    assert.equal(WORKBENCH_RECIPES.length, 56);
    const byStation = new Map();
    for (const r of WORKBENCH_RECIPES) {
      byStation.set(r.station, (byStation.get(r.station) ?? 0) + 1);
      assert.ok(r.effect, `${r.id} 必须定义 effect`);
      assert.equal(r.selfUse?.energyGain, undefined, `${r.id} 严禁直接通过 selfUse.energyGain 回精力`);
      if (r.effect.energyBoost !== undefined) {
        assert.equal(r.station, 'tea', `${r.id} 仅茶饮台允许 energyBoost`);
        assert.equal(r.effect.portable, true, `${r.id} 仅便携茶饮允许 energyBoost`);
        assert.ok(r.effect.energyBoost <= 15, `${r.id} energyBoost 不超过 15`);
      }
      assert.equal(r.effect.foodGain === undefined || r.effect.foodGain <= 20, true);
    }
    assert.deepEqual(
      Object.fromEntries([...byStation.entries()].sort()),
      {
        agro: 8,
        art_atelier: 8,
        book: 8,
        music_studio: 8,
        photo: 8,
        tea: 8,
        weave: 8,
      },
    );
    assert.equal(new Set(WORKBENCH_RECIPES.map((r) => r.id)).size, 56);
  });

  it('同互斥键覆盖不叠加、最多生效 4 槽工坊 Buff、离线过期自动清理与合并家具硬上限钳制', () => {
    const t0 = new Date('2026-12-01T10:00:00+08:00');
    const s = freshState(t0);
    s.home.tier = 'villa';
    s.home.monthly = 0;
    s.money.ownCash = 10000;
    s.money.cash = 10000;
    s.vitals.energy = 100;
    s.gear.push('coffee_kit', 'oven', 'vocal_rig', 'piano_stage', 'sewing', 'easel_oil');
    s.skills.cooking = 80;
    s.skills.arts = 80;
    s.skills.craft = 80;
    s.job.certs.push('厨师证', '音乐执业证', '美术执业证');

    // 单次正面心情绝对封顶 <= 10（哪怕原本 7+3 再加传世 pride+2 + 音响共鸣 +2）
    const cappedMood = scaleItemMoodDelta({ cozy: 5, pride: 5 }, 'exquisite', 2);
    const posSum = (cappedMood.cozy ?? 0) + (cappedMood.focus ?? 0) + (cappedMood.pride ?? 0);
    assert.ok(posSum <= MERGED_GLOBAL_CAPS.moodPositivePerUse, `实际正面心情总增=${posSum}`);

    // 把全屋典藏家具都买上并摆放以逼近家具原始上限
    s.homeDecor = s.homeDecor ?? { ownedIds: [], placed: {}, honorCabinet: [], photoWallIds: [] };
    for (const item of HOME_DECOR_CATALOG.filter((x) => x.tier === 'collector')) {
      s.homeDecor.ownedIds.push(item.id);
      s.homeDecor.placed[`${item.room}.${item.slot}`] = item.id;
    }

    // 放入 6 件作品到作品仓：同槽 2 件(media_read) + 不同互斥键 4 件(drink/aroma/snack/wear_carry)
    s.workOutputs.push(
      { id: 'w-music-tape', jobId: 'wb_music_lullaby_tape', jobName: '声乐录编台', domain: 'arts', name: '芦花晚风民谣小样磁带', quality: 'common', qualityLabel: '普通', value: 48, count: 2, createdAt: t0.toISOString() },
      { id: 'w-music-symph', jobId: 'wb_music_city_symphony', jobName: '声乐录编台', domain: 'arts', name: '风物采风跨界黑胶典藏唱片', quality: 'exquisite', qualityLabel: '臻品', value: 410, count: 2, createdAt: t0.toISOString() },
      { id: 'w-tea-box', jobId: 'wb_tea_grand_tasting_box', jobName: '茶饮焙香台', domain: 'cooking', name: '节气手冲单品拼配礼盒', quality: 'fine', qualityLabel: '精品', value: 297, count: 1, createdAt: t0.toISOString() },
      { id: 'w-candle', jobId: 'wb_beeswax_candle', jobName: '茶饮焙香台', domain: 'cooking', name: '苦水玫瑰蜂蜡香薰蜡烛', quality: 'good', qualityLabel: '良品', value: 56, count: 1, createdAt: t0.toISOString() },
      { id: 'w-cookie', jobId: 'wb_tea_osmanthus_cookie_tin', jobName: '茶饮焙香台', domain: 'cooking', name: '炭焙桂花黄油曲奇铁盒', quality: 'good', qualityLabel: '良品', value: 108, count: 1, createdAt: t0.toISOString() },
      { id: 'w-fan', jobId: 'wb_art_silk_fan', jobName: '丹青画案', domain: 'arts', name: '手绘真丝团扇 / 折扇', quality: 'fine', qualityLabel: '精品', value: 133, count: 1, createdAt: t0.toISOString() },
    );

    // 1. 先听民谣磁带 -> 1 槽(media_read, 24h)
    const u1 = applyUseWorkOutput(s, 'w-music-tape', 'enjoy', t0);
    assert.equal(u1.ok, true);
    assert.equal(s.activeItemBuffs.length, 1);
    assert.equal(s.activeItemBuffs[0].buffId, 'wb_music_lullaby_tape');

    // 2. 再听同槽 media_read 黑胶唱片(传世 exquisite, 原72h -> 2倍 = 144h) -> 覆盖不叠加仍 1 槽
    const t1 = new Date(t0.getTime() + 60_000);
    const u2 = applyUseWorkOutput(s, 'w-music-symph', 'enjoy', t1);
    assert.equal(u2.ok, true);
    assert.equal(s.activeItemBuffs.length, 1);
    assert.equal(s.activeItemBuffs[0].buffId, 'wb_music_city_symphony');
    assert.equal(Math.round((s.activeItemBuffs[0].expiresAtMs - t1.getTime()) / 3_600_000), 144);

    // 3. 依次使用 drink（短读条完工）+ aroma + snack（短读条完工） -> 与 media_read 共 4 槽满（异类不互顶）
    const finishDrink = (at) => {
      assert.ok(s.activity && s.activity.id === 'snack_drink');
      advance(s, new Date(s.activity.until));
      return new Date(s.updatedAt);
    };
    const t2 = new Date(t1.getTime() + 60_000);
    assert.equal(applyUseWorkOutput(s, 'w-tea-box', 'consume', t2).ok, true);
    const t2a = finishDrink(t2);
    const t2b = new Date(t2a.getTime() + 60_000);
    assert.equal(applyUseWorkOutput(s, 'w-candle', 'consume', t2b).ok, true);
    const t2c = new Date(t2b.getTime() + 60_000);
    assert.equal(applyUseWorkOutput(s, 'w-cookie', 'consume', t2c).ok, true);
    const t2d = finishDrink(t2c);
    assert.equal(s.activeItemBuffs.length, MAX_ACTIVE_ITEM_BUFFS);

    // 校验合并后全局硬上限：哪怕满家具 + 高品制品，仍然严卡 0.30 / 0.30 / 0.25 / 0.22
    const mergedPass = computeEffectivePassives(s.homeDecor, s.activeItemBuffs, t2d.getTime());
    assert.ok(mergedPass.decayRelief <= 0.30);
    assert.ok(mergedPass.nightDecayRelief <= 0.30);
    assert.ok(mergedPass.loadRelief <= 0.30);
    assert.ok(mergedPass.knowledgeEfficiency <= 0.25);
    assert.ok(mergedPass.craftQualityBonus <= 0.22);

    // 4. 再穿戴第 5 个不同类制品 wear_carry（真丝团扇）-> 淘汰最早的 media_read（w-music-symph），仍保持 <= 4 槽
    const t3 = new Date(t2d.getTime() + 60_000);
    const u4 = applyUseWorkOutput(s, 'w-fan', 'equip_buff', t3);
    assert.equal(u4.ok, true);
    assert.equal(s.activeItemBuffs.length, MAX_ACTIVE_ITEM_BUFFS);
    assert.ok(!s.activeItemBuffs.some((b) => b.buffId === 'wb_music_city_symphony'));

    // 5. 把剩下的传世黑胶唱片(count=1)放进客厅荣誉展示柜，验证锁柜不可再摆摊
    const uCab = applyUseWorkOutput(s, 'w-music-symph', 'cabinet', t3);
    assert.equal(uCab.ok, true);
    assert.equal(s.homeDecor.honorCabinet.length, 1);
    const stallBlocked = evaluateStallPlan(s, { item: '风物采风跨界黑胶典藏唱片', price: 228, stock: 1, freshVeg: false, category: 'music_media' });
    assert.equal(stallBlocked.ok, false);
    assert.ok((stallBlocked.reason || '').includes('展示柜'));

    // 6. 存档容错 + 离线推演 80 小时后，过期的 Buff 自动清除
    const reloaded = normalize(JSON.parse(JSON.stringify(s)), t3);
    assert.equal(reloaded.activeItemBuffs.length, 4);
    const tLater = new Date(t3.getTime() + 80 * 3_600_000);
    advance(reloaded, tLater, { phase: 'home' });
    assert.equal(reloaded.activeItemBuffs.length, 0);
  });

  it('在途严禁动用实体工坊，但可用 life_item_use 享用便携成品，兼顾出工副产复用与新赛道摆摊', async () => {
    const tmp = mkdtempSync(join(tmpdir(), 'life-wb-e2e-'));
    try {
      let now = new Date('2026-12-01T14:00:00+08:00');
      const world = new LifeWorld({
        cfg: { ...LIFE_DEFAULTS(), enabled: true, townUrl: '', weatherMode: 'builtin' },
        dataDir: tmp,
        botName: 'Chloe',
        now: () => now,
      });
      await world.start({
        broadcastState: () => {},
        pushEvent: async () => ({ cursor: 1 }),
        log: { info: () => {}, warn: () => {}, error: () => {} },
      });

      const tools = new Map(world.tools().map((t) => [t.name, t]));
      const cookTool = tools.get('life_cook');
      const useTool = tools.get('life_item_use');
      const learnTool = { handler: (a = {}) => tools.get('life_growth').handler({ kind: 'learn', ...a }) };
      assert.ok(useTool, '应注册 life_item_use 工具');

      // 买声乐麦克风、吉他音箱并上两堂艺术课（每节 60 分钟限时下课，累计 arts = 24 >= 15），分别做便携磁带与非便携独奏谱进作品仓
      await learnTool.handler({ what: 'vocal_rig' });
      await learnTool.handler({ what: 'guitar_amp' });
      await learnTool.handler({ what: 'course-arts' });
      now = new Date(now.getTime() + 65 * 60_000);
      await learnTool.handler({ what: 'course-arts' });
      now = new Date(now.getTime() + 65 * 60_000);
      const stCheck = world.panelInvoke('career', 'snapshot');
      const craftRes = await cookTool.handler({ action: 'workbench', recipe: 'wb_music_lullaby_tape', mode: 'store' });
      assert.ok(craftRes.text.includes('声乐录编台'));
      now = new Date(world.state.activity.until);
      const scoreRes = await cookTool.handler({ action: 'workbench', recipe: 'wb_music_score_booklet', mode: 'store' });
      assert.ok(scoreRes.text.includes('手抄装帧器乐独奏谱集'));
      now = new Date(world.state.activity.until);
      await world.settleBeforeTool(now);

      // 验证鱼市街音乐/美术新赛道估价识别
      const sNow = (await stCheck).career;
      assert.equal(sNow.workbench.length, 56);

      // 写入在途状态（甚至包括房车）：在途严禁操作居家实体工作台，但可自用便携成品、拒用非便携成品
      writeFileSync(join(tmp, 'journey-public.json'), JSON.stringify({
        phase: 'traveling',
        city: { id: 'lanzhou', name: '兰州' },
        leg: { toName: '西安', modeId: 'campervan', seatId: 'camper', seat: '房车自驾' },
        updatedAt: now.toISOString(),
      }), 'utf8');

      const tripWbBlock = await cookTool.handler({ action: 'workbench', recipe: 'wb_music_lullaby_tape' });
      assert.ok(tripWbBlock.text.includes('严禁在旅途中动用家里七大实体工作台'));

      const nonPortableTry = await useTool.handler({ mode: 'enjoy', item_id: '手抄装帧器乐独奏谱集' });
      assert.ok(nonPortableTry.text.includes('未带便携标记'));

      const tape = world.state.workOutputs.find(w => w.jobId === 'wb_music_lullaby_tape');
      assert.ok(tape);
      const expected = { common: 6, good: 6, fine: 6.6, exquisite: 7.2 }[tape.quality];
      assert.ok(expected);
      const portableOk = await useTool.handler({ mode: 'enjoy', item_id: '黄河晚风民谣小样磁带' });
      const active = world.state.activeItemBuffs.find((b) => b.buffId === 'wb_music_lullaby_tape');
      assert.equal(active.modifiers.nightDecayRelief, Number((expected / 100).toFixed(3)));
      assert.ok(portableOk.text.includes(`夜间衰减 -${expected}%`));

      // 无头 DOM 验证面板 now / career（含 8 页签与 music_studio/art_atelier）/ library 新功能提示
      const modUrl = new URL(`../web/panel-3.17.1-cdcaefce3fb7.js?t=${Date.now()}`, import.meta.url).href;
      const g = globalThis;
      const prevWin = g.window;
      const prevDoc = g.document;
      const { root, doc, window } = createFakeDom();
      g.window = window;
      g.document = doc;
      try {
        const panelMod = await import(modUrl);
        const panels = panelMod.default.panels;

        const nowSnap = await world.panelInvoke('now', 'snapshot');
        await panels.now.mount({ root, language: 'zh', invoke: async () => nowSnap, timeout: () => 0 });
        assert.ok(root.textContent.includes('新功能速览与上手提示'));
        assert.ok(root.textContent.includes('黄河晚风民谣小样磁带'));

        root.innerHTML = '';
        const careerSnap = await world.panelInvoke('career', 'snapshot');
        await panels.career.mount({ root, language: 'zh', invoke: async () => careerSnap, timeout: () => 0 });
        assert.ok(root.textContent.includes('七大职业工坊与特色工作台（56 项产出'));
        const tabBtns = root.querySelectorAll('[data-studio-tab]');
        assert.equal(tabBtns.length, 8);
        assert.ok(tabBtns.some((b) => b.getAttribute('data-studio-tab') === 'music_studio'));
        assert.ok(tabBtns.some((b) => b.getAttribute('data-studio-tab') === 'art_atelier'));

        root.innerHTML = '';
        const extSnap = await world.panelInvoke('extensions', 'snapshot');
        await panels.extensions.mount({ root, language: 'zh', invoke: async () => extSnap, timeout: () => 0 });
        assert.ok(root.textContent.includes('生活生图与模块化提示词上手 3 步'));
      } finally {
        g.window = prevWin;
        g.document = prevDoc;
      }

      // 商业/艺术出工副产统一效果验证
      const careerCheck = buildCareerOverview(freshState(now), now);
      assert.equal(careerCheck.workbench.length, 56);
      assert.ok(careerCheck.workbench.every((w) => typeof w.effectSummary === 'string' && w.effectSummary.length > 0));

      // 摆摊新赛道 music_media & art_print 定价核算
      const sStall = freshState(now);
      sStall.gear.push('vocal_rig', 'easel_oil');
      sStall.skills.arts = 25;
      sStall.money.ownCash = 1000;
      sStall.money.cash = 1000;
      const pMusic = evaluateStallPlan(sStall, { item: '芦塘民谣弹唱手账谱', price: 78, stock: 1, freshVeg: false, category: 'music_media' });
      const pArt = evaluateStallPlan(sStall, { item: '手绘真丝团扇', price: 92, stock: 1, freshVeg: false, category: 'art_print' });
      assert.equal(pMusic.ok, true);
      assert.equal(pMusic.category, 'music_media');
      assert.equal(pArt.ok, true);
      assert.equal(pArt.category, 'art_print');

      // 成年母鸡（>=5 天已育成）仍按 24h 持续产蛋，且刚收完会给出 nextCycleHours 倒计时
      const { applyBuyAnimal, applyCollectRanch, ranchPenView } = await import('../src/ranch.ts');
      const sHen = freshState(now);
      sHen.home.tier = 'old';
      sHen.money.ownCash = 200;
      sHen.money.cash = 200;
      const buyHen = applyBuyAnimal(sHen, 'hen', now);
      assert.equal(buyHen.ok, true);
      const tDay6 = new Date(now.getTime() + 6 * 86_400_000);
      const viewDay6 = ranchPenView(sHen.ranch.pens[0], tDay6);
      assert.equal(viewDay6.mature, true);
      assert.ok(viewDay6.collectableQty > 0, '育成后的母鸡仍应持续产蛋');
      const col = applyCollectRanch(sHen, sHen.ranch.pens[0].id, tDay6);
      assert.equal(col.ok, true);
      const viewAfterCol = ranchPenView(sHen.ranch.pens[0], new Date(tDay6.getTime() + 6 * 3_600_000));
      assert.equal(viewAfterCol.collectableQty, 0);
      assert.equal(viewAfterCol.nextCycleHours, 18);

      await world.stop();
    } finally {
      rmSync(tmp, { recursive: true, force: true });
    }
  });
});
