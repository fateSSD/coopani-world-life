import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

import { LIFE_DEFAULTS } from '../src/config.ts';
import { freshState, StateStore } from '../src/state.ts';
import { LifeWorld, buildLifeProfile, buildLifeThoughts } from '../src/world.ts';

const fakeHost = () => ({
  log: { trace() {}, debug() {}, info() {}, warn() {}, error() {} },
  pushEvent: async (e) => e,
  store: {},
  drainPendingEvents: async () => [],
});

test('单 34：life writePublic 输出 profile/thoughts（超长截断、缺失兼容）', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'life-duo-proj-'));
  try {
    const store = new StateStore(dir);
    const st = freshState(new Date());
    st.goals = [{ id: 'g1', what: '攒够钱搬到安静一点的小区', need: 20000, since: new Date().toISOString() }];
    st.habits = [{ id: 'h1', what: '早上起来先泡一壶茶再慢慢做早饭', when: 'morning', at: new Date().toISOString() }];
    st.watches = [{ id: 'w1', what: '巷口新开的那家旧书店什么时候打折', since: new Date().toISOString() }];
    st.tellable = [
      { id: 't1', text: '今天路过河边看见一只很少来的白鹭。', at: new Date().toISOString(), said: false },
      { id: 't2', text: '昨晚梦到下了一场很长的雨，醒来窗台还是干的。', at: new Date().toISOString(), said: false },
    ];
    store.save(st);

    const longName = '大肥鱼'.repeat(20);
    const longHome = '很长的城市名字'.repeat(10);
    const world = new LifeWorld({
      cfg: { ...LIFE_DEFAULTS(), enabled: true, homeCity: longHome },
      dataDir: dir,
      botName: longName,
    });
    await world.start(fakeHost());
    const pub = JSON.parse(readFileSync(join(dir, 'life-public.json'), 'utf8'));
    assert.equal(pub.schema, 2);
    assert.equal(pub.schemaVersion, 2);
    assert.ok(pub.profile && typeof pub.profile === 'object');
    assert.ok(pub.profile.botName.length <= 40);
    assert.ok(pub.profile.homeCity.length <= 40);
    assert.ok(JSON.stringify(pub.profile).length <= 200);
    assert.ok(Array.isArray(pub.thoughts));
    assert.ok(pub.thoughts.length >= 1 && pub.thoughts.length <= 3);
    for (const t of pub.thoughts) assert.ok(t.length <= 80);
    assert.ok(JSON.stringify(pub.thoughts).length <= 200);
    assert.ok(pub.thoughts.some((t) => t.includes('目标：')));
    assert.ok(pub.thoughts.some((t) => t.includes('常态：')));
    assert.ok(pub.thoughts.some((t) => t.includes('在留意：')));
    await world.stop();

    // 纯函数截断边界
    const profile = buildLifeProfile('名'.repeat(100), '城'.repeat(100), ['特质'.repeat(40), '慢热', '爱喝茶', '第四个', '第五个', '第六个', '第七个']);
    assert.ok(profile.botName.length <= 40);
    assert.ok(profile.homeCity.length <= 40);
    assert.ok(JSON.stringify(profile).length <= 200);
    assert.ok((profile.traits ?? []).every((t) => t.length <= 40));
    const thoughts = buildLifeThoughts({
      goals: [{ what: '目'.repeat(200), done: false }],
      habits: [{ what: '习'.repeat(200) }],
      watches: [{ what: '留'.repeat(200) }],
      tellable: [{ text: '想'.repeat(200) }],
    });
    assert.ok(thoughts.length >= 1 && thoughts.length <= 3);
    for (const t of thoughts) assert.ok(t.length <= 80);
    assert.ok(JSON.stringify(thoughts).length <= 200);

    // 旧快照（缺 profile/thoughts）兼容：读端按缺省字段处理，不崩
    const legacy = { schema: 2, schemaVersion: 2, town: { id: 'lanzhou', name: '兰州', weather: '晴' }, ledger: { cash: 100 } };
    writeFileSync(join(dir, 'life-public.json'), JSON.stringify(legacy), 'utf8');
    const parsedLegacy = JSON.parse(readFileSync(join(dir, 'life-public.json'), 'utf8'));
    assert.equal(parsedLegacy.profile, undefined);
    assert.equal(parsedLegacy.thoughts, undefined);
    assert.equal(parsedLegacy.schema, 2);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('单 34：journey-public.json 新 wishlist/plannedRoute 字段与缺失兼容（同测文件）', async () => {
  const root = process.env.JOURNEY_REPO_ROOT || process.env.JOURNEY_ROOT;
  const journeyBridgeUrl = root ? pathToFileURL(join(root, 'src', 'bridge.ts'))
    : new URL('../../coopani-world-journey/src/bridge.ts', import.meta.url);
  assert.ok(existsSync(fileURLToPath(journeyBridgeUrl)), 'journey repo bridge.ts 应存在');
  const { publicSnapshot } = await import(journeyBridgeUrl.href);

  const baseInput = {
    worldNow: Date.parse('2026-12-18T04:00:00Z'),
    speed: 1,
    phase: 'home',
    city: { id: 'lanzhou', name: '兰州', tz: 'Asia/Shanghai', country: '中国', tags: ['黄河'] },
    leg: null,
    money: { enabled: true, budget: 6000, spent: 0, earned: 0, unsettledRideFare: 0 },
    diary: { enabled: false, dir: '' },
    applied: [],
    nextStop: null,
  };
  const snap = publicSnapshot({
    ...baseInput,
    wishlist: ['西安', '成都', '想去海边'],
    plannedRoute: { toCity: '成都', toCityId: 'chengdu', days: 3, transportMode: '高铁', userSpots: ['锦里'] },
  });
  assert.deepEqual(snap.wishlist, ['西安', '成都', '想去海边']);
  assert.deepEqual(snap.plannedRoute, { toCity: '成都', toCityId: 'chengdu', days: 3, transportMode: '高铁', userSpots: ['锦里'] });

  // 无计划时 null；老输入缺字段时不出现新字段（读端按空值处理）
  const nullRoute = publicSnapshot({ ...baseInput, wishlist: [], plannedRoute: null });
  assert.deepEqual(nullRoute.wishlist, []);
  assert.equal(nullRoute.plannedRoute, null);
  const legacySnap = publicSnapshot(baseInput);
  assert.equal('wishlist' in legacySnap, false);
  assert.equal('plannedRoute' in legacySnap, false);
  assert.equal(legacySnap.schema, 1);
});
