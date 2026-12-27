/**
 * 强制候选 Hub 门禁（单 229 W3 / P0-6）。
 *
 * 用法：
 *   HUB_ROOT=D:/coopanion/llfe EXPECT_HUB_SHA=<40位SHA> \
 *   node --import "file:///E:/Coopanion/resources/app/node_modules/tsx/dist/loader.mjs" \
 *     scripts/verify-candidate-hub.mjs
 *
 * 硬约定（任一不满足直接 FAIL，绝不静默跳过）：
 * - 统一 HUB_ROOT（LLFE_DIR 归一到 HUB_ROOT，双设冲突 FAIL）与 EXPECT_HUB_SHA；
 * - 缺参 / 目录不存在 / 非 git / 工作树脏 / SHA 不符 / 清单自校验或与源码不符 / dist 未与源码同步重建 一律 FAIL；
 * - 候选 llfe 只读：绝不写入候选目录。
 */
import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import {
  DEFAULT_MANIFEST_PATH,
  OLD_29_FESTIVAL_IDS,
  REPO_ROOT,
  buildFestivalManifestPayload,
  loadManifestFile,
} from './export-festival-guides-manifest.mjs';

export const BASE_HUB_GUIDE_COUNT = 913;
export const MANUAL_LEGACY_ALIAS = Object.freeze({ name: '清蒸芦花肥鳜鱼', price: 68, category: 'food', kind: 'dish' });

export class HubGateError extends Error {
  constructor(code, message) {
    super(message);
    this.name = 'HubGateError';
    this.code = code;
  }
}

function fail(code, message) {
  throw new HubGateError(code, message);
}

function normPathKey(p) {
  return resolve(String(p)).replace(/[\\/]+$/, '').toLowerCase();
}

export function resolveHubEnv(env = process.env) {
  const rawHub = String(env.HUB_ROOT ?? '').trim();
  const rawLlfe = String(env.LLFE_DIR ?? '').trim();
  if (rawHub && rawLlfe && normPathKey(rawHub) !== normPathKey(rawLlfe)) {
    fail('ENV_CONFLICT', `HUB_ROOT（${rawHub}）与 LLFE_DIR（${rawLlfe}）双设且指向不同目录，必须归一为同一候选 Hub。`);
  }
  const hubRootRaw = rawHub || rawLlfe;
  if (!hubRootRaw) {
    fail('ENV_MISSING_HUB', '缺少候选 Hub 路径：必须设置 HUB_ROOT（或 LLFE_DIR），禁止静默跳过候选 Hub 门禁。');
  }
  const expectSha = String(env.EXPECT_HUB_SHA ?? '').trim();
  if (!expectSha) {
    fail('ENV_MISSING_SHA', '缺少 EXPECT_HUB_SHA：必须显式锁定候选 Hub 的期望提交 SHA，禁止静默跳过。');
  }
  if (!/^[0-9a-f]{40}$/i.test(expectSha)) {
    fail('ENV_BAD_SHA', `EXPECT_HUB_SHA 必须是完整 40 位十六进制提交 SHA，实际：${expectSha}`);
  }
  const manifestPath = resolve(String(env.FESTIVAL_GUIDES_MANIFEST ?? '').trim() || DEFAULT_MANIFEST_PATH);
  return { hubRoot: resolve(hubRootRaw), expectSha: expectSha.toLowerCase(), manifestPath };
}

function gitOut(cwd, args, code = 'GIT_ERROR') {
  try {
    return execFileSync('git', ['-C', cwd, ...args], {
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'pipe'],
    }).trim();
  } catch (e) {
    const detail = String(e?.stderr ?? e?.message ?? e).trim().slice(0, 400);
    fail(code, `git ${args.join(' ')} 失败（cwd=${cwd}）：${detail}`);
  }
}

export function verifyHubGit({ hubRoot, expectSha }) {
  if (!existsSync(hubRoot)) fail('HUB_MISSING', `候选 Hub 目录不存在：${hubRoot}`);
  if (!existsSync(join(hubRoot, '.git'))) fail('HUB_NOT_GIT', `候选 Hub 不是 git 工作树（缺少 .git）：${hubRoot}`);
  const head = gitOut(hubRoot, ['rev-parse', 'HEAD'], 'HUB_GIT_HEAD_FAILED').toLowerCase();
  if (head !== String(expectSha).toLowerCase()) {
    fail('HUB_SHA_MISMATCH', `候选 Hub HEAD 与 EXPECT_HUB_SHA 不符：实际 ${head}，期望 ${expectSha}`);
  }
  const dirty = gitOut(hubRoot, ['status', '--porcelain'], 'HUB_GIT_STATUS_FAILED');
  if (dirty) {
    fail('HUB_DIRTY', `候选 Hub 工作树不干净（必须只读且干净）：\n${dirty.slice(0, 600)}`);
  }
  return head;
}

const TABLE_DEFS = [
  { name: 'RAW_GUIDES', file: 'src/services/item-guides.ts', kind: 'raw', defaultCategory: 'produce', thirdFieldCategory: false },
  { name: 'RAW_ALIASES', file: 'src/services/item-guides.ts', kind: 'raw', defaultCategory: 'produce', thirdFieldCategory: false },
  { name: 'WORKSHOP_GUIDES', file: 'src/services/item-guides.ts', kind: 'workshop', defaultCategory: '', thirdFieldCategory: true },
  { name: 'DISH_GUIDES', file: 'src/services/item-guides.ts', kind: 'dish', defaultCategory: 'food', thirdFieldCategory: false },
  { name: 'SPECIALTY_GUIDES', file: 'src/services/item-guides.ts', kind: 'specialty', defaultCategory: '', thirdFieldCategory: true },
  { name: 'NORDIC_SPECIALTY_GUIDES', file: 'src/services/item-guides-extra.ts', kind: 'specialty', defaultCategory: '', thirdFieldCategory: true },
  { name: 'JOB_OUTPUT_GUIDES', file: 'src/services/item-guides-extra.ts', kind: 'job_output', defaultCategory: '', thirdFieldCategory: true },
  { name: 'ARTS_OUTPUT_GUIDES', file: 'src/services/item-guides-extra.ts', kind: 'arts_output', defaultCategory: '', thirdFieldCategory: true },
];

function extractArrayBody(src, name) {
  const m = new RegExp(`const\\s+${name}\\b`).exec(src);
  if (!m) return null;
  const typeEnd = src.indexOf('=', m.index + m[0].length);
  if (typeEnd < 0) return null;
  const start = src.indexOf('[', typeEnd);
  if (start < 0) return null;
  let depth = 0;
  let quote = '';
  let comment = false;
  for (let i = start; i < src.length; i += 1) {
    const ch = src[i];
    const next = src[i + 1];
    if (comment) {
      if (ch === '\n') comment = false;
      continue;
    }
    if (quote) {
      if (ch === '\\') { i += 1; continue; }
      if (ch === quote) quote = '';
      continue;
    }
    if (ch === '/' && next === '/') { comment = true; i += 1; continue; }
    if (ch === '\'' || ch === '"' || ch === '`') { quote = ch; continue; }
    if (ch === '[') depth += 1;
    else if (ch === ']') {
      depth -= 1;
      if (depth === 0) return src.slice(start, i + 1);
    }
  }
  return null;
}

const ENTRY_RE = /\[\s*(['"])((?:\\.|(?!\1).)*)\1\s*,\s*(\d+)\s*(?:,\s*(['"])((?:\\.|(?!\4).)*)\4\s*)?\]/gs;
const MANUAL_SET_RE = /OFFICIAL_GUIDE_MAP\.set\(\s*(['"])((?:\\.|(?!\1).)*)\1\s*,\s*\{\s*price:\s*(\d+)\s*,\s*category:\s*(['"])((?:\\.|(?!\4).)*)\4\s*,\s*kind:\s*(['"])((?:\\.|(?!\6).)*)\6\s*\}\s*\)/gs;

function unescapeLiteral(s) {
  return String(s).replace(/\\(.)/g, '$1');
}

function parseArrayEntries(body) {
  const out = [];
  ENTRY_RE.lastIndex = 0;
  let m;
  while ((m = ENTRY_RE.exec(body))) {
    out.push({
      name: unescapeLiteral(m[2]),
      price: Number(m[3]),
      third: m[5] === undefined ? undefined : unescapeLiteral(m[5]),
    });
  }
  return out;
}

export function parseHubGuideTables(hubRoot) {
  const mainPath = join(hubRoot, 'src/services/item-guides.ts');
  const extraPath = join(hubRoot, 'src/services/item-guides-extra.ts');
  if (!existsSync(mainPath)) fail('HUB_SOURCE_MISSING', `候选 Hub 缺少源码：${mainPath}`);
  if (!existsSync(extraPath)) fail('HUB_SOURCE_MISSING', `候选 Hub 缺少源码：${extraPath}`);
  const mainSrc = readFileSync(mainPath, 'utf8');
  const extraSrc = readFileSync(extraPath, 'utf8');
  const byFile = new Map([
    ['src/services/item-guides.ts', mainSrc],
    ['src/services/item-guides-extra.ts', extraSrc],
  ]);

  const tables = [];
  const ordered = new Map();
  const overrides = [];
  const manualAliases = [];
  const insertEntry = (entry) => {
    if (ordered.has(entry.name)) {
      overrides.push({ name: entry.name, previous: ordered.get(entry.name), next: entry });
    }
    ordered.set(entry.name, entry);
  };

  for (const def of TABLE_DEFS) {
    const body = extractArrayBody(byFile.get(def.file), def.name);
    if (!body) fail('HUB_TABLE_MISSING', `候选 Hub 未找到指导价表：${def.name}`);
    const rawEntries = parseArrayEntries(body);
    if (!rawEntries.length) fail('HUB_TABLE_EMPTY', `候选 Hub 指导价表为空或格式不可解析：${def.name}`);
    const entries = rawEntries.map((e) => {
      const category = def.thirdFieldCategory ? (e.third ?? '') : def.defaultCategory;
      if (!category) fail('HUB_TABLE_BAD_CATEGORY', `候选 Hub 表 ${def.name} 条目「${e.name}」缺少 category`);
      return { name: e.name, price: e.price, category, kind: def.kind, table: def.name };
    });
    for (const entry of entries) insertEntry(entry);
    tables.push({ name: def.name, kind: def.kind, count: entries.length, entries });
    if (def.name === 'DISH_GUIDES') {
      MANUAL_SET_RE.lastIndex = 0;
      let m;
      while ((m = MANUAL_SET_RE.exec(mainSrc))) {
        const entry = {
          name: unescapeLiteral(m[2]),
          price: Number(m[3]),
          category: unescapeLiteral(m[5]),
          kind: unescapeLiteral(m[7]),
          table: 'MANUAL_ALIAS',
        };
        manualAliases.push(entry);
        insertEntry(entry);
      }
    }
  }
  if (!manualAliases.length) fail('HUB_MANUAL_ALIAS_MISSING', '候选 Hub 未解析到第 818 行手工旧名别名（清蒸芦花肥鳜鱼）');
  return {
    hubRoot,
    tables,
    ordered,
    overrides,
    manualAliases,
    tableEntrySum: tables.reduce((acc, t) => acc + t.count, 0),
    manualCount: manualAliases.length,
    mainPath,
    extraPath,
  };
}

function isPlainObject(o) {
  return Boolean(o) && typeof o === 'object' && !Array.isArray(o);
}

function checkLookupEntry(lookup, name, expected, label, codePrefix) {
  let got;
  try {
    got = lookup(name);
  } catch (e) {
    fail(`${codePrefix}_LOOKUP_ERROR`, `${label} lookupOfficialGuide('${name}') 抛错：${e?.message ?? e}`);
  }
  if (got === null || got === undefined) {
    fail(`${codePrefix}_MISSING_DISH`, `${label} 缺少指导价条目「${name}」（期望 ${JSON.stringify(expected)}）`);
  }
  if (!isPlainObject(got)) fail(`${codePrefix}_BAD_ENTRY`, `${label} 条目「${name}」返回值非对象：${JSON.stringify(got)}`);
  const keys = Object.keys(got).sort();
  if (keys.length !== 3 || keys[0] !== 'category' || keys[1] !== 'kind' || keys[2] !== 'price') {
    fail(`${codePrefix}_BAD_SHAPE`, `${label} 条目「${name}」必须且只能是三字段 {category,kind,price}，实际键：${keys.join(',')}`);
  }
  if (got.category !== expected.category) {
    fail(`${codePrefix}_CATEGORY_MISMATCH`, `${label} 条目「${name}」category 不符：实际 ${got.category}，期望 ${expected.category}`);
  }
  if (got.kind !== expected.kind) {
    fail(`${codePrefix}_KIND_MISMATCH`, `${label} 条目「${name}」kind 不符：实际 ${got.kind}，期望 ${expected.kind}`);
  }
  if (got.price !== expected.price) {
    fail(`${codePrefix}_PRICE_MISMATCH`, `${label} 条目「${name}」price 不符：实际 ${got.price}，期望 ${expected.price}`);
  }
  return got;
}

function isExactDishGuideEntry(entry, name, price) {
  return Boolean(entry)
    && entry.name === name
    && entry.price === price
    && entry.category === 'food'
    && entry.kind === 'dish'
    && entry.table === 'DISH_GUIDES';
}

/**
 * 纯校验核心：对给定解析后的 8 表 + lookup 函数 + 清单做全量校验。
 * 负例测试可直接注入被篡改的 parsed / lookup 断言对应错误码。
 */
export function validateGuideDataset({ parsed, lookup, manifest, label = '候选 Hub' }) {
  if (!parsed || !parsed.ordered || !Array.isArray(parsed.tables)) fail('BAD_PARSED', '缺少解析后的 Hub 指导价表');
  if (typeof lookup !== 'function') fail('BAD_LOOKUP', '缺少 lookup 函数');
  if (!isPlainObject(manifest) || !Array.isArray(manifest.allFestivalDishes) || !Array.isArray(manifest.toAddToDishGuides)) {
    fail('MANIFEST_INVALID', '清单缺少 allFestivalDishes / toAddToDishGuides');
  }
  if (parsed.overrides && parsed.overrides.length > 0) {
    const sample = parsed.overrides.slice(0, 3).map((o) => `${o.name}（${o.previous?.table}→${o.next?.table}）`).join('；');
    fail('TABLE_OVERRIDE', `${label} 存在后表覆盖/重名条目（共 ${parsed.overrides.length} 条）：${sample}`);
  }
  const expectedTableNames = TABLE_DEFS.map((d) => d.name);
  const actualTables = new Set(parsed.tables.map((t) => t.name));
  for (const t of expectedTableNames) {
    if (!actualTables.has(t)) fail('HUB_TABLE_MISSING', `${label} 缺少指导价表 ${t}`);
  }

  const all = manifest.allFestivalDishes;
  const oldDishes = all.filter((d) => OLD_29_FESTIVAL_IDS.includes(d.id));
  if (oldDishes.length !== OLD_29_FESTIVAL_IDS.length) {
    fail('MANIFEST_OLD29_INCOMPLETE', `清单旧 29 道基线菜不完整：${oldDishes.length}/${OLD_29_FESTIVAL_IDS.length}`);
  }
  const newDishes = all.filter((d) => !OLD_29_FESTIVAL_IDS.includes(d.id));
  const toAddNames = manifest.toAddToDishGuides.map((d) => d?.name);
  if (newDishes.length !== manifest.toAddToDishGuides.length
    || newDishes.length !== manifest.addedUniqueNameCount) {
    fail('MANIFEST_TOADD_COUNT_MISMATCH', `清单 toAddToDishGuides 数量不符：新增菜 ${newDishes.length} / toAdd ${manifest.toAddToDishGuides.length} / addedUniqueNameCount ${manifest.addedUniqueNameCount}`);
  }
  const newByName = new Map(newDishes.map((d) => [d.name, d]));
  for (const item of manifest.toAddToDishGuides) {
    const dish = newByName.get(item?.name);
    if (!dish || dish.suggestedPrice !== item?.price) {
      fail('MANIFEST_TOADD_MISMATCH', `清单 toAddToDishGuides 条目与全量菜不一致：${JSON.stringify(item)}`);
    }
  }
  if (new Set(toAddNames).size !== toAddNames.length) fail('MANIFEST_TOADD_DUPLICATE', '清单 toAddToDishGuides 存在重名');

  const addedCount = manifest.toAddToDishGuides.length;

  // 旧手工别名（第 818 行）：清蒸芦花肥鳜鱼 68，必须仍是 food/dish 且无后表覆盖
  const manualOrdered = parsed.ordered.get(MANUAL_LEGACY_ALIAS.name);
  if (!manualOrdered) fail('MANUAL_ALIAS_MISSING', `${label} 缺少手工旧名别名「${MANUAL_LEGACY_ALIAS.name}:${MANUAL_LEGACY_ALIAS.price}」`);
  if (manualOrdered.table !== 'MANUAL_ALIAS') {
    fail('TABLE_OVERRIDE', `${label} 手工旧名别名「${MANUAL_LEGACY_ALIAS.name}」被其他表覆盖：${manualOrdered.table}`);
  }
  if (manualOrdered.price !== MANUAL_LEGACY_ALIAS.price
    || manualOrdered.category !== MANUAL_LEGACY_ALIAS.category
    || manualOrdered.kind !== MANUAL_LEGACY_ALIAS.kind) {
    fail('MANUAL_ALIAS_MISMATCH', `${label} 手工旧名别名「${MANUAL_LEGACY_ALIAS.name}」值不符：${JSON.stringify(manualOrdered)}`);
  }
  checkLookupEntry(lookup, MANUAL_LEGACY_ALIAS.name, MANUAL_LEGACY_ALIAS, label, 'MANUAL_ALIAS');

  // 旧 29 道：DISH_GUIDES 恰 1 条、最终 lookup 三字段精确等于 {food,dish,suggestedPrice}
  for (const dish of oldDishes) {
    const entry = parsed.ordered.get(dish.name);
    if (!entry) fail('MISSING_DISH', `${label} DISH_GUIDES 漏掉旧节庆菜「${dish.name}」`);
    if (entry.table !== 'DISH_GUIDES') fail('TABLE_OVERRIDE', `${label} 旧节庆菜「${dish.name}」被表 ${entry.table} 覆盖（应仅由 DISH_GUIDES 定义）`);
    if (entry.price !== dish.suggestedPrice) fail('PRICE_MISMATCH', `${label} 旧节庆菜「${dish.name}」价格不符：表值 ${entry.price}，期望 ${dish.suggestedPrice}`);
    if (entry.category !== 'food' || entry.kind !== 'dish') fail('KIND_MISMATCH', `${label} 旧节庆菜「${dish.name}」应为 food/dish，实际 ${entry.category}/${entry.kind}`);
    checkLookupEntry(lookup, dish.name, { category: 'food', kind: 'dish', price: dish.suggestedPrice }, label, 'OLD_DISH');
  }

  const count = parsed.ordered.size;
  let mode;
  if (count === BASE_HUB_GUIDE_COUNT) mode = 'pre';
  else if (count === BASE_HUB_GUIDE_COUNT + addedCount) mode = 'post';
  else {
    fail('COUNT_MISMATCH', `${label} 指导价条目总数 ${count} 既非基线 ${BASE_HUB_GUIDE_COUNT}，也非追加后 ${BASE_HUB_GUIDE_COUNT + addedCount}`);
  }

  const allNames = parsed.ordered;
  let lookupNullChecked = false;
  const rawLookup = (name) => {
    try { return lookup(name); } catch (e) { fail('HUB_LOOKUP_THROWN', `${label} lookupOfficialGuide('${name}') 抛错：${e?.message ?? e}`); }
  };

  for (const dish of newDishes) {
    const expected = { category: 'food', kind: 'dish', price: dish.suggestedPrice };
    if (mode === 'pre') {
      // 追加前：新菜名与全部别名必须与基线 913 条零重名（不抢占既有唯一查询键）
      if (allNames.has(dish.name) || rawLookup(dish.name) !== null) {
        fail('COLLISION_NAME', `${label} 新增菜名与既有指导价重名：${dish.name}`);
      }
      for (const alias of dish.aliases ?? []) {
        if (allNames.has(alias) || rawLookup(alias) !== null) {
          fail('COLLISION_ALIAS', `${label} 新增别名与既有指导价重名：${dish.id} 的别名「${alias}」`);
        }
      }
      lookupNullChecked = true;
    } else {
      const entry = parsed.ordered.get(dish.name);
      if (!entry) fail('MISSING_DISH', `${label} DISH_GUIDES 漏掉新增节庆菜「${dish.name}」`);
      if (entry.table !== 'DISH_GUIDES') fail('TABLE_OVERRIDE', `${label} 新增节庆菜「${dish.name}」被表 ${entry.table} 覆盖`);
      if (entry.price !== dish.suggestedPrice) fail('PRICE_MISMATCH', `${label} 新增节庆菜「${dish.name}」价格不符：表值 ${entry.price}，期望 ${dish.suggestedPrice}`);
      if (entry.category !== 'food' || entry.kind !== 'dish') fail('KIND_MISMATCH', `${label} 新增节庆菜「${dish.name}」应为 food/dish，实际 ${entry.category}/${entry.kind}`);
      checkLookupEntry(lookup, dish.name, expected, label, 'NEW_DISH');
      for (const alias of dish.aliases ?? []) {
        if (allNames.has(alias) || rawLookup(alias) !== null) {
          fail('COLLISION_ALIAS', `${label} 新增别名与既有指导价重名：${dish.id} 的别名「${alias}」`);
        }
      }
    }
  }
  if (!lookupNullChecked && mode === 'pre') fail('INTERNAL', '前置模式未完成零重名校验');

  return {
    mode,
    hubEntryCount: count,
    tableEntrySum: parsed.tableEntrySum ?? null,
    oldVerified: oldDishes.length,
    addedCount,
    addedVerified: mode === 'post' ? addedCount : 0,
    toAddPending: mode === 'pre' ? addedCount : 0,
    manualAliasPrice: manualOrdered.price,
  };
}

async function importGuideModule(filePath, label, missingCode) {
  if (!existsSync(filePath)) fail(missingCode, `${label} 不存在：${filePath}`);
  let mod;
  try {
    mod = await import(`${pathToFileURL(filePath).href}?hubgate=${Date.now()}_${Math.random().toString(36).slice(2)}`);
  } catch (e) {
    fail(`${label}_IMPORT_ERROR`, `加载 ${label} 失败：${e?.message ?? e}`);
  }
  if (typeof mod.lookupOfficialGuide !== 'function') fail(`${label}_BAD_MODULE`, `${label} 缺少 lookupOfficialGuide 导出：${filePath}`);
  if (typeof mod.officialGuideEntryCount !== 'function') fail(`${label}_BAD_MODULE`, `${label} 缺少 officialGuideEntryCount 导出：${filePath}`);
  return mod;
}

export function verifyHubDistSync({ hubRoot, parsed, srcMod, distMod, manifest }) {
  const srcCount = Number(srcMod.officialGuideEntryCount());
  const distCount = Number(distMod.officialGuideEntryCount());
  if (srcCount !== parsed.ordered.size) {
    fail('HUB_SOURCE_MISMATCH', `候选 Hub 源码表解析条目数 ${parsed.ordered.size} 与 src 模块 officialGuideEntryCount()=${srcCount} 不一致`);
  }
  if (distCount !== srcCount) {
    fail('HUB_DIST_OUT_OF_SYNC', `dist/services/item-guides.js 条目数 ${distCount} 与源码 ${srcCount} 不一致（dist 未与源码同步重建）`);
  }
  const checkNames = new Set(parsed.ordered.keys());
  for (const d of manifest.allFestivalDishes ?? []) {
    checkNames.add(d.name);
    for (const a of d.aliases ?? []) checkNames.add(a);
  }
  for (const name of checkNames) {
    const expected = parsed.ordered.get(name);
    let srcGot;
    try { srcGot = srcMod.lookupOfficialGuide(name); } catch (e) { fail('HUB_SOURCE_LOOKUP_ERROR', `src lookup('${name}') 抛错：${e?.message ?? e}`); }
    if (expected) {
      if (!isPlainObject(srcGot) || srcGot.category !== expected.category || srcGot.kind !== expected.kind || srcGot.price !== expected.price) {
        fail('HUB_SOURCE_MISMATCH', `候选 Hub src lookup('${name}') 与源码表不一致：实际 ${JSON.stringify(srcGot)}，表值 ${JSON.stringify({ category: expected.category, kind: expected.kind, price: expected.price })}`);
      }
    } else if (srcGot !== null && srcGot !== undefined) {
      fail('HUB_SOURCE_MISMATCH', `候选 Hub src lookup('${name}') 对未列名返回非空：${JSON.stringify(srcGot)}`);
    }
    let distGot;
    try { distGot = distMod.lookupOfficialGuide(name); } catch (e) { fail('HUB_DIST_LOOKUP_ERROR', `dist lookup('${name}') 抛错：${e?.message ?? e}`); }
    if (JSON.stringify(distGot ?? null) !== JSON.stringify(srcGot ?? null)) {
      fail('HUB_DIST_OUT_OF_SYNC', `dist/services/item-guides.js 未与源码同步重建：'${name}' src=${JSON.stringify(srcGot ?? null)} dist=${JSON.stringify(distGot ?? null)}`);
    }
  }
  return { srcCount, distCount };
}

export async function verifyCandidateHub(options = {}) {
  const envInfo = resolveHubEnv(options.env ?? process.env);
  const manifestPath = resolve(options.manifestPath || envInfo.manifestPath);
  const lifeRepoRoot = resolve(options.lifeRepoRoot || REPO_ROOT);
  const hubSha = verifyHubGit(envInfo);
  const { manifest, payload, sha256 } = loadManifestFile(manifestPath);

  // 清单锁定 Life 已提交树：lifeCommitSha 必须等于当前 HEAD，且清单内容必须与当前全量节庆菜谱完全一致
  const lifeHead = gitOut(lifeRepoRoot, ['rev-parse', 'HEAD'], 'LIFE_GIT_HEAD_FAILED').toLowerCase();
  if (manifest.lifeCommitSha !== lifeHead) {
    fail('MANIFEST_LIFE_SHA_MISMATCH', `清单 lifeCommitSha ${manifest.lifeCommitSha} 与当前 Life HEAD ${lifeHead} 不一致（请从干净已提交树重新导出）`);
  }
  let baselineSha = '';
  try {
    baselineSha = gitOut(lifeRepoRoot, ['merge-base', 'HEAD', 'main'], 'LIFE_BASELINE_FAILED').toLowerCase();
  } catch (e) {
    if (e instanceof HubGateError) baselineSha = manifest.baselineSha;
    else throw e;
  }
  if (manifest.baselineSha !== baselineSha) {
    fail('MANIFEST_BASELINE_MISMATCH', `清单 baselineSha ${manifest.baselineSha} 与当前基线 ${baselineSha} 不一致`);
  }
  const { FESTIVAL_RECIPES } = await import('../src/festival-recipes.ts');
  const expectedPayload = buildFestivalManifestPayload(FESTIVAL_RECIPES, { baselineSha, lifeCommitSha: lifeHead });
  if (JSON.stringify(expectedPayload) !== JSON.stringify(payload)) {
    const expectedText = JSON.stringify(expectedPayload);
    const actualText = JSON.stringify(payload);
    let diffAt = 0;
    while (diffAt < expectedText.length && diffAt < actualText.length && expectedText[diffAt] === actualText[diffAt]) diffAt += 1;
    fail('MANIFEST_STALE_OR_MISMATCH', `清单与当前源码全量节庆菜谱不一致（摘要不符/清单过期，首个差异位置 ${diffAt}）`);
  }

  const parsed = parseHubGuideTables(envInfo.hubRoot);
  if (parsed.overrides.length > 0) {
    const sample = parsed.overrides.slice(0, 3).map((o) => `${o.name}（${o.previous?.table}→${o.next?.table}）`).join('；');
    fail('TABLE_OVERRIDE', `候选 Hub 存在跨表覆盖（共 ${parsed.overrides.length} 条）：${sample}`);
  }

  const srcMod = await importGuideModule(join(envInfo.hubRoot, 'src/services/item-guides.ts'), 'HUB_SRC', 'HUB_SOURCE_MISSING');
  const distMod = await importGuideModule(join(envInfo.hubRoot, 'dist/services/item-guides.js'), 'HUB_DIST', 'HUB_DIST_MISSING');
  const distSync = verifyHubDistSync({ hubRoot: envInfo.hubRoot, parsed, srcMod, distMod, manifest });
  const validated = validateGuideDataset({ parsed, lookup: srcMod.lookupOfficialGuide, manifest, label: '候选 Hub' });

  return {
    ok: true,
    hubRoot: envInfo.hubRoot,
    hubSha,
    expectSha: envInfo.expectSha,
    manifestPath,
    manifestSha256: sha256,
    lifeCommitSha: manifest.lifeCommitSha,
    baselineSha: manifest.baselineSha,
    allFestivalDishes: manifest.allFestivalDishes.length,
    addedUniqueNameCount: manifest.addedUniqueNameCount,
    ...validated,
    ...distSync,
  };
}

const isDirectRun = (() => {
  try {
    return process.argv[1] && pathToFileURL(resolve(process.argv[1])).href === import.meta.url;
  } catch { return false; }
})();

if (isDirectRun) {
  verifyCandidateHub().then((summary) => {
    console.log(JSON.stringify(summary, null, 2));
  }).catch((e) => {
    const code = e instanceof HubGateError ? `[${e.code}] ` : '';
    console.error(`候选 Hub 门禁失败：${code}${e?.message ?? e}`);
    process.exit(1);
  });
}
