import { createHash, randomUUID } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import {
  atomicWriteJson, LIBRARY_CATEGORIES, LIBRARY_CATEGORY_LABEL, normalizeOutfitSlot, OUTFIT_SLOT_LABEL,
  type ImageLibrary, type LibraryCategory, type LibraryEntry, type OutfitSlot,
} from './library.ts';
import { sniffImageMime } from './photo-gen.ts';
import type { CenterReferencePolicy } from './image-prompt-center/index.ts';

export type DressingItem = Pick<LibraryEntry, 'category' | 'id' | 'name' | 'slot'> & { version: string };
type DressingSet = { id: string; name: string; items: DressingItem[]; omitted: OutfitSlot[] };

const accessories: OutfitSlot[] = ['headwear', 'glasses', 'earrings', 'necklace', 'scarf', 'wrist', 'accessory'];
export const isOmissionList = (v: unknown): v is OutfitSlot[] =>
  Array.isArray(v) && v.length <= accessories.length && [...v].every(x => accessories.includes(x));

export const uniqueOmissions = (slots: OutfitSlot[]) => [...new Set(slots)];
const omissionHint = (slots: OutfitSlot[]) => slots.length ? '。明确不戴：' + slots.map(slot => OUTFIT_SLOT_LABEL[slot]).join('、') : '';

/** 只修正旧搭配记录的重复说明，保留原照生成时的正文。 */
export function replayDressingPrompt(prompt: string, hint: string, slots?: OutfitSlot[]) {
  if (!slots?.length) return prompt;
  const unique = uniqueOmissions(slots);
  if (unique.length === slots.length) return prompt;
  const oldHint = hint.slice(0, -omissionHint(unique).length) + omissionHint(slots);
  return prompt.replaceAll(oldHint, () => hint);
}

export function isDressingList(value: unknown): value is DressingItem[] {
  return Array.isArray(value) && value.length > 0 && value.every(x => x && LIBRARY_CATEGORIES.includes(x.category)
    && typeof x.id === 'string' && typeof x.version === 'string' && typeof x.name === 'string'
    && (x.slot === undefined || normalizeOutfitSlot(x.slot) === x.slot));
}

const setsFile = (lib: ImageLibrary) => join(lib.rootDir, 'life-dressing-sets.json');

export function dressingSets(lib: ImageLibrary): { sets: DressingSet[]; problem?: string } {
  const file = setsFile(lib);
  if (!existsSync(file)) return { sets: [] };
  try {
    const sets = JSON.parse(readFileSync(file, 'utf8'));
    if (Array.isArray(sets) && sets.every(s => typeof s?.id === 'string' && typeof s.name === 'string'
      && isDressingList(s.items) && isOmissionList(s.omitted))) {
      for (const s of sets) s.omitted = uniqueOmissions(s.omitted);
      return { sets };
    }
  } catch { /* 保留坏档，不按空列表覆盖。 */ }
  return { sets: [], problem: '套装文件无法读取，请检查素材目录和文件权限。' };
}

export function changeDressingSets(lib: ImageLibrary, change: { removeId: string } | { name: string; items: unknown; omitted?: unknown }) {
  const { sets, problem } = dressingSets(lib);
  if (problem) throw new Error(problem);
  if ('removeId' in change) {
    const idx = sets.findIndex(s => s.id === change.removeId);
    if (idx < 0) throw new Error('套装已不存在，请刷新。');
    sets.splice(idx, 1);
  } else {
    const name = String(change.name ?? '').trim();
    if (!name || name.length > 40) throw new Error('请填写 1–40 字的套装名。');
    if (sets.some(s => s.name === name)) throw new Error('已有同名套装，请换个名字。');
    const { items, omitted } = prepareDressing(lib, change);
    sets.unshift({ id: randomUUID(), name, items, omitted });
  }
  atomicWriteJson(setsFile(lib), sets);
  return sets;
}

const policyKey = { characters: 'character', outfits: 'outfit', scenes: 'scene', props: 'props' } as const;
const positions = { characters: '出镜伙伴（只参考脸部与身份）', scenes: '背景取景地', props: '手边小物' };
const wearAt: Record<OutfitSlot, string> = {
  set: '上身与下身', top: '上身', bottom: '下身', outerwear: '叠穿在外层', shoes: '脚上', socks: '穿在鞋内',
  scarf: '颈肩', headwear: '头上', glasses: '眼前', earrings: '耳侧', necklace: '颈部', wrist: '手腕',
  bag: '肩背或手提', accessory: '按图示佩戴位置',
};

/** 只认所选条目的首图与版本，绝不按名称、标签或当前日常穿搭二次匹配。 */
export function prepareDressing(lib: ImageLibrary, { items: picks, omitted: rawOmitted = [] }: { items: unknown; omitted?: unknown }, limit?: number, policy?: CenterReferencePolicy | null) {
  if (!isDressingList(picks)) throw new Error('请在换装间重新选择搭配。');
  if (!isOmissionList(rawOmitted)) throw new Error('请重新确认不佩戴的饰品。');
  const omitted = uniqueOmissions(rawOmitted);
  if (limit !== undefined && picks.length > limit) {
    throw new Error(`本次需要 ${picks.length} 张参考图，当前最多 ${limit} 张。请减少单品或切换支持更多参考图的后端。`);
  }
  const items: DressingItem[] = [];
  const refs: string[] = [], hashes: string[] = [], refIds: string[] = [], refLabels: string[] = [];
  const occupied = new Set<string>(omitted);
  const notes: string[] = [], clothes: string[] = [];
  let place = '';
  for (const pick of picks) {
    const { category, id, version } = pick;
    const entry = lib.getForDressing(category, id);
    if (!entry || entry.version !== version) throw new Error(`「${pick.name}」已变更或移除，请刷新后重选或移除。`);
    const { slot, name, appearance } = entry;
    if (category === 'outfits' && !slot) throw new Error(`请先在「整理」中给「${name}」设置穿戴部位。`);
    const parts = slot === 'set' ? ['top', 'bottom'] : [category === 'props' ? 'props/' + id : slot || category];
    for (const part of parts) {
      if (occupied.has(part)) throw new Error(`「${name}」与已选部位冲突，请重新搭配。`);
      occupied.add(part);
    }
    if (policy && policy[policyKey[category]] === 'none') {
      throw new Error(`提示词中心禁止携带${LIBRARY_CATEGORY_LABEL[category]}参考图，请调整发布策略或切换内置提示词。`);
    }
    const ref = entry.imagePreviews?.[0];
    if (!ref) throw new Error(`「${name}」缺少参考图，请到「整理」补图后重选。`);
    const bytes = Buffer.from(ref.slice(ref.indexOf(',') + 1), 'base64');
    const mime = sniffImageMime(bytes);
    if (!mime || !ref.startsWith(`data:${mime};`) || bytes.length < 24) {
      throw new Error(`「${name}」首图无法识别，请在「整理」更换 PNG、JPEG 或 WebP 图片。`);
    }
    items.push({ category, id, version, name, ...(slot ? { slot } : {}) });
    refs.push(ref);
    hashes.push(createHash('sha256').update(bytes).digest('hex').slice(0, 16));
    refIds.push(`${category}/${id}/${entry.images[0]}`);
    refLabels.push(`${LIBRARY_CATEGORY_LABEL[category]}:${name}`);
    const position = category === 'outfits' ? OUTFIT_SLOT_LABEL[slot!] + '（' + wearAt[slot!] + '）' : positions[category];
    const detail = `${position}「${name}」${appearance ? '（' + appearance + '）' : ''}`;
    if (slot) clothes.push(detail);
    if (category === 'scenes') place = name;
    notes.push(`参考图${refs.length} · ${detail}`);
  }
  if (!occupied.has('characters')) throw new Error('请先选一位有参考图的出镜伙伴。');
  return {
    items, omitted,
    scene: { outfit: clothes.join('＋') || '自然得体的日常衣着', activity: '换装留影', subject: 'daily',
      ...(place ? { place, room: '', decor: '' } : {}) },
    refInfo: { refs, refIds, refLabels, hashes, dropped: [] as string[], hasCharacterRef: true },
    libraryHint: '本次搭配优先。按图号逐项还原外观和位置，单品只取对应部位，覆盖套装及人物图中的同部位。'
      + '不要增加未选的饰品或手持物，构图须清楚展示所有选项。' + notes.join('；')
      + omissionHint(omitted),
  };
}
