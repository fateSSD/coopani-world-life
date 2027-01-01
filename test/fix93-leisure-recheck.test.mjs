/**
 * 单 93 ④ Life 侧：娱乐/社交低值在醒且空闲时合并复查、按可用性/预算推荐实际收益，
 * 区分送达/实际开做/分时恢复，有限频跟进；尊重拒绝与恢复停止；不强制消费或代操作。
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { LifeWorld } from '../src/world.ts';
import { LIFE_DEFAULTS } from '../src/config.ts';
import { localDateKey } from '../src/state.ts';

function makeWorld(dir, getNow, cfgPatch = {}) {
  const pushed = [];
  const world = new LifeWorld({
    cfg: { ...LIFE_DEFAULTS(), enabled: true, townUrl: '', ...cfgPatch },
    dataDir: dir,
    botName: '大肥鱼',
    now: getNow,
  });
  const host = {
    log: { trace() {}, debug() {}, info() {}, warn() {}, error() {} },
    pushEvent: async (e, opts) => {
      const env = { ...e, cursor: pushed.length + 1, opts };
      pushed.push(env);
      return env;
    },
    pushDeferred: () => {},
    store: {},
    drainPendingEvents: async () => [],
  };
  return { world, host, pushed };
}

function busyActivity(now, id = 'odd_job', minutes = 60) {
  return {
    kind: 'work', id, label: '临时零工',
    from: now.toISOString(),
    until: new Date(now.getTime() + minutes * 60_000).toISOString(),
    minutes, perMin: {},
  };
}

function lowEvents(pushed) {
  return pushed.filter((e) => e.type === 'life.low');
}

test('④ 双低忙后：送达去重不吞掉复查，醒闲合并为一条复查并给可做选择与收益；有限频跟进', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'life-fix93-low-both-'));
  let nowDate = new Date(2026, 11, 19, 10, 0, 0);
  const { world, host, pushed } = makeWorld(dir, () => nowDate);
  try {
    await world.start(host);
    world.state.vitals = { food: 90, energy: 80, clean: 90, fun: 9, social: 16 };
    world.state.nagged = {};
    world.state.deferred = ['social'];
    world.state.deferredCritical = ['fun'];
    world.state.activity = busyActivity(nowDate);
    world.state.updatedAt = nowDate.toISOString();

    await world.tick();
    const first = lowEvents(pushed);
    assert.equal(first.length, 1, '双低应合并为一条 life.low，不拆两条刷屏');
    assert.match(first[0].text, /很缺了：娱乐 9/);
    assert.match(first[0].text, /偏低了：社交 16/);
    assert.match(first[0].text, /chat .*（免费，20分钟，社交\+18\/娱乐\+5\/精力-2）/);
    assert.match(first[0].text, /study .*（免费，60分钟，娱乐\+20\/精力-3）/);
    assert.match(first[0].text, /由你自主决定，不强制消费也不替你操作/);
    assert.match(first[0].text, /life_intent\(topic="decline", what="fun,social"\)/);
    assert.equal(world.state.activity?.id, 'odd_job', '只提醒，不替她开做或取消活动');
    assert.equal(world.state.vitals.fun, 9);
    assert.equal(world.state.vitals.social, 16);
    assert.equal(world.state.nagged['low:delivered:fun'], undefined, '现代宿主未收到 delivered 前不得落送达键');
    assert.equal(world.state.nagged['low:delivered:social'], undefined, '现代宿主未收到 delivered 前不得落送达键');

    // 忙时送达：记录送达时间与忙标记，不把「送达」当「已开做」
    world.onEventsSettled([first[0]], 'delivered');
    assert.equal(world.state.nagged['low:delivered:fun'], nowDate.toISOString());
    assert.equal(world.state.nagged['low:delivered:social'], nowDate.toISOString());
    assert.equal(world.state.nagged['low:busy:fun'], '1');
    assert.ok(Number(world.state.nagged['low:next:fun']) <= nowDate.getTime(), '忙时送达应在空闲后即可复查');
    assert.equal(world.state.nagged['low:acted:fun'], undefined);

    // 忙完恢复空闲：下一跳合并复查（仍低才发）
    world.state.activity = null;
    nowDate = new Date(nowDate.getTime() + 10 * 60_000);
    world.state.updatedAt = nowDate.toISOString();
    await world.tick();
    const afterBusy = lowEvents(pushed);
    assert.equal(afterBusy.length, 2, '忙后空闲应补一条合并复查');
    const recheck = afterBusy[1].text;
    assert.match(recheck, /^\[低值复查\]/);
    assert.match(recheck, /娱乐 9（很缺）/);
    assert.match(recheck, /社交 16（偏低）/);
    assert.match(recheck, /chat /);
    assert.match(recheck, /study /);
    assert.match(recheck, /开始对应活动或数值回升后自动停止复查/);
    assert.equal(world.state.activity, null, '复查不代操作');
    assert.equal(world.state.money.cash, world.state.money.cash);

    // 复查送达后 2h 内不重复；仍持续低值则有限频跟进（每日最多 2 次复查）
    world.onEventsSettled([afterBusy[1]], 'delivered');
    assert.equal(world.state.nagged[`low:followup:${localDateKey(nowDate)}`], '1');
    nowDate = new Date(nowDate.getTime() + 30 * 60_000);
    world.state.updatedAt = nowDate.toISOString();
    await world.tick();
    assert.equal(lowEvents(pushed).length, 2, '冷却期内不重复复查');

    nowDate = new Date(nowDate.getTime() + 3 * 3_600_000);
    world.state.updatedAt = nowDate.toISOString();
    await world.tick();
    const third = lowEvents(pushed);
    assert.equal(third.length, 3, '冷却期满且持续低值应再做一次复查');
    world.onEventsSettled([third[2]], 'delivered');
    assert.equal(Number(world.state.nagged[`low:followup:${localDateKey(nowDate)}`]), 2);

    nowDate = new Date(nowDate.getTime() + 3 * 3_600_000);
    world.state.updatedAt = nowDate.toISOString();
    await world.tick();
    assert.equal(lowEvents(pushed).length, 3, '每日复查上限 2 次，有限频不刷屏');
  } finally {
    await world.stop();
    rmSync(dir, { recursive: true, force: true });
  }
});

test('④ 单低按可用性与预算推荐：零现金不推收费项，单低只列对应维度的选择', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'life-fix93-low-single-'));
  let nowDate = new Date(2026, 11, 19, 11, 0, 0);
  const { world, host, pushed } = makeWorld(dir, () => nowDate);
  try {
    await world.start(host);
    Object.assign(world.state.money, { ownCash: 0, allowanceCash: 0, cash: 0, walletVersion: 2 });
    world.state.vitals = { food: 90, energy: 80, clean: 90, fun: 9, social: 80 };
    world.state.nagged = {};
    world.state.deferredCritical = ['fun'];
    world.state.activity = busyActivity(nowDate);
    world.state.updatedAt = nowDate.toISOString();

    await world.tick();
    const initial = lowEvents(pushed);
    assert.equal(initial.length, 1);
    assert.match(initial[0].text, /很缺了：娱乐 9/);
    world.onEventsSettled([initial[0]], 'delivered');

    world.state.activity = null;
    nowDate = new Date(nowDate.getTime() + 10 * 60_000);
    world.state.updatedAt = nowDate.toISOString();
    await world.tick();
    const rechecks = lowEvents(pushed);
    assert.equal(rechecks.length, 2);
    const text = rechecks[1].text;
    assert.match(text, /^\[低值复查\].*娱乐 9（很缺）仍偏低/);
    assert.doesNotMatch(text, /社交 80/);
    assert.match(text, /what="fun"/);
    assert.match(text, /chat .*社交\+18\/娱乐\+5\/精力-2/);
    assert.match(text, /study .*娱乐\+20\/精力-3/);
    assert.doesNotMatch(text, /\bplay\b/, '零现金不推荐 22 元收费项');
    assert.doesNotMatch(text, /\bmeet\b/, '零现金不推荐 30 元收费项');
    assert.equal(world.state.money.cash, 0, '推荐不扣费、不代消费');
  } finally {
    await world.stop();
    rmSync(dir, { recursive: true, force: true });
  }
});

test('④ 拒绝、实际开做与恢复停止：拒绝后当天不再跟；开做后不重复催；回升清空跟进状态', async () => {
  // 1) 拒绝：life_intent(topic=decline) 当天不再复查，恢复后清掉拒绝记录
  {
    const dir = mkdtempSync(join(tmpdir(), 'life-fix93-low-decline-'));
    let nowDate = new Date(2026, 11, 19, 12, 0, 0);
    const { world, host, pushed } = makeWorld(dir, () => nowDate);
    try {
      await world.start(host);
      world.state.vitals = { food: 90, energy: 80, clean: 90, fun: 9, social: 16 };
      world.state.nagged = {};
      world.state.deferred = ['social'];
      world.state.deferredCritical = ['fun'];
      world.state.activity = busyActivity(nowDate);
      world.state.updatedAt = nowDate.toISOString();
      await world.tick();
      const ev = lowEvents(pushed)[0];
      assert.ok(ev);
      world.onEventsSettled([ev], 'delivered');

      const decline = await world.tools().find((x) => x.name === 'life_intent').handler({ topic: 'decline', what: 'fun,social' });
      assert.match(decline.text, /今天不再跟进/);
      assert.equal(world.state.nagged['low:declined:fun'], localDateKey(nowDate));
      assert.equal(world.state.nagged['low:declined:social'], localDateKey(nowDate));

      world.state.activity = null;
      nowDate = new Date(nowDate.getTime() + 10 * 60_000);
      world.state.updatedAt = nowDate.toISOString();
      await world.tick();
      assert.equal(lowEvents(pushed).length, 1, '已拒绝的维度当天不再复查');

      // 数值回升：清掉 low:* 跟进/拒绝记录，后续新低值可重新开始
      world.state.vitals.fun = 40;
      world.state.vitals.social = 45;
      nowDate = new Date(nowDate.getTime() + 10 * 60_000);
      world.state.updatedAt = nowDate.toISOString();
      await world.tick();
      const lowKeys = Object.keys(world.state.nagged).filter((k) => k.startsWith('low:') && (k.endsWith(':fun') || k.endsWith(':social')));
      assert.deepEqual(lowKeys, [], `恢复后应清空跟进状态，实际残留：${lowKeys.join(',')}`);
    } finally {
      await world.stop();
      rmSync(dir, { recursive: true, force: true });
    }
  }

  // 2) 实际开做：开始 chat 后标记 acted，忙完即使数值仍低也不再重复复查
  {
    const dir = mkdtempSync(join(tmpdir(), 'life-fix93-low-acted-'));
    let nowDate = new Date(2026, 11, 19, 13, 0, 0);
    const { world, host, pushed } = makeWorld(dir, () => nowDate);
    try {
      await world.start(host);
      world.state.vitals = { food: 90, energy: 80, clean: 90, fun: 9, social: 16 };
      world.state.nagged = {};
      world.state.deferred = ['social'];
      world.state.deferredCritical = ['fun'];
      world.state.activity = busyActivity(nowDate);
      world.state.updatedAt = nowDate.toISOString();
      await world.tick();
      const ev = lowEvents(pushed)[0];
      world.onEventsSettled([ev], 'delivered');

      // 她真的开始 chat：活动进行中（即使 1 分钟后仍偏低，也属于「实际开做」）
      world.state.activity = {
        kind: 'act', id: 'chat', label: '跟人闲聊几句',
        from: nowDate.toISOString(),
        until: new Date(nowDate.getTime() + 20 * 60_000).toISOString(),
        minutes: 20, perMin: { social: 18 / 20, fun: 5 / 20, energy: -2 / 20 },
      };
      world.state.updatedAt = new Date(nowDate.getTime() - 60_000).toISOString();
      await world.tick();
      assert.equal(world.state.nagged['low:acted:fun'], '1', 'chat 对娱乐有正收益，记录实际开做');
      assert.equal(world.state.nagged['low:acted:social'], '1', 'chat 对社交有正收益，记录实际开做');

      world.state.activity = null;
      world.state.vitals.fun = 10;
      world.state.vitals.social = 16;
      nowDate = new Date(nowDate.getTime() + 3 * 60 * 60_000);
      world.state.updatedAt = nowDate.toISOString();
      await world.tick();
      assert.equal(lowEvents(pushed).length, 1, '实际开做后不再重复催复查');
    } finally {
      await world.stop();
      rmSync(dir, { recursive: true, force: true });
    }
  }

  // 3) 分时恢复：忙后数值已回升到安全线，不补发复查并清空跟进状态
  {
    const dir = mkdtempSync(join(tmpdir(), 'life-fix93-low-recover-'));
    let nowDate = new Date(2026, 11, 19, 14, 0, 0);
    const { world, host, pushed } = makeWorld(dir, () => nowDate);
    try {
      await world.start(host);
      world.state.vitals = { food: 90, energy: 80, clean: 90, fun: 9, social: 16 };
      world.state.nagged = {};
      world.state.deferred = ['social'];
      world.state.deferredCritical = ['fun'];
      world.state.activity = busyActivity(nowDate);
      world.state.updatedAt = nowDate.toISOString();
      await world.tick();
      const ev = lowEvents(pushed)[0];
      world.onEventsSettled([ev], 'delivered');

      world.state.activity = null;
      world.state.vitals.fun = 38;
      world.state.vitals.social = 42;
      nowDate = new Date(nowDate.getTime() + 25 * 60_000);
      world.state.updatedAt = nowDate.toISOString();
      await world.tick();
      assert.equal(lowEvents(pushed).length, 1, '数值回升后不补发复查');
      const lowKeys = Object.keys(world.state.nagged).filter((k) => k.startsWith('low:') && (k.endsWith(':fun') || k.endsWith(':social')));
      assert.deepEqual(lowKeys, [], '恢复即停止跟进并清空状态');
    } finally {
      await world.stop();
      rmSync(dir, { recursive: true, force: true });
    }
  }
});

test('④ 睡眠不催；旅途中复查只列随地可做的免费轻量选择', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'life-fix93-low-trip-sleep-'));
  let nowDate = new Date(2026, 11, 19, 15, 0, 0);
  writeFileSync(join(dir, 'journey-public.json'), JSON.stringify({
    schema: 1,
    updatedAt: nowDate.toISOString(),
    clock: { worldNow: nowDate.toISOString(), speed: 1 },
    phase: 'staying',
    hotelTier: 'view',
    city: { id: 'jiayuguan', name: '嘉峪关', timezone: 'Asia/Shanghai' },
  }), 'utf8');
  const { world, host, pushed } = makeWorld(dir, () => nowDate);
  try {
    await world.start(host);
    world.state.vitals = { food: 90, energy: 80, clean: 90, fun: 9, social: 16 };
    world.state.nagged = {};
    world.state.deferred = ['social'];
    world.state.deferredCritical = ['fun'];
    world.state.activity = busyActivity(nowDate);
    world.state.updatedAt = nowDate.toISOString();
    await world.tick();
    const ev = lowEvents(pushed)[0];
    assert.ok(ev);
    world.onEventsSettled([ev], 'delivered');

    world.state.activity = null;
    nowDate = new Date(nowDate.getTime() + 10 * 60_000);
    world.state.updatedAt = nowDate.toISOString();
    await world.tick();
    const rechecks = lowEvents(pushed);
    assert.equal(rechecks.length, 2);
    const txt = rechecks[1].text;
    assert.match(txt, /^\[低值复查\]/);
    assert.match(txt, /chat .*免费，20分钟/);
    assert.match(txt, /study .*免费，60分钟/);
    assert.match(txt, /旅途中只列随时可做的轻量选择/);
    assert.doesNotMatch(txt, /\b(meet|play|market|pond)\b/, '旅行中不推荐收费/跨场景项');
    assert.equal(world.state.activity, null);

    // 睡眠中不催复查（即使数值仍低且冷却已过）
    world.state.asleepFrom = nowDate.toISOString();
    world.state.asleepUntil = new Date(nowDate.getTime() + 8 * 3_600_000).toISOString();
    nowDate = new Date(nowDate.getTime() + 3 * 3_600_000);
    world.state.updatedAt = nowDate.toISOString();
    await world.tick();
    assert.equal(lowEvents(pushed).length, 2, '睡眠中绝不补发低值复查');
  } finally {
    await world.stop();
    rmSync(dir, { recursive: true, force: true });
  }
});

test('④ 老档兼容：仅有旧当天 crit:fun 与 social 送达标记时，忙后醒闲仍合并复判；守拒绝/冷却/恢复', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'life-fix93-low-legacy-'));
  let nowDate = new Date(2026, 11, 19, 16, 0, 0);
  const { world, host, pushed } = makeWorld(dir, () => nowDate);
  try {
    await world.start(host);
    const today = localDateKey(nowDate);
    world.state.vitals = { food: 90, energy: 80, clean: 90, fun: 9, social: 16 };
    // 老档仅有旧格式当天送达标记（无 low:delivered/next）
    world.state.nagged = { 'crit:fun': today, social: today };
    world.state.activity = busyActivity(nowDate);
    world.state.updatedAt = nowDate.toISOString();
    await world.tick();
    assert.equal(lowEvents(pushed).length, 0, '忙时旧标记不重复推送、不抢跑');

    world.state.activity = null;
    nowDate = new Date(nowDate.getTime() + 10 * 60_000);
    world.state.updatedAt = nowDate.toISOString();
    await world.tick();
    const legacyRechecks = lowEvents(pushed);
    assert.equal(legacyRechecks.length, 1, '旧格式 crit:fun + social 标记在忙后醒闲应补一次合并复查');
    assert.match(legacyRechecks[0].text, /^\[低值复查\]/);
    assert.match(legacyRechecks[0].text, /娱乐 9（很缺）/);
    assert.match(legacyRechecks[0].text, /社交 16（偏低）/);
    world.onEventsSettled([legacyRechecks[0]], 'delivered');
    assert.ok(world.state.nagged['low:delivered:fun']);
    assert.ok(Number(world.state.nagged['low:next:fun']) > nowDate.getTime(), '复查送达后写入冷却');

    // 冷却期内不再复判
    nowDate = new Date(nowDate.getTime() + 10 * 60_000);
    world.state.updatedAt = nowDate.toISOString();
    await world.tick();
    assert.equal(lowEvents(pushed).length, 1, '冷却未到不得重复复查');

    // 恢复后守门：即使旧标记仍在当天，再掉回低值也不得凭旧标记再次触发
    world.state.vitals.fun = 40;
    world.state.vitals.social = 45;
    nowDate = new Date(nowDate.getTime() + 10 * 60_000);
    world.state.updatedAt = nowDate.toISOString();
    await world.tick();
    world.state.vitals.fun = 9;
    world.state.vitals.social = 16;
    nowDate = new Date(nowDate.getTime() + 10 * 60_000);
    world.state.updatedAt = nowDate.toISOString();
    await world.tick();
    assert.equal(lowEvents(pushed).length, 1, '恢复后旧标记不得再次触发复查');
  } finally {
    await world.stop();
    rmSync(dir, { recursive: true, force: true });
  }
});
