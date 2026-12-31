import type { BankInfo } from './whale.ts';

export type WagePayout = 'quota' | 'whale';

export interface WageProof {
  key: string;
  hubUrl: string;
  petId: string;
  jobId: string;
  townId: string;
  street: string;
  localId: string;
  stage: 'open' | 'finish' | 'cancel';
  netCents?: number;
  localCents?: number;
  /** 结算路径：'whale' 为完班直发鲸（并本地原子暂扣），'quota' 为旧版购汇额度。 */
  payout?: WagePayout;
  /** 完班本地原子暂扣的自有资金（分）；发鲸终态核销，未发鲸终态或旧服降级时全额退回。 */
  heldOwnCents?: number;
  /** 开班时已核实的本城 Journey 城市 ID 快照，用于完工时 hubTownsCache 瞬时为空的只读兜底。 */
  journeyCityId?: string | null;
  hasJourney?: boolean;
  /** 仅原班切换身份时隔离未归属的公开投影，不保存其他身份或地点。 */
  handoff?: string;
  /** 新交接已检查切出前的反证。旧交接档缺这一项，不能靠后来的居家追认。 */
  handoffChecked?: true;
  /** 切回本人时总服旅程版本。0 为明确没有条目，-1 为缺少可比基准。 */
  journeyAfter?: number;
  checkHome?: boolean;
  reason?: string;
}

const nat = (n: unknown): n is number => Number.isSafeInteger(n) && Number(n) >= 0;
const cents = (n: number) => Math.round(n * 100);
const money = (n: number) => nat(cents(n)) && cents(n) / 100 === n;

export function wageProofs(raw: unknown): WageProof[] {
  if (!Array.isArray(raw)) return [];
  return raw.flatMap(p => {
    if (!p || ![p.key,p.hubUrl,p.petId,p.jobId,p.townId,p.street,p.localId].every(v => typeof v === 'string' && v)
        || !['open','finish','cancel'].includes(p.stage)) return [];
    const { key, hubUrl, petId, jobId, townId, street, localId, stage } = p;
    const unchecked = stage !== 'cancel' && p.handoffChecked !== true
      && (p.handoff !== undefined || p.journeyAfter !== undefined);
    const payout: WagePayout | undefined = p.payout === 'quota' || p.payout === 'whale' ? p.payout : undefined;
    const heldOwnCents = nat(p.heldOwnCents) ? p.heldOwnCents : undefined;
    const journeyCityId = p.journeyCityId === null
      ? null
      : (typeof p.journeyCityId === 'string' && p.journeyCityId.trim() ? p.journeyCityId.trim() : undefined);
    return [{ key, hubUrl, petId, jobId, townId, street, localId, stage,
      handoff: stage === 'open' && typeof p.handoff === 'string' && /^(out|hold|wait):([0-9a-f]{64}|missing|unknown)$/.test(p.handoff) ? p.handoff : undefined,
      handoffChecked: p.handoffChecked === true ? true as const : undefined,
      journeyAfter: p.journeyAfter === undefined ? undefined : nat(p.journeyAfter) ? p.journeyAfter : -1,
      hasJourney: p.hasJourney === true, checkHome: p.checkHome === true,
      reason: typeof p.reason === 'string' && p.reason ? p.reason : unchecked ? '旧版交接缺少切换前的旅程核验依据' : undefined,
      netCents: nat(p.netCents) ? p.netCents : undefined, localCents: nat(p.localCents) ? p.localCents : undefined,
      ...(payout ? { payout } : {}),
      ...(heldOwnCents !== undefined ? { heldOwnCents } : {}),
      ...(journeyCityId !== undefined ? { journeyCityId } : {}) }];
  });
}

// 净到账日限按鲸分，工资本金按人民币分。两次独立取整，反推可兑上界不能直接除汇率。
function buyNet(paid: number, rate: number, fee: number) {
  const gross = Math.round(paid * rate / 10000);
  return gross - Math.round(gross * fee / 10000);
}

export function buyingPower(info: BankInfo | undefined, own: number, petId: string, held = false) {
  const rate = info?.barometer?.exchangeRateBps, fee = info?.barometer?.buyFeeBps;
  if (!petId || info?.wagePetId !== petId || !nat(info.wageCents) || typeof info.buyEnabled !== 'boolean'
      || !nat(rate) || rate < 9000 || rate > 11000 || !nat(fee) || fee > 5000
      || !money(info.todayBuyLimit) || !money(info.todayBuyUsed) || !info.minExchange || !money(info.minExchange)) {
    return { text: '总服未提供本人有效核薪资料，已核可兑余额、今日剩余与实际可兑待核，暂停新购汇。', max: 0 };
  }
  const left = Math.max(0, cents(info.todayBuyLimit) - cents(info.todayBuyUsed));
  const cash = money(own) ? cents(own) : 0;
  const min = cents(info.minExchange);
  const quota = info.wageCents;
  let low = 0, high = Math.min(cash, quota, 1000000);
  while (low < high) {
    const mid = Math.ceil((low + high) / 2);
    if (buyNet(mid,rate,fee) <= left) low = mid;
    else high = mid - 1;
  }
  const reasons: string[] = [];
  if (!info.buyEnabled) reasons.push('总服暂停购汇');
  if (held) reasons.push('上笔业务待核');
  if (cash < Math.max(1000,min)) reasons.push('自有资金不足，不能动用零花');
  if (quota < Math.max(1000,min)) reasons.push('已核工资额度不足');
  if (left < min) reasons.push('今日购汇剩余不足');
  else if (low < Math.min(cash,quota,1000000)) reasons.push('受今日净到账上限限制');
  const allowed = info.buyEnabled && !held && low >= Math.max(1000,min) && buyNet(low,rate,fee) >= min;
  if (!allowed && !reasons.length) reasons.push('扣费后不足最低到账额');
  const max = allowed ? low : 0;
  const text = `已核可兑余额 ¥${quota/100}，自有 ¥${cash/100}，今日剩余 ${left/100} 鲸（上海日），实际可兑 ¥${max/100} → ${buyNet(max,rate,fee)/100} 鲸`
    + (reasons.length ? '。' + reasons.join('，') : '') + '。';
  return { text, max, min, rate, fee };
}

export function buyQuote(info: BankInfo | undefined, amount: number) {
  const rate = info?.barometer?.exchangeRateBps, fee = info?.barometer?.buyFeeBps;
  if (!nat(rate) || rate < 9000 || rate > 11000 || !nat(fee) || fee > 5000 || !money(amount)) return;
  const net = buyNet(cents(amount),rate,fee);
  const cost = Math.round(cents(amount)*rate/10000) - net;
  return { net, text: `牌价 1 元兑 ${rate/10000} 鲸，购汇费 ${fee/100}%（${cost/100} 鲸），¥${amount} 净收 ${net/100} 鲸。` };
}

export function checkBuy(info: BankInfo | undefined, own: number, petId: string, amount: number) {
  const q = buyingPower(info, own, petId);
  if (!q.max || cents(amount) > q.max) {
    const reason = amount > own ? '自有资金不足，不能动用零花。'
      : q.max && cents(amount) > info!.wageCents! ? '已核工资额度不足。' : '本次金额超过可兑上限。';
    return reason + q.text;
  }
  if (cents(amount) < q.min! || buyNet(cents(amount),q.rate!,q.fee!) < q.min!) return '本金或净到账低于总服最低兑换额。' + q.text;
  return '';
}

export function purchaseReceipt(d: any, petId: string, key: string, amount: number) {
  if (!d || d.petId !== petId || d.key !== key || d.direction !== 'to_whale') return 'unknown';
  if (d.resolution === 'rejected' && d.amount === amount && typeof d.reason === 'string'
      && ['WAGE_LIMIT','BUY_DISABLED','EXCHANGE_BELOW_MIN','DAILY_EXCHANGE_LIMIT','WAGE_PRICE_CHANGED','NOT_PURCHASED'].includes(d.reason)
      && d.whaleReceived === undefined && d.ownPaid === undefined) return 'rejected';
  if (d.resolution !== undefined || d.ownPaid !== amount || !money(d.balance) || !money(d.whaleReceived)
      || d.whaleReceived <= 0 || !money(d.feeWhale) || !nat(d.exchangeRateBps)
      || d.exchangeRateBps < 9000 || d.exchangeRateBps > 11000 || !nat(d.buyFeeBps) || d.buyFeeBps > 5000
      || cents(d.whaleReceived) !== buyNet(cents(amount),d.exchangeRateBps,d.buyFeeBps)
      || cents(d.whaleReceived) + cents(d.feeWhale) !== Math.round(cents(amount) * d.exchangeRateBps / 10000)) return 'unknown';
  return 'paid';
}
