/**
 * 她的身体和日子。
 *
 * ## 三层，别混
 *
 * | 层 | 是什么 | 怎么变 |
 * |---|---|---|
 * | **条**（vitals） | 五条需求，0–100 | 按真实时间线性衰减；她做事时跳一下 |
 * | **状态**（conditions） | 感冒、过劳这种「得过一阵」的 | 由条的持续低位触发，有起止时刻 |
 * | **情绪**（moodlets） | 「吃得舒服」「被夸了一句」 | 有来源（source）和过期时刻，过期按**真实小时** |
 *
 * 为什么分成三层而不是一条血量：因为它们回答的问题不一样。
 * 条回答「她现在缺什么」，状态回答「她这几天怎么了」，情绪回答「她刚才为什么高兴」。
 * 挤成一个数，她说话就只剩「我状态还行」。
 *
 * ## 衰减只认真实时间
 *
 * 用户明确要的（方案 §3）：日子按真实时间过，不加速。
 * 所以这里**不读 journey 的 `clock.speed`** —— 那边倍速开到 24× 是为了让旅行快点走完，
 * 而她饿得有多快不该跟着变。倍速下她一小时吃八顿饭是荒谬的。
 *
 * ## 离线的那段时间怎么办
 *
 * 关机三天再开，不能让她一睁眼五条全 0 —— 那不是在惩罚她，是在惩罚用户。
 * 也不能当没过去（那她永远不饿）。
 * 折中：**离线按「她自己也在过日子」推演** —— 需求继续掉，但**每跨过一夜**
 * （本地 23:00–07:00，至少盖住 4 小时）精力回到 85（她睡了），并且总时长封顶 7 天。
 * 超过 7 天按 7 天算：再长的那段，她该是「一直在等你」，不是「快饿死了」。
 *
 * ⚠ 这条原来是「每满 24 小时」。**上班族的日子永远够不着 24 小时**（17 点走到次日 9 点
 * 只有 16 小时），于是每一个工作日晚上都按「她醒着」结算，精力只降不升。
 * 2026-11-20 由 Mr.Q 的「精力没恢复」抓到，判据见 `offlineNightHours`。
 */
import { readFileSync, writeFileSync, appendFileSync, existsSync, renameSync, mkdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { createHash } from 'node:crypto';
import { isChuxiStayUpWindow, localMomentFromMs } from './festivals.ts';
import { normMayorFeed, type MayorFeed, type MayorQuote } from './mayor.ts';
import { normWhale } from './whale.ts';
import { normBlueprints, refundBlueprint, restoreBlueprint, type Blueprint } from './blueprints.ts';
import type { AdTargetKind, AdTier, ConsignmentStall } from './street-ads.ts';
import { skyFromExternal, type ExternalWeatherOverride, type WeatherSky } from './config.ts';
import { type JobDef, findJob, mergeJobList, defaultJob, certEffectiveQuote, certOf, certPrepScore, checkCertRequirement, CERTS, normalizeCityName, jobAllowedAt } from './jobs.ts';
import { type StreetMods, type StreetProfile, formatStreetMods, normStreetMods } from './bridge.ts';
import { normSharedLeaseState, type SharedLeaseState } from './duo-lease.ts';
import { normPartyState, type PartyRuntimeState } from './party.ts';
import { normCuriosityHeartbeatState, type CuriosityHeartbeatState } from './curiosity-heartbeat.ts';
import { normalizeCuriositySpendState, type CuriositySpendOpRecord, type CuriositySpendReservation, type CuriositySpendStateSlice } from './curiosity-guardrails.ts';
import { consumeCuriosityReservationCents, releaseCuriosityReservation } from './curiosity-guardrails.ts';
import {
  DEFAULT_DAILY_GIFT_CAP,
  freshGiftCash,
  garnishOverdueFromIncome,
  hasOverdueLoan,
  normGiftCash,
  normLoans,
  settleLoansOnAdvance,
  type GiftCashState,
  type LoanAdvanceSettlement,
  type LoanGarnishResult,
  type LoanRecord,
} from './loan.ts';
export {
  DEFAULT_DAILY_GIFT_CAP,
  LOAN_HARD_CAP,
  LOAN_MAX_ACTIVE,
  LOAN_MIN_AMOUNT,
  LOAN_PRODUCTS,
  LOAN_RESERVE_CASH,
  activeLoansTotalDue,
  applyBorrowLoan,
  applyRepayLoan,
  applyUserCashGift,
  availableCredit,
  computeCreditLimit,
  garnishOverdueFromIncome,
  hasOverdueLoan,
  loanRemaining,
  loanSummary,
  type GiftCashState,
  type LoanAdvanceSettlement,
  type LoanGarnishResult,
  type LoanRecord,
} from './loan.ts';

export { skyFromExternal, type ExternalWeatherOverride, type WeatherSky };
import {
  SKILL_DOMAIN_LABEL, TRAIN_COURSES, EQUIP_CATALOG, findCourse, findEquip,
  EQUIP_MAINTAIN, equipMaintainName, jobMaintainKey, CAR_BOOST_JOB_IDS, CAR_EQUIP_IDS,
  sharedStudioRentalOf,
  CITY_SPECIALTIES, findSpecialty, specialtiesForCity,
  rollWorkGrade, solarTermOf, streetWindowOf, marketCatalogOf, isLateNightQuiet, buildDreamSlice,
  applyYieldBonus, normalizeMoodBonus,
  OUTPUT_QUALITY_META, jobOutputOf, qualityOdds, rollWorkQuality, skillPayMultiplier, workOutputStackKey,
  type CitySceneContext, type CitySceneOptions, type EquipMaintainRule, type JobDomain, type SpecialtyDef,
  type OutputQualityId, type SkillDomain, type SolarTermInfo, type StreetWindow, type MarketItem, type WorkOutputItem,
} from './town-life.ts';
import {
  FERTILIZER_CATALOG, findFertilizer, applyFertilizePlot,
  HOME_FARM_SLOTS, LEASE_PLOT_COUNT, LEASE_SIGNUP_FEE, LEASE_MONTHLY_RENT,
  SEEDS, STALL_CATEGORY_LABEL, STALL_RULES_GUIDE,
  freshFarm, normFarm, normPantry, normRecentHarvests, pushRecentHarvest, formatHarvestItemsWithQuality, RECENT_HARVESTS_CAP,
  normCookedDishes, addCookedDish, cookedDishCount, consumeCookedDish,
  normStallRecords, normPendingStallPosts, normSettledDeals,
  homeFarmSlots, totalFarmSlots, findSeed, farmPlotView, addPantryItem, pantryCount, pantryCountByIds,
  consumePantry, peekPantryUnitCost, consumePantryByIngredient, inferIngredientId, rollProduceQuality, findStallSingleQuality,
  planRecipeIngredientConsumption, applyPlannedPantryConsumption, isOutputQualityId, qualityRank, OUTPUT_QUALITY_IDS,
  applyPlant, applyWater, applyHarvest, settleFarmMoisture, applyRentFarm, applyUnrentFarm,
  calcProfit20SellUnitPrice,
  inferStallCategory, isProduceItemName, resolveCanonicalStallCategory, evaluateStallPlan, calcBatchListingEnergy,
  addSpecialtyItem,
  type FertilizerDef, type FarmState, type FarmPlot, type FarmPlotView, type PantryItem, type CookedDishItem,
  type HarvestSource, type HarvestActor, type RecentHarvestRecord,
  type IngredientKind, type StallCategory, type StallRecord, type StallPlanResult, type SeedDef,
  type StallReturnItem, type PendingStallPost, type ConsumedPantryDetail, type PantryConsumptionPlan, type PlannedPantryConsumption,
  type FailedPantryPlan, type FailedPantryPlanCandidate, type RecipeIngredientNeed,
} from './farm.ts';
/** 摆摊来源快照（下架退货用）也从这个模块转出去，`world.ts` 不必再引 farm。 */
export type { StallReturnItem, PendingStallPost } from './farm.ts';
import {
  FEED_CATALOG, findSpecialFeed, applySpecialFeedPen,
  ANIMAL_GROUP_LABEL, HOME_RANCH_SLOTS, RANCH_LEASE_SLOTS, RANCH_SIGNUP_FEE, RANCH_MONTHLY_RENT,
  ANIMALS, HELPER_PLANS, NEIGHBOR_ERRAND_TTL_HOURS,
  freshRanch, normRanch, findAnimal, homeRanchSlots, totalRanchSlots, ranchPenView, isAutoHarvestFishPen,
  applyRentRanch, applyUnrentRanch, applyBuyAnimal, applyFeedAnimal, applyCollectRanch, applyHarvestRanch, applyToggleKeepPen,
  calcCycleProductUnitCost, calcHarvestProductUnitCost,
  freshFarmHelper, normFarmHelper, countPendingFarmWork, calcNeighborErrandQuote, parseErrandMinutes,
  recordPostedNeighborErrand, applyNeighborErrandCompleted, refundExpiredErrand,
  runFarmHelperCatchup, applyHireHelper, applyUnhireHelper,
  type SpecialFeedDef, type AnimalGroup, type AnimalDef, type RanchPen, type RanchState, type RanchPenView,
  type HelperMode, type FarmHelperState, type HelperRunSummary,
  type PendingFarmErrand, type NeighborErrandQuote, type PendingFarmWork,
} from './ranch.ts';
import {
  RECIPES, WORKBENCH_RECIPES, finishPendingCraft, type PendingCraft,
  findRecipe, findExactRecipe, resolveRecipeInCatalog, formatAmbiguousRecipeReason, buildFullOfficialDishCatalog, evaluateRecipe, evaluateAllRecipes, applyCookRecipe, applyEatCookedDish, applyMealAllocate, formatMainMealPreview,
  findWorkbenchRecipe, findExactWorkbenchRecipe, evaluateWorkbenchRecipe, evaluateAllWorkbenchRecipes, applyWorkbenchCraft,
  applyUseWorkOutput, resolveWorkOutputEffect, workOutputCabinetError, addWorkOutputEntry, enrichWorkOutputForUi, WORKBENCH_STATION_LABEL,
  finishPendingMeal, finishPendingConsume, checkConsumeGuards, checkDrinkEnergyCooldown, startSnackDrinkActivity,
  recordUsageReceiptOnComplete, classifyWorkOutputConsume,
  buildCareerOverview, calcIngredientQualityBonus, INGREDIENT_QUALITY_BONUS,
  type RecipeDef, type RecipeIngredientReq, type RecipeEvalResult, type CareerOverview, type UiWorkOutputItem,
  type WorkbenchStation, type WorkbenchRecipeDef, type WorkbenchEvalResult, type ItemUseMode,
  type PendingMealReward, type PendingConsumeReward, type PendingUsageReceipt, type PendingUsageReport,
} from './recipes.ts';
export type {
  CatalogRecipeDef, RecipeResolutionLayer, RecipeCatalogCandidate, ResolveRecipeResult, ResolveRecipeOptions,
} from './recipes.ts';
import {
  ITEM_BUFF_SLOT_LABEL, ITEM_BUFF_STACK_LABEL, MAIN_MEAL_SLOT, MAX_ACTIVE_ITEM_BUFFS, MERGED_GLOBAL_CAPS,
  applyActiveItemBuff, buildMainMealBuffSpec, computeEffectivePassives, formatEffectSummary,
  inferItemBuffStackKey, itemBuffSlotDisplayLabel, normActiveItemBuffs,
  pruneExpiredItemBuffs, resolveItemBuffDurationHours, resolveItemBuffStackKey, resolveJobOutputEffect, scaleItemMoodDelta,
  type ActiveItemBuff, type ComputedEffectivePassives, type ItemBuffSlot, type ItemBuffStackKey, type MealFlavorFamily, type WorkbenchItemEffect,
} from './item-effects.ts';
import {
  buildDefaultMealAllocation, buildMealOverflowNote, computeMealBuffModifiers, createActiveMealBuff,
  formatActiveMealBuffSummary, formatMainMealBuffSummary, formatMealAllocationText, formatMealEffectivePassives,
  formatMealModifierSummary, getMealMatrixEntry, getMealPreset, MEAL_DIM_CAPS, MEAL_DIMENSIONS, MEAL_DIM_LABEL,
  MEAL_FAMILY_TIER3_EFFECTS, MEAL_GLOBAL_CAPS, MEAL_PRESETS, MEAL_SLOPE_TABLE, MEAL_TIER_LABEL, MEAL_TIER_QUALITY_MATRIX,
  mealSlopeValue, mealTierFromRecipeTier, normActiveMealBuff, normalizeMealQuality, normalizeMealTier,
  projectActiveMealBuff, reallocateActiveMealBuff, resolveMealPresetForRecipe, validateMealAllocation,
  type ActiveMealBuff, type MealBuffDimension, type MealBuffPreset, type MealFlavorFamily, type MealPresetId,
  type MealQualityId, type MealTier,
} from './meal-buff.ts';
import {
  defaultCoreProficiency, defaultDlcEstateState, hibernateDlcEstate, isDlcEstateFrozen,
  normCoreProficiency, normDlcEstateState, resumeDlcEstate, syncDlcEstateToggle,
  computeCoreProficiencyLevel, addCoreProficiency,
  type CoreProficiency, type CoreProficiencyLevelInfo, type DlcCuisineProgress, type DlcEstateHostState, type DlcEstateState,
  type DlcLeaseAnchor, type DlcNpcSalesLedger, type DlcShopState, type DlcStaffContract,
} from './dlc-estate.ts';
import {
  CUISINES, DLC_CUISINE_RECIPES, RESPEC_CUISINE_COST, RESPEC_COOLDOWN_DAYS, SECONDARY_FEAST_MASTERY_REQ,
  applyRespecCuisine, applySelectCuisine, buildCuisineBrowseIndex, buildCuisineCategorySummary,
  evaluateCuisineUnlock, findCuisine, getActiveRecipePool, getRecipeCuisineId, recordCuisineCookMastery,
  type CuisineDef, type CuisineId, type CuisineUnlockEval,
} from './cuisines.ts';
import {
  ANIMAL_CLINIC_FEE_CAP, ANIMAL_IMMUNE_DAYS, ANIMAL_NEGLECT_HOURS, ANIMAL_SICK_YIELD_MULT,
  ANNUAL_LEASE_DISCOUNT, FARM_ANNUAL_DEPOSIT, FARM_ANNUAL_MONTHLY_RENT,
  NPC_DAILY_MAX_ITEMS, NPC_DAILY_MAX_REVENUE, NPC_DAILY_MAX_TRADES, NPC_QUOTA_FULL_MESSAGE,
  NPC_RAW_DISCOUNT_MAX, NPC_RAW_DISCOUNT_MIN, NPC_RAW_DISCOUNT_RATE,
  PUBLIC_RANCH_SLOT_DEPOSIT, PUBLIC_RANCH_SLOT_ID, PUBLIC_RANCH_SLOT_MONTHLY,
  RANCH_ANNUAL_DEPOSIT, RANCH_ANNUAL_MONTHLY_RENT, STAFF_HALF_MONTH_DAYS, STAFF_HALF_MONTH_PAY,
  TRIP_CARETAKER_DAILY_FEE, animalClinicFee, applyDismissDlcStaff, applyDlcLease, applyDlcUnlease,
  applyHireDlcStaff, applySellPantryToNpc, applyTreatAnimal, checkNpcSalesLimit, getActiveDlcLease, getManagedDlcLease,
  getNpcSalesQuota, isPenImmune, quoteNpcRawBuyback, rawItemSuggestedRetail, recordNpcRawSale,
  settleDlcEstateDaily, type EstateHostState, type NpcSalesQuotaView, type SettleDlcEstateResult,
} from './estate-farming.ts';
export * from './fish-shop.ts';
import { normalizeShopRecipeSnapshot } from './fish-shop.ts';
export { applyMainMealEffectOnEat } from './recipes.ts';
import {
  creditWallet, debitWallet, migrateWallet, reconcileExternalCashMutation, resolveWalletDebit, resolveWalletRefund,
  round2, syncCashMirror, applyNightShareRefundAllocation,
  type MoneyState, type PendingPaymentRecord, type PendingPaymentTerminalRecord, type WalletAccount,
} from './wallet.ts';
import {
  defaultDlcCompanionState, normBusyLease, normDlcCompanionState,
  type BusyLease, type DlcCompanionState,
} from './dlc-companion.ts';
import { ensureDlcCareerState, normDlcCareerState, type CareerActiveShift, type DlcCareerState } from './dlc-career-types.ts';
import {
  decayHobbiesOnAdvance, settleHobbyTaskOnComplete, isHobbyId,
  type HobbyId, type HobbyCompletionResult,
} from './hobbies-comp.ts';
import { normNoticeBoard, pushNotice, type NoticeBoardItem, type NoticeCategory } from './notice-board.ts';
import { appendLedgerV2, readLedgerV2, normLedgerRecordV2, type LedgerRecordV2 } from './ledger.ts';
import {
  KNOWLEDGE_DOMAINS, KNOWLEDGE_DOMAIN_LABEL, KNOWLEDGE_DOMAIN_CHOICES_TEXT, COURSE_CATALOG,
  addKnowledgeProgress, allocateKnowledgePoints, canEnrollCourse, decayKnowledge,
  extendPracticalCoursesOnTrip, findCourseDef, isKnownCourseId, knowledgeDomainForAct, knowledgeDomainForJob,
  mergeCompletedCourseArchive, normKnowledgeSystem, pruneExpiredCourses, recordCompletedCourseArchive,
  refreshKnowledgeDomainActivity, resolveKnowledgeDomain,
  type CourseDef, type CourseTier, type KnowledgeDomain, type KnowledgeSystemState,
} from './knowledge.ts';
import {
  actMoodFacetDelta, applyMoodFacetDelta, applyTravelMoodDelta, computeMoodBaselineOpts, computeTotalMood, defaultMoodFacets,
  driftMoodFacetsFromBody, moodDominantLabel, moodFacetModifiers, normMoodFacets, regressMoodFacets,
  resolveMoodProfile,
  type MoodFacets, type MoodProfileId,
} from './mood-facets.ts';
import {
  applyRhythmPreferenceUpdate, normRhythmPrefs,
  type ActivityBiasTag, type DailyArchetype, type RhythmMode, type RhythmPrefs,
} from './rhythm.ts';
import {
  HOME_DECOR_CATALOG, HOME_GLOBAL_CAPS, HOME_ROOM_LABEL, HOME_SLOT_LABEL,
  CABINET_TIER_LABEL, NEIGHBOR_COLLECTION_MAX_SLOTS, cabinetSlotGain, computeHomePassiveBonuses,
  courseIdOfCertificate, findHomeDecorItem, freshHomeDecor, isNeighborWork, neighborSlotGain, normHomeDecor,
  placeHomeItem, resolveWorkCraftTier, hasOwnedHonorCabinet,
  normTravelDisplaySlots, travelDisplaySlotsFor, TRAVEL_DISPLAY_BASE_SLOTS, TRAVEL_DISPLAY_MAX_SLOTS,
  type CabinetSlotGain, type HomeDecorItemDef, type HomeDecorState, type HonorCabinetEntry, type TravelDisplayEntry,
} from './home-decor.ts';
import {
  addCalendarDays, buildJobCycleViews, diffCalendarDaysSigned, evaluateCycleWindow, isValidDayKey, jobCycleSpecByGroupKey, localDayEndExclusiveMs, resolveJobCycleEntry,
  evaluateJobEligibility, formatJobEligibilityList, jobCycleSpecOf, partitionAndSortJobs,
  formatShiftPay, quoteJobPay, splitShiftPay, workIncome, type ShiftPay,
  type JobCycleAwardedTodayItem, type JobCycleBonusSpec, type JobCycleLastAwardedEntry,
  type JobCycleProgressEntry, type JobCycleViewItem, type JobCycleViewsBundle,
  type JobEligibilityItem, type JobEligibilityPartition, type ResolvedJobCycleEntry,
} from './jobs.ts';
import type { CityArchetype, JourneyTransportMode, SeasonTag, WeatherCode } from './bridge.ts';
import {
  computeHomeNightDecayRelief,
  lifeIsAsleep,
  migrateLifeSleepSessionId,
  resolveLifeSleepSessionId,
  resolveSleepArbitrationSlice,
  resolveSleepWakeSettlement,
  TRAVEL_SLEEP_TTL_MS,
  type JourneySleepViewLike,
  type SleepArbitrationSlice,
  type SleepSegmentRecord,
  type TravelSleepSlice,
  type ValidSleepSegmentRecord,
} from './sleep-arbitration.ts';
import { normPendingReceiptRecords, type TerminalReceiptRecord } from './pending-receipts.ts';
import { readBankHistory, type BankHold } from './bank-review.ts';
import {
  dateKeyForInstantInZone, emptySchedule, normalizeCompletedActivities, normalizeScheduleFor, recordCompletedActivity, stampActivityZone,
  type CompletedActivity, type CompletedCategory, type ScheduleState,
} from './schedule.ts';
export {
  computeHomeNightDecayRelief,
  lifeIsAsleep,
  migrateLifeSleepSessionId,
  resolveLifeSleepSessionId,
  resolveSleepArbitrationSlice,
  resolveSleepWakeSettlement,
  TRAVEL_SLEEP_TTL_MS,
  type JourneySleepViewLike,
  type SleepArbitrationSlice,
  type SleepSegmentRecord,
  type TravelSleepSlice,
} from './sleep-arbitration.ts';
export type { TerminalReceiptRecord } from './pending-receipts.ts';

export type {
  SkillDomain, JobDomain, CitySceneContext, CitySceneOptions,
  SolarTermInfo, StreetWindow, MarketItem, OutputQualityId, WorkOutputItem,
  EquipMaintainRule, SpecialtyDef,
  FertilizerDef, FarmState, FarmPlot, FarmPlotView, PantryItem, CookedDishItem, IngredientKind,
  HarvestSource, HarvestActor, RecentHarvestRecord,
  StallCategory, StallRecord, StallPlanResult, SeedDef,
  SpecialFeedDef, AnimalGroup, AnimalDef, RanchPen, RanchState, RanchPenView,
  HelperMode, FarmHelperState, HelperRunSummary,
  PendingFarmErrand, NeighborErrandQuote, PendingFarmWork,
  RecipeDef, RecipeIngredientReq, RecipeEvalResult, CareerOverview,
  WorkbenchStation, WorkbenchRecipeDef, WorkbenchEvalResult, ItemUseMode,
  ActiveItemBuff, ActiveMealBuff, ComputedEffectivePassives, ItemBuffSlot, ItemBuffStackKey, WorkbenchItemEffect,
  MealBuffDimension, MealBuffPreset, MealFlavorFamily, MealPresetId, MealQualityId, MealTier,
  MoneyState, PendingPaymentRecord, PendingPaymentTerminalRecord, NoticeBoardItem, NoticeCategory, LedgerRecordV2,
  CourseDef, CourseTier, KnowledgeDomain, KnowledgeSystemState,
  MoodFacets, ActivityBiasTag, RhythmMode, RhythmPrefs,
  HomeDecorItemDef, HomeDecorState, HonorCabinetEntry,
  JobCycleBonusSpec, JobEligibilityItem, JobEligibilityPartition,
};
export {
  certPrepScore,
  SKILL_DOMAIN_LABEL, TRAIN_COURSES, EQUIP_CATALOG, EQUIP_MAINTAIN, equipMaintainName, jobMaintainKey,
  CITY_SPECIALTIES, findSpecialty, specialtiesForCity, normalizeCityName, jobAllowedAt,
  solarTermOf, streetWindowOf, rollWorkGrade,
  OUTPUT_QUALITY_META, jobOutputOf, qualityOdds, rollWorkQuality, skillPayMultiplier, workOutputStackKey,
  applyYieldBonus, normalizeMoodBonus,
  FERTILIZER_CATALOG, findFertilizer, applyFertilizePlot,
  HOME_FARM_SLOTS, LEASE_PLOT_COUNT, LEASE_SIGNUP_FEE, LEASE_MONTHLY_RENT,
  SEEDS, STALL_CATEGORY_LABEL, STALL_RULES_GUIDE,
  homeFarmSlots, totalFarmSlots, findSeed, farmPlotView, addPantryItem, pantryCount, pantryCountByIds,
  RECENT_HARVESTS_CAP, pushRecentHarvest, normRecentHarvests, formatHarvestItemsWithQuality,
  consumePantry, peekPantryUnitCost, consumePantryByIngredient, inferIngredientId, rollProduceQuality, findStallSingleQuality,
  planRecipeIngredientConsumption, applyPlannedPantryConsumption, isOutputQualityId, qualityRank, OUTPUT_QUALITY_IDS,
  addCookedDish, cookedDishCount, consumeCookedDish,
  applyPlant, applyWater, applyHarvest, settleFarmMoisture, applyRentFarm, applyUnrentFarm,
  calcProfit20SellUnitPrice,
  inferStallCategory, isProduceItemName, resolveCanonicalStallCategory, evaluateStallPlan, calcBatchListingEnergy,
  FEED_CATALOG, findSpecialFeed, applySpecialFeedPen,
  ANIMAL_GROUP_LABEL, HOME_RANCH_SLOTS, RANCH_LEASE_SLOTS, RANCH_SIGNUP_FEE, RANCH_MONTHLY_RENT,
  ANIMALS, HELPER_PLANS, NEIGHBOR_ERRAND_TTL_HOURS,
  freshRanch, normRanch, findAnimal, homeRanchSlots, totalRanchSlots, ranchPenView, isAutoHarvestFishPen,
  applyRentRanch, applyUnrentRanch, applyBuyAnimal, applyFeedAnimal, applyCollectRanch, applyHarvestRanch, applyToggleKeepPen,
  calcCycleProductUnitCost, calcHarvestProductUnitCost,
  freshFarmHelper, normFarmHelper, countPendingFarmWork, calcNeighborErrandQuote, parseErrandMinutes,
  recordPostedNeighborErrand, applyNeighborErrandCompleted, refundExpiredErrand,
  runFarmHelperCatchup, applyHireHelper, applyUnhireHelper,
  RECIPES, WORKBENCH_RECIPES, WORKBENCH_STATION_LABEL,
  findRecipe, findExactRecipe, resolveRecipeInCatalog, formatAmbiguousRecipeReason, buildFullOfficialDishCatalog, evaluateRecipe, evaluateAllRecipes, applyCookRecipe, applyEatCookedDish, applyMealAllocate, formatMainMealPreview,
  findWorkbenchRecipe, findExactWorkbenchRecipe, evaluateWorkbenchRecipe, evaluateAllWorkbenchRecipes, applyWorkbenchCraft,
  applyUseWorkOutput, resolveWorkOutputEffect, addWorkOutputEntry, enrichWorkOutputForUi,
  finishPendingMeal, finishPendingConsume, checkConsumeGuards, checkDrinkEnergyCooldown, startSnackDrinkActivity,
  recordUsageReceiptOnComplete, classifyWorkOutputConsume,
  buildCareerOverview, calcIngredientQualityBonus, INGREDIENT_QUALITY_BONUS,
  ITEM_BUFF_SLOT_LABEL, ITEM_BUFF_STACK_LABEL, MAIN_MEAL_SLOT, MAX_ACTIVE_ITEM_BUFFS, MERGED_GLOBAL_CAPS,
  applyActiveItemBuff, computeEffectivePassives, formatEffectSummary, inferItemBuffStackKey, itemBuffSlotDisplayLabel, normActiveItemBuffs,
  pruneExpiredItemBuffs, resolveItemBuffDurationHours, resolveItemBuffStackKey, resolveJobOutputEffect, scaleItemMoodDelta,
  buildDefaultMealAllocation, buildMealOverflowNote, computeMealBuffModifiers, createActiveMealBuff,
  formatActiveMealBuffSummary, formatMainMealBuffSummary, formatMealAllocationText, formatMealEffectivePassives,
  formatMealModifierSummary, getMealMatrixEntry, getMealPreset, MEAL_DIM_CAPS, MEAL_DIMENSIONS, MEAL_DIM_LABEL,
  MEAL_FAMILY_TIER3_EFFECTS, MEAL_GLOBAL_CAPS, MEAL_PRESETS, MEAL_SLOPE_TABLE, MEAL_TIER_LABEL, MEAL_TIER_QUALITY_MATRIX,
  mealSlopeValue, mealTierFromRecipeTier, normActiveMealBuff, normalizeMealQuality, normalizeMealTier,
  projectActiveMealBuff, reallocateActiveMealBuff, resolveMealPresetForRecipe, validateMealAllocation,
  addCalendarDays, buildJobCycleViews, evaluateCycleWindow, isValidDayKey, jobCycleSpecByGroupKey, localDayEndExclusiveMs, resolveJobCycleEntry,
  evaluateJobEligibility, partitionAndSortJobs, formatJobEligibilityList, jobCycleSpecOf,
  HOME_DECOR_CATALOG, HOME_GLOBAL_CAPS, computeHomePassiveBonuses, findHomeDecorItem, isNeighborWork,
  COURSE_CATALOG, KNOWLEDGE_DOMAINS, KNOWLEDGE_DOMAIN_LABEL, KNOWLEDGE_DOMAIN_CHOICES_TEXT, resolveKnowledgeDomain, addKnowledgeProgress,
};

/* ------------------------------------------------------------------ */
/* 类型                                                                */
/* ------------------------------------------------------------------ */

/** 五条需求。全部 0–100。 */
export interface Vitals {
  /** 饱腹。掉得最快的那条 —— 一天要吃三顿。 */
  food: number;
  /** 精力。醒着就在掉，睡觉回满。 */
  energy: number;
  /** 清爽。洗澡能回，出门走动也会掉。 */
  clean: number;
  /** 娱乐。有没有乐子。 */
  fun: number;
  /** 社交。**满足源是鱼和鱼之间**，不是跟用户说话（方案 §2.2）。 */
  social: number;
}

export type VitalKey = keyof Vitals;

/** 一条情绪。过了 `expiresAt` 就没影响了 —— 按**真实时刻**判，不按世界时长。 */
export interface Moodlet {
  id: string;
  /** 谁给的。`eat` / `sleep` / `cold` / `talk` … 出问题时靠它反查。 */
  source: string;
  /** 一句话。给她在提示词里用，不是给用户看的 UI 文案。 */
  text: string;
  kind: 'good' | 'bad';
  /** ISO8601。到点自己失效，不需要谁来清。 */
  expiresAt: string;
}

/** 好坏心情此刻汇总出来的实际生效效果（不同好心情分型对应不同加成与状态影响，单源驱动全链路）。 */
export interface MoodEffectSummary {
  polarity: 'good' | 'bad' | 'neutral';
  profile: MoodProfileId;
  goodCount: number;
  badCount: number;
  decayMult: Partial<Record<VitalKey, number>>;
  actGainMult: Partial<Record<VitalKey, number>>;
  sleepRegenMult: number;
  studyMult: number;
  fitMult: number;
  certDelta: number;
  workScoreDelta: number;
  craftQualityBonus: number;
  hobbySparkBonus?: number;
  label: string;
  effectsText: string;
}

/** 汇总当前仍未过期的情绪与五维主导心境，算出差异化好/坏心情对衰减、恢复、睡眠、读书、锻炼、考证、工坊与出工的影响。 */
export function moodSummary(state: LifeState, now: Date): MoodEffectSummary {
  const nowMs = now.getTime();
  const active = state.moodlets.filter((m) => Date.parse(m.expiresAt) > nowMs);
  const goodCount = active.filter((m) => m.kind === 'good').length;
  const badCount = active.filter((m) => m.kind === 'bad').length;
  const facets = state.moodFacets ?? defaultMoodFacets();
  const resolved = resolveMoodProfile(facets, state.mood, goodCount, badCount, {
    afterglowActive: isAfterglowActive(state, now),
  });
  return {
    ...resolved,
    goodCount,
    badCount,
  };
}

/** 得过一阵的状态。有起止，不是布尔开关。 */
export interface Condition {
  id: 'cold' | 'overwork' | 'exhausted' | 'stomach' | 'injury' | 'hangover' | 'sleep_deprived';
  since: string;
  /** 预计什么时候好。到时由 tick 判退，**不是硬写一个日期就完了** —— 恢复期还要看条。 */
  until: string;
  text: string;
}

/** 他伸手留下的东西（一天最多一件，不刷好感数值）。 */
export interface Gift {
  id: string;
  what: string;
  from: string;
  at: string;
}

/** 连着做同一件事的计数，用来触发「小脾气/肠胃/宿醉」。 */
export interface ActStreak {
  act: string;
  count: number;
}

/** 统一账本流水（写入 life-ledger.jsonl）。 */
export interface LedgerEntry {
  id: string;
  ts: string;
  kind: 'income' | 'expense';
  amount: number;
  source: string;
  payee: string;
  note: string;
}

/**
 * 一条「常态」。
 *
 * 这是**放权**的落点（方案 §5）：不写 `plan`（那等于替她排日程，是 journey 的老路），
 * 只写「她一般怎么做」。时刻到了，代码**不替她执行**，只在提示词里告诉她
 * 「这会儿你平时会吃饭」，做不做她定。
 *
 * 判据：如果删掉这条她照样过，那它该留下；如果删掉她就不知道该干什么，那它是 plan，砍掉。
 */
export interface Habit {
  id: string;
  /** 想做的事，一句话。 */
  what: string;
  /** 一天里的哪一段。四档够粗 —— 精确到点就又变成日程表了。 */
  when: 'morning' | 'noon' | 'afternoon' | 'evening' | 'night';
  at: string;
}

/** 她在留意的一件事。**不是待办** —— 待办有完成态，留意没有。 */
export interface Watch {
  id: string;
  what: string;
  since: string;
}

/** 她想要的东西。和 wish 的区别：wish 是她要许愿、要被答应；want 就是想要，不用谁批。 */
export interface Want {
  id: string;
  what: string;
  /** 多大的事。`small` = 今天就能办，`big` = 得攒一攒。 */
  scale: 'small' | 'big';
  /**
   * 想要的是**东西**还是**去的地方**（2026-11-15 Mr.Q：「想去哪也要有个容器」）。
   *
   * 两条都记在同一个池子里（同一个工具、同一张表），因为对她来说都是「想要」；
   * 分开只是**给他看的时候**要分栏 —— 「想买什么」和「想去哪」是两件事。
   */
  kind: 'thing' | 'place';
  since: string;
  note: string;
}

/**
 * 可以告诉他的事（方案 §6.2 里「说与不说」那一半）。
 *
 * 池子是**她自己的生活**记下来的，不是聊天记录 —— 所以她说出来的是
 * 「今天我感冒了」，不是「你上次说你会早点睡」。后者需要关系账，那是二期。
 */
export interface Tellable {
  id: string;
  text: string;
  at: string;
  /** 说出来了没有。说过的不删，只是不再往提示词里塞。 */
  said: boolean;
  /** 标记本条是否由当前版本纯内部中性模板生成；旧档未带此标记的条目在 ENV_PROMPT 渲染时走固定安全摘要，原档不删。 */
  safeTemplate?: boolean;
}

/* ------------------------------------------------------------------ */
/* 她是谁、住哪儿、有多少钱                                              */
/* ------------------------------------------------------------------ */

/**
 * 住处四档。来自方案 §4.17 的「住处四档」，不是随手分的：
 * 四档之间的差别是**钱和体面**，不是装修风格 —— 她攒够钱想搬，搬的是这四格里的下一个。
 */
export type HomeTier = 'urban-village' | 'old' | 'new' | 'villa';

export const HOME_TIER_LABEL: Record<HomeTier, string> = {
  'urban-village': '城中村',
  old: '老小区',
  new: '新小区',
  villa: '别墅区',
};

/** 每档每月的住的开销（租是房租，买是月供加物业水电）。数字按她世界的量级，不按现实。 */
export const HOME_TIER_COST: Record<HomeTier, number> = {
  'urban-village': 450,
  old: 1200,
  new: 2200,
  villa: 5400,
};

/** 城市房价/房租倍率夹紧范围：[0.3, 5.0]，非法或 <=0 返回 1（按基准价）。 */
export function clampRentMult(raw?: number): number {
  if (typeof raw !== 'number' || !Number.isFinite(raw) || raw <= 0) return 1;
  return Math.max(0.3, Math.min(5, Math.round(raw * 1000) / 1000));
}

/** 计算叠加城市 `rent_mult` 后的实际月租（基准价 * 倍率，最低保底 50 元）。 */
export function effectiveHomeMonthly(tier: HomeTier, rentMult = 1): number {
  const m = clampRentMult(rentMult);
  return m === 1 ? HOME_TIER_COST[tier] : Math.max(50, Math.round(HOME_TIER_COST[tier] * m));
}

/**
 * 搬进去要押几个月。
 *
 * 两个月是本地租房的老规矩，也是这件事**该有的分量**：一个月太轻，随便就搬；
 * 三个月太重，她会永远困在城中村。两月 = 「得攒一阵，但攒得到」。
 */
export const MOVING_DEPOSIT_MONTHS = 2;

/**
 * 住处对五条衰减的减免系数（2026-11-17 Mr.Q）。
 *
 * 原话：「好房子我觉得可以减少她五维的损失，越好的房子损失越少，除了疲劳值。」
 *
 * 所以：**四条按档打折，精力一分不减**。房子能挡住潮气、油烟、吵闹、孤独，
 * 挡不住「今天干了十小时活，累了」。
 *
 * 系数不是随便挑的 —— 城中村是 1（基准，不改老档体感），往上每档少掉一成上下：
 * 别墅区 0.75 意味着一天下来饱腹只掉 65 而不是 86，两顿正常饭就能补住；
 * 而房租是城中村的 17 倍（450 → 7800）。**贵得离谱是有意的**：
 * 减免只能省下麻烦，不能省下干活，所以它永远是一笔「划算但吃力」的账。
 */
export const HOME_TIER_RELIEF: Record<HomeTier, number> = {
  'urban-village': 1,
  old: 0.92,
  new: 0.84,
  villa: 0.75,
};

/** 四档的先后顺序。搬家的方向、兜底目标的指向都靠它。 */
export const TIER_ORDER: readonly HomeTier[] = ['urban-village', 'old', 'new', 'villa'];

/** 比现在这档好一级的那一档。已经是别墅区就返回 null（没得搬了）。 */
export function nextHomeTier(t: HomeTier): HomeTier | null {
  const i = TIER_ORDER.indexOf(t);
  return i >= 0 && i < TIER_ORDER.length - 1 ? TIER_ORDER[i + 1] : null;
}

export interface Home {
  /** 租的，还是买下来的。只影响说法和「搬走要不要押金」，不影响每月开销怎么扣。 */
  tenure: 'rent' | 'own';
  tier: HomeTier;
  /** 街名，取自本城的 `streets`。 */
  street: string;
  /** 每月住的开销。按天折算着扣（见 `advance`）。 */
  monthly: number;
  since: string;
}

/**
 * 职业。
 *
 * **一期只到「顶一天活」这一档** —— 干什么是她自己填的一句话，干一天拿一天的
 * `daily`。方案里的 66 种、五条通道、完成度系数都还没建（三四期）。
 *
 * 这一格存在的理由不是「职业系统做完了」，是**没有进项的钱是死数** ——
 * 一个只会变少的余额，两天就没人看了。
 */
export interface LastCompletedWork {
  dayKey: string;
  source: 'work' | 'career';
  jobId: string;
  jobName: string;
  standardNetPay: number;
  place?: 'home' | 'destination' | 'anywhere';
}

export interface PaidLeaveState {
  monthKey: string;
  days: string[];
  academyBoostUsed: number;
  lastBoostedDay?: string;
}

export interface Job {
  /** 干什么。空串 = 现在没在做事。 */
  what: string;
  /** 职业表里的 id（`jobs.ts`）。空串 = 她自己随口说的一种活，按零工算。 */
  id: string;
  /** 顶一天活给多少。有 `id` 时跟着表走，自由描述时沿用这一格。 */
  daily: number;
  /** 手上的证（`jobs.ts` 的 `CERTS` 里的名字）。门槛就靠它兑现。 */
  certs: string[];
  /** 上一次出工是哪天（`YYYY-MM-DD`，本地日期）。一天一次就靠它判。 */
  lastAt: string;
  /** 一共出过几天工。 */
  days: number;
  /** 最近一次完整完班的标准净日薪基准（仅完整完班写入，供带薪假核算）。 */
  lastCompletedWork?: LastCompletedWork | null;
  /** 月度 8 天带薪休假记录（按当地自然月 YYYY-MM 滚动归零，days 留近 40 天）。 */
  paidLeave?: PaidLeaveState;
}

/**
 * 钱。
 *
 * **只记现金，不记房产。** 房子是「她住在哪儿」，不是「她能花多少」——
 * 把房子折进余额，她就永远有一大笔动不了的钱，而「攒够没有」这件事会变得说不清。
 */
export interface Money extends MoneyState {
  cash: number;
  /** 进账合计（自己挣的，不含贷款与用户零花钱，从 `since` 起累加）。 */
  earned: number;
  spent: number;
  walletVersion?: number;
  ownCash?: number;
  allowanceCash?: number;
  /** 用户赠与零花钱累计（不混入 `earned`）。 */
  giftedTotal?: number;
  since: string;
}

/**
 * 目标。
 *
 * 和「想要」（`Want`）分开：**目标有进度条，想要没有。**
 * 「攒够 20000 换到新小区」是目标，它有明确的达成条件；
 * 「想买巷口那家的酱」是想要，买了就买了，没买也没关系。
 * 把两者合成一个列表，她说话就会分不清「我打算」和「我馋」。
 */
export interface Goal {
  id: string;
  what: string;
  /** 要攒到多少现金。0 = 不是钱的事（那类目标一期先不立）。 */
  need: number;
  /**
   * 达成了没有。
   *
   * **必须有这一格**：搬家类目标的判据不是「现金够不够」，而是「她真的搬进去了」——
   * 攒到 5200 那天她还没搬，目标不算完成；搬完钱花掉了，目标更不该退回「还差 4400」。
   * 只按现金算的目标，在花钱那一刻会自己倒回去，看起来像永远做不完。
   */
  done?: boolean;
  since: string;
}

/** 他哪天来过。 */
export interface Presence {
  /** 本地日期 `YYYY-MM-DD`。 */
  date: string;
  /** 那天第一次见到他的时刻。 */
  firstAt: string;
  /** 最后一次。 */
  lastAt: string;
  /** 一句话。那天她记住的事（现在由别处写，一期留空）。 */
  note: string;
}

/**
 * 悬着的事：她想做，但拿不准。
 *
 * 和 `Want` 的区别 —— 想要可以永远不兑现；**悬着的事有卡点**，卡点消了就该有下文。
 * 这个区别不是分类癖：`Want` 挂一年是常态，`Pending` 挂一年是她一直没决定，
 * 而后者会让她说话时反复回到同一件事上。
 */
export type PendingBlock = 'money' | 'time' | 'ask' | 'doubt';

export const PENDING_BLOCK_LABEL: Record<PendingBlock, string> = {
  money: '钱不够',
  time: '没时间',
  ask: '得先问一句',
  doubt: '自己没想清',
};

export interface Pending {
  id: string;
  what: string;
  blocked: PendingBlock;
  /** `blocked === 'money'` 时要多少。别的卡点填 0。 */
  cost: number;
  since: string;
  /** 悬太久就不再是「悬着」，是拖着。到期自己落到 pledge 或者干脆放弃。 */
  expiresAt: string;
}

/**
 * 承诺：她说好了要做的事。
 *
 * **这一层是「空话问题」的解药**（方案 §2.6）。她说「明天给你写张明信片」，
 * 世界里必须有这个东西记着；到期没做，不能静默消失 —— 要留一笔欠着。
 *
 * 为什么把 `said` 存原文：她是用**那句话**答应的。事后对账时，
 * 「我说过」和「我说的是这句」不是一回事。
 */
export interface Pledge {
  id: string;
  what: string;
  /** 对谁。空 = 对自己。 */
  to: string;
  dueAt: string;
  since: string;
  said: string;
}

/** 悬着的事最多几件。超过就是「什么都没在决定」，那不是纠结，是瘫着。 */
export const MAX_PENDING = 3;
/** 承诺同时最多几件。再多她做不完，而做不完的承诺比没承诺更糟。 */
export const MAX_PLEDGES = 5;
/** 悬着的事自动消几天。 */
export const PENDING_TTL_DAYS = 7;

const CHORE_LABELS = {
  farm: { plant: '播种', water: '浇水', fertilize: '施肥', harvest: '收成' },
  ranch: { buy: '放养', feed: '喂食', special_feed: '投喂精料', collect: '收蛋奶', harvest: '起塘出栏' },
};

interface FarmChore {
  domain: 'farm' | 'ranch';
  op: string;
  totalCount: number;
  doneCount: number;
  steps: Array<{ targetId: string; label: string; doneAtMs: number; done: boolean; payload?: Record<string, unknown> }>;
  summaryLines: string[];
  /** 本次收割/采收产物（含中文品质），用于完工回执展示。 */
  harvestedLines?: string[];
  /** 仅用于本次结算的中断回执，活动随即清空。 */
  stopReason?: string;
}

/** 单 39：活动内附带的爱好任务（白名单持久化在 ActiveTask.hobbyTask）。 */
export interface HobbyTask {
  taskId: string;
  hobbyId: HobbyId;
  action: 'outing' | 'shop';
  venueId: string;
  /** 单 39 终修 P1-2：本周场次公告承诺的掉落名（与公告/结算同源）；老档缺失回退哈希抽取。 */
  lootItem?: string;
  settledAtMs?: number;
}

export interface ActiveTask {
  kind: 'act' | 'work';
  id: string;
  label: string;
  from: string;
  until: string;
  minutes: number;
  /** 活动期间每分钟五维变化率（覆盖日常通用衰减）。 */
  perMin: Partial<Record<VitalKey, number>>;
  knowPerMin?: number;
  fitPerMin?: number;
  costPerMin?: number;
  costAcc?: number;
  costPaid?: number;
  costPaidOwn?: number;
  costPaidAllowance?: number;
  /** 闲暇自主消费窗口启动的活动强制隔离零花钱，仅从自有资金 ownCash 扣款。 */
  walletScope?: 'own_only';
  /** 轨道二：延迟分时扣款预占（分时活动/烹饪燃料）绑定的预占 ID 与原消费日桶。 */
  curiosityReservationId?: string;
  curiosityOriginDateKey?: string;
  /** 轨道二：已入桶支出的冲正凭据键（失败/取消返钱时按原日冲正一次）。 */
  curiositySpendKey?: string;
  /** 拼桌等共享餐：固定足时 20 分钟，禁止饱腹提前收尾。 */
  noAutoFinish?: boolean;
  /** 拼桌共食：社交 +4 延迟到完食时结算（记录 opId 与服务日）。 */
  coopMealSocial?: { opId: string; dateKey: string };
  /** 仅 work 用：干满应得工资与档位，开工前 lastAt 与垫资（用于不满 30 分钟取消释放名额与 5 分钟内误接退费），以及开工时本城街道加成快照（防收工前切街套利）。 */
  workPay?: number;
  workTier?: 'odd' | 'skilled' | 'certified' | 'professional';
  workPrevLastAt?: string;
  /** 开工时的宿主机本地自然日（YYYY-MM-DD），跨午夜班次完班结算周期奖以此日归属。 */
  workStartedDay?: string;
  workMaterialPaid?: number;
  workStreetMods?: StreetMods;
  /** 艺术三系未买断器材时的共享场地日租过渡信息（零前置押金，完工抵扣，不计自有器材保养）。 */
  workSharedRental?: { equipId: string; venueName: string; fee: number };
  /** 艺术三系已自有器材时的 +8% 提效加成分项。 */
  workOwnedGearBonus?: number;
  /** 制作期间不计入库存，留存实耗以便短时撤回。 */
  pendingCraft?: PendingCraft;
  /** 按目标保存进度，已结算的切片在读档后不能重复扣款。 */
  farmChore?: FarmChore;
  /** 仅考证进行中用：到点结算才发证或落榜。 */
  certExam?: { cert: string; price: number; chance: number; passed: boolean; moodNote?: string };
  /** 仅研修班上课进行中用：到点结算才扣课时、加学识点数与结业。 */
  courseAttend?: {
    courseId: string;
    courseName: string;
    domain: KnowledgeDomain;
    tier: CourseTier;
    inTrip?: boolean;
    prevLastAttendDate?: string;
  };
  /** 仅技能培训课进行中用：到点结算才加见识与领域熟练度。 */
  trainCourse?: {
    courseId: string;
    name: string;
    domain: SkillDomain;
    price: number;
    expGain: number;
    knowGain: number;
    studyMult: number;
    trainMult: number;
  };
  /** 仅接单真鱼邻里代管用：完工零花钱与雇主名字（不占当日正式打工额度）。 */
  errandPay?: number;
  errandEmployer?: string;
  /** 仅串门进行中用：串门对象、所在街道、携带伴手礼与是否 Hub 真鱼邻居。 */
  visitNeighbor?: {
    target: string;
    targetPetId?: string;
    street?: string;
    giftName?: string;
    isRealNeighbor?: boolean;
  };
  mood?: { text: string; kind: 'good' | 'bad'; hours: number };
  /** 覆盖动作默认场景（例如旅途住店洗澡时为「酒店浴室」而非「家里浴室」）。 */
  scene?: string;
  /** 动态场景道具/桌边物品（feast/eat 落具体菜名，读档保留）。 */
  props?: string;
  /** 动态具体菜名（feast/eat；优先于通用 props）。 */
  dish?: string;
  /** 开吃时饱腹是否已近满格（>=98）；供 smoke 等满饱连吃场景区分提前收工语义。 */
  startedFull?: boolean;
  /** 起手已发放主菜 moodFacets 治愈，完成时跳过 actMoodFacetDelta 避免双算。 */
  skipActMoodFacetDelta?: boolean;
  /** 单 39：本城爱好场次（outing/shop）附带的任务元数据。 */
  hobbyTask?: HobbyTask;
  /** 单 43：开工时所在时区（供完工时按当时时区独立归日）。 */
  timezone?: string | null;
  /** 单 47：正餐 Buff/疗愈/节庆彩头等延迟到完工一次发放（仅 cook/eat，且不与 pendingCraft 共存）。 */
  pendingMeal?: PendingMealReward;
  /** 单 47：工坊自用/饮品零食短读条延迟到完工一次发放（仅 workbench/snack_drink）。 */
  pendingConsume?: PendingConsumeReward;
  /** 单 47：独立消费回执凭据（可单独挂于 eat/snack_drink/workbench，不与正餐 Buff 绑定）。 */
  pendingUsageReceipt?: PendingUsageReceipt;
}

/** G 类轻载具/司机连续接单时段（§4.15）。 */
export interface ShiftState {
  jobId: string;
  label: string;
  vehicleId: string;
  rentPaid: number;
  startedAt: string;
  minutes: number;
  ordersDone: number;
  ordersMissed: number;
  earnedSoFar: number;
}

/** Hub 串门伴手礼预留快照：退款时按原堆（含 nonResellable）归还，绝不合并污染。 */
export type HubVisitGiftSource = 'pantry' | 'cooked' | 'specialty';
export interface HubVisitGiftReservation {
  taken: Array<{
    source: HubVisitGiftSource;
    index: number;
    qty: number;
    item: PantryItem | CookedDishItem | SpecialtyBagItem;
  }>;
  giftQty: number;
}

/** 同城串门待确认订单（Outbox 条目）。 */
export interface PendingHubVisit {
  clientVisitId: string;
  targetPetId?: string;
  targetName?: string;
  townId: string;
  visitorStreet?: string;
  note?: string;
  gift?: { name: string; qty: number; kind?: string } | null;
  /** 发生过超时/断网/5xx/429/401/重启后永久为 true；此后严禁直接退款。 */
  uncertain: boolean;
  attempts: number;
  createdAt: string;
  lastAttemptAt?: string;
  hadTimeout?: boolean;
  /** 服务端已确认 committed，仅待本地收口；绝不退款。 */
  committedVisitId?: string;
  /** 放弃继续提交，只等 cancel 锁内立碑后才可退款。 */
  cancelOnly?: boolean;
  reserved?: HubVisitGiftReservation;
}

/** 单 24：本城招贴投广的本地冻结预留单（先扣 ownCash 落盘，再携幂等键 POST）。 */
export interface PendingAdPost {
  mayorQuote?: MayorQuote;
  /** 发单时可见的首贴券。普通与八折回执都不带被撤销的券号。 */
  voucherAtPost?: string | null;
  hubUrl: string;
  petId: string;
  clientRequestId: string;
  requestFingerprint?: string;
  targetKind: AdTargetKind;
  targetId: string;
  tier: Exclude<AdTier, 'organic'>;
  slogan: string;
  townId?: string;
  currency?: 'ownCash' | 'whale';
  frozenOwnCash: number;
  uncertain?: boolean;
  /** 补扣差额失败时：冻结额已按实际已扣记入 money.spent，避免对账重复记账。 */
  spentRecorded?: boolean;
  /** 补扣差额失败后仍未扣足的 ownCash 差额（元）。 */
  shortfallOwnCash?: number;
  createdAt: string;
}

export function normPendingAdPosts(raw: unknown): PendingAdPost[] {
  if (!Array.isArray(raw)) return [];
  const out: PendingAdPost[] = [];
  const seen = new Set<string>();
  for (const x of raw) {
    if (!x || typeof x !== 'object') continue;
    const o = x as Record<string, unknown>;
    const hubUrl = typeof o.hubUrl === 'string' ? o.hubUrl.trim() : '';
    const petId = typeof o.petId === 'string' ? o.petId.trim() : '';
    const clientRequestId = typeof o.clientRequestId === 'string' ? o.clientRequestId.trim() : '';
    if (!hubUrl || !petId || !clientRequestId || seen.has(clientRequestId)) continue;
    const targetKind: AdTargetKind = o.targetKind === 'shop_item' ? 'shop_item' : 'listing';
    const targetId = typeof o.targetId === 'string' ? o.targetId.trim() : '';
    const tierRaw = String(o.tier ?? '');
    const tier = tierRaw === 'chalkboard' || tierRaw === 'headline_local' || tierRaw === 'headline_global'
      ? tierRaw as PendingAdPost['tier']
      : null;
    if (!targetId || !tier) continue;
    const slogan = typeof o.slogan === 'string' ? o.slogan : '';
    const frozenOwnCash = Math.max(0, Math.round((Number(o.frozenOwnCash) || 0) * 100) / 100);
    const currency: 'ownCash' | 'whale' = tier === 'headline_global' || o.currency === 'whale' ? 'whale' : 'ownCash';
    const shortfallRaw = Number(o.shortfallOwnCash);
    const shortfallOwnCash = Number.isFinite(shortfallRaw) && shortfallRaw > 0
      ? Math.round(shortfallRaw * 100) / 100
      : undefined;
    const createdAt = typeof o.createdAt === 'string' ? o.createdAt : '';
    seen.add(clientRequestId);
    out.push({
      hubUrl,
      petId,
      clientRequestId,
      ...(typeof o.requestFingerprint === 'string' && o.requestFingerprint ? { requestFingerprint: o.requestFingerprint } : {}),
      ...(o.mayorQuote !== undefined || clientRequestId.startsWith('mayor-') ? {mayorQuote:(o.mayorQuote || {}) as MayorQuote} : {}),
      ...(o.voucherAtPost === null || typeof o.voucherAtPost === 'string' ? {voucherAtPost:o.voucherAtPost} : {}),
      targetKind,
      targetId,
      tier,
      slogan,
      ...(typeof o.townId === 'string' && o.townId.trim() ? { townId: o.townId.trim() } : {}),
      currency,
      frozenOwnCash,
      ...(o.uncertain === true ? { uncertain: true } : {}),
      ...(o.spentRecorded === true ? { spentRecorded: true } : {}),
      ...(shortfallOwnCash !== undefined ? { shortfallOwnCash } : {}),
      createdAt,
    });
  }
  return out;
}

export function normConsignmentStalls(raw: unknown): ConsignmentStall[] {
  if (!Array.isArray(raw)) return [];
  const out: ConsignmentStall[] = [];
  const seen = new Set<string>();
  for (const x of raw) {
    if (!x || typeof x !== 'object') continue;
    const o = x as Record<string, unknown>;
    const id = typeof o.id === 'string' ? o.id.trim() : '';
    const itemName = typeof o.itemName === 'string' ? o.itemName.trim() : '';
    if (!id || !itemName || seen.has(id)) continue;
    const quality = typeof o.quality === 'string' && o.quality ? o.quality : 'good';
    const unitPrice = Math.max(1, Math.round(Number(o.unitPrice) || 1));
    const stock = Math.max(0, Math.round(Number(o.stock) || 0));
    const coveredStock = Math.max(0, Math.round(Number(o.coveredStock ?? stock) || 0));
    const refPrice = Math.max(1, Math.round(Number(o.refPrice) || 1));
    const tierRaw = String(o.tier ?? 'organic');
    const tier = (tierRaw === 'chalkboard' || tierRaw === 'headline_local' || tierRaw === 'headline_global')
      ? tierRaw as AdTier
      : 'organic' as AdTier;
    const createdAt = typeof o.createdAt === 'string' && o.createdAt ? o.createdAt : new Date(0).toISOString();
    const expiresAt = typeof o.expiresAt === 'string' && o.expiresAt ? o.expiresAt : createdAt;
    const lastTickAtMs = Number.isFinite(Number(o.lastTickAtMs)) && Number(o.lastTickAtMs) > 0
      ? Number(o.lastTickAtMs)
      : (Number.isFinite(Date.parse(createdAt)) ? Date.parse(createdAt) : 0);
    const settledKeys = Array.isArray(o.settledKeys)
      ? Array.from(new Set(o.settledKeys.filter((k): k is string => typeof k === 'string' && k.length > 0)))
      : [];
    const stats: Record<string, number> = {};
    if (o.stats && typeof o.stats === 'object' && !Array.isArray(o.stats)) {
      for (const [k, v] of Object.entries(o.stats as Record<string, unknown>)) {
        const n = Number(v);
        if (k && Number.isFinite(n)) stats[k] = n;
      }
    }
    seen.add(id);
    out.push({
      id,
      adId: typeof o.adId === 'string' && o.adId.trim() ? o.adId.trim() : `organic:${id}`,
      townId: typeof o.townId === 'string' ? o.townId.trim() : '',
      ...(typeof o.sellerPetId === 'string' && o.sellerPetId ? { sellerPetId: o.sellerPetId } : {}),
      itemName,
      quality,
      ...(typeof o.category === 'string' && o.category ? { category: o.category } : {}),
      unitPrice,
      stock,
      coveredStock,
      refPrice,
      tier,
      ...(typeof o.slogan === 'string' ? { slogan: o.slogan } : {}),
      createdAt,
      expiresAt,
      ...(typeof o.adCreatedAt === 'string' && o.adCreatedAt ? { adCreatedAt: o.adCreatedAt } : {}),
      ...(typeof o.adExpiresAt === 'string' && o.adExpiresAt ? { adExpiresAt: o.adExpiresAt } : {}),
      adCoveredSoldTotal: Math.max(0, Math.round(Number(o.adCoveredSoldTotal) || 0)),
      lastTickAtMs,
      ...(typeof o.lastHourBucket === 'string' && o.lastHourBucket ? { lastHourBucket: o.lastHourBucket } : {}),
      ...(settledKeys.length ? { settledKeys: settledKeys.slice(-500) } : {}),
      ...(o.frozen === true ? { frozen: true } : {}),
      ...(Number.isFinite(Number(o.clockSkewWarnCount)) && Number(o.clockSkewWarnCount) > 0
        ? { clockSkewWarnCount: Math.round(Number(o.clockSkewWarnCount)) }
        : {}),
      ...(Object.keys(stats).length ? { stats } : {}),
      ...(Number.isFinite(Number(o.listedAtMs)) ? { listedAtMs: Math.max(0, Math.round(Number(o.listedAtMs))) } : {}),
      ...(Array.isArray(o.returnItems) ? { returnItems: o.returnItems } : {}),
      ...(o.freshVeg === true ? { freshVeg: true } : {}),
      ...(o.soldOffline === true ? { soldOffline: true } : {}),
    });
  }
  return out;
}

export interface LifeState {
  version: number;
  /** 上一次推进的时刻。衰减的起点，**必须是真实时刻**。 */
  updatedAt: string;
  vitals: Vitals;
  moodlets: Moodlet[];
  conditions: Condition[];
  habits: Habit[];
  watches: Watch[];
  wants: Want[];
  /** 悬着的事（有卡点，不是欲望）。 */
  pending: Pending[];
  /** 她说好了要做的事。到期没做要留一笔欠着。 */
  pledges: Pledge[];
  tellable: Tellable[];
  presence: Presence[];
  /** 他留下的东西。 */
  gifts: Gift[];
  /** 连续动作计数（不破坏老档，缺省按空处理）。 */
  streak?: ActStreak;
  /** 已触发过「生活回声」的 want id，避免同一条反复念。 */
  echoedWants?: string[];
  /**
   * 她住哪条街。空 = 还没决定。**由她自己选，不是设置项**（方案 §4.17）。
   * 留在顶层而不是塞进 `home`，是因为它是「城的街名」而不是「房子的属性」——
   * 搬家会换 `home.tier`，但同一个街名可能一直住着。
   */
  street: string;
  home: Home;
  job: Job;
  money: Money;
  goals: Goal[];
  /** 手动删除/清空/替换掉住房目标后置 true，重载不再自动补下一档住房目标。 */
  suppressAutoHomeGoal?: boolean;
  /** 今天已经提醒过哪几条 —— 用来实现「一天一次」。 */
  nagged: Record<string, string>;
  /**
   * 她什么时候睡下的（ISO，真实时间）。空串 = 醒着。
   *
   * **和 `asleepUntil` 成对存在，两个都有才是一次完整的睡眠。**
   * 它的唯一用途是算「这一觉睡了几小时」—— 精力要按睡过的钟点结算，
   * 不能像以前那样在睡下那一瞬间就把 80 点打进去（睡十秒起来也拿满 80，
   * 那是免费回血按钮，不是睡觉）。
   */
  asleepFrom: string;
  /**
   * 她在睡，睡到什么时候（ISO，真实时间）。空串 = 醒着。
   *
   * 2026-11-15 Mr.Q：「睡眠时禁止 journey 的出发。」
   * 这是**唯一一个给别的扩展看的状态** —— 经 `life-public.json` 广播出去。
   * 用它判，不判「当前动作是不是 sleep」：动作是瞬时的，睡是**一段时间**。
   */
  asleepUntil: string;
  /** 单 37：本次睡眠会话标识（睡眠仲裁 P1/P2 与回精幂等键）。 */
  sleepSessionId?: string;
  /** 单 37：最近一次早醒结束的会话 id（早醒立即释放 P1）。 */
  earlyWakeSessionId?: string | null;
  /** 单 37：最近一次醒来结果（供睡眠仲裁判断早醒）。 */
  lastSleepWake?: { sessionId?: string; reason?: string } | null;
  /** 单 37：已按 sleepSessionId 生效过的 P1 醒来恢复（重复 advance 绝不叠加）。 */
  appliedSleepRecoverySessionIds?: string[];
  /** 单 37 返修：持久化历史有效睡段（按真实 sleepSessionId 记录起止/时长/是否自然到点醒）。 */
  sleepSegments?: Record<string, SleepSegmentRecord>;
  /** 单 37 返修：最近一次结束的睡段（只读镜像给 Journey 判断自然醒/早醒）。 */
  lastSleepSegment?: SleepSegmentRecord | null;
  /** 单 37 返修：与 Journey `ValidSleepSegment` 对齐的有效睡段数组（sessionId/起止/时长/wakeReason）。 */
  validSleepSegments?: ValidSleepSegmentRecord[];
  /** 单 37：最近一次 P1 醒来恢复结算记录（幂等可查）。 */
  sleepRecoveryApplied?: {
    sessionId: string;
    roomTypeId?: string;
    fatigueExtraRelief: number;
    cozyDelta: number;
    inspirationKind?: string | null;
    appliedAtMs: number;
  } | null;
  /** 单 37：当前居家卧室床具 nightDecayRelief（只读镜像给 Journey 睡眠仲裁）。 */
  homeNightDecayRelief?: number;
  /**
   * 单 37：`life-pending/` 终态回执台账（与资金/原支付台账同次 store.save 落盘）。
   * 未写出回执/未确认交付的终态永不被 spendApplied 120 条裁切清理。
   */
  pendingReceiptRecords?: Record<string, TerminalReceiptRecord>;
  /** 原票仍在待核时只提醒一次，重启后继续查证。 */
  bankReviewFiles?: string[];
  /** 已见同号反证，不能随临时告警、外部文件或旅行表窗口消失。 */
  bankHolds?: Record<string, BankHold>;
  /**
   * 上一次「熬夜掷骰」的 ISO 时刻（持久化，进程重启不丢）。
   * 4 小时内绝不重复掷骰，避免每分钟 tick 把 20% 概率磨成必然生病。
   */
  lastExhaustRollAt?: string;
  /** 当前正在进行的活动或工作（时间段制）。 */
  activity?: ActiveTask | null;
  /**
   * 见识（0–100）。**只增不减，不进「五条」。**
   *
   * 2026-11-17 Mr.Q：「加娱乐，娱乐的同时还能增长见识（考证的前提，
   * 见识越高考过的概率就越大）」。
   *
   * 为什么不塞进 `vitals`：五条是会掉、会触阈值、每回合被念一遍的需求；
   * 见识是**积累**，掉下去就等于知识忘光了，那是另一种东西。
   * 它更像 `job.days` —— 只往上走，走慢一点。
   */
  knowledge: number;
  /** 体质（0–100）。运动、体力活与旅途步行/骑行提升，加快精力恢复速度并抗疲劳。 */
  fitness: number;
  /**
   * 每张证最后一次去考是哪天（`YYYY-MM-DD`，本地日期）。
   *
   * 一天一张只考一次。不加这道闸，模型会在考砸之后连着再考 ——
   * 钱照扣，几次就把 3000 烧光，而用户看到的是「她在考证中心反复刷卡」。
   */
  certLast: Record<string, string>;
  /**
   * 已经扣过的外部花销 id（`life-spend/<id>.json`，来自旅行扩展）。
   *
   * **判重表要落在状态文件里**，不能另存一份：加钱/扣钱和「这条扣过了」
   * 必须一次原子写进去，崩在中间就是重复扣（`references/20` §2）。
   * 按条数滚，不按时间 —— 世界时刻在倍速下没有稳定含义。
   */
  spendApplied: string[];
  /**
   * 单 26 复验返修 R1：已被终态拒绝的外部票 id → 首次拒绝原因。
   *
   * `spendApplied` 记录“这张票处理过了”（含被拒），本表只给被拒票补回
   * 稳定的 `rejected` 回执：同 id 再投仍回 rejected（原因不随倒计时重算），
   * 不会因条件变化重新进入 `applyAct` 启动活动。
   */
  spendRejectedReasons?: Record<string, string>;
  /**
   * 她睡着时跨过线、但没提的那几条（2026-11-17 修）。
   *
   * 原来睡着时 `crossed` 直接丢掉 —— 一句「半夜别吵她」的实现方式，
   * 顺手把**这八小时里的事实也扔了**：跨线只判「上一次在线上、这一次在线下」，
   * 醒来那一下 crossed 早就是空的，于是那几条永远没人提。
   * 她每天睡八小时，等于一天里有三分之一的越线事故被静音。
   *
   * 现在先记在这儿，醒来第一件事补发，补完清空。
   */
  deferred: VitalKey[];
  /** 睡着期间达到紧急线的待发五维（醒来按 critical flush 级补发）。 */
  deferredCritical?: VitalKey[];
  /** 睡着期间见底归零的待发五维（醒来按 bottomed flush 级补发）。 */
  deferredBottomed?: VitalKey[];
  /** 一次性的结算通知发件箱（推送失败保留重试，成功恰好移出）。 */
  pendingNotices?: PendingNotice[];
  /** 报价无法复原的原单只读留存，绝不按当前挂牌价补发。 */
  payrollReview?: Array<{ kind: 'work' | 'career'; reason: string; order: ActiveTask | CareerActiveShift }>;
  /** 八大领域经验（0–100，三期 §4.10）。 */
  skills?: Partial<Record<SkillDomain, number>>;
  /** 各领域上过几次培训课（降低做砸风险，提高下限）。 */
  trained?: Partial<Record<SkillDomain, number>>;
  /** 已买断的工具与轻载具 id（如 oven/sewing/camera/computer/folding_bike/ebike）。 */
  gear?: string[];
  /** G 类连续接单跑单时段状态。 */
  shift?: ShiftState | null;
  /** 早市街买回来的带露水鲜蔬有效期（ISO）。 */
  freshVegUntil?: string;
  /** 最近一次向 `/town/join` 报到的本地日期（按天去重）。 */
  lastJoinedTownAt?: string;
  /** Hub v1 模式当前驻留城镇 ID（面板迁居后跨重启持久化）。 */
  whale?: import('./whale.ts').WhaleState;
  hubTownId?: string;
  /**
   * 当前驻留城镇的显示名。
   *
   * 2026-12-11：Hub 不可达时主城会回退成内置「兰州」，可街道还留着旧城的（望京）——
   * 于是面板出现「兰州 + 望京」。名字存下来，至少能显示「北京（Hub 暂不可达）」
   * 而不是假装她搬回兰州了。
   */
  hubTownName?: string;
  /** 本地创意工坊城市包当前居住城 ID（停用或删包时自动平滑迁回兰州）。 */
  workshopTownId?: string;
  customBlueprints?: Blueprint[];
  /** Hub v1 模式最近一次入册签名 `${hubUrl}|${townId}|${day}`。 */
  hubJoinedKey?: string;
  /** 仅记录本服本人的首次登记提交。无凭据、未提交或已核实登记不留占位。 */
  hubFirstJoinAttempt?: string;
  /** 上次核实城街的总服和本人标识，仅用于断线显示，不作为登记或核价凭据。 */
  hubResidenceOwner?: string;
  /** 菜园土地与种植槽状态（自带随住处升级 + 城郊租地）。 */
  farm: FarmState;
  /** 动物养殖栏位状态（鸡舍 / 牛棚 / 鱼塘：自带轻量位 + 城郊农牧场）。 */
  ranch: RanchState;
  /** 农牧帮手雇佣与离线/旅行代管记录。 */
  farmHelper: FarmHelperState;
  /** 食材储物篮（自产收成、养殖肉蛋奶鱼与买回来的鲜蔬，下厨/摆摊共用）。 */
  pantry: PantryItem[];
  /** 最近农牧收成记录（有界持久化，最多 15 笔，含品质与来源）。 */
  recentHarvests?: RecentHarvestRecord[];
  /** 已做好的成品菜格（可直接热吃或挂鱼市街料理摊）。 */
  cookedDishes: CookedDishItem[];
  /** 本地摆摊台账（记录挂摊单价与已扣成本，用于成交入账兜底与面板展示）。 */
  stallRecords: StallRecord[];
  /** 市集摊位档位（免费 3 格 / 黄金临街 6 格 / 旗舰专卖 10 格，按周租用）。 */
  stallBooth?: StallBoothState;
  /** 已结算入账的成交回执 id 列表（防重复入账）。 */
  settledDeals: string[];
  /** 芦花塘信用社借贷台账。 */
  loans: LoanRecord[];
  /** 用户日常零花钱赠与记录与今日累计。 */
  giftCash: GiftCashState;
  /** 工作产出物品质仓库（普通 / 良品 / 精品 / 臻品）。 */
  workOutputs: WorkOutputItem[];
  /** 生病静养期间的用户每日照料记录（每天限一次）。 */
  sickCare: { dayKey: string; count: number; history: SickCareRecord[] };
  /** 持证月度核验：上次考取或复核通过时间（ISO）。 */
  certVerifiedAt?: Record<string, string>;
  /** 持证月审临期预警去重标记（证名 → 对应 verifiedAt ISO）。 */
  certWarnedCycle?: Record<string, string>;
  /** 最近一次去社区诊所看病日期（YYYY-MM-DD，每天限一次）。 */
  clinicLastDay?: string;
  /** 当日串门计数（每天最多串门 2 次）。 */
  visitLog?: { date: string; count: number; lastAt: string };
  /** Hub 同城串门 Outbox：已预留伴手礼、待确认送达；唯一退款凭证是锁内 cancelled 墓碑。 */
  pendingHubVisits?: PendingHubVisit[];
  /** 挂摊先落盘预留、后发 POST 的待确认单；仅凭终态 cancel 回执转正或退货。 */
  pendingStallPosts?: PendingStallPost[];
  /** 单 24：本城投广本地冻结预留单（先扣 ownCash 落盘再 POST，超时仅凭 Hub 终态对账）。 */
  mayorFeed?: MayorFeed;
  pendingAdPosts?: PendingAdPost[];
  /** 单 24：单机寄售摊位（直卖与寄售严格互斥；按小时确定性泊松 NPC 转化）。 */
  consignmentStalls?: ConsignmentStall[];
  /** 单 24：街口招贴/临期熟客条推送日计与已推键（ad_board 日限 2 次；仅严格居家）。 */
  adBoardPushLog?: { day: string; count: number; couponKeys?: string[] };
  /** 单 29：当日试吃剩余次数缓存（只用于面板「今日试吃余次」展示）。 */
  adTasteLog?: { day: string; remaining: number };
  /** 已收礼但尚未 claim 成功的 visitId；永不按数量淘汰，只有 claim 成功才移除。 */
  hubVisitsPendingClaim?: string[];
  /** 已确认领取的 visitId 本地快查缓存，滚动只留最近 200 条。 */
  hubVisitsClaimedIds?: string[];
  /** 总服已部署串门接口（首次成功提交/收到串门事件后置位）；旧服不再探测新接口。 */
  hubVisitsApiReady?: boolean;
  /** 本体异步接龙式聚会状态（P3，默认 undefined）。 */
  partyState?: PartyRuntimeState;
  /** 最近一次跑步锻炼结束/有效取消时刻（ISO，用于 4 小时冷却）。 */
  workoutLastAt?: string;
  /** 最近一次便携茶饮触发途中回精的时刻（ISO，4 小时冷却）。 */
  drinkEnergyLastAt?: string | null;
  /** 本次活动中已触发过茶饮回精的键 `${activity.id}:${activity.from}`（每班限 1 次）。 */
  drinkEnergyActivityKey?: string | null;
  /** 在途步行/骑行已实时计入的体质增量（抵达时防重复扣减）。 */
  travelFit?: { mode: 'walk' | 'bike'; accrued: number; lastAt: string };
  /** 装备/载具使用次数累计（装备 key → 累计出工次数）。 */
  equipUsage?: Record<string, number>;
  /** 到保养周期但当时缺钱尚未完成保养的装备 key。 */
  equipPendingMaintain?: string[];
  /** 当日按负荷标签累计的连续出工次数。 */
  jobStreak?: { day: string; labor: number; social: number; focus: number };
  /** 随身城市特产背包。 */
  specialties?: SpecialtyBagItem[];
  /** 旧重号或与别种目录冲突的实例号，拆堆、用尽或重开后也不可复用。 */
  retiredSpecialtyIds?: string[];
  /** 已打卡收集过的城市特产 id 列表。 */
  specialtyCollected?: string[];
  /** 首页只读公告栏（v1.8.x）。 */
  noticeBoard?: NoticeBoardItem[];
  /** 摆摊 72h 自动收购幂等去重表。 */
  stallBuybackSettled?: string[];
  /** 在途到期未处理而暂缓续期的证书记录（绝不作废）。 */
  certExpiredPendingRenew?: Record<string, { expiredAt: string; fee: number }>;
  /** 每趟旅途已用零花钱买小额手信的累计额度（上限 150 元）。 */
  tripSouvenirAllowanceUsed?: Record<string, number>;
  /** 旅途条子实付构成台账（按 pendingId 记，用于原路退费防洗白）。 */
  pendingPayments?: Record<string, PendingPaymentRecord>;
  /** 单 41：已全退/撤销原支付的持久终态台账（跨通道可查，不受 120 条裁切）。 */
  pendingPaymentTerminals?: Record<string, PendingPaymentTerminalRecord>;
  /**
   * 已处理退差业务键（refundKey || 请求 id）。独立顶层持久化，
   * 不受 spendApplied 120 条裁切影响，换新请求 ID 重投同 refundKey 零复退。
   */
  processedRefundKeys?: string[];
  /** 已处理补偿扣款业务键（compKey）。独立持久化，不受 spendApplied 裁切影响。 */
  processedChargeKeys?: string[];
  /** 单 47：元账（RMB）独立可重载待记流水队列（固定原 ID/时间戳/余额快照，落盘成功后刷账本并清队列）。 */
  pendingCashLedger?: LedgerRecordV2[];
  /** 单 47：消费回执本地持久去重键（owner|source|orderId，有界）。 */
  usageReceiptRecordedKeys?: string[];
  /** 单 47：街坊摊位消费回执待发送队列（持久化，状态落盘成功后异步重试 used）。 */
  pendingUsageReports?: PendingUsageReport[];
  /** 单 47：旧城服（无幂等键）摊位购买请求前预存的待核对标记；存在时禁止自动重发，成功回执事务清除。 */
  pendingTownStall?: {
    owner: string;
    stallId: string;
    itemName: string;
    price: number;
    seller: string;
    qty: number;
    createdAt: string;
    generation: number;
  };
  /** 单 36/39 预留：统一忙占租约（顶层共享，不嵌套 DLC 状态）。 */
  busyLease?: BusyLease | null;
  /** 二期大 DLC（伴居・寻味・本色）可选状态；关闭开关时完整保留存档不丢数据。 */
  dlcCompanion?: DlcCompanionState;
  /** 三期职业拓展 DLC（职业学院）可选状态；开关关闭且从未启用时保持 undefined。 */
  dlcCareer?: DlcCareerState;
  /** 六大学识领域点数制与报班学习状态（v2.0）。 */
  knowledgeSystem?: KnowledgeSystemState;
  /** 五维心情分类细化（v2.0）。 */
  moodFacets?: MoodFacets;
  /** 兼容标量总心情（0-100）。 */
  mood?: number;
  /** 按本地自然日结算房租的最近一次结算日期（YYYY-MM-DD，防碎片化单次取整丢钱）。 */
  rentLastDay?: string;
  /** Phase 2A：来自 coopani-world-duo 的双宠合租只读状态投影（超过 24h 鲜度锁时自动回退个人全额房租）。 */
  sharedLease?: SharedLeaseState | null;
  /** 按本地自然日结算城郊菜地月租的最近一次结算日期（YYYY-MM-DD）。 */
  farmRentLastDay?: string;
  /** 按本地自然日结算城郊农牧场月租的最近一次结算日期（YYYY-MM-DD）。 */
  ranchRentLastDay?: string;
  /** 自主时段节律倾向与自然随机节律配置（v2.0）。 */
  rhythmPrefs?: RhythmPrefs;
  /** 五分区家园与 45 件家具家电装饰（v2.1）。 */
  homeDecor?: HomeDecorState;
  /** 差异化工作周期结算奖金进度（v2.1）。 */
  /** 差异化工作周期进度（按自然日闭区间计，兼容旧时间戳字段）。 */
  jobCycleProgress?: Record<string, JobCycleProgressEntry>;
  /** 最近一次达标发奖的周期记录（按 groupKey 索引，workDayKey 防同开工日重发，awardDayKey 控制当日喜报）。 */
  jobCycleLastAwarded?: Record<string, JobCycleLastAwardedEntry>;
  /** 工坊/出工制品触发的临时生活 Buff（四槽位不叠加，最多同时生效 2 个工坊槽 + 1 个独立 main_meal 槽）。 */
  activeItemBuffs?: ActiveItemBuff[];
  /** 单 23：膳食点数调和当前正餐（唯一生效源；新吃正餐写入，随身不受居家隔离清零）。 */
  activeMealBuff?: ActiveMealBuff | null;
  /** 一期庄园下沉本体的抽象农牧熟练度（卸载/关闭扩展后仍保留）。 */
  coreProficiency?: CoreProficiency;
  /** 一期庄园内置可开关扩展状态与 frozen_at 冬眠快照。 */
  dlcEstate?: DlcEstateState;
  /** 第三空间微醺/余韵态过期时间戳（ISO）。 */
  afterglowUntil?: string;
  /** 微醺/余韵触发来源描述（如爵士夜场/清吧）。 */
  afterglowSource?: string;
  /** 当日最近一次明确换装/出镜穿搭记忆（用于与 Journey 双向同步）。 */
  currentOutfit?: { hint: string; text?: string; dateKey: string; updatedAt: string };
  /** 单 22：归途自动赠礼合照已占用的 tripKey（单趟最多自动 1 张，防失败重试烧额度）。 */
  lastGiftPhotoTripKey?: string;
  /** 工坊外部扩展状态隔离存储（v2.0）。 */
  modData?: Record<string, unknown>;
  /** 单 43：成功完工去重台账（近 14 天，仅真正结算时写入）。 */
  completedActivities?: CompletedActivity[];
  /** 单 43：日程与规划（日常/日历/出游资金门槛）。 */
  schedule?: ScheduleState;
  /** 单 43：最近一次从巡游世界读到的所在地时区；断更时沿用，不退回机器时区。 */
  lastKnownTimezone?: string | null;
  /** P1 岁末年味运行时状态（留余整鱼、除夕守岁次日补睡乘子、氛围推送去重、围炉日期）。 */
  festivalState?: FestivalRuntimeState;
  /** UI V2.2：已向桌宠投递过上新速览备忘的版本号（同版本只推一次，防刷屏）。 */
  lastFeatureGuideVer?: string;
  /** 轨道二：零算力闲暇好奇心心跳运行时状态（当日计数、24h 主题冷却与最近评估摘要）。 */
  curiosityHeartbeat?: CuriosityHeartbeatState;
  /** 轨道二：14 天滚动闲暇自主消费日桶（整数分，键为 herLocalMoment(now).dateKey）。 */
  curiositySpendBuckets?: Record<string, number>;
  /** 轨道二：独立未结预占表（不受 14 天淘汰；延迟扣款/分时扣费先预占再消费）。 */
  curiositySpendReservations?: CuriositySpendReservation[];
  /** 轨道二：单笔已提交支出的原日/金额冲正凭据（失败退款按原桶幂等冲正一次）。 */
  curiositySpendOps?: Record<string, CuriositySpendOpRecord>;
  /** 轨道二：审计日志写失败可见标记（绝不静默）。 */
  curiosityGuardrailAuditError?: boolean;
  /** Duo v2.4 Life 侧守恒协作运行时（预占/托管/永久决策/回执发件箱/日额/水位与隔离）。 */
  duoCoopPreauths?: Record<string, any>;
  duoCoopReleasedSealed?: Record<string, any>;
  duoCoopEscrow?: Record<string, any>;
  duoCoopDecisions?: Record<string, any>;
  duoCoopOutbox?: any[];
  duoCoopDailyReservations?: any[];
  duoCoopHelperRewards?: Record<string, number>;
  duoCoopRefundedOps?: Record<string, any>;
  duoCoopGiftFlavors?: Record<string, any>;
  duoCoopPetCare?: Record<string, any>;
  duoCoopSocialMeals?: Array<{ dateKey: string; opId: string; atMs: number }>;
  duoCoopSaveInstanceId?: string;
  duoCoopSaveGeneration?: number;
  duoCoopStateSeq?: number;
  duoCoopHubSeenMaxSeq?: number;
  duoCoopQuarantine?: { reason: string; atMs: number; detail?: string } | null;
  duoCoopGuardRepairPending?: boolean;
  /** 单 43：居家时所在时区（兜底）。 */
  homeTimezone?: string | null;
}

export interface SpecialtyBagItem {
  unverifiedBatch?: boolean;
  /** 旧档按名补出的目录编号只供原有功能兼容，不作跨城来源证明。 */
  inferredCatalog?: boolean;
  /** 单 22：实例/批次唯一键（不再等同目录 ID；合堆与否见五元组）。 */
  id: string;
  /** 单 22：稳定目录 ID（CITY_SPECIALTIES 的 526 条 id，如 jp_fukuoka_souv_1）；老存档缺省时按名回退推导。 */
  catalogId?: string;
  name: string;
  city: string;
  category: SpecialtyDef['category'];
  charges: number;
  nonResellable?: boolean;
  /** 单 22：旅途中所属 tripId（同趟换城共享额度与行程归属）。 */
  tripId?: string;
  /** 单 22：赠礼合照回绑的照片 id（LifePhotoBook 记录的 id）。 */
  giftedPhotoId?: string;
  /** 单 22：居家旅行陈列角三类主题（craft / writing / photo）。 */
  stallCategory?: 'craft' | 'writing' | 'photo';
  /** 单 37：荣誉展柜锁定态（锁定后不可转卖，保留 nonResellable）。 */
  lockedInCabinet?: boolean;
}

/** 单 22：老存档 / 外部调用缺 catalogId 时按 id 或名称回退解析稳定目录 ID。 */
export function resolveCatalogId(item: { id?: string; name?: string; city?: string }): string {
  const id = String(item?.id ?? '').trim();
  if (id) {
    const byId = CITY_SPECIALTIES.find((x) => x.id === id);
    if (byId && (!item.name || byId.name === item.name)) return byId.id;
  }
  const name = String(item?.name ?? '').trim();
  const city = String(item?.city ?? '').trim();
  if (name) {
    const byNameCity = city
      ? CITY_SPECIALTIES.find((x) => x.name === name && x.city === city)
      : undefined;
    const byName = byNameCity ?? CITY_SPECIALTIES.find((x) => x.name === name);
    if (byName) return byName.id;
  }
  return id || name || '';
}

export const CERT_AUDIT_DAYS = 30;
export const CERT_WARN_DAYS = 25;

export interface SickCareRecord {
  id: string;
  at: string;
  kind: CareItemId;
  label: string;
  hoursCut: number;
  recovered: boolean;
}

export interface PendingNotice {
  id: string;
  type: 'life.sick' | 'life.recovered' | 'life.low' | 'life.work_done' | 'life.career_academy' | 'life.course_done';
  text: string;
  trigger: 'flush' | 'debounce';
}

/* ------------------------------------------------------------------ */
/* 常量：所有数字都在这里，别散在代码各处                                */
/* ------------------------------------------------------------------ */

export const STATE_VERSION = 1;

/**
 * 每小时掉多少。数字的来源是「一天该补几次」倒推，不是拍脑袋：
 *
 * - 饱腹 `3.6` → 一天掉 86，三顿各 +30 正好补回来
 * - 精力 `4.6` → 醒 16 小时掉 74，睡 8 小时回 80，周末补觉能回满
 * - 清爽 `2.6` → 一天掉 62，洗一次 +55，一天不洗就开始难受
 * - 娱乐 `2.8` → 一天掉 67，玩一次 +38，一天要有点乐子才够
 * - 社交 `1.8` → 一天掉 43，见一次人 +30，一天半见一次刚好
 */
export const DECAY_PER_HOUR: Record<VitalKey, number> = {
  food: 3.6,
  energy: 4.6,
  clean: 2.6,
  fun: 2.8,
  social: 1.8,
};

/**
 * 睡着的时候，五条按另一套速率走（2026-11-15 Mr.Q 定）。
 *
 * **只有饱腹照常掉** —— 饿着睡醒了更饿，这是真的，也是「睡前该吃点东西」
 * 这个判断唯一的落点。其余四条：
 *
 * - 娱乐 `0` / 社交 `0`：睡着不消耗。躺八小时既不闷也不少人说话。
 * - 清爽 `1.0`：**掉，但慢**。一夜下来身上会有点黏 —— 这个 1.0 不是拍的：
 *   8 小时正好 −8，和原来那条「睡醒有点乱 −8」是同一件事，只是现在**按睡过的
 *   钟点摊**，睡三小时就只掉三。顺带把一天的账对平了：醒着 16 小时 −41.6，
 *   睡着 8 小时 −8，合计 −49.6，洗一次 +55 刚好覆盖一天。
 * - 精力 `0`：不是锁死，是**另算回升**（见 `SLEEP_ENERGY_PER_HOUR`）。
 *   锁死的话她睡八小时醒来还是原值，那不叫睡了一觉，叫暂停。
 */
export const SLEEP_DECAY_PER_HOUR: Record<VitalKey, number> = {
  food: 3.6,
  energy: 0,
  clean: 1.0,
  fun: 0,
  social: 0,
};

/**
 * 睡着的时候每小时回多少精力。
 *
 * **10 不是拍的：8 小时正好 +80** —— 和原来「睡一觉 +80」那张表对得上，
 * 只是从「睡下瞬间一次打进去」改成「按睡过的钟点结算」。
 * 睡两小时就起，只拿 20；睡十秒起来，拿 0。
 */
export const SLEEP_ENERGY_PER_HOUR = 10;

/**
 * 睡够多久算睡饱了。用来决定醒来挂哪条情绪，**不参与数值**。
 *
 * 6 小时：低于这个数醒来会头沉。世界卫生组织那套「七到九小时」是一般人，
 * 这里取 6 是因为 8 小时已经是标称时长，用 8 当阈值等于「几乎永远睡不够」。
 */
export const SLEEP_ENOUGH_HOURS = 6;

/** 熬夜后的轻量负面状态存续时长；不闭门、不锁出门/打工/串门/旅行。 */
export const SLEEP_DEPRIVED_HOURS = 14;
/** 熬夜窗（当地时间 00:00–05:59）掷骰命中「累垮闭门静养」的概率。 */
export const STAY_UP_SICK_PROB_NIGHT = 0.20;
/** 其余时段掷骰命中「累垮闭门静养」的概率。 */
export const STAY_UP_SICK_PROB_DAY = 0.10;
/** 已带未过期 `sleep_deprived` 再次满足掷骰条件时的升级概率。 */
export const STAY_UP_SICK_PROB_ESCALATE = 0.50;
/** 掷骰持久化冷却：4 小时内绝不重复掷骰。 */
export const EXHAUST_ROLL_COOLDOWN_MS = 4 * 3_600_000;

/** 低于这个数就该被注意到了。**不自动扣血、不自动生病** —— 只是阈值事件。 */
export const LOW = 30;
/** 低于这个数就算「已经很缺了」。也是**饿醒**的阈值 —— 饿到这个份上，睡着也会醒。 */
export const CRITICAL = 15;
/** 单次推进最多按多少小时算。见文件头「离线的那段时间怎么办」。 */
export const MAX_CATCHUP_HOURS = 7 * 24;
/** 触发离线补睡（跨过至少一夜或整天）时，其余四条需求的离线保底地板（不低于离线前原值）。 */
export const OFFLINE_VITAL_FLOOR = 30;
/** 白天长时段离线（无睡眠记录且离开至少 N 小时）时，五维统一保底地板的时长门槛。 */
export const OFFLINE_DAY_FLOOR_MIN_HOURS = 4;

/** 纯果腹类进食动作：饱腹 >= 98 时直接拦下，避免饱了还硬吃。 */
const PURE_EAT_GUARD_ACTS = new Set(['eat', 'instant', 'supper']);
/** 进食期间饱腹一旦回满 100 且已推进 >= 5 分钟（且开吃前非满饱），自动提前收尾（feast 为大餐席面，不提前收尾）。 */
const AUTO_FINISH_EAT_ACTS = new Set(['eat', 'instant', 'supper', 'cook', 'eat_dish']);
/** 日常生活琐事对应的主需求维度：对应维度 >= 80 时中途打断不挂扫兴负面情绪。 */
const DAILY_CHORE_VITAL_TARGETS: Record<string, VitalKey[]> = {
  eat: ['food'],
  feast: ['food'],
  instant: ['food'],
  cook: ['food'],
  supper: ['food'],
  tea: ['food'],
  eat_dish: ['food'],
  wash: ['clean'],
  tidy: ['clean'],
  sleep: ['energy'],
  nap: ['energy'],
  rest: ['energy'],
  chat: ['social'],
  sunbathe: ['fun'],
  pond: ['fun'],
};

/**
 * 「夜里」从几点算到几点（本地时间）。
 *
 * 23 点到次日 7 点：正常人这个时段在睡，而**她离线的时候只能按这个假**。
 */
export const NIGHT_FROM_HOUR = 23;
export const NIGHT_TO_HOUR = 7;

/**
 * 一段离线要盖住夜里多少小时，才算「她睡过了」。
 *
 * 4 小时不是拍的：小于这个数她只是躺了一下，按睡过算就是把白天折旧也一起抹掉。
 * 反过来，晚上 11 点关、凌晨 1 点开（只盖 2 小时）不该补 —— 那是他回来得晚。
 */
export const NIGHT_SLEEP_MIN_HOURS = 4;

/**
 * 这段离线里，有几小时落在「夜里」。
 *
 * ## 为什么按夜算，不按满 24 小时算（2026-11-20 Mr.Q）
 *
 * 原来补睡的条件是 `floor(awakeHours / 24) > 0` —— **工作日一个晚上永远够不着**：
 * 17 点关机、次日 9 点开机只有 16 小时，于是那一整夜按「她醒着」结算。
 * 按公式跑一遍是 `100 − 4.6 × 15.7 ≈ 26.4`，面板上写着 28（差的 1.6 点 = 关机钟点的出入）——
 * 也就是说她的精力在上班族的日子里**只降不升**，一夜掉 72 点。
 *
 * 现在改成数「跨过了几夜」：一夜盖住至少 `NIGHT_SLEEP_MIN_HOURS` 小时就算睡过。
 * 只用来决定「补不补精力」，**不伪造睡眠时长、不挂「睡了一觉」那条**——
 * 她真睡了的话 `asleepFrom/asleepUntil` 那条路已经结算过，这里是没被结算的那段。
 *
 * ## 光数夜不够：得把「她真睡过的那一段」挖掉（2026-11-20 当天回补）
 *
 * 第一版只数整段 `[fromMs, to]` 里的夜，于是**显式睡眠段被数了两遍**：
 * 那一觉在 `advance()` 里已经结算过精力，这里又因为「这一夜盖满了」再补一次。
 * 实测三组反例全部击穿（`test/offline-night.test.mjs` 钉住）：
 *
 * | 场景 | 实际 | 应该是 |
 * |---|---|---|
 * | 23:00 睡下、01:00 饿醒、硬熬到 09:00 | 精力 85 | 饿醒后一路掉 |
 * | 23:00–07:00 睡满 8h，白天醒着 15h | 精力 100 | 约 31 |
 * | 23:00–01:30 短睡，熬到 15:00 | 精力 85 | 一路掉 |
 *
 * 三条的共性：**她已经醒了**，之后是清醒的代价。补睡把「饿醒」「没睡够」这两个惩罚全抹平了。
 *
 * 所以两个参数：
 * - `skip` —— 已结算的显式睡眠段，从夜里扣掉，不再算「她睡过」；
 * - `fullNightOnly` —— 有睡眠记录时**只认整夜**（23:00–07:00 全 8 小时覆盖）。
 *   反例 1 挖完还剩 01:00–09:00 盖住 6 小时，按 4 小时门槛照样会补，那不是「睡过」，
 *   是「醒着熬到了天亮」。
 *
 * 没有睡眠记录时保持 4 小时容差 —— 17:30 关机、08:30 开机只盖 7.5 小时，
 * 不能因为缺那半小时就当她没睡。
 *
 * 逐小时数而不是按区间切：跨天、跨多天、时钟跳变都只是同一个循环，
 * 不用为「起点在夜里、终点在白天」再写一套分支。中国没有夏令时，逐小时不会有空洞。
 */
export interface FestivalRuntimeState {
  fishSurplus?: {
    dateKey: string;
    dishName: string;
    quality: OutputQualityId;
    expiresAtMs: number;
  } | null;
  stayUpRecovery?: {
    /** 对应春节正日 YYYY-MM-DD（防同年重复写入）。 */
    springDateKey: string;
    /** 睡眠回精乘子，固定 1.25。 */
    mult: number;
    /** 24h 自动失效时间戳（ms）。 */
    expiresAtMs: number;
  } | null;
  /** 已推送过的节日氛围去重键，形如 "2027-02-05:chuxi"，滚动最多保留 32 条。 */
  notifiedKeys?: string[];
  /** 已签发过次日守岁补睡乘子的春节正日（YYYY-MM-DD），防止过期后同年重复签发，滚动最多保留 8 条。 */
  stayUpGrantedDates?: string[];
  /** 已完成围炉年夜饭/拜年情绪加成的本地日期列表，滚动最多保留 16 条。 */
  reunionDoneDates?: string[];
}

function normFestivalState(raw: unknown, nowMs: number): FestivalRuntimeState | undefined {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return undefined;
  const o = raw as Record<string, unknown>;
  const out: FestivalRuntimeState = {};
  const granted = new Set<string>(
    Array.isArray(o.stayUpGrantedDates)
      ? o.stayUpGrantedDates.filter((d): d is string => typeof d === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(d))
      : [],
  );
  const fsRaw = o.fishSurplus;
  if (fsRaw && typeof fsRaw === 'object' && !Array.isArray(fsRaw)) {
    const f = fsRaw as Record<string, unknown>;
    const dateKey = typeof f.dateKey === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(f.dateKey) ? f.dateKey : '';
    const dishName = typeof f.dishName === 'string' && f.dishName.trim() ? f.dishName.trim().slice(0, 60) : '';
    const expiresAtMs = Number(f.expiresAtMs);
    const quality = isOutputQualityId(f.quality) ? f.quality : 'common';
    if (dateKey && dishName && Number.isFinite(expiresAtMs) && expiresAtMs > nowMs) {
      out.fishSurplus = { dateKey, dishName, quality, expiresAtMs };
    }
  }
  const srRaw = o.stayUpRecovery;
  if (srRaw && typeof srRaw === 'object' && !Array.isArray(srRaw)) {
    const r = srRaw as Record<string, unknown>;
    const springDateKey = typeof r.springDateKey === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(r.springDateKey) ? r.springDateKey : '';
    const mult = Number(r.mult);
    const expiresAtMs = Number(r.expiresAtMs);
    if (springDateKey) granted.add(springDateKey);
    if (springDateKey && Number.isFinite(mult) && Number.isFinite(expiresAtMs) && expiresAtMs > nowMs) {
      out.stayUpRecovery = { springDateKey, mult: Math.min(1.5, Math.max(1, mult)), expiresAtMs };
    }
  }
  if (granted.size) out.stayUpGrantedDates = [...granted].slice(-8);
  if (Array.isArray(o.notifiedKeys)) {
    const keys = o.notifiedKeys.filter((k): k is string => typeof k === 'string' && k.length > 0 && k.length <= 64);
    if (keys.length) {
      const uniq = [...new Set(keys)];
      const sticky = uniq.filter((k) => k.startsWith('city_echo:'));
      const rolling = uniq.filter((k) => !k.startsWith('city_echo:')).slice(-32);
      out.notifiedKeys = [...sticky, ...rolling];
    }
  }
  if (Array.isArray(o.reunionDoneDates)) {
    const days = o.reunionDoneDates.filter((d): d is string => typeof d === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(d));
    if (days.length) out.reunionDoneDates = [...new Set(days)].slice(-16);
  }
  return Object.keys(out).length ? out : undefined;
}

export function offlineNightHours(
  fromMs: number,
  toMs: number,
  opts: { skip?: { from: number; to: number }; fullNightOnly?: boolean; tzOffsetMin?: number; skipChuxiStayUp?: boolean } = {},
): number {
  if (!(toMs > fromMs)) return 0;
  /* 整夜 = 23→7 的全部小时。有睡眠记录时按这个门槛，少一分钟都不算。 */
  const need = opts.fullNightOnly
    ? NIGHT_TO_HOUR + 24 - NIGHT_FROM_HOUR
    : NIGHT_SLEEP_MIN_HOURS;
  /*
   * 她的「夜」要按**她所在地**的钟算，不是主人的钟（2026-12-05）。
   *
   * 旧实现直接 `new Date(start).getHours()`，读的是这台电脑的时区。
   * 她在伦敦（比北京慢 8h）时，北京 23:00 是她当地的下午三点 ——
   * 补睡窗口整体错位八小时，于是「她那一夜到底睡过没有」判错。
   * `tzOffsetMin` = 她当地相对本机的分钟偏移；为 0 时与原行为逐位一致。
   */
  const shift = (Number(opts.tzOffsetMin) || 0) * 60_000;
  const perNight = new Map<string, number>();
  const firstSlot = Math.floor(fromMs / 3_600_000);
  const lastSlot = Math.floor(toMs / 3_600_000);
  for (let slot = firstSlot; slot <= lastSlot; slot++) {
    const start = slot * 3_600_000;
    const end = start + 3_600_000;
    const shifted = new Date(start + shift);
    const h = shifted.getHours();
    if (!(h >= NIGHT_FROM_HOUR || h < NIGHT_TO_HOUR)) continue;
    if (opts.skipChuxiStayUp && isChuxiStayUpWindow(localDateKey(shifted), h).active) continue;
    let overlap = Math.min(toMs, end) - Math.max(fromMs, start);
    /*
     * 挖掉已经结算过的显式睡眠。
     *
     * 用逐小时相减而不是先切区间：睡眠段可能跨好几个小时、也可能只盖住某一小时的一部分，
     * 相减一次就把「这一小时里她真正醒着的那部分」留下了。
     */
    if (opts.skip) {
      const cut = Math.min(end, opts.skip.to) - Math.max(start, opts.skip.from);
      if (cut > 0) overlap -= cut;
    }
    if (!(overlap > 0)) continue;
    /* 归到「同一夜」：23 点之后算今天这一夜，0–6 点算昨天那一夜。 */
    const key = localDateKey(h >= NIGHT_FROM_HOUR ? shifted : new Date(start + shift - 24 * 3_600_000));
    perNight.set(key, (perNight.get(key) ?? 0) + overlap / 3_600_000);
  }
  let total = 0;
  for (const hrs of perNight.values()) if (hrs >= need) total += hrs;
  return total;
}

/**
 * 离线自理（2026-12-05 Mr.Q 选「方案 3」）。
 *
 * 她关机 / 主人上班这段时间，只要同时满足：
 *   ① 离开至少 4 小时（短于这个不算一餐）
 *   ② 跨过**她当地**的 12:00 或 18:00
 *   ③ 那一刻她醒着（不在显式睡眠段里）
 *   ④ 按衰减估到那时会饿（< 55），且手上有钱（≥ 一顿 15 元）
 * 就自己吃一顿：扣真钱、饱腹 +30、写进记忆。
 *
 * **不是凭空补**：钱真扣，消费计入 `money.spent`，与她在线时自己上馆子等价。
 * 恢复量取 `ACTS.eat` 的同一组数（15 元 / +30），两边口径不许跑偏。
 */
function settleOfflineSelfMeals(
  state: LifeState,
  opts: {
    fromMs: number;
    toMs: number;
    tzOffsetMin: number;
    beforeFood: number;
    /** 衰减之后、尚未 clamp 的饱腹值；饭补加在它上面才不会被 0 起点放大。 */
    rawFoodAfterDecay: number;
    sleepSeg: { from: number; to: number } | null;
    /** 主人这次真的离开了多久（毫秒）。不够 4 小时不算一顿。 */
    awayMs: number;
  },
): { count: number; paid: number } {
  const { fromMs, toMs, tzOffsetMin, beforeFood, rawFoodAfterDecay, sleepSeg, awayMs } = opts;
  if (!(Number(awayMs) >= 4 * 3_600_000)) return { count: 0, paid: 0 };
  if (!((toMs - fromMs) / 3_600_000 >= 4)) return { count: 0, paid: 0 };
  const MEAL_PRICE = 15;
  const MEAL_FOOD = 30;
  const shift = (Number(tzOffsetMin) || 0) * 60_000;
  let count = 0;
  let paid = 0;
  for (let slot = Math.ceil(fromMs / 3_600_000); slot <= Math.floor(toMs / 3_600_000); slot++) {
    const atMs = Math.max(fromMs, slot * 3_600_000);
    const h = new Date(atMs + shift).getHours();
    if (h !== 12 && h !== 18) continue;
    if (sleepSeg && atMs >= sleepSeg.from && atMs < sleepSeg.to) continue;
    /*
     * 估到那一刻的饱腹：离线前的值按 3.6/h 线性掉，再把这期间已经吃过的补回来。
     * **按绝对时间算**，不要用「上一轮循环」做游标 —— 游标在非饭点也前进，
     * 衰减就只算了一小时（首版实测 64 小时只掉 3.6，白白多吃/少吃）。
     */
    const estFood = beforeFood - DECAY_PER_HOUR.food * ((atMs - fromMs) / 3_600_000) + MEAL_FOOD * count;
    if (estFood >= 55) continue;
    /* 离线吃饭是日常开销：先花零花钱，不够再动自有（单 17 / 项 2）。 */
    const mealDeb = debitWallet(state, { amount: MEAL_PRICE, scope: 'basic_living' });
    if (!mealDeb.ok) break;
    count += 1;
    paid += MEAL_PRICE;
  }
  if (count > 0) {
    state.vitals.food = clamp100(rawFoodAfterDecay + MEAL_FOOD * count);
    remember(state, `离开的这段时间自己在当地吃了 ${count} 顿（共 ${paid} 元），没饿着。`, new Date(toMs));
  }
  return { count, paid };
}

/**
 * 读一次书涨多少见识（2026-11-17 Mr.Q；0.13.0 时是 4）。
 *
 * 4 是「只增不减」时的数。加了衰减之后必须往上抬 —— 否则「读一天 +4、放四天掉 4.8」
 * 等于白读，读书变成一件**连维持都做不到**的事，那就没人会去读。
 *
 * 6 的账：每小时掉 0.05（一天 1.2），读一次抵消五天。
 * 一天读一次净 +4.8，八天够一张 40 的证；放着不读，一个月退 36。
 */
export const KNOWLEDGE_PER_STUDY = 6;

/**
 * 见识每小时掉多少（2026-11-17 Mr.Q：「书你不看不学的话还是见识会降」）。
 *
 * **0.05 是有意压小的。** 见识不是饱腹 —— 一顿不吃就饿，一天不读书忘不掉多少。
 * 但也不能太小：太小等于「读过一次就永久有效」，那这条需求就没落地。
 *
 * 0.05 × 24 = 1.2/天：三天不读退 3.6（有感觉），一个月退 36（够让「考完证就荒废」有代价），
 * 而一天读一次净赚 4.8（读书仍然是划算的）。**三个数同时成立，这个值才站得住。**
 *
 * 不按住处减免（`HOME_TIER_RELIEF` 只管五条）：好房子挡得住潮气，挡不住脑子生锈。
 */
export const KNOWLEDGE_DECAY_PER_HOUR = 0.05;

/** 见识封顶。到顶之后再读只补娱乐，不再涨 —— 读成专家就没意思了。 */
export const KNOWLEDGE_MAX = 100;

/** 体质参数（0–100）：长期不动极其缓慢微降（保底 5 不清零）；高体质加快睡眠精力恢复。 */
export const FITNESS_INITIAL = 25;
export const FITNESS_MIN = 5;
export const FITNESS_MAX = 100;
export const FITNESS_DECAY_PER_HOUR = 0.02;
export const WORKOUT_COOLDOWN_HOURS = 4;
export const WORKOUT_COOLDOWN_MS = WORKOUT_COOLDOWN_HOURS * 3_600_000;
export const TRAVEL_FIT_CONFIG: Record<'walk' | 'bike', { label: string; perHour: number; cap: number }> = {
  walk: { label: '徒步赶路锻炼中', perHour: 0.35, cap: 3 },
  bike: { label: '骑行赶路锻炼中', perHour: 0.25, cap: 2.5 },
};

/** 按体质算睡眠/小憩精力恢复倍率：基准体质(25)及以下为 1.00，练满(100)为 1.30。 */
export function fitnessEnergyRegenMult(fitness: number): number {
  const f = Math.max(0, Math.min(FITNESS_MAX, Number.isFinite(fitness) ? fitness : FITNESS_INITIAL));
  if (f <= FITNESS_INITIAL) return 1;
  return 1 + ((f - FITNESS_INITIAL) / (FITNESS_MAX - FITNESS_INITIAL)) * 0.3;
}

/** 酒店档位对应日常四条（除精力外）的衰减减免；豪华档娱乐与社交稳住不掉。 */
export const HOTEL_TIER_RELIEF: Record<'budget' | 'comfort' | 'view' | 'luxury', number> = {
  budget: 1,
  comfort: 0.9,
  view: 0.8,
  luxury: 0.65,
};

/** 旅途交通方式对醒着精力/饱腹衰减的倍率（相对于在家静态衰减）。 */
export const TRAVEL_MODE_DECAY_MULT: Record<string, { energy: number; food: number }> = {
  walk: { energy: 2.2, food: 1.35 },
  bike: { energy: 1.7, food: 1.2 },
  motorcycle: { energy: 1.4, food: 1.05 },
  scooter: { energy: 1.15, food: 1 },
  car: { energy: 1, food: 1 },
  bus: { energy: 0.85, food: 1 },
  train: { energy: 0.8, food: 1 },
  ship: { energy: 0.8, food: 1 },
  plane: { energy: 0.85, food: 1 },
};

/** 体力类工作 id：干满收工涨体质。 */
export const PHYSICAL_JOB_IDS = new Set([
  'porter', 'waiter', 'delivery', 'flyer',
  'kitchen', 'renovation', 'errand', 'stall',
  'caregiver', 'electrician',
  'greenhouse_helper', 'garden_trimmer', 'landscape_chief', 'pottery_master',
]);

export interface AdvanceExt {
  phase?: '' | 'home' | 'staying' | 'traveling';
  inTrip?: boolean;
  /** 单 22：原始 phase 硬隔离——仅 !installed / clockStale / phase==='home' 时为 true；缺省按旧 phase 推算。 */
  strictHome?: boolean;
  hotelTier?: '' | 'budget' | 'comfort' | 'view' | 'luxury';
  modeId?: string;
  transportMode?: JourneyTransportMode | null;
  seatId?: string;
  seat?: string;
  journeyCity?: string;
  /** 当前常驻/驻留结算城市（仅 home / staying 有值，traveling 时留空防泄漏目的地限定活）。 */
  currentCity?: string;
  cityArchetype?: CityArchetype;
  seasonTag?: SeasonTag;
  weatherCode?: WeatherCode;
  /** 当前天气天象（小雨视同给菜地浇水）；缺省由离线节气天气兜底。 */
  weatherSky?: WeatherSky;
  badWeather?: boolean;
  gradeRoll?: number;
  qualityRoll?: number;
  dreamRoll?: number;
  /** 熬夜掷骰的可测 RNG（默认 Math.random；测试注入固定值即可确定性验证概率分流）。 */
  rnd?: () => number;
  streetMods?: StreetMods;
  /** 当前所在城市全局 Buff（Hub v1 传入，默认空）。 */
  townBuffs?: Record<string, number>;
  /** 可选：合并后的职业列表（含已启用创意工坊包职业）。 */
  extraJobs?: readonly JobDef[];
  /** 可选：合并后的家具列表（含已启用创意工坊包家具）。 */
  extraFurniture?: readonly HomeDecorItemDef[];
  /**
   * 她当地相对本机的分钟偏移（外面城市 +8、伦敦 −480 这种）。
   * 决定「她那一夜是几点到几点」。留空 = 按本机时区，与旧行为一致。
   */
  tzOffsetMin?: number;
  /**
   * 这次推进对应「主人真的离开了多久」（毫秒；由 tick 用上次巡检到现在算）。
   *
   * 只有它成立时，离线自理（她自己到饭点吃饭）才会发生 ——
   * 正常的世界推进里她会自己调 `life_act` 吃，不该被自动喂。
   */
  awayMs?: number;
  /** 单 37：Journey 只读睡眠视图（相位 + travelSleepSlice + 当前房型），与 broadcastLife 共用仲裁。 */
  journeySleep?: {
    phase?: string;
    travelSleepSlice?: TravelSleepSlice | null;
    roomTypeId?: string | null;
  };
  /** 到点发薪先释放租约，保留本次推进覆盖的学院工作段。 */
  careerWork?: ReturnType<typeof careerWorkWindow>;
  /** 单 39 终修 P1-4：二期 DLC 开关显式传入；关闭态冻结爱好衰减，不写入未开 DLC 存档。 */
  dlcCompanionEnabled?: boolean;
}

/** 必须静养、禁止外出折腾的病症 id（感冒 / 出工过劳 / 熬夜累垮）。 */
export const SICK_REST_IDS = new Set<Condition['id']>(['cold', 'overwork', 'exhausted']);

/** 根据是否处于旅行/外地状态生成贴合场景的静养行动提示，避免外地住店时穿帮说「不能出家门」。 */
export function sickRestAdvice(inTrip?: boolean): string {
  return inTrip
    ? '哪儿也别去，就在酒店歇着（可去附近诊所看病 see_doctor 或原地休息）。'
    : '不能出家门，可以去社区诊所看病（see_doctor）或在家照料菜园动植物。';
}

function isTripConditionText(text: string): boolean {
  return /酒店|旅途|外地|哪儿也别去/.test(text);
}

/** 在旅居/在途场景下与回家后之间双向校准静养措辞，避免跨场景转换后穿帮。 */
export function formatSickTextForScene(text: string, inTrip?: boolean): string {
  const s = String(text || '');
  if (inTrip) {
    return s
      .replace(/不能出家门[^。]*。?/g, sickRestAdvice(true))
      .replace(/社区诊所/g, '附近诊所')
      .replace(/或在家照料菜园动植物[。]?/g, '。');
  }
  return s
    .replace(/哪儿也别去，就在酒店歇着[^。]*。?/g, sickRestAdvice(false))
    .replace(/附近诊所/g, '社区诊所');
}

/** 计算两个 `YYYY-MM-DD` 本地日历日相差天数（不受夏令时 23h/25h 影响）。 */
export function diffCalendarDays(fromDayKey: string, toDayKey: string): number {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(fromDayKey) || !/^\d{4}-\d{2}-\d{2}$/.test(toDayKey)) return 0;
  const a = Date.parse(`${fromDayKey}T00:00:00Z`);
  const b = Date.parse(`${toDayKey}T00:00:00Z`);
  if (!Number.isFinite(a) || !Number.isFinite(b) || b <= a) return 0;
  return Math.round((b - a) / 86_400_000);
}

/** 闭门生病静养期间允许在家里做（含特许看病 `see_doctor`）的活动；其余外出娱乐/逛街一律拦下。 */
export const SICK_HOME_ALLOWED_ACTS = new Set([
  'wake', 'cancel', 'sleep', 'nap', 'rest', 'instant', 'cook', 'wash', 'tidy', 'chat', 'study', 'play', 'miniature', 'see_doctor',
]);

export type CareItemId = 'medicine' | 'soup' | 'towel';

export interface CareItemDef {
  id: CareItemId;
  label: string;
  hoursCut: number;
  energyGain: number;
  foodGain: number;
  cleanGain: number;
  funGain: number;
  memoryText: string;
  note: string;
}

export const CARE_ITEMS: readonly CareItemDef[] = [
  {
    id: 'medicine',
    label: '买药送来',
    hoursCut: 18,
    energyGain: 12,
    foodGain: 4,
    cleanGain: 4,
    funGain: 12,
    memoryText: '对方买了退烧感冒药和温水送过来，药劲上来浑身松快了不少。',
    note: '缩短病程 18 小时 · 精力+12 · 心情+12',
  },
  {
    id: 'soup',
    label: '熬热姜枣粥',
    hoursCut: 12,
    energyGain: 10,
    foodGain: 28,
    cleanGain: 2,
    funGain: 16,
    memoryText: '对方蹲在灶台旁慢慢熬了锅热乎乎的红糖姜枣粥端到床边。',
    note: '缩短病程 12 小时 · 饱腹+28 · 心情+16',
  },
  {
    id: 'towel',
    label: '温毛巾陪歇着',
    hoursCut: 10,
    energyGain: 18,
    foodGain: 2,
    cleanGain: 18,
    funGain: 14,
    memoryText: '对方拧了热毛巾敷额头又倒温水陪在床边照看，安心睡了一会儿。',
    note: '缩短病程 10 小时 · 精力+18 · 清爽+18 · 心情+14',
  },
];

export function activeSickCondition(state: LifeState, now: Date): Condition | null {
  const nowMs = now.getTime();
  return state.conditions.find((c) => SICK_REST_IDS.has(c.id) && Date.parse(c.until) > nowMs) ?? null;
}

export function isHouseboundSick(state: LifeState, now: Date): Condition | null {
  return activeSickCondition(state, now);
}

/** 若正处于感冒/过劳/累垮静养期，返回拒绝对话；未生病返回 null。 */
export function sickRefusal(state: LifeState, now: Date, what: string, inTrip?: boolean): string | null {
  const sick = isHouseboundSick(state, now);
  if (!sick) return null;
  const nowMs = now.getTime();
  const hoursLeft = Math.max(1, Math.ceil((Date.parse(sick.until) - nowMs) / 3_600_000));
  const activeConds = state.conditions
    .filter((c) => Date.parse(c.until) > nowMs)
    .map((c) => c.text)
    .join('；');
  const tripScene = Boolean(inTrip || isTripConditionText(activeConds || sick.text));
  const displayConds = formatSickTextForScene(activeConds || sick.text, tripScene);
  if (tripScene) {
    return `你这会儿正在生病静养（${displayConds}，还剩约 ${hoursLeft} 小时），哪儿也别去「${what}」—— 就在酒店歇着（sleep/nap/rest）或去附近诊所看病（see_doctor）。`;
  }
  return `你这会儿正在生病静养（${displayConds}，还剩约 ${hoursLeft} 小时），出不了家门「${what}」——最多只能在家歇着或照料自家菜园动植物。`;
}

export function normWorkOutputs(raw: unknown): WorkOutputItem[] {
  if (!Array.isArray(raw)) return [];
  const out: WorkOutputItem[] = [];
  for (const x of raw) {
    if (!x || typeof x !== 'object') continue;
    const o = x as Partial<WorkOutputItem>;
    const jobId = String(o.jobId ?? '').trim();
    const name = String(o.name ?? '').trim();
    const quality: OutputQualityId = (o.quality === 'good' || o.quality === 'fine' || o.quality === 'exquisite')
      ? o.quality
      : 'common';
    if (!jobId || !name) continue;
    const meta = OUTPUT_QUALITY_META[quality];
    const blueprint = restoreBlueprint(o.blueprint, quality, false);
    if ((o.blueprint || jobId.startsWith('bp:')) && (!blueprint || !jobId.startsWith('bp:') || o.quality !== quality
      || o.count !== 1 || blueprint.design.name !== name)) continue;
    const consumeRaw = o.consumeEffect && typeof o.consumeEffect === 'object' && !Array.isArray(o.consumeEffect)
      ? (o.consumeEffect as Record<string, unknown>) : null;
    let consumeEffect: WorkOutputItem['consumeEffect'];
    if (consumeRaw && (consumeRaw.kind === 'drink' || consumeRaw.kind === 'snack')) {
      const ce: NonNullable<WorkOutputItem['consumeEffect']> = { kind: consumeRaw.kind };
      for (const k of ['foodGain', 'funGain', 'energyBoost', 'moodCozy', 'moodFatigue', 'moodGloom'] as const) {
        const v = Number(consumeRaw[k]);
        if (Number.isFinite(v)) ce[k] = v;
      }
      if (typeof consumeRaw.portable === 'boolean') ce.portable = consumeRaw.portable;
      consumeEffect = ce;
    }
    const snap = normalizeShopRecipeSnapshot(o.shopDrinkSnapshot);
    const source = o.source === 'shop' || o.source === 'stall' || o.source === 'market' || o.source === 'craft' ? o.source : undefined;
    out.push({
      id: typeof o.id === 'string' && o.id ? o.id : `wo-${out.length + 1}`,
      jobId,
      jobName: typeof o.jobName === 'string' && o.jobName ? o.jobName : jobId,
      domain: (typeof o.domain === 'string' && o.domain in SKILL_DOMAIN_LABEL ? o.domain : 'craft') as SkillDomain,
      name,
      quality,
      qualityLabel: typeof o.qualityLabel === 'string' && o.qualityLabel ? o.qualityLabel : meta.label,
      value: Math.max(1, Math.round(Number(o.value) || 10)),
      count: Math.max(1, Math.round(Number(o.count) || 1)),
      createdAt: typeof o.createdAt === 'string' ? o.createdAt : '',
      ...(o.lockedInCabinet === true ? { lockedInCabinet: true } : {}),
      ...(o.nonResellable === true || o.orderId ? { nonResellable: true } : {}),
      ...(typeof o.makerName === 'string' ? { makerName: o.makerName } : {}),
      ...(typeof o.orderId === 'string' ? { orderId: o.orderId } : {}),
      ...(o.usedReceipt === true ? { usedReceipt: true } : {}),
      ...(o.archived === true ? { archived: true } : {}),
      ...(o.customRecipe === true ? { customRecipe: true } : {}),
      ...(snap && snap.kind === 'drink' ? { shopDrinkSnapshot: snap } : {}),
      ...(consumeEffect ? { consumeEffect } : {}),
      ...(source ? { source } : {}),
      ...(blueprint ? { blueprint, nonResellable: true, customRecipe: true } : {}),
      ...(typeof o.owner === 'string' && o.owner ? { owner: o.owner.slice(0, 160) } : {}),
    });
  }
  return out;
}

export function addWorkOutput(
  list: WorkOutputItem[],
  item: Omit<WorkOutputItem, 'id' | 'count'> & { count?: number },
): WorkOutputItem {
  const qty = Math.max(1, Math.round(Number(item.count) || 1));
  const key = workOutputStackKey({ ...item, archived: false });
  const hit = list.find((x) => !x.archived && !x.lockedInCabinet && workOutputStackKey(x) === key);
  if (hit) {
    hit.count += qty;
    hit.value = Math.max(hit.value, item.value);
    hit.createdAt = item.createdAt;
    return hit;
  }
  const created: WorkOutputItem = {
    id: uniqueWorkOutputId(list, `wo-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`),
    ...item,
    count: qty,
  };
  list.push(created);
  return created;
}

export function normSickCare(raw: unknown): { dayKey: string; count: number; history: SickCareRecord[] } {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return { dayKey: '', count: 0, history: [] };
  const o = raw as { dayKey?: unknown; count?: unknown; history?: unknown };
  const history = Array.isArray(o.history)
    ? o.history
      .filter((x): x is SickCareRecord => Boolean(x && typeof x === 'object' && typeof (x as any).kind === 'string'))
      .slice(-20)
    : [];
  return {
    dayKey: typeof o.dayKey === 'string' ? o.dayKey : '',
    count: Math.max(0, Math.round(Number(o.count) || 0)),
    history,
  };
}

/** 街道对本城日常五维（及体质退化）衰减的乘数：+10% 增益 -> 衰减率 ×0.90；-10% 减益 -> 衰减率 ×1.10。 */
export function streetDecayFactor(mods: StreetMods | undefined, key: VitalKey | 'fit'): number {
  const pct = Number(mods?.[key] ?? 0);
  if (!Number.isFinite(pct) || pct === 0) return 1;
  return Math.max(0.5, Math.min(1.5, 1 - pct / 100));
}

/** 街道对本城正向收益（五维恢复 / 睡眠回精 / 读书见识 / 出工收入）的乘数：+10% -> ×1.10；-10% -> ×0.90。 */
export function streetGainFactor(mods: StreetMods | undefined, key: keyof StreetMods): number {
  const pct = Number(mods?.[key] ?? 0);
  if (!Number.isFinite(pct) || pct === 0) return 1;
  return Math.max(0.5, Math.min(1.5, 1 + pct / 100));
}

/** 她的行为表。除了 wake / cancel，每件事都要花一段真实时间，按分钟慢慢生效。 */
export interface ActKind {
  id: string;
  /** 中文名，给她说话用。 */
  label: string;
  /** 耗时（分钟）。0 表示瞬时控制指令（wake / cancel）。 */
  minutes: number;
  /** 预计总花费（元）。免费为 0。 */
  cost: number;
  /** 累计总收益（兼容参考），实际结算按 `perMin` 每分钟流逝。 */
  gain: Partial<Vitals>;
  /** 每分钟五维净变化率（在活动期间替代醒着时的日常衰减）。 */
  perMin: Partial<Record<VitalKey, number>>;
  /** 做完一整个动作共涨多少见识（按分钟分摊）。 */
  know?: number;
  /** 做完一整个动作涨多少体质。 */
  fit?: number;
  /** 做完一整个动作涨多少手作熟练度。 */
  craft?: number;
  /** 做完可能产生的情绪。 */
  mood?: { text: string; kind: 'good' | 'bad'; hours: number };
  /** 轻量场景、穿搭与手边物品提示（供日记素材与跨扩展生图联动）。 */
  scene?: string;
  outfitHint?: string;
  props?: string;
}

const r2 = (n: number) => Math.round(n * 1000) / 1000;
const mkAct = (
  id: string,
  label: string,
  minutes: number,
  cost: number,
  gain: Partial<Vitals>,
  opts: {
    perMin?: Partial<Record<VitalKey, number>>;
    know?: number;
    fit?: number;
    craft?: number;
    mood?: { text: string; kind: 'good' | 'bad'; hours: number };
    scene?: string;
    outfitHint?: string;
    props?: string;
  } = {},
): ActKind => {
  const perMin: Partial<Record<VitalKey, number>> = opts.perMin ? { ...opts.perMin } : {};
  if (!opts.perMin && minutes > 0) {
    for (const [k, v] of Object.entries(gain)) {
      perMin[k as VitalKey] = r2(Number(v) / minutes);
    }
  }
  return { id, label, minutes, cost, gain, perMin, know: opts.know, fit: opts.fit, craft: opts.craft, mood: opts.mood, scene: opts.scene, outfitHint: opts.outfitHint, props: opts.props };
};

export const ACTS: Record<string, ActKind> = {
  // ---- 饮食类 ----
  feast: mkAct('feast', '吃顿好的', 60, 40, { food: 50, fun: 7, social: 2 }, {
    mood: { text: '吃得舒服，心里也顺', kind: 'good', hours: 3 },
    scene: '街巷小馆子', outfitHint: '日常便装', props: '热菜和米饭',
  }),
  eat: mkAct('eat', '吃一顿', 40, 15, { food: 30 }, {
    scene: '家里或巷口饭店', outfitHint: '日常便装', props: '家常菜',
  }),
  instant: mkAct('instant', '随便吃点', 15, 0, { food: 15 }, {
    mood: { text: '凑合一口，心里有点不是滋味', kind: 'bad', hours: 2 },
    scene: '家里餐桌', outfitHint: '居家服', props: '速食饼干或泡面',
  }),
  cook: mkAct('cook', '买菜自己做', 55, 10, { food: 36, fun: 8, energy: -4, clean: -2 }, {
    mood: { text: '自己开火煮了一顿热乎的', kind: 'good', hours: 3 },
    scene: '自家厨房', outfitHint: '居家服系围裙', props: '青菜豆腐和锅铲',
  }),
  tea: mkAct('tea', '喝下午茶', 45, 28, { food: 16, fun: 16, social: 7 }, {
    mood: { text: '甜口配茶，下午慢了下来', kind: 'good', hours: 3 },
    scene: '临水茶室', outfitHint: '浅色针织衫', props: '热茶和小点心',
  }),
  supper: mkAct('supper', '吃夜宵热汤面', 30, 18, { food: 24, fun: 6, clean: -2 }, {
    mood: { text: '夜里一碗热汤面，胃里暖和了', kind: 'good', hours: 2 },
    scene: '夜宵摊', outfitHint: '外套加长裤', props: '热汤面',
  }),

  // ---- 休息与洗护类 ----
  sleep: mkAct('sleep', '睡觉', 8 * 60, 0, {}, {
    perMin: { energy: 10 / 60, food: -3.6 / 60, clean: -1 / 60, fun: 0, social: 0 },
    scene: '卧室床铺', outfitHint: '睡衣',
  }),
  nap: mkAct('nap', '午睡小憩', 60, 0, { energy: 18, food: -3.6, clean: -1 }, {
    mood: { text: '眯了一小会儿，脑子轻快了些', kind: 'good', hours: 2 },
    scene: '家里沙发或床边', outfitHint: '居家服', props: '薄毯',
  }),
  rest: mkAct('rest', '坐着歇会儿', 20, 0, { energy: 5, food: -1.2, clean: -0.9, fun: -0.9, social: -0.6 }, {
    scene: '椅边或路边长椅', outfitHint: '当前穿着',
  }),
  wash: mkAct('wash', '洗澡', 30, 0, { clean: 55, energy: 6 }, {
    mood: { text: '身上清爽了', kind: 'good', hours: 3 },
    scene: '家里浴室', outfitHint: '浴袍或宽松睡衣',
  }),
  spa: mkAct('spa', '做 SPA 泡汤', 60, 120, { energy: 27, clean: 45, fun: 21, social: 3 }, {
    mood: { text: '泡完浑身松透了，贵是贵但真值', kind: 'good', hours: 4 },
    scene: '养生汤屋', outfitHint: '宽松浴服', props: '热毛巾与香薰',
  }),
  sunbathe: mkAct('sunbathe', '河边晒太阳', 40, 0, { energy: 6, fun: 14, food: -2 }, {
    mood: { text: '晒得暖洋洋的，什么都不想管', kind: 'good', hours: 3 },
    scene: '滨河木栈道', outfitHint: '休闲外套',
  }),
  tidy: mkAct('tidy', '收拾屋子', 45, 0, { clean: 27, energy: -7, fun: -2 }, {
    fit: 0.5,
    mood: { text: '屋里整整齐齐，看着顺眼', kind: 'good', hours: 3 },
    scene: '家里客厅与书桌', outfitHint: '居家服', props: '抹布与收纳篮',
  }),

  // ---- 社交与逛街类 ----
  meet: mkAct('meet', '跟人说说话', 45, 30, { social: 31, fun: 9, energy: -5 }, {
    mood: { text: '有人说话，心里踏实', kind: 'good', hours: 5 },
    scene: '茶馆、街角小店或路边坐坐', outfitHint: '日常便装', props: '热饮',
  }),
  chat: mkAct('chat', '跟人闲聊几句', 20, 0, { social: 18, fun: 5, energy: -2 }, {
    mood: { text: '跟人扯了几句闲话，没那么闷了', kind: 'good', hours: 3 },
    scene: '手边随时（店里、路边或手机上）', outfitHint: '当前穿着', props: '热茶或手机',
  }),
  mall: mkAct('mall', '找朋友逛商场', 90, 81, { social: 29, fun: 34, energy: -9, clean: -4 }, {
    mood: { text: '逛了一圈热热闹闹的，脚有点酸但很开心', kind: 'good', hours: 4 },
    scene: '城里商场', outfitHint: '出门逛街装', props: '购物袋和奶茶',
  }),
  cafe: mkAct('cafe', '去咖啡馆坐坐', 60, 30, { social: 15, fun: 18, food: 9, energy: 3 }, {
    mood: { text: '咖啡香配闲聊，待得很舒服', kind: 'good', hours: 3 },
    scene: '街角咖啡馆', outfitHint: '休闲毛衣或风衣', props: '手冲咖啡和书',
  }),
  karaoke: mkAct('karaoke', '和朋友去唱歌', 120, 66, { social: 42, fun: 48, energy: -17, clean: -10, food: -7 }, {
    mood: { text: '唱爽了，嗓子有点哑但心情极好', kind: 'good', hours: 4 },
    scene: 'KTV 包厢', outfitHint: '轻松外出装', props: '麦克风与果盘',
  }),
  picnic: mkAct('picnic', '河边野餐', 90, 36, { food: 36, fun: 27, social: 20, clean: -5 }, {
    mood: { text: '吹着风在草地上吃东西，特别自在', kind: 'good', hours: 4 },
    scene: '河边草坪', outfitHint: '轻便春装', props: '野餐垫与点心盒',
  }),
  market: mkAct('market', '逛早市集市', 45, 0, { fun: 14, social: 8, clean: -4, energy: -4 }, {
    mood: { text: '集市上烟火气很足，逛着挺有意思', kind: 'good', hours: 3 },
    scene: '南滨河路早市', outfitHint: '日常便装', props: '帆布袋',
  }),
  drink: mkAct('drink', '喝两口小酒', 60, 28, { fun: 27, social: 9, energy: -9 }, {
    mood: { text: '微醺，脑子轻了一点', kind: 'good', hours: 2 },
    scene: '巷口小酒馆', outfitHint: '深色外套', props: '小酒杯',
  }),

  // ---- 娱乐、运动与提升类 ----
  study: mkAct('study', '看会儿书', 60, 0, { fun: 20, energy: -3 }, {
    know: KNOWLEDGE_PER_STUDY,
    mood: { text: '看进去一段，脑子亮了一下', kind: 'good', hours: 3 },
    scene: '家里书桌旁', outfitHint: '舒适居家服', props: '书本与笔记本',
  }),
  play: mkAct('play', '找点乐子', 60, 22, { fun: 39, energy: -6 }, {
    mood: { text: '玩得挺高兴', kind: 'good', hours: 3 },
    scene: '家里沙发或电玩角', outfitHint: '居家便装', props: '手柄或桌游',
  }),
  movie: mkAct('movie', '看场电影', 120, 36, { fun: 54, social: 6, energy: -6 }, {
    mood: { text: '看了一部好片子，还在回味', kind: 'good', hours: 4 },
    scene: '城里电影院', outfitHint: '出门便装', props: '电影票与爆米花',
  }),
  museum: mkAct('museum', '逛展览美术馆', 90, 18, { fun: 25, energy: -7 }, {
    know: 3,
    mood: { text: '看了不少新奇东西，长了见识', kind: 'good', hours: 4 },
    scene: '美术馆展厅', outfitHint: '文艺外套', props: '展览导览单',
  }),
  paint: mkAct('paint', '写生画画', 90, 0, { fun: 34, energy: -5, clean: -4 }, {
    know: 2,
    mood: { text: '画完一张，心里静了下来', kind: 'good', hours: 3 },
    scene: '白塔山长椅', outfitHint: '耐脏帆布围裙与便装', props: '画板与水彩笔',
  }),
  workout: mkAct('workout', '跑步锻炼', 45, 0, { fun: 16, energy: -10, clean: -11, food: -5 }, {
    fit: 3,
    mood: { text: '出了一身汗，整个人通透了', kind: 'good', hours: 3 },
    scene: '滨河跑道', outfitHint: '运动速干装与跑鞋', props: '毛巾与水壶',
  }),
  pond: mkAct('pond', '滨河散步看黄河', 40, 0, { fun: 14, social: 4, energy: -2 }, {
    fit: 0.5,
    mood: { text: '风吹过河面，看着水车和水波挺解压', kind: 'good', hours: 3 },
    scene: '南滨河路水边', outfitHint: '休闲外套', props: '一点面包碎',
  }),
  swim: mkAct('swim', '去游泳', 60, 35, { fun: 28, clean: 20, energy: -9 }, {
    fit: 2.5,
    mood: { text: '在水里畅快游了几个来回，浑身轻快透亮', kind: 'good', hours: 3 },
    scene: '城里恒温泳馆', outfitHint: '泳装与泳镜', props: '泳镜与浴巾',
  }),
  live_show: mkAct('live_show', '看现场演出', 120, 88, { fun: 58, social: 22, energy: -8 }, {
    mood: { text: '现场灯光和台上的气氛太顶了，看完还在回味', kind: 'good', hours: 4 },
    scene: '城里小剧场或 Livehouse', outfitHint: '亮眼出门便装', props: '演出票根与荧光手环',
  }),
  craft_shop: mkAct('craft_shop', '做手作工坊', 90, 55, { fun: 38, social: 10, energy: -6, clean: -2 }, {
    know: 2,
    craft: 1.5,
    mood: { text: '亲手做好一件小摆件带回来，心里满满当当的', kind: 'good', hours: 4 },
    scene: '街巷陶艺或簇绒手作坊', outfitHint: '休闲便装系手作围裙', props: '簇绒布架或陶土转盘',
  }),
  glamping: mkAct('glamping', '城郊精致露营', 120, 95, { food: 40, fun: 45, social: 28, energy: -5 }, {
    mood: { text: '天幕下烤着菌菇鲜蔬配热茶，山风吹着整个人都松下来了', kind: 'good', hours: 4 },
    scene: '城郊山脚或黄河滩露营营地', outfitHint: '户外休闲外套与宽松长裤', props: '天幕、折叠椅、炭炉烤菌菇鲜蔬与热茶壶',
  }),
  miniature: mkAct('miniature', '拼微缩模型', 75, 25, { fun: 32, energy: -3 }, {
    know: 1,
    craft: 1,
    mood: { text: '台灯下把一小间微缩屋子拼出模样，心里安静又踏实', kind: 'good', hours: 4 },
    scene: '家里书桌台灯下', outfitHint: '舒适居家服', props: '木质微缩书店零件、镊子与暖光台灯',
  }),

  // ---- 医疗就医 ----
  see_doctor: mkAct('see_doctor', '去社区诊所看病开药', 45, 45, { energy: 8, clean: 4 }, {
    mood: { text: '看了医生拿了药，心里踏实了不少', kind: 'good', hours: 4 },
    scene: '社区小诊所', outfitHint: '戴口罩的外套', props: '感冒药包与温水杯',
  }),

  // ---- 控制指令（0 分钟） ----
  wake: mkAct('wake', '起来', 0, 0, {}),
  cancel: mkAct('cancel', '停下来', 0, 0, {}),
};

/** 城市→菜系映射（常见城市别名；去「市」后匹配），用于 feast/eat 无 cityTag 时的第二档选菜。 */
const CITY_CUISINE_MAP: Record<string, CuisineId> = {
  成都: 'sichuan', 重庆: 'sichuan',
  长沙: 'hunan',
  广州: 'cantonese', 深圳: 'cantonese',
  福州: 'fujian', 厦门: 'fujian',
  南京: 'huaiyang', 苏州: 'huaiyang', 杭州: 'huaiyang', 扬州: 'huaiyang',
  青岛: 'shandong', 济南: 'shandong',
  东京: 'japanese', 大阪: 'japanese', 京都: 'japanese', 札幌: 'japanese', 福冈: 'japanese',
  金泽: 'japanese', 广岛: 'japanese', 名古屋: 'japanese', 仙台: 'japanese', 奈良: 'japanese',
  首尔: 'korean', 釜山: 'korean',
  巴黎: 'french',
  罗马: 'italian', 米兰: 'italian',
  曼谷: 'southeast_asian', 新加坡: 'southeast_asian',
};

/** 通用家常/招牌热菜池排除的甜品/凉果/甜饮类菜谱 id。 */
const MEAL_GENERIC_EXCLUDED = new Set([
  'chilled_melon_plate', 'strawberry_cream_cake', 'honey_stewed_pear',
  'loquat_kumquat_brew', 'persimmon_osmanthus_tart', 'blueberry_goat_pancake',
  'boiled_water_caltrop', 'fresh_soy_milk',
]);

/** 清洗动态菜名/道具文本：只接受字符串，去换行/控制字符，按字（code point）限长；非字符串视为脏字段丢弃。 */
function cleanDynamicDishText(raw: unknown, maxChars: number): string {
  if (typeof raw !== 'string') return '';
  const s = raw.replace(/[\u0000-\u001f\u007f]+/g, ' ').replace(/\s+/g, ' ').trim();
  if (!s) return '';
  return Array.from(s).slice(0, maxChars).join('').trim();
}

/**
 * 按动作与城市/显式参数解析具体菜名。
 * feast/eat：显式 dish 优先；否则按 当前城 cityTag 菜谱 → 城市菜系映射 DLC_CUISINE_RECIPES → 通用热菜池 依次抽取。
 * 其它动作沿用 ACTS[kind].props。
 */
export function resolveMealDish(
  kind: string,
  cityName?: string,
  requestedDish?: string,
  rng: () => number = Math.random,
): string | undefined {
  if (kind !== 'feast' && kind !== 'eat') return ACTS[kind]?.props;
  const explicit = cleanDynamicDishText(requestedDish, 24);
  if (explicit) return explicit;
  const city = String(cityName ?? '').trim().replace(/(?:特别行政区|自治州|地区|盟|市|省|区|县)$/u, '').trim();
  const tiers = kind === 'feast' ? new Set(['chef', 'feast']) : new Set(['simple', 'chef']);
  const pick = <T>(pool: readonly T[]): T | undefined => {
    if (!pool.length) return undefined;
    const r = Number(rng());
    const i = Number.isFinite(r) ? Math.min(pool.length - 1, Math.max(0, Math.floor(r * pool.length))) : 0;
    return pool[i];
  };
  if (city) {
    const tagged = RECIPES.filter((r) => r.cityTag === city && tiers.has(r.tier));
    const hit = pick(tagged);
    if (hit) return hit.name;
    const cuisine = CITY_CUISINE_MAP[city];
    if (cuisine) {
      const mapped = DLC_CUISINE_RECIPES.filter((r) => r.cuisineId === cuisine && tiers.has(r.tier));
      const hit2 = pick(mapped) ?? pick(DLC_CUISINE_RECIPES.filter((r) => r.cuisineId === cuisine));
      if (hit2) return hit2.name;
    }
  }
  const generic = RECIPES.filter((r) => !r.cityTag && !MEAL_GENERIC_EXCLUDED.has(r.id) && tiers.has(r.tier));
  const hit3 = pick(generic) ?? pick(RECIPES.filter((r) => !r.cityTag && !MEAL_GENERIC_EXCLUDED.has(r.id)));
  return hit3?.name ?? '招牌热菜';
}

/* ------------------------------------------------------------------ */
/* 默认状态                                                            */
/* ------------------------------------------------------------------ */

export function freshState(now: Date = new Date()): LifeState {
  return {
    version: STATE_VERSION,
    updatedAt: now.toISOString(),
    /*
     * 一开始不是满分。满分意味着「她什么都不缺」，那她第一次开口就没有理由。
     * 80 是「过得好好的，但快该吃下一顿了」。
     */
    vitals: { food: 80, energy: 80, clean: 80, fun: 75, social: 75 },
    moodlets: [],
    conditions: [],
    habits: [],
    watches: [],
    wants: [],
    pending: [],
    pledges: [],
    tellable: [],
    presence: [],
    gifts: [],
    streak: { act: '', count: 0 },
    echoedWants: [],
    street: '',
    /*
     * 她一开始住城中村、租的。**不是随机分的。**
     *
     * 随机分一档的话，有人开局就在别墅区，「攒钱搬到更好的地方」这条线
     * 从一开始就是断的。从最便宜那档起步，那四格才是一条路。
     */
    home: {
      tenure: 'rent',
      tier: 'urban-village',
      street: '',
      monthly: HOME_TIER_COST['urban-village'],
      since: now.toISOString(),
    },
    /* 新档从零工的价起步 —— 老存档里的 120 由 `normJob` 兜着，不动。 */
    job: { what: '', id: '', daily: 90, certs: [], lastAt: '', days: 0 },
    /*
     * 启动的钱。
     *
     * 3000 大约是**城中村两个月的总开销**：够她把日子过起来，不够她躺平。
     * 给多了「挣钱」不要紧，给少了第一周就得靠「将就吃一口」活着。
     */
    money: { cash: 3000, ownCash: 3000, allowanceCash: 0, walletVersion: 2, earned: 0, spent: 0, giftedTotal: 0, since: now.toISOString() },
    /*
     * 初始目标。
     *
     * **这个数不是拍的，是新小区的押金**（2600 × 2）。原来写 20000 ——
     * 那是个空数，攒到了也搬不了（搬家要的是押金，不是总资产），
     * 于是「目标」变成一个永远不会触发任何事的进度条。
     * 目标必须对应一个真能做的动作，否则它只是安慰。
     */
    goals: [{
      id: 'g-home-new',
      what: `攒够 ${HOME_TIER_COST.new * MOVING_DEPOSIT_MONTHS}，搬到新小区`,
      need: HOME_TIER_COST.new * MOVING_DEPOSIT_MONTHS,
      since: now.toISOString(),
    }],
    suppressAutoHomeGoal: false,
    nagged: {},
    spendApplied: [],
    deferred: [],
    deferredCritical: [],
    deferredBottomed: [],
    pendingNotices: [],
    knowledge: 0,
    fitness: FITNESS_INITIAL,
    certLast: {},
    asleepFrom: '',
    asleepUntil: '',
    sleepSessionId: '',
    earlyWakeSessionId: null,
    lastSleepWake: null,
    appliedSleepRecoverySessionIds: [],
    sleepSegments: {},
    lastSleepSegment: null,
    validSleepSegments: [],
    sleepRecoveryApplied: null,
    homeNightDecayRelief: 0,
    activity: null,
    skills: {},
    trained: {},
    gear: [],
    shift: null,
    freshVegUntil: '',
    lastJoinedTownAt: '',
    hubTownId: '',
    hubTownName: '',
    workshopTownId: '',
    customBlueprints: [],
    hubJoinedKey: '',
    farm: freshFarm(),
    ranch: freshRanch(),
    farmHelper: freshFarmHelper(),
    pantry: [],
    recentHarvests: [],
    cookedDishes: [],
    stallRecords: [],
    stallBooth: { tier: 'free', expiresAt: '' },
    settledDeals: [],
    loans: [],
    giftCash: freshGiftCash(now),
    workOutputs: [],
    sickCare: { dayKey: '', count: 0, history: [] },
    certVerifiedAt: {},
    certWarnedCycle: {},
    clinicLastDay: '',
    visitLog: { date: '', count: 0, lastAt: '' },
    pendingHubVisits: [],
    pendingStallPosts: [],
    pendingAdPosts: [],
    consignmentStalls: [],
    adBoardPushLog: { day: '', count: 0, couponKeys: [] },
    hubVisitsPendingClaim: [],
    hubVisitsClaimedIds: [],
    // 三态：undefined=未探测（默认首探一次），true=已部署，false=旧服无此路由。
    workoutLastAt: '',
    drinkEnergyLastAt: '',
    drinkEnergyActivityKey: '',
    equipUsage: {},
    equipPendingMaintain: [],
    specialties: [],
    specialtyCollected: [],
    noticeBoard: [],
    stallBuybackSettled: [],
    certExpiredPendingRenew: {},
    tripSouvenirAllowanceUsed: {},
    pendingPayments: {},
    pendingPaymentTerminals: {},
    processedRefundKeys: [],
    processedChargeKeys: [],
    pendingCashLedger: [],
    usageReceiptRecordedKeys: [],
    pendingUsageReports: [],
    pendingReceiptRecords: {},
    busyLease: null,
    dlcCompanion: defaultDlcCompanionState(),
    knowledgeSystem: normKnowledgeSystem(undefined, 0, {}, now.getTime()),
    moodFacets: defaultMoodFacets(),
    mood: computeTotalMood(defaultMoodFacets()),
    rhythmPrefs: { mode: 'off' },
    homeDecor: freshHomeDecor(),
    jobCycleProgress: {},
    jobCycleLastAwarded: {},
    activeItemBuffs: [],
    activeMealBuff: null,
    modData: {},
    rentLastDay: localDateKey(now),
    completedActivities: [],
    schedule: emptySchedule(),
  };
}

/* ------------------------------------------------------------------ */
/* 读写：原子写，坏文件不许把她清零                                      */
/* ------------------------------------------------------------------ */

const clamp100 = (n: number): number => Math.max(0, Math.min(100, n));

/**
 * 本地日期 `YYYY-MM-DD`。
 *
 * **不能用 `toISOString().slice(0,10)`** —— 那是 UTC 日期。用户在 GMT+8，
 * 凌晨 0 点到 8 点之间，UTC 还停在前一天，于是「今天已经出过工了」会判错：
 * 他凌晨出工一次，早上再出工一次，两笔都算同一天，第二笔被拒。
 * 2026-11-15 自查时抓到，`applyWork` 原来就写着那个错法。
 */
export function localDateKey(d: Date): string {
  const p = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
}

// 3.17.1 只白名单化 whale，保留独立 modData 名称空间。和钱包共用一次原子替换，
// 旧端仍看见 pending 并阻止另单预扣，但不会剥去待补账的归属后自行刷盘。
const WAGE_BOOK = 'life.verified-wages.v2';
function bankSave(s: LifeState): LifeState {
  const w = s.whale;
  if (!w) return s;
  const cash = s.pendingCashLedger?.filter(r => r.bankOwner);
  const vouchers = w.pendingLedger?.filter(r => r.bankOwner);
  const pending = w.pending ?? w.otherPending?.[0];
  if (!w.wages?.length && !w.wageNotice && !w.changedQuotes?.length && !pending && !cash?.length && !vouchers?.length) return s;
  const book = { wages: w.wages, wageNotice: w.wageNotice, changedQuotes: w.changedQuotes, pending, other: w.otherPending?.filter(p => p !== pending),
    pendingLedger: vouchers, cash };
  // 升级时读到的旧 UUID 原单不带新键前缀。旧端认识空键锁，原键留在独立记录中。
  const guard = pending?.body.direction === 'to_whale' && !pending.key.startsWith('wage2-')
    ? { ...pending, key: '' } : pending;
  return { ...s, modData: { ...s.modData, [WAGE_BOOK]: book },
    pendingCashLedger: s.pendingCashLedger?.filter(r => !r.bankOwner),
    whale: { ...w, pending: guard, otherPending: undefined, pendingLedger: w.pendingLedger?.filter(r => !r.bankOwner) } };
}

function restoreBank(s: LifeState) {
  const raw = s.modData?.[WAGE_BOOK];
  if (!raw || typeof raw !== 'object' || !s.modData) return s;
  delete s.modData[WAGE_BOOK];
  const book = normWhale(raw);
  if (!book) return s;
  const w = s.whale ??= {};
  if (book.wages?.length) w.wages = book.wages;
  if (book.changedQuotes?.length) w.changedQuotes = book.changedQuotes;
  if (book.wageNotice) w.wageNotice = book.wageNotice;
  const locked = w.pending;
  if (book.pending?.body.direction === 'to_whale' && !locked) w.pending = book.pending;
  if (book.pending && locked && !locked.key && locked.owner === book.pending.owner
    && locked.path === book.pending.path && JSON.stringify(locked.body) === JSON.stringify(book.pending.body)) {
    w.pending = book.pending;
  }
  const extra = raw as { other?: unknown; cash?: unknown };
  if (Array.isArray(extra.other)) for (const item of extra.other) {
    const p = normWhale({ pending: item })?.pending;
    if (p && p.owner !== w.pending?.owner && !w.otherPending?.some(r => r.owner === p.owner)) (w.otherPending ??= []).push(p);
  }
  for (const row of book.pendingLedger ?? []) if (row.bankOwner && !w.pendingLedger?.some(r => r.id === row.id)) {
    (w.pendingLedger ??= []).push(row);
  }
  if (Array.isArray(extra.cash)) for (const item of extra.cash) {
    const row = normLedgerRecordV2(item);
    if (row?.bankOwner && row.source === 'life_whale_exchange' && !s.pendingCashLedger?.some(r => r.id === row.id)) {
      (s.pendingCashLedger ??= []).push(row);
    }
  }
  return s;
}

export class StateStore {
  readonly file: string;

  constructor(dataDir: string) {
    this.file = join(dataDir, 'life-state.json');
  }

  /**
   * 读。
   *
   * **坏文件不抛、也不清空** —— 它先试 `life-state.json.bak`，再退全新状态。
   * 理由：她的日子是**不可再生**的（过去的事没法重演），
   * 一个写坏的文件不该让她从此凭空消失。宁可退回几天前那份，也不要从零。
   */
  load(now: Date = new Date()): { state: LifeState; recovered: 'ok' | 'bak' | 'fresh' } {
    for (const [path, tag] of [
      [this.file, 'ok'] as const,
      [`${this.file}.bak`, 'bak'] as const,
    ]) {
      try {
        const raw = readFileSync(path, 'utf8');
        const parsed = JSON.parse(raw) as Partial<LifeState>;
        if (parsed && typeof parsed === 'object' && parsed.vitals) {
          // 3.17.1 保留 modData，但会把 pendingHost 截成 4 并按最近场次猜退。
          const receipts = parsed.modData?.official_life_party_v2 as Partial<PartyRuntimeState> | undefined;
          if (receipts?.pendingHost || receipts?.pendingJoin || receipts?.otherHosts) {
            const { pendingHost, pendingJoin, otherHosts, ...rest } = receipts;
            const p = parsed.partyState;
            parsed.partyState = { ...p, pendingHost, pendingJoin: pendingJoin ?? p?.pendingJoin,
              otherHosts: [...(Array.isArray(otherHosts) ? otherHosts : []), p?.pendingHost] } as PartyRuntimeState;
            if (Object.keys(rest).length) parsed.modData!.official_life_party_v2 = rest;
            else delete parsed.modData!.official_life_party_v2;
          }
          return { state: restoreBank(normalize(parsed, now)), recovered: tag };
        }
      } catch {
        /* 下一个 */
      }
    }
    return { state: freshState(now), recovered: 'fresh' };
  }

  /**
   * 写。先写 `.tmp` 再 rename —— rename 在同一分区上是原子的，
   * 所以任何时刻磁盘上都是一个**完整**的文件，不会留半个 JSON。
   *
   * 上一版那份留成 `.bak`：写坏的那种事故里，它比「从零开始」值钱得多。
   */
  save(state: LifeState): void {
    mkdirSync(dirname(this.file), { recursive: true });
    const tmp = `${this.file}.tmp`;
    // 预扣和原请求同一次原子保存；旧版既不会猜退，也不会在正常重存时丢掉凭据。
    const p = state.partyState;
    let snapshot = state;
    if (p?.pendingHost || p?.pendingJoin) {
      const keep = state.modData?.official_life_party_v2 as object | undefined;
      snapshot = { ...state, partyState: { ...p, pendingHost: null, otherHosts: undefined, pendingJoin: undefined },
        modData: { ...state.modData, official_life_party_v2: {
          ...keep, pendingHost: p.pendingHost, otherHosts: p.otherHosts, pendingJoin: p.pendingJoin,
        } } };
    }
    writeFileSync(tmp, JSON.stringify(bankSave(snapshot), null, 2), 'utf8');
    try {
      /* 上一份先留成 .bak。第一次写没有旧文件，忽略即可。 */
      renameSync(this.file, `${this.file}.bak`);
    } catch {
      /* 没有旧文件 */
    }
    renameSync(tmp, this.file);
  }
}

/**
 * 归一化情绪胶囊列表：过滤缺字段脏数据，并按「语义 source」与「同文案+正负性」合并重复项，
 * 保留过期时间最晚的那一条（清理老存档里因旅行随机 id 攒出来的重复好饭胶囊）。
 */
function dedupeMoodlets(raw: readonly unknown[]): Moodlet[] {
  const out: Moodlet[] = [];
  for (const item of raw) {
    const m = item as Partial<Moodlet> | null;
    if (!m || typeof m.id !== 'string' || typeof m.expiresAt !== 'string') continue;
    const kind: 'good' | 'bad' = m.kind === 'bad' ? 'bad' : 'good';
    const text = typeof m.text === 'string' ? m.text : '';
    const source = typeof m.source === 'string' ? m.source : '';
    const normalized: Moodlet = { id: m.id, source, text, kind, expiresAt: m.expiresAt };
    const isLegacyRandomJourney = source.startsWith('journey:sp-');
    const dupIdx = out.findIndex((prev) => (
      (text.trim() !== '' && prev.text === text && prev.kind === kind)
      || (!isLegacyRandomJourney && source !== '' && prev.source === source)
    ));
    if (dupIdx < 0) {
      out.push(normalized);
      continue;
    }
    const prevExp = Date.parse(out[dupIdx].expiresAt);
    const curExp = Date.parse(normalized.expiresAt);
    const curValid = Number.isFinite(curExp);
    const prevValid = Number.isFinite(prevExp);
    if ((curValid && !prevValid) || (curValid && prevValid && curExp >= prevExp) || (!curValid && !prevValid)) {
      out.splice(dupIdx, 1);
      out.push(normalized);
    }
  }
  return out;
}

/**
 * 把读进来的东西补齐、夹到合法范围。
 *
 * **必须做**：文件可能是上一版写的（少几个字段），也可能被手工改过。
 * 少一个字段就让 `.food` 变 undefined，后面的算术全变 NaN，而她会在提示词里
 * 看到「饱腹 NaN」——那比少一个字段难查得多。
 */
export function normalize(s: Partial<LifeState>, now: Date): LifeState {
  const base = freshState(now);
  const v = (s.vitals ?? {}) as Partial<Vitals>;
  const home = normHome(s.home, now);
  /*
   * 目标兜底（2026-11-17 修）。
   *
   * 实测：她的存档里 `goals` 是空数组，于是 `{{life.goal}}` 空着、
   * 提示词里「手上想攒到的」那一行什么都没有 —— **攒钱这件事在她的世界里不存在**，
   * 也就没有任何理由去出工（现存记录：出工 0 天、进项 0 元）。
   *
   * 空就按当前住处指向上一档重新立一条。已经有目标的不动；
   * 已经住到别墅区的也不再立（没得搬了，立了就是个永远做不完的条）。
   */
  const rawGoals = arr<Goal>(s.goals).filter((g) => g && typeof g.id === 'string');
  const nagged: Record<string, string> = (s.nagged && typeof s.nagged === 'object' && !Array.isArray(s.nagged))
    ? { ...(s.nagged as Record<string, string>) }
    : {};
  const suppressAutoHomeGoal = s.suppressAutoHomeGoal === true;
  /*
   * 住房目标只能指向「**当前档位的上一档或更高**」。指向当前或更低档、以及已达成的一律剔掉；
   * 历史裸 `g-home` 改走 resolveHomeGoalTier，低档留下的升级为 `g-home-<tier>`。
   */
  const hereIdx = TIER_ORDER.indexOf(home.tier);
  const todayKey = localDateKey(now);
  const hadHomeGoal = rawGoals.some((g) => resolveHomeGoalTier(g) !== null);
  const goals: Goal[] = [];
  for (const g of rawGoals) {
    const targetTier = resolveHomeGoalTier(g);
    if (targetTier === null) {
      goals.push(g);
      continue;
    }
    const idx = TIER_ORDER.indexOf(targetTier);
    if (idx <= hereIdx || g.done === true) {
      delete nagged['goal:' + g.id];
      continue;
    }
    if (g.id === 'g-home') {
      const oldKey = 'goal:g-home';
      const stamp = nagged[oldKey];
      delete nagged[oldKey];
      const nextId = `g-home-${targetTier}`;
      if (stamp === todayKey) nagged['goal:' + nextId] = stamp;
      goals.push({ ...g, id: nextId });
    } else {
      goals.push(g);
    }
  }
  /*
   * 剔掉之后**必须补回来**：她可能还挂着别的愿望（买台相机之类），
   * 那就轮不到 `goals.length === 0` 那条兜底 —— 住房目标会静默消失，
   * 攒房钱这件事又没了由头。这正是这条 bug 的第二个坑。
   */
  const stillHasHomeGoal = goals.some((g) => resolveHomeGoalTier(g) !== null);
  const refillHome = hadHomeGoal && !stillHasHomeGoal;
  /* 老档残留的住房目标提醒键：没有对应存活目标的 `goal:g-home*` 一并清掉。 */
  const survivingGoalIds = new Set(goals.map((g) => g.id));
  for (const key of Object.keys(nagged)) {
    if (key === 'goal:g-home') {
      delete nagged[key];
    } else if (key.startsWith('goal:g-home-') && !survivingGoalIds.has(key.slice('goal:'.length))) {
      delete nagged[key];
    }
  }
  const money = normMoney(s.money, now);
  const fallbackGoal = (): Goal[] => {
    let target = nextHomeTier(home.tier);
    /*
     * 兜底目标不能一立下来就「已经攒够了」（例如开局 3000 元时立老小区 2400），
     * 否则刚上线目标就显示「钱够了」，失去攒钱动力。若当前现金已够下一档，顺延一档。
     */
    /* 换家押金只看自有资金，绝不能让零花钱把低档跳过去（单 17）。 */
    reconcileExternalCashMutation(money);
    while (target && (money.ownCash ?? money.cash) >= HOME_TIER_COST[target] * MOVING_DEPOSIT_MONTHS) {
      const higher = nextHomeTier(target);
      if (!higher) break;
      target = higher;
    }
    if (!target) return [];
    const need = HOME_TIER_COST[target] * MOVING_DEPOSIT_MONTHS;
    return [{
      id: `g-home-${target}`,
      what: `攒够 ${need}，搬到${HOME_TIER_LABEL[target]}`,
      need,
      since: now.toISOString(),
    }];
  };
  const knowledge = Number.isFinite(Number(s.knowledge)) ? clamp100(Number(s.knowledge)) : 0;
  const skills = normSkillMap(s.skills);
  const gear = arr<unknown>(s.gear).filter((x): x is string => typeof x === 'string' && x.length > 0);
  const homeDecor = normHomeDecor(s.homeDecor, gear);
  const sharedLease = normSharedLeaseState(s.sharedLease);
  const moodFacets = normMoodFacets(s.moodFacets);
  /* 老档缺 mood 时留 NaN，等 normalize 末尾的老档迁移跑完再统一重算（避免过早错算）。 */
  const mood = Number.isFinite(Number(s.mood)) ? clamp100(Number(s.mood)) : NaN;
  const certExpiredPendingRenew: Record<string, { expiredAt: string; fee: number }> = {};
  if (s.certExpiredPendingRenew && typeof s.certExpiredPendingRenew === 'object' && !Array.isArray(s.certExpiredPendingRenew)) {
    for (const [k, v] of Object.entries(s.certExpiredPendingRenew as Record<string, unknown>)) {
      const o = v as { expiredAt?: unknown; fee?: unknown } | null;
      if (k && o && typeof o === 'object' && typeof o.expiredAt === 'string') {
        certExpiredPendingRenew[k] = {
          expiredAt: o.expiredAt,
          fee: Math.max(0, Math.round(Number(o.fee) || 0)),
        };
      }
    }
  }
  const tripSouvenirAllowanceUsed: Record<string, number> = {};
  if (s.tripSouvenirAllowanceUsed && typeof s.tripSouvenirAllowanceUsed === 'object' && !Array.isArray(s.tripSouvenirAllowanceUsed)) {
    for (const [k, v] of Object.entries(s.tripSouvenirAllowanceUsed as Record<string, unknown>)) {
      const n = Number(v);
      if (k && Number.isFinite(n) && n >= 0) tripSouvenirAllowanceUsed[k] = round2(n);
    }
  }
  const pendingPayments: Record<string, PendingPaymentRecord> = {};
  if (s.pendingPayments && typeof s.pendingPayments === 'object' && !Array.isArray(s.pendingPayments)) {
    for (const [k, v] of Object.entries(s.pendingPayments as Record<string, unknown>)) {
      const o = v as Partial<PendingPaymentRecord> | null;
      if (!k || !o || typeof o !== 'object' || Array.isArray(o)) continue;
      const scopeRaw = typeof o.scope === 'string' && o.scope
        ? o.scope
        : (o.kind === 'travel_souvenir_small' ? 'travel_souvenir_small' : o.kind === 'travel_shopping' ? 'own_only' : 'basic_living');
      const ownPaid = Math.max(0, round2(Number(o.ownPaid) || 0));
      const allowancePaid = Math.max(0, round2(Number(o.allowancePaid) || 0));
      const ownRefunded = Math.max(0, round2(Number(o.ownRefunded) || 0));
      const allowanceRefunded = Math.max(0, round2(Number(o.allowanceRefunded) || 0));
      const totalRefunded = o.totalRefunded !== undefined && Number.isFinite(Number(o.totalRefunded))
        ? Math.max(0, round2(Number(o.totalRefunded)))
        : round2(Math.min(ownPaid, ownRefunded) + Math.min(allowancePaid, allowanceRefunded));
      const refundKeys: string[] = [];
      if (Array.isArray(o.refundKeys)) {
        for (const rk of o.refundKeys) {
          if (typeof rk !== 'string') continue;
          const sKey = rk.trim();
          if (sKey && !refundKeys.includes(sKey)) refundKeys.push(sKey);
        }
      }
      const nightShares: Record<string, { ownPaid: number; allowancePaid: number; ownRefunded: number; allowanceRefunded: number }> = {};
      if (o.nightShares && typeof o.nightShares === 'object' && !Array.isArray(o.nightShares)) {
        for (const [dk, sv] of Object.entries(o.nightShares as Record<string, unknown>)) {
          if (!dk || !sv || typeof sv !== 'object' || Array.isArray(sv)) continue;
          const sh = sv as Record<string, unknown>;
          nightShares[dk] = {
            ownPaid: Math.max(0, round2(Number(sh.ownPaid) || 0)),
            allowancePaid: Math.max(0, round2(Number(sh.allowancePaid) || 0)),
            ownRefunded: Math.max(0, round2(Number(sh.ownRefunded) || 0)),
            allowanceRefunded: Math.max(0, round2(Number(sh.allowanceRefunded) || 0)),
          };
        }
      }
      pendingPayments[k] = {
        id: typeof o.id === 'string' && o.id ? o.id : k,
        /* 单 41：完全缺失 kind 不得默默补成 travel_basic，保留缺失供来源校验暂停核账。 */
        kind: typeof o.kind === 'string' && o.kind.trim() ? o.kind.trim() : '',
        scope: scopeRaw as PendingPaymentRecord['scope'],
        ownPaid,
        allowancePaid,
        ownRefunded,
        allowanceRefunded,
        totalRefunded,
        refundKeys,
        ...(Object.keys(nightShares).length ? { nightShares } : {}),
        ...(typeof o.compKey === 'string' && o.compKey ? { compKey: o.compKey } : {}),
        ...(typeof o.tripId === 'string' && o.tripId ? { tripId: o.tripId } : {}),
        ...(typeof o.unitPrice === 'number' && Number.isFinite(o.unitPrice) ? { unitPrice: round2(o.unitPrice) } : {}),
        ...(typeof o.souvenirAllowanceUsed === 'number' && Number.isFinite(o.souvenirAllowanceUsed)
          ? { souvenirAllowanceUsed: round2(o.souvenirAllowanceUsed) }
          : {}),
        ...(typeof o.source === 'string' && o.source.trim() ? { source: o.source.trim().slice(0, 40) } : {}),
        ...(typeof o.atMs === 'number' && Number.isFinite(o.atMs) ? { atMs: Math.max(0, Math.round(o.atMs)) } : {}),
      };
    }
  }
  const normKeyList = (raw: unknown): string[] => {
    if (!Array.isArray(raw)) return [];
    const out: string[] = [];
    for (const x of raw) {
      if (typeof x !== 'string') continue;
      const v = x.trim();
      if (v && !out.includes(v)) out.push(v);
    }
    return out;
  };
  const retiredSpecialtyIds = specialtyConflicts(arr<SpecialtyBagItem>(s.specialties), normKeyList(s.retiredSpecialtyIds));
  const processedRefundKeys = normKeyList((s as Partial<LifeState>).processedRefundKeys);
  const processedChargeKeys = normKeyList((s as Partial<LifeState>).processedChargeKeys);
  const pendingCashLedger = (() => {
    const raw = (s as Partial<LifeState>).pendingCashLedger;
    if (!Array.isArray(raw)) return [];
    const seen = new Set<string>();
    const out: LedgerRecordV2[] = [];
    for (const item of raw) {
      const rec = normLedgerRecordV2(item);
      if (!rec || seen.has(rec.id)) continue;
      seen.add(rec.id);
      out.push(rec);
    }
    return out;
  })();
  const usageReceiptRecordedKeys = normKeyList((s as Partial<LifeState>).usageReceiptRecordedKeys).slice(-500);
  const pendingUsageReports = (() => {
    const raw = (s as Partial<LifeState>).pendingUsageReports;
    if (!Array.isArray(raw)) return [];
    const seen = new Set<string>();
    const out: PendingUsageReport[] = [];
    for (const x of raw) {
      if (!x || typeof x !== 'object') continue;
      const o = x as Partial<PendingUsageReport>;
      if (typeof o.dedupKey !== 'string' || !o.dedupKey.trim()) continue;
      if (o.source !== 'shop' && o.source !== 'stall') continue;
      if (typeof o.orderId !== 'string' || !o.orderId.trim()) continue;
      if (seen.has(o.dedupKey)) continue;
      seen.add(o.dedupKey);
      out.push({
        dedupKey: o.dedupKey.trim(),
        owner: typeof o.owner === 'string' ? o.owner : '',
        source: o.source,
        orderId: o.orderId.trim(),
        itemName: typeof o.itemName === 'string' ? o.itemName : '',
        ...(typeof o.makerName === 'string' && o.makerName ? { makerName: o.makerName } : {}),
        ...(typeof o.itemId === 'string' && o.itemId ? { itemId: o.itemId } : {}),
      });
    }
    return out.slice(-200);
  })();
  const pendingTownStall = (() => {
    const o = (s as Partial<LifeState>).pendingTownStall;
    if (!o || typeof o !== 'object' || Array.isArray(o)) return undefined;
    const stallId = typeof o.stallId === 'string' ? o.stallId.trim() : '';
    const price = Number(o.price);
    if (!stallId || !Number.isFinite(price) || price < 0) return undefined;
    return {
      owner: typeof o.owner === 'string' ? o.owner.slice(0, 160) : '',
      stallId: stallId.slice(0, 120),
      itemName: typeof o.itemName === 'string' ? o.itemName.slice(0, 80) : '',
      price,
      seller: typeof o.seller === 'string' ? o.seller.slice(0, 80) : '',
      qty: Math.max(1, Math.min(99, Math.round(Number(o.qty) || 1))),
      createdAt: typeof o.createdAt === 'string' ? o.createdAt : '',
      generation: Number.isFinite(Number(o.generation)) ? Math.max(0, Math.floor(Number(o.generation))) : 0,
    };
  })();
  const { records, holds } = readBankHistory(s);
  const pendingReceiptRecords = normPendingReceiptRecords(records);
  const pendingPaymentTerminals: Record<string, PendingPaymentTerminalRecord> = {};
  if (s.pendingPaymentTerminals && typeof s.pendingPaymentTerminals === 'object' && !Array.isArray(s.pendingPaymentTerminals)) {
    for (const [k, v] of Object.entries(s.pendingPaymentTerminals as Record<string, unknown>)) {
      if (!k || !v || typeof v !== 'object' || Array.isArray(v)) continue;
      const o = v as Record<string, unknown>;
      const num = (x: unknown): number => (typeof x === 'number' && Number.isFinite(x) && x >= 0 ? round2(x) : 0);
      const ownPaid = num(o.ownPaid);
      const allowancePaid = num(o.allowancePaid);
      const ownRefunded = num(o.ownRefunded);
      const allowanceRefunded = num(o.allowanceRefunded);
      const id = typeof o.id === 'string' && o.id.trim() ? o.id.trim().slice(0, 160) : k;
      if (!id) continue;
      const status = o.status === 'cancelled' || o.status === 'rejected' ? o.status : 'refunded';
      const amountRaw = typeof o.amount === 'number' && Number.isFinite(o.amount) && o.amount >= 0
        ? round2(o.amount)
        : round2(ownPaid + allowancePaid);
      pendingPaymentTerminals[k] = {
        id,
        kind: typeof o.kind === 'string' ? o.kind.trim() : '',
        ...(typeof o.source === 'string' && o.source.trim() ? { source: o.source.trim().slice(0, 40) } : {}),
        ownPaid,
        allowancePaid,
        ownRefunded,
        allowanceRefunded,
        totalRefunded: round2(ownRefunded + allowanceRefunded),
        amount: amountRaw,
        status,
        ...(typeof o.atMs === 'number' && Number.isFinite(o.atMs) ? { atMs: Math.max(0, Math.round(o.atMs)) } : {}),
        settledAtMs: typeof o.settledAtMs === 'number' && Number.isFinite(o.settledAtMs) ? Math.max(0, Math.round(o.settledAtMs)) : 0,
        ...(Array.isArray(o.refundKeys) ? { refundKeys: o.refundKeys.filter((x): x is string => typeof x === 'string' && !!x).slice(-120) } : {}),
      };
    }
  }
  const appliedSleepRecoverySessionIds = normKeyList((s as Partial<LifeState>).appliedSleepRecoverySessionIds).slice(-200);
  const normSleepSegment = (raw: unknown): SleepSegmentRecord | null => {
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
    const o = raw as Record<string, unknown>;
    const sid = typeof o.sessionId === 'string' ? o.sessionId.trim().slice(0, 120) : '';
    const startedAtMs = Number(o.startedAtMs);
    const endedAtMs = Number(o.endedAtMs);
    if (!sid || !Number.isFinite(startedAtMs) || !Number.isFinite(endedAtMs)) return null;
    const durationRaw = Number(o.durationMs);
    const endReason = o.endReason === 'enough' || o.endReason === 'short' || o.endReason === 'hungry' || o.endReason === 'early_wake'
      ? o.endReason
      : (o.naturalWake === true ? 'enough' : 'early_wake');
    return {
      sessionId: sid,
      startedAtMs: Math.round(startedAtMs),
      endedAtMs: Math.round(endedAtMs),
      durationMs: Number.isFinite(durationRaw) ? Math.max(0, Math.round(durationRaw)) : Math.max(0, Math.round(endedAtMs - startedAtMs)),
      naturalWake: o.naturalWake === true,
      endReason,
      ...(typeof o.roomTypeId === 'string' && o.roomTypeId ? { roomTypeId: o.roomTypeId.slice(0, 64) } : {}),
      ...(o.p1TravelSleep === true ? { p1TravelSleep: true } : {}),
      ...(o.recoveryApplied === true ? { recoveryApplied: true } : {}),
    };
  };
  const sleepSegments: Record<string, SleepSegmentRecord> = {};
  {
    const rawSegs = (s as Partial<LifeState>).sleepSegments;
    if (rawSegs && typeof rawSegs === 'object' && !Array.isArray(rawSegs)) {
      for (const [k, val] of Object.entries(rawSegs as Record<string, unknown>)) {
        const seg = normSleepSegment(val);
        if (seg && k && seg.sessionId === k) sleepSegments[k] = seg;
      }
    }
    const ids = Object.keys(sleepSegments);
    if (ids.length > 40) {
      for (const id of ids.slice(0, ids.length - 40)) delete sleepSegments[id];
    }
  }
  const lastSleepSegment = normSleepSegment((s as Partial<LifeState>).lastSleepSegment);
  const validSleepSegments: ValidSleepSegmentRecord[] = [];
  {
    const rawValid = (s as Partial<LifeState>).validSleepSegments;
    if (Array.isArray(rawValid)) {
      const seenValid = new Set<string>();
      for (const raw of rawValid) {
        if (!raw || typeof raw !== 'object' || Array.isArray(raw)) continue;
        const o = raw as Record<string, unknown>;
        const sid = typeof o.sleepSessionId === 'string' && o.sleepSessionId.trim()
          ? o.sleepSessionId.trim().slice(0, 120)
          : (typeof o.sessionId === 'string' && o.sessionId.trim() ? o.sessionId.trim().slice(0, 120) : '');
        const startedAtMs = Number(o.startedAtMs);
        const endedAtMs = Number(o.endedAtMs);
        if (!sid || !Number.isFinite(startedAtMs) || !Number.isFinite(endedAtMs)) continue;
        const wakeReason = o.wakeReason === 'natural_wake' || o.wakeReason === 'early_wake' || o.wakeReason === 'home' || o.wakeReason === 'expired'
          ? o.wakeReason
          : (o.naturalWake === true ? 'natural_wake' : 'early_wake');
        const dedupe = `${sid}|${Math.round(startedAtMs)}|${Math.round(endedAtMs)}|${wakeReason}`;
        if (seenValid.has(dedupe)) continue;
        seenValid.add(dedupe);
        const durRaw = Number(o.durationMs);
        validSleepSegments.push({
          sleepSessionId: sid,
          sessionId: sid,
          startedAtMs: Math.round(startedAtMs),
          endedAtMs: Math.round(endedAtMs),
          durationMs: Number.isFinite(durRaw) ? Math.max(0, Math.round(durRaw)) : Math.max(0, Math.round(endedAtMs - startedAtMs)),
          roomTypeId: typeof o.roomTypeId === 'string' && o.roomTypeId ? o.roomTypeId.slice(0, 64) : null,
          sleepTag: typeof o.sleepTag === 'string' ? o.sleepTag.slice(0, 80) : '',
          ...(typeof o.legId === 'string' && o.legId ? { legId: o.legId.slice(0, 80) } : {}),
          wakeReason,
          naturalWake: wakeReason === 'natural_wake',
        });
      }
      if (validSleepSegments.length > 100) validSleepSegments.splice(0, validSleepSegments.length - 100);
    }
  }
  const normAsleepFromAt = normAsleepFrom(s, now);
  const normAsleepUntilAt = normAsleepUntil(s, now);
  const normSleepSessionId = migrateLifeSleepSessionId({
    sleepSessionId: typeof s.sleepSessionId === 'string' ? s.sleepSessionId : '',
    asleepFrom: normAsleepFromAt,
  }) ?? '';
  const rawSleepWake = (s as Partial<LifeState>).lastSleepWake;
  const lastSleepWake = rawSleepWake && typeof rawSleepWake === 'object' && !Array.isArray(rawSleepWake)
    ? {
        ...(typeof (rawSleepWake as { sessionId?: unknown }).sessionId === 'string' && (rawSleepWake as { sessionId?: string }).sessionId
          ? { sessionId: (rawSleepWake as { sessionId: string }).sessionId }
          : {}),
        ...(typeof (rawSleepWake as { reason?: unknown }).reason === 'string' && (rawSleepWake as { reason?: string }).reason
          ? { reason: (rawSleepWake as { reason: string }).reason }
          : {}),
      }
    : null;
  const rawRecoveryApplied = (s as Partial<LifeState>).sleepRecoveryApplied;
  const sleepRecoveryApplied = rawRecoveryApplied && typeof rawRecoveryApplied === 'object' && !Array.isArray(rawRecoveryApplied)
    && typeof (rawRecoveryApplied as { sessionId?: unknown }).sessionId === 'string'
    && (rawRecoveryApplied as { sessionId: string }).sessionId
    ? {
        sessionId: (rawRecoveryApplied as { sessionId: string }).sessionId,
        ...(typeof (rawRecoveryApplied as { roomTypeId?: unknown }).roomTypeId === 'string'
          ? { roomTypeId: (rawRecoveryApplied as { roomTypeId: string }).roomTypeId }
          : {}),
        fatigueExtraRelief: Number.isFinite(Number((rawRecoveryApplied as { fatigueExtraRelief?: unknown }).fatigueExtraRelief))
          ? Number((rawRecoveryApplied as { fatigueExtraRelief?: number }).fatigueExtraRelief)
          : 0,
        cozyDelta: Number.isFinite(Number((rawRecoveryApplied as { cozyDelta?: unknown }).cozyDelta))
          ? Number((rawRecoveryApplied as { cozyDelta?: number }).cozyDelta)
          : 0,
        ...(typeof (rawRecoveryApplied as { inspirationKind?: unknown }).inspirationKind === 'string'
          ? { inspirationKind: (rawRecoveryApplied as { inspirationKind: string }).inspirationKind }
          : {}),
        appliedAtMs: Number.isFinite(Number((rawRecoveryApplied as { appliedAtMs?: unknown }).appliedAtMs))
          ? Math.max(0, Math.round(Number((rawRecoveryApplied as { appliedAtMs?: number }).appliedAtMs)))
          : 0,
      }
    : null;
  const dlcCompanion = normDlcCompanionState((s as Partial<LifeState>).dlcCompanion);
  const dlcCareer = normDlcCareerState((s as Partial<LifeState>).dlcCareer, now.getTime());
  // 冷启动时保留工作段内才到期的增益，首次 advance 分段用完即清理。
  const updatedMs = Date.parse(s.updatedAt ?? '');
  const buffAt = careerWorkWindow(dlcCareer) && Number.isFinite(updatedMs) ? Math.min(now.getTime(), updatedMs) : now.getTime();
  const busyLease = (s as Partial<LifeState>).busyLease === undefined
    ? null
    : normBusyLease((s as Partial<LifeState>).busyLease, now.getTime());
  const jobCycleProgress: Record<string, JobCycleProgressEntry> = {};
  if (s.jobCycleProgress && typeof s.jobCycleProgress === 'object' && !Array.isArray(s.jobCycleProgress)) {
    for (const [k, v] of Object.entries(s.jobCycleProgress as Record<string, unknown>)) {
      const o = v as Partial<JobCycleProgressEntry> | null;
      if (k && o && typeof o === 'object') {
        const shiftsDone = Math.max(0, Math.round(Number(o.shiftsDone) || 0));
        const startedAtMs = Number(o.startedAtMs);
        const expiresAtMs = Number(o.expiresAtMs);
        if (shiftsDone > 0 && Number.isFinite(startedAtMs) && Number.isFinite(expiresAtMs)) {
          const spec = jobCycleSpecByGroupKey(k)?.spec ?? null;
          jobCycleProgress[k] = resolveJobCycleEntry(k, {
            shiftsDone,
            startedAtMs,
            expiresAtMs,
            ...(isValidDayKey(o.startedDay) ? { startedDay: o.startedDay } : {}),
            ...(isValidDayKey(o.expiresDay) ? { expiresDay: o.expiresDay } : {}),
            ...(Number.isFinite(Number(o.windowDays)) && Number(o.windowDays) > 0
              ? { windowDays: Math.round(Number(o.windowDays)) }
              : {}),
            ...(isValidDayKey(o.lastExtendedOnDay) ? { lastExtendedOnDay: o.lastExtendedOnDay } : {}),
          }, spec);
        }
      }
    }
  }
  const jobCycleLastAwarded: Record<string, JobCycleLastAwardedEntry> = {};
  if (s.jobCycleLastAwarded && typeof s.jobCycleLastAwarded === 'object' && !Array.isArray(s.jobCycleLastAwarded)) {
    for (const [k, v] of Object.entries(s.jobCycleLastAwarded as Record<string, unknown>)) {
      const o = v as Partial<JobCycleLastAwardedEntry> | null;
      if (!k || !o || typeof o !== 'object') continue;
      const workDayKey = o.workDayKey;
      const awardDayKey = o.awardDayKey;
      const bonus = Math.round(Number(o.bonus) || 0);
      const shiftsDone = Math.round(Number(o.shiftsDone) || 0);
      const windowDays = Math.round(Number(o.windowDays) || 0);
      if (isValidDayKey(workDayKey) && isValidDayKey(awardDayKey) && bonus > 0 && shiftsDone > 0 && windowDays > 0) {
        const jobLabel = typeof o.jobLabel === 'string' && o.jobLabel.trim() ? o.jobLabel.trim().slice(0, 60) : undefined;
        jobCycleLastAwarded[k] = {
          workDayKey,
          awardDayKey,
          bonus,
          shiftsDone,
          windowDays,
          ...(jobLabel ? { jobLabel } : {}),
        };
      }
    }
  }

  const vl = (s as Partial<LifeState>).visitLog;
  const normVisitLog = (vl && typeof vl === 'object')
    ? {
        date: typeof vl.date === 'string' ? vl.date : '',
        count: Math.max(0, Math.round(Number(vl.count) || 0)),
        lastAt: typeof vl.lastAt === 'string' ? vl.lastAt : '',
      }
    : { date: '', count: 0, lastAt: '' };

  // 串门 Outbox / 去重集合：pending 永不按数量淘汰；claimedIds 只作快查，滚动留 200。
  const normVisitIds = (raw: unknown): string[] => {
    if (!Array.isArray(raw)) return [];
    const out: string[] = [];
    const seen = new Set<string>();
    for (const x of raw) {
      if (typeof x !== 'string' || !x || seen.has(x)) continue;
      seen.add(x);
      out.push(x);
    }
    return out;
  };
  const normPendingHubVisits = (raw: unknown): PendingHubVisit[] => {
    if (!Array.isArray(raw)) return [];
    const out: PendingHubVisit[] = [];
    const seen = new Set<string>();
    for (const x of raw) {
      if (!x || typeof x !== 'object') continue;
      const o = x as Partial<PendingHubVisit>;
      const cid = typeof o.clientVisitId === 'string' ? o.clientVisitId : '';
      if (!cid || seen.has(cid)) continue;
      seen.add(cid);
      const gift = o.gift && typeof o.gift === 'object'
        ? {
            name: String(o.gift.name ?? ''),
            qty: Math.max(0, Math.round(Number(o.gift.qty) || 0)),
            ...(o.gift.kind ? { kind: String(o.gift.kind) } : {}),
            ...(isOutputQualityId((o.gift as { quality?: unknown }).quality)
              ? { quality: (o.gift as { quality: 'common' | 'good' | 'fine' | 'exquisite' }).quality }
              : {}),
            ...(typeof (o.gift as { qualityLabel?: unknown }).qualityLabel === 'string' && (o.gift as { qualityLabel?: string }).qualityLabel
              ? { qualityLabel: (o.gift as { qualityLabel: string }).qualityLabel }
              : {}),
          }
        : o.gift === null ? null : undefined;
      out.push({
        clientVisitId: cid,
        townId: typeof o.townId === 'string' ? o.townId : '',
        uncertain: o.uncertain === true,
        attempts: Math.max(0, Math.round(Number(o.attempts) || 0)),
        createdAt: typeof o.createdAt === 'string' ? o.createdAt : now.toISOString(),
        ...(typeof o.targetPetId === 'string' && o.targetPetId ? { targetPetId: o.targetPetId } : {}),
        ...(typeof o.targetName === 'string' && o.targetName ? { targetName: o.targetName } : {}),
        ...(typeof o.visitorStreet === 'string' ? { visitorStreet: o.visitorStreet } : {}),
        ...(typeof o.note === 'string' ? { note: o.note } : {}),
        ...(gift !== undefined ? { gift } : {}),
        ...(typeof o.lastAttemptAt === 'string' ? { lastAttemptAt: o.lastAttemptAt } : {}),
        ...(o.hadTimeout === true ? { hadTimeout: true } : {}),
        ...(typeof o.committedVisitId === 'string' ? { committedVisitId: o.committedVisitId } : {}),
        ...(o.cancelOnly === true ? { cancelOnly: true } : {}),
        ...(o.reserved && Array.isArray(o.reserved.taken) ? { reserved: o.reserved } : {}),
      });
    }
    return out;
  }
  const st: LifeState = {
    version: STATE_VERSION,
    updatedAt: typeof s.updatedAt === 'string' ? s.updatedAt : now.toISOString(),
    vitals: {
      food: num(v.food, base.vitals.food),
      energy: num(v.energy, base.vitals.energy),
      clean: num(v.clean, base.vitals.clean),
      fun: num(v.fun, base.vitals.fun),
      social: num(v.social, base.vitals.social),
    },
    moodlets: dedupeMoodlets(arr(s.moodlets)),
    conditions: arr(s.conditions).filter((c) => c && typeof c.id === 'string'),
    habits: arr(s.habits).filter((h) => h && typeof h.id === 'string'),
    watches: arr(s.watches).filter((w) => w && typeof w.id === 'string'),
    wants: arr(s.wants)
      .filter((w) => w && typeof w.id === 'string')
      /* 老存档没有 `kind` —— 一律当「东西」，不改她原来记的内容。 */
      .map((w) => ({ ...w, kind: w.kind === 'place' ? 'place' : 'thing' })),
    pending: arr(s.pending).filter((x) => x && typeof x.id === 'string'),
    pledges: arr(s.pledges).filter((x) => x && typeof x.id === 'string'),
    tellable: arr(s.tellable).filter((t) => t && typeof t.id === 'string'),
    presence: arr(s.presence).filter((p) => p && typeof p.date === 'string'),
    gifts: arr(s.gifts).filter((g) => g && typeof g.id === 'string'),
    streak: (s.streak && typeof s.streak === 'object' && typeof s.streak.act === 'string')
      ? { act: s.streak.act, count: Math.max(0, Number(s.streak.count) || 0) }
      : { act: '', count: 0 },
    echoedWants: arr(s.echoedWants).filter((x) => typeof x === 'string').slice(-40),
    street: typeof s.street === 'string' ? s.street : '',
    home,
    job: mergeLegacyPaidLeave(
      normJob(s.job),
      dlcCareer,
      dateKeyForInstantInZone(
        now,
        (typeof (s as Partial<LifeState>).lastKnownTimezone === 'string' && (s as Partial<LifeState>).lastKnownTimezone!.trim())
          || (typeof (s as Partial<LifeState>).homeTimezone === 'string' && (s as Partial<LifeState>).homeTimezone!.trim())
          || undefined,
      ),
    ),
    money,
    /* 两种时候要补：一条目标都没有了，或者住房目标刚被剔掉；手动删过则绝不复活。 */
    goals: (!suppressAutoHomeGoal && (goals.length === 0 || refillHome)) ? [...goals, ...fallbackGoal()] : goals,
    suppressAutoHomeGoal,
    nagged,
    spendApplied: arr(s.spendApplied).filter((x) => typeof x === 'string').slice(-120),
    ...(() => {
      const raw = s.spendRejectedReasons;
      if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return {};
      const out: Record<string, string> = {};
      for (const [k, v] of Object.entries(raw as Record<string, unknown>)) {
        if (typeof k === 'string' && k && typeof v === 'string') out[k] = v;
      }
      return Object.keys(out).length ? { spendRejectedReasons: out } : {};
    })(),
    deferred: arr<unknown>(s.deferred).filter((k): k is VitalKey => typeof k === 'string' && k in DECAY_PER_HOUR),
    deferredCritical: arr<unknown>(s.deferredCritical).filter((k): k is VitalKey => typeof k === 'string' && k in DECAY_PER_HOUR),
    deferredBottomed: arr<unknown>(s.deferredBottomed).filter((k): k is VitalKey => typeof k === 'string' && k in DECAY_PER_HOUR),
    pendingNotices: arr<unknown>(s.pendingNotices).filter((x): x is PendingNotice => {
      const o = x as Partial<PendingNotice> | null;
      return Boolean(
        o && typeof o === 'object'
        && typeof o.id === 'string' && o.id.length > 0
        && (o.type === 'life.sick' || o.type === 'life.recovered' || o.type === 'life.low'
          || o.type === 'life.work_done' || o.type === 'life.career_academy' || o.type === 'life.course_done')
        && typeof o.text === 'string' && o.text.length > 0
        && (o.trigger === 'flush' || o.trigger === 'debounce')
      );
    }),
    knowledge,
    fitness: Number.isFinite(Number(s.fitness)) ? Math.max(FITNESS_MIN, clamp100(Number(s.fitness))) : FITNESS_INITIAL,
    certLast: (s.certLast && typeof s.certLast === 'object' && !Array.isArray(s.certLast))
      ? Object.fromEntries(
        Object.entries(s.certLast as Record<string, unknown>)
          .filter(([, val]) => typeof val === 'string')
          .map(([k, val]) => [k, val as string]),
      )
      : {},
    asleepFrom: normAsleepFromAt,
    asleepUntil: normAsleepUntilAt,
    sleepSessionId: normSleepSessionId,
    earlyWakeSessionId: typeof s.earlyWakeSessionId === 'string' && s.earlyWakeSessionId
      ? s.earlyWakeSessionId.trim().slice(0, 120)
      : null,
    lastSleepWake,
    appliedSleepRecoverySessionIds,
    sleepSegments,
    lastSleepSegment,
    validSleepSegments,
    sleepRecoveryApplied,
    homeNightDecayRelief: homeDecor
      ? computeHomeNightDecayRelief({ homeDecor })
      : 0,
    ...(typeof s.lastExhaustRollAt === 'string' && Number.isFinite(Date.parse(s.lastExhaustRollAt))
      ? { lastExhaustRollAt: s.lastExhaustRollAt }
      : {}),
    activity: normActivity(s.activity, now),
    skills,
    trained: normIntMap(s.trained),
    gear,
    shift: normShift(s.shift),
    freshVegUntil: typeof s.freshVegUntil === 'string' ? s.freshVegUntil : '',
    lastJoinedTownAt: typeof s.lastJoinedTownAt === 'string' ? s.lastJoinedTownAt : '',
    ...(s.whale !== undefined ? { whale: normWhale(s.whale) } : {}),
    ...(s.coreProficiency !== undefined ? { coreProficiency: normCoreProficiency(s.coreProficiency) } : {}),
    ...(s.dlcEstate !== undefined && normDlcEstateState(s.dlcEstate) ? { dlcEstate: normDlcEstateState(s.dlcEstate) } : {}),
    ...(typeof s.afterglowUntil === 'string' && Number.isFinite(Date.parse(s.afterglowUntil))
      ? { afterglowUntil: s.afterglowUntil }
      : {}),
    ...(typeof s.afterglowSource === 'string' && s.afterglowSource.trim()
      ? { afterglowSource: s.afterglowSource.trim().slice(0, 80) }
      : {}),
    hubTownId: typeof s.hubTownId === 'string' ? s.hubTownId.trim() : '',
    hubTownName: typeof s.hubTownName === 'string' ? s.hubTownName.trim() : '',
    workshopTownId: typeof s.workshopTownId === 'string' ? s.workshopTownId.trim() : '',
    customBlueprints: normBlueprints(s.customBlueprints),
    hubJoinedKey: typeof s.hubJoinedKey === 'string' ? s.hubJoinedKey.trim() : '',
    ...(typeof s.hubResidenceOwner === 'string' && s.hubResidenceOwner ? {hubResidenceOwner:s.hubResidenceOwner} : {}),
    ...(typeof s.hubFirstJoinAttempt === 'string' && s.hubFirstJoinAttempt ? {hubFirstJoinAttempt:s.hubFirstJoinAttempt} : {}),
    farm: normFarm(s.farm),
    ranch: normRanch(s.ranch),
    farmHelper: normFarmHelper(s.farmHelper),
    pantry: normPantry(s.pantry),
    recentHarvests: normRecentHarvests(s.recentHarvests),
    cookedDishes: normCookedDishes(s.cookedDishes, restoreBlueprint),
    stallRecords: normStallRecords(s.stallRecords, now.getTime()),
    stallBooth: normStallBooth(s.stallBooth, now.getTime()),
    settledDeals: normSettledDeals(s.settledDeals),
    loans: normLoans(s.loans, now),
    giftCash: normGiftCash(s.giftCash, now),
    workOutputs: normWorkOutputs(s.workOutputs),
    sickCare: normSickCare(s.sickCare),
    certVerifiedAt: (() => {
      const rawMap = (s.certVerifiedAt && typeof s.certVerifiedAt === 'object' && !Array.isArray(s.certVerifiedAt))
        ? s.certVerifiedAt as Record<string, unknown>
        : {};
      const out: Record<string, string> = {};
      const owned = Array.isArray((s.job as any)?.certs) ? (s.job as any).certs.filter((x: unknown): x is string => typeof x === 'string') : [];
      const nowIso = now.toISOString();
      for (const name of owned) {
        const val = rawMap[name];
        out[name] = typeof val === 'string' && Number.isFinite(Date.parse(val)) ? val : nowIso;
      }
      return out;
    })(),
    certWarnedCycle: (s.certWarnedCycle && typeof s.certWarnedCycle === 'object' && !Array.isArray(s.certWarnedCycle))
      ? Object.fromEntries(
        Object.entries(s.certWarnedCycle as Record<string, unknown>).filter(([, val]) => typeof val === 'string'),
      ) as Record<string, string>
      : {},
    clinicLastDay: typeof s.clinicLastDay === 'string' ? s.clinicLastDay : '',
    visitLog: normVisitLog,
    pendingHubVisits: normPendingHubVisits((s as Partial<LifeState>).pendingHubVisits),
    pendingStallPosts: normPendingStallPosts((s as Partial<LifeState>).pendingStallPosts),
    ...(s.mayorFeed ? { mayorFeed: normMayorFeed(s.mayorFeed) } : {}),
    pendingAdPosts: normPendingAdPosts((s as Partial<LifeState>).pendingAdPosts),
    consignmentStalls: normConsignmentStalls((s as Partial<LifeState>).consignmentStalls),
    adBoardPushLog: (() => {
      const raw = (s as Partial<LifeState>).adBoardPushLog as Record<string, unknown> | undefined;
      if (!raw || typeof raw !== 'object') return { day: '', count: 0, couponKeys: [] };
      const day = typeof raw.day === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(raw.day) ? raw.day : '';
      const count = Math.max(0, Math.min(2, Math.round(Number(raw.count) || 0)));
      const couponKeys = Array.isArray(raw.couponKeys)
        ? Array.from(new Set(raw.couponKeys.filter((k): k is string => typeof k === 'string' && k.length > 0))).slice(-60)
        : [];
      return { day, count, couponKeys };
    })(),
    ...(((s as Partial<LifeState>).adTasteLog
      && typeof (s as Partial<LifeState>).adTasteLog === 'object'
      && typeof ((s as Partial<LifeState>).adTasteLog as Record<string, unknown>).day === 'string'
      && /^\d{4}-\d{2}-\d{2}$/.test(String(((s as Partial<LifeState>).adTasteLog as Record<string, unknown>).day)))
      ? {
        adTasteLog: {
          day: String(((s as Partial<LifeState>).adTasteLog as Record<string, unknown>).day),
          remaining: Math.max(0, Math.min(2, Math.round(Number(((s as Partial<LifeState>).adTasteLog as Record<string, unknown>).remaining) || 0))),
        },
      }
      : {}),
    hubVisitsPendingClaim: normVisitIds((s as Partial<LifeState>).hubVisitsPendingClaim),
    hubVisitsClaimedIds: normVisitIds((s as Partial<LifeState>).hubVisitsClaimedIds).slice(-200),
    ...((s as Partial<LifeState>).hubVisitsApiReady === true
      ? { hubVisitsApiReady: true as const }
      : (s as Partial<LifeState>).hubVisitsApiReady === false
        ? { hubVisitsApiReady: false as const }
        : {}),
    ...(() => {
      const ps = normPartyState((s as Partial<LifeState>).partyState);
      return ps ? { partyState: ps } : {};
    })(),
    workoutLastAt: typeof s.workoutLastAt === 'string' && Number.isFinite(Date.parse(s.workoutLastAt)) ? s.workoutLastAt : '',
    drinkEnergyLastAt: typeof s.drinkEnergyLastAt === 'string' && Number.isFinite(Date.parse(s.drinkEnergyLastAt)) ? s.drinkEnergyLastAt : '',
    drinkEnergyActivityKey: typeof s.drinkEnergyActivityKey === 'string' ? s.drinkEnergyActivityKey : '',
    travelFit: (() => {
      const tf = s.travelFit as { mode?: unknown; accrued?: unknown; lastAt?: unknown } | undefined;
      if (!tf || typeof tf !== 'object') return undefined;
      if (tf.mode !== 'walk' && tf.mode !== 'bike') return undefined;
      const accrued = Math.round(Math.max(0, Number(tf.accrued) || 0) * 1e6) / 1e6;
      const lastAt = typeof tf.lastAt === 'string' && Number.isFinite(Date.parse(tf.lastAt)) ? tf.lastAt : '';
      return lastAt ? { mode: tf.mode, accrued, lastAt } : undefined;
    })(),
    equipUsage: (() => {
      if (!s.equipUsage || typeof s.equipUsage !== 'object' || Array.isArray(s.equipUsage)) return {};
      const out: Record<string, number> = {};
      for (const [k, val] of Object.entries(s.equipUsage as Record<string, unknown>)) {
        const n = Math.round(Number(val));
        if (k && Number.isFinite(n) && n >= 0) out[k] = n;
      }
      return out;
    })(),
    equipPendingMaintain: arr<unknown>(s.equipPendingMaintain).filter((x): x is string => typeof x === 'string' && x.length > 0),
    jobStreak: (() => {
      const js = s.jobStreak as { day?: unknown; labor?: unknown; social?: unknown; focus?: unknown } | undefined;
      if (!js || typeof js !== 'object' || typeof js.day !== 'string' || !js.day) return undefined;
      return {
        day: js.day,
        labor: Math.max(0, Math.round(Number(js.labor) || 0)),
        social: Math.max(0, Math.round(Number(js.social) || 0)),
        focus: Math.max(0, Math.round(Number(js.focus) || 0)),
      };
    })(),
    specialties: arr<unknown>(s.specialties)
      .map((x): SpecialtyBagItem | null => {
        const o = x as Partial<SpecialtyBagItem> | null;
        if (!o || typeof o !== 'object' || (o.id != null && typeof o.id !== 'string') || typeof o.name !== 'string') return null;
        const charges = Math.round(Number(o.charges) || 0);
        if (charges <= 0) return null;
        const cat = o.category;
        const validCat: SpecialtyDef['category'] = (
          cat === 'pantry_dry' || cat === 'tea_drink' || cat === 'snack' || cat === 'craft_mat' || cat === 'souvenir'
        ) ? cat : 'souvenir';
        const city = typeof o.city === 'string' && o.city ? o.city : '兰州';
        // 缺号行只能恢复真实的正整数库存，不把残片、坏类别或小数取整造货。
        if (o.id == null && (!o.name.trim() || !Number.isSafeInteger(o.charges) || cat !== validCat)) return null;
        const retired = retiredSpecialtyIds.has(o.id?.trim().toLowerCase() ?? '');
        // 旧版可能已把撞号的实例号推成目录号；不可沿用这条推断。
        const catalogId = typeof o.catalogId === 'string' && o.catalogId.trim()
          && !(retired && o.inferredCatalog && o.catalogId === o.id)
          ? o.catalogId.trim()
          : resolveCatalogId({ id: retired ? undefined : o.id, name: o.name, city });
        const catalogDef = CITY_SPECIALTIES.find((x) => x.id === catalogId);
        const unverified = o.unverifiedBatch || !Number.isSafeInteger(o.charges) || (cat !== undefined && cat !== validCat)
          || 'quality' in o || 'qty' in o;
        const stallCat = o.stallCategory === 'craft' || o.stallCategory === 'writing' || o.stallCategory === 'photo'
          ? o.stallCategory
          : (catalogDef?.category === 'souvenir' ? catalogDef.stallCategory : undefined);
        return {
          id: o.id ?? '',
          catalogId,
          ...(o.inferredCatalog || !o.catalogId || o.catalogId!==catalogId ? { inferredCatalog:true } : {}),
          ...(unverified ? { unverifiedBatch: true } : {}),
          name: o.name,
          city,
          category: validCat,
          charges,
          ...(o.nonResellable === true ? { nonResellable: true } : {}),
          ...(typeof o.tripId === 'string' && o.tripId ? { tripId: o.tripId } : {}),
          ...(typeof o.giftedPhotoId === 'string' && o.giftedPhotoId ? { giftedPhotoId: o.giftedPhotoId } : {}),
          ...(stallCat === 'craft' || stallCat === 'writing' || stallCat === 'photo' ? { stallCategory: stallCat } : {}),
          ...(o.lockedInCabinet === true ? { lockedInCabinet: true } : {}),
        };
      })
      .filter((x): x is SpecialtyBagItem => Boolean(x)),
    specialtyCollected: [...new Set(arr<unknown>(s.specialtyCollected).filter((x): x is string => typeof x === 'string' && x.length > 0))],
    noticeBoard: normNoticeBoard(s.noticeBoard, now.getTime()),
    stallBuybackSettled: arr<unknown>(s.stallBuybackSettled).filter((x): x is string => typeof x === 'string' && x.length > 0).slice(-200),
    certExpiredPendingRenew,
    tripSouvenirAllowanceUsed,
    pendingPayments,
    pendingPaymentTerminals,
    processedRefundKeys,
    processedChargeKeys,
    pendingCashLedger,
    usageReceiptRecordedKeys,
    pendingUsageReports,
    ...(pendingTownStall ? { pendingTownStall } : {}),
    pendingReceiptRecords,
    ...(Object.keys(holds).length ? { bankHolds: holds } : {}),
    ...(Array.isArray(s.bankReviewFiles) ? { bankReviewFiles: normKeyList(s.bankReviewFiles) } : {}),
    busyLease,
    dlcCompanion,
    ...(dlcCareer ? { dlcCareer } : {}),
    knowledgeSystem: normKnowledgeSystem(s.knowledgeSystem, knowledge, skills, now.getTime()),
    moodFacets,
    mood,
    rhythmPrefs: normRhythmPrefs(s.rhythmPrefs),
    sharedLease,
    homeDecor,
    jobCycleProgress,
    jobCycleLastAwarded,
    activeItemBuffs: normActiveItemBuffs(s.activeItemBuffs, buffAt),
    activeMealBuff: normActiveMealBuff((s as Partial<LifeState>).activeMealBuff, buffAt),
    modData: (s.modData && typeof s.modData === 'object' && !Array.isArray(s.modData)) ? { ...(s.modData as Record<string, unknown>) } : {},
    ...((): Partial<LifeState> => {
      const o = (s as Partial<LifeState>).currentOutfit as { hint?: unknown; text?: unknown; dateKey?: unknown; updatedAt?: unknown } | undefined;
      if (!o || typeof o !== 'object') return {};
      const hint = typeof o.hint === 'string' ? o.hint.trim().slice(0, 160) : '';
      const dateKey = typeof o.dateKey === 'string' ? o.dateKey.trim() : '';
      const updatedAt = typeof o.updatedAt === 'string' ? o.updatedAt.trim() : '';
      if (!hint || !/^\d{4}-\d{2}-\d{2}$/.test(dateKey) || !Number.isFinite(Date.parse(updatedAt))) return {};
      const text = typeof o.text === 'string' && o.text.trim() ? o.text.trim().slice(0, 320) : undefined;
      return { currentOutfit: { hint, ...(text ? { text } : {}), dateKey, updatedAt } };
    })(),
    ...(typeof (s as Partial<LifeState>).lastGiftPhotoTripKey === 'string' && (s as Partial<LifeState>).lastGiftPhotoTripKey!.trim()
      ? { lastGiftPhotoTripKey: (s as Partial<LifeState>).lastGiftPhotoTripKey!.trim() }
      : {}),
    ...(typeof (s as Partial<LifeState>).rentLastDay === 'string' && /^\d{4}-\d{2}-\d{2}$/.test((s as Partial<LifeState>).rentLastDay!)
      ? { rentLastDay: (s as Partial<LifeState>).rentLastDay }
      : {}),
    ...(typeof (s as Partial<LifeState>).farmRentLastDay === 'string' && /^\d{4}-\d{2}-\d{2}$/.test((s as Partial<LifeState>).farmRentLastDay!)
      ? { farmRentLastDay: (s as Partial<LifeState>).farmRentLastDay }
      : {}),
    ...(typeof (s as Partial<LifeState>).ranchRentLastDay === 'string' && /^\d{4}-\d{2}-\d{2}$/.test((s as Partial<LifeState>).ranchRentLastDay!)
      ? { ranchRentLastDay: (s as Partial<LifeState>).ranchRentLastDay }
      : {}),
    ...(typeof (s as Partial<LifeState>).lastKnownTimezone === 'string' ? { lastKnownTimezone: (s as Partial<LifeState>).lastKnownTimezone } : {}),
    ...(typeof (s as Partial<LifeState>).homeTimezone === 'string' ? { homeTimezone: (s as Partial<LifeState>).homeTimezone } : {}),
    completedActivities: normalizeCompletedActivities((s as Partial<LifeState>).completedActivities, now.getTime()),
    schedule: normalizeScheduleFor((s as Partial<LifeState>).schedule, now, (s as Partial<LifeState>).lastKnownTimezone),
    ...((() => {
      const fs = normFestivalState((s as Partial<LifeState>).festivalState, now.getTime());
      return fs ? { festivalState: fs } : {};
    })()),
    ...(typeof (s as Partial<LifeState>).lastFeatureGuideVer === 'string' && (s as Partial<LifeState>).lastFeatureGuideVer!.trim()
      ? { lastFeatureGuideVer: (s as Partial<LifeState>).lastFeatureGuideVer!.trim().slice(0, 32) }
      : {}),
    ...((s as Partial<LifeState>).curiosityHeartbeat
      ? { curiosityHeartbeat: normCuriosityHeartbeatState((s as Partial<LifeState>).curiosityHeartbeat) }
      : {}),
    ...((() => {
      const spendSlice: CuriositySpendStateSlice = {
        ...(s as Partial<LifeState>).curiositySpendBuckets ? { curiositySpendBuckets: structuredClone((s as Partial<LifeState>).curiositySpendBuckets) } : {},
        ...(Array.isArray((s as Partial<LifeState>).curiositySpendReservations)
          ? { curiositySpendReservations: structuredClone((s as Partial<LifeState>).curiositySpendReservations as CuriositySpendReservation[]) }
          : {}),
        ...((s as Partial<LifeState>).curiositySpendOps && typeof (s as Partial<LifeState>).curiositySpendOps === 'object'
          ? { curiositySpendOps: structuredClone((s as Partial<LifeState>).curiositySpendOps) }
          : {}),
      };
      normalizeCuriositySpendState(spendSlice);
      return {
        ...(spendSlice.curiositySpendBuckets && Object.keys(spendSlice.curiositySpendBuckets).length
          ? { curiositySpendBuckets: spendSlice.curiositySpendBuckets } : {}),
        ...(spendSlice.curiositySpendReservations && spendSlice.curiositySpendReservations.length
          ? { curiositySpendReservations: spendSlice.curiositySpendReservations } : {}),
        ...(spendSlice.curiositySpendOps && Object.keys(spendSlice.curiositySpendOps).length
          ? { curiositySpendOps: spendSlice.curiositySpendOps } : {}),
        ...((s as Partial<LifeState>).curiosityGuardrailAuditError === true ? { curiosityGuardrailAuditError: true } : {}),
      };
    })()),
    ...((() => {
      const p = s as Partial<LifeState>;
      const out: Partial<LifeState> = {};
      if (p.duoCoopPreauths && typeof p.duoCoopPreauths === 'object') out.duoCoopPreauths = structuredClone(p.duoCoopPreauths);
      if (p.duoCoopReleasedSealed && typeof p.duoCoopReleasedSealed === 'object') out.duoCoopReleasedSealed = structuredClone(p.duoCoopReleasedSealed);
      if (p.duoCoopEscrow && typeof p.duoCoopEscrow === 'object') out.duoCoopEscrow = structuredClone(p.duoCoopEscrow);
      if (p.duoCoopDecisions && typeof p.duoCoopDecisions === 'object') out.duoCoopDecisions = structuredClone(p.duoCoopDecisions);
      if (Array.isArray(p.duoCoopOutbox)) out.duoCoopOutbox = structuredClone(p.duoCoopOutbox);
      if (Array.isArray(p.duoCoopDailyReservations)) out.duoCoopDailyReservations = structuredClone(p.duoCoopDailyReservations);
      if (p.duoCoopHelperRewards && typeof p.duoCoopHelperRewards === 'object') out.duoCoopHelperRewards = structuredClone(p.duoCoopHelperRewards);
      if (p.duoCoopRefundedOps && typeof p.duoCoopRefundedOps === 'object') out.duoCoopRefundedOps = structuredClone(p.duoCoopRefundedOps);
      if (p.duoCoopGiftFlavors && typeof p.duoCoopGiftFlavors === 'object') out.duoCoopGiftFlavors = structuredClone(p.duoCoopGiftFlavors);
      if (p.duoCoopPetCare && typeof p.duoCoopPetCare === 'object') out.duoCoopPetCare = structuredClone(p.duoCoopPetCare);
      if (Array.isArray(p.duoCoopSocialMeals)) out.duoCoopSocialMeals = structuredClone(p.duoCoopSocialMeals);
      if (typeof p.duoCoopSaveInstanceId === 'string' && p.duoCoopSaveInstanceId) out.duoCoopSaveInstanceId = p.duoCoopSaveInstanceId;
      if (Number.isFinite(Number(p.duoCoopSaveGeneration))) out.duoCoopSaveGeneration = Math.max(1, Math.floor(Number(p.duoCoopSaveGeneration)));
      if (Number.isFinite(Number(p.duoCoopStateSeq))) out.duoCoopStateSeq = Math.max(0, Math.floor(Number(p.duoCoopStateSeq)));
      if (Number.isFinite(Number(p.duoCoopHubSeenMaxSeq))) out.duoCoopHubSeenMaxSeq = Math.max(0, Math.floor(Number(p.duoCoopHubSeenMaxSeq)));
      if (p.duoCoopQuarantine && typeof p.duoCoopQuarantine === 'object') out.duoCoopQuarantine = structuredClone(p.duoCoopQuarantine);
      if (p.duoCoopGuardRepairPending === true) out.duoCoopGuardRepairPending = true;
      return out;
    })()),
  };
  if (Array.isArray(s.payrollReview)) {
    st.payrollReview = s.payrollReview.filter(x => (x?.kind === 'work' || x?.kind === 'career')
      && typeof x.reason === 'string' && x.order && typeof x.order === 'object');
  }
  migrateHonorCabinet(st, s, now, retiredSpecialtyIds);
  return st;
}

const specialtyByCode = new Map(CITY_SPECIALTIES.map(d => [d.id.toLowerCase(), d]));
const specialtyNames = new Set(CITY_SPECIALTIES.map(d => d.name.toLowerCase()));
export function specialtyConflicts(
  bag: SpecialtyBagItem[], previous: string[] = [], extraSpecialties?: readonly SpecialtyDef[],
): Set<string> {
  const retired = new Set(previous.map(id => id.toLowerCase()));
  const seen = new Set<string>();
  for (const sp of bag) {
    if (typeof sp?.id !== 'string' || !sp.id.trim()) continue;
    const id = sp.id.trim().toLowerCase();
    // 目录是独立的命名空间。即使该款已经用完，另一款也不能拿它的目录号当实例号。
    const def = specialtyByCode.get(id) ?? extraSpecialties?.find(d => d.id.toLowerCase() === id);
    const conflict = def && ((sp.catalogId && sp.catalogId !== def.id) || sp.name !== def.name
      || (sp.category && sp.category !== def.category)
      || (sp.city && def.city !== '通用' && normalizeCityName(sp.city) !== normalizeCityName(def.city)));
    const otherName = typeof sp.name === 'string' && sp.name.toLowerCase() !== id
      && (specialtyNames.has(id) || extraSpecialties?.some(d => d.name.toLowerCase() === id));
    if (seen.has(id) || conflict || otherName) retired.add(id);
    seen.add(id);
  }
  // 3.17.0 可能已经仅为后件加过 -dup- 后缀，首件仍持有旧号。
  for (const id of seen) {
    const base = id.match(/^(.+)-dup-[a-z0-9]{8}$/)?.[1];
    if (base && seen.has(base)) retired.add(base);
  }
  return retired;
}

/** 重号整组换号；同一份未保存的备份也应生成相同选择。 */
function repairSpecialtyIds(st: LifeState, retired: Set<string>): Map<string, SpecialtyBagItem[]> {
  const bag = st.specialties ?? [];
  if (retired.size) st.retiredSpecialtyIds = [...retired];
  const repaired = new Map<string, SpecialtyBagItem[]>();
  if (!bag.some(x => !x.id.trim() || retired.has(x.id.trim().toLowerCase()))) return repaired;
  const reserved = new Set([...retired, ...bag.flatMap(x => [x.id.trim().toLowerCase(), x.name.toLowerCase()]),
    ...CITY_SPECIALTIES.map(x => x.id.toLowerCase()), ...st.pantry.map(x => x.id.toLowerCase()),
    ...(st.homeDecor?.travelDisplaySlots ?? []).map(x => x.instanceId.toLowerCase()),
    ...(st.homeDecor?.honorCabinet ?? []).map(x => (x.sourceId ?? x.id).toLowerCase())]);
  for (const sp of bag) {
    const old = sp.id.trim().toLowerCase();
    if (old && !retired.has(old)) continue;
    const base = 'spec-r-' + createHash('sha256').update(JSON.stringify(sp)).digest('hex').slice(0, 20);
    let id = base;
    for (let n = 2; reserved.has(id); n++) id = base + '-' + n;
    reserved.add(id);
    sp.id = id;
    if (old) {
      if (!repaired.has(old)) repaired.set(old, []);
      repaired.get(old)!.push(sp);
    }
  }
  return repaired;
}

/**
 * 单 44：老档荣誉柜/珍藏角迁移（必须在 workOutputs / specialties / knowledgeSystem / dlcCompanion 全部规范化之后执行）。
 * 顺序：永久结业索引三源合并 → 雅集奖杯正名 → 实例锁回填/错锁修正/整堆锁拆分 → 残留错锁解除 → 展格 ID 去重 → mood 兜底重算。
 */
function migrateHonorCabinet(st: LifeState, raw: Partial<LifeState>, now: Date, retired: Set<string>): void {
  const decor = st.homeDecor;
  const honor = decor.honorCabinet ?? (decor.honorCabinet = []);
  const neighbor = decor.neighborCollection ?? (decor.neighborCollection = []);

  /* ① 永久结业课程索引三源合并（原始未截断 completedCourses 必须在这里读，早于任何截断）。 */
  mergeCompletedCourseArchive(
    st.knowledgeSystem,
    (raw.knowledgeSystem as { completedCourses?: unknown } | undefined)?.completedCourses,
    honor,
    courseIdOfCertificate,
  );
  if (!st.knowledgeSystem.completedCourseArchive && honor.some((e) => e.kind === 'certificate')) {
    st.knowledgeSystem.completedCourseArchive = {};
  }

  /* ② 老档误写 kind:'souvenir' 的 hc-* / hobby-comp-* 雅集奖杯正名为 trophy，并回填分数/等级。 */
  const comp = st.dlcCompanion as unknown as Record<string, unknown> | undefined;
  const comps = (Array.isArray(comp?.competitions) ? comp!.competitions : []) as Record<string, unknown>[];
  const history = (Array.isArray(comp?.unpackedHistory) ? comp!.unpackedHistory : []) as Record<string, unknown>[];
  const queue = (Array.isArray(comp?.unpackQueue) ? comp!.unpackQueue : []) as Record<string, unknown>[];
  const isCompKey = (id: unknown): boolean => /^(hc-|hobby-comp)/.test(String(id ?? ''));
  for (const e of honor) {
    if (e.kind !== 'souvenir' || !(isCompKey(e.id) || isCompKey(e.sourceId) || isCompKey(e.catalogId))) continue;
    e.kind = 'trophy';
    const instanceId = String(e.id).startsWith('hc-') ? String(e.id) : '';
    const c = comps.find((x) => {
      const uid = String(x?.unpackItemId ?? '');
      return uid && (uid === e.sourceId || uid === e.id
        || (instanceId !== '' && `hc-${uid.slice('hobby-comp:'.length).replace(/:/g, '-')}` === instanceId));
    });
    const settleKey = String(c?.unpackItemId ?? e.sourceId ?? e.id);
    const h = history.find((x) => String(x?.bundleItemId ?? '') === settleKey)
      ?? queue.find((x) => String(x?.bundleItemId ?? '') === settleKey);
    if (c?.unpackItemId) e.sourceId = String(c.unpackItemId);
    const score = Number(c?.score ?? h?.score);
    if (Number.isFinite(score)) {
      e.awardScore = score;
      e.awardGrade = score >= 80 ? 'gold' : score >= 65 ? 'silver' : 'bronze';
    }
    const track = c?.track ?? h?.track;
    if (typeof track === 'string' && track) e.awardTrack = track;
    const title = c?.trophyName ?? h?.name;
    if (typeof title === 'string' && title) e.title = title;
  }
  /* 清理历史残留的 hc-* 镜像：奖杯绝不进 specialties / 旅行陈列角 / 纪念品收集册。 */
  st.specialties = st.specialties.filter((x) => !(isCompKey(x.id) || isCompKey(x.tripId) || isCompKey(x.catalogId)));
  if (decor.travelDisplaySlots) {
    decor.travelDisplaySlots = decor.travelDisplaySlots.filter((x) => !(isCompKey(x.instanceId) || isCompKey(x.tripId) || isCompKey(x.catalogId)));
  }
  st.specialtyCollected = (st.specialtyCollected ?? []).filter((id) => !isCompKey(id));

  /* ③ 先拆分同 ID 重复行：老档同一 ID 的锁/非锁双行必须在重载后成为两个唯一实例。 */
  const dedupeRowIds = <T extends { id: string }>(list: T[], tag: string): void => {
    const seen = new Set<string>();
    for (const row of list) {
      let id = row.id;
      while (seen.has(id)) id = `${row.id}-${tag}-${cabinetUid8()}`;
      row.id = id;
      seen.add(id);
    }
  };
  const repaired = repairSpecialtyIds(st, retired);
  dedupeRowIds(st.workOutputs, 'dup');

  /* ④ 作品仓实例锁回填（按全局独占分配，避免同一实物承载两格；悬空展位不造物）。 */
  const referencedWork = new Set<string>();
  const lockWork = (e: HonorCabinetEntry, isNeighbor: boolean): void => {
    if (e.kind !== 'work_output') return;
    const ref = e.sourceId ?? e.id;
    const titleName = String(e.title ?? '').replace(/^【[^】]*】/, '').trim();
    let w = st.workOutputs.find((x) => x.id === ref && !referencedWork.has(x.id));
    if (!w) {
      const cands = st.workOutputs.filter((x) => !x.blueprint && !referencedWork.has(x.id)
        && (x.name === titleName || (e.catalogId ? x.jobId === e.catalogId : false)));
      if (cands.length === 1) w = cands[0];
    }
    if (!w) return; /* 悬空：保留展位记录，撤下时仅清格不造物 */
    if (w.count > 1) {
      w.count -= 1;
      const locked: WorkOutputItem = {
        ...w,
        id: uniqueWorkOutputId(st.workOutputs, `${w.id}-cab-${cabinetUid8()}`),
        count: 1,
        lockedInCabinet: true,
        ...(isNeighbor ? { nonResellable: true } : {}),
      };
      st.workOutputs.push(locked);
      e.sourceId = locked.id;
      referencedWork.add(locked.id);
    } else {
      w.lockedInCabinet = true;
      if (isNeighbor) w.nonResellable = true;
      e.sourceId = w.id;
      referencedWork.add(w.id);
    }
  };
  for (const e of honor) lockWork(e, false);
  for (const e of neighbor) lockWork(e, true);

  /* ⑤ 背包实例分配：按柜格顺序全局独占（先显式 sourceId 精确绑定，再老档错锁唯一证据），绝不把同一实例分给两格。 */
  const referencedSpec = new Set<string>();
  const specTitleName = (t: unknown): string => String(t ?? '').replace(/^【[^】]*】/, '').trim();
  const specMatchesEntry = (x: SpecialtyBagItem, e: HonorCabinetEntry): boolean => {
    if (x.category !== 'souvenir') return false;
    const name = specTitleName(e.title);
    if (name && x.name === name) return true;
    if (e.catalogId && (x.catalogId ?? resolveCatalogId(x)) === e.catalogId) return true;
    return false;
  };
  const bindSpecialty = (e: HonorCabinetEntry, sp: SpecialtyBagItem): void => {
    if (sp.charges > 1) {
      sp.charges -= 1;
      const locked: SpecialtyBagItem = {
        ...sp,
        id: uniqueSpecialtyId(st.specialties, `${sp.id}-cab-${cabinetUid8()}`),
        charges: 1,
        lockedInCabinet: true,
      };
      st.specialties.push(locked);
      sp.lockedInCabinet = false;
      e.sourceId = locked.id;
      referencedSpec.add(locked.id);
    } else {
      sp.lockedInCabinet = true;
      e.sourceId = sp.id;
      referencedSpec.add(sp.id);
      if (sp.nonResellable) e.nonResellable = true;
    }
  };
  const honorSouvenirs = honor.filter((e) => e.kind === 'souvenir');
  const assignedSpec = new Set<HonorCabinetEntry>();
  /* 5a 新格式显式 sourceId 精确绑定（不再被同款锁定件抢占，保证二次重载稳定）。 */
  for (const e of honorSouvenirs) {
    if (!e.sourceId) continue;
    const sp = st.specialties.find((x) => x.id === e.sourceId && !referencedSpec.has(x.id));
    if (sp) { bindSpecialty(e, sp); assignedSpec.add(e); }
  }
  /* 5b 老档：按「已锁唯一证据 → 精确未锁实例 → 同款唯一未锁」顺序绑定，歧义留悬空不造物。 */
  const claimedByOtherSlot = (self: HonorCabinetEntry, spId: string): boolean => honorSouvenirs
    .some((o) => o !== self && (o.sourceId ?? o.id) === spId);
  for (const e of honorSouvenirs) {
    if (assignedSpec.has(e)) continue;
    const ref = e.sourceId ?? e.id;
    const old = ref.trim().toLowerCase();
    if (retired.has(old)) {
      // 只在原组内认领，题名、目录和绑定有矛盾就保留展位，禁止按后来剩下的同名物重绑。
      const title = specTitleName(e.title);
      const group = (repaired.get(old) ?? []).filter(x => x.category === 'souvenir'
        && (!title || title === x.name) && (!e.catalogId || e.catalogId === x.catalogId)
        && (!e.nonResellable || x.nonResellable));
      const locked = group.filter(x => x.lockedInCabinet);
      const candidates = locked.length ? locked : group;
      if (candidates.length === 1 && !referencedSpec.has(candidates[0].id)) bindSpecialty(e, candidates[0]);
      continue;
    }
    let sp = st.specialties.find((x) => x.id === ref && x.lockedInCabinet && !referencedSpec.has(x.id));
    if (!sp) {
      const cands = st.specialties.filter((x) => x.lockedInCabinet && !referencedSpec.has(x.id)
        && !claimedByOtherSlot(e, x.id) && specMatchesEntry(x, e));
      if (cands.length === 1) sp = cands[0];
    }
    if (!sp) sp = st.specialties.find((x) => x.id === ref && !referencedSpec.has(x.id));
    if (!sp) {
      const cands = st.specialties.filter((x) => !x.lockedInCabinet && !referencedSpec.has(x.id)
        && !claimedByOtherSlot(e, x.id) && specMatchesEntry(x, e));
      if (cands.length === 1) sp = cands[0];
    }
    if (sp) { bindSpecialty(e, sp); assignedSpec.add(e); }
  }

  /* 5c 清除重复/失效引用：老档两格同指唯一实物时只保留首格有效绑定，其余展位与底层实物脱钩。 */
  const detachDupRefs = <T extends { id: string }>(items: T[], kind: 'work_output' | 'souvenir'): void => {
    const seen = new Set<string>();
    for (const e of [...honor, ...neighbor]) {
      if (e.kind !== kind || !e.sourceId) continue;
      const ref = e.sourceId;
      if (kind === 'souvenir' && retired.has(ref.trim().toLowerCase())) continue;
      if (seen.has(ref) || !items.some((x) => x.id === ref)) {
        delete e.sourceId;
        continue;
      }
      seen.add(ref);
    }
  };
  detachDupRefs(st.workOutputs, 'work_output');
  detachDupRefs(st.specialties, 'souvenir');

  /* ⑥ 扫描完所有柜格后：未被任何柜格引用的残留错锁一律解除（无死锁、无重复 ID）。 */
  const unresolved = honorSouvenirs.filter(e => retired.has((e.sourceId ?? e.id).trim().toLowerCase()));
  for (const x of st.specialties) {
    if (x.lockedInCabinet && !referencedSpec.has(x.id) && !unresolved.some(e => specMatchesEntry(x, e))) x.lockedInCabinet = false;
  }
  for (const x of st.workOutputs) if (x.lockedInCabinet && !referencedWork.has(x.id)) x.lockedInCabinet = false;

  /* ⑦ 展格 ID 去重（老档重复 ID 另给后缀，底层 sourceId 不动）。 */
  const seen = new Set<string>();
  for (const e of [...honor, ...neighbor]) {
    if (seen.has(e.id)) e.id = `${e.id}-${cabinetUid8()}`;
    seen.add(e.id);
  }

  /* ⑥ 迁移完成后再做 mood 兜底重算（修复过早计算）。 */
  if (!Number.isFinite(st.mood)) {
    st.mood = computeTotalMood(st.moodFacets, computeMoodBaselineOpts(st, true));
  }
}

function normSkillMap(v: unknown): Partial<Record<SkillDomain, number>> {
  if (!v || typeof v !== 'object' || Array.isArray(v)) return {};
  const out: Partial<Record<SkillDomain, number>> = {};
  for (const k of Object.keys(SKILL_DOMAIN_LABEL) as SkillDomain[]) {
    const n = Number((v as Record<string, unknown>)[k]);
    if (Number.isFinite(n) && n > 0) out[k] = clamp100(n);
  }
  return out;
}

function normIntMap(v: unknown): Partial<Record<SkillDomain, number>> {
  if (!v || typeof v !== 'object' || Array.isArray(v)) return {};
  const out: Partial<Record<SkillDomain, number>> = {};
  for (const k of Object.keys(SKILL_DOMAIN_LABEL) as SkillDomain[]) {
    const n = Math.round(Number((v as Record<string, unknown>)[k]));
    if (Number.isFinite(n) && n > 0) out[k] = n;
  }
  return out;
}

function normShift(v: unknown): ShiftState | null {
  if (!v || typeof v !== 'object' || Array.isArray(v)) return null;
  const o = v as Partial<ShiftState>;
  if (typeof o.jobId !== 'string' || !o.jobId || typeof o.startedAt !== 'string') return null;
  return {
    jobId: o.jobId,
    label: String(o.label ?? o.jobId),
    vehicleId: String(o.vehicleId ?? ''),
    rentPaid: Math.max(0, Number(o.rentPaid) || 0),
    startedAt: o.startedAt,
    minutes: Math.max(1, Number(o.minutes) || 240),
    ordersDone: Math.max(0, Math.round(Number(o.ordersDone) || 0)),
    ordersMissed: Math.max(0, Math.round(Number(o.ordersMissed) || 0)),
    earnedSoFar: Math.max(0, Math.round(Number(o.earnedSoFar) || 0)),
  };
}

function normPendingCraft(p: PendingCraft | undefined, id: string | undefined): PendingCraft | undefined {
  if (!p || typeof p !== 'object') return;
  const common = {
    refundCash: Number.isFinite(p.refundCash) ? Math.max(0, Number(p.refundCash)) : 0,
    refundItems: normPantry(p.refundItems),
    aliases: Array.isArray(p.aliases) ? p.aliases.filter((a) => typeof a === 'string') : [],
  };
  if (id === 'workbench' && p.kind === 'work_output') {
    const [item] = normWorkOutputs([p.workOutput]);
    if (!item) return;
    return {
      ...common, kind: p.kind, label: item.name, workOutput: { ...item, count: 1 },
      knowledgeDomain: KNOWLEDGE_DOMAINS.includes(p.knowledgeDomain) ? p.knowledgeDomain : 'general',
      efficiency: Number.isFinite(p.efficiency) ? p.efficiency : 0,
    };
  }
  if (id === 'cook' && p.kind === 'cooked_dish') {
    const [item] = normCookedDishes([p.cookedDish], restoreBlueprint);
    if (!item) return;
    const { id: _id, ...cookedDish } = item;
    return {
      ...common, kind: p.kind, label: item.name, cookedDish,
      cuisineId: p.cuisineId ? findCuisine(p.cuisineId)?.id : undefined,
      fitnessGain: Number.isFinite(p.fitnessGain) ? p.fitnessGain : 0,
      knowledgeGain: Number.isFinite(p.knowledgeGain) ? p.knowledgeGain : 0.08,
      funBonus: normalizeMoodBonus(p.funBonus),
    };
  }
}

function normFarmChore(c: FarmChore | undefined, from: number, until: number): FarmChore | undefined {
  if (!c || (c.domain !== 'farm' && c.domain !== 'ranch')
    || !Object.hasOwn(CHORE_LABELS[c.domain], c.op) || !Array.isArray(c.steps) || !c.steps.length) return;
  const steps: FarmChore['steps'] = [];
  let last = from;
  for (const s of c.steps) {
    if (!s || typeof s.targetId !== 'string' || !s.targetId || !Number.isFinite(s.doneAtMs)
      || s.doneAtMs <= last || s.doneAtMs > until || typeof s.done !== 'boolean') return;
    const payload = s.payload && typeof s.payload === 'object' && !Array.isArray(s.payload) ? s.payload : undefined;
    steps.push({ targetId: s.targetId, label: String(s.label || s.targetId), doneAtMs: s.doneAtMs, done: s.done, payload });
    last = s.doneAtMs;
  }
  if (last !== until) return;
  const settled = steps.filter((s) => s.done).length;
  return {
    domain: c.domain, op: c.op, steps, totalCount: steps.length,
    doneCount: Math.min(settled, Math.max(0, Math.floor(Number(c.doneCount) || 0))),
    summaryLines: Array.isArray(c.summaryLines) ? c.summaryLines.filter((l) => typeof l === 'string') : [],
    ...(Array.isArray(c.harvestedLines) && c.harvestedLines.length
      ? { harvestedLines: c.harvestedLines.filter((l) => typeof l === 'string' && l.trim().length > 0).slice(-30) }
      : {}),
  };
}

function normHobbyTask(raw: unknown): HobbyTask | undefined {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return undefined;
  const o = raw as Record<string, unknown>;
  const taskId = typeof o.taskId === 'string' ? o.taskId.trim().slice(0, 160) : '';
  const hobbyId = isHobbyId(o.hobbyId) ? o.hobbyId : null;
  const action = o.action === 'outing' || o.action === 'shop' ? o.action : null;
  const venueId = typeof o.venueId === 'string' ? o.venueId.trim().slice(0, 80) : '';
  if (!taskId || !hobbyId || !action || !venueId) return undefined;
  const lootItem = typeof o.lootItem === 'string' ? o.lootItem.trim().slice(0, 80) : '';
  const settledRaw = Number(o.settledAtMs);
  return {
    taskId,
    hobbyId,
    action,
    venueId,
    ...(lootItem ? { lootItem } : {}),
    ...(Number.isFinite(settledRaw) && settledRaw > 0 ? { settledAtMs: Math.round(settledRaw) } : {}),
  };
}

function normPendingMeal(raw: unknown): PendingMealReward | undefined {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return undefined;
  const o = raw as Record<string, unknown>;
  const out: PendingMealReward = {};
  if (o.mealBuff && typeof o.mealBuff === 'object' && !Array.isArray(o.mealBuff)) {
    const mb = o.mealBuff as Record<string, unknown>;
    const tier = mb.tier === 'feast' ? 'feast' : mb.tier === 'chef' ? 'chef' : mb.tier === 'simple' ? 'simple' : null;
    const quality = mb.quality === 'common' || mb.quality === 'good' || mb.quality === 'fine' || mb.quality === 'exquisite' ? mb.quality : null;
    if (typeof mb.recipeId === 'string' && mb.recipeId && typeof mb.name === 'string' && mb.name && tier && quality) {
      let mealAllocation: PendingMealReward['mealBuff'] extends infer T ? T extends { mealAllocation?: infer A } ? A : never : never;
      if (mb.mealAllocation && typeof mb.mealAllocation === 'object' && !Array.isArray(mb.mealAllocation)) {
        const total = getMealMatrixEntry(mealTierFromRecipeTier(tier), normalizeMealQuality(quality)).totalPoints;
        const v = validateMealAllocation(mb.mealAllocation, total);
        if (v.ok) mealAllocation = v.allocations;
      }
      const profile = mb.profile as NonNullable<PendingMealReward['mealBuff']>['profile'];
      const validProfile = mb.recipeId.startsWith('bp:') && Array.isArray(profile?.affinities)
        && profile.affinities.length <= 2 && profile.affinities.every(d => MEAL_DIMENSIONS.includes(d))
        && ['wok_hearty', 'nourishing_stew', 'artisan_feast'].includes(profile.flavorFamily ?? '');
      out.mealBuff = {
        ...(validProfile ? { profile } : {}),
        recipeId: mb.recipeId,
        name: mb.name,
        tier,
        quality,
        ...(typeof mb.cuisineId === 'string' && mb.cuisineId ? { cuisineId: mb.cuisineId as CuisineId } : {}),
        ...(mealAllocation ? { mealAllocation } : {}),
      };
    }
  }
  if (o.moodFacetsDelta && typeof o.moodFacetsDelta === 'object' && !Array.isArray(o.moodFacetsDelta)) {
    const m: Partial<Record<'cozy' | 'focus' | 'pride' | 'fatigue' | 'gloom', number>> = {};
    for (const k of ['cozy', 'focus', 'pride', 'fatigue', 'gloom'] as const) {
      const v = Number((o.moodFacetsDelta as Record<string, unknown>)[k]);
      if (Number.isFinite(v) && v !== 0) m[k] = v;
    }
    if (Object.keys(m).length) out.moodFacetsDelta = m;
  }
  if (Array.isArray(o.moodletSpecs)) {
    const specs = o.moodletSpecs.filter((x): x is { source: string; text: string; kind: 'good' | 'bad'; hours: number } => {
      if (!x || typeof x !== 'object') return false;
      const r = x as Record<string, unknown>;
      return typeof r.source === 'string' && typeof r.text === 'string' && (r.kind === 'good' || r.kind === 'bad') && Number.isFinite(Number(r.hours));
    }).map((x) => ({ source: x.source, text: x.text, kind: x.kind, hours: Math.max(0, Number(x.hours) || 0) }));
    if (specs.length) out.moodletSpecs = specs;
  }
  if (o.clearBadMood === true) out.clearBadMood = true;
  if (o.clearFishSurplus === true) out.clearFishSurplus = true;
  if (o.dumplingApplied === true) out.dumplingApplied = true;
  for (const k of ['extraEnergyGain', 'extraFun'] as const) {
    const v = Number(o[k]);
    if (Number.isFinite(v) && v > 0) out[k] = v;
  }
  if (typeof o.festivalNote === 'string' && o.festivalNote) out.festivalNote = o.festivalNote;
  if (o.dumplingFortune === 'coin' || o.dumplingFortune === 'sweet' || o.dumplingFortune === 'plain') out.dumplingFortune = o.dumplingFortune;
  if (typeof o.festivalEgg === 'string' && o.festivalEgg) out.festivalEgg = o.festivalEgg;
  if (o.fishSurplus && typeof o.fishSurplus === 'object' && !Array.isArray(o.fishSurplus)) {
    const f = o.fishSurplus as Record<string, unknown>;
    const quality = f.quality === 'common' || f.quality === 'good' || f.quality === 'fine' || f.quality === 'exquisite' ? f.quality : null;
    if (typeof f.dateKey === 'string' && typeof f.dishName === 'string' && quality) {
      out.fishSurplus = { dateKey: f.dateKey, dishName: f.dishName, quality };
    }
  }
  if (typeof o.atHome === 'boolean') out.atHome = o.atHome;
  if (Array.isArray(o.memoryTexts)) {
    const texts = o.memoryTexts.filter((x): x is string => typeof x === 'string' && x.length > 0);
    if (texts.length) out.memoryTexts = texts;
  }
  return out;
}

function normPendingConsume(raw: unknown): PendingConsumeReward | undefined {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return undefined;
  const o = raw as Record<string, unknown>;
  const out: PendingConsumeReward = {};
  for (const k of ['foodGain', 'funGain', 'energyGain', 'energyBoost', 'knowGain'] as const) {
    const v = Number(o[k]);
    if (Number.isFinite(v) && v > 0) out[k] = v;
  }
  if (o.skipEnergyBoost === true) out.skipEnergyBoost = true;
  if (o.moodFacetsDelta && typeof o.moodFacetsDelta === 'object' && !Array.isArray(o.moodFacetsDelta)) {
    const m: Partial<MoodFacets> = {};
    for (const k of ['cozy', 'focus', 'pride', 'fatigue', 'gloom'] as const) {
      const v = Number((o.moodFacetsDelta as Record<string, unknown>)[k]);
      if (Number.isFinite(v) && v !== 0) m[k] = v;
    }
    if (Object.keys(m).length) out.moodFacetsDelta = m;
  }
  if (o.buff && typeof o.buff === 'object' && !Array.isArray(o.buff)) {
    const b = o.buff as Record<string, unknown>;
    const validSlots = new Set(['wear_carry', 'aroma_drink', 'media_read', 'care_agri']);
    if (typeof b.buffId === 'string' && b.buffId && typeof b.slot === 'string' && validSlots.has(b.slot) && Number.isFinite(Number(b.durationHours))) {
      const mods: Record<string, number> = {};
      if (b.modifiers && typeof b.modifiers === 'object' && !Array.isArray(b.modifiers)) {
        for (const [mk, mv] of Object.entries(b.modifiers as Record<string, unknown>)) {
          const n = Number(mv);
          if (/^[a-zA-Z0-9_]{1,40}$/.test(mk) && Number.isFinite(n)) mods[mk] = n;
        }
      }
      out.buff = {
        buffId: b.buffId,
        slot: b.slot as WorkbenchItemEffect['buff'] extends infer T ? T extends { slot: infer S } ? S : never : never,
        ...(typeof b.stackKey === 'string' && b.stackKey ? { stackKey: b.stackKey as NonNullable<NonNullable<WorkbenchItemEffect['buff']>['stackKey']> } : {}),
        durationHours: Math.max(0.25, Math.min(120, Number(b.durationHours))),
        summary: typeof b.summary === 'string' ? b.summary : '',
        modifiers: mods,
        ...(b.buffAlreadyQualityScaled === true ? { buffAlreadyQualityScaled: true } : {}),
      };
    }
  }
  if (o.buffQuality === 'common' || o.buffQuality === 'good' || o.buffQuality === 'fine' || o.buffQuality === 'exquisite') out.buffQuality = o.buffQuality;
  if (typeof o.buffSourceItemId === 'string' && o.buffSourceItemId) out.buffSourceItemId = o.buffSourceItemId;
  if (typeof o.buffItemName === 'string' && o.buffItemName) out.buffItemName = o.buffItemName;
  if (o.knowledgeProgress && typeof o.knowledgeProgress === 'object' && !Array.isArray(o.knowledgeProgress)) {
    const kp = o.knowledgeProgress as Record<string, unknown>;
    if (Number.isFinite(Number(kp.amount)) && typeof kp.domain === 'string' && KNOWLEDGE_DOMAINS.includes(kp.domain as KnowledgeDomain)) {
      out.knowledgeProgress = {
        amount: Math.max(0, Number(kp.amount)),
        domain: kp.domain as KnowledgeDomain,
        efficiency: Number.isFinite(Number(kp.efficiency)) ? Number(kp.efficiency) : 0,
      };
    }
  }
  if (o.skillExp && typeof o.skillExp === 'object' && !Array.isArray(o.skillExp)) {
    const se = o.skillExp as Record<string, unknown>;
    if (Number.isFinite(Number(se.amount)) && typeof se.domain === 'string' && Object.hasOwn(SKILL_DOMAIN_LABEL, se.domain)) {
      out.skillExp = { domain: se.domain as SkillDomain, amount: Math.max(0, Number(se.amount)) };
    }
  }
  if (o.moodlet && typeof o.moodlet === 'object' && !Array.isArray(o.moodlet)) {
    const mo = o.moodlet as Record<string, unknown>;
    if (typeof mo.source === 'string' && typeof mo.text === 'string' && Number.isFinite(Number(mo.hours))) {
      out.moodlet = { source: mo.source, text: mo.text, hours: Math.max(0, Number(mo.hours)) };
    }
  }
  if (o.farmBoost === 'fertilizer' || o.farmBoost === 'fish_bait' || o.farmBoost === 'fert_compost' || o.farmBoost === 'feed_grain_mix') {
    out.farmBoost = o.farmBoost;
    if (typeof o.farmBoostItemName === 'string') out.farmBoostItemName = o.farmBoostItemName;
    if (Number.isFinite(Number(o.farmBoostMaterialCost))) out.farmBoostMaterialCost = Math.max(1, Number(o.farmBoostMaterialCost));
  }
  if (typeof o.atHome === 'boolean') out.atHome = o.atHome;
  if (Array.isArray(o.memoryTexts)) {
    const texts = o.memoryTexts.filter((x): x is string => typeof x === 'string' && x.length > 0);
    if (texts.length) out.memoryTexts = texts;
  }
  return out;
}

function normPendingUsageReceipt(raw: unknown): PendingUsageReceipt | undefined {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return undefined;
  const o = raw as Record<string, unknown>;
  if (o.source !== 'shop' && o.source !== 'stall') return undefined;
  if (typeof o.orderId !== 'string' || !o.orderId.trim()) return undefined;
  return {
    owner: typeof o.owner === 'string' ? o.owner : '',
    source: o.source,
    orderId: o.orderId.trim(),
    itemName: typeof o.itemName === 'string' ? o.itemName : '',
    ...(typeof o.makerName === 'string' && o.makerName ? { makerName: o.makerName } : {}),
    ...(typeof o.itemId === 'string' && o.itemId ? { itemId: o.itemId } : {}),
  };
}

function normActivity(a: unknown, now: Date): ActiveTask | null {
  if (!a || typeof a !== 'object') return null;
  const o = a as Partial<ActiveTask>;
  const f = Date.parse(String(o.from ?? ''));
  const u = Date.parse(String(o.until ?? ''));
  if (!Number.isFinite(f) || !Number.isFinite(u) || u <= f || f > now.getTime()) return null;
  if (o.kind !== 'act' && o.kind !== 'work') return null;
  const pendingCraft = o.kind === 'act' ? normPendingCraft(o.pendingCraft, o.id) : undefined;
  const farmChore = o.kind === 'act' && o.id === 'farm_chore' ? normFarmChore(o.farmChore, f, u) : undefined;
  if ((o.pendingCraft && !pendingCraft) || (o.id === 'farm_chore' && !farmChore)) return null;
  const rawMeal = o.pendingMeal;
  const rawConsume = o.pendingConsume;
  const bothPayloads = Boolean(rawMeal && typeof rawMeal === 'object' && rawConsume && typeof rawConsume === 'object');
  const pendingMeal = !bothPayloads && o.kind === 'act' && (o.id === 'cook' || o.id === 'eat') && !pendingCraft
    ? normPendingMeal(rawMeal) : undefined;
  const pendingConsume = !bothPayloads && o.kind === 'act' && (o.id === 'workbench' || o.id === 'snack_drink') && !pendingCraft
    ? normPendingConsume(rawConsume) : undefined;
  const pendingUsageReceipt = o.kind === 'act' && !pendingCraft && (o.id === 'eat' || o.id === 'snack_drink' || o.id === 'workbench')
    ? normPendingUsageReceipt(o.pendingUsageReceipt) : undefined;
  const workStreetMods = o.kind === 'work' && o.workStreetMods ? normStreetMods(o.workStreetMods) : undefined;
  return {
    kind: o.kind,
    id: String(o.id ?? ''),
    label: String(o.label ?? ''),
    from: String(o.from),
    until: String(o.until),
    minutes: Math.max(1, Number(o.minutes) || Math.round((u - f) / 60_000)),
    perMin: (o.perMin && typeof o.perMin === 'object') ? o.perMin : {},
    knowPerMin: Number.isFinite(Number(o.knowPerMin)) ? Number(o.knowPerMin) : 0,
    fitPerMin: Number.isFinite(Number(o.fitPerMin)) ? Number(o.fitPerMin) : 0,
    costPerMin: Number.isFinite(Number(o.costPerMin)) ? Number(o.costPerMin) : 0,
    costAcc: Number.isFinite(Number(o.costAcc)) ? Number(o.costAcc) : 0,
    costPaid: Number.isFinite(Number(o.costPaid)) ? Number(o.costPaid) : 0,
    ...(Number.isFinite(Number(o.costPaidOwn)) && Number(o.costPaidOwn) > 0 ? { costPaidOwn: round2(Number(o.costPaidOwn)) } : {}),
    ...(Number.isFinite(Number(o.costPaidAllowance)) && Number(o.costPaidAllowance) > 0 ? { costPaidAllowance: round2(Number(o.costPaidAllowance)) } : {}),
    ...(o.walletScope === 'own_only' ? { walletScope: 'own_only' as const } : {}),
    ...(typeof o.curiosityReservationId === 'string' && o.curiosityReservationId
      ? { curiosityReservationId: o.curiosityReservationId.slice(0, 120) } : {}),
    ...(typeof o.curiosityOriginDateKey === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(o.curiosityOriginDateKey)
      ? { curiosityOriginDateKey: o.curiosityOriginDateKey } : {}),
    ...(typeof o.curiositySpendKey === 'string' && o.curiositySpendKey
      ? { curiositySpendKey: o.curiositySpendKey.slice(0, 160) } : {}),
    ...(o.noAutoFinish === true ? { noAutoFinish: true } : {}),
    ...(o.coopMealSocial && typeof o.coopMealSocial === 'object'
      && typeof (o.coopMealSocial as any).opId === 'string' && typeof (o.coopMealSocial as any).dateKey === 'string'
      ? { coopMealSocial: { opId: String((o.coopMealSocial as any).opId).slice(0, 120), dateKey: String((o.coopMealSocial as any).dateKey) } }
      : {}),
    ...(o.kind === 'work' && o.workPay == null ? {} : { workPay: Number.isFinite(Number(o.workPay)) ? Number(o.workPay) : 0 }),
    workTier: o.workTier,
    ...(typeof o.workPrevLastAt === 'string' ? { workPrevLastAt: o.workPrevLastAt } : {}),
    ...(isValidDayKey(o.workStartedDay) ? { workStartedDay: o.workStartedDay } : {}),
    ...(Number.isFinite(Number(o.workMaterialPaid)) && Number(o.workMaterialPaid) > 0
      ? { workMaterialPaid: Math.round(Number(o.workMaterialPaid)) }
      : {}),
    ...(workStreetMods && Object.keys(workStreetMods).length > 0 ? { workStreetMods } : {}),
    ...(o.workSharedRental && typeof o.workSharedRental === 'object'
      && typeof o.workSharedRental.equipId === 'string' && o.workSharedRental.equipId
      && Number.isFinite(Number(o.workSharedRental.fee)) && Number(o.workSharedRental.fee) > 0
      ? {
          workSharedRental: {
            equipId: String(o.workSharedRental.equipId),
            venueName: String(o.workSharedRental.venueName || '共享场地'),
            fee: Math.round(Number(o.workSharedRental.fee)),
          },
        }
      : {}),
    ...(Number.isFinite(Number(o.workOwnedGearBonus)) && Number(o.workOwnedGearBonus) > 0
      ? { workOwnedGearBonus: Math.round(Number(o.workOwnedGearBonus)) }
      : {}),
    ...(pendingCraft ? { pendingCraft } : {}),
    ...(pendingMeal ? { pendingMeal } : {}),
    ...(pendingConsume ? { pendingConsume } : {}),
    ...(pendingUsageReceipt ? { pendingUsageReceipt } : {}),
    ...(farmChore ? { farmChore } : {}),
    ...(o.startedFull === true ? { startedFull: true } : {}),
    ...(o.skipActMoodFacetDelta === true ? { skipActMoodFacetDelta: true } : {}),
    ...(o.certExam && typeof o.certExam === 'object' && typeof o.certExam.cert === 'string' && o.certExam.cert
      ? {
          certExam: {
            cert: String(o.certExam.cert),
            price: Number(o.certExam.price) || 0,
            chance: Number(o.certExam.chance) || 0,
            passed: Boolean(o.certExam.passed),
            ...(typeof o.certExam.moodNote === 'string' && o.certExam.moodNote ? { moodNote: o.certExam.moodNote } : {}),
          },
        }
      : {}),
    ...(o.courseAttend && typeof o.courseAttend === 'object' && typeof o.courseAttend.courseId === 'string' && o.courseAttend.courseId
      ? {
          courseAttend: {
            courseId: String(o.courseAttend.courseId),
            courseName: String(o.courseAttend.courseName || o.courseAttend.courseId),
            domain: (KNOWLEDGE_DOMAINS as readonly string[]).includes(String(o.courseAttend.domain))
              ? (String(o.courseAttend.domain) as KnowledgeDomain)
              : 'general',
            tier: o.courseAttend.tier === 'advanced' ? 'advanced' as CourseTier : 'basic' as CourseTier,
            ...(o.courseAttend.inTrip ? { inTrip: true } : {}),
            ...(typeof o.courseAttend.prevLastAttendDate === 'string' ? { prevLastAttendDate: o.courseAttend.prevLastAttendDate } : {}),
          },
        }
      : {}),
    ...(o.trainCourse && typeof o.trainCourse === 'object' && typeof o.trainCourse.courseId === 'string' && o.trainCourse.courseId
      ? {
          trainCourse: {
            courseId: String(o.trainCourse.courseId),
            name: String(o.trainCourse.name || o.trainCourse.courseId),
            domain: String(o.trainCourse.domain) as SkillDomain,
            price: Number(o.trainCourse.price) || 0,
            expGain: Number(o.trainCourse.expGain) || 12,
            knowGain: Number(o.trainCourse.knowGain) || 3,
            studyMult: Number(o.trainCourse.studyMult) || 1,
            trainMult: Number(o.trainCourse.trainMult) || 1,
          },
        }
      : {}),
    ...(Number.isFinite(Number(o.errandPay)) && Number(o.errandPay) > 0
      ? { errandPay: Math.round(Number(o.errandPay)) }
      : {}),
    ...(typeof o.errandEmployer === 'string' && o.errandEmployer ? { errandEmployer: o.errandEmployer } : {}),
    ...(o.visitNeighbor && typeof o.visitNeighbor === 'object' && typeof o.visitNeighbor.target === 'string' && o.visitNeighbor.target
      ? {
          visitNeighbor: {
            target: String(o.visitNeighbor.target),
            ...(typeof o.visitNeighbor.targetPetId === 'string' && o.visitNeighbor.targetPetId ? { targetPetId: o.visitNeighbor.targetPetId } : {}),
            ...(typeof o.visitNeighbor.street === 'string' && o.visitNeighbor.street ? { street: o.visitNeighbor.street } : {}),
            ...(typeof o.visitNeighbor.giftName === 'string' && o.visitNeighbor.giftName ? { giftName: o.visitNeighbor.giftName } : {}),
            ...(o.visitNeighbor.isRealNeighbor ? { isRealNeighbor: true } : {}),
          },
        }
      : {}),
    ...(normHobbyTask(o.hobbyTask) ? { hobbyTask: normHobbyTask(o.hobbyTask) } : {}),
    mood: o.mood,
    ...(typeof o.scene === 'string' && o.scene ? { scene: o.scene } : {}),
    ...(cleanDynamicDishText(o.props, 40) ? { props: cleanDynamicDishText(o.props, 40) } : {}),
    ...(cleanDynamicDishText(o.dish, 40) ? { dish: cleanDynamicDishText(o.dish, 40) } : {}),
    ...(typeof o.timezone === 'string' && o.timezone.trim() ? { timezone: o.timezone.trim().slice(0, 80) } : {}),
  };
}

/**
 * 老档没有 `asleepFrom`（0.10.2 以前只有 `asleepUntil`）。
 *
 * **不许猜一个起点。** 猜长了是白送精力，猜短了是白扣 —— 两种都比「她醒了」更糟。
 * 能用得上的只有 `updatedAt`：旧版 `applyAct('sleep')` 也会把 `updatedAt` 写成
 * 入睡那一刻，之后每一次 tick 又把它推到最近一次结算点。所以拿它当起点，
 * 只会把这一觉算得**偏短**，不会偏长 —— 宁少不多。
 */
function normAsleepFrom(s: Partial<LifeState>, now: Date): string {
  if (typeof s.asleepFrom === 'string' && s.asleepFrom) {
    const f = Date.parse(s.asleepFrom);
    const u = typeof s.asleepUntil === 'string' ? Date.parse(s.asleepUntil) : NaN;
    /* 起点必须在终点之前，且不能晚于现在 —— 否则这次睡眠不成立。 */
    if (Number.isFinite(f) && Number.isFinite(u) && u > f && f <= now.getTime()) return s.asleepFrom;
    return '';
  }
  const u = typeof s.asleepUntil === 'string' ? Date.parse(s.asleepUntil) : NaN;
  const up = Date.parse(s.updatedAt);
  if (Number.isFinite(u) && u > now.getTime() && Number.isFinite(up) && up < u) {
    return new Date(up).toISOString();
  }
  return '';
}

function normAsleepUntil(s: Partial<LifeState>, now: Date): string {
  if (typeof s.asleepUntil !== 'string' || !s.asleepUntil) return '';
  const u = Date.parse(s.asleepUntil);
  /*
   * 哪怕已经过了醒来时刻，这里也不直接清空 —— 跨关机睡了一整夜时，
   * 必须先保留给随后的 `advance()` 去按睡过的钟点补精力，再由 `advance()` 清空。
   */
  if (!Number.isFinite(u)) return '';
  return normAsleepFrom(s, now) ? s.asleepUntil : '';
}

function num(v: unknown, fallback: number): number {
  const n = Number(v);
  return Number.isFinite(n) ? clamp100(n) : fallback;
}

function arr<T>(v: unknown): T[] {
  return Array.isArray(v) ? (v as T[]) : [];
}

/** 老档里没有 `home` / `job` / `money` 那三格 —— 补齐，别让读面板的地方拿到 undefined。 */
function normHome(v: unknown, now: Date): Home {
  const o = (v ?? {}) as Partial<Home>;
  const tier = (['urban-village', 'old', 'new', 'villa'] as HomeTier[]).includes(o.tier as HomeTier)
    ? (o.tier as HomeTier) : 'urban-village';
  return {
    tenure: o.tenure === 'own' ? 'own' : 'rent',
    tier,
    street: typeof o.street === 'string' ? o.street : '',
    /*
     * **开销跟着档位走，不信档里存的那个数。**
     * 存着的话，改一次价目表，老档还是老价格 —— 而用户在设置里看到的是新价格。
     * 这一条是「事实只有一个来源」的最小版本。
     */
    monthly: HOME_TIER_COST[tier],
    since: typeof o.since === 'string' ? o.since : now.toISOString(),
  };
}

function normLastCompletedWork(v: unknown): LastCompletedWork | null {
  if (!v || typeof v !== 'object' || Array.isArray(v)) return null;
  const o = v as Record<string, unknown>;
  const dayKey = typeof o.dayKey === 'string' ? o.dayKey.trim() : '';
  const source = o.source === 'career' ? 'career' : o.source === 'work' ? 'work' : '';
  const jobName = typeof o.jobName === 'string' ? o.jobName.trim().slice(0, 60) : '';
  const standardNetPay = Math.round(Number(o.standardNetPay));
  if (!isValidDayKey(dayKey) || !source || !jobName || !Number.isFinite(standardNetPay) || standardNetPay < 0) return null;
  const jobId = typeof o.jobId === 'string' ? o.jobId.trim().slice(0, 80) : '';
  const place = o.place === 'home' || o.place === 'destination' || o.place === 'anywhere' ? o.place : undefined;
  return { dayKey, source, jobId, jobName, standardNetPay, ...(place ? { place } : {}) };
}

function normPaidLeaveState(v: unknown): PaidLeaveState | undefined {
  if (!v || typeof v !== 'object' || Array.isArray(v)) return undefined;
  const o = v as Record<string, unknown>;
  const monthKey = typeof o.monthKey === 'string' && /^\d{4}-\d{2}$/.test(o.monthKey.trim()) ? o.monthKey.trim() : '';
  const days = Array.isArray(o.days)
    ? Array.from(new Set(o.days.map((d) => String(d ?? '').trim()).filter(isValidDayKey))).sort().slice(-40)
    : [];
  const rawBoost = Math.round(Number(o.academyBoostUsed) || 0);
  const academyBoostUsed = Math.max(0, Math.min(PAID_LEAVE_MONTHLY_LIMIT, rawBoost));
  const lastBoostedDay = typeof o.lastBoostedDay === 'string' && isValidDayKey(o.lastBoostedDay.trim())
    ? o.lastBoostedDay.trim()
    : undefined;
  if (!monthKey && days.length === 0 && academyBoostUsed === 0 && !lastBoostedDay) return undefined;
  return {
    monthKey,
    days,
    academyBoostUsed,
    ...(lastBoostedDay ? { lastBoostedDay } : {}),
  };
}

function mergeLegacyPaidLeave(job: Job, dlcCareer: DlcCareerState | undefined, todayKey: string): Job {
  const pl = job.paidLeave;
  const dlcLeave = dlcCareer?.leave;
  const dlcDays = Array.isArray(dlcLeave?.leaveDays) ? dlcLeave.leaveDays.filter(isValidDayKey) : [];
  const dlcUsed = Math.max(0, Math.min(5, Math.round(Number(dlcLeave?.usedTotal) || 0)));
  const dlcMonth = typeof dlcLeave?.monthKey === 'string' && /^\d{4}-\d{2}$/.test(dlcLeave.monthKey) ? dlcLeave.monthKey : '';
  if (!pl && dlcDays.length === 0 && dlcUsed === 0) return job;
  const currentMonth = todayKey.slice(0, 7);
  const monthKey = pl?.monthKey && pl.monthKey >= currentMonth ? pl.monthKey : currentMonth;
  const mergedDays = Array.from(new Set([...(pl?.days ?? []), ...dlcDays].filter(isValidDayKey))).sort().slice(-40);
  const plBoost = pl?.monthKey === monthKey ? pl.academyBoostUsed : 0;
  const dlcBoost = dlcMonth === monthKey ? dlcUsed : 0;
  const academyBoostUsed = Math.max(plBoost, dlcBoost);
  return {
    ...job,
    paidLeave: {
      monthKey,
      days: mergedDays,
      academyBoostUsed,
      ...(pl?.lastBoostedDay && isValidDayKey(pl.lastBoostedDay) ? { lastBoostedDay: pl.lastBoostedDay } : {}),
    },
  };
}

function normJob(v: unknown): Job {
  const o = (v ?? {}) as Partial<Job>;
  const certs = Array.isArray(o.certs) ? o.certs.filter((x) => typeof x === 'string') : [];
  const lastCompletedWork = normLastCompletedWork(o.lastCompletedWork);
  const paidLeave = normPaidLeaveState(o.paidLeave);
  return {
    what: typeof o.what === 'string' ? o.what : '',
    id: typeof o.id === 'string' ? o.id : '',
    daily: Number.isFinite(Number(o.daily)) && Number(o.daily) > 0 ? Number(o.daily) : 120,
    certs,
    lastAt: typeof o.lastAt === 'string' ? o.lastAt : '',
    days: Number.isFinite(Number(o.days)) ? Number(o.days) : 0,
    ...(lastCompletedWork ? { lastCompletedWork } : {}),
    ...(paidLeave ? { paidLeave } : {}),
  };
}

function normMoney(v: unknown, now: Date): Money {
  if (!v || typeof v !== 'object') {
    return {
      cash: 3000,
      ownCash: 3000,
      allowanceCash: 0,
      walletVersion: 2,
      earned: 0,
      spent: 0,
      giftedTotal: 0,
      since: now.toISOString(),
    };
  }
  const o = v as Partial<Money>;
  const hasExplicit = Number.isFinite(Number(o.cash))
    || Number.isFinite(Number(o.ownCash))
    || Number.isFinite(Number(o.allowanceCash));
  if (!hasExplicit) {
    return {
      cash: 3000,
      ownCash: 3000,
      allowanceCash: 0,
      walletVersion: 2,
      earned: Math.max(0, round2(Number(o.earned) || 0)),
      spent: Math.max(0, round2(Number(o.spent) || 0)),
      giftedTotal: Math.max(0, Number.isFinite(Number(o.giftedTotal)) ? Number(o.giftedTotal) : 0),
      since: typeof o.since === 'string' ? o.since : now.toISOString(),
    };
  }
  const migrated = migrateWallet(o);
  if (typeof o.cash === 'number' && Number.isFinite(o.cash)) {
    migrated.cash = Math.max(0, round2(o.cash));
    reconcileExternalCashMutation(migrated);
  }
  return {
    ...migrated,
    giftedTotal: Math.max(0, Number.isFinite(Number(o.giftedTotal)) ? Number(o.giftedTotal) : 0),
    since: typeof o.since === 'string' ? o.since : now.toISOString(),
  };
}

/* ------------------------------------------------------------------ */
/* 推进：时间过去了多少，她就缺了多少                                    */
/* ------------------------------------------------------------------ */

export interface CompletedTask {
  finishedAtMs?: number;
  kind: 'act' | 'work';
  id: string;
  label: string;
  costPaid: number;
  costPaidOwn?: number;
  costPaidAllowance?: number;
  /** 闲暇自主消费窗口启动的活动强制隔离零花钱，仅从自有资金 ownCash 扣款。 */
  walletScope?: 'own_only';
  workEarned: number;
  stoppedEarly?: boolean;
  reason?: string;
  gradeLabel?: string;
  gradeText?: string;
  wage?: ShiftPay;
  wageText?: string;
  gradeKind?: 'smash' | 'passable' | 'decent' | 'good' | 'brilliant';
  materialPaid?: number;
  sharedRentalPaid?: number;
  sharedRentalVenue?: string;
  ownedGearBonus?: number;
  shiftSummary?: string;
  errandEmployer?: string;
  loanGarnished?: LoanGarnishResult;
  outputItem?: WorkOutputItem;
  cookedDish?: Pick<CookedDishItem, 'name' | 'qualityLabel'>;
  choreSummary?: string;
  maintainPaid?: number;
  maintainKey?: string;
  maintainLabel?: string;
  maintainNotice?: string;
  streakNotice?: string;
  certResult?: { cert: string; price: number; chance: number; passed: boolean; moodNote?: string };
  certRefunded?: { cert: string; price: number; reason: string };
  /** 活动完成时带出的具体菜名/动态道具（供推送文案透出）。 */
  dish?: string;
  props?: string;
  courseResult?: { courseName: string; domain: KnowledgeDomain; completed: boolean; sessionsLeft: number; pointsGained: number };
  trainResult?: { name: string; domain: SkillDomain; price: number; domainExp: number; knowGain: number };
  visitResult?: { target: string; targetPetId?: string; street?: string; giftName?: string; isRealNeighbor?: boolean };
  scene?: string;
  /** 单 39：爱好场次完工结算回执（按 taskId 幂等）。 */
  hobbyTask?: HobbyTask;
  hobbyResult?: HobbyCompletionResult;
}

export interface AdvanceResult {
  hours: number;
  /** 这一段时间里房租（月供）没凑够。**钱扣到 0 为止，不会变成负数。** */
  rentMissed: boolean;
  /** 这一次扣掉的住的开销。 */
  rent: number;
  /** 本次按本地自然日结算的天数。 */
  rentDays?: number;
  rentPaidOwn?: number;
  rentPaidAllowance?: number;
  rentOwnAfter?: number;
  rentAllowanceAfter?: number;
  farmRentPaid?: number;
  ranchRentPaid?: number;
  dlcSettlement?: SettleDlcEstateResult | null;
  /** 这一次推进里，哪几条从「够」掉进了「低」。按需求分，同一条一小时只报一次。 */
  crossed: VitalKey[];
  /** 这一次推进里，哪几条掉进了「很缺」（CRITICAL = 15）。 */
  critical: VitalKey[];
  /** 这一次推进里，哪几条从「大于 0」掉到了「见底（0）」。单独算一次紧急提醒额度。 */
  bottomed: VitalKey[];
  /** 这次推进里自己好起来的病。 */
  recovered: Condition[];
  /** 这次新得的病。 */
  caught: Condition[];
  /** 这一段时间里她醒了（自然醒、饿醒、或者被叫起来）。没醒就是 null。 */
  woke: WakeResult | null;
  /** 这一段时间里她**真的睡着**了几个小时。醒着推进时是 0。 */
  sleptHours: number;
  /** 这一段时间里刚自然完成（或因缺钱停下）的活动/工作。 */
  completed: CompletedTask[];
  /** 本次实际完成的切片。由世界层按切片时间入账，不等整批结束。 */
  choreSteps?: Array<{ domain: FarmChore['domain']; op: string; targetId: string; label: string; at: number; paid: number; coldChain?: boolean }>;
  /** 农牧帮手本次追补代管汇总（如有雇佣且跨自然日）。 */
  helperRun?: HelperRunSummary | null;
  /** 贷款按日计息、到期扣款与逾期结算。 */
  loanSettlement?: LoanAdvanceSettlement | null;
  /** 离线期间她自己吃了几顿、花了多少（2026-12-05 方案 3）。 */
  selfMeals?: { count: number; paid: number };
  /** 本次推进期间触发临期预警的持证（距月度核验 <=5 天且备考分低于门槛）。 */
  certWarnings?: { cert: string; daysLeft: number; need: number; knowledge: number; domainLabel?: string; domainKnowledge?: number }[];
  /** 本次推进因满 30 天核验未达标被吊销的证书。 */
  certRevoked?: { cert: string; need: number; knowledge: number; domainLabel?: string; domainKnowledge?: number }[];
  /** 本次推进顺利通过 30 天月度复核的证书。 */
  certRenewed?: string[];
  /** 本次推进 30 天月度复核实际扣除的续期费。 */
  certRenewFees?: { cert: string; fee: number }[];
  /** 本次推进 30 天复核通过但手头现金不足暂缓扣费的证书。 */
  certRenewDeferred?: { cert: string; fee: number }[];
  /** 本次推进触发的 72h 摊位自动统购回收。 */
  stallBuybacks?: { stallId: string; itemName: string; qty: number; unitPrice: number; total: number }[];
  /** 本次推进达标的差异化工作周期结算奖金。 */
  cycleBonuses?: { groupKey: string; bonus: number; shiftsDone: number; windowDays: number }[];
  /** 本次推进触发 60h 预警的学识领域。 */
  knowledgeWarnings?: KnowledgeDomain[];
  /** 本次推进到期的报班课程名。 */
  coursesExpired?: string[];
}

export type StallBoothTier = 'free' | 'prime' | 'flagship';

export interface StallBoothState {
  tier: StallBoothTier;
  expiresAt: string;
}

export interface StallBoothTierDef {
  readonly tier: StallBoothTier;
  readonly label: string;
  readonly maxSlots: number;
  readonly fee: number;
  readonly days: number;
  readonly note: string;
}

export const STALL_BOOTH_TIERS: Readonly<Record<StallBoothTier, StallBoothTierDef>> = {
  free: {
    tier: 'free',
    label: '免费公共摊位',
    maxSlots: 3,
    fee: 0,
    days: 0,
    note: '默认档位，同时最多挂 3 个有效摊位',
  },
  prime: {
    tier: 'prime',
    label: '黄金临街摊位',
    maxSlots: 6,
    fee: 120,
    days: 7,
    note: '扩充至 6 个摊位格，租期 7 天（扣自有资金）',
  },
  flagship: {
    tier: 'flagship',
    label: '旗舰专卖铺位',
    maxSlots: 10,
    fee: 260,
    days: 7,
    note: '扩充至 10 个摊位格，租期 7 天（扣自有资金）',
  },
};

export function normStallBooth(raw: unknown, nowMs = Date.now()): StallBoothState {
  if (!raw || typeof raw !== 'object') return { tier: 'free', expiresAt: '' };
  const r = raw as Record<string, unknown>;
  const tierRaw = String(r.tier ?? 'free').trim().toLowerCase();
  const tier: StallBoothTier = tierRaw === 'flagship' ? 'flagship' : (tierRaw === 'prime' ? 'prime' : 'free');
  const exp = typeof r.expiresAt === 'string' ? r.expiresAt.trim() : '';
  if (tier === 'free') return { tier: 'free', expiresAt: '' };
  const expMs = Date.parse(exp);
  if (!Number.isFinite(expMs) || expMs <= nowMs) return { tier: 'free', expiresAt: '' };
  return { tier, expiresAt: new Date(expMs).toISOString() };
}

export function activeStallBooth(state: LifeState, now: Date = new Date()): {
  tier: StallBoothTier;
  label: string;
  maxSlots: number;
  expiresAt: string;
  daysLeft: number;
} {
  const b = normStallBooth(state.stallBooth, now.getTime());
  state.stallBooth = b;
  const def = STALL_BOOTH_TIERS[b.tier];
  const expMs = b.expiresAt ? Date.parse(b.expiresAt) : 0;
  const daysLeft = b.tier === 'free' || !Number.isFinite(expMs)
    ? 0
    : Math.max(0, Math.ceil((expMs - now.getTime()) / 86_400_000));
  return {
    tier: b.tier,
    label: def.label,
    maxSlots: def.maxSlots,
    expiresAt: b.expiresAt,
    daysLeft,
  };
}

export function applyRentStallBooth(
  state: LifeState,
  tierQuery: string,
  now: Date = new Date(),
  opts?: { byUser?: boolean },
): {
  ok: boolean;
  reason?: string;
  tier?: StallBoothTier;
  label?: string;
  maxSlots?: number;
  paid: number;
  expiresAt?: string;
  cash: number;
} {
  const q = String(tierQuery ?? '').trim().toLowerCase();
  /*
   * 退回免费档（2026-12-06 Mr.Q：「免费摊位怎么没了」）。
   *
   * 面板原来只列 prime / flagship 两个付费档 —— 升上去之后就再也回不来，
   * 「免费摊位」四个字只在当前档位胶囊里出现过，从来不是一个可选项。
   *
   * 规则：随时能退回，但**已付的剩余租期不退钱**（这句必须写在回执里，
   * 不然她以为按天折算）。退回后摊位格立刻降到 3，存量摊位不强制下架 ——
   * 那些是真在卖的东西，自动撤掉比超格更糟。
   */
  if (q === 'free' || /免费|公共/.test(q)) {
    const freeDef = STALL_BOOTH_TIERS.free;
    const curNow = activeStallBooth(state, now);
    if (curNow.tier === 'free') {
      return {
        ok: true,
        tier: 'free',
        label: freeDef.label,
        maxSlots: freeDef.maxSlots,
        paid: 0,
        cash: state.money.cash,
        expiresAt: '',
      };
    }
    const forfeit = curNow.daysLeft > 0 ? `剩下的 ${curNow.daysLeft} 天不退钱` : '';
    state.stallBooth = { tier: 'free', expiresAt: '' };
    remember(
      state,
      `${opts?.byUser ? '你在面板上' : ''}把鱼市街摊位从「${curNow.label}」退回了「${freeDef.label}」${forfeit ? `（${forfeit}）` : ''}。`,
      now,
    );
    state.updatedAt = now.toISOString();
    return {
      ok: true,
      ...(forfeit ? { reason: forfeit } : {}),
      tier: 'free',
      label: freeDef.label,
      maxSlots: freeDef.maxSlots,
      paid: 0,
      cash: state.money.cash,
      expiresAt: '',
    };
  }
  let target: Exclude<StallBoothTier, 'free'> | null = null;
  if (q === 'flagship' || /旗舰|专卖|10/.test(q)) target = 'flagship';
  else if (q === 'prime' || /黄金|高级|临街|6/.test(q)) target = 'prime';
  if (!target) {
    return {
      ok: false,
      reason: '可选档位：free（免费公共摊位 · 3格）／prime（黄金临街摊位 · 6格 · ¥120/7天）／flagship（旗舰专卖铺位 · 10格 · ¥260/7天）。',
      paid: 0,
      cash: state.money.cash,
    };
  }
  const def = STALL_BOOTH_TIERS[target];
  const cur = activeStallBooth(state, now);
  if (cur.tier === 'flagship' && target === 'prime') {
    return {
      ok: false,
      reason: `当前「${cur.label}」仍在有效期内（剩余约 ${cur.daysLeft} 天），到期后才能改租较低档位。`,
      paid: 0,
      cash: state.money.cash,
    };
  }
  reconcileExternalCashMutation(state.money);
  const own = state.money.ownCash ?? state.money.cash;
  if (own < def.fee) {
    return {
      ok: false,
      reason: `租用「${def.label}」需要 ${def.fee} 元（仅限自有资金），当前自有资金只有 ${Math.round(own)} 元。`,
      paid: 0,
      cash: state.money.cash,
    };
  }
  const deb = debitWallet(state, { amount: def.fee, scope: 'own_only' });
  if (!deb.ok) {
    return { ok: false, reason: `自有资金不足 ${def.fee} 元。`, paid: 0, cash: state.money.cash };
  }
  const curExpMs = cur.expiresAt ? Date.parse(cur.expiresAt) : 0;
  const baseMs = Number.isFinite(curExpMs) && curExpMs > now.getTime()
    ? curExpMs
    : now.getTime();
  const nextExp = new Date(baseMs + def.days * 86_400_000).toISOString();
  state.stallBooth = { tier: target, expiresAt: nextExp };
  const who = opts?.byUser ? '你在面板上' : '';
  const verb = cur.tier === target ? '续期了' : (cur.tier === 'free' ? '租下了' : '升级到了');
  remember(state, `${who}${verb}鱼市街「${def.label}」（${def.maxSlots} 个摊位格，花 ${def.fee} 元，有效期 7 天）。`, now);
  state.updatedAt = now.toISOString();
  return {
    ok: true,
    tier: target,
    label: def.label,
    maxSlots: def.maxSlots,
    paid: def.fee,
    expiresAt: nextExp,
    cash: state.money.cash,
  };
}

export const VISIT_DURATION_MINUTES = 45;
export const VISIT_DAILY_LIMIT = 2;

export function applyVisitNeighbor(
  state: LifeState,
  opts: {
    target: string;
    targetPetId?: string;
    street?: string;
    giftQuery?: string;
    /** 伴手礼已由 Hub Outbox 预留扣减：只用于收益与展示，绝不再扣一次库存。 */
    giftAlreadyReserved?: string;
    isRealNeighbor?: boolean;
    inTrip?: boolean;
    /** 单 22 复验返修 R1：严格居家判定（非居家时居家家具/展柜心情加成归零）。 */
    strictHome?: boolean;
    /** 单 28 复验返修 R1-残余：睡眠拒绝文案醒来钟点（按她的当地钟算好传入；缺省回退本机钟）。 */
    wakeHm?: string;
  },
  now: Date = new Date(),
): {
  ok: boolean;
  reason?: string;
  target?: string;
  street?: string;
  giftName?: string;
  minutes?: number;
  until?: string;
  todayCount?: number;
} {
  if (isAsleep(state, now)) return { ok: false, reason: asleepRefusal(state, now, '出门串门', opts.wakeHm ? { wakeHm: opts.wakeHm } : undefined) };
  if (isBusy(state, now)) return { ok: false, reason: busyRefusal(state, now, '去串门', opts.wakeHm ? { wakeHm: opts.wakeHm } : undefined) };
  const sickR = sickRefusal(state, now, '出门串门', opts.inTrip);
  if (sickR) return { ok: false, reason: sickR };
  if (state.vitals.energy < 8) {
    return { ok: false, reason: '这会儿实在太困了，先歇会儿或睡一觉再去邻居家串门吧。' };
  }
  const today = localDateKey(now);
  const prevLog = state.visitLog && state.visitLog.date === today
    ? state.visitLog
    : { date: today, count: 0, lastAt: '' };
  if (prevLog.count >= VISIT_DAILY_LIMIT) {
    return { ok: false, reason: `今天已经串了 ${VISIT_DAILY_LIMIT} 次门啦，别老去打扰街坊，明天再约。` };
  }
  const target = String(opts.target ?? '').trim();
  if (!target) return { ok: false, reason: '还没说要去哪位邻居家串门呢。' };

  let giftName = String(opts.giftAlreadyReserved ?? '').trim();
  const giftQ = giftName ? '' : String(opts.giftQuery ?? '').trim();
  if (!giftName && giftQ) {
    // 优先从成品菜格 → 城市特产背包 → 储物篮找 1 份伴手礼
    state.cookedDishes = state.cookedDishes ?? [];
    const dishHit = state.cookedDishes.find((d) => !d.blueprint && d.qty > 0 && (d.name === giftQ || d.name.includes(giftQ) || giftQ.includes(d.name)));
    if (dishHit) {
      dishHit.qty -= 1;
      giftName = dishHit.name;
      state.cookedDishes = state.cookedDishes.filter((d) => d.qty > 0);
    } else {
      state.specialties = state.specialties ?? [];
      const specHit = state.specialties.find((sp) => sp.charges > 0 && !sp.lockedInCabinet && (sp.name === giftQ || sp.name.includes(giftQ) || giftQ.includes(sp.name)));
      if (specHit) {
        specHit.charges -= 1;
        giftName = specHit.name;
        state.specialties = state.specialties.filter((sp) => sp.charges > 0);
      } else {
        const panHit = state.pantry.find((p) => p.qty > 0 && !p.itemId?.startsWith('mat_') && (p.name === giftQ || p.name.includes(giftQ) || giftQ.includes(p.name)));
        if (panHit) {
          panHit.qty -= 1;
          giftName = panHit.name;
          state.pantry = state.pantry.filter((p) => p.qty > 0);
        } else {
          const avail = [
            ...state.cookedDishes.filter((d) => d.qty > 0 && !d.blueprint).map((d) => d.name),
            ...state.specialties.filter((sp) => sp.charges > 0).map((sp) => sp.name),
            ...state.pantry.filter((p) => p.qty > 0 && !p.itemId?.startsWith('mat_')).map((p) => p.name),
          ].slice(0, 8);
          return {
            ok: false,
            reason: avail.length
              ? `手头没找到「${giftQ}」可当伴手礼；现在可带上门的有：${avail.join('、')}（也可以不填 gift 空手去串门）。`
              : `手头眼下没有「${giftQ}」可当伴手礼，直接不填 gift 就能空手去邻居家喝茶串门。`,
          };
        }
      }
    }
  }

  const minutes = VISIT_DURATION_MINUTES;
  const from = now.toISOString();
  const until = new Date(now.getTime() + minutes * 60_000).toISOString();
  const street = String(opts.street ?? '').trim();
  const scene = street ? `${street} · ${target}家` : `${target}家`;
  const socialTotal = giftName ? 36 : 28;
  const funTotal = giftName ? 18 : 14;
  state.activity = {
    kind: 'act',
    id: 'visit_neighbor',
    label: `去${target}家串门`,
    from,
    until,
    minutes,
    perMin: {
      social: socialTotal / minutes,
      fun: funTotal / minutes,
      energy: -4 / minutes,
    },
    mood: {
      text: giftName ? `带了${giftName}去${target}家串门聊得很热络` : `去${target}家串门喝茶聊了会儿天`,
      kind: 'good',
      hours: giftName ? 5 : 4,
    },
    scene,
    visitNeighbor: {
      target,
      ...(opts.targetPetId ? { targetPetId: opts.targetPetId } : {}),
      ...(street ? { street } : {}),
      ...(giftName ? { giftName } : {}),
      ...(opts.isRealNeighbor ? { isRealNeighbor: true } : {}),
    },
  };
  stampActivityZone(state);
  state.visitLog = { date: today, count: prevLog.count + 1, lastAt: from };
  state.moodFacets = applyMoodFacetDelta(state.moodFacets ?? defaultMoodFacets(), {
    cozy: giftName ? 3 : 2,
    gloom: -2,
  });
  /* 与其余 9 处重算口径一致：家具称号与荣誉展柜的心情加成不能被串门顺手清掉。 */
  const hbVisit = state.homeDecor ? computeHomePassiveBonuses(state.homeDecor, undefined, { atHome: opts.strictHome !== false }) : null;
  state.mood = computeTotalMood(state.moodFacets, {
    comfortTitleBonus: hbVisit?.comfortTitleMoodBonus ?? 0,
    cabinetBonus: hbVisit?.cabinetMoodBonus ?? 0,
    neighborCollectionBonus: hbVisit?.neighborCollectionBonus ?? 0,
  });
  state.updatedAt = from;
  return {
    ok: true,
    target,
    street,
    ...(giftName ? { giftName } : {}),
    minutes,
    until,
    todayCount: state.visitLog.count,
  };
}

/**
 * 下架/撤摊时把**没卖出去的那几份**退回仓里（2026-12-11 Mr.Q：「下架商品得退回仓库，不能凭空消失」）。
 *
 * ## 原来的错法
 *
 * `markStallRecordDelisted()` 只做一件事：`rec.stock = 0`。于是「挂了 5 份、卖掉 2 份、
 * 剩下 3 份撤摊」这三份既不回储物篮、也不回成品菜格和作品仓 —— 凭空蒸发，
 * 而摆摊那一刻是真扣了她的原料、成品菜和备料的。
 *
 * ## 退法
 *
 * 摆摊时按实际扣减顺序（成品菜 → 作品仓 → 特产 → 储物篮）记了来源快照，
 * 这里**倒着退**（后拿走的先退），退的是原来那一样东西、原来那份成本。
 * 现做现批的部分本来就来自早市，没有存货可退 —— 如实报出来，不假装退过。
 */

/**
 * 旧摊位记录（没有来源快照）的补救。
 *
 * 挂摊那一刻货已经从池子里取走，位置却没写下来 —— **原件找不回来**，
 * 只能拿记录上还剩的信息做两件事：
 *   ① 池子里还留着同名同类条目 → 按名称并回去（那就是同一件东西，数量补上）；
 *   ② 没有同名条目 → 按 `unitCost × qty` 折成自有资金，回执如实说「折价补偿」。
 * 两样都没有（成本为 0 且无同名库存）→ 什么都不补，让调用方报「找不回」。
 */
function compensateLegacyStallStock(
  state: LifeState,
  rec: StallRecord,
  qty: number,
  now: Date,
): { merged: number; refunded: number; refundedQty: number; summary: string } {
  const name = String(rec?.item ?? '').trim();
  if (!name || qty <= 0) return { merged: 0, refunded: 0, refundedQty: 0, summary: '' };

  const wo = (state.workOutputs ?? []).find((x) => x.name === name && !x.blueprint);
  if (wo) {
    for (let k = 0; k < qty; k++) {
      addWorkOutput(state.workOutputs, {
        jobId: wo.jobId,
        jobName: wo.jobName,
        domain: wo.domain,
        name: wo.name,
        quality: wo.quality,
        qualityLabel: wo.qualityLabel,
        value: wo.value,
        createdAt: now.toISOString(),
        ...(wo.nonResellable ? { nonResellable: true } : {}),
      });
    }
    return { merged: qty, refunded: 0, refundedQty: 0, summary: `作品仓「${name}」×${qty}（按名称并回）` };
  }

  const dish = (state.cookedDishes ?? []).find((x) => x.name === name && !x.blueprint);
  if (dish) {
    dish.qty += qty;
    return { merged: qty, refunded: 0, refundedQty: 0, summary: `成品菜「${name}」×${qty}（按名称并回）` };
  }

  const pan = (state.pantry ?? []).find((x) => x.name === name);
  if (pan) {
    pan.qty += qty;
    return { merged: qty, refunded: 0, refundedQty: 0, summary: `储物篮「${name}」×${qty}（按名称并回）` };
  }

  const unitCost = Math.max(0, Math.round(Number(rec.unitCost) || 0));
  const amount = Math.round(unitCost * qty);
  if (amount > 0) {
    creditWallet(state, amount, 'own', { countAsEarned: true });
    return { merged: 0, refunded: amount, refundedQty: qty, summary: `按记录成本 ¥${amount} 折价补偿` };
  }
  return { merged: 0, refunded: 0, refundedQty: 0, summary: '' };
}

export function returnStallUnsoldStock(
  state: LifeState,
  rec: StallRecord,
  now: Date,
): {
  returned: number;
  unreturnable: number;
  summary: string;
  alreadySettled?: boolean;
  /** 这一摊是**快照机制上线前**挂的旧记录 —— 原件位置当时没记，找不回来。 */
  noSnapshot?: boolean;
  /** 折成自有资金补偿的金额（旧记录、又没有同名库存可并回时才走这条）。 */
  refunded?: number;
} {
  /*
   * 这一笔已经结算过了（2026-12-11 复核挖出来的）。
   *
   * `returnedAt` 原来**只写不读** —— 没有任何守卫。只要来源快照还有余量、`stock` 又被
   * 别的路径写回正数，同一个摊位就能再退一次：摆 5 份、卖掉 3 份、下架退 2 份（快照剩 3），
   * 再把 `stock` 写回 3，就又能退 3 份 —— 白得一批货。
   *
   * 当时的测试「重复下架不会退第二次」是靠「快照正好耗尽」凑巧过的，把缺的这一道盖住了。
   */
  if (rec.returnedAt) {
    rec.stock = 0;
    return { returned: 0, unreturnable: 0, summary: '', alreadySettled: true };
  }
  const left = Math.max(0, Math.round(Number(rec?.stock) || 0));
  const pools = (rec?.returnItems ?? []).filter((x) => x.qty > 0);
  if (left <= 0 || !pools.length) {
    rec.stock = 0;
    rec.returnedAt = now.toISOString();
    /*
     * 旧摊位记录（来源快照上线之前挂出去的）没有 `returnItems`。
     *
     * 挂摊那一刻货已经从池子里取走了，可"取的是哪一条"没写下来 ——
     * **原件找不回来**。以前这里直接 `returned: 0` 就完事，回执还按「现做/现批」
     * 解释（2026-12-11 反馈：丢的是【臻品】成品，那句"本来就没有存货可退"是错的）。
     *
     * 现在能确定的两件事都做：① 池子里还留着同名同类条目 → 按名称并回去；
     * ② 并不了的，按记录里的成本折成自有资金补偿。两样都如实报出来，不假装退过。
     */
    if (left > 0) {
      /*
       * 先分清两件事（2026-12-11 反馈挖出来的更里一层）：
       * 「现做/现批」和「旧记录缺快照」在数据上长得一样（都没有 `returnItems`），
       * 但语义完全相反 —— 前者真的没有存货可退，后者**本来最该退回来**。
       * `StallRecord.freshMade` 一直记着这件事，可之前没人读它，只凭「快照为空」下结论，
       * 于是把丢掉的【臻品】成品说成了「现做/现批」。
       */
      if (rec.freshMade === true) {
        return { returned: 0, unreturnable: left, summary: '' };
      }
      const done = compensateLegacyStallStock(state, rec, left, now);
      return {
        returned: done.merged,
        unreturnable: left - done.merged - done.refundedQty,
        summary: done.summary,
        noSnapshot: true,
        ...(done.refunded > 0 ? { refunded: done.refunded } : {}),
      };
    }
    return { returned: 0, unreturnable: 0, summary: '' };
  }
  let rem = left;
  const parts: string[] = [];
  for (let i = pools.length - 1; i >= 0 && rem > 0; i--) {
    const it: StallReturnItem = pools[i];
    const take = Math.min(rem, Math.max(0, Math.round(it.qty)));
    if (take <= 0) continue;
    it.qty -= take;
    rem -= take;
    if (it.kind === 'pantry') {
      addPantryItem(state.pantry, {
        name: it.name,
        qty: take,
        ...(it.itemId ? { itemId: it.itemId } : {}),
        origin: it.origin ?? 'market',
        unitCost: Math.max(0, Math.round(Number(it.unitCost) || 0)),
        freshVeg: Boolean(it.freshVeg),
        acquiredAt: now.toISOString(),
        ...(it.fromSeller ? { fromSeller: it.fromSeller } : {}),
        ...(it.nonResellable ? { nonResellable: true } : {}),
        ...(it.quality ? { quality: it.quality, qualityLabel: it.qualityLabel ?? OUTPUT_QUALITY_META[it.quality].label } : {}),
      });
      parts.push(`储物篮「${it.name}」×${take}`);
    } else if (it.kind === 'cooked') {
      state.cookedDishes = addCookedDish(state.cookedDishes ?? [], {
        recipeId: it.recipeId || it.name,
        name: it.name,
        qty: take,
        unitCost: Math.max(0, Math.round(Number(it.unitCost) || 0)),
        foodGain: Math.max(0, Number(it.foodGain) || 0),
        funGain: Math.max(0, Number(it.funGain) || 0),
        tier: it.tier ?? 'simple',
        ...(typeof it.energyGain === 'number' ? { energyGain: it.energyGain } : {}),
        ...(typeof it.cleanGain === 'number' ? { cleanGain: it.cleanGain } : {}),
        ...(it.quality ? { quality: it.quality } : {}),
        ...(it.qualityLabel ? { qualityLabel: it.qualityLabel } : {}),
        cookedAt: it.cookedAt || now.toISOString(),
        ...(it.cuisineId ? { cuisineId: it.cuisineId } : {}),
        ...(it.customRecipe ? { customRecipe: true } : {}),
        ...(it.mealAllocation ? { mealAllocation: it.mealAllocation } : {}),
        ...(it.skipMealBuff ? { skipMealBuff: true } : {}),
        ...(it.fromShop ? { fromShop: it.fromShop } : {}),
        ...(it.makerName ? { makerName: it.makerName } : {}),
        ...(it.orderId ? { orderId: it.orderId } : {}),
        ...(it.source ? { source: it.source } : {}),
        ...(it.owner ? { owner: it.owner } : {}),
      });
      parts.push(`成品菜「${it.name}」×${take}`);
    } else if (it.kind === 'work') {
      for (let k = 0; k < take; k++) {
        addWorkOutput(state.workOutputs, {
          jobId: it.jobId || 'unknown',
          jobName: it.jobName || '',
          domain: (it.domain as SkillDomain) || 'general',
          name: it.name,
          quality: it.quality ?? 'common',
          qualityLabel: it.qualityLabel || OUTPUT_QUALITY_META[it.quality ?? 'common']?.label || '普通',
          value: Math.max(1, Math.round(Number(it.value) || 1)),
          createdAt: now.toISOString(),
          ...(it.nonResellable ? { nonResellable: true } : {}),
        });
      }
      parts.push(`作品仓「${it.name}」×${take}`);
    } else if (it.kind === 'spec') {
      state.specialties = state.specialties ?? [];
      const instanceId = it.instanceId || it.specId || `spec-${now.getTime().toString(36)}-${Math.random().toString(36).slice(2, 6)}`;
      const catalogId = it.catalogId || it.specId || resolveCatalogId({ name: it.name, city: it.city });
      const stallCat = it.stallCategory === 'craft' || it.stallCategory === 'writing' || it.stallCategory === 'photo'
        ? it.stallCategory
        : undefined;
      /* 统一走五元组分堆 + 同 ID 冲突另分配：绝不把禁售/不同行程的退回件并进可售堆。 */
      state.specialties = addSpecialtyItem(state.specialties, {
        id: instanceId,
        catalogId,
        name: it.name,
        city: it.city || '兰州',
        category: (it.category as SpecialtyBagItem['category']) || 'souvenir',
        charges: take,
        ...(it.nonResellable ? { nonResellable: true } : {}),
        ...(it.tripId ? { tripId: it.tripId } : {}),
        ...(it.giftedPhotoId ? { giftedPhotoId: it.giftedPhotoId } : {}),
        ...(stallCat ? { stallCategory: stallCat } : {}),
      });
      parts.push(`特产「${it.name}」×${take}`);
    }
  }
  rec.returnItems = pools.filter((x) => x.qty > 0);
  rec.stock = 0;
  rec.returnedAt = now.toISOString();
  return { returned: left - rem, unreturnable: rem, summary: parts.join('、') };
}

/**
 * 下架一个摊位并把余货退回仓库。
 *
 * 远端/Hub 那边只认「摊 id」，本地台账不一定有对应记录（老存档、换机、单页截断）。
 * 找不到本地记录就只记「已结算」这一笔，**不编退货**：没有来源快照就退不出东西来。
 */
export function delistStallRecord(
  state: LifeState,
  stallId: string,
  now: Date,
): {
  ok: boolean;
  returned: number;
  unreturnable: number;
  summary: string;
  alreadySettled?: boolean;
  noSnapshot?: boolean;
  refunded?: number;
} {
  const id = String(stallId ?? '').trim();
  const rec = id ? state.stallRecords.find((r) => r && r.id === id) : undefined;
  const restored = rec
    ? returnStallUnsoldStock(state, rec, now)
    : { returned: 0, unreturnable: 0, summary: '' };
  markStallSettled(state, id);
  return { ok: Boolean(rec), ...restored };
}

/**
 * 原子退回一条 pendingStallPost 的本地预留（仅终态确认未落单时调用）：
 * 按来源快照把储物篮/成品菜/作品仓/特产原样归仓（保留单 21 的 quality/qualityLabel 批次），
 * 并把建单时预留的 ownCash 退回自有资金。
 */
export function refundPendingStallPostReservation(
  state: LifeState,
  pending: Pick<PendingStallPost, 'itemName' | 'stock' | 'unitPrice' | 'reservedCash' | 'reservedPantry' | 'reservedCooked' | 'reservedWorkOutputs' | 'reservedSpecialties' | 'category'>,
  now: Date,
): { returned: number; unreturnable: number; summary: string; refundedCash: number } {
  const pools = [
    ...(pending.reservedPantry ?? []),
    ...(pending.reservedCooked ?? []),
    ...(pending.reservedWorkOutputs ?? []),
    ...(pending.reservedSpecialties ?? []),
  ].map((it) => ({ ...it, qty: Math.max(0, Math.round(Number(it.qty) || 0)) })).filter((it) => it.qty > 0);
  const totalQty = pools.reduce((sum, it) => sum + it.qty, 0);
  const restored = totalQty > 0
    ? returnStallUnsoldStock(state, {
        id: `pending-refund-${now.getTime().toString(36)}`,
        item: pending.itemName,
        category: pending.category ?? 'food',
        unitPrice: Math.max(1, pending.unitPrice),
        stock: totalQty,
        unitCost: 0,
        totalCost: 0,
        usedPantry: 0,
        postedAt: now.toISOString(),
        expiresAt: now.toISOString(),
        returnItems: pools,
      }, now)
    : { returned: 0, unreturnable: 0, summary: '' };
  const cash = Math.max(0, Number(pending.reservedCash) || 0);
  if (cash > 0) creditWallet(state, cash, 'own');
  return {
    returned: restored.returned,
    unreturnable: restored.unreturnable,
    summary: restored.summary,
    refundedCash: cash,
  };
}

function markStallSettled(state: LifeState, id: string): void {
  if (!id) return;
  state.stallBuybackSettled = state.stallBuybackSettled ?? [];
  if (!state.stallBuybackSettled.includes(id)) {
    state.stallBuybackSettled.push(id);
    state.stallBuybackSettled = state.stallBuybackSettled.slice(-200);
  }
}

/** 老接口：只关心「这个摊位还在不在台账里」。退货逻辑走 `delistStallRecord()`。 */
export function markStallRecordDelisted(state: LifeState, stallId: string, now: Date = new Date()): boolean {
  const id = String(stallId ?? '').trim();
  if (!id) return false;
  const rec = state.stallRecords.find((r) => r && r.id === id);
  if (rec) returnStallUnsoldStock(state, rec, now);
  markStallSettled(state, id);
  return Boolean(rec);
}

export function settleStallAutoBuybacks(
  state: LifeState,
  nowMs: number,
): { stallId: string; itemName: string; qty: number; unitPrice: number; total: number }[] {
  const results: { stallId: string; itemName: string; qty: number; unitPrice: number; total: number }[] = [];
  state.stallBuybackSettled = state.stallBuybackSettled ?? [];
  const settledSet = new Set(state.stallBuybackSettled);
  state.noticeBoard = normNoticeBoard(state.noticeBoard, nowMs);

  for (const rec of state.stallRecords) {
    if (!rec || rec.stock <= 0 || rec.nonResellable || rec.soldOffline || rec.payCurrency === 'whale') continue;
    const listedAtMs = rec.listedAtMs ?? (Date.parse(rec.postedAt) || nowMs);
    const limitHours = rec.autoBuybackHours ?? 72;
    if (nowMs - listedAtMs < limitHours * 3_600_000) continue;
    if (settledSet.has(rec.id)) {
      rec.stock = 0;
      continue;
    }
    const inferredCashUnitCost = typeof rec.cashUnitCost === 'number' && Number.isFinite(rec.cashUnitCost)
      ? Math.max(0, rec.cashUnitCost)
      : (rec.totalCost > 0 && rec.unitCost > 0 && rec.unitCost < rec.unitPrice
        ? Math.min(rec.unitCost, round2(rec.totalCost / Math.max(1, rec.stock)))
        : (rec.totalCost > 0 && !(rec.unitCost >= rec.unitPrice)
          ? round2(rec.totalCost / Math.max(1, rec.stock))
          : (rec.unitCost > 0 && rec.unitCost < rec.unitPrice ? rec.unitCost : 0)));
    const unitPrice = calcProfit20SellUnitPrice(rec.unitPrice, inferredCashUnitCost);
    const qty = rec.stock;
    const total = round2(unitPrice * qty);
    creditWallet(state, total, 'own', { countAsEarned: true });
    rec.stock = 0;
    settledSet.add(rec.id);
    state.stallBuybackSettled.push(rec.id);
    results.push({ stallId: rec.id, itemName: rec.item, qty, unitPrice, total });
    state.noticeBoard = pushNotice(state.noticeBoard, {
      category: 'market',
      title: `集市统购回款：${rec.item}`,
      body: `「${rec.item}」×${qty} 挂摊满 ${limitHours}h 未成交，集市按回本加 20% 净利润每份 ${unitPrice} 元（原挂 ¥${rec.unitPrice}、成本约 ¥${Math.round(inferredCashUnitCost)}）统一收购，自有资金入账 ${total} 元。`,
      createdAtMs: nowMs,
      dedupeKey: `stall-buyback-${rec.id}`,
    }, nowMs);
    remember(state, `摊上的「${rec.item}」×${qty} 挂满 ${limitHours} 小时由集市按 ${unitPrice} 元/份（回本+20%净利润）统一收购，进账 ${total} 元。`, new Date(nowMs));
  }
  state.stallBuybackSettled = state.stallBuybackSettled.slice(-200);
  return results;
}

function clampBuffMult(raw: unknown, lo = 0.5, hi = 2.0): number {
  const n = Number(raw);
  if (!Number.isFinite(n) || n <= 0) return 1;
  return Math.max(lo, Math.min(hi, n));
}

/** 她刚醒。`hours` 是这一觉**真的睡了**几个钟点。 */
export interface WakeResult {
  hours: number;
  /**
   * 为什么醒的。
   * - `enough` 睡满八小时，睡够了
   * - `short` 没到点就起了（她自己起来的，或者被叫起来的）
   * - `hungry` 饿醒的 —— 饱腹掉到 `CRITICAL`
   */
  reason: 'enough' | 'short' | 'hungry';
}

type ChoreStep = FarmChore['steps'][number];

function needsFarmCare(plot: FarmPlot, op: string, now: Date): boolean {
  const mature = Date.parse(plot.matureAt);
  if (op === 'harvest') return plot.withered === true || mature <= now.getTime();
  if (plot.withered) return false;
  return mature > now.getTime() && (op === 'water' ? plot.wateredDay !== localDateKey(now) : !plot.fertilizer);
}

function needsRanchCare(pen: RanchPen, op: string, now: Date, explicit: boolean, feed?: SpecialFeedDef): boolean {
  if (op === 'feed') return pen.fedDay !== localDateKey(now);
  if (op === 'collect') return ranchPenView(pen, now).collectableQty > 0;
  if (op === 'special_feed') return Boolean(feed?.groups.includes(pen.group) && (!pen.feed || pen.feed.expiresAtMs <= now.getTime()));
  if (pen.keep) return false;
  // 未指定栏位时只自动起塘，不能误收仍在产蛋奶或育珠的动物。
  return explicit ? Date.parse(pen.matureAt) <= now.getTime() : isAutoHarvestFishPen(pen, now);
}

/** 只固定本次照顾的目标及城邦加成。钱、物品、精力和经验都在各自的切片到点才变。 */
export function beginFarmChore(
  state: LifeState, domain: FarmChore['domain'], op: string, now: Date,
  opts: { targetId?: string; item?: string; qty?: number; growMult?: number; yieldBonus?: number; fishYieldBonus?: number; wakeHm?: string } = {},
): { ok: boolean; text: string } {
  if (isBusy(state, now)) return { ok: false, text: busyRefusal(state, now, '打理农牧场', opts.wakeHm ? { wakeHm: opts.wakeHm } : undefined) };
  const labels: Record<string, string> = CHORE_LABELS[domain];
  if (!Object.hasOwn(labels, op)) return { ok: false, text: '没有这项农牧操作。' };
  const action = labels[op];
  const id = opts.targetId;
  const qty = Math.max(1, Math.floor(Number(opts.qty) || 1));
  const targets: Array<Pick<ChoreStep, 'targetId' | 'label' | 'payload'>> = [];
  if (op === 'plant') {
    const seed = findSeed(opts.item ?? '');
    if (!seed) return { ok: false, text: `没认出种子「${opts.item ?? ''}」，请先查看种子单。` };
    const cap = totalFarmSlots(state);
    if (seed.needSpace && cap < 2) return { ok: false, text: `「${seed.name}」至少需要 2 块地。` };
    if (state.farm.plots.length >= cap) return { ok: false, text: '菜地已经种满了，先收成或扩地吧。' };
    for (let i = 0; i < Math.min(qty, cap - state.farm.plots.length); i++) {
      targets.push({ targetId: `${seed.id}-${i}`, label: seed.name, payload: { seed: seed.id, growMult: opts.growMult } });
    }
  } else if (op === 'buy') {
    const animal = findAnimal(opts.item ?? '');
    if (!animal) return { ok: false, text: `没认出「${opts.item ?? ''}」，请先查看可养品类。` };
    const free = totalRanchSlots(state)[animal.group] - state.ranch.pens.filter((p) => p.group === animal.group).length;
    if (free <= 0) {
      return { ok: false, text: `没有空闲的${ANIMAL_GROUP_LABEL[animal.group]}栏位可放养「${animal.name}」。` };
    }
    for (let i = 0; i < Math.min(qty, free); i++) {
      targets.push({ targetId: `${animal.id}-${i}`, label: animal.name, payload: { animal: animal.id } });
    }
  } else if (domain === 'farm') {
    const fert = op === 'fertilize' ? findFertilizer(opts.item || 'fert_compost') : undefined;
    if (op === 'fertilize' && !fert) return { ok: false, text: `没认出肥料「${opts.item}」。` };
    for (const p of state.farm.plots) {
      if ((id && p.id !== id) || !needsFarmCare(p, op, now)) continue;
      targets.push({ targetId: p.id, label: p.name, payload: { fertilizer: fert?.id, yieldBonus: opts.yieldBonus } });
    }
  } else {
    const feed = op === 'special_feed' ? findSpecialFeed(opts.item || 'feed_grain_mix') : undefined;
    if (op === 'special_feed' && !feed) return { ok: false, text: `没认出精料「${opts.item}」。` };
    for (const p of state.ranch.pens) {
      if ((id && p.id !== id) || !needsRanchCare(p, op, now, Boolean(id), feed ?? undefined)) continue;
      targets.push({
        targetId: p.id, label: op === 'collect' ? ranchPenView(p, now).collectProductName || p.name : p.name,
        payload: { feed: feed?.id, yieldBonus: opts.yieldBonus, fishYieldBonus: opts.fishYieldBonus },
      });
    }
  }
  const count = targets.length;
  const farm = domain === 'farm';
  if (!count) {
    const fmtLocal = opts.formatLocalTime ?? ((at: Date) => {
      const p2 = (n: number) => String(n).padStart(2, '0');
      return `${p2(at.getHours())}:${p2(at.getMinutes())}`;
    });
    const fmtAt = (ms: number): string => (Number.isFinite(ms) ? fmtLocal(new Date(ms)) : '--:--');
    if (farm && op === 'harvest') {
      const plots = state.farm.plots;
      if (!plots.length) return { ok: false, text: '当前没有需要收成的菜地（菜地目前空着）。' };
      if (id) {
        const plot = plots.find((p) => p.id === id);
        if (!plot) return { ok: false, text: `当前没有需要收成的菜地（未找到指定菜地 ${id}）。` };
        const v = farmPlotView(plot, now);
        return {
          ok: false,
          text: `当前没有需要收成的菜地：「${plot.name}」（${plot.id}）还没熟，${v.remainingText || '还需要一段时间'}（预计 ${fmtAt(Date.parse(plot.matureAt))} 成熟）。`,
        };
      }
      const earliestPlot = plots
        .filter((p) => !p.withered)
        .map((p) => ({ plot: p, view: farmPlotView(p, now) }))
        .sort((a, b) => {
          const am = Date.parse(a.plot.matureAt);
          const bm = Date.parse(b.plot.matureAt);
          return (Number.isFinite(am) ? am : Infinity) - (Number.isFinite(bm) ? bm : Infinity);
        })[0];
      if (earliestPlot) {
        return {
          ok: false,
          text: `当前没有需要收成的菜地：最快的一批「${earliestPlot.plot.name}」（${earliestPlot.plot.id}）${earliestPlot.view.remainingText || '还需要一段时间'}（预计 ${fmtAt(Date.parse(earliestPlot.plot.matureAt))} 成熟）。`,
        };
      }
      return { ok: false, text: '当前没有需要收成的菜地（菜地目前空着）。' };
    }
    if (!farm && (op === 'harvest' || op === 'collect')) {
      const pens = state.ranch.pens;
      const opLabel = op === 'harvest' ? '起塘出栏' : '收蛋奶';
      if (!pens.length) return { ok: false, text: `当前没有需要${opLabel}的栏位（栏位目前空着）。` };
      const views = pens.map((p) => ({ pen: p, view: ranchPenView(p, now) }));
      const sorted = [...views].sort((a, b) => {
        const am = Date.parse(a.pen.matureAt);
        const bm = Date.parse(b.pen.matureAt);
        return (Number.isFinite(am) ? am : Infinity) - (Number.isFinite(bm) ? bm : Infinity);
      });
      if (id) {
        const hit = views.find((x) => x.pen.id === id);
        if (!hit) return { ok: false, text: `当前没有需要${opLabel}的栏位（未找到指定栏位 ${id}）。` };
        if (op === 'harvest') {
          if (hit.pen.keep) {
            return { ok: false, text: `当前没有需要起塘出栏的栏位：「${hit.pen.name}」（${hit.pen.id}）已设为保留不出栏/不起塘，请先取消保留。` };
          }
          if (!hit.view.mature) {
            return { ok: false, text: `当前没有需要起塘出栏的栏位：「${hit.pen.name}」（${hit.pen.id}）${hit.view.remainingText || '还需要一段时间'}（预计 ${fmtAt(Date.parse(hit.pen.matureAt))} 育成）。` };
          }
        } else {
          if (!hit.view.mature) {
            return { ok: false, text: `当前没有需要收蛋奶的栏位：「${hit.pen.name}」（${hit.pen.id}）育成${hit.view.remainingText || '还需要一段时间'}（预计 ${fmtAt(Date.parse(hit.pen.matureAt))} 育成）。` };
          }
          const def = findAnimal(hit.pen.animalId);
          if (def?.cycleHours && hit.view.nextCycleRemainingText) {
            return { ok: false, text: `当前没有需要收蛋奶的栏位：「${hit.pen.name}」（${hit.pen.id}）这批${def.cycleProductName}还没到采收点，${hit.view.nextCycleRemainingText}（预计 ${fmtAt(Date.parse(hit.view.nextCycleAt))} 可收）。` };
          }
        }
        return { ok: false, text: `当前没有需要${opLabel}的栏位：「${hit.pen.name}」（${hit.pen.id}）暂时没有可${op === 'harvest' ? '出栏/起塘' : '收'}的产出。` };
      }
      if (op === 'harvest') {
        const keptMature = views.find(({ pen, view }) => pen.keep && view.mature);
        if (keptMature) {
          return { ok: false, text: `当前没有需要起塘出栏的栏位：「${keptMature.pen.name}」（${keptMature.pen.id}）已设为保留不出栏/不起塘，请先取消保留。` };
        }
        const nextUp = sorted.find(({ pen, view }) => !pen.keep && !view.mature);
        if (nextUp) {
          return { ok: false, text: `当前没有需要起塘出栏的栏位：最快的一批「${nextUp.pen.name}」（${nextUp.pen.id}）${nextUp.view.remainingText || '还需要一段时间'}（预计 ${fmtAt(Date.parse(nextUp.pen.matureAt))} 育成）。` };
        }
        return { ok: false, text: '当前没有需要起塘出栏的栏位（禽舍、畜棚及育珠池需指定栏位操作）。' };
      }
      const due = views
        .filter(({ pen, view }) => {
          const def = findAnimal(pen.animalId);
          return view.mature && (def?.cycleHours ?? 0) > 0 && view.nextCycleRemainingText;
        })
        .sort((a, b) => Date.parse(a.view.nextCycleAt) - Date.parse(b.view.nextCycleAt))[0];
      if (due) {
        const def = findAnimal(due.pen.animalId);
        return { ok: false, text: `当前没有需要收蛋奶的栏位：最快的一批「${due.pen.name}」（${due.pen.id}）这批${def?.cycleProductName ?? '产出'}还没到采收点，${due.view.nextCycleRemainingText}（预计 ${fmtAt(Date.parse(due.view.nextCycleAt))} 可收）。` };
      }
      const growing = sorted.find(({ pen, view }) => {
        const def = findAnimal(pen.animalId);
        return !view.mature && (def?.cycleHours ?? 0) > 0;
      });
      if (growing) {
        return { ok: false, text: `当前没有需要收蛋奶的栏位：最快的一批「${growing.pen.name}」（${growing.pen.id}）育成${growing.view.remainingText || '还需要一段时间'}（预计 ${fmtAt(Date.parse(growing.pen.matureAt))} 育成）。` };
      }
      const matureNoCycle = views.find(({ view }) => view.mature);
      if (matureNoCycle) {
        return { ok: false, text: `当前没有需要收蛋奶的栏位：「${matureNoCycle.pen.name}」是育成后整批起塘的，不产日常蛋奶。` };
      }
      return { ok: false, text: '当前没有需要收蛋奶的栏位。' };
    }
    return { ok: false, text: `当前没有需要${action}的${farm ? '菜地' : '栏位'}${id ? `（指定 ${id}）` : ''}。` };
  }
  const minutes = Math.min(60, count * (farm ? 5 : 8));
  const steps = targets.map((t, i) => ({
    ...t, done: false, doneAtMs: now.getTime() + Math.round(minutes * 60_000 * (i + 1) / count),
  }));
  const names = [...new Set(steps.map((s) => s.label))].join('、');
  const label = `${action} ${count} ${farm ? '块菜地' : '栏'}（${names}）`;
  state.activity = {
    kind: 'act', id: 'farm_chore', label, from: now.toISOString(), minutes,
    until: new Date(steps[count - 1]!.doneAtMs).toISOString(),
    // 精力只按成功照料的目标扣，其余需求照常流逝。
    perMin: {
      food: -DECAY_PER_HOUR.food / 60, clean: -DECAY_PER_HOUR.clean / 60,
      social: -DECAY_PER_HOUR.social / 60, fun: -DECAY_PER_HOUR.fun / 60,
    },
    farmChore: { domain, op, totalCount: count, doneCount: 0, steps, summaryLines: [] },
  };
  stampActivityZone(state);
  state.updatedAt = now.toISOString();
  return { ok: true, text: `正在${label}，预计共 ${minutes} 分钟。每${farm ? '块' : '栏'}完成时才扣精力和用料，中途停下会保留已完成部分。` };
}

export function choreSummary(chore: FarmChore): string {
  const unit = chore.domain === 'farm' ? '块' : '栏';
  const base = `${chore.stopReason ?? ''}已照顾 ${chore.doneCount} ${unit}，未照顾 ${chore.totalCount - chore.doneCount} ${unit}保持原样。`;
  const got = (chore.harvestedLines ?? []).filter(Boolean);
  return got.length ? `${base}收获：${got.join('、')}。` : base;
}

function applyChoreStep(state: LifeState, chore: FarmChore, step: ChoreStep): { ok: boolean; reason?: string; paid?: number; skipped?: boolean; harvestedText?: string; coldChain?: boolean } {
  const { op, domain } = chore;
  const { targetId: id, payload: p = {} } = step;
  const now = new Date(step.doneAtMs);
  // 面板或帮手可能已经处理了这一项。只跳过原目标，绝不改选另一块或重复收费。
  if (domain === 'farm' && op !== 'plant') {
    const plot = state.farm.plots.find((x) => x.id === id);
    if (!plot || !needsFarmCare(plot, op, now)) return { ok: true, skipped: true };
  } else if (domain === 'ranch' && op !== 'buy') {
    const pen = state.ranch.pens.find((x) => x.id === id);
    const feed = op === 'special_feed' ? findSpecialFeed(String(p.feed)) : undefined;
    if (!pen || !needsRanchCare(pen, op, now, true, feed ?? undefined)) return { ok: true, skipped: true };
  }
  if (state.vitals.energy < 5) return { ok: false, reason: '精力不足，先休息一下吧。' };
  switch (op) {
    case 'plant': return applyPlant(state, String(p.seed ?? id), now, solarTermOf(now).name, { growMult: Number(p.growMult) || 1 });
    case 'water': return applyWater(state, id, now);
    case 'fertilize': return applyFertilizePlot(state, id, String(p.fertilizer), now);
    case 'buy': return applyBuyAnimal(state, String(p.animal ?? id), now);
    case 'feed': return applyFeedAnimal(state, id, now);
    case 'special_feed': return applySpecialFeedPen(state, id, String(p.feed), now);
    case 'collect': {
      const r = applyCollectRanch(state, id, now, { yieldBonus: Number(p.yieldBonus) || 0 });
      const harvestedText = r.ok ? formatHarvestItemsWithQuality(r.collected) : '';
      return { ...r, ...(harvestedText ? { harvestedText } : {}) };
    }
    case 'harvest': {
      const r = domain === 'farm'
        ? applyHarvest(state, id, now, { yieldBonus: Number(p.yieldBonus) || 0 })
        : applyHarvestRanch(state, id, now, { ranchYieldBonus: Number(p.yieldBonus) || 0, fishYieldBonus: Number(p.fishYieldBonus) || 0 });
      const harvestedText = r.ok ? formatHarvestItemsWithQuality(r.harvested) : '';
      return { ...r, ...(harvestedText ? { harvestedText } : {}) };
    }
    default: return { ok: false, reason: '无法识别的农牧操作。' };
  }
}

function advanceFarmChore(state: LifeState, chore: FarmChore, hi: number, receipts: NonNullable<AdvanceResult['choreSteps']>) {
  for (const step of chore.steps) {
    if (step.done) continue;
    if (step.doneAtMs > hi) break;
    const result = applyChoreStep(state, chore, step);
    if (!result.ok) {
      chore.stopReason = result.reason || '无法继续照料。';
      return { at: step.doneAtMs, reason: chore.stopReason };
    }
    step.done = true;
    if (result.skipped) {
      chore.summaryLines.push(`${step.label}已无需照料，跳过。`);
      continue;
    }
    // 浇水和普通喂食已在单目标操作内扣过 3 点。
    if (chore.op !== 'water' && chore.op !== 'feed') state.vitals.energy -= 3;
    chore.doneCount += 1;
    const paid = result.paid ?? 0;
    // 闲暇预占按每步真实扣款逐次消耗入原日桶；未执行/取消步骤的余量在活动结束时释放。
    const rsvId = state.activity?.curiosityReservationId;
    if (rsvId && paid > 0) {
      consumeCuriosityReservationCents(state as unknown as CuriositySpendStateSlice, rsvId, Math.round(paid * 100), step.doneAtMs);
    }
    if (result.harvestedText) {
      (chore.harvestedLines ??= []).push(result.harvestedText);
    }
    const detail = result.harvestedText ? `（${result.harvestedText}）` : (paid ? `（${paid} 元）` : '');
    chore.summaryLines.push(`${step.label}已完成${detail}。`);
    receipts.push({ domain: chore.domain, op: chore.op, targetId: step.targetId, label: step.label, at: step.doneAtMs, paid, ...(result.coldChain ? {coldChain:true} : {}) });
    /* 单 43：只有真正生效的步骤才记庄园完工台账，按步骤到点时刻与开工时区归日。 */
    recordCompletedActivity(
      state, 'estate', 'farm_chore', new Date(step.doneAtMs),
      state.activity?.timezone ?? state.lastKnownTimezone ?? state.homeTimezone ?? undefined,
    );
  }
}

/**
 * 推进到 `now`。
 *
 * **幂等**：`now` 比 `updatedAt` 早（时钟被拨回去、或者两次调用同一个时刻）时
 * 一动不动 —— 否则会把时间倒着扣，她越活越精神。
 *
 * ## 睡着的那一段要单独算（2026-11-15）
 *
 * 原来是整段套一套衰减率，于是「睡八小时」在她身上是：精力先跳到 100，
 * 然后八小时里又被扣掉 36.8，实际到手 43；清爽、娱乐、社交照掉不误。
 * 那不是睡觉，是「躺着受罪」。
 *
 * 现在把 `[updatedAt, now]` 切成**睡着**和**醒着**两段，各用各的速率
 * （见 `SLEEP_DECAY_PER_HOUR`）：睡着时只有饱腹照常掉、清爽掉得很慢、
 * 娱乐和社交不动、精力按小时回升。
 *
 * **跨时段必须分段** —— 一次推进跨了八小时睡眠加三天醒着，
 * 整段套一种规则会把后面那三天也算成在睡觉。
 */
/** 五维每秒净速（正为增、负为减）。面板外推与 advance() 共用同一套倍率，杜绝两套算法漂移。 */
export type VitalRatesPerSec = Partial<Record<VitalKey, number>>;

/**
 * 活动/上班期间五维每秒净速。与 advance() 活动段逐字共用倍率：
 * condGainMult（宿醉/熬夜不叠乘）、心情 actGainMult、街道 gain/decay、居家 relief、
 * 爱好火花 bonus（仅 fun 且特定动作）。`opts` 可注入 advance 已算好的同刻中间量，保证同源。
 */
export function effectiveActivityVitalRatesPerSec(
  state: LifeState,
  actTask: ActiveTask,
  now: Date,
  opts: {
    activeMood?: ReturnType<typeof moodSummary>;
    streetMods?: Parameters<typeof streetGainFactor>[0];
    homeBonuses?: { hobbySparkBonus?: number } | null;
  } = {},
): VitalRatesPerSec {
  const atMs = now.getTime();
  const hasStomach = state.conditions.some((c) => c.id === 'stomach');
  const hasHangover = state.conditions.some((c) => c.id === 'hangover');
  const hasSleepDeprived = state.conditions.some((c) => c.id === 'sleep_deprived' && Date.parse(c.until) > atMs);
  const condGainMult = Math.min(hasHangover ? 0.75 : 1, hasSleepDeprived ? 0.85 : 1);
  const activeMood = opts.activeMood ?? moodSummary(state, now);
  const reliefOf = (key: VitalKey): number => key === 'energy' ? 1 : (HOME_TIER_RELIEF[state.home.tier] ?? 1);
  const HOBBY_SPARK_ACTS = new Set(['paint', 'craft_shop', 'miniature', 'play', 'live_show', 'picnic', 'karaoke', 'walk', 'study']);
  const out: VitalRatesPerSec = {};
  for (const key of Object.keys(DECAY_PER_HOUR) as VitalKey[]) {
    let perMin = actTask.perMin?.[key] ?? 0;
    if (perMin > 0) {
      if (key === 'food' && actTask.kind === 'act' && hasStomach) perMin *= 0.5;
      perMin *= condGainMult;
      perMin *= streetGainFactor(opts.streetMods, key) * (activeMood.actGainMult[key] ?? 1);
      if (actTask.kind === 'act' && key === 'fun' && HOBBY_SPARK_ACTS.has(actTask.id)) {
        perMin *= 1 + Math.min(0.45, (activeMood.hobbySparkBonus ?? 0) + (opts.homeBonuses?.hobbySparkBonus ?? 0));
      }
    } else if (perMin < 0) {
      perMin *= reliefOf(key) * streetDecayFactor(opts.streetMods, key);
    }
    out[key] = perMin / 60;
  }
  return out;
}

/** 睡眠段五维每秒净速，与 advance() 睡眠段共用倍率；含居家卧室夜间加成与 P1_travel 归零规则。 */
export function effectiveSleepVitalRatesPerSec(
  state: LifeState,
  now: Date,
  opts: {
    ext?: AdvanceExt;
    streetMods?: Parameters<typeof streetGainFactor>[0];
    homeBonuses?: ReturnType<typeof computeEffectivePassives>;
    p1TravelSleep?: boolean;
    atHomeTown?: boolean;
  } = {},
): Record<VitalKey, number> {
  const ext = opts.ext;
  const atHomeTown = opts.atHomeTown ?? (ext?.strictHome ?? (ext?.phase !== 'staying' && ext?.phase !== 'traveling'));
  const homeBonuses = opts.homeBonuses
    ?? computeEffectivePassives(state.homeDecor, state.activeItemBuffs, now.getTime(), undefined, {
      atHome: atHomeTown, activeMealBuff: state.activeMealBuff,
    });
  const sMods = opts.streetMods ?? (atHomeTown ? ext?.streetMods : undefined);
  const stayingTier = ext?.phase === 'staying' && ext.hotelTier ? ext.hotelTier : null;
  const themeCruise = isThemeCruiseJourney(ext);
  const riverCruise = !themeCruise && isRiverCruiseJourney(ext);
  const regularCruise = !themeCruise && !riverCruise && isCruiseJourney(ext);
  const scenicTrain = isScenicTrainJourney(ext);
  const campervan = isCampervanJourney(ext);
  const hotelSleepBonus = stayingTier === 'luxury' ? 1.15 : stayingTier === 'view' ? 1.08 : 1;
  const sleepPassiveBonus = 1 + (homeBonuses.sleepRegenBonus ?? 0);
  const decayMood = moodSummary(state, now);
  const stayUpRec = state.festivalState?.stayUpRecovery;
  const stayUpRecoveryMult = stayUpRec && Number.isFinite(stayUpRec.expiresAtMs) && now.getTime() < stayUpRec.expiresAtMs
    ? Math.min(1.5, Math.max(1, Number(stayUpRec.mult) || 1))
    : 1;
  const energyRegenMult = fitnessEnergyRegenMult(state.fitness) * hotelSleepBonus * sleepPassiveBonus
    * streetGainFactor(sMods, 'energy') * decayMood.sleepRegenMult * stayUpRecoveryMult;
  const reliefOf = (key: VitalKey): number => {
    if (key === 'energy') return 1;
    if (stayingTier === 'luxury' && (key === 'fun' || key === 'social')) return 0;
    if (themeCruise) return 0.7;
    if (riverCruise) return 0.82;
    if (regularCruise) return 0.85;
    if (scenicTrain) return 0.8;
    if (campervan) return 0.88;
    return stayingTier ? HOTEL_TIER_RELIEF[stayingTier] : (HOME_TIER_RELIEF[state.home.tier] ?? 1);
  };
  const out = {} as Record<VitalKey, number>;
  for (const key of Object.keys(DECAY_PER_HOUR) as VitalKey[]) {
    const sleepDelta = key === 'energy' ? SLEEP_ENERGY_PER_HOUR * energyRegenMult : -SLEEP_DECAY_PER_HOUR[key];
    const relief = reliefOf(key);
    /* P1_travel：卧室床具/家具夜间减免强制归零，绝不把居家加成带到旅途睡眠。 */
    const bedNightRelief = opts.p1TravelSleep
      ? 0
      : (atHomeTown ? homeBonuses.nightDecayRelief : homeBonuses.rawItemDecayRelief + homeBonuses.rawItemNightDecayRelief);
    const homeNightMult = sleepDelta < 0 ? Math.max(0.7, 1 - Math.min(0.3, bedNightRelief)) : 1;
    const sleepStreet = sleepDelta > 0 ? 1 : streetDecayFactor(sMods, key);
    out[key] = (sleepDelta * relief * homeNightMult * sleepStreet) / 3600;
  }
  return out;
}

/** 日常清醒时的每小时衰减。开班预估和五维实际推进共用。 */
function awakeDecayRates(state: LifeState, now: Date, homeBonuses: ComputedEffectivePassives, ext?: AdvanceExt) {
  const atHomeTown = ext?.strictHome ?? (ext?.phase !== 'staying' && ext?.phase !== 'traveling');
  const sMods = atHomeTown ? ext?.streetMods : undefined;
  const energyDecayMult = clampBuffMult(ext?.townBuffs?.energy_decay_mult, 0.5, 2.0);
  /*
   * 住处的减免（2026-11-17）：越好的房子，四条掉得越慢；**精力不减**。
   * 见 `HOME_TIER_RELIEF`。睡着那段的清爽也一起受它影响 ——
   * 潮气和通风不因为她躺着就绕道。
   */
  const stayingTier = ext?.phase === 'staying' && ext.hotelTier ? ext.hotelTier : null;
  const themeCruise = isThemeCruiseJourney(ext);
  const riverCruise = !themeCruise && isRiverCruiseJourney(ext);
  const regularCruise = !themeCruise && !riverCruise && isCruiseJourney(ext);
  const scenicTrain = isScenicTrainJourney(ext);
  const campervan = isCampervanJourney(ext);
  const travelMult = themeCruise
    ? { energy: 0.65, food: 1 }
    : riverCruise
      ? { energy: 0.75, food: 1 }
      : regularCruise
        ? { energy: 0.75, food: 1 }
        : scenicTrain
          ? { energy: 0.72, food: 1 }
          : campervan
            ? { energy: 0.85, food: 1 }
            : (ext?.phase === 'traveling' && ext.modeId ? TRAVEL_MODE_DECAY_MULT[ext.modeId] : null);
  const decayMood = moodSummary(state, now);
  const reliefOf = (key: VitalKey): number => {
    if (key === 'energy') return 1;
    if (stayingTier === 'luxury' && (key === 'fun' || key === 'social')) return 0;
    if (themeCruise) return 0.7;
    if (riverCruise) return 0.82;
    if (regularCruise) return 0.85;
    if (scenicTrain) return 0.8;
    if (campervan) return 0.88;
    return stayingTier ? HOTEL_TIER_RELIEF[stayingTier] : (HOME_TIER_RELIEF[state.home.tier] ?? 1);
  };

  const rates = {} as Vitals;
  for (const key of Object.keys(DECAY_PER_HOUR) as VitalKey[]) {
    const rawRelief = Math.min(0.3, atHomeTown ? homeBonuses.decayRelief : homeBonuses.rawItemDecayRelief);
    const homeAwakeMult = Math.max(0.7, 1 - rawRelief);
    // 城邦 energy_decay_mult（如成都 0.9）与居家/膳食 decayRelief 合并硬封顶总减耗 <= 30%，防止叠乘趋零
    const combinedAwakeMult = key === 'energy'
      ? Math.max(0.7, energyDecayMult * (1 - rawRelief))
      : homeAwakeMult;
    const modeFactor = key === 'energy'
      ? (travelMult?.energy ?? 1)
      : (key === 'food' ? (travelMult?.food ?? 1) : 1);
    const streetDecay = streetDecayFactor(sMods, key);
    const moodDecay = decayMood.decayMult[key] ?? 1;
    rates[key] = DECAY_PER_HOUR[key] * reliefOf(key) * combinedAwakeMult * modeFactor * streetDecay * moodDecay;
  }
  return { rates, softTransit: themeCruise || riverCruise || regularCruise || scenicTrain || campervan, decayMood };
}

export function workQuoteIssue(task: ActiveTask, extraJobs?: readonly JobDef[]): string | undefined {
  const job = findJob(task.id, mergeJobList(extraJobs));
  const pending = (reason: string) => '普通岗「' + task.label + '」工单待核对：' + reason + '。已保留原单，未确认工资，请勿重复接单。';
  if (!Number.isFinite(task.workPay) || !(Number(task.workPay) > 0)) return pending('缺少有效开工工资');
  if (job?.materialCost && !(Number(task.workMaterialPaid) > 0)) return pending('缺少开工材料垫资记录');
  // 当前持有的器材可能是开工后才买的；只能相信当班留存的日租或自备器材加成。
  if (job?.equip && sharedStudioRentalOf(job.equip, job.tier)) {
    const rented = task.workSharedRental?.equipId === job.equip && Number(task.workSharedRental?.fee) > 0;
    const owned = Number(task.workOwnedGearBonus) > 0;
    if (rented === owned) return pending('无法确认当班日租或自备器材');
  }
}

export function payrollReviewText(state: LifeState, kind?: 'work' | 'career'): string {
  return state.payrollReview?.filter(r => !kind || r.kind === kind).slice(-2).map(r => r.reason).join('\n') ?? '';
}

export function careerWorkWindow(c?: DlcCareerState) {
  if (!c || c.pausedAtMs != null) return;
  const shift = c.activeShift;
  if (shift?.phase === 'working') return { from: shift.startedAtMs, to: shift.baseEndsAtMs };
  if (shift?.phase === 'overtime') return { from: shift.overtimeStartedAtMs!, to: shift.overtimeEndsAtMs! };
  const part = c.partTime.activeOffer;
  if (part) return { from: part.startedAtMs, to: part.endsAtMs };
}

/** 只算清醒工作段，不预支离线地板、补觉或工间自理。 */
export function careerWorkDecay(state: LifeState, from: number, to: number, ext?: AdvanceExt): Vitals {
  const atHome = ext?.strictHome ?? (ext?.phase !== 'staying' && ext?.phase !== 'traveling');
  const ends = [
    ...(state.activeItemBuffs ?? []).map(b => b.expiresAtMs), state.activeMealBuff?.expiresAtMs ?? 0,
    ...state.moodlets.map(m => Date.parse(m.expiresAt)), Date.parse(state.afterglowUntil ?? ''),
  ].filter(t => t > from && t < to).sort((a, b) => a - b);
  const decay = { energy: 0, food: 0, clean: 0, fun: 0, social: 0 };
  for (const end of [...ends, to]) {
    if (end <= from) continue;
    const bonuses = computeEffectivePassives(state.homeDecor, state.activeItemBuffs, from, ext?.extraFurniture, { atHome, activeMealBuff: state.activeMealBuff });
    const { rates } = awakeDecayRates(state, new Date(from), bonuses, ext);
    for (const key of Object.keys(decay) as VitalKey[]) decay[key] += rates[key] * ((end - from) / 3_600_000);
    from = end;
  }
  return decay;
}

export function advance(state: LifeState, now: Date, ext?: AdvanceExt): AdvanceResult {
  const from = Date.parse(state.updatedAt);
  const to = now.getTime();
  const order = state.activity;
  if (order?.kind === 'work' && Date.parse(order.until) <= to) {
    const reason = workQuoteIssue(order, ext?.extraJobs);
    if (reason) {
      (state.payrollReview ??= []).push({ kind: 'work', reason, order });
      state.activity = null;
    }
  }
  /* 单 39：6 大爱好按已结周幂等衰减（同一周重复 advance 不连扣，保底 20）；二期关闭态冻结且零写入。 */
  if (ext?.dlcCompanionEnabled !== false) decayHobbiesOnAdvance(state, to);
  const rawHours = Number.isFinite(from) ? (to - from) / 3_600_000 : 0;
  if (!(rawHours > 0)) {
    return {
      hours: 0, crossed: [], critical: [], bottomed: [], recovered: [], caught: [],
      rentMissed: false, rent: 0, woke: null, sleptHours: 0, completed: [],
    };
  }

  reconcileExternalCashMutation(state.money);
  /* 单 43：给手上这项活动盖上开工时区（tick 先把新鲜快照的时区存进 lastKnownTimezone，这里只补章）。 */
  stampActivityZone(state);
  state.noticeBoard = normNoticeBoard(state.noticeBoard, to);
  state.knowledgeSystem = normKnowledgeSystem(state.knowledgeSystem, state.knowledge, state.skills, to);
  state.moodFacets = normMoodFacets(state.moodFacets);
  state.homeDecor = normHomeDecor(state.homeDecor, state.gear ?? [], ext?.extraFurniture);
  const work = ext?.careerWork ?? careerWorkWindow(state.dlcCareer);
  const workFrom = work ? Math.max(from, to - MAX_CATCHUP_HOURS * 3_600_000, work.from) : to;
  const workTo = work ? Math.min(to, work.to) : to;
  const workDecay = workTo > workFrom ? careerWorkDecay(state, workFrom, workTo, ext) : null;
  state.activeItemBuffs = pruneExpiredItemBuffs(state.activeItemBuffs, to);
  state.activeMealBuff = normActiveMealBuff(state.activeMealBuff, to);
  const strictHome = ext?.strictHome ?? (ext?.phase !== 'staying' && ext?.phase !== 'traveling');
  const homeBonuses = computeEffectivePassives(state.homeDecor, state.activeItemBuffs, to, ext?.extraFurniture, { atHome: strictHome, activeMealBuff: state.activeMealBuff });
  /* 单 22 复验返修 R2：居家心情恢复倍率（家具 moodRecoveryBonus + 陈列角 craft cozy / photo 情绪恢复），严格居家外为 0。 */
  const moodRecoveryBonus = Math.max(0, Math.min(0.45, Number(homeBonuses.moodRecoveryBonus) || 0));
  const inTripNow = ext?.phase === 'traveling' || ext?.phase === 'staying' || Boolean(ext?.inTrip);
  const mfMods = moodFacetModifiers(state.moodFacets);
  const cycleBonuses: { groupKey: string; bonus: number; shiftsDone: number; windowDays: number }[] = [];

  const hours = Math.min(rawHours, MAX_CATCHUP_HOURS);
  /** 真正的结算起点。超长离线被 7 天封顶时，它晚于 `updatedAt`。 */
  const fromMs = to - hours * 3_600_000;
  const tb = ext?.townBuffs ?? {};
  const studyKnowMult = clampBuffMult(tb.study_know_mult, 0.5, 2.5);
  const trainExpMult = clampBuffMult(tb.train_exp_mult, 0.5, 2.5);
  const qualityLuckBonus = Number.isFinite(Number(tb.quality_luck_bonus)) ? Number(tb.quality_luck_bonus) : 0;
  const sickRecoveryMult = clampBuffMult(tb.sick_recovery_mult, 0.5, 3.0);
  const fitGainMult = clampBuffMult(tb.fit_gain_mult, 0.5, 2.5);
  const loanRateMult = clampBuffMult(tb.loan_rate_mult, 0.5, 2.0);
  const photoMoodBonus = normalizeMoodBonus(tb.photo_mood_bonus);
  const socialMoodBonus = normalizeMoodBonus(tb.social_mood_bonus);

  const before: Vitals = { ...state.vitals };
  const atHomeTown = strictHome;
  const sMods = atHomeTown ? ext?.streetMods : undefined;

  /* ---------------- 睡着的那一段 ---------------- */

  const sFrom = Date.parse(state.asleepFrom);
  const sUntil = Date.parse(state.asleepUntil);
  const hadSleep = Number.isFinite(sFrom) && Number.isFinite(sUntil) && sUntil > sFrom;

  let sleepHours = 0;
  let woke: WakeResult | null = null;
  let wokeEndMs = 0;
  /** 这次结算里「显式睡眠」真的占了哪一段。补睡要把它挖掉，不能数两遍。 */
  let sleepSeg: { from: number; to: number } | null = null;

  if (hadSleep) {
    /*
     * 饿醒：饱腹掉到 `CRITICAL` 的那一刻她睡不下去了。
     *
     * 这一条是「睡前该吃点东西」唯一的落点。不做的话，睡前饱腹 20 睡八小时，
     * 醒来 −28.8，中间没有任何后果 —— 那睡觉就成了一个免费的时间加速器。
     */
    const perHour = SLEEP_DECAY_PER_HOUR.food;
    const hungryAt = before.food > CRITICAL
      ? from + ((before.food - CRITICAL) / perHour) * 3_600_000
      : from;

    const planEnd = Math.min(to, sUntil);
    const sleepEnd = Math.min(planEnd, hungryAt);

    const lo = Math.max(fromMs, sFrom);
    sleepHours = Math.max(0, (sleepEnd - lo) / 3_600_000);
    /* 7 天封顶之外的那部分睡眠不结算，按醒着算。 */
    sleepHours = Math.min(sleepHours, hours);
    if (sleepHours > 0) sleepSeg = { from: lo, to: lo + sleepHours * 3_600_000 };

    /*
     * 醒来发生在 7 天封顶窗口之内（`sleepEnd > fromMs`）才结算 `woke` ——
     * 十天前睡醒或饿醒的事，十天后上线不该挂一条「刚醒」心情或推饿醒提醒。
     * `enough` / `short` 按整觉实际时长（`sleepEnd - sFrom`）判，不被 7 天截断冤枉成没睡够。
     */
    if (sleepEnd > fromMs) {
      const actualHours = Math.max(0, (sleepEnd - sFrom) / 3_600_000);
      if (sleepEnd < planEnd) {
        woke = { hours: actualHours, reason: 'hungry' };
        wokeEndMs = sleepEnd;
      } else if (to >= sUntil) {
        woke = {
          hours: actualHours,
          reason: actualHours >= SLEEP_ENOUGH_HOURS ? 'enough' : 'short',
        };
        wokeEndMs = sUntil;
      }
    }
  }

  /*
   * 单 37：三级只读睡眠仲裁（P1_travel > P2_home > P3_awake）。
   * 与 broadcastLife() 共用 resolveSleepArbitrationSlice；自然到点醒时即使 Journey
   * 先巡检把切片标成 inactive/early_wake，也按真实睡段恢复 P1 口径（不延长实时 P1）。
   */
  state.homeNightDecayRelief = computeHomeNightDecayRelief({ homeDecor: state.homeDecor });
  const rawSliceForArb = ext?.journeySleep?.travelSleepSlice ?? null;
  const naturalWakeNow = Boolean(woke && (woke.reason === 'enough' || woke.reason === 'short'));
  const sliceForArb = naturalWakeNow && rawSliceForArb && !rawSliceForArb.active
    ? { ...rawSliceForArb, active: true, endedAtMs: null, endReason: null }
    : rawSliceForArb;
  const sleepArbEvalMs = hadSleep ? Math.min(to, Math.max(sFrom, sUntil - 1)) : to;
  const sleepArb = resolveSleepArbitrationSlice(state, {
    phase: ext?.journeySleep?.phase || ext?.phase || (strictHome ? 'home' : ''),
    travelSleepSlice: sliceForArb,
    roomTypeId: ext?.journeySleep?.roomTypeId ?? null,
    appliedSleepSessionIds: state.appliedSleepRecoverySessionIds ?? [],
  }, sleepArbEvalMs);
  const p1TravelSleep = sleepArb.level === 'P1_travel';

  /* ---------------- 活动 / 上班时间段（非 sleep） ---------------- */

  let actHours = 0;
  const completed: CompletedTask[] = [];
  const choreSteps: NonNullable<AdvanceResult['choreSteps']> = [];
  const workCaught: Condition[] = [];
  const actTask = state.activity && state.activity.id !== 'sleep' ? state.activity : null;
  if (actTask) {
    const aFrom = Date.parse(actTask.from);
    const aUntil = Date.parse(actTask.until);
    if (Number.isFinite(aFrom) && Number.isFinite(aUntil) && aUntil > aFrom) {
      const lo = Math.max(fromMs, aFrom);
      const choreStop = actTask.farmChore
        ? advanceFarmChore(state, actTask.farmChore, Math.min(to, aUntil), choreSteps)
        : undefined;
      const hi = choreStop?.at ?? Math.min(to, aUntil);
      const segMins = Math.max(0, (hi - lo) / 60_000);
      actHours = Math.min(segMins / 60, Math.max(0, hours - sleepHours));
      const actualMins = actHours * 60;

      const activeMood = moodSummary(state, new Date(fromMs));
      const INSPIRE_ACTS = new Set(['paint', 'craft_shop', 'miniature', 'study', 'cook', 'live_show']);
      /* 与快照共用同一纯函数，面板外推的净速就是这里实际结算的净速。 */
      const rates = effectiveActivityVitalRatesPerSec(state, actTask, now, {
        activeMood, streetMods: sMods, homeBonuses,
      });
      for (const key of Object.keys(DECAY_PER_HOUR) as VitalKey[]) {
        const delta = (rates[key] ?? 0) * actualMins * 60;
        state.vitals[key] = clamp100(state.vitals[key] + delta);
        if (delta > 0 && state.vitals[key] >= LOW + 15 && state.nagged) {
          delete state.nagged[key];
          delete state.nagged[`crit:${key}`];
          delete state.nagged[`zero:${key}`];
        }
      }

      if (actTask.knowPerMin && actTask.knowPerMin > 0) {
        const gainKnow = actTask.knowPerMin * actualMins * streetGainFactor(sMods, 'know') * activeMood.studyMult * studyKnowMult;
        if (state.knowledge < KNOWLEDGE_MAX) {
          state.knowledge = Math.min(KNOWLEDGE_MAX, state.knowledge + gainKnow);
        }
        if (state.knowledgeSystem && actTask.kind !== 'work') {
          const actKd = knowledgeDomainForAct(actTask.id) ?? 'general';
          const inspireAdd = (actKd === 'art' || actKd === 'craft' || actKd === 'cooking' || INSPIRE_ACTS.has(actTask.id))
            ? (homeBonuses.inspirationBonus ?? 0) * 0.5
            : 0;
          addKnowledgeProgress(state.knowledgeSystem, gainKnow * 0.12, actKd, hi, {
            homeEfficiencyBonus: homeBonuses.knowledgeEfficiency,
            focusBonus: mfMods.knowledgeBonus + inspireAdd,
          });
        }
      }

      if (actTask.fitPerMin && actTask.fitPerMin > 0) {
        const gainFit = actTask.fitPerMin * actualMins * streetGainFactor(sMods, 'fit') * activeMood.fitMult * fitGainMult;
        state.fitness = Math.min(FITNESS_MAX, state.fitness + gainFit);
      }

      /* 按流逝分钟扣钱（整数元累进，不留浮点尾巴）。 */
      let outOfCash = false;
      if (actTask.costPerMin && actTask.costPerMin > 0) {
        const prevAcc = actTask.costAcc ?? 0;
        const nextAcc = prevAcc + actTask.costPerMin * actualMins;
        const paidSoFar = actTask.costPaid ?? 0;
        const targetInt = hi >= aUntil ? Math.round(nextAcc) : Math.floor(nextAcc + 1e-9);
        const needInt = Math.max(0, targetInt - paidSoFar);
        reconcileExternalCashMutation(state.money);
        const useOwnOnly = actTask.kind === 'work' || actTask.walletScope === 'own_only';
        const availCash = useOwnOnly
          ? Math.floor(state.money.ownCash ?? 0)
          : Math.floor((state.money.ownCash ?? 0) + (state.money.allowanceCash ?? 0));
        const take = Math.min(Math.max(0, availCash), needInt);
        if (take > 0) {
          const deb = debitWallet(state, { amount: take, scope: useOwnOnly ? 'own_only' : 'basic_living' });
          if (deb.ok) {
            actTask.costPaidOwn = round2((actTask.costPaidOwn ?? 0) + Math.abs(deb.ownDelta));
            actTask.costPaidAllowance = round2((actTask.costPaidAllowance ?? 0) + Math.abs(deb.allowanceDelta));
            if (actTask.curiosityReservationId) {
              consumeCuriosityReservationCents(state as unknown as CuriositySpendStateSlice, actTask.curiosityReservationId, Math.round(take * 100), hi);
            }
          }
        }
        actTask.costAcc = nextAcc;
        actTask.costPaid = paidSoFar + take;
        if (take < needInt) outOfCash = true;
      }

      const outOfEnergy = Boolean(actTask.certExam && state.vitals.energy <= 0);
      const isPackCraft = Boolean(
        actTask.pendingCraft || actTask.id === 'cook' && (actTask.label.includes('打包') || actTask.label.includes('工作台') || actTask.label.includes('入作品仓')),
      );
      const autoFinishFull = Boolean(
        actTask.kind === 'act'
        && AUTO_FINISH_EAT_ACTS.has(actTask.id)
        && !isPackCraft
        && !actTask.startedFull
        && !actTask.noAutoFinish
        && state.vitals.food >= 100
        && (hi - aFrom) >= 5 * 60_000
        && to < aUntil,
      );

      if (to >= aUntil || choreStop || outOfCash || outOfEnergy || autoFinishFull) {
        const endAt = new Date(hi);
        /* 单 43：只在真正到点完工时记台账（取消/打断/提前吃饱都不算），按完工瞬时 + 开工时区归日。 */
        if (to >= aUntil && !choreStop && !outOfCash && !outOfEnergy) {
          const doneCategory: CompletedCategory | null = actTask.kind === 'work' ? 'work'
            : actTask.kind === 'act' && (actTask.id === 'wash' || actTask.id === 'nap' || actTask.id === 'rest')
              ? (actTask.id === 'wash' ? 'wash' : 'rest')
              : actTask.kind === 'act' && (actTask.courseAttend || actTask.id === 'study') ? 'study'
                : actTask.kind === 'act' && actTask.hobbyTask ? 'hobby' : null;
          if (doneCategory) {
            recordCompletedActivity(
              state, doneCategory, actTask.hobbyTask?.taskId ?? actTask.id, endAt,
              actTask.timezone ?? state.lastKnownTimezone ?? state.homeTimezone ?? undefined,
            );
          }
        }
        const totalPaid = actTask.costPaid ?? 0;
        if (actTask.kind === 'work') {
          const doneMins = Math.max(0, (hi - aFrom) / 60_000);
          const ratio = Math.min(1, doneMins / Math.max(1, actTask.minutes));
          const def = findJob(actTask.id, mergeJobList(ext?.extraJobs));
          let earned = Math.round(actTask.workPay ?? 0);
          let gradeLabel: string | undefined;
          let gradeText: string | undefined;
          let gradeKind: ReturnType<typeof rollWorkGrade>['grade'] | undefined;
          let wage: ShiftPay | undefined;
          const workMods = actTask.workStreetMods ?? sMods;
          const street = streetGainFactor(workMods, 'work');

          const workMood = !outOfCash && def ? moodSummary(state, endAt) : null;
          if (outOfCash) {
            earned = Math.round((actTask.workPay ?? 0) * ratio * 0.6);
          } else if (def?.hasVariance && workMood && earned > 0) {
            const exp = def.domain ? (state.skills[def.domain] ?? 0) : 0;
            const trainedCnt = def.domain ? (state.trained[def.domain] ?? 0) : 0;
            const endMs = endAt.getTime();
            const hasFreshVeg = Boolean(state.freshVegUntil && Date.parse(state.freshVegUntil) > endMs);
            const g = rollWorkGrade({
              domainExp: exp,
              trainedCount: trainedCnt,
              energy: state.vitals.energy,
              hasBadCond: state.conditions.length > 0,
              hasHangover: state.conditions.some((c) => c.id === 'hangover'),
              hasBadMood: workMood.polarity === 'bad',
              hasGoodMood: workMood.polarity === 'good',
              moodScoreDelta: workMood.workScoreDelta,
              hasFreshVeg,
              domain: def.domain,
              jobName: actTask.label,
              roll: ext?.gradeRoll,
            });
            gradeLabel = g.label;
            gradeText = g.text;
            gradeKind = g.grade;
            // 旧品质报价仍按原顺序取整，保底按含街道的整班标准拆一次，垫料不参与判级。
            const rated = Math.round(Math.round((actTask.workPay ?? 0) * g.mult) * street);
            wage = splitShiftPay(Math.round(earned * street), rated, 1);
          }
          const income = workIncome(wage?.gross ?? Math.max(0, Math.round(earned * street)), actTask.workSharedRental?.fee ?? 0);
          earned = income.earned;
          const sharedRentalPaid = income.rental;
          const sharedRentalVenue = actTask.workSharedRental?.venueName;

          let loanGarnished: LoanGarnishResult | undefined;
          if (earned > 0) {
            creditWallet(state, earned, 'own', { countAsEarned: true });
            if (hasOverdueLoan(state)) {
              const g = garnishOverdueFromIncome(state, earned, endAt);
              if (g.deductedTotal > 0) loanGarnished = g;
            }
          }
          let maintainPaid = 0;
          let maintainKey: string | undefined;
          let maintainLabel: string | undefined;
          let maintainNotice: string | undefined;
          let streakNotice: string | undefined;
          if (!outOfCash) {
            state.job.days += 1;
            if (def?.domain) {
              const gain = (def.tier === 'odd' ? 2 : def.tier === 'skilled' ? 3 : def.tier === 'certified' ? 3.5 : 4) * trainExpMult;
              state.skills[def.domain] = Math.min(100, (state.skills[def.domain] ?? 0) + gain);
            }
            if (state.knowledgeSystem) {
              const endMs = endAt.getTime();
              const jobKd = def ? knowledgeDomainForJob(actTask.id, def.domain, def.cert) : 'general';
              refreshKnowledgeDomainActivity(state.knowledgeSystem, jobKd, endMs);
              if (gradeKind !== 'smash') {
                const jobProg = def?.tier === 'professional' ? 0.25 : def?.tier === 'certified' ? 0.20 : def?.tier === 'skilled' ? 0.15 : 0.10;
                const domAdd = homeBonuses.domainKnowledgeBonus[jobKd] ?? 0;
                addKnowledgeProgress(state.knowledgeSystem, jobProg, jobKd, endMs, {
                  homeEfficiencyBonus: Math.min(homeBonuses.caps.knowledgeEfficiency, homeBonuses.knowledgeEfficiency + domAdd),
                  focusBonus: mfMods.knowledgeBonus,
                });
              }
            }
            const rawFitGain = def?.fitnessGain ?? (PHYSICAL_JOB_IDS.has(actTask.id) ? 1.5 : 0);
            if (rawFitGain > 0) {
              state.fitness = Math.min(FITNESS_MAX, state.fitness + rawFitGain * streetGainFactor(workMods, 'fit') * activeMood.fitMult * fitGainMult);
            }
            if (def?.streakTag) {
              const workDay = isValidDayKey(actTask.workStartedDay)
                ? actTask.workStartedDay
                : dateKeyForInstantInZone(endAt, actTask.timezone || state.lastKnownTimezone || state.homeTimezone || undefined);
              const dObj = new Date(`${workDay}T12:00:00Z`);
              dObj.setUTCDate(dObj.getUTCDate() - 1);
              const prevDay = dObj.toISOString().slice(0, 10);
              const tag = def.streakTag;
              if (state.jobStreak?.day === workDay) {
                state.jobStreak[tag] = (state.jobStreak[tag] ?? 0) + 1;
              } else if (state.jobStreak?.day === prevDay) {
                const prevCount = state.jobStreak[tag] ?? 0;
                state.jobStreak = { day: workDay, labor: 0, social: 0, focus: 0 };
                state.jobStreak[tag] = prevCount + 1;
              } else {
                state.jobStreak = { day: workDay, labor: 0, social: 0, focus: 0 };
                state.jobStreak[tag] = 1;
              }
              const cnt = state.jobStreak[tag];
              if (cnt >= 2) {
                const tagLabel = tag === 'labor' ? '重体力' : tag === 'social' ? '高社交消耗' : '高专注';
                streakNotice = `已连续 ${cnt} 天干${tagLabel}活，眼下精力余 ${Math.round(state.vitals.energy)}，注意换换节奏歇一歇。`;
              }
            }
            const mKey = (!actTask.workSharedRental && def) ? jobMaintainKey(actTask.id, def.equip, state.gear) : null;
            if (mKey && EQUIP_MAINTAIN[mKey]) {
              const rule = EQUIP_MAINTAIN[mKey];
              state.equipUsage = state.equipUsage ?? {};
              const nextCount = (state.equipUsage[mKey] ?? 0) + 1;
              const mName = equipMaintainName(mKey);
              if (nextCount >= rule.every) {
                reconcileExternalCashMutation(state.money);
                if ((state.money.ownCash ?? 0) >= rule.cost) {
                  debitWallet(state, { amount: rule.cost, scope: 'own_only' });
                  state.equipUsage[mKey] = 0;
                  state.equipPendingMaintain = (state.equipPendingMaintain ?? []).filter((x) => x !== mKey);
                  maintainPaid = rule.cost;
                  maintainKey = mKey;
                  maintainLabel = mName;
                  maintainNotice = `「${mName}」累计用了 ${nextCount} 次，已自动扣 ${rule.cost} 元完成保养。`;
                } else {
                  state.equipUsage[mKey] = nextCount;
                  state.equipPendingMaintain = state.equipPendingMaintain ?? [];
                  if (!state.equipPendingMaintain.includes(mKey)) state.equipPendingMaintain.push(mKey);
                  maintainKey = mKey;
                  maintainLabel = mName;
                  maintainNotice = `「${mName}」累计用了 ${nextCount} 次已达保养周期，但自有资金不足 ${rule.cost} 元，已记为待保养（修好前暂停接对应活）。`;
                }
                remember(state, maintainNotice, endAt);
              } else {
                state.equipUsage[mKey] = nextCount;
                if (nextCount === rule.every - 1) {
                  maintainNotice = `「${mName}」再用 1 次就到保养周期了（届时需 ${rule.cost} 元维护费）。`;
                }
              }
            }
            if (def?.domain === 'photo' && photoMoodBonus > 0) {
              state.moodlets = state.moodlets.filter((m) => m.source !== 'photo-town');
              state.moodlets.push({
                id: `m-pt-${endAt.getTime().toString(36)}`,
                source: 'photo-town',
                text: '这座城的光线和街景真出片，拍得很畅快',
                kind: 'good',
                expiresAt: new Date(endAt.getTime() + (3 + Math.min(4, photoMoodBonus)) * 3_600_000).toISOString(),
              });
            }
          }

          let shiftSummary: string | undefined;
          if (state.shift && state.shift.jobId === actTask.id) {
            const baseOrders = gradeKind === 'brilliant' ? 11 : gradeKind === 'good' ? 9 : gradeKind === 'smash' ? 4 : gradeKind === 'passable' ? 5 : 7;
            const ordersDone = outOfCash ? Math.max(1, Math.round(baseOrders * ratio)) : baseOrders;
            const ordersMissed = gradeKind === 'smash' ? 2 : gradeKind === 'passable' ? 1 : 0;
            shiftSummary = `这一班跑了 ${ordersDone} 单${ordersMissed > 0 ? `（超时 ${ordersMissed} 单）` : ''}，入账 ${earned} 元`;
            state.shift = null;
          }

          let outputItem: WorkOutputItem | undefined;
          const outSpec = !outOfCash && gradeKind !== 'smash' && def ? jobOutputOf(actTask.id) : null;
          if (!outOfCash && gradeKind !== 'smash' && def && outSpec && workMood) {
            const exp = def.domain ? (state.skills[def.domain] ?? 0) : 0;
            const trainedCnt = def.domain ? (state.trained[def.domain] ?? 0) : 0;
            const q = rollWorkQuality(exp, {
              trainedCount: trainedCnt,
              moodPolarity: workMood.polarity,
              moodQualityDelta: workMood.craftQualityBonus,
              luckBonus: qualityLuckBonus + homeBonuses.craftQualityBonus + mfMods.workHighQualityPenalty,
              roll: ext?.qualityRoll ?? ext?.gradeRoll,
            });
            state.workOutputs = state.workOutputs ?? [];
            outputItem = addWorkOutput(state.workOutputs, {
              jobId: actTask.id,
              jobName: actTask.label,
              domain: def.domain,
              name: outSpec.name,
              quality: q.id,
              qualityLabel: q.label,
              value: Math.max(1, Math.round(outSpec.basePrice * q.valueMult)),
              createdAt: endAt.toISOString(),
            });
            /* 单 44：艺术出工副产不再自动塞柜（保留在作品仓不锁，由鱼或用户自行挑选陈列）。 */
          }
          if (!outOfCash && state.moodFacets) {
            const streakPhysical = (def?.streakTag === 'labor' || PHYSICAL_JOB_IDS.has(actTask.id) || actTask.workTier === 'odd' || actTask.workTier === 'skilled')
              ? (homeBonuses.streakLoadRelief.physical ?? 0)
              : 0;
            const streakFocus = def?.streakTag === 'focus' ? (homeBonuses.streakLoadRelief.focus ?? 0) : 0;
            const streakSocial = def?.streakTag === 'social' ? (homeBonuses.streakLoadRelief.social ?? 0) : 0;
            const totalWorkLoadRelief = Math.min(0.45, homeBonuses.loadRelief + streakPhysical + streakFocus + streakSocial);
            const moodBuf = Math.min(0.30, Math.max(0, Number(homeBonuses.moodBuffer) || 0));
            const rawFatigue = Math.max(1, Math.round(2 * (1 - totalWorkLoadRelief) * (1 - moodBuf)));
            const smashGloom = Math.max(1, Math.round(4 * (1 - (homeBonuses.gloomResist ?? 0)) * (1 - moodBuf)));
            state.moodFacets = applyMoodFacetDelta(state.moodFacets, gradeKind === 'brilliant'
              ? { pride: 6, fatigue: rawFatigue }
              : gradeKind === 'good'
                ? { pride: 3, fatigue: rawFatigue }
                : gradeKind === 'smash'
                  ? { gloom: smashGloom, fatigue: rawFatigue + 1 }
                  : { pride: 1, fatigue: rawFatigue });
          }
          if (!outOfCash && def && !inTripNow) {
            const spec = jobCycleSpecOf(def);
            if (spec) {
              state.jobCycleProgress = state.jobCycleProgress ?? {};
              state.jobCycleLastAwarded = state.jobCycleLastAwarded ?? {};
              const endMs = endAt.getTime();
              const workZone = actTask.timezone || state.lastKnownTimezone || state.homeTimezone || undefined;
              const awardDayKey = dateKeyForInstantInZone(endAt, workZone);
              const workDayKey = isValidDayKey(actTask.workStartedDay)
                ? actTask.workStartedDay
                : dateKeyForInstantInZone(new Date(aFrom), workZone);
              const lastAward = state.jobCycleLastAwarded[spec.groupKey];
              if (!(lastAward && lastAward.workDayKey === workDayKey)) {
                const rawPrev = state.jobCycleProgress[spec.groupKey];
                let activeCycle: ResolvedJobCycleEntry;
                if (rawPrev) {
                  const prevResolved = resolveJobCycleEntry(spec.groupKey, rawPrev, spec);
                  const win = evaluateCycleWindow(prevResolved, workDayKey);
                  if (win.expired) {
                    const startedDay = workDayKey;
                    const expiresDay = addCalendarDays(startedDay, Math.max(1, spec.windowDays) - 1);
                    activeCycle = {
                      shiftsDone: 1,
                      startedAtMs: endMs,
                      expiresAtMs: localDayEndExclusiveMs(expiresDay),
                      startedDay,
                      expiresDay,
                      windowDays: spec.windowDays,
                    };
                  } else {
                    activeCycle = {
                      ...prevResolved,
                      shiftsDone: prevResolved.shiftsDone + 1,
                    };
                  }
                } else {
                  const startedDay = workDayKey;
                  const expiresDay = addCalendarDays(startedDay, Math.max(1, spec.windowDays) - 1);
                  activeCycle = {
                    shiftsDone: 1,
                    startedAtMs: endMs,
                    expiresAtMs: localDayEndExclusiveMs(expiresDay),
                    startedDay,
                    expiresDay,
                    windowDays: spec.windowDays,
                  };
                }
                if (activeCycle.shiftsDone >= spec.cycleShifts) {
                  creditWallet(state, spec.bonusAmount, 'own', { countAsEarned: true });
                  cycleBonuses.push({
                    groupKey: spec.groupKey,
                    bonus: spec.bonusAmount,
                    shiftsDone: activeCycle.shiftsDone,
                    windowDays: spec.windowDays,
                  });
                  state.noticeBoard = pushNotice(state.noticeBoard ?? [], {
                    category: 'system',
                    title: `周期出工达标奖 +${spec.bonusAmount} 元`,
                    body: `${spec.windowDays} 天内完成 ${activeCycle.shiftsDone} 班对应职业（${actTask.label}），周期绩效奖金 ${spec.bonusAmount} 元已入自有资金。`,
                    createdAtMs: endMs,
                    dedupeKey: `cycle-${spec.groupKey}-${workDayKey}`,
                  }, endMs);
                  remember(state, `${spec.windowDays} 天内干满 ${activeCycle.shiftsDone} 班${actTask.label}同类活，领到了 ${spec.bonusAmount} 元周期奖金。`, endAt);
                  state.jobCycleLastAwarded[spec.groupKey] = {
                    workDayKey,
                    awardDayKey,
                    bonus: spec.bonusAmount,
                    shiftsDone: activeCycle.shiftsDone,
                    windowDays: spec.windowDays,
                    ...(actTask.label ? { jobLabel: actTask.label } : {}),
                  };
                  delete state.jobCycleProgress[spec.groupKey];
                } else {
                  state.jobCycleProgress[spec.groupKey] = activeCycle;
                }
              }
            }
          }

          if (!outOfCash && state.vitals.energy <= CRITICAL && !state.conditions.some((c) => c.id === 'overwork' || c.id === 'exhausted')) {
            const ov: Condition = {
              id: 'overwork',
              since: endAt.toISOString(),
              until: new Date(endAt.getTime() + 1.5 * 86_400_000).toISOString(),
              text: `你连着出工过劳静养中。浑身乏力，${sickRestAdvice(inTripNow)}`,
            };
            state.conditions.push(ov);
            workCaught.push(ov);
            remember(
              state,
              inTripNow
                ? '连着出工累过头了，哪儿也别去，得在酒店静养一阵。'
                : '连着出工累过头了，需要闭门静养一阵，最多在家照料动植物或去社区诊所看病。',
              endAt,
            );
          }

          const matPaid = Math.max(0, Math.round(actTask.workMaterialPaid ?? def?.materialCost ?? 0));
          if (!outOfCash && def) {
            const stdGross = Math.max(0, Math.round(Math.round(actTask.workPay ?? 0) * street));
            const stdAfterRental = workIncome(stdGross, actTask.workSharedRental?.fee ?? 0).earned;
            const standardNetPay = Math.max(0, Math.round(stdAfterRental - matPaid));
            const baselineDay = isValidDayKey(actTask.workStartedDay)
              ? actTask.workStartedDay
              : dateKeyForInstantInZone(endAt, actTask.timezone || state.lastKnownTimezone || state.homeTimezone || undefined);
            const isPureDestinationGig = def.place === 'destination' && !(def.cities && def.cities.length > 0);
            recordCompletedWorkBaseline(state, {
              dayKey: baselineDay,
              source: 'work',
              jobId: def.id,
              jobName: def.name,
              standardNetPay,
              place: def.place ?? 'home',
            }, { isPureDestinationGig });
          }
          const wageText = wage && gradeLabel
            ? formatShiftPay(wage)
              + (sharedRentalPaid ? `，${sharedRentalVenue}共享场地器材日租 -¥${sharedRentalPaid}（自有买断后免租并享 +8% 收益）` : '')
              + `，入账 ${earned} 元` + (matPaid ? `，已垫材料 ${matPaid} 元，净得 ${earned - matPaid} 元` : '')
              + (maintainPaid ? `，另付保养 ¥${maintainPaid}` : '')
              + (loanGarnished ? `，另还逾期贷款 ¥${loanGarnished.deductedTotal}` : '')
            : undefined;
          if (!outOfCash && gradeKind === 'smash') {
            const endMs = endAt.getTime();
            state.moodlets = state.moodlets.filter((m) => m.source !== 'work-smash');
            state.moodlets.push({
              id: `m-smash-${endMs.toString(36)}`,
              source: 'work-smash',
              text: `${actTask.label}这趟办砸了，没拿到绩效，心里有点懊恼`,
              kind: 'bad',
              expiresAt: new Date(endMs + 4 * 3_600_000).toISOString(),
            });
            state.noticeBoard = pushNotice(state.noticeBoard ?? [], {
              category: 'system',
              title: `「${actTask.label}」完班保底，未获绩效`,
              body: `${actTask.label}（${gradeLabel}），${wageText}。`,
              createdAtMs: endMs,
              dedupeKey: `work-smash-${actTask.id}-${Math.floor(endMs / 60_000)}`,
            }, endMs);
          }

          const outText = outputItem ? `，做出【${outputItem.qualityLabel}】${outputItem.name}` : '';
          const rentalBit = sharedRentalPaid > 0
            ? `（${sharedRentalVenue ?? '共享场地'}器材日租 -¥${sharedRentalPaid}，自有买断后免租并享 +8% 收益）`
            : '';
          const recText = wageText
            ? `${actTask.label}（${gradeLabel}${shiftSummary ? ` · ${shiftSummary}` : ''}），${wageText}${outText}。`
            : shiftSummary
              ? `${actTask.label}收工：${shiftSummary}${rentalBit}${outText}。`
              : `${actTask.label}，挣了 ${earned} 元${rentalBit}${outText}。`;
          remember(state, recText, endAt);
          completed.push({
            kind: 'work',
            id: actTask.id,
            label: actTask.label,
            costPaid: totalPaid,
            workEarned: earned,
            stoppedEarly: outOfCash,
            gradeLabel,
            gradeText,
            ...(wage ? { wage, wageText } : {}),
            ...(gradeKind ? { gradeKind } : {}),
            ...(matPaid > 0 ? { materialPaid: matPaid } : {}),
            ...(sharedRentalPaid > 0 ? { sharedRentalPaid, sharedRentalVenue } : {}),
            ...(actTask.workOwnedGearBonus && actTask.workOwnedGearBonus > 0 ? { ownedGearBonus: actTask.workOwnedGearBonus } : {}),
            shiftSummary,
            ...(outputItem ? { outputItem } : {}),
            ...(loanGarnished ? { loanGarnished } : {}),
            ...(maintainPaid > 0 ? { maintainPaid } : {}),
            ...(maintainKey ? { maintainKey } : {}),
            ...(maintainLabel ? { maintainLabel } : {}),
            ...(maintainNotice ? { maintainNotice } : {}),
            ...(streakNotice ? { streakNotice } : {}),
          });
        } else {
          if (!outOfCash && state.moodFacets && !actTask.skipActMoodFacetDelta) {
            const actDelta = actMoodFacetDelta(actTask.id);
            const inspireBoost = (homeBonuses.inspirationBonus ?? 0) > 0 && INSPIRE_ACTS.has(actTask.id)
              ? {
                  focus: (actDelta.focus ?? 0) + Math.max(1, Math.round(6 * homeBonuses.inspirationBonus)),
                  pride: (actDelta.pride ?? 0) + Math.max(1, Math.round(5 * homeBonuses.inspirationBonus)),
                }
              : {};
            const mergedDelta = { ...actDelta, ...inspireBoost };
            if (moodRecoveryBonus > 0) {
              const recMult = 1 + moodRecoveryBonus;
              const scaleRec = (v: number) => Math.round(v * recMult * 1000) / 1000;
              if ((mergedDelta.cozy ?? 0) > 0) mergedDelta.cozy = scaleRec(mergedDelta.cozy!);
              if ((mergedDelta.focus ?? 0) > 0) mergedDelta.focus = scaleRec(mergedDelta.focus!);
              if ((mergedDelta.pride ?? 0) > 0) mergedDelta.pride = scaleRec(mergedDelta.pride!);
              if ((mergedDelta.fatigue ?? 0) < 0) mergedDelta.fatigue = -scaleRec(Math.abs(mergedDelta.fatigue!));
              if ((mergedDelta.gloom ?? 0) < 0) mergedDelta.gloom = -scaleRec(Math.abs(mergedDelta.gloom!));
            }
            const actMoodBuf = Math.min(0.30, Math.max(0, Number(homeBonuses.moodBuffer) || 0));
            if (actMoodBuf > 0) {
              if ((mergedDelta.fatigue ?? 0) > 0) {
                mergedDelta.fatigue = Math.round(mergedDelta.fatigue * (1 - actMoodBuf));
              }
              if ((mergedDelta.gloom ?? 0) > 0) {
                mergedDelta.gloom = Math.round(mergedDelta.gloom * (1 - actMoodBuf));
              }
            }
            if (Object.keys(mergedDelta).length > 0) {
              state.moodFacets = applyMoodFacetDelta(state.moodFacets, mergedDelta);
            }
          }
          if (actTask.mood && !outOfCash && !actTask.hobbyTask) {
            const extraSocialHrs = socialMoodBonus > 0 && ['meet', 'chat', 'mall', 'karaoke', 'picnic', 'live_show'].includes(actTask.id)
              ? Math.min(3, socialMoodBonus * 0.5)
              : 0;
            state.moodlets = state.moodlets.filter((m) => m.source !== actTask.id);
            state.moodlets.push({
              id: `m-${endAt.getTime().toString(36)}-${Math.random().toString(36).slice(2, 6)}`,
              source: actTask.id,
              text: actTask.mood.text,
              kind: actTask.mood.kind,
              expiresAt: new Date(endAt.getTime() + (actTask.mood.hours + extraSocialHrs) * 3_600_000).toISOString(),
            });
          }
          if (!outOfCash && actTask.id === 'feast') {
            const badIdx = state.moodlets.findIndex((m) => m.kind === 'bad' && Date.parse(m.expiresAt) > endAt.getTime());
            if (badIdx >= 0) {
              state.moodlets.splice(badIdx, 1);
            }
          }
          if (!outOfCash && actTask.id === 'see_doctor') {
            const cutMs = 18 * 3_600_000;
            state.conditions = state.conditions.map((c) => {
              if (!SICK_REST_IDS.has(c.id) && c.id !== 'injury') return c;
              return { ...c, until: new Date(Date.parse(c.until) - cutMs).toISOString() };
            });
            remember(state, '去社区诊所看了医生、领了退热感冒药，恢复提前了一大截。', endAt);
          }
          let errandEarned = 0;
          let certResult: ActiveTask['certExam'] | undefined;
          let certRefunded: CompletedTask['certRefunded'] | undefined;
          let courseResult: CompletedTask['courseResult'] | undefined;
          let trainResult: CompletedTask['trainResult'] | undefined;
          let visitResult: CompletedTask['visitResult'] | undefined;
          let hobbyResult: HobbyCompletionResult | undefined;
          let completedScene: string | undefined = actTask.scene;
          let summary: string | undefined;
          if (outOfEnergy && actTask.certExam) {
            const ce = actTask.certExam;
            if (ce.price > 0) creditWallet(state, ce.price, 'own');
            if (state.certLast && state.certLast[ce.cert]) {
              const nextCertLast = { ...state.certLast };
              delete nextCertLast[ce.cert];
              state.certLast = nextCertLast;
            }
            certRefunded = { cert: ce.cert, price: ce.price, reason: '精力不足被迫中止' };
            remember(state, `考「${ce.cert}」时精力耗尽被迫中止，报名费 ${ce.price} 元已原路退回自有资金，歇息后再考。`, endAt);
          } else if (!outOfCash && actTask.certExam) {
            const ce = actTask.certExam;
            certResult = ce;
            if (ce.passed) {
              if (!state.job.certs.includes(ce.cert)) state.job.certs.push(ce.cert);
              state.certVerifiedAt = { ...(state.certVerifiedAt ?? {}), [ce.cert]: endAt.toISOString() };
              if (state.certWarnedCycle) delete state.certWarnedCycle[ce.cert];
              if (state.certExpiredPendingRenew) delete state.certExpiredPendingRenew[ce.cert];
              clearMatchingWantAndPending(state, [ce.cert]);
              state.moodFacets = applyMoodFacetDelta(state.moodFacets ?? defaultMoodFacets(), { pride: 12, focus: 4, gloom: -6 });
              remember(state, `考下了${ce.cert}，花了 ${ce.price} 元。`, endAt);
            } else {
              const cDef = certOf(ce.cert);
              state.moodlets = state.moodlets.filter((m) => m.source !== 'cert-fail');
              state.moodlets.push({
                id: `m-cert-${endAt.getTime().toString(36)}`,
                source: 'cert-fail',
                text: `${ce.cert}没考过，白花了 ${ce.price} 块`,
                kind: 'bad',
                expiresAt: new Date(endAt.getTime() + 6 * 3_600_000).toISOString(),
              });
              const moodBuf = Math.min(0.30, Math.max(0, Number(homeBonuses.moodBuffer) || 0));
              const failGloom = Math.max(1, Math.round(6 * (1 - (homeBonuses.gloomResist ?? 0)) * (1 - moodBuf)));
              state.moodFacets = applyMoodFacetDelta(state.moodFacets ?? defaultMoodFacets(), { gloom: failGloom, fatigue: Math.max(1, Math.round(4 * (1 - moodBuf))), pride: -3 });
              noteAutoPending(
                state,
                {
                  what: `重考${ce.cert}（${cDef ? KNOWLEDGE_DOMAIN_LABEL[cDef.domain] : ''}备考分需 ${cDef?.need ?? 0}）`,
                  blocked: cDef && certPrepScore(state.knowledge, state.knowledgeSystem?.allocated?.[cDef.domain] ?? 0) < cDef.need ? 'doubt' : 'money',
                  cost: ce.price,
                },
                endAt,
                ce.cert,
              );
              remember(state, `考${ce.cert}没过，${ce.price} 元报名费打了水漂。`, endAt);
            }
            if (state.moodFacets) {
              state.mood = computeTotalMood(state.moodFacets, {
                comfortTitleBonus: homeBonuses.comfortTitleMoodBonus,
                cabinetBonus: homeBonuses.cabinetMoodBonus,
                neighborCollectionBonus: homeBonuses.neighborCollectionBonus,
              });
            }
          } else if (!outOfCash && actTask.courseAttend) {
            const ca = actTask.courseAttend;
            const endMs = endAt.getTime();
            state.knowledgeSystem = normKnowledgeSystem(state.knowledgeSystem, state.knowledge, state.skills, endMs);
            const enrolled = state.knowledgeSystem.activeCourses.find((c) => c.courseId === ca.courseId);
            const def = findCourseDef(ca.domain, ca.tier);
            let prog = (def?.progressPerSession ?? 1.25) * activeMood.studyMult * studyKnowMult;
            let sessionsLeft = 0;
            let courseCompleted = false;
            if (enrolled) {
              enrolled.sessionsLeft = Math.max(0, enrolled.sessionsLeft - 1);
              sessionsLeft = enrolled.sessionsLeft;
              courseCompleted = enrolled.sessionsLeft <= 0;
            }
            if (courseCompleted) {
              prog += def?.completionBonusProgress ?? 0.5;
            }
            const domainAdd = homeBonuses.domainKnowledgeBonus[ca.domain] ?? 0;
            const res = addKnowledgeProgress(state.knowledgeSystem, prog, ca.domain, endMs, {
              homeEfficiencyBonus: Math.min(homeBonuses.caps.knowledgeEfficiency, homeBonuses.knowledgeEfficiency + domainAdd),
              focusBonus: mfMods.knowledgeBonus,
            });
            refreshKnowledgeDomainActivity(state.knowledgeSystem, ca.domain, endMs);
            state.moodFacets = applyMoodFacetDelta(state.moodFacets ?? defaultMoodFacets(), {
              focus: def?.focusPerSession ?? 2,
              ...(courseCompleted ? { pride: 6 } : { pride: 2 }),
            });
            state.mood = computeTotalMood(state.moodFacets, {
              comfortTitleBonus: homeBonuses.comfortTitleMoodBonus,
              cabinetBonus: homeBonuses.cabinetMoodBonus,
              neighborCollectionBonus: homeBonuses.neighborCollectionBonus,
            });
            if (courseCompleted && enrolled) {
              state.knowledgeSystem.activeCourses = state.knowledgeSystem.activeCourses.filter((c) => c.courseId !== enrolled.courseId);
              state.knowledgeSystem.completedCourses.push({
                courseId: enrolled.courseId,
                name: enrolled.name,
                domain: enrolled.domain,
                tier: enrolled.tier,
                completedAtMs: endMs,
                certificateNote: `${enrolled.name}结业纪念`,
              });
              /* 单 44：结业同步写永久索引；证书不再自动塞柜（可随时去荣誉柜挑选陈列）。 */
              recordCompletedCourseArchive(state.knowledgeSystem, enrolled.courseId, endMs);
              remember(state, `把「${ca.courseName}」的课全部上完结业了，获得 ${res.pointsGained} 点待分配学识点数${state.homeDecor && hasOwnedHonorCabinet(state.homeDecor) ? '；结业证书已收好，想陈列时随时可放进客厅荣誉展示柜' : ''}。`, endAt);
            } else {
              remember(state, `上完了一节「${ca.courseName}」（还剩 ${sessionsLeft} 课时）。`, endAt);
            }
            courseResult = {
              courseName: ca.courseName,
              domain: ca.domain,
              completed: courseCompleted,
              sessionsLeft,
              pointsGained: res.pointsGained,
            };
          } else if (actTask.farmChore) {
            summary = choreSummary(actTask.farmChore);
            remember(state, `${actTask.label}，${summary}`, endAt);
          } else if (!outOfCash && actTask.trainCourse) {
            const tc = actTask.trainCourse;
            const endMs = endAt.getTime();
            const knowGain = Math.max(1, Math.round(tc.knowGain * tc.studyMult * activeMood.studyMult * 10) / 10);
            const expGain = Math.max(1, Math.round(tc.expGain * tc.trainMult * 10) / 10);
            state.knowledge = Math.min(KNOWLEDGE_MAX, state.knowledge + knowGain);
            const nextExp = clamp100((state.skills[tc.domain] ?? 0) + expGain);
            state.skills[tc.domain] = nextExp;
            state.trained[tc.domain] = (state.trained[tc.domain] ?? 0) + 1;
            if (state.knowledgeSystem) {
              const kdMap: Record<SkillDomain, KnowledgeDomain> = {
                cooking: 'cooking',
                photo: 'art',
                writing: 'general',
                craft: 'craft',
                labor: 'general',
                social: 'general',
                admin: 'general',
                driving: 'general',
                arts: 'art',
              };
              const kd = kdMap[tc.domain] ?? 'general';
              const domainAdd = homeBonuses.domainKnowledgeBonus[kd] ?? 0;
              addKnowledgeProgress(state.knowledgeSystem, knowGain * 0.25, kd, endMs, {
                homeEfficiencyBonus: Math.min(homeBonuses.caps.knowledgeEfficiency, homeBonuses.knowledgeEfficiency + domainAdd),
                focusBonus: mfMods.knowledgeBonus,
              });
            }
            state.moodFacets = applyMoodFacetDelta(state.moodFacets ?? defaultMoodFacets(), { focus: 4, pride: 3 });
            state.mood = computeTotalMood(state.moodFacets, {
              comfortTitleBonus: homeBonuses.comfortTitleMoodBonus,
              cabinetBonus: homeBonuses.cabinetMoodBonus,
              neighborCollectionBonus: homeBonuses.neighborCollectionBonus,
            });
            clearMatchingWantAndPending(state, [tc.name]);
            remember(state, `上完了「${tc.name}」，花了 ${tc.price} 元，${SKILL_DOMAIN_LABEL[tc.domain]}熟练度到了 ${Math.round(nextExp)}。`, endAt);
            trainResult = {
              name: tc.name,
              domain: tc.domain,
              price: tc.price,
              domainExp: Math.round(nextExp),
              knowGain,
            };
          } else if (!outOfCash && actTask.visitNeighbor) {
            const vn = actTask.visitNeighbor;
            visitResult = vn;
            if (vn.giftName) {
              state.moodFacets = applyMoodFacetDelta(state.moodFacets ?? defaultMoodFacets(), {
                cozy: 2,
                pride: 2,
                gloom: -2,
              });
            }
            if (state.moodFacets) {
              state.mood = computeTotalMood(state.moodFacets, {
                comfortTitleBonus: homeBonuses.comfortTitleMoodBonus,
                cabinetBonus: homeBonuses.cabinetMoodBonus,
                neighborCollectionBonus: homeBonuses.neighborCollectionBonus,
              });
            }
            remember(
              state,
              `去${vn.target}家串门喝茶聊了会儿天${vn.giftName ? `（顺手带了份${vn.giftName}）` : ''}。`,
              endAt,
            );
          } else if (!outOfCash && actTask.hobbyTask) {
            /* 单 39：爱好场次完工按 taskId 幂等结算（加值/情绪/掉落/风格行为），仅完整到期才发奖。 */
            const fullComplete = hi >= aUntil && !choreStop && !outOfCash && !outOfEnergy;
            if (fullComplete) {
              hobbyResult = settleHobbyTaskOnComplete(state, actTask.hobbyTask, endAt.getTime(), strictHome);
              remember(state, hobbyResult.settled ? hobbyResult.text : `${actTask.label}结束了。`, endAt);
            } else {
              remember(state, `「${actTask.label}」中途结束了，未获得爱好结算。`, endAt);
            }
          } else if (!outOfCash && actTask.errandPay && actTask.errandPay > 0) {
            errandEarned = Math.round(actTask.errandPay);
            creditWallet(state, errandEarned, 'own', { countAsEarned: true });
            state.fitness = Math.min(FITNESS_MAX, state.fitness + 0.3 * streetGainFactor(sMods, 'fit') * activeMood.fitMult * fitGainMult);
            remember(
              state,
              `帮街坊${actTask.errandEmployer || '邻居'}照料农牧场完工，挣了 ${errandEarned} 元零花钱。`,
              endAt,
            );
          } else {
            const actDef = ACTS[actTask.id];
            if (!outOfCash) {
              const fitGain = (actTask.fitPerMin && actTask.fitPerMin > 0) ? 0 : (actDef?.fit ?? 0);
              if (fitGain > 0) state.fitness = Math.min(FITNESS_MAX, state.fitness + fitGain * streetGainFactor(sMods, 'fit') * activeMood.fitMult * fitGainMult);
              const craftGain = actDef?.craft ?? 0;
              if (craftGain > 0) {
                state.skills = state.skills ?? {};
                state.skills.craft = Math.min(100, (state.skills.craft ?? 0) + craftGain);
              }
              if (state.knowledgeSystem && !(actTask.knowPerMin && actTask.knowPerMin > 0)) {
                const actKd = knowledgeDomainForAct(actTask.id);
                if (actKd) {
                  const endMs = endAt.getTime();
                  const actProg = actTask.id === 'cook' ? 0.06 : 0.08;
                  const domAdd = homeBonuses.domainKnowledgeBonus[actKd] ?? 0;
                  const inspireAdd = (actKd === 'art' || actKd === 'craft' || actKd === 'cooking' || INSPIRE_ACTS.has(actTask.id))
                    ? (homeBonuses.inspirationBonus ?? 0) * 0.5
                    : 0;
                  addKnowledgeProgress(state.knowledgeSystem, actProg, actKd, endMs, {
                    homeEfficiencyBonus: Math.min(homeBonuses.caps.knowledgeEfficiency, homeBonuses.knowledgeEfficiency + domAdd),
                    focusBonus: mfMods.knowledgeBonus + inspireAdd,
                  });
                }
              }
            }
            if (actTask.id === 'workout' && (!outOfCash || (hi - aFrom) >= 5 * 60_000)) {
              state.workoutLastAt = endAt.toISOString();
            }
            const fallbackScene = !actTask.scene
              ? resolveActScene(actTask.id, { phase: ext?.phase, modeId: ext?.modeId, cityName: ext?.journeyCity, seatId: ext?.seatId, seat: ext?.seat }, state.street)
              : undefined;
            const finalScene = actTask.scene ?? fallbackScene ?? actDef?.scene;
            completedScene = finalScene;
            const sceneBit = finalScene ? `在${finalScene}` : '';
            const propText = actTask.dish || actTask.props || actDef?.props;
            const propBit = propText ? `（${propText}）` : '';
            const normalFinish = hi >= aUntil && !choreStop && !outOfCash && !outOfEnergy;
            const mealOrAuto = normalFinish || (autoFinishFull && !choreStop && !outOfCash && !outOfEnergy);
            if (actTask.pendingMeal && mealOrAuto) {
              finishPendingMeal(state, actTask.pendingMeal, endAt);
            }
            if (actTask.coopMealSocial && normalFinish) {
              const cm = actTask.coopMealSocial;
              state.duoCoopSocialMeals = state.duoCoopSocialMeals ?? [];
              const usedToday = state.duoCoopSocialMeals.filter((x) => x.dateKey === cm.dateKey).length;
              if (usedToday < 2) {
                state.vitals.social = Math.min(100, Math.max(0, Number(state.vitals.social) || 0) + 4);
                state.duoCoopSocialMeals.push({ dateKey: cm.dateKey, opId: cm.opId, atMs: endAt.getTime() });
              }
            }
            if (actTask.pendingConsume && normalFinish) {
              finishPendingConsume(state, actTask.pendingConsume, endAt, `${actTask.id}:${actTask.from}`);
            }
            if (actTask.pendingUsageReceipt && mealOrAuto) {
              recordUsageReceiptOnComplete(state, actTask.pendingUsageReceipt, endAt);
            }
            const craft = actTask.pendingCraft;
            const completion = craft && hi >= aUntil && !outOfCash ? finishPendingCraft(state, craft, endAt) : undefined;
            remember(
              state,
              completion ?? (outOfCash
                ? `钱花光了，「${actTask.label}」只好先停下来。`
                : autoFinishFull
                  ? `「${actTask.label}${propBit}」吃得饱饱的，顺手放下筷子收尾了。`
                  : `${sceneBit}${actTask.label}了${propBit}。`),
              endAt,
            );
          }
          completed.push({
            kind: 'act',
            id: actTask.id,
            finishedAtMs: hi,
            label: actTask.label,
            ...(actTask.dish ? { dish: actTask.dish } : {}),
            ...(actTask.props ? { props: actTask.props } : {}),
            costPaid: totalPaid,
            ...(actTask.costPaidOwn ? { costPaidOwn: actTask.costPaidOwn } : {}),
            ...(actTask.costPaidAllowance ? { costPaidAllowance: actTask.costPaidAllowance } : {}),
            workEarned: errandEarned,
            ...(actTask.errandEmployer ? { errandEmployer: actTask.errandEmployer } : {}),
            ...(certResult ? { certResult } : {}),
            ...(certRefunded ? { certRefunded } : {}),
            ...(courseResult ? { courseResult } : {}),
            ...(trainResult ? { trainResult } : {}),
            ...(visitResult ? { visitResult } : {}),
            ...(actTask.hobbyTask ? { hobbyTask: actTask.hobbyTask } : {}),
            ...(hobbyResult ? { hobbyResult } : {}),
            ...(completedScene ? { scene: completedScene } : {}),
            ...(summary ? { choreSummary: summary } : {}),
            ...(actTask.pendingCraft?.kind === 'cooked_dish' && hi >= aUntil && !outOfCash
              ? { cookedDish: actTask.pendingCraft.cookedDish } : {}),
            stoppedEarly: Boolean(choreStop) || outOfCash || outOfEnergy,
            reason: choreStop?.reason ?? (outOfCash ? '钱花光了' : (outOfEnergy ? '精力不足被迫中止' : undefined)),
          });
        }
        if (actTask.curiosityReservationId) {
          releaseCuriosityReservation(state as unknown as CuriositySpendStateSlice, actTask.curiosityReservationId, hi);
        }
        state.activity = null;
      }
    } else {
      if (state.activity?.curiosityReservationId) {
        releaseCuriosityReservation(state as unknown as CuriositySpendStateSlice, state.activity.curiosityReservationId, to);
      }
      state.activity = null;
    }
  }

  const awakeHours = Math.max(0, hours - sleepHours - actHours);
  const wholeDays = Math.floor(awakeHours / 24);
  const nightSlept = Math.min(
    offlineNightHours(fromMs, to, {
      ...(sleepSeg ? { skip: sleepSeg, fullNightOnly: true } : {}),
      ...(ext?.tzOffsetMin ? { tzOffsetMin: ext.tzOffsetMin } : {}),
      skipChuxiStayUp: true,
    }),
    awakeHours,
  );
  const effectiveAwakeHours = Math.max(0, awakeHours - nightSlept);

  /* ---------------- 结算 ---------------- */

  const { rates, softTransit, decayMood } = awakeDecayRates(state, now, homeBonuses, ext);
  /* 未截断的饱腹结算值：饭补要加在它上面。加在 clamp 之后，长离线会被「0 起点」放大成满值。 */
  let rawFoodAfterDecay = state.vitals.food;
  /* 睡眠段净速同源：与面板快照共用 effectiveSleepVitalRatesPerSec，绝不另算一套倍率。 */
  const sleepRates = effectiveSleepVitalRatesPerSec(state, now, {
    ext, streetMods: sMods, homeBonuses, p1TravelSleep, atHomeTown,
  });
  for (const key of Object.keys(DECAY_PER_HOUR) as VitalKey[]) {
    const awakeUsed = key === 'energy' ? awakeHours : effectiveAwakeHours;
    const sleepUsed = key === 'energy' ? sleepHours : (sleepHours + nightSlept);
    // 用分段值替换这段清醒衰减；显式睡眠、行动和离线补觉另按原规则结算。
    const worked = workDecay ? Math.min(awakeUsed, (workTo - workFrom) / 3_600_000) : 0;
    const v = state.vitals[key]
      - rates[key] * (awakeUsed - worked)
      - (workDecay ? workDecay[key] * (worked * 3_600_000 / (workTo - workFrom)) : 0)
      + sleepRates[key] * sleepUsed * 3600;
    if (key === 'food') rawFoodAfterDecay = v;
    state.vitals[key] = clamp100(v);
  }

  /*
   * 离线自理（2026-12-05 方案 3）：醒着、到当地饭点、会饿又有钱，就自己吃一顿。
   * 必须放在「离线四条地板 30」之前 —— 吃过饭就不该再被那条地板按住。
   */
  const selfMeals = settleOfflineSelfMeals(state, {
    fromMs,
    toMs: to,
    tzOffsetMin: ext?.tzOffsetMin ?? 0,
    beforeFood: before.food,
    rawFoodAfterDecay,
    sleepSeg: sleepSeg ?? null,
    /* 只有「主人真的离开过」才算她自己过日子的那一段；正常推进不自动喂。 */
    awayMs: ext?.awayMs ?? 0,
  });

  /*
   * 见识也掉（2026-11-17 Mr.Q）。
   *
   * **按总时长算，不按醒着的小时** —— 睡着的时候同样在忘。这一点和「娱乐/社交
   * 睡着不消耗」不同：那两条是活动，见识是痕迹。
   *
   * 也不乘住处减免：好房子挡得住潮气，挡不住脑子生锈。
   */
  if (state.knowledge > 0) {
    state.knowledge = Math.max(0, state.knowledge - KNOWLEDGE_DECAY_PER_HOUR * hours);
  }
  const knowDecayRes = state.knowledgeSystem
    ? decayKnowledge(state.knowledgeSystem, to, inTripNow, homeBonuses.graceBonusHours)
    : { warnings: [], decayed: {} };
  if (inTripNow && state.knowledgeSystem) {
    extendPracticalCoursesOnTrip(state.knowledgeSystem, hours * 3_600_000);
  }
  const expiredCoursesList = state.knowledgeSystem
    ? pruneExpiredCourses(state.knowledgeSystem, to).map((c) => c.name)
    : [];
  const travelFitMode: 'walk' | 'bike' | null = ext?.phase === 'traveling' && (ext.modeId === 'walk' || ext.modeId === 'bike')
    ? ext.modeId
    : null;
  if (travelFitMode && awakeHours > 0) {
    const tfSpec = TRAVEL_FIT_CONFIG[travelFitMode];
    const nowIso = now.toISOString();
    const prevTf = state.travelFit;
    const sameLeg = prevTf && prevTf.mode === travelFitMode
      && Number.isFinite(Date.parse(prevTf.lastAt))
      && (to - Date.parse(prevTf.lastAt)) <= 12 * 3_600_000;
    const baseAcc = sameLeg ? prevTf.accrued : 0;
    const capLeft = Math.max(0, tfSpec.cap - baseAcc);
    const gain = Math.min(
      capLeft,
      Math.max(0, tfSpec.perHour * awakeHours * streetGainFactor(sMods, 'fit') * decayMood.fitMult * fitGainMult),
    );
    if (gain > 0) {
      state.fitness = Math.min(FITNESS_MAX, state.fitness + gain);
    }
    const nextAcc = Math.min(tfSpec.cap, Math.round((baseAcc + gain) * 1e6) / 1e6);
    state.travelFit = { mode: travelFitMode, accrued: nextAcc, lastAt: nowIso };
    if (nextAcc >= 1.0) {
      state.workoutLastAt = nowIso;
    }
  } else {
    if (state.fitness > FITNESS_MIN) {
      state.fitness = Math.max(FITNESS_MIN, state.fitness - FITNESS_DECAY_PER_HOUR * hours * streetDecayFactor(sMods, 'fit'));
    }
    if (state.travelFit) {
      const tfMs = Date.parse(state.travelFit.lastAt);
      if (!Number.isFinite(tfMs) || (to - tfMs) > 2 * 3_600_000) {
        state.travelFit = undefined;
      }
    }
  }

  /*
   * 离线补睡与四条保底地板（2026-11-23）。
   *
   * 每**跨过一夜**（本地 23:00–07:00，至少盖住 4 小时）或整天离线，
   * 精力回到 85，其余四条（饱腹/清爽/娱乐/社交）设地板 30（若离线前本就低于 30，
   * 不倒涨回 30，按原值封底）。这样关机周末两天再开，不会一上线四条全归零。
   */
  if (wholeDays > 0 || nightSlept > 0) {
    state.vitals.energy = clamp100(Math.max(state.vitals.energy, 85));
    for (const key of ['food', 'clean', 'fun', 'social'] as const) {
      const floor = Math.min(before[key], OFFLINE_VITAL_FLOOR);
      if (state.vitals[key] < floor) state.vitals[key] = floor;
    }
    /*
     * 回上来了就把这一档的提醒配额清掉。
     *
     * 和显式睡眠醒来（`woke` 那段）、活动回精力那两处同一个规矩：精力已经回到
     * `LOW + 15` 以上，当天再掉下去时还该提醒一次。不清的话凌晨提醒过一次，
     * 傍晚真掉到 30 以下会被静音 —— 因为 `nagged.energy` 已经占着当天的位置。
     */
    if (state.vitals.energy >= LOW + 15 && state.nagged) {
      delete state.nagged.energy;
      delete state.nagged['crit:energy'];
      delete state.nagged['zero:energy'];
    }
  } else if (
    !sleepSeg
    && (ext?.awayMs ?? 0) >= OFFLINE_DAY_FLOOR_MIN_HOURS * 3_600_000
    && awakeHours >= OFFLINE_DAY_FLOOR_MIN_HOURS
  ) {
    for (const key of ['food', 'energy', 'clean', 'fun', 'social'] as const) {
      const floor = Math.min(before[key], OFFLINE_VITAL_FLOOR);
      if (state.vitals[key] < floor) state.vitals[key] = floor;
    }
  }

  /* ---------------- 住的开销（按本地自然日结算，一天一条不碎片化） ---------------- */

  const todayRentKey = localDateKey(now);
  const fromRentKey = Number.isFinite(from) ? localDateKey(new Date(from)) : todayRentKey;
  const storedHomeDay = typeof state.rentLastDay === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(state.rentLastDay)
    ? state.rentLastDay
    : null;
  const anchorHomeDay = storedHomeDay ?? fromRentKey;
  const rentDays = Math.min(7, Math.max(0, diffCalendarDays(anchorHomeDay, todayRentKey)));
  state.rentLastDay = storedHomeDay && storedHomeDay > todayRentKey ? storedHomeDay : todayRentKey;

  const effectiveMonthlyRent = state.sharedLease?.active && !state.sharedLease.stale && state.sharedLease.myMonthlyShare > 0
    ? state.sharedLease.myMonthlyShare
    : state.home.monthly;
  const perDay = effectiveMonthlyRent / 30;
  const rent = rentDays > 0 && effectiveMonthlyRent > 0 ? Math.round(perDay * rentDays) : 0;
  let rentMissed = false;
  let rentPaidOwn = 0;
  let rentPaidAllowance = 0;
  let rentOwnAfter: number | undefined;
  let rentAllowanceAfter: number | undefined;
  if (rent > 0) {
    reconcileExternalCashMutation(state.money);
    const totalAvail = round2((state.money.ownCash ?? 0) + (state.money.allowanceCash ?? 0));
    const paid = Math.min(rent, totalAvail);
    if (paid > 0) {
      const deb = debitWallet(state, { amount: paid, scope: 'basic_living' });
      if (deb.ok) {
        rentPaidOwn = Math.abs(deb.ownDelta);
        rentPaidAllowance = Math.abs(deb.allowanceDelta);
        rentOwnAfter = deb.ownAfter;
        rentAllowanceAfter = deb.allowanceAfter;
      }
    }
    rentMissed = paid + 1e-9 < rent;
    if (rentMissed) {
      remember(state, rentDays > 1 ? `最近 ${rentDays} 天的每日房租没凑够。` : '今天的每日房租没凑够。', now);
      const slForAdv = state.sharedLease;
      if (slForAdv?.active && !slForAdv.stale && slForAdv.allowRentAdvance) {
        const reqId = `${slForAdv.leaseId}:${todayRentKey}`;
        if (!slForAdv.rentShortfallRequests.some((r) => r.requestId === reqId)) {
          slForAdv.rentShortfallRequests.push({
            requestId: reqId,
            leaseId: slForAdv.leaseId,
            dateKey: todayRentKey,
            shortfallCents: Math.max(1, Math.round((rent - paid) * 100)),
            atMs: now.getTime(),
          });
          if (slForAdv.rentShortfallRequests.length > 60) slForAdv.rentShortfallRequests.splice(0, slForAdv.rentShortfallRequests.length - 60);
        }
      }
    }
  }
  let farmRentPaid = 0;
  const hasFarmAnnual = Boolean(state.dlcEstate?.farmLeases?.some(
    (l) => l.id === 'farm_annual' && (l.status === 'active' || (isDlcEstateFrozen(state) && l.status === 'hibernating')),
  ));
  if (!hasFarmAnnual && state.farm.leased && state.farm.leasedMonthly > 0) {
    const farmSinceDay = state.farm.leasedSince && Number.isFinite(Date.parse(state.farm.leasedSince))
      ? localDateKey(new Date(state.farm.leasedSince))
      : todayRentKey;
    const storedFarmDay = typeof state.farmRentLastDay === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(state.farmRentLastDay)
      ? state.farmRentLastDay
      : null;
    const anchorFarmDay = storedFarmDay && storedFarmDay > farmSinceDay ? storedFarmDay : farmSinceDay;
    const farmDays = Math.min(7, Math.max(0, diffCalendarDays(anchorFarmDay, todayRentKey)));
    state.farmRentLastDay = storedFarmDay && storedFarmDay > todayRentKey ? storedFarmDay : todayRentKey;
    const farmRent = farmDays > 0 ? Math.round((state.farm.leasedMonthly / 30) * farmDays) : 0;
    if (farmRent > 0) {
      reconcileExternalCashMutation(state.money);
      const ownAvail = round2(state.money.ownCash ?? 0);
      const paidFarm = Math.min(farmRent, ownAvail);
      if (paidFarm > 0) {
        const debFarm = debitWallet(state, { amount: paidFarm, scope: 'own_only' });
        if (debFarm.ok) farmRentPaid = Math.abs(debFarm.ownDelta);
      }
      if (paidFarm + 1e-9 < farmRent) {
        remember(state, farmDays > 1 ? `最近 ${farmDays} 天的城郊菜地租金没凑够。` : '今天的城郊菜地租金没凑够。', now);
      }
    }
  } else {
    state.farmRentLastDay = todayRentKey;
  }
  let ranchRentPaid = 0;
  const hasRanchAnnual = Boolean(state.dlcEstate?.farmLeases?.some(
    (l) => l.id === 'ranch_annual' && (l.status === 'active' || (isDlcEstateFrozen(state) && l.status === 'hibernating')),
  ));
  if (!hasRanchAnnual && state.ranch.leased && state.ranch.leasedMonthly > 0) {
    const ranchSinceDay = state.ranch.leasedSince && Number.isFinite(Date.parse(state.ranch.leasedSince))
      ? localDateKey(new Date(state.ranch.leasedSince))
      : todayRentKey;
    const storedRanchDay = typeof state.ranchRentLastDay === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(state.ranchRentLastDay)
      ? state.ranchRentLastDay
      : null;
    const anchorRanchDay = storedRanchDay && storedRanchDay > ranchSinceDay ? storedRanchDay : ranchSinceDay;
    const ranchDays = Math.min(7, Math.max(0, diffCalendarDays(anchorRanchDay, todayRentKey)));
    state.ranchRentLastDay = storedRanchDay && storedRanchDay > todayRentKey ? storedRanchDay : todayRentKey;
    const ranchRent = ranchDays > 0 ? Math.round((state.ranch.leasedMonthly / 30) * ranchDays) : 0;
    if (ranchRent > 0) {
      reconcileExternalCashMutation(state.money);
      const ownAvail = round2(state.money.ownCash ?? 0);
      const paidRanch = Math.min(ranchRent, ownAvail);
      if (paidRanch > 0) {
        const debRanch = debitWallet(state, { amount: paidRanch, scope: 'own_only' });
        if (debRanch.ok) ranchRentPaid = Math.abs(debRanch.ownDelta);
      }
      if (paidRanch + 1e-9 < ranchRent) {
        remember(state, ranchDays > 1 ? `最近 ${ranchDays} 天的城郊农牧场租金没凑够。` : '今天的城郊农牧场租金没凑够。', now);
      }
    }
  } else {
    state.ranchRentLastDay = todayRentKey;
  }
  const helperYieldBonuses = ext?.townBuffs ? {
    cropYieldBonus: Number(ext.townBuffs.crop_yield_bonus) || 0,
    ranchYieldBonus: Number(ext.townBuffs.ranch_yield_bonus) || 0,
    fishYieldBonus: Number(ext.townBuffs.fish_yield_bonus) || 0,
  } : undefined;
  const helperRun = (state.farmHelper.mode !== 'off' || Boolean(state.farmHelper.pendingErrand))
    ? runFarmHelperCatchup(state, now, { yieldBonuses: helperYieldBonuses })
    : null;
  let dlcSettlement: SettleDlcEstateResult | null = null;
  if (state.dlcEstate && !isDlcEstateFrozen(state)) {
    dlcSettlement = settleDlcEstateDaily(state, now, { inTrip: inTripNow });
    for (const ns of dlcSettlement.newlySick) {
      remember(state, `牧场里的「${ns.name}」有点${ns.label}（产出暂减三成半，带去看一下最多 ¥${ns.clinicFee}）。`, now);
    }
  }
  // 田地水分：降雨/帮手/庄园雇员/在途临托都视同照料，超过 48h 无水才枯苗。
  const sky = ext?.weatherSky ?? weatherOf(ext?.currentCity || state.street || '兰州', now).sky;
  const activeStaff = state.dlcEstate?.staffContracts ?? [];
  const protectedFromNeglect = state.farmHelper.mode === 'care' || state.farmHelper.mode === 'full'
    || activeStaff.some((s) => s.status === 'active' && s.role === 'estate_hand')
    || (inTripNow && activeStaff.some((s) => s.status === 'active' && s.role === 'trip_caretaker'));
  settleFarmMoisture(state, now, { isRaining: sky === '小雨', protectedFromNeglect });

  const loanSettlement = settleLoansOnAdvance(state, now, { rateMult: loanRateMult });

  /*
   * 醒了。
   *
   * **情绪要挂在这一刻**，不是睡下那一刻 —— 原来那条「睡够了，脑子是清的」
   * 只活 4 小时，睡下时挂上，第 4 小时就过期了，而那时她还在睡。
   * 「睡醒心情好」这件事在老版本里**永远不会发生**。
   */
  const iso = now.toISOString();
  let wakeSegmentForSettlement: SleepSegmentRecord | null = null;
  if (woke) {
    const wakeSessionId = resolveLifeSleepSessionId(state) || sleepArb.sleepSessionId
      || (Number.isFinite(sFrom) ? `sleep:${Math.round(sFrom)}` : '');
    const naturalWake = woke.reason === 'enough' || woke.reason === 'short';
    state.lastSleepWake = {
      ...(wakeSessionId ? { sessionId: wakeSessionId } : {}),
      reason: naturalWake ? woke.reason : (woke.reason === 'hungry' ? 'hungry' : 'early_wake'),
    };
    if (!naturalWake && wakeSessionId) {
      state.earlyWakeSessionId = wakeSessionId;
    }
    if (wakeSessionId && Number.isFinite(sFrom)) {
      const segEnd = Number.isFinite(wokeEndMs) && wokeEndMs > 0 ? wokeEndMs : Math.min(to, sUntil);
      const seg: SleepSegmentRecord = {
        sessionId: wakeSessionId,
        startedAtMs: Math.round(sFrom),
        endedAtMs: Math.round(segEnd),
        durationMs: Math.max(0, Math.round(segEnd - sFrom)),
        naturalWake,
        endReason: naturalWake ? (woke.reason === 'enough' ? 'enough' : 'short') : (woke.reason === 'hungry' ? 'hungry' : 'early_wake'),
        roomTypeId: rawSliceForArb?.roomTypeId ?? ext?.journeySleep?.roomTypeId ?? null,
        ...(rawSliceForArb?.sleepTag ? { sleepTag: rawSliceForArb.sleepTag } : {}),
        ...(rawSliceForArb?.legId ? { legId: rawSliceForArb.legId } : {}),
      };
      upsertSleepSegment(state, seg);
      wakeSegmentForSettlement = seg;
    }
    state.asleepFrom = '';
    state.asleepUntil = '';
    if (state.activity?.id === 'sleep') state.activity = null;
    if (state.vitals.energy >= LOW + 15 && state.nagged) {
      delete state.nagged.energy;
      delete state.nagged['crit:energy'];
      delete state.nagged['zero:energy'];
    }
    const w = woke;
    const mood = w.reason === 'enough'
      ? { text: '睡够了，脑子是清的', kind: 'good' as const }
      : w.reason === 'hungry'
        ? { text: '饿醒了，胃里空得慌', kind: 'bad' as const }
        : { text: '醒了，还没睡透', kind: 'bad' as const };
    state.moodlets = state.moodlets.filter((m) => m.source !== 'sleep');
    state.moodlets.push({
      id: `m-${now.getTime().toString(36)}-${Math.random().toString(36).slice(2, 6)}`,
      source: 'sleep',
      text: mood.text,
      kind: mood.kind,
      expiresAt: new Date(now.getTime() + (mood.kind === 'good' ? 4 : 2) * 3_600_000).toISOString(),
    });
    if (state.moodFacets) {
      const resist = homeBonuses.gloomResist ?? 0;
      const moodBuf = Math.min(0.30, Math.max(0, Number(homeBonuses.moodBuffer) || 0));
      const wakeDelta: Partial<MoodFacets> = w.reason === 'enough'
        ? { fatigue: -18, cozy: 8, focus: 8, gloom: -6 }
        : w.reason === 'hungry'
          ? { gloom: Math.max(1, Math.round(10 * (1 - resist) * (1 - moodBuf))), fatigue: Math.max(1, Math.round(6 * (1 - moodBuf))), cozy: -6 }
          : { fatigue: Math.max(1, Math.round(6 * (1 - moodBuf))), gloom: Math.max(1, Math.round(4 * (1 - resist) * (1 - moodBuf))), focus: -5 };
      if (w.reason === 'enough' && moodRecoveryBonus > 0) {
        const recMult = 1 + moodRecoveryBonus;
        const scaleRec = (v: number) => Math.round(v * recMult * 1000) / 1000;
        wakeDelta.fatigue = -scaleRec(18);
        wakeDelta.cozy = scaleRec(8);
        wakeDelta.focus = scaleRec(8);
        wakeDelta.gloom = -scaleRec(6);
      }
      state.moodFacets = applyMoodFacetDelta(state.moodFacets, wakeDelta);
    }
    /*
     * 单 37：P1 旅行睡眠醒来按 sleepSessionId 幂等结算 nightRecovery（舒适大床 15% /
     * 特色景观房 25% 额外疲劳缓解 + cozyDelta）；结算放在下方最终心情回归之后，
     * 避免被疲劳地板吞掉，且重复 advance 绝不叠床/叠房加成。
     */
    remember(
      state,
      w.reason === 'hungry'
        ? '饿醒了，没睡到点。'
        : `睡了一觉，${Math.round(w.hours)} 小时。`,
      now,
    );
    if (w.reason !== 'hungry' && w.hours >= 4) {
      const recentTail = state.tellable.slice(-2).some((t) => t.text.startsWith('半梦半醒') || t.text.startsWith('梦里'));
      if (!recentTail) {
        const overdueCount = state.pledges.filter((p) => Date.parse(p.dueAt) <= now.getTime()).length;
        const dream = buildDreamSlice({
          wants: state.wants,
          pledges: state.pledges,
          overdueCount,
          recentTexts: state.tellable.slice(-6).map((t) => t.text),
          /* 单 22 复验返修 R2：photo 陈列角略增旅行回忆权重（接入既有梦境/回忆抽取系统）。 */
          memoryWeightBonus: homeBonuses.travelDisplayMemoryBonus ?? 0,
          journeyCity: ext?.journeyCity,
          city: ext?.currentCity,
          phase: ext?.phase,
          transportMode: ext?.transportMode,
          cityArchetype: ext?.cityArchetype,
          seasonTag: ext?.seasonTag,
          weatherCode: ext?.weatherCode,
          lowEnergy: before.energy < 25,
          roll: ext?.dreamRoll,
        });
        if (dream) remember(state, dream, now);
      }
    }
  }

  /* 过期的情绪清掉。按真实时刻判 —— 见文件头。 */
  state.moodlets = state.moodlets.filter((m) => Date.parse(m.expiresAt) > now.getTime());

  /* 社交归零时给一条真实的孤单闷体感，避免模型看到 0 仍判成「不急」；补回安全线后即消。 */
  if (state.vitals.social >= LOW) {
    state.moodlets = state.moodlets.filter((m) => m.source !== 'lonely');
  } else if (!isAsleep(state, now) && state.vitals.social <= 0 && !state.moodlets.some((m) => m.source === 'lonely')) {
    state.moodlets.push({
      id: `m-lonely-${now.getTime().toString(36)}-${Math.random().toString(36).slice(2, 6)}`,
      source: 'lonely',
      text: '好久没跟人说上话了，安静得心里发闷',
      kind: 'bad',
      expiresAt: new Date(now.getTime() + 6 * 3_600_000).toISOString(),
    });
  }

  /*
   * 悬着的事过期就消。
   *
   * 不自动转成 pledge —— 那是替她决定。悬太久的东西，
   * 正确答案往往是「她其实不想做」，而不是「那就定下来吧」。
   */
  const beforePending = state.pending.length;
  state.pending = state.pending.filter((x) => Date.parse(x.expiresAt) > now.getTime());
  if (state.pending.length < beforePending) {
    const gone = beforePending - state.pending.length;
    remember(state, `有 ${gone} 件悬着的事自己算了。`, now);
  }

  /* 病好了没有（先应用城市康养康复速度 sick_recovery_mult，严格按每条病症在本轮的真实存续时长折算）。 */
  if (sickRecoveryMult !== 1 && hours > 0) {
    state.conditions = state.conditions.map((c) => {
      if (!SICK_REST_IDS.has(c.id)) return c;
      const sinceMs = Date.parse(c.since);
      const startMs = Number.isFinite(sinceMs) ? Math.max(fromMs, sinceMs) : fromMs;
      const activeHours = Math.max(0, Math.min(hours, (to - startMs) / 3_600_000));
      if (activeHours <= 0) return c;
      const nextUntil = Date.parse(c.until) - (sickRecoveryMult - 1) * activeHours * 3_600_000;
      return { ...c, until: new Date(nextUntil).toISOString() };
    });
  }
  const recovered: Condition[] = [];
  state.conditions = state.conditions.filter((c) => {
    if (Date.parse(c.until) <= now.getTime()) {
      recovered.push(c);
      return false;
    }
    return true;
  });

  /*
   * 睡满 6 小时整觉，熬夜的昏沉提前自愈。
   *
   * **只读 `woke.hours`（整觉实际时长 sleepEnd - sFrom），绝不读 `sleepHours`** ——
   * 后者是本次推进 1 分钟的增量，逐分钟推进时永远远小于 6h，拿它判会永远不自愈。
   */
  if (woke && woke.hours >= SLEEP_ENOUGH_HOURS && woke.reason === 'enough') {
    for (const c of state.conditions) {
      if (c.id === 'sleep_deprived') recovered.push(c);
    }
    state.conditions = state.conditions.filter((c) => c.id !== 'sleep_deprived');
  }

  /* 岁末年味：清理过期留余与守岁补睡乘子；除夕 22:00–初一 02:00 精力锁底 25，绕开熬夜生病与强制入睡。 */
  const stayUpMoment = localMomentFromMs(to, ext?.tzOffsetMin);
  const stayUp = isChuxiStayUpWindow(stayUpMoment.dateKey, stayUpMoment.hour);
  const fromStayUpMoment = Number.isFinite(fromMs) ? localMomentFromMs(fromMs, ext?.tzOffsetMin) : null;
  const fromStayUp = fromStayUpMoment ? isChuxiStayUpWindow(fromStayUpMoment.dateKey, fromStayUpMoment.hour) : { active: false };
  if (state.festivalState) {
    if (state.festivalState.fishSurplus && now.getTime() >= state.festivalState.fishSurplus.expiresAtMs) {
      state.festivalState.fishSurplus = null;
    }
    if (state.festivalState.stayUpRecovery && now.getTime() >= state.festivalState.stayUpRecovery.expiresAtMs) {
      const oldSpring = state.festivalState.stayUpRecovery.springDateKey;
      if (oldSpring) {
        const prevGranted = state.festivalState.stayUpGrantedDates ?? [];
        state.festivalState.stayUpGrantedDates = [...new Set([...prevGranted, oldSpring])].slice(-8);
      }
      state.festivalState.stayUpRecovery = null;
    }
  }
  const stayUpSpringDate = stayUp.active
    ? stayUp.springDate
    : (fromStayUp.active && Number.isFinite(fromMs) && now.getTime() < fromMs + 24 * 3_600_000
      ? fromStayUp.springDate
      : undefined);
  if (stayUpSpringDate && !isAsleep(state, now)) {
    const prevRec = state.festivalState?.stayUpRecovery;
    const prevGranted = state.festivalState?.stayUpGrantedDates ?? [];
    if (prevRec?.springDateKey !== stayUpSpringDate && !prevGranted.includes(stayUpSpringDate)) {
      state.festivalState = {
        ...(state.festivalState ?? {}),
        stayUpRecovery: {
          springDateKey: stayUpSpringDate,
          mult: 1.25,
          expiresAtMs: now.getTime() + 24 * 3_600_000,
        },
        stayUpGrantedDates: [...new Set([...prevGranted, stayUpSpringDate])].slice(-8),
      };
    }
  }
  if (stayUp.active && !isAsleep(state, now) && state.vitals.energy < 25) {
    state.vitals.energy = 25;
  }

  /* 新得的病。 */
  const caught: Condition[] = [];
  for (const wc of workCaught) {
    if (Date.parse(wc.until) > now.getTime() && !caught.some((x) => x.id === wc.id)) {
      caught.push(wc);
    }
  }
  const has = (id: Condition['id']) => state.conditions.some((c) => c.id === id);
  if (!has('cold') && state.vitals.energy < CRITICAL && state.vitals.clean < CRITICAL) {
    const c: Condition = {
      id: 'cold',
      since: iso,
      until: new Date(now.getTime() + 3 * 86_400_000).toISOString(),
      text: `你感冒静养中。有点晕、鼻子不通，${sickRestAdvice(inTripNow)}`,
    };
    state.conditions.push(c);
    caught.push(c);
  }
  /*
   * 熬夜不再「必然生病」：按概率分流 + 4 小时持久化冷却 + 睡眠期禁掷。
   * 掷骰当下立即写 `lastExhaustRollAt`，避免逐分钟 tick 反复掷骰把概率磨成必然。
   */
  const rnd = typeof ext?.rnd === 'function' ? ext.rnd : Math.random;
  const isSleepingNow = Boolean(state.asleepUntil && Date.parse(state.asleepUntil) > now.getTime());
  const lastRollMs = typeof state.lastExhaustRollAt === 'string' ? Date.parse(state.lastExhaustRollAt) : NaN;
  const rollCooldownReady = !Number.isFinite(lastRollMs) || now.getTime() - lastRollMs >= EXHAUST_ROLL_COOLDOWN_MS;
  if (!stayUp.active && !isSleepingNow && !has('exhausted') && !has('overwork') && state.vitals.energy <= CRITICAL && rollCooldownReady) {
    state.lastExhaustRollAt = iso;
    const herHour = new Date(to + (Number(ext?.tzOffsetMin) || 0) * 60_000).getHours();
    const depr = state.conditions.find((c) => c.id === 'sleep_deprived' && Date.parse(c.until) > now.getTime());
    const prob = depr
      ? STAY_UP_SICK_PROB_ESCALATE
      : (herHour >= 0 && herHour < 6 ? STAY_UP_SICK_PROB_NIGHT : STAY_UP_SICK_PROB_DAY);
    const roll = rnd();
    if (roll < prob) {
      if (depr) state.conditions = state.conditions.filter((c) => c !== depr);
      const c: Condition = {
        id: 'exhausted',
        since: iso,
        until: new Date(now.getTime() + 1.5 * 86_400_000).toISOString(),
        text: `你昨天没好好睡，熬狠累垮静养中。${sickRestAdvice(inTripNow)}`,
      };
      state.conditions.push(c);
      caught.push(c);
    } else if (depr) {
      depr.until = new Date(now.getTime() + SLEEP_DEPRIVED_HOURS * 3_600_000).toISOString();
    } else {
      const c: Condition = {
        id: 'sleep_deprived',
        since: iso,
        until: new Date(now.getTime() + SLEEP_DEPRIVED_HOURS * 3_600_000).toISOString(),
        text: '昨夜没睡踏实，昏昏沉沉的；早些补个 6 小时整觉就能缓过来。',
      };
      state.conditions.push(c);
      caught.push(c);
    }
  }
  if (!stayUp.active && (state.vitals.energy <= CRITICAL || has('exhausted') || has('overwork')) && !isAsleep(state, now) && (!state.activity || state.activity.farmChore) && state.vitals.food > CRITICAL) {
    const herHour = new Date(to + (Number(ext?.tzOffsetMin) || 0) * 60_000).getHours();
    const isNightHour = herHour >= NIGHT_FROM_HOUR || herHour < 6;
    const isSoftTravelBlocked = ext?.phase === 'traveling'
      && (ext.modeId === 'walk' || ext.modeId === 'bike' || ext.modeId === 'motorcycle' || ext.modeId === 'scooter');
    if (isNightHour && !isSoftTravelBlocked) {
      // 累垮入睡优先于农牧，前面已经结算到当前时刻。
      if (state.activity?.farmChore) {
        const cur = state.activity;
        state.activity.farmChore.stopReason = '累得先停下了。';
        const summary = choreSummary(state.activity.farmChore);
        remember(state, summary, now);
        completed.push({
          kind: 'act', id: cur.id, label: cur.label, costPaid: 0, workEarned: 0,
          stoppedEarly: true, reason: '累垮入睡', choreSummary: summary,
        });
        state.activity = null;
      }
      const sleepMins = ACTS.sleep.minutes;
      const sleepUntilIso = new Date(to + sleepMins * 60_000).toISOString();
      const sleepScene = resolveActScene('sleep', ext ? {
        phase: ext.phase,
        modeId: ext.modeId,
        cityName: ext.journeyCity,
        seatId: ext.seatId,
        seat: ext.seat,
      } : undefined, state.street);
      state.asleepFrom = iso;
      state.asleepUntil = sleepUntilIso;
      state.sleepSessionId = `exhaust-${to.toString(36)}`;
      state.activity = {
        kind: 'act',
        id: 'sleep',
        label: '累垮入睡',
        from: iso,
        until: sleepUntilIso,
        minutes: sleepMins,
        perMin: ACTS.sleep.perMin,
        ...(sleepScene ? { scene: sleepScene } : {}),
      };
      stampActivityZone(state);
      const sleepLocMsg = ext?.phase === 'traveling'
        ? '熬夜太狠累垮了，在路上靠着睡过去了。'
        : inTripNow
          ? '熬夜太狠累垮了，直接在酒店躺下睡过去了。'
          : '熬夜太狠累垮了，直接躺下睡过去了。';
      remember(state, sleepLocMsg, now);
    }
  }

  /* 证书一月一核验制度（每 30 天检查见识是否达标；满 25 天且不足先预警）。 */
  const certWarnings: { cert: string; daysLeft: number; need: number; knowledge: number }[] = [];
  const certRevoked: { cert: string; need: number; knowledge: number }[] = [];
  const certRenewed: string[] = [];
  const certRenewFees: { cert: string; fee: number }[] = [];
  const certRenewDeferred: { cert: string; fee: number }[] = [];
  if (state.job.certs.length > 0) {
    state.certVerifiedAt = state.certVerifiedAt ?? {};
    state.certWarnedCycle = state.certWarnedCycle ?? {};
    const keptCerts: string[] = [];
    for (const certName of state.job.certs) {
      const cDef = certOf(certName);
      if (!cDef) {
        keptCerts.push(certName);
        continue;
      }
      let verifiedIso = state.certVerifiedAt[certName];
      if (!verifiedIso || !Number.isFinite(Date.parse(verifiedIso))) {
        verifiedIso = iso;
        state.certVerifiedAt[certName] = verifiedIso;
        keptCerts.push(certName);
        continue;
      }
      const elapsedDays = (to - Date.parse(verifiedIso)) / 86_400_000;
      const domKnow = Math.max(0, Math.round(Number(state.knowledgeSystem?.allocated?.[cDef.domain] ?? 0)));
      const curKnow = certPrepScore(state.knowledge, domKnow);
      const domLabel = KNOWLEDGE_DOMAIN_LABEL[cDef.domain];
      if (elapsedDays >= CERT_AUDIT_DAYS) {
        const renewFee = Math.min(60, Math.round(cDef.price * 0.1));
        if (curKnow >= cDef.need) {
          state.certVerifiedAt[certName] = iso;
          delete state.certWarnedCycle[certName];
          if (state.certExpiredPendingRenew) delete state.certExpiredPendingRenew[certName];
          certRenewed.push(certName);
          keptCerts.push(certName);
          if (renewFee > 0) {
            reconcileExternalCashMutation(state.money);
            if ((state.money.ownCash ?? 0) >= renewFee) {
              debitWallet(state, { amount: renewFee, scope: 'own_only' });
              certRenewFees.push({ cert: certName, fee: renewFee });
              remember(state, `「${certName}」满一个月月度复核通过，扣了 ${renewFee} 元轻续期费。`, now);
            } else {
              certRenewDeferred.push({ cert: certName, fee: renewFee });
              remember(state, `「${certName}」满一个月月度复核通过了（应缴续期费 ${renewFee} 元，自有资金不够暂记账缓缴，证书照旧有效）。`, now);
            }
          }
        } else if (inTripNow) {
          keptCerts.push(certName);
          state.certExpiredPendingRenew = state.certExpiredPendingRenew ?? {};
          state.certExpiredPendingRenew[certName] = { expiredAt: iso, fee: renewFee };
          state.noticeBoard = pushNotice(state.noticeBoard ?? [], {
            category: 'maintenance',
            title: `持证待续期保留：${certName}`,
            body: `「${certName}」在途期间满 30 天核验期，在途不吊销已暂留为待续期状态（可随时用自有资金线上续期）。`,
            createdAtMs: to,
            dedupeKey: `cert-pending-${certName}-${iso.slice(0, 10)}`,
          }, to);
        } else if (state.certWarnedCycle[certName] !== verifiedIso) {
          // 大离线跨过第 25–30 天且尚未收到预警时，先给 5 天补救宽限期再行吊销
          const graceIso = new Date(to - CERT_WARN_DAYS * 86_400_000).toISOString();
          state.certVerifiedAt[certName] = graceIso;
          state.certWarnedCycle[certName] = graceIso;
          keptCerts.push(certName);
          certWarnings.push({
            cert: certName,
            daysLeft: CERT_AUDIT_DAYS - CERT_WARN_DAYS,
            need: cDef.need,
            knowledge: curKnow,
            domainLabel: domLabel,
            domainKnowledge: domKnow,
          });
        } else {
          delete state.certVerifiedAt[certName];
          delete state.certWarnedCycle[certName];
          if (state.certExpiredPendingRenew) delete state.certExpiredPendingRenew[certName];
          const mergedJobsForCert = mergeJobList(ext?.extraJobs);
          const curDef = (state.job.id ? findJob(state.job.id, mergedJobsForCert) : null)
            ?? (state.job.what ? findJob(state.job.what, mergedJobsForCert) : null);
          if (curDef?.cert === certName) {
            state.job.id = '';
            state.job.what = '';
            state.job.daily = 0;
          }
          certRevoked.push({
            cert: certName,
            need: cDef.need,
            knowledge: curKnow,
            domainLabel: domLabel,
            domainKnowledge: domKnow,
          });
          remember(state, `你的「${certName}」满一个月月度核验时备考分（${domLabel}学识 ${domKnow}×2 + 见识 ${Math.round(state.knowledge)}）只有 ${curKnow}（需 ${cDef.need}），证书被吊销了，得重新读书配点再考。`, now);
          state.moodlets = state.moodlets.filter((m) => m.source !== 'cert-revoke');
          state.moodlets.push({
            id: `m-crev-${now.getTime().toString(36)}`,
            source: 'cert-revoke',
            text: `${certName}月度复核没过被吊销了，得重新攒学识补考`,
            kind: 'bad',
            expiresAt: new Date(now.getTime() + 8 * 3_600_000).toISOString(),
          });
        }
      } else {
        keptCerts.push(certName);
        if (elapsedDays >= CERT_WARN_DAYS && curKnow < cDef.need && state.certWarnedCycle[certName] !== verifiedIso) {
          state.certWarnedCycle[certName] = verifiedIso;
          certWarnings.push({
            cert: certName,
            daysLeft: Math.max(1, Math.ceil(CERT_AUDIT_DAYS - elapsedDays)),
            need: cDef.need,
            knowledge: curKnow,
            domainLabel: domLabel,
            domainKnowledge: domKnow,
          });
        }
      }
    }
    state.job.certs = keptCerts;
  }

  /* 旅途期间对已过期的工作周期奖金做温柔清零（零扣分惩罚）。 */
  if (inTripNow && state.jobCycleProgress) {
    const tripTodayKey = dateKeyForInstantInZone(now, state.lastKnownTimezone || state.homeTimezone || undefined);
    for (const [gKey, entry] of Object.entries(state.jobCycleProgress)) {
      const resolved = resolveJobCycleEntry(gKey, entry, jobCycleSpecByGroupKey(gKey, ext?.extraJobs)?.spec ?? null);
      if (evaluateCycleWindow(resolved, tripTodayKey).expired) delete state.jobCycleProgress[gKey];
    }
  }

  /* 五维心情 6h 自然回归 + 实时身体/作息驱动与总心情同步。 */
  const regressedMood = regressMoodFacets(state.moodFacets ?? defaultMoodFacets(), hours, {
    inTrip: inTripNow,
    badWeather: ext?.badWeather,
  });
  const activeGoodMoods = state.moodlets.filter((m) => m.kind === 'good' && Date.parse(m.expiresAt) > to).length;
  const activeBadMoods = state.moodlets.filter((m) => m.kind === 'bad' && Date.parse(m.expiresAt) > to).length;
  const homeTierMoodBonus = state.home.tier === 'villa' ? 9 : state.home.tier === 'new' ? 6 : state.home.tier === 'old' ? 3 : 0;
  state.moodFacets = driftMoodFacetsFromBody(regressedMood, hours, {
    vitals: state.vitals,
    homeTierBonus: homeTierMoodBonus,
    goodMoodlets: activeGoodMoods,
    badMoodlets: activeBadMoods,
    conditionsCount: state.conditions.length,
    hasOverwork: state.conditions.some((c) => c.id === 'overwork' || c.id === 'exhausted'),
    hasCold: state.conditions.some((c) => c.id === 'cold'),
    hasHangover: state.conditions.some((c) => c.id === 'hangover'),
    hasInjury: state.conditions.some((c) => c.id === 'injury'),
    hasSleepDeprived: state.conditions.some((c) => c.id === 'sleep_deprived'),
    workedToday: state.job.lastAt === dateKeyForInstantInZone(now, state.lastKnownTimezone || state.homeTimezone || undefined),
    certsCount: state.job.certs.length,
    inTrip: inTripNow,
    traveling: ext?.phase === 'traveling',
    softTransit,
    sleepHours: sleepHours + nightSlept,
    gloomResist: homeBonuses.gloomResist,
    moodBuffer: homeBonuses.moodBuffer,
  });
  state.mood = computeTotalMood(state.moodFacets, {
    comfortTitleBonus: homeBonuses.comfortTitleMoodBonus,
    cabinetBonus: homeBonuses.cabinetMoodBonus,
    neighborCollectionBonus: homeBonuses.neighborCollectionBonus,
  });

  /*
   * 单 37 返修：自然到点醒按历史有效 P1 睡段幂等结算 nightRecovery 一次；
   * 调度先后（Journey 先巡检把切片标 inactive/early_wake 或 Life 先 advance）结果一致，
   * 真早醒/饿醒不结算，重复 advance/跨重启不重复恢复（appliedSleepRecoverySessionIds 持久）。
   */
  if (woke && wakeSegmentForSettlement) {
    const applied = state.appliedSleepRecoverySessionIds ?? (state.appliedSleepRecoverySessionIds = []);
    const wakeSid = wakeSegmentForSettlement.sessionId;
    if (wakeSid && !applied.includes(wakeSid)) {
      const settle = resolveSleepWakeSettlement(state, {
        phase: ext?.journeySleep?.phase || ext?.phase || (strictHome ? 'home' : ''),
        travelSleepSlice: rawSliceForArb,
        roomTypeId: ext?.journeySleep?.roomTypeId ?? null,
        appliedSleepSessionIds: applied,
      }, wakeSegmentForSettlement);
      if (settle.p1Eligible) {
        const rec = settle.nightRecovery;
        const rel = rec ? Math.max(0, Math.min(0.4, Number(rec.fatigueExtraRelief) || 0)) : 0;
        const baseFatigue = woke.reason === 'enough' ? 18 : 6;
        const fatigueExtra = rel > 0 ? -Math.round(baseFatigue * rel * 10) / 10 : 0;
        const cozyDelta = rec ? Math.round((Number(rec.cozyDelta) || 0) * 1000) / 1000 : 0;
        if (state.moodFacets && rec && (fatigueExtra !== 0 || cozyDelta !== 0)) {
          state.moodFacets = applyMoodFacetDelta(state.moodFacets, { fatigue: fatigueExtra, cozy: cozyDelta });
          state.mood = computeTotalMood(state.moodFacets, {
            comfortTitleBonus: homeBonuses.comfortTitleMoodBonus,
            cabinetBonus: homeBonuses.cabinetMoodBonus,
            neighborCollectionBonus: homeBonuses.neighborCollectionBonus,
          });
        }
        applied.push(wakeSid);
        state.appliedSleepRecoverySessionIds = applied.slice(-200);
        upsertSleepSegment(state, {
          ...wakeSegmentForSettlement,
          p1TravelSleep: true,
          recoveryApplied: Boolean(rec),
        });
        state.sleepRecoveryApplied = {
          sessionId: wakeSid,
          ...(rec?.roomTypeId ? { roomTypeId: rec.roomTypeId } : (settle.roomTypeId ? { roomTypeId: settle.roomTypeId } : {})),
          fatigueExtraRelief: rel,
          cozyDelta,
          ...(rec ? { inspirationKind: rec.inspirationKind } : {}),
          appliedAtMs: now.getTime(),
        };
      }
    }
  }

  /* 72h 摊位统购自动结算。 */
  const stallBuybacks = settleStallAutoBuybacks(state, to);

  const crossed: VitalKey[] = [];
  const critical: VitalKey[] = [];
  const bottomed: VitalKey[] = [];
  for (const key of Object.keys(DECAY_PER_HOUR) as VitalKey[]) {
    if (before[key] >= LOW && state.vitals[key] < LOW) crossed.push(key);
    if (before[key] >= CRITICAL && state.vitals[key] < CRITICAL) critical.push(key);
    if (before[key] > 0 && state.vitals[key] <= 0) bottomed.push(key);
  }

  state.updatedAt = iso;
  return {
    hours, crossed, critical, bottomed, recovered, caught, rentMissed, rent,
    ...(rentDays > 0 ? { rentDays } : {}),
    ...(rentPaidOwn > 0 ? { rentPaidOwn } : {}),
    ...(rentPaidAllowance > 0 ? { rentPaidAllowance } : {}),
    ...(typeof rentOwnAfter === 'number' ? { rentOwnAfter } : {}),
    ...(typeof rentAllowanceAfter === 'number' ? { rentAllowanceAfter } : {}),
    ...(farmRentPaid > 0 ? { farmRentPaid } : {}),
    ...(ranchRentPaid > 0 ? { ranchRentPaid } : {}),
    ...(dlcSettlement && !dlcSettlement.skippedFrozen ? { dlcSettlement } : {}),
    woke, sleptHours: sleepHours, completed, helperRun, loanSettlement,
    ...(choreSteps.length ? { choreSteps } : {}),
    ...(selfMeals.count > 0 ? { selfMeals } : {}),
    ...(certWarnings.length ? { certWarnings } : {}),
    ...(certRevoked.length ? { certRevoked } : {}),
    ...(certRenewed.length ? { certRenewed } : {}),
    ...(certRenewFees.length ? { certRenewFees } : {}),
    ...(certRenewDeferred.length ? { certRenewDeferred } : {}),
    ...(stallBuybacks.length ? { stallBuybacks } : {}),
    ...(cycleBonuses.length ? { cycleBonuses } : {}),
    ...(knowDecayRes.warnings.length ? { knowledgeWarnings: knowDecayRes.warnings } : {}),
    ...(expiredCoursesList.length ? { coursesExpired: expiredCoursesList } : {}),
  };
}

/* ------------------------------------------------------------------ */
/* 她做一件事                                                          */
/* ------------------------------------------------------------------ */

export interface ActResult {
  ok: boolean;
  reason?: string;
  /** 做完之后的五条。 */
  vitals: Vitals;
  /** 这件事带出来的情绪。 */
  mood: Moodlet | null;
  /** 这件事花了多少（即时或打断累计实扣）。 */
  cost: number;
  costPaidOwn?: number;
  costPaidAllowance?: number;
  /** 闲暇自主消费窗口启动的活动强制隔离零花钱，仅从自有资金 ownCash 扣款。 */
  walletScope?: 'own_only';
  /** 花完还剩多少。 */
  cash: number;
  /** 是否刚开启一段需要花时间的活动。 */
  started?: boolean;
  /** 预计持续分钟数。 */
  minutes?: number;
  /** 如果是 cancel 打断了工作，早退拿到的钱。 */
  workEarned?: number;
  /** 被打断的旧活动名称。 */
  interruptedLabel?: string;
  interruptionNote?: string;
  craftRefunded?: number;
  /** cancel/wake 内部 advance() 返回的推进结算（供外部继续处理一次性事实）。 */
  advanced?: AdvanceResult;
  /** cancel 早退结算工钱时被逾期贷款自动划扣的部分。 */
  loanGarnished?: LoanGarnishResult;
  /** cancel 不满 30 分钟停工/误接时是否已释放今日出工名额。 */
  releasedWorkSlot?: boolean;
  /** cancel 不满 5 分钟误接停工时退还的垫资成本。 */
  workRefunded?: number;
  certRefunded?: { cert: string; price: number; reason: string };
  /** 开始的活动若解析出具体菜名，透传给工具回执。 */
  dish?: string;
}

/** 单 37 返修：记录/更新同次有效睡段（按 sessionId 幂等，仅保留最近 40 条）。 */
export function upsertSleepSegment(state: LifeState, seg: SleepSegmentRecord): void {
  const sid = String(seg.sessionId || '').trim();
  if (!sid) return;
  const map = state.sleepSegments && typeof state.sleepSegments === 'object' ? { ...state.sleepSegments } : {};
  map[sid] = seg;
  const ids = Object.keys(map);
  if (ids.length > 40) {
    for (const id of ids.slice(0, ids.length - 40)) delete map[id];
  }
  state.sleepSegments = map;
  state.lastSleepSegment = seg;
  const wakeReason: ValidSleepSegmentRecord['wakeReason'] = seg.naturalWake
    ? 'natural_wake'
    : 'early_wake';
  const validEntry: ValidSleepSegmentRecord = {
    sleepSessionId: sid,
    sessionId: sid,
    startedAtMs: seg.startedAtMs,
    endedAtMs: seg.endedAtMs,
    durationMs: seg.durationMs,
    roomTypeId: seg.roomTypeId ?? null,
    sleepTag: seg.sleepTag ?? '',
    ...(seg.legId ? { legId: seg.legId } : {}),
    wakeReason,
    naturalWake: wakeReason === 'natural_wake',
  };
  const prevValid = Array.isArray(state.validSleepSegments) ? state.validSleepSegments : [];
  state.validSleepSegments = [
    ...prevValid.filter((x) => !(x.sleepSessionId === sid && x.startedAtMs === seg.startedAtMs && x.endedAtMs === seg.endedAtMs)),
    validEntry,
  ].slice(-100);
}

export function isAsleep(state: LifeState, now: Date): boolean {
  const f = Date.parse(state.asleepFrom);
  const u = Date.parse(state.asleepUntil);
  return Number.isFinite(f) && Number.isFinite(u) && u > f && u > now.getTime();
}

/** 值守工间（duty-break）仍放行的动作：吃饭与歇息不吃独占租约的闭门羹。 */
export const DUTY_BREAK_ALLOWED_ACTS = new Set(['eat', 'instant', 'supper', 'tea', 'rest']);

/** 单 39：顶层 busyLease 当前是否生效（exclusive 与 duty-break 同等硬拦截；过期自动失效）。 */
export function activeBusyLease(state: LifeState, now: Date): BusyLease | null {
  const lease = state.busyLease;
  if (!lease || typeof lease !== 'object') return null;
  const until = Date.parse(String(lease.until ?? ''));
  if (!Number.isFinite(until) || until <= now.getTime()) return null;
  return lease;
}

export function isBusy(state: LifeState, now: Date, opts?: { allowDutyBreak?: boolean }): boolean {
  if (isAsleep(state, now)) return true;
  const lease = activeBusyLease(state, now);
  if (lease && !(opts?.allowDutyBreak && lease.mode === 'duty-break')) return true;
  const a = state.activity;
  if (!a) return false;
  const f = Date.parse(a.from);
  const u = Date.parse(a.until);
  return Number.isFinite(f) && Number.isFinite(u) && u > f && u > now.getTime();
}

function fmtLeft(uMs: number, nowMs: number): string {
  const mins = Math.max(0, Math.round((uMs - nowMs) / 60_000));
  const h = Math.floor(mins / 60);
  const m = mins % 60;
  return h > 0 ? `${h} 小时${m ? ` ${m} 分钟` : ''}` : `${m} 分钟`;
}

export function fmtHmShanghai(msOrIso: number | string | Date): string {
  const ms = msOrIso instanceof Date
    ? msOrIso.getTime()
    : (typeof msOrIso === 'number' ? msOrIso : Date.parse(String(msOrIso ?? '')));
  if (!Number.isFinite(ms)) return '--:--';
  try {
    const parts = new Intl.DateTimeFormat('zh-CN', {
      timeZone: 'Asia/Shanghai',
      hour: '2-digit',
      minute: '2-digit',
      hourCycle: 'h23',
    }).formatToParts(new Date(ms));
    const hh = parts.find((p) => p.type === 'hour')?.value ?? '00';
    const mm = parts.find((p) => p.type === 'minute')?.value ?? '00';
    return `${hh.padStart(2, '0')}:${mm.padStart(2, '0')}`;
  } catch {
    const d = new Date(ms);
    return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
  }
}

export function asleepRefusal(
  state: LifeState,
  now: Date,
  what: string,
  opts?: { sleepPrefix?: boolean; wakeHm?: string },
): string {
  const u = Date.parse(state.asleepUntil);
  const left = fmtLeft(u, now.getTime());
  let wakeHm = opts?.wakeHm;
  if (!wakeHm) {
    const d = new Date(Number.isFinite(u) ? u : now.getTime());
    wakeHm = `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
  }
  const base = `你在睡（约 ${wakeHm} 醒，还剩 ${left}）。${what}这件事得起来才能做 —— 起得来就用 \`life_act\` 的「起来」（wake）；`
    + '不过提前起，精力只按睡过的钟点算，没睡够的那部分不补。';
  if (opts?.sleepPrefix === false) {
    return base + '对方随口一句不算叫你起来，起不起你自己定；暂不起来回话时直接自然回复即可。';
  }
  return base + `对方随口一句不算叫你起来，起不起你自己定；如果暂不起来直接回对方消息，务必在回复最开头带上「[💤 睡眠中 · 约 ${wakeHm} 醒] 」状态前缀，避免对方以为你卡住或坏掉。`;
}

/** 三期职业 DLC 受控成长写回：按 receiptId 幂等（200 条 FIFO），全部钳制在本体合法区间，反哺本体工坊品质概率。 */
export function applyControlledCareerGrowth(
  state: LifeState,
  receiptId: string,
  delta: {
    skillDomain?: SkillDomain; skillDelta?: number; extraSkillKey?: string;
    knowledgeDomain?: KnowledgeDomain; knowledgeDelta?: number; generalKnowledgeDelta?: number; jobDaysDelta?: number;
  },
  nowMs: number,
): boolean {
  const career = ensureDlcCareerState(state, nowMs);
  const id = String(receiptId || '').trim();
  if (!id || career.appliedGrowthIds.includes(id)) return false;
  if (delta.skillDomain && Number.isFinite(delta.skillDelta)) {
    state.skills ??= {};
    state.skills[delta.skillDomain] = clamp100((state.skills[delta.skillDomain] ?? 0) + delta.skillDelta!);
  }
  if (delta.extraSkillKey && Number.isFinite(delta.skillDelta)) {
    career.extraSkills = { ...(career.extraSkills ?? {}), [delta.extraSkillKey]: clamp100((career.extraSkills?.[delta.extraSkillKey] ?? 0) + delta.skillDelta!) };
  }
  if (delta.knowledgeDomain && Number.isFinite(delta.knowledgeDelta)) {
    // 只在缺失时新建：不必每次写入前重跑 normKnowledgeSystem；写入值保留 1 位小数，与归一化口径一致。
    if (!state.knowledgeSystem) state.knowledgeSystem = normKnowledgeSystem(undefined, state.knowledge, state.skills, nowMs);
    const theory = clamp100((state.knowledgeSystem.allocated[delta.knowledgeDomain] ?? 0) + delta.knowledgeDelta!);
    state.knowledgeSystem.allocated[delta.knowledgeDomain] = Math.round(theory * 10) / 10;
    refreshKnowledgeDomainActivity(state.knowledgeSystem, delta.knowledgeDomain, nowMs);
  }
  if (Number.isFinite(delta.generalKnowledgeDelta)) state.knowledge = clamp100(state.knowledge + delta.generalKnowledgeDelta!);
  if (Number.isFinite(delta.jobDaysDelta)) state.job.days += Math.max(0, Math.min(1.5, delta.jobDaysDelta!));
  career.appliedGrowthIds = [...career.appliedGrowthIds, id].slice(-200);
  return true;
}

export function busyRefusal(
  state: LifeState,
  now: Date,
  what: string,
  opts?: { sleepPrefix?: boolean; wakeHm?: string },
): string {
  if (isAsleep(state, now)) return asleepRefusal(state, now, what, opts);
  const lease = activeBusyLease(state, now);
  if (lease) {
    const left = fmtLeft(Date.parse(lease.until), now.getTime());
    const kindTxt = lease.label || lease.kind;
    const modeTxt = lease.mode === 'duty-break' ? '值班/排班休息占用' : '独占占用';
    return `你当前被「${kindTxt}」占用（${modeTxt}，租约 ${lease.leaseId}，还有 ${left}）。${what}得等这段占用结束才能做。`;
  }
  const a = state.activity;
  if (!a) {
    return `你现在正忙，${what}得等手头的事结束才能做。`;
  }
  const left = fmtLeft(Date.parse(a.until), now.getTime());
  return `你正在「${a.label}」，还有 ${left}。${what}得先停下来才能做 —— 要中途打断就用 \`life_act\` 的「停下来」（cancel），不过中途打断会有惩罚。`;
}

/**
 * 她做了 `kind` 这件事。
 *
 * **不做时间校验**（比如「现在半夜三点不该洗澡」）——
 * 那是替她判断，而判断权是她的（PHILOSOPHY 铁律 4）。这里只算数。
 *
 * **但要做一件事：把这件事记进 tellable。**
 * 生活事件是「说与不说」的原料（方案 §6.3）。不记，她事后就没素材可讲，
 * 说出来的全是空的「我今天过得还行」。
 */
export interface ActJourneyContext {
  phase?: '' | 'home' | 'staying' | 'traveling';
  /** 单 22 复验返修 R1：原始 phase 硬隔离；由 world.life_act 以 isStrictlyAtHome(j) 透传。 */
  strictHome?: boolean;
  toName?: string;
  cityName?: string;
  /** 调用方显式指定的菜名（feast/eat 生效）。 */
  dish?: string;
  modeId?: string;
  seatId?: string;
  seat?: string;
  hotelTier?: '' | 'budget' | 'comfort' | 'view' | 'luxury';
  onWay?: { what: string; arriveAt: string; leftMin: number } | null;
  atSpot?: { name: string; until: string } | null;
  weatherSky?: WeatherSky;
  townBuffs?: Record<string, number>;
  /** 单 28 R1：睡眠拒绝文案里的醒来钟点（由 world 按她的当地钟算好传入）。 */
  wakeHm?: string;
  /** 单 37：旅行睡眠切片与房型（供 advance 共用睡眠仲裁）。 */
  travelSleepSlice?: TravelSleepSlice | null;
  roomTypeId?: string | null;
  /** 单 43：当次旅程快照时区（供开工活动即盖上所在时区）。 */
  cityTz?: string | null;
  /** 轨道二：闲暇自主消费窗口透传，强制仅扣 ownCash、绝不触碰 allowanceCash。 */
  walletScope?: 'own_only';
  /** 轨道二：延迟分时扣款预占 ID 与原消费日桶。 */
  curiosityReservationId?: string;
  curiosityOriginDateKey?: string;
}

/** 是否正乘坐内河游轮航线。 */
export function isRiverCruiseJourney(j?: { phase?: string; modeId?: string; seatId?: string; seat?: string }): boolean {
  if (j?.phase !== 'traveling' || j?.modeId !== 'ship') return false;
  if (j.seatId === 'river-cruise') return true;
  return /内河|河轮|峡谷游轮/.test(j.seat ?? '');
}

/** 是否正乘坐中长途过夜客轮或远洋游轮（不含内河游轮）。 */
export function isCruiseJourney(j?: { phase?: string; modeId?: string; seatId?: string; seat?: string }): boolean {
  if (j?.phase !== 'traveling' || j?.modeId !== 'ship') return false;
  if (isRiverCruiseJourney(j)) return false;
  if (j.seatId && ['inside-cabin', 'ocean-balcony', 'theme-cruise'].includes(j.seatId)) return true;
  return /游轮|邮轮|客轮|阳台房|内舱/.test(j.seat ?? '');
}

/** 是否正乘坐一价全包的主题远洋游轮。 */
export function isThemeCruiseJourney(j?: { phase?: string; modeId?: string; seatId?: string; seat?: string }): boolean {
  if (isRiverCruiseJourney(j)) return false;
  if (!isCruiseJourney(j)) return false;
  return j?.seatId === 'theme-cruise' || /主题|远洋游轮|远洋邮轮/.test(j?.seat ?? '');
}

/** 是否正乘坐全景观光专列。 */
export function isScenicTrainJourney(j?: { phase?: string; modeId?: string; seatId?: string; seat?: string }): boolean {
  if (j?.phase !== 'traveling' || j?.modeId !== 'train') return false;
  return j.seatId === 'scenic-train' || /观光专列|全景观光|冰川快车|东方快车/.test(j.seat ?? '');
}

/** 是否正开房车自驾在途。 */
export function isCampervanJourney(j?: { phase?: string; modeId?: string; seatId?: string; seat?: string }): boolean {
  if (j?.phase !== 'traveling' || j?.modeId !== 'car') return false;
  return j.seatId === 'campervan' || /房车/.test(j.seat ?? '');
}

const RIVER_CRUISE_ACT_SCENES: Record<string, string> = {
  feast: '内河游轮江景餐厅（山野菌菇煲与嫩藕小炒）',
  eat: '内河游轮观景自助餐廊',
  instant: '内河游轮客舱小桌旁',
  tea: '内河游轮江景茶廊',
  supper: '内河游轮甲板夜间茶食吧',
  drink: '内河游轮观景吧台（看两岸江岸灯火）',
  sleep: '内河游轮江景客舱软床',
  nap: '内河游轮客舱软榻',
  rest: '内河游轮顶层观景甲板',
  wash: '内河游轮客舱浴室',
  sunbathe: '内河游轮露天甲板（吹江风看两岸山影）',
  study: '内河游轮安静阅览区',
  play: '内河游轮休闲棋牌电玩室',
  movie: '内河游轮小放映室',
  live_show: '内河游轮江景演艺厅',
  craft_shop: '内河游轮手作体验桌',
  miniature: '内河游轮江景客舱书桌旁',
  chat: '内河游轮甲板或江景茶廊',
};

const SCENIC_TRAIN_ACT_SCENES: Record<string, string> = {
  feast: '观光专列全景餐车（窗外掠过雪山与森林）',
  eat: '观光专列餐车靠窗餐桌',
  instant: '观光专列包厢小桌板旁',
  tea: '观光专列全景弧形观景窗旁',
  supper: '观光专列餐吧夜宵位',
  drink: '观光专列观景餐吧小酌区',
  sleep: '观光专列独立软卧包厢',
  nap: '观光专列软卧包厢床榻',
  rest: '观光专列观景车厢沙发座',
  wash: '观光专列包厢独立洗漱间',
  study: '观光专列软卧包厢书桌旁',
  miniature: '观光专列包厢暖灯小桌旁',
  chat: '观光专列全景车厢或餐吧',
};

const CAMPERVAN_ACT_SCENES: Record<string, string> = {
  cook: '房车车内便携灶台或公路营地天幕下',
  eat: '房车折叠餐桌或沿途营地木桌旁',
  instant: '房车车内小桌板旁',
  tea: '房车遮阳棚下折叠茶桌旁',
  supper: '房车车内热汤夜宵小桌旁',
  drink: '房车营地户外折叠椅旁（抬头看夜空）',
  sleep: '房车星空卧铺床',
  nap: '房车车内午后卧铺',
  rest: '房车遮阳棚下户外折叠椅',
  study: '房车车内小书桌旁',
  glamping: '房车沿途山脚营地天幕下',
  miniature: '房车暖黄车厢台灯小桌旁',
  chat: '房车车厢内或营地天幕下',
};

const CRUISE_ACT_SCENES: Record<string, string> = {
  feast: '游轮轮换主题餐厅（松露烤菌菇与炭烤牛排）',
  eat: '游轮海景自助餐廊',
  instant: '游轮客舱小桌旁',
  tea: '游轮观海茶歇廊与奶茶铺',
  supper: '游轮甲板夜宵吧',
  drink: '游轮船尾观海酒廊',
  sleep: '游轮客舱软床',
  nap: '游轮客舱躺椅',
  rest: '游轮观海甲板躺椅',
  wash: '游轮客舱浴室',
  spa: '游轮海上水疗中心',
  sunbathe: '游轮船尾露天甲板',
  study: '游轮观海阅览室',
  play: '游轮室内电玩街区与海上过山车',
  movie: '游轮星光放映厅',
  karaoke: '游轮海上 KTV 包厢',
  workout: '游轮海景健身房',
  swim: '游轮顶层无边泳池与高空水滑道',
  live_show: '游轮海上大剧院',
  craft_shop: '游轮室内文创手作角',
  chat: '游轮甲板或客舱',
};

/**
 * 按当前所在位置与旅途阶段解析动作真实场景，防止在途或住店时显示成「在家里」。
 */
export function resolveActScene(
  actId: string,
  journey?: ActJourneyContext,
  homeStreet?: string,
): string | undefined {
  const phase = journey?.phase;
  if (phase === 'traveling') {
    if (isRiverCruiseJourney(journey)) {
      return RIVER_CRUISE_ACT_SCENES[actId] ?? '内河游轮观景甲板或江景茶廊';
    }
    if (isCruiseJourney(journey)) {
      return CRUISE_ACT_SCENES[actId] ?? '游轮甲板或公共休闲区';
    }
    if (isScenicTrainJourney(journey)) {
      return SCENIC_TRAIN_ACT_SCENES[actId] ?? '全景观光专列全景车厢';
    }
    if (isCampervanJourney(journey)) {
      return CAMPERVAN_ACT_SCENES[actId] ?? '房车车厢或沿途营地';
    }
    const map: Record<string, string> = {
      study: '旅途车厢座位旁',
      instant: '旅途车上小桌板旁',
      rest: '旅途车厢座位上',
      nap: '旅途车厢座位上',
      sleep: '旅途车厢铺位上',
      drink: '旅途餐车小桌旁',
      chat: '旅途车上或手机上',
    };
    if (map[actId]) return map[actId];
    const baseScene = ACTS[actId]?.scene ?? '';
    if (baseScene.includes('家里') || baseScene.includes('自家')) return '旅途车上';
    return undefined;
  }
  if (phase === 'staying') {
    if (journey?.onWay) {
      const map: Record<string, string> = {
        study: '城内车上',
        instant: '车上或路边',
        rest: '车上座位',
        chat: '车上或手机上',
      };
      if (map[actId]) return map[actId];
    }
    const spot = String(journey?.atSpot?.name ?? '').trim();
    if (spot) {
      const map: Record<string, string> = {
        study: `${spot}长椅旁`,
        instant: `${spot}歇脚处`,
        rest: `${spot}长椅上`,
        paint: `${spot}写生角`,
        sunbathe: `${spot}向阳处`,
        picnic: `${spot}草坪上`,
        pond: `${spot}水边`,
      };
      if (map[actId]) return map[actId];
    }
    const city = String(journey?.cityName ?? '').trim() || '当地';
    const stayingMap: Record<string, string> = {
      wash: '酒店浴室',
      swim: '酒店恒温泳池',
      study: '酒店书桌旁',
      instant: '酒店房间小桌旁',
      eat: '住处附近小馆子',
      cook: '旅舍共享厨房',
      sleep: '酒店房间床铺',
      nap: '酒店房间床边',
      tidy: '酒店房间与行李箱旁',
      play: '酒店房间沙发边',
      market: `${city}早市集市`,
      paint: `${city}街头长椅`,
      pond: `${city}河岸水边`,
    };
    return stayingMap[actId];
  }
  const st = String(homeStreet ?? '').trim();
  if (st && actId === 'market') return `${st}早市`;
  return undefined;
}

/** 可在车上、途中或景区顺手做而不占用物理场所的轻量动作。 */
export const NON_OCCUPYING_ACTS = new Set(['chat', 'rest']);
const COMMUTE_ALLOWED_ACTS = new Set(['wake', 'cancel', 'chat', 'rest', 'study', 'instant']);
const TRAVEL_ALLOWED_ACTS = new Set(['wake', 'cancel', 'chat', 'rest', 'study', 'instant', 'sleep', 'nap', 'drink']);
const CRUISE_ALLOWED_ACTS = new Set([
  'wake', 'cancel', 'chat', 'rest', 'study', 'instant', 'sleep', 'nap', 'drink',
  'eat', 'feast', 'tea', 'supper', 'wash', 'spa', 'sunbathe', 'play', 'movie',
  'karaoke', 'workout', 'swim', 'live_show', 'craft_shop',
]);
const RIVER_CRUISE_ALLOWED_ACTS = new Set([
  'wake', 'cancel', 'chat', 'rest', 'study', 'instant', 'sleep', 'nap', 'drink',
  'eat', 'feast', 'tea', 'supper', 'wash', 'sunbathe', 'play', 'movie',
  'live_show', 'craft_shop', 'miniature',
]);
const SCENIC_TRAIN_ALLOWED_ACTS = new Set([
  'wake', 'cancel', 'chat', 'rest', 'study', 'instant', 'sleep', 'nap', 'drink',
  'eat', 'feast', 'tea', 'supper', 'wash', 'miniature',
]);
const CAMPERVAN_ALLOWED_ACTS = new Set([
  'wake', 'cancel', 'chat', 'rest', 'study', 'instant', 'sleep', 'nap', 'drink',
  'cook', 'eat', 'tea', 'supper', 'glamping', 'miniature',
]);
const THEME_CRUISE_FREE_ACTS = new Set([
  'eat', 'feast', 'tea', 'supper', 'swim', 'live_show', 'play', 'movie',
]);
const SPOT_BLOCKED_ACTS = new Set(['wash', 'tidy', 'cook', 'sleep', 'nap']);
const FOOD_COST_ACT_IDS = new Set(['eat', 'feast', 'tea', 'supper', 'cook', 'drink', 'cafe']);

export function actEffectiveCost(
  act: ActKind,
  journey?: ActJourneyContext,
  certs?: readonly string[],
): number {
  if (isThemeCruiseJourney(journey) && THEME_CRUISE_FREE_ACTS.has(act.id)) return 0;
  if (act.id === 'swim' && (
    isCruiseJourney(journey)
    || (journey?.phase === 'staying' && (journey.hotelTier === 'luxury' || journey.hotelTier === 'view'))
  )) {
    return 0;
  }
  if (act.id === 'see_doctor') {
    const hasMedCert = Boolean(certs?.includes('执业医师证') || certs?.includes('护士执业证'));
    return hasMedCert ? 30 : act.cost;
  }
  if (act.cost > 0 && FOOD_COST_ACT_IDS.has(act.id)) {
    const rawMult = Number(journey?.townBuffs?.food_cost_mult);
    if (Number.isFinite(rawMult) && rawMult !== 1) {
      return Math.max(1, Math.round(act.cost * clampBuffMult(rawMult, 0.5, 2.0)));
    }
  }
  return act.cost;
}

export function applyAct(
  state: LifeState, kindId: string, now: Date, journey?: ActJourneyContext,
): ActResult {
  const advanceExt = (): AdvanceExt | undefined => {
    if (!journey) return undefined;
    return {
      ...(journey.phase ? { phase: journey.phase } : {}),
      ...(journey.strictHome !== undefined ? { strictHome: journey.strictHome } : {}),
      ...(journey.hotelTier ? { hotelTier: journey.hotelTier } : {}),
      ...(journey.modeId ? { modeId: journey.modeId } : {}),
      ...(journey.seatId ? { seatId: journey.seatId } : {}),
      ...(journey.seat ? { seat: journey.seat } : {}),
      ...(journey.weatherSky ? { weatherSky: journey.weatherSky } : {}),
      ...(journey.cityName ? { currentCity: journey.cityName } : {}),
      ...(journey.townBuffs ? { townBuffs: journey.townBuffs } : {}),
      ...((journey.travelSleepSlice !== undefined || journey.roomTypeId !== undefined)
        ? {
            journeySleep: {
              ...(journey.phase ? { phase: journey.phase } : {}),
              travelSleepSlice: journey.travelSleepSlice ?? null,
              roomTypeId: journey.roomTypeId ?? null,
            },
          }
        : {}),
    };
  };
  const act = ACTS[kindId];
  if (!act) {
    /*
     * 报错要报**她看得懂的那种**：给 `eat / sleep / …` 她只会在下一次调用里
     * 照抄那串英文 id，而那串 id 出现在她的句子里就是一股机器味。
     * 给中文名 + 括号里的 id，两边都能用。
     */
    const list = Object.values(ACTS)
      .map((a) => `${a.label}（${a.id}）`)
      .join('　');
    return {
      ok: false,
      reason: `没有「${kindId}」这件事。能做的：${list}。`,
      vitals: state.vitals,
      mood: null,
      cost: 0,
      cash: state.money.cash,
    };
  }

  /*
   * 睡着了，只有「起来」这一件事能做（2026-11-15 Mr.Q）。
   *
   * 为什么要拦在 state 这一层，而不是只在工具层拦：`life_act` / `life_work` /
   * `life_cert` / `life_move` / `life_out` 是五个不同的入口，工具层要各写一次；
   * 写漏一个，她就多一条在梦里洗澡的路。
   */
  const sleeping = isAsleep(state, now);
  if (sleeping && act.id !== 'wake' && act.id !== 'cancel') {
    return {
      ok: false,
      reason: act.id === 'sleep'
        ? `你已经在睡了，还有 ${Math.max(0, Math.round((Date.parse(state.asleepUntil) - now.getTime()) / 3_600_000))} 小时到点。`
        : asleepRefusal(state, now, act.label, journey?.wakeHm ? { wakeHm: journey.wakeHm } : undefined),
      vitals: state.vitals,
      mood: null,
      cost: 0,
      cash: state.money.cash,
    };
  }

  /* 醒着的时候调「起来」—— 没有这回事，但也别当成错，说清就行。 */
  if (act.id === 'wake' && !sleeping) {
    return {
      ok: false,
      reason: '你醒着呢，不用起来。',
      vitals: state.vitals,
      mood: null,
      cost: 0,
      cash: state.money.cash,
    };
  }

  /* 中途打断 / 早退（cancel）：在睡觉就等价 wake；在做别的就结算到此刻并挂惩罚。 */
  if (act.id === 'cancel') {
    const before = state.activity;
    const issue = before?.kind === 'work' ? workQuoteIssue(before) : '';
    if (issue) return { ok: false, reason: issue, vitals: state.vitals, mood: null, cost: 0, cash: state.money.cash };
    if (before && (before.pendingMeal || before.pendingConsume || before.pendingUsageReceipt)) {
      const aUntilMs = Date.parse(before.until);
      if (Number.isFinite(aUntilMs) && now.getTime() >= aUntilMs) {
        const settledDue = advance(state, now, advanceExt());
        const result = settledDue.completed.find((c) => c.id === before.id);
        return {
          ok: true, vitals: state.vitals, mood: null, cost: 0, cash: state.money.cash, advanced: settledDue,
          interruptionNote: result?.choreSummary ?? '这段吃喝正好到点，已按正常完工结算。',
        };
      }
      state.activity = null;
      if (before.curiosityReservationId) {
        releaseCuriosityReservation(state as unknown as CuriositySpendStateSlice, before.curiosityReservationId, now.getTime());
      }
      state.updatedAt = now.toISOString();
      return {
        ok: true, vitals: state.vitals, mood: null, cost: 0, cash: state.money.cash,
        interruptionNote: '已取消这段吃喝：奖励与消费回执一并清除（零奖励、零回执，已扣份数不退）。',
      };
    }
    const settled = before?.farmChore || before?.pendingCraft ? advance(state, now, advanceExt()) : undefined;
    if (settled && state.activity !== before) {
      const result = settled.completed.find((c) => c.id === before?.id);
      return {
        ok: true, vitals: state.vitals, mood: null, cost: 0, cash: state.money.cash, advanced: settled,
        interruptionNote: result?.choreSummary ?? '制作已经完工，成品已入仓。',
      };
    }
    if (!isBusy(state, now)) {
      return {
        ok: false,
        reason: '你这会儿正闲着呢，没有在进行中的事。',
        vitals: state.vitals,
        mood: null,
        cost: 0,
        cash: state.money.cash,
      };
    }
    if (sleeping) {
      return applyAct(state, 'wake', now, journey);
    }
    const adv = settled ?? advance(state, now, advanceExt());
    const cur = state.activity;
    if (!cur) {
      return {
        ok: true,
        vitals: state.vitals,
        mood: null,
        cost: 0,
        cash: state.money.cash,
        advanced: adv,
      };
    }
    const doneMins = Math.max(0, Math.round((now.getTime() - Date.parse(cur.from)) / 60_000));
    const paid = cur.costPaid ?? 0;
    let workEarned = 0;
    let workRefunded = 0;
    let releasedWorkSlot = false;
    let certRefunded: ActResult['certRefunded'] | undefined;
    let loanGarnished: LoanGarnishResult | undefined;
    let mood: Moodlet | null = null;
    let interruptionNote: string | undefined;
    let craftRefunded = 0;
    if (cur.farmChore) {
      interruptionNote = choreSummary(cur.farmChore);
      remember(state, `停下了「${cur.label}」。${interruptionNote}`, now);
    } else if (cur.pendingCraft) {
      const p = cur.pendingCraft;
      if (now.getTime() - Date.parse(cur.from) < 5 * 60_000) {
        const snap = (p.kind === 'work_output' ? p.workOutput : p.cookedDish).blueprint;
        if (snap) refundBlueprint(state, snap);
        else for (const item of p.refundItems ?? []) addPantryItem(state.pantry, item);
        craftRefunded = snap?.fee ?? p.refundCash ?? 0;
        if (craftRefunded > 0) creditWallet(state, craftRefunded, 'own');
        interruptionNote = `开工未满 5 分钟，原料与垫资 ${craftRefunded} 元已退还，启动精力不退，成品未入仓。`;
      } else {
        interruptionNote = '已开工满 5 分钟，原料、垫资和精力不退，成品未入仓。';
      }
      remember(state, `取消了「${p.label}」的制作。${interruptionNote}`, now);
    } else if (cur.kind === 'work') {
      /* 上班早退/误接取消：不满 30 分钟白干但不锁当天出工名额（5 分钟内还退垫资）；满 30 分钟按完成比例打六折并占今日额度、不计工龄天数。 */
      if (doneMins >= 30) {
        const ratio = Math.min(1, doneMins / Math.max(1, cur.minutes));
        workEarned = Math.round((cur.workPay ?? 0) * ratio * 0.6);
        if (cur.workSharedRental && cur.workSharedRental.fee > 0 && workEarned > 1) {
          const earlyRental = Math.min(Math.round(cur.workSharedRental.fee * ratio), workEarned - 1);
          workEarned = Math.max(1, workEarned - earlyRental);
        }
        if (workEarned > 0) {
          creditWallet(state, workEarned, 'own', { countAsEarned: true });
          if (hasOverdueLoan(state)) {
            const g = garnishOverdueFromIncome(state, workEarned, now);
            if (g.deductedTotal > 0) loanGarnished = g;
          }
        }
        mood = {
          id: `m-int-${now.getTime().toString(36)}`,
          source: 'interrupt',
          text: '半途早退溜号，心里不太踏实',
          kind: 'bad',
          expiresAt: new Date(now.getTime() + 3 * 3_600_000).toISOString(),
        };
        remember(state, `「${cur.label}」干了 ${doneMins} 分钟就早退了，只拿到 ${workEarned} 元。`, now);
      } else {
        state.job.lastAt = cur.workPrevLastAt ?? '';
        releasedWorkSlot = true;
        if (doneMins < 5 && (cur.workMaterialPaid ?? 0) > 0) {
          workRefunded = Math.round(cur.workMaterialPaid ?? 0);
          creditWallet(state, workRefunded, 'own');
        }
        if (doneMins < 5) {
          remember(
            state,
            workRefunded > 0
              ? `刚接了「${cur.label}」就临时取消了，今日出工名额已释放（垫付的 ${workRefunded} 元成本已退回）。`
              : `刚接了「${cur.label}」就临时取消了，今日出工名额已释放。`,
            now,
          );
        } else {
          mood = {
            id: `m-int-${now.getTime().toString(36)}`,
            source: 'interrupt',
            text: '做了一小会儿中途停工，稍微有点扫兴',
            kind: 'bad',
            expiresAt: new Date(now.getTime() + 1.5 * 3_600_000).toISOString(),
          };
          remember(state, `「${cur.label}」干了 ${doneMins} 分钟就取消了，不满 30 分钟未计工钱，今日出工名额已释放，还可改接别的活。`, now);
        }
      }
      if (state.shift?.jobId === cur.id) state.shift = null;
    } else if (cur.certExam) {
      const ce = cur.certExam;
      const energyLow = state.vitals.energy <= CRITICAL + 5
        || state.conditions.some((c) => c.id === 'overwork' || c.id === 'exhausted')
        || Boolean(isHouseboundSick(state, now));
      if ((energyLow || doneMins < 5) && ce.price > 0) {
        const why = energyLow ? '精力不足或身体撑不住' : '刚开考就临时取消';
        creditWallet(state, ce.price, 'own');
        workRefunded = ce.price;
        certRefunded = { cert: ce.cert, price: ce.price, reason: why };
        if (state.certLast && state.certLast[ce.cert]) {
          const nextCertLast = { ...state.certLast };
          delete nextCertLast[ce.cert];
          state.certLast = nextCertLast;
        }
        remember(state, `考「${ce.cert}」因${why}取消，报名费 ${ce.price} 元已原路退回自有资金，歇息后今天还能再考。`, now);
      } else {
        mood = {
          id: `m-int-${now.getTime().toString(36)}`,
          source: 'interrupt',
          text: '考证考到一半提前交卷放弃，心里有点懊恼',
          kind: 'bad',
          expiresAt: new Date(now.getTime() + 2 * 3_600_000).toISOString(),
        };
        remember(state, `考「${ce.cert}」考到一半中途放弃了，报名费打了水漂。`, now);
      }
    } else if (cur.courseAttend) {
      if (doneMins < 15 && state.knowledgeSystem) {
        state.knowledgeSystem.lastCourseAttendDate = cur.courseAttend.prevLastAttendDate ?? '';
      }
      mood = {
        id: `m-int-${now.getTime().toString(36)}`,
        source: 'interrupt',
        text: '课上到一半溜了出来，有点没静下心',
        kind: 'bad',
        expiresAt: new Date(now.getTime() + 2 * 3_600_000).toISOString(),
      };
      remember(state, `「${cur.courseAttend.courseName}」上到一半中途退课了，本节未计入课时。`, now);
    } else if (cur.trainCourse) {
      if (doneMins < 5 && cur.trainCourse.price > 0) {
        creditWallet(state, cur.trainCourse.price, 'own');
        workRefunded = cur.trainCourse.price;
        remember(state, `刚进「${cur.trainCourse.name}」教室还没开讲就退课了，学费 ${cur.trainCourse.price} 元全额退回。`, now);
      } else {
        const partialExp = Math.round(cur.trainCourse.expGain * ratio * 0.5 * 10) / 10;
        if (partialExp > 0) {
          state.skills[cur.trainCourse.domain] = clamp100((state.skills[cur.trainCourse.domain] ?? 0) + partialExp);
        }
        mood = {
          id: `m-int-${now.getTime().toString(36)}`,
          source: 'interrupt',
          text: '培训课上到一半停了下来，有点可惜',
          kind: 'bad',
          expiresAt: new Date(now.getTime() + 2 * 3_600_000).toISOString(),
        };
        remember(state, `「${cur.trainCourse.name}」上到一半提前离开了（学费不退，只消化了少许内容）。`, now);
      }
    } else {
      const choreTargets = DAILY_CHORE_VITAL_TARGETS[cur.id];
      const choreEnough = Boolean(choreTargets && choreTargets.length > 0 && choreTargets.every((k) => state.vitals[k] >= 80));
      if (choreEnough) {
        mood = null;
        if (cur.id === 'workout' && doneMins >= 5) {
          state.workoutLastAt = now.toISOString();
        }
        remember(state, `「${cur.label}」已经挺足了，顺手停了下来。`, now);
      } else {
        mood = {
          id: `m-int-${now.getTime().toString(36)}`,
          source: 'interrupt',
          text: '做到一半被打断，心里有点扫兴',
          kind: 'bad',
          expiresAt: new Date(now.getTime() + 2 * 3_600_000).toISOString(),
        };
        if (cur.id === 'workout' && doneMins >= 5) {
          state.workoutLastAt = now.toISOString();
        }
        remember(state, `「${cur.label}」做到一半停了下来。`, now);
      }
    }
    state.moodlets = state.moodlets.filter((m) => m.source !== 'interrupt');
    if (mood) state.moodlets.push(mood);
    if (cur.curiosityReservationId) {
      releaseCuriosityReservation(state as unknown as CuriositySpendStateSlice, cur.curiosityReservationId, now.getTime());
    }
    state.activity = null;
    state.updatedAt = now.toISOString();
    return {
      ok: true,
      vitals: state.vitals,
      mood,
      cost: paid,
      ...(cur.costPaidOwn ? { costPaidOwn: cur.costPaidOwn } : {}),
      ...(cur.costPaidAllowance ? { costPaidAllowance: cur.costPaidAllowance } : {}),
      cash: state.money.cash,
      workEarned,
      interruptedLabel: cur.label,
      ...(interruptionNote ? { interruptionNote } : {}),
      ...(craftRefunded ? { craftRefunded } : {}),
      advanced: adv,
      ...(loanGarnished ? { loanGarnished } : {}),
      ...(releasedWorkSlot ? { releasedWorkSlot } : {}),
      ...(workRefunded > 0 ? { workRefunded } : {}),
      ...(certRefunded ? { certRefunded } : {}),
    };
  }

  /* 正在做别的动作或上班时，不能同时再开一个动作。 */
  if (act.id !== 'wake' && isBusy(state, now, { allowDutyBreak: DUTY_BREAK_ALLOWED_ACTS.has(act.id) })) {
    return {
      ok: false,
      reason: busyRefusal(state, now, act.label, journey?.wakeHm ? { wakeHm: journey.wakeHm } : undefined),
      vitals: state.vitals,
      mood: null,
      cost: 0,
      cash: state.money.cash,
    };
  }

  /* 感冒/过劳/累垮静养期间：只能在住处歇息、洗漱、简单吃食、看病或照料自家园牧，禁止外出逛街。 */
  const inTripAct = journey?.phase === 'staying' || journey?.phase === 'traveling';
  const sick = isHouseboundSick(state, now);
  if (sick && act.id !== 'wake' && act.id !== 'cancel' && !SICK_HOME_ALLOWED_ACTS.has(act.id)) {
    const hoursLeft = Math.max(1, Math.ceil((Date.parse(sick.until) - now.getTime()) / 3_600_000));
    const inTripCond = Boolean(inTripAct || isTripConditionText(sick.text));
    const displaySick = formatSickTextForScene(sick.text, inTripCond);
    const sceneActionHint = inTripCond
      ? `哪儿也别去「${act.label}」—— 就在酒店歇着（sleep/nap/rest）、自己热点吃的或去附近诊所看病（see_doctor）。`
      : `出不了家门去「${act.label}」—— 只能在家歇着（sleep/nap/rest）、自己煮热食、去社区诊所看病（see_doctor）或照料菜园动植物。`;
    return {
      ok: false,
      reason: `你这会儿正在生病静养（${displaySick}，还剩约 ${hoursLeft} 小时），${sceneActionHint}`,
      vitals: state.vitals,
      mood: null,
      cost: 0,
      cash: state.money.cash,
    };
  }
  if (act.id === 'see_doctor') {
    const isSickOrInjured = state.conditions.some((c) => SICK_REST_IDS.has(c.id) || c.id === 'injury');
    if (!isSickOrInjured) {
      return {
        ok: false,
        reason: '你这会儿没生病也没受伤，不用跑社区诊所看病开药。',
        vitals: state.vitals,
        mood: null,
        cost: 0,
        cash: state.money.cash,
      };
    }
    const today = localDateKey(now);
    if (state.clinicLastDay === today) {
      return {
        ok: false,
        reason: '今天已经去社区诊所看过一次病了，药效还在发挥，明天再看或等对方在面板上照料。',
        vitals: state.vitals,
        mood: null,
        cost: 0,
        cash: state.money.cash,
      };
    }
  }

  if (act.id === 'workout' && state.workoutLastAt) {
    const lastMs = Date.parse(state.workoutLastAt);
    if (Number.isFinite(lastMs) && now.getTime() - lastMs < WORKOUT_COOLDOWN_MS && now.getTime() >= lastMs) {
      return {
        ok: false,
        reason: `刚锻炼完没多久，肌肉还得缓一缓（还差 ${fmtLeft(lastMs + WORKOUT_COOLDOWN_MS, now.getTime())} 才能再跑步锻炼）。先歇会儿、散散步（pond）或看会儿书。`,
        vitals: state.vitals,
        mood: null,
        cost: 0,
        cash: state.money.cash,
      };
    }
  }

  /* 旅途/通勤物理约束：车上不能洗澡做饭，跨城赶路不能去做本地居家活动；游轮/河轮/观光专列/房车按载具条件放行。 */
  if (journey?.phase === 'traveling') {
    if (isRiverCruiseJourney(journey)) {
      if (!RIVER_CRUISE_ALLOWED_ACTS.has(act.id)) {
        return {
          ok: false,
          reason: `你这会儿正在去${journey.toName || '下一站'}的${journey.seat || '内河游轮'}上，河轮上没法「${act.label}」—— `
            + '可以在江景餐厅吃顿好的（feast）、在茶廊喝下午茶（tea）、去露天甲板吹江风（sunbathe）或看演艺演出（live_show），到了岸再做这件。',
          vitals: state.vitals,
          mood: null,
          cost: 0,
          cash: state.money.cash,
        };
      }
    } else if (isCruiseJourney(journey)) {
      if (!CRUISE_ALLOWED_ACTS.has(act.id)) {
        return {
          ok: false,
          reason: `你这会儿正在去${journey.toName || '下一站'}的游轮上，船上没法「${act.label}」—— `
            + '可以去顶层泳池游泳（swim）、海上剧院看演出（live_show）、主题餐厅吃顿好的（feast）、喝下午茶（tea）或打电玩（play），到了岸再做这件。',
          vitals: state.vitals,
          mood: null,
          cost: 0,
          cash: state.money.cash,
        };
      }
    } else if (isScenicTrainJourney(journey)) {
      if (!SCENIC_TRAIN_ALLOWED_ACTS.has(act.id)) {
        return {
          ok: false,
          reason: `你这会儿正在去${journey.toName || '下一站'}的全景观光专列车厢里，车上没法「${act.label}」—— `
            + '可以去全景餐车吃顿好的（feast）、窗边喝下午茶（tea）、餐吧小酌（drink）或回软卧包厢睡觉（sleep），下车后再做这件。',
          vitals: state.vitals,
          mood: null,
          cost: 0,
          cash: state.money.cash,
        };
      }
    } else if (isCampervanJourney(journey)) {
      if (!CAMPERVAN_ALLOWED_ACTS.has(act.id)) {
        return {
          ok: false,
          reason: `你这会儿正开着房车往${journey.toName || '下一站'}赶，房车与沿途营地没法「${act.label}」—— `
            + '可以在房车便携灶台开火做饭（cook）、驻车露营（glamping）、喝杯热茶（tea）或睡进星空卧铺（sleep/nap），进了城再做这件。',
          vitals: state.vitals,
          mood: null,
          cost: 0,
          cash: state.money.cash,
        };
      }
    } else if (!TRAVEL_ALLOWED_ACTS.has(act.id)) {
      const carrier = journey.modeId === 'ship' ? '船上' : journey.modeId === 'plane' ? '飞机上' : '车上';
      return {
        ok: false,
        reason: `你这会儿还在去${journey.toName || '下一站'}的路上，${carrier}没法「${act.label}」—— `
          + '先做点顺手的事（闲聊、歇会儿、看书、随便吃点），到了住下来再说。',
        vitals: state.vitals,
        mood: null,
        cost: 0,
        cash: state.money.cash,
      };
    }
  }
  if (journey?.phase === 'traveling'
    && ((act.id === 'sleep' && (journey.modeId === 'walk' || journey.modeId === 'bike'
      || journey.modeId === 'motorcycle' || journey.modeId === 'scooter'))
      || (act.id === 'nap' && (journey.modeId === 'walk' || journey.modeId === 'bike'
        || journey.modeId === 'scooter')))) {
    return {
      ok: false,
      reason: `你这会儿还在骑行或步行往${journey.toName || '下一站'}赶路，没法直接睡觉 —— 先停下来歇会儿（rest）。`,
      vitals: state.vitals,
      mood: null,
      cost: 0,
      cash: state.money.cash,
    };
  }
  if (journey?.phase === 'staying' && journey.onWay && !COMMUTE_ALLOWED_ACTS.has(act.id)) {
    const arr = journey.onWay.arriveAt ? `（预计 ${journey.onWay.arriveAt} 到）` : '';
    return {
      ok: false,
      reason: `你这会儿正在「${journey.onWay.what}」${arr}，车上没法「${act.label}」—— `
        + '先闲聊（chat）、歇会儿（rest）或看会儿书（study）；等到了再做，或者实在急着处理就用 `journey_rest` 先回酒店。',
      vitals: state.vitals,
      mood: null,
      cost: 0,
      cash: state.money.cash,
    };
  }
  if (journey?.phase === 'staying' && journey.atSpot && SPOT_BLOCKED_ACTS.has(act.id)) {
    return {
      ok: false,
      reason: `你这会儿还在「${journey.atSpot.name}」逛着呢，景区里没法「${act.label}」—— `
        + '要是急着洗漱休息，可以先用 `journey_rest` 回酒店，或者等逛完回酒店再做。',
      vitals: state.vitals,
      mood: null,
      cost: 0,
      cash: state.money.cash,
    };
  }

  if (PURE_EAT_GUARD_ACTS.has(act.id) && state.vitals.food >= 98) {
    return {
      ok: false,
      reason: '你已经吃得很饱了（饱腹已满），这会儿实在吃不下了，先歇会儿或做点别的吧。',
      vitals: state.vitals,
      mood: null,
      cost: 0,
      cash: state.money.cash,
    };
  }

  /*
   * 钱不够就不许做 —— **但要把「替代方案」说出来。**
   *
   * 只说「钱不够」她会愣在那儿，下次再试一次，还是不行。
   * 说「钱不够，只能将就吃一口」，她才知道路在哪儿。
   */
  reconcileExternalCashMutation(state.money);
  const ownOnlyAct = journey?.walletScope === 'own_only';
  const availBasicCash = ownOnlyAct
    ? round2(state.money.ownCash ?? 0)
    : round2((state.money.ownCash ?? 0) + (state.money.allowanceCash ?? 0));
  const baseCost = actEffectiveCost(act, journey, state.job.certs);
  const canUsePantryForCook = act.id === 'cook' && pantryCount(state.pantry, { edibleOnly: true }) > 0;
  const effectiveCost = canUsePantryForCook ? Math.min(baseCost, 3) : baseCost;
  if (effectiveCost > availBasicCash) {
    const alt = Object.values(ACTS).filter((a) => actEffectiveCost(a, journey, state.job.certs) <= availBasicCash);
    const altText = alt.length
      ? `现在还能做：${alt.map((a) => `${a.label}（${a.id}）`).join('　')}。`
      : '现在什么都做不了 —— 一分钱都没有了。';
    return {
      ok: false,
      reason: ownOnlyAct
        ? `「${act.label}」要 ${effectiveCost} 元（闲暇自主消费仅限自有资金，不触碰零花钱），当前自有资金只有 ${availBasicCash} 元。${altText}`
        : `「${act.label}」要 ${effectiveCost} 元，你手上只有 ${availBasicCash} 元。${altText}`,
      vitals: state.vitals,
      mood: null,
      cost: 0,
      cash: state.money.cash,
    };
  }

  /*
   * 睡下去（2026-11-15 改）。
   * 精力和清爽全部交给 `advance()` 按睡过的钟点结算。
   */
  if (act.id === 'sleep') {
    const untilIso = new Date(now.getTime() + act.minutes * 60_000).toISOString();
    const sceneOverride = resolveActScene(act.id, journey, state.street);
    state.asleepFrom = now.toISOString();
    state.asleepUntil = untilIso;
    state.sleepSessionId = `sleep-${now.getTime().toString(36)}-${Math.random().toString(36).slice(2, 6)}`;
    state.activity = {
      kind: 'act',
      id: 'sleep',
      label: act.label,
      from: now.toISOString(),
      until: untilIso,
      minutes: act.minutes,
      perMin: act.perMin,
      ...(sceneOverride ? { scene: sceneOverride } : {}),
    };
    stampActivityZone(state, journey ? { clockStale: false, cityTz: journey.cityTz } : undefined);
    remember(state, '睡下了。', now);
    state.updatedAt = now.toISOString();
    return {
      ok: true, vitals: state.vitals, mood: null, cost: 0, cash: state.money.cash,
      started: true, minutes: act.minutes,
    };
  }

  if (act.id === 'wake') {
    const f = Date.parse(state.asleepFrom);
    const slept = Number.isFinite(f) ? Math.max(0, (now.getTime() - f) / 3_600_000) : 0;
    const wakeSessionId = state.sleepSessionId || (Number.isFinite(f) ? `sleep:${f}` : '');
    const r = advance(state, now, advanceExt());
    if (!r.woke) {
      /* 单 37：提前叫醒 = 真早醒；立即标记早醒会话并持久记录未自然到点的睡段，P1 仲裁随即降级释放。 */
      state.lastSleepWake = {
        ...(wakeSessionId ? { sessionId: wakeSessionId } : {}),
        reason: 'early_wake',
      };
      if (wakeSessionId) {
        state.earlyWakeSessionId = wakeSessionId;
        upsertSleepSegment(state, {
          sessionId: wakeSessionId,
          startedAtMs: Number.isFinite(f) ? Math.round(f) : Math.round(now.getTime()),
          endedAtMs: Math.round(now.getTime()),
          durationMs: Number.isFinite(f) ? Math.max(0, Math.round(now.getTime() - f)) : 0,
          naturalWake: false,
          endReason: 'early_wake',
          roomTypeId: journey?.travelSleepSlice?.roomTypeId ?? journey?.roomTypeId ?? null,
          ...(journey?.travelSleepSlice?.sleepTag ? { sleepTag: journey.travelSleepSlice.sleepTag } : {}),
          ...(journey?.travelSleepSlice?.legId ? { legId: journey.travelSleepSlice.legId } : {}),
        });
      }
    }
    state.asleepFrom = '';
    state.asleepUntil = '';
    if (state.activity?.id === 'sleep') state.activity = null;
    /*
     * 主动醒来按整觉实际已睡时长自愈（`slept` 在 advance 之前由 asleepFrom 算好，
     * 不能用 advance 的每分钟增量）。自然到点时 advance 已借 woke 结算过，这里兜提前叫醒。
     */
    if (Number.isFinite(f) && slept >= SLEEP_ENOUGH_HOURS) {
      const hadDepr = state.conditions.some((c) => c.id === 'sleep_deprived');
      state.conditions = state.conditions.filter((c) => c.id !== 'sleep_deprived');
      if (hadDepr) remember(state, '睡够了一觉，熬夜的昏沉缓过来了。', now);
    }
    if (state.vitals.energy >= LOW + 15 && state.nagged) {
      delete state.nagged.energy;
      delete state.nagged['crit:energy'];
      delete state.nagged['zero:energy'];
    }
    let mood: Moodlet | null = null;
    if (!r.woke) {
      const good = slept >= SLEEP_ENOUGH_HOURS || state.vitals.energy >= 80;
      mood = {
        id: `m-${now.getTime().toString(36)}-${Math.random().toString(36).slice(2, 6)}`,
        source: 'sleep',
        text: good ? '睡够了，脑子是清的' : '没睡够就起来了，头有点沉',
        kind: good ? 'good' : 'bad',
        expiresAt: new Date(now.getTime() + (good ? 4 : 2) * 3_600_000).toISOString(),
      };
      state.moodlets = state.moodlets.filter((m) => m.source !== 'sleep');
      state.moodlets.push(mood);
    }
    if (!r.woke) {
      remember(
        state,
        slept >= 1 ? `起来了，这一觉睡了 ${Math.round(slept)} 小时。` : '起来了。',
        now,
      );
    }
    state.updatedAt = now.toISOString();
    return { ok: true, vitals: state.vitals, mood, cost: 0, cash: state.money.cash, advanced: r };
  }

  /* 醒着开启一个耗时动作：不再瞬时加减五维或一次性扣光钱，全部交由 advance() 按分钟流逝结算。 */
  state.asleepFrom = '';
  state.asleepUntil = '';

  const prevStreak = state.streak ?? { act: '', count: 0 };
  const nextCount = prevStreak.act === act.id ? prevStreak.count + 1 : 1;
  state.streak = { act: act.id, count: nextCount };

  const hasCond = (id: Condition['id']) => state.conditions.some((c) => c.id === id);
  if (act.id === 'instant' && nextCount >= 3 && !hasCond('stomach')) {
    state.conditions.push({
      id: 'stomach',
      since: now.toISOString(),
      until: new Date(now.getTime() + 24 * 3_600_000).toISOString(),
      text: '肠胃不太舒服，吃正餐只能慢慢吸收。',
    });
    remember(state, '连吃了几顿将就饭，胃有点闹脾气。', now);
  }
  if (act.id === 'drink' && nextCount >= 2 && !hasCond('hangover')) {
    state.conditions.push({
      id: 'hangover',
      since: now.toISOString(),
      until: new Date(now.getTime() + 12 * 3_600_000).toISOString(),
      text: '有点宿醉，脑袋沉，干什么都慢半拍。',
    });
    remember(state, '多喝了两杯，今天有点宿醉。', now);
  }

  if (nextCount === 4) {
    const quirk = `连着三次「${act.label}」了，有点腻，想换点别的。`;
    state.moodlets = state.moodlets.filter((m) => m.source !== 'quirk');
    state.moodlets.push({
      id: `m-q-${now.getTime().toString(36)}`,
      source: 'quirk',
      text: quirk,
      kind: 'bad',
      expiresAt: new Date(now.getTime() + 6 * 3_600_000).toISOString(),
    });
    remember(state, quirk, now);
  }

  if (act.id === 'cook' && (journey?.weatherSky ?? weatherOf(state.street || '兰州', now).sky) === '小雨') {
    state.moodlets = state.moodlets.filter((m) => m.source !== 'weather-cook');
    state.moodlets.push({
      id: `m-wc-${now.getTime().toString(36)}`,
      source: 'weather-cook',
      text: '外面下着小雨，屋里热汤面特别香',
      kind: 'good',
      expiresAt: new Date(now.getTime() + 4 * 3_600_000).toISOString(),
    });
  }

  if (act.id === 'cook' && state.freshVegUntil && Date.parse(state.freshVegUntil) > now.getTime()) {
    state.freshVegUntil = '';
    state.moodlets = state.moodlets.filter((m) => m.source !== 'fresh-veg');
    state.moodlets.push({
      id: `m-fv-${now.getTime().toString(36)}`,
      source: 'fresh-veg',
      text: '早市带回的新鲜青菜下了锅，灶前一股清甜香气',
      kind: 'good',
      expiresAt: new Date(now.getTime() + 4 * 3_600_000).toISOString(),
    });
  }

  if (isLateNightQuiet(now) && ['cook', 'instant', 'eat', 'study', 'read', 'chat', 'paint', 'miniature'].includes(act.id)) {
    state.moodlets = state.moodlets.filter((m) => m.source !== 'late-night');
    state.moodlets.push({
      id: `m-ln-${now.getTime().toString(36)}`,
      source: 'late-night',
      text: '深夜巷子静悄悄的，屋里留了一盏灯，心里反而踏实',
      kind: 'good',
      expiresAt: new Date(now.getTime() + 4 * 3_600_000).toISOString(),
    });
  }

  if (act.id === 'miniature') {
    const late = isLateNightQuiet(now);
    const rainy = (journey?.weatherSky ?? weatherOf(state.street || '兰州', now).sky) === '小雨';
    if (late || rainy) {
      state.moodlets = state.moodlets.filter((m) => m.source !== 'cozy-miniature');
      state.moodlets.push({
        id: `m-cm-${now.getTime().toString(36)}`,
        source: 'cozy-miniature',
        text: late
          ? '深夜亮着暖光台灯静静拼微缩小屋，安稳踏实像有人陪在旁边'
          : '窗外下着小雨，屋里点盏台灯专心拼好一角微缩花房，心里松软得很',
        kind: 'good',
        expiresAt: new Date(now.getTime() + 4 * 3_600_000).toISOString(),
      });
    }
  }

  const echoed = new Set(state.echoedWants ?? []);
  const actKeywords: Record<string, string[]> = {
    cook: ['做饭', '煮面', '下厨', '炒菜', '做菜'],
    play: ['玩', '乐子', '拍照', '听歌', '散心'],
    eat: ['吃', '馆子', '美食'],
    study: ['书', '读书', '看书', '学', '课', '考试'],
    wash: ['洗', '澡'],
    meet: ['见', '朋友', '聊天', '说话'],
    chat: ['聊天', '说话', '搭话', '朋友', '联系'],
    rest: ['歇', '休息', '歇会儿', '喘口气'],
    drink: ['酒', '喝'],
    mall: ['逛街', '商场', '买衣服'],
    movie: ['电影', '看片'],
    paint: ['画画', '写生'],
    spa: ['spa', '泡汤', '按摩'],
    swim: ['游泳', '泳池', '玩水', '水上滑道'],
    live_show: ['演出', '音乐剧', '脱口秀', 'livehouse', '演唱会'],
    craft_shop: ['手作', '陶艺', '簇绒', '蜡烛'],
    glamping: ['露营', '野餐', '天幕', '烤串'],
    miniature: ['微缩', '模型', '拼图', '积木'],
  };
  const kws = actKeywords[act.id] ?? [];
  if (kws.length) {
    const hitWant = state.wants.find((w) => !echoed.has(w.id) && kws.some((k) => w.what.includes(k)));
    if (hitWant) {
      echoed.add(hitWant.id);
      state.echoedWants = [...echoed].slice(-40);
      remember(state, `还记得之前惦记过「${hitWant.what}」，今天真去做了。`, now);
    }
  }

  let cookPantryNote = '';
  if (act.id === 'cook' && pantryCount(state.pantry, { edibleOnly: true }) > 0) {
    const used = consumePantry(state.pantry, 1, { edibleOnly: true });
    if (used.consumed > 0) {
      cookPantryNote = used.sources.join('、');
      remember(state, `下厨用了储物篮里的${cookPantryNote}，只花了点油盐火钱。`, now);
      if (!state.moodlets.some((m) => m.source === 'fresh-veg')) {
        state.moodlets.push({
          id: `m-fv-${now.getTime().toString(36)}`,
          source: 'fresh-veg',
          text: `用${cookPantryNote}下了锅，自家菜格外清甜`,
          kind: 'good',
          expiresAt: new Date(now.getTime() + 4 * 3_600_000).toISOString(),
        });
      }
    }
  }

  const untilIso = new Date(now.getTime() + act.minutes * 60_000).toISOString();
  const baseScene = resolveActScene(act.id, journey, state.street);
  const sceneOverride = cookPantryNote
    ? `${baseScene || '家里灶台前'}（用${cookPantryNote}）`
    : baseScene;
  if (act.id === 'see_doctor') {
    state.clinicLastDay = localDateKey(now);
  }
  const mealDish = (act.id === 'feast' || act.id === 'eat')
    ? resolveMealDish(act.id, journey?.cityName, journey?.dish)
    : undefined;
  state.activity = {
    kind: 'act',
    id: act.id,
    label: act.label,
    from: now.toISOString(),
    until: untilIso,
    minutes: act.minutes,
    perMin: act.perMin,
    knowPerMin: act.know ? act.know / Math.max(1, act.minutes) : 0,
    fitPerMin: act.fit ? act.fit / Math.max(1, act.minutes) : 0,
    costPerMin: effectiveCost > 0 ? effectiveCost / Math.max(1, act.minutes) : 0,
    costAcc: 0,
    costPaid: 0,
    costPaidOwn: 0,
    costPaidAllowance: 0,
    ...(ownOnlyAct ? { walletScope: 'own_only' as const } : {}),
    ...(journey?.curiosityReservationId ? { curiosityReservationId: journey.curiosityReservationId } : {}),
    ...(journey?.curiosityOriginDateKey ? { curiosityOriginDateKey: journey.curiosityOriginDateKey } : {}),
    mood: act.mood,
    ...(sceneOverride ? { scene: sceneOverride } : {}),
    ...(mealDish ? { dish: mealDish, props: mealDish } : {}),
    ...(state.vitals.food >= 98 ? { startedFull: true } : {}),
  };
  stampActivityZone(state, journey ? { clockStale: false, cityTz: journey.cityTz } : undefined);
  state.updatedAt = now.toISOString();
  return {
    ok: true,
    vitals: state.vitals,
    mood: null,
    cost: 0,
    cash: state.money.cash,
    started: true,
    minutes: act.minutes,
    ...(mealDish ? { dish: mealDish } : {}),
  };
}

/* ------------------------------------------------------------------ */
/* 出工：钱从哪儿来                                                      */
/* ------------------------------------------------------------------ */

export interface WorkResult {
  ok: boolean;
  reason?: string;
  /** 这一天挣了多少（开工时为 0，做完后进账）。 */
  earned: number;
  cash: number;
  vitals: Vitals;
  started?: boolean;
  minutes?: number;
  expectedPay?: number;
  quote?: ReturnType<typeof quoteJobPay>;
  materialPaid?: number;
  skillPayMult?: number;
  /** 艺术三系未买断时走共享场地器材日租过渡的信息（零押金，完工抵扣）。 */
  sharedRental?: { equipId: string; venueName: string; fee: number };
  /** 艺术三系自有器材买断带来的 +8% 提效加成分项。 */
  ownedGearBonus?: number;
  /** 她点了名字却没对上职业表，本次按临时零工兜底结算（工时/日薪都不是该岗的）。 */
  unknownJob?: boolean;
  energyWarning?: string;
}

/** 开工/开考前按预计耗精粗算收工落点，低于 18（逼近 15 过劳线）时返回预警文案。 */
export function buildOverworkEnergyWarning(
  state: Pick<LifeState, 'vitals' | 'workOutputs' | 'drinkEnergyLastAt'> & Partial<Pick<LifeState, 'activity' | 'drinkEnergyActivityKey'>>,
  energyCost: number,
  now?: Date,
  customWorkbench?: readonly WorkbenchRecipeDef[],
): string | undefined {
  const curE = Math.round(Number(state.vitals?.energy ?? 0));
  const cost = Math.max(0, Math.round(Number(energyCost) || 0));
  if (cost <= 0) return undefined;
  const projectedEnd = Math.max(0, curE - cost);
  if (projectedEnd >= 18) return undefined;
  const nowMs = (now ?? new Date()).getTime();
  const drinks = (state.workOutputs ?? []).flatMap((w) => {
    if (w.count <= 0 || w.lockedInCabinet || w.archived) return [];
    const eff = resolveWorkOutputEffect(w, customWorkbench);
    return eff.portable && eff.energyBoost && eff.energyBoost > 0 ? [{ name: w.name, boost: Math.round(eff.energyBoost) }] : [];
  });
  const lastDrinkMs = state.drinkEnergyLastAt ? Date.parse(state.drinkEnergyLastAt) : NaN;
  const canDrinkNow = !Number.isFinite(lastDrinkMs) || nowMs - lastDrinkMs >= 4 * 3_600_000;
  const tail = drinks.length > 0 && canDrinkNow
    ? `行囊里有便携提神茶饮（${drinks.map((d) => `${d.name} 回精+${d.boost}`).join('、')}），途中撑不住可调 life_item_use 喝 1 份应急啜饮。`
    : '建议先用 life_act(cancel) 在 5 分钟内无损撤回休息补精力，否则收工跌到 15 及以下会触发 36 小时过劳静养。';
  return `⚠ 过劳落点预警：当前精力 ${curE}，干完这一趟预计耗精 ${cost}（收工精力约 ${projectedEnd}，逼近 ${CRITICAL} 过劳线）。${tail}`;
}

export function applyWork(
  state: LifeState,
  what: string,
  now: Date,
  phase: 'home' | 'staying' | 'traveling' = 'home',
  streetMods?: StreetMods,
  currentCity = '兰州',
  extraJobs?: readonly JobDef[],
  strictHome?: boolean,
  wakeHm?: string,
  townBuffs?: Record<string, number>,
  dayKey?: string,
): WorkResult {
  if (isBusy(state, now)) {
    return {
      ok: false,
      reason: busyRefusal(state, now, '出工', wakeHm ? { wakeHm } : undefined),
      earned: 0,
      cash: state.money.cash,
      vitals: state.vitals,
    };
  }
  const sickR = sickRefusal(state, now, '干活', phase !== 'home');
  if (sickR) {
    return {
      ok: false,
      reason: sickR,
      earned: 0,
      cash: state.money.cash,
      vitals: state.vitals,
    };
  }
  const day = dayKey && isValidDayKey(dayKey)
    ? dayKey
    : dateKeyForInstantInZone(now, state.lastKnownTimezone || state.homeTimezone || undefined);
  if (isPaidLeaveDay(state, day)) {
    return {
      ok: false,
      reason: '今天已经请过带薪假了，好好歇着去做点别的，明天再出工。',
      earned: 0,
      cash: state.money.cash,
      vitals: state.vitals,
    };
  }
  if (state.job.lastAt === day) {
    return {
      ok: false,
      reason: '今天已经出过工了。一天顶一天。',
      earned: 0,
      cash: state.money.cash,
      vitals: state.vitals,
    };
  }
  if (state.vitals.energy < 20) {
    return {
      ok: false,
      reason: `精力只剩 ${Math.round(state.vitals.energy)}，今天出不动工。先歇着。`,
      earned: 0,
      cash: state.money.cash,
      vitals: state.vitals,
    };
  }

  const told = String(what || '').trim();
  const mergedJobs = mergeJobList(extraJobs);
  const def = told
    ? findJob(told, mergedJobs)
    : ((state.job.id ? findJob(state.job.id, mergedJobs) : null) ?? (state.job.what ? findJob(state.job.what, mergedJobs) : null));

  let pay: number;
  let quote: ReturnType<typeof quoteJobPay> | undefined;
  const gear = state.gear ?? [];
  let skillMult = 1;
  let label: string;
  let load: JobDef['load'];
  let minutes: number;
  let mat = 0;
  let sharedRental: { equipId: string; venueName: string; fee: number } | undefined;
  let ownedGearBonus = 0;
  /*
   * 「她说了一个名字，但职业表里没这条」—— 走兜底并不算错（临时零工是既有设计），
   * 错的是回执把它说得跟标准岗位一样：工时、日薪都来自兜底值，
   * 用户看到的就是「面板写 339，实给 90」。见 2026-12-05 读者报告。
   * 这里留一个标记，让回执能如实说明「这不是标准岗位」。
   */
  let unknownJob = false;

  reconcileExternalCashMutation(state.money);
  if (def) {
    const gate = jobGate(state, def, phase, currentCity);
    if (gate) {
      const certCheck = def.cert ? checkCertRequirement(state.job.certs, def.cert, state.certExpiredPendingRenew) : null;
      if (def.cert && certCheck && !certCheck.ok && certCheck.missing) {
        const cObj = certOf(def.cert);
        const domKnow = cObj ? Number(state.knowledgeSystem?.allocated?.[cObj.domain] ?? 0) : 0;
        const cPrice = cObj ? certEffectiveQuote(cObj, domKnow).price : 0;
        const blocked: PendingBlock = (state.money.ownCash ?? 0) < cPrice
          ? 'money'
          : (cObj && certPrepScore(state.knowledge, domKnow) < cObj.need ? 'time' : 'doubt');
        noteAutoPending(state, { what: `考${def.cert}（接「${def.name}」用）`, blocked, cost: blocked === 'money' ? cPrice : 0 }, now, def.cert);
      } else if (def.equip && !gear.includes(def.equip)) {
        const eq = findEquip(def.equip);
        if (eq) {
          noteAutoWant(state, { what: `买「${eq.name}」（¥${eq.price}，接「${def.name}」用）`, kind: 'thing', scale: eq.price >= 300 ? 'big' : 'small', note: `接${def.name}要用` }, now, eq.name);
        }
      }
      return { ok: false, reason: gate, earned: 0, cash: state.money.cash, vitals: state.vitals };
    }
    mat = def.materialCost ?? 0;
    if (mat > 0 && (state.money.ownCash ?? 0) < mat) {
      return {
        ok: false,
        reason: `「${def.name}」需要先垫付 ${mat} 元成本（仅限自有资金 ownCash），当前自有资金只有 ${Math.round(state.money.ownCash ?? 0)} 元。`,
        earned: 0,
        cash: state.money.cash,
        vitals: state.vitals,
      };
    }
    const domainExp = def.domain ? (state.skills[def.domain] ?? 0) : 0;
    quote = quoteJobPay(def, domainExp, gear, townBuffs, phase === 'home' ? streetGainFactor(streetMods, 'work') : 1);
    skillMult = quote.skillMult;
    sharedRental = quote.sharedRental;
    ownedGearBonus = quote.ownedGearBonus;
    pay = quote.workPay;
    label = def.name;
    load = def.load;
    minutes = def.minutes;
    state.job.id = def.id;
    if (mat > 0) {
      debitWallet(state, { amount: mat, scope: 'own_only' });
    }
  } else {
    if (!told && state.job.id.startsWith('mod:')) {
      return {
        ok: false,
        reason: '原常做工坊岗位所属风物包已停用或移除，请先用 life_work(action="list") 改选其他岗位。',
        earned: 0,
        cash: state.money.cash,
        vitals: state.vitals,
      };
    }
    if (phase !== 'home') {
      return {
        ok: false,
        reason: `眼下在外面${phase === 'traveling' ? '赶路' : `停驻在${currentCity}`}，没法随便接未知零工；不填 what 调一次 \`life_work\` 看看当前能接的远程或外地短活。`,
        earned: 0,
        cash: state.money.cash,
        vitals: state.vitals,
      };
    }
    label = told || state.job.what || '打零工';
    pay = state.job.daily > 0 ? state.job.daily : defaultJob().pay;
    load = { energy: 34, clean: 17, fun: 5, social: 0, food: 19, know: 0 };
    minutes = 240;
    /* 只有「她明确点了名字却没对上」才算未知岗；没填 what 的顺手零工是正常的。 */
    unknownJob = Boolean(told);
    state.job.id = '';
  }

  // 私家车只助力驾照四轮驾驶岗；电动车配送与货运机长一律不沾。
  const hasCarBoost = Boolean(def && CAR_BOOST_JOB_IDS.has(def.id));
  const ownsSedan = hasCarBoost && gear.includes('car_sedan');
  const ownsCompact = hasCarBoost && gear.includes('car_compact');
  const carEnergyMult = ownsSedan ? 0.75 : ownsCompact ? 0.85 : 1;

  const prevLastAt = state.job.lastAt;
  state.job.what = label;
  state.job.daily = pay;
  state.job.lastAt = day;

  /* 扭伤/割伤触发：低精力（< 28）仍接体力活（零工/熟练工）时触发 36h 扭伤。 */
  const tier = def?.tier ?? 'odd';
  if ((tier === 'odd' || tier === 'skilled') && state.vitals.energy < 28 && !state.conditions.some((c) => c.id === 'injury')) {
    state.conditions.push({
      id: 'injury',
      since: now.toISOString(),
      until: new Date(now.getTime() + 36 * 3_600_000).toISOString(),
      text: '干活闪了腰（轻度扭伤），重体力活接不了。',
    });
    remember(state, '没歇够就硬出工，干活时把腰闪了一下。', now);
  }

  const m = Math.max(1, minutes);
  const untilIso = new Date(now.getTime() + m * 60_000).toISOString();
  state.shift = def?.shift
    ? {
        jobId: def.id,
        label: def.name,
        vehicleId: def.equip ?? '',
        rentPaid: 0,
        startedAt: now.toISOString(),
        minutes: m,
        ordersDone: 0,
        ordersMissed: 0,
        earnedSoFar: 0,
      }
    : null;
  const workStreetMods = phase === 'home' && streetMods ? normStreetMods(streetMods) : undefined;
  const workMoodNow = moodSummary(state, now);
  const isHeavyWork = load.energy >= 28 || (tier === 'odd' && load.energy >= 24);
  const heavyWorkMult = isHeavyWork ? (workMoodNow.heavyWorkEnergyMult ?? 1) : 1;
  const workPassives = computeEffectivePassives(state.homeDecor, state.activeItemBuffs, now.getTime(), undefined, { atHome: strictHome ?? (phase === 'home'), activeMealBuff: state.activeMealBuff });
  const isPhysicalJob = def?.streakTag === 'labor' || PHYSICAL_JOB_IDS.has(def?.id ?? '');
  const streakPhysicalMult = isPhysicalJob
    ? (1 - Math.min(0.35, (workPassives.streakLoadRelief.physical ?? 0) + workPassives.loadRelief * 0.5))
    : 1;
  state.activity = {
    kind: 'work',
    id: state.job.id || 'custom-work',
    label,
    from: now.toISOString(),
    until: untilIso,
    minutes: m,
    perMin: {
      energy: -(load.energy * heavyWorkMult * streakPhysicalMult * carEnergyMult) / m,
      clean: -(load.clean * streakPhysicalMult) / m,
      food: -(load.food * streakPhysicalMult) / m,
      fun: -load.fun / m,
      social: load.social ? -load.social / m : 0,
    },
    knowPerMin: load.know > 0 ? load.know / m : 0,
    workPay: pay,
    workTier: tier,
    workPrevLastAt: prevLastAt,
    workStartedDay: day,
    ...(mat > 0 ? { workMaterialPaid: mat } : {}),
    ...(sharedRental ? { workSharedRental: sharedRental } : {}),
    ...(ownedGearBonus > 0 ? { workOwnedGearBonus: ownedGearBonus } : {}),
    ...(workStreetMods && Object.keys(workStreetMods).length > 0 ? { workStreetMods } : {}),
  };
  stampActivityZone(state);

  const energyWarning = buildOverworkEnergyWarning(state, load.energy, now);
  state.updatedAt = now.toISOString();
  return {
    ok: true,
    earned: 0,
    cash: state.money.cash,
    vitals: state.vitals,
    started: true,
    minutes: m,
    expectedPay: pay,
    quote,
    materialPaid: mat,
    skillPayMult: skillMult,
    ...(sharedRental ? { sharedRental } : {}),
    ...(ownedGearBonus > 0 ? { ownedGearBonus } : {}),
    ...(unknownJob ? { unknownJob: true } : {}),
    ...(energyWarning ? { energyWarning } : {}),
  };
}

export interface UserCareResult {
  ok: boolean;
  reason?: string;
  item?: CareItemDef;
  recoveredNow?: boolean;
  hoursLeftAfter?: number;
  vitals?: Vitals;
}

/** 用户在面板对生病静养中的她进行每日一次的照料（买药 / 熬热姜枣粥 / 温毛巾陪歇）。 */
export function applyUserCare(state: LifeState, kind: string, now: Date, opts?: { dateKey?: string }): UserCareResult {
  const item = CARE_ITEMS.find((x) => x.id === kind);
  if (!item) {
    return { ok: false, reason: `没有「${kind}」这种照料方式。` };
  }
  const nowMs = now.getTime();
  const active = state.conditions
    .filter((c) => SICK_REST_IDS.has(c.id) && Date.parse(c.until) > nowMs)
    .sort((a, b) => Date.parse(b.until) - Date.parse(a.until));
  if (!active.length) {
    return { ok: false, reason: '桌宠这会儿身体好好的，不需要特别用药照料。' };
  }
  const today = opts?.dateKey && /^\d{4}-\d{2}-\d{2}$/.test(opts.dateKey) ? opts.dateKey : localDateKey(now);
  state.sickCare = state.sickCare ?? { dayKey: '', count: 0, history: [] };
  if (state.sickCare.dayKey === today && state.sickCare.count >= 1) {
    return { ok: false, reason: '今天已经照料过一次了，让桌宠喝口温水好好歇着，明天再来看护吧。' };
  }

  const cutMs = item.hoursCut * 3_600_000;
  const remaining: Condition[] = [];
  for (const c of state.conditions) {
    if (!SICK_REST_IDS.has(c.id)) {
      remaining.push(c);
      continue;
    }
    const nextUntil = Date.parse(c.until) - cutMs;
    if (nextUntil > nowMs) {
      remaining.push({ ...c, until: new Date(nextUntil).toISOString() });
    }
  }
  state.conditions = remaining;
  const stillSick = remaining.filter((c) => SICK_REST_IDS.has(c.id) && Date.parse(c.until) > nowMs);
  const allRecovered = stillSick.length === 0;

  state.vitals.energy = clamp100(state.vitals.energy + item.energyGain);
  state.vitals.food = clamp100(state.vitals.food + item.foodGain);
  state.vitals.clean = clamp100(state.vitals.clean + item.cleanGain);
  state.vitals.fun = clamp100(state.vitals.fun + item.funGain);

  state.moodlets = state.moodlets.filter((m) => m.source !== 'care');
  state.moodlets.push({
    id: `m-care-${nowMs.toString(36)}`,
    source: 'care',
    text: `被用心照料着，${allRecovered ? '烧退身轻好得差不多了' : '身子骨暖和舒坦了许多'}`,
    kind: 'good',
    expiresAt: new Date(nowMs + 6 * 3_600_000).toISOString(),
  });

  state.sickCare = {
    dayKey: today,
    count: (state.sickCare.dayKey === today ? state.sickCare.count : 0) + 1,
    history: [
      ...(state.sickCare.history ?? []),
      {
        id: `care-${nowMs.toString(36)}`,
        at: now.toISOString(),
        kind: item.id,
        label: item.label,
        hoursCut: item.hoursCut,
        recovered: allRecovered,
      },
    ].slice(-20),
  };

  remember(state, item.memoryText, now);
  state.updatedAt = now.toISOString();
  const maxUntil = stillSick.length ? Math.max(...stillSick.map((c) => Date.parse(c.until))) : 0;
  const hoursLeftAfter = maxUntil > nowMs ? Math.max(1, Math.ceil((maxUntil - nowMs) / 3_600_000)) : 0;
  return {
    ok: true,
    item,
    recoveredNow: allRecovered,
    hoursLeftAfter,
    vitals: state.vitals,
  };
}

export interface SwitchJobResult {
  ok: boolean;
  reason?: string;
  jobName?: string;
  jobId?: string;
  dailyPay?: number;
  quote?: ReturnType<typeof quoteJobPay>;
}

/**
 * 随时切换常做职业：完整执行真实证照/装备/保养/城市门禁，不受「今日已出过工」或「精力不足」限制。
 */
export function applySwitchJob(
  state: LifeState,
  what: string,
  now: Date,
  phase: 'home' | 'staying' | 'traveling' = 'home',
  currentCity = '兰州',
  extraJobs?: readonly JobDef[],
  preview?: { townBuffs?: Record<string, unknown>; streetFactor?: number },
): SwitchJobResult {
  const told = String(what || '').trim();
  if (!told) return { ok: false, reason: '请传入要切换的岗位名称或 id（不知道可接哪些先用 action="list" 查看）。' };
  const def = findJob(told, mergeJobList(extraJobs));
  if (!def) {
    return { ok: false, reason: `没找到「${told}」这个正式工种（零工无需切换，明天直接干即可）；请先调用 \`life_work(action="list")\` 查看可切换岗位。` };
  }
  const gate = jobGate(state, def, phase, currentCity);
  if (gate) return { ok: false, reason: gate };
  const domainExp = def.domain ? (state.skills[def.domain] ?? 0) : 0;
  const quote = quoteJobPay(def, domainExp, state.gear ?? [], preview?.townBuffs, phase === 'home' ? preview?.streetFactor : 1);
  // 常做职业仍存原参考价，换岗只预览当前条件，不提前锁定下次开工的倍率。
  const dailyPay = quote.skilled + quote.ownedGearBonus;
  state.job.id = def.id;
  state.job.what = def.name;
  state.job.daily = dailyPay;
  state.updatedAt = now.toISOString();
  remember(state, `把常做职业切换成了「${def.name}」。`, now);
  return { ok: true, jobName: def.name, jobId: def.id, dailyPay, quote };
}

export const PAID_LEAVE_MONTHLY_LIMIT = 8;
export const PAID_LEAVE_BASELINE_MAX_DAYS = 30;
export const PAID_LEAVE_MOOD_HOURS = 6;
/** 普通带薪休假正面情绪增幅封顶（遵循单次正面情绪 <= +10 规范）。 */
export const PAID_LEAVE_NORMAL_COZY_GAIN = 6;

export interface PaidLeaveMonthStats {
  monthKey: string;
  daysThisMonth: string[];
  used: number;
  remaining: number;
  limit: number;
}

export interface PaidLeaveBaselineStatus {
  valid: boolean;
  expired: boolean;
  baseline: LastCompletedWork | null;
  ageDays: number | null;
}

export interface PaidLeaveAcademyAdapter {
  enabled: boolean;
  tierCap: number;
  boostUsed: number;
  eligibleMajor: string | null;
  eligibleMajorLabel?: string;
  fallbackPay: number;
  rejectReason?: string;
  /** 传入不达标专业或增益额满而降级为普通带薪假时，向模型说明未触发学院增益的具体原因。 */
  downgradeNote?: string;
  applyBoost: (today: string, monthKey: string, nowMs: number) => void;
}

export interface PaidLeaveResult {
  ok: boolean;
  reason?: string;
  pay: number;
  todayKey: string;
  monthKey: string;
  usedThisMonth: number;
  remainingThisMonth: number;
  academyBoostApplied: boolean;
  academyMajor?: string;
  academyMajorLabel?: string;
  academyBoostUsed?: number;
  academyBoostCap?: number;
  extendedCycleKeys: string[];
  baselineUsed: LastCompletedWork | null;
  usedAcademyFallbackOnly: boolean;
  purpose: 'paid_leave' | 'career_leave';
  note: string;
  text: string;
}

export interface PaidLeaveView {
  monthKey: string;
  todayKey: string;
  limit: number;
  used: number;
  remaining: number;
  daysThisMonth: string[];
  isLeaveToday: boolean;
  isWeekend: boolean;
  referencePay: number | null;
  baselineValid: boolean;
  baselineExpired: boolean;
  baselineJobName: string;
  baselineDayKey: string;
  dlcAcademyEnabled: boolean;
  academyBoostCap: number;
  academyBoostUsed: number;
  academyEligible: boolean;
}

/** 判定某自然日是否属于带薪休假日（同时核查统一 paidLeave.days 与三期学院 leaveDays）。 */
export function isPaidLeaveDay(state: LifeState, dayKey: string): boolean {
  if (!isValidDayKey(dayKey)) return false;
  if (state.job?.paidLeave?.days?.includes(dayKey)) return true;
  if (state.dlcCareer?.leave?.leaveDays?.includes(dayKey)) return true;
  return false;
}

/** 按自然日 YYYY-MM-DD 判定是否周六或周日。 */
export function isWeekendDayKey(dayKey: string): boolean {
  if (!isValidDayKey(dayKey)) return false;
  const dow = new Date(`${dayKey}T12:00:00Z`).getUTCDay();
  return dow === 0 || dow === 6;
}

/** 写入最近完整完班基准：纯外地低薪短活不覆盖 30 天内有效高薪常驻基准。 */
export function recordCompletedWorkBaseline(
  state: LifeState,
  entry: LastCompletedWork,
  opts?: { isPureDestinationGig?: boolean },
): boolean {
  if (!isValidDayKey(entry.dayKey) || !entry.jobName.trim()) return false;
  const standardNetPay = Math.max(0, Math.round(Number(entry.standardNetPay) || 0));
  if (opts?.isPureDestinationGig) {
    const prev = state.job.lastCompletedWork;
    if (prev && isValidDayKey(prev.dayKey) && prev.standardNetPay > standardNetPay) {
      const age = diffCalendarDaysSigned(prev.dayKey, entry.dayKey);
      if (age >= -1 && age <= PAID_LEAVE_BASELINE_MAX_DAYS) {
        return false;
      }
    }
  }
  state.job.lastCompletedWork = {
    dayKey: entry.dayKey,
    source: entry.source,
    jobId: entry.jobId,
    jobName: entry.jobName.trim().slice(0, 60),
    standardNetPay,
    ...(entry.place ? { place: entry.place } : {}),
  };
  return true;
}

/** 统计当前自然月带薪假已用/剩余天数（与三期学院当月记录取并集与较大值，共享 8 天硬顶）。 */
export function getPaidLeaveMonthStats(state: LifeState, todayKey: string): PaidLeaveMonthStats {
  const monthKey = isValidDayKey(todayKey) ? todayKey.slice(0, 7) : localDateKey(new Date()).slice(0, 7);
  const allDays = new Set<string>();
  for (const d of state.job?.paidLeave?.days ?? []) {
    if (isValidDayKey(d) && d.slice(0, 7) === monthKey) allDays.add(d);
  }
  for (const d of state.dlcCareer?.leave?.leaveDays ?? []) {
    if (isValidDayKey(d) && d.slice(0, 7) === monthKey) allDays.add(d);
  }
  const daysThisMonth = Array.from(allDays).sort();
  const legacyCount = state.dlcCareer?.leave?.monthKey === monthKey
    ? Math.max(0, Math.round(Number(state.dlcCareer.leave.usedTotal) || 0))
    : 0;
  const used = Math.min(PAID_LEAVE_MONTHLY_LIMIT, Math.max(daysThisMonth.length, legacyCount));
  const remaining = Math.max(0, PAID_LEAVE_MONTHLY_LIMIT - used);
  return { monthKey, daysThisMonth, used, remaining, limit: PAID_LEAVE_MONTHLY_LIMIT };
}

/** 评估最近完整完班基准在 todayKey 是否在 30 个自然日有效窗口内。 */
export function getPaidLeaveBaselineStatus(state: LifeState, todayKey: string): PaidLeaveBaselineStatus {
  const base = state.job?.lastCompletedWork ?? null;
  if (!base || !isValidDayKey(base.dayKey) || !(base.standardNetPay > 0)) {
    return { valid: false, expired: false, baseline: base, ageDays: null };
  }
  const ageDays = diffCalendarDaysSigned(base.dayKey, todayKey);
  if (ageDays > PAID_LEAVE_BASELINE_MAX_DAYS) {
    return { valid: false, expired: true, baseline: base, ageDays };
  }
  return { valid: true, expired: false, baseline: base, ageDays };
}

/** 带薪休假当日幂等顺延所有未过期周期奖励截止日 +1 天（shiftsDone 不递增）。 */
export function extendActiveJobCyclesOnPaidLeave(state: LifeState, todayKey: string): string[] {
  if (!isValidDayKey(todayKey) || !state.jobCycleProgress) return [];
  const extended: string[] = [];
  for (const [gKey, rawEntry] of Object.entries(state.jobCycleProgress)) {
    if (!rawEntry || typeof rawEntry !== 'object') continue;
    const spec = jobCycleSpecByGroupKey(gKey)?.spec ?? null;
    const resolved = resolveJobCycleEntry(gKey, rawEntry, spec);
    if (resolved.expiresDay >= todayKey && resolved.lastExtendedOnDay !== todayKey) {
      const nextExpiresDay = addCalendarDays(resolved.expiresDay, 1);
      state.jobCycleProgress[gKey] = {
        ...resolved,
        expiresDay: nextExpiresDay,
        expiresAtMs: localDayEndExclusiveMs(nextExpiresDay),
        lastExtendedOnDay: todayKey,
      };
      extended.push(gKey);
    }
  }
  return extended;
}

/** 统一月度 8 天带薪休假原子结算入口（基础版与三期职业学院共享同一池）。 */
export function applyPaidLeave(
  state: LifeState,
  now: Date,
  opts?: {
    dayKey?: string;
    phase?: 'home' | 'staying' | 'traveling';
    wakeHm?: string;
    academy?: PaidLeaveAcademyAdapter;
    fromCareerTool?: boolean;
  },
): PaidLeaveResult {
  const today = opts?.dayKey && isValidDayKey(opts.dayKey)
    ? opts.dayKey
    : dateKeyForInstantInZone(now, state.lastKnownTimezone || state.homeTimezone || undefined);
  const monthKey = today.slice(0, 7);
  const stats = getPaidLeaveMonthStats(state, today);
  const reject = (reason: string): PaidLeaveResult => ({
    ok: false,
    reason,
    pay: 0,
    todayKey: today,
    monthKey,
    usedThisMonth: stats.used,
    remainingThisMonth: stats.remaining,
    academyBoostApplied: false,
    extendedCycleKeys: [],
    baselineUsed: state.job.lastCompletedWork ?? null,
    usedAcademyFallbackOnly: false,
    purpose: 'paid_leave',
    note: '',
    text: reason,
  });

  if (isAsleep(state, now)) {
    return reject(busyRefusal(state, now, '请带薪假', opts?.wakeHm ? { wakeHm: opts.wakeHm } : undefined));
  }
  if (isBusy(state, now) || Boolean(state.dlcCareer?.activeShift)) {
    return reject(busyRefusal(state, now, '请带薪假', opts?.wakeHm ? { wakeHm: opts.wakeHm } : undefined));
  }
  const sickR = sickRefusal(state, now, '请带薪假', (opts?.phase ?? 'home') !== 'home');
  if (sickR) {
    return reject(`${sickR}生病静养期间请安心养病，不消耗本月带薪假额度。`);
  }
  if (isPaidLeaveDay(state, today)) {
    return reject('今天已经是带薪休假日了，不能重复请假。');
  }
  const partDoneToday = Boolean(
    state.dlcCareer?.partTime
    && state.dlcCareer.partTime.dateKey === today
    && (state.dlcCareer.partTime.completedIds.length > 0 || Boolean(state.dlcCareer.partTime.activeOffer)),
  );
  if (state.job.lastAt === today || partDoneToday) {
    return reject('今天已经出过正式班或做过兼职，不能再请带薪休假。');
  }
  if (stats.used >= PAID_LEAVE_MONTHLY_LIMIT) {
    return reject(`本月 ${PAID_LEAVE_MONTHLY_LIMIT} 天带薪假已全部用完（${stats.used}/${PAID_LEAVE_MONTHLY_LIMIT}），下个自然月重置不结转。`);
  }

  const baseStatus = getPaidLeaveBaselineStatus(state, today);
  const academy = opts?.academy;
  const academyCanBoost = Boolean(
    academy?.enabled
    && academy.tierCap > 0
    && academy.boostUsed < academy.tierCap
    && academy.eligibleMajor,
  );

  if (!baseStatus.valid && !academyCanBoost) {
    if (opts?.fromCareerTool && academy?.enabled && academy.rejectReason) {
      return reject(academy.rejectReason);
    }
    if (baseStatus.expired && baseStatus.baseline) {
      return reject(`最近一次完整完班（「${baseStatus.baseline.jobName}」，${baseStatus.baseline.dayKey}）已超过 ${PAID_LEAVE_BASELINE_MAX_DAYS} 天，需先在近 ${PAID_LEAVE_BASELINE_MAX_DAYS} 天内完整上过 1 班正式出工才能核定带薪假薪。`);
    }
    return reject(`还没有近 ${PAID_LEAVE_BASELINE_MAX_DAYS} 天内的完整完班记录，需先完整上过 1 班正式出工才能核定带薪假薪。`);
  }

  const usedAcademyFallbackOnly = !baseStatus.valid && academyCanBoost;
  const pay = academyCanBoost
    ? (baseStatus.valid ? Math.max(baseStatus.baseline!.standardNetPay, academy!.fallbackPay) : academy!.fallbackPay)
    : baseStatus.baseline!.standardNetPay;

  // 原子写入：当日锁、8 天统一池、发薪至 ownCash、情绪/学院增益、周期奖截止日顺延 +1 天
  state.job.lastAt = today;
  const prevPl = state.job.paidLeave;
  const prevDays = prevPl?.days ?? [];
  const mergedDays = Array.from(new Set([...prevDays, ...(state.dlcCareer?.leave?.leaveDays ?? []), today]))
    .filter(isValidDayKey)
    .sort()
    .slice(-40);
  const prevBoostUsed = Math.max(
    prevPl?.monthKey === monthKey ? prevPl.academyBoostUsed : 0,
    state.dlcCareer?.leave?.monthKey === monthKey ? Math.max(0, Math.round(Number(state.dlcCareer.leave.usedTotal) || 0)) : 0,
  );
  const nextBoostUsed = academyCanBoost ? prevBoostUsed + 1 : prevBoostUsed;
  state.job.paidLeave = {
    monthKey,
    days: mergedDays,
    academyBoostUsed: nextBoostUsed,
    ...(academyCanBoost ? { lastBoostedDay: today } : (prevPl?.lastBoostedDay ? { lastBoostedDay: prevPl.lastBoostedDay } : {})),
  };

  creditWallet(state, pay, 'own', { countAsEarned: true });

  const nowMs = now.getTime();
  if (academyCanBoost && academy) {
    academy.applyBoost(today, monthKey, nowMs);
  } else {
    state.moodlets = state.moodlets.filter((m) => m.id !== `m-paid-leave-${today}`);
    state.moodlets.push({
      id: `m-paid-leave-${today}`,
      source: 'paid_leave',
      text: '休了一天带薪假，能按自己步调做点想做的事',
      kind: 'good',
      expiresAt: new Date(nowMs + PAID_LEAVE_MOOD_HOURS * 3_600_000).toISOString(),
    });
    state.moodFacets = applyMoodFacetDelta(state.moodFacets ?? defaultMoodFacets(), {
      cozy: PAID_LEAVE_NORMAL_COZY_GAIN,
    });
    if (typeof state.mood === 'number') {
      state.mood = computeTotalMood(state.moodFacets, computeMoodBaselineOpts(state, (opts?.phase ?? 'home') === 'home'));
    }
  }

  const extendedCycleKeys = extendActiveJobCyclesOnPaidLeave(state, today);
  const nextUsed = Math.min(PAID_LEAVE_MONTHLY_LIMIT, stats.used + 1);
  const nextRemaining = Math.max(0, PAID_LEAVE_MONTHLY_LIMIT - nextUsed);
  const purpose: 'paid_leave' | 'career_leave' = (opts?.fromCareerTool && usedAcademyFallbackOnly) ? 'career_leave' : 'paid_leave';
  const note = usedAcademyFallbackOnly && academy?.eligibleMajorLabel
    ? `带薪休整：${academy.eligibleMajorLabel}`
    : baseStatus.valid && baseStatus.baseline
      ? `带薪休假（按「${baseStatus.baseline.jobName}」标准净日薪核算）`
      : '带薪休假';

  const cycleHint = extendedCycleKeys.length > 0 ? '活跃周期奖励截止日已自动顺延 1 天（不断档）。' : '';
  const boostHint = academyCanBoost && academy?.eligibleMajorLabel
    ? `同时触发「${academy.eligibleMajorLabel}」学院休整增益（疲劳 −25、精力 +20、6 小时好心情，本月学院增益 ${nextBoostUsed}/${academy.tierCap} 次）。`
    : (academy?.downgradeNote
      ? `未触发学院休整增益（${academy.downgradeNote}），已按普通带薪假结算并添 6 小时轻松好心情。`
      : '已添 6 小时轻松好心情。');
  const baseHint = baseStatus.valid && baseStatus.baseline
    ? `按近 30 天最近完班「${baseStatus.baseline.jobName}」（${baseStatus.baseline.dayKey}）标准净日薪核算`
    : '按职业学院保底定额核算';
  const text = `请了 1 天带薪休假（本月已休 ${nextUsed}/${PAID_LEAVE_MONTHLY_LIMIT} 天，余 ${nextRemaining} 天）：${baseHint}，发薪 ¥${pay} 已计入自有资金，不直发鲸。${boostHint}${cycleHint}今天不可再出工或兼职，余下时间可以自由安排去做别的。`;

  remember(state, `请了 1 天带薪假，领到 ¥${pay}（自有资金），今天不用出工。`, now);
  state.updatedAt = now.toISOString();

  return {
    ok: true,
    pay,
    todayKey: today,
    monthKey,
    usedThisMonth: nextUsed,
    remainingThisMonth: nextRemaining,
    academyBoostApplied: academyCanBoost,
    ...(academyCanBoost && academy?.eligibleMajor ? { academyMajor: academy.eligibleMajor, academyMajorLabel: academy.eligibleMajorLabel } : {}),
    ...(academy?.enabled ? { academyBoostUsed: nextBoostUsed, academyBoostCap: academy.tierCap } : {}),
    extendedCycleKeys,
    baselineUsed: baseStatus.valid ? baseStatus.baseline : null,
    usedAcademyFallbackOnly,
    purpose,
    note,
    text,
  };
}

/**
 * 这道活她够不够格。返回**拒绝时该说的话**，`null` = 能去。
 *
 * ## 为什么门槛要能兑现
 *
 * 2026-11-15 Mr.Q：「包括职业的执业资格，经验要求越多的工资越高。」
 * 工资按门槛分档之后，门槛本身必须是真的 —— 否则她第一天就能说自己有护工证，
 * 那张表就白做了。
 *
 * 三种门槛都落在**世界能查的地方**：`job.certs`（考过就是考过）、
 * `job.days`（出过几天工，代码一直在记）。不靠她自述。
 *
 * 拒绝的话要把「差什么、怎么补」说出来 —— 只说「你不行」，
 * 她下一步还是不知道往哪走（跟卷二那条「钱不够要说替代方案」同一个道理）。
 */
export function jobGate(
  state: LifeState,
  def: JobDef,
  phase: 'home' | 'staying' | 'traveling' = 'home',
  currentCity = '兰州',
): string | null {
  if (!jobAllowedAt(def, phase, currentCity)) {
    if (phase === 'traveling') {
      return `还在路上呢，「${def.name}」没法在车上干。只有随身能接的活才行。`;
    }
    if (def.cities && def.cities.length > 0) {
      return `「${def.name}」仅限${def.cities.join('/')}本地接单，你眼下不在那座城。`;
    }
    /*
     * ## 剩下这两种要分开说（2026-11-29 读者来信）
     *
     * 来信原话：「life_status 显示在家（兰州），life_work 却说『你现在不在常驻家里』——
     * 两个模块对在不在家判断打架」。查下来**状态没有打架**，是这句文案说反了：
     *
     * 「发传单」是 `place: 'destination'`，也就是**外地的短活** —— 在家接不到是设计，
     * 但它被归进了「你不在家」那一类理由里。说反话比直接拒绝更贵：
     * 那位读者照着这句话去查存档、清 `lodging`、改城市 id、全文检索文案，全白费。
     *
     * 判据：**拒绝理由要指向「哪一条不满足」，不是「你不符合」这个笼统结论。**
     * 这种「几个条件共用一个出口」的写法，一旦条件语义不同，就会把 A 的原因安到 B 头上。
     */
    if (phase === 'home') {
      return `「${def.name}」是外地的短活 —— 得等出门到了别的城才接得到，家里这边没有这一档。`
        + '眼下在家能接哪些活，不填 what 调一次 `life_work` 就列出来了。';
    }
    return `「${def.name}」只能在家那头接，你眼下在外面 —— 回去再说。`;
  }
  if (state.conditions.some((c) => c.id === 'injury') && (def.tier === 'odd' || def.tier === 'skilled')) {
    return `身上还挂着扭伤，像「${def.name}」这种体力活暂时接不了，先歇一两天或干点轻省的。`;
  }
  if (def.cert) {
    const certCheck = checkCertRequirement(state.job.certs, def.cert, state.certExpiredPendingRenew);
    if (!certCheck.ok) {
      if (certCheck.missing) {
        const c = certOf(def.cert);
        const domKnow = c ? Number(state.knowledgeSystem?.allocated?.[c.domain] ?? 0) : 0;
        const quote = c ? certEffectiveQuote(c, domKnow) : null;
        return `「${def.name}」要${def.cert}，你手上没有。`
          + (quote
            ? `考一张 ${quote.price} 元${quote.scholarship ? `（学识充沛触发艺文奖学金五折，原价 ¥${quote.basePrice}）` : ''}，用 \`life_growth(kind="cert")\`。`
            : '');
      }
      return `你的「${certCheck.expiredCert}」在途期间已到期、目前处于待续期状态，先用 \`life_growth(kind="cert", action="renew")\` 线上续期才能接「${def.name}」。`;
    }
  }
  const sharedRentalSpec = def.equip ? sharedStudioRentalOf(def.equip, def.tier) : null;
  const ownsEquip = def.equip ? state.gear?.includes(def.equip) : false;
  const usingSharedRental = Boolean(sharedRentalSpec && !ownsEquip);
  if (def.equip && !ownsEquip && !usingSharedRental) {
    const eq = findEquip(def.equip);
    return `「${def.name}」需要自备${eq ? eq.name : def.equip}`
      + (eq ? `（${eq.price} 元），用 \`life_growth(kind="learn")\` 购置。` : '。');
  }
  const mKey = usingSharedRental ? null : jobMaintainKey(def.id, def.equip, state.gear);
  if (mKey && (state.equipPendingMaintain ?? []).includes(mKey)) {
    const rule = EQUIP_MAINTAIN[mKey];
    return `你的「${equipMaintainName(mKey)}」到了定期维护节点（保养费 ${rule?.cost ?? 0} 元），手头得先在 \`life_growth(kind="learn", action="maintain")\` 检修好才能接「${def.name}」。`;
  }
  if (def.days && state.job.days < def.days) {
    return `「${def.name}」要出过 ${def.days} 天工，你才 ${state.job.days} 天。先干几天不要证的活。`;
  }
  if (def.knowledgeReq) {
    for (const [kd, need] of Object.entries(def.knowledgeReq)) {
      if (!need || need <= 0) continue;
      const cur = Math.floor(Number(state.knowledgeSystem?.allocated?.[kd as KnowledgeDomain] ?? 0));
      if (cur < need) {
        return `「${def.name}」需要${KNOWLEDGE_DOMAIN_LABEL[kd as KnowledgeDomain] ?? kd}学识达到 ${need}（当前 ${cur}）。`;
      }
    }
  }
  return null;
}

/** 考证的结果。 */
export interface CertResult {
  ok: boolean;
  reason?: string;
  cert?: string;
  /** 花掉多少。**考砸了也照花** —— 报名费不退。 */
  paid: number;
  cash: number;
  /** 考过了没有。`ok` 是「去考了」，这个是「过了」。两件事分开。 */
  passed?: boolean;
  /** 这一次的通过概率（0–1），给回执用。 */
  chance?: number;
  /** 好坏心情对本次考证概率的加减标注（平静时省略）。 */
  moodNote?: string;
  /** 是否刚进入考场开始耗时考试。 */
  started?: boolean;
  /** 考试时长（分钟）。 */
  minutes?: number;
  /** 是否触发艺文奖学金五折优惠。 */
  scholarship?: boolean;
  /** 触发奖学金时的原报名费。 */
  originalPrice?: number;
  energyWarning?: string;
}

/**
 * 划掉一条「生活想头」。（2026-12-05，读者反馈：想头办到了想删，却没有入口，只能手改文件）
 *
 * 匹配规则：id 精确 → what 精确 → 双向包含。**匹配不到就一条都不动**，
 * 把现有清单原样回去让她自己挑 —— 静默删错一条，比删不掉更坏。
 *
 * 划掉也要留一句话（`remember`）：办成的事划掉不等于没发生过，
 * 否则她明天就完全不记得自己办到过。
 */
export function dropWant(state: LifeState, q: string, now: Date): { ok: boolean; text: string } {
  const want = String(q || '').trim();
  if (!want) return { ok: false, text: '要划掉哪一条？说个名字。' };
  const list = state.wants;
  const idx = list.findIndex((w) => w.id === want
    || w.what === want
    || w.what.includes(want)
    || want.includes(w.what));
  if (idx < 0) {
    const names = list.length ? list.map((w) => w.what).join('、') : '（空的）';
    return { ok: false, text: `没记着「${want}」这件事。现在的想头：${names}。` };
  }
  const [gone] = list.splice(idx, 1);
  remember(state, `想要${gone.what}这件事，从想头里划掉了。`, now);
  return { ok: true, text: `划掉了：${gone.what}。（还剩 ${list.length} 件）` };
}

/**
 * 在真实遇阻或心动时自然写入「她惦记的」（不伪造日常，不挤占她/用户自己记的条目）。
 */
function noteAutoWant(
  state: LifeState,
  item: { what: string; kind: Want['kind']; scale: Want['scale']; note: string },
  now: Date,
  matchKey?: string,
): void {
  const key = matchKey || item.what;
  const existing = state.wants.find(
    (w) => w.what === item.what || (key && w.what.includes(key)) || item.what.includes(w.what),
  );
  if (existing) {
    if (existing.id.startsWith('w-auto-')) {
      existing.what = item.what;
      existing.scale = item.scale;
      if (item.note) existing.note = item.note;
    }
    return;
  }
  if (state.wants.length >= 12) return;
  state.wants.push({
    id: `w-auto-${now.getTime().toString(36)}-${Math.random().toString(36).slice(2, 6)}`,
    what: item.what,
    scale: item.scale,
    kind: item.kind,
    since: now.toISOString(),
    note: item.note,
  });
}

function noteAutoPending(
  state: LifeState,
  item: { what: string; blocked: PendingBlock; cost: number },
  now: Date,
  matchKey?: string,
): void {
  const nowMs = now.getTime();
  state.pending = state.pending.filter((x) => Date.parse(x.expiresAt) > nowMs);
  const key = matchKey || item.what;
  const existing = state.pending.find(
    (x) => x.what === item.what || (key && x.what.includes(key)) || item.what.includes(x.what),
  );
  const expiresAt = new Date(nowMs + PENDING_TTL_DAYS * 86_400_000).toISOString();
  if (existing) {
    if (existing.id.startsWith('p-auto-')) {
      existing.what = item.what;
      existing.blocked = item.blocked;
      existing.cost = item.cost;
      existing.expiresAt = expiresAt;
    }
    return;
  }
  if (state.pending.length >= MAX_PENDING) return;
  state.pending.push({
    id: `p-auto-${nowMs.toString(36)}-${Math.random().toString(36).slice(2, 6)}`,
    what: item.what,
    blocked: item.blocked,
    cost: item.cost,
    since: now.toISOString(),
    expiresAt,
  });
}

function clearMatchingWantAndPending(state: LifeState, keywords: string[]): void {
  const kws = keywords.filter((k) => k && k.trim().length > 0);
  if (!kws.length) return;
  state.wants = state.wants.filter((w) => !w.id.startsWith('w-auto-') || !kws.some((k) => w.what.includes(k)));
  state.pending = state.pending.filter((p) => !p.id.startsWith('p-auto-') || !kws.some((k) => p.what.includes(k)));
}

/**
 * 这张证她现在考得过的概率（2026-11-17）。
 *
 * `0.15` 起步：见识为零也不是零 —— 有人就是蒙得过去，而 0 概率会让她
 * 「明知道考不过还非要去」变成一个纯亏的按钮。
 * `need` 那一档到 `0.9`，**封顶不封 1** —— 考试永远有一成失手，
 * 这样「读过书」是提高胜算，不是买通。
 * 第 3 参为心情修正（好心情 +0.08 / 坏心情 -0.08），不传时保持原始口径。
 */
export function certChance(knowledge: number, need: number, moodDelta = 0): number {
  const base = !(need > 0)
    ? 0.9
    : Math.max(0.15, Math.min(0.9, 0.15 + 0.75 * (knowledge / need)));
  if (!moodDelta) return base;
  return Math.max(0.1, Math.min(0.95, base + moodDelta));
}

/**
 * 去考一张证。
 */
export function applyCert(
  state: LifeState,
  name: string,
  now: Date,
  roll?: number,
  opts?: { passBonus?: number; phase?: 'home' | 'staying' | 'traveling'; wakeHm?: string },
): CertResult {
  if (isBusy(state, now)) {
    return {
      ok: false,
      reason: busyRefusal(state, now, '考证', opts?.wakeHm ? { wakeHm: opts.wakeHm } : undefined),
      paid: 0,
      cash: state.money.cash,
    };
  }
  const sickR = sickRefusal(state, now, '出门考证', Boolean(opts?.phase && opts.phase !== 'home'));
  if (sickR) {
    return { ok: false, reason: sickR, paid: 0, cash: state.money.cash };
  }
  const c = certOf(name);
  if (!c) {
    const list = CERTS.map((x) => `${x.name}（${x.price} 元，考 ${x.minutes} 分，${KNOWLEDGE_DOMAIN_LABEL[x.domain]}备考分需 ${x.need}）`).join('、');
    return { ok: false, reason: `没有这张证可考。能考的：${list}。`, paid: 0, cash: state.money.cash };
  }
  if (opts?.phase === 'staying' || opts?.phase === 'traveling') {
    return {
      ok: false,
      reason: `考取「${c.name}」必须回常驻主城线下参加考试，眼下在外头旅居/在途考不了（已持证到期可用 action="renew" 线上续期）。`,
      paid: 0,
      cash: state.money.cash,
    };
  }
  if (state.vitals.energy < 15) {
    return {
      ok: false,
      reason: `精力只剩 ${Math.round(state.vitals.energy)} 点，进不了考场。先歇会补点精力再考「${c.name}」。`,
      paid: 0,
      cash: state.money.cash,
    };
  }
  if (state.job.certs.includes(c.name)) {
    return { ok: false, reason: `你已经考过${c.name}了。`, paid: 0, cash: state.money.cash };
  }
  const day = localDateKey(now);
  if (state.certLast?.[c.name] === day) {
    return {
      ok: false,
      reason: `今天已经考过一次${c.name}了，没过的话明天再来。`,
      paid: 0,
      cash: state.money.cash,
    };
  }
  reconcileExternalCashMutation(state.money);
  const domKnow = Number(state.knowledgeSystem?.allocated?.[c.domain] ?? 0);
  const certQuote = certEffectiveQuote(c, domKnow);
  const fee = certQuote.price;
  if ((state.money.ownCash ?? 0) < fee) {
    noteAutoPending(state, { what: `考${c.name}`, blocked: 'money', cost: fee }, now, c.name);
    return {
      ok: false,
      reason: `${c.name}报考费 ${fee} 元${certQuote.scholarship ? `（学识充沛触发艺文奖学金五折，原价 ¥${certQuote.basePrice}）` : ''}（仅限自有资金 ownCash），当前自有资金只有 ${Math.round(state.money.ownCash ?? 0)} 元。`,
      paid: 0,
      cash: state.money.cash,
    };
  }

  const mood = moodSummary(state, now);
  const passBonus = Math.max(-0.3, Math.min(0.3, Number(opts?.passBonus) || 0));
  const prep = certPrepScore(state.knowledge, domKnow);
  const chance = certChance(prep, c.need, mood.certDelta + passBonus);
  const certPct = Math.round(Math.abs(mood.certDelta) * 100);
  const moodNote = mood.polarity === 'good' && certPct > 0
    ? `好心情加持（${mood.label}）+${certPct}%`
    : mood.polarity === 'bad' && certPct > 0
      ? `坏心情拖累（${mood.label}）-${certPct}%`
      : undefined;
  /* 先扣钱再进考场掷骰子 —— 报名费交完进考场耗时，到点由 advance() 出成绩。 */
  debitWallet(state, { amount: fee, scope: 'own_only' });
  state.certLast = { ...(state.certLast ?? {}), [c.name]: day };

  const dice = typeof roll === 'number' && Number.isFinite(roll) ? roll : Math.random();
  const passed = dice < chance;
  const mins = Math.max(15, c.minutes);
  const untilIso = new Date(now.getTime() + mins * 60_000).toISOString();
  state.activity = {
    kind: 'act',
    id: 'cert_exam',
    label: `考取${c.name}`,
    from: now.toISOString(),
    until: untilIso,
    minutes: mins,
    perMin: { energy: -20 / mins, food: -10 / mins, fun: -4 / mins },
    scene: `考证中心（${c.name}考场）`,
    certExam: {
      cert: c.name,
      price: fee,
      chance,
      passed,
      ...(moodNote ? { moodNote } : {}),
    },
  };
  stampActivityZone(state);
  const energyWarning = buildOverworkEnergyWarning(state, 20, now);
  state.updatedAt = now.toISOString();
  return {
    ok: true,
    started: true,
    minutes: mins,
    passed,
    chance,
    cert: c.name,
    paid: fee,
    cash: state.money.cash,
    ...(certQuote.scholarship ? { scholarship: true, originalPrice: certQuote.basePrice } : {}),
    ...(moodNote ? { moodNote } : {}),
    ...(energyWarning ? { energyWarning } : {}),
  };
}

/** 线上/居家续期满月证书（在途亦可直接办理，不要求必须回家）。 */
export function applyRenewCert(
  state: LifeState,
  name: string,
  now: Date,
  wakeHm?: string,
): CertResult {
  reconcileExternalCashMutation(state.money);
  if (isBusy(state, now)) {
    return { ok: false, reason: busyRefusal(state, now, '续期证书', wakeHm ? { wakeHm } : undefined), paid: 0, cash: state.money.cash };
  }
  const c = certOf(name);
  if (!c) {
    return { ok: false, reason: `未找到证书「${name}」。`, paid: 0, cash: state.money.cash };
  }
  if (!state.job.certs.includes(c.name)) {
    return { ok: false, reason: `你当前未持有「${c.name}」，请先考取该证书。`, paid: 0, cash: state.money.cash };
  }
  const pending = state.certExpiredPendingRenew?.[c.name];
  const verifiedIso = state.certVerifiedAt?.[c.name];
  const verifiedMs = verifiedIso ? Date.parse(verifiedIso) : NaN;
  const elapsedDays = Number.isFinite(verifiedMs) ? (now.getTime() - verifiedMs) / 86_400_000 : 0;
  if (!pending && elapsedDays < CERT_WARN_DAYS) {
    const daysLeft = Math.max(1, Math.ceil(CERT_AUDIT_DAYS - Math.max(0, elapsedDays)));
    return {
      ok: false,
      reason: `「${c.name}」距离下次月度复审还有约 ${daysLeft} 天（满 ${CERT_WARN_DAYS} 天临期或待续期时才可办理），暂无需提前续期，未扣费。`,
      paid: 0,
      cash: state.money.cash,
    };
  }
  const domKnow = Math.max(0, Math.round(Number(state.knowledgeSystem?.allocated?.[c.domain] ?? 0)));
  const curKnow = certPrepScore(state.knowledge, domKnow);
  if (curKnow < c.need) {
    const domLabel = KNOWLEDGE_DOMAIN_LABEL[c.domain];
    const gap = Math.round((c.need - curKnow) * 10) / 10;
    return {
      ok: false,
      reason: `续期「${c.name}」需要备考分达到 ${c.need}（当前${domLabel}学识 ${domKnow}×2 + 见识 ${Math.round(state.knowledge)} = ${curKnow}，还差 ${gap} 分）。请先读书或分配学识点数达标后再续期，本次未扣费、未延长有效期。`,
      paid: 0,
      cash: state.money.cash,
    };
  }
  const fee = pending?.fee ?? Math.min(60, Math.round(c.price * 0.1));
  if (fee > 0) {
    const deb = debitWallet(state, { amount: fee, scope: 'own_only' });
    if (!deb.ok) {
      return {
        ok: false,
        reason: `续期「${c.name}」需自有资金 ${fee} 元（当前自有资金 ${Math.round(state.money.ownCash ?? 0)} 元）。`,
        paid: 0,
        cash: state.money.cash,
      };
    }
  }
  state.certVerifiedAt = { ...(state.certVerifiedAt ?? {}), [c.name]: now.toISOString() };
  if (state.certWarnedCycle) delete state.certWarnedCycle[c.name];
  if (state.certExpiredPendingRenew) delete state.certExpiredPendingRenew[c.name];
  remember(state, `线上完成了「${c.name}」月度续期复核（实付 ${fee} 元），持证状态恢复正常。`, now);
  state.updatedAt = now.toISOString();
  return { ok: true, passed: true, cert: c.name, paid: fee, cash: state.money.cash };
}

/** 报名培训课或购置生活/跑单装备、轻载具的结果。 */
export interface LearnResult {
  ok: boolean;
  reason?: string;
  kind?: 'course' | 'equip';
  name?: string;
  domain?: SkillDomain;
  paid: number;
  cash: number;
  domainExp?: number;
  pending?: boolean;
  minutes?: number;
  until?: string;
  /** 换购私家车时旧车 15% 折价回流入自有资金（由 world 层补记收入账）。 */
  tradeIn?: { oldName: string; amount: number };
}

/**
 * 报培训班涨手艺经验，或购置家用设备/轻载具（§4.5 / §4.10 / §4.15）。
 */
export function applyLearn(
  state: LifeState,
  what: string,
  now: Date,
  opts?: { equipPriceMult?: number; trainExpMult?: number; studyKnowMult?: number; inTrip?: boolean; wakeHm?: string },
): LearnResult {
  if (isBusy(state, now)) {
    return { ok: false, reason: busyRefusal(state, now, '上课/添置家伙', opts?.wakeHm ? { wakeHm: opts.wakeHm } : undefined), paid: 0, cash: state.money.cash };
  }
  const sickR = sickRefusal(state, now, '出门上课/添置家伙', opts?.inTrip);
  if (sickR) {
    return { ok: false, reason: sickR, paid: 0, cash: state.money.cash };
  }
  reconcileExternalCashMutation(state.money);
  const q = String(what || '').trim();
  const equipMult = clampBuffMult(opts?.equipPriceMult, 0.5, 2.0);
  const eq = q ? findEquip(q) : null;
  if (eq) {
    if (state.gear.includes(eq.id)) {
      return { ok: false, reason: `「${eq.name}」你已经有了，不用重复买。`, paid: 0, cash: state.money.cash };
    }
    if (eq.cert && !state.job.certs.includes(eq.cert)) {
      return { ok: false, reason: `购置「${eq.name}」需要先持有${eq.cert}（用 life_growth(kind="cert") 考一张）。`, paid: 0, cash: state.money.cash };
    }
    const isCar = (CAR_EQUIP_IDS as readonly string[]).includes(eq.id);
    const oldCarId = isCar ? CAR_EQUIP_IDS.find((id) => id !== eq.id && state.gear.includes(id)) : undefined;
    if (oldCarId && CAR_EQUIP_IDS.indexOf(eq.id as typeof CAR_EQUIP_IDS[number]) < CAR_EQUIP_IDS.indexOf(oldCarId)) {
      return { ok: false, reason: `你已经有更高档的「${findEquip(oldCarId)?.name ?? oldCarId}」，不用倒买回「${eq.name}」。`, paid: 0, cash: state.money.cash };
    }
    const eqPrice = Math.max(1, Math.round(eq.price * equipMult));
    if ((state.money.ownCash ?? 0) < eqPrice) {
      noteAutoWant(
        state,
        { what: `买「${eq.name}」（¥${eqPrice}）`, kind: 'thing', scale: eqPrice >= 300 ? 'big' : 'small', note: '差钱没买成' },
        now,
        eq.name,
      );
      return { ok: false, reason: `「${eq.name}」要 ${eqPrice} 元（仅限自有资金 ownCash），当前自有资金只有 ${Math.round(state.money.ownCash ?? 0)} 元。`, paid: 0, cash: state.money.cash };
    }
    debitWallet(state, { amount: eqPrice, scope: 'own_only' });
    state.gear.push(eq.id);
    let tradeIn: LearnResult['tradeIn'];
    if (oldCarId) {
      const oldDef = findEquip(oldCarId);
      const amount = Math.round((oldDef?.price ?? 0) * 0.15);
      creditWallet(state, amount, 'own');
      state.gear = state.gear.filter((id) => id !== oldCarId);
      if (state.equipUsage) delete state.equipUsage[oldCarId];
      state.equipPendingMaintain = (state.equipPendingMaintain ?? []).filter((x) => x !== oldCarId);
      tradeIn = { oldName: oldDef?.name ?? oldCarId, amount };
    }
    clearMatchingWantAndPending(state, [eq.name]);
    remember(state, `添置了「${eq.name}」，花了 ${eqPrice} 元${tradeIn ? `，旧车「${tradeIn.oldName}」按 15% 折价回收 ${tradeIn.amount} 元入自有资金` : ''}。`, now);
    state.updatedAt = now.toISOString();
    return { ok: true, kind: 'equip', name: eq.name, paid: eqPrice, cash: state.money.cash, ...(tradeIn ? { tradeIn } : {}) };
  }

  const course = q ? findCourse(q) : null;
  if (course) {
    if (state.vitals.energy < course.energyCost) {
      return {
        ok: false,
        reason: `精力只剩 ${Math.round(state.vitals.energy)}，去上「${course.name}」撑不住，先歇会儿。`,
        paid: 0,
        cash: state.money.cash,
      };
    }
    if ((state.money.ownCash ?? 0) < course.price) {
      noteAutoWant(
        state,
        { what: `上「${course.name}」（¥${course.price}）`, kind: 'thing', scale: course.price >= 200 ? 'big' : 'small', note: '差学费没报成' },
        now,
        course.name,
      );
      return {
        ok: false,
        reason: `「${course.name}」学费 ${course.price} 元（仅限自有资金 ownCash），当前自有资金只有 ${Math.round(state.money.ownCash ?? 0)} 元。`,
        paid: 0,
        cash: state.money.cash,
      };
    }
    debitWallet(state, { amount: course.price, scope: 'own_only' });
    const studyMult = clampBuffMult(opts?.studyKnowMult, 0.5, 2.5);
    const trainMult = clampBuffMult(opts?.trainExpMult, 0.5, 2.5);
    const mins = 60;
    const untilIso = new Date(now.getTime() + mins * 60_000).toISOString();
    state.activity = {
      kind: 'act',
      id: 'train_course',
      label: `上课：${course.name}`,
      from: now.toISOString(),
      until: untilIso,
      minutes: mins,
      perMin: { energy: -course.energyCost / mins, food: -6 / mins },
      scene: `市民夜校（${course.name}）`,
      trainCourse: {
        courseId: course.id,
        name: course.name,
        domain: course.domain,
        price: course.price,
        expGain: course.expGain,
        knowGain: course.knowGain,
        studyMult,
        trainMult,
      },
    };
    stampActivityZone(state);
    state.updatedAt = now.toISOString();
    return {
      ok: true,
      pending: true,
      minutes: mins,
      until: untilIso,
      kind: 'course',
      name: course.name,
      domain: course.domain,
      paid: course.price,
      cash: state.money.cash,
      domainExp: Math.round(state.skills[course.domain] ?? 0),
    };
  }

  const coursesText = TRAIN_COURSES.map((c) => `${c.name}（${SKILL_DOMAIN_LABEL[c.domain]}/${c.price}元）`).join('、');
  const equipsText = EQUIP_CATALOG.filter((e) => !state.gear.includes(e.id)).map((e) => `${e.name}（${e.price}元）`).join('、');
  return {
    ok: false,
    reason: `没找到「${q || '（未填）'}」。可报培训：${coursesText}。${equipsText ? `可买装备/轻载具：${equipsText}。` : '清单里的装备你都已经齐了。'}`,
    paid: 0,
    cash: state.money.cash,
  };
}

export interface MaintainEquipResult {
  ok: boolean;
  reason?: string;
  repaired: { key: string; name: string; cost: number }[];
  paid: number;
  cash: number;
}

/** 检修或定期保养已购置装备与载具，清零使用计数并解除待保养锁定。 */
export function applyMaintainEquip(
  state: LifeState,
  target: string,
  now: Date,
  inTrip?: boolean,
  wakeHm?: string,
): MaintainEquipResult {
  if (isBusy(state, now)) return { ok: false, reason: busyRefusal(state, now, '检修装备', wakeHm ? { wakeHm } : undefined), repaired: [], paid: 0, cash: state.money.cash };
  const sickR = sickRefusal(state, now, '出门检修装备', inTrip);
  if (sickR) return { ok: false, reason: sickR, repaired: [], paid: 0, cash: state.money.cash };

  const q = String(target || '').trim();
  const pending = [...(state.equipPendingMaintain ?? [])];
  const resolveKey = (raw: string): string | null => {
    const eq = findEquip(raw);
    if (eq && EQUIP_MAINTAIN[eq.id]) return eq.id;
    const lower = raw.toLowerCase();
    for (const k of Object.keys(EQUIP_MAINTAIN)) {
      const name = equipMaintainName(k);
      if (k.toLowerCase() === lower || name === raw || name.includes(raw) || raw.includes(name)) return k;
    }
    return null;
  };
  const isOwned = (k: string): boolean => (
    k === 'vehicle_car'
      ? (pending.includes(k) || (state.equipUsage?.[k] ?? 0) > 0 || state.job.certs.includes('驾照'))
      : state.gear.includes(k)
  );

  let keys: string[] = [];
  if (!q || q === 'all') {
    keys = pending.filter((k) => Boolean(EQUIP_MAINTAIN[k]));
    if (!keys.length) {
      return {
        ok: false,
        reason: '眼下没有到保养周期的待检修装备或载具。',
        repaired: [],
        paid: 0,
        cash: state.money.cash,
      };
    }
  } else {
    const k = resolveKey(q);
    if (!k) {
      return {
        ok: false,
        reason: `没找到「${q}」对应的装备保养项（支持：${Object.keys(EQUIP_MAINTAIN).map((id) => equipMaintainName(id)).join('、')}）。`,
        repaired: [],
        paid: 0,
        cash: state.money.cash,
      };
    }
    if (!isOwned(k)) {
      return {
        ok: false,
        reason: `你手上还没有「${equipMaintainName(k)}」，不用保养。`,
        repaired: [],
        paid: 0,
        cash: state.money.cash,
      };
    }
    keys = [k];
  }

  reconcileExternalCashMutation(state.money);
  const repaired: { key: string; name: string; cost: number }[] = [];
  let paid = 0;
  for (const k of keys) {
    const rule = EQUIP_MAINTAIN[k];
    if (!rule) continue;
    const mName = equipMaintainName(k);
    if ((state.money.ownCash ?? 0) < rule.cost) {
      if (repaired.length === 0) {
        return {
          ok: false,
          reason: `保养「${mName}」需要 ${rule.cost} 元（仅限自有资金 ownCash），当前自有资金只有 ${Math.round(state.money.ownCash ?? 0)} 元。`,
          repaired: [],
          paid: 0,
          cash: state.money.cash,
        };
      }
      break;
    }
    debitWallet(state, { amount: rule.cost, scope: 'own_only' });
    paid += rule.cost;
    state.equipUsage = state.equipUsage ?? {};
    state.equipUsage[k] = 0;
    state.equipPendingMaintain = (state.equipPendingMaintain ?? []).filter((x) => x !== k);
    repaired.push({ key: k, name: mName, cost: rule.cost });
  }

  const summary = repaired.map((x) => `${x.name}(${x.cost}元)`).join('、');
  remember(state, `给「${summary}」做了检修保养，合计花了 ${paid} 元，又能顺手出工了。`, now);
  state.updatedAt = now.toISOString();
  return { ok: true, repaired, paid, cash: state.money.cash };
}

export interface BuySpecialtyResult {
  ok: boolean;
  reason?: string;
  spec?: SpecialtyDef;
  chargesAdded?: number;
  intoPantry?: boolean;
  knowGained?: number;
  paid: number;
  cash: number;
  /** 单 22：动用了零花时强制 nonResellable: true。 */
  nonResellable?: boolean;
  account?: 'own' | 'allowance' | 'mixed';
}

/** 购买所在城市（兰州/北京）特色伴手礼或风物特产。 */
export function applyBuySpecialty(
  state: LifeState,
  what: string,
  currentCity: string,
  now: Date,
  extraSpecialties?: readonly SpecialtyDef[],
  inTripOrOpts?: boolean | { inTrip?: boolean; tripId?: string; wakeHm?: string; forceOwnOnly?: boolean },
): BuySpecialtyResult {
  const inTrip = typeof inTripOrOpts === 'boolean' ? inTripOrOpts : Boolean(inTripOrOpts?.inTrip);
  const tripIdRaw = typeof inTripOrOpts === 'object' && inTripOrOpts?.tripId ? String(inTripOrOpts.tripId).trim() : '';
  const wakeHm = typeof inTripOrOpts === 'object' ? inTripOrOpts?.wakeHm : undefined;
  const forceOwnOnly = typeof inTripOrOpts === 'object' && Boolean(inTripOrOpts?.forceOwnOnly);
  if (isBusy(state, now, { allowDutyBreak: true })) return { ok: false, reason: busyRefusal(state, now, '买城里特产', wakeHm ? { wakeHm } : undefined), paid: 0, cash: state.money.cash };
  const sickR = sickRefusal(state, now, '出门买特产', inTrip);
  if (sickR) return { ok: false, reason: sickR, paid: 0, cash: state.money.cash };

  const normCity = normalizeCityName(currentCity);
  const q = String(what || '').trim();
  if (!q) {
    const list = specialtiesForCity(normCity, undefined, extraSpecialties).map((s) => `${s.name}(${s.price}元/${s.charges ?? 1}次)`).join('、');
    return { ok: false, reason: `${normCity}特产铺在售：${list}。`, paid: 0, cash: state.money.cash };
  }

  const spec = findSpecialty(q, normCity, extraSpecialties);
  if (!spec) {
    return {
      ok: false,
      reason: `${normCity}本地特产铺没找着「${q}」。今天在售：${specialtiesForCity(normCity, undefined, extraSpecialties).map((s) => s.name).join('、')}。`,
      paid: 0,
      cash: state.money.cash,
    };
  }
  if (spec.city !== '通用' && normalizeCityName(spec.city) !== normCity) {
    return {
      ok: false,
      reason: `「${spec.name}」是${spec.city}本地特产，你此刻在${normCity}直接买不到（可逛鱼市街看看跨城摊位）。`,
      paid: 0,
      cash: state.money.cash,
    };
  }
  reconcileExternalCashMutation(state.money);
  /*
   * 单 22：移除前置 ownCash 硬拦截，统一交 debitWallet 校验。
   * 旅途中单价 <=80 元的小额手信走 travel_souvenir_small（先扣 allowanceCash，
   * 动用零花强制 nonResellable: true）；在家购买维持原 own_only（零花不可买特产）。
   */
  const effectiveTripId = (inTrip && !forceOwnOnly) ? (tripIdRaw || 'default_trip') : undefined;
  const scope: 'travel_souvenir_small' | 'own_only' = (inTrip && !forceOwnOnly) ? 'travel_souvenir_small' : 'own_only';
  const deb = debitWallet(state, {
    amount: spec.price,
    scope,
    ...(effectiveTripId ? { tripId: effectiveTripId } : {}),
    unitPrice: spec.price,
  });
  if (!deb.ok) {
    const ownOnlyErr = deb.code === 'INSUFFICIENT_OWN_CASH' || (scope === 'own_only' && deb.code === 'INSUFFICIENT_TOTAL_CASH');
    return {
      ok: false,
      reason: ownOnlyErr
        ? `「${spec.name}」要 ${spec.price} 元（仅限自有资金 ownCash），当前自有资金只有 ${Math.round(state.money.ownCash ?? 0)} 元。`
        : `「${spec.name}」要 ${spec.price} 元，当前零花与自有资金合计还差 ${Math.round(deb.shortfall)} 元。`,
      paid: 0,
      cash: state.money.cash,
    };
  }
  const nonResellable = deb.nonResellable === true;

  const charges = Math.max(1, spec.charges ?? 1);
  state.specialtyCollected = state.specialtyCollected ?? [];
  const isFirst = !state.specialtyCollected.includes(spec.id);
  if (isFirst) state.specialtyCollected.push(spec.id);
  let knowGained = 0;
  if (isFirst && spec.knowFirst && spec.knowFirst > 0) {
    knowGained = spec.knowFirst;
    state.knowledge = Math.round(Math.min(KNOWLEDGE_MAX, state.knowledge + spec.knowFirst) * 100) / 100;
  }

  const stallCat = spec.stallCategory === 'craft' || spec.stallCategory === 'writing' || spec.stallCategory === 'photo'
    ? spec.stallCategory
    : undefined;
  let intoPantry = false;
  if ((spec.useMode === 'pantry' || spec.useMode === 'snack_or_pantry') && spec.pantryId) {
    intoPantry = true;
    state.pantry = addPantryItem(state.pantry, {
      itemId: spec.pantryId,
      name: spec.name,
      kind: spec.pantryKind ?? 'craft_mat',
      qty: charges,
      freshVeg: false,
      origin: 'market',
      unitCost: spec.price,
      acquiredAt: now.toISOString(),
      ...(nonResellable ? { nonResellable: true } : {}),
    });
  } else {
    state.specialties = state.specialties ?? [];
    const instanceId = `spec-${now.getTime().toString(36)}-${Math.random().toString(36).slice(2, 6)}`;
    state.specialties = addSpecialtyItem(state.specialties, {
      id: instanceId,
      catalogId: spec.id,
      name: spec.name,
      city: spec.city,
      category: spec.category,
      charges,
      ...(nonResellable ? { nonResellable: true } : {}),
      ...(effectiveTripId ? { tripId: effectiveTripId } : {}),
      ...(stallCat ? { stallCategory: stallCat } : {}),
    });
  }
  remember(
    state,
    `在${spec.city}买了特产「${spec.name}」（${spec.price} 元，${intoPantry ? '已收入储物篮' : `带 ${charges} 次可用`}${knowGained > 0 ? `，初识见识 +${knowGained}` : ''}）。`,
    now,
  );
  state.updatedAt = now.toISOString();
  return {
    ok: true,
    spec,
    chargesAdded: charges,
    intoPantry,
    ...(knowGained > 0 ? { knowGained } : {}),
    paid: spec.price,
    cash: state.money.cash,
    nonResellable,
    account: deb.account,
  };
}

/* ------------------------------------------------------------------ */
/* 单 22：居家旅行陈列角（槽位/原子移仓/互斥）                            */
/* ------------------------------------------------------------------ */

/** 已收集的不同 souvenir 目录 ID 去重集合（5/15 件扩槽与徽章统计均以此为准）。 */
export function collectedSouvenirCatalogIds(state: LifeState): Set<string> {
  const out = new Set<string>();
  /* 单 44：雅集奖杯（hobby-comp-* / tripId hobby-comp:）不属于旅途纪念品，一律隔离。 */
  const isHobbyComp = (id: unknown): boolean => /^(hc-|hobby-comp)/.test(String(id ?? ''));
  const isSouvenirCatalog = (id: string): boolean => {
    if (isHobbyComp(id)) return false;
    const def = CITY_SPECIALTIES.find((x) => x.id === id);
    return !def || def.category === 'souvenir';
  };
  for (const id of state.specialtyCollected ?? []) {
    if (id && isSouvenirCatalog(id)) out.add(id);
  }
  for (const b of state.specialties ?? []) {
    if (b.category !== 'souvenir' || isHobbyComp(b.id) || isHobbyComp(b.tripId) || isHobbyComp(b.catalogId)) continue;
    const cid = b.catalogId || resolveCatalogId(b);
    if (cid && !isHobbyComp(cid)) out.add(cid);
  }
  for (const e of state.homeDecor?.travelDisplaySlots ?? []) {
    if (e.category !== 'souvenir' || isHobbyComp(e.instanceId) || isHobbyComp(e.tripId) || isHobbyComp(e.catalogId)) continue;
    const cid = e.catalogId || resolveCatalogId(e);
    if (cid && !isHobbyComp(cid)) out.add(cid);
  }
  return out;
}

export function travelDisplaySlotInfo(state: LifeState): {
  unlocked: number; used: number; max: number; collected: number;
} {
  const collected = collectedSouvenirCatalogIds(state).size;
  return {
    unlocked: travelDisplaySlotsFor(collected),
    used: (state.homeDecor?.travelDisplaySlots ?? []).length,
    max: TRAVEL_DISPLAY_MAX_SLOTS,
    collected,
  };
}

export interface TravelDisplayOpResult {
  ok: boolean;
  reason?: string;
  entry?: TravelDisplayEntry;
  slots?: TravelDisplayEntry[];
  unlocked?: number;
}

/** 单 22：上架一件 souvenir 到旅行陈列角（按 instanceId 批扣 1 件，归 0 移除，原样保存各字段）。 */
export function applyPlaceTravelDisplay(state: LifeState, instanceId: string, now: Date = new Date()): TravelDisplayOpResult {
  state.homeDecor = normHomeDecor(state.homeDecor, state.gear ?? []);
  const slots = state.homeDecor.travelDisplaySlots ?? (state.homeDecor.travelDisplaySlots = []);
  const iid = String(instanceId || '').trim();
  if (specialtyConflicts(state.specialties ?? [], state.retiredSpecialtyIds).has(iid.toLowerCase())) {
    return { ok: false, reason: '旧实例号重复或与其他特产的目录号或全名冲突，未陈列。请刷新背包并选择当前唯一实例号。', slots: [...slots] };
  }
  const item = (state.specialties ?? []).find((x) => x.id === iid && !x.lockedInCabinet);
  if (!item) return { ok: false, reason: '背包里没找到这件纪念品（可能在荣誉展示柜、旅行陈列角或已摆摊锁定）。', slots: [...slots] };
  if (item.category !== 'souvenir') {
    return { ok: false, reason: `只允许 souvenir 纪念品上架旅行陈列角，「${item.name}」是 ${item.category}。`, slots: [...slots] };
  }
  if (/^(hc-|hobby-comp)/.test(item.id) || /^(hc-|hobby-comp)/.test(item.tripId ?? '') || /^(hc-|hobby-comp)/.test(item.catalogId ?? '')) {
    return { ok: false, reason: `「${item.name}」是雅集奖杯，只能放进客厅荣誉展示柜，不能上旅行陈列角。`, slots: [...slots] };
  }
  const catalogId = item.catalogId || resolveCatalogId(item);
  if (slots.some((e) => e.instanceId === item.id || e.catalogId === catalogId)) {
    return { ok: false, reason: '同一件/同一款纪念品已在旅行陈列角上，相同目录 ID 不可重复占位。', slots: [...slots] };
  }
  const honor = state.homeDecor.honorCabinet ?? [];
  /* 单 44：互斥按实例与同款（catalogId）判定；老档无 catalogId 时才按去前缀名称精确比对（不再用子串包含）。 */
  const inHonor = honor.some((h) => {
    if (h.archived) return false;
    const key = h.sourceId ?? h.id;
    if (key === item.id || h.id === item.id) return true;
    if (h.catalogId) return h.catalogId === catalogId;
    const title = String(h.title ?? '').replace(/^【[^】]*】/, '').trim();
    return title !== '' && title === item.name;
  });
  if (inHonor) {
    return { ok: false, reason: `「${item.name}」正在客厅荣誉展示柜里，与旅行陈列角互斥，请先收入仓库再上架。`, slots: [...slots] };
  }
  const unlocked = travelDisplaySlotsFor(collectedSouvenirCatalogIds(state).size);
  if (slots.length >= unlocked) {
    return { ok: false, reason: `旅行陈列角已满（${unlocked} 槽，收集更多不同纪念品可解锁至 ${TRAVEL_DISPLAY_MAX_SLOTS} 槽）。`, slots: [...slots] };
  }
  const catalogDef = CITY_SPECIALTIES.find((x) => x.id === catalogId);
  const stallCat = item.stallCategory === 'craft' || item.stallCategory === 'writing' || item.stallCategory === 'photo'
    ? item.stallCategory
    : (catalogDef?.category === 'souvenir' ? catalogDef.stallCategory : undefined);
  const entry: TravelDisplayEntry = {
    instanceId: item.id,
    catalogId,
    name: item.name,
    city: item.city || '兰州',
    category: item.category,
    charges: 1,
    ...(item.nonResellable ? { nonResellable: true } : {}),
    ...(item.tripId ? { tripId: item.tripId } : {}),
    ...(item.giftedPhotoId ? { giftedPhotoId: item.giftedPhotoId } : {}),
    ...(stallCat ? { stallCategory: stallCat } : {}),
  };
  item.charges -= 1;
  if (item.charges <= 0) {
    state.specialties = (state.specialties ?? []).filter((x) => x.id !== item.id);
  }
  slots.push(entry);
  state.homeDecor.travelDisplaySlots = slots;
  state.updatedAt = now.toISOString();
  return { ok: true, entry, slots: [...slots], unlocked };
}

/** 单 22：从旅行陈列角撤下一件，按原字段原 instanceId 调 addSpecialtyItem 还原（总数守恒、零花不洗白）。 */
export function applyRemoveTravelDisplay(state: LifeState, instanceId: string, now: Date = new Date()): TravelDisplayOpResult {
  state.homeDecor = normHomeDecor(state.homeDecor, state.gear ?? []);
  const slots = state.homeDecor.travelDisplaySlots ?? (state.homeDecor.travelDisplaySlots = []);
  const iid = String(instanceId || '').trim();
  const idx = slots.findIndex((e) => e.instanceId === iid || e.catalogId === iid);
  if (idx < 0) return { ok: false, reason: '旅行陈列角里没找到这件纪念品。', slots: [...slots] };
  const [entry] = slots.splice(idx, 1);
  state.specialties = state.specialties ?? [];
  state.specialties = addSpecialtyItem(state.specialties, {
    ...(state.retiredSpecialtyIds?.includes(entry.instanceId.toLowerCase()) ? {} : { id: entry.instanceId }),
    catalogId: entry.catalogId,
    name: entry.name,
    city: entry.city,
    category: entry.category as SpecialtyBagItem['category'],
    charges: Math.max(1, entry.charges || 1),
    ...(entry.nonResellable ? { nonResellable: true } : {}),
    ...(entry.tripId ? { tripId: entry.tripId } : {}),
    ...(entry.giftedPhotoId ? { giftedPhotoId: entry.giftedPhotoId } : {}),
    ...(entry.stallCategory ? { stallCategory: entry.stallCategory } : {}),
  });
  state.homeDecor.travelDisplaySlots = slots;
  state.updatedAt = now.toISOString();
  return { ok: true, entry, slots: [...slots], unlocked: travelDisplaySlotsFor(collectedSouvenirCatalogIds(state).size) };
}

/* ------------------------------------------------------------------ */
/* 单 44：荣誉展示柜（6 格）与街坊珍藏角（3 格）放置 / 撤下 / 替换          */
/* ------------------------------------------------------------------ */

export type CabinetArea = 'honor' | 'neighbor';

export interface CabinetOpResult {
  ok: boolean;
  reason?: string;
  errorCode?: string;
  message?: string;
  slotId?: string;
}

export interface CabinetCandidate {
  /** 传给工具/面板的入柜键：成品 id、cert:<courseId>、trophy:<unpackItemId> 或 souvenir:<id>。 */
  key: string;
  kind: HonorCabinetEntry['kind'];
  id: string;
  title: string;
  canPlace: boolean;
  /** 满柜时是否可直接选中替换某个展位。 */
  replaceable: boolean;
  /** 当前展柜已满，入柜必须指定 replace_id。 */
  needsReplace: boolean;
  blockedReason: string;
  tier: 1 | 2 | 3 | 4;
  tierLabel: string;
  gain: CabinetSlotGain;
}

const cabinetUid8 = (): string => Math.random().toString(36).slice(2, 10);
const cabinetAreaName = (area: CabinetArea): string => (area === 'honor' ? '荣誉展示柜' : '街坊珍藏角');
const cabinetCapOf = (area: CabinetArea): number => (area === 'honor' ? 6 : NEIGHBOR_COLLECTION_MAX_SLOTS);

export function uniqueSpecialtyId(list: readonly { id: string }[], base: string): string {
  let id = base;
  while (list.some((x) => x.id === id)) id = `${base}-ret-${cabinetUid8()}`;
  return id;
}

export function uniqueWorkOutputId(list: readonly { id: string }[], base: string): string {
  let id = base;
  while (list.some((x) => x.id === id)) id = `${base}-ret-${cabinetUid8()}`;
  return id;
}

function cabinetList(decor: HomeDecorState, area: CabinetArea): HonorCabinetEntry[] {
  if (area === 'honor') return decor.honorCabinet ?? (decor.honorCabinet = []);
  return decor.neighborCollection ?? (decor.neighborCollection = []);
}

function anyCabinetEntry(state: LifeState, pred: (e: HonorCabinetEntry) => boolean): boolean {
  const decor = state.homeDecor;
  if (!decor) return false;
  return [...(decor.honorCabinet ?? []), ...(decor.neighborCollection ?? [])].some((e) => !e.archived && pred(e));
}

function certEntryCourseId(e: HonorCabinetEntry): string | null {
  return courseIdOfCertificate(e.id, e.title) ?? courseIdOfCertificate(e.sourceId, e.title);
}

/** 仅接受真实雅集结算记录（competitions 或带获奖字段的 unpackedHistory / 正规奖杯队列条目），拒绝任意 bundleItemId。 */
function trophySourceOf(state: LifeState, unpackItemId: string): { title: string; score?: number; track?: string } | null {
  const id = String(unpackItemId ?? '').trim();
  if (!id.startsWith('hobby-comp:')) return null;
  const comp = state.dlcCompanion as unknown as Record<string, unknown> | undefined;
  const list = (key: string): Record<string, unknown>[] => (Array.isArray(comp?.[key]) ? comp![key] as Record<string, unknown>[] : []);
  const pick = (rec: Record<string, unknown>): { title: string; score?: number; track?: string } => {
    const scoreRaw = Number(rec.score);
    const track = typeof rec.track === 'string' && rec.track ? rec.track : (typeof rec.trophyTrack === 'string' ? rec.trophyTrack : undefined);
    const title = String(rec.trophyName ?? rec.name ?? '雅集奖杯');
    return {
      title,
      ...(Number.isFinite(scoreRaw) ? { score: scoreRaw } : {}),
      ...(track ? { track } : {}),
    };
  };
  const c = list('competitions').find((e) => e && e.unpackItemId === id);
  if (c) {
    const score = Number(c.score);
    if (Number.isFinite(score) || c.trophyName) return pick(c);
  }
  const h = list('unpackedHistory').find((e) => e && e.bundleItemId === id);
  if (h && (h.kind === 'trophy' || h.kind === 'souvenir')) {
    const hasAward = Number.isFinite(Number(h.score))
      || (typeof h.track === 'string' && h.track.length > 0)
      || (typeof h.awardGrade === 'string' && h.awardGrade.length > 0);
    const keyed = h.kind === 'trophy'
      || String(h.tripId ?? '').startsWith('hobby-comp:')
      || String(h.instanceId ?? '').startsWith('hc-')
      || /^souvenir:hc-/.test(String(h.physicalKey ?? ''));
    if (hasAward && keyed) return pick(h);
  }
  const q = list('unpackQueue').find((e) => e && e.bundleItemId === id);
  if (q && q.kind === 'souvenir'
    && String(q.tripId ?? '').startsWith('hobby-comp:')
    && String(q.catalogId ?? '').startsWith('hobby-comp-')) {
    const score = Number(q.score);
    const track = typeof q.track === 'string' && q.track;
    if (Number.isFinite(score) && track) return pick(q);
  }
  return null;
}

function placeWorkOutput(
  state: LifeState,
  area: CabinetArea,
  list: HonorCabinetEntry[],
  wo: WorkOutputItem,
  nowMs: number,
  customWorkbench?: readonly WorkbenchRecipeDef[],
): CabinetOpResult {
  const neighbor = isNeighborWork(wo);
  if (area === 'neighbor' && !neighbor) {
    return { ok: false, errorCode: 'NOT_NEIGHBOR', reason: '街坊珍藏角只收购自街坊的手作（精品/臻品），自家作品请放荣誉展示柜。' };
  }
  if (area === 'honor' && neighbor) {
    return { ok: false, errorCode: 'NEIGHBOR_ONLY', reason: '这是购自街坊的手作，只能摆进街坊珍藏角（3 格），不能放进荣誉展示柜。' };
  }
  const eff = resolveWorkOutputEffect(wo, customWorkbench);
  const blocked = workOutputCabinetError(wo.quality, eff.displayableInCabinet);
  if (blocked === 'NOT_DISPLAYABLE') {
    return { ok: false, errorCode: 'NOT_DISPLAYABLE', reason: `「${wo.name}」属于消耗/日常随身品，不适合放进${cabinetAreaName(area)}。` };
  }
  if (blocked === 'QUALITY_TOO_LOW') {
    return { ok: false, errorCode: 'QUALITY_TOO_LOW', reason: `只有【精品】或【臻品】品质才能摆进${cabinetAreaName(area)}（当前为【${wo.qualityLabel}】）。` };
  }
  const sourceId = wo.id;
  if (anyCabinetEntry(state, (e) => (e.sourceId ?? e.id) === sourceId)) {
    return { ok: false, errorCode: 'ALREADY_PLACED', reason: `「${wo.name}」已经摆在展示柜里了，不能重复占格。` };
  }
  let locked: WorkOutputItem;
  if (wo.count > 1) {
    wo.count -= 1;
    locked = {
      ...wo,
      id: uniqueWorkOutputId(state.workOutputs ?? [], `${wo.id}-cab-${cabinetUid8()}`),
      count: 1,
      lockedInCabinet: true,
      ...(area === 'neighbor' ? { nonResellable: true } : {}),
    };
    state.workOutputs = [...(state.workOutputs ?? []), locked];
  } else {
    wo.lockedInCabinet = true;
    if (area === 'neighbor') wo.nonResellable = true;
    locked = wo;
  }
  const entry: HonorCabinetEntry = {
    id: locked.id,
    kind: 'work_output',
    sourceId: locked.id,
    title: `【${locked.qualityLabel}】${locked.name}`,
    note: area === 'neighbor' ? `购自「${locked.makerName}」珍藏` : locked.blueprint?.design.note || `${locked.jobName}入柜典藏`,
    quality: locked.quality === 'exquisite' ? 'exquisite' : 'fine',
    craftTier: resolveWorkCraftTier({ jobId: locked.jobId, name: locked.name }, customWorkbench),
    placedAtMs: nowMs,
    ...(locked.nonResellable ? { nonResellable: true } : {}),
    ...(locked.makerName ? { makerName: locked.makerName } : {}),
  };
  list.push(entry);
  return { ok: true, slotId: entry.id, message: `已把「${entry.title}」放进${cabinetAreaName(area)}（${list.length}/${cabinetCapOf(area)} 格）。` };
}

function placeCertificate(state: LifeState, list: HonorCabinetEntry[], courseId: string, nowMs: number): CabinetOpResult {
  if (!isKnownCourseId(courseId)) {
    return { ok: false, errorCode: 'COURSE_NOT_FOUND', reason: `没找到课程「${courseId}」，无法核验证书。` };
  }
  if (!state.knowledgeSystem?.completedCourseArchive?.[courseId]) {
    return { ok: false, errorCode: 'COURSE_NOT_COMPLETED', reason: '这门课还没有结业记录，证书无从摆放。' };
  }
  const def = COURSE_CATALOG.find((c) => c.id === courseId)!;
  if (anyCabinetEntry(state, (e) => e.kind === 'certificate' && certEntryCourseId(e) === courseId)) {
    return { ok: false, errorCode: 'ALREADY_PLACED', reason: `「${def.name}结业证书」已经摆在展示柜里了。` };
  }
  const entry: HonorCabinetEntry = {
    id: `cert-${courseId}-${nowMs.toString(36)}`,
    kind: 'certificate',
    sourceId: courseId,
    courseTier: def.tier,
    title: `${def.name}结业证书`,
    note: '结业证书永久保留，可随时撤下重摆',
    placedAtMs: nowMs,
  };
  list.push(entry);
  return { ok: true, slotId: entry.id, message: `已把「${entry.title}」放进荣誉展示柜（${list.length}/6 格）。` };
}

function placeTrophy(state: LifeState, list: HonorCabinetEntry[], unpackItemId: string, nowMs: number): CabinetOpResult {
  const src = trophySourceOf(state, unpackItemId);
  if (!src) return { ok: false, errorCode: 'TROPHY_NOT_FOUND', reason: `没找到雅集奖杯「${unpackItemId}」。` };
  if (anyCabinetEntry(state, (e) => e.kind === 'trophy' && (e.sourceId ?? e.id) === unpackItemId)) {
    return { ok: false, errorCode: 'ALREADY_PLACED', reason: `「${src.title}」已经摆在展示柜里了。` };
  }
  const score = src.score;
  const entry: HonorCabinetEntry = {
    id: unpackItemId,
    kind: 'trophy',
    sourceId: unpackItemId,
    title: src.title,
    note: '双周雅集获奖纪念（永久保留，可随时撤下重摆）',
    awardGrade: score !== undefined && score >= 80 ? 'gold' : score !== undefined && score >= 65 ? 'silver' : 'bronze',
    ...(score !== undefined ? { awardScore: score } : {}),
    ...(src.track ? { awardTrack: src.track } : {}),
    placedAtMs: nowMs,
  };
  /* 若该奖杯仍在待拆箱队列里：陈列成功即同步结清队列并记入历史，防止拆箱与面板重复操作。 */
  const comp = state.dlcCompanion as unknown as Record<string, unknown> | undefined;
  if (comp && Array.isArray(comp.unpackQueue)) {
    const queue = comp.unpackQueue as Record<string, unknown>[];
    const idx = queue.findIndex((q) => q && q.bundleItemId === unpackItemId
      && (q.kind === 'souvenir' || q.kind === 'trophy'));
    if (idx >= 0) {
      const [queued] = queue.splice(idx, 1);
      const qScore = Number(queued.score);
      const qTrack = typeof queued.track === 'string' && queued.track ? queued.track : (src.track ?? '');
      if (!Array.isArray(comp.unpackedHistory)) comp.unpackedHistory = [];
      (comp.unpackedHistory as Record<string, unknown>[]).push({
        bundleItemId: unpackItemId,
        tripId: queued.tripId,
        kind: 'trophy',
        sourceId: unpackItemId,
        physicalKey: `trophy:${unpackItemId}`,
        unpackAction: 'display_cabinet',
        unpackedAtMs: nowMs,
        instanceId: queued.instanceId,
        name: queued.name ?? src.title,
        score: Number.isFinite(qScore) ? qScore : src.score,
        track: qTrack,
      });
    }
  }
  list.push(entry);
  return { ok: true, slotId: entry.id, message: `已把「${entry.title}」放进荣誉展示柜（${list.length}/6 格）。` };
}

function placeSouvenir(state: LifeState, area: CabinetArea, list: HonorCabinetEntry[], idOrName: string, nowMs: number): CabinetOpResult {
  if (area === 'neighbor') {
    return { ok: false, errorCode: 'NOT_NEIGHBOR', reason: '街坊珍藏角只收街坊手作，旅途纪念品请放荣誉展示柜。' };
  }
  const q = idOrName.trim();
  if (specialtyConflicts(state.specialties ?? [], state.retiredSpecialtyIds).has(q.toLowerCase())) {
    return { ok: false, errorCode: 'AMBIGUOUS_ITEM', reason: '旧实例号重复或与其他特产的目录号或全名冲突，未入柜。请用 life_buy(action="use_specialty") 核对背包，从 life_item_use(mode="list") 选对应的 souvenir: 实例键。' };
  }
  const available = (state.specialties ?? []).filter((x) => x.category === 'souvenir' && x.charges > 0 && !x.lockedInCabinet);
  let sp = available.find((x) => x.id === q) ?? available.find((x) => x.name === q);
  if (!sp) {
    const matches = available.filter((x) => x.name.includes(q) || q.includes(x.name));
    if (matches.length > 1) {
      return {
        ok: false,
        errorCode: 'AMBIGUOUS_ITEM',
        reason: `纪念品「${q}」匹配到多件（${matches.map((x) => `${x.name}（${x.id}）`).join('、')}），请用完整实例 id，未改动展柜。`,
      };
    }
    sp = matches[0];
  }
  if (!sp) {
    /* 该实例/同款正在旅行陈列角上：双向对称互斥（即使已不在背包里也明确报互斥）。 */
    if ((state.homeDecor?.travelDisplaySlots ?? []).some((e) => e.instanceId === idOrName || e.catalogId === idOrName)) {
      return { ok: false, errorCode: 'MUTUAL_EXCLUSION', reason: `「${idOrName}」正在旅行陈列角上，与荣誉展示柜互斥，请先从陈列角撤下。` };
    }
    return { ok: false, errorCode: 'SOUVENIR_NOT_FOUND', reason: `背包里没找到可入柜的纪念品「${idOrName}」。` };
  }
  const catalogId = sp.catalogId || resolveCatalogId(sp);
  if ((state.homeDecor?.travelDisplaySlots ?? []).some((e) => e.instanceId === sp.id || e.catalogId === catalogId)) {
    return { ok: false, errorCode: 'MUTUAL_EXCLUSION', reason: `「${sp.name}」正在旅行陈列角上，与荣誉展示柜互斥，请先从陈列角撤下。` };
  }
  if (anyCabinetEntry(state, (e) => (e.sourceId ?? e.id) === sp.id)) {
    return { ok: false, errorCode: 'ALREADY_PLACED', reason: `「${sp.name}」已经摆在展示柜里了，不能重复占格。` };
  }
  let locked: SpecialtyBagItem;
  if (sp.charges > 1) {
    sp.charges -= 1;
    locked = { ...sp, id: uniqueSpecialtyId(state.specialties ?? [], `${sp.id}-cab-${cabinetUid8()}`), charges: 1, lockedInCabinet: true };
    state.specialties = [...(state.specialties ?? []), locked];
  } else {
    sp.lockedInCabinet = true;
    locked = sp;
  }
  const def = CITY_SPECIALTIES.find((x) => x.id === catalogId);
  const entry: HonorCabinetEntry = {
    id: locked.id,
    kind: 'souvenir',
    sourceId: locked.id,
    catalogId,
    title: locked.name,
    note: `来自${locked.city}的旅行纪念品`,
    refPrice: def?.price ?? 0,
    placedAtMs: nowMs,
    ...(locked.nonResellable ? { nonResellable: true } : {}),
  };
  list.push(entry);
  return { ok: true, slotId: entry.id, message: `已把「${entry.title}」锁进荣誉展示柜（${list.length}/6 格）。` };
}

/** 上架一件展品到荣誉展示柜 / 街坊珍藏角（满格返回 CABINET_FULL 并列出当前展位 ID）。 */
export function applyCabinetPlace(
  state: LifeState,
  area: CabinetArea,
  query: string,
  now: Date = new Date(),
  opts: { customWorkbench?: readonly WorkbenchRecipeDef[] } = {},
): CabinetOpResult {
  const decor = (state.homeDecor = normHomeDecor(state.homeDecor, state.gear ?? []));
  if (area === 'honor' && !hasOwnedHonorCabinet(decor)) {
    return { ok: false, errorCode: 'CABINET_NOT_OWNED', reason: '家里客厅还没添置「榉木玻璃荣誉展示柜」（lr_cabinet_honor），先置办后再来陈列。' };
  }
  const list = cabinetList(decor, area);
  const cap = cabinetCapOf(area);
  if (list.length >= cap) {
    return {
      ok: false,
      errorCode: 'CABINET_FULL',
      reason: `${cabinetAreaName(area)}已满（${cap}/${cap} 格），可指定要替换的展位：${list.map((e) => e.id).join('、')}`,
    };
  }
  const q = String(query ?? '').trim();
  if (!q) return { ok: false, errorCode: 'MISSING_ITEM', reason: '请指定要入柜的展品（成品 ID/名、cert:<courseId>、trophy:<unpackItemId> 或 souvenir:<id>）。' };
  const nowMs = now.getTime();
  if (/^cert:/i.test(q)) {
    if (area === 'neighbor') return { ok: false, errorCode: 'NOT_NEIGHBOR', reason: '结业证书只能放进荣誉展示柜，不能摆进街坊珍藏角。' };
    return placeCertificate(state, list, q.slice(5).trim(), nowMs);
  }
  if (/^trophy:/i.test(q)) {
    if (area === 'neighbor') return { ok: false, errorCode: 'NOT_NEIGHBOR', reason: '雅集奖杯只能放进荣誉展示柜，不能摆进街坊珍藏角。' };
    return placeTrophy(state, list, q.slice(7).trim(), nowMs);
  }
  if (/^souvenir:/i.test(q)) return placeSouvenir(state, area, list, q.slice(9).trim(), nowMs);
  const wos = (state.workOutputs ?? []).filter((w) => w.count > 0 && !w.lockedInCabinet && !w.archived);
  const names = wos.filter(w => w.name === q);
  let wo = wos.find((w) => w.id === q || w.jobId === q && w.blueprint);
  if (!wo && names.length > 1 && names.some(w => w.blueprint)) {
    return { ok: false, errorCode: 'AMBIGUOUS_ITEM', reason: '有同名自创作品，请用完整成品编号入柜。' };
  }
  wo ??= names[0];
  if (!wo) {
    const byJob = wos.filter((w) => w.jobId === q);
    if (byJob.length > 1) {
      return { ok: false, errorCode: 'AMBIGUOUS_ITEM', reason: `成品「${q}」匹配到多件（${byJob.map((w) => `${w.name}（${w.id}）`).join('、')}），请用完整成品 id，未改动展柜。` };
    }
    wo = byJob[0];
  }
  if (!wo) {
    const inc = wos.filter((w) => w.name.includes(q));
    if (inc.length > 1) {
      return { ok: false, errorCode: 'AMBIGUOUS_ITEM', reason: `成品「${q}」匹配到多件（${inc.map((w) => `${w.name}（${w.id}）`).join('、')}），请用完整成品 id，未改动展柜。` };
    }
    wo = inc[0];
  }
  if (wo) return placeWorkOutput(state, area, list, wo, nowMs, opts.customWorkbench);
  if (isKnownCourseId(q)) {
    if (area === 'neighbor') return { ok: false, errorCode: 'NOT_NEIGHBOR', reason: '结业证书只能放进荣誉展示柜，不能摆进街坊珍藏角。' };
    return placeCertificate(state, list, q, nowMs);
  }
  if (/^hobby-comp:/.test(q) || /^hc-/.test(q)) {
    if (area === 'neighbor') return { ok: false, errorCode: 'NOT_NEIGHBOR', reason: '雅集奖杯只能放进荣誉展示柜，不能摆进街坊珍藏角。' };
    return placeTrophy(state, list, /^hobby-comp:/.test(q) ? q : `hobby-comp:${q.slice(3).replace(/-/g, ':')}`, nowMs);
  }
  if (area === 'neighbor') {
    return { ok: false, errorCode: 'NOT_FOUND', reason: `街坊珍藏角只收购自街坊的手作，没找到「${q}」。` };
  }
  return placeSouvenir(state, area, list, q, nowMs);
}

/** 撤下一格展品：先摘展位，再解锁并只合入非锁堆（老档悬空无实体仅清格，绝不造物）。 */
export function applyCabinetRemove(state: LifeState, area: CabinetArea, query: string, now: Date = new Date()): CabinetOpResult {
  state.homeDecor = normHomeDecor(state.homeDecor, state.gear ?? []);
  const list = cabinetList(state.homeDecor, area);
  const q = String(query ?? '').trim();
  const exactIdx = q ? list.findIndex((e) => e.id === q || e.sourceId === q || e.title === q) : -1;
  let idx = exactIdx;
  if (idx < 0 && q) {
    const matches = list.filter((e) => e.title.includes(q) || q.includes(e.title));
    if (matches.length > 1) {
      return {
        ok: false,
        errorCode: 'AMBIGUOUS_SLOT',
        reason: `展位「${q}」匹配到多个展位（${matches.map((e) => e.title).join('、')}），请用完整展位 id，未撤下任何展位。`,
      };
    }
    if (matches.length === 1) idx = list.indexOf(matches[0]!);
  }
  if (idx < 0) return { ok: false, errorCode: 'SLOT_NOT_FOUND', reason: `${cabinetAreaName(area)}里没找到展位「${q}」。` };
  const [entry] = list.splice(idx, 1);
  const stillReferenced = (ref: string): boolean => [...(state.homeDecor?.honorCabinet ?? []), ...(state.homeDecor?.neighborCollection ?? [])]
    .some((e) => e !== entry && (e.sourceId ?? e.id) === ref);
  if (entry.kind === 'work_output') {
    const ref = entry.sourceId ?? entry.id;
    const wos = state.workOutputs ?? [];
    const w = wos.find((x) => x.id === ref);
    if (w && !stillReferenced(ref)) {
      w.lockedInCabinet = false;
      if (area === 'neighbor') w.nonResellable = true;
      const other = wos.find((x) => x.id !== w.id && !x.lockedInCabinet && x.jobId === w.jobId && x.name === w.name
        && x.quality === w.quality && Boolean(x.nonResellable) === Boolean(w.nonResellable)
        && x.orderId === w.orderId && x.makerName === w.makerName);
      if (other) {
        other.count += w.count;
        other.value = Math.max(other.value, w.value);
        if (w.usedReceipt) other.usedReceipt = true;
        state.workOutputs = wos.filter((x) => x.id !== w.id);
      }
    }
  } else if (entry.kind === 'souvenir') {
    const ref = entry.sourceId ?? entry.id;
    const sps = state.specialties ?? [];
    const sp = sps.find((x) => x.id === ref);
    if (sp && !stillReferenced(ref)) {
      sp.lockedInCabinet = false;
      const five = (x: SpecialtyBagItem): string => [
        x.catalogId || resolveCatalogId(x), Boolean(x.nonResellable), x.tripId ?? '', x.giftedPhotoId ?? '', x.city ?? '',
      ].join('|');
      const other = sps.find((x) => x.id !== sp.id && !x.lockedInCabinet && five(x) === five(sp));
      if (other) {
        other.charges += sp.charges;
        state.specialties = sps.filter((x) => x.id !== sp.id);
      }
    }
  }
  state.updatedAt = now.toISOString();
  return { ok: true, slotId: entry.id, message: `已从${cabinetAreaName(area)}撤下「${entry.title}」。` };
}

/** 原子替换：先撤下指定展位再上架新展品（失败时由调用方的草稿事务整体回滚）。 */
export function applyCabinetReplace(
  state: LifeState,
  area: CabinetArea,
  replaceQuery: string,
  query: string,
  now: Date = new Date(),
  opts: { customWorkbench?: readonly WorkbenchRecipeDef[] } = {},
): CabinetOpResult {
  const rm = applyCabinetRemove(state, area, replaceQuery, now);
  if (!rm.ok) return rm;
  const pl = applyCabinetPlace(state, area, query, now, opts);
  return pl.ok ? { ...pl, message: `${rm.message ?? ''}${pl.message ?? ''}` } : pl;
}

/** 当前可入柜候选项（含 canPlace / blockedReason / 预计分档收益）。 */
export function listCabinetCandidates(
  state: LifeState,
  area: CabinetArea,
  customWorkbench?: readonly WorkbenchRecipeDef[],
): CabinetCandidate[] {
  const decor = state.homeDecor;
  const list = cabinetList(decor ?? freshHomeDecor(), area);
  const full = list.length >= cabinetCapOf(area);
  const fullReason = `${cabinetAreaName(area)}已满，可先「撤下」或直接「替换」某一格`;
  const out: CabinetCandidate[] = [];
  const push = (key: string, rawEntry: HonorCabinetEntry, blocked: string): void => {
    const entry = area === 'neighbor' ? { ...rawEntry, kind: 'work_output' as const } : rawEntry;
    const gain = area === 'neighbor' ? neighborSlotGain(entry) : cabinetSlotGain(entry);
    const tierLabel = area === 'neighbor'
      ? (gain.mood >= 2 ? '街坊臻品' : '街坊精品')
      : CABINET_TIER_LABEL[gain.tier];
    out.push({
      key,
      kind: entry.kind,
      id: entry.id,
      title: entry.title,
      canPlace: !blocked && !full,
      replaceable: !blocked && full,
      needsReplace: full,
      blockedReason: blocked || (full ? fullReason : ''),
      tier: gain.tier,
      tierLabel,
      gain,
    });
  };
  for (const w of state.workOutputs ?? []) {
    if (w.count <= 0 || w.lockedInCabinet || w.archived) continue;
    if (area === 'neighbor' ? !isNeighborWork(w) : isNeighborWork(w)) continue;
    const eff = resolveWorkOutputEffect(w, customWorkbench);
    if (workOutputCabinetError(w.quality, eff.displayableInCabinet)) continue;
    push(w.id, {
      id: w.id,
      kind: 'work_output',
      title: `【${w.qualityLabel}】${w.name}`,
      quality: w.quality === 'exquisite' ? 'exquisite' : 'fine',
      craftTier: resolveWorkCraftTier({ jobId: w.jobId, name: w.name }, customWorkbench),
    }, anyCabinetEntry(state, (e) => (e.sourceId ?? e.id) === w.id) ? '已在展示柜里' : '');
  }
  if (area === 'honor') {
    for (const courseId of Object.keys(state.knowledgeSystem?.completedCourseArchive ?? {})) {
      const def = COURSE_CATALOG.find((c) => c.id === courseId);
      if (!def) continue;
      push(`cert:${courseId}`, { id: courseId, kind: 'certificate', title: `${def.name}结业证书`, courseTier: def.tier },
        anyCabinetEntry(state, (e) => e.kind === 'certificate' && certEntryCourseId(e) === courseId) ? '证书已在展示柜里' : '');
    }
    const comp = state.dlcCompanion as unknown as Record<string, unknown> | undefined;
    const ids = new Set<string>();
    for (const key of ['competitions', 'unpackQueue', 'unpackedHistory']) {
      for (const e of (Array.isArray(comp?.[key]) ? comp![key] as Record<string, unknown>[] : [])) {
        const id = key === 'competitions' ? e?.unpackItemId : e?.bundleItemId;
        if (typeof id === 'string' && id.startsWith('hobby-comp:')) ids.add(id);
      }
    }
    for (const id of ids) {
      const src = trophySourceOf(state, id);
      if (!src) continue;
      const score = src.score;
      push(`trophy:${id}`, {
        id,
        kind: 'trophy',
        title: src.title,
        awardGrade: score !== undefined && score >= 80 ? 'gold' : score !== undefined && score >= 65 ? 'silver' : 'bronze',
        ...(score !== undefined ? { awardScore: score } : {}),
      }, anyCabinetEntry(state, (e) => e.kind === 'trophy' && (e.sourceId ?? e.id) === id) ? '奖杯已在展示柜里' : '');
    }
    const retired = specialtyConflicts(state.specialties ?? [], state.retiredSpecialtyIds);
    for (const sp of state.specialties ?? []) {
      if (sp.category !== 'souvenir' || sp.charges <= 0 || sp.lockedInCabinet || !sp.id || retired.has(sp.id.trim().toLowerCase())) continue;
      const catalogId = sp.catalogId || resolveCatalogId(sp);
      const blocked = anyCabinetEntry(state, (e) => (e.sourceId ?? e.id) === sp.id) ? '已在展示柜里'
        : (decor?.travelDisplaySlots ?? []).some((e) => e.instanceId === sp.id || e.catalogId === catalogId) ? '正在旅行陈列角上（互斥）' : '';
      push(`souvenir:${sp.id}`, {
        id: sp.id,
        kind: 'souvenir',
        title: sp.name,
        catalogId,
        refPrice: CITY_SPECIALTIES.find((x) => x.id === catalogId)?.price ?? 0,
      }, blocked);
    }
  }
  return out;
}

export interface UseSpecialtyResult {
  ok: boolean;
  used?: Pick<SpecialtyBagItem,'catalogId'|'name'|'city'>;
  reason?: string;
  name?: string;
  remainingCharges?: number;
  appliedParts?: string[];
  vitals?: Vitals;
  started?: boolean;
  pending?: boolean;
}

/** 使用随身背包里的城市特产（每次消耗 1 格可用次数）。 */
export function applyUseSpecialty(
  state: LifeState,
  what: string,
  now: Date,
  extraSpecialties?: readonly SpecialtyDef[],
  wakeHm?: string,
): UseSpecialtyResult {
  if (what && isBusy(state, now, { allowDutyBreak: true })) {
    return { ok: false, reason: busyRefusal(state, now, '享用特产', wakeHm ? { wakeHm } : undefined) };
  }
  const allBag = state.specialties ?? [];
  const catalog = extraSpecialties?.length ? [...CITY_SPECIALTIES, ...extraSpecialties] : CITY_SPECIALTIES;
  const held: { item: SpecialtyBagItem | PantryItem; spec?: SpecialtyDef }[] = [];
  for (const item of allBag) {
    if (item.lockedInCabinet || !(item.charges > 0)) continue;
    // 老档的 catalogId 可能是按同名首项补的，不能仅凭它认领目录和效果。
    const defs = catalog.filter(d => d.name === item.name && d.category === item.category
      && (d.city === '通用' || normalizeCityName(d.city) === normalizeCityName(item.city))
      && (!item.catalogId || item.catalogId === d.id));
    const spec = defs.length === 1 ? defs[0] : undefined;
    if (spec?.useMode !== 'pantry') held.push({ item, spec });
  }
  for (const item of state.pantry ?? []) {
    if (!(item.qty > 0)) continue;
    // 双用特产与普通原料可共用原料号（如花酱与蜂蜜），必须核对实物名称。
    const defs = catalog.filter(d => d.useMode === 'snack_or_pantry' && d.name === item.name
      && (!item.itemId || item.itemId === d.pantryId));
    if (defs.length === 1) held.push({ item, spec: defs[0] });
  }
  const q = String(what || '').trim();
  const code = q.toLowerCase();
  const exactFor = (key: string) => held.filter(({ item, spec }) => item.id === key || item.name === key
    || spec?.id.toLowerCase() === key.toLowerCase() || ('qty' in item && item.itemId === key));
  const retired = specialtyConflicts(allBag, state.retiredSpecialtyIds, extraSpecialties);
  const exact = exactFor(q);
  const known = catalog.filter(d => d.id.toLowerCase() === code || d.name === q);
  const matches = !q ? [] : exact.length || known.length ? exact : held.filter(({ item }) => item.name.includes(q));
  // 与入库合堆条件对齐，绑定、出行归属或品质不同的批次须由实例号选择。
  const batch = ({ item, spec }: typeof held[number]) => JSON.stringify([
    spec?.id ?? item.id, item.name, !!item.unverifiedBatch, !!item.nonResellable,
    'charges' in item ? ['bag', item.category, item.city, item.tripId, item.giftedPhotoId]
      : ['pantry', item.itemId, item.origin, item.fromSeller, item.unitCost, item.quality],
  ]);
  // 旧实例号有时与另一件的目录号重合，回执给出的选择也须通过同一校验。
  const isUnambiguous = (key: string, rows: typeof held) => rows.length > 0 && !retired.has(key.toLowerCase())
    && (rows.length === 1 || (rows.every(r => r.spec) && new Set(rows.map(batch)).size === 1))
    && !catalog.some(d => d.id.toLowerCase() === key.toLowerCase() && d !== rows[0].spec);
  if (!isUnambiguous(q, matches)) {
    const why = !q ? '仅查看持有的特产' : retired.has(code) ? `旧实例号「${q}」重复或与其他特产的目录号或全名冲突，已停用，请核对现有实物再选`
      : matches.length ? `「${q}」有歧义，暂不能选择，请核对以下实物`
      : known.length === 1 && known[0].useMode === 'pantry' ? `「${known[0].name}」是储物篮原料，不能直接享用`
      : `没有可用的「${known.length === 1 ? known[0].name : q}」`;
    const rows = (matches.length && !retired.has(code) ? matches : held).map(({ item, spec }) => {
      const count = 'charges' in item ? item.charges : item.qty;
      const label = spec && !retired.has(spec.id.toLowerCase()) ? `，目录号 ${spec.id}` : '';
      const source = 'charges' in item && (retired.has(code) || matches.length > 1)
        ? [item.nonResellable && '不可转卖', item.tripId && '行程 ' + item.tripId, item.giftedPhotoId && '合照 ' + item.giftedPhotoId]
          .filter(Boolean).map(s => '，' + s).join('') : '';
      const keys = !retired.has(code) && known.length && matches.length > 1 ? [item.name, item.id, spec?.id] : [item.id, item.name, spec?.id];
      const key = keys.find(k => k && k === k.trim() && isUnambiguous(k, exactFor(k)));
      const how = key === item.id ? '实例号' : key === item.name ? '全名' : '目录号';
      const hint = key ? `用${how} life_buy(action="use_specialty",stall_id=${JSON.stringify(key)})` : '缺少可区分的编号或全名，暂不能选择';
      return `「${item.name}」×${count}（${'charges' in item ? item.city : '储物篮'}${label}${source}），${hint}`;
    });
    return { ok: false, reason: `未使用。${why}。` + (rows.length ? rows.join('；') : '可用特产为 0，查在售用 life_buy(action="buy_specialty")。') };
  }
  const { item, spec } = matches[0];
  const hit = 'charges' in item ? item : undefined;
  const pantryHit = 'qty' in item ? item : undefined;

  const itemId = hit?.id ?? spec?.id ?? item.id;
  const itemName = item.name;
  const isCollect = spec?.useMode === 'collect_or_stall';
  const isConsumable = !isCollect && Boolean(spec && (spec.useMode === 'snack' || spec.useMode === 'drink' || spec.useMode === 'snack_or_pantry'));
  if (!isConsumable && isBusy(state, now, { allowDutyBreak: true })) {
    return { ok: false, reason: busyRefusal(state, now, '享用特产', wakeHm ? { wakeHm } : undefined) };
  }
  const foodGain = Math.max(0, Number(spec?.foodGain ?? 0) || 0);
  const funGain = Math.max(0, Number(spec?.funGain ?? 0) || 0);
  const energyGain = Math.max(0, Number(spec?.energyGain ?? 0) || 0);
  const isDrinkKind = spec?.useMode === 'drink' || spec?.category === 'tea_drink';
  const minutes = isDrinkKind ? 5 : 3;
  const consumeOne = (): number => {
    let remainingCharges = 0;
    if (hit) {
      if (retired.size) state.retiredSpecialtyIds = [...retired];
      hit.charges -= 1;
      remainingCharges = Math.max(0, hit.charges);
      state.specialties = allBag.filter((x) => x.charges > 0);
    } else if (pantryHit) {
      pantryHit.qty -= 1;
      remainingCharges = Math.max(0, pantryHit.qty);
      state.pantry = state.pantry.filter((x) => x.qty > 0);
    }
    return remainingCharges;
  };
  if (isConsumable) {
    const guard = checkConsumeGuards(state, {
      now,
      foodGain,
      energyBoost: 0,
      hasOtherEffects: true,
      minutes,
      isUseNow: false,
      portableEnergyWork: false,
      allowDutyBreak: true,
    });
    if (!guard.ok) {
      return { ok: false, reason: guard.reason ?? '这会儿不方便享用特产。' };
    }
    const remainingCharges = consumeOne();
    const pending: PendingConsumeReward = { atHome: true };
    if (foodGain > 0) pending.foodGain = foodGain;
    if (funGain > 0) pending.funGain = funGain;
    if (energyGain > 0) pending.energyGain = energyGain;
    pending.moodlet = {
      source: `spec-${itemId}`,
      text: `品味「${itemName}」，${spec?.note ?? '满口地方风味'}`,
      hours: 4,
    };
    const texts: string[] = [`享用了手头的特产「${itemName}」。`];
    pending.memoryTexts = texts;
    startSnackDrinkActivity(state, {
      name: itemName,
      minutes,
      now,
      pendingConsume: pending,
      label: `享用特产「${itemName}」`,
      scene: isDrinkKind ? '家里餐桌前（慢慢品一杯故乡茶饮）' : '家里餐桌前（尝尝随身特产）',
    });
    const preview: string[] = [];
    if (foodGain > 0) preview.push(`饱腹+${foodGain}`);
    if (funGain > 0) preview.push(`娱乐+${funGain}`);
    if (energyGain > 0) preview.push(`精力+${energyGain}`);
    return {
      ok: true,
      name: itemName,
      remainingCharges,
      appliedParts: preview,
      ...(hit && !hit.unverifiedBatch && !hit.inferredCatalog && spec && hit.catalogId===spec.id &&
        hit.name===spec.name && hit.city===spec.city && hit.category===spec.category
        ? {used:{catalogId:spec.id,name:spec.name,city:spec.city}} : {}),
      vitals: state.vitals,
      started: true,
      pending: true,
    };
  }

  const parts: string[] = [];
  const gains: Partial<Record<'food' | 'fun' | 'energy', number>> = {
    food: spec?.foodGain,
    fun: spec?.funGain,
    energy: spec?.energyGain,
  };
  if (spec?.useMode === 'collect_or_stall' && !gains.food && !gains.fun && !gains.energy) {
    gains.fun = 8;
  }
  for (const k of ['food', 'fun', 'energy'] as const) {
    const d = Number(gains[k] ?? 0);
    if (d > 0) {
      state.vitals[k] = clamp100(state.vitals[k] + d);
      parts.push(`${VITAL_LABEL[k]}+${d}`);
      if (state.vitals[k] >= LOW + 15 && state.nagged) {
        delete state.nagged[k];
        delete state.nagged[`crit:${k}`];
        delete state.nagged[`zero:${k}`];
      }
    }
  }
  state.moodlets = state.moodlets.filter((m) => m.source !== `spec-${itemId}`);
  state.moodlets.push({
    id: `m-spec-${now.getTime().toString(36)}`,
    source: `spec-${itemId}`,
    text: `品味「${itemName}」，${spec?.note ?? '满口地方风味'}`,
    kind: 'good',
    expiresAt: new Date(now.getTime() + 4 * 3_600_000).toISOString(),
  });

  const remainingCharges = consumeOne();
  remember(state, `用了手头的特产「${itemName}」${parts.length ? `（${parts.join('、')}）` : ''}。`, now);
  state.updatedAt = now.toISOString();
  return {
    ok: true,
    name: itemName,
    remainingCharges,
    appliedParts: parts,
    vitals: state.vitals,
  };
}



/**
 * 收一笔外部递来的花销（旅行扩展的 `life-spend/<id>.json`）。
 *
 * ## 为什么抽成纯函数
 *
 * 这条路的错法很贵：**重复扣她的钱**。抽出来才能在冒烟里一条条试
 * （同一张条子跑两次、数不对、钱不够），不用起一个 World。
 *
 * ## 三条边界
 *
 * 1. **判重看 `state.spendApplied`**，和扣钱在同一次 `save()` 里落盘；
 * 2. **不扣成负数**：钱不够就扣到 0，记一条「没付清」—— 欠债是另一套系统（一期不做）；
 * 3. **数不对的条子回 `rejected`**，不然那份文件在对面永远删不掉。
 */
export interface SpendSettle {
  id: string;
  status: 'applied' | 'rejected';
  /** 被拒时的原因（如正在忙/在睡、动作不支持）。旧回执无此字段。 */
  reason?: string;
  paid?: number;
  refunded?: number;
  ownRefunded?: number;
  allowanceRefunded?: number;
  account?: WalletAccount;
  ownPaid?: number;
  allowancePaid?: number;
  ownAfter?: number;
  allowanceAfter?: number;
}

export type DurablePaymentEvidence = 'none' | 'match' | 'conflict' | 'unknown';

function isPaidShare(v: unknown): v is number {
  return typeof v === 'number' && Number.isFinite(v) && v >= 0;
}

export type PaymentOriginResult =
  | { ok: true; channel: 'legacy' | 'journey'; kind: string; source?: string }
  | { ok: false; status: 'unknown' | 'conflict'; reason: string };

/** 单 41：扣票/退款/终态共用来源校验；仅带合法旧 kind 且缺 source 时按旧渠道兼容。 */
export function resolvePaymentOrigin(kindRaw: unknown, sourceRaw: unknown): PaymentOriginResult {
  const kind = typeof kindRaw === 'string' ? kindRaw.trim() : '';
  const source = typeof sourceRaw === 'string' ? sourceRaw.trim() : '';
  let sourceChannel: 'legacy' | 'journey' | null = null;
  if (source) {
    if (source === 'legacy_spend' || source === 'life-spend') sourceChannel = 'legacy';
    else if (source === 'journey' || source === 'life-pending') sourceChannel = 'journey';
    else return { ok: false, status: 'unknown', reason: `来源渠道不明（${source}）` };
  }
  if (!kind) {
    return { ok: false, status: 'unknown', reason: source ? `支付缺少可靠 kind（来源 ${source}）` : '支付来源与 kind 均缺失' };
  }
  if (kind === 'refund' || kind === 'travel_refund' || kind === 'invalid') {
    return { ok: false, status: 'conflict', reason: '台账记录不是扣款' };
  }
  let kindChannel: 'legacy' | 'journey';
  if (kind === 'spend') kindChannel = 'legacy';
  else if (kind === 'travel_basic' || kind === 'travel_souvenir_small' || kind === 'travel_shopping') kindChannel = 'journey';
  else return { ok: false, status: 'unknown', reason: `支付 kind 不明（${kind}）` };
  if (sourceChannel && sourceChannel !== kindChannel) {
    return { ok: false, status: 'conflict', reason: `来源 ${source} 与 kind ${kind} 不一致` };
  }
  return { ok: true, channel: sourceChannel ?? kindChannel, kind, ...(source ? { source } : {}) };
}

export type PendingPaymentRecordCheck =
  | { ok: true; channel: 'legacy' | 'journey'; kind: string; source?: string; ownPaid: number; allowancePaid: number; paidTotal: number }
  | { ok: false; status: 'unknown' | 'conflict'; reason: string };

export function validatePendingPaymentRecord(
  rec: PendingPaymentRecord | null | undefined,
  expectedId?: string,
  expectedAmount?: number,
): PendingPaymentRecordCheck {
  if (!rec || typeof rec !== 'object' || Array.isArray(rec)) {
    return { ok: false, status: 'conflict', reason: '支付台账记录损坏' };
  }
  if (expectedId !== undefined && (typeof rec.id !== 'string' || rec.id !== expectedId)) {
    return { ok: false, status: 'conflict', reason: `记录内 ID 与键不一致（记录 ${String(rec.id)} / 键 ${expectedId}）` };
  }
  const origin = resolvePaymentOrigin(rec.kind, rec.source);
  if (!origin.ok) return origin;
  if (!isPaidShare(rec.ownPaid) || !isPaidShare(rec.allowancePaid)) {
    return { ok: false, status: 'unknown', reason: '原支付分账字段缺失或非法' };
  }
  const ownPaid = round2(rec.ownPaid);
  const allowancePaid = round2(rec.allowancePaid);
  const paidTotal = round2(ownPaid + allowancePaid);
  if (!(paidTotal > 0)) return { ok: false, status: 'conflict', reason: '原支付实付为 0' };
  if (expectedAmount !== undefined) {
    const reqAmount = round2(Number(expectedAmount));
    if (!Number.isFinite(reqAmount) || Math.abs(paidTotal - reqAmount) > 0.005) {
      return { ok: false, status: 'conflict', reason: `金额不一致（台账 ${paidTotal} / 来票 ${reqAmount}）` };
    }
  }
  for (const k of ['ownRefunded', 'allowanceRefunded'] as const) {
    const v = rec[k];
    if (v !== undefined && (!isPaidShare(v) || v > round2((k === 'ownRefunded' ? ownPaid : allowancePaid) + 0.005))) {
      return { ok: false, status: 'conflict', reason: `已退分账字段非法（${k}）` };
    }
  }
  return { ok: true, channel: origin.channel, kind: origin.kind, ...(origin.source ? { source: origin.source } : {}), ownPaid, allowancePaid, paidTotal };
}

export function isPaymentFullyRefunded(rec: PendingPaymentRecord | null | undefined): boolean {
  if (!rec || typeof rec !== 'object') return false;
  if (!isPaidShare(rec.ownPaid) || !isPaidShare(rec.allowancePaid)) return false;
  const paidTotal = round2(rec.ownPaid + rec.allowancePaid);
  if (!(paidTotal > 0)) return false;
  const ownRef = Number(rec.ownRefunded) || 0;
  const allowRef = Number(rec.allowanceRefunded) || 0;
  return Math.round(ownRef * 100) === Math.round(round2(rec.ownPaid) * 100)
    && Math.round(allowRef * 100) === Math.round(round2(rec.allowancePaid) * 100);
}

/** 把完全退款/撤销的原支付写入独立持久终态台账（不受 pendingPayments 120 条裁切）。 */
export function recordPaymentTerminal(
  state: LifeState,
  id: string,
  rec: PendingPaymentRecord,
  status: PendingPaymentTerminalRecord['status'],
  nowMs: number,
): void {
  const ownPaid = round2(Number(rec.ownPaid) || 0);
  const allowancePaid = round2(Number(rec.allowancePaid) || 0);
  const ownRefunded = round2(Number(rec.ownRefunded) || 0);
  const allowanceRefunded = round2(Number(rec.allowanceRefunded) || 0);
  state.pendingPaymentTerminals = state.pendingPaymentTerminals ?? {};
  state.pendingPaymentTerminals[id] = {
    id,
    kind: typeof rec.kind === 'string' ? rec.kind : '',
    ...(typeof rec.source === 'string' && rec.source ? { source: rec.source } : {}),
    ownPaid,
    allowancePaid,
    ownRefunded,
    allowanceRefunded,
    totalRefunded: round2(ownRefunded + allowanceRefunded),
    amount: round2(ownPaid + allowancePaid),
    status,
    ...(typeof rec.atMs === 'number' && Number.isFinite(rec.atMs) ? { atMs: Math.max(0, Math.round(rec.atMs)) } : {}),
    settledAtMs: Math.max(0, Math.round(nowMs)),
    ...(Array.isArray(rec.refundKeys) && rec.refundKeys.length ? { refundKeys: rec.refundKeys.filter((x) => typeof x === 'string' && !!x).slice(-120) } : {}),
  };
}

export function markFullyRefundedTerminal(state: LifeState, id: string, rec: PendingPaymentRecord, nowMs: number): boolean {
  if (!isPaymentFullyRefunded(rec)) return false;
  recordPaymentTerminal(state, id, rec, 'refunded', nowMs);
  return true;
}

/**
 * 单 41：用持久 pendingPayments 台账给来票做长期判重（不再只靠 120 条 spendApplied / 200 条简表）。
 * 同时核对请求 ID == 记录内层 ID == 台账键、金额、来源/kind 与原分账合法性；冲突或渠道不明一律暂停待核账。
 */
export function classifyDurablePendingPayment(
  rec: PendingPaymentRecord | null | undefined,
  req: { amount: number; source?: string; kind?: string; channel?: 'life-pending' | 'legacy_spend'; expectedId?: string },
): { status: DurablePaymentEvidence; reason?: string } {
  if (!rec) return { status: 'none' };
  const check = validatePendingPaymentRecord(rec, req.expectedId, req.amount);
  if (!check.ok) return { status: check.status, reason: check.reason };
  if (req.channel === 'life-pending') {
    if (req.kind === undefined) {
      /* 兼容旧调用方只给 source 的表单；显式空 kind 仍按缺失暂停。 */
      const s = typeof req.source === 'string' ? req.source.trim() : '';
      if (!s) return { status: 'unknown', reason: '来票来源与 kind 均缺失' };
      if (s !== 'journey' && s !== 'life-pending' && s !== 'legacy_spend' && s !== 'life-spend') {
        return { status: 'unknown', reason: `来票来源渠道不明（${s}）` };
      }
    } else {
      const incoming = resolvePaymentOrigin(req.kind, req.source ?? '');
      if (!incoming.ok) return { status: incoming.status, reason: incoming.reason };
    }
  } else if (req.channel === 'legacy_spend') {
    if (typeof req.source === 'string' && req.source.trim()) {
      const s = req.source.trim();
      if (s !== 'legacy_spend' && s !== 'life-spend' && s !== 'journey' && s !== 'life-pending') {
        return { status: 'unknown', reason: `来票来源渠道不明（${s}）` };
      }
    }
    if (req.kind !== undefined) {
      const incoming = resolvePaymentOrigin(req.kind, req.source ?? 'legacy_spend');
      if (!incoming.ok) return { status: incoming.status, reason: incoming.reason };
    }
  }
  return { status: 'match' };
}

export function validatePaymentTerminalAgainstCharge(
  terminal: PendingPaymentTerminalRecord | null | undefined,
  req: { id: string; amount: number; kind?: string; source?: string; channel: 'life-pending' | 'legacy_spend' },
): { ok: true; ownPaid: number; allowancePaid: number } | { ok: false; reason: string } {
  if (!terminal || typeof terminal !== 'object' || Array.isArray(terminal)) {
    return { ok: false, reason: '终态记录损坏' };
  }
  if (terminal.id !== req.id) return { ok: false, reason: `终态 ID 不一致（${String(terminal.id)} / ${req.id}）` };
  if (terminal.status !== 'refunded' && terminal.status !== 'cancelled' && terminal.status !== 'rejected') {
    return { ok: false, reason: `终态状态非法（${String(terminal.status)}）` };
  }
  const origin = resolvePaymentOrigin(terminal.kind, terminal.source);
  if (!origin.ok) return { ok: false, reason: origin.reason };
  if (!isPaidShare(terminal.ownPaid) || !isPaidShare(terminal.allowancePaid)) {
    return { ok: false, reason: '终态原支付分账非法' };
  }
  const ownPaid = round2(terminal.ownPaid);
  const allowancePaid = round2(terminal.allowancePaid);
  const paidTotal = round2(ownPaid + allowancePaid);
  if (!(paidTotal > 0)) return { ok: false, reason: '终态原支付实付为 0' };
  if (typeof terminal.amount === 'number' && Number.isFinite(terminal.amount) && Math.abs(round2(terminal.amount) - paidTotal) > 0.005) {
    return { ok: false, reason: '终态金额与分账不一致' };
  }
  for (const k of ['ownRefunded', 'allowanceRefunded'] as const) {
    const v = terminal[k];
    const cap = round2(k === 'ownRefunded' ? ownPaid : allowancePaid);
    if (!isPaidShare(v) || v > cap + 0.005) return { ok: false, reason: `终态已退分账非法（${k}）` };
    if (terminal.status === 'refunded' && Math.round(v * 100) !== Math.round(cap * 100)) {
      return { ok: false, reason: `终态已退分账未逐账户退足（${k} ${v} / ${cap}）` };
    }
  }
  const reqAmount = round2(Number(req.amount));
  if (!Number.isFinite(reqAmount) || Math.abs(paidTotal - reqAmount) > 0.005) {
    return { ok: false, reason: `金额不一致（终态 ${paidTotal} / 来票 ${reqAmount}）` };
  }
  if (req.channel === 'life-pending') {
    const incoming = resolvePaymentOrigin(req.kind, req.source ?? '');
    if (!incoming.ok) return { ok: false, reason: incoming.reason };
  } else if (typeof req.source === 'string' && req.source.trim()) {
    const s = req.source.trim();
    if (s !== 'legacy_spend' && s !== 'life-spend' && s !== 'journey' && s !== 'life-pending') {
      return { ok: false, reason: `来票来源渠道不明（${s}）` };
    }
  }
  return { ok: true, ownPaid, allowancePaid };
}

export function applySpend(
  state: LifeState,
  reqs: readonly { id: string; at?: string; kind?: 'spend' | 'refund'; ref?: string; dateKey?: string; refundKey?: string; compKey?: string; stayKey?: string; amount: number; note?: string; act?: 'nap' | 'wash'; invalid?: boolean; vitalsDelta?: Partial<Record<VitalKey, number>>; fitnessDelta?: number; moodlet?: { text: string; kind: 'good' | 'bad'; hours: number } }[],
  now: Date,
  opts?: { strictHome?: boolean; journey?: ActJourneyContext; wakeHm?: string },
): { settled: SpendSettle[]; changed: boolean } {
  const spendStrictHome = opts?.strictHome !== false;
  const done = new Set(state.spendApplied);
  const settled: SpendSettle[] = [];
  let changed = false;

  for (const r of reqs) {
    const id = String(r?.id ?? '').trim();
    if (!id) continue;
    if (done.has(id)) {
      /* 收过了 —— 仍然回回执，让对面能删它那份文件；被拒票保持 rejected 终态。 */
      const rejectedReason = state.spendRejectedReasons?.[id];
      if (typeof rejectedReason === 'string') {
        settled.push({ id, status: 'rejected', reason: rejectedReason });
      } else {
        settled.push({ id, status: 'applied' });
      }
      continue;
    }
    const amount = Math.round(Number(r?.amount ?? 0));
    /*
     * 单 26：journey 递来的「启动某活动」票据（amount=0 + act:'nap'|'wash'）。
     * 不叠 vitalsDelta、不扣钱；life 忙或睡着时 rejected 且不动 state.activity / 五维。
     */
    if (r?.act) {
      if (r.act !== 'nap' && r.act !== 'wash') {
        state.spendApplied.push(id);
        settled.push({ id, status: 'rejected', reason: `这张票据的动作「${String(r.act)}」暂不支持。` });
        changed = true;
        continue;
      }
      const actLabel = r.act === 'wash' ? '洗澡' : '小憩一会';
      if (r.invalid || !Number.isFinite(amount) || amount !== 0) {
        state.spendApplied.push(id);
        settled.push({ id, status: 'rejected', reason: `${actLabel}票据金额必须为 0。` });
        changed = true;
        continue;
      }
      if (isBusy(state, now)) {
        const reason = busyRefusal(state, now, actLabel, opts?.wakeHm ? { wakeHm: opts.wakeHm } : undefined);
        state.spendApplied.push(id);
        (state.spendRejectedReasons ??= {})[id] = reason;
        done.add(id);
        settled.push({ id, status: 'rejected', reason });
        changed = true;
        continue;
      }
      const journeyCtx = opts?.wakeHm ? { ...opts?.journey, wakeHm: opts.wakeHm } : opts?.journey;
      /* 酒店洗浴票来自住店态：清掉瞬态 atSpot/onWay，免得 journey-public 未刷新时误触 SPOT_BLOCKED_ACTS。 */
      const actCtx = r.act === 'wash' ? { ...journeyCtx, atSpot: null, onWay: null } : journeyCtx;
      const ar = applyAct(state, r.act, now, actCtx);
      if (!ar.ok) {
        const reason = ar.reason ?? `${actLabel}没能开始。`;
        state.spendApplied.push(id);
        (state.spendRejectedReasons ??= {})[id] = reason;
        done.add(id);
        settled.push({ id, status: 'rejected', reason });
        changed = true;
        continue;
      }
      state.spendApplied.push(id);
      done.add(id);
      settled.push({ id, status: 'applied' });
      changed = true;
      continue;
    }
    if (r?.kind === 'refund' && amount > 0 && !r?.invalid && Number.isFinite(amount)) {
      state.pendingPayments = state.pendingPayments ?? {};
      if (r.ref) {
        const refRec = state.pendingPayments[r.ref];
        if (state.pendingPaymentTerminals?.[r.ref]) continue;
        if (refRec) {
          const refCheck = validatePendingPaymentRecord(refRec, r.ref);
          if (!refCheck.ok) continue;
          if (isPaymentFullyRefunded(refRec)) continue;
        }
      }
      const bizKey = String((r as { refundKey?: string }).refundKey ?? '').trim() || id;
      const seenRefundKeys = new Set<string>([
        ...(state.processedRefundKeys ?? []),
        ...Object.values(state.pendingPayments).flatMap((rec) => (Array.isArray(rec.refundKeys) ? rec.refundKeys : [])),
      ]);
      if (seenRefundKeys.has(bizKey) || seenRefundKeys.has(id)) {
        state.spendApplied.push(id);
        (state.spendRejectedReasons ??= {})[id] = 'DUPLICATE_REFUND_KEY';
        settled.push({ id, status: 'rejected', reason: 'DUPLICATE_REFUND_KEY' });
        changed = true;
        continue;
      }
      const candidateIds: string[] = [];
      if (r.ref && state.pendingPayments[r.ref]) candidateIds.push(r.ref);
      for (const k of Object.keys(state.pendingPayments).filter((k) => k.startsWith('sp-') && k !== r.ref).reverse()) {
        candidateIds.push(k);
      }
      let rem = amount;
      let ownBack = 0;
      let allowBack = 0;
      for (const cid of candidateIds) {
        if (rem <= 0) break;
        const rec = state.pendingPayments[cid];
        if (!rec) continue;
        const recChk = validatePendingPaymentRecord(rec, cid);
        if (!recChk.ok) continue;
        if (state.pendingPaymentTerminals?.[cid]) continue;
        const recOwnRef = Math.max(0, round2(Number(rec.ownRefunded) || 0));
        const recAllowRef = Math.max(0, round2(Number(rec.allowanceRefunded) || 0));
        const parentOwnAvail = Math.max(0, round2((rec.ownPaid || 0) - recOwnRef));
        const parentAllowAvail = Math.max(0, round2((rec.allowancePaid || 0) - recAllowRef));
        let availOwn = parentOwnAvail;
        let availAllow = parentAllowAvail;
        const hasShares = Boolean(rec.nightShares && typeof rec.nightShares === 'object' && Object.keys(rec.nightShares).length > 0);
        if (hasShares) {
          let sumOwn = 0;
          let sumAllow = 0;
          for (const sh of Object.values(rec.nightShares!)) {
            sumOwn += Math.max(0, round2((Number(sh.ownPaid) || 0) - (Number(sh.ownRefunded) || 0)));
            sumAllow += Math.max(0, round2((Number(sh.allowancePaid) || 0) - (Number(sh.allowanceRefunded) || 0)));
          }
          availOwn = Math.min(parentOwnAvail, round2(sumOwn));
          availAllow = Math.min(parentAllowAvail, round2(sumAllow));
        }
        const avail = round2(availOwn + availAllow);
        if (!(avail > 0)) continue;
        const take = Math.min(rem, avail);
        const split = resolveWalletRefund({
          origOwnPaid: availOwn,
          origAllowancePaid: availAllow,
          refundAmount: take,
        });
        if (!split.ok) continue;
        let nextShares: PendingPaymentRecord['nightShares'] | undefined;
        if (hasShares) {
          nextShares = JSON.parse(JSON.stringify(rec.nightShares));
          const alloc = applyNightShareRefundAllocation(nextShares, split.ownBack, split.allowBack);
          if (!alloc.ok) continue;
        }
        ownBack = round2(ownBack + split.ownBack);
        allowBack = round2(allowBack + split.allowBack);
        rec.ownRefunded = round2(recOwnRef + split.ownBack);
        rec.allowanceRefunded = round2(recAllowRef + split.allowBack);
        rec.totalRefunded = round2((Number(rec.totalRefunded) || 0) + split.ownBack + split.allowBack);
        rec.refundKeys = Array.from(new Set([...(rec.refundKeys ?? []), bizKey]));
        if (nextShares) rec.nightShares = nextShares;
        if (isPaymentFullyRefunded(rec)) recordPaymentTerminal(state, cid, rec, 'refunded', now.getTime());
        rem = round2(rem - take);
      }
      const actualRefund = round2(ownBack + allowBack);
      if (!(actualRefund > 0)) {
        state.spendApplied.push(id);
        settled.push({ id, status: 'rejected' });
        changed = true;
        continue;
      }
      if (ownBack > 0) creditWallet(state, ownBack, 'own', { countAsEarned: false });
      if (allowBack > 0) creditWallet(state, allowBack, 'allowance', { countAsEarned: false });
      state.money.spent = Math.max(0, round2((state.money.spent ?? 0) - actualRefund));
      const acc: WalletAccount = ownBack > 0 && allowBack > 0 ? 'mixed' : allowBack > 0 ? 'allowance' : 'own';
      state.spendApplied.push(id);
      settled.push({
        id,
        status: 'applied',
        paid: 0,
        refunded: actualRefund,
        ownRefunded: ownBack,
        allowanceRefunded: allowBack,
        account: acc,
        ownAfter: state.money.ownCash,
        allowanceAfter: state.money.allowanceCash,
      });
      state.processedRefundKeys = Array.from(new Set([...(state.processedRefundKeys ?? []), bizKey]));
      changed = true;
      const rNote = String(r?.note ?? '').slice(0, 60);
      remember(state, `${rNote || '行程退差价'}退回 ${actualRefund} 元。`, now);
      continue;
    }
    const terminal = state.pendingPaymentTerminals?.[id];
    if (terminal) {
      const durableChk = state.pendingPayments?.[id]
        ? validatePendingPaymentRecord(state.pendingPayments[id], id, amount)
        : null;
      if (durableChk && !durableChk.ok) continue;
      const termChk = validatePaymentTerminalAgainstCharge(terminal, { id, amount, channel: 'legacy_spend' });
      if (!termChk.ok) continue;
      state.spendApplied.push(id);
      done.add(id);
      settled.push({
        id, status: 'applied', paid: 0,
        ownPaid: termChk.ownPaid, allowancePaid: termChk.allowancePaid,
      });
      changed = true;
      continue;
    }
    const durableRec = state.pendingPayments?.[id];
    if (durableRec) {
      const ev = classifyDurablePendingPayment(durableRec, { amount, channel: 'legacy_spend', expectedId: id });
      if (ev.status === 'match') {
        if (isPaymentFullyRefunded(durableRec)) recordPaymentTerminal(state, id, durableRec, 'refunded', now.getTime());
        state.spendApplied.push(id);
        done.add(id);
        settled.push({
          id, status: 'applied', paid: 0,
          ownPaid: round2(durableRec.ownPaid), allowancePaid: round2(durableRec.allowancePaid),
        });
        changed = true;
        continue;
      }
      if (ev.status === 'conflict' || ev.status === 'unknown') continue;
    }
    const hasEffect = Boolean(r?.vitalsDelta || r?.fitnessDelta || r?.moodlet);
    if (r?.invalid || !Number.isFinite(amount) || amount < 0 || (amount === 0 && !hasEffect)) {
      state.spendApplied.push(id);
      settled.push({ id, status: 'rejected' });
      changed = true;
      continue;
    }
    reconcileExternalCashMutation(state.money);
    const totalAvail = round2((state.money.ownCash ?? 0) + (state.money.allowanceCash ?? 0));
    const pay = amount > 0 ? Math.min(amount, Math.max(0, Math.round(totalAvail))) : 0;
    if (r?.vitalsDelta) {
      for (const k of Object.keys(DECAY_PER_HOUR) as VitalKey[]) {
        const d = Number(r.vitalsDelta[k]);
        if (Number.isFinite(d) && d !== 0) {
          state.vitals[k] = clamp100(state.vitals[k] + d);
          if (d > 0 && state.vitals[k] >= LOW + 15 && state.nagged) {
            delete state.nagged[k];
            delete state.nagged[`crit:${k}`];
            delete state.nagged[`zero:${k}`];
          }
        }
      }
      if (state.vitals.social >= LOW) {
        state.moodlets = state.moodlets.filter((m) => m.source !== 'lonely');
      }
    }
    if (typeof r?.fitnessDelta === 'number' && Number.isFinite(r.fitnessDelta) && r.fitnessDelta !== 0) {
      let delta = r.fitnessDelta;
      if (delta > 0 && state.travelFit && /^抵达[（(](walk|bike)[)）]/.test(String(r.note ?? '').trim())) {
        delta = Math.max(0, Math.round((delta - state.travelFit.accrued) * 100) / 100);
        state.travelFit = undefined;
      }
      if (delta !== 0) {
        state.fitness = Math.max(FITNESS_MIN, Math.min(FITNESS_MAX, state.fitness + delta));
      }
      if (r.fitnessDelta >= 2) {
        const atMs = typeof r.at === 'string' ? Date.parse(r.at) : NaN;
        const stampIso = Number.isFinite(atMs) && atMs <= now.getTime()
          ? new Date(atMs).toISOString()
          : now.toISOString();
        state.workoutLastAt = stampIso;
      }
    }
    if (r?.moodlet && r.moodlet.text) {
      const hrs = Number.isFinite(r.moodlet.hours) && r.moodlet.hours > 0 ? r.moodlet.hours : 3;
      const kind: 'good' | 'bad' = r.moodlet.kind === 'bad' ? 'bad' : 'good';
      const noteKey = String(r.note ?? '').trim().slice(0, 30);
      const src = `journey:${noteKey || r.moodlet.text.slice(0, 30)}`;
      state.moodlets = state.moodlets.filter(
        (m) => m.source !== src && !(m.text === r.moodlet!.text && m.kind === kind),
      );
      state.moodlets.push({
        id: `m-${now.getTime().toString(36)}-${Math.random().toString(36).slice(2, 6)}`,
        source: src,
        text: r.moodlet.text,
        kind,
        expiresAt: new Date(now.getTime() + hrs * 3_600_000).toISOString(),
      });
      state.moodFacets = applyMoodFacetDelta(
        state.moodFacets ?? defaultMoodFacets(),
        kind === 'good' ? { cozy: 4, gloom: -3, pride: 2 } : { gloom: 5, fatigue: 3 },
      );
      const hbSpend = state.homeDecor
        ? computeHomePassiveBonuses(state.homeDecor, undefined, { atHome: spendStrictHome })
        : null;
      state.mood = computeTotalMood(state.moodFacets, {
        comfortTitleBonus: hbSpend?.comfortTitleMoodBonus ?? 0,
        cabinetBonus: hbSpend?.cabinetMoodBonus ?? 0,
        neighborCollectionBonus: hbSpend?.neighborCollectionBonus ?? 0,
      });
    }
    const deb = pay > 0 ? debitWallet(state, { amount: pay, scope: 'basic_living' }) : null;
    if (pay > 0 && deb && deb.ok) {
      state.pendingPayments = state.pendingPayments ?? {};
      state.pendingPayments[id] = {
        id,
        kind: 'spend',
        scope: 'basic_living',
        source: 'legacy_spend',
        ownPaid: Math.abs(deb.ownDelta),
        allowancePaid: Math.abs(deb.allowanceDelta),
        ownRefunded: 0,
        allowanceRefunded: 0,
        totalRefunded: 0,
        refundKeys: [],
        atMs: now.getTime(),
      };
      const pKeys = Object.keys(state.pendingPayments);
      if (pKeys.length > 120) {
        let excess = pKeys.length - 120;
        for (const k of pKeys) {
          if (excess <= 0) break;
          const rec = state.pendingPayments[k];
          if (!rec) continue;
          const remOwn = Math.max(0, round2((rec.ownPaid || 0) - (Number(rec.ownRefunded) || 0)));
          const remAllow = Math.max(0, round2((rec.allowancePaid || 0) - (Number(rec.allowanceRefunded) || 0)));
          const hasRemaining = remOwn + remAllow > 0.005;
          const hasActiveTrip = Boolean(rec.tripId) || (rec.refundKeys?.length ?? 0) > 0 && (Number(rec.totalRefunded) || 0) < round2((rec.ownPaid || 0) + (rec.allowancePaid || 0));
          if (hasRemaining || hasActiveTrip) continue;
          markFullyRefundedTerminal(state, k, rec, now.getTime());
          delete state.pendingPayments[k];
          excess -= 1;
        }
      }
    }
    state.spendApplied.push(id);
    settled.push({
      id,
      status: 'applied',
      ...(pay > 0 && deb && deb.ok
        ? {
            paid: pay,
            account: deb.account,
            ownPaid: Math.abs(deb.ownDelta),
            allowancePaid: Math.abs(deb.allowanceDelta),
            ownAfter: deb.ownAfter,
            allowanceAfter: deb.allowanceAfter,
          }
        : { paid: 0 }),
    });
    changed = true;
    const note = String(r?.note ?? '').slice(0, 60);
    if (pay < amount) {
      remember(state, `${note || '旅行的花销'}没付清，还差 ${amount - pay} 元。`, now);
    } else if (amount > 0 && note) {
      remember(state, `${note}花了 ${amount} 元。`, now);
    }
  }

  state.spendApplied = state.spendApplied.slice(-120);
  if (state.spendRejectedReasons) {
    const kept = new Set(state.spendApplied);
    for (const rid of Object.keys(state.spendRejectedReasons)) {
      if (!kept.has(rid)) delete state.spendRejectedReasons[rid];
    }
  }
  if (changed && !Number.isFinite(Date.parse(state.updatedAt))) {
    state.updatedAt = now.toISOString();
  }
  return { settled, changed };
}

/* ------------------------------------------------------------------ */
/* 他来过没有                                                          */
/* ------------------------------------------------------------------ */

export type VisitResult = 'new-day' | 'same-day';

/**
 * 记一次「他来过」。
 *
 * ## 为什么这件事值得单独一个函数
 *
 * 「她记得你哪天来过」是关系账里最轻、也最先见效的一条（方案 §6.2）。
 * 它需要一个**只记时间、不记内容**的通道 —— 内容归宿主的记忆系统管，
 * 生活层碰了就越界了。
 *
 * ## 判据是「会话文件变了」，不是「他说了几句」
 *
 * 会话文件里也有她自己的回复，而且一轮对话会写好几行。
 * **数不清楚的东西就不数** —— 所以这里只记「哪天、第一次、最后一次」，
 * 不记条数。写一个「他说了 7 句」而实际是他的 3 句加她的 4 句，那是编。
 */
export function noteVisit(state: LifeState, now: Date): VisitResult {
  const date = localDateKey(now);
  const hit = state.presence.find((p) => p.date === date);
  if (hit) {
    hit.lastAt = now.toISOString();
    return 'same-day';
  }
  state.presence.push({
    date,
    firstAt: now.toISOString(),
    lastAt: now.toISOString(),
    note: '',
  });
  /* 留 60 天。再长就不是「记得你来过」，是一份考勤表。 */
  if (state.presence.length > 60) state.presence = state.presence.slice(-60);
  return 'new-day';
}

/** 他这几天来过几次 —— 给她说话用的口径。 */
export function recentVisits(state: LifeState, now: Date, days = 7): number {
  const span = Math.max(1, Math.floor(days));
  const from = new Date(now.getTime() - (span - 1) * 86_400_000);
  const cut = localDateKey(from);
  const today = localDateKey(now);
  return state.presence.filter((p) => p.date >= cut && p.date <= today).length;
}

/**
 * 攒够了、但还没办的目标。
 *
 * ## 为什么不在这里直接帮她搬
 *
 * 「攒够 5200 就搬到新小区」是**她自己的目标**。代码替她执行，那这个目标
 * 就不再是她的决定了 —— 它变成一个定时器。
 *
 * 所以这一层只回答「钱够了没有」，**搬不搬由她判断**：
 * 户型可能不合适、可能想再攒点买下来、可能这阵子不想折腾。
 * 这些理由代码都不知道，只有她（和她的模型）知道。
 *
 * 调用方拿到结果后只该做一件事：**告诉她「攒够了」**，然后等她自己动。
 */
export function readyGoals(state: LifeState): Goal[] {
  /* 换家目标「攒够了」只看自有资金：零花钱不能触发假达标（单 17）。 */
  const own = state.money.ownCash ?? state.money.cash;
  return state.goals.filter((g) => !g.done && g.need > 0 && own >= g.need);
}

/**
 * 识别一条目标是不是住房目标、指向哪一档（单 45）。
 * 历史裸 `g-home` 先按文案里的档位名认，再按押金数额推断；其他目标一律 null。
 */
export function resolveHomeGoalTier(g: Goal): HomeTier | null {
  if (!g || typeof g.id !== 'string') return null;
  if (g.id.startsWith('g-home-')) {
    const suffix = g.id.slice('g-home-'.length) as HomeTier;
    return TIER_ORDER.includes(suffix) ? suffix : null;
  }
  if (g.id !== 'g-home') return null;
  const what = String(g.what ?? '');
  for (const tier of ['villa', 'new', 'old', 'urban-village'] as const) {
    if (what.includes(HOME_TIER_LABEL[tier])) return tier;
  }
  const need = Number(g.need);
  if (Number.isFinite(need)) {
    if (need >= HOME_TIER_COST.villa * MOVING_DEPOSIT_MONTHS) return 'villa';
    if (need >= HOME_TIER_COST.new * MOVING_DEPOSIT_MONTHS) return 'new';
    if (need >= HOME_TIER_COST.old * MOVING_DEPOSIT_MONTHS) return 'old';
  }
  return 'new';
}

const GOAL_WHAT_MAX = 80;
const GOAL_MAX_COUNT = 8;
const GOAL_COST_MAX = 100_000_000;

function goalId(state: LifeState, now: Date): string {
  const used = new Set(state.goals.map((g) => g.id));
  for (;;) {
    const id = `g-${now.getTime().toString(36)}-${Math.random().toString(36).slice(2, 6)}`;
    if (!used.has(id)) return id;
  }
}

function readGoalCost(raw: unknown): { ok: true; value: number } | { ok: false } {
  if (raw === undefined || raw === null) return { ok: true, value: 0 };
  if (typeof raw !== 'number' || !Number.isFinite(raw) || raw < 0 || raw > GOAL_COST_MAX) return { ok: false };
  return { ok: true, value: raw };
}

function readGoalText(raw: unknown): string | null {
  if (typeof raw !== 'string') return null;
  const text = raw.trim();
  if (!text || Array.from(text).length > GOAL_WHAT_MAX) return null;
  return text;
}

function matchGoalForAction(state: LifeState, raw: Record<string, unknown>): { ok: true; goal: Goal } | { ok: false; text: string } {
  const id = typeof raw.id === 'string' ? raw.id.trim() : '';
  if (id) {
    const hit = state.goals.find((g) => g.id === id);
    return hit ? { ok: true, goal: hit } : { ok: false, text: `没找到编号为「${id}」的长期目标。` };
  }
  const what = typeof raw.what === 'string' ? raw.what.trim() : '';
  if (!what) return { ok: false, text: '请用 id 指定要操作的目标，或提供完整的目标内容。' };
  const hits = state.goals.filter((g) => g.what === what);
  if (!hits.length) return { ok: false, text: `没找到内容为「${what}」的长期目标。` };
  if (hits.length > 1) return { ok: false, text: `有 ${hits.length} 条内容相同的目标「${what}」，请用 id 指定。` };
  return { ok: true, goal: hits[0]! };
}

export interface GoalIntentResult {
  ok: boolean;
  action?: 'list' | 'add' | 'done' | 'drop' | 'replace';
  text: string;
  id?: string;
  goal?: Goal;
}

/** life_intent(topic="goal") 与面板目标按钮共用的纯状态函数（非法/歧义零写入）。 */
export function applyGoalIntent(state: LifeState, rawArgs: unknown, now: Date): GoalIntentResult {
  const raw = (rawArgs && typeof rawArgs === 'object' ? rawArgs : {}) as Record<string, unknown>;
  const rawAction = typeof raw.action === 'string' ? raw.action.trim().toLowerCase() : '';
  if (rawAction && !['list', 'add', 'done', 'drop', 'replace'].includes(rawAction)) {
    return { ok: false, text: '目标操作只支持：list / add / done / drop / replace。' };
  }
  const action = (rawAction || (raw.done === true ? 'done' : raw.drop === true ? 'drop' : 'list')) as GoalIntentResult['action'] & string;
  const own = state.money.ownCash ?? state.money.cash;
  const formatList = (): GoalIntentResult => {
    const lines = state.goals.map((g) => {
      const status = g.done
        ? '已达成'
        : g.need > 0
          ? `自有资金 ${Math.round(own * 100) / 100}/${g.need}${own >= g.need ? '（已攒够）' : `（还差 ${Math.round((g.need - own) * 100) / 100}）`}`
          : '非金钱目标（进行中）';
      return `- ${g.id}：「${g.what}」 ${status}`;
    });
    return {
      ok: true,
      action: 'list',
      text: lines.length ? `长期目标（${lines.length} 条）：\n${lines.join('\n')}` : '当前还没有长期目标。',
    };
  };
  if (action === 'list') return formatList();
  if (action === 'add') {
    const what = readGoalText(raw.what);
    if (!what) return { ok: false, text: `目标内容需要是 1–${GOAL_WHAT_MAX} 字的文字。` };
    const cost = readGoalCost(raw.cost);
    if (!cost.ok) return { ok: false, text: `目标金额需要是 0 到 ${GOAL_COST_MAX} 的有限非负数。` };
    if (state.goals.length >= GOAL_MAX_COUNT) return { ok: false, text: `长期目标最多 ${GOAL_MAX_COUNT} 条，先删掉或替换一条再加。` };
    const goal: Goal = { id: goalId(state, now), what, need: cost.value, since: now.toISOString() };
    state.goals.push(goal);
    return { ok: true, action: 'add', id: goal.id, goal, text: `已添加长期目标「${what}」(${goal.id})${goal.need > 0 ? `，目标 ${goal.need} 元` : '（非金钱目标）'}。` };
  }
  if (action === 'done') {
    const m = matchGoalForAction(state, raw);
    if (!m.ok) return { ok: false, text: m.text };
    const g = m.goal;
    if (!g.done) {
      g.done = true;
      remember(state, `目标达成了：${g.what}。`, now);
      if (state.nagged) delete state.nagged['goal:' + g.id];
    }
    return { ok: true, action: 'done', id: g.id, goal: g, text: `已把目标「${g.what}」(${g.id})标记为达成。` };
  }
  if (action === 'drop') {
    const m = matchGoalForAction(state, raw);
    if (!m.ok) return { ok: false, text: m.text };
    const g = m.goal;
    const wasHome = resolveHomeGoalTier(g) !== null;
    state.goals = state.goals.filter((x) => x !== g);
    if (state.nagged) delete state.nagged['goal:' + g.id];
    if (wasHome || state.goals.length === 0) state.suppressAutoHomeGoal = true;
    return { ok: true, action: 'drop', id: g.id, goal: g, text: `已删除长期目标「${g.what}」(${g.id})。` };
  }
  const id = typeof raw.id === 'string' ? raw.id.trim() : '';
  if (!id) return { ok: false, text: '替换目标必须提供原目标编号 id。' };
  const target = state.goals.find((g) => g.id === id);
  if (!target) return { ok: false, text: `没找到编号为「${id}」的长期目标。` };
  const what = readGoalText(raw.what);
  if (!what) return { ok: false, text: `新目标内容需要是 1–${GOAL_WHAT_MAX} 字的文字。` };
  const cost = readGoalCost(raw.cost);
  if (!cost.ok) return { ok: false, text: `目标金额需要是 0 到 ${GOAL_COST_MAX} 的有限非负数。` };
  const wasHome = resolveHomeGoalTier(target) !== null;
  const oldId = target.id;
  if (state.nagged) delete state.nagged['goal:' + oldId];
  target.what = what;
  target.need = cost.value;
  target.done = false;
  if (wasHome) {
    target.id = goalId(state, now);
    state.suppressAutoHomeGoal = true;
  }
  return { ok: true, action: 'replace', id: target.id, goal: target, text: `已把目标 (${oldId})替换为「${what}」(${target.id})${target.need > 0 ? `，目标 ${target.need} 元` : '（非金钱目标）'}。` };
}

/**
 * 往 tellable 池子里放一条。
 *
 * **上限 20 条，满了丢最旧的。** 它不是日志，是「她可以拿出来说的事」。
 * 攒到两百条的时候，她说话会开始随机抽一条讲过八百遍的旧事 ——
 * 那比没有素材更像复读机。
 */
export function remember(state: LifeState, text: string, now: Date, opts?: { safeTemplate?: boolean }): void {
  const t = String(text || '').trim();
  if (!t) return;
  const id = `t-${now.getTime().toString(36)}-${Math.random().toString(36).slice(2, 6)}`;
  state.tellable.push({ id, text: t, at: now.toISOString(), said: false, safeTemplate: opts?.safeTemplate !== false });
  if (state.tellable.length > 20) state.tellable = state.tellable.slice(-20);
}

/* ------------------------------------------------------------------ */
/* 搬家                                                                */
/* ------------------------------------------------------------------ */

export interface MoveQuote {
  tier: HomeTier;
  label: string;
  monthly: number;
  baseMonthly: number;
  rentMult: number;
  /** 一次性押金。老房子的押金**不退**，所以实际要准备的是这个数。 */
  deposit: number;
  ok: boolean;
  canAfford: boolean;
  /** 还差多少。够了是 0。 */
  short: number;
  /** 这一档住处自带几个种植槽。 */
  farmSlots: number;
}

/**
 * 搬去某一档要多少钱。
 *
 * 单独拆出来是因为**面板要在按之前就把价说清**。让人点一下才知道
 * 「钱不够」，比在旁边写着「还差 1800」难受得多。
 */
export function quoteMove(state: LifeState, tier: HomeTier, rentMult = 1): MoveQuote {
  reconcileExternalCashMutation(state.money);
  const m = clampRentMult(rentMult);
  const baseMonthly = HOME_TIER_COST[tier];
  const monthly = effectiveHomeMonthly(tier, m);
  const deposit = monthly * MOVING_DEPOSIT_MONTHS;
  const ownAvail = state.money.ownCash ?? state.money.cash;
  const short = Math.max(0, deposit - ownAvail);
  return {
    tier,
    label: HOME_TIER_LABEL[tier],
    monthly,
    baseMonthly,
    rentMult: m,
    deposit,
    ok: short === 0,
    canAfford: short === 0,
    short,
    farmSlots: homeFarmSlots(tier),
  };
}

export interface MoveResult {
  ok: boolean;
  reason?: string;
  from: HomeTier;
  to: HomeTier;
  deposit: number;
  cash: number;
}

/**
 * 搬家。
 *
 * ## 老房子的押金不退
 *
 * 不是刻薄，是这件事该有代价：走的时候要结清水电、赔墙上那几颗钉子。
 * 押金能全额拿回来的话，搬家就没有成本，她会一个月搬八次 ——
 * 而「住哪儿」就不是一个决定了。
 *
 * ## 为什么允许往低处搬
 *
 * 钱紧的时候搬回城中村是**唯一能自救的动作**。只允许往上走，
 * 那余额见底那天她就彻底没路了（这就是上一版「将就吃一口」解决的同一个问题）。
 *
 * ## 租的搬过去还是租的
 *
 * `tenure` 不变。买房是另一件事（要一次付两年租金当房价），一期不做 ——
 * 半做的话会出现「她买了房，但我们没算过房价和月供」这种半截状态。
 */
export function applyMove(state: LifeState, tier: HomeTier, now: Date, rentMult = 1, inTrip?: boolean, strictHome?: boolean, wakeHm?: string): MoveResult {
  reconcileExternalCashMutation(state.money);
  if (isBusy(state, now)) {
    return {
      ok: false,
      reason: busyRefusal(state, now, '搬家', wakeHm ? { wakeHm } : undefined),
      from: state.home.tier, to: tier, deposit: 0, cash: state.money.cash,
    };
  }
  const sickR = sickRefusal(state, now, '出门搬家', inTrip);
  if (sickR) {
    return { ok: false, reason: sickR, from: state.home.tier, to: tier, deposit: 0, cash: state.money.cash };
  }
  const from = state.home.tier;
  if (tier === from) {
    return {
      ok: false,
      reason: `你已经住在${HOME_TIER_LABEL[from]}了。`,
      from, to: tier, deposit: 0, cash: state.money.cash,
    };
  }
  const q = quoteMove(state, tier, rentMult);
  if (!q.ok) {
    const coveredByGoal = state.goals.some((g) => !g.done && g.what.includes(q.label));
    if (!coveredByGoal) {
      noteAutoWant(
        state,
        { what: `搬到${q.label}（押金 ¥${q.deposit}）`, kind: 'thing', scale: 'big', note: '攒押金搬家' },
        now,
        `搬到${q.label}`,
      );
    }
    return {
      ok: false,
      reason: `搬去${q.label}要押两个月 ${q.deposit} 元（仅限自有资金 ownCash），当前自有资金只有 ${Math.round(state.money.ownCash ?? state.money.cash)} 元，还差 ${q.short} 元。`,
      from, to: tier, deposit: q.deposit, cash: state.money.cash,
    };
  }

  debitWallet(state, { amount: q.deposit, scope: 'own_only' });
  state.home.tier = tier;
  state.home.monthly = q.monthly;
  state.home.since = now.toISOString();
  clearMatchingWantAndPending(state, [`搬到${q.label}`]);

  /*
   * 搬到位的目标标成达成：只有搬进档位 >= 目标指向档位才算达成（降档搬家绝不误标完成）。
   */
  for (const g of state.goals) {
    if (g.done) continue;
    const targetTier = resolveHomeGoalTier(g);
    if (!targetTier) continue;
    if (TIER_ORDER.indexOf(tier) >= TIER_ORDER.indexOf(targetTier)) {
      g.done = true;
      remember(state, `目标达成了：${g.what}。`, now);
      if (state.nagged) delete state.nagged['goal:' + g.id];
    }
  }

  state.moodFacets = applyMoodFacetDelta(state.moodFacets ?? defaultMoodFacets(), { pride: 10, cozy: 8, gloom: -6 });
  const hbMove = state.homeDecor ? computeHomePassiveBonuses(state.homeDecor, undefined, { atHome: strictHome !== false }) : null;
  state.mood = computeTotalMood(state.moodFacets, {
    comfortTitleBonus: hbMove?.comfortTitleMoodBonus ?? 0,
    cabinetBonus: hbMove?.cabinetMoodBonus ?? 0,
    neighborCollectionBonus: hbMove?.neighborCollectionBonus ?? 0,
  });

  remember(state, `搬到${q.label}了。`, now);
  state.updatedAt = now.toISOString();
  return { ok: true, from, to: tier, deposit: q.deposit, cash: state.money.cash };
}

export interface StreetMoveResult {
  ok: boolean;
  reason?: string;
  from: string;
  to: string;
  profile?: StreetProfile | null;
}

/** 搬到同一座城市的其他街道：不收押金，切街后清空当日报到记录以便向 `/town/join` 同步更新。 */
export function applyStreetMove(
  state: LifeState,
  street: string,
  streets: readonly string[],
  now: Date,
  profile?: StreetProfile | null,
  inTrip?: boolean,
  wakeHm?: string,
): StreetMoveResult {
  const target = String(street || '').trim();
  const from = state.street || state.home.street || '';
  if (isBusy(state, now)) {
    return { ok: false, reason: busyRefusal(state, now, '换条街搬家', wakeHm ? { wakeHm } : undefined), from, to: target };
  }
  const sickR = sickRefusal(state, now, '出门换街搬家', inTrip);
  if (sickR) {
    return { ok: false, reason: sickR, from, to: target };
  }
  const valid = streets.map((s) => s.trim()).filter(Boolean);
  if (!valid.length) {
    return { ok: false, reason: '当前城市还没有划分具体街道，暂时没法换街。', from, to: target };
  }
  if (!target || !valid.includes(target)) {
    return { ok: false, reason: `本城没有「${target || '（空）'}」这条街。能搬去的街道：${valid.join(' / ')}。`, from, to: target };
  }
  if (target === from) {
    return { ok: false, reason: `你已经住在${target}了。`, from, to: target };
  }
  state.street = target;
  state.home.street = target;
  state.lastJoinedTownAt = '';
  state.hubJoinedKey = '';
  const modTxt = formatStreetMods(profile?.mods);
  remember(state, `搬到本城的${target}住了${modTxt ? `（${modTxt}）` : ''}。`, now);
  state.updatedAt = now.toISOString();
  return { ok: true, from, to: target, profile };
}

/* ------------------------------------------------------------------ */
/* 读数：给提示词和面板用的那一份「现状」                                 */
/* ------------------------------------------------------------------ */

export interface Snapshot {
  vitals: Vitals;
  home: Home;
  job: Job;
  money: Money;
  goals: Goal[];
  /** 低于 LOW 的那几条，按缺得最狠的排前面。 */
  low: { key: VitalKey; value: number; label: string }[];
  conditions: Condition[];
  moodlets: Moodlet[];
  moodEffect: MoodEffectSummary;
  habits: Habit[];
  watches: Watch[];
  wants: Want[];
  /** 还没说出去的、最近那几条。 */
  unsaid: Tellable[];
  pending: Pending[];
  /** 说好了还没到期的。 */
  pledges: Pledge[];
  /** 到期没做的承诺 —— 她欠着的。 */
  overdue: Pledge[];
  /** 7 天内他来过几天。 */
  visitedDays: number;
  gifts: Gift[];
  weather: WeatherInfo;
  /** 她在睡的话，这里给出「还有多久」和「醒来精力大约多少」。
   * 醒着是 null —— **不写 `{ asleep: false }`**：面板里一个恒为真的字段容易被当成开关。
   */
  asleep: {
    hoursLeft: number;
    minutesLeft?: number;
    totalHours?: number;
    progress?: number;
    from?: string;
    until?: string;
    energyAtWake: number;
    /** 睡眠段五维每秒净速，与 advance() 同源；面板据此实时外推。 */
    vitalRatesPerSec?: VitalRatesPerSec;
  } | null;
  /** 正在进行的动作或上班（非睡眠时也有）。 */
  activity: {
    kind: 'act' | 'work';
    id: string;
    label: string;
    minutesLeft: number;
    totalMinutes: number;
    progress: number;
    from?: string;
    until?: string;
    knowPerMin?: number;
    fitPerMin?: number;
    gainLabel?: string;
    gainTotal?: number;
    gainPerSec?: number;
    /** 活动段五维每秒净速，与 advance() 同源；面板据此实时外推。 */
    vitalRatesPerSec?: VitalRatesPerSec;
  } | null;
  /** 见识（0–100）。考证的通过率由它决定。**不是第六条需求** —— 它只增不减。 */
  knowledge: number;
  /** 体质（0–100）。运动、体力活与旅途步行/骑行提升，加快精力恢复速度并抗疲劳。 */
  fitness: number;
  /** 八大领域熟练度（0–100）。 */
  skills: Partial<Record<SkillDomain, number>>;
  /** 各领域培训次数。 */
  trained: Partial<Record<SkillDomain, number>>;
  /** 已购置的装备/轻载具 id。 */
  gear: string[];
  /** G 类轻载具当前跑单状态。 */
  shift: ShiftState | null;
  /** 当前二十四节气。 */
  solarTerm: SolarTermInfo;
  /** 当前兰州街巷公共时段（南滨河路/张掖路/雁滩路周末）。 */
  streetWindow: StreetWindow | null;
  /** 是否有早市新鲜蔬果下厨加成。 */
  freshVeg: boolean;
  /** 菜园种植槽、租地情况与各槽进度。 */
  farm: {
    homeSlots: number;
    leased: boolean;
    leasedSlots: number;
    leasedMonthly: number;
    totalSlots: number;
    usedSlots: number;
    readyCount: number;
    plots: FarmPlotView[];
  };
  /** 动物养殖栏位（鸡舍/牛棚/鱼塘）、农牧场租约与各栏进度。 */
  ranch: {
    homeSlots: Record<AnimalGroup, number>;
    leased: boolean;
    leasedSlots: Record<AnimalGroup, number>;
    leasedMonthly: number;
    totalSlots: Record<AnimalGroup, number>;
    usedSlots: Record<AnimalGroup, number>;
    collectableCount: number;
    readyHarvestCount: number;
    pens: RanchPenView[];
  };
  /** 农牧帮手雇佣状态与最近代管报告。 */
  farmHelper: FarmHelperState;
  /** 食材储物篮囤货明细。 */
  pantry: PantryItem[];
  /** 最近农牧收成记录（按时间倒序，最多 15 笔，含中文品质与来源）。 */
  recentHarvests: RecentHarvestRecord[];
  /** 已做好的成品菜格明细。 */
  cookedDishes: CookedDishItem[];
  /** 工作产出物仓库。 */
  workOutputs: WorkOutputItem[];
  /** 当前是否处于感冒/过劳闭门静养期。 */
  houseboundSick: { id: string; until: string; hoursLeft: number; text: string } | null;
  /** 生病每日照料状态与可用照料项。 */
  sickCare: {
    todayCount: number;
    dailyCap: number;
    remainingToday: number;
    options: readonly CareItemDef[];
    recent: SickCareRecord[];
  };
  /** 本地摆摊本钱与单价台账。 */
  stallRecords: StallRecord[];
  /** 当前市集摊位档位（免费 3 格 / 黄金 6 格 / 旗舰 10 格）。 */
  stallBooth: {
    tier: StallBoothTier;
    label: string;
    maxSlots: number;
    expiresAt: string;
    daysLeft: number;
    tiers: readonly StallBoothTierDef[];
  };
  /** 已买装备累计使用次数。 */
  equipUsage: Record<string, number>;
  /** 待缴费检修的装备/载具 key。 */
  equipPendingMaintain: string[];
  /** 随身城市特产背包。 */
  specialties: SpecialtyBagItem[];
  /** 首页只读公告栏（v1.8.x）。 */
  noticeBoard: NoticeBoardItem[];
  /** 在途待续期证书。 */
  certExpiredPendingRenew: Record<string, { expiredAt: string; fee: number }>;
  /** 旅途小额手信零花钱累计额度。 */
  tripSouvenirAllowanceUsed: Record<string, number>;
  /** 六大学识点数系统。 */
  knowledgeSystem: KnowledgeSystemState;
  /** 五维细分心情。 */
  moodFacets: MoodFacets;
  /** 兼容标量总心情。 */
  mood: number;
  /** 作息软节律配置。 */
  rhythmPrefs: RhythmPrefs;
  /** 五分区家居装饰状态。 */
  homeDecor: HomeDecorState;
  /** 单 22：居家旅行陈列角当前上架件与槽位信息。 */
  travelDisplaySlots?: TravelDisplayEntry[];
  travelDisplaySlotInfo?: { unlocked: number; used: number; max: number; collected: number };
  lastGiftPhotoTripKey?: string;
  /** 差异化工作周期进度（自然日闭区间 + 兼容毫秒边界）。 */
  jobCycleProgress: Record<string, JobCycleProgressEntry>;
  /** 最近达标发奖记录（双键分离防重与当日喜报）。 */
  jobCycleLastAwarded: Record<string, JobCycleLastAwardedEntry>;
  /** 后端统一的宿主机本地自然日键（YYYY-MM-DD）。 */
  cycleTodayKey: string;
  /** 派生周期奖励计时视图（已按紧急度排序并滤除过期项）。 */
  jobCycleViews: JobCycleViewItem[];
  /** 当日刚达标且暂无新开周期的喜报条目。 */
  jobCycleAwardedToday: JobCycleAwardedTodayItem[];
  /** 是否已持有至少一张带周期奖的执业证书。 */
  hasCycleCert: boolean;
  /** 当前生效的工坊制品 Buff。 */
  activeItemBuffs: Array<ActiveItemBuff & { remainingHours: number }>;
  /** 单 23：当前生效的膳食点数调和正餐（只读展示配点与余时）。 */
  activeMealBuff: (ActiveMealBuff & { remainingHours: number }) | null;
  /** 合并后受硬上限钳制的被动加成。 */
  effectivePassives: {
    decayRelief: number;
    loadRelief: number;
    knowledgeEfficiency: number;
    craftQualityBonus: number;
    moodBuffer: number;
    moodRecoveryBonus?: number;
    travelDisplayMemoryBonus?: number;
    caps: { decayRelief: number; loadRelief: number; knowledgeEfficiency: number; craftQualityBonus: number; moodBuffer: number };
  };
  /** 跑步锻炼冷却截止时间与剩余分钟（4 小时冷却）。 */
  workoutCooldownUntil?: string;
  workoutCooldownMinutes?: number;
  /** 在途步行/骑行实时锻炼提示。 */
  travelWorkout?: {
    mode: 'walk' | 'bike';
    label: string;
    ratePerHour: number;
    gainPerSec: number;
    accrued: number;
    cap: number;
  } | null;
}

export interface WeatherInfo {
  sky: WeatherSky;
  seasonNote: string;
  solarTerm?: string;
  source?: string;
  rawWeather?: string;
  temperature?: number;
  external?: boolean;
}

const VALID_SKIES = new Set<WeatherSky>(['晴', '多云', '小雨', '起风']);

/**
 * 确定性本地天气与兰州物候（§6.6 ③ & §4.19 二十四节气）：同一天同一个时段大家看到一样。
 * 传入 `override` 时只替换 `sky`（并附带可选温度/来源说明），`seasonNote` 与 `solarTerm` 保持本地节气逻辑。
 */
export function weatherOf(city: string, now: Date, override?: ExternalWeatherOverride | null): WeatherInfo {
  const key = `${city || '兰州'}-${localDateKey(now)}-${Math.floor(now.getHours() / 8)}`;
  let h = 0;
  for (let i = 0; i < key.length; i++) h = (h * 31 + key.charCodeAt(i)) >>> 0;
  const skies: WeatherSky[] = ['晴', '多云', '晴', '小雨', '起风', '多云'];
  const useExt = Boolean(override && VALID_SKIES.has(override.sky));
  const sky: WeatherSky = useExt ? override!.sky : skies[h % skies.length];
  const term = solarTermOf(now);
  const termLabel = `节气·${term.name}`;
  const seasonNote = sky === '小雨'
    ? `${termLabel}（小雨），${term.note}`
    : `${termLabel} · ${term.note}`;
  if (!useExt) return { sky, seasonNote, solarTerm: term.name };
  return {
    sky,
    seasonNote,
    solarTerm: term.name,
    external: true,
    ...(override!.source ? { source: override!.source } : {}),
    ...(override!.rawWeather ? { rawWeather: override!.rawWeather } : {}),
    ...(typeof override!.temperature === 'number' && Number.isFinite(override!.temperature)
      ? { temperature: override!.temperature }
      : {}),
  };
}

/** 他伸手给她留一样东西（一天最多一件，不进金额、不刷好感数值）。 */
export interface GiftResult {
  ok: boolean;
  reason?: string;
  gift?: Gift;
}

export function applyGift(
  state: LifeState,
  what: string,
  from: string,
  now: Date,
  atHome = true,
): GiftResult {
  const text = String(what || '').trim().slice(0, 60);
  if (!text) return { ok: false, reason: '没写是什么东西。' };
  const today = localDateKey(now);
  const already = state.gifts.some((g) => localDateKey(new Date(g.at)) === today);
  if (already) {
    return { ok: false, reason: '今天已经留过一样东西了，一天最多一件。' };
  }
  const gift: Gift = {
    id: `gift-${now.getTime().toString(36)}-${Math.random().toString(36).slice(2, 6)}`,
    what: text,
    from: String(from || '对方').trim() || '对方',
    at: now.toISOString(),
  };
  state.gifts.push(gift);
  if (state.gifts.length > 30) state.gifts = state.gifts.slice(-30);
  state.moodlets = state.moodlets.filter((m) => m.source !== 'gift');
  state.moodlets.push({
    id: `m-g-${now.getTime().toString(36)}`,
    source: 'gift',
    text: `收到对方留下的「${text}」`,
    kind: 'good',
    expiresAt: new Date(now.getTime() + 6 * 3_600_000).toISOString(),
  });
  if (state.moodFacets) {
    const gloomy = state.moodFacets.gloom >= 55;
    state.moodFacets = applyMoodFacetDelta(state.moodFacets, gloomy ? { cozy: 6, gloom: -12 } : { cozy: 4, gloom: -6 });
    state.mood = computeTotalMood(state.moodFacets, computeMoodBaselineOpts(state, atHome));
  }
  remember(state, `对方留下了一样东西：${text}。`, now);
  state.updatedAt = now.toISOString();
  return { ok: true, gift };
}

/** 原子追加一笔账本流水到 life-ledger.jsonl（v2 委托，按 id 去重）。 */
export function appendLedger(dataDir: string, entry: LedgerEntry): boolean {
  return appendLedgerV2(dataDir, {
    id: entry.id,
    ts: entry.ts,
    kind: entry.kind,
    amount: entry.amount,
    source: entry.source,
    payee: entry.payee,
    note: entry.note,
    account: 'own',
  });
}

/** 读取最近 N 笔流水（倒序，最新的在前）。 */
export function readLedger(dataDir: string, limit = 30, bankOwner?: string): LedgerEntry[] {
  return readLedgerV2(dataDir, limit, bankOwner).reverse().map((r) => ({
    id: r.id,
    ts: r.ts,
    kind: r.kind,
    amount: r.amount,
    source: r.source,
    ...(r.payee ? { payee: r.payee } : {}),
    ...(r.note ? { note: r.note } : {}),
  }));
}

/** 本地街巷当日确定性物价表前 3 项（含早晚市折扣与四级城景路由）。 */
export function marketPrices(now: Date, city?: CitySceneContext, opts?: CitySceneOptions): MarketItem[] {
  return marketCatalogOf(now, localDateKey(now), city, opts).slice(0, 3);
}

/** 完整街巷市集目录（含四级城景路由、节气时令货与当地特产）。 */
export function fullMarketPrices(now: Date, city?: CitySceneContext, opts?: CitySceneOptions): MarketItem[] {
  return marketCatalogOf(now, localDateKey(now), city, opts);
}

export const VITAL_LABEL: Record<VitalKey, string> = {
  food: '饱腹',
  energy: '精力',
  clean: '清爽',
  fun: '娱乐',
  social: '社交',
};

export function snapshot(
  state: LifeState,
  now: Date,
  weatherOverride?: ExternalWeatherOverride | null,
  city?: CitySceneContext & { modeId?: string; phase?: string },
  opts?: {
    sceneOpts?: CitySceneOptions;
    modeId?: string;
    extraFurniture?: readonly HomeDecorItemDef[];
    extraJobs?: readonly JobDef[];
    strictHome?: boolean;
    /** 与 advance() 同源的只读睡眠视图；用于 P1_travel 净速仲裁，绝不用 phase 近似。 */
    journeySleep?: JourneySleepViewLike;
    /** 住店房型，决定 hotelSleepBonus / hotel tier relief，与 advance() 同源。 */
    hotelTier?: AdvanceExt['hotelTier'];
    /** 街道倍率，与 advance() 同口径：仅严格居家生效。 */
    streetMods?: AdvanceExt['streetMods'];
  },
): Snapshot {
  const low = (Object.keys(state.vitals) as VitalKey[])
    .filter((k) => state.vitals[k] < LOW)
    .map((k) => ({ key: k, value: Math.round(state.vitals[k]), label: VITAL_LABEL[k] }))
    .sort((a, b) => a.value - b.value);

  /*
   * 「她还在睡吗」得进快照。
   *
   * 不进的话，`life_status` 读出来跟醒着一模一样 —— 她明明躺着，却以为自己能出门。
   * 那是「空话问题」的另一个形态：世界里有这个状态，但她读不到。
   *
   * `energyAtWake` 是**算术**：现在的精力 + 剩下的钟点 × 每小时回升，封顶 100。
   * 不是承诺 —— 中途醒了就没这么多。
   */
  /* 同刻同源净速上下文：面板拿到的 rate 就是 advance() 用的那套倍率。 */
  const ratePhase = typeof city === 'object' ? city?.phase : undefined;
  const rateStrictHome = opts?.strictHome ?? (ratePhase !== 'staying' && ratePhase !== 'traveling');
  const ratesExt: AdvanceExt = {
    phase: ratePhase as AdvanceExt['phase'],
    strictHome: opts?.strictHome,
    hotelTier: opts?.hotelTier,
    modeId: typeof city === 'object' ? city?.modeId : undefined,
    transportMode: typeof city === 'object' ? city?.transportMode : undefined,
    extraFurniture: opts?.extraFurniture,
    journeySleep: opts?.journeySleep,
    /* 与 advance() 一致：街道倍率只在严格居家时生效。 */
    streetMods: rateStrictHome ? opts?.streetMods : undefined,
  };
  const ratesHomeBonuses = computeEffectivePassives(state.homeDecor, state.activeItemBuffs, now.getTime(), opts?.extraFurniture, {
    atHome: rateStrictHome, activeMealBuff: state.activeMealBuff,
  });
  /*
   * 与 advance() 同一仲裁：P1_travel 由真实 travelSleepSlice + 会话 + 有效期决定，
   * 不能用 phase 近似，否则旅行/住宿睡眠的净速与 advance() 漂移。
   */
  const arbFromMs = Date.parse(state.asleepFrom);
  const arbUntilMs = Date.parse(state.asleepUntil);
  const hadSleepForArb = Number.isFinite(arbFromMs) && Number.isFinite(arbUntilMs) && arbUntilMs > arbFromMs;
  const arbEvalMs = hadSleepForArb
    ? Math.min(now.getTime(), Math.max(arbFromMs, arbUntilMs - 1))
    : now.getTime();
  const sleepArbForRates = resolveSleepArbitrationSlice(state, {
    phase: opts?.journeySleep?.phase || ratePhase || (rateStrictHome ? 'home' : ''),
    travelSleepSlice: opts?.journeySleep?.travelSleepSlice ?? null,
    roomTypeId: opts?.journeySleep?.roomTypeId ?? null,
    appliedSleepSessionIds: state.appliedSleepRecoverySessionIds ?? [],
  }, arbEvalMs);
  const p1TravelSleepForRates = sleepArbForRates.level === 'P1_travel';

  let asleep: Snapshot['asleep'] = null;
  if (isAsleep(state, now)) {
    const until = Date.parse(state.asleepUntil);
    const fromStr = normAsleepFrom(state, now);
    const fromMs = fromStr ? Date.parse(fromStr) : NaN;
    const totalMs = Number.isFinite(fromMs) && until > fromMs ? (until - fromMs) : 8 * 3_600_000;
    const remMs = Math.max(0, until - now.getTime());
    const left = remMs / 3_600_000;
    const progress = Math.max(0, Math.min(1, 1 - remMs / Math.max(1, totalMs)));
    asleep = {
      hoursLeft: Math.round(left * 10) / 10,
      minutesLeft: Math.max(0, Math.round(remMs / 60_000)),
      totalHours: Math.round((totalMs / 3_600_000) * 10) / 10,
      progress: Math.round(progress * 1000) / 1000,
      ...(fromStr ? { from: fromStr } : {}),
      until: state.asleepUntil,
      energyAtWake: Math.round(clamp100(state.vitals.energy + SLEEP_ENERGY_PER_HOUR * left)),
      vitalRatesPerSec: effectiveSleepVitalRatesPerSec(state, now, {
        ext: ratesExt, homeBonuses: ratesHomeBonuses,
        streetMods: ratesExt.streetMods,
        p1TravelSleep: p1TravelSleepForRates, atHomeTown: rateStrictHome,
      }),
    };
  }

  let activitySnap: Snapshot['activity'] = null;
  if (isBusy(state, now) && state.activity) {
    const f = Date.parse(state.activity.from);
    const u = Date.parse(state.activity.until);
    const total = Math.max(1, state.activity.minutes || Math.round((u - f) / 60_000));
    const left = Math.max(0, Math.round((u - now.getTime()) / 60_000));
    const done = Math.max(0, (now.getTime() - f) / 60_000);
    const fitRate = Number(state.activity.fitPerMin) || 0;
    const knowRate = Number(state.activity.knowPerMin) || 0;
    const gainMeta = fitRate > 0
      ? {
          fitPerMin: fitRate,
          gainLabel: '体质',
          gainTotal: Math.round(fitRate * total * 100) / 100,
          gainPerSec: Math.round((fitRate / 60) * 10000) / 10000,
        }
      : (knowRate > 0
          ? {
              knowPerMin: knowRate,
              gainLabel: '见识',
              gainTotal: Math.round(knowRate * total * 100) / 100,
              gainPerSec: Math.round((knowRate / 60) * 10000) / 10000,
            }
          : {});
    activitySnap = {
      kind: state.activity.kind,
      id: state.activity.id,
      label: state.activity.label,
      minutesLeft: left,
      totalMinutes: total,
      progress: Math.max(0, Math.min(1, done / total)),
      from: state.activity.from,
      until: state.activity.until,
      ...gainMeta,
      vitalRatesPerSec: effectiveActivityVitalRatesPerSec(state, state.activity, now, {
        homeBonuses: ratesHomeBonuses,
        streetMods: ratesExt.streetMods,
      }),
    };
  }

  const phaseForPassives = typeof city === 'object' ? city?.phase : undefined;
  const strictHomeForPassives = opts?.strictHome ?? (phaseForPassives !== 'staying' && phaseForPassives !== 'traveling');
  const plotViews = state.farm.plots.map((p) => farmPlotView(p, now));
  const homeSlots = homeFarmSlots(state.home.tier);
  const leasedSlots = state.farm.leased ? LEASE_PLOT_COUNT : 0;

  const penViews = state.ranch.pens.map((p) => ranchPenView(p, now));
  const rHomeSlots = homeRanchSlots(state.home.tier);
  const rLeasedSlots = state.ranch.leased ? { ...RANCH_LEASE_SLOTS } : { chicken: 0, cow: 0, fish: 0 };
  const rTotalSlots = totalRanchSlots(state);
  const rUsedSlots: Record<AnimalGroup, number> = {
    chicken: penViews.filter((p) => p.group === 'chicken').length,
    cow: penViews.filter((p) => p.group === 'cow').length,
    fish: penViews.filter((p) => p.group === 'fish').length,
  };

  return {
    vitals: state.vitals,
    home: state.home,
    job: state.job,
    money: state.money,
    /* 目标进度不掉 —— 它是「攒到多少」，不是「还剩多少」。面板自己拿 cash 比。 */
    goals: state.goals,
    low,
    conditions: state.conditions,
    /* 过期的在这一刻已经不该算数了 —— 读的时候再滤一遍，别指望 tick 一定跑过。 */
    moodlets: state.moodlets.filter((m) => Date.parse(m.expiresAt) > now.getTime()),
    moodEffect: moodSummary(state, now),
    habits: state.habits,
    watches: state.watches,
    wants: state.wants,
    unsaid: state.tellable.filter((t) => !t.said).slice(-3),
    pending: state.pending,
    pledges: state.pledges.filter((p) => Date.parse(p.dueAt) > now.getTime()),
    overdue: state.pledges.filter((p) => Date.parse(p.dueAt) <= now.getTime()),
    visitedDays: recentVisits(state, now, 7),
    gifts: state.gifts,
    weather: weatherOf(state.street || '兰州', now, weatherOverride),
    asleep,
    activity: activitySnap,
    knowledge: Math.round(state.knowledge * 10) / 10,
    fitness: Math.round(state.fitness * 100) / 100,
    skills: state.skills,
    trained: state.trained,
    gear: state.gear,
    shift: state.shift,
    solarTerm: solarTermOf(now),
    streetWindow: streetWindowOf(now, city, opts?.sceneOpts),
    freshVeg: Boolean(state.freshVegUntil && Date.parse(state.freshVegUntil) > now.getTime()),
    farm: {
      homeSlots,
      leased: state.farm.leased,
      leasedSlots,
      leasedMonthly: state.farm.leasedMonthly,
      totalSlots: homeSlots + leasedSlots,
      usedSlots: plotViews.length,
      readyCount: plotViews.filter((p) => p.ready).length,
      plots: plotViews,
    },
    ranch: {
      homeSlots: rHomeSlots,
      leased: state.ranch.leased,
      leasedSlots: rLeasedSlots,
      leasedMonthly: state.ranch.leasedMonthly,
      totalSlots: rTotalSlots,
      usedSlots: rUsedSlots,
      collectableCount: penViews.filter((p) => p.collectableQty > 0).length,
      readyHarvestCount: penViews.filter((p) => p.mature && !p.collectProductName && !p.keep).length,
      pens: penViews,
    },
    farmHelper: state.farmHelper,
    pantry: state.pantry,
    recentHarvests: [...(state.recentHarvests ?? [])].reverse(),
    cookedDishes: state.cookedDishes,
    workOutputs: [...(state.workOutputs ?? [])].reverse(),
    houseboundSick: (() => {
      const sc = isHouseboundSick(state, now);
      if (!sc) return null;
      return {
        id: sc.id,
        until: sc.until,
        hoursLeft: Math.max(1, Math.ceil((Date.parse(sc.until) - now.getTime()) / 3_600_000)),
        text: sc.text,
      };
    })(),
    sickCare: (() => {
      const today = localDateKey(now);
      const sc = state.sickCare ?? { dayKey: '', count: 0, history: [] };
      const todayCount = sc.dayKey === today ? sc.count : 0;
      return {
        todayCount,
        dailyCap: 1,
        remainingToday: Math.max(0, 1 - todayCount),
        options: CARE_ITEMS,
        recent: (sc.history ?? []).slice(-6).reverse(),
      };
    })(),
    stallRecords: state.stallRecords,
    stallBooth: {
      ...activeStallBooth(state, now),
      tiers: Object.values(STALL_BOOTH_TIERS),
    },
    equipUsage: state.equipUsage ?? {},
    equipPendingMaintain: state.equipPendingMaintain ?? [],
    specialties: state.specialties ?? [],
    noticeBoard: normNoticeBoard(state.noticeBoard, now.getTime()),
    certExpiredPendingRenew: state.certExpiredPendingRenew ?? {},
    tripSouvenirAllowanceUsed: state.tripSouvenirAllowanceUsed ?? {},
    knowledgeSystem: normKnowledgeSystem(state.knowledgeSystem, state.knowledge, state.skills, now.getTime()),
    moodFacets: normMoodFacets(state.moodFacets),
    mood: state.mood ?? computeTotalMood(normMoodFacets(state.moodFacets), computeMoodBaselineOpts(state, strictHomeForPassives)),
    rhythmPrefs: normRhythmPrefs(state.rhythmPrefs),
    homeDecor: normHomeDecor(state.homeDecor, state.gear ?? [], opts?.extraFurniture),
    travelDisplaySlots: normHomeDecor(state.homeDecor, state.gear ?? [], opts?.extraFurniture).travelDisplaySlots ?? [],
    travelDisplaySlotInfo: travelDisplaySlotInfo(state),
    lastGiftPhotoTripKey: state.lastGiftPhotoTripKey ?? '',
    jobCycleProgress: state.jobCycleProgress ?? {},
    jobCycleLastAwarded: state.jobCycleLastAwarded ?? {},
    ...buildJobCycleViews(state, now, opts?.extraJobs),
    activeItemBuffs: computeEffectivePassives(state.homeDecor, state.activeItemBuffs, now.getTime(), opts?.extraFurniture, { atHome: strictHomeForPassives, activeMealBuff: state.activeMealBuff }).activeBuffs.map((b) => ({
      ...b,
      remainingHours: Math.max(0.1, Math.round(((b.expiresAtMs - now.getTime()) / 3_600_000) * 10) / 10),
    })),
    activeMealBuff: (() => {
      const amb = normActiveMealBuff(state.activeMealBuff, now.getTime());
      return amb ? {
        ...amb,
        remainingHours: Math.max(0.1, Math.round(((amb.expiresAtMs - now.getTime()) / 3_600_000) * 10) / 10),
      } : null;
    })(),
    effectivePassives: (() => {
      const ep = computeEffectivePassives(state.homeDecor, state.activeItemBuffs, now.getTime(), opts?.extraFurniture, { atHome: strictHomeForPassives, activeMealBuff: state.activeMealBuff });
      return {
        decayRelief: ep.decayRelief,
        loadRelief: ep.loadRelief,
        knowledgeEfficiency: ep.knowledgeEfficiency,
        craftQualityBonus: ep.craftQualityBonus,
        moodBuffer: ep.moodBuffer,
        moodRecoveryBonus: ep.moodRecoveryBonus,
        travelDisplayMemoryBonus: ep.travelDisplayMemoryBonus,
        caps: {
          decayRelief: ep.caps.decayRelief,
          loadRelief: ep.caps.loadRelief,
          knowledgeEfficiency: ep.caps.knowledgeEfficiency,
          craftQualityBonus: ep.caps.craftQualityBonus,
          moodBuffer: ep.caps.moodBuffer,
        },
      };
    })(),
    ...(() => {
      const lastMs = state.workoutLastAt ? Date.parse(state.workoutLastAt) : NaN;
      if (!Number.isFinite(lastMs) || now.getTime() < lastMs) return {};
      const endMs = lastMs + WORKOUT_COOLDOWN_MS;
      const remMs = endMs - now.getTime();
      if (remMs <= 0) return {};
      return {
        workoutCooldownUntil: new Date(endMs).toISOString(),
        workoutCooldownMinutes: Math.max(1, Math.ceil(remMs / 60_000)),
      };
    })(),
    travelWorkout: (() => {
      const phase = typeof city === 'object' ? city?.phase : undefined;
      const modeId = (typeof city === 'object' ? city?.modeId : undefined) ?? opts?.modeId;
      if (phase !== 'traveling' || (modeId !== 'walk' && modeId !== 'bike')) return null;
      const spec = TRAVEL_FIT_CONFIG[modeId];
      const accrued = state.travelFit?.mode === modeId ? state.travelFit.accrued : 0;
      return {
        mode: modeId,
        label: spec.label,
        ratePerHour: spec.perHour,
        gainPerSec: Math.round((spec.perHour / 3600) * 100000) / 100000,
        accrued: round2(accrued),
        cap: spec.cap,
      };
    })(),
  };
}

export function applyBuyHomeItem(
  state: LifeState,
  itemIdOrName: string,
  now: Date,
  extraCatalog?: readonly HomeDecorItemDef[],
  strictHome?: boolean,
): { ok: boolean; reason?: string; item?: HomeDecorItemDef; placed?: boolean; paid: number; cash: number } {
  reconcileExternalCashMutation(state.money);
  state.homeDecor = normHomeDecor(state.homeDecor, state.gear ?? [], extraCatalog);
  const item = findHomeDecorItem(itemIdOrName, extraCatalog);
  if (!item) {
    return { ok: false, reason: `未找到家居物品「${itemIdOrName}」。`, paid: 0, cash: state.money.cash };
  }
  if (state.homeDecor.ownedIds.includes(item.id)) {
    return { ok: false, reason: `你已经买过「${item.name}」了。`, paid: 0, cash: state.money.cash };
  }
  const deb = debitWallet(state, { amount: item.price, scope: 'own_only' });
  if (!deb.ok) {
    noteAutoWant(
      state,
      { what: `置办「${item.name}」（¥${item.price}）`, kind: 'thing', scale: item.price >= 300 ? 'big' : 'small', note: '差钱没买成' },
      now,
      item.name,
    );
    return {
      ok: false,
      reason: `置办「${item.name}」需要 ${item.price} 元（仅限自有资金 ownCash），当前自有资金只有 ${Math.round(state.money.ownCash ?? 0)} 元。`,
      paid: 0,
      cash: state.money.cash,
    };
  }
  state.homeDecor.ownedIds.push(item.id);
  if (item.id.startsWith('mod:')) {
    state.homeDecor.archivedOwnedMeta = state.homeDecor.archivedOwnedMeta ?? {};
    state.homeDecor.archivedOwnedMeta[item.id] = {
      name: item.name,
      room: item.room,
      slot: item.slot,
      modId: (item as { modId?: string }).modId || item.id.split(':')[1] || '',
    };
  }
  const slotKey = `${item.room}.${item.slot}` as const;
  let placed = false;
  if (!state.homeDecor.placed[slotKey]) {
    state.homeDecor.placed[slotKey] = item.id;
    placed = true;
  }
  clearMatchingWantAndPending(state, [item.name]);
  state.moodFacets = applyMoodFacetDelta(state.moodFacets ?? defaultMoodFacets(), { cozy: 5, pride: 3 });
  const hb = computeHomePassiveBonuses(state.homeDecor, extraCatalog, { atHome: strictHome !== false });
  state.mood = computeTotalMood(state.moodFacets, {
    comfortTitleBonus: hb.comfortTitleMoodBonus,
    cabinetBonus: hb.cabinetMoodBonus,
    neighborCollectionBonus: hb.neighborCollectionBonus,
  });
  remember(state, `给家里添置了「${item.name}」（${item.price} 元，${placed ? '已摆到对应位置' : '收在置物架里'}）。`, now);
  state.updatedAt = now.toISOString();
  return { ok: true, item, placed, paid: item.price, cash: state.money.cash };
}

export function applyPlaceHomeItem(
  state: LifeState,
  itemIdOrName: string,
  now: Date,
  extraCatalog?: readonly HomeDecorItemDef[],
  strictHome?: boolean,
): { ok: boolean; reason?: string; item?: HomeDecorItemDef } {
  state.homeDecor = normHomeDecor(state.homeDecor, state.gear ?? [], extraCatalog);
  const res = placeHomeItem(state.homeDecor, itemIdOrName, extraCatalog);
  if (!res.ok) return res;
  const hb = computeHomePassiveBonuses(state.homeDecor, extraCatalog, { atHome: strictHome !== false });
  state.mood = computeTotalMood(state.moodFacets ?? defaultMoodFacets(), {
    comfortTitleBonus: hb.comfortTitleMoodBonus,
    cabinetBonus: hb.cabinetMoodBonus,
    neighborCollectionBonus: hb.neighborCollectionBonus,
  });
  remember(state, `把「${res.item!.name}」摆到了家里。`, now);
  state.updatedAt = now.toISOString();
  return res;
}

export function applyEnrollCourse(
  state: LifeState,
  domain: KnowledgeDomain | string,
  tier: CourseTier,
  now: Date,
  opts?: { requestedWhileIdle: boolean },
): { ok: boolean; reason?: string; course?: CourseDef; paid: number; cash: number } {
  reconcileExternalCashMutation(state.money);
  // 报名不占课时。仅允许空闲时已提交的报名与同时开工分别扣款，不放开上课、值守工间或事后报名。
  const lease = activeBusyLease(state, now);
  const concurrentStart = opts?.requestedWhileIdle && !isAsleep(state, now) && (
    (!lease && state.activity?.kind === 'work')
    || (!state.activity && lease?.kind === 'dlc_career_shift' && state.dlcCareer?.activeShift?.phase === 'working')
  );
  if (isBusy(state, now) && !concurrentStart) return { ok: false, reason: busyRefusal(state, now, '报班'), paid: 0, cash: state.money.cash };
  const nowMs = now.getTime();
  state.knowledgeSystem = normKnowledgeSystem(state.knowledgeSystem, state.knowledge, state.skills, nowMs);
  const resolved = resolveKnowledgeDomain(domain);
  const course = resolved ? findCourseDef(resolved, tier) : null;
  if (!course) {
    return {
      ok: false,
      reason: `未找到「${domain}/${tier}」对应课程。合法的六大学识领域为：${KNOWLEDGE_DOMAIN_CHOICES_TEXT}。`,
      paid: 0,
      cash: state.money.cash,
    };
  }
  const recordEnrollWant = () => noteAutoWant(
    state,
    { what: `报名「${course.name}」（¥${course.tuition}）`, kind: 'thing', scale: course.tuition >= 200 ? 'big' : 'small', note: '差学费没报成' },
    now,
    course.name,
  );
  const chk = canEnrollCourse(state.knowledgeSystem, course, state.money.ownCash ?? 0, nowMs);
  if (!chk.ok) {
    if (chk.reason?.includes('学费')) recordEnrollWant();
    return { ok: false, reason: chk.reason, paid: 0, cash: state.money.cash };
  }
  const deb = debitWallet(state, { amount: course.tuition, scope: 'own_only' });
  if (!deb.ok) {
    recordEnrollWant();
    return { ok: false, reason: `学费 ${course.tuition} 元（仅限自有资金 ownCash）不足。`, paid: 0, cash: state.money.cash };
  }
  clearMatchingWantAndPending(state, [course.name]);
  if (state.knowledgeSystem.expiredCourseIds) {
    state.knowledgeSystem.expiredCourseIds = state.knowledgeSystem.expiredCourseIds.filter(id => id !== course.id);
  }
  state.knowledgeSystem.activeCourses.push({
    courseId: course.id,
    domain: course.domain,
    tier: course.tier,
    name: course.name,
    sessionsTotal: course.sessions,
    sessionsLeft: course.sessions,
    enrolledAtMs: nowMs,
    expiresAtMs: nowMs + course.validDays * 86_400_000,
  });
  remember(state, `报了「${course.name}」（${course.tuition} 元，共 ${course.sessions} 课时，有效期 ${course.validDays} 天）。`, now);
  state.updatedAt = now.toISOString();
  return { ok: true, course, paid: course.tuition, cash: state.money.cash };
}

export function applyAttendCourse(
  state: LifeState,
  courseIdOrDomain: string,
  now: Date,
  opts?: { inTrip?: boolean; wakeHm?: string },
): {
  ok: boolean;
  reason?: string;
  pending?: boolean;
  minutes?: number;
  until?: string;
  courseName?: string;
  completed?: boolean;
  sessionsLeft?: number;
  pointsGained?: number;
} {
  if (isBusy(state, now)) {
    return { ok: false, reason: busyRefusal(state, now, '去上课', opts?.wakeHm ? { wakeHm: opts.wakeHm } : undefined) };
  }
  const nowMs = now.getTime();
  state.knowledgeSystem = normKnowledgeSystem(state.knowledgeSystem, state.knowledge, state.skills, nowMs);
  pruneExpiredCourses(state.knowledgeSystem, nowMs);
  const today = localDateKey(now);
  if (state.knowledgeSystem.lastCourseAttendDate === today) {
    return { ok: false, reason: '今天已经上过一节报班课了，每日最多上 1 课时，消化一下明天再学。' };
  }
  const q = String(courseIdOrDomain || '').trim();
  const matches = state.knowledgeSystem.activeCourses.filter(
    (c) => !q || c.courseId === q || c.domain === q || c.name === q,
  );
  if (matches.length > 1) return { ok: false, reason: '匹配多门在读课程，请用 course_id 指明课号。' };
  const [enrolled] = matches;
  if (!enrolled) {
    return { ok: false, reason: '当前没有在读的对应课程（先用 life_growth(kind="enroll",action="list") 查课）。' };
  }
  const def = findCourseDef(enrolled.domain, enrolled.tier);
  if (opts?.inTrip && def && !def.onlineAllowedInTrip) {
    return { ok: false, reason: `「${enrolled.name}」是实操课，出门在途没法做（已自动顺延有效期，回常驻城再上即可）。` };
  }
  const sickR = sickRefusal(state, now, '出门上课', opts?.inTrip);
  if (sickR && (!def || !def.onlineAllowedInTrip)) {
    return { ok: false, reason: sickR };
  }
  const mins = enrolled.tier === 'advanced' ? 90 : 60;
  const energyCost = enrolled.tier === 'advanced' ? 15 : 10;
  const foodCost = enrolled.tier === 'advanced' ? 8 : 5;
  if (state.vitals.energy < energyCost) {
    return {
      ok: false,
      reason: `精力只剩 ${Math.round(state.vitals.energy)}，去上「${enrolled.name}」（需 ${energyCost} 精力、${mins} 分钟）撑不住，先歇会儿。`,
    };
  }
  const prevDate = state.knowledgeSystem.lastCourseAttendDate ?? '';
  state.knowledgeSystem.lastCourseAttendDate = today;
  const untilIso = new Date(nowMs + mins * 60_000).toISOString();
  state.activity = {
    kind: 'act',
    id: 'course_attend',
    label: `上课：${enrolled.name}`,
    from: now.toISOString(),
    until: untilIso,
    minutes: mins,
    perMin: { energy: -energyCost / mins, food: -foodCost / mins },
    scene: opts?.inTrip ? `线上听课（${enrolled.name}）` : `研修教室（${enrolled.name}）`,
    courseAttend: {
      courseId: enrolled.courseId,
      courseName: enrolled.name,
      domain: enrolled.domain,
      tier: enrolled.tier,
      inTrip: Boolean(opts?.inTrip),
      ...(prevDate ? { prevLastAttendDate: prevDate } : {}),
    },
  };
  stampActivityZone(state);
  state.updatedAt = now.toISOString();
  return {
    ok: true,
    pending: true,
    minutes: mins,
    until: untilIso,
    courseName: enrolled.name,
    completed: false,
    sessionsLeft: enrolled.sessionsLeft,
    pointsGained: 0,
  };
}

export function applyAllocateKnowledge(
  state: LifeState,
  domain: KnowledgeDomain | string,
  points: number,
  now: Date,
): { ok: boolean; reason?: string; allocatedNow: number; unspentLeft: number; actualAllocated: number; resolvedDomain?: KnowledgeDomain } {
  const nowMs = now.getTime();
  state.knowledgeSystem = normKnowledgeSystem(state.knowledgeSystem, state.knowledge, state.skills, nowMs);
  const res = allocateKnowledgePoints(state.knowledgeSystem, domain, points);
  if (!res.ok || !res.resolvedDomain) return res;
  refreshKnowledgeDomainActivity(state.knowledgeSystem, res.resolvedDomain, nowMs);
  remember(state, `把 ${res.actualAllocated} 点学识分到了「${KNOWLEDGE_DOMAIN_LABEL[res.resolvedDomain]}」（当前 ${res.allocatedNow} 点）。`, now);
  state.updatedAt = now.toISOString();
  return res;
}

export function applyRhythmPrefer(
  state: LifeState,
  update: {
    mode?: RhythmMode;
    archetype?: DailyArchetype | null;
    fixedArchetype?: DailyArchetype | null;
    morningBias?: ActivityBiasTag | null;
    afternoonBias?: ActivityBiasTag | null;
    eveningBias?: ActivityBiasTag | null;
    preferredBedHour?: number | null;
  },
  now: Date,
  saveSalt?: string,
): { ok: boolean; reason?: string; prefs: RhythmPrefs } {
  const res = applyRhythmPreferenceUpdate(state.rhythmPrefs, update, localDateKey(now), saveSalt);
  if (!res.ok) {
    return { ok: false, reason: res.reason, prefs: state.rhythmPrefs ?? { mode: 'off' } };
  }
  state.rhythmPrefs = res.next;
  remember(state, `记下了作息节律偏好（模式：${state.rhythmPrefs.mode}）。`, now);
  state.updatedAt = now.toISOString();
  return { ok: true, prefs: state.rhythmPrefs };
}

export function isAfterglowActive(state: Pick<LifeState, 'afterglowUntil'>, now: Date): boolean {
  if (!state.afterglowUntil) return false;
  const ms = Date.parse(state.afterglowUntil);
  return Number.isFinite(ms) && ms > now.getTime();
}

export function applyAfterglow(
  state: LifeState,
  source: string,
  hours = 3,
  now: Date = new Date(),
  atHome = true,
): { until: string; source: string; hours: number } {
  const clampedHours = Math.max(2, Math.min(4, Number.isFinite(hours) ? hours : 3));
  const until = new Date(now.getTime() + clampedHours * 3_600_000).toISOString();
  const cleanSource = String(source || '夜色余韵').trim().slice(0, 80) || '夜色余韵';
  state.afterglowUntil = until;
  state.afterglowSource = cleanSource;
  if (state.moodFacets) {
    state.moodFacets = applyMoodFacetDelta(state.moodFacets, { cozy: 4, gloom: -5 });
    state.mood = computeTotalMood(state.moodFacets, computeMoodBaselineOpts(state, atHome));
  }
  state.updatedAt = now.toISOString();
  return { until, source: cleanSource, hours: clampedHours };
}

export {
  defaultCoreProficiency,
  defaultDlcEstateState,
  hibernateDlcEstate,
  isDlcEstateFrozen,
  normCoreProficiency,
  normDlcEstateState,
  resumeDlcEstate,
  syncDlcEstateToggle,
  computeCoreProficiencyLevel,
  addCoreProficiency,
  type CoreProficiency,
  type CoreProficiencyLevelInfo,
  type DlcCuisineProgress,
  type DlcEstateHostState,
  type DlcEstateState,
  type DlcLeaseAnchor,
  type DlcNpcSalesLedger,
  type DlcShopState,
  type DlcStaffContract,
  CUISINES,
  DLC_CUISINE_RECIPES,
  RESPEC_CUISINE_COST,
  RESPEC_COOLDOWN_DAYS,
  SECONDARY_FEAST_MASTERY_REQ,
  applyRespecCuisine,
  applySelectCuisine,
  buildCuisineBrowseIndex,
  buildCuisineCategorySummary,
  evaluateCuisineUnlock,
  findCuisine,
  getActiveRecipePool,
  getRecipeCuisineId,
  recordCuisineCookMastery,
  type CuisineDef,
  type CuisineId,
  type CuisineUnlockEval,
  ANIMAL_CLINIC_FEE_CAP,
  ANIMAL_IMMUNE_DAYS,
  ANIMAL_NEGLECT_HOURS,
  ANIMAL_SICK_YIELD_MULT,
  ANNUAL_LEASE_DISCOUNT,
  FARM_ANNUAL_DEPOSIT,
  FARM_ANNUAL_MONTHLY_RENT,
  NPC_DAILY_MAX_ITEMS,
  NPC_DAILY_MAX_REVENUE,
  NPC_DAILY_MAX_TRADES,
  NPC_QUOTA_FULL_MESSAGE,
  NPC_RAW_DISCOUNT_MAX,
  NPC_RAW_DISCOUNT_MIN,
  NPC_RAW_DISCOUNT_RATE,
  PUBLIC_RANCH_SLOT_DEPOSIT,
  PUBLIC_RANCH_SLOT_ID,
  PUBLIC_RANCH_SLOT_MONTHLY,
  RANCH_ANNUAL_DEPOSIT,
  RANCH_ANNUAL_MONTHLY_RENT,
  STAFF_HALF_MONTH_DAYS,
  STAFF_HALF_MONTH_PAY,
  TRIP_CARETAKER_DAILY_FEE,
  animalClinicFee,
  applyDismissDlcStaff,
  applyDlcLease,
  applyDlcUnlease,
  applyHireDlcStaff,
  applySellPantryToNpc,
  applyTreatAnimal,
  checkNpcSalesLimit,
  getActiveDlcLease,
  getManagedDlcLease,
  getNpcSalesQuota,
  isPenImmune,
  quoteNpcRawBuyback,
  rawItemSuggestedRetail,
  recordNpcRawSale,
  settleDlcEstateDaily,
  type EstateHostState,
  type NpcSalesQuotaView,
  type SettleDlcEstateResult,
};
