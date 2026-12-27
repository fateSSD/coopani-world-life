import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { LifeWorld } from '../src/world.ts';
import { LIFE_DEFAULTS } from '../src/config.ts';
import { freshState } from '../src/state.ts';
import {
  FESTIVAL_RECIPES,
  buildFestivalAtlasGroups,
  buildFestivalBrowseText,
  resolveFestivalFilter,
  parseFestivalBrowseQuery,
} from '../src/festival-recipes.ts';
import { FESTIVALS, FESTIVAL_DATES } from '../src/festivals.ts';

const OLD_29_IDS = [
  'fest_laba_porridge', 'fest_spring_pancake', 'fest_fortune_dumplings', 'fest_whole_fish_surplus',
  'fest_golden_niangao', 'fest_eight_treasure_rice', 'fest_braised_pork_hocks', 'fest_seven_veg_soup',
  'fest_osmanthus_tangyuan', 'fest_lz_zaorou_platter', 'fest_bj_mustard_cabbage_pot', 'fest_hz_winter_bamboo_duck',
  'fest_cd_cured_pork_pot', 'fest_gz_poon_choi', 'fest_epiphany_king_cake', 'fest_valentine_berry_mousse',
  'fest_qingming_qingtuan', 'fest_easter_hot_cross_bun', 'fest_dragon_boat_zongzi', 'fest_gz_dragon_boat_rice',
  'fest_qixi_qiaoguo', 'fest_mid_autumn_mooncake', 'fest_chongyang_cake', 'fest_halloween_barmbrack',
  'fest_thanksgiving_roast_poultry', 'fest_winter_solstice_mutton_soup', 'fest_christmas_mulled_wine_cake',
  'fest_nye_toshikoshi_soba', 'fest_nye_twelve_grapes',
];

async function bootToolWorld(nowIso = '2027-01-02T12:00:00+08:00') {
  const dir = mkdtempSync(join(tmpdir(), 'life-fest-browse-'));
  const world = new LifeWorld({
    cfg: { ...LIFE_DEFAULTS(), enabled: true, townUrl: '', weatherMode: 'builtin' },
    dataDir: dir,
    botName: '测试鱼',
    now: () => new Date(nowIso),
  });
  const host = {
    log: { trace() {}, debug() {}, info() {}, warn() {}, error() {} },
    pushEvent: async (e) => e,
    pushDeferred() {},
    store: {},
    drainPendingEvents: async () => [],
  };
  await world.start(host);
  const call = (name, args = {}) => world.tools().find((t) => t.name === name).handler(args);
  return {
    world,
    call,
    cleanup: async () => {
      await world.stop().catch(() => {});
      rmSync(dir, { recursive: true, force: true });
    },
  };
}

test('防爆窗：无过滤总览 <=3000 字符、23 节逐节展开 <=2500 字符、分列节庆组窗口与跨节共享菜窗口', () => {
  const s = freshState(new Date('2027-01-02T12:00:00+08:00'));
  for (const dateKey of ['2026-12-27', '2027-01-02', '2027-02-06', '2027-12-22', '2029-12-27']) {
    const overview = buildFestivalBrowseText(s, dateKey);
    assert.ok(overview.length <= 3000, `${dateKey} 总览超窗：${overview.length}`);
    assert.match(overview, /独立共 149 道/);
    assert.equal((overview.match(/◆ /g) || []).length, 23, '总览应列全 23 节庆分组');
    assert.match(overview, /节窗/);
    assert.match(overview, /跨节菜窗|节庆组窗口/);
    assert.equal(overview.split('\n').filter((l) => l.startsWith('  - ')).length <= 5, true, '14 天预告条数应封顶 <=5');
  }
  for (const f of FESTIVALS) {
    const dateKey = FESTIVAL_DATES[f.id]?.[2027] ?? '2027-06-01';
    for (const q of [f.id, f.name, `festivals:${f.id}`, `festivals:${f.name}`]) {
      const detail = buildFestivalBrowseText(s, dateKey, q);
      assert.ok(detail.length <= 2500, `${f.id} 单节展开超窗：${detail.length}`);
      assert.match(detail, new RegExp(`【节庆菜谱详情 · ${f.name}（${f.id}）· 本节 \\d+ 道 / 全年独立共 149 道】`));
      assert.match(detail, /^节庆组窗口：/m);
      assert.match(detail, /^跨节共享菜窗口：/m);
      const expectedCount = FESTIVAL_RECIPES.filter((r) => r.festivalIds?.includes(f.id)).length;
      assert.match(detail.split('\n')[0], new RegExp(`本节 ${expectedCount} 道`));
    }
  }
  // 解析器拒绝语义
  assert.equal(resolveFestivalFilter('').ok, false);
  assert.equal(resolveFestivalFilter('不存在的节').ok, false);
  assert.equal(resolveFestivalFilter('小年').ok, false);
  assert.match(resolveFestivalFilter('小年').reason ?? '', /命中多个节庆/);
  assert.equal(resolveFestivalFilter('冬至').ok, true);
  assert.equal(resolveFestivalFilter('冬至').festival?.id, 'winter_solstice');
  assert.equal(resolveFestivalFilter('元宵').ok, true);
  assert.equal(resolveFestivalFilter('元宵').festival?.id, 'lantern');
  const parsedEmpty = parseFestivalBrowseQuery('festivals:', '');
  assert.equal(parsedEmpty.isFestivalQuery, true);
  assert.equal(parsedEmpty.filter?.emptyCategoryColon, true);
  assert.equal(parseFestivalBrowseQuery('川菜', '').isFestivalQuery, false);
});

test('双入口（recipe 与 category="festivals:<节名或ID>"）解析、未知与冲突显式拒收', async () => {
  const { call, cleanup } = await bootToolWorld('2027-01-02T12:00:00+08:00');
  try {
    const overview = await call('life_cook', { action: 'browse', category: 'festivals' });
    assert.ok(overview.text.length <= 3000);
    assert.match(overview.text, /独立共 149 道/);

    for (const args of [
      { action: 'browse', category: 'festivals:winter_solstice' },
      { action: 'browse', category: 'festivals:冬至' },
      { action: 'browse', category: 'festivals', recipe: 'winter_solstice' },
      { action: 'browse', category: 'festivals', recipe: '冬至' },
      { action: 'browse', recipe: '冬至' },
    ]) {
      const res = await call('life_cook', args);
      assert.match(res.text, /【节庆菜谱详情 · 冬至（winter_solstice）· 本节 8 道 \/ 全年独立共 149 道】/);
      assert.match(res.text, /冬至白菜豆腐羊肉暖锅/);
      assert.match(res.text, /^节庆组窗口：/m);
      assert.match(res.text, /^跨节共享菜窗口：/m);
      assert.ok(res.text.length <= 2500);
    }

    for (const args of [
      { action: 'browse', category: 'festivals:元宵' },
      { action: 'browse', category: 'festivals', recipe: '元宵' },
      { action: 'browse', recipe: 'lantern' },
    ]) {
      const res = await call('life_cook', args);
      assert.match(res.text, /【节庆菜谱详情 · 元宵节（lantern）· 本节 8 道 \/ 全年独立共 149 道】/);
      assert.match(res.text, /江南鲜肉汤圆/);
      assert.match(res.text, /花灯鸡丝彩蔬什锦羹/);
    }

    // 未知节庆 / 空后缀 / 多义短名 / 双入口冲突：全部显式拒绝
    for (const [args, pattern] of [
      [{ action: 'browse', category: 'festivals:不存在的节' }, /未识别的节庆/],
      [{ action: 'browse', category: 'festivals', recipe: '不存在的节' }, /未识别的节庆/],
      [{ action: 'browse', recipe: '不存在的节' }, /未识别的节庆/],
      [{ action: 'browse', category: 'festivals:' }, /缺少目标节庆/],
      [{ action: 'browse', category: 'festivals:小年' }, /命中多个节庆/],
      [{ action: 'browse', category: 'festivals:冬至', recipe: '元宵' }, /节庆筛选参数冲突/],
      [{ action: 'browse', category: 'festivals:winter_solstice', recipe: 'lantern' }, /节庆筛选参数冲突/],
    ]) {
      const res = await call('life_cook', args);
      assert.match(res.text, pattern);
      assert.doesNotMatch(res.text, /【节庆菜谱详情|【全年 23 节庆/);
    }

    // 直接 API 的 filter 对象双入口同样支持与拒收
    const s = freshState(new Date('2027-01-02T12:00:00+08:00'));
    assert.match(buildFestivalBrowseText(s, '2027-01-02', { recipeFilter: '冬至' }), /本节 8 道/);
    assert.match(buildFestivalBrowseText(s, '2027-01-02', { categoryFilter: '冬至' }), /本节 8 道/);
    assert.match(buildFestivalBrowseText(s, '2027-01-02', { festival: '冬至' }), /本节 8 道/);
    assert.match(buildFestivalBrowseText(s, '2027-01-02', { categoryFilter: '冬至', recipeFilter: '元宵' }), /节庆筛选参数冲突/);
    assert.match(buildFestivalBrowseText(s, '2027-01-02', { emptyCategoryColon: true }), /缺少目标节庆/);
  } finally {
    await cleanup();
  }
});

test('buildFestivalAtlasGroups：23 节全量分组、组内去重、独立总菜数 149、节窗/菜窗与 2027-01-02 / 2027-02-06 / 2029 状态', () => {
  const s = freshState(new Date('2027-01-02T12:00:00+08:00'));
  const oldSet = new Set(OLD_29_IDS);
  for (const dateKey of ['2026-12-27', '2027-01-02', '2027-02-06', '2029-12-27']) {
    const atlas = buildFestivalAtlasGroups(s, dateKey);
    assert.equal(atlas.dateKey, dateKey);
    assert.equal(atlas.totalFestivals, 23);
    assert.equal(atlas.totalUniqueDishes, 149);
    assert.equal(atlas.groups.length, 23);
    assert.deepEqual(new Set(atlas.groups.map((g) => g.festivalId)), new Set(FESTIVALS.map((f) => f.id)));
    const unionIds = new Set();
    for (const g of atlas.groups) {
      const expected = FESTIVAL_RECIPES.filter((r) => r.festivalIds?.includes(g.festivalId));
      assert.equal(g.dishCount, expected.length, `${g.festivalId} dishCount`);
      assert.equal(g.recipes.length, expected.length);
      const ids = g.recipes.map((r) => r.id);
      assert.equal(new Set(ids).size, ids.length, `${g.festivalId} 组内应去重`);
      for (const id of ids) unionIds.add(id);
      assert.ok(typeof g.festivalWindowText === 'string' && g.festivalWindowText.length > 0);
      assert.ok(typeof g.sharedWindowText === 'string');
      assert.equal(g.openForCooking, g.festivalOpen || g.openSharedDishCount > 0 || g.recipes.some((r) => r.openForCooking));
      assert.equal(typeof g.festivalDaysLeft, 'number');
    }
    assert.equal(unionIds.size, 149, '23 组并集应覆盖全部 149 道独立节庆菜');
    for (const oldId of OLD_29_IDS) assert.ok(unionIds.has(oldId), `旧 29 道应仍在图鉴：${oldId}`);
  }

  const a0102 = buildFestivalAtlasGroups(s, '2027-01-02');
  const nyDay = a0102.groups.find((g) => g.festivalId === 'new_year');
  const nye = a0102.groups.find((g) => g.festivalId === 'new_years_eve');
  assert.equal(nyDay.festivalOpen, true);
  assert.equal(nyDay.openForCooking, true);
  assert.equal(nye.festivalOpen, false, '跨年夜节窗 12-30～01-01 在 01-02 已闭');
  assert.equal(nye.festivalWindowText, '12-30～01-01');
  assert.equal(nye.sharedWindowText, '12-30～01-02');
  assert.equal(nye.sharedOpen, true);
  assert.equal(nye.hasCrossFestivalOpenDishes, true);
  assert.ok(nye.openSharedDishCount >= 2);
  assert.equal(nye.openForCooking, true);

  const a0206 = buildFestivalAtlasGroups(s, '2027-02-06');
  const spring = a0206.groups.find((g) => g.festivalId === 'spring_festival');
  const north = a0206.groups.find((g) => g.festivalId === 'xiaonian_north');
  const chuxi = a0206.groups.find((g) => g.festivalId === 'chuxi');
  assert.equal(spring.festivalOpen, true);
  assert.equal(north.festivalOpen, false);
  assert.equal(north.hasCrossFestivalOpenDishes, true);
  assert.ok(north.openSharedDishCount >= 2);
  assert.equal(chuxi.festivalOpen, false);
  assert.equal(chuxi.festivalWindowText, '02-03～02-05');
  assert.equal(chuxi.sharedWindowText, '01-29～02-01 / 02-03～02-14');
  assert.equal(chuxi.hasCrossFestivalOpenDishes, true);
  assert.ok(chuxi.openSharedDishCount >= 2);
  assert.equal(chuxi.sharedOpen, true);

  const a2029 = buildFestivalAtlasGroups(s, '2029-12-27');
  const nye29 = a2029.groups.find((g) => g.festivalId === 'new_years_eve');
  assert.equal(nye29.festivalOpen, false);
  assert.equal(nye29.festivalDaysLeft, 4);
  assert.equal(nye29.festivalWindowText, '12-30～01-01');
  assert.equal(nye29.sharedWindowText, '12-30～01-02');
  assert.equal(nye29.hasCrossFestivalOpenDishes, false);
  assert.equal(nye29.sharedOpen, false);
});
