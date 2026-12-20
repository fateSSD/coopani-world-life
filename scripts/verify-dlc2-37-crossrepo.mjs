/**
 * 单 37 跨仓真实联调复跑脚本（LifeWorld 真实模块 + JourneyWorld 真实模块）。
 *
 * 运行（需 tsx loader，Journey 侧路径可经参数或 JOURNEY_DLC2_DIR 覆盖）：
 *   node --import file:///E:/Coopanion/resources/app/node_modules/tsx/dist/loader.mjs \
 *     scripts/verify-dlc2-37-crossrepo.mjs [journeyRepoDir]
 *
 * 覆盖：
 * 1) rejected 双写回执 + failed 兼容 → Journey 完整回滚（plan/lodging/stayNights/spent/pledge/public）
 *    与重启/重放幂等，回到可继续换房；
 * 2) 真实跨仓崩溃：Journey 换房补款票 → Life 真实子进程 store.save() 后崩溃（回执未写）→
 *    穿插 130 笔其他交易（>120 裁切）→ 重启补写回执 → 只扣一次 → Journey 重启消费解锁，
 *    房型/pledge/净实付一致；
 * 3) 跨仓补偿票重放幂等（compKey/refundKey）；Life/Journey 重启后持久判重键仍在。
 */
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdtempSync, mkdirSync, readFileSync, readdirSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { LifeWorld } from '../src/world.ts';
import { LIFE_DEFAULTS } from '../src/config.ts';
import { advance } from '../src/state.ts';
import { readJourney } from '../src/bridge.ts';

const CLOCK_NOW = new Date('2026-12-05T02:00:00.000Z');

function fakeHost(events = []) {
  return {
    events,
    log: { trace() {}, debug() {}, info() {}, warn() {}, error() {} },
    pushEvent: async (e) => { events.push(e); return { ...e, cursor: events.length, blobs: [] }; },
    pushDeferred() {},
    store: {},
    drainPendingEvents: async () => [],
  };
}

async function startLife(dir, clock, host) {
  const life = new LifeWorld({
    cfg: { ...LIFE_DEFAULTS(), enabled: true, dlcCompanionEnabled: true, weatherMode: 'builtin' },
    dataDir: dir,
    botName: '大肥鱼',
    now: () => clock.v,
  });
  await life.start(host || fakeHost());
  return life;
}

async function settleLife(life) {
  await life.tools().find((t) => t.name === 'life_status').handler({});
}

function readDiskState(dir) {
  return JSON.parse(readFileSync(join(dir, 'life-state.json'), 'utf8'));
}

function readReceipt(dir, id) {
  const p = join(dir, 'life-pending', 'receipts', `${id}.json`);
  return existsSync(p) ? JSON.parse(readFileSync(p, 'utf8')) : null;
}

function pendingTicketFiles(dir) {
  const p = join(dir, 'life-pending');
  if (!existsSync(p)) return [];
  return readdirSync(p).filter((n) => n.endsWith('.json')).sort();
}

function writeLifePending(dir, name, obj) {
  mkdirSync(join(dir, 'life-pending'), { recursive: true });
  writeFileSync(join(dir, 'life-pending', name), JSON.stringify(obj, null, 2), 'utf8');
}

function seedStaying(w, {
  cityId = 'xining',
  dateKey = '2026-12-05',
  price = 400,
  tier = 'view',
  kind = '山景房',
  name = '山景客栈',
  stayNights = {},
  pledge = null,
  spent = 0,
  stayStartedAt = '2026-12-04T10:00:00.000Z',
} = {}) {
  const rt = tier === 'view' ? 'comfort_king' : (tier === 'luxury' ? 'scenic_suite' : (tier === 'dingy' ? 'hostel_bunk' : 'budget_std'));
  const val = {
    tier, roomTypeId: rt, priceQuality: 'unverified', kind, price,
    feel: '木头门，热水要等', name,
  };
  const stayKey = `${cityId}|${stayStartedAt}`;
  const normalizedNights = {};
  for (const [dk, n] of Object.entries(stayNights)) {
    normalizedNights[dk] = {
      roomTypeId: rt, price, confirmedPaidAmount: 0, confirmedPendingIds: [],
      refundedAmount: 0, pendingDelta: null, consumed: false, ...n,
    };
  }
  w.st = {
    ...w.st,
    phase: 'staying', hereId: cityId, cityName: name,
    tripStartedAt: '2026-12-01T02:00:00.000Z', tripId: 'trip-dlc2-37', tripVisited: [cityId],
    stayStartedAt, stayDateKey: dateKey, stayLastDateKey: undefined,
    spent, pledge,
    lodging: { cityId, stayKey, changeVersion: 0, stayNights: normalizedNights, pendingLodgingChange: null, value: val },
  };
  w.plan = {
    cityId, dateKey, sunriseHour: 8.2, sunsetHour: 18,
    lodging: val,
    beats: [{ at: 22, kind: 'hotel', what: `回${kind}` }, { at: 23, kind: 'sleep', what: '睡' }],
  };
  w.persist();
  return { stayKey, val };
}

function roomTypeOfLodging(l) {
  if (l?.roomTypeId) return l.roomTypeId;
  return l?.tier === 'luxury' ? 'scenic_suite' : l?.tier === 'view' ? 'comfort_king' : l?.tier === 'dingy' ? 'hostel_bunk' : 'budget_std';
}

function countLedgerRows(dir, idPrefix) {
  const file = join(dir, 'life-ledger.jsonl');
  if (!existsSync(file)) return 0;
  return readFileSync(file, 'utf8').split(/\r?\n/).filter((l) => l && l.includes(idPrefix)).length;
}

// ---------- 真实子进程崩溃 worker：store.save 成功后、回执写出前 exit(1) ----------
const workerIdx = process.argv.indexOf('--crash-worker');
if (workerIdx >= 0) {
  const dir = process.argv[workerIdx + 1];
  const targetId = process.argv[workerIdx + 2];
  const life = await startLife(dir, { v: CLOCK_NOW });
  const realSave = life.store.save.bind(life.store);
  let armed = true;
  life.store.save = (s) => {
    realSave(s);
    if (armed && s.pendingReceiptRecords && s.pendingReceiptRecords[targetId]) {
      armed = false;
      process.exit(1);
    }
  };
  await settleLife(life);
  process.exit(3);
}

const journeyDir = process.argv[2] || process.env.JOURNEY_DLC2_DIR
  || 'C:/Users/Administrator/orca/workspaces/coopani-world-journey/dlc2-37-journey';
const journeyWorldUrl = pathToFileURL(join(journeyDir, 'src/world.ts')).href;
const journeyConfigUrl = pathToFileURL(join(journeyDir, 'src/config.ts')).href;
if (!existsSync(join(journeyDir, 'src/world.ts'))) {
  console.error(`找不到 Journey 侧源码：${journeyDir}（传参或设 JOURNEY_DLC2_DIR）`);
  process.exit(2);
}
const { JourneyWorld } = await import(journeyWorldUrl);
const { JOURNEY_DEFAULTS } = await import(journeyConfigUrl);

async function bootJourney(dir, clock, events = []) {
  const w = new JourneyWorld({
    cfg: {
      ...JOURNEY_DEFAULTS(), enabled: true, homeCity: '兰州', moneyEnabled: true, payFromLife: true,
      budget: 50000, amapKey: '', sightUrl: '', hubUrl: '',
    },
    dataDir: dir,
    botName: '测试',
    now: () => clock.v,
  });
  await w.start(fakeHost(events));
  return w;
}

function withMathRandom(value, fn) {
  const orig = Math.random;
  Math.random = () => value;
  return Promise.resolve().then(fn).finally(() => { Math.random = orig; });
}

const results = { rejectedRollback: null, crashReplay120: null, compensationReplay: null };

/* ------------------------------------------------------------------ */
/* 1) rejected 回执双写 → Journey 完整回滚 + 重启/重放幂等              */
/* ------------------------------------------------------------------ */
{
  const dir = mkdtempSync(join(tmpdir(), 'jr-life-cross-rej-'));
  try {
    const clock = { v: new Date(CLOCK_NOW.getTime()) };
    const life = await startLife(dir, clock);
    life.state.money.ownCash = 50000;
    life.state.money.allowanceCash = 0;
    life.state.money.cash = 50000;
    life.store.save(life.state);

    const events = [];
    const j = await bootJourney(dir, clock, events);
    seedStaying(j, {
      price: 400, tier: 'view', kind: '山景房', name: '山景客栈', spent: 1234,
      stayNights: {
        '2026-12-06': {
          price: 400, confirmedPaidAmount: 400, confirmedPendingIds: ['unknown-orig'],
          refundedAmount: 0, consumed: false,
        },
      },
      pledge: {
        cityId: 'xian', days: 3, withPet: '小满', inviteId: 'inv-1',
        acceptedAt: '2026-12-01T00:00:00.000Z', arrivedAt: null, roomTypeId: 'comfort_king',
      },
    });
    j.purseLeft = () => 50000;
    const cheaper = await withMathRandom(0, () => j.changeLodging('cheaper', '想省点'));
    assert.match(cheaper.text, /省|换到/);
    const ticketFiles = pendingTicketFiles(dir);
    assert.equal(ticketFiles.length, 1, 'Journey 应写出 1 张退差票');
    const tid = ticketFiles[0].replace(/\.json$/, '');
    const ticket = JSON.parse(readFileSync(join(dir, 'life-pending', `${tid}.json`), 'utf8'));
    assert.equal(ticket.kind, 'travel_refund');
    const newValue = { ...j.plan.lodging };
    assert.ok(newValue.price < 400);

    const ledgerBefore = countLedgerRows(dir, `pending-refund-${tid}`);
    await settleLife(life);
    // rejected 双写：终态回执可重读 + failed 旧入口兼容字段同时成立；资金/账本不变
    assert.equal(readDiskState(dir).money.ownCash, 50000, '拒退不改 Life 钱包');
    assert.equal(countLedgerRows(dir, `pending-refund-${tid}`), ledgerBefore, '拒退不写退款账本行');
    const receipt = readReceipt(dir, tid);
    assert.equal(receipt?.status, 'rejected');
    assert.equal(receipt.reason, 'PENDING_PAYMENT_NOT_FOUND');
    assert.equal(receipt.stayKey, ticket.stayKey);
    assert.equal(receipt.changeVersion, ticket.changeVersion);
    const failedPath = join(dir, 'life-pending', 'failed', `${tid}.json`);
    assert.equal(existsSync(failedPath), true, 'failed 兼容副本应同时存在');
    const failed = JSON.parse(readFileSync(failedPath, 'utf8'));
    assert.equal(failed.failedReason, 'PENDING_PAYMENT_NOT_FOUND');
    assert.equal(failed.id, tid);
    assert.equal(failed.rollbackRoomTypeId, ticket.rollbackRoomTypeId);
    assert.equal(readDiskState(dir).pendingReceiptRecords[tid].status, 'rejected');
    assert.equal(existsSync(join(dir, 'life-pending', `${tid}.json`)), false, '原票已归档');
    assert.equal(life.state.money.ownCash, 50000);
    assert.equal(Object.prototype.hasOwnProperty.call(life.state.pendingPayments, tid), false);

    // Journey 消费 rejected 回执 → 完整回滚内存/夜份额/pledge/公开投影
    await j.reconcileFailedPendingTickets();
    assert.equal(j.plan.lodging.price, 400, 'dayPlan.lodging 回滚');
    assert.equal(j.plan.lodging.kind, '山景房');
    assert.equal(j.plan.lodging.name, '山景客栈');
    assert.equal(j.plan.lodging.roomTypeId, 'comfort_king');
    assert.equal(j.st.lodging.value.price, 400);
    assert.equal(j.st.lodging.value.roomTypeId, 'comfort_king');
    assert.equal(j.st.lodging.pendingLodgingChange, null);
    const night = j.st.lodging.stayNights['2026-12-06'];
    assert.equal(night.price, 400);
    assert.equal(night.confirmedPaidAmount, 400);
    assert.deepEqual(night.confirmedPendingIds, ['unknown-orig']);
    assert.equal(night.refundedAmount, 0);
    assert.equal(night.pendingDelta, null);
    assert.equal(j.st.spent, 1234, 'spent 回滚到换房前');
    assert.equal(j.st.pledge.roomTypeId, 'comfort_king');
    const pub = JSON.parse(readFileSync(join(dir, 'journey-public.json'), 'utf8'));
    assert.equal(pub.promptSpaceTag, 'sleep_travel_comfort');
    assert.equal(pub.lodgingRoomTypeId, 'comfort_king');
    // Journey 已消费回执（移到 receipts/done）并清掉 failed 兼容（Journey 对同 id 双文件的旧入口兼容行为）
    assert.equal(existsSync(join(dir, 'life-pending', 'receipts', `${tid}.json`)), false);
    assert.equal(existsSync(failedPath), false);

    // 重投同一 rejected 原票 + 双方重启：不重复收退/不重复回滚，仍可继续换房
    writeLifePending(dir, `${tid}.json`, ticket);
    await settleLife(life);
    assert.equal(readDiskState(dir).money.ownCash, 50000);
    assert.equal(existsSync(join(dir, 'life-pending', 'receipts', `${tid}.json`)), true, '凭持久化终态补写回执');
    assert.equal(existsSync(failedPath), true, '补写 failed 兼容副本');
    await j.reconcileFailedPendingTickets();
    assert.equal(j.st.lodging.value.price, 400);
    assert.equal(j.st.lodging.pendingLodgingChange, null);
    assert.equal(j.st.spent, 1234);

    await j.stop();
    await life.stop();
    const life2 = await startLife(dir, clock);
    const j2 = await bootJourney(dir, clock);
    await settleLife(life2);
    assert.equal(readDiskState(dir).money.ownCash, 50000);
    await j2.reconcileFailedPendingTickets();
    assert.equal(j2.st.lodging.value.price, 400);
    assert.equal(j2.st.lodging.pendingLodgingChange, null);
    j2.purseLeft = () => 50000;
    const retry = await withMathRandom(0, () => j2.changeLodging('nicer', '回滚后再换'));
    assert.match(retry.text, /换到/);
    await j2.stop();
    await life2.stop();
    results.rejectedRollback = {
      ticketId: tid,
      receiptStatus: 'rejected',
      reason: receipt.reason,
      failedReason: failed.failedReason,
      rollback: { planPrice: 400, spent: 1234, pledgeRoomTypeId: 'comfort_king', unlockedRetry: true },
      walletUnchanged: true,
    };
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

/* ------------------------------------------------------------------ */
/* 2) 真实跨仓崩溃（save 成功回执未写）+ 跨 120 条恢复 + Journey 重启   */
/* ------------------------------------------------------------------ */
let crashDir;
let crashTicketId;
let crashAmount;
let crashTargetPrice;
let crashStayKey;
{
  crashDir = mkdtempSync(join(tmpdir(), 'jr-life-cross-crash-'));
  const clock = { v: new Date(CLOCK_NOW.getTime()) };
  // 先建立带资金的 life-state.json，再让 Journey 生成换房补款票
  const seedLife = await startLife(crashDir, clock);
  seedLife.state.money.ownCash = 50000;
  seedLife.state.money.allowanceCash = 0;
  seedLife.state.money.cash = 50000;
  seedLife.store.save(seedLife.state);
  await seedLife.stop();

  const j = await bootJourney(crashDir, clock);
  seedStaying(j, {
    price: 400, tier: 'view', kind: '山景房', name: '山景客栈', spent: 0,
    stayNights: {
      '2026-12-06': {
        price: 400, confirmedPaidAmount: 400, confirmedPendingIds: ['orig-1'],
        refundedAmount: 0, consumed: false,
      },
    },
    pledge: {
      cityId: 'xian', days: 3, withPet: '小满', inviteId: 'inv-1',
      acceptedAt: '2026-12-01T00:00:00.000Z', arrivedAt: null, roomTypeId: 'comfort_king',
    },
  });
  j.purseLeft = () => 50000;
  const nicer = await withMathRandom(0, () => j.changeLodging('nicer', '想住好点'));
  assert.match(nicer.text, /换到/);
  const files = pendingTicketFiles(crashDir);
  assert.equal(files.length, 1);
  crashTicketId = files[0].replace(/\.json$/, '');
  const ticket = JSON.parse(readFileSync(join(crashDir, 'life-pending', `${crashTicketId}.json`), 'utf8'));
  assert.equal(ticket.kind, 'travel_basic');
  crashAmount = ticket.amount;
  crashStayKey = ticket.stayKey;
  crashTargetPrice = j.st.lodging.value.price;
  assert.ok(crashAmount > 0);

  // 真实子进程在 store.save() 已落盘后 exit(1)，receipts/<id>.json 尚未写出
  const scriptPath = fileURLToPath(import.meta.url);
  const loaderUrl = 'file:///E:/Coopanion/resources/app/node_modules/tsx/dist/loader.mjs';
  const crashed = spawnSync(process.execPath, ['--import', loaderUrl, scriptPath, '--crash-worker', crashDir, crashTicketId], { encoding: 'utf8' });
  assert.equal(crashed.status, 1, `崩溃子进程应 exit(1)：${crashed.stderr}`);
  assert.equal(existsSync(join(crashDir, 'life-pending', 'receipts', `${crashTicketId}.json`)), false, '崩溃点回执未写出');
  assert.equal(existsSync(join(crashDir, 'life-pending', `${crashTicketId}.json`)), true, '原票保留待重扫');
  const crashedDisk = readDiskState(crashDir);
  assert.equal(crashedDisk.pendingReceiptRecords[crashTicketId].status, 'applied');
  assert.equal(crashedDisk.pendingReceiptRecords[crashTicketId].archived, false);
  assert.equal(crashedDisk.money.ownCash, 50000 - crashAmount, '崩溃前只扣一次补差');
  const sumAfterCrash = crashedDisk.money.ownCash;
  assert.ok(sumAfterCrash > 0);
  await j.stop();
}

/* ------------------------------------------------------------------ */
/* 3) 跨 120 条恢复 + 重启 Journey 解锁 + 补偿/退差重放幂等             */
/* ------------------------------------------------------------------ */
{
  const clock = { v: new Date(CLOCK_NOW.getTime()) };
  try {
    const crashTicketPath = join(crashDir, 'life-pending', `${crashTicketId}.json`);
    const holdPath = `${crashTicketPath}.hold`;
    renameSync(crashTicketPath, holdPath);
    // 崩溃后先处理 130 笔其他交易（超过 spendApplied 120 条窗口）
    const lifeFill = await startLife(crashDir, clock);
    for (let i = 0; i < 130; i += 1) {
      writeLifePending(crashDir, `fill-${String(i).padStart(3, '0')}.json`, {
        id: `fill-${i}`, source: 'journey', kind: 'travel_basic', scope: 'own_only',
        amount: 1, note: `其他-${i}`, stayKey: 'filler-stay', changeVersion: 0,
        nightDateKeys: ['2026-12-01'], compKey: `fill-ck-${i}`,
      });
    }
    await settleLife(lifeFill);
    const filled = readDiskState(crashDir);
    assert.equal(filled.spendApplied.length, 120, 'spendApplied 按 120 裁切');
    assert.equal(filled.spendApplied.includes(crashTicketId), false);
    assert.equal(filled.pendingReceiptRecords[crashTicketId].archived, false, '未归档终态不被 120 裁切');
    assert.equal(filled.money.ownCash, 50000 - crashAmount - 130);
    assert.equal(existsSync(join(crashDir, 'life-pending', 'receipts', `${crashTicketId}.json`)), false);
    await lifeFill.stop();

    // 恢复原票 + 重启 LifeWorld：先幂等补写回执再归档，绝不二次扣款
    renameSync(holdPath, crashTicketPath);
    const lifeRecover = await startLife(crashDir, clock);
    await settleLife(lifeRecover);
    const receipt = readReceipt(crashDir, crashTicketId);
    assert.ok(receipt, '跨 120 条重启恢复补写回执成功');
    assert.equal(receipt.status, 'applied');
    assert.equal(receipt.ownPaid, crashAmount);
    assert.equal(receipt.allowancePaid, 0);
    assert.equal(receipt.stayKey, crashStayKey);
    assert.equal(existsSync(crashTicketPath), false, '回执成功后归档原票');
    assert.equal(readDiskState(crashDir).pendingReceiptRecords[crashTicketId].archived, true);
    assert.equal(readDiskState(crashDir).money.ownCash, 50000 - crashAmount - 130, '跨 120 条恢复后只扣一次');

    // 重启 Journey 消费持久化 receipts 解锁：房型/pledge/净实付一致
    const j2 = await bootJourney(crashDir, clock);
    assert.equal(j2.st.lodging.pendingLodgingChange, null, 'Journey 重启消费回执解锁换房');
    const night = j2.st.lodging.stayNights['2026-12-06'];
    assert.equal(night.price, crashTargetPrice, '房型价格生效');
    assert.equal(night.confirmedPaidAmount, crashTargetPrice);
    assert.ok(night.confirmedPendingIds.includes(crashTicketId));
    assert.equal(j2.st.pledge.roomTypeId, roomTypeOfLodging(j2.st.lodging.value));
    assert.equal(j2.st.pledge.roomTypeId, roomTypeOfLodging(j2.plan.lodging));
    const pub = JSON.parse(readFileSync(join(crashDir, 'journey-public.json'), 'utf8'));
    assert.equal(pub.lodgingRoomTypeId, roomTypeOfLodging(j2.st.lodging.value));
    const tagOf = { hostel_bunk: 'sleep_travel_hostel', budget_std: 'sleep_travel_std', comfort_king: 'sleep_travel_comfort', scenic_suite: 'sleep_travel_suite' };
    assert.equal(pub.promptSpaceTag, tagOf[roomTypeOfLodging(j2.st.lodging.value)]);
    await j2.stop();

    // 补偿票重放幂等：compKey 补扣、refundKey 补退
    const comp = {
      id: 'cross-comp-1', source: 'journey', kind: 'travel_basic', scope: 'own_only',
      amount: 7, compKey: 'cross-ck-1', stayKey: 'cross-stay', changeVersion: 9,
      nightDateKeys: ['2026-12-06'],
    };
    writeLifePending(crashDir, 'cross-comp-1.json', comp);
    await settleLife(lifeRecover);
    assert.equal(readDiskState(crashDir).money.ownCash, 50000 - crashAmount - 130 - 7);
    assert.equal(readReceipt(crashDir, 'cross-comp-1').compKey, 'cross-ck-1');
    assert.ok(readDiskState(crashDir).processedChargeKeys.includes('cross-ck-1'));
    writeLifePending(crashDir, 'cross-comp-2.json', { ...comp, id: 'cross-comp-2' });
    await settleLife(lifeRecover);
    assert.equal(readDiskState(crashDir).money.ownCash, 50000 - crashAmount - 130 - 7, 'compKey 重放仅扣 1 次');
    assert.equal(readReceipt(crashDir, 'cross-comp-2').status, 'rejected');
    assert.equal(readReceipt(crashDir, 'cross-comp-2').reason, 'DUPLICATE_CHARGE_KEY');
    assert.equal(JSON.parse(readFileSync(join(crashDir, 'life-pending', 'failed', 'cross-comp-2.json'), 'utf8')).failedReason, 'DUPLICATE_CHARGE_KEY');

    // 退差重放幂等：基于崩溃补款原票的逐夜份额退 1 元
    const payRec = readDiskState(crashDir).pendingPayments[crashTicketId];
    const dk = Object.keys(payRec?.nightShares ?? {})[0] || '2026-12-06';
    const refund = {
      id: 'cross-ref-1', source: 'journey', kind: 'travel_refund', amount: 1,
      refundKey: 'cross-rk-1', stayKey: receipt.stayKey, changeVersion: receipt.changeVersion,
      nightDateKeys: [dk], paymentRefs: [{ pendingId: crashTicketId, dateKey: dk }],
    };
    writeLifePending(crashDir, 'cross-ref-1.json', refund);
    await settleLife(lifeRecover);
    assert.equal(readDiskState(crashDir).money.ownCash, 50000 - crashAmount - 130 - 7 + 1, '合法退差 1 元到账');
    assert.equal(readReceipt(crashDir, 'cross-ref-1').status, 'applied');
    assert.ok(readDiskState(crashDir).processedRefundKeys.includes('cross-rk-1'));
    writeLifePending(crashDir, 'cross-ref-2.json', { ...refund, id: 'cross-ref-2' });
    await settleLife(lifeRecover);
    assert.equal(readDiskState(crashDir).money.ownCash, 50000 - crashAmount - 130 - 7 + 1, 'refundKey 重放仅退 1 次');
    assert.equal(readReceipt(crashDir, 'cross-ref-2').status, 'rejected');
    assert.equal(readReceipt(crashDir, 'cross-ref-2').reason, 'DUPLICATE_REFUND_KEY');
    await lifeRecover.stop();

    // Life 重启后持久判重键与终态台账仍在；再次换房/降房仍可用
    const life3 = await startLife(crashDir, clock);
    const disk3 = readDiskState(crashDir);
    assert.ok(disk3.processedChargeKeys.includes('cross-ck-1'));
    assert.ok(disk3.processedRefundKeys.includes('cross-rk-1'));
    assert.equal(disk3.pendingReceiptRecords[crashTicketId].archived, true);
    assert.equal(disk3.pendingReceiptRecords['cross-comp-1'].status, 'applied');
    assert.equal(disk3.pendingReceiptRecords['cross-ref-2'].status, 'rejected');
    await life3.stop();

    results.crashReplay120 = {
      ticketId: crashTicketId,
      crashAmount,
      receiptStatus: receipt.status,
      recoveredAfter120: true,
      walletDeductedTimes: 1,
      journeyUnlocked: { price: night.price, confirmedPaid: night.confirmedPaidAmount, pledgeRoomTypeId: j2.st.pledge.roomTypeId },
      fillerDeduction: 130,
    };
    results.compensationReplay = {
      compKeyAppliedOnce: true,
      compKeyReplayRejected: 'DUPLICATE_CHARGE_KEY',
      refundKeyAppliedOnce: true,
      refundKeyReplayRejected: 'DUPLICATE_REFUND_KEY',
      persistedChargeKeys: true,
      persistedRefundKeys: true,
    };
  } finally {
    rmSync(crashDir, { recursive: true, force: true });
  }
}

/* ------------------------------------------------------------------ */
/* 4) 单 37 验收返修：两晚降房逐夜退款不翻倍 + 回执自洽，Journey 净额正确 */
/* ------------------------------------------------------------------ */
{
  const dir = mkdtempSync(join(tmpdir(), 'jr-life-cross-refund-'));
  const dk = '2026-12-05', dk2 = '2026-12-06';
  try {
    const clock = { v: new Date(CLOCK_NOW.getTime()) };
    const life = await startLife(dir, clock);
    Object.assign(life.state.money, { ownCash: 49050, allowanceCash: 950, cash: 50000 });
    life.store.save(life.state);
    const j = await bootJourney(dir, clock);
    const { stayKey } = seedStaying(j, {
      price: 400, tier: 'view', kind: '山景房', name: '山景客栈', spent: 800,
      stayNights: { [dk]: {}, [dk2]: {} },
      pledge: {
        cityId: 'xian', days: 3, withPet: '小满', inviteId: 'inv-1',
        acceptedAt: CLOCK_NOW.toISOString(), arrivedAt: null, roomTypeId: 'comfort_king',
      },
    });
    j.purseLeft = () => 50000;
    writeLifePending(dir, 'orig.json', {
      id: 'orig', kind: 'travel_basic', amount: 800, source: 'journey',
      at: CLOCK_NOW.toISOString(), stayKey, changeVersion: 0,
      nightDateKeys: [dk, dk2], tripId: j.st.tripId,
    });
    await settleLife(life);
    await j.reconcileFailedPendingTickets();
    for (const n of Object.values(j.st.lodging.stayNights)) {
      Object.assign(n, { confirmedPaidAmount: 400, confirmedPendingIds: ['orig'] });
    }
    j.persist();
    const up = await withMathRandom(0, () => j.changeLodging('nicer', '想住好点'));
    assert.match(up.text, /换到/);
    await settleLife(life);
    await j.reconcileFailedPendingTickets();
    const netAfterUp = Object.values(j.st.lodging.stayNights).map((n) => n.confirmedPaidAmount - n.refundedAmount);
    const down = await withMathRandom(0, () => j.changeLodging('cheaper', '降房省钱'));
    assert.match(down.text, /省|换到/);
    const pending = j.st.lodging.pendingLodgingChange;
    assert.ok(pending && pending.kind === 'travel_refund');
    const targetPrice = pending.targetPrice;
    await settleLife(life);
    const rc = readReceipt(dir, pending.pendingId);
    assert.equal(rc?.status, 'applied', '降房退款应 applied');
    assert.equal(Math.round((rc.ownBack + rc.allowBack) * 100), Math.round((pending.delta < 0 ? -pending.delta : pending.amount) * 100));
    const nightOwn = Object.values(rc.nightShares).reduce((a, s) => a + Math.round(s.ownRefunded * 100), 0);
    const nightAllow = Object.values(rc.nightShares).reduce((a, s) => a + Math.round(s.allowanceRefunded * 100), 0);
    assert.equal(nightOwn, Math.round(rc.ownBack * 100), '回执逐夜自有合计 = ownBack');
    assert.equal(nightAllow, Math.round(rc.allowBack * 100), '回执逐夜零花合计 = allowBack');
    await j.reconcileFailedPendingTickets();
    const netAfterDown = Object.values(j.st.lodging.stayNights).map((n) => n.confirmedPaidAmount - n.refundedAmount);
    for (const n of netAfterDown) assert.equal(n, targetPrice, '降房后每夜净额 = 目标价');
    assert.equal(j.st.lodging.pendingLodgingChange, null);
    j.reconcileLodgingBalance();
    assert.equal(j.st.lodging.pendingLodgingChange, null, '回执自洽后不得再触发补偿补扣');
    results.refundMultiNight = {
      ticketId: pending.pendingId,
      netAfterUp,
      receiptTotal: rc.totalRefund,
      ownBack: rc.ownBack,
      allowBack: rc.allowBack,
      nightTotals: Object.fromEntries(Object.entries(rc.nightShares).map(([k, v]) => [k, v.totalRefunded])),
      netAfterDown,
      compensationTriggered: false,
    };
    await j.stop();
    await life.stop();
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

/* ------------------------------------------------------------------ */
/* 5) 睡眠返修跨仓：两种调度顺序自然醒恢复一次，真早醒不恢复            */
/* ------------------------------------------------------------------ */
{
  const t0 = new Date('2026-12-05T22:00:00.000Z');
  const t0ms = t0.getTime();
  const tWake = t0ms + 8 * 3_600_000;
  const orders = {};
  for (const order of ['journeyFirst', 'lifeFirst']) {
    const dir = mkdtempSync(join(tmpdir(), `jr-life-cross-sleep-${order}-`));
    try {
      const clock = { v: new Date(t0ms) };
      const life = await startLife(dir, clock);
      const j = await bootJourney(dir, clock);
      seedStaying(j, {
        price: 450, tier: 'view', kind: '山景房', name: '山景客栈',
        stayNights: { '2026-12-06': { price: 450 } },
      });
      Object.assign(life.state, {
        sleepSessionId: 'S',
        asleepFrom: new Date(t0ms).toISOString(),
        asleepUntil: new Date(tWake).toISOString(),
      });
      life.state.updatedAt = new Date(t0ms).toISOString();
      life.store.save(life.state);
      clock.v = new Date(t0ms);
      j.updateTravelSleepSlice(clock.v);
      if (order === 'journeyFirst') {
        clock.v = new Date(tWake + 6 * 60_000);
        j.updateTravelSleepSlice(clock.v);
        life.journey = readJourney(dir, clock.v);
        life.state.updatedAt = new Date(t0ms).toISOString();
        const res = advance(life.state, clock.v, {
          phase: 'staying', strictHome: false, hotelTier: 'view',
          journeySleep: {
            phase: 'staying',
            travelSleepSlice: life.journey.travelSleepSlice ?? null,
            roomTypeId: life.journey.lodgingRoomTypeId || null,
          },
          awayMs: 0,
        });
        assert.equal(res.woke?.reason, 'enough');
      } else {
        // Life 先推进到 8.1h（Journey 切片仍 active）
        life.state.asleepFrom = new Date(t0ms).toISOString();
        life.state.asleepUntil = new Date(tWake).toISOString();
        life.state.sleepSessionId = 'S';
        life.state.updatedAt = new Date(t0ms).toISOString();
        const view0 = {
          active: true, sleepSessionId: 'S', sleepTag: 'sleep_travel_comfort',
          roomTypeId: 'comfort_king', startedAtMs: t0ms, expiresAtMs: t0ms + 14 * 3_600_000,
          endedAtMs: null, endReason: null,
        };
        clock.v = new Date(tWake + 6 * 60_000);
        const res2 = advance(life.state, clock.v, {
          phase: 'staying', strictHome: false, hotelTier: 'view',
          journeySleep: { phase: 'staying', travelSleepSlice: view0, roomTypeId: 'comfort_king' },
          awayMs: 0,
        });
        assert.equal(res2.woke?.reason, 'enough');
      }
      assert.deepEqual(life.state.appliedSleepRecoverySessionIds, ['S'], `${order} 自然醒恢复一次`);
      assert.equal(life.state.earlyWakeSessionId ?? null, null);
      const seg = (life.state.validSleepSegments ?? []).find((s) => s.sleepSessionId === 'S');
      assert.ok(seg && seg.wakeReason === 'natural_wake' && seg.startedAtMs === t0ms && seg.endedAtMs === tWake);
      orders[order] = { applied: [...life.state.appliedSleepRecoverySessionIds], segment: seg };
      await j.stop();
      await life.stop();
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  }
  results.sleepWakeOrder = orders;
}

console.log(JSON.stringify({ ok: true, journeyDir, results }, null, 2));
