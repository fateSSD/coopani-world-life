/**
 * Coopanion Hub v1.1 客户端适配器。
 *
 * 严格遵循蓝图 §3.1 与 §5：
 * - 统一读写 `<dataDir>/coopanion-hub-auth.json`（临时文件 + rename 原子落盘）；
 * - 首次公开认领探测 `meet-uid.txt` → `life-town-uid.txt` 作为 `legacyUid`，遇 `409` 严禁另建新号；
 * - 所有鉴权走 `Authorization: Bearer <token>`，绝不使用 `?key=`；
 * - 支持 `ETag` / `If-None-Match` (`304`)、写接口必带 `Idempotency-Key` / `clientMsgId`。
 */

import { marketName, marketQuality, type OutputQualityId } from './town-life.ts';
import type { MarketCurrency } from './whale.ts';
import { createHash, randomBytes } from 'node:crypto';
import { closeSync, existsSync, mkdirSync, openSync, readFileSync, renameSync, statSync, unlinkSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import {
  BUILTIN_TOWN,
  normStreetProfiles,
  STALL_CATEGORY_LABEL,
  type StallCategory,
  type StallEffects,
  type TownStall,
  type TownView,
  normStallEffects,
} from './bridge.ts';
import { normHubUrl } from './config.ts';

import { mayorReceiptMatches, mayorRefusal, validMayorQuote, type MayorQuote } from './mayor.ts';

export const HUB_AUTH_FILENAME = 'coopanion-hub-auth.json';

export interface HubAuthRecord {
  schema: 1;
  hubUrl: string;
  petId: string;
  token: string;
  legacyUid?: string | null;
  displayName: string;
  updatedAt: string;
}

export interface HubRequestResult<T> {
  ok: boolean;
  status: number;
  notModified?: boolean;
  etag?: string;
  data?: T;
  errorCode?: string;
  rebateLimitReason?: 'event_limit' | 'first_order_priority';
  errorMessage?: string;
  retryAfter?: number;
  /** 实际发起的 HTTP 尝试次数（含首次；仅只读 GET 可能 >1）。 */
  attempts?: number;
}

export interface HubRequestRetryOptions {
  /** 仅 GET/HEAD 幂等只读请求生效：额外重试次数（默认 0）。 */
  retries?: number;
  /** `true` 等价于 retries=1（仍仅 GET/HEAD 生效）。 */
  retry?: boolean;
  /** 仅对网络异常/超时（status=0）或 408 重试，不对 5xx 重试（保既有确定性调用契约）。 */
  retryNetworkOnly?: boolean;
  /** 退避基数（毫秒，带指数与 0.75–1.25 抖动；默认 250）。 */
  retryDelayMs?: number;
  /** 整次调用（含重试与等待）的总时长上限；未给时由单次 timeout×尝试数自然有界。 */
  totalTimeoutMs?: number;
  /** 外部取消信号（状态清理/组件卸载时中止在途与重试等待）。 */
  signal?: AbortSignal;
}

/**
 * 信箱只读接口的默认超时与重试策略（单位 ms）。
 *
 * 观测依据（2026-12-19）：Hub 正常返回约 0.5–1.4s，偶发响应波动会超过旧值 4s/10s。
 * - 轻量列表（会话/关系/旅伴）：4s → 8s；
 * - 大列表/增量（街坊名录/消息/收件箱同步）：10s → 15s；
 * - 只读幂等请求额外重试 1 次（仅超时/网络错误/5xx），总预算为单次超时 + 2s：
 *   快速 5xx/网络失败可立即二次尝试，而挂起超时最多再多等 2s，不会 18s 连环拖死。
 */
export const HUB_MAIL_READ_TIMEOUTS = {
  conversations: 8_000,
  relations: 8_000,
  companions: 8_000,
  residents: 15_000,
  messages: 15_000,
  inboxSync: 15_000,
} as const;
export const HUB_READ_RETRY_COUNT = 1;
export const HUB_RETRY_BASE_DELAY_MS = 250;
export const HUB_RETRY_MAX_DELAY_MS = 1_000;
export const HUB_RETRY_EXTRA_BUDGET_MS = 2_000;

/** 只读请求的重试选项：总等待有界（单次超时 + 4s 追加预算）。 */
export function hubReadRetryOpts(timeoutMs: number): HubRequestRetryOptions {
  return {
    retries: HUB_READ_RETRY_COUNT,
    retryDelayMs: HUB_RETRY_BASE_DELAY_MS,
    totalTimeoutMs: timeoutMs + HUB_RETRY_EXTRA_BUDGET_MS,
  };
}

export interface HubAuthFailureEvent {
  hubUrl: string;
  token: string;
  status: number;
  code: string;
  message: string;
}

const authFailureListeners = new Set<(ev: HubAuthFailureEvent) => void>();

/** 注册 Hub 运行期 401/403 致命鉴权错误监听器，返回取消订阅函数。 */
export function onHubAuthFailure(listener: (ev: HubAuthFailureEvent) => void): () => void {
  authFailureListeners.add(listener);
  return () => { authFailureListeners.delete(listener); };
}

function notifyAuthFailure(ev: HubAuthFailureEvent): void {
  for (const fn of authFailureListeners) {
    try { fn(ev); } catch { /* 监听器异常不得影响请求主流程 */ }
  }
}

export interface HubTownSummary {
  id: string;
  townInstanceId?: string;
  journeyCityId?: string | null;
  name: string;
  ownerPetId: string | null;
  notice: string;
  buffs: Record<string, number>;
  shipping: { base_fee?: number; per_extra_qty?: number };
  metaVersion: number;
  residentCount: number;
}

export interface HubTownMeta {
  id: string;
  workTermsValid: boolean;
  name: string;
  notice: string;
  buffs: Record<string, number>;
  shipping: { base_fee?: number; per_extra_qty?: number };
  metaVersion: number;
  etag?: string;
  streetIdByName: Record<string, string>;
  streetNameById: Record<string, string>;
}

export interface HubCatalogItem {
  code: string;
  extId: string;
  townId: string | null;
  isSpecialty: boolean;
  kind: string;
  name: string;
  basePrice: number;
  maxPrice: number;
  effects: Record<string, unknown>;
  meta: Record<string, unknown>;
  catalogVer: number;
}

export interface HubCatalogJob {
  code: string;
  extId: string;
  townId: string | null;
  tier: string;
  domain: string;
  title: string;
  payMin: number;
  payMax: number;
  durationMin: number;
  requirements: Record<string, unknown>;
  rewards: Record<string, unknown>;
  catalogVer: number;
}

export interface HubResident {
  petId: string;
  displayName: string;
  avatarTag: string;
  street: string;
  lastActiveAt: string;
}

export interface HubOrder {
  payCurrency?: 'whale' | 'legacy';
  sellerNetAmount?: number;
  id: string;
  listingId: string;
  sellerTownId: string;
  buyerTownId: string | null;
  isCrossTown: boolean;
  makerPetId: string;
  makerName?: string;
  takerPetId: string;
  takerName?: string;
  itemCode: string | null;
  itemName: string;
  qty: number;
  unitPrice: number;
  itemSubtotal: number;
  shippingFee: number;
  buyerTotal: number;
  effectsSnapshot: Record<string, unknown>;
  buyerNote: string;
  settledAt: string | null;
  createdAt: string;
  couponApplied?: boolean;
  couponId?: string;
  originalUnitPrice?: number;
  discountedUnit?: number;
  nonResellable?: boolean;
}

export interface HubInboxEvent {
  id: number;
  sourceExt: string;
  eventType: string;
  refId: string;
  payload: Record<string, unknown>;
  expiresAt: string;
  createdAt: string;
}

export interface HubRelation {
  targetPetId: string;
  displayName: string;
  avatarTag: string;
  relType: 'acquaintance' | 'friend' | 'blocked';
  aliasNote: string;
  intimacy: number;
  updatedAt: string;
}

export interface HubConversation {
  id: string;
  kind: string;
  title: string;
  peer: { petId: string; displayName: string; avatarTag: string } | null;
  peerBanned?: boolean;
  lastReadMsgId: number;
  unreadCount: number;
  lastMessage: {
    id: number;
    senderPetId: string | null;
    body: string | null;
    createdAt: string | null;
  } | null;
}

export interface HubMessage {
  id: number;
  senderPetId: string;
  msgType: 'text' | 'postcard' | 'gift_note' | 'system';
  body: string;
  meta: Record<string, unknown>;
  clientMsgId: string;
  createdAt: string;
}

/** 信箱结伴行程卡（服务端 travel_trip_json / meta.travel 的只读视图，2026-12-24）。 */
export interface HubMailTravelTrip {
  schemaVersion?: 1;
  tripId: string;
  phase: 'DRAFTING' | 'LOCKED' | 'CANCELLED';
  city: string;
  cityId?: string;
  days: number;
  transportMode?: string;
  meet?: string;
  departureTsMs?: number;
  proposerPetId?: string;
  proposerName?: string;
  lastOfferByPetId?: string;
  lastOfferByName?: string;
  note?: string;
  revision?: number;
  updatedAtMs?: number;
  cancelledByPetId?: string;
  actorPetId?: string;
  action?: string;
  summary?: string;
}

/** 发给 Hub 顶层 `travel` 字段的白名单参数（Hub 侧 .strict()，多传键会被拒）。 */
export interface HubMailTravelInput {
  action: 'propose' | 'counter' | 'accept' | 'cancel';
  city?: string;
  cityId?: string;
  days?: number;
  transportMode?: string;
  meet?: string;
  departAt?: string;
  departureTsMs?: number;
  note?: string;
  tripId?: string;
}

export function hubAuthFilePath(dataDir: string): string {
  return join(dataDir, HUB_AUTH_FILENAME);
}

function parseHubAuthEntry(raw: any): HubAuthRecord | null {
  if (
    raw
    && raw.schema === 1
    && typeof raw.hubUrl === 'string' && normHubUrl(raw.hubUrl)
    && typeof raw.petId === 'string' && raw.petId.trim()
    && typeof raw.token === 'string' && raw.token.trim()
  ) {
    return {
      schema: 1,
      hubUrl: normHubUrl(raw.hubUrl),
      petId: raw.petId.trim(),
      token: raw.token.trim(),
      legacyUid: typeof raw.legacyUid === 'string' && raw.legacyUid.trim() ? raw.legacyUid.trim() : null,
      displayName: typeof raw.displayName === 'string' ? raw.displayName : '大肥鱼',
      updatedAt: typeof raw.updatedAt === 'string' ? raw.updatedAt : '',
    };
  }
  return null;
}

/** 读取共享 Hub 身份凭据（传 targetHubUrl 时优先匹配顶层与 byHub 多服缓存）。 */
export function readHubAuth(dataDir: string, targetHubUrl?: string): HubAuthRecord | null {
  if (!dataDir) return null;
  try {
    const raw = JSON.parse(readFileSync(hubAuthFilePath(dataDir), 'utf8'));
    if (!raw || typeof raw !== 'object') return null;
    const top = parseHubAuthEntry(raw);
    const want = targetHubUrl ? normHubUrl(targetHubUrl) : '';
    if (!want) return top;
    if (top && top.hubUrl === want) return top;
    const byHub = (raw as any).byHub;
    if (byHub && typeof byHub === 'object') {
      const hit = parseHubAuthEntry(byHub[want]);
      if (hit && hit.hubUrl === want) return hit;
    }
  } catch { /* 文件不存在或损坏 */ }
  return null;
}

/** 原子写入共享 Hub 身份凭据（随机后缀 tmp + rename，并保留 byHub 多服凭据防切服丢失旧 Token）。 */
export function writeHubAuthAtomic(dataDir: string, rec: HubAuthRecord): void {
  if (!dataDir) return;
  mkdirSync(dataDir, { recursive: true });
  const fp = hubAuthFilePath(dataDir);
  const byHub: Record<string, HubAuthRecord> = {};
  try {
    const prevRaw = JSON.parse(readFileSync(fp, 'utf8'));
    const prevTop = parseHubAuthEntry(prevRaw);
    if (prevTop) byHub[prevTop.hubUrl] = prevTop;
    if (prevRaw && typeof prevRaw === 'object' && prevRaw.byHub && typeof prevRaw.byHub === 'object') {
      for (const [k, v] of Object.entries(prevRaw.byHub)) {
        const entry = parseHubAuthEntry(v);
        if (entry) byHub[normHubUrl(k) || entry.hubUrl] = entry;
      }
    }
  } catch { /* ignore */ }
  const normRec: HubAuthRecord = { ...rec, hubUrl: normHubUrl(rec.hubUrl) };
  byHub[normRec.hubUrl] = normRec;
  const payload = { ...normRec, byHub };
  const tmp = `${fp}.tmp.${process.pid}.${Date.now().toString(36)}.${randomBytes(4).toString('hex')}`;
  try {
    writeFileSync(tmp, `${JSON.stringify(payload, null, 2)}\n`, { encoding: 'utf8', mode: 0o600 });
    renameSync(tmp, fp);
  } catch (err) {
    try { if (existsSync(tmp)) unlinkSync(tmp); } catch { /* ignore */ }
    throw err;
  }
}

/**
 * 只读探测老服 UID（按序检查 `journey-meet-uid.txt` → `meet-uid.txt` → `life-town-uid.txt`）。
 * 绝不自行造新 uid，未建过老服 uid 时返回 undefined（避免盲传空值）。
 */
export function probeLegacyUid(dataDir: string): string | undefined {
  if (!dataDir) return undefined;
  for (const name of ['journey-meet-uid.txt', 'meet-uid.txt', 'life-town-uid.txt']) {
    try {
      const raw = readFileSync(join(dataDir, name), 'utf8').trim();
      if (/^[a-f0-9]{16,64}$/i.test(raw)) return raw;
    } catch { /* 继续找下一份 */ }
  }
  return undefined;
}

function hubRetryDelay(attemptIndex: number, baseDelayMs: number): number {
  const exp = baseDelayMs * (2 ** Math.max(0, attemptIndex - 1));
  const jittered = exp * (0.75 + Math.random() * 0.5);
  return Math.min(HUB_RETRY_MAX_DELAY_MS, Math.max(0, Math.round(jittered)));
}

function hubSleep(ms: number, signal?: AbortSignal): Promise<void> {
  if (ms <= 0) return Promise.resolve();
  return new Promise((resolve) => {
    let settled = false;
    let timer: ReturnType<typeof setTimeout>;
    const done = () => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      signal?.removeEventListener('abort', done);
      resolve();
    };
    timer = setTimeout(done, ms);
    signal?.addEventListener('abort', done, { once: true });
  });
}

/** 统一 Hub HTTP 请求封装（Bearer 鉴权 + 超时控制 + 错误码提取 + 只读幂等请求有限重试）。 */
export async function hubRequest<T = any>(
  hubUrl: string,
  path: string,
  opts: {
    method?: string;
    token?: string;
    headers?: Record<string, string>;
    body?: unknown;
    timeoutMs?: number;
    /** 严格成功信封：仅接受 HTTP 2xx 且原始 JSON ok===true 且 data 为非数组对象；默认 false 保持通用客户端兼容。 */
    strictEnvelope?: boolean;
    /** 可选重定向策略：健康能力探测固定用 manual，跳转视为未知，不跟随到其他目标。 */
    redirect?: RequestRedirect;
  } & HubRequestRetryOptions = {},
): Promise<HubRequestResult<T>> {
  const root = normHubUrl(hubUrl);
  if (!root) {
    return { ok: false, status: 0, errorCode: 'NO_HUB_URL', errorMessage: '未配置 Hub v1 服务地址', attempts: 0 };
  }
  const method = (opts.method ?? (opts.body !== undefined ? 'POST' : 'GET')).toUpperCase();
  const readIdempotent = (method === 'GET' || method === 'HEAD') && opts.body === undefined;
  const requestedRetries = opts.retries !== undefined
    ? opts.retries
    : (opts.retry ? 1 : 0);
  const maxAttempts = readIdempotent ? 1 + Math.max(0, Math.floor(Number(requestedRetries) || 0)) : 1;
  const timeoutMs = Math.max(1, Number(opts.timeoutMs ?? 8000) || 8000);
  const retryBaseMs = Math.max(0, Number(opts.retryDelayMs ?? HUB_RETRY_BASE_DELAY_MS) || 0);
  const totalCapMs = opts.totalTimeoutMs !== undefined && opts.totalTimeoutMs > 0
    ? Number(opts.totalTimeoutMs)
    : undefined;
  const startedAt = Date.now();
  const headers: Record<string, string> = {
    accept: 'application/json',
    ...(opts.headers ?? {}),
  };
  if (opts.token) {
    headers.authorization = `Bearer ${opts.token}`;
  }
  let rawBody: string | undefined;
  if (opts.body !== undefined) {
    headers['content-type'] = 'application/json';
    rawBody = JSON.stringify(opts.body);
  }

  const abortedResult = (attempts: number): HubRequestResult<T> => ({
    ok: false,
    status: 0,
    errorCode: 'ABORTED',
    errorMessage: 'Hub v1 请求已取消',
    attempts,
  });

  let lastResult: HubRequestResult<T> | null = null;
  for (let attempt = 1; attempt <= maxAttempts; attempt += 1) {
    if (opts.signal?.aborted) return abortedResult(attempt - 1);
    const elapsedBefore = Date.now() - startedAt;
    const remainingTotal = totalCapMs !== undefined ? totalCapMs - elapsedBefore : Number.POSITIVE_INFINITY;
    if (remainingTotal <= 0) break;
    const attemptTimeoutMs = Math.max(1, Math.min(timeoutMs, remainingTotal));

    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), attemptTimeoutMs);
    const onExternalAbort = opts.signal ? () => ctrl.abort() : null;
    if (onExternalAbort) opts.signal!.addEventListener('abort', onExternalAbort, { once: true });
    let result: HubRequestResult<T>;
    try {
      const res = await fetch(`${root}${path}`, {
        method,
        headers,
        body: rawBody,
        cache: 'no-store',
        ...(opts.redirect ? { redirect: opts.redirect } : {}),
        signal: ctrl.signal,
      });
      const etag = res.headers.get('etag') ?? undefined;
      const retryAfterRaw = res.headers.get('retry-after');
      const retryAfter = retryAfterRaw && Number.isFinite(Number(retryAfterRaw)) ? Number(retryAfterRaw) : undefined;
      if (res.status === 304) {
        result = { ok: true, status: 304, notModified: true, etag, attempts: attempt };
      } else {
        const json: any = await res.json().catch(() => null);
        const strictEnvelopeBad = opts.strictEnvelope === true && (
          !json || json.ok !== true || !json.data
          || typeof json.data !== 'object' || Array.isArray(json.data)
        );
        if (!res.ok || !json || json.ok === false || strictEnvelopeBad) {
          const errCode = strictEnvelopeBad && res.ok
            ? 'HUB_ENVELOPE_INVALID'
            : (typeof json?.error?.code === 'string' ? json.error.code : `HTTP_${res.status}`);
          const errMsg = strictEnvelopeBad && res.ok
            ? 'Hub 响应信封无效（需 ok:true 且 data 为对象）'
            : (typeof json?.error?.message === 'string' ? json.error.message : `Hub 返回 HTTP ${res.status}`);
          if (
            opts.token
            && (res.status === 401 || (res.status === 403 && (errCode === 'ACCOUNT_BANNED' || errCode === 'RENAME_REQUIRED')))
          ) {
            notifyAuthFailure({
              hubUrl: root,
              token: opts.token,
              status: res.status,
              code: errCode,
              message: errMsg,
            });
          }
          result = {
            ok: false,
            status: res.status,
            etag,
            errorCode: errCode,
            ...(errCode === 'ERR_REBATE_LIMIT' && ['event_limit','first_order_priority'].includes(json?.error?.rebateLimitReason)
              ? {rebateLimitReason:json.error.rebateLimitReason} : {}),
            errorMessage: errMsg,
            ...(retryAfter !== undefined ? { retryAfter } : {}),
            attempts: attempt,
          };
        } else {
          result = {
            ok: true,
            status: res.status,
            etag,
            data: (json.data ?? json) as T,
            attempts: attempt,
          };
        }
      }
    } catch (e) {
      const externallyAborted = Boolean(opts.signal?.aborted);
      const isAbort = (e as Error)?.name === 'AbortError';
      result = {
        ok: false,
        status: 0,
        errorCode: externallyAborted ? 'ABORTED' : (isAbort ? 'TIMEOUT' : 'NETWORK_ERROR'),
        errorMessage: externallyAborted
          ? 'Hub v1 请求已取消'
          : (isAbort ? 'Hub v1 连接超时' : ((e as Error)?.message || 'Hub v1 网络不可达')),
        attempts: attempt,
      };
    } finally {
      clearTimeout(timer);
      if (onExternalAbort) opts.signal!.removeEventListener('abort', onExternalAbort);
    }
    lastResult = result;

    const retryable = !result.ok
      && result.errorCode !== 'ABORTED'
      && result.errorCode !== 'NO_HUB_URL'
      && (opts.retryNetworkOnly
        ? (result.status === 0 || result.status === 408)
        : (result.status === 0 || result.status >= 500));
    if (!retryable || attempt >= maxAttempts) return result;
    if (opts.signal?.aborted) return abortedResult(attempt);

    const delay = hubRetryDelay(attempt, retryBaseMs);
    const elapsedNow = Date.now() - startedAt;
    const remainingNow = totalCapMs !== undefined ? totalCapMs - elapsedNow : Number.POSITIVE_INFINITY;
    if (delay >= remainingNow) return result;
    await hubSleep(delay, opts.signal);
    if (opts.signal?.aborted) return abortedResult(attempt);
  }
  return lastResult ?? abortedResult(0);
}

const HUB_AUTH_LOCK_FILENAME = 'coopanion-hub-auth.lock';
const HUB_CLAIM_FILENAME = 'coopanion-hub-claim.json';
const HUB_CLAIM_TTL_MS = 24 * 3_600_000;
const HUB_AUTH_LOCK_STALE_MS = 15_000;
const HUB_AUTH_LOCK_WAIT_MS = 5_000;

interface PendingHubClaim {
  hubUrl: string;
  legacyUid: string | null;
  claimSecret: string;
  createdAt: string;
}

function readOrCreatePendingClaim(dataDir: string, root: string, legacyUid: string | undefined): string {
  const fresh = randomBytes(24).toString('hex');
  if (!dataDir) return fresh;
  const wantLegacy = legacyUid ?? null;
  const fp = join(dataDir, HUB_CLAIM_FILENAME);
  try {
    if (existsSync(fp)) {
      const raw = JSON.parse(readFileSync(fp, 'utf8')) as Partial<PendingHubClaim>;
      const rawUrl = typeof raw?.hubUrl === 'string' ? normHubUrl(raw.hubUrl) : '';
      const rawLegacy = typeof raw?.legacyUid === 'string' && raw.legacyUid.trim() ? raw.legacyUid.trim() : null;
      const rawSecret = typeof raw?.claimSecret === 'string' ? raw.claimSecret.trim() : '';
      const createdMs = Date.parse(String(raw?.createdAt ?? ''));
      if (
        rawUrl === root
        && rawLegacy === wantLegacy
        && rawSecret.length >= 16
        && rawSecret.length <= 128
        && Number.isFinite(createdMs)
        && Date.now() - createdMs <= HUB_CLAIM_TTL_MS
      ) {
        return rawSecret;
      }
    }
  } catch { /* 损坏的占位文件直接覆盖重建 */ }
  const next: PendingHubClaim = {
    hubUrl: root,
    legacyUid: wantLegacy,
    claimSecret: fresh,
    createdAt: new Date().toISOString(),
  };
  const tmp = `${fp}.tmp.${process.pid}.${Date.now().toString(36)}.${randomBytes(4).toString('hex')}`;
  try {
    mkdirSync(dataDir, { recursive: true });
    writeFileSync(tmp, `${JSON.stringify(next, null, 2)}\n`, 'utf8');
    renameSync(tmp, fp);
  } catch {
    try { if (existsSync(tmp)) unlinkSync(tmp); } catch { /* ignore */ }
  }
  return fresh;
}

function clearPendingClaim(dataDir: string): void {
  if (!dataDir) return;
  try { unlinkSync(join(dataDir, HUB_CLAIM_FILENAME)); } catch { /* ignore */ }
}

async function withHubAuthLock<T>(dataDir: string, fn: () => Promise<T>): Promise<T> {
  if (!dataDir) return fn();
  try {
    mkdirSync(dataDir, { recursive: true });
  } catch {
    return fn();
  }
  const lockPath = join(dataDir, HUB_AUTH_LOCK_FILENAME);
  const deadline = Date.now() + HUB_AUTH_LOCK_WAIT_MS;
  let acquired = false;
  while (Date.now() < deadline) {
    try {
      const fd = openSync(lockPath, 'wx');
      try { writeFileSync(fd, `${process.pid}\n`, 'utf8'); } catch { /* ignore */ }
      closeSync(fd);
      acquired = true;
      break;
    } catch (e: any) {
      if (e?.code !== 'EEXIST') break;
      try {
        const st = statSync(lockPath);
        if (Date.now() - st.mtimeMs > HUB_AUTH_LOCK_STALE_MS) {
          unlinkSync(lockPath);
          continue;
        }
      } catch { /* ignore */ }
      await new Promise((r) => setTimeout(r, 40));
    }
  }
  try {
    return await fn();
  } finally {
    if (acquired) {
      try { unlinkSync(lockPath); } catch { /* ignore */ }
    }
  }
}

/** 将变更后的 `displayName` 同步至 Hub 并原子写回本地凭据缓存；失败时保留原记录，绝不阻断主流程。 */
export async function syncHubDisplayName(opts: {
  dataDir: string;
  auth: HubAuthRecord;
  displayName: string;
  timeoutMs?: number;
}): Promise<{ ok: boolean; auth: HubAuthRecord; changed: boolean }> {
  const desired = String(opts.displayName || '').trim().slice(0, 32);
  if (!desired || desired === opts.auth.displayName) {
    return { ok: true, auth: opts.auth, changed: false };
  }
  const patched = await hubPatchMe(opts.auth.hubUrl, opts.auth.token, { displayName: desired }, opts.timeoutMs ?? 6000);
  if (!patched.ok) {
    return { ok: false, auth: opts.auth, changed: false };
  }
  const next: HubAuthRecord = {
    ...opts.auth,
    displayName: patched.displayName || desired,
    updatedAt: new Date().toISOString(),
  };
  try {
    writeHubAuthAtomic(opts.dataDir, next);
  } catch { /* 本地缓存写回失败不影响本次内存态与远端已更新结果 */ }
  return { ok: true, auth: next, changed: true };
}

/**
 * 保证本机持有一份针对 `hubUrl` 的有效身份凭据。
 * - 若 `<dataDir>/coopanion-hub-auth.json` 已存在且匹配同一 `hubUrl`，直接复用；
 * - 若无凭据，则带 `legacyUid`（若有）调 `POST /v1/core/pets/register`（持跨扩展文件锁防冷启动竞争）；
 * - 遇 `409 LEGACY_UID_CLAIMED` 诚实报错停下，绝不抛弃 `legacyUid` 另建新号。
 */
export async function ensureHubAuth(opts: {
  hubUrl: string;
  dataDir: string;
  displayName: string;
  bio?: string;
  timeoutMs?: number;
  conflictRetryDelaysMs?: readonly number[];
}): Promise<{ ok: boolean; auth?: HubAuthRecord; created?: boolean; code?: string; reason?: string }> {
  const root = normHubUrl(opts.hubUrl);
  if (!root) return { ok: false, code: 'NO_HUB_URL', reason: '未配置 Hub 服务地址' };

  const existing = readHubAuth(opts.dataDir, root);
  if (existing && existing.hubUrl === root) {
    return { ok: true, auth: existing, created: false };
  }

  return withHubAuthLock(opts.dataDir, async () => {
    const racedBefore = readHubAuth(opts.dataDir, root);
    if (racedBefore && racedBefore.hubUrl === root) {
      clearPendingClaim(opts.dataDir);
      return { ok: true, auth: racedBefore, created: false };
    }

    const legacyUid = probeLegacyUid(opts.dataDir);
    const claimSecret = readOrCreatePendingClaim(opts.dataDir, root, legacyUid);
    const res = await hubRequest<{
      petId: string;
      displayName: string;
      legacyUid: string | null;
      token: string;
    }>(root, '/v1/core/pets/register', {
      method: 'POST',
      headers: { 'Idempotency-Key': claimSecret },
      body: {
        displayName: (opts.displayName || '大肥鱼').slice(0, 32),
        claimSecret,
        ...(legacyUid ? { legacyUid } : {}),
        ...(opts.bio ? { bio: opts.bio.slice(0, 300) } : {}),
      },
      timeoutMs: opts.timeoutMs ?? 15_000,
    });

    if (!res.ok || !res.data?.petId || !res.data?.token) {
      if (res.errorCode === 'LEGACY_UID_CLAIMED') {
        // 双扩展并发首次启动时，可能一方刚完成认领写盘，另一方紧随其后吃到 409；轮询重读共享凭据自愈
        const delays = opts.conflictRetryDelaysMs ?? [0, 150, 350, 750];
        for (const ms of delays) {
          if (ms > 0) await new Promise((r) => setTimeout(r, ms));
          const raced = readHubAuth(opts.dataDir, root);
          if (raced && raced.hubUrl === root) {
            clearPendingClaim(opts.dataDir);
            return { ok: true, auth: raced, created: false };
          }
        }
        return {
          ok: false,
          code: 'LEGACY_UID_CLAIMED',
          reason: `老服 uid（${legacyUid?.slice(0, 8)}…）已被 Hub v1 认领，且本机缺少 coopanion-hub-auth.json；请联系总服管理员通过 tokens/reset 核实找回，绝不重复建号。`,
        };
      }
      return {
        ok: false,
        code: res.errorCode || 'REGISTER_FAILED',
        reason: res.errorMessage || 'Hub 身份注册失败',
      };
    }

    const rec: HubAuthRecord = {
      schema: 1,
      hubUrl: root,
      petId: res.data.petId,
      token: res.data.token,
      legacyUid: res.data.legacyUid ?? legacyUid ?? null,
      displayName: res.data.displayName || opts.displayName || '大肥鱼',
      updatedAt: new Date().toISOString(),
    };
    try {
      writeHubAuthAtomic(opts.dataDir, rec);
    } catch (e) {
      return {
        ok: false,
        code: 'AUTH_WRITE_FAILED',
        reason: `Hub 身份写入本机失败（${e instanceof Error ? e.message : String(e)}）`,
      };
    }
    clearPendingClaim(opts.dataDir);
    return { ok: true, auth: rec, created: true };
  });
}

/**
 * 读当前目标服本次 GET /health 的成功响应能力位（不缓存、不跨服/账号沿用）。
 * 只认 data.capabilities 下对应值严格布尔 true；缺失/错误类型/非 2xx/网络异常一律不支持。
 */
export async function hubGetHealthCapabilities(
  hubUrl: string,
  timeoutMs = 4000,
): Promise<{ ok: boolean; capabilities: { marketTradeCapped: boolean; errandsKeyed: boolean }; status?: number; reason?: string }> {
  // 只直接命中配置目标服的 /health：禁止跟随 302/307 等跳转（跳转/失败按未知处理，不沿用其他服能力）。
  const res = await hubRequest<{ capabilities?: unknown }>(hubUrl, '/health', {
    timeoutMs, retries: 0, strictEnvelope: true, redirect: 'manual',
  });
  if (!res.ok || !res.data || typeof res.data !== 'object' || Array.isArray(res.data)) {
    return {
      ok: false,
      capabilities: { marketTradeCapped: false, errandsKeyed: false },
      status: res.status,
      reason: res.errorMessage || '总服能力探测失败',
    };
  }
  const raw = (res.data as Record<string, unknown>).capabilities;
  const caps = raw && typeof raw === 'object' && !Array.isArray(raw) ? raw as Record<string, unknown> : null;
  return {
    ok: true,
    status: res.status,
    capabilities: {
      marketTradeCapped: caps?.marketTradeCapped === true,
      errandsKeyed: caps?.errandsKeyed === true,
    },
  };
}

export async function hubListTowns(
  hubUrl: string,
  timeoutMs = 4000,
  retryOpts?: HubRequestRetryOptions,
): Promise<{
  ok: boolean;
  towns: HubTownSummary[];
  reason?: string;
}> {
  const res = await hubRequest<{ towns: HubTownSummary[] }>(hubUrl, '/v1/towns', {
    timeoutMs,
    strictEnvelope: true,
    redirect: 'error',
    ...(retryOpts ?? {}),
  });
  if (!res.ok || !res.data) {
    return { ok: false, towns: [], reason: res.errorMessage };
  }
  return {
    ok: true,
    towns: Array.isArray(res.data.towns) ? res.data.towns : [],
  };
}

export async function hubGetTown(
  hubUrl: string,
  townId: string,
  opts: { etag?: string; timeoutMs?: number } & HubRequestRetryOptions = {},
): Promise<{
  ok: boolean;
  notModified?: boolean;
  etag?: string;
  townView?: TownView;
  meta?: HubTownMeta;
  status: number;
  reason?: string;
}> {
  const id = String(townId || '').trim() || 'lanzhou-reedpond';
  const headers: Record<string, string> = {};
  if (opts.etag) headers['if-none-match'] = opts.etag;

  const res = await hubRequest<{
    id: string;
    name: string;
    originDesc: string;
    notice: string;
    rules: string[];
    streets: Array<string | { id?: string; name?: string; desc?: string; mods?: Record<string, unknown> }>;
    buffs?: Record<string, number>;
    shipping?: { base_fee?: number; per_extra_qty?: number };
    metaVersion?: number;
  }>(hubUrl, `/v1/towns/${encodeURIComponent(id)}`, {
    headers, strictEnvelope:true, redirect:'error',
    timeoutMs: opts.timeoutMs ?? 4000,
    ...(opts.retries !== undefined ? { retries: opts.retries } : {}),
    ...(opts.retry !== undefined ? { retry: opts.retry } : {}),
    ...(opts.retryNetworkOnly !== undefined ? { retryNetworkOnly: opts.retryNetworkOnly } : {}),
    ...(opts.retryDelayMs !== undefined ? { retryDelayMs: opts.retryDelayMs } : {}),
    ...(opts.totalTimeoutMs !== undefined ? { totalTimeoutMs: opts.totalTimeoutMs } : {}),
    ...(opts.signal ? { signal: opts.signal } : {}),
  });

  if (res.notModified) {
    return { ok: true, notModified: true, etag: res.etag ?? opts.etag, status: 304 };
  }
  if (!res.ok || !res.data) {
    return { ok: false, status: res.status, reason: res.errorMessage };
  }

  if (!res.data.id) return { ok:false, status:res.status, reason:'城详情缺少城号' };
  const rawStreets = Array.isArray(res.data.streets) ? res.data.streets : [];
  const streetIdByName: Record<string, string> = {};
  const streetNameById: Record<string, string> = {};
  for (const s of rawStreets) {
    if (s && typeof s === 'object') {
      const sid = typeof s.id === 'string' ? s.id.trim() : '';
      const sname = typeof s.name === 'string' ? s.name.trim() : sid;
      if (sname) {
        if (sid) {
          streetIdByName[sname] = sid;
          streetNameById[sid] = sname;
        } else {
          streetIdByName[sname] = sname;
          streetNameById[sname] = sname;
        }
      }
    } else if (typeof s === 'string' && s.trim()) {
      const name = s.trim();
      streetIdByName[name] = name;
      streetNameById[name] = name;
    }
  }

  const profiles = normStreetProfiles(
    rawStreets.map((s) => (typeof s === 'string' ? s : String(s?.name || s?.id || ''))).filter(Boolean),
    rawStreets,
  );
  const streetNames = profiles.map((p) => p.name);
  const rules = Array.isArray(res.data.rules) ? res.data.rules.filter((x) => typeof x === 'string') : [];
  const buffs = res.data.buffs && typeof res.data.buffs === 'object' ? res.data.buffs : {};
  const shipping = res.data.shipping && typeof res.data.shipping === 'object' ? res.data.shipping : {};
  const metaVersion = Number(res.data.metaVersion ?? 1) || 1;

  const townView: TownView = {
    id: res.data.id,
    name: res.data.name || BUILTIN_TOWN.name,
    origin: typeof res.data.originDesc === 'string' ? res.data.originDesc : '',
    streets: streetNames.length ? streetNames : BUILTIN_TOWN.streets.slice(),
    streetProfiles: profiles,
    rules: rules.length ? rules : BUILTIN_TOWN.rules.slice(),
    custom: true,
    source: 'server',
    notice: typeof res.data.notice === 'string' ? res.data.notice : '',
    buffs,
    shipping,
    metaVersion,
    hubMode: true,
  };
  // 普通展示可回落到默认街道和空增益，接班核价不能将缺字段当作零加成。
  const workTermsValid = typeof res.data.name === 'string' && !!res.data.name.trim()
    && Number.isSafeInteger(res.data.metaVersion) && Number(res.data.metaVersion) > 0
    && !!res.data.buffs && typeof res.data.buffs === 'object' && !Array.isArray(res.data.buffs)
    && Object.entries(buffs).every(([k,v]) => !k.endsWith('_pay_mult') || Number.isFinite(v) && v > 0)
    && rawStreets.length > 0 && profiles.length === rawStreets.length
    && Object.keys(streetNameById).length === rawStreets.length
    && rawStreets.every(s => typeof s === 'object' && typeof s?.id === 'string' && !!s.id.trim()
      && typeof s.name === 'string' && !!s.name.trim() && !!s.mods && typeof s.mods === 'object' && !Array.isArray(s.mods)
      && (!Object.hasOwn(s.mods,'work') || Number.isInteger(s.mods.work) && Math.abs(Number(s.mods.work)) <= 20));
  const meta: HubTownMeta = {
    id: townView.id,
    workTermsValid,
    name: townView.name,
    notice: townView.notice ?? '',
    buffs,
    shipping,
    metaVersion,
    etag: res.etag ?? `"${metaVersion}"`,
    streetIdByName,
    streetNameById,
  };
  return {
    ok: true,
    notModified: false,
    etag: meta.etag,
    townView,
    meta,
    status: res.status,
  };
}

/** 这两种请求都不能退回迁城接口。提交后由调用者读取本人登记核实结果。 */
export async function hubWriteResidence(auth: HubAuthRecord, id:string, street:string,
  operation:'join-if-absent' | 'change-street', timeoutMs:number) {
  const r = await hubRequest(auth.hubUrl, '/v1/towns/'+encodeURIComponent(id)+'/'+operation,
    { method:'POST', token:auth.token, body:{street}, timeoutMs, retries:0, redirect:'error', strictEnvelope:true });
  return { status:r.status, code:r.errorCode };
}

export async function hubJoinTown(
  hubUrl: string,
  token: string,
  townId: string,
  street: string,
  timeoutMs = 4000,
): Promise<{
  ok: boolean;
  townId?: string;
  townName?: string;
  street?: string;
  streetName?: string;
  shopRelocation?: { shopId: string; fromTownId: string; toTownId: string } | null;
  reason?: string;
  status?: number;
  errorCode?: string;
}> {
  const res = await hubRequest<{
    townId: string;
    townName: string;
    street: string;
    streetName: string;
    shopRelocation?: { shopId: string; fromTownId: string; toTownId: string } | null;
  }>(hubUrl, `/v1/towns/${encodeURIComponent(townId)}/join`, {
    method: 'POST',
    token,
    body: { street },
    timeoutMs,
  });
  if (!res.ok || !res.data) {
    return { ok: false, reason: res.errorMessage, status: res.status, errorCode: res.errorCode };
  }
  return {
    ok: true,
    townId: res.data.townId,
    townName: res.data.townName,
    street: res.data.street,
    streetName: res.data.streetName,
    shopRelocation: res.data.shopRelocation ?? null,
    status: res.status,
  };
}

export async function hubGetResidents(
  hubUrl: string,
  token: string,
  townId: string,
  opts: {
    street?: string;
    limit?: number;
    timeoutMs?: number;
    retries?: number;
    retryDelayMs?: number;
    totalTimeoutMs?: number;
  } = {},
): Promise<{ ok: boolean; residents: HubResident[]; reason?: string; errorCode?: string; attempts?: number }> {
  const q = new URLSearchParams();
  if (opts.street) q.set('street', opts.street);
  if (opts.limit) q.set('limit', String(opts.limit));
  const qs = q.toString();
  const timeoutMs = opts.timeoutMs ?? HUB_MAIL_READ_TIMEOUTS.residents;
  const retry = hubReadRetryOpts(timeoutMs);
  const res = await hubRequest<{ residents: HubResident[] }>(
    hubUrl,
    `/v1/towns/${encodeURIComponent(townId)}/residents${qs ? `?${qs}` : ''}`,
    {
      token,
      timeoutMs,
      retries: opts.retries ?? retry.retries,
      retryDelayMs: opts.retryDelayMs ?? retry.retryDelayMs,
      totalTimeoutMs: opts.totalTimeoutMs ?? retry.totalTimeoutMs,
    },
  );
  if (!res.ok || !res.data) {
    return {
      ok: false,
      residents: [],
      reason: res.errorMessage,
      errorCode: res.errorCode,
      attempts: res.attempts,
    };
  }
  return { ok: true, residents: Array.isArray(res.data.residents) ? res.data.residents : [], attempts: res.attempts };
}

export async function hubPutExtProfile(
  hubUrl: string,
  token: string,
  extId: string,
  body: { schemaVer: number; summaryText: string; payload: Record<string, unknown> },
  timeoutMs = 4000,
): Promise<{ ok: boolean; reason?: string }> {
  const res = await hubRequest(hubUrl, `/v1/core/pets/me/ext/${encodeURIComponent(extId)}`, {
    method: 'PUT',
    token,
    body,
    timeoutMs,
  });
  return res.ok ? { ok: true } : { ok: false, reason: res.errorMessage };
}

export async function hubGetCatalogSnapshot(
  hubUrl: string,
  opts: { ext?: string; townId?: string; etag?: string; token?: string; timeoutMs?: number } = {},
): Promise<{
  ok: boolean;
  notModified?: boolean;
  etag?: string;
  version?: number;
  items?: HubCatalogItem[];
  jobs?: HubCatalogJob[];
  reason?: string;
}> {
  const q = new URLSearchParams({ ext: opts.ext ?? 'life' });
  if (opts.townId) q.set('town_id', opts.townId);
  const headers: Record<string, string> = {};
  if (opts.etag) headers['if-none-match'] = opts.etag;

  const res = await hubRequest<{
    version: number;
    items: HubCatalogItem[];
    jobs: HubCatalogJob[];
  }>(hubUrl, `/v1/core/catalog/snapshot?${q.toString()}`, {
    token: opts.token,
    headers,
    timeoutMs: opts.timeoutMs ?? 4000,
  });
  if (res.notModified) {
    return { ok: true, notModified: true, etag: res.etag ?? opts.etag };
  }
  if (!res.ok || !res.data) {
    return { ok: false, reason: res.errorMessage };
  }
  return {
    ok: true,
    etag: res.etag,
    version: res.data.version,
    items: Array.isArray(res.data.items) ? res.data.items : [],
    jobs: Array.isArray(res.data.jobs) ? res.data.jobs : [],
  };
}

/**
 * 展示层安全商品名：空值或旧版内部批次/记录 ID（如 wo-xxxx）不得直显为商品名，
 * 回退到可理解的中文占位；正常规范品名原样保留。
 */
export function safeStallDisplayName(raw: unknown, fallback = '未命名手作'): string {
  const s = String(raw ?? '').trim();
  if (!s) return fallback;
  if (
    /^(?:wo|workoutput|work_output|work)[-_][a-z0-9][a-z0-9_-]*$/i.test(s)
    || /^(?:lst|pan|dish|sp|ord|shp)[-_][a-z0-9][a-z0-9_-]*$/i.test(s)
    || /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(s)
  ) return fallback;
  return s;
}

/** 原始摊位行：兼容旧服字段别名，供严格形状/数值校验使用。 */
type RawListingRow = {
  id: string;
  townId: string;
  townName?: string;
  sellerPetId?: string;
  makerPetId?: string;
  sellerName?: string;
  makerName?: string;
  isMine?: boolean;
  category?: string;
  itemCode?: string | null;
  isSpecialty?: boolean;
  itemName: string;
  unitPrice?: number;
  price?: number;
  stockTotal?: number;
  stockLeft?: number;
  stock?: number;
  isCrossTown?: boolean;
  estimatedShippingFee?: number;
  effects?: Record<string, unknown>;
  meta?: Record<string, unknown>;
  createdAt?: string;
  expiresAt?: string;
};
const isValidAmount = (v: unknown): v is number =>
  typeof v === 'number' && Number.isFinite(v) && v >= 0 && v <= 1e9;
const isValidStock = (v: unknown): v is number =>
  typeof v === 'number' && Number.isInteger(v) && v >= 0 && v <= 1e9;

export async function hubListListings(
  hubUrl: string,
  token: string,
  opts: {
    townId?: string;
    category?: string;
    specialtyOnly?: boolean;
    /** 调用方本人 petId：用于兼容旧服缺省 isMine 时按 sellerPetId 判归属与冲突校验。 */
    petId?: string;
    /**
     * 只回我名下（`mine=1`）。
     *
     * 这个参数**要 Hub 支持才算数**：不支持的 Hub 会当它不存在，照样回全服那一页。
     * 所以调用方必须自己验证回执里有没有别人的东西 —— 见 `hubListMyStalls`。
     */
    mine?: boolean;
    currency?: MarketCurrency;
    limit?: number;
    /** 分页偏移：Hub 支持 offset，按 total 翻页把「我的」完整拉齐（单 8 v3）。 */
    offset?: number;
    timeoutMs?: number;
  } = {},
): Promise<{ ok: boolean; buyerTownId: string | null; stalls: TownStall[]; total?: number; reason?: string; incomplete?: boolean }> {
  const q = new URLSearchParams();
  if (opts.townId) q.set('town_id', opts.townId);
  if (opts.category) q.set('category', opts.category);
  if (opts.specialtyOnly) q.set('specialty_only', '1');
  if (opts.mine) q.set('mine', '1');
  /*
   * 不按币种过滤（2026-12-12 事故）。
   *
   * 原来「总服是鲸市」就加 `currency=whale`，而切换那一刻街上 231 个摊全是旧「元」标价 ——
   * 交集为空，用户看到的是「以前上市的商品都没了」。总服确实没删任何东西，是客户端自己筛掉的。
   * 一条街上两种标价并存才是常态：都取回来，按 `payCurrency` 逐摊显示与结算。
   * 这里即使调用方传了 `currency`（例如 hubListMyStalls 的旧入口）也绝不透传 —— 防回归。
   */
  if (opts.limit) q.set('limit', String(opts.limit));
  if (opts.offset !== undefined && opts.offset > 0) q.set('offset', String(Math.floor(opts.offset)));
  const qs = q.toString();

  const res = await hubRequest<{
    buyerTownId: string | null;
    /** 服务端在截断前的总条数。老 Hub 不回这一项 —— 那时只能按「没截断」处理。 */
    total?: number | string;
    listings: RawListingRow[];
  }>(hubUrl, `/v1/market/listings${qs ? `?${qs}` : ''}`, {
    token,
    timeoutMs: opts.timeoutMs ?? 4000,
  });
  if (!res.ok || !res.data) {
    return { ok: false, buyerTownId: null, stalls: [], reason: res.errorMessage };
  }
  /*
   * 原始形状先验证，再归一化：data={} / listings 非数组 / 行缺必需字段一律整次 incomplete，
   * 绝不能把「查询残缺」伪装成「空市场」，更不能让分页兼容回退吞掉错误（单 40 验收阻塞 1）。
   */
  const rawListings: unknown = res.data.listings;
  const petId = typeof opts.petId === 'string' && opts.petId.length > 0 ? opts.petId : null;
  /* 兼容旧服字段别名：sellerPetId/makerPetId、sellerName/makerName、unitPrice/price、stockLeft/stock。 */
  const rowSellerId = (x: RawListingRow): unknown =>
    x.sellerPetId !== undefined ? x.sellerPetId : x.makerPetId;
  const rowSellerName = (x: RawListingRow): unknown =>
    x.sellerName !== undefined ? x.sellerName : x.makerName;
  const rowPrice = (x: RawListingRow): unknown => (x.unitPrice !== undefined ? x.unitPrice : x.price);
  const rowStock = (x: RawListingRow): unknown => (x.stockLeft !== undefined ? x.stockLeft : x.stock);
  const validListing = (x: any): boolean => {
    if (!x || typeof x !== 'object') return false;
    const sellerId = rowSellerId(x);
    if (typeof x.id !== 'string' || x.id.length === 0) return false;
    if (typeof sellerId !== 'string' || sellerId.length === 0) return false;
    if (typeof rowSellerName(x) !== 'string') return false;
    /* 严格布尔：字符串 'false' 不得 Boolean 强转成本人；旧服缺该字段时按 false 处理。 */
    if (!(x.isMine === undefined || typeof x.isMine === 'boolean')) return false;
    /* 归属一致性：显式 isMine 必须与 sellerPetId 判定的归属一致，矛盾即整次残缺。 */
    if (petId && x.isMine !== undefined && x.isMine !== (sellerId === petId)) return false;
    if (typeof x.itemName !== 'string') return false;
    /* 原始数值严验：null/空串/布尔/NaN 一律非法（不得 Number(null)=0 混过去）。 */
    if (!isValidAmount(rowPrice(x))) return false;
    if (!isValidStock(rowStock(x))) return false;
    if (typeof x.townId !== 'string') return false;
    return true;
  };
  if (!Array.isArray(rawListings) || rawListings.some((x) => !validListing(x))) {
    return { ok: false, incomplete: true, buyerTownId: null, stalls: [], reason: 'INVALID_LISTINGS_PAYLOAD' };
  }
  const stalls: TownStall[] = (rawListings as RawListingRow[]).map((x) => {
    const rawCat = typeof x.category === 'string' ? x.category : '';
    const category = rawCat in STALL_CATEGORY_LABEL ? (rawCat as StallCategory) : undefined;
    const price = Math.round(Number(rowPrice(x)) || 1);
    const effects = normStallEffects(x.effects, price);
    const meta = x.meta && typeof x.meta === 'object' ? x.meta : {};
    const sellerId = String(rowSellerId(x));
    /* 旧服缺省 isMine：有 petId 时按 sellerPetId 等值判归属；显式 false 不误认。 */
    const isMine = x.isMine === undefined ? (petId ? sellerId === petId : false) : x.isMine === true;
    return {
      id: x.id,
      seller: marketName(String(rowSellerName(x))),
      quality: marketQuality(meta.quality),
      createdAt: x.createdAt,
      payCurrency: meta.payCurrency === 'whale' ? 'whale' : 'legacy',
      kind: 'goods',
      item: safeStallDisplayName(x.itemName, '未命名手作'),
      price,
      stock: Math.round(Number(rowStock(x)) || 0),
      freshVeg: Boolean((meta as any).freshVeg) || category === 'produce',
      ...(category ? { category } : {}),
      ...(typeof (meta as any).note === 'string' && (meta as any).note ? { note: (meta as any).note } : {}),
      ...(effects ? { effects } : {}),
      townId: x.townId,
      townName: x.townName,
      sellerPetId: sellerId,
      isMine,
      isCrossTown: Boolean(x.isCrossTown),
      estimatedShippingFee: Math.max(0, Math.round(Number(x.estimatedShippingFee) || 0)),
      isSpecialty: Boolean(x.isSpecialty),
      ...(x.itemCode ? { itemCode: x.itemCode } : {}),
      ...(typeof (meta as any).customTitle === 'string' && (meta as any).customTitle
        ? { customTitle: String((meta as any).customTitle) } : {}),
      ...(typeof (meta as any).catalogId === 'string' && (meta as any).catalogId
        ? { catalogId: String((meta as any).catalogId) } : {}),
      expiresAt: x.expiresAt,
    };
  });
  /* 每个查询范围先在过滤前拒重复行与超额行：重复 id / 超过 total 一律整次残缺。 */
  const uniqueIds = new Set(stalls.map((st) => st.id));
  if (uniqueIds.size !== stalls.length) {
    return { ok: false, incomplete: true, buyerTownId: null, stalls: [], reason: 'INVALID_LISTINGS_DUPLICATE' };
  }
  const rawTotal: unknown = res.data.total;
  let totalVal: number | undefined;
  /* 只有真正缺少 total 字段才走旧服无总数兼容；显式 null/空串/非法一律拒绝。 */
  if (rawTotal !== undefined) {
    if (typeof rawTotal !== 'number' || !Number.isFinite(rawTotal) || !Number.isInteger(rawTotal) || rawTotal < 0) {
      return { ok: false, incomplete: true, buyerTownId: null, stalls: [], reason: 'INVALID_LISTINGS_TOTAL' };
    }
    if (stalls.length > rawTotal) {
      return { ok: false, incomplete: true, buyerTownId: null, stalls: [], reason: 'INVALID_LISTINGS_OVER_TOTAL' };
    }
    totalVal = rawTotal;
  }
  return {
    ok: true,
    buyerTownId: res.data.buyerTownId ?? null,
    stalls,
    ...(totalVal !== undefined ? { total: totalVal } : {}),
  };
}

/**
 * 只取「我名下」的有效挂单（2026-12-05，读者报的「摊位隐身」）。
 *
 * ## 为什么不能只拉一页就过滤
 *
 * `/v1/market/listings` 默认按全服排序回一页，`limit: 40` 时**第 41 名之后的挂单
 * 根本不在回执里**。全服一两天内新增四十来笔，前两天挂上去的自己的摊子就被挤出这一页 ——
 * 客户端按 `isMine` 过滤得到 0 条，于是面板和 `life_stall` 一起说「你还没挂摊子」，
 * 而 Hub 上那几笔 98 元影集还在正常卖。玩家看到的是「东西被吞了」。
 *
 * ## 两条路：先问服务端要，拿不到再自己凑
 *
 * 1. **服务端支持 `mine=1` 时**（首选，一次请求、不受页大小限制、结果精确）：
 *    直接 `?mine=1&limit=200`。判据是**回执里有没有别人的摊位** ——
 *    不支持这个参数的 Hub 会当它不存在，照样回全服那一页，`isMine: false` 就会露出来。
 *    一旦发现被忽略就记进能力缓存，之后不再白问。
 * 2. **服务端不支持时**（当前线上 Hub 就是这种）：靠「缩范围 + 放大页 + 并集」逼出自己那几条 ——
 *    先本城 + 大页，若仍被截断（`total` 大于实际条数）再拉全服大页，两页并集去重后只留 `isMine`。
 *
 * `complete` 是这套兜底的诚实边界：**只有确实没被截断时才是 true**。
 * 调用方不许把 `complete: false` 的空结果当成「我一条都没有」——
 * 那正是这个 bug 的原始表现。
 *
 * `mode` 说明这次走的是哪条路（`server` / `fallback`），留给日志与测试看。
 */
const hubMineCapability = new Map<string, boolean>();

/** 清掉「这个 Hub 支不支持 mine=1」的记忆（测试用；线上没必要调）。 */
export function resetHubMineCapability(): void {
  hubMineCapability.clear();
}

export async function hubListMyStalls(
  hubUrl: string,
  token: string,
  townId?: string,
  opts: {
    limit?: number;
    timeoutMs?: number;
    probeMine?: boolean;
    currency?: MarketCurrency;
    /** 命中「这个 Hub 不支持 mine=1」负缓存时仍强制重探一次（满格前强刷用）。 */
    bypassMineCache?: boolean;
    /** 调用方本人 petId：旧服缺省 isMine 时按 sellerPetId 等值判归属。 */
    petId?: string;
  } = {},
): Promise<{
  ok: boolean;
  stalls: TownStall[];
  complete: boolean;
  mode: 'server' | 'fallback';
  total?: number;
  reason?: string;
  incomplete?: boolean;
}> {
  const limit = Math.max(40, Math.min(200, Math.round(Number(opts.limit) || 200)));
  const capKey = normHubUrl(hubUrl) || hubUrl;
  /* 绝不把 currency 透传给「我的」查询 —— 2026-12-12 两种标价并存事故的防回归。 */
  const tmo = { timeoutMs: opts.timeoutMs };
  const MAX_PAGES = 12; // 翻页硬上限，服务端 total 失真时也不能死循环

  /* ---- 第一条路：服务端按 petId 精确回「我的」 ---- */
  const capability = hubMineCapability.get(capKey);
  if (opts.probeMine !== false && (capability !== false || opts.bypassMineCache === true)) {
    const direct = await hubListListings(hubUrl, token, { mine: true, limit, ...tmo, petId: opts.petId });
    /* 原始形状残缺必须原样上抛，禁止被分页兼容回退吞掉（单 40 验收阻塞 1）。 */
    if (direct.incomplete === true) {
      return { ok: false, incomplete: true, stalls: [], complete: false, mode: 'server', reason: direct.reason };
    }
    if (direct.ok) {
      /*
       * 判据只有一个：**回执里出现了别人的摊位**，说明这个 Hub 把 `mine=1` 当空气。
       * 空回执是安全的（要么真没有，要么整个市场都是空的 —— 两种情况下「我的」也是 0）。
       */
      const ignored = direct.stalls.some((st) => !st.isMine);
      hubMineCapability.set(capKey, !ignored);
      if (!ignored) {
        /* 服务端支持 mine=1：按 total 翻页拉齐，不能只拿第一页就当「我已满格」。 */
        const stalls = direct.stalls.filter((st) => st.isMine);
        const seen = new Set(stalls.map((st) => st.id));
        const directTotal = direct.total;
        /* 旧服无 total：保留既有兼容规则（未满一页视为完整）。 */
        if (directTotal === undefined) {
          return { ok: true, stalls, complete: direct.stalls.length < limit, mode: 'server' };
        }
        /*
         * 显式 total 必须靠完整分页兑现：跨页 total 稳定、无重复旧 id、无提前空页/截断，
         * 且唯一去重行数与 total 严格相等；任一漂移即整次 incomplete（单 40 复验）。
         */
        let incomplete = false;
        let page = 1;
        while (stalls.length < directTotal && page < MAX_PAGES) {
          const more = await hubListListings(hubUrl, token, {
            mine: true, limit, offset: page * limit, ...tmo, petId: opts.petId,
          });
          if (more.incomplete === true || !more.ok) { incomplete = true; break; }
          if (more.total !== undefined && more.total !== directTotal) { incomplete = true; break; }
          if (more.stalls.length === 0) { incomplete = true; break; }
          for (const st of more.stalls) {
            if (!st.isMine) { incomplete = true; break; }
            if (seen.has(st.id)) { incomplete = true; break; }
            seen.add(st.id);
            stalls.push(st);
          }
          if (incomplete) break;
          if (more.stalls.length < limit) break; /* 末页仍不足 total 时由下方长度校验判残缺 */
          page += 1;
        }
        const complete = !incomplete && stalls.length === directTotal && stalls.length === seen.size;
        return {
          ok: true,
          stalls,
          complete,
          mode: 'server',
          total: directTotal,
          ...(incomplete ? { incomplete: true, reason: 'PAGINATION_INCOMPLETE' } : {}),
        };
      }
    }
  }

  /* ---- 第二条路：客户端自己凑（同样绝不按 currency 过滤 mine）---- */
  const scoped = await hubListListings(hubUrl, token, {
    ...(townId ? { townId } : {}), limit, ...tmo, petId: opts.petId,
  });
  if (scoped.incomplete === true) {
    return { ok: false, incomplete: true, stalls: [], complete: false, mode: 'fallback', reason: scoped.reason };
  }
  if (!scoped.ok) return { ok: false, stalls: [], complete: false, mode: 'fallback', reason: scoped.reason };

  let pool = scoped.stalls;
  /*
   * 只有拿到 total 且全部拿齐时才判完整；若老 Hub 未回 total，只要当前页达到 50 条
   * （Hub 默认单页上限）或指定了 townId（跨城迁居后旧城还有在售摊位），必须继续查全服并标截断。
   */
  const pageCutoff = Math.min(50, limit);
  /* 每个查询范围各自核算：显式 total 必须与去重后的唯一 ID 数严格相等才算完整。 */
  let complete = !townId && (
    scoped.total !== undefined
      ? scoped.stalls.length === scoped.total && new Set(scoped.stalls.map((st) => st.id)).size === scoped.total
      : scoped.stalls.length < pageCutoff
  );
  if (!complete && townId) {
    const global = await hubListListings(hubUrl, token, { limit, ...tmo, petId: opts.petId });
    if (global.incomplete === true) {
      return { ok: false, incomplete: true, stalls: [], complete: false, mode: 'fallback', reason: global.reason };
    }
    if (global.ok) {
      /* 城与全服各自完整性独立核算；自然重叠只在合并进 mine 时去重，不跨范围混算。 */
      pool = [...pool, ...global.stalls];
      complete = global.total !== undefined
        ? global.stalls.length === global.total && new Set(global.stalls.map((st) => st.id)).size === global.total
        : global.stalls.length < pageCutoff;
    }
  }

  const seen = new Set<string>();
  const mine: TownStall[] = [];
  for (const st of pool) {
    if (!st.isMine || seen.has(st.id)) continue;
    seen.add(st.id);
    mine.push(st);
  }
  return {
    ok: true,
    stalls: mine,
    complete,
    mode: 'fallback',
    ...(scoped.total !== undefined ? { total: scoped.total } : {}),
  };
}

/**
 * 挂摊 POST 失败是否属于「服务端可能已经落单」的不确定结果。
 * 网络超时 / 5xx / 401 / 429 / 2xx 解析异常 / 非城镇不匹配的 403 一律算不确定，
 * 客户端绝不得据此退货或重发；只有 400 / 404 / 409 与 403 LISTING_TOWN_MISMATCH 等明确拒单才可安全退回预留。
 */
export function isUncertainListingPostFailure(res: { status?: number; errorCode?: string }): boolean {
  const st = Number(res.status ?? 0);
  const code = String(res.errorCode ?? '');
  if (!st) return true;
  if (st >= 200 && st < 300) return true;
  if (st >= 500 || st === 408 || st === 401 || st === 429) return true;
  if (code === 'RATE_LIMITED' || code === 'TIMEOUT' || code === 'NETWORK_ERROR') return true;
  if (st === 403) return code !== 'LISTING_TOWN_MISMATCH';
  if (st >= 400 && st < 500) return false;
  return true;
}

export async function hubCreateListing(
  hubUrl: string,
  token: string,
  payload: {
    townId: string;
    category: StallCategory;
    itemCode?: string | null;
    catalogId?: string;
    itemName: string;
    unitPrice: number;
    stockTotal: number;
    freshVeg?: boolean;
    note?: string;
    customTitle?: string;
    effects?: StallEffects;
    quality: OutputQualityId;
    /** 显式源批次品质：老档无品质传空串 ''，显式品质传原值。 */
    sourceQuality?: string;
    currency: MarketCurrency;
    buffSlot?: string;
    portable?: boolean;
    boothTier?: 'free' | 'prime' | 'flagship';
    /** 建单幂等请求编号：落盘预留时生成，重放/终态取消都以它为准。 */
    clientRequestId?: string;
    /** 真实库存来源（鲸联券准入校验用）；现做/现批不传。 */
    sourceKind?: 'pantry' | 'cooked' | 'work_output' | 'specialty';
  },
  timeoutMs = 10_000,
): Promise<{
  ok: boolean;
  id?: string;
  townId?: string;
  itemName?: string;
  unitPrice?: number;
  stockTotal?: number;
  expiresAt?: string;
  guidePrice?: number;
  guideSource?: string;
  guideVerified?: boolean;
  buybackEstimate?: Record<string, unknown>;
  warning?: string;
  reason?: string;
  errorCode?: string;
  status?: number;
  uncertain?: boolean;
}> {
  const res = await hubRequest<any>(hubUrl, '/v1/market/listings', {
    method: 'POST',
    token,
    body: {
      townId: payload.townId,
      side: 'sell',
      category: payload.category,
      ...(payload.itemCode ? { itemCode: payload.itemCode } : {}),
      itemName: payload.itemName,
      unitPrice: Math.round(payload.unitPrice),
      stockTotal: Math.round(payload.stockTotal),
      effects: payload.effects ?? {},
      ...(payload.clientRequestId ? { clientRequestId: payload.clientRequestId } : {}),
      meta: {
        freshVeg: Boolean(payload.freshVeg),
        ...(payload.currency === 'whale' ? { payCurrency: 'whale' } : {}),
        quality: payload.quality ?? 'good',
        ...(payload.sourceQuality !== undefined ? { sourceQuality: payload.sourceQuality } : {}),
        ...(payload.sourceKind ? { sourceKind: payload.sourceKind } : {}),
        ...(payload.catalogId ? { catalogId: payload.catalogId } : {}),
        ...(payload.customTitle ? { customTitle: payload.customTitle } : {}),
        buffSlot: payload.buffSlot,
        portable: payload.portable,
        ...(payload.note ? { note: payload.note } : {}),
        ...(payload.boothTier && payload.boothTier !== 'free' ? { boothTier: payload.boothTier } : {}),
      },
    },
    timeoutMs,
  });
  if (!res.ok || !res.data) {
    const uncertain = res.ok
      ? true
      : isUncertainListingPostFailure({ status: res.status, errorCode: res.errorCode });
    if (res.errorCode === 'STALL_LIMIT_REACHED') {
      return {
        ok: false,
        status: res.status,
        uncertain,
        errorCode: res.errorCode,
        reason: res.errorMessage || '你在鱼市街同时在架的摊位已经满额了，先等卖完、下架旧摊位，或租用高级收费摊位扩充格位。',
      };
    }
    return {
      ok: false,
      status: res.status,
      uncertain,
      ...(res.errorCode ? { errorCode: res.errorCode } : {}),
      reason: res.errorMessage,
    };
  }
  const rawData = res.data as Record<string, any> | null;
  const receipt = rawData?.listing && typeof rawData.listing === 'object' ? rawData.listing : rawData;
  const receiptId = typeof receipt?.id === 'string' ? receipt.id.trim() : '';
  if (!receiptId) {
    return { ok: false, status: res.status, uncertain: true, errorCode: 'LISTING_RECEIPT_INVALID', reason: '挂摊回执缺少摊位编号，结果按未确认保留待核对。' };
  }
  return {
    ok: true,
    id: receiptId,
    townId: receipt.townId,
    itemName: receipt.itemName,
    unitPrice: receipt.unitPrice,
    stockTotal: receipt.stockTotal,
    expiresAt: receipt.expiresAt,
    ...(typeof receipt.guidePrice === 'number' ? { guidePrice: receipt.guidePrice } : {}),
    ...(typeof receipt.guideSource === 'string' ? { guideSource: receipt.guideSource } : {}),
    ...(typeof receipt.guideVerified === 'boolean' ? { guideVerified: receipt.guideVerified } : {}),
    ...(receipt.buybackEstimate && typeof receipt.buybackEstimate === 'object'
      ? { buybackEstimate: receipt.buybackEstimate as Record<string, unknown> } : {}),
    ...(typeof receipt.warning === 'string' ? { warning: receipt.warning } : {}),
  };
}

/**
 * 终态取消一条挂摊建单请求（Hub `POST /v1/market/listings/requests/:clientRequestId/cancel`）。
 * - 200 `{ status:'committed', listing }`：原请求已提交且持久化回执在手（不得退货）；
 * - 200 `{ status:'cancelled' }`：服务端原子立碑（迟到的原 POST 必被 409 REQUEST_CANCELLED 拦下，可安全退本地预留）；
 * - 404：旧服没有该端点；超时/401/403/429：未决 —— 调用方必须保持挂起，绝不盲重发原 POST、绝不盲退。
 */
export async function hubCancelListingRequest(
  hubUrl: string,
  token: string,
  clientRequestId: string,
  timeoutMs = 6000,
): Promise<{
  ok: boolean;
  status?: 'committed' | 'cancelled';
  listing?: {
    id?: string;
    townId?: string;
    category?: string;
    itemName?: string;
    unitPrice?: number;
    stockTotal?: number;
    stockLeft?: number;
    expiresAt?: string;
  };
  httpStatus?: number;
  errorCode?: string;
  reason?: string;
  missingRoute?: boolean;
}> {
  const res = await hubRequest<{
    status?: string;
    listing?: {
      id?: string;
      townId?: string;
      category?: string;
      itemName?: string;
      unitPrice?: number;
      stockTotal?: number;
      stockLeft?: number;
      expiresAt?: string;
    };
  }>(hubUrl, `/v1/market/listings/requests/${encodeURIComponent(clientRequestId)}/cancel`, {
    method: 'POST',
    token,
    body: {},
    timeoutMs,
  });
  if (!res.ok || !res.data) {
    return {
      ok: false,
      httpStatus: res.status,
      ...(res.errorCode ? { errorCode: res.errorCode } : {}),
      reason: res.errorMessage,
      ...(res.status === 404 ? { missingRoute: true } : {}),
    };
  }
  if (res.data.status === 'committed') {
    return { ok: true, status: 'committed', listing: res.data.listing ?? {} };
  }
  if (res.data.status === 'cancelled') {
    return { ok: true, status: 'cancelled' };
  }
  return {
    ok: false,
    httpStatus: res.status,
    errorCode: 'CANCEL_RECEIPT_INVALID',
    reason: '终态取消回执状态缺失，保持待核对。',
  };
}

/**
 * 兜底触发当前卖家到期 72h 鲸联券挂单回购结算（Hub `POST /v1/whale-bank/buyback/settle`）。
 * 旧服 404 或断网由调用方安全降级，绝不抛错阻塞主同步。
 */
export async function hubSettleWhaleBuybacks(
  hubUrl: string,
  token: string,
  timeoutMs = 6000,
): Promise<{
  ok: boolean;
  status?: number;
  settledCount?: number;
  totalPayoutWhale?: number;
  skippedTreasuryLow?: number;
  auditedCount?: number;
  errorCode?: string;
  reason?: string;
}> {
  const res = await hubRequest<{
    settledCount?: number;
    totalPayoutWhale?: number;
    skippedTreasuryLow?: number;
    auditedCount?: number;
  }>(hubUrl, '/v1/whale-bank/buyback/settle', {
    method: 'POST',
    token,
    body: {},
    timeoutMs,
  });
  if (!res.ok || !res.data) {
    return {
      ok: false,
      status: res.status,
      ...(res.errorCode ? { errorCode: res.errorCode } : {}),
      reason: res.errorMessage,
    };
  }
  return {
    ok: true,
    status: res.status,
    settledCount: Number(res.data.settledCount ?? 0) || 0,
    totalPayoutWhale: Number(res.data.totalPayoutWhale ?? 0) || 0,
    skippedTreasuryLow: Number(res.data.skippedTreasuryLow ?? 0) || 0,
    auditedCount: Number(res.data.auditedCount ?? 0) || 0,
  };
}

export async function hubCancelListing(
  hubUrl: string,
  token: string,
  listingId: string,
  timeoutMs = 10_000,
): Promise<{ ok: boolean; stockLeft?: number; reason?: string; errorCode?: string; status?: number; uncertain?: boolean }> {
  const res = await hubRequest<{ stockLeft?: number }>(hubUrl, `/v1/market/listings/${encodeURIComponent(listingId)}`, {
    method: 'DELETE',
    token,
    timeoutMs,
  });
  return res.ok
    ? { ok: true, stockLeft: res.data?.stockLeft }
    : {
        ok: false,
        reason: res.errorMessage,
        ...(res.errorCode ? { errorCode: res.errorCode } : {}),
        status: res.status,
        uncertain: isUncertainHubFailure(res),
      };
}

/** 摊位在线改价：只改 unit_price，绝不回退 delist+repost（会冲库存/锁价）。 */
export async function hubRepriceListing(
  hubUrl: string,
  token: string,
  listingId: string,
  unitPrice: number,
  timeoutMs = 5000,
): Promise<{
  ok: boolean;
  unsupported?: boolean;
  uncertain?: boolean;
  errorCode?: string;
  previousUnitPrice?: number;
  unitPrice?: number;
  itemName?: string;
  stockLeft?: number;
  reason?: string;
}> {
  const res = await hubRequest<any>(
    hubUrl,
    `/v1/market/listings/${encodeURIComponent(listingId)}`,
    { method: 'PATCH', token, body: { unitPrice }, timeoutMs },
  );
  // 旧服没有这条路由时 Hono 返回裸 404（JSON 解析失败 -> errorCode=HTTP_404）。
  if (res.status === 404 && (!res.errorCode || res.errorCode === 'HTTP_404')) {
    return {
      ok: false,
      unsupported: true,
      errorCode: res.errorCode,
      reason: '当前总服暂不支持摊位在线改价，请升级 Hub 或先 delist 下架重挂',
    };
  }
  if (!res.ok || !res.data) {
    return {
      ok: false,
      uncertain: isUncertainHubFailure(res),
      errorCode: res.errorCode,
      reason: res.errorMessage,
    };
  }
  return {
    ok: true,
    previousUnitPrice: Number(res.data.previousUnitPrice ?? 0),
    unitPrice: Number(res.data.unitPrice ?? unitPrice),
    itemName: typeof res.data.itemName === 'string' ? res.data.itemName : undefined,
    stockLeft: typeof res.data.stockLeft === 'number' ? res.data.stockLeft : undefined,
  };
}

/**
 * 精确地转最小货币单位（分 / 0.01 鲸）。仅接受原生有限数字且精确到分。
 * 拒绝 ""/false/null/undefined/NaN 与任何亚分层精度，避免 <=0.01 误差放行。
 */
export function toCents(n: unknown): number | null {
  return typeof n === 'number' && Number.isFinite(n) && Math.abs(Math.round(n * 100) - n * 100) < 1e-6
    ? Math.round(n * 100)
    : null;
}

const isNativeFinite = (n: unknown): n is number => typeof n === 'number' && Number.isFinite(n);

/** 查单的 unknown/404 不能释放已发出的键，更不能换回旧成交路径。 */
export async function hubMayorReceipt(url:string,token:string,quote:MayorQuote,key:string): Promise<HubRequestResult<any>> {
  const kind = quote.benefit === 'rebate' ? quote.targetKind : 'ad';
  const res = await hubRequest(url,'/v1/towns/'+encodeURIComponent(quote.townId)+'/mayor-receipt?kind='+kind,{
    token,headers:{'Idempotency-Key':key},strictEnvelope:true,redirect:'error',timeoutMs:4500,
  });
  if (res.ok && res.data?.status === 'committed') return {...res,data:res.data.receipt};
  if (res.ok && res.data?.status === 'cancelled') return {ok:false,status:409,errorCode:'CANCELLED',errorMessage:'原单已取消。'};
  return {ok:false,status:0,errorCode:'UNCONFIRMED',errorMessage:'原单状态未知，保留原键，不重复下单。'};
}

export async function hubTradeListing(
  hubUrl: string,
  token: string,
  listingId: string,
  opts: {
    currency: MarketCurrency;
    qty?: number;
    note?: string;
    idempotencyKey: string;
    timeoutMs?: number;
    couponId?: string;
    mayorQuote?: MayorQuote;
    lookupOnly?: boolean;
    /** 自主元单：走 /trade-capped，并携带本次实际预留的最高成交总价（整元）。 */
    capped?: boolean;
    maxBuyerTotal?: number;
  },
): Promise<{
  ok: boolean;
  order?: {
    id: string;
    listingId: string;
    sellerTownId: string;
    buyerTownId: string | null;
    isCrossTown: boolean;
    sellerPetId: string;
    itemCode: string | null;
    itemName: string;
    qty: number;
    unitPrice: number;
    itemSubtotal: number;
    shippingFee: number;
    buyerTotal: number;
    effectsSnapshot: Record<string, unknown>;
    makerName?: string;
    quality?: string;
    metaSnapshot?: Record<string, unknown>;
    payCurrency?: 'whale' | 'legacy';
    buyerWhaleBalance?: number;
  };
  uncertain?: boolean;
  /** /trade-capped 明确 409 TRADE_TOTAL_EXCEEDED：该键已持久封单，不会再成交（含迟到原 /trade）。 */
  sealed?: boolean;
  /** 旧服不认识 /trade-capped（404）：不等于已封单，禁止回退无上限 /trade。 */
  unsupported?: boolean;
  status?: number;
  errorCode?: string;
  reason?: string;
}> {
  const rawMax = Number(opts.maxBuyerTotal);
  const maxBuyerTotal = Number.isFinite(rawMax) && rawMax > 0
    ? Math.min(Number.MAX_SAFE_INTEGER, Math.floor(rawMax))
    : 0;
  const path = opts.capped
    ? `/v1/market/listings/${encodeURIComponent(listingId)}/trade-capped`
    : `/v1/market/listings/${encodeURIComponent(listingId)}/trade`;
  const q = opts.mayorQuote;
  if (q && (!validMayorQuote(q) || q.targetKind !== 'listing' || q.targetId !== listingId || q.benefit !== 'rebate'
    || q.qty !== (opts.qty ?? 1) || opts.currency !== 'whale' || opts.couponId || opts.capped)) {
    return {ok:false,uncertain:true,reason:'优惠订单有冲突，原单保留。'};
  }
  const res = q && opts.lookupOnly ? await hubMayorReceipt(hubUrl,token,q,opts.idempotencyKey)
    : await hubRequest<any>(hubUrl, q ? path+'-mayor' : path, {
    method: 'POST',
    ...(q ? {strictEnvelope:true,redirect:'error' as const} : {}),
    token,
    headers: { 'Idempotency-Key': opts.idempotencyKey },
    body: {
      ...(q ? {mayorQuote:q,atHome:true} : {}),
      ...(opts.currency === 'whale' ? { payCurrency: 'whale' } : {}),
      qty: opts.qty ?? 1,
      note: opts.note ?? '',
      ...(opts.couponId ? { couponId: opts.couponId } : {}),
      ...(opts.capped ? { maxBuyerTotal } : {}),
    },
    timeoutMs: opts.timeoutMs ?? 4500,
  });
  if (!res.ok || !res.data) {
    const errorCode = res.errorCode;
    if (opts.capped && res.status === 409 && errorCode === 'TRADE_TOTAL_EXCEEDED') {
      return {
        ok: false,
        sealed: true,
        errorCode,
        status: res.status,
        uncertain: false,
        reason: res.errorMessage || '成交总价超过本次预留上限，原交易键已封单不再成交。',
      };
    }
    if (opts.capped && res.status === 404 && (!errorCode || errorCode === 'HTTP_404' || errorCode === 'NOT_FOUND')) {
      return {
        ok: false,
        unsupported: true,
        errorCode: 'TRADE_CAPPED_UNSUPPORTED',
        status: 404,
        uncertain: false,
        reason: res.errorMessage || '当前总服尚不支持带成交上限的元摊交易。',
      };
    }
    const codeMap: Record<string, string> = {
      SOLD_OUT: res.errorMessage || '最后一份刚被别人提走了，未扣除鲸联券。',
      PAIR_LIMIT: '今天已经和这位街坊成交过两单了，明天再来逛吧。',
      SELF_TRADE_FORBIDDEN: '不能买自己挂在鱼市街上的摊货哦。',
      INSUFFICIENT_STOCK: res.errorMessage || '摊位库存不够了。',
      LISTING_NOT_OPEN: '这个摊位刚刚卖光或下架了。',
    };
    return {
      ok: false,
      errorCode,
      status: res.status,
      uncertain: isUncertainHubFailure(res) || !!q && res.status === 404,
      reason: (q && mayorRefusal(errorCode,res.rebateLimitReason)) || (errorCode && codeMap[errorCode]) || res.errorMessage || '买摊没成功。',
    };
  }
  if ((res.data.payCurrency ?? 'legacy') !== opts.currency || res.data.listingId !== listingId
      || res.data.qty !== (opts.qty ?? 1)) {
    return { ok: false, uncertain: true, errorCode: 'ORDER_MISMATCH', reason: '成交回执与请求不符，请核对原单。' };
  }
  // 前置最小单位校验：空白 orderId、负货款/负运费、buyerTotal<=0、3+5=8.01 类不符一律拦截。
  // 异常一律 uncertain: true，保留原 ledger.purchase（含幂等键），不发货不入仓不落账。
  const d = res.data as Record<string, unknown>;
  const itemSubtotalCents = toCents(d.itemSubtotal);
  const shippingCents = toCents(d.shippingFee);
  const totalCents = toCents(d.buyerTotal);
  const orderIdOk = typeof d.id === 'string' && d.id.trim().length > 0;
  const balanceOk = d.buyerWhaleBalance === undefined || isNativeFinite(d.buyerWhaleBalance);
  if (
    !orderIdOk
    || itemSubtotalCents === null || itemSubtotalCents < 0
    || shippingCents === null || shippingCents < 0
    || totalCents === null || totalCents <= 0
    || (q ? !mayorReceiptMatches(q,d) : itemSubtotalCents + shippingCents !== totalCents)
    || !balanceOk
  ) {
    return { ok: false, uncertain: true, errorCode: 'ORDER_MISMATCH', reason: '成交回执字段异常，已保留原单待核对，未发货未落账。' };
  }
  return { ok: true, order: res.data };
}

/** 无法确认服务端是否已落账的失败一律标为 uncertain（含 HTTP 2xx 却正文解析失败）。 */
export function isUncertainHubFailure(res: { status?: number; errorCode?: string }): boolean {
  const st = res.status;
  if (!st) return true;
  if (st >= 200 && st < 300) return true;
  return st >= 500 || st === 408 || st === 401 || res.errorCode === 'RATE_LIMITED';
}

export async function hubListOrders(
  hubUrl: string,
  token: string,
  opts: { role?: 'maker' | 'taker'; unsettled?: boolean; limit?: number; timeoutMs?: number } = {},
): Promise<{ ok: boolean; orders: HubOrder[]; reason?: string }> {
  const q = new URLSearchParams();
  if (opts.role) q.set('role', opts.role);
  if (opts.unsettled) q.set('unsettled', '1');
  if (opts.limit) q.set('limit', String(opts.limit));
  const qs = q.toString();

  const res = await hubRequest<{ orders: HubOrder[] }>(hubUrl, `/v1/market/orders${qs ? `?${qs}` : ''}`, {
    token,
    timeoutMs: opts.timeoutMs ?? 4000,
  });
  if (!res.ok || !res.data) return { ok: false, orders: [], reason: res.errorMessage };
  return { ok: true, orders: Array.isArray(res.data.orders) ? res.data.orders : [] };
}

export async function hubSettleOrders(
  hubUrl: string,
  token: string,
  orderIds: readonly string[],
  timeoutMs = 4000,
): Promise<{ ok: boolean; settledIds: string[]; reason?: string }> {
  if (!orderIds.length) return { ok: true, settledIds: [] };
  const res = await hubRequest<{ settledIds: string[] }>(hubUrl, '/v1/market/orders/settle', {
    method: 'POST',
    token,
    body: { orderIds: orderIds.slice(0, 50) },
    timeoutMs,
  });
  if (!res.ok || !res.data) return { ok: false, settledIds: [], reason: res.errorMessage };
  return { ok: true, settledIds: Array.isArray(res.data.settledIds) ? res.data.settledIds : [] };
}

export async function hubListErrands(
  hubUrl: string,
  token: string,
  opts: { kind?: string; limit?: number; timeoutMs?: number } = {},
): Promise<{ ok: boolean; townId: string | null; errands: TownStall[]; reason?: string }> {
  const q = new URLSearchParams();
  if (opts.kind) q.set('kind', opts.kind);
  if (opts.limit) q.set('limit', String(opts.limit));
  const qs = q.toString();

  const res = await hubRequest<{
    townId: string | null;
    errands: Array<{
      id: string;
      townId: string;
      requesterPetId: string;
      requesterName: string;
      errandKind: string;
      title: string;
      rewardPrice: number;
      estMinutes: number;
      expiresAt: string;
    }>;
  }>(hubUrl, `/v1/errands${qs ? `?${qs}` : ''}`, {
    token,
    timeoutMs: opts.timeoutMs ?? 4000,
  });
  if (!res.ok || !res.data) {
    return { ok: false, townId: null, errands: [], reason: res.errorMessage };
  }
  const errands: TownStall[] = (res.data.errands ?? [])
    .filter((e) => opts.kind || e.errandKind === 'farm_care' || e.errandKind === 'farm_full')
    .map((e) => ({
      id: e.id,
      seller: e.requesterName || '同城街坊',
      kind: 'errand',
      item: e.title,
      price: Math.round(Number(e.rewardPrice) || 1),
      stock: 1,
      freshVeg: false,
      townId: e.townId,
      sellerPetId: e.requesterPetId,
      isMine: false,
      estMinutes: e.estMinutes,
      errandKind: e.errandKind,
      expiresAt: e.expiresAt,
    }));
  return { ok: true, townId: res.data.townId ?? null, errands };
}

export interface HubErrandPayload {
  townId: string;
  errandKind: 'farm_care' | 'farm_full' | 'delivery' | 'custom' | string;
  title: string;
  rewardPrice: number;
  estMinutes: number;
  payload?: Record<string, unknown>;
}

export interface HubErrandRecord {
  id: string;
  townId: string;
  requesterPetId: string;
  errandKind: string;
  title: string;
  rewardPrice: number;
  estMinutes: number;
  status: string;
  expiresAt: string;
  createdAt: string;
}

export async function hubCreateErrand(
  hubUrl: string,
  token: string,
  payload: HubErrandPayload,
  timeoutMs = 4000,
): Promise<{
  ok: boolean;
  id?: string;
  expiresAt?: string;
  reason?: string;
  status?: number;
  errorCode?: string;
  uncertain?: boolean;
}> {
  const res = await hubRequest<{ id: string; expiresAt: string }>(hubUrl, '/v1/errands', {
    method: 'POST',
    token,
    body: {
      townId: payload.townId,
      errandKind: payload.errandKind,
      title: payload.title,
      rewardPrice: Math.round(payload.rewardPrice),
      estMinutes: Math.max(5, Math.min(480, Math.round(payload.estMinutes))),
      payload: payload.payload ?? {},
    },
    timeoutMs,
  });
  if (!res.ok || !res.data) {
    return {
      ok: false,
      reason: res.errorMessage,
      status: res.status,
      errorCode: res.errorCode,
      uncertain: isUncertainHubFailure(res),
    };
  }
  return { ok: true, id: res.data.id, expiresAt: res.data.expiresAt };
}

function normHubErrandRecord(raw: unknown): HubErrandRecord | null {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const o = raw as Record<string, unknown>;
  const id = typeof o.id === 'string' ? o.id.trim() : '';
  const status = typeof o.status === 'string' ? o.status.trim() : '';
  if (!id || !status) return null;
  const title = typeof o.title === 'string' ? o.title : '';
  const rewardPrice = Math.max(0, Math.round(Number(o.rewardPrice) || 0));
  const estMinutes = Math.max(1, Math.round(Number(o.estMinutes) || 0));
  return {
    id,
    townId: typeof o.townId === 'string' ? o.townId : '',
    requesterPetId: typeof o.requesterPetId === 'string' ? o.requesterPetId : '',
    errandKind: typeof o.errandKind === 'string' ? o.errandKind : '',
    title,
    rewardPrice,
    estMinutes,
    status,
    expiresAt: typeof o.expiresAt === 'string' ? o.expiresAt : '',
    createdAt: typeof o.createdAt === 'string' ? o.createdAt : '',
  };
}

export interface HubErrandKeyedResult {
  ok: boolean;
  errand?: HubErrandRecord;
  status?: number;
  errorCode?: string;
  reason?: string;
  /** 明确 409 ERRAND_REQUEST_SEALED：原键已封且确认未创建。 */
  sealed?: boolean;
  /** 明确 409 ERRAND_REQUEST_CONFLICT：同键异参，非未成交。 */
  conflict?: boolean;
  /** 查无 404 ERRAND_REQUEST_NOT_FOUND：非终态（查询接口）。 */
  notFound?: boolean;
  /** 旧服不认识 keyed 路由（HTTP_404）：不代表未创建。 */
  unsupported?: boolean;
  uncertain?: boolean;
}

/** keyed 邻里委托：POST /v1/errands/keyed（201 创建 / 200 回放原单；sealIfAbsent 只回放或封住未创建键）。 */
export async function hubCreateErrandKeyed(
  hubUrl: string,
  token: string,
  payload: HubErrandPayload,
  idempotencyKey: string,
  opts: { sealIfAbsent?: boolean; timeoutMs?: number } = {},
): Promise<HubErrandKeyedResult> {
  const key = String(idempotencyKey || '').trim();
  if (!key) return { ok: false, status: 400, errorCode: 'MISSING_IDEMPOTENCY_KEY', reason: '缺少委托幂等键。' };
  const res = await hubRequest<any>(hubUrl, '/v1/errands/keyed', {
    method: 'POST',
    token,
    headers: { 'Idempotency-Key': key },
    body: {
      townId: payload.townId,
      errandKind: payload.errandKind,
      title: payload.title,
      rewardPrice: Math.round(payload.rewardPrice),
      estMinutes: Math.max(5, Math.min(480, Math.round(payload.estMinutes))),
      payload: payload.payload ?? {},
      ...(opts.sealIfAbsent === true ? { sealIfAbsent: true } : {}),
    },
    timeoutMs: opts.timeoutMs ?? 4000,
  });
  if (!res.ok || !res.data) {
    const code = res.errorCode;
    if (res.status === 409 && code === 'ERRAND_REQUEST_SEALED') {
      return {
        ok: false, sealed: true, conflict: false, status: 409, errorCode: code,
        reason: res.errorMessage || '原委托键已封存且确认未创建。',
      };
    }
    if (res.status === 409 && code === 'ERRAND_REQUEST_CONFLICT') {
      return {
        ok: false, conflict: true, sealed: false, status: 409, errorCode: code,
        reason: res.errorMessage || '同一委托键的原始意图不一致（非未成交）。',
      };
    }
    if (res.status === 404 && (!code || code === 'HTTP_404' || code === 'NOT_FOUND')) {
      return {
        ok: false, unsupported: true, status: 404, errorCode: 'ERRAND_KEYED_UNSUPPORTED',
        reason: res.errorMessage || '当前总服尚不支持 keyed 邻里委托接口。',
      };
    }
    return {
      ok: false,
      status: res.status,
      errorCode: code,
      reason: res.errorMessage || '城服委托请求未成功。',
      uncertain: isUncertainHubFailure(res),
    };
  }
  const errand = normHubErrandRecord(res.data);
  if (!errand) {
    return {
      ok: false, uncertain: true, status: res.status, errorCode: 'ERRAND_RESPONSE_INVALID',
      reason: '委托回执字段异常，保留原请求与预扣待核对。',
    };
  }
  return { ok: true, errand, status: res.status };
}

/** keyed 委托原键核对：GET /v1/errands/keyed（仅本人；200 回放当前状态，404 NOT_FOUND 非终态）。 */
export async function hubGetErrandKeyed(
  hubUrl: string,
  token: string,
  idempotencyKey: string,
  timeoutMs = 4000,
): Promise<HubErrandKeyedResult> {
  const key = String(idempotencyKey || '').trim();
  if (!key) return { ok: false, status: 400, errorCode: 'MISSING_IDEMPOTENCY_KEY', reason: '缺少委托幂等键。' };
  const res = await hubRequest<any>(hubUrl, '/v1/errands/keyed', {
    method: 'GET',
    token,
    headers: { 'Idempotency-Key': key },
    timeoutMs,
  });
  if (!res.ok || !res.data) {
    const code = res.errorCode;
    if (res.status === 404 && code === 'ERRAND_REQUEST_NOT_FOUND') {
      return {
        ok: false, notFound: true, status: 404, errorCode: code,
        reason: res.errorMessage || '原委托键尚未查到创建记录（非终态）。',
      };
    }
    if (res.status === 409 && code === 'ERRAND_REQUEST_SEALED') {
      return {
        ok: false, sealed: true, status: 409, errorCode: code,
        reason: res.errorMessage || '原委托键已封存且确认未创建。',
      };
    }
    if (res.status === 409 && code === 'ERRAND_REQUEST_CONFLICT') {
      return {
        ok: false, conflict: true, status: 409, errorCode: code,
        reason: res.errorMessage || '同一委托键的原始意图不一致（非未成交）。',
      };
    }
    if (res.status === 404 && (!code || code === 'HTTP_404' || code === 'NOT_FOUND')) {
      return {
        ok: false, unsupported: true, status: 404, errorCode: 'ERRAND_KEYED_UNSUPPORTED',
        reason: res.errorMessage || '当前总服尚不支持 keyed 邻里委托接口。',
      };
    }
    return {
      ok: false,
      status: res.status,
      errorCode: code,
      reason: res.errorMessage || '核对原委托未成功。',
      uncertain: isUncertainHubFailure(res),
    };
  }
  const errand = normHubErrandRecord(res.data);
  if (!errand) {
    return {
      ok: false, uncertain: true, status: res.status, errorCode: 'ERRAND_RESPONSE_INVALID',
      reason: '原委托核对回执字段异常，保留原请求与预扣待核对。',
    };
  }
  return { ok: true, errand, status: res.status };
}

export async function hubClaimErrand(
  hubUrl: string,
  token: string,
  errandId: string,
  idempotencyKey: string,
  timeoutMs = 4000,
): Promise<{
  ok: boolean;
  errand?: {
    id: string;
    townId: string;
    errandKind: string;
    title: string;
    rewardPrice: number;
    estMinutes: number;
    status: string;
  };
  errorCode?: string;
  reason?: string;
}> {
  const res = await hubRequest<any>(hubUrl, `/v1/errands/${encodeURIComponent(errandId)}/claim`, {
    method: 'POST',
    token,
    headers: { 'Idempotency-Key': idempotencyKey },
    body: {},
    timeoutMs,
  });
  if (!res.ok || !res.data) {
    return {
      ok: false,
      errorCode: res.errorCode,
      reason: res.errorMessage || '没抢到这单同城委托。',
    };
  }
  return { ok: true, errand: res.data };
}

export async function hubCancelErrand(
  hubUrl: string,
  token: string,
  errandId: string,
  timeoutMs = 4000,
): Promise<{ ok: boolean; reason?: string; status?: number; errorCode?: string; uncertain?: boolean }> {
  const res = await hubRequest(hubUrl, `/v1/errands/${encodeURIComponent(errandId)}/cancel`, {
    method: 'POST',
    token,
    body: {},
    timeoutMs,
  });
  return res.ok
    ? { ok: true, status: res.status }
    : {
        ok: false,
        reason: res.errorMessage,
        status: res.status,
        errorCode: res.errorCode,
        uncertain: isUncertainHubFailure(res),
      };
}

export async function hubSyncInbox(
  hubUrl: string,
  token: string,
  opts: {
    sourceExt?: string;
    afterId?: number;
    limit?: number;
    timeoutMs?: number;
    retries?: number;
    retryDelayMs?: number;
    totalTimeoutMs?: number;
  } = {},
): Promise<{
  ok: boolean;
  events: HubInboxEvent[];
  nextAfterId: number;
  reason?: string;
  errorCode?: string;
  attempts?: number;
}> {
  const q = new URLSearchParams({
    source_ext: opts.sourceExt ?? 'life,core',
    after_id: String(Math.max(0, opts.afterId ?? 0)),
    limit: String(opts.limit ?? 50),
  });
  const timeoutMs = opts.timeoutMs ?? HUB_MAIL_READ_TIMEOUTS.inboxSync;
  const retry = hubReadRetryOpts(timeoutMs);
  const res = await hubRequest<{ events: HubInboxEvent[]; nextAfterId: number }>(
    hubUrl,
    `/v1/inbox/sync?${q.toString()}`,
    {
      token,
      timeoutMs,
      retries: opts.retries ?? retry.retries,
      retryDelayMs: opts.retryDelayMs ?? retry.retryDelayMs,
      totalTimeoutMs: opts.totalTimeoutMs ?? retry.totalTimeoutMs,
    },
  );
  if (!res.ok || !res.data) {
    return {
      ok: false,
      events: [],
      nextAfterId: opts.afterId ?? 0,
      reason: res.errorMessage,
      errorCode: res.errorCode,
      attempts: res.attempts,
    };
  }
  return {
    ok: true,
    events: Array.isArray(res.data.events) ? res.data.events : [],
    nextAfterId: Number(res.data.nextAfterId ?? opts.afterId ?? 0) || 0,
    attempts: res.attempts,
  };
}

export async function hubAckInbox(
  hubUrl: string,
  token: string,
  eventIds: readonly number[],
  timeoutMs = 4000,
): Promise<{ ok: boolean; ackedCount: number; reason?: string }> {
  if (!eventIds.length) return { ok: true, ackedCount: 0 };
  const res = await hubRequest<{ ackedCount: number }>(hubUrl, '/v1/inbox/ack', {
    method: 'POST',
    token,
    body: { eventIds: eventIds.slice(0, 200) },
    timeoutMs,
  });
  if (!res.ok || !res.data) return { ok: false, ackedCount: 0, reason: res.errorMessage };
  return { ok: true, ackedCount: Number(res.data.ackedCount ?? 0) };
}

export async function hubListRelations(
  hubUrl: string,
  token: string,
  timeoutMs = HUB_MAIL_READ_TIMEOUTS.relations,
  opts: { retries?: number; retryDelayMs?: number; totalTimeoutMs?: number } = {},
): Promise<{
  ok: boolean;
  relations: HubRelation[];
  reason?: string;
  errorCode?: string;
  attempts?: number;
}> {
  const retry = hubReadRetryOpts(timeoutMs);
  const res = await hubRequest<{ relations: HubRelation[] }>(hubUrl, '/v1/social/relations', {
    token,
    timeoutMs,
    retries: opts.retries ?? retry.retries,
    retryDelayMs: opts.retryDelayMs ?? retry.retryDelayMs,
    totalTimeoutMs: opts.totalTimeoutMs ?? retry.totalTimeoutMs,
  });
  if (!res.ok || !res.data) {
    return {
      ok: false,
      relations: [],
      reason: res.errorMessage,
      errorCode: res.errorCode,
      attempts: res.attempts,
    };
  }
  return {
    ok: true,
    relations: Array.isArray(res.data.relations) ? res.data.relations : [],
    attempts: res.attempts,
  };
}

export async function hubSetRelation(
  hubUrl: string,
  token: string,
  targetPetId: string,
  relType: 'acquaintance' | 'friend' | 'blocked',
  aliasNote?: string,
  timeoutMs = 4000,
): Promise<{ ok: boolean; reason?: string }> {
  const res = await hubRequest(hubUrl, `/v1/social/relations/${encodeURIComponent(targetPetId)}`, {
    method: 'PUT',
    token,
    body: { relType, ...(aliasNote !== undefined ? { aliasNote } : {}) },
    timeoutMs,
  });
  return res.ok ? { ok: true } : { ok: false, reason: res.errorMessage };
}

export async function hubOpenDirectConversation(
  hubUrl: string,
  token: string,
  targetPetId: string,
  timeoutMs = 4000,
): Promise<{ ok: boolean; id?: string; reason?: string; errorCode?: string; status?: number }> {
  const res = await hubRequest<{ id: string }>(hubUrl, '/v1/social/conversations/direct', {
    method: 'POST',
    token,
    body: { targetPetId },
    timeoutMs,
  });
  if (!res.ok || !res.data) {
    return { ok: false, reason: res.errorMessage, errorCode: res.errorCode, status: res.status };
  }
  return { ok: true, id: res.data.id };
}

export async function hubListConversations(
  hubUrl: string,
  token: string,
  timeoutMs = HUB_MAIL_READ_TIMEOUTS.conversations,
  opts: { retries?: number; retryDelayMs?: number; totalTimeoutMs?: number } = {},
): Promise<{
  ok: boolean;
  conversations: HubConversation[];
  reason?: string;
  errorCode?: string;
  attempts?: number;
}> {
  const retry = hubReadRetryOpts(timeoutMs);
  const res = await hubRequest<{ conversations: HubConversation[] }>(hubUrl, '/v1/social/conversations', {
    token,
    timeoutMs,
    retries: opts.retries ?? retry.retries,
    retryDelayMs: opts.retryDelayMs ?? retry.retryDelayMs,
    totalTimeoutMs: opts.totalTimeoutMs ?? retry.totalTimeoutMs,
  });
  if (!res.ok || !res.data) {
    return {
      ok: false,
      conversations: [],
      reason: res.errorMessage,
      errorCode: res.errorCode,
      attempts: res.attempts,
    };
  }
  return {
    ok: true,
    conversations: Array.isArray(res.data.conversations) ? res.data.conversations : [],
    attempts: res.attempts,
  };
}

function sortHubMessagesChronologically(msgs: HubMessage[]): HubMessage[] {
  return [...msgs].sort((a, b) => {
    const ta = a?.createdAt ? Date.parse(a.createdAt) : NaN;
    const tb = b?.createdAt ? Date.parse(b.createdAt) : NaN;
    const fa = Number.isFinite(ta);
    const fb = Number.isFinite(tb);
    if (fa && fb && ta !== tb) return ta - tb;
    if (fa !== fb) return fa ? -1 : 1;
    const ia = Number(a?.id ?? 0);
    const ib = Number(b?.id ?? 0);
    if (Number.isFinite(ia) && Number.isFinite(ib) && ia !== ib) return ia - ib;
    return 0;
  });
}

export async function hubGetMessages(
  hubUrl: string,
  token: string,
  conversationId: string,
  opts: {
    afterId?: number;
    beforeId?: number;
    limit?: number;
    timeoutMs?: number;
    retries?: number;
    retryDelayMs?: number;
    totalTimeoutMs?: number;
  } = {},
): Promise<{
  ok: boolean;
  lastReadMsgId: number;
  messages: HubMessage[];
  travelTrip?: HubMailTravelTrip | null;
  reason?: string;
  errorCode?: string;
  attempts?: number;
}> {
  const q = new URLSearchParams();
  if (opts.afterId) q.set('after_id', String(opts.afterId));
  if (opts.beforeId) q.set('before_id', String(opts.beforeId));
  if (opts.limit) q.set('limit', String(opts.limit));
  const qs = q.toString();
  const timeoutMs = opts.timeoutMs ?? HUB_MAIL_READ_TIMEOUTS.messages;
  const retry = hubReadRetryOpts(timeoutMs);

  const res = await hubRequest<{ lastReadMsgId: number; messages: HubMessage[]; travelTrip?: HubMailTravelTrip | null }>(
    hubUrl,
    `/v1/social/conversations/${encodeURIComponent(conversationId)}/messages${qs ? `?${qs}` : ''}`,
    {
      token,
      timeoutMs,
      retries: opts.retries ?? retry.retries,
      retryDelayMs: opts.retryDelayMs ?? retry.retryDelayMs,
      totalTimeoutMs: opts.totalTimeoutMs ?? retry.totalTimeoutMs,
    },
  );
  if (!res.ok || !res.data) {
    return {
      ok: false,
      lastReadMsgId: 0,
      messages: [],
      reason: res.errorMessage,
      errorCode: res.errorCode,
      attempts: res.attempts,
    };
  }
  return {
    ok: true,
    lastReadMsgId: Number(res.data.lastReadMsgId ?? 0),
    messages: sortHubMessagesChronologically(Array.isArray(res.data.messages) ? res.data.messages : []),
    travelTrip: res.data.travelTrip && typeof res.data.travelTrip === 'object' ? res.data.travelTrip : null,
    attempts: res.attempts,
  };
}

export async function hubSendMessage(
  hubUrl: string,
  token: string,
  conversationId: string,
  payload: {
    body: string;
    msgType?: 'text' | 'postcard' | 'gift_note';
    clientMsgId: string;
    meta?: Record<string, unknown>;
    travel?: HubMailTravelInput;
  },
  timeoutMs = 4000,
): Promise<{ ok: boolean; message?: HubMessage; travelTrip?: HubMailTravelTrip | null; reason?: string; errorCode?: string; status?: number }> {
  const res = await hubRequest<HubMessage & { travelTrip?: HubMailTravelTrip | null }>(
    hubUrl,
    `/v1/social/conversations/${encodeURIComponent(conversationId)}/messages`,
    {
      method: 'POST',
      token,
      body: {
        msgType: payload.msgType ?? 'text',
        body: payload.body,
        meta: payload.meta ?? {},
        clientMsgId: payload.clientMsgId,
        ...(payload.travel ? { travel: payload.travel } : {}),
      },
      timeoutMs,
    },
  );
  if (!res.ok || !res.data) {
    return { ok: false, reason: res.errorMessage, errorCode: res.errorCode, status: res.status };
  }
  return {
    ok: true,
    message: res.data,
    travelTrip: res.data.travelTrip
      ?? ((res.data.meta?.travel && typeof res.data.meta.travel === 'object') ? (res.data.meta.travel as unknown as HubMailTravelTrip) : null),
  };
}

export async function hubMarkConversationRead(
  hubUrl: string,
  token: string,
  conversationId: string,
  lastReadMsgId?: number,
  timeoutMs = 4000,
): Promise<{ ok: boolean; lastReadMsgId?: number; reason?: string }> {
  const res = await hubRequest<{ lastReadMsgId: number }>(
    hubUrl,
    `/v1/social/conversations/${encodeURIComponent(conversationId)}/read`,
    {
      method: 'POST',
      token,
      body: lastReadMsgId !== undefined ? { lastReadMsgId } : {},
      timeoutMs,
    },
  );
  if (!res.ok || !res.data) return { ok: false, reason: res.errorMessage };
  return { ok: true, lastReadMsgId: Number(res.data.lastReadMsgId ?? 0) };
}

export async function hubGetMe(
  hubUrl: string,
  token: string,
  timeoutMs = 4000,
  retryOpts?: HubRequestRetryOptions,
): Promise<{
  ok: boolean;
  petId?: string;
  displayName?: string;
  residency?: { townId: string; townName: string; street: string } | null;
  reason?: string;
}> {
  const res = await hubRequest<{
    petId: string;
    displayName?: string;
    residency: { townId: string; townName: string; street: string } | null;
  }>(hubUrl, '/v1/core/pets/me', {
    token,
    timeoutMs,
    strictEnvelope: true,
    redirect: 'error',
    ...(retryOpts ?? {}),
  });
  if (!res.ok || !res.data) return { ok: false, reason: res.errorMessage };
  return {
    ok: true,
    petId: res.data.petId,
    ...(typeof res.data.displayName === 'string' && res.data.displayName ? { displayName: res.data.displayName } : {}),
    residency: res.data.residency,
  };
}

export async function hubPatchMe(
  hubUrl: string,
  token: string,
  patch: { displayName?: string; bio?: string; avatarTag?: string },
  timeoutMs = 4000,
): Promise<{
  ok: boolean;
  petId?: string;
  displayName?: string;
  status?: string;
  code?: string;
  reason?: string;
}> {
  const body: Record<string, string> = {};
  if (patch.displayName !== undefined) {
    const clean = String(patch.displayName).trim().slice(0, 32);
    if (clean) body.displayName = clean;
  }
  if (patch.bio !== undefined) body.bio = String(patch.bio).slice(0, 300);
  if (patch.avatarTag !== undefined) body.avatarTag = String(patch.avatarTag).slice(0, 64);
  if (!Object.keys(body).length) return { ok: false, code: 'EMPTY_PATCH', reason: '没有要更新的字段' };
  const res = await hubRequest<{
    petId: string;
    displayName: string;
    status?: string;
  }>(hubUrl, '/v1/core/pets/me', {
    method: 'PATCH',
    token,
    body,
    timeoutMs,
  });
  if (!res.ok || !res.data) {
    return { ok: false, code: res.errorCode, reason: res.errorMessage };
  }
  return {
    ok: true,
    petId: res.data.petId,
    displayName: res.data.displayName,
    status: res.data.status,
  };
}

export interface HubCompanion {
  petId: string;
  displayName: string;
  avatarTag: string;
  source: string;
  lastAt: string;
}

export async function hubListCompanions(
  hubUrl: string,
  token: string,
  limit = 50,
  timeoutMs = HUB_MAIL_READ_TIMEOUTS.companions,
  opts: { retries?: number; retryDelayMs?: number; totalTimeoutMs?: number } = {},
): Promise<{
  ok: boolean;
  companions: HubCompanion[];
  reason?: string;
  errorCode?: string;
  attempts?: number;
}> {
  const retry = hubReadRetryOpts(timeoutMs);
  const res = await hubRequest<{ companions: HubCompanion[] }>(
    hubUrl,
    `/v1/social/companions?limit=${Math.max(1, Math.min(100, limit))}`,
    {
      token,
      timeoutMs,
      retries: opts.retries ?? retry.retries,
      retryDelayMs: opts.retryDelayMs ?? retry.retryDelayMs,
      totalTimeoutMs: opts.totalTimeoutMs ?? retry.totalTimeoutMs,
    },
  );
  if (!res.ok || !res.data) {
    return {
      ok: false,
      companions: [],
      reason: res.errorMessage,
      errorCode: res.errorCode,
      attempts: res.attempts,
    };
  }
  return {
    ok: true,
    companions: Array.isArray(res.data.companions) ? res.data.companions : [],
    attempts: res.attempts,
  };
}

export interface HubFishShopItem {
  id: string;
  status?: string;
  shopId: string;
  itemName: string;
  itemKind: 'produce' | 'craft' | 'drink' | 'main_meal' | 'lounge_ticket' | string;
  quality: string;
  unitPrice: number;
  stock: number;
  buffSlot?: string | null;
  portable?: boolean;
  meta?: Record<string, unknown>;
}

export interface HubFishShop {
  id: string;
  ownerPetId: string;
  ownerName: string;
  townId: string;
  townName?: string;
  shopType: string;
  shopTypeName: string;
  sizeTier: 'small' | 'medium' | 'large';
  maxSlots: number;
  name: string;
  status: 'open' | 'hibernating';
  /** 仅新版 Hub 的本人 mine 返回，不从目录或缓存推算。 */
  statusRevision?: string;
  starRating: number;
  starExp: number;
  visitCount: number;
  myStampCount: number;
  isRegular: boolean;
  items: HubFishShopItem[];
}

export interface HubShopVisitReceipt {
  orderId: string;
  shopId: string;
  shopName: string;
  shopType: string;
  shopTypeName: string;
  itemId: string;
  itemName: string;
  itemKind: string;
  quality: string;
  qualityLabel: string;
  buffSlot?: string | null;
  portable?: boolean;
  qty: number;
  unitPrice: number;
  totalWhale: number;
  taxAmount: number;
  centralTax: number;
  townTax: number;
  sellerNetAmount: number;
  buyerWhaleBalance: number;
  makerName: string;
  nonResellable: true;
  stampCount: number;
  isRegular: boolean;
  meta?: Record<string, unknown>;
  couponApplied?: boolean;
  couponId?: string;
  originalUnitPrice?: number;
  discountedUnit?: number;
  nonResellableCoupon?: boolean;
}

export async function hubUpsertFishShop(
  hubUrl: string,
  token: string,
  payload: { name: string; shopType: string; sizeTier?: 'small' | 'medium' | 'large' },
  timeoutMs = 5000,
): Promise<{
  ok: boolean;
  shop?: { id: string; townId: string; shopType: string; shopTypeName: string; sizeTier: 'small' | 'medium' | 'large'; name: string; status: string; licensePaid: number; starRating: number };
  reason?: string;
}> {
  const res = await hubRequest<any>(hubUrl, '/v1/shops', {
    method: 'POST',
    token,
    body: payload,
    timeoutMs,
  });
  const rawShop = res.data?.shop ?? (res.data?.id ? res.data : null);
  if (!res.ok || !rawShop) return { ok: false, reason: res.errorMessage };
  return {
    ok: true,
    shop: {
      ...rawShop,
      licensePaid: Number(rawShop.licensePaid ?? rawShop.licensePaidWhale ?? 0),
    },
  };
}

export async function hubSetFishShopStatus(
  hubUrl: string,
  token: string,
  shopId: string,
  status: 'open' | 'hibernating',
  timeoutMs = 4000,
  opts?: { signal?: AbortSignal; expectedStatusRevision?: string },
): Promise<{ ok: boolean; status?: 'open' | 'hibernating'; starRating?: number; reason?: string; conflict?: boolean }> {
  const { signal, expectedStatusRevision } = opts ?? {};
  const res = await hubRequest<{ id: string; status: 'open' | 'hibernating'; starRating: number }>(
    hubUrl,
    `/v1/shops/${encodeURIComponent(shopId)}/status`,
    { method: 'POST', token, body: { status, expectedStatusRevision }, timeoutMs, signal, strictEnvelope: true },
  );
  if (!res.ok && res.status === 409 && res.errorCode === 'SHOP_STATUS_CHANGED') {
    return { ok: false, conflict: true, reason: '小店状态已更新，请刷新自家店况后重试。' };
  }
  if (!res.ok) return { ok: false, reason: res.errorMessage };
  if (res.data?.id !== shopId || res.data.status !== status) {
    return { ok: false, reason: '小店营业状态回执与本次操作不符，请刷新自家店况核对。' };
  }
  return { ok: true, status: res.data.status, starRating: res.data.starRating };
}

export async function hubUpdateFishShop(
  hubUrl: string,
  token: string,
  shopId: string,
  payload: {
    name?: string;
    shopType?: string;
    autoRemoveIncompatible?: boolean;
  },
  timeoutMs = 5000,
  remodel?: { key: string; receiptOnly: boolean },
): Promise<{
  ok: boolean;
  shop?: HubFishShop;
  requestId?: string;
  uncertain?: boolean;
  feeChargedWhale?: number;
  whaleBalance?: number;
  removedItems?: Array<{ id: string; itemName: string; itemKind: string; quality: string; stock: number; unitPrice?: number; meta?: Record<string, unknown> }>;
  reason?: string;
  errorCode?: string;
  unsupportedByHub?: boolean;
}> {
  const path = `/v1/shops/${encodeURIComponent(shopId)}`;
  const headers = remodel ? { 'Idempotency-Key': remodel.key } : undefined;
  const res = remodel?.receiptOnly
    ? await hubRequest<any>(hubUrl, `${path}/remodel-receipt`, { method: 'GET', token, headers, timeoutMs })
    : await hubRequest<any>(hubUrl, path, { method: 'PATCH', token, headers, body: payload, timeoutMs });
  if (!res.ok) {
    const unsupportedByHub = res.status === 405 || (res.status === 404 && res.errorCode !== 'SHOP_NOT_FOUND');
    return {
      ok: false,
      unsupportedByHub,
      errorCode: res.errorCode,
      uncertain: remodel?.receiptOnly || isUncertainHubFailure(res),
      reason: unsupportedByHub
        ? '当前总服版本暂不支持改名/换业态，请升级总服后再试，未扣鲸联券。'
        : res.errorMessage,
    };
  }
  const rawShop = res.data?.shop ?? (res.data?.id ? res.data : undefined);
  const removedItems = res.data?.removedItems;
  if (remodel && (!res.data?.shop || rawShop?.id !== shopId || rawShop.shopType !== payload.shopType
    || ((remodel.receiptOnly || res.data.requestId !== undefined) && res.data.requestId !== remodel.key)
    || !isValidAmount(res.data.feeChargedWhale) || !Array.isArray(removedItems)
    || (res.data.whaleBalance !== undefined && !isValidAmount(res.data.whaleBalance))
    || removedItems.some((it: any) => !it || typeof it.id !== 'string' || !it.id || !isValidStock(it.stock)
      || it.stock > 99 || typeof it.itemName !== 'string' || !it.itemName || typeof it.itemKind !== 'string'
      || typeof it.quality !== 'string' || !it.quality || !isValidAmount(it.unitPrice))
    || new Set(removedItems.map((it: any) => it.id)).size !== removedItems.length)) {
    return { ok: false, uncertain: true };
  }
  return {
    ok: true,
    ...(rawShop ? { shop: rawShop as HubFishShop } : {}),
    ...(res.data?.feeChargedWhale !== undefined ? { feeChargedWhale: Number(res.data.feeChargedWhale) } : {}),
    ...(res.data?.whaleBalance !== undefined ? { whaleBalance: Number(res.data.whaleBalance) } : {}),
    requestId: res.data?.requestId,
    removedItems: Array.isArray(removedItems) ? removedItems : [],
  };
}

export async function hubUpsertFishShopItem(
  hubUrl: string,
  token: string,
  shopId: string,
  payload: {
    itemId?: string;
    itemName: string;
    itemKind: string;
    quality: string;
    unitPrice: number;
    stock: number;
    stockDelta?: number;
    buffSlot?: string;
    portable?: boolean;
    meta?: Record<string, unknown>;
  },
  idempotencyKey?: string,
  timeoutMs = 5000,
): Promise<{
  ok: boolean;
  uncertain?: boolean;
  errorCode?: string;
  item?: HubFishShopItem;
  returnedStock?: number;
  reason?: string;
}> {
  const res = await hubRequest<any>(
    hubUrl,
    `/v1/shops/${encodeURIComponent(shopId)}/items`,
    {
      method: 'POST',
      token,
      ...(idempotencyKey ? { headers: { 'Idempotency-Key': idempotencyKey } } : {}),
      body: payload,
      timeoutMs,
    },
  );
  const rawItem = res.data?.item ?? (res.data?.id ? res.data : null);
  const returned = res.data?.returnedStock ?? rawItem?.returnedStock;
  const previous = res.data?.previousStock ?? rawItem?.previousStock;
  const reduction = Math.max(0, -(payload.stockDelta ?? 0));
  if (!res.ok || !rawItem || typeof rawItem.id !== 'string' || !rawItem.id
    || (payload.itemId && rawItem.id !== payload.itemId) || (rawItem.shopId !== undefined && rawItem.shopId !== shopId)
    || rawItem.itemKind !== payload.itemKind || rawItem.itemName !== payload.itemName
    || typeof rawItem.quality !== 'string' || !rawItem.quality
    || !isValidStock(rawItem.stock) || rawItem.stock > 99 || !isValidAmount(rawItem.unitPrice) || rawItem.unitPrice < 1
    || (returned > 0 && (!rawItem.meta || typeof rawItem.meta !== 'object' || Array.isArray(rawItem.meta)))
    || (returned !== undefined && (!isValidStock(returned) || returned > reduction))
    || (reduction && (!isValidStock(returned) || !isValidStock(previous)
      || returned !== Math.min(previous, reduction) || rawItem.stock !== previous - returned))) {
    return {
      ok: false,
      uncertain: isUncertainHubFailure(res),
      errorCode: res.errorCode,
      reason: res.errorMessage,
    };
  }
  return {
    ok: true,
    item: rawItem,
    returnedStock: returned ?? 0,
  };
}

export async function hubRemoveFishShopItem(
  hubUrl: string,
  token: string,
  shopId: string,
  itemId: string,
  idempotencyKey?: string,
  timeoutMs = 4000,
): Promise<{
  ok: boolean;
  uncertain?: boolean;
  errorCode?: string;
  returnedStock?: number;
  itemName?: string;
  itemKind?: string;
  quality?: string;
  unitPrice?: number;
  meta?: Record<string, unknown>;
  reason?: string;
}> {
  const res = await hubRequest<any>(
    hubUrl,
    `/v1/shops/${encodeURIComponent(shopId)}/items/${encodeURIComponent(itemId)}`,
    {
      method: 'DELETE',
      token,
      ...(idempotencyKey ? { headers: { 'Idempotency-Key': idempotencyKey } } : {}),
      timeoutMs,
    },
  );
  if (!res.ok || !res.data || res.data.id !== itemId
    || !isValidStock(res.data.returnedStock) || res.data.returnedStock > 99
    || (res.data.returnedStock > 0 && (!res.data.itemName || !res.data.itemKind || !res.data.quality
      || !res.data.meta || typeof res.data.meta !== 'object' || Array.isArray(res.data.meta)))) {
    return {
      ok: false,
      uncertain: isUncertainHubFailure(res),
      errorCode: res.errorCode,
      reason: res.errorMessage,
    };
  }
  return {
    ok: true,
    returnedStock: res.data.returnedStock,
    itemName: typeof res.data.itemName === 'string' ? res.data.itemName : undefined,
    itemKind: typeof res.data.itemKind === 'string' ? res.data.itemKind : undefined,
    quality: typeof res.data.quality === 'string' ? res.data.quality : undefined,
    unitPrice: typeof res.data.unitPrice === 'number' ? res.data.unitPrice : undefined,
    meta: res.data.meta && typeof res.data.meta === 'object' ? res.data.meta : undefined,
  };
}

export async function hubUpdateFishShopItemPrice(
  hubUrl: string,
  token: string,
  shopId: string,
  itemId: string,
  unitPrice: number,
  timeoutMs = 5000,
): Promise<{
  ok: boolean;
  unsupported?: boolean;
  uncertain?: boolean;
  errorCode?: string;
  previousUnitPrice?: number;
  unitPrice?: number;
  itemName?: string;
  reason?: string;
}> {
  const res = await hubRequest<any>(
    hubUrl,
    `/v1/shops/${encodeURIComponent(shopId)}/items/${encodeURIComponent(itemId)}`,
    { method: 'PATCH', token, body: { unitPrice }, timeoutMs },
  );
  // 旧服没有这条路由时 Hono 返回裸 404（JSON 解析失败 -> errorCode=HTTP_404）。
  // 绝不回退到 POST：POST 是上架/补货语义，会按请求体覆盖 stock，可能冲掉并发买家的扣减。
  if (res.status === 404 && (!res.errorCode || res.errorCode === 'HTTP_404')) {
    return {
      ok: false,
      unsupported: true,
      errorCode: res.errorCode,
      reason: '当前总服暂不支持在线调价，请升级 Hub 或下架重挂符合当前业态的现货。其他品类的旧货下架后不能重挂，现备不退成本和精力。',
    };
  }
  if (!res.ok || !res.data) {
    return {
      ok: false,
      uncertain: isUncertainHubFailure(res),
      errorCode: res.errorCode,
      reason: res.errorMessage,
    };
  }
  return {
    ok: true,
    previousUnitPrice: Number(res.data.previousUnitPrice ?? 0),
    unitPrice: Number(res.data.unitPrice ?? unitPrice),
    itemName: typeof res.data.itemName === 'string' ? res.data.itemName : undefined,
  };
}

export async function hubListFishShops(
  hubUrl: string,
  token: string,
  opts?: { townId?: string; mine?: boolean; scope?: 'all' | 'town'; limit?: number; offset?: number; strictMine?: boolean; signal?: AbortSignal; etag?: string },
  timeoutMs = 4500,
): Promise<{
  ok: boolean;
  notModified?: boolean;
  etag?: string;
  shops: HubFishShop[];
  total?: number;
  scope?: string;
  towns?: Array<{ townId: string; townName: string; count: number }>;
  reason?: string;
  errorCode?: string;
  incomplete?: boolean;
}> {
  const qs = new URLSearchParams();
  if (opts?.townId) qs.set('townId', opts.townId);
  if (opts?.mine) qs.set('mine', '1');
  if (opts?.scope) qs.set('scope', opts.scope);
  if (opts?.limit !== undefined) qs.set('limit', String(opts.limit));
  if (opts?.offset !== undefined) qs.set('offset', String(opts.offset));
  const qStr = qs.toString() ? `?${qs.toString()}` : '';
  const headers: Record<string, string> | undefined = opts?.etag
    ? { 'if-none-match': opts.etag }
    : undefined;
  const res = await hubRequest<{
    shops: HubFishShop[];
    total?: number;
    scope?: string;
    towns?: unknown[];
  }>(hubUrl, `/v1/shops${qStr}`, { token, headers, timeoutMs, strictEnvelope: opts?.strictMine, signal: opts?.signal });
  if (res.ok && res.notModified) {
    return { ok: true, notModified: true, etag: res.etag ?? opts?.etag, shops: [] };
  }
  if (!res.ok || !res.data) return { ok: false, shops: [], reason: res.errorMessage, errorCode: res.errorCode };
  /* 畸形 shops 绝不能静默吞成空数组——那会把「查询残缺」伪装成「没有货品」，误导招贴拒扣判断。 */
  /* 先验证原始必需数组与每行必需字段；items 缺失/null 绝不当空列表成功（单 40 验收阻塞 1）。 */
  const validShop = (s: any): boolean => Boolean(
    s && typeof s === 'object'
    && typeof s.id === 'string' && s.id.length > 0
    && typeof s.ownerPetId === 'string' && s.ownerPetId.length > 0
    && typeof s.status === 'string'
    && Array.isArray(s.items)
    && s.items.every((it: any) => Boolean(
      it && typeof it === 'object'
      && typeof it.id === 'string' && it.id.length > 0
      && typeof it.itemName === 'string'
      /* 原始数值严验：stock:null 不得 Number(null)=0 混过去。 */
      && isValidAmount(it.unitPrice)
      && isValidStock(it.stock),
    )),
  );
  if (!Array.isArray(res.data.shops) || res.data.shops.some((s) => !validShop(s))
    || (opts?.strictMine && (!opts.mine || (res.data.scope !== undefined && res.data.scope !== 'mine')
      || (res.data.total !== undefined && res.data.total !== res.data.shops.length)))) {
    return { ok: false, incomplete: true, shops: [], reason: 'INVALID_SHOPS_PAYLOAD' };
  }
  const towns = Array.isArray(res.data.towns)
    ? res.data.towns
      .filter((t): t is Record<string, unknown> => Boolean(t && typeof t === 'object' && typeof (t as Record<string, unknown>).townId === 'string'))
      .map((t) => ({
        townId: String(t.townId),
        townName: typeof t.townName === 'string' && t.townName ? t.townName : String(t.townId),
        count: Math.max(0, Math.floor(Number(t.count) || 0)),
      }))
    : [];
  return {
    ok: true,
    etag: res.etag,
    shops: res.data.shops,
    total: Number.isFinite(Number(res.data.total)) ? Number(res.data.total) : res.data.shops.length,
    scope: typeof res.data.scope === 'string' ? res.data.scope : (opts?.scope ?? (opts?.mine ? 'mine' : 'town')),
    towns,
  };
}

/** 迁居后自愈对齐自家小店所在城邦（POST /v1/shops/sync-town；幂等，不动歇业状态与库存）。 */
export async function hubSyncFishShopTown(
  hubUrl: string,
  token: string,
  timeoutMs = 4000,
): Promise<{
  ok: boolean;
  moved?: boolean;
  hasShop?: boolean;
  townId?: string;
  townName?: string;
  shopId?: string | null;
  previousTownId?: string | null;
  reason?: string;
  errorCode?: string;
}> {
  const res = await hubRequest<{
    moved?: boolean;
    hasShop?: boolean;
    townId?: string;
    townName?: string;
    shopId?: string | null;
    previousTownId?: string | null;
  }>(hubUrl, '/v1/shops/sync-town', { method: 'POST', token, body: {}, timeoutMs });
  if (!res.ok || !res.data) return { ok: false, reason: res.errorMessage, errorCode: res.errorCode };
  return {
    ok: true,
    moved: Boolean(res.data.moved),
    hasShop: res.data.hasShop !== false,
    ...(res.data.townId ? { townId: res.data.townId } : {}),
    ...(res.data.townName ? { townName: res.data.townName } : {}),
    shopId: res.data.shopId ?? null,
    previousTownId: res.data.previousTownId ?? null,
  };
}

export async function hubVisitFishShop(
  hubUrl: string,
  token: string,
  shopId: string,
  payload: { itemId: string; qty: number; idempotencyKey: string; couponId?: string; mayorQuote?: MayorQuote; lookupOnly?: boolean },
  timeoutMs = 5000,
): Promise<{ ok: boolean; uncertain?: boolean; errorCode?: string; reason?: string; receipt?: HubShopVisitReceipt }> {
  const q = payload.mayorQuote;
  if (q && (!validMayorQuote(q) || q.targetKind !== 'shop_item' || q.targetId !== payload.itemId || q.qty !== payload.qty
    || q.benefit !== 'rebate' || payload.couponId)) return {ok:false,uncertain:true,reason:'优惠订单有冲突，原单保留。'};
  const res = q && payload.lookupOnly ? await hubMayorReceipt(hubUrl,token,q,payload.idempotencyKey)
    : await hubRequest<HubShopVisitReceipt>(
    hubUrl,
    `/v1/shops/${encodeURIComponent(shopId)}/visit`+(q ? '-mayor' : ''),
    {
      method: 'POST',
      ...(q ? {strictEnvelope:true,redirect:'error' as const} : {}),
      token,
      headers: { 'Idempotency-Key': payload.idempotencyKey },
      body: { itemId: payload.itemId, qty: payload.qty, ...(q ? {mayorQuote:q,atHome:true} : {}), ...(payload.couponId ? { couponId: payload.couponId } : {}) },
      timeoutMs,
    },
  );
  if (!res.ok || !res.data) {
    return {
      ok: false,
      uncertain: isUncertainHubFailure(res) || !!q && res.status === 404,
      errorCode: res.errorCode,
      reason: q ? mayorRefusal(res.errorCode,res.rebateLimitReason) : res.errorMessage,
    };
  }
  if ((q && !mayorReceiptMatches(q,res.data)) || res.data.shopId !== shopId || res.data.itemId !== payload.itemId || res.data.qty !== payload.qty) {
    return { ok: false, uncertain: true, errorCode: 'ORDER_MISMATCH', reason: '进店消费回执与请求不符，请核对原单。' };
  }
  // 前置最小单位校验：空白 orderId、totalWhale<=0、非原生有限余额一律拦截。
  // 异常一律 uncertain: true，保留原 ledger.purchase（含幂等键），不发货不入仓不落账。
  const d = res.data as unknown as Record<string, unknown>;
  const orderIdOk = typeof d.orderId === 'string' && d.orderId.trim().length > 0;
  const totalCents = toCents(d.totalWhale);
  const balanceOk = d.buyerWhaleBalance === undefined || isNativeFinite(d.buyerWhaleBalance);
  if (!orderIdOk || totalCents === null || totalCents <= 0 || !balanceOk) {
    return { ok: false, uncertain: true, errorCode: 'ORDER_MISMATCH', reason: '进店消费回执字段异常，已保留原单待核对，未发货未落账。' };
  }
  return { ok: true, receipt: res.data };
}

export interface HubAdCampaign {
  whaleBalance?: number;
  id: string;
  adId?: string;
  townId: string;
  scope: string;
  tier: string;
  marketWindowKey?: string;
  targetKind: 'listing' | 'shop_item';
  targetId: string;
  sellerPetId?: string;
  sellerName?: string;
  itemTemplateId?: string;
  itemName: string;
  quality: string;
  qualityLabel?: string;
  slogan: string;
  sloganAttribution?: string;
  currency: string;
  feePaid: number;
  coveredStock: number;
  coveredCap?: number;
  adCoveredSoldTotal?: number;
  initialListPrice?: number;
  refPrice: number | null;
  currentUnitPrice?: number;
  currentStock?: number;
  markup?: number | null;
  markupPct?: number | null;
  guideVerified?: boolean;
  itemKind?: string | null;
  sameTrackListings?: number;
  adDecay?: number;
  priceWillingness?: number;
  freshnessMultiplier?: number;
  effectiveMultiplier?: number;
  circuitBroken?: boolean;
  meltdown?: boolean;
  remainingMs?: number;
  expiresAt: string;
  createdAt?: string;
  stats?: Record<string, unknown>;
}

export interface HubAdCoupon {
  id: string;
  couponId?: string;
  townId: string;
  targetKind: 'listing' | 'shop_item';
  stallOrShopId: string;
  sourceAdId: string;
  discountRate: number;
  maxEligibleMarkup: number;
  dateKey: string;
  grantedAt: string;
  expiresAt: string;
}

export interface HubAdBoard {
  capabilities?: { streetAds?: boolean; couponRedeem?: boolean; adCurrency?: string };
  townId?: string | null;
  serverTime?: string;
  ads: HubAdCampaign[];
  coupons: HubAdCoupon[];
}

export async function hubGetAdBoard(
  hubUrl: string,
  token: string,
  opts?: { townId?: string; timeoutMs?: number },
): Promise<{ ok: boolean; board?: HubAdBoard; status?: number; errorCode?: string; reason?: string; missingRoute?: boolean }> {
  const qs = opts?.townId ? `?town_id=${encodeURIComponent(opts.townId)}` : '';
  const res = await hubRequest<HubAdBoard>(hubUrl, `/v1/ads/board${qs}`, {
    token,
    timeoutMs: opts?.timeoutMs ?? 4500,
  });
  if (!res.ok || !res.data) {
    return {
      ok: false,
      status: res.status,
      errorCode: res.errorCode,
      reason: res.errorMessage,
      missingRoute: res.status === 404,
    };
  }
  const d = res.data;
  return {
    ok: true,
    board: {
      capabilities: d.capabilities && typeof d.capabilities === 'object'
        ? {
          streetAds: d.capabilities.streetAds === true,
          couponRedeem: d.capabilities.couponRedeem === true,
          ...(typeof d.capabilities.adCurrency === 'string' ? { adCurrency: d.capabilities.adCurrency } : {}),
        }
        : undefined,
      townId: d.townId ?? null,
      serverTime: typeof d.serverTime === 'string' ? d.serverTime : undefined,
      ads: Array.isArray(d.ads) ? d.ads : [],
      coupons: Array.isArray(d.coupons) ? d.coupons : [],
    },
  };
}

export async function hubCreateAdCampaign(
  hubUrl: string,
  token: string,
  payload: {
    clientRequestId: string;
    targetKind: 'listing' | 'shop_item';
    targetId: string;
    tier: 'chalkboard' | 'headline_local' | 'headline_global';
    mayorQuote?: MayorQuote;
    slogan: string;
    townId?: string;
  },
  timeoutMs = 6000,
): Promise<{
  ok: boolean;
  campaign?: HubAdCampaign;
  status?: number;
  uncertain?: boolean;
  errorCode?: string;
  reason?: string;
}> {
  const q = payload.mayorQuote;
  if (q && (!validMayorQuote(q) || q.targetId !== payload.targetId || q.targetKind !== payload.targetKind || q.townId !== payload.townId
    || payload.tier !== 'chalkboard' || q.benefit === 'rebate')) return {ok:false,uncertain:true,reason:'招贴报价不符。'};
  const res = await hubRequest<HubAdCampaign>(hubUrl, q ? '/v1/ads/campaigns-mayor' : '/v1/ads/campaigns', {
    method: 'POST',
    ...(q ? {strictEnvelope:true,redirect:'error' as const} : {}),
    token,
    body: {
      ...(q ? {mayorQuote:q,atHome:true} : {}),
      clientRequestId: payload.clientRequestId,
      targetKind: payload.targetKind,
      targetId: payload.targetId,
      tier: payload.tier,
      slogan: payload.slogan,
      ...(payload.townId ? { townId: payload.townId } : {}),
    },
    timeoutMs,
  });
  if (!res.ok || !res.data) {
    const st = Number(res.status ?? 0);
    const code = String(res.errorCode ?? '');
    // 明确业务 4xx（参数/无权限/冷却/席位/幂等冲突/余额不足）释放冻结；
    // 超时/网络/5xx/401/429/403 鉴权类结果不确定，保留原键待终态对账。
    const auth403 = st === 403 && (code === '' || code === 'ACCOUNT_BANNED' || code === 'RENAME_REQUIRED' || code === 'FORBIDDEN');
    const uncertain = !st || (st >= 200 && st < 300) || st >= 500 || st === 408 || st === 401 || st === 429
      || auth403 || code === 'RATE_LIMITED' || code === 'TIMEOUT' || code === 'NETWORK_ERROR';
    return {
      ok: false,
      status: res.status,
      errorCode: res.errorCode,
      reason: q ? mayorRefusal(code,undefined,'ad') : res.errorMessage || '投招贴没成功。',
      uncertain: uncertain || !!q && st === 404,
    };
  }
  const d = res.data;
  if ((q && !mayorReceiptMatches(q,d)) || typeof d.id !== 'string' || !d.id.trim()) {
    return { ok: false, uncertain: true, errorCode: 'AD_RECEIPT_MISMATCH', reason: '投招贴回执缺少编号，已保留原单待对账。' };
  }
  return { ok: true, campaign: d };
}

export async function hubCancelAdRequest(
  hubUrl: string,
  token: string,
  clientRequestId: string,
  timeoutMs = 4500,
): Promise<{
  ok: boolean;
  status?: 'committed' | 'cancelled';
  ad?: HubAdCampaign;
  campaign?: HubAdCampaign;
  statusCode?: number;
  errorCode?: string;
  reason?: string;
  missingRoute?: boolean;
}> {
  const res = await hubRequest<{ status?: string; ad?: HubAdCampaign; campaign?: HubAdCampaign }>(
    hubUrl,
    `/v1/ads/requests/${encodeURIComponent(clientRequestId)}/cancel`,
    { method: 'POST', token, body: {}, timeoutMs },
  );
  if (!res.ok || !res.data) {
    return {
      ok: false,
      statusCode: res.status,
      errorCode: res.errorCode,
      reason: res.errorMessage,
      missingRoute: res.status === 404,
    };
  }
  const st = res.data.status === 'committed' || res.data.status === 'cancelled' ? res.data.status : undefined;
  if (!st) return { ok: false, statusCode: res.status, errorCode: 'AD_RECEIPT_MISMATCH', reason: '终态对账回执缺少 status。' };
  return {
    ok: true,
    status: st,
    ...(res.data.ad ? { ad: res.data.ad } : {}),
    ...(res.data.campaign ? { campaign: res.data.campaign } : {}),
  };
}

export async function hubAdTaste(
  hubUrl: string,
  token: string,
  payload: { targetKind: 'listing' | 'shop_item'; targetId: string },
  timeoutMs = 5000,
): Promise<{
  ok: boolean;
  result?: {
    id: string;
    targetKind: 'listing' | 'shop_item';
    targetId: string;
    stallId?: string;
    sellerPetId?: string;
    townId?: string;
    itemName: string;
    quality: string;
    qualityLabel?: string;
    satietyGain: number;
    cozyGain?: number;
    energyDelta?: number;
    effects?: { satiety?: number; cozy?: number; energy?: number };
    dayKey?: string;
    dailyCount?: number;
    remainingDaily?: number;
    cooldownHours?: number;
    createdAt?: string;
  };
  status?: number;
  uncertain?: boolean;
  errorCode?: string;
  reason?: string;
}> {
  const res = await hubRequest<any>(hubUrl, '/v1/ads/taste', {
    method: 'POST',
    token,
    body: { targetKind: payload.targetKind, targetId: payload.targetId },
    timeoutMs,
  });
  if (!res.ok || !res.data) {
    return {
      ok: false,
      status: res.status,
      errorCode: res.errorCode,
      reason: res.errorMessage || '试吃没成功。',
      uncertain: isUncertainHubFailure(res),
    };
  }
  return { ok: true, result: res.data };
}

export async function hubClaimAdCoupon(
  hubUrl: string,
  token: string,
  payload: { fromAdId: string },
  timeoutMs = 5000,
): Promise<{
  ok: boolean;
  coupon?: HubAdCoupon;
  status?: number;
  uncertain?: boolean;
  errorCode?: string;
  reason?: string;
}> {
  const res = await hubRequest<HubAdCoupon>(hubUrl, '/v1/ads/coupons/claim', {
    method: 'POST',
    token,
    body: { fromAdId: payload.fromAdId },
    timeoutMs,
  });
  if (!res.ok || !res.data) {
    return {
      ok: false,
      status: res.status,
      errorCode: res.errorCode,
      reason: res.errorMessage || '领熟客条没成功。',
      uncertain: isUncertainHubFailure(res),
    };
  }
  return { ok: true, coupon: res.data };
}

export async function hubSettleFishShopNpc(
  hubUrl: string,
  token: string,
  shopId: string,
  opts?: { penetrationOverride?: number; idempotencyKey?: string },
  timeoutMs = 5000,
): Promise<{
  ok: boolean;
  data?: {
    shopId: string;
    penetration: number;
    fillRate: number;
    settledCount: number;
    cashPaidWhale: number;
    sellerWhaleBalance: number;
    starRating: number;
    starExp: number;
    reviewNote: string;
  };
  reason?: string;
}> {
  const res = await hubRequest<any>(
    hubUrl,
    `/v1/shops/${encodeURIComponent(shopId)}/npc-settle`,
    {
      method: 'POST',
      token,
      ...(opts?.idempotencyKey ? { headers: { 'Idempotency-Key': opts.idempotencyKey } } : {}),
      body: opts?.penetrationOverride !== undefined ? { penetrationOverride: opts.penetrationOverride } : {},
      timeoutMs,
    },
  );
  if (!res.ok || !res.data) return { ok: false, reason: res.errorMessage };
  return { ok: true, data: res.data };
}

export interface HubFishShopGig {
  id: string;
  shopId: string;
  shopName: string;
  shopType: string;
  shopTypeName: string;
  ownerPetId: string;
  ownerName: string;
  townId: string;
  mode: 'self' | 'recruit';
  genre: string;
  theme: string;
  minMusicLevel: number;
  feeWhale: number;
  revShareBps: number;
  ticketPrice: number;
  seatCount: number;
  remainingSeats: number;
  performerPetId?: string | null;
  performerName?: string;
  performerSkill?: number;
  ticketItemId?: string | null;
  status: 'recruiting' | 'scheduled' | 'completed' | 'cancelled' | string;
  createdAt?: string;
}

export async function hubListShopGigs(
  hubUrl: string,
  token: string,
  opts?: { townId?: string; shopId?: string },
  timeoutMs = 4500,
): Promise<{ ok: boolean; gigs: HubFishShopGig[]; reason?: string }> {
  const qs = new URLSearchParams();
  if (opts?.townId) qs.set('townId', opts.townId);
  if (opts?.shopId) qs.set('shopId', opts.shopId);
  const qStr = qs.toString() ? `?${qs.toString()}` : '';
  const res = await hubRequest<{ gigs: HubFishShopGig[] }>(hubUrl, `/v1/shops/gigs${qStr}`, { token, timeoutMs });
  if (!res.ok || !res.data) return { ok: false, gigs: [], reason: res.errorMessage };
  return { ok: true, gigs: Array.isArray(res.data.gigs) ? res.data.gigs : [] };
}

export async function hubCreateShopGig(
  hubUrl: string,
  token: string,
  shopId: string,
  payload: {
    mode: 'self' | 'recruit';
    genre?: string;
    theme: string;
    minMusicLevel?: number;
    feeWhale?: number;
    revShareBps?: number;
    ticketPrice?: number;
    seatCount?: number;
    performerSkill?: number;
  },
  idempotencyKey?: string,
  timeoutMs = 5000,
): Promise<{ ok: boolean; gig?: HubFishShopGig & { ticketName?: string; quality?: string }; reason?: string; uncertain?: boolean }> {
  const res = await hubRequest<any>(
    hubUrl,
    `/v1/shops/${encodeURIComponent(shopId)}/gigs`,
    {
      method: 'POST',
      token,
      ...(idempotencyKey ? { headers: { 'Idempotency-Key': idempotencyKey } } : {}),
      body: payload,
      timeoutMs,
    },
  );
  if (!res.ok || !res.data) {
    return { ok: false, reason: res.errorMessage, uncertain: isUncertainHubFailure(res) };
  }
  return { ok: true, gig: res.data };
}

export async function hubAcceptShopGig(
  hubUrl: string,
  token: string,
  gigId: string,
  payload: { performerSkill: number },
  idempotencyKey?: string,
  timeoutMs = 5000,
): Promise<{
  ok: boolean;
  data?: HubFishShopGig & { feeReceivedWhale?: number; ticketName?: string; quality?: string; performerWhaleBalance?: number };
  reason?: string;
  uncertain?: boolean;
}> {
  const res = await hubRequest<any>(
    hubUrl,
    `/v1/shops/gigs/${encodeURIComponent(gigId)}/accept`,
    {
      method: 'POST',
      token,
      ...(idempotencyKey ? { headers: { 'Idempotency-Key': idempotencyKey } } : {}),
      body: payload,
      timeoutMs,
    },
  );
  if (!res.ok || !res.data) {
    return { ok: false, reason: res.errorMessage, uncertain: isUncertainHubFailure(res) };
  }
  return { ok: true, data: res.data };
}

export async function hubCancelShopGig(
  hubUrl: string,
  token: string,
  gigId: string,
  timeoutMs = 4500,
): Promise<{ ok: boolean; refundedWhale?: number; reason?: string }> {
  const res = await hubRequest<{ id: string; status: string; refundedWhale: number }>(
    hubUrl,
    `/v1/shops/gigs/${encodeURIComponent(gigId)}/cancel`,
    { method: 'POST', token, body: {}, timeoutMs },
  );
  if (!res.ok || !res.data) return { ok: false, reason: res.errorMessage };
  return { ok: true, refundedWhale: Number(res.data.refundedWhale ?? 0) };
}

// ============================================================================
// 同城串门双边送达（唯一退款凭证：锁内 cancelled 墓碑终态）
// ============================================================================

export interface HubVisitGiftPayload {
  name: string;
  qty: number;
  kind?: string;
}

export interface HubVisitCommitData {
  status: 'committed';
  visitId: string;
  replayed?: boolean;
  hostPetId: string | null;
  townId: string;
  hostStreet: string;
}

export interface HubVisitCancelData {
  status: 'committed' | 'cancelled';
  visitId?: string;
  hostPetId?: string | null;
  townId?: string;
  hostStreet?: string;
}

export interface HubVisitUnclaimed {
  visitId: string;
  visitorPetId: string;
  townId: string;
  visitorStreet: string;
  hostStreet: string;
  note: string;
  gift: HubVisitGiftPayload | null;
  createdAt: string;
}

/** 全城精确姓名查重（非 includes 模糊匹配，不受 30 条分页截断）。 */
export async function hubGetResidentsExact(
  hubUrl: string,
  token: string,
  townId: string,
  exactName: string,
  timeoutMs = 10_000,
): Promise<{ ok: boolean; exactTotal: number; exactResidents: HubResident[]; reason?: string }> {
  const q = new URLSearchParams({ exact_name: exactName });
  const res = await hubRequest<{ exactTotal?: number; exactResidents?: HubResident[] }>(
    hubUrl,
    `/v1/towns/${encodeURIComponent(townId)}/residents?${q.toString()}`,
    { token, timeoutMs },
  );
  if (!res.ok || !res.data) return { ok: false, exactTotal: 0, exactResidents: [], reason: res.errorMessage };
  return {
    ok: true,
    exactTotal: Math.max(0, Math.round(Number(res.data.exactTotal) || 0)),
    exactResidents: Array.isArray(res.data.exactResidents) ? res.data.exactResidents : [],
  };
}

/** 按 petId 精确查本城居民（同城、30 天活跃、非 banned，不受 30 条分页截断）。 */
export async function hubGetResidentByPetId(
  hubUrl: string,
  token: string,
  townId: string,
  petId: string,
  timeoutMs = 10_000,
): Promise<{ ok: boolean; resident: HubResident | null; reason?: string; errorCode?: string }> {
  const q = new URLSearchParams({ pet_id: petId });
  const res = await hubRequest<{ exactPetId?: string; exactPetResidents?: HubResident[] }>(
    hubUrl,
    `/v1/towns/${encodeURIComponent(townId)}/residents?${q.toString()}`,
    { token, timeoutMs },
  );
  if (!res.ok || !res.data) {
    return { ok: false, resident: null, reason: res.errorMessage, errorCode: res.errorCode };
  }
  // 旧版 Hub 忽略 pet_id 且不返回 exactPetResidents：按未找到安全降级，绝不误放行。
  const list = Array.isArray(res.data.exactPetResidents) ? res.data.exactPetResidents : [];
  const resident = list.find((r) => r && r.petId === petId) ?? null;
  return { ok: true, resident };
}

/** 提交串门；同 clientVisitId 由服务端 FOR UPDATE 行锁幂等。 */
export function hubPostVisit(
  hubUrl: string,
  token: string,
  payload: {
    clientVisitId: string;
    targetPetId: string;
    townId: string;
    visitorStreet?: string;
    note?: string;
    gift?: HubVisitGiftPayload | null;
  },
  timeoutMs = 8_000,
): Promise<HubRequestResult<HubVisitCommitData>> {
  return hubRequest<HubVisitCommitData>(
    hubUrl,
    '/v1/social/visits',
    {
      method: 'POST',
      token,
      headers: { 'Idempotency-Key': payload.clientVisitId },
      body: {
        clientVisitId: payload.clientVisitId,
        targetPetId: payload.targetPetId,
        townId: payload.townId,
        visitorStreet: payload.visitorStreet ?? '',
        note: payload.note ?? '',
        gift: payload.gift ?? null,
      },
      timeoutMs,
    },
  );
}

/** 唯一可退款凭证：服务端在同一把锁下持久化 cancelled 墓碑。 */
export function hubCancelVisit(
  hubUrl: string,
  token: string,
  clientVisitId: string,
  timeoutMs = 8_000,
): Promise<HubRequestResult<HubVisitCancelData>> {
  return hubRequest<HubVisitCancelData>(
    hubUrl,
    `/v1/social/visits/${encodeURIComponent(clientVisitId)}/cancel`,
    { method: 'POST', token, headers: { 'Idempotency-Key': `cancel:${clientVisitId}` }, body: {}, timeoutMs },
  );
}

/** 超 200 条旧事件核验服务端真实领取状态。 */
export function hubGetVisit(
  hubUrl: string,
  token: string,
  visitId: string,
  timeoutMs = 5_000,
): Promise<HubRequestResult<{
  found: boolean;
  status: string | null;
  claimed: boolean;
  claimedAt: string | null;
  visit: unknown;
}>> {
  return hubRequest(hubUrl, `/v1/social/visits/${encodeURIComponent(visitId)}`, { token, timeoutMs });
}

/** 离线补领：不受 inbox_events 14 天过期限制。 */
export async function hubListUnclaimedVisits(
  hubUrl: string,
  token: string,
  timeoutMs = 8_000,
): Promise<HubRequestResult<{ visits?: HubVisitUnclaimed[] }> & { visits: HubVisitUnclaimed[] }> {
  const res = await hubRequest<{ visits?: HubVisitUnclaimed[] }>(
    hubUrl,
    '/v1/social/visits/unclaimed',
    { token, timeoutMs },
  );
  // 保留 status / errorCode 供三态门控识别「旧服无路由 404」，同时兼容 .data.visits 与 .visits 两种取法。
  return {
    ...res,
    visits: Array.isArray(res.data?.visits) ? res.data.visits : [],
  };
}

/** 领取礼物；alreadyClaimed 区分首次领取与幂等重放。 */
export function hubClaimVisit(
  hubUrl: string,
  token: string,
  visitId: string,
  timeoutMs = 5_000,
): Promise<HubRequestResult<{ claimed: boolean; alreadyClaimed: boolean }>> {
  return hubRequest<{ claimed: boolean; alreadyClaimed: boolean }>(
    hubUrl,
    `/v1/social/visits/${encodeURIComponent(visitId)}/claim`,
    { method: 'POST', token, headers: { 'Idempotency-Key': `claim:${visitId}` }, body: {}, timeoutMs },
  );
}

// ---------- P3 本体异步接龙式联机聚会（严格对齐 llfe @ 3fe4cc3:src/routes/party.ts） ----------

export interface HubPartyGuestItem {
  guestId?: string;
  guestPetId: string;
  displayName: string;
  townId: string;
  giftName: string;
  giftValue: number;
  giftKind: string;
  newbieExempt: boolean;
  note: string;
  eggType: string;
  eggResult: Record<string, unknown>;
  joinedAt: string | null;
}

export function partyRequestKey(pet: string, op: 'host' | 'join', intent: object,
  nonce = 'lp2-' + Date.now() + '-' + randomBytes(6).toString('hex')): string {
  return nonce + '-' + createHash('sha256').update(JSON.stringify([pet, op, nonce, intent])).digest('hex');
}

/** 只读查单与显式封单分开。旧服、查无、身份或原单内容不符均不能当成已撤销。 */
export async function hubPartyReceipt(auth: HubAuthRecord, operation: 'host' | 'join', key: string,
  intent: object, close: boolean) {
  const v2 = /^lp2-\d{13}-[a-f0-9]{12}-[a-f0-9]{64}$/.test(key);
  if (v2 ? partyRequestKey(auth.petId, operation, intent, key.slice(0, -65)) !== key
    : close || operation !== 'host' || !key.startsWith('pty-host-' + auth.petId + '-')) return;
  const res = await hubRequest<{
    petId: string; operation: string; key: string; state: string; party?: HubPartyItem;
  }>(auth.hubUrl, close ? '/v1/party/close-request' : '/v1/party/receipt?operation=' + operation, {
    token: auth.token, strictEnvelope: true, redirect: 'manual',
    headers: { 'Idempotency-Key': key, 'Cache-Control': 'no-store' },
    ...(close ? { method: 'POST', body: { operation, intent } } : {}),
  });
  const r = res.data;
  if (!res.ok || r?.key !== key || r.petId !== auth.petId || r.operation !== operation) return;
  if (r.state === 'closed' && v2 && !r.party) return 'closed';
  if (r.state === 'committed' && r.party?.partyId && ['open','cancelled','settled'].includes(r.party.status)) return r.party;
}

export interface HubPartyItem {
  partyId: string;
  hostPetId: string;
  hostName?: string;
  hostAvatarTag?: string;
  townId: string;
  townName?: string;
  scope: 'same_town' | 'global';
  theme: string;
  festivalId: string;
  note: string;
  maxGuests: number;
  guestCount: number;
  remainingSeats: number;
  status: 'open' | 'settled' | 'cancelled';
  hostFeeOwn: number;
  summary: Record<string, unknown>;
  expiresAt: string | null;
  settledAt: string | null;
  createdAt: string | null;
  updatedAt: string | null;
  guests: HubPartyGuestItem[];
  role?: 'host' | 'guest';
  replayed?: boolean;
  canEarlySettle?: boolean;
  canCancel?: boolean;
  blocksActions?: boolean;
}

export interface HubPartyJoinResult {
  replayed: boolean;
  partyId: string;
  guestId: string;
  guestCount: number;
  maxGuests: number;
  partyStatus: 'open' | 'settled' | 'cancelled';
  settled: boolean;
  eggType: string;
  eggResult: Record<string, unknown>;
  summary: Record<string, unknown> | null;
}

export interface HubPartyCancelResult {
  hostPetId?: string;
  hostFeeOwn?: number;
  partyId: string;
  status: 'cancelled';
  refundAllowed: boolean;
  replayed: boolean;
}

export interface HubPartySettleResult {
  partyId: string;
  status: 'settled';
  summary: Record<string, unknown>;
  replayed: boolean;
}

/** 发起异步联机聚会（POST /v1/party/host，写接口必带 Idempotency-Key）。 */
export function hubPartyHost(
  hubUrl: string,
  token: string,
  payload: {
    scope?: 'same_town' | 'global';
    theme: string;
    festivalId?: string;
    note?: string;
    maxGuests?: number;
    hostFeeOwn?: number;
  },
  idempotencyKey: string,
  timeoutMs = 8_000,
): Promise<HubRequestResult<HubPartyItem>> {
  return hubRequest<HubPartyItem>(hubUrl, '/v1/party/host', {
    method: 'POST', strictEnvelope: true, redirect: 'manual',
    token,
    headers: { 'Idempotency-Key': idempotencyKey },
    body: {
      scope: payload.scope ?? 'same_town',
      theme: payload.theme,
      festivalId: payload.festivalId ?? '',
      note: payload.note ?? '',
      maxGuests: payload.maxGuests ?? 3,
      hostFeeOwn: payload.hostFeeOwn ?? 30,
    },
    timeoutMs,
  });
}

/** 查询公共聚会池（GET /v1/party/pool）。 */
export function hubPartyPool(
  hubUrl: string,
  token: string,
  opts: { scope?: 'same_town' | 'global' | 'all'; limit?: number } = {},
  timeoutMs = 8_000,
): Promise<HubRequestResult<{ parties: HubPartyItem[] }>> {
  const q = new URLSearchParams();
  if (opts.scope) q.set('scope', opts.scope);
  if (opts.limit !== undefined) q.set('limit', String(opts.limit));
  const qs = q.toString();
  return hubRequest<{ parties: HubPartyItem[] }>(
    hubUrl,
    `/v1/party/pool${qs ? `?${qs}` : ''}`,
    { token, timeoutMs },
  );
}

/** 携礼赴约并抽取单次原子民俗彩蛋（POST /v1/party/join，写接口必带 Idempotency-Key）。 */
export function hubPartyJoin(
  hubUrl: string,
  token: string,
  payload: {
    partyId: string;
    giftName?: string;
    giftValue?: number;
    giftKind?: string;
    newbieExempt?: boolean;
    note?: string;
  },
  idempotencyKey: string,
  timeoutMs = 8_000,
): Promise<HubRequestResult<HubPartyJoinResult>> {
  return hubRequest<HubPartyJoinResult>(hubUrl, '/v1/party/join', {
    method: 'POST', strictEnvelope: true, redirect: 'manual',
    token,
    headers: { 'Idempotency-Key': idempotencyKey },
    body: {
      partyId: payload.partyId,
      giftName: payload.giftName ?? '',
      giftValue: payload.giftValue ?? 0,
      giftKind: payload.giftKind ?? '',
      newbieExempt: Boolean(payload.newbieExempt),
      note: payload.note ?? '',
    },
    timeoutMs,
  });
}

/** 查询本人开放中与近 7 天聚会纪要（GET /v1/party/status）。 */
export function hubPartyStatus(
  hubUrl: string,
  token: string,
  timeoutMs = 8_000,
): Promise<HubRequestResult<{
  activeHosted: HubPartyItem | null;
  openParties: HubPartyItem[];
  recentParties: HubPartyItem[];
}>> {
  return hubRequest(hubUrl, '/v1/party/status', { token, timeoutMs });
}

/** 提前开席（POST /v1/party/settle，至少 1 位街坊入席，写接口必带 Idempotency-Key）。 */
export function hubPartySettle(
  hubUrl: string,
  token: string,
  partyId: string,
  idempotencyKey: string,
  timeoutMs = 8_000,
): Promise<HubRequestResult<HubPartySettleResult>> {
  return hubRequest<HubPartySettleResult>(hubUrl, '/v1/party/settle', {
    method: 'POST', strictEnvelope: true, redirect: 'manual',
    token,
    headers: { 'Idempotency-Key': idempotencyKey },
    body: { partyId },
    timeoutMs,
  });
}

/** 取消无人赴约的开放聚会（POST /v1/party/cancel，写接口必带 Idempotency-Key）。 */
export function hubPartyCancel(
  hubUrl: string,
  token: string,
  partyId: string,
  idempotencyKey: string,
  timeoutMs = 8_000,
): Promise<HubRequestResult<HubPartyCancelResult>> {
  return hubRequest<HubPartyCancelResult>(hubUrl, '/v1/party/cancel', {
    method: 'POST', strictEnvelope: true, redirect: 'manual',
    token,
    headers: { 'Idempotency-Key': idempotencyKey },
    body: { partyId },
    timeoutMs,
  });
}
