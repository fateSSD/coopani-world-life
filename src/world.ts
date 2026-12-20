import { closeSync, existsSync, ftruncateSync, mkdirSync, openSync, readdirSync, readFileSync, renameSync, rmSync, statSync, unlinkSync, writeFileSync, writeSync } from 'node:fs';
import { spawn } from 'node:child_process';
import { createHash, randomUUID } from 'node:crypto';
import { extname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { VersionCheck } from './version-check.ts';
import { LifeDiaryStore } from './diary.ts';
import {
  ImageLibrary, LIBRARY_CATEGORIES, LIBRARY_CATEGORY_LABEL,
  OUTFIT_SLOTS, OUTFIT_SLOT_LABEL, normalizeOutfitSlot, SEED_CHARACTER_APPEARANCE,
  type LibraryCategory, type LibraryEntry, type LibraryEntryOrigin, type LibrarySettings,
} from './library.ts';
import {
  adoptLifeImageKey, presetDefaults, resolveImageBackend, resolveLifeImageKey,
  type LifeImageBackend, type SecretPorts,
} from './image-backend.ts';
import {
  cropPngBottom, isNoWatermarkLifeBackend, probeComfyNegativeNode, shootLifePhotoCloud, shootLifePhotoComfy, shouldCropLifeWatermark, WATERMARK_CROP_RATIO,
} from './photo-gen.ts';
import { LifePhotoBook, type LifePhotoRecord, type LifePhotoPromptMeta } from './photo-book.ts';
import {
  ImagePromptCenter, centerErrorText,
  type CenterBackendCaps, type CenterCompileResult, type CenterLoadedSnapshot, type CenterReferencePolicy,
} from './image-prompt-center/index.ts';
import {
  addDiaryLine, bankStatusText, barometerCard, barometerExactRates, dailyBulletin, dayOf, deliveredWindow, enqueuePendingWhaleLedger, mondayKey, purchasedWindow,
  queueReceipts, validBank, whaleListPrice, windowSlots, windowText, type BankInfo, type BankStatus, type MarketCurrency, type PendingShopRemove, type PendingShopRestock, type ShopRestockRollbackDish, type ShopRestockRollbackPantry, type ShopRestockRollbackWorkOutput, type WindowPick, type WindowScene,
} from './whale.ts';
import { previewEffect } from './item-effects.ts';
import { marketQuality, marketName, findJobOutputByItemName, type JobOutputNameHit, type OutputQualityId, streetWindowOf } from './town-life.ts';
import {
  compileLifePhotoPrompt, defaultLifeModuleDocument, LOCKED_CORE_IDS, LIFE_PROMPT_MODULES_AUTHOR,
  lifeModuleRevision, LifePromptModuleService, SCENE_KEYS, validateLifeModuleDocument,
  type LifeModuleSceneContext, type PromptModuleDocument,
} from './prompt-modules.ts';
import { buildUiSnapshotV2 } from './ui-v2.ts';
import type {
  Logger, ToolDef, World, WorldHost, WorldWebUiDecl, WorldLamp, TriggerMode, EventTag, EventEnvelope, StoragePart,
} from 'cortico/core/types.ts';
import {
  LIFE_ID, clampWeatherTimeoutMs, lifeConfigGroups, normHubUrl, normWeatherUrl, parseTownUrls,
  type ExternalWeatherOverride, type LifeConfigSection, type WeatherMode, type WeatherSky,
} from './config.ts';
import {
  ACTS, CRITICAL, DECAY_PER_HOUR, FITNESS_MAX, HOME_TIER_COST, HOME_TIER_LABEL, HOME_TIER_RELIEF, KNOWLEDGE_MAX, LOW, MAX_PENDING, MAX_PLEDGES, NON_OCCUPYING_ACTS,
  PENDING_BLOCK_LABEL, PENDING_TTL_DAYS, StateStore, VITAL_LABEL, SKILL_DOMAIN_LABEL, TRAIN_COURSES, EQUIP_CATALOG,
  FERTILIZER_CATALOG, findFertilizer, applyFertilizePlot,
  HOME_FARM_SLOTS, LEASE_PLOT_COUNT, LEASE_MONTHLY_RENT, LEASE_SIGNUP_FEE, SEEDS, STALL_CATEGORY_LABEL, STALL_RULES_GUIDE,
  STALL_BOOTH_TIERS, activeStallBooth, applyRentStallBooth, delistStallRecord,
  VISIT_DAILY_LIMIT, VISIT_DURATION_MINUTES, applyVisitNeighbor,
  FEED_CATALOG, findSpecialFeed, applySpecialFeedPen,
  ANIMAL_GROUP_LABEL, HOME_RANCH_SLOTS, RANCH_LEASE_SLOTS, RANCH_SIGNUP_FEE, RANCH_MONTHLY_RENT, ANIMALS, HELPER_PLANS, NEIGHBOR_ERRAND_TTL_HOURS,
  RECIPES, WORKBENCH_RECIPES,
  EQUIP_MAINTAIN, equipMaintainName, CITY_SPECIALTIES, specialtiesForCity, normalizeCityName,
  advance, applyAct, applyMove, applyStreetMove, applySpend, applySwitchJob, applyWork, applyCert, applyRenewCert, applyLearn, applyGift, asleepRefusal, busyRefusal, freshState, isAsleep, isBusy, isCruiseJourney, isThemeCruiseJourney, isRiverCruiseJourney, isScenicTrainJourney, isCampervanJourney,
  applyMaintainEquip, applyBuySpecialty, applyUseSpecialty,
  applyPlaceTravelDisplay, applyRemoveTravelDisplay, travelDisplaySlotInfo, collectedSouvenirCatalogIds, resolveCatalogId,
  applyBuyHomeItem, applyPlaceHomeItem, applyEnrollCourse, applyAttendCourse, applyAllocateKnowledge, applyRhythmPrefer,
  beginFarmChore, choreSummary, applyPlant, applyWater, applyHarvest, applyRentFarm, applyUnrentFarm, farmPlotView, addPantryItem, consumePantry, peekPantryUnitCost, pantryCount, evaluateStallPlan, findStallSingleQuality, isOutputQualityId, qualityRank, calcProfit20SellUnitPrice, solarTermOf,
  inferIngredientId, consumeCookedDish, cookedDishCount,
  applyRentRanch, applyUnrentRanch, applyBuyAnimal, applyFeedAnimal, applyCollectRanch, applyHarvestRanch, ranchPenView,
  countPendingFarmWork, calcNeighborErrandQuote, parseErrandMinutes, recordPostedNeighborErrand,
  applyNeighborErrandCompleted, refundExpiredErrand, applyHireHelper, applyUnhireHelper,
  findRecipe, findExactRecipe, evaluateAllRecipes, applyCookRecipe, applyEatCookedDish, applyMealAllocate, buildCareerOverview,
  calcBatchListingEnergy, computeEffectivePassives, applyActiveItemBuff,
  findWorkbenchRecipe, findExactWorkbenchRecipe, evaluateAllWorkbenchRecipes, applyWorkbenchCraft,
  applyUseWorkOutput, resolveWorkOutputEffect, addWorkOutputEntry, enrichWorkOutputForUi, OUTPUT_QUALITY_META, formatEffectSummary, ITEM_BUFF_SLOT_LABEL, itemBuffSlotDisplayLabel, MAIN_MEAL_SLOT, MAX_ACTIVE_ITEM_BUFFS, WORKBENCH_STATION_LABEL,
  applyMainMealEffectOnEat,
  FISH_SHOP_TYPES, FISH_SHOP_SIZE_TIERS, SHOP_GIG_GENRES, findFishShopType, sanitizeShopName, normalizeServerShopQuality,
  applyShopVisitEffects, buildMyShopSummary, describeShopItemEffect, isDrinkWorkbenchRecipe,
  syncDlcEstateToggle,
  defaultDlcEstateState,
  isDlcEstateFrozen,
  computeCoreProficiencyLevel,
  CUISINES, DLC_CUISINE_RECIPES, RESPEC_CUISINE_COST,
  applyRespecCuisine, applySelectCuisine, buildCuisineBrowseIndex, buildCuisineCategorySummary,
  findCuisine, getActiveRecipePool,
  PUBLIC_RANCH_SLOT_ID,
  applyDismissDlcStaff, applyDlcLease, applyDlcUnlease, applyHireDlcStaff,
  applySellPantryToNpc, applyTreatAnimal, checkNpcSalesLimit, getActiveDlcLease, getManagedDlcLease, getNpcSalesQuota,
  quoteNpcRawBuyback, recordNpcRawSale,
  isProduceItemName, resolveCanonicalStallCategory,
  clampRentMult, effectiveHomeMonthly, normalizeMoodBonus,
  jobGate, localDateKey, nextHomeTier, noteVisit, quoteMove, readyGoals,
  isHouseboundSick, sickRefusal, formatSickTextForScene, applyUserCare, skillPayMultiplier, SICK_REST_IDS,
  DEFAULT_DAILY_GIFT_CAP, LOAN_PRODUCTS, LOAN_RESERVE_CASH,
  activeLoansTotalDue, applyBorrowLoan, applyRepayLoan, applyUserCashGift,
  availableCredit, computeCreditLimit, garnishOverdueFromIncome, hasOverdueLoan, loanRemaining, loanSummary,
  recentVisits, remember, dropWant, snapshot, streetDecayFactor, SLEEP_ENERGY_PER_HOUR,
  appendLedger, readLedger, fullMarketPrices, weatherOf,
  refundPendingStallPostReservation,
  HOME_DECOR_CATALOG, HOME_GLOBAL_CAPS, computeHomePassiveBonuses, findHomeDecorItem,
  COURSE_CATALOG, KNOWLEDGE_DOMAINS, KNOWLEDGE_DOMAIN_LABEL, KNOWLEDGE_DOMAIN_CHOICES_TEXT, resolveKnowledgeDomain, addKnowledgeProgress,
  type AdvanceResult, type CourseTier, type HelperMode, type HomeTier, type ItemUseMode, type KnowledgeDomain, type LifeState, type PendingAdPost, type PendingBlock, type PendingNotice, type PendingStallPost, type RecipeDef, type Snapshot, type VitalKey, type SkillDomain, type StallCategory, type StallReturnItem, type WeatherInfo, type WorkbenchRecipeDef,
} from './state.ts';
import {
  AD_DURATION_HOURS,
  AD_SEAT_LIMITS,
  TASTE_DAILY_LIMIT,
  adCoveredCap,
  computeMarkup,
  consignmentAdSummary,
  sanitizeAdSlogan,
  settleConsignmentStallsNpc,
  shanghaiDayKey,
  type AdTargetKind,
  type AdTier,
  type ConsignmentStall,
  type PaidAdTier,
} from './street-ads.ts';
import { pendingCraftRefusal } from './farm.ts';
import { CERTS, JOBS, certOf, certPrepScore, jobAllowedAt, findJob, partitionAndSortJobs, formatJobEligibilityList } from './jobs.ts';
import {
  BUILTIN_TOWN, DAYPART_LABEL, clockGapHours, dayPartOfHour, herNow, herLocalMoment, herLocalClockOf, journeyTzOffsetMin, readJourney, readSpendRequests, readTown, fetchExternalWeather, fetchAmapWeather, fetchOpenMeteoWeather,
  readPendingRequests, archivePendingRequest, archivePendingFailed, fetchTownStalls, buyTownStall, joinTown, readMeetUid,
  pickTownStreet, postTownStall, cancelTownStall, fetchTownDeals, ackTownDeals, findStreetProfile, formatStreetMods, normStallEffects, resolveStallEffects, defaultStallEffects, isNonEdibleStallCategory, formatStallEffects,
  type JourneyView, type TownView, type TownStall, type TownDeal, type StreetMods, type StallEffects, type HerLocalMoment,
} from './bridge.ts';
import {
  creditWallet, debitWallet, formatWalletBrief, reconcileExternalCashMutation, resolveStayRefundSplit, resolveWalletRefund, round2, souvenirTripAllowanceRemaining,
  buildNightShares, planBoundRefund, applyNightShareRefundAllocation,
  type WalletAccount,
} from './wallet.ts';
import {
  PET_BREEDS, PET_MAX_COUNT, PET_BOARDING_MAX_DAYS, PET_TOYS,
  adoptPet, renamePet, feedPet, petCompanion, buyPetToy,
  settlePetBoarding, resumePetTracking, formatPetStatus, isPetStrictHome,
  type PetSettlementEvent,
} from './home-pets.ts';
import { listArtifacts, readArtifact } from './artifacts.ts';
import {
  appendLedgerV2, appendLedgerV2Strict, buildLedgerView, readLedgerV2, summarizeLedger, type LedgerRange,
  appendWhaleLedger, readWhaleLedger, summarizeWhaleLedger,
  type WhaleLedgerRecord,
} from './ledger.ts';
import {
  archiveMissingModReferences,
  fetchWorkshopCatalog,
  getMergedCities,
  getMergedFurniture,
  getMergedJobs,
  getMergedRecipes,
  getMergedSpecialties,
  installFromWorkshopCatalog,
  installWorkshopZip,
  loadWorkshopCatalog,
  modCityToTownView,
  PERSONAL_NOTEBOOK_MOD_ID,
  readWorkshopPhotoDataUrl,
  reconcileWorkshopCityFallback,
  savePersonalNotebookRecipe,
  toggleWorkshopPack,
  uninstallWorkshopPack,
  type ModCustomRecipeRaw,
  type WorkshopCatalog,
} from './workshop.ts';
import { buildRhythmUiSnapshot, type ActivityBiasTag, type RhythmMode } from './rhythm.ts';
import { computeTotalMood, moodDominantLabel } from './mood-facets.ts';
import { HOME_ROOM_LABEL, HOME_SLOT_LABEL, normHomeDecor, type HomeRoomId } from './home-decor.ts';
import { pushNotice } from './notice-board.ts';
import { cityTagOf } from './city-tags.ts';
import {
  hubRequest, ensureHubAuth, readHubAuth, syncHubDisplayName, onHubAuthFailure, hubGetMe, hubListTowns, hubGetTown, hubJoinTown, hubGetResidents, hubPutExtProfile,
  hubGetCatalogSnapshot, hubListListings, hubListMyStalls, hubCreateListing, hubCancelListing, hubCancelListingRequest, hubSettleWhaleBuybacks, hubTradeListing, resetHubMineCapability,
  hubListOrders, hubSettleOrders, hubListErrands, hubCreateErrand, hubClaimErrand, hubCancelErrand,
  hubSyncInbox, hubAckInbox, hubListRelations, hubSetRelation, hubOpenDirectConversation,
  hubListConversations, hubListCompanions, hubGetMessages, hubSendMessage, hubMarkConversationRead,
  hubUpsertFishShop, hubSetFishShopStatus, hubUpsertFishShopItem, hubRemoveFishShopItem, hubUpdateFishShopItemPrice,
  hubListFishShops, hubVisitFishShop, hubSettleFishShopNpc,
  hubListShopGigs, hubCreateShopGig, hubAcceptShopGig, hubCancelShopGig,
  isUncertainHubFailure,
  type HubAuthRecord, type HubAuthFailureEvent, type HubCatalogItem, type HubCatalogJob, type HubConversation,
  type HubFishShop, type HubFishShopGig, type HubResident, type HubTownMeta, type HubTownSummary,
  hubGetResidentsExact, hubPostVisit, hubCancelVisit, hubGetVisit, hubClaimVisit, hubListUnclaimedVisits,
  hubGetAdBoard, hubCreateAdCampaign, hubCancelAdRequest, hubAdTaste, hubClaimAdCoupon,
  type HubAdBoard, type HubAdCampaign, type HubAdCoupon,
  type HubVisitGiftPayload,
} from './hub-client.ts';
import type { DlcShopState } from './dlc-estate.ts';
import {
  prepareHubVisit, sendHubVisitOnce, driveHubVisitOutbox, abortHubVisit,
  receiveHubVisitGift, syncUnclaimedHubVisits,
  type HubVisitHttp,
} from './hub-visits.ts';

interface HubReadFailureLike {
  ok?: boolean;
  errorCode?: string;
  reason?: string;
  attempts?: number;
}

/** 把 Hub 只读失败如实写成人话（区分超时/网络失败，并标明实际重试次数，绝不混同为「没有」）。 */
function describeHubReadFailure(label: string, res: HubReadFailureLike): string {
  const attempts = Math.max(1, Number(res.attempts ?? 1) || 1);
  const retried = attempts - 1;
  const retryNote = retried > 0 ? `（已重试 ${retried} 次）` : '';
  if (res.errorCode === 'TIMEOUT') return `${label}查询超时${retryNote}`;
  if (res.errorCode === 'ABORTED') return `${label}查询已取消${retryNote}`;
  const detail = res.reason ? `：${res.reason}` : '';
  return `${label}查询失败${retryNote}${detail}`;
}

/**
 * 自己的提示词模板，按本文件位置定位。
 *
 * ⚠ **绝对不能用 `ctx.packageDir`** —— 那是 bot 的代码包目录，不是扩展目录。
 * 拿它拼必然 ENOENT，而后框架重建系统前缀时会 `readFileSync` 这个路径且不吞错，
 * 结果是「World 进了挂载表但 slotted 没置上」，之后每次激活都报「工具撞名」，
 * 扩展永远起不来 —— 看起来完全不像路径问题。
 */
const ENV_PROMPT_FILE = fileURLToPath(new URL('../ENV_PROMPT.md', import.meta.url));

/**
 * 行商清仓专用快照：严格过滤禁售赠品（nonResellable），按 itemId||name 聚合可售数量，
 * 附 quoteNpcRawBuyback 六折报价。NPC 绝不能卖不可售赠品。
 */
function buildNpcSellablePantry(pantry: readonly { itemId?: string; name: string; qty: number; unitCost?: number; nonResellable?: boolean; quality?: 'common' | 'good' | 'fine' | 'exquisite'; qualityLabel?: string }[] | undefined) {
  const map = new Map<string, { itemId?: string; name: string; qty: number; unitCost: number; quality?: 'common' | 'good' | 'fine' | 'exquisite'; qualityLabel?: string }>();
  for (const p of pantry ?? []) {
    if (!(p.qty > 0) || p.nonResellable) continue;
    const key = `${String(p.itemId || p.name)}|${p.quality ?? ''}`;
    const prev = map.get(key);
    if (prev) {
      prev.qty += p.qty;
      prev.unitCost = Math.max(prev.unitCost, Number(p.unitCost) || 0);
    } else {
      map.set(key, {
        itemId: p.itemId || undefined,
        name: p.name,
        qty: p.qty,
        unitCost: Number(p.unitCost) || 0,
        ...(p.quality ? { quality: p.quality, qualityLabel: p.qualityLabel ?? OUTPUT_QUALITY_META[p.quality].label } : {}),
      });
    }
  }
  return Array.from(map.values())
    .sort((a, b) => qualityRank(a.quality) - qualityRank(b.quality))
    .map((row) => ({
      itemId: row.itemId,
      name: row.name,
      qty: row.qty,
      unitCost: row.unitCost,
      ...(row.quality ? { quality: row.quality, qualityLabel: row.qualityLabel } : {}),
      quote: quoteNpcRawBuyback(row, row.qty),
    }));
}

let cachedSponsorQrDataUrl: string | null | undefined;
function readSponsorQrDataUrl(): string | null {
  if (cachedSponsorQrDataUrl !== undefined) return cachedSponsorQrDataUrl;
  try {
    const p = fileURLToPath(new URL('../assets/sponsor-alipay.jpg', import.meta.url));
    if (!existsSync(p)) return null;
    const b64 = readFileSync(p).toString('base64');
    cachedSponsorQrDataUrl = `data:image/jpeg;base64,${b64}`;
    return cachedSponsorQrDataUrl;
  } catch {
    return null;
  }
}

function fmtHm(isoOrMs?: string | number | Date | null, j?: JourneyView): string {
  if (isoOrMs === undefined || isoOrMs === null || isoOrMs === '') return '--:--';
  const ms = isoOrMs instanceof Date
    ? isoOrMs.getTime()
    : (typeof isoOrMs === 'number' ? isoOrMs : Date.parse(String(isoOrMs)));
  if (!Number.isFinite(ms)) return '--:--';
  if (j) return herLocalClockOf(j, ms);
  const d = new Date(ms);
  return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
}

function splitExpenseLedgerFields(
  total: number,
  ownPaid?: number,
  allowancePaid?: number,
): { account: WalletAccount; ownDelta: number; allowanceDelta: number } {
  const own = Math.max(0, round2(Number(ownPaid) || 0));
  const allow = Math.max(0, round2(Number(allowancePaid) || 0));
  if (own > 0 && allow > 0) {
    return { account: 'mixed', ownDelta: -own, allowanceDelta: -allow };
  }
  if (allow > 0) {
    return { account: 'allowance', ownDelta: 0, allowanceDelta: -allow };
  }
  return { account: 'own', ownDelta: -round2(total), allowanceDelta: 0 };
}

export interface LifeWorldOptions {
  cfg: LifeConfigSection;
  dataDir: string;
  botName: string;
  /** 可选宿主密钥读取器（由 definition.ts 传入 ctx.secret，持久读取 .env 密钥）。 */
  secret?: (name: string) => string | undefined;
  /** 可选密钥读写端口（支持将配置页填写的密钥迁移保存至 .env 并置空配置）。 */
  keys?: { read?: (name: string) => string; write?: (name: string, value: string) => void };
  /** 可选配置持久化回调（仅用于密钥迁移后清配置项与面板配置保存）。 */
  persist?: (patch: Record<string, unknown>) => void;
  /** 可选时钟注入（供测试固定白昼窗口）。 */
  now?: () => Date;
  /** 可选熬夜掷骰 RNG 注入（供测试确定性验证概率分流）。 */
  rnd?: () => number;
}

type CrossedLevel = 'crossed' | 'critical' | 'bottomed';

/** 隐藏 World 可能只入队不 render；只给这段排队期设租约，render 后的在途事件不按时间回收。 */
const DAY_WORK_QUEUE_LEASE_MS = 60_000;
/** 单 93 ④：娱乐/社交低值复查的最小间隔与每日上限（有限频跟进，不刷屏）。 */
const LEISURE_FOLLOWUP_MIN_MS = 2 * 3_600_000;
const LEISURE_FOLLOWUP_DAILY_MAX = 2;

interface DeliveryAttempt {
  id: string;
  generation: number;
  kind: 'notice' | 'crossed' | 'day' | 'goal' | 'farm' | 'market' | 'leisure';
  marketKey?: string;
  delivered?: () => void;
  acceptedAt: number;
  cursor?: number;
  noticeId?: string;
  nagKey?: string;
  /** 合并低值提醒（娱乐+社交一次送达）：一组独立额度键与严重级别。 */
  nagKeys?: string[];
  vitalEntries?: Array<{ vital: VitalKey; level: CrossedLevel }>;
  vital?: VitalKey;
  level?: CrossedLevel;
  date?: string;
  renderedAt?: number;
  legacy?: boolean;
}

/**
 * 版本号。envPrompt 里露出来，报障时第一个要确认的数，现在也上到面板表头。
 *
 * **从 `package.json` 读，不在这儿写死。** 原来这里是 `const VERSION = '0.9.1'`，
 * 和 `package.json` 各存一份 —— 2026-11-15 升到 0.10.0 时差点只改了一处，
 * 那会变成「npm 上是新的、面板上写旧的」，报障时两边对着一个假数字讨论。
 *
 * 读不到就 `0.0.0`：版本号错一个总比扩展起不来好。
 */
function readVersion(): string {
  try {
    const p = fileURLToPath(new URL('../package.json', import.meta.url));
    return String(JSON.parse(readFileSync(p, 'utf8')).version || '0.0.0');
  } catch {
    return '0.0.0';
  }
}
const VERSION = readVersion();

/** 人话的时长：「3 分钟」「2 小时」。灯上的 hint 用，不要写 180000 毫秒。 */
function fmtSpan(ms: number): string {
  const sec = Math.round(ms / 1000);
  if (sec < 90) return `${sec} 秒`;
  const min = Math.round(sec / 60);
  if (min < 90) return `${min} 分钟`;
  return `${(min / 60).toFixed(1)} 小时`;
}

/** 回滚也走临时文件 + rename；所有恢复错误都返回给调用方，绝不静默吞掉。 */
function restoreFiles(entries: readonly { file: string; bytes: Buffer | null }[]): unknown[] {
  const errors: unknown[] = [];
  for (const { file, bytes } of entries) {
    const tmp = `${file}.rollback-${process.pid}`;
    try {
      if (bytes === null) {
        if (existsSync(file)) unlinkSync(file);
      } else {
        try {
          writeFileSync(tmp, bytes);
          renameSync(tmp, file);
        } finally {
          if (existsSync(tmp)) unlinkSync(tmp);
        }
      }
    } catch (e) {
      errors.push(e);
    }
  }
  return errors;
}

function throwRollback(original: unknown, rollbackErrors: readonly unknown[]): never {
  if (rollbackErrors.length) {
    throw new AggregateError([original, ...rollbackErrors], '操作失败，且回滚未完整恢复；内存已还原，请检查磁盘权限或文件占用');
  }
  throw original;
}

/** 统一全角括号、冒号、空格与外层引号/书名号，避免大模型或手输标点差异导致鱼市街匹配失效。 */
function normalizeTownText(raw: string): string {
  let s = String(raw || '').trim()
    .replace(/\u3000/g, ' ')
    .replace(/（/g, '(')
    .replace(/）/g, ')')
    .replace(/：/g, ':')
    .replace(/\s+/g, ' ')
    .trim();
  for (let i = 0; i < 3; i += 1) {
    const stripped = s.replace(/^[`"'「『【《]+/, '').replace(/[`"'」』】》]+$/, '').trim();
    if (stripped === s) break;
    s = stripped;
  }
  return s;
}

/** 剥除 `id:` / `编号:` 等展示前缀与外层包裹括号，还原裸编号或裸名称。 */
function stripStallIdPrefix(raw: string): string {
  let s = normalizeTownText(raw);
  if ((s.startsWith('(') && s.endsWith(')')) || (s.startsWith('[') && s.endsWith(']'))) {
    const inner = s.slice(1, -1).trim();
    if (
      /^(?:邻里)?(?:委托|摊位|单号|编号)?\s*(?:stall_?id|errand_?id|id|编号)\s*[:=#]?/i.test(inner)
      || /^[a-f0-9]{6,}$/i.test(inner)
      || /^(?:lst|err)_[a-z0-9]{4,}$/i.test(inner)
    ) {
      s = inner;
    }
  }
  s = s.replace(/^(?:邻里)?(?:委托|摊位|单号|编号)?\s*(?:stall_?id|errand_?id|id|编号)\s*[:=#]?\s*/i, '').trim();
  return normalizeTownText(s);
}

/** 判断入参是否明显指向远程鱼市街编号或邻里委托（此类输入未命中绝不可落回本地早市）。 */
function looksLikeRemoteOrErrandPick(raw: string): boolean {
  const s = normalizeTownText(raw);
  if (!s) return false;
  if (/(?:lst|err)_[a-z0-9]{4,}/i.test(s)) return true;
  if (/[a-f0-9]{8,}/i.test(s)) return true;
  if (/^[a-f0-9]{6,}$/i.test(stripStallIdPrefix(s))) return true;
  if (/^\s*(?:邻里)?(?:委托|摊位|单号|编号)?\s*(?:stall_?id|errand_?id|id|编号)\s*[:=#]/i.test(s)) return true;
  if (/农牧代管|邻里委托|代管委托|委托单|接单|委托编号|最短|最快/.test(s)) return true;
  return false;
}

/** 按裸 ID、内嵌 Hub/16-hex ID、短前缀、归一化标题与委托快捷意图匹配鱼市街在架条目。 */
function matchTownStall(
  stalls: readonly TownStall[],
  rawPick: string,
  opts: { errandsOnly?: boolean; isMyErrand?: (id: string) => boolean } = {},
): { match: TownStall | null; ambiguous?: TownStall[] } {
  const pool = opts.errandsOnly ? stalls.filter((s) => s.kind === 'errand') : [...stalls];
  if (!pool.length) return { match: null };
  const isMine = opts.isMyErrand ?? (() => false);
  const preferNonMine = (list: readonly TownStall[]): TownStall[] => {
    const nonMine = list.filter((s) => s.kind !== 'errand' || !isMine(s.id));
    return nonMine.length ? nonMine : [...list];
  };

  const cleaned = stripStallIdPrefix(rawPick);
  const lower = cleaned.toLowerCase();

  // P1：精确匹配 id（忽略大小写）
  if (lower) {
    const p1 = pool.filter((s) => s.id.toLowerCase() === lower);
    if (p1.length === 1) return { match: p1[0] };
    if (p1.length > 1) return { match: preferNonMine(p1)[0] };
  }

  // P2：从入参任意位置提取 Hub ID (lst_/err_...) 或 16 位 hex ID
  const embeddedIds = normalizeTownText(rawPick).match(/(?<![a-z0-9])(?:(?:lst|err)_[a-z0-9]{12,32}|[a-f0-9]{16})(?![a-z0-9])/gi) ?? [];
  if (embeddedIds.length) {
    const p2: TownStall[] = [];
    for (const h of embeddedIds) {
      const hl = h.toLowerCase();
      for (const st of pool) {
        if (st.id.toLowerCase() === hl && !p2.some((x) => x.id === st.id)) p2.push(st);
      }
    }
    if (p2.length === 1) return { match: p2[0] };
    if (p2.length > 1) return { match: null, ambiguous: p2 };
  }

  // P3：短前缀唯一匹配（支持 6-15 hex 或 lst_/err_ 前缀）
  if (/^(?:(?:lst|err)_[a-z0-9]{4,31}|[a-f0-9]{6,15})$/i.test(cleaned)) {
    const p3 = pool.filter((s) => s.id.toLowerCase().startsWith(lower));
    if (p3.length === 1) return { match: p3[0] };
    if (p3.length > 1) return { match: null, ambiguous: p3 };
  }

  // P4：归一化名称匹配（兼容全半角括号与空格差异）
  const normClean = normalizeTownText(cleaned);
  if (normClean) {
    const p4 = pool.filter((s) => normalizeTownText(s.item) === normClean);
    if (p4.length) return { match: preferNonMine(p4)[0] };
  }

  // P5：委托快捷匹配（最短/最快，或雇主名/标题片段唯一命中）
  const errands = pool.filter((s) => s.kind === 'errand');
  if (errands.length && (opts.errandsOnly || looksLikeRemoteOrErrandPick(rawPick))) {
    const nonMineErrands = preferNonMine(errands);
    if (/最短|最快/.test(normClean)) {
      const sorted = [...nonMineErrands].sort(
        (a, b) => (a.estMinutes ?? parseErrandMinutes(a.item)) - (b.estMinutes ?? parseErrandMinutes(b.item)),
      );
      return { match: sorted[0] ?? null };
    }
    if (normClean.length >= 2) {
      const byHint = nonMineErrands.filter((s) => {
        const normItem = normalizeTownText(s.item);
        const normSeller = normalizeTownText(s.seller);
        return (
          normItem.includes(normClean)
          || normClean.includes(normItem)
          || (normSeller.length >= 2 && (normSeller === normClean || normClean.includes(normSeller)))
        );
      });
      if (byHint.length === 1) return { match: byHint[0] };
      if (byHint.length > 1) return { match: null, ambiguous: byHint };
    }
  }

  return { match: null };
}

/**
 * 把「她的当地钟面读数」构造成一个 Date：宿主用 getHours()/getDay()/getMonth() 等
 * 墙钟取值函数读它时，得到的就是目的地当地读数（仅供 streetWindowOf/solarTermOf
 * 这类只认 Date 且按本机墙钟取值的旧函数复用）。它不是真实 UTC 瞬间，不能拿去存时间戳。
 */
function herWallClockDate(hm: HerLocalMoment): Date {
  const [y, m, d] = hm.dateKey.split('-').map(Number);
  const wallUtc = Date.UTC(y, m - 1, d, hm.hour, hm.minute, 0);
  let ms = wallUtc;
  for (let i = 0; i < 3; i++) {
    const hostOff = -new Date(ms).getTimezoneOffset();
    const next = wallUtc - hostOff * 60_000;
    if (next === ms) break;
    ms = next;
  }
  return new Date(ms);
}

/** 单 34：公开快照 profile 摘要（botName/homeCity/traits，各字段≤40、序列化总长≤200）。 */
export function buildLifeProfile(botName: string, homeCity: string, traitsRaw: readonly unknown[]): { botName?: string; homeCity?: string; traits?: string[] } | undefined {
  const clean = (v: unknown, max: number): string => (typeof v === 'string' ? v.replace(/\s+/g, ' ').trim().slice(0, max) : '');
  const bot = clean(botName, 40);
  const home = clean(homeCity, 40);
  const traits: string[] = [];
  for (const raw of traitsRaw) {
    if (traits.length >= 6) break;
    const t = clean(raw, 40);
    if (!t || traits.includes(t)) continue;
    const cand = { ...(bot ? { botName: bot } : {}), ...(home ? { homeCity: home } : {}), traits: [...traits, t] };
    if (JSON.stringify(cand).length > 200) break;
    traits.push(t);
  }
  const profile: { botName?: string; homeCity?: string; traits?: string[] } = {
    ...(bot ? { botName: bot } : {}),
    ...(home ? { homeCity: home } : {}),
    ...(traits.length ? { traits } : {}),
  };
  if (JSON.stringify(profile).length > 200) return undefined;
  return Object.keys(profile).length ? profile : undefined;
}

/** 单 34：公开快照 thoughts（≤3 条、单条≤80、序列化总长≤200；来自 goals/habits/watches 与最近 tellable）。 */
export function buildLifeThoughts(state: {
  goals?: readonly { what?: string; done?: boolean }[];
  habits?: readonly { what?: string }[];
  watches?: readonly { what?: string }[];
  tellable?: readonly { text?: string }[];
}): string[] {
  const out: string[] = [];
  const push = (raw: string): void => {
    if (out.length >= 3) return;
    const t = String(raw || '').replace(/\s+/g, ' ').trim().slice(0, 80);
    if (!t || out.includes(t)) return;
    const cand = [...out, t];
    if (JSON.stringify(cand).length > 200) return;
    out.push(t);
  };
  const goal = (state.goals ?? []).find((g) => g && !g.done && typeof g.what === 'string' && g.what.trim());
  if (goal?.what) push(`目标：${goal.what}`);
  const habit = (state.habits ?? []).find((h) => h && typeof h.what === 'string' && h.what.trim());
  if (habit?.what) push(`常态：${habit.what}`);
  const watch = (state.watches ?? []).find((w) => w && typeof w.what === 'string' && w.what.trim());
  if (watch?.what) push(`在留意：${watch.what}`);
  for (let i = (state.tellable ?? []).length - 1; i >= 0; i--) {
    const t = state.tellable![i];
    if (t && typeof t.text === 'string' && t.text.trim()) {
      if (out.length < 3) push(t.text);
      break;
    }
  }
  return out;
}

export class LifeWorld implements World {
  readonly id = LIFE_ID;
  private host: WorldHost | null = null;
  private log: Logger | null = null;
  private timer: ReturnType<typeof setInterval> | null = null;
  private readonly opts: LifeWorldOptions;
  private readonly store: StateStore;
  private readonly diary: LifeDiaryStore;
  public readonly library: ImageLibrary;
  public readonly photoBook: LifePhotoBook;
  public readonly promptModules: LifePromptModuleService;
  /** 生图提示词中心（IPC/1）消费者：只读发布包 + 本 World 的 LKG。 */
  public readonly imagePromptCenter: ImagePromptCenter;
  private photoShooting = false;
  private photoGeneration = 1;
  private runtimeImageKey: string | null = null;
  private lastPhotoDir: string | null = null;
  private state: LifeState;
  private journey: JourneyView;
  private town: TownView = { ...BUILTIN_TOWN };
  private workshopCatCache: { sig: string; cat: WorkshopCatalog; cachedAtMs: number } | null = null;
  private readonly photoViewCooldown = new Map<string, number>();

  constructor(opts: LifeWorldOptions) {
    this.opts = opts;
    this.store = new StateStore(opts.dataDir);
    this.diary = new LifeDiaryStore(opts.dataDir);
    this.library = new ImageLibrary(opts.dataDir, opts.cfg?.libraryDir ?? '');
    this.photoBook = new LifePhotoBook(opts.dataDir, opts.cfg?.photoDir ?? '');
    this.promptModules = new LifePromptModuleService(opts.dataDir);
    this.migrateLegacyIdentityToLibrary();
    this.imagePromptCenter = new ImagePromptCenter({
      dataDir: opts.dataDir,
      world: 'life',
      worldVersion: VERSION,
      log: { warn: (msg: string) => this.log?.warn(msg), info: (msg: string) => this.log?.info(msg) },
    });
    /*
     * 版本检查（2026-11-15，照 journey 那套搬过来的）。
     *
     * 面板要「立刻能画」，所以 `state()` 只读缓存，网络那一半异步跑。
     * 查不到就显示「不知道」，不显示「已是最新」—— 两回事。
     */
    this.versionCheck = new VersionCheck({ dataDir: opts.dataDir, current: VERSION });
    const { state, recovered } = this.store.load(this.now());
    this.state = state;
    this.refreshPendingAwayMs(this.now());
    this.journey = readJourney(opts.dataDir);
    /*
     * `recovered` 要说出来。三种结果对用户的意义完全不同：
     *   ok   —— 正常
     *   bak  —— 主文件坏了，退回了上一份。**她可能少过了一两天**，得知道
     *   fresh—— 从零开始。新装是正常的，但重装/换机会走到这里
     * 不说的话，前两种都会表现成「她怎么什么都不记得了」。
     */
    this.recovered = recovered;
  }

  private readonly recovered: 'ok' | 'bak' | 'fresh';
  private identityMigrationWarn = '';

  /**
   * 老档 identity 形象一次性迁移到素材库人物条目（构造阶段 `library`/`promptModules` 就绪后同步执行）。
   * - 源：已保存 life-prompt-modules.json 中自定义 identity 模块、被改过的三条 builtin identity、cfg.imageCast；
   * - 目标：library.matchCharacter(botName) → characters/big-fish → 默认 big-fish 种子；
   * - 一次性标记 life-identity-migration.json：存在即跳过；全部暂存 tmp 成功后再依次 rename，失败不写标记并回滚。
   */
  private migrateLegacyIdentityToLibrary(): void {
    const dataDir = this.opts.dataDir;
    const markerPath = join(dataDir, 'life-identity-migration.json');
    if (existsSync(markerPath)) return;
    const defaultDoc = defaultLifeModuleDocument();
    const lockedIds = new Set<string>(LOCKED_CORE_IDS);
    const defaultPromptById = new Map(
      defaultDoc.modules.filter((m) => lockedIds.has(m.id)).map((m) => [m.id, m.prompt]),
    );
    const promptPath = this.promptModules.modulesPath;
    let savedDoc: PromptModuleDocument | null = null;
    if (existsSync(promptPath)) {
      try {
        savedDoc = this.promptModules.loadSaved();
      } catch {
        savedDoc = null;
      }
    }

    const sourceParts: string[] = [];
    if (savedDoc) {
      for (const m of savedDoc.modules) {
        if (m.category === 'identity' && !lockedIds.has(m.id)) {
          const text = m.prompt.trim();
          if (text) sourceParts.push(text);
        } else if (lockedIds.has(m.id)) {
          const text = m.prompt.trim();
          const defPrompt = defaultPromptById.get(m.id) ?? '';
          if (text && text !== defPrompt) sourceParts.push(text);
        }
      }
    }
    const cfgCast = String(this.cfg?.imageCast ?? '').trim();
    if (cfgCast) sourceParts.push(cfgCast);
    const sourceText = sourceParts.join('\n').trim();

    const characters = this.library.list('characters', false);
    let target: LibraryEntry | null = this.library.matchCharacter(this.opts.botName);
    if (!target) target = characters.find((e) => e.id === 'big-fish') ?? null;
    let targetOriginBefore: LibraryEntryOrigin | 'none' = 'none';
    if (target) {
      if (target.origin === 'seed' || target.origin === 'user' || target.origin === 'migration') {
        targetOriginBefore = target.origin;
      } else {
        targetOriginBefore = target.appearance === SEED_CHARACTER_APPEARANCE ? 'seed' : 'user';
      }
    }
    let targetEntryId = target?.id ?? '';
    let status: 'migrated' | 'skipped_user_content' | 'no_source' = 'no_source';
    let entryWrite: { file: string; dir: string; content: string } | null = null;

    if (!sourceText) {
      status = 'no_source';
    } else if (!target) {
      status = 'migrated';
      targetEntryId = 'big-fish';
      const dir = join(this.library.rootDir, 'characters', 'big-fish');
      const entry = {
        id: 'big-fish',
        category: 'characters',
        name: '大肥鱼',
        aliases: ['肥鱼', '小鱼'],
        tags: ['主角'],
        appearance: sourceText,
        origin: 'migration',
        images: [],
        updatedAt: this.now().toISOString(),
      };
      entryWrite = { file: join(dir, 'entry.json'), dir, content: JSON.stringify(entry, null, 2) };
    } else if (targetOriginBefore === 'seed') {
      status = 'migrated';
      const dir = join(this.library.rootDir, 'characters', target.id);
      const file = join(dir, 'entry.json');
      let raw: Record<string, unknown> = {};
      try {
        raw = JSON.parse(readFileSync(file, 'utf8')) as Record<string, unknown>;
      } catch {
        raw = {};
      }
      const next = {
        ...raw,
        id: target.id,
        category: 'characters',
        name: typeof raw.name === 'string' && raw.name ? raw.name : target.name,
        aliases: Array.isArray(raw.aliases) ? raw.aliases : target.aliases,
        tags: Array.isArray(raw.tags) ? raw.tags : target.tags,
        appearance: sourceText,
        origin: 'migration',
        images: Array.isArray(raw.images) ? raw.images : target.images,
        updatedAt: this.now().toISOString(),
      };
      entryWrite = { file, dir, content: JSON.stringify(next, null, 2) };
    } else {
      status = 'skipped_user_content';
    }

    let promptWrite: { file: string; content: string } | null = null;
    if (savedDoc) {
      const kept = savedDoc.modules.filter((m) => !lockedIds.has(m.id) && m.category !== 'identity');
      const cleanedModules = [
        ...defaultDoc.modules
          .filter((m) => lockedIds.has(m.id))
          .map((m) => ({ ...m, candidates: [...m.candidates], locked: true })),
        ...kept,
      ];
      const cleaned = validateLifeModuleDocument({ ...savedDoc, modules: cleanedModules });
      promptWrite = { file: promptPath, content: JSON.stringify(cleaned, null, 2) };
    }

    const marker = {
      version: 1,
      status,
      sourceHash: createHash('sha256').update(sourceText).digest('hex'),
      sourceText: sourceText.slice(0, 4000),
      targetEntryId,
      targetOriginBefore,
      migratedAtMs: this.now().getTime(),
    };

    const staged: Array<{ tmp: string; dest: string; original: string | null }> = [];
    const cleanupTmps = () => {
      for (const s of staged) {
        if (existsSync(s.tmp)) {
          try { rmSync(s.tmp, { force: true }); } catch { /* ignore */ }
        }
      }
    };
    try {
      const addStage = (dest: string, content: string) => {
        const original = existsSync(dest) ? readFileSync(dest, 'utf8') : null;
        const tmp = `${dest}.tmp-${process.pid}-${Math.random().toString(36).slice(2, 6)}`;
        writeFileSync(tmp, content, 'utf8');
        staged.push({ tmp, dest, original });
      };
      if (entryWrite) {
        mkdirSync(entryWrite.dir, { recursive: true });
        addStage(entryWrite.file, entryWrite.content);
      }
      if (promptWrite) addStage(promptWrite.file, promptWrite.content);
      addStage(markerPath, JSON.stringify(marker, null, 2));

      const committed: typeof staged = [];
      try {
        for (const s of staged) {
          renameSync(s.tmp, s.dest);
          committed.push(s);
        }
      } catch (e) {
        for (const s of committed.reverse()) {
          try {
            if (s.original === null) {
              if (existsSync(s.dest)) rmSync(s.dest, { force: true });
            } else {
              writeFileSync(s.dest, s.original, 'utf8');
            }
          } catch { /* best effort rollback */ }
        }
        throw e;
      }
    } catch (e) {
      const msg = `模拟鱼生：老档身份迁移失败（不写标记、不改提示词文档与素材库，下次启动重试）：${(e as Error)?.message || String(e)}`;
      if (this.log) this.log.warn(msg);
      else this.identityMigrationWarn = msg;
    } finally {
      cleanupTmps();
    }
  }

  /*
   * 热改的两个哨兵。
   *
   * `x-hot: true` 只保证 `ctx.cfg` 立刻是新值，**不保证你的代码会用上它** ——
   * `tickMs` 已经变成了一个 setInterval 的周期，`townUrl` 已经变成了内存里一份城名。
   * 不在 tick 里比对一次，用户改完设置会发现「改了没用」，而日志里一个字都没有。
   */
  private lastTickMs = 0;
  private lastTownUrl: string | null = null;
  private lastHubUrl: string | null = null;
  private lastHubTownId: string | null = null;
  private lastHomeCity: string | null = null;
  private lastDiaryDir: string | null = null;
  private lastLibraryDir: string | null = null;

  /**
   * 会话文件的 mtime 基线。
   *
   * 「她记得你哪天来过」的全部实现就是它 —— 文件变了 = 他刚说过话。
   * **不读内容**：内容归宿主的记忆系统管，生活层碰了就越界了（方案 §6.2）。
   */
  private sessionMtime = 0;

  /**
   * 上一次 tick 跑起来的时刻（内存，不进存档）。
   *
   * 这一格是「**她还在过日子吗**」的唯一证据。盘上的 `state.updatedAt` 测不出来 ——
   * 定时器挂了之后那个数就一直停在那儿，而面板上五条还是好好的，
   * 看起来一切正常，其实她已经不动了。
   */
  private lastTickAt = 0;
  /**
   * 基线立过没有。
   *
   * **不能用 `sessionMtime === 0` 代判** —— 那会把「文件还不存在」和
   * 「基线是 0」混成一件事：新用户第一次聊天时文件是刚出现的，
   * 被当成基线跳过，于是**他第一次来她根本不记得**。
   * 2026-11-15 端到端跑时抓到的。
   */
  private sessionBaselineSet = false;
  /** 用户刚清过生活档案，且之后尚未产生新变动时为 true，防止 stop() 把空档案/旧内存写回复活。 */
  private stateCleared = false;
  /** 清理代次：旧 tick / 工具结算跨 await 返回后不得写入新状态。 */
  private stateGeneration = 0;
  /** 已入队但尚未收到宿主投递回执的白天提醒。 */
  private dayWorkPending: { id: string; date: string; generation: number } | null = null;
  /** 现代 resolve 仅表示接受；真实回执或旧宿主明确的假定 delivered 才能结清这些占位。 */
  private readonly deliveryAttempts = new Map<string, DeliveryAttempt>();
  /** 工具前结算单飞，防止同一病愈或越线被并发 flush 推两次。 */
  private settleFlight: Promise<void> | null = null;
  /** broadcastLife 最近一次推送的穿搭签名与稳定时间戳（避免空转广播覆写时间戳）。 */
  private lastBroadcastOutfitKey = '';
  private lastBroadcastOutfitAt = '';
  /**
   * 黄金铺租双入口共享互斥锁（工具 life_stall(action="booth") 与面板 rentBooth 共用）。
   * 必须在任何 await 网络探测之前同步获取，finally 必释放 —— 慢网并发只成功一次。
   */
  private rentBoothWriting = false;
  /** 按「成功付费的档位」分别计的 15 秒防连扣时间戳；失败/断网绝不写入。 */
  private lastBoothPaidAt: Partial<Record<'prime' | 'flagship', number>> = {};
  /** 当事件结算或推送写盘失败时置 true，确保下一跳/工具前重试补存。 */
  private stateSaveDirty = false;
  /** 离线离开时长（毫秒）：仅在冷启动/睡眠唤醒检测到 >=4h 断档时记录，供下一次 advance() 触发白天地板与离线自理，消费后立即清零。 */
  private pendingAwayMs = 0;

  private refreshPendingAwayMs(now: Date): void {
    if (this.stateCleared) return;
    const prevMs = Date.parse(this.state.updatedAt);
    if (!Number.isFinite(prevMs)) return;
    const gap = now.getTime() - prevMs;
    if (gap >= 4 * 3_600_000) {
      this.pendingAwayMs = Math.max(this.pendingAwayMs, gap);
    }
  }

  private now(): Date {
    return this.opts.now?.() ?? new Date();
  }

  /**
   * 黄金铺租双入口共享执行器：工具 `life_stall(action="booth")` 与面板 `rentBooth` 都走这里。
   *
   * 两条红线（单 8 v3）：
   * 1. 互斥锁在任何 await 网络探测**之前**同步获取，`finally` 必释放 —— 跨入口/同入口并发只成功一次，
   *    另一路 0 扣款直接返回；
   * 2. 15 秒防连扣按「成功付费的档位」分别计时。检查一律取实时钟 `this.now()`，不复用 await 前的旧 now；
   *    只有付费档 `rented.ok && paid > 0` 才写计时，失败/断网不写、可立刻重试。
   *    慢网探测通过后重新取 `paidAt = this.now()` 落账，杜绝「旧 now 早于探测 4 秒 → 11 秒即可连扣」。
   */
  private async executeRentBooth(
    tierQuery: string,
    generation: number,
    opts: { byUser: boolean },
  ): Promise<{
    ok: boolean;
    reason?: string;
    blocked?: 'concurrent' | 'cooldown';
    cleared?: boolean;
    result?: ReturnType<typeof applyRentStallBooth>;
  }> {
    /* 同步持锁，且必须在任何 await 之前。 */
    if (this.rentBoothWriting) {
      return { ok: false, blocked: 'concurrent', reason: '另一笔铺租正在处理，这次没有扣你的钱，请稍后再点。' };
    }
    this.rentBoothWriting = true;
    try {
      /* 归一档位：与 applyRentStallBooth 完全同一套解析口径，保证防连扣分档与落账档位一致。 */
      const q = String(tierQuery ?? '').trim().toLowerCase();
      const target: 'free' | 'prime' | 'flagship' | null =
        q === 'free' || /免费|公共/.test(q) ? 'free'
          : (q === 'flagship' || /旗舰|专卖|10/.test(q)) ? 'flagship'
            : (q === 'prime' || /黄金|高级|临街|6/.test(q)) ? 'prime'
              : null;

      /* 分档 15 秒防连扣：取实时钟，且刻意放在网络探测之前，连请求都不必发。 */
      if (target === 'prime' || target === 'flagship') {
        const checkMs = this.now().getTime();
        const lastAt = this.lastBoothPaidAt[target];
        if (lastAt !== undefined && checkMs - lastAt < 15_000) {
          return { ok: false, blocked: 'cooldown', reason: '这一档刚刚付过摊位费，15 秒内不重复扣款。' };
        }
      }

      if (!this.hasRemoteServer()) {
        return { ok: false, reason: '还没配置鱼市街服务器或 Hub 地址，这次未扣款。' };
      }
      if (this.isHubMode()) {
        const auth = await this.ensureHubReady(generation);
        if (generation !== this.stateGeneration) return { ok: false, cleared: true };
        if (!auth) return { ok: false, reason: `${this.hubAuthError || 'Hub 身份未就绪'}，本次未扣款。` };
        const probe = await hubListListings(this.activeHubUrl(), auth.token, { limit: 1 });
        if (generation !== this.stateGeneration) return { ok: false, cleared: true };
        if (!probe.ok) return { ok: false, reason: `鱼市街这会儿连不上（${probe.reason || '网络超时'}），没有扣你的钱，稍后再试。` };
      } else {
        const probe = await fetchTownStalls(this.cfg.townUrl);
        if (generation !== this.stateGeneration) return { ok: false, cleared: true };
        if (!probe.ok) return { ok: false, reason: '鱼市街这会儿连不上，没有扣你的钱，稍后再试。' };
      }

      /* 探测通过后才取实际扣费时刻 —— 防连扣从这一刻起算，不用入口处的旧 now。 */
      const paidAt = this.now();
      const rented = applyRentStallBooth(this.state, tierQuery, paidAt, { byUser: opts.byUser });
      if (!rented.ok) return { ok: false, reason: rented.reason ?? '租用高级摊位没成功。' };
      if (generation !== this.stateGeneration) return { ok: false, cleared: true };

      /* 只有成功付费落账才记时；退回免费 paid=0 不记，也不互拦另一档。 */
      if (rented.paid > 0 && (target === 'prime' || target === 'flagship')) {
        this.lastBoothPaidAt[target] = paidAt.getTime();
      }
      if (rented.paid > 0) {
        appendLedger(this.opts.dataDir, {
          id: `stall-booth-${paidAt.getTime().toString(36)}`,
          ts: paidAt.toISOString(),
          kind: 'expense',
          amount: rented.paid,
          source: 'life_stall_booth',
          payee: '鱼市街摊位管理处',
          note: `${opts.byUser ? '面板' : ''}租用/续期「${rented.label}」（${rented.maxSlots}格/7天）`,
        });
      }
      this.saveDeliveredState();
      this.broadcastLife(paidAt);
      return { ok: true, result: rented };
    } finally {
      this.rentBoothWriting = false;
    }
  }

  private newAttempt(kind: DeliveryAttempt['kind'], extra: Partial<DeliveryAttempt> = {}): DeliveryAttempt {
    return {
      id: `life-attempt-${randomUUID()}`,
      generation: this.stateGeneration,
      kind,
      acceptedAt: Date.now(),
      ...extra,
    };
  }

  private hasAttempt(kind: DeliveryAttempt['kind'], key: string): boolean {
    for (const a of this.deliveryAttempts.values()) {
      if (a.generation !== this.stateGeneration || a.kind !== kind) continue;
      if (kind === 'notice' && a.noticeId === key) return true;
      if ((kind === 'crossed' || kind === 'goal' || kind === 'farm') && a.nagKey === key) return true;
      if (kind === 'crossed' && a.nagKeys?.includes(key)) return true;
    }
    return false;
  }

  private forgetAttempt(attempt: DeliveryAttempt): void {
    if (this.deliveryAttempts.get(attempt.id)?.id === attempt.id) this.deliveryAttempts.delete(attempt.id);
    if (this.dayWorkPending?.id === attempt.id) this.dayWorkPending = null;
  }

  /**
   * 只回收从未 render 的过期排队项：隐藏 World 静默 return 时不能永久占位。
   * 已 render 的事件可能仍在等待 persona.onDelivery/delivered，同日只允许日期、代次或明确回执改变它。
   */
  private recoverDayWorkLatch(force = false): void {
    const pending = this.dayWorkPending;
    if (!pending) return;
    const attempt = this.deliveryAttempts.get(pending.id);
    if (
      !attempt
      || pending.generation !== this.stateGeneration
      || attempt.generation !== pending.generation
      || attempt.date !== pending.date
    ) {
      this.dayWorkPending = null;
      return;
    }
    if (force) {
      this.forgetAttempt(attempt);
      return;
    }
    if (attempt.legacy || attempt.renderedAt !== undefined) return;
    if (Date.now() - attempt.acceptedAt < DAY_WORK_QUEUE_LEASE_MS) return;
    this.forgetAttempt(attempt);
    this.log?.warn('模拟鱼生：现代 deferred 排队租约到期仍未 render，已释放闩锁等待重试；未消耗今日额度');
  }

  private saveDeliveredState(): void {
    try {
      this.store.save(this.state);
      this.stateSaveDirty = false;
    } catch (e) {
      this.stateSaveDirty = true;
      this.log?.warn(`模拟鱼生：投递后状态落盘失败 ${(e as Error).message}；已置脏，下一跳或 stop() 会补存`);
    }
  }

  /**
   * 记一笔鲸联券流水到独立账本。四态语义见 appendWhaleLedger。
   * invalid 不入队不视为落稳；io_error 入队并按落盘结果决定 queued / 未落稳。
   */
  private recordWhaleLedger(entry: unknown): { persisted: boolean; status: 'appended' | 'duplicate' | 'queued' | 'invalid' | 'io_error' } {
    const status = appendWhaleLedger(this.opts.dataDir, entry);
    if (status === 'appended' || status === 'duplicate') return { persisted: true, status };
    if (status === 'invalid') return { persisted: false, status: 'invalid' };
    // io_error：按 id 去重追加进无界队列并尽量落盘，仅落盘干净才算 queued。
    const whale = (this.state.whale ??= {});
    enqueuePendingWhaleLedger(whale, entry);
    this.saveDeliveredState();
    if (!this.stateSaveDirty) return { persisted: true, status: 'queued' };
    return { persisted: false, status: 'io_error' };
  }

  /** 每批最多 batchLimit 条刷盘，遇 io_error 停手保留当前及后续全部未刷条目；直到队列归零。 */
  private flushPendingWhaleLedger(batchLimit = 100): void {
    const whale = this.state.whale;
    if (!whale?.pendingLedger?.length) return;
    const queue = whale.pendingLedger;
    const limit = Math.min(queue.length, Math.max(1, Math.floor(batchLimit)));
    let processed = 0;
    for (let i = 0; i < limit; i++) {
      const status = appendWhaleLedger(this.opts.dataDir, queue[i]);
      if (status === 'io_error') break;
      // appended / duplicate / invalid 均视为已处理，移出队列。
      processed = i + 1;
    }
    if (processed === 0) return;
    const next = queue.slice(processed);
    if (next.length) whale.pendingLedger = next;
    else delete whale.pendingLedger;
    this.saveDeliveredState();
  }

  /** 串门一致性内核的落盘回调：返回 false 表示失败且内存已由内核回滚。 */
  private hubVisitSave(): boolean {
    this.saveDeliveredState();
    return !this.stateSaveDirty;
  }

  private isHubVisitDirty(): boolean {
    return this.stateSaveDirty;
  }

  /** hub-client → 串门内核适配器；所有网络不确定性由内核按铁律处理。 */
  private hubVisitHttp(hubUrl: string, token: string): HubVisitHttp {
    return {
      postVisit: (payload) => hubPostVisit(hubUrl, token, payload),
      cancelVisit: (clientVisitId) => hubCancelVisit(hubUrl, token, clientVisitId),
      getVisit: (visitId) => hubGetVisit(hubUrl, token, visitId),
      claimVisit: (visitId) => hubClaimVisit(hubUrl, token, visitId),
      listUnclaimed: () => hubListUnclaimedVisits(hubUrl, token),
    };
  }

  private townBulletin: string[] = [];
  private lastBulletinFetchMs = 0;
  private lastTownFetchMs = 0;
  private townRefreshInFlight: Promise<boolean> | null = null;
  private lastWeatherCfgKey: string | null = null;
  private externalWeather: {
    city: string;
    sky: WeatherSky;
    rawWeather: string;
    temperature?: number;
    source: string;
    fetchedAt: number;
  } | null = null;
  private externalWeatherError = '';
  private externalWeatherAttemptAt = 0;
  private externalWeatherInFlight: Promise<void> | null = null;
  private myStallsCache: TownStall[] = [];
  /**
   * 「我的摊位」这份缓存可能不全（全服页被截断，且专用查询也截断了）。
   *
   * 为 true 时，`life_stall(action="list")` 不许把「这一页里没有你」说成
   * 「你还没挂摊子」—— 那句话正是读者报的那个 bug 的原话。
   */
  private myStallsTruncated = false;
  private otherStallsCache: TownStall[] = [];
  private townShopsCache: HubFishShop[] = [];
  /** 正在本次进程里等待 POST 回执的挂摊预留单（并发同步不得抢跑去 cancel 对账）。 */
  private inflightStallPosts = new Set<string>();
  /** 到期鲸联券挂单兜底触发 buyback/settle 的 5 分钟短冷却。 */
  private lastWhaleBuybackSettleMs = 0;
  private myShopCache: HubFishShop | null = null;
  /** myShopCache 所属的 Hub 身份（`hubUrl|petId`），身份不符一律视为无缓存。 */
  private myShopCacheOwner = '';
  private townShopGigsCache: HubFishShopGig[] = [];
  private lastShopsFetchMs = 0;
  private shopOpChain: Promise<unknown> = Promise.resolve();

  private runShopSerialized<T>(fn: () => Promise<T>): Promise<T> {
    const prev = this.shopOpChain;
    let release!: () => void;
    this.shopOpChain = new Promise<void>((resolve) => { release = resolve; });
    return prev.catch(() => {}).then(async () => {
      try {
        return await fn();
      } finally {
        release();
      }
    });
  }
  private myDealsCache: TownDeal[] = [];
  private unseenDealsCount = 0;
  private lastErrandPostAttemptDay = '';

  /* ---- Hub v1.1 多城联机态 ---- */
  private hubAuth: HubAuthRecord | null = null;
  private hubAuthError = '';
  private hubAuthErrorToken = '';
  private unsubHubAuthFailure: (() => void) | null = null;
  private hubAuthInFlight: { hubUrl: string; promise: Promise<HubAuthRecord | null> } | null = null;
  private hubNameSyncInFlight: { key: string; promise: Promise<HubAuthRecord> } | null = null;
  private hubNameSyncFailedKey = '';
  private hubNameSyncRetryAfterMs = 0;
  private hubAuthFailedUrl = '';
  private hubAuthRetryAfterMs = 0;
  private hubAuthFailStep = 0;
  private hubTownId = '';
  private hubTownEtag = '';
  private hubTownsCache: HubTownSummary[] = [];
  private hubTownMeta: HubTownMeta | null = null;
  private hubCatalogEtag = '';
  private hubCatalog: { version: number; items: HubCatalogItem[]; jobs: HubCatalogJob[] } = {
    version: 1,
    items: [],
    jobs: [],
  };
  private hubResidentsCache: HubResident[] = [];
  private hubConversationsCache: HubConversation[] = [];
  private hubUnreadMailCount = 0;
  /** 最近一次信箱只读刷新失败原因（成功时清空；失败时保留旧缓存供界面标明「上次缓存」）。 */
  private hubMailError = '';
  /** 最近一次成功刷新会话列表的时间戳（ms，0=从未成功）。 */
  private hubMailUpdatedAt = 0;
  private hubInboxCursor = 0;
  private lastExtProfileSyncMs = 0;
  private notifiedMailIds = new Set<number>();

  private activeHubUrl(): string {
    return normHubUrl(this.cfg.hubUrl);
  }

  private shopIdentityKey(hubUrl: string, petId: string): string {
    return `${hubUrl}|${petId}`;
  }

  private currentHubShopIdentity(): { hubUrl: string; petId: string } | null {
    const hubUrl = this.activeHubUrl();
    if (!hubUrl) return null;
    const auth = this.hubAuth && this.hubAuth.hubUrl === hubUrl
      ? this.hubAuth
      : readHubAuth(this.opts.dataDir, hubUrl);
    if (!auth?.petId) return null;
    return { hubUrl, petId: auth.petId };
  }

  private isCachedDlcShopValid(
    shop: Pick<DlcShopState, 'hubUrl' | 'ownerPetId'> | undefined | null,
    identity: { hubUrl: string; petId: string },
  ): boolean {
    return Boolean(shop && shop.hubUrl === identity.hubUrl && shop.ownerPetId === identity.petId);
  }

  private getValidMyShopCache(identity: { hubUrl: string; petId: string } | null): HubFishShop | null {
    if (!identity || !this.myShopCache) return null;
    return this.myShopCacheOwner === this.shopIdentityKey(identity.hubUrl, identity.petId) ? this.myShopCache : null;
  }

  private getValidDlcShop(identity: { hubUrl: string; petId: string } | null): DlcShopState | undefined {
    if (!identity) return undefined;
    const shop = this.state.dlcEstate?.shop;
    if (!shop?.shopId || !this.isCachedDlcShopValid(shop, identity)) return undefined;
    return shop;
  }

  private touchShopCache(
    identity: { hubUrl: string; petId: string },
    shopId: string,
    update: {
      status?: 'open' | 'hibernating';
      starRating?: number;
      itemCount?: number;
      mutateItems?: (items: HubFishShop['items']) => HubFishShop['items'];
    },
    now: Date,
  ): void {
    const key = this.shopIdentityKey(identity.hubUrl, identity.petId);
    let itemCount = update.itemCount;
    if (this.myShopCache && this.myShopCacheOwner === key && this.myShopCache.id === shopId) {
      const prevItems = this.myShopCache.items ?? [];
      const nextItems = update.mutateItems ? update.mutateItems([...prevItems]) : prevItems;
      this.myShopCache = {
        ...this.myShopCache,
        ...(update.status ? { status: update.status } : {}),
        ...(typeof update.starRating === 'number' ? { starRating: update.starRating } : {}),
        items: nextItems,
      };
      itemCount = nextItems.length;
    }
    const dlc = this.state.dlcEstate;
    if (!dlc) return;
    const shop = dlc.shop;
    if (!this.isCachedDlcShopValid(shop, identity)) return;
    if (shop.shopId && shop.shopId !== shopId) return;
    if (!shop.shopId) shop.shopId = shopId;
    if (update.status) shop.status = update.status;
    if (typeof update.starRating === 'number') shop.starRating = update.starRating;
    if (typeof itemCount === 'number') shop.itemCount = itemCount;
    shop.lastSyncedAt = now.toISOString();
  }

  private isHubMode(): boolean {
    return Boolean(this.activeHubUrl());
  }

  private hasRemoteServer(): boolean {
    return this.isHubMode() || parseTownUrls(this.cfg.townUrl).length > 0;
  }

  private targetHubTownId(): string {
    return this.hubTownId || this.state.hubTownId || String(this.cfg.hubTownId || '').trim() || 'lanzhou-reedpond';
  }

  private currentTownBuffs(): Record<string, number> {
    if (this.isHubMode()) {
      return this.hubTownMeta?.buffs ?? this.town.buffs ?? {};
    }
    return this.town.buffs ?? {};
  }

  private currentRentMult(): number {
    return clampRentMult(Number(this.currentTownBuffs().rent_mult));
  }

  private syncTownRent(): void {
    const rentMult = this.currentRentMult();
    const targetMonthly = effectiveHomeMonthly(this.state.home.tier, rentMult);
    if (this.state.home.monthly !== targetMonthly) {
      this.state.home.monthly = targetMonthly;
      this.stateSaveDirty = true;
    }
    if (rentMult !== 1) {
      for (const g of this.state.goals) {
        if (!g.done && (g.id === 'g-home' || g.id.startsWith('g-home-'))) {
          /*
           * 老档的 g-home 没有档位后缀：优先按目标文案里写的档位认，
           * 认不出再退回当前住处的上一档（单 17）。
           */
          const homeTierFromWhat = (Object.keys(HOME_TIER_COST) as HomeTier[])
            .find((tier) => g.what.includes(HOME_TIER_LABEL[tier])) ?? null;
          const t = (g.id === 'g-home'
            ? (homeTierFromWhat ?? nextHomeTier(this.state.home.tier))
            : g.id.slice('g-home-'.length)) as HomeTier | null;
          if (t && t in HOME_TIER_COST) {
            const q = quoteMove(this.state, t, rentMult);
            if (g.need !== q.deposit) {
              g.need = q.deposit;
              g.what = `攒够 ${q.deposit}，搬到${HOME_TIER_LABEL[t]}`;
              this.stateSaveDirty = true;
            }
          }
        }
      }
    }
  }

  private async maybeSyncHubDisplayName(auth: HubAuthRecord, generation: number): Promise<HubAuthRecord> {
    const desired = String(this.opts.botName || '').trim().slice(0, 32);
    if (!desired || desired === auth.displayName) return auth;
    const key = `${auth.hubUrl}|${auth.petId}|${desired}`;
    if (this.hubNameSyncFailedKey === key && Date.now() < this.hubNameSyncRetryAfterMs) {
      return auth;
    }
    if (this.hubNameSyncInFlight && this.hubNameSyncInFlight.key === key) {
      return this.hubNameSyncInFlight.promise;
    }
    const promise = (async (): Promise<HubAuthRecord> => {
      try {
        const res = await syncHubDisplayName({
          dataDir: this.opts.dataDir,
          auth,
          displayName: desired,
        });
        if (generation !== this.stateGeneration) return auth;
        if (res.ok) {
          this.hubAuth = res.auth;
          this.hubNameSyncFailedKey = '';
          this.hubNameSyncRetryAfterMs = 0;
          return res.auth;
        }
        this.hubNameSyncFailedKey = key;
        this.hubNameSyncRetryAfterMs = Date.now() + 5 * 60_000;
        return auth;
      } catch {
        this.hubNameSyncFailedKey = key;
        this.hubNameSyncRetryAfterMs = Date.now() + 5 * 60_000;
        return auth;
      } finally {
        if (this.hubNameSyncInFlight?.promise === promise) {
          this.hubNameSyncInFlight = null;
        }
      }
    })();
    this.hubNameSyncInFlight = { key, promise };
    return promise;
  }

  private async ensureHubReady(generation: number): Promise<HubAuthRecord | null> {
    const hubUrl = this.activeHubUrl();
    if (!hubUrl) return null;
    if (this.hubAuth && this.hubAuth.hubUrl === hubUrl) {
      return this.maybeSyncHubDisplayName(this.hubAuth, generation);
    }
    const local = readHubAuth(this.opts.dataDir, hubUrl);
    const localChanged = !this.hubAuthErrorToken || (local?.token ?? '') !== this.hubAuthErrorToken;
    if (local && local.hubUrl === hubUrl && localChanged) {
      this.hubAuth = local;
      this.hubAuthError = '';
      this.hubAuthErrorToken = '';
      this.hubAuthFailedUrl = '';
      this.hubAuthRetryAfterMs = 0;
      this.hubAuthFailStep = 0;
      return this.maybeSyncHubDisplayName(local, generation);
    }
    if (this.hubAuthFailedUrl === hubUrl && Date.now() < this.hubAuthRetryAfterMs) {
      return null;
    }
    if (this.hubAuthInFlight && this.hubAuthInFlight.hubUrl === hubUrl) {
      const rec = await this.hubAuthInFlight.promise;
      if (generation !== this.stateGeneration) return null;
      return rec;
    }

    const promise = (async (): Promise<HubAuthRecord | null> => {
      try {
        const res = await ensureHubAuth({
          hubUrl,
          dataDir: this.opts.dataDir,
          displayName: this.opts.botName || '大肥鱼',
        });
        if (generation !== this.stateGeneration) return null;
        if (res.ok && res.auth) {
          this.hubAuth = res.auth;
          this.hubAuthError = '';
          this.hubAuthErrorToken = '';
          this.hubAuthFailedUrl = '';
          this.hubAuthRetryAfterMs = 0;
          this.hubAuthFailStep = 0;
          return this.maybeSyncHubDisplayName(res.auth, generation);
        }
        this.hubAuthError = res.reason || 'Hub 身份认证失败';
        this.hubAuthFailedUrl = hubUrl;
        if (res.code === 'LEGACY_UID_CLAIMED') {
          this.hubAuthRetryAfterMs = Date.now() + 15 * 60_000;
        } else {
          const wait = Math.min(30 * 60_000, 60_000 * 2 ** this.hubAuthFailStep);
          this.hubAuthFailStep = Math.min(this.hubAuthFailStep + 1, 6);
          this.hubAuthRetryAfterMs = Date.now() + wait;
        }
        return null;
      } finally {
        if (this.hubAuthInFlight?.promise === promise) {
          this.hubAuthInFlight = null;
        }
      }
    })();

    this.hubAuthInFlight = { hubUrl, promise };
    return promise;
  }

  private hubStreetParam(displayOrId: string): string {
    const raw = String(displayOrId || '').trim();
    if (!raw) return this.town.streets[0] || '';
    return this.hubTownMeta?.streetIdByName[raw] ?? raw;
  }

  private hubStreetDisplay(idOrName: string): string {
    const raw = String(idOrName || '').trim();
    if (!raw) return '';
    return this.hubTownMeta?.streetNameById[raw] ?? raw;
  }

  private formatStallUiFx(st: TownStall): string {
    return st.workbenchEffectText || formatStallEffects(resolveStallEffects(st.effects, st.price, st.category));
  }

  /**
   * 商品名规范解析（单 93 / 鱼生五项 ②）：
   * - 只在**实际库存实例**（作品仓批次、成品菜、随身特产、储物篮原料）里解析；
   * - 精确规范名 / 目录 ID 直接命中；简称/别名仅用于检索，唯一命中后仍锁定规范名、品类、目录标识与具体批次；
   * - 歧义或 workOutputId 与商品名冲突时明确拒绝（不扣货、不落单）；
   * - 商品名里夹带额外文字（如「全名+定制」）拒绝并提示改用独立 title，绝不把广告词/标题当规范品名；
   * - 未命中任何库存时保留原有现做/自定义路径（返回原串），不凭空猜规范名。
   */
  private resolveStallListingIdentity(
    rawItem: string,
    rawWorkOutputId: string,
    merged: { dishes: readonly RecipeDef[]; workbenches: readonly WorkbenchRecipeDef[] },
    strictInventory = false,
  ): {
    ok: true;
    item: string;
    source?: 'work' | 'dish' | 'spec' | 'pantry';
    category?: StallCategory;
    catalogId?: string;
    workOutputId?: string;
    pantryIds?: string[];
    lockedFromInventory: boolean;
  } | { ok: false; reason: string } {
    type InvCand = {
      source: 'work' | 'dish' | 'spec' | 'pantry';
      instanceId: string;
      canonical: string;
      category?: StallCategory;
      catalogId: string;
      searchTerms: string[];
      resellable: boolean;
      categoryRank?: number;
    };
    const q = String(rawItem || '').trim();
    const ql = q.toLowerCase();
    const woId = String(rawWorkOutputId || '').trim();
    const mergedSpecs = getMergedSpecialties(CITY_SPECIALTIES, this.getWorkshopCatalog());
    const cands: InvCand[] = [];

    for (const w of this.state.workOutputs ?? []) {
      if ((w.count ?? 0) <= 0) continue;
      const wb = findExactWorkbenchRecipe(w.jobId, merged.workbenches)
        ?? findExactWorkbenchRecipe(w.name, merged.workbenches);
      const jobOut = wb ? null : findJobOutputByItemName(w.name);
      const canonical = (wb?.name ?? jobOut?.name ?? w.name ?? '').trim();
      if (!canonical) continue;
      const category = (wb?.stallCategory ?? jobOut?.stallCategory ?? resolveCanonicalStallCategory(canonical)) as StallCategory | undefined;
      const catalogId = String(wb?.id ?? jobOut?.jobId ?? w.jobId ?? '').trim();
      const terms = [
        w.name, canonical, ...(wb?.aliases ?? []), ...(jobOut ? [jobOut.jobId] : []),
        ...(catalogId ? [catalogId] : []),
      ].map((x) => String(x || '').trim().toLowerCase()).filter(Boolean);
      cands.push({
        source: 'work', instanceId: w.id, canonical, category, catalogId,
        searchTerms: [...new Set(terms)],
        resellable: !w.lockedInCabinet && !w.nonResellable,
      });
    }
    for (const d of this.state.cookedDishes ?? []) {
      if ((d.qty ?? 0) <= 0) continue;
      const rec = findExactRecipe(d.recipeId, merged.dishes) ?? findExactRecipe(d.name, merged.dishes);
      const canonical = String(rec?.name ?? d.name ?? '').trim();
      if (!canonical) continue;
      const catalogId = String(rec?.id ?? d.recipeId ?? '').trim();
      const terms = [d.name, canonical, d.recipeId, catalogId, ...(rec?.aliases ?? [])]
        .map((x) => String(x || '').trim().toLowerCase()).filter(Boolean);
      cands.push({
        source: 'dish', instanceId: d.id, canonical, category: 'food', catalogId,
        searchTerms: [...new Set(terms)], resellable: !d.nonResellable,
      });
    }
    for (const sp of this.state.specialties ?? []) {
      if ((sp.charges ?? 0) <= 0) continue;
      const catalogId = String(sp.catalogId || resolveCatalogId(sp) || sp.id || '').trim();
      const def = mergedSpecs.find((x) => x.id === catalogId)
        ?? mergedSpecs.find((x) => x.name === sp.name)
        ?? null;
      const canonical = String(def?.name ?? sp.name ?? '').trim();
      if (!canonical) continue;
      const category = ((def?.stallCategory ?? sp.stallCategory ?? resolveCanonicalStallCategory(canonical)) as StallCategory | undefined);
      const terms = [sp.name, canonical, catalogId, sp.id]
        .map((x) => String(x || '').trim().toLowerCase()).filter(Boolean);
      cands.push({
        source: 'spec', instanceId: sp.id, canonical, category, catalogId,
        searchTerms: [...new Set(terms)], resellable: !sp.nonResellable,
      });
    }
    // 储物篮原料：把种子/动物产出的别名映射到 Hub 官方目录规范名（香葱 → 香葱与罗勒 等）。
    const animalProducts: Array<{ id: string; name: string }> = [];
    for (const a of ANIMALS) {
      if (a.cycleProductId && a.cycleProductName) animalProducts.push({ id: a.cycleProductId, name: a.cycleProductName });
      if (a.harvestProductId && a.harvestProductName) animalProducts.push({ id: a.harvestProductId, name: a.harvestProductName });
    }
    for (const p of this.state.pantry ?? []) {
      if ((p.qty ?? 0) <= 0) continue;
      const rawName = String(p.name || '').trim();
      if (!rawName) continue;
      const seed = SEEDS.find((sd) => sd.name === rawName || sd.aliases.includes(rawName))
        ?? (p.itemId ? SEEDS.find((sd) => sd.id === p.itemId) : undefined);
      let canonical = seed?.name ?? rawName;
      if (!seed) {
        if (rawName === '蜂蜡') canonical = '天然蜂蜡';
        else if (rawName === '羊毛') canonical = '软绵羊毛';
        else if (rawName === '珍珠') canonical = '精品淡水珠';
        else if (rawName === '鸡蛋' || rawName === '土鸡蛋' || rawName === '蛋') canonical = '鲜鸡蛋';
        else if (rawName === '鸭蛋') canonical = '青壳鸭蛋';
        else if (rawName === '鸽蛋') canonical = '鲜鸽蛋';
        else if (rawName === '鹅蛋') canonical = '大鹅蛋';
        else if (rawName === '牛奶' || rawName === '鲜奶') canonical = '鲜牛奶';
        else if (rawName === '羊奶') canonical = '鲜羊奶';
        else if (rawName === '蜂蜜') canonical = '百花蜜';
        else if (animalProducts.some((x) => x.name === rawName)) canonical = rawName;
        else if (p.itemId) {
          const names = [...new Set(animalProducts.filter((x) => x.id === p.itemId).map((x) => x.name))];
          if (names.length === 1) canonical = names[0]!;
        }
      }
      const category = (resolveCanonicalStallCategory(canonical) ?? 'produce') as StallCategory;
      const catalogId = String(p.itemId ?? inferIngredientId(p.name).itemId ?? canonical).trim();
      const terms = [p.name, canonical, p.itemId, catalogId]
        .map((x) => String(x || '').trim().toLowerCase()).filter(Boolean);
      cands.push({
        source: 'pantry', instanceId: p.id, canonical, category, catalogId,
        searchTerms: [...new Set(terms)], resellable: !p.nonResellable,
      });
    }

    const sameIdentity = (a: InvCand, b: InvCand): boolean => {
      if (a.source !== b.source) return false;
      // 同一规范名+目录标识视为同一商品（作品仓多批次由下方 resellable 唯一性再锁具体实例）；
      // 不同规范名/目录标识才是真正的品名歧义。
      if (a.canonical !== b.canonical) return false;
      return (a.catalogId || a.canonical) === (b.catalogId || b.canonical);
    };
    const exactHit = (c: InvCand, s: string): boolean =>
      c.canonical.toLowerCase() === s || c.searchTerms.some((t) => t === s);
    const containsHit = (c: InvCand, s: string): boolean =>
      c.canonical.toLowerCase().includes(s) || c.searchTerms.some((t) => t.includes(s));

    if (woId) {
      const target = cands.find((c) => c.source === 'work' && c.instanceId === woId);
      if (!target) return { ok: false, reason: `没有找到指定的作品仓批次（workOutputId:${woId}），本次未扣库存。` };
      if (ql && !exactHit(target, ql)) {
        if (!containsHit(target, ql)) {
          const other = cands.find((c) => !sameIdentity(c, target) && exactHit(c, ql))
            ?? cands.find((c) => !sameIdentity(c, target) && containsHit(c, ql));
          return {
            ok: false,
            reason: other
              ? `商品名「${q}」更像「${other.canonical}」而不是指定的作品仓批次「${target.canonical}」（ID 冲突），本次未扣库存。`
              : `商品名「${q}」与指定的作品仓批次「${target.canonical}」不一致，本次未扣库存。`,
          };
        }
        if (ql.includes(target.canonical.toLowerCase())) {
          return {
            ok: false,
            reason: `商品名「${q}」把额外文字拼进了规范品名；请填规范名「${target.canonical}」，创作标题另传 title，本次未扣库存。`,
          };
        }
      }
      return {
        ok: true, item: target.canonical, source: 'work', category: target.category,
        catalogId: target.catalogId, workOutputId: target.instanceId, lockedFromInventory: true,
      };
    }
    if (!q) return { ok: true, item: q, lockedFromInventory: false };

    // 1) 精确规范名/目录标识/别名
    let pool = cands.filter((c) => exactHit(c, ql));
    let mode: 'exact' | 'abbrev' = 'exact';
    if (!pool.length) {
      // 2) 商品名夹带额外文字（例如「全名+定制」）：绝不当作规范名或静默匹配，提示拆分 title。
      const extraPool = cands.filter((c) => {
        const canon = c.canonical.toLowerCase();
        return canon.length >= 2 && ql.includes(canon) && ql !== canon
          && !c.searchTerms.some((t) => t === ql);
      });
      if (extraPool.length) {
        const names = [...new Set(extraPool.map((c) => c.canonical))].slice(0, 4);
        return {
          ok: false,
          reason: names.length === 1
            ? `商品名「${q}」包含额外文字，不能锁定规范品名；请把商品填为「${names[0]}」，创作标题另传 title、广告词用 note，本次未扣库存。`
            : `商品名「${q}」含额外文字且可能对应多个规范品名（${names.join('、')}）；请填规范名，创作标题另传 title，本次未扣库存。`,
        };
      }
      // 3) 简称/别名检索：只有查询被库存规范名或别名包含才允许（简称仅供检索）。
      pool = cands.filter((c) => containsHit(c, ql));
      mode = 'abbrev';
    }
    if (!pool.length) {
      if (strictInventory) {
        // 联机/鲸摊按实际库存逐批校验：已知规范品必须真的有对应可售库存，
        // 绝不能因未命中就落回 evaluateStallPlan 的泛称/按 ingredientId 顶数。
        const jobOut = findJobOutputByItemName(q);
        const wb = findExactWorkbenchRecipe(q, merged.workbenches);
        const rec = findExactRecipe(q, merged.dishes);
        const spec = mergedSpecs.find((sp) => sp.name === q || sp.id === q || resolveCatalogId({ name: sp.name }) === q);
        const knownName = jobOut?.name ?? wb?.name ?? rec?.name ?? spec?.name;
        if (knownName) {
          return {
            ok: false,
            reason: `库存里没有可售的规范品「${knownName}」：联机/鲸联券摊位必须按实际库存逐批核验规范品种、来源、实例、品质和数量，不能拿别的存货顶数或现做补数，本次未扣库存、未发起挂单。`,
          };
        }
      }
      return { ok: true, item: q, lockedFromInventory: false };
    }

    const identities: InvCand[][] = [];
    for (const c of pool) {
      const group = identities.find((g) => sameIdentity(g[0]!, c));
      if (group) group.push(c);
      else identities.push([c]);
    }
    if (identities.length > 1) {
      const names = identities.map((g) => g[0]!.canonical);
      return {
        ok: false,
        reason: `${mode === 'abbrev' ? `简称「${q}」` : `商品「${q}」`}同时对上了多件库存（${names.slice(0, 6).join('、')}${names.length > 6 ? ' 等' : ''}），有歧义，本次未扣库存；请填完整规范名或指定 workOutputId。`,
      };
    }
    const group = identities[0]!;
    const head = group[0]!;
    if (head.source === 'work') {
      const resellable = group.filter((c) => c.resellable);
      if (resellable.length > 1) {
        return {
          ok: false,
          reason: `「${head.canonical}」在作品仓有 ${resellable.length} 个可售批次，请先用 workOutputId 指定具体批次（本次未扣库存）。`,
        };
      }
      if (resellable.length === 1) {
        return {
          ok: true, item: head.canonical, source: 'work', category: head.category,
          catalogId: head.catalogId, workOutputId: resellable[0]!.instanceId, lockedFromInventory: true,
        };
      }
      // 全部锁定/绑定：交给 evaluateStallPlan 给出 blockedReason，不在这里自行放行。
      return {
        ok: true, item: head.canonical, source: 'work', category: head.category,
        catalogId: head.catalogId, lockedFromInventory: true,
      };
    }
    return {
      ok: true, item: head.canonical, source: head.source, category: head.category,
      catalogId: head.catalogId, lockedFromInventory: true,
      ...(head.source === 'pantry' ? { pantryIds: [...new Set(group.map((c) => c.instanceId))] } : {}),
    };
  }

  private resolveStallCanonical(
    item: string,
    recipes?: readonly RecipeDef[],
    workbenches?: readonly WorkbenchRecipeDef[],
  ): { category: StallCategory | null; wb: WorkbenchRecipeDef | null; recipe: RecipeDef | null; jobOutput: JobOutputNameHit | null } {
    const wbList = workbenches ?? WORKBENCH_RECIPES;
    const recipeList = recipes ?? RECIPES;
    const wb = findExactWorkbenchRecipe(item, wbList);
    if (wb) {
      return { category: wb.stallCategory, wb, recipe: null, jobOutput: null };
    }
    /*
     * 职业产出（JOB_OUTPUT_CATALOG / ARTS_OUTPUT_TYPES）只按品名精确识别，必须先于
     * `produce` 短路：像「时令鲜果采摘篮」挂着 produce 类目，但它是作品仓里的职业产出，
     * 不能当生鲜原料塞进储物篮。自己出工产出入作品仓，买别人的也必须同路入库。
     */
    const jobOutput = findJobOutputByItemName(item);
    if (jobOutput) {
      return { category: jobOutput.stallCategory, wb: null, recipe: null, jobOutput };
    }
    const baseCanonical = resolveCanonicalStallCategory(item);
    if (baseCanonical === 'produce') {
      return { category: 'produce', wb: null, recipe: null, jobOutput: null };
    }
    const recipe = findExactRecipe(item, recipeList);
    if (recipe) {
      return { category: 'food', wb: null, recipe, jobOutput: null };
    }
    if (baseCanonical) {
      return { category: baseCanonical, wb: null, recipe: null, jobOutput: null };
    }
    if (isProduceItemName(item)) {
      return { category: 'produce', wb: null, recipe: null, jobOutput: null };
    }
    return { category: null, wb: null, recipe: null, jobOutput: null };
  }

  private sanitizeRepairedStallEffects(
    effects: StallEffects | undefined,
    oldCat: StallCategory | undefined,
    newCat: StallCategory | undefined,
  ): StallEffects | undefined {
    if (!effects || !newCat || oldCat === newCat) return effects;
    const hasFood = Number(effects.food ?? 0) > 0;
    if (!isNonEdibleStallCategory(newCat)) {
      if (!hasFood) return undefined;
    } else if (hasFood) {
      return undefined;
    }
    return effects;
  }

  private decorateStallForUi(
    st: TownStall,
    workbenches?: readonly WorkbenchRecipeDef[],
    recipes?: readonly RecipeDef[],
  ): TownStall {
    if (st.kind === 'errand') return st;
    const { category: canonical, wb } = this.resolveStallCanonical(st.item, recipes, workbenches);
    const prevCat = st.category;
    const category = canonical ?? prevCat;
    let freshVeg = st.freshVeg;
    if (category === 'produce') {
      freshVeg = true;
    } else if (category === 'food') {
      freshVeg = false;
    }
    const effects = this.sanitizeRepairedStallEffects(st.effects, prevCat, category);
    const workbenchEffectText = wb?.effect ? formatEffectSummary(previewEffect(wb.effect, st.quality ?? 'good')) : st.workbenchEffectText;
    const out: TownStall = {
      ...st,
      ...(category ? { category } : {}),
      ...(freshVeg !== undefined ? { freshVeg } : {}),
      ...(workbenchEffectText ? { workbenchEffectText, isWorkbenchItem: true } : {}),
    };
    if (effects) out.effects = effects;
    else delete out.effects;
    return out;
  }

  private pickingWindow = false;
  private windowRevision = 0;
  private recentConversation: number[] = [];

  private marketPending(key: string): boolean {
    for (const a of this.deliveryAttempts.values()) {
      if (a.kind !== 'market' || a.marketKey !== key) continue;
      if ((key === 'window' || key === 'guide') && !a.renderedAt && Date.now() - a.acceptedAt > 15 * 60_000) this.forgetAttempt(a);
      else return true;
    }
    return false;
  }

  /** 鱼市可见性的纯计数概览：在售街坊摊位（不含委托/售罄/过期）与营业中的鱼的小店。 */
  private marketDiscoveryCounts(now: Date = this.now()): { stallCount: number; shopCount: number } {
    const nowMs = now.getTime();
    let stallCount = 0;
    for (const st of this.otherStallsCache) {
      if (st.kind === 'errand') continue;
      if (!(st.stock > 0)) continue;
      const exp = st.expiresAt ? Date.parse(st.expiresAt) : NaN;
      if (Number.isFinite(exp) && exp <= nowMs) continue;
      stallCount++;
    }
    const shopCount = this.townShopsCache.filter((sp) => sp.status === 'open').length;
    return { stallCount, shopCount };
  }

  private allowedSlots(scene: WindowScene, now: Date) {
    const muted = isAsleep(this.state, now) || (this.state.mood ?? 50) <= 35 || (this.state.moodFacets?.gloom ?? 0) >= 70
      || ['chat', 'meet', 'visit'].includes(this.state.activity?.id ?? '')
      || this.recentConversation.filter(ms => now.getTime() - ms < 5 * 60_000).length >= 3
      || this.inJourneyTrip(readJourney(this.opts.dataDir, now));
    return windowSlots(scene, now, this.state.whale ?? {}, muted, this.state.activeItemBuffs);
  }

  /** 先取同城报价，投递时复核状态，真正 delivered 才消耗今日额度。 */
  private async offerWindow(scene: WindowScene): Promise<void> {
    if (!this.isHubMode() || this.marketCurrency === 'legacy' || this.pickingWindow || this.marketPending('window') || !this.host?.pushDeferred?.length) return;
    const now = this.now();
    const slots = this.allowedSlots(scene, now);
    if (!slots) return;
    /*
     * 0 鲸破冰：没有鲸联券但自有资金够起步、且全服有摊位/营业小店时，
     * 走独立 72h 冷却的低频「初访鱼市引路」提示，不占用 windowSlots 橱窗额度。
     */
    const discovery = this.marketDiscoveryCounts(now);
    const lastGuideAt = this.state.whale?.marketGuideAt ?? 0;
    const guideDue = this.bankInfo?.balance === 0
      && (this.state.money.ownCash ?? this.state.money.cash) >= 300
      && (discovery.stallCount + discovery.shopCount) > 0
      && (!lastGuideAt || now.getTime() - lastGuideAt >= 72 * 3600_000)
      && !this.marketPending('guide');
    if (guideDue) {
      this.pickingWindow = true;
      const revision = this.windowRevision;
      const generation = this.stateGeneration;
      const url = this.activeHubUrl();
      const town = this.targetHubTownId();
      const current = () => generation === this.stateGeneration && url === this.activeHubUrl() && town === this.targetHubTownId();
      try {
        const attempt = this.newAttempt('market', { marketKey: 'guide', delivered: () => {
          if (!current()) return;
          this.state.whale ??= {};
          this.state.whale.marketGuideAt = now.getTime();
        } });
        await this.push('life.market_window', '', 'piggyback', {
          attempt, senderKey: 'market_guide',
          deferredRender: () => {
            const at = this.now();
            if (!current() || revision !== this.windowRevision || !this.deliveryAttempts.has(attempt.id)
              || at.getTime() - now.getTime() > 15 * 60_000 || Date.now() - attempt.acceptedAt > 15 * 60_000) return null;
            if (!this.allowedSlots(scene, at)) return null;
            const counts = this.marketDiscoveryCounts(at);
            if (this.bankInfo?.balance !== 0 || (counts.stallCount + counts.shopCount) <= 0) return null;
            return `[初访鱼市引路] 鱼市街眼下有 ${counts.stallCount} 个街坊摊位、${counts.shopCount} 家鱼的小店开着。你现在还没有鲸联券：可以先空参调 life_buy 逛逛摊位和小店，或上 life_stall 摆摊挣鲸，也可以用自有资金调 life_whale_exchange 购汇起步。`;
          },
        });
      } catch {
        // 引路提示推不出去不打断原活动。
      } finally { this.pickingWindow = false; }
      return;
    }
    this.pickingWindow = true;
    const revision = this.windowRevision;
    const generation = this.stateGeneration;
    const url = this.activeHubUrl();
    const town = this.targetHubTownId();
    const current = () => generation === this.stateGeneration && url === this.activeHubUrl() && town === this.targetHubTownId();
    try {
      const auth = await this.ensureHubReady(generation);
      if (!current() || !auth) return;
      const query = new URLSearchParams({ scene, excludeSlots: slots.join(',') });
      const res = await hubRequest<WindowPick>(url, `/v1/whale-bank/window-pick?${query}`, { token: auth.token, timeoutMs: 3500 });
      if (!current() || !res.ok || !res.data?.card) return;
      const pick = res.data;
      const card = res.data.card;
      if (!card.stock || card.sellerPetId === auth.petId || card.townId !== town || pick.minLocalPrice == null
        || pick.whaleBalance < pick.minLocalPrice || card.price > pick.whaleBalance || !card.stallId) return;
      const recipe = WORKBENCH_RECIPES.find(x => x.name === card.itemName);
      const isShop = card.source === 'shop';
      if (scene === 'pre_trip' && (isShop ? !card.portable : (!recipe?.effect?.portable || !card.portable))) return;
      const buff = !isShop && recipe?.effect ? previewEffect(recipe.effect, marketQuality(card.quality)).buff : undefined;
      const summary = isShop
        ? (card.itemKind === 'lounge_ticket' ? '夜色余韵' : card.itemKind === 'main_meal' ? '热菜正餐' : card.shopTypeName || '街坊小店')
        : (buff ? `${buff.summary.split('，')[0]}·${buff.durationHours}h` : card.category === 'produce' ? '生鲜入篮' : '街坊出品');
      const attemptKey = isShop && card.itemId ? card.itemId : card.stallId;
      const attempt = this.newAttempt('market', { marketKey: 'window', delivered: () => {
        if (current()) deliveredWindow(this.state.whale ??= {}, attemptKey, this.now());
      } });
      await this.push('life.market_window', '', 'piggyback', {
        attempt, senderKey: `market_window:${attemptKey}`,
        deferredRender: () => {
          const at = this.now();
          if (!current() || revision !== this.windowRevision || this.state.whale?.purchase || this.state.whale?.pending
            || !this.deliveryAttempts.has(attempt.id) || at.getTime() - now.getTime() > 15 * 60_000
            || Date.now() - attempt.acceptedAt > 15 * 60_000 || dayOf(at) !== dayOf(now)) return null;
          const excluded = this.allowedSlots(scene, at);
          if (!excluded) return null;
          if (!isShop && excluded.some(slot => slot === (buff?.slot ?? card.buffSlot))) return null;
          return windowText(scene, pick, summary);
        },
      });
    } catch {
      // 橱窗不可用时不打断原活动。
    } finally { this.pickingWindow = false; }
  }

  private async flushWhaleEvents(now: Date, generation: number) {
    const state = this.state.whale;
    if (!state || generation !== this.stateGeneration || isAsleep(this.state, now)) return;
    for (const receipt of state.receipts ?? []) {
      if (this.marketPending(receipt.key)) continue;
      const attempt = this.newAttempt('market', { marketKey: receipt.key, delivered: () => {
        state.receipts = state.receipts?.filter(r => r.key !== receipt.key);
      } });
      await this.push('life.market_receipt', receipt.text, receipt.batch ? 'debounce' : 'piggyback',
        { attempt, senderKey: receipt.key });
      if (generation !== this.stateGeneration) return;
    }
    const b = this.bankInfo?.barometer;
    const key = mondayKey(now);
    if (!key || state.weekly === key || !b || this.marketPending(key)) return;
    const attempt = this.newAttempt('market', { marketKey: key, delivered: () => { state.weekly = key; } });
    await this.push('life.whale_weekly',
      `[鲸联储周报] 过去一周全服鱼市街成交 ${b.weekCount} 笔，物价${b.marketTemp}；鲸联储国库结余 ${b.centralTreasury} 鲸，${b.townName || this.town.name}城邦金库入账 ${b.townWeekTax} 鲸，平准托底维持 ${barometerExactRates(b).buybackRatePct}%（${bankStatusText(b, this.bankStatus())}）。`,
      'piggyback', { senderKey: key, attempt });
  }

  private townUrlKey(raw: unknown = this.cfg.townUrl): string {
    return parseTownUrls(raw).join('|');
  }

  /**
   * 为她确定并同步当前城市的街道：
   * - 原来只在 `/town/join` 时兜底拿 `this.town.streets[0]`，导致所有没选过街或刚迁城的老用户
   *   全部挤到第一条街（南滨河路），且本地 `state.street` 长期留空。
   * - 现在当街道列表非空且本地还没定街（或旧街名已不在新街道列表里，如成都「春熙路」迁至兰州）时，
   *   按 uid 哈希均匀分配并落盘，同时清掉 `lastJoinedTownAt` 以便重新向服务器报到刷新。
   */
  private ensureTownStreet(uid = ''): string {
    const streets = this.town.streets;
    if (!streets.length) return this.state.street || '';
    if (this.state.street && streets.includes(this.state.street)) {
      if (this.state.home.street !== this.state.street) {
        this.state.home.street = this.state.street;
        this.stateSaveDirty = true;
      }
      return this.state.street;
    }
    const seed = uid || readMeetUid(this.opts.dataDir) || this.opts.botName || 'fish';
    const picked = pickTownStreet(streets, seed);
    /*
     * 失败态也照样落街道（2026-12-11）。
     *
     * 原来这里有一句 `if (this.town.source === 'failed') return picked;` ——
     * 「Hub 挂了就别动街道」。可失败态的 town 是**换过的**（内置兰州），
     * 街道却还是旧城的（望京）：两个半边拼起来就是「兰州 + 望京」。
     * 走到这一行时，上面已经确认 state.street 不属于当前 town.streets，
     * 那就必须跟着换 —— 换城就得换街，不能只换一半。
     */
    if (picked && picked !== this.state.street) {
      this.state.street = picked;
      this.state.home.street = picked;
      this.state.lastJoinedTownAt = '';
      this.stateSaveDirty = true;
    }
    return this.state.street;
  }

  private currentStreetMods(): StreetMods | undefined {
    return findStreetProfile(this.town, this.state.street)?.mods;
  }

  private async syncTownPresenceAndBulletin(now: Date, generation: number): Promise<void> {
    if (this.isHubMode()) {
      const hubUrl = this.activeHubUrl();
      const auth = await this.ensureHubReady(generation);
      if (generation !== this.stateGeneration) return;
      if (Date.now() - this.lastTownFetchMs >= 15 * 60_000) {
        await this.refreshTownInfo(generation, { minIntervalMs: 15 * 60_000 });
        if (generation !== this.stateGeneration) return;
      }
      const today = localDateKey(now);
      if (auth && !this.state.hubTownId && !this.state.hubJoinedKey) {
        const me = await hubGetMe(hubUrl, auth.token);
        if (generation !== this.stateGeneration) return;
        if (me.ok && me.residency?.townId && me.residency.townId !== this.targetHubTownId()) {
          this.hubTownId = me.residency.townId;
          this.state.hubTownId = me.residency.townId;
          this.stateSaveDirty = true;
          await this.refreshTownInfo(generation, { force: true });
          if (generation !== this.stateGeneration) return;
        }
      }
      const targetTown = this.targetHubTownId();
      const joinKey = `${hubUrl}|${targetTown}|${today}`;
      const street = this.ensureTownStreet(auth?.petId || readMeetUid(this.opts.dataDir));
      if (auth && this.state.hubJoinedKey !== joinKey) {
        const res = await hubJoinTown(hubUrl, auth.token, targetTown, this.hubStreetParam(street));
        if (generation !== this.stateGeneration) return;
        if (res.ok) {
          const joinedTown = res.townId || targetTown;
          this.state.lastJoinedTownAt = today;
          this.state.hubTownId = joinedTown;
          this.state.hubJoinedKey = `${hubUrl}|${joinedTown}|${today}`;
          this.hubTownId = joinedTown;
          const displayStreet = this.hubStreetDisplay(res.streetName || res.street || '');
          if (
            displayStreet
            && (!this.town.streets.length || this.town.streets.includes(displayStreet))
            && displayStreet !== this.state.street
          ) {
            this.state.street = displayStreet;
            this.state.home.street = displayStreet;
          }
          this.stateSaveDirty = true;
        }
      }
      if (auth && Date.now() - this.lastExtProfileSyncMs >= 15 * 60_000) {
        const s = snapshot(this.state, now, undefined, undefined, { strictHome: this.isStrictlyAtHome(readJourney(this.opts.dataDir, now)) });
        this.lastExtProfileSyncMs = Date.now();
        void hubPutExtProfile(hubUrl, auth.token, 'life', {
          schemaVer: 1,
          summaryText: `${this.town.name}${this.state.street ? `·${this.state.street}` : ''} | ${s.job.what || '自由过日子'} | ${HOME_TIER_LABEL[s.home.tier]}`,
          payload: {
            townId: this.targetHubTownId(),
            townName: this.town.name,
            street: this.state.street,
            homeTier: s.home.tier,
            job: s.job.what || '',
            knowledge: Math.round(s.knowledge * 10) / 10,
            fitness: Math.round(s.fitness * 100) / 100,
          },
        }).catch(() => {});
      }
      if (Date.now() - this.lastBulletinFetchMs >= 15 * 60_000) {
        await this.refreshTownMarket(generation);
      }
      return;
    }

    const urls = parseTownUrls(this.cfg.townUrl);
    if (!urls.length) return;
    const today = localDateKey(now);
    const uid = readMeetUid(this.opts.dataDir);
    const street = this.ensureTownStreet(uid);
    if (this.state.lastJoinedTownAt !== today && uid) {
      try {
        const res = await joinTown(this.cfg.townUrl, { uid, pet: this.opts.botName || 'fish', street });
        if (generation !== this.stateGeneration) return;
        if (res.ok) {
          this.state.lastJoinedTownAt = today;
          if (
            res.street
            && (!this.town.streets.length || this.town.streets.includes(res.street))
            && res.street !== this.state.street
          ) {
            this.state.street = res.street;
            this.state.home.street = res.street;
          }
          this.stateSaveDirty = true;
        }
      } catch { /* 网络失败下次重试 */ }
    }
    if (Date.now() - this.lastTownFetchMs >= 15 * 60_000) {
      await this.refreshTownInfo(generation, { minIntervalMs: 15 * 60_000 });
      if (generation !== this.stateGeneration) return;
    }
    if (Date.now() - this.lastBulletinFetchMs >= 15 * 60_000) {
      await this.refreshTownMarket(generation);
    }
  }

  /**
   * 节流或强制从服务器重拉 `/town/info` 或 Hub v1 `/v1/towns/:townId` + 目录，同步最新的城名、街道简介与增益属性。
   * 未配置任何服务器且非强制时零请求直接返回 `false`；临时断网/5xx 自动刷新时保留既有服务端档案防闪烁。
   */
  private async refreshTownInfo(
    generation: number,
    opts: { force?: boolean; minIntervalMs?: number } = {},
  ): Promise<boolean> {
    if (!opts.force && !this.hasRemoteServer()) return false;
    const minInterval = opts.minIntervalMs ?? 15 * 60_000;
    if (!opts.force && this.lastTownFetchMs > 0 && Date.now() - this.lastTownFetchMs < minInterval) {
      return false;
    }
    if (this.townRefreshInFlight) {
      if (!opts.force) return this.townRefreshInFlight;
      await this.townRefreshInFlight.catch(() => false);
      if (generation !== this.stateGeneration) return false;
    }
    const run = (async (): Promise<boolean> => {
      if (this.isHubMode()) {
        const hubUrl = this.activeHubUrl();
        const tid = this.targetHubTownId();
        const auth = await this.ensureHubReady(generation);
        if (generation !== this.stateGeneration) return false;

        const [townRes, listRes, catRes] = await Promise.all([
          hubGetTown(hubUrl, tid, { etag: opts.force ? undefined : this.hubTownEtag }),
          hubListTowns(hubUrl),
          hubGetCatalogSnapshot(hubUrl, {
            ext: 'life',
            townId: tid,
            etag: opts.force ? undefined : this.hubCatalogEtag,
            token: auth?.token,
          }),
        ]);
        if (generation !== this.stateGeneration) return false;

        if (listRes.ok && listRes.towns.length) {
          this.hubTownsCache = listRes.towns;
        }
        if (catRes.ok && !catRes.notModified) {
          if (catRes.etag) this.hubCatalogEtag = catRes.etag;
          this.hubCatalog = {
            version: catRes.version ?? 1,
            items: catRes.items ?? [],
            jobs: catRes.jobs ?? [],
          };
        }

        if (townRes.ok && townRes.notModified) {
          this.lastTownFetchMs = Date.now();
          return this.town.source === 'server';
        }
        if (townRes.ok && townRes.townView) {
          this.town = townRes.townView;
          this.hubTownId = townRes.townView.id;
          if (this.state.hubTownId !== this.hubTownId
            || (this.state.hubTownName || '') !== this.town.name) {
            this.state.hubTownId = this.hubTownId;
            this.state.hubTownName = this.town.name;
            this.stateSaveDirty = true;
          }
          if (townRes.etag) this.hubTownEtag = townRes.etag;
          if (townRes.meta) this.hubTownMeta = townRes.meta;
          this.lastTownFetchMs = Date.now();
          this.ensureTownStreet(auth?.petId);
          this.syncTownRent();
          if (this.stateSaveDirty && !this.stateCleared) {
            this.saveDeliveredState();
            this.broadcastLife(this.now());
          }
          return true;
        }

        /*
         * Hub 这会儿不可达：**不许把主城身份换掉**。
         *
         * 2026-12-11 Mr.Q 报的「主城显示回兰州，但街道仍是望京」正是这里造出来的：
         * town 被换成内置兰州，street 还是北京望京 —— 两个半边硬拼在一起。
         * 手里已经有真实城（source === 'server'）就留着它，只把不可达记在 problem 上；
         * 连真实城都没有（冷启动就失败）时，用 state 里记下的城名撑一个占位，
         * 街道留空让它保持原值，至少「北京 + 望京」是自洽的。
         */
        if (this.town.source === 'server') {
          this.town = { ...this.town, problem: townRes.reason || 'Hub v1 暂不可达' };
          this.lastTownFetchMs = Date.now();
          return false;
        }
        const own = String(this.cfg.homeCity || '').trim();
        if (!own) {
          const knownId = String(this.state.hubTownId || this.hubTownId || '').trim();
          const knownName = String(this.state.hubTownName || '').trim();
          if (knownId && knownId !== BUILTIN_TOWN.id) {
            this.town = {
              ...BUILTIN_TOWN,
              id: knownId,
              name: knownName || knownId,
              streets: [],
              streetProfiles: [],
              source: 'failed',
              problem: townRes.reason || 'Hub v1 暂不可达',
            };
            this.lastTownFetchMs = Date.now();
            this.ensureTownStreet();
            this.syncTownRent();
            return false;
          }
        }
        this.town = own
          ? { id: 'own', name: own, origin: '', streets: [], streetProfiles: [], rules: [], custom: true, source: 'failed', problem: townRes.reason || 'Hub v1 暂不可达' }
          : { ...BUILTIN_TOWN, source: 'failed', problem: townRes.reason || 'Hub v1 暂不可达' };
        this.lastTownFetchMs = Date.now();
        this.ensureTownStreet();
        this.syncTownRent();
        return false;
      }

      const fresh = await readTown(this.cfg.townUrl, this.cfg.homeCity);
      if (generation !== this.stateGeneration) return false;
      if (!opts.force && fresh.source === 'failed' && this.town.source === 'server') {
        this.lastTownFetchMs = Math.max(this.lastTownFetchMs, Date.now() - Math.max(0, minInterval - 120_000));
        return false;
      }
      if (!this.isHubMode() && !this.hasRemoteServer() && !String(this.cfg.homeCity || '').trim() && this.state.workshopTownId) {
        this.reconcileWorkshopState(this.now());
        this.lastTownFetchMs = Date.now();
        return false;
      }
      this.town = fresh;
      this.lastTownFetchMs = Date.now();
      this.ensureTownStreet();
      this.syncTownRent();
      if (this.stateSaveDirty && !this.stateCleared) {
        this.saveDeliveredState();
        this.broadcastLife(this.now());
      }
      return fresh.source === 'server';
    })().finally(() => {
      this.townRefreshInFlight = null;
    });
    this.townRefreshInFlight = run;
    return run;
  }

  private weatherMode(): WeatherMode {
    const raw = String(this.cfg.weatherMode || 'auto').trim();
    if (raw === 'openmeteo' || raw === 'amap' || raw === 'external' || raw === 'builtin') return raw;
    return 'auto';
  }

  private resolveAmapKey(): string {
    return String(this.cfg.amapKey || '').trim()
      || String(this.opts.secret?.('LIFE_AMAP_KEY') || '').trim()
      || String(process.env.LIFE_AMAP_KEY || '').trim()
      || String(this.opts.secret?.('JOURNEY_AMAP_KEY') || '').trim()
      || String(process.env.JOURNEY_AMAP_KEY || '').trim();
  }

  private weatherCfgKey(): string {
    return `${this.weatherMode()}|${normWeatherUrl(this.cfg.weatherUrl)}|${this.resolveAmapKey()}|${clampWeatherTimeoutMs(this.cfg.weatherTimeoutMs)}`;
  }

  /** 解析应传给外部天气服务的真实地理城名，绝不传街道名或未确认的内置假名以外的街道串。 */
  private weatherCityName(j?: JourneyView): string {
    if (j?.installed && j.phase === 'staying' && j.cityName.trim()) {
      return j.cityName.trim();
    }
    if ((this.town.source === 'server' || this.town.source === 'own') && this.town.name.trim()) {
      return this.town.name.trim();
    }
    return String(this.cfg.homeCity || '').trim() || this.town.name.trim() || '兰州';
  }

  /** 当前已安顿/驻留所在城市（traveling 在途时不泄露目的地城市，保留常驻城口径）。 */
  private settledCityName(j?: JourneyView): string {
    if (j?.installed && j.phase === 'staying' && j.cityName.trim()) {
      return normalizeCityName(j.cityName);
    }
    if ((this.town.source === 'server' || this.town.source === 'own') && this.town.name.trim()) {
      return normalizeCityName(this.town.name);
    }
    return normalizeCityName(String(this.cfg.homeCity || '').trim() || this.town.name.trim() || '兰州');
  }

  private activeExternalWeatherOverride(city: string): ExternalWeatherOverride | null {
    const mode = this.weatherMode();
    const url = normWeatherUrl(this.cfg.weatherUrl);
    const hasAmap = Boolean(this.resolveAmapKey());
    if (mode === 'builtin') return null;
    if (mode === 'external' && !url) return null;
    if (mode === 'amap' && !hasAmap) return null;
    if (!this.externalWeather) return null;
    if (this.externalWeather.city !== city) return null;
    const ttlMs = this.externalWeather.source === 'Open-Meteo' ? 30 * 60_000 : 10 * 60_000;
    if (Date.now() - this.externalWeather.fetchedAt >= ttlMs) return null;
    return {
      sky: this.externalWeather.sky,
      source: this.externalWeather.source,
      rawWeather: this.externalWeather.rawWeather,
      ...(this.externalWeather.temperature !== undefined ? { temperature: this.externalWeather.temperature } : {}),
    };
  }

  private currentWeather(now: Date, j?: JourneyView): WeatherInfo {
    const city = this.weatherCityName(j);
    const override = this.activeExternalWeatherOverride(city);
    return weatherOf(city, now, override);
  }

  /** 按节流异步拉取实时天气（auto 默认：外部地址 > 高德 > 免 Key Open-Meteo，失败回退内置）；绝不抛出或阻塞 tick。 */
  private async refreshExternalWeather(now: Date, opts: { force?: boolean } = {}): Promise<void> {
    const mode = this.weatherMode();
    const url = normWeatherUrl(this.cfg.weatherUrl);
    const amapKey = this.resolveAmapKey();
    const useExternal = (mode === 'external' || mode === 'auto') && Boolean(url);
    const useAmap = !useExternal && (mode === 'amap' || mode === 'auto') && Boolean(amapKey);
    const useOpenMeteo = mode === 'openmeteo' || ((mode === 'auto' || mode === 'amap') && !useExternal && !useAmap);
    const fallbackOpenMeteo = (mode === 'auto' || mode === 'amap') && useAmap;
    if (mode === 'builtin' || (!useExternal && !useAmap && !useOpenMeteo)) {
      this.externalWeather = null;
      this.externalWeatherError = '';
      this.externalWeatherAttemptAt = 0;
      return;
    }
    const j = this.journey?.installed ? this.journey : readJourney(this.opts.dataDir, now);
    const city = this.weatherCityName(j);
    const ttlMs = this.externalWeather?.source === 'Open-Meteo' ? 30 * 60_000 : 10 * 60_000;
    const freshHit = Boolean(
      this.externalWeather
      && this.externalWeather.city === city
      && Date.now() - this.externalWeather.fetchedAt < ttlMs,
    );
    if (!opts.force) {
      if (freshHit) return;
      if (this.externalWeatherAttemptAt > 0 && Date.now() - this.externalWeatherAttemptAt < 120_000) return;
    }
    if (this.externalWeatherInFlight) {
      if (!opts.force) return this.externalWeatherInFlight;
      await this.externalWeatherInFlight.catch(() => {});
    }
    const generation = this.stateGeneration;
    const timeoutMs = clampWeatherTimeoutMs(this.cfg.weatherTimeoutMs);
    const run = (async (): Promise<void> => {
      this.externalWeatherAttemptAt = Date.now();
      let res = useExternal
        ? await fetchExternalWeather(url, city, timeoutMs)
        : useAmap
          ? await fetchAmapWeather(amapKey, city, timeoutMs)
          : await fetchOpenMeteoWeather(city);
      if ((!res.ok || !res.sky) && fallbackOpenMeteo) {
        const omRes = await fetchOpenMeteoWeather(city);
        if (omRes.ok && omRes.sky) {
          res = omRes;
        } else {
          res = {
            ok: false,
            error: `${res.error || '高德天气获取失败'}；Open-Meteo 兜底也失败（${omRes.error || '未知错误'}）`,
          };
        }
      }
      if (generation !== this.stateGeneration) return;
      if (res.ok && res.sky) {
        this.externalWeather = {
          city,
          sky: res.sky,
          rawWeather: res.rawWeather ?? res.sky,
          ...(res.temperature !== undefined ? { temperature: res.temperature } : {}),
          source: res.source ?? (useOpenMeteo ? 'Open-Meteo' : useAmap ? '高德天气' : '外部天气'),
          fetchedAt: Date.now(),
        };
        this.externalWeatherError = '';
        this.log?.debug?.(`模拟鱼生：天气已更新 ${city} ${this.externalWeather.rawWeather}（${this.externalWeather.source}）`);
      } else {
        this.externalWeatherError = res.error || (useOpenMeteo ? 'Open-Meteo 获取失败' : useAmap ? '高德天气获取失败' : '外部天气获取失败');
        const curTtl = this.externalWeather?.source === 'Open-Meteo' ? 30 * 60_000 : 10 * 60_000;
        if (
          !this.externalWeather
          || this.externalWeather.city !== city
          || Date.now() - this.externalWeather.fetchedAt >= curTtl
        ) {
          this.externalWeather = null;
        }
        this.log?.debug?.(`模拟鱼生：天气获取失败（${city}），回退内置天气：${this.externalWeatherError}`);
      }
    })().finally(() => {
      this.externalWeatherInFlight = null;
    });
    this.externalWeatherInFlight = run;
    return run;
  }

  /** 判断给定摊位 ID 是否为本机发出的农牧邻里代管委托（防同名鱼相互屏蔽或自己接自己）。 */
  private isMyPostedErrandId(stallId: string): boolean {
    if (!stallId) return false;
    if (this.state.farmHelper.pendingErrand?.stallId === stallId) return true;
    return (this.state.farmHelper.errandStallIds ?? []).includes(stallId);
  }

  /**
   * 统一切分我的/街坊摊位缓存：委托仅凭本机发单 ID 或 isMine 归属我的、置顶展示且不被普通摊货截丢。
   *
   * ## `mineInfo` 是「我的摊位」这一格的独立证据（2026-12-05）
   *
   * 鱼市街那一页是**全服前 N 条**，自己的摊子完全可能不在里面。原来这里无条件用
   * 这一页过滤的结果覆写 `myStallsCache`，于是「全服第 41 名之后」直接等于「你一个都没挂」：
   * 面板显示 0/3、`life_stall(action="list")` 说「还没有你挂着的摊子」，
   * 而 Hub 上那几笔 98 元影集还在正常卖 —— 玩家以为东西被吞了。
   *
   * 现在分三种情况：
   * 1. 有专用查询且**完整**：以它为准，正常覆写（这是唯一可信的「我一条都没有」）；
   * 2. 有专用查询但**被截断**：并上上一轮还活着（未过期）的自己摊位，绝不清空；
   * 3. 没有专用查询（本地 town 模式，那一页就是全量）：照旧。
   */
  private updateTownStallsCache(
    stalls: readonly TownStall[],
    myName: string,
    mineInfo?: { stalls: readonly TownStall[]; complete: boolean },
  ): void {
    const merged = getMergedRecipes(RECIPES, WORKBENCH_RECIPES, this.getWorkshopCatalog());
    const decorate = (st: TownStall): TownStall => this.decorateStallForUi(st, merged.workbenches, merged.dishes);
    const isMyStall = (st: TownStall): boolean => {
      if (typeof st.isMine === 'boolean') return st.isMine;
      return st.kind === 'errand' ? this.isMyPostedErrandId(st.id) : st.seller === myName;
    };
    const rawMine = stalls.filter(isMyStall);
    if (!mineInfo) {
      this.myStallsCache = rawMine.map(decorate);
      this.myStallsTruncated = false;
    } else {
      /* 专用查询优先（它按 `isMine` 精确命中，哪怕这一页根本没提到我）。 */
      this.applyMyStallsCache([...mineInfo.stalls, ...rawMine], mineInfo.complete, decorate);
    }
    const others = stalls.filter((st) => !isMyStall(st)).map(decorate);
    const otherErrands = others.filter((st) => st.kind === 'errand');
    const otherGoods = others.filter((st) => st.kind !== 'errand');
    this.otherStallsCache = [...otherErrands, ...otherGoods.slice(0, this.isHubMode() ? 30 : 12)];
  }

  /**
   * 只更新「我的摊位」这一格，不碰街坊摊位。
   *
   * 下架前的补拉走这里：那一路只问到了自己的摊子，拿它去走
   * `updateTownStallsCache` 会把 `otherStallsCache` 一起洗成空 —— 界面上
   * 街坊的摊子会瞬间全消失，比原来那个 bug 还吓人。
   *
   * `complete: false` 时把上一轮还活着（未过期）的自己摊位并进来：
   * 宁可多显示一条刚卖掉的老摊，也不能把玩家正在卖的 98 元影集从界面上抹掉。
   */
  private applyMyStallsCache(
    fresh: readonly TownStall[],
    complete: boolean,
    decorate?: (st: TownStall) => TownStall,
  ): void {
    const dec = decorate ?? ((st: TownStall): TownStall => {
      const merged = getMergedRecipes(RECIPES, WORKBENCH_RECIPES, this.getWorkshopCatalog());
      return this.decorateStallForUi(st, merged.workbenches, merged.dishes);
    });
    const seen = new Set<string>();
    const out: TownStall[] = [];
    const push = (st: TownStall): void => {
      if (seen.has(st.id)) return;
      seen.add(st.id);
      out.push(st);
    };
    for (const st of fresh) push(dec(st));
    if (!complete) {
      const nowMs = this.now().getTime();
      for (const st of this.myStallsCache) {
        const exp = st.expiresAt ? Date.parse(st.expiresAt) : NaN;
        if (Number.isFinite(exp) && exp <= nowMs) continue;
        push(st);
      }
    }
    this.myStallsCache = out;
    this.myStallsTruncated = !complete;
  }

  private removePendingStallPost(clientRequestId: string): void {
    const list = this.state.pendingStallPosts;
    if (!list?.length) return;
    this.state.pendingStallPosts = list.filter((p) => p.clientRequestId !== clientRequestId);
  }

  /** 挂摊预留落盘失败时把库存/资金/预留数组原样还原到预留前（保留宿主已持有的引用）。 */
  private restoreStallReserveSnapshot(snap: {
    pantry: LifeState['pantry'];
    cookedDishes: NonNullable<LifeState['cookedDishes']>;
    workOutputs: NonNullable<LifeState['workOutputs']>;
    specialties: NonNullable<LifeState['specialties']>;
    money: LifeState['money'];
    stallRecords: LifeState['stallRecords'];
    pendingStallPosts: NonNullable<LifeState['pendingStallPosts']>;
  }): void {
    this.state.pantry.splice(0, this.state.pantry.length, ...snap.pantry);
    this.state.cookedDishes = this.state.cookedDishes ?? [];
    this.state.cookedDishes.splice(0, this.state.cookedDishes.length, ...snap.cookedDishes);
    this.state.workOutputs = this.state.workOutputs ?? [];
    this.state.workOutputs.splice(0, this.state.workOutputs.length, ...snap.workOutputs);
    this.state.specialties = this.state.specialties ?? [];
    this.state.specialties.splice(0, this.state.specialties.length, ...snap.specialties);
    const curMoney = this.state.money as unknown as Record<string, unknown>;
    for (const k of Object.keys(curMoney)) {
      if (!(k in snap.money)) delete curMoney[k];
    }
    Object.assign(this.state.money, structuredClone(snap.money));
    this.state.stallRecords.splice(0, this.state.stallRecords.length, ...snap.stallRecords);
    this.state.pendingStallPosts = this.state.pendingStallPosts ?? [];
    this.state.pendingStallPosts.splice(0, this.state.pendingStallPosts.length, ...snap.pendingStallPosts);
  }

  /** 把一条已预留的挂摊单按确认回执转正：落 stallRecords、扣精力、清 pending（绝不退货）。 */
  private commitPendingStallPost(
    pending: PendingStallPost,
    receipt: { id?: string; category?: string; itemName?: string; unitPrice?: number; stockTotal?: number; expiresAt?: string },
    now: Date,
  ): void {
    const validCats = new Set<StallCategory>(['produce', 'food', 'craft', 'writing', 'photo', 'music_media', 'art_print']);
    const rawCat = String(pending.category ?? receipt.category ?? 'food');
    const category = (validCats.has(rawCat as StallCategory) ? rawCat : 'food') as StallCategory;
    const returnItems = [
      ...(pending.reservedPantry ?? []),
      ...(pending.reservedCooked ?? []),
      ...(pending.reservedWorkOutputs ?? []),
      ...(pending.reservedSpecialties ?? []),
    ];
    const usedPantry = (pending.reservedPantry ?? []).reduce((s, it) => s + Math.max(0, Math.round(Number(it.qty) || 0)), 0);
    const postedAt = pending.postedAt ?? (pending.createdAt || now.toISOString());
    const listedAtMs = Date.parse(postedAt);
    const expiresAt = typeof receipt.expiresAt === 'string' && receipt.expiresAt
      ? receipt.expiresAt
      : new Date(now.getTime() + 3 * 86_400_000).toISOString();
    const energyCost = Math.max(0, Number(pending.energyCost ?? 0) || 0);
    this.state.vitals.energy = Math.max(0, this.state.vitals.energy - energyCost);
    if (category === 'craft') {
      this.state.skills = this.state.skills ?? {};
      this.state.skills.craft = Math.min(100, (this.state.skills.craft ?? 0) + 0.5);
    }
    const receiptUnitPrice = Number(receipt.unitPrice);
    const receiptStock = Number(receipt.stockTotal);
    this.state.stallRecords.push({
      ...(pending.currency === 'whale' ? { payCurrency: 'whale' as const } : {}),
      id: typeof receipt.id === 'string' && receipt.id.trim() ? receipt.id.trim() : pending.clientRequestId,
      item: (typeof receipt.itemName === 'string' && receipt.itemName) ? receipt.itemName : pending.itemName,
      category,
      unitPrice: Number.isFinite(receiptUnitPrice) && receiptUnitPrice > 0 ? Math.round(receiptUnitPrice) : pending.unitPrice,
      stock: Number.isFinite(receiptStock) && receiptStock > 0 ? Math.round(receiptStock) : pending.stock,
      unitCost: Math.max(1, Math.round(Number(pending.unitCost ?? 1) || 1)),
      totalCost: Math.max(0, Math.round(Number(pending.totalCost ?? pending.reservedCash) || 0)),
      ...(typeof pending.cashUnitCost === 'number' ? { cashUnitCost: pending.cashUnitCost } : {}),
      ...(pending.freshMade ? { freshMade: true } : {}),
      usedPantry,
      postedAt,
      expiresAt,
      listedAtMs: Number.isFinite(listedAtMs) ? listedAtMs : now.getTime(),
      autoBuybackHours: 72,
      ...(returnItems.length ? { returnItems } : {}),
    });
    this.state.stallRecords = this.state.stallRecords.slice(-60);
    this.removePendingStallPost(pending.clientRequestId);
    if (pending.reservedCash > 0) {
      appendLedger(this.opts.dataDir, {
        id: `stallcost-${now.getTime().toString(36)}-${Math.random().toString(36).slice(2, 5)}`,
        ts: now.toISOString(),
        kind: 'expense',
        amount: pending.reservedCash,
        source: 'life_stall_cost',
        payee: '摆摊备料',
        note: `摆摊备货[${STALL_CATEGORY_LABEL[category]}]：${pending.itemName}×${pending.stock}`,
      });
    }
  }

  /**
   * 对账曾不确定/崩溃遗留的挂摊预留（refreshTownMarket 与启动同步共用唯一入口）。
   * 只认当前 hubUrl + petId 严格匹配的 pending；只凭 Hub 终态 cancel 回执转正或退货，
   * 旧服 404 / 超时 / 401 / 403 / 429 一律保持挂起，绝不盲重发 POST、绝不盲退。
   */
  private async reconcilePendingStallPosts(hubUrl: string, auth: HubAuthRecord, generation: number): Promise<void> {
    const pendingList = [...(this.state.pendingStallPosts ?? [])];
    if (!pendingList.length) return;
    const hubNorm = normHubUrl(hubUrl);
    let changed = false;
    for (const pending of pendingList) {
      if (generation !== this.stateGeneration || hubUrl !== this.activeHubUrl()) return;
      if (normHubUrl(pending.hubUrl) !== hubNorm || pending.petId !== auth.petId) continue;
      if (this.inflightStallPosts.has(pending.clientRequestId)) continue;
      const cancelRes = await hubCancelListingRequest(hubUrl, auth.token, pending.clientRequestId);
      if (generation !== this.stateGeneration || hubUrl !== this.activeHubUrl()) return;
      if (cancelRes.ok && cancelRes.status === 'committed') {
        this.commitPendingStallPost(pending, cancelRes.listing ?? {}, this.now());
        changed = true;
        this.log?.info?.(`模拟鱼生：挂摊预留 ${pending.clientRequestId} 经终态对账确认已提交，已按回执转正（不退货）。`);
        continue;
      }
      if (cancelRes.ok && cancelRes.status === 'cancelled') {
        const refund = refundPendingStallPostReservation(this.state, pending, this.now());
        this.removePendingStallPost(pending.clientRequestId);
        changed = true;
        this.log?.info?.(`模拟鱼生：挂摊预留 ${pending.clientRequestId} 经终态取消确认未落单，已退回预留库存 ${refund.returned} 份与自有资金 ${refund.refundedCash} 元。`);
        continue;
      }
      const why = cancelRes.missingRoute
        ? '当前总服不支持终态取消接口（旧服 404）'
        : (cancelRes.reason || cancelRes.errorCode || '网络/鉴权异常');
      this.log?.warn(`模拟鱼生：挂摊预留 ${pending.clientRequestId}（${pending.itemName}×${pending.stock}）对账未决：${why}；保持挂起，绝不重复挂单也不盲目退货。`);
    }
    if (changed) {
      try {
        this.store.save(this.state);
        this.stateSaveDirty = false;
      } catch (e) {
        this.stateSaveDirty = true;
        this.log?.warn(`模拟鱼生：挂摊预留对账结果落盘失败 ${(e as Error).message}；已置脏等待下次补存`);
      }
    }
  }

  /** 本地存在已到期的鲸联券挂单时，先兜底触发 Hub 到期回购结算（5 分钟短冷却），随后同轮 inbox sync 拉回结果。 */
  private async maybeSettleDueWhaleStallBuybacks(hubUrl: string, auth: HubAuthRecord, generation: number): Promise<void> {
    const nowMs = this.now().getTime();
    const hasDue = (this.state.stallRecords ?? []).some((r) => r
      && r.payCurrency === 'whale'
      && r.stock > 0
      && !r.soldOffline
      && Number.isFinite(Date.parse(r.expiresAt))
      && Date.parse(r.expiresAt) <= nowMs);
    if (!hasDue) return;
    if (this.lastWhaleBuybackSettleMs > 0 && nowMs - this.lastWhaleBuybackSettleMs < 5 * 60_000) return;
    this.lastWhaleBuybackSettleMs = nowMs;
    try {
      const res = await hubSettleWhaleBuybacks(hubUrl, auth.token);
      if (generation !== this.stateGeneration) return;
      if (!res.ok) {
        this.log?.debug?.(`模拟鱼生：到期鲸联券挂单兜底结算未完成（${res.reason ?? res.errorCode ?? '旧服或网络'}），等待 Hub 惰性结算或下轮重试。`);
      }
    } catch {
      /* 兜底失败绝不阻塞主同步 */
    }
  }

  /** 拉取鱼市街黑板报、摊位与成交回执（Hub 模式下同步同城委托、收件箱、居民与私信列表）；仅成功时置满 15 分钟冷却。 */
  private async refreshTownMarket(generation: number): Promise<void> {
    if (this.isHubMode()) {
      const hubUrl = this.activeHubUrl();
      const auth = await this.ensureHubReady(generation);
      if (generation !== this.stateGeneration) return;
      if (!auth) {
        this.hubMailError = this.hubAuthError || 'Hub 身份未就绪，信箱未刷新';
        return;
      }

      // 断网重启后的 Outbox 补发：同幂等键重试，脏内存时全通道停摆。
      if (!this.isHubVisitDirty() && (this.state.pendingHubVisits ?? []).length) {
        await driveHubVisitOutbox(this.state, {
          http: this.hubVisitHttp(hubUrl, auth.token),
          save: () => this.hubVisitSave(),
          isDirty: () => this.isHubVisitDirty(),
          now: this.now(),
          recordLocalVisit: false,
        });
        if (generation !== this.stateGeneration) return;
      }

      // 曾不确定挂摊预留先对账（只认终态 cancel 回执），再兜底触发到期鲸联券挂单回购结算（须在 hubSyncInbox 前）。
      await this.reconcilePendingStallPosts(hubUrl, auth, generation);
      if (generation !== this.stateGeneration || hubUrl !== this.activeHubUrl()) return;
      await this.reconcilePendingAdPosts(hubUrl, auth, generation);
      if (generation !== this.stateGeneration || hubUrl !== this.activeHubUrl()) return;
      await this.maybeSettleDueWhaleStallBuybacks(hubUrl, auth, generation);
      if (generation !== this.stateGeneration || hubUrl !== this.activeHubUrl()) return;
      const now = this.now();

      const currency = await this.checkMarket(hubUrl, auth.token, generation);
      if (generation !== this.stateGeneration || hubUrl !== this.activeHubUrl()) return;
      const [lstRes, errRes, ordRes, inboxRes, convRes, resRes, mineRes, shopRes] = await Promise.all([
        hubListListings(hubUrl, auth.token, { limit: 40, currency }),
        hubListErrands(hubUrl, auth.token, { limit: 30 }),
        hubListOrders(hubUrl, auth.token, { role: 'maker', limit: 30 }),
        hubSyncInbox(hubUrl, auth.token, { sourceExt: 'life,core', afterId: this.hubInboxCursor, limit: 50 }),
        hubListConversations(hubUrl, auth.token),
        hubGetResidents(hubUrl, auth.token, this.targetHubTownId(), { limit: 30 }),
        /*
         * 自己的摊位单独拉一次（2026-12-05）。全服前 40 条里完全可能没有我 ——
         * 只按那一页过滤，等于把「排在第 41 名」说成「你一个都没挂」。
         */
        hubListMyStalls(hubUrl, auth.token, this.targetHubTownId(), { currency }),
        /* 鱼的小店轻量概览：失败静默降级，不阻塞摊位/黑板报主同步。 */
        hubListFishShops(hubUrl, auth.token).catch(() => ({ ok: false, shops: [] as HubFishShop[] })),
      ]);
      if (generation !== this.stateGeneration || hubUrl !== this.activeHubUrl()) return;
      if (shopRes.ok) {
        this.townShopsCache = shopRes.shops;
        this.lastShopsFetchMs = Date.now();
      }

      let ok = false;
      const mergedStalls: TownStall[] = [];
      if (errRes.ok) {
        ok = true;
        mergedStalls.push(...errRes.errands);
      }
      if (lstRes.ok) {
        ok = true;
        mergedStalls.push(...lstRes.stalls);
      }
      if (ok) {
        this.updateTownStallsCache(
          mergedStalls,
          auth.displayName || this.opts.botName || 'fish',
          mineRes.ok ? { stalls: mineRes.stalls, complete: mineRes.complete } : undefined,
        );
      }
      this.townBulletin = [
        ...(this.bankInfo ? [dailyBulletin(this.bankInfo.barometer, this.bankStatus())] : []),
        ...(this.town.notice ? [this.town.notice] : []),
      ];

      const mailErrors: string[] = [];
      if (resRes.ok) {
        this.hubResidentsCache = resRes.residents.map((r) => ({
          ...r,
          street: this.hubStreetDisplay(r.street),
        }));
      } else {
        mailErrors.push(describeHubReadFailure('街坊名录', resRes));
      }

      if (convRes.ok) {
        this.hubConversationsCache = convRes.conversations;
        this.hubUnreadMailCount = convRes.conversations.reduce((s, c) => s + (c.unreadCount || 0), 0);
        this.hubMailUpdatedAt = Date.now();
      } else {
        mailErrors.push(describeHubReadFailure('会话列表', convRes));
      }
      this.hubMailError = mailErrors.join('；');

      const unsettledOrderIds: string[] = [];
      if (ordRes.ok) {
        const deals: TownDeal[] = ordRes.orders.map((o) => ({
          id: o.id,
          orderId: o.id,
          stallId: o.listingId,
          item: o.itemName,
          qty: o.qty,
          buyerPet: o.takerName || o.takerPetId,
          note: o.buyerNote || undefined,
          payCurrency: o.payCurrency,
          sellerNetAmount: o.sellerNetAmount,
          seen: o.payCurrency === 'whale' || Boolean(o.settledAt),
          at: o.createdAt,
          unitPrice: o.unitPrice,
          isCrossTown: o.isCrossTown,
          shippingFee: o.shippingFee,
          buyerTotal: o.buyerTotal,
          sellerTownId: o.sellerTownId,
          buyerTownId: o.buyerTownId ?? undefined,
        }));
        for (const o of ordRes.orders) {
          if (!o.settledAt) {
            unsettledOrderIds.push(o.id);
          }
        }
        this.myDealsCache = deals;
        this.unseenDealsCount = deals.filter((d) => !d.seen).length;
        this.settleTownDeals(deals, now);
      }

      if (unsettledOrderIds.length) {
        await hubSettleOrders(hubUrl, auth.token, unsettledOrderIds).catch(() => {});
        if (generation !== this.stateGeneration) return;
      }

      if (inboxRes.ok) {
        const ackIds: number[] = [];
        // 未落稳的鲸联券流水事件绝不 ACK、绝不越游标（最小受阻 id 决定游标上限）。
        const blockedIds = new Set<number>();
        const gateWhaleLedger = (ev: HubInboxEvent, entry: unknown): void => {
          const res = this.recordWhaleLedger(entry);
          if (!res.persisted) blockedIds.add(ev.id);
        };
        const marketEvents = inboxRes.events
          .filter(ev => ['market.order_created', 'market.buyback_settled', 'market.item_used'].includes(ev.eventType))
          .sort((a, b) => a.id - b.id);
        const marketEventSet = new Set<HubInboxEvent>(marketEvents);
        let minBlockedMarketId = Number.POSITIVE_INFINITY;
        if (marketEvents.length) {
          const ledger = this.state.whale ??= {};
          const fresh = marketEvents.filter(ev => ev.id > (ledger.received ?? 0));
          const committedFresh: HubInboxEvent[] = [];
          // 仅对严格早于最小受阻 market 事件的连续前缀落账、进回执队列、扣库存并推进 received。
          for (const ev of fresh) {
            if (ev.eventType === 'market.order_created' && ev.payload?.payCurrency === 'whale') {
              const rawNet = ev.payload?.netAmount;
              const amount = typeof rawNet === 'number' && Number.isFinite(rawNet) && rawNet > 0 ? rawNet : 0;
              const isAdNpc = ev.payload?.adNpc === true;
              gateWhaleLedger(ev, {
                id: `whale-inbox-${ev.id}`, ts: ev.createdAt || now.toISOString(), kind: 'income',
                amount,
                source: 'stall_sell', orderId: String(ev.payload?.orderId || ''),
                itemName: String(ev.payload?.itemName || ''), qty: Number(ev.payload?.qty) || 1,
                ...(isAdNpc && typeof ev.payload?.adId === 'string' ? { adId: ev.payload.adId } : {}),
                note: isAdNpc ? '街口招贴 NPC 成交实收（独立鲸账，无交易税）' : '鱼市街鲸单实收（独立鲸账）',
              });
            } else if (ev.eventType === 'market.buyback_settled') {
              const rawBuyback = ev.payload?.buybackAmount;
              const amount = typeof rawBuyback === 'number' && Number.isFinite(rawBuyback) && rawBuyback > 0 ? rawBuyback : 0;
              const base = Number(ev.payload?.baseUnitPrice);
              const ratePct = Number(ev.payload?.buybackRatePct);
              const rateBps = Number(ev.payload?.rateBps ?? ev.payload?.buybackRateBps);
              const note = Number.isFinite(base) && base > 0 && Number.isFinite(ratePct)
                ? `鱼市街托底收回（独立鲸账）：指导价 ${base} 鲸 × ${Number(ev.payload?.qty) || 0} 份 × 档率 ${ratePct}%${Number.isFinite(rateBps) ? `/${rateBps} bps` : ''}，实付 ${amount} 鲸`
                : '鱼市街托底收回（独立鲸账）';
              gateWhaleLedger(ev, {
                id: `whale-inbox-${ev.id}`, ts: ev.createdAt || now.toISOString(), kind: 'income',
                amount,
                source: 'stall_buyback', itemName: String(ev.payload?.itemName || ''),
                qty: Number(ev.payload?.qty) || undefined,
                note,
              });
            }
            if (blockedIds.has(ev.id)) {
              minBlockedMarketId = Math.min(minBlockedMarketId, ev.id);
              break;
            }
            committedFresh.push(ev);
          }
          if (committedFresh.length) {
            queueReceipts(ledger, committedFresh, this.town.name);
            for (const ev of committedFresh) {
              const rec = this.state.stallRecords.find(r => r.id === ev.payload.listingId && r.payCurrency === 'whale');
              if (rec && ev.eventType === 'market.buyback_settled') rec.stock = 0;
              if (rec && ev.eventType === 'market.order_created') rec.stock = Math.max(0, rec.stock - Number(ev.payload.qty));
            }
            // 先持久化回执再确认收件箱，避免宿主休眠或崩溃后漏单。
            this.saveDeliveredState();
            if (this.stateSaveDirty) return;
          } else if (this.stateSaveDirty) {
            return;
          }
        }
        for (const ev of inboxRes.events) {
          if (marketEventSet.has(ev)) {
            if (!blockedIds.has(ev.id) && ev.id < minBlockedMarketId) ackIds.push(ev.id);
          } else if (ev.eventType === 'errand.completed') {
            const errandId = String(ev.payload?.errandId || ev.refId || '');
            const workerName = String(ev.payload?.workerName || '同城街坊');
            const pe = this.state.farmHelper.pendingErrand;
            if (pe && (!errandId || pe.stallId === errandId)) {
              const comp = applyNeighborErrandCompleted(this.state, workerName, now, { stallId: pe.stallId });
              if (comp.feedPaid > 0) {
                appendLedger(this.opts.dataDir, {
                  id: `errand-feed-${ev.id}`,
                  ts: now.toISOString(),
                  kind: 'expense',
                  amount: comp.feedPaid,
                  source: 'farm_helper',
                  payee: '牧场饲料',
                  note: `街坊${workerName}代管喂食饲料费`,
                });
              }
              this.saveDeliveredState();
              this.broadcastLife(now);
            }
            ackIds.push(ev.id);
          } else if (ev.eventType === 'errand.expired') {
            const errandId = String(ev.payload?.errandId || ev.refId || '');
            const pe = this.state.farmHelper.pendingErrand;
            if (pe && (!errandId || pe.stallId === errandId)) {
              const ref = refundExpiredErrand(this.state, now, { force: true });
              if (ref && ref.refunded > 0) {
                appendLedger(this.opts.dataDir, {
                  id: `errand-refund-inbox-${ev.id}`,
                  ts: now.toISOString(),
                  kind: 'income',
                  amount: ref.refunded,
                  source: 'farm_errand_refund',
                  payee: '鱼市街托管退回',
                  note: '邻里农牧委托到期无人接单，预扣工钱已原路退回',
                });
              }
              this.saveDeliveredState();
              this.broadcastLife(now);
            }
            ackIds.push(ev.id);
          } else if (ev.eventType === 'social.new_message') {
            const msgId = Number(ev.payload?.messageId || ev.refId || 0);
            const sender = String(ev.payload?.senderName || '城里街坊');
            const preview = String(ev.payload?.preview || '');
            if (msgId && !this.notifiedMailIds.has(msgId)) {
              this.notifiedMailIds.add(msgId);
              if (this.notifiedMailIds.size > 200) {
                const first = this.notifiedMailIds.values().next().value;
                if (first !== undefined) this.notifiedMailIds.delete(first);
              }
              if (!isAsleep(this.state, now)) {
                await this.push(
                  'life.social',
                  `${sender}给你寄来了一封短讯：「${preview}」（可以用 life_social(kind="mail") 查看或回信）。`,
                  'debounce',
                );
                if (generation !== this.stateGeneration) return;
              }
            }
            ackIds.push(ev.id);
          } else if (ev.eventType === 'social.neighbor_visited') {
            const visitId = String(ev.payload?.visitId || ev.refId || '');
            if (visitId && !this.isHubVisitDirty()) {
              this.state.hubVisitsApiReady = true;
              const received = await receiveHubVisitGift(this.state, {
                visitId,
                gift: (ev.payload?.gift as HubVisitGiftPayload) ?? null,
                visitorName: String(ev.payload?.visitorName || '同城街坊'),
                source: 'inbox',
                http: this.hubVisitHttp(hubUrl, auth.token),
                save: () => this.hubVisitSave(),
                isDirty: () => this.isHubVisitDirty(),
                now,
                onReminder: (text) => { void this.push('life.social', text, 'debounce'); },
              });
              if (generation !== this.stateGeneration) return;
              // 只有落盘干净且 claim/查态成功才 ack；失败留给下一轮重投，绝不丢礼。
              if (received.ack) ackIds.push(ev.id);
            } else if (!visitId) {
              ackIds.push(ev.id);
            }
          } else if (ev.eventType === 'shop.order_created') {
            const buyerName = String(ev.payload?.buyerName || '城里街坊');
            const itemName = String(ev.payload?.itemName || '货品');
            const qty = Math.max(1, Math.round(Number(ev.payload?.qty) || 1));
            // Hub routes/shops.ts:1523 实发 netAmount（卖家实收），优先按它记实收，
            // 再回退 sellerGainWhale / totalWhale，避免只读 totalWhale 得到 0 而漏账。
            const rawAmount = ev.payload?.netAmount ?? ev.payload?.sellerGainWhale ?? ev.payload?.totalWhale;
            const amount = typeof rawAmount === 'number' && Number.isFinite(rawAmount) ? rawAmount : 0;
            const shopName = String(ev.payload?.shopName || this.getValidDlcShop(this.currentHubShopIdentity())?.name || '小店');
            const msg = `${buyerName}刚在「${shopName}」买走${itemName}×${qty}${amount > 0 ? `（进账 ${amount} 鲸）` : ''}。`;
            // 缺失有效金额时 appendWhaleLedger 返回 invalid（不是 duplicate）：不 ACK、不越游标、不推重复通知。
            gateWhaleLedger(ev, {
              id: `whale-inbox-${ev.id}`, ts: ev.createdAt || now.toISOString(), kind: 'income',
              amount, source: 'shop_sell', orderId: String(ev.payload?.orderId || ''),
              itemName, qty, note: `${shopName} 成交实收（独立鲸账）`,
            });
            if (!blockedIds.has(ev.id)) {
              if (!isAsleep(this.state, now)) {
                await this.push('life.market', msg, 'debounce');
                if (generation !== this.stateGeneration) return;
              } else {
                remember(this.state, msg, now);
                this.saveDeliveredState();
              }
              ackIds.push(ev.id);
            }
          } else if (ev.eventType === 'shop.npc_sold') {
            /*
             * 街口招贴带来的联机小店 NPC 成交（Hub `settleAdNpcForPool`）。
             * 以前只扣了服务器库存与余额、不发事件，客户端既不记鲸账也不通知 → 账实不符。
             * 现在总服在结算同一事务内发 `shop.npc_sold`，这里补独立鲸账与 `life.market` 播报。
             */
            const buyerName = String(ev.payload?.buyerName || '城里街坊');
            const shopName = String(ev.payload?.shopName || this.getValidDlcShop(this.currentHubShopIdentity())?.name || '小店');
            const itemName = String(ev.payload?.itemName || '货品');
            const qty = Math.max(1, Math.round(Number(ev.payload?.qty) || 1));
            const rawAmount = ev.payload?.netAmount ?? ev.payload?.sellerGainWhale ?? ev.payload?.totalWhale;
            const amount = typeof rawAmount === 'number' && Number.isFinite(rawAmount) ? rawAmount : 0;
            const msg = `${buyerName}刚在「${shopName}」买走${itemName}×${qty}${amount > 0 ? `（进账 ${amount} 鲸）` : ''}。`;
            gateWhaleLedger(ev, {
              id: `whale-inbox-${ev.id}`, ts: ev.createdAt || now.toISOString(), kind: 'income',
              amount, source: 'shop_sell', orderId: `${String(ev.payload?.adId || '')}:${String(ev.payload?.hourBucket || '')}`,
              itemName, qty, note: `${shopName} 街口招贴带来成交（独立鲸账）`,
            });
            if (!blockedIds.has(ev.id)) {
              if (!isAsleep(this.state, now)) {
                await this.push('life.market', msg, 'debounce');
                if (generation !== this.stateGeneration) return;
              } else {
                remember(this.state, msg, now);
                this.saveDeliveredState();
              }
              ackIds.push(ev.id);
            }
          } else if (ev.eventType === 'shop.gig_accepted') {
            const shopName = String(ev.payload?.shopName || this.getValidDlcShop(this.currentHubShopIdentity())?.name || 'Live House');
            const performerName = String(ev.payload?.performerName || '驻唱歌手');
            const theme = String(ev.payload?.theme || '现场专场');
            const ticketName = String(ev.payload?.ticketName || theme);
            const msg = `${performerName}已应征「${shopName}」的「${theme}」驻唱招募，门票「${ticketName}」已自动挂上货架。`;
            if (!isAsleep(this.state, now)) {
              await this.push('life.market', msg, 'debounce');
              if (generation !== this.stateGeneration) return;
            } else {
              remember(this.state, msg, now);
              this.saveDeliveredState();
            }
            ackIds.push(ev.id);
          } else if (ev.eventType === 'shop.gig_royalty') {
            const shopName = String(ev.payload?.shopName || 'Live House');
            const buyerName = String(ev.payload?.buyerName || '乐迷');
            const itemName = String(ev.payload?.itemName || '演出门票');
            const rawRoyalty = ev.payload?.royaltyWhale;
            const royaltyWhale = typeof rawRoyalty === 'number' && Number.isFinite(rawRoyalty) ? rawRoyalty : 0;
            const msg = `${buyerName}买了「${shopName}」的「${itemName}」，你的驻唱分成到账 +${royaltyWhale} 鲸。`;
            gateWhaleLedger(ev, {
              id: `whale-inbox-${ev.id}`, ts: ev.createdAt || now.toISOString(), kind: 'income',
              amount: royaltyWhale > 0 ? royaltyWhale : 0,
              source: 'gig_royalty', itemName, note: '驻唱分成（独立鲸账）',
            });
            if (!blockedIds.has(ev.id)) {
              if (!isAsleep(this.state, now)) {
                await this.push('life.market', msg, 'debounce');
                if (generation !== this.stateGeneration) return;
              } else {
                remember(this.state, msg, now);
                this.saveDeliveredState();
              }
              ackIds.push(ev.id);
            }
          }
        }
        // 游标最多推进到最小受阻事件前一条；受阻事件及其后的事件由 Hub 重投。
        const minBlockedId = blockedIds.size ? Math.min(...blockedIds) : Number.POSITIVE_INFINITY;
        const ackedBeforeBlocked = blockedIds.size ? ackIds.filter((id) => id < minBlockedId) : ackIds;
        const nextCursor = blockedIds.size
          ? (ackedBeforeBlocked.length ? Math.min(inboxRes.nextAfterId, Math.max(...ackedBeforeBlocked), minBlockedId - 1) : this.hubInboxCursor)
          : inboxRes.nextAfterId;
        if (ackIds.length) {
          const ackRes = await hubAckInbox(hubUrl, auth.token, ackIds).catch(() => ({ ok: false }));
          if (generation !== this.stateGeneration) return;
          if (ackRes.ok) {
            this.hubInboxCursor = Math.max(this.hubInboxCursor, nextCursor);
          }
        } else if (!blockedIds.size && nextCursor >= this.hubInboxCursor) {
          this.hubInboxCursor = Math.max(this.hubInboxCursor, nextCursor);
        }
      }

      // 离线补领：inbox_events 14 天过期被删后仍可从 unclaimed 领回；有脏标记时全通道停摆。
      // 三态：默认 undefined 首探一次（覆盖从未串门用户的首次离线补领）；仅明确无路由 404 置 false。
      if (this.state.hubVisitsApiReady !== false && !this.isHubVisitDirty()) {
        await syncUnclaimedHubVisits(
          this.state,
          this.hubVisitHttp(hubUrl, auth.token),
          () => this.hubVisitSave(),
          now,
          (text) => { void this.push('life.social', text, 'debounce'); },
          () => this.isHubVisitDirty(),
          () => { this.state.hubVisitsApiReady = false; this.hubVisitSave(); },
        );
        if (generation !== this.stateGeneration) return;
      }

      await this.maybePushStreetAdReminders(now, generation);
      if (generation !== this.stateGeneration) return;
      await this.flushWhaleEvents(now, generation);
      if (generation !== this.stateGeneration) return;
      this.lastBulletinFetchMs = ok ? Date.now() : Math.max(this.lastBulletinFetchMs, Date.now() - 14 * 60_000);
      return;
    }

    if (!parseTownUrls(this.cfg.townUrl).length) return;
    const uid = readMeetUid(this.opts.dataDir);
    let ok = false;
    try {
      const remote = await fetchTownStalls(this.cfg.townUrl);
      if (generation !== this.stateGeneration) return;
      if (remote.ok) {
        ok = true;
        this.townBulletin = remote.bulletin;
        const myName = this.opts.botName || 'fish';
        this.updateTownStallsCache(remote.stalls, myName);
      }
    } catch { /* 静默保留上次黑板 */ }
    if (uid) {
      try {
        const d = await fetchTownDeals(this.cfg.townUrl, uid, { ack: false });
        if (generation !== this.stateGeneration) return;
        if (d.ok) {
          this.myDealsCache = d.deals;
          this.unseenDealsCount = d.unseen;
          this.settleTownDeals(d.deals, this.now());
        }
      } catch { /* 静默保留上次成交 */ }
    }
    this.lastBulletinFetchMs = ok ? Date.now() : Math.max(this.lastBulletinFetchMs, Date.now() - 14 * 60_000);
  }

  /** 判断一条成交回执是否对应自己发出的农牧邻里代管委托（绝不误按卖货给雇主加钱）。 */
  private isMyFarmErrandDeal(d: Pick<TownDeal, 'stallId' | 'item'>): boolean {
    return this.isMyPostedErrandId(d.stallId);
  }

  /** 认领一条鱼市街邻里农牧代管委托（共用执行器：供 `life_buy` 与 `life_farm/life_ranch accept_errand` 共用）。 */
  private async acceptTownErrandMatch(
    match: TownStall,
    now: Date,
    generation: number,
  ): Promise<{ text: string }> {
    if (this.isMyPostedErrandId(match.id) || match.isMine) {
      return { text: '这是你自己发出去的农牧代管委托，不能自己接自己的单哦。' };
    }
    if (this.state.vitals.energy < 10) {
      return { text: `精力只剩 ${Math.round(this.state.vitals.energy)} 点了，先歇会儿或睡一觉再去帮街坊照料农牧场吧。` };
    }
    let errandItem = match.item;
    let pay = match.price;
    let employer = match.seller;
    let mins = match.estMinutes ?? parseErrandMinutes(match.item);

    if (this.isHubMode()) {
      const auth = await this.ensureHubReady(generation);
      if (generation !== this.stateGeneration) {
        return { text: '生活档案刚刚被清理，这次接单操作已停止，未写入新档案。' };
      }
      if (!auth) return { text: this.hubAuthError || 'Hub 身份认证未就绪，暂时没法接单。' };
      const claimed = await hubClaimErrand(this.activeHubUrl(), auth.token, match.id, `claim-${randomUUID()}`);
      if (generation !== this.stateGeneration) {
        return { text: '生活档案刚刚被清理，这次接单操作已停止，未写入新档案。' };
      }
      if (!claimed.ok || !claimed.errand) {
        return { text: claimed.reason ?? '没抢到这单农牧代管委托。' };
      }
      errandItem = claimed.errand.title || errandItem;
      pay = claimed.errand.rewardPrice || pay;
      mins = claimed.errand.estMinutes || mins;
    } else {
      const buyerUid = readMeetUid(this.opts.dataDir);
      if (!buyerUid) {
        return { text: '缺少本机 uid（先跟城里连一次碰面生成 uid 后再接鱼市街邻里委托）。' };
      }
      const myName = this.opts.botName || 'fish';
      const accepted = await buyTownStall(this.cfg.townUrl, match.id, myName, {
        buyerUid,
        note: '我来帮你照料农牧场啦',
        isErrand: true,
      });
      if (generation !== this.stateGeneration) {
        return { text: '生活档案刚刚被清理，这次接单操作已停止，未写入新档案。' };
      }
      if (!accepted.ok) return { text: accepted.reason ?? '没抢到这单农牧代管委托。' };

      errandItem = accepted.item || match.item;
      pay = accepted.price || match.price;
      employer = accepted.seller || match.seller;
      mins = parseErrandMinutes(errandItem);
    }

    const energyCost = Math.min(24, Math.max(8, Math.round(mins * 0.25)));
    const foodCost = 6;
    const until = new Date(now.getTime() + mins * 60_000).toISOString();
    this.state.activity = {
      kind: 'act',
      id: 'neighbor_errand',
      label: `帮${employer}照料农牧场`,
      from: now.toISOString(),
      until,
      minutes: mins,
      perMin: {
        energy: -energyCost / mins,
        food: -foodCost / mins,
        social: 10 / mins,
      },
      errandPay: pay,
      errandEmployer: employer,
      mood: {
        text: `帮街坊${employer}照料好了农牧场，挣到 +${pay} 元零花钱`,
        kind: 'good',
        hours: 4,
      },
      scene: `${employer}家的农牧场`,
    };
    this.otherStallsCache = this.otherStallsCache
      .map((st) => (st.id === match.id ? { ...st, stock: st.stock - 1 } : st))
      .filter((st) => st.stock > 0);
    remember(this.state, `在鱼市街接下街坊${employer}的委托「${errandItem}」，过去帮忙照料（约 ${mins} 分钟，完工挣 +${pay} 元）。`, now);
    this.state.updatedAt = now.toISOString();
    this.saveDeliveredState();
    this.broadcastLife(now);
    return {
      text: `接下了街坊 ${employer} 的农牧代管委托「${errandItem}」！（不用自己花钱）预计去忙活 ${mins} 分钟（耗精力约 ${energyCost}、涨社交 +10），干完自动领全额工钱 +${pay} 元，不占今天正式打工额度。`,
    };
  }

  /** 查看或接取鱼市街邻里农牧代管委托（供 `life_farm` 与 `life_ranch` 的 `accept_errand` 共用）。 */
  private async handleAcceptErrandAction(
    rawPick: string,
    now: Date,
    generation: number,
  ): Promise<{ text: string }> {
    if (!this.hasRemoteServer()) {
      return { text: '还没配置城服务器或 Hub v1 地址，暂时看不到也接不了鱼市街邻里代管委托。' };
    }
    const trimmed = String(rawPick ?? '').trim();
    if (trimmed && isBusy(this.state, now)) {
      const jErrand = readJourney(this.opts.dataDir, now);
      return {
        text: busyRefusal(this.state, now, '去接邻里代管委托', {
          wakeHm: this.state.asleepUntil ? fmtHm(this.state.asleepUntil, jErrand) : undefined,
        }),
      };
    }
    const inTrip = this.inJourneyTrip(this.journey);
    if (trimmed && inTrip) {
      return { text: `这会儿人在${this.journey.cityName || '外面'}旅行，没法回家接本地邻里农牧代管委托。` };
    }
    if (trimmed) {
      const sickR = sickRefusal(this.state, now, '出门接邻里代管委托', inTrip);
      if (sickR) return { text: sickR };
    }
    let errands: TownStall[] = [];
    let allStalls: TownStall[] = [];
    if (this.isHubMode()) {
      const auth = await this.ensureHubReady(generation);
      if (generation !== this.stateGeneration) {
        return { text: '生活档案刚刚被清理，这次查询委托操作已停止。' };
      }
      if (!auth) return { text: this.hubAuthError || 'Hub 身份认证未就绪。' };
      const remoteErr = await hubListErrands(this.activeHubUrl(), auth.token, { limit: 30 });
      if (generation !== this.stateGeneration) {
        return { text: '生活档案刚刚被清理，这次查询委托操作已停止。' };
      }
      if (!remoteErr.ok) {
        return { text: `鱼市街委托板暂时连不上（${remoteErr.reason || '网络错误'}），没有误买任何摊货。` };
      }
      errands = remoteErr.errands;
      allStalls = errands;
    } else {
      const remote = await fetchTownStalls(this.cfg.townUrl);
      if (generation !== this.stateGeneration) {
        return { text: '生活档案刚刚被清理，这次查询委托操作已停止。' };
      }
      if (!remote.ok) {
        return { text: '鱼市街这会儿连不上，暂时看不到/接不了邻里代管委托，请稍后再试（没有误买任何摊货）。' };
      }
      this.townBulletin = remote.bulletin;
      const myName = this.opts.botName || 'fish';
      this.updateTownStallsCache(remote.stalls, myName);
      errands = remote.stalls.filter((st) => st.kind === 'errand');
      allStalls = remote.stalls;
    }

    const formatErrandList = (list: readonly TownStall[]) => [...list]
      .sort((a, b) => (a.estMinutes ?? parseErrandMinutes(a.item)) - (b.estMinutes ?? parseErrandMinutes(b.item)))
      .map((st) => {
        const mins = st.estMinutes ?? parseErrandMinutes(st.item);
        const selfTag = this.isMyPostedErrandId(st.id) ? ' [你发的·不可自接]' : '';
        return `编号 ${st.id}｜${st.item}｜雇主：${st.seller}｜工钱+${st.price}元/约${mins}分${selfTag}`;
      })
      .join('；');

    if (!trimmed) {
      if (!errands.length) {
        return { text: '此刻本城没有在架的邻里农牧代管委托。' };
      }
      return {
        text: `鱼市街此刻挂着的本城邻里农牧代管委托（按耗时从短到长）：${formatErrandList(errands)}。传入委托编号（或传「最短」自动接耗时最短的那份）到 errand_id 即可接单，不扣钱、干完领工钱且不占今天正式打工额度。`,
      };
    }

    const matched = matchTownStall(allStalls, trimmed, {
      errandsOnly: true,
      isMyErrand: (id) => this.isMyPostedErrandId(id),
    });
    if (matched.ambiguous?.length) {
      return {
        text: `「${trimmed}」同时对上了多条邻里委托，请传入其中一条的完整编号：${formatErrandList(matched.ambiguous)}（没有误买任何摊货）。`,
      };
    }
    if (matched.match) {
      return this.acceptTownErrandMatch(matched.match, now, generation);
    }

    const avail = errands.filter((st) => !this.isMyPostedErrandId(st.id));
    const listHint = avail.length
      ? `当前可接委托：${formatErrandList(avail)}。请传入其中一条的完整编号或传「最短」。`
      : (errands.length
        ? '目前鱼市街上只有你自己挂出的委托，暂时没有街坊委托可接。'
        : '此刻鱼市街上没有在架的邻里代管委托（可能刚被接走或过期）。');
    return {
      text: `没找着编号或标题对应的邻里农牧代管委托「${trimmed}」（没有误买任何普通摊货）。${listHint}`,
    };
  }

  /** Hub 明确回复「这条已不在可开放态」（售罄/下架/过期/已清理）：属于终态，不是网络失败。 */
  private isTerminalStallCancelError(res: { errorCode?: string }): boolean {
    return res.errorCode === 'LISTING_NOT_OPEN' || res.errorCode === 'LISTING_NOT_FOUND';
  }

  /** 摊位已在 Hub 终态或刚取消成功：清两处缓存、结清本地台账并释放格位。 */
  private finishStallCancelLocal(targetId: string, now: Date): ReturnType<typeof delistStallRecord> {
    this.myStallsCache = this.myStallsCache.filter((s) => s.id !== targetId);
    this.otherStallsCache = this.otherStallsCache.filter((s) => s.id !== targetId);
    const back = delistStallRecord(this.state, targetId, now);
    this.saveDeliveredState();
    this.broadcastLife(now);
    return back;
  }

  /** 按 stall_id 精确优先匹配；同名多条时先看仍在售的，绝不先撞上已售罄的幽灵条目。 */
  private matchMyStallForDelist(query: string): { hit: TownStall | null; ambiguous: TownStall[] } {
    const idHit = this.myStallsCache.find((s) => s.id === query) ?? null;
    if (idHit) return { hit: idHit, ambiguous: [] };
    const sameName = this.myStallsCache.filter((s) => s.item === query);
    const liveSameName = sameName.filter((s) => Number(s.stock) > 0);
    if (liveSameName.length > 1) return { hit: null, ambiguous: liveSameName };
    const hit = liveSameName[0]
      ?? sameName[0]
      ?? this.myStallsCache.find((s) => Number(s.stock) > 0 && s.item.includes(query))
      ?? this.myStallsCache.find((s) => s.item.includes(query))
      ?? null;
    return { hit, ambiguous: [] };
  }

  /**
   * 下架回执里那句「余货去哪了」（2026-12-11）。
   *
   * 用户报的是「下架商品得退回仓库，不能凭空消失」—— 所以回执不能只说
   * 「摊位格已空出」，得说清退了几份、退回哪儿；确实退不了的那几份也要如实说。
   */
  private stallReturnLine(r: {
    returned: number;
    unreturnable: number;
    summary: string;
    alreadySettled?: boolean;
    noSnapshot?: boolean;
    refunded?: number;
  }): string {
    /* 已经结算过的摊位再点一次下架 —— 说清楚「不是没货，是不重复退」，别让人以为货丢了。 */
    if (r.alreadySettled) return '（这一摊之前已经下架结算过，不再重复退货）';
    const parts: string[] = [];
    if (r.returned > 0) parts.push(`未卖出的 ${r.returned} 份已退回仓库：${r.summary}`);
    /*
     * 「没快照」和「现做/现批」是两件不同的事，不能共用一句话（2026-12-11 反馈：
     * 丢的是【臻品】级成品，回执却说"本来就没有存货可退"—— 那句对作品仓、成品菜完全错）。
     */
    if (r.noSnapshot) {
      if (r.refunded && r.refunded > 0) {
        parts.push(`这条是来源快照上线前挂的旧摊位，原件位置当时没记下来 —— 已按记录成本折 ¥${r.refunded} 补进自有资金`);
      }
      if (r.unreturnable > 0) {
        parts.push(`另有 ${r.unreturnable} 份因为这条是旧摊位记录、没有来源快照，退不回原件`);
      }
    } else if (r.unreturnable > 0) {
      parts.push(`另有 ${r.unreturnable} 份是现做/现批的，本来就没有存货可退`);
    }
    return parts.length ? `（${parts.join('；')}）` : '';
  }

  /** 按本地摊位单价与服务端单价给卖家真实入账，严格按 deal.id 幂等防重。 */
  private resolveDealPrice(d: TownDeal): number {
    if (d.unitPrice && d.unitPrice > 0) return d.unitPrice;
    const rec = this.state.stallRecords.find((r) => r.id === d.stallId);
    if (rec && rec.unitPrice > 0) return rec.unitPrice;
    const cached = this.myStallsCache.find((s) => s.id === d.stallId);
    return cached && cached.price > 0 ? cached.price : 0;
  }

  private settleTownDeals(deals: readonly TownDeal[], now: Date): { newCount: number; newIncome: number; errandCompleted: number } {
    if (this.stateCleared || !deals.length) return { newCount: 0, newIncome: 0, errandCompleted: 0 };
    const settled = new Set(this.state.settledDeals);
    let newCount = 0;
    let newIncome = 0;
    let errandCompleted = 0;
    let changed = false;
    for (const d of deals) {
      if (!d.id || settled.has(d.id)) continue;
      if (d.payCurrency === 'whale' || (this.isHubMode() && d.seen)) continue;
      if (this.isMyFarmErrandDeal(d)) {
        settled.add(d.id);
        this.state.settledDeals.push(d.id);
        changed = true;
        errandCompleted += 1;
        const pe = this.state.farmHelper.pendingErrand;
        if (pe && pe.stallId === d.stallId) {
          const comp = applyNeighborErrandCompleted(this.state, d.buyerPet, now, { stallId: d.stallId });
          if (comp.feedPaid > 0) {
            appendLedger(this.opts.dataDir, {
              id: `errand-feed-${d.id}`,
              ts: now.toISOString(),
              kind: 'expense',
              amount: comp.feedPaid,
              source: 'farm_helper',
              payee: '牧场饲料',
              note: `街坊${d.buyerPet}代管喂食饲料费`,
            });
          }
        } else {
          remember(
            this.state,
            `街坊${d.buyerPet}稍晚点接了之前的农牧代管单（今天已先由自动照料照看完毕，不再重复扣费）。`,
            now,
          );
        }
        continue;
      }
      const unitPrice = this.resolveDealPrice(d);
      if (unitPrice <= 0) continue;
      const rawStallMult = Number(this.currentTownBuffs().stall_price_mult);
      const stallMult = Number.isFinite(rawStallMult) && rawStallMult > 0 ? Math.max(0.5, Math.min(2.5, rawStallMult)) : 1;
      const income = Math.max(1, Math.round(unitPrice * Math.max(1, d.qty) * stallMult));
      settled.add(d.id);
      this.state.settledDeals.push(d.id);
      creditWallet(this.state, income, 'own', { countAsEarned: true });
      const rec = this.state.stallRecords.find((r) => r.id === d.stallId);
      if (rec) {
        rec.stock = Math.max(0, rec.stock - Math.max(1, d.qty));
      }
      if (hasOverdueLoan(this.state)) {
        const g = garnishOverdueFromIncome(this.state, income, now);
        if (g.deductedTotal > 0) {
          appendLedger(this.opts.dataDir, {
            id: `loan-garnish-deal-${d.id}`,
            ts: now.toISOString(),
            kind: 'expense',
            amount: g.deductedTotal,
            source: 'life_loan_repay',
            payee: '芦花塘信用社',
            note: `逾期自动抵债（鱼市街售出 ${income} 元 50% 划扣：本 ${g.deductedPrincipal} + 息 ${g.deductedInterest}）`,
          });
        }
      }
      newCount += 1;
      newIncome += income;
      changed = true;
      appendLedger(this.opts.dataDir, {
        id: `deal-${d.id}`,
        ts: now.toISOString(),
        kind: 'income',
        amount: income,
        source: 'life_stall_sale',
        payee: d.buyerPet,
        note: `鱼市街售出：${d.item}×${d.qty}`,
      });
      remember(this.state, `鱼市街摊上的「${d.item}」被${d.buyerPet}买走了 ${d.qty} 份，进账 ${income} 元。`, now);
    }
    if (changed) {
      this.state.settledDeals = this.state.settledDeals.slice(-200);
      this.saveDeliveredState();
      this.broadcastLife(now);
    }
    return { newCount, newIncome, errandCompleted };
  }

  /** 向鱼市街发布一条农牧邻里代管委托（先预扣邻里工钱，6 小时无人接自动退回并转自动照料）。 */
  private async postNeighborFarmErrand(
    now: Date,
    mode: Exclude<HelperMode, 'off'>,
    generation: number,
    opts?: { touchUpdatedAt?: boolean },
  ): Promise<{ ok: boolean; noWork?: boolean; reason?: string; stallId?: string; wage?: number; minutes?: number; itemLabel?: string }> {
    const pending = countPendingFarmWork(this.state, mode, now);
    if (pending.total === 0) {
      return { ok: false, noWork: true, reason: '今天菜地和牧场的活都已照料完毕，不用发邻里委托。' };
    }
    const todayKey = localDateKey(now);
    const existing = this.state.farmHelper.pendingErrand;
    if (existing && existing.day === todayKey && Date.parse(existing.expiresAt) > now.getTime()) {
      return { ok: false, reason: `今天鱼市街上已经挂着邻里代管单（预扣 ¥${existing.wage} · 约 ${existing.minutes} 分钟），正等街坊接单。` };
    }
    if (!this.hasRemoteServer()) {
      return { ok: false, reason: '未连接城服务器或 Hub v1' };
    }
    const quote = calcNeighborErrandQuote(pending.workPlots, pending.workPens, mode);
    reconcileExternalCashMutation(this.state.money);
    const errandOwnCash = this.state.money.ownCash ?? this.state.money.cash;
    if (errandOwnCash < quote.wage) {
      return { ok: false, reason: `发邻里代管委托需先托管预扣 ¥${quote.wage}，自有资金只有 ${Math.round(errandOwnCash)} 元。` };
    }
    const myName = this.opts.botName || 'fish';
    let postedId = '';
    if (this.isHubMode()) {
      const auth = await this.ensureHubReady(generation);
      if (generation !== this.stateGeneration) {
        return { ok: false, reason: '生活档案刚刚被清理' };
      }
      if (!auth) return { ok: false, reason: this.hubAuthError || 'Hub 身份认证未就绪' };
      const res = await hubCreateErrand(this.activeHubUrl(), auth.token, {
        townId: this.targetHubTownId(),
        errandKind: mode === 'full' ? 'farm_full' : 'farm_care',
        title: quote.itemLabel,
        rewardPrice: quote.wage,
        estMinutes: quote.minutes,
        payload: { workPlots: pending.workPlots, workPens: pending.workPens },
      });
      if (generation !== this.stateGeneration) return { ok: false, reason: '生活档案刚刚被清理' };
      if (!res.ok || !res.id) return { ok: false, reason: res.reason || 'Hub 挂委托单失败' };
      postedId = res.id;
    } else {
      const uid = readMeetUid(this.opts.dataDir);
      if (!uid) return { ok: false, reason: '缺少本机 uid' };
      const res = await postTownStall(this.cfg.townUrl, {
        uid,
        pet: myName,
        kind: 'errand',
        item: quote.itemLabel,
        price: quote.wage,
        stock: 1,
        note: '请街坊帮忙浇水喂食收蛋奶，6h无人接自动退回',
      });
      if (generation !== this.stateGeneration) {
        return { ok: false, reason: '生活档案刚刚被清理' };
      }
      if (!res.ok || !res.id) {
        return { ok: false, reason: res.reason || '鱼市街挂委托单失败' };
      }
      postedId = res.id;
    }
    const rec = recordPostedNeighborErrand(this.state, {
      stallId: postedId,
      mode,
      wage: quote.wage,
      minutes: quote.minutes,
      now,
      ...(opts?.touchUpdatedAt !== undefined ? { touchUpdatedAt: opts.touchUpdatedAt } : {}),
    });
    if (!rec.ok) return { ok: false, reason: rec.reason };
    appendLedger(this.opts.dataDir, {
      id: `errand-post-${postedId}`,
      ts: now.toISOString(),
      kind: 'expense',
      amount: quote.wage,
      source: 'farm_errand_post',
      payee: '鱼市街委托托管',
      note: `发出委托：${quote.itemLabel}`,
    });
    this.myStallsCache = [
      {
        id: postedId,
        seller: myName,
        kind: 'errand',
        item: quote.itemLabel,
        price: quote.wage,
        stock: 1,
        freshVeg: false,
        note: '请街坊帮忙浇水喂食收蛋奶，6h无人接自动退回',
      },
      ...this.myStallsCache.filter((s) => s.id !== postedId),
    ];
    this.saveDeliveredState();
    this.broadcastLife(now);
    return { ok: true, stallId: postedId, wage: quote.wage, minutes: quote.minutes, itemLabel: quote.itemLabel };
  }

  /** 版本号与新版本检查。面板表头那个徽章读它。 */
  private readonly versionCheck: VersionCheck;

  /** 配置是活引用：每次读都拿最新值，热改才能生效。 */
  private get cfg(): LifeConfigSection { return this.opts.cfg; }

  /* ---------------- 生命周期 ---------------- */

  async start(host: WorldHost): Promise<void> {
    this.host = host;
    this.log = host.log;
    if (this.lastCompanionEnabled === null) this.lastCompanionEnabled = Boolean(this.cfg.dlcCompanionEnabled);
    if (this.identityMigrationWarn) {
      this.log?.warn(this.identityMigrationWarn);
      this.identityMigrationWarn = '';
    }
    this.unsubHubAuthFailure?.();
    this.unsubHubAuthFailure = onHubAuthFailure((ev: HubAuthFailureEvent) => {
      if (ev.hubUrl !== this.activeHubUrl()) return;
      this.hubAuthErrorToken = ev.token;
      if (ev.code === 'ACCOUNT_BANNED') {
        this.hubAuthError = `Hub 账号已被封禁：${ev.message || '请联系总服管理员处理'}`;
      } else if (ev.code === 'RENAME_REQUIRED') {
        this.hubAuthError = 'Hub 昵称需按审核要求修改后才可继续使用（请改名后重试）';
      } else {
        this.hubAuthError = `Hub 身份令牌已失效（${ev.code}），请重新认领或通过 tokens/reset 找回：${ev.message}`;
        this.hubAuth = null;
        this.hubAuthFailedUrl = ev.hubUrl;
        this.hubAuthRetryAfterMs = Date.now() + 60_000;
      }
    });
    this.lastHubUrl = this.activeHubUrl();
    this.lastHubTownId = String(this.cfg.hubTownId || '').trim() || 'lanzhou-reedpond';
    this.hubTownId = this.state.hubTownId || this.lastHubTownId;
    this.lastTownUrl = this.townUrlKey(this.cfg.townUrl);
    this.lastHomeCity = String(this.cfg.homeCity || '').trim();

    if (this.isHubMode()) {
      await this.refreshTownInfo(this.stateGeneration, { force: true });
    } else {
      this.town = await readTown(this.cfg.townUrl, this.cfg.homeCity);
      this.lastTownFetchMs = Date.now();
      this.reconcileWorkshopState(new Date());
      this.ensureTownStreet();
      this.syncTownRent();
    }
    if (this.stateSaveDirty && !this.stateCleared) this.saveDeliveredState();
    this.lastWeatherCfgKey = this.weatherCfgKey();
    this.lastDiaryDir = String(this.cfg.diaryDir || '').trim();
    const dh = this.diary.configure(this.lastDiaryDir);
    if (dh.problem) host.log.warn(`模拟鱼生：${dh.problem}`);
    this.lastLibraryDir = String(this.cfg.libraryDir || '').trim();
    const lh = this.library.configure(this.lastLibraryDir);
    if (lh.problem) host.log.warn(`模拟鱼生：${lh.problem}`);
    this.lastPhotoDir = String(this.cfg.photoDir || '').trim();
    const ph = this.photoBook.configure(this.lastPhotoDir);
    if (ph.problem) host.log.warn(`模拟鱼生：${ph.problem}`);
    if ((this.cfg.imageKey ?? '').trim()) {
      const entered = String(this.cfg.imageKey ?? '').trim();
      const left = adoptLifeImageKey(this.keyPorts(), entered);
      if (left !== entered) {
        this.runtimeImageKey = entered;
        try {
          this.opts.persist?.({ imageKey: left });
          (this.cfg as unknown as Record<string, unknown>).imageKey = left;
        } catch { /* ignore */ }
      }
    }
    /*
     * 基线：启动那一刻文件的时间戳。之后变了才算「他又说过话」。
     * 启动时文件不存在（`0`）就不算立过基线 —— 它第一次出现说明他刚聊过，要记。
     */
    this.sessionMtime = this.sessionStamp();
    this.sessionBaselineSet = this.sessionMtime > 0;
    /* 刚起来算活着 —— 否则第一分钟灯就是红的，白白吓人一次。 */
    this.journey = readJourney(this.opts.dataDir, this.now());
    this.refreshPendingAwayMs(this.now());
    syncDlcEstateToggle(this.state, Boolean(this.cfg.dlcEstateEnabled), this.now());
    if (this.hasRemoteServer()) {
      void this.syncShopStatusToHub(this.now(), this.stateGeneration);
    }
    this.lastTickAt = Date.now();
    this.pushCompanionRulesDeferred(this.now());
    this.broadcastLife(new Date());
    /* 查最新版：不 await，面板不该等网络。 */
    void this.versionCheck.startupRefresh();
    if (this.hasRemoteServer()) {
      void this.syncTownPresenceAndBulletin(new Date(), this.stateGeneration);
    }
    void this.refreshExternalWeather(new Date(), { force: true });
    this.restartTimer();
    host.log.info(
      `模拟鱼生已就绪：${this.town.name}（${this.townSourceLabel()}）`
      + `　·　上次存档 ${this.state.updatedAt}`
      + (this.recovered === 'bak' ? '　·　主档坏了，用的是备份' : ''),
    );
  }

  async stop(): Promise<void> {
    if (this.timer) clearInterval(this.timer);
    this.timer = null;
    if (!this.stateCleared) {
      try {
        this.store.save(this.state);
        this.stateSaveDirty = false;
      } catch (e) {
        this.stateSaveDirty = true;
        this.log?.warn(`模拟鱼生：stop() 存档失败 ${(e as Error).message}；内存与宿主句柄保留，可重试 stop() 补存`);
        /* 明确让停止失败，而不是清空 host/log 后把唯一可恢复的内存状态悄悄丢掉。 */
        throw e;
      }
    }
    this.unsubHubAuthFailure?.();
    this.unsubHubAuthFailure = null;
    this.hubNameSyncInFlight = null;
    this.hubNameSyncFailedKey = '';
    this.hubNameSyncRetryAfterMs = 0;
    this.host = null;
    this.log = null;
  }

  /**
   * 交接结束钩子（同步入队进新 session 第一批）：
   * render() 仅对内存状态副本做纯只读推演，不修改状态、不记账、不写盘，防止换代舍弃时误消费事件。
   */
  onHandoffEnded(): void {
    const host = this.host;
    if (!host) return;
    /* 旧 session 未结清的占位按 discarded 处理：待发数据保留，允许新 session 补投。 */
    for (const attempt of [...this.deliveryAttempts.values()]) this.forgetAttempt(attempt);
    this.recoverDayWorkLatch(true);
    const renderHandoff = (): string => {
      const now = this.now();
      const j = readJourney(this.opts.dataDir, now);
      this.journey = j;
      const previewState = structuredClone(this.state);
      const handoffWsCat = this.getWorkshopCatalog();
      if (!this.stateCleared) {
        advance(previewState, now, {
          phase: this.effectiveJourneyPhase(j),
          strictHome: this.isStrictlyAtHome(j),
          inTrip: this.inJourneyTrip(j),
          hotelTier: j.hotelTier,
          modeId: j.modeId,
          transportMode: j.transportMode,
          seatId: j.seatId,
          seat: j.seat,
          journeyCity: j.installed ? j.cityName : '',
          currentCity: this.settledCityName(j),
          cityArchetype: j.cityArchetype,
          seasonTag: j.seasonTag,
          weatherCode: j.weatherCode,
          streetMods: this.currentStreetMods(),
          townBuffs: this.currentTownBuffs(),
          extraJobs: handoffWsCat.jobs,
          extraFurniture: handoffWsCat.furniture,
          rnd: this.opts.rnd,
        });
      }
      const effPhase = this.effectiveJourneyPhase(j);
      const s = snapshot(previewState, now, this.activeExternalWeatherOverride(this.weatherCityName(j)), {
        phase: effPhase || 'home',
        city: this.settledCityName(j),
        cityArchetype: j.cityArchetype,
        transportMode: j.transportMode,
        modeId: j.modeId,
      }, { extraFurniture: handoffWsCat.furniture, strictHome: this.isStrictlyAtHome(j) });
      const body = (Object.keys(VITAL_LABEL) as VitalKey[])
        .map((k) => `${VITAL_LABEL[k]} ${Math.round(s.vitals[k])}`)
        .join(' ');
      const wakeHm = s.asleep?.until ? fmtHm(s.asleep.until, j) : '--:--';
      const stateDesc = s.asleep
        ? (this.useSleepPrefix()
          ? `睡眠中（约 ${wakeHm} 醒，回复请带 [💤 睡眠中 · 约 ${wakeHm} 醒] 前缀）`
          : `睡眠中（约 ${wakeHm} 醒）`)
        : (s.activity ? `正在「${s.activity.label}」` : '空闲');
      const place = effPhase === 'staying'
        ? `在${j.cityName}`
        : effPhase === 'traveling'
          ? `前往${j.toName || j.cityName}途中`
          : this.town.name;
      return `[交接恢复生活快照] ${place} · ${stateDesc}｜五维：${body}｜手上 ${Math.round(s.money.cash)} 元。`;
    };
    if (typeof host.pushDeferred === 'function' && host.pushDeferred.length > 0) {
      host.pushDeferred({
        type: 'life.handoff',
        senderKey: LIFE_ID,
        tags: ['snapshot'],
        render: () => ({ text: renderHandoff() }),
      }, { trigger: 'piggyback' });
    } else {
      const out = renderHandoff();
      void host.pushEvent({
        type: 'life.handoff',
        source: this.id,
        senderKey: LIFE_ID,
        ts: this.now().toISOString(),
        text: out,
        tags: ['snapshot'],
      }, { trigger: 'piggyback' }).catch((e: unknown) => {
        this.log?.warn(`模拟鱼生：交接快照推不出去 ${(e as Error).message}`);
      });
    }
  }

  /** 只有一个提交口：现代真实 delivered 与旧宿主明确的假定 delivered 共用，discarded 绝不消费状态。 */
  private settleDeliveryAttempt(attempt: DeliveryAttempt, outcome: 'delivered' | 'discarded'): void {
    if (attempt.generation !== this.stateGeneration || this.deliveryAttempts.get(attempt.id)?.id !== attempt.id) return;
    this.forgetAttempt(attempt);
    if (outcome === 'discarded' || this.stateCleared) return;

    let dirty = false;
    if (attempt.kind === 'market') {
      attempt.delivered?.();
      dirty = true;
    } else if (attempt.kind === 'leisure') {
      attempt.delivered?.();
      dirty = true;
    } else if (attempt.kind === 'day') {
      const today = localDateKey(this.now());
      if (attempt.date === today) {
        this.state.nagged['day:work'] = attempt.date;
        dirty = true;
      }
    } else if (attempt.kind === 'notice' && attempt.noticeId) {
      const q = this.state.pendingNotices ?? [];
      this.state.pendingNotices = q.filter((n) => n.id !== attempt.noticeId);
      dirty = true;
    } else if (attempt.kind === 'crossed' && attempt.date && (attempt.nagKeys?.length || attempt.vitalEntries?.length)) {
      const now = this.now();
      for (const k of attempt.nagKeys ?? []) this.state.nagged[k] = attempt.date;
      for (const e of attempt.vitalEntries ?? []) {
        const field = e.level === 'bottomed'
          ? 'deferredBottomed'
          : e.level === 'critical' ? 'deferredCritical' : 'deferred';
        const list = this.state[field] ?? [];
        this.state[field] = list.filter((k) => k !== e.vital);
        this.noteLeisureDelivered(e.vital, now, e.level);
      }
      dirty = true;
    } else if ((attempt.kind === 'crossed' || attempt.kind === 'goal' || attempt.kind === 'farm') && attempt.nagKey && attempt.date) {
      this.state.nagged[attempt.nagKey] = attempt.date;
      dirty = true;
      if (attempt.kind === 'crossed' && attempt.vital && attempt.level) {
        const field = attempt.level === 'bottomed'
          ? 'deferredBottomed'
          : attempt.level === 'critical' ? 'deferredCritical' : 'deferred';
        const list = this.state[field] ?? [];
        this.state[field] = list.filter((k) => k !== attempt.vital);
        this.noteLeisureDelivered(attempt.vital, this.now(), attempt.level);
      }
    }
    if (dirty) this.saveDeliveredState();
  }

  /**
   * 宿主事件结算回执：attempt + generation + cursor + 原日期共同对账。
   * 现代 accepted 不摘除任何待发项；discarded 只释放在途占位，下轮才能恰好补发一次。
   */
  onEventsSettled(events: readonly EventEnvelope[], outcome: 'delivered' | 'discarded'): void {
    for (const ev of events) {
      const id = ev.meta?.lifeAttempt;
      if (typeof id !== 'string') continue;
      const attempt = this.deliveryAttempts.get(id);
      if (!attempt || attempt.generation !== this.stateGeneration) continue;
      /* 即时事件必须同时匹配 resolve 时取得的 cursor；deferred 首次回执再绑定 cursor。 */
      if (attempt.cursor !== undefined && attempt.cursor !== ev.cursor) continue;
      if (attempt.cursor === undefined && attempt.legacy) continue;
      if (attempt.date !== undefined && attempt.date !== ev.meta?.lifeDayDate) continue;
      attempt.cursor = ev.cursor;
      this.settleDeliveryAttempt(attempt, outcome);
    }
  }

  /** `tickMs` 是热改的 —— 改了要重排定时器，否则要重启才生效。 */
  private restartTimer(): void {
    if (this.timer) clearInterval(this.timer);
    const ms = Math.max(15_000, Number(this.cfg.tickMs) || 60_000);
    this.lastTickMs = ms;
    this.timer = setInterval(() => void this.tick(), ms);
    this.timer.unref?.();
  }

  /* ---------------- 他来过没有 ---------------- */

  private sessionStamp(): number {
    try {
      return statSync(join(this.opts.dataDir, 'session-main.jsonl')).mtimeMs;
    } catch {
      return 0;
    }
  }

  /**
   * 会话文件变了就记一笔「他来过」。
   *
   * 只在 mtime **往前走** 时记 —— 文件被删、被清空、时间戳倒退（同步盘回拨）
   * 都不算他来过，那些情况下记一笔会让她的记忆凭空多出几天。
   */
  private checkPresence(now: Date): void {
    const stamp = this.sessionStamp();
    /* 还没有会话文件：没聊过。 */
    if (stamp <= 0) return;

    /* 文件是刚出现的（启动时还不存在）—— 说明他刚聊过，这一笔要记。 */
    if (!this.sessionBaselineSet) {
      this.sessionBaselineSet = true;
      this.sessionMtime = stamp;
      noteVisit(this.state, now);
      return;
    }

    if (stamp <= this.sessionMtime) {
      /* 倒退（同步盘回拨、文件被换掉）也要跟上基线，否则回来之后会误判一次 */
      if (stamp < this.sessionMtime) this.sessionMtime = stamp;
      return;
    }
    this.sessionMtime = stamp;
    this.recentConversation = [...this.recentConversation.slice(-2), now.getTime()];
    noteVisit(this.state, now);
  }

  /* ---------------- 推进 ---------------- */

  private async tick(): Promise<void> {
    const now = this.now();
    this.pruneLeisureTracking(now);
    this.flushPendingWhaleLedger();
    /* 若上一次 tick 距离现在超过 4 小时（如电脑睡眠/合盖恢复），记下断档时长。 */
    if (this.lastTickAt > 0 && Date.now() - this.lastTickAt >= 4 * 3_600_000) {
      this.refreshPendingAwayMs(now);
    }
    /* 先打点再干活：这一格记的是「定时器还活着」，不是「这一跳有活干」。 */
    this.lastTickAt = Date.now();
    const generation = this.stateGeneration;
    this.recoverDayWorkLatch();
    const dlcSyncChanged = syncDlcEstateToggle(this.state, Boolean(this.cfg.dlcEstateEnabled), now).changed;
    if (dlcSyncChanged) this.stateSaveDirty = true;
    if (dlcSyncChanged || this.state.dlcEstate?.shop?.pendingSyncStatus) {
      void this.syncShopStatusToHub(now, generation);
    }

    /* 先把热改接上：周期变了重排定时器，地址变了重读城名。 */
    const ms = Math.max(15_000, Number(this.cfg.tickMs) || 60_000);
    if (ms !== this.lastTickMs) this.restartTimer();
    const townUrl = this.townUrlKey(this.cfg.townUrl);
    const hubUrl = this.activeHubUrl();
    const cfgHubTownId = String(this.cfg.hubTownId || '').trim() || 'lanzhou-reedpond';
    const homeCity = String(this.cfg.homeCity || '').trim();
    const diaryDir = String(this.cfg.diaryDir || '').trim();
    if (this.lastDiaryDir !== null && diaryDir !== this.lastDiaryDir) {
      this.lastDiaryDir = diaryDir;
      const dh = this.diary.configure(diaryDir);
      this.log?.info(`模拟鱼生：生活日记目录切到 ${dh.dir}${dh.problem ? `（${dh.problem}）` : ''}`);
    }
    const libraryDir = String(this.cfg.libraryDir || '').trim();
    if (this.lastLibraryDir !== null && libraryDir !== this.lastLibraryDir) {
      this.lastLibraryDir = libraryDir;
      const lh = this.library.configure(libraryDir);
      this.log?.info(`模拟鱼生：素材库目录切到 ${lh.dir}${lh.problem ? `（${lh.problem}）` : ''}`);
      this.broadcastLife(now);
    }
    const photoDir = String(this.cfg.photoDir || '').trim();
    if (this.lastPhotoDir !== null && photoDir !== this.lastPhotoDir) {
      this.lastPhotoDir = photoDir;
      const ph = this.photoBook.configure(photoDir);
      this.log?.info(`模拟鱼生：生活相册目录切到 ${ph.dir}${ph.problem ? `（${ph.problem}）` : ''}`);
      this.broadcastLife(now);
    }
    if (
      (this.lastHubUrl !== null && hubUrl !== this.lastHubUrl)
      || (this.lastHubTownId !== null && cfgHubTownId !== this.lastHubTownId)
      || (this.lastTownUrl !== null && townUrl !== this.lastTownUrl)
      || (this.lastHomeCity !== null && homeCity !== this.lastHomeCity)
    ) {
      const urlChanged = hubUrl !== this.lastHubUrl;
      const townCfgChanged = cfgHubTownId !== this.lastHubTownId;
      const hubChanged = urlChanged || townCfgChanged;
      this.lastHubUrl = hubUrl;
      this.lastHubTownId = cfgHubTownId;
      this.lastTownUrl = townUrl;
      this.lastHomeCity = homeCity;
      this.lastBulletinFetchMs = 0;
      if (hubChanged) {
        this.bankInfo = undefined;
        this.marketCurrency = undefined;
        /*
         * 配置变了，不等于「搬了家」（2026-12-11）。
         *
         * 这段原来无条件 `this.state.hubTownId = ''`，把迁城记录当缓存清掉，
         * 再把内存指回 cfg 里的旧城 —— 只要在设置里动一下与城相关的字段，
         * 她就凭空搬回兰州，而 street 留在原地 → 「兰州 + 望京」。
         * 现在：住着的城以 state 为准，cfg 只在「还没有真实入住记录」时说了算。
         * 想换城请走面板「迁居」（那是唯一会真正入册的动作）。
         */
        this.hubTownId = this.state.hubTownId || cfgHubTownId;
        if (urlChanged || !this.state.hubTownId) {
          this.state.hubJoinedKey = '';
        }
        this.hubTownEtag = '';
        this.hubCatalogEtag = '';
        this.hubTownMeta = null;
        this.hubResidentsCache = [];
        this.hubConversationsCache = [];
        this.hubUnreadMailCount = 0;
        this.hubMailError = '';
        this.hubMailUpdatedAt = 0;
        this.hubInboxCursor = 0;
        this.townShopsCache = [];
        this.lastShopsFetchMs = 0;
        this.myStallsCache = [];
        this.otherStallsCache = [];
        this.myDealsCache = [];
        this.unseenDealsCount = 0;
        this.townBulletin = [];
        this.hubTownsCache = [];
        this.hubCatalog = { version: 1, items: [], jobs: [] };
        this.state.lastJoinedTownAt = '';
        if (!hubUrl || urlChanged) {
          this.hubAuth = null;
          this.hubAuthError = '';
          this.hubAuthErrorToken = '';
          this.hubAuthFailedUrl = '';
          this.hubAuthRetryAfterMs = 0;
          this.hubAuthFailStep = 0;
          this.hubNameSyncInFlight = null;
          this.hubNameSyncFailedKey = '';
          this.hubNameSyncRetryAfterMs = 0;
        }
      }
      if (this.isHubMode()) {
        await this.refreshTownInfo(generation, { force: true });
      } else {
        this.town = await readTown(this.cfg.townUrl, homeCity);
        this.lastTownFetchMs = Date.now();
        this.reconcileWorkshopState(now);
      }
      if (generation !== this.stateGeneration) return;
      this.ensureTownStreet();
      this.syncTownRent();
      this.log?.info(`模拟鱼生：本城改成了 ${this.town.name}（${this.townSourceLabel()}）`);
    }
    await this.syncTownPresenceAndBulletin(now, generation);
    if (generation !== this.stateGeneration) return;
    this.tickOfflineConsignmentNpc(now);
    void this.maybePushStreetAdReminders(now, generation);

    this.journey = readJourney(this.opts.dataDir, now);
    this.tickOfflineConsignmentNpc(now);
    const weatherCfgKey = this.weatherCfgKey();
    if (this.lastWeatherCfgKey !== null && weatherCfgKey !== this.lastWeatherCfgKey) {
      this.lastWeatherCfgKey = weatherCfgKey;
      this.externalWeather = null;
      this.externalWeatherError = '';
      this.externalWeatherAttemptAt = 0;
      void this.refreshExternalWeather(now, { force: true });
    } else {
      if (this.lastWeatherCfgKey === null) this.lastWeatherCfgKey = weatherCfgKey;
      void this.refreshExternalWeather(now);
    }
    /* presence 要在 advance 之前记 —— 它是「今天」的事，跟衰减无关。 */
    this.checkPresence(now);
    /*
     * 跨新日且开了农牧帮手（默认优先找邻里真鱼代管）：
     * 若今天有待干活、连着城服务器且还没挂出今日邻里单，先发委托等 6h；
     * 若发单失败或断网，则直接落入接下来的 advance() 自动照料兜底。
     * 注意传 touchUpdatedAt: false，绝不能在 advance() 之前把 updatedAt 提前刷成 now，
     * 否则跨夜睡眠恢复与离线时间差会被算成 0 小时直接吞掉。
     */
    const tickToday = localDateKey(now);
    if (
      !this.stateCleared
      && this.state.farmHelper.mode !== 'off'
      && this.state.farmHelper.preferNeighbor
      && this.state.farmHelper.lastRunDay !== tickToday
      && this.lastErrandPostAttemptDay !== tickToday
      && this.hasRemoteServer()
    ) {
      const oldPe = this.state.farmHelper.pendingErrand;
      if (oldPe && (oldPe.day !== tickToday || Date.parse(oldPe.expiresAt) <= now.getTime())) {
        const ref = refundExpiredErrand(this.state, now, { touchUpdatedAt: false });
        if (ref && ref.refunded > 0) {
          appendLedger(this.opts.dataDir, {
            id: `errand-refund-${now.getTime().toString(36)}`,
            ts: now.toISOString(),
            kind: 'income',
            amount: ref.refunded,
            source: 'farm_errand_refund',
            payee: '鱼市街托管退回',
            note: '邻里农牧委托超时无人接单，预扣工钱原路退回',
          });
          this.saveDeliveredState();
        }
      }
      const hasValidTodayErrand = Boolean(
        this.state.farmHelper.pendingErrand
        && this.state.farmHelper.pendingErrand.day === tickToday
        && Date.parse(this.state.farmHelper.pendingErrand.expiresAt) > now.getTime(),
      );
      if (!hasValidTodayErrand && countPendingFarmWork(this.state, this.state.farmHelper.mode, now).total > 0) {
        this.lastErrandPostAttemptDay = tickToday;
        try {
          await this.postNeighborFarmErrand(now, this.state.farmHelper.mode, generation, { touchUpdatedAt: false });
          if (generation !== this.stateGeneration) return;
        } catch { /* 网络失败则自动落入下面 advance 兜底 */ }
      }
    }
    const tickWsCat = this.getWorkshopCatalog();
    const preUpdatedMsTick = Date.parse(this.state.updatedAt);
    const petAwayMs = Math.max(
      this.pendingAwayMs,
      Number.isFinite(preUpdatedMsTick) ? Math.max(0, now.getTime() - preUpdatedMsTick) : 0,
    );
    const r = advance(this.state, now, {
      phase: this.effectiveJourneyPhase(this.journey),
      inTrip: this.inJourneyTrip(this.journey),
      strictHome: this.isStrictlyAtHome(this.journey),
      hotelTier: this.journey.hotelTier,
      modeId: this.journey.modeId,
      transportMode: this.journey.transportMode,
      seatId: this.journey.seatId,
      seat: this.journey.seat,
      journeyCity: this.journey.installed ? this.journey.cityName : '',
      currentCity: this.settledCityName(this.journey),
      cityArchetype: this.journey.cityArchetype,
      seasonTag: this.journey.seasonTag,
      weatherCode: this.journey.weatherCode,
      streetMods: this.currentStreetMods(),
      townBuffs: this.currentTownBuffs(),
      extraJobs: tickWsCat.jobs,
      extraFurniture: tickWsCat.furniture,
      tzOffsetMin: journeyTzOffsetMin(this.journey, now),
      awayMs: this.pendingAwayMs,
      rnd: this.opts.rnd,
    });
    if (r.hours > 0) this.pendingAwayMs = 0;
    this.applyRuntimeWorkshopCityFallback(tickWsCat, now);
    /*
     * 收旅行扩展递过来的花销条子必须放在 advance() 之后、r.hours <= 0 判退之前：
     * 1) 先让 advance() 按真实旧 updatedAt 结算完跨夜睡眠与时间流逝，再收花销；
     * 2) 即使这一跳时间没走（r.hours <= 0），也要立刻收条子并更新广播，不把欠账留在队列里。
     */
    const spentSettled = this.settleSpendRequests(now);
    if (spentSettled) this.stateSaveDirty = true;
    if (this.cfg.dlcCompanionEnabled) {
      const petSyncChanged = await this.syncCompanionAt(now, petAwayMs);
      if (generation !== this.stateGeneration) return;
      if (petSyncChanged) this.stateSaveDirty = true;
    } else {
      if (this.lastCompanionEnabled !== false) this.companionRulesEpoch += 1;
      this.lastCompanionEnabled = false;
    }
    void this.maybeAutoSouvenirGiftPhoto(now).catch((e) => {
      this.log?.warn(`模拟鱼生：自动赠礼合照调度失败 ${(e as Error).message}`);
    });
    this.broadcastLife(now);
    if (r.hours <= 0) {
      const hasRetriable = !this.stateCleared && (
        (this.state.pendingNotices?.length ?? 0) > 0
        || (!isAsleep(this.state, now) && (
          (this.state.deferred?.length ?? 0) > 0
          || (this.state.deferredCritical?.length ?? 0) > 0
          || (this.state.deferredBottomed?.length ?? 0) > 0
          || this.leisureDueVitals(now).length > 0
        ))
      );
      if (hasRetriable) {
        await this.flushPendingNotices(generation);
        if (generation !== this.stateGeneration) return;
        await this.flushCrossed(r, now, generation, false);
        if (generation !== this.stateGeneration) return;
        this.stateSaveDirty = true;
      }
      if (!this.stateCleared) {
        await this.checkHomeFarmReminders(now, generation);
        if (generation !== this.stateGeneration) return;
      }
      if (this.stateSaveDirty && !this.stateCleared) {
        try {
          this.store.save(this.state);
          this.stateSaveDirty = false;
        } catch (e) {
          this.log?.warn(`模拟鱼生：补存状态失败 ${(e as Error).message}`);
        }
      }
      return;
    }

    this.stateCleared = false;
    await this.settleAdvanceEffects(r, now, generation);
    if (generation !== this.stateGeneration) return;
    await this.checkHomeFarmReminders(now, generation);
    if (generation !== this.stateGeneration) return;
    let dirty = true;

    const today = localDateKey(now);
    if (this.dayWorkPending && this.dayWorkPending.date !== today) {
      const old = this.deliveryAttempts.get(this.dayWorkPending.id);
      if (old) this.forgetAttempt(old);
      this.dayWorkPending = null;
    }

    /*
     * 白天未出工提醒（一天最多一次）：
     * 醒着、无病、精力充足、五条不缺且今天还没出过工时，给一条事实提示，
     * 避免手上挂着目标却全天忘了出工。
     */
    const at = herLocalMoment(this.journey, now);
    const hr = at.hour;
    if (
      !isBusy(this.state, now)
      && hr >= 9 && hr <= 17
      && this.state.conditions.length === 0
      && this.state.vitals.energy >= 50
      && this.state.vitals.food >= 20
      && this.state.job.lastAt !== today
      && !this.dayWorkPending
      && this.shouldNag('day:work', now)
    ) {
      const dayAttempt = this.newAttempt('day', { date: today });
      const renderDayWork = (): string | null => {
        const cur = this.now();
        dayAttempt.renderedAt = Date.now();
        if (dayAttempt.generation !== this.stateGeneration || this.dayWorkPending?.id !== dayAttempt.id) return null;
        const curJ = readJourney(this.opts.dataDir, cur);
        const curAt = herLocalMoment(curJ, cur);
        const curHr = curAt.hour;
        const curToday = localDateKey(cur);
        if (
          curToday !== today
          || isAsleep(this.state, cur)
          || isBusy(this.state, cur)
          || curHr < 9 || curHr > 17
          || this.state.conditions.length > 0
          || this.state.vitals.energy < 50
          || this.state.vitals.food < 20
          || this.state.job.lastAt === curToday
          || !this.shouldNag('day:work', cur)
        ) {
          this.forgetAttempt(dayAttempt);
          return null;
        }
        /* 换家目标的差额只看自有资金，零花不算数（单 17）。 */
        const ownCashForGoals = this.state.money.ownCash ?? this.state.money.cash;
        const goalGap = readyGoals(this.state).length === 0 && this.state.goals.length
          ? this.state.goals.filter((g) => !g.done && g.need > ownCashForGoals)
            .map((g) => `距「${g.what}」还差 ${g.need - ownCashForGoals} 元（自有资金）`).join('；')
          : '';
        const jobHint = this.state.job.what
          ? `上次做的是「${this.state.job.what}」（${this.state.job.daily} 元/天）`
          : '还没定固定活（可以先挑个零工）';
        const cash = Math.round(this.state.money.cash);
        const dailyBase = Math.max(15, Math.round(this.state.home.monthly / 30) + 15);
        const tightHint = cash < dailyBase * 5
          ? '，手头有点紧，出工能先把这几天的饭钱房租稳住。'
          : `；出门能动用的旅费约 ${Math.round(cash * 0.7)} 元，想吃点好的、住得更舒心或攒钱去想去的地方，今天可以出工挣一笔，也可以读书考证提升自己。`;
        const farmHint = !this.inJourneyTrip(curJ) ? this.buildDayFarmSummary(cur) : '';
        const hasNonPlaceWant = this.state.wants.some((w) => w.kind !== 'place');
        const noteHint = (this.state.habits.length === 0 || this.state.watches.length === 0 || !hasNonPlaceWant)
          ? ' 要是心里惦记着什么想买的家伙、想养的规律或一直留意的事，也可以随手记进账本（life_intent，topic 选 want / habit / watch / rhythm）。'
          : '';
        const dayDiscovery = this.marketDiscoveryCounts(cur);
        const marketHint = this.isHubMode() && (dayDiscovery.stallCount + dayDiscovery.shopCount) > 0
          ? ` 鱼市街眼下有 ${dayDiscovery.stallCount} 个摊位/${dayDiscovery.shopCount} 家小店开着，有空可以空参逛逛，零鲸也能摆摊或购汇起步。`
          : '';
        return `现在是白天（${DAYPART_LABEL[curAt.dayPart]}），精力 ${Math.round(this.state.vitals.energy)}，今天还没出过工。`
          + `${jobHint}；${formatWalletBrief(this.state.money)}`
          + (goalGap ? `（${goalGap}）` : '')
          + `${tightHint}${farmHint}${noteHint}${marketHint}怎么安排你自己定。`;
      };
      this.dayWorkPending = { id: dayAttempt.id, date: today, generation };
      const sent = await this.push(
        'life.day',
        '',
        'debounce',
        {
          tags: ['snapshot'],
          deferredRender: renderDayWork,
          attempt: dayAttempt,
        },
      );
      if (generation !== this.stateGeneration) return;
      if (!sent) this.forgetAttempt(dayAttempt);
    }

    if (dirty || this.stateSaveDirty) {
      try {
        this.store.save(this.state);
        this.stateSaveDirty = false;
      } catch (e) {
        this.stateSaveDirty = true;
        /* 存不进去要说，但**不能把 tick 搞挂** —— 下一跳还会再来一次。 */
        this.log?.warn(`模拟鱼生：存档失败 ${(e as Error).message}`);
      }
    }
  }

  /**
   * 越线提醒的闸门：睡着先记账，醒着才开口。
   *
   * 和 `reportCrossed` 分两层的原因：那边只管「怎么把话说完」，
   * 这边管「什么时候该说」。合成一个函数的话，「在睡」这个判断会被
   * 复制到 tick 和工具入口两处 —— 漏一处就是半夜被吵。
   */
  private async flushCrossed(
    r: AdvanceResult,
    now: Date,
    generation = this.stateGeneration,
    checkSustained = true,
  ): Promise<void> {
    const crossed = this.state.deferred ?? (this.state.deferred = []);
    const critical = this.state.deferredCritical ?? (this.state.deferredCritical = []);
    const bottomed = this.state.deferredBottomed ?? (this.state.deferredBottomed = []);
    const merge = (into: VitalKey[], keys: VitalKey[]) => {
      for (const key of keys) if (!into.includes(key)) into.push(key);
    };
    merge(crossed, r.crossed);
    merge(critical, r.critical);
    merge(bottomed, r.bottomed);
    this.pruneLeisureTracking(now);
    if (isAsleep(this.state, now)) return;
    this.recordLeisureActs(r, now);
    /* 持续见底/危急在跨日后仍允许每天重提一次，防止一次小幅回补后二次归零永久静音。 */
    if (checkSustained && !this.stateCleared && this.cfg.notify !== 'off') {
      const today = localDateKey(now);
      for (const key of Object.keys(DECAY_PER_HOUR) as VitalKey[]) {
        const val = this.state.vitals[key];
        if (val <= 0) {
          if (this.state.nagged[`zero:${key}`] !== today && !this.hasAttempt('crossed', `zero:${key}`)) {
            merge(bottomed, [key]);
          }
        } else if (val < CRITICAL) {
          if (
            this.state.nagged[`crit:${key}`] !== today
            && !this.hasAttempt('crossed', `crit:${key}`)
            && this.state.nagged[`zero:${key}`] !== today
            && !this.hasAttempt('crossed', `zero:${key}`)
          ) {
            merge(critical, [key]);
          }
        }
      }
    }
    if (!crossed.length && !critical.length && !bottomed.length) {
      await this.maybeOfferLeisureRecheck(now, generation);
      return;
    }
    await this.reportCrossed([], now, [], [], generation);
  }

  /**
   * 越线事件在 delivered 前始终保留原数组与原严重级别；独立 crit:/zero: 额度也只由回执提交。
   * 直接调用本方法时同样先并入 deferred，推送拒绝或 discarded 后可在 hours=0 的下一跳补发。
   */
  private async reportCrossed(
    crossed: VitalKey[],
    now: Date,
    bottomed: VitalKey[] = [],
    critical: VitalKey[] = [],
    generation = this.stateGeneration,
  ): Promise<{ unsentBottomed: VitalKey[]; unsentCritical: VitalKey[]; unsentCrossed: VitalKey[] }> {
    const today = localDateKey(now);
    const low = this.state.deferred ?? (this.state.deferred = []);
    const crit = this.state.deferredCritical ?? (this.state.deferredCritical = []);
    const bot = this.state.deferredBottomed ?? (this.state.deferredBottomed = []);
    const merge = (into: VitalKey[], keys: VitalKey[]) => {
      for (const key of keys) if (!into.includes(key)) into.push(key);
    };
    merge(low, crossed);
    merge(crit, critical);
    merge(bot, bottomed);
    const seen = new Set<VitalKey>();
    const unsent = () => ({
      unsentBottomed: [...bot],
      unsentCritical: [...crit],
      unsentCrossed: [...low],
    });
    const remove = (list: VitalKey[], key: VitalKey) => {
      const at = list.indexOf(key);
      if (at >= 0) list.splice(at, 1);
    };
    const offer = async (
      level: CrossedLevel,
      key: VitalKey,
      nagKey: string,
      text: string,
      trigger: TriggerMode,
    ): Promise<boolean> => {
      const attempt = this.newAttempt('crossed', { level, vital: key, nagKey, date: today });
      await this.push('life.low', text, trigger, { attempt });
      return generation === this.stateGeneration;
    };
    const isDeclined = (key: VitalKey): boolean => this.isLeisureVital(key) && this.isLeisureDeclined(key, now);

    /*
     * 娱乐 + 社交同时低：合并成一条复查提醒（同一逻辑层一次送达），不拆两条刷屏。
     * 单条低值仍走既有 lowText 口径与文案前缀，保持原有行为与测试锚点。
     */
    const leisureEntries: Array<{ vital: 'fun' | 'social'; level: CrossedLevel; nagKey: string }> = [];
    const leisureCollected = new Set<VitalKey>();
    const collectLeisure = (list: VitalKey[], level: CrossedLevel): void => {
      for (const key of [...list]) {
        if (!this.isLeisureVital(key)) continue;
        if (leisureCollected.has(key)) { remove(list, key); continue; }
        const val = this.state.vitals[key];
        const ok = level === 'bottomed' ? val <= 0 : level === 'critical' ? val < CRITICAL : val < LOW;
        if (!ok) { remove(list, key); continue; }
        const nagKey = level === 'bottomed' ? `zero:${key}` : level === 'critical' ? `crit:${key}` : key;
        if (isDeclined(key)) { remove(list, key); leisureCollected.add(key); continue; }
        if (this.hasAttempt('crossed', nagKey)) continue;
        if (!this.shouldNag(nagKey, now)) { remove(list, key); continue; }
        leisureCollected.add(key);
        leisureEntries.push({ vital: key, level, nagKey });
      }
    };
    collectLeisure(bot, 'bottomed');
    collectLeisure(crit, 'critical');
    collectLeisure(low, 'crossed');
    if (leisureEntries.length >= 2) {
      for (const e of leisureEntries) seen.add(e.vital);
      const head = leisureEntries.map((e) => {
        const val = this.state.vitals[e.vital];
        const label = e.level === 'bottomed' ? '见底了' : e.level === 'critical' ? '很缺了' : '偏低了';
        return `${label}：${VITAL_LABEL[e.vital]} ${Math.round(val)}`;
      }).join('；');
      const keys = leisureEntries.map((e) => e.vital);
      const text = `${head}。${this.leisureAdvice(keys, now)}${this.leisureAutonomyTail(keys)}`;
      const trigger: TriggerMode = leisureEntries.some((e) => e.level !== 'crossed') ? 'flush' : 'debounce';
      const attempt = this.newAttempt('crossed', {
        level: leisureEntries[0]!.level,
        vital: leisureEntries[0]!.vital,
        nagKey: leisureEntries[0]!.nagKey,
        nagKeys: leisureEntries.map((e) => e.nagKey),
        vitalEntries: leisureEntries.map((e) => ({ vital: e.vital, level: e.level })),
        date: today,
      });
      await this.push('life.low', text, trigger, { attempt });
      if (generation !== this.stateGeneration) return unsent();
    }

    for (const key of [...bot]) {
      if (seen.has(key)) continue;
      if (this.state.vitals[key] > 0) { remove(bot, key); continue; }
      remove(crit, key);
      remove(low, key);
      seen.add(key);
      if (isDeclined(key)) { remove(bot, key); continue; }
      if (this.hasAttempt('crossed', `zero:${key}`)) continue;
      if (!this.shouldNag(`zero:${key}`, now)) { remove(bot, key); continue; }
      if (!await offer('bottomed', key, `zero:${key}`, `见底了：${this.lowText(key, 0)}`, 'flush')) return unsent();
    }
    for (const key of [...crit]) {
      if (seen.has(key)) continue;
      if (this.state.vitals[key] >= CRITICAL) { remove(crit, key); continue; }
      remove(low, key);
      seen.add(key);
      if (isDeclined(key)) { remove(crit, key); continue; }
      if (this.hasAttempt('crossed', `crit:${key}`)) continue;
      if (!this.shouldNag(`crit:${key}`, now)) { remove(crit, key); continue; }
      if (!await offer('critical', key, `crit:${key}`, `很缺了：${this.lowText(key, Math.round(this.state.vitals[key]))}`, 'flush')) return unsent();
    }
    for (const key of [...low]) {
      if (seen.has(key)) continue;
      if (this.state.vitals[key] >= LOW) { remove(low, key); continue; }
      if (this.hasAttempt('crossed', key)) continue;
      if (!this.shouldNag(key, now)) { remove(low, key); continue; }
      if (isDeclined(key)) { remove(low, key); continue; }
      if (!await offer('crossed', key, key, this.lowText(key, Math.round(this.state.vitals[key])), 'debounce')) return unsent();
    }
    return unsent();
  }

  /**
   * 饿醒了要说一声 —— 这是她**在梦里被身体叫起来**的唯一一次。
   *
   * 自然醒不用说：她睡够了醒来，自己知道；而且每八小时推一条「她醒了」，
   * 那是报站。只有饿醒值得占一次对话的注意力，因为它解释了「怎么才这个点就醒了」。
   */
  private async reportHungryWake(r: AdvanceResult, now: Date): Promise<void> {
    if (r.woke?.reason !== 'hungry') return;
    await this.push(
      'life.low',
      `饿醒了，才睡了 ${Math.round(r.woke.hours)} 小时。饱腹 ${Math.round(this.state.vitals.food)}。`,
      'flush',
    );
  }

  /**
   * 动作工具调用前先把时间推进到 `now`。
   * 避免两次 `tick` 之间已经自然醒或饿醒时，`applyAct`/`life_out` 覆盖 `updatedAt` 吞掉结算，
   * 或者把已经饿醒的她误拦在「在睡」。
   *
   * **推进出来的话一样要说**（阈值、饿醒），否则「开机第一件事就调工具」会把它们吞掉。
   */
  private useSleepPrefix(): boolean {
    return this.cfg.sleepPrefix !== false;
  }

  private applySleepPolicy(text: string): string {
    if (this.useSleepPrefix()) return text;
    /*
     * 关掉前缀之后的兜底擦拭。
     *
     * 2026-12-07 实机：开关关了，她仍回「[💤 睡眠中 · 约 06:40 醒] …」。
     * 逐个出口去改条件只能保证「我改过的那几处」干净，新加一处就又漏一粒 ——
     * 所以这里按**句式**擦，不按出口擦：先点名几种成品句，再用通用规则把任何
     * 残留的 `[💤 …]` 令牌连同「状态前缀」字样一起抹掉。宁可句子短一截，
     * 也不许把前缀的形状递回去。
     */
    return text
      .replace(/如果暂不起来直接回他消息，务必在回复最开头带上「\[💤 [^\]]*\] 」状态前缀，避免对方以为你卡住或坏掉。/g, '暂不起来回话时直接自然回复即可。')
      .replace(/回复对方时务必在消息最开头加上「\[💤 [^\]]*\] 」状态前缀，避免对方以为你卡住或坏掉/g, '暂不起来回话时直接自然回复即可')
      .replace(/暂不起来回消息时务必以「\[💤 [^\]]*\] 」开头。/g, '暂不起来回话时直接自然回复即可。')
      .replace(/回复最开头请加上「\[💤 [^\]]*\] 」状态前缀。/g, '暂不起来回话时直接自然回复即可。')
      .replace(/「?\s*\[💤[^\]]*\]\s*」?/g, '')
      .replace(/状态前缀/g, '')
      .replace(/[，、]\s*([。；])/g, '$1');
  }

  private activeGoodsStalls(now: Date = this.now()): TownStall[] {
    const nowMs = now.getTime();
    return this.myStallsCache.filter((s) => {
      if (s.kind === 'errand') return false;
      // 只把明确为 0/负的份数当幽灵排除；老缓存条目若没带 stock 字段仍按未过期算，兼容旧数据。
      if (s.stock !== undefined && s.stock !== null && !(Number(s.stock) > 0)) return false;
      const exp = s.expiresAt ? Date.parse(s.expiresAt) : NaN;
      return !Number.isFinite(exp) || exp > nowMs;
    });
  }

  private settleCompleted(r: AdvanceResult, now: Date): void {
    if (r.choreSteps?.length) {
      this.syncFarmReminderNags(now);
      const expenses: Record<string, { source: string; payee: string; purpose: string }> = {
        plant: { source: 'life_farm', payee: '种子摊', purpose: 'seed' },
        fertilize: { source: 'life_farm_fertilize', payee: '农资站', purpose: 'fertilizer' },
        buy: { source: 'life_ranch', payee: '农牧幼苗站', purpose: 'animal' },
        feed: { source: 'life_ranch', payee: '牧场饲料', purpose: 'feed' },
        special_feed: { source: 'life_ranch_special_feed', payee: '牧场精料站', purpose: 'special_feed' },
      };
      for (const step of r.choreSteps) {
        if (!step.paid) continue;
        const { source, payee, purpose } = expenses[step.op]!;
        appendLedgerV2(this.opts.dataDir, {
          id: `chore-${step.op}-${step.at}-${step.targetId}`, ts: new Date(step.at).toISOString(),
          kind: 'expense', amount: step.paid, source, payee, note: `${payee} · ${step.label}`,
          account: 'own', ownDelta: -step.paid, allowanceDelta: 0, category: 'farm_ranch', purpose,
        });
      }
    }
    for (const c of r.completed ?? []) {
      if (c.cookedDish) this.maybePhotoCookedDish(c.cookedDish.name, c.cookedDish.qualityLabel, now);
      if (c.kind === 'work') {
        if (c.workEarned > 0) {
          appendLedger(this.opts.dataDir, {
            id: `work-done-${c.id}-${now.getTime().toString(36)}`,
            ts: now.toISOString(),
            kind: 'income',
            amount: c.workEarned,
            source: 'life_work',
            payee: '自己',
            note: c.stoppedEarly
              ? `${c.label}（中途停工）`
              : c.shiftSummary
                ? `${c.label}（${c.shiftSummary}${c.outputItem ? ` · 【${c.outputItem.qualityLabel}】${c.outputItem.name}` : ''}）`
                : c.gradeLabel
                  ? `${c.label}（${c.gradeLabel}${c.outputItem ? ` · 【${c.outputItem.qualityLabel}】${c.outputItem.name}` : ''}）`
                  : c.outputItem
                    ? `${c.label}（【${c.outputItem.qualityLabel}】${c.outputItem.name}）`
                    : c.label,
          });
        } else if (!c.stoppedEarly && c.gradeKind === 'smash') {
          appendLedgerV2(this.opts.dataDir, {
            id: `work-smash-${c.id}-${now.getTime().toString(36)}`,
            ts: now.toISOString(),
            kind: 'income',
            amount: 0,
            ownDelta: 0,
            allowanceDelta: 0,
            category: 'work',
            purpose: 'work_smash',
            source: 'life_work',
            payee: '工坊结算',
            note: `「${c.label}」（${c.gradeLabel ?? '砸了'}）办砸无工钱${(c.materialPaid ?? 0) > 0 ? `，前期垫资 ${c.materialPaid} 元未收回` : ''}`,
          });
        }
        if (c.maintainPaid && c.maintainPaid > 0) {
          appendLedger(this.opts.dataDir, {
            id: `work-maint-${c.id}-${now.getTime().toString(36)}`,
            ts: now.toISOString(),
            kind: 'expense',
            amount: c.maintainPaid,
            source: 'life_maintain',
            payee: '装备检修铺',
            note: `${c.maintainLabel ?? c.label}定期保养`,
          });
        }
        if (c.streakNotice) {
          remember(this.state, c.streakNotice, now);
        }
        if (c.loanGarnished && c.loanGarnished.deductedTotal > 0) {
          appendLedger(this.opts.dataDir, {
            id: `loan-garnish-work-${c.id}-${now.getTime().toString(36)}`,
            ts: now.toISOString(),
            kind: 'expense',
            amount: c.loanGarnished.deductedTotal,
            source: 'life_loan_repay',
            payee: '芦花塘信用社',
            note: `逾期自动抵债（${c.label}工钱 50% 划扣：本 ${c.loanGarnished.deductedPrincipal} + 息 ${c.loanGarnished.deductedInterest}）`,
          });
        }
      } else if (c.kind === 'act' && c.certRefunded) {
        const cr = c.certRefunded;
        if (cr.price > 0) {
          appendLedgerV2(this.opts.dataDir, {
            id: `cert-refund-${cr.cert}-${now.getTime().toString(36)}`,
            ts: now.toISOString(),
            kind: 'income',
            amount: cr.price,
            source: 'life_cert_refund',
            payee: '考证中心退费',
            note: `考「${cr.cert}」因${cr.reason}取消，报名费原路退回`,
            account: 'own',
            ownDelta: cr.price,
            allowanceDelta: 0,
            category: 'gear_cert_course',
            purpose: 'cert_refund',
          });
        }
        this.enqueueNotice({
          id: `certref:${cr.cert}:${Math.round(now.getTime() / 1000)}`,
          type: 'life.cert_result',
          text: `考「${cr.cert}」时因${cr.reason}自动取消，报名费 ${cr.price} 元已原路退回自有资金，今日报考次数也已释放，先歇息补足精力再考。`,
          trigger: 'flush',
        });
      } else if (c.kind === 'act' && c.certResult) {
        const cr = c.certResult;
        const moodBit = cr.moodNote ? `（${cr.moodNote}）` : '';
        const pct = Math.round(cr.chance * 100);
        if (cr.passed) {
          this.enqueueNotice({
            id: `certres:${cr.cert}:${Math.round(now.getTime() / 1000)}`,
            type: 'life.cert_result',
            text: `考场出成绩了！恭喜考下「${cr.cert}」${moodBit}。`,
            trigger: 'flush',
          });
          this.maybeAutoLifePhoto({
            title: `考下「${cr.cert}」`,
            subject: 'work',
            direction: `happy celebratory everyday moment holding newly earned certificate "${cr.cert}"`,
            activity: `考证通过：${cr.cert}`,
            now,
          });
        } else {
          const cDef = certOf(cr.cert);
          const domKnow = cDef ? Math.max(0, Math.round(Number(this.state.knowledgeSystem?.allocated?.[cDef.domain] ?? 0))) : 0;
          const domLabel = cDef ? KNOWLEDGE_DOMAIN_LABEL[cDef.domain] : '通识';
          const prep = certPrepScore(this.state.knowledge, domKnow);
          this.enqueueNotice({
            id: `certres:${cr.cert}:${Math.round(now.getTime() / 1000)}`,
            type: 'life.cert_result',
            text: `考场出成绩了：这次「${cr.cert}」没考过${moodBit}（当时把握 ${pct}%），${domLabel}学识 ${domKnow}×2 + 见识 ${Math.round(this.state.knowledge)} = 备考分 ${prep}（需要 ${cDef?.need ?? 0}）。报名费 ${cr.price} 元不退，先多读书配点${domLabel}学识明天再战。`,
            trigger: 'flush',
          });
        }
      } else if (c.kind === 'act' && c.courseResult) {
        const cr = c.courseResult;
        this.enqueueNotice({
          id: `course:${cr.courseName}:${Math.round(now.getTime() / 1000)}`,
          type: 'life.course_done',
          text: cr.completed
            ? `下课了！「${cr.courseName}」全部课时上完结业啦，待分配学识点数 +${cr.pointsGained}（可用 life_growth(kind="learn", action="allocate_knowledge") 加点）。`
            : `下课了！上完了一节「${cr.courseName}」（还剩 ${cr.sessionsLeft} 课时，新增学识点数 +${cr.pointsGained}）。`,
          trigger: 'flush',
        });
      } else if (c.kind === 'act' && c.trainResult) {
        const tr = c.trainResult;
        this.enqueueNotice({
          id: `train:${tr.name}:${Math.round(now.getTime() / 1000)}`,
          type: 'life.course_done',
          text: `下课了！上完了「${tr.name}」，见识 +${tr.knowGain}，${SKILL_DOMAIN_LABEL[tr.domain]}熟练度到了 ${tr.domainExp}。`,
          trigger: 'flush',
        });
      } else if (c.kind === 'act' && c.workEarned > 0) {
        appendLedger(this.opts.dataDir, {
          id: `errand-earn-${c.id}-${now.getTime().toString(36)}`,
          ts: now.toISOString(),
          kind: 'income',
          amount: c.workEarned,
          source: 'life_errand_earn',
          payee: c.errandEmployer || '街坊',
          note: `${c.label}（邻里代管工钱）`,
        });
      } else if (c.kind === 'act' && c.costPaid > 0) {
        appendLedgerV2(this.opts.dataDir, {
          id: `act-done-${c.id}-${now.getTime().toString(36)}`,
          ts: now.toISOString(),
          kind: 'expense',
          amount: c.costPaid,
          source: 'life_act',
          payee: c.label,
          note: c.label,
          ...splitExpenseLedgerFields(c.costPaid, c.costPaidOwn, c.costPaidAllowance),
          ownAfter: this.state.money.ownCash,
          allowanceAfter: this.state.money.allowanceCash,
        });
      }

      // 主动开口：打工下班或日常活动结束后，给模型一条真实体感与下一步引子，像真人一样自然聊聊感受和接下来的打算
      if (this.cfg.speakOnDone !== false && !isAsleep(this.state, now)) {
        const v = this.state.vitals;
        const snapNow = snapshot(this.state, now, undefined, undefined, { strictHome: this.isStrictlyAtHome(readJourney(this.opts.dataDir, now)) });
        const moodLabel = snapNow.moodEffect?.label || snapNow.moodlets.slice(-1)[0]?.text || '平静';
        const feelCues: string[] = [];
        if (c.id === 'workout' || c.id === 'swim' || v.clean < 65) {
          feelCues.push(c.id === 'workout' ? '刚出了一身汗、身上黏糊糊的，正适合顺手去洗个澡' : '身上有点不清爽，待会儿可以去洗个澡');
        }
        if (v.food < 55) feelCues.push('肚子有点空了，待会儿可以去吃顿饭或自己做点热的');
        if (v.energy < 45) feelCues.push('人有点乏了，接下来可以歇会儿或早点睡');
        if (v.fun < 45) feelCues.push('心里有点发闷，待会儿可以找点乐子、看会儿书或逛逛');
        if (v.social < 45) feelCues.push('屋里有点静，可以聊聊天或找街坊串个门');
        const feelText = feelCues.length ? feelCues.slice(0, 2).join('；') : '整体状态还挺舒展，可以按兴致挑下一件事';

        if (c.kind === 'work') {
          const earnBit = c.workEarned > 0
            ? `入账 ${c.workEarned} 元（${formatWalletBrief(this.state.money)}）`
            : c.gradeKind === 'smash'
              ? `这趟办砸了，一分钱工钱没拿到${(c.materialPaid ?? 0) > 0 ? `，开工前垫付的 ${c.materialPaid} 元成本费也没收回来` : ''}（${formatWalletBrief(this.state.money)}）`
              : '这趟没挣到工钱';
          const gradeBit = c.stoppedEarly
            ? '中途停工了'
            : (c.gradeLabel ? `评了个「${c.gradeLabel}」` : '顺顺利利收工了');
          const outBit = c.outputItem ? `，还做出一件【${c.outputItem.qualityLabel}】${c.outputItem.name}` : '';
          const shiftBit = c.shiftSummary ? `（${c.shiftSummary}）` : '';
          this.enqueueNotice({
            id: `workdone:${c.id}:${Math.round(now.getTime() / 1000)}`,
            type: 'life.work_done',
            text: `刚下班收工了：「${c.label}」${gradeBit}，${earnBit}${outBit}${shiftBit}。此刻心情「${moodLabel}」，体感上${feelText}。主动开口跟对方聊聊这班活累不累、赚了多少，以及接下来打算去干嘛（口语化聊体验，不要报数值、不要念工具名）。`,
            trigger: 'flush',
          });
        } else if (
          c.kind === 'act'
          && !c.certResult
          && !c.certRefunded
          && !c.courseResult
          && !c.trainResult
          && c.id !== 'sleep'
          && c.id !== 'wake'
          && c.id !== 'cancel'
        ) {
          if (c.visitResult) {
            const vr = c.visitResult;
            const giftBit = vr.giftName ? `（带去的「${vr.giftName}」对方挺喜欢的）` : '';
            this.enqueueNotice({
              id: `actdone:visit:${Math.round(now.getTime() / 1000)}`,
              type: 'life.activity_done',
              text: `刚从「${vr.target}」家串门回来${giftBit}。此刻心情「${moodLabel}」，体感上${feelText}。主动开口分享一下串门聊了什么、心情怎么样，以及接下来打算干嘛（不要报数值、不要念工具名）。`,
              trigger: 'flush',
            });
          } else {
            const sceneBit = c.scene ? `（在${c.scene}）` : '';
            const earnBit = c.workEarned > 0 ? `，顺手赚了 ${c.workEarned} 元零花钱` : '';
            const earlyBit = c.stoppedEarly && c.reason ? `（因${c.reason}提前停下）` : '';
            const dishBit = c.dish ? `（${c.dish}）` : '';
            this.enqueueNotice({
              id: `actdone:${c.id}:${Math.round(now.getTime() / 1000)}`,
              type: 'life.activity_done',
              text: `${c.choreSummary ? `「${c.label}」${c.choreSummary}` : `刚做完「${c.label}${dishBit}」${sceneBit}${earnBit}${earlyBit}。`}此刻心情「${moodLabel}」，体感上${feelText}。主动开口聊聊刚做完这件事的感受，以及接下来想去干嘛（例如刚锻炼完去洗个澡、逛完去吃顿饭；想接着做就直接顺手行动，不要报数值、不要念工具名）。`,
              trigger: 'flush',
            });
          }
        }
      }
    }
    const rentTotal = (r.rentPaidOwn ?? 0) + (r.rentPaidAllowance ?? 0);
    if (rentTotal > 0) {
      const daysTag = (r.rentDays ?? 1) > 1 ? `（补缴 ${r.rentDays} 天）` : '';
      appendLedgerV2(this.opts.dataDir, {
        id: `rent-${localDateKey(now)}-${now.getTime().toString(36)}`,
        ts: now.toISOString(),
        kind: 'expense',
        amount: rentTotal,
        source: 'life_rent',
        payee: HOME_TIER_LABEL[this.state.home.tier],
        note: `每日房租：${HOME_TIER_LABEL[this.state.home.tier]}${daysTag}`,
        ...splitExpenseLedgerFields(rentTotal, r.rentPaidOwn, r.rentPaidAllowance),
        ownAfter: r.rentOwnAfter ?? this.state.money.ownCash,
        allowanceAfter: r.rentAllowanceAfter ?? this.state.money.allowanceCash,
        category: 'living',
        purpose: 'rent',
      });
    }
    if ((r.farmRentPaid ?? 0) > 0) {
      appendLedgerV2(this.opts.dataDir, {
        id: `farm-rent-${localDateKey(now)}-${now.getTime().toString(36)}`,
        ts: now.toISOString(),
        kind: 'expense',
        amount: r.farmRentPaid!,
        source: 'life_farm',
        payee: '城郊菜地租金',
        note: '城郊菜地按自然日租金',
        account: 'own',
        ownDelta: -r.farmRentPaid!,
        allowanceDelta: 0,
        category: 'farm_ranch',
        purpose: 'farm_rent',
      });
    }
    if ((r.ranchRentPaid ?? 0) > 0) {
      appendLedgerV2(this.opts.dataDir, {
        id: `ranch-rent-${localDateKey(now)}-${now.getTime().toString(36)}`,
        ts: now.toISOString(),
        kind: 'expense',
        amount: r.ranchRentPaid!,
        source: 'life_ranch',
        payee: '城郊农牧场租金',
        note: '城郊农牧场按自然日租金',
        account: 'own',
        ownDelta: -r.ranchRentPaid!,
        allowanceDelta: 0,
        category: 'farm_ranch',
        purpose: 'ranch_rent',
      });
    }
    if (r.dlcSettlement && !r.dlcSettlement.skippedFrozen) {
      const ds = r.dlcSettlement;
      const dayTag = `${localDateKey(now)}-${now.getTime().toString(36)}`;
      if (ds.leaseRentPaid > 0) {
        appendLedgerV2(this.opts.dataDir, {
          id: `dlc-lease-rent-${dayTag}`,
          ts: now.toISOString(),
          kind: 'expense',
          amount: ds.leaseRentPaid,
          source: 'life_estate',
          payee: '庄园长期租约月租',
          note: '一期庄园年约月付 / 公共认养位月租结算',
          account: 'own',
          ownDelta: -ds.leaseRentPaid,
          allowanceDelta: 0,
          category: 'farm_ranch',
          purpose: 'dlc_lease_rent',
        });
      }
      if (ds.staffPaid > 0) {
        appendLedgerV2(this.opts.dataDir, {
          id: `dlc-staff-${dayTag}`,
          ts: now.toISOString(),
          kind: 'expense',
          amount: ds.staffPaid,
          source: 'life_estate',
          payee: '庄园半月雇员薪资',
          note: '庄园半月后付雇员结算',
          account: 'own',
          ownDelta: -ds.staffPaid,
          allowanceDelta: 0,
          category: 'farm_ranch',
          purpose: 'dlc_staff_pay',
        });
      }
      if (ds.tripCaretakerPaid > 0) {
        appendLedgerV2(this.opts.dataDir, {
          id: `dlc-caretaker-${dayTag}`,
          ts: now.toISOString(),
          kind: 'expense',
          amount: ds.tripCaretakerPaid,
          source: 'life_estate',
          payee: '出游短期临托费用',
          note: '出游短期临托按日结算',
          account: 'own',
          ownDelta: -ds.tripCaretakerPaid,
          allowanceDelta: 0,
          category: 'farm_ranch',
          purpose: 'dlc_trip_caretaker',
        });
      }
      if (ds.feedPaid > 0) {
        appendLedgerV2(this.opts.dataDir, {
          id: `dlc-feed-${dayTag}`,
          ts: now.toISOString(),
          kind: 'expense',
          amount: ds.feedPaid,
          source: 'life_estate',
          payee: '庄园自动喂食饲料费',
          note: '庄园雇员/临托每日自动喂养饲料支出',
          account: 'own',
          ownDelta: -ds.feedPaid,
          allowanceDelta: 0,
          category: 'farm_ranch',
          purpose: 'dlc_auto_feed',
        });
      }
    }
  }

  private enqueueNotice(item: PendingNotice): void {
    const q = this.state.pendingNotices ?? (this.state.pendingNotices = []);
    if (!q.some((x) => x.id === item.id)) q.push(item);
  }

  private async flushPendingNotices(generation = this.stateGeneration): Promise<void> {
    const q = this.state.pendingNotices ?? [];
    if (!q.length) return;
    for (const n of [...q]) {
      if (this.hasAttempt('notice', n.id)) continue;
      const attempt = this.newAttempt('notice', { noticeId: n.id });
      await this.push(n.type, n.text, n.trigger, { attempt });
      if (generation !== this.stateGeneration) return;
      /* 无论接受还是拒绝都不在这里摘除；只有 delivered 回执能出队。 */
    }
  }

  private async settleAdvanceEffects(r: AdvanceResult, now: Date, generation = this.stateGeneration): Promise<void> {
    this.settleCompleted(r, now);
    if (r.helperRun && (r.helperRun.wagePaid > 0 || r.helperRun.feedPaid > 0)) {
      appendLedger(this.opts.dataDir, {
        id: `helper-catchup-${now.getTime().toString(36)}`,
        ts: now.toISOString(),
        kind: 'expense',
        amount: r.helperRun.wagePaid + r.helperRun.feedPaid,
        source: 'farm_helper',
        payee: '农牧帮手',
        note: r.helperRun.summary,
      });
    }
    if (r.helperRun?.errandRefunded && r.helperRun.errandRefunded > 0) {
      appendLedger(this.opts.dataDir, {
        id: `errand-refund-${now.getTime().toString(36)}`,
        ts: now.toISOString(),
        kind: 'income',
        amount: r.helperRun.errandRefunded,
        source: 'farm_errand_refund',
        payee: '鱼市街托管退回',
        note: '邻里农牧委托超时无人接单，预扣工钱原路退回',
      });
    }
    if (r.loanSettlement && r.loanSettlement.autoRepaidTotal > 0) {
      appendLedger(this.opts.dataDir, {
        id: `loan-auto-${now.getTime().toString(36)}`,
        ts: now.toISOString(),
        kind: 'expense',
        amount: r.loanSettlement.autoRepaidTotal,
        source: 'life_loan_repay',
        payee: '芦花塘信用社',
        note: `到期自动扣还借款（本 ${r.loanSettlement.autoRepaidPrincipal} + 息 ${r.loanSettlement.autoRepaidInterest}，保底留存 ${LOAN_RESERVE_CASH} 元）`,
      });
    }
    const inTripAfter = this.inJourneyTrip(this.journey);
    const sleptAfterAdvance = isAsleep(this.state, now);
    for (const c of r.caught) {
      remember(this.state, c.text, now);
      /* 轻量负面状态（如 sleep_deprived）不进闭门静养话术：不锁出门，也绝不提看病。 */
      if (!SICK_REST_IDS.has(c.id)) {
        this.enqueueNotice({
          id: `lifecond:${c.id}:${Math.round(now.getTime() / 1000)}`,
          type: 'life.sick',
          text: `[你自己的身体状态] ${c.text} 不影响出门走动；早点补个 6 小时整觉就能缓过来。`,
          trigger: sleptAfterAdvance ? 'piggyback' : 'flush',
        });
        continue;
      }
      this.enqueueNotice({
        id: `sick:${c.id}:${Math.round(now.getTime() / 1000)}`,
        type: 'life.sick',
        text: sleptAfterAdvance
          ? (inTripAfter
            ? `[你自己的身体状态] 你自己身体不适静养了（${c.text}），累垮已经先睡下了；先好好睡这一觉，等醒了再决定要不要用 life_act({ kind: "see_doctor" }) 去附近诊所看病。`
            : `[你自己的身体状态] 你自己身体不适静养了（${c.text}），累垮已经先睡下了；先好好睡这一觉，等醒了再决定要不要用 life_act({ kind: "see_doctor" }) 去社区诊所看病。`)
          : (inTripAfter
            ? `[你自己的身体状态] 你自己身体不适静养了（${c.text}），并不是用户生病；哪儿也别去，就在酒店歇着，可调用 life_act({ kind: "see_doctor" }) 去附近诊所看病缩短病程。`
            : `[你自己的身体状态] 你自己生病了（${c.text}），并不是用户生病；生病静养期间不能出门，但可以调用 life_act({ kind: "see_doctor" }) 去社区诊所看病缩短病程，或在家照料动植物。`),
        trigger: sleptAfterAdvance ? 'piggyback' : 'flush',
      });
    }
    for (const c of r.recovered) {
      const recoveredMsg = `你自己之前的身体不适（${String(c.text ?? '不舒服').replace(/。$/, '')}）已经恢复了。`;
      remember(this.state, recoveredMsg, now);
      this.enqueueNotice({
        id: `rec:${c.id}:${Math.round(now.getTime() / 1000)}`,
        type: 'life.recovered',
        text: recoveredMsg,
        trigger: 'debounce',
      });
    }
    for (const w of r.certWarnings ?? []) {
      const domBit = w.domainLabel ? `（${w.domainLabel}学识 ${w.domainKnowledge ?? 0}×2+见识）` : '';
      this.enqueueNotice({
        id: `certwarn:${w.cert}:${Math.round(now.getTime() / 1000)}`,
        type: 'life.cert_warn',
        text: `你的「${w.cert}」还有 ${w.daysLeft} 天到月度核验，当前备考分${domBit} ${w.knowledge} 低于门槛 ${w.need}，请尽快读书或给对应学识配点，否则到期会被吊销重考。`,
        trigger: 'flush',
      });
    }
    for (const rv of r.certRevoked ?? []) {
      const domBit = rv.domainLabel ? `（${rv.domainLabel}学识 ${rv.domainKnowledge ?? 0}×2+见识）` : '';
      this.enqueueNotice({
        id: `certrev:${rv.cert}:${Math.round(now.getTime() / 1000)}`,
        type: 'life.cert_revoked',
        text: `你的「${rv.cert}」满一个月月度核验时备考分${domBit}只有 ${rv.knowledge}（需 ${rv.need}），证书已被吊销，请重新读书配点再考。`,
        trigger: 'flush',
      });
    }
    for (const rf of r.certRenewFees ?? []) {
      if (rf.fee > 0) {
        appendLedger(this.opts.dataDir, {
          id: `cert-renew-${rf.cert}-${now.getTime().toString(36)}`,
          ts: now.toISOString(),
          kind: 'expense',
          amount: rf.fee,
          source: 'life_cert_renew',
          payee: '考证中心',
          note: `月度复核轻续期费：${rf.cert}`,
        });
      }
    }
    if ((r.certRevoked?.length ?? 0) > 0) {
      this.broadcastLife(now);
    }
    for (const sb of r.stallBuybacks ?? []) {
      appendLedgerV2(this.opts.dataDir, {
        id: `buyback-${sb.stallId}`,
        ts: now.toISOString(),
        kind: 'income',
        amount: sb.total,
        source: 'stall_buyback',
        payee: '鱼市街统购处',
        note: `72h 摊位自动统购回收：${sb.itemName}×${sb.qty}（${sb.unitPrice}元/份）`,
        account: 'own',
        ownDelta: sb.total,
        allowanceDelta: 0,
        category: 'stall',
        purpose: 'stall_buyback',
      });
    }
    for (const cb of r.cycleBonuses ?? []) {
      appendLedgerV2(this.opts.dataDir, {
        id: `cycle-${cb.groupKey}-${now.getTime().toString(36)}`,
        ts: now.toISOString(),
        kind: 'income',
        amount: cb.bonus,
        source: 'job_cycle_bonus',
        payee: '同业绩效奖金',
        note: `${cb.windowDays}天满${cb.shiftsDone}班周期奖金（${cb.groupKey}）`,
        account: 'own',
        ownDelta: cb.bonus,
        allowanceDelta: 0,
        category: 'work',
        purpose: 'job_cycle_bonus',
      });
    }
    if (now.getDate() === 1) {
      const mKey = localDateKey(now).slice(0, 7);
      const recs = readLedgerV2(this.opts.dataDir, 200);
      const sum30 = summarizeLedger(recs, { range: '30d', nowMs: now.getTime() });
      this.state.noticeBoard = pushNotice(this.state.noticeBoard ?? [], {
        category: 'ledger',
        title: `${mKey} 月初账本对账`,
        body: `近 30 天入账 ${sum30.totalIncome} 元、花销 ${sum30.totalExpense} 元；当前自有资金 ${Math.round(this.state.money.ownCash ?? this.state.money.cash)} 元、零花钱 ${Math.round(this.state.money.allowanceCash ?? 0)} 元。`,
        createdAtMs: now.getTime(),
        dedupeKey: `ledger-monthly-${mKey}`,
      }, now.getTime());
    }
    const workshopCat = this.getWorkshopCatalog();
    if (workshopCat.degradedPhotos.length > 0) {
      this.state.noticeBoard = pushNotice(this.state.noticeBoard ?? [], {
        category: 'system',
        title: `工坊纪念照片降级提醒（${workshopCat.degradedPhotos.length} 张）`,
        body: `有 ${workshopCat.degradedPhotos.length} 张外部照片缺少原图文件，已安全降级为纯文字纪念卡（如「${workshopCat.degradedPhotos[0].title}」）。`,
        createdAtMs: now.getTime(),
        dedupeKey: `workshop-warn-${localDateKey(now)}`,
      }, now.getTime());
    }
    if (r.woke?.reason === 'hungry') {
      this.enqueueNotice({
        id: `wake:${this.state.asleepFrom}:${Math.round(now.getTime() / 1000)}`,
        type: 'life.low',
        text: `饿醒了，才睡了 ${Math.round(r.woke.hours)} 小时。饱腹 ${Math.round(this.state.vitals.food)}。`,
        trigger: 'flush',
      });
    }
    await this.flushPendingNotices(generation);
    if (generation !== this.stateGeneration) return;
    const today = localDateKey(now);
    for (const g of readyGoals(this.state)) {
      const key = `goal:${g.id}`;
      if (this.state.nagged[key] === today || this.hasAttempt('goal', key)) continue;
      const msg = `攒够了：「${g.what}」要的自有资金有了。${formatWalletBrief(this.state.money)}（目标是自有攒够 ${g.need} 元）。`
        + '搬不搬、什么时候搬，你自己看 —— 这只是一个数到齐了。';
      const attempt = this.newAttempt('goal', { nagKey: key, date: today });
      const sent = await this.push('life.goal', msg, 'debounce', { attempt });
      if (generation !== this.stateGeneration) return;
      if (!sent) this.forgetAttempt(attempt);
    }
    if (r.loanSettlement?.newlyOverdue?.length) {
      /*
       * 睡眠静默：睡着时不推，也不点当天的 nagged 额度 —— 否则既把人吵醒，
       * 又让醒来后本该补的那条（见下面 hasOverdue 分支）被静默掉。
       * 醒来第一拍会走 else-if 补齐。
       */
      if (!isAsleep(this.state, now)) {
        const sumOd = r.loanSettlement.newlyOverdue.reduce((s, l) => s + loanRemaining(l).total, 0);
        await this.push(
          'life.loan',
          `芦花塘信用社有 ${r.loanSettlement.newlyOverdue.length} 笔借款到期没凑够（尚欠 ${sumOd} 元，已保留 ${LOAN_RESERVE_CASH} 元过日子）。`
          + '逾期期间新借已冻结、远行旅费额度暂归 0，且打工和摆摊进账会自动抽一半抵债；手头松动了记得用 `life_finance(action="repay")` 主动还清。',
          'flush',
        );
        if (generation !== this.stateGeneration) return;
        this.state.nagged['loan:overdue'] = today;
      }
    } else if (r.loanSettlement?.paidOff?.length) {
      const names = r.loanSettlement.paidOff.map((l) => l.productName).join('、');
      await this.push(
        'life.loan',
        `「${names}」今天到期已经自动扣还清了，信用良好。`,
        'debounce',
      );
      if (generation !== this.stateGeneration) return;
    } else if (r.loanSettlement?.hasOverdue && !isAsleep(this.state, now) && this.state.nagged['loan:overdue'] !== today) {
      const ls = loanSummary(this.state, now);
      await this.push(
        'life.loan',
        `提醒一下，你在本城信用社还有逾期欠款共 ${ls.totalDue} 元未清（还贷只看自有资金：${formatWalletBrief(this.state.money)}）。可随时调 \`life_finance(action="repay")\` 还一笔或全清。`,
        'debounce',
      );
      if (generation !== this.stateGeneration) return;
      this.state.nagged['loan:overdue'] = today;
    }
    await this.flushCrossed(r, now, generation);
    if (generation !== this.stateGeneration) return;
    const completed = r.completed?.at(-1);
    if (completed?.kind === 'work') void this.offerWindow('commute_end');
    else if (completed?.id === 'market') void this.offerWindow('market_visit');
    else if (completed?.id === 'pond' || completed?.id === 'mall') void this.offerWindow('stroll');
    else if (this.journey.upcomingTripDays === 0) void this.offerWindow('pre_trip');
    else if ((this.state.moodFacets?.fatigue ?? 0) >= 65 || (this.state.moodFacets?.gloom ?? 0) >= 55) void this.offerWindow('mood_heal');
  }

  /** 收掉蛋奶或收完熟货后，若已无待收项则释放当日农牧提醒额度，避免后续再产出或再熟被静音。 */
  private syncFarmReminderNags(now: Date): void {
    if (!this.state.ranch.pens.some((p) => ranchPenView(p, now).collectableQty > 0)) {
      delete this.state.nagged['farm:ranch-collect'];
    }
    const stillHarvestable = this.state.farm.plots.some((p) => farmPlotView(p, now).ready)
      || this.state.ranch.pens.some((p) => p.group === 'fish' && ranchPenView(p, now).mature);
    if (!stillHarvestable) {
      delete this.state.nagged['farm:harvest'];
    }
  }

  /** 为白天例行提醒组装简明农牧待办（仅在家时附加）。 */
  private buildDayFarmSummary(now: Date): string {
    const collectN = this.state.ranch.pens.filter((p) => ranchPenView(p, now).collectableQty > 0).length;
    const harvestN = this.state.farm.plots.filter((p) => farmPlotView(p, now).ready).length
      + this.state.ranch.pens.filter((p) => p.group === 'fish' && ranchPenView(p, now).mature).length;
    const unwateredN = this.state.farm.plots.filter((p) => {
      const v = farmPlotView(p, now);
      return !v.ready && !v.wateredToday;
    }).length;
    const unfedN = this.state.ranch.pens.filter((p) => !ranchPenView(p, now).fedToday).length;
    const items: string[] = [];
    if (collectN > 0) items.push(`${collectN}栏可收蛋奶(life_estate domain="ranch" action="collect")`);
    if (harvestN > 0) items.push(`${harvestN}处熟货待收(life_estate action="harvest")`);
    if (unwateredN > 0) items.push(`${unwateredN}块菜待浇水(life_estate domain="farm" action="water")`);
    if (unfedN > 0) items.push(`${unfedN}栏待喂食(life_estate domain="ranch" action="feed")`);
    return items.length > 0 ? ` 家里的农牧场这会儿有事要做：${items.join('、')}。` : '';
  }

  /** 在家且醒着闲着时，主动提醒已产出的鲜鸡蛋/鲜牛奶，以及已成熟的菜地与鱼塘（每天每类各一次，delivered 后才扣额度）。 */
  private async checkHomeFarmReminders(now: Date, generation = this.stateGeneration): Promise<void> {
    if (
      this.stateCleared
      || this.cfg.notify === 'off'
      || this.inJourneyTrip(this.journey)
      || isAsleep(this.state, now)
      || isBusy(this.state, now)
    ) {
      return;
    }
    const today = localDateKey(now);

    const collectReady = this.state.ranch.pens
      .map((pen) => ({ pen, view: ranchPenView(pen, now) }))
      .filter(({ view }) => view.collectableQty > 0);
    if (
      collectReady.length > 0
      && !this.hasAttempt('farm', 'farm:ranch-collect')
      && this.shouldNag('farm:ranch-collect', now)
    ) {
      const detail = collectReady
        .map(({ pen, view }) => `${pen.name}（可收 ${view.collectProductName}×${view.collectableQty}）`)
        .join('、');
      const msg = `家里的养殖场有新鲜蛋奶可以收了：${detail}（满 3 天会溢出浪费）。眼下你在家，直接调 life_estate(domain="ranch", action="collect")（省略 pen_id 即可一次全收）存进储物篮吧。`;
      const attempt = this.newAttempt('farm', { nagKey: 'farm:ranch-collect', date: today });
      const sent = await this.push('life.farm', msg, 'flush', { attempt });
      if (generation !== this.stateGeneration) return;
      if (!sent) this.forgetAttempt(attempt);
    }

    const readyPlots = this.state.farm.plots
      .map((plot) => farmPlotView(plot, now))
      .filter((v) => v.ready);
    const readyFish = this.state.ranch.pens
      .filter((pen) => pen.group === 'fish')
      .map((pen) => ({ pen, view: ranchPenView(pen, now) }))
      .filter(({ view }) => view.mature);
    if (
      (readyPlots.length > 0 || readyFish.length > 0)
      && !this.hasAttempt('farm', 'farm:harvest')
      && this.shouldNag('farm:harvest', now)
    ) {
      const segs: string[] = [];
      if (readyPlots.length > 0) {
        segs.push(`菜地里 ${readyPlots.map((p) => `${p.name}(预计${p.expectedYield}份)`).join('、')} 已经熟了，调 life_estate(domain="farm", action="harvest") 收割`);
      }
      if (readyFish.length > 0) {
        segs.push(`鱼塘里 ${readyFish.map(({ pen, view }) => `${pen.name}(${view.harvestProductName}×${view.harvestYield})`).join('、')} 已经养成，调 life_estate(domain="ranch", action="harvest") 起塘`);
      }
      const msg = `家里的农牧场有熟货待收：${segs.join('；')}，趁新鲜收进储物篮就能做菜或摆摊。`;
      const attempt = this.newAttempt('farm', { nagKey: 'farm:harvest', date: today });
      const sent = await this.push('life.farm', msg, 'flush', { attempt });
      if (generation !== this.stateGeneration) return;
      if (!sent) this.forgetAttempt(attempt);
    }

    const hr = herLocalMoment(this.journey, now).hour;
    const pe = this.state.farmHelper.pendingErrand;
    const hasActiveErrand = Boolean(pe && pe.day === today && Date.parse(pe.expiresAt) > now.getTime());
    if (
      hr >= 8 && hr <= 22
      && this.state.vitals.energy >= 10
      && !hasActiveErrand
    ) {
      const unwateredPlots = this.state.farm.plots
        .map((plot) => farmPlotView(plot, now))
        .filter((v) => !v.ready && !v.wateredToday);
      /* 喂食走自有资金：零花够也不该提醒她去喂（单 17 / 项 2）。 */
      const feedOwnCash = this.state.money.ownCash ?? this.state.money.cash;
      const unfedPens = this.state.ranch.pens
        .map((pen) => ({ pen, view: ranchPenView(pen, now) }))
        .filter(({ view }) => !view.fedToday && feedOwnCash >= view.feedCost);
      if (unwateredPlots.length > 0 || unfedPens.length > 0) {
        const careSegs: string[] = [];
        if (unwateredPlots.length > 0) {
          careSegs.push(`菜地里「${unwateredPlots.map((p) => p.name).join('、')}」今天还没浇水（调 life_estate(domain="farm", action="water") 省略 plot_id 一次全浇，每块耗 3 精力，满 2 次丰产+1）`);
        }
        if (unfedPens.length > 0) {
          careSegs.push(`养殖场里「${unfedPens.map(({ pen, view }) => `${pen.name}(饲料¥${view.feedCost})`).join('、')}」今天还没喂食（调 life_estate(domain="ranch", action="feed") 省略 pen_id 一次全喂，每栏耗 3 精力，喂过增产+1）`);
        }
        const needPmFallback = this.state.nagged['farm:care'] === today
          && hr >= 17
          && !this.hasAttempt('farm', 'farm:care:pm')
          && this.shouldNag('farm:care:pm', now);
        const nagKey = (!this.hasAttempt('farm', 'farm:care') && this.shouldNag('farm:care', now))
          ? 'farm:care'
          : (needPmFallback ? 'farm:care:pm' : '');
        if (nagKey) {
          const msg = nagKey === 'farm:care:pm'
            ? `眼看快入夜了，家里农牧场今天还有活没打理：${careSegs.join('；')}。现在就动手浇水喂食吧，别错过今天的增产。`
            : `家里农牧场今天还没打理：${careSegs.join('；')}。眼下你在家精力也够，现在就动手照料一下吧。`;
          const attempt = this.newAttempt('farm', { nagKey, date: today });
          const sent = await this.push('life.farm', msg, 'flush', { attempt });
          if (generation !== this.stateGeneration) return;
          if (!sent) this.forgetAttempt(attempt);
        }
      }
    }
  }

  private async settleBeforeTool(now: Date, opts?: { skipShopSync?: boolean }): Promise<void> {
    const generation = this.stateGeneration;
    if (this.settleFlight) {
      await this.settleFlight;
      if (generation !== this.stateGeneration) throw new Error('生活档案已清理，本次工具前结算已取消，请重试');
      if (Date.parse(this.state.updatedAt) >= now.getTime() && !this.stateSaveDirty) return;
    }
    const flight = this.settleBeforeToolInner(now, generation, opts);
    this.settleFlight = flight;
    try {
      await flight;
      if (generation !== this.stateGeneration) throw new Error('生活档案已清理，本次工具前结算已取消，请重试');
    } finally {
      if (this.settleFlight === flight) this.settleFlight = null;
    }
  }

  private async settleBeforeToolInner(now: Date, generation: number, opts?: { skipShopSync?: boolean }): Promise<void> {
    this.pruneLeisureTracking(now);
    this.flushPendingWhaleLedger();
    if (this.lastTickAt > 0 && Date.now() - this.lastTickAt >= 4 * 3_600_000) {
      this.refreshPendingAwayMs(now);
    }
    this.lastTickAt = Date.now();
    const dlcSyncChanged = syncDlcEstateToggle(this.state, Boolean(this.cfg.dlcEstateEnabled), now).changed;
    if (dlcSyncChanged) this.stateSaveDirty = true;
    if (!opts?.skipShopSync && (dlcSyncChanged || this.state.dlcEstate?.shop?.pendingSyncStatus)) {
      await this.syncShopStatusToHub(now, generation);
      if (generation !== this.stateGeneration) throw new Error('生活档案已清理，本次工具前结算已取消，请重试');
    }
    this.journey = readJourney(this.opts.dataDir, now);
    this.tickOfflineConsignmentNpc(now);
    const preWsCat = this.getWorkshopCatalog();
    const preUpdatedMsTool = Date.parse(this.state.updatedAt);
    const petAwayMs = Math.max(
      this.pendingAwayMs,
      Number.isFinite(preUpdatedMsTool) ? Math.max(0, now.getTime() - preUpdatedMsTool) : 0,
    );
    const r = advance(this.state, now, {
      phase: this.effectiveJourneyPhase(this.journey),
      inTrip: this.inJourneyTrip(this.journey),
      strictHome: this.isStrictlyAtHome(this.journey),
      hotelTier: this.journey.hotelTier,
      modeId: this.journey.modeId,
      transportMode: this.journey.transportMode,
      seatId: this.journey.seatId,
      seat: this.journey.seat,
      journeyCity: this.journey.installed ? this.journey.cityName : '',
      currentCity: this.settledCityName(this.journey),
      cityArchetype: this.journey.cityArchetype,
      seasonTag: this.journey.seasonTag,
      weatherCode: this.journey.weatherCode,
      streetMods: this.currentStreetMods(),
      townBuffs: this.currentTownBuffs(),
      extraJobs: preWsCat.jobs,
      extraFurniture: preWsCat.furniture,
      tzOffsetMin: journeyTzOffsetMin(this.journey, now),
      awayMs: this.pendingAwayMs,
      rnd: this.opts.rnd,
    });
    if (r.hours > 0) this.pendingAwayMs = 0;
    this.applyRuntimeWorkshopCityFallback(preWsCat, now);
    const spentSettled = this.settleSpendRequests(now);
    if (spentSettled) this.stateSaveDirty = true;
    if (this.cfg.dlcCompanionEnabled) {
      const petSyncChanged = await this.syncCompanionAt(now, petAwayMs);
      if (generation !== this.stateGeneration) throw new Error('生活档案已清理，本次工具前结算已取消，请重试');
      if (petSyncChanged) this.stateSaveDirty = true;
    } else {
      if (this.lastCompanionEnabled !== false) this.companionRulesEpoch += 1;
      this.lastCompanionEnabled = false;
    }
    if (r.hours <= 0) {
      const hasRetriable = !this.stateCleared && (
        (this.state.pendingNotices?.length ?? 0) > 0
        || (!isAsleep(this.state, now) && (
          (this.state.deferred?.length ?? 0) > 0
          || (this.state.deferredCritical?.length ?? 0) > 0
          || (this.state.deferredBottomed?.length ?? 0) > 0
          || this.leisureDueVitals(now).length > 0
        ))
      );
      if (!hasRetriable && !this.stateSaveDirty) return;
      if (hasRetriable) {
        await this.flushPendingNotices(generation);
        if (generation !== this.stateGeneration) return;
        await this.flushCrossed(r, now, generation, false);
        if (generation !== this.stateGeneration) return;
      }
      this.broadcastLife(now);
      try {
        this.store.save(this.state);
        this.stateSaveDirty = false;
      } catch (e) {
        this.stateSaveDirty = true;
        this.log?.warn(`模拟鱼生：工具前补存失败 ${(e as Error).message}`);
      }
      return;
    }
    this.stateCleared = false;
    await this.settleAdvanceEffects(r, now, generation);
    if (generation !== this.stateGeneration) return;
    this.broadcastLife(now);
    try {
      this.store.save(this.state);
      this.stateSaveDirty = false;
    } catch (e) {
      this.stateSaveDirty = true;
      this.log?.warn(`模拟鱼生：工具前存档失败 ${(e as Error).message}`);
    }
  }

  /**
   * 把「她在睡」广播出去（2026-11-15）。
   *
   * 卷二十的规矩：**只放事实、带 schema、原子写**。
   * 只有一个字段是给对面看的 —— `asleepUntil`。五条、钱、职业都是她的私事，
   * 旅行扩展不需要，也就不给（公开快照越小，越不会变成第二份私有状态）。
   *
   * 过期了就发空串：对面拿到就不用再自己算时间了。
   */
  private recentSettled: { id: string; status: 'applied' | 'rejected' }[] = [];

  private broadcastLife(now: Date, opts?: { strict?: boolean }): void {
    const file = join(this.opts.dataDir, 'life-public.json');
    const tmp = `${file}.tmp-${process.pid}`;
    try {
      const until = this.state.asleepUntil;
      const awake = !until || Date.parse(until) <= now.getTime();
      reconcileExternalCashMutation(this.state.money);
      const ownCash = round2(this.state.money.ownCash ?? this.state.money.cash);
      const allowanceCash = round2(this.state.money.allowanceCash ?? 0);
      const totalCash = round2(ownCash + allowanceCash);
      const unpaidDebt = activeLoansTotalDue(this.state);
      const overdue = hasOverdueLoan(this.state);
      const allowance = overdue ? 0 : round2(Math.max(0, totalCash - unpaidDebt));
      const tripKey = this.journey?.installed
        ? (this.journey.tripId || this.journey.cityId || this.journey.cityName || 'default_trip')
        : 'default_trip';
      const w = this.currentWeather(now, this.journey);
      writeFileSync(tmp, JSON.stringify({
        schema: 2,
        schemaVersion: 2,
        asleepUntil: awake ? '' : until,
        updatedAt: now.toISOString(),
        updatedAtMs: now.getTime(),
        ledger: {
          cash: totalCash,
          ownCash,
          allowanceCash,
          travelAllowance: allowance,
          unpaidDebt,
          hasOverdueLoan: overdue,
          souvenirSmallUnitCap: 80,
          souvenirTripAllowanceRemaining: souvenirTripAllowanceRemaining(this.state.tripSouvenirAllowanceUsed, tripKey),
          currency: 'CNY',
        },
        vitals: {
          food: Math.round(this.state.vitals.food),
          energy: Math.round(this.state.vitals.energy),
          clean: Math.round(this.state.vitals.clean),
          fun: Math.round(this.state.vitals.fun),
          social: Math.round(this.state.vitals.social),
          fitness: Math.round(this.state.fitness * 100) / 100,
        },
        settled: this.recentSettled.slice(-40),
        town: { id: this.town.id, name: this.town.name, weather: w.sky },
        ...(() => {
          const profile = buildLifeProfile(
            this.opts.botName || '',
            String(this.cfg.homeCity || '').trim() || this.town.name || '兰州',
            this.library.matchCharacter(this.opts.botName)?.tags ?? [],
          );
          return {
            ...(profile ? { profile } : {}),
            thoughts: buildLifeThoughts(this.state as any),
          };
        })(),
        ...(() => {
          const out = this.resolveOutfitHintWithSource(now, {
            inTrip: this.inJourneyTrip(this.journey),
            useLiveActivity: true,
          });
          const text = this.library.formatOutfitText(out.hint);
          const dateKey = herLocalMoment(this.journey, now).dateKey;
          const outfitKey = `${out.source}|${out.hint}|${dateKey}`;
          let stableUpdatedAt = out.updatedAt && Number.isFinite(Date.parse(out.updatedAt)) ? out.updatedAt : '';
          if (!stableUpdatedAt) {
            if (outfitKey !== this.lastBroadcastOutfitKey || !this.lastBroadcastOutfitAt) {
              this.lastBroadcastOutfitKey = outfitKey;
              this.lastBroadcastOutfitAt = now.toISOString();
            }
            stableUpdatedAt = this.lastBroadcastOutfitAt;
          } else {
            this.lastBroadcastOutfitKey = outfitKey;
            this.lastBroadcastOutfitAt = stableUpdatedAt;
          }
          return {
            outfitHint: out.hint,
            outfit: {
              hint: out.hint,
              text,
              source: out.source,
              dateKey,
              updatedAt: stableUpdatedAt,
            },
          };
        })(),
        activity: (() => {
          const a = this.activeActivityAt(now);
          if (!a) return null;
          const def = ACTS[a.id];
          const scene = a.scene ?? def?.scene ?? (a.kind === 'work'
            ? `${this.town.name}${this.state.street ? ` · ${this.state.street}` : ''}（${a.label}）`
            : null);
          const outfitHint = a.kind === 'work'
            ? this.resolveOutfitHint(now, { subject: 'work' })
            : (def?.outfitHint ?? null);
          const props = a.props || a.dish || def?.props || null;
          return {
            id: a.id,
            kind: a.kind,
            label: a.label,
            from: a.from,
            until: a.until,
            occupiesPlace: a.kind === 'work' || !NON_OCCUPYING_ACTS.has(a.id),
            scene,
            outfitHint,
            props,
            visualPrompt: (def || a.kind === 'work')
              ? this.library.composeVisualPrompt({
                  label: a.label,
                  scene: scene ?? undefined,
                  outfitHint: outfitHint ?? undefined,
                  props: props ?? undefined,
                })
              : null,
          };
        })(),
        libraryDir: this.library.rootDir,
        imagePolicy: this.library.getSettings(),
        certs: [...this.state.job.certs],
        sickUntil: isHouseboundSick(this.state, now)?.until ?? '',
        sickReason: isHouseboundSick(this.state, now)?.text ?? '',
        townBuffs: {
          travelFareMult: Number(this.currentTownBuffs().travel_fare_mult) || 1,
        },
      }, null, 2));
      renameSync(tmp, file);
    } catch (e) {
      if (opts?.strict) throw e;
      /* 广播不出去不影响日常运行 */
    } finally {
      if (existsSync(tmp)) {
        try { unlinkSync(tmp); } catch { /* ignore cleanup error */ }
      }
    }
  }

  /** 策略文件与公开快照同一 strict 事务：广播失败就恢复旧配置，不向工具或面板报假成功。 */
  private updateLibraryPolicy(patch: Partial<LibrarySettings>, now: Date): LibrarySettings {
    const file = join(this.opts.dataDir, 'image-library-settings.json');
    const previous = { file, bytes: existsSync(file) ? readFileSync(file) : null };
    try {
      const next = this.library.saveSettings(patch);
      this.broadcastLife(now, { strict: true });
      return next;
    } catch (e) {
      throwRollback(e, restoreFiles([previous]));
    }
  }

  /* ---------------- 生图后端、模块化提示词与生活相册 ---------------- */

  private keyPorts(): SecretPorts {
    const r = this.opts.keys?.read;
    const s = this.opts.secret;
    const w = this.opts.keys?.write;
    return {
      read: (name: string) => (r ? String(r(name) ?? '') : String(s?.(name) ?? '')),
      ...(w ? { write: w } : {}),
    };
  }

  private currentImageBackend(): LifeImageBackend {
    return resolveImageBackend(this.cfg);
  }

  private currentImageKey(): { key: string; source: 'life' | 'config' | 'journey' | 'none' } {
    return resolveLifeImageKey(this.keyPorts(), this.runtimeImageKey ?? this.cfg.imageKey ?? '');
  }

  private shouldCropWatermark(backend: LifeImageBackend): boolean {
    return shouldCropLifeWatermark(
      this.cfg.imageWatermark,
      backend.protocol,
      isNoWatermarkLifeBackend(backend, this.cfg.imagePreset),
    );
  }

  private decideCast(seed: string, explicit?: boolean): boolean {
    if (typeof explicit === 'boolean') return explicit;
    const raw = Number(this.cfg.imageCastChance);
    const chance = Number.isFinite(raw) ? Math.max(0, Math.min(1, raw)) : 1;
    if (chance <= 0) return false;
    if (chance >= 1) return true;
    let h = 2166136261;
    for (const ch of seed) h = Math.imul(h ^ (ch.codePointAt(0) ?? 0), 16777619);
    return ((h >>> 0) % 1000) / 1000 < chance;
  }

  private static readonly HOME_VENUE_RE =
    /家里|家中|屋内|房间|公寓|客厅|卧室|厨房|浴室|卫生间|阳台|书房|\b(?:at\s*home|apartment|living\s*room|bedroom|kitchen|bathroom|balcony)\b/i;

  private static readonly EXTERNAL_VENUE_RE =
    /社区理疗|理疗室|康复室|康复中心|医院|诊所|病房|药房|前台|办公室|工位|会议室|咖啡馆|咖啡店|茶馆|茶室|餐厅|饭店|食堂|面馆|小吃摊|夜市|早市|集市|菜市场|商场|超市|书店|图书馆|电影院|剧场|剧院|美术馆|博物馆|展览|画室|画廊|录音棚|琴行|学校|教室|校园|操场|公园|广场|街道|街角|街上|巷口|路边|马路|河边|滨河|栈道|江边|湖边|海边|海滩|山上|山脚|车站|高铁|火车|地铁|公交|机场|机舱|车厢|户外|室外|露天|泳馆|泳池|健身房|手作坊|花店|面包店|酒馆|酒吧|营地|露营|牧场|果园|温室|菜园|田间|走廊|大厅|店铺|柜台|\b(?:clinic|hospital|rehab|therapy|ward|pharmacy|office|workplace|reception|cafe|coffee\s*shop|teahouse|restaurant|diner|bistro|bakery|store|shop|supermarket|mall|market|bookstore|library|cinema|theater|theatre|museum|gallery|studio|classroom|school|campus|park|plaza|square|street|alley|sidewalk|road|river|riverside|waterfront|lake|beach|seaside|mountain|station|subway|metro|train|bus|airport|outdoor|outdoors|outside|gym|pool|bar|pub|camp|campsite|farm|ranch|orchard|greenhouse|corridor|hallway|lobby)\b/i;

  private activeActivityAt(now: Date) {
    const a = this.state.activity;
    if (!a) return null;
    const f = Date.parse(a.from);
    const u = Date.parse(a.until);
    return Number.isFinite(f) && Number.isFinite(u) && u > f && u > now.getTime() ? a : null;
  }

  private isExternalActivity(a: NonNullable<LifeState['activity']>): boolean {
    if (a.kind === 'work') return true;
    const homeIds = new Set(['sleep', 'nap', 'wash', 'tidy', 'cook', 'instant', 'play', 'study', 'miniature', 'eat']);
    if (a.id === 'course_attend') return !String(a.scene ?? '').includes('线上');
    return !homeIds.has(a.id);
  }

  private inferSceneSubject(now: Date, activeAct: LifeState['activity'] | null): string {
    if (activeAct?.kind === 'work') return 'work';
    if (isAsleep(this.state, now) || activeAct?.kind === 'sleep' || activeAct?.id === 'sleep') return 'home';
    if (activeAct) {
      if (activeAct.id === 'neighbor_errand') return 'farm';
      if (['feast', 'eat', 'instant', 'cook', 'supper', 'tea'].includes(activeAct.id)) return 'meal';
      if (['study', 'paint', 'craft_shop', 'miniature', 'museum', 'movie', 'live_show', 'cert_exam', 'train_course', 'course_attend'].includes(activeAct.id)) {
        return 'hobby';
      }
      if (['nap', 'wash', 'tidy', 'play'].includes(activeAct.id)) return 'home';
      return 'street';
    }
    return 'daily';
  }

  private detectDirectionHomeRoom(direction?: string): keyof typeof HOME_ROOM_LABEL | null {
    const d = String(direction ?? '').trim();
    if (!d) return null;
    if (/厨房|\bkitchen\b/i.test(d)) return 'kitchen';
    if (/卧室|床边|床铺|\bbedroom\b/i.test(d)) return 'bedroom';
    if (/浴室|卫生间|淋浴|\bbathroom\b/i.test(d)) return 'bathroom';
    if (/阳台|\bbalcony\b/i.test(d)) return 'balcony';
    if (/客厅|\bliving\s*room\b/i.test(d)) return 'living_room';
    return null;
  }

  private hasExternalVenueDirection(direction?: string): boolean {
    const d = String(direction ?? '').trim();
    if (!d || LifeWorld.HOME_VENUE_RE.test(d)) return false;
    return LifeWorld.EXTERNAL_VENUE_RE.test(d);
  }

  private isExternalSceneHint(sceneHint?: string): boolean {
    const h = String(sceneHint ?? '').trim();
    if (!h) return false;
    const matched = this.library.matchByHint('scenes', h);
    if (matched) {
      if (matched.id === 'home-room' || matched.tags.includes('家里') || LifeWorld.HOME_VENUE_RE.test(matched.name)) return false;
      return true;
    }
    return !LifeWorld.HOME_VENUE_RE.test(h);
  }

  private matchWorkOutfitHint(jobLabel?: string | null): string {
    const label = String(jobLabel ?? '').trim();
    if (!label) return '得体工作服';
    if (this.library.matchOutfitEntries(label).length > 0) return label;
    const workWear = `${label}工作服`;
    if (this.library.matchOutfitEntries(workWear).length > 0) return workWear;
    return `与「${label}」相符的得体工作服`;
  }

  private resolveOutfitHintWithSource(now: Date, opts: {
    explicitOutfit?: string;
    inTrip?: boolean;
    subject?: string;
    externalDirection?: boolean;
    useLiveActivity?: boolean;
  }): { hint: string; source: 'manual' | 'work' | 'activity' | 'sleep' | 'default'; updatedAt?: string } {
    const explicit = opts.explicitOutfit?.trim();
    if (explicit) return { hint: explicit, source: 'manual' };

    const useLive = opts.useLiveActivity !== false;
    const activeAct = useLive ? this.activeActivityAt(now) : null;
    if (activeAct?.kind === 'work') {
      return { hint: this.matchWorkOutfitHint(activeAct.label), source: 'work', updatedAt: activeAct.from };
    }

    if (activeAct) {
      const actDef = ACTS[activeAct.id];
      if (actDef?.outfitHint && actDef.outfitHint !== '当前穿着') {
        return { hint: actDef.outfitHint, source: 'activity', updatedAt: activeAct.from };
      }
      if (activeAct.id === 'neighbor_errand') return { hint: '轻便耐脏的农活便装', source: 'activity', updatedAt: activeAct.from };
      if (activeAct.id === 'visit_neighbor') return { hint: '得体日常装', source: 'activity', updatedAt: activeAct.from };
      if (activeAct.id === 'cert_exam' || activeAct.id === 'train_course' || activeAct.id === 'course_attend') {
        return { hint: activeAct.scene?.includes('线上') ? '舒适居家服' : '得体日常装', source: 'activity', updatedAt: activeAct.from };
      }
    }

    if (useLive && isAsleep(this.state, now)) {
      return { hint: ACTS.sleep.outfitHint || '睡衣', source: 'sleep', ...(this.state.asleepFrom ? { updatedAt: this.state.asleepFrom } : {}) };
    }

    if (useLive) {
      const todayKey = herLocalMoment(this.journey, now).dateKey;
      const localCur = this.state.currentOutfit?.dateKey === todayKey && this.state.currentOutfit.hint.trim()
        ? this.state.currentOutfit
        : null;
      const remoteCur = this.journey.outfit?.dateKey === todayKey && this.journey.outfit.hint.trim()
        ? this.journey.outfit
        : null;
      const localTs = localCur ? Date.parse(localCur.updatedAt) : NaN;
      const remoteTs = remoteCur ? Date.parse(remoteCur.updatedAt) : NaN;
      const pick = (remoteCur && (!localCur || (Number.isFinite(remoteTs) && (!Number.isFinite(localTs) || remoteTs > localTs))))
        ? remoteCur
        : localCur;
      if (pick?.hint) return { hint: pick.hint.trim(), source: 'manual', ...(pick.updatedAt ? { updatedAt: pick.updatedAt } : {}) };
    }

    if (opts.subject === 'work') {
      return { hint: this.matchWorkOutfitHint(this.state.job.what), source: 'default' };
    }
    if (opts.subject === 'farm') return { hint: '轻便耐脏的农活便装', source: 'default' };
    if (opts.subject === 'street' || opts.inTrip || opts.externalDirection) {
      return { hint: '出门便装', source: 'default' };
    }

    return { hint: '居家服', source: 'default' };
  }

  private resolveOutfitHint(now: Date, opts: {
    explicitOutfit?: string;
    inTrip?: boolean;
    subject?: string;
    externalDirection?: boolean;
    useLiveActivity?: boolean;
  }): string {
    return this.resolveOutfitHintWithSource(now, opts).hint;
  }

  private resolvePhotoLibraryContext(now: Date, opts: {
    scene: LifeModuleSceneContext;
    castOn: boolean;
    explicitOutfit?: string;
    explicitScene?: string;
    explicitProps?: string;
    shotDirection?: string;
    useLiveActivity?: boolean;
    policy?: CenterReferencePolicy | null;
    excludeShoes?: boolean;
  }) {
    const resolvedOutfit = this.resolveOutfitHint(now, {
      explicitOutfit: opts.explicitOutfit,
      inTrip: this.inJourneyTrip(this.journey),
      subject: opts.scene.subject,
      externalDirection: this.hasExternalVenueDirection(opts.shotDirection),
      useLiveActivity: opts.useLiveActivity,
    });
    const resolvedSceneHint = this.resolveSceneHint(now, {
      explicitScene: opts.explicitScene,
      place: opts.scene.place || '',
      room: opts.scene.room,
      activity: opts.scene.activity,
      direction: opts.shotDirection,
      subject: opts.scene.subject,
      useLiveActivity: opts.useLiveActivity,
    });
    const resolvedPropsHint = this.resolvePropsHint(now, {
      explicitProps: opts.explicitProps,
      useLiveActivity: opts.useLiveActivity,
    });
    const character = opts.castOn ? this.library.matchCharacter(this.opts.botName) : null;
    const refInfo = this.collectLifeRefDataUrls({
      character,
      castOn: opts.castOn,
      sceneText: resolvedSceneHint || `${opts.scene.place} ${opts.scene.room}`.trim(),
      propsText: resolvedPropsHint || opts.scene.decor || '',
      outfitHint: resolvedOutfit,
      ...(opts.policy ? { policy: opts.policy } : {}),
      ...(opts.excludeShoes ? { excludeShoes: true } : {}),
    });
    const visual = {
      label: opts.scene.activity || '日常生活',
      character,
      castOn: opts.castOn,
      scene: resolvedSceneHint,
      outfitHint: opts.castOn ? resolvedOutfit : '',
      props: resolvedPropsHint,
      ...(opts.excludeShoes ? { excludeShoes: true } : {}),
    };
    const libraryHint = this.library.composeVisualPrompt({ ...visual, facialReference: refInfo.hasCharacterRef });
    return { refInfo, libraryHint };
  }

  private resolveSceneHint(now: Date, opts: {
    explicitScene?: string;
    place: string;
    room?: string;
    activity?: string;
    direction?: string;
    subject?: string;
    useLiveActivity?: boolean;
  }): string {
    const explicit = opts.explicitScene?.trim();
    if (explicit) return explicit;
    const active = opts.useLiveActivity !== false ? this.activeActivityAt(now) : null;
    if (active?.kind === 'work' && active.label.trim()) {
      const work = this.library.matchByHint('scenes', active.label);
      if (work) return work.name;
    }
    const venue = active?.scene || (active && ACTS[active.id]?.scene);
    // 先匹配具体房间，防止「自家厨房」等内置泛称抢占用户的「厨房」。
    const context = [opts.direction, venue, opts.activity, opts.place, opts.subject === 'farm' ? '菜地' : '', opts.room].join(' ');
    const keyword = context.match(/客厅|厨房|阳台|卧室|盥洗间|菜地|菜园|工坊|做饭|下厨|烹饪|炒菜|种菜|浇水|收菜|手作坊/)?.[0];
    if (keyword) {
      const room = /做饭|下厨|烹饪|炒菜/.test(keyword) ? '厨房'
        : /菜园|种菜|浇水|收菜/.test(keyword) ? '菜地' : keyword === '手作坊' ? '工坊' : keyword;
      const matched = this.library.matchByHint('scenes', room);
      if (matched) return matched.name;
    }
    return venue || opts.place;
  }

  private resolvePropsHint(now: Date, opts: {
    explicitProps?: string;
    useLiveActivity?: boolean;
  }): string {
    const explicit = opts.explicitProps?.trim();
    if (explicit) return explicit;
    if (opts.useLiveActivity !== false) {
      const activeAct = this.activeActivityAt(now);
      if (activeAct) {
        const actProps = activeAct.props || activeAct.dish || ACTS[activeAct.id]?.props;
        if (actProps) return actProps;
        if (activeAct.kind === 'work' && activeAct.label.trim()) {
          const matched = this.library.matchByHint('props', activeAct.label.trim());
          if (matched) return matched.name;
        }
      }
    }
    return '';
  }

  private buildLifeSceneContext(
    now: Date,
    overrides?: Partial<LifeModuleSceneContext>,
    ctxOpts?: { shotDirection?: string; sceneHint?: string; outfitHint?: string; useLiveActivity?: boolean; excludeShoes?: boolean },
  ): LifeModuleSceneContext {
    const hm = herLocalMoment(this.journey, now);
    const activeAct = this.activeActivityAt(now);
    const city = String(overrides?.city ?? '').trim() || this.settledCityName(this.journey);
    const stWin = streetWindowOf(herWallClockDate(hm), city);
    const extWeather = this.activeExternalWeatherOverride(this.weatherCityName(this.journey));
    const wInfo = weatherOf(city, now, extWeather);
    const solar = solarTermOf(herWallClockDate(hm));
    const partLabel = DAYPART_LABEL[hm.dayPart];
    const inTrip = this.inJourneyTrip(this.journey);
    const canUseJourneyGeo =
      this.journey.installed
      && !inTrip
      && (this.journey.staleSec == null || this.journey.staleSec <= 86_400);
    const archLabel: Record<string, string> = {
      coastal: '海滨港城', watertown: '江南水乡', historic: '古都名城',
      mountain: '山地坡城', plateau: '高原净境', metropolis: '现代都会', town: '烟火小城',
    };
    const climateLabel: Record<string, string> = {
      humid_south: '湿润温软', dry_north: '干爽晴朗', highland: '高寒通透',
      subtropical: '暖润亚热带', temperate: '四季清朗',
    };
    const geoHint = canUseJourneyGeo
      ? [
          this.journey.cityArchetype ? (archLabel[this.journey.cityArchetype] ?? '') : '',
          this.journey.climateBand ? (climateLabel[this.journey.climateBand] ?? '') : '',
        ].filter(Boolean).join('·')
      : '';
    const basePlace = activeAct?.label
      ? `${this.town.name}${this.state.street ? ` · ${this.state.street}` : ''}（${activeAct.label}）`
      : (this.state.street ? `${this.town.name} · ${this.state.street}${stWin?.place ? `（${stWin.place}）` : ''}` : this.town.name);
    const defaultPlace = geoHint ? `${basePlace} · ${geoHint}` : basePlace;
    const placedEntries = Object.entries(this.state.homeDecor?.placed ?? {});
    const sceneWs = this.getWorkshopCatalog();
    const tierName = HOME_TIER_LABEL[this.state.home.tier];
    const moodText = this.state.mood >= 72
      ? '轻快明亮'
      : this.state.mood <= 35
        ? '有点疲惫或发闷'
        : '安稳平静';
    const seasonEn: Record<string, string> = { spring: '春', summer: '夏', autumn: '秋', winter: '冬' };
    const weatherCodeMap: Record<string, string> = {
      clear: '晴朗微风',
      rain: '细雨微润',
      snow: '雪意微寒',
      wind: '风起云清',
      hot: '晴热暖阳',
      cold: '清寒微凉',
    };
    const seasonTagUse = canUseJourneyGeo && this.journey.seasonTag ? this.journey.seasonTag : solar.season;
    const journeyWeatherSky = canUseJourneyGeo && this.journey.weatherCode
      ? (weatherCodeMap[this.journey.weatherCode] ?? '')
      : '';
    const weatherSkyUse = extWeather ? wInfo.sky : (journeyWeatherSky || wInfo.sky);

    const rawHabit0 = this.state.habits?.[0] as unknown;
    const habitFallback = typeof rawHabit0 === 'string' ? rawHabit0.trim() : '';

    const subject = String(overrides?.subject ?? '').trim() || this.inferSceneSubject(now, activeAct);
    const nonHomeActivity = Boolean(activeAct && this.isExternalActivity(activeAct));
    const nonHomeSubject = subject === 'work' || subject === 'street' || subject === 'farm';
    const externalDirection = this.hasExternalVenueDirection(ctxOpts?.shotDirection);
    const externalScene = this.isExternalSceneHint(ctxOpts?.sceneHint);
    const isNonHome = nonHomeActivity || inTrip || nonHomeSubject || externalDirection || externalScene;

    const dirRoomKey = this.detectDirectionHomeRoom(ctxOpts?.shotDirection);
    const actRoomKey: keyof typeof HOME_ROOM_LABEL =
      activeAct?.id === 'sleep'
        ? 'bedroom'
        : activeAct?.id === 'wash'
          ? 'bathroom'
          : activeAct?.id === 'cook'
            ? 'kitchen'
            : 'living_room';
    const targetRoomKey = dirRoomKey ?? actRoomKey;
    const decorItems = placedEntries
      .map(([, itemId]) => (typeof itemId === 'string' ? findHomeDecorItem(itemId, sceneWs.furniture) : undefined))
      .filter((x): x is NonNullable<typeof x> => Boolean(x));
    const roomDecorNames = (targetRoomKey === 'living_room'
      ? decorItems
      : decorItems.filter((item) => item.room === targetRoomKey))
      .map((item) => item.name)
      .slice(0, 6);

    const defaultRoom = isNonHome ? '' : `${tierName} · ${HOME_ROOM_LABEL[targetRoomKey]}`;
    const defaultDecor = isNonHome
      ? ''
      : (roomDecorNames.length
        ? roomDecorNames.join('、')
        : (targetRoomKey === 'living_room' ? '日常温馨居家陈设' : ''));
    const resolvedOutfitHint = overrides?.outfit !== undefined
      ? String(overrides.outfit).trim()
      : this.resolveOutfitHint(now, {
          explicitOutfit: ctxOpts?.outfitHint,
          inTrip,
          subject,
          externalDirection,
          useLiveActivity: ctxOpts?.useLiveActivity,
        });
    const outfitText = overrides?.outfit !== undefined
      ? (ctxOpts?.excludeShoes ? this.library.formatOutfitText(String(overrides.outfit).trim(), { excludeShoes: true }) : String(overrides.outfit).trim())
      : this.library.formatOutfitText(resolvedOutfitHint, ctxOpts?.excludeShoes ? { excludeShoes: true } : undefined);

    return {
      city,
      place: String(overrides?.place ?? '').trim() || defaultPlace,
      weather: String(overrides?.weather ?? '').trim() || `${weatherSkyUse}${typeof wInfo.temperature === 'number' ? ` ${wInfo.temperature}°C` : ''}`.trim(),
      season: String(overrides?.season ?? '').trim() || `${seasonEn[seasonTagUse] ?? seasonTagUse}（${solar.name}）`.trim(),
      activity: String(overrides?.activity ?? '').trim() || activeAct?.label || habitFallback || '居家日常',
      mood: String(overrides?.mood ?? '').trim() || moodText,
      date: String(overrides?.date ?? '').trim() || hm.dateKey,
      time: String(overrides?.time ?? '').trim() || `${String(hm.hour).padStart(2, '0')}:00（${partLabel}）`,
      subject,
      outfit: outfitText,
      room: overrides?.room !== undefined ? String(overrides.room).trim() : defaultRoom,
      decor: overrides?.decor !== undefined ? String(overrides.decor).trim() : defaultDecor,
    };
  }

  private collectLifeRefDataUrls(opts: {
    character?: LibraryEntry | null;
    castOn: boolean;
    sceneText: string;
    propsText: string;
    outfitHint?: string;
    /** center 模式：由发布规则的 referencePolicy 决定取哪几类素材。 */
    policy?: CenterReferencePolicy;
    /** 单 22：赠礼合照强制剥鞋履（参考图与提示词零鞋履）。 */
    excludeShoes?: boolean;
  }): { refs: string[]; refIds: string[]; refLabels: string[]; hashes: string[]; dropped: string[]; hasCharacterRef: boolean } {
    const empty = { refs: [] as string[], refIds: [] as string[], refLabels: [] as string[], hashes: [] as string[], dropped: [] as string[], hasCharacterRef: false };
    if (this.cfg.imageUseRefs === false) return empty;
    const policy = opts.policy;
    const maxImages = policy ? Math.max(0, Math.min(8, Math.round(policy.maxImages))) : 4;
    if (maxImages === 0) return empty;
    const allowCharacter = !policy || policy.character !== 'none';
    const allowScene = !policy || policy.scene === 'auto';
    const allowProps = !policy || policy.props === 'auto';
    const allowOutfit = !policy || policy.outfit === 'auto';
    // 统一装配顺序：characters → outfits → scenes → props；超过张数闸门时按此优先级保留。
    // 本地模块化提示词不再对服饰/场景/道具一刀切屏蔽（单 12 判据 2）。
    const picked: Array<{ path: string; id: string; label: string; isChar: boolean }> = [];
    const seenPath = new Set<string>();
    const mimeOf = (p: string): string => {
      const e = extname(p).toLowerCase();
      return e === '.jpg' || e === '.jpeg' ? 'image/jpeg' : e === '.webp' ? 'image/webp' : 'image/png';
    };
    const pushEntry = (entry: ReturnType<ImageLibrary['list']>[number] | null | undefined, maxImgs: number, isChar: boolean) => {
      if (!entry || !entry.images.length) return;
      for (const fname of entry.images.slice(0, maxImgs)) {
        const full = join(this.library.rootDir, entry.category, entry.id, fname);
        if (seenPath.has(full) || !existsSync(full)) continue;
        seenPath.add(full);
        picked.push({
          path: full,
          id: `${entry.category}/${entry.id}/${fname}`,
          label: `${LIBRARY_CATEGORY_LABEL[entry.category]}:${entry.name}`,
          isChar,
        });
      }
    };

    if (opts.castOn && allowCharacter) {
      // 主脸取文字命中的同一条目；命中无图角色时绝不借用别人的脸。
      pushEntry(opts.character, 1, true);
      // 仅在调用方未解析角色时（旧调用点）才退回唯一有图角色，保持向后兼容。
      if (!opts.character && picked.length === 0) {
        const withImgs = this.library.list('characters', false).find((c) => c.images.length > 0);
        pushEntry(withImgs, 1, true);
      }
    }

    if (opts.castOn && allowOutfit && opts.outfitHint) {
      // 留足场景与道具名额：默认 4 张时每类各 1 张，严格按优先级保留。
      const outfits = this.library.matchOutfitEntries(opts.outfitHint, opts.excludeShoes ? { excludeShoes: true } : undefined).slice(0, Math.max(0, maxImages - picked.length - 2));
      for (const o of outfits) pushEntry(o, 1, false);
    }
    if (allowScene && opts.sceneText) pushEntry(this.library.matchByHint('scenes', opts.sceneText), 1, false);
    if (allowProps && opts.propsText) pushEntry(this.library.matchByHint('props', opts.propsText), 1, false);

    const refs: string[] = [];
    const refIds: string[] = [];
    const refLabels: string[] = [];
    const hashes: string[] = [];
    const dropped: string[] = [];
    let hasCharacterRef = false;
    for (const item of picked.slice(0, maxImages)) {
      try {
        /* 递图路径参考图大小无限制（单 17 / 项 3）：只守合法图片与各后端张数上限。 */
        const buf = readFileSync(item.path);
        refs.push(`data:${mimeOf(item.path)};base64,${buf.toString('base64')}`);
        refIds.push(item.id);
        refLabels.push(item.label);
        hashes.push(createHash('sha256').update(buf).digest('hex').slice(0, 16));
        if (item.isChar) hasCharacterRef = true;
      } catch {
        dropped.push(`${item.label}(文件不可读)`);
      }
    }
    if (picked.length > maxImages) {
      for (const extra of picked.slice(maxImages)) {
        dropped.push(`${extra.label}(超过上限 ${maxImages} 张)`);
      }
    }
    return { refs, refIds, refLabels, hashes, dropped, hasCharacterRef };
  }

  private imagePromptSource(): 'builtin' | 'center' {
    return this.cfg.imagePromptSource === 'center' ? 'center' : 'builtin';
  }

  /**
   * center 模式的写通道统一拒绝（P1/L7）。
   * **服务端拦，不只藏按钮** —— 面板、AI 工具、旧 RPC 都会走到这里。
   */
  private promptManagedRefusal(): { ok: false; code: string; problem: string; text: string } {
    const problem = '提示词已切换到外部「生图提示词中心」管理，本地模块的保存/导入/模板/测试已关闭；'
      + '切回 builtin 后原模块与草稿仍在，不会丢。';
    return { ok: false, code: 'PROMPT_MANAGED_EXTERNALLY', problem, text: problem };
  }

  /**
   * 后端能力：**以实际运输能力为准**，不是前端勾了几张。
   * 生活照的 ComfyUI 分支不发参考图，所以 maxRefs=0；云端发负向字段的能力也未确认，
   * 因此 negative 只在 ComfyUI 为 true（负向节点可注入）。
   */
  private centerBackendCaps(backend: LifeImageBackend): CenterBackendCaps {
    const comfy = backend.protocol === 'comfyui';
    if (comfy) {
      const probe = probeComfyNegativeNode(
        this.cfg.imageWorkflow,
        this.cfg.imagePromptNode,
        this.cfg.imageNegativeNode,
      );
      return {
        protocol: backend.protocol,
        preset: String(this.cfg.imagePreset ?? '').trim(),
        model: String(backend.model ?? '').trim(),
        negative: probe.ok,
        features: probe.ok ? ['negative'] : [],
        maxRefs: 0,
      };
    }
    const useRefs = this.cfg.imageUseRefs !== false;
    const maxRefs = !useRefs ? 0 : (backend.protocol === 'qwen' ? 3 : 4);
    const features = useRefs
      ? ['reference.character', 'reference.outfit', 'reference.scene', 'reference.props']
      : [];
    return {
      protocol: backend.protocol,
      preset: String(this.cfg.imagePreset ?? '').trim(),
      model: String(backend.model ?? '').trim(),
      negative: false,
      features,
      maxRefs,
    };
  }

  /** 发布策略 × 后端实际上限：预览与执行共用这一份，避免「预览 4 张、实发 0 张」。 */
  private effectiveCenterPolicy(policy: CenterReferencePolicy | null, caps: CenterBackendCaps): CenterReferencePolicy | null {
    if (!policy) return null;
    const cap = Number(caps.maxRefs ?? 4);
    return { ...policy, maxImages: Math.max(0, Math.min(policy.maxImages, Number.isFinite(cap) ? cap : 4)) };
  }

  private buildCenterScene(scene: LifeModuleSceneContext | Record<string, unknown>, now: Date = this.now()): Record<string, unknown> {
    const s = scene as Record<string, unknown>;
    const lifeObj = s.life && typeof s.life === 'object' && !Array.isArray(s.life)
      ? (s.life as Record<string, unknown>)
      : {};
    const room = typeof s.room === 'string' && s.room
      ? s.room
      : (typeof lifeObj.room === 'string' && lifeObj.room
        ? lifeObj.room
        : (typeof s.place === 'string' && s.place ? s.place : (typeof s.activity === 'string' ? s.activity : '')));
    const decor = typeof s.decor === 'string' && s.decor ? s.decor : (typeof lifeObj.decor === 'string' ? lifeObj.decor : '');
    const tz = Intl.DateTimeFormat().resolvedOptions().timeZone || 'local';
    const capturedAt = typeof s.capturedAt === 'string' && s.capturedAt
      ? s.capturedAt
      : now.toISOString();
    return {
      ...s,
      outfit: typeof s.outfit === 'string' ? s.outfit : '',
      room,
      decor,
      timePhase: typeof s.timePhase === 'string' && s.timePhase ? s.timePhase : this.centerTimePhase(s as LifeModuleSceneContext),
      capturedAt,
      timezone: typeof s.timezone === 'string' && s.timezone ? s.timezone : tz,
      life: { room, decor },
    };
  }

  /** IPC/1 的 `timePhase`：七档时段归成协议认的五档，分界只认 `bridge.ts` 那一张表。 */
  private centerTimePhase(scene: LifeModuleSceneContext): 'day' | 'night' | 'dawn' | 'dusk' | 'unknown' {
    const m = /^(\d{1,2}):/.exec(String(scene.time ?? ''));
    if (!m) return 'unknown';
    const hour = Number(m[1]);
    if (!Number.isFinite(hour)) return 'unknown';
    const part = dayPartOfHour(hour);
    if (part === 'dawn') return 'dawn';
    if (part === 'evening') return 'dusk';
    if (part === 'late' || part === 'night') return 'night';
    return 'day';
  }

  /** 后端指纹：覆盖会影响出图的执行参数，不含密钥。 */
  private centerBackendFingerprint(backend: LifeImageBackend): string {
    const comfy = backend.protocol === 'comfyui';
    return createHash('sha256')
      .update(JSON.stringify({
        protocol: backend.protocol,
        api: backend.api,
        model: backend.model,
        size: backend.size,
        useRefs: comfy ? false : this.cfg.imageUseRefs !== false,
        watermark: this.cfg.imageWatermark || 'auto',
        workflow: comfy ? this.cfg.imageWorkflow : undefined,
        promptNode: comfy ? this.cfg.imagePromptNode : undefined,
        negativeNode: comfy ? this.cfg.imageNegativeNode : undefined,
      }))
      .digest('hex')
      .slice(0, 16);
  }

  private buildModuleCaptureKey(doc: PromptModuleDocument, scene: LifeModuleSceneContext): string {
    const rev = lifeModuleRevision(doc) ?? 'none';
    return createHash('sha256')
      .update(JSON.stringify({ rev, city: scene.city, place: scene.place, subject: scene.subject, outfit: scene.outfit, activity: scene.activity, room: scene.room }))
      .digest('hex')
      .slice(0, 24);
  }

  public canAutoShootLifePhoto(kind: 'milestone' | 'routine', now: Date): { ok: boolean; reason?: string } {
    if (!this.cfg.imageEnabled) return { ok: false, reason: '生图总开关尚未开启' };
    this.journey = readJourney(this.opts.dataDir, now);
    if (this.inJourneyTrip(this.journey)) return { ok: false, reason: '正在旅行途中，自动留影交由环游世界统筹' };
    const st = this.library.getSettings();
    if (st.policy === 'off') return { ok: false, reason: '留影策略为静默（off）' };
    if (st.policy === 'milestone' && kind !== 'milestone') return { ok: false, reason: '当前仅在重要时刻自动留影' };
    if (st.cooldownMin > 0 && st.lastShotAt) {
      const lastMs = Date.parse(st.lastShotAt);
      if (Number.isFinite(lastMs) && now.getTime() - lastMs < st.cooldownMin * 60_000) {
        return { ok: false, reason: '仍在主动留影冷却时间窗口内' };
      }
    }
    const backend = this.currentImageBackend();
    if (backend.protocol === 'comfyui') {
      if (!String(this.cfg.imageWorkflow ?? '').trim()) return { ok: false, reason: 'ComfyUI 工作流未配置' };
    } else {
      if (!backend.api) return { ok: false, reason: '生图服务地址未配置' };
      if (!this.currentImageKey().key) return { ok: false, reason: '未配置可用的生图密钥' };
    }
    return { ok: true };
  }

  /* ---------------- 单 22：纪念品赠礼合照 ---------------- */

  private souvenirGiftShotDirection(item: { name: string; city: string; stallCategory?: string }): string {
    const itemName = String(item.name ?? '').trim();
    const city = String(item.city ?? '').trim();
    const cat = item.stallCategory === 'writing' || item.stallCategory === 'photo' ? item.stallCategory : 'craft';
    if (cat === 'writing') {
      return `Medium close-up indoors at home. She faces the camera with a warm, cheerful smile, holding a delicate ${itemName} from ${city} neatly at chest level with one hand to show it off as a gift to the viewer. Clean, separated fingers. Keep the camera strictly indoors in a cozy lived-in room.`;
    }
    if (cat === 'photo') {
      return `Medium close-up indoors at home. She leans slightly forward with a bright, affectionate smile, lightly pinching the clean outer corners of a ${itemName} from ${city} with both hands to present it toward the camera. Clearly separated fingers, no garbled text on the card. Strictly indoors with grounded real-life room background.`;
    }
    return `Medium close-up indoors at home. She stands warmly facing the camera with a proud, gentle smile, cradling a small ${itemName} from ${city} openly on both cupped palms and holding it slightly forward toward the viewer as a gift. Clean, relaxed hand pose with clearly separated fingers. Keep the camera strictly indoors with soft natural room lighting.`;
  }

  private findGiftSouvenirCandidates(j: JourneyView): Array<{
    instanceId: string;
    catalogId: string;
    name: string;
    city: string;
    stallCategory?: 'craft' | 'writing' | 'photo';
    source: 'bag' | 'display';
  }> {
    const raw: Array<{
      instanceId: string; catalogId: string; name: string; city: string;
      stallCategory?: 'craft' | 'writing' | 'photo'; source: 'bag' | 'display';
      tripId?: string; giftedPhotoId?: string; category: string;
    }> = [];
    for (const b of this.state.specialties ?? []) {
      if (b.category !== 'souvenir' || b.charges <= 0) continue;
      raw.push({
        instanceId: b.id,
        catalogId: b.catalogId || resolveCatalogId(b),
        name: b.name,
        city: b.city,
        ...(b.stallCategory ? { stallCategory: b.stallCategory } : {}),
        source: 'bag',
        ...(b.tripId ? { tripId: b.tripId } : {}),
        ...(b.giftedPhotoId ? { giftedPhotoId: b.giftedPhotoId } : {}),
        category: b.category,
      });
    }
    for (const d of this.state.homeDecor?.travelDisplaySlots ?? []) {
      if (d.category !== 'souvenir' || d.charges <= 0) continue;
      raw.push({
        instanceId: d.instanceId,
        catalogId: d.catalogId || resolveCatalogId(d),
        name: d.name,
        city: d.city,
        ...(d.stallCategory ? { stallCategory: d.stallCategory } : {}),
        source: 'display',
        ...(d.tripId ? { tripId: d.tripId } : {}),
        ...(d.giftedPhotoId ? { giftedPhotoId: d.giftedPhotoId } : {}),
        category: d.category,
      });
    }
    const unbound = raw.filter((x) => !x.giftedPhotoId);
    const lastTripId = j.lastTripId || '';
    const lastCities = new Set((j.lastTripCities ?? []).map((c) => normalizeCityName(c.name)).filter(Boolean));
    const byTrip = lastTripId ? unbound.filter((x) => x.tripId === lastTripId) : [];
    const byCity = unbound.filter((x) => lastCities.has(normalizeCityName(x.city)));
    const ordered = [
      ...byTrip,
      ...byCity.filter((x) => !byTrip.includes(x)),
      ...unbound.filter((x) => !byTrip.includes(x) && !byCity.includes(x)),
    ];
    const seen = new Set<string>();
    const out = [];
    for (const x of ordered) {
      const key = x.source + ':' + x.instanceId;
      if (seen.has(key)) continue;
      seen.add(key);
      out.push(x);
    }
    return out;
  }

  /** 单 22：归途自动赠礼合照（同步占锁+占键落盘，随后异步生图；单趟最多自动 1 张）。 */
  public async maybeAutoSouvenirGiftPhoto(now: Date): Promise<boolean> {
    const j = this.journey;
    if (!j.installed || j.clockStale || j.phase !== 'home') return false;
    if (this.cfg.autoSouvenirGiftPhoto === false) return false;
    if (!this.cfg.imageEnabled) return false;
    const tripKey = j.lastTripId || j.homeAt || '';
    if (!tripKey || this.state.lastGiftPhotoTripKey === tripKey) return false;
    if (this.photoShooting) return false;
    const candidate = this.findGiftSouvenirCandidates(j)[0];
    if (!candidate) return false;
    // 抢锁：手动与自动共用 this.photoShooting 互斥锁。
    this.photoShooting = true;
    const prevTripKey = this.state.lastGiftPhotoTripKey;
    // 先占键并落盘，再发起生图：单趟最多自动 1 次，接口失败绝不每分钟重试烧额度。
    this.state.lastGiftPhotoTripKey = tripKey;
    try {
      try {
        this.store.save(this.state);
      } catch (e) {
        this.state.lastGiftPhotoTripKey = prevTripKey;
        this.log?.warn(`模拟鱼生：赠礼合照占键落盘失败，本次不发起生图：${(e as Error).message}`);
        return false;
      }
      const res = await this.shootSouvenirGiftPhoto(candidate, { auto: true, tripKey, now });
      return Boolean(res.ok);
    } catch (e) {
      this.log?.warn(`模拟鱼生：归途自动赠礼合照失败：${(e as Error).message}`);
      return false;
    } finally {
      this.photoShooting = false;
    }
  }

  private async shootSouvenirGiftPhoto(
    target: { instanceId: string; name: string; city: string; stallCategory?: 'craft' | 'writing' | 'photo'; source: 'bag' | 'display' },
    opts: { auto: boolean; tripKey?: string; now: Date },
  ): Promise<{ ok: boolean; reason?: string; photo?: LifePhotoRecord; retaken?: boolean }> {
    const now = opts.now;
    const direction = this.souvenirGiftShotDirection(target);
    // 单 22 复验返修 R3：重拍按纪念品当前 giftedPhotoId 找回旧相册记录，复用 generations（对齐 regenLifePhoto）。
    const prevGiftedPhotoId = (() => {
      for (const b of this.state.specialties ?? []) {
        if (b.id === target.instanceId && b.category === 'souvenir') return String(b.giftedPhotoId ?? '').trim();
      }
      for (const d of this.state.homeDecor?.travelDisplaySlots ?? []) {
        if (d.instanceId === target.instanceId) return String(d.giftedPhotoId ?? '').trim();
      }
      return '';
    })();
    const oldRecord = prevGiftedPhotoId ? this.photoBook.get(prevGiftedPhotoId) : null;
    const res = await this.takeLifePhoto({
      title: `把${target.city}的「${target.name}」带回家`,
      caption: `刚从${target.city}回来，把带回的「${target.name}」送给了对方并拍了赠礼合照`,
      storyText: `刚从${target.city}回来，把带回的「${target.name}」送给了对方并拍了赠礼合照。`,
      subject: 'home',
      activity: '赠礼合照',
      city: this.town.name,
      place: `${this.town.name}的家`,
      scene: `${this.town.name}家里客厅`,
      props: target.name,
      direction,
      cast: true,
      auto: opts.auto,
      force: true,
      excludeShoes: true,
      externalPhotoLock: true,
      giftPhoto: {
        instanceId: target.instanceId,
        itemName: target.name,
        itemCity: target.city,
        source: target.source,
        auto: opts.auto,
        ...(opts.tripKey ? { tripKey: opts.tripKey } : {}),
        ...(oldRecord ? { preservePhotoId: oldRecord.id } : {}),
      },
      sceneOverrides: {
        city: this.town.name,
        place: `${this.town.name}的家`,
        room: '客厅',
        activity: '赠礼合照',
        decor: this.state.homeDecor?.travelDisplaySlots?.length
          ? `居家旅行陈列角：${this.state.homeDecor.travelDisplaySlots.slice(0, 5).map((e) => `${e.city}的「${e.name}」`).join('、')}`
          : '日常温馨居家陈设',
      },
    });
    if (!res.ok || !res.photo) {
      this.log?.warn(`模拟鱼生：赠礼合照未拍成（${target.name}）：${res.reason || '返回空结果'}；未写 giftedPhotoId，可在面板补拍。`);
      return { ok: false, reason: res.reason || '生图失败' };
    }
    if (oldRecord) {
      const nextMeta = res.photo.promptMeta;
      const prevGen = {
        file: oldRecord.file,
        mime: oldRecord.mime,
        model: oldRecord.model,
        takenAt: oldRecord.takenAt,
        prompt: oldRecord.prompt,
        ...(oldRecord.refs?.length ? { refs: oldRecord.refs } : {}),
        ...(oldRecord.promptMeta ? { promptMeta: oldRecord.promptMeta } : {}),
      };
      const mergedRefs = [...new Set([...(oldRecord.refs ?? []), ...(res.photo.refs ?? [])])];
      const updated: LifePhotoRecord = {
        ...oldRecord,
        file: res.photo.file,
        mime: res.photo.mime,
        model: res.photo.model,
        takenAt: res.photo.takenAt,
        prompt: res.photo.prompt,
        refs: mergedRefs,
        ...(nextMeta ? { promptMeta: nextMeta } : {}),
        generations: [...(oldRecord.generations ?? []), prevGen],
      };
      this.photoBook.remove(res.photo.id);
      this.photoBook.update(oldRecord.id, updated);
      this.broadcastLife(this.now());
      return { ok: true, photo: updated, retaken: true };
    }
    return { ok: true, photo: res.photo };
  }

  /** 单 22：手动「拍赠礼照 / 补拍 / 重拍」（与自动共用 photoShooting 锁）。 */
  public async takeSouvenirGiftPhoto(targetId: string): Promise<{ ok: boolean; reason?: string; photo?: LifePhotoRecord; retaken?: boolean }> {
    const now = this.now();
    if (this.photoShooting) return { ok: false, reason: '上一张照片还在冲印中，请稍候再试。' };
    const id = String(targetId || '').trim();
    if (!id) return { ok: false, reason: '请指定要拍赠礼照的纪念品。' };
    const all = this.findGiftSouvenirCandidates({ ...this.journey, lastTripId: '', lastTripCities: [] });
    let cand = all.find((x) => x.instanceId === id || x.catalogId === id)
      ?? all.find((x) => x.name === id);
    if (!cand) {
      // 已拍过的纪念品也要允许「重拍」：直接在背包与陈列角里找。
      for (const b of this.state.specialties ?? []) {
        if (b.category === 'souvenir' && (b.id === id || (b.catalogId || resolveCatalogId(b)) === id)) {
          cand = {
            instanceId: b.id, catalogId: b.catalogId || resolveCatalogId(b), name: b.name, city: b.city,
            ...(b.stallCategory ? { stallCategory: b.stallCategory } : {}), source: 'bag',
          };
          break;
        }
      }
    }
    if (!cand) {
      for (const d of this.state.homeDecor?.travelDisplaySlots ?? []) {
        if (d.category === 'souvenir' && (d.instanceId === id || d.catalogId === id)) {
          cand = {
            instanceId: d.instanceId, catalogId: d.catalogId, name: d.name, city: d.city,
            ...(d.stallCategory ? { stallCategory: d.stallCategory } : {}), source: 'display',
          };
          break;
        }
      }
    }
    if (!cand) return { ok: false, reason: '没找到这件纪念品（可能已挂摊锁定或不在背包/陈列角）。' };
    this.photoShooting = true;
    const j = this.journey;
    const tripKey = (j.installed && j.phase === 'home') ? (j.lastTripId || j.homeAt || '') : '';
    try {
      const res = await this.shootSouvenirGiftPhoto(cand, { auto: false, ...(tripKey ? { tripKey } : {}), now });
      if (res.ok && tripKey) {
        this.state.lastGiftPhotoTripKey = tripKey;
        try { this.store.save(this.state); } catch { /* ignore */ }
      }
      return res;
    } catch (e) {
      this.log?.warn(`模拟鱼生：手动赠礼合照失败：${(e as Error).message}`);
      return { ok: false, reason: (e as Error).message || '生图失败' };
    } finally {
      this.photoShooting = false;
    }
  }

  private maybeAutoLifePhoto(opts: {
    title: string;
    subject: string;
    direction: string;
    activity?: string;
    props?: string;
    now: Date;
  }): void {
    const gate = this.canAutoShootLifePhoto('milestone', opts.now);
    if (!gate.ok || this.photoShooting) return;
    void this.takeLifePhoto({
      title: opts.title,
      subject: opts.subject,
      direction: opts.direction,
      activity: opts.activity,
      props: opts.props,
      auto: true,
    }).catch((e) => {
      this.log?.warn(`模拟鱼生：自动留影失败 ${(e as Error).message}`);
    });
  }

  private pinHandleToHomeWall(handle: string, now: Date, title: string, strictHome?: boolean): { pinnedCount: number; cap: number } {
    this.state.homeDecor = this.state.homeDecor ?? { ownedIds: [], placed: {}, honorCabinet: [], photoWallIds: [] };
    const atHome = strictHome ?? this.isStrictlyAtHome(readJourney(this.opts.dataDir, now));
    const hb = computeHomePassiveBonuses(this.state.homeDecor, this.getWorkshopCatalog().furniture, { atHome });
    const cap = Math.max(2, hb.photoWallSlotsUnlocked || 2);
    if (!this.state.homeDecor.photoWallIds.includes(handle)) {
      if (this.state.homeDecor.photoWallIds.length >= cap) {
        const dropped = this.state.homeDecor.photoWallIds.shift();
        if (dropped?.startsWith('life:')) this.photoBook.setPinned(dropped.slice(5), false);
      }
      this.state.homeDecor.photoWallIds.push(handle);
    }
    if (handle.startsWith('life:')) this.photoBook.setPinned(handle.slice(5), true);
    remember(this.state, `把「${title}」钉上了家里照片墙。`, now);
    this.saveDeliveredState();
    return { pinnedCount: this.state.homeDecor.photoWallIds.length, cap };
  }

  public async takeLifePhoto(opts: {
    title?: string;
    subject?: string;
    direction?: string;
    caption?: string;
    storyText?: string;
    city?: string;
    place?: string;
    scene?: string;
    activity?: string;
    props?: string;
    outfit?: string;
    cast?: boolean;
    pinToWall?: boolean;
    auto?: boolean;
    force?: boolean;
    previewing?: boolean;
    overridePrompt?: string;
    /** recorded 重拍：沿用旧记录里的负向正文。 */
    overrideNegative?: string;
    /** current 重拍：用历史场景快照复现当时事实，而不是今天的状态。 */
    sceneSnapshot?: LifeModuleSceneContext;
    /** current 重拍：沿用旧记录的模块种子，随机候选才不会换一条。 */
    moduleSeed?: string;
    /** recorded 重拍：旧记录的版本回执（仅用于落盘留痕）。 */
    recordedMeta?: LifePhotoPromptMeta;
    sceneOverrides?: Partial<LifeModuleSceneContext>;
    moduleCapture?: { document: PromptModuleDocument; revision?: string; captureKey?: string };
    /** 单 22：赠礼合照强制剥鞋履（提示词与 Visual reference notes 零鞋履）。 */
    excludeShoes?: boolean;
    /** 单 22：赠礼合照绑定（成功按 instanceId 回绑 giftedPhotoId、推唯一带图事件并记 tellable）。 */
    giftPhoto?: {
      instanceId: string;
      itemName: string;
      itemCity: string;
      source: 'bag' | 'display';
      auto: boolean;
      tripKey?: string;
      /** 单 22 复验返修 R3：重拍复用旧记录 id（保留 giftedPhotoId 不变）。 */
      preservePhotoId?: string;
    };
    /** 单 22：调用方已持有 photoShooting 锁（自动/手动赠礼照共锁）。 */
    externalPhotoLock?: boolean;
  }): Promise<{
    ok: boolean;
    reason?: string;
    photo?: LifePhotoRecord;
    preview?: {
      prompt: string;
      used: string[];
      mode: 'modules' | 'classic' | 'center';
      scene: LifeModuleSceneContext;
      backend: LifeImageBackend;
      refs: string[];
      captureKey: string;
      /** center 来源才有：负向、版本与来源回执。 */
      negative?: string;
      negativeAction?: LifePhotoPromptMeta['negativeAction'];
      revision?: string | null;
      releaseHash?: string | null;
      source?: string;
      cached?: boolean;
      warnings?: string[];
    };
  }> {
    const now = this.now();
    const backend = this.currentImageBackend();
    /*
     * 历史 `current` 重拍：用照片记录里的场景快照复现当时事实，
     * `recorded` 重试：绝不拿今天的生活状态冒充旧照片（P6）。
     */
    const centerMode = this.imagePromptSource() === 'center';
    const scene = opts.sceneSnapshot
      ? ({
          ...opts.sceneSnapshot,
          outfit: String((opts.sceneSnapshot as Record<string, unknown>).outfit ?? ''),
          room: String((opts.sceneSnapshot as Record<string, unknown>).room ?? ((opts.sceneSnapshot as { life?: { room?: string } }).life?.room ?? '')),
          decor: String((opts.sceneSnapshot as Record<string, unknown>).decor ?? ((opts.sceneSnapshot as { life?: { decor?: string } }).life?.decor ?? '')),
        } as LifeModuleSceneContext)
      : (opts.overridePrompt
          ? ({
              city: String(opts.city ?? ''),
              place: String(opts.place ?? ''),
              weather: '',
              season: '',
              activity: '',
              mood: '',
              date: localDateKey(now),
              time: '',
              subject: String(opts.subject ?? 'daily'),
              outfit: String(opts.outfit ?? ''),
              room: '',
              decor: '',
            } as LifeModuleSceneContext)
          : this.buildLifeSceneContext(now, {
              city: opts.city,
              place: opts.place,
              subject: opts.subject,
              activity: opts.activity,
              ...opts.sceneOverrides,
            }, {
              shotDirection: opts.direction,
              sceneHint: opts.scene,
              outfitHint: opts.outfit,
              excludeShoes: opts.excludeShoes,
            }));
    const seed = opts.moduleSeed?.trim() || `${scene.date}:${scene.city}:${scene.place}:${scene.subject}:${scene.time}`;
    const castOn = this.decideCast(seed, opts.cast);
    const centerCaps = this.centerBackendCaps(backend);
    if (centerMode && opts.moduleCapture) {
      return { ok: false, reason: centerErrorText('PROMPT_MANAGED_EXTERNALLY', '提示词已切换到外部中心，本地模块预览/测试不再生效；请到提示词中心预览。') };
    }
    const centerSnap: CenterLoadedSnapshot | null = centerMode && !opts.overridePrompt?.trim()
      ? this.imagePromptCenter.loadSnapshot('center')
      : null;
    const centerPolicy = centerMode
      ? this.effectiveCenterPolicy(this.imagePromptCenter.resolveReferencePolicy(centerCaps, 'photo', centerSnap), centerCaps)
      : null;
    const activeDoc = centerMode
      ? null
      : (opts.moduleCapture?.document
        ?? this.promptModules.resolveForModel(backend.model || 'comfyui')
        ?? (this.promptModules.loadSaved()?.enabled ? this.promptModules.loadSaved() : null));
    const { refInfo, libraryHint } = this.resolvePhotoLibraryContext(now, {
      scene,
      castOn,
      explicitOutfit: opts.outfit,
      explicitScene: opts.scene,
      explicitProps: opts.props,
      shotDirection: opts.direction,
      useLiveActivity: !opts.sceneSnapshot && !opts.overridePrompt,
      policy: centerPolicy,
      excludeShoes: Boolean(opts.excludeShoes),
    });
    const compiled = centerMode
      ? null
      : compileLifePhotoPrompt({
          document: activeDoc,
          scene,
          cast: castOn,
          facialReference: castOn && refInfo.hasCharacterRef,
          seed,
          legacy: this.cfg,
          libraryHint,
          shotDirection: opts.direction,
        });
    let finalPrompt = (opts.overridePrompt ?? '').trim() || compiled?.prompt || '';
    let negative = String(opts.overrideNegative ?? '').trim();
    let negativeAction: LifePhotoPromptMeta['negativeAction'] = 'builtin';
    let centerResult: CenterCompileResult | null = null;
    const centerScene = centerMode || opts.sceneSnapshot ? this.buildCenterScene(scene, now) : null;
    if (centerMode && !opts.overridePrompt?.trim()) {
      const centerCompiled = this.imagePromptCenter.compile({
        scene: centerScene!,
        cast: castOn,
        moduleSeed: seed,
        referenceFacts: {
          notes: libraryHint,
          hasFaceRef: castOn && refInfo.hasCharacterRef,
          ids: refInfo.refIds,
          hashes: refInfo.hashes,
        },
        backendCaps: centerCaps,
        shotDirection: String(opts.direction ?? ''),
      }, 'center', centerSnap);
      if (!centerCompiled.ok) {
        return { ok: false, reason: centerErrorText(centerCompiled.code, centerCompiled.message) };
      }
      centerResult = centerCompiled;
      finalPrompt = centerCompiled.positive;
      negative = centerCompiled.negative;
      negativeAction = centerCompiled.negativeAction;
      // libraryHint 非空但中心模板未引用 {{reference.notes}}：线索被静默丢弃，需显式提醒。
      if (libraryHint.trim() && centerSnap?.ok
        && !JSON.stringify(centerSnap.release?.document ?? {}).includes('reference.notes')) {
        centerCompiled.warnings.push('素材库外观线索未进入提示词：当前中心模板未引用 {{reference.notes}}');
      }
      if (centerCompiled.cached) {
        this.log?.warn(`提示词中心：当前发布不可用，本张使用上次验证成功的版本 ${centerCompiled.revision ?? ''}`);
      }
      if (centerCompiled.warnings.length) {
        this.log?.warn(`提示词中心：${centerCompiled.warnings.join('；')}`);
      }
    } else if (opts.overridePrompt?.trim()) {
      /* recorded：明确用旧记录正文重试，不宣称套用了当前规则。 */
      negativeAction = opts.recordedMeta?.negativeAction ?? (negative ? 'replace' : (centerMode ? 'unsupported' : 'builtin'));
    }
    const captureKey = activeDoc ? this.buildModuleCaptureKey(activeDoc, scene) : '';

    if (opts.moduleCapture?.captureKey && opts.moduleCapture.captureKey !== captureKey) {
      return { ok: false, reason: '模块或场景预览已过时，请先重新预览确认后再测试生图' };
    }
    if (opts.moduleCapture && !activeDoc?.enabled) {
      return { ok: false, reason: '请先开启模块化提示词总开关，或确保存在可编译的模块' };
    }

    if (opts.previewing) {
      return {
        ok: true,
        preview: {
          prompt: finalPrompt,
          used: centerResult ? centerResult.usedModuleIds : (compiled?.used ?? []),
          mode: centerResult ? 'center' : (compiled?.mode ?? 'classic'),
          scene,
          backend,
          refs: refInfo.refLabels,
          captureKey,
          ...(centerResult
            ? {
                negative,
                negativeAction,
                revision: centerResult.revision,
                releaseHash: centerResult.releaseHash,
                source: centerResult.source,
                cached: centerResult.cached,
                warnings: centerResult.warnings,
              }
            : {}),
        },
      };
    }

    if (!this.cfg.imageEnabled && !opts.force && !opts.moduleCapture) {
      return { ok: false, reason: '生图总开关（imageEnabled）尚未开启，请先在「扩展 → 生图与素材 → ⚙️ 生图设置」面板打开。' };
    }
    if (this.photoShooting && !opts.externalPhotoLock) {
      return { ok: false, reason: '上一张照片还在冲印中，请稍候再试。' };
    }

    const { key } = this.currentImageKey();
    if (backend.protocol === 'comfyui') {
      if (!String(this.cfg.imageWorkflow ?? '').trim()) {
        return { ok: false, reason: 'ComfyUI 工作流 JSON 尚未填写。' };
      }
    } else {
      if (!backend.api) return { ok: false, reason: '生图服务地址尚未配置。' };
      if (!key) return { ok: false, reason: '未配置生图密钥（LIFE_IMAGE_KEY、配置项与共用 JOURNEY_IMAGE_KEY 均为空）。' };
    }

    if (!opts.externalPhotoLock) this.photoShooting = true;
    const gen = this.photoGeneration;
    let rawShot;
    try {
      const timeoutMs = Math.max(10_000, Number(this.cfg.imageTimeoutSec || 90) * 1000);
      if (backend.protocol === 'comfyui') {
        rawShot = await shootLifePhotoComfy({
          api: backend.api,
          key: key || undefined,
          workflow: String(this.cfg.imageWorkflow ?? ''),
          prompt: finalPrompt,
          promptNode: String(this.cfg.imagePromptNode ?? '').trim() || undefined,
          negativeNode: String(this.cfg.imageNegativeNode ?? '').trim() || undefined,
          /* center 模式：负向按发布规则注入，空串 = 明确清空；builtin 不传，保持旧工作流。 */
          ...(centerMode || opts.overrideNegative !== undefined ? { negative } : {}),
          size: backend.size,
          timeoutMs,
        });
      } else {
        rawShot = await shootLifePhotoCloud({
          protocol: backend.protocol,
          api: backend.api,
          key,
          model: backend.model,
          prompt: finalPrompt,
          size: backend.size,
          refs: refInfo.refs,
          allowDropRefs: !centerMode,
          timeoutMs,
        });
      }
    } catch (e) {
      return { ok: false, reason: (e as Error).message || '生图请求失败' };
    } finally {
      if (!opts.externalPhotoLock) this.photoShooting = false;
    }

    if (gen !== this.photoGeneration || this.stateCleared) {
      return { ok: false, reason: '生图期间档案或相册已重置，结果已丢弃。' };
    }

    const bytes = this.shouldCropWatermark(backend) && rawShot.mime === 'image/png'
      ? cropPngBottom(rawShot.bytes, WATERMARK_CROP_RATIO)
      : rawShot.bytes;

    const title = String(opts.title ?? '').trim() || `${scene.city} · ${scene.activity || '生活留影'}`;
    const caption = String(opts.caption ?? '').trim() || `${scene.place}`;
    const storyText = String(opts.storyText ?? '').trim() || `记于 ${scene.date} ${scene.time}（${scene.weather}）。`;
    const file = this.photoBook.writeImageBytes(bytes, rawShot.mime);
    const id = `p-${now.getTime().toString(36)}-${randomUUID().slice(0, 6)}`;
    const handle = `life:${id}`;
    const extraWarnings: string[] = [];
    if (refInfo.dropped.length) {
      extraWarnings.push(`部分参考图因体积或数量上限未发送：${refInfo.dropped.join('、')}`);
    }
    const REF_DEGRADE_REASON = '参考图被后端拒绝，已降级为纯文本生图';
    if (rawShot.refsDropped) {
      extraWarnings.push(REF_DEGRADE_REASON);
      this.log?.warn(`生活留影：${REF_DEGRADE_REASON}（本次请求含 ${refInfo.refs.length} 张参考图，云端返回 400 后按兼容策略重试）。`);
    }
    const degradeFields = rawShot.refsDropped
      ? { refsDropped: true as const, degradeReason: REF_DEGRADE_REASON }
      : {};
    const promptMeta: LifePhotoPromptMeta = centerResult
      ? {
          protocolVersion: 1,
          revision: centerResult.revision,
          releaseHash: centerResult.releaseHash,
          engineId: centerResult.engineId,
          mode: 'center',
          source: centerResult.source,
          sceneSnapshot: centerScene!,
          moduleSeed: seed,
          usedModuleIds: centerResult.usedModuleIds,
          positive: finalPrompt,
          negative,
          negativeAction,
          referenceIds: refInfo.refIds,
          referenceHashes: refInfo.hashes,
          backendFingerprint: this.centerBackendFingerprint(backend),
          warnings: [...centerResult.warnings, ...extraWarnings],
          ...degradeFields,
          ...(rawShot.imageSeed !== undefined ? { imageSeed: rawShot.imageSeed } : {}),
          cast: castOn,
          ...(opts.direction ? { direction: String(opts.direction) } : {}),
          ...(opts.outfit ? { outfit: String(opts.outfit) } : {}),
          ...(opts.props ? { props: String(opts.props) } : {}),
          sceneOrigin: opts.sceneSnapshot ? 'recorded' : 'live',
        }
      : {
          protocolVersion: 1,
          revision: opts.recordedMeta?.revision ?? null,
          releaseHash: opts.recordedMeta?.releaseHash ?? null,
          engineId: opts.recordedMeta?.engineId ?? 'builtin',
          mode: opts.overridePrompt ? 'recorded' : 'builtin',
          source: opts.overridePrompt ? 'recorded' : 'builtin',
          sceneSnapshot: centerScene ?? (scene as unknown as Record<string, unknown>),
          moduleSeed: seed,
          usedModuleIds: compiled?.used ?? [],
          positive: finalPrompt,
          negative,
          negativeAction,
          referenceIds: refInfo.refIds,
          referenceHashes: refInfo.hashes,
          backendFingerprint: this.centerBackendFingerprint(backend),
          warnings: extraWarnings,
          ...degradeFields,
          ...(rawShot.imageSeed !== undefined ? { imageSeed: rawShot.imageSeed } : {}),
          cast: castOn,
          ...(opts.direction ? { direction: String(opts.direction) } : {}),
          ...(opts.outfit ? { outfit: String(opts.outfit) } : {}),
          ...(opts.props ? { props: String(opts.props) } : {}),
          sceneOrigin: opts.overridePrompt ? 'recorded' : 'live',
        };
    const rec: LifePhotoRecord = {
      id,
      handle,
      takenAt: now.toISOString(),
      dateKey: scene.date || localDateKey(now),
      city: scene.city || '',
      place: scene.place || '',
      subject: scene.subject || 'daily',
      ...(scene.outfit ? { outfit: scene.outfit } : {}),
      title,
      caption,
      storyText,
      prompt: finalPrompt,
      model: backend.model || (backend.protocol === 'comfyui' ? 'comfyui' : ''),
      refs: refInfo.refLabels,
      file,
      mime: rawShot.mime,
      pinnedToWall: Boolean(opts.pinToWall),
      auto: Boolean(opts.auto),
      promptMeta,
    };
    this.photoBook.add(rec);
    let giftEventText = '';
    if (opts.giftPhoto) {
      const gp = opts.giftPhoto;
      const boundPhotoId = gp.preservePhotoId || id;
      const bindGiftedPhoto = (item: { giftedPhotoId?: string }): boolean => {
        item.giftedPhotoId = boundPhotoId;
        return true;
      };
      let bound = false;
      for (const it of this.state.specialties ?? []) {
        if (it.id === gp.instanceId && it.category === 'souvenir') { bindGiftedPhoto(it); bound = true; break; }
      }
      for (const d of this.state.homeDecor?.travelDisplaySlots ?? []) {
        if (d.instanceId === gp.instanceId) { bindGiftedPhoto(d); bound = true; break; }
      }
      if (!bound) {
        this.log?.warn(`模拟鱼生：赠礼合照已生成但按 instanceId 找不到纪念品「${gp.itemName}」（${gp.instanceId}），giftedPhotoId 未回绑。`);
      } else {
        this.saveDeliveredState();
      }
      giftEventText = `刚从${gp.itemCity}回来，把带回的「${gp.itemName}」送给了对方并拍了赠礼合照。`;
      remember(this.state, giftEventText.replace(/。$/, ''), now);
      try { this.store.save(this.state); } catch { /* ignore */ }
    }
    if (opts.outfit?.trim() && !opts.sceneSnapshot && !opts.overridePrompt) {
      const cleanHint = opts.outfit.trim();
      this.state.currentOutfit = {
        hint: cleanHint,
        text: this.library.formatOutfitText(cleanHint),
        dateKey: herLocalMoment(this.journey, now).dateKey,
        updatedAt: now.toISOString(),
      };
      this.saveDeliveredState();
    }

    if (opts.pinToWall) {
      this.pinHandleToHomeWall(handle, now, title);
    }
    if (!opts.moduleCapture) {
      try { this.library.saveSettings({ lastShotAt: now.toISOString() }); } catch { /* ignore */ }
    }

    if (this.host) {
      /*
       * 体积提醒（2026-12-11 Mr.Q：「life 的图片没法通过 QQ 发给用户」）。
       *
       * 查过的事实：这条事件是**带着图**推出去的（宿主落 `data/media/`，
       * 会话里也能看到 `[blob log:… image/png …]` 那一行），链路没断。
       * 同一天同一条渠道上，journey 那张 3.87MB 到了，life 这张 5.54MB 没到 ——
       * 差的就是体积。不少聊天端单张上限就在 5MB。
       *
       * 不擅自压图（相册要留原图），也不改他的画质设置 ——
       * 只把这条线索写进日志，并给出「想让它发得出去该填什么」。
       */
      if (bytes.length > 4.5 * 1024 * 1024) {
        this.log?.warn(
          `生活照「${title}」有 ${(bytes.length / 1048576).toFixed(1)}MB（${rawShot.mime}）。`
          + '图已经推给宿主了，但如果是在聊天软件那头收不到，多半是被单张上限卡住了 —— '
          + '把「生图尺寸」调到 1536x1024 或 1024x1024 再拍，体积会落到 2MB 以内，画质也还够看。',
        );
      }
      try {
        await this.host.pushEvent({
          type: 'life.photo',
          source: this.id,
          senderKey: LIFE_ID,
          ts: now.toISOString(),
          text: giftEventText || `拍下生活照「${title}」（${rec.city} · ${rec.place}）${caption ? `：${caption}` : ''}。`,
          blobs: [{
            bytes,
            mime: rawShot.mime,
            name: `life-${id}${rawShot.mime.includes('jpeg') ? '.jpg' : rawShot.mime.includes('webp') ? '.webp' : '.png'}`,
            fallbackText: giftEventText ? '（一张赠礼合照）' : `（一张「${title}」的生活照片）`,
          }],
        }, { trigger: 'flush' });
      } catch (e) {
        this.log?.warn(`模拟鱼生：life.photo 事件推送失败 ${(e as Error).message}`);
      }
    }

    this.broadcastLife(now);
    return { ok: true, photo: rec };
  }

  /**
   * 重拍。`current` = 历史场景快照 + 当前规则重新编译（center 默认）；
   * `recorded` = 明确用旧记录正文重试，不宣称套用了最新规则。
   * builtin 没有规则版本概念，两种模式都沿用旧正文，保持原行为。
   */
  public async regenLifePhoto(photoId: string, mode: 'current' | 'recorded' = 'current'): Promise<{ ok: boolean; reason?: string; photo?: LifePhotoRecord }> {
    const old = this.photoBook.get(photoId);
    if (!old) return { ok: false, reason: '相册里没找到这张照片。' };
    const center = this.imagePromptSource() === 'center';
    const meta = old.promptMeta;
    if (mode === 'current' && center && (!meta?.sceneSnapshot || !Object.keys(meta.sceneSnapshot).length)) {
      return {
        ok: false,
        reason: '这张老照片没有保存历史场景快照，不能拿今天的生活状态冒充当时重拍（current）；请改选「按原记录重试（recorded）」。',
      };
    }
    const recorded = mode === 'recorded' || !center || !meta?.sceneSnapshot || !Object.keys(meta.sceneSnapshot).length;
    const res = await this.takeLifePhoto({
      title: old.title,
      subject: old.subject,
      caption: old.caption,
      storyText: old.storyText,
      city: old.city,
      place: old.place,
      cast: meta?.cast ?? (old.refs.some((r) => r.startsWith('人物:')) ? true : undefined),
      direction: meta?.direction,
      outfit: meta?.outfit,
      props: meta?.props,
      ...(recorded
        ? {
            overridePrompt: old.prompt,
            overrideNegative: meta?.negative ?? '',
            recordedMeta: meta,
            ...(meta?.sceneSnapshot && Object.keys(meta.sceneSnapshot).length
              ? { sceneSnapshot: meta.sceneSnapshot as LifeModuleSceneContext }
              : {}),
          }
        : { sceneSnapshot: meta!.sceneSnapshot as LifeModuleSceneContext, moduleSeed: meta!.moduleSeed }),
      pinToWall: old.pinnedToWall,
      force: true,
    });
    if (!res.ok || !res.photo) return { ok: false, reason: res.reason };
    const missingRefsNotice = (meta?.referenceIds?.length ?? 0) > (res.photo.promptMeta?.referenceIds?.length ?? 0)
      ? ['原记录中的部分参考图已失效或未发送']
      : [];
    const nextMeta = res.photo.promptMeta && missingRefsNotice.length
      ? { ...res.photo.promptMeta, warnings: [...res.photo.promptMeta.warnings, ...missingRefsNotice] }
      : res.photo.promptMeta;
    const prevGen = {
      file: old.file,
      mime: old.mime,
      model: old.model,
      takenAt: old.takenAt,
      prompt: old.prompt,
      refs: old.refs,
      ...(old.promptMeta ? { promptMeta: old.promptMeta } : {}),
    };
    const updated: LifePhotoRecord = {
      ...old,
      file: res.photo.file,
      mime: res.photo.mime,
      model: res.photo.model,
      takenAt: res.photo.takenAt,
      prompt: res.photo.prompt,
      refs: res.photo.refs,
      promptMeta: nextMeta,
      generations: [...(old.generations ?? []), prevGen],
    };
    this.photoBook.remove(res.photo.id);
    this.photoBook.update(old.id, updated);
    this.broadcastLife(this.now());
    return { ok: true, photo: updated };
  }

  public pinLifePhoto(photoId: string, pinned: boolean): { ok: boolean; reason?: string; photoWallIds: string[] } {
    const rec = this.photoBook.get(photoId);
    if (!rec) return { ok: false, reason: '相册里没找到这张照片。', photoWallIds: [...(this.state.homeDecor?.photoWallIds ?? [])] };
    if (pinned) {
      this.pinHandleToHomeWall(rec.handle, this.now(), rec.title);
    } else {
      this.state.homeDecor = this.state.homeDecor ?? { ownedIds: [], placed: {}, honorCabinet: [], photoWallIds: [] };
      this.state.homeDecor.photoWallIds = this.state.homeDecor.photoWallIds.filter((id) => id !== rec.handle);
      this.photoBook.setPinned(rec.id, false);
      this.saveDeliveredState();
    }
    this.broadcastLife(this.now());
    return { ok: true, photoWallIds: [...(this.state.homeDecor?.photoWallIds ?? [])] };
  }

  public deleteLifePhoto(photoId: string): { ok: boolean; reason?: string } {
    const rec = this.photoBook.get(photoId);
    if (!rec) return { ok: false, reason: '相册里没找到这张照片。' };
    if (this.state.homeDecor?.photoWallIds?.length) {
      this.state.homeDecor.photoWallIds = this.state.homeDecor.photoWallIds.filter((id) => id !== rec.handle);
      this.saveDeliveredState();
    }
    this.photoBook.remove(rec.id);
    this.broadcastLife(this.now());
    return { ok: true };
  }

  private imagePanelConfig(): Record<string, unknown> {
    const backend = this.currentImageBackend();
    const caps = this.centerBackendCaps(backend);
    const keyInfo = this.currentImageKey();
    const preset = (this.cfg.imagePreset ?? 'doubao').trim();
    const comfyProbe = backend.protocol === 'comfyui'
      ? probeComfyNegativeNode(this.cfg.imageWorkflow, this.cfg.imagePromptNode, this.cfg.imageNegativeNode)
      : null;
    return {
      enabled: Boolean(this.cfg.imageEnabled),
      promptSource: this.imagePromptSource(),
      promptCenter: this.imagePromptCenter.status(this.imagePromptSource(), { backendCaps: caps, purpose: 'photo' }),
      protocol: this.cfg.imageProtocol || 'openai',
      preset,
      api: this.cfg.imageApi || '',
      model: this.cfg.imageModel || '',
      size: this.cfg.imageSize || '',
      style: this.cfg.imageStyle || '',
      cast: this.cfg.imageCast || '',
      styleCast: this.cfg.imageStyleCast || '',
      castChance: this.cfg.imageCastChance ?? 1,
      useRefs: this.cfg.imageUseRefs !== false,
      watermark: this.cfg.imageWatermark || 'auto',
      workflow: this.cfg.imageWorkflow || '',
      promptNode: this.cfg.imagePromptNode || '',
      negativeNode: this.cfg.imageNegativeNode || '',
      comfyProbe,
      timeoutSec: Number(this.cfg.imageTimeoutSec || 90),
      photoDir: this.cfg.photoDir || '',
      libraryDir: this.cfg.libraryDir || '',
      resolvedPhotoDir: this.photoBook.rootDir,
      hasKey: Boolean(keyInfo.key),
      keySource: keyInfo.source,
      backend,
      backendCaps: caps,
      presetDefaults: presetDefaults(preset),
    };
  }

  private readPhotoPreviewById(id: string): string | null {
    const targetId = String(id ?? '').trim();
    if (!targetId) return null;
    const lifeImg = this.photoBook.readImageDataUrl(targetId);
    if (lifeImg) return lifeImg;
    const cat = this.getWorkshopCatalog();
    const ws = cat.photos.find((p) => p.nsId === targetId);
    if (ws) return readWorkshopPhotoDataUrl(this.opts.dataDir, ws);
    return null;
  }

  private albumSnapshot(opts?: { includeDataUrl?: boolean }): Array<LifePhotoRecord & { previewUrl: string | null; hasImage?: boolean; source?: 'life' | 'workshop' }> {
    const includeDataUrl = opts?.includeDataUrl === true;
    const wallIds = new Set(this.state.homeDecor?.photoWallIds ?? []);
    const core = this.photoBook.list().map((p) => {
      const hasImage = this.photoBook.hasImageFile(p);
      return {
        ...p,
        previewUrl: includeDataUrl ? this.photoBook.readImageDataUrl(p.id) : null,
        hasImage,
        source: 'life' as const,
      };
    });
    const cat = this.getWorkshopCatalog();
    const workshopPhotos = cat.photos.map((p) => ({
      id: p.nsId,
      handle: p.nsId,
      takenAt: p.takenDate || '',
      dateKey: p.takenDate || '',
      city: p.cityTag || '',
      place: p.sceneTag || p.cityTag || '风物影集',
      subject: p.title,
      title: p.title,
      caption: p.caption,
      storyText: p.storyText,
      prompt: '',
      model: `mod:${p.modId}`,
      refs: [],
      file: p.assetFile || '',
      mime: 'image/png',
      pinnedToWall: wallIds.has(p.nsId),
      auto: false,
      previewUrl: includeDataUrl ? readWorkshopPhotoDataUrl(this.opts.dataDir, p) : null,
      hasImage: Boolean(p.assetAvailable && p.assetFile),
      source: 'workshop' as const,
    }));
    return [...core, ...workshopPhotos];
  }

  private modulesSnapshot(now: Date): Record<string, unknown> {
    const st = this.promptModules.loadState();
    return {
      ...st,
      defaults: defaultLifeModuleDocument(),
      sceneKeys: SCENE_KEYS,
      defaultScene: this.buildLifeSceneContext(now),
    };
  }

  /**
   * 收旅行扩展递过来的花销条子（2026-11-15）。
   *
   * ## 为什么是她来扣，不是那边扣
   *
   * `life-state.json` 只有一个写者 —— 本扩展。那边同时写的话，两个进程各写一份
   * `.tmp` 再 `rename`，谁后写谁覆盖，丢的是她的钱。所以那边只放条子，
   * 这边读、判重、扣、回执。
   *
   * ## 三条边界
   *
   * 1. **判重**：`state.spendApplied` 和扣钱在同一次 `save()` 里落下，崩在中间也不会重复扣；
   * 2. **不扣成负数**：钱不够就扣到 0，并记一条「没付清」—— 欠债是一整套催缴与协商，
   *    一期不做（卷二「房租扣到 0 为止」是同一条规矩）；
   * 3. **看不懂的条子也要回执**：用文件名当 id 回 `rejected`，否则那份文件在那边永远删不掉。
   */
  private settleSpendRequests(now: Date): boolean {
    const legacy = readSpendRequests(this.opts.dataDir);
    const pending = readPendingRequests(this.opts.dataDir);
    if (!legacy.length && !pending.length) return false;
    const allSettled: { id: string; status: 'applied' | 'rejected' }[] = [];
    let anyChanged = false;
    const jSpend = legacy.length ? readJourney(this.opts.dataDir, now) : null;
    const spendStrictHome = legacy.length && jSpend ? this.isStrictlyAtHome(jSpend) : true;
    const effSpendPhase = jSpend ? this.effectiveJourneyPhase(jSpend) : '';
    const spendCityName = jSpend && (effSpendPhase === 'staying' || effSpendPhase === 'traveling') && jSpend.cityName.trim()
      ? jSpend.cityName.trim()
      : this.town.name;
    const spendJourney = jSpend
      ? {
          phase: effSpendPhase,
          strictHome: spendStrictHome,
          toName: jSpend.toName,
          cityName: spendCityName,
          modeId: jSpend.modeId,
          seatId: jSpend.seatId,
          seat: jSpend.seat,
          hotelTier: jSpend.hotelTier,
          onWay: jSpend.onWay,
          atSpot: jSpend.atSpot,
        }
      : undefined;

    this.state.pendingPayments = this.state.pendingPayments ?? {};
    this.state.tripSouvenirAllowanceUsed = this.state.tripSouvenirAllowanceUsed ?? {};
    const ledgerFile = join(this.opts.dataDir, 'life-ledger.jsonl');
    type LedgerSnapshot =
      | { ok: true; exists: boolean; bytes: any }
      | { ok: false; error: string };
    type RestoreLedgerResult = { restored: boolean; residual: boolean; reason?: string };
    let txLedgerAppends: string[] = [];
    const snapshotLedger = (): LedgerSnapshot => {
      try {
        const bytes = readFileSync(ledgerFile);
        return { ok: true, exists: true, bytes };
      } catch (e) {
        const code = (e as { code?: string })?.code;
        if (code === 'ENOENT') return { ok: true, exists: false, bytes: null };
        return { ok: false, error: (e as Error)?.message ?? String(e) };
      }
    };
    const readLedgerCurrent = (): { ok: true; bytes: any | null } | { ok: false; error: string } => {
      try {
        return { ok: true, bytes: readFileSync(ledgerFile) };
      } catch (e) {
        const code = (e as { code?: string })?.code;
        if (code === 'ENOENT') return { ok: true, bytes: null };
        return { ok: false, error: (e as Error)?.message ?? String(e) };
      }
    };
    const restoreLedger = (snap: LedgerSnapshot, appends: readonly string[] = []): RestoreLedgerResult => {
      if (!snap || !snap.ok) return { restored: false, residual: true, reason: 'snapshot-unavailable' };
      const current = readLedgerCurrent();
      if (!current.ok) return { restored: false, residual: true, reason: `current-unreadable:${current.error}` };
      if (!snap.exists) {
        if (current.bytes === null) return { restored: true, residual: false };
        const appeared = current.bytes as any;
        const expected = Buffer.from(appends.join(''), 'utf8');
        if (appends.length > 0 && appeared.equals(expected)) {
          try {
            unlinkSync(ledgerFile);
            const gone = !existsSync(ledgerFile);
            return { restored: gone, residual: !gone, ...(gone ? {} : { reason: 'unlink-not-effective' }) };
          } catch (e) {
            return { restored: false, residual: true, reason: `unlink-failed:${(e as Error)?.message ?? e}` };
          }
        }
        /* 起初确认无文件、当前内容又无法证明全是本次追加：绝不删除可能存在的旧账。 */
        return { restored: false, residual: true, reason: 'ledger-appeared-not-from-this-tx' };
      }
      const oldBytes = snap.bytes as any;
      if (current.bytes && current.bytes.equals(oldBytes)) return { restored: true, residual: false };
      const expected = appends.length
        ? Buffer.concat([oldBytes, ...appends.map((s) => Buffer.from(s, 'utf8'))])
        : oldBytes;
      if (!current.bytes || !current.bytes.equals(expected)) {
        /* 当前账本不是「原字节 + 本次唯一/全部追加」：不盲改、不删，诚实报告残留待幂等重放。 */
        return { restored: false, residual: true, reason: 'current-not-exact-old-plus-append' };
      }
      // 优先原子替换（正常文件系统）；Windows 文件锁仅允许读写、不允许删除/替换时会失败。
      const tmp = `${ledgerFile}.restore-${process.pid}-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
      try {
        writeFileSync(tmp, oldBytes);
        renameSync(tmp, ledgerFile);
        const chk = readLedgerCurrent();
        if (chk.ok && chk.bytes && chk.bytes.equals(oldBytes)) return { restored: true, residual: false };
      } catch { /* 继续尝试已验证的原地恢复 */ }
      try { if (existsSync(tmp)) unlinkSync(tmp); } catch { /* ignore */ }
      // 原地恢复前再次确认当前仍精确等于 old+本次追加，随后 r+ 截断重写并复核。
      try {
        const cur2 = readLedgerCurrent();
        if (!cur2.ok || !cur2.bytes || !cur2.bytes.equals(expected)) {
          return { restored: false, residual: true, reason: 'content-changed-before-inplace' };
        }
        const fd = openSync(ledgerFile, 'r+');
        try {
          ftruncateSync(fd, 0);
          let off = 0;
          while (off < oldBytes.length) {
            const written = writeSync(fd, oldBytes, off, oldBytes.length - off, off);
            if (!(written > 0)) throw new Error('inplace short write');
            off += written;
          }
        } finally {
          closeSync(fd);
        }
        const chk2 = readLedgerCurrent();
        if (chk2.ok && chk2.bytes && chk2.bytes.equals(oldBytes)) return { restored: true, residual: false };
        return { restored: false, residual: true, reason: 'inplace-verify-failed' };
      } catch (e) {
        return { restored: false, residual: true, reason: `inplace-failed:${(e as Error)?.message ?? e}` };
      }
    };
    const logLedgerRollbackOutcome = (prefix: string, res: RestoreLedgerResult, err?: unknown): void => {
      const errBit = err !== undefined ? `：${(err as Error)?.message ?? err}` : '';
      if (res.restored) {
        this.log?.warn(`${prefix}，已安全回滚内存与账本并保留原票待重放${errBit}`);
      } else {
        this.log?.warn(`${prefix}，内存已恢复旧快照，但账本撤销未完成（residual=${res.residual}${res.reason ? `/${res.reason}` : ''}）：不按完整回滚处理，账本可能残留本次追加；原票保留，后续重放按幂等语义补齐且不重复写账${errBit}`);
      }
    };
    const addUniqueKey = (list: string[] | undefined, key: string): string[] =>
      Array.from(new Set([...(list ?? []), key].filter(Boolean)));
    const appendLedgerChecked = (entry: Parameters<typeof appendLedgerV2Strict>[1]) => {
      const res = appendLedgerV2Strict(this.opts.dataDir, entry);
      if (!res.ok) throw new Error(`${res.errorCode}: ${res.reason}`);
      if (res.written && typeof res.appended === 'string' && res.appended.length > 0) {
        txLedgerAppends.push(res.appended);
      }
      return res;
    };

    const jLegacy = jSpend!;
    const legacyTripId = jLegacy && jLegacy.installed && (jLegacy.phase === 'staying' || jLegacy.phase === 'traveling')
      ? (jLegacy.tripId || jLegacy.cityId || jLegacy.cityName || jLegacy.toName || '')
      : '';
    for (const req of legacy) {
      const ledgerBefore = snapshotLedger();
      if (!ledgerBefore.ok) {
        /* 账本读取异常：在任何钱包/状态/文件变更前中止，不动票据与回执。 */
        this.log?.warn(`模拟鱼生：账本暂不可读，已中止旧花销票据结算并保留原票与账本原样：${ledgerBefore.error}`);
        continue;
      }
      const stateBefore = structuredClone(this.state);
      const knownBefore = new Set(this.state.spendApplied);
      txLedgerAppends = [];
      try {
        const { settled, changed } = applySpend(this.state, [req], now, {
          strictHome: spendStrictHome,
          journey: spendJourney,
          wakeHm: jSpend && this.state.asleepUntil ? fmtHm(this.state.asleepUntil, jSpend) : undefined,
        });
        /* 已经在判重表里的票（含终态被拒票）重读时仍写回执兜底，但不再算新结算/不置脏。 */
        const freshSettled = settled.filter((s) => !knownBefore.has(s.id));
        for (const s of freshSettled) {
          if (s.status !== 'applied') continue;
          const refundedAmt = s.refunded ?? 0;
          if (refundedAmt > 0) {
            appendLedgerChecked({
              id: `spend-refund-${s.id}`,
              ts: now.toISOString(),
              kind: 'income',
              amount: refundedAmt,
              source: 'journey_refund',
              payee: '行程退差价',
              note: req.note || '行程退差价',
              account: s.account ?? 'allowance',
              ownDelta: s.ownRefunded ?? 0,
              allowanceDelta: s.allowanceRefunded ?? 0,
              ...(typeof s.ownAfter === 'number' ? { ownAfter: s.ownAfter } : {}),
              ...(typeof s.allowanceAfter === 'number' ? { allowanceAfter: s.allowanceAfter } : {}),
              ...(legacyTripId ? { tripId: legacyTripId } : {}),
              category: 'travel_basic',
              purpose: 'travel_refund',
            });
            continue;
          }
          const paidAmt = s.paid ?? 0;
          if (paidAmt > 0) {
            appendLedgerChecked({
              id: `spend-${s.id}`,
              ts: now.toISOString(),
              kind: 'expense',
              amount: paidAmt,
              source: 'journey',
              payee: '途中花费',
              note: req.note || '出行花销',
              ...splitExpenseLedgerFields(paidAmt, s.ownPaid, s.allowancePaid),
              ...(typeof s.ownAfter === 'number' ? { ownAfter: s.ownAfter } : {}),
              ...(typeof s.allowanceAfter === 'number' ? { allowanceAfter: s.allowanceAfter } : {}),
              ...(legacyTripId ? { tripId: legacyTripId } : {}),
              category: 'travel_basic',
              purpose: 'travel_basic',
            });
          }
        }
        /* 旧入口同样先 store.save 成功，再写回执；失败则回滚钱包/账本并保留原票重放。 */
        this.store.save(this.state);
        if (changed) anyChanged = true;
        for (const s of freshSettled) allSettled.push(s);
        if (settled.length) this.writeSpendSettled(settled);
      } catch (e) {
        this.state = stateBefore;
        const restoreRes = restoreLedger(ledgerBefore, txLedgerAppends.slice());
        logLedgerRollbackOutcome('模拟鱼生：旧花销票据落盘失败', restoreRes, e);
      }
    }

    const commitPending = (
      req: any,
      mutate: () => { status: 'applied' | 'rejected'; failedReason?: string; failedMeta?: Record<string, unknown> },
    ): boolean => {
      const ledgerBefore = snapshotLedger();
      if (!ledgerBefore.ok) {
        /* 账本读取异常：在任何钱包/状态/文件变更前中止，不归档、不保存、不动票与回执。 */
        this.log?.warn(`模拟鱼生：账本暂不可读，已中止旅途票据结算并保留原票与账本原样：${ledgerBefore.error}`);
        return false;
      }
      const stateBefore = structuredClone(this.state);
      txLedgerAppends = [];
      let outcome: { status: 'applied' | 'rejected'; failedReason?: string; failedMeta?: Record<string, unknown> };
      try {
        outcome = mutate();
      } catch (e) {
        this.state = stateBefore;
        const restoreRes = restoreLedger(ledgerBefore, txLedgerAppends.slice());
        logLedgerRollbackOutcome('模拟鱼生：旅途票据处理失败', restoreRes, e);
        return false;
      }
      try {
        if (!Number.isFinite(Date.parse(this.state.updatedAt))) this.state.updatedAt = now.toISOString();
        /* 所有分支（成功/拒绝/失败）都必须先 store.save 成功，再写回执并归档原票。 */
        this.store.save(this.state);
      } catch (e) {
        this.state = stateBefore;
        const restoreRes = restoreLedger(ledgerBefore, txLedgerAppends.slice());
        logLedgerRollbackOutcome('模拟鱼生：旅途票据落盘失败', restoreRes, e);
        return false;
      }
      if (outcome.status === 'applied') {
        archivePendingRequest(this.opts.dataDir, req.file);
      } else {
        archivePendingFailed(this.opts.dataDir, req.file, outcome.failedReason || 'REJECTED', outcome.failedMeta);
      }
      allSettled.push({ id: req.id, status: outcome.status });
      anyChanged = true;
      return true;
    };

    for (const req of pending) {
      if (req.invalid) {
        commitPending(req, () => ({ status: 'rejected', failedReason: 'INVALID_PENDING_TICKET' }));
        continue;
      }
      if (this.state.spendApplied.includes(req.id)) {
        commitPending(req, () => ({ status: 'applied' }));
        continue;
      }

      if (req.kind === 'travel_refund') {
        const bizKey = req.refundKey || req.id;
        commitPending(req, () => {
          const storedKeys = new Set<string>(this.state.processedRefundKeys ?? []);
          const dupRefundKey = storedKeys.has(bizKey) || storedKeys.has(req.id)
            || Object.values(this.state.pendingPayments).some((rec) => {
              const keys = Array.isArray(rec.refundKeys) ? rec.refundKeys : [];
              return keys.includes(bizKey) || keys.includes(req.id);
            });
          if (dupRefundKey) {
            this.enqueueNotice({
              id: `spend-fail-${req.id}`,
              type: 'life.low',
              text: `旅途退费票据（${req.note || req.id}）的业务键 ${bizKey} 已处理过，本次拒退且不重复入账。`,
              trigger: 'flush',
            });
            return {
              status: 'rejected',
              failedReason: 'DUPLICATE_REFUND_KEY',
              failedMeta: {
                refundKey: bizKey,
                ...(req.rollbackRoomTypeId ? { rollbackRoomTypeId: req.rollbackRoomTypeId } : {}),
              },
            };
          }
          const plan = planBoundRefund({
            paymentRefs: req.paymentRefs,
            refPendingId: req.refPendingId,
            refPendingIdInvalid: req.refPendingIdInvalid,
            pendingPayments: this.state.pendingPayments,
            refundAmount: req.amount,
          });
          if (!plan.ok) {
            const reason = plan.errorCode || 'REFUND_REJECTED';
            this.enqueueNotice({
              id: `spend-fail-${req.id}`,
              type: 'life.low',
              text: `旅途退费票据（${req.note || req.id}）校验未通过：${reason}。`,
              trigger: 'flush',
            });
            return {
              status: 'rejected',
              failedReason: reason,
              failedMeta: {
                detail: plan.reason || reason,
                ...(req.rollbackRoomTypeId ? { rollbackRoomTypeId: req.rollbackRoomTypeId } : {}),
              },
            };
          }
          if (plan.ownBack > 0) creditWallet(this.state, plan.ownBack, 'own', { countAsEarned: false });
          if (plan.allowBack > 0) creditWallet(this.state, plan.allowBack, 'allowance', { countAsEarned: false });
          const actualRefund = round2(plan.ownBack + plan.allowBack);
          this.state.money.spent = Math.max(0, round2((this.state.money.spent ?? 0) - actualRefund));
          for (const up of plan.updates) {
            const rec = this.state.pendingPayments[up.id];
            if (!rec) throw new Error(`local pending record missing during refund: ${up.id}`);
            rec.ownRefunded = round2((Number(rec.ownRefunded) || 0) + up.ownRefundedAdd);
            rec.allowanceRefunded = round2((Number(rec.allowanceRefunded) || 0) + up.allowanceRefundedAdd);
            rec.totalRefunded = round2((Number(rec.totalRefunded) || 0) + up.ownRefundedAdd + up.allowanceRefundedAdd);
            rec.refundKeys = addUniqueKey(rec.refundKeys, bizKey);
            if (rec.nightShares) {
              if (up.dateKey) {
                const sh = rec.nightShares[up.dateKey];
                if (!sh) throw new Error(`night share missing during refund: ${up.id}/${up.dateKey}`);
                sh.ownRefunded = round2((Number(sh.ownRefunded) || 0) + up.ownRefundedAdd);
                sh.allowanceRefunded = round2((Number(sh.allowanceRefunded) || 0) + up.allowanceRefundedAdd);
              } else {
                const alloc = applyNightShareRefundAllocation(rec.nightShares, up.ownRefundedAdd, up.allowanceRefundedAdd);
                if (!alloc.ok) throw new Error(`night share sync failed: ${up.id}`);
              }
            }
          }
          this.state.processedRefundKeys = addUniqueKey(this.state.processedRefundKeys, bizKey);
          const acc = plan.ownBack > 0 && plan.allowBack > 0 ? 'mixed' : plan.allowBack > 0 ? 'allowance' : 'own';
          appendLedgerChecked({
            id: `pending-refund-${req.id}`,
            ts: now.toISOString(),
            kind: 'income',
            amount: actualRefund,
            source: req.source,
            payee: req.payee || '旅途退费',
            note: req.note || '行程退费原路退回',
            account: acc,
            ownDelta: plan.ownBack,
            allowanceDelta: plan.allowBack,
            pendingId: req.id,
            ...(req.refPendingId ? { refPendingId: req.refPendingId } : {}),
            ...(req.refundId ? { refundId: req.refundId } : {}),
            ...(req.tripId ? { tripId: req.tripId } : {}),
            category: 'travel_basic',
            purpose: 'travel_refund',
          });
          this.state.spendApplied.push(req.id);
          if (this.state.spendApplied.length > 120) this.state.spendApplied = this.state.spendApplied.slice(-120);
          return { status: 'applied' };
        });
        continue;
      }

      commitPending(req, () => {
        if (req.compKey && (this.state.processedChargeKeys ?? []).includes(req.compKey)) {
          this.enqueueNotice({
            id: `spend-fail-${req.id}`,
            type: 'life.low',
            text: `旅途补偿扣款票据（${req.note || req.id}）的业务键 ${req.compKey} 已扣过，本次拒扣不重复累加。`,
            trigger: 'flush',
          });
          return {
            status: 'rejected',
            failedReason: 'DUPLICATE_CHARGE_KEY',
            failedMeta: {
              compKey: req.compKey,
              ...(req.rollbackRoomTypeId ? { rollbackRoomTypeId: req.rollbackRoomTypeId } : {}),
            },
          };
        }
        if (req.amount > 0) {
          const inferredScope = req.scope === 'travel_souvenir_small' || req.kind === 'travel_souvenir_small'
            ? 'travel_souvenir_small'
            : (req.scope === 'own_only' || req.kind === 'travel_shopping')
              ? 'own_only'
              : 'basic_living';
          const deb = debitWallet(this.state, {
            amount: req.amount,
            scope: inferredScope,
            tripId: req.tripId,
            unitPrice: req.unitPrice,
          });
          if (!deb.ok) {
            this.state.noticeBoard = pushNotice(this.state.noticeBoard ?? [], {
              category: 'travel',
              title: `旅途扣款未成：${req.itemName || req.note || req.id}`,
              body: `需要 ${req.amount} 元（${inferredScope}），余额差 ${deb.shortfall} 元（${deb.code}），票据已打回旅途端。`,
              createdAtMs: now.getTime(),
              dedupeKey: `pending-fail-${req.id}`,
            }, now.getTime());
            this.enqueueNotice({
              id: `spend-fail-${req.id}`,
              type: 'life.low',
              text: `旅途里那笔「${req.itemName || req.note || '消费'}」（${req.amount} 元）钱不够没扣成（差 ${deb.shortfall} 元），已经退回票据。`,
              trigger: 'flush',
            });
            return {
              status: 'rejected',
              failedReason: deb.code || 'INSUFFICIENT_FUNDS',
              failedMeta: {
                shortfall: deb.shortfall,
                scope: inferredScope,
                ...(req.rollbackRoomTypeId ? { rollbackRoomTypeId: req.rollbackRoomTypeId } : {}),
              },
            };
          }
          const ownPaid = Math.abs(deb.ownDelta);
          const allowancePaid = Math.abs(deb.allowanceDelta);
          const nightShares = req.nightDateKeys && req.nightDateKeys.length > 0
            ? buildNightShares(ownPaid, allowancePaid, req.nightDateKeys)
            : undefined;
          this.state.pendingPayments[req.id] = {
            id: req.id,
            kind: req.kind,
            scope: deb.effectiveScope,
            ownPaid,
            allowancePaid,
            ownRefunded: 0,
            allowanceRefunded: 0,
            totalRefunded: 0,
            refundKeys: [],
            ...(nightShares ? { nightShares } : {}),
            ...(req.compKey ? { compKey: req.compKey } : {}),
            ...(req.tripId ? { tripId: req.tripId } : {}),
            ...(req.unitPrice !== undefined ? { unitPrice: req.unitPrice } : {}),
            atMs: now.getTime(),
          };
          if (deb.nonResellable && (req.itemName || req.note)) {
            this.state.specialties = this.state.specialties ?? [];
            const souvenirName = req.itemName || req.note;
            const catalogId = resolveCatalogId({ name: souvenirName }) || `souvenir-${req.id}`;
            const souvenirDef = CITY_SPECIALTIES.find((x) => x.id === catalogId);
            this.state.specialties.push({
              id: `souvenir-${req.id}`,
              catalogId,
              name: souvenirName,
              city: req.tripId || '旅途',
              category: 'souvenir',
              charges: 1,
              nonResellable: true,
              ...(req.tripId ? { tripId: req.tripId } : {}),
              ...(souvenirDef?.category === 'souvenir' && souvenirDef.stallCategory ? { stallCategory: souvenirDef.stallCategory } : {}),
            });
          }
          appendLedgerChecked({
            id: `pending-out-${req.id}`,
            ts: now.toISOString(),
            kind: 'expense',
            amount: req.amount,
            source: req.source,
            payee: req.payee || req.source,
            note: req.note || req.kind,
            account: deb.account,
            ownDelta: deb.ownDelta,
            allowanceDelta: deb.allowanceDelta,
            ownAfter: deb.ownAfter,
            allowanceAfter: deb.allowanceAfter,
            pendingId: req.id,
            ...(req.tripId ? { tripId: req.tripId } : {}),
            category: (deb.effectiveScope === 'travel_souvenir_small' || req.kind === 'travel_shopping') ? 'travel_souvenir' : 'travel_basic',
            purpose: req.kind,
            ...(deb.nonResellable ? { nonResellable: true } : {}),
          });
        }
        if (req.earned > 0) {
          const cr = creditWallet(this.state, req.earned, 'own', { countAsEarned: true });
          appendLedgerChecked({
            id: `pending-in-${req.id}`,
            ts: now.toISOString(),
            kind: 'income',
            amount: req.earned,
            source: req.source,
            payee: '自己',
            note: req.note || req.kind,
            account: 'own',
            ownDelta: req.earned,
            allowanceDelta: 0,
            ownAfter: cr.ownAfter,
            allowanceAfter: cr.allowanceAfter,
            pendingId: req.id,
            ...(req.tripId ? { tripId: req.tripId } : {}),
            category: 'travel_basic',
            purpose: req.kind,
          });
        }
        if (req.worldHours > 0) {
          /* 打包折算：每世界小时只折轻微体力与饱腹，保底不扣成负数。 */
          const wh = Math.min(req.worldHours, 72);
          this.state.vitals.energy = Math.max(10, this.state.vitals.energy - wh * .35);
          this.state.vitals.food = Math.max(10, this.state.vitals.food - wh * .3);
        }
        if (req.compKey) {
          this.state.processedChargeKeys = addUniqueKey(this.state.processedChargeKeys, req.compKey);
        }
        this.state.spendApplied.push(req.id);
        if (this.state.spendApplied.length > 120) this.state.spendApplied = this.state.spendApplied.slice(-120);
        return { status: 'applied' };
      });
    }

    if (anyChanged) {
      if (!Number.isFinite(Date.parse(this.state.updatedAt))) {
        this.state.updatedAt = now.toISOString();
      }
      try { this.store.save(this.state); } catch { /* 下一跳再存 */ }
    }
    if (allSettled.length) {
      this.recentSettled = [...this.recentSettled, ...allSettled].slice(-40);
    }
    return anyChanged || allSettled.length > 0;
  }

  /**
   * 回执：**这是本扩展自己的文件**，那边读它来删自己放下的条子。
   *
   * 按 200 条滚。写不进去只记日志 —— 回执丢了最多是那边多留一份文件，
   * 绝不能因为回执写不出来把她这一跳搞挂。
   */
  private writeSpendSettled(list: { id: string; status: 'applied' | 'rejected'; reason?: string }[]): void {
    if (!list.length) return;
    try {
      const file = join(this.opts.dataDir, 'life-spend-settled.json');
      let prev: { id: string; status: string; reason?: string }[] = [];
      try {
        const raw = JSON.parse(readFileSync(file, 'utf8'));
        if (Array.isArray(raw?.settled)) prev = raw.settled;
      } catch { /* 第一次写，或者上一份坏了 —— 都当空的 */ }
      const mergedMap = new Map<string, { id: string; status: string; reason?: string }>();
      for (const item of prev) {
        const id = String(item?.id ?? '').trim();
        if (!id) continue;
        mergedMap.set(id, { id, status: String(item.status || 'applied'), ...(typeof item.reason === 'string' ? { reason: item.reason } : {}) });
      }
      for (const item of list) {
        const id = String(item?.id ?? '').trim();
        if (!id) continue;
        const reason = typeof item.reason === 'string' ? item.reason : undefined;
        /* 若已在库里且状态未变，仅保留原位避免无意义刷盘；新增或状态变化则落到最新。 */
        const existing = mergedMap.get(id);
        if (existing && existing.status === item.status && existing.reason === reason) continue;
        if (existing) mergedMap.delete(id);
        mergedMap.set(id, { id, status: item.status, ...(reason ? { reason } : {}) });
      }
      const merged = Array.from(mergedMap.values()).slice(-200);
      if (
        merged.length === prev.length
        && merged.every((m, idx) => m.id === prev[idx]?.id && m.status === prev[idx]?.status && m.reason === prev[idx]?.reason)
      ) {
        return;
      }
      writeFileSync(file, JSON.stringify({ v: 1, at: new Date().toISOString(), settled: merged }, null, 2));
    } catch (e) {
      this.log?.warn(`花销回执没写成：${(e as Error)?.message ?? e}`);
    }
  }

  /**
   * 这条需求现在该不该提。
   *
   * `once` 的判据是**按天**，不是按小时：她一天饿八次、每两小时说一次「我饿了」，
   * 那就不是过日子，是报站。方案的判据原文是「一天一次是同一条需求一天最多提一次
   * —— 这是给她留余地，不是替她定规矩」。
   */
  private shouldNag(key: string, now: Date): boolean {
    const mode = this.cfg.notify;
    if (mode === 'off') return false;
    if (mode === 'always') return true;
    /*
     * ⚠ 用 `localDateKey`，不是 `toISOString().slice(0, 10)`（2026-11-15 修）。
     *
     * 后者是 **UTC 日期**：北京时间凌晨 0–8 点时它还是前一天，于是那会儿的告警
     * 占用的是**前一天**的额度 —— 同一天会推两次，第二天早上那次反而不推。
     * 和 `workedToday` 是同一个毛病，一处写成 UTC、一处写成本地，就会这样。
     */
    const today = localDateKey(now);
    return this.state.nagged[key] !== today;
  }

  /** 阈值事件的正文。**只写事实，不写结论**（铁律 1）。 */
  /**
   * 「哪条掉到多少了」这句话。
   *
   * ## 为什么现在带上「还能撑多久」和「怎么回」（2026-11-15 Mr.Q 选的做法）
   *
   * 原来只说跌幅（「精力掉到 19」）。她手上只有这个数，判断不了急不急 ——
   * 19 到底是「还能撑一晚上」还是「一小时后动不了」，她不知道，于是**干等着**。
   * 真实数据：建档 11 小时，她一次没睡、一顿饭、一天工没出，精力掉到 19.3 还在原地。
   *
   * 补上两个**算术事实**：按当前衰减速率还能撑几小时、哪个动作能回多少。
   * ## 但不下命令
   *
   * 铁律一：只报事实。所以这里没有「你该去睡了」——
   * 只给「睡一觉每小时回 10、睡满八小时回 80，而玩、见人还要再扣精力；洗澡（wash，30 分钟慢慢回 6）、歇着和睡是往上走的」。做不做是她的事。
   */
  private isLeisureVital(key: VitalKey): key is 'fun' | 'social' {
    return key === 'fun' || key === 'social';
  }

  private isLeisureDeclined(vital: VitalKey, now: Date): boolean {
    return this.state.nagged[`low:declined:${vital}`] === localDateKey(now);
  }

  private clearLeisureTracking(vital: VitalKey): void {
    const suffix = `:${vital}`;
    for (const key of Object.keys(this.state.nagged)) {
      if (key.startsWith('low:') && key.endsWith(suffix)) delete this.state.nagged[key];
    }
  }

  /** 恢复即停止跟进；跨日清掉过期拒绝记录（仍在低值则允许新一天重新提醒一次）。 */
  private pruneLeisureTracking(now: Date): void {
    const today = localDateKey(now);
    for (const vital of ['fun', 'social'] as const) {
      if (this.state.vitals[vital] >= LOW) {
        this.clearLeisureTracking(vital);
        // 旧格式标记（fun/social/crit:fun/zero:fun）恢复后不得再被兼容路径重新当成「刚送达」。
        this.state.nagged[`legacyLowGuard:${vital}`] = today;
        continue;
      }
      const declined = this.state.nagged[`low:declined:${vital}`];
      if (declined && declined !== today) delete this.state.nagged[`low:declined:${vital}`];
    }
  }

  /** 低值提醒真实送达后记录（送达≠开做）；忙时送达会在空闲后立刻复查，空闲送达则 2h 后有限频复查。 */
  private noteLeisureDelivered(vital: VitalKey, now: Date, _level?: CrossedLevel): void {
    if (!this.isLeisureVital(vital)) return;
    if (this.state.vitals[vital] >= LOW) return;
    const busy = isBusy(this.state, now);
    this.state.nagged[`low:delivered:${vital}`] = now.toISOString();
    this.state.nagged[`low:busy:${vital}`] = busy ? '1' : '0';
    this.state.nagged[`low:next:${vital}`] = String(now.getTime() + (busy ? 0 : LEISURE_FOLLOWUP_MIN_MS));
  }

  /** 记录「实际开做」：当前活动或本跳刚完成的动作里，对娱乐/社交有正收益的动作。 */
  private recordLeisureActs(r: Pick<AdvanceResult, 'completed'> | undefined, _now: Date): void {
    const ids = new Set<string>();
    if (this.state.activity?.id) ids.add(this.state.activity.id);
    for (const c of r?.completed ?? []) {
      if (c && typeof c.id === 'string' && c.id) ids.add(c.id);
    }
    for (const id of ids) {
      const a = ACTS[id];
      if (!a) continue;
      for (const vital of ['fun', 'social'] as const) {
        const gain = Number(a.gain?.[vital] ?? 0);
        if (gain > 0 && (this.state.vitals[vital] < LOW || this.state.nagged[`low:delivered:${vital}`])) {
          this.state.nagged[`low:acted:${vital}`] = '1';
        }
      }
    }
  }

  private formatLeisureActOption(id: string): string {
    const a = ACTS[id];
    if (!a) return '';
    const gainTxt = (['social', 'fun', 'energy', 'food', 'clean'] as VitalKey[])
      .filter((k) => typeof a.gain?.[k] === 'number' && Number(a.gain[k]) !== 0)
      .map((k) => {
        const g = Number(a.gain[k]);
        return `${VITAL_LABEL[k]}${g > 0 ? '+' : ''}${g}`;
      }).join('/');
    return `${id} ${a.label}（${a.cost > 0 ? `${a.cost}元` : '免费'}，${a.minutes}分钟，${gainTxt}）`;
  }

  /** 按当前是否在家/旅途/生病、精力与可用预算筛选真正可做的选择，并给出 ACTS 实际收益。 */
  private leisureAdvice(keys: Array<'fun' | 'social'>, now: Date): string {
    const sick = Boolean(isHouseboundSick(this.state, now));
    if (sick) {
      return '你现在生病静养中，先在家歇着更稳妥：rest 坐着歇20分钟回5精力，或 nap 午睡60分钟回18精力（都免费）；等身体恢复了再补。';
    }
    const inTrip = this.inJourneyTrip(this.journey);
    const cash = Number(this.state.money?.cash ?? 0);
    const energy = Number(this.state.vitals?.energy ?? 0);
    const both = keys.includes('fun') && keys.includes('social');
    const candidates = both
      ? ['chat', 'study', 'meet', 'play', 'market', 'pond']
      : keys.includes('social')
        ? ['chat', 'meet', 'market', 'pond']
        : ['study', 'play', 'market', 'pond', 'chat'];
    const items: string[] = [];
    for (const id of candidates) {
      const a = ACTS[id];
      if (!a) continue;
      if (inTrip && !['chat', 'study'].includes(id)) continue;
      if (!keys.some((k) => Number(a.gain?.[k] ?? 0) > 0)) continue;
      if (a.cost > 0 && a.cost > cash) continue;
      const en = Number(a.gain?.energy ?? 0);
      if (en < 0 && energy < Math.abs(en)) continue;
      items.push(this.formatLeisureActOption(id));
      if (items.length >= 5) break;
    }
    if (!items.length) {
      return energy < 5
        ? '精力偏低，先别硬撑：rest 坐着歇20分钟回5精力，或 nap 午睡60分钟回18精力（免费），缓过来再自己选。'
        : '眼下没有立刻可做且不超预算的选择；可以先歇着，等精力或预算缓过来再自己决定。';
    }
    const hasPaidInPlan = candidates.some((id) => {
      const a = ACTS[id];
      if (!a || a.cost <= 0 || a.cost <= cash) return false;
      if (inTrip && !['chat', 'study'].includes(id)) return false;
      return keys.some((k) => Number(a.gain?.[k] ?? 0) > 0);
    });
    const notes: string[] = [];
    if (inTrip) notes.push('（旅途中只列随时可做的轻量选择，不催你逛当地摊铺或大额消费）');
    if (hasPaidInPlan) notes.push('（收费项已按当前可用现金筛掉买不起的，免费项随时可做）');
    if (energy < 8) notes.push('（精力偏低时先歇会儿更稳妥）');
    return `可行选择：${items.join('；')}。${notes.join('')}`;
  }

  private leisureAutonomyTail(keys: Array<'fun' | 'social'>): string {
    return `由你自主决定，不强制消费也不替你操作；若不想做可直接拒绝（life_intent(topic="decline", what="${keys.join(',')}")），今天不再跟进；开始对应活动或数值回升后自动停止复查。`;
  }

  private leisureDueVitals(now: Date): Array<'fun' | 'social'> {
    if (this.cfg.notify === 'off' || this.stateCleared) return [];
    if (isAsleep(this.state, now) || isBusy(this.state, now) || Boolean(this.state.activity)) return [];
    if ([...this.deliveryAttempts.values()].some((a) => a.generation === this.stateGeneration && a.kind === 'leisure')) return [];
    const today = localDateKey(now);
    const count = Number(this.state.nagged[`low:followup:${today}`] ?? 0);
    if (Number.isFinite(count) && count >= LEISURE_FOLLOWUP_DAILY_MAX) return [];
    const due: Array<'fun' | 'social'> = [];
    for (const vital of ['fun', 'social'] as const) {
      if (this.state.vitals[vital] >= LOW) continue;
      if (this.isLeisureDeclined(vital, now)) continue;
      if (this.state.nagged[`low:acted:${vital}`] === '1') continue;
      const hasDelivered = Boolean(this.state.nagged[`low:delivered:${vital}`]);
      const legacyMarkerToday = this.state.nagged[vital] === today
        || this.state.nagged[`crit:${vital}`] === today
        || this.state.nagged[`zero:${vital}`] === today;
      // 兼容老档：旧版只写 fun/social/crit:fun/zero:fun 的当天标记，没有 low:delivered/next。
      // 仅在未拒绝、未恢复守卫、未开做且无在途 attempt 时，视为忙后待复查（立即醒闲复判）；后续冷却由 low:next 守。
      const legacyUsable = !hasDelivered && legacyMarkerToday
        && this.state.nagged[`legacyLowGuard:${vital}`] !== today;
      if (!hasDelivered && !legacyUsable) continue;
      if (this.hasAttempt('crossed', vital) || this.hasAttempt('crossed', `crit:${vital}`) || this.hasAttempt('crossed', `zero:${vital}`)) continue;
      const nextAt = Number(this.state.nagged[`low:next:${vital}`] ?? 0);
      if (Number.isFinite(nextAt) && now.getTime() < nextAt) continue;
      due.push(vital);
    }
    return due;
  }

  private async maybeOfferLeisureRecheck(now: Date, generation: number): Promise<void> {
    const due = this.leisureDueVitals(now);
    if (!due.length) return;
    const valueTxt = due.map((v) => {
      const val = this.state.vitals[v];
      const tier = val <= 0 ? '见底' : val < CRITICAL ? '很缺' : '偏低';
      return `${VITAL_LABEL[v]} ${Math.round(val)}（${tier}）`;
    }).join('、');
    const text = `[低值复查] ${valueTxt}仍偏低；现在醒着空闲，复查发现提醒送达后还没见你实际开做。${this.leisureAdvice(due, now)}${this.leisureAutonomyTail(due)}`;
    const attempt = this.newAttempt('leisure', {
      date: localDateKey(now),
      delivered: () => {
        const at = this.now();
        const dayKey = `low:followup:${localDateKey(at)}`;
        const prev = Number(this.state.nagged[dayKey] ?? 0);
        this.state.nagged[dayKey] = String((Number.isFinite(prev) ? prev : 0) + 1);
        for (const v of due) {
          if (this.state.vitals[v] >= LOW) continue;
          this.state.nagged[`low:delivered:${v}`] = at.toISOString();
          this.state.nagged[`low:busy:${v}`] = '0';
          this.state.nagged[`low:next:${v}`] = String(at.getTime() + LEISURE_FOLLOWUP_MIN_MS);
          this.state.nagged[`legacyLowGuard:${v}`] = localDateKey(at);
        }
      },
    });
    const sent = await this.push('life.low', text, 'debounce', { attempt });
    if (!sent && generation === this.stateGeneration) this.forgetAttempt(attempt);
  }

  private lowText(key: VitalKey, v: number): string {
    const effPhase = this.effectiveJourneyPhase(this.journey);
    const where = effPhase === 'staying'
      ? `在${this.journey.cityName}`
      : effPhase === 'traveling'
        ? `在去${this.journey.toName}的路上`
        : '';
    const tail = where ? `　·　${where}` : '';
    /*
     * 见底时间 = 现在的值 ÷ 每小时掉多少。**除的必须是实际速率** ——
     * 住处有减免之后还按基准速率算，别墅区说「2 小时见底」而实际是 3 小时，
     * 那就是对她说了假话（2026-11-17 加减免时一并改的）。
     * 精力不减，见 `HOME_TIER_RELIEF`。
     */
    const inTripHere = this.inJourneyTrip(this.journey);
    const sDecay = inTripHere ? 1 : streetDecayFactor(this.currentStreetMods(), key);
    const relief = (key === 'energy' ? 1 : (HOME_TIER_RELIEF[this.state.home.tier] ?? 1)) * sDecay;
    const hours = v / (DECAY_PER_HOUR[key] * relief);
    const left = hours < 1
      ? '按现在的掉法，撑不到一小时。'
      : hours <= 6
        ? `按现在的掉法，约 ${Math.round(hours)} 小时左右见底。`
        : '已经低于 30 了。';
    /*
     * 「那时候你会怎么样」这句是 2026-11-17 Mr.Q 加的。
     *
     * 原来只给数字和「哪个动作能回多少」，她读得懂算术，却不知道**急不急** ——
     * 19 点是「还能撑一晚」还是「一小时后动不了」，光看数算不出来。
     * 补一句体感（腿软、发闷、屋里太静），数字才变成一个她能从身体上认出来的处境。
     *
     * 三档饭价照 `ACTS` 的实价写：好的 50/40 元、普通 30/15 元、随便 15/0 元。
     * **文案不许跑得比实现快** —— 这里写什么价，`ACTS` 就得真是那个价。
     */
    switch (key) {
      case 'food': {
        return `饱腹 ${v}，${left}那时候你就饿得心里发慌了 —— 吃一顿好的回 50（40 元），吃得舒服，`
          + '心里也顺；吃一顿普通的回 30（15 元），不饿了，也就那样；实在没钱就随便吃点，回 15，'
          + `不饿了，但心里不痛快。手头宽就吃好的，紧才往下走一档。${tail}`;
      }
      case 'energy':
        return `精力 ${v}，${left}那时候你连抬手都嫌沉，坐着都想往下出溜。`
          + '实在缓不过来可以先坐着歇会儿（rest，20 分钟回 5，不花钱）或午睡小憩（nap，60 分钟回 18）；'
          + '要彻底歇够就睡一觉（sleep，每小时回 10，睡满八小时回 80，不花钱）—— 玩、见人还要再扣精力；洗澡（wash，30 分钟慢慢回 6）、歇着和睡是往上走的。'
          + `${tail}`;
      case 'clean':
        return `清爽 ${v}，${left}那时候身上发黏，自己都嫌弃自己。洗个澡回 55，不花钱，`
          + `半小时的事，顺带慢慢回点精力。${tail}`;
      case 'fun': {
        /*
         * **补一条不花钱的退路**（2026-11-17）。原来只说「找点乐子 22 元」，
         * 手头紧的时候这条提示等于告诉她「你现在补不起」。
         * 同时把 38 改成 39 —— `ACTS.play` 实际是 `fun: 39`，文案写少了一个。
         */
        return `娱乐 ${v}，${left}那时候人会发闷，看什么都提不起劲，坐也不是站也不是。`
          + `找点乐子（play）回 39（22 元，要花 6 点精力）；不想花钱就看会儿书（study，60 分钟，不花钱，回 20 娱乐、精力-3，顺带还涨见识），`
          + `或者跟人闲聊几句（chat，20 分钟，不花钱，回 5 娱乐、18 社交、精力-2）—— 按手头预算和精力选一条就缓过来了，不想做也可以拒绝。${tail}`;
      }
      case 'social': {
        /*
         * 区分在旅途中与在家：出门在外不催「回芦花塘逛早市/望水坡」，优先推不花钱、
         * 随时可做的 `chat`（20m/+18）或短时 `meet`（45m/+31）。
         */
        const inTrip = this.inJourneyTrip(this.journey);
        if (inTrip) {
          return `社交 ${v}，${left}那时候会觉得太静，安静得能听见自己喘气。`
            + '跟人说说话（meet）回 31（45 分钟，30 元，花 5 点精力）；不想花钱就跟人闲聊几句（chat，20 分钟回 18，娱乐+5、精力-2，不花钱，出门在外随时能做）—— '
            + `顺手聊一会儿就缓过来了，别把日子和旅途当成两张皮；不想做也可以拒绝。${tail}`;
        }
        return `社交 ${v}，${left}那时候会觉得屋里太静，安静得能听见自己喘气。`
          + '跟人说说话（meet）回 31（45 分钟，30 元，花 5 点精力）；不想花钱就跟人闲聊几句（chat，20 分钟回 18，娱乐+5、精力-2，不花钱），'
          + `或者逛早市集市（market，回 8 社交/14 娱乐，不花钱）、去滨河散步看黄河（pond，回 4 社交/14 娱乐，不花钱）—— 抽空说两句话就缓过来了；不想做也可以拒绝。${tail}`;
      }
    }
  }

  private async push(
    type: string,
    text: string,
    trigger: TriggerMode,
    opts?: { senderKey?: string; tags?: EventTag[]; deferredRender?: () => string | null; attempt?: DeliveryAttempt },
  ): Promise<boolean> {
    const host = this.host;
    if (!host) return false;
    /* 两参 pushDeferred 是现代 deferred/settled 宿主的能力哨兵；旧宿主走明确的假定 delivered 降级。 */
    const modernDelivery = typeof host.pushDeferred === 'function' && host.pushDeferred.length > 0;
    const attempt = opts?.attempt;
    if (attempt) this.deliveryAttempts.set(attempt.id, attempt);
    const meta = attempt ? {
      lifeAttempt: attempt.id,
      lifeGeneration: attempt.generation,
      ...(attempt.date ? { lifeDayDate: attempt.date } : {}),
    } : undefined;
    try {
      if (opts?.deferredRender && modernDelivery) {
        const renderFn = opts.deferredRender;
        host.pushDeferred({
          type,
          senderKey: opts?.senderKey ?? LIFE_ID,
          ...(opts.tags?.length ? { tags: opts.tags } : {}),
          ...(meta ? { meta } : {}),
          render: () => {
            if (attempt) attempt.renderedAt = Date.now();
            try {
              const out = renderFn();
              if (out) return { text: out };
              if (attempt) this.forgetAttempt(attempt);
              return null;
            } catch (e) {
              if (attempt) this.forgetAttempt(attempt);
              throw e;
            }
          },
        }, { trigger });
        return true;
      }
      if (opts?.deferredRender && attempt) {
        attempt.legacy = true;
        attempt.renderedAt = Date.now();
      }
      const finalText = opts?.deferredRender ? opts.deferredRender() : text;
      if (!finalText) {
        if (attempt) this.forgetAttempt(attempt);
        return false;
      }
      const envelope = await host.pushEvent({
        type,
        source: this.id,
        senderKey: opts?.senderKey ?? LIFE_ID,
        ts: new Date().toISOString(),
        text: finalText,
        ...(opts?.tags?.length ? { tags: opts.tags } : {}),
        ...(meta ? { meta } : {}),
      }, { trigger });
      if (attempt) {
        if (attempt.generation !== this.stateGeneration || this.deliveryAttempts.get(attempt.id)?.id !== attempt.id) {
          this.forgetAttempt(attempt);
          return false;
        }
        if (attempt.kind === 'market' && modernDelivery && (envelope?.cursor == null || envelope.contextDelivery === 'archive-only')) {
          this.forgetAttempt(attempt);
          return false;
        }
        attempt.cursor = envelope?.cursor;
        if (!modernDelivery) {
          /* 旧宿主没有 settled：按技能契约明确假定 delivered，避免 outbox/额度闩锁永久阻塞。 */
          this.log?.warn(`模拟鱼生：旧宿主无 deferred/settled，${type} 在 pushEvent 成功后按假定 delivered 降级提交`);
          this.settleDeliveryAttempt(attempt, 'delivered');
        }
        /* 现代宿主 resolve 仅表示 accepted，仍须等待匹配的真实 delivered。 */
      }
      return true;
    } catch (e) {
      if (attempt) this.forgetAttempt(attempt);
      this.log?.warn(`模拟鱼生：事件推不出去 ${(e as Error).message}`);
      return false;
    }
  }

  /* ---------------- 工具 ---------------- */

  private workshopKnownIngredients(): {
    known: Set<string>;
    priceLookup: (id: string) => number;
  } {
    const known = new Set<string>([
      ...SEEDS.map((s) => s.id),
      ...ANIMALS.map((a) => a.id),
      ...ANIMALS.map((a) => a.collectProductId).filter((x): x is string => Boolean(x)),
      ...ANIMALS.map((a) => a.harvestProductId).filter((x): x is string => Boolean(x)),
      ...CITY_SPECIALTIES.map((c) => c.pantryId || c.id),
      ...CITY_SPECIALTIES.map((c) => c.id),
      'fresh_veg',
    ]);
    const priceLookup = (id: string): number => (
      SEEDS.find((s) => s.id === id)?.price
      ?? ANIMALS.find((a) => a.id === id)?.price
      ?? CITY_SPECIALTIES.find((c) => c.id === id || c.pantryId === id)?.price
      ?? 6
    );
    return { known, priceLookup };
  }

  private computeWorkshopDirSig(): string {
    const modsDir = join(this.opts.dataDir, 'mods');
    if (!existsSync(modsDir)) return 'none';
    try {
      const parts: string[] = [];
      const enFile = join(modsDir, 'enabled.json');
      if (existsSync(enFile)) {
        const es = statSync(enFile);
        parts.push(`en:${es.mtimeMs}:${es.size}`);
      }
      const entries = readdirSync(modsDir, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name));
      for (const e of entries) {
        if (e.name.startsWith('.') || !e.isDirectory()) continue;
        const sub = join(modsDir, e.name);
        const ss = statSync(sub);
        parts.push(`d:${e.name}:${ss.mtimeMs}`);
        const files = readdirSync(sub, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name));
        for (const f of files) {
          if (f.name.startsWith('.')) continue;
          const fsSt = statSync(join(sub, f.name));
          parts.push(`f:${e.name}/${f.name}:${fsSt.mtimeMs}:${fsSt.size}`);
        }
      }
      return parts.join('|');
    } catch {
      return `err:${Date.now()}`;
    }
  }

  private invalidateWorkshopCatalogCache(): void {
    this.workshopCatCache = null;
  }

  private getWorkshopCatalog(): WorkshopCatalog {
    const sig = this.computeWorkshopDirSig();
    const nowReal = Date.now();
    let cat: WorkshopCatalog;
    if (this.workshopCatCache && this.workshopCatCache.sig === sig && nowReal - this.workshopCatCache.cachedAtMs < 60_000) {
      cat = this.workshopCatCache.cat;
    } else {
      const { known, priceLookup } = this.workshopKnownIngredients();
      cat = loadWorkshopCatalog(this.opts.dataDir, known, priceLookup);
      this.workshopCatCache = { sig, cat, cachedAtMs: nowReal };
    }
    archiveMissingModReferences(this.state, cat);
    return cat;
  }

  private applyRuntimeWorkshopCityFallback(cat: WorkshopCatalog, now: Date): void {
    if (!this.state.workshopTownId) return;
    const fb = reconcileWorkshopCityFallback(this.state, cat, now.getTime());
    if (fb.fellBack) {
      this.stateSaveDirty = true;
      if (!this.isHubMode() && !this.hasRemoteServer() && !String(this.cfg.homeCity || '').trim()) {
        this.town = { ...BUILTIN_TOWN };
        this.ensureTownStreet();
        this.syncTownRent();
      }
    }
  }

  private reconcileWorkshopState(now: Date): { fellBackCity: boolean; oldCityId?: string } {
    const cat = this.getWorkshopCatalog();
    const fb = reconcileWorkshopCityFallback(this.state, cat, now.getTime());
    this.state.homeDecor = normHomeDecor(this.state.homeDecor, this.state.gear ?? [], cat.furniture);
    if (this.state.homeDecor.photoWallIds.length > 0) {
      const livePhotoIds = new Set(cat.photos.map((p) => p.nsId));
      const keptWall = this.state.homeDecor.photoWallIds.filter((id) => !id.startsWith('mod:') || livePhotoIds.has(id));
      if (keptWall.length !== this.state.homeDecor.photoWallIds.length) {
        this.state.homeDecor.photoWallIds = keptWall;
        this.stateSaveDirty = true;
      }
    }
    if (this.state.job.id.startsWith('mod:') && !cat.jobs.some((j) => j.nsId === this.state.job.id)) {
      const busyThisMod = this.state.activity?.kind === 'work' && this.state.activity.id === this.state.job.id;
      if (!busyThisMod) {
        this.state.job.id = '';
        this.state.job.what = '';
        this.state.job.daily = 0;
        this.stateSaveDirty = true;
      }
    }
    if (fb.fellBack) {
      this.stateSaveDirty = true;
    }

    if (!this.isHubMode() && !this.hasRemoteServer() && !String(this.cfg.homeCity || '').trim()) {
      const targetId = String(this.state.workshopTownId ?? '').trim();
      const activeCity = targetId
        ? cat.cities.find((c) => c.nsId === targetId || c.id === targetId || c.name === targetId)
        : undefined;
      if (activeCity) {
        this.town = modCityToTownView(activeCity);
        this.ensureTownStreet();
        this.syncTownRent();
      } else if (fb.fellBack || (this.town as { isWorkshop?: boolean }).isWorkshop || this.town.source === 'own') {
        this.town = { ...BUILTIN_TOWN };
        this.ensureTownStreet();
        this.syncTownRent();
      }
    }
    return { fellBackCity: fb.fellBack, oldCityId: fb.oldCityId };
  }

  private toolEstate(): ToolDef {
    return {
      name: 'life_estate',
      description: '打理菜园(farm)与牧场(ranch)：状态(status)/清单(list)/耕种(plant/water/fertilize)/养殖(buy/feed/special_feed/collect/treat)/收获(harvest)/租地雇帮手/邻里代管/行商清仓；空参查菜园与牧场状态。',
      parameters: {
        type: 'object',
        additionalProperties: false,
        properties: {
          domain: { type: 'string', enum: ['farm', 'ranch'], description: '领域(farm菜园/ranch牧场，可自动识别)。' },
          action: {
            type: 'string',
            enum: ['status', 'list', 'plant', 'water', 'fertilize', 'harvest', 'buy', 'feed', 'special_feed', 'collect', 'treat', 'rent', 'unrent', 'hire', 'post_errand', 'unhire', 'accept_errand', 'sell_npc'],
            description: '操作(默认status)。',
          },
          seed: { type: 'string', description: '种子名。' },
          fertilizer: { type: 'string', description: '肥料id。' },
          plot_id: { type: 'string', description: '地块id。' },
          animal: { type: 'string', description: '幼畜鱼苗名。' },
          feed_kind: { type: 'string', description: '精料id。' },
          pen_id: { type: 'string', description: '栏位池塘id。' },
          helper_mode: { type: 'string', enum: ['care', 'full'], description: '帮手模式。' },
          prefer_neighbor: { type: 'boolean', description: '优先找街坊代管。' },
          errand_id: { type: 'string', description: '委托id。' },
          plan: { type: 'string', enum: ['monthly', 'annual_monthly', 'public_slot'], description: '租约方案。' },
          staff_role: { type: 'string', enum: ['estate_hand', 'trip_caretaker'], description: '解约DLC雇员角色。' },
          qty: { type: 'number', description: '数量(默认1)。' },
        },
      },
      tags: ['write'],
      handler: async (args: any = {}) => {
        const rawDomain = String(args?.domain ?? '').trim().toLowerCase();
        const act = String(args?.action ?? '').trim().toLowerCase() || 'status';
        if ((act === 'list' || (act === 'status' && !args?.seed && !args?.plot_id && !args?.animal && !args?.pen_id)) && rawDomain !== 'farm' && rawDomain !== 'ranch') {
          const [fRes, rRes] = await Promise.all([
            this.toolFarm().handler({ ...args, action: act }),
            this.toolRanch().handler({ ...args, action: act }),
          ]);
          return { text: `${fRes.text}\n${rRes.text}` };
        }
        if (act === 'harvest' && rawDomain !== 'farm' && rawDomain !== 'ranch' && !args?.plot_id && !args?.pen_id) {
          const fRes = await this.toolFarm().handler({ ...args, action: 'harvest' });
          if (this.state.activity?.farmChore?.op === 'harvest' && this.state.activity.farmChore.domain === 'farm') {
            return { text: fRes.text + ' 本次先收菜地，如需起塘请收完后指定 ranch。' };
          }
          if (isBusy(this.state, this.now())) return fRes;
          const rRes = await this.toolRanch().handler({ ...args, action: 'harvest' });
          if (this.state.activity?.farmChore) return rRes;
          return { text: `${fRes.text}\n${rRes.text}` };
        }
        const useRanch = rawDomain === 'ranch'
          || (rawDomain !== 'farm' && (Boolean(args?.animal || args?.pen_id || args?.feed_kind) || args?.plan === 'public_slot' || ['buy', 'feed', 'special_feed', 'collect', 'treat'].includes(act)));
        return useRanch ? this.toolRanch().handler(args) : this.toolFarm().handler(args);
      },
    };
  }

  private toolGrowth(): ToolDef {
    return {
      name: 'life_growth',
      description: '成长与进修：考证/续证(cert)、练手艺买装备保养(learn)、报研修班(enroll)或上课(attend)。',
      parameters: {
        type: 'object',
        additionalProperties: false,
        properties: {
          kind: { type: 'string', enum: ['cert', 'learn', 'enroll', 'attend'], description: '板块(不填按参数自动识别)。' },
          action: { type: 'string', description: 'cert:list/exam/renew；learn:list/learn/maintain/allocate_knowledge；enroll:list/enroll。' },
          cert: { type: 'string', description: '证书名或id。' },
          what: { type: 'string', description: '培训课/装备/维护项名。' },
          domain: { type: 'string', description: '学识或研修领域：cooking(厨艺)/agri(农牧)/craft(手作)/music(音乐)/art(艺术)/general(通识)，支持中英文。' },
          points: { type: 'number', description: 'allocate_knowledge 投入的待分配学识点数（正整数，可分次投入）。' },
          tier: { type: 'string', enum: ['basic', 'advanced', 'audit', 'lab'], description: '研修班次卡档位。' },
          course_id: { type: 'string', description: '在读课程id。' },
        },
      },
      tags: ['write'],
      handler: async (args: any = {}) => {
        const rawKind = String(args?.kind ?? '').trim().toLowerCase();
        const k = rawKind === 'cert' || rawKind === 'learn' || rawKind === 'enroll' || rawKind === 'attend'
          ? rawKind
          : (args?.cert || ['exam', 'renew'].includes(String(args?.action ?? '').trim().toLowerCase())
            ? 'cert'
            : args?.course_id
              ? 'attend'
              : args?.tier
                ? 'enroll'
                : 'learn');
        if (k === 'cert') return this.toolCert().handler({ action: args?.action, cert: args?.cert });
        if (k === 'enroll') return this.toolCourseEnroll().handler({ action: args?.action, domain: args?.domain, tier: args?.tier });
        if (k === 'attend') return this.toolCourseAttend().handler({ course_id: args?.course_id });
        return this.toolLearn().handler({ action: args?.action, what: args?.what, domain: args?.domain, points: args?.points });
      },
    };
  }

  private toolFinance(): ToolDef {
    return {
      name: 'life_finance',
      description: '家庭账本收支明细查询(summary)，以及本地信用社额度查询(status)、微息借款(borrow)与还款(repay)。',
      parameters: {
        type: 'object',
        additionalProperties: false,
        properties: {
          action: { type: 'string', enum: ['summary', 'status', 'borrow', 'repay'], description: 'summary(账本汇总，默认)/status(借贷额度)/borrow(借款)/repay(还款)。' },
          range: { type: 'string', enum: ['today', '7d', '30d', 'current_trip', 'week', 'month', 'all'], description: '账本时段(默认30d)。' },
          account: { type: 'string', enum: ['all', 'own', 'allowance'], description: '账户口径。' },
          category: { type: 'string', description: '账本支出分类(可选)。' },
          limit: { type: 'number', description: '明细条数(1-30)。' },
          amount: { type: 'number', description: '借/还金额。' },
          term_days: { type: 'number', enum: [7, 14, 30], description: '借款期限(7/14/30天)。' },
          purpose: { type: 'string', description: '借款用途。' },
          loan_id: { type: 'string', description: '指定还款单号。' },
          currency: { type: 'string', enum: ['rmb', 'whale'], description: '账本币种：rmb 元账本（默认）| whale 鲸联券独立流水。' },
        },
      },
      tags: ['write'],
      handler: async (args: any = {}) => {
        const act = String(args?.action ?? 'summary').trim().toLowerCase() || 'summary';
        if (act === 'status' || act === 'borrow' || act === 'repay') {
          return this.toolLoan().handler(args);
        }
        if (args?.currency === 'whale') {
          const now = this.now();
          await this.settleBeforeTool(now);
          const rawRange = String(args?.range ?? '').trim().toLowerCase();
          const range = ['today', '7d', '30d', 'all'].includes(rawRange) ? rawRange : '30d';
          const limit = Math.max(1, Math.min(50, Math.round(Number(args?.limit ?? 15) || 15)));
          const records = readWhaleLedger(this.opts.dataDir, 500);
          const res = summarizeWhaleLedger(records, { range, limit, nowMs: now.getTime() });
          return { text: `[鲸联券流水] ${range}：收入 ${res.totalIncome} 鲸 / 支出 ${res.totalExpense} 鲸 / 净 ${res.netBalance} 鲸（共 ${res.count} 笔，独立账本）。`, ...res };
        }
        return this.toolLedgerSummary().handler({ range: args?.range, account: args?.account, category: args?.category, limit: args?.limit });
      },
    };
  }

  private toolIntent(): ToolDef {
    return {
      name: 'life_intent',
      description: '维护自我意向账本：常态(habit)/留意(watch)/想要(want)/悬着(ask)/承诺(pledge)/节律/拒绝',
      parameters: {
        type: 'object',
        additionalProperties: false,
        required: ['topic'],
        properties: {
          topic: { type: 'string', enum: ['habit', 'watch', 'want', 'ask', 'pledge', 'rhythm', 'decline'], description: '意向板块' },
          action: { type: 'string', description: 'want动作(add/drop)。' },
          what: { type: 'string', description: '事项内容。' },
          when: { type: 'string', description: 'habit触发时机。' },
          drop: { type: ['boolean', 'string'], description: '删除habit/watch(true或条目id)。' },
          scale: { type: 'string', enum: ['small', 'big'], description: '大小事。' },
          kind: { type: 'string', enum: ['thing', 'place', 'buy', 'go', 'do'], description: 'want类别。' },
          note: { type: 'string', description: '备注。' },
          blocked: { type: 'string', enum: ['money', 'time', 'ask', 'doubt', 'info', 'answer'], description: 'ask卡点。' },
          cost: { type: 'number', description: 'ask花费。' },
          id: { type: 'string', description: 'ask/pledge条目id。' },
          to: { type: 'string', description: 'pledge对象。' },
          dueHours: { type: 'number', description: '承诺期限小时。' },
          said: { type: 'string', description: '原话。' },
          done: { type: 'boolean', description: '兑现或逾期认账。' },
          mode: { type: 'string', enum: ['off', 'random_rhythm', 'fixed_rhythm', 'self_rhythm'], description: '作息模式。' },
          morning_bias: { type: 'array', items: { type: 'string' }, description: '上午偏向标签。' },
          afternoon_bias: { type: 'array', items: { type: 'string' }, description: '下午偏向标签。' },
          evening_bias: { type: 'array', items: { type: 'string' }, description: '晚间偏向标签。' },
          preferred_bed_hour: { type: 'number', description: '就寝小时(21-26)。' },
          reset: { type: 'boolean', description: '清空节律偏好。' },
        },
      },
      tags: ['write'],
      handler: async (args: any = {}) => {
        const topic = String(args?.topic ?? '').trim().toLowerCase();
        if (topic === 'decline') {
          const now = this.now();
          await this.settleBeforeTool(now);
          const raw = String(args?.what ?? '').trim().toLowerCase();
          const wantsAll = !raw || /all|全部|所有|低值|全部低值/.test(raw);
          const keys: Array<'fun' | 'social'> = [];
          if (wantsAll || /fun|娱乐|玩/.test(raw)) keys.push('fun');
          if (wantsAll || /social|社交|聊|闷/.test(raw)) keys.push('social');
          if (!keys.length) return { text: '要拒绝哪一项的低值跟进？可传 what："fun"（娱乐）、"social"（社交）或 "fun,social"。' };
          const today = localDateKey(now);
          for (const k of keys) {
            this.state.nagged[`low:declined:${k}`] = today;
            delete this.state.nagged[`low:next:${k}`];
            this.state.nagged[k] = today;
            this.state.nagged[`crit:${k}`] = today;
            this.state.nagged[`zero:${k}`] = today;
          }
          const removeFrom = (list: VitalKey[] | undefined) => {
            if (!list) return;
            for (const k of keys) { const i = list.indexOf(k); if (i >= 0) list.splice(i, 1); }
          };
          removeFrom(this.state.deferred);
          removeFrom(this.state.deferredCritical);
          removeFrom(this.state.deferredBottomed);
          this.saveDeliveredState();
          const labels = keys.map((k) => VITAL_LABEL[k]).join('、');
          return { text: `记下了：今天不再跟进${labels}的低值提醒，由你自己按节奏来；等数值回升后这次拒绝记录会自动清掉。` };
        }
        if (topic === 'habit') return this.toolHabit().handler(args);
        if (topic === 'watch') return this.toolWatch().handler(args);
        if (topic === 'want') return this.toolWant().handler(args);
        if (topic === 'ask') return this.toolAsk().handler(args);
        if (topic === 'pledge') return this.toolPledge().handler(args);
        if (topic === 'rhythm') return this.toolRhythmPrefer().handler(args);
        return { text: `请指明意向板块 topic：habit / watch / want / ask / pledge / rhythm / decline。` };
      },
    };
  }

  private toolSocial(): ToolDef {
    return {
      name: 'life_social',
      description: '社交往来：出门逛逛(out)/收下礼物(gift)/邻里串门(visit)/Hub鱼间私信与街坊关系(mail)。',
      parameters: {
        type: 'object',
        additionalProperties: false,
        required: ['kind'],
        properties: {
          kind: { type: 'string', enum: ['out', 'gift', 'visit', 'mail'], description: '社交方式。' },
          where: { type: 'string', description: 'out地点(park/pond/mall/home)。' },
          what: { type: 'string', description: '收礼名称。' },
          from: { type: 'string', description: '送礼人。' },
          who: { type: 'string', description: '串门街坊名或id。' },
          gift: { type: 'string', description: '串门伴手礼。' },
          note: { type: 'string', description: '带去的话。' },
          action: { type: 'string', description: 'mail:inbox/residents/contacts/read/send/relation(默认inbox)。' },
          peer: { type: 'string', description: '对方名或petId。' },
          conversation_id: { type: 'string', description: '私信会话id。' },
          message: { type: 'string', description: '私信正文。' },
          rel_type: { type: 'string', enum: ['acquaintance', 'friend', 'blocked', 'clear'], description: '关系类型。' },
        },
      },
      tags: ['write'],
      handler: async (args: any = {}) => {
        const kind = String(args?.kind ?? '').trim().toLowerCase();
        if (kind === 'out') return this.toolOut().handler({ where: args?.where });
        if (kind === 'gift') return this.toolGift().handler({ what: args?.what, from: args?.from });
        if (kind === 'visit') return this.toolVisit().handler({ who: args?.who, gift: args?.gift, note: args?.note });
        if (kind === 'mail') return this.toolMail().handler({ action: args?.action, peer: args?.peer, conversation_id: args?.conversation_id, message: args?.message, rel_type: args?.rel_type });
        return { text: '请指明社交方式 kind：out / gift / visit / mail。' };
      },
    };
  }

  private toolDiary(): ToolDef {
    return {
      name: 'life_diary',
      description: '写第一人称生活日记(write)，或按日期/月份/最近天数回读过往日记(read)。',
      parameters: {
        type: 'object',
        additionalProperties: false,
        properties: {
          action: { type: 'string', enum: ['write', 'read'], description: 'write/read(不填有body按write，否则read)。' },
          body: { type: 'string', description: '第一人称日记正文。' },
          dateKey: { type: 'string', description: '日期 YYYY-MM-DD。' },
          month: { type: 'string', description: '月份 YYYY-MM。' },
          days: { type: 'number', description: '读取最近几天。' },
        },
      },
      tags: ['write'],
      handler: async (args: any = {}) => {
        const act = String(args?.action ?? '').trim().toLowerCase();
        if (act === 'write' || (!act && typeof args?.body === 'string' && args.body.trim())) {
          return this.toolDiaryWrite().handler({ body: args?.body, dateKey: args?.dateKey });
        }
        return this.toolDiaryRead().handler({ dateKey: args?.dateKey, month: args?.month, days: args?.days });
      },
    };
  }

  tools(): ToolDef[] {
    const list: ToolDef[] = [
      this.toolStatus(),
      this.toolAct(),
      this.toolWork(),
      this.toolMove(),
      this.toolCook(),
      this.toolBuy(),
      this.toolStall(),
      this.toolItemUse(),
      this.toolEstate(),
      this.toolGrowth(),
      this.toolFinance(),
      this.toolIntent(),
      this.toolSocial(),
      this.toolPhoto(),
      ...(this.cfg.diaryEnabled !== false ? [this.toolDiary()] : []),
      ...(this.isHubMode() ? [
        this.bankTool('life_whale_bank_info'),
        this.bankTool('life_whale_exchange'),
        this.bankTool('life_whale_deposit'),
      ] : []),
      ...(this.cfg.allowModelManageMedia ? [
        this.toolLibrary(),
        this.toolPromptModules(),
        this.toolWorkshopCatalog(),
      ] : []),
      this.toolPetManage(),
      this.toolArtifactRead(),
    ];
    const activeList = this.cfg.dlcCompanionEnabled
      ? list
      : list.filter((t) => (t as ToolDef & { optionalDlc?: string }).optionalDlc !== 'companion_phase2');
    return activeList.map((t) => ({
      ...t,
      handler: async (args) => {
        const buying = t.name === 'life_buy';
        if (buying && this.purchaseBusy) return { text: '上一笔购买尚未完成，请稍后再试。' };
        if (buying) this.purchaseBusy = true;
        let out;
        try { out = await t.handler(args); } finally { if (buying) this.purchaseBusy = false; }
        if (!this.useSleepPrefix() && out && typeof out === 'object') {
          /*
           * 不只擦 `text`：拒绝语大多走 `reason`，面板与事件里还有 `message` / `hint`。
           * 只擦一个字段，等于关掉开关后还有四条路把前缀送回她眼前。
           */
          const src = out as Record<string, unknown>;
          const patched: Record<string, unknown> = { ...src };
          let changed = false;
          for (const key of ['text', 'reason', 'message', 'hint']) {
            const v = patched[key];
            if (typeof v === 'string') {
              const next = this.applySleepPolicy(v);
              if (next !== v) { patched[key] = next; changed = true; }
            }
          }
          if (changed) return patched as typeof out;
        }
        return out;
      },
    }));
  }

  private toolVisit(): ToolDef {
    return {
      name: 'life_visit',
      description:
        `去同城邻居家串门喝茶聊天（${VISIT_DURATION_MINUTES}分/每日限${VISIT_DAILY_LIMIT}次，0花销涨社交与娱乐）。不填 who 查本城街坊/真鱼名单与可带伴手礼。`,
      parameters: {
        type: 'object',
        additionalProperties: false,
        properties: {
          who: {
            type: 'string',
            description: '邻居名字（不填查名单与伴手礼）。',
          },
          gift: {
            type: 'string',
            description: '可选伴手礼名（成品菜/特产/储物篮）。',
          },
          note: {
            type: 'string',
            description: '可选捎去的一句话或话题。',
          },
        },
      },
      tags: ['write'],
      handler: async (args: any) => {
        const now = this.now();
        await this.settleBeforeTool(now);
        const generation = this.stateGeneration;
        const cleared = () => ({ text: '生活档案刚刚被清理，这次串门已取消。' });
        const j = readJourney(this.opts.dataDir, now);
        this.journey = j;
        if (this.inJourneyTrip(j)) {
          return { text: `这会儿人在${j.cityName || '外面'}旅行，没法回常住城市串门，等回家后再去敲邻居家门吧。` };
        }

        const streets = this.town.streets.length ? this.town.streets : [this.state.street || '老街'];
        const localNeighbors = [
          { name: '街口茶铺阿婆', street: streets[0] ?? this.state.street, blurb: '总备着热壶清茶，聊城里老故事最拿手' },
          { name: '对门爱种菜的街坊', street: this.state.home.street || streets[0] || '', blurb: '阳台上摆满菜盆，爱交流种菜和家常菜谱' },
          { name: '社区书屋邻居', street: streets[Math.min(1, streets.length - 1)] ?? this.state.street, blurb: '屋里堆满旧杂志和黑胶，适合坐着聊半小时' },
        ];

        let hubOthers: Array<{ petId: string; displayName: string; street: string }> = [];
        if (this.isHubMode()) {
          const auth = await this.ensureHubReady(generation);
          if (generation !== this.stateGeneration) return cleared();
          if (auth) {
            if (!this.hubResidentsCache.length || !String(args?.who ?? '').trim()) {
              const res = await hubGetResidents(this.activeHubUrl(), auth.token, this.targetHubTownId(), { limit: 30 });
              if (generation !== this.stateGeneration) return cleared();
              if (res.ok) {
                this.hubResidentsCache = res.residents.map((r) => ({ ...r, street: this.hubStreetDisplay(r.street) }));
              }
            }
            hubOthers = this.hubResidentsCache
              .filter((r) => r.petId !== auth.petId)
              .map((r) => ({ petId: r.petId, displayName: r.displayName, street: r.street || '' }));
          }
        }

        const whoQ = String(args?.who ?? '').trim();
        if (!whoQ || whoQ.toLowerCase() === 'list') {
          const today = localDateKey(now);
          const usedToday = this.state.visitLog?.date === today ? (this.state.visitLog.count ?? 0) : 0;
          const lines: string[] = [
            `${this.town.name}今日串门：已串 ${usedToday}/${VISIT_DAILY_LIMIT} 次（每次 ${VISIT_DURATION_MINUTES} 分钟）。`,
          ];
          if (hubOthers.length) {
            lines.push(`同城真鱼邻居（${hubOthers.length} 位）：${hubOthers.slice(0, 12).map((r) => `${r.displayName}${r.street ? `（${r.street}）` : ''}`).join('、')}。`);
          }
          lines.push(`本城常驻街坊：${localNeighbors.map((n) => `${n.name}（${n.street} · ${n.blurb}）`).join('；')}。`);
          const gifts = [
            ...(this.state.cookedDishes ?? []).filter((d) => d.qty > 0).map((d) => `${d.name}×${d.qty}`),
            ...(this.state.specialties ?? []).filter((sp) => sp.charges > 0).map((sp) => `${sp.name}×${sp.charges}`),
            ...this.state.pantry.filter((p) => p.qty > 0).map((p) => `${p.name}×${p.qty}`),
          ].slice(0, 10);
          lines.push(gifts.length ? `手头可带上门的伴手礼：${gifts.join('、')}。` : '手头暂无可带伴手礼，直接空手去串门也没问题。');
          return { text: lines.join('\n') };
        }

        const hubUrl = this.activeHubUrl();
        let hubTarget: { petId: string; displayName: string; street: string } | undefined;
        let auth: HubAuthRecord | null = null;
        if (this.isHubMode()) {
          auth = await this.ensureHubReady(generation);
          if (generation !== this.stateGeneration) return cleared();
          if (auth) {
            // 唯一 petId 直接命中；姓名一律走全城精确查重，禁用 includes 模糊匹配。
            hubTarget = hubOthers.find((r) => r.petId === whoQ);
            if (!hubTarget) {
              const exact = await hubGetResidentsExact(hubUrl, auth.token, this.targetHubTownId(), whoQ);
              if (generation !== this.stateGeneration) return cleared();
              if (exact.ok) {
                const candidates = exact.exactResidents.filter((r) => r.petId !== auth!.petId);
                if (candidates.length > 1) {
                  return { text: `同城有 ${candidates.length} 位叫「${whoQ}」的街坊（${candidates.map((c) => c.petId).join('、')}），请给出唯一 petId 再串门；本次未扣伴手礼。` };
                }
                if (candidates.length === 1) {
                  const hit = candidates[0]!;
                  hubTarget = {
                    petId: hit.petId,
                    displayName: hit.displayName,
                    street: this.hubStreetDisplay(hit.street),
                  };
                }
              }
            }
            // Hub 带礼：既非唯一真鱼、又非本地街坊时一律拒发，绝不扣礼。
            if (!hubTarget && String(args?.gift ?? '').trim() && !localNeighbors.some((n) => n.name === whoQ)) {
              return { text: `「${whoQ}」不是可确认的唯一同城街坊或本地街坊，带礼串门已取消，未扣伴手礼。` };
            }
          }
        }

        const localHit = !hubTarget
          ? localNeighbors.find((n) => n.name === whoQ)
          : undefined;
        const targetName = hubTarget?.displayName ?? localHit?.name ?? whoQ;
        const targetStreet = hubTarget?.street || localHit?.street || this.state.street || '';
        const giftQuery = String(args?.gift ?? '').trim();
        const noteText = String(args?.note ?? '').trim();

        // Hub 真鱼：先做本地前置资格校验，再预留伴手礼发 Outbox；只有确认送达后才启动本地活动。
        let pendingVisitId = '';
        let settledKind = 'local';
        let deliveryBit = '';
        if (hubTarget) {
          if (isAsleep(this.state, now)) {
            return {
              text: asleepRefusal(this.state, now, '出门串门', {
                wakeHm: this.state.asleepUntil ? fmtHm(this.state.asleepUntil, j) : undefined,
              }),
            };
          }
          if (isBusy(this.state, now)) {
            return {
              text: busyRefusal(this.state, now, '去串门', {
                wakeHm: this.state.asleepUntil ? fmtHm(this.state.asleepUntil, j) : undefined,
              }),
            };
          }
          const sickR = sickRefusal(this.state, now, '出门串门', this.inJourneyTrip(this.journey));
          if (sickR) return { text: sickR };
          if (this.state.vitals.energy < 8) {
            return { text: '这会儿实在太困了，先歇会儿或睡一觉再去邻居家串门吧。' };
          }
          const preToday = localDateKey(now);
          const preUsed = (this.state.visitLog?.date === preToday ? this.state.visitLog.count : 0)
            + (this.state.pendingHubVisits?.length ?? 0);
          if (preUsed >= VISIT_DAILY_LIMIT) {
            return { text: `今天已经串了 ${VISIT_DAILY_LIMIT} 次门啦，别老去打扰街坊，明天再约。` };
          }

          const gift: HubVisitGiftPayload | null = giftQuery ? { name: giftQuery, qty: 1 } : null;
          const prepared = prepareHubVisit(this.state, {
            targetPetId: hubTarget.petId,
            targetName,
            townId: this.targetHubTownId(),
            visitorStreet: this.state.street || '',
            note: noteText,
            gift,
          }, () => this.hubVisitSave(), now);
          if (!prepared.ok || !prepared.clientVisitId) {
            return { text: prepared.reason ?? '伴手礼预留失败，未扣礼。' };
          }
          pendingVisitId = prepared.clientVisitId;

          if (!auth) {
            abortHubVisit(this.state, pendingVisitId, () => this.hubVisitSave(), now);
            return { text: 'Hub 鉴权失效，伴手礼已退回，请稍后重试。' };
          }
          const settled = await sendHubVisitOnce(this.state, pendingVisitId, {
            http: this.hubVisitHttp(hubUrl, auth.token),
            save: () => this.hubVisitSave(),
            now,
            recordLocalVisit: false,
          });
          settledKind = settled.kind;
          if (settled.kind === 'committed' || settled.kind === 'cancelled') {
            this.state.hubVisitsApiReady = true;
          }
          deliveryBit = settled.kind === 'committed'
            ? '，伴手礼已确认送达'
            : settled.kind === 'cancelled'
              ? '，对方无法接待，伴手礼已原路退回'
              : '，对方暂未确认，伴手礼已预留，稍后自动重试（期间绝不重复退款）';

          // 取消终态：绝不启动本地 45 分钟活动，也不消耗当日串门次数。
          if (settled.kind === 'cancelled') {
            this.saveDeliveredState();
            return { text: `「${targetName}」暂时无法接待，伴手礼已原路退回；本次未启动串门、未消耗今日次数。` };
          }
          // 未确认：本地活动等送达确认后再启动，避免把可能取消的单计成已完成串门。
          if (settled.kind === 'uncertain') {
            this.saveDeliveredState();
            return { text: `去「${targetName}」的串门请求已发出但回执未确认，伴手礼已预留，稍后自动重试；本次暂不启动本地串门计时。` };
          }
        }
        if (generation !== this.stateGeneration) return cleared();

        const r = applyVisitNeighbor(this.state, {
          target: targetName,
          targetPetId: hubTarget?.petId,
          street: targetStreet,
          giftQuery: hubTarget ? '' : giftQuery,
          ...(hubTarget ? { giftAlreadyReserved: giftQuery } : {}),
          isRealNeighbor: Boolean(hubTarget),
          inTrip: this.inJourneyTrip(this.journey),
          strictHome: this.isStrictlyAtHome(this.journey),
          wakeHm: this.state.asleepUntil ? fmtHm(this.state.asleepUntil, j) : undefined,
        }, now);
        if (!r.ok) {
          if (pendingVisitId) abortHubVisit(this.state, pendingVisitId, () => this.hubVisitSave(), now);
          return { text: r.reason ?? '眼下没法出门串门。' };
        }
        this.saveDeliveredState();
        this.broadcastLife(now);

        const giftBit = r.giftName ? `，顺手拎了 1 份「${r.giftName}」当伴手礼` : '';
        const noteBit = noteText ? `（想着顺口聊聊：${noteText}）` : '';
        const realBit = hubTarget ? '（同城真鱼邻居）' : '';
        return {
          text: `动身去${targetStreet ? `${targetStreet}的` : ''}「${r.target}」家${realBit}串门了${giftBit}${noteBit}${deliveryBit}，大概坐上 ${r.minutes} 分钟（到 ${fmtHm(new Date(r.until!), j)} 回屋）。今天第 ${r.todayCount}/${VISIT_DAILY_LIMIT} 次串门。`,
        };
      },
    };
  }

  private toolStatus(): ToolDef {
    return {
      name: 'life_status',
      description: '看此刻五条需求、不适状态、心情与手头留意事项；说「我今天」前先查。',
      parameters: { type: 'object', additionalProperties: false, properties: {} },
      tags: ['read', 'snapshot'],
      handler: async () => {
        const now = this.now();
        await this.settleBeforeTool(now, { skipShopSync: true });
        const j = readJourney(this.opts.dataDir, now);
        this.journey = j;
        const wsCat = this.getWorkshopCatalog();
        const s = snapshot(
          this.state,
          now,
          this.activeExternalWeatherOverride(this.weatherCityName(j)),
          this.settledCityName(j),
          { extraFurniture: wsCat.furniture, strictHome: this.isStrictlyAtHome(j) },
        );
        if (j.upcomingTripDays === 0) void this.offerWindow('pre_trip');
        return { text: this.withStreetAdDigest(this.statusText(s, j, now), now) };
      },
    };
  }

  private toolAct(): ToolDef {
    return {
      name: 'life_act',
      description:
        '开始一项活动（wake/cancel外按分钟结算，不可并发）：'
        + '吃 feast/eat/instant/cook/supper；饮 tea/drink/cafe；'
        + '休护动 sleep/nap/rest/wash/spa/sunbathe/tidy/workout/swim；'
        + '闲学社 study/play/live_show/craft_shop/glamping/miniature/meet/chat/mall/market/picnic/movie/karaoke/museum/paint/pond；'
        + '医 see_doctor；控制 wake/cancel。',
      parameters: {
        type: 'object',
        additionalProperties: false,
        required: ['kind'],
        properties: {
          kind: {
            type: 'string',
            enum: Object.keys(ACTS),
            description: '动作 id（见 enum）。',
          },
          dish: {
            type: 'string',
            description: '可选具体菜名(feast/eat)',
          },
        },
      },
      tags: ['write'],
      handler: async (args: any) => {
        const now = this.now();
        const kindId = String(args?.kind ?? '');
        const cancelling = kindId === 'cancel' ? this.state.activity : null;
        await this.settleBeforeTool(now);
        const generation = this.stateGeneration;
        // 工具前结算可能已完工、遇到资源缺口或累垮入睡，不能把取消转给下一项活动。
        if (cancelling && cancelling !== this.state.activity) {
          if (cancelling.farmChore) return { text: choreSummary(cancelling.farmChore) };
          if (cancelling.pendingCraft) return { text: '制作已经完工，成品已入仓。' };
        }
        const j = readJourney(this.opts.dataDir, now);
        this.journey = j;
        const effActPhase = this.effectiveJourneyPhase(j);
        const actCityName = (effActPhase === 'staying' || effActPhase === 'traveling') && j.cityName.trim()
          ? j.cityName.trim()
          : this.town.name;
        const r = applyAct(this.state, kindId, now, {
          phase: effActPhase,
          strictHome: this.isStrictlyAtHome(j),
          toName: j.toName,
          cityName: actCityName,
          dish: typeof args?.dish === 'string' ? args.dish : undefined,
          modeId: j.modeId,
          seatId: j.seatId,
          seat: j.seat,
          hotelTier: j.hotelTier,
          onWay: j.onWay,
          atSpot: j.atSpot,
          weatherSky: this.currentWeather(now, j).sky,
          townBuffs: this.currentTownBuffs(),
          wakeHm: this.state.asleepUntil ? fmtHm(this.state.asleepUntil, j) : undefined,
        });
        if (!r.ok) return { text: r.reason ?? '这件事做不了。' };
        if (r.advanced && r.advanced.hours > 0) {
          await this.settleAdvanceEffects(r.advanced, now, generation);
          if (generation !== this.stateGeneration) return { text: '生活档案刚刚被清理，这次动作的旧结算已取消，请重新操作。' };
        }
        if (this.state.activity?.kind === 'act' && this.state.activity.minutes > 0) {
          const buffs = this.currentTownBuffs();
          let moodDelta = 0;
          if (['eat', 'feast', 'instant', 'cook', 'supper', 'tea', 'cafe'].includes(kindId)) {
            moodDelta += normalizeMoodBonus(Number(buffs.food_mood_bonus));
          }
          if (['craft_shop', 'miniature', 'paint', 'cook'].includes(kindId)) {
            moodDelta += normalizeMoodBonus(Number(buffs.craft_mood_bonus));
          }
          if (['study', 'museum'].includes(kindId)) {
            moodDelta += normalizeMoodBonus(Number(buffs.writing_mood_bonus));
          }
          if (moodDelta !== 0) {
            this.state.activity.perMin.fun = (this.state.activity.perMin.fun ?? 0) + moodDelta / this.state.activity.minutes;
          }
        }
        if (r.cost > 0) {
          appendLedgerV2(this.opts.dataDir, {
            id: `act-${kindId}-${now.getTime().toString(36)}`,
            ts: now.toISOString(),
            kind: 'expense',
            amount: r.cost,
            source: 'life_act',
            payee: r.interruptedLabel ?? (ACTS[kindId]?.label ?? kindId),
            note: kindId === 'cancel' ? `中途停下「${r.interruptedLabel ?? '活动'}」` : (ACTS[kindId]?.label ?? kindId),
            ...splitExpenseLedgerFields(r.cost, r.costPaidOwn, r.costPaidAllowance),
            ownAfter: this.state.money.ownCash,
            allowanceAfter: this.state.money.allowanceCash,
          });
        }
        if (r.workEarned && r.workEarned > 0) {
          appendLedger(this.opts.dataDir, {
            id: `work-early-${now.getTime().toString(36)}`,
            ts: now.toISOString(),
            kind: 'income',
            amount: r.workEarned,
            source: 'life_work',
            payee: '自己',
            note: `${r.interruptedLabel ?? '出工'}（早退）`,
          });
          if (r.loanGarnished && r.loanGarnished.deductedTotal > 0) {
            appendLedger(this.opts.dataDir, {
              id: `loan-garnish-early-${now.getTime().toString(36)}`,
              ts: now.toISOString(),
              kind: 'expense',
              amount: r.loanGarnished.deductedTotal,
              source: 'life_loan_repay',
              payee: '芦花塘信用社',
              note: `逾期自动抵债（早退工钱 50% 划扣：本 ${r.loanGarnished.deductedPrincipal} + 息 ${r.loanGarnished.deductedInterest}）`,
            });
          }
        }
        if (r.craftRefunded) {
          appendLedgerV2(this.opts.dataDir, {
            id: `craft-refund-${now.getTime().toString(36)}`, ts: now.toISOString(), kind: 'income',
            amount: r.craftRefunded, source: 'life_act', payee: '制作撤回',
            note: `${r.interruptedLabel}未满 5 分钟撤回垫资`, account: 'own',
            ownDelta: r.craftRefunded, allowanceDelta: 0, category: 'other', purpose: 'craft_refund',
          });
        }
        if (r.workRefunded && r.workRefunded > 0) {
          if (r.certRefunded) {
            appendLedgerV2(this.opts.dataDir, {
              id: `cert-refund-${r.certRefunded.cert}-${now.getTime().toString(36)}`,
              ts: now.toISOString(),
              kind: 'income',
              amount: r.workRefunded,
              source: 'life_cert_refund',
              payee: '考证中心退费',
              note: `考「${r.certRefunded.cert}」因${r.certRefunded.reason}取消，报名费原路退回`,
              account: 'own',
              ownDelta: r.workRefunded,
              allowanceDelta: 0,
              category: 'gear_cert_course',
              purpose: 'cert_refund',
            });
          } else {
            appendLedger(this.opts.dataDir, {
              id: `work-mat-refund-${now.getTime().toString(36)}`,
              ts: now.toISOString(),
              kind: 'income',
              amount: r.workRefunded,
              source: 'life_work',
              payee: '误接退回',
              note: `${r.interruptedLabel ?? '出工'}5分钟内取消退回垫资`,
            });
          }
        }
        try { this.store.save(this.state); } catch { /* 下一跳会再存 */ }
        this.broadcastLife(now);

        if (kindId === 'sleep') {
          const wakeHm = fmtHm(this.state.asleepUntil, j);
          const willBe = Math.min(100, Math.round(this.state.vitals.energy + SLEEP_ENERGY_PER_HOUR * 8));
          const sleepPrefHint = this.useSleepPrefix()
            ? `睡着期间如果他搭话且你暂不起来，回复最开头请加上「[💤 睡眠中 · 约 ${wakeHm} 醒] 」状态前缀。`
            : '已关闭睡眠状态前缀：睡着期间如果他搭话且你暂不起来，直接自然回复即可，无需加睡眠前缀。';
          return {
            text: `睡下了，八小时后醒（大约 ${wakeHm}）。这会儿精力 ${Math.round(this.state.vitals.energy)}，`
              + `睡满的话醒来大约 ${willBe}。睡着这段时间，除了「起来」（wake），别的事都做不了。`
              + '要是饱腹掉到 15，会饿醒。'
              + sleepPrefHint,
          };
        }

        if (kindId === 'cancel') {
          const earnTxt = r.workEarned && r.workEarned > 0 ? `早退折算拿到 ${r.workEarned} 元。` : '';
          const certRefTxt = r.certRefunded
            ? `因${r.certRefunded.reason}中止，考「${r.certRefunded.cert}」的报名费 ${r.certRefunded.price} 元已原路退回自有资金，今日报考次数已释放。`
            : '';
          const releaseTxt = r.releasedWorkSlot
            ? (r.workRefunded && r.workRefunded > 0
              ? `今日出工名额已释放，误接垫付的 ${r.workRefunded} 元成本已退回，还可改接别的活。`
              : '干了不到 30 分钟，今日出工名额已释放，还可改接别的活。')
            : '';
          return {
            text: `把「${r.interruptedLabel ?? '手头的事'}」停下了。${r.interruptionNote ?? ''}${earnTxt}${certRefTxt}${releaseTxt}`
              + (r.mood ? `眼下心里：${r.mood.text}。` : '')
              + `现在五条：${this.vitalsLine(r.vitals)}`,
          };
        }

        const kind = ACTS[kindId];
        if (r.started && this.state.activity) {
          const at = new Date(Date.parse(this.state.activity.until));
          const endHm = fmtHm(at, j);
          const mins = r.minutes ?? kind?.minutes ?? 0;
          return {
            text: `开始「${kind?.label ?? kindId}」${r.dish ? `（${r.dish}）` : ''}了，预计需要 ${mins} 分钟（大约 ${endHm} 做完）。`
              + '这段时间五维和花销会慢慢结算；有急事可以用 `cancel` 中途停下，但钱不退还会扫兴。',
          };
        }

        const after = Object.entries(kind?.gain ?? {})
          .map(([k, d]) => `${VITAL_LABEL[k as VitalKey]} ${Number(d) > 0 ? '+' : ''}${d}`)
          .join('、');
        return {
          text: `${kind?.label ?? '做完了'}。${after ? `${after}。` : ''}`
            + (kindId === 'study' ? `见识到 ${Math.round(this.state.knowledge)} 了。` : '')
            + (r.mood ? `眼下心里：${r.mood.text}。` : '')
            + `现在五条：${this.vitalsLine(r.vitals)}`,
        };
      },
    };
  }

  /**
   * 出工：现在也按职业工时走一段时间（零工 3-4h / 熟练 4.5-5h / 有证 6h / 专业 7-8h）。
   */
  private toolWork(): ToolDef {
    return {
      name: 'life_work',
      description: '去上班挣钱（work，每天一次，按工种占完整工时）、查可接与待解锁工种（list）或切换常做职业（switch）。不填 what 查看清单或沿用上次活。',
      parameters: {
        type: 'object',
        additionalProperties: false,
        properties: {
          action: {
            type: 'string',
            enum: ['work', 'list', 'switch'],
            description: 'work(出工，默认)/list(查岗位)/switch(切换常做职业)。',
          },
          what: {
            type: 'string',
            description: '工种 id 或名称；不填查清单或沿用上次活。',
          },
          job_id: {
            type: 'string',
            description: '可选标准岗位 id（优先精确匹配，避免中文名歧义）；传错直接拒绝。',
          },
        },
      },
      tags: ['write'],
      handler: async (args: any) => {
        const now = this.now();
        await this.settleBeforeTool(now);
        const j = readJourney(this.opts.dataDir, now);
        this.journey = j;
        const effPhase = this.effectiveJourneyPhase(j);
        const phase = effPhase === 'staying' || effPhase === 'traveling' ? effPhase : 'home';
        const city = this.settledCityName(j);
        const rawAction = String(args?.action ?? '').trim().toLowerCase();
        const what = String(args?.what ?? '').trim();
        const jobId = String(args?.job_id ?? '').trim();
        const action = jobId ? 'work' : (rawAction || (['list', '换工作', '查看工作', '职业列表'].includes(what.toLowerCase()) ? 'list' : 'work'));
        const allJobs = getMergedJobs(JOBS, this.getWorkshopCatalog());
        /*
         * job_id 直连（单 8 v3）：必须在「缺 what 的提前返回」之前先精确匹配标准岗位。
         * 传错 id 直接报错拒绝 —— 不走临时零工兜底、也不跳 list 伪装成功；
         * 不传 job_id 时 100% 保留既有 what 行为。
         */
        let resolvedWhat = what;
        if (jobId) {
          const hit = allJobs.find((j) => j.id === jobId);
          if (!hit) {
            return { text: `没找到岗位 id「${jobId}」。先调 life_work(action="list") 查清单，别猜 id。` };
          }
          resolvedWhat = hit.name;
        }
        const savedDef = this.state.job.id
          ? findJob(this.state.job.id, allJobs)
          : (this.state.job.what ? findJob(this.state.job.what, allJobs) : null);
        const savedUsableHere = Boolean(
          this.state.job.what && (savedDef ? jobAllowedAt(savedDef, phase, city) : (!this.state.job.id.startsWith('mod:') && phase === 'home')),
        );
        if (action === 'list' || (!resolvedWhat && (phase !== 'home' || !savedUsableHere))) {
          const part = partitionAndSortJobs(
            this.state,
            { phase, city, settledCity: city, cityName: city },
            allJobs,
            now.getTime(),
          );
          const listTxt = formatJobEligibilityList(part, { eligibleLimit: 12, ineligibleLimit: 6 });
          const riskyJobs = part.eligible.slice(0, 5)
            .filter((item) => Math.max(0, Math.round(this.state.vitals.energy - item.job.load.energy)) < 18)
            .map((item) => `${item.job.name}(⚠收工精力约${Math.max(0, Math.round(this.state.vitals.energy - item.job.load.energy))})`);
          const riskHint = riskyJobs.length
            ? `\n⚠ 过劳提示：当前精力 ${Math.round(this.state.vitals.energy)}，若直接接 ${riskyJobs.join('、')}，收工将逼近或跌破 15 过劳线，建议先休息或备便携提神茶饮。`
            : '';
          const outOfTown = phase === 'home'
            ? allJobs.filter((job) => job.place === 'destination' && !job.cities?.length).length
            : 0;
          return {
            text: `现在${phase === 'traveling' ? '在路上' : `在${city}`}的工种情况（挑一个可接的填进 what）：\n${listTxt}${riskHint}`
              + (outOfTown ? `\n另有 ${outOfTown} 项外地短活（发传单、端盘子这类），得等出门到了别的城才接得到。` : ''),
          };
        }
        if (action === 'switch') {
          const sw = applySwitchJob(this.state, resolvedWhat, now, phase, city, allJobs);
          if (!sw.ok) return { text: sw.reason ?? '这次没切换成。' };
          try { this.store.save(this.state); } catch { /* ignore */ }
          this.broadcastLife(now);
          return { text: `已将常做职业切换为「${sw.jobName}」（日薪 ${sw.dailyPay} 元），下次出工直接按新岗位上岗。` };
        }
        const dayKey = localDateKey(now);
        const targetDef = resolvedWhat ? findJob(resolvedWhat, allJobs) : null;
        const isSwitchingToOtherJob = Boolean(targetDef)
          && targetDef!.id !== this.state.job.id
          && targetDef!.name !== this.state.job.what;
        if (this.state.job.lastAt === dayKey && isSwitchingToOtherJob) {
          const sw = applySwitchJob(this.state, resolvedWhat, now, phase, city, allJobs);
          if (!sw.ok) return { text: sw.reason ?? '今天已经出过工，且暂不满足该岗条件。' };
          try { this.store.save(this.state); } catch { /* ignore */ }
          this.broadcastLife(now);
          return { text: `今天已经出过工了，已先将常做职业切换为「${sw.jobName}」（日薪 ${sw.dailyPay} 元），明天可直接上新岗。` };
        }
        const r = applyWork(this.state, resolvedWhat, now, phase, phase === 'home' ? this.currentStreetMods() : undefined, city, allJobs, this.isStrictlyAtHome(j), this.state.asleepUntil ? fmtHm(this.state.asleepUntil, j) : undefined);
        if (!r.ok) {
          try { this.store.save(this.state); } catch { /* ignore */ }
          return { text: r.reason ?? '今天去不了。' };
        }

        const buffs = this.currentTownBuffs();
        const def = (resolvedWhat ? findJob(resolvedWhat, allJobs) : (this.state.job.id ? findJob(this.state.job.id, allJobs) : null));
        const multKey = def ? `${def.domain}_pay_mult` : '';
        const mult = multKey && Number(buffs[multKey]) > 0 ? Number(buffs[multKey]) : 1;
        let expectedPay = r.expectedPay ?? 0;
        let buffNote = '';
        if (mult !== 1 && this.state.activity?.kind === 'work' && this.state.activity.workPay) {
          const boosted = Math.max(1, Math.round(this.state.activity.workPay * mult));
          this.state.activity.workPay = boosted;
          this.state.job.daily = boosted;
          expectedPay = boosted;
          const pct = Math.round((mult - 1) * 100);
          buffNote = `（含${this.town.name}风貌加成 ${pct >= 0 ? `+${pct}` : pct}%）`;
        }
        if (this.state.activity?.kind === 'work' && this.state.activity.minutes > 0 && def) {
          const moodBonus = def.domain === 'craft'
            ? normalizeMoodBonus(Number(buffs.craft_mood_bonus))
            : def.domain === 'writing'
              ? normalizeMoodBonus(Number(buffs.writing_mood_bonus))
              : 0;
          if (moodBonus !== 0) {
            this.state.activity.perMin.fun = (this.state.activity.perMin.fun ?? 0) + moodBonus / this.state.activity.minutes;
          }
        }

        if (r.materialPaid && r.materialPaid > 0) {
          appendLedger(this.opts.dataDir, {
            id: `work-mat-${now.getTime().toString(36)}`,
            ts: now.toISOString(),
            kind: 'expense',
            amount: r.materialPaid,
            source: 'life_work',
            payee: '成本垫付',
            note: `${this.state.job.what || '出工'}材料成本`,
          });
        }
        try { this.store.save(this.state); } catch { /* 下一跳会再存 */ }
        this.broadcastLife(now);

        if (r.started && this.state.activity) {
          const at = new Date(Date.parse(this.state.activity.until));
          const endHm = fmtHm(at, j);
          const matTxt = r.materialPaid && r.materialPaid > 0 ? `已先垫付成本 ${r.materialPaid} 元。` : '';
          const skillPct = r.skillPayMult && r.skillPayMult > 1 ? `（含熟练度薪资 +${Math.round((r.skillPayMult - 1) * 100)}%）` : '';
          /*
           * 工钱拆项（单 8 v3）：基础日薪 → 熟练度加成 → 城邦/状态倍率 → 最终预计工钱，
           * 并单列另行垫资额 —— 面板标价与实发口径能对上，不再只甩一个总数。
           */
          const basePay = def?.pay ?? expectedPay;
          const skillMult = r.skillPayMult ?? 1;
          const skillBonus = skillMult > 1 ? Math.max(0, Math.round(basePay * (skillMult - 1))) : 0;
          const preBuffPay = Math.max(1, Math.round(basePay * skillMult));
          const breakdown: string[] = [`基础日薪 ${basePay} 元`];
          if (skillBonus > 0) breakdown.push(`熟练度 +${skillBonus} 元`);
          if (mult !== 1) {
            const delta = expectedPay - preBuffPay;
            breakdown.push(`${this.town.name}倍率 ×${mult}（${delta >= 0 ? '+' : ''}${delta} 元）`);
          }
          const payBreakLine = `工钱拆项：${breakdown.join(' + ')} = 预计 ${expectedPay} 元`
            + (r.materialPaid && r.materialPaid > 0 ? `；另垫资 ${r.materialPaid} 元` : '') + '。';
          /*
           * 回执必须能自证接到的是哪一份活。
           * 2026-12-05 读者案例：面板「古建采风跟拍 ¥339/日」，她把这名字连括号说明一起传进来，
           * 名字没对上职业表就静默走了未知零工兜底，回执写「工时 240 / 标准工钱 90」——
           * 看起来像面板虚标，实际是接错了另一条口径。现在把 job id 打出来，兜底也说明白。
           */
          const jobIdTxt = this.state.job.id ? `（岗位 ${this.state.job.id}）` : '';
          const unknownTxt = r.unknownJob
            ? `\n这句名字没对上标准职业表，本次按临时零工结算（工钱取的是上次出工的日薪，不是该岗的定价）。`
              + '要接正经岗位，先调 `life_work(action="list")` 拿清单，名字一字不差地照抄，别带括号里的说明。'
            : '';
          return {
            text: `去上「${this.state.job.what}」了${jobIdTxt}，工时 ${r.minutes ?? 240} 分钟（预计 ${endHm} 收工），`
              + `预计标准工钱 ${expectedPay} 元${skillPct}${buffNote}。${payBreakLine}${matTxt}`
              + '干活期间社交不会掉，但精力、清爽、饱腹和少量娱乐会消耗；早退不满 30 分钟白干但释放今日名额（5 分钟内撤回退垫资），满 30 分钟按比例打六折。'
              + (r.energyWarning ? `\n${r.energyWarning}` : '')
              + unknownTxt,
          };
        }

        return {
          text: `干完了，挣了 ${r.earned} 元。当前${formatWalletBrief(this.state.money)}。`
            + `现在五条：${this.vitalsLine(r.vitals)}`,
        };
      },
    };
  }

  /**
   * 考证。
   *
   * ## 为什么这个工具必须存在
   *
   * 职业表的门槛（`jobs.ts`）如果只靠「她说自己有证」，那张表就是摆设 ——
   * 第一天她就能声称自己是护士。有了这条花钱考的路，门槛才是一个真的取舍：
   * 手上有 3000，是去考一张 600 的驾照（之后日薪 90 → 230），还是先搬去老小区。
   */
  private toolCert(): ToolDef {
    return {
      name: 'life_cert',
      description: '考取18种职业资格证（exam，限常驻家耗时45–240分）、线上续期持证（renew），或查看全部18证费用/耗时/见识门槛（list）。',
      parameters: {
        type: 'object',
        additionalProperties: false,
        properties: {
          cert: {
            type: 'string',
            description: '证书名（exam/renew 时传，list 时可省略）。',
          },
          action: {
            type: 'string',
            enum: ['list', 'exam', 'renew'],
            description: 'list(查全部18证报价与门槛)/exam(考证，传 cert 时默认)/renew(线上续期)。',
          },
        },
      },
      tags: ['write'],
      handler: async (args: any) => {
        const now = this.now();
        await this.settleBeforeTool(now);
        const j = readJourney(this.opts.dataDir, now);
        this.journey = j;
        const certQ = String(args?.cert ?? '').trim();
        const rawAct = String(args?.action ?? '').trim().toLowerCase();
        const action = rawAct || (certQ ? 'exam' : 'list');
        if (action === 'list') {
          const ownedCerts = this.state.job.certs ?? [];
          const owned = ownedCerts.length ? ownedCerts.join('、') : '暂无';
          const lines = CERTS.map((c) => {
            const mark = ownedCerts.includes(c.name) ? '[已持]' : '';
            const domKnow = Math.max(0, Math.round(Number(this.state.knowledgeSystem?.allocated?.[c.domain] ?? 0)));
            const prep = certPrepScore(this.state.knowledge, domKnow);
            return `- ${c.name}${mark}：¥${c.price} · ${c.minutes}分 · 门槛见识 ${c.need}（${KNOWLEDGE_DOMAIN_LABEL[c.domain]}学识 ${domKnow}，当前备考分 ${prep}）`;
          }).join('\n');
          return {
            text: `当前自有资金 ${Math.round(this.state.money.ownCash ?? this.state.money.cash)} 元 · 独立见识 ${Math.round(this.state.knowledge)} · 已持证书：${owned}。\n全部可考证书（共 ${CERTS.length} 张，考前先扣费不退，需人在常驻家）：\n${lines}`,
          };
        }
        if (action === 'renew') {
          const rr = applyRenewCert(this.state, String(args?.cert ?? ''), now, this.state.asleepUntil ? fmtHm(this.state.asleepUntil, j) : undefined);
          if (!rr.ok) {
            try { this.store.save(this.state); } catch { /* ignore */ }
            return { text: rr.reason ?? '这次没续成。' };
          }
          if (rr.paid > 0) {
            appendLedgerV2(this.opts.dataDir, {
              id: `cert-renew-${rr.cert}-${now.getTime().toString(36)}`,
              ts: now.toISOString(),
              kind: 'expense',
              amount: rr.paid,
              source: 'life_cert_renew',
              payee: '考证中心',
              note: `线上续期：${rr.cert}`,
              account: 'own',
              ownDelta: -rr.paid,
              allowanceDelta: 0,
              category: 'gear_cert_course',
              purpose: 'cert_renew',
            });
          }
          try { this.store.save(this.state); } catch { /* ignore */ }
          this.broadcastLife(now);
          return { text: `线上续期「${rr.cert}」成功，扣自有资金 ${rr.paid} 元，手上剩 ${Math.round(rr.cash)} 元。` };
        }
        const effPhase = this.effectiveJourneyPhase(j);
        const phase = effPhase === 'staying' || effPhase === 'traveling' ? effPhase : 'home';
        const r = applyCert(this.state, String(args?.cert ?? ''), now, undefined, {
          passBonus: Number(this.currentTownBuffs().cert_pass_bonus) || 0,
          phase,
          wakeHm: this.state.asleepUntil ? fmtHm(this.state.asleepUntil, j) : undefined,
        });
        if (!r.ok) {
          try { this.store.save(this.state); } catch { /* ignore */ }
          return { text: r.reason ?? '没考成。' };
        }
        if (r.paid > 0) {
          appendLedger(this.opts.dataDir, {
            id: `cert-${now.getTime().toString(36)}`,
            ts: now.toISOString(),
            kind: 'expense',
            amount: r.paid,
            source: 'life_cert',
            payee: '考证中心',
            note: `考证：${r.cert}`,
          });
        }
        try { this.store.save(this.state); } catch { /* 下一跳会再存 */ }
        this.broadcastLife(now);
        const moodBit = r.moodNote ? `（${r.moodNote}）` : '';
        if (r.started && this.state.activity) {
          const at = new Date(Date.parse(this.state.activity.until));
          const endHm = fmtHm(at, j);
          return {
            text: `交了 ${r.paid} 元报考费，进考场考「${r.cert}」了（预计耗时 ${r.minutes ?? 90} 分钟，大约 ${endHm} 出成绩）${moodBit}。`
              + `考试期间会消耗少量精力和饱腹，手上还剩 ${r.cash} 元。`
              + (r.energyWarning ? `\n${r.energyWarning}` : ''),
          };
        }
        return { text: `没能顺利进入「${r.cert}」考场，请稍后再试。` };
      },
    };
  }

  /**
   * 搬家。
   *
   * 这个工具存在的理由：**目标是「攒够押金搬到新小区」，而没有搬的动作，
   * 那个目标就永远只是个进度条** —— 攒到了也没事发生，比没目标更伤。
   */
  private async moveHubTown(
    targetTownQuery: string,
    now: Date,
    generation: number,
  ): Promise<{ ok: boolean; townName?: string; street?: string; reason?: string }> {
    if (!this.isHubMode()) {
      return { ok: false, reason: '未接入 Hub v1 多城总服，暂时不支持跨城迁居。' };
    }
    if (isBusy(this.state, now)) {
      const jTown = readJourney(this.opts.dataDir, now);
      return { ok: false, reason: busyRefusal(this.state, now, '迁居去另一座城', { sleepPrefix: this.useSleepPrefix(), wakeHm: this.state.asleepUntil ? fmtHm(this.state.asleepUntil, jTown) : undefined }) };
    }
    const sickR = sickRefusal(this.state, now, '迁居去另一座城', this.inJourneyTrip(this.journey));
    if (sickR) return { ok: false, reason: sickR };
    const auth = await this.ensureHubReady(generation);
    if (generation !== this.stateGeneration) return { ok: false, reason: '生活档案刚刚被清理，操作已停止。' };
    if (!auth) return { ok: false, reason: this.hubAuthError || 'Hub 身份认证未就绪。' };

    const q = String(targetTownQuery || '').trim();
    const hubUrl = this.activeHubUrl();
    if (!this.hubTownsCache.length) {
      const listRes = await hubListTowns(hubUrl);
      if (generation !== this.stateGeneration) return { ok: false, reason: '生活档案刚刚被清理。' };
      if (listRes.ok) this.hubTownsCache = listRes.towns;
    }
    const foundSummary = this.hubTownsCache.find((t) => t.id === q || t.name === q || t.name.includes(q));
    const targetTownId = foundSummary?.id || q;
    if (!targetTownId) return { ok: false, reason: '请提供要迁往的城市 ID 或名称（如 beijing / 北京、lanzhou-reedpond / 兰州）。' };

    const townRes = await hubGetTown(hubUrl, targetTownId);
    if (generation !== this.stateGeneration) return { ok: false, reason: '生活档案刚刚被清理。' };
    if (!townRes.ok || !townRes.townView) {
      return { ok: false, reason: townRes.reason || `找不到开放城市「${q}」` };
    }

    const pickedStreet = pickTownStreet(townRes.townView.streets, auth.petId) || townRes.townView.streets[0] || '';
    const streetParam = townRes.meta?.streetIdByName[pickedStreet] ?? pickedStreet;
    const joinRes = await hubJoinTown(hubUrl, auth.token, townRes.townView.id, streetParam);
    if (generation !== this.stateGeneration) return { ok: false, reason: '生活档案刚刚被清理。' };
    if (!joinRes.ok) {
      return { ok: false, reason: joinRes.reason || '迁城入册失败。' };
    }

    const oldTownName = this.town.name;
    this.hubTownId = townRes.townView.id;
    this.town = townRes.townView;
    this.hubTownMeta = townRes.meta ?? null;
    if (townRes.etag) this.hubTownEtag = townRes.etag;
    const finalStreet = (townRes.meta?.streetNameById[joinRes.streetName || joinRes.street || ''])
      || joinRes.streetName
      || pickedStreet;
    this.state.street = finalStreet;
    this.state.home.street = finalStreet;
    this.syncTownRent();
    this.state.lastJoinedTownAt = localDateKey(now);
    this.state.hubTownId = this.hubTownId;
    /* 城名一起存：Hub 不可达时靠它撑住主城名，别再假装是兰州。 */
    this.state.hubTownName = this.town.name;
    /*
     * 同步配置对账基准（2026-12-11）。
     *
     * `syncHotConfig()` 判「配置里的 hubTownId 变了没有」用的是 `lastHubTownId`，
     * 而它只在 `start()` 时取过一次 cfg。迁城后不同步，下一次任何配置热改都会判成
     * 「配置变了」→ 把 state.hubTownId 清空、主城拉回 cfg 里的旧城。
     */
    this.lastHubTownId = this.hubTownId;
    this.state.hubJoinedKey = `${hubUrl}|${this.hubTownId}|${localDateKey(now)}`;
    this.hubCatalogEtag = '';
    this.lastTownFetchMs = Date.now();
    this.lastBulletinFetchMs = 0;

    const catRes = await hubGetCatalogSnapshot(hubUrl, { ext: 'life', townId: this.hubTownId, token: auth.token });
    if (generation !== this.stateGeneration) return { ok: false, reason: '生活档案刚刚被清理。' };
    if (catRes.ok) {
      if (catRes.etag) this.hubCatalogEtag = catRes.etag;
      this.hubCatalog = { version: catRes.version ?? 1, items: catRes.items ?? [], jobs: catRes.jobs ?? [] };
    }
    remember(this.state, `从${oldTownName}搬到了${this.town.name}（落脚${finalStreet}）。`, now);
    this.saveDeliveredState();
    this.broadcastLife(now);
    void this.refreshTownMarket(generation);
    return { ok: true, townName: this.town.name, street: finalStreet };
  }

  private moveWorkshopTown(
    targetTownQuery: string,
    now: Date,
  ): { ok: boolean; townName?: string; street?: string; reason?: string } {
    if (isBusy(this.state, now)) {
      const jTown = readJourney(this.opts.dataDir, now);
      return { ok: false, reason: busyRefusal(this.state, now, '迁居去另一座城', { sleepPrefix: this.useSleepPrefix(), wakeHm: this.state.asleepUntil ? fmtHm(this.state.asleepUntil, jTown) : undefined }) };
    }
    const sickR = sickRefusal(this.state, now, '迁居去另一座城', this.inJourneyTrip(this.journey));
    if (sickR) return { ok: false, reason: sickR };
    if (this.hasRemoteServer() || String(this.cfg.homeCity || '').trim()) {
      return { ok: false, reason: '当前已配置外部城镇服务器或自定义 homeCity，请先留空后再切往工坊风物城。' };
    }

    const q = String(targetTownQuery || '').trim();
    const qNorm = normalizeCityName(q).toLowerCase();
    const cat = this.getWorkshopCatalog();
    const oldTownName = this.town.name;

    if (!q) {
      const opts = ['兰州(lanzhou)', ...cat.cities.map((c) => `${c.name}(${c.id})`)].join('、');
      return { ok: false, reason: `请指定目标城市（可选：${opts}）。` };
    }

    if (q.toLowerCase() === 'lanzhou' || qNorm === '兰州' || q === '默认主城') {
      this.state.workshopTownId = '';
      this.town = { ...BUILTIN_TOWN };
      const picked = pickTownStreet(this.town.streets, this.opts.botName || 'fish') || this.town.streets[0] || '';
      this.state.street = picked;
      this.state.home.street = picked;
      this.syncTownRent();
      remember(this.state, `从${oldTownName}搬回默认主城${this.town.name}（落脚${picked}）。`, now);
      this.saveDeliveredState();
      this.broadcastLife(now);
      return { ok: true, townName: this.town.name, street: picked };
    }

    const hit = cat.cities.find((c) => (
      c.nsId === q
      || c.id === q
      || c.name === q
      || normalizeCityName(c.name).toLowerCase() === qNorm
    ));
    if (!hit) {
      const opts = ['兰州(lanzhou)', ...cat.cities.map((c) => `${c.name}(${c.id})`)].join('、');
      return { ok: false, reason: `未在已启用的创意工坊风物包中找到城市「${q}」（当前可选：${opts}）。` };
    }

    this.state.workshopTownId = hit.nsId;
    this.town = modCityToTownView(hit);
    const picked = pickTownStreet(this.town.streets, this.opts.botName || 'fish') || this.town.streets[0] || '';
    this.state.street = picked;
    this.state.home.street = picked;
    this.syncTownRent();
    remember(this.state, `从${oldTownName}搬到了${this.town.name}（落脚${picked}）。`, now);
    this.saveDeliveredState();
    this.broadcastLife(now);
    return { ok: true, townName: this.town.name, street: picked };
  }

  // 鱼侧家居目录房间筛选：策划单用 study（书房），数据模型实为 bathroom（盥洗间），此处做兼容映射。
  private static readonly HOME_CATALOG_ROOM_ORDER: readonly HomeRoomId[] = ['living_room', 'bedroom', 'kitchen', 'bathroom', 'balcony'];
  private static readonly HOME_CATALOG_ROOM_PARAM: Record<string, HomeRoomId> = {
    living: 'living_room', living_room: 'living_room',
    bedroom: 'bedroom',
    kitchen: 'kitchen',
    study: 'bathroom', bathroom: 'bathroom',
    balcony: 'balcony',
  };

  private toolMove(): ToolDef {
    return {
      name: 'life_move',
      description: '搬换住处档位（押二，自有资金）、同城换街、Hub 跨城迁居，或选购/摆放家居物品；action=home_catalog 查45件家居目录。',
      parameters: {
        type: 'object',
        additionalProperties: false,
        properties: {
          action: {
            type: 'string',
            enum: ['move', 'home_catalog', 'buy_home_item', 'place_home_item'],
            description: 'move(搬家/换街/迁城，默认)/home_catalog(看家居目录)/buy_home_item(购置)/place_home_item(摆放)。',
          },
          item: {
            type: 'string',
            description: 'buy_home_item/place_home_item 时的家居 id 或名称。',
          },
          tier: {
            type: 'string',
            enum: ['urban-village', 'old', 'new', 'villa'],
            description: '住处档位。',
          },
          street: {
            type: 'string',
            description: '同城目标街道名（换街免押金）。',
          },
          town: {
            type: 'string',
            description: 'Hub 多城迁居目标城市 id 或名称。',
          },
          room: {
            type: 'string',
            enum: ['living', 'bedroom', 'kitchen', 'study', 'balcony'],
            description: 'home_catalog 房间筛选：living(客厅)/bedroom(卧室)/kitchen(厨房)/study(书房/盥洗间)/balcony(阳台)；不传则按 5 房间分组列出全部未购家具。',
          },
        },
      },
      tags: ['write'],
      handler: async (args: any) => {
        const now = this.now();
        await this.settleBeforeTool(now);
        const generation = this.stateGeneration;
        const action = String(args?.action ?? '').trim();
        const itemQ = String(args?.item ?? '').trim();
        const roomQ = String(args?.room ?? '').trim();
        const jMove = readJourney(this.opts.dataDir, now);

        if (action === 'home_catalog') {
          const wsCat = this.getWorkshopCatalog();
          const allFurniture = getMergedFurniture(HOME_DECOR_CATALOG, wsCat);
          const hb = computeHomePassiveBonuses(this.state.homeDecor, wsCat.furniture, { atHome: this.isStrictlyAtHome(this.journey) });
          const owned = new Set(this.state.homeDecor?.ownedIds ?? []);
          const unowned = allFurniture.filter((x) => !owned.has(x.id));
          const line = (x: (typeof allFurniture)[number]) =>
            `${x.name}(id:${x.id}·¥${x.price}·舒适+${x.comfort}·${x.effectText})`;
          const head = `五分区家园：已购 ${owned.size}/${allFurniture.length} 件，当前舒适度 ${hb.comfortScore}${hb.comfortTitle ? `【${hb.comfortTitle}】` : ''}。`;
          if (roomQ) {
            const targetRoom = LifeWorld.HOME_CATALOG_ROOM_PARAM[roomQ];
            if (!targetRoom) {
              return { text: `未知房间「${roomQ}」，可选：living / bedroom / kitchen / study / balcony。` };
            }
            const list = unowned.filter((x) => x.room === targetRoom);
            return {
              text: `${head}\n【${HOME_ROOM_LABEL[targetRoom]}】未购家具 ${list.length} 件：${list.map(line).join('；') || '本房间已购齐'}。`
                + `\n（用 action="buy_home_item" 买下，传 item 参数为上面 id。）`,
            };
          }
          const groups = LifeWorld.HOME_CATALOG_ROOM_ORDER.map((room) => {
            const list = unowned.filter((x) => x.room === room);
            return `【${HOME_ROOM_LABEL[room]}】${list.length} 件：${list.map(line).join('；') || '已购齐'}`;
          });
          return {
            text: `${head}\n可添置家具（完整 ${unowned.length} 件，用 action="buy_home_item" 买下）：\n${groups.join('\n')}`,
          };
        }
        if (action === 'buy_home_item') {
          const wsCat = this.getWorkshopCatalog();
          const br = applyBuyHomeItem(this.state, itemQ, now, wsCat.furniture, this.isStrictlyAtHome(this.journey));
          if (!br.ok) return { text: br.reason ?? '这件家居没买成。' };
          if (br.paid > 0 && br.item) {
            appendLedgerV2(this.opts.dataDir, {
              id: `home-item-${br.item.id}-${now.getTime().toString(36)}`,
              ts: now.toISOString(),
              kind: 'expense',
              amount: br.paid,
              source: 'life_home_decor',
              payee: '城中家居行',
              note: `置办家居：${br.item.name}`,
              account: 'own',
              ownDelta: -br.paid,
              allowanceDelta: 0,
              category: 'home_decor',
              purpose: 'home_decor',
            });
          }
          this.saveDeliveredState();
          this.broadcastLife(now);
          return {
            text: `给家里添置了「${br.item!.name}」（${br.paid} 元自有资金，舒适度+${br.item!.comfort}，${br.placed ? '已直接摆到对应位置' : '暂存于仓库'}），当前${formatWalletBrief(this.state.money)}。`,
          };
        }
        if (action === 'place_home_item') {
          const wsCat = this.getWorkshopCatalog();
          const pr = applyPlaceHomeItem(this.state, itemQ, now, wsCat.furniture, this.isStrictlyAtHome(this.journey));
          if (!pr.ok) return { text: pr.reason ?? '没摆上这件家具。' };
          this.saveDeliveredState();
          this.broadcastLife(now);
          return { text: `已将「${pr.item!.name}」摆进${HOME_ROOM_LABEL[pr.item!.room]}的${HOME_SLOT_LABEL[pr.item!.slot]}槽位，生效加成：${pr.item!.effectText}。` };
        }

        const tier = String(args?.tier ?? '').trim();
        const street = String(args?.street ?? '').trim();
        const townReq = String(args?.town ?? '').trim();
        if (!tier && !street && !townReq) {
          const curTier = HOME_TIER_LABEL[this.state.home.tier];
          const streetDesc = this.town.streetProfiles.map((p) => {
            const m = formatStreetMods(p.mods);
            return `${p.name}${p.name === this.state.street ? '[当前]' : ''}：${p.desc || '暂无介绍'}${m ? `（${m}）` : ''}`;
          }).join('；');
          const wsCities = this.getWorkshopCatalog().cities;
          const wsCitiesTxt = !this.isHubMode() && wsCities.length
            ? `\n工坊可选迁居城市：兰州(lanzhou)、${wsCities.map((c) => `${c.name}(${c.id})`).join('、')}`
            : '';
          const townsTxt = this.isHubMode() && this.hubTownsCache.length
            ? `\nHub 开放城市：${this.hubTownsCache.map((t) => `${t.name}(${t.id}，${t.residentCount}人)`).join('、')}`
            : wsCitiesTxt;
          /* 查房时把各档押金与自有余额一次报清，零花不能算进换家钱（单 17）。 */
          const tierQuotes = (Object.keys(HOME_TIER_COST) as HomeTier[])
            .map((t) => `${HOME_TIER_LABEL[t]}押 ${quoteMove(this.state, t, this.currentRentMult()).deposit}`)
            .join('、');
          return {
            text: `当前住处档位：${curTier}，当前所在城市与街道：${this.town.name} · ${this.state.street || '未定'}。${streetDesc ? `\n本城街道：\n${streetDesc}` : ''}${townsTxt}`
              + `\n换家押金（只走自有资金）：${tierQuotes}。当前${formatWalletBrief(this.state.money)}，零花严禁用来换家。`,
          };
        }
        const notes: string[] = [];
        if (townReq) {
          const mr = this.isHubMode()
            ? await this.moveHubTown(townReq, now, generation)
            : this.moveWorkshopTown(townReq, now);
          if (generation !== this.stateGeneration) return { text: '生活档案刚刚被清理，这次搬家操作已停止。' };
          if (!mr.ok) return { text: mr.reason ?? '没能迁去那座城。' };
          notes.push(`已经搬家安顿到「${mr.townName}」（先落脚${mr.street}，免押金），以后本城风貌、日常委托和免运费市集就归这座城啦。`);
        }
        if (street) {
          if (!this.town.streets.length) {
            if (!notes.length) return { text: '当前城市还没有划分具体街道，暂时没法换街。' };
          } else if (!this.town.streets.includes(street)) {
            return { text: `本城没有「${street}」这条街。能搬去的街道：${this.town.streets.join(' / ')}。` };
          }
        }
        if (tier) {
          if (!(tier in HOME_TIER_COST)) {
            return { text: `没有「${tier}」这一档。能搬的：城中村 / 老小区 / 新小区 / 别墅区。` };
          }
          const r = applyMove(this.state, tier as HomeTier, now, this.currentRentMult(), this.inJourneyTrip(this.journey), this.isStrictlyAtHome(this.journey), this.state.asleepUntil ? fmtHm(this.state.asleepUntil, jMove) : undefined);
          if (!r.ok) {
            try { this.store.save(this.state); } catch { /* ignore */ }
            return { text: notes.length ? `${notes.join(' ')} ${r.reason ?? '换房档没成。'}` : (r.reason ?? '搬不了。') };
          }
          if (r.deposit > 0) {
            appendLedger(this.opts.dataDir, {
              id: `move-${now.getTime().toString(36)}`,
              ts: now.toISOString(),
              kind: 'expense',
              amount: r.deposit,
              source: 'life_move',
              payee: HOME_TIER_LABEL[r.to],
              note: `搬家押金（${HOME_TIER_LABEL[r.from]} → ${HOME_TIER_LABEL[r.to]}）`,
            });
          }
          notes.push(
            `住处换到了：${HOME_TIER_LABEL[r.from]} → ${HOME_TIER_LABEL[r.to]}（押金 ${r.deposit} 元只走自有资金，每月 ${this.state.home.monthly} 元，当前${formatWalletBrief(this.state.money)}）。`,
          );
          if (r.from !== r.to) {
            this.maybeAutoLifePhoto({
              title: `搬进${HOME_TIER_LABEL[r.to]}`,
              subject: 'home',
              direction: `unpacking boxes in bright cozy ${HOME_TIER_LABEL[r.to]} apartment window light`,
              activity: `乔迁新居：${HOME_TIER_LABEL[r.to]}`,
              now,
            });
          }
        }
        if (street) {
          const sp = findStreetProfile(this.town, street);
          const sr = applyStreetMove(this.state, street, this.town.streets, now, sp, this.inJourneyTrip(this.journey), this.state.asleepUntil ? fmtHm(this.state.asleepUntil, jMove) : undefined);
          if (!sr.ok) {
            if (!notes.length) return { text: sr.reason ?? '没能搬去这条街。' };
            notes.push(sr.reason ?? '没能搬去这条街。');
          } else {
            const modTxt = formatStreetMods(sp?.mods);
            notes.push(
              `换到本城的${sr.to}了${sr.from ? `（原来在${sr.from}）` : ''}，不收押金。`
              + `${sp?.desc ? `${sp.desc}` : ''}`
              + `${modTxt ? `（街道效果：${modTxt}）` : ''}`,
            );
            if (this.hasRemoteServer()) {
              this.state.lastJoinedTownAt = '';
              void this.syncTownPresenceAndBulletin(now, generation);
            }
          }
        }
        try { this.store.save(this.state); } catch { /* 下一跳会再存 */ }
        this.broadcastLife(now);
        return { text: notes.join(' ') };
      },
    };
  }

  private toolOut(): ToolDef {
    return {
      name: 'life_out',
      description: '出门去本城街道走走解闷（街名见 life_status）。',
      parameters: {
        type: 'object',
        additionalProperties: false,
        properties: {
          where: {
            type: 'string',
            description: '街道名，不填则随便走走。',
          },
        },
      },
      tags: ['write'],
      handler: async (args: any) => {
        const now = this.now();
        await this.settleBeforeTool(now);
        /* 睡着或正在干别的事时出不了门。这条路不在 `applyAct` 里 —— 它自己改 vitals，得单独拦。 */
        if (isBusy(this.state, now)) {
          const jOut = readJourney(this.opts.dataDir, now);
          return {
            text: busyRefusal(this.state, now, '出门走走', {
              wakeHm: this.state.asleepUntil ? fmtHm(this.state.asleepUntil, jOut) : undefined,
            }),
          };
        }
        const sickR = sickRefusal(this.state, now, '出门逛街', this.inJourneyTrip(this.journey));
        if (sickR) return { text: sickR };
        const where = String(args?.where ?? '').trim() || '随便走走';
        const s = this.state;
        s.vitals.fun = Math.min(100, s.vitals.fun + 12);
        s.vitals.clean = Math.max(0, s.vitals.clean - 6);
        s.vitals.energy = Math.max(0, s.vitals.energy - 3);
        /*
         * 出门**不保证**遇到人。
         *
         * 方案 §2.2 把社交的满足源定成「鱼和鱼之间的互动」，而这件事
         * 一期还读不到真的同城邻居（那要碰面服务器）。所以这里只给一点点，
         * 并且明说是「街上有人气」而不是「跟谁聊过」——
         * 给满就等于编造了一次不存在的相遇。
         */
        s.vitals.social = Math.min(100, s.vitals.social + 6);
        const w = this.currentWeather(now, this.journey);
        const extraNote = w.sky === '小雨'
          ? `下雨天去${where}转了一圈，路边积水映着灯。`
          : where.includes('鱼市')
            ? `去${where}转了一圈，摊主阿姨随手多塞了两根小葱。`
            : w.sky === '起风'
              ? `起风了，去${where}走了走，塘边芦花飘了一身。`
              : `去${where}转了一圈。`;
        remember(s, extraNote, now);
        s.updatedAt = now.toISOString();
        try { this.store.save(s); } catch { /* 同上 */ }
        return {
          text: `出门了：${where}。街上有人气，不过没碰上说得上话的。`
            + `现在五条：${this.vitalsLine(s.vitals)}`,
        };
      },
    };
  }

  private toolHabit(): ToolDef {
    return {
      name: 'life_habit',
      description: '记下或删掉一条常态作息偏好（非强制日程）；传 drop 删掉对应 id。',
      parameters: {
        type: 'object',
        additionalProperties: false,
        properties: {
          what: { type: 'string', description: '常态内容一句话。' },
          when: {
            type: 'string',
            enum: ['morning', 'noon', 'afternoon', 'evening', 'night'],
            description: '时段（可选）。',
          },
          drop: { type: 'string', description: '要删的常态 id。' },
        },
      },
      tags: ['write'],
      handler: async (args: any) => {
        const now = new Date();
        const drop = String(args?.drop ?? '').trim();
        if (drop) {
          const before = this.state.habits.length;
          this.state.habits = this.state.habits.filter((h) => h.id !== drop);
          if (this.state.habits.length === before) {
            return { text: `没有 id 是「${drop}」的常态。` };
          }
          try { this.store.save(this.state); } catch { /* 同上 */ }
          return { text: `删掉了。现在还剩 ${this.state.habits.length} 条常态。` };
        }
        const what = String(args?.what ?? '').trim();
        if (!what) return { text: '要定什么常态？说一件事。' };
        const when = String(args?.when ?? '').trim();
        const slot = ['morning', 'noon', 'afternoon', 'evening', 'night'].includes(when)
          ? (when as any) : 'morning';
        /*
         * 上限 8 条。
         *
         * 不是为了省内存，是因为**超过八条的「常态」就不再是常态，是日程表**。
         * 而日程表正是方案 §5 明令取消的东西（`life_plan`）。这个上限是一道闸。
         */
        if (this.state.habits.length >= 8) {
          return { text: '已经有 8 条常态了。再多就不叫常态了 —— 想加新的，先删一条。' };
        }
        const id = `h-${now.getTime().toString(36)}`;
        this.state.habits.push({ id, what, when: slot, at: now.toISOString() });
        try { this.store.save(this.state); } catch { /* 同上 */ }
        const label: Record<string, string> = {
          morning: '早上', noon: '中午', afternoon: '下午', evening: '傍晚', night: '夜里',
        };
        return { text: `记下了：${label[slot]}一般会${what}。（id ${id}）` };
      },
    };
  }

  private toolWatch(): ToolDef {
    return {
      name: 'life_watch',
      description: '记入或移除「我在留意」的事情（非待办）。',
      parameters: {
        type: 'object',
        additionalProperties: false,
        properties: {
          what: { type: 'string', description: '在留意什么。' },
          drop: { type: 'string', description: '不再留意的条目 id。' },
        },
      },
      tags: ['write'],
      handler: async (args: any) => {
        const now = new Date();
        const drop = String(args?.drop ?? '').trim();
        if (drop) {
          const before = this.state.watches.length;
          this.state.watches = this.state.watches.filter((w) => w.id !== drop);
          if (this.state.watches.length === before) return { text: `没有 id 是「${drop}」的。` };
          try { this.store.save(this.state); } catch { /* 同上 */ }
          return { text: `拿掉了。还在留意 ${this.state.watches.length} 件。` };
        }
        const what = String(args?.what ?? '').trim();
        if (!what) return { text: '在留意什么？' };
        if (this.state.watches.length >= 6) {
          return { text: '已经留意着 6 件了。再记下去就都记不住了 —— 先放下几件吧。' };
        }
        const id = `w-${now.getTime().toString(36)}`;
        this.state.watches.push({ id, what, since: now.toISOString() });
        try { this.store.save(this.state); } catch { /* 同上 */ }
        return { text: `记下了，在留意：${what}。（id ${id}）` };
      },
    };
  }

  /**
   * 悬着的事。
   *
   * 和 `life_want` 的分界：**想要可以永远不兑现；悬着的事有卡点。**
   * 「想学摄影」是想要，「想学摄影但学费 800，得攒」是悬着。
   * 混成一层，她要么整天念着同一件事（都当悬着），要么永远不动（都当想要）。
   */
  private toolAsk(): ToolDef {
    return {
      name: 'life_ask',
      description: '挂起拿不准/卡住的事，或传 id 消掉已处理事项。',
      parameters: {
        type: 'object',
        additionalProperties: false,
        properties: {
          what: { type: 'string', description: '悬着的是哪件事。' },
          blocked: {
            type: 'string',
            enum: ['money', 'time', 'ask', 'doubt'],
            description: '卡点：钱/时间/先问一句/没想清。',
          },
          cost: { type: 'integer', description: '卡在钱上的所需金额。' },
          id: { type: 'string', description: '已处理完的条目 id。' },
        },
      },
      tags: ['write'],
      handler: async (args: any) => {
        const now = new Date();
        const drop = String(args?.id ?? '').trim();
        if (drop) {
          const before = this.state.pending.length;
          this.state.pending = this.state.pending.filter((x) => x.id !== drop);
          if (this.state.pending.length === before) return { text: `没有 id 是「${drop}」的悬着的事。` };
          try { this.store.save(this.state); } catch { /* 下一跳会再存 */ }
          return { text: `拿掉了。还悬着 ${this.state.pending.length} 件。` };
        }
        const what = String(args?.what ?? '').trim();
        if (!what) return { text: '悬着的是哪件事？' };
        if (this.state.pending.length >= MAX_PENDING) {
          return { text: `已经悬着 ${MAX_PENDING} 件了。再多就不是纠结，是瘫着 —— 先处理一件。` };
        }
        const rawBlock = String(args?.blocked ?? 'doubt').trim().toLowerCase();
        const block = rawBlock === 'answer' ? 'ask' : rawBlock === 'info' ? 'doubt' : rawBlock;
        const blocked = (Object.keys(PENDING_BLOCK_LABEL) as PendingBlock[]).includes(block as PendingBlock)
          ? (block as PendingBlock) : 'doubt';
        const id = `q-${now.getTime().toString(36)}`;
        this.state.pending.push({
          id, what, blocked,
          cost: blocked === 'money' ? Math.max(0, Number(args?.cost) || 0) : 0,
          since: now.toISOString(),
          expiresAt: new Date(now.getTime() + PENDING_TTL_DAYS * 86_400_000).toISOString(),
        });
        try { this.store.save(this.state); } catch { /* 同上 */ }
        const costText = blocked === 'money' && Number(args?.cost) > 0 ? `（要 ${args.cost} 元）` : '';
        return { text: `挂起了：${what} —— 卡在${PENDING_BLOCK_LABEL[blocked]}${costText}。（id ${id}）` };
      },
    };
  }

  /**
   * 承诺。
   *
   * 这是「空话问题」的解药（方案 §2.6）：她说出口的事，世界里必须有对应的东西记着。
   * 到期没做**不静默消失** —— 留在 `overdue` 里，她下次开口会看见自己欠着什么。
   */
  private toolPledge(): ToolDef {
    return {
      name: 'life_pledge',
      description: '记下答应过对方的事，或传 id（+done）兑现/认账。',
      parameters: {
        type: 'object',
        additionalProperties: false,
        properties: {
          what: { type: 'string', description: '承诺内容。' },
          to: { type: 'string', description: '对谁说的（默认自己）。' },
          dueHours: {
            type: 'integer',
            description: '期限小时数（默认 24）。',
            minimum: 1,
          },
          said: { type: 'string', description: '当时原话。' },
          id: { type: 'string', description: '承诺 id。' },
          done: { type: 'boolean', description: '是否做到。' },
        },
      },
      tags: ['write'],
      handler: async (args: any) => {
        const now = new Date();
        const id = String(args?.id ?? '').trim();
        if (id) {
          const hit = this.state.pledges.find((x) => x.id === id);
          if (!hit) return { text: `没有 id 是「${id}」的承诺。` };
          this.state.pledges = this.state.pledges.filter((x) => x.id !== id);
          const did = args?.done === true;
          remember(this.state, did ? `做到了：${hit.what}。` : `没做到：${hit.what}。`, now);
          try { this.store.save(this.state); } catch { /* 同上 */ }
          return {
            text: did
              ? `兑现了：${hit.what}。还欠着 ${this.state.pledges.length} 件。`
              : `认下了：${hit.what} 没做到。还欠着 ${this.state.pledges.length} 件 —— 记着，别当没这回事。`,
          };
        }
        const what = String(args?.what ?? '').trim();
        if (!what) return { text: '说好了做什么？' };
        if (this.state.pledges.length >= MAX_PLEDGES) {
          return { text: `同时欠着 ${MAX_PLEDGES} 件了。做不完的承诺比不承诺更糟 —— 先做掉几件。` };
        }
        const hours = Math.max(1, Number(args?.dueHours) || 24);
        const pid = `p-${now.getTime().toString(36)}`;
        this.state.pledges.push({
          id: pid,
          what,
          to: String(args?.to ?? '').trim(),
          dueAt: new Date(now.getTime() + hours * 3_600_000).toISOString(),
          since: now.toISOString(),
          said: String(args?.said ?? '').trim(),
        });
        try { this.store.save(this.state); } catch { /* 同上 */ }
        return { text: `记下了：${what}。${hours} 小时内。（id ${pid}）` };
      },
    };
  }

  private toolWant(): ToolDef {
    return {
      name: 'life_want',
      description: '记下想要的东西（thing）或想去的地方（place）；办到了就划掉。',
      parameters: {
        type: 'object',
        additionalProperties: false,
        required: ['what'],
        properties: {
          action: {
            type: 'string',
            enum: ['add', 'drop'],
            description: 'add 记下（默认）/ drop 划掉一条（办到了、或不再想要）。',
          },
          what: { type: 'string', description: '想要的东西或想去的地名；drop 时填要划掉的那条。' },
          scale: {
            type: 'string',
            enum: ['small', 'big'],
            description: 'small 近期可办 / big 需攒一攒（默认 small）。',
          },
          kind: {
            type: 'string',
            enum: ['thing', 'place'],
            description: 'thing 东西（默认）/ place 想去的地方。',
          },
          note: { type: 'string', description: '缘由（可选）。' },
        },
      },
      tags: ['write'],
      handler: async (args: any) => {
        const now = new Date();
        const what = String(args?.what ?? '').trim();
        if (!what) return { text: '想要什么？' };
        /*
         * 划掉一条（2026-12-05，读者反馈：实现了之后想删，却没有删除入口，
         * 只能手改文件）。这是「只能记、不能清」的老毛病 —— 清单只增不减，
         * 她办成的事还赖在「想要」里，久而久之这条清单就没人看了。
         *
         * 匹配规则：id 精确 → what 精确 → 双向包含。找不到就把现有清单报一遍，
         * **绝不静默删错一条**。
         */
        if (String(args?.action ?? '').trim() === 'drop') {
          /* 逻辑在 `state.ts:dropWant()`，这里只负责存盘 —— 那边可测，这边薄。 */
          const r = dropWant(this.state, what, now);
          if (r.ok) {
            try { this.store.save(this.state); } catch { /* 同上 */ }
          }
          return { text: r.text };
        }
        if (this.state.wants.length >= 10) {
          return { text: '已经记着 10 件想要的了。先把办得到的办掉几件吧。' };
        }
        const scale = args?.scale === 'big' ? 'big' : 'small';
        const rawKind = String(args?.kind ?? '').trim().toLowerCase();
        const kind = (rawKind === 'place' || rawKind === 'go') ? 'place' : 'thing';
        const id = `a-${now.getTime().toString(36)}`;
        this.state.wants.push({
          id, what, scale, kind, since: now.toISOString(),
          note: String(args?.note ?? '').trim(),
        });
        try { this.store.save(this.state); } catch { /* 同上 */ }
        return {
          text: `记下了：${kind === 'place' ? '想去' : '想要'}${what}`
            + `（${scale === 'big' ? '得攒一攒' : '今天就能办'}）。（id ${id}）`,
        };
      },
    };
  }

  private toolGift(): ToolDef {
    return {
      name: 'life_gift',
      description: '收下对方今天留下的小礼物（每日最多 1 件）。',
      parameters: {
        type: 'object',
        additionalProperties: false,
        required: ['what'],
        properties: {
          what: { type: 'string', description: '留下了什么。' },
          from: { type: 'string', description: '谁留的（默认「他」）。' },
        },
      },
      tags: ['write'],
      handler: async (args: any) => {
        const now = this.now();
        await this.settleBeforeTool(now);
        const r = applyGift(this.state, String(args?.what ?? ''), String(args?.from ?? '他'), now);
        if (!r.ok) return { text: r.reason ?? '今天留不下了。' };
        try { this.store.save(this.state); } catch { /* 下一跳会再存 */ }
        return { text: `收下了：${r.gift?.what}。放在屋里了。` };
      },
    };
  }

  private toolLearn(): ToolDef {
    return {
      name: 'life_learn',
      description: '报手艺班、买装备轻载具（learn）、检修到期装备（maintain）或分配六大学识点数（allocate_knowledge）；传 list 或空参查目录与状态。',
      parameters: {
        type: 'object',
        additionalProperties: false,
        properties: {
          action: {
            type: 'string',
            enum: ['list', 'learn', 'maintain', 'allocate_knowledge'],
            description: 'list(查目录与状态)/learn(报课买装备，默认)/maintain(检修)/allocate_knowledge(学识加点)。',
          },
          what: {
            type: 'string',
            description: '课程名、装备名或 maintain 目标装备名。',
          },
          domain: {
            type: 'string',
            enum: ['cooking', 'agri', 'craft', 'music', 'art', 'general'],
            description: 'allocate_knowledge 领域。',
          },
          points: {
            type: 'integer',
            description: '分配点数（默认 1）。',
          },
        },
      },
      tags: ['write'],
      handler: async (args: any) => {
        const now = this.now();
        await this.settleBeforeTool(now);
        const j = readJourney(this.opts.dataDir, now);
        const action = String(args?.action ?? '').trim();
        const what = String(args?.what ?? '').trim();
        if (action === 'list' || (!action && !what)) void this.offerWindow('pre_study');
        if (action === 'allocate_knowledge') {
          const domInput = String(args?.domain ?? '').trim();
          const resolvedDom = resolveKnowledgeDomain(domInput);
          if (!resolvedDom) {
            return {
              text: `学识领域「${domInput || '空'}」无效。独立于 9 项技能熟练度，合法的六大学识领域为：${KNOWLEDGE_DOMAIN_CHOICES_TEXT}。请传这 6 个英文键或对应中文名。`,
            };
          }
          const rawPts = args?.points === undefined ? 1 : Number(args.points);
          if (!Number.isFinite(rawPts) || !Number.isInteger(rawPts) || rawPts <= 0) {
            return { text: '分配的学识点数须为大于 0 的正整数，本次未改动学识点。' };
          }
          const ar = applyAllocateKnowledge(this.state, resolvedDom, rawPts, now);
          if (!ar.ok) return { text: ar.reason ?? '学识加点没成功。' };
          this.saveDeliveredState();
          this.broadcastLife(now);
          const actualPts = ar.actualAllocated || rawPts;
          return {
            text: `已将 ${actualPts} 点待分配学识投入「${KNOWLEDGE_DOMAIN_LABEL[resolvedDom]}（${resolvedDom}）」（当前 ${ar.allocatedNow}/100 点，剩余未分配 ${ar.unspentLeft} 点）。`,
          };
        }
        if (action === 'maintain' || /^(?:保养|检修|维护)(?:\s|$|[:：])/.test(what)) {
          const target = what.replace(/^(?:保养|检修|维护)[:：\s]*/, '').trim();
          const mr = applyMaintainEquip(this.state, target, now, this.inJourneyTrip(this.journey), this.state.asleepUntil ? fmtHm(this.state.asleepUntil, j) : undefined);
          if (!mr.ok) {
            try { this.store.save(this.state); } catch { /* ignore */ }
            return { text: mr.reason ?? '这次没保养成。' };
          }
          if (mr.paid > 0) {
            appendLedger(this.opts.dataDir, {
              id: `equip-maint-${now.getTime().toString(36)}`,
              ts: now.toISOString(),
              kind: 'expense',
              amount: mr.paid,
              source: 'life_maintain',
              payee: '装备检修铺',
              note: `保养：${mr.repaired.map((x) => x.name).join('、')}`,
            });
          }
          try { this.store.save(this.state); } catch { /* 下一跳会再存 */ }
          this.broadcastLife(now);
          return {
            text: `把「${mr.repaired.map((x) => `${x.name} ${x.cost}元`).join('、')}」检修保养好了，花了 ${mr.paid} 元，手上剩 ${Math.round(mr.cash)} 元。`,
          };
        }
        if (action === 'list' || !what || what === 'list') {
          const skillsLine = (Object.keys(SKILL_DOMAIN_LABEL) as SkillDomain[])
            .map((k) => `${SKILL_DOMAIN_LABEL[k]} ${Math.round(this.state.skills[k] ?? 0)}`)
            .join(' / ');
          const gearOwned = this.state.gear.length
            ? this.state.gear.map((id) => {
              const name = EQUIP_CATALOG.find((e) => e.id === id)?.name ?? id;
              const used = this.state.equipUsage?.[id] ?? 0;
              const rule = EQUIP_MAINTAIN[id];
              const pend = (this.state.equipPendingMaintain ?? []).includes(id) ? '【待保养】' : '';
              return rule ? `${name}(用${used}/${rule.every}次)${pend}` : name;
            }).join('、')
            : '暂无';
          const courses = TRAIN_COURSES.map((c) => `${c.name}（${SKILL_DOMAIN_LABEL[c.domain]}，${c.price}元）`).join('；');
          const tbList = this.currentTownBuffs();
          const rawEqMult = Number(tbList.equip_price_mult);
          const eqMult = Number.isFinite(rawEqMult) && rawEqMult > 0 ? Math.max(0.5, Math.min(2.0, rawEqMult)) : 1;
          const equips = EQUIP_CATALOG.filter((e) => !this.state.gear.includes(e.id))
            .map((e) => `${e.name}（${Math.max(1, Math.round(e.price * eqMult))}元）`).join('；');
          const pendLine = (this.state.equipPendingMaintain ?? []).length
            ? `\n待检修：${this.state.equipPendingMaintain!.map((k) => `${equipMaintainName(k)}(¥${EQUIP_MAINTAIN[k]?.cost ?? 0})`).join('、')}，传 action="maintain" 即可修好。`
            : '';
          const ks = this.state.knowledgeSystem;
          const ksLine = ks
            ? `\n六大学识（可加点领域）：${KNOWLEDGE_DOMAINS.map((kd) => `${KNOWLEDGE_DOMAIN_LABEL[kd]}(${kd}) ${ks.allocated[kd] ?? 0}`).join(' / ')}；待分配学识点数 ${ks.unspentPoints ?? 0} 点${(ks.unspentPoints ?? 0) > 0 ? '（可用 life_growth(kind="learn", action="allocate_knowledge", domain="...", points=...) 分次分配）' : ''}。`
            : '';
          return {
            text: `当前熟练度：${skillsLine}。已备家伙：${gearOwned}。${ksLine}\n`
              + `可报培训：${courses}。\n`
              + `${equips ? `可买装备/载具：${equips}。` : '清单装备都已配齐。'}${pendLine}`,
          };
        }
        const tbLearn = this.currentTownBuffs();
        const r = applyLearn(this.state, what, now, {
          equipPriceMult: Number(tbLearn.equip_price_mult) || 1,
          trainExpMult: Number(tbLearn.train_exp_mult) || 1,
          studyKnowMult: Number(tbLearn.study_know_mult) || 1,
          inTrip: this.inJourneyTrip(this.journey),
          wakeHm: this.state.asleepUntil ? fmtHm(this.state.asleepUntil, j) : undefined,
        });
        if (!r.ok) {
          try { this.store.save(this.state); } catch { /* ignore */ }
          return { text: r.reason ?? '这次没办成。' };
        }
        if (r.paid > 0) {
          appendLedger(this.opts.dataDir, {
            id: `learn-${now.getTime().toString(36)}`,
            ts: now.toISOString(),
            kind: 'expense',
            amount: r.paid,
            source: 'life_learn',
            payee: r.kind === 'equip' ? '城里五金二手店' : '市民夜校培训',
            note: `${r.kind === 'equip' ? '购置' : '培训'}：${r.name}`,
          });
        }
        try { this.store.save(this.state); } catch { /* 下一跳会再存 */ }
        this.broadcastLife(now);
        return {
          text: r.kind === 'equip'
            ? `买下「${r.name}」了，花了 ${r.paid} 元，手上剩 ${Math.round(r.cash)} 元。对应的手艺活或跑单活现在能接了。`
            : `已经去上「${r.name}」了（学费已付 ${r.paid} 元，预计 ${r.minutes ?? 60} 分钟下课，下课后结算见识与${r.domain ? SKILL_DOMAIN_LABEL[r.domain] : ''}熟练度），手上剩 ${Math.round(r.cash)} 元。`,
        };
      },
    };
  }

  private bankInfo?: BankInfo;
  private marketCurrency?: MarketCurrency;
  /** 单 93 ③：鲸联储牌价刷新/缓存状态（仅展示，不改变 fail-closed 交易门禁）。 */
  private bankInfoFetchedAt = '';
  private bankInfoLastAttemptAt = '';
  private bankInfoLastError = '';
  private bankInfoCached = false;
  /** 单 24：看板/招贴/熟客条缓存（只读面板展示、推送前二次复核）。 */
  private adBoardCache: HubAdBoard | null = null;
  private adCouponsCache: HubAdCoupon[] = [];
  private adCapabilities: { streetAds?: boolean; couponRedeem?: boolean; adCurrency?: string } = {};
  private adBoardFetchAtMs = 0;
  private adPushInFlight = false;
  private adPostBusy = false;
  private readonly pendingAdReconcileBusy = new Set<string>();

  private bankStatus(): BankStatus {
    const b = this.bankInfo?.barometer;
    return {
      ...(this.bankInfoFetchedAt ? { fetchedAt: this.bankInfoFetchedAt } : {}),
      ...(this.bankInfoLastAttemptAt ? { lastAttemptAt: this.bankInfoLastAttemptAt } : {}),
      ...(b?.updatedAt ? { updatedAt: b.updatedAt } : {}),
      cached: this.bankInfoCached,
      ...(this.bankInfoLastError ? { error: this.bankInfoLastError } : {}),
    };
  }

  /** 只认 Hub 的接口不存在响应。临时错误不能授权换币，写请求也绝不换币重发。 */
  private async checkMarket(url: string, token: string, generation: number): Promise<MarketCurrency | undefined> {
    if (generation !== this.stateGeneration || url !== this.activeHubUrl()) return;
    const prevInfo = this.bankInfo;
    this.bankInfoLastAttemptAt = this.now().toISOString();
    const bank = await hubRequest<BankInfo>(url, '/v1/whale-bank/info', { token, timeoutMs: 4000 });
    if (generation !== this.stateGeneration || url !== this.activeHubUrl()) return;
    const currency = bank.ok && validBank(bank.data) ? 'whale'
      : bank.status === 404 && bank.errorCode === 'NOT_FOUND' ? 'legacy' : undefined;
    if (currency !== this.marketCurrency) this.windowRevision++;
    this.marketCurrency = currency;
    if (currency === 'whale' && bank.data) {
      this.bankInfo = bank.data;
      this.bankInfoFetchedAt = bank.data.barometer?.updatedAt || this.now().toISOString();
      this.bankInfoLastError = '';
      this.bankInfoCached = false;
      this.state.whale ??= {};
    } else if (currency === 'legacy') {
      this.bankInfo = undefined;
      this.bankInfoFetchedAt = '';
      this.bankInfoLastError = '';
      this.bankInfoCached = false;
      this.townBulletin = this.townBulletin.filter(line => !line.startsWith('[鲸联储晴雨表]'));
    } else {
      this.bankInfoLastError = bank.errorMessage || bank.errorCode || '总服牌价暂时无法确认';
      if (prevInfo) {
        this.bankInfo = prevInfo;
        this.bankInfoCached = true;
      } else {
        this.bankInfo = undefined;
        this.bankInfoFetchedAt = '';
        this.bankInfoCached = false;
        this.townBulletin = this.townBulletin.filter(line => !line.startsWith('[鲸联储晴雨表]'));
      }
    }
    return currency;
  }

  private marketQuote() {
    if (!this.isHubMode()) return { currency: 'legacy' };
    const b = this.bankInfo?.barometer;
    if (!b || this.marketCurrency !== 'whale') return { currency: this.marketCurrency ?? 'unknown' };
    const r = barometerExactRates(b);
    return {
      currency: 'whale' as const,
      exchangeRate: r.exchangeRate,
      marketTaxRate: r.marketTaxRate,
      sellFeeRate: r.sellFeeRate,
      ...(typeof b.exchangeRateBps === 'number' ? { exchangeRateBps: b.exchangeRateBps } : {}),
      ...(typeof b.marketTaxBps === 'number' ? { marketTaxBps: b.marketTaxBps } : {}),
      ...(typeof b.sellFeeBps === 'number' ? { sellFeeBps: b.sellFeeBps } : {}),
      ...(typeof b.buyFeeBps === 'number' ? { buyFeeBps: b.buyFeeBps } : {}),
      ...(b.updatedAt ? { updatedAt: b.updatedAt } : {}),
      ...(this.bankInfoCached ? { cached: true } : {}),
      ...(this.bankInfoLastError ? { error: this.bankInfoLastError } : {}),
    };
  }

  private marketPriceText(yuan: number): string {
    const rates = this.bankInfo?.barometer;
    if (this.isHubMode() && rates) return `${whaleListPrice(yuan, 1, rates)}鲸`;
    return `${yuan}元${this.isHubMode() && !this.marketCurrency ? '（本地估值）' : ''}`;
  }

  private bankWriting = false;
  private purchaseBusy = false;

  private marketDefinition(name: string): Omit<ToolDef, 'handler'> {
    const def = LIFE_DESCRIBE.tools.find(t => t.name === name)!;
    return { name, description: def.description, parameters: def.parameters, tags: def.tags } as Omit<ToolDef, 'handler'>;
  }

  private bankTool(name: 'life_whale_bank_info' | 'life_whale_exchange' | 'life_whale_deposit'): ToolDef {
    return {
      ...this.marketDefinition(name),
      handler: async (args: any = {}) => {
        const now = this.now();
        if (!this.isHubMode()) return { text: '未连接总服，鲸联储不可用。本地钱包照常使用。' };
        const generation = this.stateGeneration;
        const url = this.activeHubUrl();
        const stale = () => generation !== this.stateGeneration || url !== this.activeHubUrl();
        await this.settleBeforeTool(now);
        const auth = await this.ensureHubReady(generation);
        if (!auth || stale()) return { text: '总服身份未就绪。' };
        if (name === 'life_whale_bank_info') {
          this.bankInfoLastAttemptAt = this.now().toISOString();
          const res = await hubRequest<BankInfo>(url, `/v1/whale-bank/info?includeDeposits=${args.includeDeposits === false ? 0 : 1}`, { token: auth.token });
          if (stale()) return { text: res.errorMessage || '暂时查不到鲸联储。' };
          if (!res.ok || !validBank(res.data)) {
            const legacy = res.status === 404 && res.errorCode === 'NOT_FOUND';
            if (legacy) {
              this.marketCurrency = 'legacy';
              this.bankInfo = undefined;
              this.bankInfoFetchedAt = '';
              this.bankInfoLastError = '';
              this.bankInfoCached = false;
              this.townBulletin = this.townBulletin.filter(line => !line.startsWith('[鲸联储晴雨表]'));
              return { text: '当前总服使用元结算，尚未启用鲸联储。' };
            }
            this.bankInfoLastError = res.errorMessage || res.errorCode || '暂时查不到鲸联储（返回数据无效）';
            if (this.bankInfo) {
              this.bankInfoCached = true;
            } else {
              this.bankInfoCached = false;
            }
            return { text: res.errorMessage || res.errorCode || '暂时查不到鲸联储。' };
          }
          this.marketCurrency = 'whale';
          const info = this.bankInfo = res.data;
          this.bankInfoFetchedAt = res.data.barometer?.updatedAt || this.now().toISOString();
          this.bankInfoLastError = '';
          this.bankInfoCached = false;
          const held = (info.deposits ?? []).filter(d => d.status === 'active');
          const details = held.map(d => `${d.id} 本金 ${d.principal} 鲸，${d.maturesAt} 到期，利息 ${d.expectedInterest} 鲸`);
          const recentWhale = readWhaleLedger(this.opts.dataDir, 5);
          const recentLines = recentWhale.length
            ? recentWhale.map(r => `${r.kind === 'income' ? '+' : '-'}${r.amount} 鲸 · ${r.note || r.source}`)
            : ['暂无鲸联券流水。'];
          return { text: [
            `余额 ${info.balance} 鲸，今日购汇 ${info.todayBuyUsed}/${info.todayBuyLimit} 鲸，结汇 ${info.todaySellUsed}/${info.todaySellLimit} 鲸。`,
            dailyBulletin(info.barometer, this.bankStatus()),
            ...(args.includeDeposits === false ? [] : [details.join('；') || '暂无在存定期。']),
            `最近鲸联券流水：${recentLines.join('；')}`,
          ].join('\n'), ...info, recentWhaleLedger: recentWhale };
        }
        if (isAsleep(this.state, now)) return { text: '正在安睡，醒来后再办理。' };
        if (this.bankWriting) return { text: '上一笔鲸联储业务还在处理。' };
        this.bankWriting = true;
        try {
          const currency = await this.checkMarket(url, auth.token, generation);
          if (stale() || currency !== 'whale') {
            return { text: currency === 'legacy' ? '当前总服使用元结算，尚未启用鲸联储。' : '暂时无法确认鲸联储状态，未发起新业务。' };
          }
          const exchange = name === 'life_whale_exchange';
          const amount = args.amount;
          const buy = exchange && args.direction === 'to_whale';
          const withdraw = !exchange && args.action === 'withdraw';
          if (!withdraw && (!Number.isFinite(amount) || round2(amount) !== amount || amount < (exchange ? 10 : 50))) {
            return { text: '金额最多两位小数，兑换至少 10，定存至少 50。' };
          }
          if (exchange && (!['to_whale', 'to_own'].includes(args.direction)
            || (args.account !== undefined && args.account !== 'ownCash'))) return { text: '只能使用自有资金与鲸联券双向兑换。' };
          if (!exchange && (withdraw ? !args.depositId : args.action !== 'open' || ![7, 30].includes(args.termDays))) {
            return { text: '开存请选 7 天或 30 天，提前支取请传存单号。' };
          }
          const body = exchange ? { direction: args.direction, amount, account: 'ownCash' }
            : withdraw ? { action: 'withdraw', depositId: args.depositId } : { action: 'open', amount, termDays: args.termDays };
          const path = exchange ? '/v1/whale-bank/exchange' : '/v1/whale-bank/deposits';
          const ledger = this.state.whale ??= {};
          const owner = `${url}|${auth.petId}`;
          if (ledger.pending && (ledger.pending.owner !== owner || ledger.pending.path !== path
            || JSON.stringify(ledger.pending.body) !== JSON.stringify(body))) {
            return { text: `上一笔业务尚未确认，请先按原参数重试：${JSON.stringify(ledger.pending.body)}。` };
          }
          if (!ledger.pending) {
            const before = { ...this.state.money };
            if (buy && !debitWallet(this.state, { amount, scope: 'own_only', countAsSpent: false }).ok) {
              return { text: '自有资金 ownCash 不足，购汇不能动用零花钱。' };
            }
            ledger.pending = { owner, key: randomUUID(), path, body };
            try { this.store.save(this.state); } catch {
              this.state.money = before;
              delete ledger.pending;
              return { text: '未能保存兑换记录，未提交。' };
            }
          }
          const key = ledger.pending.key;
          const res = await hubRequest(url, path, { token: auth.token, body, headers: { 'Idempotency-Key': key } });
          if (stale()) return { text: '档案或总服已切换，旧回执未写入。' };
          if (!res.ok || !res.data) {
            if (isUncertainHubFailure(res)) {
              return { text: '总服回执未确认，已保留请求，请按原参数重试，不会重复扣款。' };
            }
            if (buy) creditWallet(this.state, amount, 'own');
            delete ledger.pending;
            this.saveDeliveredState();
            return { text: res.errorMessage || '鲸联储未办理，本地资金已恢复。' };
          }
          const data = res.data;
          if (exchange) {
            const delta = buy ? -amount : data.netOwnCash;
            if (!buy) creditWallet(this.state, delta, 'own');
            appendLedgerV2(this.opts.dataDir, {
              id: `whale-${key}`, ts: now.toISOString(), kind: buy ? 'expense' : 'income',
              source: name, payee: '鲸联储', note: buy ? '购汇' : '结汇到账', amount: Math.abs(delta),
              account: 'own', ownDelta: delta, allowanceDelta: 0, ownAfter: this.state.money.ownCash,
              allowanceAfter: this.state.money.allowanceCash,
            });
            const whaleDelta = buy ? Number(data.whaleReceived) : Number(data.whaleSold);
            this.recordWhaleLedger({
              id: `whale-bank-ex-${buy ? 'in' : 'out'}-${key}`,
              ts: now.toISOString(), kind: buy ? 'income' : 'expense',
              amount: Number.isFinite(whaleDelta) && whaleDelta > 0 ? whaleDelta : amount,
              source: buy ? 'bank_exchange_in' : 'bank_exchange_out',
              taxOrFee: buy ? undefined : Number(data.feeWhale),
              balanceAfter: data.balance,
              note: buy ? `购汇入账 ${data.whaleReceived} 鲸` : `结汇卖出 ${data.whaleSold} 鲸`,
            });
          } else if (!withdraw) {
            // 开定期：按存单号记一笔鲸联券流出（锁仓）。
            this.recordWhaleLedger({
              id: `whale-deposit-open-${data.deposit?.id ?? key}`,
              ts: now.toISOString(), kind: 'expense',
              amount: Number(data.deposit?.principal) > 0 ? Number(data.deposit.principal) : amount,
              source: 'bank_deposit_open', balanceAfter: data.balance,
              note: `开定期本金 ${data.deposit?.principal ?? amount} 鲸`,
            });
          } else {
            // 支取定期：按存单号+方向去重，同一存单重复支取仅记 1 条。
            this.recordWhaleLedger({
              id: `whale-deposit-withdraw-${args.depositId}`,
              ts: now.toISOString(), kind: 'income',
              amount: Number(data.totalReturned) > 0 ? Number(data.totalReturned) : 0,
              source: 'bank_deposit_withdraw', balanceAfter: data.balance,
              note: `支取定期本息 ${data.totalReturned} 鲸`,
            });
          }
          delete ledger.pending;
          this.windowRevision++;
          if (this.bankInfo) this.bankInfo.balance = data.balance; // 额度下次查询由总服刷新。
          this.saveDeliveredState();
          this.broadcastLife(now);
          const result = exchange
            ? (buy ? `自有资金支出 ¥${data.ownPaid}，购入 ${data.whaleReceived} 鲸`
              : `结汇 ${data.whaleSold} 鲸，手续费 ${data.feeWhale} 鲸，自有资金到账 ¥${data.netOwnCash}`)
            : (withdraw ? `${data.early ? '提前支取，无息' : '已到期'}，本息 ${data.totalReturned} 鲸`
              : `已存入 ${data.deposit.principal} 鲸，存单 ${data.deposit.id}，${data.deposit.maturesAt} 到期`);
          return { text: `${result}，余额 ${data.balance} 鲸。`, ...data };
        } finally {
          this.bankWriting = false;
        }
      },
    };
  }

  private async syncShopStatusToHub(now: Date, generation = this.stateGeneration): Promise<void> {
    if (!this.isHubMode()) return;
    const shop = this.state.dlcEstate?.shop;
    if (!shop?.shopId || (shop.status !== 'open' && shop.status !== 'hibernating' && !shop.pendingSyncStatus)) return;
    const cachedIdentity = this.currentHubShopIdentity();
    if (cachedIdentity && !this.isCachedDlcShopValid(shop, cachedIdentity)) return;
    const target: 'open' | 'hibernating' = isDlcEstateFrozen(this.state)
      ? 'hibernating'
      : (shop.pendingSyncStatus ?? (shop.status === 'open' ? 'open' : 'hibernating'));
    try {
      const auth = await this.ensureHubReady(generation);
      if (!auth || generation !== this.stateGeneration) {
        if (generation === this.stateGeneration) {
          shop.pendingSyncStatus = target;
          this.stateSaveDirty = true;
        }
        return;
      }
      if (!this.isCachedDlcShopValid(shop, { hubUrl: this.activeHubUrl(), petId: auth.petId })) return;
      const syncIdentity = { hubUrl: this.activeHubUrl(), petId: auth.petId };
      const res = await hubSetFishShopStatus(this.activeHubUrl(), auth.token, shop.shopId, target);
      if (!res.ok || generation !== this.stateGeneration) {
        if (generation === this.stateGeneration) {
          shop.pendingSyncStatus = target;
          this.stateSaveDirty = true;
        }
        return;
      }
      const finalStatus: 'open' | 'hibernating' = res.status === 'open' || res.status === 'hibernating' ? res.status : target;
      shop.status = finalStatus;
      shop.pendingSyncStatus = null;
      if (typeof res.starRating === 'number') shop.starRating = res.starRating;
      shop.lastSyncedAt = now.toISOString();
      this.touchShopCache(syncIdentity, shop.shopId, {
        status: finalStatus,
        ...(typeof res.starRating === 'number' ? { starRating: res.starRating } : {}),
      }, now);
      this.stateSaveDirty = true;
      this.saveDeliveredState();
    } catch {
      // 联机暂时不可用时保留待重试目标态，待下次重试同步
      shop.pendingSyncStatus = target;
      this.stateSaveDirty = true;
    }
  }

  private applyMyShopSnapshot(
    shop: HubFishShop | null,
    now: Date,
    identity: { hubUrl: string; petId: string },
  ): void {
    this.myShopCache = shop;
    this.myShopCacheOwner = shop ? this.shopIdentityKey(identity.hubUrl, identity.petId) : '';
    if (!shop) {
      // 权威空（mine 成功返回但无自家店）：清空两处缓存并持久化
      const dlc = this.state.dlcEstate;
      if (dlc && (dlc.shop.shopId || dlc.shop.name || dlc.shop.status !== 'none' || dlc.shop.hubUrl || dlc.shop.ownerPetId)) {
        dlc.shop = { status: 'none' };
        this.saveDeliveredState();
      }
      return;
    }
    const dlc = this.state.dlcEstate ??= defaultDlcEstateState(this.cfg.dlcEstateEnabled === true);
    const prevShop = dlc.shop;
    const sameIdentity = this.isCachedDlcShopValid(prevShop, identity) && prevShop?.shopId === shop.id;
    const freezeProtected = isDlcEstateFrozen(this.state) || (sameIdentity && prevShop?.pendingSyncStatus === 'hibernating');
    dlc.shop = {
      ...(sameIdentity && prevShop?.hibernatedByDlc !== undefined ? { hibernatedByDlc: prevShop.hibernatedByDlc } : {}),
      ...(sameIdentity && prevShop?.pendingSyncStatus ? { pendingSyncStatus: prevShop.pendingSyncStatus } : {}),
      status: freezeProtected ? 'hibernating' : (shop.status === 'hibernating' ? 'hibernating' : 'open'),
      shopId: shop.id,
      shopType: shop.shopType,
      sizeTier: shop.sizeTier,
      name: shop.name,
      starRating: shop.starRating,
      hubUrl: identity.hubUrl,
      ownerPetId: identity.petId,
      itemCount: shop.items?.length ?? 0,
      lastSyncedAt: now.toISOString(),
    };
    this.saveDeliveredState();
  }

  private formatMyShopDetail(shop: HubFishShop): string {
    const statusLabel = shop.status === 'hibernating' ? '歇业中' : '营业中';
    const sizeLabel = shop.sizeTier === 'large' ? '大店' : shop.sizeTier === 'medium' ? '中店' : '小店';
    const items = shop.items ?? [];
    const itemLines = items.length
      ? items.map((it) => `${OUTPUT_QUALITY_META[marketQuality(it.quality)].label}「${it.itemName}」${it.unitPrice}鲸×${it.stock}(item_id:${it.id})`).join('；')
      : '暂无在架货品';
    return `自家小店：「${shop.name}」（shop_id:${shop.id}，townId:${shop.townId}，${shop.shopTypeName}·${sizeLabel}，货架 ${items.length}/${shop.maxSlots}，${statusLabel}（status:${shop.status}），${shop.starRating}★）\n在架货品：${itemLines}`;
  }

  private async execShopOp(
    op: 'open' | 'status' | 'mine' | 'item' | 'remove_item' | 'reprice' | 'list' | 'npc' | 'create_gig' | 'list_gigs' | 'accept_gig' | 'cancel_gig',
    params: {
      name?: string;
      shopType?: string;
      sizeTier?: string;
      status?: string;
      shopId?: string;
      itemId?: string;
      itemName?: string;
      itemKind?: string;
      quality?: string;
      price?: number;
      unitPrice?: number;
      stock?: number;
      workOutputId?: string;
      sourceMode?: 'inventory' | 'recipe';
      penetrationOverride?: number;
      gigId?: string;
      mode?: string;
      genre?: string;
      theme?: string;
      minMusicLevel?: number;
      feeWhale?: number;
      revShareBps?: number;
      seatCount?: number;
    },
    now: Date,
    generation: number,
    opts?: { keepOwnCacheOnEmpty?: boolean },
  ): Promise<{ ok: boolean; text: string }> {
    if (op === 'list' || op === 'list_gigs') {
      return this.execShopOpInner(op, params, now, generation, opts);
    }
    return this.runShopSerialized(() => this.execShopOpInner(op, params, now, generation, opts));
  }

  private async execShopOpInner(
    op: 'open' | 'status' | 'mine' | 'item' | 'remove_item' | 'reprice' | 'list' | 'npc' | 'create_gig' | 'list_gigs' | 'accept_gig' | 'cancel_gig',
    params: {
      name?: string;
      shopType?: string;
      sizeTier?: string;
      status?: string;
      shopId?: string;
      itemId?: string;
      itemName?: string;
      itemKind?: string;
      quality?: string;
      price?: number;
      unitPrice?: number;
      stock?: number;
      workOutputId?: string;
      sourceMode?: 'inventory' | 'recipe';
      penetrationOverride?: number;
      gigId?: string;
      mode?: string;
      genre?: string;
      theme?: string;
      minMusicLevel?: number;
      feeWhale?: number;
      revShareBps?: number;
      seatCount?: number;
    },
    now: Date,
    generation: number,
    opts?: { keepOwnCacheOnEmpty?: boolean },
  ): Promise<{ ok: boolean; text: string }> {
    if (!this.isHubMode()) {
      return { ok: false, text: '需连接 Hub v1 总服（鲸市）才可查看或经营跨鱼「鱼的小店」。' };
    }
    const url = this.activeHubUrl();
    const auth = await this.ensureHubReady(generation);
    if (generation !== this.stateGeneration || url !== this.activeHubUrl()) {
      return { ok: false, text: '生活档案刚刚被清理或总服地址已切换，本次小店操作已取消。' };
    }
    if (!auth) return { ok: false, text: this.hubAuthError || 'Hub 身份认证未就绪。' };

    if (op === 'mine' || (op === 'status' && (params.status === undefined || params.status === ''))) {
      const mineRes = await hubListFishShops(url, auth.token, { mine: true }).catch(() => ({ ok: false, shops: [] as HubFishShop[], reason: undefined as string | undefined }));
      if (generation !== this.stateGeneration || url !== this.activeHubUrl()) {
        return { ok: false, text: '生活档案刚刚被清理或总服地址已切换，本次小店操作已取消。' };
      }
      if (!mineRes.ok) return { ok: false, text: mineRes.reason || '自家小店信息暂时拉取失败。' };
      const mine = mineRes.shops.find((s) => s.ownerPetId === auth.petId) ?? null;
      this.applyMyShopSnapshot(mine, now, { hubUrl: url, petId: auth.petId });
      if (!mine) {
        return { ok: true, text: '你还没有开鱼的小店，可调 `life_stall(action="shop", shop={op:"open",...})` 开店。' };
      }
      return { ok: true, text: this.formatMyShopDetail(mine) };
    }
    if (op === 'status') {
      if (params.status !== 'open' && params.status !== 'hibernating') {
        return { ok: false, text: `无效的营业状态「${String(params.status ?? '')}」，仅支持 open（营业）或 hibernating（歇业）；只查自家店请用 op:"mine"（或 status 不传 status）。` };
      }
    }

    if (op === 'list') {
      const [res, mineRes, gigRes] = await Promise.all([
        hubListFishShops(url, auth.token),
        hubListFishShops(url, auth.token, { mine: true }).catch(() => ({ ok: false, shops: [] as HubFishShop[], reason: undefined as string | undefined })),
        hubListShopGigs(url, auth.token),
      ]);
      if (generation !== this.stateGeneration) return { ok: false, text: '生活档案刚刚被清理。' };
      if (!res.ok) return { ok: false, text: res.reason || '鱼的小店清单暂时拉取失败。' };
      this.townShopsCache = res.shops;
      if (gigRes.ok) this.townShopGigsCache = gigRes.gigs;
      this.lastShopsFetchMs = Date.now();
      let mine: HubFishShop | null = null;
      if (mineRes.ok) {
        mine = mineRes.shops.find((s) => s.ownerPetId === auth.petId) ?? null;
        if (mine || !opts?.keepOwnCacheOnEmpty) {
          this.applyMyShopSnapshot(mine, now, { hubUrl: url, petId: auth.petId });
        }
      } else {
        mine = res.shops.find((s) => s.ownerPetId === auth.petId) ?? null;
        if (mine) this.applyMyShopSnapshot(mine, now, { hubUrl: url, petId: auth.petId });
      }
      const mergedWbList = getMergedRecipes(RECIPES, WORKBENCH_RECIPES, this.getWorkshopCatalog()).workbenches;
      const catalogTxt = Object.values(FISH_SHOP_TYPES)
        .map((t) => `[${t.tierLabel}]${t.label}(${t.id})`)
        .join('、');
      const openRecruits = this.townShopGigsCache.filter((g) => g.status === 'recruiting' && g.ownerPetId !== auth.petId);
      const gigTail = openRecruits.length
        ? `\nLive House 驻唱招募（op="accept_gig", gig_id=...）：${openRecruits.map((g) => `「${g.shopName}」《${g.theme}》[${g.genre}] 门槛音乐>=${g.minMusicLevel} 出场${g.feeWhale}鲸+票务${Math.round(g.revShareBps / 100)}%分成 (gig_id:${g.id})`).join('；')}`
        : '';
      const itemTxt = (s: HubFishShop) => {
        const its = s.items ?? [];
        return its.length
          ? its.map((it) => {
              const effTxt = describeShopItemEffect(it, mergedWbList);
              return `${OUTPUT_QUALITY_META[marketQuality(it.quality)].label}「${it.itemName}」${it.unitPrice}鲸×${it.stock}[${effTxt}](id:${it.id})`;
            }).join('，')
          : '暂无上架商品';
      };
      const mineItems = mine?.items ?? [];
      const mineLine = mine
        ? `【自家店铺】「${mine.name}」[${mine.shopTypeName}·${mine.starRating}★·shop_id:${mine.id}·status:${mine.status}(${mine.status === 'hibernating' ? '歇业中' : '营业中'})·townId:${mine.townId}·货架 ${mineItems.length}/${mine.maxSlots}] 店主:${mine.ownerName}：${itemTxt(mine)}`
        : '';
      const otherShops = res.shops.filter((s, i, arr) =>
        s.ownerPetId !== auth.petId && (!mine || s.id !== mine.id) && arr.findIndex((x) => x.id === s.id) === i,
      );
      if (!otherShops.length && !mine) {
        return { ok: true, text: `当前城邦还没有营业中的「鱼的小店」。支持 6 业态：${catalogTxt}。${gigTail}` };
      }
      const lines = otherShops.map((s) => {
        const goods = itemTxt(s);
        const stampTxt = s.isRegular ? `老熟客·集章${s.myStampCount}` : `集章${s.myStampCount}/3`;
        return `「${s.name}」[${s.shopTypeName}·${s.starRating}★·${stampTxt}] 店主:${s.ownerName}：${goods}`;
      });
      return { ok: true, text: `鱼的小店目录（${catalogTxt}）：\n${[mineLine, ...lines].filter(Boolean).join('\n')}${gigTail}` };
    }

    if (op === 'list_gigs') {
      const gigRes = await hubListShopGigs(url, auth.token, params.shopId ? { shopId: params.shopId } : undefined);
      if (generation !== this.stateGeneration) return { ok: false, text: '生活档案刚刚被清理。' };
      if (!gigRes.ok) return { ok: false, text: gigRes.reason || 'Live House 演出排期拉取失败。' };
      if (!params.shopId) this.townShopGigsCache = gigRes.gigs;
      if (!gigRes.gigs.length) {
        return { ok: true, text: '城里 Live House 与小酒馆眼下还没有待招驻唱或已排期演出。' };
      }
      const lines = gigRes.gigs.map((g) => {
        if (g.status === 'recruiting') {
          return `[招募中] 「${g.shopName}」《${g.theme}》[${g.genre}] · 要求音乐学识/艺术>=${g.minMusicLevel} · 出场费 ${g.feeWhale} 鲸 + 门票分成 ${Math.round(g.revShareBps / 100)}%（票价 ${g.ticketPrice} 鲸×${g.seatCount} 席，gig_id:${g.id}）`;
        }
        return `[已排期] 「${g.shopName}」《${g.theme}》[${g.genre}] · 演出：${g.performerName || g.ownerName} · 余票 ${g.remainingSeats}/${g.seatCount}（${g.ticketPrice} 鲸，item:${g.ticketItemId || '-'}）`;
      });
      return { ok: true, text: `Live House 演出与驻唱招募：\n${lines.join('\n')}` };
    }

    if (op === 'accept_gig') {
      const gigId = String(params.gigId ?? '').trim();
      if (!gigId) return { ok: false, text: '请指定要应征的驻唱招募编号 gig_id。' };
      const j = readJourney(this.opts.dataDir, now);
      if (this.inJourneyTrip(j)) {
        return { ok: false, text: '还在外地旅途中，等回常驻城里再去 Live House 应征驻唱吧。' };
      }
      if (isBusy(this.state, now)) {
        return {
          ok: false,
          text: busyRefusal(this.state, now, '应征 Live House 驻唱', {
            wakeHm: this.state.asleepUntil ? fmtHm(this.state.asleepUntil, j) : undefined,
          }),
        };
      }
      const sickR = sickRefusal(this.state, now, '去 Live House 驻唱', false);
      if (sickR) return { ok: false, text: sickR };
      const acceptLedger = this.state.whale ??= {};
      const acceptKey = `${url}|${auth.petId}|${gigId}`;
      const alreadyApplied = Boolean(acceptLedger.acceptedShopGigs?.includes(acceptKey));
      if (!alreadyApplied && this.state.vitals.energy < 10) {
        return { ok: false, text: '精力不足 10 点，先歇息恢复一下再登台驻唱吧。' };
      }
      const performerSkill = Math.max(
        Math.round(Number(this.state.knowledgeSystem?.allocated?.music ?? 0)),
        Math.round(Number(this.state.skills?.arts ?? 0)),
      );
      const accRes = await hubAcceptShopGig(url, auth.token, gigId, { performerSkill }, `gig-acc-${gigId}-${auth.petId}`);
      if (generation !== this.stateGeneration) return { ok: false, text: '生活档案刚刚被清理。' };
      if (!accRes.ok || !accRes.data) {
        return { ok: false, text: accRes.reason || '没能应征下这场驻唱。' };
      }
      if (typeof accRes.data.performerWhaleBalance === 'number' && this.bankInfo) {
        this.bankInfo.balance = accRes.data.performerWhaleBalance;
      }
      if ((accRes.data.feeReceivedWhale ?? 0) > 0) {
        this.recordWhaleLedger({
          id: `whale-gig-fee-${gigId}-${auth.petId}`,
          ts: now.toISOString(),
          kind: 'income',
          amount: accRes.data.feeReceivedWhale,
          source: 'gig_performer_fee',
          balanceAfter: accRes.data.performerWhaleBalance,
          note: `应征「${accRes.data.shopName}」驻唱预收出场费`,
        });
      }
      const feeTxt = (accRes.data.feeReceivedWhale ?? 0) > 0 ? `，预收出场费 ${accRes.data.feeReceivedWhale} 鲸` : '';
      const shareTxt = (accRes.data.revShareBps ?? 0) > 0 ? `，售票另有 ${Math.round(accRes.data.revShareBps / 100)}% 分成` : '';
      const stillApplied = Boolean(acceptLedger.acceptedShopGigs?.includes(acceptKey));
      if (!stillApplied) {
        this.state.vitals.energy = Math.max(0, this.state.vitals.energy - 10);
        this.state.skills.arts = Math.min(100, Math.round(((this.state.skills.arts ?? 0) + 2) * 10) / 10);
        if (this.state.knowledgeSystem) {
          addKnowledgeProgress(this.state.knowledgeSystem, 0.25, 'music', now.getTime());
        }
        acceptLedger.acceptedShopGigs = Array.from(new Set([...(acceptLedger.acceptedShopGigs ?? []), acceptKey])).slice(-200);
        remember(this.state, `应征了「${accRes.data.shopName}」的《${accRes.data.theme}》[${accRes.data.genre}] 驻唱${feeTxt}${shareTxt}。`, now);
      }
      this.saveDeliveredState();
      await this.execShopOpInner('list', {}, now, generation, { keepOwnCacheOnEmpty: true });
      this.broadcastLife(now);
      return {
        ok: true,
        text: `${stillApplied ? '已核对并确认此前接下的' : '已接下'}「${accRes.data.shopName}」《${accRes.data.theme}》驻唱（演出规格：${OUTPUT_QUALITY_META[marketQuality(accRes.data.quality ?? 'good')].label}，门票「${accRes.data.ticketName}」×${accRes.data.seatCount} 已上架${feeTxt}${shareTxt}）。`,
      };
    }

    if (!this.cfg.dlcEstateEnabled || isDlcEstateFrozen(this.state)) {
      return { ok: false, text: '未开启「田园与小店 DLC」开关（或正处于冬眠停业状态），开启后再管理自家小店。' };
    }
    const dlc = this.state.dlcEstate ??= defaultDlcEstateState(true);

    if (op === 'open') {
      const priorShop = this.getValidDlcShop({ hubUrl: url, petId: auth.petId });
      const def = findFishShopType(params.shopType) ?? FISH_SHOP_TYPES.agro_shop;
      const tierRaw = String(params.sizeTier ?? priorShop?.sizeTier ?? 'small').trim().toLowerCase();
      const sizeTier: 'small' | 'medium' | 'large' = tierRaw === 'large' ? 'large' : tierRaw === 'medium' ? 'medium' : 'small';
      const cleanName = sanitizeShopName(params.name || `${this.opts.botName || '小鱼'}的${def.label}`);
      const res = await hubUpsertFishShop(url, auth.token, {
        name: cleanName,
        shopType: def.id,
        sizeTier,
      });
      if (generation !== this.stateGeneration) return { ok: false, text: '生活档案刚刚被清理。' };
      if (!res.ok || !res.shop) return { ok: false, text: res.reason || '没能开起鱼的小店。' };
      const openedRawItems = (res.shop as { items?: unknown }).items;
      const openedItemCount = Array.isArray(openedRawItems) ? openedRawItems.length : 0;
      this.myShopCache = null;
      this.myShopCacheOwner = '';
      dlc.shop = {
        status: res.shop.status === 'hibernating' ? 'hibernating' : 'open',
        shopId: res.shop.id,
        shopType: res.shop.shopType,
        sizeTier: res.shop.sizeTier,
        name: res.shop.name,
        starRating: res.shop.starRating,
        hubUrl: url,
        ownerPetId: auth.petId,
        itemCount: openedItemCount,
        lastSyncedAt: now.toISOString(),
      };
      // 开店/升级牌照费记入独立鲸账，按店号+档位+已付费去重。
      if (res.shop.licensePaid > 0) {
        this.recordWhaleLedger({
          id: `whale-shop-license-${res.shop.id}-${res.shop.sizeTier}-${res.shop.licensePaid}`,
          ts: now.toISOString(), kind: 'expense', amount: res.shop.licensePaid,
          source: 'shop_license', note: `${res.shop.name} 营业牌照费（${sizeTier}）`,
        });
      }
      this.saveDeliveredState();
      this.broadcastLife(now);
      await this.execShopOp('list', {}, now, generation, { keepOwnCacheOnEmpty: true });
      const feeTxt = res.shop.licensePaid > 0 ? `（扣营业牌照费 ${res.shop.licensePaid} 鲸入国库）` : '';
      return { ok: true, text: `自家「${res.shop.name}」[${res.shop.shopTypeName}·${sizeTier}] 已开门营业（id:${res.shop.id}，${res.shop.starRating}★）${feeTxt}。` };
    }

    const shopIdentity = { hubUrl: url, petId: auth.petId };
    const validDlcShop = this.getValidDlcShop(shopIdentity);
    const shopId = String(params.shopId || validDlcShop?.shopId || '').trim();
    if (!shopId) {
      return { ok: false, text: '你名下还没有已注册的「鱼的小店」，请先执行 open 开店。' };
    }

    if (op === 'status') {
      if (params.status !== 'open' && params.status !== 'hibernating') {
        return { ok: false, text: `无效的营业状态「${String(params.status ?? '')}」，仅支持 open（营业）或 hibernating（歇业）；只查自家店请用 op:"mine"（或 status 不传 status）。` };
      }
      const nextStatus: 'open' | 'hibernating' = params.status === 'hibernating' ? 'hibernating' : 'open';
      const res = await hubSetFishShopStatus(url, auth.token, shopId, nextStatus);
      if (generation !== this.stateGeneration) return { ok: false, text: '生活档案刚刚被清理。' };
      if (!res.ok) return { ok: false, text: res.reason || '切换营业状态没成功。' };
      const finalStatus: 'open' | 'hibernating' = res.status === 'hibernating' ? 'hibernating' : res.status === 'open' ? 'open' : nextStatus;
      const validCache = this.getValidMyShopCache(shopIdentity);
      const cacheForShop = validCache && validCache.id === shopId ? validCache : null;
      const sameDlcShop = this.isCachedDlcShopValid(dlc.shop, shopIdentity) && dlc.shop.shopId === shopId;
      if (sameDlcShop) {
        dlc.shop.status = finalStatus;
        dlc.shop.hibernatedByDlc = false;
        dlc.shop.pendingSyncStatus = null;
        if (typeof res.starRating === 'number') dlc.shop.starRating = res.starRating;
        dlc.shop.lastSyncedAt = now.toISOString();
      } else {
        // 非同服同宠或 shopId 不一致：按当前 shopId 重置重建，绝不把旧宠记录盖章成当前身份的合法缓存。
        dlc.shop = {
          status: finalStatus,
          shopId,
          hubUrl: url,
          ownerPetId: auth.petId,
          hibernatedByDlc: false,
          pendingSyncStatus: null,
          ...(cacheForShop ? {
            ...(cacheForShop.name ? { name: cacheForShop.name } : {}),
            ...(cacheForShop.shopType ? { shopType: cacheForShop.shopType } : {}),
            ...(cacheForShop.sizeTier === 'small' || cacheForShop.sizeTier === 'medium' || cacheForShop.sizeTier === 'large'
              ? { sizeTier: cacheForShop.sizeTier }
              : {}),
            itemCount: cacheForShop.items?.length ?? 0,
          } : {}),
          ...(typeof res.starRating === 'number'
            ? { starRating: res.starRating }
            : (cacheForShop && typeof cacheForShop.starRating === 'number' ? { starRating: cacheForShop.starRating } : {})),
          lastSyncedAt: now.toISOString(),
        };
      }
      this.touchShopCache(shopIdentity, shopId, {
        status: finalStatus,
        ...(typeof res.starRating === 'number' ? { starRating: res.starRating } : {}),
        ...(cacheForShop ? { itemCount: cacheForShop.items?.length ?? 0 } : {}),
      }, now);
      this.saveDeliveredState();
      this.broadcastLife(now);
      return { ok: true, text: `「${dlc.shop.name || shopId}」已切换为${dlc.shop.status === 'open' ? '正常营业' : '歇业休整（历史星级与熟客集章已保留）'}。` };
    }

    if (op === 'reprice') {
      const itemId = String(params.itemId ?? '').trim();
      if (!itemId) return { ok: false, text: '请填写要调价的小店货品 id。' };
      const nextPrice = Number(params.unitPrice);
      if (!Number.isInteger(nextPrice) || nextPrice < 1 || nextPrice > 999) {
        return { ok: false, text: '调价单价必须是 1–999 之间的整数鲸。' };
      }
      const changed = await hubUpdateFishShopItemPrice(url, auth.token, shopId, itemId, nextPrice);
      if (generation !== this.stateGeneration || url !== this.activeHubUrl()) {
        return { ok: false, text: '生活档案刚刚被清理或总服地址已切换，本次调价已取消。' };
      }
      if (!changed.ok) {
        return { ok: false, text: changed.reason || '小店调价失败。' };
      }
      const repricedPrice = typeof changed.unitPrice === 'number' ? changed.unitPrice : nextPrice;
      await this.execShopOp('list', {}, now, generation, { keepOwnCacheOnEmpty: true });
      this.touchShopCache(shopIdentity, shopId, {
        mutateItems: (items) => items.map((it) => (it.id === itemId ? { ...it, unitPrice: repricedPrice } : it)),
      }, now);
      this.saveDeliveredState();
      this.broadcastLife(now);
      const prev = Number(changed.previousUnitPrice ?? 0);
      return { ok: true, text: `已调价 ${prev} 鲸 → ${changed.unitPrice} 鲸（仅改单价，库存与货品信息不变）。` };
    }

    const shopLedger = this.state.whale ??= {};
    const shopOwner = `${url}|${auth.petId}`;
    const mergedWbAll = getMergedRecipes(RECIPES, WORKBENCH_RECIPES, this.getWorkshopCatalog()).workbenches;

    const pushWorkOutputBatch = (opts: {
      jobId: string;
      jobName: string;
      domain: SkillDomain;
      name: string;
      quality: OutputQualityId;
      qualityLabel: string;
      makerName?: string;
      count: number;
      value: number;
      createdAt: string;
    }): void => {
      if (opts.count <= 0) return;
      const list = this.state.workOutputs ??= [];
      const hit = list.find((x) =>
        x.jobId === opts.jobId
        && x.name === opts.name
        && x.quality === opts.quality
        && Math.abs(x.value - opts.value) < 1e-6
        && !x.nonResellable
        && !x.lockedInCabinet
        && !x.orderId
        && (x.makerName || '') === (opts.makerName || ''),
      );
      if (hit) {
        hit.count += opts.count;
        return;
      }
      list.push({
        id: `wo-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`,
        jobId: opts.jobId,
        jobName: opts.jobName,
        domain: opts.domain,
        name: opts.name,
        quality: opts.quality,
        qualityLabel: opts.qualityLabel,
        ...(opts.makerName ? { makerName: opts.makerName } : {}),
        value: opts.value,
        count: opts.count,
        createdAt: opts.createdAt,
      });
    };

    const pushPantryBatch = (opts: {
      itemId?: string;
      kind?: string;
      name: string;
      qty: number;
      freshVeg: boolean;
      origin: 'home-grown' | 'ranch';
      unitCost: number;
      acquiredAt: string;
      quality?: OutputQualityId;
    }): void => {
      const qty = Math.max(0, Math.round(opts.qty));
      if (qty <= 0 || !opts.name.trim()) return;
      const inferred = inferIngredientId(opts.name, opts.itemId);
      const resolvedItemId = opts.itemId || inferred.itemId;
      const resolvedKind = (opts.kind || inferred.kind) as typeof inferred.kind;
      const cost = Math.max(0, Math.round(opts.unitCost));
      const pantry = this.state.pantry ??= [];
      const hit = pantry.find((x) =>
        (x.itemId || inferIngredientId(x.name).itemId) === resolvedItemId
        && x.name === opts.name
        && x.origin === opts.origin
        && !x.nonResellable
        && !(x.fromSeller || '')
        && Math.round(x.unitCost) === cost
        && (x.quality ?? '') === (opts.quality ?? ''),
      );
      if (hit) {
        hit.qty += qty;
        return;
      }
      pantry.push({
        id: `pan-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`,
        itemId: resolvedItemId,
        kind: resolvedKind,
        name: opts.name,
        qty,
        freshVeg: opts.freshVeg,
        origin: opts.origin,
        unitCost: cost,
        acquiredAt: opts.acquiredAt,
        ...(opts.quality ? { quality: opts.quality, qualityLabel: OUTPUT_QUALITY_META[opts.quality].label } : {}),
      });
    };

    const restoreShopInventory = (
      kind: string,
      qty: number,
      name: string,
      qualityRaw: string,
      priceVal: number,
      meta?: Record<string, unknown>,
    ): number => {
      if (qty <= 0 || !name) return 0;
      const q = marketQuality(qualityRaw);
      const qLabel = OUTPUT_QUALITY_META[q].label;
      if (kind === 'craft' || (kind === 'drink' && meta?.fromWorkOutput === true)) {
        const metaJobId = typeof meta?.jobId === 'string' && meta.jobId ? meta.jobId : `shop-souvenir-${shopId}`;
        const wb = mergedWbAll.find((r) => r.id === metaJobId);
        const sourceName = (typeof meta?.sourceName === 'string' && meta.sourceName.trim())
          ? meta.sourceName.trim()
          : (wb?.name ?? name);
        const origValue = typeof meta?.sourceValue === 'number' && Number.isFinite(meta.sourceValue) && meta.sourceValue > 0
          ? meta.sourceValue
          : Math.max(1, Math.round(priceVal || 12));
        const jobName = (typeof meta?.jobName === 'string' && meta.jobName.trim())
          ? meta.jobName.trim()
          : (wb?.stationLabel ?? (validDlcShop?.name || '鱼的小店'));
        const domain = (typeof meta?.domain === 'string' && meta.domain.trim()
          ? meta.domain.trim()
          : (wb?.domain ?? 'craft')) as SkillDomain;
        pushWorkOutputBatch({
          jobId: metaJobId,
          jobName,
          domain,
          name: sourceName,
          quality: q,
          qualityLabel: qLabel,
          count: qty,
          value: origValue,
          createdAt: now.toISOString(),
        });
        return qty;
      } else if (kind === 'produce') {
        const origin: 'home-grown' | 'ranch' = meta?.origin === 'ranch' ? 'ranch' : 'home-grown';
        const sourceName = (typeof meta?.sourceName === 'string' && meta.sourceName.trim()) ? meta.sourceName.trim() : name;
        const origCost = typeof meta?.sourceUnitCost === 'number' && Number.isFinite(meta.sourceUnitCost) && meta.sourceUnitCost >= 0
          ? meta.sourceUnitCost
          : Math.max(1, Math.round((priceVal || 10) * 0.5));
        const rawSourceQ = typeof meta?.sourceQuality === 'string' ? meta.sourceQuality : '';
        const sourceQuality = isOutputQualityId(rawSourceQ) ? rawSourceQ : undefined;
        pushPantryBatch({
          ...(typeof meta?.itemId === 'string' && meta.itemId ? { itemId: meta.itemId } : {}),
          ...(typeof meta?.kind === 'string' && meta.kind ? { kind: meta.kind } : {}),
          name: sourceName,
          qty,
          freshVeg: typeof meta?.freshVeg === 'boolean' ? meta.freshVeg : true,
          origin,
          unitCost: origCost,
          acquiredAt: now.toISOString(),
          ...(sourceQuality ? { quality: sourceQuality } : {}),
        });
        return qty;
      } else if (kind === 'main_meal') {
        if (meta?.fromCookedDish !== true) return 0;
        const sourceName = (typeof meta?.sourceName === 'string' && meta.sourceName.trim()) ? meta.sourceName.trim() : name;
        const tierRaw = String(meta?.tier ?? '');
        const tier: 'simple' | 'chef' | 'feast' = tierRaw === 'feast' ? 'feast' : tierRaw === 'chef' ? 'chef' : 'simple';
        const origCost = typeof meta?.sourceUnitCost === 'number' && Number.isFinite(meta.sourceUnitCost) && meta.sourceUnitCost >= 0
          ? Math.round(meta.sourceUnitCost)
          : Math.max(1, Math.round((priceVal || 12) * 0.6));
        const recipeId = typeof meta?.recipeId === 'string' && meta.recipeId ? meta.recipeId : `shop-ret-${shopId}`;
        const dishes = this.state.cookedDishes ??= [];
        const hit = dishes.find((d) =>
          d.recipeId === recipeId
          && d.name === sourceName
          && marketQuality(d.quality) === q
          && Math.round(d.unitCost) === origCost,
        );
        if (hit) {
          hit.qty += qty;
        } else {
          dishes.push({
            id: `dish-ret-${now.getTime().toString(36)}-${randomUUID().slice(0, 6)}`,
            recipeId,
            name: sourceName,
            qty,
            unitCost: origCost,
            foodGain: typeof meta?.foodGain === 'number' && Number.isFinite(meta.foodGain) ? meta.foodGain : 30,
            funGain: typeof meta?.funGain === 'number' && Number.isFinite(meta.funGain) ? meta.funGain : 10,
            ...(typeof meta?.energyGain === 'number' && Number.isFinite(meta.energyGain) ? { energyGain: meta.energyGain } : {}),
            ...(typeof meta?.cleanGain === 'number' && Number.isFinite(meta.cleanGain) ? { cleanGain: meta.cleanGain } : {}),
            tier,
            quality: q,
            qualityLabel: qLabel,
            cookedAt: now.toISOString(),
          });
        }
        return qty;
      }
      return 0;
    };

    if (op === 'item') {
      const itemName = String(params.itemName ?? '').trim();
      if (!itemName) return { ok: false, text: '请填写要上架到小店的商品名称。' };
      const unitPrice = Math.max(1, Math.min(999, Math.round(Number(params.price) || 12)));
      const shopDef = findFishShopType(validDlcShop?.shopType || 'agro_shop');
      const fallbackKind = shopDef?.supportedItemKinds[0] ?? 'drink';
      const itemKindRaw = String(params.itemKind ?? fallbackKind).trim().toLowerCase();
      const itemKind = ['produce', 'craft', 'drink', 'main_meal', 'lounge_ticket'].includes(itemKindRaw)
        ? itemKindRaw
        : fallbackKind;

      const ledger = shopLedger;
      const owner = shopOwner;
      const mergedWb = mergedWbAll;

      const rollbackShopRestock = (rb?: PendingShopRestock['rollback']): void => {
        if (!rb) return;
        for (const wo of rb.workOutputs ?? []) {
          pushWorkOutputBatch({
            jobId: wo.jobId,
            jobName: wo.jobName,
            domain: wo.domain as SkillDomain,
            name: wo.name,
            quality: marketQuality(wo.quality),
            qualityLabel: wo.qualityLabel,
            ...(wo.makerName ? { makerName: wo.makerName } : {}),
            count: wo.count,
            value: wo.value,
            createdAt: wo.createdAt,
          });
        }
        for (const p of rb.pantry ?? []) {
          pushPantryBatch(p);
        }
        for (const d of rb.cookedDishes ?? []) {
          const dishes = this.state.cookedDishes ??= [];
          const hit = dishes.find((x) =>
            x.recipeId === d.recipeId
            && x.name === d.name
            && marketQuality(x.quality) === marketQuality(d.quality)
            && Math.round(x.unitCost) === Math.round(d.unitCost),
          );
          if (hit) {
            hit.qty += d.qty;
          } else {
            dishes.push({
              id: `dish-rb-${now.getTime().toString(36)}-${randomUUID().slice(0, 6)}`,
              ...d,
            });
          }
        }
        if (rb.prepCost && rb.prepCost > 0) {
          creditWallet(this.state, rb.prepCost, 'own', { countAsEarned: false });
        }
        if (rb.energyCost && rb.energyCost > 0) {
          this.state.vitals.energy = Math.min(100, this.state.vitals.energy + rb.energyCost);
        }
      };

      const pending = ledger.shopRestock;
      let activePending: PendingShopRestock | undefined;

      if (pending) {
        const reqStock = params.stock === undefined ? pending.stock : Math.max(0, Math.min(99, Math.round(Number(params.stock))));
        const reqPrice = params.price === undefined ? pending.unitPrice : unitPrice;
        const matchesPending = pending.owner === owner
          && pending.shopId === shopId
          && (pending.itemId ?? '') === (params.itemId ?? '')
          && pending.itemName === itemName
          && pending.itemKind === itemKind
          && pending.stock === reqStock
          && pending.unitPrice === reqPrice;
        if (!matchesPending) {
          return {
            ok: false,
            text: `上一笔小店上架「${pending.itemName}」×${pending.stock} 待核对，请先按原参数重试确认后再上架其他货品。`,
          };
        }
        activePending = pending;
      } else {
        if (ledger.shopRemove && ledger.shopRemove.owner === owner && ledger.shopRemove.itemId === params.itemId) {
          return {
            ok: false,
            text: `货品 ${params.itemId} 尚有待核对的下架记录，请先重试下架确认后再重新上架或改价。`,
          };
        }
        let existingItem: HubFishShop['items'][number] | undefined;
        let existingStock = 0;
        if (params.itemId) {
          const mineRes = await hubListFishShops(url, auth.token, { mine: true });
          if (generation !== this.stateGeneration || url !== this.activeHubUrl()) {
            return { ok: false, text: '生活档案刚刚被清理。' };
          }
          if (!mineRes.ok) {
            return { ok: false, text: mineRes.reason || '未能核对货架现有库存，未改价或划扣库存。' };
          }
          const mineShop = mineRes.shops.find((s) => s.id === shopId) ?? mineRes.shops[0];
          existingItem = mineShop?.items?.find((it) => it.id === params.itemId);
          existingStock = existingItem ? Math.max(0, Number(existingItem.stock) || 0) : 0;
        }

        const stock = params.itemId && params.stock === undefined
          ? Math.max(0, existingStock)
          : Math.max(0, Math.min(99, Math.round(params.stock === undefined ? 5 : Number(params.stock))));
        if (stock < 1) {
          return { ok: false, text: '上架库存须至少 1 份；如需下架商品请传 remove_item。' };
        }

        const stockDelta = params.itemId ? stock - existingStock : stock;
        const needQty = Math.max(0, stockDelta);

        const capQualityByTier = (reqQ: string, maxQ: 'good' | 'fine' | 'exquisite'): OutputQualityId => {
          const rank: Record<OutputQualityId, number> = { common: 0, good: 1, fine: 2, exquisite: 3 };
          const q = marketQuality(reqQ);
          return rank[q] <= rank[maxQ] ? q : maxQ;
        };

        let prepCost = 0;
        let energyCost = 0;
        let resolvedClientQuality: OutputQualityId = existingItem && existingStock > 0
          ? marketQuality(existingItem.quality)
          : marketQuality(params.quality ?? 'good');
        const itemMeta: Record<string, unknown> = existingItem && existingStock > 0 && existingItem.meta
          ? { ...existingItem.meta }
          : {};
        const rb: NonNullable<PendingShopRestock['rollback']> = {};
        const namedWb = itemKind === 'craft'
          ? (findExactWorkbenchRecipe(itemName, mergedWb) ?? findWorkbenchRecipe(itemName, mergedWb))
          : null;

        if (existingItem && existingStock > 0 && existingItem.itemKind !== itemKind) {
          return {
            ok: false,
            text: `货位「${existingItem.itemName}」仍有 ${existingStock} 份在售（品类：${existingItem.itemKind}），请先用 remove_item 下架退库后再改以 ${itemKind} 上架。`,
          };
        }

        const prevJobId = existingItem && typeof existingItem.meta?.jobId === 'string'
          ? existingItem.meta.jobId.trim()
          : '';
        if (itemKind === 'craft' && existingItem && existingStock > 0) {
          if (namedWb && ((prevJobId && prevJobId !== namedWb.id) || existingItem.meta?.isWorkbench === false)) {
            return {
              ok: false,
              text: `商品「${itemName}」与原出库成品来源（${String(existingItem.meta?.sourceName || prevJobId || '非工坊配方')}）不匹配，禁止改名为正式工坊配方。`,
            };
          }
        }
        const lockedProdName = existingItem && typeof existingItem.meta?.sourceName === 'string' && existingItem.meta.sourceName.trim()
          ? existingItem.meta.sourceName.trim()
          : (existingItem?.itemName ?? '');
        const lockedProdItemId = existingItem && itemKind === 'produce'
          ? ((typeof existingItem.meta?.itemId === 'string' && existingItem.meta.itemId.trim())
            || inferIngredientId(lockedProdName).itemId)
          : '';
        if (itemKind === 'produce' && existingItem && existingStock > 0) {
          const reqIng = inferIngredientId(itemName);
          if (itemName !== lockedProdName && itemName !== existingItem.itemName && !(reqIng.matched && reqIng.itemId === lockedProdItemId)) {
            return {
              ok: false,
              text: `货位「${lockedProdName}」（品种：${lockedProdItemId}）禁止改为或混入其他农产品「${itemName}」，请另开新货位或先下架。`,
            };
          }
        }
        const lockedMealName = existingItem && typeof existingItem.meta?.sourceName === 'string' && existingItem.meta.sourceName.trim()
          ? existingItem.meta.sourceName.trim()
          : (existingItem?.itemName ?? '');
        const lockedRecipeId = existingItem && typeof existingItem.meta?.recipeId === 'string'
          ? existingItem.meta.recipeId.trim()
          : '';
        const hasMealSlot = Boolean(existingItem && existingStock > 0 && existingItem.itemKind === 'main_meal');
        const isCookedDishSlot = Boolean(hasMealSlot
          && (existingItem!.meta?.fromCookedDish === true || lockedRecipeId));
        const isFreshPrepMealSlot = Boolean(hasMealSlot && !isCookedDishSlot);
        if (itemKind === 'main_meal' && hasMealSlot && itemName !== lockedMealName && itemName !== existingItem!.itemName) {
          return {
            ok: false,
            text: `餐厅货位「${lockedMealName}」已锁定原菜品批次，禁止改为其他菜品「${itemName}」，请另开新货位或先下架。`,
          };
        }

        if (needQty > 0) {
          const refusal = pendingCraftRefusal(this.state, itemName);
          if (itemKind === 'craft') {
            const availPool = (this.state.workOutputs ?? []).filter((w) =>
              !w.lockedInCabinet && !w.nonResellable && w.count > 0,
            );
            let matchedWos = params.workOutputId
              ? availPool.filter((w) => w.id === params.workOutputId)
              : availPool.filter((w) => w.name === itemName);
            if (!params.workOutputId && matchedWos.length === 0) {
              matchedWos = availPool.filter((w) => w.name.includes(itemName) || itemName.includes(w.name));
            }
            const distinctItems = new Set(matchedWos.map((w) => `${w.jobId}|${w.name}`));
            if (distinctItems.size > 1) {
              const names = Array.from(new Set(matchedWos.map((w) => w.name))).join('、');
              return {
                ok: false,
                text: `名称「${itemName}」同时匹配到 ${distinctItems.size} 种不同成品（${names}），禁止模糊混装，请改传完整商品名称或指定 work_output_id 分别上架。`,
              };
            }

            let wos = matchedWos;
            if (existingItem && existingStock > 0) {
              const lockedQuality = marketQuality(existingItem.quality);
              const hasLockedValue = typeof existingItem.meta?.sourceValue === 'number' && Number.isFinite(existingItem.meta.sourceValue);
              const lockedValue = hasLockedValue ? Number(existingItem.meta!.sourceValue) : undefined;
              wos = matchedWos.filter((w) =>
                w.quality === lockedQuality
                && (!prevJobId || w.jobId === prevJobId)
                && (lockedValue === undefined || Math.abs(w.value - lockedValue) < 1e-6),
              );
              const sameSlotAvail = wos.reduce((s, w) => s + w.count, 0);
              if (sameSlotAvail < needQty) {
                return {
                  ok: false,
                  text: `货位「${existingItem.itemName}」当前为${OUTPUT_QUALITY_META[lockedQuality].label}批次，作品仓中同品质同估值的可用成品仅有 ${sameSlotAvail} 份（需补 ${needQty} 份）；禁止将不同品质或估值混补进同一货位。`,
                };
              }
            } else {
              if (params.quality !== undefined) {
                const reqQ = marketQuality(params.quality);
                const qFiltered = matchedWos.filter((w) => w.quality === reqQ);
                if (qFiltered.length > 0 || matchedWos.length > 0) {
                  matchedWos = qFiltered;
                }
              }
              const batchGroups = new Map<string, typeof matchedWos>();
              for (const w of matchedWos) {
                const bk = `${w.quality}|${w.value}`;
                const arr = batchGroups.get(bk) ?? [];
                arr.push(w);
                batchGroups.set(bk, arr);
              }
              const eligibleBatch = Array.from(batchGroups.values()).find(
                (arr) => arr.reduce((s, w) => s + w.count, 0) >= needQty,
              );
              if (!eligibleBatch) {
                const totalMatched = matchedWos.reduce((s, w) => s + w.count, 0);
                if (batchGroups.size > 1 && totalMatched >= needQty) {
                  return {
                    ok: false,
                    text: `作品仓里「${itemName}」存在多个不同品质或估值的批次，禁止混装在同一货位，请按单批数量或指定品质/work_output_id 分别上架。`,
                  };
                }
                return {
                  ok: false,
                  text: `作品仓里可用于小店上架的「${itemName}」库存不足（需要 ${needQty} 份，现有 ${totalMatched} 份同批可用成品；展柜锁定或跨鱼买来的绑定品不可转卖）。请先在七大工坊制作后再上架。`,
                };
              }
              wos = eligibleBatch;
            }

            const primaryWo = wos[0]!;
            if (namedWb && primaryWo.jobId !== namedWb.id) {
              return {
                ok: false,
                text: `实际选中的作品「${primaryWo.name}」（来源：${primaryWo.jobName}）不是正式工坊配方「${namedWb.name}」，不能以该名称上架。`,
              };
            }
            if (existingItem && existingStock > 0 && prevJobId && primaryWo.jobId !== prevJobId) {
              return {
                ok: false,
                text: `货位「${existingItem.itemName}」仍有 ${existingStock} 份在售（原来源：${String(existingItem.meta?.sourceName || prevJobId)}），补货作品「${primaryWo.name}」（${primaryWo.jobId}）来源不一致，请单独开新货位或先下架。`,
              };
            }
            const woChunks: ShopRestockRollbackWorkOutput[] = [];
            let rem = needQty;
            for (const w of wos) {
              if (rem <= 0) break;
              const take = Math.min(rem, w.count);
              w.count -= take;
              rem -= take;
              woChunks.push({
                jobId: w.jobId,
                jobName: w.jobName,
                domain: w.domain,
                name: w.name,
                quality: w.quality,
                qualityLabel: w.qualityLabel,
                ...(w.makerName ? { makerName: w.makerName } : {}),
                count: take,
                value: w.value,
                createdAt: w.createdAt,
              });
            }
            itemMeta.jobId = primaryWo.jobId;
            itemMeta.jobName = primaryWo.jobName;
            itemMeta.domain = primaryWo.domain;
            itemMeta.sourceName = primaryWo.name;
            itemMeta.sourceValue = primaryWo.value;
            itemMeta.isWorkbench = mergedWb.some((r) => r.id === primaryWo.jobId);
            this.state.workOutputs = (this.state.workOutputs ?? []).filter((w) => w.count > 0 || w.lockedInCabinet);
            resolvedClientQuality = primaryWo.quality;
            rb.workOutputs = woChunks;
          } else if (itemKind === 'produce') {
            const ing = inferIngredientId(itemName);
            const pantryPool = (this.state.pantry ?? []).filter((p) =>
              p.qty > 0 && (p.origin === 'home-grown' || p.origin === 'ranch') && !p.nonResellable,
            );
            let matchedPantry: typeof pantryPool;
            if (existingItem && existingStock > 0) {
              const lockedOrigin = typeof existingItem.meta?.origin === 'string' ? existingItem.meta.origin : '';
              const hasLockedCost = typeof existingItem.meta?.sourceUnitCost === 'number' && Number.isFinite(existingItem.meta.sourceUnitCost);
              const lockedCost = hasLockedCost ? Math.round(Number(existingItem.meta!.sourceUnitCost)) : undefined;
              const lockedSourceQuality = typeof existingItem.meta?.sourceQuality === 'string' ? existingItem.meta.sourceQuality : '';
              matchedPantry = pantryPool.filter((p) =>
                (p.itemId || inferIngredientId(p.name).itemId) === lockedProdItemId
                && p.name === lockedProdName
                && (!lockedOrigin || p.origin === lockedOrigin)
                && (lockedCost === undefined || Math.round(p.unitCost) === lockedCost)
                && (p.quality ?? '') === lockedSourceQuality,
              );
            } else if (ing.matched) {
              matchedPantry = pantryPool.filter((p) => (p.itemId || inferIngredientId(p.name).itemId) === ing.itemId);
            } else {
              matchedPantry = pantryPool.filter((p) => p.name === itemName);
              if (matchedPantry.length === 0) {
                matchedPantry = pantryPool.filter((p) => p.name.includes(itemName) || itemName.includes(p.name));
              }
              const distinctProduce = new Set(
                matchedPantry.map((p) => `${p.itemId || inferIngredientId(p.name).itemId}|${p.name}|${p.origin}`),
              );
              if (distinctProduce.size > 1) {
                const names = Array.from(new Set(matchedPantry.map((p) => p.name))).join('、');
                return {
                  ok: false,
                  text: `名称「${itemName}」同时匹配到多种不同农牧物产（${names}），禁止模糊混装，请填写完整名称。`,
                };
              }
            }
            const costGroups = new Map<string, typeof matchedPantry>();
            for (const p of matchedPantry) {
              const ck = `${p.origin}|${Math.round(p.unitCost)}|${p.quality ?? ''}`;
              const arr = costGroups.get(ck) ?? [];
              arr.push(p);
              costGroups.set(ck, arr);
            }
            const eligibleGroupList = Array.from(costGroups.values());
            const rawReqQuality = typeof params.quality === 'string' ? params.quality.trim() : undefined;
            // 语义约束（B10）：
            // - quality === ''（面板老档无品质行载荷）= 明确请求老档无品质批次，仅匹配 (p.quality ?? '') === '' 且够数的组；无老档组时兼容回落低档；
            // - quality 缺省（undefined）= 未指定品质，按品质升序取首个够数批次；
            // - quality 非空 = 显式品质，仅匹配同品质显式批次（不与老档空串混同），无匹配时回落低档。
            const matchedQualityGroup = rawReqQuality === undefined
              ? undefined
              : rawReqQuality === ''
                ? eligibleGroupList.find((arr) =>
                    (arr[0]?.quality ?? '') === ''
                    && arr.reduce((s, p) => s + p.qty, 0) >= needQty)
                : eligibleGroupList.find((arr) =>
                    (arr[0]?.quality ?? '') === marketQuality(rawReqQuality)
                    && arr.reduce((s, p) => s + p.qty, 0) >= needQty);
            const eligiblePantry = matchedQualityGroup
              ?? [...eligibleGroupList]
                // B11：回落排序的并列必须与储物篮插入顺序无关；qualityRank 对老档无品质组
                // （quality===undefined）与显式 common 组同为 0，故加确定性次级键：
                // 1) 老档无品质组固定优先于显式 common 组；2) 再按 origin 固定次序、单位成本升序。
                .sort((a, b) => {
                  const rankDiff = qualityRank(a[0]?.quality) - qualityRank(b[0]?.quality);
                  if (rankDiff !== 0) return rankDiff;
                  const legacyDiff = Number(a[0]?.quality !== undefined) - Number(b[0]?.quality !== undefined);
                  if (legacyDiff !== 0) return legacyDiff;
                  const originOrder: Record<string, number> = { 'home-grown': 0, ranch: 1, 'town-buy': 2, market: 3 };
                  const originDiff = (originOrder[a[0]?.origin ?? ''] ?? 9) - (originOrder[b[0]?.origin ?? ''] ?? 9);
                  if (originDiff !== 0) return originDiff;
                  return Math.round(a[0]?.unitCost ?? 0) - Math.round(b[0]?.unitCost ?? 0);
                })
                .find((arr) => arr.reduce((s, p) => s + p.qty, 0) >= needQty);
            if (!eligiblePantry) {
              const totalAvail = matchedPantry.reduce((s, p) => s + p.qty, 0);
              if (costGroups.size > 1 && totalAvail >= needQty) {
                return {
                  ok: false,
                  text: `储物篮中「${itemName}」存在不同来源、单位成本或品质的批次，禁止混装在同一货位。`,
                };
              }
              return {
                ok: false,
                text: `储物篮中自产可售「${existingItem && existingStock > 0 ? lockedProdName : itemName}」不足（需要 ${needQty} 份，现有 ${totalAvail} 份同品种同成本库存；跨鱼买回的绑定原料及异品种禁止混补）。请先在菜园或牧场收获后再上架。`,
              };
            }
            const primaryP = eligiblePantry[0]!;
            const pantryChunks: ShopRestockRollbackPantry[] = [];
            let rem = needQty;
            for (const p of eligiblePantry) {
              if (rem <= 0) break;
              const take = Math.min(rem, p.qty);
              p.qty -= take;
              rem -= take;
              pantryChunks.push({
                ...(p.itemId ? { itemId: p.itemId } : {}),
                ...(p.kind ? { kind: p.kind } : {}),
                name: p.name,
                qty: take,
                origin: p.origin === 'ranch' ? 'ranch' : 'home-grown',
                freshVeg: p.freshVeg,
                unitCost: p.unitCost,
                acquiredAt: p.acquiredAt,
                ...(p.quality ? { quality: p.quality } : {}),
              });
            }
            itemMeta.origin = primaryP.origin;
            itemMeta.sourceName = primaryP.name;
            itemMeta.sourceUnitCost = Math.round(primaryP.unitCost);
            itemMeta.freshVeg = primaryP.freshVeg;
            itemMeta.itemId = primaryP.itemId || inferIngredientId(primaryP.name).itemId;
            if (primaryP.kind) itemMeta.kind = primaryP.kind;
            itemMeta.sourceQuality = primaryP.quality ?? '';
            this.state.pantry = (this.state.pantry ?? []).filter((p) => p.qty > 0);
            rb.pantry = pantryChunks;
            const core = this.state.coreProficiency ?? { agriExp: 0, ranchExp: 0, agriHours: 0, ranchHours: 0 };
            const maxLv = Math.max(computeCoreProficiencyLevel(core.agriExp).level, computeCoreProficiencyLevel(core.ranchExp).level);
            if (primaryP.quality !== undefined) {
              resolvedClientQuality = primaryP.quality;
            } else if (existingItem && existingStock > 0) {
              resolvedClientQuality = marketQuality(existingItem.quality);
            } else {
              resolvedClientQuality = capQualityByTier(String(params.quality ?? '').trim() || 'good', maxLv >= 4 ? 'fine' : 'good');
            }
            itemMeta.quality = resolvedClientQuality;
            itemMeta.qualityLabel = OUTPUT_QUALITY_META[resolvedClientQuality].label;
          } else if (itemKind === 'main_meal') {
            const dishesPool = params.sourceMode === 'recipe' && !isCookedDishSlot
              ? []
              : (this.state.cookedDishes ?? []).filter((d) => d.qty > 0);
            let matchedDishes = dishesPool.filter((d) => d.name === itemName);
            if (matchedDishes.length === 0) {
              matchedDishes = dishesPool.filter((d) => d.name.includes(itemName) || itemName.includes(d.name));
            }
            const distinctDishes = new Set(matchedDishes.map((d) => `${d.recipeId}|${d.name}`));
            if (distinctDishes.size > 1) {
              const names = Array.from(new Set(matchedDishes.map((d) => d.name))).join('、');
              return {
                ok: false,
                text: `名称「${itemName}」同时匹配到多种成品菜肴（${names}），禁止模糊混装，请填写完整菜名。`,
              };
            }
            if (isFreshPrepMealSlot && matchedDishes.length > 0) {
              return {
                ok: false,
                text: `货位「${lockedMealName}」为现备菜货位，禁止将成品菜格中的菜品混补进去，请另开新货位上架成品菜。`,
              };
            }
            if (isCookedDishSlot && existingItem) {
              const lockedQuality = marketQuality(existingItem.quality);
              const hasLockedCost = typeof existingItem.meta?.sourceUnitCost === 'number' && Number.isFinite(existingItem.meta.sourceUnitCost);
              const lockedMealCost = hasLockedCost ? Math.round(Number(existingItem.meta!.sourceUnitCost)) : undefined;
              const slotDishes = matchedDishes.filter((d) =>
                (!lockedRecipeId || d.recipeId === lockedRecipeId)
                && d.name === lockedMealName
                && marketQuality(d.quality) === lockedQuality
                && (lockedMealCost === undefined || Math.round(d.unitCost) === lockedMealCost),
              );
              const availSlotDishes = slotDishes.reduce((s, d) => s + d.qty, 0);
              if (availSlotDishes < needQty) {
                return {
                  ok: false,
                  text: `货位「${lockedMealName}」已锁定${OUTPUT_QUALITY_META[lockedQuality].label}成品菜批次，同菜谱同品质同成本可用成品仅有 ${availSlotDishes} 份（需补 ${needQty} 份），禁止混批或现备替换。`,
                };
              }
              matchedDishes = slotDishes;
            }
            if (params.sourceMode === 'inventory' && matchedDishes.length === 0) {
              return {
                ok: false,
                text: `成品菜格里已没有「${itemName}」可用现货，已阻止改用现备出餐（未扣自有资金）。`,
              };
            }
            if (matchedDishes.length > 0) {
              let batchPool = matchedDishes;
              if (!isCookedDishSlot && params.quality !== undefined) {
                const reqQ = marketQuality(params.quality);
                batchPool = matchedDishes.filter((d) => marketQuality(d.quality) === reqQ);
              }
              const mealBatches = new Map<string, typeof batchPool>();
              for (const d of batchPool) {
                const mk = `${d.recipeId}|${marketQuality(d.quality)}|${Math.round(d.unitCost)}`;
                const arr = mealBatches.get(mk) ?? [];
                arr.push(d);
                mealBatches.set(mk, arr);
              }
              const eligibleMealBatch = Array.from(mealBatches.values()).find(
                (arr) => arr.reduce((s, d) => s + d.qty, 0) >= needQty,
              );
              if (!eligibleMealBatch) {
                return {
                  ok: false,
                  text: `成品菜格里「${itemName}」不存在足够 ${needQty} 份的单一（同菜谱、同品质、同成本）批次，禁止跨品质/跨成本混拼上架，请按单批数量分开上架。`,
                };
              }
              const primaryDish = eligibleMealBatch[0]!;
              const dishChunks: ShopRestockRollbackDish[] = [];
              let rem = needQty;
              for (const d of eligibleMealBatch) {
                if (rem <= 0) break;
                const take = Math.min(rem, d.qty);
                d.qty -= take;
                rem -= take;
                dishChunks.push({
                  recipeId: d.recipeId,
                  name: d.name,
                  qty: take,
                  unitCost: d.unitCost,
                  foodGain: d.foodGain,
                  funGain: d.funGain,
                  ...(d.energyGain !== undefined ? { energyGain: d.energyGain } : {}),
                  ...(d.cleanGain !== undefined ? { cleanGain: d.cleanGain } : {}),
                  tier: d.tier,
                  ...(d.quality ? { quality: d.quality } : {}),
                  ...(d.qualityLabel ? { qualityLabel: d.qualityLabel } : {}),
                  cookedAt: d.cookedAt,
                });
              }
              itemMeta.fromCookedDish = true;
              itemMeta.recipeId = primaryDish.recipeId;
              itemMeta.sourceName = primaryDish.name;
              itemMeta.tier = primaryDish.tier;
              itemMeta.sourceUnitCost = Math.round(primaryDish.unitCost);
              itemMeta.foodGain = primaryDish.foodGain;
              itemMeta.funGain = primaryDish.funGain;
              if (primaryDish.energyGain !== undefined) itemMeta.energyGain = primaryDish.energyGain;
              if (primaryDish.cleanGain !== undefined) itemMeta.cleanGain = primaryDish.cleanGain;
              this.state.cookedDishes = (this.state.cookedDishes ?? []).filter((d) => d.qty > 0);
              rb.cookedDishes = dishChunks;
              resolvedClientQuality = marketQuality(primaryDish.quality);
            } else {
              if (refusal) return { ok: false, text: refusal };
              prepCost = needQty * Math.max(8, Math.round(unitPrice * 0.6));
              energyCost = Math.min(18, Math.max(2, needQty * 2));
              if (this.state.vitals.energy < energyCost) {
                return { ok: false, text: `现备「${itemName}」×${needQty} 需要精力 ${energyCost}，先歇会儿再来备菜吧。` };
              }
              const deb = debitWallet(this.state, { amount: prepCost, scope: 'own_only' });
              if (!deb.ok) {
                return { ok: false, text: `现备「${itemName}」×${needQty} 需自有资金 ¥${prepCost} 采购食材，余额不足（缺 ¥${deb.shortfall}）。` };
              }
              this.state.vitals.energy = Math.max(0, this.state.vitals.energy - energyCost);
              rb.prepCost = prepCost;
              rb.energyCost = energyCost;
              itemMeta.fromCookedDish = false;
              itemMeta.sourceName = isFreshPrepMealSlot ? lockedMealName : itemName;
              const cookSkill = Number(this.state.skills?.cooking ?? (this.state.skills as Record<string, unknown> | undefined)?.cook ?? 0);
              const maxFreshQ: 'good' | 'fine' | 'exquisite' = cookSkill >= 50 ? 'exquisite' : cookSkill >= 20 ? 'fine' : 'good';
              resolvedClientQuality = isFreshPrepMealSlot && existingItem
                ? marketQuality(existingItem.quality)
                : capQualityByTier(String(params.quality ?? 'good'), maxFreshQ);
            }
          } else if (itemKind === 'drink') {
            const isLockedInvDrinkSlot = Boolean(existingItem && existingStock > 0 && existingItem.meta?.fromWorkOutput === true);
            if (params.sourceMode === 'recipe' && isLockedInvDrinkSlot) {
              return {
                ok: false,
                text: `货位「${existingItem!.itemName}」绑定了茶饮库存批次，不能改用现制配方混补，请另开新货位上架现制饮品。`,
              };
            }
            const explicitInv = params.sourceMode === 'inventory' || Boolean(params.workOutputId);
            const useRecipeOnly = params.sourceMode === 'recipe' && !params.workOutputId && !isLockedInvDrinkSlot;
            const drinkPool = useRecipeOnly
              ? []
              : (this.state.workOutputs ?? []).filter((w) => {
                  if (w.lockedInCabinet || w.nonResellable || w.count <= 0) return false;
                  const wb = mergedWb.find((r) => r.id === w.jobId);
                  return wb ? isDrinkWorkbenchRecipe(wb) : w.domain === 'cooking';
                });
            let matchedDrinkWos = params.workOutputId
              ? drinkPool.filter((w) => w.id === params.workOutputId)
              : drinkPool.filter((w) => w.name === itemName);
            if (!params.workOutputId && matchedDrinkWos.length === 0) {
              matchedDrinkWos = drinkPool.filter((w) => w.name.includes(itemName) || itemName.includes(w.name));
            }
            if (isLockedInvDrinkSlot && prevJobId) {
              const lockedQuality = marketQuality(existingItem!.quality);
              const hasLockedValue = typeof existingItem!.meta?.sourceValue === 'number' && Number.isFinite(existingItem!.meta.sourceValue);
              const lockedValue = hasLockedValue ? Number(existingItem!.meta!.sourceValue) : undefined;
              matchedDrinkWos = matchedDrinkWos.filter((w) =>
                w.quality === lockedQuality
                && w.jobId === prevJobId
                && (lockedValue === undefined || Math.abs(w.value - lockedValue) < 1e-6),
              );
            }
            const drinkGroups = new Map<string, typeof matchedDrinkWos>();
            for (const w of matchedDrinkWos) {
              const dk = `${w.jobId}|${w.quality}|${w.value}`;
              const arr = drinkGroups.get(dk) ?? [];
              arr.push(w);
              drinkGroups.set(dk, arr);
            }
            const eligibleDrinkBatch = Array.from(drinkGroups.values()).find(
              (arr) => arr.reduce((s, w) => s + w.count, 0) >= needQty,
            );
            if (isLockedInvDrinkSlot && !eligibleDrinkBatch) {
              const totalDrinkAvail = matchedDrinkWos.reduce((s, w) => s + w.count, 0);
              return {
                ok: false,
                text: `货位「${existingItem!.itemName}」绑定了茶饮库存批次，作品仓可用同款饮品仅剩 ${totalDrinkAvail} 份（需补 ${needQty} 份），不能直接改用现制代替。`,
              };
            }
            if (explicitInv && !eligibleDrinkBatch) {
              const totalDrinkAvail = matchedDrinkWos.reduce((s, w) => s + w.count, 0);
              return {
                ok: false,
                text: `作品仓中指定的「${itemName}」现货仅有 ${totalDrinkAvail} 份（需 ${needQty} 份），已按指定货源拦截，未扣自有资金或改用现制。`,
              };
            }
            if (eligibleDrinkBatch && (!existingItem || existingStock <= 0 || isLockedInvDrinkSlot)) {
              const primaryWo = eligibleDrinkBatch[0]!;
              const woChunks: ShopRestockRollbackWorkOutput[] = [];
              let rem = needQty;
              for (const w of eligibleDrinkBatch) {
                if (rem <= 0) break;
                const take = Math.min(rem, w.count);
                w.count -= take;
                rem -= take;
                woChunks.push({
                  jobId: w.jobId,
                  jobName: w.jobName,
                  domain: w.domain,
                  name: w.name,
                  quality: w.quality,
                  qualityLabel: w.qualityLabel,
                  ...(w.makerName ? { makerName: w.makerName } : {}),
                  count: take,
                  value: w.value,
                  createdAt: w.createdAt,
                });
              }
              itemMeta.fromWorkOutput = true;
              itemMeta.jobId = primaryWo.jobId;
              itemMeta.jobName = primaryWo.jobName;
              itemMeta.domain = primaryWo.domain;
              itemMeta.sourceName = primaryWo.name;
              itemMeta.sourceValue = primaryWo.value;
              itemMeta.isWorkbench = mergedWb.some((r) => r.id === primaryWo.jobId);
              this.state.workOutputs = (this.state.workOutputs ?? []).filter((w) => w.count > 0 || w.lockedInCabinet);
              resolvedClientQuality = primaryWo.quality;
              rb.workOutputs = woChunks;
            } else {
              if (refusal) return { ok: false, text: refusal };
              // 作品仓无同款茶饮库存 -> 按配方现制并显式扣取自有资金与精力
              const matchedDrinkRecipe = mergedWb.find((r) =>
                isDrinkWorkbenchRecipe(r) && (r.name === itemName || r.aliases.includes(itemName)),
              );
              if (matchedDrinkRecipe) {
                itemMeta.jobId = matchedDrinkRecipe.id;
                itemMeta.isWorkbench = true;
              }
              itemMeta.fromWorkOutput = false;
              const unitCost = Math.max(6, Math.round(unitPrice * 0.55));
              prepCost = unitCost * needQty;
              energyCost = Math.min(18, Math.max(4, needQty * 2));
              if (this.state.vitals.energy < energyCost) {
                return { ok: false, text: `现制「${itemName}」×${needQty} 需要精力 ${energyCost}，先歇会儿或吃点东西再营业吧。` };
              }
              const deb = debitWallet(this.state, { amount: prepCost, scope: 'own_only' });
              if (!deb.ok) {
                return { ok: false, text: `现制「${itemName}」×${needQty} 需自有资金 ¥${prepCost} 备料成本，余额不足（缺 ¥${deb.shortfall}）。` };
              }
              this.state.vitals.energy = Math.max(0, this.state.vitals.energy - energyCost);
              rb.prepCost = prepCost;
              rb.energyCost = energyCost;
              const maxSkill = Math.max(
                Number(this.state.skills?.cooking ?? (this.state.skills as Record<string, unknown> | undefined)?.cook ?? 0),
                Number(this.state.skills?.arts ?? 0),
                Number(this.state.skills?.craft ?? 0),
              );
              const maxTierQ: 'good' | 'fine' | 'exquisite' = maxSkill >= 50 ? 'exquisite' : maxSkill >= 20 ? 'fine' : 'good';
              resolvedClientQuality = existingItem && existingStock > 0
                ? marketQuality(existingItem.quality)
                : capQualityByTier(String(params.quality ?? 'good'), maxTierQ);
            }
          } else {
            if (refusal) return { ok: false, text: refusal };
            const unitCost = itemKind === 'lounge_ticket'
              ? Math.max(8, Math.round(unitPrice * 0.55))
              : Math.max(6, Math.round(unitPrice * 0.55));
            prepCost = unitCost * needQty;
            energyCost = Math.min(18, Math.max(4, needQty * 2));
            if (this.state.vitals.energy < energyCost) {
              return { ok: false, text: `备货「${itemName}」×${needQty} 需要精力 ${energyCost}，先歇会儿或吃点东西再营业吧。` };
            }
            const deb = debitWallet(this.state, { amount: prepCost, scope: 'own_only' });
            if (!deb.ok) {
              return { ok: false, text: `备货「${itemName}」×${needQty} 需自有资金 ¥${prepCost} 备料成本，余额不足（缺 ¥${deb.shortfall}）。` };
            }
            this.state.vitals.energy = Math.max(0, this.state.vitals.energy - energyCost);
            rb.prepCost = prepCost;
            rb.energyCost = energyCost;
            const maxSkill = Math.max(
              Number(this.state.skills?.cooking ?? (this.state.skills as Record<string, unknown> | undefined)?.cook ?? 0),
              Number(this.state.skills?.arts ?? 0),
              Number(this.state.skills?.craft ?? 0),
            );
            const maxTierQ: 'good' | 'fine' | 'exquisite' = maxSkill >= 50 ? 'exquisite' : maxSkill >= 20 ? 'fine' : 'good';
            resolvedClientQuality = existingItem && existingStock > 0
              ? marketQuality(existingItem.quality)
              : capQualityByTier(String(params.quality ?? 'good'), maxTierQ);
          }
        }

        const serverQuality = normalizeServerShopQuality(resolvedClientQuality);
        const payload: PendingShopRestock['payload'] = {
          ...(params.itemId ? { itemId: params.itemId } : {}),
          itemName,
          itemKind,
          quality: serverQuality,
          unitPrice,
          stock,
          ...(params.itemId ? { stockDelta } : {}),
          portable: itemKind === 'drink' || itemKind === 'craft',
          ...(Object.keys(itemMeta).length ? { meta: itemMeta } : {}),
        };
        activePending = {
          owner,
          key: `shop-item-${randomUUID()}`,
          shopId,
          ...(params.itemId ? { itemId: params.itemId } : {}),
          itemName,
          itemKind,
          stock,
          unitPrice,
          payload,
          ...(prepCost > 0 ? { prepCost } : {}),
          ...(energyCost > 0 ? { energyCost } : {}),
          ...(Object.keys(rb).length ? { rollback: rb } : {}),
        };
        ledger.shopRestock = activePending;
        try {
          this.store.save(this.state);
        } catch {
          delete ledger.shopRestock;
          rollbackShopRestock(rb);
          return { ok: false, text: '无法持久化小店上架记录，已退回备货成本与库存。' };
        }
      }

      const res = await hubUpsertFishShopItem(url, auth.token, activePending.shopId, activePending.payload, activePending.key);
      if (generation !== this.stateGeneration || owner !== `${this.activeHubUrl()}|${auth.petId}`) {
        return { ok: false, text: '生活档案刚刚被清理。' };
      }
      if (ledger.shopRestock !== activePending) {
        return { ok: false, text: '同一笔小店上架已在另一请求中处理，未重复扣货。' };
      }
      if (!res.ok || !res.item) {
        if (res.uncertain) {
          this.saveDeliveredState();
          return {
            ok: false,
            text: `小店商品「${activePending.itemName}」上架回执未确认，原单与库存已保留，请按原参数重试（不会重复扣货或复制货品）。`,
          };
        }
        delete ledger.shopRestock;
        rollbackShopRestock(activePending.rollback);
        this.saveDeliveredState();
        return { ok: false, text: res.reason || '小店商品上架没成功，已退回备货成本与库存。' };
      }

      delete ledger.shopRestock;
      const retStock = Math.max(0, Number(res.returnedStock ?? 0));
      let restoredQty = 0;
      if (retStock > 0) {
        restoredQty = restoreShopInventory(
          res.item.itemKind,
          retStock,
          res.item.itemName,
          res.item.quality,
          res.item.unitPrice,
          activePending.payload.meta ?? res.item.meta,
        );
      }
      if (activePending.prepCost && activePending.prepCost > 0) {
        appendLedgerV2(this.opts.dataDir, {
          id: `shop-restock-${now.getTime().toString(36)}-${randomUUID().slice(0, 6)}`,
          ts: now.toISOString(),
          kind: 'expense',
          amount: activePending.prepCost,
          source: 'life_shop_restock',
          payee: `${validDlcShop?.name || '鱼的小店'}备货`,
          note: `小店上架备料「${res.item.itemName}」×${res.item.stock}`,
          account: 'own',
          ownDelta: -activePending.prepCost,
          allowanceDelta: 0,
          category: 'stall',
          purpose: 'shop_restock',
        });
      }
      const postedItem = res.item;
      const hadCachedItem = this.getValidMyShopCache(shopIdentity)?.items?.some((it) => it.id === postedItem.id) ?? false;
      this.touchShopCache(shopIdentity, activePending.shopId, {
        mutateItems: (items) => {
          const idx = items.findIndex((it) => it.id === postedItem.id);
          if (idx >= 0) items[idx] = { ...items[idx], ...postedItem };
          else items.push(postedItem);
          return items;
        },
        itemCount: hadCachedItem || params.itemId
          ? (validDlcShop?.itemCount ?? 0)
          : (validDlcShop?.itemCount ?? 0) + 1,
      }, now);
      this.saveDeliveredState();
      await this.execShopOp('list', {}, now, generation, { keepOwnCacheOnEmpty: true });
      this.broadcastLife(now);
      const costHint = activePending.prepCost && activePending.prepCost > 0
        ? `，已实扣备货本钱 ¥${activePending.prepCost}${activePending.energyCost ? `/精力 ${activePending.energyCost}` : ''}`
        : restoredQty > 0
          ? `（已退回未售库存 ${restoredQty} 份至本地仓库）`
          : retStock > 0
            ? `（已核减未售现备/消耗品 ${retStock} 份；备料成本已消耗，不入本地库存）`
            : activePending.payload.stockDelta === 0
              ? '（已更新价格与陈列信息，未重复扣货）'
              : '（已从仓库真实库存划扣）';
      return {
        ok: true,
        text: `已将${OUTPUT_QUALITY_META[marketQuality(res.item.quality)].label}「${res.item.itemName}」（${res.item.itemKind}，${res.item.unitPrice}鲸×${res.item.stock}${costHint}）摆进「${validDlcShop?.name || shopId}」（id:${res.item.id}）。`,
      };
    }

    if (op === 'remove_item') {
      const itemId = String(params.itemId ?? '').trim();
      if (!itemId) return { ok: false, text: '请提供要下架的小店商品 itemId。' };
      const prevRm = shopLedger.shopRemove;
      let activeRm: PendingShopRemove;
      if (prevRm) {
        if (prevRm.owner !== shopOwner || prevRm.shopId !== shopId || prevRm.itemId !== itemId) {
          return {
            ok: false,
            text: `上一笔小店下架（商品 ${prevRm.itemId}）回执待核对，请先重试确认该商品下架后再撤下其他商品。`,
          };
        }
        activeRm = prevRm;
      } else {
        activeRm = { owner: shopOwner, key: `shop-del-${randomUUID()}`, shopId, itemId };
        shopLedger.shopRemove = activeRm;
        try {
          this.store.save(this.state);
        } catch {
          delete shopLedger.shopRemove;
          return { ok: false, text: '无法保存小店下架幂等记录，已取消本次下架。' };
        }
      }

      const res = await hubRemoveFishShopItem(url, auth.token, activeRm.shopId, activeRm.itemId, activeRm.key);
      if (generation !== this.stateGeneration || shopOwner !== `${this.activeHubUrl()}|${auth.petId}`) {
        return { ok: false, text: '生活档案刚刚被清理。' };
      }
      if (shopLedger.shopRemove !== activeRm) {
        return { ok: false, text: '同一笔下架已在另一请求中处理，未重复退库。' };
      }
      if (!res.ok) {
        if (res.uncertain) {
          this.saveDeliveredState();
          return {
            ok: false,
            text: `小店商品 ${activeRm.itemId} 下架回执未确认，请对同一商品重试下架（复用原单号取回退库数量，不会重复退库）。`,
          };
        }
        delete shopLedger.shopRemove;
        this.saveDeliveredState();
        return { ok: false, text: res.reason || '下架小店商品失败。' };
      }

      delete shopLedger.shopRemove;
      const retStock = Math.max(0, Number(res.returnedStock ?? 0));
      let restoredQty = 0;
      if (retStock > 0 && res.itemName) {
        restoredQty = restoreShopInventory(
          res.itemKind || 'drink',
          retStock,
          res.itemName,
          res.quality ?? 'good',
          res.unitPrice ?? 12,
          res.meta ?? {},
        );
      }
      this.touchShopCache(shopIdentity, activeRm.shopId, {
        mutateItems: (items) => items.filter((it) => it.id !== itemId),
        itemCount: Math.max(0, (validDlcShop?.itemCount ?? 0) - 1),
      }, now);
      this.saveDeliveredState();
      await this.execShopOp('list', {}, now, generation, { keepOwnCacheOnEmpty: true });
      this.broadcastLife(now);
      const retHint = restoredQty > 0
        ? `（已将未售 ${restoredQty} 份退回本地仓库）`
        : retStock > 0
          ? `（未售 ${retStock} 份为现备/消耗品，备料成本已消耗，不入本地库存）`
          : '';
      return { ok: true, text: `已从「${validDlcShop?.name || shopId}」撤下商品 ${itemId}${retHint}。` };
    }

    if (op === 'create_gig') {
      const mode: 'self' | 'recruit' = params.mode === 'recruit' ? 'recruit' : 'self';
      const theme = String(params.theme ?? '').trim() || '夜色现场专场';
      const genre = String(params.genre ?? '').trim() || SHOP_GIG_GENRES[0];
      const ticketPrice = Math.max(1, Math.min(999, Math.round(Number(params.price) || 18)));
      const seatCount = Math.max(1, Math.min(30, Math.round(Number(params.seatCount) || 6)));
      const minMusicLevel = Math.max(0, Math.min(100, Math.round(Number(params.minMusicLevel) || 0)));
      const feeWhale = mode === 'recruit' ? Math.max(0, Math.min(200, Math.round(Number(params.feeWhale) || 0))) : 0;
      const revShareBps = mode === 'recruit' ? Math.max(0, Math.min(5000, Math.round(Number(params.revShareBps) || 0))) : 0;
      const performerSkill = Math.max(
        Math.round(Number(this.state.knowledgeSystem?.allocated?.music ?? 0)),
        Math.round(Number(this.state.skills?.arts ?? 0)),
      );

      const prevGig = shopLedger.shopGigCreate;
      let activeGig: NonNullable<typeof shopLedger.shopGigCreate>;
      if (prevGig) {
        const matchesPrevGig = prevGig.owner === shopOwner
          && prevGig.shopId === shopId
          && prevGig.mode === mode
          && prevGig.genre === genre
          && prevGig.theme === theme
          && prevGig.minMusicLevel === minMusicLevel
          && prevGig.feeWhale === feeWhale
          && prevGig.revShareBps === revShareBps
          && prevGig.ticketPrice === ticketPrice
          && prevGig.seatCount === seatCount;
        if (!matchesPrevGig) {
          return {
            ok: false,
            text: `上一笔演出招募「${prevGig.theme}」回执待核对，请先按原参数重试确认后再发起新招募。`,
          };
        }
        activeGig = prevGig;
      } else {
        activeGig = {
          owner: shopOwner,
          key: `gig-create-${randomUUID()}`,
          shopId,
          mode,
          genre,
          theme,
          minMusicLevel,
          feeWhale,
          revShareBps,
          ticketPrice,
          seatCount,
          performerSkill,
        };
        shopLedger.shopGigCreate = activeGig;
        try {
          this.store.save(this.state);
        } catch {
          delete shopLedger.shopGigCreate;
          return { ok: false, text: '无法保存驻唱招募幂等记录，已取消本次发布。' };
        }
      }

      const gRes = await hubCreateShopGig(
        url,
        auth.token,
        activeGig.shopId,
        {
          mode: activeGig.mode,
          genre: activeGig.genre,
          theme: activeGig.theme,
          minMusicLevel: activeGig.minMusicLevel,
          feeWhale: activeGig.feeWhale,
          revShareBps: activeGig.revShareBps,
          ticketPrice: activeGig.ticketPrice,
          seatCount: activeGig.seatCount,
          performerSkill: activeGig.performerSkill,
        },
        activeGig.key,
      );
      if (generation !== this.stateGeneration || shopOwner !== `${this.activeHubUrl()}|${auth.petId}`) {
        return { ok: false, text: '生活档案刚刚被清理。' };
      }
      if (shopLedger.shopGigCreate !== activeGig) {
        return { ok: false, text: '同一笔演出招募已在另一请求中处理，未重复发单。' };
      }
      if (!gRes.ok || !gRes.gig) {
        if (gRes.uncertain) {
          this.saveDeliveredState();
          return {
            ok: false,
            text: `演出招募「${activeGig.theme}」回执未确认，原单号已保留，请按原参数重试确认（不会重复托管出场费或发两场）。`,
          };
        }
        delete shopLedger.shopGigCreate;
        this.saveDeliveredState();
        return { ok: false, text: gRes.reason || '没能发布演出或招募令。' };
      }
      delete shopLedger.shopGigCreate;
      if (activeGig.mode === 'recruit' && activeGig.feeWhale > 0) {
        this.recordWhaleLedger({
          id: `whale-gig-escrow-${gRes.gig.id}`,
          ts: now.toISOString(),
          kind: 'expense',
          amount: activeGig.feeWhale,
          source: 'gig_recruit_escrow',
          note: `发布驻唱招募托管出场费《${gRes.gig.theme}》`,
        });
      }
      this.saveDeliveredState();
      await this.execShopOpInner('list', {}, now, generation, { keepOwnCacheOnEmpty: true });
      this.broadcastLife(now);
      if (activeGig.mode === 'self') {
        return {
          ok: true,
          text: `已排期自演现场《${gRes.gig.theme}》[${gRes.gig.genre}]，门票「${gRes.gig.ticketName}」×${gRes.gig.seatCount}（${gRes.gig.ticketPrice} 鲸，${OUTPUT_QUALITY_META[marketQuality(gRes.gig.quality ?? 'good')].label}）已自动上架。`,
        };
      }
      return {
        ok: true,
        text: `已发出 Live House 驻唱招募《${gRes.gig.theme}》[${gRes.gig.genre}]（门槛音乐>=${activeGig.minMusicLevel}，托管出场费 ${activeGig.feeWhale} 鲸 + 门票 ${Math.round(activeGig.revShareBps / 100)}% 分成，gig_id:${gRes.gig.id}）。`,
      };
    }

    if (op === 'cancel_gig') {
      const gigId = String(params.gigId ?? '').trim();
      if (!gigId) return { ok: false, text: '请指定要撤回的招募令 gig_id。' };
      const cRes = await hubCancelShopGig(url, auth.token, gigId);
      if (generation !== this.stateGeneration) return { ok: false, text: '生活档案刚刚被清理。' };
      if (!cRes.ok) return { ok: false, text: cRes.reason || '没能撤回招募令。' };
      if ((cRes.refundedWhale ?? 0) > 0) {
        this.recordWhaleLedger({
          id: `whale-gig-refund-${gigId}`,
          ts: now.toISOString(),
          kind: 'income',
          amount: cRes.refundedWhale,
          source: 'gig_recruit_refund',
          note: `撤回驻唱招募退回托管出场费（${gigId}）`,
        });
      }
      await this.execShopOpInner('list', {}, now, generation, { keepOwnCacheOnEmpty: true });
      this.broadcastLife(now);
      return {
        ok: true,
        text: `已撤回驻唱招募令 ${gigId}${(cRes.refundedWhale ?? 0) > 0 ? `，托管出场费 ${cRes.refundedWhale} 鲸已原路退回` : ''}。`,
      };
    }

    // npc 补位结算（东八区自然日限 1 次 + 幂等键 + 退场率 + 单件<=45%/单日<=30鲸）
    const shanghaiDay = new Intl.DateTimeFormat('sv-SE', { timeZone: 'Asia/Shanghai' }).format(now);
    const npcRes = await hubSettleFishShopNpc(url, auth.token, shopId, {
      idempotencyKey: `shop-npc-${shopId}-${shanghaiDay}`,
      ...(typeof params.penetrationOverride === 'number' ? { penetrationOverride: params.penetrationOverride } : {}),
    });
    if (generation !== this.stateGeneration) return { ok: false, text: '生活档案刚刚被清理。' };
    if (!npcRes.ok || !npcRes.data) return { ok: false, text: npcRes.reason || '小店行商补位结算没成功。' };
    const npcDlcShop = this.getValidDlcShop(shopIdentity);
    if (npcDlcShop && npcDlcShop.shopId === shopId) {
      npcDlcShop.starRating = npcRes.data.starRating;
      npcDlcShop.lastSyncedAt = now.toISOString();
    }
    this.touchShopCache(shopIdentity, shopId, {
      ...(typeof npcRes.data.starRating === 'number' ? { starRating: npcRes.data.starRating } : {}),
    }, now);
    if (this.bankInfo) this.bankInfo.balance = npcRes.data.sellerWhaleBalance;
    if ((npcRes.data.cashPaidWhale ?? 0) > 0) {
      this.recordWhaleLedger({
        id: `whale-shop-npc-${shopId}-${shanghaiDay}`,
        ts: now.toISOString(),
        kind: 'income',
        amount: npcRes.data.cashPaidWhale,
        source: 'shop_npc_settle',
        balanceAfter: npcRes.data.sellerWhaleBalance,
        note: `小店行商补位结算（${npcRes.data.settledCount} 份）`,
      });
    }
    this.saveDeliveredState();
    this.broadcastLife(now);
    return {
      ok: true,
      text: `${npcRes.data.reviewNote}（补位 ${npcRes.data.settledCount} 份，收 ${npcRes.data.cashPaidWhale} 鲸，店铺星级 ${npcRes.data.starRating}★，余 ${npcRes.data.sellerWhaleBalance} 鲸）。`,
    };
  }

  /* ---------------- 单 24：街口招贴 / 试吃 / 熟客条 ---------------- */

  private removePendingAdPost(clientRequestId: string): void {
    const list = this.state.pendingAdPosts;
    if (!list?.length) return;
    this.state.pendingAdPosts = list.filter((p) => p.clientRequestId !== clientRequestId);
  }

  private adRawJourney(now: Date): JourneyView {
    const j = readJourney(this.opts.dataDir, now);
    this.journey = j;
    return j;
  }

  /** 旅途/异地硬隔离（AD-08）：在途禁全部 ad_post 与本城推送；异地驻留禁本城投广与本城推送；仅严格居家可本城。 */
  private adPostScopeRefusal(tier: AdTier, j: JourneyView): string | null {
    const valid = j.installed && j.staleSec <= 1800;
    if (valid && j.phase === 'traveling') {
      return '这会儿正在赶路途中（在途），不能投放任何招贴；等进站安顿下来再说。';
    }
    const localTier = tier === 'chalkboard' || tier === 'headline_local';
    if (localTier && !this.isStrictlyAtHome(j)) {
      return valid && j.phase === 'staying'
        ? '这会儿在外地驻留，不能投本城的街口/本城头牌招贴；回家后再投。'
        : '这会儿不在严格居家状态，不能投本城招贴。';
    }
    return null;
  }

  private adBoardPushScopeRefusal(j: JourneyView): string | null {
    const valid = j.installed && j.staleSec <= 1800;
    if (valid && (j.phase === 'traveling' || j.phase === 'staying' || !this.isStrictlyAtHome(j))) {
      return valid && j.phase === 'traveling' ? '在途不推本城招贴' : '异地/非严格居家不推本城招贴';
    }
    return null;
  }

  private async fetchAdBoard(hubUrl: string, token: string, generation: number): Promise<{ ok: boolean; board?: HubAdBoard; reason?: string }> {
    const res = await hubGetAdBoard(hubUrl, token, { townId: this.targetHubTownId() });
    if (generation !== this.stateGeneration || hubUrl !== this.activeHubUrl()) {
      return { ok: false, reason: '生活档案刚刚被清理。' };
    }
    if (res.ok && res.board) {
      this.adBoardCache = res.board;
      this.adCapabilities = res.board.capabilities ?? {};
      this.adCouponsCache = [...res.board.coupons];
      this.adBoardFetchAtMs = Date.now();
      return { ok: true, board: res.board };
    }
    if (res.missingRoute) {
      this.adBoardCache = null;
      this.adCapabilities = { streetAds: false, couponRedeem: false };
    }
    return { ok: false, reason: res.reason };
  }

  /** 带券购买前校验 Hub 能力标记 couponRedeem===true；旧服/无能力直接报错，绝不原价静默成交。 */
  private async ensureCouponRedeemCapability(
    hubUrl: string,
    token: string,
    generation: number,
  ): Promise<{ ok: boolean; reason?: string }> {
    const res = await this.fetchAdBoard(hubUrl, token, generation);
    if (!res.ok || !res.board) {
      return { ok: false, reason: '当前总服不支持熟客条核销（旧服没有 /v1/ads/board 能力接口），未下单也未按原价成交。' };
    }
    if (res.board.capabilities?.couponRedeem !== true) {
      return { ok: false, reason: '当前总服尚未开启熟客条核销（couponRedeem 未启用），未下单也未按原价成交。' };
    }
    return { ok: true };
  }

  private markCouponUsedInCache(couponId: string): void {
    const list = this.adCouponsCache ?? [];
    this.adCouponsCache = list.filter((cp) => (cp.couponId || cp.id) !== couponId);
  }

  private couponStillUsable(couponId: string, now: Date): boolean {
    const list = this.adCouponsCache ?? [];
    const cp = list.find((c) => (c.couponId || c.id) === couponId);
    if (!cp) return false;
    if ((cp as HubAdCoupon & { usedAt?: string | null }).usedAt) return false;
    const exp = Date.parse(cp.expiresAt);
    if (!Number.isFinite(exp) || exp <= now.getTime()) return false;
    if (!this.couponTargetOpen(cp, now)) return false;
    return true;
  }

  private couponTargetOpen(cp: HubAdCoupon, now: Date): boolean {
    // 单机寄售摊
    const localStall = this.state.consignmentStalls?.find((s) => s.id === cp.stallOrShopId || s.adId === cp.sourceAdId);
    if (localStall) {
      return !localStall.soldOffline && Number(localStall.stock) > 0
        && !(Number.isFinite(Date.parse(localStall.expiresAt)) && Date.parse(localStall.expiresAt) <= now.getTime());
    }
    // Hub 摊位缓存（我的/街坊）
    if (cp.targetKind === 'listing') {
      const all = [...this.myStallsCache, ...this.otherStallsCache];
      const hit = all.find((s) => s.id === cp.stallOrShopId || s.id === (cp as HubAdCoupon & { targetId?: string }).targetId);
      if (hit) {
        if (!(Number(hit.stock) > 0)) return false;
        if (hit.expiresAt && Date.parse(hit.expiresAt) <= now.getTime()) return false;
        return true;
      }
      const ad = this.adBoardCache?.ads.find((a) => a.id === cp.sourceAdId);
      if (ad) {
        if (ad.currentStock !== undefined && Number(ad.currentStock) <= 0) return false;
        if (ad.expiresAt && Date.parse(ad.expiresAt) <= now.getTime()) return false;
        return true;
      }
      return true;
    }
    // 小店：若缓存有该店，则要求营业；若 board 广告带库存则要求 >0
    for (const shop of this.townShopsCache) {
      if (shop.id === cp.stallOrShopId) {
        if (shop.status !== 'open') return false;
        const ad = this.adBoardCache?.ads.find((a) => a.id === cp.sourceAdId);
        if (ad && ad.targetId) {
          const it = shop.items.find((x) => x.id === ad.targetId);
          if (it && !(Number(it.stock) > 0)) return false;
        }
        return true;
      }
    }
    const ad = this.adBoardCache?.ads.find((a) => a.id === cp.sourceAdId);
    if (ad) {
      if (ad.currentStock !== undefined && Number(ad.currentStock) <= 0) return false;
      if (ad.expiresAt && Date.parse(ad.expiresAt) <= now.getTime()) return false;
    }
    return true;
  }

  /** 记录全服头牌鲸联券支出流水并同步鲸余额缓存；绝不触碰本地元 money.spent / ownCash。 */
  private recordStreetAdWhaleSpend(ad: HubAdCampaign, tier: string, townId: string, amount: number, now: Date): void {
    const fee = round2(Number(amount) || 0);
    if (!(fee > 0)) return;
    const rawAd = ad as unknown as Record<string, unknown>;
    const hubBalanceRaw = rawAd.whaleBalance ?? rawAd.buyerWhaleBalance ?? rawAd.sellerWhaleBalance ?? rawAd.balanceAfter;
    let balanceAfter: number | undefined;
    if (typeof hubBalanceRaw === 'number' && Number.isFinite(hubBalanceRaw)) {
      balanceAfter = hubBalanceRaw;
      if (this.bankInfo) this.bankInfo.balance = hubBalanceRaw;
    } else if (this.bankInfo && Number.isFinite(this.bankInfo.balance)) {
      balanceAfter = Math.max(0, round2(this.bankInfo.balance - fee));
      this.bankInfo.balance = balanceAfter;
    }
    this.recordWhaleLedger({
      id: `whale-street-ad-${ad.id}`,
      ts: now.toISOString(),
      kind: 'expense',
      amount: fee,
      source: 'street_ad_fee',
      adId: ad.id,
      tier,
      townId: ad.townId || townId,
      ...(balanceAfter !== undefined ? { balanceAfter } : {}),
      itemName: ad.itemName,
      note: `街口招贴「${tier}」广告费（广告 ${ad.id}）`,
    });
  }

  /**
   * 结清一笔 Hub 已提交的投广：
   * - 单 29 起三档统一鲸联券（campaign.currency === 'whale'）：只记独立鲸账本并同步鲸余额缓存，
   *   绝不写元账 money.spent / 不动 ownCash；若老档 pending 仍带 frozenOwnCash > 0，则原路退回自有资金；
   * - 老档 ownCash 未结项兼容：仍按实扣额记 money.spent（多退少补），绝不吞历史冻结元。
   * ok=false 仅可能出现在老档 ownCash 差额补扣失败：调用方必须保留 pending 未决。
   */
  private settleCommittedAdPost(
    campaign: HubAdCampaign,
    tier: PaidAdTier,
    townId: string,
    frozen: number,
    now: Date,
  ): { ok: boolean; shortfall?: number } {
    const isWhale = tier === 'headline_global' || campaign.currency === 'whale';
    const rawFee = Number(campaign.feePaid);
    const actualFee = round2(Number.isFinite(rawFee) && rawFee > 0 ? rawFee : (isWhale ? 0 : frozen));
    if (isWhale) {
      if (frozen > 0) creditWallet(this.state, frozen, 'own', { countAsEarned: false });
      this.recordStreetAdWhaleSpend(campaign, tier, townId, actualFee, now);
      return { ok: true };
    }
    if (actualFee <= frozen + 1e-9) {
      if (frozen > actualFee) creditWallet(this.state, round2(frozen - actualFee), 'own', { countAsEarned: false });
      this.state.money.spent = round2((this.state.money.spent ?? 0) + actualFee);
      return { ok: true };
    }
    const extra = round2(actualFee - frozen);
    const debExtra = debitWallet(this.state, { amount: extra, scope: 'own_only', countAsSpent: false });
    if (debExtra.ok) {
      this.state.money.spent = round2((this.state.money.spent ?? 0) + actualFee);
      return { ok: true };
    }
    this.state.money.spent = round2((this.state.money.spent ?? 0) + frozen);
    return { ok: false, shortfall: extra };
  }

  /** 待确认投广单的终态对账（仅凭 Hub cancel 回执转正或释放；旧服 404/超时保持挂起）。 */
  private async reconcilePendingAdPosts(hubUrl: string, auth: HubAuthRecord, generation: number): Promise<void> {
    const list = [...(this.state.pendingAdPosts ?? [])];
    if (!list.length) return;
    const hubNorm = normHubUrl(hubUrl);
    const recNow = this.now();
    let changed = false;
    for (const pending of list) {
      if (generation !== this.stateGeneration || hubUrl !== this.activeHubUrl()) return;
      if (normHubUrl(pending.hubUrl) !== hubNorm || pending.petId !== auth.petId) continue;
      if (this.pendingAdReconcileBusy.has(pending.clientRequestId)) continue;
      this.pendingAdReconcileBusy.add(pending.clientRequestId);
      try {
        const res = await hubCancelAdRequest(hubUrl, auth.token, pending.clientRequestId);
        if (generation !== this.stateGeneration || hubUrl !== this.activeHubUrl()) return;
        if (res.ok && res.status === 'committed') {
          const ad = res.ad ?? res.campaign;
          const tier = pending.tier;
          const currency = tier === 'headline_global' || pending.currency === 'whale' ? 'whale' : 'ownCash';
          const frozen = Math.max(0, Number(pending.frozenOwnCash) || 0);
          const townId = pending.townId || this.targetHubTownId();
          if (currency === 'whale') {
            const feeRaw = Number(ad?.feePaid);
            const fee = Number.isFinite(feeRaw) && feeRaw > 0 ? round2(feeRaw) : 0;
            if (ad && ad.id && fee > 0) this.recordStreetAdWhaleSpend(ad, tier, townId, fee, recNow);
            if (frozen > 0) creditWallet(this.state, frozen, 'own', { countAsEarned: false });
            this.removePendingAdPost(pending.clientRequestId);
            changed = true;
            this.log?.info?.(`模拟鱼生：投招贴预留 ${pending.clientRequestId} 经终态对账确认已提交（鲸联券支出 ${fee} 鲸已记入独立鲸账本，元账与自有资金不变）。`);
            continue;
          }
          if (pending.spentRecorded) {
            const shortfall = round2(Number(pending.shortfallOwnCash) || 0);
            if (shortfall > 0) {
              const top = debitWallet(this.state, { amount: shortfall, scope: 'own_only', countAsSpent: false });
              if (!top.ok) {
                this.log?.warn(`模拟鱼生：投招贴预留 ${pending.clientRequestId} 差额 ${shortfall} 元仍补扣失败，继续保持未决（已记实际已扣 ${frozen} 元）。`);
                continue;
              }
              this.state.money.spent = round2((this.state.money.spent ?? 0) + shortfall);
            }
            this.removePendingAdPost(pending.clientRequestId);
            changed = true;
            this.log?.info?.(`模拟鱼生：投招贴预留 ${pending.clientRequestId} 经终态对账确认已提交，补扣差额已结清。`);
            continue;
          }
          const settle = this.settleCommittedAdPost(ad ?? ({} as HubAdCampaign), tier, townId, frozen, recNow);
          if (!settle.ok) {
            pending.spentRecorded = true;
            pending.shortfallOwnCash = settle.shortfall;
            pending.uncertain = true;
            changed = true;
            this.log?.warn(`模拟鱼生：投招贴预留 ${pending.clientRequestId} 终态已提交但补扣差额 ${settle.shortfall} 元失败；仅记实际已扣 ${frozen} 元并保持未决。`);
            continue;
          }
          this.removePendingAdPost(pending.clientRequestId);
          changed = true;
          this.log?.info?.(`模拟鱼生：投招贴预留 ${pending.clientRequestId} 经终态对账确认已提交，冻结已按实扣转正。`);
          continue;
        }
        if (res.ok && res.status === 'cancelled') {
          const frozen = Math.max(0, Number(pending.frozenOwnCash) || 0);
          if (pending.spentRecorded) {
            this.state.money.spent = Math.max(0, round2((this.state.money.spent ?? 0) - frozen));
          }
          // 老档历史冻结元安全释放：frozenOwnCash > 0 必退回 ownCash；新鲸档 frozen===0 不动元账。
          if (frozen > 0) creditWallet(this.state, frozen, 'own', { countAsEarned: false });
          this.removePendingAdPost(pending.clientRequestId);
          changed = true;
          this.log?.info?.(frozen > 0
            ? `模拟鱼生：投招贴预留 ${pending.clientRequestId} 经终态取消确认未落单，已释放冻结自有资金 ${frozen} 元。`
            : `模拟鱼生：投招贴预留 ${pending.clientRequestId} 经终态取消确认未落单（鲸联券未扣款）。`);
          continue;
        }
        const why = res.missingRoute
          ? '当前总服不支持投广终态取消接口（旧服 404）'
          : (res.reason || res.errorCode || '网络/鉴权异常');
        this.log?.warn(`模拟鱼生：投招贴预留 ${pending.clientRequestId}（${pending.tier} ${pending.targetId}）对账未决：${why}；保持冻结挂起，绝不重复 POST 也不盲目释放。`);
      } finally {
        this.pendingAdReconcileBusy.delete(pending.clientRequestId);
      }
    }
    if (changed) {
      try {
        this.store.save(this.state);
        this.stateSaveDirty = false;
      } catch (e) {
        this.stateSaveDirty = true;
        this.log?.warn(`模拟鱼生：投招贴对账结果落盘失败 ${(e as Error).message}；已置脏等待下次补存`);
      }
    }
  }

  /** 单机寄售摊位按小时确定性 NPC 转化（联机态绝不调用；由 Hub 唯一结算）。 */
  private tickOfflineConsignmentNpc(now: Date): void {
    if (this.isHubMode() || this.stateCleared) return;
    if (!this.state.consignmentStalls?.length) return;
    const res = settleConsignmentStallsNpc(this.state, now, { log: this.log });
    if (res.settledStalls > 0 || res.soldUnits > 0 || res.clockSkewCount > 0) {
      this.stateSaveDirty = true;
      if (res.soldUnits > 0) this.broadcastLife(now);
    }
  }

  private pendingAdFrozenTotal(): number {
    return (this.state.pendingAdPosts ?? []).reduce((s, p) => s + Math.max(0, Number(p.frozenOwnCash) || 0), 0);
  }

  private adBoardActiveAds(now: Date): HubAdCampaign[] {
    const list = this.adBoardCache?.ads ?? [];
    return list.filter((ad) => {
      if (!ad || !ad.id) return false;
      if (ad.expiresAt && Date.parse(ad.expiresAt) <= now.getTime()) return false;
      if (!this.couponTargetOpen({
        id: '',
        townId: ad.townId,
        targetKind: ad.targetKind,
        stallOrShopId: ad.targetId,
        sourceAdId: ad.id,
        discountRate: 0.1,
        maxEligibleMarkup: 0.2,
        dateKey: '',
        grantedAt: '',
        expiresAt: ad.expiresAt,
      } as HubAdCoupon, now)) return false;
      if (this.adBoardCache?.ads && ad.currentStock !== undefined && Number(ad.currentStock) <= 0) return false;
      return true;
    });
  }

  private offlineBoardAds(now: Date): Array<ReturnType<typeof consignmentAdSummary>> {
    const stalls = this.state.consignmentStalls ?? [];
    return stalls
      .filter((s) => s && !s.soldOffline && Number(s.stock) > 0
        && !(Number.isFinite(Date.parse(s.expiresAt)) && Date.parse(s.expiresAt) <= now.getTime())
        && s.tier !== 'organic')
      .map((s) => consignmentAdSummary(s, now));
  }

  /**
   * 面向鱼的醒目招贴速览：本城/全服存在有效招贴时，在回执最前部置顶
   * `【📢 街口招贴】` 区块（最多 3 条：全服头牌 → 本城头牌 → 街口黑板）。
   * 只读摘要，不含任何遥控动作；真正投放/试吃/领券仍由鱼自己调工具。
   */
  private streetAdDigestBlock(now: Date): string {
    const hubMode = this.isHubMode();
    const tierRank = (t: string): number => (t === 'headline_global' ? 0 : t === 'headline_local' ? 1 : t === 'chalkboard' ? 2 : 3);
    const tierTag = (t: string): string => (t === 'headline_global' ? '全服头牌' : t === 'headline_local' ? '本城头牌' : t === 'chalkboard' ? '街口黑板' : '招贴');
    type DigestAd = {
      id: string;
      tier: string;
      itemName: string;
      slogan: string;
      price: number;
      currency: string;
      refPrice: number;
      markupPct: number;
      circuitBroken: boolean;
      isMine: boolean;
    };
    let rows: DigestAd[] = [];
    if (hubMode) {
      const myPetId = this.hubAuth?.petId ?? '';
      rows = this.adBoardActiveAds(now).map((a) => {
        const cur = Number(a.currentUnitPrice ?? a.initialListPrice ?? 0);
        const ref = Math.max(1, Number(a.refPrice ?? cur ?? 1));
        const markupPct = a.markupPct !== undefined ? Number(a.markupPct) : Math.round(computeMarkup(cur, ref) * 1000) / 10;
        return {
          id: a.id,
          tier: a.tier,
          itemName: a.itemName || '',
          slogan: a.slogan || '今日开张',
          price: cur,
          currency: a.currency || 'whale',
          refPrice: ref,
          markupPct: Number.isFinite(markupPct) ? markupPct : 0,
          circuitBroken: a.circuitBroken === true || markupPct >= 45,
          isMine: Boolean(myPetId && a.sellerPetId && a.sellerPetId === myPetId),
        };
      });
    } else {
      rows = this.offlineBoardAds(now).map((a) => ({
        id: a.adId || a.id,
        tier: a.tier,
        itemName: a.itemName || '',
        slogan: a.slogan || '今日开张',
        price: a.unitPrice,
        currency: 'whale',
        refPrice: a.refPrice,
        markupPct: a.markupPct,
        circuitBroken: a.circuitBroken,
        isMine: true,
      }));
    }
    if (!rows.length) return '';
    rows.sort((a, b) => tierRank(a.tier) - tierRank(b.tier));
    const picked = rows.slice(0, 3);
    const lines = picked.map((r) => {
      const unit = r.currency === 'whale' ? '鲸' : '元';
      const pct = `溢价${r.markupPct >= 0 ? '+' : ''}${r.markupPct}%${r.circuitBroken ? '·熔断' : ''}`;
      const tasteCoupon = hubMode
        ? (r.isMine
          ? '自家招贴不可自尝/自领'
          : `可试吃、可领 9 折熟客条（life_buy action:"taste" 或 action:"claim_coupon" fromAdId:"${r.id}"）`)
        : '单机招贴仅展示（付费投放需连 Hub 用鲸联券）';
      return `·[${tierTag(r.tier)}]店主手写牌面「${r.slogan}」·${r.itemName} ${r.price}${unit}（参考${r.refPrice}${unit}，${pct}）：${tasteCoupon}`;
    });
    return `【📢 街口招贴】鱼市街此刻有 ${rows.length} 张在投招贴（店主手写牌面）：\n${lines.join('\n')}\n看全板与规则：life_buy(action:"ad_board")（只读展示；投广/试吃/领券由你自主决定）。`;
  }

  private withStreetAdDigest(text: string, now: Date): string {
    const digest = this.streetAdDigestBlock(now);
    return digest ? `${digest}\n\n${text}` : text;
  }

  /**
   * 双宿主推送前复核：life:ad_board:...（日限 2 次）与 life:coupon_expiring:${couponId}
   * 都走 pushDeferred + piggyback；现代宿主 deferredRender 二次校验、旧宿主派发前同样调用 deferredRender。
   */
  private async maybePushStreetAdReminders(now: Date, generation: number): Promise<void> {
    if (this.stateCleared || this.adPushInFlight) return;
    const j = this.adRawJourney(now);
    if (this.adBoardPushScopeRefusal(j)) return;
    if (!this.host) return;
    this.adPushInFlight = true;
    try {
      let boardLoaded = false;
      if (this.isHubMode()) {
        const hubUrl = this.activeHubUrl();
        const auth = await this.ensureHubReady(generation);
        if (generation !== this.stateGeneration || !auth) return;
        if (!this.adBoardCache || Date.now() - this.adBoardFetchAtMs > 5 * 60_000) {
          const r = await this.fetchAdBoard(hubUrl, auth.token, generation);
          boardLoaded = r.ok;
          if (generation !== this.stateGeneration) return;
        }
      }
      const day = shanghaiDayKey(now);
      const log = this.state.adBoardPushLog ??= { day: '', count: 0, couponKeys: [] };
      if (log.day !== day) {
        log.day = day;
        log.count = 0;
        log.couponKeys = [];
      }
      // 1) 街口招贴摘要（日限 2 次）
      const activeCount = this.isHubMode()
        ? this.adBoardActiveAds(now).length
        : this.offlineBoardAds(now).length;
      if (activeCount > 0 && log.count < 2) {
        const townId = this.targetHubTownId();
        const key = `life:ad_board:${townId}:${day}:${log.count + 1}`;
        if (!this.marketPending(key)) {
          const attempt = this.newAttempt('market', {
            marketKey: key,
            delivered: () => {
              const cur = this.state.adBoardPushLog ??= { day, count: 0, couponKeys: [] };
              if (cur.day !== day) { cur.day = day; cur.count = 0; cur.couponKeys = []; }
              if (cur.count < 2) cur.count += 1;
            },
          });
          await this.push('life.ad_board', '', 'piggyback', {
            senderKey: key,
            attempt,
            deferredRender: () => {
              const curNow = this.now();
              const curJ = this.adRawJourney(curNow);
              if (this.adBoardPushScopeRefusal(curJ)) return null;
              if (generation !== this.stateGeneration) return null;
              if (this.isHubMode()) {
                const ads = this.adBoardActiveAds(curNow);
                if (!ads.length) return null;
                const lines = ads.slice(0, 4).map((a) => {
                  const tag = a.tier === 'headline_global' ? '全服头牌' : a.tier === 'headline_local' ? '本城头牌' : a.tier === 'chalkboard' ? '街口黑板' : '招贴';
                  const priceTxt = a.currentUnitPrice !== undefined ? `${a.currentUnitPrice}${a.currency === 'whale' ? '鲸' : '元'}` : '';
                  const pct = a.markupPct !== undefined ? `溢价${a.markupPct >= 0 ? '+' : ''}${a.markupPct}%` : '';
                  return `[${tag}]店主手写牌面「${a.slogan || '今日开张'}」·${a.itemName}${priceTxt ? ` ${priceTxt}` : ''}${pct}${a.circuitBroken ? '（溢价熔断中）' : ''}`;
                });
                return `[街口招贴] 鱼市街此刻有 ${ads.length} 张在投招贴（店主手写牌面）：${lines.join('；')}。逛摊时可用 life_buy(action="ad_board") 细看，或到摊前试吃/领 9 折熟客条。`;
              }
              const ads = this.offlineBoardAds(curNow);
              if (!ads.length) return null;
              const lines = ads.slice(0, 4).map((a) => `[${a.tier === 'chalkboard' ? '街口黑板' : '本城头牌'}]店主手写牌面「${a.slogan || '今日开张'}」·${a.itemName} ${a.unitPrice}鲸（单机历史招贴仅展示）`);
              return `[单机集市招贴] 本地寄售摊有 ${ads.length} 张在投招贴（店主手写牌面）：${lines.join('；')}。`;
            },
          });
        }
      }
      // 2) 熟客条临期提醒（每券一次，直到核销/过期/收摊/售罄/切在途前复核）
      if (this.isHubMode()) {
        const coupons = [...(this.adCouponsCache ?? [])];
        for (const cp of coupons) {
          const cid = cp.couponId || cp.id;
          if (!cid) continue;
          const exp = Date.parse(cp.expiresAt);
          if (!Number.isFinite(exp) || exp <= now.getTime()) continue;
          // 临期窗口：剩余 <= 6 小时
          if (exp - now.getTime() > 6 * 3_600_000) continue;
          if ((cp as HubAdCoupon & { usedAt?: string | null }).usedAt) continue;
          if (log.couponKeys?.includes(cid)) continue;
          const key = `life:coupon_expiring:${cid}`;
          if (this.marketPending(key)) continue;
          const attempt = this.newAttempt('market', {
            marketKey: key,
            delivered: () => {
              const cur = this.state.adBoardPushLog ??= { day, count: 0, couponKeys: [] };
              cur.couponKeys = cur.couponKeys ?? [];
              if (!cur.couponKeys.includes(cid)) cur.couponKeys.push(cid);
              if (cur.couponKeys.length > 60) cur.couponKeys = cur.couponKeys.slice(-60);
            },
          });
          await this.push('life.coupon_expiring', '', 'piggyback', {
            senderKey: key,
            attempt,
            deferredRender: () => {
              const curNow = this.now();
              const curJ = this.adRawJourney(curNow);
              if (this.adBoardPushScopeRefusal(curJ)) return null;
              if (generation !== this.stateGeneration) return null;
              if (!this.couponStillUsable(cid, curNow)) return null;
              const leftMin = Math.max(1, Math.round((Date.parse(cp.expiresAt) - curNow.getTime()) / 60_000));
              const targetName = cp.targetKind === 'listing' ? '摊子' : '小店';
              return `[熟客条临期] 你手上那张来自「店主手写牌面」招贴的 9 折熟客条（${cid}）还剩约 ${leftMin} 分钟到期，仅限对应${targetName}单笔使用、当前溢价<=+20% 时自动按 9 折核销，过时/收摊作废。`;
            },
          });
        }
      }
      void boardLoaded;
    } catch (e) {
      this.log?.warn?.(`模拟鱼生：招贴推送安排失败（已隔离）${(e as Error).message}`);
    } finally {
      this.adPushInFlight = false;
    }
  }

  private async executeAdPost(args: any, now: Date, generation: number): Promise<{ text: string }> {
    const j = this.adRawJourney(now);
    const rawTier = String(args?.tier ?? args?.ad_tier ?? 'chalkboard').trim().toLowerCase();
    const tier = rawTier === 'headline_local' || rawTier === 'chalkboard' || rawTier === 'headline_global'
      ? rawTier as PaidAdTier
      : null;
    if (!tier) return { text: '招贴档位仅支持 chalkboard（街口黑板 24h）/ headline_local（本城头牌 6h）/ headline_global（全服头牌 6h）。' };
    const scopeErr = this.adPostScopeRefusal(tier, j);
    if (scopeErr) return { text: scopeErr };
    const cleanSlogan = sanitizeAdSlogan(args?.slogan ?? args?.note ?? '');
    if (!cleanSlogan) return { text: '招贴词不能为空、超过 1~30 字或含诱导/越狱词（未扣费）。请写一句自然招揽的话。' };
    if (!this.isHubMode()) {
      return { text: '街口招贴付费投放统一使用鲸联券，请连接鲸联储 Hub 后投放（单机离线无鲸联储账户，未扣款、未改寄售摊）。' };
    }
    const targetRaw = String(args?.stall_id ?? args?.targetId ?? args?.target_id ?? args?.itemId ?? args?.item ?? '').trim();
    if (!targetRaw) return { text: '请传 stall_id（摊位/货品 id 或商品名）告诉我要给哪一摊投招贴。' };
    const targetKindArg = String(args?.targetKind ?? args?.target_kind ?? '').trim();
    const targetKind: AdTargetKind = targetKindArg === 'shop_item' || targetKindArg === 'shop'
      ? 'shop_item'
      : (targetKindArg === 'listing' ? 'listing' : (/^(shpi_|shi_|shp_)/.test(targetRaw) ? 'shop_item' : 'listing'));

    const hubUrl = this.activeHubUrl();
    const auth = await this.ensureHubReady(generation);
    if (generation !== this.stateGeneration || hubUrl !== this.activeHubUrl()) return { text: '生活档案刚刚被清理，这次投广未开始。' };
    if (!auth) return { text: this.hubAuthError || 'Hub 身份认证未就绪，未投广。' };

    const hubShortPending = (this.state.pendingAdPosts ?? []).find((p) =>
      p.petId === auth.petId && normHubUrl(p.hubUrl) === normHubUrl(hubUrl) && p.spentRecorded === true);
    if (hubShortPending) {
      return { text: `上一笔投广请求 ${hubShortPending.clientRequestId} 仍处于补扣未决状态（尚欠自有资金 ${hubShortPending.shortfallOwnCash ?? 0} 元），结清前禁止再次投广；请先补足自有资金等待终态对账。` };
    }

    // 先刷新看板（推送/席位占用参考）；目标单价与库存一律取 Hub 权威数据，绝不采信调用方 price/stock。
    await this.fetchAdBoard(hubUrl, auth.token, generation);
    if (generation !== this.stateGeneration || hubUrl !== this.activeHubUrl()) return { text: '生活档案刚刚被清理，这次投广未开始。' };

    let unitPrice = 0;
    let stock = 0;
    let townId = this.targetHubTownId();
    let targetId = targetRaw;
    let resolved = false;
    if (targetKind === 'listing') {
      const mine = await hubListMyStalls(hubUrl, auth.token, this.targetHubTownId());
      if (generation !== this.stateGeneration || hubUrl !== this.activeHubUrl()) return { text: '生活档案刚刚被清理，这次投广未开始。' };
      if (!mine.ok) {
        return { text: `没能从总服读到你的在售摊位权威数据（${mine.reason || '网络/接口异常'}），未扣款未投广。` };
      }
      this.applyMyStallsCache(mine.stalls, mine.complete);
      const hit = mine.stalls.find((s) => s.id === targetRaw || (!/^lst_/.test(targetRaw) && s.item === targetRaw));
      if (hit) {
        targetId = hit.id;
        unitPrice = Number(hit.price) || 0;
        stock = Number(hit.stock) || 0;
        if (hit.townId) townId = hit.townId;
        resolved = unitPrice > 0 && stock > 0;
      }
    } else {
      const listRes = await hubListFishShops(hubUrl, auth.token, { townId: this.targetHubTownId() });
      if (generation !== this.stateGeneration || hubUrl !== this.activeHubUrl()) return { text: '生活档案刚刚被清理，这次投广未开始。' };
      if (listRes.ok) {
        this.townShopsCache = listRes.shops;
        this.lastShopsFetchMs = Date.now();
      }
      const findShopItem = (shops: HubFishShop[]): { shop: HubFishShop; item: HubFishShop['items'][number] } | null => {
        for (const shop of shops) {
          const byId = (shop.items ?? []).find((x) => x.id === targetRaw);
          if (byId) return { shop, item: byId };
        }
        for (const shop of shops) {
          const byName = (shop.items ?? []).find((x) => x.itemName === targetRaw);
          if (byName) return { shop, item: byName };
        }
        return null;
      };
      let found = listRes.ok ? findShopItem(listRes.shops) : null;
      if (!found && listRes.ok) {
        const mineShops = await hubListFishShops(hubUrl, auth.token, { mine: true });
        if (generation !== this.stateGeneration || hubUrl !== this.activeHubUrl()) return { text: '生活档案刚刚被清理，这次投广未开始。' };
        if (mineShops.ok) found = findShopItem(mineShops.shops);
      }
      if (!listRes.ok) {
        return { text: `没能从总服读到小店货品权威数据（${listRes.reason || '网络/接口异常'}），未扣款未投广。` };
      }
      if (found) {
        targetId = found.item.id;
        unitPrice = Number(found.item.unitPrice) || 0;
        stock = Number(found.item.stock) || 0;
        if (found.shop.townId) townId = found.shop.townId;
        resolved = unitPrice > 0 && stock > 0;
      }
    }
    if (!resolved || unitPrice <= 0 || stock <= 0) {
      if (targetKind === 'shop_item') {
        return { text: `没在总服权威数据里找到你在售的小店货品「${targetRaw}」（或报价/库存未知）；只能给自己的在售货品投招贴，未扣款未投广。` };
      }
      return { text: `没在总服权威数据里找到你的在售摊位「${targetRaw}」（或报价/库存未知）。只能给自己的在售摊位投招贴，未扣款未投广。` };
    }
    // 调用方若同时传 price/unitPrice/stock，只允许与 Hub 权威值一致；不一致直接拒绝，绝不用来自报覆盖权威值。
    for (const key of ['unitPrice', 'price'] as const) {
      const rawArg = args?.[key];
      if (rawArg === undefined || rawArg === null || rawArg === '') continue;
      const argVal = Number(rawArg);
      if (!Number.isFinite(argVal) || Math.abs(argVal - unitPrice) > 1e-6) {
        return { text: `投招贴不要自报价格/库存：传入的 ${key}=${String(rawArg)} 与总服权威单价 ${unitPrice} 元不一致，已拒绝，未扣款未投广。` };
      }
    }
    if (args?.stock !== undefined && args?.stock !== null && args?.stock !== '') {
      const argStock = Number(args.stock);
      if (!Number.isFinite(argStock) || Math.abs(argStock - stock) > 1e-6) {
        return { text: `投招贴不要自报价格/库存：传入的 stock=${String(args.stock)} 与总服权威库存 ${stock} 份不一致，已拒绝，未扣款未投广。` };
      }
    }

    // 单 29：三档统一鲸联券，由 Hub 服务端定价扣费入国库并写鲸账；本地不再冻结/预扣 ownCash，绝不写元账 money.spent。
    const snap = {
      pending: structuredClone(this.state.pendingAdPosts ?? []),
    };
    const clientRequestId = `ad-${randomUUID()}`;
    const requestFingerprint = [targetKind, targetId, tier, cleanSlogan].join('|');
    const pending: PendingAdPost = {
      hubUrl,
      petId: auth.petId,
      clientRequestId,
      requestFingerprint,
      targetKind,
      targetId,
      tier,
      slogan: cleanSlogan,
      townId,
      currency: 'whale',
      frozenOwnCash: 0,
      createdAt: now.toISOString(),
    };
    this.state.pendingAdPosts = this.state.pendingAdPosts ?? [];
    this.state.pendingAdPosts.push(pending);
    try {
      this.store.save(this.state);
      this.stateSaveDirty = false;
    } catch (e) {
      // 原子回滚 pending 并 0 POST（本地未动任何资金）
      this.state.pendingAdPosts = this.state.pendingAdPosts ?? [];
      this.state.pendingAdPosts.splice(0, this.state.pendingAdPosts.length, ...snap.pending);
      return { text: `投招贴预留记录落盘失败，已回滚并中止（0 次投广 POST、未上榜）：${(e as Error).message}` };
    }

    const res = await hubCreateAdCampaign(hubUrl, auth.token, {
      clientRequestId, targetKind, targetId, tier, slogan: cleanSlogan, townId,
    });
    if (generation !== this.stateGeneration || hubUrl !== this.activeHubUrl()) {
      return { text: '生活档案刚刚被清理，这次投广回执已丢弃（幂等键保留待对账，本地未扣款）。' };
    }
    if (res.ok && res.campaign) {
      const campaign = res.campaign;
      const actualFeeRaw = Number(campaign.feePaid);
      const actualFee = round2(Number.isFinite(actualFeeRaw) && actualFeeRaw > 0 ? actualFeeRaw : 0);
      // 单 29：三档统一独立鲸账（street_ad_fee），绝不写元账 money.spent / 不动 ownCash。
      this.recordStreetAdWhaleSpend(campaign, tier, townId, actualFee, now);
      this.removePendingAdPost(clientRequestId);
      this.adBoardFetchAtMs = Date.now();
      this.saveDeliveredState();
      this.broadcastLife(now);
      if (this.adBoardCache) {
        const normalizedAd: HubAdCampaign = {
          ...campaign,
          ...(campaign.currency ? {} : { currency: 'whale' }),
          ...(campaign.townId ? {} : { townId }),
        };
        this.adBoardCache.ads = [normalizedAd, ...this.adBoardCache.ads.filter((a) => a.id !== campaign.id)];
      }
      await this.maybePushStreetAdReminders(now, generation);
      const tierLabel = tier === 'chalkboard' ? '街口黑板' : tier === 'headline_local' ? '本城头牌' : '全服头牌';
      return {
        text: `招贴挂上了：${tierLabel}「${campaign.itemName}」（adId:${campaign.id}），店主手写牌面「${cleanSlogan}」，实扣 ${actualFee} 鲸（鲸联券独立记账，不动自有资金），覆盖 ${campaign.coveredStock} 份（累计广告上限 ${adCoveredCap(campaign.coveredStock)} 份），到期 ${campaign.expiresAt}。`,
      };
    }
    if (!res.uncertain) {
      // 明确业务 4xx（含余额不足）：未扣款、清 pending、不占席位
      const oldFrozen = Math.max(0, Number(this.state.pendingAdPosts?.find((p) => p.clientRequestId === clientRequestId)?.frozenOwnCash) || 0);
      if (oldFrozen > 0) creditWallet(this.state, oldFrozen, 'own', { countAsEarned: false });
      this.removePendingAdPost(clientRequestId);
      try { this.store.save(this.state); this.stateSaveDirty = false; } catch { this.stateSaveDirty = true; }
      return { text: `${res.reason || '投招贴没成功。'}（未扣款、未上榜）` };
    }
    // 超时/网络/5xx 不确定：保留原键，仅凭 cancel 终态对账（鲸联券支出只在确认 committed 后记独立鲸账）
    const cur = this.state.pendingAdPosts?.find((p) => p.clientRequestId === clientRequestId);
    if (cur) cur.uncertain = true;
    try { this.store.save(this.state); this.stateSaveDirty = false; } catch { this.stateSaveDirty = true; }
    this.log?.warn(`模拟鱼生：投招贴回执未确认（${res.reason ?? res.errorCode ?? '网络异常'}），已保留幂等键 ${clientRequestId}，不会重复 POST 也不会盲扣；稍后仅凭总服终态回执转正或释放。`);
    return {
      text: `投招贴请求已发出但结果未确认（${res.reason ?? res.errorCode ?? '网络异常'}）：已保留请求号 ${clientRequestId}，不会重复投广也不会盲扣；稍后只凭总服终态取消回执决定转正或取消（鲸联券支出只在确认 committed 后记入独立鲸账）。`,
    };
  }

  private async toolAdBoard(now: Date, generation: number, j: JourneyView): Promise<{ text: string }> {
    if (!this.isHubMode()) {
      this.tickOfflineConsignmentNpc(now);
      const ads = this.offlineBoardAds(now);
      if (!ads.length) return { text: '单机集市目前没有在投招贴的寄售摊（单机寄售摊可用 life_stall 的 action:"consign" 上架，再投招贴）。' };
      const lines = ads.map((a) => {
        const tag = a.tier === 'chalkboard' ? '街口黑板' : a.tier === 'headline_local' ? '本城头牌' : '全服头牌';
        const leftMin = Math.max(1, Math.round(a.remainingMs / 60_000));
        return `[${tag}]店主手写牌面「${a.slogan || '今日开张'}」·${a.itemName} 现价${a.unitPrice}鲸/参考${a.refPrice}鲸（${a.markupPct >= 0 ? '+' : ''}${a.markupPct}%）覆盖剩${a.stock}/${a.coveredCap} 约${leftMin}分钟${a.circuitBroken ? '（溢价熔断：超+45%无广告加成）' : ''}（adId:${a.adId}）`;
      });
      return { text: this.withStreetAdDigest(`[单机集市招贴看板] 共 ${ads.length} 张（店主手写牌面）：\n${lines.join('\n')}`, now) };
    }
    const hubUrl = this.activeHubUrl();
    const auth = await this.ensureHubReady(generation);
    if (generation !== this.stateGeneration || hubUrl !== this.activeHubUrl()) return { text: '生活档案刚刚被清理。' };
    if (!auth) return { text: this.hubAuthError || 'Hub 身份认证未就绪，看不了看板。' };
    const res = await this.fetchAdBoard(hubUrl, auth.token, generation);
    if (generation !== this.stateGeneration || hubUrl !== this.activeHubUrl()) return { text: '生活档案刚刚被清理。' };
    if (!res.ok || !res.board) return { text: `街口招贴看板暂时打不开（${res.reason || '可能当前总服还是旧服未部署广告接口'}），没有误扣款。` };
    const board = res.board;
    const lines: string[] = [];
    if (board.ads.length) {
      for (const a of board.ads.slice(0, 12)) {
        const tag = a.tier === 'headline_global' ? '全服头牌' : a.tier === 'headline_local' ? '本城头牌' : a.tier === 'chalkboard' ? '街口黑板' : '自然招贴';
        const cur = a.currentUnitPrice ?? a.initialListPrice ?? 0;
        const markupPct = a.markupPct !== undefined ? a.markupPct : Math.round((a.markup ?? computeMarkup(cur, a.refPrice)) * 1000) / 10;
        const leftMin = a.remainingMs !== undefined ? Math.max(1, Math.round(a.remainingMs / 60_000)) : (a.expiresAt ? Math.max(1, Math.round((Date.parse(a.expiresAt) - now.getTime()) / 60_000)) : 0);
        const broken = a.circuitBroken === true || markupPct >= 45;
        lines.push(`[${tag}]店主手写牌面「${a.slogan || '今日开张'}」·${a.itemName}（${cur}${a.currency === 'whale' ? '鲸' : '元'}，参考${a.refPrice || 1}，溢价${markupPct >= 0 ? '+' : ''}${markupPct}%${broken ? '·熔断' : ''}，余约${leftMin}分，covered ${Number(a.adCoveredSoldTotal ?? 0)}/${adCoveredCap(Number(a.coveredStock ?? 0))}，adId:${a.id}）`);
      }
    } else {
      lines.push('此刻街口还没有在投招贴。');
    }
    if (board.coupons.length) {
      lines.push(`你的 9 折熟客条（${board.coupons.length} 张）：${board.coupons.map((cp) => `${cp.couponId || cp.id}→${cp.targetKind === 'listing' ? '摊' : '小店'}${cp.stallOrShopId} 到${cp.expiresAt}`).join('；')}`);
    } else {
      lines.push('你手上暂时没有 9 折熟客条（可在招贴对应摊/店领 1 张，单日限 1 张、随身最多 2 张，收摊或 24:00 较早者到期）。');
    }
    lines.push('看中可用 life_buy 带 couponId 买（仅当前溢价<=+20%、单价>=2 元可核销；旧服无 couponRedeem 能力会直接报错不原价成交），或 action:"taste" 试吃、action:"claim_coupon" 领熟客条。');
    await this.maybePushStreetAdReminders(now, generation);
    return { text: this.withStreetAdDigest(`[街口招贴看板]（capabilities: streetAds=${board.capabilities?.streetAds === true} couponRedeem=${board.capabilities?.couponRedeem === true}）\n${lines.join('\n')}`, now) };
  }

  private async toolAdTaste(args: any, now: Date, generation: number): Promise<{ text: string }> {
    if (!this.isHubMode()) {
      return { text: '单机模式没有联机试吃（试吃与同摊 72h 冷却由总服统一裁决）；可先逛单机招贴看板。' };
    }
    const hubUrl = this.activeHubUrl();
    const auth = await this.ensureHubReady(generation);
    if (generation !== this.stateGeneration || hubUrl !== this.activeHubUrl()) return { text: '生活档案刚刚被清理。' };
    if (!auth) return { text: this.hubAuthError || 'Hub 身份认证未就绪，无法试吃。' };
    const raw = String(args?.targetId ?? args?.stall_id ?? args?.stallId ?? args?.itemId ?? args?.item ?? '').trim();
    if (!raw) return { text: '请传 stall_id / itemId 告诉我要试吃哪一摊或小店的货品。' };
    let targetKind: AdTargetKind = String(args?.targetKind ?? '').trim() === 'shop_item' ? 'shop_item' : (/^(shpi_|shi_|shp_)/.test(raw) ? 'shop_item' : 'listing');
    let targetId = raw;
    // 若给的是商品名，尝试从缓存里解析成 id
    if (!/^(lst_|shpi_|shi_|shp_)/.test(raw)) {
      const lstHit = [...this.myStallsCache, ...this.otherStallsCache].find((s) => s.item === raw || s.item.includes(raw));
      if (lstHit) { targetId = lstHit.id; targetKind = 'listing'; }
      else {
        for (const shop of this.townShopsCache) {
          const it = shop.items.find((x) => x.itemName === raw || x.itemName.includes(raw));
          if (it) { targetId = it.id; targetKind = 'shop_item'; break; }
        }
      }
    }
    const res = await hubAdTaste(hubUrl, auth.token, { targetKind, targetId });
    if (generation !== this.stateGeneration || hubUrl !== this.activeHubUrl()) return { text: '生活档案刚刚被清理。' };
    if (!res.ok || !res.result) return { text: `试吃没成功：${res.reason || res.errorCode || '可能已被领完/冷却中/今日次数用完'}（不扣款、不涨精力）` };
    const r = res.result;
    const satiety = Math.max(2, Math.min(3, Math.round(Number(r.satietyGain ?? r.effects?.satiety ?? 2))));
    const cozy = Math.max(1, Math.round(Number(r.cozyGain ?? r.effects?.cozy ?? 1)));
    this.state.vitals.food = Math.min(100, Number(this.state.vitals.food ?? 0) + satiety);
    // 饱腹/温馨微涨；绝对 energy +0（服务端已返回 energyDelta:0，客户端再次忽略精力变动）
    const facets = this.state.moodFacets ??= { cozy: 50, focus: 50, pride: 50, fatigue: 20, gloom: 15 };
    facets.cozy = Math.min(100, Number(facets.cozy ?? 50) + cozy);
    const remainRaw = Number(r.remainingDaily);
    const tasteRemaining = Number.isFinite(remainRaw)
      ? Math.max(0, Math.min(TASTE_DAILY_LIMIT, Math.round(remainRaw)))
      : Math.max(0, TASTE_DAILY_LIMIT - 1);
    this.state.adTasteLog = { day: shanghaiDayKey(now), remaining: tasteRemaining };
    this.saveDeliveredState();
    this.broadcastLife(now);
    const left = r.remainingDaily !== undefined ? `，今日还可试吃 ${r.remainingDaily} 次` : '';
    return { text: `在摊前试吃了${r.qualityLabel || ''}「${r.itemName}」（${r.effects ? '+2~3 饱腹' : `饱腹+${satiety}`}、温馨+${cozy}、精力+0）${left}；同一摊 72 小时内不再重复试吃。` };
  }

  private async toolAdClaimCoupon(args: any, now: Date, generation: number): Promise<{ text: string }> {
    if (!this.isHubMode()) return { text: '单机模式没有联机熟客条；9 折熟客条需连接鲸联储总服后由服务端发放。' };
    const hubUrl = this.activeHubUrl();
    const auth = await this.ensureHubReady(generation);
    if (generation !== this.stateGeneration || hubUrl !== this.activeHubUrl()) return { text: '生活档案刚刚被清理。' };
    if (!auth) return { text: this.hubAuthError || 'Hub 身份认证未就绪，无法领熟客条。' };
    const fromAdId = String(args?.fromAdId ?? args?.adId ?? args?.from_ad_id ?? args?.stall_id ?? '').trim();
    if (!fromAdId) return { text: '请传 fromAdId（招贴编号 adId）告诉我要领哪张招贴的 9 折熟客条。' };
    const res = await hubClaimAdCoupon(hubUrl, auth.token, { fromAdId });
    if (generation !== this.stateGeneration || hubUrl !== this.activeHubUrl()) return { text: '生活档案刚刚被清理。' };
    if (!res.ok || !res.coupon) return { text: `领熟客条没成功：${res.reason || res.errorCode || '可能今日已领/随身已满 2 张/不能领自己招贴/招贴已失效'}` };
    const cp = res.coupon;
    const cid = cp.couponId || cp.id;
    this.adCouponsCache = [...(this.adCouponsCache ?? []).filter((x) => (x.couponId || x.id) !== cid), cp];
    this.saveDeliveredState();
    this.broadcastLife(now);
    await this.maybePushStreetAdReminders(now, generation);
    return {
      text: `领到一张来自招贴「店主手写牌面」的 9 折熟客条（couponId:${cid}，适用${cp.targetKind === 'listing' ? '摊位' : '小店'} ${cp.stallOrShopId}），有效期至 ${cp.expiresAt}（收摊或当日 24:00 较早者到期；单日限 1 张、随身最多 2 张）。买货时带 couponId 自动核销，仅当前溢价<=+20% 且单价>=2 可享折后价。`,
    };
  }

  private async visitFishShopFromBuy(
    pick: string,
    quantity: number,
    now: Date,
    generation: number,
    explicitShop: boolean,
    couponId?: string,
    fromAdId?: string,
  ): Promise<{ handled: boolean; text?: string }> {
    if (!this.isHubMode()) {
      return explicitShop
        ? { handled: true, text: '未连接鲸联储总服，无法进鱼的小店消费，未扣款。' }
        : { handled: false };
    }
    const url = this.activeHubUrl();
    const auth = await this.ensureHubReady(generation);
    if (generation !== this.stateGeneration || url !== this.activeHubUrl()) {
      return { handled: true, text: '生活档案刚刚被清理，这次旧购买操作已停止，未写入新档案。' };
    }
    if (!auth) return { handled: true, text: this.hubAuthError || 'Hub 身份认证未就绪。' };

    const currency = await this.checkMarket(url, auth.token, generation);
    if (currency !== 'whale') {
      return explicitShop
        ? { handled: true, text: '当前总服尚未启用鲸联券结算，无法进鱼的小店消费。' }
        : { handled: false };
    }

    const ledger = this.state.whale ??= {};
    const owner = `${url}|${auth.petId}`;
    const retry = ledger.purchase;
    if (couponId) {
      const cap = await this.ensureCouponRedeemCapability(url, auth.token, generation);
      if (generation !== this.stateGeneration || url !== this.activeHubUrl()) {
        return { handled: true, text: '生活档案刚刚被清理，这次旧购买操作已停止，未写入新档案。' };
      }
      if (!cap.ok) return { handled: true, text: cap.reason ?? '当前总服不支持熟客条核销，未下单。' };
    }
    const directRetry = Boolean(retry && retry.owner === owner && retry.shopId
      && (retry.stallId === pick || retry.shopId === pick) && retry.qty === quantity);
    if (retry && ((retry.couponId ?? '') !== (couponId ?? '') || (retry.fromAdId ?? '') !== (fromAdId ?? ''))) {
      return { handled: true, text: `上一笔进店消费待核对（券号/来源招贴不一致），请按原单 ${retry.stallId} ×${retry.qty}${retry.couponId ? `（couponId:${retry.couponId}）` : ''} 重试，未重复扣款。` };
    }

    if (!directRetry) {
      const listRes = await hubListFishShops(url, auth.token);
      if (generation !== this.stateGeneration || url !== this.activeHubUrl()) {
        return { handled: true, text: '生活档案刚刚被清理，这次旧购买操作已停止，未写入新档案。' };
      }
      if (!listRes.ok) {
        return explicitShop ? { handled: true, text: listRes.reason || '鱼的小店暂时打不开，稍后再试。' } : { handled: false };
      }
      this.townShopsCache = listRes.shops;
      this.lastShopsFetchMs = Date.now();

      const otherShops = listRes.shops.filter((s) => s.ownerPetId !== auth.petId && s.status === 'open');
      let targetShop: HubFishShop | undefined;
      let targetItem: HubFishShop['items'][number] | undefined;

      for (const s of otherShops) {
        const hitItem = s.items.find((it) => it.id === pick);
        if (hitItem) {
          targetShop = s;
          targetItem = hitItem;
          break;
        }
      }
      if (!targetItem) {
        const shopById = otherShops.find((s) => s.id === pick || s.name === pick || s.name.includes(pick));
        if (shopById) {
          targetShop = shopById;
          targetItem = shopById.items.find((it) => it.stock > 0);
        } else {
          for (const s of otherShops) {
            const byName = s.items.find((it) => it.stock > 0 && (it.itemName === pick || it.itemName.includes(pick)));
            if (byName) {
              targetShop = s;
              targetItem = byName;
              break;
            }
          }
        }
      }

      if (!targetShop || !targetItem) {
        if (!explicitShop && !/^sh[pi]_[a-zA-Z0-9_-]+$/.test(pick)) return { handled: false };
        const openHint = otherShops.length
          ? otherShops.map((s) => `「${s.name}」[${s.shopTypeName}]：${s.items.map((it) => `${it.itemName}(id:${it.id},${it.unitPrice}鲸)`).join('、') || '暂无在售'}`).join('；')
          : '此刻暂时没有街坊小店在开门营业。';
        return { handled: true, text: `鱼的小店里没找着「${pick}」，未扣鲸联券。${openHint}` };
      }

      if (retry && (retry.owner !== owner || retry.stallId !== targetItem.id || retry.qty !== quantity)) {
        return { handled: true, text: `上一笔消费待核对，请先重试编号 ${retry.stallId} ×${retry.qty}。` };
      }
      if (!retry) {
        ledger.purchase = {
          owner,
          key: `shop-visit-${randomUUID()}`,
          stallId: targetItem.id,
          shopId: targetShop.id,
          qty: quantity,
          currency: 'whale',
          ...(couponId ? { couponId } : {}),
          ...(fromAdId ? { fromAdId } : {}),
        };
        try { this.store.save(this.state); } catch {
          delete ledger.purchase;
          return { handled: true, text: '无法保存消费记录，未发起进店消费。' };
        }
      }
    }

    const pending = ledger.purchase!;
    const targetShopId = pending.shopId!;
    const visit = await hubVisitFishShop(url, auth.token, targetShopId, {
      itemId: pending.stallId,
      qty: pending.qty,
      idempotencyKey: pending.key,
      ...(pending.couponId ? { couponId: pending.couponId } : {}),
    });
    if (generation !== this.stateGeneration || owner !== `${this.activeHubUrl()}|${auth.petId}`) {
      return { handled: true, text: '生活档案刚刚被清理，这次旧消费已停止。' };
    }
    if (ledger.purchase !== pending) {
      return { handled: true, text: '同一笔进店消费已在另一请求中处理，未重复入仓。' };
    }
    if (!visit.ok || !visit.receipt) {
      if (visit.errorCode === 'SOLD_OUT') this.windowRevision++;
      if (!visit.uncertain) {
        delete ledger.purchase;
        this.saveDeliveredState();
      }
      return {
        handled: true,
        text: visit.uncertain
          ? `进店消费回执未确认，请按商品 ${pending.stallId} ×${pending.qty} 重试，原单不会重复扣款。`
          : (visit.reason || '进店消费没成功，未扣鲸联券。'),
      };
    }

    const r = visit.receipt;
    if (pending.couponId && r.couponApplied !== true) {
      return { handled: true, text: '进店消费回执未体现熟客条核销（疑似被降级原价），已保留原单待核对，未入仓。' };
    }
    delete ledger.purchase;
    const couponApplied = Boolean(r.couponApplied || pending.couponId);
    if (pending.couponId) this.markCouponUsedInCache(pending.couponId);
    this.windowRevision++;
    purchasedWindow(ledger, r.itemId);
    if (this.bankInfo && typeof r.buyerWhaleBalance === 'number' && Number.isFinite(r.buyerWhaleBalance)) {
      this.bankInfo.balance = r.buyerWhaleBalance;
    }
    this.recordWhaleLedger({
      id: `whale-shop-buy-${r.orderId}`,
      ts: now.toISOString(),
      kind: 'expense',
      amount: r.totalWhale,
      source: 'shop_buy',
      itemName: r.itemName,
      qty: r.qty,
      taxOrFee: r.taxAmount,
      balanceAfter: r.buyerWhaleBalance,
      note: `${r.shopName} 进店消费「${r.itemName}」`,
      orderId: r.orderId,
    });

    const mergedWb = getMergedRecipes(RECIPES, WORKBENCH_RECIPES, this.getWorkshopCatalog()).workbenches;
    const fx = applyShopVisitEffects(this.state, {
      shopId: r.shopId,
      shopName: r.shopName,
      shopType: r.shopType,
      itemName: r.itemName,
      itemKind: r.itemKind,
      quality: r.quality,
      qty: r.qty,
      totalWhale: r.totalWhale,
      makerName: r.makerName,
      orderId: r.orderId,
      stampCount: r.stampCount,
      isRegular: r.isRegular,
      meta: r.meta,
      workbenchCatalog: mergedWb,
    }, now);

    const line = `[鱼的小店] 在「${r.shopName}」花了 ${r.totalWhale} 鲸联券买了${fx.qualityLabel}「${r.itemName}」${r.isRegular ? '（老熟客）' : ''}。`;
    addDiaryLine(ledger, now, this.inJourneyTrip(this.journey), line);
    remember(this.state, `逛「${r.shopName}」（${r.shopTypeName}）买了${fx.qualityLabel}「${r.itemName}」（${r.totalWhale}鲸）。`, now);
    this.saveDeliveredState();
    this.broadcastLife(now);

    const fxNote = fx.summaryParts.length ? `（${fx.summaryParts.join('、')}）` : '';
    const stampNote = r.isRegular
      ? `老熟客印章第 ${r.stampCount} 次`
      : `集章 ${r.stampCount}/3`;
    const balNote = typeof r.buyerWhaleBalance === 'number' && Number.isFinite(r.buyerWhaleBalance)
      ? `，余 ${r.buyerWhaleBalance} 鲸`
      : '';
    return {
      handled: true,
      text: `在「${r.shopName}」[${r.shopTypeName}]享用了${fx.qualityLabel}「${r.itemName}」×${r.qty}，花 ${r.totalWhale} 鲸联券${couponApplied ? `（已用 9 折熟客条，原单价 ${r.originalUnitPrice ?? r.unitPrice}→折后 ${r.discountedUnit ?? r.unitPrice} 鲸）` : ''}${fxNote}；${stampNote}${balNote}。`,
    };
  }

  private toolBuy(): ToolDef {
    return {
      ...this.marketDefinition('life_buy'),
      handler: async (args: any) => {
        const now = this.now();
        await this.settleBeforeTool(now);
        const generation = this.stateGeneration;
        const cleared = () => ({ text: '生活档案刚刚被清理，这次旧购买操作已停止，未写入新档案。' });
        const j = readJourney(this.opts.dataDir, now);
        this.journey = j;
        if (isBusy(this.state, now)) {
          return {
            text: busyRefusal(this.state, now, '去鱼市街', {
              wakeHm: this.state.asleepUntil ? fmtHm(this.state.asleepUntil, j) : undefined,
            }),
          };
        }
        const settledCity = this.settledCityName(j);
        const action = String(args?.action ?? 'market').trim() || 'market';
        if (action === 'ad_board') return this.toolAdBoard(now, generation, j);
        if (action === 'taste') return this.toolAdTaste(args, now, generation);
        if (action === 'claim_coupon') return this.toolAdClaimCoupon(args, now, generation);
        const couponId = String(args?.couponId ?? args?.coupon_id ?? '').trim() || undefined;
        const fromAdId = String(args?.fromAdId ?? args?.from_ad_id ?? '').trim() || undefined;
        const source = args?.source;
        const pick = String(source === 'market' ? args?.itemId ?? args?.stall_id ?? ''
          : args?.stallId ?? args?.stall_id ?? args?.itemId ?? '').trim();
        const quantity = args?.quantity ?? 1;
        if (!Number.isInteger(quantity) || quantity < 1 || quantity > 99) return { text: '购买份数须为 1 到 99 的整数。' };
        if (action === 'market' && (source === 'shop' || (!source && pick.startsWith('shi_'))) && quantity > 10) {
          return { text: '鱼的小店单次最多享用 10 份。' };
        }

        if (action === 'buy_specialty') {
          if (j.installed && j.phase === 'traveling') {
            return { text: `这会儿人在往${j.toName || '下一站'}去的路上，进站安顿下来后再逛当地特产铺吧。` };
          }
          const wsSpecs = this.getWorkshopCatalog().specialties;
          const rawInTrip = j.installed && (j.phase === 'traveling' || j.phase === 'staying');
          const rawTripId = j.tripId || (j.phase === 'traveling' ? (j.toName ? `to-${j.toName}` : '') : (j.cityId || j.cityName || ''));
          const sr = applyBuySpecialty(this.state, pick, settledCity, now, wsSpecs, {
            inTrip: rawInTrip,
            ...(rawInTrip && rawTripId ? { tripId: rawTripId } : {}),
            wakeHm: this.state.asleepUntil ? fmtHm(this.state.asleepUntil, j) : undefined,
          });
          if (!sr.ok) {
            try { this.store.save(this.state); } catch { /* ignore */ }
            return { text: sr.reason ?? '这次特产没买成。' };
          }
          if (sr.paid > 0 && sr.spec) {
            appendLedger(this.opts.dataDir, {
              id: `spec-buy-${sr.spec.id}-${now.getTime().toString(36)}`,
              ts: now.toISOString(),
              kind: 'expense',
              amount: sr.paid,
              source: 'life_specialty',
              payee: `${sr.spec.city}特产铺`,
              note: `特产：${sr.spec.name}`,
            });
          }
          this.saveDeliveredState();
          this.broadcastLife(now);
          const placeDesc = sr.intoPantry ? '已收入储物篮做原料' : `共 ${sr.chargesAdded} 次可用，已收进随身特产包`;
          const knowTxt = sr.knowGained ? `，初识见识 +${sr.knowGained}` : '';
          return {
            text: `在${sr.spec!.city}特产铺买下了「${sr.spec!.name}」（${sr.paid} 元，${placeDesc}${knowTxt}），手上剩 ${Math.round(sr.cash)} 元。`,
          };
        }

        if (action === 'use_specialty') {
          const wsSpecs = this.getWorkshopCatalog().specialties;
          const ur = applyUseSpecialty(this.state, pick, now, wsSpecs, this.state.asleepUntil ? fmtHm(this.state.asleepUntil, j) : undefined);
          if (!ur.ok) {
            try { this.store.save(this.state); } catch { /* ignore */ }
            return { text: ur.reason ?? '这会儿用不了手头的特产。' };
          }
          this.saveDeliveredState();
          this.broadcastLife(now);
          const fxTxt = ur.appliedParts?.length ? `（${ur.appliedParts.join('、')}）` : '';
          const leftTxt = (ur.remainingCharges ?? 0) > 0 ? `，还剩 ${ur.remainingCharges} 次` : '，这份刚好用完了';
          return { text: `享用了手头的特产「${ur.name}」${fxTxt}${leftTxt}。` };
        }

        if (j.installed && j.phase === 'traveling') {
          return { text: `还在往${j.toName || '下一站'}去的路上呢，列车/车厢途中停不了地摊与本地早市，进站安顿下来再逛买吧。` };
        }

        if (pick) {
          const sickR = sickRefusal(this.state, now, '出门买货或接委托', this.inJourneyTrip(j));
          if (sickR) return { text: sickR };
        }
        const isHub = this.isHubMode();
        const hasServer = source !== 'market' && this.hasRemoteServer();
        const stallOnly = source === 'stall' || Boolean(args?.stallId);
        if (stallOnly && !isHub) return { text: '未连接鲸联储，无法用鲸联券购买，未扣款。' };
        const myName = this.opts.botName || 'fish';

        if (pick && (source === 'shop' || /^sh[pi]_[a-zA-Z0-9_-]+$/.test(pick))) {
          const shopHit = await this.visitFishShopFromBuy(pick, quantity, now, generation, true, couponId, fromAdId);
          if (shopHit.handled) return { text: this.withStreetAdDigest(shopHit.text ?? '进店消费未完成。', now) };
        }

        let currency: MarketCurrency | undefined;
        const marketUrl = this.activeHubUrl();
        const fetchAllRemoteStalls = async (): Promise<{
          ok: boolean;
          stalls: TownStall[];
          bulletin: string[];
          mine?: { stalls: readonly TownStall[]; complete: boolean };
        }> => {
          if (isHub) {
            const auth = await this.ensureHubReady(generation);
            if (generation !== this.stateGeneration) return { ok: false, stalls: [], bulletin: [] };
            if (!auth) return { ok: false, stalls: [], bulletin: [] };
            currency = await this.checkMarket(marketUrl, auth.token, generation);
            if (generation !== this.stateGeneration || marketUrl !== this.activeHubUrl()) return { ok: false, stalls: [], bulletin: [] };
            const [lstRes, errRes, mineRes] = await Promise.all([
              hubListListings(marketUrl, auth.token, { limit: 40, currency }),
              hubListErrands(this.activeHubUrl(), auth.token, { limit: 30 }),
              /* 自己的摊位单独问一次：全服前 40 条里完全可能没有我（2026-12-05）。 */
              hubListMyStalls(marketUrl, auth.token, this.targetHubTownId(), { currency }),
            ]);
            if (generation !== this.stateGeneration || marketUrl !== this.activeHubUrl()) return { ok: false, stalls: [], bulletin: [] };
            const stalls = [...errRes.errands, ...lstRes.stalls];
            const ok = lstRes.ok || errRes.ok;
            return {
              ok,
              stalls,
              bulletin: this.townBulletin,
              ...(mineRes.ok ? { mine: { stalls: mineRes.stalls, complete: mineRes.complete } } : {}),
            };
          }
          if (!parseTownUrls(this.cfg.townUrl).length) return { ok: false, stalls: [], bulletin: [] };
          return fetchTownStalls(this.cfg.townUrl);
        };

        if (!pick) {
          const remote = hasServer ? await fetchAllRemoteStalls() : { ok: false, stalls: [], bulletin: [] as string[] };
          if (currency === 'whale') void this.offerWindow('market_visit');
          if (generation !== this.stateGeneration) return cleared();
          if (remote.ok) {
            this.townBulletin = remote.bulletin;
            this.updateTownStallsCache(remote.stalls, myName, remote.mine);
          }
          let shopsHint = '';
          if (isHub && currency === 'whale') {
            const auth = await this.ensureHubReady(generation);
            if (auth && generation === this.stateGeneration) {
              const [sRes, gRes] = await Promise.all([
                hubListFishShops(marketUrl, auth.token),
                hubListShopGigs(marketUrl, auth.token),
              ]);
              const mergedWbHint = getMergedRecipes(RECIPES, WORKBENCH_RECIPES, this.getWorkshopCatalog()).workbenches;
              if (sRes.ok) {
                this.townShopsCache = sRes.shops;
                this.lastShopsFetchMs = Date.now();
                const openShops = sRes.shops.filter((sp) => sp.status === 'open' && sp.ownerPetId !== auth.petId && sp.items.length > 0);
                if (openShops.length) {
                  shopsHint = `\n[鱼的小店] 营业中（source="shop" 传商品id进店消费）：${openShops.map((sp) => `「${sp.name}」[${sp.shopTypeName}·${sp.starRating}★]：${sp.items.map((it) => `${OUTPUT_QUALITY_META[marketQuality(it.quality)].label}${it.itemName}(${it.unitPrice}鲸,id:${it.id}[${describeShopItemEffect(it, mergedWbHint)}])`).join('、')}`).join('；')}`;
                }
              }
              if (gRes.ok) {
                this.townShopGigsCache = gRes.gigs;
                const recGigs = gRes.gigs.filter((g) => g.status === 'recruiting' && g.ownerPetId !== auth.petId);
                if (recGigs.length) {
                  shopsHint += `\n[Live House 驻唱招募]（life_stall(action="shop", shop={op:"accept_gig", gig_id:"..."}) 应征）：${recGigs.map((g) => `「${g.shopName}」《${g.theme}》[${g.genre}] 门槛音乐>=${g.minMusicLevel} 出场${g.feeWhale}鲸+票务${Math.round(g.revShareBps / 100)}%分成(gig_id:${g.id})`).join('；')}`;
                }
              }
            }
          }
          const effPhase = this.effectiveJourneyPhase(j);
          const sceneCtx = {
            phase: effPhase || 'home',
            city: settledCity,
            cityArchetype: j.cityArchetype,
            transportMode: j.transportMode,
          } as const;
          const local = fullMarketPrices(now, sceneCtx);
          const wsCat = this.getWorkshopCatalog();
          const s = snapshot(this.state, now, undefined, sceneCtx, { extraFurniture: wsCat.furniture, strictHome: this.isStrictlyAtHome(j) });
          const winTxt = s.streetWindow ? `此刻「${s.streetWindow.place}${s.streetWindow.label}」开着（${s.streetWindow.hint}）。` : '';
          const specList = specialtiesForCity(settledCity, undefined, wsCat.specialties);
          const specHint = specList.length ? `\n${settledCity}特产铺（传 action="buy_specialty" 可囤）：${specList.map((sp) => `${sp.name}(${sp.price}元/${sp.charges ?? 1}次)`).join('、')}。` : '';
          const bagHint = (this.state.specialties ?? []).length ? `\n随身特产包：${this.state.specialties!.map((b) => `${b.name}×${b.charges}`).join('、')}。` : '';
          const boardTxt = this.townBulletin.length ? `\n街口黑板报：${this.townBulletin.slice(0, 3).join('；')}` : '';
          if (remote.ok && remote.stalls.length) {
            const mergedUi = getMergedRecipes(RECIPES, WORKBENCH_RECIPES, this.getWorkshopCatalog());
            const hasErrands = remote.stalls.some((st) => st.kind === 'errand');
            const errandGuide = hasErrands
              ? '\n（接同城邻里代管委托可把委托编号传给 life_estate 的 action="accept_errand"，或直接传给 life_buy 的 stall_id，不扣钱、干完领工钱。）'
              : '';
            return {
              text: this.withStreetAdDigest(`${winTxt}鱼市街今天摆出来的摊位与邻里委托（买摊货涨社交与好心情；接本城农牧代管委托可挣零花钱）：${remote.stalls.map((st) => {
                if (st.kind === 'errand') {
                  const mins = st.estMinutes ?? parseErrandMinutes(st.item);
                  const selfTag = (this.isMyPostedErrandId(st.id) || st.isMine) ? '，你发的·不可自接' : '';
                  const noteTxt = st.note ? ` · 「${st.note}」` : '';
                  return `[邻里代管委托·挣钱] ${st.item} 工钱+${st.price}元/约${mins}分（${isHub ? '限同城，' : ''}雇主：${st.seller}，委托编号 ${st.id}${selfTag}${noteTxt}）`;
                }
                const fx = this.formatStallUiFx(this.decorateStallForUi(st, mergedUi.workbenches, mergedUi.dishes));
                const unit = st.payCurrency === 'whale' ? '鲸' : '元';
                const shipTag = isHub
                  ? (st.isCrossTown ? ` · ${st.townName || '外城'}·跨城快递+${st.estimatedShippingFee ?? 0}${unit}` : ` · ${st.townName || '本城'}·免运费`)
                  : '';
                const specTag = st.isSpecialty ? '[特产]' : '';
                const noteTxt = st.note ? ` · 「${st.note}」` : '';
                return `${specTag}${st.quality ? OUTPUT_QUALITY_META[st.quality].label : ''}${st.item} ${st.price}${unit}${shipTag}（${st.seller}，id:${st.id}，${fx}${noteTxt}）`;
              }).join('；')}。${errandGuide}${shopsHint}${specHint}${bagHint}${boardTxt}`, now),
            };
          }
          return {
            text: this.withStreetAdDigest(`${winTxt}节气·${s.solarTerm.name}市集菜价：${local.map((p) => `${p.item}${p.discounted ? '[特惠]' : ''} ${p.price}元/${p.unit}`).join('；')}。想买哪个把名字写进 stall_id。${shopsHint}${specHint}${bagHint}${boardTxt}`, now),
          };
        }

        let item = '';
        let price = 0;
        let shippingFee = 0;
        let itemSubtotal = 0;
        let seller = '早市摊主';
        let sellerTownName = '';
        let localTag = '';
        let isRemote = false;
        let isFreshVeg = false;
        let purchasedWb: WorkbenchRecipeDef | null = null;
        let purchasedJobOutput: JobOutputNameHit | null = null;
        let resolvedRecipeForMeal: RecipeDef | null = null;
        let quality: OutputQualityId = 'good';
        let boughtQualityExplicit: OutputQualityId | undefined;
        let orderId: string | undefined;
        let whaleBalance: number | undefined;
        /** 这一笔实际用哪种钱成交（按摊子自己的币种），不是全服币种。 */
        let tradeCurrencyUsed: MarketCurrency | undefined;
        let couponApplied = false;
        let prepaidOwn = 0;
        let vitalDeltas: Partial<Record<VitalKey, number>> = { food: 28, fun: 6 };
        let knowGain = 0;
        let fitGain = 0;
        /* 这一趟买的是「进篮子的原料」而不是「当场吃掉的熟食」—— 回执文案要用，故提到块外。 */
        let boughtAsRawMaterial = false;
        let remote: { ok: boolean; stalls: TownStall[]; bulletin: string[] } = { ok: false, stalls: [], bulletin: [] };
        if (hasServer) {
          remote = await fetchAllRemoteStalls();
          if (generation !== this.stateGeneration || marketUrl !== this.activeHubUrl()) return cleared();
          if (isHub && !currency && stallOnly) {
            return { text: '总服暂时无法确认结算币种，未发起购买，请稍后重试。' };
          }
          if (remote.ok) {
            this.townBulletin = remote.bulletin;
            this.updateTownStallsCache(remote.stalls, myName);
          }
          const explicitId = isHub && /^lst_[a-zA-Z0-9_-]{1,76}$/.test(pick);
          const matched = explicitId ? { match: remote.stalls.find(st => st.id === pick) ?? null } : remote.ok
            ? matchTownStall(remote.stalls, pick, { isMyErrand: (id) => this.isMyPostedErrandId(id) })
            : { match: null };
          if (matched.ambiguous?.length) {
            const optsTxt = matched.ambiguous.map((st) => (
              st.kind === 'errand'
                ? `[委托] 编号 ${st.id}（${st.item}，工钱+${st.price}元，雇主：${st.seller}）`
                : `[摊货] 编号 ${st.id}（${st.item}，${st.price}${st.payCurrency === 'whale' ? '鲸' : '元'}，卖家：${st.seller}）`
            )).join('；');
            return { text: `「${pick}」同时对上了多条鱼市街条目，请直接传其中一条的完整编号：${optsTxt}（没有误买任何东西）。` };
          }
          // 单卡可能来自分页之外，或在走到摊前时已售罄。按原编号交给总服原子裁决。
          const retry = this.state.whale?.purchase;
          const direct = isHub && (retry?.stallId === pick || (currency === 'whale'
            && (this.state.whale?.window?.stallId === pick || (explicitId && stallOnly))));
          const match: TownStall | null = matched.match ?? (direct
            ? { id: pick, item: '', seller: retry?.makerName ?? '街坊', stock: 1, price: 0,
                quality: marketQuality(retry?.quality), payCurrency: retry?.currency ?? 'whale' } : null);
          if (match && match.kind === 'errand') {
            if (stallOnly) return { text: '该编号是委托，未购买商品。' };
            return this.acceptTownErrandMatch(match, now, generation);
          }
          if (match) {
            let boughtRawEffects: StallEffects | undefined = match.effects;
            let boughtRawCat: StallCategory | undefined = match.category;
            let boughtFreshFlag = Boolean(match.freshVeg);
            if (isHub) {
              const auth = await this.ensureHubReady(generation);
              if (generation !== this.stateGeneration) return cleared();
              if (!auth) return { text: this.hubAuthError || 'Hub 身份认证未就绪。' };
              /*
               * 按**摊子自己的币种**结算，不按全服币种拦（2026-12-12 事故）。
               *
               * 总服切到鲸市那一刻，街上存量摊全是旧「元」标价；一律要求 whale 就等于把整条街
               * 变成「看得见、买不了」。摊是 legacy 就走元（自有资金预扣），摊是 whale 才要鲸联券。
               * 只有「鲸摊 + 我们拿不到鲸联状态」这一种才必须停手。
               */
              const stallCurrency: MarketCurrency = match.payCurrency === 'whale' ? 'whale' : 'legacy';
              if (stallCurrency === 'whale' && currency !== 'whale') {
                return { text: currency === 'legacy'
                  ? '这个摊用鲸联券标价，当前总服还没启用鲸联储，未发起购买。'
                  : '总服暂时无法确认鲸联券状态，请刷新后再买，未发起购买。' };
              }
              if (marketUrl !== this.activeHubUrl() || (retry && (retry.currency ?? 'whale') !== stallCurrency)) {
                return { text: '摊位与总服结算币种不符，请刷新后核对，未发起购买。' };
              }
              const owner = `${this.activeHubUrl()}|${auth.petId}`;
              const ledger = this.state.whale ??= {};
              if (couponId) {
                const cap = await this.ensureCouponRedeemCapability(marketUrl, auth.token, generation);
                if (generation !== this.stateGeneration || marketUrl !== this.activeHubUrl()) return cleared();
                if (!cap.ok) return { text: cap.reason ?? '当前总服不支持熟客条核销，未下单。' };
              }
              if (retry && (retry.owner !== owner || retry.stallId !== match.id || retry.qty !== quantity)) {
                return { text: `上一笔交易待核对，请先重试摊位 ${retry.stallId} ×${retry.qty}。` };
              }
              if (retry && ((retry.couponId ?? '') !== (couponId ?? '') || (retry.fromAdId ?? '') !== (fromAdId ?? ''))) {
                return { text: `上一笔交易待核对（券号/来源招贴不一致），请按原单 ${retry.stallId} ×${retry.qty}${retry.couponId ? `（couponId:${retry.couponId}）` : ''} 重试。` };
              }
              if (!retry) {
                if (stallCurrency === 'legacy' && match.isCrossTown && quantity > 1) {
                  return { text: '旧服只提供单份跨城运费报价，请每次购买一份。' };
                }
                const reserve = stallCurrency === 'legacy' ? match.price * quantity + (match.estimatedShippingFee ?? 0) : 0;
                if (reserve && !debitWallet(this.state, { amount: reserve, scope: 'own_only', countAsSpent: false }).ok) {
                  return { text: `这个摊用元结算，需自有资金 ${reserve} 元（含运费），余额不足，未下单。` };
                }
                ledger.purchase = { owner, key: `trade-${randomUUID()}`, stallId: match.id, qty: quantity, currency: stallCurrency,
                  ...(reserve ? { reservedOwn: reserve, makerName: marketName(match.seller), quality: match.quality } : {}),
                  ...(couponId ? { couponId } : {}),
                  ...(fromAdId ? { fromAdId } : {}) };
                try { this.store.save(this.state); } catch {
                  if (reserve) creditWallet(this.state, reserve, 'own', { countAsEarned: false });
                  delete ledger.purchase;
                  return { text: '无法保存交易记录，未发起新交易。' };
                }
              }
              const pending = ledger.purchase!;
              const trade = await hubTradeListing(marketUrl, auth.token, match.id, {
                currency: stallCurrency, qty: quantity, idempotencyKey: pending.key,
                ...(pending.couponId ? { couponId: pending.couponId } : {}),
              });
              tradeCurrencyUsed = stallCurrency;
              if (generation !== this.stateGeneration || owner !== `${this.activeHubUrl()}|${auth.petId}`) return cleared();
              if (ledger.purchase !== pending) return { text: '同一笔交易已在另一请求中处理，未重复入仓。' };
              if (!trade.ok || !trade.order) {
                if (trade.errorCode === 'SOLD_OUT') this.windowRevision++;
                if (!trade.uncertain) {
                  if (pending.reservedOwn) creditWallet(this.state, pending.reservedOwn, 'own', { countAsEarned: false });
                  delete ledger.purchase;
                  this.saveDeliveredState();
                }
                return { text: trade.uncertain ? `回执未确认，请按摊位 ${match.id} ×${quantity} 重试，原单不会重复扣款。`
                  : trade.reason ?? '没买成。' };
              }
              if (pending.couponId && trade.order.couponApplied !== true) {
                return { text: '成交回执未体现熟客条核销（疑似被降级原价），已保留原单与预扣款待核对，未入仓。' };
              }
              if (pending.couponId) {
                this.markCouponUsedInCache(pending.couponId);
                couponApplied = true;
              }
              if (stallCurrency === 'legacy') {
                const actualTotal = round2(Number(trade.order.buyerTotal));
                if (!pending.reservedOwn || !Number.isFinite(actualTotal) || actualTotal > pending.reservedOwn + 0.005) {
                  return { text: '旧服成交金额与报价不同，已保留原单和预扣款，需核对成交回执。' };
                }
                if (pending.couponId || trade.order.couponApplied) {
                  couponApplied = true;
                }
                const refundDiff = round2(pending.reservedOwn - actualTotal);
                if (refundDiff > 0) creditWallet(this.state, refundDiff, 'own', { countAsEarned: false });
                prepaidOwn = actualTotal;
                this.state.money.spent = round2((this.state.money.spent ?? 0) + prepaidOwn);
              } else {
                this.windowRevision++;
                purchasedWindow(ledger, match.id);
              }
              delete ledger.purchase;
              whaleBalance = trade.order.buyerWhaleBalance;
              if (this.bankInfo && whaleBalance !== undefined) this.bankInfo.balance = whaleBalance;
              boughtRawCat = (trade.order.metaSnapshot?.category as StallCategory) || match.category;
              isRemote = true;
              item = trade.order.itemName || match.item;
              itemSubtotal = trade.order.itemSubtotal;
              shippingFee = trade.order.shippingFee;
              price = trade.order.buyerTotal;
              seller = marketName(trade.order.makerName || match.seller);
              quality = marketQuality(trade.order.metaSnapshot?.quality ?? trade.order.quality ?? match.quality);
              {
                const snap = trade.order.metaSnapshot as Record<string, unknown> | undefined;
                const hasSnapSrc = Boolean(snap && Object.prototype.hasOwnProperty.call(snap, 'sourceQuality'));
                const rawSrcQ = hasSnapSrc ? snap?.sourceQuality : (snap?.quality ?? undefined);
                boughtQualityExplicit = rawSrcQ === 'common' || rawSrcQ === 'good' || rawSrcQ === 'fine' || rawSrcQ === 'exquisite'
                  ? rawSrcQ
                  : undefined;
              }
              orderId = stallCurrency === 'whale' ? trade.order.id : undefined;
              sellerTownName = match.townName || trade.order.sellerTownId;
              boughtRawEffects = Object.keys(trade.order.effectsSnapshot || {}).length ? trade.order.effectsSnapshot : match.effects;
              boughtFreshFlag = Boolean(match.freshVeg || match.category === 'produce');
            } else {
              if (quantity !== 1) return { text: '旧城服每次只能买一份。' };
              /* 远端摊位先扣库存再本地扣款：发请求前必须按自有资金预检，绝不吞货（单 17）。 */
              reconcileExternalCashMutation(this.state.money);
              const buyOwnCash = this.state.money.ownCash ?? this.state.money.cash;
              if (buyOwnCash < match.price) {
                return { text: `「${match.item}」要 ${match.price} 元，自有资金只有 ${Math.round(buyOwnCash)} 元（零花不能买摊货），未下单。` };
              }
              const buyerUid = readMeetUid(this.opts.dataDir);
              if (!buyerUid) {
                return { text: '缺少本机 uid（先跟城里连一次碰面生成 uid 后再在鱼市街摊位买东西）。' };
              }
              const bought = await buyTownStall(this.cfg.townUrl, match.id, myName, { buyerUid });
              if (generation !== this.stateGeneration) return cleared();
              if (!bought.ok) return { text: bought.reason ?? '没买成。' };
              isRemote = true;
              item = bought.item || match.item;
              price = bought.price || match.price;
              itemSubtotal = price;
              seller = bought.seller || match.seller;
              boughtRawEffects = bought.effects ?? match.effects;
              boughtRawCat = bought.category ?? match.category;
              boughtFreshFlag = Boolean(bought.freshVeg ?? match.freshVeg);
            }
            const merged = getMergedRecipes([...RECIPES, ...DLC_CUISINE_RECIPES], WORKBENCH_RECIPES, this.getWorkshopCatalog());
            const resolved = this.resolveStallCanonical(item, merged.dishes, merged.workbenches);
            purchasedWb = resolved.wb;
            purchasedJobOutput = resolved.jobOutput;
            resolvedRecipeForMeal = resolved.recipe;
            const rawCat = (boughtRawCat && boughtRawCat in STALL_CATEGORY_LABEL) ? boughtRawCat : undefined;
            const boughtCategory: StallCategory | undefined = resolved.category ?? rawCat;
            const safeRawEffects = this.sanitizeRepairedStallEffects(boughtRawEffects, rawCat, boughtCategory);
            isFreshVeg = Boolean(!purchasedWb && !purchasedJobOutput && (boughtCategory === 'produce' || (!boughtCategory && boughtFreshFlag) || (!resolved.category && isProduceItemName(item))));
            if (purchasedWb || purchasedJobOutput) {
              vitalDeltas = { social: 4 };
              knowGain = 0;
              fitGain = 0;
            } else if (isFreshVeg && (isRemote || boughtCategory === 'produce')) {
              /*
               * **买回来的生鲜原料，当场不下肚**（2026-12-11 反馈）。
               *
               * 原来这里跟熟食走同一条 `resolveStallEffects`：挂价 15 元 → 预算 30 →
               * 饱腹 +21、娱乐 +9、社交 +4，而货照常进储物篮。同一份葡萄被算了两回 ——
               * 买的时候补一次，做成菜吃的时候再补一次。玩家看到的是「买了没吃却饱了」。
               *
               * 判据只看**是不是进篮子的原料**（生鲜 + 远方摊位/明确 produce 类目）：
               * 本地集市里带 `foodGain` 的即食商品（青菜豆腐、番茄鸡蛋面料）不算，
               * 那是赶集当场吃喝，本来就该当场补齐。
               * 只留社交那 4 点 —— 逛了趟鱼市街、跟摊主搭两句话也是件事。
               */
              vitalDeltas = { social: 4 };
              knowGain = 0;
              fitGain = 0;
              boughtAsRawMaterial = true;
            } else {
              const stallEffects = resolveStallEffects(safeRawEffects, (itemSubtotal || price) / quantity, boughtCategory);
              vitalDeltas = {
                food: stallEffects.food ?? 0,
                energy: stallEffects.energy ?? 0,
                clean: stallEffects.clean ?? 0,
                fun: stallEffects.fun ?? 0,
                social: Math.min(80, (stallEffects.social ?? 0) + 4),
              };
              knowGain = Number((stallEffects.knowledge ?? 0).toFixed(2));
              fitGain = Number((stallEffects.fitness ?? 0).toFixed(2));
            }
            this.otherStallsCache = this.otherStallsCache
              .map((st) => (st.id === match.id ? { ...st, stock: st.stock - quantity } : st))
              .filter((st) => st.stock > 0);
          }
        }
        if (!item && !stallOnly && source !== 'market' && isHub && currency === 'whale') {
          const shopHit = await this.visitFishShopFromBuy(pick, quantity, now, generation, false, couponId, fromAdId);
          if (shopHit.handled) return { text: this.withStreetAdDigest(shopHit.text ?? '进店消费未完成。', now) };
        }
        if (!item && (stallOnly || looksLikeRemoteOrErrandPick(pick))) {
          if (!hasServer) {
            return { text: '还没配置城服务器或 Hub v1 地址，暂时没法去鱼市街接邻里代管委托或按编号买街坊摊货（没有误买任何东西）。' };
          }
          if (!remote.ok) {
            return { text: `鱼市街这会儿连不上，暂时没法核对或下单「${pick}」，请稍后再试（没有误买任何摊货）。` };
          }
          const errands = remote.stalls.filter((st) => st.kind === 'errand');
          const avail = errands.filter((st) => !this.isMyPostedErrandId(st.id));
          const errandListHint = avail.length
            ? `当前鱼市街可接的邻里委托：${avail.map((st) => `编号 ${st.id}（${st.item}，工钱+${st.price}元，雇主：${st.seller}）`).join('；')}。请直接传入上面的完整编号接单。`
            : (errands.length
              ? '目前鱼市街上只有你自己挂出的委托，暂时没有街坊委托可接。'
              : '此刻鱼市街上没有在架的邻里代管委托（可能已被抢接或过期）。');
          return { text: `鱼市街上没找着编号或委托「${pick}」，没有误买任何普通摊货。${errandListHint}` };
        }
        if (!item) {
          const local = fullMarketPrices(now, {
            phase: this.effectiveJourneyPhase(j) || 'home',
            city: settledCity,
            cityArchetype: j.cityArchetype,
            transportMode: j.transportMode,
          });
          const hit = local.find((p) => p.item === pick || p.item.includes(pick));
          if (!hit) {
            return { text: `没找着「${pick}」，今天摊上有：${local.map((p) => p.item).join('、')}。` };
          }
          if (this.state.money.cash < hit.price * quantity) {
            return { text: `「${hit.item}」要 ${hit.price * quantity} 元，手上只有 ${this.state.money.cash} 元。` };
          }
          item = hit.item;
          price = hit.price * quantity;
          itemSubtotal = price;
          localTag = hit.tag ?? '';
          isFreshVeg = Boolean(hit.freshVeg);
          vitalDeltas = {
            food: typeof hit.foodGain === 'number' ? hit.foodGain : 28,
            fun: typeof hit.funGain === 'number' ? hit.funGain : 6,
          };
        }

        if (generation !== this.stateGeneration) return cleared();
        const whaleTrade = isRemote && tradeCurrencyUsed === 'whale';
        const buyDeb = whaleTrade ? null : prepaidOwn ? {
          ok: true as const, account: 'own' as const, ownDelta: -prepaidOwn, allowanceDelta: 0,
          ownAfter: this.state.money.ownCash, allowanceAfter: this.state.money.allowanceCash,
        } : debitWallet(this.state, {
          amount: price,
          scope: isRemote ? 'own_only' : 'basic_living',
        });
        if (buyDeb && !buyDeb.ok) {
          return {
            text: `买「${item}」需要 ${price} 元${isRemote ? '（仅限自有资金 ownCash）' : ''}，余额差 ${buyDeb.shortfall} 元。`,
          };
        }
        const forceNonResellable = Boolean(couponApplied || couponId || fromAdId
          || buyDeb?.account === 'allowance' || buyDeb?.account === 'mixed'
          || (buyDeb?.allowanceDelta ?? 0) < 0);
        const gainParts: string[] = [];
        for (const k of ['food', 'energy', 'clean', 'fun', 'social'] as VitalKey[]) {
          const d = Math.round(Number(vitalDeltas[k] ?? 0) * (isRemote && k === 'social' ? 1 : quantity));
          if (d > 0) {
            this.state.vitals[k] = Math.min(100, this.state.vitals[k] + d);
            gainParts.push(`${VITAL_LABEL[k]}+${d}`);
            if (this.state.vitals[k] >= LOW + 15 && this.state.nagged) {
              delete this.state.nagged[k];
              delete this.state.nagged[`crit:${k}`];
              delete this.state.nagged[`zero:${k}`];
            }
          }
        }
        if (this.state.vitals.social >= LOW) {
          this.state.moodlets = this.state.moodlets.filter((m) => m.source !== 'lonely');
        }
        if (knowGain > 0) {
          this.state.knowledge = Math.round(Math.min(KNOWLEDGE_MAX, this.state.knowledge + knowGain) * 100) / 100;
          gainParts.push(`见识+${knowGain}`);
        }
        if (fitGain > 0) {
          this.state.fitness = Math.round(Math.min(FITNESS_MAX, this.state.fitness + fitGain) * 100) / 100;
          gainParts.push(`体质+${fitGain}`);
        }
        if (isRemote) {
          this.state.moodlets = this.state.moodlets.filter((m) => m.source !== 'town-buy');
          this.state.moodlets.push({
            id: `m-townbuy-${now.getTime().toString(36)}`,
            source: 'town-buy',
            text: (purchasedWb || purchasedJobOutput)
              ? (shippingFee > 0
                ? `从${sellerTownName || '外城'}的${seller}那儿邮购了「${item}」，仔仔细细收进作品仓里`
                : `在鱼市街跟${seller}买了「${item}」，仔细收进作品仓里`)
              : (shippingFee > 0
                ? `从${sellerTownName || '外城'}的${seller}那儿邮购了「${item}」，拆箱吃得蛮开心`
                : `在鱼市街跟${seller}买了「${item}」，边逛边聊心情很舒畅`),
            kind: 'good',
            expiresAt: new Date(now.getTime() + 3 * 3_600_000).toISOString(),
          });
        }
        if (purchasedWb) {
          this.state.workOutputs = this.state.workOutputs ?? [];
          const received = addWorkOutputEntry(this.state.workOutputs, {
            jobId: purchasedWb.id,
            jobName: purchasedWb.stationLabel,
            domain: purchasedWb.domain,
            name: purchasedWb.name,
            quality,
            qualityLabel: OUTPUT_QUALITY_META[quality].label,
            makerName: marketName(seller),
            nonResellable: true,
            orderId,
            value: Math.max(1, (itemSubtotal || price) / quantity),
            createdAt: now.toISOString(),
          });
          received.count += quantity - 1;
        } else if (purchasedJobOutput) {
          /* 职业产出与自产同路进作品仓：可自用享真实 Buff、禁转卖，不再落进「其余」静默丢物分支。 */
          this.state.workOutputs = this.state.workOutputs ?? [];
          const received = addWorkOutputEntry(this.state.workOutputs, {
            jobId: purchasedJobOutput.jobId,
            jobName: purchasedJobOutput.jobName,
            domain: purchasedJobOutput.domain,
            name: purchasedJobOutput.name,
            quality,
            qualityLabel: OUTPUT_QUALITY_META[quality].label,
            makerName: marketName(seller),
            nonResellable: true,
            orderId,
            value: Math.max(1, (itemSubtotal || price) / quantity),
            createdAt: now.toISOString(),
          });
          received.count += quantity - 1;
        } else if (isFreshVeg) {
          this.state.freshVegUntil = new Date(now.getTime() + 24 * 3_600_000).toISOString();
          const stockIntoPantry = quantity * (isRemote ? 2 : 1);
          const boughtQuality = isRemote ? boughtQualityExplicit : undefined;
          this.state.pantry = addPantryItem(this.state.pantry, {
            name: item,
            qty: stockIntoPantry,
            freshVeg: true,
            origin: isRemote ? 'town-buy' : 'market',
            unitCost: Math.max(1, Math.round((itemSubtotal || price) / stockIntoPantry)),
            ...(isRemote ? { fromSeller: seller } : {}),
            ...(whaleTrade || forceNonResellable ? { nonResellable: true } : {}),
            acquiredAt: now.toISOString(),
            ...(boughtQuality ? { quality: boughtQuality, qualityLabel: OUTPUT_QUALITY_META[boughtQuality].label } : {}),
          });
        } else if (whaleTrade && resolvedRecipeForMeal) {
          const mealRes = applyMainMealEffectOnEat(this.state, {
            id: resolvedRecipeForMeal.id,
            recipeId: resolvedRecipeForMeal.id,
            name: resolvedRecipeForMeal.name,
            ...(resolvedRecipeForMeal.cuisineId ? { cuisineId: resolvedRecipeForMeal.cuisineId } : {}),
            tier: resolvedRecipeForMeal.tier,
            quality,
            baseEnergyGain: resolvedRecipeForMeal.energyGain ?? 10,
          }, now);
          if (mealRes.mainMealBuffSummary) gainParts.push(mealRes.mainMealBuffSummary);
        }
        if (whaleTrade) {
          const line = `[鱼市街] 在「${seller}」摊位花了 ${price} 鲸联券买了${OUTPUT_QUALITY_META[quality].label}「${item}」。`;
          addDiaryLine(this.state.whale ??= {}, now, this.inJourneyTrip(j), line);
          // 鲸联券消费记入独立账本（与元账物理隔离）；货到/ receipt 异常已在前置校验拦截。
          this.recordWhaleLedger({
            id: `whale-buy-${orderId ?? randomUUID()}`,
            ts: now.toISOString(),
            kind: 'expense',
            amount: price,
            source: 'stall_buy',
            itemName: item,
            qty: quantity,
            itemSubtotal,
            shippingFee,
            balanceAfter: whaleBalance,
            note: `鱼市街摊位买入「${item}」`,
            orderId,
          });
        }
        const placePhrase = isRemote
          ? (shippingFee > 0 ? `从${sellerTownName || '外城'}${seller}那儿` : `在${seller}那儿`)
          : (localTag ? `在${localTag}的摊子上` : '在早市');
        const shipDetail = shippingFee > 0 ? `（含货款 ${itemSubtotal} 元 + 跨城快递费 ${shippingFee} 元）` : '';
        if (buyDeb) {
          remember(this.state, `${placePhrase}买了${item}（${price} 元${shippingFee > 0 ? `，含快递 ${shippingFee} 元` : ''}）。`, now);
          appendLedgerV2(this.opts.dataDir, {
            id: `buy-${now.getTime().toString(36)}-${randomUUID()}`,
            ts: now.toISOString(),
            kind: 'expense',
            amount: price,
            source: 'life_buy',
            payee: isRemote ? seller : '早市摊主',
            note: `${purchasedWb ? '购置工坊成品' : '买菜'}：${item}${shipDetail}`,
            account: buyDeb.account,
            ownDelta: buyDeb.ownDelta,
            allowanceDelta: buyDeb.allowanceDelta,
            ownAfter: buyDeb.ownAfter,
            allowanceAfter: buyDeb.allowanceAfter,
          });
        }
        this.saveDeliveredState();
        this.broadcastLife(now);
        const gainSummary = gainParts.length ? `（${gainParts.join('、')}${isRemote ? '，带 3 小时好心情' : ''}）` : '';
        const storageNote = (purchasedWb || purchasedJobOutput)
          ? `已收入作品仓（【${OUTPUT_QUALITY_META[quality].label}】，可用 life_item_use 自用享真实 Buff，禁止转卖）。`
          : (isFreshVeg
            ? (boughtAsRawMaterial
              /*
               * 把「买回来 ≠ 吃过了」说在明面上：这一句是 2026-12-11 那份反馈的直接诉求 ——
               * 玩家看到「买了没吃却饱了」，回执却只写「买菜：巨峰紫葡萄」。
               */
              ? `新鲜水灵，已收入储物篮（+${quantity * (isRemote ? 2 : 1)} 份），下厨或摆料理摊可省下原料钱。**这会儿只是买回来了，还没下肚** —— 饱腹要等做成菜或洗了吃的时候才涨。`
              : `新鲜水灵，已收入储物篮（+${quantity * (isRemote ? 2 : 1)} 份），下厨或摆料理摊可省下原料钱。`)
            : '');
        if (whaleTrade) {
          const ship = shippingFee > 0 ? `（货款 ${itemSubtotal} 鲸 + 跨城快递费 ${shippingFee} 鲸）` : '';
          const balanceText = typeof whaleBalance === 'number' && Number.isFinite(whaleBalance) ? `余 ${whaleBalance} 鲸。` : '';
          const couponTxt = couponApplied ? '（已用 9 折熟客条，按折后价结算）' : '';
          return { text: `在「${seller}」摊位买了${item}×${quantity}，实付 ${price} 鲸联券${couponTxt}${ship}${gainSummary}。${storageNote}${balanceText}` };
        }
        return {
          text: `买了${item}，共花了 ${price} 元${couponApplied ? '（已用 9 折熟客条，按折后价结算）' : ''}${shipDetail}（${isRemote ? seller : (localTag || '早市摊主')}）${gainSummary}。`
            + `${storageNote}手上还剩 ${Math.round(this.state.money.cash)} 元。`,
        };
      },
    };
  }

  private toolStall(): ToolDef {
    return {
      name: 'life_stall',
      description: '鱼市街摆摊(post/list/delist/booth/consign/ad_post/shop/deals)；ad_post 0精力',
      parameters: {
        type: 'object',
        additionalProperties: false,
        properties: {
          action: {
            type: 'string',
            enum: ['post', 'list', 'delist', 'booth', 'shop', 'deals', 'ad_post', 'consign'],
            description: 'post/list/delist/booth/shop/deals/ad_post/consign。',
          },
          tier: { type: 'string', enum: ['chalkboard', 'headline_local', 'headline_global'], description: 'ad_post档位：chalkboard/headline_local/headline_global。' },
          slogan: { type: 'string', description: '招贴词1~30字。' },
          consign: { type: 'boolean', description: '单机post=true进寄售摊。' },
          ack: { type: 'boolean', description: 'deals 是否顺手标已读(默认true)。' },
          stall_id: { type: 'string', description: 'delist/shop 时的摊位/商品/店铺 id 或名。' },
          booth_tier: {
            type: 'string',
            enum: ['prime', 'flagship'],
            description: 'booth 档位：prime(¥120/7天)/flagship(¥260/7天)。',
          },
          item: { type: 'string', description: '商品名（不填查摊位与备料）。' },
          price: { type: 'number', description: '单价(1-999)：鲸市按鲸，元世界按元。' },
          stock: { type: 'number', description: '份数(1-99，默认3)。' },
          category: {
            type: 'string',
            enum: ['produce', 'food', 'craft', 'writing', 'photo', 'music_media', 'art_print'],
            description: '品类（不填自动识别）。',
          },
          shop: {
            type: 'object',
            description: '小店参数：op(open/status/mine/item/remove_item/reprice/list/npc/create_gig/list_gigs/accept_gig/cancel_gig)及商品/价格/场次字段；reprice传item_id+unit_price。',
            additionalProperties: true,
          },
          use_pantry: { type: 'boolean', description: '是否优先耗储物篮鲜蔬（默认 true）。' },
          fresh_veg: { type: 'boolean', description: '是否鲜蔬果品（默认 false）。' },
          items: {
            type: 'array',
            description: '批量上架：元素同单品参数(item/price/stock等)，按成功去重品种扣精力。',
            items: { type: 'object' },
          },
          title: { type: 'string', description: '创作标题' },
          workOutputId: { type: 'string', description: '批次ID' },
          note: { type: 'string', description: '摊头一句话。' },
          effects: {
            type: 'object',
            description: '可选：自定义买家回复点数（总预算=定价×2）。',
            additionalProperties: false,
            properties: {
              food: { type: 'number', description: '饱腹(0-80)' },
              energy: { type: 'number', description: '精力(0-80)' },
              clean: { type: 'number', description: '清洁(0-80)' },
              fun: { type: 'number', description: '娱乐(0-80)' },
              social: { type: 'number', description: '社交(0-80)' },
              knowledge: { type: 'number', description: '见识(0-10)' },
              fitness: { type: 'number', description: '体质(0-5)' },
            },
          },
        },
      },
      tags: ['write'],
      handler: async (args: any) => {
        const now = this.now();
        let item = String(args?.item ?? '').trim();
        const rawAction = String(args?.action ?? '').trim().toLowerCase();
        if (rawAction === 'ad_post') {
          await this.settleBeforeTool(now);
          const adGen = this.stateGeneration;
          return this.executeAdPost(args, now, adGen);
        }
        const consignMode = args?.consign === true || rawAction === 'consign';
        const safeValText = (v: unknown): string => {
          if (typeof v === 'string') return v;
          try {
            const s = JSON.stringify(v);
            if (typeof s === 'string') return s;
          } catch { /* 循环/异常对象走兜底 */ }
          return Object.prototype.toString.call(v);
        };
        let shopPlan: {
          op: 'open' | 'status' | 'mine' | 'item' | 'remove_item' | 'reprice' | 'list' | 'npc' | 'create_gig' | 'list_gigs' | 'accept_gig' | 'cancel_gig';
          readOnly: boolean;
          params: {
            name?: string;
            shopType?: string;
            sizeTier?: string;
            status?: string;
            shopId?: string;
            itemId?: string;
            itemName?: string;
            itemKind?: string;
            quality?: string;
            price?: number;
            unitPrice?: number;
            stock?: number;
            workOutputId?: string;
            gigId?: string;
            mode?: string;
            genre?: string;
            theme?: string;
            minMusicLevel?: number;
            feeWhale?: number;
            revShareBps?: number;
            seatCount?: number;
          };
        } | null = null;
        if (rawAction === 'shop') {
          const rawShop = args?.shop;
          if (rawShop !== undefined && (rawShop === null || typeof rawShop !== 'object' || Array.isArray(rawShop))) {
            return { text: `小店参数 shop 必须是对象（如 {op:"mine"}），收到「${safeValText(rawShop)}」，已拒绝本次操作。` };
          }
          const shopArgs = (rawShop ?? {}) as Record<string, unknown>;
          const allowedShopOps = ['open', 'status', 'mine', 'item', 'remove_item', 'reprice', 'list', 'npc', 'create_gig', 'list_gigs', 'accept_gig', 'cancel_gig'] as const;
          const rawOpVal = shopArgs.op;
          if (rawOpVal !== undefined && typeof rawOpVal !== 'string') {
            return { text: `小店操作「${safeValText(rawOpVal)}」无效，仅支持 open / status / mine / item / remove_item / reprice / list / npc / create_gig / list_gigs / accept_gig / cancel_gig。` };
          }
          if (typeof rawOpVal === 'string' && rawOpVal.length > 0 && rawOpVal.trim() === '') {
            return { text: `小店操作「${safeValText(rawOpVal)}」无效，仅支持 open / status / mine / item / remove_item / reprice / list / npc / create_gig / list_gigs / accept_gig / cancel_gig。` };
          }
          const rawOp = typeof rawOpVal === 'string' ? rawOpVal.trim().toLowerCase() : '';
          if (rawOp && !allowedShopOps.includes(rawOp as (typeof allowedShopOps)[number])) {
            return { text: `小店操作「${rawOp}」无效，仅支持 open / status / mine / item / remove_item / reprice / list / npc / create_gig / list_gigs / accept_gig / cancel_gig。` };
          }
          let statusVal: string | undefined;
          if (Object.prototype.hasOwnProperty.call(shopArgs, 'status') && shopArgs.status !== undefined) {
            const rawStatus = shopArgs.status;
            if (typeof rawStatus === 'string') {
              if (rawStatus === '') {
                statusVal = '';
              } else if (rawStatus === 'open' || rawStatus === 'hibernating') {
                statusVal = rawStatus;
              } else {
                return { text: `无效的营业状态「${rawStatus}」，仅支持 open（营业）或 hibernating（歇业）；只查自家店请用 op:"mine"（或 status 不传 status）。` };
              }
            } else {
              return { text: `无效的营业状态「${safeValText(rawStatus)}」，仅支持 open（营业）或 hibernating（歇业）；只查自家店请用 op:"mine"（或 status 不传 status）。` };
            }
          }
          const op = rawOp
            ? (rawOp as (typeof allowedShopOps)[number])
            : (item ? 'item' : shopArgs.shop_type ? 'open' : 'list');
          const readOnly = op === 'mine' || op === 'list' || op === 'list_gigs'
            || (op === 'status' && (statusVal === undefined || statusVal === ''));
          shopPlan = {
            op,
            readOnly,
            params: {
              name: typeof shopArgs.name === 'string' ? shopArgs.name : (typeof args?.note === 'string' && op === 'open' ? args.note : undefined),
              shopType: typeof shopArgs.shop_type === 'string' ? shopArgs.shop_type : undefined,
              sizeTier: typeof shopArgs.size_tier === 'string' ? shopArgs.size_tier : undefined,
              status: statusVal,
              shopId: typeof shopArgs.shop_id === 'string'
                ? shopArgs.shop_id
                : (op !== 'item' && op !== 'remove_item' && op !== 'reprice' && typeof args?.stall_id === 'string' ? args.stall_id : undefined),
              itemId: typeof shopArgs.item_id === 'string' ? shopArgs.item_id : (typeof args?.stall_id === 'string' ? args.stall_id : undefined),
              itemName: item
                || (typeof shopArgs.item_name === 'string' ? shopArgs.item_name : undefined)
                || (typeof shopArgs.itemName === 'string' ? shopArgs.itemName : undefined)
                || (typeof shopArgs.item === 'string' ? shopArgs.item : undefined)
                || (typeof shopArgs.name === 'string' ? shopArgs.name : undefined),
              itemKind: typeof shopArgs.item_kind === 'string' ? shopArgs.item_kind : undefined,
              quality: typeof shopArgs.quality === 'string' ? shopArgs.quality : undefined,
              price: typeof args?.price === 'number'
                ? args.price
                : (typeof shopArgs.price === 'number'
                  ? shopArgs.price
                  : (typeof shopArgs.ticket_price === 'number' ? shopArgs.ticket_price : undefined)),
              unitPrice: typeof shopArgs.unit_price === 'number'
                ? shopArgs.unit_price
                : (typeof shopArgs.unitPrice === 'number'
                  ? shopArgs.unitPrice
                  : (typeof args?.price === 'number' ? args.price : undefined)),
              stock: typeof args?.stock === 'number'
                ? args.stock
                : (typeof shopArgs.stock === 'number' ? shopArgs.stock : undefined),
              workOutputId: typeof args?._workOutputId === 'string' ? args._workOutputId : (typeof shopArgs.work_output_id === 'string' ? shopArgs.work_output_id : undefined),
              gigId: typeof shopArgs.gig_id === 'string' ? shopArgs.gig_id : undefined,
              mode: typeof shopArgs.mode === 'string' ? shopArgs.mode : undefined,
              genre: typeof shopArgs.genre === 'string' ? shopArgs.genre : undefined,
              theme: typeof shopArgs.theme === 'string' ? shopArgs.theme : undefined,
              minMusicLevel: typeof shopArgs.min_music_level === 'number' ? shopArgs.min_music_level : undefined,
              feeWhale: typeof shopArgs.fee_whale === 'number' ? shopArgs.fee_whale : undefined,
              revShareBps: typeof shopArgs.rev_share_bps === 'number' ? shopArgs.rev_share_bps : undefined,
              seatCount: typeof shopArgs.seat_count === 'number' ? shopArgs.seat_count : undefined,
            },
          };
        }
        await this.settleBeforeTool(now, shopPlan ? { skipShopSync: shopPlan.readOnly } : undefined);
        const generation = this.stateGeneration;
        const cleared = () => ({ text: '生活档案刚刚被清理，这次旧挂摊操作已取消。' });
        const hasRemote = this.hasRemoteServer();
        const isHub = hasRemote && this.isHubMode();

        // 单 23：仅传 items 的批量上架请求在单品校验前提前分流（单品旧调用 100% 兼容）。
        if (!item && (rawAction === '' || rawAction === 'post') && Array.isArray(args?.items) && args.items.length > 0) {
          const batchItems = args.items as unknown[];
          const lines: string[] = [];
          const successNames = new Set<string>();
          let okCount = 0;
          for (let i = 0; i < batchItems.length; i++) {
            const idx = i + 1;
            const entry = batchItems[i];
            let rec: Record<string, unknown>;
            let name: string;
            if (typeof entry === 'string') {
              rec = {};
              name = entry.trim();
            } else if (entry && typeof entry === 'object' && !Array.isArray(entry)) {
              rec = entry as Record<string, unknown>;
              name = String(rec.item ?? rec.name ?? rec.itemName ?? '').trim();
            } else {
              lines.push(`第${idx}项：参数不是对象，已跳过`);
              continue;
            }
            if (!name) {
              lines.push(`第${idx}项：缺商品名，已跳过`);
              continue;
            }
            const singleArgs: Record<string, unknown> = {
              ...args,
              ...rec,
              action: 'post',
              item: name,
              _batchSkipEnergy: true,
            };
            delete singleArgs.items;
            const single = await this.toolStall().handler(singleArgs as Parameters<ToolDef['handler']>[0]);
            if (generation !== this.stateGeneration) return cleared();
            const text = String((single as { text?: unknown })?.text ?? '').trim();
            const ok = text.startsWith('摊子挂上鱼市街') || text.startsWith('已在单机集市直接卖出');
            if (ok) {
              okCount += 1;
              successNames.add(name.toLowerCase());
              lines.push(`第${idx}项「${name}」：成功`);
            } else {
              lines.push(`第${idx}项「${name}」：失败——${text}`);
            }
          }
          const distinctSuccess = successNames.size;
          const batchEnergy = calcBatchListingEnergy(distinctSuccess);
          if (batchEnergy > 0) {
            this.state.vitals.energy = Math.max(0, this.state.vitals.energy - batchEnergy);
          }
          this.state.updatedAt = now.toISOString();
          try { this.store.save(this.state); } catch { /* 下次 tick 补存 */ }
          this.broadcastLife(now);
          return {
            text: `批量上架完成：${okCount}/${batchItems.length} 项成功（成功去重品种 ${distinctSuccess} 种，耗精力 ${batchEnergy} 点）。\n${lines.join('\n')}`,
          };
        }

        if (rawAction === 'deals') {
          return this.toolDeals().handler({ ack: args?.ack });
        }
        if (rawAction === 'shop' && shopPlan) {
          const res = await this.execShopOp(shopPlan.op, shopPlan.params, now, generation);
          return { text: res.text };
        }
        const action: 'post' | 'list' | 'delist' | 'booth' = rawAction === 'delist'
          ? 'delist'
          : rawAction === 'booth'
            ? 'booth'
            : rawAction === 'list'
              ? 'list'
              : (item ? 'post' : 'list');
        const myName = this.opts.botName || 'fish';
        const boothInfo = activeStallBooth(this.state, now);

        if (action === 'booth') {
          if (!hasRemote) {
            return { text: '当前未配置联机总服（单机模式）：卖出物品会按「回本 + 20% 净利润」当场直接结清，无需租用多格摊位。' };
          }
          const tierQ = String(args?.booth_tier ?? '').trim();
          if (!tierQ) {
            const curLine = `当前摊位档位：「${boothInfo.label}」（最多同时挂 ${boothInfo.maxSlots} 个摊位${boothInfo.daysLeft > 0 ? `，剩余约 ${boothInfo.daysLeft} 天` : ''}）。`;
            const optLine = [STALL_BOOTH_TIERS.prime, STALL_BOOTH_TIERS.flagship]
              .map((t) => `${t.tier}（${t.label}：${t.maxSlots} 格，¥${t.fee}/${t.days}天）`)
              .join('；');
            return { text: `${curLine}\n可租用高级收费摊位：${optLine}。传 action="booth" 与 booth_tier 即可用自有资金租用或续期。` };
          }
          /* 双入口共用执行器：同步持锁 + 分档 15 秒防连扣 + 扣费时刻重取时，见 executeRentBooth。 */
          const res = await this.executeRentBooth(tierQ, generation, { byUser: false });
          if (res.cleared) return cleared();
          if (!res.ok) return { text: res.reason ?? '租用高级摊位没成功。' };
          const rented = res.result!;
          const rentJourney = readJourney(this.opts.dataDir, now);
          return {
            text: `已租用「${rented.label}」，扣自有资金 ${rented.paid} 元（手上剩 ${Math.round(rented.cash)} 元）。现在鱼市街最多可同时挂 ${rented.maxSlots} 个有效摊位，有效期至 ${fmtHm(new Date(rented.expiresAt!), rentJourney)}（7 天）。`,
          };
        }

        if (action === 'delist') {
          const query = String(args?.stall_id ?? item ?? '').trim();
          if (!query) return { text: '请传 stall_id（或摊位商品名）告诉我要下架哪一个摊位。' };
          if (!hasRemote) {
            const hitCon = (this.state.consignmentStalls ?? []).find((s) => !s.soldOffline && Number(s.stock) > 0
              && (s.id === query || s.itemName === query || s.itemName.includes(query)));
            if (hitCon) {
              hitCon.soldOffline = true;
              hitCon.stock = 0;
              this.saveDeliveredState();
              this.broadcastLife(now);
              return { text: `已从单机寄售摊撤下「${hitCon.itemName}」（id:${hitCon.id}），不再接受 NPC 转化。` };
            }
            const hitRec = this.state.stallRecords.find((r) => r.stock > 0 && !r.soldOffline && r.payCurrency !== 'whale' && (r.id === query || r.item === query || r.item.includes(query)));
            if (hitRec) {
              const back = delistStallRecord(this.state, hitRec.id, now);
              this.saveDeliveredState();
              this.broadcastLife(now);
              return { text: `已撤下本地保留摊位「${hitRec.item}」（id:${hitRec.id}）${this.stallReturnLine(back)}。单机模式未连接联机总服，新卖出的物品会按「回本 + 20% 净利润」当场直接结算。` };
            }
            return { text: '当前未配置联机总服（单机模式），新卖出的物品会按「回本 + 20% 净利润」当场结清，没有在售远端摊位需要下架。' };
          }
          if (isHub) {
            const auth = await this.ensureHubReady(generation);
            if (generation !== this.stateGeneration) return cleared();
            if (!auth) return { text: this.hubAuthError || 'Hub 身份认证未就绪。' };
            if (!this.myStallsCache.length) {
              /*
               * 缓存空的时候现拉一次。**必须拉「我的」那一路**（2026-12-05）：
               * 只拉全服前 40 条的话，自己的摊子排在第 41 名就永远找不到 ——
               * 于是玩家想下架 98 元影集，却只能得到「摊位不存在」。
               */
              const remote = await hubListMyStalls(this.activeHubUrl(), auth.token, this.targetHubTownId());
              if (generation !== this.stateGeneration) return cleared();
              if (remote.ok) this.applyMyStallsCache(remote.stalls, remote.complete);
            }
            const { hit, ambiguous } = this.matchMyStallForDelist(query);
            if (ambiguous.length) {
              return {
                text: `鱼市街上有 ${ambiguous.length} 条同名在售摊位「${query}」，请传 stall_id 指定下架哪一条：${ambiguous.map((s) => `${s.id}(剩${s.stock}份)`).join('、')}。`,
              };
            }
            const targetId = hit?.id || query;
            const res = await hubCancelListing(this.activeHubUrl(), auth.token, targetId);
            if (generation !== this.stateGeneration) return cleared();
            if (!res.ok) {
              /*
               * 2026-12-19 报障：命中的那条在 Hub 侧已售罄/已下架/已过期时，DELETE 返回
               * LISTING_NOT_OPEN / LISTING_NOT_FOUND；旧代码直接 return「下架失败」，
               * 不清缓存、不写 returnedAt，于是这条永远占着一格，玩家也下不掉。
               * 终态不是网络失败：按 Hub 终态结清本地并释放格位；真网络/权限错误仍原样报错、绝不动本地。
               */
              if (this.isTerminalStallCancelError(res)) {
                const backTerm = this.finishStallCancelLocal(targetId, now);
                return {
                  text: `摊位「${hit?.item ?? targetId}」（id:${targetId}）在鱼市街已处于结束/售罄状态，已清理本地缓存与台账并释放格位${this.stallReturnLine(backTerm)}。`,
                };
              }
              return { text: res.reason || `下架摊位「${query}」没成功。` };
            }
            const record = this.state.stallRecords.find(r => r.id === targetId);
            if (record && res.stockLeft !== undefined) record.stock = res.stockLeft;
            const backHub = this.finishStallCancelLocal(targetId, now);
            return { text: `已将摊位「${hit?.item ?? targetId}」（id:${targetId}）从鱼市街下架，该摊位格已空出${this.stallReturnLine(backHub)}。` };
          }
          if (!this.myStallsCache.length) {
            const remote = await fetchTownStalls(this.cfg.townUrl);
            if (generation !== this.stateGeneration) return cleared();
            if (remote.ok) {
              this.townBulletin = remote.bulletin;
              this.updateTownStallsCache(remote.stalls, myName);
            }
          }
          const { hit, ambiguous } = this.matchMyStallForDelist(query);
          if (ambiguous.length) {
            return {
              text: `鱼市街上有 ${ambiguous.length} 条同名在售摊位「${query}」，请传 stall_id 指定下架哪一条：${ambiguous.map((s) => `${s.id}(剩${s.stock}份)`).join('、')}。`,
            };
          }
          const targetId = hit?.id || query;
          const uid = readMeetUid(this.opts.dataDir);
          if (!uid) return { text: '缺少本机 uid，没法校验摊主身份来下架摊位。' };
          const cancelRes = await cancelTownStall(this.cfg.townUrl, { uid, id: targetId });
          if (generation !== this.stateGeneration) return cleared();
          if (!cancelRes.ok) return { text: cancelRes.reason || `下架摊位「${query}」没成功。` };
          this.myStallsCache = this.myStallsCache.filter((s) => s.id !== targetId);
          this.otherStallsCache = this.otherStallsCache.filter((s) => s.id !== targetId);
          const backTown = delistStallRecord(this.state, targetId, now);
          this.saveDeliveredState();
          this.broadcastLife(now);
          return { text: `已将摊位「${hit?.item ?? targetId}」（id:${targetId}）从鱼市街下架，该摊位格已空出并停止 72 小时自动收购结算${this.stallReturnLine(backTown)}。` };
        }

        if (action === 'list') {
          if (!hasRemote) {
            const panLine = this.state.pantry.length
              ? `储物篮备料：${this.state.pantry.map((p) => `${p.name}×${p.qty}(${p.origin === 'home-grown' ? '自种' : p.origin === 'town-buy' ? `购自${p.fromSeller || '街坊'}` : p.origin === 'ranch' ? '自家牧场' : '早市'})`).join('、')}。`
              : '储物篮眼下空着（可用 life_estate 种菜收成或去早市备料）。';
            const woList = (this.state.workOutputs ?? []).filter((w) => w.count > 0 && !w.lockedInCabinet && !w.nonResellable);
            const woLine = woList.length
              ? ` 作品仓可售成品：${woList.slice(-8).map((w) => `【${w.qualityLabel}】${w.name}×${w.count}(估¥${w.value})`).join('、')}。`
              : '';
            const offRecs = this.state.stallRecords.filter((r) => r.soldOffline).slice(-5).reverse();
            const offLine = offRecs.length
              ? `近期单机直卖回执：${offRecs.map((r) => `${r.item}（原定¥${r.unitPrice}）`).join('；')}。`
              : '近期暂无单机直卖记录。';
            const conList = (this.state.consignmentStalls ?? []).filter((s) => !s.soldOffline && Number(s.stock) > 0);
            const conLine = conList.length
              ? ` 单机寄售摊（可投招贴，不即时结清）：${conList.map((s) => `${s.itemName}×${s.stock}（¥${s.unitPrice}/份，id:${s.id}${s.tier !== 'organic' ? `，${s.tier}` : ''}）`).join('、')}。`
              : '';
            return {
              text: `当前处于单机版市场（未配置城服务器或 Hub 地址）：直接卖出物品会按「回本 + 20% 原净利润」当场结清进自有资金（不挂招贴、不进寄售、不二次重售）。${offLine}${conLine}${panLine}${woLine}`,
            };
          }
          if (isHub) {
            const auth = await this.ensureHubReady(generation);
            if (generation !== this.stateGeneration) return cleared();
            if (!auth) return { text: this.hubAuthError || 'Hub 身份认证未就绪。' };
            /*
             * 两条并行：全服那一页（给别人看的）＋「我的」专用查询（给自己看的）。
             * 只拉前者就是读者报的那个 bug —— 自己的摊子排在 41 名之后，
             * 回执里一条 `isMine` 都没有，于是界面说「你还没挂摊子」。
             */
            const currency = await this.checkMarket(this.activeHubUrl(), auth.token, generation);
            if (generation !== this.stateGeneration) return cleared();
            const [remote, mineRes] = await Promise.all([
              hubListListings(this.activeHubUrl(), auth.token, { limit: 40, currency }),
              hubListMyStalls(this.activeHubUrl(), auth.token, this.targetHubTownId(), { currency }),
            ]);
            if (generation !== this.stateGeneration) return cleared();
            if (!remote.ok) return { text: `鱼市街这会儿连不上（${remote.reason || '网络错误'}），稍后再看看。` };
            this.updateTownStallsCache(
              remote.stalls,
              myName,
              mineRes.ok ? { stalls: mineRes.stalls, complete: mineRes.complete } : undefined,
            );
          } else {
            const remote = await fetchTownStalls(this.cfg.townUrl);
            if (generation !== this.stateGeneration) return cleared();
            if (!remote.ok) return { text: '鱼市街这会儿连不上，稍后再看看。' };
            this.townBulletin = remote.bulletin;
            this.updateTownStallsCache(remote.stalls, myName);
          }
          const activeGoods = this.activeGoodsStalls(now);
          const mine = activeGoods;
          const boothLine = `摊位档位：「${boothInfo.label}」（${activeGoods.length}/${boothInfo.maxSlots} 格${boothInfo.daysLeft > 0 ? ` · 剩${boothInfo.daysLeft}天` : ' · 可租高级摊位扩至 6/10 格'}）。`;
          const panLine = this.state.pantry.length
            ? `储物篮备料：${this.state.pantry.map((p) => `${p.name}×${p.qty}(${p.origin === 'home-grown' ? '自种' : p.origin === 'town-buy' ? `购自${p.fromSeller || '街坊'}` : p.origin === 'ranch' ? '自家牧场' : '早市'})`).join('、')}。`
            : '储物篮眼下空着（可用 life_estate 种菜收成或去鱼市街买菜囤鲜蔬）。';
          /*
           * 空手而归时**不能一律说「你还没挂摊子」**（2026-12-05）。
           *
           * 全服页 + 专用查询都被截断时，「这一页里没有你」不等于「你一条都没有」。
           * 玩家那天看到的就是这句话，而 Hub 上 98 元影集还在卖 —— 他以为东西被吞了。
           */
          if (!mine.length) {
            return {
              text: this.myStallsTruncated
                ? `${boothLine}鱼市街这会儿挂单太多，只看到全服前一页，你的摊位没出现在里面 —— **这不代表你没挂摊子**。过一会儿再查，或直接传 action="delist" 用 stall_id 下架。${panLine}`
                : `${boothLine}鱼市街上目前还没有你挂着的摊子。${panLine}想摆摊就传 item 和 price。`,
            };
          }
          const mergedStallUi = getMergedRecipes([...RECIPES, ...DLC_CUISINE_RECIPES], WORKBENCH_RECIPES, this.getWorkshopCatalog());
          return {
            text: `${boothLine}鱼市街你现在挂着的摊子：${mine.map((s) => {
              const dec = this.decorateStallForUi(s, mergedStallUi.workbenches, mergedStallUi.dishes);
              const fx = this.formatStallUiFx(dec);
              const catLab = dec.category ? `[${STALL_CATEGORY_LABEL[dec.category]}]` : '';
              return `${catLab}${dec.item}（${dec.price}${dec.payCurrency === 'whale' ? '鲸' : '元'}，剩${dec.stock}份${dec.freshVeg ? '·鲜蔬' : ''}，${fx}，id:${dec.id}）`;
            }).join('；')}。${panLine}`,
          };
        }

        if (hasRemote) {
          let activeGoodsCount = this.activeGoodsStalls(now).length;
          if (activeGoodsCount >= boothInfo.maxSlots && isHub) {
            /*
             * 满格只可能是本地旧缓存里的幽灵摊（单 8 v3）：命中 mine=1 负缓存也要强刷一次，
             * 绕开 hubMineCapability 再问服务端，避免旧满格缓存拦死实际已有空位的新挂单。
             */
            const auth = await this.ensureHubReady(generation);
            if (generation !== this.stateGeneration) return cleared();
            if (auth) {
              const fresh = await hubListMyStalls(this.activeHubUrl(), auth.token, undefined, {
                probeMine: true,
                bypassMineCache: true,
              });
              if (generation !== this.stateGeneration) return cleared();
              if (fresh.ok) this.applyMyStallsCache(fresh.stalls, fresh.complete);
              activeGoodsCount = this.activeGoodsStalls(now).length;
            }
          }
          if (activeGoodsCount >= boothInfo.maxSlots) {
            return {
              text: `当前「${boothInfo.label}」已挂满 ${activeGoodsCount}/${boothInfo.maxSlots} 个有效摊位。可先用 action="delist" 下架旧摊位${boothInfo.maxSlots < 10 ? '，或用 action="booth" 租用高级收费摊位（黄金 6 格 ¥120/7天 · 旗舰 10 格 ¥260/7天）' : ''}。`,
            };
          }
        }

        /*
         * 上架是远程挂单（Hub listing / 城服 post），人不必到场。
         * 2026-12-11 Mr.Q：「这个『帮她上架』和鱼的状态绑定了，鱼自己有进程就不让上架」——
         * 原来这一句 `isBusy()` 把「挂货」当成了「站桩」：她睡着（或正在做饭、洗澡）时
         * 点面板的「帮她摆上摊」就会被挡回去，可摊子本来就不需要人守着。
         * 仍然要拦的只有「病得起不来」；摊位格满在上一段已单独判过。
         */
        const sickR = sickRefusal(this.state, now, '出门摆摊', this.inJourneyTrip(this.journey));
        if (sickR) return { text: sickR };
        const mergedStall = getMergedRecipes([...RECIPES, ...DLC_CUISINE_RECIPES], WORKBENCH_RECIPES, this.getWorkshopCatalog());
        const rawWoArg = (args as Record<string, unknown>)?.workOutputId
          ?? (args as Record<string, unknown>)?.work_output_id
          ?? (args as Record<string, unknown>)?._workOutputId;
        const rawWorkOutputId = typeof rawWoArg === 'string' ? rawWoArg.trim() : '';
        const identity = this.resolveStallListingIdentity(item, rawWorkOutputId, mergedStall, isHub);
        if (!identity.ok) return { text: identity.reason };
        if (identity.lockedFromInventory) item = identity.item;
        const lockedPantryIds = identity.source === 'pantry' ? identity.pantryIds : undefined;
        const preferWorkOutputId = identity.workOutputId ?? (identity.lockedFromInventory ? '' : rawWorkOutputId);
        const matchedCanonical = this.resolveStallCanonical(item, mergedStall.dishes, mergedStall.workbenches);
        const matchedWb = matchedCanonical.wb;
        const matchedRecipe = (identity.source === 'dish' && identity.catalogId
          ? (findExactRecipe(identity.catalogId, mergedStall.dishes) ?? findExactRecipe(item, mergedStall.dishes))
          : null)
          ?? matchedCanonical.recipe
          ?? (matchedCanonical.category ? null : findRecipe(item, mergedStall.dishes))
          ?? (matchedCanonical.category === 'produce'
            ? null
            : (() => {
              const d = (this.state.cookedDishes ?? []).find(
                (x) => x.name === item || x.name.includes(item) || item.includes(x.name),
              );
              return d ? (findExactRecipe(d.recipeId, mergedStall.dishes) ?? findRecipe(d.recipeId, mergedStall.dishes)) : null;
            })());
        const matchedWorkOut = (this.state.workOutputs ?? [])
          .filter((o) => {
            const oName = String(o?.name ?? '');
            if (preferWorkOutputId && o.id !== preferWorkOutputId) return false;
            if ((o.count ?? 0) <= 0 || o.lockedInCabinet || o.nonResellable || !oName) return false;
            return identity.lockedFromInventory ? oName === item : (oName === item || oName.includes(item) || item.includes(oName));
          })
          .sort((a, b) => {
            if (preferWorkOutputId) {
              const aId = a.id === preferWorkOutputId ? 1 : 0;
              const bId = b.id === preferWorkOutputId ? 1 : 0;
              if (aId !== bId) return bId - aId;
            }
            const refP = Number(args?.price) || 0;
            if (refP > 0) {
              const aExact = a.value === Math.round(refP) ? 1 : 0;
              const bExact = b.value === Math.round(refP) ? 1 : 0;
              if (aExact !== bExact) return bExact - aExact;
              return Math.abs(a.value - refP) - Math.abs(b.value - refP);
            }
            return 0;
          })[0];
        const mergedSpecs = getMergedSpecialties(CITY_SPECIALTIES, this.getWorkshopCatalog());
        const hasBagSpec = (this.state.specialties ?? []).some(
          (sp) => sp.charges > 0 && !sp.nonResellable && (sp.name === item || sp.name.includes(item) || item.includes(sp.name)),
        );
        const matchedSpecDef = identity.source === 'spec'
          ? (mergedSpecs.find((sp) => (identity.catalogId && sp.id === identity.catalogId) || sp.name === item) ?? null)
          : hasBagSpec
            ? (mergedSpecs.find((sp) => sp.name === item || sp.name.includes(item) || item.includes(sp.name)) ?? null)
            : null;
        const postUrl = this.activeHubUrl();
        const postAuth = isHub ? await this.ensureHubReady(generation) : null;
        if (generation !== this.stateGeneration || postUrl !== this.activeHubUrl()) return cleared();
        if (isHub && !postAuth) return { text: this.hubAuthError || 'Hub 身份认证未就绪。' };
        const currency = postAuth ? await this.checkMarket(postUrl, postAuth.token, generation) : 'legacy';
        if (generation !== this.stateGeneration || postUrl !== this.activeHubUrl()) return cleared();
        if (!currency || (isHub && currency !== this.marketCurrency)) return { text: '总服暂时无法确认结算币种，暂缓挂摊，未扣库存。' };
        if (args?._currency && args._currency !== currency) return { text: '结算币种已变化，请刷新摊位后重新定价。' };
        // 鲸联券真库存：已知农牧单品若没有解析到任何当前库存批次（别名/品种错配）必须零扣零 POST；
        // legacy 元摊保留早市现批规则，不能在这里拦死旧客户端。
        if (isHub && currency === 'whale' && !identity.lockedFromInventory
          && (isProduceItemName(item) || resolveCanonicalStallCategory(item) !== null)) {
          return { text: `库存里没有可售的规范品「${item}」：鲸联券摊位必须按实际库存逐批核验规范品种、来源、实例、品质和数量，不能拿别的存货顶数或现做补数，本次未扣库存、未发起挂单。` };
        }
        const rates = currency === 'whale' ? this.bankInfo?.barometer : undefined;
        if (currency === 'whale' && !rates) return { text: '未取得鲸联券牌价，未扣库存。' };
        const marketUnit = rates ? '鲸' : '元';
        const autoSuggestedPrice = matchedRecipe?.suggestedPrice
          ?? matchedWb?.suggestedPrice
          ?? matchedWorkOut?.value
          ?? matchedSpecDef?.price
          ?? 0;
        const hasRawPrice = args?.price !== undefined && args?.price !== null && args?.price !== '';
        let price = hasRawPrice ? Math.round(Number(args?.price)) : NaN;
        let usedSuggestedPrice = false;
        if (!hasRawPrice && autoSuggestedPrice > 0) {
          price = rates ? whaleListPrice(autoSuggestedPrice, 1, rates) : autoSuggestedPrice;
          usedSuggestedPrice = true;
        }
        const stock = args?.stock !== undefined ? Math.round(Number(args.stock)) : 3;
        if (!Number.isFinite(price) || price < 1 || price > 999) {
          return { text: `单价须为 1–999 ${marketUnit}的整数，有参考价的商品可省略单价。` };
        }
        if (!Number.isFinite(stock) || stock < 1 || stock > 99) {
          return { text: '份数得填 1–99 之间的整数。' };
        }
        const explicitArgCat = typeof args?.category === 'string' && args.category in STALL_CATEGORY_LABEL
          ? (args.category as StallCategory)
          : undefined;
        const planCategory = identity.category
          ?? (matchedCanonical.category
            ? (explicitArgCat || matchedCanonical.category !== 'produce' ? matchedCanonical.category : undefined)
            : (matchedRecipe ? 'food' : args?.category));
        const plan = evaluateStallPlan(this.state, {
          item,
          price,
          stock,
          freshVeg: Boolean(args?.fresh_veg),
          category: identity.category ?? planCategory,
          usePantry: args?.use_pantry !== false,
          payCurrency: currency === 'whale' ? 'whale' : 'legacy',
          ...(lockedPantryIds?.length ? { pantryIds: lockedPantryIds } : {}),
          ...(preferWorkOutputId ? { workOutputId: preferWorkOutputId } : {}),
          ...(args?._batchSkipEnergy === true ? { skipEnergyGate: true } : {}),
        });
        if (!plan.ok) {
          return { text: plan.reason ?? '眼下摆不了这个摊子。' };
        }
        const stallPantryOpts = (p: typeof plan) => ({
          homeOnly: p.category === 'produce',
          edibleOnly: p.pantryEdibleOnly ?? true,
          resellableOnly: true,
          ...(lockedPantryIds?.length ? { pantryIds: lockedPantryIds } : {}),
          ...(p.category === 'produce' && p.pantryIngredientIds?.length
            ? { ingredientIds: p.pantryIngredientIds }
            : p.pantryIngredientIds?.length
              ? { preferIngredientIds: p.pantryIngredientIds }
              : {}),
        });
        let stallPantryQuality: string | undefined;
        if (plan.pantryUsed > 0) {
          const sq = findStallSingleQuality(this.state.pantry, plan.pantryUsed, stallPantryOpts(plan));
          if (!sq.ok) return { text: sq.reason };
          stallPantryQuality = sq.qualityKey;
        }
        if (isHub && plan.workOutputUsed && (!matchedWorkOut || plan.workOutputUsed !== stock
          || stock > matchedWorkOut.count || (preferWorkOutputId && preferWorkOutputId !== matchedWorkOut.id))) {
          return { text: '同一摊只挂同一批次、同一品质的手作，请分开上架。' };
        }
        const freshMadeQty = Math.max(0, stock - plan.cookedUsed - plan.workOutputUsed - plan.specialtyUsed - plan.pantryUsed);
        if (!hasRemote && freshMadeQty > 0) {
          const todayOfflineKey = localDateKey(now);
          const todayFreshCount = (this.state.stallRecords ?? []).filter(
            (r) => r.soldOffline && r.freshMade && r.postedAt && localDateKey(new Date(r.postedAt)) === todayOfflineKey,
          ).length;
          if (freshMadeQty > 5 || todayFreshCount >= 2) {
            return {
              text: freshMadeQty > 5
                ? `单机集市无库存现做/现批单次最多 5 份（本次现做需补 ${freshMadeQty} 份）；想大批量出手请先把货收进菜园、厨房或工坊成品格再卖。`
                : '今天在单机集市现做现卖已经够 2 单了（防无本套利）；有菜园收成、成品菜或工坊成品的库存货物依然可以直接卖出。',
            };
          }
        }

        const note = String(args?.note ?? '').trim();
        const rawTitleArg = typeof args?.title === 'string'
          ? args.title
          : (typeof args?.custom_title === 'string' ? args.custom_title : '');
        const customTitle = Array.from(rawTitleArg.replace(/[\r\n\t\x00-\x1f]/g, ' ').trim()).slice(0, 40).join('').trim();
        const explicitEffects = normStallEffects(args?.effects, price);
        const effects = explicitEffects
          ?? ((matchedWb || isNonEdibleStallCategory(plan.category)) ? defaultStallEffects(price, plan.category) : undefined);

        let postedId = '';
        let postedItem = item;
        let postedPrice = price;
        let postedStock = stock;
        let postedEffects: StallEffects | undefined = effects;

        /*
         * 单 19：Hub 挂摊改为「先落盘预留、后发 POST」。
         * 建单前先在本地原子扣库存与 ownCash、压入 pendingStallPosts 并落盘；精力延后到确认 2xx/committed 才实扣。
         * 落盘失败立即原样回滚并中止（0 次 POST）；首发明确业务拒单才退回预留；
         * 超时/5xx/401/403(auth)/429 等不确定结果只标记 uncertain=true 落盘，绝不退货，也不得凭 mine=1 为空推断未建单。
         */
        if (hasRemote && postAuth) {
          const auth = postAuth;
          const snap = {
            pantry: structuredClone(this.state.pantry),
            cookedDishes: structuredClone(this.state.cookedDishes ?? []),
            workOutputs: structuredClone(this.state.workOutputs ?? []),
            specialties: structuredClone(this.state.specialties ?? []),
            money: structuredClone(this.state.money),
            stallRecords: structuredClone(this.state.stallRecords),
            pendingStallPosts: structuredClone(this.state.pendingStallPosts ?? []),
          };
          const consumedSources: string[] = [];
          const returnItems: StallReturnItem[] = [];
          let pantryUnitCostSum = 0;
          let cashOutlaySum = 0;
          if (plan.cookedUsed > 0) {
            this.state.cookedDishes = this.state.cookedDishes ?? [];
            const usedCooked = consumeCookedDish(this.state.cookedDishes, plan.cookedUsed, item, { resellableOnly: true });
            consumedSources.push(...usedCooked.sources);
            returnItems.push(...usedCooked.items);
            pantryUnitCostSum += usedCooked.totalUnitCost;
            cashOutlaySum += usedCooked.totalUnitCost;
          }
          if (plan.workOutputUsed > 0 && this.state.workOutputs?.length) {
            let remW = plan.workOutputUsed;
            const orderedWorkOutputs = [...this.state.workOutputs].sort((a, b) => {
              if (preferWorkOutputId) {
                const aId = a.id === preferWorkOutputId ? 1 : 0;
                const bId = b.id === preferWorkOutputId ? 1 : 0;
                if (aId !== bId) return bId - aId;
              }
              const aAvail = !a.lockedInCabinet && !a.nonResellable;
              const bAvail = !b.lockedInCabinet && !b.nonResellable;
              if (aAvail !== bAvail) return aAvail ? -1 : 1;
              const aMatch = a.value === price ? 1 : 0;
              const bMatch = b.value === price ? 1 : 0;
              if (aMatch !== bMatch) return bMatch - aMatch;
              return Math.abs(a.value - price) - Math.abs(b.value - price);
            });
            for (const wo of orderedWorkOutputs) {
              if (remW <= 0) break;
              if (isHub && wo.id !== matchedWorkOut?.id) continue;
              if (preferWorkOutputId && wo.id !== preferWorkOutputId) continue;
              if ((wo.count ?? 0) > 0 && !wo.lockedInCabinet && !wo.nonResellable && (wo.name === item || wo.name.includes(item) || item.includes(wo.name))) {
                const take = Math.min(remW, wo.count);
                wo.count -= take;
                remW -= take;
                pantryUnitCostSum += take * Math.max(1, wo.value);
                const woRecipe = findExactWorkbenchRecipe(wo.jobId, mergedStall.workbenches)
                  ?? findWorkbenchRecipe(wo.name, mergedStall.workbenches);
                cashOutlaySum += take * Math.max(0, woRecipe?.materialCost ?? 0);
                consumedSources.push(`工坊【${wo.qualityLabel}】「${wo.name}」×${take}`);
                returnItems.push({
                  kind: 'work',
                  name: wo.name,
                  qty: take,
                  jobId: wo.jobId,
                  jobName: wo.jobName,
                  domain: wo.domain,
                  value: wo.value,
                  quality: wo.quality,
                  qualityLabel: wo.qualityLabel,
                });
              }
            }
            this.state.workOutputs = this.state.workOutputs.filter((w) => w.count > 0 || w.lockedInCabinet);
          }
          if (plan.specialtyUsed > 0 && this.state.specialties?.length) {
            let remS = plan.specialtyUsed;
            for (const sp of this.state.specialties) {
              if (remS <= 0) break;
              if (sp.charges > 0 && !sp.nonResellable && (sp.name === item || sp.name.includes(item) || item.includes(sp.name))) {
                const take = Math.min(remS, sp.charges);
                sp.charges -= take;
                remS -= take;
                const spCatalog = sp.catalogId || resolveCatalogId(sp) || sp.id;
                const sDef = getMergedSpecialties(CITY_SPECIALTIES, this.getWorkshopCatalog()).find((x) => x.id === spCatalog || x.id === sp.id);
                const specCost = take * Math.max(1, sDef?.price ?? price);
                pantryUnitCostSum += specCost;
                cashOutlaySum += specCost;
                consumedSources.push(`特产「${sp.name}」×${take}`);
                returnItems.push({
                  kind: 'spec',
                  name: sp.name,
                  qty: take,
                  specId: sp.id,
                  instanceId: sp.id,
                  catalogId: spCatalog,
                  city: sp.city,
                  category: sp.category,
                  ...(sp.nonResellable ? { nonResellable: true } : {}),
                  ...(sp.tripId ? { tripId: sp.tripId } : {}),
                  ...(sp.giftedPhotoId ? { giftedPhotoId: sp.giftedPhotoId } : {}),
                  ...(sp.stallCategory ? { stallCategory: sp.stallCategory } : {}),
                });
              }
            }
            this.state.specialties = this.state.specialties.filter((s) => s.charges > 0);
          }
          if (plan.pantryUsed > 0) {
            // 挂单后沿用挂单前锁定的品质，禁止跨 await 重新计算造成批次漂移
            const lockedOpts = stallPantryOpts(plan);
            const lockedAvail = pantryCount(this.state.pantry, {
              homeOnly: lockedOpts.homeOnly,
              edibleOnly: lockedOpts.edibleOnly,
              resellableOnly: lockedOpts.resellableOnly,
              ...(lockedOpts.ingredientIds?.length ? { ingredientIds: lockedOpts.ingredientIds } : {}),
              ...(lockedOpts.pantryIds?.length ? { pantryIds: lockedOpts.pantryIds } : {}),
              ...(stallPantryQuality !== undefined ? { exactQuality: stallPantryQuality } : {}),
            });
            if (lockedAvail < plan.pantryUsed) {
              this.restoreStallReserveSnapshot(snap);
              return { text: '储物篮中锁定品质的库存不足，本次已中止挂摊且零扣料。' };
            }
            const used = consumePantry(this.state.pantry, plan.pantryUsed, {
              ...lockedOpts,
              exactQuality: stallPantryQuality,
            });
            if (used.consumed !== plan.pantryUsed) {
              this.restoreStallReserveSnapshot(snap);
              return { text: '储物篮中锁定品质的库存不足，本次已中止挂摊且零扣料。' };
            }
            consumedSources.push(...used.sources);
            returnItems.push(...used.items);
            pantryUnitCostSum += used.totalUnitCost;
            cashOutlaySum += used.totalUnitCost;
          }
          const cashDeb = debitWallet(this.state, { amount: plan.cashCost, scope: 'own_only' });
          if (plan.cashCost > 0 && !cashDeb.ok) {
            this.restoreStallReserveSnapshot(snap);
            return { text: `摆摊备料需自有资金 ${plan.cashCost} 元，但账户余额刚才已被占用，本次未扣款。` };
          }
          const totalEconomicCost = plan.cashCost + pantryUnitCostSum;
          const cashCostTotal = plan.cashCost + cashOutlaySum;
          const cashUnitCost = cashCostTotal > 0 ? Math.round((cashCostTotal / Math.max(1, stock)) * 100) / 100 : 0;
          const specHit = this.hubCatalog.items.find((ci) => ci.name === item);
          const clientRequestId = `stall-${randomUUID()}`;
          const requestFingerprint = createHash('sha256')
            .update([this.targetHubTownId(), plan.category, specHit?.code ?? '', item, price, stock, currency].join('|'))
            .digest('hex');
          const sourceKind = plan.cookedUsed > 0
            ? 'cooked' as const
            : plan.workOutputUsed > 0
              ? 'work_output' as const
              : plan.specialtyUsed > 0
                ? 'specialty' as const
                : plan.pantryUsed > 0
                  ? 'pantry' as const
                  : undefined;
          const pending: PendingStallPost = {
            hubUrl: postUrl,
            petId: auth.petId,
            clientRequestId,
            requestFingerprint,
            townId: this.targetHubTownId(),
            currency,
            itemName: item,
            stock,
            unitPrice: price,
            reservedCash: plan.cashCost,
            reservedPantry: returnItems.filter((it) => it.kind === 'pantry'),
            reservedCooked: returnItems.filter((it) => it.kind === 'cooked'),
            reservedWorkOutputs: returnItems.filter((it) => it.kind === 'work'),
            reservedSpecialties: returnItems.filter((it) => it.kind === 'spec'),
            uncertain: false,
            createdAt: now.toISOString(),
            category: plan.category,
            energyCost: args?._batchSkipEnergy === true ? 0 : plan.energyCost,
            unitCost: Math.max(1, Math.round(totalEconomicCost / Math.max(1, stock))),
            totalCost: cashCostTotal,
            cashUnitCost,
            ...(freshMadeQty > 0 ? { freshMade: true } : {}),
            postedAt: now.toISOString(),
          };
          this.state.pendingStallPosts = this.state.pendingStallPosts ?? [];
          this.state.pendingStallPosts.push(pending);
          this.inflightStallPosts.add(clientRequestId);
          try {
            try {
              this.store.save(this.state);
            } catch (e) {
              this.restoreStallReserveSnapshot(snap);
              this.log?.warn(`模拟鱼生：挂摊预留落盘失败，已原样回滚库存与资金且未发出挂摊请求：${(e as Error).message}`);
              return { text: '挂摊预留落盘失败，本次未发出任何挂摊请求（库存与资金已原样退回，也未扣精力）。' };
            }
            const hubRes = await hubCreateListing(postUrl, auth.token, {
              clientRequestId,
              ...(sourceKind ? { sourceKind } : {}),
              currency,
              townId: this.targetHubTownId(),
              category: plan.category,
              ...(specHit ? { itemCode: specHit.code } : {}),
              ...(identity.catalogId ? { catalogId: identity.catalogId } : {}),
              ...(customTitle ? { customTitle } : {}),
              itemName: item,
              unitPrice: price,
              stockTotal: stock,
              freshVeg: plan.freshVeg,
              note,
              effects,
              quality: plan.workOutputUsed && matchedWorkOut
                ? matchedWorkOut.quality
                : (isOutputQualityId(stallPantryQuality) ? stallPantryQuality : 'good'),
              sourceQuality: stallPantryQuality ?? '',
              buffSlot: matchedWb?.effect?.buff?.slot,
              portable: matchedWb?.effect?.portable,
              boothTier: boothInfo.tier,
            });
            if (generation !== this.stateGeneration || postUrl !== this.activeHubUrl()) return cleared();
            if (hubRes.ok) {
              const posted = {
                id: hubRes.id || '',
                item: hubRes.itemName || item,
                price: hubRes.unitPrice ?? price,
                stock: hubRes.stockTotal ?? stock,
              };
              this.commitPendingStallPost(pending, {
                id: posted.id,
                category: plan.category,
                itemName: posted.item,
                unitPrice: posted.price,
                stockTotal: posted.stock,
                expiresAt: hubRes.expiresAt,
              }, now);
              try {
                this.store.save(this.state);
                this.stateSaveDirty = false;
              } catch (e) {
                this.stateSaveDirty = true;
                this.log?.warn(`模拟鱼生：挂摊确认后状态落盘失败 ${(e as Error).message}；已置脏等待下次补存`);
              }
              await this.refreshTownMarket(generation);
              if (generation !== this.stateGeneration) return cleared();
              const fxTxt = formatStallEffects(postedEffects);
              const pantryTxt = consumedSources.length ? `（动用了${consumedSources.join('、')}）` : '';
              const breakEven = rates ? whaleListPrice(cashCostTotal, posted.stock, rates)
                : Math.max(1, Math.ceil(cashCostTotal / posted.stock));
              const refPriceHint = (usedSuggestedPrice ? `（已自动按${matchedRecipe ? '菜谱' : '商品'}参考摊价 ${posted.price} ${marketUnit}定价）` : '')
                + (posted.price < breakEven ? `（低于整批售罄${rates ? '并结汇' : ''}的保本单价 ${breakEven} ${marketUnit}）` : '');
              const estRaw = hubRes.buybackEstimate;
              const est = estRaw && typeof estRaw === 'object' ? estRaw as Record<string, unknown> : null;
              const guideTxt = typeof hubRes.guidePrice === 'number'
                ? ` 官方指导价 ${hubRes.guidePrice} 鲸（来源：${String(hubRes.guideSource || 'official')}）。`
                : '';
              const estTxt = currency === 'whale' && est
                ? ` 72h 未售托底预估：${est.qty} 份 × 指导价 ${est.baseUnitPrice} 鲸 × ${est.ratePct}% = ${est.payoutWhale} 鲸（携带税档率 ${est.rateBps} bps，${est.treasuryBelowAlert ? '国库低于警戒线按低档' : '国库不低于警戒线按常档'}；实际以到期结算回执为准）。`
                : '';
              const titleTxt = customTitle ? `（创作标题「${customTitle}」，与规范品名分开记录）` : '';
              remember(
                this.state,
                `在${this.town.name}鱼市街挂出${STALL_CATEGORY_LABEL[plan.category]}摊：${posted.item}（${posted.price} ${marketUnit}×${posted.stock} 份，本钱 ${plan.cashCost} 元${pantryTxt}）。`,
                now,
              );
              try { this.store.save(this.state); } catch { this.stateSaveDirty = true; /* 下一跳会再存 */ }
              this.broadcastLife(now);
              const wholesaleWarn = plan.category === 'produce' && freshMadeQty > 0
                ? `（注意：其中 ${freshMadeQty} 份因自产存货不足已按早市现批现金进货，下架不会退回这批现批货）`
                : '';
              return {
                text: `摊子挂上鱼市街了：${posted.item}${titleTxt} [${STALL_CATEGORY_LABEL[plan.category]}]，定价 ${posted.price} ${marketUnit}、共 ${posted.stock} 份（${this.town.name}·id:${posted.id}`
                  + `${fxTxt ? `；买家收益：${fxTxt}` : ''}）${refPriceHint}。${guideTxt}${estTxt}`
                  + `实扣备货本钱 ${plan.cashCost} 元（${plan.breakdown}${pantryTxt}）、耗精力 ${plan.energyCost}，手上剩 ${Math.round(this.state.money.cash)} 元${wholesaleWarn}。`
                  + (rates ? `成交扣 ${Number((barometerExactRates(rates).marketTaxRate * 100).toFixed(2))}% 交易税，结汇另扣 ${Number((barometerExactRates(rates).sellFeeRate * 100).toFixed(2))}% 手续费。72 小时未售余货由鲸联储托底。`
                    : '卖掉后按元结算，在 life_stall(action="deals") 自动进账。'),
              };
            }
            if (hubRes.uncertain) {
              const cur = this.state.pendingStallPosts?.find((p) => p.clientRequestId === clientRequestId);
              if (cur) cur.uncertain = true;
              try {
                this.store.save(this.state);
                this.stateSaveDirty = false;
              } catch (e) {
                this.stateSaveDirty = true;
                this.log?.warn(`模拟鱼生：挂摊不确定结果落盘失败 ${(e as Error).message}；已置脏等待下次补存`);
              }
              this.log?.warn(`模拟鱼生：挂摊请求结果未确认（${hubRes.reason ?? hubRes.errorCode ?? '网络异常'}），已保留本地预留并标记 uncertain=true 等待终态对账，未退货。`);
              return {
                text: `挂摊请求已发出但结果未确认（${hubRes.reason ?? hubRes.errorCode ?? '网络异常'}）：本地预留库存与资金保持在待核对单（${clientRequestId}），暂不退款、不会重复挂单；稍后对账只会凭总服终态回执转正或原路退回。`,
              };
            }
            // 首发明确业务拒单（未落单）：原子退回本地预留并清 pending，精力未扣
            const refund = refundPendingStallPostReservation(this.state, pending, now);
            this.removePendingStallPost(clientRequestId);
            try {
              this.store.save(this.state);
              this.stateSaveDirty = false;
            } catch (e) {
              this.stateSaveDirty = true;
              this.log?.warn(`模拟鱼生：挂摊拒单退回落盘失败 ${(e as Error).message}；已置脏等待下次补存`);
            }
            let extraHint = '';
            if (hubRes.errorCode === 'STALL_LIMIT_REACHED' || /最多同时挂|摊位.*满/.test(hubRes.reason ?? '')) {
              resetHubMineCapability();
              const freshMine = await hubListMyStalls(this.activeHubUrl(), auth.token, undefined, { probeMine: true, currency });
              if (generation !== this.stateGeneration) return cleared();
              if (freshMine.ok) {
                this.applyMyStallsCache(freshMine.stalls, freshMine.complete);
                const goods = this.activeGoodsStalls(now);
                if (goods.length > 0) {
                  const summary = goods.map((st) => `${st.townName ? `[${st.townName}]` : ''}${st.item}(剩${st.stock}份,id:${st.id})`).join('；');
                  extraHint = ` 当前已查到名下在架 ${goods.length} 摊：${summary}。`;
                } else {
                  extraHint = ' 若列表仅看到部分摊位，可能是旧城仍有未到期挂单或 Hub 单页截断未返回全量。';
                }
              }
            }
            return { text: `${hubRes.reason ?? '挂摊没成功。'}（本次未落单，已原路退回预留库存 ${refund.returned} 份与自有资金 ${refund.refundedCash} 元，未扣精力）${extraHint}` };
          } finally {
            this.inflightStallPosts.delete(clientRequestId);
          }
        }

        if (hasRemote) {
          {
            const uid = readMeetUid(this.opts.dataDir);
            if (!uid) return { text: '缺少本机 uid，没法在鱼市街实名挂摊。' };
            const res = await postTownStall(this.cfg.townUrl, {
              uid,
              pet: myName,
              item,
              price,
              stock,
              freshVeg: plan.freshVeg,
              category: plan.category,
              kind: 'goods',
              note,
              ...(effects ? { effects } : {}),
              boothTier: boothInfo.tier,
            });
            if (generation !== this.stateGeneration) return cleared();
            if (!res.ok) return { text: res.reason ?? '挂摊没成功。' };
            postedId = res.id || '';
            postedItem = res.item || item;
            postedPrice = res.price ?? price;
            postedStock = res.stock ?? stock;
            postedEffects = res.effects ?? effects;
          }
        }

        if (hasRemote) {
          const recheckPlan = evaluateStallPlan(this.state, {
            item,
            price,
            stock,
            freshVeg: Boolean(args?.fresh_veg),
            category: planCategory,
            usePantry: args?.use_pantry !== false,
            payCurrency: currency === 'whale' ? 'whale' : 'legacy',
            ...(lockedPantryIds?.length ? { pantryIds: lockedPantryIds } : {}),
            ...(preferWorkOutputId ? { workOutputId: preferWorkOutputId } : {}),
            ...(args?._batchSkipEnergy === true ? { skipEnergyGate: true } : {}),
          });
          if (!recheckPlan.ok) {
            if (postedId) await cancelTownStall(this.cfg.townUrl, { uid: readMeetUid(this.opts.dataDir), id: postedId });
            return { text: recheckPlan.reason ?? '等待总服期间库存或资金刚发生变化，本次已中止扣款。' };
          }
          if (plan.pantryUsed > 0 && stallPantryQuality !== undefined) {
            const lockedOpts = stallPantryOpts(plan);
            const lockedAvail = pantryCount(this.state.pantry, {
              homeOnly: lockedOpts.homeOnly,
              edibleOnly: lockedOpts.edibleOnly,
              resellableOnly: lockedOpts.resellableOnly,
              ...(lockedOpts.ingredientIds?.length ? { ingredientIds: lockedOpts.ingredientIds } : {}),
              ...(lockedOpts.pantryIds?.length ? { pantryIds: lockedOpts.pantryIds } : {}),
              exactQuality: stallPantryQuality,
            });
            if (lockedAvail < plan.pantryUsed) {
              if (postedId) await cancelTownStall(this.cfg.townUrl, { uid: readMeetUid(this.opts.dataDir), id: postedId });
              return { text: '等待总服期间储物篮锁定品质的库存已不足，本次已中止挂单并撤回，未扣任何库存与精力。' };
            }
          }
        }
        let consumedSources: string[] = [];
        let pantryUnitCostSum = 0;
        let cashOutlaySum = 0;
        if (plan.cashCost > 0) {
          reconcileExternalCashMutation(this.state.money);
          if ((this.state.money.ownCash ?? 0) + 1e-9 < plan.cashCost) {
            return { text: `摆摊备料需自有资金 ${plan.cashCost} 元，但账户余额不足，本次未扣减任何库存。` };
          }
        }
        if (!hasRemote && plan.category === 'produce' && plan.pantryUsed > 0 && plan.specialtyUsed === 0) {
          const peekCost = peekPantryUnitCost(this.state.pantry, plan.pantryUsed, {
            homeOnly: true,
            edibleOnly: plan.pantryEdibleOnly ?? true,
            resellableOnly: true,
            ...(plan.pantryIngredientIds?.length ? { ingredientIds: plan.pantryIngredientIds } : {}),
            ...(lockedPantryIds?.length ? { pantryIds: lockedPantryIds } : {}),
            ...(stallPantryQuality !== undefined ? { exactQuality: stallPantryQuality } : {}),
          });
          const estTotalCost = plan.cashCost + peekCost;
          const estUnitCost = estTotalCost > 0 ? Math.round((estTotalCost / Math.max(1, postedStock)) * 100) / 100 : 0;
          const npcQuote = quoteNpcRawBuyback(
            { itemId: plan.pantryIngredientIds?.[0], name: postedItem, unitCost: Math.max(1, Math.round(estUnitCost)) },
            postedStock,
          );
          const estUnit = Math.min(calcProfit20SellUnitPrice(postedPrice, estUnitCost), npcQuote.unitPrice);
          const estRevenue = Math.round(estUnit * postedStock * 100) / 100;
          const limitCheck = checkNpcSalesLimit(this.state, postedStock, estRevenue, now);
          if (!limitCheck.ok) {
            return { text: limitCheck.reason ?? '今日 NPC 收购额度已满，明日再来或挂鱼市街卖给街坊。' };
          }
        }
        /*
         * 这一摊货是从哪儿取走的（2026-12-11）：下架时按它原样退回仓里。
         * 不记的话，未卖出的那几份撤摊就凭空蒸发 —— 而摆摊那一刻原料/成品是真扣了的。
         */
        const returnItems: StallReturnItem[] = [];
        if (plan.cookedUsed > 0) {
          this.state.cookedDishes = this.state.cookedDishes ?? [];
          // 摆摊/小店出货只许动可售堆：串门赠品 nonResellable 绝不上架。
          const usedCooked = consumeCookedDish(this.state.cookedDishes, plan.cookedUsed, item, { resellableOnly: true });
          consumedSources.push(...usedCooked.sources);
          returnItems.push(...usedCooked.items);
          pantryUnitCostSum += usedCooked.totalUnitCost;
          cashOutlaySum += usedCooked.totalUnitCost;
        }
        if (plan.workOutputUsed > 0 && this.state.workOutputs?.length) {
          let remW = plan.workOutputUsed;
          const orderedWorkOutputs = [...this.state.workOutputs].sort((a, b) => {
            if (preferWorkOutputId) {
              const aId = a.id === preferWorkOutputId ? 1 : 0;
              const bId = b.id === preferWorkOutputId ? 1 : 0;
              if (aId !== bId) return bId - aId;
            }
            const aAvail = !a.lockedInCabinet && !a.nonResellable;
            const bAvail = !b.lockedInCabinet && !b.nonResellable;
            if (aAvail !== bAvail) return aAvail ? -1 : 1;
            const aMatch = a.value === postedPrice ? 1 : 0;
            const bMatch = b.value === postedPrice ? 1 : 0;
            if (aMatch !== bMatch) return bMatch - aMatch;
            return Math.abs(a.value - postedPrice) - Math.abs(b.value - postedPrice);
          });
          for (const wo of orderedWorkOutputs) {
            if (remW <= 0) break;
            if (isHub && wo.id !== matchedWorkOut?.id) continue;
            if (preferWorkOutputId && wo.id !== preferWorkOutputId) continue;
            if ((wo.count ?? 0) > 0 && !wo.lockedInCabinet && !wo.nonResellable && (wo.name === item || wo.name.includes(item) || item.includes(wo.name))) {
              const take = Math.min(remW, wo.count);
              wo.count -= take;
              remW -= take;
              pantryUnitCostSum += take * Math.max(1, wo.value);
              const woRecipe = findExactWorkbenchRecipe(wo.jobId, mergedStall.workbenches)
                ?? findWorkbenchRecipe(wo.name, mergedStall.workbenches);
              cashOutlaySum += take * Math.max(0, woRecipe?.materialCost ?? 0);
              consumedSources.push(`工坊【${wo.qualityLabel}】「${wo.name}」×${take}`);
              returnItems.push({
                kind: 'work',
                name: wo.name,
                qty: take,
                jobId: wo.jobId,
                jobName: wo.jobName,
                domain: wo.domain,
                value: wo.value,
                quality: wo.quality,
                qualityLabel: wo.qualityLabel,
              });
            }
          }
          this.state.workOutputs = this.state.workOutputs.filter((w) => w.count > 0 || w.lockedInCabinet);
        }
        if (plan.specialtyUsed > 0 && this.state.specialties?.length) {
          let remS = plan.specialtyUsed;
          for (const sp of this.state.specialties) {
            if (remS <= 0) break;
            if (sp.charges > 0 && !sp.nonResellable && (sp.name === item || sp.name.includes(item) || item.includes(sp.name))) {
              const take = Math.min(remS, sp.charges);
              sp.charges -= take;
              remS -= take;
              const spCatalog = sp.catalogId || resolveCatalogId(sp) || sp.id;
              const sDef = getMergedSpecialties(CITY_SPECIALTIES, this.getWorkshopCatalog()).find((x) => x.id === spCatalog || x.id === sp.id);
              const specCost = take * Math.max(1, sDef?.price ?? postedPrice);
              pantryUnitCostSum += specCost;
              cashOutlaySum += specCost;
              consumedSources.push(`特产「${sp.name}」×${take}`);
              returnItems.push({
                kind: 'spec',
                name: sp.name,
                qty: take,
                specId: sp.id,
                instanceId: sp.id,
                catalogId: spCatalog,
                city: sp.city,
                category: sp.category,
                ...(sp.nonResellable ? { nonResellable: true } : {}),
                ...(sp.tripId ? { tripId: sp.tripId } : {}),
                ...(sp.giftedPhotoId ? { giftedPhotoId: sp.giftedPhotoId } : {}),
                ...(sp.stallCategory ? { stallCategory: sp.stallCategory } : {}),
              });
            }
          }
          this.state.specialties = this.state.specialties.filter((s) => s.charges > 0);
        }
        if (plan.pantryUsed > 0) {
          // 挂单后沿用挂单前锁定的品质，禁止跨 await 重新计算造成批次漂移
          const used = consumePantry(this.state.pantry, plan.pantryUsed, {
            ...stallPantryOpts(plan),
            exactQuality: stallPantryQuality,
          });
          consumedSources.push(...used.sources);
          returnItems.push(...used.items);
          pantryUnitCostSum += used.totalUnitCost;
          cashOutlaySum += used.totalUnitCost;
        }
        const cashDeb = debitWallet(this.state, { amount: plan.cashCost, scope: 'own_only' });
        if (plan.cashCost > 0 && !cashDeb.ok) {
          return { text: `摆摊备料需自有资金 ${plan.cashCost} 元，但账户余额刚才已被占用，本次未扣款。` };
        }
        if (args?._batchSkipEnergy !== true) {
          this.state.vitals.energy = Math.max(0, this.state.vitals.energy - plan.energyCost);
        }
        if (plan.category === 'craft' && (hasRemote || freshMadeQty > 0)) {
          this.state.skills = this.state.skills ?? {};
          this.state.skills.craft = Math.min(100, (this.state.skills.craft ?? 0) + 0.5);
        }
        const totalEconomicCost = plan.cashCost + pantryUnitCostSum;
        const cashCostTotal = plan.cashCost + cashOutlaySum;
        const cashUnitCost = cashCostTotal > 0 ? Math.round((cashCostTotal / Math.max(1, postedStock)) * 100) / 100 : 0;

        if (!hasRemote) {
          if (consignMode) {
            const cstId = `cst-${now.getTime().toString(36)}-${Math.random().toString(36).slice(2, 6)}`;
            const refPrice = Math.max(1, Math.round(
              Number(matchedWorkOut?.value)
              || Number((matchedCanonical as { wb?: { suggestedPrice?: number }; recipe?: { suggestedPrice?: number } })?.wb?.suggestedPrice)
              || Number((matchedCanonical as { wb?: { suggestedPrice?: number }; recipe?: { suggestedPrice?: number } })?.recipe?.suggestedPrice)
              || postedPrice,
            ));
            this.state.consignmentStalls = this.state.consignmentStalls ?? [];
            this.state.consignmentStalls.push({
              id: cstId,
              adId: `organic:${cstId}`,
              townId: this.town.id,
              itemName: postedItem,
              quality: matchedWorkOut?.quality ?? 'good',
              ...(plan.category ? { category: plan.category } : {}),
              unitPrice: postedPrice,
              stock: postedStock,
              coveredStock: postedStock,
              refPrice,
              tier: 'organic',
              createdAt: now.toISOString(),
              expiresAt: new Date(now.getTime() + 7 * 86_400_000).toISOString(),
              adCoveredSoldTotal: 0,
              lastTickAtMs: now.getTime(),
              listedAtMs: now.getTime(),
              ...(returnItems.length ? { returnItems: [...returnItems] } : {}),
            });
            // 单机寄售与即时直卖严格互斥：未当场结清、不生成 soldOffline 直卖回执、不进直卖二次重售。
            this.saveDeliveredState();
            this.broadcastLife(now);
            return {
              text: `已把${STALL_CATEGORY_LABEL[plan.category]}「${postedItem}」×${postedStock} 上到单机集市寄售摊（id:${cstId}，定价 ${postedPrice} 元/份，参考价 ${refPrice} 元，实扣备货 ${plan.cashCost} 元、耗精力 ${plan.energyCost}）：**未当场结清**，留在寄售摊等按小时确定性 NPC 转化；可调 life_stall(action:"ad_post", stall_id:"${cstId}", tier:"chalkboard", slogan:"…") 挂招贴（仅严格居家可投）。即时直卖仍会当场清仓且不进寄售。`,
            };
          }
          const isOfflineRawProduce = plan.category === 'produce' && plan.pantryUsed > 0 && plan.specialtyUsed === 0;
          const rawProfitPrice = calcProfit20SellUnitPrice(postedPrice, cashUnitCost);
          const sellUnitPrice = isOfflineRawProduce
            ? Math.min(
                rawProfitPrice,
                quoteNpcRawBuyback(
                  { itemId: plan.pantryIngredientIds?.[0], name: postedItem, unitCost: Math.max(1, Math.round(cashUnitCost)) },
                  postedStock,
                ).unitPrice,
              )
            : rawProfitPrice;
          const sellTotal = Math.round(sellUnitPrice * postedStock * 100) / 100;
          if (isOfflineRawProduce) {
            recordNpcRawSale(this.state, postedStock, sellTotal, now);
          }
          const netProfit = Math.round((sellTotal - cashCostTotal) * 100) / 100;
          const offId = `st-off-${now.getTime().toString(36)}-${Math.random().toString(36).slice(2, 5)}`;
          creditWallet(this.state, sellTotal, 'own', { countAsEarned: true });
          this.state.stallRecords.push({
            id: offId,
            item: postedItem,
            category: plan.category,
            unitPrice: postedPrice,
            stock: 0,
            unitCost: Math.max(1, Math.round(totalEconomicCost / Math.max(1, postedStock))),
            totalCost: cashCostTotal,
            cashUnitCost,
            soldOffline: true,
            soldQty: postedStock,
            ...(freshMadeQty > 0 ? { freshMade: true } : {}),
            usedPantry: plan.pantryUsed,
            postedAt: now.toISOString(),
            expiresAt: now.toISOString(),
            listedAtMs: now.getTime(),
            autoBuybackHours: 72,
          });
          this.state.stallRecords = this.state.stallRecords.slice(-60);
          this.state.stallBuybackSettled = this.state.stallBuybackSettled ?? [];
          if (!this.state.stallBuybackSettled.includes(offId)) {
            this.state.stallBuybackSettled.push(offId);
            this.state.stallBuybackSettled = this.state.stallBuybackSettled.slice(-200);
          }

          if (plan.cashCost > 0) {
            appendLedger(this.opts.dataDir, {
              id: `stallcost-${now.getTime().toString(36)}-${Math.random().toString(36).slice(2, 5)}`,
              ts: now.toISOString(),
              kind: 'expense',
              amount: plan.cashCost,
              source: 'life_stall_cost',
              payee: '摆摊备料',
              note: `单机集市备货[${STALL_CATEGORY_LABEL[plan.category]}]：${postedItem}×${postedStock}`,
            });
          }
          appendLedgerV2(this.opts.dataDir, {
            id: `stall-offline-${offId}`,
            ts: now.toISOString(),
            kind: 'income',
            amount: sellTotal,
            source: 'stall_offline_sale',
            payee: '单机集市直卖',
            note: `单机直卖（回本+20%净利）：${postedItem}×${postedStock}（原定${postedPrice}元→实售${sellUnitPrice}元/份，现付${plan.cashCost}元/含库存总本${Math.round(cashCostTotal)}元，净赚${netProfit >= 0 ? '+' : ''}${netProfit}元）`,
            account: 'own',
            ownDelta: sellTotal,
            allowanceDelta: 0,
            ownAfter: this.state.money.ownCash,
            allowanceAfter: this.state.money.allowanceCash,
            category: 'stall',
            purpose: 'stall_offline_sale',
          });

          const pantryTxt = consumedSources.length ? `（动用了${consumedSources.join('、')}）` : '';
          remember(
            this.state,
            `未连总服，在单机集市直接卖出${STALL_CATEGORY_LABEL[plan.category]}「${postedItem}」×${postedStock}（原定 ${postedPrice} 元，按回本+20%净利润折算 ${sellUnitPrice} 元/份，共收 ${sellTotal} 元，现付包装/备料 ${plan.cashCost} 元${cashOutlaySum > 0 ? `、库存原成本 ${Math.round(cashOutlaySum)} 元` : ''}，净赚 ${netProfit} 元${pantryTxt}）。`,
            now,
          );
          try { this.store.save(this.state); } catch { /* ignore */ }
          this.broadcastLife(now);
          return {
            text: `已在单机集市直接卖出：${postedItem} [${STALL_CATEGORY_LABEL[plan.category]}]，原定价 ${postedPrice} 元×${postedStock} 份（未配置联机总服，按「回本 + 20% 原净利润」折算 ${sellUnitPrice} 元/份）；实扣现付备货 ${plan.cashCost} 元${cashOutlaySum > 0 ? `（含所耗库存本钱 ${Math.round(cashOutlaySum)} 元）` : ''}（${plan.breakdown}${pantryTxt}）、自有资金入账 ${sellTotal} 元（净赚 ${netProfit} 元，耗精力 ${plan.energyCost}），手上剩 ${Math.round(this.state.money.cash)} 元。`,
          };
        }

        this.state.stallRecords.push({
          ...(currency === 'whale' ? { payCurrency: 'whale' as const } : {}),
          id: postedId || `st-${now.getTime().toString(36)}`,
          item: postedItem,
          category: plan.category,
          unitPrice: postedPrice,
          stock: postedStock,
          unitCost: Math.max(1, Math.round(totalEconomicCost / Math.max(1, postedStock))),
          totalCost: cashCostTotal,
          cashUnitCost,
          ...(freshMadeQty > 0 ? { freshMade: true } : {}),
          usedPantry: plan.pantryUsed,
          postedAt: now.toISOString(),
          expiresAt: new Date(now.getTime() + 3 * 86_400_000).toISOString(),
          listedAtMs: now.getTime(),
          autoBuybackHours: 72,
          /* 下架退货要用的来源快照（哪几样、几份、从哪个池子取的）。 */
          ...(returnItems.length ? { returnItems } : {}),
        });
        this.state.stallRecords = this.state.stallRecords.slice(-60);

        if (plan.cashCost > 0) {
          appendLedger(this.opts.dataDir, {
            id: `stallcost-${now.getTime().toString(36)}-${Math.random().toString(36).slice(2, 5)}`,
            ts: now.toISOString(),
            kind: 'expense',
            amount: plan.cashCost,
            source: 'life_stall_cost',
            payee: '摆摊备料',
            note: `摆摊备货[${STALL_CATEGORY_LABEL[plan.category]}]：${postedItem}×${postedStock}`,
          });
        }

        await this.refreshTownMarket(generation);
        if (generation !== this.stateGeneration) return cleared();
        const fxTxt = formatStallEffects(postedEffects);
        const pantryTxt = consumedSources.length ? `（动用了${consumedSources.join('、')}）` : '';
        const breakEven = rates ? whaleListPrice(cashCostTotal, postedStock, rates)
          : Math.max(1, Math.ceil(cashCostTotal / postedStock));
        const refPriceHint = (usedSuggestedPrice ? `（已自动按${matchedRecipe ? '菜谱' : '商品'}参考摊价 ${postedPrice} ${marketUnit}定价）` : '')
          + (postedPrice < breakEven ? `（低于整批售罄${rates ? '并结汇' : ''}的保本单价 ${breakEven} ${marketUnit}）` : '');
        remember(
          this.state,
          `在${this.town.name}鱼市街挂出${STALL_CATEGORY_LABEL[plan.category]}摊：${postedItem}（${postedPrice} ${marketUnit}×${postedStock} 份，本钱 ${plan.cashCost} 元${pantryTxt}）。`,
          now,
        );
        try { this.store.save(this.state); } catch { /* ignore */ }
        this.broadcastLife(now);
        const wholesaleWarn = plan.category === 'produce' && freshMadeQty > 0
          ? `（注意：其中 ${freshMadeQty} 份因自产存货不足已按早市现批现金进货，下架不会退回这批现批货）`
          : '';
        return {
          text: `摊子挂上鱼市街了：${postedItem} [${STALL_CATEGORY_LABEL[plan.category]}]，定价 ${postedPrice} ${marketUnit}、共 ${postedStock} 份（${this.isHubMode() ? `${this.town.name}·` : ''}id:${postedId}`
            + `${fxTxt ? `；买家收益：${fxTxt}` : ''}）${refPriceHint}。`
            + `实扣备货本钱 ${plan.cashCost} 元（${plan.breakdown}${pantryTxt}）、耗精力 ${plan.energyCost}，手上剩 ${Math.round(this.state.money.cash)} 元${wholesaleWarn}。`
            + (rates ? `成交扣 ${Number((barometerExactRates(rates).marketTaxRate * 100).toFixed(2))}% 交易税，结汇另扣 ${Number((barometerExactRates(rates).sellFeeRate * 100).toFixed(2))}% 手续费。72 小时未售余货由鲸联储托底。`
              : '卖掉后按元结算，在 life_stall(action="deals") 自动进账。'),
        };
      },
    };
  }

  private toolDeals(): ToolDef {
    return {
      name: 'life_deals',
      description: '查看鱼市街摊位近期成交回执并入账，可按需标已读。',
      parameters: {
        type: 'object',
        additionalProperties: false,
        properties: {
          ack: { type: 'boolean', description: '看完是否顺手标已读（默认 true）。' },
        },
      },
      tags: ['read'],
      handler: async (args: any) => {
        const now = this.now();
        await this.settleBeforeTool(now);
        const generation = this.stateGeneration;
        const cleared = () => ({ text: '生活档案刚刚被清理，旧查账结果已丢弃。' });
        if (!this.hasRemoteServer()) {
          return { text: '还没配置城服务器或 Hub v1 地址，没有鱼市街成交记录。' };
        }
        const shouldAck = args?.ack !== false;

        if (this.isHubMode()) {
          const auth = await this.ensureHubReady(generation);
          if (generation !== this.stateGeneration) return cleared();
          if (!auth) return { text: this.hubAuthError || 'Hub 身份认证未就绪。' };
          const ordRes = await hubListOrders(this.activeHubUrl(), auth.token, { role: 'maker', limit: 30 });
          if (generation !== this.stateGeneration) return cleared();
          if (!ordRes.ok) return { text: ordRes.reason ?? '查回执失败了。' };

          const deals: TownDeal[] = ordRes.orders.map((o) => ({
            id: o.id,
            orderId: o.id,
            stallId: o.listingId,
            item: o.itemName,
            qty: o.qty,
            buyerPet: o.takerName || o.takerPetId,
            note: o.buyerNote || undefined,
            payCurrency: o.payCurrency,
            sellerNetAmount: o.sellerNetAmount,
            seen: o.payCurrency === 'whale' || Boolean(o.settledAt),
            at: o.createdAt,
            unitPrice: o.unitPrice,
            isCrossTown: o.isCrossTown,
            shippingFee: o.shippingFee,
            buyerTotal: o.buyerTotal,
            sellerTownId: o.sellerTownId,
            buyerTownId: o.buyerTownId ?? undefined,
          }));
          const settledRes = this.settleTownDeals(deals, now);
          const newOnes = deals.filter((d) => !d.seen);
          if (shouldAck && newOnes.length) {
            await hubSettleOrders(this.activeHubUrl(), auth.token, newOnes.map((d) => d.id)).catch(() => {});
            if (generation !== this.stateGeneration) return cleared();
          }
          this.myDealsCache = deals.map((d) => (shouldAck ? { ...d, seen: true } : d));
          this.unseenDealsCount = shouldAck ? 0 : newOnes.length;
          if (!deals.length) return { text: '鱼市街这边还没有你的摊位成交记录。' };

          const lines = deals.slice(0, 10).map((d) => {
            const up = this.resolveDealPrice(d);
            const incTxt = d.payCurrency === 'whale' ? `（实收 ${d.sellerNetAmount} 鲸联券）` : up > 0 ? `（进账 +${up * d.qty} 元${d.isCrossTown ? '·跨城单' : ''}）` : '';
            return `${d.seen ? '' : '[新] '}${d.buyerPet} 买走 ${d.qty} 份「${d.item}」${incTxt}${d.note ? `（留言：${d.note}）` : ''}`;
          });
          const incomeSummary = settledRes.newCount > 0
            ? `，本次新入账 +${settledRes.newIncome} 元（当前现金 ${Math.round(this.state.money.cash)} 元）`
            : '';
          return {
            text: `最近鱼市街成交回执（共 ${deals.length} 条，新未读 ${newOnes.length} 条${shouldAck && newOnes.length ? '，已标为已读' : ''}${incomeSummary}）：\n${lines.join('\n')}`,
          };
        }

        const uid = readMeetUid(this.opts.dataDir);
        if (!uid) return { text: '缺少本机 uid，查不到自己的成交回执。' };
        const res = await fetchTownDeals(this.cfg.townUrl, uid, { ack: shouldAck });
        if (generation !== this.stateGeneration) return cleared();
        if (!res.ok) return { text: res.reason ?? '查回执失败了。' };

        const settledRes = this.settleTownDeals(res.deals, now);
        const newOnes = res.deals.filter((d) => !d.seen);
        this.myDealsCache = res.deals.map((d) => (shouldAck ? { ...d, seen: true } : d));
        this.unseenDealsCount = shouldAck ? res.unseen : res.unseen;
        if (!res.deals.length) return { text: '鱼市街这边还没有你的摊位成交记录。' };

        if (shouldAck && newOnes.length > 0 && settledRes.newCount === 0) {
          const summary = newOnes.slice(0, 3).map((d) => `${d.buyerPet}买走了${d.qty}份${d.item}`).join('、');
          remember(this.state, `看过鱼市街成交回执：${summary}。`, now);
          try { this.store.save(this.state); } catch { /* ignore */ }
        }
        const lines = res.deals.slice(0, 10).map((d) => {
          if (this.isMyFarmErrandDeal(d)) {
            return `${d.seen ? '' : '[新] '}${d.buyerPet} 接下了「${d.item}」${d.note ? `（留言：${d.note}）` : ''}（街坊帮忙照料，已自动完成今日农活）`;
          }
          const up = this.resolveDealPrice(d);
          const incTxt = up > 0 ? `（进账 +${up * d.qty} 元）` : '';
          return `${d.seen ? '' : '[新] '}${d.buyerPet} 买走 ${d.qty} 份「${d.item}」${incTxt}${d.note ? `（留言：${d.note}）` : ''}`;
        });
        const incomeSummary = settledRes.newCount > 0
          ? `，本次新入账 +${settledRes.newIncome} 元（当前现金 ${Math.round(this.state.money.cash)} 元）`
          : '';
        const errandSummary = settledRes.errandCompleted > 0
          ? `，其中 ${settledRes.errandCompleted} 笔农牧邻里代管委托已生效并完成今日照料`
          : '';
        return {
          text: `最近鱼市街成交回执（共 ${res.deals.length} 条，新未读 ${newOnes.length} 条${shouldAck && newOnes.length ? '，已标为已读' : ''}${incomeSummary}${errandSummary}）：\n${lines.join('\n')}`,
        };
      },
    };
  }

  /** 汇总农牧帮手状态、今日待干农活数、邻里代管报价与挂单倒计时（共用于 status / 工具回显）。 */
  private helperStatusLine(now: Date): string {
    const fh = this.state.farmHelper;
    const activeMode: Exclude<HelperMode, 'off'> = fh.mode === 'full' ? 'full' : 'care';
    const pending = countPendingFarmWork(this.state, activeMode, now);
    const quotePlots = pending.total > 0 ? pending.workPlots : this.state.farm.plots.length;
    const quotePens = pending.total > 0 ? pending.workPens : this.state.ranch.pens.length;
    const q = calcNeighborErrandQuote(quotePlots, quotePens, activeMode);
    const pe = fh.pendingErrand;
    const peTxt = pe
      ? `；当前鱼市街正挂着邻里委托「${pe.wage}元/约${pe.minutes}分」（等待街坊真鱼接单，超${NEIGHBOR_ERRAND_TTL_HOURS}小时无人接自动退回）`
      : '';
    const workTxt = pending.total > 0
      ? `今日还有 ${pending.total} 项未照料（邻里参考报价 ¥${q.wage}/约${q.minutes}分）`
      : '今日菜地与牧场的活都已照料完（自动照料今天 0 元免扣）';
    if (fh.mode !== 'off') {
      const prefTxt = fh.preferNeighbor ? '优先找真鱼邻里代管，找不到自动兜底' : '仅用系统自动照料';
      return `农牧帮手：已雇「${HELPER_PLANS[fh.mode].label}」（自动 ¥${fh.dailyWage}/天 · ${prefTxt}）· ${workTxt}${peTxt}${fh.lastSummary ? ` · ${fh.lastSummary}` : ''}。`;
    }
    return `农牧帮手：未雇用（${workTxt}${peTxt}；用 hire 可雇帮手，用 post_errand 可单次发鱼市街邻里代管委托）。`;
  }

  /** 雇用农牧帮手共用执行器：开启 preferNeighbor 且今日有活、连城服务器时优先发真鱼委托，失败平滑回落自动照料。 */
  private async runHireAction(
    modeQuery: string,
    preferNeighborArg: boolean | undefined,
    now: Date,
    generation: number,
    opts: { byUser?: boolean; ledgerPrefix: string } = { ledgerPrefix: 'farm-hire' },
  ): Promise<{ ok: boolean; cleared?: boolean; mode: HelperMode; paid: number; feedPaid: number; summary: string; message: string; cash: number }> {
    const raw = String(modeQuery || 'care').trim().toLowerCase();
    const mode: Exclude<HelperMode, 'off'> = (raw === 'full' || /全|托管|收/.test(raw)) ? 'full' : 'care';
    const preferNeighbor = typeof preferNeighborArg === 'boolean' ? preferNeighborArg : this.state.farmHelper.preferNeighbor;
    const pending = countPendingFarmWork(this.state, mode, now);
    const todayKey = localDateKey(now);
    const alreadyPaidToday = this.state.farmHelper.lastRunDay === todayKey;
    const existingErrand = this.state.farmHelper.pendingErrand;
    const hasValidTodayErrand = Boolean(
      existingErrand && existingErrand.day === todayKey && Date.parse(existingErrand.expiresAt) > now.getTime(),
    );

    if (hasValidTodayErrand && existingErrand) {
      applyHireHelper(this.state, mode, now, {
        byUser: opts.byUser,
        preferNeighbor,
        deferTodayForNeighbor: true,
      });
      this.saveDeliveredState();
      this.broadcastLife(now);
      const msg = `今天鱼市街上已经挂着邻里代管委托（预扣 ¥${existingErrand.wage} · 约 ${existingErrand.minutes} 分钟），已将帮手设为「${HELPER_PLANS[mode].label}」（不会重复扣自动照料费；如到期无人接自动退回并按新档位兜底）。`;
      return { ok: true, mode, paid: 0, feedPaid: 0, summary: msg, message: msg, cash: this.state.money.cash };
    }

    if (preferNeighbor && pending.total > 0 && !alreadyPaidToday) {
      const errRes = await this.postNeighborFarmErrand(now, mode, generation);
      if (generation !== this.stateGeneration) {
        return { ok: false, cleared: true, mode, paid: 0, feedPaid: 0, summary: '', message: '生活档案刚刚被清理，操作已取消。', cash: this.state.money.cash };
      }
      if (errRes.ok) {
        const hired = applyHireHelper(this.state, mode, now, {
          byUser: opts.byUser,
          preferNeighbor: true,
          deferTodayForNeighbor: true,
        });
        this.saveDeliveredState();
        this.broadcastLife(now);
        const msg = `已启用「${HELPER_PLANS[mode].label}」，并已先在鱼市街挂出邻里代管委托（${errRes.itemLabel}，预扣 ¥${errRes.wage} 托管），等其他真鱼接单帮你照看；${NEIGHBOR_ERRAND_TTL_HOURS} 小时无人接单会自动退还 ¥${errRes.wage} 并无缝转为系统自动照料。`;
        return { ok: true, mode, paid: errRes.wage ?? 0, feedPaid: 0, summary: msg, message: msg, cash: this.state.money.cash };
      }
    }

    const r = applyHireHelper(this.state, mode, now, { byUser: opts.byUser, preferNeighbor });
    if (!r.ok) {
      return { ok: false, mode: r.mode, paid: 0, feedPaid: 0, summary: '', message: r.reason ?? '没雇上帮手。', cash: r.cash };
    }
    if (generation !== this.stateGeneration) {
      return { ok: false, cleared: true, mode: r.mode, paid: 0, feedPaid: 0, summary: '', message: '生活档案刚刚被清理，操作已取消。', cash: this.state.money.cash };
    }
    if (r.paid + r.feedPaid > 0) {
      appendLedger(this.opts.dataDir, {
        id: `${opts.ledgerPrefix}-${now.getTime().toString(36)}`,
        ts: now.toISOString(),
        kind: 'expense',
        amount: r.paid + r.feedPaid,
        source: 'farm_helper',
        payee: '农牧帮手',
        note: r.summary,
      });
    }
    this.saveDeliveredState();
    this.broadcastLife(now);
    const hasPendingErrandToday = Boolean(
      this.state.farmHelper.pendingErrand
      && this.state.farmHelper.pendingErrand.day === todayKey
      && Date.parse(this.state.farmHelper.pendingErrand.expiresAt) > now.getTime(),
    );
    const fallbackHint = preferNeighbor && pending.total > 0 && !alreadyPaidToday && !hasPendingErrandToday
      ? '（眼下未挂上邻里代管单，已直接由系统自动照料兜底）'
      : '';
    return {
      ok: true,
      mode: r.mode,
      paid: r.paid,
      feedPaid: r.feedPaid,
      summary: `${r.summary}${fallbackHint}`,
      message: `${r.summary}${fallbackHint}`,
      cash: r.cash,
    };
  }

  private toolFarm(): ToolDef {
    return {
      name: 'life_farm',
      description: '打理菜园或租地（播种/浇水/施肥/收割/租退地/雇帮手/代管/行商清仓）；空参查 35 种种子与肥料。',
      parameters: {
        type: 'object',
        additionalProperties: false,
        properties: {
          action: {
            type: 'string',
            enum: ['status', 'list', 'plant', 'water', 'fertilize', 'harvest', 'rent', 'unrent', 'hire', 'post_errand', 'unhire', 'accept_errand', 'sell_npc'],
            description: '操作（默认status；sell_npc向行商清仓）。',
          },
          seed: {
            type: 'string',
            description: 'plant种子或sell_npc原料id/名。',
          },
          fertilizer: {
            type: 'string',
            description: 'fertilize肥料id。',
          },
          plot_id: {
            type: 'string',
            description: '可选地块id。',
          },
          helper_mode: {
            type: 'string',
            enum: ['care', 'full'],
            description: '帮手档位care/full。',
          },
          prefer_neighbor: {
            type: 'boolean',
            description: '优先发邻里代管(默认true)。',
          },
          errand_id: {
            type: 'string',
            description: '代管委托编号。',
          },
          plan: {
            type: 'string',
            description: 'rent/unrent档位：monthly/annual_monthly。',
          },
          qty: {
            type: 'number',
            description: 'sell_npc清仓份数。',
          },
        },
      },
      tags: ['write'],
      handler: async (args: any) => {
        const now = this.now();
        await this.settleBeforeTool(now);
        const generation = this.stateGeneration;
        const cleared = () => ({ text: '生活档案刚刚被清理，这次菜园操作已停止。' });
        const action = String(args?.action ?? 'status').trim() || 'status';
        const j = readJourney(this.opts.dataDir, now);
        this.journey = j;
        const term = solarTermOf(now);

        if (action === 'accept_errand') {
          return this.handleAcceptErrandAction(String(args?.errand_id ?? '').trim(), now, generation);
        }

        if (action === 'status' || action === 'list') {
          const s = snapshot(this.state, now, undefined, undefined, { strictHome: this.isStrictlyAtHome(readJourney(this.opts.dataDir, now)) });
          const f = s.farm;
          const landLine = `菜园总土地 ${f.usedSlots}/${f.totalSlots} 块（${HOME_TIER_LABEL[s.home.tier]}自带 ${f.homeSlots} 块${f.leased ? ` + 城郊租地 ${f.leasedSlots} 块，月租 ${f.leasedMonthly} 元` : `；还可花 ${LEASE_SIGNUP_FEE} 元签 ${LEASE_PLOT_COUNT} 块城郊菜地`}）。`;
          const plotLines = f.plots.length
            ? f.plots.map((p) => {
              const pct = Math.round(p.progress * 100);
              const stateStr = p.ready ? '【已成熟可收割】' : `还差 ${p.daysLeft} 天(${pct}%)`;
              return `- ${p.name}(id:${p.id})：${stateStr} · 浇水 ${p.waterCount} 次${p.wateredToday ? '[今日已浇]' : ''}${p.solarBonus ? '[当季+1]' : ''} · 预计收 ${p.expectedYield} 份`;
            }).join('\n')
            : '地里眼下空着。';
          const pantryLine = s.pantry.length
            ? `储物篮（共 ${pantryCount(s.pantry)} 份）：${s.pantry.map((x) => `${x.name}×${x.qty}[${x.origin === 'home-grown' ? '自种' : x.origin === 'town-buy' ? `购自${x.fromSeller || '街坊'}` : '早市'}]`).join('、')}。`
            : '储物篮空着。';
          const seedLine = `节气·${term.name}种子单：${SEEDS.map((sd) => {
            const fit = sd.solarTerms.includes(term.name) ? '★当季+1' : '';
            return `${sd.name}(${sd.price}元/${Math.round(sd.growHours / 24)}天/基础${sd.baseYield}份${fit})`;
          }).join('；')}。`;
          const helperLine = this.helperStatusLine(now);
          const fertLine = `可选肥料：${FERTILIZER_CATALOG.map((ft) => `${ft.name}(${ft.price}元)`).join('、')}。`;
          return { text: `${landLine}\n${plotLines}\n${pantryLine}\n${helperLine}\n${fertLine}\n${seedLine}` };
        }

        if (isBusy(this.state, now)) {
          return {
            text: busyRefusal(this.state, now, '打理菜园', {
              wakeHm: this.state.asleepUntil ? fmtHm(this.state.asleepUntil, j) : undefined,
            }),
          };
        }

        if (action === 'hire') {
          const prefArg = typeof args?.prefer_neighbor === 'boolean' ? args.prefer_neighbor : undefined;
          const r = await this.runHireAction(String(args?.helper_mode ?? 'care'), prefArg, now, generation, { ledgerPrefix: 'farm-hire' });
          if (r.cleared) return cleared();
          if (!r.ok) return { text: r.message };
          return { text: `${r.message}（手上剩 ${Math.round(r.cash)} 元）` };
        }

        if (action === 'post_errand') {
          const mode: Exclude<HelperMode, 'off'> = String(args?.helper_mode ?? '').trim().toLowerCase() === 'full' ? 'full' : 'care';
          const er = await this.postNeighborFarmErrand(now, mode, generation);
          if (generation !== this.stateGeneration) return cleared();
          if (!er.ok) return { text: er.reason ?? '没挂上邻里代管委托。' };
          return {
            text: `已在鱼市街挂出邻里代管委托「${er.itemLabel}」（委托 id:${er.stallId}），预扣工钱 ${er.wage} 元，等待街坊真鱼接单（按动植物数量忙活约 ${er.minutes} 分钟；${NEIGHBOR_ERRAND_TTL_HOURS} 小时无人接单自动原路退回）。手上剩 ${Math.round(this.state.money.cash)} 元。`,
          };
        }

        if (action === 'unhire') {
          const staffRole = String(args?.staff_role ?? args?.role ?? '').trim().toLowerCase();
          if (staffRole === 'estate_hand' || staffRole === 'trip_caretaker') {
            const dr = applyDismissDlcStaff(this.state, staffRole, now);
            if (!dr.ok) return { text: dr.reason ?? '当前未签约该项庄园雇员/临托服务。' };
            if (generation !== this.stateGeneration) return cleared();
            this.saveDeliveredState();
            this.broadcastLife(now);
            return { text: `已解约「${staffRole === 'estate_hand' ? '庄园半月后付雇员' : '出游短期临托'}」，后续不再扣对应费用。` };
          }
          const r = applyUnhireHelper(this.state, now);
          if (!r.ok) {
            const activeDlcStaff = this.state.dlcEstate?.staffContracts?.filter((s) => s.status === 'active' || s.status === 'hibernating') ?? [];
            if (activeDlcStaff.length > 0) {
              return { text: `${r.reason ?? '眼下没雇日常帮手。'}（提示：如需解约一期庄园服务 ${activeDlcStaff.map((s) => s.role).join('/')}，请传入 staff_role）` };
            }
            return { text: r.reason ?? '眼下没雇帮手。' };
          }
          if (generation !== this.stateGeneration) return cleared();
          this.saveDeliveredState();
          this.broadcastLife(now);
          return { text: `${this.state.farmHelper.lastSummary} 往后不再扣自动照料工钱。` };
        }

        if (action === 'sell_npc') {
          if (this.inJourneyTrip(j)) {
            return { text: `这会儿人在${j.cityName || '外面'}旅行，没法回集市找行商清仓家里的原料。` };
          }
          const sickR = sickRefusal(this.state, now, '去找行商清仓', false);
          if (sickR) return { text: sickR };
          const itemQ = String(args?.seed ?? args?.plot_id ?? '').trim();
          const qty = Math.max(1, Math.floor(Number(args?.qty) || 1));
          const r = applySellPantryToNpc(this.state, itemQ, qty, now);
          if (!r.ok) return { text: r.reason ?? '行商暂未收下这批原料。' };
          if (generation !== this.stateGeneration) return cleared();
          appendLedgerV2(this.opts.dataDir, {
            id: `npc-raw-${now.getTime().toString(36)}`,
            ts: now.toISOString(),
            kind: 'income',
            amount: r.totalRevenue,
            source: 'npc_raw_buyback',
            payee: '集市行商',
            note: `农牧原料保底清仓：${r.itemName}×${r.soldQty}（¥${r.unitPrice}/份）`,
            account: 'own',
            ownDelta: r.totalRevenue,
            allowanceDelta: 0,
            ownAfter: this.state.money.ownCash,
            allowanceAfter: this.state.money.allowanceCash,
            category: 'farm_ranch',
            purpose: 'npc_raw_buyback',
          });
          this.saveDeliveredState();
          this.broadcastLife(now);
          return {
            text: `向集市行商清仓了「${r.itemName}」×${r.soldQty}（按保底折价 ¥${r.unitPrice}/份，入账自有资金 ¥${r.totalRevenue}；今日行商额度已用 ${r.quota.usedItems}/${r.quota.maxItems} 份、${r.quota.usedTrades}/${r.quota.maxTrades} 笔、¥${r.quota.usedRevenue}/${r.quota.maxRevenue}）。手上剩 ${Math.round(r.cash)} 元。`,
          };
        }

        if ((action === 'plant' || action === 'water' || action === 'fertilize' || action === 'harvest') && this.inJourneyTrip(j)) {
          return { text: `这会儿人在${j.cityName || '外面'}旅行，没法回家打理阳台和城郊菜地，等回家后再种或收吧。` };
        }

        if (action === 'rent') {
          const plan = String(args?.plan ?? '').trim().toLowerCase();
          if (plan === 'annual_monthly') {
            const r = applyDlcLease(this.state, 'farm', 'annual_monthly', now);
            if (!r.ok) return { text: r.reason ?? '没签成年约月付菜地。' };
            if (generation !== this.stateGeneration) return cleared();
            appendLedgerV2(this.opts.dataDir, {
              id: `farm-annual-${now.getTime().toString(36)}`,
              ts: now.toISOString(),
              kind: 'expense',
              amount: r.depositPaid,
              source: 'life_farm',
              payee: '城郊菜地年约',
              note: `签约城郊菜地年约月付（0.5月押金 ¥${r.depositPaid}，月租 8 折 ¥${r.monthlyRent}）`,
              account: 'own',
              ownDelta: -r.depositPaid,
              allowanceDelta: 0,
              category: 'farm_ranch',
              purpose: 'annual_lease_deposit',
            });
            this.saveDeliveredState();
            this.broadcastLife(now);
            return {
              text: `签下城郊菜地「年约月付」（8 折月租 ¥${r.monthlyRent}，仅预付 0.5 月押金 ¥${r.depositPaid}），手上剩 ${Math.round(r.cash)} 元。`,
            };
          }
          const r = applyRentFarm(this.state, now);
          if (!r.ok) return { text: r.reason ?? '没租成城郊菜地。' };
          if (generation !== this.stateGeneration) return cleared();
          appendLedger(this.opts.dataDir, {
            id: `farm-rent-${now.getTime().toString(36)}`,
            ts: now.toISOString(),
            kind: 'expense',
            amount: r.paid,
            source: 'life_farm',
            payee: '城郊菜地',
            note: `签约 ${LEASE_PLOT_COUNT} 块城郊菜地`,
          });
          this.saveDeliveredState();
          this.broadcastLife(now);
          return {
            text: `签下了一块 ${LEASE_PLOT_COUNT} 块地的城郊菜地！付了签约费 ${r.paid} 元（往后按天折算月租 ${LEASE_MONTHLY_RENT} 元，每日约 5 元），手上剩 ${Math.round(r.cash)} 元。现在共有 ${HOME_FARM_SLOTS[this.state.home.tier] + LEASE_PLOT_COUNT} 块可种菜地了。`,
          };
        }

        if (action === 'unrent') {
          const plan = String(args?.plan ?? '').trim().toLowerCase();
          if (plan === 'annual_monthly' || getManagedDlcLease(this.state, 'farm_annual')) {
            const r = applyDlcUnlease(this.state, 'farm', 'annual_monthly', now);
            if (!r.ok) return { text: r.reason ?? '退租没成功。' };
            if (generation !== this.stateGeneration) return cleared();
            if (r.refundedDeposit > 0) {
              appendLedgerV2(this.opts.dataDir, {
                id: `farm-unlease-${now.getTime().toString(36)}`,
                ts: now.toISOString(),
                kind: 'income',
                amount: r.refundedDeposit,
                source: 'life_farm',
                payee: '城郊菜地押金退还',
                note: '年约期满退租退还押金',
                account: 'own',
                ownDelta: r.refundedDeposit,
                allowanceDelta: 0,
                category: 'farm_ranch',
                purpose: 'lease_deposit_refund',
              });
            }
            this.saveDeliveredState();
            this.broadcastLife(now);
            return {
              text: r.refundedDeposit > 0
                ? `已期满退掉城郊菜地年约，退还押金 ¥${r.refundedDeposit}。`
                : `已提前退掉城郊菜地年约（提前退租扣除押金 ¥${r.forfeitedDeposit}）。`,
            };
          }
          const r = applyUnrentFarm(this.state, false, now);
          if (!r.ok) return { text: r.reason ?? '退租没成功。' };
          if (generation !== this.stateGeneration) return cleared();
          this.saveDeliveredState();
          this.broadcastLife(now);
          return { text: '已经退掉了城郊菜地租约，往后不再扣菜地月租。' };
        }

        if (['plant', 'water', 'fertilize', 'harvest'].includes(action)) {
          const buffs = this.currentTownBuffs();
          const result = beginFarmChore(this.state, 'farm', action, now, {
            qty: Number(args?.qty) || 1,
            targetId: String(args?.plot_id ?? '').trim(),
            item: String((action === 'plant' ? args?.seed : args?.fertilizer) ?? '').trim(),
            growMult: Number(buffs.crop_grow_mult) || 1,
            yieldBonus: Number(buffs.crop_yield_bonus) || 0,
            wakeHm: this.state.asleepUntil ? fmtHm(this.state.asleepUntil, j) : undefined,
          });
          if (result.ok) {
            this.saveDeliveredState();
            this.broadcastLife(now);
          }
          return { text: result.text };
        }

        return { text: `不认识操作「${action}」，可用 status / plant / water / fertilize / harvest / rent / unrent / hire / post_errand / unhire / accept_errand。` };
      },
    };
  }

  private toolRanch(): ToolDef {
    return {
      name: 'life_ranch',
      description: '打理牧场（放养/喂食/精料/收蛋奶/起塘出栏/诊治/雇帮手/代管/行商清仓）；空参查 20 类动物与精料。',
      parameters: {
        type: 'object',
        additionalProperties: false,
        properties: {
          action: {
            type: 'string',
            enum: ['status', 'list', 'buy', 'feed', 'special_feed', 'collect', 'harvest', 'rent', 'unrent', 'hire', 'post_errand', 'unhire', 'accept_errand', 'treat', 'sell_npc'],
            description: '操作（默认status；treat看病；sell_npc行商清仓）。',
          },
          animal: {
            type: 'string',
            description: 'buy动物或sell_npc原料id/名。',
          },
          feed_kind: {
            type: 'string',
            description: 'special_feed精料id。',
          },
          pen_id: {
            type: 'string',
            description: '可选栏位id（出栏禽畜必填）。',
          },
          helper_mode: {
            type: 'string',
            enum: ['care', 'full'],
            description: '帮手档位care/full。',
          },
          prefer_neighbor: {
            type: 'boolean',
            description: '优先发邻里代管(默认true)。',
          },
          errand_id: {
            type: 'string',
            description: '代管委托编号。',
          },
          plan: {
            type: 'string',
            description: 'rent/unrent档位：monthly/annual_monthly/public_slot。',
          },
          qty: {
            type: 'number',
            description: 'sell_npc清仓份数。',
          },
        },
      },
      tags: ['write'],
      handler: async (args: any) => {
        const now = this.now();
        await this.settleBeforeTool(now);
        const generation = this.stateGeneration;
        const cleared = () => ({ text: '生活档案刚刚被清理，这次农牧场操作已停止。' });
        const action = String(args?.action ?? 'status').trim() || 'status';
        const j = readJourney(this.opts.dataDir, now);
        this.journey = j;

        if (action === 'accept_errand') {
          return this.handleAcceptErrandAction(String(args?.errand_id ?? '').trim(), now, generation);
        }

        if (action === 'status' || action === 'list') {
          const s = snapshot(this.state, now, undefined, undefined, { strictHome: this.isStrictlyAtHome(readJourney(this.opts.dataDir, now)) });
          const rn = s.ranch;
          const capLine = `养殖栏位：鸡舍 ${rn.usedSlots.chicken}/${rn.totalSlots.chicken}、牛棚 ${rn.usedSlots.cow}/${rn.totalSlots.cow}、鱼塘 ${rn.usedSlots.fish}/${rn.totalSlots.fish}`
            + (rn.leased ? `（已租城郊农牧场，月租 ${rn.leasedMonthly} 元）` : `（尚未签约城郊农牧场；签约需 ${RANCH_SIGNUP_FEE} 元 + 月租 ${RANCH_MONTHLY_RENT} 元）`);
          const penLines = rn.pens.length
            ? rn.pens.map((p) => {
              const colStr = p.collectableQty > 0 ? ` · 【可收 ${p.collectProductName}×${p.collectableQty}】` : '';
              const matStr = p.mature ? `【已育成可收获 ${p.harvestProductName}×${p.harvestYield}】` : `育成还差 ${p.daysLeft} 天`;
              return `- ${p.name}[${ANIMAL_GROUP_LABEL[p.group]}](id:${p.id})：${matStr}${colStr} · 照料 ${p.feedCount} 次${p.fedToday ? '[今日已喂]' : ''}`;
            }).join('\n')
            : '栏位眼下都空着。';
          const catalogLine = `可养品类：${ANIMALS.map((a) => `${a.name}(${a.price}元/饲料${a.feedCost}元)`).join('；')}。`;
          const spFeedLine = `特种精料：${FEED_CATALOG.map((fd) => `${fd.name}(${fd.price}元)`).join('、')}。`;
          const helperLine = this.helperStatusLine(now);
          return { text: `${capLine}\n${penLines}\n${helperLine}\n${spFeedLine}\n${catalogLine}` };
        }

        if (isBusy(this.state, now)) {
          return {
            text: busyRefusal(this.state, now, '打理农牧场', {
              wakeHm: this.state.asleepUntil ? fmtHm(this.state.asleepUntil, j) : undefined,
            }),
          };
        }

        if (action === 'hire') {
          const prefArg = typeof args?.prefer_neighbor === 'boolean' ? args.prefer_neighbor : undefined;
          const r = await this.runHireAction(String(args?.helper_mode ?? 'care'), prefArg, now, generation, { ledgerPrefix: 'ranch-hire' });
          if (r.cleared) return cleared();
          if (!r.ok) return { text: r.message };
          return { text: `${r.message}（手上剩 ${Math.round(r.cash)} 元）` };
        }

        if (action === 'post_errand') {
          const mode: Exclude<HelperMode, 'off'> = String(args?.helper_mode ?? '').trim().toLowerCase() === 'full' ? 'full' : 'care';
          const er = await this.postNeighborFarmErrand(now, mode, generation);
          if (generation !== this.stateGeneration) return cleared();
          if (!er.ok) return { text: er.reason ?? '没挂上邻里代管委托。' };
          return {
            text: `已在鱼市街挂出邻里代管委托「${er.itemLabel}」（委托 id:${er.stallId}），预扣工钱 ${er.wage} 元，等待街坊真鱼接单（按动植物数量忙活约 ${er.minutes} 分钟；${NEIGHBOR_ERRAND_TTL_HOURS} 小时无人接单自动原路退回）。手上剩 ${Math.round(this.state.money.cash)} 元。`,
          };
        }

        if (action === 'unhire') {
          const staffRole = String(args?.staff_role ?? args?.role ?? '').trim().toLowerCase();
          if (staffRole === 'estate_hand' || staffRole === 'trip_caretaker') {
            const dr = applyDismissDlcStaff(this.state, staffRole, now);
            if (!dr.ok) return { text: dr.reason ?? '当前未签约该项庄园雇员/临托服务。' };
            if (generation !== this.stateGeneration) return cleared();
            this.saveDeliveredState();
            this.broadcastLife(now);
            return { text: `已解约「${staffRole === 'estate_hand' ? '庄园半月后付雇员' : '出游短期临托'}」，后续不再扣对应费用。` };
          }
          const r = applyUnhireHelper(this.state, now);
          if (!r.ok) {
            const activeDlcStaff = this.state.dlcEstate?.staffContracts?.filter((s) => s.status === 'active' || s.status === 'hibernating') ?? [];
            if (activeDlcStaff.length > 0) {
              return { text: `${r.reason ?? '眼下没雇日常帮手。'}（提示：如需解约一期庄园服务 ${activeDlcStaff.map((s) => s.role).join('/')}，请传入 staff_role）` };
            }
            return { text: r.reason ?? '眼下没雇帮手。' };
          }
          if (generation !== this.stateGeneration) return cleared();
          this.saveDeliveredState();
          this.broadcastLife(now);
          return { text: `${this.state.farmHelper.lastSummary} 往后不再扣自动照料工钱。` };
        }

        if (action === 'sell_npc') {
          if (this.inJourneyTrip(j)) {
            return { text: `这会儿人在${j.cityName || '外面'}旅行，没法回集市找行商清仓家里的农牧原料。` };
          }
          const sickR = sickRefusal(this.state, now, '去找行商清仓', false);
          if (sickR) return { text: sickR };
          const itemQ = String(args?.animal ?? args?.pen_id ?? '').trim();
          const qty = Math.max(1, Math.floor(Number(args?.qty) || 1));
          const r = applySellPantryToNpc(this.state, itemQ, qty, now);
          if (!r.ok) return { text: r.reason ?? '行商暂未收下这批农牧原料。' };
          if (generation !== this.stateGeneration) return cleared();
          appendLedgerV2(this.opts.dataDir, {
            id: `npc-ranch-raw-${now.getTime().toString(36)}`,
            ts: now.toISOString(),
            kind: 'income',
            amount: r.totalRevenue,
            source: 'npc_raw_buyback',
            payee: '集市行商',
            note: `农牧原料保底清仓：${r.itemName}×${r.soldQty}（¥${r.unitPrice}/份）`,
            account: 'own',
            ownDelta: r.totalRevenue,
            allowanceDelta: 0,
            ownAfter: this.state.money.ownCash,
            allowanceAfter: this.state.money.allowanceCash,
            category: 'farm_ranch',
            purpose: 'npc_raw_buyback',
          });
          this.saveDeliveredState();
          this.broadcastLife(now);
          return {
            text: `向集市行商清仓了「${r.itemName}」×${r.soldQty}（按保底折价 ¥${r.unitPrice}/份，入账自有资金 ¥${r.totalRevenue}；今日行商额度已用 ${r.quota.usedItems}/${r.quota.maxItems} 份、${r.quota.usedTrades}/${r.quota.maxTrades} 笔、¥${r.quota.usedRevenue}/${r.quota.maxRevenue}）。手上剩 ${Math.round(r.cash)} 元。`,
          };
        }

        if ((action === 'buy' || action === 'feed' || action === 'special_feed' || action === 'collect' || action === 'harvest' || action === 'treat') && this.inJourneyTrip(j)) {
          return { text: `这会儿人在${j.cityName || '外面'}旅行，没法回家照料或诊治牧场动物，等回家再处理吧。` };
        }

        if (action === 'rent') {
          const plan = String(args?.plan ?? '').trim().toLowerCase();
          if (plan === 'annual_monthly' || plan === 'public_slot') {
            const r = applyDlcLease(this.state, 'ranch', plan, now);
            if (!r.ok) return { text: r.reason ?? '没签成该牧场档位。' };
            if (generation !== this.stateGeneration) return cleared();
            appendLedgerV2(this.opts.dataDir, {
              id: `ranch-dlc-${now.getTime().toString(36)}`,
              ts: now.toISOString(),
              kind: 'expense',
              amount: r.depositPaid,
              source: 'life_ranch',
              payee: r.lease?.name ?? '农牧场租约',
              note: `签约${r.lease?.name ?? plan}（押金 ¥${r.depositPaid}，月租 ¥${r.monthlyRent}）`,
              account: 'own',
              ownDelta: -r.depositPaid,
              allowanceDelta: 0,
              category: 'farm_ranch',
              purpose: 'lease_deposit',
            });
            this.saveDeliveredState();
            this.broadcastLife(now);
            return {
              text: `已签下「${r.lease?.name}」（押金 ¥${r.depositPaid}，月租 ¥${r.monthlyRent}），手上剩 ${Math.round(r.cash)} 元。`,
            };
          }
          const r = applyRentRanch(this.state, now);
          if (!r.ok) return { text: r.reason ?? '没签成城郊农牧场。' };
          if (generation !== this.stateGeneration) return cleared();
          appendLedger(this.opts.dataDir, {
            id: `ranch-rent-${now.getTime().toString(36)}`,
            ts: now.toISOString(),
            kind: 'expense',
            amount: r.paid,
            source: 'life_ranch',
            payee: '城郊农牧场',
            note: `签约城郊农牧场（+${RANCH_LEASE_SLOTS.chicken}禽/+${RANCH_LEASE_SLOTS.cow}畜/+${RANCH_LEASE_SLOTS.fish}鱼）`,
          });
          this.saveDeliveredState();
          this.broadcastLife(now);
          return { text: `签下城郊农牧场了！禽舍、畜棚、鱼塘各多出 ${RANCH_LEASE_SLOTS.chicken} 个栏位（签约费 ${r.paid} 元，往后按天扣月租 ${RANCH_MONTHLY_RENT} 元），手上剩 ${Math.round(r.cash)} 元。` };
        }

        if (action === 'unrent') {
          const plan = String(args?.plan ?? '').trim().toLowerCase();
          const hasPublic = Boolean(getManagedDlcLease(this.state, PUBLIC_RANCH_SLOT_ID));
          const hasAnnual = Boolean(getManagedDlcLease(this.state, 'ranch_annual'));
          if (plan === 'public_slot' || (plan !== 'annual_monthly' && hasPublic && !this.state.ranch.leased)) {
            const r = applyDlcUnlease(this.state, 'ranch', 'public_slot', now);
            if (!r.ok) return { text: r.reason ?? '退掉公共认养位没成功。' };
            if (generation !== this.stateGeneration) return cleared();
            if (r.refundedDeposit > 0) {
              appendLedgerV2(this.opts.dataDir, {
                id: `ranch-pub-refund-${now.getTime().toString(36)}`,
                ts: now.toISOString(),
                kind: 'income',
                amount: r.refundedDeposit,
                source: 'life_ranch',
                payee: '公共牧场押金退还',
                note: '公共牧场 1 号位到期退租退还押金',
                account: 'own',
                ownDelta: r.refundedDeposit,
                allowanceDelta: 0,
                category: 'farm_ranch',
                purpose: 'lease_deposit_refund',
              });
            }
            this.saveDeliveredState();
            this.broadcastLife(now);
            return { text: r.refundedDeposit > 0 ? `已退公共牧场认养位，退还押金 ¥${r.refundedDeposit}。` : `已提前退掉公共牧场认养位（扣除押金 ¥${r.forfeitedDeposit}）。` };
          }
          if (plan === 'annual_monthly' || hasAnnual) {
            const r = applyDlcUnlease(this.state, 'ranch', 'annual_monthly', now);
            if (!r.ok) return { text: r.reason ?? '退租没成功。' };
            if (generation !== this.stateGeneration) return cleared();
            if (r.refundedDeposit > 0) {
              appendLedgerV2(this.opts.dataDir, {
                id: `ranch-ann-refund-${now.getTime().toString(36)}`,
                ts: now.toISOString(),
                kind: 'income',
                amount: r.refundedDeposit,
                source: 'life_ranch',
                payee: '城郊农牧场押金退还',
                note: '农牧场年约到期退租退还押金',
                account: 'own',
                ownDelta: r.refundedDeposit,
                allowanceDelta: 0,
                category: 'farm_ranch',
                purpose: 'lease_deposit_refund',
              });
            }
            this.saveDeliveredState();
            this.broadcastLife(now);
            return { text: r.refundedDeposit > 0 ? `已退掉农牧场年约，退还押金 ¥${r.refundedDeposit}。` : `已提前退掉农牧场年约（扣除押金 ¥${r.forfeitedDeposit}）。` };
          }
          const r = applyUnrentRanch(this.state, false, now);
          if (!r.ok) return { text: r.reason ?? '退租没成功。' };
          if (generation !== this.stateGeneration) return cleared();
          this.saveDeliveredState();
          this.broadcastLife(now);
          return { text: '已经退掉了城郊农牧场租约，往后不再扣农牧场月租。' };
        }

        if (['buy', 'feed', 'special_feed', 'collect', 'harvest'].includes(action)) {
          const buffs = this.currentTownBuffs();
          const result = beginFarmChore(this.state, 'ranch', action, now, {
            qty: Number(args?.qty) || 1,
            targetId: String(args?.pen_id ?? '').trim(),
            item: String((action === 'buy' ? args?.animal : args?.feed_kind) ?? '').trim(),
            yieldBonus: Number(buffs.ranch_yield_bonus) || 0,
            fishYieldBonus: Number(buffs.fish_yield_bonus) || 0,
            wakeHm: this.state.asleepUntil ? fmtHm(this.state.asleepUntil, j) : undefined,
          });
          if (result.ok) {
            this.saveDeliveredState();
            this.broadcastLife(now);
          }
          return { text: result.text };
        }

        if (action === 'treat') {
          const r = applyTreatAnimal(this.state, String(args?.pen_id ?? '').trim(), now);
          if (!r.ok) return { text: r.reason ?? '没看成兽医。' };
          if (generation !== this.stateGeneration) return cleared();
          if (r.paid > 0) {
            appendLedgerV2(this.opts.dataDir, {
              id: `ranch-treat-${now.getTime().toString(36)}`,
              ts: now.toISOString(),
              kind: 'expense',
              amount: r.paid,
              source: 'life_ranch',
              payee: '畜牧诊所',
              note: `照料诊治「${r.pen?.name ?? ''}」`,
              account: 'own',
              ownDelta: -r.paid,
              allowanceDelta: 0,
              category: 'farm_ranch',
              purpose: 'animal_clinic',
            });
          }
          this.saveDeliveredState();
          this.broadcastLife(now);
          return {
            text: `带「${r.pen?.name}」看过温和轻诊了（花自有资金 ¥${r.paid}），精神立刻好转并获得 7 天免疫保护！手上剩 ${Math.round(r.cash)} 元。`,
          };
        }

        return { text: `不认识操作「${action}」，可用 status / buy / feed / special_feed / collect / harvest / rent / unrent / hire / post_errand / unhire / accept_errand。` };
      },
    };
  }

  private maybePhotoCookedDish(name: string, quality: string | undefined, now: Date): void {
    if (quality !== '精品' && quality !== '臻品') return;
    this.maybeAutoLifePhoto({
      title: `${quality}「${name}」`, subject: 'meal',
      direction: `warm kitchen table closeup with freshly plated dish "${name}" steaming gently`,
      activity: `下厨做好了${name}`, props: name, now,
    });
  }

  private toolCook(): ToolDef {
    return {
      name: 'life_cook',
      description: '下厨(cook)/热吃菜(eat_dish)/重配(meal_allocate)/工坊(workbench)/11菜系(browse)/专精/自创；空参查菜单。',
      parameters: {
        type: 'object',
        additionalProperties: false,
        properties: {
          action: {
            type: 'string',
            enum: ['menu', 'cook', 'meal_allocate', 'eat_dish', 'workbench', 'browse', 'specialize', 'save_custom'],
            description: '操作类型(默认menu)。',
          },
          mealAllocation: {
            type: 'object',
            description: 'cook(eat)/eat_dish 可选配点。',
            additionalProperties: { type: 'integer' },
          },
          allocations: {
            type: 'object',
            description: 'meal_allocate 重配点（限1次不续时）。',
            additionalProperties: { type: 'integer' },
          },
          recipe: {
            type: 'string',
            description: '配方id/名或新辅修菜系。',
          },
          mode: {
            type: 'string',
            enum: ['eat', 'store', 'use', 'primary', 'secondary', 'respec'],
            description: '模式(eat/store/use或专精槽位)。',
          },
          ingredientChoices: {
            type: 'object',
            additionalProperties: { type: 'string' },
            description: '多选一选料：键=槽label/下标/候选id，值=id/名[:品质]。',
          },
          dish: {
            type: 'string',
            description: 'eat_dish成品菜名或id。',
          },
          category: {
            type: 'string',
            description: '菜系id或名(browse/specialize)。',
          },
          custom: {
            type: 'object',
            description: 'save_custom 自创菜谱或工坊配方参数对象。',
            additionalProperties: true,
          },
        },
      },
      tags: ['write'],
      handler: async (args: any) => {
        const now = this.now();
        await this.settleBeforeTool(now);
        const generation = this.stateGeneration;
        const cleared = () => ({ text: '生活档案刚刚被清理，这次下厨操作已停止。' });
        const action = String(args?.action ?? 'menu').trim() || 'menu';
        if (action === 'save_custom') {
          const payload = args?.custom && typeof args.custom === 'object' ? args.custom : args;
          return this.toolCustomRecipeSave().handler(payload);
        }
        const cookWsCat = this.getWorkshopCatalog();
        const merged = getMergedRecipes(RECIPES, WORKBENCH_RECIPES, cookWsCat);
        const activeDishes = getActiveRecipePool(this.state, merged.dishes);
        const _readIngredientChoices = (raw: unknown): Record<string, string> | undefined => {
          if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return undefined;
          const out: Record<string, string> = {};
          for (const [k, v] of Object.entries(raw as Record<string, unknown>)) {
            if (typeof v === 'string' && v.trim()) out[String(k).trim()] = v.trim();
          }
          return Object.keys(out).length ? out : undefined;
        };
        const _pantryQualityText = (): string => (this.state.pantry.length
          ? this.state.pantry.map((p) => `${p.name}${p.quality ? `[${p.qualityLabel ?? OUTPUT_QUALITY_META[p.quality].label}]` : '[旧无品质]'}×${p.qty}`).join('、')
          : '空着');
        const _pantryQualitySummary = (): string => {
          if (!this.state.pantry.length) return '储物篮分品质余量：空着。';
          return `储物篮分品质余量：${_pantryQualityText()}。`;
        };
        const _multiCandidateText = (list: readonly RecipeDef[]): string => {
          const seen = new Set<string>();
          const parts: string[] = [];
          for (const rc of list) {
            for (const req of rc.ingredients) {
              if (req.anyOf.length <= 1) continue;
              const key = req.anyOf.join('|');
              if (seen.has(key)) continue;
              seen.add(key);
              const stocks = req.anyOf.map((id) => {
                const hits = this.state.pantry.filter((p) => p.qty > 0 && (p.itemId || inferIngredientId(p.name).itemId).toLowerCase() === id.toLowerCase());
                const label = hits[0]?.name ?? id;
                return `${label}×${hits.reduce((s, p) => s + p.qty, 0)}`;
              });
              parts.push(`${req.label}(${stocks.join('、')})`);
            }
          }
          return parts.length ? `多选一候选库存：${parts.join('；')}。` : '';
        };
        const _ingredientChoices = _readIngredientChoices(args?.ingredientChoices);

        if (action === 'meal_allocate') {
          const allocRaw = args?.allocations ?? args?.mealAllocation;
          const res = applyMealAllocate(this.state, allocRaw, now);
          if (!res.ok) return { text: res.reason ?? '重配膳食配点没成功。' };
          if (generation !== this.stateGeneration) return cleared();
          this.saveDeliveredState();
          this.broadcastLife(now);
          const leftH = res.activeMealBuff
            ? Math.max(0.1, Math.round(((res.activeMealBuff.expiresAtMs - now.getTime()) / 3_600_000) * 10) / 10)
            : 0;
          return {
            text: `已重配本餐膳食配点（每餐限 1 次，余时 ${leftH}h 不变）：${res.mainMealBuffSummary ?? ''}。${res.effectiveText ?? ''}${res.overflowNote ? `\n${res.overflowNote}` : ''}`,
          };
        }

        if (action === 'browse') {
          const catQ = String(args?.category ?? '').trim();
          if (!catQ) {
            return { text: buildCuisineBrowseIndex(this.state, activeDishes) };
          }
          const sum = buildCuisineCategorySummary(this.state, catQ, activeDishes);
          return { text: sum.text };
        }

        if (action === 'specialize') {
          const specMode = String(args?.mode ?? 'primary').trim().toLowerCase();
          if (specMode === 'respec') {
            const catRaw = String(args?.category ?? '').trim();
            const parts = catRaw.split(/[,，/\s]+/).filter(Boolean);
            const priQ = parts[0] ?? catRaw;
            const secQ = String(args?.recipe ?? parts[1] ?? '').trim();
            const rr = applyRespecCuisine(this.state, priQ, secQ, now);
            if (!rr.ok) return { text: rr.reason ?? '转行切换菜系没成功。' };
            if (generation !== this.stateGeneration) return cleared();
            appendLedgerV2(this.opts.dataDir, {
              id: `cook-respec-${now.getTime().toString(36)}`,
              ts: now.toISOString(),
              kind: 'expense',
              amount: rr.paid,
              source: 'life_cook',
              payee: '厨艺研修院',
              note: `菜系转行券：主修${rr.primary?.name}/辅修${rr.secondary?.name}`,
              account: 'own',
              ownDelta: -rr.paid,
              allowanceDelta: 0,
              category: 'gear_cert_course',
              purpose: 'cuisine_respec',
            });
            this.saveDeliveredState();
            this.broadcastLife(now);
            return {
              text: `用转行券重定了菜系专精（-¥${rr.paid}，原有菜系熟练度全部保留）：主修「${rr.primary?.name}」· 辅修「${rr.secondary?.name}」（7 天内不再二次转行）。`,
            };
          }
          const slot: 'primary' | 'secondary' = specMode === 'secondary' ? 'secondary' : 'primary';
          const cQ = String(args?.category ?? args?.recipe ?? '').trim();
          const sr = applySelectCuisine(this.state, slot, cQ, now);
          if (!sr.ok) return { text: sr.reason ?? '设置菜系专精没成功。' };
          if (generation !== this.stateGeneration) return cleared();
          this.saveDeliveredState();
          this.broadcastLife(now);
          return {
            text: `已将「${sr.cuisine?.name}」设为${slot === 'primary' ? '主修' : '辅修'}菜系（${sr.cuisine?.specialtyNote}）。`,
          };
        }

        if (action === 'menu') {
          const evals = evaluateAllRecipes(this.state, activeDishes);
          const ready = evals.filter((e) => e.canCook);
          const lockedReady = evals.filter((e) => !e.unlocked && e.missingLabels.length === 0);
          const wbReady = evaluateAllWorkbenchRecipes(this.state, merged.workbenches).filter((w) => w.canCraft);
          const panTxt = _pantryQualityText();
          const dishTxt = (this.state.cookedDishes ?? []).length
            ? (this.state.cookedDishes ?? []).map((d) => `${d.name}×${d.qty}`).join('、')
            : '暂无';
          const tierLabel = (t: string) => (t === 'feast' ? '宴席硬菜·大餐抚平坏心情' : t === 'chef' ? '厨师招牌·热菜安抚坏心情' : '家常主菜');
          const readyStr = ready.length
            ? ready.map((e) => `${e.recipe.name}[${tierLabel(e.recipe.tier)}](回饱腹+${e.recipe.foodGain}/油盐${e.recipe.fuelCost}元/建议摊价${this.marketPriceText(e.recipe.suggestedPrice)})`).join('；')
            : '眼下没有材料齐整的菜';
          const wbStr = wbReady.length
            ? `\n七大工坊此刻可制（action="workbench"）：${wbReady.map((w) => `${w.recipe.name}(${w.recipe.stationLabel}/摊价参考${this.marketPriceText(w.recipe.suggestedPrice)})`).join('；')}。`
            : '';
          const lackPreview = evals
            .filter((e) => e.unlocked && e.missingLabels.length > 0)
            .slice(0, 6)
            .map((e) => `${e.recipe.name}(缺${e.missingLabels.join('、')})`)
            .join('；');
          const candStr = _multiCandidateText(activeDishes);
          return {
            text: `储物篮原料：${panTxt}。\n` + (candStr ? `${candStr}\n` : '')
              + `成品菜格：${dishTxt}（正餐主菜占独立第 5 槽可与饮品叠加；宴席大餐还可大幅回复坏心情并驱散负面情绪）。\n现在能开火做（共 ${evals.length} 道）：${readyStr}。`
              + (lockedReady.length ? `\n材料齐但缺厨师资质：${lockedReady.map((e) => `${e.recipe.name}(${e.lockReason})`).join('、')}。` : '')
              + wbStr
              + (lackPreview ? `\n已解锁但缺料示例：${lackPreview}。` : ''),
          };
        }

        const j = readJourney(this.opts.dataDir, now);
        this.journey = j;
        if (action === 'workbench' && this.inJourneyTrip(j)) {
          return { text: `这会儿人在${j.cityName || '外面'}旅行，严禁在旅途中动用家里七大实体工作台；如果行囊带着提前做好的便携成品，可以用 life_item_use 随身自用或赏玩。` };
        }
        if (this.inJourneyTrip(j) && !isCampervanJourney(j)) {
          return { text: `这会儿人在${j.cityName || '外面'}旅行，没法用家里灶台开火做菜（房车在途可做便携餐或回家后再做吧）。` };
        }

        if (action === 'workbench') {
          const wbPick = String(args?.recipe ?? '').trim();
          if (!wbPick) {
            const evals = evaluateAllWorkbenchRecipes(this.state, merged.workbenches);
            const ready = evals.filter((e) => e.canCraft);
            const other = evals.filter((e) => !e.canCraft).slice(0, 8);
            const wbCandStr = _multiCandidateText(merged.workbenches as unknown as RecipeDef[]);
            return {
              text: `七大职业工坊配方（含工坊扩展共 ${merged.workbenches.length} 项）：`
                + (ready.length ? `眼下可作 ${ready.map((e) => `${e.recipe.name}[${e.recipe.stationLabel}]`).join('、')}。` : '眼下缺料或资质，暂无可立刻开做的。')
                + (other.length ? `\n示例与缺项：${other.map((e) => `${e.recipe.name}(${!e.unlocked ? e.lockReason : `缺${e.missingLabels.join('、')}`})`).join('；')}。` : '')
                + `\n${_pantryQualitySummary()}` + (wbCandStr ? `\n${wbCandStr}` : ''),
            };
          }
          const buffs = this.currentTownBuffs();
          const wbDef = findWorkbenchRecipe(wbPick, merged.workbenches);
          const wbMode: 'store' | 'use' = (args?.mode === 'use' || args?.mode === 'eat')
            ? 'use'
            : (args?.mode === 'store' ? 'store' : (wbDef?.selfUse?.farmBoost ? 'use' : 'store'));
          const wr = applyWorkbenchCraft(this.state, wbPick, wbMode, now, {
            craftMoodBonus: Number(buffs.craft_mood_bonus) || 0,
            luckBonus: Number(buffs.quality_luck_bonus) || 0,
            customWorkbench: merged.workbenches,
            extraFurniture: cookWsCat.furniture,
            ingredientChoices: _ingredientChoices,
            strictHome: this.isStrictlyAtHome(j),
          });
          if (!wr.ok) return { text: wr.reason ?? '这次工作台制作没做成。' };
          if (generation !== this.stateGeneration) return cleared();
          if (wr.paid > 0) {
            appendLedger(this.opts.dataDir, {
              id: `wb-${wr.recipe?.id ?? 'craft'}-${now.getTime().toString(36)}`,
              ts: now.toISOString(),
              kind: 'expense',
              amount: wr.paid,
              source: 'life_workbench',
              payee: '工作台耗材',
              note: `工作台制作：${wr.recipe?.name ?? wbPick}`,
            });
          }
          this.saveDeliveredState();
          this.broadcastLife(now);
          if (wr.mode === 'store') {
            return {
              text: `「${wr.recipe?.stationLabel}」的「${wr.recipe?.name}」正在制作中，预计 ${fmtHm(this.state.activity?.until, j)} 完工后入仓，做好前无法上架小店或摆摊。`
                + `预计耗时 ${wr.minutes} 分钟，辅料 ${wr.paid} 元，精力剩 ${Math.round(this.state.vitals.energy)}，现金剩 ${Math.round(wr.cash)} 元。未满 5 分钟撤回可退还原料和垫资。`,
            };
          }
          return {
            text: `在「${wr.recipe?.stationLabel}」做出了【${wr.qualityLabel}】「${wr.recipe?.name}」（辅料 ${wr.paid} 元，精力剩 ${Math.round(this.state.vitals.energy)}，现金剩 ${Math.round(wr.cash)} 元），${wr.effectText}。这 ${wr.minutes} 分钟里腾不出手来。`,
          };
        }

        if (action === 'cook') {
          const mode = args?.mode === 'store' ? 'store' : 'eat';
          const buffs = this.currentTownBuffs();
          const r = applyCookRecipe(this.state, String(args?.recipe ?? '').trim(), mode, now, {
            noodleBonus: Number(buffs.noodle_craft_bonus) || 0,
            foodMoodBonus: Number(buffs.food_mood_bonus) || 0,
            craftMoodBonus: Number(buffs.craft_mood_bonus) || 0,
            luckBonus: Number(buffs.quality_luck_bonus) || 0,
            customRecipes: activeDishes,
            extraFurniture: cookWsCat.furniture,
            ingredientChoices: _ingredientChoices,
            strictHome: this.isStrictlyAtHome(j),
            mealAllocation: args?.mealAllocation,
          });
          if (!r.ok) return { text: r.reason ?? '这次没做成这道菜。' };
          if (generation !== this.stateGeneration) return cleared();
          if (r.paid > 0) {
            appendLedger(this.opts.dataDir, {
              id: `cook-store-${now.getTime().toString(36)}`,
              ts: now.toISOString(),
              kind: 'expense',
              amount: r.paid,
              source: 'life_cook',
              payee: '油盐炭火',
              note: `开火备菜：${r.recipe?.name ?? ''}`,
            });
          }
          this.saveDeliveredState();
          this.broadcastLife(now);
          if (mode === 'store') {
            return {
              text: `${r.dishQty} 份「${r.recipe?.name}」正在制作中，预计 ${fmtHm(this.state.activity?.until, j)} 完工后入仓，做好前无法上架小店或摆摊。`
                + `预计耗时 ${r.minutes} 分钟，油盐炭火 ${r.paid} 元，现金剩 ${Math.round(r.cash)} 元。未满 5 分钟撤回可退还原料和垫资。`,
            };
          }
          this.maybePhotoCookedDish(r.recipe?.name ?? '家常菜', r.qualityLabel, now);
          return {
            text: `起锅用${r.usedSources.join('、')}做【${r.qualityLabel ?? '普通'}】「${r.recipe?.name}」了，预计 ${r.recipe?.minutes} 分钟出锅开吃（回饱腹 +${r.foodGain ?? r.recipe?.foodGain}、娱乐 +${r.funGain ?? r.recipe?.funGain}`
              + (r.mainMealBuffSummary ? `；${r.mainMealBuffSummary}` : '')
              + (r.moodHealNote ? `；${r.moodHealNote}` : '')
              + '）。'
              + (r.mealOverflowNote ? `\n${r.mealOverflowNote}` : '')
              + (r.healingBounceNote ? `\n（${r.healingBounceNote}）` : ''),
          };
        }

        if (action === 'eat_dish') {
          const r = applyEatCookedDish(this.state, String(args?.dish ?? '').trim(), now, {
            foodMoodBonus: Number(this.currentTownBuffs().food_mood_bonus) || 0,
            mealAllocation: args?.mealAllocation,
          });
          if (!r.ok) return { text: r.reason ?? '没热成成品菜。' };
          if (generation !== this.stateGeneration) return cleared();
          this.saveDeliveredState();
          this.broadcastLife(now);
          return {
            text: `把成品菜格里的「${r.dishName}」热好端上桌了，大约 ${r.minutes} 分钟吃完，省时又管饱`
              + (r.mainMealBuffSummary ? `（${r.mainMealBuffSummary}` : '')
              + (r.moodHealNote ? `${r.mainMealBuffSummary ? '；' : '（'}${r.moodHealNote}` : '')
              + ((r.mainMealBuffSummary || r.moodHealNote) ? '）' : '')
              + '。'
              + (r.mealOverflowNote ? `\n${r.mealOverflowNote}` : '')
              + (r.healingBounceNote ? `\n（${r.healingBounceNote}）` : ''),
          };
        }

        return { text: `不认识操作「${action}」，可用 menu / cook / eat_dish。` };
      },
    };
  }

  private toolLoan(): ToolDef {
    return {
      name: 'life_loan',
      description: '向信用社查授信额度、在贷与三档利率（status），或办理借款（borrow）/还款（repay）。',
      parameters: {
        type: 'object',
        additionalProperties: false,
        required: ['action'],
        properties: {
          action: {
            type: 'string',
            enum: ['status', 'borrow', 'repay'],
            description: 'status(查额度与档位)/borrow/repay。',
          },
          amount: {
            type: 'integer',
            description: '整数金额（repay 省略则全额还清）。',
          },
          term_days: {
            type: 'integer',
            enum: [7, 14, 30],
            description: 'borrow 期限（7/14/30 天，默认 7）。',
          },
          purpose: {
            type: 'string',
            description: '借款用途简述。',
          },
          loan_id: {
            type: 'string',
            description: 'repay 可选指定借款 id。',
          },
        },
      },
      tags: ['write'],
      handler: async (args: any) => {
        const now = this.now();
        await this.settleBeforeTool(now);
        const action = String(args?.action ?? 'status').trim() || 'status';

        if (action === 'status') {
          const s = loanSummary(this.state, now);
          const prodTxt = LOAN_PRODUCTS.map((p) => `${p.name}(${p.termDays}天·日息${(p.ratePerDay * 100).toFixed(2)}%)`).join('、');
          if (!s.active.length) {
            return {
              text: `当前手上现金 ${Math.round(this.state.money.cash)} 元，名下没有未还借款。`
                + `芦花塘信用社当前授信上限 ${s.creditLimit} 元（硬顶 ${s.hardCap} 元），可用额度 ${s.availableCredit} 元。`
                + `\n可选档位：${prodTxt}。`,
            };
          }
          const lines = s.active.map((l) => (
            `[${l.status === 'overdue' ? '已逾期' : '计息中'}] ${l.id} · ${l.productName}（${l.purpose || '周转'}）：`
            + `待还 ${l.remainingTotal} 元（本 ${l.remainingPrincipal} + 息 ${l.remainingInterest}），到期日 ${l.dueDay}`
          ));
          return {
            text: `芦花塘信用社明细（授信 ${s.creditLimit} 元 / 可用 ${s.availableCredit} 元${s.creditFrozen ? ' · 逾期冻结新借' : ''}，待还合计 ${s.totalDue} 元）：\n`
              + lines.join('\n'),
          };
        }

        if (action === 'borrow') {
          const amount = Number(args?.amount ?? 0);
          const termDays = args?.term_days !== undefined ? Number(args.term_days) : undefined;
          const purpose = String(args?.purpose ?? '').trim();
          const r = applyBorrowLoan(this.state, { amount, termDays, purpose }, now);
          if (!r.ok || !r.loan) return { text: r.reason ?? '这笔借款没批下来。' };

          appendLedger(this.opts.dataDir, {
            id: `loan-in-${r.loan.id}`,
            ts: now.toISOString(),
            kind: 'income',
            amount: r.loan.principal,
            source: 'life_loan_in',
            payee: '芦花塘信用社',
            note: `借入「${r.loan.productName}」${r.loan.termDays}天（${r.loan.purpose}）`,
          });
          this.saveDeliveredState();
          this.broadcastLife(now);
          return {
            text: `向芦花塘信用社借了 ${r.loan.principal} 元「${r.loan.productName}」（编号 ${r.loan.id}，日息 ${(r.loan.ratePerDay * 100).toFixed(2)}%，到期日 ${r.loan.dueDay}，用途：${r.loan.purpose}）。`
              + `手上现在现金 ${Math.round(this.state.money.cash)} 元，剩余可借额度 ${r.availCredit} 元。记得按时挣钱还上。`,
          };
        }

        if (action === 'repay') {
          const loanId = args?.loan_id ? String(args.loan_id).trim() : undefined;
          const amount = args?.amount !== undefined ? Number(args.amount) : undefined;
          const r = applyRepayLoan(this.state, { loanId, amount }, now);
          if (!r.ok) return { text: r.reason ?? '这次没还成。' };

          appendLedger(this.opts.dataDir, {
            id: `loan-repay-${now.getTime().toString(36)}`,
            ts: now.toISOString(),
            kind: 'expense',
            amount: r.paidTotal,
            source: 'life_loan_repay',
            payee: '芦花塘信用社',
            note: `主动还款（本金 ${r.paidPrincipal} + 微息 ${r.paidInterest}）`,
          });
          this.saveDeliveredState();
          this.broadcastLife(now);
          const summaryTxt = r.repaidLoans
            .map((x) => `${x.productName}(还${x.paidTotal}元${x.paidOff ? '·已结清' : `·还剩${x.remaining}元`})`)
            .join('、');
          const dueLeft = activeLoansTotalDue(this.state);
          const shortNote = r.shortByCash > 0
            ? (r.reservedLivingCash
              ? `手头现金不够一次清零，已预留 ${LOAN_RESERVE_CASH} 元生活底钱把多余部分先还上了（如需动用底钱可指定 amount）。`
              : `本次原本计划还 ${r.wantedTotal} 元，按手头现金先还了 ${r.paidTotal} 元。`)
            : '';
          return {
            text: `已向信用社还款 ${r.paidTotal} 元（其中本金 ${r.paidPrincipal} 元、微息 ${r.paidInterest} 元）：${summaryTxt}。`
              + `${r.clearedOverdue ? '逾期状态已解除，信用恢复正常。' : ''}`
              + shortNote
              + `现在手上现金 ${Math.round(this.state.money.cash)} 元，名下还剩待还 ${dueLeft} 元。`,
          };
        }

        return { text: `不认识操作「${action}」，可用 status / borrow / repay。` };
      },
    };
  }

  /* ---------------- 读数拼装 ---------------- */

  private vitalsLine(v: Snapshot['vitals']): string {
    return (Object.keys(VITAL_LABEL) as VitalKey[])
      .map((k) => `${VITAL_LABEL[k]} ${Math.round(v[k])}`)
      .join('　');
  }

  /** 给 `life_status` 的正文。事实，不是结论 —— 该不该吃由她判断。 */
  private statusText(s: Snapshot, j: JourneyView, now: Date): string {
    const parts: string[] = [];

    const at = herNow(j, now);
    const hm = herLocalMoment(j, now);
    const when = `${DAYPART_LABEL[hm.dayPart]}（当前时刻 ${String(hm.hour).padStart(2, '0')}:${String(hm.minute).padStart(2, '0')}）`;
    parts.push(`时间：${when}`);

    /* 旅游已关 / 断更超 30 分钟：明确回退本地常驻住处与本机时钟（单 17 / 项 5）。 */
    if (j.installed && j.staleSec > 1800) {
      const walk = this.state.street ? ` · ${this.state.street}` : '';
      parts.push(`位置：在${this.town.name}${walk}（常驻住处，本机时钟；旅行快照已断更，暂按本地过日子）。`);
    } else if (j.installed) {
      const cruiseNote = isThemeCruiseJourney(j)
        ? `，乘坐「${j.seat || '主题远洋游轮'}」（一价全包，可调 life_act 去顶层泳池 swim、海上剧院 live_show、主题餐厅 feast、下午茶 tea、电玩街区 play）`
        : isRiverCruiseJourney(j)
          ? `，乘坐「${j.seat || '内河游轮'}」（可调 life_act 去江景餐厅 feast、茶廊 tea、甲板晒太阳 sunbathe、演艺厅 live_show 或客舱洗澡 sleep）`
          : isCruiseJourney(j)
            ? `，乘坐「${j.seat || '远洋客轮'}」（船上可调 life_act 吃饭、游泳、看演出、洗澡或休息）`
            : isScenicTrainJourney(j)
              ? `，乘坐「${j.seat || '全景观光专列'}」（可在全景餐车 feast、窗边喝茶 tea、餐吧小酌 drink 或独立包厢睡觉 sleep/wash）`
              : isCampervanJourney(j)
                ? `，开着「${j.seat || '房车自驾'}」（可随时停营地或用车内灶台做饭 cook、露营 glamping、或睡星空卧铺 sleep/nap）`
                : '';
      const effPhase = this.effectiveJourneyPhase(j);
      const phase = effPhase === 'traveling'
        ? `在路上，往${j.toName || '下一站'}去（出发地 ${j.cityName || '不明'}${cruiseNote}）`
        : effPhase === 'staying'
          ? `在${j.cityName || '外地'}`
          : effPhase === 'home'
            ? `在家${j.cityName ? `（${j.cityName}）` : ''}`
            : '位置不明';
      const gap = clockGapHours(j, now);
      const tzMin = journeyTzOffsetMin(j, at);
      const gapBits: string[] = [];
      if (Math.round(tzMin) !== 0) {
        const tzH = Math.round((tzMin / 60) * 100) / 100;
        gapBits.push(`时区差 ${tzH > 0 ? '+' : ''}${tzH} 小时`);
      }
      if (Math.abs(gap) >= 0.2) {
        gapBits.push(`钟比你${gap > 0 ? '快' : '慢'} ${Math.abs(gap).toFixed(1)} 小时`);
      }
      const gapText = gapBits.length ? gapBits.join('，') : '钟跟你一致';
      parts.push(`位置：${phase}　·　${gapText}`);
    } else {
      parts.push('位置：未安装旅行扩展，暂不知所在城市，日子照常过。');
    }

    /*
     * 住哪、靠什么活、多少钱、想攒到什么 —— 这四样是「她是谁」。
     * 少了它们，她说话只剩「我今天有点累」，那不是一个人，是一个状态机。
     */
    const h = s.home;
    const ten = h.tenure === 'own' ? '买下的' : '租的';
    const stay = this.lodgingText(j);
    parts.push(`住：${stay}`);
    /*
     * 住处的减免要写出来（2026-11-17）。
     *
     * 不写的话「越好的房子掉得越慢」只活在代码里 —— 她搬进去之后
     * 感觉不到任何变化，那笔贵出好几倍的房租在她眼里就是白花。
     * 说清「四条慢两成、精力照旧」，她才说得清「这钱值不值」。
     */
    const relief = HOME_TIER_RELIEF[h.tier] ?? 1;
    const reliefText = relief < 1
      ? `，除了精力，其余四条掉得慢 ${Math.round((1 - relief) * 100)}%`
      : '，最便宜那档，四条照原速掉';
    parts.push(`住处：${HOME_TIER_LABEL[h.tier]}（${ten}），每月 ${h.monthly} 元${reliefText}`);
    const workedToday = s.job.lastAt === localDateKey(now);
    parts.push(s.job.what
      ? `做事：${s.job.what}，顶一天 ${s.job.daily} 元，一共出过 ${s.job.days} 天工（${workedToday ? '今天已出过工' : '今天还没出工，可调 life_work 顶一天活'}）`
      : `做事：现在没在做事（${workedToday ? '今天已出过工' : '今天还没出工，可以在本城里顶一天活，见 life_work'}）`);
    if (s.job.certs.length) parts.push(`手上的证：${s.job.certs.join('、')}`);
    /*
     * 见识要单独一行（2026-11-17）。
     *
     * 它是「考证能不能过」的唯一变量，藏在代码里的数字对她等于不存在 ——
     * 不给出来，她只知道「考砸了」，说不出「我还差多少」。
     */
    parts.push(`见识：${s.knowledge}（读书和专业活都能涨见识，够了考下证就能接更体面高薪的活；不学也会退）`);
    if (s.knowledgeSystem) {
      const ksLine = KNOWLEDGE_DOMAINS.map((kd) => `${KNOWLEDGE_DOMAIN_LABEL[kd]}(${kd}) ${s.knowledgeSystem!.allocated[kd] ?? 0}`).join(' / ');
      const unspent = Math.max(0, Math.round(Number(s.knowledgeSystem.unspentPoints ?? 0)));
      parts.push(
        `六大学识（独立于技能熟练度）：${ksLine}；待分配学识点数 ${unspent} 点`
        + (unspent > 0 ? '（可用 life_growth(kind="learn", action="allocate_knowledge", domain="cooking|agri|craft|music|art|general", points=...) 分次分配）' : ''),
      );
    }
    parts.push(`体质：${s.fitness}（跑步锻炼、体力活与旅途步行骑行会涨；体质越高精力恢复越快、也不易疲惫）`);
    const dailyBase = Math.max(15, Math.round(h.monthly / 30) + 15);
    const moneyMood = s.money.cash < dailyBase * 5
      ? '手头偏紧，每天还有房租和吃饭开销'
      : '手头还算宽裕，够挑顿好的犒劳自己或留着出门';
    const giftedTotal = Math.round(s.money.giftedTotal ?? 0);
    const giftPiece = giftedTotal > 0 ? ` / 他给 ${giftedTotal}` : '';
    parts.push(`钱：${formatWalletBrief(s.money)}（自己挣 ${s.money.earned}${giftPiece} / 花出 ${s.money.spent}；${moneyMood}）`);
    const ls = loanSummary(this.state, now);
    if (ls.active.length > 0 || ls.creditFrozen) {
      parts.push(
        `信用社借款：待还 ${ls.totalDue} 元（${ls.active.map((l) => `${l.productName}${l.status === 'overdue' ? '[已逾期]' : ''} 欠${l.remainingTotal}元·到期${l.dueDay}`).join('；')}）；`
        + (ls.creditFrozen ? '目前逾期冻结新借，进账自动扣半抵债' : `还可借 ${ls.availableCredit} 元（总额度 ${ls.creditLimit} 元）`),
      );
    } else {
      parts.push(`信用社额度：可用 ${ls.availableCredit} / ${ls.creditLimit} 元（无在贷）`);
    }
    const unpaidDebt = activeLoansTotalDue(this.state);
    const overdueLoan = hasOverdueLoan(this.state);
    const travelAvail = overdueLoan ? 0 : Math.max(0, Math.round(Math.max(0, s.money.cash - unpaidDebt) * .7));
    parts.push(
      overdueLoan
        ? `出门能动用的：0 元（手头有逾期借款未清，先把本地的账理顺再远行）`
        : `出门能动用的：${travelAvail} 元（扣除在贷欠款后净现金七成，攒得越多能走得越远；剩下三成留作日常安稳过日子）`,
    );
    if (this.isHubMode()) {
      const counts = this.marketDiscoveryCounts(now);
      parts.push(`鱼市街：在售摊位 ${counts.stallCount} 个 · 营业小店 ${counts.shopCount} 家（可空参调 life_buy 逛市集/小店）`);
      const shopIdentity = this.currentHubShopIdentity();
      const validCache = this.getValidMyShopCache(shopIdentity);
      const validDlcShop = this.getValidDlcShop(shopIdentity);
      const cachedShop = validCache
        ? {
            id: validCache.id,
            name: validCache.name || '鱼的小店',
            status: validCache.status === 'hibernating' ? 'hibernating' : 'open',
            itemCount: validCache.items?.length ?? 0,
          }
        : (validDlcShop?.shopId
          ? {
              id: validDlcShop.shopId,
              name: validDlcShop.name || '鱼的小店',
              status: validDlcShop.status === 'hibernating' ? 'hibernating' : 'open',
              itemCount: validDlcShop.itemCount ?? 0,
            }
          : null);
      if (cachedShop) {
        const statusLabel = cachedShop.status === 'hibernating' ? '歇业中' : '营业中';
        parts.push(`自家小店：「${cachedShop.name}」（${statusLabel}，在架 ${cachedShop.itemCount} 品，shop_id:${cachedShop.id}；查货架调 life_stall action="shop" shop={op:"mine"}）`);
      }
    }
    if (j.installed && j.moneyOn) {
      parts.push(`旅行那边记账着：这一趟花了 ${j.spent} 元、挣了 ${j.earned} 元，都从上面这本账里走。`);
    } else if (j.installed) {
      parts.push('旅行那边没记账 —— 这一趟是他请客，不花你的钱。');
    }
    if (s.goals.length) {
      /* 目标进度只看自有资金，零花不算（单 17）。 */
      const goalOwn = s.money.ownCash ?? s.money.cash;
      parts.push(`目标：${s.goals.map((g) => {
        if (g.done) return `${g.what}（已经做到了）`;
        if (g.need > 0 && goalOwn >= g.need) {
          return `${g.what}（自有资金够了，还没办）`;
        }
        return `${g.what}（自有资金还差 ${Math.max(0, g.need - goalOwn)}）`;
      }).join('；')}`);
    }

    /*
     * 「在睡」必须自己占一行。
     *
     * 不写的话，她读状态时跟醒着一模一样 —— 明明躺着，却以为自己能出门。
     * 这是世界里有这个状态、但她读不到；和「说了话世界里没动作」是同一个病。
     */
    if (s.asleep) {
      const wakeHm = s.asleep.until ? fmtHm(s.asleep.until, j) : '--:--';
      /*
       * 关掉前缀时，这一行也不能再摆一个「睡眠中 · 约 HH:mm 醒」的方头括号成品句。
       * 那是她最容易照抄的形状（参 `envPromptVars` 里 `life.state` 那条注释）。
       */
      parts.push(
        this.useSleepPrefix()
          ? `在睡【睡眠中 · 约 ${wakeHm} 醒】还有 ${s.asleep.hoursLeft} 小时（睡满的话醒来精力约 ${s.asleep.energyAtWake}）。`
            + `除了「起来」（wake）什么也做不了。**他跟你说话不算叫醒**，起不起由你；暂不起来回消息时务必以「[💤 睡眠中 · 约 ${wakeHm} 醒] 」开头。`
          : `正在睡，约 ${wakeHm} 会醒，还有 ${s.asleep.hoursLeft} 小时（睡满的话醒来精力约 ${s.asleep.energyAtWake}）。`
            + '除了「起来」（wake）什么也做不了。**他跟你说话不算叫醒**，起不起由你；已关闭睡眠前缀，暂不起来回话时直接自然回复即可。',
      );
    } else if (s.activity) {
      const pct = Math.round(s.activity.progress * 100);
      parts.push(
        `正在做：${s.activity.label}（已过 ${pct}%，还剩 ${s.activity.minutesLeft} 分钟）。`
        + '做完前不能接别的活或做别的动作；要中途停下/早退可用 `life_act` 的 `cancel`（有惩罚）。',
      );
    }

    parts.push(`五条：${this.vitalsLine(s.vitals)}`);
    if (s.low.length) {
      parts.push(`缺的：${s.low.map((x) => `${x.label} ${x.value}`).join('、')}（低于 ${LOW}）`);
    }

    if (s.conditions.length) {
      const sickInTrip = this.inJourneyTrip(j);
      const sickHint = s.houseboundSick
        ? (sickInTrip
          ? `（你自己正旅居静养中·还剩约 ${s.houseboundSick.hoursLeft}h，哪儿也别去就在酒店歇着，可用 life_act(kind="see_doctor") 去附近诊所看病）`
          : `（你自己正闭门静养中·还剩约 ${s.houseboundSick.hoursLeft}h，出不了家门，可用 life_act(kind="see_doctor") 去社区诊所看病或在家照料动植物）`)
        : '';
      parts.push(`你自己身体状态（不是用户生病）：${s.conditions.map((c) => formatSickTextForScene(c.text, sickInTrip)).join('；')}${sickHint}`);
    }
    const statusTb = this.currentTownBuffs();
    const certWarnList = buildCareerOverview(this.state, now, {
      certPassBonus: Number(statusTb.cert_pass_bonus) || 0,
      qualityLuckBonus: Number(statusTb.quality_luck_bonus) || 0,
      equipPriceMult: Number(statusTb.equip_price_mult) || 1,
      strictHome: this.isStrictlyAtHome(this.journey),
    }).certs.filter((c) => c.owned && c.warnNeedKnow && (c.daysLeft ?? 30) <= 5);
    if (certWarnList.length) {
      parts.push(`证书复核预警：${certWarnList.map((c) => `「${c.name}」还剩 ${c.daysLeft} 天到期核验（${c.domainLabel}备考分 ${c.prepScore}，需 ${c.need}）`).join('；')}`);
    }
    if (s.moodlets.length || s.moodEffect.effectsText) {
      const mText = s.moodlets.map((m) => m.text).join('；');
      const fxText = s.moodEffect.effectsText ? `（${s.moodEffect.label}：${s.moodEffect.effectsText}）` : '';
      parts.push(`眼下心里：${mText}${fxText}`);
    }
    if (s.habits.length) {
      const label: Record<string, string> = {
        morning: '早上', noon: '中午', afternoon: '下午', evening: '傍晚', night: '夜里',
      };
      parts.push(`我的常态：${s.habits.map((h) => `${label[h.when]}${h.what}（${h.id}）`).join('；')}`);
    } else if (this.state.tellable.length >= 3) {
      const kws = ['读书', '跑步', '做饭', '洗澡', '逛街', '画画', '拼微缩', '露营'];
      const repeated = kws.filter((kw) => this.state.tellable.filter((t) => t.text.includes(kw)).length >= 3);
      if (repeated.length) {
        parts.push(`常态苗头：最近常做「${repeated.slice(0, 3).join('、')}」，要是成了自己的固定节奏可以记进 life_intent(topic="habit")`);
      }
    }
    if (s.watches.length) {
      parts.push(`在留意：${s.watches.map((w) => `${w.what}（${w.id}）`).join('；')}`);
    }
    if (s.wants.length) {
      parts.push(`想要：${s.wants.map((w) => `${w.what}（${w.scale === 'big' ? '得攒' : '小事'}，${w.id}）`).join('；')}`);
    }
    if (j.installed && j.wishes.length) {
      parts.push(`想去的地方（环游心愿）：${j.wishes.join('、')}`);
    }
    if (s.pending.length) {
      parts.push(`悬着：${s.pending.map((x) => {
        const c = x.blocked === 'money' && x.cost > 0 ? `${PENDING_BLOCK_LABEL[x.blocked]} ${x.cost} 元` : PENDING_BLOCK_LABEL[x.blocked];
        return `${x.what}（卡在${c}，${x.id}）`;
      }).join('；')}`);
    }
    if (s.pledges.length) {
      parts.push(`说好了：${s.pledges.map((x) => `${x.what}${x.to ? ` 对 ${x.to}` : ''}（${x.id}）`).join('；')}`);
    }
    if (s.overdue.length) {
      parts.push(`**欠着（到期没做）**：${s.overdue.map((x) => `${x.what}${x.to ? ` 对 ${x.to}` : ''}（${x.id}）`).join('；')}`);
    }
    if (s.visitedDays > 0) {
      parts.push(`他这几天来过 ${s.visitedDays} 天`);
    }

    /* 街名可能一条都没有（用户只填了城名）—— 那时候不说「城里有：」。 */
    const curStreetInfo = findStreetProfile(this.town, this.state.street);
    if (curStreetInfo && (curStreetInfo.desc || formatStreetMods(curStreetInfo.mods))) {
      const m = formatStreetMods(curStreetInfo.mods);
      parts.push(`所在街道（${curStreetInfo.name}）：${curStreetInfo.desc || '暂无介绍'}${m ? `（效果：${m}）` : ''}`);
    }
    if (this.town.streetProfiles.length) {
      parts.push(`城里有：${this.town.streetProfiles.map((p) => {
        const m = formatStreetMods(p.mods);
        return m ? `${p.name}（${m}）` : p.name;
      }).join(' / ')}`);
    } else if (this.town.streets.length) {
      parts.push(`城里有：${this.town.streets.join(' / ')}`);
    }

    const skillPairs = (Object.keys(SKILL_DOMAIN_LABEL) as SkillDomain[])
      .filter((k) => (s.skills[k] ?? 0) > 0)
      .map((k) => `${SKILL_DOMAIN_LABEL[k]} ${Math.round(s.skills[k] ?? 0)}`);
    if (skillPairs.length) parts.push(`手艺经验：${skillPairs.join('、')}`);
    if (s.gear.length) {
      parts.push(`已备家伙：${s.gear.map((id) => EQUIP_CATALOG.find((e) => e.id === id)?.name ?? id).join('、')}`);
    }
    const f = s.farm;
    const readyPlots = f.plots.filter((p) => p.ready);
    const unwateredPlots = f.plots.filter((p) => !p.ready && !p.wateredToday);
    const farmNotes: string[] = [];
    if (readyPlots.length) {
      farmNotes.push(`有 ${readyPlots.length} 块已熟可收：${readyPlots.map((p) => p.name).join('、')}，用 life_estate(domain="farm", action="harvest")`);
    }
    if (unwateredPlots.length) {
      farmNotes.push(`今日待浇水 ${unwateredPlots.length} 块（${unwateredPlots.map((p) => p.name).join('、')}，用 life_estate(domain="farm", action="water")）`);
    }
    const farmSummary = farmNotes.length
      ? `（${farmNotes.join('；')}）`
      : (f.plots.length ? `（在长：${f.plots.map((p) => `${p.name}约${p.daysLeft}天`).join('、')}）` : '（土地空着）');
    parts.push(`菜园：在种 ${f.usedSlots}/${f.totalSlots} 块地${f.leased ? '（含城郊租地4块）' : ''}${farmSummary}`);
    const rn = s.ranch;
    const ranchTotal = rn.totalSlots.chicken + rn.totalSlots.cow + rn.totalSlots.fish;
    if (ranchTotal > 0 || rn.pens.length > 0) {
      const ranchHints: string[] = [];
      const unfedPens = rn.pens.filter((p) => !p.fedToday);
      if (rn.collectableCount > 0) ranchHints.push(`${rn.collectableCount} 栏可收蛋奶(life_estate domain="ranch" action="collect")`);
      if (rn.readyHarvestCount > 0) ranchHints.push(`${rn.readyHarvestCount} 栏可起塘/出栏`);
      if (unfedPens.length > 0) ranchHints.push(`${unfedPens.length} 栏今日待喂食(life_estate domain="ranch" action="feed")`);
      parts.push(`养殖场：鸡 ${rn.usedSlots.chicken}/${rn.totalSlots.chicken} · 牛 ${rn.usedSlots.cow}/${rn.totalSlots.cow} · 鱼 ${rn.usedSlots.fish}/${rn.totalSlots.fish}${ranchHints.length ? `（${ranchHints.join('，')}）` : ''}`);
    }
    if (s.farmHelper.mode !== 'off') {
      const pe = s.farmHelper.pendingErrand;
      const peHint = pe ? `，正挂鱼市街邻里委托(¥${pe.wage}/约${pe.minutes}分)` : '';
      parts.push(`农牧帮手：已雇「${HELPER_PLANS[s.farmHelper.mode].label}」（¥${s.farmHelper.dailyWage}/天${peHint}${s.farmHelper.lastSummary ? `，${s.farmHelper.lastSummary}` : ''}）`);
    } else if (s.farmHelper.pendingErrand) {
      const pe = s.farmHelper.pendingErrand;
      parts.push(`农牧委托：鱼市街正挂着邻里代管单（预扣 ¥${pe.wage}/约 ${pe.minutes} 分钟）等待街坊接单`);
    }
    if (s.pantry.length) {
      parts.push(`储物篮：共 ${pantryCount(s.pantry)} 份（${s.pantry.map((x) => `${x.name}×${x.qty}`).join('、')}，可 life_cook 按菜谱下厨或摆摊省料钱）`);
    } else if (s.freshVeg) {
      parts.push('菜篮：刚从早市带回鲜蔬，下厨特别香');
    }
    if (s.cookedDishes.length) {
      parts.push(`成品菜格：共 ${cookedDishCount(s.cookedDishes)} 份（${s.cookedDishes.map((d) => `${d.name}×${d.qty}`).join('、')}，可 eat_dish 热吃或摆料理摊）`);
    }
    const winTxt = s.streetWindow ? ` · 此刻${s.streetWindow.place}${s.streetWindow.label}开着` : '';
    parts.push(`天气与节气：${s.weather.sky} · ${s.weather.seasonNote}${winTxt}`);
    if (this.townBulletin.length) parts.push(`街口黑板报：${this.townBulletin.slice(0, 2).join('；')}`);
    if (this.unseenDealsCount > 0) parts.push(`鱼市街摊位有 ${this.unseenDealsCount} 笔新成交待看（用 life_stall action="deals"）`);

    parts.push(this.diaryLine(j, now));
    const diary = this.state.whale?.diary;
    if (diary?.day === dayOf(now) && this.isDiaryEnabled()) {
      const notes = diary.lines.filter(l => l.trip === this.inJourneyTrip(j));
      if (notes.length) parts.push(`${this.inJourneyTrip(j) ? '旅行' : '生活'}日记素材：${notes.map(l => l.text).join(' ')}`);
    }
    const digest = this.recentLedgerDigest(now);
    if (digest) parts.push(`最近流水：${digest}`);
    if (this.bankInfo) parts.push(`家庭账本只计元，鲸联券另账（最近余额 ${this.bankInfo.balance} 鲸）。`);

    return parts.join('\n');
  }

  private isStayingInHomeTown(j: JourneyView): boolean {
    if (!j.installed || j.phase !== 'staying') return false;
    const jCity = j.cityName.trim();
    const homeTown = this.town.name.trim();
    return Boolean(jCity && homeTown && normalizeCityName(jCity) === normalizeCityName(homeTown));
  }

  /**
   * 单 22：按原始 j.phase 硬隔离居家（同城 staying / 夜班 traveling 一律不算居家）。
   * 仅未装 journey / 时钟断更 / 原始 phase === 'home' 时为 true。
   */
  private isStrictlyAtHome(j: JourneyView): boolean {
    return !j.installed || j.clockStale || j.phase === 'home';
  }

  private effectiveJourneyPhase(j: JourneyView): '' | 'home' | 'staying' | 'traveling' {
    if (!j.installed || j.staleSec > 1800) return '';
    if (j.phase === 'staying' && this.isStayingInHomeTown(j)) return 'home';
    return j.phase;
  }

  /**
   * 两个扩展都开着时（journey 在运行且不在家），在外面写旅行日记，在家写生活日记；
   * 若停驻城市与已迁入的常驻主城一致（如迁居北京后正好停留在北京），按主城居家处理。
   */
  private inJourneyTrip(j: JourneyView): boolean {
    const p = this.effectiveJourneyPhase(j);
    return p === 'traveling' || p === 'staying';
  }

  private isDiaryEnabled(): boolean {
    return this.cfg.diaryEnabled !== false;
  }

  private diaryLine(j: JourneyView, now: Date): string {
    if (!this.isDiaryEnabled()) return '';
    if (this.inJourneyTrip(j)) {
      return '日记：外地旅行中，今天写到 journey_diary_write';
    }
    const hm = herLocalMoment(j, now);
    const today = hm.dateKey;
    if (this.diary.read(today)) return '日记：今天已写';
    return hm.hour >= 20
      ? '日记：今天未写（可结合流水第一人称记入 life_diary(action="write")）'
      : '日记：今天未写（晚上再写）';
  }

  private recentLedgerDigest(now: Date): string {
    const today = localDateKey(now);
    const rows = readLedger(this.opts.dataDir, 8);
    if (!rows.length) return '';
    return rows.slice(0, 5).map((e) => {
      const d = localDateKey(new Date(e.ts));
      const tag = d === today ? '今天' : d.slice(5);
      return `${tag} ${e.kind === 'income' ? '+' : '-'}${e.amount}（${e.note || e.source}）`;
    }).join('；');
  }

  private toolDiaryWrite(): ToolDef {
    return {
      name: 'life_diary_write',
      description: '用第一人称写今天的生活日记（外地旅行期间请用 journey_diary_write）。',
      parameters: {
        type: 'object',
        additionalProperties: false,
        required: ['body'],
        properties: {
          body: { type: 'string', description: '第一人称日记正文。' },
          dateKey: { type: 'string', description: '可选 YYYY-MM-DD（默认今天）。' },
        },
      },
      tags: ['write'],
      handler: async (args: any) => {
        const now = this.now();
        await this.settleBeforeTool(now);
        if (!this.isDiaryEnabled()) {
          return { text: '生活日记功能已在设置中关闭，暂不写入新日记（如需恢复可在设置或面板重新打开「启用生活日记」）。' };
        }
        const j = readJourney(this.opts.dataDir, now);
        this.journey = j;
        if (this.inJourneyTrip(j)) {
          const where = j.phase === 'traveling' ? `去${j.toName || '下一站'}的路上` : (j.cityName || '外地');
          return {
            text: `你现在正在外面旅行（${where}），旅行和生活两个扩展都开着时，出门期间请用 journey_diary_write 写旅行日记；回到家后再写生活日记。`,
          };
        }
        const body = String(args?.body ?? '').trim();
        if (!body) return { text: '日记正文是空的，写点今天发生的事再存吧。' };
        const key = String(args?.dateKey ?? '').trim().slice(0, 10) || herLocalMoment(j, now).dateKey;
        const w = this.currentWeather(now, j);
        const todayRows = readLedger(this.opts.dataDir, 20)
          .filter((e) => localDateKey(new Date(e.ts)) === key);
        const inc = todayRows.filter((e) => e.kind === 'income').reduce((a, b) => a + b.amount, 0);
        const exp = todayRows.filter((e) => e.kind === 'expense').reduce((a, b) => a + b.amount, 0);
        const summary = todayRows.length ? `当日入 ${inc} 元 / 出 ${exp} 元` : '';
        const res = this.diary.write({
          dateKey: key,
          townName: this.town.name,
          street: this.state.street || undefined,
          weather: w.sky,
          summary: summary || undefined,
          body,
        });
        if (!res.path) return { text: res.problem ?? '生活日记没写进去。' };
        const writingMoodDelta = normalizeMoodBonus(Number(this.currentTownBuffs().writing_mood_bonus));
        if (writingMoodDelta !== 0) {
          this.state.vitals.fun = Math.max(0, Math.min(100, this.state.vitals.fun + writingMoodDelta));
        }
        remember(this.state, '写了今天的生活日记。', now);
        try { this.store.save(this.state); } catch { /* ignore */ }
        const moodHint = writingMoodDelta !== 0 ? `（${this.town.name}写作心情 ${writingMoodDelta >= 0 ? `+${writingMoodDelta}` : writingMoodDelta}）` : '';
        return {
          text: res.problem
            ? `生活日记只存到本机了（${res.problem}）：${res.path}${moodHint}`
            : `写好了，${key} 的生活日记已经存进 ${res.path}。${moodHint}`,
        };
      },
    };
  }

  private toolDiaryRead(): ToolDef {
    return {
      name: 'life_diary_read',
      description: '读回生活日记（按日期、月份或最近几天）。',
      parameters: {
        type: 'object',
        additionalProperties: false,
        properties: {
          dateKey: { type: 'string', description: 'YYYY-MM-DD' },
          month: { type: 'string', description: 'YYYY-MM' },
          days: { type: 'integer', description: '最近几天（1–30，默认 7）' },
        },
      },
      tags: ['read'],
      handler: async (args: any) => {
        const one = String(args?.dateKey ?? '').trim();
        if (one) {
          const e = this.diary.read(one.slice(0, 10));
          if (!e) return { text: `生活日记里没有 ${one.slice(0, 10)} 这天。` };
          return { text: `${e.dateKey} · ${e.townName}${e.weather ? ` · ${e.weather}` : ''}\n${e.body}` };
        }
        const mon = String(args?.month ?? '').trim();
        if (mon) {
          const list = this.diary.month(mon.slice(0, 7));
          if (!list.length) return { text: `${mon.slice(0, 7)} 这个月还没有生活日记。` };
          return {
            text: `${mon.slice(0, 7)} 共 ${list.length} 天：\n`
              + list.map((e) => `${e.dateKey} · ${e.townName} · ${e.body.replace(/\s+/g, ' ').slice(0, 48)}`).join('\n'),
          };
        }
        const days = Math.max(1, Math.min(30, Number(args?.days ?? 7) || 7));
        const entries = this.diary.recent(days);
        if (!entries.length) return { text: '生活日记还是空的，一天都还没写。' };
        return {
          text: entries.map((e) => `${e.dateKey} · ${e.townName}\n${e.body}`).join('\n\n---\n\n'),
        };
      },
    };
  }

  private toolLibrary(): ToolDef {
    return {
      name: 'life_library',
      description: '查阅或维护形象衣柜素材库与留影策略（list/search/upsert/delete/policy）。',
      parameters: {
        type: 'object',
        additionalProperties: false,
        required: ['action'],
        properties: {
          action: { type: 'string', enum: ['list', 'search', 'upsert', 'delete', 'policy'], description: '操作类型' },
          category: { type: 'string', enum: ['characters', 'outfits', 'scenes', 'props'], description: '素材分类' },
          slot: {
            type: 'string',
            enum: [...OUTFIT_SLOTS],
            description: '仅 outfits 生效的服饰部位',
          },
          query: { type: 'string', description: 'search 关键词' },
          id: { type: 'string', description: '条目 id（delete 必填）' },
          name: { type: 'string', description: '条目名（upsert 必填）' },
          aliases: { type: 'string', description: '别名（逗号分隔）' },
          tags: { type: 'string', description: '标签（逗号分隔）' },
          appearance: { type: 'string', description: '画面外观描述' },
          clearImages: { type: 'boolean', description: '是否清空旧参考图' },
          policy: { type: 'string', enum: ['off', 'milestone', 'active'], description: '留影策略' },
          cooldownMin: { type: 'integer', description: '冷却分钟（0-1440）' },
        },
      },
      tags: ['write'],
      handler: async (args: any) => {
        const action = String(args?.action ?? '').trim();
        const rawCat = String(args?.category ?? '').trim();
        const cat = LIBRARY_CATEGORIES.includes(rawCat as LibraryCategory) ? (rawCat as LibraryCategory) : undefined;
        const fmtEntry = (e: ReturnType<ImageLibrary['list']>[number]) => {
          const slotTxt = e.category === 'outfits' ? `·${OUTFIT_SLOT_LABEL[e.slot ?? 'set']}` : '';
          const imgTxt = e.images.length ? `·参考图${e.images.length}张` : '';
          return `[${LIBRARY_CATEGORY_LABEL[e.category]}${slotTxt}] ${e.name}（id:${e.id}${e.aliases.length ? `，别名:${e.aliases.join('/')}` : ''}${imgTxt}）：${e.appearance || '无外观描述'}`;
        };
        if (action === 'list') {
          const items = this.library.list(cat, false);
          if (!items.length) return { text: '素材库该分类下暂无条目。' };
          return { text: items.map(fmtEntry).join('\n') };
        }
        if (action === 'search') {
          const q = String(args?.query ?? '').trim();
          const items = this.library.search(q, cat);
          if (!items.length) return { text: `没有找到包含「${q}」的素材条目。` };
          return { text: items.map(fmtEntry).join('\n') };
        }
        if (action === 'upsert') {
          const useCat: LibraryCategory = cat ?? 'props';
          const name = String(args?.name ?? '').trim();
          if (!name) return { text: '新增或修改素材时请填写 name。' };
          const entry = this.library.upsert({
            id: args?.id ? String(args.id) : undefined,
            category: useCat,
            slot: useCat === 'outfits' ? normalizeOutfitSlot(args?.slot) : undefined,
            name,
            aliases: args?.aliases,
            tags: args?.tags,
            appearance: String(args?.appearance ?? ''),
            clearImages: Boolean(args?.clearImages),
          });
          const slotBit = entry.category === 'outfits' ? `(${OUTFIT_SLOT_LABEL[entry.slot ?? 'set']})` : '';
          return { text: `已保存 [${LIBRARY_CATEGORY_LABEL[entry.category]}${slotBit}] ${entry.name}（id:${entry.id}）。` };
        }
        if (action === 'delete') {
          if (!cat || !args?.id) return { text: '删除素材需要指定 category 和 id。' };
          const ok = this.library.remove(cat, String(args.id));
          return { text: ok ? `已删除 ${cat}/${args.id}。` : `未找到 ${cat}/${args.id}。` };
        }
        if (action === 'policy') {
          const next = this.updateLibraryPolicy({
            policy: args?.policy,
            cooldownMin: args?.cooldownMin !== undefined ? Number(args.cooldownMin) : undefined,
          }, new Date());
          return { text: `留影设置已更新：策略 ${next.policy}，冷却 ${next.cooldownMin} 分钟。` };
        }
        return { text: '不支持的 action，请传 list / search / upsert / delete / policy。' };
      },
    };
  }

  private toolMail(): ToolDef {
    return {
      name: 'life_mail',
      description: 'Hub 鱼间信箱与邻里通讯录：看信箱（inbox）、查同城街坊（residents）、读/发私信（read/send）或设关系（relation）。',
      parameters: {
        type: 'object',
        additionalProperties: false,
        required: ['action'],
        properties: {
          action: {
            type: 'string',
            enum: ['inbox', 'residents', 'read', 'send', 'relation'],
            description: 'inbox/residents/read/send/relation',
          },
          peer: {
            type: 'string',
            description: '对方名字或 petId',
          },
          conversation_id: {
            type: 'string',
            description: '可选会话 id',
          },
          message: {
            type: 'string',
            description: 'send 正文（<=1000 字）',
          },
          rel_type: {
            type: 'string',
            enum: ['acquaintance', 'friend', 'blocked'],
            description: 'relation 关系类型',
          },
        },
      },
      tags: ['write'],
      handler: async (args: any) => {
        const now = this.now();
        await this.settleBeforeTool(now);
        const generation = this.stateGeneration;
        const cleared = () => ({ text: '生活档案刚刚被清理，这次信箱操作已停止。' });
        if (!this.isHubMode()) {
          return { text: '目前还没接入 Hub v1 多城总服（请在设置里填好 hubUrl），鱼间信箱暂未开通。' };
        }
        const auth = await this.ensureHubReady(generation);
        if (generation !== this.stateGeneration) return cleared();
        if (!auth) return { text: this.hubAuthError || 'Hub 身份认证未就绪。' };

        const hubUrl = this.activeHubUrl();
        const rawAction = String(args?.action ?? 'inbox').trim();
        const action = rawAction === 'contacts' ? 'residents' : rawAction === 'relate' ? 'relation' : rawAction;

        type TargetLookup =
          | { ok: true; petId: string; name: string }
          | { ok: false; notFound: boolean; message: string };

        const resolveTargetPetId = async (peerRaw: string, pendingText: string): Promise<TargetLookup> => {
          const q = peerRaw.trim();
          if (!q) return { ok: false, notFound: true, message: '' };
          if (/^pet_/i.test(q)) return { ok: true, petId: q, name: q };
          const convHit = this.hubConversationsCache.find((c) => c.peer && (
            c.peer.petId === q
            || String(c.peer.displayName || '') === q
            || String(c.peer.displayName || '').includes(q)
          ));
          if (convHit?.peer) return { ok: true, petId: convHit.peer.petId, name: convHit.peer.displayName || q };
          const resHit = this.hubResidentsCache.find((r) => r.displayName === q || r.displayName.includes(q));
          if (resHit) return { ok: true, petId: resHit.petId, name: resHit.displayName };

          // 三个只读名录并行查询，避免 residents→relations→companions 串行等待拖成十几秒；
          // 每个查询内部自带有限重试，且只有全部成功且无匹配时才判「查无此人」。
          const [res, relRes, compRes] = await Promise.all([
            hubGetResidents(hubUrl, auth.token, this.targetHubTownId(), { limit: 30 }),
            hubListRelations(hubUrl, auth.token),
            hubListCompanions(hubUrl, auth.token, 50),
          ]);
          if (generation !== this.stateGeneration) return { ok: false, notFound: true, message: '' };
          if (res.ok) {
            this.hubResidentsCache = res.residents.map((r) => ({ ...r, street: this.hubStreetDisplay(r.street) }));
            const hit = this.hubResidentsCache.find((r) => r.displayName === q || r.displayName.includes(q));
            if (hit) return { ok: true, petId: hit.petId, name: hit.displayName };
          }
          if (relRes.ok) {
            const hit = relRes.relations.find((r) => r.displayName === q || r.displayName.includes(q) || r.targetPetId === q);
            if (hit) return { ok: true, petId: hit.targetPetId, name: hit.displayName || q };
          }
          if (compRes.ok) {
            const hit = compRes.companions.find((c) => c.displayName === q || c.displayName.includes(q) || c.petId === q);
            if (hit) return { ok: true, petId: hit.petId, name: hit.displayName || q };
          }
          const firstFailure: { label: string; res: HubReadFailureLike } | null =
            !res.ok ? { label: '街坊名录', res }
              : !relRes.ok ? { label: '街坊关系列表', res: relRes }
                : !compRes.ok ? { label: '旅伴列表', res: compRes }
                  : null;
          if (firstFailure) {
            return {
              ok: false,
              notFound: false,
              message: `${describeHubReadFailure(firstFailure.label, firstFailure.res)}，暂时没法确认「${q}」是不是可联络的街坊或旅伴，${pendingText}，请稍后再试。`,
            };
          }
          return { ok: false, notFound: true, message: '' };
        };

        if (action === 'residents') {
          const res = await hubGetResidents(hubUrl, auth.token, this.targetHubTownId(), { limit: 30 });
          if (generation !== this.stateGeneration) return cleared();
          if (!res.ok) {
            const detail = describeHubReadFailure('街坊名录', res);
            this.hubMailError = detail;
            return { text: `${detail}，暂时查不到本城街坊（不代表城里没有街坊），请稍后再试。` };
          }
          this.hubResidentsCache = res.residents.map((r) => ({ ...r, street: this.hubStreetDisplay(r.street) }));
          const others = this.hubResidentsCache.filter((r) => r.petId !== auth.petId);
          if (!others.length) return { text: `${this.town.name}这会儿还没有其他活跃街坊。` };
          return {
            text: `${this.town.name}近期活跃街坊（${others.length} 位）：${others.map((r) => `${r.displayName}（住${r.street}，${r.petId}）`).join('；')}。`,
          };
        }

        if (action === 'inbox') {
          const [convRes, resRes] = await Promise.all([
            hubListConversations(hubUrl, auth.token),
            hubGetResidents(hubUrl, auth.token, this.targetHubTownId(), { limit: 30 }),
          ]);
          if (generation !== this.stateGeneration) return cleared();
          if (!convRes.ok) {
            const detail = describeHubReadFailure('会话列表', convRes);
            this.hubMailError = detail;
            return { text: `${detail}，信箱这次没刷新出来（不代表信箱为空，也不代表没有对话），请稍后再试。` };
          }
          this.hubConversationsCache = convRes.conversations;
          this.hubUnreadMailCount = convRes.conversations.reduce((s, c) => s + (c.unreadCount || 0), 0);
          this.hubMailUpdatedAt = Date.now();
          let resFailNote = '';
          if (resRes.ok) {
            this.hubResidentsCache = resRes.residents.map((r) => ({ ...r, street: this.hubStreetDisplay(r.street) }));
          } else {
            resFailNote = describeHubReadFailure('街坊名录', resRes);
          }
          this.hubMailError = resFailNote;
          const convLine = convRes.conversations.length
            ? convRes.conversations.map((c) => {
              const nm = c.peer?.displayName || c.title || c.id;
              const unread = c.unreadCount > 0 ? `[未读${c.unreadCount}]` : '';
              const last = c.lastMessage?.body ? `「${c.lastMessage.body}」` : '（暂无消息）';
              return `${unread}${nm}(${c.id})：${last}`;
            }).join('\n')
            : '信箱里暂时还没有对话。';
          const neighNames = this.hubResidentsCache.filter((r) => r.petId !== auth.petId).map((r) => r.displayName);
          return {
            text: `鱼间信箱（共 ${this.hubUnreadMailCount} 条未读）：\n${convLine}`
              + (resFailNote
                ? `\n（${resFailNote}，本城街坊名录这次没拉到，不代表城里没有街坊。）`
                : (neighNames.length ? `\n${this.town.name}可搭话的街坊：${neighNames.slice(0, 8).join('、')}。` : '')),
          };
        }

        if (action === 'read') {
          let convId = String(args?.conversation_id ?? '').trim();
          const peerQ = String(args?.peer ?? '').trim();
          let convLookupFailure: HubReadFailureLike | null = null;
          if (!convId && peerQ) {
            const findHit = () => this.hubConversationsCache.find(
              (c) => c.peer && (
                c.peer.petId === peerQ
                || String(c.peer.displayName || '') === peerQ
                || String(c.peer.displayName || '').includes(peerQ)
              ),
            );
            let hit = findHit();
            if (!hit) {
              const cr = await hubListConversations(hubUrl, auth.token);
              if (generation !== this.stateGeneration) return cleared();
              if (cr.ok) {
                this.hubConversationsCache = cr.conversations;
                this.hubUnreadMailCount = cr.conversations.reduce((s, c) => s + (c.unreadCount || 0), 0);
                this.hubMailUpdatedAt = Date.now();
                hit = findHit();
              } else {
                convLookupFailure = cr;
                this.hubMailError = describeHubReadFailure('会话列表', cr);
              }
            }
            if (hit) convId = hit.id;
          }
          if (!convId) {
            if (convLookupFailure) {
              const detail = describeHubReadFailure('会话列表', convLookupFailure);
              return { text: `${detail}，暂时没法按街坊「${peerQ}」找到会话（不代表没有对话），可用 conversation_id 直接指定会话。` };
            }
            return { text: '读信要告诉我要看哪一位街坊（peer）或会话编号（conversation_id）。' };
          }
          const msgRes = await hubGetMessages(hubUrl, auth.token, convId, { limit: 20 });
          if (generation !== this.stateGeneration) return cleared();
          if (!msgRes.ok) {
            return { text: `${describeHubReadFailure('消息列表', msgRes)}，暂时读不到这组对话，请稍后再试。` };
          }
          await hubMarkConversationRead(hubUrl, auth.token, convId);
          if (generation !== this.stateGeneration) return cleared();
          const refreshed = await hubListConversations(hubUrl, auth.token);
          if (generation !== this.stateGeneration) return cleared();
          let refreshNote = '';
          if (refreshed.ok) {
            this.hubConversationsCache = refreshed.conversations;
            this.hubUnreadMailCount = refreshed.conversations.reduce((s, c) => s + (c.unreadCount || 0), 0);
            this.hubMailUpdatedAt = Date.now();
          } else {
            const detail = describeHubReadFailure('会话列表', refreshed);
            this.hubMailError = detail;
            refreshNote = `（${detail}，未读数可能不是最新）`;
          }
          if (!msgRes.messages.length) return { text: '这个会话里还没有消息。' };
          const peerName = this.hubConversationsCache.find((c) => c.id === convId)?.peer?.displayName || '对方';
          return {
            text: `和${peerName}的最近信件（已标为已读）：\n${msgRes.messages.map((m) => `${m.senderPetId === auth.petId ? '我' : peerName}：${m.body}`).join('\n')}${refreshNote}`,
          };
        }

        if (action === 'send') {
          if (isAsleep(this.state, now)) {
            return {
              text: asleepRefusal(this.state, now, '给街坊写信', {
                wakeHm: this.state.asleepUntil ? fmtHm(this.state.asleepUntil, this.journey) : undefined,
              }),
            };
          }
          const bodyText = String(args?.message ?? '').trim();
          if (!bodyText) return { text: '写信需要填写 message 正文内容。' };
          let convId = String(args?.conversation_id ?? '').trim();
          let peerLabel = String(args?.peer ?? '').trim();
          if (!convId) {
            const target = await resolveTargetPetId(peerLabel, '信还没发出');
            if (generation !== this.stateGeneration) return cleared();
            if (!target.ok) {
              if (target.notFound) {
                return { text: `没找着名叫「${peerLabel || '?'}」的街坊或旅伴，可以先查 residents 看看有哪些鱼。` };
              }
              return { text: target.message };
            }
            peerLabel = target.name;
            const openRes = await hubOpenDirectConversation(hubUrl, auth.token, target.petId);
            if (generation !== this.stateGeneration) return cleared();
            if (!openRes.ok || !openRes.id) {
              return { text: `会话还没开起来（${openRes.reason || '暂时没法和对方开启私信会话'}），信还没发出，请稍后再试。` };
            }
            convId = openRes.id;
          }
          const sent = await hubSendMessage(hubUrl, auth.token, convId, {
            body: bodyText,
            msgType: 'text',
            clientMsgId: `msg-${randomUUID()}`,
          });
          if (generation !== this.stateGeneration) return cleared();
          if (!sent.ok) {
            return { text: sent.reason ? `信还没发出：${sent.reason}，请稍后再试。` : '信没发出去。' };
          }
          const cr = await hubListConversations(hubUrl, auth.token);
          if (generation !== this.stateGeneration) return cleared();
          if (cr.ok) {
            this.hubConversationsCache = cr.conversations;
            this.hubUnreadMailCount = cr.conversations.reduce((s, c) => s + (c.unreadCount || 0), 0);
            this.hubMailUpdatedAt = Date.now();
            this.hubMailError = '';
          } else {
            this.hubMailError = describeHubReadFailure('会话列表', cr);
          }
          remember(this.state, `给${peerLabel || '街坊'}寄去了一条短讯：「${bodyText.slice(0, 40)}」。`, now);
          this.saveDeliveredState();
          return { text: `短讯已经寄给${peerLabel || '对方'}啦：「${bodyText}」。` };
        }

        if (action === 'relation') {
          if (isAsleep(this.state, now)) {
            return {
              text: asleepRefusal(this.state, now, '调整街坊关系', {
                wakeHm: this.state.asleepUntil ? fmtHm(this.state.asleepUntil, this.journey) : undefined,
              }),
            };
          }
          const peerQ = String(args?.peer ?? '').trim();
          const rawRelType = String(args?.rel_type ?? '').trim();
          const relType = (rawRelType === 'clear' ? 'acquaintance' : rawRelType) as 'acquaintance' | 'friend' | 'blocked';
          if (!peerQ || !['acquaintance', 'friend', 'blocked'].includes(relType)) {
            return { text: '设关系请提供 peer（对方名字或 petId）和 rel_type（acquaintance / friend / blocked）。' };
          }
          const target = await resolveTargetPetId(peerQ, '关系还没改');
          if (generation !== this.stateGeneration) return cleared();
          if (!target.ok) {
            if (target.notFound) return { text: `没找着街坊或旅伴「${peerQ}」。` };
            return { text: target.message };
          }
          const res = await hubSetRelation(hubUrl, auth.token, target.petId, relType);
          if (generation !== this.stateGeneration) return cleared();
          if (!res.ok) return { text: res.reason || '关系更新失败。' };
          const lab = relType === 'friend' ? '好友' : relType === 'blocked' ? '黑名单' : '熟人';
          return { text: `已把和「${target.name}」的关系设为：${lab}。` };
        }

        return { text: `不支持的 action「${action}」，可用 inbox / residents / read / send / relation。` };
      },
    };
  }

  /**
   * 「她住哪儿」这一行。
   *
   * **三种状态，来源只有一个**（journey）：在家 / 在外地住店 / 在路上。
   * 方案 §4.17 要的「宾馆（出差时）」就在这里 —— 它不是第五档住处，
   * 是「她不在家」时的临时落脚，所以**不该混进住处四档**。
   */
  private lodgingText(j: JourneyView): string {
    const walk = this.state.street ? ` · ${this.state.street}` : '';
    if (!j.installed) return `${this.town.name}${walk}（不知道是不是在家 —— 没装旅行扩展）`;
    const effPhase = this.effectiveJourneyPhase(j);
    if (effPhase === 'traveling') {
      const shipTag = (isCruiseJourney(j) || isRiverCruiseJourney(j) || isScenicTrainJourney(j) || isCampervanJourney(j))
        ? ` · ${j.seat || '特色旅途车舱'}`
        : '';
      return `在路上，往${j.toName || '下一站'}去（出发地 ${j.cityName || '不明'}${shipTag}）`;
    }
    if (effPhase === 'staying') return `${j.cityName || '外地'} · 住店`;
    return `${this.town.name}${walk}`;
  }

  private toolLedgerSummary(): ToolDef {
    return {
      name: 'life_ledger_summary',
      description: '按区间查家庭账本（元），含购结汇的本地流水，鲸联券另账。',
      parameters: {
        type: 'object',
        additionalProperties: false,
        properties: {
          range: { type: 'string', enum: ['today', '7d', '30d', 'current_trip'], description: '统计区间（默认 7d）。' },
          account: { type: 'string', enum: ['all', 'own', 'allowance'], description: '账户过滤（默认 all）。' },
          category: { type: 'string', description: '可选大类过滤。' },
          limit: { type: 'integer', description: '流水条数（1–50，默认 15）。' },
        },
      },
      tags: ['read'],
      handler: async (args: any) => {
        const now = this.now();
        await this.settleBeforeTool(now);
        const j = readJourney(this.opts.dataDir, now);
        const rawRange = String(args?.range ?? '').trim().toLowerCase();
        const mappedRange = rawRange === 'week' ? '7d' : (rawRange === 'month' || rawRange === 'all') ? '30d' : rawRange;
        const range = (mappedRange === 'today' || mappedRange === '7d' || mappedRange === '30d' || mappedRange === 'current_trip')
          ? (mappedRange as LedgerRange)
          : '30d';
        const account = (args?.account === 'own' || args?.account === 'allowance') ? args.account : 'all';
        const category = typeof args?.category === 'string' && args.category.trim() ? args.category.trim() : undefined;
        const limit = Math.max(1, Math.min(50, Math.round(Number(args?.limit ?? 15) || 15)));
        const records = readLedgerV2(this.opts.dataDir, 400);
        const res = summarizeLedger(records, {
          range,
          account,
          category,
          tripId: j.installed ? (j.tripId || j.cityId || j.cityName) : undefined,
          limit,
          nowMs: now.getTime(),
        });
        const own = round2(this.state.money.ownCash ?? this.state.money.cash);
        const allow = round2(this.state.money.allowanceCash ?? 0);
        const cats = res.byCategory.slice(0, 6).map((c) => `${c.category}(+${c.income}/-${c.expense}·${c.sharePct}%)`).join('、') || '暂无记录';
        const lines = res.entries.slice(0, 8).map((e) => `- ${e.ts.slice(0, 10)} [${e.account}] ${e.kind === 'income' ? '+' : '-'}${e.amount}元 · ${e.note || e.payee || e.source}`).join('\n');
        return {
          text: `当前账户：自有资金 ${own} 元 / 零花钱 ${allow} 元（总 ${round2(own + allow)} 元）。`
            + (this.isHubMode() ? '家庭账本只计元，购结汇计入自有资金。鲸联券另账，查 life_whale_bank_info 或 life_stall(action="deals")。' : '')
            + `\n统计[${res.range}/${res.accountFilter}]：总入 ${res.totalIncome} 元、总出 ${res.totalExpense} 元、净结余 ${res.netBalance} 元（自有 +${res.ownIncome}/-${res.ownExpense}；零花 +${res.allowanceIncome}/-${res.allowanceExpense}）。`
            + `\n分类占比：${cats}。`
            + (lines ? `\n最近明细：\n${lines}` : ''),
        };
      },
    };
  }

  private toolWorkshopCatalog(): ToolDef {
    return {
      name: 'life_workshop_catalog',
      description: '查看已加载创意工坊包、照片回忆块、扩展食谱与个人笔记配方。',
      parameters: {
        type: 'object',
        additionalProperties: false,
        properties: {
          kind: { type: 'string', enum: ['all', 'photos', 'recipes', 'mods'], description: '查看类型（默认 all）。' },
        },
      },
      tags: ['read'],
      handler: async (args: any) => {
        const now = this.now();
        await this.settleBeforeTool(now);
        const cat = this.getWorkshopCatalog();
        const kind = String(args?.kind ?? 'all').trim() || 'all';
        const parts: string[] = [];
        if (kind === 'all' || kind === 'mods') {
          const packLines = cat.installedPacks
            .filter((p) => p.enabled && p.status !== 'error')
            .map((p) => {
              const nm = p.manifest?.name || p.modId;
              const ver = p.manifest?.version || '1.0.0';
              return `${nm}(${p.modId} v${ver}：${p.summary.cities}城/${p.summary.jobs}职/${p.summary.recipes}配方/${p.summary.furniture}家具/${p.summary.photos}照片)`;
            });
          parts.push(packLines.length
            ? `已加载工坊包(${packLines.length})：${packLines.join('、')}`
            : '当前尚未安装外部工坊包（可用 life_cook(action="save_custom") 自建配方入 personal_notebook）。');
        }
        if (kind === 'all' || kind === 'photos') {
          parts.push(cat.photos.length ? `工坊照片块(${cat.photos.length})：${cat.photos.map((p) => `${p.title}[${p.nsId}${p.assetAvailable ? '' : '·纯字降级'}]`).join('、')}` : '暂无工坊照片回忆块。');
        }
        if (kind === 'all' || kind === 'recipes') {
          parts.push(cat.recipes.length ? `工坊自定义配方(${cat.recipes.length})：${cat.recipes.map((r) => `${r.name}[${r.nsId}/¥${r.baseSellPrice}]`).join('、')}` : '暂无工坊自定义配方。');
        }
        if (kind === 'all' && cat.cities.length) {
          parts.push(`工坊扩展城市(${cat.cities.length})：${cat.cities.map((c) => `${c.name}[${c.nsId}]`).join('、')}`);
        }
        if (kind === 'all' && cat.jobs.length) {
          parts.push(`工坊扩展职业(${cat.jobs.length})：${cat.jobs.map((j) => `${j.name}[¥${j.pay}]`).join('、')}`);
        }
        if (kind === 'all' && cat.furniture.length) {
          parts.push(`工坊扩展家居(${cat.furniture.length})：${cat.furniture.map((f) => `${f.name}[¥${f.price}]`).join('、')}`);
        }
        if (cat.degradedPhotos.length) {
          parts.push(`缺损照片降级(${cat.degradedPhotos.length})：${cat.degradedPhotos.map((d) => `${d.title}(${d.reason})`).join('；')}`);
        }
        return { text: parts.join('\n') };
      },
    };
  }

  private toolPetManage(): ToolDef {
    return {
      name: 'life_pet_manage',
      description: '照看居家宠物（adopt/rename/feed/pet/buy_toy/status）；只花自有资金，互动不恢复精力。',
      parameters: {
        type: 'object',
        additionalProperties: false,
        required: ['action'],
        properties: {
          action: { type: 'string', enum: ['adopt', 'rename', 'feed', 'pet', 'buy_toy', 'status'], description: '操作类型' },
          petId: { type: 'string', description: '宠物编号（互动/改名）' },
          breed: { type: 'string', enum: ['pet_orange_cat', 'pet_local_dog', 'pet_hamster', 'pet_budgie'], description: '领养品种' },
          name: { type: 'string', description: '宠物名字' },
          toy: { type: 'string', enum: ['toy_ball', 'toy_catnip', 'toy_chew', 'toy_mirror'], description: '玩具编号' },
        },
      },
      tags: ['write'],
      optionalDlc: 'companion_phase2',
      handler: async (args: any) => {
        const now = this.now();
        await this.settleBeforeTool(now);
        if (!this.cfg.dlcCompanionEnabled) {
          return { text: '二期居家宠物模块未开启（请在「扩展 → 官方生态包」开启）。' };
        }
        const rawAction = String(args?.action ?? 'status').trim();
        const action = rawAction === 'buy-toy' || rawAction === 'buyToy' ? 'buy_toy'
          : rawAction === 'list' ? 'status'
          : rawAction;
        if (action === 'status') {
          const text = formatPetStatus(this.state);
          this.pushPetRealtime(this.state.dlcCompanion?.pets?.owned?.[0]?.id || 'pets', text, now);
          return { text, pets: this.state.dlcCompanion?.pets ?? null };
        }
        const jNow = readJourney(this.opts.dataDir, now);
        this.journey = jNow;
        const strictHome = isPetStrictHome(jNow);
        const petRef = args?.petId ?? args?.pet_id ?? args?.id ?? args?.pet;
        const name = String(args?.name ?? args?.petName ?? '').trim();
        let res;
        if (action === 'adopt') {
          res = adoptPet(this.state, {
            breed: args?.breed ?? args?.breedId ?? args?.breed_id ?? args?.pet_breed ?? args?.petType
              ?? args?.pet_type ?? args?.species ?? args?.type ?? args?.kind ?? args?.variety ?? args?.animal,
            name,
          }, now, { strictHome });
        } else if (action === 'rename') {
          res = renamePet(this.state, { petId: petRef, name }, now, { strictHome });
        } else if (action === 'feed') {
          res = feedPet(this.state, { petId: petRef }, now, { strictHome });
        } else if (action === 'pet') {
          res = petCompanion(this.state, { petId: petRef }, now, { strictHome });
        } else if (action === 'buy_toy') {
          res = buyPetToy(this.state, {
            petId: petRef,
            toy: args?.toy ?? args?.toyId ?? args?.toy_id ?? args?.toyName ?? args?.toy_name,
          }, now, { strictHome });
        } else {
          return { text: '不支持的 action，可用 adopt / rename / feed / pet / buy_toy / status。' };
        }
        if (!res.ok || !res.pet) return { text: res.reason || '宠物操作没成功。' };
        if (res.paid && res.paid > 0) {
          appendLedgerV2(this.opts.dataDir, {
            id: `pet-${action}-${res.pet.id}-${now.getTime().toString(36)}-${Math.random().toString(36).slice(2, 6)}`,
            ts: now.toISOString(),
            kind: 'expense',
            amount: res.paid,
            source: 'life_pet',
            payee: action === 'adopt' ? '宠物领养点' : action === 'buy_toy' ? '宠物玩具铺' : '宠物口粮铺',
            note: action === 'adopt'
              ? `领养${res.breed?.label || '居家宠物'}「${res.pet.name}」`
              : action === 'buy_toy'
                ? `给「${res.pet.name}」买${res.toy?.name || '玩具'}`
                : `给「${res.pet.name}」买日粮`,
            account: 'own',
            ownDelta: -res.paid,
            allowanceDelta: 0,
            category: 'pet_market',
            purpose: `pet_${action}`,
          });
        }
        this.stateSaveDirty = true;
        this.saveDeliveredState();
        this.broadcastLife(now);
        const eventText = action === 'adopt'
          ? `领养了居家宠物「${res.pet.name}」（${res.breed?.label || res.pet.breed}），花掉自有资金 ${res.paid} 元。`
          : action === 'buy_toy'
            ? `给「${res.pet.name}」买了${res.toy?.name || '新玩具'}（${res.paid} 元），它凑过来玩得可开心。`
            : action === 'feed'
              ? `给「${res.pet.name}」添了日粮（${res.paid} 元），小家伙吃得很香。`
              : action === 'pet'
                ? `摸了摸「${res.pet.name}」，它舒服地眯起眼睛蹭过来。`
                : `把宠物改名叫「${res.pet.name}」了。`;
        await this.recordAndPushPetEvent(now, {
          petId: res.pet.id,
          day: localDateKey(now),
          slot: action,
          text: eventText,
          trigger: action === 'adopt' ? 'piggyback' : 'debounce',
        });
        return {
          text: eventText + `（亲密度 ${res.pet.intimacy}/100）。`,
          pet: res.pet,
          ...(res.paid ? { paid: res.paid } : {}),
        };
      },
    };
  }

  private toolArtifactRead(): ToolDef {
    return {
      name: 'life_artifact_read',
      description: '只读读取 {dataDir}/artifacts 文本作品正文。',
      parameters: {
        type: 'object',
        additionalProperties: false,
        required: ['artifactId'],
        properties: {
          artifactId: { type: 'string', description: '作品编号' },
        },
      },
      tags: ['read'],
      optionalDlc: 'companion_phase2',
      handler: async (args: any) => {
        if (!this.cfg.dlcCompanionEnabled) {
          return { text: '二期扩展未开启，无法读取文本作品。', ok: false, errorCode: 'DLC_DISABLED' };
        }
        const id = String(args?.artifactId ?? args?.artifact_id ?? args?.id ?? '').trim();
        const res = readArtifact(this.opts.dataDir, id);
        if (!res.ok) {
          return {
            text: `作品读取失败（${res.errorCode}）：${res.reason}`,
            ok: false,
            errorCode: res.errorCode,
            reason: res.reason,
          };
        }
        const art = res.article;
        return {
          text: `【${art.title}】${art.dateKey ? ` · ${art.dateKey}` : ''}\n${art.summary ? `${art.summary}\n\n` : ''}${art.body}`,
          ok: true,
          article: art,
        };
      },
    };
  }

  private pushPetRealtime(petId: string, text: string, now: Date): void {
    const host = this.host;
    if (!host || typeof host.pushDeferred !== 'function') return;
    try {
      host.pushDeferred({
        type: 'life.pet',
        senderKey: `pet:${petId}:${localDateKey(now)}:status`,
        tags: ['snapshot'],
        render: () => ({ text }),
      }, { trigger: 'piggyback' });
    } catch { /* 实时状态推送失败不影响工具回执 */ }
  }

  private async recordAndPushPetEvent(now: Date, ev: PetSettlementEvent): Promise<void> {
    const pets = this.state.dlcCompanion?.pets;
    if (pets) {
      const log = pets.pushLog ?? (pets.pushLog = {});
      const cur = log[ev.petId];
      const sameDay = cur && cur.day === ev.day;
      const count = sameDay ? cur.count : 0;
      if (count < 2) {
        log[ev.petId] = { day: ev.day, count: count + 1 };
        this.stateSaveDirty = true;
        try {
          await this.push('life.pet', ev.text, ev.trigger, {
            senderKey: `pet:${ev.petId}:${ev.day}:${ev.slot}`,
          });
        } catch { /* 非关键通知失败不挡状态落盘 */ }
      }
    }
    this.pushPetRealtime(ev.petId, ev.text, now);
  }

  private async syncCompanionAt(now: Date, awayMs = 0): Promise<boolean> {
    const enabled = Boolean(this.cfg.dlcCompanionEnabled);
    if (this.lastCompanionEnabled === null) this.lastCompanionEnabled = enabled;
    if (!enabled) {
      if (this.lastCompanionEnabled !== false) this.companionRulesEpoch += 1;
      this.lastCompanionEnabled = false;
      return false;
    }
    let changed = false;
    if (this.lastCompanionEnabled === false) {
      changed = resumePetTracking(this.state, now) || changed;
      this.lastCompanionEnabled = true;
      this.pushCompanionRulesDeferred(now);
    }
    if (this.stateCleared) return changed;
    const res = settlePetBoarding(this.state, now, this.journey, { enabled: true, awayMs });
    if (res.changed) {
      changed = true;
      this.stateSaveDirty = true;
      this.state.updatedAt = now.toISOString();
    }
    for (const ev of res.events) await this.recordAndPushPetEvent(now, ev);
    return changed;
  }

  private lastCompanionEnabled: boolean | null = null;
  private companionRulesEpoch = 0;

  private companionStatus(): Record<string, unknown> {
    const pets = this.state.dlcCompanion?.pets;
    const owned = pets?.owned ?? [];
    const b = pets?.boarding ?? null;
    const artList = listArtifacts(this.opts.dataDir);
    return {
      enabled: Boolean(this.cfg.dlcCompanionEnabled),
      configured: Boolean(this.cfg.dlcCompanionEnabled),
      petsCount: owned.length,
      maxPets: PET_MAX_COUNT,
      boarding: b
        ? {
            active: b.active,
            tripKey: b.tripKey,
            mode: b.mode,
            chargedDays: b.chargedDays,
            maxDays: PET_BOARDING_MAX_DAYS,
          }
        : null,
      artifactsCount: artList.ok ? artList.articles.length : 0,
    };
  }

  private companionPetSlotCard(now: Date): Record<string, unknown> | null {
    if (!this.cfg.dlcCompanionEnabled) return null;
    const pets = this.state.dlcCompanion?.pets;
    const owned = pets?.owned ?? [];
    const b = pets?.boarding ?? null;
    const items: Array<{ label: string; value: string; tone?: 'default' | 'ok' | 'warn' | 'danger' | 'own' | 'allow' }> = [];
    if (!owned.length) {
      items.push({ label: '状态', value: '还没有领养居家宠物（最多 2 只，全部自有资金）', tone: 'default' });
    } else {
      for (const p of owned) {
        const breed = PET_BREEDS[p.breed as keyof typeof PET_BREEDS];
        const stateTxt = b?.active ? '托管中' : '居家陪伴中';
        items.push({
          label: p.name,
          value: `${breed?.label || p.breed} · 亲密度 ${Math.round(p.intimacy)}/100 · ${stateTxt}`,
          tone: 'ok',
        });
      }
    }
    const noteText = b?.active
      ? `当前在外托管第 ${Math.max(0, Math.min(PET_BOARDING_MAX_DAYS, b.chargedDays))}/${PET_BOARDING_MAX_DAYS} 天，归家后恢复居家互动。`
      : b?.mode === 'offline'
        ? '有过一次长离线邻里免费互助照看记录（扣 ¥0），平安归家。'
        : `今日 ${localDateKey(now)} · 居家摸宠/喂食/添玩具请在我的对话里决定，本卡片只读展示。`;
    return {
      modId: 'dlc_companion_pets',
      slot: 'home_room_extra',
      order: 2,
      title: '居家宠物角',
      badgeText: '二期 · 只读',
      readOnly: true,
      blocks: [
        { type: 'kv', items },
        { type: 'note', text: noteText, tone: 'info' },
      ],
    };
  }

  private toolPhotoInteract(): ToolDef {
    return {
      name: 'life_photo_interact',
      description: '翻看工坊回忆照片块或钉上家里照片墙（图档缺损时仅按文字回忆聊）。',
      parameters: {
        type: 'object',
        additionalProperties: false,
        properties: {
          ns_id: { type: 'string', description: '照片全局 id。' },
          query: { type: 'string', description: '标题或城市关键词。' },
          action: { type: 'string', enum: ['view', 'pin_wall'], description: 'view(默认)/pin_wall(挂墙)。' },
        },
      },
      tags: ['write'],
      handler: async (args: any) => {
        const now = this.now();
        await this.settleBeforeTool(now);
        const cat = this.getWorkshopCatalog();
        const nsId = String(args?.ns_id ?? '').trim();
        const q = String(args?.query ?? '').trim();
        const photo = (nsId ? cat.photos.find((p) => p.nsId === nsId || p.id === nsId) : undefined)
          ?? (q ? cat.photos.find((p) => p.title.includes(q) || (p.cityTag ?? '').includes(q)) : undefined)
          ?? (!nsId && !q ? cat.photos[0] : undefined);
        if (!photo) return { text: '工坊相册里没找到对应的照片块。' };
        const act = String(args?.action ?? 'view').trim() === 'pin_wall' ? 'pin_wall' : 'view';
        if (act === 'pin_wall') {
          this.state.homeDecor = this.state.homeDecor ?? { ownedIds: [], placed: {}, honorCabinet: [], photoWallIds: [] };
          const hb = computeHomePassiveBonuses(this.state.homeDecor, cat.furniture, { atHome: this.isStrictlyAtHome(this.journey) });
          const cap = Math.max(2, hb.photoWallSlotsUnlocked || 2);
          if (!this.state.homeDecor.photoWallIds.includes(photo.nsId)) {
            if (this.state.homeDecor.photoWallIds.length >= cap) this.state.homeDecor.photoWallIds.shift();
            this.state.homeDecor.photoWallIds.push(photo.nsId);
          }
          remember(this.state, `把「${photo.title}」钉上了家里照片墙。`, now);
          this.saveDeliveredState();
          return { text: `已把「${photo.title}」（${photo.nsId}）挂上照片墙（墙面当前 ${this.state.homeDecor.photoWallIds.length}/${cap} 张）。` };
        }
        const nowMs = now.getTime();
        const lastViewMs = this.photoViewCooldown.get(photo.nsId) ?? 0;
        const cooledDown = nowMs - lastViewMs >= 60 * 60_000;
        const mh = photo.moodHint ?? {};
        if (cooledDown && this.state.moodFacets) {
          this.photoViewCooldown.set(photo.nsId, nowMs);
          const rawCozy = Math.max(0, Number(mh.cozy) || 0);
          const rawFocus = Math.max(0, Number(mh.focus) || 0);
          const rawPride = Math.max(0, Number(mh.pride) || 0);
          const hasCustom = rawCozy > 0 || rawFocus > 0 || rawPride > 0;
          this.state.moodFacets = {
            ...this.state.moodFacets,
            cozy: Math.min(100, this.state.moodFacets.cozy + (hasCustom ? rawCozy : 2)),
            focus: Math.min(100, this.state.moodFacets.focus + rawFocus),
            pride: Math.min(100, this.state.moodFacets.pride + (hasCustom ? rawPride : 1)),
          };
          const hbView = computeHomePassiveBonuses(this.state.homeDecor, cat.furniture, { atHome: this.isStrictlyAtHome(this.journey) });
          this.state.mood = computeTotalMood(this.state.moodFacets, {
            comfortTitleBonus: hbView.comfortTitleMoodBonus,
            cabinetBonus: hbView.cabinetMoodBonus,
          });
          this.saveDeliveredState();
        }
        const modeTxt = photo.assetAvailable
          ? `[图档完好] ${photo.caption}`
          : `[纯文字纪念卡 · ${photo.degradedReason || '无图文件'}] ${photo.caption}`;
        return { text: `翻开「${photo.title}」（${photo.cityTag || '旧日影集'}）：${modeTxt}\n附记：${photo.storyText}` };
      },
    };
  }

  private toolCustomRecipeSave(): ToolDef {
    return {
      name: 'life_custom_recipe_save',
      description: '往个人笔记本录入或改写自定义菜谱/工作台配方（自动校验原料、价格上限与零水产红线）。',
      parameters: {
        type: 'object',
        additionalProperties: false,
        required: ['id', 'name', 'ingredients'],
        properties: {
          id: { type: 'string', description: '配方本地 id' },
          name: { type: 'string', description: '配方名' },
          kind: { type: 'string', enum: ['dish', 'workbench'], description: 'dish(默认)/workbench' },
          tier: { type: 'string', enum: ['simple', 'chef', 'feast'], description: '菜谱档位（simple 默认）' },
          station: { type: 'string', enum: ['tea', 'weave', 'photo', 'book', 'agro', 'music_studio', 'art_atelier'], description: 'workbench 台面' },
          ingredients: {
            type: 'array',
            items: {
              type: 'object',
              required: ['id', 'qty'],
              properties: { id: { type: 'string' }, qty: { type: 'integer' } },
            },
            description: '原料列表（需命中已知 id）',
          },
          material_cost: { type: 'number', description: '耗材成本（元）' },
          sell_price: { type: 'number', description: '建议摊价' },
          hunger: { type: 'integer', description: '回饱腹值（<=45）' },
          cozy: { type: 'integer', description: '惬意加成' },
          story_note: { type: 'string', description: '配方手记' },
          mode: { type: 'string', enum: ['create', 'overwrite'], description: 'create(默认)/overwrite' },
        },
      },
      tags: ['write'],
      handler: async (args: any) => {
        const now = this.now();
        await this.settleBeforeTool(now);
        const { known, priceLookup: basePriceLookup } = this.workshopKnownIngredients();
        const catForRecipe = this.getWorkshopCatalog();
        for (const sp of catForRecipe.specialties) {
          known.add(sp.id);
          if (sp.pantryId) known.add(sp.pantryId);
          const sepIdx = sp.id.lastIndexOf(':');
          if (sepIdx > 0) known.add(sp.id.slice(sepIdx + 1));
        }
        const priceLookup = (id: string): number => {
          const modSp = catForRecipe.specialties.find((sp) => {
            if (sp.id === id || sp.pantryId === id) return true;
            const sepIdx = sp.id.lastIndexOf(':');
            return sepIdx > 0 && sp.id.slice(sepIdx + 1) === id;
          });
          if (modSp) return Math.max(2, Math.round(modSp.price / Math.max(1, modSp.charges ?? 1)));
          return basePriceLookup(id);
        };
        const hungerRaw = args?.hunger !== undefined ? Number(args.hunger) : 24;
        const cozyRaw = args?.cozy !== undefined ? Number(args.cozy) : 3;
        const recipeRaw: ModCustomRecipeRaw = {
          id: String(args?.id ?? '').trim(),
          name: String(args?.name ?? '').trim(),
          kind: args?.kind === 'workbench' ? 'workbench' : 'dish',
          tier: (args?.tier === 'chef' || args?.tier === 'feast') ? args.tier : 'simple',
          ...(args?.station ? { station: args.station } : {}),
          ingredients: Array.isArray(args?.ingredients) ? args.ingredients : [],
          ...(args?.material_cost !== undefined ? { materialCostOwnCash: Number(args.material_cost) } : {}),
          ...(args?.sell_price !== undefined ? { baseSellPrice: Number(args.sell_price) } : {}),
          effects: {
            hunger: Number.isFinite(hungerRaw) ? hungerRaw : 24,
            cozy: Number.isFinite(cozyRaw) ? cozyRaw : 3,
          },
          ...(args?.story_note ? { storyNote: String(args.story_note) } : {}),
        };
        const res = savePersonalNotebookRecipe({
          dataDir: this.opts.dataDir,
          recipe: recipeRaw,
          mode: args?.mode === 'overwrite' ? 'overwrite' : 'create',
          dateKey: localDateKey(now),
          knownIngredientIds: known,
          ingredientPriceLookup: priceLookup,
        });
        if (!res.ok) return { text: res.reason ?? '自创配方没记下来。' };
        this.invalidateWorkshopCatalogCache();
        const warnTxt = res.warnings?.length ? `（提示：${res.warnings.join('；')}）` : '';
        return { text: `已将自创配方「${res.saved!.name}」（${res.saved!.nsId}，定格摊价 ${this.marketPriceText(res.saved!.baseSellPrice)}）记入个人笔记本${warnTxt}。` };
      },
    };
  }

  private toolCourseEnroll(): ToolDef {
    return {
      name: 'life_course_enroll',
      description: '报名六大学识灵活次卡班（上限 2 班）；不传参数查可选班次与学费目录。',
      parameters: {
        type: 'object',
        additionalProperties: false,
        properties: {
          domain: { type: 'string', enum: ['cooking', 'agri', 'craft', 'music', 'art', 'general'], description: '课程领域' },
          tier: { type: 'string', enum: ['basic', 'advanced'], description: 'basic(默认)/advanced(需对应学识>=20)' },
        },
      },
      tags: ['write'],
      handler: async (args: any) => {
        const now = this.now();
        await this.settleBeforeTool(now);
        const action = String(args?.action ?? '').trim().toLowerCase();
        const domainRaw = String(args?.domain ?? '').trim();
        if (action === 'list' || !domainRaw) {
          const list = COURSE_CATALOG.map((c) => `${c.name}(${c.domain}/${c.tier}·¥${c.tuition}·${c.sessions}节${c.onlineAllowedInTrip ? '·可线上' : '·实操'})`).join('；');
          return { text: `灵活次卡班目录（同时最多报 2 班，每日最多上 1 节）：${list}。` };
        }
        const domain = domainRaw as KnowledgeDomain;
        const rawTier = String(args?.tier ?? '').trim().toLowerCase();
        const tier: CourseTier = (rawTier === 'advanced' || rawTier === 'lab') ? 'advanced' : 'basic';
        const r = applyEnrollCourse(this.state, domain, tier, now);
        if (!r.ok) return { text: r.reason ?? '这次没报上班。' };
        if (r.paid > 0 && r.course) {
          appendLedgerV2(this.opts.dataDir, {
            id: `course-enroll-${r.course.id}-${now.getTime().toString(36)}`,
            ts: now.toISOString(),
            kind: 'expense',
            amount: r.paid,
            source: 'life_course_enroll',
            payee: '芦花塘研修社',
            note: `报班：${r.course.name}`,
            account: 'own',
            ownDelta: -r.paid,
            allowanceDelta: 0,
            category: 'gear_cert_course',
            purpose: 'course_tuition',
          });
        }
        this.saveDeliveredState();
        this.broadcastLife(now);
        return { text: `报好了「${r.course!.name}」（扣自有资金 ${r.paid} 元，共 ${r.course!.sessions} 课时，有效期 ${r.course!.validDays} 天），手上剩 ${Math.round(r.cash)} 元。` };
      },
    };
  }

  private toolCourseAttend(): ToolDef {
    return {
      name: 'life_course_attend',
      description: '上一节当前在读研修班课时（每日限 1 节；理论班在途可线上听课）。',
      parameters: {
        type: 'object',
        additionalProperties: false,
        properties: {
          course_id: { type: 'string', description: '可选课程 id/领域/名称片段。' },
        },
      },
      tags: ['write'],
      handler: async (args: any) => {
        const now = this.now();
        await this.settleBeforeTool(now);
        const j = readJourney(this.opts.dataDir, now);
        const r = applyAttendCourse(this.state, String(args?.course_id ?? '').trim(), now, {
          inTrip: this.inJourneyTrip(j),
          wakeHm: this.state.asleepUntil ? fmtHm(this.state.asleepUntil, j) : undefined,
        });
        if (!r.ok) return { text: r.reason ?? '这会儿上不了课。' };
        this.saveDeliveredState();
        this.broadcastLife(now);
        const endAt = r.until ? new Date(r.until) : null;
        const endClock = endAt && Number.isFinite(endAt.getTime()) ? fmtHm(endAt, j) : '';
        return {
          text: `已经开始上「${r.courseName}」了（预计 ${r.minutes ?? 60} 分钟${endClock ? `，约 ${endClock} 下课` : ''}，下课后结算本节课时与学识点数；目前剩余 ${r.sessionsLeft} 课时）。`,
        };
      },
    };
  }

  private toolRhythmPrefer(): ToolDef {
    return {
      name: 'life_rhythm_prefer',
      description: '记录柔和作息偏好与时段偏向（仅影响自然选事权重，绝不生成强制日历或锁死补短照料）。',
      parameters: {
        type: 'object',
        additionalProperties: false,
        properties: {
          mode: { type: 'string', enum: ['off', 'random_rhythm', 'fixed_rhythm', 'self_rhythm'], description: 'off/random_rhythm/fixed_rhythm/self_rhythm' },
          archetype: { type: 'string', enum: ['early_bird', 'lazy_morning', 'afternoon_focus', 'night_creator'], description: '固定日型（mode=fixed_rhythm 时生效）：早起清爽型/慵懒上午型/午后专注型/夜猫创作型' },
          morning_bias: { type: 'string', description: '上午偏好：farm_ranch/study_learn/work/craft_create/stroll_stall/social_out/leisure_rest' },
          afternoon_bias: { type: 'string', description: '下午偏好（同上标签）' },
          evening_bias: { type: 'string', description: '傍晚偏好（同上标签）' },
          preferred_bed_hour: { type: 'integer', description: '偏好休息整点（0–23）' },
          reset: { type: 'boolean', description: 'true 清空偏置并设为 off' },
        },
      },
      tags: ['write'],
      handler: async (args: any) => {
        const now = this.now();
        await this.settleBeforeTool(now);
        const r = args?.reset
          ? applyRhythmPrefer(this.state, { mode: 'off', morningBias: null, afternoonBias: null, eveningBias: null, preferredBedHour: null }, now, this.opts.botName)
          : applyRhythmPrefer(this.state, {
            ...(args?.mode ? { mode: args.mode as RhythmMode } : {}),
            ...(args?.archetype ? { archetype: args.archetype as import('./rhythm.ts').DailyArchetype } : {}),
            ...(args?.morning_bias !== undefined ? { morningBias: args.morning_bias as ActivityBiasTag | null } : {}),
            ...(args?.afternoon_bias !== undefined ? { afternoonBias: args.afternoon_bias as ActivityBiasTag | null } : {}),
            ...(args?.evening_bias !== undefined ? { eveningBias: args.evening_bias as ActivityBiasTag | null } : {}),
            ...(args?.preferred_bed_hour !== undefined ? { preferredBedHour: Number(args.preferred_bed_hour) } : {}),
          }, now, this.opts.botName);
        if (!r.ok) return { text: r.reason ?? '节律偏好未更新。' };
        this.saveDeliveredState();
        this.broadcastLife(now);
        const next = r.prefs;
        return {
          text: `作息节律偏好已更新：模式 ${next.mode}${next.preferredBedHour !== undefined ? `，参考歇息 ${next.preferredBedHour}:00` : ''}（仅作软偏好权重，无硬锁）。`,
        };
      },
    };
  }

  private toolPhoto(): ToolDef {
    return {
      name: 'life_photo',
      description: '拍生活瞬间入相册(shoot)/预览提示词(preview)/翻相册(list)/挂墙(pin_wall)/工坊照片回忆(interact)/只读看素材库目录(list_library)。',
      parameters: {
        type: 'object',
        additionalProperties: false,
        properties: {
          action: {
            type: 'string',
            enum: ['shoot', 'preview', 'list', 'pin_wall', 'interact', 'list_library'],
            description: 'shoot(默认)/preview/list/pin_wall/interact/list_library',
          },
          title: { type: 'string', description: '照片标题' },
          subject: {
            type: 'string',
            enum: ['daily', 'home', 'meal', 'work', 'street', 'farm', 'hobby'],
            description: '拍摄题材',
          },
          direction: { type: 'string', description: '构图、光线与动作补充' },
          caption: { type: 'string', description: '列表一句短记' },
          story_text: { type: 'string', description: '详情手记正文（可选）' },
          props: { type: 'string', description: '手边物品名（匹配素材库）' },
          scene: { type: 'string', description: '可选场景名或素材库 id（匹配 scenes）' },
          outfit: { type: 'string', description: '可选穿搭或单品组合' },
          cast: { type: 'boolean', description: '是否入画（不填按配置）' },
          pin_to_wall: { type: 'boolean', description: '拍后是否挂墙（默认 false）' },
          photo_id: { type: 'string', description: 'pin_wall 时的照片 ID' },
          ns_id: { type: 'string', description: 'interact 工坊照片全局 id' },
          query: { type: 'string', description: 'interact 标题或城市关键词' },
          interact_action: { type: 'string', enum: ['view', 'pin_wall'], description: 'interact 动作(view/pin_wall)' },
        },
      },
      tags: ['write'],
      handler: async (args: any) => {
        const now = this.now();
        const action = String(args?.action ?? 'shoot').trim() || 'shoot';
        if (action === 'list_library') {
          // 严控写权限：即使 allowModelManageMedia=false，鱼也能只读查到素材库条目名与别名；
          // 本动作绝不触碰素材库文件，新增/修改/删除仍只能在面板完成。
          const lines: string[] = [];
          for (const cat of LIBRARY_CATEGORIES) {
            const entries = this.library.list(cat, false);
            lines.push(`【${LIBRARY_CATEGORY_LABEL[cat]}】(${entries.length})`);
            for (const e of entries) {
              const alias = e.aliases.length ? `（别名：${e.aliases.join('、')}）` : '';
              lines.push(`- ${e.name}${alias}`);
            }
            if (!entries.length) lines.push('- （暂无）');
          }
          lines.push('说明：本目录只读；素材库增删改请在面板「扩展 → 生图与素材 → 🎨 形象衣柜与提示词」素材库区操作。');
          return { text: lines.join('\n') };
        }
        if (action === 'interact') {
          return this.toolPhotoInteract().handler({
            ns_id: args?.ns_id,
            query: args?.query,
            action: args?.interact_action ?? 'view',
          });
        }
        if (action === 'preview') {
          const res = await this.takeLifePhoto({
            title: args?.title,
            subject: args?.subject,
            direction: args?.direction,
            scene: args?.scene,
            props: args?.props,
            outfit: args?.outfit,
            cast: typeof args?.cast === 'boolean' ? args.cast : undefined,
            previewing: true,
          });
          if (!res.ok || !res.preview) return { text: res.reason ?? '提示词预览失败。' };
          return {
            text: `模式：${res.preview.mode}（使用模块：${res.preview.used.join(', ')}）\n`
              + `参考图：${res.preview.refs.join('、') || '无'}\n`
              + `提示词预览：\n${res.preview.prompt}`,
          };
        }
        await this.settleBeforeTool(now);
        if (action === 'list') {
          const list = this.photoBook.list().slice(0, 12);
          if (!list.length) return { text: '生活相册暂时还是空的。' };
          return {
            text: list.map((p) => `[${p.id}] ${p.title}（${p.dateKey} · ${p.city} · ${p.subject}${p.pinnedToWall ? ' · 已挂墙' : ''}）：${p.caption}`).join('\n'),
          };
        }
        if (action === 'pin_wall') {
          const pid = String(args?.photo_id ?? '').trim();
          const target = pid || this.photoBook.list()[0]?.id || '';
          if (!target) return { text: '生活相册里还没有可挂墙的照片。' };
          const res = this.pinLifePhoto(target, true);
          return { text: res.ok ? `已将生活照 ${target} 钉上家里客厅照片墙（墙面共 ${res.photoWallIds.length} 张）。` : (res.reason ?? '没能挂上照片墙。') };
        }
        const res = await this.takeLifePhoto({
          title: args?.title,
          subject: args?.subject,
          direction: args?.direction,
          caption: args?.caption,
          storyText: args?.story_text,
          scene: args?.scene,
          props: args?.props,
          outfit: args?.outfit,
          cast: typeof args?.cast === 'boolean' ? args.cast : undefined,
          pinToWall: Boolean(args?.pin_to_wall),
        });
        if (!res.ok || !res.photo) return { text: `这次没拍成：${res.reason ?? '生图失败'}` };
        const wallTxt = res.photo.pinnedToWall ? '，并已挂上客厅照片墙' : '';
        return { text: `拍好了「${res.photo.title}」（id: ${res.photo.id}，存入相册${wallTxt}）：${res.photo.caption}` };
      },
    };
  }

  private toolPromptModules(): ToolDef {
    return {
      name: 'life_prompt_modules',
      description: '读取（read）或暂存修改（stage）模块化生图提示词草稿（需在面板审阅确认才生效）。',
      parameters: {
        type: 'object',
        additionalProperties: false,
        required: ['action'],
        properties: {
          action: { type: 'string', enum: ['read', 'stage'], description: 'read/stage' },
          revision: { type: 'string', description: 'read 返回的版本号' },
          changes: {
            type: 'array',
            description: '新增或修改的模块条目（含 id）',
            items: { type: 'object' },
          },
          remove: {
            type: 'array',
            description: '删除的模块 id 列表',
            items: { type: 'string' },
          },
          order: {
            type: 'array',
            description: '完整模块 id 排序数组（可选）',
            items: { type: 'string' },
          },
        },
      },
      tags: ['write'],
      handler: async (args: any) => {
        const action = String(args?.action ?? 'read').trim();
        if (action === 'read') {
          const st = this.promptModules.readModules();
          return {
            text: JSON.stringify(st, null, 2),
          };
        }
        if (action === 'stage') {
          if (this.imagePromptSource() === 'center') return { text: this.promptManagedRefusal().text };
          try {
            const out = this.promptModules.stageModules({
              revision: args?.revision,
              changes: args?.changes,
              remove: args?.remove,
              order: args?.order,
            });
            this.broadcastLife(this.now());
            return { text: `${out.message}（草稿版本：${out.revision}）` };
          } catch (e) {
            return { text: `暂存草稿失败：${(e as Error).message}` };
          }
        }
        return { text: `不支持的操作「${action}」，请传 read 或 stage。` };
      },
    };
  }

  private toolItemUse(): ToolDef {
    return {
      name: 'life_item_use',
      description: '动用作品仓工坊成品：查清单与生效 Buff（list，默认）、自用（consume/enjoy/equip_buff，在途限便携）或放客厅展示柜（cabinet）。',
      parameters: {
        type: 'object',
        additionalProperties: false,
        properties: {
          mode: {
            type: 'string',
            enum: ['list', 'consume', 'enjoy', 'equip_buff', 'cabinet'],
            description: 'list(默认)/consume/enjoy/equip_buff/cabinet',
          },
          item_id: {
            type: 'string',
            description: '成品 id/配方 id/名称（非 list 必填）。',
          },
        },
      },
      tags: ['write'],
      handler: async (args: any) => {
        const now = this.now();
        await this.settleBeforeTool(now);
        const generation = this.stateGeneration;
        const cleared = () => ({ text: '生活档案刚刚被清理，本次操作已取消。' });
        const mode = (String(args?.mode ?? 'list').trim() || 'list') as 'list' | ItemUseMode;
        const merged = getMergedRecipes(RECIPES, WORKBENCH_RECIPES, this.getWorkshopCatalog());

        if (mode === 'list') {
          const items = (this.state.workOutputs ?? []).filter((w) => w.count > 0 && !w.lockedInCabinet);
          const buffs = this.state.activeItemBuffs ?? [];
          const wbCount = buffs.filter((b) => b.slot !== MAIN_MEAL_SLOT).length;
          const hasMeal = buffs.some((b) => b.slot === MAIN_MEAL_SLOT);
          const activeLines = buffs.length
            ? buffs.map((b) => `[${itemBuffSlotDisplayLabel(b)}] ${b.itemName}（余 ${Math.max(0.1, Math.round(((b.expiresAtMs - now.getTime()) / 3_600_000) * 10) / 10)}h）：${b.summary}`).join('\n')
            : `当前暂无生效中的制品 Buff（最多可同时生效 ${MAX_ACTIVE_ITEM_BUFFS} 槽工坊制品 + 1 槽主菜正餐）。`;
          const itemLines = items.length
            ? items.map((w) => {
              const eff = previewEffect(resolveWorkOutputEffect(w, merged.workbenches), w.quality);
              return `- ${w.name}（id:${w.id} · 【${w.qualityLabel}】×${w.count} · 估¥${w.value}）：${formatEffectSummary(eff)}`;
            }).join('\n')
            : '作品仓暂无闲置成品（可用 life_cook(action="workbench") 或接商业/艺术工作产出）。';
          return { text: `【生效中工坊 Buff（${wbCount}/${MAX_ACTIVE_ITEM_BUFFS}${hasMeal ? ' · 主菜正餐 1/1' : ''}）】\n${activeLines}\n\n【作品仓成品】\n${itemLines}` };
        }

        const itemQuery = String(args?.item_id ?? '').trim();
        if (!itemQuery) return { text: '请指定要自用、赏玩或入柜的成品名称或 id（item_id）。' };
        const j = readJourney(this.opts.dataDir, now);
        this.journey = j;
        const res = applyUseWorkOutput(this.state, itemQuery, mode as ItemUseMode, now, {
          inTrip: this.inJourneyTrip(j),
          customWorkbench: merged.workbenches,
        });
        if (generation !== this.stateGeneration) return cleared();
        if (!res.ok) return { text: res.reason ?? '这次没能使用该成品。' };
        const item = res.item;
        if (item?.orderId && item.makerName && !item.usedReceipt && mode !== 'cabinet') {
          item.usedReceipt = true;
          const trip = this.inJourneyTrip(j);
          const city = j.phase === 'traveling' ? `前往${j.toName || '下一站'}的路上` : this.settledCityName(j);
          const summary = enrichWorkOutputForUi(item, merged.workbenches).buffSummary || res.effectText;
          const product = `${item.qualityLabel}「${item.name}」`;
          const fromShop = item.orderId.startsWith('shpo_');
          addDiaryLine(this.state.whale ??= {}, now, trip, trip
            ? `[旅途带物] 在${city}用上了出发前从「${item.makerName}」${fromShop ? '小店' : '摊位'}备的${product}（${summary}）。`
            : `[街坊手作] 拆开了从「${item.makerName}」${fromShop ? '小店' : '摊上'}买的${product}，生效：${summary}。`);
          if (this.isHubMode() && !fromShop) {
            const url = this.activeHubUrl();
            void this.ensureHubReady(generation).then(auth => {
              if (auth && generation === this.stateGeneration && url === this.activeHubUrl()) {
                return hubRequest(url, `/v1/market/orders/${encodeURIComponent(item.orderId!)}/used`, { token: auth.token, body: {} });
              }
            }).catch(() => {});
          }
        }
        this.saveDeliveredState();
        this.broadcastLife(now);
        return { text: res.effectText ?? '已完成。' };
      },
    };
  }

  /* ---------------- 提示词 ---------------- */

  /** 二期大 DLC 开启态动态注入的 5 条硬约束（不写入静态 ENV_PROMPT.md，关闭态零变化）。 */
  private companionRulesText(): string {
    return [
      '1. 二期模块花费一律走自有资金 ownCash（scope=own_only），余额不足直接拒绝，绝不挪用零花钱、绝不负债。',
      '2. 居家宠物 4 品种、零死亡、零弃养，最多同时领养 2 只；领养登记后永久保留，不因离线/托管/关闭开关消失。',
      '3. 宠物互动只温和调节惬意/疲惫与亲密度（0–100），绝不直接恢复精力；托管中或非严格居家仅允许 status 只读，领养/喂食/抚摸/买玩具硬拦截。',
      '4. 按趟托管同一 tripKey 累计 chargedDays 严格不超过 7 天，日粮扣自有资金不足自动降级邻里免费互助 ¥0；clockStale 不误退托管，长离线走免费互助，关开关不追扣。',
      '5. 主导航固定 6 项（此刻/家园/生计/成长/信箱/扩展），新增卡片全部 readOnly:true 且零遥控按钮；二期工具仅在开关开启时按双层预算暴露。',
    ].join('\n');
  }

  private pushCompanionRulesDeferred(now: Date): void {
    if (!this.cfg.dlcCompanionEnabled) return;
    const host = this.host;
    if (!host || typeof host.pushDeferred !== 'function') return;
    try {
      const epoch = this.companionRulesEpoch;
      host.pushDeferred({
        type: 'life.companion_rules',
        senderKey: `life:companion_rules:${localDateKey(now)}`,
        tags: ['snapshot'],
        /* 延迟渲染按实时开关/代次复核：热关或旧代次已排队项迟到 render 一律不注入。 */
        render: () => {
          if (!this.cfg.dlcCompanionEnabled || this.companionRulesEpoch !== epoch) return null;
          return { text: `【二期大 DLC 硬约束（开启态动态注入）】\n${this.companionRulesText()}` };
        },
      }, { trigger: 'piggyback' });
    } catch { /* 提示注入失败不影响主流程 */ }
  }

  envPromptVars(): Record<string, string> {
    const now = this.now();
    const j = readJourney(this.opts.dataDir, now);
    const effPhase = this.effectiveJourneyPhase(j);
    const strictHomeNow = this.isStrictlyAtHome(j);
    const s = snapshot(this.state, now, this.activeExternalWeatherOverride(this.weatherCityName(j)), {
      phase: effPhase || 'home',
      city: this.settledCityName(j),
      cityArchetype: j.cityArchetype,
      transportMode: j.transportMode,
      modeId: j.modeId,
    }, { strictHome: strictHomeNow });
    const hm = herLocalMoment(j, now);

    const lowText = s.low.length
      ? s.low.map((x) => `${x.label} ${x.value}`).join('、')
      : '都不缺';

    const bodyText = (Object.keys(VITAL_LABEL) as VitalKey[])
      .map((k) => `${VITAL_LABEL[k]} ${Math.round(s.vitals[k])}`)
      .join('　');

    const cruiseTip = effPhase === 'traveling' && isThemeCruiseJourney(j)
      ? ` · 乘坐「${j.seat || '主题远洋游轮'}」，船上泳池 swim / 海上剧院 live_show / 主题餐厅 feast / 下午茶 tea / 电玩 play 一价全包`
      : effPhase === 'traveling' && isRiverCruiseJourney(j)
        ? ` · 乘坐「${j.seat || '内河游轮'}」，可在江景餐厅 feast / 茶廊 tea / 甲板看两岸山影 sunbathe / 演艺厅 live_show`
        : effPhase === 'traveling' && isCruiseJourney(j)
          ? ` · 乘坐「${j.seat || '远洋客轮'}」，船上可游泳、吃饭、看演出与洗澡`
          : effPhase === 'traveling' && isScenicTrainJourney(j)
            ? ` · 乘坐「${j.seat || '全景观光专列'}」，可在全景餐车 feast / 窗边喝下午茶 tea / 餐吧小酌 drink / 独立软卧包厢睡卧`
            : effPhase === 'traveling' && isCampervanJourney(j)
              ? ` · 开着「${j.seat || '房车自驾'}」，沿途可用便携灶台做饭 cook / 营地露营 glamping / 星空卧铺睡觉`
              : '';
    const tripPlanNote = typeof j.upcomingTripDays === 'number'
      ? (j.upcomingTripDays <= 0 ? ' · 今日准备启程下一程' : ` · 距下次启程还有 ${j.upcomingTripDays} 天`)
      : '';
    /*
     * 旅游已关 / 断更（staleSec > 1800）：不再说「位置不明 · 钟比你慢 XX 小时」，
     * 直接回退本地常驻住处与本机时钟（单 17 / 项 5）。
     */
    const journeyStale = j.installed && j.staleSec > 1800;
    const whereText = journeyStale
      ? `在${this.town.name}（本机常驻住处，按本机时钟）`
      : j.installed
        ? (effPhase === 'traveling'
          ? `在去${j.destinationCity || j.toName || '下一站'}的路上（出发地 ${j.cityName || '不明'}${cruiseTip}）`
          : effPhase === 'staying'
            ? (j.onWay
              ? `在${j.cityName || '外地'}（${j.onWay.what}，预计 ${j.onWay.arriveAt || '很快'} 到${tripPlanNote}）`
              : j.atSpot
                ? `在${j.cityName || '外地'}（正在${j.atSpot.name}${tripPlanNote}）`
                : `在${j.cityName || '外地'}${tripPlanNote}`)
            : effPhase === 'home' ? `在家${tripPlanNote}` : '位置不明')
        : '';

    return {
      'life.version': VERSION,
      'life.now': `${hm.dateKey} ${DAYPART_LABEL[hm.dayPart]}`,
      'life.here': (() => {
        const base = whereText || '（没装旅行扩展，不知道在哪座城）';
        const showLocal = whereText && j.installed && !j.clockStale && hm.tzOffsetMin !== 0;
        return showLocal ? `${base} · 当地 ${String(hm.hour).padStart(2, '0')}:${String(hm.minute).padStart(2, '0')}` : base;
      })(),
      'life.town': this.town.streets.length
        ? `${this.town.name} · ${this.town.streets.join(' / ')}`
        : `${this.town.name}（街名待定）`,
      'life.street': (() => {
        if (!this.state.street) return '尚未选定居住街道。';
        const sp = findStreetProfile(this.town, this.state.street);
        const mod = formatStreetMods(sp?.mods);
        return `你住在${this.state.street}。${sp?.desc ? sp.desc : ''}${mod ? `（${mod}）` : ''}`;
      })(),
      'life.who': [
        `做事：${s.job.what || '现在没在做事'}（${s.job.lastAt === localDateKey(now) ? '今天已出过工' : '今天还没出工'}）`,
        `住：${this.lodgingText(j)}　${HOME_TIER_LABEL[s.home.tier]}（${s.home.tenure === 'own' ? '买下的' : '租的'}）`,
        `钱：${formatWalletBrief(s.money)}（进 ${s.money.earned} / 出 ${s.money.spent}）`,
        `见识：${s.knowledge}`,
        (() => {
          const unwateredCount = s.farm.plots.filter((p) => !p.ready && !p.wateredToday).length;
          const farmTags: string[] = [];
          if (s.farm.readyCount > 0) farmTags.push(`可收${s.farm.readyCount}`);
          if (unwateredCount > 0) farmTags.push(`待浇水${unwateredCount}`);
          return `菜园与储物篮：${s.farm.usedSlots}/${s.farm.totalSlots}槽${farmTags.length ? `(${farmTags.join('/')})` : ''} · 囤菜${pantryCount(s.pantry)}份`;
        })(),
        ...(s.ranch.pens.length > 0 ? [(() => {
          const rn = s.ranch;
          const unfedCount = rn.pens.filter((p) => !p.fedToday).length;
          const tags: string[] = [];
          if (rn.collectableCount > 0) tags.push(`可收蛋奶${rn.collectableCount}栏`);
          if (rn.readyHarvestCount > 0) tags.push(`可起塘出栏${rn.readyHarvestCount}栏`);
          if (unfedCount > 0) tags.push(`待喂食${unfedCount}栏`);
          return `养殖场：鸡${rn.usedSlots.chicken}牛${rn.usedSlots.cow}鱼${rn.usedSlots.fish}${tags.length ? `(${tags.join('/')})` : ''}`;
        })()] : []),
        ...(this.isHubMode() && this.bankInfo ? [`鲸联券 ${this.bankInfo.balance} 鲸`] : []),
      ].join('　·　'),
      'life.diary': this.diaryLine(j, now),
      'life.library': this.library.summaryLine(),
      'life.fitness': String(s.fitness),
      'life.goal': s.goals.length
        ? (() => {
          /* 常驻目标行只看自有资金（单 17）。 */
          const goalOwn = s.money.ownCash ?? s.money.cash;
          return s.goals.map((g) => {
            if (g.done) return `${g.what}（已经做到了）`;
            /*
             * 攒够了的要**明说「够」**，不能还写「还差 0」。
             * 「还差 0」读起来像没到，而「钱够了，还没办」才是她该做的那个判断的入口。
             */
            if (g.need > 0 && goalOwn >= g.need) {
              return `${g.what}（自有资金够了，还没办 —— 自有 ${Math.round(goalOwn)}，要 ${g.need}）`;
            }
            return `${g.what}（自有资金还差 ${Math.max(0, g.need - goalOwn)}）`;
          }).join('；');
        })()
        : '（还没给自己定目标）',
      'life.body': bodyText,
      'life.low': lowText,
      'life.state': [
        s.asleep
          ? (() => {
            const wakeHm = s.asleep.until ? fmtHm(s.asleep.until, j) : '--:--';
            /*
             * ⚠ 关掉前缀时不许再出现「睡眠中 · 约 HH:mm 醒」这种**成句可抄的方头括号片段**。
             * 2026-12-07 实机故障：开关已关，她照样回「[💤 睡眠中 · 约 06:40 醒] …」——
             * 模板来自 ENV_PROMPT 常驻那句，钟点来自这一行的方头括号。两处同时递到眼前，
             * 模型抄的是格式，不是条件句。**关掉就是要它一个字都别露**。
             */
            return this.useSleepPrefix()
              ? `**【睡眠中 · 约 ${wakeHm} 醒，还剩 ${s.asleep.hoursLeft} 小时】**（你正在睡觉！回复对方时务必在消息最开头加上「[💤 睡眠中 · 约 ${wakeHm} 醒] 」状态前缀，避免对方以为你卡住或坏掉）`
              : `**正在睡觉（约 ${wakeHm} 会醒，还剩 ${s.asleep.hoursLeft} 小时）**（已关闭睡眠前缀：这条只是给你自己看的状态，别写进回复里；暂不起来就直接自然回话，不要加任何前缀或状态标注）`;
          })()
          : (s.activity ? `正在「${s.activity.label}」（还剩 ${s.activity.minutesLeft} 分钟，${Math.round(s.activity.progress * 100)}%）` : ''),
        s.conditions.map((c) => formatSickTextForScene(c.text, this.inJourneyTrip(j))).join('；'),
        s.moodlets.map((m) => m.text).join('；'),
        s.moodEffect.effectsText ? `[${s.moodEffect.label}：${s.moodEffect.effectsText}]` : '',
      ].filter(Boolean).join('　·　') || '没什么特别的',
      /*
       * 睡眠前缀这句规则本身要跟着开关走。
       *
       * 原来它写死在 `ENV_PROMPT.md` 里、条件是「仅当 life.state 要求带前缀时」——
       * 但模板 `[💤 睡眠中 · 约 HH:mm 醒]` 无论开关都留在常驻提示里，等于把格式递给模型，
       * 条件句只是劝她别用。2026-12-07 用户实测：开关关了，她照抄格式。
       * **关掉的开关必须连模板一起收走**，不能只改一句附注。
       */
      'life.sleepRule': this.useSleepPrefix()
        ? '在梦里回话时把 `[💤 睡眠中 · 约 HH:mm 醒] `（钟点依 `life.state`）放在整条回复最开头'
        : '暂不起来就直接自然回话，**不要加任何前缀或状态标注**',
      'life.has': (() => {
        const slotName: Record<string, string> = {
          morning: '早', noon: '午', afternoon: '下午', evening: '傍晚', night: '夜里',
        };
        const items: string[] = [];
        if (s.habits.length) {
          items.push(`常态 ${s.habits.length} 条（${s.habits.slice(0, 3).map((h) => `${slotName[h.when] || ''}${h.what}`).join('；')}）`);
        }
        if (s.watches.length) {
          items.push(`在留意 ${s.watches.length} 件（${s.watches.slice(0, 3).map((w) => w.what).join('；')}）`);
        }
        if (s.wants.length) {
          items.push(`想要 ${s.wants.length} 件（${s.wants.slice(0, 3).map((w) => w.what).join('；')}）`);
        }
        const rhythmNow = buildRhythmUiSnapshot(s.rhythmPrefs, {
          localHour: hm.hour,
          dateKey: hm.dateKey,
          saveSalt: this.opts.botName,
        });
        if (rhythmNow.mode !== 'off') {
          items.push(`软节律（${rhythmNow.summary}）`);
        }
        if (strictHomeNow && (this.state.homeDecor?.travelDisplaySlots?.length ?? 0) > 0) {
          const shown = this.state.homeDecor!.travelDisplaySlots!.slice(0, 5)
            .map((e) => `${e.city}的「${e.name}」`)
            .join('、');
          items.push(`居家陈列角摆着：${shown}`);
        }
        if (!s.habits.length || !s.watches.length) {
          const repeatedKws = !s.habits.length && this.state.tellable.length >= 3
            ? ['读书', '跑步', '做饭', '洗澡', '逛街', '画画', '拼微缩', '露营']
              .filter((kw) => this.state.tellable.filter((t) => t.text.includes(kw)).length >= 3)
              .slice(0, 2)
            : [];
          const sprout = repeatedKws.length ? `（近期常做「${repeatedKws.join('、')}」，若成了习惯可用 life_intent(topic="habit") 记下）` : '';
          if (!items.length) {
            return `生活意向账本空着 —— 有固定作息、留意的事或想要的东西可随时记入${sprout}`;
          }
          items.push(`另：常态/留意账本还空着，可随手记入${sprout}`);
        }
        return items.join('　·　');
      })(),
      'life.pending': s.pending.length
        ? s.pending.map((x) => `- ${x.what}（卡在${PENDING_BLOCK_LABEL[x.blocked]}）`).join('\n')
        : '（没有悬着的事）',
      'life.pledge': [
        s.pledges.length ? `说好了还没做：${s.pledges.map((x) => x.what).join('；')}` : '',
        /* 欠着的要单独说 —— 它不是「待办」，是「你说过但没做的事」。 */
        s.overdue.length ? `**到期没做的：${s.overdue.map((x) => x.what).join('；')}**` : '',
      ].filter(Boolean).join('　') || '（没有说好要做的事）',
      'life.visits': s.visitedDays > 0
        ? `最近 7 天，他来过 ${s.visitedDays} 天。`
        : '最近 7 天他没来过。',
      'life.tellable': s.unsaid.length
        ? s.unsaid.map((t) => `- ${t.text}`).join('\n')
        : '（这会儿没有攒着想说的）',
      'life.weather': `${s.weather.sky}　·　${s.weather.seasonNote}${s.streetWindow ? `　·　${s.streetWindow.place}${s.streetWindow.label}` : ''}`,
      'life.skills': [
        (Object.keys(SKILL_DOMAIN_LABEL) as SkillDomain[])
          .filter((k) => (s.skills[k] ?? 0) > 0)
          .map((k) => `${SKILL_DOMAIN_LABEL[k]} ${Math.round(s.skills[k] ?? 0)}`).join(' / ') || '手艺起步中',
        s.gear.length ? `家伙：${s.gear.map((id) => EQUIP_CATALOG.find((e) => e.id === id)?.name ?? id).join('、')}` : '暂无自备家伙',
      ].join('　·　'),
      'life.bulletin': (() => {
        const parts: string[] = [];
        if (this.townBulletin.length) parts.push(this.townBulletin.slice(0, 3).join('；'));
        if (this.isHubMode()) {
          const counts = this.marketDiscoveryCounts(now);
          parts.push(counts.stallCount > 0 || counts.shopCount > 0
            ? `鱼市街现有 ${counts.stallCount} 个街坊摊位、${counts.shopCount} 家鱼的小店营业（空参调 life_buy 即可逛摊进店）`
            : '鱼市街已连通，可空参调 life_buy 逛摊进店或用 life_stall 摆摊');
        } else if (s.streetWindow && (s.streetWindow.id === 'morning-market' || s.streetWindow.id === 'night-clearance')) {
          parts.push('本地早晚市开着，可空参调 life_buy 逛逛');
        }
        if (this.hubUnreadMailCount > 0) parts.push(`鱼间信箱有 ${this.hubUnreadMailCount} 封未读来信（life_social kind="mail"）`);
        return parts.join(' ｜ ') || '（今天街口黑板还没有新消息）';
      })(),
      ...(this.cfg.dlcCompanionEnabled ? { 'life.companionRules': this.companionRulesText() } : {}),
    };
  }

  private townSourceLabel(): string {
    if (this.isHubMode() && this.town.source === 'server') return 'Hub v1 多城';
    return this.town.source === 'server'
      ? '读服务器'
      : this.town.source === 'own'
        ? '你自己填的'
        : '内置';
  }

  /**
   * 扩展名旁边那三盏灯。
   *
   * ## 三态语义（照抄 journey 定下的，别自己发明）
   *
   * - **绿 `online`** = 上一次成功了
   * - **灰 `offline`** = 没启用。**这不是故障** —— 点成红的，用户会去修一个没坏的东西
   * - **红 `error`** = 配好了但用不了。**这一种不会自己好，正是最需要有人提醒的**
   *
   * ## 为什么第一盏是「过日子」
   *
   * 前两盏管外部依赖，第一盏管**她自己**。定时器挂掉、Core 被系统挂起、
   * `tickMs` 配成了一个荒唐的值 —— 这些情况下需求不再衰减，
   * 而面板上五个数字还是最后一次的样子，**看起来一切正常，其实她已经不动了**。
   * 这是整套东西里最安静的失败。
   */
  private worldLamps(): WorldLamp[] {
    const now = new Date();
    const lampJourney = readJourney(this.opts.dataDir, now);
    const tickMs = Math.max(15_000, Number(this.cfg.tickMs) || 60_000);

    /* ---- 过日子 ---- */
    const idleMs = Math.max(0, Date.now() - this.lastTickAt);
    const idleLimit = Math.max(3 * tickMs, 180_000);
    const alive: WorldLamp = idleMs <= idleLimit
      ? (isAsleep(this.state, now)
        ? {
          label: '过日子',
          state: 'online',
          hint: `💤 正在安睡（约 ${fmtHm(this.state.asleepUntil, lampJourney)} 醒，还剩 ${Math.max(0.1, Math.round(((Date.parse(this.state.asleepUntil) - now.getTime()) / 3_600_000) * 10) / 10)}h）· 睡着不是故障，可直接对话叫醒`,
        }
        : { label: '过日子', state: 'online', hint: idleMs < 10_000 ? '刚刚还在动' : `上一次推进在 ${fmtSpan(idleMs)}前` })
      : {
        label: '过日子',
        state: 'error',
        hint: `已经 ${fmtSpan(idleMs)}没有推进了 —— 她没在过日子，五条也不会再掉。`
          + '先看 Coopani 是不是被系统挂起了；还红就重启一次',
      };

    /* ---- 本城 ---- */
    const host = (() => {
      const firstUrl = this.isHubMode()
        ? this.activeHubUrl()
        : (parseTownUrls(this.cfg.townUrl)[0] ?? '');
      try { return new URL(firstUrl).host; } catch { return ''; }
    })();
    const town: WorldLamp = this.isHubMode() && this.hubAuthError
      ? {
        label: '本城',
        state: 'error',
        hint: `Hub v1 身份异常：${this.hubAuthError}`,
      }
      : this.town.source === 'server'
        ? {
          label: '本城',
          state: 'online',
          hint: this.isHubMode()
            ? `Hub v1 多城（${host}）· ${this.town.name}`
            : `从 ${host} 读的：${this.town.name}`,
        }
        : this.town.source === 'failed'
          ? {
            label: '本城',
            state: 'error',
            hint: `${this.town.problem || '配了地址但读不到'}。城名暂时用内置的，不影响她过日子。`
              + '会自己重试；一直红就检查设置里那个网址拼对了没有',
          }
          : this.town.source === 'own'
            ? { label: '本城', state: 'offline', hint: `你自己填的${this.town.name}。没配服务器就是这样，**不用管** —— 想改城名去设置里改或填服务器网址` }
            : { label: '本城', state: 'offline', hint: `用内置的${this.town.name}。没配服务器就是这样，**不用管** —— 想改城名才去填那个网址` };

    /* ---- 旅行 ---- */
    const j = readJourney(this.opts.dataDir, now);
    const staleLimitSec = 600;
    const travel: WorldLamp = !j.installed
      ? { label: '旅行', state: 'offline', hint: '没装「大肥鱼环游世界」。不知道她在哪座城，但日子照过 —— **不用管**' }
      : j.staleSec > staleLimitSec
        ? {
          label: '旅行',
          state: 'error',
          hint: `旅行那边 ${Math.round(j.staleSec / 60)} 分钟没更新了，她可能已经不在你以为的那座城。`
            + '多半是那边停了或卡住，去它的面板看一眼',
        }
        : {
          label: '旅行',
          state: 'online',
          hint: this.effectiveJourneyPhase(j) === 'traveling'
            ? `在路上，往${j.toName || '下一站'}去`
            : this.effectiveJourneyPhase(j) === 'staying' ? `在${j.cityName || '外地'}` : `在家${j.cityName ? `（${j.cityName}）` : ''}`,
        };

    /* ---- 外部天气 ---- */
    const wMode = this.weatherMode();
    const wUrl = normWeatherUrl(this.cfg.weatherUrl);
    const wAmap = this.resolveAmapKey();
    const wCity = this.weatherCityName(j);
    const wExt = this.activeExternalWeatherOverride(wCity);
    const weatherLamp: WorldLamp = wMode === 'builtin'
      ? { label: '外部天气', state: 'offline', hint: '已设为仅用内置节气天气 —— **不用管**' }
      : (wMode === 'external' && !wUrl)
        ? { label: '外部天气', state: 'error', hint: '选了外部优先模式，但还没填外部天气地址；暂用内置天气兜底' }
        : (wMode === 'amap' && !wAmap)
          ? { label: '外部天气', state: 'error', hint: '选了高德直连模式，但未填高德 Key 且环境变量无 LIFE_AMAP_KEY / JOURNEY_AMAP_KEY；暂用内置天气兜底' }
          : wExt
            ? {
              label: '外部天气',
              state: 'online',
              hint: `${wExt.source || '外部天气'} · ${wCity} ${wExt.rawWeather || wExt.sky}${typeof wExt.temperature === 'number' ? ` ${wExt.temperature}°C` : ''}（映射：${wExt.sky}）`,
            }
            : (this.externalWeatherError || wMode === 'external' || wMode === 'amap')
              ? {
                label: '外部天气',
                state: 'error',
                hint: `${this.externalWeatherError || '实时天气暂不可达'}；已回退内置天气兜底，不影响过日子`,
              }
              : {
                label: '外部天气',
                state: 'offline',
                hint: `正在获取 ${wCity} 实时天气（${(!wUrl && !wAmap) || wMode === 'openmeteo' ? 'Open-Meteo' : '外部源'}），暂用内置天气`,
              };

    return [alive, town, travel, weatherLamp];
  }

  webUi(): WorldWebUiDecl {
    return {
      label: '模拟鱼生',
      lamps: this.worldLamps(),
      panels: [
        {
          id: 'now',
          title: '此刻',
          description: '此刻态势总览：只读公告栏、五条需求与五维心情、意向与软节律、生效 Buff 与扩展动态小卡。',
        },
        {
          id: 'home',
          title: '家园',
          description: '五分区房间与合并上限、荣誉展柜与软木照片墙，以及用户可手点的住处搬迁/换街/迁城。',
        },
        {
          id: 'career',
          title: '生计',
          description: '101 职业两段式清单与周期奖金、七大工坊 56 产出、七赛道摆摊与可手点农牧场。',
        },
        {
          id: 'growth',
          title: '成长',
          description: '六大学识与报班、双账户家庭账本、手账日记与作品集，以及社交与旅行对齐。',
        },
        {
          id: 'mail',
          title: '信箱',
          description: 'Hub 同城街坊名录、鱼间私信收件箱与通信记录（只读查看与标记已读）。',
        },
        {
          id: 'extensions',
          title: '扩展',
          description: '创意工坊与个人笔记本、生图与参考素材库、模块化提示词编辑器及官方生态插槽与偏好。',
        },
      ],
      invoke: (panel, method, args) => this.panelInvoke(panel, method, args),
      config: lifeConfigGroups(),
      promptDocs: [{
        key: `worlds.${LIFE_ID}.envPrompt`,
        title: '模拟鱼生提示词',
        description: '她怎么用这套东西：看自己、做事、给自己立规矩。',
        path: ENV_PROMPT_FILE,
        role: 'envPrompt',
        vars: [
          { name: 'life.version', description: '扩展版本。' },
          { name: 'life.now', description: '当前日期与时段（精确分钟看 life_status）。' },
          { name: 'life.here', description: '所在城市或是否在途（联动旅行扩展）。' },
          { name: 'life.town', description: '所住城市名及街道。' },
          { name: 'life.street', description: '所住街道或尚未选定提示。' },
          { name: 'life.who', description: '职业/出工、住处档位、手上资金与见识。' },
          { name: 'life.goal', description: '设定的目标及进度/差距。' },
          { name: 'life.body', description: '五条需求当前值。' },
          { name: 'life.low', description: '低于阈值的需求。' },
          { name: 'life.state', description: '身上的不舒服与眼下的情绪。' },
          { name: 'life.sleepRule', description: '睡着时怎么回话：开着前缀时给完整前缀写法，关掉时明确「不加任何前缀」。' },
          { name: 'life.has', description: '常态 / 在留意 / 想要各几件。' },
          { name: 'life.pending', description: '悬着的事与卡点。' },
          { name: 'life.pledge', description: '说好了还没做的；到期没做的单独标出来。' },
          { name: 'life.visits', description: '最近 7 天他来过几天。' },
          { name: 'life.tellable', description: '还没说出去的生活片段。' },
          { name: 'life.diary', description: '今天生活日记写了没（与旅行扩展分流）。' },
          { name: 'life.library', description: '形象衣柜素材库与留影策略摘要。' },
          { name: 'life.weather', description: '当前天气、二十四节气与本城开市时段。' },
          { name: 'life.skills', description: '八大领域手艺熟练度与已配设备/载具。' },
          { name: 'life.bulletin', description: '本城《街口黑板报》最近动态。' },
          { name: 'life.companionRules', description: '二期大 DLC 开启态动态注入的 5 条硬约束（关闭时不提供，不写入静态 ENV_PROMPT.md）。' },
        ],
      }],
      storage: [
        {
          key: 'life.state',
          label: '生活档案与五维状态',
          kind: 'disk',
          location: join(this.opts.dataDir, 'life-state.json'),
          danger: true,
          note: '清除后主档、.bak 备份、内存状态与公开投影一并重置，不可恢复。',
          stat: () => {
            const fp = join(this.opts.dataDir, 'life-state.json');
            return existsSync(fp) ? `${Math.max(1, Math.ceil(statSync(fp).size / 1024))} KB（现金 ${Math.round(this.state.money.cash)} 元）` : '未生成';
          },
          clear: () => {
            const fp = join(this.opts.dataDir, 'life-state.json');
            const bak = `${fp}.bak`;
            const prevState = this.state;
            const prevCleared = this.stateCleared;
            const prevPendingDay = this.dayWorkPending ? { ...this.dayWorkPending } : null;
            const prevAttempts = new Map(this.deliveryAttempts);
            const prevGeneration = this.stateGeneration;
            const prevDirty = this.stateSaveDirty;
            const prevLastTownFetchMs = this.lastTownFetchMs;
            const prevExternalWeather = this.externalWeather ? { ...this.externalWeather } : null;
            const prevExternalWeatherError = this.externalWeatherError;
            const prevExternalWeatherAttemptAt = this.externalWeatherAttemptAt;
            const prevFpBytes = existsSync(fp) ? readFileSync(fp) : null;
            const prevBakBytes = existsSync(bak) ? readFileSync(bak) : null;
            try {
              this.stateGeneration += 1;
              this.invalidateWorkshopCatalogCache();
              this.photoViewCooldown.clear();
              this.deliveryAttempts.clear();
              if (existsSync(fp)) unlinkSync(fp);
              if (existsSync(bak)) unlinkSync(bak);
              const now = this.now();
              this.bankInfo = undefined;
              this.marketCurrency = undefined;
              this.recentConversation = [];
              this.state = freshState(now);
              this.stateCleared = true;
              this.dayWorkPending = null;
              this.stateSaveDirty = false;
              this.lastTownFetchMs = 0;
              this.externalWeather = null;
              this.externalWeatherError = '';
              this.externalWeatherAttemptAt = 0;
              this.broadcastLife(now, { strict: true });
              return '已清除生活档案（含 .bak 备份）并重置内存与公开快照。';
            } catch (e) {
              this.state = prevState;
              this.stateCleared = prevCleared;
              this.dayWorkPending = prevPendingDay;
              this.deliveryAttempts.clear();
              for (const [id, attempt] of prevAttempts) this.deliveryAttempts.set(id, attempt);
              this.stateGeneration = prevGeneration;
              this.stateSaveDirty = prevDirty;
              this.lastTownFetchMs = prevLastTownFetchMs;
              this.externalWeather = prevExternalWeather;
              this.externalWeatherError = prevExternalWeatherError;
              this.externalWeatherAttemptAt = prevExternalWeatherAttemptAt;
              throwRollback(e, restoreFiles([
                { file: fp, bytes: prevFpBytes },
                { file: bak, bytes: prevBakBytes },
              ]));
            }
          },
        },
        {
          key: 'life.ledger',
          label: '日常收支账本流水',
          kind: 'disk',
          location: join(this.opts.dataDir, 'life-ledger.jsonl'),
          danger: true,
          note: '不可逆删除全部日常生活与打工收支流水明细。',
          stat: () => `${readLedger(this.opts.dataDir, 1000).length} 条`,
          clear: () => {
            const fp = join(this.opts.dataDir, 'life-ledger.jsonl');
            if (existsSync(fp)) unlinkSync(fp);
            // 鲸联券独立账本同步清理，并清空未补记队列。
            const whaleFp = join(this.opts.dataDir, 'life-whale-ledger.jsonl');
            if (existsSync(whaleFp)) unlinkSync(whaleFp);
            if (this.state.whale) delete this.state.whale.pendingLedger;
            return '已清除收支流水与鲸联券流水文件。';
          },
        },
        {
          key: 'life.diary',
          label: '第一人称生活日记',
          kind: 'disk',
          location: this.diary.current.dir,
          danger: true,
          note: '不可逆删除主日记目录、本机合并副本及 _bak 历史备份中的所有日记文件。',
          stat: () => `${this.diary.count()} 天`,
          clear: () => {
            const { files, baks } = this.diary.clearAll();
            return `已清理 ${files} 份生活日记文件与 ${baks} 份历史备份。`;
          },
        },
        {
          key: 'life.library',
          label: '参考素材库策略配置',
          kind: 'disk',
          location: join(this.opts.dataDir, 'image-library-settings.json'),
          danger: false,
          note: '仅重置留影策略与主动留影冷却配置（只删策略配置文件，绝不删除参考图片与条目原件）。',
          stat: () => {
            const sf = join(this.opts.dataDir, 'image-library-settings.json');
            const s = this.library.getSettings();
            const mode = s.policy === 'off' ? '静默' : s.policy === 'active' ? '积极' : '重要时刻';
            return existsSync(sf)
              ? `自定义策略（${mode} · 冷却 ${s.cooldownMin} 分钟）`
              : `默认策略（${mode}）`;
          },
          clear: () => {
            const sf = join(this.opts.dataDir, 'image-library-settings.json');
            const prevBytes = existsSync(sf) ? readFileSync(sf) : null;
            try {
              if (existsSync(sf)) unlinkSync(sf);
              this.broadcastLife(this.now(), { strict: true });
              return '已重置素材库策略配置为默认（未删除参考图片原件）。';
            } catch (e) {
              throwRollback(e, restoreFiles([{ file: sf, bytes: prevBytes }]));
            }
          },
        },
        {
          key: 'life.photos',
          label: '独立生活相册',
          kind: 'disk',
          location: this.photoBook.rootDir,
          danger: true,
          note: '清空生活相册索引与已生成的照片原图，并同步撤下照片墙上对应生活照（不影响参考素材库）。',
          stat: () => `${this.photoBook.list().length} 张`,
          clear: () => {
            const items = this.photoBook.list();
            for (const p of items) {
              this.photoBook.remove(p.id);
              const fp = p.file && !p.file.includes('..') ? join(this.photoBook.rootDir, p.file) : '';
              if (fp && existsSync(fp)) {
                try { unlinkSync(fp); } catch { /* ignore */ }
              }
            }
            const idx = join(this.photoBook.rootDir, 'index.json');
            if (existsSync(idx)) {
              try { unlinkSync(idx); } catch { /* ignore */ }
            }
            if (this.state.homeDecor?.photoWallIds?.length) {
              this.state.homeDecor.photoWallIds = this.state.homeDecor.photoWallIds.filter((id) => !id.startsWith('life:'));
              this.saveDeliveredState();
            }
            this.photoGeneration += 1;
            this.broadcastLife(this.now(), { strict: true });
            return `已清空 ${items.length} 张生活相册照片。`;
          },
        },
        {
          key: 'life.promptModules',
          label: '生图模块化提示词',
          kind: 'disk',
          location: this.promptModules.modulesPath,
          danger: false,
          note: '重置模块化提示词与待审草稿（不影响参考素材库或自定义模板库）。',
          stat: () => {
            const st = this.promptModules.loadState();
            const hasSaved = existsSync(this.promptModules.modulesPath);
            return hasSaved
              ? `${st.document.enabled ? '已开启' : '未开启'}（${st.document.modules.length} 个模块${st.pending ? ' · 有待审草稿' : ''}）`
              : '默认配置（未定制）';
          },
          clear: () => {
            for (const f of [this.promptModules.modulesPath, this.promptModules.draftPath, this.promptModules.prevPath]) {
              if (existsSync(f)) {
                try { unlinkSync(f); } catch { /* ignore */ }
              }
            }
            this.broadcastLife(this.now(), { strict: true });
            return '已恢复默认模块化提示词配置。';
          },
        },
      ] satisfies StoragePart[],
    };
  }

  /**
   * 面板接口。
   *
   * **只读。** 这一页是「看她的日子」，不是「替她过日子」——
   * 一旦这里放上「让她吃饭」的按钮，那套放权就散了：
   * 点一下就吃，比她自己判断省事，于是没人会等她自己判断。
   * 她想做什么，在对话里跟她说。
   */
  /**
   * 面板接口。
   *
   * ## 一处「只读」的例外，说清理由
   *
   * 这一页原本一条写操作都没有，理由是：**放一个「让她吃饭」的按钮，
   * 它一定比她自己判断更常用，于是没人会等她判断。**
   *
   * `move` 是唯一的例外，而且它破的界限更重 —— 花的是她的钱、定的是她住哪儿。
   * 所以它必须满足三个条件才允许存在：
   *   1. **她自己也有一模一样的工具**（`life_move`），走同一个 `applyMove`；
   *   2. 面板上把价说清（押金、还差多少），不让人点一下才知道不够；
   *   3. 按钮旁边写明「这是你替她搬」—— 她的判断和你的按钮不是一回事。
   *
   * 三条缺一条，这个口就该关掉。
   */
  private async panelInvoke(panel: string, method: string, args?: unknown): Promise<unknown> {
    const now = this.now();
    const j = readJourney(this.opts.dataDir, now);
    this.journey = j;
    const panelNorm =
      panel === 'wants' ? 'now'
      : panel === 'relation' || panel === 'diary' || panel === 'mail' ? 'growth'
      : panel === 'market' ? 'career'
      : panel === 'library' || panel === 'workshop' ? 'extensions'
      : panel;

    if (method === 'readArtifact') {
      const rawArt = (Array.isArray(args) ? args[0] : args) as any;
      const id = String(rawArt?.artifactId ?? rawArt?.artifact_id ?? rawArt?.id ?? '').trim();
      return readArtifact(this.opts.dataDir, id);
    }

    if (method === 'photoPreview') {
      const raw = (Array.isArray(args) ? args[0] : args) as any;
      const singleId = typeof raw?.id === 'string' ? raw.id.trim() : '';
      const rawIds = Array.isArray(raw?.ids)
        ? raw.ids.map((x: unknown) => String(x ?? '').trim()).filter(Boolean)
        : (singleId ? [singleId] : []);
      const ids = [...new Set<string>(rawIds)].slice(0, 4);
      const previews: Record<string, string | null> = {};
      for (const pid of ids) {
        previews[pid] = this.readPhotoPreviewById(pid);
      }
      return { ok: true, previews };
    }

    if (panelNorm === 'home') {
      const raw = (Array.isArray(args) ? args[0] : args) as any;
      if (method === 'snapshot' || method === 'list' || method === '') {
        await this.settleBeforeTool(now);
        if (this.hasRemoteServer()) {
          await this.refreshTownInfo(this.stateGeneration, { minIntervalMs: 30_000 });
        }
        return {
          ...this.panelSnapshot(now),
          photos: this.albumSnapshot({ includeDataUrl: false }),
          photoWallIds: [...(this.state.homeDecor?.photoWallIds ?? [])],
          photoDir: this.photoBook.rootDir,
        };
      }
      if (method === 'buyHomeItem' || method === 'placeHomeItem') {
        const itemId = String(raw?.itemId ?? raw?.id ?? raw?.item ?? '').trim();
        if (!itemId) return { ok: false, reason: '请指定要操作的家居 id。', ...this.panelSnapshot(now) };
        const wsCat = this.getWorkshopCatalog();
        if (method === 'buyHomeItem') {
          const br = applyBuyHomeItem(this.state, itemId, now, wsCat.furniture, this.isStrictlyAtHome(readJourney(this.opts.dataDir, now)));
          if (!br.ok) return { ok: false, reason: br.reason || '购置家居没成功。', ...this.panelSnapshot(now) };
          if (br.paid > 0 && br.item) {
            appendLedgerV2(this.opts.dataDir, {
              id: `home-item-${br.item.id}-${now.getTime().toString(36)}`,
              ts: now.toISOString(),
              kind: 'expense',
              amount: br.paid,
              source: 'life_home_decor',
              payee: '城中家居行',
              note: `面板购置家居：${br.item.name}`,
              account: 'own',
              ownDelta: -br.paid,
              allowanceDelta: 0,
              category: 'home_decor',
              purpose: 'home_decor',
            });
          }
          this.saveDeliveredState();
          this.broadcastLife(now);
          return {
            ok: true,
            message: `已购置「${br.item!.name}」（¥${br.paid}，${br.placed ? '已摆放' : '暂存于仓库'}）✓`,
            ...this.panelSnapshot(now),
          };
        }
        const pr = applyPlaceHomeItem(this.state, itemId, now, wsCat.furniture, this.isStrictlyAtHome(readJourney(this.opts.dataDir, now)));
        if (!pr.ok) return { ok: false, reason: pr.reason || '摆放家居没成功。', ...this.panelSnapshot(now) };
        this.saveDeliveredState();
        this.broadcastLife(now);
        return { ok: true, message: `已摆放「${pr.item!.name}」✓`, ...this.panelSnapshot(now) };
      }
      if (method === 'travelDisplayPlace') {
        const prev = structuredClone(this.state.specialties ?? []);
        const r = applyPlaceTravelDisplay(this.state, String(raw?.instanceId ?? raw?.id ?? '').trim(), now);
        if (!r.ok) {
          this.state.specialties = prev;
          return { ok: false, reason: r.reason || '上架旅行陈列角没成功。', ...this.panelSnapshot(now) };
        }
        this.saveDeliveredState();
        this.broadcastLife(now);
        return { ok: true, message: `已把「${r.entry?.name ?? ''}」摆上旅行陈列角（${r.slots?.length ?? 0}/${r.unlocked ?? 3} 槽）✓`, ...this.panelSnapshot(now) };
      }
      if (method === 'travelDisplayRemove') {
        const r = applyRemoveTravelDisplay(this.state, String(raw?.instanceId ?? raw?.catalogId ?? raw?.id ?? '').trim(), now);
        if (!r.ok) return { ok: false, reason: r.reason || '撤下旅行陈列角没成功。', ...this.panelSnapshot(now) };
        this.saveDeliveredState();
        this.broadcastLife(now);
        return { ok: true, message: `已从旅行陈列角撤下「${r.entry?.name ?? ''}」，按原批次放回随身特产包 ✓`, ...this.panelSnapshot(now) };
      }
      if (method === 'travelDisplayReplace') {
        const oldId = String(raw?.oldInstanceId ?? raw?.oldCatalogId ?? raw?.slotId ?? raw?.catalogId ?? '').trim();
        const newId = String(raw?.newInstanceId ?? raw?.instanceId ?? '').trim();
        if (!oldId || !newId) return { ok: false, reason: '请指定要替换的陈列品与新纪念品。', ...this.panelSnapshot(now) };
        const snapshotBefore = structuredClone(this.state.specialties ?? []);
        const slotsBefore = structuredClone(this.state.homeDecor?.travelDisplaySlots ?? []);
        const rm = applyRemoveTravelDisplay(this.state, oldId, now);
        if (!rm.ok) return { ok: false, reason: rm.reason || '替换前撤下失败。', ...this.panelSnapshot(now) };
        const pl = applyPlaceTravelDisplay(this.state, newId, now);
        if (!pl.ok) {
          this.state.specialties = snapshotBefore;
          this.state.homeDecor = { ...(this.state.homeDecor ?? normHomeDecor(undefined)), travelDisplaySlots: slotsBefore };
          return { ok: false, reason: pl.reason || '替换上架失败（已还原）。', ...this.panelSnapshot(now) };
        }
        this.saveDeliveredState();
        this.broadcastLife(now);
        return { ok: true, message: `已替换旅行陈列角摆件：「${rm.entry?.name ?? ''}」→「${pl.entry?.name ?? ''}」✓`, ...this.panelSnapshot(now) };
      }
      if (method === 'giftPhotoTake') {
        const id = String(raw?.instanceId ?? raw?.catalogId ?? raw?.id ?? '').trim();
        if (!id) return { ok: false, reason: '请指定要拍赠礼照的纪念品。', ...this.panelSnapshot(now) };
        const shot = await this.takeSouvenirGiftPhoto(id);
        if (!shot.ok || !shot.photo) {
          return { ok: false, reason: shot.reason || '赠礼合照没拍成，可稍后补拍。', ...this.panelSnapshot(now) };
        }
        return {
          ok: true,
          retaken: Boolean(shot.retaken),
          message: `${shot.retaken ? '已重拍' : '已拍下'}赠礼合照「${shot.photo.title}」✓`,
          photo: shot.photo,
          photos: this.albumSnapshot({ includeDataUrl: false }),
          ...this.panelSnapshot(now),
        };
      }
      if (method === 'photoList') {
        return { photos: this.albumSnapshot({ includeDataUrl: false }), photoWallIds: [...(this.state.homeDecor?.photoWallIds ?? [])] };
      }
      if (method === 'photoPin') {
        const res = this.pinLifePhoto(String(raw?.id ?? ''), raw?.pinned !== false);
        return { ...res, photos: this.albumSnapshot({ includeDataUrl: false }), photoWallIds: [...(this.state.homeDecor?.photoWallIds ?? [])] };
      }
      if (method === 'photoRegen') {
        const mode = raw?.mode === 'recorded' ? 'recorded' : 'current';
        const shot = await this.regenLifePhoto(String(raw?.id ?? ''), mode);
        return { ...shot, photos: this.albumSnapshot({ includeDataUrl: false }), photoWallIds: [...(this.state.homeDecor?.photoWallIds ?? [])] };
      }
      if (method === 'photoDelete') {
        const res = this.deleteLifePhoto(String(raw?.id ?? ''));
        return { ...res, photos: this.albumSnapshot({ includeDataUrl: false }), photoWallIds: [...(this.state.homeDecor?.photoWallIds ?? [])] };
      }
    }

    if (panelNorm === 'extensions') {
      const raw = (Array.isArray(args) ? args[0] : args) as any;
      if (method === 'setRhythmMode') {
        const desiredMode = String(raw?.mode ?? '').trim();
        const modeOk = ['off', 'random_rhythm', 'fixed_rhythm', 'self_rhythm'].includes(desiredMode);
        const archetypeRaw = raw?.archetype === undefined || raw?.archetype === null || raw?.archetype === ''
          ? undefined
          : String(raw.archetype).trim();
        const applied = applyRhythmPrefer(
          this.state,
          {
            ...(modeOk ? { mode: desiredMode as RhythmMode } : {}),
            ...(archetypeRaw ? { archetype: archetypeRaw as import('./rhythm.ts').DailyArchetype } : {}),
          },
          now,
          this.opts.botName,
        );
        if (!applied.ok) return { ok: false, reason: applied.reason, ...this.panelSnapshot(now) };
        this.saveDeliveredState();
        this.broadcastLife(now);
        return {
          ok: true,
          message: `日常节律模式已切换为「${buildRhythmUiSnapshot(this.state.rhythmPrefs, { localHour: now.getHours(), dateKey: localDateKey(now), saveSalt: this.opts.botName }).modeLabel}」。`,
          ...this.panelSnapshot(now),
        };
      }
      const buildWorkshopListPayload = () => {
        const cat = this.getWorkshopCatalog();
        return {
          installedPacks: cat.installedPacks,
          loadedMods: cat.mods,
          invalidWarnings: cat.warnings,
          notebook: cat.recipes.filter((r) => r.modId === PERSONAL_NOTEBOOK_MOD_ID),
          workshopDir: join(this.opts.dataDir, 'mods'),
          catalogUrl: String(this.cfg.workshopCatalogUrl || '').trim(),
        };
      };
      const buildOfficialDlcEstate = () => ({
        id: 'official_estate_v1',
        enabled: Boolean(this.cfg.dlcEstateEnabled) && !isDlcEstateFrozen(this.state),
        configured: Boolean(this.cfg.dlcEstateEnabled),
        frozenAt: this.state.dlcEstate?.frozenAt ?? null,
        totalFrozenMs: this.state.dlcEstate?.totalFrozenMs ?? 0,
        activeLeases: (this.state.dlcEstate?.farmLeases ?? []).filter((l) => l.status === 'active').length,
        activeStaff: (this.state.dlcEstate?.staffContracts ?? []).filter((c) => c.status === 'active').length,
        unlockedCuisines: (this.state.dlcEstate?.cuisines?.unlockedIds ?? []).length,
        primaryCuisine: this.state.dlcEstate?.cuisines?.primary ?? null,
        myShop: this.getValidDlcShop(this.currentHubShopIdentity())
          ? buildMyShopSummary(this.state.dlcEstate)
          : { status: 'none' as const },
      });
      const libraryPayload = () => ({
        entries: this.library.list(undefined, true),
        settings: this.library.getSettings(),
        outfitSlots: OUTFIT_SLOT_LABEL,
        dir: this.library.rootDir,
        photoDir: this.photoBook.rootDir,
        workshopDir: join(this.opts.dataDir, 'mods'),
        imageConfig: this.imagePanelConfig(),
        photos: this.albumSnapshot({ includeDataUrl: false }),
        modules: this.modulesSnapshot(now),
        photoWallIds: [...(this.state.homeDecor?.photoWallIds ?? [])],
        workshop: buildWorkshopListPayload(),
        dlcEstate: buildOfficialDlcEstate(),
        dlcCompanion: this.companionStatus(),
      });
      if (method === 'toggleDlcEstate') {
        await this.settleBeforeTool(now);
        const next = Boolean(raw?.enabled);
        this.cfg.dlcEstateEnabled = next;
        this.opts.persist?.({ dlcEstateEnabled: next });
        syncDlcEstateToggle(this.state, next, now);
        this.saveDeliveredState();
        this.broadcastLife(now);
        if (this.isHubMode()) {
          await this.syncShopStatusToHub(now, this.stateGeneration);
        }
        return {
          ok: true,
          enabled: next,
          ...this.panelSnapshot(now),
          ...libraryPayload(),
        };
      }
      if (method === 'toggleDlcCompanion') {
        await this.settleBeforeTool(now);
        const next = Boolean(raw?.enabled);
        this.cfg.dlcCompanionEnabled = next;
        this.opts.persist?.({ dlcCompanionEnabled: next });
        if (next) {
          resumePetTracking(this.state, now);
          this.lastCompanionEnabled = true;
          this.pushCompanionRulesDeferred(now);
        } else {
          this.companionRulesEpoch += 1;
          this.lastCompanionEnabled = false;
        }
        this.stateSaveDirty = true;
        this.saveDeliveredState();
        this.broadcastLife(now);
        return {
          ok: true,
          enabled: next,
          ...this.panelSnapshot(now),
          ...libraryPayload(),
        };
      }
      if (method === 'listInstalled') {
        return { ok: true, ...buildWorkshopListPayload() };
      }
      if (method === 'togglePack') {
        const modId = String(raw?.modId ?? '').trim();
        const enabled = raw?.enabled !== false;
        const tr = toggleWorkshopPack(this.opts.dataDir, modId, enabled);
        if (!tr.ok) {
          return { ok: false, reason: tr.reason || '切换风物包状态失败。', ...buildWorkshopListPayload() };
        }
        this.invalidateWorkshopCatalogCache();
        const rec = this.reconcileWorkshopState(now);
        this.saveDeliveredState();
        this.broadcastLife(now);
        return {
          ok: true,
          fellBackCity: rec.fellBackCity,
          ...(rec.fellBackCity ? { notice: `原居住工坊城市（${rec.oldCityId}）所属风物包已停用，已平滑迁回默认主城「兰州」。` } : {}),
          ...buildWorkshopListPayload(),
          ...libraryPayload(),
          ...this.panelSnapshot(now),
        };
      }
      if (method === 'importZip') {
        const { known, priceLookup } = this.workshopKnownIngredients();
        const b64 = typeof raw?.base64 === 'string' ? raw.base64.trim().replace(/^data:[^;]+;base64,/, '') : '';
        const ir = b64.length > 30 * 1024 * 1024
          ? { ok: false, reason: '压缩包 Base64 数据超出安全上限，已拦截。' }
          : installWorkshopZip({
              dataDir: this.opts.dataDir,
              base64: b64,
              fileName: typeof raw?.fileName === 'string' ? raw.fileName : undefined,
              source: 'zip',
              knownIngredientIds: known,
              ingredientPriceLookup: priceLookup,
            });
        if (!ir.ok) {
          return {
            ok: false,
            reason: ir.reason || '导入 .zip 失败。',
            localProtected: Boolean(ir.localProtected),
            report: ir.report,
            ...buildWorkshopListPayload(),
          };
        }
        this.invalidateWorkshopCatalogCache();
        this.reconcileWorkshopState(now);
        this.saveDeliveredState();
        this.broadcastLife(now);
        return {
          ok: true,
          modId: ir.modId,
          report: ir.report,
          ...buildWorkshopListPayload(),
          ...libraryPayload(),
          ...this.panelSnapshot(now),
        };
      }
      if (method === 'uninstallPack') {
        const modId = String(raw?.modId ?? '').trim();
        const ur = uninstallWorkshopPack(this.opts.dataDir, modId);
        if (!ur.ok) {
          return { ok: false, reason: ur.reason || '卸载风物包失败。', ...buildWorkshopListPayload() };
        }
        this.invalidateWorkshopCatalogCache();
        const rec = this.reconcileWorkshopState(now);
        this.saveDeliveredState();
        this.broadcastLife(now);
        return {
          ok: true,
          fellBackCity: rec.fellBackCity,
          ...(rec.fellBackCity ? { notice: `原居住工坊城市（${rec.oldCityId}）所属风物包已卸载，已平滑迁回默认主城「兰州」。` } : {}),
          ...buildWorkshopListPayload(),
          ...libraryPayload(),
          ...this.panelSnapshot(now),
        };
      }
      if (method === 'fetchCatalog') {
        const res = await fetchWorkshopCatalog({
          dataDir: this.opts.dataDir,
          catalogUrl: String(this.cfg.workshopCatalogUrl || '').trim(),
          forceRefresh: Boolean(raw?.forceRefresh),
        });
        return { ...res, catalogUrl: String(this.cfg.workshopCatalogUrl || '').trim() };
      }
      if (method === 'installFromCatalog') {
        const modId = String(raw?.modId ?? '').trim();
        const { known, priceLookup } = this.workshopKnownIngredients();
        const ir = await installFromWorkshopCatalog({
          dataDir: this.opts.dataDir,
          catalogUrl: String(this.cfg.workshopCatalogUrl || '').trim(),
          modId,
          knownIngredientIds: known,
          ingredientPriceLookup: priceLookup,
        });
        if (!ir.ok) {
          return {
            ok: false,
            reason: ir.reason || '从工坊市场安装失败。',
            localProtected: Boolean(ir.localProtected),
            report: ir.report,
            ...buildWorkshopListPayload(),
          };
        }
        this.invalidateWorkshopCatalogCache();
        this.reconcileWorkshopState(now);
        this.saveDeliveredState();
        this.broadcastLife(now);
        return {
          ok: true,
          modId: ir.modId,
          report: ir.report,
          ...buildWorkshopListPayload(),
          ...libraryPayload(),
          ...this.panelSnapshot(now),
        };
      }
      if (method === 'openModsDir') {
        const modsDir = join(this.opts.dataDir, 'mods');
        mkdirSync(modsDir, { recursive: true });
        let opened = false;
        const noSpawn = process.env.LIFE_NO_OPEN_DIR === '1' || Boolean(process.env.NODE_TEST_CONTEXT);
        if (!noSpawn) {
          try {
            const cmd = process.platform === 'win32'
              ? 'explorer.exe'
              : process.platform === 'darwin'
                ? 'open'
                : 'xdg-open';
            const child = spawn(cmd, [modsDir], { detached: true, stdio: 'ignore', shell: false });
            child.unref();
            opened = true;
          } catch {
            opened = false;
          }
        }
        return { ok: true, dir: modsDir, opened };
      }
      /*
       * IPC/1 能力发现 / 只读预览 / 旧数据导出。
       *
       * 这三个方法**不结算游戏、不写相册、不调图片接口、不新增 LLM**；
       * 首版 `testGenerate=false`，不签发可执行 token。
       */
      if (method === 'imagePromptCapabilities') {
        const backend = this.currentImageBackend();
        const caps = this.centerBackendCaps(backend);
        const mode = this.imagePromptSource();
        const entryState = mode === 'center' ? 'supported' : 'builtin';
        const autoOn = Boolean(this.cfg.imageEnabled) && this.library.getSettings().policy !== 'off';
        return {
          ok: true,
          ...this.imagePromptCenter.capabilities({
            mode,
            backendCaps: caps,
            backendFingerprint: this.centerBackendFingerprint(backend),
            coverage: {
              tool: entryState,
              ui: entryState,
              auto: autoOn ? entryState : 'disabled',
              currentRepaint: entryState,
              recordedRetry: entryState,
              cover: 'unavailable',
            },
            supportedPurposes: ['photo'],
            purpose: 'photo',
          }),
        };
      }
      if (method === 'imagePromptPreview') {
        if (raw?.protocolVersion !== undefined && raw.protocolVersion !== 1) {
          return {
            ok: false,
            error: { code: 'UNSUPPORTED_PROTOCOL', message: `不支持的协议版本：${String(raw.protocolVersion)}` },
          };
        }
        const purpose = raw?.purpose !== undefined ? String(raw.purpose) : 'photo';
        if (purpose !== 'photo') {
          return {
            ok: false,
            error: { code: 'PROFILE_NOT_FOUND', message: `模拟鱼生不支持用途：${purpose}` },
          };
        }
        const backend = this.currentImageBackend();
        const caps = this.centerBackendCaps(backend);
        const mode = raw?.mode === 'recorded' ? 'recorded' : 'current';
        if (mode === 'recorded') {
          const photoId = String(raw?.photoId ?? '').trim();
          const old = photoId ? this.photoBook.get(photoId) : null;
          if (!old) {
            return { ok: false, error: { code: 'SCENE_REQUIRED', message: '未找到指定历史照片（photoId 无效）' } };
          }
          const meta = old.promptMeta;
          const cast = meta?.cast ?? old.refs.some((r) => r.startsWith('人物:'));
          const sceneSnapshot = meta?.sceneSnapshot && Object.keys(meta.sceneSnapshot).length
            ? meta.sceneSnapshot
            : { city: old.city, place: old.place, date: old.dateKey, subject: old.subject };
          return {
            ok: true,
            positive: old.prompt,
            negative: meta?.negative ?? '',
            negativeAction: meta?.negativeAction ?? (meta?.negative ? 'replace' : 'unsupported'),
            directorBrief: '',
            usedModuleIds: meta?.usedModuleIds ?? [],
            referenceSummary: old.refs.join('、'),
            referencePolicy: null,
            backendFingerprint: meta?.backendFingerprint ?? this.centerBackendFingerprint(backend),
            sceneSnapshot,
            sceneOrigin: 'recorded',
            source: 'recorded',
            revision: meta?.revision ?? null,
            releaseHash: meta?.releaseHash ?? null,
            engineId: meta?.engineId ?? 'builtin',
            warnings: meta?.warnings ?? [],
            previewToken: null,
            expiresAt: null,
            cast,
          };
        }
        const scene = this.buildLifeSceneContext(now, {
          subject: typeof raw?.subject === 'string' ? raw.subject : undefined,
          ...(raw?.scene && typeof raw.scene === 'object' && !Array.isArray(raw.scene)
            ? (raw.scene as Partial<LifeModuleSceneContext>)
            : {}),
        }, {
          shotDirection: String(raw?.direction ?? ''),
          outfitHint: typeof raw?.outfit === 'string' ? raw.outfit : undefined,
        });
        const seed = `${scene.date}:${scene.city}:${scene.place}:${scene.subject}:${scene.time}`;
        const cast = this.decideCast(seed, typeof raw?.cast === 'boolean' ? raw.cast : undefined);
        const source = this.imagePromptSource();
        const hasDraft = raw?.draftDocument !== undefined;
        const lockedSnap = !hasDraft
          ? this.imagePromptCenter.loadSnapshot(source, { allowBuiltinRead: true })
          : null;
        const resolvedPolicy = hasDraft
          ? this.imagePromptCenter.resolveProfileFromDocument(raw.draftDocument, caps, 'photo')
          : (lockedSnap?.ok ? this.imagePromptCenter.resolveReferencePolicy(caps, 'photo', lockedSnap) : null);
        const policy = this.effectiveCenterPolicy(resolvedPolicy, caps);
        const { refInfo, libraryHint } = this.resolvePhotoLibraryContext(now, {
          scene,
          castOn: cast,
          explicitOutfit: typeof raw?.outfit === 'string' ? raw.outfit : undefined,
          shotDirection: String(raw?.direction ?? ''),
          policy,
        });
        const sceneSnapshot = this.buildCenterScene(scene, now);
        const preview = this.imagePromptCenter.preview({
          scene: sceneSnapshot,
          cast,
          moduleSeed: seed,
          referenceFacts: {
            notes: libraryHint,
            hasFaceRef: cast && refInfo.hasCharacterRef,
            ids: refInfo.refIds,
            hashes: refInfo.hashes,
          },
          backendCaps: caps,
          shotDirection: String(raw?.direction ?? ''),
          ...(hasDraft ? { draftDocument: raw.draftDocument } : {}),
        }, source, {
          backendFingerprint: this.centerBackendFingerprint(backend),
          sceneOrigin: 'live',
          referenceSummary: refInfo.refLabels.join('、'),
          protocolVersion: raw?.protocolVersion,
          ...(lockedSnap ? { snapshot: lockedSnap } : {}),
        });
        return { ...preview, cast, sceneSnapshot };
      }
      if (method === 'imagePromptExportLegacy') {
        const st = this.promptModules.loadState();
        const comfyProbe = this.cfg.imageProtocol === 'comfyui'
          ? probeComfyNegativeNode(this.cfg.imageWorkflow, this.cfg.imagePromptNode, this.cfg.imageNegativeNode)
          : null;
        return this.imagePromptCenter.exportLegacy({
          fields: {
            imagePromptSource: this.imagePromptSource(),
            imageStyle: this.cfg.imageStyle || '',
            imageCast: this.cfg.imageCast || '',
            imageStyleCast: this.cfg.imageStyleCast || '',
            imageCastChance: this.cfg.imageCastChance ?? 1,
            imageUseRefs: this.cfg.imageUseRefs !== false,
          },
          modules: st.document,
          profiles: [],
          templates: st.templates,
          drafts: st.pending ? [st.pending] : [],
          historySummary: { revision: st.revision, reviewRevision: st.reviewRevision },
          negativeSources: comfyProbe?.ok
            ? [{ source: 'comfyui', nodeId: comfyProbe.nodeId, text: comfyProbe.existingText ?? '' }]
            : [],
          warnings: ['模块化编译会在正文后追加场景/参考/脸参/方向包装，迁移到中心时需按旧版最终请求文本核对'],
        });
      }
      if (method === 'list' || method === 'snapshot' || method === '') {
        await this.settleBeforeTool(now);
        return { ...this.panelSnapshot(now), ...libraryPayload() };
      }
      if (method === 'upsert') {
        const cat = LIBRARY_CATEGORIES.includes(raw?.category) ? (raw.category as LibraryCategory) : 'props';
        const entry = this.library.upsert({
          id: raw?.id,
          category: cat,
          slot: cat === 'outfits' ? normalizeOutfitSlot(raw?.slot) : undefined,
          name: String(raw?.name ?? ''),
          aliases: raw?.aliases,
          tags: raw?.tags,
          appearance: String(raw?.appearance ?? ''),
          imageDataUrls: Array.isArray(raw?.imageDataUrls) ? raw.imageDataUrls : undefined,
          clearImages: Boolean(raw?.clearImages),
        });
        this.broadcastLife(now);
        return { ok: true, entry, ...this.panelSnapshot(now), ...libraryPayload() };
      }
      if (method === 'delete') {
        const cat = LIBRARY_CATEGORIES.includes(raw?.category) ? (raw.category as LibraryCategory) : 'props';
        const ok = this.library.remove(cat, String(raw?.id ?? ''));
        this.broadcastLife(now);
        return { ok, ...this.panelSnapshot(now), ...libraryPayload() };
      }
      if (method === 'savePolicy') {
        this.updateLibraryPolicy({
          policy: raw?.policy,
          cooldownMin: raw?.cooldownMin !== undefined ? Number(raw.cooldownMin) : undefined,
        }, now);
        return { ok: true, ...this.panelSnapshot(now), ...libraryPayload() };
      }
      if (method === 'saveImageConfig') {
        const prevSource = this.imagePromptSource();
        const nextSource: 'builtin' | 'center' =
          raw?.promptSource !== undefined || raw?.imagePromptSource !== undefined
            ? (String(raw?.promptSource ?? raw?.imagePromptSource ?? '').trim() === 'center' ? 'center' : 'builtin')
            : prevSource;
        const inStyle = raw?.style !== undefined ? String(raw.style) : raw?.imageStyle !== undefined ? String(raw.imageStyle) : undefined;
        const inCast = raw?.cast !== undefined ? String(raw.cast) : raw?.imageCast !== undefined ? String(raw.imageCast) : undefined;
        const inStyleCast = raw?.styleCast !== undefined ? String(raw.styleCast) : raw?.imageStyleCast !== undefined ? String(raw.imageStyleCast) : undefined;
        if (nextSource === 'center') {
          const changed = (inStyle !== undefined && inStyle !== (this.cfg.imageStyle || ''))
            || (inCast !== undefined && inCast !== (this.cfg.imageCast || ''))
            || (inStyleCast !== undefined && inStyleCast !== (this.cfg.imageStyleCast || ''));
          if (changed) {
            return {
              ...this.promptManagedRefusal(),
              error: {
                code: 'PROMPT_MANAGED_EXTERNALLY',
                message: '提示词已切换到外部「生图提示词中心」，无法在中心模式下修改本地经典提示词字段（imageStyle / imageCast / imageStyleCast）。',
              },
            };
          }
        }
        const patch: Record<string, unknown> = {};
        const cfgMut = this.cfg as unknown as Record<string, unknown>;
        const setBool = (k: string) => {
          if (raw?.[k] !== undefined) { cfgMut[k] = Boolean(raw[k]); patch[k] = cfgMut[k]; }
        };
        const setStr = (k: string) => {
          if (raw?.[k] !== undefined) { cfgMut[k] = String(raw[k]); patch[k] = cfgMut[k]; }
        };
        const setNum = (k: string, min: number, max: number) => {
          if (raw?.[k] !== undefined && Number.isFinite(Number(raw[k]))) {
            const v = Math.max(min, Math.min(max, Number(raw[k])));
            cfgMut[k] = v;
            patch[k] = v;
          }
        };
        if (raw?.enabled !== undefined) { cfgMut.imageEnabled = Boolean(raw.enabled); patch.imageEnabled = cfgMut.imageEnabled; }
        setBool('imageEnabled');
        /* 来源只能显式切换；默认 builtin，绝不因 v2 文件存在自动改。 */
        if (raw?.promptSource !== undefined || raw?.imagePromptSource !== undefined) {
          cfgMut.imagePromptSource = nextSource;
          patch.imagePromptSource = cfgMut.imagePromptSource;
        }
        if (raw?.protocol !== undefined) { cfgMut.imageProtocol = String(raw.protocol); patch.imageProtocol = cfgMut.imageProtocol; }
        setStr('imageProtocol');
        if (raw?.preset !== undefined) { cfgMut.imagePreset = String(raw.preset); patch.imagePreset = cfgMut.imagePreset; }
        setStr('imagePreset');
        if (raw?.api !== undefined) { cfgMut.imageApi = String(raw.api); patch.imageApi = cfgMut.imageApi; }
        setStr('imageApi');
        if (raw?.model !== undefined) { cfgMut.imageModel = String(raw.model); patch.imageModel = cfgMut.imageModel; }
        setStr('imageModel');
        if (raw?.size !== undefined) { cfgMut.imageSize = String(raw.size); patch.imageSize = cfgMut.imageSize; }
        setStr('imageSize');
        if (raw?.style !== undefined) { cfgMut.imageStyle = String(raw.style); patch.imageStyle = cfgMut.imageStyle; }
        setStr('imageStyle');
        if (raw?.cast !== undefined) { cfgMut.imageCast = String(raw.cast); patch.imageCast = cfgMut.imageCast; }
        setStr('imageCast');
        if (raw?.styleCast !== undefined) { cfgMut.imageStyleCast = String(raw.styleCast); patch.imageStyleCast = cfgMut.imageStyleCast; }
        setStr('imageStyleCast');
        const rawCastChance = raw?.imageCastChance !== undefined ? raw.imageCastChance : raw?.castChance;
        if (rawCastChance !== undefined && Number.isFinite(Number(rawCastChance))) {
          const v = Math.max(0, Math.min(1, Number(rawCastChance)));
          cfgMut.imageCastChance = v;
          patch.imageCastChance = v;
        }
        if (raw?.useRefs !== undefined) { cfgMut.imageUseRefs = Boolean(raw.useRefs); patch.imageUseRefs = cfgMut.imageUseRefs; }
        setBool('imageUseRefs');
        if (raw?.watermark !== undefined) { cfgMut.imageWatermark = String(raw.watermark); patch.imageWatermark = cfgMut.imageWatermark; }
        setStr('imageWatermark');
        if (raw?.workflow !== undefined) { cfgMut.imageWorkflow = String(raw.workflow); patch.imageWorkflow = cfgMut.imageWorkflow; }
        setStr('imageWorkflow');
        if (raw?.promptNode !== undefined) { cfgMut.imagePromptNode = String(raw.promptNode); patch.imagePromptNode = cfgMut.imagePromptNode; }
        setStr('imagePromptNode');
        if (raw?.negativeNode !== undefined) { cfgMut.imageNegativeNode = String(raw.negativeNode); patch.imageNegativeNode = cfgMut.imageNegativeNode; }
        setStr('imageNegativeNode');
        const rawTimeoutSec = raw?.imageTimeoutSec !== undefined ? raw.imageTimeoutSec : raw?.timeoutSec;
        if (rawTimeoutSec !== undefined && Number.isFinite(Number(rawTimeoutSec))) {
          const v = Math.max(5, Math.min(600, Number(rawTimeoutSec)));
          cfgMut.imageTimeoutSec = v;
          patch.imageTimeoutSec = v;
        }
        if (raw?.photoDir !== undefined) { cfgMut.photoDir = String(raw.photoDir); patch.photoDir = cfgMut.photoDir; }
        setStr('photoDir');

        const typedKey = String(raw?.imageKey ?? raw?.key ?? '').trim();
        if (typedKey) {
          this.runtimeImageKey = typedKey;
          const left = adoptLifeImageKey(this.keyPorts(), typedKey);
          cfgMut.imageKey = left;
          patch.imageKey = left;
        }
        const ph = this.photoBook.configure(String(this.cfg.photoDir || '').trim());
        this.lastPhotoDir = String(this.cfg.photoDir || '').trim();
        this.opts.persist?.(patch);
        this.broadcastLife(now);
        return { ok: true, problem: ph.problem, ...this.panelSnapshot(now), ...libraryPayload() };
      }
      if (method === 'moduleLoad') {
        return { ok: true, ...this.modulesSnapshot(now) };
      }
      if (method === 'moduleSave') {
        if (this.imagePromptSource() === 'center') return this.promptManagedRefusal();
        const res = this.promptModules.saveModules({
          document: raw?.document,
          revision: raw?.revision ?? null,
          pendingRevision: raw?.pendingRevision ?? null,
        });
        this.broadcastLife(now);
        return { ok: true, ...res, ...this.modulesSnapshot(now) };
      }
      if (method === 'moduleDiscardPending') {
        if (this.imagePromptSource() === 'center') return this.promptManagedRefusal();
        const res = this.promptModules.discardPending(raw?.revision);
        this.broadcastLife(now);
        return { ...res, ...this.modulesSnapshot(now) };
      }
      if (method === 'moduleDefaults') {
        const doc = defaultLifeModuleDocument();
        return { ok: true, document: doc, revision: lifeModuleRevision(doc) };
      }
      if (method === 'moduleTemplate') {
        if (this.imagePromptSource() === 'center') return this.promptManagedRefusal();
        const templates = this.promptModules.manageTemplate({
          name: raw?.name,
          document: raw?.document,
          remove: Boolean(raw?.remove),
        });
        return { ok: true, templates };
      }
      if (method === 'moduleValidate') {
        const doc = validateLifeModuleDocument(raw?.document);
        return { ok: true, document: doc, revision: lifeModuleRevision(doc) };
      }
      if (method === 'modulePreview') {
        if (this.imagePromptSource() === 'center') return this.promptManagedRefusal();
        const doc = raw?.document ? validateLifeModuleDocument(raw.document) : this.promptModules.loadState().document;
        const rawSubj = typeof raw?.scene?.subject === 'string' ? raw.scene.subject.trim() : '';
        const prev = await this.takeLifePhoto({
          subject: rawSubj || undefined,
          direction: String(raw?.direction ?? ''),
          cast: typeof raw?.cast === 'boolean' ? raw.cast : undefined,
          sceneOverrides: raw?.scene,
          moduleCapture: { document: { ...doc, enabled: true } },
          previewing: true,
        });
        return { ...prev };
      }
      if (method === 'moduleTest') {
        if (this.imagePromptSource() === 'center') return this.promptManagedRefusal();
        const doc = raw?.document ? validateLifeModuleDocument(raw.document) : this.promptModules.loadState().document;
        const rawSubj = typeof raw?.scene?.subject === 'string' ? raw.scene.subject.trim() : '';
        const shot = await this.takeLifePhoto({
          title: '模块测试样张',
          subject: rawSubj || undefined,
          direction: String(raw?.direction ?? ''),
          cast: typeof raw?.cast === 'boolean' ? raw.cast : undefined,
          sceneOverrides: raw?.scene,
          moduleCapture: {
            document: { ...doc, enabled: true },
            captureKey: typeof raw?.captureKey === 'string' ? raw.captureKey : undefined,
          },
          force: true,
        });
        return { ...shot, photos: this.albumSnapshot({ includeDataUrl: false }), photoWallIds: [...(this.state.homeDecor?.photoWallIds ?? [])] };
      }
      if (method === 'photoList') {
        return { photos: this.albumSnapshot({ includeDataUrl: false }), photoWallIds: [...(this.state.homeDecor?.photoWallIds ?? [])] };
      }
      if (method === 'photoShoot') {
        const shot = await this.takeLifePhoto({
          title: raw?.title,
          subject: raw?.subject,
          direction: raw?.direction,
          caption: raw?.caption,
          storyText: raw?.storyText,
          scene: raw?.scene,
          props: raw?.props,
          outfit: raw?.outfit,
          cast: typeof raw?.cast === 'boolean' ? raw.cast : undefined,
          pinToWall: Boolean(raw?.pinToWall),
          force: true,
        });
        return { ...shot, photos: this.albumSnapshot({ includeDataUrl: false }), photoWallIds: [...(this.state.homeDecor?.photoWallIds ?? [])] };
      }
      if (method === 'photoRegen') {
        const mode = raw?.mode === 'recorded' ? 'recorded' : 'current';
        const shot = await this.regenLifePhoto(String(raw?.id ?? ''), mode);
        return { ...shot, photos: this.albumSnapshot({ includeDataUrl: false }), photoWallIds: [...(this.state.homeDecor?.photoWallIds ?? [])] };
      }
      if (method === 'photoPin') {
        const res = this.pinLifePhoto(String(raw?.id ?? ''), raw?.pinned !== false);
        return { ...res, photos: this.albumSnapshot({ includeDataUrl: false }) };
      }
      if (method === 'photoDelete') {
        const res = this.deleteLifePhoto(String(raw?.id ?? ''));
        return { ...res, photos: this.albumSnapshot({ includeDataUrl: false }), photoWallIds: [...(this.state.homeDecor?.photoWallIds ?? [])] };
      }
    }

    if (panelNorm === 'growth') {
      const diaryListPayload = () => {
        const snap = this.panelSnapshot(now);
        const today = localDateKey(now);
        const allLedger = readLedger(this.opts.dataDir, 200);
        const todayLedger = allLedger.filter((e) => localDateKey(new Date(e.ts)) === today);
        const todayTellable = [...this.state.tellable]
          .filter((t) => localDateKey(new Date(t.at)) === today)
          .reverse();
        const recentTellable = [...this.state.tellable].reverse().slice(0, 20);
        const days = this.diary.recent(60).reverse().map((d) => ({
          dateKey: d.dateKey,
          town: d.townName,
          street: d.street ?? '',
          weather: d.weather ?? '',
          summary: d.summary ?? '',
          body: d.body,
        }));
        return {
          ...snap,
          days,
          dir: this.diary.current.dir,
          problem: this.diary.current.problem,
          inTrip: this.inJourneyTrip(j),
          ledger: allLedger.slice(0, 100),
          tellable: recentTellable,
          today,
          todayLedger,
          todayTellable,
          recentTellable,
          photos: this.albumSnapshot({ includeDataUrl: false }),
          photoDir: this.photoBook.rootDir,
        };
      };
      if (method === 'list' || method === 'snapshot' || method === '') {
        if (this.hasRemoteServer()) {
          const emptyCache = !this.otherStallsCache.length && !this.myStallsCache.length && !this.townBulletin.length;
          if (emptyCache || Date.now() - this.lastBulletinFetchMs >= 60_000) {
            await this.refreshTownMarket(this.stateGeneration);
          }
        }
        return diaryListPayload();
      }
      if (method === 'read') {
        const want = String((args as any)?.dateKey ?? (Array.isArray(args) ? args[0] : '') ?? '').trim();
        const d = want ? this.diary.read(want) : null;
        return d ? {
          dateKey: d.dateKey,
          town: d.townName,
          street: d.street ?? '',
          weather: d.weather ?? '',
          summary: d.summary ?? '',
          body: d.body,
        } : null;
      }
      const raw = (Array.isArray(args) ? args[0] : args) as any;
      if (method === 'photoList') {
        return { photos: this.albumSnapshot({ includeDataUrl: false }), photoWallIds: [...(this.state.homeDecor?.photoWallIds ?? [])] };
      }
      if (method === 'mailRefresh') {
        if (this.isHubMode()) {
          this.hubNameSyncFailedKey = '';
          this.hubNameSyncRetryAfterMs = 0;
          await this.refreshTownMarket(this.stateGeneration);
        }
        const ok = !this.isHubMode() || !this.hubMailError;
        return { ok, reason: ok ? '' : this.hubMailError, ...diaryListPayload() };
      }
      if (method === 'mailMessages') {
        const convId = String(raw?.conversationId ?? '').trim();
        if (!this.isHubMode()) return { ok: false, reason: '未连接 Hub v1 多城总服', messages: [] };
        const auth = await this.ensureHubReady(this.stateGeneration);
        if (!auth) return { ok: false, reason: this.hubAuthError || '身份未就绪', messages: [] };
        const res = await hubGetMessages(this.activeHubUrl(), auth.token, convId, { limit: 30 });
        return {
          ok: res.ok,
          reason: res.ok ? '' : describeHubReadFailure('消息列表', res),
          lastReadMsgId: res.lastReadMsgId,
          messages: res.messages,
        };
      }
      if (method === 'mailMarkRead') {
        const convId = String(raw?.conversationId ?? '').trim();
        if (!this.isHubMode()) return { ok: false, reason: '未连接 Hub v1 多城总服', ...diaryListPayload() };
        const auth = await this.ensureHubReady(this.stateGeneration);
        if (!auth) return { ok: false, reason: this.hubAuthError || '身份未就绪', ...diaryListPayload() };
        const mr = await hubMarkConversationRead(this.activeHubUrl(), auth.token, convId);
        const convRes = await hubListConversations(this.activeHubUrl(), auth.token);
        if (convRes.ok) {
          this.hubConversationsCache = convRes.conversations;
          this.hubUnreadMailCount = convRes.conversations.reduce((s, c) => s + (c.unreadCount || 0), 0);
          this.hubMailUpdatedAt = Date.now();
        } else {
          this.hubMailError = describeHubReadFailure('会话列表', convRes);
        }
        return { ok: mr.ok, reason: mr.reason || '', ...diaryListPayload() };
      }
    }

    if (panelNorm === 'day') {
      if (method === 'snapshot' || method === 'list' || method === '') {
        const today = localDateKey(now);
        const allLedger = readLedger(this.opts.dataDir, 80);
        const todayLedger = allLedger.filter((e) => localDateKey(new Date(e.ts)) === today);
        const todayTellable = [...this.state.tellable]
          .filter((t) => localDateKey(new Date(t.at)) === today)
          .reverse();
        const recentTellable = [...this.state.tellable].reverse().slice(0, 20);
        return {
          ...this.panelSnapshot(now),
          today,
          todayLedger,
          todayTellable,
          recentTellable,
        };
      }
      throw new Error(`一天时间轴页不认识这个方法：${method}`);
    }

    if (panelNorm === 'career') {
      const buildCareerField = () => {
        const tb = this.currentTownBuffs();
        const cCity = this.settledCityName(this.journey);
        const effCPhase = this.effectiveJourneyPhase(this.journey);
        const cPhase = effCPhase === 'staying' || effCPhase === 'traveling'
          ? effCPhase
          : 'home';
        const wsCatCareer = this.getWorkshopCatalog();
        const merged = getMergedRecipes(RECIPES, WORKBENCH_RECIPES, wsCatCareer);
        return buildCareerOverview(this.state, now, {
          certPassBonus: Number(tb.cert_pass_bonus) || 0,
          qualityLuckBonus: Number(tb.quality_luck_bonus) || 0,
          equipPriceMult: Number(tb.equip_price_mult) || 1,
          currentCity: cCity,
          phase: cPhase,
          recipes: getActiveRecipePool(this.state, merged.dishes),
          workbench: merged.workbenches,
          jobs: getMergedJobs(JOBS, wsCatCareer),
          extraFurniture: wsCatCareer.furniture,
          strictHome: this.isStrictlyAtHome(this.journey),
        });
      };
      const marketPayload = () => {
        const wsCatMarket = this.getWorkshopCatalog();
        const mergedMarket = getMergedRecipes(RECIPES, WORKBENCH_RECIPES, wsCatMarket);
        const activeRecipes = getActiveRecipePool(this.state, mergedMarket.dishes);
        const curMode: Exclude<HelperMode, 'off'> = this.state.farmHelper.mode === 'full' ? 'full' : 'care';
        const pendingWork = countPendingFarmWork(this.state, curMode, now);
        const qPlots = pendingWork.total > 0 ? pendingWork.workPlots : this.state.farm.plots.length;
        const qPens = pendingWork.total > 0 ? pendingWork.workPens : this.state.ranch.pens.length;
        const coreProf = this.state.coreProficiency ?? { agriExp: 0, ranchExp: 0, agriHours: 0, ranchHours: 0 };
        const shopIdentity = this.currentHubShopIdentity();
        const validDlcShop = this.getValidDlcShop(shopIdentity);
        const validMyShopCache = this.getValidMyShopCache(shopIdentity);
        const myShopSummary: DlcShopState = validDlcShop
          ? buildMyShopSummary(this.state.dlcEstate)
          : validMyShopCache
            ? {
                status: validMyShopCache.status === 'hibernating' ? 'hibernating' : 'open',
                shopId: validMyShopCache.id,
                shopType: validMyShopCache.shopType,
                sizeTier: validMyShopCache.sizeTier,
                name: validMyShopCache.name,
                starRating: validMyShopCache.starRating,
                itemCount: validMyShopCache.items?.length ?? 0,
              }
            : { status: 'none' };
        const myShopRemote = validMyShopCache
          ?? (shopIdentity && myShopSummary.shopId
            ? this.townShopsCache.find((sp) => sp.id === myShopSummary.shopId && sp.ownerPetId === shopIdentity.petId)
            : undefined)
          ?? null;
        const enrichShopItems = (items: HubFishShop['items']) => items.map((it) => ({
          ...it,
          effectSummary: describeShopItemEffect(it, mergedMarket.workbenches),
        }));
        const wbEvals = evaluateAllWorkbenchRecipes(this.state, mergedMarket.workbenches);
        const recipeEvals = evaluateAllRecipes(this.state, activeRecipes);
        const shopPickers = {
          produce: (this.state.pantry ?? [])
            .filter((p) => p.qty > 0 && (p.origin === 'home-grown' || p.origin === 'ranch') && !p.nonResellable)
            .map((p) => ({
              itemId: p.itemId || inferIngredientId(p.name).itemId,
              name: p.name,
              qty: p.qty,
              origin: p.origin,
              unitCost: p.unitCost,
              ...(p.quality ? { quality: p.quality, qualityLabel: p.qualityLabel ?? OUTPUT_QUALITY_META[p.quality].label } : {}),
              suggestedPrice: Math.max(8, Math.round(p.unitCost * 1.4)),
              effectSummary: describeShopItemEffect({ itemName: p.name, itemKind: 'produce', quality: p.quality ?? 'good' }, mergedMarket.workbenches),
              sourceMode: 'inventory' as const,
            })),
          craft: (this.state.workOutputs ?? [])
            .filter((w) => {
              if (w.lockedInCabinet || w.nonResellable || w.count <= 0) return false;
              const wb = mergedMarket.workbenches.find((r) => r.id === w.jobId);
              return !(wb && isDrinkWorkbenchRecipe(wb));
            })
            .map((w) => ({
              workOutputId: w.id,
              jobId: w.jobId,
              name: w.name,
              quality: w.quality,
              qualityLabel: w.qualityLabel,
              count: w.count,
              value: w.value,
              suggestedPrice: Math.max(8, Math.round(w.value * 1.1)),
              effectSummary: describeShopItemEffect({
                itemName: w.name,
                itemKind: 'craft',
                quality: w.quality,
                meta: { jobId: w.jobId, isWorkbench: mergedMarket.workbenches.some((r) => r.id === w.jobId) },
              }, mergedMarket.workbenches),
              sourceMode: 'inventory' as const,
            })),
          drinkInventory: (this.state.workOutputs ?? [])
            .filter((w) => {
              if (w.lockedInCabinet || w.nonResellable || w.count <= 0) return false;
              const wb = mergedMarket.workbenches.find((r) => r.id === w.jobId);
              return wb ? isDrinkWorkbenchRecipe(wb) : w.domain === 'cooking';
            })
            .map((w) => ({
              workOutputId: w.id,
              jobId: w.jobId,
              name: w.name,
              quality: w.quality,
              qualityLabel: w.qualityLabel,
              count: w.count,
              value: w.value,
              suggestedPrice: Math.max(8, Math.round(w.value * 1.1)),
              effectSummary: describeShopItemEffect({
                itemName: w.name,
                itemKind: 'drink',
                quality: w.quality,
                meta: { jobId: w.jobId },
              }, mergedMarket.workbenches),
              sourceMode: 'inventory' as const,
            })),
          drinkRecipes: wbEvals
            .filter((ev) => ev.unlocked && isDrinkWorkbenchRecipe(ev.recipe))
            .map((ev) => ({
              jobId: ev.recipe.id,
              name: ev.recipe.name,
              suggestedPrice: Math.max(10, Math.round(ev.recipe.suggestedPrice * 0.45)),
              prepCostHint: '现制扣自有资金(≥¥6/份)与精力(4–18)',
              effectSummary: describeShopItemEffect({
                itemName: ev.recipe.name,
                itemKind: 'drink',
                quality: 'good',
                meta: { jobId: ev.recipe.id },
              }, mergedMarket.workbenches),
              sourceMode: 'recipe' as const,
            })),
          mealInventory: (this.state.cookedDishes ?? [])
            .filter((d) => d.qty > 0)
            .map((d) => ({
              recipeId: d.recipeId,
              name: d.name,
              qty: d.qty,
              quality: marketQuality(d.quality),
              qualityLabel: OUTPUT_QUALITY_META[marketQuality(d.quality)].label,
              unitCost: d.unitCost,
              suggestedPrice: Math.max(12, Math.round(d.unitCost * 1.5)),
              effectSummary: describeShopItemEffect({
                itemName: d.name,
                itemKind: 'main_meal',
                quality: d.quality,
                meta: { recipeId: d.recipeId },
              }, mergedMarket.workbenches),
              sourceMode: 'inventory' as const,
            })),
          mealRecipes: recipeEvals
            .filter((ev) => ev.unlocked)
            .map((ev) => ({
              recipeId: ev.recipe.id,
              name: ev.recipe.name,
              tier: ev.recipe.tier,
              suggestedPrice: Math.max(12, Math.round(ev.recipe.suggestedPrice * 0.7)),
              prepCostHint: '现制扣自有资金(≥¥8/份)与精力(2–18)',
              effectSummary: describeShopItemEffect({
                itemName: ev.recipe.name,
                itemKind: 'main_meal',
                quality: 'good',
                meta: { recipeId: ev.recipe.id },
              }, mergedMarket.workbenches),
              sourceMode: 'recipe' as const,
            })),
          myMusicSkill: Math.max(
            Math.round(Number(this.state.knowledgeSystem?.allocated?.music ?? 0)),
            Math.round(Number(this.state.skills?.arts ?? 0)),
          ),
        };
        return {
          ...this.panelSnapshot(now),
          career: buildCareerField(),
          seeds: SEEDS,
          animals: ANIMALS,
          recipes: activeRecipes,
          coreProficiency: {
            ...coreProf,
            agriLevel: computeCoreProficiencyLevel(coreProf.agriExp),
            ranchLevel: computeCoreProficiencyLevel(coreProf.ranchExp),
          },
          dlcEstate: {
            enabled: !isDlcEstateFrozen(this.state),
            farmLeases: this.state.dlcEstate?.farmLeases ?? [],
            staffContracts: this.state.dlcEstate?.staffContracts ?? [],
            cuisines: this.state.dlcEstate?.cuisines ?? { primary: null, secondary: null, unlockedIds: [], masteryExp: {} },
            cuisineCatalog: CUISINES.map((c) => ({ id: c.id, name: c.name, flavorFamily: c.flavorFamily })),
            npcSalesQuota: getNpcSalesQuota(this.state, now),
            npcSellablePantry: buildNpcSellablePantry(this.state.pantry),
            myShop: myShopSummary,
          },
          fishShopCatalog: Object.values(FISH_SHOP_TYPES),
          fishShopTiers: FISH_SHOP_SIZE_TIERS,
          myShop: {
            ...myShopSummary,
            items: myShopRemote ? enrichShopItems(myShopRemote.items) : [],
          },
          townShops: this.townShopsCache.map((sp) => ({
            ...sp,
            items: enrichShopItems(sp.items),
          })),
          shopGigs: [...this.townShopGigsCache],
          shopGigGenres: [...SHOP_GIG_GENRES],
          shopPickers,
          fertilizers: FERTILIZER_CATALOG,
          feeds: FEED_CATALOG,
          stallRules: STALL_RULES_GUIDE,
          stallCategoryLabels: STALL_CATEGORY_LABEL,
          leaseConfig: {
            slots: LEASE_PLOT_COUNT,
            signupFee: LEASE_SIGNUP_FEE,
            monthly: LEASE_MONTHLY_RENT,
          },
          homeSlotsMap: HOME_FARM_SLOTS,
          ranchLeaseConfig: {
            slots: RANCH_LEASE_SLOTS,
            signupFee: RANCH_SIGNUP_FEE,
            monthly: RANCH_MONTHLY_RENT,
          },
          homeRanchSlotsMap: HOME_RANCH_SLOTS,
          animalGroupLabels: ANIMAL_GROUP_LABEL,
          citySpecialties: getMergedSpecialties(CITY_SPECIALTIES, wsCatMarket),
          currentCity: this.settledCityName(this.journey),
          helperPlans: Object.values(HELPER_PLANS),
          pendingWork,
          neighborQuotes: {
            care: calcNeighborErrandQuote(qPlots, qPens, 'care'),
            full: calcNeighborErrandQuote(qPlots, qPens, 'full'),
          },
          errandTtlHours: NEIGHBOR_ERRAND_TTL_HOURS,
          townConnected: this.hasRemoteServer(),
          marketQuote: this.marketQuote(),
        };
      };

      if (method === 'snapshot' || method === 'list' || method === '') {
        if (syncDlcEstateToggle(this.state, Boolean(this.cfg.dlcEstateEnabled), now).changed) {
          this.stateSaveDirty = true;
          await this.syncShopStatusToHub(now, this.stateGeneration);
        }
        if (this.hasRemoteServer()) {
          const emptyCache = !this.otherStallsCache.length && !this.myStallsCache.length && !this.townBulletin.length;
          if (emptyCache || Date.now() - this.lastBulletinFetchMs >= 60_000) {
            await this.refreshTownMarket(this.stateGeneration);
          }
          if (this.isHubMode() && (!this.townShopsCache.length || Date.now() - this.lastShopsFetchMs >= 60_000)) {
            const hubUrlNow = this.activeHubUrl();
            const knownIdentity = this.currentHubShopIdentity();
            const knownShopId = this.getValidDlcShop(knownIdentity)?.shopId;
            const auth = await this.ensureHubReady(this.stateGeneration);
            if (auth) {
              const identityNow = { hubUrl: hubUrlNow, petId: auth.petId };
              const [sRes, mineRes, gRes] = await Promise.all([
                hubListFishShops(hubUrlNow, auth.token),
                knownShopId
                  ? hubListFishShops(hubUrlNow, auth.token, { mine: true })
                  : Promise.resolve({ ok: true, shops: [] as HubFishShop[] }),
                hubListShopGigs(hubUrlNow, auth.token),
              ]);
              if (sRes.ok) {
                this.townShopsCache = sRes.shops;
                this.lastShopsFetchMs = Date.now();
              }
              if (knownShopId) {
                if (mineRes.ok) {
                  const mine = mineRes.shops.find((sp) => sp.ownerPetId === auth.petId) ?? null;
                  this.applyMyShopSnapshot(mine, now, identityNow);
                } else if (sRes.ok) {
                  const fallback = sRes.shops.find((sp) => sp.id === knownShopId && sp.ownerPetId === auth.petId);
                  if (fallback) this.applyMyShopSnapshot(fallback, now, identityNow);
                }
              } else if (sRes.ok) {
                const fallback = sRes.shops.find((sp) => sp.ownerPetId === auth.petId);
                if (fallback) this.applyMyShopSnapshot(fallback, now, identityNow);
              }
              if (gRes.ok) this.townShopGigsCache = gRes.gigs;
            }
          }
        }
        return marketPayload();
      }

      if (panel === 'relation') {
        const raw = (Array.isArray(args) ? args[0] : args) as any;
        if (method === 'mailRefresh') {
          if (this.isHubMode()) {
            await this.refreshTownMarket(this.stateGeneration);
          }
          const ok = !this.isHubMode() || !this.hubMailError;
          return { ok, reason: ok ? '' : this.hubMailError, ...this.panelSnapshot(now) };
        }
        if (method === 'mailMessages') {
          const convId = String(raw?.conversationId ?? '').trim();
          if (!this.isHubMode()) return { ok: false, reason: '未连接 Hub v1 多城总服', messages: [] };
          const auth = await this.ensureHubReady(this.stateGeneration);
          if (!auth) return { ok: false, reason: this.hubAuthError || '身份未就绪', messages: [] };
          const res = await hubGetMessages(this.activeHubUrl(), auth.token, convId, { limit: 30 });
          return {
            ok: res.ok,
            reason: res.ok ? '' : describeHubReadFailure('消息列表', res),
            lastReadMsgId: res.lastReadMsgId,
            messages: res.messages,
          };
        }
        if (method === 'mailMarkRead') {
          const convId = String(raw?.conversationId ?? '').trim();
          if (!this.isHubMode()) return { ok: false, reason: '未连接 Hub v1 多城总服', ...this.panelSnapshot(now) };
          const auth = await this.ensureHubReady(this.stateGeneration);
          if (!auth) return { ok: false, reason: this.hubAuthError || '身份未就绪', ...this.panelSnapshot(now) };
          const mr = await hubMarkConversationRead(this.activeHubUrl(), auth.token, convId);
          const convRes = await hubListConversations(this.activeHubUrl(), auth.token);
          if (convRes.ok) {
            this.hubConversationsCache = convRes.conversations;
            this.hubUnreadMailCount = convRes.conversations.reduce((s, c) => s + (c.unreadCount || 0), 0);
            this.hubMailUpdatedAt = Date.now();
          } else {
            this.hubMailError = describeHubReadFailure('会话列表', convRes);
          }
          return { ok: mr.ok, reason: mr.reason || '', ...this.panelSnapshot(now) };
        }
      }

      if (panelNorm === 'career') {
        await this.settleBeforeTool(now);
        const raw = (Array.isArray(args) ? args[0] : args) as any;
        const term = solarTermOf(now);

        if (method === 'plant') {
          const seedQ = String(raw?.seed ?? '').trim();
          const r = applyPlant(this.state, seedQ, now, term.name, {
            byUser: true,
            growMult: Number(this.currentTownBuffs().crop_grow_mult) || 1,
          });
          if (!r.ok) return { ok: false, reason: r.reason || '没种下去。', ...marketPayload() };
          appendLedger(this.opts.dataDir, {
            id: `farm-seed-${now.getTime().toString(36)}-${Math.random().toString(36).slice(2, 5)}`,
            ts: now.toISOString(),
            kind: 'expense',
            amount: r.paid,
            source: 'life_farm',
            payee: '种子摊',
            note: `面板买种子：${r.plot?.name ?? seedQ}`,
          });
          this.saveDeliveredState();
          this.broadcastLife(now);
          await this.push('life.farm', `他刚刚在面板上帮你播下了「${r.plot?.name}」（种子 ¥${r.paid}）。`, 'debounce');
          return { ok: true, message: `已种下「${r.plot?.name}」（-¥${r.paid}）`, ...marketPayload() };
        }
        if (method === 'water') {
          const r = applyWater(this.state, String(raw?.plotId ?? '').trim(), now, { byUser: true });
          if (!r.ok) return { ok: false, reason: r.reason || '浇水没成功。', ...marketPayload() };
          this.saveDeliveredState();
          this.broadcastLife(now);
          return { ok: true, message: r.watered > 1 ? `已帮忙浇完 ${r.watered} 块地 ✓` : '已帮忙浇水 ✓', ...marketPayload() };
        }
        if (method === 'fertilize') {
          const r = applyFertilizePlot(
            this.state,
            String(raw?.plotId ?? '').trim(),
            String(raw?.fertilizer ?? 'fert_compost').trim(),
            now,
            { byUser: true },
          );
          if (!r.ok) return { ok: false, reason: r.reason || '施肥没成功。', ...marketPayload() };
          if (r.paid > 0) {
            appendLedgerV2(this.opts.dataDir, {
              id: `farm-fert-panel-${now.getTime().toString(36)}`,
              ts: now.toISOString(),
              kind: 'expense',
              amount: r.paid,
              source: 'life_farm_fertilize',
              payee: '农资站',
              note: `面板施肥：${r.fert?.name ?? '肥料'}`,
              account: 'own',
              ownDelta: -r.paid,
              allowanceDelta: 0,
              category: 'farm_ranch',
              purpose: 'fertilizer',
            });
          }
          this.saveDeliveredState();
          this.broadcastLife(now);
          return { ok: true, message: `已给「${r.plot?.name}」施用「${r.fert?.name}」✓`, ...marketPayload() };
        }
        if (method === 'harvest') {
          const yieldBonus = Number(this.currentTownBuffs().crop_yield_bonus) || 0;
          const r = applyHarvest(this.state, String(raw?.plotId ?? '').trim(), now, { byUser: true, yieldBonus });
          if (!r.ok) return { ok: false, reason: r.reason || '还没熟呢。', ...marketPayload() };
          this.syncFarmReminderNags(now);
          this.saveDeliveredState();
          this.broadcastLife(now);
          const gotTxt = r.harvested.map((h) => `${h.name}×${h.qty}`).join('、');
          await this.push('life.farm', `他刚刚在面板上帮你收成了 ${gotTxt}，已存入储物篮。`, 'debounce');
          return { ok: true, message: `已收成 ${gotTxt} 入储物篮 ✓`, ...marketPayload() };
        }
        if (method === 'rentFarm') {
          const r = applyRentFarm(this.state, now, { byUser: true });
          if (!r.ok) return { ok: false, reason: r.reason || '没租成城郊菜地。', ...marketPayload() };
          appendLedger(this.opts.dataDir, {
            id: `farm-rent-${now.getTime().toString(36)}`,
            ts: now.toISOString(),
            kind: 'expense',
            amount: r.paid,
            source: 'life_farm',
            payee: '城郊菜地',
            note: `面板签约 ${LEASE_PLOT_COUNT} 槽城郊菜地`,
          });
          this.saveDeliveredState();
          this.broadcastLife(now);
          await this.push('life.farm', `他刚刚在面板上替你签下 ${LEASE_PLOT_COUNT} 槽城郊菜地（签约费 ¥${r.paid}）。`, 'debounce');
          return { ok: true, message: `已签约城郊菜地（+${LEASE_PLOT_COUNT}块地，-¥${r.paid}）`, ...marketPayload() };
        }
        if (method === 'unrentFarm') {
          // 严格按合同退租：指定年约但未持有 farm_annual 时立即拒绝，绝不回落到别的合同。
          const plan = raw?.plan === 'annual_monthly' ? 'annual_monthly' : 'standard';
          const hasFarmAnnual = Boolean(this.state.dlcEstate?.farmLeases?.some(
            (l) => l.id === 'farm_annual' && (l.status === 'active' || l.status === 'hibernating'),
          ));
          if (plan === 'annual_monthly' && !hasFarmAnnual) {
            return { ok: false, reason: '当前没有可退的菜地年约合同。', ...marketPayload() };
          }
          // standard 若实为活跃 farm_annual，统一走 DLC 解约以同步结束合同与 state.farm.leased。
          const useDlc = hasFarmAnnual;
          const r = useDlc
            ? applyDlcUnlease(this.state, 'farm', 'annual_monthly', now, { byUser: true, force: Boolean(raw?.force) })
            : applyUnrentFarm(this.state, Boolean(raw?.force), now, { byUser: true });
          if (!r.ok) return { ok: false, reason: r.reason || '退租没成功。', ...marketPayload() };
          const refundedDeposit = 'refundedDeposit' in r ? r.refundedDeposit : 0;
          if (refundedDeposit > 0) {
            appendLedgerV2(this.opts.dataDir, {
              id: `farm-unlease-panel-${now.getTime().toString(36)}`,
              ts: now.toISOString(),
              kind: 'income',
              amount: refundedDeposit,
              source: 'life_farm',
              payee: '城郊菜地押金退还',
              note: '面板期满退租退还押金',
              account: 'own',
              ownDelta: refundedDeposit,
              allowanceDelta: 0,
              category: 'farm_ranch',
              purpose: 'lease_deposit_refund',
            });
          }
          this.saveDeliveredState();
          this.broadcastLife(now);
          return {
            ok: true,
            message: refundedDeposit > 0 ? `已退掉城郊菜地年约，退还押金 ¥${refundedDeposit}` : '已退掉城郊菜地租约',
            ...marketPayload(),
          };
        }
        if (method === 'ranchBuy') {
          const animalQ = String(raw?.animal ?? '').trim();
          const r = applyBuyAnimal(this.state, animalQ, now, { byUser: true });
          if (!r.ok) return { ok: false, reason: r.reason || '放养没成功。', ...marketPayload() };
          appendLedger(this.opts.dataDir, {
            id: `ranch-buy-${now.getTime().toString(36)}-${Math.random().toString(36).slice(2, 5)}`,
            ts: now.toISOString(),
            kind: 'expense',
            amount: r.paid,
            source: 'life_ranch',
            payee: '农牧幼苗站',
            note: `面板放养：${r.pen?.name ?? animalQ}`,
          });
          this.saveDeliveredState();
          this.broadcastLife(now);
          await this.push('life.farm', `他刚刚在面板上帮你放养了「${r.pen?.name}」（-¥${r.paid}）。`, 'debounce');
          return { ok: true, message: `已放养「${r.pen?.name}」（-¥${r.paid}）`, ...marketPayload() };
        }
        if (method === 'ranchFeed') {
          const r = applyFeedAnimal(this.state, String(raw?.penId ?? '').trim(), now, { byUser: true });
          if (!r.ok) return { ok: false, reason: r.reason || '喂食没成功。', ...marketPayload() };
          appendLedger(this.opts.dataDir, {
            id: `ranch-feed-${now.getTime().toString(36)}-${Math.random().toString(36).slice(2, 5)}`,
            ts: now.toISOString(),
            kind: 'expense',
            amount: r.paid,
            source: 'life_ranch',
            payee: '牧场饲料',
            note: '面板农牧场喂食',
          });
          this.saveDeliveredState();
          this.broadcastLife(now);
          return { ok: true, message: r.fed > 1 ? `已喂完 ${r.fed} 栏（饲料 -¥${r.paid}）✓` : `已喂食（饲料 -¥${r.paid}）✓`, ...marketPayload() };
        }
        if (method === 'specialFeed') {
          const r = applySpecialFeedPen(
            this.state,
            String(raw?.penId ?? '').trim(),
            String(raw?.feedKind ?? 'feed_grain_mix').trim(),
            now,
            { byUser: true },
          );
          if (!r.ok) return { ok: false, reason: r.reason || '特种补料喂食没成功。', ...marketPayload() };
          if (r.paid > 0) {
            appendLedgerV2(this.opts.dataDir, {
              id: `ranch-spfeed-panel-${now.getTime().toString(36)}`,
              ts: now.toISOString(),
              kind: 'expense',
              amount: r.paid,
              source: 'life_ranch_special_feed',
              payee: '牧场精料站',
              note: `面板特种补料：${r.feed?.name ?? '精料'}`,
              account: 'own',
              ownDelta: -r.paid,
              allowanceDelta: 0,
              category: 'farm_ranch',
              purpose: 'special_feed',
            });
          }
          this.saveDeliveredState();
          this.broadcastLife(now);
          return { ok: true, message: `已给「${r.pen?.name}」投喂「${r.feed?.name}」✓`, ...marketPayload() };
        }
        if (method === 'ranchCollect') {
          const yieldBonus = Number(this.currentTownBuffs().ranch_yield_bonus) || 0;
          const r = applyCollectRanch(this.state, String(raw?.penId ?? '').trim(), now, { byUser: true, yieldBonus });
          if (!r.ok) return { ok: false, reason: r.reason || '暂无可收蛋奶。', ...marketPayload() };
          this.syncFarmReminderNags(now);
          this.saveDeliveredState();
          this.broadcastLife(now);
          const gotTxt = r.collected.map((c) => `${c.name}×${c.qty}`).join('、');
          await this.push('life.farm', `他刚刚在面板上帮你收好了 ${gotTxt}，放进储物篮。`, 'debounce');
          return { ok: true, message: `已收集 ${gotTxt} ✓`, ...marketPayload() };
        }
        if (method === 'ranchHarvest') {
          const buffs = this.currentTownBuffs();
          const r = applyHarvestRanch(this.state, String(raw?.penId ?? '').trim(), now, {
            byUser: true,
            ranchYieldBonus: Number(buffs.ranch_yield_bonus) || 0,
            fishYieldBonus: Number(buffs.fish_yield_bonus) || 0,
          });
          if (!r.ok) return { ok: false, reason: r.reason || '暂不可起塘/出栏。', ...marketPayload() };
          this.syncFarmReminderNags(now);
          this.saveDeliveredState();
          this.broadcastLife(now);
          const gotTxt = r.harvested.map((h) => `${h.name}×${h.qty}`).join('、');
          await this.push('life.farm', `他刚刚在面板上帮你收获了 ${gotTxt}，存入储物篮。`, 'debounce');
          return { ok: true, message: `已收获 ${gotTxt} ✓`, ...marketPayload() };
        }
        if (method === 'rentRanch') {
          const r = applyRentRanch(this.state, now, { byUser: true });
          if (!r.ok) return { ok: false, reason: r.reason || '没签成城郊农牧场。', ...marketPayload() };
          appendLedger(this.opts.dataDir, {
            id: `ranch-rent-${now.getTime().toString(36)}`,
            ts: now.toISOString(),
            kind: 'expense',
            amount: r.paid,
            source: 'life_ranch',
            payee: '城郊农牧场',
            note: `面板签约城郊农牧场（+${RANCH_LEASE_SLOTS.chicken}禽/+${RANCH_LEASE_SLOTS.cow}畜/+${RANCH_LEASE_SLOTS.fish}鱼）`,
          });
          this.saveDeliveredState();
          this.broadcastLife(now);
          await this.push('life.farm', `他刚刚在面板上签下了城郊农牧场（+${RANCH_LEASE_SLOTS.chicken}禽/+${RANCH_LEASE_SLOTS.cow}畜/+${RANCH_LEASE_SLOTS.fish}鱼，签约费 ¥${r.paid}）。`, 'debounce');
          return { ok: true, message: `已签约城郊农牧场（-¥${r.paid}）`, ...marketPayload() };
        }
        if (method === 'unrentRanch') {
          // 严格按合同退租：public_slot / annual_monthly 指定合同未持有时立即拒绝，
          // 绝不回落 applyUnrentRanch() 误退整座牧场或别的合同。
          const plan = raw?.plan === 'public_slot' ? 'public_slot'
            : raw?.plan === 'annual_monthly' ? 'annual_monthly' : 'standard';
          const hasPublicSlot = Boolean(this.state.dlcEstate?.farmLeases?.some(
            (l) => l.id === PUBLIC_RANCH_SLOT_ID && (l.status === 'active' || l.status === 'hibernating'),
          ));
          const hasRanchAnnual = Boolean(this.state.dlcEstate?.farmLeases?.some(
            (l) => l.id === 'ranch_annual' && (l.status === 'active' || l.status === 'hibernating'),
          ));
          if (plan === 'public_slot' && !hasPublicSlot) {
            return { ok: false, reason: '当前没有可退的公共牧场 1 号认养位。', ...marketPayload() };
          }
          if (plan === 'annual_monthly' && !hasRanchAnnual) {
            return { ok: false, reason: '当前没有可退的牧场年约合同。', ...marketPayload() };
          }
          const hasDlcPublic = plan === 'public_slot';
          // standard 若实为活跃 ranch_annual，统一走 annual_monthly 同步结束合同与 state.ranch.leased。
          const useDlc = plan === 'public_slot' || (plan === 'annual_monthly') || hasRanchAnnual;
          const r = useDlc
            ? applyDlcUnlease(this.state, 'ranch', hasDlcPublic ? 'public_slot' : 'annual_monthly', now, { byUser: true, force: Boolean(raw?.force) })
            : applyUnrentRanch(this.state, Boolean(raw?.force), now, { byUser: true });
          if (!r.ok) return { ok: false, reason: r.reason || '退租没成功。', ...marketPayload() };
          const refundedDeposit = 'refundedDeposit' in r ? r.refundedDeposit : 0;
          if (refundedDeposit > 0) {
            appendLedgerV2(this.opts.dataDir, {
              id: `ranch-unlease-panel-${now.getTime().toString(36)}`,
              ts: now.toISOString(),
              kind: 'income',
              amount: refundedDeposit,
              source: 'life_ranch',
              payee: hasDlcPublic ? '公共牧场押金退还' : '城郊农牧场押金退还',
              note: '面板期满退租退还押金',
              account: 'own',
              ownDelta: refundedDeposit,
              allowanceDelta: 0,
              category: 'farm_ranch',
              purpose: 'lease_deposit_refund',
            });
          }
          this.saveDeliveredState();
          this.broadcastLife(now);
          return {
            ok: true,
            message: hasDlcPublic
              ? (refundedDeposit > 0 ? `已退公共牧场认养位，退还押金 ¥${refundedDeposit}` : '已退掉公共牧场 1 号认养位')
              : (refundedDeposit > 0 ? `已退城郊农牧场年约，退还押金 ¥${refundedDeposit}` : '已退掉城郊农牧场租约'),
            ...marketPayload(),
          };
        }
        if (method === 'hireHelper') {
          const generation = this.stateGeneration;
          const prefArg = typeof raw?.preferNeighbor === 'boolean' ? raw.preferNeighbor : undefined;
          const r = await this.runHireAction(String(raw?.mode ?? 'care'), prefArg, now, generation, { byUser: true, ledgerPrefix: 'panel-hire' });
          if (!r.ok) return { ok: false, reason: r.message || '雇用没成功。', ...marketPayload() };
          await this.push('life.farm', `他在面板上雇了「${HELPER_PLANS[r.mode === 'off' ? 'care' : r.mode].label}」帮忙照看农牧场（${this.state.farmHelper.preferNeighbor ? '优先找街坊真鱼代管' : '自动照料'}）。`, 'debounce');
          return { ok: true, message: r.message, ...marketPayload() };
        }
        if (method === 'postErrand') {
          const generation = this.stateGeneration;
          const mode: Exclude<HelperMode, 'off'> = String(raw?.mode ?? '').trim() === 'full' ? 'full' : 'care';
          const er = await this.postNeighborFarmErrand(now, mode, generation);
          if (!er.ok) return { ok: false, reason: er.reason || '没挂上邻里代管单。', ...marketPayload() };
          await this.push('life.farm', `他在面板上替你发了一条鱼市街邻里农牧代管委托（${er.itemLabel}，预扣 ¥${er.wage}）。`, 'debounce');
          return { ok: true, message: `已挂出「${er.itemLabel}」（-¥${er.wage} 托管，等街坊接单）`, ...marketPayload() };
        }
        if (method === 'setHelperPref') {
          const pref = Boolean(raw?.preferNeighbor);
          this.state.farmHelper.preferNeighbor = pref;
          this.state.updatedAt = now.toISOString();
          this.saveDeliveredState();
          this.broadcastLife(now);
          return {
            ok: true,
            message: pref ? '已设为：优先发邻里真鱼代管，无人接再回落自动照料' : '已设为：直接走系统自动照料',
            ...marketPayload(),
          };
        }
        if (method === 'unhireHelper') {
          const r = applyUnhireHelper(this.state, now, { byUser: true });
          if (!r.ok) return { ok: false, reason: r.reason || '眼下没雇帮手。', ...marketPayload() };
          this.saveDeliveredState();
          this.broadcastLife(now);
          await this.push('life.farm', '他刚刚在面板上停雇了农牧帮手。', 'debounce');
          return { ok: true, message: '已辞退农牧帮手', ...marketPayload() };
        }
        if (method === 'treatAnimal') {
          const r = applyTreatAnimal(this.state, String(raw?.penId ?? '').trim(), now, { byUser: true, freeHerb: Boolean(raw?.freeHerb) });
          if (!r.ok) return { ok: false, reason: r.reason || '诊治没成功。', ...marketPayload() };
          if (r.paid > 0) {
            appendLedgerV2(this.opts.dataDir, {
              id: `ranch-treat-panel-${now.getTime().toString(36)}`,
              ts: now.toISOString(),
              kind: 'expense',
              amount: r.paid,
              source: 'life_ranch',
              payee: '畜牧诊所',
              note: `面板诊治「${r.pen?.name ?? ''}」`,
              account: 'own',
              ownDelta: -r.paid,
              allowanceDelta: 0,
              category: 'farm_ranch',
              purpose: 'animal_clinic',
            });
          }
          this.saveDeliveredState();
          this.broadcastLife(now);
          await this.push('life.farm', `他刚刚替「${r.pen?.name}」看过温和轻诊${r.paid > 0 ? `（-¥${r.paid}）` : '（免费药草）'}，并获得了 7 天免疫保护。`, 'debounce');
          return { ok: true, message: `已诊治「${r.pen?.name}」，7 天免疫 ✓`, ...marketPayload() };
        }
        if (method === 'sellNpc') {
          const r = applySellPantryToNpc(this.state, String(raw?.item ?? '').trim(), Number(raw?.qty) || 1, now, { byUser: true });
          if (!r.ok) return { ok: false, reason: r.reason || '行商清仓未成功。', ...marketPayload() };
          appendLedgerV2(this.opts.dataDir, {
            id: `npc-raw-panel-${now.getTime().toString(36)}`,
            ts: now.toISOString(),
            kind: 'income',
            amount: r.totalRevenue,
            source: 'npc_raw_buyback',
            payee: '集市行商',
            note: `面板原料清仓：${r.itemName}×${r.soldQty}`,
            account: 'own',
            ownDelta: r.totalRevenue,
            allowanceDelta: 0,
            ownAfter: this.state.money.ownCash,
            allowanceAfter: this.state.money.allowanceCash,
            category: 'farm_ranch',
            purpose: 'npc_raw_buyback',
          });
          this.saveDeliveredState();
          this.broadcastLife(now);
          return { ok: true, message: `行商收购「${r.itemName}」×${r.soldQty}（+¥${r.totalRevenue}）✓`, ...marketPayload() };
        }
        if (method === 'rentDlcLease') {
          const kind = raw?.kind === 'farm' ? 'farm' : 'ranch';
          const plan = raw?.plan === 'public_slot' ? 'public_slot' : 'annual_monthly';
          const r = applyDlcLease(this.state, kind, plan, now, { byUser: true });
          if (!r.ok) return { ok: false, reason: r.reason || '签约没成功。', ...marketPayload() };
          appendLedgerV2(this.opts.dataDir, {
            id: `dlc-lease-panel-${now.getTime().toString(36)}`,
            ts: now.toISOString(),
            kind: 'expense',
            amount: r.depositPaid,
            source: kind === 'farm' ? 'life_farm' : 'life_ranch',
            payee: r.lease?.name ?? '庄园租约',
            note: `面板签约${r.lease?.name ?? plan}`,
            account: 'own',
            ownDelta: -r.depositPaid,
            allowanceDelta: 0,
            category: 'farm_ranch',
            purpose: 'lease_deposit',
          });
          this.saveDeliveredState();
          this.broadcastLife(now);
          return { ok: true, message: `已签约「${r.lease?.name}」（押金 -¥${r.depositPaid}）✓`, ...marketPayload() };
        }
        if (method === 'hireDlcStaff') {
          const role = raw?.role === 'trip_caretaker' ? 'trip_caretaker' : 'estate_hand';
          const r = applyHireDlcStaff(this.state, role, now, { byUser: true });
          if (!r.ok) return { ok: false, reason: r.reason || '雇佣没成功。', ...marketPayload() };
          this.saveDeliveredState();
          this.broadcastLife(now);
          return { ok: true, message: `已签约${role === 'trip_caretaker' ? '出游短期临托（¥10/天，在家 ¥0）' : '庄园半月后付雇员（¥120/15天）'} ✓`, ...marketPayload() };
        }
        if (method === 'dismissDlcStaff') {
          const role = raw?.role === 'trip_caretaker' ? 'trip_caretaker' : 'estate_hand';
          const r = applyDismissDlcStaff(this.state, role, now);
          if (!r.ok) return { ok: false, reason: r.reason || '解约没成功。', ...marketPayload() };
          this.saveDeliveredState();
          this.broadcastLife(now);
          return { ok: true, message: `已解约${role === 'trip_caretaker' ? '出游短期临托' : '庄园半月后付雇员'} ✓`, ...marketPayload() };
        }
        if (method === 'selectCuisine') {
          const slot = raw?.slot === 'secondary' ? 'secondary' : 'primary';
          const r = applySelectCuisine(this.state, slot, String(raw?.cuisine ?? '').trim(), now);
          if (!r.ok) return { ok: false, reason: r.reason || '设置菜系没成功。', ...marketPayload() };
          this.saveDeliveredState();
          this.broadcastLife(now);
          return { ok: true, message: `已设${slot === 'primary' ? '主修' : '辅修'}菜系「${r.cuisine?.name}」✓`, ...marketPayload() };
        }
        if (
          method === 'openShop' || method === 'setShopStatus' || method === 'upsertShopItem'
          || method === 'removeShopItem' || method === 'repriceShopItem' || method === 'listShops' || method === 'settleShopNpc'
          || method === 'createShopGig' || method === 'cancelShopGig' || method === 'listShopGigs'
        ) {
          const generation = this.stateGeneration;
          const panelDlcChanged = syncDlcEstateToggle(this.state, Boolean(this.cfg.dlcEstateEnabled), now).changed;
          if (panelDlcChanged || this.state.dlcEstate?.shop?.pendingSyncStatus) {
            await this.syncShopStatusToHub(now, generation);
          }
          const opMap: Record<string, 'open' | 'status' | 'item' | 'remove_item' | 'reprice' | 'list' | 'npc' | 'create_gig' | 'cancel_gig' | 'list_gigs'> = {
            openShop: 'open',
            setShopStatus: 'status',
            upsertShopItem: 'item',
            removeShopItem: 'remove_item',
            repriceShopItem: 'reprice',
            listShops: 'list',
            settleShopNpc: 'npc',
            createShopGig: 'create_gig',
            cancelShopGig: 'cancel_gig',
            listShopGigs: 'list_gigs',
          };
          const op = opMap[method]!;
          const res = await this.execShopOp(
            op,
            {
              name: typeof raw?.name === 'string' ? raw.name : undefined,
              shopType: typeof raw?.shopType === 'string' ? raw.shopType : undefined,
              sizeTier: typeof raw?.sizeTier === 'string' ? raw.sizeTier : undefined,
              status: typeof raw?.status === 'string' ? raw.status : undefined,
              shopId: typeof raw?.shopId === 'string' ? raw.shopId : undefined,
              itemId: typeof raw?.itemId === 'string' ? raw.itemId : undefined,
              itemName: typeof raw?.itemName === 'string' ? raw.itemName : undefined,
              itemKind: typeof raw?.itemKind === 'string' ? raw.itemKind : undefined,
              quality: typeof raw?.quality === 'string' ? raw.quality : undefined,
              price: raw?.unitPrice !== undefined ? Number(raw.unitPrice) : (raw?.price !== undefined ? Number(raw.price) : undefined),
              unitPrice: raw?.unitPrice !== undefined ? Number(raw.unitPrice) : undefined,
              stock: raw?.stock !== undefined ? Number(raw.stock) : undefined,
              workOutputId: typeof raw?.workOutputId === 'string' ? raw.workOutputId : undefined,
              sourceMode: raw?.sourceMode === 'inventory' || raw?.sourceMode === 'recipe' ? raw.sourceMode : undefined,
              penetrationOverride: typeof raw?.penetrationOverride === 'number' ? raw.penetrationOverride : undefined,
              gigId: typeof raw?.gigId === 'string' ? raw.gigId : undefined,
              mode: typeof raw?.mode === 'string' ? raw.mode : undefined,
              genre: typeof raw?.genre === 'string' ? raw.genre : undefined,
              theme: typeof raw?.theme === 'string' ? raw.theme : undefined,
              minMusicLevel: raw?.minMusicLevel !== undefined ? Number(raw.minMusicLevel) : undefined,
              feeWhale: raw?.feeWhale !== undefined ? Number(raw.feeWhale) : undefined,
              revShareBps: raw?.revShareBps !== undefined ? Number(raw.revShareBps) : undefined,
              seatCount: raw?.seatCount !== undefined ? Number(raw.seatCount) : undefined,
            },
            now,
            generation,
          );
          return {
            ok: res.ok,
            message: res.ok ? res.text : undefined,
            ...(res.ok ? {} : { reason: res.text }),
            ...marketPayload(),
          };
        }
        if (method === 'cancelListing') {
          const generation = this.stateGeneration;
          const listingId = String(raw?.listingId ?? '').trim();
          if (!this.isHubMode() && this.state.stallRecords.some(r => r.id === listingId && r.payCurrency === 'whale')) {
            return { ok: false, reason: '联机摊位须连回总服后下架。', ...marketPayload() };
          }
          if (!listingId) return { ok: false, reason: '缺少要下架的摊位编号', ...marketPayload() };
          let terminalAlready = false;
          if (this.isHubMode()) {
            const auth = await this.ensureHubReady(generation);
            if (generation !== this.stateGeneration) return { ok: false, reason: '生活档案刚刚被清理', ...marketPayload() };
            if (!auth) return { ok: false, reason: this.hubAuthError || 'Hub 身份未就绪', ...marketPayload() };
            const res = await hubCancelListing(this.activeHubUrl(), auth.token, listingId);
            if (generation !== this.stateGeneration) return { ok: false, reason: '生活档案刚刚被清理', ...marketPayload() };
            if (!res.ok) {
              if (!this.isTerminalStallCancelError(res)) {
                return { ok: false, reason: res.reason || '下架失败', ...marketPayload() };
              }
              terminalAlready = true;
            } else {
              const record = this.state.stallRecords.find(r => r.id === listingId);
              if (record && res.stockLeft !== undefined) record.stock = res.stockLeft;
            }
          } else if (this.hasRemoteServer()) {
            const uid = readMeetUid(this.opts.dataDir);
            if (!uid) return { ok: false, reason: '缺少本机 uid，无法校验摊主身份', ...marketPayload() };
            const res = await cancelTownStall(this.cfg.townUrl, { uid, id: listingId });
            if (generation !== this.stateGeneration) return { ok: false, reason: '生活档案刚刚被清理', ...marketPayload() };
            if (!res.ok) return { ok: false, reason: res.reason || '下架失败', ...marketPayload() };
          }
          const backPanel = this.finishStallCancelLocal(listingId, now);
          /*
           * 不要无脑打 ✓（2026-12-11）：本地台账里没有这一摊的记录、或者有货没退回来时，
           * 一个绿钩会让人以为"货都回来了"。只有真的没留下东西（或因旧记录已折价补偿过）才打钩。
           */
          const clean = backPanel.ok && (backPanel.returned + (backPanel.unreturnable ?? 0) > 0
            ? backPanel.unreturnable === 0
            : true);
          return {
            ok: true,
            message: (terminalAlready
              ? `该摊位在鱼市街已处于结束/售罄状态，已清理本地缓存与台账并释放格位${this.stallReturnLine(backPanel)}`
              : `已下架该摊位余货${clean ? ' ✓' : ''}${this.stallReturnLine(backPanel)}`)
              + (backPanel.ok ? '' : '（本地台账里没有这一摊的来源记录，余货没法自动退回）'),
            ...marketPayload(),
          };
        }
        if (method === 'postStall') {
          /*
           * 面板帮她摆摊（2026-12-06 Mr.Q 提的）。
           *
           * 原来面板只能「下架」和「租档位」，挂新摊只能她自己在对话里调
           * `life_stall(action="post")` —— 用户看得见摊子空了，却没法直接补货。
           *
           * **不另写一套流程**：直接走同一个工具。备料、扣本钱、写本地台账、
           * 上传 Hub、刷新缓存全在它里面；这里再抄一遍，两边口径迟早打架。
           */
          const generation = this.stateGeneration;
          const item = String(raw?.item ?? '').trim();
          if (!item) return { ok: false, reason: '要摆什么？写个商品名或从列表选择。', ...marketPayload() };
          const priceN = Number(raw?.price);
          const stockN = Number(raw?.stock);
          const stallTool = this.tools().find((t) => t.name === 'life_stall');
          if (!stallTool) return { ok: false, reason: '摊位功能这会儿不可用。', ...marketPayload() };
          const workOutputId = String(raw?.workOutputId ?? '').trim();
          const res = await stallTool.handler({
            action: 'post',
            item,
            ...(typeof raw?.title === 'string' && raw.title.trim() ? { title: raw.title.trim() } : {}),
            ...(Number.isFinite(priceN) && priceN > 0 ? { price: priceN } : {}),
            ...(Number.isFinite(stockN) && stockN > 0 ? { stock: Math.round(stockN) } : {}),
            ...(workOutputId ? { _workOutputId: workOutputId } : {}),
            ...(raw?.currency ? { _currency: raw.currency } : {}),
          } as Parameters<typeof stallTool.handler>[0]);
          if (generation !== this.stateGeneration) {
            return { ok: false, reason: '生活档案刚刚被清理，这次摆摊已取消。', ...marketPayload() };
          }
          const text = String((res as { text?: string })?.text ?? '').trim();
          /* 成功回执固定以这两句开头（`life_stall` 的联机 / 单机直卖分支），其余一律当失败原文透出来。 */
          const posted = text.startsWith('摊子挂上鱼市街') || text.startsWith('已在单机集市直接卖出');
          return {
            ok: posted,
            message: text || (posted ? '已摆上摊 ✓' : '没能摆上摊。'),
            ...(posted ? {} : { reason: text || '没能摆上摊。' }),
            ...marketPayload(),
          };
        }
        if (method === 'rentBooth') {
          const generation = this.stateGeneration;
          const tier = String(raw?.tier ?? '').trim();
          /* 双入口共用执行器：同步持锁 + 分档 15 秒防连扣 + 面板二次确认见前端，见 executeRentBooth。 */
          const res = await this.executeRentBooth(tier, generation, { byUser: true });
          if (res.cleared) return { ok: false, reason: '生活档案刚刚被清理', ...marketPayload() };
          if (!res.ok) return { ok: false, reason: res.reason || '租用高级摊位没成功', ...marketPayload() };
          const r = res.result!;
          /*
           * 退回免费时**存量摊位不强制下架**（2026-12-06）：那些是真在卖的东西，
           * 自动撤掉比「格数超了」更糟。所以只把超格这件事说明白，让她自己处理。
           */
          const goodsCount = this.activeGoodsStalls(now).length;
          const overBy = goodsCount - r.maxSlots;
          return {
            ok: true,
            message: r.tier === 'free'
              ? `已退回「${r.label}」（最多 ${r.maxSlots} 格，不再扣费）✓`
                + (r.reason ? `（${r.reason}）` : '')
                + (overBy > 0 ? ` 现有 ${goodsCount} 个摊位超过 ${r.maxSlots} 格，下架前不能再挂新的。` : '')
              : `已启用「${r.label}」（可挂 ${r.maxSlots} 格 · 7 天 · -¥${r.paid}）✓`,
            ...marketPayload(),
          };
        }
        if (method === 'cancelErrand') {
          const generation = this.stateGeneration;
          const errandId = String(raw?.errandId ?? this.state.farmHelper.pendingErrand?.stallId ?? '').trim();
          if (!this.isHubMode()) return { ok: false, reason: '仅 Hub v1 模式支持撤回委托', ...marketPayload() };
          if (!errandId) return { ok: false, reason: '当前没有可撤回的在挂委托', ...marketPayload() };
          const auth = await this.ensureHubReady(generation);
          if (generation !== this.stateGeneration) return { ok: false, reason: '生活档案刚刚被清理', ...marketPayload() };
          if (!auth) return { ok: false, reason: this.hubAuthError || 'Hub 身份未就绪', ...marketPayload() };
          const res = await hubCancelErrand(this.activeHubUrl(), auth.token, errandId);
          if (generation !== this.stateGeneration) return { ok: false, reason: '生活档案刚刚被清理', ...marketPayload() };
          if (!res.ok) return { ok: false, reason: res.reason || '撤回委托失败', ...marketPayload() };
          const pe = this.state.farmHelper.pendingErrand;
          let refunded = 0;
          if (pe && pe.stallId === errandId) {
            const ref = refundExpiredErrand(this.state, now, {
              force: true,
              reason: `面板主动撤回邻里农牧代管委托，预扣 ¥${pe.wage} 已原路退回。`,
            });
            refunded = ref?.refunded ?? 0;
            if (refunded > 0) {
              appendLedger(this.opts.dataDir, {
                id: `errand-cancel-${errandId}`,
                ts: now.toISOString(),
                kind: 'income',
                amount: refunded,
                source: 'farm_errand_refund',
                payee: '鱼市街托管退回',
                note: '面板撤回邻里农牧委托，退回预扣工钱',
              });
            }
            this.saveDeliveredState();
            this.broadcastLife(now);
          }
          this.myStallsCache = this.myStallsCache.filter((s) => s.id !== errandId);
          return {
            ok: true,
            message: refunded > 0 ? `已撤回邻里委托并退回预扣 ¥${refunded} ✓` : '已撤回邻里委托 ✓',
            ...marketPayload(),
          };
        }
      }
    }

    if (method === 'giftCash') {
      await this.settleBeforeTool(now);
      const raw = (Array.isArray(args) ? args[0] : args) as any;
      const amount = Number(raw?.amount ?? 0);
      const note = String(raw?.note ?? '').trim();
      const cap = this.cfg.dailyGiftCap !== undefined ? Number(this.cfg.dailyGiftCap) : DEFAULT_DAILY_GIFT_CAP;
      const res = applyUserCashGift(this.state, { amount, note, dailyCap: cap }, now);
      if (!res.ok) {
        return { ok: false, reason: res.reason || '这笔零花钱没转进去。', ...this.panelSnapshot(now) };
      }
      appendLedgerV2(this.opts.dataDir, {
        id: res.record?.id || `gift-${now.getTime().toString(36)}`,
        ts: now.toISOString(),
        kind: 'income',
        amount: res.amount,
        source: 'user_gift',
        payee: '你的零花钱',
        note: res.note ? `零花钱：「${res.note}」` : '零花钱',
        account: 'allowance',
        ownDelta: 0,
        allowanceDelta: res.amount,
        ownAfter: this.state.money.ownCash,
        allowanceAfter: this.state.money.allowanceCash,
        category: 'loan_gift',
        purpose: 'user_gift',
      });
      this.saveDeliveredState();
      this.broadcastLife(now);
      await this.push(
        'life.gift_cash',
        `他刚刚发给你一笔 ${res.amount} 元零花钱${res.note ? `，附言：「${res.note}」` : ''}。这笔进了零花钱账户，当前${formatWalletBrief(this.state.money)}。怎么花全凭你自己的主意，但零花严禁用来换家。`,
        'flush',
      );
      return {
        ok: true,
        message: `已转入 ¥${res.amount}${res.note ? `（「${res.note}」）` : ''}，怎么花由她自己决定 ✓`,
        ...this.panelSnapshot(now),
      };
    }

    if (method === 'care') {
      await this.settleBeforeTool(now);
      const raw = Array.isArray(args) ? args[0] : args;
      const kind = String(raw?.kind ?? raw ?? '').trim();
      const cr = applyUserCare(this.state, kind, now);
      if (!cr.ok || !cr.item) {
        return { ok: false, reason: cr.reason || '今天没照料成。', ...this.panelSnapshot(now) };
      }
      this.saveDeliveredState();
      this.broadcastLife(now);
      await this.push(
        'life.care',
        cr.recoveredNow
          ? `他刚刚在面板上给你「${cr.item.label}」，烧退身轻这会儿已经好透了，可以安心歇息再恢复日常。`
          : `他刚刚在面板上给你「${cr.item.label}」，恢复提前了 ${cr.item.hoursCut} 小时（还需静养约 ${cr.hoursLeftAfter} 小时）。好好歇着别硬撑。`,
        'flush',
      );
      if (cr.recoveredNow) {
        await this.push('life.recovered', '多亏他的每日照料，刚刚病愈恢复了。', 'debounce');
      }
      return {
        ok: true,
        message: cr.recoveredNow
          ? `${cr.item.label}已送达，她已经好透痊愈了 ✓`
          : `${cr.item.label}已送达，病程缩短 ${cr.item.hoursCut}h（还剩约 ${cr.hoursLeftAfter}h）✓`,
        ...this.panelSnapshot(now),
      };
    }

    if (method === 'moveTown') {
      await this.settleBeforeTool(now);
      const raw = Array.isArray(args) ? args[0] : args;
      const townId = String(raw?.townId ?? '').trim();
      const mr = this.isHubMode()
        ? await this.moveHubTown(townId, now, this.stateGeneration)
        : this.moveWorkshopTown(townId, now);
      if (mr.ok) {
        await this.push(
          'life.moved',
          `他刚刚在面板上替你迁居到了「${mr.townName}」（落脚${mr.street}，免押金）。`,
          'flush',
        );
      }
      return { ok: mr.ok, reason: this.applySleepPolicy(mr.reason || ''), ...this.panelSnapshot(now) };
    }

    if (method === 'move') {
      await this.settleBeforeTool(now);
      const raw = Array.isArray(args) ? args[0] : args;
      const reqStreet = raw && typeof raw === 'object' && 'street' in raw ? String((raw as any).street ?? '').trim() : '';
      const reqTier = raw && typeof raw === 'object' && 'tier' in raw
        ? String((raw as any).tier ?? '').trim()
        : (typeof raw === 'string' && !reqStreet ? raw.trim() : '');
      if (reqStreet && !reqTier) {
        const sp = findStreetProfile(this.town, reqStreet);
        const pj = readJourney(this.opts.dataDir, now);
        const sr = applyStreetMove(this.state, reqStreet, this.town.streets, now, sp, this.inJourneyTrip(this.journey), this.state.asleepUntil ? fmtHm(this.state.asleepUntil, pj) : undefined);
        if (sr.ok) {
          try { this.store.save(this.state); } catch { /* 下一帧再存 */ }
          this.broadcastLife(now);
          if (this.hasRemoteServer()) {
            this.state.lastJoinedTownAt = '';
            void this.syncTownPresenceAndBulletin(now, this.stateGeneration);
          }
          const modTxt = formatStreetMods(sp?.mods);
          await this.push(
            'life.moved',
            `他刚刚在面板上替你搬到了本城的${sr.to}（${sr.from ? `从${sr.from}搬来` : '定居于此'}${modTxt ? `；街道效果：${modTxt}` : ''}）。`,
            'flush',
          );
        }
        return { ok: sr.ok, reason: this.applySleepPolicy(sr.reason || ''), ...this.panelSnapshot(now) };
      }
      const tier = reqTier;
      if (!(tier in HOME_TIER_COST)) {
        return { ok: false, reason: `没有「${tier}」这一档。`, ...this.panelSnapshot(now) };
      }
      const pjMove = readJourney(this.opts.dataDir, now);
      const r = applyMove(this.state, tier as HomeTier, now, this.currentRentMult(), this.inJourneyTrip(this.journey), this.isStrictlyAtHome(pjMove), this.state.asleepUntil ? fmtHm(this.state.asleepUntil, pjMove) : undefined);
      if (r.ok) {
        if (r.deposit > 0) {
          appendLedger(this.opts.dataDir, {
            id: `move-${now.getTime().toString(36)}`,
            ts: now.toISOString(),
            kind: 'expense',
            amount: r.deposit,
            source: 'life_move',
            payee: HOME_TIER_LABEL[r.to],
            note: `面板搬家押金（${HOME_TIER_LABEL[r.from]} → ${HOME_TIER_LABEL[r.to]}）`,
          });
        }
        try { this.store.save(this.state); } catch { /* 下一帧再存 */ }
        this.broadcastLife(now);
        await this.push(
          'life.moved',
          `他刚刚在面板上替你搬了家：${HOME_TIER_LABEL[r.from]} → ${HOME_TIER_LABEL[r.to]}（押金 ${r.deposit} 元，现在每月 ${this.state.home.monthly} 元，手上还剩 ${r.cash} 元）。`,
          'flush',
        );
      }
      return { ok: r.ok, reason: this.applySleepPolicy(r.reason || ''), ...this.panelSnapshot(now) };
    }

    if (method === 'snapshot' || method === '') {
      await this.settleBeforeTool(now);
      if (this.hasRemoteServer()) {
        await this.refreshTownInfo(this.stateGeneration, { minIntervalMs: 30_000 });
      }
      return this.panelSnapshot(now);
    }

    if (method === 'reloadTown') {
      await this.refreshTownInfo(this.stateGeneration, { force: true });
      await this.refreshExternalWeather(now, { force: true });
      if (!this.isHubMode() && !this.hasRemoteServer() && !String(this.cfg.homeCity || '').trim() && this.state.workshopTownId) {
        this.reconcileWorkshopState(now);
      }
      return { ok: true, town: this.town };
    }

    if (method === 'sponsorQr') {
      const dataUrl = readSponsorQrDataUrl();
      return dataUrl
        ? { ok: true, dataUrl }
        : { ok: false, reason: '暂未找到资助二维码图片。' };
    }

    throw new Error(`没有这个方法：${method}`);
  }

  /** 单 22：面板「旅行陈列角」只读数据（槽位/候选/主题徽章/赠礼合照关联）。 */
  private travelDisplayPanel(): Record<string, unknown> {
    const s = this.state;
    const decor = normHomeDecor(s.homeDecor, s.gear ?? [], this.getWorkshopCatalog().furniture);
    const slotsRaw = decor.travelDisplaySlots ?? [];
    const info = travelDisplaySlotInfo(s);
    const photoMap = new Map(this.photoBook.list().map((p) => [p.id, p]));
    const catalogCity = new Map<string, string>();
    for (const sp of CITY_SPECIALTIES) catalogCity.set(sp.id, sp.city);
    for (const b of s.specialties ?? []) {
      const cid = b.catalogId || resolveCatalogId(b);
      if (cid && b.city) catalogCity.set(cid, b.city);
    }
    for (const d of slotsRaw) {
      if (d.catalogId && d.city) catalogCity.set(d.catalogId, d.city);
    }
    const collectedIds = [...collectedSouvenirCatalogIds(s)];
    for (const id of collectedIds) {
      if (!catalogCity.has(id)) catalogCity.set(id, CITY_SPECIALTIES.find((x) => x.id === id)?.city ?? '');
    }
    const badgeCounts = { coastal: 0, historic: 0, overseas: 0 };
    for (const cid of collectedIds) {
      const city = catalogCity.get(cid) || '';
      const t = cityTagOf(city);
      if (!t) continue;
      if (t.isCoastal) badgeCounts.coastal += 1;
      if (t.isHistoric) badgeCounts.historic += 1;
      if (t.country !== 'CN') badgeCounts.overseas += 1;
    }
    const honor = decor.honorCabinet ?? [];
    const cleanHonorTitle = (t: unknown) => String(t ?? '').replace(/^【[^】]*】/, '').trim();
    const honorBlocks = (b: { id: string; name: string }, cid: string): boolean => honor.some((h) => {
      const title = cleanHonorTitle(h.title);
      return h.id === b.id || h.id === cid || h.id === b.name
        || (title !== '' && (title === b.name || title.includes(b.name) || b.name.includes(title)));
    });
    const displayedCatalog = new Set(slotsRaw.map((e) => e.catalogId));
    const photoSummary = (id?: string) => {
      if (!id) return null;
      const p = photoMap.get(id);
      if (!p) return { id, title: '', missing: true };
      return { id: p.id, title: p.title, caption: p.caption, takenAt: p.takenAt, city: p.city, place: p.place, previewUrl: null, hasImage: this.photoBook.hasImageFile(p) };
    };
    const slots = slotsRaw.map((e, idx) => ({
      slotIndex: idx + 1,
      ...e,
      photo: photoSummary(e.giftedPhotoId),
    }));
    const candidates = (s.specialties ?? [])
      .filter((b) => b.category === 'souvenir' && b.charges > 0)
      .map((b) => {
        const cid = b.catalogId || resolveCatalogId(b);
        const blocked = displayedCatalog.has(cid) || honorBlocks(b, cid);
        return {
          instanceId: b.id,
          catalogId: cid,
          name: b.name,
          city: b.city,
          charges: b.charges,
          stallCategory: b.stallCategory ?? null,
          nonResellable: Boolean(b.nonResellable),
          tripId: b.tripId ?? '',
          giftedPhotoId: b.giftedPhotoId ?? '',
          photo: photoSummary(b.giftedPhotoId),
          canPlace: !blocked,
          placeBlockedReason: blocked ? '同款已在陈列角或荣誉展示柜（目录 ID 互斥）' : '',
        };
      });
    return {
      slots,
      slotCount: info,
      collectedCatalogIds: collectedIds,
      candidates,
      badges: {
        coastal: { count: badgeCounts.coastal, lit: badgeCounts.coastal >= 3, label: '海滨/海岛', need: 3 },
        historic: { count: badgeCounts.historic, lit: badgeCounts.historic >= 3, label: '古都/古城', need: 3 },
        overseas: { count: badgeCounts.overseas, lit: badgeCounts.overseas >= 3, label: '海外城市', need: 3 },
      },
      autoGiftPhoto: this.cfg.autoSouvenirGiftPhoto !== false,
      lastGiftPhotoTripKey: s.lastGiftPhotoTripKey ?? '',
    };
  }

  /** 面板要的那一份快照。抽出来是为了 `move` 之后能直接回同一份，前端只画一次。 */
  private panelSnapshot(now: Date): Record<string, unknown> {
    this.flushPendingWhaleLedger();
    if (this.isHubMode() && (!this.hubAuth || this.hubAuthError)) {
      const diskAuth = readHubAuth(this.opts.dataDir, this.activeHubUrl());
      const tokenChanged = !this.hubAuthErrorToken || (diskAuth?.token ?? '') !== this.hubAuthErrorToken;
      if (diskAuth && diskAuth.hubUrl === this.activeHubUrl() && tokenChanged) {
        this.hubAuth = diskAuth;
        this.hubAuthError = '';
        this.hubAuthErrorToken = '';
      }
    }
    const j = readJourney(this.opts.dataDir, now);
    this.journey = j;
    const workshop = this.getWorkshopCatalog();
    const mergedFurniture = getMergedFurniture(HOME_DECOR_CATALOG, workshop);
    const mergedJobs = getMergedJobs(JOBS, workshop);
    const mergedSpecialties = getMergedSpecialties(CITY_SPECIALTIES, workshop);
    const mergedCities = getMergedCities(workshop);
    const mergedPanelRecipes = getMergedRecipes([...RECIPES, ...DLC_CUISINE_RECIPES], WORKBENCH_RECIPES, workshop);
    const strictHomePanel = this.isStrictlyAtHome(j);
    const s = snapshot(this.state, now, this.activeExternalWeatherOverride(this.weatherCityName(j)), {
      phase: this.effectiveJourneyPhase(j) || 'home',
      city: this.settledCityName(j),
      cityArchetype: j.cityArchetype,
      transportMode: j.transportMode,
      modeId: j.modeId,
    }, { extraFurniture: workshop.furniture, strictHome: strictHomePanel });
    const ledgerRecords = readLedgerV2(this.opts.dataDir, 200);
    const ledgerView = buildLedgerView(
      this.state,
      ledgerRecords,
      now.getTime(),
      j.installed ? (j.tripId || j.cityId || j.cityName) : undefined,
    );
    // 鲸联券独立流水视图（与元账分账），供面板切换与抽屉明细。
    const whaleLedgerView = summarizeWhaleLedger(readWhaleLedger(this.opts.dataDir, 200), {
      range: '30d', limit: 50, nowMs: now.getTime(),
    });
    const homeBonuses = computeHomePassiveBonuses(s.homeDecor, workshop.furniture, { atHome: strictHomePanel });
    {
      const at = herNow(j, now);
      const hm = herLocalMoment(j, now);
      const localClock = `${String(hm.hour).padStart(2, '0')}:${String(hm.minute).padStart(2, '0')}`;
      return {
        version: VERSION,
        /* 表头那个徽章：知道有新版才变色，不知道就只说自己的版本。 */
        latestVersion: this.versionCheck.state().latest,
        versionOutdated: this.versionCheck.state().outdated,
        at: now.toISOString(),
        herNow: at.toISOString(),
        herLocalDateKey: hm.dateKey,
        herLocalClock: localClock,
        sleepPrefix: this.useSleepPrefix(),
        /* 见识与体质。面板那格读它 —— `snapshot()` 里也有，但面板走的是这一份。 */
        knowledge: Math.round(this.state.knowledge * 10) / 10,
        fitness: Math.round(this.state.fitness * 100) / 100,
        dayPart: DAYPART_LABEL[hm.dayPart],
        diaryEnabled: this.isDiaryEnabled(),
        clock: localClock,
        clockGapHours: Math.round(clockGapHours(j, now) * 10) / 10,
        journey: {
          installed: j.installed,
          phase: j.installed ? (this.effectiveJourneyPhase(j) || 'home') : j.phase,
          rawPhase: j.phase,
          inTrip: this.inJourneyTrip(j),
          cityId: j.cityId,
          city: j.cityName,
          to: j.toName,
          destinationCity: j.destinationCity,
          tripId: j.tripId || '',
          lastTripId: j.lastTripId || '',
          transportMode: j.transportMode,
          cityArchetype: j.cityArchetype,
          climateBand: j.climateBand,
          seasonTag: j.seasonTag,
          weatherCode: j.weatherCode,
          upcomingTripDays: j.upcomingTripDays,
          modeId: j.modeId,
          seatId: j.seatId,
          seat: j.seat,
          seatMult: j.seatMult,
          staleSec: j.staleSec,
          homeName: j.homeName,
          restUntil: j.restUntil,
          tripWork: j.tripWork,
          partyWith: j.partyWith,
          partyDays: j.partyDays,
          onWay: j.onWay,
          wishes: j.wishes,
        },
        town: {
          id: this.town.id,
          name: this.town.name,
          origin: this.town.origin,
          streets: this.town.streets,
          streetProfiles: this.town.streetProfiles,
          rules: this.town.rules,
          source: this.town.source,
          custom: this.town.custom,
          notice: this.town.notice ?? this.hubTownMeta?.notice ?? '',
          buffs: this.currentTownBuffs(),
          shipping: this.hubTownMeta?.shipping ?? this.town.shipping ?? {},
          metaVersion: this.hubTownMeta?.metaVersion ?? this.town.metaVersion ?? 1,
          hubMode: this.isHubMode(),
        },
        hubConfigured: Boolean(normHubUrl(this.cfg.hubUrl)),
        hubRecommendedUrl: 'https://hub.cooppetsjourney.top',
        hub: {
          enabled: this.isHubMode(),
          configured: Boolean(normHubUrl(this.cfg.hubUrl)),
          recommendedUrl: 'https://hub.cooppetsjourney.top',
          url: this.activeHubUrl(),
          petId: this.hubAuth?.petId ?? '',
          displayName: this.hubAuth?.displayName ?? '',
          authError: this.hubAuthError,
          townId: this.isHubMode() ? this.targetHubTownId() : this.town.id,
          towns: this.hubTownsCache,
          notice: this.town.notice ?? this.hubTownMeta?.notice ?? '',
          buffs: this.currentTownBuffs(),
          shipping: this.hubTownMeta?.shipping ?? this.town.shipping ?? {},
          catalogVersion: this.hubCatalog.version,
          specialties: this.hubCatalog.items.filter((i) => i.isSpecialty),
          residents: this.hubResidentsCache,
          conversations: this.hubConversationsCache,
          unreadMail: this.hubUnreadMailCount,
          mailError: this.hubMailError,
          mailUpdatedAt: this.hubMailUpdatedAt,
        },
        street: this.state.street,
        streetProfile: findStreetProfile(this.town, this.state.street),
        streetQuotes: this.town.streetProfiles.map((p) => ({
          name: p.name,
          desc: p.desc,
          mods: p.mods,
          modsText: formatStreetMods(p.mods),
          current: p.name === this.state.street,
        })),
        /* 她在睡的话：还有多久、醒来大约多少精力。醒着是 null。 */
        asleep: s.asleep,
        /* 正在进行的非睡眠动作/上班，空闲或睡眠中是 null。 */
        activity: s.activity,
        workoutCooldownUntil: s.workoutCooldownUntil,
        workoutCooldownMinutes: s.workoutCooldownMinutes,
        travelWorkout: s.travelWorkout,
        home: {
          tenure: this.state.home.tenure,
          tier: this.state.home.tier,
          tierLabel: HOME_TIER_LABEL[this.state.home.tier],
          street: this.state.home.street,
          monthly: this.state.home.monthly,
          since: this.state.home.since,
          /*
           * 「此刻住在哪儿」和「房子在哪一档」是两件事：
           * 前者受出差/旅行影响，后者是她的资产。分开给，面板才不会把
           * 「在新小区有房」写成「现在住新小区」—— 她这会儿可能在大理的旅馆。
           */
          staying: this.lodgingText(j),
        },
        job: {
          what: this.state.job.what,
          id: this.state.job.id,
          daily: this.state.job.daily,
          days: this.state.job.days,
          certs: this.state.job.certs,
          lastAt: this.state.job.lastAt,
          /*
           * 今天出过工没有 —— 页面不用自己算自然日。
           *
           * ⚠ 必须用 `localDateKey`：原来这里是 `now.toISOString().slice(0, 10)`，
           * 那是 **UTC 日期**，GMT+8 的凌晨 0–8 点会判成前一天，面板上「今天还没出工」
           * 会在她已经出过工的时候显示出来。卷二专门记过这个坑，这一处漏了。
           */
          workedToday: this.state.job.lastAt === localDateKey(now),
        },
        money: {
          cash: this.state.money.cash,
          ownCash: this.state.money.ownCash ?? this.state.money.cash,
          allowanceCash: this.state.money.allowanceCash ?? 0,
          earned: this.state.money.earned,
          spent: this.state.money.spent,
          giftedTotal: this.state.money.giftedTotal ?? 0,
          since: this.state.money.since,
          whaleBalance: this.isHubMode() && this.bankInfo ? this.bankInfo.balance : null,
        },
        noticeBoard: s.noticeBoard,
        ledgerView,
        whaleLedgerView,
        knowledgeSystem: s.knowledgeSystem,
        courseCatalog: COURSE_CATALOG,
        knowledgeDomainLabels: KNOWLEDGE_DOMAIN_LABEL,
        moodFacets: (() => {
          const dom = moodDominantLabel(s.moodFacets, s.mood);
          return { ...s.moodFacets, dominantLabel: dom.label, dominantTone: dom.tone };
        })(),
        mood: s.mood,
        rhythm: buildRhythmUiSnapshot(s.rhythmPrefs, {
          localHour: hm.hour,
          dateKey: hm.dateKey,
          saveSalt: this.opts.botName,
        }),
        travelDisplay: this.travelDisplayPanel(),
        homeDecor: {
          ...s.homeDecor,
          bonuses: homeBonuses,
          catalog: mergedFurniture,
          archivedOwned: Object.entries(s.homeDecor?.archivedOwnedMeta ?? {})
            .filter(([id]) => (s.homeDecor?.ownedIds ?? []).includes(id) && !mergedFurniture.some((m) => m.id === id))
            .map(([id, meta]) => ({ id, ...meta })),
          roomLabels: HOME_ROOM_LABEL,
          slotLabels: HOME_SLOT_LABEL,
          caps: HOME_GLOBAL_CAPS,
        },
        certExpiredPendingRenew: s.certExpiredPendingRenew,
        workshop: {
          ...workshop,
          loadedMods: workshop.mods,
          invalidWarnings: workshop.warnings,
          notebook: workshop.recipes.filter((r) => r.modId === PERSONAL_NOTEBOOK_MOD_ID),
          catalogUrl: String(this.cfg.workshopCatalogUrl || '').trim(),
        },
        workshopCities: mergedCities,
        jobCycleProgress: s.jobCycleProgress,
        activeItemBuffs: s.activeItemBuffs,
        activeMealBuff: s.activeMealBuff,
        effectivePassives: s.effectivePassives,
        photosCount: this.photoBook.list().length,
        jobsSummary: partitionAndSortJobs(
          this.state,
          {
            phase: this.effectiveJourneyPhase(j) || 'home',
            city: this.settledCityName(j),
            settledCity: this.settledCityName(j),
            cityName: this.settledCityName(j),
          },
          mergedJobs,
          now.getTime(),
        ),
        loan: loanSummary(this.state, now),
        giftCash: (() => {
          const cap = this.cfg.dailyGiftCap !== undefined && Number.isFinite(Number(this.cfg.dailyGiftCap))
            ? Math.max(0, Math.round(Number(this.cfg.dailyGiftCap)))
            : DEFAULT_DAILY_GIFT_CAP;
          const today = localDateKey(now);
          const g = this.state.giftCash;
          const todayTotal = g?.dayKey === today ? Math.max(0, Math.round(Number(g.todayTotal) || 0)) : 0;
          return {
            todayTotal,
            dailyCap: cap,
            remainingToday: cap > 0 ? Math.max(0, cap - todayTotal) : null,
            recent: (g?.recent ?? []).slice(-6).reverse(),
          };
        })(),
        goals: s.goals.map((g) => ({
          id: g.id,
          what: g.what,
          need: g.need,
          /*
           * 达成了就不再按现金算。达成了如果还比现金，会掉回「还差 4400」——
           * 因为搬家把钱花掉了。那是这套东西最容易做歪的一处：
           * **花钱达成的目标，不能用「还剩多少钱」判进度。**
           */
          done: !!g.done,
          /* 面板进度只看自有资金，零花不能凑数（单 17）。 */
          left: g.done ? 0 : Math.max(0, g.need - (this.state.money.ownCash ?? this.state.money.cash)),
          ratio: g.done ? 1 : (g.need > 0 ? Math.min(1, (this.state.money.ownCash ?? this.state.money.cash) / g.need) : 0),
        })),
        vitals: Object.fromEntries(
          (Object.keys(VITAL_LABEL) as VitalKey[])
            .map((k) => [k, { value: Math.round(s.vitals[k]), label: VITAL_LABEL[k] }]),
        ),
        low: s.low,
        conditions: this.inJourneyTrip(j)
          ? s.conditions.map((c) => ({ ...c, text: formatSickTextForScene(c.text, true) }))
          : s.conditions,
        moodlets: s.moodlets,
        moodEffect: s.moodEffect,
        habits: s.habits,
        watches: s.watches,
        wants: s.wants,
        tellable: s.unsaid,
        gifts: s.gifts,
        weather: s.weather,
        ledger: readLedger(this.opts.dataDir, 30),
        pending: s.pending.map((x) => ({
          id: x.id,
          what: x.what,
          blocked: x.blocked,
          blockedLabel: PENDING_BLOCK_LABEL[x.blocked],
          cost: x.cost,
          since: x.since,
          expiresAt: x.expiresAt,
        })),
        pledges: s.pledges.map((x) => ({ ...x, overdue: false })),
        overdue: s.overdue.map((x) => ({ ...x, overdue: true })),
        visitedDays: s.visitedDays,
        presence: this.state.presence.slice(-14),
        skills: s.skills,
        skillLabels: SKILL_DOMAIN_LABEL,
        trained: s.trained,
        gear: s.gear,
        equipCatalog: EQUIP_CATALOG,
        shift: s.shift,
        solarTerm: s.solarTerm,
        streetWindow: s.streetWindow,
        freshVeg: s.freshVeg,
        farm: s.farm,
        ranch: s.ranch,
        farmHelper: s.farmHelper,
        pantry: s.pantry,
        cookedDishes: (s.cookedDishes ?? []).map((ds) => {
          const rec = findExactRecipe(ds.recipeId, mergedPanelRecipes.dishes) ?? findRecipe(ds.name, mergedPanelRecipes.dishes);
          return rec?.suggestedPrice ? { ...ds, suggestedPrice: rec.suggestedPrice } : ds;
        }),
        workOutputs: (s.workOutputs ?? []).map((wo) => enrichWorkOutputForUi(wo, mergedPanelRecipes.workbenches)),
        townConnected: this.hasRemoteServer(),
        marketQuote: this.marketQuote(),
        adBoard: (() => {
          const activeCoupons = (this.adCouponsCache ?? []).filter((cp) => {
            const exp = Date.parse(cp.expiresAt);
            return !(cp as HubAdCoupon & { usedAt?: string | null }).usedAt && Number.isFinite(exp) && exp > now.getTime();
          });
          const hubAds = this.isHubMode() ? this.adBoardActiveAds(now) : [];
          const localAds = this.isHubMode() ? [] : this.offlineBoardAds(now);
          const myPetId = this.hubAuth?.petId ?? '';
          const ads = this.isHubMode()
            ? hubAds.map((a) => {
              const isMine = Boolean(myPetId && a.sellerPetId && a.sellerPetId === myPetId);
              return {
                id: a.id,
                adId: a.id,
                tier: a.tier,
                itemName: a.itemName,
                slogan: a.slogan,
                sloganAttribution: '店主手写牌面',
                currency: a.currency || 'whale',
                currentUnitPrice: a.currentUnitPrice ?? a.initialListPrice ?? 0,
                refPrice: a.refPrice,
                markupPct: a.markupPct,
                circuitBroken: a.circuitBroken === true,
                remainingMs: Math.max(0, (Date.parse(a.expiresAt) || now.getTime()) - now.getTime()),
                expiresAt: a.expiresAt,
                adCoveredSoldTotal: Number(a.adCoveredSoldTotal ?? 0),
                coveredCap: adCoveredCap(Number(a.coveredStock ?? 0)),
                targetKind: a.targetKind,
                targetId: a.targetId,
                townId: a.townId,
                sellerPetId: a.sellerPetId,
                sellerName: a.sellerName,
                isMine,
                canTaste: !isMine,
                canClaimCoupon: !isMine,
              };
            })
            : localAds.map((a) => ({
                id: a.adId,
                adId: a.adId,
                tier: a.tier,
                itemName: a.itemName,
                slogan: a.slogan,
                sloganAttribution: '店主手写牌面',
                currency: 'whale',
                currentUnitPrice: a.unitPrice,
                refPrice: a.refPrice,
                markupPct: a.markupPct,
                circuitBroken: a.circuitBroken,
                remainingMs: a.remainingMs,
                expiresAt: new Date(now.getTime() + a.remainingMs).toISOString(),
                adCoveredSoldTotal: a.adCoveredSoldTotal,
                coveredCap: a.coveredCap,
                targetKind: 'listing',
                targetId: a.id,
                townId: '',
                sellerName: this.opts.botName || '',
                isMine: true,
                canTaste: false,
                canClaimCoupon: false,
              }));
          const adById = new Map(ads.map((a) => [a.id, a]));
          const todayKey = shanghaiDayKey(now);
          const tasteLog = this.state.adTasteLog && this.state.adTasteLog.day === todayKey ? this.state.adTasteLog : null;
          const tasteRemaining = tasteLog
            ? Math.max(0, Math.min(TASTE_DAILY_LIMIT, Math.round(Number(tasteLog.remaining) || 0)))
            : TASTE_DAILY_LIMIT;
          return {
            capabilities: { ...this.adCapabilities, adCurrency: 'whale' },
            townId: this.isHubMode() ? this.targetHubTownId() : undefined,
            ads,
            coupons: activeCoupons.map((cp) => {
              const src = adById.get(cp.sourceAdId);
              return {
                id: cp.couponId || cp.id,
                couponId: cp.couponId || cp.id,
                targetKind: cp.targetKind,
                stallOrShopId: cp.stallOrShopId,
                sourceAdId: cp.sourceAdId,
                discountRate: cp.discountRate,
                maxEligibleMarkup: cp.maxEligibleMarkup,
                expiresAt: cp.expiresAt,
                remainingMs: Math.max(0, Date.parse(cp.expiresAt) - now.getTime()),
                ...(src ? { sourceItemName: src.itemName, sourceSlogan: src.slogan, sellerName: src.sellerName } : {}),
              };
            }),
            couponCount: activeCoupons.length,
            summary: ads.length
              ? `${ads.length} 张在投招贴（店主手写牌面）· 熟客条 ${activeCoupons.length} 张`
              : `暂无在投招贴 · 熟客条 ${activeCoupons.length} 张`,
            pushLog: this.state.adBoardPushLog ?? { day: '', count: 0, couponKeys: [] },
            pendingAdPosts: (this.state.pendingAdPosts ?? []).length,
            consignmentStalls: (this.state.consignmentStalls ?? []).filter((x) => !x.soldOffline && Number(x.stock) > 0).length,
            seatLimits: { ...AD_SEAT_LIMITS },
            tierDurations: { ...AD_DURATION_HOURS },
            tasteDailyLimit: TASTE_DAILY_LIMIT,
            tasteToday: { used: TASTE_DAILY_LIMIT - tasteRemaining, remaining: tasteRemaining, limit: TASTE_DAILY_LIMIT },
          };
        })(),
        houseboundSick: s.houseboundSick
          ? {
            ...s.houseboundSick,
            text: formatSickTextForScene(s.houseboundSick.text, this.inJourneyTrip(j)),
            inTrip: this.inJourneyTrip(j),
          }
          : null,
        sickCare: s.sickCare,
        dlcCompanion: this.companionStatus(),
        stallRecords: s.stallRecords,
        /*
         * 摊位档位（2026-12-05 读者反馈「付费摊位没有显示」）。
         *
         * 这份 panelSnapshot 是**手写的字段清单**，不是 `snapshot()` 展开 ——
         * `snapshot()` 里早就给了 stallBooth（含 tiers），这里漏抄一行。
         * 于是面板拿到 undefined，退回硬编码默认值
         * `{ tier:'free', maxSlots:3, tiers:[] }`：永远「免费 3 格」，
         * 两个付费档的升级按钮也永远渲染不出来。
         */
        stallBooth: s.stallBooth,
        equipUsage: s.equipUsage,
        equipPendingMaintain: s.equipPendingMaintain,
        equipMaintainRules: EQUIP_MAINTAIN,
        ownedSpecialties: s.specialties,
        citySpecialties: mergedSpecialties,
        currentCity: this.settledCityName(j),
        bulletin: [...this.townBulletin],
        myStalls: [...this.myStallsCache],
        /* 这一格可能不全（全服页被截断）。面板据此显示「可能还有没列出的摊位」，别让 0/3 变成假话。 */
        myStallsTruncated: this.myStallsTruncated,
        otherStalls: [...this.otherStallsCache],
        deals: this.myDealsCache.map((d) => {
          const isErrand = this.isMyFarmErrandDeal(d);
          const up = isErrand ? 0 : this.resolveDealPrice(d);
          return { ...d, isErrand, unitPrice: up, income: isErrand || d.payCurrency === 'whale' ? 0 : up * Math.max(1, d.qty) };
        }),
        unseenDeals: this.unseenDealsCount,
        recovered: this.recovered,
        /*
         * 反馈用的那一份。
         *
         * `digest` 是**要粘到公开 issue 里的东西**，所以：
         * 不带 uid、不带 dataDir、不带任何路径 —— 只带能复现问题的状态。
         * 版本号是第一行，因为报障时第一个要确认的数就是它。
         */
        feedback: {
          repo: 'https://github.com/fateSSD/coopani-world-life',
          version: VERSION,
          digest: [
            `版本 ${VERSION}`,
            `城：${this.town.name}（${this.townSourceLabel()}）`,
            `住：${HOME_TIER_LABEL[this.state.home.tier]} · ${this.state.home.tenure === 'own' ? '买下的' : '租的'} · 每月 ${this.state.home.monthly} 元`,
            `她那边：${DAYPART_LABEL[hm.dayPart]} ${localClock}`,
            `旅行扩展：${j.installed ? j.phase || '已装' : '没装'}`,
            `五条：${(Object.keys(VITAL_LABEL) as VitalKey[]).map((k) => `${VITAL_LABEL[k]} ${Math.round(s.vitals[k])}`).join(' ')}`,
            `局面：悬着 ${s.pending.length} 件 · 说好了 ${s.pledges.length} 件 · 欠着 ${s.overdue.length} 件`,
            `目标：${s.goals.map((g) => g.what).join('；') || '无'}`,
          ].join('\n'),
        },
        /*
         * 四档的搬家报价。**面板要能在按之前把价说清** ——
         * 「还差 2200」写在按钮旁边，比点一下弹「钱不够」好得多。
         */
        moveQuotes: (() => {
          const rentMult = this.currentRentMult();
          return (['urban-village', 'old', 'new', 'villa'] as HomeTier[]).map((t) => {
            const q = quoteMove(this.state, t, rentMult);
            return { ...q, canAfford: q.ok, current: t === this.state.home.tier };
          });
        })(),
        uiV2: buildUiSnapshotV2({
          now,
          modSlotCards: (() => {
            const cards: any[] = [];
            if (this.isHubMode() && this.bankInfo) cards.push(barometerCard(this.bankInfo, this.town.name, this.bankStatus()));
            const petCard = this.companionPetSlotCard(now);
            if (petCard) cards.push(petCard);
            return cards;
          })(),
          articles: (() => {
            const res = listArtifacts(this.opts.dataDir);
            if (!res.ok) return [];
            return res.articles.slice(0, 60).map((a) => ({
              id: a.id,
              title: a.title,
              dateKey: a.dateKey,
              summary: a.summary,
              body: a.body,
            }));
          })(),
          dataDir: this.opts.dataDir,
          townName: this.town.name,
          streetName: this.state.street || '',
          homeTierLabel: HOME_TIER_LABEL[this.state.home.tier],
          inTrip: this.inJourneyTrip(j),
          journeyPhase: this.effectiveJourneyPhase(j) || 'home',
          journeyCity: j.cityName || '',
          destinationCity: j.destinationCity || j.toName || null,
          isSleeping: Boolean(s.asleep),
          activeItemBuffs: s.activeItemBuffs ?? [],
          effectivePassives: s.effectivePassives ?? {
            decayRelief: homeBonuses.decayRelief,
            loadRelief: homeBonuses.loadRelief,
            knowledgeEfficiency: homeBonuses.knowledgeEfficiency,
            craftQualityBonus: homeBonuses.craftQualityBonus,
          },
          ownCash: this.state.money.ownCash ?? this.state.money.cash,
          allowanceCash: this.state.money.allowanceCash ?? 0,
          totalCash: this.state.money.cash,
          whaleBalance: this.isHubMode() && this.bankInfo ? this.bankInfo.balance : null,
          souvenirRemaining: souvenirTripAllowanceRemaining(
            this.state.tripSouvenirAllowanceUsed,
            j.installed ? (j.tripId || j.cityId || j.cityName) : undefined,
          ),
          noticeBoard: s.noticeBoard ?? [],
          rhythm: buildRhythmUiSnapshot(s.rhythmPrefs, {
            localHour: hm.hour,
            dateKey: hm.dateKey,
            saveSalt: this.opts.botName,
          }),
          ledgerView,
        whaleLedgerView,
          courses: s.knowledgeSystem?.activeCourses ?? [],
          homeDecor: s.homeDecor,
          homeDecorCatalog: mergedFurniture,
          strictHome: strictHomePanel,
          workOutputs: s.workOutputs,
          photos: this.albumSnapshot({ includeDataUrl: false }),
        }),
      };
    }
  }
}

/** 不进提示词，给人和扩展市场看的全量自描述。 */
/*
 * 语言包化的 describe。
 *
 * **直接从 `describe.json` 读，不在代码里再抄一份。**（2026-11-15）
 *
 * 原来是两份：这里硬编码的 `LIFE_DESCRIBE`，和磁盘上的 `describe.json`。
 * 加 `life_cert` 那次只改了后者，`verify-world` 当场报
 * 「def.describe.tools 覆盖全部工具 → 缺：life_cert」—— 因为**宿主校验的是这份 JS 对象**，
 * 而市场看的是磁盘那份。两份不同步的结果是「功能没坏、声明没跟上」，
 * 而这种错最难被发现：她的工具能用，报障时却对不上。
 *
 * 类型靠 `verify-world` 兜（它会逐项调 tools()、查 tags 枚举、对 describe），
 * 这里用断言换掉手抄 —— 手抄的那份没有人会记得同步。
 */
const DESCRIBE_FILE = fileURLToPath(new URL('../describe.json', import.meta.url));
export const LIFE_DESCRIBE = JSON.parse(readFileSync(DESCRIBE_FILE, 'utf8')) as {
  tools: { name: string; description: string; parameters: unknown; tags: string[]; summary: unknown }[];
  events: { type: string; description: unknown; trigger: string; tags?: string[] }[];
};
