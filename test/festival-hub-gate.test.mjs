import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import {
  HubGateError,
  resolveHubEnv,
  verifyHubGit,
  parseHubGuideTables,
  validateGuideDataset,
  verifyHubDistSync,
  verifyCandidateHub,
} from '../scripts/verify-candidate-hub.mjs';
import {
  OLD_29_FESTIVAL_IDS,
  buildFestivalManifestPayload,
  serializeManifest,
  verifyManifestText,
  loadManifestFile,
} from '../scripts/export-festival-guides-manifest.mjs';
import { FESTIVAL_RECIPES } from '../src/festival-recipes.ts';

const LOADER_URL = 'file:///E:/Coopanion/resources/app/node_modules/tsx/dist/loader.mjs';
const REPO_ROOT = resolve(new URL('..', import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1'));
const GATE_SCRIPT = join(REPO_ROOT, 'scripts/verify-candidate-hub.mjs');
const EXPORT_SCRIPT = join(REPO_ROOT, 'scripts/export-festival-guides-manifest.mjs');

function cleanEnv(extra = {}) {
  const env = { ...process.env };
  for (const k of Object.keys(env)) {
    if (/^(HUB_ROOT|LLFE_DIR|EXPECT_HUB_SHA|FESTIVAL_GUIDES_MANIFEST)$/i.test(k)) delete env[k];
  }
  return { ...env, ...extra };
}

function spawnGate(env) {
  return spawnSync(process.execPath, ['--import', LOADER_URL, GATE_SCRIPT], {
    cwd: REPO_ROOT,
    env,
    encoding: 'utf8',
  });
}

function assertGateErrorCode(fn, code) {
  assert.throws(fn, (e) => e instanceof HubGateError && e.code === code);
}

function makeTempGitRepo({ dirty = false } = {}) {
  const dir = mkdtempSync(join(tmpdir(), 'life-hub-gate-repo-'));
  execFileSync('git', ['init', '-q'], { cwd: dir });
  execFileSync('git', ['config', 'user.email', 'test@example.test'], { cwd: dir });
  execFileSync('git', ['config', 'user.name', 'test'], { cwd: dir });
  writeFileSync(join(dir, 'README.md'), 'fixture\n', 'utf8');
  execFileSync('git', ['add', 'README.md'], { cwd: dir });
  execFileSync('git', ['commit', '-q', '-m', 'init'], { cwd: dir });
  const sha = execFileSync('git', ['rev-parse', 'HEAD'], { cwd: dir, encoding: 'utf8' }).trim();
  if (dirty) writeFileSync(join(dir, 'dirty.txt'), 'dirty\n', 'utf8');
  return { dir, sha, cleanup: () => rmSync(dir, { recursive: true, force: true }) };
}

test('① 门禁环境解析与 CLI：缺 HUB_ROOT / 缺 EXPECT_HUB_SHA / 双设冲突 / 目录不存在 / 错 SHA / 脏树 一律 FAIL', () => {
  assertGateErrorCode(() => resolveHubEnv({}), 'ENV_MISSING_HUB');
  assertGateErrorCode(() => resolveHubEnv({ HUB_ROOT: 'D:/coopanion/llfe' }), 'ENV_MISSING_SHA');
  assertGateErrorCode(() => resolveHubEnv({ HUB_ROOT: 'D:/coopanion/llfe', EXPECT_HUB_SHA: 'abc' }), 'ENV_BAD_SHA');
  assertGateErrorCode(() => resolveHubEnv({ HUB_ROOT: 'D:/a', LLFE_DIR: 'D:/b', EXPECT_HUB_SHA: 'a'.repeat(40) }), 'ENV_CONFLICT');
  const same = resolveHubEnv({ HUB_ROOT: 'D:/coopanion/llfe', LLFE_DIR: 'd:\\coopanion\\llfe\\', EXPECT_HUB_SHA: 'A'.repeat(40) });
  assert.equal(same.expectSha, 'a'.repeat(40));
  const byLlfe = resolveHubEnv({ LLFE_DIR: 'D:/coopanion/llfe', EXPECT_HUB_SHA: 'a'.repeat(40) });
  assert.equal(byLlfe.hubRoot.toLowerCase(), resolve('D:/coopanion/llfe').toLowerCase());

  // 缺 HUB_ROOT / 缺 EXPECT_HUB_SHA
  let r = spawnGate(cleanEnv());
  assert.notEqual(r.status, 0, '缺环境变量必须非零退出');
  assert.match(r.stderr, /ENV_MISSING_HUB/);
  r = spawnGate(cleanEnv({ HUB_ROOT: 'D:/coopanion/llfe' }));
  assert.notEqual(r.status, 0);
  assert.match(r.stderr, /ENV_MISSING_SHA/);
  // 双设冲突
  r = spawnGate(cleanEnv({ HUB_ROOT: 'D:/coopanion/llfe', LLFE_DIR: 'D:/coopanion/other', EXPECT_HUB_SHA: 'a'.repeat(40) }));
  assert.notEqual(r.status, 0);
  assert.match(r.stderr, /ENV_CONFLICT/);
  // 目录不存在
  r = spawnGate(cleanEnv({ HUB_ROOT: join(tmpdir(), 'life-hub-gate-no-such-dir-xyz'), EXPECT_HUB_SHA: 'a'.repeat(40) }));
  assert.notEqual(r.status, 0);
  assert.match(r.stderr, /HUB_MISSING/);

  // 临时 git 仓库：错 SHA / 脏树 / 缺清单
  const clean = makeTempGitRepo();
  const dirty = makeTempGitRepo({ dirty: true });
  try {
    r = spawnGate(cleanEnv({ HUB_ROOT: clean.dir, EXPECT_HUB_SHA: 'b'.repeat(40), FESTIVAL_GUIDES_MANIFEST: join(clean.dir, 'missing.json') }));
    assert.notEqual(r.status, 0);
    assert.match(r.stderr, /HUB_SHA_MISMATCH/);
    r = spawnGate(cleanEnv({ HUB_ROOT: dirty.dir, EXPECT_HUB_SHA: dirty.sha, FESTIVAL_GUIDES_MANIFEST: join(dirty.dir, 'missing.json') }));
    assert.notEqual(r.status, 0);
    assert.match(r.stderr, /HUB_DIRTY/);
    assertGateErrorCode(() => verifyHubGit({ hubRoot: dirty.dir, expectSha: dirty.sha }), 'HUB_DIRTY');
    r = spawnGate(cleanEnv({ HUB_ROOT: clean.dir, EXPECT_HUB_SHA: clean.sha, FESTIVAL_GUIDES_MANIFEST: join(clean.dir, 'missing.json') }));
    assert.notEqual(r.status, 0);
    assert.match(r.stderr, /清单文件不存在/);
  } finally {
    clean.cleanup();
    dirty.cleanup();
  }
});

test('② 真实候选 Hub 门禁通过（只读 llfe，HUB_ROOT + EXPECT_HUB_SHA 必填）+ 清单与三字段查询契约', async () => {
  const envInfo = resolveHubEnv(); // 未提供 HUB_ROOT/EXPECT_HUB_SHA 时这里直接 FAIL（绝不静默跳过）
  const summary = await verifyCandidateHub();
  assert.equal(summary.ok, true);
  assert.equal(summary.hubSha, envInfo.expectSha);
  assert.equal(summary.hubRoot.toLowerCase(), envInfo.hubRoot.toLowerCase());
  assert.equal(summary.expectSha.toLowerCase(), envInfo.expectSha);
  assert.equal(summary.allFestivalDishes, 149);
  assert.equal(summary.addedUniqueNameCount, 120);
  assert.equal(summary.oldVerified, 29);
  assert.equal(summary.addedCount, 120);
  assert.ok(summary.mode === 'pre' || summary.mode === 'post');
  assert.equal(summary.hubEntryCount, summary.mode === 'pre' ? 913 : 913 + 120);
  assert.equal(summary.srcCount, summary.hubEntryCount);
  assert.equal(summary.distCount, summary.hubEntryCount);
  assert.equal(summary.manualAliasPrice, 68);

  // 清单自校验与摘要
  const { manifest, sha256 } = loadManifestFile(envInfo.manifestPath);
  assert.equal(summary.manifestSha256, sha256);
  assert.equal(manifest.allFestivalDishes.length, 149);
  assert.equal(manifest.toAddToDishGuides.length, 120);
  assert.equal(manifest.addedUniqueNameCount, 120);
  assert.equal(manifest.baselineSha, execFileSync('git', ['merge-base', 'HEAD', 'main'], { cwd: REPO_ROOT, encoding: 'utf8' }).trim().toLowerCase());
  assert.equal(manifest.lifeCommitSha, execFileSync('git', ['rev-parse', 'HEAD'], { cwd: REPO_ROOT, encoding: 'utf8' }).trim().toLowerCase());
  const manifestText = readFileSync(envInfo.manifestPath);
  assert.notEqual(manifestText[0], 0xef, '清单必须 UTF-8 无 BOM');
  assert.doesNotMatch(manifestText.toString('utf8'), /\r\n|\r/, '清单必须 LF 换行');
  assert.ok(manifestText.toString('utf8').endsWith('\n'), '清单以 LF 结尾');
  const toAddByName = new Map(manifest.toAddToDishGuides.map((d) => [d.name, d.price]));
  assert.equal(toAddByName.get('冬至白菜豆腐羊肉暖锅'), FESTIVAL_RECIPES.find((r) => r.name === '冬至白菜豆腐羊肉暖锅')?.suggestedPrice);
  assert.equal(toAddByName.get('江南鲜肉汤圆'), FESTIVAL_RECIPES.find((r) => r.name === '江南鲜肉汤圆')?.suggestedPrice);
  assert.equal(new Set(manifest.toAddToDishGuides.map((d) => d.name)).size, 120);
  for (const oldId of OLD_29_FESTIVAL_IDS) {
    const d = manifest.allFestivalDishes.find((x) => x.id === oldId);
    assert.ok(d, `清单缺少旧 29 道：${oldId}`);
    assert.equal(toAddByName.has(d.name), false, `旧 29 道不应出现在 toAddToDishGuides：${d.name}`);
  }

  // 真实 llfe lookupOfficialGuide 三字段严格等于 { category:'food', kind:'dish', price:suggestedPrice }（旧 29 道 + 旧名别名）
  const itemGuidesUrl = pathToFileURL(join(envInfo.hubRoot, 'src/services/item-guides.ts')).href;
  const hubMod = await import(`${itemGuidesUrl}?hubtest=${Date.now()}`);
  assert.equal(hubMod.officialGuideEntryCount(), summary.hubEntryCount);
  for (const id of OLD_29_FESTIVAL_IDS) {
    const d = manifest.allFestivalDishes.find((x) => x.id === id);
    assert.deepEqual(hubMod.lookupOfficialGuide(d.name), { category: 'food', kind: 'dish', price: d.suggestedPrice }, `旧节庆菜查询不一致：${d.name}`);
  }
  assert.deepEqual(hubMod.lookupOfficialGuide('清蒸芦花肥鳜鱼'), { category: 'food', kind: 'dish', price: 68 });

  // 强制候选 Hub 门禁 CLI 真实跑通（只读）
  const cli = spawnGate(cleanEnv({ ...process.env }));
  assert.equal(cli.status, 0, `候选 Hub 门禁 CLI 应通过：${cli.stderr}`);
  const cliOut = JSON.parse(cli.stdout);
  assert.equal(cliOut.ok, true);
  assert.equal(cliOut.manifestSha256, sha256);
  assert.equal(cliOut.hubEntryCount, summary.hubEntryCount);

  // 导出脚本在已提交干净树上必须确定性（同一份输出/摘要）；此处只验证脚本在临时输出路径重导出一致，绝不改动现有清单
  const tmpOut = join(mkdtempSync(join(tmpdir(), 'life-manifest-reexport-')), 'reexport.json');
  const re = spawnSync(process.execPath, ['--import', LOADER_URL, EXPORT_SCRIPT, '--out', tmpOut], {
    cwd: REPO_ROOT,
    env: cleanEnv({ ...process.env }),
    encoding: 'utf8',
  });
  try {
    assert.equal(re.status, 0, `干净树重导出失败：${re.stderr}`);
    assert.equal(readFileSync(tmpOut, 'utf8'), manifestText.toString('utf8'), '重导出清单必须逐字节一致');
  } finally {
    rmSync(resolve(tmpOut, '..'), { recursive: true, force: true });
  }
});

test('③ 负例：同价异 kind、后表覆盖、漏 1 菜、错价、旧手工别名错价、dist 未同步、清单摘要不符', async () => {
  const envInfo = resolveHubEnv();
  const { manifest } = loadManifestFile(envInfo.manifestPath);
  const parsed = parseHubGuideTables(envInfo.hubRoot);
  const srcMod = await import(`${pathToFileURL(join(envInfo.hubRoot, 'src/services/item-guides.ts')).href}?neg=${Date.now()}`);
  const srcLookup = (name) => srcMod.lookupOfficialGuide(name);
  const baseSummary = validateGuideDataset({ parsed, lookup: srcLookup, manifest });
  assert.equal(baseSummary.oldVerified, 29);

  const cloneParsed = () => ({
    ...parsed,
    ordered: new Map(parsed.ordered),
    tables: parsed.tables.map((t) => ({ ...t, entries: [...t.entries] })),
    overrides: parsed.overrides.map((o) => ({ ...o, previous: o.previous ? { ...o.previous } : o.previous, next: { ...o.next } })),
    manualAliases: parsed.manualAliases.map((m) => ({ ...m })),
  });
  const dish = manifest.allFestivalDishes.find((d) => d.name === '八宝暖心腊八粥');
  assert.ok(dish);

  // 同价异 kind：价格相同但 kind 为 specialty
  {
    const badLookup = (name) => (name === dish.name
      ? { category: 'food', kind: 'specialty', price: dish.suggestedPrice }
      : srcLookup(name));
    assertGateErrorCode(() => validateGuideDataset({ parsed: cloneParsed(), lookup: badLookup, manifest }), 'OLD_DISH_KIND_MISMATCH');
  }
  // 后表覆盖：DISH_GUIDES 条目被移到 SPECIALTY_GUIDES；以及跨表重名记录
  {
    const p = cloneParsed();
    p.ordered.set(dish.name, { ...p.ordered.get(dish.name), table: 'SPECIALTY_GUIDES' });
    assertGateErrorCode(() => validateGuideDataset({ parsed: p, lookup: srcLookup, manifest }), 'TABLE_OVERRIDE');
    const p2 = cloneParsed();
    p2.overrides.push({
      name: dish.name,
      previous: { ...p2.ordered.get(dish.name) },
      next: { ...p2.ordered.get(dish.name), table: 'SPECIALTY_GUIDES' },
    });
    assertGateErrorCode(() => validateGuideDataset({ parsed: p2, lookup: srcLookup, manifest }), 'TABLE_OVERRIDE');
  }
  // 漏 1 菜：删掉一道旧 29 菜
  {
    const p = cloneParsed();
    p.ordered.delete(dish.name);
    const badLookup = (name) => (name === dish.name ? null : srcLookup(name));
    assertGateErrorCode(() => validateGuideDataset({ parsed: p, lookup: badLookup, manifest }), 'MISSING_DISH');
  }
  // 错价：旧菜价格 +1
  {
    const p = cloneParsed();
    p.ordered.set(dish.name, { ...p.ordered.get(dish.name), price: dish.suggestedPrice + 1 });
    const badLookup = (name) => (name === dish.name
      ? { category: 'food', kind: 'dish', price: dish.suggestedPrice + 1 }
      : srcLookup(name));
    assertGateErrorCode(() => validateGuideDataset({ parsed: p, lookup: badLookup, manifest }), 'PRICE_MISMATCH');
  }
  // 旧名手工别名错价 / 同价异 kind
  {
    const aliasLookup = (name) => (name === '清蒸芦花肥鳜鱼'
      ? { category: 'food', kind: 'dish', price: 67 }
      : srcLookup(name));
    assertGateErrorCode(() => validateGuideDataset({ parsed: cloneParsed(), lookup: aliasLookup, manifest }), 'MANUAL_ALIAS_PRICE_MISMATCH');
    const aliasKind = (name) => (name === '清蒸芦花肥鳜鱼'
      ? { category: 'food', kind: 'specialty', price: 68 }
      : srcLookup(name));
    assertGateErrorCode(() => validateGuideDataset({ parsed: cloneParsed(), lookup: aliasKind, manifest }), 'MANUAL_ALIAS_KIND_MISMATCH');
  }
  // dist 未同步：漏条目 / 条目错价 / 条目数不一致
  {
    const distMod = await import(`${pathToFileURL(join(envInfo.hubRoot, 'dist/services/item-guides.js')).href}?negdist=${Date.now()}`);
    const fakeDistMissing = {
      officialGuideEntryCount: () => distMod.officialGuideEntryCount(),
      lookupOfficialGuide: (name) => (name === dish.name ? null : distMod.lookupOfficialGuide(name)),
    };
    assertGateErrorCode(() => verifyHubDistSync({ hubRoot: envInfo.hubRoot, parsed, srcMod, distMod: fakeDistMissing, manifest }), 'HUB_DIST_OUT_OF_SYNC');
    const fakeDistCount = {
      officialGuideEntryCount: () => distMod.officialGuideEntryCount() - 1,
      lookupOfficialGuide: (name) => distMod.lookupOfficialGuide(name),
    };
    assertGateErrorCode(() => verifyHubDistSync({ hubRoot: envInfo.hubRoot, parsed, srcMod, distMod: fakeDistCount, manifest }), 'HUB_DIST_OUT_OF_SYNC');
  }
  // 清单摘要不符：篡改 manifestSha256、篡改内容、加 BOM、非规范格式
  {
    const payload = buildFestivalManifestPayload(FESTIVAL_RECIPES, {
      baselineSha: manifest.baselineSha,
      lifeCommitSha: manifest.lifeCommitSha,
    });
    const text = serializeManifest(payload);
    const originalSha = verifyManifestText(text).sha256;
    const tamperedSha = text.replace(originalSha, '0'.repeat(64));
    assert.throws(() => verifyManifestText(tamperedSha), /清单摘要不符/);
    const obj = JSON.parse(text);
    obj.allFestivalDishes[0].suggestedPrice += 1;
    const tamperedBody = `${JSON.stringify(obj, null, 2)}\n`;
    assert.throws(() => verifyManifestText(tamperedBody), /清单摘要不符/);
    assert.throws(() => verifyManifestText(`\uFEFF${text}`), /BOM/);
    assert.throws(() => verifyManifestText(text.replace(/\n/g, '\r\n')), /非规范格式/);
  }
  // 清单自校验 SHA 正常，但内容与当前源码不一致（清单过期/摘要不符）
  {
    const staleDishes = FESTIVAL_RECIPES.map((r) => (r.name === '冬至赤豆甜粥' ? { ...r, suggestedPrice: r.suggestedPrice + 1 } : r));
    const stalePayload = buildFestivalManifestPayload(staleDishes, {
      baselineSha: manifest.baselineSha,
      lifeCommitSha: manifest.lifeCommitSha,
    });
    const tmpDir = mkdtempSync(join(tmpdir(), 'life-stale-manifest-'));
    const stalePath = join(tmpDir, 'festival-dish-guides.json');
    writeFileSync(stalePath, serializeManifest(stalePayload), 'utf8');
    try {
      await assert.rejects(
        () => verifyCandidateHub({ env: { ...process.env }, manifestPath: stalePath }),
        (e) => e instanceof HubGateError && e.code === 'MANIFEST_STALE_OR_MISMATCH',
      );
    } finally {
      rmSync(tmpDir, { recursive: true, force: true });
    }
  }
});
