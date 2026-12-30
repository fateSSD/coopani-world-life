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

test('特产包只查不耗，多种书签按实例选，倒序也不能默选', async t => {
  const { w, call } = await fixture(t);
  const buy = stall_id => call('buy', { action: 'buy_specialty', stall_id });
  const use = (stall_id, args) => call('buy', { action: 'use_specialty', stall_id, ...args });
  const held = () => structuredClone([w.state.specialties, w.state.vitals, w.state.activity, w.state.moodlets, w.state.money]);
  await buy('lz_bridge_mark');
  await buy('lanzhou_pottery_mark');
  for (const reverse of [false, true]) {
    if (reverse) w.state.specialties.reverse();
    const before = held();
    for (const pick of [undefined, '书签', '查看黄河铁桥木刻书签', '没有这件']) {
      const text = await use(pick);
      assert.deepEqual(held(), before, String(pick));
      assert.match(text, /未使用/);
      for (const item of w.state.specialties) {
        assert.ok(text.includes(item.name) && text.includes(item.catalogId));
        assert.ok(text.includes('life_buy(action="use_specialty",stall_id="' + item.id + '")'));
      }
    }
    for (const args of [{ itemId: 'lz_bridge_mark' }, { source: 'market' }, { quantity: 2 }, { quantity: 0 }, { quantity: '1' }]) {
      await use('马家窑彩陶纹书签', args);
      assert.deepEqual(held(), before);
    }
  }
  const bridge = w.state.specialties.find(b => b.catalogId === 'lz_bridge_mark');
  assert.match(await use(bridge.id), /黄河铁桥木刻书签/);
  assert.deepEqual(w.state.specialties.map(b => b.catalogId), ['lanzhou_pottery_mark']);
  assert.match(await use('书签'), /马家窑彩陶纹书签/);
  assert.equal(w.state.specialties.length, 0);
  assert.match(await use('书签'), /未使用/);
  assert.equal(w.state.money.ownCash, 1964);
});

test('特产目录号、完整名与库存一致，等价多份只启用一次，售罄不再发放效果', async t => {
  const { w, call } = await fixture(t);
  const use = stall_id => call('buy', { action: 'use_specialty', stall_id });
  for (let i = 0; i < 2; i++) await call('buy', { action: 'buy_specialty', stall_id: 'lz_sanpaotai' });
  const tea = w.state.specialties[0];
  assert.equal(tea.charges, 2);
  assert.match(await use('lz_sanpaotai'), /盖碗三泡台料包.*还剩 1 次/);
  assert.equal(w.state.specialties[0].charges, 1);
  assert.equal(w.state.activity.minutes, 5);
  const pending = structuredClone(w.state.activity);
  await use(tea.id);
  assert.deepEqual(w.state.activity, pending);
  assert.equal(w.state.specialties[0].charges, 1);
  w.opts.now = () => new Date('2026-12-20T10:06:00+08:00');
  assert.match(await use('盖碗三泡台料包'), /这份刚好用完了/);
  w.opts.now = () => new Date('2026-12-20T10:12:00+08:00');
  assert.match(await use('lz_sanpaotai'), /未使用.*盖碗三泡台料包/);
  assert.equal(w.state.specialties.length, 0);
  assert.ok(!w.state.activity);
  assert.equal(w.state.money.ownCash, 1956);
});

test('旧特产不可按片段推导目录或效果，同名异物、锁柜与缺货均不误耗', async t => {
  const { w, call } = await fixture(t);
  const use = stall_id => call('buy', { action: 'use_specialty', stall_id });
  const old = { name: '黄河铁桥木刻书签', city: '兰州', category: 'souvenir', charges: 1 };
  w.state.specialties = [
    { ...old, id: 'left' }, { ...old, id: 'other', city: '北京', catalogId: 'lz_bridge_mark' },
    { ...old, id: 'locked', lockedInCabinet: true }, { ...old, id: 'empty', charges: 0 },
    { ...old, id: 'unknown', name: '泡台' },
  ];
  const before = structuredClone(w.state.specialties);
  const text = await use(old.name);
  assert.match(text, /left/);
  assert.match(text, /other/);
  assert.doesNotMatch(text, /locked|empty/);
  for (const q of ['locked', 'empty', 'lz_sanpaotai']) assert.match(await use(q), /未使用/);
  assert.deepEqual(w.state.specialties, before);
  assert.match(await use('lz_bridge_mark'), /娱乐\+8/);
  assert.ok(w.state.specialties.some(b => b.id === 'other'));
  assert.match(await use('lz_bridge_mark'), /未使用/);
  assert.match(await use('other'), /享用了/);
  assert.match(await use('unknown'), /享用了/);
  assert.ok(!w.state.activity, '未知旧物不能借用三泡台效果');
  assert.equal(w.state.specialties[0].id, 'locked');
});

test('储物篮只纳入真实的双用特产，和随身包一起消歧，蜂蜜不冒充花酱', async t => {
  const { w, call } = await fixture(t);
  const use = stall_id => call('buy', { action: 'use_specialty', stall_id });
  await call('buy', { action: 'buy_specialty', stall_id: 'lz_rose_jam' });
  const jam = w.state.pantry.find(p => p.itemId === 'honey' && p.name === '苦水玫瑰花酱');
  w.state.pantry.unshift({ ...jam, name: '蜂蜜', id: 'plain' });
  w.state.specialties = [{ id: 'other', name: '玫瑰木书签', category: 'souvenir', city: '兰州', charges: 1 }];
  const before = structuredClone(w.state.pantry);
  const text = await use('玫瑰');
  assert.match(text, /未使用/);
  assert.ok(text.includes(jam.id) && text.includes('other') && !text.includes('plain'));
  assert.deepEqual(w.state.pantry, before);
  assert.match(await use(jam.id), /苦水玫瑰花酱/);
  assert.ok(!w.state.pantry.some(p => p.id === jam.id));
  assert.ok(w.state.pantry.some(p => p.id === 'plain' && p.qty === 1));
  assert.equal(w.state.specialties[0].charges, 1);
});

test('相同目录分堆时等价件可单用，不同绑定须选实例，完整名优先于简称', async t => {
  const { w, call } = await fixture(t);
  const use = stall_id => call('buy', { action: 'use_specialty', stall_id });
  const row = { name: '黄河铁桥木刻书签', city: '兰州', category: 'souvenir', catalogId: 'lz_bridge_mark', charges: 1 };
  w.state.specialties = [
    { ...row, id: 'a' }, { ...row, id: 'b' },
    { ...row, id: 'c', name: '黄河铁桥木刻书签盒', catalogId: 'unknown' },
  ];
  assert.match(await use(row.name), /娱乐\+8/);
  assert.equal(w.state.specialties.length, 2);
  w.state.specialties.push({ ...row, id: 'd', nonResellable: true });
  assert.match(await use(row.catalogId), /未使用.*实例号/);
  assert.equal(w.state.specialties.length, 3);
  assert.match(await use('d'), /娱乐\+8/);
  assert.ok(!w.state.specialties.some(b => b.id === 'd'));
  assert.ok(w.state.specialties.some(b => b.id === 'c'));
});

test('早晚市与摊店编号冲突直接纠错，不误报未联网', async t => {
  const { w, call } = await fixture(t);
  const cash = w.state.money.cash;
  for (const key of ['stall_id', 'stallId', 'itemId']) {
    const r = await call('buy', { source: 'market', [key]: 'lst_demoroute' });
    assert.match(r, /来源冲突.*未购买/);
    assert.doesNotMatch(r, /没配置/);
    assert.ok(r.includes('life_buy(source="stall",stall_id="lst_demoroute")'));
  }
  assert.match(await call('buy', { source: 'market', stall_id: 'err_demoroute' }), /来源冲突.*委托/);
  assert.match(await call('buy', { source: 'stall', itemId: 'shi_demo' }), /来源冲突.*source="shop",itemId="shi_demo"/);
  assert.equal(w.state.money.cash, cash);
});

test('货架和特产回执给出可执行的查包与使用方法', async t => {
  const { w, call } = await fixture(t);
  const first = await call('buy', { action: 'buy_specialty', stall_id: 'lz_bridge_mark' });
  assert.ok(first.includes('life_buy(action="use_specialty",stall_id="lz_bridge_mark")'));
  const shelf = await call('buy', {});
  assert.ok(shelf.includes('life_buy(action="use_specialty")') && shelf.includes(w.state.specialties[0].id));
  assert.match(await call('buy', { action: 'buy_specialty', stall_id: 'lz_lily_dry' }), /原料.*不能直接/);
});

test('购买工具的可见参数说明摊店和特产的实际编号', async t => {
  const { w } = await fixture(t);
  const { description, parameters } = w.tools().find(x => x.name === 'life_buy');
  assert.match(description, /buy_specialty.*use_specialty/);
  assert.match(parameters.properties.itemId.description, /早晚市.*source=shop.*shi_/);
  assert.match(parameters.properties.stall_id.description, /source=stall.*lst_.*目录号.*全名.*实例号/);
  assert.match(parameters.properties.fromAdId.description, /归因/);
});

test('旧实例号空缺或碰上别件的目录号时，提示中的全名可直接使用', async t => {
  const { w, call } = await fixture(t);
  const use = stall_id => call('buy', { action: 'use_specialty', stall_id });
  const row = { city: '兰州', category: 'souvenir', charges: 1 };
  w.state.specialties = [
    { ...row, id: '', name: '黄河铁桥木刻书签', catalogId: 'lz_bridge_mark' },
    { ...row, id: 'lz_bridge_mark', name: '马家窑彩陶纹书签', catalogId: 'lanzhou_pottery_mark' },
  ];
  const before = structuredClone(w.state.specialties);
  for (const pick of ['书签', 'lz_bridge_mark']) {
    const text = await use(pick);
    assert.deepEqual(w.state.specialties, before);
    assert.doesNotMatch(text, /stall_id="(?:lz_bridge_mark)?"/);
    for (const { name } of before) assert.ok(text.includes('life_buy(action="use_specialty",stall_id="' + name + '")'));
  }
  assert.match(await use(before[0].name), /娱乐\+8/);
  assert.match(await use('lz_bridge_mark'), /未使用/);
  assert.equal(w.state.specialties[0].name, before[1].name);
  assert.match(await use(before[1].name), /娱乐\+8/);
});

test('已停用特产号不能按目录号摆摊，改用新实例号只售所选单件', async t => {
  const { w, call } = await fixture(t);
  const { normalize } = await import('../src/state.ts');
  const row = { id: 'lz_bridge_mark', city: '兰州', category: 'souvenir', charges: 1 };
  w.state.specialties = [
    { ...row, catalogId: row.id, name: '黄河铁桥木刻书签' },
    { ...row, catalogId: 'lanzhou_pottery_mark', name: '马家窑彩陶纹书签' },
  ];
  w.state = normalize(w.state, w.opts.now());
  w.persistState();
  const post = item => call('stall', { action: 'post', item, price: 20, stock: 1, use_pantry: false });
  const before = structuredClone(w.state.specialties);
  assert.match(await post(row.id), /旧.*重复.*未扣/);
  assert.deepEqual(w.state.specialties, before);
  assert.equal(w.state.money.ownCash, 2000);
  assert.match(await post(before[0].id), /卖出.*黄河铁桥/);
  assert.deepEqual(w.state.specialties, [before[1]]);
});
