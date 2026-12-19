/**
 * 单 35 反馈《购买他人「职业产出」后物品消失》回归：
 * 职业产出（JOB_OUTPUT_CATALOG / ARTS_OUTPUT_TYPES）从鱼市街买入后必须进作品仓，
 * 与自产同路（可自用、禁转卖），不得落进「其余」静默丢物分支，也不得当作生鲜进储物篮或当场吃掉。
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const { LifeWorld } = await import('../src/world.ts');
const { LIFE_DEFAULTS } = await import('../src/config.ts');
const { findJobOutputByItemName } = await import('../src/town-life.ts');

const NOW = new Date('2026-12-19T18:21:00.000+08:00');

function stubTown() {
  const real = globalThis.fetch;
  globalThis.fetch = async (input, init) => {
    const url = String(input instanceof URL ? input : input?.url ?? input);
    const json = (o) => new Response(JSON.stringify(o), { status: 200, headers: { 'content-type': 'application/json' } });
    if (url.includes('/town/stalls')) {
      return json({
        stalls: [
          { id: 'st-driver', item: '全天安全接送台账', price: 45, stock: 1, seller: '深深', category: 'craft' },
          { id: 'st-orchard', item: '时令鲜果采摘篮', price: 72, stock: 1, seller: '深深', category: 'produce', freshVeg: true },
        ],
      });
    }
    if (url.includes('/town/buy')) {
      const body = JSON.parse(String(init?.body ?? '{}'));
      if (body.stallId === 'st-driver') {
        return json({ ok: true, item: '全天安全接送台账', price: 45, seller: '深深', category: 'craft', freshVeg: false });
      }
      if (body.stallId === 'st-orchard') {
        return json({ ok: true, item: '时令鲜果采摘篮', price: 72, seller: '深深', category: 'produce', freshVeg: true });
      }
    }
    return json({ ok: true });
  };
  return () => { globalThis.fetch = real; };
}

test('职业产出目录按品名精确反查，覆盖普通工种与文化艺术产出', () => {
  const driver = findJobOutputByItemName('全天安全接送台账');
  assert.ok(driver);
  assert.equal(driver.jobId, 'driver');
  assert.equal(driver.domain, 'driving');
  assert.equal(driver.stallCategory, 'craft');
  const arts = findJobOutputByItemName('原创弹唱小样精选碟');
  assert.ok(arts);
  assert.equal(arts.domain, 'arts');
  assert.equal(arts.stallCategory, 'music_media');
  assert.equal(findJobOutputByItemName('不存在的职业产出'), null);
});

test('买职业产出进作品仓且只留社交 +4，不吞进储物篮/不当场吃掉；生鲜类目职业产出也进作品仓', async () => {
  const restore = stubTown();
  const dir = mkdtempSync(join(tmpdir(), 'life-buy-job-output-'));
  let world;
  try {
    writeFileSync(join(dir, 'meet-uid.txt'), 'uid-test-0000001', 'utf8');
    world = new LifeWorld({
      cfg: { ...LIFE_DEFAULTS(), enabled: true, townUrl: 'https://town.test', weatherMode: 'builtin' },
      dataDir: dir, botName: '大肥鱼', now: () => NOW,
    });
    await world.start({
      log: { trace() {}, debug() {}, info() {}, warn() {}, error() {} },
      pushEvent: async (e) => e, store: {}, drainPendingEvents: async () => [],
    });
    world.state.vitals = { food: 50, fun: 50, energy: 50, social: 50, clean: 50 };
    world.state.money.cash = 500;
    world.state.money.ownCash = 500;
    world.state.updatedAt = NOW.toISOString();

    const buyTool = world.tools().find((t) => t.name === 'life_buy');

    // 1) 手作类职业产出：台账
    const res = await buyTool.handler({ stall_id: 'st-driver' });
    assert.match(res.text, /买了全天安全接送台账，共花了 45 元（深深）/);
    assert.match(res.text, /社交\+4/);
    assert.match(res.text, /已收入作品仓（【良品】/);
    assert.match(res.text, /自用享真实 Buff/);
    const wo = world.state.workOutputs.find((w) => w.name === '全天安全接送台账');
    assert.ok(wo, '职业产出必须落进作品仓 workOutputs');
    assert.equal(wo.jobId, 'driver');
    assert.equal(wo.domain, 'driving');
    assert.equal(wo.qualityLabel, '良品');
    assert.equal(wo.makerName, '深深');
    assert.equal(wo.nonResellable, true);
    assert.equal(wo.count, 1);
    assert.equal(world.state.pantry.some((p) => p.name === '全天安全接送台账'), false);
    assert.equal(world.state.vitals.food, 50, '买职业产出不得按当场进食加饱腹');
    assert.equal(world.state.vitals.fun, 50, '买职业产出不得借摊主效果加娱乐');
    assert.equal(world.state.vitals.social, 54, '只留逛摊社交 +4');
    assert.match(world.state.moodlets.find((m) => m.source === 'town-buy')?.text ?? '', /收进作品仓里/);
    assert.doesNotMatch(world.state.moodlets.find((m) => m.source === 'town-buy')?.text ?? '', /边逛边聊/);
    assert.ok(!world.state.freshVegUntil, '台账不是鲜蔬，不触发鲜蔬标记');

    // 2) produce 类目的职业产出：时令鲜果采摘篮 → 仍进作品仓，不进储物篮
    const res2 = await buyTool.handler({ stall_id: 'st-orchard' });
    assert.match(res2.text, /已收入作品仓/);
    const wo2 = world.state.workOutputs.find((w) => w.name === '时令鲜果采摘篮');
    assert.ok(wo2, 'produce 类目的职业产出仍应进作品仓');
    assert.equal(wo2.jobId, 'orchard_picker');
    assert.equal(world.state.pantry.some((p) => p.name === '时令鲜果采摘篮'), false, '职业产出不得当生鲜原料进储物篮');
  } finally {
    restore();
    if (world) await world.stop();
    rmSync(dir, { recursive: true, force: true });
  }
});
