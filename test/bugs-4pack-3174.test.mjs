import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { LifeWorld } from '../src/world.ts';
import { LIFE_DEFAULTS } from '../src/config.ts';
import { applyRenewCert, freshState } from '../src/state.ts';
import { writeHubAuthAtomic } from '../src/hub-client.ts';
import { fixture, T } from './fixtures/mayor-v1.mjs';

const noopHost = {
  log: { trace() {}, debug() {}, info() {}, warn() {}, error() {} },
  pushEvent: async (e) => e,
  pushDeferred: () => {},
  store: {},
  drainPendingEvents: async () => [],
};

async function makeLocalWorld(t, nowIso = '2026-12-31T10:00:00+08:00') {
  const dir = mkdtempSync(join(tmpdir(), 'life-3174-'));
  let nowMs = Date.parse(nowIso);
  const w = new LifeWorld({
    cfg: { ...LIFE_DEFAULTS(), enabled: true, hubUrl: '', townUrl: '', weatherMode: 'builtin', updateNoticeEnabled: false, dlcCompanionEnabled: true },
    dataDir: dir,
    botName: '克罗艾',
    now: () => new Date(nowMs),
  });
  await w.start(noopHost);
  t.after(async () => {
    await w.stop();
    rmSync(dir, { recursive: true, force: true });
  });
  Object.assign(w.state.money, { ownCash: 2000, allowanceCash: 500, cash: 2500 });
  w.state.vitals.energy = 100;
  w.state.vitals.food = 100;
  w.persistState();
  const tool = (name, args) => w.tools().find((x) => x.name === name).handler(args);
  return { w, dir, tool, advanceMs: (ms) => { nowMs += ms; }, now: () => new Date(nowMs) };
}

test('1a. life_growth allocate_knowledge 遇到课程/证书冲突字段立即拒扣并给四字段示例，无冲突加点与独立报班照常', async (t) => {
  const { w, tool } = await makeLocalWorld(t);
  w.state.knowledgeSystem.unspentPoints = 5;
  w.state.knowledgeSystem.allocated.art = 10;

  const badCalls = [
    { action: 'allocate_knowledge', domain: 'art', points: 1, tier: 'basic' },
    { action: 'allocate_knowledge', domain: 'art', points: 1, tier: 'basic', course_id: 'course_art_basic' },
    { kind: 'learn', action: 'allocate_knowledge', domain: 'art', points: 1, tier: 'basic' },
    { kind: 'learn', action: 'allocate_knowledge', domain: 'art', points: 1, what: 'course-cooking' },
    { kind: 'cert', action: 'allocate_knowledge', domain: 'art', points: 1 },
    { action: 'allocate_knowledge', domain: 'art', points: 1, cert: '健康证' },
    { kind: '', action: 'allocate_knowledge', domain: 'art', points: 1 },
  ];
  for (const args of badCalls) {
    const res = await tool('life_growth', args);
    assert.equal(res.ok, false, `冲突参数应返回 ok:false: ${JSON.stringify(args)}`);
    assert.match(res.text, /未扣费.*未报名.*未上课.*未消耗学识点/, res.text);
    assert.match(res.text, /life_growth\(kind="learn", action="allocate_knowledge", domain="art", points=1\)/, res.text);
  }
  assert.equal(w.state.money.ownCash, 2000, '冲突加点绝不得扣款');
  assert.equal(w.state.knowledgeSystem.activeCourses.length, 0, '冲突加点绝不得报名课程');
  assert.equal(w.state.knowledgeSystem.unspentPoints, 5, '冲突加点绝不得扣学识点');
  assert.equal(w.state.knowledgeSystem.allocated.art, 10);

  // 省略 kind 但无冲突字段 → 合法加点
  const okNoKind = await tool('life_growth', { action: 'allocate_knowledge', domain: 'art', points: 1 });
  assert.match(okNoKind.text, /已将 1 点待分配学识投入/);
  assert.equal(w.state.knowledgeSystem.allocated.art, 11);
  assert.equal(w.state.knowledgeSystem.unspentPoints, 4);

  // 显式 kind="learn" → 合法加点
  const okWithKind = await tool('life_growth', { kind: 'learn', action: 'allocate_knowledge', domain: 'art', points: 2 });
  assert.match(okWithKind.text, /已将 2 点待分配学识投入/);
  assert.equal(w.state.knowledgeSystem.allocated.art, 13);
  assert.equal(w.state.knowledgeSystem.unspentPoints, 2);

  // 独立合法报班不受影响
  const okEnroll = await tool('life_growth', { kind: 'enroll', action: 'enroll', course_id: 'course_art_basic' });
  assert.match(okEnroll.text, /报好了/);
  assert.equal(w.state.knowledgeSystem.activeCourses.length, 1);
});

test('1b. life_cook workbench/cook 嵌套 custom 与顶层冲突均拒绝且不扣料，空参查菜单与 save_custom 照常', async (t) => {
  const { w, tool } = await makeLocalWorld(t);
  w.state.skills.cooking = 60;
  w.state.job.certs = ['厨师证', '茶艺咖啡证'];
  w.state.pantry = [
    { id: 'p1', itemId: 'loquat', name: '枇杷', qty: 4, kind: 'fruit', freshVeg: false, origin: 'market', unitCost: 4, acquiredAt: '2026-12-31T00:00:00.000Z' },
    { id: 'p2', itemId: 'kumquat', name: '金桔', qty: 4, kind: 'fruit', freshVeg: false, origin: 'market', unitCost: 4, acquiredAt: '2026-12-31T00:00:00.000Z' },
    { id: 'p3', itemId: 'rock_sugar', name: '冰糖', qty: 4, kind: 'spice', freshVeg: false, origin: 'market', unitCost: 3, acquiredAt: '2026-12-31T00:00:00.000Z' },
    { id: 'p4', itemId: 'tomato', name: '番茄', qty: 4, kind: 'veg', freshVeg: true, origin: 'market', unitCost: 4, acquiredAt: '2026-12-31T00:00:00.000Z' },
    { id: 'p5', itemId: 'egg', name: '鸡蛋', qty: 4, kind: 'protein', freshVeg: false, origin: 'market', unitCost: 4, acquiredAt: '2026-12-31T00:00:00.000Z' },
  ];
  const cashBefore = w.state.money.ownCash;
  const energyBefore = w.state.vitals.energy;
  const pantryBefore = structuredClone(w.state.pantry);

  // 嵌套 custom.recipe（缺顶层 recipe）→ 拒绝并回显顶层正确调用，绝不静默开工
  const nested = await tool('life_cook', { action: 'workbench', mode: 'store', custom: { recipe: 'wb_loquat_paste' } });
  assert.equal(nested.ok, false);
  assert.match(nested.text, /尚未开工、未扣料未扣费.*save_custom/);
  assert.match(nested.text, /life_cook\(action="workbench", recipe="wb_loquat_paste", mode="store"\)/);

  // 顶层 recipe 与嵌套 custom.recipe 并存冲突 → 拒绝，不扣材料/精力/钱
  const conflict = await tool('life_cook', { action: 'workbench', recipe: 'wb_solar_zine', mode: 'store', custom: { recipe: 'wb_loquat_paste' } });
  assert.equal(conflict.ok, false);
  assert.match(conflict.text, /尚未开工、未扣料未扣费.*同时传入顶层 recipe/);

  // cook 带 custom → 同样拒绝
  const cookCustom = await tool('life_cook', { action: 'cook', recipe: '番茄炒蛋', custom: { recipe: '番茄炒蛋' } });
  assert.equal(cookCustom.ok, false);
  assert.match(cookCustom.text, /尚未开工、未扣料未扣费/);

  assert.equal(w.state.activity, null);
  assert.equal(w.state.money.ownCash, cashBefore);
  assert.equal(w.state.vitals.energy, energyBefore);
  assert.deepEqual(w.state.pantry, pantryBefore);

  // 空参 {"action":"workbench"} 仍正常查菜单
  const menu = await tool('life_cook', { action: 'workbench' });
  assert.match(menu.text, /缺少 recipe，本次未制作.*七大职业工坊配方/);
});

test('2 (2A). applyRenewCert 严守临期/待续期窗口与备考分双门槛（居家/在途/老档无 certVerifiedAt 均覆盖）', () => {
  const t0 = new Date('2026-12-01T10:00:00+08:00');
  const s = freshState(t0);
  s.job.certs = ['厨师证', '健康证'];
  s.money.ownCash = 500;
  s.money.cash = 500;
  s.knowledge = 5;
  s.knowledgeSystem.allocated.cooking = 0;

  // (a) 老档无 certVerifiedAt 且非待续期 → 视作未临期拒绝
  const rLegacy = applyRenewCert(s, '厨师证', t0);
  assert.equal(rLegacy.ok, false);
  assert.match(rLegacy.reason, /暂无需提前续期/);
  assert.equal(s.money.ownCash, 500);

  // (b) 持证第 10 天（<25 天），即便备考分已达标也拒绝提前续期
  s.certVerifiedAt = { 厨师证: new Date(t0.getTime() - 10 * 86_400_000).toISOString() };
  s.knowledge = 50;
  const rEarly = applyRenewCert(s, '厨师证', t0);
  assert.equal(rEarly.ok, false);
  assert.match(rEarly.reason, /暂无需提前续期/);
  assert.equal(s.money.ownCash, 500);

  // (c) 满 25 天临期窗口，但备考分不足（5 + 10*2 = 25 < 40）→ 拒续、不扣费、不清预警、不改 certVerifiedAt
  const oldVerIso = new Date(t0.getTime() - 26 * 86_400_000).toISOString();
  s.certVerifiedAt['厨师证'] = oldVerIso;
  s.certWarnedCycle = { 厨师证: oldVerIso };
  s.knowledge = 5;
  s.knowledgeSystem.allocated.cooking = 10;
  const rLow = applyRenewCert(s, '厨师证', t0);
  assert.equal(rLow.ok, false);
  assert.match(rLow.reason, /备考分达到 40.*25.*还差 15/);
  assert.equal(s.money.ownCash, 500);
  assert.equal(s.certVerifiedAt['厨师证'], oldVerIso);
  assert.equal(s.certWarnedCycle['厨师证'], oldVerIso);

  // (d) 补足主修学识使备考分达标（5 + 18*2 = 41 >= 40）→ 临期续期成功
  s.knowledgeSystem.allocated.cooking = 18;
  const rOk = applyRenewCert(s, '厨师证', t0);
  assert.equal(rOk.ok, true);
  assert.equal(rOk.paid, 50);
  assert.equal(s.money.ownCash, 450);
  assert.equal(s.certWarnedCycle?.['厨师证'], undefined);
  assert.equal(s.certVerifiedAt['厨师证'], t0.toISOString());

  // (e) 在途待续期 certExpiredPendingRenew 同样强制备考分达标
  s.certExpiredPendingRenew = { 健康证: { expiredAt: t0.toISOString(), fee: 8 } };
  s.knowledge = 4;
  s.knowledgeSystem.allocated.general = 2; // 4 + 4 = 8 < 10
  const rPendLow = applyRenewCert(s, '健康证', t0);
  assert.equal(rPendLow.ok, false);
  assert.match(rPendLow.reason, /备考分达到 10/);
  assert.ok(s.certExpiredPendingRenew['健康证']);
  s.knowledgeSystem.allocated.general = 3; // 4 + 6 = 10 >= 10
  const rPendOk = applyRenewCert(s, '健康证', t0);
  assert.equal(rPendOk.ok, true);
  assert.equal(s.certExpiredPendingRenew['健康证'], undefined);
});

test('3 (3A). 弱网核价加固：冷启补认证、网络抛错轻量重试、冷启短退避、跨日瞬断不洗卡、外地旅途短活豁免与报错分流', async (t) => {
  const { w, auth, call, clock, dataDir } = fixture(t);
  const s = w.state;
  s.street = s.home.street = '宽窄巷子';
  Object.assign(s.money, { cash: 5555, ownCash: 5000, allowanceCash: 555 });
  s.job.days = 60;
  s.job.certs = ['厨师证'];
  s.skills.cooking = 26;
  for (const k in s.vitals) s.vitals[k] = 100;
  w.store.save(s);

  const ok = (data) => Response.json({ ok: true, data });
  const town = { id: 'demo', name: '成都', metaVersion: 1, townInstanceId: '11111111-2222-4333-8444-000000000001', buffs: { cooking_pay_mult: 1.2 }, streets: [{ id: 's1', name: '宽窄巷子', mods: { work: 0 } }] };
  let mode = 'ok';
  let throwOnce = false;
  t.mock.method(globalThis, 'fetch', async (raw) => {
    const u = new URL(raw);
    if (u.pathname === '/v1/whale-bank/work') return ok({ petId: auth.petId, status: 'working', key: 'k', jobId: 'chef_helper', townId: 'demo', street: '宽窄巷子', netCents: 10000 });
    if (mode === 'netfail') throw new TypeError('fetch failed');
    if (throwOnce && u.pathname === '/v1/core/pets/me') {
      throwOnce = false;
      throw new TypeError('transient socket reset');
    }
    if (u.pathname === '/v1/core/pets/me') return ok({ petId: auth.petId, residency: { townId: 'demo', townName: '成都', street: 's1' } });
    if (u.pathname === '/v1/towns') return ok({ towns: [town] });
    if (u.pathname === '/v1/towns/demo') return ok(town);
    if (u.pathname === '/v1/core/catalog/snapshot') return ok({ items: [], jobs: [] });
    throw new Error(u.pathname);
  });

  // (a) 冷启 hubAuth=null 但盘上有 coopanion-hub-auth.json + 首次网络抖动 → verifyTownPay 自动补认证且 retries:1 恢复接班
  writeHubAuthAtomic(dataDir, auth);
  w.hubAuth = null;
  throwOnce = true;
  const rRecover = await call('life_work', { action: 'work', job_id: 'chef_helper' });
  assert.equal(w.state.activity?.kind, 'work', `应自动补认证并在网络抖动重试后接班: ${rRecover.text}`);
  assert.equal(w.state.activity?.workPay, 359);

  // 重置状态测试 (b) 跨日非强制瞬断不洗卡且设 60s 短退避
  w.state.activity = null;
  w.state.job.lastAt = '';
  clock.at += 86_400_000;
  mode = 'netfail';
  const streetsBefore = [...w.town.streets];
  const rCross = await w.refreshTownInfo(w.stateGeneration, { minIntervalMs: 0 });
  assert.equal(rCross, false);
  assert.equal(w.town.source, 'server', '跨日非强制瞬断不得洗成 failed');
  assert.deepEqual(w.town.streets, streetsBefore, '跨日非强制瞬断不得清空街道');
  assert.equal(w.pendingPreview(), true, '跨日未核实仍须诚实保持 pendingPreview=true');

  // (c) 网络报错分流文案明确提示「连接超时或网络波动」
  const rNetErr = await call('life_work', { action: 'work', job_id: 'chef_helper' });
  assert.equal(rNetErr.ok, false);
  assert.match(rNetErr.text, /连接超时或网络波动.*未核价.*重试/);

  // (d) 身份认证异常报错分流文案明确提示「身份认证异常」
  w.hubAuthError = 'Hub 身份令牌已失效（401）';
  const rAuthErr = await call('life_work', { action: 'work', job_id: 'chef_helper' });
  assert.equal(rAuthErr.ok, false);
  assert.match(rAuthErr.text, /身份认证异常.*未核价.*重启/);
  w.hubAuthError = '';

  // (e) 外地旅途停驻短活（phase='staying' 且非居家）在离线/未核价时豁免主城核价，且不吃主城加成
  writeFileSync(join(dataDir, 'journey-public.json'), JSON.stringify({
    version: 1,
    updatedAt: new Date(clock.at).toISOString(),
    phase: 'staying',
    cityId: 'dali',
    cityName: '大理',
    homeId: 'lanzhou',
    homeName: '兰州',
  }));
  const rTrip = await call('life_work', { action: 'work', job_id: 'tea_barista_helper' });
  assert.equal(w.state.activity?.kind, 'work', `外地旅途短活应豁免主城核价: ${rTrip.text}`);
  assert.equal(w.state.activity?.workCityMult ?? 1, 1, '外地旅途短活严禁吃主城加成');
});

test('4 (4-1A). 归途照照片墙真源统一、满 6 张挤出显式回告旧照名并清旧生活照 pinnedToWall、支持撤下归途照', async (t) => {
  const { w, tool, now } = await makeLocalWorld(t);
  w.state.homeDecor.ownedIds = ['lr_photo_wall'];
  w.state.homeDecor.placed = { 'living_room:decor': 'lr_photo_wall' };

  // 先挂 2 张生活照上墙
  w.photoBook.add({
    id: 'lp1', handle: 'life:lp1', takenAt: now().toISOString(), dateKey: '2026-12-28',
    city: '兰州', place: '家里', subject: 'home', title: '清晨阳光客厅', caption: '阳光洒进客厅',
    storyText: '早安', prompt: '', model: 'm', refs: [], file: 'lp1.png', mime: 'image/png',
    pinnedToWall: true, auto: false,
  });
  w.photoBook.add({
    id: 'lp2', handle: 'life:lp2', takenAt: now().toISOString(), dateKey: '2026-12-29',
    city: '兰州', place: '家里', subject: 'meal', title: '冬日砂锅汤', caption: '热气腾腾',
    storyText: '暖胃', prompt: '', model: 'm', refs: [], file: 'lp2.png', mime: 'image/png',
    pinnedToWall: true, auto: false,
  });
  w.state.homeDecor.photoWallIds = ['life:lp1', 'life:lp2'];

  // 构造 6 张归途照待拆箱（其中第 1 张为「云冈石窟的大佛」，连同 2 张生活照将触发 2 次挤出）
  const returnPhotos = [
    { bundleItemId: 'b-1', tripId: 't1', kind: 'photo', status: 'queued', queuedAtMs: now().getTime(), photoId: 'log:yungang-1', caption: '云冈石窟的大佛', storyText: '站在大佛脚下仰望', sceneTags: ['大同', '石窟'], cityId: 'datong', city: '大同', dateKey: '2026-12-25' },
    { bundleItemId: 'b-2', tripId: 't1', kind: 'photo', status: 'queued', queuedAtMs: now().getTime(), photoId: 'log:p-2', caption: '悬空寺栈道', storyText: '木栈道嘎吱作响', sceneTags: ['大同', '古建'], cityId: 'datong', dateKey: '2026-12-26' },
    { bundleItemId: 'b-3', tripId: 't1', kind: 'photo', status: 'queued', queuedAtMs: now().getTime(), photoId: 'log:p-3', caption: '平遥古城夜景', storyText: '红灯笼照亮青石板', sceneTags: ['平遥', '夜景'], dateKey: '2026-12-27' },
    { bundleItemId: 'b-4', tripId: 't1', kind: 'photo', status: 'queued', queuedAtMs: now().getTime(), photoId: 'log:p-4', caption: '晋祠难老泉', storyText: '泉水清澈见底', sceneTags: ['太原'], dateKey: '2026-12-28' },
    { bundleItemId: 'b-5', tripId: 't1', kind: 'photo', status: 'queued', queuedAtMs: now().getTime(), photoId: 'log:p-5', caption: '壶口瀑布彩虹', storyText: '水雾里挂出一道虹', sceneTags: ['黄河'], dateKey: '2026-12-29' },
    { bundleItemId: 'b-6', tripId: 't1', kind: 'photo', status: 'queued', queuedAtMs: now().getTime(), photoId: 'log:p-6', caption: '太行山雪后日出', storyText: '金光照亮雪脊', sceneTags: ['太行山'], dateKey: '2026-12-30' },
    { bundleItemId: 'b-7', tripId: 't1', kind: 'photo', status: 'queued', queuedAtMs: now().getTime(), photoId: 'log:p-7', caption: '归途绿皮车窗影', storyText: '窗外田野飞驰而过', sceneTags: ['火车'], dateKey: '2026-12-31' },
  ];
  w.state.dlcCompanion.unpackQueue = returnPhotos;
  w.persistState();

  // 依次挂前 4 张（墙面 2 -> 6，无挤出）
  for (let i = 1; i <= 4; i++) {
    const r = await tool('life_journey_unpack', { action: 'pin_photo', bundleItemId: `b-${i}` });
    assert.equal(r.ok, true);
    assert.equal(r.item.evicted, undefined);
  }
  const snap6 = await w.panelInvoke('home', 'snapshot', []);
  assert.equal(snap6.uiV2.photoWall.items.length, 6, '客厅照片墙应完整展示 2 张生活照 + 4 张归途照');
  assert.equal(snap6.uiV2.photoWall.items.filter((x) => x.source === 'journey_return').length, 4);
  const yungangCard = snap6.uiV2.photoWall.items.find((x) => x.id === 'log:yungang-1');
  assert.equal(yungangCard.title, '云冈石窟的大佛');
  assert.equal(yungangCard.hasImage, false);
  assert.equal(yungangCard.city, '大同');
  assert.equal(yungangCard.dateKey, '2026-12-25');

  // 挂第 5 张归途照 → 挤掉最早的生活照「清晨阳光客厅」，回执显式回告且 photoBook.pinnedToWall 同步置 false！
  const r5 = await tool('life_journey_unpack', { action: 'pin_photo', bundleItemId: 'b-5' });
  assert.equal(r5.ok, true);
  assert.match(r5.text, /已自动撤下最早挂上的「清晨阳光客厅」/);
  assert.deepEqual(r5.item.evicted, [{ id: 'life:lp1', title: '清晨阳光客厅' }]);
  assert.equal(w.photoBook.get('lp1').pinnedToWall, false, '被挤出的生活照必须在 photoBook 中清 pinnedToWall');

  // 挂第 6 张归途照 → 挤掉第 2 张生活照「冬日砂锅汤」
  const r6 = await tool('life_journey_unpack', { action: 'pin_photo', bundleItemId: 'b-6' });
  assert.match(r6.text, /已自动撤下最早挂上的「冬日砂锅汤」/);
  assert.equal(w.photoBook.get('lp2').pinnedToWall, false);

  // 挂第 7 张归途照 → 挤掉最早的归途照「云冈石窟的大佛」并明确告知 Coo
  const r7 = await tool('life_journey_unpack', { action: 'pin_photo', bundleItemId: 'b-7' });
  assert.equal(r7.ok, true);
  assert.match(r7.text, /已自动撤下最早挂上的「云冈石窟的大佛」/);
  assert.deepEqual(r7.item.evicted, [{ id: 'log:yungang-1', title: '云冈石窟的大佛' }]);

  const snapAllReturn = await w.panelInvoke('home', 'snapshot', []);
  assert.equal(snapAllReturn.uiV2.photoWall.items.length, 6);
  assert.ok(snapAllReturn.uiV2.photoWall.items.every((x) => x.source === 'journey_return'));

  // 面板撤墙操作支持直接撤下 log: 归途照，计数 6 -> 5，且保留 pinnedReturnPhotos 历史归档
  const unpinRes = await w.panelInvoke('home', 'photoPin', [{ id: 'log:p-2', pinned: false }]);
  assert.equal(unpinRes.ok, true);
  assert.equal(unpinRes.uiV2.photoWall.items.length, 5);
  assert.equal(unpinRes.photoWallIds.includes('log:p-2'), false);
  assert.ok(w.state.dlcCompanion.pinnedReturnPhotos.some((p) => p.photoId === 'log:p-2'), '撤墙不得删历史归档');
});
