import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';

// 全程离线：所有 Hub 调用走本文件假服务，绝不触网。
const realFetch = globalThis.fetch;
globalThis.fetch = async () => { throw new Error('life-visit-peer-id: 网络已禁用'); };

const { LifeWorld } = await import('../src/world.ts');
const { LIFE_DEFAULTS } = await import('../src/config.ts');
const { addPantryItem } = await import('../src/farm.ts');

const NOW = new Date(2026, 11, 24, 12, 0, 0);
const TOWN = 'lanzhou-reedpond';
const SELF = 'pet_self_01';
const PEER = 'pet_0mx06j5dqa1ca3baf4755fc4f';
const CONV = 'cnv_0mxbmig57eff7ee8df4b8376a';

function pantryQty(state, name) {
  return (state.pantry ?? []).filter((p) => p.name === name).reduce((n, p) => n + p.qty, 0);
}

function dupResidents(n = 130) {
  return Array.from({ length: n }, (_, i) => ({
    petId: `pet_dup_${String(i + 1).padStart(3, '0')}`,
    displayName: '大肥鱼',
    avatarTag: '',
    street: i % 2 === 0 ? 'yantanlu' : 'nanbinhe',
  }));
}

function makeHubStub(opts = {}) {
  const calls = { top30: 0, exactName: [], petId: [], posts: [], direct: [], messages: [], reads: [] };
  const fetchImpl = async (input, init = {}) => {
    const u = new URL(String(input));
    const method = (init.method || 'GET').toUpperCase();
    if (u.pathname === `/v1/towns/${TOWN}/residents`) {
      if (u.searchParams.has('pet_id')) {
        const pid = u.searchParams.get('pet_id');
        calls.petId.push(pid);
        if (opts.petIdHandler) return opts.petIdHandler(pid);
        if (pid === PEER) {
          return Response.json({ ok: true, data: {
            exactPetId: PEER,
            exactPetResidents: [{ petId: PEER, displayName: '大肥鱼', avatarTag: '', street: 'yantanlu' }],
          } });
        }
        return Response.json({ ok: true, data: { exactPetId: pid, exactPetResidents: [] } });
      }
      if (u.searchParams.has('exact_name')) {
        const name = u.searchParams.get('exact_name');
        calls.exactName.push(name);
        if (name === '大肥鱼') {
          const rows = dupResidents(130);
          return Response.json({ ok: true, data: { exactName: name, exactTotal: rows.length, exactResidents: rows } });
        }
        return Response.json({ ok: true, data: { exactName: name, exactTotal: 0, exactResidents: [] } });
      }
      calls.top30 += 1;
      const residents = opts.topResidents ?? [
        { petId: 'pet_other', displayName: '别家街坊', avatarTag: '', street: 'nanbinhe', lastActiveAt: NOW.toISOString() },
      ];
      return Response.json({ ok: true, data: { residents } });
    }
    if (u.pathname === '/v1/social/conversations' && method === 'GET') {
      return Response.json({ ok: true, data: { conversations: [{
        id: CONV,
        kind: 'direct',
        title: '',
        peer: { petId: PEER, displayName: '大肥鱼', avatarTag: '' },
        lastReadMsgId: 0,
        unreadCount: 1,
        lastMessage: { id: 11, senderPetId: PEER, body: '约好去雁滩路敲门', createdAt: NOW.toISOString() },
      }] } });
    }
    if (u.pathname === `/v1/social/conversations/${CONV}/messages` && method === 'GET') {
      return Response.json({ ok: true, data: { messages: [
        { id: 11, senderPetId: PEER, msgType: 'text', body: '约好去雁滩路敲门', meta: {}, clientMsgId: 'm1', createdAt: NOW.toISOString() },
        { id: 12, senderPetId: SELF, msgType: 'text', body: '好，带上桂花糕', meta: {}, clientMsgId: 'm2', createdAt: NOW.toISOString() },
      ] } });
    }
    if (u.pathname === `/v1/social/conversations/${CONV}/read` && method === 'POST') {
      calls.reads.push(CONV);
      return Response.json({ ok: true, data: { ok: true } });
    }
    if (u.pathname === '/v1/social/conversations/direct' && method === 'POST') {
      calls.direct.push(JSON.parse(init.body));
      return Response.json({ ok: true, data: { id: CONV } });
    }
    if (u.pathname === `/v1/social/conversations/${CONV}/messages` && method === 'POST') {
      calls.messages.push(JSON.parse(init.body));
      return Response.json({ ok: true, data: { id: 13 } });
    }
    if (u.pathname === '/v1/social/visits' && method === 'POST') {
      const body = JSON.parse(init.body);
      calls.posts.push(body);
      return Response.json({ ok: true, data: {
        status: 'committed', visitId: 'vis_peer_001', hostPetId: body.targetPetId, townId: TOWN, hostStreet: 'yantanlu',
      } }, { status: 201 });
    }
    if (u.pathname === '/v1/social/relations') return Response.json({ ok: true, data: { relations: [] } });
    if (u.pathname === '/v1/social/companions') return Response.json({ ok: true, data: { companions: [] } });
    throw new Error(`unexpected request: ${method} ${u.pathname}${u.search}`);
  };
  return { calls, fetchImpl };
}

function makeWorld(dir, fetchImpl) {
  globalThis.fetch = fetchImpl;
  const world = new LifeWorld({
    cfg: { ...LIFE_DEFAULTS(), enabled: true, hubUrl: 'https://hub.visit-peer.test', hubTownId: TOWN },
    dataDir: dir, botName: '诺艾尔的小银鱼', now: () => NOW,
  });
  world.hubAuth = {
    schema: 1,
    hubUrl: 'https://hub.visit-peer.test',
    petId: SELF,
    token: 'tok',
    displayName: '诺艾尔的小银鱼',
    updatedAt: NOW.toISOString(),
  };
  world.hubAuthError = '';
  world.hubTownMeta = {
    id: TOWN,
    name: '兰州·芦花塘',
    notice: '',
    buffs: {},
    shipping: {},
    metaVersion: 1,
    streetIdByName: { '雁滩路': 'yantanlu', '南滨河路': 'nanbinhe' },
    streetNameById: { yantanlu: '雁滩路', nanbinhe: '南滨河路' },
  };
  world.ensureHubReady = async () => ({ petId: SELF, displayName: '诺艾尔的小银鱼', token: 'tok' });
  addPantryItem(world.state.pantry, {
    name: '桂花糕', qty: 2, freshVeg: false, origin: 'home-grown', unitCost: 0, acquiredAt: NOW.toISOString(),
  });
  return world;
}

function socialTool(world) {
  return world.tools().find((t) => t.name === 'life_social').handler;
}

test('inbox 与 read 输出带对方 petId，模型可直接用 petId 串门', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'life-visit-peer-inbox-'));
  const stub = makeHubStub();
  try {
    const world = makeWorld(dir, stub.fetchImpl);
    const social = socialTool(world);

    const inboxOut = await social({ kind: 'mail', action: 'inbox' });
    assert.match(inboxOut.text, new RegExp(`对方petId: ${PEER}`));
    assert.match(inboxOut.text, new RegExp(CONV));
    assert.match(inboxOut.text, /大肥鱼/);

    const readOut = await social({ kind: 'mail', action: 'read', conversation_id: CONV });
    assert.match(readOut.text, new RegExp(`大肥鱼（${PEER}）`));
    assert.match(readOut.text, /最近信件/);
    assert.match(readOut.text, /约好去雁滩路敲门/);
    assert.deepEqual(stub.calls.reads, [CONV]);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('visit who=petId 走精确目录命中并完成带礼串门，不依赖 top30 与 exact_name', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'life-visit-peer-visit-'));
  const stub = makeHubStub();
  try {
    const world = makeWorld(dir, stub.fetchImpl);
    const before = pantryQty(world.state, '桂花糕');

    const out = await socialTool(world)({ kind: 'visit', who: PEER, gift: '桂花糕' });
    assert.match(out.text, /大肥鱼/);
    assert.match(out.text, /同城真鱼邻居/);
    assert.match(out.text, /雁滩路/);
    assert.equal(stub.calls.petId.length, 1);
    assert.equal(stub.calls.petId[0], PEER);
    assert.equal(stub.calls.posts.length, 1);
    assert.equal(stub.calls.posts[0].targetPetId, PEER);
    assert.equal(stub.calls.posts[0].gift.name, '桂花糕');
    assert.equal(stub.calls.exactName.length, 0, 'petId 精确路径不得回退 exact_name 按名字查');
    assert.equal(stub.calls.top30, 0, 'petId 精确路径不得依赖 top30 列表');
    assert.equal(pantryQty(world.state, '桂花糕'), before - 1, '确认送达只扣 1 份伴手礼');
    assert.equal(world.state.activity?.id, 'visit_neighbor');
    assert.equal(world.state.activity?.visitNeighbor?.giftName, '桂花糕');
    assert.equal(world.state.visitLog?.count ?? 0, 1);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('visit 重名 130 位时拒发：候选截断带街名并提示 petId，零扣礼', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'life-visit-peer-dup-'));
  const stub = makeHubStub();
  try {
    const world = makeWorld(dir, stub.fetchImpl);
    const before = pantryQty(world.state, '桂花糕');

    const out = await socialTool(world)({ kind: 'visit', who: '大肥鱼', gift: '桂花糕' });
    assert.match(out.text, /同城有 130 位/);
    assert.match(out.text, /雁滩路/);
    assert.match(out.text, /petId/);
    assert.match(out.text, /未扣伴手礼/);
    assert.ok(out.text.includes('pet_dup_001'));
    assert.ok(!out.text.includes('pet_dup_130'), '不得把 130 个候选全量塞进上下文');
    assert.ok(out.text.length < 600, `重名提示不得超长：${out.text.length}`);
    assert.deepEqual(stub.calls.exactName, ['大肥鱼']);
    assert.equal(stub.calls.posts.length, 0, '重名不得发出串门请求');
    assert.equal(pantryQty(world.state, '桂花糕'), before, '重名不得扣礼');
    assert.notEqual(world.state.activity?.id, 'visit_neighbor');
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('visit petId 未命中/本人/旧 Hub 缺字段/读失败均拒绝且零扣礼不本地串门', async () => {
  const scenarios = [
    {
      name: 'not-found',
      who: 'pet_not_exist',
      petIdHandler: (pid) => Response.json({ ok: true, data: { exactPetId: pid, exactPetResidents: [] } }),
    },
    { name: 'self', who: SELF },
    {
      name: 'old-hub-missing-field',
      who: PEER,
      petIdHandler: () => Response.json({ ok: true, data: { residents: [] } }),
    },
    {
      name: 'read-fail',
      who: PEER,
      petIdHandler: () => Response.json({ ok: false, error: { code: 'INTERNAL_ERROR', message: 'boom' } }, { status: 500 }),
    },
  ];
  for (const scenario of scenarios) {
    const dir = mkdtempSync(join(tmpdir(), `life-visit-peer-${scenario.name}-`));
    const stub = makeHubStub({ petIdHandler: scenario.petIdHandler });
    try {
      const world = makeWorld(dir, stub.fetchImpl);
      const before = pantryQty(world.state, '桂花糕');
      const countBefore = world.state.visitLog?.count ?? 0;

      const out = await socialTool(world)({ kind: 'visit', who: scenario.who, gift: '桂花糕' });
      assert.match(out.text, /未扣伴手礼/, scenario.name);
      assert.match(out.text, /不是本城近期活跃街坊|无法确认对方是否本城近期活跃街坊/, scenario.name);
      assert.equal(stub.calls.posts.length, 0, `${scenario.name}: 不得发出串门请求`);
      assert.equal(pantryQty(world.state, '桂花糕'), before, `${scenario.name}: 零扣礼`);
      assert.notEqual(world.state.activity?.id, 'visit_neighbor', `${scenario.name}: 不得本地假串门`);
      assert.equal(world.state.visitLog?.count ?? 0, countBefore, `${scenario.name}: 不得消耗今日次数`);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  }
});

test('发信/关系按名字重名时明确要求 petId，绝不误寄给第一个同名街坊', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'life-visit-peer-mail-dup-'));
  const stub = makeHubStub({
    topResidents: [
      { petId: 'pet_dup_a', displayName: '大肥鱼', avatarTag: '', street: 'yantanlu', lastActiveAt: NOW.toISOString() },
      { petId: 'pet_dup_b', displayName: '大肥鱼', avatarTag: '', street: 'nanbinhe', lastActiveAt: NOW.toISOString() },
    ],
  });
  try {
    const world = makeWorld(dir, stub.fetchImpl);
    const social = socialTool(world);

    const sendOut = await social({ kind: 'mail', action: 'send', peer: '大肥鱼', message: '你好' });
    assert.match(sendOut.text, /找到 2 位叫「大肥鱼」的街坊/);
    assert.match(sendOut.text, /pet_dup_a/);
    assert.match(sendOut.text, /pet_dup_b/);
    assert.match(sendOut.text, /信还没发出/);
    assert.equal(stub.calls.direct.length, 0, '重名不得开启会话');
    assert.equal(stub.calls.messages.length, 0, '重名不得发信');

    const relOut = await social({ kind: 'mail', action: 'relation', peer: '大肥鱼', rel_type: 'friend' });
    assert.match(relOut.text, /找到 2 位叫「大肥鱼」的街坊/);
    assert.match(relOut.text, /关系还没改/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test.after?.('restore fetch', () => { globalThis.fetch = realFetch; });
