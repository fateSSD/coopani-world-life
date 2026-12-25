import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { LIFE_DEFAULTS } from '../src/config.ts';
import { LifeWorld, LIFE_DESCRIBE } from '../src/world.ts';
// 三期（career_phase3）默认关闭：既有 26 工具契约按关闭态比对
const DESCRIBE_TOOLS_DLC3_OFF = LIFE_DESCRIBE.tools.filter((t) => t.optionalDlc !== 'career_phase3');
import { StateStore, freshState } from '../src/state.ts';
import {
  STYLE_AXIS_TAGS, STYLE_EMA_ALPHA, STYLE_WEIGHT_MIN, STYLE_WEIGHT_MAX, STYLE_PROCESSED_LIMIT,
  deriveStyleTags, recordStyleBehavior, setStyleSeed, setStyleNote, normalizeStyleProfile, freshStyleProfile, styleProfileView,
  styleEventIdOfOutfit, styleEventIdOfDecor, styleEventIdOfMeal, styleEventIdOfJourneySpot, styleEventIdOfHobby,
  inferOutfitStyleTag, inferTasteStyleTag, inferLivingStyleTag, inferTravelStyleTag,
  styleSoftOutfitHint, styleSoftLivingHint,
} from '../src/style-profile.ts';
import { rankSpecialtiesByStyle, specialtyStyleWeight } from '../src/city-specialties.ts';
import { defaultLifeModuleDocument } from '../src/prompt-modules.ts';

const TINY_PNG_B64 = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=';

function estTokens(s) {
  let nonAscii = 0;
  let ascii = 0;
  for (const ch of s) {
    if (ch.codePointAt(0) > 0x7f) nonAscii++;
    else ascii++;
  }
  return Math.round(nonAscii * 0.7 + ascii * 0.28);
}

function cleanupDir(dir) {
  rmSync(dir, { recursive: true, force: true });
}

function makeHost() {
  const pushed = [];
  const deferred = [];
  const warnings = [];
  return {
    pushed,
    deferred,
    warnings,
    log: {
      trace() {}, debug() {}, info() {},
      warn: (...a) => warnings.push(a.join(' ')),
      error: (...a) => warnings.push(a.join(' ')),
    },
    pushEvent: async (e, opts) => {
      const env = { ...e, ...(opts ? { trigger: opts.trigger } : {}), cursor: pushed.length + 1 };
      pushed.push(env);
      return env;
    },
    pushDeferred: (spec, opts) => { deferred.push({ spec, opts }); },
    store: {},
    drainPendingEvents: async () => [],
  };
}

async function startWorld(dir, now, cfgPatch = {}, host = makeHost()) {
  const getNow = typeof now === 'function' ? now : () => now;
  const world = new LifeWorld({
    cfg: { ...LIFE_DEFAULTS(), enabled: true, weatherMode: 'builtin', ...cfgPatch },
    dataDir: dir,
    botName: '大肥鱼',
    now: getNow,
  });
  await world.start(host);
  return { world, host };
}

function readPublic(dir) {
  return JSON.parse(readFileSync(join(dir, 'life-public.json'), 'utf8'));
}

function writeJourney(dir, now, obj) {
  writeFileSync(join(dir, 'journey-public.json'), JSON.stringify({
    schema: 1,
    updatedAt: now.toISOString(),
    clock: { worldNow: now.toISOString(), speed: 1 },
    ...obj,
  }), 'utf8');
}

function approx(actual, expected, eps = 1e-4, msg = '') {
  assert.ok(Math.abs(actual - expected) <= eps, `${msg} expected ${expected}, got ${actual}`);
}

test('判据1：冷启动严格 []、事件幂等、四维独立、EMA α=0.08 与双向钳制 [0.75,1.35]', async () => {
  // 冷启动：null / 空对象 / 新画像均严格 []
  assert.deepEqual(deriveStyleTags(null), []);
  assert.deepEqual(deriveStyleTags(undefined), []);
  assert.deepEqual(deriveStyleTags({}), []);
  assert.deepEqual(deriveStyleTags(freshStyleProfile()), []);

  const st = freshState(new Date('2026-12-20T10:00:00+08:00'));
  const stView0 = styleProfileView(st.dlcCompanion?.styleProfile ?? null);
  assert.deepEqual(stView0.tags, [], '新档 sampleCount=0 无种子应严格 []');
  assert.equal(stView0.sampleCount, 0);

  // 首次行为：α=0.08 从 1.0 到 1.08
  const ev1 = styleEventIdOfOutfit('2026-12-20', '机车皮夹克');
  assert.match(ev1, /^outfit:2026-12-20:[0-9a-f]{12}$/);
  const r1 = recordStyleBehavior(st, { eventId: ev1, axis: 'outfit', tag: 'moto_sleek' });
  assert.equal(r1.ok, true);
  assert.equal(r1.applied, true);
  assert.equal(r1.leadingChanged, true, '首次跨过 1.06 阈值应产生领先标签');
  assert.equal(r1.weight, 1.08);
  assert.equal(r1.previousLeading, null);
  assert.equal(r1.leading, 'moto_sleek');
  assert.equal(st.dlcCompanion.styleProfile.sampleCount, 1);
  assert.deepEqual(st.dlcCompanion.styleProfile.axisSampleCount, { outfit: 1, living: 0, taste: 0, travel: 0 });
  assert.deepEqual(deriveStyleTags(st.dlcCompanion.styleProfile), ['moto_sleek']);
  // 四维独立：其余维度权重仍为 1
  for (const ax of ['living', 'taste', 'travel']) {
    assert.equal(st.dlcCompanion.styleProfile.weights[ax][STYLE_AXIS_TAGS[ax][0]], 1);
  }

  // 第二次唯一事件：EMA 递推 1.08*0.92 + 2*0.08 = 1.1536
  const r2 = recordStyleBehavior(st, { eventId: 'outfit:2026-12-20:second', axis: 'outfit', tag: 'moto_sleek' });
  assert.equal(r2.applied, true);
  approx(r2.weight, 1.08 * (1 - STYLE_EMA_ALPHA) + 2 * STYLE_EMA_ALPHA);
  approx(r2.weight, 1.1536);
  // 同 eventId 重放：绝不重复累加
  const dup = recordStyleBehavior(st, { eventId: ev1, axis: 'outfit', tag: 'moto_sleek' });
  assert.equal(dup.ok, true);
  assert.equal(dup.applied, false);
  assert.equal(dup.duplicate, true);
  assert.equal(dup.weight, r2.weight);
  assert.equal(st.dlcCompanion.styleProfile.sampleCount, 2);
  assert.equal(st.dlcCompanion.styleProfile.processedEventIds.filter((x) => x === ev1).length, 1);

  // 其他三维独立更新，互不串扰
  const rLiving = recordStyleBehavior(st, { eventId: styleEventIdOfDecor('living_room.decor', 'lr_rug_woven', 1234), axis: 'living', tag: 'reed_calm' });
  const rTaste = recordStyleBehavior(st, { eventId: styleEventIdOfMeal('meal-1'), axis: 'taste', tag: 'spicy_savory' });
  const rTravel = recordStyleBehavior(st, { eventId: styleEventIdOfJourneySpot('trip-1', '西湖'), axis: 'travel', tag: 'nature' });
  assert.equal(rLiving.weight, 1.08);
  assert.equal(rTaste.weight, 1.08);
  assert.equal(rTravel.weight, 1.08);
  assert.equal(st.dlcCompanion.styleProfile.weights.outfit.moto_sleek, r2.weight, '更新 living/taste/travel 不得改动 outfit');
  assert.equal(st.dlcCompanion.styleProfile.weights.living.reed_calm, 1.08);
  assert.equal(st.dlcCompanion.styleProfile.weights.taste.spicy_savory, 1.08);
  assert.equal(st.dlcCompanion.styleProfile.weights.travel.nature, 1.08);
  assert.deepEqual(deriveStyleTags(st.dlcCompanion.styleProfile), ['moto_sleek', 'reed_calm', 'spicy_savory', 'nature']);

  // 非法入参拒绝且不改权重
  const beforeBad = JSON.stringify(st.dlcCompanion.styleProfile);
  assert.equal(recordStyleBehavior(st, { eventId: 'bad1', axis: 'nope', tag: 'moto_sleek' }).ok, false);
  assert.equal(recordStyleBehavior(st, { eventId: 'bad2', axis: 'outfit', tag: 'heritage' }).ok, false);
  assert.equal(recordStyleBehavior(st, { eventId: '', axis: 'outfit', tag: 'moto_sleek' }).ok, false);
  assert.equal(JSON.stringify(st.dlcCompanion.styleProfile), beforeBad);

  // 双向钳制：上限 1.35、下限 0.75，永不为 0
  let sawSwitch = false;
  for (let i = 0; i < 120; i += 1) {
    const rr = recordStyleBehavior(st, { eventId: `outfit:upper:${i}`, axis: 'outfit', tag: 'wa_relaxed' });
    if (rr.leadingChanged) sawSwitch = true;
    assert.ok(rr.weight <= STYLE_WEIGHT_MAX && rr.weight > 0);
  }
  assert.equal(st.dlcCompanion.styleProfile.weights.outfit.wa_relaxed, STYLE_WEIGHT_MAX, '连续强化必须钳制在 1.35');
  assert.equal(sawSwitch, true, 'wa_relaxed 反超后应报告领先标签变化');
  assert.equal(st.dlcCompanion.styleProfile.weights.outfit.moto_sleek, r2.weight, '非目标标签不随强化变动');
  for (let i = 0; i < 120; i += 1) {
    const rr = recordStyleBehavior(st, { eventId: `living:lower:${i}`, axis: 'living', tag: 'retro_cozy', strength: -2 });
    assert.ok(rr.weight >= STYLE_WEIGHT_MIN && rr.weight > 0);
  }
  assert.equal(st.dlcCompanion.styleProfile.weights.living.retro_cozy, STYLE_WEIGHT_MIN, '连续下调必须钳制在 0.75');
  assert.ok(Object.values(st.dlcCompanion.styleProfile.weights.living).every((w) => w >= STYLE_WEIGHT_MIN && w <= STYLE_WEIGHT_MAX && w > 0));
  const norm = normalizeStyleProfile(st.dlcCompanion.styleProfile);
  assert.ok(Object.values(norm.weights.outfit).every((w) => w >= STYLE_WEIGHT_MIN && w <= STYLE_WEIGHT_MAX));

  // 有界保序去重：超过上限只保留最近 N 个，顺序为追加顺序
  const stBounded = freshState(new Date('2026-12-20T10:00:00+08:00'));
  for (let i = 0; i < STYLE_PROCESSED_LIMIT + 25; i += 1) {
    recordStyleBehavior(stBounded, { eventId: `hobby:h-${i}`, axis: 'taste', tag: 'fresh_light' });
  }
  const ids = stBounded.dlcCompanion.styleProfile.processedEventIds;
  assert.equal(ids.length, STYLE_PROCESSED_LIMIT, 'processedEventIds 必须有界');
  assert.equal(ids[0], `hobby:h-25`, '有界裁剪按保序丢弃最旧');
  assert.equal(ids[ids.length - 1], `hobby:h-${STYLE_PROCESSED_LIMIT + 24}`);

  // 持久化：重载后画像与幂等集合不丢
  const dir = mkdtempSync(join(tmpdir(), 'life-style-persist-'));
  try {
    const now = new Date('2026-12-20T10:00:00+08:00');
    const store = new StateStore(dir);
    store.save(st);
    const loaded = store.load(now).state;
    assert.deepEqual(deriveStyleTags(loaded.dlcCompanion.styleProfile), ['wa_relaxed', 'reed_calm', 'spicy_savory', 'nature']);
    const replay = recordStyleBehavior(loaded, { eventId: ev1, axis: 'outfit', tag: 'moto_sleek' });
    assert.equal(replay.applied, false);
    assert.equal(replay.duplicate, true);
  } finally {
    cleanupDir(dir);
  }
});

test('判据1：journey-spot 轮询同一快照幂等 + 归途包景点消费 + style-shift piggyback', async () => {
  const now = new Date('2026-12-20T10:00:00+08:00');
  const dir = mkdtempSync(join(tmpdir(), 'life-style-journey-'));
  try {
    const { world, host } = await startWorld(dir, now, { dlcCompanionEnabled: true });
    const poll = async () => {
      world.state.updatedAt = new Date(now.getTime() - 5_000).toISOString();
      await world.settleBeforeTool(now);
    };

    writeJourney(dir, now, {
      phase: 'staying',
      city: { id: 'beijing', name: '北京', timezone: 'Asia/Shanghai' },
      tripId: 'trip-j1',
      atSpot: { name: '故宫博物院', until: new Date(now.getTime() + 3_600_000).toISOString() },
    });
    await poll();
    let profile = world.state.dlcCompanion.styleProfile;
    assert.equal(profile.sampleCount, 1);
    assert.equal(profile.axisSampleCount.travel, 1);
    assert.equal(profile.axisSampleCount.outfit + profile.axisSampleCount.living + profile.axisSampleCount.taste, 0, 'journey-spot 只更新 travel 维');
    assert.equal(profile.weights.travel.heritage, 1.08);
    assert.equal(profile.processedEventIds.includes('journey-spot:trip-j1:故宫博物院'), true);
    assert.deepEqual(deriveStyleTags(profile), ['heritage']);
    assert.deepEqual(readPublic(dir).styleTags, ['heritage']);
    let shifts = host.pushed.filter((e) => e.type === 'life.style_shift');
    assert.equal(shifts.length, 1);
    assert.equal(shifts[0].trigger, 'piggyback');
    assert.equal(shifts[0].senderKey, 'style-shift:2026-12:travel');
    assert.match(shifts[0].text, /人文古迹/);

    // 同一快照反复轮询：绝不重复累加
    await poll();
    await poll();
    await poll();
    profile = world.state.dlcCompanion.styleProfile;
    assert.equal(profile.sampleCount, 1, '同一快照轮询不得重复计分');
    assert.equal(profile.weights.travel.heritage, 1.08);
    assert.equal(profile.processedEventIds.length, 1);
    assert.equal(host.pushed.filter((e) => e.type === 'life.style_shift').length, 1, '领先未变化不再推 style-shift');

    // 同一趟新景点：新 eventId 计一次，但平票仍按枚举序领先 heritage
    writeJourney(dir, now, {
      phase: 'staying',
      city: { id: 'hangzhou', name: '杭州', timezone: 'Asia/Shanghai' },
      tripId: 'trip-j1',
      atSpot: { name: '西湖', until: new Date(now.getTime() + 3_600_000).toISOString() },
      plannedRoute: { toCityId: 'hangzhou', toCity: '杭州', userSpots: ['西湖'] },
    });
    await poll();
    profile = world.state.dlcCompanion.styleProfile;
    assert.equal(profile.sampleCount, 2);
    assert.equal(profile.weights.travel.nature, 1.08);
    assert.equal(profile.processedEventIds.includes('journey-spot:trip-j1:西湖'), true);
    assert.deepEqual(deriveStyleTags(profile), ['heritage'], '1.08 平票按枚举顺序仍保持 heritage');
    // plannedRoute 同景点复用同一 eventId，不重复
    await poll();
    assert.equal(world.state.dlcCompanion.styleProfile.sampleCount, 2);

    // 单 37 归途包照片携带的景点/场景标签只计一次
    writeJourney(dir, now, {
      phase: 'home',
      city: { id: 'lanzhou', name: '兰州', timezone: 'Asia/Shanghai' },
      lastTripId: '',
      pendingReturnBundles: [{
        tripId: 'trip-j2',
        returnAt: now.toISOString(),
        homeCityId: 'lanzhou',
        souvenirs: [],
        photos: [{ bundleItemId: 'p1', photoId: 'ph1', caption: '古城墙', storyText: '西安·古城墙（2026-12-19）', sceneTags: ['西安', '城墙'] }],
        tasteNotes: [],
        specialtyPacks: [],
      }],
    });
    await poll();
    profile = world.state.dlcCompanion.styleProfile;
    assert.equal(profile.axisSampleCount.travel, 3);
    assert.equal(profile.weights.travel.heritage, Math.round((1.08 * 0.92 + 2 * 0.08) * 10000) / 10000);
    assert.equal(profile.processedEventIds.includes('journey-spot:trip-j2:古城墙'), true);
    await poll();
    assert.equal(world.state.dlcCompanion.styleProfile.axisSampleCount.travel, 3, '同一归途包轮询绝不重复累加');

    // 主导标签切换：更多 nature 景点让 nature 反超并触发新的 piggyback
    writeJourney(dir, now, {
      phase: 'home',
      city: { id: 'lanzhou', name: '兰州', timezone: 'Asia/Shanghai' },
      pendingReturnBundles: [
        { tripId: 'trip-j2', photos: [{ bundleItemId: 'p1', photoId: 'ph1', storyText: '西安·古城墙（2026-12-19）' }] },
        {
          tripId: 'trip-j3', photos: [
            { bundleItemId: 'p2', photoId: 'ph2', storyText: '杭州·西湖（2026-12-19）' },
            { bundleItemId: 'p3', photoId: 'ph3', storyText: '杭州·森林公园（2026-12-19）' },
            { bundleItemId: 'p4', photoId: 'ph4', storyText: '杭州·湿地公园（2026-12-19）' },
          ],
        },
      ],
    });
    await poll();
    profile = world.state.dlcCompanion.styleProfile;
    assert.equal(styleProfileView(profile).leading.travel, 'nature');
    assert.deepEqual(deriveStyleTags(profile), ['nature']);
    shifts = host.pushed.filter((e) => e.type === 'life.style_shift');
    assert.equal(shifts.length, 2, '领先标签变化应再次推送');
    assert.ok(shifts.every((e) => e.senderKey === 'style-shift:2026-12:travel' && e.trigger === 'piggyback'));
    assert.match(shifts[1].text, /自然山水/);
    assert.deepEqual(readPublic(dir).styleTags, ['nature']);
    await world.stop();
  } finally {
    cleanupDir(dir);
  }
});

test('判据1：初始种子单次生效重载不叠加、修改/清除恢复 []、life_style_note 与面板入口', async () => {
  const now = new Date('2026-12-20T10:00:00+08:00');
  const dir = mkdtempSync(join(tmpdir(), 'life-style-seeds-'));
  try {
    const { world } = await startWorld(dir, now, { dlcCompanionEnabled: true });
    const tool = world.tools().find((t) => t.name === 'life_style_note');
    assert.ok(tool, '开启二期应暴露 life_style_note');
    assert.equal(tool.optionalDlc, 'companion_phase2');
    assert.equal(tool.tags.includes('write'), true);

    // 冷启动 inspect：严格 [] 且有解释
    const coldInsp = await tool.handler({ action: 'inspect' });
    assert.equal(coldInsp.ok, true);
    assert.deepEqual(coldInsp.tags, []);
    assert.deepEqual(coldInsp.profile.tags, []);
    assert.equal(coldInsp.profile.sampleCount, 0);
    assert.match(coldInsp.text, /冷启动/);
    assert.match(coldInsp.text, /1\.06/);
    assert.match(coldInsp.text, /0\.75/);
    assert.match(coldInsp.text, /1\.35/);

    // 非法 set_note 节点校验
    const noInput = await tool.handler({ action: 'set_note' });
    assert.equal(noInput.ok, false);
    assert.equal(noInput.errorCode, 'NOTHING_TO_UPDATE');
    const badAxis = await tool.handler({ action: 'set_note', axis: 'bogus', seed: 'moto_sleek' });
    assert.equal(badAxis.ok, false);
    assert.equal(badAxis.errorCode, 'INVALID_AXIS');
    const badSeed = await tool.handler({ action: 'set_note', axis: 'outfit', seed: 'warm_wood' });
    assert.equal(badSeed.ok, false);
    assert.equal(badSeed.errorCode, 'INVALID_SEED_TAG');
    const badAction = await tool.handler({ action: 'reset_all' });
    assert.equal(badAction.ok, false);
    assert.equal(badAction.errorCode, 'UNKNOWN_ACTION');
    assert.equal(world.state.dlcCompanion.styleProfile?.sampleCount ?? 0, 0, '非法输入不得改动画像');

    // 设置种子：一次性 +0.08 偏置，输出标签且公开快照同步
    const setOutfit = await tool.handler({ action: 'set_note', axis: 'outfit', seed: 'moto_sleek' });
    assert.equal(setOutfit.ok, true);
    assert.equal(setOutfit.changed, true);
    assert.equal(setOutfit.seedAppliedVersion, 1);
    assert.deepEqual(setOutfit.tags, ['moto_sleek']);
    assert.deepEqual(readPublic(dir).styleTags, ['moto_sleek']);
    let rawProfile = world.state.dlcCompanion.styleProfile;
    assert.equal(rawProfile.weights.outfit.moto_sleek, 1, '种子不写入基础权重（避免重载叠加）');
    assert.equal(rawProfile.seeds.outfit, 'moto_sleek');
    assert.equal(rawProfile.seedAppliedVersion, 1);
    assert.equal(styleProfileView(rawProfile).effectiveWeights.outfit.moto_sleek, 1.08);
    assert.equal(rawProfile.sampleCount, 0);

    // 重载多次：绝不叠加偏置/版本/标签
    const snapshotBeforeReload = JSON.stringify(world.state.dlcCompanion.styleProfile);
    await world.stop();
    const { world: w2, host: host2 } = await startWorld(dir, now, { dlcCompanionEnabled: true });
    const reloadedProfile = w2.state.dlcCompanion.styleProfile;
    assert.equal(reloadedProfile.seeds.outfit, 'moto_sleek');
    assert.equal(reloadedProfile.seedAppliedVersion, 1);
    assert.equal(reloadedProfile.weights.outfit.moto_sleek, 1);
    assert.equal(styleProfileView(reloadedProfile).effectiveWeights.outfit.moto_sleek, 1.08);
    assert.deepEqual(readPublic(dir).styleTags, ['moto_sleek']);
    for (let i = 0; i < 3; i += 1) {
      w2.state.updatedAt = new Date(now.getTime() - 5_000).toISOString();
      await w2.settleBeforeTool(now);
    }
    assert.equal(w2.state.dlcCompanion.styleProfile.seedAppliedVersion, 1);
    assert.equal(styleProfileView(w2.state.dlcCompanion.styleProfile).effectiveWeights.outfit.moto_sleek, 1.08);
    assert.deepEqual(readPublic(dir).styleTags, ['moto_sleek']);
    assert.equal(JSON.parse(snapshotBeforeReload).weights.outfit.moto_sleek, 1);

    // 修改种子：只保留新种子偏置（旧种子撤掉），版本递增
    const tool2 = w2.tools().find((t) => t.name === 'life_style_note');
    const mod = await tool2.handler({ action: 'set_note', axis: 'outfit', seed: 'wa_relaxed' });
    assert.equal(mod.ok, true);
    assert.equal(mod.changed, true);
    assert.equal(mod.seedAppliedVersion, 2);
    assert.deepEqual(mod.tags, ['wa_relaxed']);
    assert.deepEqual(readPublic(dir).styleTags, ['wa_relaxed']);

    // 四维全部设种子：每维至多 1 个，总计 4
    await tool2.handler({ action: 'set_note', axis: 'living', seed: 'reed_calm' });
    await tool2.handler({ action: 'set_note', axis: 'taste', seed: 'light_sweet' });
    const all4 = await tool2.handler({ action: 'set_note', axis: 'travel', seed: 'slow_chill' });
    assert.deepEqual(all4.tags, ['wa_relaxed', 'reed_calm', 'light_sweet', 'slow_chill']);
    assert.equal(all4.tags.length, 4);
    assert.deepEqual(readPublic(dir).styleTags, all4.tags);

    // 清除某维种子：那维无真实样本立即中性；四维全清回 []
    const clearOutfit = await tool2.handler({ action: 'set_note', axis: 'outfit', seed: '' });
    assert.equal(clearOutfit.ok, true);
    assert.equal(clearOutfit.changed, true);
    assert.deepEqual(clearOutfit.tags, ['reed_calm', 'light_sweet', 'slow_chill']);
    assert.equal(Object.prototype.hasOwnProperty.call(w2.state.dlcCompanion.styleProfile.seeds, 'outfit'), false);
    await tool2.handler({ action: 'set_note', axis: 'living', seed: '' });
    await tool2.handler({ action: 'set_note', axis: 'taste', seed: '' });
    const clearedAll = await tool2.handler({ action: 'set_note', axis: 'travel', seed: '' });
    assert.equal(clearedAll.ok, true);
    assert.deepEqual(clearedAll.tags, []);
    assert.deepEqual(readPublic(dir).styleTags, [], '四维全清且无样本 styleTags 回到 []');
    assert.equal(w2.state.dlcCompanion.styleProfile.sampleCount, 0);
    assert.equal(styleProfileView(w2.state.dlcCompanion.styleProfile).effectiveWeights.outfit.wa_relaxed, 1);

    // 重复设同一种子/清空不存在种子：changed=false 不递增版本
    const verBefore = w2.state.dlcCompanion.styleProfile.seedAppliedVersion;
    const setAgain = await tool2.handler({ action: 'set_note', axis: 'outfit', seed: 'moto_sleek' });
    assert.equal(setAgain.changed, true);
    const setSame = await tool2.handler({ action: 'set_note', axis: 'outfit', seed: 'moto_sleek' });
    assert.equal(setSame.changed, false);
    assert.equal(w2.state.dlcCompanion.styleProfile.seedAppliedVersion, verBefore + 1);

    // 偏好手记：工具 set_note(note) 校验、持久化与清除
    const setNote = await tool2.handler({ action: 'set_note', note: '喜欢轻快利落的通勤风' });
    assert.equal(setNote.ok, true);
    assert.equal(setNote.changed, true);
    assert.equal(w2.state.dlcCompanion.styleProfile.note, '喜欢轻快利落的通勤风');
    const inspect2 = await tool2.handler({ action: 'inspect' });
    assert.match(inspect2.text, /喜欢轻快利落的通勤风/);
    const clearNote = await tool2.handler({ action: 'set_note', note: '' });
    assert.equal(clearNote.changed, true);
    assert.equal(w2.state.dlcCompanion.styleProfile.note, '');

    // 面板入口：setStyleSeed / setStyleNote 与快照回显
    const panelSet = await w2.panelInvoke('extensions', 'setStyleSeed', [{ axis: 'taste', seed: 'spicy_savory' }]);
    assert.equal(panelSet.ok, true);
    assert.equal(panelSet.dlcCompanion.styleProfile.seeds.taste, 'spicy_savory');
    assert.ok(panelSet.dlcCompanion.styleProfile.tags.includes('spicy_savory'));
    assert.deepEqual(readPublic(dir).styleTags.includes('spicy_savory'), true);
    const panelNote = await w2.panelInvoke('extensions', 'setStyleNote', [{ note: '面食与香辣都爱' }]);
    assert.equal(panelNote.ok, true);
    assert.equal(panelNote.dlcCompanion.styleProfile.note, '面食与香辣都爱');
    const panelSnap = await w2.panelInvoke('extensions', 'snapshot');
    assert.equal(panelSnap.dlcCompanion.styleProfile.note, '面食与香辣都爱');
    assert.equal(panelSnap.dlcCompanion.styleProfile.seeds.taste, 'spicy_savory');
    const panelClear = await w2.panelInvoke('extensions', 'setStyleSeed', [{ axis: 'taste', seed: '' }]);
    assert.equal(panelClear.ok, true);
    assert.deepEqual(readPublic(dir).styleTags, ['moto_sleek'], '面板清空 taste 后仅剩 outfit 种子标签');
    const panelClearOutfit = await w2.panelInvoke('extensions', 'setStyleSeed', [{ axis: 'outfit', seed: '' }]);
    assert.equal(panelClearOutfit.ok, true);
    assert.deepEqual(readPublic(dir).styleTags, [], '四维种子全清且无样本后公开快照回到 []');
    assert.equal(w2.state.dlcCompanion.styleProfile.seedAppliedVersion > verBefore, true);
    assert.ok(host2.pushed.some((e) => e.type === 'life.style_shift'), '领先变化应推 piggyback');
    await w2.stop();
  } finally {
    cleanupDir(dir);
  }
});

test('判据1：真实手信候选/伴手礼推荐软权重可观测，空画像顺序完全一致', async () => {
  const now = new Date('2026-12-20T10:00:00+08:00');
  const dir = mkdtempSync(join(tmpdir(), 'life-style-souvenir-'));
  try {
    const { world } = await startWorld(dir, now, { dlcCompanionEnabled: true });
    world.state.specialties.push(
      { id: 'inst-A', catalogId: 'cat-A', name: '桂花糕礼盒', city: '杭州', category: 'souvenir', charges: 1, stallCategory: 'craft' },
      { id: 'inst-B', catalogId: 'cat-B', name: '香辣牛肉干', city: '成都', category: 'souvenir', charges: 1, stallCategory: 'craft' },
    );

    // 空画像：顺序与旧版逐项一致
    const emptyOrder = world.findGiftSouvenirCandidates(world.journey).map((x) => x.instanceId);
    assert.deepEqual(emptyOrder, ['inst-A', 'inst-B']);
    const visitEmpty = await world.tools().find((t) => t.name === 'life_social').handler({ kind: 'visit' });
    assert.ok(visitEmpty.text.indexOf('桂花糕礼盒') >= 0 && visitEmpty.text.indexOf('桂花糕礼盒') < visitEmpty.text.indexOf('香辣牛肉干'));

    // city-specialties 纯函数：空/坏标签权重恒 1，顺序不变
    const items = [
      { id: 'inst-A', name: '桂花糕礼盒', city: '杭州', catalogId: 'cat-A' },
      { id: 'inst-B', name: '香辣牛肉干', city: '成都', catalogId: 'cat-B' },
    ];
    assert.equal(specialtyStyleWeight(items[1], []), 1);
    assert.equal(specialtyStyleWeight(items[1], null), 1);
    assert.deepEqual(rankSpecialtiesByStyle(items, []).map((x) => x.id), ['inst-A', 'inst-B']);
    assert.deepEqual(rankSpecialtiesByStyle(items, ['unknown_tag']).map((x) => x.id), ['inst-A', 'inst-B']);
    assert.ok(specialtyStyleWeight(items[1], ['spicy_savory']) > 1);

    // 设定 taste 种子（真实行为同口径，走 state 画像）后：香辣牛肉干候选上移，排序可观测变化
    const seedRoute = await world.panelInvoke('extensions', 'setStyleSeed', [{ axis: 'taste', seed: 'spicy_savory' }]);
    assert.equal(seedRoute.ok, true);
    assert.deepEqual(readPublic(dir).styleTags, ['spicy_savory']);
    const ranked = world.findGiftSouvenirCandidates(world.journey).map((x) => x.instanceId);
    assert.deepEqual(ranked, ['inst-B', 'inst-A'], '命中 spicy_savory 的真实手信应排在前面');
    const visitSpicy = await world.tools().find((t) => t.name === 'life_social').handler({ kind: 'visit' });
    assert.ok(visitSpicy.text.indexOf('香辣牛肉干') < visitSpicy.text.indexOf('桂花糕礼盒'), '伴手礼推荐随软权重变化');
    // 清除种子后恢复空画像顺序
    await world.panelInvoke('extensions', 'setStyleSeed', [{ axis: 'taste', seed: '' }]);
    assert.deepEqual(world.findGiftSouvenirCandidates(world.journey).map((x) => x.instanceId), ['inst-A', 'inst-B']);
    await world.stop();
  } finally {
    cleanupDir(dir);
  }
});

test('判据1：生图提示词——空 styleTags 逐字不变、软参考可观测、显式穿搭/方向覆盖、赠礼照零鞋履', async () => {
  const now = new Date('2026-12-20T10:00:00+08:00');
  const dirOff = mkdtempSync(join(tmpdir(), 'life-style-prompt-off-'));
  const dirOn = mkdtempSync(join(tmpdir(), 'life-style-prompt-on-'));
  try {
    const { world: wOff } = await startWorld(dirOff, now, { dlcCompanionEnabled: false });
    const { world: wOn } = await startWorld(dirOn, now, { dlcCompanionEnabled: true });
    wOff.state.street = '正宁路';
    wOn.state.street = '正宁路';
    const preview = (w, extra = {}) => w.takeLifePhoto({ previewing: true, cast: true, subject: 'home', ...extra });
    const modulePreview = (w, doc, extra = {}) => w.panelInvoke('extensions', 'modulePreview', [{ document: doc, direction: '', cast: true, ...extra }]);

    assert.deepEqual(readPublic(dirOff).styleTags, []);
    assert.deepEqual(readPublic(dirOn).styleTags, []);
    const modDoc = { ...defaultLifeModuleDocument(), enabled: true };

    // 空 styleTags：关闭态 vs 开启态空画像，经典/模块两路最终提示词逐字一致
    const offClassic = await preview(wOff);
    const onClassicEmpty = await preview(wOn);
    assert.equal(offClassic.ok, true);
    assert.equal(onClassicEmpty.ok, true);
    assert.equal(onClassicEmpty.preview.prompt, offClassic.preview.prompt, 'styleTags 为空时经典提示词必须与旧版逐字一致');
    const offModule = await modulePreview(wOff, modDoc);
    const onModuleEmpty = await modulePreview(wOn, modDoc);
    assert.equal(onModuleEmpty.ok, true);
    assert.equal(onModuleEmpty.preview.prompt, offModule.preview.prompt, 'styleTags 为空时模块提示词必须与旧版逐字一致');

    // 设置 outfit + living 种子后，软参考出现在最终提示词
    const tool = wOn.tools().find((t) => t.name === 'life_style_note');
    await tool.handler({ action: 'set_note', axis: 'outfit', seed: 'moto_sleek' });
    await tool.handler({ action: 'set_note', axis: 'living', seed: 'reed_calm' });
    assert.deepEqual(readPublic(dirOn).styleTags, ['moto_sleek', 'reed_calm']);
    const softClassic = await preview(wOn);
    assert.equal(softClassic.ok, true);
    assert.notEqual(softClassic.preview.prompt, onClassicEmpty.preview.prompt);
    assert.match(softClassic.preview.prompt, /风格软参考/);
    assert.match(softClassic.preview.prompt, /机车/);
    assert.match(softClassic.preview.prompt, /芦苇/);
    const softModule = await modulePreview(wOn, modDoc);
    assert.equal(softModule.ok, true);
    assert.match(softModule.preview.prompt, /风格软参考/);
    assert.match(softModule.preview.prompt, /机车/);

    // 显式穿搭严格覆盖 styleTags（不再注入任何风格软参考）
    const explicitOutfit = await preview(wOn, { outfit: '白衬衫配百褶裙' });
    assert.equal(explicitOutfit.ok, true);
    assert.match(explicitOutfit.preview.prompt, /白衬衫配百褶裙/);
    assert.equal(explicitOutfit.preview.prompt.includes('风格软参考'), false, '显式穿搭必须覆盖 styleTags');
    assert.equal(explicitOutfit.preview.prompt.includes('机车'), false);
    // 显式方向同样覆盖 styleTags
    const explicitDir = await preview(wOn, { direction: '在窗边安静喝咖啡' });
    assert.equal(explicitDir.ok, true);
    assert.match(explicitDir.preview.prompt, /在窗边安静喝咖啡/);
    assert.equal(explicitDir.preview.prompt.includes('风格软参考'), false, '显式方向必须覆盖 styleTags');
    // 既有手动当前穿搭（manual）也不被 styleDocs 软参考覆盖
    const todayKey = '2026-12-20';
    wOn.state.currentOutfit = { hint: '白衬衫配百褶裙', dateKey: todayKey, updatedAt: now.toISOString() };
    const manualOutfit = await preview(wOn);
    assert.equal(manualOutfit.ok, true);
    assert.equal(manualOutfit.preview.prompt.includes('风格软参考'), false, '手动当前穿搭覆盖 styleTags');
    assert.match(manualOutfit.preview.prompt, /白衬衫配百褶裙/);
    wOn.state.currentOutfit = undefined;

    // 赠礼照 excludeShoes:true + styleTags moto_sleek：严格零鞋履词（软参考亦被净化）
    assert.deepEqual(deriveStyleTags(wOn.state.dlcCompanion.styleProfile).includes('moto_sleek'), true);
    const giftPreview = await preview(wOn, {
      excludeShoes: true,
      subject: 'home',
      place: '兰州的家',
      activity: '赠礼合照',
      props: '桂花糕礼盒',
    });
    assert.equal(giftPreview.ok, true);
    assert.match(giftPreview.preview.prompt, /风格软参考/);
    assert.equal(/鞋|靴|shoe|boots?|sneakers?|loafers?|slippers?/i.test(giftPreview.preview.prompt), false, `赠礼照提示词零鞋履：${giftPreview.preview.prompt}`);
    // 显式含鞋履穿搭 + excludeShoes 同样零鞋履词（旧行为不回退）
    const giftExplicit = await preview(wOn, { excludeShoes: true, outfit: '运动速干装与跑鞋', props: '桂花糕礼盒' });
    assert.equal(giftExplicit.ok, true);
    assert.equal(/鞋|靴|shoe|boots?|sneakers?|loafers?|slippers?/i.test(giftExplicit.preview.prompt), false);

    // 清空两维种子后提示词回到空画像基线逐字一致
    await tool.handler({ action: 'set_note', axis: 'outfit', seed: '' });
    await tool.handler({ action: 'set_note', axis: 'living', seed: '' });
    assert.deepEqual(readPublic(dirOn).styleTags, []);
    const afterClear = await preview(wOn);
    assert.equal(afterClear.preview.prompt, onClassicEmpty.preview.prompt, '清除种子后提示词回到旧版逐字一致');
    await wOn.stop();
    await wOff.stop();
  } finally {
    cleanupDir(dirOff);
    cleanupDir(dirOn);
  }
});

test('判据1：broadcastLife 单写合并 37 字段、关闭显式清零并保留内档、工具预算与 harness-sync 1:1', async () => {
  const now = new Date('2026-12-20T10:00:00+08:00');
  const dir = mkdtempSync(join(tmpdir(), 'life-style-broadcast-'));
  try {
    const { world } = await startWorld(dir, now, { dlcCompanionEnabled: true });
    // 写入 outfit 行为 + 37 字段
    recordStyleBehavior(world.state, { eventId: styleEventIdOfOutfit('2026-12-20', '机车皮夹克'), axis: 'outfit', tag: 'moto_sleek' });
    world.state.dlcCompanion.ackedReturnTripIds = ['trip-ack-1'];
    world.state.dlcCompanion.ackedReturnItemIds = ['item-ack-1'];
    world.state.asleepFrom = new Date(now.getTime() - 3_600_000).toISOString();
    world.state.asleepUntil = new Date(now.getTime() + 3_600_000).toISOString();
    world.state.sleepSessionId = 'sleep-style-1';
    world.state.updatedAt = now.toISOString();
    world.broadcastLife(now);
    const pub = readPublic(dir);
    assert.deepEqual(pub.styleTags, ['moto_sleek'], 'styleTags 与 37 字段同份快照写出');
    assert.equal(typeof pub.sleepSlice, 'object');
    assert.ok(pub.sleepSlice && pub.sleepSlice.level, '37 sleepSlice 不得被覆盖丢失');
    assert.deepEqual(pub.ackedReturnTripIds, ['trip-ack-1']);
    assert.deepEqual(pub.ackedReturnItemIds, ['item-ack-1']);
    assert.equal(existsSync(join(dir, `life-public.json.tmp-${process.pid}`)), false, '原子写后不得遗留 tmp');
    assert.equal(existsSync(join(dir, 'life-style.json')), false, '不得另写第二份 style 快照');

    // 关闭二期：公开快照显式 []，工具隐藏且调用诚实拒绝，内档保留；重开恢复
    const styleToolBeforeOff = world.tools().find((t) => t.name === 'life_style_note');
    assert.ok(styleToolBeforeOff);
    const off = await world.panelInvoke('extensions', 'toggleDlcCompanion', [{ enabled: false }]);
    assert.equal(off.ok, true);
    assert.deepEqual(readPublic(dir).styleTags, [], '关闭二期时 life-public.json 的 styleTags 必须显式写空数组');
    assert.equal(world.state.dlcCompanion.styleProfile.sampleCount, 1, '关闭时内部画像存档保留');
    assert.deepEqual(deriveStyleTags(world.state.dlcCompanion.styleProfile), ['moto_sleek']);
    // 关闭后工具隐藏、原 15/18/21 门限零退让
    const offTools = world.tools();
    assert.equal(offTools.length, 15);
    assert.equal(offTools.some((t) => t.name === 'life_style_note'), false);
    assert.equal(offTools.some((t) => t.optionalDlc === 'companion_phase2'), false);
    const disabledCall = await styleToolBeforeOff.handler({ action: 'inspect' });
    assert.equal(disabledCall.ok, false);
    assert.equal(disabledCall.errorCode, 'DLC_DISABLED');
    const closedAll = new LifeWorld({ cfg: { ...LIFE_DEFAULTS(), enabled: true, dlcCompanionEnabled: false, hubUrl: 'https://hub.example.test', allowModelManageMedia: true }, dataDir: dir, botName: '大肥鱼' });
    assert.equal(closedAll.tools().length, 21);
    assert.equal(closedAll.tools().some((t) => t.name === 'life_style_note'), false);
    const on = await world.panelInvoke('extensions', 'toggleDlcCompanion', [{ enabled: true }]);
    assert.equal(on.ok, true);
    assert.deepEqual(readPublic(dir).styleTags, ['moto_sleek'], '重开恢复内部画像标签');
    assert.ok(world.tools().some((t) => t.name === 'life_style_note'));

    // 开启态 1:1 对齐 describe.json 与二期预算
    const phase2Tools = DESCRIBE_TOOLS_DLC3_OFF.filter((t) => t.optionalDlc === 'companion_phase2');
    assert.equal(phase2Tools.length, 5);
    assert.deepEqual(phase2Tools.map((t) => t.name), ['life_pet_manage', 'life_artifact_read', 'life_journey_unpack', 'life_style_note', 'life_hobby_act']);
    const wDir = new LifeWorld({
      cfg: { ...LIFE_DEFAULTS(), enabled: true, dlcCompanionEnabled: true, hubUrl: 'https://hub.example.test', allowModelManageMedia: true },
      dataDir: dir,
      botName: '大肥鱼',
    });
    const onDirTools = wDir.tools();
    assert.equal(onDirTools.length, 26);
    assert.equal(DESCRIBE_TOOLS_DLC3_OFF.length, onDirTools.length);
    for (let i = 0; i < onDirTools.length; i += 1) {
      const a = onDirTools[i];
      const b = DESCRIBE_TOOLS_DLC3_OFF[i];
      assert.equal(b.name, a.name);
      assert.equal(b.description, a.description, `${a.name} description 不同步`);
      assert.deepEqual(b.parameters, a.parameters, `${a.name} parameters 不同步`);
      assert.deepEqual(b.tags, [...a.tags], `${a.name} tags 不同步`);
      assert.equal(b.optionalDlc, a.optionalDlc, `${a.name} optionalDlc 不同步`);
    }
    const phase2Payload = JSON.stringify(phase2Tools.map((t) => ({ name: t.name, description: t.description, parameters: t.parameters })));
    assert.ok(phase2Payload.length <= 4_600, `二期累计净荷 chars 超标：${phase2Payload.length}`);
    assert.ok(estTokens(phase2Payload) <= 1_550, `二期累计净荷 token 超标：${estTokens(phase2Payload)}`);
    assert.ok(world.tools().some((t) => t.name === 'life_status'));
    await world.stop();
  } finally {
    cleanupDir(dir);
  }
});

test('判据1：单 39 稳定钩子 recordStyleBehavior 与全源标准 eventId / 各行为源真实接入', async () => {
  // 标准 eventId 契约
  assert.match(styleEventIdOfOutfit('2026-12-20', '机车皮夹克'), /^outfit:2026-12-20:[0-9a-f]{12}$/);
  assert.equal(styleEventIdOfOutfit('2026-12-20', '机车皮夹克'), styleEventIdOfOutfit('2026-12-20', '机车皮夹克'));
  assert.notEqual(styleEventIdOfOutfit('2026-12-20', '机车皮夹克'), styleEventIdOfOutfit('2026-12-20', '白衬衫配百褶裙'));
  assert.equal(styleEventIdOfDecor('bedroom.furniture', 'bd_bed_whale', 1730000000000), 'decor:bedroom.furniture:bd_bed_whale:1730000000000');
  assert.equal(styleEventIdOfMeal('meal-9'), 'meal:meal-9');
  assert.equal(styleEventIdOfJourneySpot('trip-9', '西湖'), 'journey-spot:trip-9:西湖');
  assert.equal(styleEventIdOfHobby('hobby-9'), 'hobby:hobby-9');

  // 单 39 预留入参口：直接调用生效、重复不叠加、非法拒绝
  const st = freshState(new Date('2026-12-20T10:00:00+08:00'));
  const h1 = recordStyleBehavior(st, { eventId: styleEventIdOfHobby('hobby-h1'), axis: 'living', tag: 'warm_wood', strength: 1 });
  assert.equal(h1.ok, true);
  assert.equal(h1.applied, true);
  assert.equal(h1.weight, 1.08);
  assert.equal(h1.leading, 'warm_wood');
  assert.equal(h1.leadingChanged, true);
  assert.deepEqual(deriveStyleTags(st.dlcCompanion.styleProfile), ['warm_wood']);
  const h1Dup = recordStyleBehavior(st, { eventId: styleEventIdOfHobby('hobby-h1'), axis: 'living', tag: 'warm_wood', strength: 1 });
  assert.equal(h1Dup.applied, false);
  assert.equal(h1Dup.duplicate, true);
  assert.equal(st.dlcCompanion.styleProfile.sampleCount, 1);
  assert.equal(st.dlcCompanion.styleProfile.processedEventIds.length, 1);
  const hBad = recordStyleBehavior(st, { eventId: styleEventIdOfHobby('hobby-h2'), axis: 'living', tag: 'moto_sleek' });
  assert.equal(hBad.ok, false);
  assert.equal(hBad.reason, 'INVALID_TAG');

  // 纯文本软推断辅助稳定
  assert.equal(inferOutfitStyleTag('机车皮夹克'), 'moto_sleek');
  assert.equal(inferOutfitStyleTag('白衬衫配百褶裙'), 'campus_neat');
  assert.equal(inferTasteStyleTag('香辣牛肉干'), 'spicy_savory');
  assert.equal(inferLivingStyleTag('手工芦苇编织地毯'), 'reed_calm');
  assert.equal(inferTravelStyleTag('故宫博物院'), 'heritage');
  assert.equal(inferOutfitStyleTag('普通布料'), null);
  assert.ok(styleSoftOutfitHint(['moto_sleek']).length > 0);
  assert.ok(styleSoftLivingHint(['reed_calm']).length > 0);
  assert.equal(styleSoftOutfitHint([]), '');
  assert.equal(styleSoftLivingHint(['moto_sleek']), '');

  // 真实行为源：家居摆放、点菜与（预览用）穿搭动作都经标准 eventId 幂等落入对应维
  const now = new Date('2026-12-20T10:00:00+08:00');
  const dir = mkdtempSync(join(tmpdir(), 'life-style-hooks-'));
  const origFetch = globalThis.fetch;
  try {
    globalThis.fetch = async () => new Response(JSON.stringify({ data: [{ b64_json: TINY_PNG_B64 }] }), {
      status: 200,
      headers: { 'content-type': 'application/json' },
    });
    const imageCfg = {
      dlcCompanionEnabled: true,
      imageEnabled: true,
      imageProtocol: 'openai',
      imagePreset: 'doubao',
      imageApi: 'https://api.example.test/v1',
      imageKey: 'sk-test',
      imageModel: 'test-model',
      imageUseRefs: false,
    };
    const { world } = await startWorld(dir, now, imageCfg);
    // 家居摆放（真实商品：手工芦苇编织地毯 -> reed_calm）
    world.state.homeDecor.ownedIds.push('lr_rug_woven');
    world.state.homeDecor.placed = world.state.homeDecor.placed || {};
    const placeRes = await world.panelInvoke('home', 'placeHomeItem', [{ itemId: 'lr_rug_woven' }]);
    assert.equal(placeRes.ok, true);
    let prof = world.state.dlcCompanion.styleProfile;
    assert.equal(prof.axisSampleCount.living, 1);
    assert.equal(prof.weights.living.reed_calm, 1.08);
    assert.equal(prof.processedEventIds.some((id) => id.startsWith('decor:living_room.decor:lr_rug_woven:')), true);
    // 点菜吃饭（麻婆豆腐 -> spicy_savory）
    const actRes = await world.tools().find((t) => t.name === 'life_act').handler({ kind: 'eat', dish: '麻婆豆腐' });
    assert.equal(actRes.text.includes('开始') || actRes.text.includes('吃'), true, actRes.text);
    prof = world.state.dlcCompanion.styleProfile;
    assert.equal(prof.axisSampleCount.taste, 1);
    assert.equal(prof.weights.taste.spicy_savory, 1.08);
    assert.equal(prof.processedEventIds.some((id) => id.startsWith('meal:')), true);
    // 真实拍照显式穿搭（机车皮夹克 -> moto_sleek）：同一日期同一穿搭重复拍照不重复计分
    const shot = await world.takeLifePhoto({ title: '穿搭记录', outfit: '机车皮夹克', force: true });
    assert.equal(shot.ok, true, shot.reason);
    prof = world.state.dlcCompanion.styleProfile;
    assert.equal(prof.axisSampleCount.outfit, 1);
    assert.equal(prof.weights.outfit.moto_sleek, 1.08);
    assert.equal(prof.processedEventIds.some((id) => id.startsWith('outfit:')), true);
    assert.ok(prof.processedEventIds.some((id) => id === styleEventIdOfOutfit('2026-12-20', '机车皮夹克')));
    const shot2 = await world.takeLifePhoto({ title: '穿搭记录2', outfit: '机车皮夹克', force: true });
    assert.equal(shot2.ok, true, shot2.reason);
    prof = world.state.dlcCompanion.styleProfile;
    assert.equal(prof.axisSampleCount.outfit, 1, '同日同穿搭 eventId 幂等不重复累加');
    assert.equal(prof.weights.outfit.moto_sleek, 1.08);
    assert.deepEqual(deriveStyleTags(prof).sort(), ['moto_sleek', 'reed_calm', 'spicy_savory'].sort());
    // 重载后幂等集合仍持久
    await world.stop();
    const { world: w2 } = await startWorld(dir, now, imageCfg);
    prof = w2.state.dlcCompanion.styleProfile;
    assert.equal(prof.axisSampleCount.outfit, 1);
    assert.equal(prof.axisSampleCount.living, 1);
    assert.equal(prof.axisSampleCount.taste, 1);
    assert.equal(prof.processedEventIds.includes(styleEventIdOfOutfit('2026-12-20', '机车皮夹克')), true);
    await w2.stop();
  } finally {
    globalThis.fetch = origFetch;
    cleanupDir(dir);
  }
});

test('P1-1 返修：life_style_note/setStyleSeed/setStyleNote 严格入参校验（含 P2 权重钳制与 journey 独立幂等集合）', async () => {
  const now = new Date('2026-12-20T10:00:00+08:00');
  const dir = mkdtempSync(join(tmpdir(), 'life-style-p1-fix-'));
  try {
    const { world } = await startWorld(dir, now, { dlcCompanionEnabled: true });
    const tool = world.tools().find((t) => t.name === 'life_style_note');
    const set = await tool.handler({ action: 'set_note', axis: 'outfit', seed: 'moto_sleek' });
    assert.equal(set.ok, true);
    const profBefore = world.state.dlcCompanion.styleProfile;
    assert.equal(profBefore.seeds.outfit, 'moto_sleek');
    assert.equal(profBefore.seedAppliedVersion, 1);

    // action 类型严格：非字符串一律 UNKNOWN_ACTION，且零改动
    for (const badAction of [['inspect'], { x: 1 }, 123, null, undefined, true]) {
      const r = await tool.handler({ action: badAction });
      assert.equal(r.ok, false, 'action=' + JSON.stringify(badAction) + ' 应被拒绝');
      assert.equal(r.errorCode, 'UNKNOWN_ACTION', 'action=' + JSON.stringify(badAction) + ' 应为 UNKNOWN_ACTION');
      assert.deepEqual(readPublic(dir).styleTags, ['moto_sleek'], '非法 action 不得改动公开快照');
    }

    // seed 非字符串一律 INVALID_SEED_TAG，原种子保留（不清除、不写入）
    for (const badSeed of [[], ['wa_relaxed'], { tag: 'wa_relaxed' }, 123, true]) {
      const r = await tool.handler({ action: 'set_note', axis: 'outfit', seed: badSeed });
      assert.equal(r.ok, false, 'seed=' + JSON.stringify(badSeed) + ' 应被拒绝');
      assert.equal(r.errorCode, 'INVALID_SEED_TAG');
      const p = world.state.dlcCompanion.styleProfile;
      assert.equal(p.seeds.outfit, 'moto_sleek', '非法 seed 不得清除或改写原种子');
      assert.equal(p.seedAppliedVersion, 1, '非法 seed 不得递增种子版本');
      assert.deepEqual(deriveStyleTags(p), ['moto_sleek']);
      assert.deepEqual(readPublic(dir).styleTags, ['moto_sleek']);
    }
    // 直接导出 API 同样严格（防绕过工具层）
    const directSeed = setStyleSeed(world.state, 'outfit', []);
    assert.equal(directSeed.ok, false);
    assert.equal(directSeed.errorCode, 'INVALID_SEED_TAG');
    assert.equal(world.state.dlcCompanion.styleProfile.seeds.outfit, 'moto_sleek');
    const directSeed2 = setStyleSeed(world.state, 'outfit', ['wa_relaxed']);
    assert.equal(directSeed2.ok, false);
    assert.equal(world.state.dlcCompanion.styleProfile.seeds.outfit, 'moto_sleek');

    // note 类型与超长：非字符串 INVALID_NOTE，>200 字 NOTE_TOO_LONG，绝不静默截断/改动手记
    for (const badNote of [123, {}, ['x'], true]) {
      const r = await tool.handler({ action: 'set_note', note: badNote });
      assert.equal(r.ok, false);
      assert.equal(r.errorCode, 'INVALID_NOTE');
      assert.equal(world.state.dlcCompanion.styleProfile.note, '');
    }
    const longNote = '啊'.repeat(500);
    const longRes = await tool.handler({ action: 'set_note', note: longNote });
    assert.equal(longRes.ok, false);
    assert.equal(longRes.errorCode, 'NOTE_TOO_LONG');
    assert.equal(world.state.dlcCompanion.styleProfile.note, '', '超长手记不得静默截断写入');
    assert.deepEqual(readPublic(dir).styleTags, ['moto_sleek']);
    const directNote = setStyleNote(world.state, 'b'.repeat(201));
    assert.equal(directNote.ok, false);
    assert.equal(directNote.errorCode, 'NOTE_TOO_LONG');
    assert.equal(world.state.dlcCompanion.styleProfile.note, '');

    // 混合请求：种子合法 + 手记超长 => 整体拒绝，不得部分应用
    const mix = await tool.handler({ action: 'set_note', axis: 'outfit', seed: 'wa_relaxed', note: longNote });
    assert.equal(mix.ok, false);
    assert.equal(mix.errorCode, 'NOTE_TOO_LONG');
    assert.equal(world.state.dlcCompanion.styleProfile.seeds.outfit, 'moto_sleek', '校验失败不得部分改写种子');

    // 边界 200 字允许；仅 normalize 读盘保留兼容截断
    const exact200 = '好'.repeat(200);
    const okNote = await tool.handler({ action: 'set_note', note: exact200 });
    assert.equal(okNote.ok, true);
    assert.equal(world.state.dlcCompanion.styleProfile.note, exact200);
    const normalized = normalizeStyleProfile({ ...world.state.dlcCompanion.styleProfile, note: '读盘'.repeat(150) });
    assert.equal(normalized.note.length, 200, '仅 normalize 读盘保留兼容截断');

    // 合法清种子仍工作
    const clear = await tool.handler({ action: 'set_note', axis: 'outfit', seed: '' });
    assert.equal(clear.ok, true);
    assert.deepEqual(readPublic(dir).styleTags, []);
    await world.stop();
  } finally {
    cleanupDir(dir);
  }

  // P2：specialtyStyleWeight 对齐钳制 <= 1.35
  const spicyItem = { id: 'x', name: '香辣麻辣烧烤牛肉干火锅底料', city: '成都', category: 'souvenir' };
  assert.ok(specialtyStyleWeight(spicyItem, ['spicy_savory']) <= 1.35);
  assert.equal(specialtyStyleWeight(spicyItem, ['spicy_savory']), 1.35, '多命中也不得超过 1.35');
  assert.equal(specialtyStyleWeight({ id: 'y', name: '桂花糕' }, ['spicy_savory']), 1);

  // P2：journey-spot 独立有界集合，不被 500 条跨轴事件挤出
  const st = freshState(new Date('2026-12-20T11:00:00+08:00'));
  const tripEvents = [
    styleEventIdOfJourneySpot('trip-p2', '故宫博物院'),
    styleEventIdOfJourneySpot('trip-p2', '西湖'),
    styleEventIdOfJourneySpot('trip-p2', '小吃街'),
    styleEventIdOfJourneySpot('trip-p2', '温泉度假村'),
  ];
  const tripTags = ['heritage', 'nature', 'street_food', 'slow_chill'];
  for (let i = 0; i < tripEvents.length; i += 1) {
    const r = recordStyleBehavior(st, { eventId: tripEvents[i], axis: 'travel', tag: tripTags[i] });
    assert.equal(r.applied, true);
  }
  const travelBeforeFlood = JSON.stringify({
    weights: st.dlcCompanion.styleProfile.weights.travel,
    axisSamples: st.dlcCompanion.styleProfile.axisSampleCount.travel,
    journeyIds: st.dlcCompanion.styleProfile.journeySpotEventIds,
  });
  for (let i = 0; i < STYLE_PROCESSED_LIMIT + 10; i += 1) {
    recordStyleBehavior(st, { eventId: styleEventIdOfHobby('h-p2-' + i), axis: 'taste', tag: 'light_sweet' });
  }
  const prof = st.dlcCompanion.styleProfile;
  assert.equal(prof.processedEventIds.length, STYLE_PROCESSED_LIMIT, '全局幂等集合仍有界 500');
  assert.ok(Array.isArray(prof.journeySpotEventIds), '独立 journey 幂等集合应持久化');
  assert.equal(prof.journeySpotEventIds.length, 4);
  for (const id of tripEvents) assert.equal(prof.journeySpotEventIds.includes(id), true);
  assert.equal(JSON.stringify(prof.weights.travel), JSON.stringify(JSON.parse(travelBeforeFlood).weights), '跨轴事件不扰动 travel 权重');
  const sampleBeforeReplay = prof.sampleCount;
  const travelBeforeReplay = JSON.stringify({
    weights: prof.weights.travel,
    axisSamples: prof.axisSampleCount.travel,
    journeyIds: prof.journeySpotEventIds,
  });
  for (const id of tripEvents) {
    const replay = recordStyleBehavior(st, { eventId: id, axis: 'travel', tag: 'heritage' });
    assert.equal(replay.applied, false);
    assert.equal(replay.duplicate, true, '被全局裁掉的 journey-spot 事件仍不得重放');
  }
  assert.equal(st.dlcCompanion.styleProfile.sampleCount, sampleBeforeReplay);
  assert.equal(JSON.stringify({
    weights: st.dlcCompanion.styleProfile.weights.travel,
    axisSamples: st.dlcCompanion.styleProfile.axisSampleCount.travel,
    journeyIds: st.dlcCompanion.styleProfile.journeySpotEventIds,
  }), travelBeforeReplay, 'journey-spot 被全局裁切后重放仍零累加');

  // 持久化重载保留独立集合；老档仅 processedEventIds 含 journey-spot 可迁移
  const dir2 = mkdtempSync(join(tmpdir(), 'life-style-p2-'));
  try {
    new StateStore(dir2).save(st);
    const loaded = new StateStore(dir2).load(new Date('2026-12-20T11:00:00+08:00')).state;
    assert.equal(loaded.dlcCompanion.styleProfile.journeySpotEventIds.length, 4);
    assert.equal(recordStyleBehavior(loaded, { eventId: tripEvents[0], axis: 'travel', tag: 'heritage' }).duplicate, true);
    const oldRaw = { ...loaded.dlcCompanion.styleProfile, journeySpotEventIds: undefined, processedEventIds: [tripEvents[0], tripEvents[1]] };
    const migrated = normalizeStyleProfile(oldRaw);
    assert.ok(migrated.journeySpotEventIds.includes(tripEvents[0]));
    assert.ok(migrated.journeySpotEventIds.includes(tripEvents[1]));
    assert.equal(recordStyleBehavior(loaded, { eventId: tripEvents[1], axis: 'travel', tag: 'nature' }).duplicate, true);
  } finally {
    cleanupDir(dir2);
  }
});

test('P2 复核：stripShoeWords 只剥鞋词短语、保留同分句非鞋履描述', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'life-style-shoes-'));
  try {
    const { world } = await startWorld(dir, new Date('2026-12-20T10:00:00+08:00'), { dlcCompanionEnabled: true });
    const strip = (s) => world.library.stripShoeWords(s);
    assert.equal(strip('白衬衫配跑鞋'), '白衬衫', '只删「配跑鞋」，不得吞掉前面的「白衬衫」');
    assert.equal(strip('白衬衫配黑色皮鞋，米色长裤'), '白衬衫，米色长裤', '保留同分句非鞋履与另一分句');
    assert.equal(strip('跑鞋，米色长裤'), '米色长裤', '既有场景：独立鞋词整段剥离并清理分隔符');
    assert.equal(strip('跑鞋'), '', '既有场景：纯鞋词返回空串');
    await world.stop();
  } finally {
    cleanupDir(dir);
  }
});

test('P2 复核：餐食事件 ID 由活动稳定标识派生，同一餐重放不重复累加、另一餐正常累加', async () => {
  const now = new Date('2026-12-20T10:00:00+08:00');
  const dir = mkdtempSync(join(tmpdir(), 'life-style-meal-id-'));
  try {
    const { world } = await startWorld(dir, now, { dlcCompanionEnabled: true });
    world.state.dlcCompanion.styleProfile = freshStyleProfile();
    const prof = () => world.state.dlcCompanion.styleProfile;
    const sample0 = prof().sampleCount;

    world.state.activity = { id: 'eat', from: '2026-12-20T10:00:00+08:00', until: '2026-12-20T10:30:00+08:00', kind: 'act', minutes: 30 };
    world.recordMealStyle(now, '香辣牛肉面', 'act-eat');
    const after1 = prof().sampleCount;
    assert.equal(after1, sample0 + 1, '首次餐食正常累加一次');
    assert.ok(prof().processedEventIds.includes(styleEventIdOfMeal('act-eat:eat:2026-12-20T10:00:00+08:00')));

    world.recordMealStyle(now, '香辣牛肉面', 'act-eat');
    assert.equal(prof().sampleCount, after1, '同一活动状态重放：eventId 相同，不得重复累加');

    world.state.activity = { id: 'eat', from: '2026-12-20T12:00:00+08:00', until: '2026-12-20T12:30:00+08:00', kind: 'act', minutes: 30 };
    world.recordMealStyle(now, '香辣牛肉面', 'act-eat');
    assert.equal(prof().sampleCount, after1 + 1, '另一餐次活动标识不同，应正常累加');
    assert.ok(prof().processedEventIds.includes(styleEventIdOfMeal('act-eat:eat:2026-12-20T12:00:00+08:00')));
    await world.stop();
  } finally {
    cleanupDir(dir);
  }
});

test('P2 复核：面板 setStyleSeed 严格校验，setStyleNote 先校验入参再初始化状态', async () => {
  const now = new Date('2026-12-20T10:00:00+08:00');
  const dir = mkdtempSync(join(tmpdir(), 'life-style-p2-fix-'));
  try {
    const { world } = await startWorld(dir, now, { dlcCompanionEnabled: true });
    const bad0 = await world.panelInvoke('extensions', 'setStyleSeed', [{ axis: 'taste', seed: [] }]);
    assert.equal(bad0.ok, false);
    assert.equal(bad0.errorCode, 'INVALID_SEED_TAG', '数组 seed 不得被 String() 强转为空串清种子');

    const good = await world.panelInvoke('extensions', 'setStyleSeed', [{ axis: 'taste', seed: 'spicy_savory' }]);
    assert.equal(good.ok, true);
    assert.match(good.message, /spicy_savory/, '成功提示使用校验后的种子名');
    const bad1 = await world.panelInvoke('extensions', 'setStyleSeed', [{ axis: 'taste', seed: [] }]);
    assert.equal(bad1.errorCode, 'INVALID_SEED_TAG');
    assert.equal(world.state.dlcCompanion.styleProfile.seeds.taste, 'spicy_savory', '非法 seed 必须保持原种子不变');

    assert.equal(setStyleNote(null, 123).errorCode, 'INVALID_NOTE', '类型校验先于状态初始化');
    assert.equal(setStyleNote(null, '啊'.repeat(500)).errorCode, 'NOTE_TOO_LONG', '长度校验先于状态初始化');
    assert.equal(setStyleNote(null, '合法手记').errorCode, 'INVALID_STATE', '合法入参才初始化状态');
    await world.stop();
  } finally {
    cleanupDir(dir);
  }
});
