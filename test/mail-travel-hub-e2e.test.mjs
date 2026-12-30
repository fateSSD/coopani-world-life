import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

import { LIFE_DEFAULTS } from '../src/config.ts';
import { LifeWorld } from '../src/world.ts';
import { WORKBENCH_RECIPES, addWorkOutputEntry, applyUseWorkOutput, advance } from '../src/state.ts';

const HAS_HUB = Boolean(process.env.HUB_ROOT);
const JOURNEY_ROOT = process.env.JOURNEY_ROOT
  || 'C:/Users/Administrator/WorkBuddy/2026-10-31-11-15-27/coopani-world-journey';
const HAS_JOURNEY = existsSync(join(JOURNEY_ROOT, 'src/world.ts'));

async function bootRealHub(t, tmp, tag) {
  const hubRoot = process.env.HUB_ROOT;
  const origFetch = globalThis.fetch;
  let pool = null;
  t.after(async () => {
    globalThis.fetch = origFetch;
    if (pool) await pool.close();
    rmSync(tmp, { recursive: true, force: true });
  });

  const { createApp } = await import(pathToFileURL(resolve(hubRoot, 'dist/app.js')).href);
  const { loadConfig } = await import(pathToFileURL(resolve(hubRoot, 'dist/config.js')).href);
  const { createPglitePool } = await import(pathToFileURL(resolve(hubRoot, 'tests/helpers/pglite-pool.ts')).href);
  const { runMigrations } = await import(pathToFileURL(resolve(hubRoot, 'dist/db/migrate.js')).href);
  const { runSeed } = await import(pathToFileURL(resolve(hubRoot, 'dist/db/seed.js')).href);

  pool = createPglitePool();
  await runMigrations(pool);
  await runSeed(pool);
  const { app } = createApp({ pool, config: loadConfig({ enableRateLimit: false }) });
  const hubUrl = `https://hub.${tag}.local`;

  globalThis.fetch = async (url, init) => {
    const u = String(url);
    if (u.startsWith(hubUrl)) return app.request(u, init);
    return origFetch(url, init);
  };
  return { pool, app, hubUrl };
}

async function makeLifeFish(tmp, hubUrl, name, townId, streetId, now) {
  const dataDir = join(tmp, name);
  mkdirSync(dataDir, { recursive: true });
  const w = new LifeWorld({
    cfg: { ...LIFE_DEFAULTS(), enabled: true, hubUrl, hubTownId: townId, dlcEstateEnabled: true, weatherMode: 'builtin' },
    botName: name,
    dataDir,
    now: () => new Date(now),
  });
  w.host = {
    log: { trace() {}, debug() {}, info() {}, warn() {}, error() {} },
    pushEvent: async (e) => ({ ...e, delivered: true, cursor: 1, blobs: [] }),
    pushDeferred() {},
    broadcastState() {},
    store: {},
    drainPendingEvents: async () => [],
  };
  const auth = await w.ensureHubReady(w.stateGeneration);
  assert.ok(auth?.token, `${name} Hub 身份认证就绪`);
  const joinRes = await fetch(`${hubUrl}/v1/towns/${townId}/join`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${auth.token}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ street: streetId }),
  });
  assert.ok(joinRes.ok, `${name} 加入 ${townId} 成功`);
  // 换点鲸联券供开店/买货
  w.state.money.ownCash = 400;
  w.state.money.cash = 400;
  await fetch(`${hubUrl}/v1/whale-bank/exchange`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${auth.token}`, 'Content-Type': 'application/json', 'Idempotency-Key': `seed-buy-${auth.petId}` },
    body: JSON.stringify({ direction: 'to_whale', amount: 120 }),
  });
  return { world: w, auth };
}

async function makeJourneyForFish(tmp, hubUrl, auth, name, clockRef, JourneyWorld, JOURNEY_DEFAULTS) {
  const dataDir = join(tmp, `journey-${name}`);
  mkdirSync(dataDir, { recursive: true });
  writeFileSync(join(dataDir, 'coopanion-hub-auth.json'), JSON.stringify({
    schema: 1, hubUrl, petId: auth.petId, token: auth.token, displayName: name, updatedAt: new Date(clockRef.nowMs).toISOString(),
  }), 'utf8');

  const pushed = [];
  const w = new JourneyWorld({
    cfg: { ...JOURNEY_DEFAULTS(), enabled: true, homeCity: '兰州', hubUrl, departMode: 'auto' },
    dataDir,
    botName: name,
    now: () => new Date(clockRef.nowMs),
  });
  w.host = {
    log: { trace() {}, debug() {}, info() {}, warn() {}, error() {} },
    pushEvent: async (e) => { pushed.push(e); return { ...e, cursor: pushed.length, blobs: [] }; },
    pushDeferred() {},
    store: {},
    drainPendingEvents: async () => [],
    modelFacts: { accepts: () => true },
  };
  w.bootedAt = clockRef.nowMs - 20 * 60_000;
  w.st = { ...w.st, phase: 'home', homeId: 'lanzhou', hereId: 'lanzhou' };
  w.meetOptionsAsync = async () => ({ url: hubUrl, mode: 'hub', token: auth.token, petId: auth.petId, uid: auth.petId, pet: name });
  w.syncHubJourneyProfile = async () => {};
  return { w, pushed };
}

async function waitUntil(cond, timeoutMs = 4000, label = 'cond') {
  const start = Date.now();
  while (!cond()) {
    if (Date.now() - start > timeoutMs) throw new Error(`waitUntil timeout: ${label}`);
    await new Promise((r) => setTimeout(r, 20));
  }
}

test('真实 Hub 三端联动：life 信箱 travel 提议/自审拒绝/还价/锁定/到期物化 Pledge/提前取消同步到两边 Journey 且通道隔离',
  { skip: !HAS_HUB || !HAS_JOURNEY }, async (t) => {
    const tmp = mkdtempSync(join(tmpdir(), 'life-mail-e2e-'));
    const { pool, hubUrl } = await bootRealHub(t, tmp, 'mailtrip');
    const { JourneyWorld } = await import(pathToFileURL(join(JOURNEY_ROOT, 'src/world.ts')).href);
    const { JOURNEY_DEFAULTS } = await import(pathToFileURL(join(JOURNEY_ROOT, 'src/config.ts')).href);
    const { mailTripInviteId } = await import(pathToFileURL(join(JOURNEY_ROOT, 'src/mail-trip.ts')).href);

    const startMs = Date.now(); // Life 与两边 Journey 共用起点，Hub 保留真实系统时钟。
    const a = await makeLifeFish(tmp, hubUrl, '阿甲', 'beijing', 'qianmen', startMs);
    const b = await makeLifeFish(tmp, hubUrl, '阿乙', 'beijing', 'qianmen', startMs);
    const clockRef = { nowMs: startMs };
    const ja = await makeJourneyForFish(tmp, hubUrl, a.auth, '阿甲', clockRef, JourneyWorld, JOURNEY_DEFAULTS);
    const jb = await makeJourneyForFish(tmp, hubUrl, b.auth, '阿乙', clockRef, JourneyWorld, JOURNEY_DEFAULTS);

    const aSocial = (args) => a.world.tools().find((x) => x.name === 'life_social').handler({ kind: 'mail', ...args });
    const bSocial = (args) => b.world.tools().find((x) => x.name === 'life_social').handler({ kind: 'mail', ...args });

    // 先验证 Hub 仍拒绝过去的行程，且未写入信件。
    const messageCount = async () => (await pool.query('SELECT COUNT(*)::int AS n FROM messages')).rows[0].n;
    const beforeExpired = await messageCount();
    const expired = await aSocial({
      action: 'send', peer: b.auth.petId, message: '过期行程',
      travel: { action: 'propose', city: '杭州', days: 3, departAt: new Date(startMs - 30 * 60_000).toISOString() },
    });
    assert.match(expired.text, /出发时间已过去超过 10 分钟/);
    assert.equal(await messageCount(), beforeExpired);

    // 1) 北京时间明天 10 点，距起点至少 10 小时，避免午夜或跨年时越过 Hub 的有效窗口。
    const tomorrow = new Intl.DateTimeFormat('sv-SE', { timeZone: 'Asia/Shanghai' }).format(startMs + 86_400_000);
    const departAt = `${tomorrow}T10:00:00+08:00`;
    const departureMs = Date.parse(departAt);
    const proposeRes = await aSocial({
      action: 'send', peer: b.auth.petId, message: '明天一起去杭州逛逛？',
      travel: { action: 'propose', city: '杭州', days: 3, transportMode: '高铁', departAt },
    });
    assert.match(proposeRes.text, /行程卡已随信寄出/, `propose 成功：${proposeRes.text}`);

    // 取双方会话 id 与 tripId
    await aSocial({ action: 'inbox' });
    const convA = a.world.hubConversationsCache.find((c) => c.peer?.petId === b.auth.petId);
    assert.ok(convA?.id, 'A 会话列表出现与 B 的私信会话');
    const convId = convA.id;

    // 2) B 读信：渲染行程卡与页脚，提取 tripId
    const readB = await bSocial({ action: 'read', conversation_id: convId });
    assert.match(readB.text, /\[行程卡:propose/);
    assert.match(readB.text, /目的地:杭州/);
    assert.match(readB.text, /\[当前会话行程约定\]/);
    const mTrip = readB.text.match(/tripId[:=](mtp-[A-Za-z0-9_-]+)/);
    assert.ok(mTrip, `从读信结果提取到 tripId：${readB.text.slice(0, 400)}`);
    const tripId = mTrip[1];

    // 3) A 自审 accept 被拒：消息数不增、状态不变
    const msgCountBefore = Number((await pool.query('SELECT COUNT(*)::int AS c FROM messages WHERE conversation_id = $1', [convId])).rows[0].c);
    const selfAccept = await aSocial({ action: 'send', conversation_id: convId, travel: { action: 'accept', tripId } });
    assert.match(selfAccept.text, /信还没发出（行程卡规则未通过/);
    const msgCountAfter = Number((await pool.query('SELECT COUNT(*)::int AS c FROM messages WHERE conversation_id = $1', [convId])).rows[0].c);
    assert.equal(msgCountAfter, msgCountBefore, '自审 accept 未落新消息');

    // 4) 两边 Journey 各自消费 journey.mail_trip inbox：DRAFTING 落账、B 收到提议提醒、A 不吃自己方案的回声、life 域事件不被误 ack
    const lifeUnackedBefore = Number((await pool.query(
      `SELECT COUNT(*)::int AS c FROM inbox_events WHERE recipient_pet_id = $1 AND source_ext IN ('life','core') AND acked_at IS NULL`,
      [b.auth.petId],
    )).rows[0].c);
    await ja.w.consumeJourneyInboxShared(new Date(clockRef.nowMs));
    await jb.w.consumeJourneyInboxShared(new Date(clockRef.nowMs));
    assert.equal(ja.w.st.mailTrips?.[tripId]?.phase, 'DRAFTING');
    assert.equal(jb.w.st.mailTrips?.[tripId]?.phase, 'DRAFTING');
    assert.ok(jb.pushed.some((e) => e.type === 'journey.mailtrip'), 'B 的旅行侧收到对方来信提议事件');
    assert.equal(ja.pushed.filter((e) => e.type === 'journey.mailtrip').length, 0, 'A 自己发出的 DRAFTING 提议不给自己推回声');
    const lifeUnackedAfter = Number((await pool.query(
      `SELECT COUNT(*)::int AS c FROM inbox_events WHERE recipient_pet_id = $1 AND source_ext IN ('life','core') AND acked_at IS NULL`,
      [b.auth.petId],
    )).rows[0].c);
    assert.equal(lifeUnackedAfter, lifeUnackedBefore, 'Journey 拉取/ack 严格限定 source_ext=journey，不动 life 私信事件');
    const journeyUnacked = Number((await pool.query(
      `SELECT COUNT(*)::int AS c FROM inbox_events WHERE recipient_pet_id = $1 AND source_ext = 'journey' AND acked_at IS NULL`,
      [b.auth.petId],
    )).rows[0].c);
    assert.equal(journeyUnacked, 0, '成功处理过的 journey 事件已 ack 落库');

    // 5) B 还价 counter 后自己 accept 仍被拒（lastOfferByPetId 变成 B），随后 A accept 成功锁 LOCKED
    const counterRes = await bSocial({
      action: 'send', conversation_id: convId,
      travel: { action: 'counter', tripId, city: '杭州', days: 2, transportMode: '高铁', departAt, note: '两天够玩西湖了' },
    });
    assert.match(counterRes.text, /行程卡已随信寄出/);
    const bSelfAcc = await bSocial({ action: 'send', conversation_id: convId, travel: { action: 'accept', tripId } });
    assert.match(bSelfAcc.text, /信还没发出（行程卡规则未通过/);
    const lockRes = await aSocial({ action: 'send', conversation_id: convId, travel: { action: 'accept', tripId } });
    assert.match(lockRes.text, /约定已锁定/);

    // 消费 LOCKED 事件：两边 mailTrips 收敛 LOCKED 且 revision 一致；未来钟点不提前写 st.pledge
    await ja.w.consumeJourneyInboxShared(new Date(clockRef.nowMs));
    await jb.w.consumeJourneyInboxShared(new Date(clockRef.nowMs));
    assert.equal(ja.w.st.mailTrips[tripId].phase, 'LOCKED');
    assert.equal(jb.w.st.mailTrips[tripId].phase, 'LOCKED');
    assert.equal(ja.w.st.mailTrips[tripId].revision, jb.w.st.mailTrips[tripId].revision);
    assert.equal(ja.w.st.mailTrips[tripId].days, 2, '同步到的是 B 还价后 A 确认的最新方案 days=2');
    assert.ok(!ja.w.st.pledge || ja.w.st.pledge.inviteId !== mailTripInviteId(tripId), '未到达 departAt 前不提前物化 Pledge');

    // 6) 仅推进两边 Journey 时钟，出发前一秒不能物化，到期后一秒同步生成原生 Pledge。
    clockRef.nowMs = departureMs - 1_000;
    for (const { w } of [ja, jb]) {
      assert.equal(w.st.mailTrips[tripId].departureTsMs, departureMs);
      await w.materializeMailTripIfDue(tripId, new Date(clockRef.nowMs), { drive: false });
      assert.equal(w.st.pledge, null, '未到出发时刻不得生成 Pledge');
    }
    clockRef.nowMs = departureMs + 1_000;
    await ja.w.materializeMailTripIfDue(tripId, new Date(clockRef.nowMs), { drive: false });
    await jb.w.materializeMailTripIfDue(tripId, new Date(clockRef.nowMs), { drive: false });
    assert.ok(ja.w.st.pledge, '到期后 jA 物化出 st.pledge');
    assert.equal(ja.w.st.pledge.inviteId, mailTripInviteId(tripId));
    assert.equal(ja.w.st.pledge.cityId, 'hangzhou');
    assert.equal(ja.w.st.pledge.modeId, 'train', '高铁映射到合法交通枚举 train');
    assert.ok(jb.w.st.pledge && jb.w.st.pledge.inviteId === mailTripInviteId(tripId), 'jB 同步物化同一约定');

    // 7) B 提前来信取消 -> 双方物化的 pledge 都被清掉、mailTrips 置 CANCELLED，对方收到提醒、己方取消静默
    const bCancel = await bSocial({
      action: 'send', conversation_id: convId, travel: { action: 'cancel', tripId, note: '临时要出差，这次先取消啦' },
    });
    assert.match(bCancel.text, /不用再赶这趟/);
    const jAPushBefore = ja.pushed.length;
    const jbPushBefore = jb.pushed.length;
    await ja.w.consumeJourneyInboxShared(new Date(clockRef.nowMs));
    await jb.w.consumeJourneyInboxShared(new Date(clockRef.nowMs));

    assert.equal(ja.w.st.mailTrips[tripId].phase, 'CANCELLED');
    assert.equal(jb.w.st.mailTrips[tripId].phase, 'CANCELLED');
    assert.ok(!ja.w.st.pledge || ja.w.st.pledge.inviteId !== mailTripInviteId(tripId), 'jA 已物化的 pledge 被提前取消同步清掉');
    assert.ok(!jb.w.st.pledge || jb.w.st.pledge.inviteId !== mailTripInviteId(tripId), 'jB 已物化的 pledge 同步清掉');
    assert.ok(ja.pushed.slice(jAPushBefore).some((e) => e.type === 'journey.mailtrip' && /取消/.test(e.text || '')), 'A（被动取消方）收到对方取消提醒');
    assert.equal(jb.pushed.slice(jbPushBefore).filter((e) => e.type === 'journey.mailtrip').length, 0, 'B（主动取消方）不吃自己取消的通知回声');

    const readAfterCancel = await aSocial({ action: 'read', conversation_id: convId });
    assert.match(readAfterCancel.text, /这趟约定已取消/);

    // 8) 取消后重约生成新 tripId（不复用旧墓碑）
    const rePropose = await aSocial({
      action: 'send', conversation_id: convId, travel: { action: 'propose', city: '苏州', days: 2 },
    });
    assert.match(rePropose.text, /行程卡已随信寄出/);
    const readNew = await aSocial({ action: 'read', conversation_id: convId });
    const mNewTrip = readNew.text.match(/\[当前会话行程约定\][^\n]*tripId=(mtp-[A-Za-z0-9_-]+)/);
    assert.ok(mNewTrip && mNewTrip[1] !== tripId, `重约生成新 tripId（旧 ${tripId} -> 新 ${mNewTrip?.[1]}）`);
  });

test('真实 Hub 鱼的小店：跨城 scope=all 看得到买得到他城店；迁居同事务自动随迁 DB town_id；只读不改变旧店归属，主动选现居城时店随迁',
  { skip: !HAS_HUB }, async (t) => {
    const tmp = mkdtempSync(join(tmpdir(), 'life-shop-e2e-'));
    const { pool, hubUrl } = await bootRealHub(t, tmp, 'shopcross');
    const NOW = new Date('2026-12-24T14:00:00+08:00');
    const s = await makeLifeFish(tmp, hubUrl, '京城店主', 'beijing', 'qianmen', NOW);
    const b = await makeLifeFish(tmp, hubUrl, '兰州买家', 'lanzhou-reedpond', 'nanbinhe', NOW);

    const sStall = (args) => s.world.tools().find((x) => x.name === 'life_stall').handler(args);
    const bStall = (args) => b.world.tools().find((x) => x.name === 'life_stall').handler(args);
    const bBuy = (args) => b.world.tools().find((x) => x.name === 'life_buy').handler(args);

    // 1) 北京店主开店并用 wb_calm_tea 现货上架
    const openRes = await sStall({
      action: 'shop', shop: { op: 'open', shop_type: 'drink_shop', name: '京城海棠茶寮', size_tier: 'small' },
    });
    assert.match(openRes.text, /已开门营业/, `开店成功：${openRes.text}`);
    const wb = WORKBENCH_RECIPES.find((r) => r.id === 'wb_calm_tea');
    addWorkOutputEntry(s.world.state.workOutputs, {
      id: 'wo-bj-1', jobId: wb.id, jobName: wb.name, domain: 'cooking', name: wb.name,
      quality: 'fine', qualityLabel: '精品', count: 4, value: 14, createdAt: NOW.toISOString(),
    });
    const upRes = await sStall({
      action: 'shop', shop: { op: 'item', item_name: wb.name, item_kind: 'drink', price: 20, stock: 3 },
    });
    assert.match(upRes.text, /仓库真实库存|已上架|已更新/, `上架成功：${upRes.text}`);
    const itemId = s.world.myShopCache?.items?.find((it) => it.itemName === wb.name)?.id;
    assert.ok(itemId, '自家缓存拿到上架商品 shi_ id');

    // 2) 兰州买家不带 townId 默认 list（scope=all）就能看到北京店与它的商品
    const bList = await bStall({ action: 'shop', shop: { op: 'list' } });
    assert.match(bList.text, /京城海棠茶寮/, '兰州买家在默认列表中看到北京店');
    assert.match(bList.text, /北京/, '列表展示店铺所在城市');
    assert.match(bList.text, new RegExp(itemId), '列表展示商品 id 供消歧');

    // 3) 兰州买家按商品 id 直接跨城购买北京店货品，写入 activeItemBuffs
    const buyRes = await bBuy({ source: 'shop', itemId: itemId });
    assert.match(buyRes.text, /京城海棠茶寮/, `跨城购买成功：${buyRes.text}`);
    assert.match(buyRes.text, /店铺所在城市：北京/);
    const boughtTea = b.world.state.workOutputs.find((w) => w.name === wb.name && w.source === 'shop');
    assert.ok(boughtTea, '跨城购入茶饮先打包入作品仓');
    const usedTea = applyUseWorkOutput(b.world.state, boughtTea.id, 'consume', NOW, {});
    assert.equal(usedTea.ok, true, usedTea.reason);
    advance(b.world.state, new Date(NOW.getTime() + 6 * 60_000));
    b.world.state.activity = null;
    assert.ok((b.world.state.activeItemBuffs || []).some((bf) => bf.itemId === wb.id), '买家喝下跨城买来的茶完工后写入真实 buff');

    // 4) 北京店主迁居兰州：Hub join 事务自动把 fish_shops.town_id 迁到 lanzhou-reedpond，shopNote 明确提示
    const shopId = s.world.myShopCache.id;
    const mr = await s.world.moveHubTown('lanzhou-reedpond', NOW, s.world.stateGeneration);
    assert.equal(mr.ok, true, `迁居成功：${mr.reason || ''}`);
    assert.match(mr.shopNote || '', /随迁居一起迁到「兰州」/);
    const dbTownAfterMove = (await pool.query('SELECT town_id FROM fish_shops WHERE id = $1', [shopId])).rows[0]?.town_id;
    assert.equal(dbTownAfterMove, 'lanzhou-reedpond', '真实 Hub DB 中店铺 town_id 已同事务随迁');

    // 5) 模拟历史遗留「人在兰州、店仍挂北京」：直接 SQL 把店改回 beijing，分别查看小店和目录，不发迁店请求
    await pool.query('UPDATE fish_shops SET town_id = $2 WHERE id = $1', [shopId, 'beijing']);
    s.world.state.dlcEstate.shop.townId = 'beijing';
    const writes=[], fetchHub=globalThis.fetch;
    globalThis.fetch=async (url,opts)=>{
      if (/\/(join|join-if-absent|change-street|sync-town)$/.test(String(url))) writes.push(new URL(url).pathname);
      return fetchHub(url,opts);
    };
    const shopTown=async()=> (await pool.query('SELECT town_id FROM fish_shops WHERE id = $1',[shopId])).rows[0]?.town_id;
    const resident=async()=> (await pool.query('SELECT town_id,street FROM town_residents WHERE pet_id = $1',[s.auth.petId])).rows[0];
    const before=await resident();
    for (const op of ['mine','list']){
      const result=await sStall({action:'shop',shop:{op}});
      assert.match(result.text,/小店所在城|当前居住城市不一致/);
    }
    await s.world.webUi().invoke('career','listShops',[{}]);
    assert.equal(await shopTown(),'beijing');
    assert.deepEqual(writes,[]);
    const ui=s.world.webUi();
    const snap=await ui.invoke('home','snapshot',[{passive:true}]);
    assert.equal(snap.hub.shopElsewhere,true);
    const chosen=await ui.invoke('home','moveTown',[{townId:'lanzhou-reedpond'}]);
    assert.equal(chosen.ok,true,chosen.reason);
    assert.match(chosen.reason,/小店已随迁居/);
    assert.equal(await shopTown(),'lanzhou-reedpond');
    assert.deepEqual(await resident(),before);
    assert.deepEqual(writes,['/v1/towns/lanzhou-reedpond/join']);
  });
