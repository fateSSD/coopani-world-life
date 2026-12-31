import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, unlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { LIFE_DEFAULTS } from '../src/config.ts';
import { LifeWorld, LIFE_DESCRIBE } from '../src/world.ts';
import { buildUiSnapshotV2 } from '../src/ui-v2.ts';
import { freshState, normalize, applySpend } from '../src/state.ts';
import { readLedgerV2 } from '../src/ledger.ts';
import { buildNightShares, planBoundRefund, resolveStayRefundSplit } from '../src/wallet.ts';
import { writeArtifact, readArtifact, listArtifacts } from '../src/artifacts.ts';
import { settlePetBoarding } from '../src/home-pets.ts';

function estTokens(s) {
  let nonAscii = 0;
  let ascii = 0;
  for (const ch of s) {
    if (ch.codePointAt(0) > 0x7f) nonAscii++;
    else ascii++;
  }
  return Math.round(nonAscii * 0.7 + ascii * 0.28);
}

function cleanupDir(dir) {
  rmSync(dir, { recursive: true, force: true });
}

function makeHost(extra = {}) {
  const pushed = [];
  const deferred = [];
  return {
    pushed,
    deferred,
    log: { trace() {}, debug() {}, info() {}, warn() {}, error() {} },
    pushEvent: async (e, opts) => {
      const env = { ...e, ...(opts ? { opts } : {}), cursor: pushed.length + 1 };
      pushed.push(env);
      return env;
    },
    pushDeferred: (spec, opts) => { deferred.push({ spec, opts }); },
    store: {},
    drainPendingEvents: async () => [],
    ...extra,
  };
}

async function startWorld(dir, now, cfgPatch = {}, host = makeHost()) {
  const getNow = typeof now === 'function' ? now : () => now;
  const world = new LifeWorld({
    cfg: { ...LIFE_DEFAULTS(), enabled: true, weatherMode: 'builtin', ...cfgPatch },
    dataDir: dir,
    botName: '大肥鱼',
    now: getNow,
    ...(cfgPatch.persist ? { persist: cfgPatch.persist } : {}),
  });
  await world.start(host);
  return { world, host };
}

function writePending(dir, name, obj) {
  const pendDir = join(dir, 'life-pending');
  mkdirSync(pendDir, { recursive: true });
  writeFileSync(join(pendDir, name), JSON.stringify(obj), 'utf8');
}

function readPendingFile(dir, sub, name) {
  const fp = join(dir, 'life-pending', sub, name);
  if (!existsSync(fp)) return null;
  return JSON.parse(readFileSync(fp, 'utf8'));
}

async function settleViaStatus(world) {
  const tool = world.tools().find((t) => t.name === 'life_status');
  await tool.handler({});
}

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

test('判据1：双层预算与 harness-sync 单源对齐（关闭 15/18/21；开启 +4 净荷与数据保留）', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'life-dlc2-budget-'));
  try {
    const coreTools = LIFE_DESCRIBE.tools.filter((t) => t.optionalDlc !== 'companion_phase2' && t.optionalDlc !== 'career_phase3');
    const phase2Tools = LIFE_DESCRIBE.tools.filter((t) => t.optionalDlc === 'companion_phase2');
    assert.equal(phase2Tools.length, 5, 'describe.json 二期工具应为 5 个（单 36 两个 + 单 37 life_journey_unpack + 单 38 life_style_note + 单 39 life_hobby_act）');
    assert.deepEqual(phase2Tools.map((t) => t.name), ['life_pet_manage', 'life_artifact_read', 'life_journey_unpack', 'life_style_note', 'life_hobby_act']);

    // 关闭态：默认 15 / 全模块 18 / 全目录 21 零退让
    const wDef = new LifeWorld({ cfg: { ...LIFE_DEFAULTS(), enabled: true, dlcCompanionEnabled: false }, dataDir: dir, botName: '大肥鱼' });
    const tDef = wDef.tools();
    assert.equal(tDef.length, 15);
    assert.equal(tDef.some((t) => t.optionalDlc === 'companion_phase2'), false, '关闭态必须过滤二期工具');
    const wClosedDir = new LifeWorld({
      cfg: { ...LIFE_DEFAULTS(), enabled: true, dlcCompanionEnabled: false, hubUrl: 'https://hub.example.test', allowModelManageMedia: true },
      dataDir: dir,
      botName: '大肥鱼',
    });
    const tClosedDir = wClosedDir.tools();
    assert.equal(tClosedDir.length, 21);
    assert.equal(tClosedDir.length, coreTools.length);
    for (let i = 0; i < tClosedDir.length; i += 1) {
      const a = tClosedDir[i];
      const b = coreTools[i];
      assert.equal(b.name, a.name);
      assert.equal(b.description, a.description);
      assert.deepEqual(b.parameters, a.parameters);
      assert.deepEqual(b.tags, [...a.tags]);
    }
    const defPayload = JSON.stringify(tDef.map((t) => ({ name: t.name, description: t.description, parameters: t.parameters })));
    assert.ok(defPayload.length <= 15_000);
    assert.ok(estTokens(defPayload) <= 5_000);

    const wFull = new LifeWorld({
      cfg: { ...LIFE_DEFAULTS(), enabled: true, dlcCompanionEnabled: false, dlcEstateEnabled: true, hubUrl: 'https://hub.example.test', imageEnabled: true, diaryEnabled: true, allowModelManageMedia: false },
      dataDir: dir,
      botName: '大肥鱼',
    });
    const tFull = wFull.tools();
    assert.equal(tFull.length, 18);
    const fullPayload = JSON.stringify(tFull.map((t) => ({ name: t.name, description: t.description, parameters: t.parameters })));
    assert.ok(fullPayload.length <= 15_500);
    assert.ok(estTokens(fullPayload) <= 5_200);

    const wAll = new LifeWorld({
      cfg: { ...LIFE_DEFAULTS(), enabled: true, dlcCompanionEnabled: false, hubUrl: 'https://hub.example.test', allowModelManageMedia: true },
      dataDir: dir,
      botName: '大肥鱼',
    });
    assert.equal(wAll.tools().length, 21);

    // 开启态：默认 20 / 全模块+DLC 23 / 全目录+DLC 26，完整集合按索引 1:1 deepEqual
    const wOnDef = new LifeWorld({
      cfg: { ...LIFE_DEFAULTS(), enabled: true, dlcCompanionEnabled: true },
      dataDir: dir,
      botName: '大肥鱼',
    });
    assert.equal(wOnDef.tools().length, 20);

    const wOnFull = new LifeWorld({
      cfg: {
        ...LIFE_DEFAULTS(),
        enabled: true,
        dlcEstateEnabled: true,
        hubUrl: 'https://hub.example.test',
        imageEnabled: true,
        diaryEnabled: true,
        allowModelManageMedia: false,
        dlcCompanionEnabled: true,
      },
      dataDir: dir,
      botName: '大肥鱼',
    });
    const onFullTools = wOnFull.tools();
    assert.equal(onFullTools.length, 23, '全模块+DLC 工具数应为 23');
    const onFullPayload = JSON.stringify(onFullTools.map((t) => ({ name: t.name, description: t.description, parameters: t.parameters })));
    assert.ok(onFullPayload.length <= 20_000, `全模块+DLC chars 超标 ${onFullPayload.length}`);
    assert.ok(estTokens(onFullPayload) <= 6_500, `全模块+DLC token 超标 ${estTokens(onFullPayload)}`);

    const wOnDir = new LifeWorld({
      cfg: { ...LIFE_DEFAULTS(), enabled: true, dlcCompanionEnabled: true, hubUrl: 'https://hub.example.test', allowModelManageMedia: true },
      dataDir: dir,
      botName: '大肥鱼',
    });
    const onDirTools = wOnDir.tools();
    assert.equal(onDirTools.length, 26, '全目录+DLC 工具数应为 26');
    // 三期（career_phase3）默认关闭：仅比对二期开启、三期关闭的 26 工具契约
    const dlc2DescribeTools = LIFE_DESCRIBE.tools.filter((t) => t.optionalDlc !== 'career_phase3');
    assert.equal(dlc2DescribeTools.length, onDirTools.length, '开启态完整集合应与 describe.json 同长');
    for (let i = 0; i < onDirTools.length; i += 1) {
      const a = onDirTools[i];
      const b = dlc2DescribeTools[i];
      assert.equal(b.name, a.name);
      assert.equal(b.description, a.description, `${a.name} description 不同步`);
      assert.deepEqual(b.parameters, a.parameters, `${a.name} parameters 不同步`);
      assert.deepEqual(b.tags, [...a.tags], `${a.name} tags 不同步`);
      assert.equal(b.optionalDlc, a.optionalDlc, `${a.name} optionalDlc 不同步`);
    }
    const phase2OnTools = onDirTools.filter((t) => t.optionalDlc === 'companion_phase2');
    assert.deepEqual(phase2OnTools.map((t) => t.name), ['life_pet_manage', 'life_artifact_read', 'life_journey_unpack', 'life_style_note', 'life_hobby_act']);
    const phase2Payload = JSON.stringify(phase2OnTools.map((t) => ({ name: t.name, description: t.description, parameters: t.parameters })));
    assert.ok(phase2Payload.length <= 4_600, `二期累计净荷 chars 超标 ${phase2Payload.length}`);
    assert.ok(estTokens(phase2Payload) <= 1_550, `二期累计净荷 token 超标 ${estTokens(phase2Payload)}`);
  } finally {
    cleanupDir(dir);
  }
});

test('判据2a：跨夜逐账户份额精确退差 + 重复引用防护 + 快照冲突/缺 ID/混合引用 + 尾差守恒', async () => {
  const now = new Date('2026-12-10T10:00:00+08:00');
  const dir = mkdtempSync(join(tmpdir(), 'life-dlc2-refund-'));
  try {
    const { world } = await startWorld(dir, now);
    world.state.money.ownCash = 1000;
    world.state.money.allowanceCash = 100;
    world.state.money.cash = 1100;

    // 两夜合计 300：零花先付 100，余下自有 200；每夜 100 own + 50 allow
    writePending(dir, 'pay-cross.json', {
      id: 'pay-cross', source: 'journey', kind: 'travel_basic', scope: 'basic_living',
      amount: 300, nightDateKeys: ['2026-12-01', '2026-12-02'],
    });
    await settleViaStatus(world);
    assert.equal(world.state.money.ownCash, 800);
    assert.equal(world.state.money.allowanceCash, 0);
    const rec = world.state.pendingPayments['pay-cross'];
    assert.equal(rec.ownPaid, 200);
    assert.equal(rec.allowancePaid, 100);
    assert.equal(rec.ownRefunded, 0);
    assert.equal(rec.allowanceRefunded, 0);
    assert.equal(rec.totalRefunded, 0);
    assert.deepEqual(rec.refundKeys, []);
    assert.equal(rec.nightShares['2026-12-01'].ownPaid, 100);
    assert.equal(rec.nightShares['2026-12-01'].allowancePaid, 50);
    assert.equal(rec.nightShares['2026-12-02'].ownPaid, 100);
    assert.equal(rec.nightShares['2026-12-02'].allowancePaid, 50);

    // 指定第一夜退 150：严格 100 own + 50 allow（绝不错退 75/75）
    writePending(dir, 'ref-cross.json', {
      id: 'ref-cross', source: 'journey', kind: 'travel_refund', amount: 150, refundKey: 'rk-cross',
      paymentRefs: [{ pendingId: 'pay-cross', dateKey: '2026-12-01' }],
    });
    await settleViaStatus(world);
    assert.equal(world.state.money.ownCash, 900, '应退 100 自有');
    assert.equal(world.state.money.allowanceCash, 50, '应退 50 零花');
    assert.equal(world.state.money.spent, 150);
    assert.equal(existsSync(join(dir, 'life-pending', 'done', 'ref-cross.json')), true);
    assert.deepEqual(rec.refundKeys, ['rk-cross']);
    assert.equal(rec.ownRefunded, 100);
    assert.equal(rec.allowanceRefunded, 50);
    assert.equal(rec.totalRefunded, 150);
    assert.equal(rec.nightShares['2026-12-01'].ownRefunded, 100);
    assert.equal(rec.nightShares['2026-12-01'].allowanceRefunded, 50);
    assert.equal(rec.nightShares['2026-12-02'].ownRefunded, 0);
    assert.equal(rec.nightShares['2026-12-02'].allowanceRefunded, 0);
    assert.ok(world.state.processedRefundKeys.includes('rk-cross'));

    // 换新请求 ID 重投同 refundKey：零复退
    writePending(dir, 'ref-dupkey.json', {
      id: 'ref-dupkey', source: 'journey', kind: 'travel_refund', amount: 10, refundKey: 'rk-cross',
      paymentRefs: [{ pendingId: 'pay-cross', dateKey: '2026-12-02' }],
    });
    await settleViaStatus(world);
    assert.equal(world.state.money.ownCash, 900);
    assert.equal(world.state.money.allowanceCash, 50);
    assert.equal(readPendingFile(dir, 'failed', 'ref-dupkey.json')?.failedReason, 'DUPLICATE_REFUND_KEY');

    // 第二夜剩余 150，申请 150.01 超退必拒
    writePending(dir, 'ref-over.json', {
      id: 'ref-over', source: 'journey', kind: 'travel_refund', amount: 150.01,
      paymentRefs: [{ pendingId: 'pay-cross', dateKey: '2026-12-02' }],
    });
    await settleViaStatus(world);
    assert.equal(world.state.money.ownCash, 900);
    assert.equal(world.state.money.allowanceCash, 50);
    assert.equal(readPendingFile(dir, 'failed', 'ref-over.json')?.failedReason, 'REFUND_EXCEEDS_AVAILABLE');

    // 同 ID 重复传两次申请 41：剩余 20 own + 20 allow 的支付只可退 40，必拒
    const dir2 = mkdtempSync(join(tmpdir(), 'life-dlc2-refdup-'));
    try {
      const w2 = await startWorld(dir2, now);
      w2.world.state.money.ownCash = 20;
      w2.world.state.money.allowanceCash = 20;
      w2.world.state.money.cash = 40;
      writePending(dir2, 'pay-dup.json', {
        id: 'pay-dup', source: 'journey', kind: 'travel_basic', scope: 'basic_living', amount: 40,
      });
      await settleViaStatus(w2.world);
      assert.equal(w2.world.state.money.ownCash, 0);
      assert.equal(w2.world.state.money.allowanceCash, 0);
      writePending(dir2, 'ref-dup.json', {
        id: 'ref-dup', source: 'journey', kind: 'travel_refund', amount: 41,
        paymentRefs: [{ pendingId: 'pay-dup' }, { pendingId: 'pay-dup' }],
      });
      await settleViaStatus(w2.world);
      assert.equal(w2.world.state.money.ownCash, 0, '重复 ID 必须拒退而非各退一半');
      assert.equal(w2.world.state.money.allowanceCash, 0);
      assert.equal(readPendingFile(dir2, 'failed', 'ref-dup.json')?.failedReason, 'DUPLICATE_PAYMENT_REF');

      // 缺 ID
      writePending(dir2, 'ref-noid.json', {
        id: 'ref-noid', source: 'journey', kind: 'travel_refund', amount: 1,
        paymentRefs: [{ ownPaid: 20, allowancePaid: 20 }],
      });
      await settleViaStatus(w2.world);
      assert.equal(readPendingFile(dir2, 'failed', 'ref-noid.json')?.failedReason, 'MISSING_REF_PAYMENT_ID');
      // 无法定位
      writePending(dir2, 'ref-ghost.json', {
        id: 'ref-ghost', source: 'journey', kind: 'travel_refund', amount: 1,
        paymentRefs: [{ pendingId: 'no-such-pay' }],
      });
      await settleViaStatus(w2.world);
      assert.equal(readPendingFile(dir2, 'failed', 'ref-ghost.json')?.failedReason, 'PENDING_PAYMENT_NOT_FOUND');
      // 快照与台账冲突
      writePending(dir2, 'ref-conflict.json', {
        id: 'ref-conflict', source: 'journey', kind: 'travel_refund', amount: 1,
        paymentRefs: [{ pendingId: 'pay-dup', ownPaid: 21, allowancePaid: 20 }],
      });
      await settleViaStatus(w2.world);
      assert.equal(readPendingFile(dir2, 'failed', 'ref-conflict.json')?.failedReason, 'PAYMENT_REF_CONFLICT');
      assert.equal(w2.world.state.money.ownCash, 0);
      assert.equal(w2.world.state.money.allowanceCash, 0);

      // 混合引用一致通过
      writePending(dir2, 'ref-mixed-ok.json', {
        id: 'ref-mixed-ok', source: 'journey', kind: 'travel_refund', amount: 1,
        refPendingId: 'pay-dup', paymentRefs: [{ pendingId: 'pay-dup' }],
      });
      await settleViaStatus(w2.world);
      assert.equal(existsSync(join(dir2, 'life-pending', 'done', 'ref-mixed-ok.json')), true);
      assert.equal(w2.world.state.money.ownCash, 0.5);
      assert.equal(w2.world.state.money.allowanceCash, 0.5);

      // 混合引用冲突拒退
      w2.world.state.money.ownCash = 100;
      w2.world.state.money.allowanceCash = 1;
      w2.world.state.money.cash = 101;
      writePending(dir2, 'pay-other.json', {
        id: 'pay-other', source: 'journey', kind: 'travel_basic', scope: 'basic_living', amount: 2,
      });
      await settleViaStatus(w2.world);
      assert.ok(w2.world.state.pendingPayments['pay-other']);
      const eqBefore = [w2.world.state.money.ownCash, w2.world.state.money.allowanceCash];
      writePending(dir2, 'ref-mixed-bad.json', {
        id: 'ref-mixed-bad', source: 'journey', kind: 'travel_refund', amount: 1,
        refPendingId: 'pay-other', paymentRefs: [{ pendingId: 'pay-dup' }],
      });
      await settleViaStatus(w2.world);
      assert.equal(readPendingFile(dir2, 'failed', 'ref-mixed-bad.json')?.failedReason, 'REF_PENDING_MISMATCH');
      assert.deepEqual([w2.world.state.money.ownCash, w2.world.state.money.allowanceCash], eqBefore);
    } finally {
      cleanupDir(dir2);
    }

    // 奇数分尾差守恒
    const shares = buildNightShares(10.01, 0.02, ['n1', 'n2', 'n3']);
    const ownCents = ['n1', 'n2', 'n3'].map((k) => Math.round(shares[k].ownPaid * 100));
    const allowCents = ['n1', 'n2', 'n3'].map((k) => Math.round(shares[k].allowancePaid * 100));
    assert.equal(ownCents.reduce((a, b) => a + b, 0), 1001);
    assert.equal(allowCents.reduce((a, b) => a + b, 0), 2);
    assert.deepEqual(ownCents, [334, 334, 333]);
    assert.deepEqual(allowCents, [1, 1, 0]);

    // 缺 dateKey 时按父/夜双重剩余约束，不可超退
    const payMap = {
      p1: {
        id: 'p1', kind: 'travel_basic', scope: 'basic_living',
        ownPaid: 200, allowancePaid: 100, ownRefunded: 0, allowanceRefunded: 0, totalRefunded: 0, refundKeys: [],
        nightShares: {
          n1: { ownPaid: 100, allowancePaid: 50, ownRefunded: 0, allowanceRefunded: 0 },
          n2: { ownPaid: 100, allowancePaid: 50, ownRefunded: 0, allowanceRefunded: 0 },
        },
      },
    };
    const noDateTooMuch = planBoundRefund({ paymentRefs: [{ pendingId: 'p1' }], pendingPayments: payMap, refundAmount: 301 });
    assert.equal(noDateTooMuch.ok, false);
    assert.equal(noDateTooMuch.errorCode, 'REFUND_EXCEEDS_AVAILABLE');
    const noDateOk = planBoundRefund({ paymentRefs: [{ pendingId: 'p1' }], pendingPayments: payMap, refundAmount: 300 });
    assert.equal(noDateOk.ok, true);
    assert.equal(noDateOk.ownBack, 200);
    assert.equal(noDateOk.allowBack, 100);
    const dupePure = resolveStayRefundSplit({
      paymentRefs: [{ pendingId: 'p1', ownPaid: 200, allowancePaid: 100 }, { pendingId: 'p1', ownPaid: 200, allowancePaid: 100 }],
      refundAmount: 1,
    });
    assert.equal(dupePure.ok, false);
  } finally {
    cleanupDir(dir);
  }
});

test('判据2b：80+80 重启后第三笔 41 拒退 / 跨 120 持久化与老档 normalize / save 抛错回滚重放账本单行', async () => {
  const now = new Date('2026-12-10T10:00:00+08:00');
  const dir = mkdtempSync(join(tmpdir(), 'life-dlc2-restart-'));
  try {
    const w1 = await startWorld(dir, now);
    w1.world.state.money.ownCash = 80;
    w1.world.state.money.allowanceCash = 80;
    w1.world.state.money.cash = 160;
    writePending(dir, 'pay-8080.json', {
      id: 'pay-8080', source: 'journey', kind: 'travel_basic', scope: 'basic_living', amount: 160,
    });
    await settleViaStatus(w1.world);
    assert.equal(w1.world.state.money.ownCash, 0);
    assert.equal(w1.world.state.money.allowanceCash, 0);
    for (const [idx, id] of ['ref-1', 'ref-2'].entries()) {
      writePending(dir, `${id}.json`, {
        id, source: 'journey', kind: 'travel_refund', amount: 80, refundKey: `rk-${idx}`,
        paymentRefs: [{ pendingId: 'pay-8080', ownPaid: 80, allowancePaid: 80 }],
      });
      await settleViaStatus(w1.world);
    }
    assert.equal(w1.world.state.money.ownCash, 80);
    assert.equal(w1.world.state.money.allowanceCash, 80);
    await w1.world.stop();

    // 重启后仅传 paymentRefs（旧快照值）申请第三笔 41：已无剩余可退额 → 拒退
    const w2 = await startWorld(dir, now);
    writePending(dir, 'ref-third.json', {
      id: 'ref-third', source: 'journey', kind: 'travel_refund', amount: 41,
      paymentRefs: [{ pendingId: 'pay-8080', ownPaid: 80, allowancePaid: 80 }],
    });
    await settleViaStatus(w2.world);
    assert.equal(w2.world.state.money.ownCash, 80, '重启后不得凭票面旧值再退');
    assert.equal(w2.world.state.money.allowanceCash, 80);
    assert.ok(readPendingFile(dir, 'failed', 'ref-third.json'), '第三笔应归档 failed');
    assert.equal(w2.world.state.processedRefundKeys.length, 2);
    await w2.world.stop();

    // compKey 持久判重 + 跨 120 条不裁切
    const dirComp = mkdtempSync(join(tmpdir(), 'life-dlc2-comp-'));
    try {
      const c1 = await startWorld(dirComp, now);
      c1.world.state.money.ownCash = 500;
      c1.world.state.money.allowanceCash = 0;
      c1.world.state.money.cash = 500;
      writePending(dirComp, 'comp-1.json', {
        id: 'comp-1', source: 'journey', kind: 'travel_basic', scope: 'own_only', amount: 50, compKey: 'ck-1',
      });
      await settleViaStatus(c1.world);
      assert.equal(c1.world.state.money.ownCash, 450);
      assert.ok(c1.world.state.processedChargeKeys.includes('ck-1'));
      writePending(dirComp, 'comp-2.json', {
        id: 'comp-2', source: 'journey', kind: 'travel_basic', scope: 'own_only', amount: 50, compKey: 'ck-1',
      });
      await settleViaStatus(c1.world);
      assert.equal(c1.world.state.money.ownCash, 450, '同 compKey 新请求 ID 不得重复扣款');
      assert.equal(readPendingFile(dirComp, 'failed', 'comp-2.json')?.failedReason, 'DUPLICATE_CHARGE_KEY');
      await c1.world.stop();
      const c2 = await startWorld(dirComp, now);
      assert.ok(c2.world.state.processedChargeKeys.includes('ck-1'), '重启后 processedChargeKeys 必须保留');
      await c2.world.stop();
    } finally {
      cleanupDir(dirComp);
    }

    // 老存档缺字段安全加载 + 120 条裁切不影响未结引用与独立判重表
    const old = freshState(now);
    old.pendingPayments = { legacy: { id: 'legacy', kind: 'travel_basic', scope: 'basic_living', ownPaid: 100, allowancePaid: 0 } };
    old.processedRefundKeys = ['keep-ref-key'];
    old.processedChargeKeys = ['keep-chg-key'];
    old.spendApplied = Array.from({ length: 130 }, (_, i) => `sp-${i}`);
    const norm = normalize(old, now);
    assert.equal(norm.pendingPayments.legacy.ownRefunded, 0);
    assert.equal(norm.pendingPayments.legacy.allowanceRefunded, 0);
    assert.equal(norm.pendingPayments.legacy.totalRefunded, 0);
    assert.deepEqual(norm.pendingPayments.legacy.refundKeys, []);
    assert.equal(norm.pendingPayments.legacy.nightShares, undefined);
    assert.equal(norm.spendApplied.length, 120);
    assert.ok(norm.processedRefundKeys.includes('keep-ref-key'), 'processedRefundKeys 不受 120 裁切');
    assert.ok(norm.processedChargeKeys.includes('keep-chg-key'), 'processedChargeKeys 不受 120 裁切');

    const sPrune = freshState(now);
    sPrune.money.ownCash = 10_000;
    sPrune.money.allowanceCash = 0;
    sPrune.money.cash = 10_000;
    for (let i = 0; i < 125; i += 1) {
      const done = i !== 0;
      sPrune.pendingPayments[`old-${i}`] = {
        id: `old-${i}`, kind: 'travel_basic', scope: 'basic_living',
        ownPaid: 1, allowancePaid: 0,
        ownRefunded: done ? 1 : 0, allowanceRefunded: 0, totalRefunded: done ? 1 : 0, refundKeys: [],
      };
    }
    applySpend(sPrune, [{ id: 'sp-new-prune', amount: 10, note: '触发清理' }], now);
    assert.equal(sPrune.pendingPayments['old-0'].ownRefunded, 0, '有剩余可退额的记录严禁裁掉');
    assert.equal(sPrune.pendingPayments['sp-new-prune'].ownPaid, 10);
    assert.ok(Object.keys(sPrune.pendingPayments).length <= 121);
  } finally {
    cleanupDir(dir);
  }

  // 注入 store.save() 抛错：原子回滚钱包/账本/pending，不归档；恢复后重放恰好入账 1 次，账本单行
  const dirSave = mkdtempSync(join(tmpdir(), 'life-dlc2-savefail-'));
  try {
    const { world } = await startWorld(dirSave, now);
    world.state.money.ownCash = 500;
    world.state.money.allowanceCash = 0;
    world.state.money.cash = 500;
    writePending(dirSave, 'pay-save.json', {
      id: 'pay-save', source: 'journey', kind: 'travel_basic', scope: 'own_only',
      amount: 100, nightDateKeys: ['2026-12-01', '2026-12-02'],
    });
    await settleViaStatus(world);
    assert.equal(world.state.money.ownCash, 400);
    writePending(dirSave, 'ref-save.json', {
      id: 'ref-save', source: 'journey', kind: 'travel_refund', amount: 100, refundKey: 'rk-save',
      paymentRefs: [{ pendingId: 'pay-save' }],
    });
    const realSave = world.store.save.bind(world.store);
    let failOnce = true;
    world.store.save = (s) => {
      if (failOnce) {
        failOnce = false;
        throw new Error('simulated disk full');
      }
      return realSave(s);
    };
    await world.panelInvoke('now', 'snapshot', []);
    assert.equal(world.state.money.ownCash, 400, '保存失败必须回滚钱包');
    assert.equal(existsSync(join(dirSave, 'life-pending', 'ref-save.json')), true, '保存失败不得归档原票');
    assert.equal(world.state.pendingPayments['pay-save'].ownRefunded, 0);
    assert.equal(world.state.pendingPayments['pay-save'].allowanceRefunded, 0);
    assert.equal((world.state.processedRefundKeys ?? []).includes('rk-save'), false);
    const ledgerAfterFail = readLedgerV2(dirSave, 50);
    assert.equal(ledgerAfterFail.filter((r) => r.id === 'pending-refund-ref-save').length, 0, '回滚必须同时恢复账本文件');

    world.store.save = realSave;
    await world.panelInvoke('now', 'snapshot', []);
    assert.equal(world.state.money.ownCash, 500, '恢复后重放原票精确落账 1 次');
    assert.equal(world.state.pendingPayments['pay-save'].ownRefunded, 100);
    assert.equal(existsSync(join(dirSave, 'life-pending', 'done', 'ref-save.json')), true);
    const ledgerAfterReplay = readLedgerV2(dirSave, 50).filter((r) => r.id === 'pending-refund-ref-save');
    assert.equal(ledgerAfterReplay.length, 1, '重放后账本仅 1 行');
    await world.panelInvoke('now', 'snapshot', []);
    assert.equal(world.state.money.ownCash, 500);
    assert.equal(readLedgerV2(dirSave, 50).filter((r) => r.id === 'pending-refund-ref-save').length, 1, '再次重读不得写双行');
    await world.stop();
  } finally {
    cleanupDir(dirSave);
  }
});

test('判据3a：居家宠物双账户隔离、最多 2 只、零死亡、互动不恢复 energy 与日推送上限', async () => {
  const now = new Date('2026-12-01T10:00:00+08:00');
  const dir = mkdtempSync(join(tmpdir(), 'life-dlc2-pets-'));
  try {
    const { world, host } = await startWorld(dir, now, { dlcCompanionEnabled: true });
    const tool = () => world.tools().find((t) => t.name === 'life_pet_manage');
    assert.ok(tool(), '开启后应暴露 life_pet_manage');

    // ownCash 不足而 allowanceCash 充足：领养失败且零花不变
    world.state.money.ownCash = 100;
    world.state.money.allowanceCash = 500;
    world.state.money.cash = 600;
    let r = await tool().handler({ action: 'adopt', breed: 'pet_orange_cat', name: '小橘' });
    assert.match(r.text, /自有资金不足/);
    assert.equal(world.state.money.ownCash, 100);
    assert.equal(world.state.money.allowanceCash, 500);
    assert.equal(world.state.dlcCompanion.pets.owned.length, 0);

    // 领养后买玩具自有不足：失败且零花不变
    world.state.money.ownCash = 200;
    world.state.money.allowanceCash = 500;
    world.state.money.cash = 700;
    r = await tool().handler({ action: 'adopt', breed: 'orange_cat', name: '小橘' });
    assert.match(r.text, /领养了/);
    assert.equal(world.state.money.ownCash, 20);
    assert.equal(world.state.money.allowanceCash, 500);
    const pet1 = world.state.dlcCompanion.pets.owned[0];
    assert.equal(pet1.id, 'pet_1');
    assert.equal(pet1.breed, 'pet_orange_cat');
    r = await tool().handler({ action: 'buy_toy', petId: 'pet_1', toy: 'toy_ball' });
    assert.match(r.text, /自有资金不足/);
    assert.equal(world.state.money.ownCash, 20);
    assert.equal(world.state.money.allowanceCash, 500);

    // 日粮自有不足也不动零花
    world.state.money.ownCash = 5;
    world.state.money.cash = 505;
    r = await tool().handler({ action: 'feed', petId: 'pet_1' });
    assert.match(r.text, /自有资金不足/);
    assert.equal(world.state.money.allowanceCash, 500);

    // 第二只领养成功，第三只被上限拦截
    world.state.money.ownCash = 200;
    world.state.money.allowanceCash = 500;
    world.state.money.cash = 700;
    r = await tool().handler({ action: 'adopt', breed: 'pet_local_dog', name: '大黄' });
    assert.match(r.text, /领养了/);
    assert.equal(world.state.money.ownCash, 0);
    assert.equal(world.state.dlcCompanion.pets.owned.length, 2);
    r = await tool().handler({ action: 'adopt', breed: 'pet_hamster', name: '布丁' });
    assert.match(r.text, /最多只能养 2 只/);
    assert.equal(world.state.money.ownCash, 0);
    assert.equal(world.state.money.allowanceCash, 500);
    assert.equal(world.state.dlcCompanion.pets.owned.length, 2);

    // 互动仅调 cozy/fatigue 与亲密度，绝不直接恢复 energy；全部只花 ownCash
    world.state.money.ownCash = 100;
    world.state.money.allowanceCash = 500;
    world.state.money.cash = 600;
    const energyBefore = world.state.vitals.energy;
    const facetsBefore = { ...world.state.moodFacets };
    const intimacyBefore = pet1.intimacy;
    host.deferred.length = 0;
    r = await tool().handler({ action: 'feed', petId: 'pet_1' });
    assert.match(r.text, /添了日粮/);
    assert.equal(world.state.money.ownCash, 92, '日粮 8 元只扣自有');
    assert.equal(world.state.money.allowanceCash, 500);
    assert.equal(world.state.vitals.energy, energyBefore, '喂食不得直接恢复 energy');
    assert.ok(pet1.intimacy > intimacyBefore);
    assert.notDeepEqual(world.state.moodFacets, facetsBefore);
    r = await tool().handler({ action: 'pet', petId: 'pet_1' });
    assert.match(r.text, /摸了摸/);
    assert.equal(world.state.money.ownCash, 92);
    assert.equal(world.state.vitals.energy, energyBefore, '抚摸不得直接恢复 energy');
    r = await tool().handler({ action: 'buy_toy', petId: 'pet_1', toy: 'toy_ball' });
    assert.match(r.text, /买了/);
    assert.equal(world.state.money.ownCash, 67);
    assert.equal(world.state.money.allowanceCash, 500);
    assert.equal(world.state.vitals.energy, energyBefore, '买玩具不得直接恢复 energy');
    assert.equal(pet1.toys.includes('toy_ball'), true);
    // status 只读
    r = await tool().handler({ action: 'status' });
    assert.match(r.text, /小橘/);
    assert.match(r.text, /大黄/);
    assert.equal(world.state.moodFacets.fatigue <= facetsBefore.fatigue, true);

    // 每日 pushEvent 上限 <=2 且 senderKey 格式正确；实时状态走 pushDeferred
    const petEvents = host.pushed.filter((e) => e.senderKey && e.senderKey.startsWith('pet:'));
    assert.ok(petEvents.length >= 2, '应有宠物日常事件推送');
    const keyRe = /^pet:pet_\d+:\d{4}-\d{2}-\d{2}:[a-z_]+$/;
    for (const ev of petEvents) assert.match(ev.senderKey, keyRe);
    const dayCounts = new Map();
    for (const ev of petEvents) {
      const [, pid, day] = ev.senderKey.split(':');
      const k = `${pid}|${day}`;
      dayCounts.set(k, (dayCounts.get(k) || 0) + 1);
    }
    for (const [, cnt] of dayCounts) assert.ok(cnt <= 2, `单宠单日 pushEvent 不得超过 2 条，实际 ${cnt}`);
    assert.ok(host.deferred.length >= 1, '实时状态必须走 pushDeferred');
    const homeSnap = await world.panelInvoke('home', 'snapshot', []);
    const slotCard = (homeSnap.uiV2.modSlotCards || []).find((c) => c.modId === 'dlc_companion_pets' && c.slot === 'home_room_extra');
    assert.ok(slotCard, 'home_room_extra 应包含居家宠物卡片');
    assert.equal(slotCard.readOnly, true);
    assert.equal(JSON.stringify(slotCard).includes('芦花塘'), false);
    assert.equal(JSON.stringify(slotCard).includes('button'), false);

    // 非严格居家（外地旅居）硬拦互动，status 放行
    writeFileSync(join(dir, 'journey-public.json'), JSON.stringify({
      schema: 1, phase: 'staying', city: { id: 'sg', name: '新加坡' }, updatedAt: now.toISOString(),
    }), 'utf8');
    const ownBeforeBlock = world.state.money.ownCash;
    for (const action of ['adopt', 'feed', 'pet', 'buy_toy']) {
      r = await tool().handler({ action, petId: 'pet_1', breed: 'pet_budgie', toy: 'toy_ball' });
      assert.notEqual(r.text.includes('领养了') || r.text.includes('添了日粮') || r.text.includes('买了'), true, `${action} 应被拦截`);
    }
    assert.equal(world.state.money.ownCash, ownBeforeBlock);
    r = await tool().handler({ action: 'status' });
    assert.match(r.text, /居家宠物（2\/2 只）/);
    await world.stop();
  } finally {
    cleanupDir(dir);
  }
});

test('判据3b：在途分段重启/clockStale 不误退托管/7 天封顶/不足降级免费互助/offline 免费/关开不追扣', async () => {
  const day0 = new Date('2026-12-01T10:00:00+08:00');
  const dir = mkdtempSync(join(tmpdir(), 'life-dlc2-board-'));
  try {
    let now = day0;
    const w1 = await startWorld(dir, () => now, { dlcCompanionEnabled: true });
    w1.world.state.money.ownCash = 1000;
    w1.world.state.money.allowanceCash = 500;
    w1.world.state.money.cash = 1500;
    const adopt1 = await w1.world.tools().find((t) => t.name === 'life_pet_manage').handler({ action: 'adopt', breed: 'pet_orange_cat', name: '小橘' });
    assert.match(adopt1.text, /领养了/);
    assert.equal(w1.world.state.money.ownCash, 820);
    writeFileSync(join(dir, 'journey-public.json'), JSON.stringify({
      schema: 1, phase: 'traveling', tripId: 'trip-seg',
      city: { id: 'lz', name: '兰州' }, leg: { toName: '西安' }, updatedAt: now.toISOString(),
    }), 'utf8');
    await w1.world.panelInvoke('now', 'snapshot', []);
    assert.equal(w1.world.state.dlcCompanion.pets.boarding.active, true);
    assert.equal(w1.world.state.dlcCompanion.pets.boarding.mode, 'travel');
    assert.equal(w1.world.state.dlcCompanion.pets.boarding.tripKey, 'trip-seg');
    assert.equal(w1.world.state.dlcCompanion.pets.boarding.chargedDays, 0);
    const ownAfterStart = w1.world.state.money.ownCash;
    assert.equal(ownAfterStart, 820);
    await w1.world.stop();

    // 第 3 天重启
    now = new Date('2026-12-04T10:00:00+08:00');
    const w2 = await startWorld(dir, () => now, { dlcCompanionEnabled: true });
    w2.world.state.updatedAt = now.toISOString();
    w2.world.pendingAwayMs = 0;
    writeFileSync(join(dir, 'journey-public.json'), JSON.stringify({
      schema: 1, phase: 'traveling', tripId: 'trip-seg',
      city: { id: 'lz', name: '兰州' }, leg: { toName: '西安' }, updatedAt: now.toISOString(),
    }), 'utf8');
    await w2.world.panelInvoke('now', 'snapshot', []);
    let boarding = w2.world.state.dlcCompanion.pets.boarding;
    assert.equal(boarding.active, true);
    assert.equal(boarding.chargedDays, 3, '第 3 天重启应只计 3 天');
    assert.equal(w2.world.state.money.ownCash, 790);
    assert.equal(w2.world.state.money.allowanceCash, 500);

    // 第 6 天 journey clockStale：不误判归家、不清零 chargedDays，仍拦居家摸宠
    now = new Date('2026-12-07T10:00:00+08:00');
    w2.world.state.updatedAt = now.toISOString();
    writeFileSync(join(dir, 'journey-public.json'), JSON.stringify({
      schema: 1, phase: 'traveling', tripId: 'trip-seg',
      city: { id: 'lz', name: '兰州' }, leg: { toName: '西安' }, updatedAt: '2026-12-01T02:00:00.000Z',
    }), 'utf8');
    await w2.world.panelInvoke('now', 'snapshot', []);
    boarding = w2.world.state.dlcCompanion.pets.boarding;
    assert.equal(boarding.active, true, 'clockStale 期间严禁误退出托管');
    assert.ok(boarding.chargedDays >= 3 && boarding.chargedDays <= 6);
    const petTool2 = w2.world.tools().find((t) => t.name === 'life_pet_manage');
    const feedBlocked = await petTool2.handler({ action: 'feed', petId: 'pet_1' });
    assert.match(feedBlocked.text, /托管中|不在严格居家/);
    const statusOk = await petTool2.handler({ action: 'status' });
    assert.match(statusOk.text, /小橘/);

    // 第 12 天归家结算：整趟累计 chargedDays 严格 === 7，累计扣 7×10=70
    now = new Date('2026-12-13T10:00:00+08:00');
    w2.world.state.updatedAt = now.toISOString();
    writeFileSync(join(dir, 'journey-public.json'), JSON.stringify({
      schema: 1, phase: 'home', city: { id: 'lz', name: '兰州' }, updatedAt: now.toISOString(),
    }), 'utf8');
    const ownBeforeHome = w2.world.state.money.ownCash;
    await w2.world.panelInvoke('now', 'snapshot', []);
    boarding = w2.world.state.dlcCompanion.pets.boarding;
    assert.equal(boarding.active, false);
    assert.equal(boarding.chargedDays, 7, '同 tripKey 累计托管严格封顶 7 天');
    assert.equal(boarding.tripKey, 'trip-seg');
    assert.equal(w2.world.state.money.allowanceCash, 500);
    assert.ok(w2.world.state.money.ownCash >= 0);
    assert.ok(ownBeforeHome - w2.world.state.money.ownCash <= 70);
    assert.ok(w2.world.state.dlcCompanion.pets.owned.length === 1, '零死亡零弃养');
    await w2.world.stop();
  } finally {
    cleanupDir(dir);
  }

  // ownCash 不足时降级邻里免费互助 ¥0，托管天数仍封顶 7，零花不动
  const dirPoor = mkdtempSync(join(tmpdir(), 'life-dlc2-poor-'));
  try {
    let now = new Date('2026-12-01T10:00:00+08:00');
    const w = await startWorld(dirPoor, () => now, { dlcCompanionEnabled: true });
    w.world.state.money.ownCash = 205;
    w.world.state.money.allowanceCash = 500;
    w.world.state.money.cash = 705;
    await w.world.tools().find((t) => t.name === 'life_pet_manage').handler({ action: 'adopt', breed: 'pet_orange_cat', name: '小橘' });
    assert.equal(w.world.state.money.ownCash, 25);
    writeFileSync(join(dirPoor, 'journey-public.json'), JSON.stringify({
      schema: 1, phase: 'traveling', tripId: 'poor-trip', city: { id: 'lz', name: '兰州' }, updatedAt: now.toISOString(),
    }), 'utf8');
    await w.world.panelInvoke('now', 'snapshot', []);
    now = new Date('2026-12-13T10:00:00+08:00');
    w.world.state.updatedAt = now.toISOString();
    writeFileSync(join(dirPoor, 'journey-public.json'), JSON.stringify({
      schema: 1, phase: 'home', city: { id: 'lz', name: '兰州' }, updatedAt: now.toISOString(),
    }), 'utf8');
    await w.world.panelInvoke('now', 'snapshot', []);
    const b = w.world.state.dlcCompanion.pets.boarding;
    assert.equal(b.chargedDays, 7);
    assert.equal(b.active, false);
    assert.equal(w.world.state.money.allowanceCash, 500, '余额不足不得动零花');
    assert.equal(w.world.state.money.ownCash, 5, '前 2 天各扣 10，之后降级免费互助 ¥0');
    // 纯离线（非在途）>24h：免费互助，扣 ¥0
    await w.world.stop();
  } finally {
    cleanupDir(dirPoor);
  }

  // 非在途 30 天长离线：直接邻里免费互助扣 ¥0，生成 1 条托管近况观察
  const sOffline = freshState(new Date('2026-12-01T10:00:00+08:00'));
  sOffline.money.ownCash = 1000;
  sOffline.money.allowanceCash = 500;
  sOffline.money.cash = 1500;
  sOffline.dlcCompanion.pets.owned.push({
    id: 'pet_1', breed: 'pet_orange_cat', name: '小橘', adoptedAtMs: day0.getTime(), intimacy: 10, toys: [],
  });
  const offlineNow = new Date('2026-12-31T10:00:00+08:00');
  const offRes = settlePetBoarding(sOffline, offlineNow, { installed: false }, {
    enabled: true, awayMs: 30 * 86_400_000,
  });
  assert.equal(offRes.offlineReturned, true);
  assert.equal(offRes.paidTotal, 0);
  assert.equal(offRes.daysSettled, 0);
  assert.equal(sOffline.money.ownCash, 1000);
  assert.equal(sOffline.money.allowanceCash, 500);
  assert.equal(sOffline.dlcCompanion.pets.boarding.mode, 'offline');
  assert.equal(sOffline.dlcCompanion.pets.boarding.chargedDays, 0);
  assert.equal(offRes.events.length, 1);
  assert.match(offRes.events[0].text, /邻里免费互助.*¥0|扣 ¥0/);

  // 关闭再开：保留宠物数据，重置 lastSettledAtMs，不追扣关闭期间费用
  const dirToggle = mkdtempSync(join(tmpdir(), 'life-dlc2-toggle-'));
  try {
    let now = new Date('2026-12-01T10:00:00+08:00');
    const persisted = [];
    const { world, host } = await startWorld(dirToggle, () => now, {
      dlcCompanionEnabled: true,
      persist: (patch) => persisted.push(patch),
    });
    world.state.money.ownCash = 1000;
    world.state.money.allowanceCash = 500;
    world.state.money.cash = 1500;
    await world.tools().find((t) => t.name === 'life_pet_manage').handler({ action: 'adopt', breed: 'pet_orange_cat', name: '小橘' });
    assert.equal(world.state.money.ownCash, 820);
    writeFileSync(join(dirToggle, 'journey-public.json'), JSON.stringify({
      schema: 1, phase: 'traveling', tripId: 'toggle-trip', city: { id: 'lz', name: '兰州' }, updatedAt: now.toISOString(),
    }), 'utf8');
    await world.panelInvoke('now', 'snapshot', []);
    assert.equal(world.state.dlcCompanion.pets.boarding.active, true);

    const offResToggle = await world.panelInvoke('extensions', 'toggleDlcCompanion', [{ enabled: false }]);
    assert.equal(offResToggle.ok, true);
    assert.equal(world.cfg.dlcCompanionEnabled, false);
    assert.deepEqual(persisted.at(-1), { dlcCompanionEnabled: false });
    assert.equal(world.tools().some((t) => t.name === 'life_pet_manage'), false, '关闭后不再暴露二期工具');
    assert.equal(world.state.dlcCompanion.pets.owned.length, 1, '关闭保留宠物数据');

    // 关闭期间经过 10 天：不扣费、不推送事件
    now = new Date('2026-12-11T10:00:00+08:00');
    world.state.updatedAt = now.toISOString();
    world.pendingAwayMs = 0;
    writeFileSync(join(dirToggle, 'journey-public.json'), JSON.stringify({
      schema: 1, phase: 'traveling', tripId: 'toggle-trip', city: { id: 'lz', name: '兰州' }, updatedAt: now.toISOString(),
    }), 'utf8');
    const pushedBefore = host.pushed.length;
    await world.panelInvoke('now', 'snapshot', []);
    assert.equal(world.state.money.ownCash, 820, '关闭期间严禁追扣');
    assert.equal(host.pushed.length, pushedBefore);

    const onRes = await world.panelInvoke('extensions', 'toggleDlcCompanion', [{ enabled: true }]);
    assert.equal(onRes.ok, true);
    assert.deepEqual(persisted.at(-1), { dlcCompanionEnabled: true });
    assert.equal(world.cfg.dlcCompanionEnabled, true);
    assert.equal(world.state.dlcCompanion.pets.owned.length, 1);
    assert.equal(world.state.dlcCompanion.pets.boarding.lastSettledAtMs, now.getTime(), '重开必须重置 lastSettledAtMs');
    assert.equal(world.state.money.ownCash, 820, '重开当刻不得追扣关闭期间费用');
    assert.equal(world.tools().some((t) => t.name === 'life_pet_manage'), true);
    await world.stop();

    // 重启读取存档：宠物数据零丢失
    const wReload = await startWorld(dirToggle, () => now, { dlcCompanionEnabled: true });
    assert.equal(wReload.world.state.dlcCompanion.pets.owned.length, 1);
    assert.equal(wReload.world.state.dlcCompanion.pets.owned[0].name, '小橘');
    await wReload.world.stop();
  } finally {
    cleanupDir(dirToggle);
  }
});

test('判据4：artifacts 安全读写与面板 articles 阅读/失败重试恢复 + home_room_extra 只读卡片', async () => {
  const now = new Date('2026-12-10T10:00:00+08:00');
  const dir = mkdtempSync(join(tmpdir(), 'life-dlc2-art-'));
  const prevDoc = globalThis.document;
  const prevWin = globalThis.window;
  try {
    // 路径穿越与结构化失败，不抛异常
    const bad = writeArtifact(dir, { id: '../evil', title: 'x', body: 'bad' });
    assert.equal(bad.ok, false);
    assert.equal(bad.errorCode, 'INVALID_ARTIFACT_ID');
    assert.equal(existsSync(join(dir, 'evil.md')), false);
    const missing = readArtifact(dir, 'nope');
    assert.equal(missing.ok, false);
    assert.equal(missing.errorCode, 'ARTIFACT_NOT_FOUND');

    const w1 = writeArtifact(dir, {
      id: 'art_diary', title: '阳台手记', dateKey: '2026-12-10', summary: '午后整理',
      body: '第一段正文。\n\n第二段正文。',
    });
    assert.equal(w1.ok, true);
    const listed = listArtifacts(dir);
    assert.equal(listed.ok, true);
    assert.equal(listed.articles.length, 1);
    assert.equal(listed.articles[0].id, 'art_diary');
    // 损坏文件不阻塞列表：损坏条目进 errors，完好条目仍可读
    mkdirSync(join(dir, 'life-artifacts'), { recursive: true });
    writeFileSync(join(dir, 'life-artifacts', 'broken.md'), 'not-a-frontmatter', 'utf8');
    const broken = readArtifact(dir, 'broken');
    assert.equal(broken.ok, false);
    assert.equal(broken.errorCode, 'ARTIFACT_CORRUPT');
    const mixed = listArtifacts(dir);
    assert.equal(mixed.ok, true);
    assert.equal(mixed.articles.some((a) => a.id === 'art_diary'), true);
    assert.equal(mixed.errors.some((e) => e.id === 'broken'), true);
    unlinkSync(join(dir, 'life-artifacts', 'broken.md'));

    const { world } = await startWorld(dir, now, { dlcCompanionEnabled: true });
    const artTool = world.tools().find((t) => t.name === 'life_artifact_read');
    assert.ok(artTool, '开启后应暴露 life_artifact_read');
    const artRes = await artTool.handler({ artifactId: 'art_diary' });
    assert.equal(artRes.ok, true);
    assert.match(artRes.text, /第一段正文/);
    const artMiss = await artTool.handler({ artifactId: 'missing-id' });
    assert.equal(artMiss.ok, false);
    assert.match(artMiss.text, /作品读取失败/);
    const rpcRead = await world.panelInvoke('growth', 'readArtifact', [{ id: 'art_diary' }]);
    assert.equal(rpcRead.ok, true);
    assert.match(rpcRead.article.body, /第二段正文/);
    const rpcMissing = await world.panelInvoke('growth', 'readArtifact', [{ id: 'missing-id' }]);
    assert.equal(rpcMissing.ok, false);

    // buildUiSnapshotV2 接入 articles
    const v2 = buildUiSnapshotV2({
      now, dataDir: dir, townName: '兰州', homeTierLabel: '老小区', inTrip: false,
      journeyPhase: 'home', journeyCity: '', isSleeping: false, activeItemBuffs: [],
      effectivePassives: { decayRelief: 0, loadRelief: 0, knowledgeEfficiency: 0, craftQualityBonus: 0 },
      ownCash: 100, allowanceCash: 0, totalCash: 100, noticeBoard: [],
      articles: [{ id: 'a1', title: 'T', dateKey: '2026-12-10', summary: 'S', body: 'B' }],
    });
    assert.equal(v2.artifactsGallery.articles.length, 1);

    // 面板渲染 articles、打开 ArtifactViewerModal 并阅读正文
    const snap = await world.panelInvoke('growth', 'snapshot', []);
    assert.equal(snap.uiV2.artifactsGallery.articles.some((a) => a.id === 'art_diary'), true);
    const { doc } = makeDom();
    globalThis.document = doc;
    globalThis.window = { document: doc };
    const panelMod = await import(`../web/panel-3.17.1-cdcaefce3fb7.js?dlc2=${Date.now()}`);
    const panels = panelMod.default.panels;
    const invokeWorld = (method, args) => world.panelInvoke('growth', method, args ?? []);
    const growthRoot = doc.createElement('div');
    await panels.growth.mount({ root: growthRoot, language: 'zh', invoke: invokeWorld, timeout: () => 0 });
    assert.match(growthRoot.textContent, /阳台手记/);
    assert.match(growthRoot.textContent, /2026-12-10/);
    const readBtn = findAll(growthRoot, (n) => n.tagName === 'BUTTON' && n.textContent === '阅读全文')[0];
    assert.ok(readBtn, '应渲染文章卡片与阅读全文按钮');
    readBtn.click();
    await new Promise((r) => setTimeout(r, 15));
    let modal = findOne(growthRoot, (n) => n.attrs?.['data-modal-viewer'] === '1');
    assert.ok(modal);
    assert.equal(modal.hidden, false);
    assert.match(modal.textContent, /第一段正文/);
    assert.match(modal.textContent, /第二段正文/);
    const closeBtn = findAll(modal, (n) => n.tagName === 'BUTTON' && n.textContent.includes('关闭'))[0];
    assert.ok(closeBtn);
    closeBtn.click();
    assert.equal(modal.hidden, true);

    // 文件缺失/RPC 失败：弹窗内展示可恢复错误提示与重试按钮，不白屏
    writeArtifact(dir, { id: 'art_retry', title: '会恢复的作品', dateKey: '2026-12-11', summary: '重试测试', body: '旧正文。' });
    const snap2 = await world.panelInvoke('growth', 'snapshot', []);
    assert.equal(snap2.uiV2.artifactsGallery.articles.some((a) => a.id === 'art_retry'), true);
    unlinkSync(join(dir, 'life-artifacts', 'art_retry.md'));
    const retryRoot = doc.createElement('div');
    await panels.growth.mount({
      root: retryRoot, language: 'zh',
      invoke: (method, args) => (method === 'snapshot'
        ? Promise.resolve(snap2)
        : world.panelInvoke('growth', method, args ?? [])),
      timeout: () => 0,
    });
    const retryCard = findAll(retryRoot, (n) => n.attrs?.['data-artifact-id'] === 'art_retry')[0];
    assert.ok(retryCard);
    const retryCardBtn = findAll(retryCard, (n) => n.tagName === 'BUTTON' && n.textContent === '阅读全文')[0];
    assert.ok(retryCardBtn);
    retryCardBtn.click();
    await new Promise((r) => setTimeout(r, 15));
    modal = findOne(retryRoot, (n) => n.attrs?.['data-modal-viewer'] === '1');
    assert.equal(modal.hidden, false);
    assert.match(modal.textContent, /作品读取失败/);
    const retryBtn = findAll(modal, (n) => n.tagName === 'BUTTON' && n.textContent === '重试')[0];
    assert.ok(retryBtn, '失败态必须提供重试按钮');
    writeArtifact(dir, { id: 'art_retry', title: '会恢复的作品', dateKey: '2026-12-11', summary: '重试测试', body: '恢复后的正文。' });
    retryBtn.click();
    await new Promise((r) => setTimeout(r, 15));
    assert.match(modal.textContent, /恢复后的正文/);
    assert.equal(findAll(modal, (n) => n.attrs?.['data-artifact-error'] === '1')[0].hidden, true);
    assert.ok(findAll(modal, (n) => n.tagName === 'BUTTON' && n.textContent.includes('关闭')).length >= 1);

    // home_room_extra 只读卡片渲染验证
    world.state.money.ownCash = 1000;
    world.state.money.cash = 1000;
    await world.tools().find((t) => t.name === 'life_pet_manage').handler({ action: 'adopt', breed: 'orange_cat', name: '小橘' });
    const homeRoot = doc.createElement('div');
    await panels.home.mount({
      root: homeRoot, language: 'zh',
      invoke: (method, args) => world.panelInvoke('home', method, args ?? []),
      timeout: () => 0,
    });
    const slotEl = findAll(homeRoot, (n) => n.attrs?.['data-mod-slot'] === 'home_room_extra')[0];
    assert.ok(slotEl);
    assert.match(slotEl.textContent, /居家宠物角/);
    assert.match(slotEl.textContent, /小橘/);
    assert.equal(slotEl.textContent.includes('芦花塘'), false);
    await world.stop();
  } finally {
    globalThis.document = prevDoc;
    globalThis.window = prevWin;
    cleanupDir(dir);
  }
});
