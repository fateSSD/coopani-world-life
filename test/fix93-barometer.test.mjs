/**
 * 单 93 ③ Life 侧：晴雨表分清配置牌价与动态项、显示更新时间/刷新失败/缓存状态，
 * 非默认 bps 刷新后与成交精度一致（不做任何人为波动）。
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { LifeWorld } from '../src/world.ts';
import { LIFE_DEFAULTS } from '../src/config.ts';
import { writeHubAuthAtomic } from '../src/hub-client.ts';
import {
  bankStatusText, barometerCard, barometerExactRates, dailyBulletin, whaleListPrice,
} from '../src/whale.ts';

const T0 = Date.parse('2026-12-19T04:00:00Z');
const HUB_URL = 'https://hub.fix93-bar.test';

const NON_DEFAULT_BAROMETER = {
  // 故意让旧展示字段是舍入后的近似值，验证优先使用原始 bps
  exchangeRate: 0.98, exchangeRateBps: 9750,
  buyFeeRate: 0.03, buyFeeBps: 250,
  sellFeeRate: 0.13, sellFeeBps: 1250,
  marketTaxRate: 0.033, marketTaxBps: 333,
  depositRates: { d7: 0.0155, d30: 0.0625 },
  cpiIndex: 108, cpiDeltaPct: 1.2,
  marketTemp: '平稳', yesterdayGmv: 123, yesterdayCount: 3, weekCount: 8,
  circulatingSupply: 1000, centralTreasury: 400,
  buybackRatePct: 42, buybackRateBps: 4150, buybackLowRateBps: 4150,
  treasuryAlertCents: 50000, treasuryAlertWhale: 500, treasuryBelowAlert: true,
  updatedAt: '2026-12-19T03:00:00.000Z',
  configUpdatedAt: '2026-12-18T12:00:00.000Z',
  townName: '北京', townTreasury: 50, townWeekTax: 2,
};

const REFRESHED_BAROMETER = {
  ...NON_DEFAULT_BAROMETER,
  exchangeRate: 1, exchangeRateBps: 10000,
  buyFeeRate: 0, buyFeeBps: 0,
  sellFeeRate: 0.1, sellFeeBps: 1000,
  marketTaxRate: 0.05, marketTaxBps: 500,
  treasuryBelowAlert: false, buybackRatePct: 60, buybackRateBps: 6000,
  updatedAt: '2026-12-19T04:15:00.000Z',
  configUpdatedAt: '2026-12-19T04:10:00.000Z',
};

function ok(data) {
  return Response.json({ ok: true, data });
}
function fail(status, code, message = code) {
  return Response.json({ ok: false, error: { code, message } }, { status });
}

test('③ 非默认费率：配置牌价/动态项分开、更新时间与缓存状态可见，刷新后精度与 bps 一致', async (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'life-fix93-bar-'));
  writeHubAuthAtomic(dir, {
    schema: 1, hubUrl: HUB_URL, petId: 'pet_me', token: 'tok_bar',
    displayName: '测试鱼', updatedAt: new Date(T0).toISOString(),
  });
  const origFetch = globalThis.fetch;
  let bankResponse = ok({
    balance: 80, todayBuyUsed: 0, todayBuyLimit: 100, todaySellUsed: 0, todaySellLimit: 150,
    deposits: [], barometer: NON_DEFAULT_BAROMETER,
  });
  let failMode = false;
  let currentBarometer = NON_DEFAULT_BAROMETER;
  globalThis.fetch = async (input) => {
    const u = new URL(String(input));
    if (u.origin !== HUB_URL) throw new Error(`unexpected origin ${u.origin}`);
    if (u.pathname === '/v1/whale-bank/info') {
      if (failMode) return fail(500, 'UPSTREAM_DOWN', '牌价服务暂时不可用');
      return ok({
        balance: 80, todayBuyUsed: 0, todayBuyLimit: 100, todaySellUsed: 0, todaySellLimit: 150,
        deposits: [], barometer: currentBarometer,
      });
    }
    return fail(404, 'NOT_FOUND');
  };
  const world = new LifeWorld({
    cfg: { ...LIFE_DEFAULTS(), enabled: true, hubUrl: HUB_URL, hubTownId: 'beijing' },
    dataDir: dir, botName: '测试鱼', now: () => new Date(T0),
  });
  await world.start({
    log: { trace() {}, debug() {}, info() {}, warn() {}, error() {} },
    pushEvent: async (e) => e,
    pushDeferred() {},
    store: {},
    drainPendingEvents: async () => [],
  });
  t.after(async () => {
    globalThis.fetch = origFetch;
    try { await world.stop(); } catch { /* ignore */ }
    rmSync(dir, { recursive: true, force: true });
  });

  const gen = world.stateGeneration;
  const currency = await world.checkMarket(HUB_URL, 'tok_bar', gen);
  assert.equal(currency, 'whale');

  // 刷新后用原始 bps 计算：0.975 / 0.0333 / 0.125，而不是旧展示舍入的 0.98 / 0.033 / 0.13
  const quote = world.marketQuote();
  assert.deepEqual(quote, {
    currency: 'whale',
    exchangeRate: 0.975,
    marketTaxRate: 0.0333,
    sellFeeRate: 0.125,
    exchangeRateBps: 9750,
    marketTaxBps: 333,
    sellFeeBps: 1250,
    buyFeeBps: 250,
    updatedAt: '2026-12-19T03:00:00.000Z',
  });
  const b = world.bankInfo.barometer;
  const r = barometerExactRates(b);
  assert.deepEqual(r, {
    exchangeRate: 0.975, buyFeeRate: 0.025, sellFeeRate: 0.125, marketTaxRate: 0.0333,
    buybackRatePct: 41.5, buybackRateBps: 4150, treasuryAlertWhale: 500,
  });
  const expectedWhalePrice = Math.ceil(100 * (9750 / 10000) / ((1 - 333 / 10000) * (1 - 1250 / 10000)) - 1e-9);
  assert.equal(whaleListPrice(100, 1, b), expectedWhalePrice, '挂牌价必须按 bps 精度计算，与成交口径一致');

  const statusOk = world.bankStatus();
  assert.equal(statusOk.cached, false);
  assert.equal(statusOk.error, undefined);
  const bulletinOk = dailyBulletin(b, statusOk);
  assert.match(bulletinOk, /配置牌价 1¥=0\.975鲸/);
  assert.match(bulletinOk, /购汇 2\.5%、结汇 12\.5%/);
  assert.match(bulletinOk, /动态晴雨表 物价指数 108（平稳）/);
  assert.match(bulletinOk, /托底档率 41\.5%（国库低于 500 鲸警戒线按低档）/);
  assert.match(bulletinOk, /晴雨表更新 2026-12-19 03:00:00/);
  assert.match(bulletinOk, /配置更新 2026-12-18 12:00:00/);
  assert.match(bulletinOk, /最近刷新成功 2026-12-19 04:00:00/);

  const card = barometerCard({ balance: 80, deposits: [], barometer: b }, '北京', statusOk);
  const kv = Object.fromEntries(card.blocks[0].items.map((it) => [it.label, it.value]));
  assert.match(kv['配置牌价（鲸联储配置）'], /1 ¥ = 0\.975 鲸 · 购汇 2\.5% · 结汇 12\.5%/);
  assert.match(kv['动态托底档率'], /41\.5%（4150 bps）.*国库低于 500 鲸警戒线按低档/);
  assert.equal(kv['更新时间'], '2026-12-19 03:00:00');
  assert.equal(kv['刷新状态'], '最近刷新成功');
  assert.match(bankStatusText(b, statusOk), /晴雨表更新/);

  // 刷新失败：保留上次缓存并明确失败/缓存状态；交易门禁仍返回 unknown（fail-closed）
  failMode = true;
  const failed = await world.checkMarket(HUB_URL, 'tok_bar', gen);
  assert.equal(failed, undefined);
  assert.deepEqual(world.marketQuote(), { currency: 'unknown' });
  const statusFail = world.bankStatus();
  assert.equal(statusFail.cached, true);
  assert.match(statusFail.error, /牌价服务暂时不可用/);
  const bulletinFail = dailyBulletin(world.bankInfo.barometer, statusFail);
  assert.match(bulletinFail, /最近刷新失败：牌价服务暂时不可用（当前显示上次缓存）/);
  const cardFail = barometerCard({ balance: 80, deposits: [], barometer: world.bankInfo.barometer }, '北京', statusFail);
  const kvFail = Object.fromEntries(cardFail.blocks[0].items.map((it) => [it.label, it.value]));
  assert.match(kvFail['刷新状态'], /上次刷新失败：牌价服务暂时不可用（显示上次缓存）/);

  // 恢复刷新（非默认费率改为另一组配置）：缓存标记清除，报价与成交精度随新 bps 更新
  failMode = false;
  currentBarometer = REFRESHED_BAROMETER;
  const recovered = await world.checkMarket(HUB_URL, 'tok_bar', gen);
  assert.equal(recovered, 'whale');
  const quote2 = world.marketQuote();
  assert.equal(quote2.exchangeRate, 1);
  assert.equal(quote2.marketTaxRate, 0.05);
  assert.equal(quote2.sellFeeRate, 0.1);
  assert.equal(quote2.updatedAt, '2026-12-19T04:15:00.000Z');
  assert.equal('cached' in quote2, false);
  assert.equal('error' in quote2, false);
  const statusRecovered = world.bankStatus();
  assert.equal(statusRecovered.cached, false);
  assert.equal(statusRecovered.error, undefined);
  assert.equal(bankResponse.status, 200);

  // ③ 失败分支（life_whale_bank_info 直读 500）：不得仍称刷新成功；保留缓存并标记失败/缓存态
  failMode = true;
  const bankTool = world.tools().find((x) => x.name === 'life_whale_bank_info');
  assert.ok(bankTool, 'Hub 模式应暴露 life_whale_bank_info');
  const failedInfo = await bankTool.handler({});
  assert.match(failedInfo.text, /牌价服务暂时不可用|暂时查不到鲸联储/);
  const statusDirectFail = world.bankStatus();
  assert.equal(statusDirectFail.cached, true, '已有缓存时失败应标 cached=true');
  assert.match(statusDirectFail.error, /牌价服务暂时不可用/);
  const bulletinDirectFail = dailyBulletin(world.bankInfo.barometer, statusDirectFail);
  assert.match(bulletinDirectFail, /最近刷新失败：牌价服务暂时不可用（当前显示上次缓存）/);
  assert.doesNotMatch(bulletinDirectFail, /最近刷新成功/);
  const cardDirectFail = barometerCard({ balance: 80, deposits: [], barometer: world.bankInfo.barometer }, '北京', statusDirectFail);
  const kvDirectFail = Object.fromEntries(cardDirectFail.blocks[0].items.map((it) => [it.label, it.value]));
  assert.match(kvDirectFail['刷新状态'], /上次刷新失败：牌价服务暂时不可用（显示上次缓存）/);
});
