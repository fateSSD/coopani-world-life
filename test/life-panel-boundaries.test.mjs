import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, rmdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import LIFE, { LifeWorld } from '../src/index.ts';
import { normalizeSchedule, scheduleFocus } from '../src/schedule.ts';

const dateKey = '2027-01-01';
const event = { dateKey, title: '出游', kind: 'travel' };
const routine = { title: '晨读', category: 'custom', slot: 'any', weekdays: [5] };
function fixture(t) {
  const dataDir = mkdtempSync(join(tmpdir(), 'life-panel-'));
  t.after(() => rmSync(dataDir, { recursive: true, force: true }));
  const saved = [];
  const create = () => new LifeWorld({
    dataDir, botName: '测试鱼', now: () => new Date(2027, 0, 1, 10), persist: patch => saved.push(patch),
    cfg: { ...LIFE.defaults(), enabled: true, weatherMode: 'builtin', dlcCompanionEnabled: true },
  });
  const w = create();
  const call = (method, args, panel = 'now') => w.webUi().invoke(panel, method, args ? [args] : []);
  const disk = () => JSON.parse(readFileSync(join(dataDir, 'life-state.json'), 'utf8'));
  return { dataDir, w, saved, create, call, disk };
}

test('城市与备注超限整笔拒绝，边界内扩展字、组合表情写盘冷读一致，18/56 摘要不拆字素', async t => {
  const { call, disk, create, w } = fixture(t);
  const title = '甲'.repeat(17) + '𠮷';
  const cityName = '乙'.repeat(26) + '𠀋';
  const note = '记'.repeat(196) + '👍🏽';
  const rNote = '书'.repeat(109) + '👨‍👩‍👧‍👦';
  assert.ok((await call('saveEvent', { ...event, title, cityName, note })).ok);
  assert.ok((await call('saveRoutine', { ...routine, note: rNote })).ok);
  const before = disk().schedule;
  for (const cityName of ['城'.repeat(39) + '𠮷', '市'.repeat(37) + '👨‍👩‍👧‍👦', '乡'.repeat(38) + '👍🏽', '坏\uD842', '旧\uFFFD']) {
    assert.equal((await call('saveEvent', { ...event, cityName })).ok, false);
  }
  for (const [op, args, max] of [['saveEvent', event, 200], ['saveRoutine', { ...routine, title: '写字' }, 120]]) {
    const note = '文'.repeat(max - 1) + '𠮷';
    assert.equal((await call(op, { ...args, note })).ok, false);
    const intent = w.tools().find(tool => tool.name === 'life_intent');
    const res = await intent.handler({ topic: 'schedule', action: max === 200 ? 'add_event' : 'add_routine', what: '写字', when: max === 200 ? dateKey : '5', note });
    assert.equal(res.failed, true);
  }
  assert.deepEqual(disk().schedule, before);
  const cold = create();
  const snap = await cold.webUi().invoke('now', 'scheduleSnapshot', []);
  assert.equal(snap.routines[0].note, rNote);
  assert.deepEqual([snap.calendar[0].title, snap.calendar[0].cityName, snap.calendar[0].note], [title, cityName, note]);
  const focus = scheduleFocus(cold.state, snap.today);
  assert.ok(focus.includes('甲'.repeat(17) + '」'));
  assert.doesNotMatch(focus + snap.uiV2.scheduleToday.summary, /[\p{Cs}\uFFFD]/u);
  assert.ok((await call('saveEvent', { ...event, title: '合法混排?', cityName: '城'.repeat(38) + '𠮷' })).ok);
});

test('规范化保留字素边界与旧损坏原文，缺少 Segmenter 仍保护代理对、肤色和家庭表情', async () => {
  const segmenter = Intl.Segmenter;
  let fallback;
  try {
    Intl.Segmenter = undefined;
    fallback = (await import('../src/schedule.ts?codepoints')).normalizeSchedule;
  } finally { Intl.Segmenter = segmenter; }
  for (const normalize of [normalizeSchedule, fallback]) {
    for (const [prefix, suffix] of [['城'.repeat(39), '𠮷'], ['市'.repeat(37), '👨‍👩‍👧‍👦'], ['乡'.repeat(38), '👍🏽'], ['字'.repeat(39), 'e\u0301']]) {
      const s = normalize({ events: [{ ...event, id: 'e1', cityName: prefix + suffix, note: 'a?\uFFFD' }] });
      assert.equal(s.events[0].cityName, prefix);
      assert.equal(s.events[0].note, 'a?\uFFFD');
    }
  }
});

test('主档失败如实回执，冷读保留旧手记和旧门槛，日程仍回滚', async t => {
  const { w, dataDir, call, disk, create } = fixture(t);
  const save = note => call('setStyleNote', { note }, 'extensions');
  assert.ok((await save('旧手记')).ok);
  assert.ok((await call('setTravelGate', { minOwnCashForTravel: 250.25 })).ok);
  const blocker = join(dataDir, 'life-state.json.tmp');
  mkdirSync(blocker);
  const failed = await save('新草稿');
  assert.equal(failed.ok, false);
  assert.match(failed.reason, /主档失败/);
  const tool = w.tools().find(x => x.name === 'life_style_note');
  assert.equal((await tool.handler({ action: 'set_note', note: '工具手记' })).ok, false);
  assert.equal((await call('setTravelGate', { minOwnCashForTravel: 10 })).ok, false);
  assert.equal(w.state.schedule.minOwnCashForTravel, 250.25);
  assert.equal(disk().dlcCompanion.styleProfile.note, '旧手记');
  assert.equal(create().state.dlcCompanion.styleProfile.note, '旧手记');
  rmdirSync(blocker);
  assert.ok((await save('新草稿')).ok);
  assert.equal(disk().dlcCompanion.styleProfile.note, '新草稿');
});

test('门槛允许显式零与两位小数，文章配额严格整数，缺字段保留', async t => {
  const { w, call, saved, disk } = fixture(t);
  const gate = minOwnCashForTravel => call('setTravelGate', { minOwnCashForTravel });
  assert.ok((await gate(123.45)).ok);
  for (const v of ['', ' ', null, false, -1, 1.001, 1000001, NaN]) assert.equal((await gate(v)).ok, false);
  assert.equal(disk().schedule.minOwnCashForTravel, 123.45);
  for (const v of [1000000, 0]) assert.ok((await gate(v)).ok);
  assert.equal(disk().schedule.minOwnCashForTravel, 0);
  const limits = args => call('setCreativeLimits', args, 'extensions');
  assert.ok((await limits({ articles: 50 })).ok);
  const count = saved.length;
  for (const v of [null, '', ' ', '2', 2.8, -1, 51, true, [], {}, NaN]) {
    assert.equal((await limits({ dailyArticleQuota: v, dailyImageQuota: 1 })).errorCode, 'INVALID_LIMIT');
  }
  assert.equal(saved.length, count);
  assert.ok((await limits({ dailyImageQuota: 1 })).ok);
  assert.equal(w.cfg.dailyArticleQuota, 50);
  assert.ok((await limits({ articleQuota: 0 })).ok);
  assert.equal(w.cfg.dailyArticleQuota, 0);
});

test('零花、上架拒绝非法输入，账本写失败提示先核对，无自动重发', async t => {
  const { call, w, dataDir } = fixture(t);
  const before = w.state.money.allowanceCash;
  for (const value of [0, -1, 1.5, '', '1', false, null, NaN]) {
    assert.equal((await call('giftCash', { amount: value }, 'growth')).ok, false);
    for (const method of ['postStall', 'upsertShopItem']) {
      const key = method === 'postStall' ? 'price' : 'unitPrice';
      for (const args of [{ [key]: value, stock: 1 }, { [key]: 1, stock: value }]) {
        assert.match((await call(method, { ...args, item: '茶', itemName: '茶' }, 'career')).reason, /单价/);
      }
    }
  }
  assert.equal((await call('giftCash', { amount: 2, note: '茶'.repeat(79) + '𠮷' })).ok, false);
  assert.equal(w.state.money.allowanceCash, before);
  const ledger = join(dataDir, 'life-ledger.jsonl');
  assert.equal(existsSync(ledger), false);
  mkdirSync(ledger);
  const result = await call('giftCash', { amount: 1 }, 'growth');
  assert.equal(result.ok, false);
  assert.match(result.reason, /勿重复/);
  assert.equal(w.state.money.allowanceCash, before + 1);
});

test('待直发净额为零或缺失不挪用暂扣本金', async t => {
  const { w, call } = fixture(t);
  for (const netCents of [0, 175, undefined]) {
    w.state.whale = { wages: [{ key: 'p1', jobId: 'chef_helper', stage: 'finish', payout: 'whale', heldOwnCents: 900, netCents }] };
    const pending = (await call('snapshot', { passive: true }, 'career')).pendingDirectWhale;
    assert.equal(pending.totalCents, netCents ?? null);
    assert.equal(pending.heldOwnCents, 900);
    assert.equal(pending.items[0].netCents, netCents ?? null);
  }
});
