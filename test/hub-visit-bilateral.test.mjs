import { test } from 'node:test';
import assert from 'node:assert/strict';

// 全程离线：所有 Hub 调用都走本文件内的假服务，绝不触网。
const realFetch = globalThis.fetch;
globalThis.fetch = async () => { throw new Error('hub-visit-bilateral: 网络已禁用'); };

const { freshState, normalize, addPantryItem } = await (async () => {
  const s = await import('../src/state.ts');
  const f = await import('../src/farm.ts');
  return { freshState: s.freshState, normalize: s.normalize, addPantryItem: f.addPantryItem };
})();
const {
  prepareHubVisit,
  sendHubVisitOnce,
  driveHubVisitOutbox,
  receiveHubVisitGift,
  syncUnclaimedHubVisits,
  refundVisitGift,
  markHubVisitUncertain,
} = await import('../src/hub-visits.ts');

const NOW = new Date(2026, 11, 14, 12, 0, 0);

function pantryQty(state, name, nonResellable) {
  return (state.pantry ?? [])
    .filter((p) => p.name === name && Boolean(p.nonResellable) === Boolean(nonResellable))
    .reduce((n, p) => n + p.qty, 0);
}

/**
 * 带服务端状态的假 Hub：post/cancel 共享同一份 committed / cancelled 表，
 * 因而能真实模拟「墓碑立好后迟到原请求被 409 拦住」。
 */
function makeHub(overrides = {}) {
  const server = { committed: new Map(), cancelled: new Set(), claimed: new Set() };
  const calls = { post: [], cancel: [], claim: [], get: [], unclaimed: 0, reminders: 0 };
  const hub = {
    server,
    calls,
    /** 模拟迟到原请求直达服务端（绕过客户端脚本，只看墓碑/提交表）。 */
    lateArrival(payload) {
      if (server.cancelled.has(payload.clientVisitId)) {
        return { status: 409, errorCode: 'VISIT_CANCELLED' };
      }
      const visitId = `vis_late_${payload.clientVisitId}`;
      server.committed.set(payload.clientVisitId, visitId);
      return { status: 201, data: { status: 'committed', visitId } };
    },
    async postVisit(payload) {
      calls.post.push(payload);
      if (overrides.post) return overrides.post(payload, calls.post.length, server);
      if (server.cancelled.has(payload.clientVisitId)) {
        return { ok: false, status: 409, errorCode: 'VISIT_CANCELLED' };
      }
      if (server.committed.has(payload.clientVisitId)) {
        const visitId = server.committed.get(payload.clientVisitId);
        return { ok: true, status: 200, data: { status: 'committed', visitId, replayed: true } };
      }
      const visitId = `vis_${String(calls.post.length).padStart(3, '0')}`;
      server.committed.set(payload.clientVisitId, visitId);
      return { ok: true, status: 201, data: { status: 'committed', visitId, replayed: false } };
    },
    async cancelVisit(cid) {
      calls.cancel.push(cid);
      if (overrides.cancel) return overrides.cancel(cid, server);
      if (server.committed.has(cid)) {
        return { ok: true, status: 200, data: { status: 'committed', visitId: server.committed.get(cid) } };
      }
      server.cancelled.add(cid);
      return { ok: true, status: 200, data: { status: 'cancelled' } };
    },
    async getVisit(visitId) {
      calls.get.push(visitId);
      if (overrides.get) return overrides.get(visitId);
      return {
        ok: true,
        status: 200,
        data: { found: true, status: 'committed', claimed: server.claimed.has(visitId), claimedAt: null },
      };
    },
    async claimVisit(visitId) {
      calls.claim.push(visitId);
      if (overrides.claim) return overrides.claim(visitId);
      server.claimed.add(visitId);
      return { ok: true, status: 200, data: { claimed: true, alreadyClaimed: false } };
    },
    async listUnclaimed() {
      calls.unclaimed += 1;
      if (overrides.unclaimed) return overrides.unclaimed();
      return { ok: true, status: 200, data: { visits: [] } };
    },
  };
  return hub;
}

function senderState(giftName = '桂花糕', qty = 2) {
  const state = freshState(NOW);
  addPantryItem(state.pantry, {
    name: giftName, qty, freshVeg: false, origin: 'home-grown',
    unitCost: 0, acquiredAt: NOW.toISOString(),
  });
  return state;
}

function receiverState() {
  return freshState(NOW);
}

function opts(hub, save = () => true, now = NOW) {
  return { http: hub, save, now, recordLocalVisit: false };
}

// ---------------------------------------------------------------------------
test('发送成功但断网 → 重启 → 同幂等键重试：双方各只扣一次、收一次、提醒一次', async () => {
  const now = new Date(NOW.getTime());
  const hub = makeHub();
  let state = senderState();
  const cid = 'vis-client-001';

  const prepared = prepareHubVisit(state, {
    clientVisitId: cid,
    targetPetId: 'pet_neighbor',
    townId: 'beijing',
    gift: { name: '桂花糕', qty: 1 },
  }, () => true, now);
  assert.equal(prepared.ok, true);
  assert.equal(pantryQty(state, '桂花糕', false), 1, '发起方预留后减少 1 份');

  // 断网重启：状态经过 normalize 往返，Outbox 与预留必须保留。
  state = normalize(state, now);
  assert.equal(state.pendingHubVisits.length, 1);
  assert.equal(state.pendingHubVisits[0].uncertain, false);

  // 首次请求超时：标不确定，绝不退款。
  // 断网 = 服务端已落账但客户端没收到回执：把提交写进同一个 server 表再抛网络错误。
  const timeoutHub = makeHub({
    post: (payload) => {
      hub.server.committed.set(payload.clientVisitId, 'vis_timeout');
      throw new Error('ECONNRESET');
    },
  });
  const first = await sendHubVisitOnce(state, cid, opts(timeoutHub, () => true, now));
  assert.equal(first.kind, 'uncertain');
  assert.equal(state.pendingHubVisits[0].uncertain, true);
  assert.equal(pantryQty(state, '桂花糕', false), 1, '超时后仍保留预留，不退款');

  // 重试：同 clientVisitId 命中服务端 replayed，双方只结算一次。
  state = normalize(state, now);
  const retry = await sendHubVisitOnce(state, cid, opts(hub, () => true, now));
  assert.equal(retry.kind, 'committed');
  assert.equal(retry.replayed, true);
  assert.equal(state.pendingHubVisits.length, 0);
  assert.equal(pantryQty(state, '桂花糕', false), 1, '只扣 1 份');

  // 被访方：同一 visitId 两次送达只收 1 次、提醒 1 次、claim 1 次。
  const receiver = receiverState();
  const reminders = [];
  const ro = { ...opts(hub, () => true, now), onReminder: (t) => reminders.push(t) };
  const r1 = await receiveHubVisitGift(receiver, {
    visitId: 'vis_001', gift: { name: '桂花糕', qty: 1 }, visitorName: '小明',
    source: 'inbox', ...ro,
  });
  const r2 = await receiveHubVisitGift(receiver, {
    visitId: 'vis_001', gift: { name: '桂花糕', qty: 1 }, visitorName: '小明',
    source: 'inbox', ...ro,
  });
  assert.equal(r1.received, true);
  assert.equal(r2.received, false, '重复信箱事件不得二次发礼');
  assert.equal(pantryQty(receiver, '桂花糕', true), 1);
  assert.equal(reminders.length, 1);
  assert.equal(hub.calls.claim.length, 1);
});

// ---------------------------------------------------------------------------
test('超时 → 临时拉黑 → 迟到的原请求抵达：取消先成功则零送达、仅退款一次', async () => {
  let postCount = 0;
  const hub = makeHub({
    post: () => {
      postCount += 1;
      if (postCount === 1) throw new Error('timeout');
      return { ok: false, status: 403, errorCode: 'VISIT_BLOCKED' };
    },
  });
  const state = senderState();
  const cid = 'vis-cancel-wins';
  assert.equal(prepareHubVisit(state, {
    clientVisitId: cid, targetPetId: 'pet_neighbor', townId: 'beijing',
    gift: { name: '桂花糕', qty: 1 },
  }, () => true, NOW).ok, true);

  // 首次 timeout → 不确定态。
  assert.equal((await sendHubVisitOnce(state, cid, opts(hub))).kind, 'uncertain');
  // 不确定态下遇 VISIT_BLOCKED：严禁直接退款，必须 cancel 确权。
  const blocked = await sendHubVisitOnce(state, cid, opts(hub));
  assert.equal(blocked.kind, 'cancelled');
  assert.equal(pantryQty(state, '桂花糕', false), 2, '取消终态只退款 1 次，恢复原库存');
  assert.equal(state.pendingHubVisits.length, 0);
  assert.equal(hub.calls.cancel.length, 1, '不确定态拒绝必须先 cancel 确权');

  // 迟到的首次请求到达服务端：墓碑必须拦成 409 VISIT_CANCELLED，零送达。
  const late = hub.lateArrival({ clientVisitId: cid, targetPetId: 'pet_neighbor', townId: 'beijing' });
  assert.equal(late.status, 409);
  assert.equal(late.errorCode, 'VISIT_CANCELLED');
  assert.equal(hub.server.committed.size, 0, '零送达');
});

// ---------------------------------------------------------------------------
test('提交先成功 → cancel 返回 committed：零退款、仅送达一次', async () => {
  const hub = makeHub();
  const state = senderState();
  const cid = 'vis-commit-wins';
  assert.equal(prepareHubVisit(state, {
    clientVisitId: cid, targetPetId: 'pet_neighbor', townId: 'beijing',
    gift: { name: '桂花糕', qty: 1 },
  }, () => true, NOW).ok, true);

  markHubVisitUncertain(state, cid, () => true, NOW);

  // 迟到的原请求先提交成功。
  await hub.postVisit({ clientVisitId: cid, targetPetId: 'pet_neighbor', townId: 'beijing' });

  // 不确定态遇 NOT_SAME_TOWN 拒绝 → cancel 确权，服务端报告 committed。
  const rejectHub = makeHub({
    post: () => ({ ok: false, status: 409, errorCode: 'NOT_SAME_TOWN' }),
    cancel: (clientCid, server) => ({
      ok: true,
      status: 200,
      data: server.committed.has(clientCid)
        ? { status: 'committed', visitId: server.committed.get(clientCid) }
        : { status: 'cancelled' },
    }),
  });
  // 让假服务的 committed 表与"迟到请求已提交"一致：直接预置。
  rejectHub.server.committed.set(cid, 'vis_late');
  const result = await sendHubVisitOnce(state, cid, opts(rejectHub));
  assert.equal(result.kind, 'committed');
  assert.equal(pantryQty(state, '桂花糕', false), 1, '零退款，仍只扣 1 份');
  assert.equal(state.pendingHubVisits.length, 0);

  const delivered = hub.server.committed.size;
  assert.equal(delivered, 1, '仅送达一次');
  assert.equal(rejectHub.calls.cancel.length, 1);
});

// ---------------------------------------------------------------------------
test('不确定态遇 429 / 普通 404 / 5xx 一律不退；cancel 失败继续保留预留', async () => {
  for (const rejection of [
    { ok: false, status: 429, errorCode: 'RATE_LIMITED' },
    { ok: false, status: 404, errorCode: 'NOT_FOUND' },
    { ok: false, status: 503, errorCode: 'INTERNAL_ERROR' },
    { ok: false, status: 403, errorCode: 'VISIT_BLOCKED' },
  ]) {
    const state = senderState();
    const cid = `vis-reject-${rejection.status}`;
    prepareHubVisit(state, {
      clientVisitId: cid, targetPetId: 'pet_neighbor', townId: 'beijing',
      gift: { name: '桂花糕', qty: 1 },
    }, () => true, NOW);
    markHubVisitUncertain(state, cid, () => true, NOW);

    const cancelFailHub = makeHub({
      post: () => rejection,
      cancel: () => ({ ok: false, status: 503, errorCode: 'INTERNAL_ERROR' }),
    });
    const res = await sendHubVisitOnce(state, cid, opts(cancelFailHub));
    assert.equal(res.kind, 'uncertain');
    assert.equal(pantryQty(state, '桂花糕', false), 1, `${rejection.errorCode} 不得直接退款`);
    assert.equal(state.pendingHubVisits.length, 1, 'cancel 失败则保留 Outbox 等待补试');
  }
});

// ---------------------------------------------------------------------------
test('连续两次保存失败：内存全量回滚，不 claim、不 ack、不提醒；恢复后另一通道精确收礼一次', async () => {
  const hub = makeHub();
  const state = receiverState();
  const before = {
    qty: pantryQty(state, '桂花糕', true),
    facets: { ...state.moodFacets },
    pending: [...(state.hubVisitsPendingClaim ?? [])],
    log: state.moodlets.length,
  };
  let saveCalls = 0;
  const failingSave = () => { saveCalls += 1; return false; };

  for (let i = 0; i < 2; i += 1) {
    const res = await receiveHubVisitGift(state, {
      visitId: 'vis_savefail', gift: { name: '桂花糕', qty: 1 }, visitorName: '小雪',
      source: 'inbox', ...opts(hub, failingSave, NOW), onReminder: () => { throw new Error('不应提醒'); },
    });
    assert.equal(res.received, false);
    assert.equal(res.ack, false);
    assert.equal(pantryQty(state, '桂花糕', true), before.qty, '库存已回滚');
    assert.deepEqual(state.hubVisitsPendingClaim, before.pending, '去重标记已回滚');
    assert.deepEqual(state.moodFacets, before.facets, '五维已回滚');
    assert.equal(state.moodlets.length, before.log, '提醒已回滚');
  }
  assert.equal(hub.calls.claim.length, 0, '保存失败绝不 claim');

  // 另一通道（unclaimed）在 save 恢复后重投：精确收礼 1 次。
  hub.calls.get.length = 0;
  const res = await syncUnclaimedHubVisits(
    state,
    { ...hub, listUnclaimed: async () => ({ ok: true, status: 200, data: { visits: [{ visitId: 'vis_savefail', gift: { name: '桂花糕', qty: 1 }, visitorPetId: '小雪' }] } }) },
    () => true,
    NOW,
  );
  assert.equal(res.length, 1);
  assert.equal(res[0].received, true);
  assert.equal(pantryQty(state, '桂花糕', true), 1, '只收 1 份，绝不丢礼');
});

// ---------------------------------------------------------------------------
test('超 200 条 claimedIds 挤出旧事件：先查服务端 claimed，禁止二次发礼', async () => {
  const hub = makeHub({ get: () => ({ ok: true, status: 200, data: { found: true, status: 'committed', claimed: true, claimedAt: NOW.toISOString() } }) });
  const state = receiverState();
  state.hubVisitsClaimedIds = Array.from({ length: 250 }, (_, i) => `vis_${String(i + 2).padStart(3, '0')}`);
  const normalized = normalize(state, NOW);
  assert.equal(normalized.hubVisitsClaimedIds.length, 200);
  assert.equal(normalized.hubVisitsClaimedIds.includes('vis_001'), false, '最早一条已被挤出本地缓存');

  const res = await receiveHubVisitGift(normalized, {
    visitId: 'vis_001', gift: { name: '桂花糕', qty: 1 }, visitorName: '小雪',
    source: 'inbox', ...opts(hub, () => true, NOW),
  });
  assert.equal(res.received, false);
  assert.equal(res.ack, true);
  assert.equal(pantryQty(normalized, '桂花糕', true), 0);
  assert.equal(hub.calls.get.length, 1, '必须查服务端真实领取状态');
});

// ---------------------------------------------------------------------------
test('220 条 pendingClaim 在 claim 持续失败时一条都不被淘汰', async () => {
  const state = receiverState();
  state.hubVisitsPendingClaim = Array.from({ length: 220 }, (_, i) => `vis_${String(i).padStart(3, '0')}`);
  const hub = makeHub({ claim: () => ({ ok: false, status: 503, errorCode: 'INTERNAL_ERROR' }) });
  const visits = state.hubVisitsPendingClaim.map((visitId) => ({ visitId, gift: null, visitorPetId: 'x' }));
  const receiveHub = { ...hub, listUnclaimed: async () => ({ ok: true, status: 200, data: { visits } }) };

  await syncUnclaimedHubVisits(state, receiveHub, () => true, NOW);
  assert.equal(state.hubVisitsPendingClaim.length, 220, 'pendingClaim 无界保留');
  assert.equal(new Set(state.hubVisitsPendingClaim).size, 220);
});

// ---------------------------------------------------------------------------
test('赠品与同名自产严格分堆；读档后 nonResellable 完好保留', async () => {
  const hub = makeHub();
  const state = receiverState();
  addPantryItem(state.pantry, {
    name: '桂花糕', qty: 3, freshVeg: false, origin: 'home-grown',
    unitCost: 0, acquiredAt: NOW.toISOString(),
  });
  await receiveHubVisitGift(state, {
    visitId: 'vis_gift', gift: { name: '桂花糕', qty: 1 }, visitorName: '小雪',
    source: 'unclaimed', ...opts(hub, () => true, NOW),
  });
  assert.equal(pantryQty(state, '桂花糕', false), 3, '自产可售堆不受污染');
  assert.equal(pantryQty(state, '桂花糕', true), 1, '赠品独立成堆');

  const reloaded = normalize(JSON.parse(JSON.stringify(state)), NOW);
  assert.equal(pantryQty(reloaded, '桂花糕', false), 3);
  assert.equal(pantryQty(reloaded, '桂花糕', true), 1, '读档后赠品仍不可转卖');
});

// ---------------------------------------------------------------------------
test('保存失败不丢 Outbox：发送前 save 失败则零扣礼、零 HTTP', async () => {
  const hub = makeHub();
  const state = senderState();
  const res = prepareHubVisit(state, {
    clientVisitId: 'vis_savefail_send', targetPetId: 'pet_neighbor', townId: 'beijing',
    gift: { name: '桂花糕', qty: 1 },
  }, () => false, NOW);
  assert.equal(res.ok, false);
  assert.equal(pantryQty(state, '桂花糕', false), 2, '库存回滚');
  assert.equal((state.pendingHubVisits ?? []).length, 0, 'Outbox 未落脏标记');
  assert.equal(hub.calls.post.length, 0, '保存失败绝不发 HTTP');
});

// ---------------------------------------------------------------------------
test('双通道重投只发一次：inbox 已收后 unclaimed 重投不重复发礼', async () => {
  const hub = makeHub();
  const state = receiverState();
  const a = await receiveHubVisitGift(state, {
    visitId: 'vis_dual', gift: { name: '桂花糕', qty: 1 }, visitorName: '小雪',
    source: 'inbox', ...opts(hub, () => true, NOW),
  });
  const b = await syncUnclaimedHubVisits(
    state,
    { ...hub, listUnclaimed: async () => ({ ok: true, status: 200, data: { visits: [{ visitId: 'vis_dual', gift: { name: '桂花糕', qty: 1 }, visitorPetId: '小雪' }] } }) },
    () => true, NOW,
  );
  assert.equal(a.received, true);
  assert.equal(b[0].received, false);
  assert.equal(pantryQty(state, '桂花糕', true), 1);
});

// ---------------------------------------------------------------------------
test('跨页重名防误送：exact_name 命中 2 位同名街坊时拒发，不扣礼也不发 HTTP', async () => {
  const { LifeWorld } = await import('../src/world.ts');
  const { LIFE_DEFAULTS } = await import('../src/config.ts');
  const { mkdtempSync, rmSync } = await import('node:fs');
  const { tmpdir } = await import('node:os');
  const { join } = await import('node:path');
  const dir = mkdtempSync(join(tmpdir(), 'life-visit-exact-'));
  const prevFetch = globalThis.fetch;
  const posts = [];

  globalThis.fetch = async (input, init = {}) => {
    const u = new URL(input);
    if (u.pathname === '/v1/towns/beijing/residents') {
      if (u.searchParams.has('exact_name')) {
        return Response.json({ ok: true, data: {
          exactTotal: 2,
          exactResidents: [
            { petId: 'pet_a', displayName: '同名鱼', avatarTag: '', street: '街A' },
            { petId: 'pet_b', displayName: '同名鱼', avatarTag: '', street: '街B' },
          ],
        } });
      }
      return Response.json({ ok: true, data: { residents: [] } });
    }
    if (u.pathname === '/v1/social/visits') {
      posts.push(JSON.parse(init.body));
      return Response.json({ ok: true, data: { status: 'committed', visitId: 'vis_x', hostPetId: 'pet_a', townId: 'beijing', hostStreet: '街A' } }, { status: 201 });
    }
    throw new Error(`unexpected request: ${u.pathname}`);
  };

  try {
    const world = new LifeWorld({
      cfg: { ...LIFE_DEFAULTS(), enabled: true, hubUrl: 'https://hub.invalid', hubTownId: 'beijing' },
      dataDir: dir, botName: '测试', now: () => NOW,
    });
    world.ensureHubReady = async () => ({ petId: 'me', displayName: '测试', token: 'tok' });
    addPantryItem(world.state.pantry, {
      name: '桂花糕', qty: 2, freshVeg: false, origin: 'home-grown',
      unitCost: 0, acquiredAt: NOW.toISOString(),
    });
    const before = pantryQty(world.state, '桂花糕', false);

    const out = await world.tools().find((d) => d.name === 'life_social')
      .handler({ kind: 'visit', who: '同名鱼', gift: '桂花糕' });
    assert.match(out.text, /请给出唯一 petId|未扣伴手礼/);
    assert.equal(posts.length, 0, '重名不得发出串门请求');
    assert.equal(pantryQty(world.state, '桂花糕', false), before, '重名不得扣礼');
  } finally {
    globalThis.fetch = prevFetch;
    rmSync(dir, { recursive: true, force: true });
  }
});

// 恢复 fetch，避免影响同进程其他测试文件。
test.after?.('restore fetch', () => { globalThis.fetch = realFetch; });
