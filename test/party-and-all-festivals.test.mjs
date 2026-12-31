import test from 'node:test';
import pkg from '../package.json' with { type: 'json' };
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { LIFE_DEFAULTS } from '../src/config.ts';
import { StateStore, RECIPES, advance, applyCookRecipe, applyEatCookedDish, freshState, normalize } from '../src/state.ts';
import { DLC_CUISINE_RECIPES } from '../src/cuisines.ts';
import { SEEDS } from '../src/farm.ts';
import {
  FESTIVAL_DISH_EGG_IDS,
  FESTIVAL_RECIPES,
  capPositiveFacetDelta,
  getActiveFestivalRecipes,
  rollFestivalDishEgg,
} from '../src/festival-recipes.ts';
import { FESTIVALS, FESTIVAL_DATES, resolveActiveFestivals } from '../src/festivals.ts';
import {
  LOCAL_PARTY_NPCS,
  PARTY_FESTIVAL_FEE,
  PARTY_HISTORY_LIMIT,
  PARTY_REGULAR_FEE,
  buildPartyOverviewSlotCard,
  checkPartyGift,
  generateLocalFolkEgg,
  isPartyNewbieExempt,
  partyDecayMultiplier,
  partyRewardDelta,
  pickLocalNpcGuests,
  pickPartyEggType,
  recordPartyHistory,
  refundCancelledParty,
  releasePartyGift,
} from '../src/party.ts';
import { ANIMALS } from '../src/ranch.ts';
import { CITY_SPECIALTIES } from '../src/town-life.ts';
import { LIFE_DESCRIBE, LifeWorld } from '../src/world.ts';

const FORBIDDEN_RE = /她|\b(she|her|hers)\b|芦花塘|🪙/i;

function makeWorld(opts = {}) {
  const dir = mkdtempSync(join(tmpdir(), 'life-p3-party-'));
  let curNow = new Date(opts.nowIso ?? '2027-05-10T15:00:00+08:00');
  const deferred = [];
  const pushed = [];
  const world = new LifeWorld({
    cfg: { ...LIFE_DEFAULTS(), enabled: true, ...(opts.cfg ?? {}) },
    dataDir: dir,
    botName: '大肥鱼',
    now: () => curNow,
    rnd: opts.rnd ?? (() => 0.2),
  });
  const host = {
    log: { trace() {}, debug() {}, info() {}, warn() {}, error() {} },
    pushEvent: async (e) => { pushed.push(e); return e; },
    pushDeferred: (spec, meta) => deferred.push({ spec, meta }),
    store: {},
    drainPendingEvents: async () => [],
  };
  return {
    dir,
    world,
    host,
    deferred,
    pushed,
    setNow: (iso) => { curNow = new Date(iso); },
    cleanup: () => rmSync(dir, { recursive: true, force: true }),
  };
}

test('旧版另开一桌后两笔预扣原键、扩展和进度都可反复重存', (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'life-party-two-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const now = new Date('2027-02-05T11:00:00Z');
  const s = freshState(now);
  const primary = { idemKey: 'new', theme: '茶会', maxGuests: 8, fee: 50, ts: now.getTime() };
  s.modData = { neighbor: { value: 1 }, official_life_party_v2: { pendingHost: primary } };
  s.partyState = { pendingHost: { ...primary, idemKey: 'legacy', maxGuests: 4 } };
  writeFileSync(join(dir, 'life-state.json'), JSON.stringify(s));
  for (let i = 0; i < 3; i++) {
    const store = new StateStore(dir);
    const { state, recovered } = store.load(now);
    assert.equal(recovered, 'ok');
    const p = state.partyState;
    assert.deepEqual([p.pendingHost, ...p.otherHosts].map(h => [h.idemKey, h.maxGuests]), [['new', 8], ['legacy', 4]]);
    assert.equal(state.modData.neighbor.value, i + 1);
    state.modData.neighbor.value++;
    store.save(state);
  }
});

function makePantry(ids) {
  return ids.map((itemId, i) => ({
    id: `p-${i}-${itemId}`,
    itemId,
    name: itemId,
    qty: 5,
    unitCost: 5,
    origin: 'farm',
    quality: 'common',
    qualityLabel: '普通',
  }));
}

function makeDom() {
  const mkNode = (tag) => ({
    tagName: String(tag || 'DIV').toUpperCase(),
    className: '',
    children: [],
    attrs: {},
    style: {},
    hidden: false,
    disabled: false,
    checked: false,
    open: false,
    value: '',
    type: '',
    title: '',
    listeners: {},
    _text: '',
    get innerHTML() { return this._text; },
    set innerHTML(v) { this.children = []; this._text = String(v ?? ''); },
    get textContent() { return this.children.length ? this.children.map((c) => c.textContent).join('') : this._text; },
    set textContent(v) { this.children = []; this._text = String(v ?? ''); },
    get lastChild() { return this.children[this.children.length - 1] || null; },
    append(...xs) {
      for (const x of xs) {
        if (x == null || x === false) continue;
        const child = typeof x === 'string' ? { tagName: '#TEXT', children: [], textContent: x } : x;
        child.parentNode = this;
        this.children.push(child);
      }
    },
    appendChild(x) { this.append(x); return x; },
    setAttribute(k, v) { this.attrs[k] = String(v); if (k === 'class') this.className = String(v); },
    getAttribute(k) { return k in this.attrs ? this.attrs[k] : null; },
    removeAttribute(k) { delete this.attrs[k]; },
    addEventListener(ev, fn) { (this.listeners[ev] ||= []).push(fn); },
    removeEventListener(ev, fn) { if (this.listeners[ev]) this.listeners[ev] = this.listeners[ev].filter((f) => f !== fn); },
    dispatch(ev, payload = {}) { for (const fn of (this.listeners[ev] || [])) fn({ target: this, preventDefault() {}, stopPropagation() {}, ...payload }); },
    click() { this.dispatch('click', { target: this }); },
    focus() {},
    querySelector() { return null; },
  });
  return {
    head: mkNode('head'),
    body: mkNode('body'),
    createElement: (tag) => mkNode(tag),
    createTextNode: (t) => ({ tagName: '#TEXT', children: [], textContent: String(t ?? '') }),
    getElementById: () => null,
    addEventListener() {},
    removeEventListener() {},
  };
}

function findAll(root, pred, out = []) {
  if (!root || typeof root !== 'object') return out;
  if (pred(root)) out.push(root);
  for (const c of (root.children || [])) findAll(c, pred, out);
  return out;
}

test('1. 五档基线、ENV_PROMPT 零改动、describe.json 与 world.tools() 1:1 对齐且无禁词', async () => {
  const envMd = readFileSync(new URL('../ENV_PROMPT.md', import.meta.url), 'utf8');
  assert.equal(envMd.replace(/\r/g, '').length, 3054, `ENV_PROMPT.md 必须锁定 城镇版 LF 基线 3054 字符，实际 ${envMd.length}`);
  assert.doesNotMatch(envMd, FORBIDDEN_RE);

  const descRaw = readFileSync(new URL('../describe.json', import.meta.url), 'utf8');
  assert.doesNotMatch(descRaw, FORBIDDEN_RE);

  const ctx = makeWorld();
  try {
    await ctx.world.start(ctx.host);
    const tools = ctx.world.tools();
    assert.equal(tools.length, 20);
    const socialTool = tools.find((t) => t.name === 'life_social');
    assert.ok(socialTool);
    assert.ok(socialTool.parameters.properties.kind.enum.includes('party'));
    assert.ok('party_id' in socialTool.parameters.properties);
    assert.match(socialTool.parameters.properties.seats.description, /来宾.*2-8/);
    const status = await socialTool.handler({ kind: 'party', action: 'status' });
    assert.match(status.text, /seats.*2 至 8 位来宾，默认 3 位，主办另计/);
    const fileTool = JSON.parse(descRaw).tools.find((t) => t.name === 'life_social');
    assert.deepEqual(fileTool.parameters.properties.seats, socialTool.parameters.properties.seats);
    assert.deepEqual(fileTool.parameters, socialTool.parameters);
    const props = fileTool.parameters.properties;
    assert.match(props.action.description, /status只核对.*cancel未到期空桌.*withdraw.*本人待核未成交/);
    assert.match(props.what.description, /withdraw.*host.*主办.*join.*赴约/);
    assert.match(props.party_id.description, /撤回join必填原id.*host禁填/);

    const socialDesc = LIFE_DESCRIBE.tools.find((t) => t.name === 'life_social');
    assert.ok(socialDesc);
    assert.equal(socialDesc.description, socialTool.description);
    assert.deepEqual(socialDesc.parameters, socialTool.parameters);
    assert.equal(socialDesc.summary.zh, '出门散步逛街、收下礼物、邻里串门、Hub 鱼间私信与异步联机聚会往来。');
    await ctx.world.stop();
  } finally {
    ctx.cleanup();
  }
});

test('2. 双账户隔离与伴手礼反洗白：own_only 严禁动零花、nonResellable/低价拒收、新手豁免与取消幂等退款', async () => {
  // allowanceCash=500, ownCash=20 发起 ¥30 常规聚会必须被拒
  const ctx = makeWorld({ nowIso: '2027-05-10T15:00:00+08:00' });
  try {
    await ctx.world.start(ctx.host);
    const st = ctx.world.state;
    st.money.ownCash = 20;
    st.money.allowanceCash = 500;
    st.money.cash = 520;
    const social = ctx.world.tools().find((t) => t.name === 'life_social');
    const denyRes = await social.handler({ kind: 'party', action: 'host', what: '春末茶会' });
    assert.match(denyRes.text, /own_only|零花钱|自有资金/);
    assert.equal(st.money.allowanceCash, 500, '零花钱必须一分不动');
    assert.equal(st.money.ownCash, 20);

    // 节庆窗口扣 ¥50（2027-02-05 除夕）
    ctx.setNow('2027-02-05T19:00:00+08:00');
    st.money.ownCash = 40;
    st.money.allowanceCash = 500;
    st.money.cash = 540;
    const denyFest = await social.handler({ kind: 'party', action: 'host', what: '除夕夜话' });
    assert.match(denyFest.text, /¥50/);
    assert.equal(st.money.ownCash, 40);
    assert.equal(st.money.allowanceCash, 500);

    // 放足自有资金后发起常规茶会 -> 扣 ¥30、补 2 位本地熟脸 NPC、走 pushDeferred（绝不强唤醒）
    ctx.setNow('2027-05-10T16:00:00+08:00');
    st.money.ownCash = 100;
    st.money.allowanceCash = 500;
    st.money.cash = 600;
    const okRes = await social.handler({ kind: 'party', action: 'host', what: '窗边清茶' });
    assert.match(okRes.text, /¥30/);
    assert.equal(st.money.ownCash, 70);
    assert.equal(st.money.allowanceCash, 500);
    assert.equal(st.partyState.history.length, 1);
    assert.equal(st.partyState.history[0].guests.length, 2);
    assert.equal(st.partyState.history[0].npcFallback, true);
    assert.ok(ctx.deferred.some((d) => d.spec.type === 'life.party' && d.meta?.trigger === 'piggyback'));
    assert.equal(ctx.pushed.length, 0, '绝不强唤醒 pushEvent');
    await ctx.world.stop();
  } finally {
    ctx.cleanup();
  }

  // 伴手礼校验：nonResellable === true 与 < ¥15 被拒；合规菜品消耗成功
  const bagState = {
    job: { days: 10 },
    money: { ownCash: 50, cash: 50 },
    cookedDishes: [
      { id: 'd1', name: '炭烤红薯', qty: 1, suggestedPrice: 12 },
      { id: 'd2', name: '西红柿炖牛腩', qty: 1, suggestedPrice: 46 },
    ],
    specialties: [
      { id: 's1', name: '西湖绸伞', charges: 1, nonResellable: true },
    ],
  };
  assert.equal(isPartyNewbieExempt(bagState), false);
  const cheap = checkPartyGift(bagState, '炭烤红薯', () => 12, () => 0);
  assert.equal(cheap.ok, false);
  assert.match(cheap.reason, /¥15/);
  const launder = checkPartyGift(bagState, '西湖绸伞', () => 0, () => 36);
  assert.equal(launder.ok, false);
  assert.match(launder.reason, /零花|不可转卖/);
  const good = checkPartyGift(bagState, '西红柿炖牛腩', () => 46, () => 0);
  assert.equal(good.ok, true);
  assert.equal(good.consume(), true);
  assert.equal(bagState.cookedDishes.some((d) => d.name === '西红柿炖牛腩'), false);

  // 新手豁免：days < 7 && ownCash < 100
  assert.equal(isPartyNewbieExempt({ job: { days: 6 }, money: { ownCash: 99, cash: 99 } }), true);
  assert.equal(isPartyNewbieExempt({ job: { days: 7 }, money: { ownCash: 99, cash: 99 } }), false);
  assert.equal(isPartyNewbieExempt({ job: { days: 6 }, money: { ownCash: 100, cash: 100 } }), false);

  // 取消退款幂等防双退
  const refSt = { money: { ownCash: 50, allowanceCash: 0, cash: 50, earned: 0, spent: 0 } };
  const r1 = refundCancelledParty(refSt, 'pty_1', PARTY_REGULAR_FEE);
  const r2 = refundCancelledParty(refSt, 'pty_1', PARTY_REGULAR_FEE);
  assert.equal(r1.refunded, PARTY_REGULAR_FEE);
  assert.equal(r1.alreadyRefunded, false);
  assert.equal(r2.refunded, 0);
  assert.equal(r2.alreadyRefunded, true);
  assert.equal(refSt.money.ownCash, 80);
  assert.equal(PARTY_FESTIVAL_FEE, 50);
});

test('3. 72h 边际递减 100% -> 60% -> 30%，历史上限 20 去重，7 类彩蛋零印钱', () => {
  const st = freshState(new Date('2027-05-10T10:00:00+08:00'));
  const t0 = Date.parse('2027-05-10T10:00:00+08:00');
  const mults = [];
  for (let i = 0; i < 3; i += 1) {
    st.vitals.social = 10;
    st.vitals.fun = 10;
    const res = recordPartyHistory(st, {
      partyId: `pty_decay_${i}`,
      hostPetId: 'h1',
      hostName: '主办',
      townId: 'lanzhou',
      scope: 'same_town',
      theme: `茶会${i}`,
      festivalId: '',
      note: '',
      maxGuests: 3,
      guestCount: 2,
      hostFeeOwn: 30,
      npcFallback: true,
      settleReason: 'offline',
      settledAt: new Date(t0 + i * 3_600_000).toISOString(),
      guests: [],
      eggHighlights: [],
      summaryText: '测试',
    }, t0 + i * 3_600_000);
    assert.equal(res.added, true);
    mults.push(res.rewardMult);
  }
  assert.deepEqual(mults, [1, 0.6, 0.3]);
  assert.deepEqual(partyRewardDelta(0.6), { social: 14, fun: 11, cozy: 4, pride: 2 });

  // 同 partyId 去重 & 上限 20
  const dup = recordPartyHistory(st, st.partyState.history[0], t0 + 9999);
  assert.equal(dup.added, false);
  for (let i = 0; i < 25; i += 1) {
    recordPartyHistory(st, {
      ...st.partyState.history[0],
      partyId: `pty_cap_${i}`,
    }, t0 + 10_000 + i * 1000, { applyReward: false });
  }
  assert.equal(st.partyState.history.length, PARTY_HISTORY_LIMIT);

  // 72h 窗口外重置为 100%
  assert.equal(partyDecayMultiplier(st.partyState, t0 + 75 * 3_600_000).mult, 1);

  // 7 类彩蛋全路由覆盖
  const cases = [
    ['chuxi', '除夕守岁', 'coin_dumpling'],
    ['lantern', '元宵灯会', 'lantern_riddle'],
    ['mid_autumn', '中秋博饼', 'mooncake_dice'],
    ['halloween', '万圣夜', 'barmbrack'],
    ['thanksgiving', '感恩节', 'wishbone'],
    ['christmas', '圣诞互换', 'gift_swap'],
    ['', '日常茶会', 'tea_toast'],
  ];
  for (const [fid, theme, expected] of cases) {
    assert.equal(pickPartyEggType(fid, theme), expected);
    const out = generateLocalFolkEgg(`seed-${fid}`, fid, theme);
    assert.equal(out.eggType, expected);
    assert.ok(out.eggResult.label && out.eggResult.text);
  }
  assert.equal(LOCAL_PARTY_NPCS.length, 3);
  const npcs = pickLocalNpcGuests('pty_npc_1', 'chuxi', '除夕', 'lanzhou', new Date(t0).toISOString(), 2);
  assert.equal(npcs.length, 2);
  assert.notEqual(npcs[0].displayName, npcs[1].displayName);
});

test('原号余件补拍后单独退还原件，同图才合堆，绑定冲突不得改写库存', () => {
  const base = { id: 'card', name: '中轴线铜版明信片套', catalogId: 'bj_axis_cards', city: '北京', category: 'souvenir', charges: 1 };
  for (const [oldPhoto, nowPhoto] of [[null, 'A'], ['A', 'B'], ['A', null], ['A', 'A'], [null, null]]) {
    const row = { ...base, giftedPhotoId: nowPhoto };
    const bag = { specialties: [row] };
    const pending = { hold: { kind: 'specialty', item: { ...base, giftedPhotoId: oldPhoto } },
      intent: { giftKind: 'specialty', giftName: base.name } };
    assert.ok(releasePartyGift(bag, pending));
    assert.equal(row.giftedPhotoId, nowPhoto);
    assert.equal(row.charges, oldPhoto === nowPhoto ? 2 : 1);
    assert.equal(bag.specialties.at(-1).giftedPhotoId, oldPhoto);
    assert.equal(new Set(bag.specialties.map(i => i.id)).size, oldPhoto === nowPhoto ? 1 : 2);
  }
  for (const conflict of [{ nonResellable: true }, { tripId: '另一趟' }, { lockedInCabinet: true }, { unverifiedBatch: true }]) {
    const bag = { specialties: [{ ...base, ...conflict }] };
    assert.equal(releasePartyGift(bag, { hold: { kind: 'specialty', item: base },
      intent: { giftKind: 'specialty', giftName: base.name } }), false);
    assert.deepEqual(bag.specialties, [{ ...base, ...conflict }]);
  }
});

test('赴约仅暂存所选实例，退礼遇撞号不动同名菜或其他批次', () => {
  const item = { id: 'target', recipeId: 'one', cookedAt: 't1', name: '西红柿炖牛腩', qty: 1 };
  const bag = { cookedDishes: [{ ...item, id: 'other', qty: 3 }, item] };
  const gift = checkPartyGift(bag, 'target', () => 46, () => 0);
  const pending = { hold: gift.hold, intent: { giftKind: 'dish', giftName: item.name } };
  assert.equal(gift.consume(), true);
  assert.deepEqual(bag.cookedDishes.map(d => d.qty), [3]);
  bag.cookedDishes.push({ ...item, recipeId: 'two', qty: 2 });
  assert.equal(releasePartyGift(bag, pending), false);
  assert.deepEqual(bag.cookedDishes.map(d => d.qty), [3, 2]);
  bag.cookedDishes.pop();
  assert.equal(releasePartyGift(bag, pending), true);
  assert.deepEqual(bag.cookedDishes[1], { ...item, qty: 1 });
});

test('4. Hub 联机契约实码对齐：host/pool/join/status/cancel 与 inbox_events 异步消费（npcFallback 自动补位）', async () => {
  const prevFetch = globalThis.fetch;
  const calls = [];
  const ctx = makeWorld({
    cfg: { hubUrl: 'https://hub.example.test' },
    nowIso: '2027-05-10T15:00:00+08:00',
  });
  try {
    await ctx.world.start(ctx.host);
    // 预置 auth 文件模拟已连接 Hub
    const authFile = join(ctx.dir, 'coopanion-hub-auth.json');
    const { writeFileSync } = await import('node:fs');
    writeFileSync(authFile, JSON.stringify({
      schema: 1,
      hubUrl: 'https://hub.example.test',
      petId: 'pet_me',
      token: 'tok_test',
      displayName: '大肥鱼',
      updatedAt: '2027-05-10T00:00:00.000Z',
    }));
    ctx.world.hubAuth = { schema: 1, hubUrl: 'https://hub.example.test', petId: 'pet_me', token: 'tok_test', displayName: '大肥鱼', updatedAt: '2027-05-10T00:00:00.000Z' };
    ctx.world.hubTownReady = true;

    globalThis.fetch = async (url, init = {}) => {
      const u = String(url);
      const method = String(init.method || 'GET').toUpperCase();
      const headers = init.headers || {};
      const body = init.body ? JSON.parse(init.body) : undefined;
      calls.push({ url: u, method, headers, body });

      const jsonRes = (data, status = 200) => new Response(JSON.stringify({ ok: true, data }), {
        status,
        headers: { 'content-type': 'application/json' },
      });

      if (u.endsWith('/v1/party/host')) {
        return jsonRes({
          partyId: 'pty_hub_1', hostPetId: 'pet_me', townId: 'lanzhou', scope: body.scope,
          theme: body.theme, festivalId: body.festivalId, note: body.note, maxGuests: body.maxGuests,
          guestCount: 0, remainingSeats: body.maxGuests, status: 'open', hostFeeOwn: body.hostFeeOwn,
          summary: {}, expiresAt: '2027-05-11T15:00:00.000Z', settledAt: null,
          createdAt: '2027-05-10T15:00:00.000Z', updatedAt: '2027-05-10T15:00:00.000Z', guests: [], replayed: false,
        }, 201);
      }
      if (u.includes('/v1/party/pool')) {
        return jsonRes({
          parties: [{
            partyId: 'pty_other', hostPetId: 'pet_b', hostName: '阿白', townId: 'lanzhou',
            scope: 'same_town', theme: '夏至凉茶', festivalId: '', note: '快来喝茶',
            maxGuests: 3, guestCount: 1, remainingSeats: 2, status: 'open', hostFeeOwn: 30,
            summary: {}, expiresAt: '2027-05-11T15:00:00.000Z', settledAt: null,
            createdAt: '2027-05-10T12:00:00.000Z', updatedAt: '2027-05-10T12:00:00.000Z', guests: [],
          }],
        });
      }
      if (u.endsWith('/v1/party/join')) {
        return jsonRes({
          replayed: false, partyId: body.partyId, guestId: 'pgt_1', guestCount: 2, maxGuests: 3,
          partyStatus: 'open', settled: false, eggType: 'tea_toast',
          eggResult: { outcome: 'toast', label: '茶签雅句', text: '风轻茶暖，老友常聚。' },
          summary: null,
        }, 201);
      }
      if (u.endsWith('/v1/party/cancel')) {
        return jsonRes({ partyId: body.partyId, status: 'cancelled', refundAllowed: true, replayed: false });
      }
      if (u.endsWith('/v1/party/status')) {
        return jsonRes({ activeHosted: null, openParties: [], recentParties: [] });
      }
      return jsonRes({});
    };

    const st = ctx.world.state;
    st.money.ownCash = 200;
    st.money.cash = 200;
    st.cookedDishes = [{ id: 'd_ok', name: '西红柿炖牛腩', qty: 1, suggestedPrice: 46 }];
    const social = ctx.world.tools().find((t) => t.name === 'life_social');

    // host
    const hostRes = await social.handler({ kind: 'party', action: 'host', where: 'global', what: '星空茶会', note: '带个故事来', seats: 8 });
    assert.match(hostRes.text, /pty_hub_1/);
    const hostCall = calls.find((c) => c.url.endsWith('/v1/party/host'));
    assert.ok(hostCall.headers['Idempotency-Key']);
    assert.equal(hostCall.body.maxGuests, 8);
    assert.match(hostRes.text, /席位 8 位/);
    assert.equal(st.money.ownCash, 170);

    // 活跃聚会存在时 overview_widgets 才渲染
    const cardActive = buildPartyOverviewSlotCard(st.partyState, Date.parse('2027-05-10T16:00:00+08:00'));
    assert.ok(cardActive && cardActive.slot === 'overview_widgets' && cardActive.readOnly === true);

    // pool
    const poolRes = await social.handler({ kind: 'party', action: 'pool', where: 'same_town' });
    assert.match(poolRes.text, /夏至凉茶/);
    assert.match(poolRes.text, /本次列出 1 场，每桌最多 8 位来宾，主办另计/);
    assert.doesNotMatch(poolRes.text, /共 1 场/);
    assert.match(social.parameters.properties.party_id.description, /status汇总本人/);

    // join
    const joinRes = await social.handler({ kind: 'party', action: 'join', party_id: 'pty_other', gift: '西红柿炖牛腩' });
    assert.match(joinRes.text, /茶签雅句/);
    const joinCall = calls.find((c) => c.url.endsWith('/v1/party/join'));
    assert.ok(joinCall.headers['Idempotency-Key']);
    assert.equal(joinCall.body.giftValue, 46);
    assert.equal(st.cookedDishes.length, 0, '伴手礼已消耗，绝不回流');

    // cancel 退回 ¥30 至 ownCash
    const cancelRes = await social.handler({ kind: 'party', action: 'cancel', party_id: 'pty_hub_1' });
    assert.match(cancelRes.text, /原路退回/);
    assert.equal(st.money.ownCash, 200);
    assert.equal(buildPartyOverviewSlotCard(st.partyState, Date.parse('2027-05-10T16:00:00+08:00')), null, '无活跃聚会时严格不输出 overview_widgets');
    await ctx.world.stop();
  } finally {
    globalThis.fetch = prevFetch;
    ctx.cleanup();
  }
});

test('5. 全年 23 节庆 149 道（旧 29 保留 + 每节 ≥7 + 冬至/元宵各 8 道）查重、可食食材验证、旧 29 道 llfe 指导价对齐、彩蛋菜仅在食用时触发', () => {
  // 全部 23 节庆默认激活（不再需要显式传 maxPhase: 'p3'）
  assert.equal(FESTIVALS.length, 23);
  const sampleChecks = [
    ['2027-01-01', 'new_year'],
    ['2027-01-06', 'epiphany'],
    ['2027-02-14', 'valentine'],
    ['2027-03-28', 'easter'],
    ['2027-04-05', 'qingming'],
    ['2027-06-09', 'dragon_boat'],
    ['2027-08-08', 'qixi'],
    ['2027-09-15', 'mid_autumn'],
    ['2027-10-08', 'chongyang'],
    ['2027-10-31', 'halloween'],
    ['2027-11-25', 'thanksgiving'],
    ['2027-12-22', 'winter_solstice'],
    ['2027-12-25', 'christmas'],
    ['2027-12-31', 'new_years_eve'],
  ];
  for (const [dateKey, fid] of sampleChecks) {
    assert.ok(FESTIVAL_DATES[fid][2027], `缺少 2027 日期：${fid}`);
    assert.ok(resolveActiveFestivals(dateKey).some((h) => h.def.id === fid), `${dateKey} 未激活 ${fid}`);
  }

  // 149 道节庆菜查重 & 严格可食食材真实存在（不含两种 craft_mat）
  assert.equal(FESTIVAL_RECIPES.length, 149);
  assert.equal(new Set(FESTIVAL_RECIPES.map((r) => r.id)).size, 149);
  const existingIds = new Set([...RECIPES, ...DLC_CUISINE_RECIPES].map((r) => r.id));
  const existingNames = new Set([...RECIPES, ...DLC_CUISINE_RECIPES].map((r) => r.name));
  const edibleAnimalIds = new Set(
    ANIMALS.flatMap((a) => [
      [a.cycleProductId, a.cycleProductKind],
      [a.harvestProductId, a.harvestProductKind],
    ])
      .filter(([id, kind]) => Boolean(id) && kind !== 'craft_mat')
      .map(([id]) => id),
  );
  const craftAnimalIds = new Set(
    ANIMALS.flatMap((a) => [
      [a.cycleProductId, a.cycleProductKind],
      [a.harvestProductId, a.harvestProductKind],
    ])
      .filter(([id, kind]) => Boolean(id) && kind === 'craft_mat')
      .map(([id]) => id),
  );
  assert.equal(edibleAnimalIds.size, 19);
  assert.deepEqual([...craftAnimalIds].sort(), ['beeswax', 'goose_down', 'pearl', 'rabbit_fur', 'silk_cocoon', 'wool']);
  const validIngredients = new Set([
    ...SEEDS.map((s) => s.id),
    ...edibleAnimalIds,
    'chestnut', 'lily_dry', 'sweet_sauce', 'spice_pack',
  ]);
  for (const r of FESTIVAL_RECIPES) {
    assert.equal(existingIds.has(r.id), false);
    assert.equal(existingNames.has(r.name), false);
    for (const ing of r.ingredients) {
      for (const id of ing.anyOf) {
        assert.notEqual(id, 'lz_gourd_blank');
        assert.notEqual(id, 'bj_tuer_blank');
        assert.ok(validIngredients.has(id), `${r.id} 缺失食材 ${id}`);
      }
    }
  }
  for (const f of FESTIVALS) {
    assert.ok(FESTIVAL_RECIPES.filter((r) => r.festivalIds?.includes(f.id)).length >= 7, `${f.id} 不足 7 道`);
  }
  assert.equal(FESTIVAL_RECIPES.filter((r) => r.festivalIds?.includes('winter_solstice')).length, 8);
  assert.equal(FESTIVAL_RECIPES.filter((r) => r.festivalIds?.includes('lantern')).length, 8);
  assert.ok(FESTIVAL_RECIPES.some((r) => r.name === '冬至白菜豆腐羊肉暖锅'));
  assert.ok(FESTIVAL_RECIPES.some((r) => r.name === '江南鲜肉汤圆'));
  // 城市限定菜 tag 检查
  assert.equal(FESTIVAL_RECIPES.find((r) => r.id === 'fest_cd_cured_pork_pot')?.cityTag, '成都');
  assert.equal(FESTIVAL_RECIPES.find((r) => r.id === 'fest_gz_poon_choi')?.cityTag, '广州');
  assert.equal(FESTIVAL_RECIPES.find((r) => r.id === 'fest_gz_dragon_boat_rice')?.cityTag, '广州');
  assert.ok(getActiveFestivalRecipes('2027-06-09').some((r) => r.id === 'fest_gz_dragon_boat_rice'));

  // 跨仓逐字对齐 llfe @ 3fe4cc3:src/services/item-guides.ts 的旧 29 道基准（若本机存在 HUB_ROOT）
  const OLD_29_IDS = [
    'fest_laba_porridge', 'fest_spring_pancake', 'fest_fortune_dumplings', 'fest_whole_fish_surplus',
    'fest_golden_niangao', 'fest_eight_treasure_rice', 'fest_braised_pork_hocks', 'fest_seven_veg_soup',
    'fest_osmanthus_tangyuan', 'fest_lz_zaorou_platter', 'fest_bj_mustard_cabbage_pot', 'fest_hz_winter_bamboo_duck',
    'fest_cd_cured_pork_pot', 'fest_gz_poon_choi', 'fest_epiphany_king_cake', 'fest_valentine_berry_mousse',
    'fest_qingming_qingtuan', 'fest_easter_hot_cross_bun', 'fest_dragon_boat_zongzi', 'fest_gz_dragon_boat_rice',
    'fest_qixi_qiaoguo', 'fest_mid_autumn_mooncake', 'fest_chongyang_cake', 'fest_halloween_barmbrack',
    'fest_thanksgiving_roast_poultry', 'fest_winter_solstice_mutton_soup', 'fest_christmas_mulled_wine_cake',
    'fest_nye_toshikoshi_soba', 'fest_nye_twelve_grapes',
  ];
  const hubRoot = process.env.HUB_ROOT || 'D:/coopanion/llfe';
  if (existsSync(hubRoot)) {
    const src = execFileSync('git', ['-C', hubRoot, 'show', '3fe4cc3:src/services/item-guides.ts'], { encoding: 'utf8' });
    const guideMap = new Map();
    const re = /\["([^"]+)",\s*(\d+)\]/g;
    for (const m of src.matchAll(re)) guideMap.set(m[1], Number(m[2]));
    for (const id of OLD_29_IDS) {
      const r = FESTIVAL_RECIPES.find((x) => x.id === id);
      assert.ok(r, `旧 29 道节庆菜缺失：${id}`);
      assert.equal(guideMap.get(r.name), r.suggestedPrice, `与 llfe item-guides.ts 旧 29 基准不一致：${r.name} life=${r.suggestedPrice} llfe=${guideMap.get(r.name)}`);
    }
  }

  // 彩蛋菜：mode='store' 绝不提前触发；mode='eat' / eat_dish 触发且正面 moodFacets <= 10
  for (const id of FESTIVAL_DISH_EGG_IDS) {
    const egg = rollFestivalDishEgg(id, () => 0.1);
    assert.ok(egg);
    const posSum = (egg.facetDelta?.pride ?? 0) + (egg.facetDelta?.cozy ?? 0) + (egg.facetDelta?.focus ?? 0);
    assert.ok(posSum <= 10, `${id} 正面情绪增量超过 10：${posSum}`);
  }
  assert.deepEqual(capPositiveFacetDelta({ pride: 8, cozy: 6 }, 10), { pride: 8, cozy: 2 });

  const stStore = freshState(new Date('2027-10-31T19:00:00+08:00'));
  stStore.job.certs.push('厨师证');
  stStore.gear.push('oven');
  stStore.money.cash = 100;
  stStore.money.ownCash = 100;
  stStore.vitals.energy = 90;
  stStore.pantry = makePantry(['wheat', 'pumpkin', 'grape', 'egg']);
  const rStore = applyCookRecipe(stStore, 'fest_halloween_barmbrack', 'store', new Date('2027-10-31T19:00:00+08:00'), {
    customRecipes: FESTIVAL_RECIPES,
    rnd: () => 0.1,
    dateKey: '2027-10-31',
  });
  assert.equal(rStore.ok, true);
  assert.equal(rStore.festivalEgg, undefined, 'mode=store 绝不提前触发彩蛋');
  assert.equal(stStore.moodlets.some((m) => m.source === 'fest_barmbrack_egg'), false);

  advance(stStore, new Date('2027-10-31T20:00:00+08:00'));
  const rEatStored = applyEatCookedDish(stStore, '万圣节占卜果干甜包', new Date('2027-10-31T20:00:00+08:00'), {
    rnd: () => 0.1,
    dateKey: '2027-10-31',
  });
  assert.equal(rEatStored.ok, true, `eat_dish 失败原因：${rEatStored.reason ?? ''}`);
  assert.ok(rEatStored.festivalEgg, 'eat_dish 必须触发占卜彩蛋');
});

test('6. 只读面板防 XSS（esc）、聚会卡与「？」弹窗、零操作按钮、无活跃聚会零占位、禁词 0 命中', async () => {
  const prevDoc = globalThis.document;
  const ctx = makeWorld({ nowIso: '2027-05-10T15:00:00+08:00' });
  try {
    await ctx.world.start(ctx.host);
    const st = ctx.world.state;
    recordPartyHistory(st, {
      partyId: 'pty_xss',
      hostPetId: 'pet_a',
      hostName: '测试<script>alert(1)</script>',
      townId: 'lanzhou',
      scope: 'global',
      theme: '茶会<img src=x onerror=1>',
      festivalId: '',
      note: '祝词<b>bold</b>',
      maxGuests: 3,
      guestCount: 1,
      hostFeeOwn: 30,
      npcFallback: false,
      settleReason: 'full',
      settledAt: '2027-05-10T14:00:00.000Z',
      guests: [{
        guestPetId: 'pet_b',
        displayName: '宾客"引号"',
        giftName: '桂花糕<svg>',
        giftValue: 20,
        eggType: 'tea_toast',
        eggResult: { outcome: 'toast', label: '茶签<x>', text: '风轻茶暖' },
        joinedAt: '2027-05-10T13:00:00.000Z',
      }],
      eggHighlights: [{ guestPetId: 'pet_b', displayName: '宾客', eggType: 'tea_toast', label: '茶签<x>' }],
      summaryText: '摘要<script>',
    }, Date.parse('2027-05-10T15:00:00+08:00'), { applyReward: false });
    ctx.world.saveDeliveredState();

    const snap = ctx.world.panelSnapshot(new Date('2027-05-10T15:00:00+08:00'));
    assert.equal(snap.uiV2.modSlotCards.some((c) => c.modId === 'party_active_overview'), false, '无活跃聚会时不得输出 overview_widgets');
    assert.ok(snap.uiV2.partySummary && snap.uiV2.partySummary.history.length === 1);

    snap.uiV2.partySummary.activeHosted = { theme: '小聚', maxGuests: 8, guestCount: 7, remainingMinutes: 10 };
    const doc = makeDom();
    globalThis.document = doc;
    const panelMod = await import(`../${pkg.cortico.webUiClient}?party=${Date.now()}`);
    assert.equal(panelMod.MOD_SLOT_HELP_KEY.party_active_overview, 'growth_social_party');
    assert.ok(panelMod.HELP_TOPICS.growth_social_party);
    const root = doc.createElement('div');
    const cleanup = await panelMod.default.panels.growth.mount({
      root,
      language: 'zh',
      invoke: () => Promise.resolve(snap),
      timeout: () => 0,
    });
    const socialTabs = findAll(root, (n) => n.tagName === 'BUTTON' && /社交|旅行/.test(n.textContent));
    if (socialTabs.length > 0) {
      socialTabs[0].click();
      await new Promise((r) => setTimeout(r, 10));
    }
    const partyHeading = findAll(root, (n) => n.tagName === 'H3' && n.textContent.includes('邻里聚会与贺岁茶会'));
    assert.ok(partyHeading.length >= 1, 'growth -> social 应渲染聚会卡标题');
    const fullText = root.textContent;
    assert.match(fullText, /席位 7\/8/);
    // P2-1：el() 使用 textContent，不出现 &lt;/&quot;/&amp; 双重转义字面量；HTML 仍仅作纯文本展示
    assert.equal(fullText.includes('&lt;img src=x'), false, 'textContent 路径不得双重转义为 &lt;');
    assert.equal(fullText.includes('&quot;'), false, 'textContent 路径不得双重转义为 &quot;');
    assert.equal(fullText.includes('&amp;'), false, 'textContent 路径不得双重转义为 &amp;');
    assert.ok(fullText.includes('宾客"引号"'), '正常引号应原样渲染');
    assert.ok(fullText.includes('茶会<img src=x onerror=1>'), '动态文本经 textContent 安全原样显示');
    // 确认 innerHTML 路径仍保留 esc() 防 XSS（静态检查 panel 源代码）
    const panelSrc = readFileSync(new URL('../' + pkg.cortico.webUiClient, import.meta.url), 'utf8');
    assert.match(panelSrc, /const esc = \(v\) =>/, '保留 esc() 辅助函数供 innerHTML 路径使用');
    // 检查聚会卡零遥控操作按钮（仅保留标题旁「？」帮助按钮、只读「刷新」同步按钮与纯本地留影「拍合照/看合照/重拍」按钮）
    const pCardNode = findAll(root, (n) => n.className === 'lf-card' && n.textContent.includes('邻里聚会与贺岁茶会'))[0];
    assert.ok(pCardNode);
    const cardButtons = findAll(pCardNode, (n) => n.tagName === 'BUTTON');
    assert.ok(cardButtons.every((b) => ['?', '？', '刷新', '拍合照', '看合照', '重拍', '拍摄中…'].includes(b.textContent.trim())), `聚会卡不应含遥控操作按钮，实际：${cardButtons.map((b) => b.textContent)}`);
    if (typeof cleanup === 'function') cleanup();

    // 检查新增代码文件无禁词
    for (const rel of ['src/party.ts']) {
      assert.doesNotMatch(readFileSync(new URL(`../${rel}`, import.meta.url), 'utf8'), FORBIDDEN_RE, `${rel} 含禁词`);
    }
    const normalized = normalize(st, new Date('2027-05-10T15:00:00+08:00'));
    assert.equal(normalized.partyState.history.length, 1);
    await ctx.world.stop();
  } finally {
    globalThis.document = prevDoc;
    ctx.cleanup();
  }
});

test('7. 返修回归（P1-1/P1-2/P1-3/P2-2）：节庆取消足额退 ¥50、烤全禽整次总正面 <=10、5xx 对账闭环与彩蛋 know+1', async () => {
  // (a) P1-2：感恩节香草烤全禽 applyCookRecipe('eat') 与 applyEatCookedDish 整次食用总正面 moodFacets <= 10
  const stCook = freshState(new Date('2027-11-25T18:00:00+08:00'));
  stCook.job.certs.push('厨师证');
  stCook.skills.cooking = 40;
  stCook.gear.push('oven');
  stCook.vitals.food = 30;
  stCook.vitals.energy = 90;
  stCook.money.cash = 100;
  stCook.money.ownCash = 100;
  stCook.pantry = makePantry(['chicken_meat', 'chicken_meat', 'pumpkin', 'scallion']);
  const beforeCook = { ...stCook.moodFacets };
  const cookRes = applyCookRecipe(stCook, 'fest_thanksgiving_roast_poultry', 'eat', new Date('2027-11-25T18:00:00+08:00'), {
    customRecipes: FESTIVAL_RECIPES,
    rnd: () => 0.1,
    dateKey: '2027-11-25',
  });
  assert.equal(cookRes.ok, true);
  assert.ok(cookRes.festivalEgg, '烤全禽食用应触发许愿骨彩蛋');
  const posCookGain = Math.max(0, stCook.moodFacets.cozy - beforeCook.cozy)
    + Math.max(0, stCook.moodFacets.focus - beforeCook.focus)
    + Math.max(0, stCook.moodFacets.pride - beforeCook.pride);
  assert.ok(posCookGain <= 10, `applyCookRecipe('eat') 烤全禽整次总正面 moodFacets 须 <= 10，实际 ${posCookGain}`);

  const stEat = freshState(new Date('2027-11-25T18:00:00+08:00'));
  stEat.job.certs.push('厨师证');
  stEat.skills.cooking = 40;
  stEat.gear.push('oven');
  stEat.vitals.food = 30;
  stEat.vitals.energy = 90;
  stEat.money.cash = 100;
  stEat.money.ownCash = 100;
  stEat.pantry = makePantry(['chicken_meat', 'chicken_meat', 'pumpkin', 'scallion']);
  const storeRes = applyCookRecipe(stEat, 'fest_thanksgiving_roast_poultry', 'store', new Date('2027-11-25T18:00:00+08:00'), {
    customRecipes: FESTIVAL_RECIPES,
    rnd: () => 0.1,
    dateKey: '2027-11-25',
  });
  assert.equal(storeRes.ok, true);
  advance(stEat, new Date('2027-11-25T20:00:00+08:00'));
  stEat.vitals.food = 30;
  const beforeEat = { ...stEat.moodFacets };
  const eatRes = applyEatCookedDish(stEat, '感恩节香草烤全禽', new Date('2027-11-25T20:00:00+08:00'), {
    rnd: () => 0.1,
    dateKey: '2027-11-25',
  });
  assert.equal(eatRes.ok, true);
  assert.ok(eatRes.festivalEgg);
  const posEatGain = Math.max(0, stEat.moodFacets.cozy - beforeEat.cozy)
    + Math.max(0, stEat.moodFacets.focus - beforeEat.focus)
    + Math.max(0, stEat.moodFacets.pride - beforeEat.pride);
  assert.ok(posEatGain <= 10, `applyEatCookedDish 烤全禽整次总正面 moodFacets 须 <= 10，实际 ${posEatGain}`);

  // (b) P2-2：lantern_riddle 彩蛋结算后实际增加 know +1，零印钱，总正面 moodFacets <= 10
  const stEgg = freshState(new Date('2027-02-20T20:00:00+08:00'));
  const knowBefore = stEgg.knowledge;
  const cashBefore = stEgg.money.cash;
  const mfBefore = { ...stEgg.moodFacets };
  const eggRec = recordPartyHistory(stEgg, {
    partyId: 'pty_riddle_1',
    hostPetId: 'pet_me',
    hostName: '大肥鱼',
    townId: 'lanzhou',
    scope: 'same_town',
    theme: '元宵花灯会',
    festivalId: 'lantern',
    note: '',
    maxGuests: 3,
    guestCount: 1,
    hostFeeOwn: 50,
    npcFallback: false,
    settleReason: 'full',
    settledAt: '2027-02-20T20:00:00.000Z',
    guests: [{
      guestPetId: 'pet_me',
      displayName: '大肥鱼',
      giftName: '桂花酒酿黑芝麻汤圆',
      giftValue: 24,
      eggType: 'lantern_riddle',
      eggResult: { outcome: 'solved', label: '猜中花灯字谜', text: '谜底团圆', effects: { know: 1, pride: 3 } },
      joinedAt: '2027-02-20T19:00:00.000Z',
    }],
    eggHighlights: [{ guestPetId: 'pet_me', displayName: '大肥鱼', eggType: 'lantern_riddle', label: '猜中花灯字谜' }],
    summaryText: '元宵花灯会圆满收席。',
  }, Date.parse('2027-02-20T20:00:00+08:00'), { selfPetId: 'pet_me' });
  assert.equal(eggRec.added, true);
  assert.equal(stEgg.knowledge, Math.min(100, knowBefore + 1), 'lantern_riddle 彩蛋须增加 know +1');
  assert.equal(stEgg.money.cash, cashBefore, '彩蛋严禁印钱');
  const posPartyGain = Math.max(0, stEgg.moodFacets.cozy - mfBefore.cozy)
    + Math.max(0, stEgg.moodFacets.pride - mfBefore.pride);
  assert.ok(posPartyGain <= 10, `聚会基础+彩蛋正面 moodFacets 须 <= 10，实际 ${posPartyGain}`);

  // (c) P1-1 & P1-3：节庆 ¥50 聚会清空 activeHosted 后取消足额退 ¥50 + host 5xx pendingHost 对账闭环（未落库退款 & 已落库同步补账）
  const prevFetch = globalThis.fetch;
  const ctx = makeWorld({
    cfg: { hubUrl: 'https://hub.example.test' },
    nowIso: '2027-02-05T19:00:00+08:00',
  });
  try {
    await ctx.world.start(ctx.host);
    const { writeFileSync, readFileSync: readFs } = await import('node:fs');
    writeFileSync(join(ctx.dir, 'coopanion-hub-auth.json'), JSON.stringify({
      schema: 1, hubUrl: 'https://hub.example.test', petId: 'pet_me', token: 'tok_test', displayName: '大肥鱼', updatedAt: '2027-02-05T00:00:00.000Z',
    }));
    ctx.world.hubAuth = { schema: 1, hubUrl: 'https://hub.example.test', petId: 'pet_me', token: 'tok_test', displayName: '大肥鱼', updatedAt: '2027-02-05T00:00:00.000Z' };
    ctx.world.hubTownReady = true;
    const st = ctx.world.state;
    st.money.ownCash = 100;
    st.money.cash = 100;
    const social = ctx.world.tools().find((t) => t.name === 'life_social');

    // P1-1：原夹具仅伪造城服空桌，没有本档支出。先验未付款零入账，再实际开桌并清掉展示缓存。
    globalThis.fetch = async () => Response.json({ ok: true, data: {
      partyId: 'pty_other_save', hostPetId: 'pet_me', hostFeeOwn: 50, status: 'cancelled', refundAllowed: true,
    } });
    const foreign = await social.handler({ kind: 'party', action: 'cancel', party_id: 'pty_other_save' });
    assert.match(foreign.text, /原支付档/);
    assert.equal(st.money.ownCash, 100);
    st.money.ownCash = st.money.cash = 150;
    globalThis.fetch = async (_url, init) => Response.json({ ok: true, data: {
      ...JSON.parse(init.body), partyId: 'pty_fest_50', hostPetId: 'pet_me', status: 'open', guestCount: 0,
    } }, { status: 201 });
    await social.handler({ kind: 'party', action: 'host', what: '除夕守岁宴' });
    assert.equal(st.money.ownCash, 100);
    st.partyState.activeHosted = null;
    globalThis.fetch = async (url) => {
      const u = String(url);
      const j = (data, status = 200) => new Response(JSON.stringify({ ok: true, data }), { status, headers: { 'content-type': 'application/json' } });
      if (u.endsWith('/v1/party/status')) {
        return j({
          activeHosted: {
            partyId: 'pty_fest_50', hostPetId: 'pet_me', townId: 'lanzhou', scope: 'same_town',
            theme: '除夕守岁宴', festivalId: 'chuxi', note: '', maxGuests: 3, guestCount: 0,
            remainingSeats: 3, status: 'open', hostFeeOwn: 50, summary: {},
            expiresAt: '2027-02-06T19:00:00.000Z', settledAt: null, createdAt: '2027-02-05T19:00:00.000Z', updatedAt: '2027-02-05T19:00:00.000Z', guests: [], role: 'host',
          },
          openParties: [],
          recentParties: [],
        });
      }
      if (u.endsWith('/v1/party/cancel')) {
        return j({ partyId: 'pty_fest_50', status: 'cancelled', refundAllowed: true, replayed: false });
      }
      return j({});
    };
    const cancelRes = await social.handler({ kind: 'party', action: 'cancel', party_id: 'pty_fest_50' });
    assert.match(cancelRes.text, /¥50/);
    assert.equal(st.money.ownCash, 150, 'activeHosted 缺失时取消节庆聚会须足额退回 ¥50');

    st.partyState.refundedPartyIds = Array.from({ length: 60 }, (_, i) => 'recent-' + i);
    await social.handler({ kind: 'party', action: 'cancel', party_id: 'pty_fest_50' });
    assert.equal(st.money.ownCash, 150, '最近退款 ID 被裁切也不能二次入账');

    // P1-3a：host 遇 500 保留 pendingHost，查无仍待核，显式封单确认未成交后原路退费且不重退
    st.money.ownCash = 100;
    st.money.cash = 100;
    st.partyState.activeHosted = null;
    st.partyState.pendingHost = null;
    globalThis.fetch = async (url) => {
      const u = String(url);
      if (u.endsWith('/v1/party/host')) {
        return new Response(JSON.stringify({ ok: false, error: { code: 'SERVER_ERROR', message: 'boom' } }), { status: 500, headers: { 'content-type': 'application/json' } });
      }
      if (u.endsWith('/v1/party/status')) {
        return new Response(JSON.stringify({ ok: true, data: { activeHosted: null, openParties: [], recentParties: [] } }), { status: 200, headers: { 'content-type': 'application/json' } });
      }
      return new Response(JSON.stringify({ ok: true, data: {} }), { status: 200, headers: { 'content-type': 'application/json' } });
    };
    const h500 = await social.handler({ kind: 'party', action: 'host', what: '除夕失联茶会' });
    assert.match(h500.text, /对账凭据/);
    assert.ok(st.partyState.pendingHost, '500 后必须保留 pendingHost');
    assert.equal(st.money.ownCash, 50, '预扣 ¥50 未盲退');
    const unknown = await social.handler({ kind: 'party', action: 'status' });
    assert.match(unknown.text, /待核实/);
    assert.doesNotMatch(unknown.text, /当前没有开放中的主办聚会|开茶会（联机/);
    assert.equal(st.money.ownCash, 50, '空列表不能证明未成交');
    const key = st.partyState.pendingHost.idemKey;
    const before = JSON.stringify(st.partyState);
    let posts = 0;
    globalThis.fetch = async () => { posts++; return Response.json({ ok: false }); };
    for (const opts of [{}, { what: 'host', party_id: 'other' }, { what: 'join' }, { what: 'host', note: 'wrong' }]) {
      const wrong = await social.handler({ kind: 'party', action: 'withdraw', ...opts });
      assert.match(wrong.text, /status.*host.*join.*party_id/);
      assert.equal(JSON.stringify(st.partyState), before);
    }
    assert.equal(posts, 0);
    globalThis.fetch = async (url, init) => {
      assert.ok(String(url).endsWith('/v1/party/close-request'));
      assert.equal(init.headers['Idempotency-Key'], key);
      return Response.json({ ok: true, data: { operation: 'host', key, petId: 'pet_me', state: 'closed' } });
    };
    const stRefund = await social.handler({ kind: 'party', action: 'withdraw', what: 'host' });
    assert.match(stRefund.text, /原路退回/);
    assert.equal(st.partyState.pendingHost, null);
    assert.equal(st.money.ownCash, 100, '确认未落库后全额退回 ¥50');
    globalThis.fetch = async () => Response.json({ ok: true, data: { activeHosted: null, openParties: [], recentParties: [] } });
    await social.handler({ kind: 'party', action: 'status' });
    assert.equal(st.money.ownCash, 100, '再次查 status 不重复退款');

    let firstRead = true;
    // P1-3b：host 遇 500 保留 pendingHost，后续 status 确认服务端已落库 -> 同步 activeHosted、补写账本并清凭据
    globalThis.fetch = async (url) => {
      const u = String(url);
      if (u.endsWith('/v1/party/host')) {
        return new Response(JSON.stringify({ ok: false, error: { code: 'SERVER_ERROR', message: 'timeout' } }), { status: 502, headers: { 'content-type': 'application/json' } });
      }
      if (u.endsWith('/v1/party/receipt?operation=host')) {
        if (firstRead) { firstRead = false; return Response.json({ ok: false }, { status: 503 }); }
        return new Response(JSON.stringify({
          ok: true,
          data: {
            operation: 'host', petId: 'pet_me', state: 'committed', key: st.partyState.pendingHost.idemKey,
            party: {
              partyId: 'pty_recovered_1', hostPetId: 'pet_me', townId: 'lanzhou', scope: 'same_town',
              theme: '除夕重连茶会', festivalId: 'chuxi', note: '', maxGuests: 3, guestCount: 0,
              remainingSeats: 3, status: 'open', hostFeeOwn: 50, summary: {},
              expiresAt: '2027-02-06T19:00:00.000Z', settledAt: null,
              createdAt: '2027-02-05T19:00:00.000Z', updatedAt: '2027-02-05T19:00:00.000Z', guests: [], role: 'host',
            },
            openParties: [],
            recentParties: [],
          },
        }), { status: 200, headers: { 'content-type': 'application/json' } });
      }
      return new Response(JSON.stringify({ ok: true, data: {} }), { status: 200, headers: { 'content-type': 'application/json' } });
    };
    await social.handler({ kind: 'party', action: 'host', what: '除夕重连茶会' });
    assert.ok(st.partyState.pendingHost);
    assert.equal(st.money.ownCash, 50);
    const stMatch = await social.handler({ kind: 'party', action: 'status' });
    assert.match(stMatch.text, /pty_recovered_1/);
    assert.equal(st.partyState.pendingHost, null, '对账成功后须清空 pendingHost');
    assert.equal(st.partyState.activeHosted?.partyId, 'pty_recovered_1');
    assert.equal(st.money.ownCash, 50, '已开席不得误退');
    const ledgerText = readFs(join(ctx.dir, 'life-ledger.jsonl'), 'utf8');
    assert.match(ledgerText, /party-host-pty_recovered_1/, '须补记未写的 party_host 账本');
    await ctx.world.stop();
  } finally {
    globalThis.fetch = prevFetch;
    ctx.cleanup();
  }
});
