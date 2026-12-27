import test from 'node:test';
import assert from 'node:assert/strict';
import { openKitchen } from './life-233-kitchen-fixture.mjs';

test('日程与图鉴并用时，被动轮询不制造互动或唤醒，闲暇与正式提醒按投递时的待办重验', async (t) => {
  const { world, now, snapshot, deferred, close } = await openKitchen('2027-01-31', {
    cfg: { curiosityHeartbeatMode: 'active' },
  });
  t.after(close);
  const intent = world.tools().find(tool => tool.name === 'life_intent');
  const call = args => intent.handler({ topic: 'schedule', ...args });
  const panel = (method, args) => world.webUi().invoke('now', method, [args]);
  const title = '午后合成散步';
  await call({ action: 'add_event', what: title, when: '2027-01-31 12:15' });
  await call({ action: 'add_routine', what: '周日合成读书', when: '0 17:00' });
  const initial = await panel('scheduleSnapshot', {});
  const event = initial.calendar.find(item => item.title === title);
  assert.ok(event);
  assert.ok(initial.routines.some(item => item.title === '周日合成读书'));
  world.state.vitals = { food: 82, energy: 85, clean: 80, fun: 52, social: 55 };
  world.state.wants = [{ id: 'idle', what: '去河边拍照', scale: 'small', kind: 'thing', since: new Date(now - 36e6).toISOString(), note: '' }];
  const first = now.getTime();
  const poll = async () => {
    const opt = { passive: true };
    const [kitchen, today, overview] = await Promise.all([
      snapshot('career', [opt]), panel('scheduleSnapshot', opt), snapshot('now', [opt]),
    ]);
    assert.equal(kitchen.career.festivalAtlas.groups.length, 23);
    assert.equal(today.scheduleEpoch, initial.scheduleEpoch);
    assert.equal(overview.uiV2.scheduleToday.epoch, initial.scheduleEpoch);
    assert.equal(world.lastToolInteractionMs, first);
  };
  const active = () => deferred.filter(item => ['life.curiosity', 'life.schedule'].includes(item.type));
  for (let i = 0; i < 22; i++) {
    now.setTime(now.getTime() + 30_000);
    await poll();
  }
  assert.deepEqual(active(), []);
  await world.tick();
  const idle = active().filter(item => item.type === 'life.curiosity');
  assert.equal(idle.length, 1, world.state.curiosityHeartbeat?.lastEval?.reason);
  await poll();
  assert.match(idle[0].render().text, /午后合成散步/);
  assert.equal(active().length, 1);
  now.setTime(first + 15 * 60_000);
  world.tickSchedule(now, false, world.journey);
  world.tickSchedule(now, false, world.journey);
  const queued = active().filter(item => item.type === 'life.schedule');
  assert.equal(queued.length, 1);
  const removed = await panel('deleteEvent', {
    id: event.id, expectedEpoch: initial.scheduleEpoch, expectedVersion: event.version,
  });
  assert.equal(removed.ok, true);
  assert.equal(queued[0].render(), null);
  assert.equal(idle[0].render(), null, '人工删除触发互动冷却');
  assert.doesNotMatch((await call({ action: 'list', when: '2027-01-31' })).text, /午后合成散步/);
  world.tickSchedule(now, false, world.journey);
  assert.equal(active().length, 2);
  assert.equal(world.state.activity, null);
});

test('厨房被动读取只查已有库存，不触发小店联机或重置闲暇冷却', async (t) => {
  const { world, now, snapshot, close } = await openKitchen('2027-01-02', { stocked: true });
  t.after(close);
  const before = world.lastToolInteractionMs;
  const attempted = [];
  world.hasRemoteServer = () => true;
  world.refreshTownMarket = async () => { attempted.push('refreshTownMarket'); };
  world.syncShopStatusToHub = async () => { attempted.push('syncShopStatusToHub'); };
  now.setTime(now.getTime() + 20_000);
  const data = await snapshot('career', [{ passive: true }]);
  assert.equal(data.career.festivalAtlas.totalUniqueDishes, 149);
  assert.deepEqual(attempted, []);
  assert.equal(world.lastToolInteractionMs, before);
});
