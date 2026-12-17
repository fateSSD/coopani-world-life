/**
 * 单 28 Life 侧：旅行当地时间与鱼生时钟对齐。
 *
 * 覆盖：
 * 1. readJourney 读 journey 真实 `city.timezone`（兼容旧 `city.tz` 兜底）与偏移；
 * 2. 多时区（LA/London/Tokyo/Auckland/Shanghai）+ 跨 DST：life.now / life_status /
 *    面板 clock+dayPart / diaryLine 与 journey localMoment 对齐，不依赖跑测机时区；
 * 3. 跨时区 1x：statusText 不再说「钟跟你一致」，改为时区差；
 * 4. 断更 / 未装 / 无 updatedAt 旧快照的既有回退契约回归。
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { LIFE_DEFAULTS } from '../src/config.ts';
import {
  DAYPART_LABEL, JOURNEY_CLOCK_STALE_SEC, clockGapHours, dayPartOfHour,
  herLocalClock, herLocalClockOf, herLocalMoment, herNow, journeyTzOffsetMin, readJourney,
} from '../src/bridge.ts';
import { localDateKey } from '../src/state.ts';
import { LifeWorld } from '../src/world.ts';

function mkDir(prefix = 'life-s28-tz-') {
  return mkdtempSync(join(tmpdir(), prefix));
}

function silentHost(events = []) {
  return {
    log: { trace() {}, debug() {}, info() {}, warn() {}, error() {} },
    pushEvent: async (e) => {
      const env = { ...e, cursor: events.length + 1 };
      events.push(env);
      return env;
    },
    store: {},
    drainPendingEvents: async () => [],
    broadcastState: () => {},
  };
}

function writeJourney(dir, raw) {
  writeFileSync(join(dir, 'journey-public.json'), JSON.stringify(raw), 'utf8');
}

/** journey 真实 publicSnapshot 的城市/时钟形状（字段名是 city.timezone，不是 city.tz）。 */
function snapshotShape({ tz, worldNow, updatedAt, phase = 'staying', id = 'testcity', name = '测试城' }) {
  return {
    schema: 'coopani-journey-public/v1',
    phase,
    city: { id, name, timezone: tz },
    clock: { worldNow, speed: 1 },
    ...(updatedAt ? { updatedAt } : {}),
  };
}

/** 与 journey localMoment 同口径的独立参考实现（Intl + 当地墙钟，不依赖本机时区）。 */
function refLocalMoment(at, tz) {
  const dtf = new Intl.DateTimeFormat('en-US', {
    timeZone: tz,
    hourCycle: 'h23',
    year: 'numeric', month: '2-digit', day: '2-digit',
    hour: '2-digit', minute: '2-digit',
  });
  const parts = dtf.formatToParts(at);
  const num = (type) => Number(parts.find((x) => x.type === type)?.value);
  const pad = (n) => String(n).padStart(2, '0');
  const hour = num('hour');
  const minute = num('minute');
  const dateKey = `${String(num('year')).padStart(4, '0')}-${pad(num('month'))}-${pad(num('day'))}`;
  return { dateKey, hour, minute, dayPart: dayPartOfHour(hour) };
}

async function withWorld(dir, now, fn, extraCfg = {}) {
  const world = new LifeWorld({
    cfg: { ...LIFE_DEFAULTS(), enabled: true, ...extraCfg },
    dataDir: dir,
    botName: '大肥鱼',
    now: () => now,
  });
  await world.start(silentHost());
  try {
    return await fn(world);
  } finally {
    await world.stop();
  }
}

test('单28-1：readJourney 读 city.timezone 优先、city.tz 旧夹具兜底，LA 偏移为 -960（本机 UTC+8 基线）', () => {
  const dir = mkDir('life-s28-field-');
  const now = new Date('2026-12-17T07:00:00.000Z');
  try {
    // journey 真实 publicSnapshot 形状：只有 city.timezone
    writeJourney(dir, snapshotShape({
      tz: 'America/Los_Angeles',
      worldNow: '2026-12-17T07:00:00.000Z',
      updatedAt: now.toISOString(),
      id: 'losangeles', name: '洛杉矶',
    }));
    const j = readJourney(dir, now);
    assert.equal(j.installed, true);
    assert.equal(j.cityTz, 'America/Los_Angeles');
    const hostOffMin = -now.getTimezoneOffset();
    assert.equal(journeyTzOffsetMin(j, now), -480 - hostOffMin);
    if (hostOffMin === 480) assert.equal(journeyTzOffsetMin(j, now), -960);
    const hm = herLocalMoment(j, now);
    assert.equal(hm.dateKey, '2026-12-16');
    assert.equal(hm.hour, 23);
    assert.equal(hm.minute, 0);
    assert.equal(hm.dayPart, 'night');
    assert.equal(hm.tzOffsetMin, -480 - hostOffMin);

    // 旧夹具：只有 city.tz 仍兼容
    writeJourney(dir, {
      schema: 'coopani-journey-public/v1',
      phase: 'staying',
      city: { id: 'losangeles', name: '洛杉矶', tz: 'America/Los_Angeles' },
      clock: { worldNow: '2026-12-17T07:00:00.000Z', speed: 1 },
      updatedAt: now.toISOString(),
    });
    const jOld = readJourney(dir, now);
    assert.equal(jOld.cityTz, 'America/Los_Angeles');
    assert.equal(journeyTzOffsetMin(jOld, now), -480 - hostOffMin);

    // 伦敦冬令时（UTC+0）必须被识别为真实 0 偏移，而不是「没时区」
    writeJourney(dir, snapshotShape({
      tz: 'Europe/London',
      worldNow: '2026-12-17T07:00:00.000Z',
      updatedAt: now.toISOString(),
      id: 'london', name: '伦敦',
    }));
    const jLondon = readJourney(dir, now);
    assert.equal(jLondon.cityTz, 'Europe/London');
    assert.equal(journeyTzOffsetMin(jLondon, now), 0 - hostOffMin);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('单28-2：多时区 + 跨 DST，life.now/life_status/面板/diaryLine 与 journey localMoment 一致', async () => {
  const cases = [
    // 五个目的地时区（同一 UTC 瞬间）
    { tz: 'America/Los_Angeles', utc: '2026-12-17T07:00:00.000Z', date: '2026-12-16', hour: 23, minute: 0, part: 'night' },
    { tz: 'Europe/London', utc: '2026-12-17T07:00:00.000Z', date: '2026-12-17', hour: 7, minute: 0, part: 'morning' },
    { tz: 'Asia/Tokyo', utc: '2026-12-17T07:00:00.000Z', date: '2026-12-17', hour: 16, minute: 0, part: 'afternoon' },
    { tz: 'Pacific/Auckland', utc: '2026-12-17T07:00:00.000Z', date: '2026-12-17', hour: 20, minute: 0, part: 'night' },
    { tz: 'Asia/Shanghai', utc: '2026-12-17T07:00:00.000Z', date: '2026-12-17', hour: 15, minute: 0, part: 'afternoon' },
    // 跨 DST：LA 2026-03-08 春进（PST -8 -> PDT -7）、2026-11-01 秋退（PDT -7 -> PST -8）
    { tz: 'America/Los_Angeles', utc: '2026-03-08T09:30:00.000Z', date: '2026-03-08', hour: 1, minute: 30, part: 'late' },
    { tz: 'America/Los_Angeles', utc: '2026-03-08T10:30:00.000Z', date: '2026-03-08', hour: 3, minute: 30, part: 'late' },
    { tz: 'America/Los_Angeles', utc: '2026-11-01T08:30:00.000Z', date: '2026-11-01', hour: 1, minute: 30, part: 'late' },
    { tz: 'America/Los_Angeles', utc: '2026-11-01T09:30:00.000Z', date: '2026-11-01', hour: 1, minute: 30, part: 'late' },
    // 伦敦 2026-03-29 春进（GMT -> BST）
    { tz: 'Europe/London', utc: '2026-03-29T00:30:00.000Z', date: '2026-03-29', hour: 0, minute: 30, part: 'late' },
    { tz: 'Europe/London', utc: '2026-03-29T01:30:00.000Z', date: '2026-03-29', hour: 2, minute: 30, part: 'late' },
  ];

  for (const c of cases) {
    const dir = mkDir('life-s28-tz-');
    const now = new Date(c.utc);
    try {
      writeJourney(dir, snapshotShape({
        tz: c.tz,
        worldNow: c.utc,
        updatedAt: now.toISOString(),
        phase: 'staying',
        id: c.tz.replace(/[^a-z]/gi, '').toLowerCase(),
        name: c.tz,
      }));
      const j = readJourney(dir, now);
      const ref = refLocalMoment(new Date(c.utc), c.tz);
      assert.deepEqual(
        { dateKey: ref.dateKey, hour: ref.hour, minute: ref.minute, dayPart: ref.dayPart },
        { dateKey: c.date, hour: c.hour, minute: c.minute, dayPart: c.part },
        `${c.tz} ${c.utc} 参考 localMoment 应命中显式期望`,
      );

      const hm = herLocalMoment(j, now);
      assert.equal(hm.dateKey, ref.dateKey, `${c.tz} ${c.utc} 日期应为当地日`);
      assert.equal(hm.hour, ref.hour, `${c.tz} ${c.utc} 小时应为当地小时`);
      assert.equal(hm.minute, ref.minute, `${c.tz} ${c.utc} 分钟应为当地分钟`);
      assert.equal(hm.dayPart, ref.dayPart, `${c.tz} ${c.utc} 时段应为当地时段`);

      const expectLabel = DAYPART_LABEL[ref.dayPart];
      const hhmm = `${String(ref.hour).padStart(2, '0')}:${String(ref.minute).padStart(2, '0')}`;
      const expectLifeNow = `${ref.dateKey} ${expectLabel}`;

      await withWorld(dir, now, async (world) => {
        const vars = world.envPromptVars();
        assert.equal(vars['life.now'], expectLifeNow, `${c.tz} ${c.utc} life.now 应对齐当地`);

        const status = await world.tools().find((t) => t.name === 'life_status').handler({});
        assert.ok(
          status.text.includes(`时间：${expectLabel}（当前时刻 ${hhmm}）`),
          `${c.tz} ${c.utc} life_status 时间行应对齐当地：${status.text.split('\n')[0]}`,
        );

        const panel = await world.panelInvoke('now', 'snapshot');
        assert.equal(panel.clock, hhmm, `${c.tz} ${c.utc} 面板 clock 应为当地时刻`);
        assert.equal(panel.dayPart, expectLabel, `${c.tz} ${c.utc} 面板 dayPart 应为当地时段`);
        assert.equal(panel.herLocalDateKey, ref.dateKey, `${c.tz} ${c.utc} 面板应另给当地日期`);
        assert.equal(panel.herLocalClock, hhmm);
        assert.equal(panel.herNow, new Date(c.utc).toISOString(), 'herNow 保留瞬时 ISO');

        // 仅对跨时区且本地偏移非零的用例校验时区差提示；同区用例仍可为「钟跟你一致」
        if (hm.tzOffsetMin !== 0) {
          assert.doesNotMatch(status.text, /钟跟你一致/, `${c.tz} 跨时区不得再写钟跟你一致`);
          const tzH = Math.round((hm.tzOffsetMin / 60) * 100) / 100;
          assert.ok(
            status.text.includes(`时区差 ${tzH > 0 ? '+' : ''}${tzH} 小时`),
            `${c.tz} 应写明时区差（实际 ${hm.tzOffsetMin} 分钟）：${status.text.split('\n')[1]}`,
          );
          assert.ok(vars['life.here'].includes(`当地 ${hhmm}`), `${c.tz} life.here 可附当地钟点`);
        }
      });
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  }
});

test('单28-3：北京主机 15:00 周四 / LA 23:00 周三，life 显示夜里 23:00 与 12-16，1x 不报钟一致', async () => {
  const dir = mkDir('life-s28-scene-');
  const now = new Date('2026-12-17T07:00:00.000Z');
  try {
    writeJourney(dir, snapshotShape({
      tz: 'America/Los_Angeles',
      worldNow: '2026-12-17T07:00:00.000Z',
      updatedAt: now.toISOString(),
      id: 'losangeles', name: '洛杉矶',
    }));
    const j = readJourney(dir, now);
    // 1x 倍速：worldNow 与真实时间一致，clockGapHours 为 0；时区差单独表达
    assert.equal(clockGapHours(j, now), 0);
    assert.equal(journeyTzOffsetMin(j, now), -480 - (-now.getTimezoneOffset()));

    await withWorld(dir, now, async (world) => {
      const vars = world.envPromptVars();
      assert.equal(vars['life.now'], '2026-12-16 夜里');
      assert.match(vars['life.here'], /在洛杉矶/);
      assert.match(vars['life.here'], /当地 23:00/);

      const status = await world.tools().find((t) => t.name === 'life_status').handler({});
      assert.match(status.text, /时间：夜里（当前时刻 23:00）/);
      assert.match(status.text, /时区差 -16 小时/);
      assert.doesNotMatch(status.text, /钟跟你一致/);
      assert.doesNotMatch(status.text, /下午/);

      const panel = await world.panelInvoke('now', 'snapshot');
      assert.equal(panel.clock, '23:00');
      assert.equal(panel.dayPart, '夜里');
      assert.equal(panel.herLocalDateKey, '2026-12-16');
      assert.equal(panel.herNow, '2026-12-17T07:00:00.000Z');
    });
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('单28-4：diaryLine / 默认日记日期按她的当地日（LA 23:00 → 12-16，而非主机 12-17）', async () => {
  const dir = mkDir('life-s28-diary-');
  const now = new Date('2026-12-17T07:00:00.000Z');
  try {
    writeJourney(dir, snapshotShape({
      tz: 'America/Los_Angeles',
      worldNow: '2026-12-17T07:00:00.000Z',
      updatedAt: now.toISOString(),
      phase: 'home',
      id: 'losangeles', name: '洛杉矶',
    }));
    assert.equal(localDateKey(now), '2026-12-17', '主机本机自然日基线为 12-17（Asia/Shanghai）');
    await withWorld(dir, now, async (world) => {
      assert.equal(
        world.envPromptVars()['life.diary'],
        '日记：今天未写（可结合流水第一人称记入 life_diary(action="write")）',
        '她当地 23:00 已过晚间线，不应说「晚上再写」',
      );
      // 默认写日记：应落到她当地日期 2026-12-16，而不是主机自然日 2026-12-17
      const diaryTool = world.tools().find((t) => t.name === 'life_diary');
      const wr = await diaryTool.handler({ action: 'write', body: '洛杉矶的深夜，窗外很安静。' });
      assert.equal(wr.text.includes('写好了'), true, wr.text);
      assert.ok(world.diary.read('2026-12-16'), '日记应存到她当地日期 12-16');
      assert.equal(world.diary.read('2026-12-17'), null, '不得按主机自然日存到 12-17');
      assert.equal(world.envPromptVars()['life.diary'], '日记：今天已写');
    }, { diaryEnabled: true });
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('单28-5：回归——未装/断更回退本机真实时间；无 updatedAt 旧快照保持原冻结世界钟 + city.tz 兼容', async () => {
  const now = new Date('2026-12-17T07:00:00.000Z');
  const hostDate = localDateKey(now);
  const hostHour = now.getHours();
  const hostLabel = DAYPART_LABEL[dayPartOfHour(hostHour)];
  const hostClock = `${String(hostHour).padStart(2, '0')}:${String(now.getMinutes()).padStart(2, '0')}`;

  // 1) 未装 journey
  {
    const dir = mkDir('life-s28-none-');
    try {
      const j = readJourney(dir, now);
      assert.equal(j.installed, false);
      const hm = herLocalMoment(j, now);
      assert.equal(hm.dateKey, hostDate);
      assert.equal(hm.hour, hostHour);
      assert.equal(hm.tzOffsetMin, 0);
      await withWorld(dir, now, async (world) => {
        assert.equal(world.envPromptVars()['life.now'], `${hostDate} ${hostLabel}`);
        const status = await world.tools().find((t) => t.name === 'life_status').handler({});
        assert.ok(status.text.includes(`时间：${hostLabel}（当前时刻 ${hostClock}）`));
        const panel = await world.panelInvoke('now', 'snapshot');
        assert.equal(panel.clock, hostClock);
        assert.equal(panel.dayPart, hostLabel);
      });
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  }

  // 2) 断更（> JOURNEY_CLOCK_STALE_SEC）：回退本机真实时间
  {
    const dir = mkDir('life-s28-stale-');
    try {
      writeJourney(dir, snapshotShape({
        tz: 'America/Los_Angeles',
        worldNow: '2026-12-10T03:15:00.000Z',
        updatedAt: new Date(now.getTime() - (JOURNEY_CLOCK_STALE_SEC + 60) * 1000).toISOString(),
        id: 'losangeles', name: '洛杉矶',
      }));
      const j = readJourney(dir, now);
      assert.equal(j.clockStale, true);
      assert.equal(herNow(j, now).getTime(), now.getTime());
      assert.equal(journeyTzOffsetMin(j, now), 0);
      const hm = herLocalMoment(j, now);
      assert.equal(hm.dateKey, hostDate);
      assert.equal(hm.hour, hostHour);
      assert.equal(hm.tzOffsetMin, 0);
      await withWorld(dir, now, async (world) => {
        assert.equal(world.envPromptVars()['life.now'], `${hostDate} ${hostLabel}`);
        const status = await world.tools().find((t) => t.name === 'life_status').handler({});
        assert.ok(status.text.includes(`时间：${hostLabel}（当前时刻 ${hostClock}）`));
        assert.doesNotMatch(status.text, /钟比你(慢|快)/);
        const panel = await world.panelInvoke('now', 'snapshot');
        assert.equal(panel.clock, hostClock);
        assert.equal(panel.dayPart, hostLabel);
      });
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  }

  // 3) 无 updatedAt 旧快照：既有判据保持冻结 worldNow（无法判为断更），city.tz 仍兜底解析
  {
    const dir = mkDir('life-s28-legacy-');
    try {
      const frozen = '2026-12-10T03:15:00.000Z';
      writeJourney(dir, {
        schema: 'coopani-journey-public/v1',
        phase: 'staying',
        city: { id: 'london', name: '伦敦', tz: 'Europe/London' },
        clock: { worldNow: frozen, speed: 1 },
      });
      const j = readJourney(dir, now);
      assert.equal(j.installed, true);
      assert.equal(j.clockStale, false);
      assert.equal(j.staleSec, 0);
      assert.equal(j.cityTz, 'Europe/London');
      assert.equal(herNow(j, now).getTime(), Date.parse(frozen));
      const hm = herLocalMoment(j, now);
      assert.equal(hm.dateKey, '2026-12-10');
      assert.equal(hm.hour, 3);
      assert.equal(hm.minute, 15);
      assert.equal(hm.dayPart, 'late');
      await withWorld(dir, now, async (world) => {
        assert.equal(world.envPromptVars()['life.now'], '2026-12-10 深夜');
        assert.equal(world.envPromptVars()['life.here'], '在伦敦 · 当地 03:15');
        const status = await world.tools().find((t) => t.name === 'life_status').handler({});
        assert.ok(status.text.includes('时间：深夜（当前时刻 03:15）'));
      });
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  }
});

test('单28-6：dayPart 20:00 起与 journey 对齐为夜里（18-20 傍晚 / >=20 夜里）', () => {
  assert.equal(dayPartOfHour(16), 'afternoon');
  assert.equal(dayPartOfHour(17), 'afternoon');
  assert.equal(dayPartOfHour(18), 'evening');
  assert.equal(dayPartOfHour(19), 'evening');
  assert.equal(dayPartOfHour(20), 'night');
  assert.equal(dayPartOfHour(21), 'night');
  assert.equal(DAYPART_LABEL[dayPartOfHour(20)], '夜里');
});

/** 本机时区 HH:MM（回退旧行为对照，不依赖跑测机时区）。 */
function hostHm(ms) {
  const d = new Date(ms);
  return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
}

test('单28-7：herLocalClockOf 纯函数按 cityTz 输出 HH:MM，午夜归一 00:00；未装/断更回退本机', () => {
  const now = new Date('2026-12-17T07:00:00.000Z');
  const dir = mkDir('life-s28-r1-clock-');
  try {
    writeJourney(dir, snapshotShape({
      tz: 'America/Los_Angeles',
      worldNow: '2026-12-17T07:00:00.000Z',
      updatedAt: now.toISOString(),
      id: 'losangeles', name: '洛杉矶',
    }));
    const jLa = readJourney(dir, now);
    assert.equal(herLocalClockOf(jLa, Date.parse('2026-12-17T07:00:00.000Z')), '23:00');
    assert.equal(herLocalClockOf(jLa, Date.parse('2026-12-17T08:00:00.000Z')), '00:00', '午夜归一为 00:00 而非 24:00');
    assert.equal(herLocalClockOf(jLa, NaN), '--:--');
    assert.equal(herLocalClock(jLa, now), '23:00');

    // 伦敦冬令时
    writeJourney(dir, snapshotShape({
      tz: 'Europe/London',
      worldNow: '2026-12-17T07:00:00.000Z',
      updatedAt: now.toISOString(),
      id: 'london', name: '伦敦',
    }));
    assert.equal(herLocalClockOf(readJourney(dir, now), Date.parse('2026-12-17T07:00:00.000Z')), '07:00');

    // 断更：回退本机
    writeJourney(dir, snapshotShape({
      tz: 'America/Los_Angeles',
      worldNow: '2026-12-10T03:15:00.000Z',
      updatedAt: new Date(now.getTime() - (JOURNEY_CLOCK_STALE_SEC + 60) * 1000).toISOString(),
      id: 'losangeles', name: '洛杉矶',
    }));
    const jStale = readJourney(dir, now);
    assert.equal(jStale.clockStale, true);
    assert.equal(herLocalClockOf(jStale, Date.parse('2026-12-17T07:00:00.000Z')), hostHm(Date.parse('2026-12-17T07:00:00.000Z')));

    // 未装：回退本机
    const emptyDir = mkDir('life-s28-r1-clock-empty-');
    try {
      const jNone = readJourney(emptyDir, now);
      assert.equal(jNone.installed, false);
      assert.equal(herLocalClockOf(jNone, Date.parse('2026-12-17T07:00:00.000Z')), hostHm(Date.parse('2026-12-17T07:00:00.000Z')));
    } finally {
      rmSync(emptyDir, { recursive: true, force: true });
    }
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('单28-8：LA 当地 23:00，life_act tea 回执 23:45、sleep 回执与 life.state 为次日 07:00', async () => {
  const now = new Date('2026-12-17T07:00:00.000Z');

  // tea 45 分钟：07:00Z → 07:45Z，LA 23:45（主机北京 15:45）
  {
    const dir = mkDir('life-s28-r1-tea-');
    try {
      writeJourney(dir, snapshotShape({
        tz: 'America/Los_Angeles',
        worldNow: '2026-12-17T07:00:00.000Z',
        updatedAt: now.toISOString(),
        id: 'losangeles', name: '洛杉矶',
      }));
      await withWorld(dir, now, async (world) => {
        const j = readJourney(dir, now);
        const res = await world.tools().find((t) => t.name === 'life_act').handler({ kind: 'tea' });
        const endMs = Date.parse(world.state.activity?.until ?? '');
        assert.equal(herLocalClockOf(j, endMs), '23:45');
        assert.match(res.text, /大约 23:45 做完/, res.text);
        assert.doesNotMatch(res.text, /15:45/, res.text);
        assert.doesNotMatch(res.text, /15:\d{2}/, res.text);
      });
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  }

  // sleep 8 小时：07:00Z → 次日 15:00Z，LA 07:00（主机北京 23:00）
  {
    const dir = mkDir('life-s28-r1-sleep-');
    try {
      writeJourney(dir, snapshotShape({
        tz: 'America/Los_Angeles',
        worldNow: '2026-12-17T07:00:00.000Z',
        updatedAt: now.toISOString(),
        id: 'losangeles', name: '洛杉矶',
      }));
      await withWorld(dir, now, async (world) => {
        const j = readJourney(dir, now);
        const res = await world.tools().find((t) => t.name === 'life_act').handler({ kind: 'sleep' });
        const wakeMs = Date.parse(world.state.asleepUntil ?? '');
        assert.equal(herLocalClockOf(j, wakeMs), '07:00');
        assert.match(res.text, /大约 07:00/, res.text);
        assert.doesNotMatch(res.text, /23:00/, res.text);

        const vars = world.envPromptVars();
        assert.match(vars['life.state'], /07:00/, vars['life.state']);
        assert.doesNotMatch(vars['life.state'], /23:00/, vars['life.state']);

        const status = await world.tools().find((t) => t.name === 'life_status').handler({});
        assert.match(status.text, /在睡【睡眠中 · 约 07:00 醒】/, status.text);
        assert.doesNotMatch(status.text, /约 23:00/, status.text);
      });
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  }
});

test('单28-9：life_work / life_cert / life_course_attend 回执含 LA 当地 HH:MM（对齐 herLocalClockOf）', async () => {
  const now = new Date('2026-12-17T07:00:00.000Z');

  // life_work：LA staying，搬货（anywhere）240 分钟 → 11:00Z → LA 03:00
  {
    const dir = mkDir('life-s28-r1-work-');
    try {
      writeJourney(dir, snapshotShape({
        tz: 'America/Los_Angeles',
        worldNow: '2026-12-17T07:00:00.000Z',
        updatedAt: now.toISOString(),
        id: 'losangeles', name: '洛杉矶',
      }));
      await withWorld(dir, now, async (world) => {
        const j = readJourney(dir, now);
        const res = await world.tools().find((t) => t.name === 'life_work').handler({ what: '搬货' });
        const endMs = Date.parse(world.state.activity?.until ?? '');
        assert.ok(Number.isFinite(endMs), res.text);
        const local = herLocalClockOf(j, endMs);
        assert.equal(local, '03:00');
        assert.ok(res.text.includes(`预计 ${local} 收工`), res.text);
        assert.doesNotMatch(res.text, /15:00/, res.text);
      });
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  }

  // life_cert：考证限常驻家，用 home 快照 + city.timezone=LA 验证回执走当地钟；健康证 45 分钟 → LA 23:45
  {
    const dir = mkDir('life-s28-r1-cert-');
    try {
      writeJourney(dir, snapshotShape({
        tz: 'America/Los_Angeles',
        worldNow: '2026-12-17T07:00:00.000Z',
        updatedAt: now.toISOString(),
        phase: 'home',
        id: 'losangeles', name: '洛杉矶',
      }));
      await withWorld(dir, now, async (world) => {
        const j = readJourney(dir, now);
        const res = await world.tools().find((t) => t.name === 'life_growth')
          .handler({ kind: 'cert', action: 'exam', cert: '健康证' });
        const endMs = Date.parse(world.state.activity?.until ?? '');
        assert.ok(Number.isFinite(endMs), res.text);
        const local = herLocalClockOf(j, endMs);
        assert.equal(local, '23:45');
        assert.ok(res.text.includes(`大约 ${local} 出成绩`), res.text);
        assert.doesNotMatch(res.text, /15:45/, res.text);
      });
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  }

  // life_course_attend：LA staying，报线上可上的音乐基础班，60 分钟 → 08:00Z → LA 次日 00:00
  {
    const dir = mkDir('life-s28-r1-course-');
    try {
      writeJourney(dir, snapshotShape({
        tz: 'America/Los_Angeles',
        worldNow: '2026-12-17T07:00:00.000Z',
        updatedAt: now.toISOString(),
        id: 'losangeles', name: '洛杉矶',
      }));
      await withWorld(dir, now, async (world) => {
        const j = readJourney(dir, now);
        const growth = world.tools().find((t) => t.name === 'life_growth');
        const enroll = await growth.handler({ kind: 'enroll', domain: 'music', tier: 'basic' });
        assert.match(enroll.text, /报好了/, enroll.text);
        const res = await growth.handler({ kind: 'attend', course_id: 'music' });
        const endMs = Date.parse(world.state.activity?.until ?? '');
        assert.ok(Number.isFinite(endMs), res.text);
        const local = herLocalClockOf(j, endMs);
        assert.equal(local, '00:00');
        assert.ok(res.text.includes(`约 ${local} 下课`), res.text);
        assert.doesNotMatch(res.text, /16:00/, res.text);
      });
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  }
});

test('单28-10：断更 / 未装 / 无 cityTz 时回执与睡眠钟回退本机时间（旧行为）', async () => {
  const now = new Date('2026-12-17T07:00:00.000Z');
  const hostTeaEnd = hostHm(now.getTime() + 45 * 60_000);
  const hostWake = hostHm(now.getTime() + 8 * 3_600_000);

  // 1) 未装 journey
  {
    const dir = mkDir('life-s28-r1-none-');
    try {
      await withWorld(dir, now, async (world) => {
        const tea = await world.tools().find((t) => t.name === 'life_act').handler({ kind: 'tea' });
        assert.ok(tea.text.includes(`大约 ${hostTeaEnd} 做完`), tea.text);
      });
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
    const dir2 = mkDir('life-s28-r1-none-sleep-');
    try {
      await withWorld(dir2, now, async (world) => {
        const sleep = await world.tools().find((t) => t.name === 'life_act').handler({ kind: 'sleep' });
        assert.ok(sleep.text.includes(`大约 ${hostWake}`), sleep.text);
        assert.match(world.envPromptVars()['life.state'], new RegExp(hostWake));
      });
    } finally {
      rmSync(dir2, { recursive: true, force: true });
    }
  }

  // 2) 断更（updatedAt 超阈值）：即使 city.timezone 是 LA 也回退本机
  {
    const dir = mkDir('life-s28-r1-stale-');
    try {
      writeJourney(dir, snapshotShape({
        tz: 'America/Los_Angeles',
        worldNow: '2026-12-10T03:15:00.000Z',
        updatedAt: new Date(now.getTime() - (JOURNEY_CLOCK_STALE_SEC + 60) * 1000).toISOString(),
        id: 'losangeles', name: '洛杉矶',
      }));
      const j = readJourney(dir, now);
      assert.equal(j.clockStale, true);
      await withWorld(dir, now, async (world) => {
        const tea = await world.tools().find((t) => t.name === 'life_act').handler({ kind: 'tea' });
        assert.ok(tea.text.includes(`大约 ${hostTeaEnd} 做完`), tea.text);
        const endMs = Date.parse(world.state.activity?.until ?? '');
        assert.equal(herLocalClockOf(j, endMs), hostTeaEnd);
      });
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  }

  // 3) 已装且未断更但无 cityTz：回退本机
  {
    const dir = mkDir('life-s28-r1-notz-');
    try {
      writeJourney(dir, {
        schema: 'coopani-journey-public/v1',
        phase: 'staying',
        city: { id: 'nowhere', name: '无时区城' },
        clock: { worldNow: '2026-12-17T07:00:00.000Z', speed: 1 },
        updatedAt: now.toISOString(),
      });
      const j = readJourney(dir, now);
      assert.equal(j.cityTz, '');
      await withWorld(dir, now, async (world) => {
        const sleep = await world.tools().find((t) => t.name === 'life_act').handler({ kind: 'sleep' });
        assert.ok(sleep.text.includes(`大约 ${hostWake}`), sleep.text);
        const wakeMs = Date.parse(world.state.asleepUntil ?? '');
        assert.equal(herLocalClockOf(j, wakeMs), hostWake);
        assert.match(world.envPromptVars()['life.state'], new RegExp(hostWake));
      });
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  }
});

test('单28-11：LA 睡着拒绝文案全部走当地钟（work/growth/move/buy），断更/未装回退本机', async () => {
  const now = new Date('2026-12-17T07:00:00.000Z');
  const hostWake = hostHm(now.getTime() + 8 * 3_600_000);

  // 1) LA staying：当地 23:00 睡下 → 醒来是当地次日 07:00（主机北京 23:00）
  {
    const dir = mkDir('life-s28-r1-refusal-la-');
    try {
      writeJourney(dir, snapshotShape({
        tz: 'America/Los_Angeles',
        worldNow: '2026-12-17T07:00:00.000Z',
        updatedAt: now.toISOString(),
        id: 'losangeles', name: '洛杉矶',
      }));
      await withWorld(dir, now, async (world) => {
        const tools = new Map(world.tools().map((t) => [t.name, t]));
        const sleep = await tools.get('life_act').handler({ kind: 'sleep' });
        assert.match(sleep.text, /大约 07:00/, sleep.text);
        assert.equal(world.state.asleepUntil, '2026-12-17T15:00:00.000Z');

        const eat = await tools.get('life_act').handler({ kind: 'eat' });
        assert.match(eat.text, /约 07:00 醒/, eat.text);
        assert.doesNotMatch(eat.text, /约 23:00 醒/, eat.text);

        const checks = [
          ['life_work', { what: '搬货' }],
          ['life_growth', { kind: 'cert', action: 'exam', cert: '健康证' }],
          ['life_growth', { kind: 'cert', action: 'renew', cert: '健康证' }],
          ['life_growth', { kind: 'attend', course_id: 'music' }],
          ['life_growth', { kind: 'learn', what: '家常菜入门' }],
          ['life_move', { tier: 'new' }],
          ['life_buy', {}],
        ];
        for (const [name, args] of checks) {
          const res = await tools.get(name).handler(args);
          const text = String(res?.text ?? res?.reason ?? '');
          assert.ok(text.includes('约 07:00 醒'), `${name} ${JSON.stringify(args)} -> ${text}`);
          assert.doesNotMatch(text, /约 23:00 醒/, `${name} ${JSON.stringify(args)} -> ${text}`);
        }
      });
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  }

  // 2) 断更：即使快照写着 LA，也回退本机钟
  {
    const dir = mkDir('life-s28-r1-refusal-stale-');
    try {
      writeJourney(dir, snapshotShape({
        tz: 'America/Los_Angeles',
        worldNow: '2026-12-10T03:15:00.000Z',
        updatedAt: new Date(now.getTime() - (JOURNEY_CLOCK_STALE_SEC + 60) * 1000).toISOString(),
        id: 'losangeles', name: '洛杉矶',
      }));
      await withWorld(dir, now, async (world) => {
        const tools = new Map(world.tools().map((t) => [t.name, t]));
        await tools.get('life_act').handler({ kind: 'sleep' });
        const work = await tools.get('life_work').handler({ what: '搬货' });
        assert.ok(String(work.text).includes(`约 ${hostWake} 醒`), work.text);
        const exam = await tools.get('life_growth').handler({ kind: 'cert', action: 'exam', cert: '健康证' });
        assert.ok(String(exam.text).includes(`约 ${hostWake} 醒`), exam.text);
      });
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  }

  // 3) 未装 journey：回退本机钟
  {
    const dir = mkDir('life-s28-r1-refusal-none-');
    try {
      await withWorld(dir, now, async (world) => {
        const tools = new Map(world.tools().map((t) => [t.name, t]));
        await tools.get('life_act').handler({ kind: 'sleep' });
        const work = await tools.get('life_work').handler({ what: '搬货' });
        assert.ok(String(work.text).includes(`约 ${hostWake} 醒`), work.text);
        assert.doesNotMatch(String(work.text), /约 07:00 醒/, work.text);
      });
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  }
});
