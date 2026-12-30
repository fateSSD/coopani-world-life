/**
 * 轨道一单测：早熟溢价修复、T1 艺术零工回调、艺术三系共享日租过渡与自有 +8% 提效、
 * 保养兼容、艺文奖学金五折、入门工坊定价校准、职业档案 10 手艺矩阵快照与前端交互。
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  JOBS,
  CERTS,
  SHARED_STUDIO_GEAR_RENTAL,
  OWNED_ARTS_GEAR_BONUS_RATE,
  certEffectiveQuote,
  evaluateJobEligibility,
  sharedStudioRentalOf,
} from '../src/jobs.ts';
import {
  freshState,
  advance,
  applyWork,
  applyCert,
  jobGate,
  normalize,
  readLedger,
  buildCareerOverview,
  WORKBENCH_RECIPES,
} from '../src/state.ts';
import { LIFE_DEFAULTS } from '../src/config.ts';
import { LifeWorld } from '../src/world.ts';

const T0 = new Date('2026-12-27T09:00:00+08:00');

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

test('1.1 早熟溢价修复：rehab_therapist 需满 10 天工龄，T1 艺术零工回调至 ¥100–¥108', () => {
  const rehab = JOBS.find((j) => j.id === 'rehab_therapist');
  assert.ok(rehab, '应存在 rehab_therapist');
  assert.equal(rehab.days, 10, 'rehab_therapist 必须有 days: 10 工龄门槛');

  const s = freshState(T0);
  s.job.certs = ['护工证'];
  s.job.days = 9;
  assert.match(jobGate(s, rehab, 'home', '兰州') || '', /10 天/);
  s.job.days = 10;
  assert.equal(jobGate(s, rehab, 'home', '兰州'), null);

  const t1Arts = [
    'arts_singer_1', 'arts_piano_1', 'arts_guitar_1', 'arts_percussion_1',
    'arts_comic_1', 'arts_oil_1', 'arts_ink_1', 'arts_digital_1',
  ];
  for (const id of t1Arts) {
    const j = JOBS.find((x) => x.id === id);
    assert.ok(j, `缺少 T1 艺术零工 ${id}`);
    assert.ok(j.pay >= 100 && j.pay <= 108, `${id} 基准日薪应在 100–108，实际 ${j.pay}`);
  }
});

test('1.2 艺术三系共享日租零押金抵扣、自有买断 +8% 与保养兼容全链路', async () => {
  const gearKeys = [
    'vocal_rig', 'piano_stage', 'guitar_amp', 'percussion_strings',
    'drawing_tablet', 'easel_oil', 'calligraphy_desk', 'camera',
  ];
  assert.equal(Object.keys(SHARED_STUDIO_GEAR_RENTAL).length, 8);
  for (const k of gearKeys) {
    const r2 = sharedStudioRentalOf(k, 'skilled');
    const r3 = sharedStudioRentalOf(k, 'certified');
    const r4 = sharedStudioRentalOf(k, 'professional');
    assert.ok(r2 && r2.fee >= 20 && r2.fee <= 28, `${k} skilled 日租应在 20–28`);
    assert.ok(r3 && r3.fee >= 38 && r3.fee <= 50, `${k} certified 日租应在 38–50`);
    assert.ok(r4 && r4.fee >= 60 && r4.fee <= 78, `${k} professional 日租应在 60–78`);
    assert.equal(sharedStudioRentalOf(k, 'odd'), null);
  }
  assert.equal(OWNED_ARTS_GEAR_BONUS_RATE, 0.08);

  // 未买断走共享日租：零押金接活、完工抵扣且净得为正、不计自有保养次数、不被待保养锁拦截
  const dir = mkdtempSync(join(tmpdir(), 'life-t1-rental-'));
  try {
    let clock = T0;
    const host = {
      log: { trace() {}, debug() {}, info() {}, warn() {}, error() {} },
      store: {},
      drainPendingEvents: async () => [],
      pushEvent: async (e) => e,
      pushDeferred: () => {},
    };
    const world = new LifeWorld({ cfg: { ...LIFE_DEFAULTS(), enabled: true, weatherMode: 'builtin' }, dataDir: dir, botName: '大肥鱼', now: () => clock, rnd: () => 0.5 });
    await world.start(host);
    // 仅给够材料费 ¥14（远不够买 ¥780 器材，也不多给日租押金），同时模拟老档 equipPendingMaintain 含 vocal_rig 也不拦共享日租
    world.state.money.ownCash = 14;
    world.state.money.cash = 14;
    world.state.gear = [];
    world.state.equipUsage = {};
    world.state.equipPendingMaintain = ['vocal_rig'];
    world.state.vitals.energy = 90;

    const workTool = world.tools().find((t) => t.name === 'life_work');
    const startRes = await workTool.handler({ what: '音乐酒馆驻唱歌手' });
    assert.match(startRes.text, /共享录音棚.*共享场地器材日租 -¥20/);
    assert.match(startRes.text, /自有买断后免租并享 \+8% 收益/);
    assert.equal(world.state.money.ownCash, 0, '开工只扣 ¥14 材料费，共享日租零押金');
    assert.equal(world.state.activity?.workSharedRental?.fee, 20);

    // 读档归一化保留 workSharedRental
    const normAct = normalize(JSON.parse(JSON.stringify(world.state)), clock).activity;
    assert.equal(normAct?.workSharedRental?.venueName, '共享录音棚');
    assert.equal(normAct?.workSharedRental?.fee, 20);

    // 推进至完工结算（固定 Math.random 为中位稳态分档，避免随机做砸波动）
    clock = new Date(Date.parse(world.state.activity.until) + 60_000);
    const origRand = Math.random;
    Math.random = () => 0.55;
    try {
      await world.tools().find((t) => t.name === 'life_status').handler({});
    } finally {
      Math.random = origRand;
    }
    assert.ok(world.state.money.ownCash > 0, '完工抵扣日租后净得必须严格为正');
    assert.equal(world.state.equipUsage?.vocal_rig ?? 0, 0, '共享日租绝不累加自有器材使用次数');
    const ledger = readLedger(dir, 20);
    const workInc = ledger.find((x) => x.source === 'life_work' && x.kind === 'income');
    assert.ok(workInc, '完工应写入账本');
    assert.match(workInc.note, /共享场地器材日租 -¥20（自有买断后免租并享 \+8% 收益）/);

    // 已买断：免租 +8% 提效、累加保养次数、且欠费待保养时正常拦截
    const sOwn = freshState(T0);
    sOwn.gear = ['vocal_rig'];
    sOwn.money.ownCash = 100;
    sOwn.money.cash = 100;
    sOwn.vitals.energy = 90;
    const wOwn = applyWork(sOwn, 'arts_singer_2', T0, 'home');
    assert.equal(wOwn.ok, true);
    assert.equal(wOwn.sharedRental, undefined);
    assert.equal(wOwn.ownedGearBonus, Math.round(160 * 0.08));
    assert.equal(wOwn.expectedPay, 160 + Math.round(160 * 0.08));
    advance(sOwn, new Date(Date.parse(sOwn.activity.until) + 60_000), { gradeRoll: 0.5 });
    assert.equal(sOwn.equipUsage?.vocal_rig, 1, '自有器材完工应正常累加保养计数');

    sOwn.equipPendingMaintain = ['vocal_rig'];
    const blocked = jobGate(sOwn, JOBS.find((j) => j.id === 'arts_singer_2'), 'home', '兰州');
    assert.match(blocked || '', /定期维护节点|保养/);

    // evaluateJobEligibility 同步放行共享日租
    const sRent = freshState(T0);
    sRent.gear = [];
    const ev = evaluateJobEligibility(sRent, { phase: 'home', city: '兰州' }, JOBS.find((j) => j.id === 'arts_singer_2'));
    assert.equal(ev.eligible, true);
    assert.equal(ev.usingSharedRental, true);
    assert.equal(ev.netPay, 160 - 14 - 20);

    await world.stop();
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('1.3 艺文考证五折奖学金（仅扣 ownCash）与艺术工坊入门配方定价校准', async () => {
  const musicCert = CERTS.find((c) => c.name === '音乐执业证');
  const artCert = CERTS.find((c) => c.name === '美术执业证');
  const photoCert = CERTS.find((c) => c.name === '摄影证');
  const driverCert = CERTS.find((c) => c.name === '驾照');

  // 边界值：超出 14 点原价，超出 15 点五折
  assert.equal(certEffectiveQuote(musicCert, musicCert.need + 14).scholarship, false);
  assert.equal(certEffectiveQuote(musicCert, musicCert.need + 14).price, 380);
  assert.equal(certEffectiveQuote(musicCert, musicCert.need + 15).scholarship, true);
  assert.equal(certEffectiveQuote(musicCert, musicCert.need + 15).price, 190);
  assert.equal(certEffectiveQuote(artCert, artCert.need + 15).price, 190);
  assert.equal(certEffectiveQuote(photoCert, photoCert.need + 15).price, 190);
  assert.equal(certEffectiveQuote(driverCert, driverCert.need + 30).scholarship, false);

  const s = freshState(T0);
  s.money.ownCash = 200;
  s.money.allowanceCash = 500;
  s.money.cash = 700;
  s.vitals.energy = 80;
  s.knowledgeSystem = { ...(s.knowledgeSystem ?? {}), allocated: { ...(s.knowledgeSystem?.allocated ?? {}), music: 60 } };
  const res = applyCert(s, '音乐执业证', T0, 0.1, { phase: 'home' });
  assert.equal(res.ok, true);
  assert.equal(res.scholarship, true);
  assert.equal(res.originalPrice, 380);
  assert.equal(res.paid, 190);
  assert.equal(s.money.ownCash, 10, '奖学金报名费只能从 ownCash 扣除');
  assert.equal(s.money.allowanceCash, 500, '零花钱不可被触碰');

  // P1-1 三端浮点边界一致断言：need + 14.9（59.9）原价 ¥380；need + 15.0（60.0）五折 ¥190
  const dirSch = mkdtempSync(join(tmpdir(), 'life-t1-sch-'));
  try {
    const worldSch = new LifeWorld({ cfg: { ...LIFE_DEFAULTS(), enabled: true, weatherMode: 'builtin' }, dataDir: dirSch, botName: '大肥鱼', now: () => T0 });
    await worldSch.start({
      log: { trace() {}, debug() {}, info() {}, warn() {}, error() {} },
      store: {},
      drainPendingEvents: async () => [],
      pushEvent: async (e) => e,
      pushDeferred: () => {},
    });
    worldSch.state.money.ownCash = 500;
    worldSch.state.money.cash = 500;
    worldSch.state.vitals.energy = 80;
    worldSch.state.knowledgeSystem = { ...(worldSch.state.knowledgeSystem ?? {}), allocated: { ...(worldSch.state.knowledgeSystem?.allocated ?? {}), music: 59.9 } };

    const ov599 = buildCareerOverview(worldSch.state, T0, { currentCity: '兰州', phase: 'home' });
    const certOv599 = ov599.certs.find((c) => c.name === '音乐执业证');
    assert.equal(certOv599.price, 380, '面板在 need+14.9 时必须原价 ¥380');
    assert.notEqual(certOv599.scholarship, true);
    const jobOv599 = ov599.jobs.find((j) => j.id === 'arts_singer_3');
    assert.ok(jobOv599.missing.some((m) => m.includes('缺音乐执业证(¥380)')), '岗位门槛缺口在 need+14.9 时须标 ¥380');

    const growthTool = worldSch.tools().find((t) => t.name === 'life_growth');
    const list599 = await growthTool.handler({ kind: 'cert', action: 'list' });
    const musicLine599 = list599.text.split('\n').find((l) => l.includes('音乐执业证')) || '';
    assert.doesNotMatch(musicLine599, /艺文奖学金五折/, 'cert list 在 need+14.9 时不得触发五折');

    const exam599 = applyCert(worldSch.state, '音乐执业证', T0, 0.1, { phase: 'home' });
    assert.equal(exam599.ok, true);
    assert.equal(exam599.paid, 380);
    assert.notEqual(exam599.scholarship, true);

    // 升至 60.0（need + 15.0）三端一致五折 ¥190
    worldSch.state.knowledgeSystem.allocated.music = 60.0;
    const ov600 = buildCareerOverview(worldSch.state, T0, { currentCity: '兰州', phase: 'home' });
    assert.equal(ov600.certs.find((c) => c.name === '音乐执业证').price, 190);
    assert.equal(ov600.certs.find((c) => c.name === '音乐执业证').scholarship, true);
    const list600 = await growthTool.handler({ kind: 'cert', action: 'list' });
    const musicLine600 = list600.text.split('\n').find((l) => l.includes('音乐执业证')) || '';
    assert.match(musicLine600, /学识充沛触发艺文奖学金五折，实缴 ¥190/);

    await worldSch.stop();
  } finally {
    rmSync(dirSch, { recursive: true, force: true });
  }

  // 4 款艺术工坊入门配方校准至 ¥52–¥62
  const expectedPrices = {
    wb_art_postcard_set: 52,
    wb_art_emote_sticker: 56,
    wb_music_lullaby_tape: 58,
    wb_music_rain_piano_box: 62,
  };
  for (const [id, price] of Object.entries(expectedPrices)) {
    const r = WORKBENCH_RECIPES.find((x) => x.id === id);
    assert.ok(r, `缺少工坊配方 ${id}`);
    assert.equal(r.suggestedPrice, price, `${id} 参考价应为 ¥${price}`);
  }
});

test('1.4 职业档案 10 手艺矩阵快照拆分与前端筛选/展开/零结果恢复/只读红线', async () => {
  const s = freshState(T0);
  s.job.days = 7; // 距离 rehab_therapist (10 天) 仅差 3 天 → 差一点
  s.job.certs = ['护工证'];
  s.knowledgeSystem = { ...(s.knowledgeSystem ?? {}), allocated: { ...(s.knowledgeSystem?.allocated ?? {}), music: 60 } };
  const ov = buildCareerOverview(s, T0, { currentCity: '兰州', phase: 'home', townBuffs: { cooking_pay_mult: 1.1 } });

  assert.equal(ov.craftMatrix?.length, 10, '手艺矩阵必须恰好 10 类');
  assert.deepEqual(
    ov.craftMatrix.map((x) => x.label),
    ['烹饪', '影像', '文字', '手作', '音乐', '美术', '体力', '交际', '办事', '驾驶'],
  );
  assert.equal(ov.craftMatrix.reduce((a, b) => a + b.jobCount, 0), JOBS.length, '10 类岗位数之和必须等于总岗位数');
  const rehabItem = ov.jobs.find((j) => j.id === 'rehab_therapist');
  assert.equal(rehabItem.qualified, false);
  assert.equal(rehabItem.nearUnlock, true, '仅差 3 天工龄应命中「差一点」');
  const singer2 = ov.jobs.find((j) => j.id === 'arts_singer_2');
  assert.equal(singer2.craftKey, 'music');
  assert.equal(singer2.craftLabel, '音乐·声乐');
  assert.equal(singer2.usingSharedRental, true);
  assert.equal(singer2.qualified, true);
  const comic2 = ov.jobs.find((j) => j.id === 'arts_comic_2');
  assert.equal(comic2.craftKey, 'art');
  assert.equal(comic2.craftLabel, '美术·丹青');
  const musicCertOv = ov.certs.find((c) => c.name === '音乐执业证');
  assert.equal(musicCertOv.scholarship, true);
  assert.equal(musicCertOv.price, 190);

  // 前端渲染交互验证
  const dir = mkdtempSync(join(tmpdir(), 'life-t1-ui-'));
  const prevDoc = globalThis.document;
  const prevWin = globalThis.window;
  const { doc } = makeDom();
  globalThis.document = doc;
  globalThis.window = { document: doc };
  try {
    const world = new LifeWorld({ cfg: { ...LIFE_DEFAULTS(), enabled: true, weatherMode: 'builtin' }, dataDir: dir, botName: '大肥鱼', now: () => T0 });
    await world.start({
      log: { trace() {}, debug() {}, info() {}, warn() {}, error() {} },
      store: {},
      drainPendingEvents: async () => [],
      pushEvent: async (e) => e,
      pushDeferred: () => {},
    });
    world.state.job.days = 7;
    world.state.job.certs = ['护工证'];
    const panelMod = await import(`../web/panel-3.17.1-cdcaefce3fb7.js?t1=${Date.now()}`);
    const root = doc.createElement('div');
    doc.body.append(root);
    await panelMod.default.panels.career.mount({
      root,
      language: 'zh',
      invoke: (method, args) => world.webUi().invoke('career', method, ...(args ?? [])),
      timeout: () => 0,
    });

    const tiles = findAll(root, (n) => n.attrs?.['data-craft-tile']);
    assert.equal(tiles.length, 10, '面板应渲染 10 个真实手艺瓦片');

    // 点击「音乐」手艺瓦片筛选
    const musicTile = findOne(root, (n) => n.attrs?.['data-craft-tile'] === 'music');
    musicTile.click();
    const musicCards = findAll(root, (n) => n.attrs?.['data-job-card']);
    assert.ok(musicCards.length > 0 && musicCards.every((c) => c.textContent.includes('音乐·声乐')));

    // 点击卡片原位展开 2 级详情（含共享日租对比且零业务遥控按钮）
    const s2Card = findOne(root, (n) => n.attrs?.['data-job-card'] === 'arts_singer_2');
    assert.ok(s2Card, '应渲染音乐酒馆驻唱歌手卡片');
    s2Card.click();
    const detail = findOne(root, (n) => n.attrs?.['data-job-detail'] === 'arts_singer_2');
    assert.ok(detail, '点击职业卡应展开 2 级详情');
    assert.match(detail.textContent, /共享录音棚.*买断自有后免日租并享 \+8%/);
    assert.equal(findAll(detail, (n) => n.tagName === 'BUTTON').length, 0, '详情抽屉严禁出现代操作按钮');

    // 组合极端筛选触发 0 结果恢复卡，点「重置筛选」恢复
    findOne(root, (n) => n.attrs?.['data-city-boost-toggle'] === '1').click();
    findOne(root, (n) => n.attrs?.['data-cycle-toggle'] === '1').click();
    const emptyBox = findOne(root, (n) => n.attrs?.['data-career-empty-recovery'] === '1');
    assert.ok(emptyBox, '命中 0 项时必须展示零结果恢复卡');
    findOne(emptyBox, (n) => n.attrs?.['data-empty-reset'] === '1').click();
    assert.equal(findOne(root, (n) => n.attrs?.['data-career-empty-recovery'] === '1'), null);
    assert.ok(findAll(root, (n) => n.attrs?.['data-job-card']).length > 0);

    // P2-1：选中无「差一点」岗位的手艺（如烹饪）再切到「差一点」触发 0 结果恢复卡，点「改看『差一点』」自动解除空手艺锁死并展示可冲刺岗位
    findOne(root, (n) => n.attrs?.['data-craft-tile'] === 'cooking').click();
    findOne(root, (n) => n.attrs?.['data-status-filter'] === 'near').click();
    const emptyCookingNear = findOne(root, (n) => n.attrs?.['data-career-empty-recovery'] === '1');
    assert.ok(emptyCookingNear, '烹饪下无「差一点」岗位时应呈现零结果恢复卡');
    findOne(emptyCookingNear, (n) => n.attrs?.['data-empty-to-near'] === '1').click();
    assert.equal(findOne(root, (n) => n.attrs?.['data-career-empty-recovery'] === '1'), null, '点击「改看『差一点』」必须解除空手艺锁死');
    const recoveredNearCards = findAll(root, (n) => n.attrs?.['data-job-card']);
    assert.ok(recoveredNearCards.length > 0, '解除锁死后应展示全手艺下可冲刺的「差一点」岗位');
    assert.ok(recoveredNearCards.some((c) => c.attrs?.['data-job-card'] === 'rehab_therapist'), '应展示仅差 3 天工龄的 rehab_therapist');

    // 切回「全部」恢复初始视图
    findOne(root, (n) => n.attrs?.['data-status-filter'] === 'all').click();

    // 禁词与裸英文代码校验（校验可见区域，跳过隐藏子页）
    const visibleText = (n) => {
      if (!n || n.hidden) return '';
      if (n.tagName === '#TEXT') return n._text;
      return (n.children || []).map(visibleText).join('');
    };
    const visible = visibleText(root);
    assert.doesNotMatch(visible, /她|芦花塘|🪙|ownCash|craftId|\bT[1-4]\b|\bBuff\b|\bDLC\b/);

    await world.stop();
  } finally {
    globalThis.document = prevDoc;
    globalThis.window = prevWin;
    rmSync(dir, { recursive: true, force: true });
  }
});
