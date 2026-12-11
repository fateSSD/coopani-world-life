/**
 * 2026-12-11 两条回归：
 *
 * 1. **睡着也能上架。** Mr.Q：「这个『帮她上架』和鱼的状态绑定了，鱼自己有进程就不让上架」。
 *    `life_stall` 的 post 原来先过 `isBusy()`，而 `isBusy()` 第一行就把睡觉算作忙 ——
 *    于是她睡着时点面板的「帮她摆上摊」直接被挡回去，可挂摊本来就是远程动作、不需要人守着。
 *
 * 2. **Hub 不可达时主城身份不许被换掉。** 「主城显示回兰州，街道仍是望京」——
 *    因为 refreshTownInfo 失败时把 town 换成内置兰州，street 却留在原城。
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const { LifeWorld } = await import('../src/world.ts');
const { LIFE_DEFAULTS } = await import('../src/config.ts');
const { BUILTIN_TOWN } = await import('../src/bridge.ts');

const NOW = new Date('2026-12-12T02:00:00+08:00');

function makeHost() {
  return {
    log: { trace() {}, debug() {}, info() {}, warn() {}, error() {} },
    pushEvent: async (e) => e,
    store: {},
    drainPendingEvents: async () => [],
  };
}

async function boot(dir, cfgPatch = {}) {
  const world = new LifeWorld({
    cfg: { ...LIFE_DEFAULTS(), enabled: true, weatherMode: 'builtin', ...cfgPatch },
    dataDir: dir,
    botName: '大肥鱼',
    now: () => NOW,
  });
  await world.start(makeHost());
  return world;
}

test('睡着也能把货挂上摊：上架是远程挂单，不是站桩', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'life-sleep-stall-'));
  try {
    const world = await boot(dir, { townUrl: '' });
    world.state.pantry = [{
      id: 'pan-sleep', itemId: 'scallion', name: '香葱', qty: 5, freshVeg: true,
      origin: 'home-grown', unitCost: 2, acquiredAt: NOW.toISOString(),
    }];
    world.state.money.ownCash = 500;
    world.state.money.cash = 500;
    /* 睡到早上六点半，还剩七个多小时 —— 就是截图里那个状态。 */
    world.state.asleepFrom = new Date(NOW.getTime() - 3_600_000).toISOString();
    world.state.asleepUntil = new Date(NOW.getTime() + 7 * 3_600_000 + 40 * 60_000).toISOString();
    world.state.updatedAt = NOW.toISOString();

    const tool = world.tools().find((t) => t.name === 'life_stall');
    const r = await tool.handler({ action: 'post', item: '香葱', price: 8, stock: 3 });

    assert.equal(r.isError, undefined, `睡着挂摊不该被拦：${r.text}`);
    assert.doesNotMatch(String(r.text), /你在睡|起来才能|睡梦中/, `回执不该拿睡觉当拒绝理由：${r.text}`);
    await world.stop?.();
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('Hub 不可达时保留真实主城，不换成内置兰州（否则就是「兰州 + 望京」）', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'life-town-keep-'));
  const realFetch = globalThis.fetch;
  try {
    const world = await boot(dir, { townUrl: '', hubUrl: 'https://hub.invalid' });
    /* 手里已经有一份真实城（服务端拿到的北京 / 望京）。 */
    world.town = {
      ...BUILTIN_TOWN,
      id: 'beijing',
      name: '北京',
      streets: ['望京', '三里屯'],
      streetProfiles: [],
      source: 'server',
    };
    world.state.hubTownId = 'beijing';
    world.state.hubTownName = '北京';
    world.state.street = '望京';

    globalThis.fetch = async () => ({
      ok: true,
      status: 503,
      json: async () => ({ ok: false, reason: 'Hub 超时' }),
    });

    await world.refreshTownInfo(world.stateGeneration, { force: true });

    assert.equal(world.town.id, 'beijing', `主城被换掉了：${JSON.stringify({ id: world.town.id, source: world.town.source })}`);
    assert.equal(world.town.name, '北京');
    assert.equal(world.state.street, '望京', '街道不该被半途改掉');
    await world.stop?.();
  } finally {
    globalThis.fetch = realFetch;
    rmSync(dir, { recursive: true, force: true });
  }
});

test('冷启动就没有真实城时，用 state 记下的城名撑住，而不是假装兰州', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'life-town-placeholder-'));
  const realFetch = globalThis.fetch;
  try {
    const world = await boot(dir, { townUrl: '', hubUrl: 'https://hub.invalid' });
    /* 模拟「上次住北京，这次开机 Hub 就不通」：town 还是内置兰州。 */
    world.town = { ...BUILTIN_TOWN, source: 'failed' };
    world.state.hubTownId = 'beijing';
    world.state.hubTownName = '北京';
    world.state.street = '望京';

    globalThis.fetch = async () => ({
      ok: true,
      status: 503,
      json: async () => ({ ok: false, reason: 'Hub 超时' }),
    });

    await world.refreshTownInfo(world.stateGeneration, { force: true });

    assert.equal(world.town.id, 'beijing', '占位城该用 state 记住的那座');
    assert.equal(world.town.name, '北京');
    assert.equal(world.state.street, '望京', '占位城没有街道表，街道应保持原值');
    await world.stop?.();
  } finally {
    globalThis.fetch = realFetch;
    rmSync(dir, { recursive: true, force: true });
  }
});
