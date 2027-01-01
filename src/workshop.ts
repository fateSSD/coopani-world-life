/**
 * 创意工坊 V1 —— 原子安装、开关表、在线索引与五大纯 JSON 合并注册表。
 *
 * 目录结构（{dataDir}/mods/）：
 *   - enabled.json         启用开关表
 *   - catalog-cache.json   在线索引本地离线缓存
 *   - .staging/            临时解压校验与原子替换工作区
 *   - personal_notebook/   个人自创配方本（系统保留，禁止卸载）
 *   - {modId}/             风物包目录（含 manifest.json / .workshop-meta.json / 五类 JSON / assets/）
 *
 * 严格约束：
 *   - 零代码白名单与平衡护栏全权复用 `src/workshop-schema.ts`；
 *   - 零宿主目录修改、+0 模型工具、+0 常驻 Prompt Token；
 *   - 停用或卸载任意风物包均平滑降级，零坏档、不扣负现金。
 */
import { createHash } from 'node:crypto';
import {
  cpSync,
  existsSync,
  lstatSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  realpathSync,
  renameSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { dirname, extname, join, resolve, sep } from 'node:path';
import { BUILTIN_TOWN, type TownView } from './bridge.ts';
import type { HomeDecorItemDef } from './home-decor.ts';
import type { JobDef } from './jobs.ts';
import { pushNotice, type NoticeBoardItem } from './notice-board.ts';
import type { RecipeDef, WorkbenchRecipeDef } from './recipes.ts';
import type { SpecialtyDef } from './town-life.ts';
import {
  buildCoreIngredientRegistry,
  IMAGE_PACK_EXTS,
  MAX_IMAGE_BYTES,
  MAX_PACK_TOTAL_BYTES,
  makeModNsId,
  MOD_HUNGER_GAIN_CAP,
  MOD_ID_RE,
  MOD_MOOD_GAIN_CAP,
  MOD_SELL_PRICE_CAP,
  parseZipSafe,
  PERSONAL_NOTEBOOK_DAILY_CAP,
  PERSONAL_NOTEBOOK_MAX_RECIPES,
  PERSONAL_NOTEBOOK_MOD_ID,
  readCoreVersion,
  validateModContent,
  verifyPackDir,
  type ModCityDef,
  type ModCustomRecipe,
  type ModCustomRecipeRaw,
  type ModFurnitureDef,
  type ModJobDef,
  type ModManifest,
  type ModPhotoBlock,
  type PackSummaryCounts,
  type PackVerifyReport,
} from './workshop-schema.ts';

export {
  makeModNsId,
  MOD_HUNGER_GAIN_CAP,
  MOD_MOOD_GAIN_CAP,
  MOD_SELL_PRICE_CAP,
  PERSONAL_NOTEBOOK_DAILY_CAP,
  PERSONAL_NOTEBOOK_MAX_RECIPES,
  PERSONAL_NOTEBOOK_MOD_ID,
  type ModCityDef,
  type ModCustomRecipe,
  type ModCustomRecipeRaw,
  type ModFurnitureDef,
  type ModJobDef,
  type ModManifest,
  type ModPhotoBlock,
  type PackSummaryCounts,
  type PackVerifyReport,
};

export interface EnabledPacksFile {
  schemaVersion: 1;
  packs: Record<string, { enabled: boolean; updatedAtMs: number }>;
}

export interface WorkshopPackMeta {
  schemaVersion: 1;
  source: 'zip' | 'catalog';
  installedAtMs: number;
  checksum: string;
  version?: string;
  downloadUrl?: string;
  fileName?: string;
}

export interface InstalledWorkshopPack {
  modId: string;
  manifest: ModManifest | null;
  status: 'ok' | 'warn' | 'error';
  errors: string[];
  warnings: string[];
  summary: PackSummaryCounts;
  enabled: boolean;
  source: 'local' | 'zip' | 'catalog';
  isBuiltinNotebook: boolean;
  installedAtMs?: number;
  checksum?: string;
  fileCount: number;
  sizeBytes: number;
}

export interface ModValidationResult {
  validRecipes: ModCustomRecipe[];
  validPhotos: ModPhotoBlock[];
  warnings: string[];
  rejectedReasons: string[];
}

export interface WorkshopCatalog {
  mods: ModManifest[];
  installedPacks: InstalledWorkshopPack[];
  cities: ModCityDef[];
  specialties: SpecialtyDef[];
  jobs: ModJobDef[];
  recipes: ModCustomRecipe[];
  furniture: ModFurnitureDef[];
  photos: ModPhotoBlock[];
  warnings: string[];
  degradedPhotos: { nsId: string; title: string; reason: string }[];
  migrationStatus?: ModsRootStatus;
  migrationBlocked?: boolean;
}

export interface OnlineCatalogPackEntry {
  modId: string;
  name: string;
  version: string;
  author?: string;
  description?: string;
  minCoreVersion?: string;
  tags?: string[];
  tokenImpact: 0;
  summary: PackSummaryCounts;
  sizeBytes: number;
  sha256: string;
  downloadUrl: string;
  updatedAt?: string;
}

export interface OnlineCatalogResponse {
  ok: boolean;
  offline: boolean;
  fromCache: boolean;
  reason?: string;
  generatedAt?: string;
  cachedAtMs?: number;
  packs: OnlineCatalogPackEntry[];
}

function atomicWriteText(targetPath: string, content: string): void {
  mkdirSync(dirname(targetPath), { recursive: true });
  const tmpPath = `${targetPath}.tmp-${process.pid}-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`;
  try {
    writeFileSync(tmpPath, content, 'utf8');
    renameSync(tmpPath, targetPath);
  } catch (err) {
    try { rmSync(tmpPath, { force: true }); } catch { /* ignore */ }
    throw err;
  }
}

export const MODS_DIR_NAME = 'life-mods';
const LEGACY_MODS_DIR_NAME = 'mods';

export type ModsRootStatus = 'ready_new' | 'empty_none' | 'migration_blocked' | 'dual_root';

export interface ModsRootResolution {
  status: ModsRootStatus;
  readDir: string;
  writeDir: string | null;
  targetDir: string;
  legacyDir: string;
  blockedReason?: string;
  blockedPackIds?: string[];
  migrationBlocked?: boolean;
  warnings: string[];
}

function isRealNormalDir(dirPath: string): boolean {
  try {
    const st = lstatSync(dirPath);
    return !st.isSymbolicLink() && st.isDirectory();
  } catch {
    return false;
  }
}

function readRawEnabledPacks(filePath: string): Record<string, { enabled: boolean; updatedAtMs: number }> {
  const packs: Record<string, { enabled: boolean; updatedAtMs: number }> = Object.create(null);
  if (!existsSync(filePath)) return packs;
  try {
    const parsed = JSON.parse(readFileSync(filePath, 'utf8')) as Partial<EnabledPacksFile>;
    if (parsed.packs && typeof parsed.packs === 'object' && !Array.isArray(parsed.packs)) {
      for (const [k, v] of Object.entries(parsed.packs)) {
        if (k === '__proto__' || k === 'constructor' || k === 'prototype') continue;
        if (!MOD_ID_RE.test(k) && k !== PERSONAL_NOTEBOOK_MOD_ID) continue;
        if (!v || typeof v !== 'object') continue;
        packs[k] = {
          enabled: (v as { enabled?: unknown }).enabled !== false,
          updatedAtMs: Number((v as { updatedAtMs?: unknown }).updatedAtMs) || 0,
        };
      }
    }
  } catch { /* ignore */ }
  return packs;
}

function isEmptyWorkshopShell(dirPath: string): boolean {
  if (!isRealNormalDir(dirPath)) return false;
  try {
    const entries = readdirSync(dirPath, { withFileTypes: true });
    for (const e of entries) {
      if (e.name.startsWith('.')) continue;
      if (e.isDirectory()) return false;
      if (e.name === 'enabled.json') {
        const packs = readRawEnabledPacks(join(dirPath, 'enabled.json'));
        if (Object.keys(packs).length > 0) return false;
      } else if (e.name !== 'catalog-cache.json') {
        return false;
      }
    }
    return true;
  } catch {
    return false;
  }
}

const LEGACY_COPY_NAME_SUFFIX = '（旧本副本）';

function stripLegacyCopyNoteTag(note: unknown): string {
  return String(note ?? '')
    .replace(/\s*\[旧目录 mods 同编号「[^」]+」冲突副本，请挑选保留\]/g, '')
    .trim();
}

function canonicalRecipePayload(r: ModCustomRecipeRaw, opts?: { stripCopyDecor?: boolean }): string {
  let name = String(r.name ?? '').trim();
  let storyNote = String(r.storyNote ?? '').trim();
  if (opts?.stripCopyDecor) {
    if (name.endsWith(LEGACY_COPY_NAME_SUFFIX)) {
      name = name.slice(0, -LEGACY_COPY_NAME_SUFFIX.length);
    }
    storyNote = stripLegacyCopyNoteTag(storyNote);
  }
  return JSON.stringify({
    kind: r.kind,
    station: r.station ?? '',
    name,
    tier: r.tier,
    ingredients: r.ingredients,
    materialCostOwnCash: r.materialCostOwnCash ?? 0,
    baseSellPrice: r.baseSellPrice ?? 0,
    effects: r.effects ?? {},
    storyNote,
  });
}

function canonicalRecipeCompare(a: ModCustomRecipeRaw, b: ModCustomRecipeRaw): boolean {
  return String(a.id ?? '') === String(b.id ?? '') && canonicalRecipePayload(a) === canonicalRecipePayload(b);
}

function isEquivalentLegacyConflictCopy(existing: ModCustomRecipeRaw, sourceId: string, legacyRecipe: ModCustomRecipeRaw): boolean {
  const eid = String(existing.id ?? '');
  if (eid !== `${sourceId}_legacy_copy` && !eid.startsWith(`${sourceId}_legacy_copy_`)) return false;
  const expectedDecoratedName = `${String(legacyRecipe.name || sourceId).slice(0, 12)}${LEGACY_COPY_NAME_SUFFIX}`;
  const legacyNormalized: ModCustomRecipeRaw = {
    ...legacyRecipe,
    name: expectedDecoratedName,
  };
  return canonicalRecipePayload(existing, { stripCopyDecor: true }) === canonicalRecipePayload(legacyNormalized, { stripCopyDecor: true });
}

function reconcileDualPersonalNotebooks(targetRoot: string, legacyRoot: string): string[] {
  const warnings: string[] = [];
  const legacyFile = join(legacyRoot, PERSONAL_NOTEBOOK_MOD_ID, 'recipes.json');
  if (!existsSync(legacyFile)) return warnings;
  const targetDir = join(targetRoot, PERSONAL_NOTEBOOK_MOD_ID);
  const targetFile = join(targetDir, 'recipes.json');
  const targetManifest = join(targetDir, 'manifest.json');
  const legacyManifest = join(legacyRoot, PERSONAL_NOTEBOOK_MOD_ID, 'manifest.json');

  let legacyRecipes: ModCustomRecipeRaw[] = [];
  try {
    const parsed = JSON.parse(readFileSync(legacyFile, 'utf8'));
    if (Array.isArray(parsed?.recipes)) legacyRecipes = parsed.recipes;
  } catch {
    return warnings;
  }
  if (!legacyRecipes.length) return warnings;

  let targetRecipes: ModCustomRecipeRaw[] = [];
  if (existsSync(targetFile)) {
    try {
      const parsed = JSON.parse(readFileSync(targetFile, 'utf8'));
      if (Array.isArray(parsed?.recipes)) targetRecipes = parsed.recipes;
    } catch {
      targetRecipes = [];
    }
  }

  const nextRecipes: ModCustomRecipeRaw[] = [...targetRecipes];
  let changed = false;
  let skippedOverflowCount = 0;
  const existingIds = new Set(nextRecipes.map((r) => String(r.id)));
  for (const lr of legacyRecipes) {
    const lid = String(lr?.id || '').trim();
    if (!lid) continue;
    const match = nextRecipes.find((r) => String(r.id) === lid);
    if (!match) {
      if (nextRecipes.length >= PERSONAL_NOTEBOOK_MAX_RECIPES) {
        skippedOverflowCount++;
        continue;
      }
      nextRecipes.push(lr);
      existingIds.add(lid);
      changed = true;
    } else if (!canonicalRecipeCompare(match, lr)) {
      const alreadyCopied = nextRecipes.some((r) => isEquivalentLegacyConflictCopy(r, lid, lr));
      if (!alreadyCopied) {
        if (nextRecipes.length >= PERSONAL_NOTEBOOK_MAX_RECIPES) {
          skippedOverflowCount++;
          continue;
        }
        let conflictId = `${lid}_legacy_copy`;
        let seq = 2;
        while (existingIds.has(conflictId)) {
          conflictId = `${lid}_legacy_copy_${seq++}`;
        }
        const conflictCopy: ModCustomRecipeRaw = {
          ...lr,
          id: conflictId,
          name: `${String(lr.name || lid).slice(0, 12)}${LEGACY_COPY_NAME_SUFFIX}`,
          storyNote: `${lr.storyNote ? `${lr.storyNote} ` : ''}[旧目录 mods 同编号「${lid}」冲突副本，请挑选保留]`.trim(),
        };
        nextRecipes.push(conflictCopy);
        existingIds.add(conflictId);
        changed = true;
        warnings.push(`个人笔记本检测到旧目录 mods 与新目录 life-mods 存在同编号「${lid}」冲突配方，已保留旧副本「${conflictId}」供挑选，未静默覆盖。`);
      }
    }
  }

  if (skippedOverflowCount > 0) {
    warnings.push(`个人笔记本已达 ${PERSONAL_NOTEBOOK_MAX_RECIPES} 条上限，另有 ${skippedOverflowCount} 条旧目录配方待整理后并入，已保留现有可用版本。`);
  }

  if (changed) {
    // 写回前按 workshop-schema 整本校验（含 40 条上限），绝不写爆导致整本拒载
    if (nextRecipes.length > PERSONAL_NOTEBOOK_MAX_RECIPES) {
      warnings.push(`个人笔记本合并后将超出 ${PERSONAL_NOTEBOOK_MAX_RECIPES} 条上限，已放弃本次写入并保留原可用版本。`);
      return warnings;
    }
    const coreIng = buildCoreIngredientRegistry();
    const wholeCheck = validateModContent({
      modId: PERSONAL_NOTEBOOK_MOD_ID,
      modDir: targetDir,
      recipes: nextRecipes,
      photos: [],
      knownIngredientIds: coreIng.knownIds,
      ingredientPriceLookup: coreIng.priceLookup,
      allowPersonalNotebook: true,
    });
    if (wholeCheck.errors.length > 0) {
      warnings.push(`个人笔记本合并后整本校验未通过（${wholeCheck.errors[0]}），已保留原可用版本等待手工处理。`);
      return warnings;
    }
    try {
      mkdirSync(targetDir, { recursive: true });
      if (!existsSync(targetManifest)) {
        if (existsSync(legacyManifest)) {
          atomicWriteText(targetManifest, readFileSync(legacyManifest, 'utf8'));
        } else {
          atomicWriteText(targetManifest, JSON.stringify({
            schemaVersion: 1,
            modId: PERSONAL_NOTEBOOK_MOD_ID,
            name: '个人自创私房笔记本',
            version: '1.0.0',
            author: '大肥鱼',
          }, null, 2));
        }
      }
      atomicWriteText(targetFile, JSON.stringify({
        schemaVersion: 1,
        modId: PERSONAL_NOTEBOOK_MOD_ID,
        recipes: nextRecipes,
      }, null, 2));
    } catch (err) {
      warnings.push(`合并旧目录个人笔记本失败：${err instanceof Error ? err.message : String(err)}`);
    }
  }
  return warnings;
}

function collectRelativeFileSizes(rootDir: string, relPrefix = ''): Map<string, number> {
  const out = new Map<string, number>();
  const curDir = relPrefix ? join(rootDir, relPrefix) : rootDir;
  for (const ent of readdirSync(curDir, { withFileTypes: true })) {
    if (ent.name.startsWith('.')) continue;
    const rel = relPrefix ? `${relPrefix}/${ent.name}` : ent.name;
    const full = join(curDir, ent.name);
    const st = lstatSync(full);
    if (st.isSymbolicLink()) continue;
    if (st.isDirectory()) {
      for (const [k, v] of collectRelativeFileSizes(rootDir, rel)) out.set(k, v);
    } else if (st.isFile()) {
      out.set(rel, st.size);
    }
  }
  return out;
}

function atomicStageMigratePack(targetRoot: string, packName: string, srcDir: string, dstDir: string): { ok: boolean; reason?: string } {
  // 1) 首选同卷原子 rename（最快且零半包）
  try {
    renameSync(srcDir, dstDir);
    return { ok: true };
  } catch { /* 改走同卷独占暂存复制 + 完整性校验 + 原子发布 */ }

  const stagingRoot = join(targetRoot, '.staging');
  const stageDir = join(stagingRoot, `migrate-${packName}-${process.pid}-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`);
  const cleanupStaging = () => {
    try { rmSync(stageDir, { recursive: true, force: true }); } catch { /* ignore */ }
    try {
      if (existsSync(stagingRoot) && readdirSync(stagingRoot).length === 0) {
        rmSync(stagingRoot, { recursive: true, force: true });
      }
    } catch { /* ignore */ }
  };

  try {
    const srcFiles = collectRelativeFileSizes(srcDir);
    if (srcFiles.size === 0 || !srcFiles.has('manifest.json')) {
      return { ok: false, reason: '旧工坊包目录缺少 manifest.json 或无法读取完整清单' };
    }
    mkdirSync(stagingRoot, { recursive: true });
    cpSync(srcDir, stageDir, { recursive: true, errorOnExist: true });

    // 校验暂存目录完整：manifest.json 合法 JSON，且与源包全部普通文件数量、路径、字节完全一致
    const stagedManifestRaw = readFileSync(join(stageDir, 'manifest.json'), 'utf8');
    const stagedManifest = JSON.parse(stagedManifestRaw) as { modId?: unknown; name?: unknown };
    if (!stagedManifest || typeof stagedManifest !== 'object' || !stagedManifest.name) {
      throw new Error('暂存 manifest.json 校验失败');
    }
    const stagedFiles = collectRelativeFileSizes(stageDir);
    for (const [rel, expectedSize] of srcFiles) {
      if (stagedFiles.get(rel) !== expectedSize) {
        throw new Error(`文件「${rel}」复制不完整`);
      }
    }
    if (existsSync(dstDir)) {
      throw new Error('目标目录在暂存期间已存在');
    }
    renameSync(stageDir, dstDir);
    try {
      if (existsSync(stagingRoot) && readdirSync(stagingRoot).length === 0) {
        rmSync(stagingRoot, { recursive: true, force: true });
      }
    } catch { /* ignore */ }
    return { ok: true };
  } catch (err) {
    cleanupStaging();
    return { ok: false, reason: err instanceof Error ? err.message : String(err) };
  }
}

function reconcileDualWorkshopRoots(targetRoot: string, legacyRoot: string): {
  warnings: string[];
  migrationBlocked: boolean;
  blockedPackIds: string[];
} {
  const warnings: string[] = [];
  const blockedPackIds: string[] = [];
  let migrationBlocked = false;

  const legacyEnabled = readRawEnabledPacks(join(legacyRoot, 'enabled.json'));
  const targetEnabledFile = join(targetRoot, 'enabled.json');
  const targetEnabled = readRawEnabledPacks(targetEnabledFile);
  let enabledChanged = false;
  for (const [k, v] of Object.entries(legacyEnabled)) {
    if (!(k in targetEnabled)) {
      targetEnabled[k] = v;
      enabledChanged = true;
    } else if (targetEnabled[k].enabled !== v.enabled) {
      warnings.push(`工坊开关「${k}」在旧目录 mods 与新目录 life-mods 状态不一致，已保留新目录设置，未静默覆盖。`);
    }
  }
  if (enabledChanged) {
    try {
      atomicWriteText(targetEnabledFile, JSON.stringify({ schemaVersion: 1, packs: targetEnabled }, null, 2));
    } catch { /* ignore */ }
  }

  warnings.push(...reconcileDualPersonalNotebooks(targetRoot, legacyRoot));

  try {
    const legacyEntries = readdirSync(legacyRoot, { withFileTypes: true });
    for (const ent of legacyEntries) {
      if (ent.name.startsWith('.') || !ent.isDirectory()) continue;
      if (ent.name === PERSONAL_NOTEBOOK_MOD_ID) continue;
      const src = join(legacyRoot, ent.name);
      const dst = join(targetRoot, ent.name);
      if (!existsSync(dst)) {
        const res = atomicStageMigratePack(targetRoot, ent.name, src, dst);
        if (!res.ok) {
          migrationBlocked = true;
          blockedPackIds.push(ent.name);
          warnings.push(`旧目录独有工坊包「${ent.name}」因文件占用或权限暂未能完整迁入 life-mods（${res.reason || '迁移受阻'}），已保持原存档关联不受影响，解除占用重启后将自动补迁。`);
        }
      } else {
        warnings.push(`检测到旧目录 mods 与新目录 life-mods 同名工坊包「${ent.name}」，已保留新目录版本，未静默覆盖。`);
      }
    }
  } catch { /* ignore */ }

  return { warnings, migrationBlocked, blockedPackIds };
}

export function resolveModsRoot(dataDir: string): ModsRootResolution {
  const targetDir = join(dataDir, MODS_DIR_NAME);
  const legacyDir = join(dataDir, LEGACY_MODS_DIR_NAME);
  const targetExists = existsSync(targetDir);
  const legacyExists = existsSync(legacyDir);

  if (!targetExists && !legacyExists) {
    return { status: 'empty_none', readDir: targetDir, writeDir: targetDir, targetDir, legacyDir, warnings: [] };
  }
  if (targetExists && !legacyExists) {
    return { status: 'ready_new', readDir: targetDir, writeDir: targetDir, targetDir, legacyDir, warnings: [] };
  }

  const legacyIsDir = isRealNormalDir(legacyDir);
  if (!legacyIsDir) {
    return {
      status: targetExists ? 'ready_new' : 'empty_none',
      readDir: targetDir,
      writeDir: targetDir,
      targetDir,
      legacyDir,
      warnings: [],
    };
  }

  if (!targetExists) {
    try {
      renameSync(legacyDir, targetDir);
      return { status: 'ready_new', readDir: targetDir, writeDir: targetDir, targetDir, legacyDir, warnings: [] };
    } catch (err) {
      if (!existsSync(legacyDir) && existsSync(targetDir)) {
        return { status: 'ready_new', readDir: targetDir, writeDir: targetDir, targetDir, legacyDir, warnings: [] };
      }
      const msg = err instanceof Error ? err.message : String(err);
      const blockedReason = `旧工坊目录 mods 暂被占用或只读（${msg}），尚未完成向 life-mods 迁移；已暂以只读方式兼容旧目录，解除占用重启后将自动补迁。`;
      return {
        status: 'migration_blocked',
        readDir: legacyDir,
        writeDir: null,
        targetDir,
        legacyDir,
        blockedReason,
        warnings: [blockedReason],
      };
    }
  }

  if (isRealNormalDir(targetDir) && isEmptyWorkshopShell(targetDir) && !isEmptyWorkshopShell(legacyDir)) {
    try {
      rmSync(targetDir, { recursive: true, force: true });
      renameSync(legacyDir, targetDir);
      return { status: 'ready_new', readDir: targetDir, writeDir: targetDir, targetDir, legacyDir, warnings: [] };
    } catch (err) {
      if (!existsSync(legacyDir) && existsSync(targetDir)) {
        return { status: 'ready_new', readDir: targetDir, writeDir: targetDir, targetDir, legacyDir, warnings: [] };
      }
      const msg = err instanceof Error ? err.message : String(err);
      const blockedReason = `检测到空目录 life-mods 遮蔽旧工坊 mods，且迁移暂受阻（${msg}）；已暂以只读方式回退旧目录，请解除占用后重试。`;
      return {
        status: 'migration_blocked',
        readDir: legacyDir,
        writeDir: null,
        targetDir,
        legacyDir,
        blockedReason,
        warnings: [blockedReason],
      };
    }
  }

  if (isEmptyWorkshopShell(legacyDir)) {
    return { status: 'ready_new', readDir: targetDir, writeDir: targetDir, targetDir, legacyDir, warnings: [] };
  }

  const dualRes = reconcileDualWorkshopRoots(targetDir, legacyDir);
  return {
    status: 'dual_root',
    readDir: targetDir,
    writeDir: targetDir,
    targetDir,
    legacyDir,
    migrationBlocked: dualRes.migrationBlocked,
    blockedPackIds: dualRes.blockedPackIds,
    warnings: dualRes.warnings,
  };
}

export function modsRootDir(dataDir: string): string {
  return resolveModsRoot(dataDir).readDir;
}

const MAX_CATALOG_BYTES = 2 * 1024 * 1024;
const MAX_BASE64_ZIP_CHARS = Math.ceil(((MAX_PACK_TOTAL_BYTES + 1024 * 1024) * 4) / 3) + 64;

function isPrivateOrLoopbackHost(hostname: string): boolean {
  const host = hostname.replace(/^\[|\]$/g, '').toLowerCase();
  if (!host) return true;
  if (host === 'example.invalid' || host.endsWith('.example.invalid')) return false;
  if (
    host === 'localhost'
    || host.endsWith('.localhost')
    || host.endsWith('.local')
    || host.endsWith('.internal')
    || host.endsWith('.localdomain')
    || host === 'ip6-localhost'
  ) {
    return true;
  }
  const v4 = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.exec(host);
  if (v4) {
    const a = Number(v4[1]);
    const b = Number(v4[2]);
    if (a === 0 || a === 10 || a === 127 || a >= 224) return true;
    if (a === 100 && b >= 64 && b <= 127) return true;
    if (a === 169 && b === 254) return true;
    if (a === 172 && b >= 16 && b <= 31) return true;
    if (a === 192 && b === 168) return true;
    if (a === 192 && b === 0) return true;
    return false;
  }
  if (host.includes(':')) {
    if (host === '::' || host === '::1') return true;
    if (host.startsWith('fe80:') || host.startsWith('fc') || host.startsWith('fd') || host.startsWith('ff')) return true;
    if (host.startsWith('::ffff:')) {
      const mapped = host.slice(7);
      if (isPrivateOrLoopbackHost(mapped)) return true;
    }
  }
  return false;
}

export function validateRemoteWorkshopUrl(rawUrl: string): { ok: boolean; url?: string; reason?: string } {
  const s = String(rawUrl || '').trim();
  if (!s) return { ok: false, reason: '远端工坊地址为空。' };
  let parsed: URL;
  try {
    parsed = new URL(s);
  } catch {
    return { ok: false, reason: `远端工坊地址格式无效：${s}` };
  }
  if (parsed.protocol !== 'https:') {
    return { ok: false, reason: `仅允许 https 安全协议地址（已拦截 ${parsed.protocol}）。` };
  }
  if (parsed.username || parsed.password) {
    return { ok: false, reason: '禁止远端地址携带内嵌凭据。' };
  }
  if (isPrivateOrLoopbackHost(parsed.hostname)) {
    return { ok: false, reason: `禁止访问回环或内网地址：${parsed.hostname}` };
  }
  return { ok: true, url: parsed.toString() };
}

async function fetchWithSafeRedirectsAndLimit(
  initialUrl: string,
  opts: {
    maxBytes: number;
    headers?: Record<string, string>;
    signal?: AbortSignal;
    fetchImpl?: typeof fetch;
    maxRedirects?: number;
  },
): Promise<Buffer> {
  const doFetch = opts.fetchImpl ?? fetch;
  const maxRedirects = opts.maxRedirects ?? 3;
  let currentUrl = initialUrl;

  for (let hop = 0; hop <= maxRedirects; hop++) {
    const chk = validateRemoteWorkshopUrl(currentUrl);
    if (!chk.ok || !chk.url) {
      throw new Error(chk.reason || '非法远端地址');
    }
    const res = await doFetch(chk.url, {
      method: 'GET',
      headers: opts.headers,
      signal: opts.signal,
      redirect: 'manual',
    });

    if (res.status >= 300 && res.status < 400) {
      const loc = res.headers?.get?.('location');
      try { await res.body?.cancel?.(); } catch { /* ignore */ }
      if (!loc) throw new Error(`HTTP ${res.status} 缺少跳转目标`);
      if (hop >= maxRedirects) throw new Error(`远端重定向次数超过上限（>${maxRedirects}）`);
      currentUrl = new URL(loc, chk.url).toString();
      continue;
    }

    if (!res.ok) {
      try { await res.body?.cancel?.(); } catch { /* ignore */ }
      throw new Error(`HTTP ${res.status}`);
    }

    const clRaw = res.headers?.get?.('content-length');
    const cl = clRaw ? Number(clRaw) : NaN;
    if (Number.isFinite(cl) && cl > opts.maxBytes) {
      try { await res.body?.cancel?.(); } catch { /* ignore */ }
      throw new Error(`响应体声明大小超出安全上限（>${opts.maxBytes} 字节）`);
    }

    if (res.body && typeof res.body.getReader === 'function') {
      const reader = res.body.getReader();
      const chunks: Buffer[] = [];
      let total = 0;
      try {
        while (true) {
          const { done, value } = await reader.read();
          if (done) break;
          if (!value || value.byteLength === 0) continue;
          total += value.byteLength;
          if (total > opts.maxBytes) {
            await reader.cancel().catch(() => {});
            throw new Error(`响应体实际大小超出安全上限（>${opts.maxBytes} 字节）`);
          }
          chunks.push(Buffer.from(value.buffer, value.byteOffset, value.byteLength));
        }
      } finally {
        try { reader.releaseLock(); } catch { /* ignore */ }
      }
      return Buffer.concat(chunks, total);
    }

    const ab = await res.arrayBuffer();
    if (ab.byteLength > opts.maxBytes) {
      throw new Error(`响应体大小超出安全上限（>${opts.maxBytes} 字节）`);
    }
    return Buffer.from(ab);
  }
  throw new Error('远端重定向异常中止');
}

export function readEnabledMap(dataDir: string): EnabledPacksFile {
  const rootRes = resolveModsRoot(dataDir);
  const packs = readRawEnabledPacks(join(rootRes.readDir, 'enabled.json'));
  if (rootRes.status === 'dual_root') {
    const legacyPacks = readRawEnabledPacks(join(rootRes.legacyDir, 'enabled.json'));
    for (const [k, v] of Object.entries(legacyPacks)) {
      if (!(k in packs)) packs[k] = v;
    }
  }
  return { schemaVersion: 1, packs };
}

export function writeEnabledMap(dataDir: string, data: EnabledPacksFile): void {
  const rootRes = resolveModsRoot(dataDir);
  if (!rootRes.writeDir) {
    throw new Error(rootRes.blockedReason || '旧工坊目录迁移受阻，暂不允许写入新开关表。');
  }
  const file = join(rootRes.writeDir, 'enabled.json');
  atomicWriteText(file, JSON.stringify({ schemaVersion: 1, packs: data.packs }, null, 2));
}

function readPackMeta(modDir: string): WorkshopPackMeta | null {
  const metaFile = join(modDir, '.workshop-meta.json');
  if (!existsSync(metaFile)) return null;
  try {
    const raw = JSON.parse(readFileSync(metaFile, 'utf8')) as Partial<WorkshopPackMeta>;
    if (raw.source !== 'zip' && raw.source !== 'catalog') return null;
    return {
      schemaVersion: 1,
      source: raw.source,
      installedAtMs: Number(raw.installedAtMs) || 0,
      checksum: typeof raw.checksum === 'string' ? raw.checksum : '',
      ...(typeof raw.version === 'string' ? { version: raw.version } : {}),
      ...(typeof raw.downloadUrl === 'string' ? { downloadUrl: raw.downloadUrl } : {}),
      ...(typeof raw.fileName === 'string' ? { fileName: raw.fileName } : {}),
    };
  } catch {
    return null;
  }
}

export function validateModPack(input: {
  modId: string;
  modDir?: string;
  photos?: unknown[];
  recipes?: unknown[];
  knownIngredientIds: ReadonlySet<string>;
  ingredientPriceLookup?: (id: string) => number;
}): ModValidationResult {
  const rawRecipes = Array.isArray(input.recipes) ? input.recipes : [];
  const rawPhotos = Array.isArray(input.photos) ? input.photos : [];
  const res = validateModContent({
    modId: input.modId,
    modDir: input.modDir,
    recipes: rawRecipes,
    photos: rawPhotos,
    knownIngredientIds: input.knownIngredientIds,
    ingredientPriceLookup: input.ingredientPriceLookup,
    allowPersonalNotebook: input.modId === PERSONAL_NOTEBOOK_MOD_ID,
  });
  // 将被拦截跳过的原因映射到 rejectedReasons，兼容既有测试与笔记本保存器
  const rejectedReasons: string[] = [...res.errors];
  const warnings: string[] = [];
  for (const w of res.warnings) {
    if (
      w.includes('已跳过')
      || w.includes('已拦截')
      || w.includes('不在仓库')
      || w.includes('零水产')
      || w.includes('刷钱')
    ) {
      rejectedReasons.push(w);
    } else {
      warnings.push(w);
    }
  }
  return {
    validRecipes: res.validated.recipes,
    validPhotos: res.validated.photos,
    warnings,
    rejectedReasons,
  };
}

export function loadWorkshopCatalog(
  dataDir: string,
  knownIngredientIds?: ReadonlySet<string>,
  ingredientPriceLookup?: (id: string) => number,
  opts?: { coreVersion?: string },
): WorkshopCatalog {
  const rootRes = resolveModsRoot(dataDir);
  const modsRoot = rootRes.readDir;
  const mods: ModManifest[] = [];
  const installedPacks: InstalledWorkshopPack[] = [];
  const cities: ModCityDef[] = [];
  const specialties: SpecialtyDef[] = [];
  const jobs: ModJobDef[] = [];
  const recipes: ModCustomRecipe[] = [];
  const furniture: ModFurnitureDef[] = [];
  const photos: ModPhotoBlock[] = [];
  const warnings: string[] = [...rootRes.warnings];
  const degradedPhotos: { nsId: string; title: string; reason: string }[] = [];

  const rootBlocked = rootRes.status === 'migration_blocked' || Boolean(rootRes.migrationBlocked);
  if (!existsSync(modsRoot)) {
    return {
      mods, installedPacks, cities, specialties, jobs, recipes, furniture, photos, warnings, degradedPhotos,
      migrationStatus: rootRes.status,
      migrationBlocked: rootBlocked,
    };
  }

  let dirNames: string[] = [];
  try {
    dirNames = readdirSync(modsRoot, { withFileTypes: true })
      .filter((d) => !d.name.startsWith('.') && d.isDirectory())
      .map((d) => d.name)
      .sort();
  } catch {
    return { mods, installedPacks, cities, specialties, jobs, recipes, furniture, photos, warnings, degradedPhotos };
  }

  const enabledMap = readEnabledMap(dataDir);
  let enabledDirty = false;
  const nowMs = Date.now();
  const coreIng = (knownIngredientIds && ingredientPriceLookup)
    ? { knownIds: knownIngredientIds, priceLookup: ingredientPriceLookup }
    : buildCoreIngredientRegistry();

  const claimedCityIds = new Set<string>();
  const claimedCityNames = new Set<string>();

  for (const modId of dirNames) {
    const modDir = join(modsRoot, modId);
    const isNotebook = modId === PERSONAL_NOTEBOOK_MOD_ID;
    const isValidId = isNotebook || MOD_ID_RE.test(modId);

    if (!isValidId) {
      installedPacks.push({
        modId,
        manifest: null,
        status: 'error',
        errors: [`目录名「${modId}」不合法（仅允许 3–40 位小写字母/数字/_/-），已跳过。`],
        warnings: [],
        summary: { cities: 0, jobs: 0, recipes: 0, furniture: 0, photos: 0, tokenImpact: 0 },
        enabled: false,
        source: 'local',
        isBuiltinNotebook: false,
        fileCount: 0,
        sizeBytes: 0,
      });
      warnings.push(`[${modId}] 目录名不合法，已跳过。`);
      continue;
    }

    if (!Object.prototype.hasOwnProperty.call(enabledMap.packs, modId)) {
      enabledMap.packs[modId] = { enabled: true, updatedAtMs: nowMs };
      enabledDirty = true;
    }
    const enabled = isNotebook ? true : enabledMap.packs[modId]?.enabled !== false;
    const meta = readPackMeta(modDir);
    const source: InstalledWorkshopPack['source'] = meta?.source ?? 'local';

    try {
      const st = lstatSync(modDir);
      if (st.isSymbolicLink()) {
        throw new Error('风物包根目录不允许为符号链接');
      }

      const report = verifyPackDir(modDir, {
        expectedModId: modId,
        coreVersion: opts?.coreVersion || readCoreVersion(),
        knownIngredientIds: coreIng.knownIds,
        ingredientPriceLookup: coreIng.priceLookup,
      });

      const packErrors = [...report.errors];
      const packWarnings = [...report.warnings];
      let status: InstalledWorkshopPack['status'] = report.status;

      // 跨包城市冲突检查（仅对已启用且非 error 的包执行）
      if (enabled && status !== 'error') {
        for (const c of report.validated.cities) {
          if (claimedCityIds.has(c.id) || claimedCityNames.has(c.name)) {
            packErrors.push(`城市「${c.name}(${c.id})」与先加载的已启用风物包重名冲突，本包已拒载。`);
            status = 'error';
            break;
          }
        }
      }

      const packRecord: InstalledWorkshopPack = {
        modId,
        manifest: report.manifest,
        status,
        errors: packErrors,
        warnings: packWarnings,
        summary: report.summary,
        enabled,
        source,
        isBuiltinNotebook: isNotebook,
        ...(meta?.installedAtMs ? { installedAtMs: meta.installedAtMs } : {}),
        ...(meta?.checksum || report.sha256 ? { checksum: meta?.checksum || report.sha256 } : {}),
        fileCount: report.fileCount,
        sizeBytes: report.sizeBytes,
      };
      installedPacks.push(packRecord);

      if (status === 'error') {
        warnings.push(...packErrors.map((e) => `[${modId}] ${e}`));
        continue;
      }

      if (!enabled) {
        continue;
      }

      if (report.manifest) mods.push(report.manifest);
      for (const c of report.validated.cities) {
        claimedCityIds.add(c.id);
        claimedCityNames.add(c.name);
        cities.push(c);
      }
      specialties.push(...report.validated.specialties);
      jobs.push(...report.validated.jobs);
      recipes.push(...report.validated.recipes);
      furniture.push(...report.validated.furniture);
      photos.push(...report.validated.photos);
      warnings.push(...packWarnings);

      for (const ph of report.validated.photos) {
        if (ph.degradedReason) {
          degradedPhotos.push({ nsId: ph.nsId, title: ph.title, reason: ph.degradedReason });
        }
      }
    } catch (e) {
      const msg = `[${modId}] 加载风物包异常：${(e as Error).message}`;
      installedPacks.push({
        modId,
        manifest: null,
        status: 'error',
        errors: [msg],
        warnings: [],
        summary: { cities: 0, jobs: 0, recipes: 0, furniture: 0, photos: 0, tokenImpact: 0 },
        enabled: false,
        source,
        isBuiltinNotebook: isNotebook,
        fileCount: 0,
        sizeBytes: 0,
      });
      warnings.push(msg);
    }
  }

  if (enabledDirty && rootRes.writeDir) {
    try {
      writeEnabledMap(dataDir, enabledMap);
    } catch { /* 只读环境兜底忽略 */ }
  }

  return {
    mods,
    installedPacks,
    cities,
    specialties,
    jobs,
    recipes,
    furniture,
    photos,
    warnings,
    degradedPhotos,
    migrationStatus: rootRes.status,
    migrationBlocked: rootBlocked,
  };
}

export function toggleWorkshopPack(
  dataDir: string,
  modId: string,
  enabled: boolean,
): { ok: boolean; reason?: string } {
  const id = String(modId || '').trim();
  if (id === PERSONAL_NOTEBOOK_MOD_ID && !enabled) {
    return { ok: false, reason: '个人自创私房笔记本为系统内置保留目录，不支持停用。' };
  }
  if (!MOD_ID_RE.test(id) && id !== PERSONAL_NOTEBOOK_MOD_ID) {
    return { ok: false, reason: `无效的风物包 ID：${id}` };
  }
  const rootRes = resolveModsRoot(dataDir);
  if (!rootRes.writeDir) {
    return { ok: false, reason: rootRes.blockedReason || '旧工坊目录迁移受阻，请解除占用后重试切换。' };
  }
  const modDir = join(rootRes.writeDir, id);
  if (!existsSync(modDir)) {
    return { ok: false, reason: `未找到已安装的风物包「${id}」。` };
  }
  const map = readEnabledMap(dataDir);
  map.packs[id] = { enabled: Boolean(enabled), updatedAtMs: Date.now() };
  writeEnabledMap(dataDir, map);
  return { ok: true };
}

export function uninstallWorkshopPack(
  dataDir: string,
  modId: string,
): { ok: boolean; reason?: string } {
  const id = String(modId || '').trim();
  if (id === PERSONAL_NOTEBOOK_MOD_ID) {
    return { ok: false, reason: '个人自创私房笔记本为系统保留目录，不允许卸载。' };
  }
  if (!MOD_ID_RE.test(id)) {
    return { ok: false, reason: `无效的风物包 ID：${id}` };
  }
  const rootRes = resolveModsRoot(dataDir);
  if (!rootRes.writeDir) {
    return { ok: false, reason: rootRes.blockedReason || '旧工坊目录迁移受阻，请解除占用后重试卸载。' };
  }
  const root = resolve(rootRes.writeDir);
  const targetDir = resolve(root, id);
  if (!targetDir.startsWith(root + sep)) {
    return { ok: false, reason: '目标路径越界，已拒绝卸载。' };
  }
  if (!existsSync(targetDir)) {
    return { ok: false, reason: `未找到风物包「${id}」。` };
  }
  rmSync(targetDir, { recursive: true, force: true });
  const map = readEnabledMap(dataDir);
  delete map.packs[id];
  writeEnabledMap(dataDir, map);
  return { ok: true };
}

export function installWorkshopZip(input: {
  dataDir: string;
  filePath?: string;
  base64?: string;
  buffer?: Buffer;
  fileName?: string;
  source?: 'zip' | 'catalog';
  expectedModId?: string;
  expectedSha256?: string;
  downloadUrl?: string;
  coreVersion?: string;
  knownIngredientIds?: ReadonlySet<string>;
  ingredientPriceLookup?: (id: string) => number;
}): {
  ok: boolean;
  modId?: string;
  reason?: string;
  localProtected?: boolean;
  report?: PackVerifyReport;
} {
  let buf: Buffer;
  try {
    if (input.buffer && Buffer.isBuffer(input.buffer)) {
      buf = input.buffer;
    } else if (typeof input.base64 === 'string' && input.base64.trim()) {
      const rawB64 = input.base64.trim().replace(/^data:[^;]+;base64,/, '');
      if (rawB64.length > MAX_BASE64_ZIP_CHARS) {
        return { ok: false, reason: '压缩包 Base64 数据超出 20 MB 安全上限，已拦截。' };
      }
      buf = Buffer.from(rawB64, 'base64');
    } else if (typeof input.filePath === 'string' && input.filePath.trim()) {
      buf = readFileSync(input.filePath.trim());
    } else {
      return { ok: false, reason: '请提供有效的 .zip 文件或压缩包数据。' };
    }
  } catch (e) {
    return { ok: false, reason: `读取压缩包失败：${(e as Error).message}` };
  }

  if (buf.length === 0) {
    return { ok: false, reason: '压缩包为空，无法导入。' };
  }
  if (buf.length > MAX_PACK_TOTAL_BYTES + 1024 * 1024) {
    return { ok: false, reason: '压缩包体积超出 20 MB 安全上限，已拦截。' };
  }

  const actualSha = createHash('sha256').update(buf).digest('hex');
  if (input.expectedSha256 && actualSha.toLowerCase() !== input.expectedSha256.trim().toLowerCase()) {
    return {
      ok: false,
      reason: `安装包 SHA-256 校验失败（期望 ${input.expectedSha256.slice(0, 12)}…，实际 ${actualSha.slice(0, 12)}…），已拒绝安装。`,
    };
  }

  const parsed = parseZipSafe(buf);
  if (!parsed.ok) {
    return { ok: false, reason: parsed.error || '压缩包未通过安全校验。' };
  }

  const rootRes = resolveModsRoot(input.dataDir);
  if (!rootRes.writeDir) {
    return { ok: false, reason: rootRes.blockedReason || '旧工坊目录迁移受阻，请解除占用后再安装风物包。' };
  }
  const modsRoot = rootRes.writeDir;
  const stagingRoot = join(modsRoot, '.staging');
  const tmpId = `stage-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 7)}`;
  const stageDir = join(stagingRoot, tmpId);
  const backupDir = join(stagingRoot, `${tmpId}.bak`);

  let keepBackupOnFailure = false;
  try {
    mkdirSync(stageDir, { recursive: true });
    for (const ent of parsed.entries) {
      const dest = resolve(stageDir, ent.path);
      if (!dest.startsWith(resolve(stageDir) + sep)) {
        return { ok: false, reason: `检测到路径越界条目：${ent.path}` };
      }
      mkdirSync(dirname(dest), { recursive: true });
      writeFileSync(dest, ent.data);
    }

    const report = verifyPackDir(stageDir, {
      expectedModId: input.expectedModId,
      coreVersion: input.coreVersion || readCoreVersion(),
      knownIngredientIds: input.knownIngredientIds,
      ingredientPriceLookup: input.ingredientPriceLookup,
    });

    if (report.status === 'error' || !report.manifest) {
      return {
        ok: false,
        reason: report.errors[0] || '风物包格式或安全校验未通过。',
        report,
      };
    }

    const modId = report.manifest.modId;
    if (input.expectedModId && modId !== input.expectedModId) {
      return {
        ok: false,
        reason: `安装包内的 modId（${modId}）与目标包 ID（${input.expectedModId}）不一致，已拒绝覆盖安装。`,
        report,
      };
    }
    if (modId === PERSONAL_NOTEBOOK_MOD_ID) {
      return { ok: false, reason: '禁止覆盖系统保留目录 personal_notebook。', report };
    }
    if (!MOD_ID_RE.test(modId)) {
      return { ok: false, reason: `风物包 modId「${modId}」不合规范。`, report };
    }

    const targetDir = join(modsRoot, modId);
    const hasExisting = existsSync(targetDir);
    if (hasExisting) {
      try {
        if (lstatSync(targetDir).isSymbolicLink()) {
          return { ok: false, reason: `目标风物包目录「${modId}」为符号链接，已禁止覆盖。`, report };
        }
      } catch { /* ignore */ }
    }
    if (hasExisting && !existsSync(join(targetDir, '.workshop-meta.json'))) {
      return {
        ok: false,
        localProtected: true,
        reason: `检测到本地手工编写的同名风物包「${modId}」（不含工坊安装标记），已阻止覆盖以保护私有创作；如需改用工坊包请先改名或手动移走该目录。`,
        report,
      };
    }

    const meta: WorkshopPackMeta = {
      schemaVersion: 1,
      source: input.source === 'catalog' ? 'catalog' : 'zip',
      installedAtMs: Date.now(),
      checksum: actualSha,
      version: report.manifest.version,
      ...(input.downloadUrl ? { downloadUrl: input.downloadUrl } : {}),
      ...(input.fileName ? { fileName: input.fileName } : {}),
    };
    writeFileSync(join(stageDir, '.workshop-meta.json'), JSON.stringify(meta, null, 2), 'utf8');

    // 原子替换：旧目录先退入备份位，新目录 rename 入正式位，失败立即回滚；若回滚也失败则保留备份目录
    if (hasExisting) {
      renameSync(targetDir, backupDir);
      try {
        renameSync(stageDir, targetDir);
      } catch (e) {
        let rolledBack = false;
        try {
          if (!existsSync(targetDir) && existsSync(backupDir)) {
            renameSync(backupDir, targetDir);
            rolledBack = true;
          }
        } catch { /* ignore */ }
        if (!rolledBack) {
          keepBackupOnFailure = true;
          throw new Error(`安装替换失败且自动回滚失败，原风物包已保留在备份目录：${backupDir}（原因：${(e as Error).message}）`);
        }
        throw e;
      }
      try { rmSync(backupDir, { recursive: true, force: true }); } catch { /* ignore */ }
    } else {
      renameSync(stageDir, targetDir);
    }

    const map = readEnabledMap(input.dataDir);
    map.packs[modId] = { enabled: true, updatedAtMs: Date.now() };
    writeEnabledMap(input.dataDir, map);

    return { ok: true, modId, report };
  } catch (e) {
    return { ok: false, reason: `安装风物包失败：${(e as Error).message}` };
  } finally {
    try { rmSync(stageDir, { recursive: true, force: true }); } catch { /* ignore */ }
    if (!keepBackupOnFailure) {
      try { rmSync(backupDir, { recursive: true, force: true }); } catch { /* ignore */ }
    }
  }
}

/* ------------------------------------------------------------------ */
/* 在线工坊索引拉取、缓存与 SHA-256 校验安装                            */
/* ------------------------------------------------------------------ */

function readCatalogCache(dataDir: string): { cachedAtMs?: number; generatedAt?: string; packs: OnlineCatalogPackEntry[] } {
  const file = join(modsRootDir(dataDir), 'catalog-cache.json');
  if (!existsSync(file)) return { packs: [] };
  try {
    const raw = JSON.parse(readFileSync(file, 'utf8')) as {
      cachedAtMs?: number;
      generatedAt?: string;
      packs?: OnlineCatalogPackEntry[];
    };
    return {
      cachedAtMs: Number(raw.cachedAtMs) || undefined,
      generatedAt: typeof raw.generatedAt === 'string' ? raw.generatedAt : undefined,
      packs: Array.isArray(raw.packs) ? raw.packs : [],
    };
  } catch {
    return { packs: [] };
  }
}

function normOnlineCatalogPacks(rawPacks: unknown): OnlineCatalogPackEntry[] {
  if (!Array.isArray(rawPacks)) return [];
  const out: OnlineCatalogPackEntry[] = [];
  for (const item of rawPacks) {
    if (!item || typeof item !== 'object' || Array.isArray(item)) continue;
    const o = item as Record<string, unknown>;
    const modId = String(o.modId ?? '').trim();
    const name = String(o.name ?? '').trim();
    const version = String(o.version ?? '').trim();
    const downloadUrl = String(o.downloadUrl ?? '').trim();
    const sha256 = String(o.sha256 ?? '').trim().toLowerCase();
    const urlChk = validateRemoteWorkshopUrl(downloadUrl);
    if (!MOD_ID_RE.test(modId) || !name || !version || !urlChk.ok) continue;
    const sumRaw = (o.summary && typeof o.summary === 'object' ? o.summary : {}) as Record<string, unknown>;
    out.push({
      modId,
      name,
      version,
      ...(typeof o.author === 'string' ? { author: o.author } : {}),
      ...(typeof o.description === 'string' ? { description: o.description } : {}),
      ...(typeof o.minCoreVersion === 'string' ? { minCoreVersion: o.minCoreVersion } : {}),
      ...(Array.isArray(o.tags) ? { tags: o.tags.map((t) => String(t)).filter(Boolean) } : {}),
      tokenImpact: 0,
      summary: {
        cities: Math.max(0, Math.round(Number(sumRaw.cities) || 0)),
        jobs: Math.max(0, Math.round(Number(sumRaw.jobs) || 0)),
        recipes: Math.max(0, Math.round(Number(sumRaw.recipes) || 0)),
        furniture: Math.max(0, Math.round(Number(sumRaw.furniture) || 0)),
        photos: Math.max(0, Math.round(Number(sumRaw.photos) || 0)),
        tokenImpact: 0,
      },
      sizeBytes: Math.max(0, Math.round(Number(o.sizeBytes) || 0)),
      sha256,
      downloadUrl,
      ...(typeof o.updatedAt === 'string' ? { updatedAt: o.updatedAt } : {}),
    });
  }
  return out;
}

export async function fetchWorkshopCatalog(opts: {
  dataDir: string;
  catalogUrl: string;
  forceRefresh?: boolean;
  fetchImpl?: typeof fetch;
}): Promise<OnlineCatalogResponse> {
  const url = String(opts.catalogUrl || '').trim();
  const cache = readCatalogCache(opts.dataDir);

  if (!url) {
    return {
      ok: false,
      offline: true,
      fromCache: cache.packs.length > 0,
      reason: '未配置工坊索引地址（workshopCatalogUrl 为空），已进入纯离线模式；本地目录与 .zip 导入照常可用。',
      generatedAt: cache.generatedAt,
      cachedAtMs: cache.cachedAtMs,
      packs: cache.packs,
    };
  }
  const catalogUrlCheck = validateRemoteWorkshopUrl(url);
  if (!catalogUrlCheck.ok) {
    return {
      ok: false,
      offline: true,
      fromCache: cache.packs.length > 0,
      reason: `工坊索引地址安全校验未通过：${catalogUrlCheck.reason}`,
      generatedAt: cache.generatedAt,
      cachedAtMs: cache.cachedAtMs,
      packs: cache.packs,
    };
  }

  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), 8000);
  try {
    const rawBuf = await fetchWithSafeRedirectsAndLimit(catalogUrlCheck.url!, {
      maxBytes: MAX_CATALOG_BYTES,
      headers: { accept: 'application/json' },
      signal: ctrl.signal,
      fetchImpl: opts.fetchImpl,
      maxRedirects: 3,
    });
    const json = JSON.parse(rawBuf.toString('utf8')) as { generatedAt?: string; packs?: unknown };
    const packs = normOnlineCatalogPacks(json?.packs);
    const cachedAtMs = Date.now();
    try {
      const cacheRoot = resolveModsRoot(opts.dataDir);
      if (cacheRoot.writeDir) {
        atomicWriteText(
          join(cacheRoot.writeDir, 'catalog-cache.json'),
          JSON.stringify({
            schemaVersion: 1,
            cachedAtMs,
            generatedAt: typeof json?.generatedAt === 'string' ? json.generatedAt : new Date(cachedAtMs).toISOString(),
            packs,
          }, null, 2),
        );
      }
    } catch { /* ignore */ }
    return {
      ok: true,
      offline: false,
      fromCache: false,
      generatedAt: typeof json?.generatedAt === 'string' ? json.generatedAt : undefined,
      cachedAtMs,
      packs,
    };
  } catch (e) {
    const reason = (e as Error).name === 'AbortError'
      ? '拉取在线工坊索引超时（>8 秒），已自动回退本地缓存。'
      : `在线工坊暂不可达（${(e as Error).message}），已自动回退本地缓存。`;
    return {
      ok: false,
      offline: true,
      fromCache: cache.packs.length > 0,
      reason,
      generatedAt: cache.generatedAt,
      cachedAtMs: cache.cachedAtMs,
      packs: cache.packs,
    };
  } finally {
    clearTimeout(timer);
  }
}

export async function installFromWorkshopCatalog(opts: {
  dataDir: string;
  catalogUrl: string;
  modId: string;
  fetchImpl?: typeof fetch;
  coreVersion?: string;
  knownIngredientIds?: ReadonlySet<string>;
  ingredientPriceLookup?: (id: string) => number;
}): Promise<{
  ok: boolean;
  modId?: string;
  reason?: string;
  localProtected?: boolean;
  report?: PackVerifyReport;
}> {
  const modId = String(opts.modId || '').trim();
  if (!MOD_ID_RE.test(modId)) {
    return { ok: false, reason: `无效的风物包 ID：${modId}` };
  }

  let cat = await fetchWorkshopCatalog({
    dataDir: opts.dataDir,
    catalogUrl: opts.catalogUrl,
    fetchImpl: opts.fetchImpl,
  });
  let entry = cat.packs.find((p) => p.modId === modId);
  if (!entry) {
    return {
      ok: false,
      reason: cat.reason || `工坊市场索引中未找到「${modId}」。`,
    };
  }
  if (!/^[a-f0-9]{64}$/i.test(entry.sha256)) {
    return { ok: false, reason: `索引条目「${modId}」缺少有效的 64 位 SHA-256 校验值，已拒绝下载。` };
  }
  const dlCheck = validateRemoteWorkshopUrl(entry.downloadUrl);
  if (!dlCheck.ok || !dlCheck.url) {
    return { ok: false, reason: `索引条目「${modId}」下载地址安全校验未通过：${dlCheck.reason}` };
  }

  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), 15_000);
  try {
    const buf = await fetchWithSafeRedirectsAndLimit(dlCheck.url, {
      maxBytes: MAX_PACK_TOTAL_BYTES + 1024 * 1024,
      signal: ctrl.signal,
      fetchImpl: opts.fetchImpl,
      maxRedirects: 3,
    });
    return installWorkshopZip({
      dataDir: opts.dataDir,
      buffer: buf,
      fileName: `${modId}-${entry.version}.zip`,
      source: 'catalog',
      expectedModId: modId,
      expectedSha256: entry.sha256,
      downloadUrl: dlCheck.url,
      coreVersion: opts.coreVersion,
      knownIngredientIds: opts.knownIngredientIds,
      ingredientPriceLookup: opts.ingredientPriceLookup,
    });
  } catch (e) {
    return {
      ok: false,
      reason: (e as Error).name === 'AbortError'
        ? '下载风物包超时（>15 秒），请稍后重试。'
        : `下载风物包失败：${(e as Error).message}`,
    };
  } finally {
    clearTimeout(timer);
  }
}

/* ------------------------------------------------------------------ */
/* 个人自创笔记本写入（保持向后兼容）                                   */
/* ------------------------------------------------------------------ */

export function savePersonalNotebookRecipe(input: {
  dataDir: string;
  recipe: ModCustomRecipeRaw;
  mode: 'create' | 'overwrite';
  dateKey: string;
  knownIngredientIds: ReadonlySet<string>;
  ingredientPriceLookup?: (id: string) => number;
}): { ok: boolean; reason?: string; saved?: ModCustomRecipe; warnings?: string[] } {
  const rootRes = resolveModsRoot(input.dataDir);
  if (rootRes.status === 'migration_blocked' || !rootRes.writeDir) {
    return {
      ok: false,
      reason: rootRes.blockedReason || '旧工坊目录 mods 暂被占用或只读，尚未完成向 life-mods 迁移；为防配方分叉丢失，本次未写入，请解除占用后重试。',
    };
  }
  const modDir = join(rootRes.writeDir, PERSONAL_NOTEBOOK_MOD_ID);
  const recipesFile = join(modDir, 'recipes.json');
  const manifestFile = join(modDir, 'manifest.json');
  const mergeWarnings = [...rootRes.warnings];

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

  const toSavedRaw = (createdDate: string): ModCustomRecipeRaw => ({
    id: saved.id,
    kind: saved.kind,
    ...(saved.station ? { station: saved.station } : {}),
    name: saved.name,
    tier: saved.tier,
    ...(saved.requireEquipment ? { requireEquipment: saved.requireEquipment } : {}),
    ...(saved.knowledgeReq ? { knowledgeReq: saved.knowledgeReq } : {}),
    ingredients: saved.ingredients,
    materialCostOwnCash: saved.materialCostOwnCash,
    baseSellPrice: saved.baseSellPrice,
    effects: saved.effects,
    ...(saved.itemEffect ? { itemEffect: saved.itemEffect } : {}),
    ...(saved.stallTrack ? { stallTrack: saved.stallTrack } : {}),
    ...(saved.storyNote ? { storyNote: saved.storyNote } : {}),
    createdDate,
  });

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
    existing.push(toSavedRaw(input.dateKey));
  } else {
    if (idx < 0) {
      if (existing.length >= PERSONAL_NOTEBOOK_MAX_RECIPES) {
        return { ok: false, reason: `个人自创笔记本已满 ${PERSONAL_NOTEBOOK_MAX_RECIPES} 条上限。` };
      }
      const todayCreated = existing.filter((r) => r.createdDate === input.dateKey).length;
      if (todayCreated >= PERSONAL_NOTEBOOK_DAILY_CAP) {
        return { ok: false, reason: `今天已在个人笔记本新记了 ${PERSONAL_NOTEBOOK_DAILY_CAP} 条方子，留点灵感明天再写。` };
      }
      existing.push(toSavedRaw(input.dateKey));
    } else {
      existing[idx] = toSavedRaw(existing[idx].createdDate ?? input.dateKey);
    }
  }

  try {
    mkdirSync(modDir, { recursive: true });
    if (!existsSync(manifestFile)) {
      atomicWriteText(manifestFile, JSON.stringify({
        schemaVersion: 1,
        modId: PERSONAL_NOTEBOOK_MOD_ID,
        name: '个人自创私房笔记本',
        version: '1.0.0',
        author: '大肥鱼',
      }, null, 2));
    }
    atomicWriteText(recipesFile, JSON.stringify({
      schemaVersion: 1,
      modId: PERSONAL_NOTEBOOK_MOD_ID,
      recipes: existing,
    }, null, 2));
    const verifyParsed = JSON.parse(readFileSync(recipesFile, 'utf8')) as { recipes?: ModCustomRecipeRaw[] };
    const hit = Array.isArray(verifyParsed?.recipes)
      ? verifyParsed.recipes.find((r) => String(r?.id) === saved.id)
      : undefined;
    if (
      !hit
      || hit.name !== saved.name
      || Number(hit.baseSellPrice ?? 0) !== Number(saved.baseSellPrice ?? 0)
      || Number(hit.materialCostOwnCash ?? 0) !== Number(saved.materialCostOwnCash ?? 0)
    ) {
      return { ok: false, reason: `自创配方「${saved.name}」写入后复读校验不一致，请检查目录权限后重试。` };
    }
  } catch (err) {
    return { ok: false, reason: `保存自创配方失败：${err instanceof Error ? err.message : String(err)}` };
  }

  return { ok: true, saved, warnings: [...mergeWarnings, ...check.warnings] };
}

/* ------------------------------------------------------------------ */
/* 五大统一合并注册表出口 + 停用/卸载零坏档优雅降级                      */
/* ------------------------------------------------------------------ */

export interface MergedCityOption extends TownView {
  modId?: string;
  nsId?: string;
  archetype?: string;
  climateBand?: string;
  isWorkshop?: boolean;
}

export function modCityToTownView(c: ModCityDef): MergedCityOption {
  return {
    id: c.nsId,
    nsId: c.nsId,
    modId: c.modId,
    name: c.name,
    origin: c.intro,
    streets: c.streets.map((s) => s.name),
    streetProfiles: c.streets,
    rules: c.rules.length ? c.rules : ['风物顺时而食', '明码实价'],
    custom: true,
    source: 'own',
    archetype: c.archetype,
    climateBand: c.climateBand,
    isWorkshop: true,
  };
}

export function getMergedCities(catalog: WorkshopCatalog): MergedCityOption[] {
  return [
    { ...BUILTIN_TOWN, isWorkshop: false },
    ...catalog.cities.map(modCityToTownView),
  ];
}

export function getMergedSpecialties(
  coreSpecialties: readonly SpecialtyDef[],
  catalog: WorkshopCatalog,
): SpecialtyDef[] {
  return [...coreSpecialties, ...catalog.specialties];
}

export function getMergedJobs(
  coreJobs: readonly JobDef[],
  catalog: WorkshopCatalog,
): JobDef[] {
  return [...coreJobs, ...catalog.jobs];
}

export function getMergedFurniture(
  coreFurniture: readonly HomeDecorItemDef[],
  catalog: WorkshopCatalog,
): HomeDecorItemDef[] {
  return [...coreFurniture, ...catalog.furniture];
}

export function getMergedPhotos(catalog: WorkshopCatalog): ModPhotoBlock[] {
  return [...catalog.photos];
}

export function readWorkshopPhotoDataUrl(dataDir: string, photo: ModPhotoBlock): string | null {
  if (!photo.assetAvailable || !photo.assetFile) return null;
  try {
    const modDir = join(modsRootDir(dataDir), photo.modId);
    const rootAbs = resolve(modDir);
    const fullPath = resolve(rootAbs, photo.assetFile);
    if (!fullPath.startsWith(rootAbs + sep)) return null;
    const rootReal = realpathSync(rootAbs);
    const fullReal = realpathSync(fullPath);
    if (!fullReal.startsWith(rootReal + sep)) return null;
    const st = lstatSync(fullReal);
    if (st.isSymbolicLink() || !st.isFile() || st.size <= 0 || st.size > MAX_IMAGE_BYTES) return null;
    const ext = extname(fullReal).toLowerCase();
    if (!IMAGE_PACK_EXTS.has(ext)) return null;
    const mime = ext === '.jpg' || ext === '.jpeg'
      ? 'image/jpeg'
      : ext === '.webp'
        ? 'image/webp'
        : 'image/png';
    return `data:${mime};base64,${readFileSync(fullReal).toString('base64')}`;
  } catch {
    return null;
  }
}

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
      const baseEff = mr.itemEffect ?? {
        moodDelta: {
          ...(mr.effects.cozy ? { cozy: mr.effects.cozy } : {}),
          ...(mr.effects.focus ? { focus: mr.effects.focus } : {}),
          ...(mr.effects.pride ? { pride: mr.effects.pride } : {}),
        },
        portable: st !== 'agro',
        displayableInCabinet: st === 'music_studio' || st === 'art_atelier' || st === 'weave' || st === 'book',
        ...(mr.effects.hunger > 0 ? { foodGain: Math.min(20, mr.effects.hunger) } : {}),
      };
      const reqEq = Array.isArray(mr.requireEquipment) ? mr.requireEquipment : [];
      modWb.push({
        id: mr.nsId,
        nsId: mr.nsId,
        modId: mr.modId,
        station: st,
        stationLabel,
        domain,
        name: mr.name,
        aliases: [mr.id],
        unlockAny: reqEq.map((eq) => ({ equip: eq })),
        ...(mr.knowledgeReq && Object.keys(mr.knowledgeReq).length > 0 ? { knowledgeReq: mr.knowledgeReq } : {}),
        ingredients: mr.ingredients.map((i) => ({ label: i.id, anyOf: [i.id], qty: i.qty })),
        materialCost: mr.materialCostOwnCash,
        minutes: 30,
        energyCost: 8,
        suggestedPrice: mr.baseSellPrice,
        stallCategory,
        effect: baseEff,
        note: mr.storyNote || '创意工坊定制工作台配方',
      });
    } else {
      const reqEq = Array.isArray(mr.requireEquipment) ? mr.requireEquipment : [];
      modDishes.push({
        id: mr.nsId,
        nsId: mr.nsId,
        modId: mr.modId,
        name: mr.name,
        aliases: [mr.id],
        tier: mr.tier,
        minutes: 25,
        fuelCost: Math.max(1, mr.materialCostOwnCash),
        foodGain: mr.effects.hunger > 0 ? Math.max(12, mr.effects.hunger) : 0,
        funGain: Math.max(4, (mr.effects.cozy || 0) + (mr.effects.pride || 0)),
        needEquip: reqEq[0],
        ...(mr.knowledgeReq && Object.keys(mr.knowledgeReq).length > 0 ? { knowledgeReq: mr.knowledgeReq } : {}),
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
 * 若当前存档居住在工坊城市包里，而该包已停用或卸载，平滑迁回默认主城「兰州」并记 1 条去重公告。
 */
export function reconcileWorkshopCityFallback(
  state: {
    workshopTownId?: string;
    street?: string;
    home?: { street?: string };
    noticeBoard?: NoticeBoardItem[];
  },
  catalog: WorkshopCatalog,
  nowMs: number,
): { fellBack: boolean; oldCityId?: string } {
  if (catalog.migrationBlocked) return { fellBack: false };
  const curId = String(state.workshopTownId ?? '').trim();
  if (!curId) return { fellBack: false };
  const liveCity = catalog.cities.find((c) => c.nsId === curId || c.id === curId || c.name === curId);
  if (liveCity) return { fellBack: false };

  state.workshopTownId = '';
  state.street = '';
  if (state.home) state.home.street = '';
  const dedupeKey = `workshop_city_fallback_${curId}`;
  state.noticeBoard = pushNotice(state.noticeBoard ?? [], {
    category: 'town',
    title: '原居住工坊城市已停用，已平滑迁回兰州',
    body: `你原本所在的工坊城市（${curId}）所属风物包已停用或移除，已自动为你迁回默认主城「兰州」，资产、资质、库存与日记均已完整保留。`,
    createdAtMs: nowMs,
    dedupeKey,
  }, nowMs);
  return { fellBack: true, oldCityId: curId };
}

/**
 * 停用/删包容错：对已失效的 `mod:<modId>:<id>` 展柜/作品仓条目标注只读纪念归档；
 * 若对应风物包重新启用，自动恢复可动用状态，不丢任何资产。
 */
export function archiveMissingModReferences(
  state: {
    homeDecor?: {
      photoWallIds?: string[];
      honorCabinet?: { id: string; sourceId?: string; title: string; kind: string; archived?: boolean; note?: string }[];
      neighborCollection?: { id: string; sourceId?: string; title: string; kind: string; archived?: boolean; note?: string }[];
    };
    workOutputs?: { id: string; jobId?: string; recipeId?: string; name: string; archived?: boolean }[];
  },
  catalog: WorkshopCatalog,
): void {
  const livePhotoIds = new Set(catalog.photos.map((p) => p.nsId));
  const liveRecipeIds = new Set(catalog.recipes.map((r) => r.nsId));
  const liveJobIds = new Set(catalog.jobs.map((j) => j.nsId));

  for (const key of ['honorCabinet', 'neighborCollection'] as const) {
    const slots = state.homeDecor?.[key];
    if (!Array.isArray(slots)) continue;
    for (const slot of slots) {
      if (!slot.id.startsWith('mod:')) continue;
      const alive = livePhotoIds.has(slot.id) || liveRecipeIds.has(slot.id) || liveJobIds.has(slot.id);
      if (!alive) {
        slot.archived = true;
        if (!slot.note?.includes('只读纪念归档')) {
          slot.note = `${slot.note ? `${slot.note} · ` : ''}原风物包已移除（只读纪念归档）`;
        }
      } else if (slot.archived) {
        slot.archived = false;
        if (slot.note) {
          slot.note = slot.note.replace(/(?:\s*·\s*)?原风物包已移除（只读纪念归档）/g, '').trim() || undefined;
        }
      }
    }
  }

  if (state.workOutputs) {
    for (const item of state.workOutputs) {
      const key = item.jobId && item.jobId.startsWith('mod:')
        ? item.jobId
        : item.recipeId && item.recipeId.startsWith('mod:')
          ? item.recipeId
          : (item.id.startsWith('mod:') ? item.id : '');
      if (!key) continue;
      const alive = liveRecipeIds.has(key) || liveJobIds.has(key);
      item.archived = !alive;
    }
    /* 单 44：荣誉柜/珍藏角展格按 sourceId||id 联动底层作品仓归档态（停用归零、重新启用同步恢复）。 */
    for (const key of ['honorCabinet', 'neighborCollection'] as const) {
      const slots = state.homeDecor?.[key];
      if (!Array.isArray(slots)) continue;
      for (const slot of slots) {
        if (slot.id.startsWith('mod:') || slot.kind !== 'work_output') continue;
        const under = state.workOutputs.find((w) => w.id === (slot.sourceId ?? slot.id));
        if (!under) continue;
        const modKey = under.jobId?.startsWith('mod:') ? under.jobId : (under.recipeId?.startsWith('mod:') ? under.recipeId : '');
        if (!modKey) continue;
        slot.archived = under.archived === true;
      }
    }
  }
}
