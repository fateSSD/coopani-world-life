/**
 * 二期大 DLC 模块一：居家宠物（独立于农牧场，最多 2 只，零死亡零弃养）。
 *
 * 硬规则：
 *   - 领养、日粮、玩具与托管费全部强制 `own_only`（只扣 ownCash，绝不动 allowanceCash）；
 *   - 互动只温和调节 moodFacets.cozy / fatigue 与亲密度（0–100），绝不直接修改 vitals.energy；
 *   - 按趟持久化 `boarding`：同一 tripKey 下累计 chargedDays 严格 <= 7，
 *     在途 clockStale 期间不误判归家、不误退托管、仍拦居家互动；
 *   - 关闭 DLC 时暂停计时，重开时重置 lastSettledAtMs，不追扣关闭期间费用；
 *   - 居家照看帮手（宠托）按只按天打包计费、只扣 ownCash：外出托管/邻里互助/主人已亲手照顾的日子
 *     不重复收费，余额不够当天全套餐即自动停雇、绝不欠账。
 */
import { debitWallet, round2, syncCashMirror } from './wallet.ts';
import { computeMoodBaselineOpts, applyMoodFacetDelta, computeTotalMood, defaultMoodFacets } from './mood-facets.ts';
import {
  defaultDlcCompanionState,
  type DlcCompanionPetsState,
  type DlcCompanionState,
  type PetBoardingState,
  type PetRecord,
  type PetSitterState,
} from './dlc-companion.ts';
import type { LifeState } from './state.ts';

export type PetBreedId = 'pet_orange_cat' | 'pet_local_dog' | 'pet_hamster' | 'pet_budgie';

export interface PetBreedDef {
  id: PetBreedId;
  label: string;
  shortId: string;
  adoptPrice: number;
  dailyFood: number;
  traits: string[];
  note: string;
}

export const PET_BREEDS: Record<PetBreedId, PetBreedDef> = {
  pet_orange_cat: {
    id: 'pet_orange_cat',
    label: '橘猫',
    shortId: 'orange_cat',
    adoptPrice: 180,
    dailyFood: 8,
    traits: ['cozy'],
    note: '爱晒太阳的黏人橘猫，抱着就暖呼呼。',
  },
  pet_local_dog: {
    id: 'pet_local_dog',
    label: '中华田园犬',
    shortId: 'local_dog',
    adoptPrice: 200,
    dailyFood: 10,
    traits: ['cozy', 'pride'],
    note: '忠诚机灵的看家小土狗，出门遛弯尾巴摇成风车。',
  },
  pet_hamster: {
    id: 'pet_hamster',
    label: '布丁仓鼠',
    shortId: 'hamster',
    adoptPrice: 60,
    dailyFood: 3,
    traits: ['cozy', 'focus'],
    note: '小小的布丁仓鼠，看它塞满腮帮子最解压。',
  },
  pet_budgie: {
    id: 'pet_budgie',
    label: '虎皮鹦鹉',
    shortId: 'budgie',
    adoptPrice: 90,
    dailyFood: 4,
    traits: ['cozy'],
    note: '爱叽叽喳喳的虎皮鹦鹉，清晨会对着窗边哼小调。',
  },
};

export const PET_BREED_IDS = Object.keys(PET_BREEDS) as PetBreedId[];
export const PET_MAX_COUNT = 2;
export const PET_BOARDING_MAX_DAYS = 7;
export const PET_BOARDING_DAILY_MULT = 1.2;
export const PET_OFFLINE_MIN_AWAY_MS = 24 * 3_600_000;
export const PET_SITTER_MAX_CATCHUP_DAYS = 7;

export type PetSitterPlan = Exclude<PetSitterState['mode'], 'off'>;

/** 每只每天 = 品种日粮价 + 打包加价（橘猫 10/12 · 土狗 12/14 · 仓鼠 5/7 · 鹦鹉 6/8）。 */
export const PET_SITTER_PLANS: Record<PetSitterPlan, { id: PetSitterPlan; label: string; dailyAdd: number }> = {
  feed: { id: 'feed', label: '日粮代喂', dailyAdd: 2 },
  full: { id: 'full', label: '喂食陪玩全托', dailyAdd: 4 },
};

export function petSitterDailyFee(pet: PetRecord, plan: PetSitterPlan): number {
  return (PET_BREEDS[pet.breed as PetBreedId]?.dailyFood ?? 0) + PET_SITTER_PLANS[plan].dailyAdd;
}

export interface PetToyDef {
  id: string;
  name: string;
  price: number;
}

export const PET_TOYS: Record<string, PetToyDef> = {
  toy_ball: { id: 'toy_ball', name: '毛线球', price: 25 },
  toy_catnip: { id: 'toy_catnip', name: '猫薄荷抱枕', price: 30 },
  toy_chew: { id: 'toy_chew', name: '磨牙棒', price: 20 },
  toy_mirror: { id: 'toy_mirror', name: '小镜子铃铛', price: 15 },
};

const TOY_ALIASES: Record<string, string> = {
  ball: 'toy_ball',
  '毛线球': 'toy_ball',
  catnip: 'toy_catnip',
  '猫薄荷': 'toy_catnip',
  '猫薄荷抱枕': 'toy_catnip',
  chew: 'toy_chew',
  '磨牙棒': 'toy_chew',
  mirror: 'toy_mirror',
  '小镜子': 'toy_mirror',
  '小镜子铃铛': 'toy_mirror',
};

const BREED_ALIASES: Record<string, PetBreedId> = {
  orange_cat: 'pet_orange_cat',
  cat: 'pet_orange_cat',
  '橘猫': 'pet_orange_cat',
  local_dog: 'pet_local_dog',
  dog: 'pet_local_dog',
  '中华田园犬': 'pet_local_dog',
  '田园犬': 'pet_local_dog',
  hamster: 'pet_hamster',
  '布丁仓鼠': 'pet_hamster',
  '仓鼠': 'pet_hamster',
  budgie: 'pet_budgie',
  parrot: 'pet_budgie',
  '虎皮鹦鹉': 'pet_budgie',
  '鹦鹉': 'pet_budgie',
};

export function resolvePetBreed(raw: unknown): PetBreedDef | null {
  const key = String(raw ?? '').trim().toLowerCase();
  if (!key) return null;
  if (key in PET_BREEDS) return PET_BREEDS[key as PetBreedId];
  const alias = BREED_ALIASES[key] || BREED_ALIASES[String(raw ?? '').trim()];
  return alias ? PET_BREEDS[alias] : null;
}

export function resolvePetToy(raw: unknown): PetToyDef | null {
  const key = String(raw ?? '').trim();
  if (!key) return PET_TOYS.toy_ball;
  if (key in PET_TOYS) return PET_TOYS[key];
  const lower = key.toLowerCase();
  if (lower in PET_TOYS) return PET_TOYS[lower];
  const alias = TOY_ALIASES[lower] || TOY_ALIASES[key];
  return alias ? PET_TOYS[alias] : null;
}

function localDayKey(ms: number): string {
  const d = new Date(ms);
  const p = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
}

function ensureCompanionState(state: LifeState): DlcCompanionState {
  if (!state.dlcCompanion || typeof state.dlcCompanion !== 'object') {
    state.dlcCompanion = defaultDlcCompanionState();
  }
  if (!state.dlcCompanion.pets || typeof state.dlcCompanion.pets !== 'object') {
    state.dlcCompanion.pets = { owned: [], boarding: null, pushLog: {} };
  }
  if (!Array.isArray(state.dlcCompanion.pets.owned)) state.dlcCompanion.pets.owned = [];
  if (!state.dlcCompanion.pets.pushLog) state.dlcCompanion.pets.pushLog = {};
  return state.dlcCompanion;
}

export function getPetsState(state: LifeState): DlcCompanionPetsState {
  return ensureCompanionState(state).pets;
}

export type PetJourneyView = {
  installed?: boolean;
  clockStale?: boolean;
  phase?: string;
  tripId?: string;
  departedAt?: string;
  readState?: 'ok' | 'missing' | 'corrupt' | 'error';
};

function isPetJourneyUnknown(j: PetJourneyView | null | undefined): boolean {
  return Boolean(j && (j.readState === 'corrupt' || j.readState === 'error'));
}

export function isPetStrictHome(journey?: PetJourneyView | null): boolean {
  if (!journey) return true;
  if (isPetJourneyUnknown(journey)) return false;
  if (!journey.installed) return true;
  return !journey.clockStale && journey.phase === 'home';
}

export function isPetBoardingActive(state: LifeState): boolean {
  return Boolean(state.dlcCompanion?.pets?.boarding?.active);
}

export function petInteractionBlockReason(
  state: LifeState,
  strictHome: boolean,
): string | null {
  if (isPetBoardingActive(state)) {
    return '宠物正在托管中，此刻不在严格居家，先等归家后再互动。';
  }
  if (!strictHome) {
    return '此刻不在严格居家（在途/外地旅居/时钟断更），先等回到主城家里再互动。';
  }
  return null;
}

function bumpPetMood(state: LifeState, delta: { cozy?: number; fatigue?: number }): void {
  const facets = applyMoodFacetDelta(state.moodFacets ?? defaultMoodFacets(), delta);
  state.moodFacets = facets;
  state.mood = computeTotalMood(facets, computeMoodBaselineOpts(state, true));
}

function findPet(state: LifeState, rawPetId?: unknown): PetRecord | null {
  const pets = getPetsState(state).owned;
  const key = String(rawPetId ?? '').trim();
  if (key) {
    const hit = pets.find((p) => p.id === key || p.name === key);
    return hit ?? null;
  }
  return pets.length === 1 ? pets[0] : null;
}

function nextPetId(pets: PetRecord[]): string {
  let n = 1;
  const used = new Set(pets.map((p) => p.id));
  while (used.has(`pet_${n}`)) n += 1;
  return `pet_${n}`;
}

export interface PetActionResult {
  ok: boolean;
  reason?: string;
  code?: string;
  pet?: PetRecord;
  paid?: number;
  breed?: PetBreedDef;
  toy?: PetToyDef;
  plan?: PetSitterPlan;
  /** 优先消耗街坊购入的鲜货/手作，省下自有资金日粮/玩具费。 */
  consumedNeighborItem?: { name: string; fromSeller: string };
}

export function adoptPet(
  state: LifeState,
  input: { breed?: unknown; name?: unknown },
  now: Date,
  opts?: { strictHome?: boolean },
): PetActionResult {
  const strictHome = opts?.strictHome !== false;
  const blocked = petInteractionBlockReason(state, strictHome);
  if (blocked) return { ok: false, reason: blocked, code: 'PET_BLOCKED' };
  const pets = getPetsState(state);
  if (pets.owned.length >= PET_MAX_COUNT) {
    return { ok: false, reason: `最多只能养 ${PET_MAX_COUNT} 只居家宠物。`, code: 'PET_LIMIT' };
  }
  const breed = resolvePetBreed(input?.breed);
  if (!breed) {
    return { ok: false, reason: '认不出这个宠物品种，可选：橘猫 / 中华田园犬 / 布丁仓鼠 / 虎皮鹦鹉。', code: 'INVALID_BREED' };
  }
  const deb = debitWallet(state, { amount: breed.adoptPrice, scope: 'own_only' });
  if (!deb.ok) {
    return {
      ok: false,
      reason: `自有资金不足（领养${breed.label}需要 ${breed.adoptPrice} 元，零花钱不能动用）。`,
      code: deb.code || 'INSUFFICIENT_OWN_CASH',
    };
  }
  const rawName = String(input?.name ?? '').trim().slice(0, 40);
  const name = rawName || breed.label;
  const id = nextPetId(pets.owned);
  const pet: PetRecord = {
    id,
    breed: breed.id,
    name,
    adoptedAtMs: now.getTime(),
    intimacy: 10,
    toys: [],
  };
  pets.owned.push(pet);
  bumpPetMood(state, { cozy: 2 });
  return { ok: true, pet, paid: breed.adoptPrice, breed };
}

export function renamePet(
  state: LifeState,
  input: { petId?: unknown; name?: unknown },
  _now: Date,
  _opts?: { strictHome?: boolean },
): PetActionResult {
  const pet = findPet(state, input?.petId);
  if (!pet) return { ok: false, reason: '没找到这只宠物（可用 status 查看编号）。', code: 'PET_NOT_FOUND' };
  const name = String(input?.name ?? '').trim().slice(0, 40);
  if (!name) return { ok: false, reason: '新名字不能为空。', code: 'INVALID_NAME' };
  pet.name = name;
  return { ok: true, pet };
}

export function feedPet(
  state: LifeState,
  input: { petId?: unknown },
  now: Date,
  opts?: { strictHome?: boolean },
): PetActionResult {
  const strictHome = opts?.strictHome !== false;
  const blocked = petInteractionBlockReason(state, strictHome);
  if (blocked) return { ok: false, reason: blocked, code: 'PET_BLOCKED' };
  const pet = findPet(state, input?.petId);
  if (!pet) return { ok: false, reason: '没找到这只宠物（可用 status 查看编号）。', code: 'PET_NOT_FOUND' };
  const breed = PET_BREEDS[pet.breed as PetBreedId];
  if (!breed) return { ok: false, reason: '宠物品种配置缺失。', code: 'INVALID_BREED' };
  const cost = breed.dailyFood;
  const freshIds = new Set(['fresh_fish', 'crucian_fish', 'mandarin_fish', 'river_shrimp', 'egg', 'quail_egg', 'duck_egg', 'milk', 'goat_milk']);
  const neighborFood = (state.pantry ?? []).find((p) => Boolean(p.fromSeller?.trim()) && p.qty >= 1
    && (p.kind === 'fish' || p.kind === 'egg_dairy' || (p.itemId && freshIds.has(p.itemId)) || /鱼|虾|蛋|奶/.test(p.name)));
  const day = localDayKey(now.getTime());
  let consumedNeighborItem: { name: string; fromSeller: string } | undefined;
  if (neighborFood) {
    neighborFood.qty -= 1;
    if (neighborFood.qty <= 0) state.pantry = state.pantry.filter((p) => p !== neighborFood);
    consumedNeighborItem = { name: neighborFood.name, fromSeller: neighborFood.fromSeller! };
    pet.lastFedAtMs = now.getTime();
    pet.fedDays = [...new Set([...(pet.fedDays ?? []), day])].slice(-30);
    pet.intimacy = Math.min(100, Math.round((pet.intimacy + 6) * 100) / 100);
    bumpPetMood(state, { cozy: 6, fatigue: -2 });
    return { ok: true, pet, paid: 0, breed, consumedNeighborItem };
  }
  const deb = debitWallet(state, { amount: cost, scope: 'own_only' });
  if (!deb.ok) {
    return {
      ok: false,
      reason: `自有资金不足（${pet.name}的日粮需要 ${cost} 元，零花钱不能动用）。`,
      code: deb.code || 'INSUFFICIENT_OWN_CASH',
    };
  }
  pet.lastFedAtMs = now.getTime();
  pet.fedDays = [...new Set([...(pet.fedDays ?? []), day])].slice(-30);
  pet.intimacy = Math.min(100, Math.round((pet.intimacy + 3) * 100) / 100);
  bumpPetMood(state, { cozy: 4, fatigue: -2 });
  return { ok: true, pet, paid: cost, breed };
}

export function petCompanion(
  state: LifeState,
  input: { petId?: unknown },
  now: Date,
  opts?: { strictHome?: boolean },
): PetActionResult {
  const strictHome = opts?.strictHome !== false;
  const blocked = petInteractionBlockReason(state, strictHome);
  if (blocked) return { ok: false, reason: blocked, code: 'PET_BLOCKED' };
  const pet = findPet(state, input?.petId);
  if (!pet) return { ok: false, reason: '没找到这只宠物（可用 status 查看编号）。', code: 'PET_NOT_FOUND' };
  pet.lastPetAtMs = now.getTime();
  pet.intimacy = Math.min(100, Math.round((pet.intimacy + 6) * 100) / 100);
  bumpPetMood(state, { cozy: 6, fatigue: -3 });
  return { ok: true, pet };
}

export function buyPetToy(
  state: LifeState,
  input: { petId?: unknown; toy?: unknown },
  now: Date,
  opts?: { strictHome?: boolean },
): PetActionResult {
  const strictHome = opts?.strictHome !== false;
  const blocked = petInteractionBlockReason(state, strictHome);
  if (blocked) return { ok: false, reason: blocked, code: 'PET_BLOCKED' };
  const pet = findPet(state, input?.petId);
  if (!pet) return { ok: false, reason: '没找到这只宠物（可用 status 查看编号）。', code: 'PET_NOT_FOUND' };
  const toy = resolvePetToy(input?.toy);
  if (!toy) return { ok: false, reason: '没有这种玩具，可选：毛线球 / 猫薄荷抱枕 / 磨牙棒 / 小镜子铃铛。', code: 'INVALID_TOY' };
  const craftIds = new Set(['wb_wool', 'wb_rabbit', 'wb_goose', 'wb_weave']);
  const neighborWo = (state.workOutputs ?? []).find((w) => Boolean(w.makerName?.trim()) && w.count >= 1
    && !w.lockedInCabinet && !w.archived
    && (w.domain === 'craft' || craftIds.has(w.id) || /羊毛|毛线|兔绒|抱枕|香囊|杯垫|风铃|铃铛|玩偶|挂件|小包/.test(w.name)));
  const neighborMat = neighborWo ? undefined : (state.pantry ?? []).find((p) => Boolean(p.fromSeller?.trim()) && p.qty >= 1
    && (p.itemId === 'wool' || p.itemId === 'rabbit_fur' || /羊毛|兔绒/.test(p.name)));
  let consumedNeighborItem: { name: string; fromSeller: string } | undefined;
  let toyId = toy.id;
  if (neighborWo) {
    neighborWo.count -= 1;
    if (neighborWo.count <= 0) state.workOutputs = state.workOutputs.filter((w) => w !== neighborWo);
    consumedNeighborItem = { name: neighborWo.name, fromSeller: neighborWo.makerName! };
    toyId = `craft:${neighborWo.name}`;
  } else if (neighborMat) {
    neighborMat.qty -= 1;
    if (neighborMat.qty <= 0) state.pantry = state.pantry.filter((p) => p !== neighborMat);
    consumedNeighborItem = { name: neighborMat.name, fromSeller: neighborMat.fromSeller! };
    toyId = `craft:${neighborMat.name}`;
  } else {
    const deb = debitWallet(state, { amount: toy.price, scope: 'own_only' });
    if (!deb.ok) {
      return {
        ok: false,
        reason: `自有资金不足（${toy.name}需要 ${toy.price} 元，零花钱不能动用）。`,
        code: deb.code || 'INSUFFICIENT_OWN_CASH',
      };
    }
  }
  pet.toys = [...new Set([...(pet.toys ?? []), toyId])];
  pet.intimacy = Math.min(100, Math.round((pet.intimacy + (consumedNeighborItem ? 4 : 2)) * 100) / 100);
  bumpPetMood(state, consumedNeighborItem ? { cozy: 5, fatigue: -2 } : { cozy: 3, fatigue: -1 });
  return { ok: true, pet, paid: consumedNeighborItem ? 0 : toy.price, toy, ...(consumedNeighborItem ? { consumedNeighborItem } : {}) };
}

export interface PetSettlementEvent {
  petId: string;
  day: string;
  slot: string;
  text: string;
  trigger: 'piggyback' | 'debounce';
}

export interface PetSettlementResult {
  changed: boolean;
  events: PetSettlementEvent[];
  enteredTrip: boolean;
  returnedHome: boolean;
  offlineReturned: boolean;
  daysSettled: number;
  paidTotal: number;
  freeDays: number;
}

function settleBoardingDays(
  state: LifeState,
  pets: DlcCompanionPetsState,
  b: PetBoardingState,
  nowMs: number,
): { daysSettled: number; paidTotal: number; freeDays: number } {
  if (!b.active || b.mode !== 'travel') return { daysSettled: 0, paidTotal: 0, freeDays: 0 };
  if (!(b.lastSettledAtMs > 0)) b.lastSettledAtMs = nowMs;
  const elapsedDays = Math.floor((nowMs - b.lastSettledAtMs) / 86_400_000);
  if (elapsedDays <= 0) return { daysSettled: 0, paidTotal: 0, freeDays: 0 };
  const remainingCap = Math.max(0, PET_BOARDING_MAX_DAYS - b.chargedDays);
  const days = Math.min(elapsedDays, remainingCap);
  if (days <= 0) {
    // 已到 7 天封顶：推进结算锚点，避免以后重复计算。
    b.lastSettledAtMs = nowMs;
    return { daysSettled: 0, paidTotal: 0, freeDays: elapsedDays };
  }
  let paidTotal = 0;
  let freeDays = 0;
  for (let d = 0; d < days; d += 1) {
    for (const pet of pets.owned) {
      const breed = PET_BREEDS[pet.breed as PetBreedId];
      if (!breed) continue;
      const cost = Math.round(breed.dailyFood * PET_BOARDING_DAILY_MULT);
      const own = Math.max(0, round2(state.money.ownCash ?? 0));
      if (own >= cost) {
        const deb = debitWallet(state, { amount: cost, scope: 'own_only' });
        if (deb.ok) {
          paidTotal = round2(paidTotal + cost);
          continue;
        }
      }
      freeDays += 1;
    }
    b.chargedDays = Math.min(PET_BOARDING_MAX_DAYS, b.chargedDays + 1);
  }
  if (b.chargedDays >= PET_BOARDING_MAX_DAYS || days < elapsedDays) {
    b.lastSettledAtMs = nowMs;
  } else {
    b.lastSettledAtMs += days * 86_400_000;
  }
  return { daysSettled: days, paidTotal, freeDays };
}

export function settlePetBoarding(
  state: LifeState,
  now: Date,
  journey?: PetJourneyView | null,
  opts?: { enabled?: boolean; awayMs?: number },
): PetSettlementResult {
  const res: PetSettlementResult = {
    changed: false,
    events: [],
    enteredTrip: false,
    returnedHome: false,
    offlineReturned: false,
    daysSettled: 0,
    paidTotal: 0,
    freeDays: 0,
  };
  if (opts?.enabled === false) return res;
  const companion = ensureCompanionState(state);
  const pets = companion.pets;
  if (!pets.owned.length) return res;
  const nowMs = now.getTime();
  const j: PetJourneyView = journey ?? { installed: false, readState: 'missing' };
  const existing = pets.boarding;
  /* 读取坏/不确定：保守维持现有托管状态（不归家、不结束、不结算、不归零），绝不冒充已卸载。 */
  if (isPetJourneyUnknown(j)) return res;

  const travelEligible = Boolean(
    j.installed
    && !j.clockStale
    && (j.phase === 'traveling' || j.phase === 'staying'),
  );
  const confirmedUninstalled = !j.installed;
  const homeConfirmed = confirmedUninstalled || (j.installed && !j.clockStale && j.phase === 'home');

  if (travelEligible) {
    const tripKey = String(j.tripId || j.departedAt || 'trip').trim() || 'trip';
    let b = existing;
    const sameActiveTrip = Boolean(b && b.active && b.mode === 'travel' && b.tripKey === tripKey);
    if (!sameActiveTrip) {
      b = {
        active: true,
        tripKey,
        startedAtMs: nowMs,
        chargedDays: 0,
        lastSettledAtMs: nowMs,
        mode: 'travel',
      };
      pets.boarding = b;
      res.changed = true;
      res.enteredTrip = true;
    }
    const settled = settleBoardingDays(state, pets, b!, nowMs);
    if (settled.daysSettled > 0 || settled.freeDays > 0) {
      res.changed = true;
      res.daysSettled = settled.daysSettled;
      res.paidTotal = settled.paidTotal;
      res.freeDays = settled.freeDays;
      const day = localDayKey(nowMs);
      for (const pet of pets.owned) {
        res.events.push({
          petId: pet.id,
          day,
          slot: 'boarding',
          text: `托管近况（${j.phase === 'staying' ? '外地旅居' : '在途'}）：${pet.name}已连续托管 ${b!.chargedDays}/${PET_BOARDING_MAX_DAYS} 天，本次补扣 ${settled.paidTotal} 元（余额不足部分由邻里免费互助兜底，不扣零花钱）。`,
          trigger: 'debounce',
        });
      }
    }
    return res;
  }

  if (existing && existing.active && existing.mode === 'travel') {
    if (homeConfirmed) {
      const settled = settleBoardingDays(state, pets, existing, nowMs);
      existing.active = false;
      existing.lastSettledAtMs = nowMs;
      res.changed = true;
      res.returnedHome = true;
      res.daysSettled = settled.daysSettled;
      res.paidTotal = settled.paidTotal;
      res.freeDays = settled.freeDays;
      const day = localDayKey(nowMs);
      for (const pet of pets.owned) {
        res.events.push({
          petId: pet.id,
          day,
          slot: 'return',
          text: `托管归家：${pet.name}平安回到身边（本趟累计托管 ${existing.chargedDays}/${PET_BOARDING_MAX_DAYS} 天，累计补扣 ${settled.paidTotal} 元）。`,
          trigger: 'piggyback',
        });
      }
    } else {
      // clockStale 或定位不明：绝不清零 chargedDays、不结束托管，继续按趟累计直到封顶。
      const settled = settleBoardingDays(state, pets, existing, nowMs);
      if (settled.daysSettled > 0 || settled.freeDays > 0) {
        res.changed = true;
        res.daysSettled = settled.daysSettled;
        res.paidTotal = settled.paidTotal;
        res.freeDays = settled.freeDays;
      }
    }
    return res;
  }

  // 非在途长离线（>24h）：直接走邻里免费互助，扣 ¥0；回归时生成 1 条托管近况观察。
  const awayMs = Number(opts?.awayMs ?? 0);
  if (awayMs >= PET_OFFLINE_MIN_AWAY_MS && pets.owned.length > 0) {
    const startMs = nowMs - awayMs;
    const tripKey = `offline:${localDayKey(startMs)}`;
    const alreadyObserved = existing && existing.mode === 'offline' && existing.tripKey === tripKey && existing.lastSettledAtMs === nowMs;
    if (!alreadyObserved) {
      pets.boarding = {
        active: false,
        tripKey,
        startedAtMs: startMs,
        chargedDays: 0,
        lastSettledAtMs: nowMs,
        mode: 'offline',
      };
      res.changed = true;
      res.offlineReturned = true;
      const first = pets.owned[0]!;
      res.events.push({
        petId: first.id,
        day: localDayKey(nowMs),
        slot: 'offline',
        text: `托管近况：离家超过 24 小时期间，${pets.owned.map((p) => p.name).join('、')} 由邻里免费互助照看（扣 ¥0），平安等到了归家。`,
        trigger: 'debounce',
      });
    }
  }
  return res;
}

export function resumePetTracking(state: LifeState, now: Date): boolean {
  const pets = state.dlcCompanion?.pets;
  const b = pets?.boarding;
  const s = pets?.sitter;
  if (!b && !s) return false;
  if (b) b.lastSettledAtMs = now.getTime();
  // 重开后宠托结算锚点同步到今天：关闭期间不追扣。
  if (s && s.mode !== 'off') s.lastRunDay = localDayKey(now.getTime());
  return true;
}

/** ①② 居家宠托是否暂免（外出托管中 / 当日已走托管或邻里互助 / 非严格居家）。 */
export function petSitterTakeover(state: LifeState, journey: PetJourneyView | null | undefined, nowMs: number): boolean {
  const b = state.dlcCompanion?.pets?.boarding;
  return Boolean(b?.active) || (b ? localDayKey(b.lastSettledAtMs) === localDayKey(nowMs) : false) || !isPetStrictHome(journey);
}

export function hirePetSitter(
  state: LifeState,
  plan: unknown,
  now: Date,
  opts?: { strictHome?: boolean },
): PetActionResult {
  const mode: PetSitterPlan | null = plan === 'feed' ? 'feed' : plan === 'full' ? 'full' : null;
  if (!mode) return { ok: false, reason: '没有这种照看套餐，可选：日粮代喂 / 喂食陪玩全托。', code: 'INVALID_PLAN' };
  const blocked = petInteractionBlockReason(state, opts?.strictHome !== false);
  if (blocked) return { ok: false, reason: blocked, code: 'PET_BLOCKED' };
  const pets = getPetsState(state);
  if (!pets.owned.length) {
    return { ok: false, reason: '还没有领养居家宠物，领养后才能雇用照看帮手。', code: 'PET_NOT_FOUND' };
  }
  const prev = pets.sitter && pets.sitter.mode !== 'off' ? pets.sitter : null;
  // 换套餐沿用当天锚点（当天不二次收费）；重新雇用从今天起算，不追扣停雇期间。
  pets.sitter = { mode, hiredAtMs: now.getTime(), lastRunDay: prev?.lastRunDay ?? '', lastSummary: '' };
  return { ok: true, plan: mode };
}

export function unhirePetSitter(state: LifeState): PetActionResult {
  const s = getPetsState(state).sitter;
  if (!s || s.mode === 'off') return { ok: false, reason: '眼下没有雇居家宠物照看帮手。', code: 'SITTER_NOT_HIRED' };
  s.mode = 'off';
  s.lastSummary = '已停雇居家宠物照看帮手。';
  return { ok: true };
}

export interface PetSitterResult {
  changed: boolean;
  paidTotal: number;
  stopped: boolean;
  events: PetSettlementEvent[];
}

function dayKeyMs(key: string): number {
  const [y, m, d] = key.split('-').map(Number);
  return new Date(y, m - 1, d).getTime();
}

function dayKeyShift(key: string, deltaDays: number): string {
  return localDayKey(dayKeyMs(key) + deltaDays * 86_400_000);
}

/**
 * 居家宠托按日结算（必须在 settlePetBoarding 之后跑）。四道防重复扣费：
 * ① 外出托管优先（含当日已托管/邻里互助、非严格居家）→ 暂免 ¥0；
 * ② 无宠物 → 暂停 ¥0（DLC 关闭由调用方 enabled=false 拦截，重开走 resumePetTracking）；
 * ③ 当日主人已亲手照顾的宠物不再计费；
 * ④ 只扣 ownCash，最多补结 7 天，付不起当天全套餐即自动停雇、不欠账。
 */
export function settlePetSitter(
  state: LifeState,
  now: Date,
  journey?: PetJourneyView | null,
  opts?: { enabled?: boolean },
): PetSitterResult {
  const res: PetSitterResult = { changed: false, paidTotal: 0, stopped: false, events: [] };
  if (opts?.enabled === false) return res;
  const pets = getPetsState(state);
  const s = pets.sitter;
  if (!s || s.mode === 'off') return res;
  const nowMs = now.getTime();
  const today = localDayKey(nowMs);
  if (!pets.owned.length || petSitterTakeover(state, journey, nowMs)) {
    if (s.lastRunDay !== today) { s.lastRunDay = today; res.changed = true; }
    return res;
  }
  const elapsed = s.lastRunDay ? Math.round((dayKeyMs(today) - dayKeyMs(s.lastRunDay)) / 86_400_000) : 1;
  const days = Math.min(PET_SITTER_MAX_CATCHUP_DAYS, elapsed);
  if (days <= 0) return res;
  const full = s.mode === 'full';
  const plan = s.mode;
  const names = (list: PetRecord[]) => list.map((p) => p.name).join('、');
  const fedOn = (p: PetRecord, day: string) => (p.fedDays ?? []).includes(day);
  const pettedOn = (p: PetRecord, day: string) => p.lastPetAtMs !== undefined && localDayKey(p.lastPetAtMs) === day;
  const careDays = new Map<PetRecord, number>();
  const caredToday: PetRecord[] = [];
  for (let back = days - 1; back >= 0; back -= 1) {
    const day = back === 0 ? today : dayKeyShift(today, -back);
    const todo = pets.owned.filter((p) => !fedOn(p, day) || (full && back === 0 && !pettedOn(p, day)));
    const fee = todo.reduce((sum, p) => sum + petSitterDailyFee(p, plan), 0);
    if (fee <= 0) continue;
    if (Math.max(0, round2(state.money.ownCash ?? 0)) < fee) {
      s.mode = 'off';
      s.lastSummary = `自有资金不够支付${back > 0 ? '往日补结的' : '今日'}居家宠物照看费（需要 ${fee} 元），已自动停雇，不欠账、不动零花钱。`;
      res.stopped = true;
      res.events.push({ petId: todo[0]!.id, day: today, slot: 'sitter', text: `居家宠托：${s.lastSummary}`, trigger: 'debounce' });
      break;
    }
    for (const p of todo) {
      debitWallet(state, { amount: petSitterDailyFee(p, plan), scope: 'own_only' });
      p.fedDays = [...new Set([...(p.fedDays ?? []), day])].slice(-30);
      careDays.set(p, (careDays.get(p) ?? 0) + 1);
      if (back === 0) caredToday.push(p);
    }
    res.paidTotal = round2(res.paidTotal + fee);
  }
  s.lastRunDay = today;
  res.changed = true;
  for (const [p, n] of careDays) {
    p.intimacy = Math.min(100, Math.round((p.intimacy + n * (full ? 9 : 3)) * 100) / 100);
  }
  if (res.stopped) return res;
  const label = PET_SITTER_PLANS[plan].label;
  if (caredToday.length) {
    for (const p of caredToday) {
      p.lastFedAtMs = nowMs;
      if (full) p.lastPetAtMs = nowMs;
    }
    bumpPetMood(state, full ? { cozy: 10, fatigue: -5 } : { cozy: 4, fatigue: -2 });
  }
  const text = `居家宠托（${label}）：${names(caredToday.length ? caredToday : pets.owned)}`
    + (caredToday.length ? `今天${full ? '已喂食并陪玩' : '已喂食'}` : '今天已经喂过')
    + (res.paidTotal > 0 ? `，付自有资金 ${res.paidTotal} 元${days > 1 ? '（含往日补结）' : ''}` : '，¥0 不重复收费') + '。';
  s.lastSummary = text;
  if (res.paidTotal > 0) {
    res.events.push({ petId: (caredToday[0] ?? pets.owned[0])!.id, day: today, slot: 'sitter', text, trigger: 'debounce' });
  }
  return res;
}

export function petDailyFoodCost(pet: PetRecord): number {
  const breed = PET_BREEDS[pet.breed as PetBreedId];
  return breed ? Math.round(breed.dailyFood * PET_BOARDING_DAILY_MULT) : 0;
}

export function formatPetStatus(state: LifeState, now: Date = new Date()): string {
  const pets = state.dlcCompanion?.pets;
  const owned = pets?.owned ?? [];
  const today = localDayKey(now.getTime());
  const lines: string[] = [];
  if (!owned.length) {
    lines.push('还没有领养居家宠物（可领养：橘猫 ¥180 / 中华田园犬 ¥200 / 布丁仓鼠 ¥60 / 虎皮鹦鹉 ¥90）。');
  } else {
    lines.push(`居家宠物（${owned.length}/${PET_MAX_COUNT} 只）：`);
    for (const p of owned) {
      const breed = PET_BREEDS[p.breed as PetBreedId];
      const toys = (p.toys ?? []).map((id) => PET_TOYS[id]?.name || id).join('、') || '暂无玩具';
      lines.push(
        `- ${p.name}（${p.id} · ${breed?.label || p.breed}）今日${(p.fedDays ?? []).includes(today) ? '已喂' : '未喂'} · 亲密度 ${p.intimacy}/100 · 日粮 ${breed?.dailyFood ?? 0} 元 · 玩具：${toys}`,
      );
    }
  }
  const s = pets?.sitter;
  if (s && s.mode !== 'off') {
    const plan: PetSitterPlan = s.mode;
    const perPet = owned.map((p) => `${p.name} ¥${petSitterDailyFee(p, plan)}`).join(' / ');
    lines.push(`居家宠托：${PET_SITTER_PLANS[plan].label}中（每只每天 ${perPet}，只扣自有资金）${s.lastSummary ? ` · ${s.lastSummary}` : ''}`);
  } else {
    lines.push('居家宠托：未雇用（可雇日粮代喂或喂食陪玩全托，每只每天按日粮价加 2 / 4 元）。');
  }
  const b = pets?.boarding;
  if (b) {
    lines.push(
      `托管：${b.active ? '进行中' : '未进行'} · 模式 ${b.mode === 'travel' ? '在外托管' : '邻里免费互助'} · 本趟已计 ${b.chargedDays}/${PET_BOARDING_MAX_DAYS} 天${b.active ? ` · 行程 ${b.tripKey}` : ''}。`,
    );
  } else {
    lines.push('托管：当前未托管（严格居家可互动喂食/抚摸/买玩具）。');
  }
  return lines.join('\n');
}
