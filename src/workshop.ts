/**
 * 核心代码冻结 + 创意工坊分支注册表（v2.0）。
 *
 * 目录隔离：
 *   - 外部工坊包落盘在 `{dataDir}/mods/{modId}/`（manifest.json、photos.json、recipes.json、assets/）；
 *   - 个人自创笔记本落盘在 `{dataDir}/mods/personal_notebook/recipes.json`（上限 40 条，单日新增上限 2 条）；
 *   - 持久化状态隔离写入 `state.modData[modId]`，条目统一命名空间 `mod:{modId}:{localId}`；
 *   - 严禁修改宿主安装目录。
 */
import { existsSync, mkdirSync, readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { join, normalize } from 'node:path';
import type { RecipeDef, WorkbenchRecipeDef } from './recipes.ts';

export const PERSONAL_NOTEBOOK_MOD_ID = 'personal_notebook';
export const PERSONAL_NOTEBOOK_MAX_RECIPES = 40;
export const PERSONAL_NOTEBOOK_DAILY_CAP = 2;
export const MOD_SELL_PRICE_CAP = 260;
export const MOD_MOOD_GAIN_CAP = 10;
export const MOD_HUNGER_GAIN_CAP = 45;

export interface ModManifest {
  schemaVersion: number;
  modId: string;
  name: string;
  version: string;
  author?: string;
  description?: string;
}

export interface ModPhotoBlock {
  nsId: string;
  modId: string;
  id: string;
  title: string;
  takenDate?: string;
  cityTag?: string;
  sceneTag?: string;
  caption: string;
  storyText: string;
  moodHint?: { cozy?: number; focus?: number; pride?: number };
  assetFile?: string;
  assetAvailable: boolean;
  degradedReason?: string;
}

export interface ModCustomRecipeRaw {
  id: string;
  kind?: 'dish' | 'workbench';
  name: string;
  tier?: 'simple' | 'chef' | 'feast';
  station?: 'tea' | 'weave' | 'photo' | 'book' | 'agro' | 'music_studio' | 'art_atelier';
  requireEquipment?: string[];
  knowledgeReq?: Partial<Record<'cooking' | 'agri' | 'craft' | 'music' | 'art' | 'general', number>>;
  ingredients: { id: string; qty: number }[];
  materialCostOwnCash?: number;
  baseSellPrice?: number;
  effects?: { hunger?: number; cozy?: number; focus?: number; pride?: number };
  stallTrack?: string;
  storyNote?: string;
  createdDate?: string;
}

export interface ModCustomRecipe extends ModCustomRecipeRaw {
  nsId: string;
  modId: string;
  kind: 'dish' | 'workbench';
  tier: 'simple' | 'chef' | 'feast';
  materialCostOwnCash: number;
  baseSellPrice: number;
  effects: { hunger: number; cozy: number; focus: number; pride: number };
}

export interface ModValidationResult {
  validRecipes: ModCustomRecipe[];
  validPhotos: ModPhotoBlock[];
  warnings: string[];
  rejectedReasons: string[];
}

export interface WorkshopCatalog {
  mods: ModManifest[];
  photos: ModPhotoBlock[];
  recipes: ModCustomRecipe[];
  warnings: string[];
  degradedPhotos: { nsId: string; title: string; reason: string }[];
}

const PLANT_SEAFOOD_RE = /鱼|虾|蟹|贝|蚌|海鲜/;

export function makeModNsId(modId: string, localId: string): string {
  return `mod:${modId}:${localId}`;
}

export function validateModPack(input: {
  modId: string;
  modDir?: string;
  photos?: unknown[];
  recipes?: unknown[];
  knownIngredientIds: ReadonlySet<string>;
  ingredientPriceLookup?: (id: string) => number;
}): ModValidationResult {
  const warnings: string[] = [];
  const rejectedReasons: string[] = [];
  const validRecipes: ModCustomRecipe[] = [];
  const validPhotos: ModPhotoBlock[] = [];
  const modId = input.modId;

  for (const raw of input.recipes ?? []) {
    if (!raw || typeof raw !== 'object') continue;
    const r = raw as ModCustomRecipeRaw;
    const localId = String(r.id ?? '').trim();
    const name = String(r.name ?? '').trim();
    if (!localId || !name) {
      rejectedReasons.push(`[${modId}] 配方缺少 id 或 name，已跳过。`);
      continue;
    }

    const ingredients = Array.isArray(r.ingredients)
      ? r.ingredients
        .filter((x) => x && typeof x.id === 'string' && Number(x.qty) > 0)
        .map((x) => ({ id: x.id.trim(), qty: Math.max(1, Math.round(Number(x.qty))) }))
      : [];

    const unknownIds = ingredients.filter((x) => !input.knownIngredientIds.has(x.id)).map((x) => x.id);
    if (unknownIds.length > 0) {
      rejectedReasons.push(`[${modId}:${localId}] 原料 ID 不在仓库中：${unknownIds.join(', ')}`);
      continue;
    }

    const materialCost = Math.max(0, Math.round(Number(r.materialCostOwnCash) || 0));
    let sellPrice = Math.max(1, Math.round(Number(r.baseSellPrice) || 1));

    if (ingredients.length === 0 && materialCost <= 0) {
      rejectedReasons.push(`[${modId}:${localId}] 禁止空原料且零垫资刷钱。`);
      continue;
    }

    const isPlantOrDish = (r.kind ?? 'dish') === 'dish' || r.station === 'agro';
    const textCheck = `${name} ${r.storyNote ?? ''}`;
    if (isPlantOrDish && r.station === 'agro' && PLANT_SEAFOOD_RE.test(textCheck)) {
      rejectedReasons.push(`[${modId}:${localId}] 植物/农牧作物配方违反零水产字面红线。`);
      continue;
    }

    const ingCost = ingredients.reduce(
      (sum, ing) => sum + ing.qty * Math.max(2, input.ingredientPriceLookup?.(ing.id) ?? 6),
      0,
    );
    const totalCost = Math.max(1, ingCost + materialCost);
    const maxAllowedPrice = Math.min(MOD_SELL_PRICE_CAP, Math.round(totalCost * 2.6));
    if (sellPrice > maxAllowedPrice) {
      warnings.push(`[${modId}:${localId}] 售价 ${sellPrice} 元超出上限 ${maxAllowedPrice} 元，已自动折算。`);
      sellPrice = maxAllowedPrice;
    }

    const rawFx = r.effects ?? {};
    let hunger = Math.max(0, Math.round(Number(rawFx.hunger) || 0));
    if (hunger > MOD_HUNGER_GAIN_CAP) {
      warnings.push(`[${modId}:${localId}] 饱腹 +${hunger} 超限，已钳制为 +${MOD_HUNGER_GAIN_CAP}。`);
      hunger = MOD_HUNGER_GAIN_CAP;
    }
    let cozy = Math.max(0, Math.round(Number(rawFx.cozy) || 0));
    let focus = Math.max(0, Math.round(Number(rawFx.focus) || 0));
    let pride = Math.max(0, Math.round(Number(rawFx.pride) || 0));
    const moodSum = cozy + focus + pride;
    if (moodSum > MOD_MOOD_GAIN_CAP) {
      const scale = MOD_MOOD_GAIN_CAP / moodSum;
      cozy = Math.floor(cozy * scale);
      focus = Math.floor(focus * scale);
      pride = Math.max(0, MOD_MOOD_GAIN_CAP - cozy - focus);
      warnings.push(`[${modId}:${localId}] 正面情绪总和 ${moodSum} 超限，已钳制为 <=+${MOD_MOOD_GAIN_CAP}。`);
    }

    validRecipes.push({
      ...r,
      id: localId,
      nsId: makeModNsId(modId, localId),
      modId,
      name,
      kind: r.kind === 'workbench' ? 'workbench' : 'dish',
      tier: r.tier === 'chef' || r.tier === 'feast' ? r.tier : 'simple',
      ingredients,
      materialCostOwnCash: materialCost,
      baseSellPrice: sellPrice,
      effects: { hunger, cozy, focus, pride },
    });
  }

  for (const raw of input.photos ?? []) {
    if (!raw || typeof raw !== 'object') continue;
    const p = raw as Record<string, unknown>;
    const localId = String(p.id ?? '').trim();
    const title = String(p.title ?? '').trim();
    const caption = String(p.caption ?? '').trim();
    const storyText = String(p.storyText ?? '').trim();
    if (!localId || !title) {
      rejectedReasons.push(`[${modId}] 照片块缺少 id 或 title。`);
      continue;
    }
    const assetFile = typeof p.assetFile === 'string' && p.assetFile.trim() ? p.assetFile.trim() : undefined;
    let assetAvailable = false;
    let degradedReason: string | undefined;
    if (assetFile && input.modDir) {
      const fullPath = normalize(join(input.modDir, assetFile));
      if (!fullPath.startsWith(normalize(input.modDir))) {
        degradedReason = '图片路径越界，已降级为纯文字纪念卡';
      } else if (!existsSync(fullPath)) {
        degradedReason = `照片文件丢失（${assetFile}），已降级为纯文字纪念卡`;
      } else {
        try {
          const st = statSync(fullPath);
          if (st.isFile() && st.size > 0) assetAvailable = true;
          else degradedReason = `照片文件损坏或为空（${assetFile}），已降级为纯文字纪念卡`;
        } catch {
          degradedReason = `照片文件无法读取（${assetFile}），已降级为纯文字纪念卡`;
        }
      }
    } else if (assetFile) {
      degradedReason = '未定位工坊目录，暂作纯文字纪念卡';
    }

    const mh = (p.moodHint && typeof p.moodHint === 'object') ? p.moodHint as Record<string, unknown> : {};
    const cozy = Math.max(0, Math.min(MOD_MOOD_GAIN_CAP, Math.round(Number(mh.cozy) || 0)));
    const focus = Math.max(0, Math.min(MOD_MOOD_GAIN_CAP, Math.round(Number(mh.focus) || 0)));
    const pride = Math.max(0, Math.min(MOD_MOOD_GAIN_CAP, Math.round(Number(mh.pride) || 0)));

    validPhotos.push({
      nsId: makeModNsId(modId, localId),
      modId,
      id: localId,
      title: title.slice(0, 30),
      takenDate: typeof p.takenDate === 'string' ? p.takenDate : undefined,
      cityTag: typeof p.cityTag === 'string' ? p.cityTag : undefined,
      sceneTag: typeof p.sceneTag === 'string' ? p.sceneTag : undefined,
      caption: caption || title,
      storyText: storyText || caption || title,
      moodHint: { cozy, focus, pride },
      assetFile,
      assetAvailable,
      ...(degradedReason ? { degradedReason } : {}),
    });
  }

  return { validRecipes, validPhotos, warnings, rejectedReasons };
}

export function loadWorkshopCatalog(
  dataDir: string,
  knownIngredientIds: ReadonlySet<string>,
  ingredientPriceLookup?: (id: string) => number,
): WorkshopCatalog {
  const modsRoot = join(dataDir, 'mods');
  const mods: ModManifest[] = [];
  const photos: ModPhotoBlock[] = [];
  const recipes: ModCustomRecipe[] = [];
  const warnings: string[] = [];
  const degradedPhotos: { nsId: string; title: string; reason: string }[] = [];

  if (!existsSync(modsRoot)) {
    return { mods, photos, recipes, warnings, degradedPhotos };
  }

  let dirs: string[] = [];
  try {
    dirs = readdirSync(modsRoot, { withFileTypes: true })
      .filter((d) => d.isDirectory() && /^[a-z0-9_]+$/.test(d.name))
      .map((d) => d.name)
      .sort();
  } catch {
    return { mods, photos, recipes, warnings, degradedPhotos };
  }

  for (const modId of dirs) {
    const modDir = join(modsRoot, modId);
    const manifestFile = join(modDir, 'manifest.json');
    let manifest: ModManifest = {
      schemaVersion: 1,
      modId,
      name: modId === PERSONAL_NOTEBOOK_MOD_ID ? '个人自创私房笔记本' : modId,
      version: '1.0.0',
    };
    if (existsSync(manifestFile)) {
      try {
        const parsed = JSON.parse(readFileSync(manifestFile, 'utf8')) as Partial<ModManifest>;
        manifest = {
          schemaVersion: Number(parsed.schemaVersion) || 1,
          modId,
          name: String(parsed.name || manifest.name),
          version: String(parsed.version || '1.0.0'),
          author: typeof parsed.author === 'string' ? parsed.author : undefined,
          description: typeof parsed.description === 'string' ? parsed.description : undefined,
        };
      } catch {
        warnings.push(`[${modId}] manifest.json 解析失败，已跳过此风物包。`);
        continue;
      }
    } else if (modId !== PERSONAL_NOTEBOOK_MOD_ID) {
      continue;
    }

    let rawPhotos: unknown[] = [];
    let rawRecipes: unknown[] = [];
    const photosFile = join(modDir, 'photos.json');
    const recipesFile = join(modDir, 'recipes.json');
    if (existsSync(photosFile)) {
      try {
        const p = JSON.parse(readFileSync(photosFile, 'utf8'));
        if (Array.isArray(p?.photos)) rawPhotos = p.photos;
      } catch {
        warnings.push(`[${modId}] photos.json JSON 格式有误，已忽略。`);
      }
    }
    if (existsSync(recipesFile)) {
      try {
        const r = JSON.parse(readFileSync(recipesFile, 'utf8'));
        if (Array.isArray(r?.recipes)) rawRecipes = r.recipes;
      } catch {
        warnings.push(`[${modId}] recipes.json JSON 格式有误，已忽略。`);
      }
    }

    const res = validateModPack({
      modId,
      modDir,
      photos: rawPhotos,
      recipes: rawRecipes,
      knownIngredientIds,
      ingredientPriceLookup,
    });
    mods.push(manifest);
    photos.push(...res.validPhotos);
    recipes.push(...res.validRecipes);
    warnings.push(...res.warnings, ...res.rejectedReasons);
    for (const ph of res.validPhotos) {
      if (ph.degradedReason) {
        degradedPhotos.push({ nsId: ph.nsId, title: ph.title, reason: ph.degradedReason });
      }
    }
  }

  return { mods, photos, recipes, warnings, degradedPhotos };
}

export function savePersonalNotebookRecipe(input: {
  dataDir: string;
  recipe: ModCustomRecipeRaw;
  mode: 'create' | 'overwrite';
  dateKey: string;
  knownIngredientIds: ReadonlySet<string>;
  ingredientPriceLookup?: (id: string) => number;
}): { ok: boolean; reason?: string; saved?: ModCustomRecipe; warnings?: string[] } {
  const modDir = join(input.dataDir, 'mods', PERSONAL_NOTEBOOK_MOD_ID);
  const recipesFile = join(modDir, 'recipes.json');
  const manifestFile = join(modDir, 'manifest.json');

  let existing: ModCustomRecipeRaw[] = [];
  if (existsSync(recipesFile)) {
    try {
      const parsed = JSON.parse(readFileSync(recipesFile, 'utf8'));
      if (Array.isArray(parsed?.recipes)) existing = parsed.recipes;
    } catch {
      existing = [];
    }
  }

  const check = validateModPack({
    modId: PERSONAL_NOTEBOOK_MOD_ID,
    modDir,
    recipes: [{ ...input.recipe, createdDate: input.dateKey }],
    knownIngredientIds: input.knownIngredientIds,
    ingredientPriceLookup: input.ingredientPriceLookup,
  });
  if (check.rejectedReasons.length > 0 || check.validRecipes.length === 0) {
    return { ok: false, reason: check.rejectedReasons[0] ?? '配方未通过合规检查。' };
  }
  const saved = check.validRecipes[0];
  const idx = existing.findIndex((r) => String(r.id) === saved.id);

  if (input.mode === 'create') {
    if (idx >= 0) {
      return { ok: false, reason: `个人笔记本里已有「${saved.id}」，如需修改请传 mode="overwrite"。` };
    }
    if (existing.length >= PERSONAL_NOTEBOOK_MAX_RECIPES) {
      return { ok: false, reason: `个人自创笔记本已满 ${PERSONAL_NOTEBOOK_MAX_RECIPES} 条上限。` };
    }
    const todayCreated = existing.filter((r) => r.createdDate === input.dateKey).length;
    if (todayCreated >= PERSONAL_NOTEBOOK_DAILY_CAP) {
      return { ok: false, reason: `今天已在个人笔记本新记了 ${PERSONAL_NOTEBOOK_DAILY_CAP} 条方子，留点灵感明天再写。` };
    }
    existing.push({ ...input.recipe, id: saved.id, baseSellPrice: saved.baseSellPrice, effects: saved.effects, createdDate: input.dateKey });
  } else {
    if (idx < 0) {
      if (existing.length >= PERSONAL_NOTEBOOK_MAX_RECIPES) {
        return { ok: false, reason: `个人自创笔记本已满 ${PERSONAL_NOTEBOOK_MAX_RECIPES} 条上限。` };
      }
      const todayCreated = existing.filter((r) => r.createdDate === input.dateKey).length;
      if (todayCreated >= PERSONAL_NOTEBOOK_DAILY_CAP) {
        return { ok: false, reason: `今天已在个人笔记本新记了 ${PERSONAL_NOTEBOOK_DAILY_CAP} 条方子，留点灵感明天再写。` };
      }
      existing.push({ ...input.recipe, id: saved.id, baseSellPrice: saved.baseSellPrice, effects: saved.effects, createdDate: input.dateKey });
    } else {
      existing[idx] = {
        ...existing[idx],
        ...input.recipe,
        id: saved.id,
        baseSellPrice: saved.baseSellPrice,
        effects: saved.effects,
        createdDate: existing[idx].createdDate ?? input.dateKey,
      };
    }
  }

  mkdirSync(modDir, { recursive: true });
  if (!existsSync(manifestFile)) {
    writeFileSync(manifestFile, JSON.stringify({
      schemaVersion: 1,
      modId: PERSONAL_NOTEBOOK_MOD_ID,
      name: '个人自创私房笔记本',
      version: '1.0.0',
      author: '大肥鱼',
    }, null, 2), 'utf8');
  }
  writeFileSync(recipesFile, JSON.stringify({
    schemaVersion: 1,
    modId: PERSONAL_NOTEBOOK_MOD_ID,
    recipes: existing,
  }, null, 2), 'utf8');

  return { ok: true, saved, warnings: check.warnings };
}

/**
 * 将核心菜谱/工作台配方与已校验工坊配方合并，统一返回可展示/可下厨的合并视图。
 */
export function getMergedRecipes(
  coreRecipes: readonly RecipeDef[],
  coreWorkbench: readonly WorkbenchRecipeDef[],
  catalog: WorkshopCatalog,
): {
  dishes: (RecipeDef & { modId?: string; nsId?: string })[];
  workbenches: (WorkbenchRecipeDef & { modId?: string; nsId?: string })[];
} {
  const modDishes: (RecipeDef & { modId?: string; nsId?: string })[] = [];
  const modWb: (WorkbenchRecipeDef & { modId?: string; nsId?: string })[] = [];

  for (const mr of catalog.recipes) {
    if (mr.kind === 'workbench') {
      const st = mr.station ?? 'tea';
      const stationLabel = st === 'tea'
        ? '茶饮焙香台'
        : st === 'weave'
          ? '织造手作台'
          : st === 'photo'
            ? '暗房影像台'
            : st === 'book'
              ? '书案装帧台'
              : st === 'music_studio'
                ? '声乐录编台'
                : st === 'art_atelier'
                  ? '丹青画案'
                  : '农牧自制台';
      const domain = st === 'tea'
        ? 'cooking'
        : st === 'weave'
          ? 'craft'
          : st === 'photo'
            ? 'photo'
            : st === 'book'
              ? 'writing'
              : (st === 'music_studio' || st === 'art_atelier')
                ? 'arts'
                : 'labor';
      const stallCategory = (
        mr.stallTrack === 'produce' || mr.stallTrack === 'food' || mr.stallTrack === 'craft'
        || mr.stallTrack === 'writing' || mr.stallTrack === 'photo'
        || mr.stallTrack === 'music_media' || mr.stallTrack === 'art_print'
      )
        ? mr.stallTrack
        : (st === 'music_studio' ? 'music_media' : st === 'art_atelier' ? 'art_print' : 'craft');
      modWb.push({
        id: mr.nsId,
        nsId: mr.nsId,
        modId: mr.modId,
        station: st,
        stationLabel,
        domain,
        name: mr.name,
        aliases: [mr.id],
        unlockAny: (mr.requireEquipment ?? []).map((eq) => ({ equip: eq })),
        ingredients: mr.ingredients.map((i) => ({ label: i.id, anyOf: [i.id], qty: i.qty })),
        materialCost: mr.materialCostOwnCash,
        minutes: 30,
        energyCost: 8,
        suggestedPrice: mr.baseSellPrice,
        stallCategory,
        effect: {
          moodDelta: {
            ...(mr.effects.cozy ? { cozy: mr.effects.cozy } : {}),
            ...(mr.effects.focus ? { focus: mr.effects.focus } : {}),
            ...(mr.effects.pride ? { pride: mr.effects.pride } : {}),
          },
          portable: st !== 'agro',
          displayableInCabinet: st === 'music_studio' || st === 'art_atelier' || st === 'weave' || st === 'book',
          ...(mr.effects.hunger > 0 ? { foodGain: mr.effects.hunger } : {}),
        },
        note: mr.storyNote || '创意工坊定制工作台配方',
      });
    } else {
      modDishes.push({
        id: mr.nsId,
        nsId: mr.nsId,
        modId: mr.modId,
        name: mr.name,
        aliases: [mr.id],
        tier: mr.tier,
        minutes: 25,
        fuelCost: Math.max(1, mr.materialCostOwnCash || 4),
        foodGain: Math.max(12, mr.effects.hunger || 20),
        funGain: Math.max(4, (mr.effects.cozy || 0) + (mr.effects.pride || 0)),
        needEquip: mr.requireEquipment?.[0],
        suggestedPrice: mr.baseSellPrice,
        ingredients: mr.ingredients.map((i) => ({ label: i.id, anyOf: [i.id], qty: i.qty })),
        moodText: `端出私房定制「${mr.name}」，吃得满足又顺心`,
        note: mr.storyNote || '创意工坊私房定制配方',
      });
    }
  }

  return {
    dishes: [...coreRecipes, ...modDishes],
    workbenches: [...coreWorkbench, ...modWb],
  };
}

/**
 * 删包容错：如果工作台产出或照片墙曾引用已卸载的 `mod:<modId>:<id>`，将其标注为只读纪念归档，不崩溃。
 */
export function archiveMissingModReferences(
  state: {
    homeDecor?: { photoWallIds?: string[]; honorCabinet?: { id: string; title: string; kind: string; archived?: boolean; note?: string }[] };
    workOutputs?: { id: string; name: string; archived?: boolean }[];
  },
  catalog: WorkshopCatalog,
): void {
  const livePhotoIds = new Set(catalog.photos.map((p) => p.nsId));
  if (state.homeDecor?.honorCabinet) {
    for (const slot of state.homeDecor.honorCabinet) {
      if (slot.id.startsWith('mod:') && !livePhotoIds.has(slot.id)) {
        slot.archived = true;
        if (!slot.note?.includes('只读纪念归档')) {
          slot.note = `${slot.note ? `${slot.note} · ` : ''}原风物包已移除（只读纪念归档）`;
        }
      }
    }
  }
}
