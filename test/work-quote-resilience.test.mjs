import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fixture, T } from './fixtures/mayor-v1.mjs';
import { wageProofs } from '../src/wage.ts';

const INST_1 = '11111111-2222-4333-8444-000000000001';
const INST_2 = '11111111-2222-4333-8444-000000000002';
const INST_OTHER = '22222222-3333-4444-8555-000000000001';

const ok = (data, headers) => Response.json({ ok: true, data }, headers ? { headers } : undefined);
const fail = (status, code = 'UNAVAILABLE') => Response.json({ ok: false, error: { code } }, { status });

function setupResilience(t) {
  const x = fixture(t);
  const { w, auth, call, dataDir } = x;
  const s = w.state;
  w.refreshShopsCatalog = async () => {};
  w.refreshTownMarket = async () => {};
  w.syncMayor = async () => {};
  w.lastExtProfileSyncMs = Date.now();
  w.lastBulletinFetchMs = Date.now();
  s.street = s.home.street = '宽窄巷子';
  s.skills.cooking = 26;
  s.job.days = 60;
  s.job.certs = ['厨师证'];
  for (const k in s.vitals) s.vitals[k] = 100;
  Object.assign(s.money, { cash: 5500, ownCash: 5000, allowanceCash: 500 });
  w.store.save(s);

  const f = {
    ...x,
    registered: { townId: 'demo', townName: '成都', street: 's1' },
    demoInstance: INST_1,
    demoVersion: 1,
    demoBuffs: { cooking_pay_mult: 1.2 },
    demoCityId: 'chengdu',
    otherInstance: INST_OTHER,
    otherVersion: 1,
    otherBuffs: { social_pay_mult: 1.15 },
    otherCityId: 'guangzhou',
    meMode: 'ok',        // 'ok' | 'down' | 'null'
    townDetailMode: 'ok', // 'ok' | '304' | 'down'
    townsListMode: 'ok',  // 'ok' | 'down' | 'legacy'
    calls: [],
    onFetch: null,
    readForce: (initial = false) => w.refreshTownInfo(w.stateGeneration, { force: true, initial }),
    readRoutine: (minIntervalMs = 0) => w.refreshTownInfo(w.stateGeneration, { minIntervalMs }),
    work: () => call('life_work', { action: 'work', job_id: 'chef_helper' }),
    panelCareer: (opts = { passive: true }) => w.webUi().invoke('career', 'snapshot', [opts]),
  };

  t.mock.method(globalThis, 'fetch', async (raw, opts = {}) => {
    const u = new URL(raw);
    const p = u.pathname;
    f.calls.push(`${opts.method || 'GET'} ${p}`);
    if (f.onFetch) {
      const custom = await f.onFetch(u, opts);
      if (custom !== undefined) return custom;
    }
    const demoTown = {
      id: 'demo',
      name: '成都',
      metaVersion: f.demoVersion,
      ...(f.townsListMode === 'legacy' ? {} : { townInstanceId: f.demoInstance }),
      journeyCityId: f.demoCityId,
      buffs: f.demoBuffs,
      streets: [
        { id: 's1', name: '宽窄巷子', mods: { work: 0 } },
        { id: 's2', name: '春熙路', mods: { work: 10 } },
      ],
    };
    const otherTown = {
      id: 'other',
      name: '广州',
      metaVersion: f.otherVersion,
      ...(f.townsListMode === 'legacy' ? {} : { townInstanceId: f.otherInstance }),
      journeyCityId: f.otherCityId,
      buffs: f.otherBuffs,
      streets: [{ id: 's3', name: '东山口', mods: { work: 5 } }],
    };

    if (p === '/v1/core/pets/me') {
      if (f.meMode === 'down') return fail(503);
      if (f.meMode === 'null') return ok({ petId: auth.petId, residency: null });
      return ok({ petId: auth.petId, residency: f.registered });
    }
    if (p === '/v1/towns') {
      if (f.townsListMode === 'down') return fail(503);
      return ok({ towns: [demoTown, otherTown] });
    }
    if (p === '/v1/core/catalog/snapshot') {
      return ok({ items: [], jobs: [] });
    }
    if (p === '/v1/towns/demo') {
      if (f.townDetailMode === 'down') return fail(503);
      if (f.townDetailMode === '304') return new Response(null, { status: 304, headers: { etag: `"${f.demoVersion}"` } });
      return ok(demoTown, { etag: `"${f.demoVersion}"` });
    }
    if (p === '/v1/towns/other') {
      if (f.townDetailMode === 'down') return fail(503);
      return ok(otherTown, { etag: `"${f.otherVersion}"` });
    }
    if (p === '/v1/towns/demo/change-street' && opts.method === 'POST') {
      const body = JSON.parse(opts.body);
      f.registered = { townId: 'demo', townName: '成都', street: body.street };
      return ok({ ...f.registered, petId: auth.petId, streetName: body.street === 's2' ? '春熙路' : '宽窄巷子', shopRelocation: null });
    }
    if (p === '/v1/towns/other/join' && opts.method === 'POST') {
      f.registered = { townId: 'other', townName: '广州', street: 's3' };
      return ok({ townId: 'other', street: 's3', streetName: '东山口', shopRelocation: null });
    }
    if (p === '/v1/whale-bank/work' && opts.method === 'POST') {
      const body = JSON.parse(opts.body);
      if (body.action === 'start') {
        return ok({ petId: auth.petId, key: body.key, jobId: body.jobId, status: 'working', netCents: 10000, payout: body.payout || 'whale' });
      }
      if (body.action === 'finish') {
        return ok({
          petId: auth.petId, key: body.key, jobId: body.jobId, status: 'paid',
          netCents: 10000, payout: body.payout || 'whale', whaleCreditedCents: 10000, whaleBalance: 200, ledgerId: 'wl-1',
        });
      }
    }
    throw new Error(`unexpected fetch: ${opts.method || 'GET'} ${p}`);
  });

  return f;
}

test('RC-1: 连续 304 满 20 分钟不掉待核价且 10 分钟主动续期；无实例旧服与换实例重建绝不靠 304 续期', async (t) => {
  const f = setupResilience(t);
  await f.readForce();
  assert.equal(f.w.pendingPreview(), false);
  const firstAt = f.w.townPayCache.at;

  // 推进 11 分钟（超过 10 分钟续期窗口、仍在 15 分钟 TTL 内），服务端详情返 304
  f.townDetailMode = '304';
  f.w.lastTownFetchMs = Date.now() - 11 * 60_000;
  f.w.townPayCache.at = Date.now() - 11 * 60_000;
  await f.w.syncTownPresenceAndBulletin(new Date(f.clock.at), f.w.stateGeneration);
  assert.equal(f.w.pendingPreview(), false, '10 分钟主动续期 + 304 续期后保持已核价');
  assert.ok(f.w.townPayCache.at > firstAt - 10_000, '304 安全续期应刷新 townPayCache.at');

  // 模拟再过 10 分钟（累计 > 20 分钟）连续 304，仍不掉进待核价且正常出工
  f.w.lastTownFetchMs = Date.now() - 10 * 60_000 - 500;
  f.w.townPayCache.at = Date.now() - 10 * 60_000 - 500;
  await f.w.syncTownPresenceAndBulletin(new Date(f.clock.at), f.w.stateGeneration);
  assert.equal(f.w.pendingPreview(), false, '连续 304 满 20 分钟仍保持已核价');
  const snap = await f.panelCareer();
  assert.equal(snap.career.payPending, false);

  // 反例 1：换实例重建（townInstanceId 变化）时，304 绝不续期
  f.demoInstance = INST_2;
  f.w.townPayCache.at = Date.now() - 16 * 60_000;
  await f.readRoutine(0);
  assert.equal(f.w.pendingPreview(), true, '同号换实例重建绝不可靠 304 续期');

  // 反例 2：无 townInstanceId 旧服绝不靠 304 续期
  const fLegacy = setupResilience(t);
  fLegacy.townsListMode = 'legacy';
  await fLegacy.readForce();
  fLegacy.townDetailMode = '304';
  if (fLegacy.w.townPayCache) fLegacy.w.townPayCache.at = Date.now() - 16 * 60_000;
  await fLegacy.readRoutine(0);
  assert.equal(fLegacy.w.pendingPreview(), true, '无 townInstanceId 旧服绝不可靠 304 续期');
});

test('RC-2: 跨城迁居 joinNewTown 与同城换街 chooseStreet 成功后立即保持已核价不掉待核价', async (t) => {
  const f = setupResilience(t);
  await f.readForce();
  assert.equal(f.w.pendingPreview(), false);
  const etagBeforeStreet = f.w.hubTownEtag;

  // 同城换街
  const streetRes = await f.call('life_move', { street: '春熙路' });
  assert.equal(f.w.state.street, '春熙路', streetRes.text);
  assert.equal(f.w.pendingPreview(), false, '同城换街后必须立即保持已核价');
  assert.equal(f.w.hubTownEtag, etagBeforeStreet, '同城换街应保留同城 ETag');
  assert.equal((await f.panelCareer()).career.payPending, false);

  // 跨城迁居（即使迁居前 hubTownsCache 被清空，也应拉目录并即时重建 townPayCache）
  f.w.hubTownsCache = [];
  const moveRes = await f.w.moveHubTown('other', new Date(f.clock.at), f.w.stateGeneration);
  assert.equal(moveRes.ok, true, moveRes.reason);
  assert.equal(f.w.state.hubTownId, 'other');
  assert.equal(f.w.state.street, '东山口');
  assert.equal(f.w.residenceNotice, '');
  assert.equal(f.w.pendingPreview(), false, '跨城迁居成功后必须立即保持已核价');
  assert.equal((await f.panelCareer()).career.payPending, false);
});

test('RC-3: verifyTownPay 并发 refreshTownInfo 不互杀、弱网超时不毒化有效缓存、真实失配仍置 pending=true', async (t) => {
  // 1a) verifyTownPay 与已在途的 townRefreshInFlight 并发，等待结束后重同步基准并顺利接班
  const f = setupResilience(t);
  await f.readForce();
  const { promise: holdDetail, resolve: releaseDetail } = Promise.withResolvers();
  const { promise: detailEntered, resolve: markDetailEntered } = Promise.withResolvers();
  let holdOnce = true;
  f.onFetch = async (u) => {
    if (u.pathname === '/v1/towns/demo' && holdOnce) {
      holdOnce = false;
      markDetailEntered();
      await holdDetail;
    }
    return undefined;
  };
  const bgRefresh = f.readForce();
  await detailEntered;
  const workP = f.work();
  // 让 workP 进入 verifyTownPay 并挂在 townRefreshInFlight 上，再放行后台刷新
  await new Promise((r) => setTimeout(r, 30));
  releaseDetail();
  await bgRefresh;
  const workRes = await workP;
  assert.ok(f.w.state.activity?.kind === 'work', `并发场景应顺利接班而非自杀: ${workRes.text}`);

  // 1b) verifyTownPay 在途期间，非 force 后台 refreshTownInfo 主动礼让返回 false
  const fYield = setupResilience(t);
  await fYield.readForce();
  const { promise: holdMe, resolve: releaseMe } = Promise.withResolvers();
  const { promise: meEntered, resolve: markMeEntered } = Promise.withResolvers();
  let holdMeOnce = true;
  fYield.onFetch = async (u) => {
    if (u.pathname === '/v1/core/pets/me' && holdMeOnce) {
      holdMeOnce = false;
      markMeEntered();
      await holdMe;
    }
    return undefined;
  };
  const workYieldP = fYield.work();
  await meEntered;
  const yielded = await fYield.readRoutine(0);
  assert.equal(yielded, false, 'verifyTownPay 在途时非强制后台刷新应直接礼让返回 false');
  releaseMe();
  const workYieldRes = await workYieldP;
  assert.ok(fYield.w.state.activity?.kind === 'work', `礼让后 verifyTownPay 应顺利接班: ${workYieldRes.text}`);

  // 2) 弱网超时不毒化尚未过期的既有缓存
  const f2 = setupResilience(t);
  await f2.readForce();
  assert.equal(f2.w.pendingPreview(), false);
  f2.meMode = 'down';
  const failRes = await f2.work();
  assert.equal(failRes.ok, false);
  assert.match(failRes.text, /核价/);
  assert.equal(f2.w.state.activity, null, '弱网失败绝不接班');
  assert.equal(f2.w.townPayCache.pending, undefined, '单纯弱网失败不得毒化未过期的既有缓存');
  assert.equal(f2.w.pendingPreview(), false, '未过期既有缓存仍保持未毒化');

  // 3) 明确实例失配/降版时仍设 pending = true
  f2.meMode = 'ok';
  f2.demoInstance = INST_2;
  f2.townDetailMode = 'down';
  const mismatchRes = await f2.work();
  assert.equal(mismatchRes.ok, false);
  assert.equal(f2.w.townPayCache.pending, true, '明确实例失配必须毒化旧缓存');
  assert.equal(f2.w.pendingPreview(), true);
});

test('RC-4 & F4: 非强制后台瞬断不洗卡且不挂 residenceNotice；force/initial/resident===null/过期仍严拦；失败态不写占位城名', async (t) => {
  const f = setupResilience(t);
  await f.readForce();
  assert.equal(f.w.pendingPreview(), false);
  const streetsBefore = [...f.w.town.streets];
  assert.ok(streetsBefore.length >= 2);

  // 1) 非强制后台例行刷新遇 /pets/me 瞬断 -> 保留快照、不挂 notice、设退避
  f.meMode = 'down';
  f.w.displayResidence = undefined; // 迫使走 readResidence
  const ok1 = await f.readRoutine(10 * 60_000);
  assert.equal(ok1, false);
  assert.equal(f.w.residenceNotice, '', '非强制后台瞬断不得挂出 residenceNotice');
  assert.equal(f.w.pendingPreview(), false, '非强制后台瞬断不得洗成待核价');
  assert.deepEqual(f.w.town.streets, streetsBefore, '不得清空 town.streets');
  assert.ok(f.w.hubTownMeta !== null, '不得清空 hubTownMeta');

  // 2) 非强制后台例行刷新遇 /v1/towns/:id 503 瞬断 -> 同样保留快照
  f.meMode = 'ok';
  f.townDetailMode = 'down';
  f.w.lastTownFetchMs = 0;
  const ok2 = await f.readRoutine(10 * 60_000);
  assert.equal(ok2, false);
  assert.equal(f.w.residenceNotice, '');
  assert.equal(f.w.pendingPreview(), false);
  assert.deepEqual(f.w.town.streets, streetsBefore);

  // 3) 明确 resident === null 时即使非强制也必须严格拦截
  f.townDetailMode = 'ok';
  f.meMode = 'null';
  f.w.displayResidence = undefined;
  f.w.lastTownFetchMs = 0;
  const ok3 = await f.readRoutine(10 * 60_000);
  assert.equal(ok3, false);
  assert.ok(f.w.residenceNotice.length > 0, '明确无常住登记必须严格拦截');
  assert.equal(f.w.pendingPreview(), true);

  // 4) force=true 遇瞬断仍严格拦截；F4 失败态无 town.id 时 life-public.json.town.name 留空不写占位词
  const f4 = setupResilience(t);
  f4.w.state.hubTownId = '';
  f4.w.state.hubTownName = '';
  f4.w.state.hubJoinedKey = '';
  f4.meMode = 'down';
  await f4.readForce(true);
  assert.equal(f4.w.town.source, 'failed');
  assert.equal(f4.w.town.id, '');
  assert.match(f4.w.town.name, /待核实/);
  f4.w.broadcastLife(new Date(f4.clock.at));
  const pub = JSON.parse(readFileSync(join(f4.dataDir, 'life-public.json'), 'utf8'));
  assert.equal(pub.town.id, '');
  assert.equal(pub.town.name, '', 'F4: 失败态无 town.id 不得向 life-public.json.town.name 写占位提示词');
});

test('RC-5: 市场/小店/信箱/拉取时间戳不污染 workKey 但更新 panelCacheRev；待到账直发鲸变化更新 workKey', async (t) => {
  const f = setupResilience(t);
  await f.readForce();

  const beforePeek = await f.panelCareer({ passive: true, workOnly: true });
  const beforeFull = await f.panelCareer({ passive: true });
  assert.deepEqual(Object.keys(beforePeek).sort(), [
    'activity', 'asleep', 'careerActivity', 'isSleeping',
    'snapshotAtMs', 'travelWorkout', 'workKey', 'workOnly',
    'workoutCooldownMinutes', 'workoutCooldownUntil',
  ]);

  // 模拟市场、小店、信箱、公告、城镇拉取时间戳与 townPayCache.at 变化
  f.w.marketCacheRev += 5;
  f.w.townShopsUpdatedAt = Date.now() + 1234;
  f.w.hubMailUpdatedAt = Date.now() + 2345;
  f.w.lastBulletinFetchMs = Date.now() + 3456;
  f.w.lastTownFetchMs = Date.now() + 4567;
  f.w.townPayCache.at = Date.now() - 30_000;

  const afterMarketPeek = await f.panelCareer({ passive: true, workOnly: true });
  const afterMarketFull = await f.panelCareer({ passive: true });
  assert.equal(afterMarketPeek.workKey, beforePeek.workKey, '市场/小店/信箱/拉取时间变化不得污染 workKey');
  assert.notEqual(afterMarketFull.panelCacheRev, beforeFull.panelCacheRev, '市场/小店/信箱刷新必须更新 panelCacheRev');
  assert.equal(afterMarketFull.pendingDirectWhale.count, 0);

  // 写入一笔待到账直发鲸暂扣凭据 -> workKey 必须变化且快照导出 pendingDirectWhale
  f.w.state.whale = {
    wages: [{
      key: 'w-pending-1',
      hubUrl: f.auth.hubUrl,
      petId: f.auth.petId,
      jobId: 'chef_helper',
      townId: 'demo',
      street: '宽窄巷子',
      localId: '2026-12-31T01:00:00.000Z',
      stage: 'finish',
      netCents: 10000,
      localCents: 31000,
      payout: 'whale',
      heldOwnCents: 10000,
      hasJourney: false,
    }],
  };
  const afterPdwPeek = await f.panelCareer({ passive: true, workOnly: true });
  const afterPdwFull = await f.panelCareer({ passive: true });
  assert.notEqual(afterPdwPeek.workKey, afterMarketPeek.workKey, '待到账直发鲸变化必须更新 workKey');
  assert.equal(afterPdwFull.pendingDirectWhale.count, 1);
  assert.equal(afterPdwFull.pendingDirectWhale.totalCents, 10000);
  assert.equal(afterPdwFull.pendingDirectWhale.heldOwnCents, 10000);
});

test('RC-7: 跨日 life_work 遇今日待核价先报昨日已结班结果；WageProof.journeyCityId 在 hubTownsCache 空时兜底生效', async (t) => {
  // 1) 跨日 life_work 不吞掉昨日已结班回执
  const f = setupResilience(t);
  await f.readForce();
  const startRes = await f.work();
  assert.ok(f.w.state.activity?.kind === 'work', startRes.text);
  assert.equal(f.w.state.whale.wages[0].journeyCityId, 'chengdu', 'stageWage 应把当前城 journeyCityId 一并落盘');

  // 校验 wageProofs 持久化保留 journeyCityId
  const normalized = wageProofs(JSON.parse(JSON.stringify(f.w.state.whale.wages)));
  assert.equal(normalized[0].journeyCityId, 'chengdu');
  const normalizedNull = wageProofs([{ ...normalized[0], journeyCityId: null }]);
  assert.equal(normalizedNull[0].journeyCityId, null);

  // 跨到次日且 Hub 断网：调 life_work 先结完昨日班，再对今日新班报待核价，回执必须包含昨日结账结果
  f.clock.at = T + 26 * 3600_000;
  f.meMode = 'down';
  f.townDetailMode = 'down';
  f.townsListMode = 'down';
  const nextDayRes = await f.work();
  assert.equal(nextDayRes.ok, false);
  assert.match(nextDayRes.text, /上一班「厨房帮工」已按开工原锁薪结账/, `不应吞掉昨日已结班回执: ${nextDayRes.text}`);
  assert.match(nextDayRes.text, /核价/, '仍应明确提示今日新班待核价');

  // 2) WageProof.journeyCityId 在 hubTownsCache 为空时兜底生效，无需额外拉 /v1/towns
  const f2 = setupResilience(t);
  await f2.readForce();
  const { writeFileSync } = await import('node:fs');
  writeFileSync(join(f2.dataDir, 'journey-public.json'), JSON.stringify({
    schema: 2, phase: 'home',
    city: { id: 'chengdu', name: '成都' },
    home: { id: 'chengdu', name: '成都' },
    updatedAt: new Date(f2.clock.at).toISOString(),
  }), 'utf8');
  await f2.work();
  assert.equal(f2.w.state.whale.wages[0].journeyCityId, 'chengdu');
  // 完工且清空 hubTownsCache，然后跑 syncWage(finish)
  f2.clock.at = T + 301 * 60_000;
  await f2.w.settleBeforeTool(new Date(f2.clock.at));
  // 若自动 syncWage 尚未执行完，手动测一遍空 hubTownsCache 兜底
  const proof = {
    key: 'w-fallback-city-1',
    hubUrl: f2.auth.hubUrl,
    petId: f2.auth.petId,
    jobId: 'chef_helper',
    townId: 'demo',
    street: '宽窄巷子',
    localId: 'local-fallback-1',
    stage: 'finish',
    netCents: 10000,
    localCents: 31000,
    payout: 'whale',
    heldOwnCents: 10000,
    journeyCityId: 'chengdu',
    hasJourney: true,
  };
  f2.w.state.whale.wages = [proof];
  f2.w.hubTownsCache = [];
  f2.calls.length = 0;
  const syncTxt = await f2.w.syncWage(proof);
  assert.match(syncTxt, /直发 100 鲸/, syncTxt);
  assert.ok(!f2.calls.includes('GET /v1/towns'), `已有 journeyCityId 快照兜底时不应再发 /v1/towns，实得: ${JSON.stringify(f2.calls)}`);
});
