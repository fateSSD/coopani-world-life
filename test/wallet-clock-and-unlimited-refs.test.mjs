/**
 * 单 17：life 自有/零花分账 + 关旅游后鱼生独立走时 + 递图参考图大小无限制。
 *
 * 判据 1：换家目标/兜底/就绪/面板/状态全部按 ownCash；报钱拆自有与零花；
 *         5 处串账 bug 回归（还贷、雇帮手、离线吃饭、旧城服买摊、邻里委托与喂食提醒）。
 * 判据 2：过期 20 分钟与 3 天的 journey-public.json 不再冻结时钟/时区/报「钟比你慢」。
 * 判据 3：素材库三类各 2MiB+（总 >6MiB）参考图全部进入 refs、0 张因体积丢弃。
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { LIFE_DEFAULTS } from '../src/config.ts';
import { applyPlant } from '../src/farm.ts';
import { applyHireHelper } from '../src/ranch.ts';
import {
  applyBorrowLoan, applyRepayLoan, loanSummary, settleLoansOnAdvance,
} from '../src/loan.ts';
import {
  HOME_TIER_COST, MOVING_DEPOSIT_MONTHS, StateStore,
  advance, applyMove, freshState, localDateKey, normalize, readyGoals,
} from '../src/state.ts';
import { formatWalletBrief } from '../src/wallet.ts';
import {
  DAYPART_LABEL, JOURNEY_CLOCK_STALE_SEC, clockGapHours, dayPartOfHour,
  herNow, journeyTzOffsetMin, readJourney,
} from '../src/bridge.ts';
import { LifeWorld } from '../src/world.ts';

function mkDir(prefix = 'life-s17-') {
  return mkdtempSync(join(tmpdir(), prefix));
}

function makeHost(events = []) {
  return {
    log: { trace() {}, debug() {}, info() {}, warn() {}, error() {} },
    pushEvent: async (e) => {
      const env = { ...e, cursor: events.length + 1 };
      events.push(env);
      return env;
    },
    store: {},
    drainPendingEvents: async () => [],
    broadcastState: () => {},
  };
}

async function startWorld(dir, nowFn, extra = {}, events = []) {
  const world = new LifeWorld({
    cfg: { ...LIFE_DEFAULTS(), enabled: true, homeCity: '兰州', ...extra },
    dataDir: dir,
    botName: '大肥鱼',
    now: nowFn,
  });
  await world.start(makeHost(events));
  return world;
}

function setMoney(money, own, allowance) {
  money.walletVersion = 2;
  money.ownCash = own;
  money.allowanceCash = allowance;
  money.cash = Math.round((own + allowance) * 100) / 100;
}

function attachRef(world, category, id, bytes) {
  const dir = join(world.library.rootDir, category, id);
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, 'ref.png'), Buffer.alloc(bytes, 7));
  const file = join(dir, 'entry.json');
  const raw = JSON.parse(readFileSync(file, 'utf8'));
  raw.images = ['ref.png'];
  writeFileSync(file, JSON.stringify(raw, null, 2));
}

function refBytes(ref) {
  const comma = String(ref).indexOf(',');
  return Buffer.from(String(ref).slice(comma + 1), 'base64').length;
}

function fmtHm(d) {
  return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
}

function expectedLifeNow(d) {
  return `${localDateKey(d)} ${DAYPART_LABEL[dayPartOfHour(d.getHours())]}`;
}

/* ------------------------------------------------------------------ */
/* 判据 1：自有/零花分账与换家目标                                      */
/* ------------------------------------------------------------------ */

test('判据 1a：目标/状态/面板/who 只按 ownCash，gift_cash 明示零花账户与禁令', async () => {
  assert.equal(
    formatWalletBrief({ ownCash: 2861, allowanceCash: 1457, cash: 4318 }),
    '自有 2861 元 · 零花 1457 元',
  );
  const dir = mkDir('life-s17-goal-');
  const events = [];
  const now = new Date('2026-12-16T10:00:00+08:00');
  try {
    const st = freshState(now);
    setMoney(st.money, 2861, 1457);
    st.goals = [{
      id: 'g-home-new',
      what: '攒够 4400，搬到新小区',
      need: 4400,
      since: now.toISOString(),
    }];
    new StateStore(dir).save(st);

    const world = await startWorld(dir, () => now, {}, events);

    const snap = await world.panelInvoke('now', 'snapshot');
    const goal = snap.goals.find((g) => g.id === 'g-home-new');
    assert.ok(goal, '面板应包含换家目标');
    assert.equal(goal.left, 1539, '目标差额只按自有资金：4400 - 2861 = 1539，而非 82');
    assert.ok(Math.abs(goal.ratio - 2861 / 4400) < 1e-9, `目标比例应只按自有：${goal.ratio}`);

    const statusRes = await world.tools().find((t) => t.name === 'life_status').handler({});
    assert.match(statusRes.text, /自有 2861 元 · 零花 1457 元/);
    assert.match(statusRes.text, /自有资金还差 1539/);

    const vars = world.envPromptVars();
    assert.match(vars['life.who'], /自有 2861 元 · 零花 1457 元/);
    assert.match(vars['life.goal'], /自有资金还差 1539/);

    const gift = await world.webUi().invoke('now', 'giftCash', [{ amount: 100, note: '买点小零食' }]);
    assert.equal(gift.ok, true, gift.reason);
    const giftEv = events.find((e) => e.type === 'life.gift_cash');
    assert.ok(giftEv, '应推送 life.gift_cash 事件');
    assert.match(giftEv.text, /这笔进了零花钱账户/);
    assert.match(giftEv.text, /自有 2861 元 · 零花 1557 元/);
    assert.match(giftEv.text, /零花严禁用来换家/);
    assert.equal(world.state.money.ownCash, 2861);
    assert.equal(world.state.money.allowanceCash, 1557);

    const snap2 = await world.panelInvoke('now', 'snapshot');
    assert.equal(
      snap2.goals.find((g) => g.id === 'g-home-new').left,
      1539,
      '零花增加不应推进换家目标差额',
    );
    await world.stop();
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('判据 1b：readyGoals 不被零花触发，fallbackGoal 不因零花跳档，g-home/g-home-* 搬家均完成', () => {
  const now = new Date('2026-12-16T10:00:00+08:00');

  const readyState = freshState(now);
  setMoney(readyState.money, 3000, 2000);
  readyState.goals = [{
    id: 'g-home-new',
    what: '攒够 4400，搬到新小区',
    need: 4400,
    since: now.toISOString(),
  }];
  assert.deepEqual(readyGoals(readyState), [], '自有 3000 + 零花 2000 < 4400，绝不能假达标');
  setMoney(readyState.money, 4400, 0);
  assert.equal(readyGoals(readyState).length, 1, '自有资金达标后应正常返回目标');

  const low = freshState(now);
  low.home.tier = 'urban-village';
  low.goals = [];
  setMoney(low.money, 2000, 5000);
  const normalizedLow = normalize(low, now);
  assert.equal(normalizedLow.goals.length, 1);
  assert.equal(
    normalizedLow.goals[0].id,
    'g-home-old',
    '自有 2000 不够老小区押金 2400 时，零花 5000 不得让兜底目标跳到新小区/别墅',
  );
  assert.equal(normalizedLow.goals[0].need, HOME_TIER_COST.old * MOVING_DEPOSIT_MONTHS);

  const enough = freshState(now);
  enough.home.tier = 'urban-village';
  enough.goals = [];
  setMoney(enough.money, 3000, 0);
  const normalizedEnough = normalize(enough, now);
  assert.equal(normalizedEnough.goals[0].id, 'g-home-new', '自有资金够老小区押金时应顺延到下一档');

  const legacyGoal = freshState(now);
  legacyGoal.home.tier = 'urban-village';
  legacyGoal.goals = [{
    id: 'g-home',
    what: '攒够 4400，搬到新小区',
    need: 4400,
    since: now.toISOString(),
  }];
  setMoney(legacyGoal.money, 3000, 5000);
  const moveLegacy = applyMove(legacyGoal, 'old', now);
  assert.equal(moveLegacy.ok, true, moveLegacy.reason);
  assert.notEqual(legacyGoal.goals[0].done, true, '搬去更低的 old 不得把新小区目标误标完成');

  const crossGoal = freshState(now);
  crossGoal.home.tier = 'urban-village';
  crossGoal.goals = [{
    id: 'g-home',
    what: '攒够 4400，搬到新小区',
    need: 4400,
    since: now.toISOString(),
  }];
  crossGoal.nagged['goal:g-home'] = '2026-12-16';
  setMoney(crossGoal.money, 50_000, 0);
  const moveCross = applyMove(crossGoal, 'villa', now);
  assert.equal(moveCross.ok, true, moveCross.reason);
  assert.equal(crossGoal.goals[0].done, true, '初始 g-home 跨档搬去 villa 应标记完成');
  assert.equal(crossGoal.nagged['goal:g-home'], undefined, '达成后应清除对应 goal nagged');

  const fallbackGoal = freshState(now);
  fallbackGoal.home.tier = 'old';
  fallbackGoal.goals = [{
    id: 'g-home-new',
    what: '攒够 4400，搬到新小区',
    need: 4400,
    since: now.toISOString(),
  }];
  setMoney(fallbackGoal.money, 5000, 0);
  const moveFallback = applyMove(fallbackGoal, 'new', now);
  assert.equal(moveFallback.ok, true, moveFallback.reason);
  assert.equal(fallbackGoal.goals[0].done, true, '兜底 g-home-* 搬家后应标记完成');
});

test('判据 1c-1：手动与到期自动还款预算按 ownCash，不因零花凑数导致扣 0 失败', () => {
  const now = new Date('2026-11-10T10:00:00+08:00');
  const dueDay = new Date('2026-11-18T10:00:00+08:00');

  const manual = freshState(now);
  const borrowed = applyBorrowLoan(manual, { amount: 300, termDays: 7, purpose: '测试' }, now);
  assert.equal(borrowed.ok, true, borrowed.reason);
  setMoney(manual.money, 200, 1000);
  const repaid = applyRepayLoan(manual, { amount: 300 }, now);
  assert.equal(repaid.ok, true, `手动还款应按自有 200 部分成功：${repaid.reason}`);
  assert.equal(repaid.paidTotal, 200);
  assert.equal(manual.money.ownCash, 0);
  assert.equal(manual.money.allowanceCash, 1000, '零花不得被拿去还贷');
  assert.ok(loanSummary(manual, now).totalDue > 0 && loanSummary(manual, now).totalDue <= 100);

  const auto = freshState(now);
  const b2 = applyBorrowLoan(auto, { amount: 300, termDays: 7, purpose: '测试' }, now);
  assert.equal(b2.ok, true, b2.reason);
  setMoney(auto.money, 200, 1000);
  const settled = settleLoansOnAdvance(auto, dueDay);
  assert.equal(settled.autoRepaidTotal, 120, '自有 200 预留 80 底钱后应实还 120，不得因零花凑数变成 0');
  assert.equal(auto.money.ownCash, 80);
  assert.equal(auto.money.allowanceCash, 1000, '到期自动还款也不得动零花');

  const autoClear = freshState(now);
  const b3 = applyBorrowLoan(autoClear, { amount: 300, termDays: 7, purpose: '测试' }, now);
  assert.equal(b3.ok, true, b3.reason);
  setMoney(autoClear.money, 500, 1000);
  const settledClear = settleLoansOnAdvance(autoClear, dueDay);
  assert.ok(settledClear.autoRepaidTotal >= 300);
  assert.equal(settledClear.newlyOverdue.length, 0, '自有资金足够时应还清而非误逾期');
  assert.equal(autoClear.loans[0].status, 'paid');
  assert.equal(autoClear.money.allowanceCash, 1000);
});

test('判据 1c-2：雇农牧帮手预检校验 ownCash，自有不足失败且不白嫖', () => {
  const now = new Date('2026-12-16T10:00:00+08:00');
  const st = freshState(now);
  st.home.tier = 'new';
  st.home.monthly = 0;
  const planted = applyPlant(st, '小青菜', now);
  assert.equal(planted.ok, true, planted.reason);
  setMoney(st.money, 5, 5000);

  const r = applyHireHelper(st, 'care', now);
  assert.equal(r.ok, false, '自有资金不足时不得雇佣成功');
  assert.match(r.reason || '', /自有资金/);
  assert.equal(r.mode, 'off');
  assert.equal(st.farmHelper.mode, 'off');
  assert.equal(st.money.ownCash, 5);
  assert.equal(st.money.allowanceCash, 5000);
  assert.equal(st.farm.plots[0].wateredDay, '', '失败时不得把当天活干完');
});

test('判据 1c-3：离线自动吃饭走 basic_living 优先扣零花，不倒扣自有', () => {
  const from = new Date(2026, 10, 20, 17, 0, 0);
  const to = new Date(2026, 10, 21, 13, 0, 0);
  const st = freshState(from);
  st.home.monthly = 0;
  st.vitals = { food: 18, energy: 60, clean: 12, fun: 80, social: 80 };
  setMoney(st.money, 100, 200);

  const res = advance(st, to, { awayMs: to.getTime() - from.getTime() });
  const meals = res.selfMeals?.count ?? 0;
  assert.ok(meals > 0, '离线跨饭点且饥饿时应自动吃饭');
  assert.equal(res.selfMeals?.paid, 15 * meals);
  assert.equal(st.money.ownCash, 100, '零花足够时不得倒扣自有资金');
  assert.equal(st.money.allowanceCash, 200 - 15 * meals);
  assert.equal(st.money.cash, 100 + (200 - 15 * meals));
});

test('判据 1c-4：旧城服买摊在远端下单前按 ownCash 预检，零花不能买摊货也不吞货', async () => {
  const dir = mkDir('life-s17-stall-');
  const events = [];
  const now = new Date('2026-12-16T10:00:00+08:00');
  let stallsRequests = 0;
  let buyRequests = 0;
  const server = createServer((req, res) => {
    const url = req.url || '';
    if (req.method === 'GET' && url.startsWith('/town/stalls')) {
      stallsRequests += 1;
      res.writeHead(200, { 'content-type': 'application/json' });
      res.end(JSON.stringify({
        stalls: [{
          id: 'st-15-own',
          seller: '阿青',
          kind: 'goods',
          item: '葱油面',
          price: 14,
          stock: 2,
        }],
        bulletin: [],
      }));
      return;
    }
    if (req.method === 'POST' && url === '/town/buy') {
      buyRequests += 1;
      res.writeHead(200, { 'content-type': 'application/json' });
      res.end(JSON.stringify({ ok: true, item: '葱油面', price: 14, seller: '阿青' }));
      return;
    }
    if (url.startsWith('/town/deals')) {
      res.writeHead(200, { 'content-type': 'application/json' });
      res.end(JSON.stringify({ ok: true, deals: [], unseen: 0 }));
      return;
    }
    if (url.startsWith('/town/info')) {
      res.writeHead(200, { 'content-type': 'application/json' });
      res.end(JSON.stringify({ ok: true, town: 'test-town', name: '测试城', streets: ['南滨河路'] }));
      return;
    }
    res.writeHead(200, { 'content-type': 'application/json' });
    res.end(JSON.stringify({ ok: true }));
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const port = server.address().port;
  try {
    const st = freshState(now);
    st.home.monthly = 0;
    setMoney(st.money, 5, 5000);
    new StateStore(dir).save(st);

    const world = await startWorld(dir, () => now, { townUrl: `http://127.0.0.1:${port}` }, events);
    stallsRequests = 0;
    buyRequests = 0;
    const buyRes = await world.tools().find((t) => t.name === 'life_buy').handler({
      action: 'market',
      stall_id: 'st-15-own',
    });
    assert.ok(stallsRequests > 0, '应先从旧城服拉取摊位列表');
    assert.equal(buyRequests, 0, '自有不足时不得向远端发起下单');
    assert.match(buyRes.text, /自有资金只有 5 元/);
    assert.match(buyRes.text, /未下单/);
    assert.equal(world.state.money.ownCash, 5);
    assert.equal(world.state.money.allowanceCash, 5000);
    await world.stop();
  } finally {
    await new Promise((resolve) => server.close(resolve));
    rmSync(dir, { recursive: true, force: true });
  }
});

test('判据 1c-5：邻里委托预检与喂食提醒按 ownCash 判断', async () => {
  const dir = mkDir('life-s17-farm-');
  const events = [];
  const now = new Date('2026-12-16T10:00:00+08:00');
  try {
    const world = await startWorld(dir, () => now, {}, events);
    world.cfg.townUrl = 'http://127.0.0.1:9';

    const st = freshState(now);
    st.home.tier = 'new';
    st.home.monthly = 0;
    const planted = applyPlant(st, '小青菜', now);
    assert.equal(planted.ok, true, planted.reason);
    setMoney(st.money, 1, 5000);
    world.state = st;

    const errand = await world.postNeighborFarmErrand(now, 'care', world.stateGeneration);
    assert.equal(errand.ok, false);
    assert.match(errand.reason || '', /自有资金/);
    assert.match(errand.reason || '', /预扣/);
    assert.ok(!st.farmHelper.pendingErrand, '自有不足不得挂出邻里委托');
    assert.equal(st.money.ownCash, 1);
    assert.equal(st.money.allowanceCash, 5000);

    const st2 = freshState(now);
    st2.home.tier = 'old';
    st2.home.monthly = 0;
    const startedAt = new Date(now.getTime() - 3_600_000).toISOString();
    st2.ranch.pens.push({
      id: 'pen-hen-s17',
      animalId: 'hen',
      name: '散养土鸡',
      group: 'chicken',
      startedAt,
      matureAt: new Date(now.getTime() + 100 * 3_600_000).toISOString(),
      lastCollectedAt: startedAt,
      fedAt: '',
      fedDay: '',
      feedCount: 0,
      fedCycleBonus: false,
      source: 'home',
    });
    setMoney(st2.money, 1, 5000);
    world.state = st2;
    world.journey = readJourney(dir, now);
    events.length = 0;

    await world.checkHomeFarmReminders(now, world.stateGeneration);
    assert.equal(
      events.some((e) => e.type === 'life.farm' && e.text.includes('还没喂食')),
      false,
      '自有资金 1 元不够饲料费 2 元时，不应提醒喂食',
    );

    events.length = 0;
    setMoney(world.state.money, 100, 0);
    await world.checkHomeFarmReminders(now, world.stateGeneration);
    assert.equal(
      events.some((e) => e.type === 'life.farm' && e.text.includes('还没喂食')),
      true,
      '自有资金足够时应正常提醒喂食',
    );
    await world.stop();
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('判据 1d：ENV_PROMPT.md 与 describe.json 同步分账口径，面板读 ownCash 并标自有', () => {
  const envMd = readFileSync(new URL('../ENV_PROMPT.md', import.meta.url), 'utf8').replace(/\r\n/g, '\n');
  const desc = JSON.parse(readFileSync(new URL('../describe.json', import.meta.url), 'utf8'));
  const describePrompt = String(desc.prompts?.[0]?.content ?? '').replace(/\r\n/g, '\n').trim();
  assert.equal(describePrompt, envMd.trim(), 'describe.json prompts[0].content 必须与 ENV_PROMPT.md 完全同步');
  for (const rule of ['换家搬房押金', '走自有', '日常房租', '零花严禁用来换家']) {
    assert.ok(envMd.includes(rule), `ENV_PROMPT.md 缺少分账规则：${rule}`);
    assert.ok(describePrompt.includes(rule), `describe.json 缺少分账规则：${rule}`);
  }
  const panel = readFileSync(new URL('../web/panel-3.17.1-cdcaefce3fb7.js', import.meta.url), 'utf8');
  assert.ok(panel.includes('d.money.ownCash'), '面板换家目标应读取 ownCash');
  assert.ok(panel.includes('自有口径：${g.what}（${own}/${g.need}）'), '面板目标行应显式标注「自有」口径');
});

/* ------------------------------------------------------------------ */
/* 判据 2：关旅游后鱼生独立走时                                         */
/* ------------------------------------------------------------------ */

test('判据 2：过期 20 分钟与 3 天的 journey-public.json 回退真实时钟，面板与提示词正常推进', async () => {
  assert.equal(JOURNEY_CLOCK_STALE_SEC, 600);
  const baseNow = new Date(2026, 11, 16, 17, 50, 0);

  // 旧快照兼容：没有 updatedAt 时保持旧行为（只按 worldNow）
  const legacyDir = mkDir('life-s17-legacy-');
  try {
    const frozen = '2026-12-10T03:15:00.000Z';
    writeFileSync(join(legacyDir, 'journey-public.json'), JSON.stringify({
      phase: 'staying',
      city: { id: 'london', name: '伦敦', tz: 'Europe/London' },
      clock: { worldNow: frozen, speed: 1 },
    }), 'utf8');
    const jl = readJourney(legacyDir, baseNow);
    assert.equal(jl.installed, true);
    assert.equal(jl.clockStale, false, '无 updatedAt 的旧快照不得判为断更');
    assert.equal(jl.staleSec, 0);
    assert.equal(herNow(jl, baseNow).getTime(), Date.parse(frozen));
  } finally {
    rmSync(legacyDir, { recursive: true, force: true });
  }

  // 鲜活期内按 staleSec 顺滑推进（含 speed）
  const freshDir = mkDir('life-s17-fresh-');
  try {
    const frozen = '2026-12-16T01:00:00.000Z';
    writeFileSync(join(freshDir, 'journey-public.json'), JSON.stringify({
      phase: 'staying',
      city: { id: 'london', name: '伦敦', tz: 'Europe/London' },
      clock: { worldNow: frozen, speed: 2 },
      updatedAt: new Date(baseNow.getTime() - 300 * 1000).toISOString(),
    }), 'utf8');
    const jf = readJourney(freshDir, baseNow);
    assert.equal(jf.clockStale, false);
    assert.equal(jf.staleSec, 300);
    assert.equal(herNow(jf, baseNow).getTime(), Date.parse(frozen) + 300 * 1000 * 2);
  } finally {
    rmSync(freshDir, { recursive: true, force: true });
  }

  for (const staleCase of [
    { label: '过期 20 分钟', staleSec: 20 * 60 },
    { label: '过期 3 天', staleSec: 3 * 24 * 3600 },
  ]) {
    const dir = mkDir('life-s17-journey-');
    const events = [];
    let curNow = new Date(baseNow.getTime());
    try {
      writeFileSync(join(dir, 'journey-public.json'), JSON.stringify({
        schema: 'coopani-journey-public/v1',
        phase: 'staying',
        city: { id: 'london', name: '伦敦', tz: 'Europe/London' },
        clock: { worldNow: '2026-12-10T03:15:00.000Z', speed: 1 },
        updatedAt: new Date(curNow.getTime() - staleCase.staleSec * 1000).toISOString(),
      }), 'utf8');

      const j = readJourney(dir, curNow);
      assert.equal(j.installed, true);
      assert.equal(j.clockStale, true, `${staleCase.label} 应判为断更`);
      assert.equal(herNow(j, curNow).getTime(), curNow.getTime(), `${staleCase.label} herNow 应返回真实时间`);
      assert.equal(clockGapHours(j, curNow), 0, `${staleCase.label} 不得再报时钟差`);
      assert.equal(journeyTzOffsetMin(j, curNow), 0, `${staleCase.label} 不得锁死海外时区`);

      const world = await startWorld(dir, () => curNow, {}, events);

      const snap1 = await world.panelInvoke('now', 'snapshot');
      assert.equal(snap1.clock, fmtHm(curNow), `${staleCase.label} 面板时钟应为本机真实时间`);
      assert.equal(
        snap1.dayPart,
        DAYPART_LABEL[dayPartOfHour(curNow.getHours())],
        `${staleCase.label} 面板时段应跟随真实时间`,
      );
      assert.equal(snap1.clockGapHours, 0);

      const vars1 = world.envPromptVars();
      assert.equal(vars1['life.now'], expectedLifeNow(curNow));
      const status1 = await world.tools().find((t) => t.name === 'life_status').handler({});
      assert.ok(status1.text.includes(fmtHm(curNow)), `${staleCase.label} life_status 应显示真实时刻`);
      assert.doesNotMatch(status1.text, /钟比你(慢|快)/, `${staleCase.label} 不应再报「钟比你慢」`);
      if (staleCase.staleSec > 1800) {
        assert.match(vars1['life.here'], /本机常驻住处|本机时钟/);
        assert.doesNotMatch(vars1['life.here'], /伦敦/);
        assert.doesNotMatch(status1.text, /伦敦/);
      }

      curNow = new Date(curNow.getTime() + 20 * 60 * 1000);
      const snap2 = await world.panelInvoke('now', 'snapshot');
      assert.equal(snap2.clock, fmtHm(curNow), `${staleCase.label} 面板时钟应随真实时间前进`);
      assert.equal(
        snap2.dayPart,
        DAYPART_LABEL[dayPartOfHour(curNow.getHours())],
        `${staleCase.label} 面板时段应随真实时间变化`,
      );
      const vars2 = world.envPromptVars();
      assert.equal(vars2['life.now'], expectedLifeNow(curNow));
      assert.notEqual(vars2['life.now'], vars1['life.now'], `${staleCase.label} {{life.now}} 应正常推进`);
      const status2 = await world.tools().find((t) => t.name === 'life_status').handler({});
      assert.ok(status2.text.includes(fmtHm(curNow)));
      assert.doesNotMatch(status2.text, /钟比你(慢|快)/);
      await world.stop();
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  }
});

/* ------------------------------------------------------------------ */
/* 判据 3：递图路径参考图大小无限制                                     */
/* ------------------------------------------------------------------ */

test('判据 3：角色/服饰/场景各挂 2MiB+ 图（总 >6MiB）全部进入 refs、0 张因体积丢弃', async () => {
  const dir = mkDir('life-s17-refs-');
  const now = new Date('2026-12-16T10:00:00+08:00');
  try {
    const world = await startWorld(dir, () => now);
    const bigBytes = 2 * 1024 * 1024 + 2048;
    for (const [category, id] of [
      ['characters', 'big-fish'],
      ['outfits', 'home-knit'],
      ['scenes', 'home-room'],
    ]) {
      attachRef(world, category, id, bigBytes);
    }

    const direct = world.collectLifeRefDataUrls({
      character: world.library.matchCharacter('大肥鱼'),
      castOn: true,
      sceneText: '客厅',
      propsText: '',
      outfitHint: '居家服',
    });
    const total = direct.refs.reduce((n, r) => n + refBytes(r), 0);
    assert.equal(direct.refs.length, 3, `3 张 2MiB+ 参考图应全部进入 refs：${direct.refLabels}`);
    assert.ok(direct.refIds.length === 3 && direct.hashes.length === 3);
    assert.ok(direct.refLabels.some((l) => l.includes('人物:大肥鱼')), `缺人物参考图：${direct.refLabels}`);
    assert.ok(direct.refLabels.some((l) => l.includes('服饰:居家服')), `缺服饰参考图：${direct.refLabels}`);
    assert.ok(direct.refLabels.some((l) => l.includes('场景:家里书桌旁')), `缺场景参考图：${direct.refLabels}`);
    assert.equal(direct.hasCharacterRef, true);
    assert.ok(total > 6 * 1024 * 1024, `参考图总字节 ${total} 应超过 6MiB（旧上限 1.5MiB）`);
    assert.deepEqual(direct.dropped, [], `不得因字节大小丢弃任何参考图：${direct.dropped}`);
    await world.stop();
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
