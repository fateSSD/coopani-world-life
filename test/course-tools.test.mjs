import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync, mkdirSync, renameSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import LIFE from 'coopani-world-life';
import { COURSE_CATALOG } from '../src/knowledge.ts';
import { readLedgerV2 } from '../src/ledger.ts';

const enroll = { kind: 'enroll', action: 'enroll' };
const classes = ['博物人文通识基础班', '城里烟火厨艺基础班', '名厨风味进阶研修班'];
const host = { log: { trace() {}, debug() {}, info() {}, warn() {}, error() {} }, pushEvent: async e => e, store: {}, drainPendingEvents: async () => [] };

async function open(t, enabled = false, ownCash = 1200) {
  const dataDir = mkdtempSync(join(tmpdir(), 'life-course-'));
  const cfg = { ...LIFE.defaults(), enabled: true, townUrl: '', hubUrl: '', updateNoticeEnabled: false, weatherMode: 'builtin', dlcCareerAcademyEnabled: enabled };
  let w, now = Date.parse('2026-12-20T10:00:00+08:00');
  const restart = async () => {
    if (w) await w.stop();
    w = LIFE.create({ dataDir, cfg, botName: '合成档' });
    w.opts.now = () => new Date(now);
    await w.start(host);
  };
  t.after(async () => { await w.stop(); rmSync(dataDir, { recursive: true, force: true }); });
  await restart();
  Object.assign(w.state.money, { ownCash, allowanceCash: 700, cash: ownCash + 700 });
  w.state.vitals.energy = 100;
  w.persistState();
  return {
    dataDir, restart, get world() { return w; },
    call: async (args, name = 'life_growth') => (await w.tools().find(x => x.name === name).handler(args)).text,
    disk: () => JSON.parse(readFileSync(join(dataDir, 'life-state.json'), 'utf8')),
    ledger: () => readLedgerV2(dataDir).filter(x => x.purpose === 'course_tuition'),
    advance: min => { now += min * 60000; },
  };
}

for (const enabled of [false, true]) for (const [i, name] of classes.entries()) {
  test(`学院开关 ${enabled} · ${name} 中文报名、并发、重启、上课与扣次`, async t => {
    const f = await open(t, enabled);
    const tools = f.world.tools();
    assert.equal(tools.some(x => x.name === 'life_school'), enabled);
    const growth = tools.find(x => x.name === 'life_growth');
    assert.match(growth.description, /灵活次卡班.*action=enroll.*kind=attend/);
    assert.deepEqual(growth.parameters, LIFE.describe.tools.find(x => x.name === growth.name).parameters);
    const c = COURSE_CATALOG.find(x => x.name === name);
    const list = await f.call({ kind: 'enroll', action: 'list' });
    assert.ok(list.length < 8000);
    for (const row of COURSE_CATALOG) {
      assert.ok(list.includes(row.name) && list.includes(`course_id="${row.id}"`));
    }
    const args = { ...enroll, [enabled ? 'course_id' : 'what']: name };
    if (i === 2) {
      assert.match(await f.call(args), /厨艺学识达到 20（当前 0）.*allocate_knowledge/);
      assert.equal(f.disk().money.ownCash, 1200);
      f.world.state.knowledgeSystem.allocated.cooking = 20;
    }
    const both = await Promise.all([f.call(args), f.call(args)]);
    const success = both.find(s => s.includes('报好了'));
    assert.ok(success?.includes(name) && success.includes('已在读') && success.includes(`${c.tuition} 元`));
    assert.equal(both.filter(s => s.includes('已经在读')).length, 1);
    const course_id = success.match(/kind="attend",course_id="([^"]+)"/)[1];
    assert.equal(course_id, c.id);
    assert.equal(f.disk().knowledgeSystem.activeCourses.length, 1);
    await f.restart();
    assert.equal(f.world.state.money.ownCash, 1200 - c.tuition);
    assert.equal(f.world.state.money.allowanceCash, 700);
    assert.match(await f.call({ kind: 'attend', course_id: enabled ? name : course_id }), /已经开始上/);
    assert.equal(f.disk().activity.courseAttend.courseId, c.id);
    await f.restart();
    assert.equal(f.world.state.activity.courseAttend.courseId, c.id);
    assert.doesNotMatch(await f.call({ kind: 'attend', what: name }), /已经开始上/);
    f.advance(i === 2 ? 91 : 61);
    assert.match(await f.call({ kind: 'attend', course_id }), /今天已经上过/);
    assert.match(await f.call(args), /已经在读/);
    await f.restart();
    assert.equal(f.disk().knowledgeSystem.activeCourses[0].sessionsLeft, c.sessions - 1);
    assert.deepEqual(f.ledger().map(x => [x.ownDelta, x.allowanceDelta]), [[-c.tuition, 0]]);
  });
}

for (const enabled of [false, true]) {
  test(`学院开关 ${enabled} · 19 点拒绝、20 点可报，跨课日限与过期不重扣`, async t => {
    const f = await open(t, enabled);
    const args = { ...enroll, course_id: classes[2] };
    const view = async () => (await f.world.panelInvoke('growth', 'snapshot')).knowledgeSystem;
    f.world.state.knowledgeSystem.allocated.cooking = 19;
    assert.match(await f.call(args), /学识达到 20（当前 19）.*allocate_knowledge/);
    assert.equal(f.disk().money.ownCash, 1200);
    assert.equal(f.ledger().length, 0);
    f.world.state.knowledgeSystem.allocated.cooking = 20;
    assert.match(await f.call(args), /报好了.*320 元/);
    assert.match(await f.call({ ...enroll, what: classes[0] }), /报好了.*125 元/);
    await f.restart();
    assert.equal((await view()).activeCourses.length, 2);
    assert.match(await f.call({ kind: 'attend', course_id: classes[0] }), /已经开始上/);
    f.advance(61);
    assert.match(await f.call({ kind: 'attend', course_id: classes[2] }), /今天已经上过/);
    const advanced = f.world.state.knowledgeSystem.activeCourses.find(c => c.courseId === 'course_cooking_adv');
    assert.equal(advanced.sessionsLeft, 5);
    advanced.expiresAtMs = f.world.opts.now().getTime() + 60_000;
    f.world.persistState();
    f.advance(1);
    assert.match(await f.call({ kind: 'enroll', action: 'list' }), /名厨风味进阶研修班」余 5\/5/);
    f.advance(1);
    assert.match(await f.call({ kind: 'attend', course_id: classes[2] }), /没有在读的对应课程/);
    await f.restart();
    assert.deepEqual((await view()).activeCourses.map(c => [c.courseId, c.sessionsLeft]), [['course_general_basic', 2]]);
    assert.equal(f.disk().money.ownCash, 755);
    assert.deepEqual(f.ledger().map(x => x.ownDelta).sort((a, b) => a - b), [-320, -125]);
  });
}

test('试探、错工具/动作、编号和名冲突、错档、片段或未知参数一律不付款', async t => {
  const f = await open(t);
  const what = classes[0], course_id = 'course_cooking_basic';
  for (const args of [
    { what }, { course_id }, { kind: 'enroll', what }, { kind: 'enroll', course_id },
    { kind: 'enroll', action: 'list', what }, { kind: 'attend', action: 'list', course_id },
    { kind: 'enroll', action: 'enrol', domain: 'general', tier: 'basic' },
    { kind: 'enroll', action: '', domain: 'general', tier: 'basic' },
    { kind: 'learn', what }, { kind: 'attend', action: 'enroll', what },
    { ...enroll }, { ...enroll, domain: '通识' }, { ...enroll, tier: 'advanced' },
    { ...enroll, what, course_id }, { ...enroll, what, id: 'wrong' }, { ...enroll, what, course_id: 'bad' },
    { ...enroll, what, domain: '厨艺' }, { ...enroll, what, tier: 'lab' }, { ...enroll, what, tier: 'bad' },
    { ...enroll, what: '基础班' }, { ...enroll, what: '博物人文' }, { ...enroll, what: [what] },
    { ...enroll, what, course_id: null }, { ...enroll, course_id, cert: '健康证' },
    { ...enroll, course_id, otherId: 'course_general_basic' },
  ]) {
    const r = await f.call(args);
    assert.match(r, /没有报名.*未扣费/s, JSON.stringify(args));
    assert.match(r, /life_growth\(kind="enroll",action="enroll",course_id="course_/);
  }
  assert.match(await f.call({ kind: 'attend', what }), /没有在读.*course_general_basic/s);
  assert.equal(f.ledger().length, 0);
  assert.equal(f.disk().money.ownCash, 1200);
  assert.deepEqual(f.world.state.knowledgeSystem.activeCourses, []);
});

test('旧领域与档位、明确 ID 和上课消歧，限两门，低精力不计次', async t => {
  const f = await open(t);
  f.world.state.knowledgeSystem.allocated.cooking = 24;
  assert.match(await f.call({ kind: 'enroll', domain: '厨艺', tier: 'audit' }), /报好了.*烟火/);
  assert.match(await f.call({ action: 'enroll', course_id: 'course_cooking_adv', what: classes[2], tier: 'lab' }), /报好了.*名厨/);
  assert.match(await f.call({ ...enroll, domain: 'general', tier: 'basic' }), /最多同时在读 2/);
  for (const args of [{ kind: 'attend' }, { kind: 'attend', course_id: 'cooking' }, { kind: 'attend', what: '厨艺' }]) {
    assert.match(await f.call(args), /course_cooking_basic.*course_cooking_adv/s);
  }
  assert.ok(!f.world.state.activity);
  f.world.state.vitals.energy = 6;
  assert.match(await f.call({ kind: 'attend', course_id: classes[1] }), /精力/);
  assert.equal(f.world.state.knowledgeSystem.activeCourses[0].sessionsLeft, 3);
  assert.equal(f.ledger().length, 2);
});

test('零花钱不能补学费，写盘异常回滚扣费、学籍、课时、日限与流水', async t => {
  const f = await open(t, false, 100);
  const args = { ...enroll, domain: '「博物人文通识基础班」' };
  assert.match(await f.call(args), /学费 125.*自有资金只有 100/);
  Object.assign(f.world.state.money, { cash: 1000, ownCash: 300 });
  f.world.persistState();
  const save = f.world.persistState.bind(f.world);
  f.world.persistState = state => {
    if (state?.knowledgeSystem.activeCourses.length) throw Error('synthetic write failure');
    save(state);
  };
  assert.match(await f.call(args), /存档写入失败/);
  assert.equal(f.world.state.money.ownCash, 300);
  assert.equal(f.disk().money.ownCash, 300);
  assert.equal(f.ledger().length, 0);
  f.world.persistState = save;
  assert.match(await f.call(args), /报好了/);
  f.world.persistState = state => {
    if (state?.activity?.courseAttend) throw Error('synthetic attendance failure');
    save(state);
  };
  assert.match(await f.call({ kind: 'attend', course_id: 'general' }), /存档写入失败/);
  assert.ok(!f.world.state.activity && !f.disk().activity);
  f.world.persistState = save;
  await f.restart();
  assert.match(await f.call({ kind: 'attend', course_id: 'general' }), /已经开始上/);
  assert.equal(f.ledger().length, 1);
});

const catalog = { kind: 'enroll', action: 'list' };
const cooking = { ...enroll, course_id: classes[1] };
const attendCooking = { kind: 'attend', course_id: classes[1] };

for (const left of [3, 1]) test('次卡到点保存失败保留活动，恢复只结一次，原余课 ' + left, async t => {
  const f = await open(t, true);
  await f.call(cooking);
  f.world.state.knowledgeSystem.activeCourses[0].sessionsLeft = left;
  assert.match(await f.call(attendCooking), /开始上/);
  const before = f.disk().knowledgeSystem;
  const notices = [];
  const push = f.world.enqueueNotice.bind(f.world);
  f.world.enqueueNotice = n => { if (n.type === 'life.course_done') notices.push(n); return push(n); };
  f.advance(60);
  const tmp = join(f.dataDir, 'life-state.json.tmp');
  mkdirSync(tmp);
  try {
    const results = await Promise.all([f.call(catalog), f.call(attendCooking), f.call({ kind: 'cancel' }, 'life_act')]);
    for (const s of results) {
      assert.match(s, /城里烟火厨艺基础班.*待保存.*life_growth/);
      assert.doesNotMatch(s, /报好了|已结课|点数 \+|余 2\/3/);
    }
    await f.world.tick();
    const view = await f.world.panelInvoke('growth', 'snapshot', []);
    assert.match(view.courseSavePending, /待保存/);
    assert.equal(notices.length, 0);
    for (const s of [f.world.state, f.disk()]) {
      assert.equal(s.knowledgeSystem.activeCourses[0].sessionsLeft, left);
      assert.equal(s.knowledgeSystem.unspentPoints, before.unspentPoints);
      assert.equal(s.activity.courseAttend.courseName, classes[1]);
      assert.equal(s.money.ownCash, 1070);
    }
  } finally { renameSync(tmp, join(f.dataDir, 'blocked')); }
  await Promise.all([f.call(catalog), f.call(catalog)]);
  assert.equal(notices.length, 1);
  const saved = f.disk().knowledgeSystem;
  assert.ok(saved.unspentPoints > before.unspentPoints);
  assert.equal(saved.activeCourses[0]?.sessionsLeft ?? 0, left - 1);
  assert.equal(saved.completedCourses.length, left === 1 ? 1 : 0);
  assert.ok(!f.disk().activity);
  await f.restart();
  await f.call(catalog);
  assert.deepEqual(f.disk().knowledgeSystem.completedCourses, saved.completedCourses);
  assert.equal(f.world.state.knowledgeSystem.unspentPoints, saved.unspentPoints);
  assert.equal(f.ledger().length, 1);
});

test('次卡取消写入失败保留活动，恢复后取消不扣课时，十分钟可重上', async t => {
  const f = await open(t);
  await f.call(cooking);
  await f.call(attendCooking);
  f.advance(10);
  const tmp = join(f.dataDir, 'life-state.json.tmp');
  mkdirSync(tmp);
  try {
    assert.match(await f.call({ kind: 'cancel' }, 'life_act'), /未取消/);
    assert.ok(f.world.state.activity?.courseAttend && f.disk().activity?.courseAttend);
  } finally { renameSync(tmp, join(f.dataDir, 'blocked')); }
  assert.match(await f.call({ kind: 'cancel' }, 'life_act'), /未计入课时/);
  await f.restart();
  assert.equal(f.disk().knowledgeSystem.activeCourses[0].sessionsLeft, 3);
  assert.match(await f.call(attendCooking), /开始上/);
  assert.equal(f.ledger().length, 1);
});

test('仅凭真实过期记录提示，重开仍可查，续报后不再沿用', async t => {
  const f = await open(t);
  assert.doesNotMatch(await f.call(attendCooking), /已过期/);
  await f.call(cooking);
  const c = f.world.state.knowledgeSystem.activeCourses[0];
  c.expiresAtMs = c.enrolledAtMs + 60000;
  f.world.persistState();
  f.advance(1);
  assert.match(await f.call(catalog), /余 3\/3 节/);
  f.advance(1);
  await f.call(catalog);
  await f.restart();
  assert.match(await f.call(attendCooking), /城里烟火厨艺基础班.*已过期.*course_cooking_basic/s);
  assert.doesNotMatch(await f.call({kind:'attend', course_id: classes[0]}), /已过期/);
  assert.equal(f.ledger().length, 1);
  assert.match(await f.call(cooking), /报好了/);
  assert.match(await f.call(attendCooking), /开始上/);
  assert.ok(!f.disk().knowledgeSystem.expiredCourseIds?.includes('course_cooking_basic'));
});

test('报名余额精确到分，十九点时按实际余点给出查询或加点方法', async t => {
  const f = await open(t, false, 124.8);
  assert.match(await f.call({ ...enroll, what: classes[0] }), /学费 125.*124\.80.*还差 0\.20/);
  const adv = { ...enroll, what: classes[2] };
  f.world.state.knowledgeSystem.allocated.cooking = 19;
  const reason = await f.call(adv);
  assert.match(reason, /20.*19.*待分配学识点数 0.*life_growth\(kind="learn",action="list"\)/);
  assert.doesNotMatch(reason, /action="allocate_knowledge"/);
  f.world.state.knowledgeSystem.unspentPoints = 1;
  assert.match(await f.call(adv), /待分配学识点数 1.*action="allocate_knowledge",domain="cooking",points=1/);
  assert.equal(f.ledger().length, 0);
});

test('常开课表的轻量读取不重办业务，不读整页，报名和开课后能看见变化', async t => {
  const f = await open(t);
  const w = f.world;
  const read = () => w.panelInvoke('growth', 'snapshot', [{ passive: true, courseOnly: true }]);
  const before = w.lastToolInteractionMs;
  assert.equal((await read()).knowledgeSystem.activeCourses.length, 0);
  assert.equal(w.lastToolInteractionMs, before);
  await f.call(cooking);
  const snapshot = w.panelSnapshot;
  w.panelSnapshot = () => { throw Error('课表探测不取整页'); };
  try {
    const rows = await Promise.all([read(), read()]);
    for (const r of rows) assert.equal(r.knowledgeSystem.activeCourses[0].sessionsLeft, 3);
    await f.call(attendCooking);
    assert.equal((await read()).courseInProgressId, 'course_cooking_basic');
    f.advance(60);
    assert.equal((await read()).knowledgeSystem.activeCourses[0].sessionsLeft, 2);
    assert.equal(f.ledger().length, 1);
    assert.equal(f.disk().money.ownCash, 1070);
  } finally { w.panelSnapshot = snapshot; }
});
