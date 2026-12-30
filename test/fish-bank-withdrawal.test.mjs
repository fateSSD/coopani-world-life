import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { syncBuiltinESMExports } from 'node:module';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { LifeWorld, LIFE_DEFAULTS } from '../src/index.ts';
import { normPendingReceiptRecords } from '../src/pending-receipts.ts';

// 原型取自 cortico-world-fish-bank@1.0.0 的 createLifeAdapter.adjust 和 BankEngine.withdrawDemand。
function withdrawal(serial, amount = 501.35, age = 20_000) {
  const issued = Date.now() - age;
  const id = 'wdr-' + issued.toString(36) + '-' + serial.toString(16).padStart(6, '0');
  return {
    id, file: id + '.json',
    ticket: { id, source: 'fish-bank', kind: 'bank_withdraw', amount: 0, earned: amount,
      worldHours: 0, payee: '鱼鱼银行', note: '鱼鱼银行活期提现 ' + amount + ' 元' },
    row: { id, ts: new Date(issued + 3501).toISOString(), kind: 'withdraw_demand', amount,
      demandAfter: 98.65, note: '从活期提现 ' + amount + ' 元到模拟鱼生' },
  };
}

async function setup(t) {
  const dir = fs.mkdtempSync(join(tmpdir(), 'life-bank-fixture-'));
  const f = (...p) => join(dir, ...p);
  const read = (...p) => fs.readFileSync(f(...p), 'utf8');
  const json = (...p) => JSON.parse(read(...p));
  const exists = (...p) => fs.existsSync(f(...p));
  const put = (rel, obj) => {
    fs.mkdirSync(dirname(f(rel)), { recursive: true });
    fs.writeFileSync(f(rel), typeof obj === 'string' ? obj : JSON.stringify(obj, null, 2) + '\n');
  };
  const ticket = x => put('life-pending/' + x.file, x.ticket);
  const ledger = (...rows) => put('fish-bank/ledger.jsonl', rows.map(row => JSON.stringify(row)).join('\n') + '\n');
  const rows = () => (exists('life-ledger.jsonl') ? read('life-ledger.jsonl').trim().split('\n').filter(Boolean).map(s => JSON.parse(s)) : []);
  const disk = () => json('life-state.json');
  const warn = [];
  const host = {
    log: { trace() {}, debug() {}, info() {}, error() {}, warn(m) { if (/鱼鱼银行|wdr-/.test(m)) warn.push(m); } },
    pushEvent: async e => ({ ...e, cursor: 1 }), pushDeferred() {}, store: {}, drainPendingEvents: async () => [],
  };
  let world;
  async function restart(stopped = false) {
    if (!stopped) await world?.stop();
    world = new LifeWorld({ cfg: { ...LIFE_DEFAULTS(), enabled: true, weatherMode: 'builtin' }, dataDir: dir, botName: '测试' });
    await world.start(host);
  }
  t.after(async () => {
    await world?.stop();
    if (dirname(dir) === tmpdir() && fs.lstatSync(dir).isDirectory()) fs.rmSync(dir, { recursive: true, force: true });
  });
  await restart();
  Object.assign(world.state.money, { ownCash: 123.77, allowanceCash: 17.98, cash: 141.75, earned: 75.52,
    giftedTotal: 24.01, spent: 13.25, since: new Date(Date.now() - 60_000).toISOString() });
  world.store.save(world.state);
  const tool = (name, args) => world.tools().find(x => x.name === name).handler(args);
  return { f, read, json, exists, put, ticket, ledger, rows, disk, restart, warn, tool,
    get world() { return world; }, status: () => tool('life_status', {}), home: () => world.webUi().invoke('home', 'snapshot', []) };
}

function verified(h, x) {
  const saved = h.disk();
  assert.equal(saved.money.ownCash, 625.12);
  assert.equal(saved.money.cash, 643.10);
  assert.equal(saved.money.allowanceCash, 17.98);
  assert.equal(saved.money.earned, 75.52);
  assert.equal(saved.money.giftedTotal, 24.01);
  assert.equal(saved.money.spent, 13.25);
  assert.equal(saved.pendingPayments[x.id], undefined);
  assert.equal(saved.pendingReceiptRecords[x.id].ownCreditCents, 50135);
  assert.equal(saved.pendingReceiptRecords[x.id].status, 'applied');
  assert.equal(saved.pendingReceiptRecords[x.id].archived, true);
  assert.ok(!saved.pendingCashLedger?.some(r => r.pendingId === x.id));
  const receipt = h.json('life-pending/receipts', x.file);
  assert.deepEqual({ ...receipt, archived: true }, saved.pendingReceiptRecords[x.id]);
  assert.deepEqual(h.json('life-pending/done', x.file), x.ticket);
  assert.ok(!h.exists('life-pending', x.file) && !h.exists('life-pending/failed', x.file));
  assert.equal(h.rows().length, 1);
  const [row] = h.rows();
  assert.deepEqual(row, {
    id: 'pending-in-' + x.id, ts: new Date(receipt.settledAtMs).toISOString(), kind: 'income', amount: 501.35,
    source: 'fish-bank', account: 'own', ownDelta: 501.35, allowanceDelta: 0, ownAfter: 625.12,
    allowanceAfter: 17.98, pendingId: x.id, category: 'other', purpose: 'bank_withdraw',
    payee: '鱼鱼银行', note: '鱼鱼银行活期转回自有资金',
  });
}

test('活期转回只增自有资金，工具、面板、定时并发、重投、重开和回执裁切均不复入', async t => {
  const h = await setup(t);
  const x = withdrawal(1);
  const before = h.disk();
  h.ticket(x);
  h.ledger(x.row);
  const rawBank = h.read('fish-bank/ledger.jsonl');
  await Promise.all([h.status(), h.status(), h.home(), h.world.tick(), h.home()]);
  verified(h, x);
  assert.equal(h.warn.length, 0);
  assert.deepEqual(h.disk().whale, before.whale);
  assert.ok(!h.exists('life-whale-ledger.jsonl'));
  assert.match((await h.tool('life_finance', { action: 'summary', account: 'own' })).text, /\+501\.35元 · 鱼鱼银行活期转回自有资金/);
  assert.doesNotMatch((await h.tool('life_finance', { action: 'summary', category: 'work' })).text, /鱼鱼银行/);
  assert.doesNotMatch((await h.tool('life_finance', { action: 'summary', range: 'current_trip' })).text, /鱼鱼银行/);
  const many = { ...h.disk().pendingReceiptRecords };
  for (let i = 0; i < 2010; i++) many['charge-' + i] = { kind: 'travel_basic', archived: true };
  assert.equal(normPendingReceiptRecords(many)[x.id].ownCreditCents, 50135);
  h.world.state.spendApplied = Array.from({ length: 120 }, (_, i) => 'past-' + i);
  await h.restart();
  h.ticket(x);
  await h.home();
  verified(h, x);
  assert.equal(h.warn.length, 0);
  assert.equal(h.read('fish-bank/ledger.jsonl'), rawBank);
  assert.ok(!h.exists('fish-bank/state.json'));
  // 仅保留主档判重和历史流水，重放后仍只补回执与归档。
  for (const sub of ['receipts', 'done']) fs.unlinkSync(h.f('life-pending', sub, x.file));
  h.ticket(x);
  await h.status();
  verified(h, x);
});

test('银行扣款前不入账也不回 done，超时缺证只提示一次，补齐后自动复核', async t => {
  const h = await setup(t);
  const x = withdrawal(2);
  h.ticket(x);
  const raw = h.read('life-pending', x.file);
  await h.home();
  await h.world.tick();
  await h.restart();
  await h.status();
  assert.equal(h.warn.length, 1, JSON.stringify(h.warn));
  assert.match(h.warn[0], /勿重复提现/);
  assert.equal(h.disk().noticeBoard.filter(n => n.title === '鱼鱼银行缺扣款流水。先核对银行和家庭账本，请勿再次提现').length, 1);
  assert.equal(h.disk().money.ownCash, 123.77);
  assert.equal(h.rows().length, 0);
  assert.equal(h.read('life-pending', x.file), raw);
  for (const sub of ['done', 'failed', 'receipts']) assert.ok(!h.exists('life-pending', sub, x.file));
  h.ledger(x.row);
  await h.status();
  verified(h, x);
  assert.ok(!h.disk().noticeBoard.some(n => n.title.includes('鱼鱼银行')));
  assert.equal(h.warn.length, 1, JSON.stringify(h.warn));
});

test('字段必须与原票契约完全匹配，金额不强转，不允许旅途类型或其他银行业务冒用', async t => {
  const h = await setup(t);
  const bad = [
    { source: 'journey' }, { source: ' fish-bank ' }, { kind: 'bank_credit' }, { kind: 'bank_cd_break' },
    { kind: 'travel_basic', source: 'journey' }, { kind: 'travel_refund' }, { kind: 'bank_exchange_in' },
    { kind: 'bank_deposit' }, { id: undefined }, { id: 'wdr-abc' }, { id: '../elsewhere' },
    { earned: '501.35' }, { earned: 501.351 }, { earned: 0 }, { earned: -5 }, { earned: 0.99 },
    { amount: 0.001 }, { amount: 501.35 }, { amount: undefined }, { payee: '别处' }, { worldHours: 1 },
    { tripId: 'x' }, { scope: 'own_only' }, { refundId: 'refund' }, { status: 'refunded' },
  ];
  const cases = bad.map((patch, i) => {
    const x = withdrawal(i + 10);
    Object.assign(x.ticket, patch);
    return x;
  });
  const renamed = withdrawal(40);
  renamed.file = 'alias.json';
  cases.push(renamed, withdrawal(41, 501.351), withdrawal(42, 0.99), withdrawal(43, 501.35, 120000));
  for (const x of cases) h.ticket(x);
  h.ledger(...cases.map(x => x.row));
  const broken = withdrawal(44);
  h.put('life-pending/' + broken.file, '{');
  await h.status();
  await h.home();
  assert.equal(h.disk().money.ownCash, 123.77);
  assert.deepEqual(h.disk().pendingReceiptRecords, {});
  assert.equal(h.rows().length, 0);
  assert.equal(h.warn.length, cases.length + 1);
  for (const x of cases) assert.ok(h.exists('life-pending', x.file), x.file);
  assert.equal(h.read('life-pending', broken.file), '{');
});

test('原始票面或扣款行藏有重复字段、超精度金额时保票，不被 JSON 数值舍入掩盖', async t => {
  const h = await setup(t);
  const a = withdrawal(45), b = withdrawal(46), c = withdrawal(47);
  h.put('life-pending/' + a.file, JSON.stringify(a.ticket).replace('"earned":', '"earned":20,"earned":'));
  h.put('life-pending/' + b.file, JSON.stringify(b.ticket).replace('501.35', '501.350000000000001'));
  h.ticket(c);
  h.put('fish-bank/ledger.jsonl', [JSON.stringify(a.row), JSON.stringify(b.row),
    JSON.stringify(c.row).replace('501.35', '501.350000000000001')].join('\n') + '\n');
  await h.status();
  await h.status();
  assert.equal(h.warn.length, 3);
  assert.equal(h.rows().length, 0);
  for (const x of [a, b, c]) assert.ok(h.exists('life-pending', x.file));
});

test('同号重复、撤销、退回、已付或来源冲突保票，同批其他提现和旅途四类照常核算', async t => {
  const h = await setup(t);
  const bad = Array.from({ length: 17 }, (_, n) => withdrawal(100 + n));
  for (const x of bad) h.ticket(x);
  const rows = bad.map(x => x.row);
  rows[0].amount = 501.34;
  rows[1].kind = 'exchange';
  rows[2].demandAfter = -1;
  rows[3].amount = '501.35';
  rows[4].status = 'refunded';
  rows.push(rows[5], { id: 'other', refId: bad[6].id, kind: 'refund' });
  h.put('life-pending/receipts/' + bad[7].file, { pendingId: bad[7].id, status: 'applied' });
  h.put('life-pending/receipts/done/' + bad[8].file, { pendingId: bad[8].id, status: 'rejected' });
  h.put('life-pending/done/' + bad[9].file, bad[9].ticket);
  h.put('life-pending/failed/' + bad[10].file, { ...bad[10].ticket, failedReason: 'INVALID_PENDING_TICKET' });
  h.put('life-ledger.jsonl', JSON.stringify({ id: 'pending-in-' + bad[11].id, amount: 501.35, kind: 'income' }) + '\n');
  h.world.state.spendApplied.push(bad[12].id);
  h.world.state.pendingReceiptRecords[bad[13].id] = { pendingId: bad[13].id, status: 'rejected', kind: 'bank_withdraw' };
  h.world.state.pendingPaymentTerminals[bad[14].id] = { status: 'refunded' };
  h.put('life-pending/copy.json', { ...bad[15].ticket, earned: 1 });
  h.put('life-spend/' + bad[16].file, { id: bad[16].id, amount: 1 });
  const good = withdrawal(200);
  h.ticket(good);
  h.ledger(...rows, good.row);
  const travel = (id, kind, amount, extra = {}) => h.put('life-pending/' + id + '.json',
    { id, kind, source: 'journey', amount, scope: 'own_only', ...extra });
  travel('a', 'travel_basic', 10);
  travel('b', 'travel_souvenir_small', 2, { tripId: 'trip', unitPrice: 2 });
  travel('c', 'travel_shopping', 3);
  travel('z', 'travel_refund', 4, { paymentRefs: [{ pendingId: 'a' }] });
  await h.status();
  await h.world.tick();
  for (const x of bad) assert.ok(h.exists('life-pending', x.file), x.id);
  assert.equal(h.warn.length, bad.length + 1);
  for (const id of ['a', 'b', 'c', 'z', good.id]) assert.equal(h.disk().pendingReceiptRecords[id].status, 'applied', id);
  assert.equal(h.disk().money.ownCash, 616.12);
  assert.equal(h.disk().money.allowanceCash, 15.98);
  assert.equal(h.rows().filter(r => r.source === 'fish-bank').length, 1);
  assert.equal(h.json('life-pending/receipts', bad[7].file).status, 'applied');
  assert.equal(h.json('life-pending/receipts/done', bad[8].file).status, 'rejected');
  assert.equal(h.json('life-pending/failed', bad[10].file).failedReason, 'INVALID_PENDING_TICKET');
});

test('主档写失败内存和流水不动，主档恢复后同次存余额、判重和待记流水', async t => {
  const h = await setup(t);
  const x = withdrawal(51);
  h.ticket(x);
  h.ledger(x.row);
  const lock = h.f('life-state.json.tmp');
  fs.mkdirSync(lock);
  try {
    await h.status();
    await h.home();
    assert.equal(h.world.state.money.ownCash, 123.77);
    assert.equal(h.disk().money.ownCash, 123.77);
    assert.ok(!h.disk().pendingReceiptRecords[x.id]);
    assert.equal(h.rows().length, 0);
    assert.ok(h.exists('life-pending', x.file));
    assert.ok(!h.exists('life-pending/receipts', x.file));
    assert.equal(h.warn.length, 1, JSON.stringify(h.warn));
  } finally { fs.rmdirSync(lock); }
  const save = h.world.store.save.bind(h.world.store);
  let commit;
  h.world.store.save = s => {
    save(s);
    if (!commit && s.pendingReceiptRecords?.[x.id]) commit = h.disk();
  };
  await h.status();
  assert.equal(commit.money.ownCash, 625.12);
  assert.equal(commit.pendingReceiptRecords[x.id].ownCreditCents, 50135);
  assert.equal(commit.pendingCashLedger[0].pendingId, x.id);
  verified(h, x);
});

for (const failure of ['ledger', 'receipt', 'done']) {
  test('保存后 ' + failure + ' 写入失败，重启只补缺项，不二次入账', async t => {
    const h = await setup(t);
    const x = withdrawal(52);
    h.ticket(x);
    h.ledger(x.row);
    const method = failure === 'ledger' ? 'appendFileSync' : 'renameSync';
    const original = fs[method];
    const target = failure === 'ledger' ? h.f('life-ledger.jsonl')
      : h.f('life-pending', failure === 'receipt' ? 'receipts' : 'done', x.file);
    let hits = 0;
    fs[method] = (...args) => {
      if (String(args[method === 'appendFileSync' ? 0 : 1]) === target) {
        hits++;
        throw new Error('write blocked');
      }
      return original(...args);
    };
    syncBuiltinESMExports();
    try {
      await h.status();
      await h.home();
      assert.ok(hits > 0);
      assert.equal(h.disk().money.ownCash, 625.12);
      assert.equal(h.disk().pendingReceiptRecords[x.id].ownCreditCents, 50135);
      assert.equal(h.rows().length, failure === 'ledger' ? 0 : 1);
      assert.ok(h.exists('life-pending', x.file));
      assert.ok(!h.exists('life-pending/done', x.file));
      assert.equal(h.exists('life-pending/receipts', x.file), failure === 'done');
      if (failure === 'receipt') assert.deepEqual(fs.readdirSync(h.f('life-pending/receipts')), []);
      assert.equal(h.warn.length, 1, JSON.stringify(h.warn));
    } finally { fs[method] = original; syncBuiltinESMExports(); }
    await h.restart();
    await h.status();
    verified(h, x);
    assert.equal(h.warn.length, 1, JSON.stringify(h.warn));
  });
}

test('保存后同号异额或冲突回执不能覆盖，删掉冲突文件和重启仍须人工核账', async t => {
  const h = await setup(t);
  const x = withdrawal(53);
  h.ticket(x);
  h.ledger(x.row);
  globalThis.__lifeCrashAfterSavePendingId = x.id;
  try { await h.status(); } finally { delete globalThis.__lifeCrashAfterSavePendingId; }
  assert.ok(!h.exists('life-pending/receipts', x.file));
  await h.restart();
  h.ticket({ ...x, ticket: { ...x.ticket, earned: 1 } });
  h.ledger({ ...x.row, amount: 1 });
  await h.status();
  assert.ok(!h.exists('life-pending/receipts', x.file));
  h.ledger(x.row);
  h.ticket(x);
  const conflict = { ...h.disk().pendingReceiptRecords[x.id], ownCreditCents: 1 };
  h.put('life-pending/receipts/' + x.file, conflict);
  await h.home();
  assert.deepEqual(h.json('life-pending/receipts', x.file), conflict);
  assert.ok(h.exists('life-pending', x.file));
  assert.equal(h.rows().length, 1);
  fs.unlinkSync(h.f('life-pending/receipts', x.file));
  await h.restart();
  await h.status();
  assert.equal(h.disk().money.ownCash, 625.12);
  assert.equal(h.rows().length, 1);
  assert.ok(h.disk().bankHolds[x.id]);
  assert.ok(h.exists('life-pending', x.file));
  assert.ok(!h.exists('life-pending/receipts', x.file));
});

test('只收同目录的扣款凭据，不经目录链接读其他实例', async t => {
  const h = await setup(t);
  const x = withdrawal(54);
  h.ticket(x);
  h.put('other/fish-bank/ledger.jsonl', JSON.stringify(x.row) + '\n');
  fs.symlinkSync(h.f('other/fish-bank'), h.f('fish-bank'), 'junction');
  try {
    await h.home();
    assert.equal(h.warn.length, 1, JSON.stringify(h.warn));
    assert.equal(h.disk().money.ownCash, 123.77);
    assert.ok(h.exists('life-pending', x.file));
  } finally { fs.unlinkSync(h.f('fish-bank')); }
  h.ledger(x.row);
  await h.home();
  verified(h, x);
});

test('先见拒绝后外部清理，主档写入失败也不丢待核，别的票正常结算', async t => {
  const h = await setup(t);
  const x = withdrawal(60), y = withdrawal(61);
  h.ticket(x);
  h.put('life-pending/failed/' + x.file, { ...x.ticket, failedReason: 'INVALID_PENDING_TICKET' });
  const lock = h.f('life-state.json.tmp');
  fs.mkdirSync(lock);
  try {
    await h.home();
    fs.unlinkSync(h.f('life-pending/failed', x.file));
    await assert.rejects(h.world.stop(), /EISDIR|EPERM|EACCES/);
  } finally { fs.rmdirSync(lock); }
  await h.restart(true);
  h.ticket(y);
  h.ledger(x.row, y.row);
  await h.home();
  await h.restart();
  await h.status();
  verified(h, y);
  assert.ok(h.exists('life-pending', x.file));
  assert.equal(h.warn.length, 1);
});

test('同号成功回执已被旅程归档，只归档原票，不补发回执', async t => {
  const h = await setup(t);
  const x = withdrawal(62);
  h.ticket(x);
  h.ledger(x.row);
  await h.status();
  const receipt = h.read('life-pending/receipts', x.file);
  h.put('life-pending/receipts/done/' + x.file, receipt);
  fs.unlinkSync(h.f('life-pending/receipts', x.file));
  fs.renameSync(h.f('life-pending/done', x.file), h.f('life-pending', x.file));
  h.world.state.pendingReceiptRecords[x.id].archived = false;
  await h.restart();
  await h.home();
  await h.restart();
  await h.status();
  assert.equal(h.disk().money.ownCash, 625.12);
  assert.ok(h.disk().pendingReceiptRecords[x.id].archived);
  assert.equal(h.rows().length, 1);
  assert.equal(h.read('life-pending/receipts/done', x.file), receipt);
  assert.ok(!h.exists('life-pending/receipts', x.file));
  assert.ok(!h.exists('life-pending', x.file));
  assert.deepEqual(h.json('life-pending/done', x.file), x.ticket);
  assert.equal(h.warn.length, 0);
});

test('重键、异名回执、滚动窗口及人工补记不能掩盖同号历史，旅途票仍结算', async t => {
  const h = await setup(t);
  const xs = Array.from({ length: 6 }, (_, i) => withdrawal(70 + i));
  const [a, b, c, d, e, f] = xs;
  const rec = { pendingId: 'other', kind: 'bank_withdraw', status: 'applied', source: 'fish-bank',
    ownCreditCents: 50135, amount: 0, settledAtMs: Date.now(), archived: true };
  h.world.state.pendingReceiptRecords[a.id] = rec;
  h.put('life-pending/receipts/else.json', { ...rec, pendingId: b.id });
  h.put('life-pending/receipts/done/old.json', { ...rec, pendingId: f.id });
  h.world.state.spendApplied = [c.id, ...Array.from({ length: 119 }, (_, i) => 'old-' + i)];
  h.put('life-spend-settled.json', { settled: [{ id: d.id, status: 'rejected' },
    ...Array.from({ length: 199 }, (_, i) => ({ id: 'old-' + i, status: 'applied' }))] });
  h.put('life-ledger.jsonl', JSON.stringify({ id: 'manual-1', source: 'manual', kind: 'income', amount: 501.35,
    ownDelta: 501.35, note: '既往补款 ' + e.id }) + '\n');
  await h.restart();
  for (const x of xs) h.ticket(x);
  h.ledger(...xs.map(x => x.row));
  h.put('life-spend/today.json', { id: 'today', amount: 1, at: new Date().toISOString() });
  await h.status();
  assert.ok(h.disk().spendApplied.includes('today'));
  assert.equal(h.disk().spendApplied.length, 120);
  assert.equal(h.json('life-spend-settled.json').settled.length, 200);
  assert.ok(!h.disk().pendingReceiptRecords.other);
  fs.unlinkSync(h.f('life-pending/receipts/else.json'));
  fs.unlinkSync(h.f('life-pending/receipts/done/old.json'));
  await h.restart();
  await h.home();
  assert.equal(h.disk().money.ownCash, 123.77);
  assert.equal(h.disk().money.allowanceCash, 16.98);
  for (const x of xs) {
    assert.ok(h.exists('life-pending', x.file));
    assert.ok(h.disk().bankHolds[x.id]);
  }
  assert.equal(h.rows().length, 2);
  assert.equal(h.warn.length, xs.length);
});

test('非法日历不能证明归属，UTC 秒或毫秒的真实起点仍可收', async t => {
  const h = await setup(t);
  const x = withdrawal(81), y = withdrawal(82);
  h.ticket(x);
  h.ledger(x.row, y.row);
  for (const since of ['0', '2026-02-30T12:00:00.000Z']) {
    h.world.state.money.since = since;
    await h.status();
    assert.equal(h.disk().money.ownCash, 123.77);
    assert.ok(h.exists('life-pending', x.file));
  }
  h.world.state.money.since = '2020-01-01T00:00:00Z';
  await h.home();
  verified(h, x);
  h.ticket(y);
  h.world.state.money.since = '2020-01-01T00:00:00.000Z';
  await h.home();
  assert.equal(h.disk().money.ownCash, 1126.47);
});

test('公告超过七天仍可主动核对，原因随凭据更新，明确矛盾不随文件消失', async t => {
  const h = await setup(t);
  const x = withdrawal(83);
  h.ticket(x);
  const check = async reason => {
    const now = await h.world.webUi().invoke('now', 'snapshot', []);
    const tips = now.noticeBoard.filter(n => n.title.includes('鱼鱼银行'));
    assert.equal(tips.length, 1);
    assert.equal(tips[0].title, '鱼鱼银行' + reason + '。先核对银行和家庭账本，请勿再次提现');
    for (const text of [(await h.status()).text, (await h.tool('life_finance', { action: 'summary' })).text]) {
      assert.ok(text.includes(tips[0].title));
      assert.ok(!text.includes(x.id));
    }
  };
  await check('缺扣款流水');
  h.ledger({ ...x.row, amount: 501.34 });
  await check('扣款流水异常');
  for (const n of h.world.state.noticeBoard) n.createdAtMs -= 8 * 86400000;
  await h.restart();
  h.ledger(x.row);
  await check('扣款流水异常');
  assert.ok(!h.disk().noticeBoard.some(n => n.title.includes('鱼鱼银行')));
  assert.equal(h.rows().length, 0);
  assert.equal(h.warn.length, 1);
});

test('只剩已归档原票时核实同笔成功后补标记，绝不单凭孤立待记行宣告入账', async t => {
  const h = await setup(t);
  const x = withdrawal(84), y = withdrawal(85);
  h.ticket(x);
  h.ledger(x.row, y.row);
  await h.home();
  const rc = h.read('life-pending/receipts', x.file);
  h.world.state.pendingReceiptRecords[x.id].archived = false;
  h.world.state.pendingCashLedger = [{ ...h.rows()[0], id: 'pending-in-' + y.id, pendingId: y.id }];
  h.ticket(y);
  await h.restart();
  await h.home();
  assert.ok(h.disk().pendingReceiptRecords[x.id].archived);
  assert.equal(h.read('life-pending/receipts', x.file), rc);
  assert.equal(h.disk().money.ownCash, 625.12);
  assert.equal(h.rows().length, 1);
  assert.equal(h.disk().pendingCashLedger[0].pendingId, y.id);
  assert.ok(h.exists('life-pending', y.file));
  assert.ok(!h.disk().pendingReceiptRecords[y.id]);
});
