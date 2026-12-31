/**
 * 强制候选 Hub 门禁（单 229 W3 / P0-6，验收返修版）。
 *
 * 用法：
 *   HUB_ROOT=<候选 Hub 工作树> EXPECT_HUB_SHA=<40位完整SHA> \
 *   node --import "file:///E:/Coopanion/resources/app/node_modules/tsx/dist/loader.mjs" \
 *     scripts/verify-candidate-hub.mjs
 *
 * 硬约定（任一不满足直接 FAIL，绝不静默跳过）：
 * - 统一 HUB_ROOT（LLFE_DIR 归一到 HUB_ROOT，双设冲突 FAIL）与 EXPECT_HUB_SHA；
 * - 强制候选必须为 post 模式：hubEntryCount=1035、addedVerified=120、toAddPending=0；旧 915 基线只能通过显式 old-preflight 独立预检，绝不允许冒充候选通过；
 * - 缺参 / 目录不存在 / 非 git / 工作树脏 / SHA 不符 / 清单自校验或与源码不符 / Life 缺 main 基线 / Life 脏目录 / 产物缺失或函数行为不一致 一律 FAIL；
 * - 源码指导价表逐条枚举解析（不允许正则漏读表达式条目，无法解析即报错），逐项核实唯一性；
 * - 候选 llfe 只读：绝不写入候选目录。
 */
import { execFileSync, spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, relative, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import {
  DEFAULT_MANIFEST_PATH,
  OLD_29_FESTIVAL_IDS,
  REPO_ROOT,
  buildFestivalManifestPayload,
  loadManifestFile,
} from './export-festival-guides-manifest.mjs';

export const BASE_HUB_GUIDE_COUNT = 915;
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

function gitOutBuffer(cwd, args, code = 'GIT_ERROR') {
  try {
    return execFileSync('git', ['-C', cwd, ...args], {
      maxBuffer: 64 * 1024 * 1024,
      stdio: ['ignore', 'pipe', 'pipe'],
    });
  } catch (e) {
    const detail = String(e?.stderr ?? e?.message ?? e).trim().slice(0, 400);
    fail(code, `git ${args.join(' ')} 失败（cwd=${cwd}）：${detail}`);
  }
}

/**
 * 校验已跟踪但被 assume-unchanged / skip-worktree 标记隐藏的工作目录文件仍与锁定提交内容一致。
 * git status 对这类文件显示为空；此处逐路径以 git hash-object（应用路径过滤，兼容 autocrlf/属性）比对 HEAD blob，
 * 一旦发现隐藏的过期源码（无论配套产物是否也过期）立即拒绝。
 */
function verifyHiddenTrackedFiles(repoRoot, headSha, prefix) {
  const listed = gitOutBuffer(repoRoot, ['ls-files', '-v', '-z'], `${prefix}_GIT_LS_FILES_FAILED`).toString('utf8');
  const hidden = [];
  for (const rec of listed.split('\0')) {
    if (!rec) continue;
    const tag = rec[0];
    const rel = rec.slice(2);
    if (!rel) continue;
    // ls-files -v 标记：S=skip-worktree，小写字母=assume-unchanged（含与 S 叠加时的 s）
    if (tag === 'S' || (tag >= 'a' && tag <= 'z')) hidden.push(rel);
  }
  if (!hidden.length) return;
  const mismatched = [];
  for (const rel of hidden) {
    let expected = '';
    try {
      expected = execFileSync('git', ['-C', repoRoot, 'rev-parse', `${headSha}:${rel}`], {
        encoding: 'utf8',
        stdio: ['ignore', 'pipe', 'pipe'],
      }).trim().toLowerCase();
    } catch (e) {
      fail(`${prefix}_GIT_LS_FILES_FAILED`, `无法读取锁定提交 ${headSha.slice(0, 12)} 中已跟踪文件 ${rel}：${String(e?.stderr ?? e?.message ?? e).trim().slice(0, 200)}`);
    }
    let actual = '';
    try {
      actual = execFileSync('git', ['-C', repoRoot, 'hash-object', `--path=${rel}`, join(repoRoot, rel)], {
        encoding: 'utf8',
        stdio: ['ignore', 'pipe', 'pipe'],
      }).trim().toLowerCase();
    } catch {
      mismatched.push(`${rel}（工作目录缺失或不可读）`);
      continue;
    }
    if (actual !== expected) {
      mismatched.push(`${rel}（工作树 ${actual.slice(0, 12)} vs 锁定 ${expected.slice(0, 12)}）`);
    }
  }
  if (mismatched.length) {
    const who = prefix === 'HUB' ? '候选 Hub' : 'Life';
    fail(
      `${prefix}_HIDDEN_TRACKED_MISMATCH`,
      `${who} 工作树存在被 assume-unchanged/skip-worktree 隐藏、但内容与锁定提交 ${headSha.slice(0, 12)} 不一致的已跟踪文件（共 ${mismatched.length} 个）：${mismatched.slice(0, 6).join('；')}`,
    );
  }
}

export function verifyHubGit({ hubRoot, expectSha }) {
  if (!existsSync(hubRoot)) fail('HUB_MISSING', `候选 Hub 目录不存在：${hubRoot}`);
  if (!existsSync(join(hubRoot, '.git'))) fail('HUB_NOT_GIT', `候选 Hub 不是 git 工作树（缺少 .git）：${hubRoot}`);
  const head = gitOut(hubRoot, ['rev-parse', 'HEAD'], 'HUB_GIT_HEAD_FAILED').toLowerCase();
  if (head !== String(expectSha).toLowerCase()) {
    fail('HUB_SHA_MISMATCH', `候选 Hub HEAD 与 EXPECT_HUB_SHA 不符：实际 ${head}，期望 ${expectSha}`);
  }
  const dirty = gitOut(hubRoot, ['status', '--porcelain', '--untracked-files=all'], 'HUB_GIT_STATUS_FAILED');
  if (dirty) {
    fail('HUB_DIRTY', `候选 Hub 工作树不干净（必须只读且干净）：\n${dirty.slice(0, 600)}`);
  }
  verifyHiddenTrackedFiles(hubRoot, head, 'HUB');
  return head;
}

function verifyLifeRepo(lifeRepoRoot) {
  if (!existsSync(lifeRepoRoot)) fail('LIFE_MISSING', `Life 工作树不存在：${lifeRepoRoot}`);
  if (!existsSync(join(lifeRepoRoot, '.git'))) fail('LIFE_NOT_GIT', `Life 不是 git 工作树（缺少 .git）：${lifeRepoRoot}`);
  const status = gitOut(lifeRepoRoot, ['status', '--porcelain', '--untracked-files=all'], 'LIFE_GIT_STATUS_FAILED');
  if (status) {
    fail('LIFE_DIRTY', `Life 工作树不干净（含未跟踪/未提交改动，禁止用脏树做候选交付）：\n${status.slice(0, 600)}`);
  }
  const head = gitOut(lifeRepoRoot, ['rev-parse', 'HEAD'], 'LIFE_GIT_HEAD_FAILED').toLowerCase();
  verifyHiddenTrackedFiles(lifeRepoRoot, head, 'LIFE');
  gitOut(lifeRepoRoot, ['rev-parse', '--verify', 'refs/heads/main'], 'LIFE_BASELINE_MISSING');
  const baselineSha = gitOut(lifeRepoRoot, ['merge-base', 'HEAD', 'main'], 'LIFE_BASELINE_FAILED').toLowerCase();
  if (!/^[0-9a-f]{40}$/.test(baselineSha)) fail('LIFE_BASELINE_FAILED', `无法解析 Life 基线 main 提交：${baselineSha}`);
  return { lifeHead: head, baselineSha };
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

function skipStringLiteral(src, start) {
  const q = src[start];
  for (let i = start + 1; i < src.length; i += 1) {
    const ch = src[i];
    if (ch === '\\') { i += 1; continue; }
    if (ch === q) return i;
  }
  return -1;
}

function scanBalancedRange(src, start) {
  const pairs = { '(': ')', '[': ']', '{': '}' };
  const closers = new Set(Object.values(pairs));
  const first = src[start];
  if (!pairs[first]) fail('HUB_SOURCE_UNPARSEABLE', `内部扫描起点不是括号：${first}`);
  const stack = [first];
  const innerStart = start + 1;
  for (let i = start + 1; i < src.length; i += 1) {
    const ch = src[i];
    const next = src[i + 1];
    if (ch === '/' && next === '/') {
      while (i < src.length && src[i] !== '\n') i += 1;
      continue;
    }
    if (ch === '/' && next === '*') {
      i += 2;
      while (i < src.length && !(src[i] === '*' && src[i + 1] === '/')) i += 1;
      i += 1;
      continue;
    }
    if (ch === '\'' || ch === '"' || ch === '`') {
      const end = skipStringLiteral(src, i);
      if (end < 0) fail('HUB_SOURCE_UNPARSEABLE', `源码字符串未闭合（位置 ${i}）`);
      i = end;
      continue;
    }
    if (pairs[ch]) { stack.push(ch); continue; }
    if (closers.has(ch)) {
      const open = stack.pop();
      if (pairs[open] !== ch) fail('HUB_SOURCE_UNPARSEABLE', `源码括号不匹配（位置 ${i}）`);
      if (!stack.length) return { inner: src.slice(innerStart, i), end: i };
    }
  }
  fail('HUB_SOURCE_UNPARSEABLE', `源码括号未闭合（起点 ${start}）`);
}

function splitTopLevel(inner) {
  const parts = [];
  let cur = '';
  let depth = 0;
  let quote = '';
  for (let i = 0; i < inner.length; i += 1) {
    const ch = inner[i];
    const next = inner[i + 1];
    if (quote) {
      cur += ch;
      if (ch === '\\') {
        if (i + 1 < inner.length) cur += inner[++i];
        continue;
      }
      if (ch === quote) quote = '';
      continue;
    }
    if (ch === '/' && next === '/') {
      while (i < inner.length && inner[i] !== '\n') i += 1;
      continue;
    }
    if (ch === '/' && next === '*') {
      i += 2;
      while (i < inner.length && !(inner[i] === '*' && inner[i + 1] === '/')) i += 1;
      i += 1;
      continue;
    }
    if (ch === '\'' || ch === '"' || ch === '`') {
      quote = ch;
      cur += ch;
      continue;
    }
    if (ch === '[' || ch === '(' || ch === '{') depth += 1;
    else if (ch === ']' || ch === ')' || ch === '}') depth -= 1;
    if (ch === ',' && depth === 0) {
      if (cur.trim()) parts.push(cur.trim());
      cur = '';
      continue;
    }
    cur += ch;
  }
  if (cur.trim()) parts.push(cur.trim());
  return parts;
}

function unwrapExpr(expr) {
  let s = String(expr ?? '').trim();
  for (;;) {
    let changed = false;
    if (s.startsWith('(') && s.endsWith(')')) {
      try {
        const scan = scanBalancedRange(s, 0);
        if (scan.end === s.length - 1) {
          s = scan.inner.trim();
          changed = true;
          continue;
        }
      } catch { /* fallthrough to as-const */ }
    }
    const asConst = /^(.*?)\s+as\s+const\s*$/s.exec(s);
    if (asConst) {
      s = asConst[1].trim();
      changed = true;
      continue;
    }
    if (!changed) break;
  }
  return s;
}

function parseStringExpr(expr, ctx) {
  const s = unwrapExpr(expr);
  if (s.length < 2) fail('HUB_SOURCE_UNPARSEABLE', `${ctx} 不是有效字符串字面量：${s.slice(0, 80)}`);
  const q = s[0];
  if ((q !== '\'' && q !== '"' && q !== '`') || s[s.length - 1] !== q) {
    fail('HUB_SOURCE_UNPARSEABLE', `${ctx} 不是有效字符串字面量：${s.slice(0, 80)}`);
  }
  const body = s.slice(1, -1);
  let out = '';
  for (let i = 0; i < body.length; i += 1) {
    const ch = body[i];
    if (ch === '\\') {
      const esc = body[++i];
      if (esc === undefined) fail('HUB_SOURCE_UNPARSEABLE', `${ctx} 字符串转义不完整`);
      if (esc === 'n') out += '\n';
      else if (esc === 'r') out += '\r';
      else if (esc === 't') out += '\t';
      else if (esc === 'u') {
        const hex = body.slice(i + 1, i + 5);
        if (!/^[0-9a-fA-F]{4}$/.test(hex)) fail('HUB_SOURCE_UNPARSEABLE', `${ctx} 字符串 Unicode 转义非法`);
        out += String.fromCharCode(parseInt(hex, 16));
        i += 4;
      } else out += esc;
      continue;
    }
    if (ch === q) fail('HUB_SOURCE_UNPARSEABLE', `${ctx} 字符串内部含未转义引号`);
    if (q === '`' && ch === '$' && body[i + 1] === '{') fail('HUB_SOURCE_UNPARSEABLE', `${ctx} 不允许模板插值`);
    out += ch;
  }
  return out;
}

function parseNumberExpr(expr, ctx) {
  const s = unwrapExpr(expr);
  if (!/^\d+$/.test(s)) fail('HUB_SOURCE_UNPARSEABLE', `${ctx} 不是非负整数字面量：${s.slice(0, 80)}`);
  const n = Number(s);
  if (!Number.isSafeInteger(n)) fail('HUB_SOURCE_UNPARSEABLE', `${ctx} 整数越界：${s}`);
  return n;
}

function findTopLevelColon(expr) {
  let depth = 0;
  let quote = '';
  for (let i = 0; i < expr.length; i += 1) {
    const ch = expr[i];
    if (quote) {
      if (ch === '\\') { i += 1; continue; }
      if (ch === quote) quote = '';
      continue;
    }
    if (ch === '\'' || ch === '"' || ch === '`') { quote = ch; continue; }
    if (ch === '(' || ch === '[' || ch === '{') depth += 1;
    else if (ch === ')' || ch === ']' || ch === '}') depth -= 1;
    else if (ch === ':' && depth === 0) return i;
  }
  return -1;
}

function parsePropertyKey(expr, ctx) {
  const s = expr.trim();
  if (/^[A-Za-z_$][\w$]*$/.test(s)) return s;
  return parseStringExpr(s, ctx);
}

function extractArrayBody(src, name) {
  const m = new RegExp(`const\\s+${name}\\b`).exec(src);
  if (!m) return null;
  const typeEnd = src.indexOf('=', m.index + m[0].length);
  if (typeEnd < 0) return null;
  const start = src.indexOf('[', typeEnd);
  if (start < 0) return null;
  const scan = scanBalancedRange(src, start);
  return src.slice(start, scan.end + 1);
}

function parseTableEntries(body, tableName) {
  const trimmed = body.trim();
  if (!trimmed.startsWith('[') || !trimmed.endsWith(']')) {
    fail('HUB_TABLE_UNPARSEABLE', `${tableName} 不是数组字面量`);
  }
  const inner = trimmed.slice(1, -1);
  const segments = splitTopLevel(inner);
  const out = [];
  for (let idx = 0; idx < segments.length; idx += 1) {
    const seg = segments[idx];
    const ctx = `${tableName} 第 ${idx + 1} 项`;
    const elem = unwrapExpr(seg);
    if (!elem.startsWith('[') || !elem.endsWith(']')) {
      fail('HUB_TABLE_UNPARSEABLE', `${ctx} 不是可枚举数组条目（禁止表达式/展开/变量引用）：${seg.slice(0, 100)}`);
    }
    let innerElem;
    try {
      const scan = scanBalancedRange(elem, 0);
      if (scan.end !== elem.length - 1) throw new Error('trailing tokens');
      innerElem = scan.inner;
    } catch {
      fail('HUB_TABLE_UNPARSEABLE', `${ctx} 数组条目括号不匹配：${seg.slice(0, 100)}`);
    }
    const parts = splitTopLevel(innerElem);
    if (parts.length !== 2 && parts.length !== 3) {
      fail('HUB_TABLE_UNPARSEABLE', `${ctx} 条目字段数必须为 2 或 3，实际 ${parts.length}：${seg.slice(0, 100)}`);
    }
    out.push({
      name: parseStringExpr(parts[0], `${ctx} 名称`),
      price: parseNumberExpr(parts[1], `${ctx} 价格`),
      third: parts.length === 3 ? parseStringExpr(parts[2], `${ctx} 品类`) : undefined,
    });
  }
  return out;
}

function findManualSetCalls(src) {
  const parens = [];
  for (let i = 0; i < src.length; i += 1) {
    const ch = src[i];
    const next = src[i + 1];
    if (ch === '/' && next === '/') {
      while (i < src.length && src[i] !== '\n') i += 1;
      continue;
    }
    if (ch === '/' && next === '*') {
      i += 2;
      while (i < src.length && !(src[i] === '*' && src[i + 1] === '/')) i += 1;
      i += 1;
      continue;
    }
    if (ch === '\'' || ch === '"' || ch === '`') {
      const end = skipStringLiteral(src, i);
      if (end < 0) fail('HUB_SOURCE_UNPARSEABLE', `候选 Hub 源码字符串未闭合（位置 ${i}）`);
      i = end;
      continue;
    }
    const m = /^OFFICIAL_GUIDE_MAP\s*\.\s*set\s*\(/.exec(src.slice(i));
    if (m) {
      parens.push(i + m[0].length - 1);
      i += m[0].length - 1;
    }
  }
  const allowedLoopParens = new Set();
  const loopLoadRe = /for\s*\(\s*const\s+\[\s*name(?:\s*,\s*price(?:\s*,\s*category)?)?\s*\]\s+of\s+(?:RAW_GUIDES|RAW_ALIASES|WORKSHOP_GUIDES|DISH_GUIDES|SPECIALTY_GUIDES|NORDIC_SPECIALTY_GUIDES|JOB_OUTPUT_GUIDES|ARTS_OUTPUT_GUIDES)\s*\)\s*OFFICIAL_GUIDE_MAP\s*\.\s*set\s*\(/g;
  let loopMatch;
  while ((loopMatch = loopLoadRe.exec(src))) {
    allowedLoopParens.add(loopMatch.index + loopMatch[0].length - 1);
  }
  const out = [];
  for (let idx = 0; idx < parens.length; idx += 1) {
    const parenIdx = parens[idx];
    const { inner } = scanBalancedRange(src, parenIdx);
    const ctx = `OFFICIAL_GUIDE_MAP.set 第 ${idx + 1} 处`;
    const args = splitTopLevel(inner);
    // 仅放过已核验的 8 张表 for-of 装载语句；其余非字面量手工覆盖（如 const aliasName 后 set(aliasName,...)）必须报错。
    const firstRaw = args[0] ?? '';
    if (!/^['"`]/.test(unwrapExpr(firstRaw))) {
      if (allowedLoopParens.has(parenIdx)) continue;
      fail('HUB_MANUAL_ALIAS_UNPARSEABLE', `${ctx} 首参不是字面量且不属于 8 张表标准装载循环，无法核验：${firstRaw.slice(0, 80)}`);
    }
    if (args.length !== 2) fail('HUB_MANUAL_ALIAS_UNPARSEABLE', `${ctx} 参数数量不是 2`);
    const name = parseStringExpr(args[0], `${ctx} 名称`);
    const obj = unwrapExpr(args[1]);
    if (!obj.startsWith('{') || !obj.endsWith('}')) fail('HUB_MANUAL_ALIAS_UNPARSEABLE', `${ctx} 第二参数不是对象字面量`);
    const fields = splitTopLevel(obj.slice(1, -1));
    const props = new Map();
    for (const field of fields) {
      const colon = findTopLevelColon(field);
      if (colon < 0) fail('HUB_MANUAL_ALIAS_UNPARSEABLE', `${ctx} 对象字段无法解析：${field.slice(0, 80)}`);
      const key = parsePropertyKey(field.slice(0, colon), ctx);
      if (props.has(key)) fail('HUB_MANUAL_ALIAS_UNPARSEABLE', `${ctx} 对象字段重复：${key}`);
      props.set(key, field.slice(colon + 1).trim());
    }
    const keys = [...props.keys()].sort();
    if (keys.length !== 3 || keys[0] !== 'category' || keys[1] !== 'kind' || keys[2] !== 'price') {
      fail('HUB_MANUAL_ALIAS_UNPARSEABLE', `${ctx} 必须且只能包含 price/category/kind，实际 ${keys.join(',')}`);
    }
    out.push({
      name,
      price: parseNumberExpr(props.get('price'), `${ctx} price`),
      category: parseStringExpr(props.get('category'), `${ctx} category`),
      kind: parseStringExpr(props.get('kind'), `${ctx} kind`),
      table: 'MANUAL_ALIAS',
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

  const manualCalls = findManualSetCalls(mainSrc);
  if (!manualCalls.length) fail('HUB_MANUAL_ALIAS_MISSING', '候选 Hub 未解析到手工旧名别名（清蒸芦花肥鳜鱼 68）');

  for (const def of TABLE_DEFS) {
    const body = extractArrayBody(byFile.get(def.file), def.name);
    if (!body) fail('HUB_TABLE_MISSING', `候选 Hub 未找到指导价表：${def.name}`);
    const rawEntries = parseTableEntries(body, def.name);
    if (!rawEntries.length) fail('HUB_TABLE_EMPTY', `候选 Hub 指导价表为空或格式不可解析：${def.name}`);
    const entries = rawEntries.map((e) => {
      const category = def.thirdFieldCategory ? (e.third ?? '') : def.defaultCategory;
      if (!category) fail('HUB_TABLE_BAD_CATEGORY', `候选 Hub 表 ${def.name} 条目「${e.name}」缺少 category`);
      return { name: e.name, price: e.price, category, kind: def.kind, table: def.name };
    });
    for (const entry of entries) insertEntry(entry);
    tables.push({ name: def.name, kind: def.kind, count: entries.length, entries });
    if (def.name === 'DISH_GUIDES') {
      for (const entry of manualCalls) {
        manualAliases.push(entry);
        insertEntry(entry);
      }
    }
  }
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

/**
 * 纯校验核心：对给定解析后的 8 表 + lookup 函数 + 清单做全量校验。
 * mode='post'（默认，强制候选）必须 1035 条且新增 120 道全部可查；
 * mode='old-preflight' 仅作为旧 915 表的显式独立预检，绝不作为候选门禁通过。
 */
export function validateGuideDataset({ parsed, lookup, manifest, label = '候选 Hub', mode = 'post' }) {
  if (!parsed || !parsed.ordered || !Array.isArray(parsed.tables)) fail('BAD_PARSED', '缺少解析后的 Hub 指导价表');
  if (typeof lookup !== 'function') fail('BAD_LOOKUP', '缺少 lookup 函数');
  if (!isPlainObject(manifest) || !Array.isArray(manifest.allFestivalDishes) || !Array.isArray(manifest.toAddToDishGuides)) {
    fail('MANIFEST_INVALID', '清单缺少 allFestivalDishes / toAddToDishGuides');
  }
  if (mode !== 'post' && mode !== 'old-preflight') fail('BAD_MODE', `未知指导价校验模式：${mode}`);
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

  const allNames = parsed.ordered;
  const rawLookup = (name) => {
    try { return lookup(name); } catch (e) { fail('HUB_LOOKUP_THROWN', `${label} lookupOfficialGuide('${name}') 抛错：${e?.message ?? e}`); }
  };

  if (mode === 'old-preflight') {
    const count = parsed.ordered.size;
    if (count !== BASE_HUB_GUIDE_COUNT) {
      fail('PREFLIGHT_COUNT_MISMATCH', `${label} 旧表预检要求恰好 ${BASE_HUB_GUIDE_COUNT} 条，实际 ${count}`);
    }
    for (const dish of newDishes) {
      if (allNames.has(dish.name) || rawLookup(dish.name) !== null) fail('PREFLIGHT_NEW_DISH_PRESENT', `${label} 旧表预检发现已含新增菜「${dish.name}」`);
      for (const alias of dish.aliases ?? []) {
        if (allNames.has(alias) || rawLookup(alias) !== null) fail('PREFLIGHT_ALIAS_COLLISION', `${label} 旧表预检发现新增别名冲突：${dish.id}/${alias}`);
      }
    }
    return {
      mode: 'old-preflight',
      preflightOnly: true,
      hubEntryCount: count,
      tableEntrySum: parsed.tableEntrySum ?? null,
      oldVerified: oldDishes.length,
      addedCount,
      addedVerified: 0,
      toAddPending: addedCount,
      manualAliasPrice: manualOrdered.price,
    };
  }

  // 强制候选 post 模式：必须是 915 + 120 = 1035，且新增 120 道全部真实存在
  const count = parsed.ordered.size;
  if (count !== BASE_HUB_GUIDE_COUNT + addedCount) {
    if (count === BASE_HUB_GUIDE_COUNT) {
      fail('MODE_NOT_POST', `${label} 仍是旧 ${BASE_HUB_GUIDE_COUNT} 条基线指导价表，未追加新增 ${addedCount} 道；强制候选门禁要求 post 模式共 ${BASE_HUB_GUIDE_COUNT + addedCount} 条且 addedVerified=${addedCount}`);
    }
    fail('COUNT_MISMATCH', `${label} 指导价条目总数 ${count} 不是强制候选 post 模式要求的 ${BASE_HUB_GUIDE_COUNT + addedCount}`);
  }
  for (const dish of newDishes) {
    const expected = { category: 'food', kind: 'dish', price: dish.suggestedPrice };
    const entry = parsed.ordered.get(dish.name);
    if (!entry) fail('NEW_DISH_MISSING_DISH', `${label} DISH_GUIDES 漏掉新增节庆菜「${dish.name}」`);
    if (entry.table !== 'DISH_GUIDES') fail('TABLE_OVERRIDE', `${label} 新增节庆菜「${dish.name}」被表 ${entry.table} 覆盖`);
    if (entry.price !== dish.suggestedPrice) fail('NEW_DISH_PRICE_MISMATCH', `${label} 新增节庆菜「${dish.name}」价格不符：表值 ${entry.price}，期望 ${dish.suggestedPrice}`);
    if (entry.category !== 'food' || entry.kind !== 'dish') fail('NEW_DISH_KIND_MISMATCH', `${label} 新增节庆菜「${dish.name}」应为 food/dish，实际 ${entry.category}/${entry.kind}`);
    checkLookupEntry(lookup, dish.name, expected, label, 'NEW_DISH');
    for (const alias of dish.aliases ?? []) {
      if (allNames.has(alias) || rawLookup(alias) !== null) {
        fail('COLLISION_ALIAS', `${label} 新增别名与既有指导价重名：${dish.id} 的别名「${alias}」`);
      }
    }
  }
  return {
    mode: 'post',
    preflightOnly: false,
    hubEntryCount: count,
    tableEntrySum: parsed.tableEntrySum ?? null,
    oldVerified: oldDishes.length,
    addedCount,
    addedVerified: addedCount,
    toAddPending: 0,
    manualAliasPrice: manualOrdered.price,
  };
}

function listFilesRecursive(dir, out = []) {
  for (const ent of readdirSync(dir, { withFileTypes: true })) {
    const full = join(dir, ent.name);
    if (ent.isDirectory()) listFilesRecursive(full, out);
    else if (ent.isFile()) out.push(full);
  }
  return out;
}

/** 校验候选 Hub 的 dist/ 是同一工作树完整重建产物：src/**\/*.ts 必须有对应非空 dist/**\/*.js。 */
export function verifyHubBuildCompleteness(hubRoot) {
  const srcRoot = join(hubRoot, 'src');
  const distRoot = join(hubRoot, 'dist');
  if (!existsSync(srcRoot)) fail('HUB_SOURCE_MISSING', `候选 Hub 缺少 src 目录：${srcRoot}`);
  if (!existsSync(distRoot) || !statSync(distRoot).isDirectory()) fail('HUB_DIST_MISSING', `候选 Hub 缺少 dist 构建产物目录：${distRoot}`);
  const srcFiles = listFilesRecursive(srcRoot)
    .map((f) => relative(srcRoot, f).replace(/\\/g, '/'))
    .filter((f) => f.endsWith('.ts') && !f.endsWith('.d.ts'))
    .sort();
  if (!srcFiles.length) fail('HUB_SOURCE_MISSING', '候选 Hub src 下没有任何 TypeScript 源文件');
  const missing = [];
  const empty = [];
  for (const rel of srcFiles) {
    const outRel = rel.replace(/\.ts$/, '.js');
    const outPath = join(distRoot, outRel);
    if (!existsSync(outPath)) missing.push(`dist/${outRel}`);
    else if (statSync(outPath).size <= 0) empty.push(`dist/${outRel}`);
  }
  if (missing.length || empty.length) {
    const parts = [];
    if (missing.length) parts.push(`缺失 ${missing.slice(0, 8).join('、')}${missing.length > 8 ? ` 等共 ${missing.length} 个` : ''}`);
    if (empty.length) parts.push(`空文件 ${empty.slice(0, 5).join('、')}${empty.length > 5 ? ` 等共 ${empty.length} 个` : ''}`);
    fail('HUB_DIST_INCOMPLETE', `候选 Hub dist 未按同一 SHA 完整重建：${parts.join('；')}`);
  }
  const requiredEntry = ['dist/app.js', 'dist/index.js', 'dist/services/item-guides.js', 'dist/services/item-guides-extra.js'];
  const missingRequired = requiredEntry.filter((rel) => !existsSync(join(hubRoot, rel)));
  if (missingRequired.length) fail('HUB_DIST_INCOMPLETE', `候选 Hub dist 缺少关键产物：${missingRequired.join('、')}`);
  return { distFilesVerified: srcFiles.length, requiredEntryCount: requiredEntry.length };
}

function findHubTypeScriptInstall(hubRoot) {
  const checked = new Set();
  const tryNodeModules = (nmDir) => {
    const abs = resolve(nmDir);
    const key = abs.toLowerCase();
    if (checked.has(key)) return null;
    checked.add(key);
    const tscPath = join(abs, 'typescript', 'bin', 'tsc');
    return existsSync(tscPath) ? { nodeModules: abs, tscPath } : null;
  };
  const envNm = [process.env.HUB_NODE_MODULES, process.env.LLFE_NODE_MODULES].filter(Boolean);
  for (const nm of envNm) {
    const hit = tryNodeModules(resolve(String(nm), nm.endsWith('node_modules') ? '' : 'node_modules'));
    if (hit) return hit;
  }
  const roots = [resolve(hubRoot), process.cwd()];
  for (const root of roots) {
    let dir = root;
    for (let depth = 0; depth < 12; depth += 1) {
      const hit = tryNodeModules(join(dir, 'node_modules'));
      if (hit) return hit;
      const parent = dirname(dir);
      if (parent === dir) break;
      dir = parent;
    }
  }
  // 隔离故障夹具常复制为原候选/重建目录的同级目录：检查同级以复用同一锁文件安装的 TypeScript
  const siblingBases = new Set([dirname(resolve(hubRoot)), process.cwd()]);
  for (const base of siblingBases) {
    let ents = [];
    try { ents = readdirSync(base, { withFileTypes: true }); } catch { continue; }
    for (const ent of ents) {
      if (!ent.isDirectory() || ent.name === 'node_modules') continue;
      const hit = tryNodeModules(join(base, ent.name, 'node_modules'));
      if (hit) return hit;
    }
  }
  fail('HUB_TYPESCRIPT_MISSING', `无法定位 TypeScript 编译器用于同 SHA 隔离重建（已检查 hubRoot/上级/同级目录与 cwd 的 node_modules）`);
}

/** 从锁定提交重新提取跟踪文件到隔离目录并用 tsc 完整重建，再逐文件比对候选 Hub 的 dist 文件集与内容。 */
export function rebuildAndCompareHubDist(hubRoot, headSha) {
  const ts = findHubTypeScriptInstall(hubRoot);
  const workDir = mkdtempSync(join(tmpdir(), 'life-hub-rebuild-'));
  try {
    // 直接从锁定 SHA 的 Git 对象导出源码树，绝不读取工作目录（防 assume-unchanged/skip-worktree 隐藏已跟踪改动）。
    let extractedFromObjects = false;
    try {
      const archiveBuf = execFileSync('git', ['-C', hubRoot, 'archive', '--format=tar', headSha], {
        maxBuffer: 128 * 1024 * 1024,
        stdio: ['ignore', 'pipe', 'pipe'],
      });
      const tar = spawnSync('tar', ['-xf', '-', '-C', workDir], {
        input: archiveBuf,
        maxBuffer: 16 * 1024 * 1024,
      });
      if (tar.status === 0 && existsSync(join(workDir, 'tsconfig.json'))) extractedFromObjects = true;
    } catch { /* fallback to git cat-file per blob below */ }
    if (!extractedFromObjects) {
      const tracked = gitOut(hubRoot, ['ls-tree', '-r', '--name-only', headSha], 'HUB_GIT_LS_TREE_FAILED')
        .split(/\r?\n/)
        .map((s) => s.trim())
        .filter(Boolean);
      if (!tracked.length) fail('HUB_SOURCE_MISSING', `锁定提交 ${headSha} 无跟踪文件，无法隔离重建`);
      for (const rel of tracked) {
        let blob;
        try {
          blob = execFileSync('git', ['-C', hubRoot, 'cat-file', 'blob', `${headSha}:${rel}`], {
            maxBuffer: 64 * 1024 * 1024,
            stdio: ['ignore', 'pipe', 'pipe'],
          });
        } catch (e) {
          fail('HUB_SOURCE_MISSING', `锁定提交 ${headSha} 缺少对象：${rel}（${String(e?.stderr ?? e?.message ?? e).slice(0, 200)}）`);
        }
        const dstPath = join(workDir, rel);
        mkdirSync(dirname(dstPath), { recursive: true });
        writeFileSync(dstPath, blob);
      }
    }
    if (!existsSync(join(workDir, 'tsconfig.json'))) fail('HUB_SOURCE_MISSING', `锁定提交 ${headSha} 缺少 tsconfig.json`);
    const nmLink = join(workDir, 'node_modules');
    try {
      symlinkSync(ts.nodeModules, nmLink, process.platform === 'win32' ? 'junction' : 'dir');
    } catch (e) {
      fail('HUB_REBUILD_FAILED', `隔离重建创建依赖链接失败：${e?.message ?? e}`);
    }
    try {
      execFileSync(process.execPath, [ts.tscPath, '-p', join(workDir, 'tsconfig.json')], {
        cwd: workDir,
        encoding: 'utf8',
        stdio: ['ignore', 'pipe', 'pipe'],
        maxBuffer: 16 * 1024 * 1024,
      });
    } catch (e) {
      const detail = String(e?.stderr ?? e?.stdout ?? e?.message ?? e).trim().slice(0, 600);
      fail('HUB_REBUILD_FAILED', `锁定提交 ${headSha.slice(0, 12)} 隔离 tsc 重建失败：${detail}`);
    }
    const builtDist = join(workDir, 'dist');
    if (!existsSync(builtDist)) fail('HUB_REBUILD_FAILED', '隔离重建未生成 dist 目录');
    const actualDist = join(hubRoot, 'dist');
    if (!existsSync(actualDist)) fail('HUB_DIST_MISSING', `候选 Hub 缺少 dist 目录：${actualDist}`);
    const relFiles = (root) => listFilesRecursive(root)
      .map((f) => relative(root, f).replace(/\\/g, '/'))
      .sort();
    const builtFiles = relFiles(builtDist);
    const actualFiles = relFiles(actualDist);
    const builtSet = new Set(builtFiles);
    const actualSet = new Set(actualFiles);
    const missing = builtFiles.filter((f) => !actualSet.has(f));
    const extra = actualFiles.filter((f) => !builtSet.has(f));
    if (missing.length || extra.length) {
      const parts = [];
      if (missing.length) parts.push(`缺少 ${missing.slice(0, 6).join('、')}${missing.length > 6 ? ` 等共 ${missing.length} 个` : ''}`);
      if (extra.length) parts.push(`多出 ${extra.slice(0, 6).join('、')}${extra.length > 6 ? ` 等共 ${extra.length} 个` : ''}`);
      fail('HUB_DIST_FILE_SET_MISMATCH', `候选 Hub dist 文件集与同 SHA ${headSha.slice(0, 12)} 隔离重建不一致：${parts.join('；')}`);
    }
    const mismatched = [];
    const shortHash = (buf) => createHash('sha256').update(buf).digest('hex').slice(0, 12);
    for (const rel of builtFiles) {
      const actualBuf = readFileSync(join(actualDist, rel));
      const builtBuf = readFileSync(join(builtDist, rel));
      if (!actualBuf.equals(builtBuf)) {
        mismatched.push(`${rel}（实际 ${shortHash(actualBuf)} vs 重建 ${shortHash(builtBuf)}）`);
      }
    }
    if (mismatched.length) {
      fail('HUB_DIST_CONTENT_MISMATCH', `候选 Hub dist 产物与同 SHA ${headSha.slice(0, 12)} 隔离重建内容不一致（共 ${mismatched.length} 个）：${mismatched.slice(0, 6).join('；')}`);
    }
    return { rebuiltFiles: builtFiles.length, rebuiltSha: headSha };
  } finally {
    rmSync(workDir, { recursive: true, force: true });
  }
}

async function importGuideModule(filePath, label, missingCode) {
  if (!existsSync(filePath)) fail(missingCode, `${label} 不存在：${filePath}`);
  let mod;
  try {
    mod = await import(`${pathToFileURL(filePath).href}?hubgate=${Date.now()}_${Math.random().toString(36).slice(2)}`);
  } catch (e) {
    fail(`${label}_IMPORT_ERROR`, `加载 ${label} 失败：${e?.message ?? e}`);
  }
  for (const fn of ['lookupOfficialGuide', 'lookupOfficialGuidePrice', 'officialGuideStockCap', 'officialGuideEntryCount']) {
    if (typeof mod[fn] !== 'function') fail(`${label}_BAD_MODULE`, `${label} 缺少 ${fn} 导出：${filePath}`);
  }
  return mod;
}

function canonicalLookupValue(v) {
  if (v === null || v === undefined) return null;
  if (!isPlainObject(v)) return v;
  return { category: v.category, kind: v.kind, price: v.price };
}

function callGuideFn(fn, argsList, code, detail) {
  try {
    return fn(...argsList);
  } catch (e) {
    fail(code, `${detail} 抛错：${e?.message ?? e}`);
  }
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
  checkNames.add(MANUAL_LEGACY_ALIAS.name);
  checkNames.add('__nonexistent_guide_probe__');
  const capCategories = [undefined, 'produce', 'food', 'craft'];

  for (const name of checkNames) {
    const expected = parsed.ordered.get(name);
    const expectedEntry = expected ? { category: expected.category, kind: expected.kind, price: expected.price } : null;
    const srcGot = callGuideFn(srcMod.lookupOfficialGuide, [name], 'HUB_SOURCE_LOOKUP_ERROR', `src lookup('${name}')`);
    const assertStrictGuideValue = (value, label, codePrefix) => {
      if (expectedEntry) {
        if (!isPlainObject(value)) fail(`${codePrefix}_MISSING_DISH`, `${label} lookup('${name}') 返回值不是对象：${JSON.stringify(value)}`);
        const keys = Object.keys(value).sort();
        if (keys.length !== 3 || keys[0] !== 'category' || keys[1] !== 'kind' || keys[2] !== 'price') {
          fail(`${codePrefix}_BAD_SHAPE`, `${label} lookup('${name}') 必须且只能是三字段 {category,kind,price}，实际键：${keys.join(',')}`);
        }
        if (value.category !== expectedEntry.category) {
          fail(`${codePrefix}_CATEGORY_MISMATCH`, `${label} lookup('${name}') category=${value.category}，期望 ${expectedEntry.category}`);
        }
        if (value.kind !== expectedEntry.kind) {
          fail(`${codePrefix}_KIND_MISMATCH`, `${label} lookup('${name}') kind=${value.kind}，期望 ${expectedEntry.kind}`);
        }
        if (value.price !== expectedEntry.price) {
          fail(`${codePrefix}_PRICE_MISMATCH`, `${label} lookup('${name}') price=${value.price}，期望 ${expectedEntry.price}`);
        }
      } else if (value !== null && value !== undefined) {
        fail(`${codePrefix}_UNEXPECTED_ENTRY`, `${label} lookup('${name}') 对未列名返回非空：${JSON.stringify(value)}`);
      }
    };
    assertStrictGuideValue(srcGot, '候选 Hub src', 'HUB_SOURCE');
    const distGot = callGuideFn(distMod.lookupOfficialGuide, [name], 'HUB_DIST_LOOKUP_ERROR', `dist lookup('${name}')`);
    assertStrictGuideValue(distGot, 'dist/services/item-guides.js', 'HUB_DIST');

    // lookupOfficialGuidePrice（street-ads 等实际使用）：已知物取指导价，未知物回退 1
    const expectedPrice = expectedEntry ? expectedEntry.price : 1;
    const srcPrice = callGuideFn(srcMod.lookupOfficialGuidePrice, [name], 'HUB_SOURCE_PRICE_ERROR', `src lookupOfficialGuidePrice('${name}')`);
    if (srcPrice !== expectedPrice) {
      fail('HUB_SOURCE_PRICE_MISMATCH', `候选 Hub src lookupOfficialGuidePrice('${name}')=${srcPrice}，期望 ${expectedPrice}`);
    }
    const distPrice = callGuideFn(distMod.lookupOfficialGuidePrice, [name], 'HUB_DIST_PRICE_ERROR', `dist lookupOfficialGuidePrice('${name}')`);
    if (distPrice !== srcPrice) {
      fail('HUB_DIST_PRICE_OUT_OF_SYNC', `dist/services/item-guides.js lookupOfficialGuidePrice('${name}')=${distPrice} 与源码 ${srcPrice} 不一致`);
    }

    // officialGuideStockCap（market 风控实际使用）：raw=99，其余及未知=50，produce 兜底=99
    for (const category of capCategories) {
      const callArgs = category === undefined ? [name] : [name, category];
      const expectedCap = expectedEntry ? (expectedEntry.kind === 'raw' ? 99 : 50) : (category === 'produce' ? 99 : 50);
      const srcCap = callGuideFn(srcMod.officialGuideStockCap, callArgs, 'HUB_SOURCE_STOCKCAP_ERROR', `src officialGuideStockCap('${name}', ${String(category)})`);
      if (srcCap !== expectedCap) {
        fail('HUB_SOURCE_STOCKCAP_MISMATCH', `候选 Hub src officialGuideStockCap('${name}', ${String(category)})=${srcCap}，期望 ${expectedCap}`);
      }
      const distCap = callGuideFn(distMod.officialGuideStockCap, callArgs, 'HUB_DIST_STOCKCAP_ERROR', `dist officialGuideStockCap('${name}', ${String(category)})`);
      if (distCap !== srcCap) {
        fail('HUB_DIST_STOCKCAP_OUT_OF_SYNC', `dist/services/item-guides.js officialGuideStockCap('${name}', ${String(category)})=${distCap} 与源码 ${srcCap} 不一致`);
      }
    }
  }
  return { srcCount, distCount, priceCapVerified: true };
}

export async function verifyCandidateHub(options = {}) {
  const envInfo = resolveHubEnv(options.env ?? process.env);
  const manifestPath = resolve(options.manifestPath || envInfo.manifestPath);
  const lifeRepoRoot = resolve(options.lifeRepoRoot || REPO_ROOT);
  const hubSha = verifyHubGit(envInfo);
  const { lifeHead, baselineSha } = verifyLifeRepo(lifeRepoRoot);
  const { manifest, payload, sha256 } = loadManifestFile(manifestPath);

  if (manifest.lifeCommitSha !== lifeHead) {
    fail('MANIFEST_LIFE_SHA_MISMATCH', `清单 lifeCommitSha ${manifest.lifeCommitSha} 与当前 Life HEAD ${lifeHead} 不一致（请从干净已提交树重新导出）`);
  }
  if (manifest.baselineSha !== baselineSha) {
    fail('MANIFEST_BASELINE_MISMATCH', `清单 baselineSha ${manifest.baselineSha} 与当前基线 main 合并点 ${baselineSha} 不一致`);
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

  const buildCheck = verifyHubBuildCompleteness(envInfo.hubRoot);
  const parsed = parseHubGuideTables(envInfo.hubRoot);
  if (parsed.overrides.length > 0) {
    const sample = parsed.overrides.slice(0, 3).map((o) => `${o.name}（${o.previous?.table}→${o.next?.table}）`).join('；');
    fail('TABLE_OVERRIDE', `候选 Hub 存在跨表覆盖（共 ${parsed.overrides.length} 条）：${sample}`);
  }

  const srcMod = await importGuideModule(join(envInfo.hubRoot, 'src/services/item-guides.ts'), 'HUB_SRC', 'HUB_SOURCE_MISSING');
  const distMod = await importGuideModule(join(envInfo.hubRoot, 'dist/services/item-guides.js'), 'HUB_DIST', 'HUB_DIST_MISSING');
  const distSync = verifyHubDistSync({ hubRoot: envInfo.hubRoot, parsed, srcMod, distMod, manifest });
  const validated = validateGuideDataset({ parsed, lookup: srcMod.lookupOfficialGuide, manifest, label: '候选 Hub', mode: 'post' });
  const rebuildCheck = rebuildAndCompareHubDist(envInfo.hubRoot, hubSha);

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
    ...buildCheck,
    ...rebuildCheck,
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
