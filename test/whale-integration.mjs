/** 跨仓验收。设置 HUB_ROOT 指向已构建的总服，在 Node 22.18+ 下运行。仅用内存库和独立临时目录。 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { pathToFileURL } from 'node:url';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { mkdtempSync, rmSync } from 'node:fs';
import { LifeWorld } from '../src/world.ts';
import { LIFE_DEFAULTS } from '../src/config.ts';
import { WORKBENCH_RECIPES, addWorkOutputEntry } from '../src/recipes.ts';
import { settleStallAutoBuybacks } from '../src/state.ts';

const load = path => import(pathToFileURL(join(process.env.HUB_ROOT, path)));
const { createApp } = await load('dist/app.js');
const { loadConfig } = await load('dist/config.js');
const { runSeed } = await load('dist/db/seed.js');
const { runMigrations } = await load('dist/db/migrate.js');
const { createPglitePool } = await load('tests/helpers/pglite-pool.ts');
const { workshopGuides } = await load('dist/services/workshop-guides.js');

test('多角色与总服实接，含断线重放、单卡、作品仓、使用回音和只读面板', async t => {
  const pool = createPglitePool();
  const dir = mkdtempSync(join(tmpdir(), 'life-whale-'));
  const originalFetch = globalThis.fetch;
  t.after(async () => {
    globalThis.fetch = originalFetch;
    await pool.close();
    rmSync(dir, { recursive: true, force: true });
  });
  await runMigrations(pool);
  await runSeed(pool);
  const { app } = createApp({ pool, config: loadConfig({ enableRateLimit: false }) });
  const url = 'https://hub.invalid';
  let drop = '';
  let used;
  globalThis.fetch = async (input, init) => {
    assert.ok(input.startsWith(url + '/v1/'));
    const response = app.request(input, init);
    if (input.endsWith('/used')) used = response;
    if (drop && input.endsWith(drop)) {
      drop = '';
      const r = await response;
      assert.equal(r.ok, true);
      throw new Error('模拟已成交但回执中断');
    }
    return response;
  };
  const now = new Date('2026-12-14T03:00:00Z');
  const makeFish = async name => {
    const world = new LifeWorld({ cfg: { ...LIFE_DEFAULTS(), enabled: true, hubUrl: url, hubTownId: 'beijing' },
      botName: name, dataDir: join(dir, name), now: () => new Date(now) });
    const auth = await world.ensureHubReady(world.stateGeneration);
    assert.ok(auth, world.hubAuthError);
    const joinTown = await app.request(url + '/v1/towns/beijing/join', {
      method: 'POST', headers: { Authorization: 'Bearer ' + auth.token, 'Content-Type': 'application/json' },
      body: JSON.stringify({ street: 'qianmen' }),
    });
    assert.ok(joinTown.ok);
    await world.refreshTownInfo(world.stateGeneration, { force: true });
    const pushed = [], deferred = [];
    world.host = {
      pushEvent: async (e, opts) => {
        const item = { ...e, ...opts, cursor: pushed.length + 1 };
        pushed.push(item);
        return item;
      },
      pushDeferred(e, opts) { deferred.push({ ...e, ...opts }); },
    };
    const call = (id, args = {}) => world.tools().find(t => t.name === id).handler(args);
    const sync = () => world.refreshTownMarket(world.stateGeneration);
    return { world, call, sync, pushed, deferred };
  };
  for (const w of WORKBENCH_RECIPES) assert.deepEqual(workshopGuides[w.name],
    { price: w.suggestedPrice, slot: w.effect.buff.slot, portable: w.effect.portable });
  const a = await makeFish('甲鱼');
  const b = await makeFish('乙鱼');
  const { verifiedWageFixture } = await load('tests/helpers/wage.ts');
  await verifiedWageFixture(pool, b.world.hubAuth.petId);
  const money = b.world.state.money;
  Object.assign(money, { ownCash: 5, allowanceCash: 50, cash: 55, walletVersion: 2 });
  const buy = { direction: 'to_whale', amount: 10 };
  const exchange = opts => b.call('life_whale_exchange', opts);
  assert.match((await exchange(buy)).text, /自有资金.*不足/);
  assert.equal(money.allowanceCash, 50);
  Object.assign(money, { ownCash: 25, cash: 75 });
  drop = '/exchange';
  assert.match((await exchange(buy)).text, /重试/);
  assert.equal((await exchange(buy)).balance, 90);
  assert.deepEqual([money.ownCash, money.allowanceCash], [15, 50]);
  assert.equal((await exchange({ direction: 'to_own', amount: 10 })).balance, 80);
  assert.deepEqual([money.ownCash, money.allowanceCash], [24, 50]);
  const open = await b.call('life_whale_deposit', { action: 'open', amount: 50, termDays: 7 });
  assert.equal(open.balance, 30, open.text);
  assert.equal((await b.call('life_whale_deposit', { action: 'withdraw', depositId: open.deposit.id })).balance, 80);
  const wb = WORKBENCH_RECIPES.find(w => w.id === 'wb_calm_tea');
  const wo = addWorkOutputEntry(a.world.state.workOutputs, { jobId: wb.id, jobName: wb.stationLabel, domain: wb.domain,
    name: wb.name, quality: 'exquisite', qualityLabel: '臻品', value: 52, createdAt: now.toISOString() });
  wo.count = 3;
  const post = await a.call('life_stall', { action: 'post', _workOutputId: wo.id, item: wo.name, stock: 3, price: 21 });
  assert.match(post.text, /摊子挂上/, post.text);
  const rec = a.world.state.stallRecords.at(-1);
  assert.equal(rec.payCurrency, 'whale');
  assert.deepEqual(settleStallAutoBuybacks(a.world.state, now.getTime() + 73 * 3600000), []);
  const originalCash = a.world.state.money.cash;
  await b.sync();
  const snapshot = await b.world.panelInvoke('now', 'snapshot');
  const panel = snapshot.uiV2.modSlotCards.find(c => c.title === '鲸联储晴雨表');
  assert.equal(panel.readOnly, true);
  assert.equal(panel.slot, 'overview_widgets');
  assert.match(JSON.stringify(panel), /北京城邦金库/);
  assert.doesNotMatch(JSON.stringify(panel), /"action"|button/);
  assert.match(b.world.envPromptVars()['life.bulletin'], /鲸联储晴雨表/);
  assert.doesNotMatch(b.world.envPromptVars()['life.bulletin'], /茶包/);
  const d0 = b.deferred.length;
  await b.world.offerWindow('pre_study');
  assert.equal(b.deferred.length, d0 + 1);
  const stale = b.deferred[d0];
  now.setMinutes(now.getMinutes() + 16);
  assert.equal(stale.render(), null);
  assert.equal(b.world.state.whale.window, undefined);
  const d1 = b.deferred.length;
  await b.world.offerWindow('pre_study');
  const first = b.deferred[d1];
  assert.equal(first.trigger, 'piggyback');
  assert.match(first.render().text, /臻品.*6%.*21 鲸/);
  b.world.onEventsSettled([first], 'discarded');
  assert.equal(b.world.state.whale.window, undefined);
  const d2 = b.deferred.length;
  await b.world.offerWindow('stroll');
  const second = b.deferred[d2];
  assert.ok(second.render());
  b.world.onEventsSettled([second], 'delivered');
  assert.equal(b.world.state.whale.window.count, 1);
  const args = { source: 'stall', stallId: rec.id, quantity: 2 };
  drop = '/trade';
  assert.match((await b.call('life_buy', args)).text, /重试/);
  const receipt = await b.call('life_buy', args);
  assert.match(receipt.text, /42 鲸联券/, receipt.text);
  assert.deepEqual([money.ownCash, money.allowanceCash], [24, 50]);
  const product = b.world.state.workOutputs.at(-1);
  assert.deepEqual([product.count, product.quality, product.makerName, product.nonResellable], [2, 'exquisite', '甲鱼', true]);
  const preCount = product.count; const preBalance = money.ownCash; const preListings = b.world.state.stallRecords.length;
  assert.match((await b.call('life_stall', { action: 'post', _workOutputId: product.id, item: product.name, price: 42, stock: 1 })).text, /已绑定为仅限自用，不可二次转卖/);
  assert.deepEqual([product.count, money.ownCash, b.world.state.stallRecords.length], [preCount, preBalance, preListings]);
  const use = await b.call('life_item_use', { item_id: product.id, mode: 'consume' });
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(used, undefined);
  assert.match(use.text, /开始享用/);
  const end = new Date(b.world.state.activity.until).getTime();
  assert.equal(end - now.getTime(), 300000);
  now.setTime(end - 1);
  await b.world.tick();
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(used, undefined);
  now.setTime(end + 1);
  await b.world.tick();
  await new Promise(resolve => setImmediate(resolve));
  assert.ok(used, use.text);
  assert.ok((await used).ok);
  assert.equal(b.world.state.whale.diary.lines.length, 1);
  assert.match(b.world.state.whale.diary.lines[0].text, /甲鱼.*42 鲸联券.*薄荷洋甘菊安神茶包/);
  assert.equal(b.world.state.usageReceiptRecordedKeys.length, 1);
  assert.equal(b.world.state.tellable.filter(t => /享用了从「甲鱼」买来的「薄荷洋甘菊安神茶包」.*摊位订单/.test(t.text)).length, 1);
  assert.match((await b.call('life_status')).text, /生活日记素材：.*鱼市街.*甲鱼.*42 鲸联券.*臻品.*薄荷洋甘菊安神茶包/);
  await a.sync();
  await a.sync();
  assert.equal(a.world.state.money.cash, originalCash);
  assert.equal((await a.call('life_whale_bank_info')).balance, 119.9);
  assert.equal(rec.stock, 1);
  assert.equal(a.pushed.filter(e => e.senderKey.startsWith('stall_sold:')).length, 1);
  assert.equal(a.pushed.filter(e => e.senderKey.startsWith('stall_used:')).length, 1);
  assert.equal(a.pushed.filter(e => e.senderKey.startsWith('whale_weekly:')).length, 1);
  assert.match(a.pushed.find(e => e.senderKey.startsWith('stall_sold:')).text, /39.9 鲸联券.*1.26 鲸.*0.84 鲸.*北京城邦金库/);
  const c = await makeFish('丙鱼');
  await c.sync();
  const last = { ...args, quantity: 1 };
  const race = await Promise.all([c.call('life_buy', last), c.call('life_buy', last)]);
  assert.equal(c.world.state.workOutputs.reduce((sum, item) => sum + item.count, 0), 1, JSON.stringify(race));
  assert.equal((await c.call('life_whale_bank_info')).balance, 59);
  assert.match((await b.call('life_buy', last)).text, /最后一份.*未扣除鲸联券/);
  assert.equal((await b.call('life_whale_bank_info')).balance, 38);
  const more = addWorkOutputEntry(a.world.state.workOutputs, { jobId: wb.id, jobName: wb.stationLabel, domain: wb.domain,
    name: wb.name, quality: 'fine', qualityLabel: '精品', value: 42, createdAt: now.toISOString() });
  const next = await a.call('life_stall', { action: 'post', _workOutputId: more.id, item: more.name, price: 25, stock: 1 });
  assert.match(next.text, /摊子挂上/);
  const delist = await a.call('life_stall', { action: 'delist', stall_id: a.world.state.stallRecords.at(-1).id });
  assert.match(delist.text, /未卖出的 1 份/);
});
