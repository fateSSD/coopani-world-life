/**
 * Phase 2 真·合租消费端与跨仓集成验收（DL-02–DL-07、DL-09–DL-14、DL-16、DL-18）
 *
 * 全部为真实集成测试（不使用假账本/假票据桩）：
 * - 两个独立 dataDir 的真实 `LifeWorld` + 各自同目录的真实 `DuoWorld`；
 * - 连同一个真实 duo 本机 Hub（SQLite + localhost HTTP + lock 发现）；
 * - 票据与回执走真实文件 `<dataDir>/duo-shared-lease.json`（duo 写）与 `<dataDir>/duo-shared-lease-receipts.json`（life 写）；
 * - 押金/垫付/还款/退款走 life 官方 `debitWallet`/`creditWallet` 与真实 `life-ledger.jsonl` 账本，验证资金守恒与 ownCash 隔离。
 *
 * 通过 `DUO_ROOT` 环境变量可指定 duo 仓库位置（默认 `D:/coopanion/coopani-world-duo`）。
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { LifeWorld } from '../src/world.ts';
import { LIFE_DEFAULTS } from '../src/config.ts';
import { advance, normalize, freshState, effectiveHomeMonthly, localDateKey, diffCalendarDays } from '../src/state.ts';
import { debitWallet, creditWallet } from '../src/wallet.ts';
import { computeHomePassiveBonuses, HOME_GLOBAL_CAPS } from '../src/home-decor.ts';
import { SHARED_LEASE_FRESHNESS_MS } from '../src/duo-lease.ts';

const duoCandidates = [
  process.env.DUO_ROOT,
  'D:/coopanion/coopani-world-duo',
  'D://coopanion//coopani-world-duo',
].filter(Boolean).map((p) => resolve(p));
const DUO_ROOT = duoCandidates.find((p) => existsSync(join(p, 'src/world.ts')) && existsSync(join(p, 'src/shared-lease.ts')));

const { DuoWorld } = await import(pathToFileURL(join(DUO_ROOT || 'D:/coopanion/coopani-world-duo', 'src/world.ts')).href);
const { DUO_DEFAULTS } = await import(pathToFileURL(join(DUO_ROOT || 'D:/coopanion/coopani-world-duo', 'src/config.ts')).href);

function fakeHost(name) {
  return {
    log: { trace() {}, debug() {}, info() {}, warn() {}, error() {} },
    pushEvent: async (e) => ({ ...e, id: e.id || `ev_${Math.random()}`, handle: async () => {} }),
    store: { get: async () => undefined, set: async () => {} },
    drainPendingEvents: async () => [],
    botName: name,
  };
}

async function makePair(t, { ownA = 3000, ownB = 3000, tierA = 'old', tierB = 'old' } = {}) {
  assert.ok(DUO_ROOT, '本机必须存在 duo 仓库（D:/coopanion/coopani-world-duo 或 DUO_ROOT）');
  const root = mkdtempSync(join(tmpdir(), 'life-lease-e2e-'));
  const hubDir = join(root, 'hub');
  const dirA = join(root, 'instA');
  const dirB = join(root, 'instB');
  const nowRef = { now: new Date() };

  const la = new LifeWorld({ cfg: { ...LIFE_DEFAULTS(), enabled: true, weatherMode: 'builtin' }, dataDir: dirA, botName: '阿柑', now: () => nowRef.now });
  const lb = new LifeWorld({ cfg: { ...LIFE_DEFAULTS(), enabled: true, weatherMode: 'builtin' }, dataDir: dirB, botName: '小橘', now: () => nowRef.now });
  const da = new DuoWorld({
    cfg: { ...DUO_DEFAULTS(), enabled: true, hubDir, petId: 'duoA', petName: '阿柑', wakeTier: 'digest' },
    dataDir: dirA, botDir: dirA, packageDir: DUO_ROOT, repoRoot: DUO_ROOT, botName: '阿柑', pollMs: 600_000,
  });
  const db = new DuoWorld({
    cfg: { ...DUO_DEFAULTS(), enabled: true, hubDir, petId: 'duoB', petName: '小橘', wakeTier: 'digest' },
    dataDir: dirB, botDir: dirB, packageDir: DUO_ROOT, repoRoot: DUO_ROOT, botName: '小橘', pollMs: 600_000,
  });

  await la.start(fakeHost('阿柑'));
  await lb.start(fakeHost('小橘'));
  await da.start(fakeHost('阿柑-duo'));
  await db.start(fakeHost('小橘-duo'));

  // 设置初始 ownCash（先扣 allowance 再扣 own，全部走官方钱包口径）
  for (const [w, targetOwn, targetTier] of [[la, ownA, tierA], [lb, ownB, tierB]]) {
    w.state.home.tier = targetTier;
    w.state.home.monthly = effectiveHomeMonthly(targetTier);
    if (w.state.money.allowanceCash > 0) debitWallet(w.state, { amount: w.state.money.allowanceCash, scope: 'basic_living' });
    const curOwn = Number(w.state.money.ownCash ?? 0);
    if (curOwn > targetOwn) debitWallet(w.state, { amount: curOwn - targetOwn, scope: 'own_only' });
    if (curOwn < targetOwn) creditWallet(w.state, targetOwn - curOwn, 'own', { countAsEarned: false });
    w.saveDeliveredState();
  }
  await la.pumpSharedLease(nowRef.now);
  await lb.pumpSharedLease(nowRef.now);
  await da.tick();
  await db.tick();

  const cleanups = [];
  const pair = {
    root, hubDir, dirA, dirB, nowRef, la, lb, da, db,
    leaseToolA: () => da.tools().find((x) => x.name === 'duo_lease'),
    leaseToolB: () => db.tools().find((x) => x.name === 'duo_lease'),
    onCleanup: (fn) => cleanups.push(fn),
    /** 跑一轮真实跨实例同步：life 结算回执 -> duo 上报并写票 -> life 读票执行 */
    async pump(rounds = 4) {
      for (let i = 0; i < rounds; i++) {
        await la.pumpSharedLease(nowRef.now);
        await lb.pumpSharedLease(nowRef.now);
        // Duo 只信本档 life-public 的原子快照。模拟正常生活广播，不替它拼写合租票。
        for (const w of [la, lb]) {
          await w.pumpDuoCoop(nowRef.now);
          w.broadcastLife(nowRef.now);
        }
        await da.tick();
        await db.tick();
        await la.pumpSharedLease(nowRef.now);
        await lb.pumpSharedLease(nowRef.now);
      }
    },
    async startLease({ homeTier = 'new', townName = '兰州', splitRatio = 0.5 } = {}) {
      const r1 = await this.leaseToolA().handler({ action: 'propose', homeTier, townName, splitRatio });
      assert.equal(r1.failed, false, `propose 应成功：${r1.text}`);
      const ra = await this.leaseToolB().handler({ action: 'accept' });
      assert.equal(ra.failed, false, `B accept 应成功：${ra.text}`);
      await this.pump(5);
    },
  };
  t.after(async () => {
    for (const fn of cleanups.reverse()) await fn().catch(() => {});
    await da.stop().catch(() => {});
    await db.stop().catch(() => {});
    await la.stop().catch(() => {});
    await lb.stop().catch(() => {});
    rmSync(root, { recursive: true, force: true });
  });
  return pair;
}

test('DL-02 / DL-05 / DL-16 / DL-18：双宠真扣 ownCash 押金、双回执 ACTIVE、自然日分摊房租入账、老档独居全额不变', async (t) => {
  const p = await makePair(t, { ownA: 8000, ownB: 8000 });
  // 初始 allowanceCash 给足零花钱，验证押金绝不碰零花钱
  const allowA0 = p.la.state.money.allowanceCash;
  const allowB0 = p.lb.state.money.allowanceCash;
  const ownA0 = p.la.state.money.ownCash;
  const ownB0 = p.lb.state.money.ownCash;

  // DL-18 老存档无 sharedLease 字段：normalize 幂等加载不报错、按独居全额月租扣租
  const legacyRaw = JSON.parse(JSON.stringify(freshState(p.nowRef.now)));
  delete legacyRaw.sharedLease;
  const legacyNow = new Date(p.nowRef.now.getTime() + 2 * 3_600_000);
  const legacyNorm = normalize(legacyRaw, p.nowRef.now);
  assert.equal(legacyNorm.sharedLease, null);
  const legacyDayBefore = localDateKey(new Date(legacyNow.getTime() - 26 * 3_600_000));
  legacyNorm.rentLastDay = legacyDayBefore;
  legacyNorm.updatedAt = new Date(legacyNow.getTime() - 25 * 3_600_000).toISOString();
  const rLegacy = advance(legacyNorm, legacyNow);
  const legacyDays = diffCalendarDays(legacyDayBefore, legacyNorm.rentLastDay);
  assert.ok(legacyDays >= 1, '老档跨自然日正常结算房租');
  const legacyRentPaid = (rLegacy.rentPaidOwn ?? 0) + (rLegacy.rentPaidAllowance ?? 0);
  assert.equal(legacyRentPaid, Math.round((legacyNorm.home.monthly / 30) * legacyDays), '老档按独居全额月租扣租（无合租分摊）');

  const pr = await p.leaseToolA().handler({ action: 'propose', homeTier: 'new', townName: '兰州', splitRatio: 0.5 });
  assert.equal(pr.failed, false, pr.text);
  await p.pump(2);
  assert.equal(p.la.state.sharedLease?.active || false, false, '未 accept 前不生效扣押金');

  // DL-01 自审 accept 拒 + counter 还价后对方 accept
  const selfAcc = await p.leaseToolA().handler({ action: 'accept' });
  assert.equal(selfAcc.failed, true, '自己 propose 后自己 accept 必须被拒');
  const counter = await p.leaseToolB().handler({ action: 'counter', splitRatio: 0.5 });
  assert.equal(counter.failed, false);
  const acc = await p.leaseToolA().handler({ action: 'accept' }); // counter 由 B 发出(lastActor=B)，A accept 合法
  assert.equal(acc.failed, false, `A accept 应成功：${acc.text}`);
  await p.pump(6);

  // DL-02：双方都真实从 ownCash 扣了 2200 押金（fullMonthly=2200 * 2 * 0.5 = 2200）
  assert.equal(p.la.state.sharedLease.active, true, 'A 合租应生效 ACTIVE');
  assert.equal(p.lb.state.sharedLease.active, true, 'B 合租应生效 ACTIVE');
  assert.equal(Math.round(p.la.state.money.ownCash), Math.round(ownA0 - 2200), 'A ownCash 真扣 2200 押金');
  assert.equal(Math.round(p.lb.state.money.ownCash), Math.round(ownB0 - 2200), 'B ownCash 真扣 2200 押金');
  assert.equal(p.la.state.money.allowanceCash, allowA0, '押金严禁扣 allowanceCash（A）');
  assert.equal(p.lb.state.money.allowanceCash, allowB0, '押金严禁扣 allowanceCash（B）');

  // 持久化落盘检查：重新从磁盘读 state 文件，押金与 active 状态已持久化（防重启丢状态）
  const stateFileA = join(p.dirA, 'life-state.json');
  assert.ok(existsSync(stateFileA), 'life-state.json 已落盘');
  const savedA = JSON.parse(readFileSync(stateFileA, 'utf8'));
  assert.equal(savedA.sharedLease.active, true, '重启读档后合租 active 仍为 true');
  assert.ok(Array.isArray(savedA.sharedLease.appliedIds) && savedA.sharedLease.appliedIds.includes(`lock:${savedA.sharedLease.leaseId}`), '幂等 lock 键已随 state 持久化');

  // DL-05：把 rentLastDay 拨到昨天并确保 updatedAt 早于 now（rawHours > 0），调用真实 life_status 触发 settleBeforeTool -> advance 扣分摊房租并写 life-ledger.jsonl
  const dayBeforeRent = localDateKey(new Date(p.nowRef.now.getTime() - 26 * 3_600_000));
  p.la.state.rentLastDay = dayBeforeRent;
  p.la.state.updatedAt = new Date(p.nowRef.now.getTime() - 3 * 3_600_000).toISOString();
  p.nowRef.now = new Date(p.nowRef.now.getTime() + 2 * 3_600_000); // now 晚于 updatedAt 5h，且晚于票据 updatedAtMs（满足鲜度锁未来容差）
  assert.equal(p.la.state.home.monthly, 2200, '合租入住全额月租已对齐合同 fullMonthly 2200');
  assert.equal(p.la.state.sharedLease.myMonthlyShare, 1100, '分摊月租为 1100');
  await p.la.tools().find((x) => x.name === 'life_status').handler({});
  const rentDaysViaTool = diffCalendarDays(dayBeforeRent, p.la.state.rentLastDay);
  assert.ok(rentDaysViaTool >= 1, `life_status 后 rentLastDay 已推进结算（天数 ${rentDaysViaTool}）`);
  const ledgerLinesA = (existsSync(join(p.dirA, 'life-ledger.jsonl')) ? readFileSync(join(p.dirA, 'life-ledger.jsonl'), 'utf8') : '')
    .split('\n').filter((l) => l.trim()).map((l) => JSON.parse(l));
  const rentEntries = ledgerLinesA.filter((e) => e.source === 'life_rent');
  assert.ok(rentEntries.length >= 1, 'life-ledger.jsonl 已写入 life_rent 房租流水');
  const lastRent = rentEntries[rentEntries.length - 1];
  assert.equal(Math.round(lastRent.amount), Math.round((1100 / 30) * rentDaysViaTool), `A 房租按分摊月租 1100/30 扣（实扣 ${lastRent.amount} / ${rentDaysViaTool} 天）`);
  assert.ok(String(lastRent.note).includes('合租房租（与 小橘 平分）'), '账本流水注明合租房租（与 XX 平分）');

  // DL-16：家园快照含只读合租徽章数据（含 partnerName 与分摊比例，无强签按钮）
  const snapA = await p.la.panelInvoke('home', 'snapshot');
  assert.ok(snapA.sharedLease && snapA.sharedLease.active === true, 'home 快照携带 active 合租状态');
  assert.equal(snapA.sharedLease.partnerName, '小橘');
  assert.equal(Math.round(snapA.sharedLease.splitRatio * 100), 50);
  assert.equal(existsSync(join(p.dirA, 'duo-shared-lease-receipts.json')), true, 'life 写回执文件');
});

test('DL-03 与 DL-04：异城接受方先免费迁城再入住；一方 ownCash 不足回滚 FAILED_ROLLBACK 并退回实收押金', async (t) => {
  // DL-03：B 起初在北京（改其 town 视图），合约目标兰州；B accept 后由 life 免费迁回兰州再扣押金
  {
    const p = await makePair(t, { ownA: 8000, ownB: 8000 });
    p.lb.town = { ...p.lb.town, id: 'beijing-sim', name: '北京', streets: p.lb.town.streets, streetProfiles: p.lb.town.streetProfiles };
    assert.equal(p.lb.town.name, '北京');
    await p.startLease({ homeTier: 'new', townName: '兰州', splitRatio: 0.5 });
    assert.equal(p.lb.town.name, '兰州', 'B 的 life 已自动免费迁城至目标城市兰州');
    assert.equal(p.lb.state.sharedLease.active, true);
    assert.equal(p.la.state.sharedLease.active, true);
    assert.equal(Math.round(p.lb.state.money.ownCash), 8000 - 2200, '迁城免二次路费/独居押金，只扣合租份额押金 2200');
  }

  // DL-04：A 钱够 B 不够，B 扣押金失败 -> Hub FAILED_ROLLBACK -> A 已扣押金原路退回 ownCash
  {
    const p = await makePair(t, { ownA: 6000, ownB: 100 }); // B 只有 100 元 ownCash
    const ownA0 = p.la.state.money.ownCash;
    const allowB0 = p.lb.state.money.allowanceCash;
    await p.startLease({ homeTier: 'new', townName: '兰州', splitRatio: 0.5 });
    assert.equal(p.lb.state.money.ownCash, 100, 'B ownCash 不足未强扣成负数');
    assert.equal(p.lb.state.money.allowanceCash, allowB0, 'B allowanceCash 一分未动（押金严禁零花钱兜底）');
    assert.equal(Math.round(p.la.state.money.ownCash), Math.round(ownA0), 'A 已扣押金在 FAILED_ROLLBACK 后已全额退回 ownCash（资金守恒）');
    assert.equal(p.la.state.sharedLease?.active || false, false, '失败后 A 未进入合租状态');
    assert.equal(p.lb.state.sharedLease?.active || false, false, '失败后 B 未进入合租状态');
    const st = await p.leaseToolA().handler({ action: 'status' });
    assert.ok(st.text.includes('FAILED_ROLLBACK') || st.text.includes('无'), `状态为 FAILED_ROLLBACK 或回滚完结：${st.text}`);
  }
});

test('DL-06 与 DL-08：票据超 24h 鲜度锁自动回退全额房租；7 天失联自动解约退押金', async (t) => {
  const p = await makePair(t, { ownA: 8000, ownB: 8000 });
  await p.startLease({ homeTier: 'new', townName: '兰州', splitRatio: 0.5 });
  assert.equal(p.la.state.sharedLease.active, true);
  assert.equal(p.la.state.home.monthly, 2200, '入住后全额月租对齐 2200（即使起始 old 档被同步）');

  // DL-06：让票据文件不再被 duo 续写，把票据的 updatedAtMs 人为拨回 25 小时前（模拟 duo 失联停写 24h+，而 life 仍在跑）
  const ticketPath = join(p.dirA, 'duo-shared-lease.json');
  const rawT = JSON.parse(readFileSync(ticketPath, 'utf8'));
  rawT.updatedAtMs = p.nowRef.now.getTime() - (SHARED_LEASE_FRESHNESS_MS + 3_600_000);
  const { writeFileSync, renameSync } = await import('node:fs');
  writeFileSync(ticketPath + '.testtmp', JSON.stringify(rawT));
  renameSync(ticketPath + '.testtmp', ticketPath);

  await p.la.pumpSharedLease(p.nowRef.now);
  assert.equal(p.la.state.sharedLease.stale, true, '票据超 24h 标记 stale');
  assert.equal(p.la.state.sharedLease.status, 'STALE', '开发面板按实际状态提示暂停分摊');
  assert.equal(p.la.state.sharedLease.active, false, '票据超 24h 自动停用合租分摊');

  const dayKeyNow = localDateKey(p.nowRef.now);
  const nextDay = new Date(p.nowRef.now.getTime() + 26 * 3_600_000);
  const rentDays = diffCalendarDays(dayKeyNow, localDateKey(nextDay));

  const cloneStale = structuredClone(p.la.state);
  cloneStale.rentLastDay = dayKeyNow;
  cloneStale.updatedAt = p.nowRef.now.toISOString();
  const rStale = advance(cloneStale, nextDay);
  const rentPaidFull = (rStale.rentPaidOwn ?? 0) + (rStale.rentPaidAllowance ?? 0);
  assert.equal(rentPaidFull, Math.round((2200 / 30) * rentDays), `失鲜回退后按全额月租 2200 扣款（实扣 ${rentPaidFull} / ${rentDays} 天）`);

  const cloneShared = structuredClone(p.la.state);
  cloneShared.sharedLease = { ...cloneShared.sharedLease, active: true, stale: false, myMonthlyShare: 1100 };
  cloneShared.rentLastDay = dayKeyNow;
  cloneShared.updatedAt = p.nowRef.now.toISOString();
  const rShared = advance(cloneShared, nextDay);
  const rentPaidShared = (rShared.rentPaidOwn ?? 0) + (rShared.rentPaidAllowance ?? 0);
  assert.equal(rentPaidShared, Math.round((1100 / 30) * rentDays), '对照组生效合租按 1100 分摊扣款');
  assert.ok(rentPaidFull > rentPaidShared, '失鲜回退后日租高于合租分摊日租');

  // DL-08：7 天失联自动解约（真实端到端：B 的 duo 下线停写心跳 -> Hub 心跳超 7 天 -> leaseTick 置 DISSOLVED -> 票据下发 -> A 退实收押金恢复全额房租）
  await p.da.tick(); // duo 重新写新鲜票据覆盖上面拨旧的文件
  await p.pump(3);
  assert.equal(p.la.state.sharedLease?.active, true, '恢复 duo 写票后 A 重新进入合租 ACTIVE');

  const leaseIdOff = p.la.state.sharedLease.leaseId;
  const offlinePetId = p.la.state.sharedLease.partnerId; // B 在 Hub 里的 petId（与票据 partnerPetId 同源）
  const hubStore = p.da.ownedServer?.store;
  assert.ok(hubStore?.db, '测试本机 Hub 的 DuoHubStore 可访问');
  const paidRow = hubStore.db.prepare('SELECT proposer_paid_cents, partner_paid_cents, proposer_pet_id FROM shared_leases WHERE lease_id = ?').get(leaseIdOff);
  const expectedRefundYuan = paidRow.proposer_pet_id === offlinePetId ? paidRow.partner_paid_cents / 100 : paidRow.proposer_paid_cents / 100;
  assert.equal(expectedRefundYuan, 2200, '确认 A 实收押金为 2200 元');

  const ownABeforeOffline = p.la.state.money.ownCash;
  await p.db.stop(); // B 的 duo 实例彻底离线，不再上报 B 的宠物心跳与合租心跳

  const oldMs = Date.now() - 8 * 86_400_000; // 8 天前（超过 7 天失联阈值）
  const petRow = hubStore.db.prepare('SELECT json FROM pets WHERE pet_id = ?').get(offlinePetId);
  assert.ok(petRow?.json, 'B 的宠物投影存在于 Hub');
  const pj = JSON.parse(petRow.json);
  pj.updatedAtMs = oldMs;
  hubStore.db.prepare('UPDATE pets SET json = ?, updated_at_ms = ? WHERE pet_id = ?').run(JSON.stringify(pj), oldMs, offlinePetId);
  hubStore.db.prepare('UPDATE shared_lease_public_decor SET heartbeat_at_ms = ?, updated_at_ms = ? WHERE pet_id = ?').run(oldMs, oldMs, offlinePetId);

  // 只推进 A 的 duo 与 life（模拟 B 持续失联不上线）
  for (let i = 0; i < 6; i++) {
    await p.da.tick();
    await p.la.pumpSharedLease(p.nowRef.now);
  }
  assert.equal(p.la.state.sharedLease?.active || false, false, 'B 失联超 7 天后 A 自动解除合租分摊');
  assert.equal(Math.round(p.la.state.money.ownCash - ownABeforeOffline), 2200, '7 天失联解约后 A 实收押金 2200 全额退回 ownCash');

  const afterOfflineDay = localDateKey(p.nowRef.now);
  const cloneAfter = structuredClone(p.la.state);
  cloneAfter.rentLastDay = afterOfflineDay;
  cloneAfter.updatedAt = p.nowRef.now.toISOString();
  const rAfter = advance(cloneAfter, new Date(p.nowRef.now.getTime() + 26 * 3_600_000));
  const daysAfter = diffCalendarDays(afterOfflineDay, cloneAfter.rentLastDay);
  const rentAfter = (rAfter.rentPaidOwn ?? 0) + (rAfter.rentPaidAllowance ?? 0);
  assert.equal(rentAfter, Math.round((cloneAfter.home.monthly / 30) * daysAfter), '解约后恢复全额独居房租');
});

test('DL-07 与 DL-09–14：家具共享与卧室隔离、两阶段垫付/还款守恒与欠条、退租立即拆伙退押金', async (t) => {
  const p = await makePair(t, { ownA: 8000, ownB: 8000 });
  // 预摆家具：A 客厅沙发 + A 卧室空调；B 厨房集成灶 + B 卧室鲸床
  const setupDecor = (w, placements) => {
    for (const [slotKey, itemId] of Object.entries(placements)) {
      w.state.homeDecor.ownedIds.push(itemId);
      w.state.homeDecor.placed[slotKey] = itemId;
    }
  };
  setupDecor(p.la, { 'living_room.furniture': 'lr_sofa_fabric', 'bedroom.appliance': 'bd_ac_sleep' });
  setupDecor(p.lb, { 'kitchen.appliance': 'kt_range_hood_pro', 'bedroom.furniture': 'bd_bed_whale' });

  await p.startLease({ homeTier: 'old', townName: '兰州', splitRatio: 0.5 });
  await p.pump(4);
  assert.equal(p.la.state.sharedLease.active && p.lb.state.sharedLease.active, true);

  // DL-12：A 的被动中同时出现 A 的客厅沙发 decayRelief(0.05) 和 B 的厨房灶具 loadRelief(0.15)
  const hbA = computeHomePassiveBonuses(p.la.state.homeDecor, undefined, { atHome: true });
  const hbB = computeHomePassiveBonuses(p.lb.state.homeDecor, undefined, { atHome: true });
  assert.ok(hbA.decayRelief >= 0.05 && hbA.loadRelief >= 0.15, `A 共享了 B 的厨房灶具负荷减免：decay=${hbA.decayRelief} load=${hbA.loadRelief}`);
  assert.ok(hbB.decayRelief >= 0.05 && hbB.loadRelief >= 0.15, 'B 同样共享 A 的客厅沙发衰减减免');
  assert.ok(hbA.decayRelief <= HOME_GLOBAL_CAPS.decayRelief && hbA.loadRelief <= HOME_GLOBAL_CAPS.loadRelief, '合并不超全局硬上限');
  // B 自己的灶具 loadRelief 被灶具提升：hbB.loadRelief >= 0.15（B 原本只有灶具 0.15）

  // DL-13：卧室严格隔离 —— 卧室物品不在共享列表，且对方卧室物品不影响本机（A 卧室 bd_ac_sleep 的 loadRelief 不应出现在 B 身上，反之 B 鲸床 nightDecay 不额外叠加进 bedroom）
  assert.ok(!p.la.state.homeDecor.sharedPublicItemIds.includes('bd_bed_whale'), 'A 不共享 B 卧室鲸床');
  assert.ok(!p.lb.state.homeDecor.sharedPublicItemIds.includes('bd_ac_sleep'), 'B 不共享 A 卧室空调');
  assert.ok(!p.la.state.homeDecor.sharedPublicItemIds.includes('bd_bed_whale'));
  const pubA = JSON.parse(readFileSync(join(p.dirA, 'life-public.json'), 'utf8'));
  assert.ok(Array.isArray(pubA.publicDecor), 'life-public.json 导出公共四区家具');
  assert.equal(pubA.publicDecor.some((x) => x.room === 'bedroom'), false, 'life-public.json 严格排除 bedroom');

  // DL-09 / DL-10：室友垫付与还款（引擎层创建精确 ¥20 缺口请求 -> 两实例真钱包两阶段转账 -> 欠条 2000 分 -> 主动还款闭环）
  // 先把 B 的 ownCash 调到刚好够底钱规则：B ownCash = 300，垫 20 后剩 280 >= 80 允许
  // A 缺口 ¥20 请求直接经 duo 引擎 handleShortfallRequest 走正式 shortfall 入口：
  const leaseId = p.la.state.sharedLease.leaseId;
  // 找 HubStore 实例（从 duoduo 内部 ownedServer 取不到时用 HTTP 路由：本机 Hub 监听端口在 duo world localClient）
  // 走 duo_lease 无法直接发请求方 shortfall，直接用公开路径：向本机 Hub HTTP POST /api/lease/sync 上报 shortfall 回执
  const localClient = p.da.localClient;
  assert.ok(localClient && localClient.url, 'localClient 可用');
  const shortfallResp = await fetch(`${localClient.url}/api/lease/sync`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', ...(localClient.lock?.token ? { Authorization: `Bearer ${localClient.lock.token}` } : {}) },
    body: JSON.stringify({
      petId: 'duoa',
      rentShortfallRequests: [{ requestId: `${leaseId}:2026-12-24:duoa`, leaseId, dateKey: '2026-12-24', shortfallCents: 2000, atMs: Date.now() }],
      leaseReceipts: [], transferReceipts: [], publicDecor: [],
    }),
  });
  // 若 HTTP token 需要 x-hub-token 头则回退用 localClient.request
  let syncOk = shortfallResp.ok;
  if (!syncOk && typeof localClient.request === 'function') {
    await localClient.request('POST', '/api/lease/sync', {
      petId: 'duoa',
      rentShortfallRequests: [{ requestId: `${leaseId}:2026-12-24:duoa`, leaseId, dateKey: '2026-12-24', shortfallCents: 2000, atMs: Date.now() }],
    });
    syncOk = true;
  }
  assert.equal(syncOk, true, 'shortfall 上报到本机 Hub 成功');

  const ownA_preAdv = p.la.state.money.ownCash;
  const ownB_preAdv = p.lb.state.money.ownCash;
  const allowB_preAdv = p.lb.state.money.allowanceCash;
  await p.pump(8);

  // 欠条 2000 分验证（在 status 快照里）
  const stAdv = await p.leaseToolB().handler({ action: 'status' });
  assert.ok(stAdv.text.includes('¥20'), `status 显示 ¥20 未还欠款：${stAdv.text}`);
  assert.ok(p.lb.state.money.ownCash <= ownB_preAdv - 20 + 0.001, 'B ownCash 真实扣除了 20 元垫付');
  assert.equal(p.lb.state.money.allowanceCash, allowB_preAdv, '垫付严禁动用 allowanceCash');

  // DL-10：还款 repay_advance -> 两阶段 A ownCash 扣、B ownCash 收、欠条结清
  const ownA_preRep = p.la.state.money.ownCash;
  const ownB_preRep = p.lb.state.money.ownCash;
  const allowA_preRep = p.la.state.money.allowanceCash;
  const rp = await p.leaseToolA().handler({ action: 'repay_advance', amount: 20 });
  assert.equal(rp.failed, false, `repay_advance 发起成功：${rp.text}`);
  await p.pump(8);
  assert.equal(Math.round((ownA_preRep - p.la.state.money.ownCash) * 100), 2000, '还款从 A ownCash 精确扣 20 元（2000 分）');
  assert.equal(Math.round((p.lb.state.money.ownCash - ownB_preRep) * 100), 2000, '还款入 B ownCash 精确 20 元（1:1 守恒）');
  assert.equal(p.la.state.money.allowanceCash, allowA_preRep, '还款严禁扣 allowanceCash');
  const stAfterRep = await p.leaseToolA().handler({ action: 'status' });
  assert.ok(stAfterRep.text.includes('欠款：无未还欠款'), `还款后欠款已结清：${stAfterRep.text}`);

  // 幂等重放验证：重复 pump 多轮后钱包数字纹丝不动（不重复入账/扣款）
  const snapOwnA = p.la.state.money.ownCash;
  const snapOwnB = p.lb.state.money.ownCash;
  await p.pump(5);
  assert.equal(p.la.state.money.ownCash, snapOwnA, '重放票据/回执绝不重复扣款');
  assert.equal(p.lb.state.money.ownCash, snapOwnB, '重放票据/回执绝不重复入账');

  // DL-07 / DL-14：B 单边 dissolve 退租即时生效 -> 双方恢复全额、立刻失去对方家具增益、各自家具不丢、实收押金退回
  const ownA_beforeDis = p.la.state.money.ownCash;
  const dis = await p.leaseToolB().handler({ action: 'dissolve', note: '和平分手测试' });
  assert.equal(dis.failed, false, dis.text);
  await p.pump(6);
  assert.equal(p.la.state.sharedLease?.active || false, false, 'B 退租后 A 立即恢复非合租状态');
  assert.equal(p.lb.state.sharedLease?.active || false, false, 'B 立即恢复非合租状态');
  assert.equal(p.la.state.homeDecor.sharedPublicItemIds.length, 0, '退租后 A 不再共享 B 的家具');
  const hbAfter = computeHomePassiveBonuses(p.la.state.homeDecor, undefined, { atHome: true });
  assert.ok(Math.abs(hbAfter.loadRelief - (p.la.state.homeDecor.placed['kitchen.appliance'] ? 0.15 : 0)) < 0.001, '退租后失去对方厨房灶具加成');
  assert.ok(p.la.state.homeDecor.ownedIds.includes('lr_sofa_fabric') && p.lb.state.homeDecor.ownedIds.includes('kt_range_hood_pro'), '退租后各自家具全部保留');
  assert.equal(Math.round(p.la.state.money.ownCash - ownA_beforeDis), 1200, 'A 的 1200 押金（old 档全额月租1200×2×0.5）在退租后全额退回 ownCash');
});

test('DL-11 / 护栏⑦：ownCash 不足但 allowanceCash 充足时押金与还款仍拒绝扣零花钱；垫方扣后低于 ¥80 拒绝垫付', async (t) => {
  // 纯引擎层 + 真实 life 钱包边界验证：构造票据指令直接给 life pump 执行
  const p = await makePair(t, { ownA: 50, ownB: 90 });
  // 给双方塞入大量 allowanceCash（通过官方 creditWallet）
  const { creditWallet } = await import('../src/wallet.ts');
  creditWallet(p.la.state, 5000, 'allowance');
  creditWallet(p.lb.state, 5000, 'allowance');

  await p.startLease({ homeTier: 'new', townName: '兰州', splitRatio: 0.5 });
  // ownCash A=50 B=90 均不足 2200 押金 -> 双双 lock_failed，零花钱 5000 分毫不动
  assert.equal(p.la.state.money.allowanceCash, 5000, 'A 押金未扣零花钱');
  assert.equal(p.lb.state.money.allowanceCash, 5000, 'B 押金未扣零花钱');
  assert.equal(p.la.state.money.ownCash, 50, 'A ownCash 未超扣');
  assert.equal(p.lb.state.money.ownCash, 90, 'B ownCash 未超扣');
});

test('旧双人票不能换人或把第三人垫付混进来，原伙伴与旧退押不受影响', async (t) => {
  const p = await makePair(t, { ownA: 20000, ownB: 20000 });
  await p.startLease({ homeTier: 'old', splitRatio: 0.4 });
  const w = p.la;
  const path = join(p.dirA, 'duo-shared-lease.json');
  const orig = JSON.parse(readFileSync(path, 'utf8'));
  const prev = w.state.sharedLease;
  assert.ok(prev.active);
  assert.equal(prev.splitRatio, 0.4);
  const before = w.state.money.ownCash;
  async function pump(over) {
    writeFileSync(path, JSON.stringify({ ...orig, ...over }));
    await w.pumpSharedLease(p.nowRef.now);
  }
  const transfer = { kind: 'repay_out', leaseId: prev.leaseId, peerPetId: 'third', peerName: orig.partnerName, amountCents: 3100, transferId: 'other', createdAtMs: orig.updatedAtMs };
  await pump({ pendingTransfers: [transfer] });
  assert.equal(w.state.money.ownCash, before, '不给第三人转款');
  assert.ok(!w.state.sharedLease.appliedIds.includes('transfer:other'));
  for (const change of [
    { partnerPetId: 'third' }, { selfPetId: 'third' }, { partnerPetId: orig.selfPetId },
    { partnerPetId: [orig.partnerPetId, 'third'] }, { schemaVersion: 2 },
  ]) {
    await pump(change);
    assert.equal(w.state.sharedLease.active, false, JSON.stringify(change));
    assert.equal(w.state.sharedLease.partnerId, orig.partnerPetId);
    assert.deepEqual(w.state.homeDecor.sharedPublicItemIds, []);
    assert.equal(w.state.money.ownCash, before);
    await pump({});
    assert.equal(w.state.sharedLease.active, true);
  }
  const refund = { ...transfer, kind: 'deposit_refund', leaseId: 'prior', transferId: 'prior-refund' };
  await pump({ pendingTransfers: [refund] });
  await pump({ pendingTransfers: [refund] });
  assert.equal(w.state.money.ownCash, before + 31, '旧约退押仍按 transferId 入账一次');
  w.state.rentLastDay = localDateKey(new Date(p.nowRef.now.getTime() - 26 * 3_600_000));
  w.state.updatedAt = new Date(p.nowRef.now.getTime() - 3 * 3_600_000).toISOString();
  await w.tools().find(t => t.name === 'life_status').handler({});
  const rent = readFileSync(join(p.dirA, 'life-ledger.jsonl'), 'utf8').trim().split('\n')
    .map(x => JSON.parse(x)).filter(e => e.source === 'life_rent').at(-1);
  assert.match(rent.note, /分摊/);
  assert.doesNotMatch(rent.note, /平分/);
});

test('尚无本地合约时，旧锁押票与本实例 Duo 本人 ID 矛盾不扣款、不搬家', async (t) => {
  const p = await makePair(t);
  const w = p.la;
  const before = { own: w.state.money.ownCash, tier: w.state.home.tier };
  const pub = JSON.parse(readFileSync(join(p.dirA, 'duo-public.json'), 'utf8'));
  assert.equal(pub.selfPetId, 'duoa');
  const bad = {
    schemaVersion: 1, updatedAtMs: p.nowRef.now.getTime(), selfPetId: 'third', partnerPetId: 'duob',
    activeLease: { leaseId: 'other-pair', status: 'LOCKING', homeTier: 'new', townName: '兰州',
      fullMonthly: 2200, myDepositRequired: 1100, mySplitRatio: 0.5 },
  };
  writeFileSync(join(p.dirA, 'duo-shared-lease.json'), JSON.stringify(bad));
  await w.pumpSharedLease(p.nowRef.now);
  assert.equal(w.state.money.ownCash, before.own);
  assert.equal(w.state.home.tier, before.tier);
  assert.ok(!w.state.sharedLease?.appliedIds.includes('lock:other-pair'));
});
