import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { LIFE_DEFAULTS } from '../src/config.ts';
import { LifeWorld } from '../src/world.ts';
import { freshState } from '../src/state.ts';
import { readLedgerV2 } from '../src/ledger.ts';
import { normDlcCompanionState } from '../src/dlc-companion.ts';
import {
  PET_BREEDS, PET_SITTER_PLANS, petSitterDailyFee, settlePetSitter, settlePetBoarding,
  resumePetTracking, hirePetSitter, unhirePetSitter, feedPet, petCompanion, adoptPet, formatPetStatus,
} from '../src/home-pets.ts';

const DAY = 86_400_000;
const HOME = { installed: true, readState: 'ok', phase: 'home' };

function petState(now, breeds = ['pet_orange_cat', 'pet_hamster'], ownCash = 1000) {
  const s = freshState(now);
  s.money.ownCash = ownCash;
  s.money.cash = ownCash + 500;
  s.money.allowanceCash = 500;
  s.dlcCompanion.pets.owned.push(...breeds.map((b, i) => ({
    id: `pet_${i + 1}`, breed: b, name: `小${i + 1}`, adoptedAtMs: now.getTime() - 30 * DAY, intimacy: 10, toys: [],
  })));
  return s;
}

function hire(s, plan, now) {
  assert.equal(hirePetSitter(s, plan, now).ok, true);
}

test('按只打包价：日粮+2/+4，只扣自有资金，记喂食日与亲密度，绝不动精力', () => {
  const expect = { pet_orange_cat: [10, 12], pet_local_dog: [12, 14], pet_hamster: [5, 7], pet_budgie: [6, 8] };
  for (const [breed, [feed, full]] of Object.entries(expect)) {
    const p = { breed };
    assert.equal(petSitterDailyFee(p, 'feed'), feed, `${breed} 日粮代喂价`);
    assert.equal(petSitterDailyFee(p, 'full'), full, `${breed} 全托价`);
    assert.equal(feed, PET_BREEDS[breed].dailyFood + PET_SITTER_PLANS.feed.dailyAdd);
  }
  const now = new Date('2026-12-22T10:00:00+08:00');
  const s = petState(now);
  const energy = s.vitals.energy;
  const cozy = s.moodFacets.cozy;
  hire(s, 'feed', now);
  const res = settlePetSitter(s, now, HOME, { enabled: true });
  assert.equal(res.paidTotal, 15, '橘猫 10 + 仓鼠 5');
  assert.equal(s.money.ownCash, 985);
  assert.equal(s.money.allowanceCash, 500, '零花钱一分不动');
  assert.equal(s.vitals.energy, energy, '绝不恢复精力');
  assert.ok(s.moodFacets.cozy >= cozy, '惬意只温和上调');
  for (const p of s.dlcCompanion.pets.owned) {
    assert.ok(p.fedDays.includes('2026-12-22'));
    assert.equal(p.lastFedAtMs, now.getTime());
    assert.equal(p.intimacy, 13);
  }
  assert.equal(s.dlcCompanion.pets.sitter.lastRunDay, '2026-12-22');
  assert.equal(res.events.length, 1, '每天至多 1 条合并观察');
  assert.match(res.events[0].text, /日粮代喂/);
  assert.match(res.events[0].text, /付自有资金 15 元/);
  // 同日重复结算不再扣费
  const again = settlePetSitter(s, now, HOME, { enabled: true });
  assert.equal(again.paidTotal, 0);
  assert.equal(again.events.length, 0);
  assert.equal(s.money.ownCash, 985);

  // 全托：日粮+4，亲密度与惬意按喂食+抚摸同步
  const s2 = petState(now, ['pet_local_dog', 'pet_budgie']);
  hire(s2, 'full', now);
  assert.equal(settlePetSitter(s2, now, HOME, { enabled: true }).paidTotal, 22, '土狗 14 + 鹦鹉 8');
  assert.equal(s2.money.ownCash, 978);
  for (const p of s2.dlcCompanion.pets.owned) {
    assert.equal(p.intimacy, 19, '喂食 +3 与抚摸 +6');
    assert.equal(p.lastPetAtMs, now.getTime());
  }
  assert.equal(s2.vitals.energy, energy);
  assert.match(formatPetStatus(s2, now), /今日已喂 · 亲密度 19\/100/);
  assert.match(formatPetStatus(s2, now), /居家宠托：喂食陪玩全托中/);
});

test('防重复扣费：外出托管/邻里互助/非严格居家暂免 ¥0，归家不追扣', () => {
  const now = new Date('2026-12-10T10:00:00+08:00');
  const s = petState(now);
  hire(s, 'feed', now);
  // 在途 2 天：先走托管结算，再跑居家宠托
  const away = { ...HOME, phase: 'traveling', tripId: 't1' };
  settlePetBoarding(s, now, away, { enabled: true });
  const later = new Date(now.getTime() + 2 * DAY);
  const b = settlePetBoarding(s, later, away, { enabled: true });
  assert.ok(b.paidTotal > 0, '托管已收费');
  const ownAfterBoarding = s.money.ownCash;
  const r1 = settlePetSitter(s, later, away, { enabled: true });
  assert.equal(r1.paidTotal, 0);
  assert.equal(r1.events.length, 0);
  assert.equal(s.money.ownCash, ownAfterBoarding, '托管接管期间居家宠托不扣钱');
  assert.equal(s.dlcCompanion.pets.sitter.lastRunDay, '2026-12-12', '锚点同步，归家后不追扣');
  // 归家当天：托管刚结算过（当日已用托管）→ 仍免
  const home = new Date(now.getTime() + 3 * DAY);
  settlePetBoarding(s, home, HOME, { enabled: true });
  const ownAfterReturn = s.money.ownCash;
  assert.equal(settlePetSitter(s, home, HOME, { enabled: true }).paidTotal, 0, '归家当天托管刚结算过');
  // 次日恢复居家照看，只收当天
  const next = new Date(now.getTime() + 4 * DAY);
  assert.equal(settlePetSitter(s, next, HOME, { enabled: true }).paidTotal, 15);
  assert.equal(s.money.ownCash, ownAfterReturn - 15);

  // 长离线邻里免费互助当日、时钟断更、非严格居家 → ¥0
  for (const [journey, awayMs] of [[HOME, 30 * 3_600_000], [{ ...HOME, clockStale: true }, 0], [{ ...HOME, phase: 'staying' }, 0]]) {
    const x = petState(now);
    hire(x, 'feed', now);
    settlePetBoarding(x, now, journey, { enabled: true, awayMs });
    const r = settlePetSitter(x, now, journey, { enabled: true });
    assert.equal(r.paidTotal, 0, JSON.stringify(journey));
    assert.equal(x.money.ownCash, 1000);
    assert.equal(x.dlcCompanion.pets.sitter.lastRunDay, '2026-12-10');
  }
});

test('当天主人已亲手喂过/摸过 → ¥0；无宠物暂停 ¥0；补结最多 7 天', () => {
  const now = new Date('2026-12-22T10:00:00+08:00');
  const s = petState(now, ['pet_orange_cat'], 1000);
  for (const p of s.dlcCompanion.pets.owned) assert.equal(feedPet(s, { petId: p.id }, now).ok, true);
  hire(s, 'feed', now);
  const r = settlePetSitter(s, now, HOME, { enabled: true });
  assert.equal(r.paidTotal, 0);
  assert.equal(r.events.length, 0, '免费日不推送');
  assert.equal(s.money.ownCash, 1000 - PET_BREEDS.pet_orange_cat.dailyFood, '只付了主人自己那顿日粮');
  assert.match(s.dlcCompanion.pets.sitter.lastSummary, /¥0 不重复收费/);

  // 全托：喂过但没摸过 → 只补陪玩，只收陪玩加价 4 元，亲密度只加陪玩的 +6
  const s2 = petState(now, ['pet_orange_cat']);
  feedPet(s2, { petId: 'pet_1' }, now);
  hire(s2, 'full', now);
  assert.equal(settlePetSitter(s2, now, HOME, { enabled: true }).paidTotal, 4);
  assert.equal(s2.money.ownCash, 1000 - PET_BREEDS.pet_orange_cat.dailyFood - 4);
  assert.equal(s2.dlcCompanion.pets.owned[0].intimacy, 19, '主人喂 +3，帮手陪玩 +6，喂食亲密度不重复加');
  assert.equal(s2.dlcCompanion.pets.owned[0].lastPetAtMs, now.getTime());
  const s3 = petState(now, ['pet_orange_cat']);
  feedPet(s3, { petId: 'pet_1' }, now);
  petCompanion(s3, { petId: 'pet_1' }, now);
  hire(s3, 'full', now);
  assert.equal(settlePetSitter(s3, now, HOME, { enabled: true }).paidTotal, 0, '喂过且摸过 → 免费');

  // 无宠物
  const s4 = petState(now, []);
  s4.dlcCompanion.pets.sitter = { mode: 'feed', hiredAtMs: now.getTime(), lastRunDay: '', lastSummary: '' };
  assert.equal(settlePetSitter(s4, now, HOME, { enabled: true }).paidTotal, 0);
  assert.equal(s4.money.ownCash, 1000);

  // 断更 20 天只补结 7 天
  const s5 = petState(now, ['pet_orange_cat']);
  s5.dlcCompanion.pets.sitter = { mode: 'feed', hiredAtMs: now.getTime() - 20 * DAY, lastRunDay: '2026-12-02', lastSummary: '' };
  const r5 = settlePetSitter(s5, now, HOME, { enabled: true });
  assert.equal(r5.paidTotal, 70, '7 天 × 10 元');
  assert.equal(s5.dlcCompanion.pets.owned[0].intimacy, 31, '亲密度 10 + 7×3');
  assert.match(r5.events[0].text, /含往日补结/);
});

test('余额不够当天全套餐 → 自动停雇不欠账，零花钱不动，仅 1 条提醒', () => {
  const now = new Date('2026-12-22T10:00:00+08:00');
  const s = petState(now, ['pet_orange_cat', 'pet_hamster'], 12);
  // 雇用后被别处花光钱：结算时付不起 → 自动停雇（雇用入口本身的预检见复审返修用例）
  s.dlcCompanion.pets.sitter = { mode: 'feed', hiredAtMs: now.getTime() - DAY, lastRunDay: '2026-12-21', lastSummary: '' };
  const r = settlePetSitter(s, now, HOME, { enabled: true });
  assert.equal(r.stopped, true);
  assert.equal(r.paidTotal, 0, '付不起两只的全套餐就整天不收，不拆单');
  assert.equal(s.money.ownCash, 12, '自有资金绝不为负');
  assert.equal(s.money.allowanceCash, 500);
  assert.equal(s.dlcCompanion.pets.sitter.mode, 'off');
  assert.match(s.dlcCompanion.pets.sitter.lastSummary, /已自动停雇/);
  assert.equal(r.events.length, 1);
  assert.equal(settlePetSitter(s, new Date(now.getTime() + DAY), HOME, { enabled: true }).changed, false, '停雇后不再结算');
});

test('关闭 DLC 暂停不扣费，重开同步结算锚点、不追扣', () => {
  const now = new Date('2026-12-01T10:00:00+08:00');
  const s = petState(now);
  hire(s, 'feed', now);
  settlePetSitter(s, now, HOME, { enabled: true });
  const later = new Date(now.getTime() + 5 * DAY);
  const off = settlePetSitter(s, later, HOME, { enabled: false });
  assert.equal(off.changed, false);
  assert.equal(s.money.ownCash, 985);
  assert.equal(resumePetTracking(s, later), true);
  assert.equal(settlePetSitter(s, later, HOME, { enabled: true }).paidTotal, 0, '重开当天锚点同步，不补扣');
  const next = new Date(now.getTime() + 6 * DAY);
  assert.equal(settlePetSitter(s, next, HOME, { enabled: true }).paidTotal, 15, '之后只收当天');
  assert.equal(s.money.ownCash, 970);

  // 旧存档默认 null；坏数据归 null；合法记录保留
  const base = freshState(now).dlcCompanion;
  assert.equal(normDlcCompanionState({ ...base, pets: { owned: [], boarding: null } }).pets.sitter, null);
  assert.equal(normDlcCompanionState({ ...base, pets: [] }).pets.sitter, null);
  assert.equal(normDlcCompanionState({ ...base, pets: { owned: [], sitter: { mode: 'vip' } } }).pets.sitter, null);
  const kept = normDlcCompanionState({ ...base, pets: { owned: [], sitter: { mode: 'full', hiredAtMs: 5, lastRunDay: '2026-12-01', lastSummary: '好' } } }).pets.sitter;
  assert.deepEqual(kept, { mode: 'full', hiredAtMs: 5, lastRunDay: '2026-12-01', lastSummary: '好' });
});

test('复审返修：同日停雇再雇不二次收费、新领养不补扣领养前、雇用前余额预检', () => {
  const now = new Date('2026-12-22T10:00:00+08:00');
  // a) 同日 日粮代喂 → 停雇 → 全托：沿用当天锚点，不重复收日粮、不重复加亲密度
  const s = petState(now, ['pet_orange_cat']);
  hire(s, 'feed', now);
  settlePetSitter(s, now, HOME, { enabled: true });
  assert.equal(s.money.ownCash, 990);
  const cozyAfterFeed = s.moodFacets.cozy;
  assert.equal(unhirePetSitter(s).ok, true);
  assert.equal(hirePetSitter(s, 'full', now).ok, true);
  const r = settlePetSitter(s, now, HOME, { enabled: true });
  assert.equal(r.paidTotal, 0, '当天已结算过，换套餐不再收 12 元');
  assert.equal(s.money.ownCash, 990, '橘猫当天合计只付 10 元，不是 22 元');
  assert.equal(s.dlcCompanion.pets.owned[0].intimacy, 13, '亲密度当天只加一次 +3，不是 +12');
  assert.equal(s.moodFacets.cozy, cozyAfterFeed);
  const next = new Date(now.getTime() + DAY);
  assert.equal(settlePetSitter(s, next, HOME, { enabled: true }).paidTotal, 12, '次日起按全托正常收一次');
  assert.equal(s.dlcCompanion.pets.owned[0].intimacy, 22);

  // 自动停雇当天再雇：同样不重复结算
  const s0 = petState(now, ['pet_orange_cat', 'pet_hamster'], 12);
  s0.dlcCompanion.pets.sitter = { mode: 'feed', hiredAtMs: now.getTime() - DAY, lastRunDay: '2026-12-21', lastSummary: '' };
  assert.equal(settlePetSitter(s0, now, HOME, { enabled: true }).stopped, true);
  assert.equal(hirePetSitter(s0, 'full', now).ok, true);
  assert.equal(settlePetSitter(s0, now, HOME, { enabled: true }).paidTotal, 0);

  // b) 空档 5 天后新领养：只从领养当天起算，不补扣领养前的日子
  const s3 = petState(now, []);
  s3.dlcCompanion.pets.sitter = { mode: 'feed', hiredAtMs: now.getTime() - 10 * DAY, lastRunDay: '2026-12-17', lastSummary: '' };
  assert.equal(adoptPet(s3, { breed: 'pet_orange_cat', name: '小橘' }, now).ok, true);
  assert.equal(settlePetSitter(s3, now, HOME, { enabled: true }).paidTotal, 10, '只收领养当天 10 元');
  assert.equal(s3.money.ownCash, 1000 - 180 - 10);
  const s4 = petState(now, ['pet_orange_cat']);
  s4.dlcCompanion.pets.owned[0].adoptedAtMs = now.getTime() - 2 * DAY;
  s4.dlcCompanion.pets.sitter = { mode: 'feed', hiredAtMs: now.getTime() - 12 * DAY, lastRunDay: '2026-12-10', lastSummary: '' };
  assert.equal(settlePetSitter(s4, now, HOME, { enabled: true }).paidTotal, 30, '补结只含领养后的 3 天');

  // c) 雇用前余额预检：付不起当天费用直接拒绝，零扣费、零状态变化
  const s5 = petState(now, ['pet_orange_cat'], 9);
  const h = hirePetSitter(s5, 'feed', now);
  assert.equal(h.ok, false);
  assert.match(h.reason, /自有资金不够/);
  assert.equal(s5.dlcCompanion.pets.sitter ?? null, null, '拒绝雇用不得留下宠托记录');
  assert.equal(s5.money.ownCash, 9);
  assert.equal(settlePetSitter(s5, now, HOME, { enabled: true }).changed, false);
});

function makeHost() {
  let cursor = 0;
  return {
    pushed: [],
    log: { trace() {}, debug() {}, info() {}, warn() {}, error() {} },
    pushEvent: async (e, opts) => { cursor += 1; const env = { ...e, ...(opts ? { opts } : {}), cursor }; this.pushed.push(env); return env; },
    pushDeferred() {},
    store: {},
    drainPendingEvents: async () => [],
    broadcastState() {},
  };
}

function makeWorld(dir, now, cfg = {}) {
  const world = new LifeWorld({
    cfg: { ...LIFE_DEFAULTS(), enabled: true, weatherMode: 'builtin', homeCity: '北京', ...cfg },
    dataDir: dir, botName: '大肥鱼', now: typeof now === 'function' ? now : () => now,
  });
  const host = makeHost();
  world.host = host;
  world.log = host.log;
  world.town = { ...world.town, name: '北京' };
  return { world, host };
}

test('工具入口：非法参数零副作用；雇用后落账本（自有账户/宠物市场/居家宠托）', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'life-sitter-tool-'));
  let now = new Date('2026-12-22T10:00:00+08:00');
  try {
    const { world } = makeWorld(dir, () => now, { dlcCompanionEnabled: true });
    const tool = () => world.tools().find((t) => t.name === 'life_pet_manage');
    const snap = () => JSON.stringify({ own: world.state.money.ownCash, allow: world.state.money.allowanceCash, pets: world.state.dlcCompanion?.pets });
    assert.equal(world.tools().filter((t) => t.optionalDlc === 'companion_phase2').length, 5, '二期固定 5 工具');

    const before = snap();
    assert.match((await tool().handler({ action: 'hire_sitter', plan: 'vip' })).text, /没有这种照看套餐/);
    assert.match((await tool().handler({ action: 'hire_sitter' })).text, /没有这种照看套餐/);
    assert.match((await tool().handler({ action: 'hire_sitter', plan: 'feed' })).text, /还没有领养居家宠物/);
    assert.match((await tool().handler({ action: 'unhire_sitter' })).text, /没有雇/);
    assert.equal(snap(), before, '非法参数不得改钱、改宠物状态');

    world.state.money.ownCash = 600;
    world.state.money.cash = 1100;
    world.state.money.allowanceCash = 500;
    assert.match((await tool().handler({ action: 'adopt', breed: 'pet_orange_cat', name: '小橘' })).text, /领养了/);
    assert.match((await tool().handler({ action: 'adopt', breed: 'pet_hamster', name: '团子' })).text, /领养了/);
    const ownAfterAdopt = world.state.money.ownCash;
    const r = await tool().handler({ action: 'hire_sitter', plan: 'full' });
    assert.match(r.text, /已雇用居家宠物照看帮手「喂食陪玩全托」/);
    assert.match(r.text, /付自有资金 19 元/);
    assert.equal(world.state.money.ownCash, ownAfterAdopt - 19, '橘猫 12 + 仓鼠 7');
    assert.equal(world.state.money.allowanceCash, 500);
    const rows = readLedgerV2(dir).filter((x) => x.purpose === 'pet_sitter');
    assert.equal(rows.length, 1);
    assert.equal(rows[0].category, 'pet_market');
    assert.equal(rows[0].account, 'own');
    assert.equal(rows[0].ownDelta, -19);
    assert.equal(rows[0].allowanceDelta, 0);
    const st = await tool().handler({ action: 'status' });
    assert.match(st.text, /今日已喂 · 亲密度 19\/100/);
    assert.match(st.text, /居家宠托：喂食陪玩全托中/);
    assert.match((await tool().handler({ action: 'unhire_sitter' })).text, /已停雇/);
    assert.equal(world.state.dlcCompanion.pets.sitter.mode, 'off');

    // 面板入口 + 快照
    const h = await world.panelInvoke('home', 'hirePetSitter', [{ plan: 'feed' }]);
    assert.equal(h.ok, true);
    assert.equal(h.petSitter.hired, true);
    assert.equal(h.petSitter.statusText, '日粮代喂中');
    assert.equal(h.petSitter.perPet[0].feed, 10);
    const bad = await world.panelInvoke('home', 'hirePetSitter', [{ plan: 'vip' }]);
    assert.equal(bad.ok, false);
    const u = await world.panelInvoke('home', 'unhirePetSitter', []);
    assert.equal(u.ok, true);
    assert.equal(u.petSitter.hired, false);
    assert.equal(u.petSitter.statusText, '未雇用');
    assert.equal(world.state.money.ownCash, ownAfterAdopt - 19, '换套餐当天不二次收费');

    // 面板开关关闭：暂停；5 天后重开锚点同步到当天、不补扣，次日起只收当天
    await tool().handler({ action: 'hire_sitter', plan: 'feed' });
    await world.panelInvoke('extensions', 'toggleDlcCompanion', [{ enabled: false }]);
    assert.equal((await world.panelInvoke('home', 'snapshot', [])).petSitter, null, '关闭二期不出现宠托卡片数据');
    // 关闭二期：面板直调雇用/停雇一律拒绝，零扣费、零状态变化
    const ownBeforeOff = world.state.money.ownCash;
    const sitterBeforeOff = JSON.stringify(world.state.dlcCompanion.pets.sitter);
    const offHire = await world.panelInvoke('home', 'hirePetSitter', [{ plan: 'full' }]);
    const offUnhire = await world.panelInvoke('home', 'unhirePetSitter', []);
    assert.equal(offHire.ok, false);
    assert.match(offHire.reason, /未开启/);
    assert.equal(offUnhire.ok, false);
    assert.equal(world.state.money.ownCash, ownBeforeOff);
    assert.equal(JSON.stringify(world.state.dlcCompanion.pets.sitter), sitterBeforeOff);
    now = new Date(now.getTime() + 5 * DAY);
    await world.panelInvoke('extensions', 'toggleDlcCompanion', [{ enabled: true }]);
    assert.equal(world.state.dlcCompanion.pets.sitter.lastRunDay, '2026-12-27', '重开即把锚点同步到今天');
    await world.panelInvoke('home', 'snapshot', []);
    assert.equal(readLedgerV2(dir).filter((x) => x.purpose === 'pet_sitter').length, 1, '重开当天不补扣 5 天');
    now = new Date(now.getTime() + DAY);
    world.state.updatedAt = now.toISOString();
    world.pendingAwayMs = 0;
    await world.panelInvoke('home', 'snapshot', []);
    assert.match(world.state.dlcCompanion.pets.sitter.lastSummary, /付自有资金 15 元。$/);
    assert.equal(readLedgerV2(dir).filter((x) => x.purpose === 'pet_sitter').length, 2, '次日起每天 1 行账');
    await world.stop();
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

/* 无头 DOM（与 home-display-away-and-owned 同款精简实现） */
function makeDom() {
  class Node {
    constructor(tag = 'div') {
      this.tagName = String(tag).toUpperCase(); this.children = []; this.attrs = {}; this.style = {};
      this.hidden = false; this.disabled = false; this.open = false; this._text = ''; this.listeners = {};
    }
    setAttribute(k, v) { this.attrs[k] = String(v); if (k === 'id') this.id = String(v); }
    getAttribute(k) { return this.attrs[k] ?? null; }
    append(...nodes) {
      for (const n of nodes) {
        if (n === null || n === undefined) continue;
        if (typeof n === 'string' || typeof n === 'number') {
          const t = new Node('#text'); t._text = String(n); this.children.push(t);
        } else { n.parentNode = this; this.children.push(n); }
      }
    }
    addEventListener(ev, fn) { (this.listeners[ev] ??= []).push(fn); }
    click() { for (const fn of this.listeners.click || []) fn({ target: this }); }
    set innerHTML(v) { this.children = []; this._text = ''; }
    get innerHTML() { return this.textContent; }
    set textContent(v) { this.children = []; this._text = String(v ?? ''); }
    get textContent() { return this._text + this.children.map((c) => c.textContent).join(''); }
  }
  const doc = {
    head: new Node('head'), body: new Node('body'),
    createElement(t) { return new Node(t); },
    createTextNode(txt) { const n = new Node('#text'); n._text = String(txt ?? ''); return n; },
    getElementById() { return null; },
    execCommand() { return true; },
  };
  return doc;
}
function findAll(node, pred, out = []) {
  if (!node) return out;
  if (pred(node)) out.push(node);
  for (const ch of node.children || []) findAll(ch, pred, out);
  return out;
}

test('面板：照看帮手卡片中文渲染、帮助词条、置灰规则与离家/居家按钮数一致', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'life-sitter-panel-'));
  const now = new Date('2026-12-22T10:00:00+08:00');
  const prevDoc = globalThis.document;
  const prevWin = globalThis.window;
  const doc = makeDom();
  globalThis.document = doc;
  globalThis.window = { document: doc };
  const writeJourney = (phase) => writeFileSync(join(dir, 'journey-public.json'), JSON.stringify({
    updatedAt: now.toISOString(), clock: { worldNow: now.toISOString(), speed: 1 }, phase,
    city: phase === 'home' ? { id: 'beijing', name: '北京' } : { id: 'shenzhen', name: '深圳' },
  }), 'utf8');
  try {
    const panelMod = await import(`../web/panel-3.13.0.js?sitter=${Date.now()}`);
    const { panels } = panelMod.default;
    const { HELP_TOPICS } = panelMod;
    const topic = HELP_TOPICS.home_pet_sitter;
    assert.ok(topic && /[\u4e9e-\u9fa5]/.test(topic.title), '帮助词条必须是中文');
    assert.ok(topic.how.length >= 4);
    const helpText = topic.what + topic.how.join('');
    for (const must of ['日粮代喂', '喂食陪玩全托', '不重复收费', '自动停雇', '自有资金', '停雇']) assert.ok(helpText.includes(must), `帮助说明缺「${must}」`);
    assert.doesNotMatch(helpText, /[a-z]+_[a-z]+|feed|full/);

    const { world } = makeWorld(dir, now, { dlcCompanionEnabled: true });
    const mount = async () => {
      const snap = await world.panelInvoke('home', 'snapshot', []);
      const root = doc.createElement('div');
      await panels.home.mount({ root, language: 'zh', invoke: (m, a) => world.panelInvoke('home', m, a ?? []), timeout: () => 0 });
      return { root, snap };
    };
    const cardOf = (root) => findAll(root, (n) => n.attrs['data-pet-sitter-card'] === '1')[0];

    // 无宠物：三个按钮保留但全部置灰，给人话提示
    writeJourney('home');
    let { root } = await mount();
    let card = cardOf(root);
    assert.ok(card, '居家宠物角下方应有照看帮手卡片');
    assert.match(card.textContent, /🐾 居家宠物照看帮手/);
    assert.match(card.textContent, /未雇用/);
    assert.match(card.textContent, /领养宠物后可雇用/);
    let buttons = findAll(card, (n) => n.tagName === 'BUTTON');
    assert.deepEqual(buttons.map((b) => b.textContent), ['雇日粮代喂', '雇喂食陪玩全托', '停雇']);
    assert.ok(buttons.every((b) => b.disabled), '无宠物时全部置灰');
    const help = findAll(card, (n) => n.attrs['data-help-trigger'] === '1')[0];
    assert.equal(help.attrs['data-help-key'], 'home_pet_sitter');
    assert.doesNotMatch(card.textContent, /hire|sitter|feed|full|off|mode/);
    // 只读宠物角卡片仍零按钮
    const petSlot = findAll(root, (n) => n.attrs['data-mod-slot'] === 'home_room_extra')[0];
    assert.equal(findAll(petSlot, (n) => n.tagName === 'BUTTON').length, 0);

    // 领养后雇用：状态芯片与按只价格
    world.state.money.ownCash = 300;
    world.state.money.cash = 800;
    await world.tools().find((t) => t.name === 'life_pet_manage').handler({ action: 'adopt', breed: 'pet_orange_cat', name: '小橘' });
    await world.panelInvoke('home', 'hirePetSitter', [{ plan: 'feed' }]);
    ({ root } = await mount());
    card = cardOf(root);
    assert.match(card.textContent, /日粮代喂中/);
    assert.match(card.textContent, /小橘：日粮代喂 ¥10\/天 · 喂食陪玩全托 ¥12\/天/);
    assert.match(card.textContent, /付自有资金 10 元/);
    buttons = findAll(card, (n) => n.tagName === 'BUTTON');
    assert.deepEqual(buttons.map((b) => b.disabled), [false, false, false]);
    const homeCount = findAll(root, (n) => n.tagName === 'BUTTON').length;

    // 长离线邻里互助当日：后端允许雇用，面板不得误显示「外出托管接管中」或置灰
    world.state.dlcCompanion.pets.boarding = { active: false, mode: 'offline', tripKey: 'offline:2026-12-21', startedAtMs: now.getTime() - DAY, chargedDays: 0, lastSettledAtMs: now.getTime() };
    const aidSnap = await world.panelInvoke('home', 'snapshot', []);
    assert.equal(aidSnap.petSitter.paused, false);
    assert.equal(aidSnap.petSitter.statusText, '日粮代喂中');
    ({ root } = await mount());
    card = cardOf(root);
    assert.doesNotMatch(card.textContent, /外出托管接管中/);
    assert.ok(findAll(card, (n) => n.tagName === 'BUTTON').every((b) => !b.disabled));
    assert.equal((await world.panelInvoke('home', 'hirePetSitter', [{ plan: 'full' }])).ok, true, '邻里互助当日可换套餐');
    world.state.dlcCompanion.pets.boarding = null;

    // 面板按钮点击走真实 invoke：停雇
    buttons[2].click();
    await new Promise((r) => setTimeout(r, 20));
    assert.equal(world.state.dlcCompanion.pets.sitter.mode, 'off');

    // 离家：托管接管芯片、雇用置灰；离家与居家按钮数一致
    await world.panelInvoke('home', 'hirePetSitter', [{ plan: 'feed' }]);
    writeJourney('staying');
    assert.equal((await world.panelInvoke('home', 'hirePetSitter', [{ plan: 'full' }])).ok, false, '离家不能雇用');
    ({ root } = await mount());
    card = cardOf(root);
    assert.match(card.textContent, /外出托管接管中（居家宠托暂免）/);
    assert.ok(findAll(card, (n) => n.tagName === 'BUTTON').slice(0, 2).every((b) => b.disabled));
    assert.equal(findAll(root, (n) => n.tagName === 'BUTTON').length, homeCount, '离家与居家按钮数一致');
    await world.stop();
  } finally {
    if (prevDoc === undefined) delete globalThis.document; else globalThis.document = prevDoc;
    if (prevWin === undefined) delete globalThis.window; else globalThis.window = prevWin;
    rmSync(dir, { recursive: true, force: true });
  }
});
