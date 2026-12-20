/**
 * 单 26 Life 侧：服务区休息触发 life「小憩一会」（life-spend 票据 act:'nap'）。
 *
 * 覆盖：
 * 1. applySpend 收到 {id, amount:0, act:'nap'}（traveling car）→ applied，
 *    state.activity.id==='nap'、until===now+60min、场景「旅途车厢座位上」；
 *    立即无 vitalsDelta，推进 60 分钟 energy +18 / food -3.6 / clean -1；
 *    同 id 重复投递幂等不重启不叠加；
 * 2. life 正在读条（eat/tea）或 asleep 时投同票 → rejected、activity/vitals 不动；
 * 3. applyAct('nap') 在途规则：motorcycle 放行；walk/bike/scooter 仍拒；
 *    traveling car/bus 可 nap；staying 酒店 ok（酒店房间床边）；
 *    staying+onWay / staying+atSpot 既有拒绝保持不变；
 * 4. 兜底：opts.journey 缺省 / phase='home' 按居家 nap 启动；旧 amount/refund/vitalsDelta 流程不变；
 * 5. 票据解析：readSpendRequests 白名单只认 nap/wash，未知 act 仍按 invalid；
 * 6. 集成：LifeWorld.tick() 读取 traveling car 的 journey-public 并结算 act 票据，回执落盘。
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { LIFE_DEFAULTS } from '../src/config.ts';
import { readSpendRequests } from '../src/bridge.ts';
import { ACTS, advance, applyAct, applySpend, freshState } from '../src/state.ts';
import { LifeWorld } from '../src/world.ts';

/** 本地时刻，月份从 1 数。 */
const L = (y, mo, d, h, mi = 0) => new Date(y, mo - 1, d, h, mi, 0, 0);

function neutral(now) {
  const s = freshState(now);
  s.vitals = { food: 60, energy: 40, clean: 60, fun: 60, social: 60 };
  s.street = '';
  s.conditions = [];
  s.moodlets = [];
  return s;
}

const sleepSilent = { trace() {}, debug() {}, info() {}, warn() {}, error() {} };

test('applySpend act:nap（traveling car）→ applied，启动 60 分钟小憩，场景与数值正确', () => {
  const now = L(2026, 11, 20, 14);
  const s = neutral(now);
  const r = applySpend(
    s,
    [{ id: 'sp-nap-1', amount: 0, note: '服务区小憩', act: 'nap' }],
    now,
    { journey: { phase: 'traveling', modeId: 'car', toName: '西安', cityName: '兰州' } },
  );
  assert.equal(r.changed, true);
  assert.equal(r.settled.length, 1);
  assert.equal(r.settled[0].id, 'sp-nap-1');
  assert.equal(r.settled[0].status, 'applied');
  assert.equal(s.activity?.id, 'nap');
  assert.equal(s.activity?.label, '午睡小憩');
  assert.equal(Date.parse(s.activity.until), now.getTime() + 60 * 60_000);
  assert.equal(s.activity?.scene, '旅途车厢座位上');
  // 不是瞬时加值：启动当刻五维不动
  assert.deepEqual(s.vitals, { food: 60, energy: 40, clean: 60, fun: 60, social: 60 });
  assert.equal(s.money.ownCash, 3000, 'amount=0 票据不扣钱');
  assert.equal(s.spendApplied.includes('sp-nap-1'), true);

  // 推进 60 分钟：nap 累计 energy +18 / food -3.6 / clean -1
  const res = advance(s, new Date(now.getTime() + 60 * 60_000));
  assert.ok(res.hours >= 1, `应推进 1 小时，实际 ${res.hours}`);
  assert.equal(s.activity, null, '到点后活动应结算清空');
  assert.ok(Math.abs(s.vitals.energy - 58) < 0.05, `energy 应约 58，实际 ${s.vitals.energy}`);
  assert.ok(Math.abs(s.vitals.food - 56.4) < 0.05, `food 应约 56.4，实际 ${s.vitals.food}`);
  assert.ok(Math.abs(s.vitals.clean - 59) < 0.05, `clean 应约 59，实际 ${s.vitals.clean}`);
});

test('同 id 重复投递幂等：读条中不重启，结束后不再触发', () => {
  const now = L(2026, 11, 20, 14);
  const s = neutral(now);
  const journey = { journey: { phase: 'traveling', modeId: 'car', toName: '西安', cityName: '兰州' } };
  const ticket = [{ id: 'sp-nap-dup', amount: 0, note: '服务区小憩', act: 'nap' }];
  applySpend(s, ticket, now, journey);
  const from = s.activity.from;
  const until = s.activity.until;

  // 同一时刻重复
  const dup1 = applySpend(s, ticket, now, journey);
  assert.equal(dup1.settled[0].status, 'applied');
  assert.equal(s.activity.from, from);
  assert.equal(s.activity.until, until);

  // 读条中重复（now+20min）：不重置起点/进度
  const mid = new Date(now.getTime() + 20 * 60_000);
  const dup2 = applySpend(s, ticket, mid, journey);
  assert.equal(dup2.settled[0].status, 'applied');
  assert.equal(dup2.changed, false);
  assert.equal(s.activity.from, from);
  assert.equal(s.activity.until, until);

  // 到点结束后再投同一 id：不再启动、不叠加
  const after = new Date(now.getTime() + 61 * 60_000);
  advance(s, new Date(now.getTime() + 60 * 60_000));
  assert.equal(s.activity, null);
  const vitalsAfter = { ...s.vitals };
  const dup3 = applySpend(s, ticket, after, journey);
  assert.equal(dup3.settled[0].status, 'applied');
  assert.equal(dup3.changed, false);
  assert.equal(s.activity, null);
  assert.deepEqual(s.vitals, vitalsAfter);
});

test('life 正在读条或睡着时投 act:nap → rejected，activity 与五维不变', () => {
  const now = L(2026, 11, 20, 14);

  // 正在吃饭读条
  const sAct = neutral(now);
  const started = applyAct(sAct, 'eat', now, { phase: 'staying' });
  assert.equal(started.ok, true, `eat 应能启动：${started.reason}`);
  const actRef = sAct.activity;
  const actSnap = { ...sAct.activity };
  const vitalsSnap = { ...sAct.vitals };
  const later = new Date(now.getTime() + 5 * 60_000);
  const r1 = applySpend(
    sAct,
    [{ id: 'sp-nap-busy', amount: 0, note: '服务区小憩', act: 'nap' }],
    later,
    { journey: { phase: 'traveling', modeId: 'car', toName: '西安', cityName: '兰州' } },
  );
  assert.equal(r1.settled[0].status, 'rejected');
  assert.equal(r1.changed, true, '被拒票必须置 changed 让终态落盘');
  assert.ok(typeof r1.settled[0].reason === 'string' && r1.settled[0].reason.length > 0, '拒绝应带 reason');
  assert.match(r1.settled[0].reason, /正在|还有/, `原因应说明正忙：${r1.settled[0].reason}`);
  assert.equal(sAct.activity, actRef, 'activity 对象不应被替换');
  assert.deepEqual(sAct.activity, actSnap, 'activity 内容不变');
  assert.deepEqual(sAct.vitals, vitalsSnap, '五维不变');
  assert.equal(sAct.spendApplied.includes('sp-nap-busy'), true, '被拒票也要写入终态判重表');
  assert.equal(sAct.spendApplied.filter((x) => x === 'sp-nap-busy').length, 1, '同 id 只记录一次');

  // 正在睡
  const sSleep = neutral(now);
  sSleep.asleepFrom = now.toISOString();
  sSleep.asleepUntil = new Date(now.getTime() + 8 * 3_600_000).toISOString();
  const vitalsSleep = { ...sSleep.vitals };
  const r2 = applySpend(
    sSleep,
    [{ id: 'sp-nap-asleep', amount: 0, note: '服务区小憩', act: 'nap' }],
    new Date(now.getTime() + 10 * 60_000),
    { journey: { phase: 'traveling', modeId: 'car', toName: '西安', cityName: '兰州' } },
  );
  assert.equal(r2.settled[0].status, 'rejected');
  assert.equal(r2.changed, true, '睡着被拒也要落终态');
  assert.match(r2.settled[0].reason, /在睡|醒/, `原因应说明在睡：${r2.settled[0].reason}`);
  assert.equal(sSleep.activity, null);
  assert.equal(sSleep.asleepFrom, now.toISOString());
  assert.deepEqual(sSleep.vitals, vitalsSleep);
  assert.equal(sSleep.spendApplied.includes('sp-nap-asleep'), true, '睡着被拒票也应进入终态表');
});

test('applyAct(nap) 在途规则：motorcycle 放行，walk/bike/scooter 仍拒；car/bus 可 nap', () => {
  const now = L(2026, 11, 20, 14);
  for (const modeId of ['motorcycle', 'car', 'bus']) {
    const s = neutral(now);
    const r = applyAct(s, 'nap', now, { phase: 'traveling', modeId, toName: '西安', cityName: '兰州' });
    assert.equal(r.ok, true, `${modeId} 在途应可 nap：${r.reason}`);
    assert.equal(s.activity?.id, 'nap');
    assert.equal(s.activity?.scene, '旅途车厢座位上');
  }
  for (const modeId of ['walk', 'bike', 'scooter']) {
    const s = neutral(now);
    const r = applyAct(s, 'nap', now, { phase: 'traveling', modeId, toName: '西安', cityName: '兰州' });
    assert.equal(r.ok, false, `${modeId} 在途不应可 nap`);
    assert.match(r.reason, /赶路/, `${modeId} 拒绝原因应说明在赶路：${r.reason}`);
    assert.equal(s.activity, null);
  }
  // 仅 nap 放行 motorcycle；sleep 仍按原规则拦在途骑行
  const sMotoSleep = neutral(now);
  const rs = applyAct(sMotoSleep, 'sleep', now, { phase: 'traveling', modeId: 'motorcycle', toName: '西安', cityName: '兰州' });
  assert.equal(rs.ok, false, 'motorcycle 在途 sleep 仍应拒');
});

test('staying 酒店可 nap（酒店房间床边）；staying+onWay/atSpot 既有拒绝不变', () => {
  const now = L(2026, 11, 20, 14);

  const s = neutral(now);
  const ok = applyAct(s, 'nap', now, { phase: 'staying', cityName: '西安', hotelTier: 'comfort' });
  assert.equal(ok.ok, true, `住店应可 nap：${ok.reason}`);
  assert.equal(s.activity?.scene, '酒店房间床边');

  const sOnWay = neutral(now);
  const onWay = applyAct(sOnWay, 'nap', now, {
    phase: 'staying',
    cityName: '西安',
    onWay: { what: '坐公交去景点', arriveAt: '14:30', leftMin: 20 },
  });
  assert.equal(onWay.ok, false, 'staying+onWay 仍应拒绝 nap');
  assert.equal(sOnWay.activity, null);

  const sSpot = neutral(now);
  const atSpot = applyAct(sSpot, 'nap', now, {
    phase: 'staying',
    cityName: '西安',
    atSpot: { name: '兵马俑', until: '16:00' },
  });
  assert.equal(atSpot.ok, false, 'staying+atSpot 仍应拒绝 nap');
  assert.equal(sSpot.activity, null);
});

test('opts.journey 缺省或为 home：按居家 nap 场景启动', () => {
  const now = L(2026, 11, 20, 14);
  for (const opts of [undefined, { journey: { phase: 'home' } }]) {
    const s = neutral(now);
    const r = applySpend(s, [{ id: 'sp-nap-home', amount: 0, note: '家里小憩', act: 'nap' }], now, opts);
    assert.equal(r.settled[0].status, 'applied');
    assert.equal(s.activity?.id, 'nap');
    assert.equal(Date.parse(s.activity.until), now.getTime() + 60 * 60_000);
    // 居家无场景覆盖时由渲染回退到 ACTS.nap.scene（家里沙发或床边）
    assert.equal(s.activity.scene ?? ACTS.nap.scene, '家里沙发或床边');
  }
});

test('旧流程回归：amount 扣款、refund 原路退回、vitalsDelta 瞬时条子不受影响', () => {
  const now = L(2026, 11, 20, 14);

  // amount 票据
  const s1 = freshState(now);
  const r1 = applySpend(s1, [{ id: 'sp-old-1', amount: 451, note: '路费' }], now);
  assert.equal(r1.settled[0].status, 'applied');
  assert.equal(s1.money.ownCash, 2549);
  assert.equal(s1.money.spent, 451);
  assert.equal(s1.activity, null, '普通扣款条子不启动活动');

  // refund 票据按原路退回
  const rr = applySpend(s1, [{ id: 'ref-old-1', kind: 'refund', ref: 'sp-old-1', amount: 451, note: '退差价' }], now);
  assert.equal(rr.settled[0].status, 'applied');
  assert.equal(rr.settled[0].refunded, 451);
  assert.equal(s1.money.ownCash, 3000);

  // vitalsDelta 瞬时条子仍然即时加值
  const s2 = neutral(now);
  const r2 = applySpend(s2, [{ id: 'sp-eff-1', amount: 0, note: '旅途小憩缓过劲', vitalsDelta: { energy: 12, fun: 2 } }], now);
  assert.equal(r2.settled[0].status, 'applied');
  assert.equal(s2.vitals.energy, 52);
  assert.equal(s2.vitals.fun, 62);
  assert.equal(s2.activity, null);

  // 无有效效果的 0 元条子仍 rejected
  const rBad = applySpend(s2, [{ id: 'sp-bad-old', amount: 0, note: '空条子' }], now);
  assert.equal(rBad.settled[0].status, 'rejected');
});

test('R1：忙时被拒票落终态，忙完后同 id 再投仍 rejected 不启动 nap', () => {
  const now = L(2026, 11, 20, 14);
  const s = neutral(now);
  const started = applyAct(s, 'eat', now, { phase: 'staying' });
  assert.equal(started.ok, true, `eat 应能启动：${started.reason}`);
  const journey = { journey: { phase: 'traveling', modeId: 'car', toName: '西安', cityName: '兰州' } };
  const ticket = [{ id: 'sp-late-1', amount: 0, note: '服务区小憩', act: 'nap' }];

  const first = applySpend(s, ticket, new Date(now.getTime() + 5 * 60_000), journey);
  assert.equal(first.settled[0].status, 'rejected');
  assert.equal(first.changed, true, '忙时拒绝应写终态并置 changed');
  assert.equal(s.spendApplied.includes('sp-late-1'), true, '被拒 id 应写入 spendApplied');
  assert.equal(s.activity?.id, 'eat', '不打断当前活动');
  const firstReason = first.settled[0].reason;

  // eat 读条（40 分钟）结束，activity 清空
  advance(s, new Date(now.getTime() + 45 * 60_000));
  assert.equal(s.activity, null);
  const vitalsAfterEat = { ...s.vitals };

  // 同一 id 再投：必须仍为 rejected，不能顺手启动 60 分钟 nap
  const second = applySpend(s, ticket, new Date(now.getTime() + 45 * 60_000), journey);
  assert.equal(second.settled[0].status, 'rejected', '同 id 被拒后应保持 rejected 终态');
  assert.equal(second.settled[0].reason, firstReason, '重投应回原拒绝原因');
  assert.equal(second.changed, false, '终态已知不再置 changed');
  assert.equal(s.activity, null, '不得启动 nap');
  assert.deepEqual(s.vitals, vitalsAfterEat, '五维不变');
  assert.equal(s.spendApplied.filter((x) => x === 'sp-late-1').length, 1);
});

test('R1：traveling walk 场景拒绝后，同 id 以 staying 再投仍 rejected 不启动', () => {
  const now = L(2026, 11, 20, 14);
  const s = neutral(now);
  const ticket = [{ id: 'sp-late-2', amount: 0, note: '服务区小憩', act: 'nap' }];

  const walking = applySpend(s, ticket, now, { journey: { phase: 'traveling', modeId: 'walk', toName: '西安', cityName: '兰州' } });
  assert.equal(walking.settled[0].status, 'rejected');
  assert.equal(walking.changed, true, '场景拒绝应落终态并置 changed');
  assert.equal(s.spendApplied.includes('sp-late-2'), true);
  assert.equal(s.activity, null);
  const reason = walking.settled[0].reason;

  const staying = applySpend(s, ticket, new Date(now.getTime() + 60_000), {
    journey: { phase: 'staying', cityName: '西安', hotelTier: 'comfort' },
  });
  assert.equal(staying.settled[0].status, 'rejected', '同 id 不能因场景变化进而启动');
  assert.equal(staying.settled[0].reason, reason);
  assert.equal(staying.changed, false);
  assert.equal(s.activity, null, '不得启动 nap');
});

test('R1：LifeWorld 结算被拒票后重复读到同票不置脏、不刷回执、不重复记 recentSettled', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'life-nap-rejected-settle-'));
  const now = L(2026, 11, 20, 14);
  try {
    writeFileSync(join(dir, 'journey-public.json'), JSON.stringify({
      schema: 'coopani-journey-public/v1',
      updatedAt: now.toISOString(),
      phase: 'traveling',
      city: { id: 'lanzhou', name: '兰州', timezone: 'Asia/Shanghai' },
      clock: { worldNow: now.toISOString(), speed: 1 },
      leg: {
        fromId: 'lanzhou', toId: 'xian',
        fromName: '兰州', toName: '西安',
        modeId: 'car',
        departedAt: new Date(now.getTime() - 60 * 60_000).toISOString(),
        arriveAt: new Date(now.getTime() + 6 * 3_600_000).toISOString(),
      },
    }), 'utf8');

    let clock = now;
    const w = new LifeWorld({
      cfg: { ...LIFE_DEFAULTS(), enabled: true, weatherMode: 'builtin', townUrl: '' },
      dataDir: dir,
      botName: '大肥鱼',
      now: () => clock,
    });
    await w.start({
      log: sleepSilent,
      pushEvent: async (e) => ({ ...e, blobs: [] }),
      store: {},
      drainPendingEvents: async () => [],
      broadcastState: () => {},
    });
    w.state.vitals = { food: 60, energy: 40, clean: 60, fun: 60, social: 60 };
    w.state.activity = null;
    const eatStarted = applyAct(w.state, 'eat', now, { phase: 'staying' });
    assert.equal(eatStarted.ok, true, `eat 应能启动：${eatStarted.reason}`);

    mkdirSync(join(dir, 'life-spend'), { recursive: true });
    const ticketId = 'sp-late-settle-1';
    writeFileSync(join(dir, 'life-spend', `${ticketId}.json`), JSON.stringify({
      id: ticketId, at: now.toISOString(), amount: 0, note: '服务区小憩', act: 'nap',
    }), 'utf8');

    await w.tick();
    assert.equal(w.state.activity?.id, 'eat', '忙时被拒不改 activity');
    assert.equal(w.state.spendApplied.includes(ticketId), true, '首次拒绝写入终态表');
    const settledPath = join(dir, 'life-spend-settled.json');
    const settledRaw1 = readFileSync(settledPath, 'utf8');
    const settledObj1 = JSON.parse(settledRaw1);
    const hit1 = settledObj1.settled.filter((x) => x.id === ticketId);
    assert.equal(hit1.length, 1);
    assert.equal(hit1[0].status, 'rejected');
    assert.equal(w.recentSettled.filter((x) => x.id === ticketId).length, 1);
    assert.equal(readFileSync(join(dir, 'life-spend', `${ticketId}.json`), 'utf8').includes(ticketId), true, '票仍在目录里模拟 journey 尚未删除');

    // 下一分钟票据仍未删（模拟 journey 尚未清理）：重复结算不应置脏、不应改写回执、不应重复追加 recentSettled
    clock = new Date(now.getTime() + 60_000);
    w.stateSaveDirty = false;
    const second = w.settleSpendRequests(clock);
    assert.equal(second, false, '已处理被拒票重读不应返回 true（否则 tick 每跳置脏）');
    assert.equal(w.stateSaveDirty, false, 'stateSaveDirty 不得因同票置真');
    assert.equal(readFileSync(settledPath, 'utf8'), settledRaw1, '回执文件不应重复改写');
    assert.equal(w.recentSettled.filter((x) => x.id === ticketId).length, 1, 'recentSettled 不应反复追加同票');
    assert.equal(w.state.activity?.id, 'eat');

    // 再走一次 tick：回执条目不增长，activity 仍不是 nap
    await w.tick();
    const settledObj2 = JSON.parse(readFileSync(settledPath, 'utf8'));
    assert.equal(settledObj2.settled.filter((x) => x.id === ticketId).length, 1);
    assert.equal(w.recentSettled.filter((x) => x.id === ticketId).length, 1);
    assert.equal(w.state.activity?.id, 'eat');

    await w.stop();
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('readSpendRequests 白名单解析 act；未知 act 仍 invalid；wash 票据在非住店场景按在途规则拒绝', () => {
  const dir = mkdtempSync(join(tmpdir(), 'life-nap-tickets-'));
  try {
    const spendDir = join(dir, 'life-spend');
    mkdirSync(spendDir, { recursive: true });
    writeFileSync(join(spendDir, 'sp-nap-file.json'), JSON.stringify({
      id: 'sp-nap-file', at: new Date().toISOString(), amount: 0, note: '服务区小憩', act: 'nap',
    }), 'utf8');
    writeFileSync(join(spendDir, 'sp-unknown-act.json'), JSON.stringify({
      id: 'sp-unknown-act', at: new Date().toISOString(), amount: 0, note: '乱写动作', act: 'sleep',
    }), 'utf8');
    writeFileSync(join(spendDir, 'sp-wash-file.json'), JSON.stringify({
      id: 'sp-wash-file', at: new Date().toISOString(), amount: 0, note: '服务区洗漱', act: 'wash',
    }), 'utf8');

    const list = readSpendRequests(dir);
    const nap = list.find((x) => x.id === 'sp-nap-file');
    assert.ok(nap && nap.act === 'nap' && !nap.invalid, 'nap 票据应被解析为有效条子');
    const unknown = list.find((x) => x.id === 'sp-unknown-act');
    assert.ok(unknown && unknown.invalid === true, '未知 act 不应被接受');
    const wash = list.find((x) => x.id === 'sp-wash-file');
    assert.ok(wash && wash.act === 'wash' && !wash.invalid, 'wash 在协议白名单内');

    const now = L(2026, 11, 20, 14);
    const s = neutral(now);
    const r = applySpend(s, [wash], now, { journey: { phase: 'traveling', modeId: 'bus' } });
    assert.equal(r.settled[0].status, 'rejected');
    assert.match(r.settled[0].reason, /路上|车上/, '白名单已放行，这里应由在途规则拒绝而非「动作暂不支持」');
    assert.equal(s.activity, null, '在途 wash 不能误启动活动');

    const s2 = neutral(now);
    const r2 = applySpend(s2, [nap], now, { journey: { phase: 'traveling', modeId: 'bus', toName: '西安', cityName: '兰州' } });
    assert.equal(r2.settled[0].status, 'applied');
    assert.equal(s2.activity?.id, 'nap');
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('LifeWorld.tick 结算 traveling car 的 act:nap 票据并把回执落盘', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'life-service-area-nap-'));
  const now = L(2026, 11, 20, 14);
  try {
    writeFileSync(join(dir, 'journey-public.json'), JSON.stringify({
      schema: 'coopani-journey-public/v1',
      updatedAt: now.toISOString(),
      phase: 'traveling',
      city: { id: 'lanzhou', name: '兰州', timezone: 'Asia/Shanghai' },
      clock: { worldNow: now.toISOString(), speed: 1 },
      leg: {
        fromId: 'lanzhou', toId: 'xian',
        fromName: '兰州', toName: '西安',
        modeId: 'car',
        departedAt: new Date(now.getTime() - 60 * 60_000).toISOString(),
        arriveAt: new Date(now.getTime() + 6 * 3_600_000).toISOString(),
      },
    }), 'utf8');

    let clock = now;
    const w = new LifeWorld({
      cfg: { ...LIFE_DEFAULTS(), enabled: true, weatherMode: 'builtin', townUrl: '' },
      dataDir: dir,
      botName: '大肥鱼',
      now: () => clock,
    });
    await w.start({
      log: sleepSilent,
      pushEvent: async (e) => ({ ...e, blobs: [] }),
      store: {},
      drainPendingEvents: async () => [],
      broadcastState: () => {},
    });
    w.state.vitals = { food: 60, energy: 40, clean: 60, fun: 60, social: 60 };
    w.state.activity = null;

    mkdirSync(join(dir, 'life-spend'), { recursive: true });
    const ticketFile = join(dir, 'life-spend', 'sp-tick-nap-1.json');
    writeFileSync(ticketFile, JSON.stringify({
      id: 'sp-tick-nap-1', at: now.toISOString(), amount: 0, note: '服务区小憩', act: 'nap',
    }), 'utf8');

    await w.tick();
    assert.equal(w.state.activity?.id, 'nap');
    assert.equal(w.state.activity?.scene, '旅途车厢座位上');
    assert.equal(Date.parse(w.state.activity.until), now.getTime() + 60 * 60_000);
    const settled1 = JSON.parse(readFileSync(join(dir, 'life-spend-settled.json'), 'utf8'));
    assert.equal(settled1.settled.find((x) => x.id === 'sp-tick-nap-1')?.status, 'applied');

    // 同一票据下一跳仍会被读到（journey 尚未删文件）：幂等不重启
    const from = w.state.activity.from;
    clock = new Date(now.getTime() + 60_000);
    await w.tick();
    assert.equal(w.state.activity?.from, from, '重复读到同票不应重启 nap');

    await w.stop();
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
