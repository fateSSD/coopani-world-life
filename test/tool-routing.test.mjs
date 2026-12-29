import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import LIFE from 'coopani-world-life';

async function fixture(t, enabled = true) {
  const dataDir = mkdtempSync(join(tmpdir(), 'life-routing-'));
  const cfg = { ...LIFE.defaults(), enabled: true, townUrl: '', hubUrl: '', updateNoticeEnabled: false,
    weatherMode: 'builtin', dlcCareerAcademyEnabled: enabled, allowModelManageMedia: true };
  const w = LIFE.create({ dataDir, cfg, botName: '合成档' });
  w.opts.now = () => new Date('2026-12-20T10:00:00+08:00');
  w.opts.rnd = () => 0.5;
  await w.start({ log: { trace() {}, debug() {}, info() {}, warn() {}, error() {} },
    pushEvent: async e => e, store: {}, drainPendingEvents: async () => [] });
  t.after(async () => { await w.stop(); rmSync(dataDir, { recursive: true, force: true }); });
  Object.assign(w.state.money, { ownCash: 2000, allowanceCash: 700, cash: 2700 });
  w.state.vitals.energy = 100;
  w.persistState();
  const call = async (name, args) => (await w.tools().find(x => x.name === 'life_' + name).handler(args)).text;
  return { w, call, growth: args => call('growth', args), school: args => call('school', args), career: args => call('career', args) };
}

test('逛摊和旧购物别名不构成直减授权，优惠不得跨操作，冲突商品不得下单', async t => {
  const { w, call } = await fixture(t);
  const before = structuredClone(w.state.money);
  assert.match(await call('buy', { action: 'stalls', source: 'stall', stall_id: 'lst_abc', mayor: 'rebate' }), /仅逛摊，未购买/);
  assert.match(await call('buy', { action: 'shop', source: 'shop', stall_id: 'shi_abc', mayor: 'rebate' }), /未下单/);
  assert.match(await call('buy', { action: 'market', source: 'shop', itemId: 'shi_abc', stall_id: 'shi_xyz' }), /冲突/);
  assert.match(await call('stall', { action: 'post', mayor: 'rebate' }), /只用于 ad_post/);
  assert.match(await call('stall', { action: 'consign' }), /未出售/);
  assert.match(await call('stall', { action: 'post' }), /未上架/);
  assert.deepEqual(w.state.money, before);
});

test('工作查询和无效动作不再接班，合法旧工单仍能开工', async t => {
  const { w, call } = await fixture(t);
  for (const a of [{ job_id: 'porter' }, { what: '搬货' }]) {
    const text = await call('work', { action: 'list', ...a });
    assert.match(text, /仅查询/);
    assert.match(text, /porter/);
    assert.doesNotMatch(text, /arch_photo/);
  }
  assert.match(await call('work', { action: 'switch' }), /未|没有切换/);
  assert.match(await call('work', { action: 'work', job_id: 'porter', what: '摄影' }), /不一致/);
  assert.match(await call('work', { action: 'xxx', what: '搬货' }), /未执行/);
  assert.ok(!w.state.activity);
  assert.match(await call('work', { job_id: 'porter' }), /去上「搬货」/);
  assert.ok(w.state.activity);
});

test('读清单、未知动作和空标识都不能隐式发起购买、报考、制作或相册操作', async t => {
  const { w, call, growth } = await fixture(t);
  for (const name of ['move', 'buy', 'stall', 'finance', 'photo', 'diary']) {
    assert.match(await call(name, { action: 'xxx', itemId: '青菜豆腐', source: 'market' }), /未执行/);
  }
  assert.match(await call('workshop_catalog', { kind: 'xxx' }), /kind 无效/);
  assert.match(await call('item_use', { mode: 'xxx' }), /mode 无效/);
  assert.match(await call('item_use', { item_id: 'wrong' }), /仅查询，未使用/);
  assert.match(await call('intent', { topic: 'want', action: 'xxx', what: '旅行' }), /未修改/);
  assert.match(await call('move', { item: '床' }), /home_catalog/);
  assert.doesNotMatch(await call('buy', { action: 'stalls' }), /action 无效/);
  assert.match(await call('buy', { action: 'stalls', itemId: '青菜豆腐' }), /仅逛摊，未购买/);
  assert.match(await call('buy', { action: 'buy_specialty' }), /缺少特产名或编号.*lz_lily_dry/);
  assert.match(await call('buy', { action: 'buy_specialty', itemId: 'lz_lily_dry', stall_id: 'xxx' }), /冲突/);
  for (const action of ['cook', 'workbench']) assert.match(await call('cook', { action }), /缺少 recipe.*未制作/);
  assert.match(await call('cook', { recipe: '番茄炒蛋' }), /只查菜单/);
  for (const a of [{ kind: 'cert', cert: '健康证' }, { kind: 'learn', what: 'oven' }]) {
    assert.match(await growth({ ...a, action: 'xxx' }), /未报考|没有培训/);
    assert.match(await growth({ ...a, action: 'list' }), /action="(exam|learn)"/);
  }
  assert.match(await growth({ kind: 'learn', action: 'list', what: '保养 oven' }), /course-cooking/);
  assert.match(await growth({ kind: 'cert', action: 'exam' }), /cert="健康证"/);
  assert.match(await growth({ kind: 'learn', action: 'learn' }), /course-cooking/);
  assert.match(await growth({ what: 'oven' }), /没有培训/);
  assert.match(await growth({ cert: '健康证' }), /未报考/);
  assert.equal(w.state.money.ownCash, 2000);
  assert.equal(w.state.money.allowanceCash, 700);
  assert.ok(!w.state.activity);
});

test('跨工具误投明确分流，学院关闭时不推荐不存在的工具', async t => {
  for (const enabled of [false, true]) {
    const { w, call, growth } = await fixture(t, enabled);
    assert.match(await call('act', { kind: 'attend' }), /life_growth/);
    assert.match(await growth({ kind: 'learn', what: '城里烟火厨艺基础班' }), /灵活次卡班.*enroll/);
    assert.match(await growth({ kind: 'enroll', action: 'enroll', what: '家常菜与火候班' }), /单次培训.*course-cooking/);
    const wrong = await growth({ kind: 'enroll', action: 'enroll', what: '烹饪启蒙班' });
    assert.match(wrong, enabled ? /life_school/ : /职业学院未开启/);
    if (!enabled) assert.doesNotMatch(wrong, /life_school/);
    assert.equal(w.state.money.ownCash, 2000);
    assert.match(await growth({ kind: 'learn', action: 'learn', what: 'course-cooking' }), /家常菜与火候班/);
    assert.equal(w.state.money.ownCash, 1880);
    assert.equal(w.state.knowledgeSystem.activeCourses.length, 0);
  }
});

test('学院只认本院课程，冲突字段、无效学阶和次卡课号均不能扣费', async t => {
  const { w, school } = await fixture(t);
  const list = await school({ action: 'catalog' });
  assert.match(list, /仅查询.*life_school/);
  assert.match(list, /■ 烹饪 major=cooking：.*\n  tier=basic 启蒙级 烹饪启蒙班：可报名（¥35）/);
  for (const args of [
    { major: 'cooking', tier: 'basic', course_id: 'course_cooking_basic' },
    { major: '城里烟火厨艺基础班', tier: 'basic' }, { major: '烹饪启蒙班', tier: 'professional' },
    { major: 'cooking', tier: 'oops' }, { major: 'cooking' }, { major: 'cooking', tier: 'professional' },
  ]) assert.match(await school({ action: 'enroll', ...args }), /life_(growth|school)/);
  assert.equal(w.state.money.ownCash, 2000);
  assert.match(await school({ action: 'enroll', major: '烹饪启蒙班' }), /¥35.*在读.*action="attend"/);
  assert.match(await school({ action: 'enroll', major: '烹饪', tier: '启蒙' }), /在读.*action="attend"/);
  assert.equal(w.state.money.ownCash, 1965);
  assert.equal(w.state.dlcCareer.school.enrollments.length, 1);
  assert.equal(w.state.knowledgeSystem.activeCourses.length, 0);
  assert.match(await school({ action: 'attend', major: 'cooking', tier: 'basic' }), /烹饪启蒙班/);
});

test('职业板提供工单和考试参数，畸形工具数组不能卸下已有装备', async t => {
  const { w, career } = await fixture(t);
  assert.match(await career({ action: 'board' }), /major="craft",level="junior".*shiftId.*tools=/);
  assert.match(await career({ action: 'start_shift', major: 'craft', shiftId: 'wrong' }), /board/);
  assert.match(await career({ action: 'exam', major: 'craft', level: 'wrong' }), /level.*junior/);
  assert.match(await career({ action: 'enroll' }), /life_school.*life_growth/);
  assert.equal(w.state.money.ownCash, 2000);
  const id = 'tool-craft-effort-t1';
  const equip = tools => career({ action: 'equip_tools', major: 'craft', tools });
  await equip([id]);
  const paid = w.state.money.ownCash;
  assert.ok(paid < 2000);
  for (const tools of [undefined, id, null, [''], [id, id, id]]) {
    assert.match(await equip(tools), /tools 需传编号数组/);
    assert.deepEqual(w.state.dlcCareer.tools.equippedByMajor.craft, [id]);
    assert.equal(w.state.money.ownCash, paid);
  }
  await equip([]);
  assert.equal(w.state.dlcCareer.tools.equippedByMajor.craft?.length ?? 0, 0);
});

test('本地歧义不猜，熟客条不能原价落单，明确购买照常', async t => {
  const { w, call } = await fixture(t);
  w.opts.now = () => new Date('2026-12-18T10:00:00+08:00');
  const local = { source: 'market', itemId: '青菜豆腐' };
  const specialty = { action: 'buy_specialty', stall_id: 'lz_lily_dry' };
  const before = w.state.money.cash;
  const choices = await call('buy', { ...local, itemId: '菜' });
  for (const s of ['青菜豆腐', '小鱼干配菜', '6元', '13元', 'life_buy(source="market",itemId=']) assert.ok(choices.includes(s), choices);
  for (const args of [local, specialty]) {
    for (const coupon of [{ couponId: 'test' }, { coupon_id: 'test' }]) {
      const out = await call('buy', { ...args, ...coupon });
      assert.match(out, /熟客条.*原价.*life_buy/);
    }
  }
  for (const fields of [{ coupon: 'test' }, { couponId: '' }, { fromAdId: 'ad_test' }, { shop_id: 'shp_a' }, { action: 'shop' },
    { action: 'stalls' }, { preview: true }, { quantity: null }, { source: 'other' }]) {
    await call('buy', { ...local, ...fields });
  }
  await call('buy', { ...specialty, quantity: 2 });
  assert.equal(w.state.money.cash, before);
  await call('buy', local);
  await call('buy', { ...local, itemId: '青菜' });
  await call('buy', specialty);
  assert.equal(w.state.money.cash, before - 6 - 6 - 24);
});

test('两件装备不能因重复编号卸下一件，明确替换与清空照常', async t => {
  const { w, career } = await fixture(t);
  const equip = tools => career({ action: 'equip_tools', major: 'craft', tools });
  const pair = ['tool-craft-effort-t1', 'tool-craft-quality-t1'];
  await equip(['tool-bridge']);
  await equip(pair);
  const paid = w.state.money.ownCash;
  assert.deepEqual(w.state.dlcCareer.tools.equippedByMajor.craft, pair);
  for (const ids of [[pair[0],pair[0]], [pair[0], ' ' + pair[0]], ['tool-bridge','tool-bridge']]) {
    const error = await equip(ids);
    assert.match(error, /重复.*完整.*life_career\(action="equip_tools",major="craft",tools=/);
    assert.ok(error.includes(JSON.stringify(pair)));
    assert.deepEqual(w.state.dlcCareer.tools.equippedByMajor.craft, pair);
    assert.equal(w.state.money.ownCash, paid);
  }
  assert.match(await career({action:'board'}), /完整.*替换/);
  await equip([pair[1]]);
  assert.deepEqual(w.state.dlcCareer.tools.equippedByMajor.craft, [pair[1]]);
  await equip([]);
  assert.equal(w.state.dlcCareer.tools.equippedByMajor.craft?.length ?? 0, 0);
});
