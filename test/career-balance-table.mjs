// 在目标版本的仓库根目录运行同一脚本；全部用临时内存状态，不写存档。
import assert from 'node:assert/strict';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

const src = file => import(pathToFileURL(resolve('src', file + '.ts')));
const { advance, applyAct, applyWork, freshState } = await src('state');
const { JOBS, jobCycleSpecOf } = await src('jobs');
const { CAREER_MAJOR_SPECS: [craft] } = await src('dlc-career-data');
const { freshDlcCareerState } = await src('dlc-career-types');
const { startCareerShift, settleDlcCareerAt, endCareerShift } = await src('dlc-career-engine');
const date = (day, hour = 8) => new Date(2026, 10, 2 + day, hour);
const fixed = { rnd: () => 0.99, qualityRoll: 0.5, dreamRoll: 0.5 };
const round = x => Math.round(100 * x) / 100;
const old = JOBS.filter(j => ['cook', 'electrician', 'lz_noodle_master', 'photo_column', 'nurse'].includes(j.id));

function ready(skill) {
  const s = freshState(date(0));
  s.skills = { ...s.skills, craft: skill, cooking: skill, social: skill, photo: skill };
  s.job.certs = [...new Set(old.map(j => j.cert))];
  s.job.days = 60;
  for (const key in s.vitals) s.vitals[key] = 100;
  s.dlcCareer = freshDlcCareerState(+date(0));
  s.dlcCareer.certs.craft = { level: 'senior', status: 'formal', expiresAtMs: +date(45), obtainedAtMs: +date(-1), retakesLeft: 0 };
  return s;
}

// 单班同城同熟练，均摊满周期奖金。旧职实走准入、品质浮动、垫料和共享日租。
function study(job, skill) {
  const academy = !!job.mode;
  const n = 2000;
  let sum = 0;
  for (let i = 0; i < n; i++) {
    const s = ready(skill);
    const roll = (i + 0.5) / n;
    const start = date(0);
    const own = s.money.ownCash;
    const result = academy ? startCareerShift(s, 'craft', job.id, start) : applyWork(s, job.id, start);
    assert.ok(result.ok, result.reason);
    const end = academy ? new Date(result.until) : new Date(s.activity.until);
    assert.equal((end - start) / 60000, job.minutes);
    if (academy) {
      s.dlcCareer.cycleCountByMajor.craft = 4;
      settleDlcCareerAt(s, end, { rng: () => roll });
      const h = s.dlcCareer.history[0];
      assert.equal(round(s.money.ownCash - own), h.netPay);
      sum += h.netPay - h.cycleBonus + h.cycleBonus / 5;
    } else {
      const cycle = jobCycleSpecOf(job);
      advance(s, end, { ...fixed, gradeRoll: roll });
      sum += s.money.ownCash - own + cycle.bonusAmount / cycle.cycleShifts;
    }
  }
  return { skill, net: round(sum / n), hourly: round(sum / n / (job.minutes / 60)) };
}

// 30 日连续生活。每天 08 点吃饭、歇 20 分，09 点开工，下班（最早 14 点）吃饭、洗澡、午睡，21 点再小憩 60 分、22 点吃饭，23 点睡 8 小时。
// 同一组品质分位，5 天上班 2 天休息。疲劳、经验、情绪、周期、五维、钱包全程继承。
function month(job) {
  const s = ready(50);
  const academy = !!job.mode;
  s.vitals.food = 65;
  const startCash = s.money.ownCash;
  let income = 0, rent = 0, living = 0;
  const shifts = [];
  const tick = (time, gradeRoll) => {
    const result = advance(s, time, { ...fixed, gradeRoll });
    rent += result.rent;
    settleDlcCareerAt(s, time, { rng: () => gradeRoll });
  };
  const act = (id, time) => {
    const before = s.money.ownCash;
    const rentBefore = rent;
    const result = applyAct(s, id, time);
    assert.ok(result.ok, `${job.id} ${time.toISOString()} ${id} ${result.reason}`);
    const end = new Date(id === 'sleep' ? s.asleepUntil : s.activity.until);
    tick(end);
    living += before - s.money.ownCash - (rent - rentBefore);
    return end;
  };
  for (let d = 0; d < 30; d++) {
    tick(date(d));
    act('rest', act('eat', date(d)));
    const now = date(d, 9);
    tick(now);
    let finish = date(d, 17);
    if (d % 7 < 5) {
      const energy = round(s.vitals.energy);
      const fatigue = s.dlcCareer.fatigue.byMajor.craft ?? 0;
      const roll = ((shifts.length * 7) % 22 + 0.5) / 22;
      const before = s.money.ownCash;
      const result = academy ? startCareerShift(s, 'craft', job.id, now) : applyWork(s, job.id, now);
      assert.ok(result.ok, `${job.id} ${d} ${result.reason}`);
      finish = academy ? new Date(result.until) : new Date(s.activity.until);
      tick(finish, roll);
      if (job.mode === 'duty') assert.ok(endCareerShift(s, 'finish', finish).ok);
      const net = round(s.money.ownCash - before);
      income += net;
      shifts.push({ day: d + 1, energy, fatigue, left: round(s.vitals.energy), net });
    } else tick(finish);
    if (finish < date(d, 14)) {
      finish = date(d, 14);
      tick(finish);
    }
    act('nap', act('wash', act('eat', finish)));
    tick(date(d, 21));
    act('nap', date(d, 21));
    tick(date(d, 22));
    act('eat', date(d, 22));
    tick(date(d, 23));
    act('sleep', date(d, 23));
  }
  assert.equal(s.money.allowanceCash, 0);
  assert.equal(shifts.length, 22);
  const savings = round(s.money.ownCash - startCash);
  assert.equal(savings, round(income - rent - living));
  return { income: round(income), living: round(living), rent, savings, low: shifts.filter(x => x.left < 20).length, shifts };
}

for (const job of [...craft.shifts, ...old]) {
  const row = { name: job.name, minutes: job.minutes, direct: job.energyCost, study: [0, 50, 100].map(skill => study(job, skill)), month: month(job) };
  console.log(JSON.stringify(row));
}
