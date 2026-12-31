/**
 * 模拟鱼生 —— 融合模块化生图提示词引擎。
 *
 * 原作者：frost77r（与 Journey 1.3.4 同源引擎，扩展居家房间 `room` / 家居布置 `decor` 与生活图鉴视觉锚点融合）。
 * 固定核心身份模块（identityCore / anatomyCore / characterRenderStyle）只读保留，形象外观以素材库人物条目为单一来源。
 */

import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';

export const LIFE_PROMPT_MODULES_AUTHOR = 'frost77r';
export const LIFE_MODULE_FILE = 'life-prompt-modules.json';
export const LIFE_MODULE_DRAFT_FILE = 'life-prompt-module-draft.json';
export const LIFE_MODULE_PREV_FILE = 'life-prompt-modules.previous.json';
export const LIFE_MODULE_TEMPLATE_FILE = 'life-module-templates.json';

export const CATEGORIES = ['identity', 'variation', 'presentation', 'quality'] as const;
export type PromptModuleCategory = (typeof CATEGORIES)[number];

/** 三条固定渲染核心规则（不是用户角色形象），始终只读保留。 */
export const LOCKED_CORE_IDS = ['identityCore', 'anatomyCore', 'characterRenderStyle'] as const;
const LOCKED_CORE_SET = new Set<string>(LOCKED_CORE_IDS);

export const MODES = ['fixed', 'scene', 'random', 'disabled'] as const;
export type PromptModuleMode = (typeof MODES)[number];

export const LEGACY_FIELDS = ['imageStyle', 'imageCast', 'imageStyleCast'] as const;

export const SCOPES = ['all', 'character', 'landscape'] as const;
export type PromptModuleScope = (typeof SCOPES)[number];

export type PromptModuleStrategy = 'modules' | 'combined';

export const SCENE_KEYS = [
  'city', 'place', 'weather', 'season', 'activity', 'mood', 'date', 'time', 'subject', 'outfit', 'room', 'decor',
] as const;
export type LifeModuleSceneKey = (typeof SCENE_KEYS)[number];

export const SCENE_FALLBACKS: Readonly<Record<LifeModuleSceneKey, string>> = Object.freeze({
  city: 'the hometown city',
  place: 'a cozy familiar corner',
  weather: 'natural local weather',
  season: 'the current season',
  activity: 'going about a quiet daily routine',
  mood: 'calm everyday warmth',
  date: 'today',
  time: 'daytime',
  subject: 'daily',
  outfit: 'comfortable everyday clothing suited to the weather and activity',
  room: 'warm living space',
  decor: 'simple lived-in furnishings',
});

export interface PromptModuleItem {
  id: string;
  name: string;
  category: PromptModuleCategory;
  scope: PromptModuleScope;
  mode: PromptModuleMode;
  priority: number;
  enabled: boolean;
  prompt: string;
  candidates: string[];
  /** 仅三条固定核心 `identityCore / anatomyCore / characterRenderStyle` 为 true，只读不可改。 */
  locked?: boolean;
}

export interface PromptModuleDocument {
  version: 1;
  enabled: boolean;
  model: string;
  strategy: PromptModuleStrategy;
  modules: PromptModuleItem[];
}

export type LifeModuleSceneContext = Partial<Record<LifeModuleSceneKey, string>>;

export interface CompileLifePromptInput {
  document: PromptModuleDocument | null;
  scene: LifeModuleSceneContext;
  cast: boolean;
  facialReference: boolean;
  seed: string;
  legacy: {
    imageStyle?: string;
    imageCast?: string;
    imageStyleCast?: string;
  };
  libraryHint?: string;
  shotDirection?: string;
  /** Item 297：仅 subject === 'party' 且总人数 >= 2 时启用，精准解除内置单人硬锁（其他 7 题材 0 改动）。 */
  groupBanquet?: {
    totalPeople: number;
    guestCount: number;
    theme: string;
  };
}

export interface CompileLifePromptResult {
  prompt: string;
  used: string[];
  mode: 'modules' | 'classic';
}

const DEFAULT_MODULE_TUPLES: readonly [
  id: string,
  name: string,
  category: PromptModuleCategory,
  mode: PromptModuleMode,
  scope: PromptModuleScope,
  priority: number,
  prompt: string,
][] = [
  [
    'identityCore', '角色身份与五官', 'identity', 'fixed', 'character', 0,
    'Keep the companion character\'s core facial identity, facial proportions, eye shape, iris color, and recognizable features consistent across shots, while letting expression, blush, and gaze vary naturally with the moment.',
  ],
  [
    'anatomyCore', '体型与特征结构', 'identity', 'fixed', 'character', 0,
    'Maintain coherent body proportions, natural joints, and believable five-fingered hands. Keep any signature traits anatomically consistent whenever visible from the camera angle, without extra or duplicated appendages.',
  ],
  [
    'characterRenderStyle', '人物绘画风格', 'identity', 'fixed', 'character', 0,
    'Render the main character—including face, skin, hair, body, clothing, footwear, and carried items—in one cohesive 2D anime illustration style with clean colored linework, expressive eyes, layered cel shading, and controlled highlights. Avoid photorealistic cosplay or 3D doll rendering.',
  ],
  [
    'hairColorSetting', '发色', 'variation', 'fixed', 'character', 0,
    'Preserve the character\'s signature hair color and tonal transitions consistently under changing indoor or outdoor environmental light.',
  ],
  [
    'hairStylingSetting', '发型', 'variation', 'scene', 'character', 0,
    'Keep the recognizable front bangs and hair silhouette consistent, while adapting styling naturally (loose, tied up, half-up) for "{{place}}", "{{weather}}", and "{{activity}}".',
  ],
  [
    'accessorySetting', '装饰与配饰', 'variation', 'scene', 'character', 0,
    'Use optional, tasteful everyday accessories or held props when they suit "{{activity}}" and the outfit, varying or omitting them naturally across shots.',
  ],
  [
    'outfitSetting', '服装', 'variation', 'scene', 'character', 0,
    'Dress the character according to "{{outfit}}" (suited to "{{place}}", "{{activity}}", and real "{{weather}}" temperatures). Follow "{{outfit}}" and any explicit clothing details in "Visual reference notes:" ("穿着：...") or "Shot direction:" consistently without switching outfits randomly across shots.',
  ],
  [
    'sceneSetting', '场景', 'variation', 'scene', 'all', 0,
    'Capture {{place}} in {{city}} at {{time}} ({{weather}}) with authentic real-world details. Do not add unrequested pets or extra people. Avoid overlaid labels or UI text.',
  ],
  [
    'subjectFocusSetting', '拍摄题材重点', 'presentation', 'scene', 'all', 0,
    'Adapt framing strictly to "{{subject}}" and "{{activity}}" in "{{city}}", focusing on authentic details, tools, and atmosphere specific to the current workplace or venue.',
  ],
  [
    'actionSetting', '动作', 'variation', 'scene', 'character', 0,
    'Show natural everyday posture, relaxed hands, and believable interaction with props or surroundings fitting "{{activity}}" and "{{mood}}".',
  ],
  [
    'expressionSetting', '表情', 'variation', 'scene', 'character', 0,
    'Let the character express genuine everyday emotion fitting "{{mood}}" and "{{activity}}", whether glancing toward the viewer or absorbed in what is at hand. Keep eyes clear and lively with a natural, gentle expression—avoid looking sleepy or fatigued unless explicitly requested.',
  ],
  [
    'moodSetting', '情绪氛围', 'variation', 'scene', 'all', 0,
    'Convey the authentic atmosphere of {{place}} at {{time}} under {{weather}} with grounded indoor or neighborhood details matching mood "{{mood}}".',
  ],
  [
    'storyMomentSetting', '生活瞬间', 'variation', 'scene', 'all', 0,
    'Freeze a candid, unposed slice-of-life moment during "{{activity}}", matching the real venue naturally.',
  ],
  [
    'cameraCompositionSetting', '镜头及构图', 'presentation', 'scene', 'all', 0,
    'Choose a natural 50mm medium or medium-wide shot with balanced, petite head-to-body proportions and natural depth of field, avoiding wide-angle close-up distortion.',
  ],
  [
    'lightingSetting', '光照', 'presentation', 'scene', 'all', 0,
    'Render authentic practical lighting accurate to "{{time}}", "{{weather}}", and the actual venue (e.g. ceiling LED lights for clinics/offices, daylight or streetlamps outdoors), with consistent shadow direction.',
  ],
  [
    'backgroundStyleSetting', '背景画风', 'presentation', 'fixed', 'all', 0,
    'Render the background environment, room, and furniture as a grounded real-life photograph with authentic textures and natural lighting (keep the photographic realism strictly on the environment, not on the character).',
  ],
  [
    'visibilitySetting', '人物可见与遮挡', 'presentation', 'scene', 'character', -4,
    'Let furniture, desks, equipment, and foreground props naturally occlude lower limbs and garments with strict depth ordering.',
  ],
  [
    'integrationSetting', '人物与背景融合', 'presentation', 'fixed', 'character', -5,
    'Mixed-media composite: keep ONLY the main character strictly in clean 2D anime cel-shaded illustration style, seamlessly composited into the real-life photographic background with matched perspective, scale, ambient light, and grounded contact shadows. No sticker outline.',
  ],
  [
    'qualityGuard', '通用质量约束', 'quality', 'fixed', 'all', 0,
    'Maintain coherent anatomy, realistic physical contact, clean materials, and no watermarks, borders, garbled text, or posters/signs displaying city or street names.',
  ],
  [
    'directorPriority', '镜头导演指令衔接', 'quality', 'fixed', 'all', -10,
    'When a "Shot direction:" note or "Visual reference notes:" outfit line ("穿着：...") appears below, prioritize its specified clothing, activity, prop, food, or craft detail as the primary visual anchor while preserving all fixed art-style and identity rules.',
  ],
];

export function defaultLifeModuleDocument(): PromptModuleDocument {
  return {
    version: 1,
    enabled: false,
    model: '',
    strategy: 'modules',
    modules: DEFAULT_MODULE_TUPLES.map(([id, name, category, mode, scope, priority, prompt]) => ({
      id,
      name,
      category,
      mode,
      scope,
      prompt,
      candidates: [],
      priority,
      enabled: true,
      ...(LOCKED_CORE_SET.has(id) ? { locked: true } : {}),
    })),
  };
}

/** 清理 `qualityGuard` 中因人工追加产生的连续重复子句（如 `...or garbled text.no watermarks, borders, garbled text...`）。 */
export function normalizeModulePromptText(id: string, prompt: string): string {
  if (id !== 'qualityGuard' && !/no watermarks,\s*borders,\s*(?:or\s*)?garbled text\.\s*no watermarks/i.test(prompt)) {
    return prompt;
  }
  return prompt.replace(
    /no watermarks,\s*borders,\s*(?:or\s*)?garbled text\.\s*no watermarks,\s*borders,\s*(?:or\s*)?garbled text/gi,
    'no watermarks, borders, garbled text',
  );
}

function assertString(value: unknown, max = 24000): string {
  if (typeof value !== 'string' || value.length > max) {
    throw new Error('提示词模块文本格式或长度无效');
  }
  return value;
}

export function validateLifeModuleDocument(value: unknown): PromptModuleDocument {
  const obj = value && typeof value === 'object' && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null;
  if (!obj || obj.version !== 1 || typeof obj.enabled !== 'boolean' || !Array.isArray(obj.modules) || obj.modules.length > 256) {
    throw new Error('需要版本 1 的模块配置，最多支持 256 项');
  }
  const ids = new Set<string>();
  const modules: PromptModuleItem[] = obj.modules.map((raw) => {
    const entry = raw && typeof raw === 'object' && !Array.isArray(raw) ? (raw as Record<string, unknown>) : {};
    const id = assertString(entry.id, 64).trim();
    const name = assertString(entry.name, 100).trim();
    if (!/^[A-Za-z][A-Za-z0-9_-]*$/.test(id) || ids.has(id) || !name) {
      throw new Error('模块名称不能为空，且字段标识须唯一并以英文字母开头');
    }
    ids.add(id);
    if (
      !CATEGORIES.includes(entry.category as PromptModuleCategory)
      || !MODES.includes(entry.mode as PromptModuleMode)
      || !SCOPES.includes(entry.scope as PromptModuleScope)
      || !Number.isSafeInteger(entry.priority)
      || Math.abs(entry.priority as number) > 9999
      || typeof entry.enabled !== 'boolean'
      || !Array.isArray(entry.candidates)
      || entry.candidates.length > 60
    ) {
      throw new Error(`模块「${name}」的参数配置无效`);
    }
    const candidates = entry.candidates.map((x) => assertString(x)).filter((x) => x.trim());
    if (entry.enabled && entry.mode === 'random' && !candidates.length) {
      throw new Error(`随机模块「${name}」至少需要一条候选`);
    }
    const prompt = normalizeModulePromptText(id, assertString(entry.prompt));
    if (entry.enabled && entry.mode === 'scene') {
      for (const m of prompt.matchAll(/\{\{\s*(\w+)\s*\}\}/g)) {
        if (!SCENE_KEYS.includes(m[1] as LifeModuleSceneKey)) {
          throw new Error(`模块「${name}」引用了未知场景变量 ${m[1]}`);
        }
      }
    }
    return {
      id,
      name,
      category: entry.category as PromptModuleCategory,
      scope: entry.scope as PromptModuleScope,
      mode: entry.mode as PromptModuleMode,
      priority: entry.priority as number,
      enabled: entry.enabled as boolean,
      prompt,
      candidates,
      ...(LOCKED_CORE_SET.has(id) ? { locked: true } : {}),
    };
  });
  if (JSON.stringify(modules).length > 380000) throw new Error('模块配置过大');
  const strategy = obj.strategy === undefined ? 'modules' : obj.strategy;
  if (strategy !== 'modules' && strategy !== 'combined') throw new Error('组合策略无效');
  return {
    version: 1,
    enabled: obj.enabled,
    model: assertString(obj.model ?? '', 180).trim(),
    strategy,
    modules,
  };
}

export function lifeModuleRevision(doc: PromptModuleDocument | null): string | null {
  return doc === null ? null : createHash('sha256').update(JSON.stringify(doc)).digest('hex');
}

function candidateIndex(seed: string, id: string, count: number): number {
  let hash = 2166136261;
  for (const ch of `${seed}:${id}`) hash = Math.imul(hash ^ (ch.codePointAt(0) ?? 0), 16777619);
  return (hash >>> 0) % count;
}

export function compileLifePhotoPrompt(input: CompileLifePromptInput): CompileLifePromptResult {
  const { document, scene, cast, facialReference, seed, legacy, libraryHint = '', shotDirection = '', groupBanquet } = input;
  const trimmedDirection = shotDirection.trim();
  const trimmedHint = libraryHint.trim();
  const banquetActive = scene.subject === 'party' && Boolean(groupBanquet && groupBanquet.totalPeople >= 2 && groupBanquet.guestCount >= 1);
  const banquetSceneClause = banquetActive
    ? `Show a warm, lively ${groupBanquet!.totalPeople}-person neighborhood banquet gathering around the dining table for "${groupBanquet!.theme}" with natural cheerful interaction.`
    : '';
  const banquetIntegrationClause = banquetActive
    ? `Keep the main character (Reference Image 1) clearly recognizable in clean 2D anime cel-shaded style, surrounded by ${groupBanquet!.guestCount} friendly distinct 2D anime neighbor companions with unique hairstyles, hair colors, and cozy festive outfits — never clone the protagonist's face or outfit onto other guests.`
    : '';

  if (document && document.enabled) {
    const scope: PromptModuleScope = cast ? 'character' : 'landscape';
    // 固定核心三条只认默认规则，未知/自定义 identity 一律忽略（杜绝手改文件绕过 UI 形成第二套形象源）。
    // 与 extraModules 同样按 scope 过滤：cast:false 空镜（landscape）不注入 character 角色核心。
    const lockedDefaults = defaultLifeModuleDocument().modules.filter((m) => (
      LOCKED_CORE_SET.has(m.id) && (m.scope === 'all' || m.scope === scope)
    ));
    const extraModules = document.modules.filter((m) => (
      !LOCKED_CORE_SET.has(m.id)
      && m.category !== 'identity'
      && m.enabled
      && m.mode !== 'disabled'
      && (m.scope === 'all' || m.scope === scope)
      && !(document.strategy === 'combined' && (LEGACY_FIELDS as readonly string[]).includes(m.id))
    ));
    const modules = [...lockedDefaults, ...extraModules].sort((a, b) => b.priority - a.priority);

    const used: string[] = [];
    const parts: string[] = [];

    if (document.strategy === 'combined') {
      const styleKey = cast && legacy.imageStyleCast?.trim() ? 'imageStyleCast' : 'imageStyle';
      for (const field of cast ? ([styleKey, 'imageCast'] as const) : ([styleKey] as const)) {
        const text = legacy[field]?.trim();
        if (!text || text.toLowerCase() === 'none') continue;
        parts.push(text);
        used.push(field);
      }
    }

    for (const m of modules) {
      let prompt = normalizeModulePromptText(m.id, m.prompt);
      if (m.mode === 'scene') {
        const externalSceneCleared = ('room' in scene && scene.room === '')
          || (Boolean(scene.subject) && !['daily', 'home'].includes(scene.subject!));
        prompt = prompt.replace(/\{\{\s*(\w+)\s*\}\}/g, (_, k: string) => {
          const rawVal = scene[k as LifeModuleSceneKey];
          const val = typeof rawVal === 'string' ? rawVal.trim() : '';
          if (val) return val;
          if (externalSceneCleared && k === 'room') return scene.place?.trim() || 'the current venue';
          if (externalSceneCleared && k === 'decor') return 'authentic venue surroundings';
          return SCENE_FALLBACKS[k as LifeModuleSceneKey] || 'natural setting';
        });
      } else if (m.mode === 'random') {
        prompt = m.candidates[candidateIndex(seed, m.id, m.candidates.length)] ?? '';
      }
      if (!prompt.trim()) continue;
      if (banquetActive) {
        if (m.id === 'sceneSetting' || /Do not add unrequested pets or extra people\./i.test(prompt)) {
          prompt = prompt.replace(/Do not add unrequested pets or extra people\./gi, banquetSceneClause);
        }
        if (m.id === 'integrationSetting' || /keep ONLY the main character/i.test(prompt)) {
          prompt = prompt.replace(
            /keep ONLY the main character[^.,;]*(?:,\s*seamlessly composited)?/gi,
            `${banquetIntegrationClause} Seamlessly composited`,
          );
          if (/keep ONLY the main character/i.test(prompt)) {
            prompt = prompt.replace(/keep ONLY the main character/gi, banquetIntegrationClause);
          }
        }
        if (m.id === 'lightingSetting') {
          prompt = prompt.replace(
            /\(e\.g\.\s*ceiling LED lights for clinics\/offices[^)]*\)/gi,
            '(warm dining pendant lamps, lantern glow, and cozy indoor banquet lighting)',
          );
        }
      }
      parts.push(prompt.trim());
      used.push(m.id);
    }

    if (parts.length) {
      const ctxPairs = SCENE_KEYS
        .map((k) => {
          const rawVal = scene[k];
          return [k, typeof rawVal === 'string' ? rawVal.trim() : ''] as const;
        })
        .filter(([, v]) => Boolean(v))
        .map(([k, v]) => `${k}: ${v}`);
      if (ctxPairs.length) parts.unshift(`Current life scene: ${ctxPairs.join(' | ')}.`);
      if (trimmedHint) parts.push(`Visual reference notes: ${trimmedHint}`);
      parts.push(cast
        ? (banquetActive
          ? `The main character appears naturally at the lively ${groupBanquet!.totalPeople}-person neighborhood banquet table alongside ${groupBanquet!.guestCount} distinct neighbor companions.`
          : 'The main character appears naturally in this everyday life scene.')
        : 'Frame the slice-of-life environment without the main character or featured portrait subject.');
      if (cast && facialReference) {
        parts.push(
          "Use the facial reference solely for the main character's facial identity, facial proportions, eye design, and facial illustration style. Choose hairstyle arrangement, posture, and props naturally from the current life scene, and keep clothing faithful to the specified outfit or \"穿着：...\" note.",
        );
      }
      if (trimmedDirection) parts.push(`Shot direction: ${trimmedDirection}`);
      return { prompt: parts.join('\n\n'), used, mode: 'modules' };
    }
  }

  // 经典融合模式：结合参考素材库图鉴锚点、真实生活状态与配置风格
  const style = (cast && legacy.imageStyleCast?.trim() ? legacy.imageStyleCast : legacy.imageStyle)?.trim();
  const castText = cast && !facialReference ? legacy.imageCast?.trim() : '';
  const classicParts: string[] = [];
  if (style && style.toLowerCase() !== 'none') classicParts.push(`Style: ${style}`);
  else classicParts.push('Style: natural, warm slice-of-life photography blended with clean 2D companion art when present');
  if (cast && facialReference) {
    classicParts.push('Character: maintain consistent facial identity and eye style from the character reference image');
  } else if (castText) {
    classicParts.push(`Character: ${castText}`);
  } else if (!cast) {
    classicParts.push('Composition: still life / environment view without the main character in frame');
  }
  classicParts.push(
    `Scene: ${scene.place || SCENE_FALLBACKS.place} in ${scene.city || SCENE_FALLBACKS.city} (${scene.date || 'today'}, ${scene.time || 'daytime'}, weather: ${scene.weather || 'clear'})`,
  );
  if (scene.room || scene.decor) {
    classicParts.push(`Setting: ${[scene.room, scene.decor].filter(Boolean).join(', ')}`);
  }
  if (scene.activity || scene.mood) {
    classicParts.push(`Activity & atmosphere: ${[scene.activity, scene.mood].filter(Boolean).join(' · ')}`);
  }
  if (cast && scene.outfit?.trim() && !trimmedHint.includes('穿着：')) {
    classicParts.push(`Outfit: ${scene.outfit.trim()}`);
  }
  if (banquetActive && cast) {
    classicParts.push(`Group banquet composition: ${banquetSceneClause} ${banquetIntegrationClause}`);
  }
  if (trimmedHint) classicParts.push(`Library anchors: ${trimmedHint}`);
  if (trimmedDirection) classicParts.push(`Shot direction: ${trimmedDirection}`);

  return { prompt: classicParts.join('\n'), used: ['classic'], mode: 'classic' };
}

function atomicWriteJson(file: string, data: unknown): void {
  mkdirSync(dirname(file), { recursive: true });
  const tmp = `${file}.tmp-${process.pid}-${Math.random().toString(36).slice(2, 6)}`;
  try {
    writeFileSync(tmp, JSON.stringify(data, null, 2), 'utf8');
    renameSync(tmp, file);
  } finally {
    if (existsSync(tmp)) {
      try { rmSync(tmp, { force: true }); } catch { /* ignore */ }
    }
  }
}

export class LifePromptModuleService {
  readonly modulesPath: string;
  readonly draftPath: string;
  readonly prevPath: string;
  readonly templatesPath: string;
  private readonly dataDir: string;

  constructor(dataDir: string) {
    this.dataDir = dataDir;
    this.modulesPath = join(dataDir, LIFE_MODULE_FILE);
    this.draftPath = join(dataDir, LIFE_MODULE_DRAFT_FILE);
    this.prevPath = join(dataDir, LIFE_MODULE_PREV_FILE);
    this.templatesPath = join(dataDir, LIFE_MODULE_TEMPLATE_FILE);
  }

  loadSaved(): PromptModuleDocument | null {
    if (!existsSync(this.modulesPath)) return null;
    try {
      return validateLifeModuleDocument(JSON.parse(readFileSync(this.modulesPath, 'utf8')));
    } catch {
      return null;
    }
  }

  resolveForModel(model: string): PromptModuleDocument | null {
    const doc = this.loadSaved();
    if (!doc || !doc.enabled) return null;
    if (doc.model && doc.model.toLowerCase() !== model.toLowerCase()) return null;
    return doc;
  }

  loadDraft(): { base: string | null; document: PromptModuleDocument } | null {
    if (!existsSync(this.draftPath)) return null;
    try {
      const raw = JSON.parse(readFileSync(this.draftPath, 'utf8')) as Record<string, unknown>;
      return {
        base: typeof raw?.base === 'string' ? raw.base : null,
        document: validateLifeModuleDocument(raw?.document),
      };
    } catch {
      return null;
    }
  }

  loadTemplates(): Record<string, PromptModuleDocument> {
    if (!existsSync(this.templatesPath)) return {};
    try {
      const parsed = JSON.parse(readFileSync(this.templatesPath, 'utf8'));
      if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return {};
      const out: Record<string, PromptModuleDocument> = {};
      for (const [k, v] of Object.entries(parsed)) {
        try {
          out[k] = validateLifeModuleDocument(v);
        } catch {
          // 跳过损坏条目
        }
      }
      return out;
    } catch {
      return {};
    }
  }

  loadState() {
    const saved = this.loadSaved();
    const document = saved ?? defaultLifeModuleDocument();
    const pending = this.loadDraft();
    return {
      author: LIFE_PROMPT_MODULES_AUTHOR,
      document,
      revision: lifeModuleRevision(saved),
      reviewRevision: lifeModuleRevision(document),
      pending: pending ? { ...pending, revision: lifeModuleRevision(pending.document) } : null,
      templates: this.loadTemplates(),
    };
  }

  readModules() {
    const st = this.loadState();
    const pending = st.pending?.base === st.reviewRevision ? st.pending.document : null;
    return {
      document: st.document,
      pending,
      revision: lifeModuleRevision(pending ?? st.document),
    };
  }

  stageModules(args: Record<string, unknown> = {}) {
    const st = this.loadState();
    const pending = st.pending?.base === st.reviewRevision ? st.pending.document : null;
    const base = pending ?? st.document;
    if (args.revision !== lifeModuleRevision(base) || lifeModuleRevision(this.loadSaved()) !== st.revision) {
      throw new Error('当前模块配置或草稿已变化，请重新读取');
    }
    const changes = Array.isArray(args.changes) ? args.changes : [];
    const remove = Array.isArray(args.remove) ? args.remove : [];
    const items = new Map(base.modules.map((m) => [m.id, m]));
    for (const id of remove) {
      if (typeof id !== 'string' || !items.delete(id)) {
        throw new Error('删除项必须是已存在的模块标识');
      }
    }
    for (const raw of changes) {
      const rec = raw && typeof raw === 'object' && !Array.isArray(raw) ? (raw as Record<string, unknown>) : null;
      if (!rec || typeof rec.id !== 'string') throw new Error('模块改动必须包含 id');
      const prev = items.get(rec.id);
      items.set(rec.id, { ...(prev ?? {}), ...rec } as PromptModuleItem);
    }
    const order = Array.isArray(args.order) ? (args.order as string[]) : [...items.keys()];
    if (order.length !== items.size || new Set(order).size !== items.size || order.some((id) => !items.has(id))) {
      throw new Error('order 必须完整包含更新后的全部模块 id');
    }
    const nextDoc = validateLifeModuleDocument({
      ...base,
      modules: order.map((id) => items.get(id)!),
    });
    if (lifeModuleRevision(nextDoc) === lifeModuleRevision(base)) {
      throw new Error('没有需要暂存的改动');
    }
    atomicWriteJson(this.draftPath, { base: st.reviewRevision, document: nextDoc });
    return {
      pending: true,
      revision: lifeModuleRevision(nextDoc),
      message: '已暂存生活生图模块草稿，等待用户在面板确认',
    };
  }

  discardPending(revision?: string): { ok: boolean } {
    const pending = this.loadDraft();
    if (!pending || revision !== lifeModuleRevision(pending.document)) {
      throw new Error('草稿已变化或不存在');
    }
    rmSync(this.draftPath, { force: true });
    return { ok: true };
  }

  saveModules(args: { document: unknown; revision?: string | null; pendingRevision?: string | null }) {
    const doc = validateLifeModuleDocument(args.document);
    const defaults = defaultLifeModuleDocument().modules;
    const byId = new Map(doc.modules.map((m) => [m.id, m]));
    for (const def of defaults) {
      if (!LOCKED_CORE_SET.has(def.id)) continue;
      const got = byId.get(def.id);
      if (!got || got.enabled !== true || got.name !== def.name || got.prompt !== def.prompt || got.id !== def.id) {
        throw new Error('固定核心规则不可修改（identityCore / anatomyCore / characterRenderStyle 保留默认规则）');
      }
    }
    const previous = this.loadSaved();
    if (args.pendingRevision) {
      const st = this.loadState();
      if (
        !st.pending
        || st.pending.base !== st.reviewRevision
        || args.pendingRevision !== lifeModuleRevision(st.pending.document)
        || args.pendingRevision !== lifeModuleRevision(doc)
        || lifeModuleRevision(this.loadSaved()) !== st.revision
      ) {
        throw new Error('草稿或原配置已变化，请刷新后再保存');
      }
    }
    if ((args.revision ?? null) !== lifeModuleRevision(previous)) {
      throw new Error('配置已变化，请刷新后再保存');
    }
    if (previous) atomicWriteJson(this.prevPath, previous);
    atomicWriteJson(this.modulesPath, doc);
    if (args.pendingRevision) rmSync(this.draftPath, { force: true });
    return { document: doc, revision: lifeModuleRevision(doc) };
  }

  manageTemplate(args: { name?: string; document?: unknown; remove?: boolean }) {
    const name = typeof args.name === 'string' ? args.name.trim() : '';
    if (!name || name.length > 80 || Object.hasOwn(Object.prototype, name) || name === 'prototype') {
      throw new Error('模板名称无效');
    }
    const all = this.loadTemplates();
    if (args.remove) delete all[name];
    else all[name] = validateLifeModuleDocument(args.document);
    if (Object.keys(all).length > 50) throw new Error('最多保存 50 套模板');
    atomicWriteJson(this.templatesPath, all);
    return all;
  }
}
