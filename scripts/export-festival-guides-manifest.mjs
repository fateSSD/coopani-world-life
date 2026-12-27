/**
 * 确定性导出节庆菜指导价清单 festival-dish-guides.json（单 229 W3）。
 *
 * 用法（须先提交 Life 特性分支，保证从干净已提交树导出）：
 *   node --import "file:///E:/Coopanion/resources/app/node_modules/tsx/dist/loader.mjs" \
 *     scripts/export-festival-guides-manifest.mjs [--out <path>]
 *
 * 约定：
 * - 输出 UTF-8 无 BOM、LF 换行、固定键序与确定性排序；
 * - manifestSha256 = sha256(JSON.stringify(payloadWithoutSha256, null, 2))，排除自校验字段本身；
 * - 锁定 baselineSha / lifeCommitSha / allFestivalDishes / toAddToDishGuides / addedUniqueNameCount。
 */
import { createHash } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

export const MANIFEST_SCHEMA_VERSION = 1;
export const DEFAULT_MANIFEST_PATH = 'C:/Users/Administrator/AppData/Roaming/orca/agy-sessions/5200a106c784c05542a60817702a7e75/brain/6d74fa56-f828-40fa-83eb-dac2d87b94a6/scratch/festival-dish-guides.json';
export const REPO_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');

/** 扩容前基线 29 道节庆/双城菜 ID（旧 llfe 913 条指导价表已收录，不再追加）。 */
export const OLD_29_FESTIVAL_IDS = Object.freeze([
  'fest_laba_porridge', 'fest_spring_pancake', 'fest_fortune_dumplings', 'fest_whole_fish_surplus',
  'fest_golden_niangao', 'fest_eight_treasure_rice', 'fest_braised_pork_hocks', 'fest_seven_veg_soup',
  'fest_osmanthus_tangyuan', 'fest_lz_zaorou_platter', 'fest_bj_mustard_cabbage_pot', 'fest_hz_winter_bamboo_duck',
  'fest_cd_cured_pork_pot', 'fest_gz_poon_choi', 'fest_epiphany_king_cake', 'fest_valentine_berry_mousse',
  'fest_qingming_qingtuan', 'fest_easter_hot_cross_bun', 'fest_dragon_boat_zongzi', 'fest_gz_dragon_boat_rice',
  'fest_qixi_qiaoguo', 'fest_mid_autumn_mooncake', 'fest_chongyang_cake', 'fest_halloween_barmbrack',
  'fest_thanksgiving_roast_poultry', 'fest_winter_solstice_mutton_soup', 'fest_christmas_mulled_wine_cake',
  'fest_nye_toshikoshi_soba', 'fest_nye_twelve_grapes',
]);
const OLD_ID_SET = new Set(OLD_29_FESTIVAL_IDS);

function cmpText(a, b) {
  return a < b ? -1 : (a > b ? 1 : 0);
}

export function compareDishesById(a, b) {
  return cmpText(String(a.id), String(b.id));
}

/** 由当前全量节庆菜谱与基线条目生成确定性清单载体（不含 manifestSha256）。 */
export function buildFestivalManifestPayload(dishes, { baselineSha, lifeCommitSha }) {
  if (!Array.isArray(dishes) || dishes.length === 0) throw new Error('节庆菜谱目录为空，无法导出清单');
  if (!/^[0-9a-f]{7,64}$/i.test(String(baselineSha || ''))) throw new Error(`baselineSha 非法：${baselineSha}`);
  if (!/^[0-9a-f]{40}$/i.test(String(lifeCommitSha || ''))) throw new Error(`lifeCommitSha 非法：${lifeCommitSha}`);

  const sorted = [...dishes].sort(compareDishesById);
  const seenIds = new Set();
  const seenNames = new Set();
  const allFestivalDishes = sorted.map((r) => {
    const id = String(r.id || '').trim();
    const name = String(r.name || '').trim();
    if (!id || !name) throw new Error('节庆菜存在空 id/name');
    if (seenIds.has(id)) throw new Error(`节庆菜 id 重复：${id}`);
    if (seenNames.has(name)) throw new Error(`节庆菜名重复：${name}`);
    seenIds.add(id);
    seenNames.add(name);
    const aliases = [...new Set((r.aliases ?? []).map((a) => String(a)))].sort(cmpText);
    const festivalIds = [...new Set((r.festivalIds ?? []).map((f) => String(f)))];
    const suggestedPrice = Number(r.suggestedPrice);
    if (!Number.isInteger(suggestedPrice) || suggestedPrice <= 0) throw new Error(`节庆菜 ${id} suggestedPrice 非法：${r.suggestedPrice}`);
    return {
      id,
      name,
      aliases,
      tier: String(r.tier),
      festivalIds,
      suggestedPrice,
    };
  });
  if (!OLD_29_FESTIVAL_IDS.every((id) => seenIds.has(id))) throw new Error('清单缺少旧 29 道基线节庆菜');

  const toAddToDishGuides = allFestivalDishes
    .filter((r) => !OLD_ID_SET.has(r.id))
    .map((r) => ({ name: r.name, price: r.suggestedPrice }))
    .sort((a, b) => cmpText(a.name, b.name));
  const addedNames = new Set();
  for (const d of toAddToDishGuides) {
    if (addedNames.has(d.name)) throw new Error(`toAddToDishGuides 重名：${d.name}`);
    addedNames.add(d.name);
  }
  // 新名/别名严禁与旧 29 正名/别名或彼此重名（与全量节庆内部唯一性共同校验）
  const allNormKeys = new Map();
  for (const r of allFestivalDishes) {
    for (const [kind, key] of [['name', r.name], ...r.aliases.map((a) => ['alias', a])]) {
      const norm = String(key).trim().replace(/\s+/g, '').toLowerCase();
      if (!norm) throw new Error(`节庆菜 ${r.id} 存在空白${kind}`);
      if (allNormKeys.has(norm)) throw new Error(`节庆菜规范名/别名冲突：${kind}「${key}」(${r.id}) 与 ${allNormKeys.get(norm)}`);
      allNormKeys.set(norm, `${r.id}:${kind}`);
    }
  }

  return {
    schemaVersion: MANIFEST_SCHEMA_VERSION,
    baselineSha: String(baselineSha).toLowerCase(),
    lifeCommitSha: String(lifeCommitSha).toLowerCase(),
    addedUniqueNameCount: toAddToDishGuides.length,
    allFestivalDishes,
    toAddToDishGuides,
  };
}

export function computeManifestSha256(payload) {
  return createHash('sha256').update(JSON.stringify(payload, null, 2), 'utf8').digest('hex');
}

export function serializeManifest(payload) {
  const manifestSha256 = computeManifestSha256(payload);
  const full = { ...payload, manifestSha256 };
  return `${JSON.stringify(full, null, 2)}\n`;
}

export function verifyManifestText(text) {
  if (typeof text !== 'string' || !text.length) throw new Error('清单为空');
  if (text.charCodeAt(0) === 0xfeff) throw new Error('清单包含 UTF-8 BOM');
  let parsed;
  try { parsed = JSON.parse(text); } catch (e) { throw new Error(`清单 JSON 解析失败：${e.message}`); }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) throw new Error('清单顶层必须是对象');
  const sha = parsed.manifestSha256;
  if (!/^[0-9a-f]{64}$/i.test(String(sha || ''))) throw new Error('manifestSha256 缺失或格式非法');
  const rebuiltPayload = {
    schemaVersion: parsed.schemaVersion,
    baselineSha: parsed.baselineSha,
    lifeCommitSha: parsed.lifeCommitSha,
    addedUniqueNameCount: parsed.addedUniqueNameCount,
    allFestivalDishes: parsed.allFestivalDishes,
    toAddToDishGuides: parsed.toAddToDishGuides,
  };
  const expectedSha = computeManifestSha256(rebuiltPayload);
  if (expectedSha !== String(sha).toLowerCase()) {
    throw new Error(`清单摘要不符：记载 ${sha}，重算 ${expectedSha}`);
  }
  const canonical = `${JSON.stringify({ ...rebuiltPayload, manifestSha256: expectedSha }, null, 2)}\n`;
  if (canonical !== text) throw new Error('清单序列化非规范格式（键序/换行/空白不符）');
  return { manifest: parsed, payload: rebuiltPayload, sha256: expectedSha };
}

export function loadManifestFile(path) {
  if (!existsSync(path)) throw new Error(`清单文件不存在：${path}`);
  return verifyManifestText(readFileSync(path, 'utf8'));
}

function git(cwd, args) {
  return execFileSync('git', ['-C', cwd, ...args], { encoding: 'utf8' }).trim();
}

function parseOutArg(argv) {
  for (let i = 0; i < argv.length; i += 1) {
    const a = argv[i];
    if (a === '--out') return argv[i + 1];
    if (a.startsWith('--out=')) return a.slice(6);
  }
  return '';
}

async function main() {
  const outPath = resolve(parseOutArg(process.argv.slice(2)) || process.env.FESTIVAL_GUIDES_MANIFEST || DEFAULT_MANIFEST_PATH);
  const status = git(REPO_ROOT, ['status', '--porcelain', '--untracked-files=all']);
  if (status) {
    throw new Error(`工作树不干净，请先提交 Life 特性分支后再导出确定性清单：\n${status}`);
  }
  const lifeCommitSha = git(REPO_ROOT, ['rev-parse', 'HEAD']);
  let baselineSha = '';
  try {
    baselineSha = git(REPO_ROOT, ['merge-base', 'HEAD', 'main']);
  } catch {
    throw new Error('无法通过 git merge-base HEAD main 确定基线 SHA，请确认 main 分支存在');
  }
  const { FESTIVAL_RECIPES } = await import('../src/festival-recipes.ts');
  const payload = buildFestivalManifestPayload(FESTIVAL_RECIPES, { baselineSha, lifeCommitSha });
  const text = serializeManifest(payload);
  const verified = verifyManifestText(text);
  mkdirSync(dirname(outPath), { recursive: true });
  writeFileSync(outPath, text, 'utf8');
  console.log(JSON.stringify({
    outPath,
    baselineSha: payload.baselineSha,
    lifeCommitSha: payload.lifeCommitSha,
    allFestivalDishes: payload.allFestivalDishes.length,
    toAddToDishGuides: payload.toAddToDishGuides.length,
    addedUniqueNameCount: payload.addedUniqueNameCount,
    manifestSha256: verified.sha256,
  }, null, 2));
}

const isDirectRun = (() => {
  try {
    return process.argv[1] && pathToFileURL(resolve(process.argv[1])).href === import.meta.url;
  } catch { return false; }
})();

if (isDirectRun) {
  main().catch((e) => {
    console.error(`导出节庆菜指导价清单失败：${e?.message ?? e}`);
    process.exit(1);
  });
}
