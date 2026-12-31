import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { LifeWorld } from '../src/world.ts';
import { LIFE_DEFAULTS } from '../src/config.ts';
import {
  JOBS,
  PURE_DESTINATION_JOB_IDS,
  WAGE_DIRECT_UNCAPPED_JOB_IDS,
  directWhaleForCareerShift,
  directWhaleForJob,
  hasSharedStudioGear,
} from '../src/jobs.ts';
import { CAREER_MAJOR_SPECS } from '../src/dlc-career-data.ts';
import { freshDlcCareerState } from '../src/dlc-career-types.ts';
import { buildCareerBoard } from '../src/dlc-career-engine.ts';
import { buildCareerOverview } from '../src/recipes.ts';
import { readLedgerV2, readWhaleLedger } from '../src/ledger.ts';
import { wageProofs } from '../src/wage.ts';
import { normWhale } from '../src/whale.ts';
import pkg from '../package.json' with { type: 'json' };

const HUB_URL = 'https://hub.direct-whale.invalid';
const TOWN_ID = 'lanzhou-reedpond';
const PET_ID = 'pet_direct_whale_test';
const TOKEN = 'tok_direct_whale_test';

function makeHost() {
  return {
    log: { trace() {}, debug() {}, info() {}, warn() {}, error() {} },
    store: {},
    drainPendingEvents: async () => [],
    pushEvent: async (e) => e,
    pushDeferred() {},
  };
}

function makeBarometer(overrides = {}) {
  return {
    exchangeRate: 1,
    exchangeRateBps: 10000,
    buyFeeRate: 0,
    buyFeeBps: 0,
    sellFeeRate: 0.1,
    sellFeeBps: 1000,
    marketTaxRate: 0.05,
    marketTaxBps: 500,
    depositRates: { d7: 0.01, d30: 0.05 },
    cpiIndex: 100,
    cpiDeltaPct: 0,
    marketTemp: '温和',
    yesterdayGmv: 120,
    yesterdayCount: 4,
    weekCount: 15,
    circulatingSupply: 5000,
    centralTreasury: 2000,
    buybackRatePct: 60,
    buybackRateBps: 6000,
    treasuryAlertWhale: 500,
    treasuryBelowAlert: false,
    updatedAt: new Date('2026-12-31T08:00:00Z').toISOString(),
    townName: '兰州',
    townTreasury: 300,
    townWeekTax: 20,
    ...overrides,
  };
}

function createHarness(t, opts = {}) {
  const dir = mkdtempSync(join(tmpdir(), 'life-direct-whale-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  let nowMs = Date.parse(opts.startIso ?? '2026-12-31T01:00:00Z');
  const calls = [];
  let whaleBalance = opts.initialWhale ?? 50;
  let buyEnabled = opts.buyEnabled ?? true;
  let legacyServer = opts.legacyServer ?? false;
  let dropNextStartResp = false;
  let forceFinishStatus = null; // null | 'cancelled' | 'left' | 'buy_disabled_200' | 'buy_disabled_403'
  const shifts = new Map();

  const townBody = {
    id: TOWN_ID,
    name: '兰州',
    metaVersion: 1,
    townInstanceId: '11111111-2222-4333-8444-000000000001',
    journeyCityId: 'lanzhou',
    streets: [{ id: 'gaolanlu', name: '皋兰路', mods: { work: 0 } }],
    buffs: {},
    isActive: true,
  };

  t.mock.method(globalThis, 'fetch', async (url, init) => {
    const u = String(url);
    const method = (init?.method || 'GET').toUpperCase();
    const body = init?.body ? JSON.parse(String(init.body)) : undefined;
    calls.push({ url: u, method, body });

    if (u.includes('/v1/core/pets/me') && !u.includes('/ext/')) {
      return Response.json({
        ok: true,
        data: { id: PET_ID, petId: PET_ID, name: '测试鱼', residency: { townId: TOWN_ID, townName: '兰州', street: 'gaolanlu' } },
      });
    }
    if (u.includes('/v1/core/catalog/snapshot')) {
      return Response.json({ ok: true, data: { items: [], jobs: [] } });
    }
    if (u.includes('/v1/towns/' + TOWN_ID) && method === 'GET') {
      return Response.json({ ok: true, data: townBody });
    }
    if (u.endsWith('/v1/towns') && method === 'GET') {
      return Response.json({ ok: true, data: { towns: [townBody] } });
    }
    if (u.includes('/v1/whale-bank/info')) {
      return Response.json({
        ok: true,
        data: {
          wagePetId: PET_ID,
          wageCents: 0,
          buyEnabled,
          minExchange: 10,
          balance: whaleBalance,
          todayBuyUsed: 0,
          todayBuyLimit: 100,
          todaySellUsed: 0,
          todaySellLimit: 200,
          deposits: [],
          barometer: makeBarometer({ updatedAt: new Date(nowMs).toISOString() }),
        },
      });
    }
    if (u.endsWith('/v1/whale-bank/work')) {
      if (method === 'GET') {
        const working = [...shifts.values()].find((s) => s.status === 'working');
        return Response.json({
          ok: true,
          data: working
            ? { petId: PET_ID, day: '2026-12-31', status: 'working', key: working.key, jobId: working.jobId, townId: TOWN_ID, street: '皋兰路' }
            : { petId: PET_ID, day: '2026-12-31', status: 'free' },
        });
      }
      const { action, key, jobId, payout } = body;
      const job = JOBS.find((j) => j.id === jobId);
      const shiftTpl = CAREER_MAJOR_SPECS.flatMap((s) => s.shifts).find((sh) => sh.id === jobId);
      const quote = job
        ? directWhaleForJob(job)
        : shiftTpl
          ? directWhaleForCareerShift(shiftTpl.id, shiftTpl.basePay, shiftTpl.materialCost)
          : { eligible: false, netCents: 0 };

      if (!quote.eligible) {
        return Response.json({ ok: false, error: { code: 'WAGE_UNVERIFIED', message: '岗位、地点或资历未核定，仅计本地工资' } }, { status: 422 });
      }
      if ((action === 'preview' || action === 'start') && !buyEnabled) {
        return Response.json({ ok: false, error: { code: 'BUY_DISABLED', message: '总服暂未开启购汇/直发鲸' } }, { status: 403 });
      }
      if (action === 'preview') {
        return Response.json({
          ok: true,
          data: {
            petId: PET_ID, key, jobId, status: 'preview', netCents: quote.netCents, dueMs: 0,
            ...(!legacyServer ? { payout: payout || 'whale' } : {}),
          },
        });
      }
      if (action === 'start') {
        const rec = { key, jobId, netCents: quote.netCents, dueMs: nowMs + 60_000, status: 'working', payout: legacyServer ? 'quota' : (payout || 'whale') };
        shifts.set(key, rec);
        if (dropNextStartResp) {
          dropNextStartResp = false;
          throw new Error('模拟 start 回执丢失');
        }
        return Response.json({
          ok: true,
          data: {
            petId: PET_ID, key, jobId, status: 'working', netCents: rec.netCents, dueMs: rec.dueMs,
            ...(!legacyServer ? { payout: rec.payout } : {}),
          },
        });
      }
      if (action === 'lookup') {
        const rec = shifts.get(key);
        if (!rec) return Response.json({ ok: false, error: { code: 'WAGE_MISSING', message: '暂未查到开班凭据' } }, { status: 404 });
        return Response.json({
          ok: true,
          data: {
            petId: PET_ID, key, jobId, status: rec.status, netCents: rec.netCents, dueMs: rec.dueMs,
            ...(!legacyServer ? { payout: rec.payout } : {}),
            ...(rec.status === 'paid' && rec.payout === 'whale' && !legacyServer
              ? { whaleCreditedCents: rec.netCents, whaleBalance, ledgerId: `hub-led-${key}` }
              : {}),
          },
        });
      }
      if (action === 'cancel') {
        const rec = shifts.get(key);
        if (rec && rec.status === 'working') rec.status = 'cancelled';
        return Response.json({
          ok: true,
          data: {
            petId: PET_ID, key, jobId, status: rec?.status ?? 'cancelled', netCents: rec?.netCents ?? 0, dueMs: rec?.dueMs ?? 0,
            ...(!legacyServer ? { payout: rec?.payout ?? 'whale' } : {}),
          },
        });
      }
      if (action === 'finish') {
        const rec = shifts.get(key);
        if (!rec) return Response.json({ ok: false, error: { code: 'WAGE_MISSING', message: '暂未查到开班凭据' } }, { status: 404 });
        if (forceFinishStatus === 'buy_disabled_403') {
          forceFinishStatus = null;
          return Response.json({ ok: false, error: { code: 'BUY_DISABLED', message: '直发鲸开关已关闭' } }, { status: 403 });
        }
        if (forceFinishStatus === 'buy_disabled_200') {
          forceFinishStatus = null;
          rec.status = 'cancelled';
          return Response.json({
            ok: true,
            data: { petId: PET_ID, key, jobId, status: 'cancelled', reason: 'BUY_DISABLED', netCents: rec.netCents, dueMs: rec.dueMs, payout: 'whale' },
          });
        }
        if (forceFinishStatus === 'cancelled' || forceFinishStatus === 'left') {
          const st = forceFinishStatus;
          forceFinishStatus = null;
          rec.status = st;
          return Response.json({
            ok: true,
            data: { petId: PET_ID, key, jobId, status: st, netCents: rec.netCents, dueMs: rec.dueMs, payout: 'whale' },
          });
        }
        if (rec.status === 'working') {
          rec.status = 'paid';
          if (rec.payout === 'whale' && !legacyServer) {
            whaleBalance = Math.round((whaleBalance * 100) + rec.netCents) / 100;
          }
        }
        return Response.json({
          ok: true,
          data: {
            petId: PET_ID, key, jobId, status: 'paid', netCents: rec.netCents, dueMs: rec.dueMs,
            ...(!legacyServer && rec.payout === 'whale'
              ? { payout: 'whale', whaleCreditedCents: rec.netCents, whaleBalance, ledgerId: `hub-led-${key}` }
              : {}),
          },
        });
      }
    }
    return Response.json({ ok: true, data: {} });
  });

  const makeWorld = (offline = false) => {
    const cfg = {
      ...LIFE_DEFAULTS(),
      enabled: true,
      weatherMode: 'builtin',
      updateNoticeEnabled: false,
      dlcCareerAcademyEnabled: true,
      hubUrl: offline ? '' : HUB_URL,
      hubTownId: offline ? '' : TOWN_ID,
      townUrl: '',
    };
    const w = new LifeWorld({
      dataDir: dir,
      cfg,
      botName: '直发测试鱼',
      now: () => new Date(nowMs),
      rnd: () => 0.45, // 浮动岗在标准档（非次品、非溢价），便于精确核对金额
    });
    w.host = makeHost();
    if (!offline) {
      w.hubAuth = { hubUrl: HUB_URL, petId: PET_ID, token: TOKEN, townId: TOWN_ID };
    }
    return w;
  };

  const prepState = async (w, ownCash = 500) => {
    const s = w.state;
    Object.assign(s.money, { ownCash, allowanceCash: 40, cash: ownCash + 40, walletVersion: 2 });
    s.hubTownId = TOWN_ID;
    s.street = s.home.street = '皋兰路';
    s.job.days = 60;
    s.job.certs = ['厨师证', '摄影证', '驾照', '护工证', '私用飞行执照'];
    s.job.lastAt = '';
    s.skills.cooking = 0;
    s.skills.labor = 0;
    s.skills.craft = 0;
    for (const k of Object.keys(s.vitals)) s.vitals[k] = 100;
    s.conditions = [];
    s.activity = null;
    s.asleepUntil = null;
    s.updatedAt = new Date(nowMs).toISOString();
    s.rentLastDay = '2026-12-31';
    s.dlcCareer = freshDlcCareerState(nowMs);
    s.dlcCareer.certs.craft = { level: 'senior', status: 'formal', obtainedAtMs: nowMs - 86_400_000, expiresAtMs: nowMs + 30 * 86_400_000, retakesLeft: 0 };
    w.persistState();
    if (w.isHubMode()) {
      await w.refreshTownInfo(w.stateGeneration, { force: true });
      calls.length = 0;
    }
  };

  return {
    dir,
    calls,
    shifts,
    makeWorld,
    prepState,
    advanceMin: (m) => { nowMs += m * 60_000; },
    getWhale: () => whaleBalance,
    setBuyEnabled: (v) => { buyEnabled = v; },
    setLegacyServer: (v) => { legacyServer = v; },
    setDropNextStartResp: (v) => { dropNextStartResp = v; },
    setForceFinishStatus: (v) => { forceFinishStatus = v; },
    call: (w, name, args = {}) => w.tools().find((x) => x.name === name).handler(args),
  };
}

test('1. WageProof 与 normWhale 严格校验 payout 与 heldOwnCents', () => {
  const base = {
    key: '00000000-0000-4000-8000-000000000001',
    hubUrl: HUB_URL,
    petId: PET_ID,
    jobId: 'cook',
    townId: TOWN_ID,
    street: '皋兰路',
    localId: '2026-12-31T01:00:00.000Z',
    stage: 'finish',
    netCents: 10000,
    localCents: 31000,
  };
  const okWhale = wageProofs([{ ...base, payout: 'whale', heldOwnCents: 10000 }]);
  assert.equal(okWhale.length, 1);
  assert.equal(okWhale[0].payout, 'whale');
  assert.equal(okWhale[0].heldOwnCents, 10000);

  const okQuota = wageProofs([{ ...base, payout: 'quota', heldOwnCents: 0 }]);
  assert.equal(okQuota[0].payout, 'quota');
  assert.equal(okQuota[0].heldOwnCents, 0);

  const bad = wageProofs([{ ...base, payout: 'invalid', heldOwnCents: -100 }]);
  assert.equal(bad[0].payout, undefined);
  assert.equal(bad[0].heldOwnCents, undefined);

  const badFloat = wageProofs([{ ...base, payout: 'whale', heldOwnCents: 12.5 }]);
  assert.equal(badFloat[0].payout, 'whale');
  assert.equal(badFloat[0].heldOwnCents, undefined);

  const nw = normWhale({ wages: [{ ...base, payout: 'whale', heldOwnCents: 10000 }] });
  assert.equal(nw?.wages?.[0]?.payout, 'whale');
  assert.equal(nw?.wages?.[0]?.heldOwnCents, 10000);
});

test('2. 全部 135 普通岗（128 居家 = 36 不封顶 + 92 封顶 100，7 纯旅途）、工坊岗与 32 学院工单判定一致性', () => {
  assert.equal(JOBS.length, 135);
  assert.equal(WAGE_DIRECT_UNCAPPED_JOB_IDS.size, 36);
  assert.equal(PURE_DESTINATION_JOB_IDS.size, 7);

  const expectedPureDest = [
    'waiter', 'tea_barista_helper', 'gift_wrapper', 'kitchen', 'homestay_host', 'aerial_landscape', 'sightseeing_pilot',
  ];
  for (const id of expectedPureDest) {
    assert.equal(PURE_DESTINATION_JOB_IDS.has(id), true, `应排除纯外地旅途岗 ${id}`);
  }

  let eligibleCount = 0;
  let uncappedCount = 0;
  let cappedCount = 0;
  let localOnlyCount = 0;

  for (const job of JOBS) {
    const info = directWhaleForJob(job);
    if (PURE_DESTINATION_JOB_IDS.has(job.id)) {
      localOnlyCount++;
      assert.equal(info.eligible, false, job.id);
      assert.equal(info.netCents, 0, job.id);
      assert.equal(info.badge, '仅本地自有', job.id);
      assert.equal(info.label, '仅计本地自有资金', job.id);
    } else {
      eligibleCount++;
      assert.equal(info.eligible, true, job.id);
      const isUncapped = !job.cert && !job.days && (!job.equip || hasSharedStudioGear(job.equip));
      assert.equal(WAGE_DIRECT_UNCAPPED_JOB_IDS.has(job.id), isUncapped, `36 基础岗判定不一致：${job.id}`);
      if (isUncapped) {
        uncappedCount++;
        assert.equal(info.capped100, false, job.id);
        assert.equal(info.netCents, info.rawNetCents, job.id);
      } else {
        cappedCount++;
        assert.equal(info.capped100, true, job.id);
        assert.equal(info.netCents, Math.min(info.rawNetCents, 10000), job.id);
        assert.ok(info.netCents <= 10000, job.id);
      }
    }
  }
  assert.equal(eligibleCount, 128);
  assert.equal(uncappedCount, 36);
  assert.equal(cappedCount, 92);
  assert.equal(localOnlyCount, 7);

  // 典型岗位精确核对
  const porter = directWhaleForJob(JOBS.find((j) => j.id === 'porter'));
  assert.equal(porter.netCents, 11200);
  assert.equal(porter.capped100, false);
  assert.equal(porter.badge, '预计直发112鲸');

  const cook = directWhaleForJob(JOBS.find((j) => j.id === 'cook'));
  assert.equal(cook.capped100, true);
  assert.equal(cook.rawNetCents, 24800);
  assert.equal(cook.netCents, 10000);
  assert.equal(cook.badge, '直发最高100鲸');
  assert.equal(cook.label, '完班直发最高 100 鲸，余款入自有');

  // 居家航空 5 岗不吃地面 driving_pay_mult 加成，与 Hub AVIATION_JOB_IDS 口径一致
  const lp = directWhaleForJob(JOBS.find((j) => j.id === 'light_plane_pilot'), { townBuffs: { driving_pay_mult: 1.5 } });
  const lpBase = directWhaleForJob(JOBS.find((j) => j.id === 'light_plane_pilot'));
  assert.equal(lp.rawNetCents, lpBase.rawNetCents);
  assert.equal(lp.netCents, 10000);

  // 21 个 place=destination 但带 cities 的城限定岗必须纳入居家直发鲸
  const bjBook = directWhaleForJob(JOBS.find((j) => j.id === 'bj_alley_bookstore'));
  assert.equal(bjBook.eligible, true);
  assert.equal(bjBook.capped100, false);
  assert.equal(bjBook.netCents, 11400);

  // 工坊自定义岗仅本地自有
  const modJob = directWhaleForJob({
    id: 'mod:demo:tea_maker', pay: 200, tier: 'skilled', domain: 'cooking', place: 'home', modId: 'demo',
  });
  assert.equal(modJob.eligible, false);
  assert.equal(modJob.label, '仅计本地自有资金');

  // 32 个学院居家工单精确核对
  const allShifts = CAREER_MAJOR_SPECS.flatMap((s) => s.shifts);
  assert.equal(allShifts.length, 32);
  let acadUncapped = 0;
  let acadCapped = 0;
  for (const sh of allShifts) {
    const info = directWhaleForCareerShift(sh.id, sh.basePay, sh.materialCost);
    assert.equal(info.eligible, true, sh.id);
    if (sh.id.endsWith('-unlicensed-odd')) {
      acadUncapped++;
      assert.equal(info.capped100, false, sh.id);
      assert.equal(info.netCents, 3574, sh.id);
      assert.equal(info.badge, '预计直发35.74鲸', sh.id);
    } else {
      acadCapped++;
      assert.equal(info.capped100, true, sh.id);
      if (sh.id.endsWith('-unlicensed-skilled')) {
        // 自身净额 67.86 < 100，绝不虚增到 100
        assert.equal(info.rawNetCents, 6786, sh.id);
        assert.equal(info.netCents, 6786, sh.id);
        assert.equal(info.badge, '预计直发67.86鲸', sh.id);
      } else {
        if (sh.id.endsWith('-assist-normal')) assert.equal(info.rawNetCents, 20475, sh.id);
        else if (/-typical-(normal|duty)$/.test(sh.id)) assert.equal(info.rawNetCents, 25600, sh.id);
        else if (/-core-(normal|duty)$/.test(sh.id)) assert.equal(info.rawNetCents, 32960, sh.id);
        else if (sh.id.endsWith('-core-intense')) assert.equal(info.rawNetCents, 40800, sh.id);
        assert.equal(info.netCents, 10000, sh.id);
        assert.equal(info.badge, '直发最高100鲸', sh.id);
      }
    }
  }
  assert.equal(acadUncapped, 4);
  assert.equal(acadCapped, 28);
});

test('3. 持证岗厨师(¥310 浮动档 passable ¥248)与护工(定薪 ¥260)：直发 100 鲸 + 余款入自有，账本一致', async (t) => {
  // 3a: 厨师（浮动持证岗，base=310，固定 Math.random=0.45 命中 passable 保底 0.8 -> workEarned=248 -> 直发 100 鲸 + 自有 ¥148）
  {
    t.mock.method(Math, 'random', () => 0.45);
    const h = createHarness(t);
    const w = h.makeWorld();
    await h.prepState(w, 500);
    const startRes = await h.call(w, 'life_work', { action: 'work', job_id: 'cook' });
    assert.match(startRes.text, /总服已登记，完班预计直发 100 鲸/);
    assert.equal(w.state.whale.wages.length, 1);
    assert.equal(w.state.whale.wages[0].payout, 'whale');
    assert.equal(w.state.whale.wages[0].netCents, 10000);

    h.advanceMin(360);
    await w.settleBeforeTool(new Date(Date.parse('2026-12-31T07:00:00Z')));

    // 完班时原子暂扣 ¥100：500 + 248 - 100 = 648，总服直发 100 鲸
    assert.equal(w.state.money.ownCash, 648);
    assert.equal(w.state.money.allowanceCash, 40);
    assert.equal(w.state.whale.wages?.length ?? 0, 0);
    assert.equal(h.getWhale(), 150);

    const cashRows = readLedgerV2(h.dir).filter((r) => r.source === 'life_work' && r.kind === 'income');
    assert.equal(cashRows.length, 1);
    assert.equal(cashRows[0].amount, 148);
    assert.match(cashRows[0].note, /待总服直发 100 鲸，余款 ¥148 已入自有/);

    const whaleRows = readWhaleLedger(h.dir);
    assert.equal(whaleRows.length, 1);
    assert.equal(whaleRows[0].source, 'wage_direct');
    assert.equal(whaleRows[0].amount, 100);
    assert.equal(whaleRows[0].balanceAfter, 150);
    assert.match(w.state.whale.wageNotice.text, /直发 100 鲸至鲸账户/);
  }

  // 3b: 护工（定薪持证岗，base=260，mat=8 -> 直发 100 鲸 + 自有入账 ¥160，净增 ¥152）
  {
    const h = createHarness(t);
    const w = h.makeWorld();
    await h.prepState(w, 500);
    const startRes = await h.call(w, 'life_work', { action: 'work', job_id: 'caregiver' });
    assert.match(startRes.text, /完班预计直发 100 鲸/);
    assert.equal(w.state.money.ownCash, 492);
    h.advanceMin(360);
    await h.call(w, 'life_whale_bank_info');
    assert.equal(w.state.money.ownCash, 652); // 500 - 8 + 260 - 100
    assert.equal(h.getWhale(), 150);
  }
});

test('4. 基础岗搬货(¥112)：直发 112 鲸 + 自有 ¥0，不虚增家庭账本', async (t) => {
  const h = createHarness(t);
  const w = h.makeWorld();
  await h.prepState(w, 500);

  const startRes = await h.call(w, 'life_work', { action: 'work', job_id: 'porter' });
  assert.match(startRes.text, /完班预计直发 112 鲸/);
  assert.equal(w.state.whale.wages[0].netCents, 11200);

  h.advanceMin(240);
  const bankInfo = await h.call(w, 'life_whale_bank_info');
  assert.equal(bankInfo.balance, 162);
  assert.equal(w.state.money.ownCash, 500);
  assert.equal(w.state.whale.wages?.length ?? 0, 0);

  // ¥0 入自有，不写入虚假 ¥112 现金流水
  const cashIncome = readLedgerV2(h.dir).filter((r) => r.source === 'life_work' && r.kind === 'income');
  assert.equal(cashIncome.length, 0);

  const whaleRows = readWhaleLedger(h.dir);
  assert.equal(whaleRows.length, 1);
  assert.equal(whaleRows[0].source, 'wage_direct');
  assert.equal(whaleRows[0].amount, 112);
});

test('5. 学院持证岗(封顶 100 鲸) 与 学院无证零活岗(35.74 鲸) 直发鲸与余款入自有', async (t) => {
  const h = createHarness(t);
  const w = h.makeWorld();
  await h.prepState(w, 500);

  // 5a: 学院持证岗 craft-assist-normal (base 300, mat 12 -> capped 100 鲸)
  const s1 = await h.call(w, 'life_career', { action: 'start_shift', major: 'craft', shiftId: 'craft-assist-normal' });
  assert.equal(s1.ok, true, s1.text);
  assert.match(s1.text, /完班预计直发 100 鲸/);
  assert.equal(w.state.money.ownCash, 488); // 500 - 12 垫料
  h.advanceMin(360);
  const info1 = await h.call(w, 'life_whale_bank_info');
  assert.equal(info1.balance, 150);
  const h1 = w.state.dlcCareer.history[0];
  assert.equal(w.state.money.ownCash, Math.round((500 + h1.netPay - 100) * 100) / 100);
  assert.equal(readWhaleLedger(h.dir).filter((r) => r.source === 'wage_direct').length, 1);

  // 5b: 学院无证零活岗 craft-unlicensed-odd (base 55, mat 4 -> 35.74 鲸)
  h.advanceMin(24 * 60);
  w.state.job.lastAt = '';
  w.state.vitals.energy = 100;
  w.state.vitals.food = 100;
  w.state.vitals.clean = 100;
  w.state.rentLastDay = '2027-01-01';
  const cashBeforeOdd = w.state.money.ownCash;
  const s2 = await h.call(w, 'life_career', { action: 'start_shift', major: 'craft', shiftId: 'craft-unlicensed-odd' });
  assert.equal(s2.ok, true, s2.text);
  assert.match(s2.text, /完班预计直发 35\.74 鲸/);
  h.advanceMin(90);
  const info2 = await h.call(w, 'life_whale_bank_info');
  assert.equal(info2.balance, 185.74);
  const h2 = w.state.dlcCareer.history[1];
  assert.equal(w.state.money.ownCash, Math.round((cashBeforeOdd + h2.netPay - 35.74) * 100) / 100);
  assert.equal(readWhaleLedger(h.dir).filter((r) => r.source === 'wage_direct').length, 2);
});

test('6. 中途取消 / left / BUY_DISABLED / 离线 → 零吞薪、原子退还暂扣自有资金', async (t) => {
  // 6a: 中途取消不暂扣、不发鲸
  {
    const h = createHarness(t);
    const w = h.makeWorld();
    await h.prepState(w, 500);
    await h.call(w, 'life_work', { action: 'work', job_id: 'porter' });
    h.advanceMin(10);
    await h.call(w, 'life_act', { kind: 'cancel' });
    assert.equal(w.state.money.ownCash, 500);
    assert.equal(h.getWhale(), 50);
    assert.equal(w.state.whale.wages?.length ?? 0, 0);
  }

  // 6b: 完班已暂扣 ¥112，finish 收到 left → 全额退还 ¥112 至 ownCash
  {
    const h = createHarness(t);
    const w = h.makeWorld();
    await h.prepState(w, 500);
    await h.call(w, 'life_work', { action: 'work', job_id: 'porter' });
    h.setForceFinishStatus('left');
    h.advanceMin(240);
    await h.call(w, 'life_whale_bank_info');
    assert.equal(w.state.money.ownCash, 612);
    assert.equal(h.getWhale(), 50);
    assert.equal(readWhaleLedger(h.dir).length, 0);
    assert.match(w.state.whale.wageNotice.text, /暂扣的 ¥112 已全额退回自有资金/);
  }

  // 6c: 完班已暂扣 ¥112，finish 期间总服关开关返回 cancelled + BUY_DISABLED → 全额退还 ¥112
  {
    const h = createHarness(t);
    const w = h.makeWorld();
    await h.prepState(w, 500);
    await h.call(w, 'life_work', { action: 'work', job_id: 'porter' });
    h.setForceFinishStatus('buy_disabled_200');
    h.advanceMin(240);
    await h.call(w, 'life_whale_bank_info');
    assert.equal(w.state.money.ownCash, 612);
    assert.equal(h.getWhale(), 50);
    assert.match(w.state.whale.wageNotice.text, /暂扣的 ¥112 已全额退回自有资金/);
  }

  // 6d: start 时总服 BUY_DISABLED (403) → 清除 proof，完班全额本地自有
  {
    const h = createHarness(t, { buyEnabled: false });
    const w = h.makeWorld();
    await h.prepState(w, 500);
    const res = await h.call(w, 'life_work', { action: 'work', job_id: 'porter' });
    assert.match(res.text, /暂未开启直发鲸/);
    assert.equal(w.state.whale.wages?.length ?? 0, 0);
    h.advanceMin(240);
    await w.settleBeforeTool(new Date(Date.parse('2026-12-31T05:00:00Z')));
    assert.equal(w.state.money.ownCash, 612);
  }

  // 6e: 离线全额本地自有
  {
    const h = createHarness(t);
    const w = h.makeWorld(true);
    await h.prepState(w, 500);
    await h.call(w, 'life_work', { action: 'work', job_id: 'porter' });
    assert.equal(w.state.whale?.wages?.length ?? 0, 0);
    h.advanceMin(240);
    await w.settleBeforeTool(new Date(Date.parse('2026-12-31T05:00:00Z')));
    assert.equal(w.state.money.ownCash, 612);
  }
});

test('7. 丢 start 回执后 lookup 查回补扣：余额够先扣后 finish；余额不足改发 cancel 防双发', async (t) => {
  // 7a: 余额够 → lookup 查回 working(netCents=11200) → 原子补扣 ¥112 → 再发 finish → 直发 112 鲸
  {
    const h = createHarness(t);
    const w = h.makeWorld();
    await h.prepState(w, 500);
    h.setDropNextStartResp(true);
    const s = await h.call(w, 'life_work', { action: 'work', job_id: 'porter' });
    assert.match(s.text, /待总服核实/);
    assert.equal(w.state.whale.wages[0].netCents, undefined);

    h.advanceMin(240);
    // settleBeforeTool 触发 advanceWithWork(closeWage 时 netCents 未知 -> heldOwnCents=0, ownCash=612)
    // 随后 reconcileWages 触发 lookup -> 补扣 ¥112 (ownCash=500) -> finish -> 直发 112 鲸！
    const info = await h.call(w, 'life_whale_bank_info');
    assert.equal(w.state.money.ownCash, 500);
    assert.equal(info.balance, 162);
    assert.equal(w.state.whale.wages?.length ?? 0, 0);
    const workActions = h.calls.filter((c) => c.url.endsWith('/v1/whale-bank/work') && c.method === 'POST').map((c) => c.body.action);
    assert.deepEqual(workActions, ['start', 'lookup', 'finish']);
  }

  // 7b: 余额不足（期间玩家已把本地薪花光）→ lookup 查回后改发 cancel 放弃发鲸（保留已领本地薪，绝不双发）
  {
    const h = createHarness(t);
    const w = h.makeWorld();
    await h.prepState(w, 500);
    h.setDropNextStartResp(true);
    await h.call(w, 'life_work', { action: 'work', job_id: 'porter' });
    h.advanceMin(240);
    // 先仅跑本地推进不触发 reconcileWages，模拟完班拿到 ¥112 后玩家花到只剩 ¥50
    w.advanceWithWork(new Date(Date.parse('2026-12-31T05:00:00Z')), { phase: 'home' });
    assert.equal(w.state.money.ownCash, 612);
    assert.equal(w.state.whale.wages[0].heldOwnCents, 0);
    w.state.money.ownCash = 50;
    w.state.money.cash = 90;
    w.persistState();

    await h.call(w, 'life_whale_bank_info');
    assert.equal(w.state.money.ownCash, 50);
    assert.equal(h.getWhale(), 50); // 0 鲸入账，绝不双发！
    assert.equal(w.state.whale.wages?.length ?? 0, 0);
    const workActions = h.calls.filter((c) => c.url.endsWith('/v1/whale-bank/work') && c.method === 'POST').map((c) => c.body.action);
    assert.deepEqual(workActions, ['start', 'lookup', 'cancel']);
  }
});

test('8. 旧服降级（返回 paid 但无 whaleCreditedCents）→ 全额退回 heldOwnCents 至 ownCash', async (t) => {
  const h = createHarness(t, { legacyServer: true });
  const w = h.makeWorld();
  await h.prepState(w, 500);

  await h.call(w, 'life_work', { action: 'work', job_id: 'porter' });
  assert.equal(w.state.whale.wages[0].netCents, 11200);
  // 模拟客户端仍以 payout='whale' 暂扣了 ¥112（旧服忽略 payout，finish 返回 paid 但无 whaleCreditedCents）
  w.state.whale.wages[0].payout = 'whale';
  h.advanceMin(240);
  await h.call(w, 'life_whale_bank_info');

  assert.equal(w.state.money.ownCash, 612);
  assert.equal(h.getWhale(), 50);
  assert.equal(readWhaleLedger(h.dir).length, 0);
  assert.match(w.state.whale.wageNotice.text, /暂扣的 ¥112 自有资金已全额退回/);
});

test('9. 重复 finish / 重放 syncWage 零双发（鲸账幂等防重）与工具/面板标注完整性', async (t) => {
  const h = createHarness(t);
  const w = h.makeWorld();
  await h.prepState(w, 500);

  await h.call(w, 'life_work', { action: 'work', job_id: 'porter' });
  const key = w.state.whale.wages[0].key;
  h.advanceMin(240);
  await h.call(w, 'life_whale_bank_info');
  assert.equal(readWhaleLedger(h.dir).length, 1);

  // 人工重放同一笔直发鲸流水写入 -> 幂等防重，仍只有 1 条
  w.recordDirectWhaleLedger(key, 'porter', TOWN_ID, { whaleCreditedCents: 11200, whaleBalance: 162, ledgerId: `hub-led-${key}` });
  assert.equal(readWhaleLedger(h.dir).length, 1);

  // 工具文本标注：life_work(list) 与 life_whale_bank_info
  const listRes = await h.call(w, 'life_work', { action: 'list' });
  assert.match(listRes.text, /直发鲸规则/);
  assert.match(listRes.text, /直发最高100鲸|预计直发\d+鲸/);

  const bankRes = await h.call(w, 'life_whale_bank_info');
  assert.match(bankRes.text, /完班直发鲸/);
  assert.match(bankRes.text, /元换鲸保持日限 100 鲸/);

  // 学院兼职标注仅本地自有
  const board = buildCareerBoard(w.state, new Date('2026-12-31T08:00:00Z'));
  assert.match(board.text, /今日兼职（仅计本地自有资金/);
  assert.ok(board.groups[0].jobs.some((j) => j.directWhale?.badge === '预计直发35.74鲸'));
  assert.ok(board.groups[0].jobs.some((j) => j.directWhale?.badge === '直发最高100鲸'));

  // CareerOverview 全部 135 岗位含 directWhale
  const ov = buildCareerOverview(w.state, new Date('2026-12-31T08:00:00Z'), { currentCity: '兰州', phase: 'home' });
  assert.equal(ov.jobs.length, 135);
  assert.equal(ov.jobs.filter((j) => j.directWhale?.eligible).length, 128);
  assert.equal(ov.jobs.filter((j) => j.directWhale?.eligible === false).length, 7);

  // 3.17.3 面板源码含 wage_direct 中文标签、直发鲸帮助词条、无新增禁用代词
  const panelSrc = readFileSync(new URL('../' + pkg.cortico.webUiClient, import.meta.url), 'utf8');
  assert.match(panelSrc, /wage_direct:\s*'完班直发鲸'/);
  assert.match(panelSrc, /id:\s*'direct_whale_wage'/);
  assert.match(panelSrc, /data-direct-whale/);
});

test('10. 学院兼职 / 续班加班全额本地自有不扣不发，手动 cancel_record 对已暂扣单全额退还零吞薪', async (t) => {
  // 10a: 学院兼职仅计本地自有
  {
    const h = createHarness(t);
    const w = h.makeWorld();
    await h.prepState(w, 500);
    const board = buildCareerBoard(w.state, new Date('2026-12-31T01:00:00Z'));
    const ptLine = board.text.split('\n').find((l) => /^\s+pt-/.test(l));
    const offerId = ptLine.trim().split(/\s+/)[0];
    const ptStart = await h.call(w, 'life_career', { action: 'part_time', offerId });
    assert.equal(ptStart.ok, true, ptStart.text);
    assert.match(ptStart.text, /仅计本地自有资金/);
    assert.equal(w.state.whale?.wages?.length ?? 0, 0);
    h.advanceMin(180);
    await w.settleBeforeTool(new Date(Date.parse('2026-12-31T04:00:00Z')));
    assert.ok(w.state.money.ownCash > 500);
    assert.equal(h.getWhale(), 50);
  }

  // 10b: 学院值守班完班直发 100 鲸，随后的续班加班全额本地自有不扣不发
  {
    const h = createHarness(t);
    const w = h.makeWorld();
    await h.prepState(w, 500);
    const s = await h.call(w, 'life_career', { action: 'start_shift', major: 'craft', shiftId: 'craft-core-duty' });
    assert.equal(s.ok, true, s.text);
    h.advanceMin(480);
    await h.call(w, 'life_whale_bank_info');
    assert.equal(h.getWhale(), 150);
    const cashAfterBase = w.state.money.ownCash;
    w.state.vitals.energy = 100;
    const ot = await h.call(w, 'life_career', { action: 'overtime', major: 'craft', minutes: 60 });
    assert.equal(ot.ok, true, ot.text);
    assert.match(ot.text, /仅计本地自有资金/);
    assert.equal(w.state.whale?.wages?.length ?? 0, 0);
    h.advanceMin(60);
    await w.settleBeforeTool(new Date(Date.parse('2026-12-31T10:00:00Z')));
    assert.ok(w.state.money.ownCash > cashAfterBase);
    assert.equal(h.getWhale(), 150); // 加班不额外发鲸
  }

  // 10c: 手动 cancel_record 放弃已暂扣的完班凭据 → 全额退回 heldOwnCents，零吞薪
  {
    const h = createHarness(t);
    const w = h.makeWorld();
    await h.prepState(w, 500);
    await h.call(w, 'life_work', { action: 'work', job_id: 'porter' });
    const key = w.state.whale.wages[0].key;
    h.advanceMin(240);
    // 仅本地完班暂扣 ¥112（不触发 syncWage finish）
    w.advanceWithWork(new Date(Date.parse('2026-12-31T05:00:00Z')), { phase: 'home' });
    assert.equal(w.state.money.ownCash, 500);
    assert.equal(w.state.whale.wages[0].heldOwnCents, 11200);
    const cancelRes = await h.call(w, 'life_work', { action: 'cancel_record', shift_key: key, confirm: true });
    assert.equal(cancelRes.status, 'cancelled');
    assert.match(cancelRes.text, /暂扣的 ¥112 已全额退回自有资金/);
    assert.equal(w.state.money.ownCash, 612);
    assert.equal(h.getWhale(), 50);
  }
});

test('11. [P0 回归] 存量 3.17.2 在途班次升级到 3.17.3：lookup/finish 与 cancel_record 兼容新服与旧服 .strict()，零 422 且零双发', async (t) => {
  // 11a: 新服 + 3.17.2 存档无 payout 凭据 → lookup 省略 payout，finish 为 quota（绝不误传 whale），零 422，零双发
  {
    const h = createHarness(t);
    const w = h.makeWorld();
    await h.prepState(w, 500);
    const legacyKey = '22222222-2222-4222-8222-222222222222';
    const localId = '2026-12-31T01:00:00.000Z';
    h.shifts.set(legacyKey, {
      key: legacyKey,
      jobId: 'porter',
      netCents: 11200,
      dueMs: Date.parse('2026-12-31T05:00:00Z'),
      status: 'working',
      payout: 'quota',
    });
    w.state.whale = {
      wages: [{
        key: legacyKey,
        hubUrl: HUB_URL,
        petId: PET_ID,
        jobId: 'porter',
        townId: TOWN_ID,
        street: '皋兰路',
        localId,
        stage: 'finish',
        localCents: 11200,
      }],
    };
    w.state.money.ownCash = 612;
    w.state.money.cash = 652;
    w.persistState();

    const origFetch = globalThis.fetch;
    const seenWorkBodies = [];
    t.mock.method(globalThis, 'fetch', async (url, init) => {
      if (String(url).endsWith('/v1/whale-bank/work') && init?.body) {
        const b = JSON.parse(String(init.body));
        seenWorkBodies.push(b);
        if (b.payout === 'whale') {
          return Response.json({ ok: false, error: { code: 'WAGE_UNVERIFIED', message: '旧档 quota 班次不得误传 whale' } }, { status: 422 });
        }
      }
      return origFetch(url, init);
    });

    await h.call(w, 'life_whale_bank_info');
    assert.deepEqual(seenWorkBodies.map((b) => b.action), ['lookup', 'finish']);
    assert.equal(Object.hasOwn(seenWorkBodies[0], 'payout'), false, '首次 lookup 省略 payout');
    assert.notEqual(seenWorkBodies[1].payout, 'whale', 'finish 绝不误传 whale');
    assert.equal(w.state.whale.wages?.length ?? 0, 0, '旧档班次应正常完班核销');
    assert.equal(w.state.money.ownCash, 612, '旧档 quota 模式不扣自有资金');
    assert.equal(h.getWhale(), 50, '旧档 quota 模式不直发鲸，零双发');
    assert.equal(readWhaleLedger(h.dir).length, 0);
  }

  // 11b: 未升级旧服（9695c230 Zod .strict() 拒收任意 payout 字段）+ 3.17.2 存档无 payout 凭据 → 全程省略 payout，零 422
  {
    const h = createHarness(t, { legacyServer: true });
    const w = h.makeWorld();
    await h.prepState(w, 500);
    const legacyKey = '44444444-4444-4444-8444-444444444444';
    h.shifts.set(legacyKey, {
      key: legacyKey,
      jobId: 'porter',
      netCents: 11200,
      dueMs: Date.parse('2026-12-31T05:00:00Z'),
      status: 'working',
      payout: 'quota',
    });
    w.state.whale = {
      wages: [{
        key: legacyKey,
        hubUrl: HUB_URL,
        petId: PET_ID,
        jobId: 'porter',
        townId: TOWN_ID,
        street: '皋兰路',
        localId: '2026-12-31T01:00:00.000Z',
        stage: 'finish',
        localCents: 11200,
      }],
    };
    w.state.money.ownCash = 612;
    w.state.money.cash = 652;
    w.persistState();

    const origFetch = globalThis.fetch;
    const seenWorkBodies = [];
    t.mock.method(globalThis, 'fetch', async (url, init) => {
      if (String(url).endsWith('/v1/whale-bank/work') && init?.body) {
        const b = JSON.parse(String(init.body));
        seenWorkBodies.push(b);
        if (Object.hasOwn(b, 'payout')) {
          return Response.json({ ok: false, error: { code: 'INVALID_BODY', message: '旧服 .strict() 不接受 payout 字段' } }, { status: 400 });
        }
      }
      return origFetch(url, init);
    });

    await h.call(w, 'life_whale_bank_info');
    assert.deepEqual(seenWorkBodies.map((b) => b.action), ['lookup', 'finish']);
    assert.ok(seenWorkBodies.every((b) => !Object.hasOwn(b, 'payout')), '旧服场景 lookup 与 finish 均须省略 payout');
    assert.equal(w.state.whale.wages?.length ?? 0, 0);
    assert.equal(w.state.money.ownCash, 612);
  }

  // 11c: 3.17.2 遗留在途班次执行 life_work(action="cancel_record")：省略 payout，零 422 正常撤班
  {
    const h = createHarness(t);
    const w = h.makeWorld();
    await h.prepState(w, 500);
    const legacyKey = '33333333-3333-4333-8333-333333333333';
    h.shifts.set(legacyKey, {
      key: legacyKey,
      jobId: 'porter',
      netCents: 11200,
      dueMs: Date.parse('2026-12-31T05:00:00Z'),
      status: 'working',
      payout: 'quota',
    });
    w.state.whale = {
      wages: [{
        key: legacyKey,
        hubUrl: HUB_URL,
        petId: PET_ID,
        jobId: 'porter',
        townId: TOWN_ID,
        street: '皋兰路',
        localId: '2026-12-31T01:00:00.000Z',
        stage: 'open',
      }],
    };
    w.persistState();

    const origFetch = globalThis.fetch;
    const cancelBodies = [];
    t.mock.method(globalThis, 'fetch', async (url, init) => {
      if (String(url).endsWith('/v1/whale-bank/work') && init?.body) {
        const b = JSON.parse(String(init.body));
        cancelBodies.push(b);
        if (Object.hasOwn(b, 'payout')) {
          return Response.json({ ok: false, error: { code: 'WAGE_UNVERIFIED', message: '旧档撤班不得传入 payout' } }, { status: 422 });
        }
      }
      return origFetch(url, init);
    });

    const res = await h.call(w, 'life_work', { action: 'cancel_record', shift_key: legacyKey, confirm: true });
    assert.equal(res.status, 'cancelled', res.text);
    assert.equal(cancelBodies.length, 1);
    assert.equal(Object.hasOwn(cancelBodies[0], 'payout'), false, '旧档 cancel_record 必须省略 payout');
    assert.equal(w.state.whale.wages?.length ?? 0, 0);
  }
});

test('12. [P1 回归] 非 1:1 / 非 0% 费率（netCents=10000, whaleCreditedCents=9000, heldOwnCents=10000）绝不把费差错退自有', async (t) => {
  t.mock.method(Math, 'random', () => 0.45);
  const h = createHarness(t);
  const w = h.makeWorld();
  await h.prepState(w, 500);

  await h.call(w, 'life_work', { action: 'work', job_id: 'cook' });
  const key = w.state.whale.wages[0].key;
  h.advanceMin(360);

  // 拦截 finish 回包模拟非 1:1 / 非 0% 汇率费率：本金 10000 分，折算扣费后实发 9000 鲸分（90 鲸）
  const origFetch = globalThis.fetch;
  t.mock.method(globalThis, 'fetch', async (url, init) => {
    if (String(url).endsWith('/v1/whale-bank/work') && init?.body) {
      const b = JSON.parse(String(init.body));
      if (b.action === 'finish' && b.key === key) {
        return Response.json({
          ok: true,
          data: {
            petId: PET_ID,
            key,
            jobId: 'cook',
            status: 'paid',
            payout: 'whale',
            netCents: 10000,
            whaleCreditedCents: 9000,
            whaleBalance: 140,
            dueMs: Date.parse('2026-12-31T07:00:00Z'),
            ledgerId: `hub-fee-${key}`,
          },
        });
      }
    }
    return origFetch(url, init);
  });

  await w.settleBeforeTool(new Date(Date.parse('2026-12-31T07:00:00Z')));
  // 500 + 248(passable) - 100(heldOwnCents=10000) = 648，绝不能因 whaleCreditedCents=9000 错退 ¥10 变成 658！
  assert.equal(w.state.money.ownCash, 648, '费差 1000 分绝不能错退成自有资金');
  assert.equal(readLedgerV2(h.dir).filter((r) => r.purpose === 'wage_hold_refund').length, 0);
  const wLed = readWhaleLedger(h.dir);
  assert.equal(wLed.length, 1);
  assert.equal(wLed[0].amount, 90);
  assert.doesNotMatch(w.state.whale.wageNotice.text, /多暂扣/);
});
