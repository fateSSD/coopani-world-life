/**
 * 「扩展更新了」要怎么说出口（2026-12-22）。
 *
 * ## 两层
 *
 * 1. **更新后离线播报**：本机刚升级过（或老用户第一次装上带这个功能的版本），
 *    就从随包的 `CHANGELOG.md` 里读出最近几版的重点，让桌宠下次聊天时顺嘴提一句。
 * 2. **云端轻量预告**：`VersionCheck` 查到线上有新版，同理提醒一句，不催。
 *
 * ## 三条硬规矩
 *
 * 1. **真投递才落盘。** 草稿入队时什么都不写；只有宿主在真实对话里调 `render()`
 *    并通过开关/睡眠/冷却复核，才把「已经说过这版了」写进磁盘。
 *    否则没 Key、睡着、关机的那一次会把这条更新白白吞掉。
 * 2. **全新首装和降级都安静。** 新装机的人没有「更新」可说；降级回滚也没什么好播报的。
 * 3. **几个扩展别抢话。** 桌宠的注意力有限，生活扩展和旅行扩展同时更新时，
 *    靠共享的 `version-notice-cooldown.json` 错开十分钟。
 */

import { closeSync, fstatSync, openSync, readFileSync, readSync, renameSync, mkdirSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { compareVersion, type VersionState } from './version-check.ts';

export interface UpdateNoticeState {
  lastAnnouncedVersion: string;
  announcedAt: string;
  notifiedLatest: string;
  notifiedAt: string;
}

export interface ChangelogSection {
  version: string;
  /** 标题里版本号和日期之后的那句摘要；没有就是空串。 */
  headingNote: string;
  items: string[];
}

export interface UpdateNoticeDraft {
  kind: 'installed' | 'available';
  targetVersion: string;
  senderKey: string;
  text: string;
}

const EMPTY_STATE: UpdateNoticeState = { lastAnnouncedVersion: '', announcedAt: '', notifiedLatest: '', notifiedAt: '' };
/** 别的扩展刚说过更新之后，自己这么多毫秒内先不插话。 */
export const PEER_COOLDOWN_MS = 10 * 60_000;
/** 播报正文的上限：离线 ≤600 字，云端预告 ≤450 字。 */
const INSTALLED_MAX_CHARS = 600;
const AVAILABLE_MAX_CHARS = 450;
const MAX_MERGED_VERSIONS = 3;

/** 同时认 `## [3.8.0] - 2026-12-22` 和 `## 2.1.20 — 2026-12-06（摘要）` 两种写法。 */
const HEADING_RE = /^##\s+\[?v?(\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?)\]?(?:\s*[-—–]\s*[^\n（(]*)?(.*)$/;
/** 纯开发校验用的条目：对听的人没有意义。 */
const SKIP_ITEM_RE = /^(兼容|校验|ENV_PROMPT|describe\.json|全量|测试)/;

/**
 * 只读文件开头的一段。`CHANGELOG.md` 有几百 KB，而最近几版永远在最前面。
 * 截断处落到最后一个换行之前 —— 切在半个汉字上会读出乱码。
 */
export function readHeadUtf8(filePath: string, maxBytes = 65_536): string {
  let text: string;
  let truncated = false;
  const fd = openSync(filePath, 'r');
  try {
    if (fstatSync(fd).size <= maxBytes) text = readFileSync(filePath, 'utf8');
    else {
      const buf = Buffer.alloc(maxBytes);
      text = buf.toString('utf8', 0, readSync(fd, buf, 0, maxBytes, 0));
      truncated = true;
    }
  } finally {
    closeSync(fd);
  }
  const cut = truncated ? text.lastIndexOf('\n') : -1;
  return cut > 0 ? text.slice(0, cut + 1) : text;
}

/** 去掉 Markdown 噪音，只留一句人能听懂的重点；是工程尾注就返回空串。 */
function cleanItem(raw: string): string {
  const text = raw.replace(/^\s*-\s+/, '').replace(/\*\*|`/g, '').trim().replace(/[。；;]+$/, '');
  if (SKIP_ITEM_RE.test(text)) return '';
  if (Array.from(text).length <= 90) return text;
  const colon = text.search(/[：:]/);
  return colon > 8 ? text.slice(0, colon) : `${Array.from(text).slice(0, 89).join('')}…`;
}

export function parseChangelog(markdown: string): ChangelogSection[] {
  const out: ChangelogSection[] = [];
  let cur: ChangelogSection | null = null;
  let skip = false;
  /* 按 CRLF 或 LF 都能切行：仓库里的 CHANGELOG.md 在 Windows 上是 \r\n，行尾的 \r 会让标题正则匹配不上。 */
  for (const line of markdown.split(/\r?\n/)) {
    const m = HEADING_RE.exec(line);
    if (m) {
      cur = { version: m[1]!, headingNote: m[2]!.trim(), items: [] };
      out.push(cur);
      skip = false;
    } else if (/^##\s/.test(line)) {
      cur = null; /* `## [Unreleased]` 这类非版本标题下面的内容不播报 */
    } else if (/^###\s/.test(line)) {
      skip = line.trimStart().startsWith('### 兼容与预算');
    } else if (cur && !skip && line.startsWith('- ')) {
      const item = cleanItem(line);
      if (item && cur.items.length < 4) cur.items.push(item);
    }
  }
  return out;
}

/** 头尾必须完整，放不下的只从列表里砍（新版本优先保留）。 */
function fitLines(head: string, lines: string[], tail: string, max: number): string {
  const size = (t: string) => Array.from(t).length;
  let room = max - size(head) - size(tail);
  const kept: string[] = [];
  for (const line of lines) {
    if (size(line) <= room) {
      kept.push(line);
      room -= size(line) + 1;
      continue;
    }
    if (!kept.length && room > 1) kept.push(`${Array.from(line).slice(0, room - 1).join('')}…`);
    break;
  }
  return head + kept.join('\n') + tail;
}

function writeAtomic(file: string, text: string): void {
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(`${file}.tmp`, text, 'utf8');
  renameSync(`${file}.tmp`, file);
}

const str = (v: unknown): string => (typeof v === 'string' ? v : '');

export class UpdateNotice {
  private readonly file: string;
  private readonly cooldownFile: string;
  private readonly pkg: string;
  private readonly displayName: string;
  private readonly current: string;
  private readonly changelogPath: string;

  constructor(opts: { dataDir: string; pkg: string; displayName: string; current: string; changelogPath: string }) {
    this.pkg = opts.pkg;
    this.displayName = opts.displayName;
    this.current = String(opts.current || 'unknown');
    this.changelogPath = opts.changelogPath;
    this.file = join(opts.dataDir, `version-notice-${opts.pkg.replace(/[^A-Za-z0-9._-]/g, '_')}.json`);
    this.cooldownFile = join(opts.dataDir, 'version-notice-cooldown.json');
  }

  /**
   * 「本机刚更新过」的草稿。返回 null 表示这次没什么好说的。
   * 只有全新首装和降级两种情况会静默写盘；其余一律等真投递再落盘。
   */
  planInstalledNotice(opts: { enabled: boolean; hasExistingSave: boolean; nowIso: string }): UpdateNoticeDraft | null {
    if (!opts.enabled || this.current === 'unknown') return null;
    const state = this.readState();
    const all = parseChangelog(this.readChangelog());
    const targetVersion = this.current;
    const senderKey = `update:installed:v${targetVersion}`;
    if (!state.lastAnnouncedVersion) {
      if (!opts.hasExistingSave) {
        this.writeState({ ...EMPTY_STATE, lastAnnouncedVersion: targetVersion, announcedAt: opts.nowIso });
        return null;
      }
      /* 老用户第一次用上这个功能：只说现在这一版，不把上百版历史倒出来。 */
      return {
        kind: 'installed', targetVersion, senderKey,
        text: this.installedText('', all.filter((s) => s.version === targetVersion), 0),
      };
    }
    const cmp = compareVersion(targetVersion, state.lastAnnouncedVersion);
    if (cmp === 0) return null;
    if (cmp < 0) {
      this.writeState({ ...state, lastAnnouncedVersion: targetVersion, announcedAt: opts.nowIso });
      return null;
    }
    const sections = all.filter((s) => compareVersion(s.version, state.lastAnnouncedVersion) > 0 && compareVersion(s.version, targetVersion) <= 0);
    const picked = sections.slice(0, MAX_MERGED_VERSIONS);
    return {
      kind: 'installed', targetVersion, senderKey,
      text: this.installedText(state.lastAnnouncedVersion, picked, sections.length - picked.length),
    };
  }

  /** 「线上有新版」的草稿。查不到、已经说过这一版，或者本机已经不比它旧，都返回 null。 */
  planAvailableNotice(opts: { enabled: boolean; v: VersionState }): UpdateNoticeDraft | null {
    const v = opts.v;
    if (!opts.enabled || !v.outdated || !v.latest) return null;
    if (compareVersion(v.latest, v.current) <= 0 || compareVersion(v.latest, this.readState().notifiedLatest) <= 0) return null;
    const targetVersion = v.latest;
    const head = `[扩展有新版 · ${this.displayName} v${v.current} → v${targetVersion}] `;
    const lines = v.highlights.length
      ? v.highlights.map((h) => `- ${h}`)
      : ['- 更新内容暂时没查到，不用替它编'];
    /* 只给 npm 回退时知道的版本号；亮点查不到就不编。 */
    const notes = v.marketReady ? lines : [...lines, '（刚发布不久，扩展市场有 24 小时安全缓冲，如果点开市场暂时还没刷出更新按钮，过一阵子再看就行）'];
    return {
      kind: 'available', targetVersion, senderKey: `update:available:v${targetVersion}`,
      text: fitLines(`${head}发现了新版本 v${targetVersion}：\n`, notes, '\n请下次跟对方聊天时顺嘴温和提醒一句即可，不催促。', AVAILABLE_MAX_CHARS),
    };
  }

  /**
   * `render()` 里的最后一道关：开关还开着、这一版还没说过、别的扩展刚说完话，
   * 三样都对才落盘并返回文案；任何一样不对都返回 null，草稿留给以后的 tick 重挂。
   */
  tryCommitRender(draft: UpdateNoticeDraft, opts: { isAllowed: () => boolean; nowMs: number }): string | null {
    if (!opts.isAllowed()) return null;
    const state = this.readState();
    const said = draft.kind === 'installed' ? state.lastAnnouncedVersion : state.notifiedLatest;
    if (compareVersion(draft.targetVersion, said) <= 0) return null;
    const lock = this.readCooldown();
    if (lock && lock.pkg !== this.pkg && opts.nowMs - lock.at < PEER_COOLDOWN_MS) return null;
    const at = new Date(opts.nowMs).toISOString();
    this.writeState(draft.kind === 'installed'
      ? { ...state, lastAnnouncedVersion: draft.targetVersion, announcedAt: at }
      : { ...state, notifiedLatest: draft.targetVersion, notifiedAt: at });
    try {
      writeAtomic(this.cooldownFile, JSON.stringify({ pkg: this.pkg, at: opts.nowMs }));
    } catch { /* 冷却锁只是礼让，写不进去不影响这次播报 */ }
    return draft.text;
  }

  /** 还要等多久才轮到自己说（毫秒）；0 表示现在就可以。 */
  peerCooldownLeftMs(nowMs: number): number {
    const lock = this.readCooldown();
    return lock && lock.pkg !== this.pkg ? Math.max(0, PEER_COOLDOWN_MS - (nowMs - lock.at)) : 0;
  }

  private installedText(from: string, sections: ChangelogSection[], skipped: number): string {
    const lines = sections.map((s) => `- v${s.version}：${s.items.join('；') || '更新日志暂未收录具体条目，请勿编造内容'}`);
    if (!lines.length) lines.push(`- 已更新到 v${this.current}，更新日志暂未收录具体条目，请勿编造内容`);
    const head = from
      ? `[扩展已更新 · ${this.displayName} v${from} → v${this.current}] 这次升级新添了这些变化：\n`
      : `[扩展已更新 · ${this.displayName}] 现在用的是 v${this.current}，这一版新添了这些变化：\n`;
    const tail = `${skipped > 0 ? `\n（跨了 ${skipped + sections.length} 个版本，以上为最近 ${sections.length} 版重点）` : ''}`
      + '\n请下次跟对方聊天时顺嘴自然提一句这些新变化（一两句话说人话，不要念版本号参数或工具名，也不必逐条背诵）。';
    return fitLines(head, lines, tail, INSTALLED_MAX_CHARS);
  }

  private readChangelog(): string {
    try {
      return readHeadUtf8(this.changelogPath);
    } catch {
      return '';
    }
  }

  private readState(): UpdateNoticeState {
    try {
      const raw = JSON.parse(readFileSync(this.file, 'utf8')) as Record<string, unknown>;
      return {
        lastAnnouncedVersion: str(raw.lastAnnouncedVersion),
        announcedAt: str(raw.announcedAt),
        notifiedLatest: str(raw.notifiedLatest),
        notifiedAt: str(raw.notifiedAt),
      };
    } catch {
      return { ...EMPTY_STATE };
    }
  }

  private writeState(state: UpdateNoticeState): void {
    writeAtomic(this.file, `${JSON.stringify(state, null, 2)}\n`);
  }

  private readCooldown(): { pkg: string; at: number } | null {
    try {
      const raw = JSON.parse(readFileSync(this.cooldownFile, 'utf8')) as { pkg?: unknown; at?: unknown };
      return typeof raw.pkg === 'string' && Number.isFinite(raw.at) ? { pkg: raw.pkg, at: raw.at as number } : null;
    } catch {
      return null;
    }
  }
}
