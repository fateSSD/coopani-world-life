import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { LIFE_DEFAULTS } from '../src/config.ts';
import { LifeWorld } from '../src/world.ts';
import { applySpend, freshState, applyCert } from '../src/state.ts';
import { buildUiSnapshotV2 } from '../src/ui-v2.ts';
import { readLedgerV2 } from '../src/ledger.ts';
import { normalizeCityName } from '../src/jobs.ts';

function cleanupDir(dir) {
  rmSync(dir, { recursive: true, force: true });
}

function makeHost() {
  return {
    log: { trace() {}, debug() {}, info() {}, warn() {}, error() {} },
    pushEvent: async (e) => e,
    store: {},
    drainPendingEvents: async () => [],
  };
}

test('1. 迁居北京后 journey 在北京停驻不误判外地旅居，可正常在家写生活日记与考证', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'life-home-bj-'));
  const now = new Date('2026-12-05T10:00:00+08:00');
  try {
    const world = new LifeWorld({ cfg: { ...LIFE_DEFAULTS(), enabled: true, homeCity: '北京' }, dataDir: dir, botName: '大肥鱼', now: () => now });
    // 模拟 journey 正停驻在北京
    writeFileSync(join(dir, 'journey-public.json'), JSON.stringify({
      phase: 'staying',
      city: { id: 'beijing', name: '北京' },
      home: { id: 'lanzhou', name: '兰州' },
      updatedAt: now.toISOString(),
    }), 'utf8');
    await world.start(makeHost());

    const snap = await world.panelInvoke('now', 'snapshot');
    assert.equal(snap.uiV2.header.inTrip, false, '主城与停留城同为北京时不应算外地旅居');
    assert.equal(snap.journey.phase, 'home', 'snapshot journey.phase 应返回生效态 home');
    assert.equal(snap.journey.rawPhase, 'staying', 'snapshot journey.rawPhase 应保留原始 staying');
    assert.equal(snap.journey.inTrip, false);
    assert.match(snap.uiV2.header.currentPlaceLabel, /^📍 在主城居家/);
    assert.doesNotMatch(snap.uiV2.header.currentPlaceLabel, /外地旅居/);

    const vars = world.envPromptVars();
    assert.doesNotMatch(vars['life.diary'], /journey_diary_write/);

    // 考证也不应被误判在途拦截
    const certTool = { handler: (a = {}) => world.tools().find((t) => t.name === 'life_growth').handler({ kind: 'cert', ...a }) };
    const cRes = await certTool.handler({ cert: '健康证' });
    assert.doesNotMatch(cRes.text, /外地|旅行/);

    // ui-v2 纯函数也应兜底识别北京/北京市
    const v2 = buildUiSnapshotV2({
      now,
      dataDir: dir,
      townName: '北京',
      streetName: '鼓楼东大街',
      homeTierLabel: '新小区',
      inTrip: true,
      journeyPhase: 'staying',
      journeyCity: '北京市',
      isSleeping: false,
      activeItemBuffs: [],
      effectivePassives: { decayRelief: 0, loadRelief: 0, knowledgeEfficiency: 0, craftQualityBonus: 0 },
      ownCash: 500,
      allowanceCash: 200,
      totalCash: 700,
      souvenirRemaining: 150,
      noticeBoard: [],
    });
    assert.match(v2.header.currentPlaceLabel, /^📍 在主城居家/);

    // 真正停驻在外地（杭州）时仍须显示外地旅居
    writeFileSync(join(dir, 'journey-public.json'), JSON.stringify({
      phase: 'staying',
      city: { id: 'hangzhou', name: '杭州' },
      updatedAt: now.toISOString(),
    }), 'utf8');
    const snapHz = await world.panelInvoke('now', 'snapshot');
    assert.equal(snapHz.uiV2.header.inTrip, true);
    assert.match(snapHz.uiV2.header.currentPlaceLabel, /外地旅居 · 杭州/);

    await world.stop();
  } finally {
    cleanupDir(dir);
  }
});

test('2. 生图上下文零 [object Object]、支持 life_photo.scene 注入及 entry.id 精准匹配', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'life-photo-ctx-'));
  const now = new Date('2026-12-05T11:00:00+08:00');
  try {
    const world = new LifeWorld({ cfg: { ...LIFE_DEFAULTS(), enabled: true, allowModelManageMedia: true }, dataDir: dir, botName: '大肥鱼', now: () => now });
    await world.start(makeHost());

    // 插入对象式 habit，验证空闲时不再输出 [object Object]
    const habitTool = { handler: (a = {}) => world.tools().find((t) => t.name === 'life_intent').handler({ topic: 'habit', ...a }) };
    await habitTool.handler({ what: '精力低于 20 就不碰农牧', when: 'morning' });

    // 添加带英文 id 的 scenes / outfits / props
    world.library.upsert({ id: 'starlit-balcony', category: 'scenes', name: '星空阳台', appearance: '暖黄台灯与窗外夜色' });
    world.library.upsert({ id: 'cafe-knit-camisole', category: 'outfits', slot: 'top', name: '酒红法式露锁骨约会装', appearance: '酒红色针织上衣配锁骨链' });
    world.library.upsert({ id: 'glowing-lantern', category: 'props', name: '琉璃提灯', appearance: '暖光琉璃小提灯' });

    // 开启模块化提示词以便校验 Current life scene & Visual reference notes
    const modSnap = await world.panelInvoke('library', 'moduleLoad');
    await world.panelInvoke('library', 'moduleSave', [{
      document: { ...modSnap.document, enabled: true },
      revision: modSnap.revision,
    }]);

    const photoTool = world.tools().find((t) => t.name === 'life_photo');
    assert.ok(photoTool.parameters.properties.scene, 'life_photo schema 必须暴露 scene 参数');

    // A) 中文名 scene + 英文 id outfit + 中文 props
    const p1 = await photoTool.handler({
      action: 'preview',
      subject: 'home',
      scene: '星空阳台',
      outfit: 'cafe-knit-camisole',
      props: '琉璃提灯',
      cast: true,
    });
    assert.doesNotMatch(p1.text, /\[object Object\]/);
    assert.match(p1.text, /activity: 居家日常/);
    assert.match(p1.text, /暖黄台灯与窗外夜色/);
    assert.match(p1.text, /酒红色针织上衣配锁骨链/);
    assert.match(p1.text, /暖光琉璃小提灯/);

    // B) 纯英文 entry.id 命中 scene / props 且只吐中文名不泄露英文 id
    const p2 = await photoTool.handler({
      action: 'preview',
      subject: 'home',
      scene: 'starlit-balcony',
      props: 'glowing-lantern',
      cast: false,
    });
    assert.match(p2.text, /场景：星空阳台（暖黄台灯与窗外夜色）/);
    assert.match(p2.text, /手边：琉璃提灯（暖光琉璃小提灯）/);
    assert.doesNotMatch(p2.text, /starlit-balcony|glowing-lantern/);

    // C) 不传 scene 时保持向后兼容，无 [object Object]
    const p3 = await photoTool.handler({ action: 'preview', subject: 'home', cast: false });
    assert.doesNotMatch(p3.text, /\[object Object\]/);

    await world.stop();
  } finally {
    cleanupDir(dir);
  }
});

test('3. diaryEnabled=false 不误杀工作/账本/上课，有证后可自由切换职业', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'life-work-switch-'));
  const now = new Date('2026-12-05T12:00:00+08:00');
  try {
    const world = new LifeWorld({
      cfg: { ...LIFE_DEFAULTS(), enabled: true, diaryEnabled: false },
      dataDir: dir,
      botName: '大肥鱼',
      now: () => now,
    });
    await world.start(makeHost());

    const workTool = world.tools().find((t) => t.name === 'life_work');
    const ledgerTool = { handler: (a = {}) => world.tools().find((t) => t.name === 'life_finance').handler({ action: 'summary', ...a }) };
    const courseTool = { handler: (a = {}) => world.tools().find((t) => t.name === 'life_growth').handler({ kind: 'attend', ...a }) };

    // A) diaryEnabled=false 不误拦 life_work / life_ledger_summary / life_course_attend
    const listRes = await workTool.handler({ action: 'list' });
    assert.doesNotMatch(listRes.text, /生活日记功能已在设置中关闭/);
    assert.match(listRes.text, /【当前可接/);

    const ledRes = await ledgerTool.handler({});
    assert.doesNotMatch(ledRes.text, /生活日记功能已在设置中关闭/);

    const crsRes = await courseTool.handler({});
    assert.doesNotMatch(crsRes.text, /生活日记功能已在设置中关闭/);

    // B) 先打一份零工占用今天额度，再考取健康证 -> 今天仍可直接切换成「社区诊所分诊助理」等持证岗位
    const oddRes = await workTool.handler({ what: '搬货' });
    assert.match(oddRes.text, /搬货/);

    // 直接赋予健康证并验证门禁 + 切换
    world.state.job.certs.push('健康证');
    const swRes = await workTool.handler({ action: 'switch', what: '社区诊所分诊助理' });
    assert.match(swRes.text, /已将常做职业切换为「社区诊所分诊助理」/);
    assert.equal(world.state.job.what, '社区诊所分诊助理');

    // 即使不传 action: 'switch'，今天已出过工且传新岗位名也自动切换
    const swAuto = await workTool.handler({ what: '看店' });
    assert.match(swAuto.text, /今天已经出过工了.*已先将常做职业切换为「看店」/);
    assert.equal(world.state.job.what, '看店');

    // 没证的岗位仍严守门禁不许偷跑
    const swDeny = await workTool.handler({ action: 'switch', what: '民航飞行员' });
    assert.match(swDeny.text, /商用飞行执照/);
    assert.equal(world.state.job.what, '看店');

    // 模拟当日班次已结束后再传未知零工（如「帮邻居搬货架」），返回已出过工而非误报没找到
    world.state.activity = undefined;
    const oddAfterWork = await workTool.handler({ what: '帮邻居搬货架' });
    assert.match(oddAfterWork.text, /今天已经出过工了/);

    await world.stop();
  } finally {
    cleanupDir(dir);
  }
});

test('4. 跨扩展 life-spend 支持 kind=refund 按历史实付比例原路退回并记入收入流水', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'life-spend-refund-'));
  const now = new Date('2026-12-05T13:00:00+08:00');
  try {
    // A) 纯自有资金扣 475 后退 475，必须原路退回 ownCash（allowanceCash 维持 0）
    const s = freshState(now);
    const d1 = applySpend(s, [{ id: 'sp-hotel-1', amount: 475, note: '换酒店差价' }], now);
    assert.equal(d1.changed, true);
    assert.equal(s.money.ownCash, 2525);
    assert.equal(s.money.allowanceCash, 0);

    const r = applySpend(s, [{ id: 'ref-1', kind: 'refund', ref: 'sp-hotel-1', amount: 475, note: '换酒店退差价' }], now);
    assert.equal(r.changed, true);
    assert.equal(r.settled[0].refunded, 475);
    assert.equal(r.settled[0].account, 'own');
    assert.equal(r.settled[0].ownRefunded, 475);
    assert.equal(r.settled[0].allowanceRefunded, 0);
    assert.equal(s.money.ownCash, 3000);
    assert.equal(s.money.allowanceCash, 0);

    // 判重：再来一次不重复退款
    const r2 = applySpend(s, [{ id: 'ref-1', kind: 'refund', ref: 'sp-hotel-1', amount: 475, note: '换酒店退差价' }], now);
    assert.equal(r2.changed, false);
    assert.equal(s.money.ownCash, 3000);
    assert.equal(s.money.allowanceCash, 0);

    // B) 混合支付（先扣零花 200 再扣自有 300 = 500），退 250 按 3:2 原路退 own 150 + allowance 100
    const sMix = freshState(now);
    sMix.money.ownCash = 1000;
    sMix.money.allowanceCash = 200;
    sMix.money.cash = 1200;
    applySpend(sMix, [{ id: 'sp-mix-1', amount: 500, note: '换酒店差价' }], now);
    assert.equal(sMix.money.ownCash, 700);
    assert.equal(sMix.money.allowanceCash, 0);
    const rMix = applySpend(sMix, [{ id: 'ref-mix-1', kind: 'refund', amount: 250, note: '换酒店退差价' }], now);
    assert.equal(rMix.settled[0].account, 'mixed');
    assert.equal(rMix.settled[0].ownRefunded, 150);
    assert.equal(rMix.settled[0].allowanceRefunded, 100);
    assert.equal(sMix.money.ownCash, 850);
    assert.equal(sMix.money.allowanceCash, 100);
    assert.equal(sMix.money.earned, 0, '退差价不能算进 earned');
    assert.equal(sMix.money.spent, 250, '退 250 应同步冲减 spent');

    // B2) 硬闸：无任何实付记录时拒收；超额退款钳制到实付上限
    const sEmpty = freshState(now);
    const rEmpty = applySpend(sEmpty, [{ id: 'ref-ghost', kind: 'refund', amount: 500, note: '无中生有退款' }], now);
    assert.equal(rEmpty.settled[0].status, 'rejected');
    assert.equal(sEmpty.money.ownCash, 3000);
    assert.equal(sEmpty.money.allowanceCash, 0);

    const sCap = freshState(now);
    applySpend(sCap, [{ id: 'sp-cap-1', amount: 475, note: '换酒店差价' }], now);
    const rCap = applySpend(sCap, [{ id: 'ref-over', kind: 'refund', ref: 'sp-cap-1', amount: 600, note: '超额退差价' }], now);
    assert.equal(rCap.settled[0].status, 'applied');
    assert.equal(rCap.settled[0].refunded, 475, '退款不得超过实付 475');
    assert.equal(sCap.money.ownCash, 3000);
    assert.equal(sCap.money.spent, 0);
    assert.equal(sCap.money.earned, 0);

    // C) 完整走 LifeWorld settleSpendRequests：无实付扣款被拒收；有历史自有扣款时原路回 own 且不虚增 earned
    const world = new LifeWorld({ cfg: { ...LIFE_DEFAULTS(), enabled: true }, dataDir: dir, botName: '大肥鱼', now: () => now });
    await world.start(makeHost());
    const spendDir = join(dir, 'life-spend');
    mkdirSync(spendDir, { recursive: true });
    writeFileSync(join(spendDir, 'sp-ghost-test.json'), JSON.stringify({
      id: 'sp-ghost-test',
      at: now.toISOString(),
      kind: 'refund',
      amount: 300,
      note: '无实付记录退款',
    }), 'utf8');
    await world.tools().find((t) => t.name === 'life_status').handler({});
    assert.equal(world.state.money.cash, 3000, '无实付扣款不得凭空退钱');

    writeFileSync(join(spendDir, 'sp-up-test.json'), JSON.stringify({
      id: 'sp-up-test',
      at: now.toISOString(),
      amount: 880,
      note: '换酒店差价（五星级酒店）',
    }), 'utf8');
    await world.tools().find((t) => t.name === 'life_status').handler({});
    assert.equal(world.state.money.ownCash, 2120);
    writeFileSync(join(spendDir, 'sp-ref-test.json'), JSON.stringify({
      id: 'sp-ref-test',
      at: now.toISOString(),
      kind: 'refund',
      ref: 'sp-up-test',
      amount: 880,
      note: '换酒店退差价（西宁成林大厦酒店）',
    }), 'utf8');
    await world.tools().find((t) => t.name === 'life_status').handler({});
    assert.equal(world.state.money.ownCash, 3000);
    assert.equal(world.state.money.allowanceCash, 0);
    assert.equal(world.state.money.earned, 0, 'life-spend 退款不虚增 earned');
    assert.equal(world.state.money.spent, 0, 'life-spend 退款应冲减 spent');
    const rows = readLedgerV2(dir, 20);
    assert.ok(rows.some((x) => x.kind === 'income' && x.source === 'journey_refund' && x.amount === 880 && x.account === 'own' && x.ownDelta === 880 && x.allowanceDelta === 0));

    // D) life-pending 的 travel_refund 同步口径：原路退回、不虚增 earned 且冲减 spent
    const pendDir = join(dir, 'life-pending');
    mkdirSync(pendDir, { recursive: true });
    writeFileSync(join(pendDir, 'p-hotel-pay.json'), JSON.stringify({
      id: 'p-hotel-pay',
      source: 'journey',
      kind: 'travel_basic',
      amount: 400,
      earned: 0,
      worldHours: 0,
      payee: '酒店',
      note: '订房',
    }), 'utf8');
    await world.tools().find((t) => t.name === 'life_status').handler({});
    assert.equal(world.state.money.ownCash, 2600);
    assert.equal(world.state.money.spent, 400);
    writeFileSync(join(pendDir, 'p-hotel-ref.json'), JSON.stringify({
      id: 'p-hotel-ref',
      source: 'journey',
      kind: 'travel_refund',
      refPendingId: 'p-hotel-pay',
      amount: 400,
      earned: 0,
      worldHours: 0,
      payee: '酒店',
      note: '退房',
    }), 'utf8');
    await world.tools().find((t) => t.name === 'life_status').handler({});
    assert.equal(world.state.money.ownCash, 3000);
    assert.equal(world.state.money.earned, 0, 'travel_refund 同样不能虚增 earned');
    assert.equal(world.state.money.spent, 0, 'travel_refund 同步冲减 spent');
    await world.stop();
  } finally {
    cleanupDir(dir);
  }
});

test('5. normalizeCityName 与 staleSec>1800 断更保护边界一致性', async () => {
  assert.equal(normalizeCityName('湘西土家族苗族自治州'), '湘西土家族苗族');
  assert.equal(normalizeCityName('北京市'), '北京');
  assert.equal(normalizeCityName('阿勒泰地区'), '阿勒泰');

  const dir = mkdtempSync(join(tmpdir(), 'life-stale-journey-'));
  const now = new Date('2026-12-05T15:00:00+08:00');
  try {
    const world = new LifeWorld({ cfg: { ...LIFE_DEFAULTS(), enabled: true, homeCity: '北京' }, dataDir: dir, botName: '大肥鱼', now: () => now });
    writeFileSync(join(dir, 'journey-public.json'), JSON.stringify({
      phase: 'staying',
      city: { id: 'hangzhou', name: '杭州' },
      updatedAt: new Date(now.getTime() - 2000 * 1000).toISOString(),
    }), 'utf8');
    await world.start(makeHost());
    const snap = await world.panelInvoke('now', 'snapshot');
    assert.equal(snap.journey.staleSec > 1800, true);
    assert.equal(snap.journey.rawPhase, 'staying');
    assert.equal(snap.journey.phase, 'home');
    assert.equal(snap.journey.inTrip, false);
    await world.stop();
  } finally {
    cleanupDir(dir);
  }
});
