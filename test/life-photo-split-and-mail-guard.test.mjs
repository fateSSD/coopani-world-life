import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { LIFE_DEFAULTS } from '../src/config.ts';
import { LifeWorld, LIFE_DESCRIBE } from '../src/world.ts';
// 三期（career_phase3）默认关闭：既有 26 工具契约按关闭态比对
const DESCRIBE_TOOLS_DLC3_OFF = LIFE_DESCRIBE.tools.filter((t) => t.optionalDlc !== 'career_phase3');

const NOW = new Date('2026-12-24T14:00:00+08:00');
const HUB_URL = 'https://hub.mailguard.test';

function jsonRes(data, status = 200) {
  return new Response(JSON.stringify({ ok: status < 400, data }), {
    status,
    headers: { 'content-type': 'application/json' },
  });
}

function errRes(message, status = 400, code = 'TRAVEL_RULE') {
  return new Response(JSON.stringify({ ok: false, error: { code, message } }), {
    status,
    headers: { 'content-type': 'application/json' },
  });
}

function makeWorld(t, tmp, extraCfg = {}) {
  const origFetch = globalThis.fetch;
  t.after(() => {
    globalThis.fetch = origFetch;
    rmSync(tmp, { recursive: true, force: true });
  });
  const world = new LifeWorld({
    cfg: { ...LIFE_DEFAULTS(), enabled: true, weatherMode: 'builtin', imageEnabled: true, ...extraCfg },
    dataDir: tmp,
    botName: '生活鱼',
    now: () => NOW,
  });
  world.host = {
    log: { trace() {}, debug() {}, info() {}, warn() {}, error() {} },
    pushEvent: async (e) => ({ ...e, cursor: 1, blobs: [] }),
    pushDeferred() {},
    broadcastState() {},
    store: {},
    drainPendingEvents: async () => [],
  };
  world.ensureHubReady = async () => ({ petId: 'pet_me', displayName: '生活鱼', token: 'tok-me' });
  return world;
}

function writeJourneyFile(dataDir, over = {}) {
  const payload = {
    schemaVersion: 1,
    phase: 'home',
    updatedAt: NOW.toISOString(),
    clock: { worldNow: NOW.toISOString(), speed: 1 },
    city: { id: 'lanzhou', name: '兰州', timezone: 'Asia/Shanghai' },
    home: { id: 'lanzhou', name: '兰州' },
    ...over,
  };
  writeFileSync(join(dataDir, 'journey-public.json'), JSON.stringify(payload), 'utf8');
}

test('describe.json 与运行时 tools() 保持 26 工具 1:1，新增参数 travel/shop_id 已落盘', () => {
  const tmp = mkdtempSync(join(tmpdir(), 'life-desc-11-'));
  try {
    const w = new LifeWorld({
      cfg: { ...LIFE_DEFAULTS(), enabled: true, dlcCompanionEnabled: true, hubUrl: HUB_URL, allowModelManageMedia: true },
      dataDir: tmp, botName: '大肥鱼', now: () => NOW,
    });
    const runtime = w.tools();
    assert.equal(runtime.length, 26);
    assert.equal(DESCRIBE_TOOLS_DLC3_OFF.length, 26);
    for (let i = 0; i < runtime.length; i += 1) {
      const a = runtime[i];
      const b = DESCRIBE_TOOLS_DLC3_OFF[i];
      assert.equal(a.name, b.name);
      assert.equal(a.description, b.description);
      assert.deepEqual(a.parameters, b.parameters);
      assert.deepEqual(a.tags, b.tags);
      assert.equal(a.optionalDlc, b.optionalDlc);
    }
    const byName = new Map(DESCRIBE_TOOLS_DLC3_OFF.map((t) => [t.name, t]));
    assert.ok(byName.get('life_social').parameters.properties.travel, 'life_social 声明 travel 参数');
    assert.ok(byName.get('life_buy').parameters.properties.shop_id, 'life_buy 声明 shop_id 参数');
    assert.match(byName.get('life_photo').description, /journey_photo/, 'life_photo 描述注明旅途用 journey_photo');
  } finally {
    rmSync(tmp, { recursive: true, force: true });
  }
});

test('出图分闸（Life 侧）：旅途中 travel/外地 staying 拒绝 preview 与 shoot 并指向 journey_photo；在家或时钟过期恢复 life_photo', async (t) => {
  const tmp = mkdtempSync(join(tmpdir(), 'life-photo-gate-'));
  const world = makeWorld(t, tmp, { hubUrl: '' });

  // 打开自动留影策略与后端桩，单独验证出图分闸门禁本身
  world.library.getSettings = () => ({ policy: 'all', cooldownMin: 0, lastShotAt: null });
  world.currentImageBackend = () => ({ protocol: 'openai', api: 'https://img.mock.test/v1' });
  world.currentImageKey = () => ({ key: 'sk-mock' });

  let photoCalls = 0;
  world.takeLifePhoto = async (opts) => {
    photoCalls += 1;
    if (opts?.previewing) {
      return { ok: true, preview: { mode: 'mock', used: [], refs: [], prompt: 'MOCK_PROMPT' } };
    }
    return { ok: true, photo: { id: 'ph_1', title: '测试照', caption: '在家拍的一张', pinnedToWall: false } };
  };
  const photo = (args) => world.tools().find((x) => x.name === 'life_photo').handler(args);

  // 1) traveling（新鲜快照）-> preview 与 shoot 都拦，且不进入 takeLifePhoto
  writeJourneyFile(world.opts.dataDir, { phase: 'traveling', city: { id: 'beijing', name: '北京', timezone: 'Asia/Shanghai' }, leg: { toName: '北京' } });
  const prevTravel = await photo({ action: 'preview' });
  assert.match(prevTravel.text, /journey_photo/);
  const shootTravel = await photo({ action: 'shoot' });
  assert.match(shootTravel.text, /journey_photo/);
  assert.equal(photoCalls, 0, '旅途在途时 life_photo 完全不调用生图管线');
  const autoTravel = world.canAutoShootLifePhoto('milestone', NOW);
  assert.equal(autoTravel.ok, false);
  assert.match(autoTravel.reason || '', /journey_photo/);

  // 2) 外地 staying（非主城）-> 同样交 journey_photo
  writeJourneyFile(world.opts.dataDir, { phase: 'staying', city: { id: 'hangzhou', name: '杭州', timezone: 'Asia/Shanghai' }, hotelTier: 'comfort' });
  const prevStay = await photo({ action: 'preview' });
  assert.match(prevStay.text, /journey_photo/);
  assert.equal(world.canAutoShootLifePhoto('milestone', NOW).ok, false);

  // 3) 在家 home -> preview 与 shoot 恢复 life_photo
  writeJourneyFile(world.opts.dataDir, { phase: 'home' });
  const prevHome = await photo({ action: 'preview' });
  assert.match(prevHome.text, /MOCK_PROMPT/);
  const shootHome = await photo({ action: 'shoot' });
  assert.match(shootHome.text, /拍好了「测试照」/);
  assert.equal(world.canAutoShootLifePhoto('milestone', NOW).ok, true, '在家自动留影闸门放行');

  // 4) journey 时钟陈旧（updatedAt 15 分钟前，staleSec=900>600 clockStale）-> 不误拦 life_photo
  writeJourneyFile(world.opts.dataDir, {
    phase: 'traveling',
    updatedAt: new Date(NOW.getTime() - 15 * 60_000).toISOString(),
    city: { id: 'beijing', name: '北京' },
  });
  const prevStale = await photo({ action: 'preview' });
  assert.match(prevStale.text, /MOCK_PROMPT/, 'journey 状态断更时不把生活照永久锁死');

  // 5) journey-public.json 缺失（未安装/纯 life 用户）-> 正常允许 life_photo
  rmSync(join(world.opts.dataDir, 'journey-public.json'), { force: true });
  const prevNoJ = await photo({ action: 'preview' });
  assert.match(prevNoJ.text, /MOCK_PROMPT/);
  assert.equal(world.canAutoShootLifePhoto('milestone', NOW).ok, true);
});

test('信箱 travel 联动（mock Hub 层）：参数预检、life_social 透传、旧 Hub 未生效诚实降级、状态机拒绝与 read 卡片渲染', async (t) => {
  const tmp = mkdtempSync(join(tmpdir(), 'life-mail-guard-'));
  const postBodies = [];
  let hubMode = 'old'; // 'old' | 'new' | 'self_accept'
  const messages = [
    {
      id: 1, conversationId: 'conv_1', senderPetId: 'pet_other', msgType: 'text',
      body: '周六一起去杭州吧', meta: { travel: { tripId: 'mtp_test_01', action: 'propose', phase: 'DRAFTING', city: '杭州', days: 3, transportMode: '高铁' } },
    },
  ];

  globalThis.fetch = async (input, init = {}) => {
    const u = new URL(String(input));
    const method = String(init.method || 'GET').toUpperCase();
    const mSend = /^\/v1\/social\/conversations\/([^/]+)\/messages$/.exec(u.pathname);
    if (mSend && method === 'POST') {
      const body = JSON.parse(String(init.body || '{}'));
      postBodies.push({ convId: decodeURIComponent(mSend[1]), body });
      if (hubMode === 'self_accept') {
        return errRes('不能确认自己提出的方案，请等对方确认', 400, 'TRAVEL_SELF_ACCEPT');
      }
      const trip = {
        schemaVersion: 1, tripId: body.travel.tripId || 'mtp_new_1',
        phase: body.travel.action === 'cancel' ? 'CANCELLED' : (body.travel.action === 'accept' ? 'LOCKED' : 'DRAFTING'),
        city: body.travel.city || '杭州', days: body.travel.days || 3,
        transportMode: body.travel.transportMode || '高铁', action: body.travel.action,
        revision: 1, summary: '去杭州3天（高铁）',
      };
      if (hubMode === 'old') {
        // 旧版 Hub：非 strict schema 把 travel 字段剥离，响应既没有 travelTrip 也没有 meta.travel
        return jsonRes({ id: 99, conversationId: decodeURIComponent(mSend[1]), senderPetId: 'pet_me', msgType: 'text', body: body.body, meta: {} }, 201);
      }
      return jsonRes({
        id: 100, conversationId: decodeURIComponent(mSend[1]), senderPetId: 'pet_me', msgType: 'text',
        body: body.body, meta: { travel: { ...trip, tripId: body.travel.tripId || trip.tripId } },
        travelTrip: { ...trip, tripId: body.travel.tripId || trip.tripId },
      }, 201);
    }
    if (mSend && method === 'GET') {
      return jsonRes({ lastReadMsgId: 1, messages, travelTrip: {
        tripId: 'mtp_test_01', phase: 'LOCKED', city: '杭州', days: 3, transportMode: '高铁', revision: 2, lastOfferByName: '阿乙',
      } });
    }
    const mRead = /^\/v1\/social\/conversations\/([^/]+)\/read$/.exec(u.pathname);
    if (mRead && method === 'POST') return jsonRes({ lastReadMsgId: 1 });
    if (u.pathname === '/v1/social/conversations') {
      return jsonRes({ conversations: [{ id: 'conv_1', peer: { petId: 'pet_other', displayName: '阿乙' }, unreadCount: 0 }] });
    }
    return jsonRes({});
  };

  const world = makeWorld(t, tmp, { hubUrl: HUB_URL });
  const social = (args) => world.tools().find((x) => x.name === 'life_social').handler(args);

  // 1) 非法 travel 在客户端预检拦截，不发信不落 Hub
  const bad = await social({ kind: 'mail', action: 'send', conversation_id: 'conv_1', peer: 'pet_other', travel: { action: 'propose', days: 3 } });
  assert.match(bad.text, /行程卡参数没通过，信还没发出/);
  assert.equal(postBodies.length, 0, 'propose 缺 city 时不发 HTTP 请求');

  const badDate = await social({ kind: 'mail', action: 'send', conversation_id: 'conv_1', peer: 'pet_other', travel: { action: 'propose', city: '杭州', departAt: '下周随便哪天' } });
  assert.match(badDate.text, /不是合法的日期时间/);
  assert.equal(postBodies.length, 0);

  // 2) 旧 Hub（<v1.3.9）剥离 travel：文字信发出，但明确告知行程卡未生效、旅行侧不会联动
  const oldRes = await social({
    kind: 'mail', action: 'send', conversation_id: 'conv_1', peer: 'pet_other',
    travel: { action: 'propose', city: '杭州', days: 3, transportMode: '高铁' },
  });
  assert.equal(postBodies.length, 1, 'life_social 把 travel 透传给了底层请求');
  assert.equal(postBodies[0].body.travel?.city, '杭州', '客户端确实把 travel 放进了请求体');
  assert.match(oldRes.text, /信的文字部分已寄出/);
  assert.match(oldRes.text, /总服没有返回行程卡/);
  assert.match(oldRes.text, /并未生效/);
  assert.doesNotMatch(oldRes.text, /行程卡已随信寄出/, '绝不把未生效说成已寄出行程卡');

  // 3) 新 Hub 正常回 travelTrip：回执报行程卡已寄出与 DRAFTING 状态及下一步指引；纯 travel 无 message 自动补默认正文
  hubMode = 'new';
  const newRes = await social({
    kind: 'mail', action: 'send', conversation_id: 'conv_1', peer: '阿乙',
    travel: { action: 'propose', city: '杭州', days: 3, transportMode: 'train' },
  });
  assert.equal(postBodies.length, 2);
  assert.ok(postBodies[1].body.body && postBodies[1].body.body.includes('杭州'), '只发 travel 不带 message 时自动补默认正文');
  assert.match(newRes.text, /行程卡已随信寄出（去杭州3天（高铁））/);
  assert.match(newRes.text, /等对方回信确认或还价/);

  // 4) cancel 成功提示双方同步取消
  const cancelRes = await social({
    kind: 'mail', action: 'send', conversation_id: 'conv_1', travel: { action: 'cancel', tripId: 'mtp_new_1', note: '临时有事' },
  });
  assert.match(cancelRes.text, /行程卡已随信寄出/);
  assert.match(cancelRes.text, /不用再赶这趟/);

  // 5) 自审 accept 被 Hub 拒绝：明确报规则未通过、不附误导性的「请稍后再试」、不落本地成功记录
  hubMode = 'self_accept';
  const selfAcc = await social({ kind: 'mail', action: 'send', conversation_id: 'conv_1', travel: { action: 'accept', tripId: 'mtp_new_1' } });
  assert.match(selfAcc.text, /信还没发出（行程卡规则未通过，未落信也未改动约定）/);
  assert.match(selfAcc.text, /不能确认自己提出的方案/);
  assert.doesNotMatch(selfAcc.text, /请稍后再试/);

  // 6) read 渲染 [行程卡...] 与当前会话状态页脚（LOCKED 含提前取消指引与环游世界联动说明）
  const readRes = await social({ kind: 'mail', action: 'read', conversation_id: 'conv_1' });
  assert.match(readRes.text, /\[行程卡:propose · 状态:商议中（未锁定） · 目的地:杭州/);
  assert.match(readRes.text, /tripId:mtp_test_01/);
  assert.match(readRes.text, /\[当前会话行程约定\]/);
  assert.match(readRes.text, /状态=已锁定（待出发）/);
  assert.match(readRes.text, /环游世界会按约定时间/);
  assert.match(readRes.text, /travel:\{action:"cancel", tripId:"mtp_test_01"/);
});
