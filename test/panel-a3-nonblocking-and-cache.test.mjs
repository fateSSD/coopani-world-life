import test from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { LifeWorld } from '../src/world.ts';
import { LIFE_DEFAULTS } from '../src/config.ts';
import { HUB_AUTH_FILENAME } from '../src/hub-client.ts';

function sleep(ms) {
  return new Promise((r) => setTimeout(r, ms));
}

function makeSilentHost() {
  return {
    log: { trace() {}, debug() {}, info() {}, warn() {}, error() {} },
    pushEvent: async (e) => e,
    pushDeferred() {},
    store: {},
    drainPendingEvents: async () => [],
  };
}

function writeSeedAuth(dir, hubUrl, petId = 'pet-a3', token = 'tok-a3', displayName = '测试鱼') {
  writeFileSync(
    join(dir, HUB_AUTH_FILENAME),
    JSON.stringify({
      schema: 1,
      entries: {
        [hubUrl]: {
          schema: 1,
          hubUrl,
          petId,
          token,
          displayName,
          avatarTag: '',
          updatedAt: new Date().toISOString(),
        },
      },
    }),
    'utf8',
  );
}

async function startMockHub(handler) {
  const server = createServer((req, res) => {
    let body = '';
    req.on('data', (c) => { body += c.toString('utf8'); });
    req.on('end', async () => {
      try {
        await handler(req, res, body);
      } catch (err) {
        if (!res.headersSent) {
          res.writeHead(500, { 'content-type': 'application/json' });
          res.end(JSON.stringify({ ok: false, error: { code: 'MOCK_ERR', message: String(err) } }));
        }
      }
    });
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const addr = server.address();
  const url = `http://127.0.0.1:${addr.port}`;
  return {
    url,
    close: () => new Promise((resolve) => server.close(() => resolve())),
  };
}

function jsonOk(res, data, extraHeaders = {}) {
  res.writeHead(200, { 'content-type': 'application/json', ...extraHeaders });
  res.end(JSON.stringify({ ok: true, data }));
}

function sampleTownData(townId = 'lanzhou-reedpond', townName = '兰州') {
  return {
    id: townId,
    name: townName,
    origin: 'official',
    notice: '今日芦花塘微风正好',
    streets: [{ id: 'st-1', name: '芦花街', desc: '河边老街', mods: { work: 0, study: 0, rest: 0, fit: 0 } }],
    buffs: {},
    shipping: {},
    rules: {},
    metaVersion: 1,
  };
}

function sampleShop(id = 'shop-1', name = '芦花小铺') {
  return {
    id,
    ownerPetId: 'pet-other',
    ownerName: '邻家鱼',
    townId: 'lanzhou-reedpond',
    townName: '兰州',
    name,
    bizType: 'grocery',
    size: 'small',
    status: 'open',
    starRating: 4.5,
    items: [
      { id: 'it-1', itemName: '手工挂面', unitPrice: 12, stock: 5, kind: 'food' },
    ],
  };
}

test('A3-1: now / home / growth / mail / career / market 默认 snapshot 瞬开非阻塞 + 单飞去重 + 消除 career 二次重拉 shops', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'life-a3-nonblock-'));
  const hits = [];
  const delayMs = 700;
  const mock = await startMockHub(async (req, res) => {
    const u = new URL(req.url, 'http://127.0.0.1');
    const p = u.pathname + u.search;
    hits.push(`${req.method} ${p}`);
    await sleep(delayMs);

    if (u.pathname.endsWith('/me') || u.pathname === '/v1/residence') {
      townHits += 1;
      return jsonOk(res, {
        petId: 'pet-a3', displayName: '测试鱼',
        residence: { townId: 'lanzhou-reedpond', townName: '兰州', street: 'st-1', streetName: '芦花街' },
        townId: 'lanzhou-reedpond', townName: '兰州', street: 'st-1', streetName: '芦花街',
      });
    }
    if (u.pathname === '/v1/towns') {
      return jsonOk(res, {
        towns: [{ id: 'lanzhou-reedpond', name: '兰州', townInstanceId: 'inst-1', residentsCount: 2 }],
      });
    }
    if (u.pathname === '/v1/towns/lanzhou-reedpond') {
      return jsonOk(res, { town: sampleTownData() });
    }
    if (u.pathname === '/v1/catalog/snapshot') {
      return jsonOk(res, { version: 1, items: [], jobs: [] });
    }
    if (u.pathname === '/v1/market/listings') {
      return jsonOk(res, {
        listings: [{
          id: 'lst-1', makerPetId: 'pet-other', makerName: '邻家鱼', itemName: '烤鱼干',
          price: 18, stock: 3, payCurrency: 'whale', townId: 'lanzhou-reedpond',
        }],
      });
    }
    if (u.pathname === '/v1/market/errands') {
      return jsonOk(res, { errands: [] });
    }
    if (u.pathname === '/v1/market/orders') {
      return jsonOk(res, { orders: [] });
    }
    if (u.pathname === '/v1/inbox') {
      return jsonOk(res, { events: [], nextAfterId: 0 });
    }
    if (u.pathname === '/v1/social/conversations') {
      return jsonOk(res, {
        conversations: [{
          id: 'conv-1', kind: 'dm', title: '邻家鱼',
          peer: { petId: 'pet-other', displayName: '邻家鱼', avatarTag: '' },
          lastReadMsgId: 0, unreadCount: 1,
          lastMessage: { id: 1, senderPetId: 'pet-other', body: '来喝茶呀', createdAt: new Date().toISOString() },
        }],
      });
    }
    if (u.pathname === '/v1/towns/lanzhou-reedpond/residents') {
      return jsonOk(res, { residents: [{ petId: 'pet-other', displayName: '邻家鱼', avatarTag: '', street: 'st-1', lastActiveAt: new Date().toISOString() }] });
    }
    if (u.pathname === '/v1/shops') {
      return jsonOk(res, { shops: [sampleShop()], total: 1, scope: 'all', towns: [{ townId: 'lanzhou-reedpond', townName: '兰州', count: 1 }] }, { etag: '"shops-v1"' });
    }
    if (u.pathname === '/v1/shops/gigs') {
      return jsonOk(res, { gigs: [] });
    }
    if (u.pathname === '/v1/bank/me' || u.pathname === '/v1/bank/barometer') {
      return jsonOk(res, { balance: 100, barometer: { status: 'normal', rate: 10, updatedAt: new Date().toISOString() } });
    }
    return jsonOk(res, {});
  });

  try {
    writeSeedAuth(dir, mock.url);
    const world = new LifeWorld({
      cfg: { ...LIFE_DEFAULTS(), enabled: true, hubUrl: mock.url, hubTownId: 'lanzhou-reedpond', weatherMode: 'builtin' },
      dataDir: dir,
      botName: '测试鱼',
    });
    // 手动预置基本登录态后跳过 start() 里的同步首刷，直接测试所有面板 snapshot 入口
    world.host = makeSilentHost();
    world.hubAuth = { schema: 1, hubUrl: mock.url, petId: 'pet-a3', token: 'tok-a3', displayName: '测试鱼', avatarTag: '', updatedAt: new Date().toISOString() };
    world.marketCurrency = 'whale';
    world.lastTownFetchMs = 0;
    world.lastBulletinFetchMs = 0;
    world.lastShopsFetchMs = 0;

    const kBefore = (await world.panelInvoke('career', 'snapshot', [{ passive: true, workOnly: true }]))?.workKey;

    for (const p of ['now', 'home', 'growth', 'mail', 'career', 'market']) {
      const t0 = Date.now();
      const snap = await world.panelInvoke(p, 'snapshot', []);
      const elapsed = Date.now() - t0;
      assert.ok(snap && typeof snap === 'object', `${p} 应返回有效快照对象`);
      assert.ok(elapsed < 350, `${p} 默认 snapshot 必须瞬开非阻塞，实耗时 ${elapsed}ms（慢网络为 ${delayMs}ms）`);
    }

    // 等待后台单飞刷新完成后，缓存已自动回填且被动刷新指纹 workKey 发生变化
    await sleep(delayMs * 2 + 300);
    const kAfter = (await world.panelInvoke('career', 'snapshot', [{ passive: true, workOnly: true }]))?.workKey;
    assert.notEqual(kBefore, kAfter, '后台异步刷新完成后 workKey 必须变化驱动静默更新');

    const passiveCareer = await world.panelInvoke('career', 'snapshot', [{ passive: true }]);
    assert.equal(passiveCareer.townShops.length, 1, '后台刷新完成后 townShops 缓存已回填');
    assert.equal(passiveCareer.townShops[0].name, '芦花小铺');

    // 验证 career/growth 并发触发时 /v1/shops?scope=all 只拉 1 次（无重复同步重拉）
    const shopsAllHits = hits.filter((h) => h.startsWith('GET /v1/shops') && h.includes('scope=all'));
    assert.equal(shopsAllHits.length, 1, `单飞去重且消除 career 二次重拉，scope=all 应仅 1 次，实得 ${shopsAllHits.length}: ${JSON.stringify(shopsAllHits)}`);

    await world.stop();
  } finally {
    await mock.close();
    rmSync(dir, { recursive: true, force: true });
  }
});

test('A3-2: refreshTownMarket 8 路独立落缓存，单路挂起 2.5s 不阻塞其余 7 路立即落缓存', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'life-a3-decoupled-'));
  let releaseSlowResidents;
  const slowResidentsGate = new Promise((resolve) => { releaseSlowResidents = resolve; });

  const mock = await startMockHub(async (req, res) => {
    const u = new URL(req.url, 'http://127.0.0.1');
    if (u.pathname === '/v1/towns/lanzhou-reedpond/residents') {
      await slowResidentsGate;
      return jsonOk(res, { residents: [{ petId: 'pet-slow', displayName: '慢鱼', avatarTag: '', street: 'st-1', lastActiveAt: new Date().toISOString() }] });
    }
    if (u.pathname === '/v1/market/listings') {
      return jsonOk(res, {
        listings: [{
          id: 'lst-fast', makerPetId: 'pet-other', makerName: '快鱼', itemName: '鲜花饼',
          price: 15, stock: 2, payCurrency: 'whale', townId: 'lanzhou-reedpond',
        }],
      });
    }
    if (u.pathname === '/v1/market/errands') return jsonOk(res, { errands: [] });
    if (u.pathname === '/v1/market/orders') return jsonOk(res, { orders: [] });
    if (u.pathname === '/v1/inbox') return jsonOk(res, { events: [], nextAfterId: 0 });
    if (u.pathname === '/v1/social/conversations') {
      return jsonOk(res, {
        conversations: [{
          id: 'conv-fast', kind: 'dm', title: '快鱼',
          peer: { petId: 'pet-other', displayName: '快鱼', avatarTag: '' },
          lastReadMsgId: 0, unreadCount: 2,
          lastMessage: { id: 9, senderPetId: 'pet-other', body: '刚出炉', createdAt: new Date().toISOString() },
        }],
      });
    }
    if (u.pathname === '/v1/shops') {
      return jsonOk(res, { shops: [sampleShop('shop-fast', '快步小店')], total: 1, scope: 'all', towns: [] }, { etag: '"fast-1"' });
    }
    if (u.pathname === '/v1/shops/gigs') return jsonOk(res, { gigs: [] });
    return jsonOk(res, {});
  });

  try {
    writeSeedAuth(dir, mock.url);
    const world = new LifeWorld({
      cfg: { ...LIFE_DEFAULTS(), enabled: true, hubUrl: mock.url, hubTownId: 'lanzhou-reedpond', weatherMode: 'builtin' },
      dataDir: dir,
      botName: '测试鱼',
    });
    world.host = makeSilentHost();
    world.hubAuth = { schema: 1, hubUrl: mock.url, petId: 'pet-a3', token: 'tok-a3', displayName: '测试鱼', avatarTag: '', updatedAt: new Date().toISOString() };
    world.marketCurrency = 'whale';

    const t0 = Date.now();
    await world.panelInvoke('career', 'snapshot', []);
    assert.ok(Date.now() - t0 < 200, 'career 首屏瞬开');

    // 仅等 150ms：此时 residents 仍被挂起，但其余快路必须已各自落缓存！
    await sleep(150);
    const snapMid = await world.panelInvoke('career', 'snapshot', [{ passive: true }]);
    assert.equal(snapMid.townShops.length, 1, '快路 shops 必须已落缓存');
    assert.equal(snapMid.townShops[0].name, '快步小店');
    assert.equal(snapMid.hub.unreadMail, 2, '快路 conversations 必须已落缓存');
    assert.equal(snapMid.otherStalls.length, 1, '快路 listings 必须已落缓存');
    assert.equal(snapMid.hub.residents.length, 0, '慢路 residents 此时尚未返回');

    // 放行慢路后，residents 随后补齐且不破坏其他缓存
    releaseSlowResidents();
    await sleep(120);
    const snapEnd = await world.panelInvoke('career', 'snapshot', [{ passive: true }]);
    assert.equal(snapEnd.hub.residents.length, 1);
    assert.equal(snapEnd.hub.residents[0].displayName, '慢鱼');
    assert.equal(snapEnd.townShops.length, 1);

    await world.stop();
  } finally {
    releaseSlowResidents?.();
    await mock.close();
    rmSync(dir, { recursive: true, force: true });
  }
});

test('A3-3: 显式手动刷新（mailRefresh / reloadTown / forceRefresh）保留同步等待语义', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'life-a3-sync-'));
  let convVersion = 1;
  let townHits = 0;
  const mock = await startMockHub(async (req, res) => {
    const u = new URL(req.url, 'http://127.0.0.1');
    await sleep(120);
    if (u.pathname === '/v1/social/conversations') {
      return jsonOk(res, {
        conversations: [{
          id: `conv-v${convVersion}`, kind: 'dm', title: `街坊第${convVersion}版`,
          peer: { petId: 'pet-other', displayName: '街坊', avatarTag: '' },
          lastReadMsgId: 0, unreadCount: convVersion,
          lastMessage: { id: convVersion, senderPetId: 'pet-other', body: `消息v${convVersion}`, createdAt: new Date().toISOString() },
        }],
      });
    }
    if (u.pathname.endsWith('/me') || u.pathname === '/v1/residence') {
      townHits += 1;
      return jsonOk(res, {
        petId: 'pet-a3', displayName: '测试鱼',
        residence: { townId: 'lanzhou-reedpond', townName: '兰州', street: 'st-1', streetName: '芦花街' },
        townId: 'lanzhou-reedpond', townName: '兰州', street: 'st-1', streetName: '芦花街',
      });
    }
    if (u.pathname === '/v1/towns') return jsonOk(res, { towns: [{ id: 'lanzhou-reedpond', name: '兰州', townInstanceId: 'inst-1', residentsCount: 1 }] });
    if (u.pathname === '/v1/towns/lanzhou-reedpond') return jsonOk(res, { town: sampleTownData() });
    if (u.pathname === '/v1/catalog/snapshot') return jsonOk(res, { version: 1, items: [], jobs: [] });
    if (u.pathname === '/v1/market/listings') return jsonOk(res, { listings: [] });
    if (u.pathname === '/v1/market/errands') return jsonOk(res, { errands: [] });
    if (u.pathname === '/v1/market/orders') return jsonOk(res, { orders: [] });
    if (u.pathname === '/v1/inbox') return jsonOk(res, { events: [], nextAfterId: 0 });
    if (u.pathname === '/v1/towns/lanzhou-reedpond/residents') return jsonOk(res, { residents: [] });
    if (u.pathname === '/v1/shops') return jsonOk(res, { shops: [sampleShop()], total: 1, scope: 'all', towns: [] });
    if (u.pathname === '/v1/shops/gigs') return jsonOk(res, { gigs: [] });
    return jsonOk(res, {});
  });

  try {
    writeSeedAuth(dir, mock.url);
    const world = new LifeWorld({
      cfg: { ...LIFE_DEFAULTS(), enabled: true, hubUrl: mock.url, hubTownId: 'lanzhou-reedpond', weatherMode: 'builtin' },
      dataDir: dir,
      botName: '测试鱼',
    });
    world.host = makeSilentHost();
    world.hubAuth = { schema: 1, hubUrl: mock.url, petId: 'pet-a3', token: 'tok-a3', displayName: '测试鱼', avatarTag: '', updatedAt: new Date().toISOString() };
    world.marketCurrency = 'whale';

    // 1) mailRefresh 必须同步等待并返回最新数据
    const mRes = await world.panelInvoke('growth', 'mailRefresh', []);
    assert.equal(mRes.ok, true);
    assert.equal(mRes.hub.unreadMail, 1);

    // 2) snapshot({ forceRefresh: true }) 必须同步等待并返回新版数据
    convVersion = 3;
    world.lastBulletinFetchMs = 0;
    const fRes = await world.panelInvoke('growth', 'snapshot', [{ forceRefresh: true }]);
    assert.equal(fRes.hub.unreadMail, 3);

    // 3) reloadTown 必须同步等待服务端重读（绝不跳过网络直接返回）
    const beforeReloadHits = townHits;
    const tReload = Date.now();
    const rRes = await world.panelInvoke('now', 'reloadTown', []);
    assert.equal(rRes.ok, true);
    assert.ok(Date.now() - tReload >= 100, 'reloadTown 必须同步等待网络刷新');
    assert.ok(townHits > beforeReloadHits, 'reloadTown 必须在返回前完成远端重读');

    await world.stop();
  } finally {
    await mock.close();
    rmSync(dir, { recursive: true, force: true });
  }
});

test('A3-4: GET /v1/shops ETag + If-None-Match 304 续期缓存并复用既有店铺列表', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'life-a3-etag-'));
  const shopReqs = [];
  let responseCount = 0;

  const mock = await startMockHub(async (req, res) => {
    const u = new URL(req.url, 'http://127.0.0.1');
    if (u.pathname === '/v1/shops') {
      const inm = req.headers['if-none-match'] || '';
      shopReqs.push({ query: u.search, ifNoneMatch: inm });
      responseCount += 1;
      if (inm === '"shops-etag-039"') {
        res.writeHead(304, { etag: '"shops-etag-039"' });
        res.end();
        return;
      }
      return jsonOk(
        res,
        {
          shops: [sampleShop('shop-etag-1', '茶香老店'), sampleShop('shop-etag-2', '木作坊')],
          total: 2,
          scope: 'all',
          towns: [{ townId: 'lanzhou-reedpond', townName: '兰州', count: 2 }],
        },
        { etag: '"shops-etag-039"' },
      );
    }
    return jsonOk(res, {});
  });

  try {
    writeSeedAuth(dir, mock.url);
    const world = new LifeWorld({
      cfg: { ...LIFE_DEFAULTS(), enabled: true, hubUrl: mock.url, hubTownId: 'lanzhou-reedpond', weatherMode: 'builtin' },
      dataDir: dir,
      botName: '测试鱼',
    });
    world.host = makeSilentHost();
    world.hubAuth = { schema: 1, hubUrl: mock.url, petId: 'pet-a3', token: 'tok-a3', displayName: '测试鱼', avatarTag: '', updatedAt: new Date().toISOString() };

    // 首次拉取：无 If-None-Match，收到 200 + ETag
    const r1 = await world.refreshShopsCatalog({ scope: 'all', fetchAllPages: false });
    assert.equal(r1.ok, true);
    assert.equal(r1.shops.length, 2);
    assert.equal(shopReqs.length, 1);
    assert.equal(shopReqs[0].ifNoneMatch, '');
    const ts1 = world.townShopsUpdatedAt;
    assert.ok(ts1 > 0);

    await sleep(25);
    // 二次拉取：自动携带 If-None-Match，收到 304 -> 续期时间戳且复用 2 家缓存店铺
    const r2 = await world.refreshShopsCatalog({ scope: 'all', fetchAllPages: false });
    assert.equal(r2.ok, true);
    assert.equal(r2.shops.length, 2);
    assert.equal(r2.shops[0].name, '茶香老店');
    assert.equal(r2.shops[1].name, '木作坊');
    assert.equal(shopReqs.length, 2);
    assert.equal(shopReqs[1].ifNoneMatch, '"shops-etag-039"');
    assert.ok(world.townShopsUpdatedAt > ts1, '收到 304 时必须续期缓存时间戳');
    assert.equal(world.townShopsError, '');

    await world.stop();
  } finally {
    await mock.close();
    rmSync(dir, { recursive: true, force: true });
  }
});

test('A3-5: 无效 townId 确定性 404 (TOWN_NOT_FOUND) / 400 触发 30 分钟冷却退避，切城立即清冷却', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'life-a3-join404-'));
  let hubTownGetHits = 0;
  let legacyJoinHits = 0;

  const mock = await startMockHub(async (req, res) => {
    const u = new URL(req.url, 'http://127.0.0.1');
    if (u.pathname === '/v1/towns/ghost-town') {
      hubTownGetHits += 1;
      res.writeHead(404, { 'content-type': 'application/json' });
      res.end(JSON.stringify({ ok: false, error: { code: 'TOWN_NOT_FOUND', message: 'town not found' } }));
      return;
    }
    if (u.pathname === '/town/join') {
      legacyJoinHits += 1;
      res.writeHead(404, { 'content-type': 'application/json' });
      res.end(JSON.stringify({ ok: false, error: 'TOWN_NOT_FOUND' }));
      return;
    }
    if (u.pathname === '/town/info') {
      res.writeHead(200, { 'content-type': 'application/json' });
      res.end(JSON.stringify({ ok: true, town: { name: '旧城', streets: ['老街'] } }));
      return;
    }
    return jsonOk(res, {});
  });

  try {
    // 1) Hub firstResidence 遇到确定性 404 后按 (hubUrl, townId) 冷却 30 分钟，清冷却后可重新探测
    writeSeedAuth(dir, mock.url);
    const world = new LifeWorld({
      cfg: { ...LIFE_DEFAULTS(), enabled: true, hubUrl: mock.url, hubTownId: 'ghost-town', weatherMode: 'builtin' },
      dataDir: dir,
      botName: '测试鱼',
    });
    world.host = makeSilentHost();
    const auth = { schema: 1, hubUrl: mock.url, petId: 'pet-a3', token: 'tok-a3', displayName: '测试鱼', avatarTag: '', updatedAt: new Date().toISOString() };
    world.hubAuth = auth;

    await world.firstResidence(auth, 'ghost-town', () => true, () => 2000);
    assert.equal(hubTownGetHits, 1);
    assert.equal(world.isTownJoinCoolingDown(mock.url, 'ghost-town'), true, '404 后应进入 30 分钟冷却');

    // 冷却期内再次触发不再打服务端
    await world.firstResidence(auth, 'ghost-town', () => true, () => 2000);
    assert.equal(hubTownGetHits, 1, '冷却期内不得重复请求无效 townId');

    // 手动切城/清冷却后立即放行
    world.clearTownJoinCooldown(mock.url, 'ghost-town');
    assert.equal(world.isTownJoinCoolingDown(mock.url, 'ghost-town'), false);
    await world.firstResidence(auth, 'ghost-town', () => true, () => 2000);
    assert.equal(hubTownGetHits, 2, '清冷却后可立即重试');

    await world.stop();

    // 2) Legacy townUrl 模式下 /town/join 收到 404 时同样进入 30 分钟冷却，tick 不再每分钟重打
    const dir2 = mkdtempSync(join(tmpdir(), 'life-a3-legacy404-'));
    try {
      writeFileSync(join(dir2, 'meet-uid.txt'), 'uid-test-1', 'utf8');
      const w2 = new LifeWorld({
        cfg: { ...LIFE_DEFAULTS(), enabled: true, hubUrl: '', townUrl: mock.url, weatherMode: 'builtin' },
        dataDir: dir2,
        botName: '测试鱼',
      });
      w2.host = makeSilentHost();
      w2.lastTownFetchMs = Date.now();
      w2.lastBulletinFetchMs = Date.now();
      await w2.syncTownPresenceAndBulletin(new Date(), w2.stateGeneration);
      await w2.syncTownPresenceAndBulletin(new Date(), w2.stateGeneration);
      assert.equal(legacyJoinHits, 1, 'legacy /town/join 收到 404 后在冷却期内绝不每分钟重打');
      await w2.stop();
    } finally {
      rmSync(dir2, { recursive: true, force: true });
    }
  } finally {
    await mock.close();
    rmSync(dir, { recursive: true, force: true });
  }
});
