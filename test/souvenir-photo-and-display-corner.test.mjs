import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

import { LIFE_DEFAULTS } from '../src/config.ts';
import { CITY_SPECIALTIES } from '../src/town-life.ts';
import { normalizeCityName } from '../src/jobs.ts';
import { CITY_TAGS, CITY_TAGS_COUNT, cityTagOf } from '../src/city-tags.ts';
import {
  advance, applyBuySpecialty, applyPlaceTravelDisplay, applyRemoveTravelDisplay,
  collectedSouvenirCatalogIds, evaluateStallPlan, freshState, localDateKey, normalize,
  resolveCatalogId, returnStallUnsoldStock, travelDisplaySlotInfo,
} from '../src/state.ts';
import { addSpecialtyItem } from '../src/farm.ts';
import { computeHomePassiveBonuses, normHomeDecor } from '../src/home-decor.ts';
import { computeEffectivePassives } from '../src/item-effects.ts';
import { readJourney } from '../src/bridge.ts';
import { LifeWorld } from '../src/world.ts';

const TINY_PNG_B64 = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=';

function makeHost() {
  const pushed = [];
  const warnings = [];
  return {
    pushed,
    warnings,
    log: {
      trace() {}, debug() {}, info() {},
      warn: (...a) => warnings.push(a.join(' ')),
      error: (...a) => warnings.push(a.join(' ')),
    },
    pushEvent: async (e) => { pushed.push(e); return { cursor: pushed.length }; },
    pushDeferred() {},
    store: {},
    drainPendingEvents: async () => [],
    broadcastState() {},
  };
}

function makePngWorld(dataDir, extraCfg = {}, nowRef = { t: new Date('2026-12-17T10:00:00+08:00') }) {
  const cfg = {
    ...LIFE_DEFAULTS(),
    enabled: true,
    weatherMode: 'builtin',
    imageEnabled: true,
    imageProtocol: 'openai',
    imagePreset: 'doubao',
    imageApi: 'https://api.example.test/v1',
    imageKey: 'sk-test',
    imageModel: 'test-model',
    imageUseRefs: true,
    ...extraCfg,
  };
  const world = new LifeWorld({ cfg, dataDir, botName: '测试鱼', now: () => nowRef.t });
  const host = makeHost();
  world.host = host;
  world.log = host.log;
  return { world, host, nowRef };
}

function writeJourney(dataDir, obj, now) {
  writeFileSync(join(dataDir, 'journey-public.json'), JSON.stringify({
    updatedAt: now.toISOString(),
    clock: { worldNow: now.toISOString(), speed: 1 },
    ...obj,
  }), 'utf8');
}

function souvenirs() {
  return CITY_SPECIALTIES.filter((s) => s.category === 'souvenir');
}

test('判据2-A：同趟换城共享 ¥150 零花小额额度，同城重新出发（新 tripId）重置 ¥150', () => {
  const t0 = new Date('2026-12-17T10:00:00+08:00');
  const st = freshState(t0);
  st.home.monthly = 0;
  st.money.ownCash = 0;
  st.money.allowanceCash = 200;
  st.money.cash = 200;

  const list = souvenirs().filter((s) => s.price <= 80);
  const a = list[0];
  const b = list.find((s) => normalizeCityName(s.city) !== normalizeCityName(a.city) && s.price > 0) ?? list[1];
  assert.ok(a && b);

  // 同趟 A 城连续购入，用掉一部分额度；再换 B 城仍共享同一 tripId 额度
  const nA = Math.floor(120 / a.price);
  for (let i = 0; i < nA; i++) {
    const r = applyBuySpecialty(st, a.name, a.city, t0, undefined, { inTrip: true, tripId: 'trip-A' });
    assert.equal(r.ok, true, r.reason);
    assert.equal(r.nonResellable, true, '动用零花必须 nonResellable');
  }
  const usedA = st.tripSouvenirAllowanceUsed['trip-A'];
  assert.ok(usedA > 0 && usedA <= 150, `usedA=${usedA}`);
  const rB = applyBuySpecialty(st, b.name, b.city, t0, undefined, { inTrip: true, tripId: 'trip-A' });
  if (usedA + b.price <= 150) {
    assert.equal(rB.ok, true, rB.reason);
    assert.equal(st.tripSouvenirAllowanceUsed['trip-A'], Math.round((usedA + b.price) * 100) / 100, '换城仍累计同一 tripId 额度');
  } else {
    assert.equal(rB.ok, false, '超过同一趟 150 额度且 ownCash 为 0 应拒绝');
    assert.equal(st.tripSouvenirAllowanceUsed['trip-A'], usedA, '超限不增加已用额度');
  }
  // 把同趟用到接近上限，证明换城后的可用余额与 tripId 绑定而非城市绑定
  while (st.tripSouvenirAllowanceUsed['trip-A'] + a.price <= 150) {
    const r = applyBuySpecialty(st, a.name, a.city, t0, undefined, { inTrip: true, tripId: 'trip-A' });
    assert.equal(r.ok, true, r.reason);
  }
  const usedBeforeFail = st.tripSouvenirAllowanceUsed['trip-A'];
  const rem = Math.round((150 - usedBeforeFail) * 100) / 100;
  const expensive = list.find((s) => s.price > rem) ?? b;
  if (expensive.price > rem) {
    const fail = applyBuySpecialty(st, expensive.name, expensive.city, t0, undefined, { inTrip: true, tripId: 'trip-A' });
    assert.equal(fail.ok, false, '同趟换城共享的 150 额度耗尽后不能再用零花');
  }

  // 同城重新出发：新 tripId 重置 ¥150（新 tripKey 已用 0，可再次动用 allowanceCash）
  st.money.allowanceCash = 200;
  st.money.cash = 200;
  assert.equal(st.tripSouvenirAllowanceUsed['trip-B'], undefined);
  const rNew = applyBuySpecialty(st, a.name, a.city, t0, undefined, { inTrip: true, tripId: 'trip-B' });
  assert.equal(rNew.ok, true, '新 tripId 应重置额度可用零花');
  assert.equal(st.tripSouvenirAllowanceUsed['trip-B'], a.price);
  assert.equal(rNew.nonResellable, true);
});

test('判据2-B：目录 ID 与实例批次彻底分离、同款双来源不合并、陈列/撤回/重载/退摊守恒、扩槽与互斥', () => {
  const t0 = new Date('2026-12-17T10:00:00+08:00');
  const st = freshState(t0);
  st.home.monthly = 0;
  st.money.ownCash = 500;
  st.money.allowanceCash = 500;
  st.money.cash = 1000;

  const sp = souvenirs()[0];
  // 在家自有购入（nonResellable false）
  const ownBuy = applyBuySpecialty(st, sp.name, sp.city, t0, undefined, false);
  assert.equal(ownBuy.ok, true, ownBuy.reason);
  assert.equal(ownBuy.nonResellable, false);
  const ownStack = st.specialties.find((x) => x.catalogId === sp.id && !x.nonResellable);
  assert.ok(ownStack);
  assert.notEqual(ownStack.id, sp.id, '实例键必须与目录 ID 分离');
  assert.equal(ownStack.catalogId, sp.id);

  // 旅途中零花购入同款（nonResellable true）→ 严格分堆不合并
  const tripBuy = applyBuySpecialty(st, sp.name, sp.city, t0, undefined, { inTrip: true, tripId: 'trip-1' });
  assert.equal(tripBuy.ok, true, tripBuy.reason);
  assert.equal(tripBuy.nonResellable, true);
  const sameCatalog = st.specialties.filter((x) => x.catalogId === sp.id);
  assert.equal(sameCatalog.length, 2, '同款双来源必须严格分堆');
  assert.equal(sameCatalog.filter((x) => !x.nonResellable).length, 1);
  assert.equal(sameCatalog.filter((x) => x.nonResellable).length, 1);
  assert.equal(new Set(sameCatalog.map((x) => x.id)).size, 2, '两份实例 id 不同');
  assert.equal(sameCatalog.find((x) => x.nonResellable).tripId, 'trip-1');
  assert.equal(collectedSouvenirCatalogIds(st).size, 1, '同款两份只计 1 个 catalogId');
  assert.equal(travelDisplaySlotInfo(st).unlocked, 3, '不足 5 件仍 3 槽');

  // 给两份附上不同照片/行程，确保五元组合并不洗字段
  ownStack.giftedPhotoId = 'photo-own';
  const tripStack = sameCatalog.find((x) => x.nonResellable);
  tripStack.giftedPhotoId = 'photo-trip';
  st.specialties = addSpecialtyItem(st.specialties, {
    id: 'inst-dupe-merge', catalogId: sp.id, name: sp.name, city: sp.city, category: 'souvenir', charges: 2,
    nonResellable: true, tripId: 'trip-1', giftedPhotoId: 'photo-trip',
  });
  assert.equal(st.specialties.filter((x) => x.catalogId === sp.id).length, 2, '完全同五元组合并到原堆');
  assert.equal(tripStack.charges, 3, '合并只加 charges 保留原 instanceId 与字段');
  assert.equal(tripStack.id, sameCatalog[1].id);

  // 各自上架陈列：同 catalogId 不可重复占位；互斥；字段原样保存
  const placeOwn = applyPlaceTravelDisplay(st, ownStack.id, t0);
  assert.equal(placeOwn.ok, true, placeOwn.reason);
  assert.equal(placeOwn.entry.catalogId, sp.id);
  assert.equal(placeOwn.entry.nonResellable, undefined, '自有购入保留 nonResellable false/缺省');
  assert.equal(placeOwn.entry.giftedPhotoId, 'photo-own');
  assert.equal(placeOwn.entry.tripId, undefined);
  assert.equal(st.specialties.some((x) => x.id === ownStack.id), false, 'charge 归 0 从背包移除');
  // 同款另一来源不能同时上架（同 catalogId 互斥）
  const placeDup = applyPlaceTravelDisplay(st, tripStack.id, t0);
  assert.equal(placeDup.ok, false, '同 catalogId 不可重复占位');
  // 陈列中不可挂摊
  const stallPlan = evaluateStallPlan(st, { item: sp.name, price: 30, stock: 1, freshVeg: false, category: sp.stallCategory });
  assert.equal(stallPlan.ok, false, '陈列中件数已移出背包不可挂摊');

  // 存档重载幂等
  const reloaded = normalize(JSON.parse(JSON.stringify(st)), t0);
  const rd = reloaded.homeDecor.travelDisplaySlots;
  assert.equal(rd.length, 1);
  assert.equal(rd[0].instanceId, ownStack.id);
  assert.equal(rd[0].giftedPhotoId, 'photo-own');
  const reloaded2 = normalize(JSON.parse(JSON.stringify(reloaded)), t0);
  assert.deepEqual(reloaded2.homeDecor.travelDisplaySlots, rd, 'normHomeDecor 幂等');
  // 脏数据降级空数组
  const dirty = normHomeDecor({ ownedIds: [], placed: {}, honorCabinet: [], photoWallIds: [], travelDisplaySlots: 'not-array' });
  assert.deepEqual(dirty.travelDisplaySlots, []);
  const dirty2 = normHomeDecor({ ownedIds: [], placed: {}, honorCabinet: [], photoWallIds: [], travelDisplaySlots: [{ bad: 1 }] });
  assert.deepEqual(dirty2.travelDisplaySlots, []);

  // 登在陈列中的件不能用 addSpecialtyItem 洗白；撤回按原字段还原
  const rm = applyRemoveTravelDisplay(reloaded, ownStack.id, t0);
  assert.equal(rm.ok, true, rm.reason);
  const restoredOwn = reloaded.specialties.find((x) => x.id === ownStack.id);
  assert.ok(restoredOwn, '撤回按原 instanceId 还原');
  assert.equal(restoredOwn.catalogId, sp.id);
  assert.equal(restoredOwn.giftedPhotoId, 'photo-own');
  assert.equal(restoredOwn.nonResellable, undefined);
  assert.equal(reloaded.homeDecor.travelDisplaySlots.length, 0);
  // 零花来源撤回不洗白
  const tripIdBefore = tripStack.id;
  const placeTrip = applyPlaceTravelDisplay(reloaded, tripIdBefore, t0);
  assert.equal(placeTrip.ok, true, placeTrip.reason);
  assert.equal(placeTrip.entry.nonResellable, true);
  assert.equal(placeTrip.entry.tripId, 'trip-1');
  assert.equal(placeTrip.entry.giftedPhotoId, 'photo-trip');
  const rmTrip = applyRemoveTravelDisplay(reloaded, tripIdBefore, t0);
  assert.equal(rmTrip.ok, true);
  const restoredTrip = reloaded.specialties.find((x) => x.id === tripIdBefore);
  assert.equal(restoredTrip.nonResellable, true, '零花 nonResellable 撤回后不洗白');
  assert.equal(restoredTrip.tripId, 'trip-1');
  assert.equal(restoredTrip.giftedPhotoId, 'photo-trip');

  // 荣誉展示柜互斥
  reloaded.homeDecor.honorCabinet.push({ id: sp.id, kind: 'souvenir', title: `【传世】${sp.name}` });
  const blockedHonor = applyPlaceTravelDisplay(reloaded, tripIdBefore, t0);
  assert.equal(blockedHonor.ok, false, '与荣誉展示柜互斥');
  reloaded.homeDecor.honorCabinet = [];

  // 退摊按原字段精准还原
  const returnStack = {
    id: 'inst-return', catalogId: sp.id, name: sp.name, city: sp.city, category: 'souvenir',
    charges: 1, nonResellable: false, tripId: 'trip-9', giftedPhotoId: 'photo-9', stallCategory: sp.stallCategory,
  };
  const stallState = freshState(t0);
  stallState.specialties = [returnStack];
  const rec = {
    id: 'stall-1', item: sp.name, category: sp.stallCategory, unitPrice: 30, stock: 1, unitCost: 10,
    totalCost: 10, usedPantry: 0, postedAt: t0.toISOString(), expiresAt: t0.toISOString(),
    returnItems: [{ kind: 'spec', name: sp.name, qty: 1, specId: 'inst-return', instanceId: 'inst-return', catalogId: sp.id, city: sp.city, category: 'souvenir', tripId: 'trip-9', giftedPhotoId: 'photo-9' }],
  };
  stallState.specialties = [];
  const back = returnStallUnsoldStock(stallState, rec, t0);
  assert.equal(back.returned, 1);
  const bk = stallState.specialties[0];
  assert.equal(bk.id, 'inst-return');
  assert.equal(bk.catalogId, sp.id);
  assert.equal(bk.tripId, 'trip-9');
  assert.equal(bk.giftedPhotoId, 'photo-9');

  // 5/15 件扩槽 4/5
  const ex = freshState(t0);
  const allSouvenirs = souvenirs();
  for (let i = 0; i < 4; i++) {
    ex.specialties.push({ id: `s-${i}`, catalogId: allSouvenirs[i].id, name: allSouvenirs[i].name, city: allSouvenirs[i].city, category: 'souvenir', charges: 1 });
  }
  ex.specialties.push({ id: 's-4', catalogId: allSouvenirs[0].id, name: allSouvenirs[0].name, city: allSouvenirs[0].city, category: 'souvenir', charges: 1 });
  assert.equal(collectedSouvenirCatalogIds(ex).size, 4);
  assert.equal(travelDisplaySlotInfo(ex).unlocked, 3);
  ex.specialties.push({ id: 's-5', catalogId: allSouvenirs[4].id, name: allSouvenirs[4].name, city: allSouvenirs[4].city, category: 'souvenir', charges: 1 });
  assert.equal(travelDisplaySlotInfo(ex).unlocked, 4, '满 5 件不同解锁第 4 槽');
  for (let i = 5; i < 15; i++) {
    ex.specialties.push({ id: `s-${i}`, catalogId: allSouvenirs[i].id, name: allSouvenirs[i].name, city: allSouvenirs[i].city, category: 'souvenir', charges: 1 });
  }
  assert.equal(collectedSouvenirCatalogIds(ex).size, 15);
  assert.equal(travelDisplaySlotInfo(ex).unlocked, 5, '满 15 件不同解锁第 5 槽');
  // 仅 souvenir 可上架；纯陈列中（背包无同名货）不可挂摊
  const onlyDisplay = freshState(t0);
  onlyDisplay.specialties = [{ id: 'only-1', catalogId: sp.id, name: sp.name, city: sp.city, category: 'souvenir', charges: 1 }];
  assert.equal(applyPlaceTravelDisplay(onlyDisplay, 'only-1', t0).ok, true);
  assert.equal(evaluateStallPlan(onlyDisplay, { item: sp.name, price: 30, stock: 1, freshVeg: false, category: sp.stallCategory }).ok, false, '陈列中件数移出背包禁止挂摊');
  const snack = CITY_SPECIALTIES.find((x) => x.category === 'snack');
  onlyDisplay.specialties.push({ id: 'snack-1', catalogId: snack.id, name: snack.name, city: snack.city, category: 'snack', charges: 1 });
  assert.equal(applyPlaceTravelDisplay(onlyDisplay, 'snack-1', t0).ok, false, '非 souvenir 不可上架');
});

test('判据2-C：赠礼合照（占键落盘先于生图、单趟 1 张、共锁、异步移动按 instanceId 回绑、失败可补拍、零鞋履、三模板）', async (t) => {
  const originalFetch = globalThis.fetch;
  const dirs = [];
  t.after(() => {
    globalThis.fetch = originalFetch;
    for (const d of dirs) rmSync(d, { recursive: true, force: true });
  });
  const newDir = () => {
    const d = mkdtempSync(join(tmpdir(), 'life-gift-'));
    dirs.push(d);
    return d;
  };
  const pngRes = () => new Response(JSON.stringify({ data: [{ b64_json: TINY_PNG_B64 }] }), {
    status: 200, headers: { 'Content-Type': 'application/json' },
  });

  const spWriting = souvenirs().find((s) => s.stallCategory === 'writing' && s.city === '兰州')
    ?? souvenirs().find((s) => s.stallCategory === 'writing');
  const spPhoto = souvenirs().find((s) => s.stallCategory === 'photo');
  const spCraft = souvenirs().find((s) => s.stallCategory === 'craft');
  assert.ok(spWriting && spPhoto && spCraft);

  // ---- A. 自动归途：先占键落盘再拍；单条事件；tellable；单趟最多 1 张 ----
  {
    const dir = newDir();
    const { world, host, nowRef } = makePngWorld(dir);
    const now = nowRef.t;
    writeJourney(dir, {
      phase: 'home',
      city: { id: 'lanzhou', name: '兰州' },
      lastTripId: 'trip-1',
      lastTripCities: [{ id: 'lanzhou', name: '兰州' }],
      homeAt: now.toISOString(),
    }, now);
    world.journey = readJourney(dir, now);
    world.state.specialties = [{
      id: 'inst-gift-1', catalogId: spCraft.id, name: spCraft.name, city: spCraft.city,
      category: 'souvenir', charges: 1, tripId: 'trip-1', stallCategory: spCraft.stallCategory,
    }];

    let saveBeforeFetch = false;
    let saveCalls = 0;
    const origSave = world.store.save.bind(world.store);
    world.store.save = (st) => {
      saveCalls += 1;
      if (st.lastGiftPhotoTripKey === 'trip-1' && fetchSeen === 0) saveBeforeFetch = true;
      return origSave(st);
    };
    let fetchSeen = 0;
    globalThis.fetch = async (_url, init) => {
      fetchSeen += 1;
      assert.equal(world.state.lastGiftPhotoTripKey, 'trip-1', '发起生图前必须已占键');
      assert.equal(saveBeforeFetch, true, '必须先落盘再发起生图');
      const body = JSON.parse(String(init?.body || '{}'));
      world.__lastPrompt = body.prompt || '';
      return pngRes();
    };

    const triggered = await world.maybeAutoSouvenirGiftPhoto(now);
    assert.equal(triggered, true);
    assert.equal(fetchSeen, 1);
    assert.equal(saveCalls >= 1, true);
    const photos = world.photoBook.list();
    assert.equal(photos.length, 1);
    const item = world.state.specialties.find((x) => x.id === 'inst-gift-1');
    assert.equal(item.giftedPhotoId, photos[0].id, '成功按 instanceId 回绑 giftedPhotoId');
    const evs = host.pushed.filter((e) => e.type === 'life.photo');
    assert.equal(evs.length, 1, '只推送唯一一条带图赠礼事件，不重复广播');
    assert.equal(evs[0].blobs.length, 1);
    assert.match(evs[0].text, new RegExp(`刚从${spCraft.city}回来，把带回的「.*」送给了对方并拍了赠礼合照`), evs[0].text);
    assert.equal(evs[0].text.includes('拍下生活照'), false, '关闭常规 takeLifePhoto 重复广播');
    assert.ok(world.state.tellable.some((x) => new RegExp(`刚从${spCraft.city}回来，把带回的「.*」送给了对方并拍了赠礼合照`).test(x.text)));

    // 单趟最多 1 张：再次调用不再触发
    const again = await world.maybeAutoSouvenirGiftPhoto(now);
    assert.equal(again, false);
    assert.equal(fetchSeen, 1);
    assert.equal(world.photoBook.list().length, 1);
  }

  // ---- B. 共锁 + 异步移动按 instanceId 回绑 + 失败日志可补拍 ----
  {
    const dir = newDir();
    const { world, host, nowRef } = makePngWorld(dir);
    const now = nowRef.t;
    writeJourney(dir, { phase: 'home', city: { id: 'lanzhou', name: '兰州' }, lastTripId: 'trip-2', lastTripCities: [{ id: 'lanzhou', name: '兰州' }], homeAt: now.toISOString() }, now);
    world.journey = readJourney(dir, now);
    world.state.specialties = [{
      id: 'inst-gift-2', catalogId: spWriting.id, name: spWriting.name, city: spWriting.city,
      category: 'souvenir', charges: 1, tripId: 'trip-2', stallCategory: spWriting.stallCategory,
    }];

    // 手动/自动共锁：忙时不丢键不连发
    world.photoShooting = true;
    assert.equal(await world.maybeAutoSouvenirGiftPhoto(now), false, '锁忙时不抢键');
    assert.equal(world.state.lastGiftPhotoTripKey, undefined, '锁忙不丢键');
    const manualBusy = await world.takeSouvenirGiftPhoto('inst-gift-2');
    assert.equal(manualBusy.ok, false);
    world.photoShooting = false;

    // 异步期间把实例移到陈列角，生图回来仍按 instanceId 回绑
    globalThis.fetch = async () => {
      const mv = applyPlaceTravelDisplay(world.state, 'inst-gift-2', now);
      assert.equal(mv.ok, true, mv.reason);
      return pngRes();
    };
    const okShot = await world.takeSouvenirGiftPhoto('inst-gift-2');
    assert.equal(okShot.ok, true, okShot.reason);
    const displayEntry = world.state.homeDecor.travelDisplaySlots.find((e) => e.instanceId === 'inst-gift-2');
    assert.ok(displayEntry);
    assert.equal(displayEntry.giftedPhotoId, okShot.photo.id, '移动后按 instanceId 回绑到陈列角');
    // 手动成功也占本趟键，自动不再重复拍
    assert.equal(world.state.lastGiftPhotoTripKey, 'trip-2');
  }
  {
    const dir = newDir();
    const { world, host, nowRef } = makePngWorld(dir);
    const now = nowRef.t;
    writeJourney(dir, { phase: 'home', city: { id: 'lanzhou', name: '兰州' }, lastTripId: 'trip-fail', lastTripCities: [{ id: 'lanzhou', name: '兰州' }], homeAt: now.toISOString() }, now);
    world.journey = readJourney(dir, now);
    world.state.specialties = [{
      id: 'inst-fail', catalogId: spCraft.id, name: spCraft.name, city: spCraft.city,
      category: 'souvenir', charges: 1, tripId: 'trip-fail', stallCategory: spCraft.stallCategory,
    }];
    globalThis.fetch = async () => new Response(JSON.stringify({ error: { message: 'boom' } }), { status: 500 });
    await world.maybeAutoSouvenirGiftPhoto(now);
    const failedItem = world.state.specialties.find((x) => x.id === 'inst-fail');
    assert.equal(failedItem.giftedPhotoId, undefined, '失败不写 giftedPhotoId');
    assert.equal(world.photoBook.list().length, 0);
    assert.ok(host.warnings.some((w) => /赠礼合照|warn/i.test(w)), '失败留清晰 warn 日志');
    // 面板保留补拍入口（候选存在且 lastGiftPhotoTripKey 已占→前端显示「补拍赠礼照」）
    const panel = await world.panelInvoke('home', 'snapshot');
    const cand = panel.travelDisplay.candidates.find((c) => c.instanceId === 'inst-fail');
    assert.ok(cand, '面板仍列出可补拍纪念品');
    assert.equal(cand.giftedPhotoId, '');
    // 修复网络后手动补拍成功
    globalThis.fetch = async () => pngRes();
    const retake = await world.takeSouvenirGiftPhoto('inst-fail');
    assert.equal(retake.ok, true, retake.reason);
    assert.equal(world.state.specialties.find((x) => x.id === 'inst-fail').giftedPhotoId, retake.photo.id);
  }

  // ---- C. 剥鞋履 + 三套模板 + 场景读实时主城 ----
  {
    const dir = newDir();
    const { world, host, nowRef } = makePngWorld(dir, { homeCity: '杭州' });
    const now = nowRef.t;
    world.town = { ...world.town, name: '杭州' };
    world.journey = readJourney(dir, now);
    // 写入含鞋履整套穿搭与独立鞋履条目
    world.library.upsert({
      id: 'shoe-entry', category: 'outfits', slot: 'shoes', name: '圆头小皮鞋',
      appearance: '黑色圆头小皮鞋', aliases: ['小皮鞋'], tags: ['鞋'],
    });
    const todayKey = localDateKey(now);
    world.state.currentOutfit = { hint: '运动速干装与跑鞋', dateKey: todayKey, updatedAt: now.toISOString() };

    const prompts = [];
    globalThis.fetch = async (_url, init) => {
      const body = JSON.parse(String(init?.body || '{}'));
      prompts.push(body.prompt || '');
      return pngRes();
    };

    const items = [
      { sp: spCraft, expect: 'cradling a small' },
      { sp: spWriting, expect: 'holding a delicate' },
      { sp: spPhoto, expect: 'lightly pinching the clean outer corners' },
    ];
    for (let i = 0; i < items.length; i++) {
      const { sp, expect } = items[i];
      const id = `inst-tpl-${i}`;
      world.state.specialties.push({
        id, catalogId: sp.id, name: sp.name, city: sp.city, category: 'souvenir', charges: 1,
        stallCategory: sp.stallCategory,
      });
      const r = await world.takeSouvenirGiftPhoto(id);
      assert.equal(r.ok, true, r.reason);
      const prompt = prompts[prompts.length - 1];
      assert.ok(prompt.includes(expect), `模板应命中 ${sp.stallCategory}: ${prompt.slice(0, 200)}`);
      assert.ok(prompt.includes(`from ${sp.city}`), '模板含纪念品来源城');
      assert.ok(prompt.includes(sp.name), '模板含纪念品名');
      assert.match(prompt, / indoors at home/i);
      assert.equal(/鞋|shoe/i.test(prompt), false, `提示词零鞋履：${prompt}`);
      assert.equal(prompt.includes('芦花塘'), false, '不写死旧城');
      const rec = world.photoBook.get(r.photo.id);
      assert.equal(rec.promptMeta?.sceneSnapshot?.city ?? rec.city, '杭州', '场景用当前实时主城');
      const metaPositive = rec.promptMeta?.positive || '';
      assert.equal(/鞋|shoe/i.test(metaPositive), false);
    }
    // 无鞋履穿搭同样零鞋履（干净穿搭）
    world.state.currentOutfit = { hint: '纯棉米白针织衫与亚麻长裙', dateKey: todayKey, updatedAt: now.toISOString() };
    world.state.specialties.push({
      id: 'inst-tpl-clean', catalogId: spCraft.id, name: spCraft.name, city: spCraft.city, category: 'souvenir', charges: 1,
      stallCategory: spCraft.stallCategory,
    });
    const clean = await world.takeSouvenirGiftPhoto('inst-tpl-clean');
    assert.equal(clean.ok, true, clean.reason);
    const cleanPrompt = prompts[prompts.length - 1];
    assert.equal(/鞋|shoe/i.test(cleanPrompt), false);
    // 独立鞋履条目不得出现在匹配/文本格式化里
    const assertedShoes = world.library.formatOutfitText('出门便装＋圆头小皮鞋', { excludeShoes: true });
    assert.equal(/鞋|shoe/i.test(assertedShoes), false, assertedShoes);
    const setCleaned = world.library.formatOutfitText('运动速干装与跑鞋', { excludeShoes: true });
    assert.equal(/鞋|shoe/i.test(setCleaned), false, setCleaned);
  }
});

test('判据2-D：原始 phase 硬隔离（同城 staying/异地 staying/traveling 被动全 0、无陈列行；home 恢复）', async (t) => {
  const originalFetch = globalThis.fetch;
  t.after(() => { globalThis.fetch = originalFetch; });
  const dir = mkdtempSync(join(tmpdir(), 'life-phase-'));
  try {
    const now = new Date('2026-12-17T10:00:00+08:00');
    const { world } = makePngWorld(dir, { homeCity: '兰州' });
    world.town = { ...world.town, name: '兰州' };
    const spCraft = souvenirs().find((s) => s.stallCategory === 'craft');
    const spWriting = souvenirs().find((s) => s.stallCategory === 'writing');
    const spPhoto = souvenirs().find((s) => s.stallCategory === 'photo');
    // 摆满居家家具、荣誉柜、陈列角三类
    const st = world.state;
    st.homeDecor = {
      ownedIds: ['lr_sofa_fabric', 'lr_cabinet_honor', 'bt_hamper_rattan'],
      placed: { 'living_room.furniture': 'lr_cabinet_honor', 'bathroom.furniture': 'bt_hamper_rattan' },
      honorCabinet: [{ id: 'h1', kind: 'souvenir', title: '荣誉藏品' }],
      photoWallIds: [],
      travelDisplaySlots: [
        { instanceId: 'd1', catalogId: spCraft.id, name: spCraft.name, city: spCraft.city, category: 'souvenir', charges: 1, stallCategory: 'craft' },
        { instanceId: 'd2', catalogId: spWriting.id, name: spWriting.name, city: spWriting.city, category: 'souvenir', charges: 1, stallCategory: 'writing' },
        { instanceId: 'd3', catalogId: spPhoto.id, name: spPhoto.name, city: spPhoto.city, category: 'souvenir', charges: 1, stallCategory: 'photo' },
      ],
    };
    st.specialties = [];
    st.updatedAt = new Date(now.getTime() - 3_600_000).toISOString();
    st.vitals = { food: 80, energy: 80, clean: 80, fun: 80, social: 80 };

    const hbHome = computeHomePassiveBonuses(st.homeDecor);
    assert.equal(hbHome.travelDisplayCraftBonus, 0.05);
    assert.equal(hbHome.travelDisplayWritingBonus, 0.05);
    assert.equal(hbHome.travelDisplayPhotoBonus, 0.04);
    assert.equal(hbHome.cabinetMoodBonus, 1);
    const epHome = computeEffectivePassives(st.homeDecor, [], now.getTime(), undefined, { atHome: true });
    const epAway = computeEffectivePassives(st.homeDecor, [], now.getTime(), undefined, { atHome: false });
    assert.ok(epHome.travelDisplayCraftBonus > 0 && epHome.travelDisplayWritingBonus > 0 && epHome.travelDisplayPhotoBonus > 0);
    assert.equal(epAway.travelDisplayCraftBonus, 0);
    assert.equal(epAway.travelDisplayWritingBonus, 0);
    assert.equal(epAway.travelDisplayPhotoBonus, 0);
    assert.equal(epAway.comfortTitleMoodBonus, 0);
    assert.equal(epAway.cabinetMoodBonus, 0);
    assert.equal(epAway.decayRelief, 0);
    assert.equal(epAway.moodRecoveryBonus, 0);
    assert.equal(epAway.knowledgeEfficiency, 0);
    // 随身 activeItemBuffs 不受非严格居家影响
    const buffs = [{
      buffId: 'wb_test', itemId: 'wb_test', itemName: '测试', slot: 'media_read', quality: 'good',
      appliedAtMs: now.getTime() - 1000, expiresAtMs: now.getTime() + 86_400_000,
      modifiers: { decayRelief: 0.05, knowledgeEfficiency: 0.05 }, summary: '',
    }];
    const epAwayBuff = computeEffectivePassives(st.homeDecor, buffs, now.getTime(), undefined, { atHome: false });
    assert.equal(epAwayBuff.decayRelief, 0.05);
    assert.equal(epAwayBuff.knowledgeEfficiency, 0.05);

    // 同城住宿 staying（兰州 == 主城兰州）必须不算严格居家
    const checkPhase = async (journeyObj, expectHome, label) => {
      writeJourney(dir, { city: { id: 'lanzhou', name: '兰州' }, ...journeyObj }, now);
      world.journey = readJourney(dir, now);
      const vars = world.envPromptVars();
      const snapNow = await world.panelInvoke('now', 'snapshot');
      const ep = snapNow.uiV2?.homeRooms?.mergedCaps || snapNow.effectivePassives;
      if (expectHome) {
        assert.match(vars['life.has'], /居家陈列角摆着：/, `${label}: 居家应注入陈列行`);
        assert.ok(Number(snapNow.uiV2?.homeRooms?.comfortScore ?? 0) > 0, `${label}: 居家舒适度应恢复`);
        assert.ok(snapNow.uiV2?.homeRooms?.mergedCaps?.decayRelief?.current > 0, `${label}: 居家衰减减免应恢复 ` + JSON.stringify(snapNow.uiV2?.homeRooms?.mergedCaps));
      } else {
        assert.equal(vars['life.has'].includes('居家陈列角'), false, `${label}: 非严格居家不得注入陈列行`);
        assert.equal(Number(snapNow.uiV2?.homeRooms?.comfortScore ?? 0), 0, `${label}: 居家家具舒适度应归零`);
        assert.equal(snapNow.uiV2?.homeRooms?.mergedCaps?.decayRelief?.current ?? 0, 0, `${label}: 衰减减免应归零`);
        assert.equal(snapNow.uiV2?.homeRooms?.mergedCaps?.knowledgeEfficiency?.current ?? 0, 0, `${label}: 学识效率应归零`);
      }
      return snapNow;
    };

    // 同城 staying
    await checkPhase({ phase: 'staying', updatedAt: now.toISOString() }, false, '同城 staying');
    // 异地 staying
    await checkPhase({ phase: 'staying', city: { id: 'xian', name: '西安' }, updatedAt: now.toISOString() }, false, '异地 staying');
    // traveling 夜班
    await checkPhase({ phase: 'traveling', city: { id: 'xian', name: '西安' }, leg: { toName: '成都', modeId: 'train' }, updatedAt: now.toISOString() }, false, 'traveling 夜班');
    // 回主城 home 恢复
    await checkPhase({ phase: 'home', updatedAt: now.toISOString() }, true, '回主城 home');

    // advance 硬隔离：strictHome=false 时居家家具不降耗，与空屋一致；strictHome=true 有明显减免
    const stA = freshState(now);
    stA.homeDecor = {
      ownedIds: ['lr_sofa_fabric'], placed: { 'living_room.furniture': 'lr_sofa_fabric' },
      honorCabinet: [], photoWallIds: [], travelDisplaySlots: st.homeDecor.travelDisplaySlots,
    };
    const stB = freshState(now);
    stB.homeDecor = { ownedIds: [], placed: {}, honorCabinet: [], photoWallIds: [], travelDisplaySlots: st.homeDecor.travelDisplaySlots };
    stA.vitals = { food: 80, energy: 80, clean: 80, fun: 80, social: 80 };
    stB.vitals = { food: 80, energy: 80, clean: 80, fun: 80, social: 80 };
    const later = new Date(now.getTime() + 2 * 3_600_000);
    advance(stA, later, { phase: 'home', strictHome: false });
    advance(stB, later, { phase: 'home', strictHome: false });
    assert.ok(Math.abs(stA.vitals.fun - stB.vitals.fun) < 0.2, '非严格居家时家居被动与空屋一致');
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('判据2-E：主题徽章（3 海滨/3 古都/3 海外）与 city-tags 覆盖 256 城零缺失', async (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'life-badges-'));
  const originalFetch = globalThis.fetch;
  t.after(() => { globalThis.fetch = originalFetch; rmSync(dir, { recursive: true, force: true }); });
  const now = new Date('2026-12-17T10:00:00+08:00');
  const { world } = makePngWorld(dir);
  world.journey = readJourney(dir, now);

  const all = souvenirs();
  const spCoastal = [];
  const spHistoric = [];
  const spOverseas = [];
  const used = new Set();
  for (const sp of all) {
    const tag = cityTagOf(sp.city);
    if (!tag) continue;
    if (spCoastal.length < 3 && tag.isCoastal && tag.country === 'CN' && !used.has(sp.id)) { spCoastal.push(sp); used.add(sp.id); }
    if (spHistoric.length < 3 && tag.isHistoric && tag.country === 'CN' && !used.has(sp.id)) { spHistoric.push(sp); used.add(sp.id); }
    if (spOverseas.length < 3 && tag.country !== 'CN' && !used.has(sp.id)) { spOverseas.push(sp); used.add(sp.id); }
  }
  assert.ok(spCoastal.length >= 3 && spHistoric.length >= 3 && spOverseas.length >= 3);
  const chosen = [...spCoastal, ...spHistoric, ...spOverseas];
  world.state.specialties = chosen.map((sp, i) => ({
    id: `badge-${i}`, catalogId: sp.id, name: sp.name, city: sp.city, category: 'souvenir', charges: 1,
  }));
  const snapHome = await world.panelInvoke('home', 'snapshot');
  const td = snapHome.travelDisplay;
  assert.ok(td.badges.coastal.count >= 3 && td.badges.coastal.lit === true, JSON.stringify(td.badges));
  assert.ok(td.badges.historic.count >= 3 && td.badges.historic.lit === true, JSON.stringify(td.badges));
  assert.ok(td.badges.overseas.count >= 3 && td.badges.overseas.lit === true, JSON.stringify(td.badges));

  // city-tags 256 城零缺失
  assert.equal(CITY_TAGS_COUNT, 256);
  assert.equal(Object.keys(CITY_TAGS).length, 256);
  const cityNames = new Set(CITY_SPECIALTIES.map((s) => s.city).filter((c) => c !== '通用'));
  assert.equal(cityNames.size, 256);
  for (const name of cityNames) {
    assert.ok(CITY_TAGS[name], `city-tags 缺少 ${name}`);
    assert.ok(cityTagOf(name), `cityTagOf 查不到 ${name}`);
  }
  // 跨仓比对 journey CITIES + terrainOf(c).sea
  const journeyCities = new URL('../../../2026-10-31-11-15-27/coopani-world-journey/src/geo/cities.ts', import.meta.url);
  if (existsSync(journeyCities)) {
    const mod = await import(pathToFileURL(fileURLToPath(journeyCities)).href);
    assert.equal(mod.CITIES.length, 256);
    for (const c of mod.CITIES) {
      const info = CITY_TAGS[c.name];
      assert.ok(info, `跨仓缺失 ${c.name}`);
      assert.equal(info.id, c.id, `${c.name} id`);
      assert.equal(info.country, c.country, `${c.name} country`);
      assert.deepEqual(info.tags, [...c.tags], `${c.name} tags`);
      assert.equal(info.isCoastal, Boolean(mod.terrainOf(c).sea), `${c.name} isCoastal 必须复用 terrainOf(c).sea`);
      assert.equal(info.isHistoric, c.tags.includes('古都') || c.tags.includes('古城'), `${c.name} isHistoric`);
    }
  }
  // 复查：不靠子串猜测海滨（海河/洱海/云海等非海）
  assert.equal(cityTagOf('天津').isCoastal, true, '天津 sea 由 terrainOf 判定（含海河但属沿海）');
  assert.equal(cityTagOf('兰州').isCoastal, false);
});
