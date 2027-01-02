/*
 * 模拟鱼生面板（2.2.2 · 芦花塘手账风 6 主导航可扩展界面，原生 ES module 零打包直跑）。
 *
 * 架构红线：
 *   - 固定 6 主导航：now（此刻）/ home（家园）/ career（生计）/ growth（成长）/ mail（信箱）/ extensions（扩展），兼容 5 条旧路由别名；
 *   - 二级胶囊 + 通用抽屉/模态阅览器（ArtifactViewerModal）+ 4/5 期声明式只读插件插槽（renderModSlots）；
 *   - 绝对只读区 vs 明确授权的用户管理交互（住处搬迁 / 农牧打理 / 发零花钱 / 生图与提示词配置 / 参考图库 / 照片墙 / 信箱刷新已读）；
 *   - 全站点日期时间一律经 fmtLocal（Asia/Shanghai）格式化，禁止裸截 ISO 字符串；禁止双参 createElement；所有 ctx.invoke 传数组。
 */

const QQ_GROUP = '284525159';

const TEXT = {
  zh: {
    loading: '正在翻开生活手账…',
    empty: '暂无记录。',
    helpTitle: '状态灯说明',
    helpOn: '绿',
    helpOnDesc: '运行正常。',
    helpOff: '灰',
    helpOffDesc: '未启用（如未装旅行或未配城服），属于正常。',
    helpErr: '红',
    helpErrDesc: '已配置但异常，悬停看原因。',
    helpHint: '四盏灯依次代表：过日子 · 本城/Hub · 旅行同步 · 外部天气。',
    fbLead: '问题反馈与建议',
    fbBug: '复制诊断',
    fbWant: '复制建议模板',
    fbOpenBug: '问题反馈 ↗',
    fbOpenWant: '提需求 ↗',
    fbCopied: '已复制 ✓',
    fbAddr: '仓库：',
    fbGroupLead: 'QQ 群：',
    fbWhy: '仅复制脱敏版本号与当前状态，可直接粘贴发到右侧 QQ 群排查问题。',
    sponsorTitle: '支持作者（支付宝资助）',
    sponsorLoading: '正在加载收款码…',
    sponsorFail: '收款码加载失败，可收起后重试。',
    sponsorCaption: '打开支付宝扫一扫，纯自愿随缘支持，感谢喜欢模拟鱼生。',
    who: '此刻概览',
    visits: '陪伴天数',
    visitDays: '近 7 天 {n} 天',
    noVisit: '近 7 天暂无',
    visitsHint: '含今日以内',
    job: '当前营生',
    certs: '证书',
    knowledge: '见识',
    knowledgeHint: '影响考证胜算与写作摆摊门槛，读书或高阶工作涨',
    fitness: '体质',
    fitnessHint: '运动/体力活/收菜涨，加快睡眠回精',
    verSelf: 'v{v}',
    verNew: 'v{v} → v{new}',
    verHint: '新版本 {new} 已在市场上',
    noJob: '暂无营生',
    home: '住处',
    rent: '租',
    own: '自有',
    money: '现金',
    goals: '目标',
    moves: '住处、换街与多城迁居',
    streetsTitle: '本城街道（换街不收押金）',
    townsTitle: 'Hub 多城迁居（开放城市免押金切换）',
    moveTownTo: '迁居此城',
    townMoveNote: '迁城免押金并自动切换本城风貌、行业加成、同城委托与免邮鱼市街；与对话迁居共用同一本账。',
    moveStreetTo: '搬去这里',
    streetMoveNote: '换街免押金，仅在本城生效；与对话搬家共用同一本账。',
    livingHere: '现居',
    moveTo: '搬过去',
    cantMove: '自有资金不足',
    moving: '办理中…',
    moveNote: '换房押二付一（扣自有资金，老房子押金不退）；住得越好日常损耗越慢，家里土地与鸡舍/鱼池也越多。',
    noGoal: '暂未定目标。',
    left: '还差 ¥{n}',
    canNow: '攒够了，可以办了',
    achieved: '已达成',
    vitals: '五条需求',
    asleep: '正在安睡',
    asleepLeft: '还剩 {h} 小时（醒来精力约 {e}）',
    acting: '正在做：{label}',
    actingLeft: '还剩 {m} 分钟（{p}%）',
    mindBody: '身心与挂念',
    calm: '身心平稳，暂无待催事项。',
    none: '—',
    town: '住',
    hubMode: 'Hub v1 多城',
    server: '读服务器',
    townOwn: '自定义',
    builtin: '内置',
    noJourney: '未装旅行扩展（仅本地过日子）',
    onRoad: '在路上 → {to}（出发地 {from}）',
    reload: '重读城设定',
    recoveredBak: '主档损坏，已从备份恢复。',
    recoveredFresh: '新档案启动（已读取服务器设定）。',
    nowStateTitle: '此刻状态',
    moodExpand: '展开五维 ▾',
    moodCollapse: '收起五维 ▴',
    moodSummaryFmt: '心情 {n}/100',
    openScheduleBtn: '前往日程与规划 →',
    scheduleEmptyTitle: '今天暂无日程安排',
    scheduleEmptyHint: '可在「日程与规划」中添加日常模板或单日事项，由桌宠按作息自主安排。',
    nextUp: '接下来',
    statusInProgress: '进行中',
    statusDone: '已完成',
    statusPending: '待做',
    statusSuspended: '已暂挂',
    statusPastDue: '待补/未完',
    glanceCurrent: '进行中：',
    glanceNext: '下一项：',
    glanceNoNext: '今日无待办日程',
    glanceAllDone: '今日日程已全部完成',
    glanceSuspended: '暂无可执行项（已暂挂 {n} 项）',
    scheduleUnavailable: '日程暂不可用',
    glanceRestDone: '其余日程已全部完成',
    glanceRestPastDue: '无后续待办（{n} 项待补/未完）',
    glanceAmbiguous: '同名安排较多，请看今日日程',
    metaFoldExpand: '详情',
    metaFoldCollapse: '收起',
    idleNow: '正在休息',
    soloOffline: '单机离线',
    hubUnlinked: '未连总服',
    urgentTitle: '待处理与提醒',
    careerQualTitle: '执业资格',
    careerCertProgressFmt: '持证 {own}/{total}',
    careerCertExpandFmt: '其余 {n} 张已持证书',
    careerNoCert: '暂未考取执业证',
    careerAllCertHint: '全部 {total} 张执业证进度 · 按需筛选岗位查看考取条件',
    craftFoldSummary: '手艺熟练度矩阵',
    craftFoldExpand: '展开筛选',
    craftFoldCollapse: '收起筛选',
    secondarySectionNote: '城邦动态 · 招贴 · 岁时与意向',
  },
  en: {
    loading: 'Opening life journal…',
    empty: 'Nothing yet.',
    helpTitle: 'Status lamps',
    helpOn: 'Green',
    helpOnDesc: 'healthy.',
    helpOff: 'Grey',
    helpOffDesc: 'disabled (normal).',
    helpErr: 'Red',
    helpErrDesc: 'configured but failing; hover dot for details.',
    helpHint: 'Daily life · Town/Hub · Journey · Weather.',
    fbLead: 'Feedback & Issues',
    fbBug: 'Copy diagnostics',
    fbWant: 'Copy state',
    fbOpenBug: 'Report bug ↗',
    fbOpenWant: 'Request feature ↗',
    fbCopied: 'Copied ✓',
    fbAddr: 'Repo: ',
    fbGroupLead: 'QQ group: ',
    fbWhy: 'Copies sanitized version & state so you can paste it into the QQ group for troubleshooting.',
    sponsorTitle: 'Support the author (Alipay)',
    sponsorLoading: 'Loading QR code…',
    sponsorFail: 'Failed to load QR code. Collapse and reopen to retry.',
    sponsorCaption: 'Scan with Alipay — purely voluntary support. Thank you!',
    who: 'Overview',
    visits: 'Visits',
    visitDays: '{n}d / 7d',
    noVisit: '0d / 7d',
    visitsHint: 'recent 7 days',
    job: 'Doing',
    certs: 'Certs',
    knowledge: 'Knowledge',
    knowledgeHint: 'decides exam pass chance and writing stall threshold',
    fitness: 'Fitness',
    fitnessHint: 'speeds up sleep recovery',
    verSelf: 'v{v}',
    verNew: 'v{v} → v{new}',
    verHint: 'Version {new} is out',
    noJob: 'idle',
    home: 'Home',
    rent: 'rent',
    own: 'owned',
    money: 'Cash',
    goals: 'Goals',
    moves: 'Housing, Streets & Hub Migration',
    streetsTitle: 'Streets in town (no deposit)',
    townsTitle: 'Hub Towns (free relocation)',
    moveTownTo: 'Relocate here',
    townMoveNote: 'Switching town on Hub costs no deposit and updates town buffs & local errands.',
    moveStreetTo: 'Move here',
    streetMoveNote: 'Changing streets costs no deposit; same books as life_move.',
    livingHere: 'here',
    moveTo: 'Move',
    cantMove: 'short',
    moving: 'moving…',
    moveNote: 'Two months deposit upfront from own funds; better housing gives more garden slots & ranch pens.',
    noGoal: 'No goal set.',
    left: '¥{n} left',
    canNow: 'ready',
    achieved: 'done',
    vitals: 'Needs',
    asleep: 'Sleeping',
    asleepLeft: '{h}h left (~{e} energy on wake)',
    acting: 'Doing: {label}',
    actingLeft: '{m}m left ({p}%)',
    mindBody: 'Mood, Rhythm & Alerts',
    calm: 'All steady.',
    none: '—',
    town: 'Lives in',
    hubMode: 'Hub v1',
    server: 'server',
    townOwn: 'custom',
    builtin: 'built-in',
    noJourney: 'Journey not installed.',
    onRoad: 'Traveling to {to} (from {from})',
    reload: 'Reload town',
    recoveredBak: 'Recovered from backup.',
    recoveredFresh: 'Fresh save initialized.',
    nowStateTitle: 'Right now',
    moodExpand: '5-dim mood ▾',
    moodCollapse: 'Hide 5-dim ▴',
    moodSummaryFmt: 'Mood {n}/100',
    openScheduleBtn: 'Open schedule →',
    scheduleEmptyTitle: 'No items scheduled today',
    scheduleEmptyHint: 'Add routines or events under Schedule & Planning whenever helpful.',
    nextUp: 'Next',
    statusInProgress: 'In progress',
    statusDone: 'Done',
    statusPending: 'Pending',
    statusSuspended: 'Paused',
    statusPastDue: 'Past due',
    glanceCurrent: 'Now: ',
    glanceNext: 'Next: ',
    glanceNoNext: 'No items scheduled today',
    glanceAllDone: 'All done for today',
    glanceSuspended: 'Nothing actionable ({n} suspended)',
    scheduleUnavailable: 'Schedule unavailable',
    glanceRestDone: 'No more items today',
    glanceRestPastDue: 'No upcoming items ({n} past due)',
    glanceAmbiguous: 'Multiple matching items — see today\'s schedule',
    metaFoldExpand: 'Details',
    metaFoldCollapse: 'Hide',
    idleNow: 'Resting',
    soloOffline: 'Offline solo',
    hubUnlinked: 'Hub unlinked',
    urgentTitle: 'Pending & alerts',
    careerQualTitle: 'Qualifications',
    careerCertProgressFmt: '{own}/{total} certs',
    careerCertExpandFmt: '{n} more certificates',
    careerNoCert: 'No certificates yet',
    careerAllCertHint: 'Progress across {total} certificates — open filters to inspect job requirements',
    craftFoldSummary: 'Craft proficiency matrix',
    craftFoldExpand: 'Expand',
    craftFoldCollapse: 'Collapse',
    secondarySectionNote: 'Town activity · Posters · Festivals & intents',
  },
};

const t = (lang, key, vars) => {
  const dict = TEXT[lang] || TEXT.zh;
  let s = dict[key] != null ? dict[key] : (TEXT.zh[key] || key);
  if (vars) for (const k of Object.keys(vars)) s = s.replace(`{${k}}`, vars[k]);
  return s;
};

const esc = (v) => String(v == null ? '' : v).replace(/[&<>"']/g, (ch) => (
  ch === '&' ? '&amp;' : ch === '<' ? '&lt;' : ch === '>' ? '&gt;' : ch === '"' ? '&quot;' : '&#39;'
));

const el = (tag, cls, text) => {
  const n = document.createElement(tag);
  if (cls) n.className = cls;
  if (text != null) n.textContent = text;
  return n;
};

function fmtLocal(iso, mode = 'mdhm') {
  if (!iso) return '';
  const d = new Date(iso);
  if (!Number.isFinite(d.getTime())) return String(iso);
  const parts = new Intl.DateTimeFormat('zh-CN', {
    timeZone: 'Asia/Shanghai',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  }).formatToParts(d);
  const get = (k) => parts.find((p) => p.type === k)?.value || '';
  const mmdd = `${get('month')}-${get('day')}`;
  const hh = get('hour') === '24' ? '00' : get('hour');
  const hm = `${hh}:${get('minute')}`;
  if (mode === 'hm') return hm;
  if (mode === 'md') return mmdd;
  if (mode === 'ymd') return `${get('year')}-${mmdd}`;
  if (mode === 'full') return `${get('year')}-${mmdd} ${hm}`;
  return `${mmdd} ${hm}`;
}

const EFFECT_RULE = {
  food: { label: '饱腹', short: '饱', max: 80, weight: 1, step: 1 },
  energy: { label: '精力', short: '精', max: 80, weight: 1, step: 1 },
  clean: { label: '清洁', short: '洁', max: 80, weight: 1, step: 1 },
  fun: { label: '娱乐', short: '娱', max: 80, weight: 1, step: 1 },
  social: { label: '社交', short: '社', max: 80, weight: 1, step: 1 },
  knowledge: { label: '见识', short: '识', max: 10, weight: 20, step: 0.1 },
  fitness: { label: '体质', short: '体', max: 5, weight: 40, step: 0.05 },
};

const CAT_LABEL = {
  produce: '鲜蔬农产',
  food: '料理熟食',
  craft: '手作文创',
  writing: '写作出版',
  photo: '影像周边',
  music_media: '音像曲谱',
  art_print: '画作印品',
};

const ORIGIN_LABEL = {
  'home-grown': '自种',
  ranch: '自家牧场',
  'town-buy': '街坊',
  market: '早市',
};

const KIND_LABEL = {
  veg: '蔬菜',
  starch: '粮薯',
  fruit: '鲜果',
  herb: '香草',
  egg_dairy: '蛋奶',
  meat: '肉类',
  fish: '鲜鱼',
  craft_mat: '手作材料',
};

const DEFAULT_STALL_RULES = [
  {
    category: 'produce',
    label: '鲜蔬农产',
    requirement: '自家种植收成或养殖产出的肉蛋奶鱼入储物篮；未种养时 ≤20 元可按早市现批转卖（利润薄），>20 元或指定鲜蔬摊需自产农牧货',
    costFormula: '用自产蔬果肉蛋奶鱼仅扣 3 元/批打包保鲜费；现批进货另扣约定价 60%/份',
    energyNote: '扣 3–12 精力',
    examples: '香葱、蜜薯红薯、鲜鸡蛋、鲜牛奶、塘养鲜鱼',
  },
  {
    category: 'food',
    label: '料理熟食',
    requirement: '≤25 元家常小吃或使用已做好的「成品菜格」不限；>25 元现做需「厨师证 / 烹饪≥10 / 小烤箱 / 老小区及以上厨房」其一',
    costFormula: '先消耗成品菜格（整批仅 2 元打包保鲜费）；再耗储物篮原料（3 元/份油盐费）；无囤货早市现买原料（定价 38%/份，持厨师证 28%）',
    energyNote: '扣 4–18 精力',
    examples: '炭烤红薯、番茄鸡蛋汤、西红柿炖牛腩、鲜香菇滑鸡煲',
  },
  {
    category: 'writing',
    label: '写作出版',
    requirement: '≤25 元小书签/手抄单不限；>25 元需「见识≥15 / 文字≥10 / 二手笔记本电脑」其一',
    costFormula: '纸笔排版底费 8 元/批（有电脑降为 3 元，10 元以内小件 3 元）+ 印刷装帧费 25%–30%/份',
    energyNote: '耗心神：扣 6–22 精力',
    examples: '城市随笔集、手绘攻略册、手写诗签本',
  },
  {
    category: 'craft',
    label: '手作文创',
    requirement: '≤25 元小物不限；>25 元需「手作≥5 / 老式缝纫机」其一',
    costFormula: '毛线/陶土/布料/包装耗材费按定价 38%/份（手作≥20 或有缝纫机降至 30%）',
    energyNote: '扣 5–20 精力',
    examples: '陶土小摆件、拼微缩书屋、刺绣茶垫',
  },
  {
    category: 'photo',
    label: '影像周边',
    requirement: '≤15 元小贴纸/照片卡不限；>15 元需「二手胶片微单 / 影像≥10」其一',
    costFormula: '冲扫底费 6 元/批（10 元以内 3 元）+ 相纸冲印费 30%/份',
    energyNote: '扣 4–16 精力',
    examples: '胶片明信片、旅途风光画册、拍立得照片',
  },
  {
    category: 'music_media',
    label: '音像曲谱',
    requirement: '≤25 元乐谱小样不限（或有作品仓成品）；>25 元现制需「艺术熟练度 ≥ 5 / 任一音乐装备」其一',
    costFormula: '优先消耗声乐录编台/出工作品仓成品（仅 2 元包装费）；无囤货按定价 32%/份耗材母带费',
    energyNote: '扣 5–18 精力',
    examples: '民谣小样磁带、独奏谱集、黑胶典藏唱片、原声套盒',
  },
  {
    category: 'art_print',
    label: '画作印品',
    requirement: '≤25 元手绘明信片贴纸不限（或有作品仓成品）；>25 元现制需「艺术熟练度 ≥ 5 / 任一美术装备」其一',
    costFormula: '优先消耗丹青画案/出工作品仓成品（仅 2 元装裱袋费）；无囤货按定价 32%/份画材微喷费',
    energyNote: '扣 5–18 精力',
    examples: '手绘明信片、真丝团扇、插画志、框装主题油画、设定画集',
  },
];

function budgetOfPrice(price) {
  const p = Math.max(1, Math.min(999, Math.round(Number(price) || 1)));
  return p <= 150 ? p * 2 : Math.min(450, 300 + Math.round(Math.sqrt(p - 150) * 10));
}

function quantEffect(val, step, mode) {
  if (!Number.isFinite(val) || val <= 0) return 0;
  const u = mode === 'floor' ? Math.floor((val + 1e-9) / step) : Math.round(val / step);
  return Math.round(u * step * 100) / 100;
}

const NON_EDIBLE_STALL_CATEGORIES = new Set(['craft', 'photo', 'writing', 'music_media', 'art_print']);

function defaultEffects(price, category) {
  const b = budgetOfPrice(price);
  if (category && NON_EDIBLE_STALL_CATEGORIES.has(category)) {
    const fun = Math.min(40, Math.max(1, Math.round(b * 0.45)));
    const rem1 = Math.max(0, b - fun);
    const social = Math.min(25, rem1);
    const rem2 = Math.max(0, rem1 - social);
    const knowledge = Math.min(2, quantEffect(rem2 / 20, 0.1, 'floor'));
    const out = { fun };
    if (social > 0) out.social = social;
    if (knowledge > 0) out.knowledge = knowledge;
    return out;
  }
  const food = Math.min(80, Math.max(1, Math.round(b * 0.7)));
  const r1 = Math.max(0, b - food);
  const fun = Math.min(60, r1);
  const r2 = Math.max(0, r1 - fun);
  const energy = Math.min(60, r2);
  const r3 = Math.max(0, r2 - energy);
  const social = Math.min(60, r3);
  const out = { food };
  if (fun > 0) out.fun = fun;
  if (energy > 0) out.energy = energy;
  if (social > 0) out.social = social;
  return out;
}

function resolveStallEffects(effects, price, category) {
  if (!effects || typeof effects !== 'object') return defaultEffects(price, category);
  const picked = {};
  const origCost = {};
  let total = 0;
  for (const [k, r] of Object.entries(EFFECT_RULE)) {
    const raw = Number(effects[k]);
    if (!Number.isFinite(raw) || raw <= 0) continue;
    const v = Math.min(r.max, quantEffect(raw, r.step, 'round'));
    if (v <= 0) continue;
    picked[k] = v;
    origCost[k] = v * r.weight;
    total += origCost[k];
  }
  const keys = Object.keys(picked);
  if (!keys.length) return defaultEffects(price, category);
  const b = budgetOfPrice(price);
  if (total > b + 1e-6) {
    const ratio = b / total;
    let remain = b;
    for (const k of keys) {
      const r = EFFECT_RULE[k];
      const sc = Math.min(r.max, quantEffect(picked[k] * ratio, r.step, 'floor'));
      const af = quantEffect((remain + 1e-9) / r.weight, r.step, 'floor');
      const v = Math.max(0, Math.min(sc, af));
      if (v > 0) {
        picked[k] = v;
        remain = Math.max(0, Math.round((remain - v * r.weight) * 100) / 100);
      } else delete picked[k];
    }
    if (!Object.keys(picked).length && remain > 0) {
      const byPrio = [...keys].sort((a, z) => (origCost[z] || 0) - (origCost[a] || 0));
      for (const k of byPrio) {
        const r = EFFECT_RULE[k];
        if (remain + 1e-9 >= r.step * r.weight) {
          const v = Math.min(r.max, quantEffect((remain + 1e-9) / r.weight, r.step, 'floor'));
          if (v > 0) { picked[k] = v; break; }
        }
      }
    }
  }
  return Object.keys(picked).length ? picked : defaultEffects(price, category);
}

function fmtEffectsText(fx, compact = false) {
  if (!fx) return '';
  const parts = [];
  for (const [k, r] of Object.entries(EFFECT_RULE)) {
    const v = Number(Number(fx[k] || 0).toFixed(2));
    if (v > 0) parts.push(`${compact ? r.short : r.label}+${v}`);
  }
  return parts.join(compact ? ' ' : ' / ');
}

const STYLE_ID = 'life-panel-style-v210-reed';
function ensureStyle(root) {
  const doc = root.ownerDocument || document;
  if (doc.getElementById(STYLE_ID)) return;
  const s = doc.createElement('style');
  s.id = STYLE_ID;
  s.textContent = `
:root {
  --bg-canvas: #F4F6F1;
  --bg-card: #FCFDFB;
  --bg-subtle: #E9EFE5;
  --border-soft: #D3DEC9;
  --shadow-card: 0 2px 10px rgba(45, 62, 49, 0.06);
  --sticky-bg: linear-gradient(180deg, rgba(248, 250, 246, 0.98) 0%, rgba(235, 241, 232, 0.96) 100%);
  --featured-grad: linear-gradient(135deg, #FCFDFB 0%, var(--reed-gold-bg) 100%);
  --featured-card-grad: linear-gradient(180deg, #FCFDFB 0%, #FAF5E8 100%);

  --reed-primary: #56755B;
  --reed-soft: #E4EDE3;
  --reed-border: #B8CBB6;
  --reed-gold: #9A7434;
  --reed-gold-bg: #F7F1E1;
  --reed-gold-border: #DEC896;

  --text-primary: #27332A;
  --text-secondary: #546458;
  --text-muted: #7B8B7E;
  --text-on-accent: #FCFDFB;

  --cash-own: #9A7434;
  --cash-own-bg: #F7F1E1;
  --cash-allow: #3D757D;
  --cash-allow-bg: #E7F2F3;
  --cash-allow-border: #B5D2D6;
  --cash-whale: #2C5E8A;
  --cash-whale-bg: #EAF3FC;
  --cash-whale-border: #B7D4F0;

  --action-farm: #4B7F5C;
  --action-farm-hover: #3B684A;
  --action-farm-border: rgba(75, 127, 92, 0.45);
  --state-ok: #4F8260;
  --state-ok-text: #2B593A;
  --state-ok-bg: #EDF6F0;
  --state-ok-ready-bg: #F4FAF6;
  --state-ok-border: #BFE0CB;
  --state-warn: #C57B3E;
  --state-warn-bg: #FDF3EA;
  --state-warn-border: #F0CCA8;
  --state-danger: #B95454;
  --state-danger-text: #8C2F2F;
  --state-danger-bg: #FDF0F0;
  --state-danger-border: #F2BCBC;
  --state-fine-text: #25548B;
  --state-fine-bg: #EEF4FB;
  --state-fine-border: #BFD4EE;
  --exquisite-bg: #FDF3EA;
  --exquisite-border: #E9C28C;
  --exquisite-text: #8C4D10;
  --buff-bar-border: #EED6A5;
  --buff-bar-text: #7E5214;
  --mine-bubble-border: #BFDDEC;

  --sleep-text: #4C3B6E;
  --sleep-bg: #EDE9FE;
  --sleep-bar-bg: #F3EFFC;
  --sleep-border: #D8CFF7;
  --sleep-track: rgba(255, 255, 255, 0.85);
  --sleep-track-border: rgba(0, 0, 0, 0.06);
  --sleep-fill: linear-gradient(90deg, #7C68B8, #5B4B8A);

  --mood-cozy: #D88A4C;
  --mood-focus: #4B749F;
  --mood-pride: #B88B2B;
  --mood-fatigue: #84779C;
  --mood-gloom: #627B8E;

  --cat-errand-bg: #CCFBF1;
  --cat-errand-fg: #0F766E;
  --cat-produce-bg: #ECFDF5;
  --cat-produce-fg: #047857;
  --cat-food-bg: #FEF3C7;
  --cat-food-fg: #92400E;
  --cat-craft-bg: #F3E8FF;
  --cat-craft-fg: #6B21A8;
  --cat-writing-bg: #E0F2FE;
  --cat-writing-fg: #0369A1;
  --cat-photo-bg: #FCE7F3;
  --cat-photo-fg: #9D174D;
  --cat-music-bg: #EEF2FF;
  --cat-music-fg: #4338CA;
  --cat-art-bg: #FFF1F2;
  --cat-art-fg: #BE123C;
  --modal-backdrop: rgba(61, 52, 43, 0.45);
}

@media (prefers-color-scheme: dark) {
  :root:not([data-color-mode="light"]):not([style*="color-scheme: light"]):not([style*="color-scheme:light"]):not([data-theme="light"]) {
    --bg-canvas: #151916;
    --bg-card: #1D231E;
    --bg-subtle: #262E27;
    --border-soft: #364238;
    --shadow-card: 0 2px 12px rgba(0, 0, 0, 0.36);
    --sticky-bg: linear-gradient(180deg, rgba(29, 35, 30, 0.98) 0%, rgba(22, 27, 23, 0.96) 100%);
    --featured-grad: linear-gradient(135deg, #1D231E 0%, #2D2618 100%);
    --featured-card-grad: linear-gradient(180deg, #1D231E 0%, #282217 100%);

    --reed-primary: #7FA785;
    --reed-soft: #223024;
    --reed-border: #3E5942;
    --reed-gold: #D9B46F;
    --reed-gold-bg: #2D2618;
    --reed-gold-border: #635130;

    --text-primary: #E8EFE9;
    --text-secondary: #B2C2B5;
    --text-muted: #859889;
    --text-on-accent: #101611;

    --cash-own: #E0BA72;
    --cash-own-bg: #2D2618;
    --chip-yuan-fg: var(--cash-own);
    --cash-allow: #7CC2CC;
    --cash-allow-bg: #1B2C2F;
    --cash-allow-border: #34585E;
    --cash-whale: #89BFE8;
    --cash-whale-bg: #1B2A3A;
    --cash-whale-border: #355473;

    --action-farm: #5B996E;
    --action-farm-hover: #6DAE81;
    --action-farm-border: rgba(111, 178, 130, 0.52);
    --state-ok: #77B98C;
    --state-ok-text: #9ED5AE;
    --state-ok-bg: #1D2D21;
    --state-ok-ready-bg: #1E3123;
    --state-ok-border: #385E42;
    --state-warn: #E29B62;
    --state-warn-bg: #322417;
    --state-warn-border: #69492C;
    --state-danger: #E07D7D;
    --state-danger-text: #F2A2A2;
    --state-danger-bg: #331E1E;
    --state-danger-border: #6B3939;
    --state-fine-text: #93C5FD;
    --state-fine-bg: #1C293B;
    --state-fine-border: #354E6E;
    --exquisite-bg: #332516;
    --exquisite-border: #6F5129;
    --exquisite-text: #F4C380;
    --buff-bar-border: #614E2A;
    --buff-bar-text: #E5C17B;
    --mine-bubble-border: #345869;

    --sleep-text: #CFC3F7;
    --sleep-bg: #2A2440;
    --sleep-bar-bg: #262139;
    --sleep-border: #4D4273;
    --sleep-track: rgba(255, 255, 255, 0.14);
    --sleep-track-border: rgba(255, 255, 255, 0.14);
    --sleep-fill: linear-gradient(90deg, #9B88DE, #7965BD);

    --mood-cozy: #E39B62;
    --mood-focus: #739ECB;
    --mood-pride: #D9B04F;
    --mood-fatigue: #A89BC2;
    --mood-gloom: #88A2B8;

    --cat-errand-bg: #173632;
    --cat-errand-fg: #6EE7D8;
    --cat-produce-bg: #173426;
    --cat-produce-fg: #6EE7B7;
    --cat-food-bg: #382B14;
    --cat-food-fg: #FCD34D;
    --cat-craft-bg: #2E1F42;
    --cat-craft-fg: #D8B4FE;
    --cat-writing-bg: #182F42;
    --cat-writing-fg: #7DD3FC;
    --cat-photo-bg: #3C1C2E;
    --cat-photo-fg: #F9A8D4;
    --cat-music-bg: #202547;
    --cat-music-fg: #A5B4FC;
    --cat-art-bg: #3B1A22;
    --cat-art-fg: #FDA4AF;
    --modal-backdrop: rgba(8, 12, 9, 0.68);
  }
}

:root[data-color-mode="dark"],
:root[style*="color-scheme: dark"],
:root[style*="color-scheme:dark"],
:root[data-theme="dark"],
body.dark,
.dark {
  --bg-canvas: #151916;
  --bg-card: #1D231E;
  --bg-subtle: #262E27;
  --border-soft: #364238;
  --shadow-card: 0 2px 12px rgba(0, 0, 0, 0.36);
  --sticky-bg: linear-gradient(180deg, rgba(29, 35, 30, 0.98) 0%, rgba(22, 27, 23, 0.96) 100%);
  --featured-grad: linear-gradient(135deg, #1D231E 0%, #2D2618 100%);
  --featured-card-grad: linear-gradient(180deg, #1D231E 0%, #282217 100%);

  --reed-primary: #7FA785;
  --reed-soft: #223024;
  --reed-border: #3E5942;
  --reed-gold: #D9B46F;
  --reed-gold-bg: #2D2618;
  --reed-gold-border: #635130;

  --text-primary: #E8EFE9;
  --text-secondary: #B2C2B5;
  --text-muted: #859889;
  --text-on-accent: #101611;

  --cash-own: #E0BA72;
  --cash-own-bg: #2D2618;
  --chip-yuan-fg: var(--cash-own);
  --cash-allow: #7CC2CC;
  --cash-allow-bg: #1B2C2F;
  --cash-allow-border: #34585E;
  --cash-whale: #89BFE8;
  --cash-whale-bg: #1B2A3A;
  --cash-whale-border: #355473;

  --action-farm: #5B996E;
  --action-farm-hover: #6DAE81;
  --action-farm-border: rgba(111, 178, 130, 0.52);
  --state-ok: #77B98C;
  --state-ok-text: #9ED5AE;
  --state-ok-bg: #1D2D21;
  --state-ok-ready-bg: #1E3123;
  --state-ok-border: #385E42;
  --state-warn: #E29B62;
  --state-warn-bg: #322417;
  --state-warn-border: #69492C;
  --state-danger: #E07D7D;
  --state-danger-text: #F2A2A2;
  --state-danger-bg: #331E1E;
  --state-danger-border: #6B3939;
  --state-fine-text: #93C5FD;
  --state-fine-bg: #1C293B;
  --state-fine-border: #354E6E;
  --exquisite-bg: #332516;
  --exquisite-border: #6F5129;
  --exquisite-text: #F4C380;
  --buff-bar-border: #614E2A;
  --buff-bar-text: #E5C17B;
  --mine-bubble-border: #345869;

  --sleep-text: #CFC3F7;
  --sleep-bg: #2A2440;
  --sleep-bar-bg: #262139;
  --sleep-border: #4D4273;
  --sleep-track: rgba(255, 255, 255, 0.14);
  --sleep-track-border: rgba(255, 255, 255, 0.14);
  --sleep-fill: linear-gradient(90deg, #9B88DE, #7965BD);

  --mood-cozy: #E39B62;
  --mood-focus: #739ECB;
  --mood-pride: #D9B04F;
  --mood-fatigue: #A89BC2;
  --mood-gloom: #88A2B8;

  --cat-errand-bg: #173632;
  --cat-errand-fg: #6EE7D8;
  --cat-produce-bg: #173426;
  --cat-produce-fg: #6EE7B7;
  --cat-food-bg: #382B14;
  --cat-food-fg: #FCD34D;
  --cat-craft-bg: #2E1F42;
  --cat-craft-fg: #D8B4FE;
  --cat-writing-bg: #182F42;
  --cat-writing-fg: #7DD3FC;
  --cat-photo-bg: #3C1C2E;
  --cat-photo-fg: #F9A8D4;
  --cat-music-bg: #202547;
  --cat-music-fg: #A5B4FC;
  --cat-art-bg: #3B1A22;
  --cat-art-fg: #FDA4AF;
  --modal-backdrop: rgba(8, 12, 9, 0.68);
}

.lf {
  background: var(--bg-canvas);
  color: var(--text-primary);
  font: 14px/1.6 -apple-system, "Segoe UI", "Microsoft YaHei", sans-serif;
  padding: 10px 12px;
  border-radius: 14px;
  position: relative;
  overflow-x: clip;
  max-width: 100%;
}
.lf * { box-sizing: border-box; }
.lf [hidden], .lf-subpanel[hidden] { display: none !important; }
.lf .num, .lf-num { font-variant-numeric: tabular-nums; }

/* 吸顶芦苇色全局顶栏（左位置·中双账·右时段与状态） */
.lf-sticky-bar {
  position: sticky;
  top: 0;
  z-index: 20;
  background: var(--sticky-bg);
  border: 1px solid var(--reed-border);
  border-left: 3.5px solid var(--reed-primary);
  border-radius: 13px;
  padding: 11px 14px;
  margin-bottom: 11px;
  box-shadow: var(--shadow-card);
  display: flex;
  flex-direction: column;
  gap: 8px;
}
.lf-sticky-grid {
  display: grid;
  grid-template-columns: 1fr;
  gap: 8px;
  align-items: center;
}
@media (min-width: 620px) {
  .lf-sticky-grid {
    grid-template-columns: minmax(0, 1fr) auto auto;
    gap: 14px;
  }
}
.lf-head-loc {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 7px;
  min-width: 0;
}
.lf-sticky-status {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 7px;
  padding-top: 6px;
  border-top: 1px dashed var(--reed-border);
}
.lf-loc-pill {
  font-size: 13.5px;
  font-weight: 700;
  color: var(--text-primary);
  background: var(--bg-card);
  border: 1px solid var(--reed-border);
  border-radius: 999px;
  padding: 4px 12px;
  white-space: nowrap;
}
.lf-home-pill {
  font-size: 13px;
  font-weight: 600;
  color: var(--reed-gold);
  background: var(--reed-gold-bg);
  border: 1px solid var(--reed-gold-border);
  border-radius: 999px;
  padding: 4px 12px;
  white-space: nowrap;
}
.lf-head-meta {
  display: flex;
  align-items: center;
  gap: 8px;
  justify-content: flex-end;
  flex-wrap: wrap;
}
.lf-time-badge {
  font-size: 13px;
  font-weight: 650;
  color: var(--reed-primary);
  font-variant-numeric: tabular-nums;
  white-space: nowrap;
}
.lf-sleep-pill {
  font-size: 12px;
  font-weight: 650;
  color: var(--sleep-text);
  background: var(--sleep-bg);
  border: 1px solid var(--sleep-border);
  border-radius: 999px;
  padding: 3px 10px;
}
.lf-sleep-bar, .lf-act-bar {
  flex: 1 1 280px;
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 10px;
  padding: 5px 12px;
  border-radius: 999px;
  font-size: 12px;
  font-variant-numeric: tabular-nums;
}
.lf-sleep-bar { background: var(--sleep-bar-bg); border: 1px solid var(--sleep-border); color: var(--sleep-text); }
.lf-act-bar { background: var(--reed-soft); border: 1px solid var(--reed-border); color: var(--reed-primary); }
.lf-sleep-track { flex: 1 1 90px; min-width: 72px; height: 8px; border-radius: 999px; background: var(--sleep-track); border: 1px solid var(--sleep-track-border); overflow: hidden; }
.lf-sleep-fill { height: 100%; border-radius: 999px; background: var(--sleep-fill); transition: width .3s ease; }
.lf-act-fill { height: 100%; border-radius: 999px; background: linear-gradient(90deg, var(--reed-primary), var(--action-farm)); transition: width .3s ease; }
.lf-buff-pill {
  font-size: 12px;
  padding: 3px 10px;
  border-radius: 999px;
  background: var(--reed-gold-bg);
  border: 1px solid var(--reed-gold-border);
  color: var(--reed-gold);
  cursor: pointer;
}
.lf-cash-group { display: flex; align-items: center; gap: 8px; flex-wrap: wrap; }
.lf-cash-pill {
  font-size: 13.5px;
  font-weight: 700;
  font-variant-numeric: tabular-nums;
  padding: 5px 12px;
  border-radius: 999px;
  cursor: pointer;
  white-space: nowrap;
}
.lf-cash-pill.own { color: var(--cash-own); background: var(--cash-own-bg); border: 1px solid var(--reed-gold-border); }
.lf-cash-pill.allow { color: var(--cash-allow); background: var(--cash-allow-bg); border: 1px solid var(--cash-allow-border); }
.lf-cash-pill.whale { color: var(--cash-whale); background: var(--cash-whale-bg); border: 1px solid var(--cash-whale-border); display: inline-flex; align-items: center; gap: 4px; }
.lf-whale-ico { width: 14px; height: 14px; flex: 0 0 auto; display: inline-block; vertical-align: middle; }
.lf-stat.whale { border-color: var(--cash-whale-border); background: var(--cash-whale-bg); }
.lf-stat.whale .val { color: var(--cash-whale); }
.lf-buff-pop {
  background: var(--bg-card);
  border: 1px solid var(--reed-border);
  border-radius: 10px;
  padding: 10px 12px;
  margin-bottom: 10px;
  font-size: 13px;
  color: var(--text-secondary);
  box-shadow: var(--shadow-card);
}

/* 二级胶囊栏 */
.lf-subcaps {
  display: flex;
  gap: 8px;
  overflow-x: auto;
  padding: 3px 2px 9px;
  margin-bottom: 10px;
  border-bottom: 1px solid var(--border-soft);
  scrollbar-width: thin;
}
@media (max-width: 400px) {
  .lf-subcaps:has(> [data-sub-tab="library"]) {
    padding-inline-end: 14px;
    scroll-padding-inline-end: 14px;
    mask-image: linear-gradient(to left, transparent, #000 10px);
  }
}
.lf-subcap {
  flex: 0 0 auto;
  font: inherit;
  font-size: 13px;
  padding: 6px 14px;
  border-radius: 999px;
  border: 1px solid var(--border-soft);
  background: var(--bg-subtle);
  color: var(--text-secondary);
  cursor: pointer;
  white-space: nowrap;
}
.lf-subcap[data-on="1"] {
  background: var(--reed-primary);
  color: var(--text-on-accent);
  border-color: var(--reed-primary);
  font-weight: 650;
}
.lf-subcap.action-cap[data-on="1"] {
  background: var(--action-farm);
  border-color: var(--action-farm);
  color: var(--text-on-accent);
}

.lf-card {
  background: var(--bg-card);
  border: 1px solid var(--border-soft);
  border-radius: 13px;
  padding: 14px 16px;
  margin-bottom: 12px;
  box-shadow: var(--shadow-card);
  min-width: 0;
  max-width: 100%;
}
.lf-card.action-zone {
  border-color: var(--action-farm-border);
  border-left: 3.5px solid var(--action-farm);
}
[data-mod-slot="career_academy_extra"] { min-width: 0; overflow-wrap: anywhere; }
[data-mod-slot="career_academy_extra"] .lf-chip { white-space: normal; min-width: 0; box-sizing: border-box; }
[data-mod-id="dlc_career_shift"] p.lf-sec { padding-block: 5px; line-height: 1.7; }
[data-mod-id="dlc_career_shift"] h4 { margin: 14px 0 3px; padding-top: 10px; border-top: 1px solid var(--border-soft); }
.lf-shift-list { margin: 10px 0; padding: 10px 12px; border-radius: 12px; background: var(--bg-subtle); }
.lf-shift-list summary::after { content: '展开'; flex-shrink: 0; color: var(--text-secondary); font-size: 12px; }
.lf-shift-list[open] summary::after { content: '收起'; }
.lf-shift-row { margin-top: 8px; padding: 10px; border-radius: 9px; background: var(--bg-card); line-height: 1.65; font-size: 13px; }
.lf-shift-row[data-risk="1"] { border-inline-start: 3px solid var(--state-warn); background: var(--state-warn-bg); }
.lf-shift-row .lf-sec { margin: 4px 0; font-variant-numeric: tabular-nums; }
.lf-card h3 { font-size: 14.5px; font-weight: 700; color: var(--text-primary); margin: 0 0 9px; }
.lf-muted { color: var(--text-muted); font-size: 12.5px; margin: 0; }
.lf-sec { color: var(--text-secondary); font-size: 12.5px; margin: 0; line-height: 1.55; }
.lf-sub { color: var(--text-secondary); font-size: 13px; margin: 0 0 10px; line-height: 1.55; }
.lf-subh { font-size: 12.5px; font-weight: 650; color: var(--text-primary); margin: 9px 0 6px; }
.lf-note-line { margin: 9px 0 0; font-size: 12px; color: var(--text-muted); line-height: 1.6; }
.lf-hero-chips { display: flex; flex-wrap: wrap; gap: 6px; margin-bottom: 9px; }
.lf-ver { font-size: 11.5px; color: var(--text-muted); }
.lf-ver[data-new="1"] { padding: 2px 8px; border-radius: 999px; background: var(--state-danger-bg); color: var(--state-danger); border: 1px solid var(--state-danger-border); font-weight: 650; }
.lf-tag { font-size: 11.5px; padding: 2px 8px; border-radius: 999px; background: var(--bg-subtle); color: var(--text-secondary); border: 1px solid var(--border-soft); }
.lf-tag.hub { background: var(--cash-allow-bg); color: var(--cash-allow); border-color: var(--cash-allow-border); font-weight: 650; }
.lf-hub-self { margin: 0 0 8px; padding: 7px 10px; border-radius: 8px; background: var(--bg-canvas); border: 1px solid var(--border-soft); display: flex; align-items: center; gap: 8px; flex-wrap: wrap; }

.lf-grid2 { display: grid; grid-template-columns: 1fr; gap: 12px; margin-bottom: 12px; }
.lf-grid3 { display: grid; grid-template-columns: repeat(auto-fill, minmax(min(185px, 100%), 1fr)); gap: 9px; }
.lf-grid2 > *, .lf-grid3 > *, .lf-plots > * { min-width: 0; }
.lf-cabinet-grid { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 9px; }
@media (min-width: 560px) {
  .lf-grid2 { grid-template-columns: repeat(2, minmax(0, 1fr)); }
  .lf-cabinet-grid { grid-template-columns: repeat(3, minmax(0, 1fr)); }
}

.lf-note { margin: 0 0 10px; padding: 9px 13px; border-radius: 10px; background: var(--reed-gold-bg); border: 1px solid var(--reed-gold-border); color: var(--reed-gold); font-size: 12.5px; line-height: 1.55; }
.lf-alert { margin: 0 0 10px; padding: 10px 13px; border-radius: 10px; background: var(--state-danger-bg); border: 1px solid var(--state-danger-border); border-left: 3.5px solid var(--state-danger); color: var(--state-danger-text); font-size: 12.5px; line-height: 1.55; }
.lf-alert .t { font-weight: 700; margin-bottom: 2px; font-size: 12px; }
.lf-action-banner {
  background: var(--reed-soft);
  border: 1px solid var(--reed-border);
  border-left: 3.5px solid var(--action-farm);
  border-radius: 10px;
  padding: 9px 12px;
  margin-bottom: 10px;
  font-size: 12.5px;
  color: var(--state-ok-text);
  font-weight: 600;
}
.lf-guide-box {
  background: var(--bg-subtle);
  border: 1px solid var(--border-soft);
  border-radius: 10px;
  padding: 9px 12px;
  margin-bottom: 10px;
  font-size: 12.5px;
  line-height: 1.6;
  color: var(--text-secondary);
}
.lf-guide-box ul { margin: 5px 0 0 18px; padding: 0; }

/* 城市特色突出高亮样式 */
.lf-city-featured-box {
  background: var(--featured-grad);
  border: 1px solid var(--reed-gold-border);
  border-left: 4px solid var(--reed-gold);
}
.lf-job-card.city-featured,
.lf-studio-card.city-featured {
  border: 1.5px solid var(--reed-gold-border);
  border-left: 3.5px solid var(--reed-gold);
  background: var(--featured-card-grad);
}
.lf-chip.city {
  background: var(--reed-gold-bg);
  border-color: var(--reed-gold-border);
  color: var(--reed-gold);
  font-weight: 700;
}

/* 进度条与五条/五维 */
.lf-vital { display: flex; align-items: center; gap: 10px; margin-bottom: 8px; }
.lf-vital:last-child { margin-bottom: 0; }
.lf-vital .k { flex: 0 0 auto; min-width: 46px; white-space: nowrap; flex-shrink: 0; font-size: 12.5px; color: var(--text-primary); font-weight: 600; }
.lf-vital .track { flex: 1 1 auto; height: 9px; border-radius: 999px; background: var(--bg-subtle); overflow: hidden; }
.lf-vital .fill { height: 100%; border-radius: 999px; transition: width .3s ease; }
.lf-vital .n { flex: 0 0 auto; min-width: 36px; white-space: nowrap; text-align: right; font-size: 12.5px; font-variant-numeric: tabular-nums; color: var(--text-secondary); }
.lf-vital.low .k, .lf-vital.low .n { color: var(--state-danger); font-weight: 700; }

/* UI V2.2：轻量吸顶条、页脚、汇总帮助抽屉、新玩法红点、紧凑陈列卡与空闲栏位条 */
.lf-sticky-line { display: flex; flex-wrap: wrap; align-items: center; justify-content: space-between; gap: 6px 10px; font-size: 12.5px; color: var(--text-primary); }
.lf-sticky-segs { display: flex; flex-wrap: wrap; align-items: center; gap: 4px 8px; min-width: 0; }
.lf-sticky-sep { color: var(--border-soft); user-select: none; }
.lf-sticky-seg { display: inline-flex; align-items: center; gap: 4px; white-space: nowrap; font-variant-numeric: tabular-nums; }
.lf-sticky-btn { border: 1px solid transparent; background: transparent; color: inherit; font: inherit; padding: 1px 6px; border-radius: 999px; cursor: pointer; display: inline-flex; align-items: center; gap: 4px; white-space: nowrap; }
.lf-sticky-btn:hover { background: var(--bg-subtle); border-color: var(--border-soft); }
.lf-sticky-actions { display: inline-flex; align-items: center; gap: 6px; flex: 0 0 auto; }
.lf-guide-trigger { position: relative; border: 1px solid var(--reed-border); background: var(--bg-card); color: var(--reed-primary); font-size: 12px; font-weight: 600; padding: 2px 9px; border-radius: 999px; cursor: pointer; white-space: nowrap; flex: 0 0 auto; }
.lf-guide-trigger:hover { background: var(--reed-soft); }
.lf-full-guide-trigger { border-color: var(--cash-allow-border); color: var(--cash-allow); }
.lf-full-guide-trigger:hover { background: var(--cash-allow-bg); }
@media (max-width: 660px) {
  .lf-sticky-line { gap: 4px 6px; }
  .lf-sticky-actions { gap: 4px; }
  .lf-guide-trigger { padding: 2px 7px; font-size: 11.5px; }
}
.lf-unread-dot { display: inline-block; width: 6px; height: 6px; border-radius: 50%; background: var(--state-danger); margin-left: 4px; vertical-align: middle; }
.lf-sub-bar { display: flex; align-items: center; justify-content: space-between; gap: 8px; margin-bottom: 10px; }
.lf-sub-bar > :first-child { flex: 1 1 auto; min-width: 0; }
.lf-sec-help-btn { flex: 0 0 auto; width: 24px; height: 24px; border-radius: 999px; border: 1px solid var(--border-soft); background: var(--bg-card); color: var(--text-secondary); font-size: 12.5px; font-weight: 700; display: inline-flex; align-items: center; justify-content: center; cursor: pointer; user-select: none; }
.lf-sec-help-btn:hover { border-color: var(--reed-primary); color: var(--reed-primary); background: var(--reed-soft); }
.lf-help-drawer-wrap { display: grid; grid-template-columns: 1fr; gap: 10px; }
@media (min-width: 600px) { .lf-help-drawer-wrap { grid-template-columns: 170px minmax(0, 1fr); } }
.lf-help-dir { display: flex; flex-direction: column; gap: 4px; max-height: 55vh; overflow-y: auto; border-right: 1px dashed var(--border-soft); padding-right: 8px; }
@media (max-width: 599px) { .lf-help-dir { flex-direction: row; flex-wrap: wrap; border-right: none; border-bottom: 1px dashed var(--border-soft); padding: 0 0 8px 0; max-height: 140px; } }
.lf-help-dir-item { text-align: left; border: 1px solid transparent; background: transparent; color: var(--text-secondary); font-size: 12px; padding: 4px 8px; border-radius: 8px; cursor: pointer; }
.lf-help-dir-item[data-active="1"], .lf-help-dir-item:hover { background: var(--reed-soft); border-color: var(--reed-border); color: var(--text-primary); font-weight: 600; }
.lf-panel-footer { margin-top: 14px; padding-top: 8px; border-top: 1px dashed var(--border-soft); display: flex; align-items: center; justify-content: space-between; gap: 8px; font-size: 11.5px; color: var(--text-muted); }
.lf-festival-preview { display: flex; align-items: center; justify-content: space-between; flex-wrap: wrap; gap: 8px; padding: 7px 12px; border-radius: 10px; background: var(--reed-soft); border: 1px solid var(--reed-border); font-size: 12.5px; color: var(--text-secondary); margin-bottom: 10px; }
.lf-atlas {
  --atlas-line: var(--line, var(--border-soft));
  --atlas-ink: var(--ink, var(--text-primary));
  --atlas-sub: var(--ink-soft, var(--text-secondary));
  --atlas-mark: var(--accent, var(--reed-primary));
  background: var(--sheet, var(--bg-card));
  border: 1px solid var(--atlas-line);
  border-radius: 11px;
  margin-bottom: 12px;
  color: var(--atlas-ink);
  font-size: 13px;
  overflow-wrap: anywhere;
  font-variant-numeric: tabular-nums;
}
.lf-atlas summary {
  cursor: pointer;
  list-style: none;
  display: grid;
  grid-template-columns: minmax(0, 1fr) auto;
  align-items: center;
  gap: 4px 10px;
  padding: 10px 12px;
  border-radius: 9px;
}
.lf-atlas summary::-webkit-details-marker { display: none; }
.lf-atlas summary::after {
  content: '';
  grid-column: 2;
  grid-row: 1;
  width: 7px;
  height: 7px;
  border-bottom: 2px solid var(--atlas-mark);
  border-right: 2px solid var(--atlas-mark);
  transform: rotate(45deg);
  margin: 0 3px 4px;
}
.lf-atlas[open] > summary::after, .lf-atlas details[open] > summary::after { transform: rotate(225deg); margin: 4px 3px 0; }
.lf-atlas > summary, .lf-atlas summary:hover, .lf-atlas details[open] > summary { background: var(--sheet-2, var(--reed-soft)); }
.lf-atlas summary:focus-visible { outline: 2px solid var(--atlas-mark); outline-offset: -2px; }
.lf-atlas details { border-top: 1px solid var(--atlas-line); }
.lf-atlas-line { grid-column: 1; display: flex; flex-wrap: wrap; gap: 3px 10px; align-items: center; }
.lf-atlas-meta { grid-column: 1 / -1; font-size: 12px; color: var(--atlas-sub); }
.lf-atlas-caption { padding: 6px 12px; }
.lf-atlas-count { color: var(--atlas-sub); white-space: nowrap; font-size: 12px; }
.lf-atlas .lf-grid2 { padding: 8px; gap: 8px; margin: 0; }
.lf-atlas .lf-studio-card { border-color: var(--atlas-line); background: var(--paper, var(--bg-canvas)); }
.lf-atlas .lf-ing, .lf-atlas .lf-chips > *, .lf-atlas-line > * { min-width: 0; max-width: 100%; }
.lf-atlas .lf-ing-src { color: var(--atlas-sub); }
.lf-atlas-need { color: var(--warn, var(--state-warn)); font-size: 12px; }
@media (max-width: 400px) {
  .lf-atlas summary { padding: 9px; }
  .lf-atlas .lf-grid2 { padding: 5px; }
  .lf-atlas .lf-studio-card { padding: 8px; }
}
.lf-buff-toggle { border: 1px solid var(--reed-border); background: var(--reed-soft); color: var(--state-ok-text); font-size: 12px; padding: 2px 9px; border-radius: 999px; cursor: pointer; white-space: nowrap; }
.lf-hero-job { display: flex; flex-wrap: wrap; align-items: center; justify-content: space-between; gap: 10px; padding: 12px 14px; border-radius: 12px; background: var(--featured-grad); border: 1px solid var(--reed-border); margin-bottom: 10px; }
.lf-career-top-grid { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 10px; margin-bottom: 10px; align-items: stretch; }
.lf-career-top-grid > .lf-cycle-card, .lf-career-top-grid > .lf-leave-card { margin-bottom: 0; min-width: 0; }
@media (max-width: 719px) { .lf-career-top-grid { grid-template-columns: minmax(0, 1fr); } }
.lf-cycle-card { border: 1px solid var(--border-soft); border-radius: 12px; background: var(--bg-card); padding: 10px 12px; margin-bottom: 10px; }
.lf-leave-card { border: 1px solid var(--border-soft); border-radius: 12px; background: var(--bg-card); padding: 10px 12px; margin-bottom: 10px; display: flex; flex-direction: column; gap: 7px; min-width: 0; }
.lf-leave-head { display: flex; align-items: center; justify-content: space-between; gap: 8px; flex-wrap: wrap; }
.lf-leave-title { font-size: 13.5px; font-weight: 700; color: var(--text-primary); }
.lf-leave-row { display: flex; align-items: center; gap: 8px; min-width: 0; }
.lf-leave-k, .lf-leave-n { flex: 0 0 auto; white-space: nowrap; flex-shrink: 0; font-size: 12px; font-variant-numeric: tabular-nums; }
.lf-leave-k { font-weight: 650; color: var(--text-primary); }
.lf-leave-n { color: var(--text-secondary); }
.lf-leave-track { flex: 1 1 auto; min-width: 44px; height: 8px; border-radius: 999px; background: var(--bg-subtle); overflow: hidden; }
.lf-leave-fill { height: 100%; border-radius: 999px; background: var(--reed-primary); transition: width .25s ease; }
.lf-leave-note { font-size: 12px; color: var(--text-secondary); line-height: 1.45; min-width: 0; overflow-wrap: anywhere; }
.lf-leave-boost { font-size: 11.5px; color: var(--state-ok-text); background: var(--reed-soft); border: 1px solid var(--reed-border); border-radius: 8px; padding: 4px 8px; line-height: 1.4; min-width: 0; overflow-wrap: anywhere; }
.lf-leave-chips { display: flex; flex-wrap: wrap; align-items: center; gap: 5px; min-width: 0; }
.lf-leave-chips-k { font-size: 11.5px; color: var(--text-muted); flex: 0 0 auto; white-space: nowrap; flex-shrink: 0; }
.lf-cycle-head { display: flex; align-items: center; justify-content: space-between; gap: 8px; flex-wrap: wrap; margin-bottom: 8px; }
.lf-cycle-head-title { font-size: 13.5px; font-weight: 700; color: var(--text-primary); }
.lf-cycle-head-sub { font-size: 11.5px; color: var(--text-muted); white-space: nowrap; }
.lf-cycle-grid { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 8px; }
.lf-cycle-grid[data-single="1"] { grid-template-columns: minmax(0, 1fr); }
@media (max-width: 719px) { .lf-cycle-grid { grid-template-columns: minmax(0, 1fr); } }
.lf-cycle-item { border: 1px solid var(--border-soft); border-radius: 10px; padding: 9px 11px; background: var(--bg-canvas); display: flex; flex-direction: column; gap: 6px; min-width: 0; }
.lf-cycle-item.last-day { border-color: var(--state-warn-border); background: var(--state-warn-bg); }
.lf-cycle-row1 { display: flex; align-items: center; justify-content: space-between; gap: 6px; flex-wrap: wrap; min-width: 0; }
.lf-cycle-title-wrap { display: inline-flex; align-items: center; gap: 6px; flex-wrap: wrap; min-width: 0; max-width: 100%; }
.lf-cycle-name { font-size: 13px; font-weight: 700; color: var(--text-primary); min-width: 0; overflow-wrap: anywhere; }
.lf-cycle-badge { font-weight: 700; max-width: 100%; overflow-wrap: anywhere; }
.lf-cycle-row2 { display: flex; align-items: center; gap: 8px; min-width: 0; }
.lf-cycle-k, .lf-cycle-n { flex: 0 0 auto; white-space: nowrap; flex-shrink: 0; font-size: 12px; font-variant-numeric: tabular-nums; }
.lf-cycle-k { font-weight: 650; color: var(--text-primary); }
.lf-cycle-n { color: var(--text-secondary); }
.lf-cycle-track { flex: 1 1 auto; min-width: 44px; height: 8px; border-radius: 999px; background: var(--bg-subtle); overflow: hidden; }
.lf-cycle-fill { height: 100%; border-radius: 999px; background: var(--reed-primary); transition: width .25s ease; }
.lf-cycle-item.last-day .lf-cycle-fill { background: var(--state-warn); }
.lf-cycle-row3 { font-size: 12px; color: var(--text-secondary); line-height: 1.4; min-width: 0; overflow-wrap: anywhere; }
.lf-cycle-award { padding: 7px 10px; border-radius: 9px; background: var(--state-ok-ready-bg); border: 1px solid var(--state-ok-border); color: var(--state-ok-text); font-size: 12.5px; line-height: 1.45; margin-bottom: 8px; min-width: 0; overflow-wrap: anywhere; }
.lf-cycle-award:last-child { margin-bottom: 0; }
.lf-cycle-empty { font-size: 12.5px; color: var(--text-secondary); line-height: 1.45; min-width: 0; overflow-wrap: anywhere; }
.lf-cycle-more { margin-top: 8px; padding-top: 7px; border-top: 1px dashed var(--border-soft); }
.lf-cycle-more .lf-cycle-grid { margin-top: 8px; }
.lf-display-empty-grid { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 8px; }
@media (max-width: 520px) { .lf-display-empty-grid { grid-template-columns: 1fr; } }
.lf-display-empty-card { padding: 10px 12px; border-radius: 10px; background: var(--bg-subtle); border: 1px dashed var(--border-soft); font-size: 12px; color: var(--text-secondary); display: flex; flex-direction: column; gap: 4px; }
.lf-room-slot.empty { border-style: dashed; background: var(--bg-subtle); text-align: center; }
.lf-idle-pens-bar { display: flex; flex-wrap: wrap; align-items: center; gap: 8px; margin-top: 8px; padding: 8px 10px; border-radius: 10px; background: var(--bg-subtle); border: 1px dashed var(--border-soft); font-size: 12px; }
.lf-lock-btn { border: 1px solid var(--border-soft); background: var(--bg-canvas); color: var(--text-secondary); border-radius: 999px; padding: 1px 7px; font-size: 11.5px; cursor: pointer; white-space: nowrap; flex-shrink: 0; }
.lf-lock-btn[data-locked="1"] { background: var(--state-warn-bg); border-color: var(--state-warn-border); color: var(--state-warn); font-weight: 600; }
.lf-guide-list { display: flex; flex-direction: column; gap: 8px; }
.lf-guide-item { border: 1px solid var(--border-soft); border-radius: 10px; padding: 9px 11px; background: var(--bg-canvas); display: flex; flex-direction: column; gap: 4px; }
.lf-guide-item-head { display: flex; align-items: center; justify-content: space-between; gap: 8px; flex-wrap: wrap; }
.lf-guide-say { font-size: 12px; color: var(--reed-primary); background: var(--reed-soft); padding: 2px 7px; border-radius: 6px; }
.lf-obs-foot { margin-top: 10px; font-size: 12px; color: var(--text-muted); text-align: center; }

.lf-chips { display: flex; flex-wrap: wrap; gap: 6px; }
.lf-chip { font-size: 12px; padding: 3px 9px; border-radius: 999px; background: var(--bg-subtle); border: 1px solid var(--border-soft); color: var(--text-secondary); font-variant-numeric: tabular-nums; }
.lf-chips .lf-chip, .lf-form-row .lf-chip { max-width: 100%; overflow-wrap: anywhere; word-break: break-word; }
.lf-move .lf-chip, .lf-vital .lf-chip { white-space: nowrap; flex: 0 0 auto; }
.lf-chip.good { background: var(--reed-soft); border-color: var(--reed-border); color: var(--state-ok-text); }
.lf-chip.warn { background: var(--state-warn-bg); border-color: var(--state-warn-border); color: var(--state-warn); }
.lf-chip.bad { background: var(--state-danger-bg); border-color: var(--state-danger-border); color: var(--state-danger); }
.lf-chip.info { background: var(--cash-allow-bg); border-color: var(--cash-allow-border); color: var(--cash-allow); }
.lf-chip.own { background: var(--cash-own-bg); border-color: var(--reed-gold-border); color: var(--chip-yuan-fg); }
.lf-chip.whale { background: var(--cash-whale-bg); border-color: var(--cash-whale-border); color: var(--cash-whale); white-space: nowrap; flex-shrink: 0; }
[data-mod-slot="career_academy_extra"] .lf-shift-row .lf-chip { white-space: nowrap; flex-shrink: 0; }
.lf-shift-head { display: flex; align-items: center; gap: 6px; flex-wrap: wrap; }

/* 工具与专业装备分组卡片 */
.lf-gear-groups { display: flex; flex-direction: column; gap: 10px; }
.lf-gear-group { display: flex; flex-direction: column; gap: 6px; }
.lf-gear-ghead { font-size: 12px; font-weight: 650; color: var(--text-secondary); display: flex; align-items: center; justify-content: space-between; }
.lf-gear-grid { display: grid; grid-template-columns: repeat(auto-fill, minmax(215px, 1fr)); gap: 7px; }
.lf-gear-card { border: 1px solid var(--border-soft); border-radius: 9px; padding: 8px 10px; background: var(--bg-canvas); display: flex; flex-direction: column; gap: 4px; }
.lf-gear-card.owned { border-color: var(--state-ok-border); background: var(--state-ok-bg); }
.lf-gear-card.maint { border-color: var(--state-danger-border); background: var(--state-danger-bg); }
.lf-gear-top { display: flex; align-items: flex-start; justify-content: space-between; gap: 6px; }
.lf-gear-nm { font-size: 12.5px; font-weight: 650; color: var(--text-primary); line-height: 1.35; }

.lf-stats { display: grid; grid-template-columns: repeat(auto-fit, minmax(135px, 1fr)); gap: 9px; }
.lf-stat { padding: 9px 11px; border: 1px solid var(--border-soft); border-radius: 10px; background: var(--bg-canvas); }
.lf-stat .lab { font-size: 11.5px; color: var(--text-muted); display: block; margin-bottom: 3px; }
.lf-stat .val { font-size: 15px; font-weight: 700; color: var(--text-primary); font-variant-numeric: tabular-nums; }
.lf-stat .sub2 { font-size: 11.5px; color: var(--text-secondary); margin-top: 3px; }
.lf-stat.own .val { color: var(--cash-own); }
.lf-stat.allow .val { color: var(--cash-allow); }

details.lf-fold summary { list-style: none; cursor: pointer; display: flex; justify-content: space-between; align-items: center; gap: 8px; font-size: 13px; font-weight: 650; color: var(--text-primary); }
details.lf-fold summary::-webkit-details-marker { display: none; }
details.lf-fold summary .hint { font-size: 12px; font-weight: 400; color: var(--text-muted); }
details.lf-fold[open] summary { margin-bottom: 10px; padding-bottom: 8px; border-bottom: 1px dashed var(--border-soft); }

/* 按钮分级：普通查看 vs --action-farm 面板可操作按钮（农牧代劳、市集下架与高级摊位等） */
.lf-btn { font: inherit; font-size: 13px; padding: 5px 12px; border-radius: 8px; border: 1px solid var(--border-soft); background: var(--bg-card); color: var(--text-primary); cursor: pointer; text-decoration: none; display: inline-block; }
.lf-btn:hover:not(:disabled) { background: var(--bg-subtle); }
.lf-btn:disabled { opacity: .52; cursor: not-allowed; }
.lf-btn.sm { font-size: 12px; padding: 4px 10px; }
.lf-btn.primary { border-color: var(--cash-allow-border); background: var(--cash-allow-bg); color: var(--cash-allow); font-weight: 650; }
.lf-btn.farm-act { border-color: var(--action-farm); background: var(--action-farm); color: var(--text-on-accent); font-weight: 650; }
.lf-btn.farm-act:hover:not(:disabled) { background: var(--action-farm-hover); }
.lf-btn.danger { border-color: var(--state-danger-border); background: var(--state-danger-bg); color: var(--state-danger); }

.lf-tabs { display: flex; flex-wrap: wrap; gap: 6px; margin-bottom: 9px; }
.lf-tab[data-on="1"] { border-color: var(--reed-primary); background: var(--reed-primary); color: var(--text-on-accent); font-weight: 650; }
.lf-mkt-head { display: flex; align-items: center; justify-content: space-between; gap: 10px; flex-wrap: wrap; margin-bottom: 8px; }
.lf-mkt-head h3 { margin: 0; }
.lf-subsec { margin-top: 11px; padding-top: 10px; border-top: 1px dashed var(--border-soft); }
.lf-skill-grid { display: grid; grid-template-columns: repeat(auto-fill, minmax(126px, 1fr)); gap: 7px; margin-top: 6px; }
.lf-skill-cell { padding: 6px 10px; border-radius: 9px; border: 1px solid var(--border-soft); background: var(--bg-canvas); display: flex; justify-content: space-between; align-items: center; gap: 6px; font-size: 12px; font-variant-numeric: tabular-nums; }
.lf-skill-cell.active { border-color: var(--reed-border); background: var(--reed-soft); color: var(--reed-primary); font-weight: 650; }
.lf-craft-head { display: flex; align-items: center; justify-content: space-between; gap: 8px; flex-wrap: wrap; margin-bottom: 7px; }
.lf-craft-matrix { display: grid; grid-template-columns: repeat(5, minmax(0, 1fr)); gap: 7px; margin-top: 4px; }
.lf-craft-tile { appearance: none; font: inherit; text-align: left; padding: 7px 9px 6px; border-radius: 10px; border: 1px solid var(--border-soft); background: var(--bg-canvas); color: var(--text-primary); cursor: pointer; display: flex; flex-direction: column; gap: 3px; min-width: 0; transition: border-color .12s, background .12s; }
.lf-craft-tile:hover { border-color: var(--reed-border); background: var(--bg-subtle); }
.lf-craft-tile[data-on="1"] { border-color: var(--reed-primary); background: var(--reed-soft); }
.lf-craft-tile-top { display: flex; align-items: center; justify-content: space-between; gap: 4px; min-width: 0; }
.lf-craft-tile-nm { font-size: 12.5px; font-weight: 650; white-space: nowrap; flex-shrink: 0; }
.lf-craft-tile-cnt { font-size: 10.5px; padding: 1px 5px; border-radius: 999px; background: var(--bg-subtle); color: var(--text-secondary); white-space: nowrap; flex-shrink: 0; font-variant-numeric: tabular-nums; }
.lf-craft-tile[data-on="1"] .lf-craft-tile-cnt { background: var(--reed-primary); color: var(--text-on-accent); }
.lf-craft-tile-sub { font-size: 11px; color: var(--text-secondary); white-space: nowrap; overflow: hidden; text-overflow: ellipsis; font-variant-numeric: tabular-nums; }
.lf-craft-bar { width: 100%; height: 3px; border-radius: 999px; background: var(--bg-subtle); overflow: hidden; margin-top: 2px; }
.lf-craft-bar > i { display: block; height: 100%; border-radius: 999px; background: var(--reed-primary); }
.lf-career-filter-bar { display: flex; flex-wrap: wrap; align-items: center; justify-content: space-between; gap: 8px; margin: 10px 0 9px; padding: 7px 9px; border-radius: 10px; border: 1px solid var(--border-soft); background: var(--bg-canvas); }
.lf-seg-group { display: inline-flex; flex-wrap: wrap; gap: 4px; align-items: center; max-width: 100%; }
.lf-seg-btn { appearance: none; font: inherit; font-size: 12px; padding: 4px 9px; border-radius: 999px; border: 1px solid var(--border-soft); background: var(--bg-card); color: var(--text-secondary); cursor: pointer; white-space: nowrap; flex-shrink: 0; }
.lf-seg-btn:hover { background: var(--bg-subtle); color: var(--text-primary); }
.lf-seg-btn[data-on="1"] { border-color: var(--reed-primary); background: var(--reed-primary); color: var(--text-on-accent); font-weight: 650; }
.lf-filter-right { display: flex; flex-wrap: wrap; align-items: center; gap: 6px; max-width: 100%; }
.lf-filter-right .lf-select { font-size: 12px; padding: 4px 8px; min-width: 0; max-width: 100%; }
.lf-job-card { border: 1px solid var(--border-soft); border-radius: 10px; padding: 9px 11px; background: var(--bg-canvas); display: flex; flex-direction: column; gap: 5px; cursor: pointer; transition: border-color .12s, background .12s; min-width: 0; }
.lf-job-card:hover { border-color: var(--reed-border); }
.lf-job-card.blocked { opacity: .9; }
.lf-job-card.expanded { border-color: var(--reed-primary); background: var(--bg-card); }
.lf-wage { min-width: 0; overflow-wrap: anywhere; font-variant-numeric: tabular-nums; }
.lf-hero-job .lf-wage { flex-basis: 100%; padding-top: 7px; border-top: 1px solid var(--border-soft); }
.lf-job-row1 { display: flex; align-items: center; justify-content: space-between; gap: 6px; min-width: 0; }
.lf-job-title-wrap { display: flex; align-items: center; gap: 5px; flex-wrap: wrap; min-width: 0; flex: 1 1 auto; }
.lf-job-title { font-size: 13px; font-weight: 650; color: var(--text-primary); word-break: break-word; }
.lf-job-pay { font-size: 13px; font-weight: 700; color: var(--reed-primary); white-space: nowrap; flex-shrink: 0; font-variant-numeric: tabular-nums; }
.lf-job-row2 { display: flex; align-items: center; gap: 6px; flex-wrap: wrap; font-size: 11.5px; color: var(--text-secondary); font-variant-numeric: tabular-nums; }
.lf-job-row3 { font-size: 11.5px; line-height: 1.45; display: flex; align-items: center; justify-content: space-between; gap: 6px; }
.lf-job-row3.ok { color: var(--state-ok-text); }
.lf-job-row3.gap { color: var(--state-warn); }
.lf-job-chev { font-size: 11px; color: var(--text-muted); white-space: nowrap; flex-shrink: 0; }
.lf-job-detail { margin-top: 4px; padding-top: 7px; border-top: 1px dashed var(--border-soft); display: flex; flex-direction: column; gap: 6px; font-size: 11.5px; color: var(--text-secondary); }
.lf-job-req-list { display: flex; flex-direction: column; gap: 4px; }
.lf-job-req-row { display: flex; align-items: baseline; justify-content: space-between; gap: 8px; font-variant-numeric: tabular-nums; }
.lf-job-req-row .ok { color: var(--state-ok-text); white-space: nowrap; flex-shrink: 0; }
.lf-job-req-row .miss { color: var(--state-warn); white-space: nowrap; flex-shrink: 0; }
.lf-job-compare { padding: 6px 8px; border-radius: 8px; border: 1px solid var(--border-soft); background: var(--bg-subtle); font-size: 11.5px; line-height: 1.55; color: var(--text-primary); }
.lf-empty-recovery { padding: 14px 12px; border-radius: 10px; border: 1px dashed var(--border-soft); background: var(--bg-canvas); display: flex; flex-direction: column; gap: 8px; align-items: flex-start; }
.lf-readonly-foot { margin: 10px 2px 2px; font-size: 12px; color: var(--text-muted); line-height: 1.5; }
.lf-chip { white-space: nowrap; flex-shrink: 0; }
[data-lf-card="schedule-today"] .lf-chip { white-space: normal; min-width: 0; max-width: 100%; box-sizing: border-box; overflow-wrap: anywhere; border-radius: 12px; }
[data-now-schedule-sec] .lf-note-line.lf-chip { white-space: normal; overflow-wrap: anywhere; }
@media (max-width: 899px) {
  .lf-craft-matrix { grid-template-columns: repeat(3, minmax(0, 1fr)); }
}
@media (max-width: 480px) {
  .lf-craft-matrix { grid-template-columns: repeat(2, minmax(0, 1fr)); }
  .lf-career-filter-bar { padding: 6px 7px; }
}

/* 公告条、职业/工坊/农牧卡 */
.lf-town { min-width: 0; margin-bottom: 10px; color: var(--text-primary); border: 1px solid var(--reed-border); background: var(--bg-card); border-radius: 12px; overflow-wrap: anywhere; font-size: 13px; line-height: 1.6; }
.lf-town > summary { padding: 10px 14px; background: var(--reed-soft); border-radius: 11px; cursor: pointer; }
.lf-town[open] > summary { border-radius: 11px 11px 0 0; }
.lf-town > summary span { color: var(--text-secondary); margin-left: 8px; font-size: 12px; }
.lf-town > summary b { display: block; margin-top: 3px; font-size: 15px; }
.lf-town-grid { display: grid; grid-template-columns: repeat(auto-fit, minmax(min(290px, 100%),1fr)); gap: 12px; padding: 12px; }
.lf-town section { min-width: 0; padding: 0 2px; }
.lf-town section + section { border-top: 1px solid var(--border-soft); padding-top: 10px; margin-top: 10px; }
.lf-town small, .lf-town p, .lf-town-memory p { display: block; margin: 3px 0; color: var(--text-secondary); font-size: 12px; }
.lf-town small { font-variant-numeric: tabular-nums; }
.lf-town .lf-town-paper { border-radius: 8px; padding: 10px 12px; background: var(--reed-gold-bg); }
.lf-town-paper strong { letter-spacing: .08em; }
.lf-town .lf-town-voucher { color: var(--cash-whale); }
.lf-town .lf-town-status { padding: 8px 14px; font-size: 12px; background: var(--bg-subtle); color: var(--text-secondary); border-radius: 0 0 11px 11px; }
.lf-heritage { margin: 0 12px 12px; border-top: 1px solid var(--border-soft); }
.lf-heritage > summary { cursor: pointer; padding: 12px 0 4px; font-weight: 600; }
.lf-heritage .lf-town-grid { padding: 8px 0 0; gap: 16px; }
.lf-heritage .lf-works { background: var(--bg-subtle); border-radius: 10px; padding: 12px; }
.lf-heritage .lf-place { margin: 10px 0; }
.lf-heritage .lf-place b { font-weight: 600; margin-right: 8px; }
.lf-heritage .lf-stamp { color: var(--text-secondary); font-size: 12px; }
.lf-heritage .lf-chronicle { list-style: none; padding: 0; margin: 6px 0; }
.lf-heritage .lf-chronicle li { border-left: 2px solid var(--reed-border); padding: 2px 0 5px 12px; margin-bottom: 5px; }
.lf-heritage .lf-chronicle small { margin: 0; }
.lf-heritage .lf-pages { display: flex; flex-wrap: wrap; gap: 8px; align-items: center; }
.lf-heritage .lf-pages button { min-height: 36px; }
.lf-exchange { margin: 0 12px 12px; border-top: 1px solid var(--border-soft); }
.lf-exchange > summary { cursor: pointer; font-weight: 600; padding: 12px 0 6px; }
.lf-exchange .lf-peer { display:flex; align-items: baseline; gap: 3px 10px; flex-wrap:wrap; margin: 12px 0 6px; }
.lf-exchange .lf-peer strong { font-size: 15px; }
.lf-exchange .lf-program { margin: 8px 0 14px; padding: 12px; background: var(--bg-subtle); border-radius: 10px; }
.lf-exchange .lf-program:last-child { margin-bottom: 6px; }
.lf-exchange .lf-phase { display:inline-block; margin-left: 8px; padding: 2px 8px; border: 1px solid var(--reed-border); border-radius: 12px; font-size: 12px; }
.lf-exchange .lf-town-grid { grid-template-columns: repeat(auto-fit,minmax(min(204px,100%),1fr)); gap: 10px; padding: 8px 0 0; }
.lf-exchange .lf-source { min-width: 0; padding-left: 10px; border-left: 2px solid var(--reed-border); }
.lf-exchange .lf-source b { display:block; font-size: 14px; margin-bottom: 3px; }
.lf-town-memory, [data-mod-id="life.mayor"] { overflow-wrap: anywhere; }
.lf-notice-row { display: flex; align-items: center; justify-content: space-between; gap: 8px; padding: 7px 10px; border: 1px solid var(--border-soft); border-radius: 10px; background: var(--bg-card); margin-bottom: 9px; font-size: 12px; }
.lf-dot { display: inline-block; width: 7px; height: 7px; border-radius: 50%; margin-right: 6px; vertical-align: middle; }
.lf-mood-row { display: flex; align-items: center; gap: 8px; font-size: 11.5px; margin-top: 5px; }
.lf-mood-row .mk { flex: 0 0 54px; color: var(--text-secondary); }
.lf-mood-row .mt { flex: 1 1 auto; height: 6px; background: var(--bg-subtle); border-radius: 999px; overflow: hidden; }
.lf-mood-row .mf { height: 100%; border-radius: 999px; }

.lf-studio-card { border: 1px solid var(--border-soft); border-radius: 10px; padding: 9px 10px; background: var(--bg-canvas); display: flex; flex-direction: column; gap: 4px; }
.lf-studio-card.ready { border-color: var(--state-ok-border); background: var(--state-ok-ready-bg); }
.lf-buff-bar { background: var(--cash-own-bg); border: 1px solid var(--buff-bar-border); border-radius: 8px; padding: 7px 10px; margin-bottom: 8px; font-size: 12px; color: var(--buff-bar-text); }
.lf-eff-line { font-size: 11px; color: var(--state-ok-text); background: var(--state-ok-bg); border: 1px solid var(--state-ok-border); border-radius: 5px; padding: 3px 6px; margin-top: 2px; }
.lf-studio-card.locked { opacity: .82; background: var(--bg-subtle); }
.lf-lock-line { font-size: 11px; color: var(--state-warn); }
.lf-ing { display: inline-flex; align-items: center; font-size: 11px; padding: 1px 7px; border-radius: 999px; border: 1px solid var(--border-soft); font-variant-numeric: tabular-nums; }
.lf-ing.ok { background: var(--state-ok-bg); border-color: var(--state-ok-border); color: var(--state-ok-text); }
.lf-ing.miss { background: var(--state-danger-bg); border-color: var(--state-danger-border); color: var(--state-danger); }
/* 缺料来源（2026-12-05）：只在缺的时候出现一行，不缺就没有这一行 */
.lf-ing-src { margin-top: 5px; font-size: 11px; line-height: 1.6; }
.lf-q-badge { display: inline-flex; align-items: center; font-size: 11px; padding: 2px 8px; border-radius: 999px; border: 1px solid var(--border-soft); background: var(--bg-subtle); color: var(--text-primary); }
.lf-q-badge.good { background: var(--state-ok-bg); border-color: var(--state-ok-border); color: var(--state-ok-text); }
.lf-q-badge.fine { background: var(--state-fine-bg); border-color: var(--state-fine-border); color: var(--state-fine-text); }
.lf-q-badge.exquisite { background: var(--exquisite-bg); border-color: var(--exquisite-border); color: var(--exquisite-text); font-weight: 650; }

.lf-room-slot { border: 1px solid var(--border-soft); border-radius: 10px; padding: 9px 10px; background: var(--bg-canvas); display: flex; flex-direction: column; gap: 3px; }
.lf-cabinet-cell { border: 1px solid var(--border-soft); border-radius: 10px; padding: 8px; background: var(--bg-canvas); min-height: 74px; display: flex; flex-direction: column; justify-content: space-between; font-size: 12px; }
.lf-cabinet-cell.empty { border-style: dashed; color: var(--text-muted); align-items: center; justify-content: center; }
.lf-cabinet-cell.archived { opacity: .62; background: var(--bg-subtle); }
.lf .lf-neighbor-collection .lf-cabinet-cell { align-items: flex-start; gap: 5px; min-width: 0; overflow-wrap: anywhere; }
.lf .lf-neighbor-collection .lf-cabinet-cell.empty { align-items: center; }
.lf .lf-neighbor-collection .lf-chip { max-width: 100%; white-space: normal; }
@media (max-width: 520px) {
  .lf-neighbor-collection .lf-cabinet-grid { grid-template-columns: minmax(0, 1fr); }
  .lf-neighbor-collection .lf-cabinet-cell.empty { min-height: 40px; }
}
.lf-cabinet-ops { display: flex; flex-wrap: wrap; gap: 6px; margin-top: 6px; }
.lf-cabinet-cands { display: flex; flex-direction: column; gap: 6px; margin-top: 10px; }
.lf-cabinet-cand { display: flex; flex-wrap: wrap; align-items: center; gap: 6px; font-size: 12px; }

.lf-plots { display: grid; grid-template-columns: repeat(auto-fill, minmax(min(195px, 100%), 1fr)); gap: 8px; margin-bottom: 8px; }
.lf-plot { border: 1px solid var(--border-soft); border-radius: 10px; padding: 9px 10px; background: var(--bg-canvas); display: flex; flex-direction: column; gap: 5px; }
.lf-plot.ready { border-color: var(--state-ok-border); background: var(--state-ok-bg); }
.lf-plot.empty { border-style: dashed; min-height: 82px; justify-content: space-between; }
.lf-plot .ptop { display: flex; justify-content: space-between; align-items: center; gap: 5px; font-size: 12.5px; font-weight: 650; }
.lf-plot .ptag { font-size: 10.5px; padding: 1px 6px; border-radius: 999px; background: var(--bg-subtle); color: var(--text-secondary); }
.lf-plot .pmeta { font-size: 11px; color: var(--text-secondary); display: flex; justify-content: space-between; gap: 4px; flex-wrap: wrap; }
.lf-plot .ptrack { height: 6px; border-radius: 999px; background: var(--bg-subtle); overflow: hidden; }
.lf-plot .pfill { height: 100%; border-radius: 999px; background: var(--cash-allow); }
.lf-plot.ready .pfill { background: var(--action-farm); }
.lf-plot .pact { display: flex; gap: 5px; flex-wrap: wrap; margin-top: auto; padding-top: 3px; }
.lf-harvest-row { display: flex; flex-wrap: wrap; align-items: center; justify-content: space-between; gap: 6px; padding: 6px 0; border-bottom: 1px dashed var(--border-soft); }
.lf-harvest-row:last-child { border-bottom: 0; }
.lf-harvest-main { flex: 1 1 160px; min-width: 0; display: flex; flex-wrap: wrap; align-items: center; gap: 4px; font-size: 12.5px; color: var(--text-primary); overflow-wrap: anywhere; }
.lf-harvest-name { font-weight: 600; }
.lf-harvest-meta { flex: 0 1 auto; max-width: 100%; display: flex; flex-wrap: wrap; align-items: center; gap: 5px; font-size: 11.5px; color: var(--text-secondary); }
.lf-harvest-meta .lf-cat-pill { max-width: 100%; overflow: hidden; text-overflow: ellipsis; }
.lf-harvest-time { font-size: 11px; color: var(--text-muted); font-variant-numeric: tabular-nums; white-space: nowrap; }

/* 表格、市集与搬家 */
.lf-table-wrap { overflow-x: auto; width: 100%; margin-top: 6px; border: 1px solid var(--border-soft); border-radius: 9px; }
.lf-table { width: 100%; min-width: 520px; border-collapse: collapse; font-size: 11.5px; }
.lf-table thead th { background: var(--bg-subtle); color: var(--text-primary); font-weight: 650; text-align: left; padding: 7px 9px; border-bottom: 1px solid var(--border-soft); white-space: nowrap; }
.lf-table tbody td { padding: 7px 9px; border-bottom: 1px dashed var(--border-soft); color: var(--text-secondary); vertical-align: top; }
.lf-stall { display: flex; flex-wrap: wrap; align-items: center; justify-content: space-between; gap: 8px; padding: 7px 0; border-bottom: 1px dashed var(--border-soft); }
.lf-stall:last-child { border-bottom: 0; }
.lf-stall-l { flex: 1 1 auto; min-width: 0; display: flex; flex-wrap: wrap; align-items: center; gap: 5px; }
.lf-stall-r { flex: 0 0 auto; display: inline-flex; align-items: center; gap: 6px; font-size: 12px; font-variant-numeric: tabular-nums; }
.lf-cat-pill, .lf-fx-pill, .lf-cost-pill, .lf-ship-pill, .lf-income-pill, .lf-spec-pill, .lf-veg-pill {
  font-size: 11px; padding: 1px 6px; border-radius: 5px; background: var(--bg-subtle); color: var(--text-secondary); white-space: nowrap;
}
.lf-fx-pill { white-space: normal; overflow-wrap: anywhere; max-width: 100%; }
.lf-cat-pill { font-weight: 500; }
.lf-cat-pill[data-cat="errand"] { background: var(--cat-errand-bg); color: var(--cat-errand-fg); }
.lf-cat-pill[data-cat="produce"] { background: var(--cat-produce-bg); color: var(--cat-produce-fg); }
.lf-cat-pill[data-cat="food"] { background: var(--cat-food-bg); color: var(--cat-food-fg); }
.lf-cat-pill[data-cat="craft"] { background: var(--cat-craft-bg); color: var(--cat-craft-fg); }
.lf-cat-pill[data-cat="writing"] { background: var(--cat-writing-bg); color: var(--cat-writing-fg); }
.lf-cat-pill[data-cat="photo"] { background: var(--cat-photo-bg); color: var(--cat-photo-fg); }
.lf-cat-pill[data-cat="music_media"] { background: var(--cat-music-bg); color: var(--cat-music-fg); }
.lf-cat-pill[data-cat="art_print"] { background: var(--cat-art-bg); color: var(--cat-art-fg); }
.lf-income-pill { background: var(--state-ok-bg); color: var(--state-ok); font-weight: 650; }
.lf-move { display: flex; flex-wrap: wrap; align-items: center; gap: 8px; padding: 7px 0; border-bottom: 1px dashed var(--border-soft); }
.lf-move .nm { flex: 0 0 74px; font-weight: 650; }
.lf-course-actions { display: flex; flex-wrap: wrap; align-items: center; gap: 6px 12px; margin: 8px 0; }
.lf-course-list { margin-top: 12px; border-top: 1px solid var(--border-soft); }
.lf-course-list > summary { padding: 11px 0; font-weight: 650; cursor: pointer; }
.lf-course-grid { display: grid; grid-template-columns: repeat(auto-fit, minmax(min(100%, 240px), 1fr)); gap: 9px; }
.lf-course-info { background: var(--bg-subtle); padding: 11px 12px; border-radius: 10px; overflow-wrap: anywhere; }
.lf-course-info .lf-chip { margin-left: 6px; }
.lf-course-info > div { color: var(--text-secondary); font-size: var(--fs-aux); line-height: 1.65; margin-top: 3px; }
.lf-move .cost { flex: 1 1 auto; font-size: 11.5px; color: var(--text-secondary); }
.lf-list { margin: 0; padding: 0; list-style: none; }
.lf-list li { font-size: 12.5px; padding: 5px 0; border-bottom: 1px dashed var(--border-soft); }
.lf-list li:last-child { border-bottom: 0; }

/* 日记、图库、账本、模态阅览弹窗与抽屉 */
.lf-diary-wrap { display: flex; flex-wrap: wrap; gap: 10px; }
.lf-dlist { flex: 0 0 155px; display: flex; flex-direction: column; gap: 5px; }
.lf-ditem { text-align: left; padding: 7px 9px; border-radius: 9px; border: 1px solid var(--border-soft); background: var(--bg-canvas); cursor: pointer; font: inherit; color: var(--text-primary); }
.lf-ditem[data-on="1"] { border-color: var(--reed-primary); background: var(--reed-soft); color: var(--reed-primary); font-weight: 650; }
.lf-dview { flex: 1 1 250px; background: var(--bg-canvas); border: 1px solid var(--border-soft); border-radius: 10px; padding: 12px; }
.lf-dp { margin: 0 0 8px; font-size: 13px; line-height: 1.7; white-space: pre-wrap; }
.lf-photo-grid { display: grid; grid-template-columns: repeat(auto-fill, minmax(190px, 1fr)); gap: 9px; margin-top: 8px; }
.lf-photo-card { background: var(--bg-canvas); border: 1px solid var(--border-soft); border-radius: 10px; overflow: hidden; display: flex; flex-direction: column; }
.lf-photo-card img { width: 100%; aspect-ratio: 1 / 1; object-fit: cover; display: block; cursor: pointer; background: var(--bg-subtle); }
.lf-photo-placeholder { width: 100%; aspect-ratio: 1 / 1; display: flex; align-items: center; justify-content: center; background: var(--bg-subtle); color: var(--text-muted); font-size: 12px; cursor: pointer; }
.lf-photo-thumb-wrap { width: 100%; aspect-ratio: 1 / 1; overflow: hidden; cursor: pointer; background: var(--bg-subtle); }
.lf-photo-thumb-wrap img { width: 100%; height: 100%; object-fit: cover; display: block; cursor: pointer; }
.lf-photo-body { padding: 8px; display: flex; flex-direction: column; gap: 4px; font-size: 12px; }
.lf-lib-grid { display: grid; grid-template-columns: repeat(auto-fill, minmax(200px, 1fr)); gap: 8px; }
.lf-lib-card { background: var(--bg-canvas); border: 1px solid var(--border-soft); border-radius: 10px; padding: 9px; display: flex; flex-direction: column; gap: 5px; }
.lf-lib-thumbs { display: flex; gap: 5px; flex-wrap: wrap; }
.lf-lib-thumbs img { width: 46px; height: 46px; object-fit: cover; border-radius: 6px; border: 1px solid var(--border-soft); }
.lf-dress, .lf-photo-body { overflow-wrap: anywhere; }
.lf-dress .lf-form-row > *, .lf-dress .lf-lib-card { min-width: 0; max-width: 100%; }
.lf-dress-tools { padding: 10px 0; border-block: 1px solid var(--border-soft); }
.lf-dress-tools[open] + .lf-dress-layout { display: none; }
.lf-dress-tools .lf-lib-grid { grid-template-columns: repeat(auto-fill,minmax(min(100%,200px),1fr)); }
.lf-dress-layout { display: flex; flex-wrap: wrap; align-items: start; gap: 14px; margin-top: 12px; }
.lf-dress-board { flex: 3 1 245px; min-width: 0; padding: 12px; background: var(--bg-canvas); border: 1px solid var(--border-soft); border-radius: 14px; }
.lf-dress-shelf { flex: 5 1 315px; min-width: 0; }
.lf-dress-grid { display: grid; grid-template-columns: repeat(auto-fill,minmax(min(100%,106px),1fr)); gap: 8px; margin: 6px 0 12px; }
.lf-dress-tile { display: flex; flex-direction: column; text-align: left; gap: 4px; font: inherit; font-size: 13px; padding: 6px; color: var(--text-primary); background: var(--bg-card); border: 1px solid var(--border-soft); border-radius: 12px; cursor: pointer; min-width: 0; overflow-wrap: anywhere; }
.lf-dress-tile:hover, .lf-dress-tile[aria-pressed=true] { border-color: var(--reed-primary); background: var(--reed-soft); }
.lf-dress-tile[aria-pressed=true] { box-shadow: inset 0 0 0 1px var(--reed-primary); }
.lf-dress-tile img, .lf-dress-blank { width: 100%; aspect-ratio: 1; object-fit: contain; border-radius: 8px; background: var(--bg-subtle); }
.lf-dress-blank { display: grid; place-items: center; font-size: 12px; color: var(--text-secondary); }
.lf-dress-chosen { display: grid; grid-template-columns: repeat(auto-fit,minmax(min(100%,130px),1fr)); gap: 6px; margin: 7px 0; }
.lf-dress-chosen .lf-btn { display: flex; gap: 6px; align-items: center; min-width: 0; padding: 4px 7px; text-align: left; }
.lf-dress-chosen p { grid-column: 1 / -1; }
.lf-dress-chosen img { width: 34px; height: 34px; object-fit: contain; border-radius: 5px; background: var(--bg-subtle); }
.lf-dress .lf-shutter { width: 100%; margin: 7px 0; border-radius: 12px; padding: 10px; font-size: 15px; }
.lf-dress-warn { color: var(--state-danger-text); margin: 5px 0; font-size: 13px; }
.lf-dress-print { display: flex; flex-wrap: wrap; gap: 9px; align-items: center; margin-top: 10px; }
.lf-dress-print > :last-child { flex: 1 1 130px; min-width: 0; }
.lf-dress-print img, .lf-dress-print .lf-photo-thumb-wrap, .lf-dress-print .lf-photo-placeholder { width: 88px; height: 88px; border-radius: 8px; object-fit: contain; cursor: pointer; }
.lf-form-row { display: flex; flex-wrap: wrap; gap: 6px; align-items: center; margin-bottom: 6px; }
.lf-goal-row { display: flex; flex-wrap: wrap; gap: 6px; align-items: center; min-width: 0; max-width: 100%; margin-bottom: 6px; }
.lf-goal-row .lf-chip { max-width: 100%; overflow-wrap: anywhere; word-break: break-word; }
.lf-goal-actions { display: flex; flex-wrap: wrap; gap: 4px; align-items: center; min-width: 0; max-width: 100%; }
.lf-goal-form { display: flex; flex-wrap: wrap; gap: 6px; align-items: center; min-width: 0; max-width: 100%; margin: 4px 0 6px; }
.lf-goal-form .lf-input { flex: 1 1 140px; min-width: 0; max-width: 100%; }
.lf-input, .lf-textarea, .lf-select { font: inherit; font-size: 12px; padding: 5px 8px; border: 1px solid var(--border-soft); border-radius: 7px; background: var(--bg-card); color: var(--text-primary); }
.lf-select { color-scheme: light; max-width: 100%; }
:root[data-color-mode="dark"] .lf-select,
:root[style*="color-scheme: dark"] .lf-select,
:root[style*="color-scheme:dark"] .lf-select,
:root[data-theme="dark"] .lf-select,
body.dark .lf-select,
.dark .lf-select { color-scheme: dark; }
@media (prefers-color-scheme: dark) {
  :root:not([data-color-mode="light"]):not([style*="color-scheme: light"]):not([style*="color-scheme:light"]):not([data-theme="light"]) .lf-select {
    color-scheme: dark;
  }
}
.lf .lf-select option, .lf .lf-select optgroup { background: var(--bg-card); color: var(--text-primary); }
.lf-input { flex: 1 1 140px; }
.lf-shop-listing { display: flex; flex-wrap: wrap; align-items: flex-end; gap: 6px; }
.lf-shop-listing > .lf-select { min-width: 0; }
.lf-shop-listing > label { display: grid; gap: 3px; font-size: 12px; color: var(--text-primary); }
.lf-textarea { width: 100%; min-height: 54px; resize: vertical; margin-bottom: 6px; }
.lf-drop { border: 1.5px dashed var(--border-soft); border-radius: 9px; padding: 8px; font-size: 11.5px; color: var(--text-secondary); text-align: center; cursor: pointer; margin-bottom: 6px; background: var(--bg-canvas); }
.lf-mod-card { background: var(--bg-canvas); border: 1px solid var(--border-soft); border-radius: 8px; padding: 8px; margin-bottom: 6px; }
.lf-diff-box { background: var(--cash-own-bg); border: 1px solid var(--buff-bar-border); border-radius: 8px; padding: 8px; margin: 6px 0; font-size: 12px; }
.lf-preview-pre { background: var(--bg-canvas); border: 1px solid var(--border-soft); border-radius: 7px; padding: 8px; font-size: 11.5px; white-space: pre-wrap; max-height: 170px; overflow-y: auto; margin: 6px 0; }
.lf-feedback { margin: 6px 0; padding: 7px 10px; border-radius: 8px; font-size: 12px; }
.lf-feedback.ok { background: var(--state-ok-bg); border: 1px solid var(--state-ok-border); color: var(--state-ok-text); }
.lf-feedback.err { background: var(--state-danger-bg); border: 1px solid var(--state-danger-border); color: var(--state-danger); }
.lf-sponsor-box { margin-top: 8px; padding: 10px; border-radius: 10px; border: 1px solid var(--border-soft); background: var(--bg-card); display: inline-flex; flex-direction: column; align-items: center; gap: 6px; }
.lf-sponsor-qr { width: 210px; max-width: 100%; border-radius: 8px; }
.lf-mail-conv { display: flex; justify-content: space-between; align-items: center; gap: 8px; padding: 8px 10px; border: 1px solid var(--border-soft); border-radius: 9px; margin-bottom: 6px; cursor: pointer; background: var(--bg-canvas); }
.lf-mail-conv:hover { background: var(--bg-subtle); }
.lf-mail-conv[data-on="1"] { border-color: var(--cash-allow); background: var(--cash-allow-bg); }
.lf-mail-layout { display: grid; grid-template-columns: 1fr; gap: 10px; margin-top: 8px; }
@media (min-width: 640px) { .lf-mail-layout { grid-template-columns: minmax(210px, 38%) 1fr; } }
.lf-mail-list { display: flex; flex-direction: column; max-height: 440px; overflow-y: auto; padding-right: 2px; }
.lf-mail-thread { padding: 10px 12px; border-radius: 10px; border: 1px solid var(--border-soft); background: var(--bg-canvas); display: flex; flex-direction: column; gap: 6px; min-height: 200px; max-height: 460px; }
.lf-mail-head { display: flex; justify-content: space-between; align-items: center; gap: 8px; flex-wrap: wrap; padding-bottom: 6px; border-bottom: 1px solid var(--border-soft); flex: 0 0 auto; }
.lf-mail-msgs { display: flex; flex-direction: column; gap: 6px; overflow-y: auto; flex: 1 1 auto; padding-right: 4px; }
.lf-bubble { padding: 7px 10px; border-radius: 9px; font-size: 12px; max-width: 88%; line-height: 1.5; margin-bottom: 4px; }
.lf-bubble.peer { background: var(--bg-card); border: 1px solid var(--border-soft); align-self: flex-start; }
.lf-bubble.mine { background: var(--cash-allow-bg); border: 1px solid var(--mine-bubble-border); align-self: flex-end; }
.lf-bubble .bmeta { font-size: 10.5px; color: var(--text-muted); margin-top: 3px; }
.lf-cert-grid { display: grid; grid-template-columns: repeat(auto-fill, minmax(175px, 1fr)); gap: 7px; margin-top: 6px; }
.lf-cert { border: 1px solid var(--border-soft); border-radius: 9px; padding: 7px 9px; background: var(--bg-canvas); font-size: 11.5px; display: flex; flex-direction: column; gap: 3px; }
.lf-cert.ok { border-color: var(--state-ok-border); background: var(--state-ok-bg); }
.lf-care-box { margin-bottom: 9px; padding: 9px 11px; border-radius: 10px; border: 1px solid var(--state-danger-border); background: var(--state-warn-bg); display: flex; flex-direction: column; gap: 6px; }
.lf-care-head { font-weight: 700; color: var(--state-danger); font-size: 12.5px; }
.lf-care-sub { font-size: 11.5px; color: var(--text-secondary); }
.lf-care-row { display: flex; flex-wrap: wrap; gap: 6px; }
.lf-help { font-size: 12px; color: var(--text-secondary); }
.lf-help ul { margin: 5px 0 0 16px; padding: 0; }
.lf-help .dot { display: inline-block; width: 7px; height: 7px; border-radius: 50%; margin-right: 5px; }
.lf-modal-backdrop { position: fixed; inset: 0; background: var(--modal-backdrop); z-index: 99; display: flex; align-items: center; justify-content: center; padding: 14px; box-sizing: border-box; }
.lf-modal-sheet { background: var(--bg-canvas); border: 1px solid var(--border-soft); border-radius: 14px; width: 100%; max-width: 560px; max-height: 85vh; overflow-y: auto; padding: 14px 16px; box-shadow: var(--shadow-card); box-sizing: border-box; }
.lf-modal-head { display: flex; justify-content: space-between; align-items: center; gap: 8px; padding-bottom: 8px; margin-bottom: 10px; border-bottom: 1px solid var(--border-soft); }
.lf-modal-sheet:has(.lf-blueprint) { max-width: 790px; }
.lf-modal-sheet:has(.lf-full-guide) { max-width: 800px; }
.lf-full-guide { display: flex; flex-direction: column; gap: 10px; min-width: 0; }
.lf-fg-search-bar { display: flex; align-items: center; gap: 8px; flex-wrap: wrap; }
.lf-fg-search-input { flex: 1 1 180px; min-width: 0; padding: 6px 10px; border-radius: 9px; border: 1px solid var(--border-soft); background: var(--bg-card); color: var(--text-primary); font: inherit; font-size: 13px; }
.lf-fg-search-input:focus { outline: 2px solid var(--reed-primary); outline-offset: -1px; border-color: var(--reed-primary); }
.lf-fg-match-count { font-size: 12px; color: var(--text-muted); white-space: nowrap; flex: 0 0 auto; font-variant-numeric: tabular-nums; }
.lf-fg-layout { display: grid; grid-template-columns: minmax(0, 1fr); gap: 12px; min-width: 0; }
@media (min-width: 600px) { .lf-fg-layout { grid-template-columns: 206px minmax(0, 1fr); align-items: start; } }
.lf-fg-toc { display: flex; flex-direction: column; gap: 4px; max-height: 58vh; overflow-y: auto; border-right: 1px dashed var(--border-soft); padding-right: 8px; min-width: 0; }
@media (max-width: 599px) {
  .lf-fg-toc { flex-direction: row; flex-wrap: wrap; gap: 5px; border-right: none; border-bottom: 1px dashed var(--border-soft); padding: 0 0 8px 0; max-height: 132px; }
}
.lf-fg-toc-item { text-align: left; border: 1px solid transparent; background: transparent; color: var(--text-secondary); font-size: 12px; line-height: 1.4; padding: 5px 8px; border-radius: 8px; cursor: pointer; max-width: 100%; overflow-wrap: anywhere; }
@media (max-width: 599px) {
  .lf-fg-toc-item { border-color: var(--border-soft); background: var(--bg-card); border-radius: 999px; padding: 3px 9px; font-size: 11.5px; }
}
.lf-fg-toc-item[data-active="1"], .lf-fg-toc-item:hover { background: var(--reed-soft); border-color: var(--reed-border); color: var(--text-primary); font-weight: 600; }
.lf-fg-detail { display: flex; flex-direction: column; gap: 10px; min-width: 0; overflow-wrap: anywhere; }
.lf-fg-ch-head { display: flex; flex-direction: column; gap: 4px; padding-bottom: 8px; border-bottom: 1px dashed var(--border-soft); }
.lf-fg-ch-title-row { display: flex; align-items: center; gap: 8px; flex-wrap: wrap; }
.lf-fg-ch-num { font-size: 11.5px; font-weight: 700; padding: 2px 8px; border-radius: 999px; background: var(--reed-soft); border: 1px solid var(--reed-border); color: var(--state-ok-text); white-space: nowrap; flex: 0 0 auto; }
.lf-fg-ch-head h3 { margin: 0; font-size: 15.5px; color: var(--text-primary); line-height: 1.35; }
.lf-fg-summary { margin: 0; font-size: 13px; color: var(--text-secondary); line-height: 1.55; }
.lf-fg-points { display: flex; flex-direction: column; gap: 8px; }
.lf-fg-point { border: 1px solid var(--border-soft); border-radius: 10px; padding: 9px 11px; background: var(--bg-card); display: flex; flex-direction: column; gap: 4px; min-width: 0; }
.lf-fg-point-h { font-size: 13px; font-weight: 700; color: var(--text-primary); }
.lf-fg-point-b { margin: 0; font-size: 12.5px; line-height: 1.6; color: var(--text-secondary); }
.lf-fg-roles { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 8px; }
@media (max-width: 639px) { .lf-fg-roles { grid-template-columns: minmax(0, 1fr); } }
.lf-fg-role { border-radius: 10px; padding: 9px 11px; border: 1px solid var(--border-soft); display: flex; flex-direction: column; gap: 4px; min-width: 0; }
.lf-fg-role.user { background: var(--state-ok-bg); border-color: var(--state-ok-border); }
.lf-fg-role.pet { background: var(--cash-allow-bg); border-color: var(--cash-allow-border); }
.lf-fg-role-t { font-size: 12px; font-weight: 700; }
.lf-fg-role.user .lf-fg-role-t { color: var(--state-ok-text); }
.lf-fg-role.pet .lf-fg-role-t { color: var(--cash-allow); }
.lf-fg-role-b { margin: 0; font-size: 12px; line-height: 1.55; color: var(--text-primary); }
.lf-fg-says { border: 1px solid var(--reed-gold-border); background: var(--reed-gold-bg); border-radius: 10px; padding: 9px 11px; display: flex; flex-direction: column; gap: 5px; min-width: 0; }
.lf-fg-says-t { font-size: 12px; font-weight: 700; color: var(--reed-gold); }
.lf-fg-say-line { font-size: 12.5px; color: var(--text-primary); line-height: 1.5; }
.lf-fg-nav { display: flex; flex-wrap: wrap; align-items: center; gap: 6px; padding-top: 6px; border-top: 1px dashed var(--border-soft); }
.lf-fg-nav-t { font-size: 12px; color: var(--text-muted); white-space: nowrap; flex: 0 0 auto; }
.lf-fg-empty { border: 1px dashed var(--border-soft); border-radius: 10px; padding: 14px 12px; background: var(--bg-card); color: var(--text-secondary); font-size: 13px; display: flex; flex-direction: column; align-items: flex-start; gap: 8px; }
.lf-fg-error { border: 1px solid var(--state-danger-border); border-radius: 10px; padding: 12px; background: var(--state-danger-bg); color: var(--state-danger-text); font-size: 13px; display: flex; flex-direction: column; align-items: flex-start; gap: 8px; }
.lf-blueprint, .lf-bp-col, .lf-bp-field, .lf-bp-pair, .lf-bp-cols { display: grid; grid-template-columns: minmax(0, 1fr); gap: 8px; align-content: start; min-width: 0; overflow-wrap: anywhere; }
.lf-bp-field { font-size: 12px; gap: 4px; }
.lf-blueprint :is(input:not([type="checkbox"]), select, progress) { width: 100%; min-width: 0; max-width: 100%; box-sizing: border-box; accent-color: var(--action-farm); }
.lf-bp-pair { grid-template-columns: minmax(0, 1fr) 94px; }
.lf-bp-pair > span { grid-column: 1 / -1; }
.lf-bp-scale { grid-template-columns: auto minmax(36px, 1fr) auto; align-items: center; gap: 8px; }
.lf-blueprint .lf-guide-box { line-height: 1.65; margin: 0; font-size: 12px; }
.lf-blueprint .lf-chip { white-space: normal; max-width: 100%; box-sizing: border-box; }
.lf-blueprint summary { cursor: pointer; }
@media (min-width: 740px) {
  .lf-bp-cols { grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 20px; }
}
.lf-h-help { display: flex; align-items: flex-start; gap: 6px; flex-wrap: nowrap; min-width: 0; }
.lf-mkt-head > .lf-h-help { display: inline-flex; }
.lf-h-text { min-width: 0; }
.lf-help-btn { display: inline-flex; align-items: center; justify-content: center; flex: 0 0 auto; width: 18px; height: 18px; margin-top: 2px; border-radius: 999px; border: 1px solid var(--reed-border, var(--border-soft)); background: var(--bg-subtle); color: var(--text-secondary); font-size: 11.5px; font-weight: 700; line-height: 1; cursor: pointer; user-select: none; transition: background .15s ease, color .15s ease, border-color .15s ease, transform .12s ease; }
.lf-help-btn:hover { background: var(--reed-primary); border-color: var(--reed-primary); color: var(--text-on-accent); transform: translateY(-1px); }
.lf-help-btn:focus-visible { outline: 2px solid var(--reed-primary); outline-offset: 2px; }
.lf-help-modal-body { display: flex; flex-direction: column; gap: 10px; font-size: 13px; line-height: 1.6; color: var(--text-primary); }
.lf-help-sec { background: var(--bg-card); border: 1px solid var(--border-soft); border-radius: 10px; padding: 10px 12px; }
.lf-help-sec-title { font-size: 12px; font-weight: 700; color: var(--reed-primary); margin-bottom: 5px; }
.lf-help-sec-text { margin: 0; color: var(--text-primary); font-size: 13px; line-height: 1.6; }
.lf-help-steps { margin: 0; padding-left: 18px; color: var(--text-secondary); font-size: 12.5px; line-height: 1.65; }
.lf-help-steps li { margin-bottom: 4px; }
.lf-help-steps li:last-child { margin-bottom: 0; }
.lf-help-tip { margin: 0; font-size: 12px; color: var(--text-muted); line-height: 1.55; }
@media (max-width: 420px) {
  .lf-modal-backdrop { padding: 10px; }
  .lf-modal-sheet { padding: 12px 13px; max-height: 88vh; border-radius: 12px; }
}
.lf-chip.clickable, .lf-q-badge.clickable { cursor: pointer; transition: transform .12s ease, box-shadow .12s ease; }
.lf-chip.clickable:hover, .lf-q-badge.clickable:hover { transform: translateY(-1px); box-shadow: 0 2px 6px rgba(45, 62, 49, 0.14); }
.lf-q-pill { display: inline-block; font-size: 10.5px; padding: 0 5px; border-radius: 999px; margin-right: 4px; border: 1px solid var(--border-soft); background: var(--bg-card); color: var(--text-secondary); font-weight: 650; vertical-align: baseline; }
.lf-q-pill.good { background: var(--state-ok-bg); border-color: var(--state-ok-border); color: var(--state-ok-text); }
.lf-q-pill.fine { background: var(--state-fine-bg); border-color: var(--state-fine-border); color: var(--state-fine-text); }
.lf-q-pill.exquisite { background: var(--exquisite-bg); border-color: var(--exquisite-border); color: var(--exquisite-text); }
.lf-hover-tip { position: fixed; z-index: 9999; pointer-events: none; max-width: 320px; min-width: 210px; padding: 9px 11px; border-radius: 10px; border: 1px solid var(--reed-border); background: var(--bg-card); color: var(--text-primary); box-shadow: var(--shadow-card); font-size: 12px; line-height: 1.55; }
.lf-hover-tip-head { display: flex; align-items: center; justify-content: space-between; gap: 6px; font-weight: 700; margin-bottom: 4px; }
.lf-hover-tip-eff { color: var(--state-ok-text); background: var(--state-ok-bg); border: 1px solid var(--state-ok-border); border-radius: 6px; padding: 4px 7px; margin: 4px 0; font-size: 11.5px; }
.lf-hover-tip-meta { color: var(--text-secondary); font-size: 11.5px; }

/* ==================================================================
 * v3.1 视觉重整：统一浅色温暖手账 Design Tokens 与卡片结构
 * 说明：下方全部为「增量层」。上方 3.0.4 的 token / 规则字符串原样保留，
 * 这里只追加新 token 与新语义类，不削弱任何既有交互与断言契约。
 * ================================================================== */
:root {
  /* 圆角 / 间距 / 阴影 / 字号阶梯：全部收拢为统一标尺 */
  --lf-r-sm: 10px;
  --lf-r-md: 14px;
  --lf-r-lg: 18px;
  --lf-r-pill: 999px;
  --lf-sp-1: 6px;
  --lf-sp-2: 10px;
  --lf-sp-3: 14px;
  --lf-sp-4: 18px;
  --shadow-1: 0 1px 3px rgba(45, 62, 49, 0.05);
  --shadow-2: 0 2px 10px rgba(45, 62, 49, 0.07);
  --shadow-3: 0 6px 20px rgba(45, 62, 49, 0.11);
  --fs-title: 15.5px;
  --fs-sub: 14px;
  --fs-body: 13.5px;
  --fs-aux: 12.5px;
  --fs-badge: 11.5px;
  --fs-num: 16.5px;
  /* 鱼的小店 6 大业态专属色板（亮色） */
  --shop-agro_shop-accent: #2F7A4D; --shop-agro_shop-bg: #EDF7F0;
  --shop-drink_shop-accent: #0E7C7B; --shop-drink_shop-bg: #E8F6F6;
  --shop-restaurant-accent: #C25E1A; --shop-restaurant-bg: #FDF2E9;
  --shop-craft_studio-accent: #6D3FA8; --shop-craft_studio-bg: #F4EEFC;
  --shop-jazz_livehouse-accent: #3749A6; --shop-jazz_livehouse-bg: #EEF1FC;
  --shop-cozy_bar-accent: #9E364B; --shop-cozy_bar-bg: #FCF0F2;
  /* lf-chip 语义配色：状态绿 / 警告琥珀 / 危险红 / 鲸联券蓝 / 元账户暖棕 */
  --chip-ok-bg: var(--state-ok-bg);
  --chip-ok-fg: var(--state-ok-text);
  --chip-ok-bd: var(--state-ok-border);
  --chip-warn-bg: var(--state-warn-bg);
  --chip-warn-fg: var(--state-warn);
  --chip-warn-bd: var(--state-warn-border);
  --chip-danger-bg: var(--state-danger-bg);
  --chip-danger-fg: var(--state-danger-text);
  --chip-danger-bd: var(--state-danger-border);
  --chip-whale-bg: var(--cash-whale-bg);
  --chip-whale-fg: var(--cash-whale);
  --chip-whale-bd: var(--cash-whale-border);
  --chip-yuan-bg: var(--cash-own-bg);
  --chip-yuan-fg: #6F4F16;
  --chip-yuan-bd: var(--reed-gold-border);
}
@media (prefers-color-scheme: dark) {
  :root:not([data-color-mode="light"]):not([style*="color-scheme: light"]):not([style*="color-scheme:light"]):not([data-theme="light"]) {
    --shadow-1: 0 1px 3px rgba(0, 0, 0, 0.3);
    --shadow-2: 0 2px 10px rgba(0, 0, 0, 0.4);
    --shadow-3: 0 6px 20px rgba(0, 0, 0, 0.52);
    --shop-agro_shop-accent: #6EE7A8; --shop-agro_shop-bg: #172E20;
    --shop-drink_shop-accent: #5EEAD4; --shop-drink_shop-bg: #142E2E;
    --shop-restaurant-accent: #FDBA74; --shop-restaurant-bg: #332114;
    --shop-craft_studio-accent: #D8B4FE; --shop-craft_studio-bg: #291C3B;
    --shop-jazz_livehouse-accent: #A5B4FC; --shop-jazz_livehouse-bg: #1C2242;
    --shop-cozy_bar-accent: #FDA4AF; --shop-cozy_bar-bg: #381920;
  }
}

.lf { font-family: "PingFang SC", "HarmonyOS Sans SC", "MiSans", "Microsoft YaHei UI", "Segoe UI", system-ui, -apple-system, sans-serif; -webkit-font-smoothing: antialiased; }
/* 卡片内边距 / 圆角统一标尺（保留 lf-card 原类，叠加收紧） */
.lf .lf-card,
.lf .lf-sticky-bar { border-radius: var(--lf-r-lg); box-shadow: var(--shadow-2); }
.lf .lf-card { padding: var(--lf-sp-4); }
.lf .lf-card h3 { font-size: var(--fs-title); letter-spacing: .01em; }
.lf .lf-sec, .lf .lf-sub { font-size: var(--fs-body); }
.lf .lf-muted, .lf .lf-note-line { font-size: var(--fs-aux); line-height: 1.65; }
.lf .lf-stat .val { font-size: var(--fs-num); }
/* B+A 视图开关 + 2列小店名片网格 + 品质阶梯 + 复制徽章 */
.v310-view-bar { display: flex; flex-wrap: wrap; align-items: center; justify-content: space-between; gap: 8px; margin-bottom: 10px; }
.v310-view-seg { display: inline-flex; flex-wrap: wrap; gap: 6px; }
.v310-shop-grid { display: grid; grid-template-columns: repeat(auto-fill, minmax(310px, 1fr)); gap: 12px; margin-top: 8px; }
.v310-shop-card { border: 1px solid var(--border-soft); border-radius: var(--lf-r-md); background: var(--bg-card); overflow: hidden; box-shadow: var(--shadow-1); display: flex; flex-direction: column; }
.v310-shop-head { padding: 10px 12px; border-left: 4px solid var(--shop-accent, var(--action-farm)); background: var(--shop-bg, var(--bg-subtle)); display: flex; flex-direction: column; gap: 4px; }
:is([data-color-mode="dark"], [data-theme="dark"], [style*="color-scheme: dark"], [style*="color-scheme:dark"], .dark) .v310-shop-head {
  background: var(--bg-subtle);
  background: color-mix(in srgb, var(--shop-accent) 15%, var(--bg-card));
}
.v310-shop-title-row { display: flex; align-items: center; justify-content: space-between; gap: 6px; flex-wrap: wrap; }
.v310-shop-name { font-size: 14.5px; font-weight: 700; color: var(--text-primary); }
.v310-shop-items { padding: 8px 12px 10px; display: flex; flex-direction: column; gap: 6px; }
.v310-item-row { padding: 6px 8px; border-radius: 8px; border: 1px solid var(--border-soft); background: var(--bg-canvas); display: flex; flex-direction: column; gap: 3px; }
.v310-item-row.q-fine { border-left: 2.5px solid var(--state-fine-border, #3B82F6); }
.v310-item-row.q-exquisite { border-left: 3px solid var(--exquisite-border, #D97706); background: var(--exquisite-bg, rgba(245, 158, 11, 0.08)); }
.v310-item-top { display: flex; align-items: center; justify-content: space-between; gap: 6px; flex-wrap: wrap; font-size: var(--fs-body); }
.v310-item-fx { font-size: var(--fs-aux); color: var(--text-secondary); line-height: 1.5; }
.v310-copy-id { font-size: var(--fs-badge); padding: 1px 6px; border-radius: 6px; border: 1px solid var(--border-soft); background: var(--bg-card); color: var(--text-secondary); cursor: pointer; }
.v310-remodel-box { margin-top: 8px; padding: 10px 12px; border-radius: var(--lf-r-sm); border: 1px dashed var(--border-soft); background: var(--bg-subtle); }

/* 统一卡片结构：标题行 + 关键指标胶囊 + 说明条 + 底部操作栏 */
.v31-card-head { display: flex; align-items: center; justify-content: space-between; gap: var(--lf-sp-2); flex-wrap: wrap; margin-bottom: var(--lf-sp-2); }
.v31-card-head h3, .v31-card-head h4 { margin: 0; }
.v31-card-kpis { display: flex; flex-wrap: wrap; gap: var(--lf-sp-1); margin: 2px 0 var(--lf-sp-2); }
.v31-card-note { font-size: var(--fs-body); line-height: 1.6; color: var(--text-secondary); margin: 0 0 var(--lf-sp-2); }
.v31-card-foot { display: flex; flex-wrap: wrap; align-items: center; gap: var(--lf-sp-2); margin-top: auto; padding-top: var(--lf-sp-2); }
.v31-kpi { display: inline-flex; align-items: center; gap: 4px; font-size: var(--fs-aux); font-weight: 650; padding: 4px 10px; border-radius: var(--lf-r-pill); background: var(--bg-canvas); border: 1px solid var(--border-soft); color: var(--text-primary); font-variant-numeric: tabular-nums; white-space: nowrap; }
.v31-kpi.ok { background: var(--chip-ok-bg); border-color: var(--chip-ok-bd); color: var(--chip-ok-fg); }
.v31-kpi.warn { background: var(--chip-warn-bg); border-color: var(--chip-warn-bd); color: var(--chip-warn-fg); }
.v31-kpi.yuan { background: var(--chip-yuan-bg); border-color: var(--chip-yuan-bd); color: var(--chip-yuan-fg); }

/* 按钮语义：主操作实色 / 次操作浅底描边 / 危险警示 / 禁用态 */
.lf .lf-btn.v31-primary { border-color: var(--action-farm); background: var(--action-farm); color: var(--text-on-accent); font-weight: 650; box-shadow: var(--shadow-1); }
.lf .lf-btn.v31-primary:hover:not(:disabled) { background: var(--action-farm-hover); }
.lf .lf-btn.v31-secondary { border-color: var(--reed-border); background: var(--bg-card); color: var(--text-primary); }
.lf .lf-btn.v31-secondary:hover:not(:disabled) { background: var(--bg-subtle); }
.lf .lf-btn.v31-danger { border-color: var(--state-danger-border); background: var(--state-danger-bg); color: var(--state-danger-text); }
.lf .lf-btn.v31-danger:hover:not(:disabled) { background: var(--state-danger-bg); border-color: var(--state-danger); }
.lf .lf-btn:disabled { opacity: .5; filter: grayscale(.25); }

/* lf-chip 配色体系（追加语义后缀类，保留既有 good/warn/bad/info/own） */
.lf .lf-chip.v31-ok { background: var(--chip-ok-bg); border-color: var(--chip-ok-bd); color: var(--chip-ok-fg); }
.lf .lf-chip.v31-warn { background: var(--chip-warn-bg); border-color: var(--chip-warn-bd); color: var(--chip-warn-fg); }
.lf .lf-chip.v31-danger { background: var(--chip-danger-bg); border-color: var(--chip-danger-bd); color: var(--chip-danger-fg); }
.lf .lf-chip.v31-whale { background: var(--chip-whale-bg); border-color: var(--chip-whale-bd); color: var(--chip-whale-fg); font-weight: 650; }
.lf .lf-chip.v31-yuan { background: var(--chip-yuan-bg); border-color: var(--chip-yuan-bd); color: var(--chip-yuan-fg); font-weight: 650; }

/* 柔和提示条（叠加扣款警示 / 未解锁说明） */
.lf .lf-warn.v31-soft-alert { background: var(--state-warn-bg); border: 1px solid var(--state-warn-border); border-left: 3.5px solid var(--state-warn); color: var(--text-primary); border-radius: var(--lf-r-md); padding: 10px 14px; }

/* ① 一期庄园扩展：三栏 / 卡片网格 */
.v31-estate-head { display: grid !important; grid-template-columns: repeat(3, minmax(0, 1fr)); gap: var(--lf-sp-3); align-items: stretch; }
.v31-estate-head > h3 { grid-column: 1 / -1; margin: 0 0 2px; }
.v31-estate-head > .lf-chips, .v31-estate-head > .lf-chip { grid-column: 1 / -1; margin-bottom: 2px; justify-self: start; align-self: start; }
.lf .lf-zone {
  display: flex; flex-direction: column; gap: var(--lf-sp-2);
  min-width: 0; padding: var(--lf-sp-4); border-radius: var(--lf-r-md);
  border: 1px solid var(--border-soft); background: var(--bg-canvas); box-shadow: var(--shadow-1);
}
.lf .lf-zone h4 { margin: 0; font-size: var(--fs-title); color: var(--text-primary); }
.lf .lf-zone .lf-chips { margin-top: auto; }
@media (max-width: 900px) { .v31-estate-head { grid-template-columns: repeat(2, minmax(0, 1fr)); } }
@media (max-width: 640px) { .v31-estate-head { grid-template-columns: minmax(0, 1fr); } }

/* ② 家园页：房间槽位 / 荣誉柜 / 家具市场网格 */
.lf .lf-grid3.v31-room-grid { grid-template-columns: repeat(auto-fill, minmax(min(200px, 100%), 1fr)); }
.v31-cabinet-grid .lf-cabinet-cell { border-radius: var(--lf-r-md); box-shadow: var(--shadow-1); }
.lf .lf-chip.v31-exhibit { font-size: 11px; background: var(--chip-yuan-bg); border-color: var(--chip-yuan-bd); color: var(--chip-yuan-fg); font-weight: 650; }
.v31-filter-bar { background: var(--bg-canvas); border: 1px solid var(--border-soft); border-radius: var(--lf-r-pill); padding: var(--lf-sp-1); margin-bottom: var(--lf-sp-3); }
.v31-filter-bar .lf-btn { border-radius: var(--lf-r-pill); }
.lf .lf-home-market-list.v31-market-grid { display: grid; grid-template-columns: repeat(auto-fill, minmax(min(280px, 100%), 1fr)); gap: var(--lf-sp-3); margin-top: var(--lf-sp-2); }
.lf .lf-home-market-row {
  display: flex; flex-direction: column; gap: var(--lf-sp-1); min-width: 0;
  padding: var(--lf-sp-3); border: 1px solid var(--border-soft); border-radius: var(--lf-r-md);
  background: var(--bg-canvas); box-shadow: var(--shadow-1);
}
.lf .lf-home-market-row > strong { font-size: var(--fs-title); }
.lf .lf-home-market-row .lf-chip { align-self: flex-start; }

/* ③ 自家小店 / 鱼市街：货品行对齐 + 跨城价格分层 */
.lf .lf-row.v31-goods-row {
  display: grid; grid-template-columns: minmax(0, 1fr) auto; gap: var(--lf-sp-2) var(--lf-sp-3);
  align-items: center; padding: var(--lf-sp-3); margin-bottom: var(--lf-sp-2);
  border: 1px solid var(--border-soft); border-radius: var(--lf-r-md);
  background: var(--bg-canvas); box-shadow: var(--shadow-1);
}
.v31-goods-row > .lf-row-main { grid-column: 1 / -1; min-width: 0; font-weight: 650; font-variant-numeric: tabular-nums; overflow-wrap: anywhere; }
.v31-goods-row > .lf-note { grid-column: 1 / -1; }
.v31-goods-row > .lf-muted { grid-column: 1 / -1; min-width: 0; line-height: 1.55; overflow-wrap: anywhere; }
.v31-goods-row > .lf-chips, .v31-goods-row > .v31-row-actions { grid-column: 1; justify-self: start; min-width: 0; }
.v31-goods-row > .lf-btn { grid-column: 2; justify-self: end; white-space: nowrap; }
.v31-goods-row > .lf-chips[hidden] { display: none; }
.v31-goods-row .lf-note, .v310-remodel-box .lf-note { overflow-wrap: anywhere; min-width: 0; }
.v31-row-actions { display: flex; flex-wrap: wrap; align-items: center; gap: var(--lf-sp-1); }
.v31-row-actions > .lf-input { flex: 0 0 auto; }
.v31-row-actions > span, .v31-row-actions > .lf-btn { flex: 0 0 auto; white-space: nowrap; }
.v31-price-stack { display: flex; flex-direction: column; gap: 2px; min-width: 0; }
.v31-price-stack .v31-price-main { font-weight: 700; color: var(--text-primary); font-variant-numeric: tabular-nums; }
.v31-price-stack .v31-price-sub { font-size: var(--fs-aux); color: var(--text-secondary); overflow-wrap: anywhere; font-variant-numeric: tabular-nums; }
@media (max-width: 520px) { .lf .lf-row.v31-goods-row { grid-template-columns: minmax(0, 1fr); } .v31-goods-row > .lf-btn, .v31-goods-row > .lf-chips, .v31-goods-row > .lf-row-actions { grid-column: 1; justify-self: start; } }

/* ④ 家庭账本双币：共享币种切换胶囊 + 汇总卡 + 三栏明细 */
.v31-currency-switch { display: flex; align-items: center; gap: var(--lf-sp-3); flex-wrap: wrap; background: var(--bg-canvas); border: 1px solid var(--border-soft); border-radius: var(--lf-r-md); padding: var(--lf-sp-2) var(--lf-sp-3); }
.v31-switch-tabs { display: inline-flex; flex-wrap: wrap; gap: var(--lf-sp-1); background: var(--bg-subtle); border-radius: var(--lf-r-pill); padding: 3px; }
.v31-switch-tabs .lf-tab { border-radius: var(--lf-r-pill); }
.lf .lf-stats.v31-summary-grid { grid-template-columns: repeat(auto-fit, minmax(min(150px, 100%), 1fr)); }
.lf .lf-list.v31-ledger-list li { display: flex; align-items: baseline; flex-wrap: wrap; gap: var(--lf-sp-2); }
.v31-ledger-list li > .lf-muted { margin-left: auto; text-align: right; white-space: nowrap; font-variant-numeric: tabular-nums; }
.v31-ledger-list li > .lf-chip { flex: 0 0 auto; }

/* ⑤ 扩展页：规则源主次 + 6 钮节律 2×3 / 自适应分段卡 + 倾向摘要 */
.v31-rule-card { transition: box-shadow .18s ease, border-color .18s ease; }
.v31-rule-card.v31-active { border-color: var(--action-farm); border-left: 4px solid var(--action-farm); box-shadow: var(--shadow-3); }
.lf .lf-hero-chips.v31-rhythm-grid { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: var(--lf-sp-2); margin-bottom: var(--lf-sp-2); }
.v31-rhythm-grid .lf-btn { white-space: normal; overflow-wrap: anywhere; text-align: center; padding: 10px 8px; min-height: 44px; }
.v31-rhythm-grid .lf-btn[data-on="1"], .v31-rhythm-grid .lf-btn.primary { border-color: var(--action-farm); background: var(--action-farm); color: var(--text-on-accent); font-weight: 700; }
.v31-tendency-summary { display: flex; flex-wrap: wrap; gap: var(--lf-sp-1); margin: 0 0 var(--lf-sp-2); }
@media (max-width: 380px) { .lf .lf-hero-chips.v31-rhythm-grid { grid-template-columns: minmax(0, 1fr); } }

/* ⑥ 单 29：此刻招贴入口横幅 + 独立「📢 街口招贴广场」子页（醒目金色高亮、只读） */
.lf .lf-subcap[data-badge-count]::after { content: " · " attr(data-badge-count); font-weight: 700; color: var(--reed-gold); }
.v31-ad-banner { margin-bottom: var(--lf-sp-3); border: 1.5px solid var(--reed-gold-border); background: var(--featured-grad); padding: 0; overflow: hidden; min-width: 0; max-width: 100%; }
.v31-ad-banner[hidden] { display: none; }
.v31-ad-banner .lf-muted { color: var(--text-secondary); }
.v31-ad-plaza-inline { margin-bottom: var(--lf-sp-3); }
.v31-ad-plaza-inline[hidden] { display: none; }
.lf .lf-ad-banner-btn { display: flex; flex-direction: column; gap: 6px; width: 100%; min-width: 0; max-width: 100%; box-sizing: border-box; text-align: left; border: 0; background: transparent; padding: var(--lf-sp-3) var(--lf-sp-4); cursor: pointer; font: inherit; color: var(--text-primary); }
.lf .lf-ad-banner-btn:hover { background: var(--bg-subtle); }
.lf-ad-banner-head { display: flex; align-items: center; flex-wrap: wrap; gap: var(--lf-sp-1); font-size: var(--fs-title); min-width: 0; max-width: 100%; overflow-wrap: anywhere; }
.lf-ad-banner-slogans { font-size: var(--fs-body); color: var(--text-primary); line-height: 1.55; min-width: 0; max-width: 100%; overflow-wrap: anywhere; word-break: break-word; }
.v31-ad-plaza-head { border-left: 4px solid var(--reed-gold); }
.v31-ad-section { margin-bottom: var(--lf-sp-3); }
.v31-ad-section h3 { margin: 0 0 var(--lf-sp-2); }
.lf .lf-card.v31-ad-card { background: var(--bg-canvas); border: 1px solid var(--border-soft); box-shadow: var(--shadow-1); margin-bottom: var(--lf-sp-2); min-width: 0; max-width: 100%; }
.lf .lf-card.v31-ad-card.gold, .lf .lf-card.v31-ad-card.v31-ad-gold { border: 1.5px solid var(--reed-gold-border); background: var(--featured-grad); box-shadow: var(--shadow-2); }
.v31-ad-card .lf-muted, .v31-ad-banner .lf-muted { color: var(--text-secondary); }
.v31-ad-card .lf-muted, .v31-ad-banner .lf-muted { min-width: 0; max-width: 100%; overflow-wrap: anywhere; }
.v31-ad-card .v31-card-head strong { min-width: 0; max-width: 100%; overflow-wrap: anywhere; word-break: break-word; }
.v31-ad-card .v31-ad-slogan { font-weight: 650; color: var(--text-primary); margin: 4px 0 var(--lf-sp-1); overflow-wrap: anywhere; word-break: break-word; }
.v31-trip-scope-tabs { display: inline-flex; flex-wrap: wrap; gap: var(--lf-sp-1); margin: 4px 0 8px; }

/* ==================================================================
 * v3.18.2 Sunlit Atelier 骨相对齐增量层（保留芦苇青绿生态色板）
 * - 本地零外链衬线主标栈 / tabular-nums 数字对齐
 * - 14px 主卡片与柔和暖纸阴影 / 补全显式暗色变量镜像
 * - 四态 10px 按压唇边按钮与全元素 :focus-visible 轮廓
 * - 通用 prefers-reduced-motion 与 380px 窄屏吸顶条重排
 * ================================================================== */
:root {
  --font-serif: "Noto Serif SC", "Source Han Serif SC", "Songti SC", "STSong", "SimSun", Georgia, serif;
  --font-mono: "JetBrains Mono", ui-monospace, SFMono-Regular, Menlo, Consolas, monospace;
  --text-muted: #5B6B5F;
  --shadow-1: 0 2px 6px -2px rgba(31, 27, 23, 0.06);
  --shadow-card: 0 12px 28px -12px rgba(31, 27, 23, 0.12), 0 2px 6px -2px rgba(31, 27, 23, 0.05);
  --shadow-2: 0 12px 28px -12px rgba(31, 27, 23, 0.12), 0 2px 6px -2px rgba(31, 27, 23, 0.05);
  --shadow-3: 0 16px 32px -14px rgba(31, 27, 23, 0.16), 0 3px 8px -3px rgba(31, 27, 23, 0.06);
}
@media (prefers-color-scheme: dark) {
  :root:not([data-color-mode="light"]):not([style*="color-scheme: light"]):not([style*="color-scheme:light"]):not([data-theme="light"]) {
    --shadow-1: 0 2px 8px -2px rgba(0, 0, 0, 0.36);
    --shadow-card: 0 16px 34px -14px rgba(0, 0, 0, 0.48);
    --shadow-2: 0 16px 34px -14px rgba(0, 0, 0, 0.48);
    --shadow-3: 0 20px 40px -16px rgba(0, 0, 0, 0.56);
    --chip-yuan-fg: var(--cash-own);
  }
}
:root[data-color-mode="dark"],
:root[style*="color-scheme: dark"],
:root[style*="color-scheme:dark"],
:root[data-theme="dark"],
body.dark,
.dark {
  --shadow-1: 0 2px 8px -2px rgba(0, 0, 0, 0.36);
  --shadow-card: 0 16px 34px -14px rgba(0, 0, 0, 0.48);
  --shadow-2: 0 16px 34px -14px rgba(0, 0, 0, 0.48);
  --shadow-3: 0 20px 40px -16px rgba(0, 0, 0, 0.56);
  --chip-yuan-fg: var(--cash-own);
  --shop-agro_shop-accent: #6EE7A8; --shop-agro_shop-bg: #172E20;
  --shop-drink_shop-accent: #5EEAD4; --shop-drink_shop-bg: #142E2E;
  --shop-restaurant-accent: #FDBA74; --shop-restaurant-bg: #332114;
  --shop-craft_studio-accent: #D8B4FE; --shop-craft_studio-bg: #291C3B;
  --shop-jazz_livehouse-accent: #A5B4FC; --shop-jazz_livehouse-bg: #1C2242;
  --shop-cozy_bar-accent: #FDA4AF; --shop-cozy_bar-bg: #381920;
}

/* 衬线主标题层级与等宽/对齐数字 */
.lf .lf-card h3,
.lf .lf-hero-job strong,
.lf .lf-fg-ch-head h3,
.lf .lf-modal-head h3,
.lf .lf-modal-head strong,
.lf .lf-loc-pill {
  font-family: var(--font-serif);
  letter-spacing: 0.015em;
}
.lf .lf-ver,
.lf .lf-fg-ch-num {
  font-family: var(--font-mono);
  font-variant-numeric: tabular-nums;
}
.lf .lf-cash-pill,
.lf .lf-time-badge,
.lf .lf-stat .val,
.lf .lf-chip,
.lf .lf-job-pay,
.lf .v31-kpi,
.lf .v31-price-main,
.lf .v31-price-sub,
.lf .lf-harvest-time,
.lf .lf-sch-day .n,
.lf .lf-hero-job .lf-sec {
  font-variant-numeric: tabular-nums;
}
.lf .lf-cash-pill.own { color: var(--chip-yuan-fg); }

/* 统一 14px 主卡片与柔和暖纸阴影（主容器透明承接宿主纸面，保留芦苇青绿边界与双钱包彩标） */
.lf {
  background: transparent;
}
.lf .lf-card,
.lf .lf-sticky-bar,
.lf .lf-modal-sheet,
.lf .lf-hero-job,
.lf .lf-town,
.lf .lf-cycle-card,
.lf .lf-leave-card {
  border-radius: 14px;
}
.lf .lf-card,
.lf .lf-sticky-bar,
.lf .lf-modal-sheet {
  box-shadow: var(--shadow-card);
}
.lf .lf-card { padding: 16px 18px; }
.lf .lf-hub-self {
  border-radius: 12px;
  justify-content: space-between;
  gap: 6px 10px;
}
.lf .lf-festival-preview { border-radius: 12px; }

/* 四态 10px 按压唇边按钮（严禁写死 #fff；使用高对比 --text-on-accent / --state-danger-text） */
.lf .lf-btn {
  border-radius: 10px;
  font-weight: 600;
  box-shadow: 0 2px 0 0 color-mix(in srgb, var(--border-soft) 72%, rgba(31, 27, 23, 0.16));
  transition: transform 0.08s ease, box-shadow 0.08s ease, background 0.14s ease, border-color 0.14s ease, filter 0.14s ease;
}
.lf .lf-btn.sm { max-width: 100%; white-space: nowrap; flex-shrink: 0; }
.lf .lf-btn:hover:not(:disabled) { border-color: var(--reed-border); }
.lf .lf-btn.primary {
  box-shadow: 0 2px 0 0 color-mix(in srgb, var(--cash-allow-border) 78%, rgba(31, 27, 23, 0.18));
}
.lf .lf-btn.primary:hover:not(:disabled) {
  border-color: var(--cash-allow);
  filter: brightness(0.97);
}
.lf .lf-btn.farm-act,
.lf .lf-btn.v31-primary,
.lf .v31-rhythm-grid .lf-btn[data-on="1"],
.lf .v31-rhythm-grid .lf-btn.primary {
  border: 0;
  border-radius: 10px;
  background: var(--action-farm);
  color: var(--text-on-accent);
  font-weight: 700;
  box-shadow: 0 2px 0 0 color-mix(in srgb, var(--action-farm) 68%, #1f1b17);
}
.lf .lf-btn.farm-act:hover:not(:disabled),
.lf .lf-btn.v31-primary:hover:not(:disabled) {
  background: var(--action-farm-hover);
}
.lf .lf-btn.danger,
.lf .lf-btn.v31-danger {
  border-radius: 10px;
  border-color: var(--state-danger-border);
  background: var(--state-danger-bg);
  color: var(--state-danger-text);
  font-weight: 650;
  box-shadow: 0 2px 0 0 color-mix(in srgb, var(--state-danger-border) 76%, rgba(31, 27, 23, 0.16));
}
.lf .lf-btn.danger:hover:not(:disabled),
.lf .lf-btn.v31-danger:hover:not(:disabled) {
  border-color: var(--state-danger);
}
.lf .lf-btn:active:not(:disabled) {
  transform: translateY(2px);
  box-shadow: 0 0 0 0 transparent;
}
.lf .lf-btn:disabled {
  box-shadow: none;
  transform: none;
}
.lf .lf-guide-trigger {
  border-radius: 10px;
  box-shadow: 0 2px 0 0 color-mix(in srgb, var(--reed-border) 62%, transparent);
  transition: transform 0.08s ease, box-shadow 0.08s ease, background 0.14s ease;
  flex-shrink: 0;
}
.lf .lf-full-guide-trigger {
  box-shadow: 0 2px 0 0 color-mix(in srgb, var(--cash-allow-border) 68%, transparent);
}
.lf .lf-guide-trigger:active:not(:disabled) {
  transform: translateY(2px);
  box-shadow: none;
}
.lf .lf-subcap,
.lf .lf-sticky-btn,
.lf .lf-sec-help-btn {
  flex-shrink: 0;
}

/* 全交互元素键盘聚焦环 */
.lf :is(button, a, summary, input, select, textarea, [tabindex="0"], .lf-craft-tile, .lf-job-card, .lf-mail-conv):focus-visible {
  outline: 2px solid var(--reed-primary);
  outline-offset: 2px;
}
.lf .lf-btn.farm-act:focus-visible,
.lf .lf-btn.v31-primary:focus-visible {
  outline-color: var(--action-farm);
}
.lf .lf-btn.danger:focus-visible,
.lf .lf-btn.v31-danger:focus-visible {
  outline-color: var(--state-danger);
}

/* 380px 窄屏吸顶条与短操作优化（消除孤立竖线与挤压） */
@media (max-width: 520px) {
  .lf { padding: 8px 9px; }
  .lf .lf-card { padding: 13px 14px; border-radius: 13px; }
  .lf .lf-sticky-bar { padding: 9px 11px; border-radius: 13px; gap: 6px; }
  .lf .lf-sticky-line { flex-direction: column; align-items: stretch; gap: 7px; }
  .lf .lf-sticky-segs { gap: 5px 6px; align-items: center; }
  .lf .lf-sticky-segs > .lf-sticky-sep,
  .lf .lf-sticky-seg > .lf-sticky-sep { display: none; }
  .lf .lf-sticky-seg { gap: 5px; flex-wrap: wrap; max-width: 100%; }
  .lf .lf-loc-pill { font-size: 12.5px; padding: 3px 10px; }
  .lf .lf-cash-pill { font-size: 12px; padding: 3px 9px; }
  .lf .lf-sticky-actions {
    padding-top: 6px;
    border-top: 1px dashed var(--reed-border);
    gap: 8px;
    justify-content: flex-start;
    flex-wrap: wrap;
  }
  .lf .lf-guide-trigger { padding: 4px 10px; font-size: 12px; }
  .lf .lf-hub-self { padding: 8px 10px; font-size: 12.5px; overflow-wrap: anywhere; }
  .lf .lf-subcaps { gap: 6px; }
  .lf .lf-subcap { padding: 5px 11px; font-size: 12.5px; }
}

/* 通用减弱动效块 */
@media (prefers-reduced-motion: reduce) {
  .lf, .lf *, .lf *::before, .lf *::after {
    animation-duration: 0.01ms !important;
    animation-iteration-count: 1 !important;
    transition-duration: 0.01ms !important;
    scroll-behavior: auto !important;
  }
}

/* ==================================================================
 * v3.18.2 Airy Layout（L01 首屏双栏重构增量层）
 * - 透明外框承接 mint / journey-warm 双宿主画布，留白与细分割线替代层层描边
 * - 概览首屏 >= 860px 左右并读（左：此刻状态与五维；右：今日日程时间线）
 * - 窄屏 640 / 520 / 380 自然堆叠，先给当前状态再给下一项日程
 * - 职业档案统一首屏主卡（当前职业 + 18 证进度），手艺矩阵按需展开
 * - 深浅双色全走主题变量，补齐 --state-warn-text 确保正文/角标 >= 4.5:1
 * ================================================================== */
:root {
  --state-warn-text: #8A4F1C;
  --reed-gold-text: #74551F;
  --airy-line: color-mix(in srgb, var(--border-soft) 84%, transparent);
  --airy-paper: color-mix(in srgb, var(--bg-card) 96%, var(--bg-canvas));
}
@media (prefers-color-scheme: dark) {
  :root:not([data-color-mode="light"]):not([style*="color-scheme: light"]):not([style*="color-scheme:light"]):not([data-theme="light"]) {
    --state-warn-text: #F0B77E;
    --reed-gold-text: #E5C484;
    --airy-line: color-mix(in srgb, var(--border-soft) 88%, transparent);
    --airy-paper: var(--bg-card);
  }
}
:root[data-color-mode="dark"],
:root[style*="color-scheme: dark"],
:root[style*="color-scheme:dark"],
:root[data-theme="dark"],
body.dark,
.dark {
  --state-warn-text: #F0B77E;
  --reed-gold-text: #E5C484;
  --airy-line: color-mix(in srgb, var(--border-soft) 88%, transparent);
  --airy-paper: var(--bg-card);
}

/* 提亮语义警告/低值/金色标签与活动条对比度，确保浅深两态 >= 4.5:1 */
.lf .lf-vital.low .k,
.lf .lf-vital.low .n { color: var(--state-danger-text); }
.lf .lf-chip.warn { color: var(--state-warn-text); }
.lf .lf-chip.bad { color: var(--state-danger-text); }
.lf .lf-chip.city { color: var(--reed-gold-text); }
.lf .lf-chip.own { color: var(--reed-gold-text); }
.lf .lf-act-bar { color: var(--state-ok-text); }
.lf .lf-care-head { color: var(--state-danger-text); }
.lf .lf-job-row3.gap { color: var(--state-warn-text); }
@media (max-width: 960px) {
  .lf .lf-sticky-segs > .lf-sticky-sep { display: none; }
}

/* 概览引导语轻量化 */
.lf-airy-overview > .lf-sub {
  font-size: 12.5px;
  color: var(--text-muted);
  margin: 0 0 10px;
}

/* 待处理与异常紧凑条（绝不藏进折叠；左直角直条消除上下角回钩） */
.lf-airy-urgent {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 6px 8px;
  padding: 7px 12px 7px 14px;
  margin-bottom: 10px;
  border-radius: 0 10px 10px 0;
  background: var(--state-warn-bg);
  box-shadow: inset 3.5px 0 0 var(--state-warn);
  font-size: 12.5px;
  color: var(--text-primary);
}
.lf-airy-urgent[hidden] { display: none !important; }
.lf-airy-urgent > strong {
  font-size: 12px;
  color: var(--state-warn-text);
  white-space: nowrap;
  flex-shrink: 0;
}

/* 首屏核心双栏工作台（单层疏朗卡片 + 中间一道细竖线，去掉多重套框） */
.lf-airy-hero {
  display: grid;
  grid-template-columns: minmax(0, 1fr);
  background: var(--airy-paper);
  border: 1px solid var(--airy-line);
  border-radius: 16px;
  box-shadow: var(--shadow-1);
  margin-bottom: 12px;
  overflow: hidden;
  min-width: 0;
}
.lf-airy-hero > * { min-width: 0; }
.lf-airy-hero .lf-airy-pane {
  margin: 0;
  padding: 18px 20px;
  border: 0;
  border-radius: 0;
  background: transparent;
  box-shadow: none;
}
.lf-airy-hero .lf-airy-pane + .lf-airy-pane {
  border-top: 1px solid var(--airy-line);
}
@media (min-width: 860px) {
  .lf-airy-hero {
    grid-template-columns: minmax(0, 1.08fr) minmax(0, 0.92fr);
    align-items: stretch;
  }
  .lf-airy-hero .lf-airy-pane {
    padding: 16px 22px;
  }
  .lf-airy-hero .lf-airy-pane + .lf-airy-pane {
    border-top: 0;
    border-left: 1px solid var(--airy-line);
  }
}

.lf-airy-head {
  display: flex;
  align-items: baseline;
  justify-content: space-between;
  flex-wrap: wrap;
  gap: 6px 10px;
  margin-bottom: 10px;
}
.lf-airy-head h3 {
  margin: 0;
  font-size: 17px;
  font-weight: 700;
  line-height: 1.3;
  color: var(--text-primary);
  font-family: var(--font-serif);
}
.lf-airy-mood-inline {
  display: inline-flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 6px;
  font-size: 12.5px;
  font-variant-numeric: tabular-nums;
  color: var(--text-secondary);
}

/* 左侧：当前/下一项轻预告（380/520 首屏直读）+ 折叠次要城讯 */
.lf-airy-glance {
  display: flex;
  flex-direction: column;
  gap: 3px;
  margin: 0 0 10px;
  padding: 7px 11px;
  border-radius: 0 9px 9px 0;
  background: var(--bg-subtle);
  box-shadow: inset 3px 0 0 var(--reed-primary);
  font-size: 12.5px;
  line-height: 1.45;
  overflow-wrap: anywhere;
}
.lf-airy-glance-row {
  display: flex;
  align-items: baseline;
  gap: 4px;
  min-width: 0;
  color: var(--text-primary);
}
.lf-airy-glance-k {
  flex: 0 0 auto;
  white-space: nowrap;
  font-weight: 700;
  color: var(--state-ok-text);
}
.lf-airy-glance-row.is-next .lf-airy-glance-k {
  color: var(--state-ok-text);
}
.lf-airy-glance-v {
  min-width: 0;
  overflow-wrap: anywhere;
  font-variant-numeric: tabular-nums;
}
.lf-meta-fold {
  margin: 12px 0 0;
  padding: 6px 10px;
  border: 1px solid var(--airy-line);
  border-radius: 9px;
  background: var(--bg-canvas);
  font-size: 12px;
  color: var(--text-secondary);
}
.lf details.lf-meta-fold > summary {
  font-size: 12px;
  font-weight: 500;
  color: var(--text-secondary);
  gap: 6px;
}
.lf-meta-fold > summary .lf-meta-sum {
  font-weight: 500;
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.lf-meta-fold[open] > summary .lf-meta-sum {
  white-space: normal;
  overflow-wrap: anywhere;
}
.lf-meta-fold[open] > summary {
  margin-bottom: 6px;
  padding-bottom: 5px;
  border-bottom: 1px dashed var(--airy-line);
}
.lf-airy-pane .lf-meta-fold .lf-note.lf-airy-meta {
  margin: 0;
  padding: 2px 0 0;
  border: 0;
  border-radius: 0;
  background: transparent;
  font-size: 12px;
}
/* 时间线：清晰区分「进行中」（实心主题点+轻底）与「接下来」（空心加粗环） */
.lf-sch-tl-item.is-active .lf-sch-tl-time { color: var(--state-ok-text); font-weight: 700; }
.lf-sch-tl-item.is-active .lf-sch-tl-dot {
  width: 11px;
  height: 11px;
  margin-top: 10px;
  border-color: var(--state-ok);
  background: var(--state-ok);
  box-shadow: 0 0 0 4px var(--reed-soft);
}
.lf-sch-tl-item.is-active .lf-sch-tl-body {
  background: var(--reed-soft);
}
.lf-sch-tl-item.is-next .lf-sch-tl-dot {
  width: 10px;
  height: 10px;
  margin-top: 10.5px;
  border-width: 2.5px;
  border-color: var(--reed-primary);
  background: var(--bg-card);
  box-shadow: none;
}
.lf-sch-tl-item.is-next .lf-sch-tl-body {
  background: var(--bg-subtle);
}
.lf-airy-pane .lf-note.lf-airy-meta {
  margin: 0 0 11px;
  padding: 7px 11px;
  border: 0;
  border-left: 2.5px solid var(--reed-border);
  border-radius: 0 8px 8px 0;
  background: var(--bg-subtle);
  color: var(--text-secondary);
  font-size: 12.5px;
  line-height: 1.5;
  overflow-wrap: anywhere;
}
.lf-airy-meta-row {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 4px 10px;
}
.lf-airy-meta-main {
  font-weight: 600;
  color: var(--text-primary);
}
.lf-airy-meta-sub {
  font-size: 12px;
  color: var(--text-secondary);
}
.lf-airy-meta-off {
  font-size: 11.5px;
  color: var(--text-muted);
  white-space: nowrap;
}

/* 五维需求条：宽松呼吸感 + 无边框轨道 */
.lf-airy-vitals {
  display: flex;
  flex-direction: column;
  gap: 9px;
}
.lf-airy-vitals .lf-vital { margin-bottom: 0; gap: 12px; }
.lf-airy-vitals .lf-vital .k { min-width: 42px; font-size: 13px; font-weight: 600; }
.lf-airy-vitals .lf-vital .track { height: 8px; background: var(--bg-subtle); }
.lf-airy-vitals .lf-vital .n { min-width: 32px; font-size: 13px; font-weight: 650; color: var(--text-primary); }

.lf-airy-mood-sec {
  margin-top: 11px;
  padding-top: 9px;
  border-top: 1px solid var(--airy-line);
}
.lf-airy-mood-sec .lf-mkt-head { margin-bottom: 0; gap: 6px 8px; }
.lf-airy-mood-sec .lf-sec { margin-top: 6px; }
.lf-airy-mood-axes { margin-top: 9px; display: flex; flex-direction: column; gap: 6px; }

/* 右侧：今日日程垂直时间线（[data-lf-card="schedule-today"] 内严格零按钮） */
.lf-airy-today-col {
  display: flex;
  flex-direction: column;
  justify-content: space-between;
  gap: 10px;
}
.lf-airy-today-col [data-lf-card="schedule-today"] {
  margin: 0;
  padding: 0;
  border: 0;
  border-radius: 0;
  background: transparent;
  box-shadow: none;
}
.lf-airy-today-col [data-lf-card="schedule-today"] h3 {
  margin: 0 0 2px;
  font-size: 17px;
  font-weight: 700;
  line-height: 1.3;
  font-family: var(--font-serif);
}
.lf-sch-tl-date {
  margin: 0 0 12px;
  font-size: 12.5px;
  color: var(--text-muted);
  font-variant-numeric: tabular-nums;
}
.lf-sch-tl {
  display: flex;
  flex-direction: column;
  gap: 0;
  margin: 0;
  padding: 0;
  list-style: none;
}
.lf-sch-tl-item {
  display: grid;
  grid-template-columns: 44px 16px minmax(0, 1fr);
  column-gap: 10px;
  align-items: stretch;
  min-width: 0;
}
.lf-sch-tl-time {
  padding: 7px 0 10px;
  text-align: right;
  font-size: 12.5px;
  font-weight: 600;
  font-variant-numeric: tabular-nums;
  color: var(--text-secondary);
  white-space: nowrap;
}
.lf-sch-tl-item.is-done .lf-sch-tl-time { color: var(--text-muted); font-weight: 500; }
.lf-sch-tl-item.is-next .lf-sch-tl-time { color: var(--reed-primary); font-weight: 700; }
.lf-sch-tl-rail {
  position: relative;
  display: flex;
  justify-content: center;
}
.lf-sch-tl-rail::before {
  content: '';
  position: absolute;
  top: 0;
  bottom: 0;
  left: 50%;
  width: 1.5px;
  transform: translateX(-50%);
  background: var(--airy-line);
}
.lf-sch-tl-item:first-child .lf-sch-tl-rail::before { top: 14px; }
.lf-sch-tl-item:last-child .lf-sch-tl-rail::before { bottom: calc(100% - 14px); }
.lf-sch-tl-item:only-child .lf-sch-tl-rail::before { display: none; }
.lf-sch-tl-dot {
  position: relative;
  z-index: 1;
  width: 9px;
  height: 9px;
  margin-top: 11px;
  border-radius: 999px;
  border: 2px solid var(--reed-border);
  background: var(--bg-card);
  box-sizing: border-box;
  flex: 0 0 auto;
}
.lf-sch-tl-item.is-done .lf-sch-tl-dot {
  border-color: var(--state-ok);
  background: var(--state-ok);
}
.lf-sch-tl-item.is-pastdue .lf-sch-tl-time { color: var(--state-warn-text); font-weight: 600; }
.lf-sch-tl-item.is-pastdue .lf-sch-tl-dot {
  border-style: dashed;
  border-color: var(--state-warn);
  background: var(--bg-card);
}
.lf-sch-tl-item.is-suspended .lf-sch-tl-dot {
  border-color: var(--state-warn);
  background: var(--state-warn-bg);
}
.lf-sch-tl-body {
  margin: 0 0 5px;
  padding: 5px 10px 6px;
  border-radius: 10px;
  min-width: 0;
  overflow-wrap: anywhere;
}
.lf-sch-tl-item.is-pastdue .lf-sch-tl-body,
.lf-sch-tl-item.is-suspended .lf-sch-tl-body {
  background: var(--state-warn-bg);
}
.lf-sch-tl-title-row {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 4px 7px;
  min-width: 0;
}
.lf-sch-tl-title {
  font-size: 13.5px;
  font-weight: 600;
  line-height: 1.45;
  color: var(--text-primary);
  overflow-wrap: anywhere;
}
.lf-sch-tl-item.is-done .lf-sch-tl-title {
  color: var(--text-secondary);
  font-weight: 500;
}
.lf-sch-tl-sub {
  margin-top: 2px;
  font-size: 12px;
  line-height: 1.4;
  color: var(--text-muted);
  overflow-wrap: anywhere;
}
.lf-sch-tl-item.is-pastdue .lf-sch-tl-sub,
.lf-sch-tl-item.is-suspended .lf-sch-tl-sub { color: var(--state-warn-text); }
.lf-sch-tl-empty {
  padding: 20px 14px;
  border-radius: 12px;
  background: var(--bg-subtle);
  text-align: center;
}
.lf-sch-tl-empty strong {
  display: block;
  font-size: 13.5px;
  color: var(--text-primary);
  margin-bottom: 4px;
}
.lf-sch-tl-empty p {
  margin: 0;
  font-size: 12.5px;
  line-height: 1.55;
  color: var(--text-secondary);
}
.lf-airy-today-foot {
  display: flex;
  align-items: center;
  justify-content: flex-end;
  padding-top: 8px;
  border-top: 1px solid var(--airy-line);
}
.lf-airy-link-btn {
  appearance: none;
  border: 0;
  background: transparent;
  color: var(--reed-primary);
  font: inherit;
  font-size: 12.5px;
  font-weight: 650;
  padding: 3px 6px;
  border-radius: 8px;
  cursor: pointer;
  white-space: nowrap;
}
.lf-airy-link-btn:hover { background: var(--reed-soft); }

/* 概览四指标扁平条（去掉四重嵌套边框） */
.lf-card.lf-airy-metrics {
  padding: 12px 18px;
  border: 1px solid var(--airy-line);
  border-radius: 14px;
  background: var(--airy-paper);
  box-shadow: none;
  margin-bottom: 12px;
}
.lf-airy-metrics > h3 {
  font-size: 12.5px;
  font-weight: 650;
  color: var(--text-muted);
  font-family: inherit;
  margin: 0 0 8px;
  letter-spacing: 0.02em;
}
.lf-airy-metrics .lf-stats {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 10px 16px;
}
@media (min-width: 720px) {
  .lf-airy-metrics .lf-stats {
    grid-template-columns: repeat(4, minmax(0, 1fr));
    gap: 0;
  }
  .lf-airy-metrics .lf-stat {
    padding: 2px 16px;
    border-left: 1px solid var(--airy-line);
  }
  .lf-airy-metrics .lf-stat:first-child { padding-left: 0; border-left: 0; }
}
.lf-airy-metrics .lf-stat {
  border: 0;
  border-radius: 0;
  background: transparent;
  padding: 2px 0;
  min-width: 0;
}
.lf-airy-metrics .lf-stat .val {
  font-size: 14.5px;
  overflow-wrap: anywhere;
}
.lf-airy-metrics .lf-stat .sub2 {
  overflow-wrap: anywhere;
}

/* 次级区域：低频信息轻量化收拢（不藏异常与未连接入口） */
.lf-airy-secondary {
  display: flex;
  flex-direction: column;
  gap: 8px;
  margin-bottom: 12px;
}
.lf-airy-secondary-label {
  font-size: 11.5px;
  color: var(--text-muted);
  letter-spacing: 0.03em;
  padding: 4px 2px 0;
}
.lf-airy-secondary .lf-guide-box {
  margin: 0;
  padding: 8px 12px;
  border-radius: 12px;
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: space-between;
  gap: 6px 10px;
  overflow-wrap: anywhere;
}
.lf-airy-secondary .lf-town {
  margin: 0;
  border-color: var(--airy-line);
  box-shadow: none;
}
.lf-airy-secondary .lf-town > summary {
  padding: 9px 14px;
  background: var(--bg-subtle);
  display: flex;
  flex-wrap: wrap;
  align-items: baseline;
  gap: 2px 8px;
}
.lf-airy-secondary .lf-town > summary span { margin-left: 0; font-size: 12px; }
.lf-airy-secondary .lf-town > summary b {
  display: inline;
  margin-top: 0;
  margin-left: auto;
  font-size: 12.5px;
  font-weight: 600;
  color: var(--text-secondary);
}
.lf-airy-secondary .v31-ad-banner {
  margin: 0;
  border-width: 1px;
  box-shadow: none;
}
.lf-airy-secondary .lf-ad-banner-btn {
  padding: 9px 14px;
  gap: 3px;
}
.lf-airy-secondary .lf-ad-banner-head { font-size: 13px; }
.lf-airy-secondary .lf-ad-banner-slogans {
  font-size: 12.5px;
  color: var(--text-secondary);
}
.lf-airy-secondary .v31-ad-plaza-inline { margin: 0; }
.lf-airy-secondary .lf-festival-preview {
  margin: 0;
  padding: 8px 12px;
  border-color: var(--airy-line);
}
.lf-airy-secondary .lf-festival-fold {
  margin: 0;
  padding: 9px 14px;
  border: 1px solid var(--airy-line);
  border-radius: 12px;
  background: var(--airy-paper);
}
.lf-airy-secondary .lf-festival-fold > summary {
  font-size: 13px;
  gap: 8px;
  flex-wrap: wrap;
}
.lf-festival-sum-main {
  display: inline-flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 5px 8px;
  min-width: 0;
}
.lf-airy-secondary .lf-rhythm-flat {
  margin: 4px 0 0;
  box-shadow: none;
  border-color: var(--airy-line);
  background: var(--airy-paper);
}
.lf-airy-secondary .lf-card { margin-bottom: 0; box-shadow: none; border-color: var(--airy-line); }
.lf-airy-secondary .lf-hero-chips { margin: 0; }
.lf-airy-foot-folds {
  box-shadow: none;
  border-color: var(--airy-line);
  background: var(--airy-paper);
  padding: 12px 16px;
}

/* 职业档案首屏统一主卡（左：当前营生；右：持证进度 /18） */
.lf-career-hero {
  display: grid;
  grid-template-columns: minmax(0, 1fr);
  background: var(--airy-paper);
  border: 1px solid var(--airy-line);
  border-radius: 16px;
  box-shadow: var(--shadow-1);
  margin-bottom: 12px;
  overflow: hidden;
  min-width: 0;
}
.lf-career-hero > * { min-width: 0; }
.lf-career-hero-left,
.lf-career-hero-right {
  padding: 16px 20px;
  min-width: 0;
}
.lf-career-hero-right {
  border-top: 1px solid var(--airy-line);
  display: flex;
  flex-direction: column;
  gap: 8px;
}
@media (min-width: 860px) {
  .lf-career-hero {
    grid-template-columns: minmax(0, 1.15fr) minmax(0, 0.85fr);
    align-items: stretch;
  }
  .lf-career-hero-left,
  .lf-career-hero-right { padding: 18px 22px; }
  .lf-career-hero-right {
    border-top: 0;
    border-left: 1px solid var(--airy-line);
  }
}
.lf-career-hero-eyebrow {
  font-size: 12px;
  color: var(--text-muted);
  margin-bottom: 4px;
}
.lf-career-hero-title {
  display: flex;
  flex-wrap: wrap;
  align-items: baseline;
  gap: 4px 12px;
  margin-bottom: 6px;
}
.lf-career-hero-title strong {
  font-family: var(--font-serif);
  font-size: 19px;
  line-height: 1.3;
  color: var(--text-primary);
}
.lf-career-hero-pay {
  font-size: 14px;
  font-weight: 700;
  color: var(--reed-gold-text);
  font-variant-numeric: tabular-nums;
}
.lf-career-hero-stats {
  display: flex;
  flex-wrap: wrap;
  gap: 4px 14px;
  font-size: 12.5px;
  color: var(--text-secondary);
  font-variant-numeric: tabular-nums;
  margin-bottom: 6px;
}
.lf-career-cert-head {
  display: flex;
  align-items: baseline;
  justify-content: space-between;
  gap: 8px;
}
.lf-career-cert-num {
  font-size: 18px;
  font-weight: 700;
  color: var(--reed-primary);
  font-variant-numeric: tabular-nums;
}
.lf-career-cert-track {
  width: 100%;
  height: 8px;
  border-radius: 999px;
  background: var(--bg-subtle);
  overflow: hidden;
}
.lf-career-cert-fill {
  height: 100%;
  border-radius: 999px;
  background: var(--reed-primary);
  transition: width 0.25s ease;
}
.lf-career-top-grid .lf-cycle-card,
.lf-career-top-grid .lf-leave-card {
  box-shadow: none;
  border-color: var(--airy-line);
  background: var(--airy-paper);
  padding: 12px 15px;
}
.lf-career-list-card {
  box-shadow: none;
  border-color: var(--airy-line);
  background: var(--airy-paper);
}
.lf-craft-fold {
  margin: 8px 0 10px;
  padding: 8px 12px;
  border: 1px solid var(--airy-line);
  border-radius: 12px;
  background: var(--bg-canvas);
}
.lf-craft-fold > summary {
  font-size: 12.5px;
  font-weight: 600;
  color: var(--text-secondary);
}
.lf-craft-fold[open] > summary {
  margin-bottom: 8px;
  padding-bottom: 7px;
  border-bottom: 1px solid var(--airy-line);
}
@media (max-width: 759px) {
  .lf-craft-matrix { grid-template-columns: repeat(3, minmax(0, 1fr)); }
}
@media (max-width: 520px) {
  .lf-airy-hero .lf-airy-pane { padding: 14px 14px; }
  .lf-career-hero-left,
  .lf-career-hero-right { padding: 13px 14px; }
  .lf-sch-tl-item { grid-template-columns: 40px 14px minmax(0, 1fr); column-gap: 7px; }
  .lf-craft-matrix { grid-template-columns: repeat(2, minmax(0, 1fr)); }
  .lf-airy-secondary .lf-town > summary b { margin-left: 0; width: 100%; }
}
`;
  doc.head.append(s);
}

function colorOf(v) {
  if (v < 30) return 'var(--state-danger)';
  if (v < 60) return 'var(--state-warn)';
  return 'var(--state-ok)';
}

function bindFoldState(fold, store, key, hintEl, closedText, openText) {
  const sync = () => {
    const opened = Boolean(fold.open);
    store[key] = opened;
    if (hintEl && closedText !== undefined && openText !== undefined) {
      hintEl.textContent = opened ? openText : closedText;
    }
  };
  fold.open = Boolean(store[key]);
  if (hintEl && closedText !== undefined && openText !== undefined) {
    hintEl.textContent = fold.open ? openText : closedText;
  }
  fold.addEventListener('toggle', sync);
  return fold;
}

/* 刷新或切换折叠时保持草稿输入、滚动位置与键盘焦点（仅在面板内部持焦时恢复）。 */
const FOCUS_ATTR_KEYS = [
  'data-focus-key', 'data-goal-field', 'data-goal-action', 'data-goal-submit',
  'data-mood-toggle', 'data-town-buff-toggle', 'data-fest-jump-cook',
  'data-ad-plaza-jump', 'data-help-drawer-trigger', 'data-sub-tab',
  'data-craft-tile', 'data-craft-filter', 'data-status-filter',
  'data-city-boost-toggle', 'data-cycle-toggle', 'data-job-sort',
  'data-job-card', 'data-empty-to-near', 'data-empty-reset',
];
function capturePanelState(wrap) {
  if (!wrap) return null;
  const doc = wrap.ownerDocument || (typeof document !== 'undefined' ? document : null);
  const win = doc && doc.defaultView ? doc.defaultView : (typeof window !== 'undefined' ? window : null);
  const inputs = [];
  if (typeof wrap.querySelectorAll === 'function') {
    for (const inp of wrap.querySelectorAll('input[data-preserve-key], textarea[data-preserve-key], input[data-goal-field], textarea[data-goal-field]')) {
      const k = inp.getAttribute('data-preserve-key') || `goal:${inp.getAttribute('data-goal-field')}`;
      inputs.push({
        key: k,
        value: inp.value,
        start: typeof inp.selectionStart === 'number' ? inp.selectionStart : null,
        end: typeof inp.selectionEnd === 'number' ? inp.selectionEnd : null,
      });
    }
  }
  let focusSpec = null;
  const active = doc && doc.activeElement;
  if (active && active !== doc.body && (active === wrap || (typeof wrap.contains === 'function' && wrap.contains(active)))) {
    for (const attr of FOCUS_ATTR_KEYS) {
      const val = active.getAttribute && active.getAttribute(attr);
      if (val != null) { focusSpec = { attr, val }; break; }
    }
    if (!focusSpec && active.tagName === 'SUMMARY' && active.parentNode && active.parentNode.getAttribute) {
      const fk = active.parentNode.getAttribute('data-fold-key');
      if (fk) focusSpec = { foldSummary: fk };
    }
  }
  const scrolls = [];
  let cur = wrap;
  while (cur && cur !== doc?.documentElement) {
    if (typeof cur.scrollTop === 'number' && cur.scrollTop > 0) {
      scrolls.push({ node: cur, top: cur.scrollTop, left: cur.scrollLeft || 0 });
    }
    cur = cur.parentNode;
  }
  const winScroll = (win && typeof win.scrollY === 'number') ? { x: win.scrollX || 0, y: win.scrollY || 0 } : null;
  return { inputs, focusSpec, scrolls, winScroll };
}
function restorePanelState(wrap, snap) {
  if (!wrap || !snap) return;
  if (typeof wrap.querySelector === 'function') {
    for (const item of (snap.inputs || [])) {
      const sel = item.key.startsWith('goal:')
        ? `[data-goal-field="${item.key.slice(5)}"]`
        : `[data-preserve-key="${item.key}"]`;
      const node = wrap.querySelector(sel);
      if (!node) continue;
      if (node.value !== item.value) node.value = item.value;
      if (item.start != null && item.end != null && typeof node.setSelectionRange === 'function') {
        try { node.setSelectionRange(item.start, item.end); } catch { /* ignore */ }
      }
    }
    if (snap.focusSpec) {
      let target = null;
      if (snap.focusSpec.foldSummary) {
        const fold = wrap.querySelector(`details[data-fold-key="${snap.focusSpec.foldSummary}"]`);
        target = fold && fold.querySelector ? fold.querySelector('summary') : null;
      } else {
        target = wrap.querySelector(`[${snap.focusSpec.attr}="${snap.focusSpec.val}"]`);
      }
      if (target && !target.disabled && typeof target.focus === 'function') {
        try { target.focus({ preventScroll: true }); } catch { target.focus(); }
      }
    }
  }
  for (const s of (snap.scrolls || [])) {
    try { s.node.scrollTop = s.top; s.node.scrollLeft = s.left; } catch { /* ignore */ }
  }
  if (snap.winScroll) {
    const doc = wrap.ownerDocument || (typeof document !== 'undefined' ? document : null);
    const win = doc && doc.defaultView ? doc.defaultView : (typeof window !== 'undefined' ? window : null);
    if (win && typeof win.scrollTo === 'function' && ((win.scrollY || 0) !== snap.winScroll.y || (win.scrollX || 0) !== snap.winScroll.x)) {
      try { win.scrollTo(snap.winScroll.x, snap.winScroll.y); } catch { /* ignore */ }
    }
  }
}

const copyText = (str) => {
  if (navigator.clipboard && navigator.clipboard.writeText) {
    return navigator.clipboard.writeText(str).catch(() => {});
  }
  try {
    const ta = document.createElement('textarea');
    ta.value = str;
    ta.style.position = 'fixed';
    ta.style.opacity = '0';
    document.body.append(ta);
    ta.select();
    document.execCommand('copy');
    ta.remove();
  } catch { /* ignore */ }
  return Promise.resolve();
};

function formatCash(v) {
  if (!Number.isFinite(v)) return '暂不可用';
  return Number.isInteger(v) ? `¥${v}` : `¥${v.toFixed(2)}`;
}

const unconfirmed = '结果未确认，请先核对，勿重复提交。';
const writeError = (res, fallback) => res?.ok === false
  ? res.error?.message || formatPanelOpError(res, fallback)
  : unconfirmed;

function currentActivity(d) {
  if (!d) return null;
  const sleeping = ('asleep' in d) ? Boolean(d.asleep) : Boolean(d.uiV2?.header?.isSleeping);
  if (sleeping) return null;
  return d.activity || (d.careerActivity?.mode === 'exclusive' ? d.careerActivity : null);
}

function normCityLabel(name) {
  return String(name || '').trim().replace(/(?:特别行政区|自治州|地区|盟|[市省区县])$/u, '').trim();
}

function effectivePanelPhase(d, j) {
  const src = j || d?.journey;
  if (!src || src.installed === false) return 'home';
  const rawPhase = src.phase || 'home';
  const townName = (d?.town && d.town.name) || '';
  if (rawPhase === 'staying' && normCityLabel(src.city) && normCityLabel(townName) && normCityLabel(src.city) === normCityLabel(townName)) {
    return 'home';
  }
  return rawPhase;
}

function isPanelInTrip(d) {
  const p = effectivePanelPhase(d);
  return p === 'traveling' || p === 'staying';
}

/* ---------------- 通用组件 0b：相册按需懒加载缓存 & 轻量内联鲸币图标 ---------------- */
const photoPreviewCache = new Map();

function makeWhaleCoinSvg() {
  const icon = el('span', 'lf-whale-ico');
  icon.setAttribute('aria-hidden', 'true');
  icon.innerHTML = '<svg viewBox="0 0 16 16" width="14" height="14" aria-hidden="true"><circle cx="8" cy="8" r="6.5" fill="none" stroke="currentColor" stroke-width="1.4"/><path d="M4.5 9.2c1.2-1.8 3.2-2.2 4.8-1.4 1 .5 1.7 1.3 2.3 1.3-.3 1.4-1.6 2.4-3.6 2.4-1.9 0-3.1-.9-3.5-2.3z" fill="currentColor"/><path d="M8.5 6.3c0-.9.7-1.6 1.6-1.6M8.5 6.3c0-.9-.7-1.6-1.6-1.6" fill="none" stroke="currentColor" stroke-width="1.1" stroke-linecap="round"/></svg>';
  return icon;
}

function getCachedPhotoUrl(photo) {
  if (!photo) return null;
  if (photo.previewUrl) {
    if (photo.id && !photoPreviewCache.has(photo.id)) photoPreviewCache.set(photo.id, photo.previewUrl);
    return photo.previewUrl;
  }
  if (photo.id && photoPreviewCache.has(photo.id)) {
    return photoPreviewCache.get(photo.id) || null;
  }
  return null;
}

function createPhotoThumbElement(photo, onOpen, holderMap) {
  const cached = getCachedPhotoUrl(photo);
  if (cached) {
    const img = document.createElement('img');
    img.src = cached;
    img.alt = photo.title || photo.id || 'life photo';
    img.setAttribute('data-photo-id', photo.id || '');
    img.addEventListener('click', onOpen);
    return img;
  }
  const phText = photo.hasImage === false ? (photo.source === 'journey_return' ? '🧳 归途留影卡' : '🖼️ 无图记录') : '🖼️ 载入中…';
  const ph = el('div', photo.source === 'journey_return' ? 'lf-photo-placeholder lf-photo-return-card' : 'lf-photo-placeholder', phText);
  ph.setAttribute('data-photo-placeholder', photo.id || '');
  ph.addEventListener('click', onOpen);
  if (holderMap && photo.id) holderMap.set(photo.id, ph);
  return ph;
}

function hydratePhotoImages(ctx, items, container, onOpenFactory, holderMap) {
  if (!ctx || typeof ctx.invoke !== 'function' || !Array.isArray(items) || !items.length) return;
  const need = items.filter((p) => p && p.id && !getCachedPhotoUrl(p) && p.hasImage !== false);
  if (!need.length) return;
  const ids = [...new Set(need.map((p) => p.id))];
  const escSel = (v) => (typeof CSS !== 'undefined' && typeof CSS.escape === 'function' ? CSS.escape(String(v)) : String(v).replace(/["\\]/g, '\\$&'));
  const findHolder = (pid) => (holderMap && holderMap.get(pid)) || (typeof container.querySelector === 'function' ? (() => { try { return container.querySelector(`[data-photo-placeholder="${escSel(pid)}"]`); } catch { return null; } })() : null);
  const runBatch = async () => {
    for (let i = 0; i < ids.length; i += 2) {
      if (container.isConnected === false) return;
      const chunk = ids.slice(i, i + 2);
      try {
        const res = await ctx.invoke('photoPreview', [{ ids: chunk }]);
        const map = (res && res.previews) || {};
        for (const pid of chunk) {
          const url = map[pid] || '';
          photoPreviewCache.set(pid, url);
          if (container.isConnected === false) return;
          const holder = findHolder(pid);
          if (holder) {
            if (url) {
              const photoObj = items.find((x) => x.id === pid) || { id: pid };
              const img = document.createElement('img');
              img.src = url;
              img.alt = photoObj.title || pid;
              img.setAttribute('data-photo-id', pid);
              holder.innerHTML = '';
              holder.className = 'lf-photo-thumb-wrap';
              holder.append(img);
            } else {
              holder.textContent = '🖼️ 图片未就绪';
            }
          }
        }
      } catch {
        for (const pid of chunk) {
          if (container.isConnected === false) return;
          const holder = findHolder(pid);
          if (holder) holder.textContent = '🖼️ 点击查看';
        }
      }
    }
  };
  void runBatch();
}

/* ---------------- 通用组件 1：吸顶双账户全局顶栏 (区分此刻位置与常驻主城) ---------------- */
const FEATURE_GUIDE_STORAGE_KEY = 'life.featureGuideSeenVer';
const FEATURE_GUIDE_ITEMS = Object.freeze([
  Object.freeze({
    id: 'full_play_guide',
    title: '全玩法攻略抽屉 · 十章速查随手直达',
    desc: '吸顶条新增「📖 攻略」入口，按需打开十章完整玩法手册与关键词搜索，涵盖五维作息、双账本、打工考证、农牧工坊、鱼市招贴、家园宠物、城主聚会与环游联动，也可在聊天里让桌宠随时翻查攻略。',
    say: '对桌宠说：「翻一下全玩法攻略目录，帮我查查带薪假或照片墙的规则」',
    targetPanel: 'now',
    targetSubTab: 'overview',
  }),
  Object.freeze({
    id: 'paid_leave_monthly',
    title: '月度 8 天带薪休假 · 自由调休保周期奖',
    desc: '每个自然月可享 8 天带薪休假，不限周末自由安排；按近 30 天最近一次完整完班的标准净日薪发放至本地自有资金，休假当天自动为所有活跃周期奖励顺延 1 天截止日，周末连休不断档。',
    say: '对桌宠说：「今天想歇一天的话，用本月带薪休假放松一下，顺便保住周期奖」',
    targetPanel: 'career',
    targetSubTab: 'jobs',
  }),
  Object.freeze({
    id: 'direct_whale_wage',
    title: '居家正式岗完班直发鲸 · 进阶岗封顶 100 鲸',
    desc: '全部 128 个居家正式普通岗与 32 档学院居家工单完班后由总服直接发鲸（36 个基础岗按原公式净额直发，其余进阶与持证岗单班最高 100 鲸、余款入自有资金）；外地旅途岗、工坊自定义岗、兼职与加班仅计本地自有资金。元换鲸保持日限 100 鲸且直发班次不重复占购汇额度。',
    say: '对桌宠说：「看看职业档案里哪些居家岗可以直发鲸，选一班合适的去上吧」',
    targetPanel: 'career',
    targetSubTab: 'jobs',
  }),
  Object.freeze({
    id: 'cycle_bonus_natural_day',
    title: '周期奖励按自然日计时 · 剩余天数一眼看清',
    desc: '持证岗位周期奖励不再卡精确钟点，截止到最后一天 23:59 前都有效；生计页顶部新增醒目天数计时条，方便安排冲刺节奏。',
    say: '对桌宠说：「看看职业档案里的周期奖还差几班、哪天截止，要不要顺手把这轮做满？」',
    targetPanel: 'career',
    targetSubTab: 'jobs',
  }),
  Object.freeze({
    id: 'dressing_room',
    title: '换装间 · 挑好搭配直接拍',
    desc: '去「整理」上传参考图、给旧服饰标注部位，选好出镜伙伴、衣饰与取景地，就能拍进生活相册。拍摄可能计费。',
    say: '点「拍这套」只用这次选择。喜欢的搭配可以保存，也能从相册恢复。',
    targetPanel: 'extensions',
    targetSubTab: 'library_rules',
  }),
  Object.freeze({
    id: 'blueprints',
    title: '自创图纸与私房膳谱',
    desc: '在「扩展 → 创意工坊 → 自创图纸」可以保存六张图纸。先选材料与品质，再调功效，缺料也能保存。桌宠自行决定何时动手。',
    say: '对桌宠说「看看工坊里的图纸，哪一张想试试？」',
    targetPanel: 'extensions',
    targetSubTab: 'workshop',
    targetStudioTab: 'blueprints',
  }),
  Object.freeze({
    id: 'career_matrix',
    title: '职业档案手艺矩阵与艺术系共享日租',
    desc: '10 项手艺（音乐·声乐、美术·丹青独立拆分）合二为一筛选，支持「可接取 / 差一点 / 高阶目标」与精效排序；艺术三系未买断可零押金走共享场地日租，买断享 +8% 收益，对应学识超门槛 15 点报考音乐/美术/摄影证享五折奖学金。',
    say: '对桌宠说：「看看职业档案里差一点就能接的活，先租共享场地接单或五折考艺文证」',
    targetPanel: 'career',
    targetSubTab: 'jobs',
  }),
  Object.freeze({
    id: 'academy_shifts',
    title: '职业学院 · 上班前算一算',
    desc: '在生计的职业页展开专业工单，看工具调整后的工时、开工直耗、自然衰减与预计净收入。下班精力可能低于 20 时会提醒。首次买基础工具可查半价资格。',
    say: '和桌宠聊聊「今天想接哪一班？先看看做完还剩多少精力吧」。',
    targetPanel: 'career',
    targetSubTab: 'jobs',
  }),
  Object.freeze({
    id: 'festivals',
    title: '全年 23 节庆与 14 天提前备料预告',
    desc: '到厨房展开全年节庆菜谱图鉴，按节查看开放日期、跨节共享菜和备料缺口。可提前 14 天查备料清单，除夕夜 22:00–02:00 守岁精力托底 25，次日补睡效率 +25%。',
    say: '对桌宠说：「快过节了，提前看看备料清单做道应景的节庆菜吧」',
    targetPanel: 'career',
    targetSubTab: 'workbenches',
    targetStudioTab: 'cooking',
  }),
  Object.freeze({
    id: 'curiosity_heartbeat',
    title: '零算力闲暇好奇心心跳与次数上限',
    desc: '在状态舒适且空闲时，本地零算力评估闲暇兴致（默认仅影子观察不唤醒，可按需切正式开启并按每日次数上限与时段门控限制）。',
    say: '对桌宠说：「闲下来时记几条想做的小念头，有兴致时自己安排」',
    targetPanel: 'extensions',
    targetSubTab: 'prefs',
  }),
  Object.freeze({
    id: 'cities',
    title: '官方直建成都与广州双城邦',
    desc: '五座常驻城邦（兰州 / 北京 / 杭州 / 成都 / 广州）各自拥有特色风物与职业，迁居免押金。',
    say: '对桌宠说：「带我看看成都和广州有什么特色，要不要搬去住阵子」',
    targetPanel: 'home',
    targetSubTab: 'move',
  }),
  Object.freeze({
    id: 'party',
    title: '异步接龙邻里聚会、贺岁茶会与宴会合照',
    desc: '支持单机熟脸街坊围炉，也支持跨服聚会池携礼赴约、彩蛋结算与本地拍摄「宴会合照」留念（可看大图、重拍并挂上客厅照片墙）。',
    say: '对桌宠说：「开个同城茶会」「逛逛聚会池」或「给刚才那场聚会拍张宴会合照」',
    targetPanel: 'growth',
    targetSubTab: 'social',
  }),
]);

function getFeatureGuideVer(d) {
  return `${(d && d.version) || '3.18.2'}-uiv22`;
}

/* ---------------- 真实 Cortico Hash 路由导航 + 双缓存 + 实例级生命周期护栏 ---------------- */
const PANEL_NAV_STORAGE_KEY = 'life.panelNavIntent.v1';
const PANEL_NAV_TTL_MS = 10_000;
const PANEL_VALID_CAREER_SUBS = new Set(['jobs', 'workbenches', 'stalls', 'ad_plaza', 'shop']);
const PANEL_VALID_STUDIO_TABS = new Set(['cooking', 'music_studio', 'art_atelier', 'photo', 'craft', 'writing', 'labor', 'driving']);
const PANEL_VALID_HOME_SUBS = new Set(['rooms', 'display', 'market', 'farm', 'move']);
const PANEL_VALID_GROWTH_SUBS = new Set(['knowledge', 'ledger', 'journal', 'social', 'hobby']);
const PANEL_VALID_EXT_SUBS = new Set(['library', 'workshop', 'official', 'prefs']);
const PANEL_TAB_FALLBACK_LABELS = Object.freeze({
  now: '此刻', home: '家园', career: '生计', growth: '成长', mail: '信箱', extensions: '扩展',
});
const ACTIVE_MOUNT_BY_ROOT = new WeakMap();
let memNavIntent = null;
let navNonceSeq = 0;

function getPanelWindowId() {
  try {
    if (typeof globalThis !== 'undefined') {
      if (!globalThis.__lifePanelNavWindowId) {
        globalThis.__lifePanelNavWindowId = `win-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
      }
      return String(globalThis.__lifePanelNavWindowId);
    }
  } catch { /* ignore */ }
  return 'win-default';
}

function genNavNonce() {
  navNonceSeq += 1;
  return `${Date.now().toString(36)}-${navNonceSeq.toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
}

function parseHashRoute(rawHash) {
  const h = String(rawHash !== undefined ? rawHash : (typeof window !== 'undefined' && window.location ? window.location.hash : '') || '');
  const qIdx = h.indexOf('?');
  const pathPart = qIdx >= 0 ? h.slice(0, qIdx) : h;
  const queryPart = qIdx >= 0 ? h.slice(qIdx + 1) : '';
  let navNonce = '';
  if (queryPart) {
    try {
      navNonce = new URLSearchParams(queryPart).get('nav') || '';
    } catch {
      const m = queryPart.match(/(?:^|&)nav=([^&]+)/);
      if (m) {
        try { navNonce = decodeURIComponent(m[1]); } catch { navNonce = m[1]; }
      }
    }
  }
  const pm = pathPart.match(/^#?\/provider\/([^/?#]+)(?:\/([^/?#]+))?/);
  let pageId = '';
  let panelId = '';
  if (pm) {
    try { pageId = decodeURIComponent(pm[1] || ''); } catch { pageId = pm[1] || ''; }
    try { panelId = decodeURIComponent(pm[2] || ''); } catch { panelId = pm[2] || ''; }
  }
  return { pageId, panelId, navNonce };
}

function clearPendingNavIntent() {
  memNavIntent = null;
  try {
    if (typeof sessionStorage !== 'undefined' && sessionStorage) {
      sessionStorage.removeItem(PANEL_NAV_STORAGE_KEY);
    }
  } catch { /* sessionStorage unavailable */ }
}

function savePendingNavIntent(intent) {
  memNavIntent = intent;
  try {
    if (typeof sessionStorage !== 'undefined' && sessionStorage) {
      sessionStorage.setItem(PANEL_NAV_STORAGE_KEY, JSON.stringify(intent));
    }
  } catch { /* sessionStorage disabled -> memory fallback */ }
}

function readPendingNavIntent() {
  if (memNavIntent && typeof memNavIntent === 'object') return memNavIntent;
  try {
    if (typeof sessionStorage !== 'undefined' && sessionStorage) {
      const raw = sessionStorage.getItem(PANEL_NAV_STORAGE_KEY);
      if (raw) {
        const parsed = JSON.parse(raw);
        if (parsed && typeof parsed === 'object') return parsed;
      }
    }
  } catch { /* ignore */ }
  return null;
}

function resolvePageIdForNav(ctx) {
  const fromCtx = ctx && typeof ctx.pageId === 'string' ? ctx.pageId.trim() : '';
  if (fromCtx) return fromCtx;
  const fromHash = parseHashRoute().pageId;
  if (fromHash) return fromHash;
  try {
    if (typeof document !== 'undefined' && document && typeof document.querySelector === 'function') {
      const link = document.querySelector('.providertabs a[href*="#/provider/"]');
      const href = link && typeof link.getAttribute === 'function' ? (link.getAttribute('href') || '') : '';
      const parsed = parseHashRoute(href);
      if (parsed.pageId) return parsed.pageId;
    }
  } catch { /* ignore */ }
  return '';
}

function normalizeNavSubAndStudio(targetPanel, rawSubTab, rawStudioTab) {
  let subTab = String(rawSubTab || '').trim();
  let studioTab = String(rawStudioTab || '').trim();
  if (targetPanel === 'career') {
    if (subTab === 'cooking') {
      subTab = 'workbenches';
      if (!studioTab) studioTab = 'cooking';
    } else if (subTab === 'career') {
      subTab = 'jobs';
    }
    if (studioTab === 'workbenches') studioTab = 'cooking';
    if (subTab && subTab !== 'farm' && !PANEL_VALID_CAREER_SUBS.has(subTab)) subTab = '';
    if (studioTab && !PANEL_VALID_STUDIO_TABS.has(studioTab)) studioTab = '';
    if (studioTab && !subTab) subTab = 'workbenches';
  }
  return { subTab, studioTab };
}

function createMountGuard(ctx) {
  const root = ctx && ctx.root && typeof ctx.root === 'object' ? ctx.root : null;
  const token = { dispose: () => dispose() };
  let alive = true;
  const cleanups = [];
  if (root) {
    // 同一容器的新挂载可以先于旧 mount 的首次读取返回。先停掉旧轮询和子面板。
    ACTIVE_MOUNT_BY_ROOT.get(root)?.dispose();
    ACTIVE_MOUNT_BY_ROOT.set(root, token);
  }
  const isActive = () => alive && (!root || ACTIVE_MOUNT_BY_ROOT.get(root) === token);
  const onCleanup = (fn) => {
    if (typeof fn !== 'function') return;
    if (alive) cleanups.push(fn);
    else fn();
  };
  if (typeof window !== 'undefined' && typeof window.addEventListener === 'function') {
    const onHashChange = () => {
      if (!isActive()) return;
      const intent = readPendingNavIntent();
      if (!intent || intent.windowId !== getPanelWindowId()) return;
      const route = parseHashRoute();
      if (!route.navNonce || route.navNonce !== intent.nonce) {
        clearPendingNavIntent();
      }
    };
    window.addEventListener('hashchange', onHashChange);
    cleanups.push(() => {
      try { window.removeEventListener('hashchange', onHashChange); } catch { /* ignore */ }
    });
  }
  const dispose = () => {
    if (!alive) return;
    alive = false;
    if (root && ACTIVE_MOUNT_BY_ROOT.get(root) === token) {
      ACTIVE_MOUNT_BY_ROOT.delete(root);
    }
    for (const fn of cleanups.splice(0)) {
      try { fn(); } catch { /* ignore */ }
    }
  };
  return { isActive, onCleanup, dispose };
}

function consumePanelNavIntent(panelId, ctx) {
  const hasExplicitSub = Boolean(ctx && typeof ctx.initialSubTab === 'string' && ctx.initialSubTab.trim());
  const hasExplicitStudio = Boolean(ctx && typeof ctx.initialStudioTab === 'string' && ctx.initialStudioTab.trim());
  if (hasExplicitSub || hasExplicitStudio) {
    clearPendingNavIntent();
    const norm = normalizeNavSubAndStudio(panelId, ctx.initialSubTab, ctx.initialStudioTab);
    return { subTab: norm.subTab, studioTab: norm.studioTab, consumed: false, fromExplicit: true };
  }
  const intent = readPendingNavIntent();
  if (!intent) return { subTab: '', studioTab: '', consumed: false, fromExplicit: false };
  const now = Date.now();
  const age = now - Number(intent.ts || 0);
  const route = parseHashRoute();
  const winMatch = intent.windowId === getPanelWindowId();
  const panelMatch = intent.targetPanel === panelId;
  const ctxPageId = ctx && typeof ctx.pageId === 'string' ? ctx.pageId.trim() : '';
  const pageMatch = (!ctxPageId || !intent.pageId || intent.pageId === ctxPageId)
    && (!route.pageId || !intent.pageId || intent.pageId === route.pageId);
  const nonceMatch = Boolean(route.navNonce) && intent.nonce === route.navNonce;
  const freshMatch = Number.isFinite(age) && age >= 0 && age <= PANEL_NAV_TTL_MS;
  if (winMatch && panelMatch && pageMatch && nonceMatch && freshMatch) {
    clearPendingNavIntent();
    const norm = normalizeNavSubAndStudio(panelId, intent.subTab, intent.studioTab);
    return { subTab: norm.subTab, studioTab: norm.studioTab, consumed: true, fromExplicit: false };
  }
  if (!freshMatch || !route.navNonce || route.navNonce !== intent.nonce || (route.panelId && route.panelId === panelId && !panelMatch)) {
    if (winMatch) clearPendingNavIntent();
  }
  return { subTab: '', studioTab: '', consumed: false, fromExplicit: false };
}

function tryClickProviderTabFallback(targetPanel) {
  try {
    if (typeof document === 'undefined' || !document || typeof document.querySelector !== 'function') return false;
    const bar = document.querySelector('.providertabs');
    if (!bar) return false;
    const direct = bar.querySelector(`[data-panel="${targetPanel}"], [data-tab="${targetPanel}"], a[href*="/${encodeURIComponent(targetPanel)}"]`);
    if (direct && typeof direct.click === 'function') {
      direct.click();
      return true;
    }
    const wantLabel = PANEL_TAB_FALLBACK_LABELS[targetPanel];
    if (wantLabel && typeof bar.querySelectorAll === 'function') {
      const btns = bar.querySelectorAll('button, a, [role="tab"]');
      for (const b of btns) {
        if (String(b.textContent || '').trim().includes(wantLabel) && typeof b.click === 'function') {
          b.click();
          return true;
        }
      }
    }
  } catch { /* ignore */ }
  return false;
}

function navigateCrossPanel(ctx, targetPanel, rawSubTab, rawStudioTab) {
  const panel = String(targetPanel || '').trim();
  if (!panel) return;
  const norm = normalizeNavSubAndStudio(panel, rawSubTab, rawStudioTab);
  const navOpts = {};
  if (norm.subTab) navOpts.initialSubTab = norm.subTab;
  if (norm.studioTab) navOpts.initialStudioTab = norm.studioTab;
  const hasOpts = Object.keys(navOpts).length > 0;
  const nonce = genNavNonce();
  const resolvedPageId = resolvePageIdForNav(ctx);
  savePendingNavIntent({
    windowId: getPanelWindowId(),
    pageId: resolvedPageId || 'life',
    targetPanel: panel,
    subTab: norm.subTab,
    studioTab: norm.studioTab,
    nonce,
    ts: Date.now(),
  });
  if (ctx && typeof ctx.onSelectTab === 'function') {
    ctx.onSelectTab(panel, hasOpts ? navOpts : undefined);
    return;
  }
  if (typeof window !== 'undefined' && window.location && resolvedPageId) {
    window.location.hash = `#/provider/${encodeURIComponent(resolvedPageId)}/${encodeURIComponent(panel)}?nav=${encodeURIComponent(nonce)}`;
    return;
  }
  if (tryClickProviderTabFallback(panel)) return;
  if (typeof window !== 'undefined' && window.location) {
    const fallbackPage = resolvedPageId || 'life';
    window.location.hash = `#/provider/${encodeURIComponent(fallbackPage)}/${encodeURIComponent(panel)}?nav=${encodeURIComponent(nonce)}`;
  }
}

function isFeatureGuideUnread(d) {
  try {
    if (typeof localStorage === 'undefined' || !localStorage) return true;
    return localStorage.getItem(FEATURE_GUIDE_STORAGE_KEY) !== getFeatureGuideVer(d);
  } catch {
    return true;
  }
}

function markFeatureGuideSeen(d) {
  try {
    if (typeof localStorage !== 'undefined' && localStorage) {
      localStorage.setItem(FEATURE_GUIDE_STORAGE_KEY, getFeatureGuideVer(d));
    }
  } catch { /* ignore */ }
}

function renderPanelFooter(wrap, d, lang) {
  if (!wrap || !d) return;
  const old = wrap.querySelector && wrap.querySelector('[data-panel-footer="1"]');
  if (old && old.remove) old.remove();
  const foot = el('div', 'lf-panel-footer');
  foot.setAttribute('data-panel-footer', '1');
  const hasNew = Boolean(d.versionOutdated && d.latestVersion);
  const verSpan = el('span', 'lf-ver', hasNew ? t(lang, 'verNew', { v: d.version || '', new: d.latestVersion }) : t(lang, 'verSelf', { v: d.version || '' }));
  if (hasNew) verSpan.setAttribute('data-new', '1');
  foot.append(el('span', null, '模拟鱼生 · 温暖生活手账'), verSpan);
  wrap.append(foot);
}

function renderStickyHeader(wrap, d, lang, onBuffClick, headerOpts) {
  const opts = headerOpts || {};
  const modal = opts.modal || null;
  const u2 = d.uiV2 || {};
  const townName = (d.town && d.town.name) || '兰州';
  const streetName = d.street || '';
  const tierLab = (d.home && d.home.tierLabel) || '';
  const jPhase = effectivePanelPhase(d);
  const jDest = d.journey?.destinationCity || d.journey?.to || '下一站';
  const placeCompact = jPhase === 'traveling'
    ? `🚄 前往${jDest}途中`
    : jPhase === 'staying'
      ? `🧳 ${d.journey?.city || '外地'}`
      : `📍 ${townName}${streetName ? ` · ${streetName}` : (tierLab ? ` · ${tierLab}` : '')}`;
  const fallbackPlace = jPhase === 'traveling'
    ? `🚄 在途 · 前往${jDest}`
    : jPhase === 'staying'
      ? `🧳 外地旅居 · ${d.journey?.city || '外地'}`
      : `📍 在主城居家${streetName ? ` · ${streetName}` : ''}`;
  const fallbackHome = `🏡 主城：${townName}${tierLab ? `（${tierLab}）` : ''}`;
  const hd = u2.header || {
    locationLabel: placeCompact,
    currentPlaceLabel: fallbackPlace,
    homeTownLabel: fallbackHome,
    inTrip: jPhase === 'traveling' || jPhase === 'staying',
    isSleeping: Boolean(d.asleep),
    activeBuffs: (d.activeItemBuffs || []).slice(0, 5).map((b) => ({
      buffId: b.buffId, label: b.itemName, remainingHours: b.remainingHours, summary: b.summary,
    })),
    ownCash: d.money?.ownCash,
    allowanceCash: d.money?.allowanceCash,
    whaleBalance: d.money?.whaleBalance ?? null,
  };

  const bar = el('div', 'lf-sticky-bar');
  bar.setAttribute('data-sticky-v22', '1');
  const line = el('div', 'lf-sticky-line');
  const segs = el('div', 'lf-sticky-segs');

  const unverified = d.hub?.residenceNotice && d.town?.id && !d.hub.residenceAbsent
    && jPhase !== 'traveling' && jPhase !== 'staying';
  const locSeg = el('span', 'lf-sticky-seg lf-loc-pill', placeCompact + (unverified ? '（上次记录，待核实）' : ''));
  locSeg.title = unverified ? d.hub.residenceNotice : hd.currentPlaceLabel || fallbackPlace;
  segs.append(locSeg, el('span', 'lf-sticky-sep', '|'));

  const cashSeg = el('span', 'lf-sticky-seg');
  const ownSpan = el('span', 'lf-cash-pill own', `自有 ${formatCash(d.money?.ownCash)}`);
  ownSpan.title = '自有资金：用于出工垫资、买房租房、考证、装房与农牧投入';
  const allowSpan = el('span', 'lf-cash-pill allow', `零花 ${formatCash(d.money?.allowanceCash)}`);
  allowSpan.title = '零花钱：仅限饮食、旅途基础与小额手信';
  cashSeg.append(ownSpan, el('span', 'lf-sticky-sep', '·'), allowSpan);

  const wBal = hd.whaleBalance !== undefined ? hd.whaleBalance : (d.money?.whaleBalance ?? null);
  if (typeof wBal === 'number' && Number.isFinite(wBal)) {
    const whaleBtn = el('button', 'lf-sticky-btn lf-cash-pill whale');
    whaleBtn.type = 'button';
    whaleBtn.setAttribute('data-barometer-trigger', '1');
    whaleBtn.append(makeWhaleCoinSvg(), el('span', null, ` 鲸 ${wBal}`));
    whaleBtn.title = '点击查看「鲸联储晴雨表」';
    whaleBtn.addEventListener('click', () => {
      if (modal && typeof modal.openBarometer === 'function') modal.openBarometer(d, whaleBtn);
    });
    cashSeg.append(el('span', 'lf-sticky-sep', '·'), whaleBtn);
  }
  segs.append(cashSeg);

  const actInfoQuick = d.activity || null;
  const careerActQuick = d.careerActivity || null;
  const isSleepingNow = ('asleep' in d) ? Boolean(d.asleep) : Boolean(hd.isSleeping);
  const hasLowerStatusBar = Boolean(isSleepingNow || actInfoQuick || (careerActQuick && (careerActQuick.mode === 'exclusive' || careerActQuick.mode === 'duty-break')));
  if (!hasLowerStatusBar && actInfoQuick && actInfoQuick.label) {
    const qPct = Math.max(0, Math.min(100, Math.round(Number(actInfoQuick.progress || 0) * 100)));
    segs.append(el('span', 'lf-sticky-sep', '|'), el('span', 'lf-sticky-seg', `⏱ 正在：${actInfoQuick.label} (${qPct}%)`));
  }

  const actions = el('div', 'lf-sticky-actions');

  const fullGuideBtn = el('button', 'lf-guide-trigger lf-full-guide-trigger', '📖 攻略');
  fullGuideBtn.type = 'button';
  fullGuideBtn.setAttribute('data-full-guide-trigger', '1');
  fullGuideBtn.title = '翻阅《模拟鱼生》全玩法攻略';
  fullGuideBtn.addEventListener('click', () => {
    if (modal && typeof modal.openFullGuide === 'function') {
      modal.openFullGuide(fullGuideBtn, opts.fetchGuide, opts.onNavigate);
    }
  });

  const guideBtn = el('button', 'lf-guide-trigger');
  guideBtn.type = 'button';
  guideBtn.setAttribute('data-feature-guide-trigger', '1');
  guideBtn.append(el('span', null, '✨ 新玩法'));
  if (isFeatureGuideUnread(d)) {
    const dot = el('span', 'lf-unread-dot');
    dot.setAttribute('data-unread', '1');
    dot.setAttribute('aria-label', '有未读新玩法');
    guideBtn.append(dot);
  }
  guideBtn.addEventListener('click', () => {
    markFeatureGuideSeen(d);
    const dotEl = guideBtn.querySelector && guideBtn.querySelector('[data-unread="1"]');
    if (dotEl && dotEl.remove) dotEl.remove();
    if (modal && typeof modal.openFeatureGuide === 'function') {
      modal.openFeatureGuide(d, guideBtn, opts.onNavigate);
    }
  });

  actions.append(fullGuideBtn, guideBtn);
  line.append(segs, actions);
  bar.append(line);

  const asleepInfo = d.asleep || null;
  const actInfo = d.activity || null;
  const careerAct = d.careerActivity || null;
  const hasCareerExclusive = !isSleepingNow && !actInfo && Boolean(currentActivity(d));
  const hasCareerBreak = Boolean(careerAct && careerAct.mode === 'duty-break' && !isSleepingNow);
  const travelWork = d.travelWorkout || null;
  const workoutCdMins = d.workoutCooldownUntil
    ? Math.max(0, Number(d.workoutCooldownMinutes || 0))
    : (('workoutCooldownUntil' in d || 'asleep' in d) ? 0 : Number(d.workoutCooldownMinutes || 0));
  const hasStatusExtras = Boolean(hd.roomTypeLabel || isSleepingNow || actInfo || hasCareerExclusive || hasCareerBreak || travelWork || workoutCdMins > 0 || (hd.activeBuffs && hd.activeBuffs.length));
  if (hasStatusExtras) {
    const statusRow = el('div', 'lf-sticky-status');
    if (hd.roomTypeLabel) statusRow.append(el('span', 'lf-chip info', hd.roomTypeLabel));
    if (isSleepingNow) {
      const sBar = el('div', 'lf-sleep-bar');
      sBar.setAttribute('data-live-type', 'sleep');
      if (asleepInfo?.from) sBar.setAttribute('data-live-from', asleepInfo.from);
      if (asleepInfo?.until) sBar.setAttribute('data-live-until', asleepInfo.until);
      if (asleepInfo && typeof asleepInfo.energyAtWake === 'number') {
        sBar.setAttribute('data-live-energy', String(asleepInfo.energyAtWake));
      }
      const liveSpanOf = (info, fallbackSpanMs) => {
        const nowMs = Date.now();
        const untilMs = info && info.until ? Date.parse(info.until) : NaN;
        if (Number.isFinite(untilMs)) {
          const rawFromMs = info && info.from ? Date.parse(info.from) : NaN;
          const fromMs = Number.isFinite(rawFromMs) && untilMs > rawFromMs ? rawFromMs : (untilMs - fallbackSpanMs);
          const totalMs = Math.max(1000, untilMs - fromMs);
          return {
            p: Math.max(0, Math.min(1, (nowMs - fromMs) / totalMs)),
            remSec: Math.max(0, Math.ceil((untilMs - nowMs) / 1000)),
            hasClock: true,
          };
        }
        return {
          p: Math.max(0, Math.min(1, Number((info && info.progress) || 0))),
          remSec: null,
          hasClock: false,
        };
      };
      const slpSpan = asleepInfo ? liveSpanOf(asleepInfo, 8 * 3_600_000) : { p: 0.45, remSec: null, hasClock: false };
      const pct = Math.max(4, Math.min(100, Math.round(slpSpan.p * 100)));
      sBar.append(el('strong', null, '[💤 睡眠中]'));
      const trk = el('div', 'lf-sleep-track');
      const fl = el('div', 'lf-sleep-fill');
      fl.style.width = `${pct}%`;
      trk.append(fl);
      sBar.append(trk);
      const withSleepPrefix = d.sleepPrefix !== false;
      sBar.setAttribute('data-live-sleep-prefix', withSleepPrefix ? '1' : '0');
      let infoTxt = withSleepPrefix ? '休息回精中 · 回复带睡眠前缀' : '休息回精中';
      if (asleepInfo) {
        const leftTxt = slpSpan.hasClock
          ? `还剩 ${fmtSecClock(slpSpan.remSec)}`
          : (typeof asleepInfo.hoursLeft === 'number' ? `还剩 ${asleepInfo.hoursLeft}h` : '安睡中');
        const wakeStr = asleepInfo.until ? ` · 约 ${fmtLocal(asleepInfo.until, 'hm')} 醒` : '';
        const energyTxt = typeof asleepInfo.energyAtWake === 'number' ? ` · 精力约 ${asleepInfo.energyAtWake}` : '';
        const pctStr = (slpSpan.hasClock || typeof asleepInfo.progress === 'number') ? ` · ${Math.round(slpSpan.p * 100)}%` : '';
        infoTxt = `${leftTxt}${wakeStr}${energyTxt}${pctStr}${withSleepPrefix ? ' · 聊天带睡眠前缀' : ''}`;
      }
      sBar.append(el('span', 'lf-live-info', infoTxt));
      statusRow.append(sBar);
    } else if (actInfo) {
      const aBar = el('div', 'lf-act-bar');
      aBar.setAttribute('data-live-type', 'act');
      if (actInfo.from) aBar.setAttribute('data-live-from', actInfo.from);
      if (actInfo.until) aBar.setAttribute('data-live-until', actInfo.until);
      if (actInfo.gainLabel) aBar.setAttribute('data-live-gain-label', actInfo.gainLabel);
      if (typeof actInfo.gainPerSec === 'number' && actInfo.gainPerSec > 0) {
        aBar.setAttribute('data-live-gain-rate', String(actInfo.gainPerSec));
      }
      if (typeof actInfo.gainTotal === 'number' && actInfo.gainTotal > 0) {
        aBar.setAttribute('data-live-gain-total', String(actInfo.gainTotal));
      }
      const nowMsA = Date.now();
      const untilMsA = actInfo.until ? Date.parse(actInfo.until) : NaN;
      const hasClockA = Number.isFinite(untilMsA);
      const rawFromMsA = actInfo.from ? Date.parse(actInfo.from) : NaN;
      const fromMsA = hasClockA ? (Number.isFinite(rawFromMsA) && untilMsA > rawFromMsA ? rawFromMsA : (untilMsA - 45 * 60_000)) : NaN;
      const prog = hasClockA
        ? Math.max(0, Math.min(1, (nowMsA - fromMsA) / Math.max(1000, untilMsA - fromMsA)))
        : Math.max(0, Math.min(1, Number(actInfo.progress || 0)));
      const remTxtA = hasClockA
        ? fmtSecClock(Math.max(0, Math.ceil((untilMsA - nowMsA) / 1000)))
        : `${actInfo.minutesLeft ?? 0} 分钟`;
      const actPct = Math.max(4, Math.min(100, Math.round(prog * 100)));
      aBar.append(el('strong', null, `⏱️ 正在：${actInfo.label || actInfo.id || '忙碌中'}`));
      const trk = el('div', 'lf-sleep-track');
      const fl = el('div', 'lf-act-fill');
      fl.style.width = `${actPct}%`;
      trk.append(fl);
      let actTxt = `还剩 ${remTxtA} · ${Math.round(prog * 100)}%`;
      if (actInfo.gainLabel && typeof actInfo.gainTotal === 'number' && actInfo.gainTotal > 0) {
        const doneVal = Math.round(actInfo.gainTotal * prog * 100) / 100;
        const rateTxt = typeof actInfo.gainPerSec === 'number' && actInfo.gainPerSec > 0 ? `+${actInfo.gainPerSec}/秒` : '';
        actTxt += ` · ${actInfo.gainLabel} ${rateTxt}（已 +${doneVal}/${actInfo.gainTotal}）`;
      }
      /* 顶栏净恢复提示只用中文键名，绝不把英文需求键漏给用户。 */
      const netRates = actInfo.vitalRatesPerSec || {};
      const netHints = Object.keys(VITAL_CN)
        .map((k) => {
          const r = Number(netRates[k]) || 0;
          if (Math.abs(r) < 1e-9) return null;
          return `${VITAL_CN[k]} ${r > 0 ? '+' : ''}${Math.round(r * 1000) / 1000}/秒`;
        })
        .filter(Boolean);
      if (netHints.length) actTxt += ` · 净恢复 ${netHints.join('、')}`;
      aBar.append(trk, el('span', 'lf-live-info', actTxt));
      statusRow.append(aBar);
    } else if (hasCareerExclusive) {
      const cm = careerProgressMeta(careerAct);
      const cBar = el('div', 'lf-act-bar');
      cBar.setAttribute('data-live-type', 'career');
      cBar.setAttribute('data-live-mode', 'exclusive');
      if (careerAct.from) cBar.setAttribute('data-live-from', careerAct.from);
      if (careerAct.until) cBar.setAttribute('data-live-until', careerAct.until);
      cBar.append(el('strong', null, `⏱️ 正在：${careerAct.label || '职业活动'}`));
      const trk = el('div', 'lf-sleep-track');
      const fl = el('div', 'lf-act-fill');
      fl.style.width = `${cm.pct}%`;
      trk.append(fl);
      cBar.append(trk, el('span', 'lf-live-info', `还剩 ${fmtSecClock(cm.remSec)} · ${cm.rawPct}%`));
      statusRow.append(cBar);
    } else if (travelWork) {
      const tBar = el('div', 'lf-act-bar');
      tBar.setAttribute('data-live-type', 'travel-fit');
      tBar.setAttribute('data-live-base-accrued', String(Number(travelWork.accrued || 0)));
      tBar.setAttribute('data-live-cap', String(Number(travelWork.cap || 3)));
      tBar.setAttribute('data-live-rate', String(Number(travelWork.gainPerSec || 0)));
      tBar.setAttribute('data-live-per-hour', String(Number(travelWork.ratePerHour || 0.35)));
      tBar.setAttribute('data-live-mounted-at', String(Date.now()));
      const acc = Number(travelWork.accrued || 0);
      const cap = Math.max(0.5, Number(travelWork.cap || 3));
      const tPct = Math.max(4, Math.min(100, Math.round((acc / cap) * 100)));
      tBar.append(el('strong', null, `${travelWork.mode === 'bike' ? '🚲' : '🚶'} ${travelWork.label}`));
      const trk = el('div', 'lf-sleep-track');
      const fl = el('div', 'lf-act-fill');
      fl.style.width = `${tPct}%`;
      trk.append(fl);
      tBar.append(trk, el('span', 'lf-live-info', `体质 +${travelWork.ratePerHour}/时（已 +${acc.toFixed(2)}/${cap}）`));
      statusRow.append(tBar);
    }
    if (hasCareerBreak) {
      const bm = careerProgressMeta(careerAct);
      const bBar = el('div', 'lf-act-bar');
      bBar.setAttribute('data-live-type', 'career-break');
      bBar.setAttribute('data-live-mode', 'duty-break');
      if (careerAct.from) bBar.setAttribute('data-live-from', careerAct.from);
      if (careerAct.until) bBar.setAttribute('data-live-until', careerAct.until);
      bBar.append(el('strong', null, `☕ 工间休整中：${careerAct.label || '值守工间休整'}`));
      const trk = el('div', 'lf-sleep-track');
      const fl = el('div', 'lf-act-fill');
      fl.style.width = `${bm.pct}%`;
      trk.append(fl);
      bBar.append(trk, el('span', 'lf-live-info', `还剩 ${fmtSecClock(bm.remSec)} · ${bm.rawPct}%（可吃饭歇息）`));
      statusRow.append(bBar);
    }
    if (workoutCdMins > 0) {
      const cdH = Math.floor(workoutCdMins / 60);
      const cdM = workoutCdMins % 60;
      const cdTxt = cdH > 0 ? `${cdH}h${cdM}m` : `${cdM}m`;
      const cdChip = el('span', 'lf-chip warn lf-num', `🏃 锻炼冷却 ${cdTxt}`);
      if (d.workoutCooldownUntil) {
        cdChip.setAttribute('data-live-type', 'cooldown');
        cdChip.setAttribute('data-live-until', d.workoutCooldownUntil);
        cdChip.title = `跑步锻炼后肌肉恢复冷却中，约 ${fmtLocal(d.workoutCooldownUntil, 'hm')} 可再次锻炼`;
      } else {
        cdChip.title = '跑步锻炼后肌肉恢复冷却中（4 小时冷却）';
      }
      statusRow.append(cdChip);
    }
    for (const bf of (hd.activeBuffs || []).slice(0, 5)) {
      const bp = el('button', 'lf-buff-pill lf-num', `✨ ${bf.label} ${bf.remainingHours}h`);
      bp.type = 'button';
      bp.title = bf.summary || '';
      if (onBuffClick) bp.addEventListener('click', () => onBuffClick(bf));
      statusRow.append(bp);
    }
    bar.append(statusRow);
  }
  wrap.append(bar);
}

function fmtSecClock(totalSec) {
  const s = Math.max(0, Math.floor(totalSec));
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const sec = s % 60;
  const mm = String(m).padStart(2, '0');
  const ss = String(sec).padStart(2, '0');
  return h > 0 ? `${h}:${mm}:${ss}` : `${mm}:${ss}`;
}

function careerProgressMeta(ca) {
  const nowMs = Date.now();
  const untilMs = ca && ca.until ? Date.parse(ca.until) : NaN;
  const fromMs = ca && ca.from ? Date.parse(ca.from) : NaN;
  const remSec = Number.isFinite(untilMs) ? Math.max(0, Math.ceil((untilMs - nowMs) / 1000)) : 0;
  const validSpan = Number.isFinite(untilMs) && Number.isFinite(fromMs) && untilMs > fromMs;
  const p = validSpan ? Math.max(0, Math.min(1, (nowMs - fromMs) / (untilMs - fromMs))) : 0;
  return { remSec, p, pct: Math.max(4, Math.min(100, Math.round(p * 100))), rawPct: Math.round(p * 100) };
}

/* 活动标识/起止指纹（顶层共享）：同毫秒替换活动也会变化，供 ticker、acceptToday 与轻包消费端共用。 */
function activeSigOf(snap) {
  if (!snap || typeof snap !== 'object') return '';
  const a = snap.activity;
  const z = snap.asleep;
  const ca = snap.careerActivity;
  const parts = [];
  if (a) parts.push(`a|${a.kind || ''}|${a.id || ''}|${a.label || ''}|${a.from || ''}|${a.until || ''}`);
  if (z) parts.push(`s|${z.from || ''}|${z.until || ''}`);
  if (ca) parts.push(`ca|${ca.kind || ''}|${ca.phase || ''}|${ca.mode || ''}|${ca.label || ''}|${ca.from || ''}|${ca.until || ''}`);
  if (snap.travelWorkout) parts.push(`t|${snap.travelWorkout.mode || ''}|${snap.travelWorkout.label || ''}`);
  if (snap.workoutCooldownUntil) parts.push(`c|${snap.workoutCooldownUntil}`);
  return parts.join(';');
}

function isErrorPayload(fresh) {
  return Boolean(!fresh || typeof fresh !== 'object' || Array.isArray(fresh)
    || fresh.ok === false || fresh.error || fresh.errorCode);
}

function hasCompleteCoreActivityKeys(fresh) {
  return Boolean(
    fresh && typeof fresh === 'object'
    && ('asleep' in fresh)
    && ('activity' in fresh)
    && ('careerActivity' in fresh)
    && ('travelWorkout' in fresh),
  );
}

function isValidScheduleToday(today) {
  if (!today || typeof today !== 'object' || Array.isArray(today)) return false;
  if (typeof today.dateKey !== 'string' || !today.dateKey.trim()) return false;
  if (!Array.isArray(today.items)) return false;
  if ('epoch' in today && today.epoch !== undefined) {
    const ep = today.epoch;
    const okEp = (typeof ep === 'string' && ep.trim().length > 0)
      || (typeof ep === 'number' && Number.isFinite(ep));
    if (!okEp) return false;
  }
  if ('revision' in today && today.revision !== undefined) {
    if (typeof today.revision !== 'number' || !Number.isFinite(today.revision)) return false;
  }
  return true;
}

function isAuthoritativeScheduleConflict(d) {
  return Boolean(
    d && typeof d === 'object' && !Array.isArray(d)
    && d.ok === false
    && d.errorCode === 'SCHEDULE_STALE'
    && d.today && typeof d.today === 'object' && typeof d.today.dateKey === 'string'
    && Array.isArray(d.routines)
    && Array.isArray(d.calendar)
    && Array.isArray(d.overrides)
    && Number.isFinite(d.minOwnCashForTravel)
    && isValidScheduleToday(d.uiV2?.scheduleToday)
    && hasCompleteCoreActivityKeys(d),
  );
}

function isFreshSnapshot(d, prev) {
  if (!prev || d === prev) return true;
  if (d?.uiV2?.scheduleToday !== undefined && !isValidScheduleToday(d.uiV2.scheduleToday)) return false;
  const prevEpoch = prev.uiV2?.scheduleToday?.epoch ?? prev.scheduleEpoch;
  const nextEpoch = d.uiV2?.scheduleToday?.epoch ?? d.scheduleEpoch;
  const switchedEpoch = Boolean(prevEpoch && nextEpoch && prevEpoch !== nextEpoch);
  if (!switchedEpoch) {
    if (Number.isFinite(prev.snapshotAtMs) && Number.isFinite(d.snapshotAtMs)
      && d.snapshotAtMs < prev.snapshotAtMs) return false;
    if (Number.isFinite(prev.townRead) && Number.isFinite(d.townRead)
      && d.townRead < prev.townRead) return false;
    const prevRev = prev.uiV2?.scheduleToday?.revision;
    const nextRev = d.uiV2?.scheduleToday?.revision;
    if (typeof prevRev === 'number' && Number.isFinite(prevRev)
      && typeof nextRev === 'number' && Number.isFinite(nextRev)
      && nextRev < prevRev) return false;
  }
  return true;
}

function headerSigOf(d) {
  if (!d || typeof d !== 'object') return '';
  const hd = d.uiV2?.header || null;
  return JSON.stringify([
    d.town?.id || '', d.town?.name || '', d.street || '', d.home?.tierLabel || '',
    effectivePanelPhase(d), d.journey?.destinationCity || '', d.journey?.to || '', d.journey?.city || '',
    d.hub?.residenceNotice || '', Boolean(d.hub?.residenceAbsent),
    hd?.locationLabel || '', hd?.currentPlaceLabel || '', hd?.homeTownLabel || '',
    hd?.roomTypeLabel || '', Boolean(hd?.isSleeping),
    hd?.ownCash ?? null, hd?.allowanceCash ?? null, hd?.whaleBalance ?? null,
    hd?.activeBuffs || null,
    d.money?.ownCash ?? null, d.money?.cash ?? null, d.money?.allowanceCash ?? null, d.money?.whaleBalance ?? null,
    d.activeItemBuffs || null,
    d.sleepPrefix !== false,
    Number(d.workoutCooldownMinutes || 0),
    activeSigOf(d),
    isFeatureGuideUnread(d),
  ]);
}

function hasActivityPayload(fresh, opts) {
  const allowConflict = Boolean(opts?.allowScheduleConflict && isAuthoritativeScheduleConflict(fresh));
  if (!allowConflict && isErrorPayload(fresh)) return false;
  if (fresh.activityOnly === true || fresh.workOnly === true || fresh.courseOnly === true) {
    return hasCompleteCoreActivityKeys(fresh) && Number.isFinite(fresh.snapshotAtMs);
  }
  return hasCompleteCoreActivityKeys(fresh);
}

function extractFiveDimPatch(fresh) {
  const asleep = fresh.asleep ?? null;
  const activity = fresh.activity ?? null;
  const careerActivity = fresh.careerActivity ?? null;
  const travelWorkout = fresh.travelWorkout ?? null;
  const workoutCooldownUntil = fresh.workoutCooldownUntil ?? null;
  const workoutCooldownMinutes = workoutCooldownUntil
    ? Math.max(0, Number(fresh.workoutCooldownMinutes || 0))
    : 0;
  return { asleep, activity, careerActivity, travelWorkout, workoutCooldownUntil, workoutCooldownMinutes };
}

function isFullPanelSnap(fresh, opts) {
  const allowConflict = Boolean(opts?.allowScheduleConflict && isAuthoritativeScheduleConflict(fresh));
  if (!allowConflict && isErrorPayload(fresh)) return false;
  if (fresh.activityOnly || fresh.workOnly || fresh.courseOnly) return false;
  if (!hasCompleteCoreActivityKeys(fresh)) return false;
  /* 若携带 uiV2.scheduleToday，必校验 dateKey/items/数字 revision 与 epoch；信箱缺 scheduleToday 时不误伤。 */
  if (fresh.uiV2?.scheduleToday !== undefined && !isValidScheduleToday(fresh.uiV2.scheduleToday)) return false;
  return Boolean(
    (fresh.today && Array.isArray(fresh.routines) && Array.isArray(fresh.calendar))
    || (fresh.vitals && fresh.money)
    || (fresh.imageConfig && Array.isArray(fresh.entries))
    || (fresh.career && fresh.money)
    || (fresh.knowledgeSystem && fresh.money)
    || (Array.isArray(fresh.seeds) && fresh.farm && fresh.ranch)
    || (fresh.hub && typeof fresh.hub === 'object' && ('enabled' in fresh.hub) && (fresh.money || fresh.town)),
  );
}

function bindLiveTicker(ctx, headerSlot, getSnap, onFinished, watch) {
  if (!ctx || typeof ctx.timeout !== 'function') return () => {};
  const clamp100 = (v) => Math.max(0, Math.min(100, Number(v) || 0));
  const watchActive = () => typeof watch?.active === 'function' && Boolean(watch.active());
  const watchRead = typeof watch?.read === 'function' ? watch.read : null;
  const watchSync = typeof watch?.sync === 'function' ? watch.sync : null;
  const watchFailed = typeof watch?.failed === 'function' ? watch.failed : null;
  const watchFirstRead = typeof watch?.firstRead === 'function' ? watch.firstRead : null;
  const watchCanAccept = typeof watch?.canAccept === 'function' ? watch.canAccept : null;
  const idleSyncEnabled = watch?.idleSync !== false;
  const idleIntervalMs = Number.isFinite(Number(watch?.idleIntervalMs)) && Number(watch.idleIntervalMs) >= 5_000
    ? Number(watch.idleIntervalMs)
    : 25_000;
  const isDocHidden = () => typeof document !== 'undefined' && Boolean(document.hidden);

  let lastExpiredKey = '';
  let lastRefreshAt = 0;
  let lastSigRefreshKey = '';
  let lastSigRefreshAt = 0;
  let disposed = false;
  let halted = false;
  let tickTimer = null;
  let syncTimer = null;
  let inFlight = null;
  let latestAppliedSeq = 0;
  let syncSeqCounter = 0;
  let reqIdCounter = 0;
  let epoch = 0;
  let lastActiveSig = '';

  const clearTimer = (id) => {
    if (id == null) return;
    if (typeof id.dispose === 'function') id.dispose();
    else if (typeof ctx.clearTimeout === 'function') ctx.clearTimeout(id);
    else if (typeof clearTimeout === 'function') clearTimeout(id);
  };
  /* 到期 / 卸载：两类计时器一起清，并递增代次作废在途回调。 */
  const cancelTimers = () => {
    if (tickTimer != null) { clearTimer(tickTimer); tickTimer = null; }
    if (syncTimer != null) { clearTimer(syncTimer); syncTimer = null; }
  };

  /*
   * 同步校验与五维同点投影：
   * - 报错/不完整/旧式业务轻包绝不清空五维，也不推进 snapshotAtMs 基点；
   * - 签名变化时不预先改写可见 cur，交给 onFinished 完整重绘；失败或被过时守卫拒绝时保留上次可见状态并恢复单路重试。
   */
  const applySync = (fresh, reqSeq, reqEpoch, reqSnap) => {
    if (disposed || halted || reqEpoch !== epoch) return { ok: false };
    if (!fresh || typeof fresh !== 'object') return { ok: false };
    if (fresh.ok === false || fresh.error || fresh.errorCode) return { ok: false };
    if (typeof reqSeq === 'number' && reqSeq <= latestAppliedSeq) return { ok: false };
    const cur = typeof getSnap === 'function' ? getSnap() : null;
    /* 回执按请求捕获的快照对象校验：render 已替换活动后，替换前的旧响应不得回写。 */
    if (reqSnap && cur && reqSnap !== cur) return { ok: false };
    /* 双重保险：无论活动签名是否相同，先校验时点、townRead、版号与归属守卫，绝不让旧版号或残包污染采样基点。 */
    if (cur && typeof cur === 'object' && !isFreshSnapshot(fresh, cur)) return { ok: false };
    const isLight = fresh.activityOnly === true || fresh.workOnly === true || fresh.courseOnly === true;
    if (cur && typeof cur === 'object' && !isLight && isFullPanelSnap(cur) && !isFullPanelSnap(fresh)) {
      return { ok: false };
    }
    if (cur && typeof cur === 'object' && !isLight && cur.uiV2?.scheduleToday && !fresh.uiV2?.scheduleToday && !fresh.scheduleEpoch) {
      return { ok: false };
    }
    if (watchCanAccept && !watchCanAccept(fresh)) return { ok: false };
    const hasPayload = hasActivityPayload(fresh);
    if (!hasPayload) return { ok: true, hasPayload: false, changed: false };
    const prevSig = activeSigOf(cur);
    const nextSig = activeSigOf(fresh);
    if (typeof watch?.accept === 'function' && watch.accept(fresh) === false) return { ok: false };
    if (typeof reqSeq === 'number') latestAppliedSeq = reqSeq;
    if (nextSig !== prevSig) {
      return { ok: true, hasPayload: true, changed: true, prevSig, nextSig };
    }
    /* 无变化纯只读被动探测：严格零写入、零抖动。 */
    if (fresh.activityOnly === true) {
      return { ok: true, hasPayload: true, changed: false, pureProbe: true };
    }
    if (cur && typeof cur === 'object') {
      const patch = extractFiveDimPatch(fresh);
      if (fresh.vitalsExact) cur.vitalsExact = fresh.vitalsExact;
      if (Number.isFinite(fresh.snapshotAtMs)) cur.snapshotAtMs = fresh.snapshotAtMs;
      cur.activity = patch.activity;
      cur.careerActivity = patch.careerActivity;
      cur.asleep = patch.asleep;
      cur.travelWorkout = patch.travelWorkout;
      cur.workoutCooldownUntil = patch.workoutCooldownUntil;
      cur.workoutCooldownMinutes = patch.workoutCooldownMinutes;
      if (cur.uiV2 && typeof cur.uiV2 === 'object') {
        cur.uiV2.header = { ...(cur.uiV2.header || {}), isSleeping: Boolean(patch.asleep) };
      }
      cur.syncSeq = typeof reqSeq === 'number' ? reqSeq : cur.syncSeq;
    }
    return { ok: true, hasPayload: true, changed: false, pureProbe: false };
  };

  const triggerFinished = (fresh, prevSig, curBefore, fromExpiry = false) => {
    halted = true;
    epoch += 1;
    /* L48 #1：换代时必须解除已被淘汰的挂起请求锁（旧 finally 仅按 id 释放自身），绝不让旧请求阻断恢复重试。 */
    inFlight = null;
    cancelTimers();
    if (typeof onFinished !== 'function') return;
    const epochAfter = epoch;
    const recover = () => {
      if (disposed || epoch !== epochAfter || isDocHidden()) return;
      const curNow = typeof getSnap === 'function' ? getSnap() : null;
      if (curNow === curBefore && activeSigOf(curNow) === prevSig) {
        halted = false;
        lastSigRefreshKey = '';
        if (fromExpiry) {
          /* 到期补拉失败：保留 lastExpiredKey 避免立即重入到期死循环，并排入唯一有界同步重试。 */
          scheduleSync();
        } else {
          /* 非到期场景被子页守卫拒绝或抛错：恢复唯一 1s 倒计时与 20s 同步，避免时钟停在原秒数。 */
          lastExpiredKey = '';
          ensureLoop();
        }
      }
    };
    try {
      const ret = onFinished(fresh);
      if (ret === false) {
        recover();
      } else if (ret && typeof ret.then === 'function') {
        ret.then(
          (res) => { if (res === false || !disposed) recover(); },
          () => { recover(); },
        );
      }
    } catch {
      recover();
    }
  };

  const scheduleSync = () => {
    if (disposed || halted || isDocHidden() || syncTimer != null || inFlight || typeof ctx.invoke !== 'function') return;
    const curSnap = typeof getSnap === 'function' ? getSnap() : null;
    const isActive = Boolean(curSnap && (curSnap.asleep || curSnap.activity || curSnap.careerActivity || curSnap.travelWorkout || curSnap.workoutCooldownUntil));
    const customWatch = !isActive && watchActive();
    const pureIdle = !isActive && !customWatch && idleSyncEnabled && Boolean(curSnap);
    if (!isActive && !customWatch && !pureIdle) return;
    const delayMs = customWatch && watchFirstRead?.() ? 12_000 : (pureIdle ? idleIntervalMs : 20_000);
    syncTimer = ctx.timeout(() => {
      syncTimer = null;
      if (disposed || halted || isDocHidden() || inFlight) return;
      const reqId = ++reqIdCounter;
      const reqSeq = ++syncSeqCounter;
      const reqEpoch = epoch;
      const reqSnap = typeof getSnap === 'function' ? getSnap() : null;
      const activeNow = Boolean(reqSnap && (reqSnap.asleep || reqSnap.activity || reqSnap.careerActivity || reqSnap.travelWorkout || reqSnap.workoutCooldownUntil));
      const useWatchRead = !activeNow && watchRead && watchActive();
      const usePureIdle = !activeNow && !watchActive() && idleSyncEnabled && Boolean(reqSnap);
      inFlight = { id: reqId, seq: reqSeq, epoch: reqEpoch };
      const settle = () => {
        /* 仅当仍是本次请求持锁时才解锁；换活动后旧请求永不结算也不能清掉新锁。 */
        if (inFlight && inFlight.id === reqId) inFlight = null;
        if (!disposed && !halted && !isDocHidden()) scheduleSync();
      };
      const handle = (fresh) => {
        const curBefore = typeof getSnap === 'function' ? getSnap() : null;
        const res = applySync(fresh, reqSeq, reqEpoch, reqSnap);
        if (!res.ok) return;
        if (res.changed && !disposed && !halted && typeof onFinished === 'function') {
          const nowMs = Date.now();
          const transKey = `${res.prevSig}=>${res.nextSig}`;
          if (transKey === lastSigRefreshKey && (nowMs - lastSigRefreshAt) < 3000) return;
          lastSigRefreshKey = transKey;
          lastSigRefreshAt = nowMs;
          triggerFinished(fresh, res.prevSig, curBefore, false);
        } else if (!res.pureProbe && watchSync && watchActive()) {
          watchSync(fresh, curBefore);
        }
      };
      try {
        const req = useWatchRead
          ? watchRead()
          : (usePureIdle
            ? ctx.invoke('snapshot', [{ passive: true, activityOnly: true }])
            : ctx.invoke('snapshot', [{ passive: true }]));
        if (req && typeof req.then === 'function') {
          req.then((fresh) => { try { handle(fresh); } finally { settle(); } }, () => {
            if (!disposed && reqEpoch === epoch && reqSnap === getSnap?.() && watchActive()) watchFailed?.();
            settle();
          });
        } else { handle(req); settle(); }
      } catch { if (watchActive()) watchFailed?.(); settle(); }
    }, delayMs);
  };

  const tickDom = () => {
    if (disposed) return false;
    const barSet = new Set();
    if (headerSlot && typeof headerSlot.querySelectorAll === 'function') {
      for (const b of headerSlot.querySelectorAll('[data-live-type]')) barSet.add(b);
    }
    if (ctx.root && typeof ctx.root.querySelectorAll === 'function') {
      for (const b of ctx.root.querySelectorAll('[data-live-type]')) barSet.add(b);
    }
    const bars = Array.from(barSet);
    const snap = typeof getSnap === 'function' ? getSnap() : null;
    /* 五维平滑外推：与同刻 vitalsExact + vitalRatesPerSec 同源，到期/满点即停。 */
    const vitalRoot = (ctx.root && typeof ctx.root.querySelectorAll === 'function') ? ctx.root : headerSlot;
    const rows = vitalRoot.querySelectorAll ? vitalRoot.querySelectorAll('[data-live-vital]') : [];
    if (snap && snap.vitalsExact && rows && rows.length) {
      const nowMs = Date.now();
      const atMs = Number(snap.snapshotAtMs || nowMs);
      let elapsedSec = Math.max(0, (nowMs - atMs) / 1000);
      const active = snap.activity || snap.asleep || null;
      if (active && active.until) {
        const untilMs = Date.parse(active.until);
        if (Number.isFinite(untilMs)) elapsedSec = Math.min(elapsedSec, Math.max(0, (untilMs - atMs) / 1000));
      }
      const rates = (active && active.vitalRatesPerSec) || {};
      for (const row of rows) {
        const key = row.getAttribute('data-live-vital');
        if (!key) continue;
        const exact = Number(snap.vitalsExact[key]);
        if (!Number.isFinite(exact)) continue;
        const val = clamp100(exact + elapsedSec * (Number(rates[key]) || 0));
        const fill = row.querySelector('.fill');
        if (fill) fill.style.width = `${val}%`;
        const nEl = row.querySelector('.n');
        if (nEl) nEl.textContent = String(Math.round(val));
      }
    }
    if (!bars || !bars.length) return false;
    const nowMs = Date.now();
    const expiredKeys = [];
    for (const bar of bars) {
      const kind = bar.getAttribute('data-live-type');
      if (kind === 'travel-fit') {
        const baseAcc = Number(bar.getAttribute('data-live-base-accrued') || 0);
        const cap = Math.max(0.5, Number(bar.getAttribute('data-live-cap') || 3));
        const rate = Math.max(0, Number(bar.getAttribute('data-live-rate') || 0));
        const perHour = Number(bar.getAttribute('data-live-per-hour') || 0.35);
        const mountedAt = Number(bar.getAttribute('data-live-mounted-at') || nowMs);
        const elapsedSec = Math.max(0, (nowMs - mountedAt) / 1000);
        const accNow = Math.min(cap, baseAcc + rate * elapsedSec);
        const tPct = Math.max(4, Math.min(100, Math.round((accNow / cap) * 100)));
        const fillEl = bar.querySelector('.lf-act-fill');
        if (fillEl) fillEl.style.width = `${tPct}%`;
        const infoEl = bar.querySelector('.lf-live-info');
        if (infoEl) infoEl.textContent = `体质 +${perHour}/时（已 +${accNow.toFixed(2)}/${cap}）`;
        continue;
      }
      if (kind === 'cooldown') {
        const untilIso = bar.getAttribute('data-live-until');
        if (!untilIso) continue;
        const untilMs = Date.parse(untilIso);
        if (!Number.isFinite(untilMs)) continue;
        const remSec = Math.max(0, Math.ceil((untilMs - nowMs) / 1000));
        const remM = Math.ceil(remSec / 60);
        const cdH = Math.floor(remM / 60);
        const cdM = remM % 60;
        bar.textContent = remSec <= 0
          ? '🏃 锻炼冷却已结束'
          : `🏃 锻炼冷却 ${cdH > 0 ? `${cdH}h${cdM}m` : `${remSec >= 60 ? `${cdM}m` : `${remSec}s`}`}`;
        if (remSec <= 0) expiredKeys.push(`cooldown:${untilIso}`);
        continue;
      }
      const untilIso = bar.getAttribute('data-live-until');
      if (!untilIso) continue;
      const untilMs = Date.parse(untilIso);
      if (!Number.isFinite(untilMs)) continue;
      const fromIso = bar.getAttribute('data-live-from');
      const rawFromMs = fromIso ? Date.parse(fromIso) : NaN;
      const fallbackSpan = kind === 'sleep' ? 8 * 3_600_000 : 45 * 60_000;
      const fromMs = Number.isFinite(rawFromMs) && untilMs > rawFromMs ? rawFromMs : (untilMs - fallbackSpan);
      const totalMs = Math.max(1000, untilMs - fromMs);
      const remSec = Math.max(0, Math.ceil((untilMs - nowMs) / 1000));
      const p = Math.max(0, Math.min(1, (nowMs - fromMs) / totalMs));
      const pct = Math.max(4, Math.min(100, Math.round(p * 100)));
      const fillEl = bar.querySelector(kind === 'sleep' ? '.lf-sleep-fill' : '.lf-act-fill');
      if (fillEl) fillEl.style.width = `${pct}%`;
      const infoEl = bar.querySelector('.lf-live-info');
      if (infoEl) {
        if (kind === 'sleep') {
          const eVal = bar.getAttribute('data-live-energy');
          const eTxt = eVal ? ` · 精力约 ${eVal}` : '';
          const sp = bar.getAttribute('data-live-sleep-prefix') !== '0';
          infoEl.textContent = `还剩 ${fmtSecClock(remSec)} · 约 ${fmtLocal(untilIso, 'hm')} 醒${eTxt} · ${Math.round(p * 100)}%${sp ? ' · 聊天带睡眠前缀' : ''}`;
        } else if (kind === 'career-break' || (kind === 'career-card' && bar.getAttribute('data-live-mode') === 'duty-break')) {
          infoEl.textContent = `还剩 ${fmtSecClock(remSec)} · ${Math.round(p * 100)}%（可吃饭歇息）`;
        } else {
          let txt = `还剩 ${fmtSecClock(remSec)} · ${Math.round(p * 100)}%`;
          const gLabel = bar.getAttribute('data-live-gain-label');
          const gRate = Number(bar.getAttribute('data-live-gain-rate') || 0);
          const gTotal = Number(bar.getAttribute('data-live-gain-total') || 0);
          if (gLabel && gTotal > 0) {
            const doneVal = (gTotal * p).toFixed(2);
            txt += ` · ${gLabel}${gRate > 0 ? ` +${gRate}/秒` : ''}（已 +${doneVal}/${gTotal}）`;
          }
          infoEl.textContent = txt;
        }
      }
      if (remSec <= 0) expiredKeys.push(`${kind}:${untilIso}`);
    }
    const expKey = expiredKeys.join('|');
    if (expKey && expKey !== lastExpiredKey && (nowMs - lastRefreshAt) >= 3000) {
      lastExpiredKey = expKey;
      lastRefreshAt = nowMs;
      /* 动作到期：立刻停两类计时器、换代次并解除旧锁，晚到回执不得写入或重挂；若补拉失败自动恢复有界重试。 */
      triggerFinished(undefined, activeSigOf(snap), snap, true);
    }
    return true;
  };

  const ensureLoop = () => {
    if (disposed) return;
    if (isDocHidden()) {
      epoch += 1;
      inFlight = null;
      cancelTimers();
      return;
    }
    const snap = typeof getSnap === 'function' ? getSnap() : null;
    const active = Boolean(snap && (snap.asleep || snap.activity || snap.careerActivity || snap.travelWorkout || snap.workoutCooldownUntil));
    if (!active && watchActive() && !lastActiveSig) {
      // 空闲时复用观察器同步，无需启动每秒读条。
      halted = false;
      scheduleSync();
      return;
    }
    if (!active) {
      lastActiveSig = '';
      halted = true;
      epoch += 1;
      inFlight = null;
      cancelTimers();
      if (watchActive() || (idleSyncEnabled && snap)) {
        halted = false;
        scheduleSync();
      }
      return;
    }
    const sig = activeSigOf(snap);
    if (sig !== lastActiveSig) {
      /*
       * 活动替换/起止变化（含同毫秒 cancel+新活动）：旧代次失效并解绑 inFlight 锁，
       * 清掉旧 20s 轮询后按新活动独立调度；旧请求即使永不结算也不饿死新同步。
       */
      lastActiveSig = sig;
      epoch += 1;
      inFlight = null;
      if (syncTimer != null) { clearTimer(syncTimer); syncTimer = null; }
    }
    /* 新一轮活动允许重启；旧代次回执仍被 epoch/快照对象拒绝。 */
    halted = false;
    tickDom();
    /* 首次挂载即已到期：tickDom 停表后复查，禁止再挂秒表或同步。 */
    if (halted || disposed) return;
    scheduleSync();
    if (tickTimer != null) return;
    tickTimer = ctx.timeout(() => {
      tickTimer = null;
      if (disposed || halted || isDocHidden()) return;
      tickDom();
      if (!halted && !disposed && !isDocHidden()) ensureLoop();
    }, 1000);
  };

  const onVisibilityChange = () => {
    if (disposed) return;
    if (isDocHidden()) {
      epoch += 1;
      inFlight = null;
      cancelTimers();
    } else {
      halted = false;
      cancelTimers();
      ensureLoop();
    }
  };
  if (typeof document !== 'undefined' && typeof document.addEventListener === 'function') {
    document.addEventListener('visibilitychange', onVisibilityChange);
  }

  const pulse = () => {
    if (disposed) return;
    ensureLoop();
  };
  // 页签切换与卸载都要回收本轮计时并使在途同步失效。新页由正常 render 重新排程。
  pulse.reset = () => {
    halted = true;
    epoch += 1;
    inFlight = null;
    lastActiveSig = '';
    cancelTimers();
  };
  pulse.dispose = () => {
    if (disposed) return;
    disposed = true;
    if (typeof document !== 'undefined' && typeof document.removeEventListener === 'function') {
      document.removeEventListener('visibilitychange', onVisibilityChange);
    }
    pulse.reset();
  };
  return pulse;
}

/* 原生 details 是开合状态的来源。重绘前按节日和菜谱 ID 记位置，跨日重新排序时不能用行号。 */
function createFestivalReader(ctx, guard) {
  const key = ctx.pageId && `life.festivalAtlas.v1:${ctx.pageId}`;
  let open = false;
  let expanded = new Set();
  let anchor = null;
  let focused = '';
  let resumeKitchen = false;
  try {
    const saved = key && JSON.parse(sessionStorage.getItem(key));
    if (saved) {
      open = saved.open === true;
      if (Array.isArray(saved.expanded)) expanded = new Set(saved.expanded);
      if (Number.isFinite(saved.anchor?.offset)) anchor = saved.anchor;
      // 仅在整页重载同一路由时恢复厨房。普通返回或手选事业仍由一次性导航决定。
      if (saved.reloadRoute) {
        resumeKitchen = saved.reloadRoute === window.location.hash
          && window.performance?.getEntriesByType?.('navigation')?.[0]?.type === 'reload';
        delete saved.reloadRoute;
        sessionStorage.setItem(key, JSON.stringify(saved));
      }
    }
  } catch { /* 宿主关闭会话存储时保留本次挂载内的阅读状态。 */ }

  function scrollArea(fold) {
    const doc = fold.ownerDocument;
    for (let p = fold.parentElement; p && p !== doc.body; p = p.parentElement) {
      if (/^(auto|scroll|overlay)$/.test(getComputedStyle(p).overflowY)) return p;
    }
    return doc.scrollingElement;
  }
  function viewport(area) {
    if (area === area.ownerDocument.scrollingElement) return { top: 0, bottom: window.innerHeight };
    return area.getBoundingClientRect();
  }
  function capture() {
    focused = '';
    const fold = ctx.root.querySelector?.('[data-all-fest-recipes="1"]');
    if (!fold?.getClientRects?.().length) return;
    open = fold.open;
    expanded = new Set(Array.from(fold.querySelectorAll('details[open]'), (n) => n.dataset.festivalId));
    const view = viewport(scrollArea(fold));
    const sticky = ctx.root.querySelector('.lf-sticky-bar')?.getBoundingClientRect().bottom || 0;
    const top = Math.max(sticky, view.top);
    anchor = null;
    let distance = Infinity;
    for (const node of fold.querySelectorAll('[data-atlas-key]')) {
      if (node === fold.ownerDocument.activeElement) focused = node.dataset.atlasKey;
      const rect = node.getBoundingClientRect();
      if (!rect.height || rect.bottom <= top || rect.top >= view.bottom) continue;
      const delta = Math.abs(rect.top - top);
      if (delta < distance) {
        anchor = { id: node.dataset.atlasKey, offset: rect.top - view.top };
        distance = delta;
      }
    }
  }
  function restore(landOnKitchen) {
    const fold = ctx.root.querySelector?.('[data-all-fest-recipes="1"]');
    if (!fold?.getClientRects?.().length) return;
    const nodes = new Map(Array.from(fold.querySelectorAll('[data-atlas-key]'), (n) => [n.dataset.atlasKey, n]));
    const target = nodes.get(anchor?.id);
    if (target?.getClientRects().length) {
      const area = scrollArea(fold);
      area.scrollTop += target.getBoundingClientRect().top - viewport(area).top - anchor.offset;
    } else if (landOnKitchen) {
      nodes.get('index')?.scrollIntoView({ block: 'center' });
    }
    nodes.get(focused || (landOnKitchen ? 'index' : ''))?.focus({ preventScroll: true });
  }
  function save(event) {
    if (!key || !guard.isActive()) return;
    capture();
    try {
      const reading = event?.type === 'pagehide' && open
        && ctx.root.querySelector('[data-all-fest-recipes]')?.getClientRects().length;
      const reloadRoute = reading ? window.location.hash : undefined;
      sessionStorage.setItem(key, JSON.stringify({ open, expanded: [...expanded], anchor, reloadRoute }));
    } catch { /* 只保存界面状态，不影响导航。 */ }
  }
  if (typeof window !== 'undefined' && window.addEventListener) {
    window.addEventListener('pagehide', save);
    guard.onCleanup(() => window.removeEventListener('pagehide', save));
  }
  return { capture, restore, save, resumeKitchen, isOpen: (id) => id ? expanded.has(id) : open };
}

function festivalWindowStatus(grp) {
  if (grp.festivalOpen) return '本节开放中';
  if (grp.festivalPhase === 'after' && grp.hasCrossFestivalOpenDishes) return '本节已闭';
  if (grp.festivalPhase === 'unknown' || grp.festivalDaysLeft >= 999) return '下一年度历法待更新';
  return `窗口未开 · 距节日本日 ${grp.festivalDaysLeft} 天`;
}

function festivalRecipeCard(grp, rc, renderIngRow) {
  const card = el('article', 'lf-studio-card');
  card.setAttribute('data-fest-recipe', rc.id);
  card.setAttribute('data-atlas-key', `${grp.festivalId}/${rc.id}`);
  const line = el('div', 'lf-atlas-line');
  const tier = rc.tier === 'feast' ? '宴席' : rc.tier === 'chef' ? '招牌' : '家常';
  line.append(
    el('strong', null, `${rc.name}${rc.cityTag ? ' · ' + rc.cityTag : ''}`),
    el('span', 'lf-atlas-count', `${tier} · ${rc.minutes} 分钟 · 油盐 ${rc.fuelCost} 元`),
  );
  const shared = rc.festivalIds.length > 1;
  const pending = !rc.openForCooking && rc.daysLeft >= 999;
  const windowText = pending ? '下一年度历法待更新'
    : `${rc.windowText} · ${rc.openForCooking ? '开放中' : `窗口未开 · 距节日本日 ${rc.daysLeft} 天`}`;
  card.append(line, el('div', 'lf-atlas-meta', `${shared ? '跨节共享 · ' + rc.festivalNames.join('、') : '本节限定'}｜菜窗 ${windowText}`));
  const status = el('div', 'lf-atlas-line');
  const missing = rc.missingLabels.length > 0;
  status.append(el('span', 'lf-chip ' + (rc.canCook ? 'good' : missing ? 'warn' : 'info'),
    rc.canCook ? '材料齐·可做' : missing ? '缺料待备' : '材料已齐'));
  if (!rc.unlocked) status.append(el('span', 'lf-atlas-need', `未解锁 · ${rc.lockReason}`));
  else if (!rc.openForCooking) status.append(el('span', 'lf-atlas-meta', '仅可备料'));
  card.append(status);
  if (missing) card.append(el('div', 'lf-atlas-need', `还缺 ${rc.missingLabels.join('、')}`));
  const ingredients = renderIngRow(rc.ingredients);
  if (ingredients) card.append(ingredients);
  return card;
}

function renderFestivalAtlas(atlas, reader, renderIngRow) {
  const fold = el('details', 'lf-atlas');
  fold.setAttribute('data-all-fest-recipes', '1');
  fold.setAttribute('data-atlas-day', atlas.dateKey);
  fold.open = reader.isOpen();
  const title = el('summary');
  title.setAttribute('data-atlas-key', 'index');
  const line = el('span', 'lf-atlas-line');
  line.append(el('strong', null, '🏮 全年节庆菜谱图鉴'), el('span', 'lf-atlas-count', `${atlas.totalFestivals} 节 · ${atlas.totalUniqueDishes} 道`));
  title.append(line, el('span', 'lf-atlas-meta', '展开按节查菜名、开放日期和缺料清单。跨节共享菜全年只计一道。'));
  fold.append(title, el('div', 'lf-atlas-caption lf-atlas-meta', `当地 ${atlas.dateKey} · 原料数量按库存 / 所需显示`));
  for (const grp of atlas.groups) {
    const group = el('details');
    group.setAttribute('data-festival-id', grp.festivalId);
    group.open = reader.isOpen(grp.festivalId);
    const summary = el('summary');
    summary.setAttribute('data-atlas-key', grp.festivalId);
    const head = el('span', 'lf-atlas-line');
    head.append(
      el('strong', null, `主节日：${grp.festivalName}`),
      el('span', 'lf-atlas-count', `${grp.dishCount} 道`),
      el('span', 'lf-atlas-meta', `本节窗口 ${grp.festivalWindowText || '待更新'} · ${festivalWindowStatus(grp)}`),
    );
    summary.append(head);
    if (grp.sharedWindowText) {
      const shared = grp.openSharedDishCount ? `${grp.openSharedDishCount} 道开放中` : '未开放';
      summary.append(el('span', 'lf-atlas-meta', `跨节共享菜 · ${shared}｜组内开放窗口 ${grp.sharedWindowText}`));
    }
    if (grp.openForCooking) {
      const active = grp.recipes.filter((r) => r.openForCooking);
      const ready = active.filter((r) => r.canCook).length;
      const missing = active.filter((r) => r.missingLabels.length).length;
      const marks = el('span', 'lf-atlas-line');
      if (grp.festivalOpen) marks.append(el('span', 'lf-atlas-meta', '组内菜谱窗口开放中'));
      if (ready) marks.append(el('span', 'lf-chip good', `材料齐·可做 ${ready} 道`));
      if (missing) marks.append(el('span', 'lf-chip warn', `缺料待备 ${missing} 道`));
      summary.append(marks);
    }
    group.append(summary);
    // 仅为实际打开的节日创建原料、来源和选料明细，避免轮询时反复创建全年卡片。
    const fill = () => {
      if (!group.open || group.children.length > 1) return;
      const grid = el('div', 'lf-grid2');
      for (const rc of grp.recipes) grid.append(festivalRecipeCard(grp, rc, renderIngRow));
      group.append(grid);
    };
    group.addEventListener('toggle', fill);
    fill();
    fold.append(group);
  }
  return fold;
}

/* ---------------- 城市特色识别辅助 ---------------- */
function normCityKey(s) {
  const c = String(s || '').trim().replace(/[市省区县]$/, '');
  if (!c || c === '\u82a6\u82b1\u5858') return '兰州';
  return c;
}

function detectCityFeature(name, ingredients, note) {
  const txt = `${name || ''} ${note || ''}`;
  const ingStr = Array.isArray(ingredients)
    ? ingredients.map((x) => (typeof x === 'string' ? x : `${x?.label || ''} ${(x?.anyOf || []).join(' ')}`)).join(' ')
    : '';
  const all = `${txt} ${ingStr}`;
  if (/lz_gourd_blank|lily_dry|刻花小葫芦|刻葫芦|兰州|百合|三泡台|苦水玫瑰|黄河|金城/.test(all)) return '兰州';
  if (/bj_tuer_blank|sweet_sauce|兔儿爷|京八件|京式|中轴线|怀柔|北京/.test(all)) return '北京';
  if (/cd_[a-z_]+|chengdu_|成都|蓉城|玉林|锦江|人民公园|天府|巴蜀|川西|崇州|担担面|甜辣水饺|锅盔|冰粉|竹叶青|竹编|青篾|藤椒|郫县|盖碗茶|蜀绣|小剧场民谣|竹林慢生活|川派|冷锅串串|露天茶馆|茉莉飘雪/.test(all)) return '成都';
  if (/gz_[a-z_]+|广州|西关|岭南|珠江|顺德|荔湾|永庆坊|沙面|东山口|琶洲|满洲窗|虾饺|双皮奶|艇仔粥|布拉肠粉|凤凰单丛|广彩|广式|湾区|海上丝路|外贸广货|茶楼点心|早茶|鸡仔饼|迎春花市/.test(all)) return '广州';
  return '';
}

/* ---------------- 通用组件 2：二级横向胶囊栏 ---------------- */
const MOD_LOCKED_CORE_IDS = ['identityCore', 'anatomyCore', 'characterRenderStyle'];
function createSubCapsules(tabs, activeId, onChange) {
  const bar = el('div', 'lf-subcaps');
  for (const tb of tabs) {
    if (tb.visible === false) continue;
    const b = el('button', 'lf-subcap' + (tb.isAction ? ' action-cap' : ''), tb.label);
    b.type = 'button';
    b.setAttribute('data-sub-tab', tb.id);
    if (tb.badgeCount != null) b.setAttribute('data-badge-count', String(tb.badgeCount));
    if (activeId === tb.id) b.setAttribute('data-on', '1');
    b.addEventListener('click', () => onChange(tb.id));
    bar.append(b);
  }
  return bar;
}

/* ---------------- 单 29：街口招贴广场只读展示辅助 ---------------- */
const VITAL_CN = { food: '饱腹', energy: '精力', clean: '清爽', fun: '娱乐', social: '社交' };
const AD_TIER_LABEL = { headline_global: '全服头牌', headline_local: '本城头牌', chalkboard: '街口黑板', organic: '自然招贴' };
const AD_TIER_ORDER = { headline_global: 0, headline_local: 1, chalkboard: 2, organic: 3 };
const AD_SEAT_LIMIT_FALLBACK = { chalkboard: 2, headline_local: 5, headline_global: 10 };
const AD_DURATION_FALLBACK = { chalkboard: 24, headline_local: 6, headline_global: 6 };

function adTierLabel(tier) {
  return AD_TIER_LABEL[tier] || '招贴';
}

function adTierRank(tier) {
  return AD_TIER_ORDER[tier] ?? 9;
}

function fmtAdRemainMs(ms) {
  const totalMin = Math.max(0, Math.round(Number(ms || 0) / 60_000));
  if (totalMin >= 60) {
    const h = Math.floor(totalMin / 60);
    const m = totalMin % 60;
    return m > 0 ? `${h} 小时 ${m} 分钟` : `${h} 小时`;
  }
  return `${totalMin} 分钟`;
}

function fmtAdPriceText(value, currency) {
  const n = Number(value);
  const v = Number.isFinite(n) ? n : 0;
  return `${v}${currency === 'whale' ? '鲸' : '元'}`;
}

/* 招贴广场渲染（此刻页内展开与生计/鱼市独立子页共用；价目公式收进汇总 ? 抽屉） */
function renderAdPlazaInto(host, abData, modal) {
  host.innerHTML = '';
  const plazaHead = el('div', 'lf-card v31-card v31-ad-plaza-head');
  plazaHead.append(el('h3', null, '📢 街口招贴广场'));
  if (!abData) {
    plazaHead.append(el('p', 'lf-muted', '尚未读取到街口招贴数据：连接鲸联储 Hub 后可查看全服头牌、本城头牌、街口黑板与熟客条。'));
    host.append(plazaHead);
    return;
  }
  const abAds = Array.isArray(abData.ads) ? abData.ads : [];
  const abCoupons = Array.isArray(abData.coupons) ? abData.coupons : [];
  const tasteLimit = Number(abData.tasteDailyLimit ?? abData.tasteToday?.limit ?? 2);
  const tasteToday = abData.tasteToday || { used: 0, remaining: tasteLimit, limit: tasteLimit };
  const couponCnt = abData.couponCount ?? abCoupons.length;
  const pHero = el('div', 'lf-chips');
  pHero.append(
    el('span', 'lf-chip v31-whale', `在投招贴 ${abAds.length} 张`),
    el('span', 'lf-chip good', `9 折熟客条 ${couponCnt} 张`),
    el('span', 'lf-chip info', `今日试吃余 ${tasteToday.remaining}/${tasteToday.limit} 次`),
  );
  plazaHead.append(pHero);
  host.append(plazaHead);

  const byTier = (tier) => abAds.filter((a) => a && a.tier === tier)
    .sort((a, b) => Number(b.remainingMs || 0) - Number(a.remainingMs || 0));
  const globalAds = byTier('headline_global');
  const localAds = byTier('headline_local');
  const chalkAds = byTier('chalkboard');
  const buildAdZone = (sectionId, title, list, emptyTxt) => {
    const zone = el('div', 'lf-card v31-ad-section');
    zone.setAttribute('data-ad-section', sectionId);
    zone.append(el('h3', null, title));
    if (!list.length) zone.append(el('p', 'lf-muted', emptyTxt));
    else for (const a of list) zone.append(renderStreetAdCard(a));
    return zone;
  };
  if (!globalAds.length && !localAds.length) {
    const emptyTop = el('div', 'lf-festival-preview');
    emptyTop.setAttribute('data-ad-section', 'headline_empty');
    emptyTop.textContent = '全服与本城头牌当前空缺';
    host.append(emptyTop);
  } else {
    host.append(buildAdZone('global', '👑 全服头牌', globalAds, '暂无全服头牌在投。'));
    host.append(buildAdZone('local', '🏮 本城头牌', localAds, '本城暂无头牌在投。'));
  }
  host.append(buildAdZone('chalkboard', '📝 街口黑板报', chalkAds, '街口黑板报暂无在投招贴。'));

  const cpCard = el('div', 'lf-card v31-ad-section');
  cpCard.setAttribute('data-ad-section', 'coupons');
  cpCard.append(el('h3', null, '🎫 我的熟客条与试吃余量'));
  if (!abCoupons.length) {
    cpCard.append(el('p', 'lf-muted', `今日试吃余 ${tasteToday.remaining}/${tasteToday.limit} 次 · 暂无可用 9 折熟客条。`));
  } else {
    const cuUl = el('ul', 'lf-list v31-ad-coupon-list');
    for (const cp of abCoupons) {
      const li = el('li');
      li.setAttribute('data-coupon-id', cp.couponId || cp.id || '');
      const targetLabel = cp.targetKind === 'listing' ? '摊位' : '小店';
      const leftMs = cp.remainingMs != null ? cp.remainingMs : Math.max(0, Date.parse(cp.expiresAt || '') - Date.now());
      li.append(el('span', 'lf-chip v31-whale', '9 折'));
      li.append(document.createTextNode(` ${targetLabel} ${cp.stallOrShopId || ''}${cp.sourceItemName ? ` · ${cp.sourceItemName}` : ''} · 剩 ${fmtAdRemainMs(leftMs)}`));
      cuUl.append(li);
    }
    cpCard.append(cuUl);
  }
  host.append(cpCard);
  host.append(el('p', 'lf-obs-foot', '本页仅供查看，是否投广、试吃或领券由桌宠在对话里自行决定；价目档位（黑板报 5–18 鲸 / 本城头牌 12–48 鲸 / 全服头牌 15–60 鲸）详见右上角 ?。'));
}

function hasAdRefPrice(a) {
  return Boolean(a && typeof a.refPrice === 'number' && Number.isFinite(a.refPrice) && a.refPrice > 0);
}

function adUnpricedLabel(a) {
  const k = typeof a?.itemKind === 'string' ? a.itemKind.trim() : '';
  if (k === 'lounge_ticket') return '演出票价';
  if (k && ['drink', 'main_meal', 'craft', 'produce'].includes(k)) return '自创定价';
  return '无官方参考价';
}

function renderStreetAdCard(a) {
  const tier = a.tier || 'organic';
  const isGlobal = tier === 'headline_global';
  const hasRef = hasAdRefPrice(a);
  const cur = a.currentUnitPrice ?? a.initialListPrice ?? 0;
  const rawMarkup = hasRef
    ? ((typeof a.markup === 'number' && Number.isFinite(a.markup))
      ? a.markup
      : ((typeof cur === 'number' && Number.isFinite(cur)) ? (cur - a.refPrice) / a.refPrice : null))
    : null;
  const broken = hasRef && (typeof a.circuitBroken === 'boolean'
    ? a.circuitBroken
    : (typeof a.meltdown === 'boolean' ? a.meltdown : (rawMarkup !== null && rawMarkup >= 0.45 - 1e-12)));
  const card = el('div', `lf-card v31-ad-card${isGlobal ? ' gold v31-ad-gold' : ''}`);
  card.setAttribute('data-ad-card', '1');
  card.setAttribute('data-ad-tier', tier);
  if (a.id) card.setAttribute('data-ad-id', a.id);
  // 4 要素：商品名、店主招牌、现价/参考价/溢价标（或无价中性标签）、剩余时间与店主名
  const head = el('div', 'v31-card-head');
  head.append(el('strong', null, `${isGlobal ? '👑 ' : ''}${a.itemName || '招贴商品'}`));
  if (broken) head.append(el('span', 'lf-chip bad', '溢价熔断'));
  card.append(head);
  card.append(el('p', 'lf-sec v31-ad-slogan', `「${a.slogan || '今日开张'}」`));
  const priceRow = el('div', 'lf-chips');
  if (hasRef) {
    const ref = a.refPrice;
    let pct;
    if (rawMarkup !== null) {
      const exactPct = rawMarkup * 100;
      const rounded1 = Math.round(exactPct * 10) / 10;
      if (!broken && exactPct < 45 && rounded1 >= 45) {
        const rounded2 = Math.round(exactPct * 100) / 100;
        pct = rounded2 < 45 ? rounded2 : Math.floor(exactPct * 100) / 100;
      } else {
        pct = rounded1;
      }
    } else {
      const pctRaw = (a.markupPct !== null && a.markupPct !== undefined) ? Number(a.markupPct) : 0;
      pct = Number.isFinite(pctRaw) ? pctRaw : 0;
    }
    priceRow.append(
      el('span', 'lf-chip v31-whale', `${fmtAdPriceText(cur, a.currency)}（参考 ${fmtAdPriceText(ref, a.currency)}）`),
      el('span', `lf-chip ${pct > 20 ? 'warn' : 'info'}`, `${pct >= 0 ? '+' : ''}${pct}%`),
    );
  } else {
    priceRow.append(
      el('span', 'lf-chip v31-whale', fmtAdPriceText(cur, a.currency)),
      el('span', 'lf-chip info', adUnpricedLabel(a)),
    );
  }
  card.append(priceRow);
  const metaTxt = `剩 ${fmtAdRemainMs(a.remainingMs)}${a.sellerName ? ` · 店主：${a.sellerName}` : ''}`;
  card.append(el('p', 'lf-muted', metaTxt));
  return card;
}

const TOWN_BUFF_LABEL = {
  rent_mult: '房价倍率',
  food_cost_mult: '餐费',
  travel_fare_mult: '出行路费',
  equip_price_mult: '装备售价',
  stall_price_mult: '摆摊定价',
  study_know_mult: '读书见识',
  train_exp_mult: '培训熟练',
  crop_grow_mult: '作物长速',
  energy_decay_mult: '精力消耗',
  sick_recovery_mult: '病愈速度',
  fit_gain_mult: '锻炼体质',
  loan_rate_mult: '借款利息',
  labor_pay_mult: '体力薪酬',
  social_pay_mult: '交际薪酬',
  admin_pay_mult: '文书薪酬',
  driving_pay_mult: '地面驾驶薪酬',
  photo_pay_mult: '影像薪酬',
  cooking_pay_mult: '烹饪薪酬',
  writing_pay_mult: '写作薪酬',
  craft_pay_mult: '手作薪酬',
  arts_pay_mult: '艺术薪酬',
  crop_yield_bonus: '农作收成',
  ranch_yield_bonus: '蛋奶产出',
  fish_yield_bonus: '鱼塘产量',
  noodle_craft_bonus: '面食手作',
  cert_pass_bonus: '考证胜算',
  quality_luck_bonus: '出工品质',
  craft_mood_bonus: '手作心情加成',
  food_mood_bonus: '饮食心情',
  writing_mood_bonus: '写作心情',
  social_mood_bonus: '社交心情',
  photo_mood_bonus: '拍照心情',
};

function fmtTownBuffs(buffs) {
  if (!buffs || typeof buffs !== 'object') return [];
  const out = [];
  for (const [k, v] of Object.entries(buffs)) {
    const n = Number(v);
    if (!Number.isFinite(n)) continue;
    const lab = TOWN_BUFF_LABEL[k];
    if (!lab) continue;
    if (k.endsWith('_mult')) {
      const pct = Math.round((n - 1) * 100);
      if (pct !== 0) out.push(`${lab} ${pct > 0 ? `+${pct}%` : `${pct}%`}`);
    } else if (k.includes('mood_bonus')) {
      if (n !== 0) out.push(`${lab} ${n > 0 ? `+${n}` : `${n}`}`);
    } else if (Math.abs(n) > 0 && Math.abs(n) < 1 && !k.includes('fish_yield')) {
      const pct = Math.round(n * 100);
      out.push(`${lab} ${pct > 0 ? `+${pct}%` : `${pct}%`}`);
    } else if (n !== 0) {
      out.push(`${lab} ${n > 0 ? `+${n}` : `${n}`}`);
    }
  }
  return out;
}

function createItemHoverTip(hostWrap) {
  const tip = el('div', 'lf-hover-tip');
  tip.setAttribute('data-item-hover-tip', '1');
  tip.hidden = true;
  hostWrap.append(tip);
  let activeNode = null;

  const positionNear = (node, evt) => {
    try {
      const vw = (typeof window !== 'undefined' && window.innerWidth) ? window.innerWidth : 960;
      const vh = (typeof window !== 'undefined' && window.innerHeight) ? window.innerHeight : 720;
      const tipW = Math.min(vw - 16, Math.max(160, tip.offsetWidth || 280));
      const tipH = Math.max(60, tip.offsetHeight || 130);
      const r = typeof node.getBoundingClientRect === 'function' ? node.getBoundingClientRect() : null;
      const baseLeft = (evt && typeof evt.clientX === 'number' && evt.clientX > 0)
        ? evt.clientX + 12
        : (r ? r.left : 24);
      const baseTop = r ? r.bottom + 6 : ((evt && typeof evt.clientY === 'number') ? evt.clientY + 14 : 24);
      const maxLeft = Math.max(8, vw - tipW - 8);
      const left = Math.max(8, Math.min(maxLeft, Math.round(baseLeft)));
      const top = baseTop + tipH + 8 > vh && r && r.top > tipH + 10
        ? Math.max(8, Math.round(r.top - tipH - 6))
        : Math.max(8, Math.min(Math.max(8, vh - tipH - 8), Math.round(baseTop)));
      tip.style.left = `${left}px`;
      tip.style.top = `${top}px`;
    } catch { /* 无头测试桩忽略坐标布局 */ }
  };

  const show = (node, spec, evt) => {
    if (!spec) return;
    if (activeNode && activeNode !== node && activeNode.dataset && activeNode.dataset.savedTitle) {
      activeNode.title = activeNode.dataset.savedTitle;
    }
    activeNode = node;
    if (node && node.title) {
      if (node.dataset) node.dataset.savedTitle = node.title;
      node.title = '';
    }
    tip.innerHTML = '';
    const head = el('div', 'lf-hover-tip-head');
    head.append(el('span', null, spec.title || ''));
    if (spec.qualityLabel) {
      const qp = el('span', `lf-q-pill ${spec.quality || 'common'}`, spec.qualityLabel);
      head.append(qp);
    }
    tip.append(head);
    if (spec.metaLines && spec.metaLines.length) {
      for (const ln of spec.metaLines) tip.append(el('div', 'lf-hover-tip-meta', ln));
    }
    if (spec.effectText) {
      tip.append(el('div', 'lf-hover-tip-eff', spec.effectText));
    }
    if (spec.hintLine) {
      tip.append(el('div', 'lf-hover-tip-meta', spec.hintLine));
    }
    tip.hidden = false;
    positionNear(node, evt);
  };

  const hide = (node) => {
    if (node && activeNode && node !== activeNode) return;
    const prev = activeNode;
    if (prev && prev.dataset && prev.dataset.savedTitle && !prev.title) {
      prev.title = prev.dataset.savedTitle;
    }
    activeNode = null;
    tip.hidden = true;
  };

  const onScrollHide = () => { if (!tip.hidden) hide(); };
  try {
    if (typeof window !== 'undefined' && typeof window.addEventListener === 'function') {
      window.addEventListener('scroll', onScrollHide, { passive: true, capture: true });
    }
  } catch { /* ignore */ }

  const destroy = () => {
    hide();
    try {
      if (typeof window !== 'undefined' && typeof window.removeEventListener === 'function') {
        window.removeEventListener('scroll', onScrollHide, true);
      }
    } catch { /* ignore */ }
  };

  const attach = (node, spec) => {
    if (!node || !spec) return node;
    const nativeLines = [
      `${spec.qualityLabel ? `【${spec.qualityLabel}】` : ''}${spec.title || ''}`,
      ...(spec.metaLines || []),
      spec.effectText ? `加成：${spec.effectText}` : '',
      spec.hintLine || '',
    ].filter(Boolean);
    const fullNativeTitle = nativeLines.join('\n');
    node.title = fullNativeTitle;
    if (node.dataset) node.dataset.savedTitle = fullNativeTitle;
    node.setAttribute('data-has-tip', '1');
    if (spec.quality) node.setAttribute('data-quality', spec.quality);
    if (spec.effectText) node.setAttribute('data-effect-summary', spec.effectText);
    node.addEventListener('mouseenter', (e) => show(node, spec, e));
    node.addEventListener('mousemove', (e) => { if (activeNode === node && !tip.hidden) positionNear(node, e); });
    node.addEventListener('focus', (e) => show(node, spec, e));
    node.addEventListener('mouseleave', () => hide(node));
    node.addEventListener('blur', () => hide(node));
    return node;
  };

  return { attach, hide, destroy };
}

function formatMoodDeltaTip(md) {
  if (!md || typeof md !== 'object') return '';
  const map = { cozy: '惬意', focus: '专注', pride: '自豪', fatigue: '疲惫', gloom: '郁闷' };
  const parts = [];
  for (const [k, v] of Object.entries(md)) {
    const n = Number(v);
    if (!Number.isFinite(n) || n === 0 || !map[k]) continue;
    parts.push(`${map[k]}${n > 0 ? `+${n}` : n}`);
  }
  return parts.join(' · ');
}

function workLockLabel(wo) {
  if (!wo.lockedInCabinet) return '';
  return wo.lockedArea === 'neighbor' ? '街坊珍藏角锁定' : wo.lockedArea === 'honor' ? '荣誉展示柜锁定' : '陈列锁定';
}

function buildWorkOutputTipSpec(wo, clickable) {
  const qLab = wo.qualityLabel || (wo.quality === 'exquisite' ? '臻品' : wo.quality === 'fine' ? '精品' : wo.quality === 'good' ? '良品' : '普通');
  const qty = wo.count ?? wo.qty ?? 1;
  const srcLine = [
    wo.jobName ? `来源：${wo.jobName}` : '',
    `库存 ×${qty}`,
    wo.value ? `估值 ¥${wo.value}` : '',
  ].filter(Boolean).join(' · ');
  const tags = [];
  if (wo.portable) tags.push('🎒 旅途便携');
  if (wo.displayableInCabinet) tags.push('🖼️ 可入荣誉展柜');
  if (wo.lockedInCabinet) tags.push('🔒 ' + workLockLabel(wo) + '（在家陈列时生效，撤下后可自用）');
  if (wo.blueprint) tags.push('自创图纸 · 仅限本地');
  else if (wo.nonResellable) tags.push((wo.makerName ? wo.makerName + '制作 · ' : '') + '不可转卖');
  if (wo.archived) tags.push('📦 归档保留');
  const effParts = [];
  if (wo.buffSlotLabel && wo.buffDurationHours) {
    effParts.push(`[${wo.buffSlotLabel} · ${wo.buffDurationHours}h] ${wo.buffSummary || ''}`);
  } else if (wo.effectSummary) {
    effParts.push(wo.effectSummary);
  }
  const mdTxt = formatMoodDeltaTip(wo.moodDelta);
  if (mdTxt && !mdTxt.split(' · ').every(delta => effParts[0]?.includes(delta))) effParts.push(`自用心情：${mdTxt}`);
  if (wo.foodGain > 0) effParts.push(`饱腹 +${wo.foodGain}`);
  if (wo.energyBoost > 0) effParts.push(`提神回精 +${wo.energyBoost}`);
  return {
    title: wo.name,
    quality: wo.quality || 'common',
    qualityLabel: qLab,
    metaLines: [srcLine, tags.join(' ｜ ')].filter(Boolean),
    effectText: effParts.join('；') || '常规成品',
    hintLine: clickable ? '点击可直接填入卖物栏' : '',
  };
}

function buildCookedDishTipSpec(ds, clickable, showAsk) {
  const qLab = ds.qualityLabel || (ds.quality === 'exquisite' ? '臻品' : ds.quality === 'fine' ? '精品' : ds.quality === 'good' ? '良品' : '普通');
  const gains = [
    ds.foodGain ? `饱腹 +${ds.foodGain}` : '',
    ds.funGain ? `娱乐 +${ds.funGain}` : '',
    ds.energyGain ? `精力 +${ds.energyGain}` : '',
    ds.cleanGain ? `清爽 +${ds.cleanGain}` : '',
  ].filter(Boolean).join(' · ');
  const meta = [
    `库存 ×${ds.qty ?? 1}`,
    ds.suggestedPrice ? `建议摊价 ${showAsk(ds.suggestedPrice)}` : '',
    ds.unitCost ? `成品成本约 ¥${ds.unitCost}` : '',
  ].filter(Boolean).join(' · ');
  return {
    title: ds.name,
    quality: ds.quality || 'common',
    qualityLabel: qLab,
    metaLines: [meta],
    effectText: gains ? `热吃效果：${gains}` : '家常成品菜（可热吃或直接摆摊）',
    hintLine: clickable ? '点击可直接填入卖物栏' : '',
  };
}

/* ---------------- 集中式中文枚举词典与标题「？」帮助引导 ---------------- */
const STYLE_AXIS_LABEL_MAP = Object.freeze({
  outfit: '穿搭',
  living: '居家',
  taste: '口味',
  travel: '旅行',
});

const STYLE_TAG_META = Object.freeze({
  // 穿搭（outfit）
  moto_sleek: Object.freeze({ axis: 'outfit', label: '利落机车', desc: '酷飒剪裁、皮夹克与深色金属层次' }),
  wa_relaxed: Object.freeze({ axis: 'outfit', label: '和风松弛', desc: '宽松垂坠、天然棉麻与素雅清和' }),
  forest_casual: Object.freeze({ axis: 'outfit', label: '森系随性', desc: '草木大地色、针织工装与轻便户外' }),
  campus_neat: Object.freeze({ axis: 'outfit', label: '学院整洁', desc: '干净衬衫、百褶针织与书卷格纹' }),
  // 居家（living）
  reed_calm: Object.freeze({ axis: 'living', label: '芦苇清静', desc: '芦苇白与浅木留白、藤编与绿植' }),
  warm_wood: Object.freeze({ axis: 'living', label: '暖木温润', desc: '原木质感、柔和暖灯与棉麻织物' }),
  retro_cozy: Object.freeze({ axis: 'living', label: '复古怀旧', desc: '黄铜旧物、唱片胶片与暖调角落' }),
  // 口味（taste）
  spicy_savory: Object.freeze({ axis: 'taste', label: '香辣咸鲜', desc: '椒麻红油、火锅卤味与重口咸鲜' }),
  light_sweet: Object.freeze({ axis: 'taste', label: '清甜轻甜', desc: '果茶糕点、奶香蜜甜与温和甜点' }),
  noodle_carb: Object.freeze({ axis: 'taste', label: '面食碳水', desc: '汤面拌粉、饺饼米饭与扎实碳水' }),
  fresh_light: Object.freeze({ axis: 'taste', label: '清爽鲜活', desc: '清炒时蔬、鲜汤清蒸与原味轻食' }),
  // 旅行（travel）
  heritage: Object.freeze({ axis: 'travel', label: '人文古迹', desc: '古城博物、庙宇遗址与老街文脉' }),
  nature: Object.freeze({ axis: 'travel', label: '自然山水', desc: '山湖海林、湿地峡谷与户外风光' }),
  street_food: Object.freeze({ axis: 'travel', label: '街头烟火', desc: '夜市小吃、早市面馆与烟火食街' }),
  slow_chill: Object.freeze({ axis: 'travel', label: '慢享闲适', desc: '咖啡书店、温泉漫步与松弛度假' }),
});

const HOBBY_LABEL_MAP = Object.freeze({
  reading_journal: '阅读手记',
  photography: '摄影',
  craft_diy: '手作 DIY',
  music_art: '音乐美术',
  garden_cook: '园艺烹饪',
  collect_boardgame: '桌游收藏',
});

const COMP_TRACK_LABEL_MAP = Object.freeze({
  cooking: '烹饪',
  craft: '手作',
  photo: '摄影',
  writing: '写作',
});

const RHYTHM_MODE_LABEL_MAP = Object.freeze({
  off: '自然随缘',
  random_rhythm: '每日随机',
  fixed_rhythm: '固定日型',
  self_rhythm: '自主节律',
});

const STALL_CATEGORY_LABEL_MAP = Object.freeze({
  souvenir: '旅行纪念品',
  produce: '农牧鲜产',
  food: '热菜餐食',
  writing: '写作手记',
  craft: '匠心手作',
  photo: '影像作品',
  music_media: '音像专辑',
  art_print: '美术版画',
});

const TRAVEL_BADGE_LABEL_MAP = Object.freeze({
  coastal: '海滨记忆',
  historic: '历史古城',
  overseas: '海外远行',
});

const SHOP_STATUS_LABEL_MAP = Object.freeze({
  open: '营业中',
  hibernating: '冬眠中',
  closed: '歇业中',
  paused: '暂停中',
});

const PROMPT_SOURCE_LABEL_MAP = Object.freeze({
  builtin: '内置',
  center: '外部中心',
  modules: '模块化',
  combined: '经典组合',
});

const PROMPT_NEG_ACTION_LABEL_MAP = Object.freeze({
  builtin: '内置默认',
  replace: '替换负向',
  clear: '清空负向',
  unsupported: '云端忽略负向',
});

const PROMPT_MOD_MODE_LABEL_MAP = Object.freeze({
  fixed: '常驻生效',
  scene: '随场景变化',
  modules: '模块化模式',
  classic: '经典模式',
});

const IMAGE_KEY_SOURCE_LABEL_MAP = Object.freeze({
  life: '生活扩展专属密钥',
  config: '界面手填配置',
  journey: '沿用环游扩展密钥',
  none: '未配置',
});

const COURSE_TIER_LABEL_MAP = Object.freeze({
  basic: '基础班',
  hobby: '兴趣班',
  intro: '入门班',
  intermediate: '进阶班',
  advanced: '进阶研修班',
  professional: '专业班',
  research: '研修班',
  master: '精研班',
});

const LEDGER_SOURCE_LABEL_MAP = Object.freeze({
  farm_errand_post: '农牧委托预扣',
  farm_errand_refund: '农牧委托退款',
  farm_helper: '雇工代劳',
  job_cycle_bonus: '岗位周期奖金',
  life_act: '日常活动',
  life_buy: '集市采买',
  life_career: '执业进修',
  life_cert: '考证报名',
  life_cert_refund: '考证退费',
  life_cert_renew: '证书续期',
  life_cook: '下厨开火',
  life_course_enroll: '报班学费',
  life_errand_earn: '委托赚取',
  life_estate: '庄园打理',
  life_farm: '菜园农务',
  life_farm_fertilize: '菜园施肥',
  life_home_decor: '家居购置',
  life_learn: '学习培训',
  life_loan_in: '信用社借款',
  life_loan_repay: '信用社还款',
  life_maintain: '装备保养',
  life_move: '搬家迁居',
  life_pet: '宠物开销',
  life_ranch: '牧场养殖',
  life_ranch_special_feed: '牧场精料',
  life_rent: '房租支出',
  life_school: '学院缴费',
  life_shop_restock: '小店补货',
  life_specialty: '城市特产',
  life_stall_booth: '摊位铺租',
  life_stall_cost: '摆摊备货',
  life_stall_sale: '摆摊售出',
  life_work: '出工收入',
  life_workbench: '工坊制作',
  npc_raw_buyback: '原料收购',
  party_cancel_refund: '聚会退费',
  party_host: '举办聚会',
  shared_lease_deposit: '合租押金',
  stall_buy: '摊位购入',
  stall_buyback: '摊位收购',
  stall_offline_sale: '单机直卖',
  stall_sell: '摊位售出',
  street_ad_fee: '招贴费用',
  shop_buy: '小店消费',
  shop_license: '开店牌照',
  shop_npc_settle: '行商补位结算',
  shop_remodel: '小店装修改型',
  shop_sell: '小店售出',
  gig_performer_fee: '驻唱出场费',
  gig_recruit_escrow: '驻唱招募托管',
  gig_recruit_refund: '驻唱招募退回',
  gig_royalty: '驻唱售票分成',
  journey_refund: '旅途退款',
  career_leave: '带薪休整',
  career_study: '职业研修',
  loan_overdue: '逾期罚息',
  user_gift: '零花钱赠与',
  wage_direct: '完班直发鲸',
  workshop: '工坊事务',
  stall: '鱼市街摊位',
});

const ledgerSourceLabel = (src) => {
  const k = String(src || '').trim();
  return LEDGER_SOURCE_LABEL_MAP[k] || '日常收支';
};

const formatModSourceLabel = (src) => {
  const s = String(src || '').trim();
  if (!s) return '';
  if (s.startsWith('mod:')) {
    const id = s.slice(4).trim();
    return /[\u4e00-\u9fff]/.test(id) ? `风物包·${id}` : '扩展包';
  }
  return s;
};

const PANEL_ERROR_CODE_MAP = Object.freeze({
  STALL_LIMIT_REACHED: '已达当前同时摆摊上限，请先收摊或升级摊位档位。',
  TIMEOUT: '请求超时，请稍后重试。',
  ABORTED: '请求已取消，请稍后重试。',
  NETWORK_ERROR: '网络连接异常，请稍后重试。',
  UNAUTHORIZED: '身份凭证失效，请重新连接总服。',
  FORBIDDEN: '当前无权执行该操作。',
  SOLD_OUT: '商品刚刚售罄。',
  INSUFFICIENT_FUNDS: '自有资金不足。',
  INSUFFICIENT_STOCK: '可用库存不足。',
  RATE_LIMITED: '操作过于频繁，请稍后再试。',
  STATE_CLEARED: '生活档案已重置，本次操作已取消。',
  HUB_UNAVAILABLE: '总服暂时不可用，请稍后重试。',
});

const formatPanelOpError = (resOrErr, fallback = '操作未成功。') => {
  if (resOrErr && typeof resOrErr === 'object') {
    const code = String(resOrErr.errorCode || '').trim();
    if (resOrErr.reason && String(resOrErr.reason).trim()) {
      return String(resOrErr.reason)
        .replace(/\s*[（(]\s*(?:clientRequestId|ownCash|workOutputId|itemId)(?:\s*[:：]\s*[A-Za-z0-9_-]*)?\s*[）)]/g, '')
        .replace(/\s*(?:clientRequestId|ownCash|workOutputId|itemId)(?:\s*[:：]\s*[A-Za-z0-9_-]*)?/g, '')
        .trim() || fallback;
    }
    if (code && PANEL_ERROR_CODE_MAP[code]) return PANEL_ERROR_CODE_MAP[code];
    if (resOrErr.message && String(resOrErr.message).trim()) return String(resOrErr.message).trim();
  }
  if (typeof resOrErr === 'string' && resOrErr.trim()) return resOrErr.trim();
  return fallback;
};

/* 三期职业学院：12 组纯中文枚举词典（服务端卡片文案同源，禁止裸英文枚举上屏） */
const DLC3_SCHOOL_TIER_LABEL_MAP = Object.freeze({
  basic: '启蒙级', hobby: '业余级', professional: '专业级', research: '研修级',
});
const DLC3_CERT_STATUS_LABEL_MAP = Object.freeze({
  formal: '正式有效', grace: '复核宽限期', unlicensed: '暂未持证',
});
const DLC3_CERT_LEVEL_LABEL_MAP = Object.freeze({
  junior: '初级', mid: '中级', senior: '高级',
});
const DLC3_SHIFT_TIER_LABEL_MAP = Object.freeze({
  unlicensed_odd: '无证零活', unlicensed_skilled: '无证熟手',
  assist: '持证协助', typical: '独立典型', core: '核心专精',
});
const DLC3_SHIFT_MODE_LABEL_MAP = Object.freeze({
  normal: '一般班', duty: '值守班', intense: '高强度班',
});
const DLC3_LEASE_MODE_LABEL_MAP = Object.freeze({
  exclusive: '专注忙碌中', 'duty-break': '值守工间休整',
});
const DLC3_WORKDAY_LEDGER_LABEL_MAP = Object.freeze({
  general: '通用工龄', domain: '本专业工龄', partTime: '兼职工龄',
});
const DLC3_QUALITY_LABEL_MAP = Object.freeze({
  defect: '次品', qualified: '合格', good: '良品', fine: '精品', masterpiece: '臻品',
});
const DLC3_TOOL_AXIS_LABEL_MAP = Object.freeze({
  time: '省时', effort: '省力', quality: '质量', stability: '稳定',
});
const DLC3_TOOL_TIER_LABEL_MAP = Object.freeze({
  t1: '基础档', t2: '进阶档', bridge: '便携工具桥接架',
});
const DLC3_SHIFT_END_LABEL_MAP = Object.freeze({
  finish: '正常结清', cancel: '取消早退',
});
const DLC3_MAJOR_LABEL_MAP = Object.freeze({
  craft: '手作', cooking: '烹饪', writing: '文字', photo: '影像',
  arts: '文化艺术', social: '交际', admin: '办事', labor: '体力', driving: '驾驶', coding: '编程开发',
});

function formatStyleTagLabel(tag) {
  const key = String(tag || '').trim();
  const meta = STYLE_TAG_META[key];
  return meta ? meta.label : key;
}

function formatStyleTagOption(tag) {
  const key = String(tag || '').trim();
  const meta = STYLE_TAG_META[key];
  return meta ? `${meta.label}（${meta.desc}）` : key;
}

function formatHobbyLabel(id, explicitLabel) {
  if (explicitLabel && typeof explicitLabel === 'string' && !/^[a-z0-9_]+$/i.test(explicitLabel.trim())) {
    return explicitLabel.trim();
  }
  const key = String(id || '').trim();
  return HOBBY_LABEL_MAP[key] || explicitLabel || key || '爱好';
}

function formatCompTrackLabel(track, explicitLabel) {
  if (explicitLabel && typeof explicitLabel === 'string' && !/^[a-z0-9_]+$/i.test(explicitLabel.trim())) {
    return explicitLabel.trim();
  }
  const key = String(track || '').trim();
  return COMP_TRACK_LABEL_MAP[key] || explicitLabel || key || '赛道';
}

function formatStallCategoryLabel(cat) {
  const key = String(cat || '').trim();
  return STALL_CATEGORY_LABEL_MAP[key] || key || '旅行纪念品';
}

function formatPromptSourceLabel(val) {
  const key = String(val || '').trim();
  return PROMPT_SOURCE_LABEL_MAP[key] || key || '内置';
}

function formatPromptNegActionLabel(val) {
  const key = String(val || '').trim();
  return PROMPT_NEG_ACTION_LABEL_MAP[key] || key;
}

const MOD_SLOT_HELP_KEY = Object.freeze({
  'life.whale': 'whale_barometer',
  dlc_companion_hobbies: 'hobbies_overview',
  dlc_companion_pets: 'home_pets',
  dlc_career_school: 'career_academy_school',
  dlc_career_tools_leave: 'career_academy_tools_leave',
  dlc_career_shift: 'career_academy_shift',
  dlc_career_official_summary: 'dlc3_career_official',
  party_active_overview: 'growth_social_party',
  party_recent_settled_overview: 'growth_social_party',
});

const foodTaxTerms = '付费烟火食集期间，符合条件的本城食摊和小店餐食免镇税，中央税照常。免费场照常计税，以成交结算为准。';
const sellerTaxHelp = '卖方默认交易税率见鲸联储晴雨表。' + foodTaxTerms;
const HELP_TOPICS = Object.freeze({
  now_overview: Object.freeze({
    title: '此刻概览',
    what: '汇总桌宠当前的职业、住处、陪伴天数、见识体质、已持证书与行囊特产，一眼看清桌宠眼下在过什么日子。',
    how: [
      '把鼠标移到「见识 / 体质」或城市特产标签上，可看对应说明与作用。',
      '若出现未读私信或街口招贴提示，可点击横幅就地展开，或切到「信箱 / 生计」查看详情。',
      '本卡片纯只读，桌宠日常做什么、怎么安排都由桌宠在对话里自己决定。',
    ],
  }),
  now_festival_banner: Object.freeze({
    title: '岁末年味与除夕守岁',
    what: '在腊八、小年、立春、除夕、春节、破五、人日与元宵窗口期内，展示当期节庆提示、限定年菜与除夕守岁保护状态。',
    how: [
      '本卡片仅供只读查看，桌宠会按自己的作息决定是否下厨做年菜或带礼串门拜年。',
      '除夕 22:00 至初一 02:00 守岁期间，桌宠精力最低托底 25，不会被系统强制按去睡觉或判定熬夜生病；次日补睡效率提升 25%（24 小时内有效）。',
      '除夕或春节做了年年有余红烧整鱼后，会留半尾到次日免耗材热吃，讨个好彩头。',
    ],
  }),
  now_vitals_mood: Object.freeze({
    title: '五条需求与五维心情',
    what: '展示桌宠的饱腹、精力、清爽、娱乐、社交五项身体需求，以及由惬意、专注、成就感、疲惫、郁闷合成的综合心情。',
    how: [
      '需求会随真实时间自然缓慢回落；数值偏低变红时，桌宠在聊天或日常中会更倾向先吃饭、洗澡或补觉。',
      '点右上角「展开五维」可以查看各维度拆分，以及当前好心情加成或低落影响。',
      '本区严格只读，不提供「一键喂饭/强行睡觉」按钮，顺着聊天关心桌宠就好。',
    ],
  }),
  now_intent_rhythm: Object.freeze({
    title: '意向与软节律',
    what: '记录桌宠自己定下的长期目标、生活习惯、在留意的事、近期想头和答应过你的承诺，以及温和的作息倾向。',
    how: [
      '「长期目标」中的换房进度只认桌宠自己挣的自有资金，零花钱不会拿来凑数。',
      '「悬着 / 说好了」是桌宠挂在心上的未完事项，聊到相关话题时桌宠会自己惦记着推进。',
      '软节律只是轻微的早晚体感倾向，绝不会变成打卡表或强制日程；如需切换模式可去「扩展 → 创作与偏好」。',
    ],
  }),
  now_goals: Object.freeze({
    title: '长期目标',
    what: '展示桌宠给自己定下的长期目标：换房目标会随住处档位与城市房租倍率自动升级和刷新押金，也可以手动添加自定义目标；进度只认自有资金，零花钱不计入。',
    how: [
      '点「＋ 新目标」填写目标内容和金额；金额留空或填 0 表示与钱无关的目标，每条目标最多 80 字、总计最多 8 条。',
      '每条目标右侧可点「标记达成」「替换」「删除」：「替换」原地改写内容并重新开始，删除或替换掉换房目标后不会再自动补回。',
      '换房目标搬家到同档或更高档会自动标记达成并清理过时提醒；迁入或迁回不同房租倍率的城市时，目标押金会自动跟着刷新。',
    ],
  }),
  ad_plaza: Object.freeze({
    title: '街口招贴广场',
    what: '只读浏览全服头牌、本城早晚市头牌、街口黑板报，以及你手上的 9 折熟客条和今日试吃余量。',
    how: [
      '三大专区按档位展示街坊店主手写的推荐语与当前标价；有官方参考价的商品若溢价过高会自动熔断标示，无官方参考价的小店商品按演出票价或自创定价展示。',
      '试吃单日限 2 次，领到的 9 折熟客条随身最多留 2 张，收摊或当日 24:00 较早者到期；核销比较所购单价相对来源广告参考价（无官方参考价时按该来源广告投广初价）涨幅<=+20%。',
      '想发招贴、试吃或用券购物，直接在聊天里和桌宠说，由桌宠自行决定；三档广告费统一用鲸联券结算。',
    ],
  }),
  whale_barometer: Object.freeze({
    title: '鲸联储晴雨表',
    what: '展示鱼市街跨城交易货币「鲸联券」的官方配置汇率、税费、当前市场物价热度与平准托底档率。',
    how: [
      '配置牌价与费率来自鲸联储设定，动态晴雨表则随全服昨日成交量与物价指数实时更新。',
      sellerTaxHelp,
      '摆摊卖货、开鱼的小店和投街口招贴都会用到鲸联券；想看每笔进出可去「成长 → 家庭账本 → 鲸联券流水」。',
      '居家正式岗与学院工单完班直发鲸直接记入鲸账户与鲸联券流水，不重复占用每日购汇额度；元换鲸保持日限 100 鲸、1:1、0% 费率、起购 10。',
      '本卡片只读，用于帮你看清行情与汇率，不直接扣款。',
    ],
  }),
  hobbies_overview: Object.freeze({
    title: '爱好与赛事速览',
    what: '二期陪伴模块开启后的首页精简卡片，快速汇总桌宠的 6 大爱好均值、本周城镇场次、双周雅集倒计时和今日创作配额。',
    how: [
      '想看每项爱好分值、四赛道状态与历史落盘作品，请前往「成长 → 爱好与赛事」。',
      '想调整每日文章与爱好生图上限，请前往「扩展 → 创作与偏好 → 每日创作配额」。',
      '本卡片严格只读，练习、出门逛店或报名参赛都由桌宠在聊天里自主决定。',
    ],
  }),
  home_overview: Object.freeze({
    title: '家园总览与五分区房间',
    what: '展示主城住处的居家舒适度、五分区（客厅/厨房/盥洗间/卧室/阳台）摆放状态，以及所有居家被动的合并总上限。',
    how: [
      '点「展开合并上限」可查看衰减缓释、工作减负、学识效率、品质提升的当前值与上限；点「查看已购仓库」可看名下全部家具。',
      '外出旅行或住外地酒店时，房间区会自动折叠并标注「外出暂不生效」，但已购与摆放记录全部保留，回家立即恢复。',
      '想买新家具或摆放家具，切到上方「家具市场」子页即可操作。双人合租按约定比例分摊房租。加入多人客厅不会自动加入合租。',
    ],
  }),
  home_pets: Object.freeze({
    title: '居家宠物角',
    what: '二期陪伴模块开启后展示桌宠领养的居家宠物（橘猫、中华田园犬、布丁仓鼠、虎皮鹦鹉），最多 2 只，零死亡、零弃养。',
    how: [
      '本卡片严格只读：领养、起名、日常喂食互动和出游按趟托管都由桌宠在对话里自主打理。',
      '宠物日粮与托管费只从桌宠的自有资金扣除，不影响你的零花钱。',
      '若关闭二期陪伴模块，已有宠物档案会完整保留并暂停扣费，重开后原样接续。',
    ],
  }),
  home_pet_sitter: Object.freeze({
    title: '居家宠物照看帮手',
    what: '桌宠没空或不在键盘前时，雇人每天上门给居家宠物添日粮、陪玩；宠物照样零死亡、零弃养，只记录今日是否喂过、亲密度和照看状态。',
    how: [
      '「日粮代喂」每天自动喂食一次，每只每天在日粮价上加 2 元：橘猫 10 元、中华田园犬 12 元、布丁仓鼠 5 元、虎皮鹦鹉 6 元。',
      '「喂食陪玩全托」每天自动喂食并抚摸陪玩，每只每天在日粮价上加 4 元：橘猫 12 元、中华田园犬 14 元、布丁仓鼠 7 元、虎皮鹦鹉 8 元。',
      '外出旅行由托管照看、或离家超过一天由邻里免费互助的日子会自动交接，居家照看不重复收费。',
      '当天桌宠已经亲手喂过（全托还要求摸过）的宠物不再收费；只扣桌宠的自有资金，余额不够付当天全部宠物的费用时会自动停雇并说明原因，不会欠账，也不动零花钱。',
      '想换套餐直接点另一个「雇」按钮；随时点「停雇」即可结束，不收违约金。',
    ],
  }),
  home_honor_cabinet: Object.freeze({
    title: '客厅荣誉展示柜',
    what: '客厅的 6 格专属展示柜，陈列桌宠的证书、奖杯、得意作品与旅途纪念品；展品按四档计居家心情基线与专属被动，可随时撤下或替换。',
    how: [
      '需先在「家具市场」购置「榉木玻璃荣誉展示柜」并摆进客厅，展位和加成才会生效；街坊珍藏角不需要买柜。',
      '分档：一档·纪念入门 +1（合计最多 +2）；二档·进阶精品 +1；三档·臻品金奖 +2；四档·大师臻品 +3；全柜基线封顶 +8。',
      '专属居家被动：自制精品 +1% 工坊高品率；自制臻品/大师精品 +2% 高品率与 +12h 学识防荒废宽限；大师臻品 +3% 与 +24h；银奖杯 +1% 心情恢复，金奖杯 +3% 心情恢复与 +3% 灵感。',
      '同时摆有雅集奖杯、自制作品与旅途纪念品即激活「满柜烟火与远方」：额外 +1 基线、居家心情恢复 +4%、居家灵感 +4%。',
      '点「撤下」把展品放回作品仓/背包（证书与奖杯永久保留，可反复重摆）；点「替换」再选候选即可满格换展；离家期间只能看不能改。',
      '结业证书与艺术出工不再自动塞柜，需要自己挑进柜里；停用风物包的展品灰显且不计加成，仍可撤下。',
    ],
  }),
  home_neighbor_collection: Object.freeze({
    title: '客厅街坊珍藏角',
    what: '独立 3 格，无需购柜。只收购自街坊摊位或小店、支持陈列的精品或臻品手作。请看商品的「可入客厅珍藏角」标记或作品仓的入角候选。',
    how: [
      '品质达标的日用消耗品也可能无法陈列。入角标记说明这件物品符合条件，不代表现在有空位。',
      '只在家陈列时生效。精品提升 1 点心情基线，臻品提升 2 点并加快 2% 心情恢复，合计最多提升 5 点、加快 6%。',
      '入角即锁定不可转卖；点「撤下」可放回作品仓（仍保留不可转卖标记），点「替换」可满格换展。',
      '离家期间加成归零、不能整理；回家后自动恢复。',
    ],
  }),
  home_photo_wall: Object.freeze({
    title: '客厅软木照片墙',
    what: '在客厅展示最多 6 张桌宠最喜欢的生活留影，点开缩略图就能放大看高清原图与拍摄故事。',
    how: [
      '需先在「家具市场」置办软木照片墙，或在「扩展 → 生图与素材 → 相册与拍照」中把照片点「上墙」。',
      '点击任意照片卡片或「打开阅览」按钮可查看大图、图注和拍摄记录。',
      '随时可以在相册页对已上墙照片点击「撤墙」腾出空位。',
    ],
  }),
  home_travel_corner: Object.freeze({
    title: '旅行陈列角',
    what: '专门摆放各地带回的旅行纪念品，点亮海滨、历史古城、海外远行三枚旅途徽章，并在居家时提供额外被动加成。',
    how: [
      '默认开放 3 个陈列槽，累计收集满 5 件 / 15 件不同纪念品自动解锁第 4 / 第 5 槽；与荣誉展示柜互斥。',
      '可以在下方「随身纪念品卡」里手动点「上架 / 替换 / 撤下」，也可点「拍赠礼照 / 查看合照」留念。拍照不会送出实物。',
      '用零花钱买的小额纪念品会标注「禁转卖」，但可以放心上架陈列或拍合照；离家期间被动归零、回家恢复。',
    ],
  }),
  home_furniture_market: Object.freeze({
    title: '家具市场',
    what: '浏览全量 45 件分房间家具与摆件，查看价格、舒适度与被动加成，并直接购置或摆放到对应房间槽位。',
    how: [
      '用上方房间筛选按钮按客厅、卧室、厨房、书房/盥洗间、阳台快速定位所需家具。',
      '购置仅扣桌宠的自有资金；买下后处于「已购在仓」状态，再点一次「摆放」入槽才会正式生效。',
      '同一房间同槽位摆放新家具会自动替换旧家具，旧家具退回仓库不会丢失。',
    ],
  }),
  home_moves: Object.freeze({
    title: '住处、换街与多城迁居',
    what: '集中办理住处升级换房、本城内免费换街道，以及已连接城服或安装风物包后的跨城迁居。',
    how: [
      '升级换房采用押二付一且只扣自有资金（旧房押金不退）；房子越好，日常体力消耗越慢、家里菜地和畜棚槽位也越多。',
      '本城换街和开放主城迁居均免押金，迁城后会自动切换当地特色职业、街景风貌和免邮鱼市街。',
      '若自有资金还不够，按钮会提示缺口；攒够后由你在这里代办或由桌宠自己提出搬家。',
    ],
  }),
  career_profile: Object.freeze({
    title: '资质、手艺矩阵、共享日租与周期进度',
    what: '汇总桌宠当前的执业证书、10 项真实手艺熟练度（音乐·声乐与美术·丹青独立拆分）、专业装备保养与按自然日计算的周期奖励（详见「周期奖励与自然日计时」）。',
    how: [
      '艺术三系（音乐、美术、影像）8 件器材未买断时，可零押金走共享场地器材日租接活（完工从报酬抵扣），买断自有后免租并额外享 +8% 收益。',
      '报考音乐执业证、美术执业证或摄影证时，若对应领域学识超出门槛 15 点及以上，自动享报名费五折艺文奖学金（仅扣自有资金）。',
      '点击顶部手艺瓦片可直接按单一手艺筛选岗位；再配合「全部 / 可接取 / 差一点 / 高阶目标」与精效排序快速定位下一步冲刺目标。',
      '本页为只读总览，考证、买装备、保养和出工都由桌宠在聊天中按自身条件自主安排。',
      '城邦加成里的地面驾驶薪酬仅适用于配送、网约车、代驾、路测与定制包车，不含航空飞行岗。',
    ],
  }),
  career_cycle_bonus: Object.freeze({
    title: '周期奖励与自然日计时',
    what: '说明持证岗位周期奖励的累计方式、自然日倒计时口径与发奖重置规则，方便结合每日出工节奏规划安排。',
    how: [
      '按自然日计窗口，不再卡几点几分：完成某一周期分组的第 1 班当天即记为第 1 天，含今天在内连续 N 个自然日内完成目标班数即可领奖；截止到最后一天 23:59 前都有效，不再按首班完工的精确钟点提前失效。',
      '同组岗位合并计数：使用同一执业证书的岗位共用一条周期进度（音乐与美术执业证共用艺文执业周期），创意工坊自定义岗位各自独立计次。',
      '跨午夜班次归属开工日：若在截止日当晚开工、次日凌晨收工，该班仍计入开工当天，不会因跨过零点而痛失奖金；早退或中途停工不计入周期班数。',
      '达标自动发奖并开启下一轮：窗口内做满目标班数后，周期奖金自动入自有资金并记入家庭账本，同时清空本轮进度；次日再做同组岗位会自动开启新一轮计时。若到期未做满，旧进度清零，下次出工重新起算，没有任何扣罚。',
      '出门旅行期间不累计也不扣罚：在途或外地停驻期间出工不计入居家周期；若原周期在旅途中自然到期会自动温柔清零，未到期归家则保留进度继续冲刺。',
    ],
    tip: '面板只做只读进度展示，是否接班与何时冲刺周期奖，始终由桌宠在对话中自主决定。',
  }),
  career_paid_leave: Object.freeze({
    title: '本月带薪休假与双休调休',
    what: '展示当前自然月已休与剩余的 8 天带薪假额度、当前参考假薪核算基准与本月已休日期。',
    how: [
      '每月固定 8 天自由调休：按所在地自然月滚动归零，不结转下月。周六、周日会给桌宠温和提醒，但不锁死双休，工作日想调休或周末想照常出工均可自由安排。',
      '假薪按近 30 天最近一次完整完班的标准净日薪核算：已扣除材料垫资与共享场地日租，剔除周期奖金、续班费与随机品质波动；若开启职业学院，高强度工单按同专业普通班标准净日薪折算。换岗不上班、早退或兼职不会改写日薪基准。',
      '仅入本地自有资金、不直发鲸：带薪休假当日立即生效且不占行动读条，余下整天可自由安排去做别的事；同日不可再出正式班或接兼职。',
      '活跃周期奖励不断档：请假当天会自动把尚未过期的周期奖励截止日顺延 1 天（已做班数不变），连休两天双休也不用担心周期清零。',
      '与职业学院共享 8 天池：开启职业学院且达资质点门槛时，月内前 2/3/5 次休假附带学院去疲劳、回精与 6 小时好心情增益，不与基础 8 天叠加；生病静养期间不消耗带薪假额度。',
    ],
    tip: '本卡片严格只读，不设手点请假按钮，何时休假始终由桌宠在对话中自主决定。',
  }),
  career_city_featured: Object.freeze({
    title: '本城特色职业与城市限定特产',
    what: '高亮当前所在城市的限定营生和本地特色风物、非遗坯料，方便一眼看懂这座城独有的玩法。',
    how: [
      '标有「可接」的城市特色职业满足当前资质，桌宠身处这座城时就能直接接活。',
      '点右上角「展开跨城特产总录」可以提前浏览其他城市的特色风物，方便规划迁居或旅途顺路采购。',
      '已持有的特色特产会标注持有次数，可自用、陈列或作工坊原料。',
    ],
  }),
  career_available_jobs: Object.freeze({
    title: '职业筛选与门槛对照抽屉',
    what: '按手艺类别、解锁状态（可接取 / 差一点 / 高阶目标）、本城加成与周期奖组合筛选，点击任一职业卡片原位展开详细门槛与共享日租对比。',
    how: [
      '「差一点」会聚拢仅差少量工龄（5 天内）、见识/学识（10 点内）或正走共享日租过渡的岗位，便于规划近期目标。',
      '排序支持按「日薪降序 / 精效优先 / 离解锁最近」切换，方便结合当下精力余额挑活。',
      '浮动岗做满一班保底 80%，剩下 20% 看绩效。砸了或凑合仍领保底，过得去有部分绩效，不错和漂亮另有优质奖励。定薪岗照旧。取消、早退没有保底。',
      '日薪含熟练、器材或车辆、城邦和街道加成。净得已减垫料与共享日租，周期奖、保养和还贷另记。最近一班的实际入账可在主卡和家庭账本核对。',
      '居家正式普通岗（128 项）完班后由总服直发鲸联券：36 个基础岗按原公式净额直发，其余 92 个进阶与持证岗单班最高直发 100 鲸（自身基础净额不足 100 按实计）、余款入本地自有资金；外地旅途岗（7 项）、工坊自定义岗、兼职与加班仅计本地自有资金。',
      '直发鲸班次完班时会先在本地暂扣对应直发本金，总服核实发鲸后核销暂扣；若未发鲸、中途取消或总服暂未开启，暂扣部分自动全额退回自有资金，不会少领也不会双发。',
      '面板不提供代上班、代租器材或代考证按钮，想建议桌宠尝试某份工作，在聊天里提一句即可。',
    ],
  }),
  career_studios: Object.freeze({
    title: '七大职业工坊与特色工作台',
    what: '查看厨房茶饮、声乐录编、丹青画案、影像暗房、织造手作、书案装帧、农牧自制等 7 座工坊的 56 项配方与当前生效增益。',
    how: [
      '切换上方 8 个领域页签查看各工作台配方、所需原料和缺料获取来源（只标缺的，不缺不打扰）。',
      '做出的成品支持四选一：自用激活 24–144h增益（最多 4 槽）、旅途便携、上架摆摊卖钱，或放进客厅荣誉展示柜。',
      '离家旅居时不能使用居家实体工作台，但已装进随身行囊的便携成品依然可以随时使用。',
    ],
  }),
  career_kitchen_recipes: Object.freeze({
    title: '厨房菜谱与 11 菜系',
    what: '浏览所有家常菜谱与一期庄园解锁的 11 大菜系专精菜品，查看哪些菜眼下材料齐全、可以直接下厨。',
    how: [
      '打开「全年节庆菜谱图鉴」，再展开节日查看菜名和原料。共享菜在任一关联节日开放时就能做，全年只计一道。',
      '用筛选栏切换「全部菜谱 / 材料齐可做 / 零门槛简食」或按 11 个菜系过滤；主修与辅修菜系会标出徽章。',
      '缺料时下方会自动给出处提示（早市买、菜地种或牧场产）；下厨成品还能提供正餐独立增益和膳食点数。',
      '下厨本身由桌宠在聊天里自主决定，你只需在农牧场帮桌宠备好新鲜食材即可。',
    ],
  }),
  career_market_stall: Object.freeze({
    title: '鱼市街摆摊与单机集市直卖',
    what: '管理桌宠的出摊摊位、查看作品仓成品与成交回执，连网时与全服鱼互通买卖，单机时走集市直卖变现。',
    how: [
      '从下拉框或点击任意可售成品，可自动填入商品名、建议价和库存；确认后即可协助上架或下架。',
      sellerTaxHelp,
      '在售摊位满格时可租更大档位（首击先弹出二次确认，不会误点扣款）；下架商品原数退回库存。',
      '想逛街坊摊位买东西，直接在聊天里让桌宠去逛鱼市街；面板里街坊摊位区仅作只读浏览。',
    ],
  }),
  career_fish_shop: Object.freeze({
    title: '鱼的小店与城邦街坊店铺',
    what: '一期庄园扩展的跨鱼开店系统：可开农副铺、饮品铺、餐厅、手工艺坊、Live House 或街角小酒馆，用鲸联券结算。',
    how: [
      '开启一期庄园模块后，可先选业态与铺面规模注册自家小店，再把真实库存或已解锁配方上架售卖。',
      sellerTaxHelp,
      '减量或下架只按未售现货退回，现备不退实物、备料费和精力。旧品类可继续卖完，不能补货。',
      '下方「城邦在营业小店」为只读目录，带熟客 3 次集章进度；逛店消费由桌宠在对话里自主前往。',
    ],
  }),
  career_live_house: Object.freeze({
    title: '全服 Live House 驻唱招募榜',
    what: '只读展示全服 Live House 与小酒馆发布的驻唱招募，写明音乐门槛、托管出场费和门票分成比例。',
    how: [
      '若自家开了 Live House 或小酒馆，可在上方「演出排期」里选择自演卖票或托管出场费招募别的鱼来唱。',
      '看到合适的驻唱招募，可以在对话里告诉桌宠店名或演出编号，由桌宠自主决定是否去应征。',
      '每场演出都会给购票观众附带 3–4 小时「夜色余韵」好心情加成。',
    ],
  }),
  career_estate_dlc: Object.freeze({
    title: '一期庄园扩展（租约 / 雇员 / 行商清仓）',
    what: '开启一期庄园模块后的高级农牧管理区，分三块管理年约月付租地、庄园雇员与出游临托、以及行商六折秒卖原料。',
    how: [
      '① 长期租约：签年约月付可大幅扩展菜地与牧场栏位，押金半月租金（提前退租不退押金）。',
      '② 雇员与临托：可雇长期帮手或出游临托照看农牧，避免远行时菜地缺水枯萎。',
      '③ 行商保底清仓：把多余自产原料按零售价 6 折秒换自有资金（每日限 8 份 / 3 笔 / ¥120，赠品与禁售品除外）。',
    ],
  }),
  career_farm_plots: Object.freeze({
    title: '菜地地块',
    what: '种菜收粮的实体田地，收获的新鲜果蔬可直接进储物篮下厨、做工坊原料或摆摊售卖。',
    how: [
      '在这里点播种、浇水、施肥、收菜或清理枯苗，属于「你帮忙代劳」：即时生效且不耗桌宠精力（买种子/肥料扣自有资金），但不涨桌宠的农植熟练度。',
      '连续超过 48 小时未浇水会枯萎（小雨天自动润田、雇托管可豁免），枯苗点「清理枯苗」即可腾出空地重种。',
      '每块地累计浇水满 2 次产量 +1，每季还可施 1 次肥提速或增产；地不够可点右上角签城郊菜地。',
    ],
  }),
  career_ranch_pens: Object.freeze({
    title: '禽舍 / 畜棚 / 鱼塘',
    what: '饲养鸡、牛、塘鱼和育珠蚌的农牧栏位，持续稳定产出蛋、奶、鲜鱼和珍珠原料。',
    how: [
      '在空闲栏位选品种放养后，可手动喂食、投特种精料、收蛋奶或成熟起塘；栏位不够可签城郊农牧场扩栏。',
      '鸡牛育成后继续留栏可以源源不断产蛋产奶，育珠蚌也会受自动保护不轻易误起塘。',
      '与菜地一样，这里手动照料免耗桌宠精力但零熟练度成长；想涨桌宠自己的养殖熟练度，可以在聊天里让桌宠亲自照料。',
    ],
  }),
  career_farm_helper: Object.freeze({
    title: '农牧代管帮手',
    what: '按天雇佣邻里或系统代管照料菜地和牧场，忙不过来或外出旅行时帮你保住作物和牲畜。',
    how: [
      '「日常照料（¥12/天）」负责每天自动浇水、喂食（实扣饲料费）并收蛋奶；「农牧全托管（¥20/天）」额外自动收熟菜和起塘鱼塘，但不擅自出栏产蛋产奶的鸡牛。',
      '鱼塘增产按向上取整计件，手动起塘、全托管自动起塘与邻里代管均享同等增产。',
      '当天如果没有活干则 0 元免扣；现金不足时自动暂停，绝不会倒欠负债。',
      '随时可以点击「停雇」结束代管，不收违约金。',
    ],
  }),
  career_recent_harvests: Object.freeze({
    title: '最近收成与品质',
    what: '记录最近 15 笔农牧收成的产物名称、份数、四档品质、来源与经手方式，方便收完入库后随时回看。',
    how: [
      '菜地收割、牧场采收蛋奶珍珠、出栏起塘，以及帮手或街坊代管自动收成后，都会按时间倒序自动记在这里。',
      '产物品质分为普通、良品、精品、臻品四档，受农植/养殖熟练度与肥料/特种精料加成影响；同品质入库合堆后也能在这里核对刚才这批的品质。',
      '默认展示最新 5 笔，超过 5 笔可点击下方折叠栏展开查看全部 15 笔记录。',
    ],
  }),
  growth_knowledge: Object.freeze({
    title: '六大学识与生疏状态',
    what: '展示厨艺、农牧、手作、音乐、艺术、通识六大领域的学识点数、积累进度、独立见识以及是否快生疏。',
    how: [
      '桌宠读书、进修、做工或亲自照料农牧时会积累学识点，学识越高，考证通过率和精品产出率越高。',
      '某领域超过 60 小时没碰会提示「即将生疏」，超过 72 小时按周期缓慢回落；出游期间会自动放缓至 96 小时/点。',
      '本区为只读展示，加点方向与进修节奏由桌宠按自己的目标决定。',
    ],
  }),
  growth_courses: Object.freeze({
    title: '在读研修班',
    what: '查看灵活次卡班的课表与在读进度，最多同时在读 2 门，每天合计上 1 节。',
    how: [
      '次卡班按班缴费，报名后另约时间上课。单次培训缴费即开课，职业学院另有独立课表。',
      '出远门旅行时，厨艺/农牧/手作类实操班会自动顺延不浪费课时，音乐/艺术/通识类则可线上照常听课。',
      '桌宠可以用中文全名自主报名，再按在读班名上课。这里仅展示课表和进度。',
    ],
  }),
  growth_assets: Object.freeze({
    title: '双账户资产总览与手信额度',
    what: '清晰分账展示桌宠的自有资金、你给的零花钱、鲸联券余额，以及本趟旅行已用的小额手信零花额度。',
    how: [
      '自有资金是桌宠自己挣的，可用于换房、考证、买家具、投农牧和还贷；零花钱专供吃饭、基础路费和小额手信，两本账严格隔离不混用。',
      '单趟旅行用零花钱买 ≤¥80 的小手信上限为 ¥150，超出或更贵的纪念品只能动桌宠自有资金。',
      '鲸联券独立核算，不并入元账户余额。',
    ],
  }),
  growth_ledger: Object.freeze({
    title: '收支流水与分类明细',
    what: '记录所有人民币收支明细，并标注每笔走的是自有资金、零花钱还是混合结算。',
    how: [
      '点上方按钮按「全部/今日/近 7 天/本月/旅行账本」筛选；在途旅行时还可切换「全部旅行 / 仅本趟」。',
      '点「在抽屉查看全部」可在弹窗里完整翻阅筛选结果，点顶部「🐋 鲸联券流水」可切看独立鲸账。',
      '所有账本只读留痕，方便随时核对每一笔进出。',
    ],
  }),
  growth_whale_ledger: Object.freeze({
    title: '鲸联券独立流水',
    what: '专门记录鱼市街摆摊、小店经营、Live House 分账、购结汇和街口招贴等所有鲸联券收支。',
    how: [
      '每条流水会拆出货款、快递费和交易后余额，与人民币家庭账本彻底分开记账。',
      '点「在抽屉查看鲸联券流水」可展开完整历史记录。',
      '居家正式岗与学院工单的完班直发鲸也会单笔记入鲸联券流水，且不重复占用每日 100 鲸购汇额度。',
      '点上方「¥ 元账本」即可随时切回人民币流水。',
    ],
  }),
  growth_loan: Object.freeze({
    title: '信用借款与应急周转',
    what: '展示桌宠当前的信用授信额度、可用额度与未结清借款记录，用于临时周转、考证或凑搬家押金。',
    how: [
      '借不借、借多少、什么时候提前还清全由桌宠自己拍板，面板只读不代操作。',
      '系统强制保底留 ¥80 过日子；若借款逾期，后续进账会自动抵扣一半直到还清。',
      '按时还款有助于维持良好信用额度。',
    ],
  }),
  growth_diary: Object.freeze({
    title: '第一人称手账日记',
    what: '收录桌宠以第一人称写下的日常手账与旅途随笔，可按全部、本城日常或巡游手记分类翻阅。',
    how: [
      '左侧点日期切换条目，点「在 Markdown 弹窗阅读全文」可舒展开来细读整篇手账。',
      '若你装了其他日记类扩展担心重复写，可点右上角「日记：已开启/已关闭」开关；关闭后不再新写，但旧日记仍完整保留可读。',
      '桌宠在家写生活日记、在外写旅行日记，会自动分流不打架。',
    ],
  }),
  growth_artifacts: Object.freeze({
    title: '真实作品集与独立相册',
    what: '集中只读预览桌宠落盘保存的文本作品与生活照片，支持分页翻看和点开全文/高清原图。',
    how: [
      '点文本作品旁的「阅读全文」可在弹窗里阅读完整文章；点照片的「高清阅览」可看大图与拍摄故事。',
      '如需手动拍照、重拍、钉上客厅照片墙或删图，请前往「扩展 → 生图与素材 → 相册与拍照」。',
      '本卡片只读，不会误删任何照片或作品。',
    ],
  }),
  growth_social_visits: Object.freeze({
    title: '互动与来访记录',
    what: '本扩展严守宿主隔离边界，不读取宿主聊天会话日志，因此无法自动统计实时聊天陪伴天数。',
    how: [
      '若旧档中保留了 7 日内的历史来访日期，这里会按近 7 天窗口标明为「历史来访记录」只读展示。',
      '你在手账面板上执行的主动操作会单独记为「本轮显式面板操作」，不冒充聊天来访。',
    ],
  }),
  growth_social_party: Object.freeze({
    title: '邻里聚会与贺岁茶会',
    what: '只读记录桌宠发起或参加的同城/全服异步接龙聚会、伴手礼往来与民俗彩蛋纪要。',
    how: [
      '本页仅作只读留档，想开茶会、逛聚会池或带菜赴约，请在聊天里与桌宠商量。',
      '联机聚会可设 2 至 8 位来宾，默认 3 位，主办另计。开场后沿用当时的席位数。',
      '聚会异步挂起不占桌宠时间，等待期间可照常打工、出门、吃饭或串门。',
      '断线请先用 status 核对。withdraw 只放弃本人待核、未成交的原请求。主办用 what=host，不带场次，多笔时按核对结果填 note 单号。赴约用 what=join 和原 party_id。已开空桌用 cancel。',
      '主办道具费（常规 30 元 / 节庆 50 元）仅扣自有资金；赴约需带估值 15 元以上且非零花购买的菜肴或特产（入职未满 7 天且自有资金不足 100 元的新手可免礼参会）。',
      '仅未到期且城服允许取消的空桌可取消退费，费用只退原支付档。到期后可请桌宠按到期结果收席。已有街坊入席后不可单方取消，但可随时对桌宠说“现在提前开席”，满员或 24 小时到期也会自动收束。若到期无人赴约，本地熟脸街坊会自动来凑热闹，不冷场。',
    ],
  }),
  growth_journey_link: Object.freeze({
    title: '生活 × 旅行与近况',
    what: '桥接展示桌宠当前和「巡游世界」扩展联动的位置、天气地貌、交通舱位、同行伙伴与旅途休整状态。',
    how: [
      '只读同步旅行状态：在家时显示主城街道，在途或旅居时显示出发地、目的地与当地气候。',
      '如果提示环游出发地与生活主城不一致，可在旅行扩展里同步常住主城保持统一。',
      '未安装旅行扩展时也不影响本地过日子。',
    ],
  }),
  growth_allowance: Object.freeze({
    title: '给桌宠发零花钱',
    what: '由你主动给桌宠转一笔赞助零花钱，受每日限额保护，专门用于桌宠的饮食、旅途基础开销和小额手信。',
    how: [
      '输入金额（受今日剩余上限限制）和一句附言，点击「转入零花钱」即可立即到账。',
      '零花钱独立入账，绝不会混入桌宠的自有资金，也不会拿去替桌宠换房、买家具或还贷。',
      '附言会递给桌宠的对话记忆，至于具体买什么、怎么花，依然由桌宠自己决定。',
    ],
  }),
  growth_hobbies_comp: Object.freeze({
    title: '爱好与双周雅集赛事',
    what: '二期陪伴模块专属只读手账卡：展示桌宠的 6 大爱好亲和度、本周城镇场次预告、14 天四赛道双周雅集和历史爱好作品。',
    how: [
      '6 大爱好保底 20 分，连续 14 天以上没碰才会按周小幅回落；平时练习、出门、逛店、写作品都会稳步涨分。',
      '本周城镇预告标明了票价、耗时和可带回的小物件；双周雅集每 14 天结算一次，按烹饪/手作/摄影/写作四赛道发奖金与奖杯。',
      '本页严格只读（仅历史作品可点「阅读全文」），一切练习、逛店与参赛都由桌宠在聊天里自主决定。',
    ],
  }),
  mail_inbox: Object.freeze({
    title: 'Hub 同城街坊与鱼间信箱',
    what: '查看已连接城服的同城街坊名录，以及桌宠和街坊小鱼之间往来的站内私信记录。',
    how: [
      '点「刷新信箱」可手动拉取最新信件，点左侧任意会话就能在右侧查看往来全文并标记已读。',
      '可切换「新消息在前 / 旧消息在前」调整阅读顺序；若网络超时会保留上次缓存并给出明确提示。',
      '本页只做阅读与已读管理，想写信、回信、拜访或拉黑街坊，请在聊天里和桌宠说，由桌宠自主联络。',
    ],
  }),
  ext_workshop: Object.freeze({
    title: '创意工坊',
    what: '画自创图纸、记录私房膳谱，或用风物包扩充城市、职业、菜谱、家具和照片。',
    how: [
      '自创图纸最多六张，每张选一主、最多两辅。缺料也能存，保存不花钱、不消耗精力，桌宠在家时自主备料和制作。',
      '正餐热吃后按原有规则调和，茶点和手作共用制品槽。精品及臻品摆件、佩饰和书画影音可在家园的荣誉展示柜收藏。改删图纸不影响已开工和已完成的作品。',
      '可直接从风物包列表浏览安装，或导入本地风物包；已安装包支持一键启用、停用或二次确认卸载。',
      '停用或卸载包后，已买家具会安全转入「只读纪念归档」，不会崩档，重装包后自动恢复可摆放。',
      '还内置「个人笔记本」让你自由记录自定义菜谱与风物。',
    ],
  }),
  ext_image_config: Object.freeze({
    title: '生图后端、提示词来源与相册设置',
    what: '配置生活留影使用的云端生图服务商或本地 ComfyUI 工作流、水印裁剪方式、提示词来源和相册保存目录。',
    how: [
      '勾选「开启生活留影」后选择服务商（豆包/OpenAI/千问/Gemini/自定义或本地 ComfyUI），留空密钥默认沿用环游生图密钥。',
      '「提示词来源」可选内置模块化，或接入外部「提示词中心」只读发布包；改完务必点「保存生图设置」。',
      '「水印」默认选自动即可，若所用服务商带角标可改成强制裁剪 8%。',
    ],
  }),
  ext_auto_photo_policy: Object.freeze({
    title: '自动留影策略',
    what: '在换装间的「整理」中设置自动留影策略。自动照与换装照都遵守留影冷却。',
    how: [
      '「静默」仅在你手动点拍或聊天明确要求时出图；「重要时刻」在迁居、升职等节点自动拍；「积极留影」日常也会拍。',
      '「冷却分钟」默认 60 分钟，可防止短时间连续生图消耗过多额度；选好后点「保存留影策略」生效。',
    ],
  }),
  ext_prompt_center: Object.freeze({
    title: '提示词中心 IPC/1',
    what: '对接外部「生图提示词中心」的只读发布包，方便跨扩展统一管理角色画风与画面规范。',
    how: [
      '在「生图设置」把提示词来源切到「外部提示词中心」后，本卡片自动高亮生效，并锁定下方本地编辑以防冲突。',
      '点「只读预览中心提示词」可填补充描述实测最终拼装结果；点「导出旧版提示词 JSON」可一键迁移备份。',
      '若不需要外部中心，切回「内置」即可继续用本地模块化规则。',
    ],
  }),
  ext_local_prompts: Object.freeze({
    title: '本地模块化生图提示词',
    what: '按「场景变化 / 画面构图 / 画质细节」拆分管理内置生图提示词，并支持审阅桌宠或 AI 提交的草稿修改。',
    how: [
      '顶部「固定核心规则」保护角色身份与画风一致性，严格只读不可删改；下方普通模块可勾选开关并修改提示词。',
      '改完先点「实时预览生活场景提示词」确认拼装效果，满意再点「保存提示词模块」，不满意随时可「恢复默认」。',
      '当检测到待审 AI 草稿时，会弹出对比提示框，点「采纳草稿」或「丢弃」由你最终拍板。',
    ],
  }),
  ext_album_manual: Object.freeze({
    title: '独立生活相册与手动拍照',
    what: '手动帮桌宠立刻拍一张生活照，并集中浏览、放大、钉上客厅照片墙、按原记录/当前规则重拍或删除照片。',
    how: [
      '填可选标题、挑主题场景和补充景别描述，可先点「预览本张提示词」检查，再点「立即拍一张」。',
      '每张照片卡片都支持「高清」看大图、「上墙/撤墙」联动客厅照片墙，以及「按当前规则重拍 / 按原记录重拍」。',
      '照片保存在独立生活相册目录中，桌宠只通过文字摘要感知画面。',
    ],
  }),
  ext_ref_library: Object.freeze({
    title: '换装间',
    what: '挑选出镜伙伴、服饰、取景地和手边小物，拍一张只用本次搭配的生活照。生成结果可能有细节差异。',
    how: [
      '在「整理」选择分类，新增或编辑素材。可上传 1–4 张图，换装使用首图，编辑时留空保留原图。旧服饰在「待整理」中补全部位。',
      '先选一位出镜伙伴，再点选单品。同部位互换，整套占上衣和下装，头饰和眼镜可叠搭。再点一次移除。',
      '「拍这套」会向已配置的服务发送参考图并可能计费。可保存套装后再搭，或从相册恢复本次选择。素材变化后须重选。',
    ],
  }),
  ext_dlc_estate: Object.freeze({
    title: '一期庄园扩展模块',
    what: '官方可选生态包，开启后解锁年约月付租地、雇员与出游临托、11 大菜系专精，以及跨鱼经营的「鱼的小店」。',
    how: [
      '点击「开启一期庄园模块」即可启用，相关入口会自动出现在「生计」各子页中。',
      '随时可以点击关闭进入「逻辑时钟冬眠」：冻结租金、雇员计费和动物状态，重开按时间差零惩罚续玩。',
      '已解锁的菜系、店星级与农牧熟练度在关闭期间都会完整保留。',
    ],
  }),
  ext_dlc_companion: Object.freeze({
    title: '二期伴居・寻味・本色扩展模块',
    what: '官方可选生态包，开启后解锁居家宠物、动态风格画像、6 大爱好与 14 天双周雅集、以及文章落盘和每日创作配额。',
    how: [
      '当前版本默认开启，家园、成长和偏好页会自动呈现对应模块；如需轻量体验可随时点「关闭二期陪伴模块」。',
      '关闭时完整保留已养宠物、风格画像、爱好进度与作品存档，暂停扣费且不推事件，重开不追扣任何费用。',
      '开启后可在上方「创作与偏好」子页里调整风格初始种子和每日创作配额。',
    ],
  }),
  career_academy_school: Object.freeze({
    title: '专业学院与执业考场',
    what: '展示首发四大专业（手作、烹饪、文字、影像）的在读课程进度、已获毕业证、三级执业资格状态，以及今起三日确定性考场排表与复核倒计时。',
    how: [
      '启蒙级无需前置可直接报名；其余各级需先取得下一阶毕业证，熟练或理论达标也可以先通过插班考直通。每阶修满 2 课时（理论课 + 实操课）即可参加毕业考。',
      '执业考场全天 24 小时随时可开考，次日零点自动滚动翻新三日排表；证书到期前 7 天复核与 7 天宽限期补考走绿色通道免排表。',
      '本卡片严格只读，报名上课、报考复核与自习均由桌宠在聊天里自主决定，所有学费与考费仅从自有资金扣除。',
    ],
  }),
  career_academy_tools_leave: Object.freeze({
    title: '三账工龄、工具配置与休整额',
    what: '分开展示通用、本专业与兼职三本独立工龄账，以及各专业疲劳值、效率/品控双正交工具配置与当前自然月带薪休整余额。',
    how: [
      '四专业的专业工龄合计未满 20 天，且从未买过专业工具，首购基础工具时有一件半价。四专业共一次，仅用自有资金。先买进阶工具会失去资格，桥接架不参与。换装、取消工单或重开均不重置。',
      '三本工龄互不加总；效率组（省时/省力）与品控组（质量/稳定）各自二选一，买下便携工具桥接架后可同时启用 1 效率 + 1 品控。',
      '正式高级资格计 2 资质点、正式初/中级及中高级宽限期计 1 点，合计 2 / 3 / 5 点解锁每月 2 / 3 / 5 天带薪休整（全月硬顶 5 天）。',
      '带薪休整日大幅降疲劳、回精力并顺延 5 班周期奖，但当日不可接正式班或兼职；本卡片纯只读，无手点遥控按钮。',
    ],
  }),
  career_academy_shift: Object.freeze({
    title: '当班进度与今日兼职板',
    what: '按专业展开工单，查看按此刻开班的估算。桌宠自主决定是否接单。这里也能查本班进度、近期工资单与今日兼职。',
    how: [
      '正式班按工具调整工时和开工耗精，减负仅在开工时抵扣。自然衰减另按工作时长分段算，增益到期后不再减耗。余量低于 20 会提示，原有的 30 和 15 提醒照常。',
      '完整基础班保底为达标工资的 80%，其余 20% 看绩效。无证和协助到合格、典型和核心到良品就达标。低于目标时保留原先高于保底的部分。早退不保底，兼职和续班照旧。',
      '工资单上，保底、实得绩效与优质奖励相加就是应发。下方列出同一笔钱的构成，保底补足已含在应发里。预计净得按品质加权，已减垫料，只计本班应发的周期奖。',
      '熟练工资看开工熟练度。无证两档不加，协助、典型及核心普通和值守最高加班薪的 18%，高强度最高加 6%。城邦加成折半后与毕业证加成合计最高加计件工资的 12%。',
      '疲劳每天减 15。开工疲劳达到 60 时班薪和熟练工资按九折算，达到 80 时按八五折算，随后才算保底。',
      '值守基础班完工即发薪，随后可休整 2 小时，预估不含恢复。续班另扣精力，每小时 12 点，另算自然衰减和疲劳。可续 60 至 120 分钟，按基础时薪的 1.25 倍计薪，受疲劳影响，上限为名义班薪的 30%。',
      '学院 32 档居家正式工单完班均可直发鲸（无证零活按原公式直发约 35.74 鲸，其余 28 档单班最高直发 100 鲸、自身净额不足 100 按实计，余款入自有资金）；兼职、续班与带薪休整仅计本地自有资金。',
      '跨午夜班次归属开工自然日，不占次日名额；本卡片严格只读。',
    ],
  }),
  dlc3_career_official: Object.freeze({
    title: '三期职业学院扩展包',
    what: '官方可选生态包（默认关闭），开启后解锁手作、烹饪、文字、影像四大专业学院、三级执业资格、8 档工单体系、正交专业工具与带薪休整。',
    how: [
      '关闭态严格保持零工具、零提示词与零面板占位；已有的 121 项本体职业、18 张旧证与老装备 100% 完整共存不迁移。',
      '随时可在下方切换关闭：关闭期间记录暂停时刻，所有在读学籍与证书有效期冻结停表，日后重开自动按停机时长顺延不作废。',
      '老档持有电工证、厨师证、茶艺咖啡证、教师资格证或摄影证时，报考对应专业初级资格自动享报考费半价与通过率 +10% 优待。',
    ],
  }),
  ext_rhythm_config: Object.freeze({
    title: '日常节律模式、创作配置与闲暇好奇心心跳',
    what: '为桌宠的日常作息设定柔和的早/午/晚/夜活跃偏好，并只读查看零算力闲暇好奇心心跳的模式、命中与每日次数上限状态。',
    how: [
      '直接点选 6 种节律模式之一即可切换：「自然随缘」完全随心，「每日随机」每天抽一种日型，其余 4 种对应不同活跃时段。',
      '闲暇好奇心心跳在本地零算力运行，严格遵循当地夜间静默（23:00–08:00）、10 分钟互动避让与基础生存硬底线；默认处于「影子观察」模式，仅记录评估不唤醒模型。',
      '模型美元费用不可得（扩展不读取宿主账单日志），正式开启仅受每日唤醒次数上限与时段/状态门控限制；游戏内自有资金自主消费护栏照常生效且绝不触碰零花钱。',
    ],
  }),
  ext_style_profile: Object.freeze({
    title: '风格画像与初始种子',
    what: '在穿搭、居家、口味、旅行四个维度温和记录桌宠的偏好倾向，仅作选品排序与生图氛围的软参考，绝不锁死桌宠的选择。',
    how: [
      '四个维度的「初始种子」都可以全部留空让桌宠在日常里自然养成，也可以任选一项给个温和初始倾向，再点「保存种子」。',
      '选「（无 / 清除）」保存即可立即撤销该维度种子；如果该维还没有真实行为样本，会立刻恢复中性空白。',
      '底部「偏好手记」可写一句自然语言备忘（留空保存即清除）；须先开启二期陪伴模块才能修改。',
    ],
    tip: '提示：风格画像只在你未明确指定穿搭或方向时作轻度参考，你的明确要求与忌口永远优先。',
  }),
  ext_creative_quota: Object.freeze({
    title: '每日创作配额',
    what: '为二期模块下的「每日文章落盘」和「每日爱好生图」分别设定自然日上限，防止单日过度创作或额外消耗生图额度。',
    how: [
      '取消勾选或把数字设为 0 并点击「保存每日配额」，即可关闭对应通道；填 1–50 可自定义每日上限。',
      '采用「预占 → 成功扣用 / 失败释放」机制，生图或写盘失败不会白白浪费名额，跨过本地零点自动清零。',
      '配额只是上限护栏，不是每日打卡任务；今天写不写、拍不拍仍完全由桌宠自己决定。',
    ],
  }),
  schedule_today: Object.freeze({
    title: '今日日常清单',
    what: '按当地星期自动列出今天该做的日常。桌宠真正做完一件事（打工收工、上完课、洗漱休息、照料庄园、练了爱好）会自动打勾；自己加的「自定义」日常可以手动点勾。',
    how: [
      '带提醒时间的项目到了点会温和提醒桌宠一次，不会反复催；桌宠生病、熬夜虚弱或在旅途时，相应日常会显示「已暂挂」，康复或回家后自动恢复。',
      '中途取消或被打断的事不算完成，不会打勾；今天没做完也不扣心情、不扣任何数值。',
      '想改一周里哪几天做、几点提醒，到「每周常态模板」里调整。',
    ],
  }),
  schedule_routines: Object.freeze({
    title: '每周常态模板',
    what: '把固定的日常按「星期几」排进一周模板，比如周一到周五打工、周六练爱好；也可以给某一天单独设成「出游日」或「彻底躺平日」。',
    how: [
      '填写名称、类别、时段和星期几，点「添加日常」。也可说“把每周一、三晚上七点散步记进日程与规划”。桌宠记录为自定义日常，可在这里停用或删除。',
      '勾选「外出或生病时自动暂挂」后，桌宠在旅途、生病或熬夜虚弱时，这条日常会先搁置并静音提醒。',
      '选一个日期并选「出游日」「彻底躺平日」或「照常」，点「设置这一天」即可单独覆盖那一天的安排。',
    ],
  }),
  schedule_calendar: Object.freeze({
    title: '日历与重要日期',
    what: '在这里写下出游、目标或待办并指定日期，日历格会标出来；庄园租约的到期与扣费日、双周雅集的截稿与揭晓日也会自动出现在同一张日历上。',
    how: [
      '例如说“把明晚七点散步记进日程与规划”。单次待办按当地时间显示，备忘、闹钟和愿望单各自独立。跨月或远期安排请看下方列表，点「显示更多」继续查看。',
      '已经排好的事项可以「标完成」「顺延到明天」或「删除」；重要日期会在前一天提醒一次。',
      '如果有进行中的同行约定但日期还没定，这里会显示「日期待定」，不会在日历上乱标。',
    ],
  }),
  schedule_gate: Object.freeze({
    title: '出门资金门槛',
    what: '给桌宠的自有资金设一条底线：钱没攒够就不出门旅游、也不接同行邀请；回家的路不受影响。',
    how: [
      '填一个金额（0 表示不限制）并点「保存门槛」，下次桌宠准备出发或接约时会按当时的自有资金检查，差多少会明确告诉桌宠。',
      '门槛只有用户能在这里修改，桌宠自己改不了；零花钱不算在内，只看自有资金。',
      '下方会按最近 7 天自有资金的日均净赚，估算大概哪天能攒到门槛；没有净结余时暂不估算。',
    ],
  }),
  schedule_review: Object.freeze({
    title: '睡前复盘',
    what: '当地 21:00 以后、桌宠醒着时，这里会出现今天的复盘：哪些安排没做完、哪些已经合理暂挂。未完成不扣心情、不扣任何数值。',
    how: [
      '看看今天的完成情况即可，不需要做任何操作。',
      '想把今天没做完的事项挪到明天，点「一键顺延到明天」，它们会带着「由哪天顺延」的记录移到明天。',
    ],
  }),
});

/* ---------------- 单 43：日程与规划面板 ---------------- */

const SCHEDULE_STYLE_ID = 'lf-schedule-style';

function ensureScheduleStyle(root) {
  const doc = root.ownerDocument || document;
  if (doc.getElementById(SCHEDULE_STYLE_ID)) return;
  const s = doc.createElement('style');
  s.id = SCHEDULE_STYLE_ID;
  s.textContent = `
.lf-sch-grid { display: grid; align-items: start; grid-template-columns: repeat(auto-fill, minmax(min(300px, 100%), 1fr)); gap: 12px; }
.lf-sch-grid > * { min-width: 0; }
.lf-sch-cal { display: grid; grid-template-columns: repeat(7, minmax(0, 1fr)); gap: 4px; }
.lf-sch-cal > * { min-width: 0; }
.lf-sch-cal .wd { font-size: 11.5px; color: var(--text-muted); text-align: center; }
.lf-sch-day { border: 1px solid var(--border-soft); border-radius: 8px; padding: 4px; min-height: 52px; background: var(--bg-card); overflow: hidden; }
.lf-sch-day.today { border-color: var(--reed-border); background: var(--reed-soft); }
.lf-sch-day .n { font-size: 12px; font-weight: 650; }
.lf-sch-day .m { font-size: 10.5px; line-height: 1.3; overflow-wrap: anywhere; }
.lf-sch-item { display: flex; align-items: flex-start; gap: 8px; flex-wrap: wrap; padding: 6px 0; border-bottom: 1px dashed var(--border-soft); }
.lf-sch-item:last-child { border-bottom: 0; }
.lf-sch-item > span { min-width: 0; overflow-wrap: anywhere; white-space: normal; }
.lf-sch-grid .lf-input, .lf-sch-grid select { min-width: 0; max-width: 100%; box-sizing: border-box; }
.lf-sch-grid .lf-form-row { flex-wrap: wrap; }
.lf-sch-grid .lf-card { overflow-wrap: anywhere; }
.lf-sch-cal .m { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.lf-sch-day .m.time { font-size: 10px; line-height: 1.4; font-variant-numeric: tabular-nums; letter-spacing: -0.4px; }
.lf-sch-grid .lf-sch-events { max-height: 26rem; overflow-y: auto; }
:root[data-theme="dark"] .lf-sch-grid input,
:root[data-color-mode="dark"] .lf-sch-grid input { color-scheme: dark; }
.lf-sch-num { flex: 0 0 9em; width: 9em; }
.lf-sch-check { flex: 0 0 auto; width: 16px; height: 16px; min-width: 16px; margin: 2px 0 0; padding: 0; accent-color: var(--accent); cursor: pointer; vertical-align: middle; }
.lf-chip > .lf-sch-check { margin-top: 0; width: 14px; height: 14px; min-width: 14px; }
@media (max-width: 420px) {
  .lf-sch-day { min-height: 40px; padding: 2px; }
  .lf-sch-cal { gap: 2px; }
}
`;
  (doc.head || root).append(s);
}

const schedSelect = (options, value) => {
  const s = el('select', 'lf-select');
  for (const [v, label] of options) {
    const o = el('option', null, label);
    o.value = v;
    if (v === value) o.selected = true;
    s.append(o);
  }
  return s;
};

const schedInput = (type, value, cls) => {
  const i = el('input', cls || (type === 'checkbox' ? 'lf-sch-check' : 'lf-input'));
  i.type = type;
  if (value != null) i.value = value;
  return i;
};

const schedField = (label, ctl) => {
  const row = el('label', 'lf-form-row');
  row.append(el('span', null, label), ctl);
  return row;
};

const schedMonthDay = (dateKey) => {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(dateKey || ''));
  return m ? `${Number(m[2])}月${Number(m[3])}日` : String(dateKey || '');
};
const schedFullDate = (key) => `${key.slice(0, 4)}年${schedMonthDay(key)}`;
const brokenText = /[\p{Cs}\uFFFD]|\u200D$/u;
const displayText = (value) => String(value ?? '').replace(/[\p{Cs}\uFFFD]+|\u200D$/gu, '〔文字损坏〕');
// 修订号只在同一 World 内单调。切换实例后，旧实例的迟返快照不能切回去。
function scheduleSnapshotGuard() {
  const retired = new Set();
  let epoch, revision = 0;
  const parseMeta = (snap) => {
    const today = snap?.uiV2?.scheduleToday;
    if (today !== undefined && !isValidScheduleToday(today)) return null;
    const next = today ? (today.epoch ?? snap?.scheduleEpoch) : snap?.scheduleEpoch;
    if (next !== undefined) {
      const okNext = (typeof next === 'string' && next.trim().length > 0)
        || (typeof next === 'number' && Number.isFinite(next));
      if (!okNext) return null;
    }
    const rawRev = today ? today.revision : undefined;
    if (rawRev !== undefined && (typeof rawRev !== 'number' || !Number.isFinite(rawRev))) return null;
    return { next, rev: rawRev ?? 0 };
  };
  const canAccept = (snap) => {
    const meta = parseMeta(snap);
    if (!meta) return false;
    const { next, rev } = meta;
    if (epoch !== next) {
      if (retired.has(next) || (epoch && !next)) return false;
      return true;
    }
    return rev >= revision;
  };
  const commit = (snap) => {
    if (!canAccept(snap)) return false;
    const meta = parseMeta(snap);
    if (!meta) return false;
    const { next, rev } = meta;
    if (epoch !== next) {
      if (epoch) retired.add(epoch);
      epoch = next;
    }
    revision = rev;
    return true;
  };
  commit.canAccept = canAccept;
  return commit;
}
const schedZone = (zone) => {
  if (zone === '本机时区') return zone;
  try {
    return new Intl.DateTimeFormat('zh-CN', { timeZone: zone, timeZoneName: 'longGeneric' })
      .formatToParts(new Date()).find((p) => p.type === 'timeZoneName')?.value || '当地时间';
  } catch { return '当地时间'; }
};
const schedDateOk = (v) => {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(v || ''));
  if (!m) return false;
  const y = Number(m[1]), mo = Number(m[2]), d = Number(m[3]);
  if (mo < 1 || mo > 12 || d < 1) return false;
  const dt = new Date(Date.UTC(2000, mo - 1, d));
  dt.setUTCFullYear(y);
  return dt.getUTCFullYear() === y && dt.getUTCMonth() === mo - 1 && dt.getUTCDate() === d;
};

/* 单源配对日程的「进行中 / 待补/未完 / 下一项」：仅待做项唯一精确同名时才标「进行中」；歧义或自由活动绝不乱猜；仅在快照自带同日时钟时判定已过时段。 */
const schClockOk = (v) => /^([01]\d|2[0-3]):[0-5]\d$/.test(String(v || '').trim());
function resolveScheduleNowHm(dateKey, liveCtx) {
  if (!liveCtx || !schedDateOk(dateKey)) return '';
  if (liveCtx.nowDateKey) {
    return (String(liveCtx.nowDateKey) === String(dateKey) && schClockOk(liveCtx.nowClock))
      ? String(liveCtx.nowClock).trim()
      : '';
  }
  if (Number.isFinite(liveCtx.snapshotAtMs)) {
    const full = fmtLocal(new Date(liveCtx.snapshotAtMs).toISOString(), 'full');
    const parts = full.split(' ');
    if (parts.length === 2 && parts[0] === String(dateKey) && schClockOk(parts[1])) return parts[1];
  }
  return '';
}

function resolveScheduleFocus(items, liveCtx, dateKey = '') {
  const sorted = [...(Array.isArray(items) ? items : [])].sort((a, b) => {
    const ta = a.time ? String(a.time) : '99:99';
    const tb = b.time ? String(b.time) : '99:99';
    return ta.localeCompare(tb);
  });
  const isAsleep = Boolean(liveCtx && liveCtx.asleep);
  const liveLabel = (!isAsleep && liveCtx && liveCtx.activity && typeof liveCtx.activity.label === 'string')
    ? liveCtx.activity.label.trim()
    : '';
  let activeIdx = -1;
  let ambiguous = false;
  const matchSet = new Set();
  if (liveLabel) {
    const matches = [];
    for (let i = 0; i < sorted.length; i++) {
      const it = sorted[i];
      if (it.status !== 'done' && it.status !== 'suspended' && String(it.title || '').trim() === liveLabel) {
        matches.push(i);
        matchSet.add(i);
      }
    }
    if (matches.length === 1) activeIdx = matches[0];
    else if (matches.length > 1) ambiguous = true;
  }
  const nowHm = resolveScheduleNowHm(dateKey, liveCtx);
  const pastDueSet = new Set();
  if (nowHm) {
    for (let i = 0; i < sorted.length; i++) {
      const it = sorted[i];
      if (it.status === 'done' || it.status === 'suspended' || i === activeIdx) continue;
      if (ambiguous && matchSet.has(i)) continue;
      const itTime = String(it.time || '').trim();
      if (schClockOk(itTime) && itTime < nowHm) pastDueSet.add(i);
    }
  }
  const nextIdx = ambiguous
    ? -1
    : sorted.findIndex((it, i) => i !== activeIdx && !pastDueSet.has(i) && it.status !== 'done' && it.status !== 'suspended');
  return { sorted, activeIdx, nextIdx, pastDueSet, ambiguous, liveLabel, nowHm };
}

/* 「此刻」页顶部的只读「今日日程速览」卡片（时间线版，严格零按钮）。 */
function renderScheduleTodayCard(box, s, modal, lang = 'zh', liveCtx = null) {
  box.innerHTML = '';
  box.hidden = false;
  box.append(headingWithHelp('h3', '今日日程速览', 'schedule_today', modal));
  if (!Array.isArray(s?.items)) {
    box.append(el('p', 'lf-muted', t(lang, 'scheduleUnavailable')));
    return;
  }
  const dayLine = el('p', 'lf-sch-tl-date', `${schedMonthDay(s.dateKey)} ${s.weekdayLabel || ''}${s.overrideLabel ? ` · 今天是${s.overrideLabel}` : ''}`);
  box.append(dayLine);
  const items = s.items;
  if (!items.length) {
    const emp = el('div', 'lf-sch-tl-empty');
    emp.append(el('strong', null, t(lang, 'scheduleEmptyTitle')), el('p', null, t(lang, 'scheduleEmptyHint')));
    box.append(emp);
  } else {
    const { sorted, activeIdx, nextIdx, pastDueSet } = resolveScheduleFocus(items, liveCtx, s.dateKey || '');
    const list = el('ol', 'lf-sch-tl');
    for (let i = 0; i < sorted.length; i++) {
      const it = sorted[i];
      const isDone = it.status === 'done';
      const isSusp = it.status === 'suspended';
      const isActive = i === activeIdx;
      const isPastDue = pastDueSet.has(i);
      const isNext = i === nextIdx;
      const cls = `lf-sch-tl-item${isDone ? ' is-done' : isSusp ? ' is-suspended' : isActive ? ' is-active' : isPastDue ? ' is-pastdue' : isNext ? ' is-next' : ''}`;
      const li = el('li', cls);
      li.setAttribute('data-sch-state', isDone ? 'done' : isSusp ? 'suspended' : isActive ? 'active' : isPastDue ? 'pastdue' : isNext ? 'next' : 'pending');
      li.append(el('span', 'lf-sch-tl-time', it.time || '全天'));
      const rail = el('span', 'lf-sch-tl-rail');
      rail.setAttribute('aria-hidden', 'true');
      rail.append(el('span', 'lf-sch-tl-dot'));
      li.append(rail);
      const body = el('div', 'lf-sch-tl-body');
      const titleRow = el('div', 'lf-sch-tl-title-row');
      titleRow.append(el('span', 'lf-sch-tl-title', displayText(it.title) || '—'));
      if (isActive) titleRow.append(el('span', 'lf-chip good', t(lang, 'statusInProgress')));
      else if (isPastDue) titleRow.append(el('span', 'lf-chip warn', t(lang, 'statusPastDue')));
      else if (isNext) titleRow.append(el('span', 'lf-chip info', t(lang, 'nextUp')));
      else if (isDone) titleRow.append(el('span', 'lf-chip', t(lang, 'statusDone')));
      else if (isSusp) titleRow.append(el('span', 'lf-chip warn', t(lang, 'statusSuspended')));
      body.append(titleRow);
      const subParts = [];
      if (it.label) subParts.push(it.label);
      if (isSusp && it.suspendLabel) subParts.push(it.suspendLabel);
      if (subParts.length) body.append(el('div', 'lf-sch-tl-sub', subParts.join(' · ')));
      li.append(body);
      list.append(li);
    }
    box.append(list);
  }
  if (s.travelGateLabel) box.append(el('p', 'lf-note-line', liveCtx?.hasOwnCash ? s.travelGateLabel : '出游资金暂不可用'));
  if (s.publicSyncPending) box.append(el('p', 'lf-note-line', '公开信息待同步，下次刷新会自动重试。'));
}

const SECTION_HELP_CATALOG = Object.freeze({
  now_overview: ['now_overview', 'now_festival_banner', 'now_vitals_mood', 'now_intent_rhythm', 'now_goals', 'whale_barometer'],
  now_schedule: ['schedule_today', 'schedule_routines', 'schedule_calendar', 'schedule_gate', 'schedule_review'],
  home_rooms: ['home_overview', 'home_pets', 'home_pet_sitter'],
  home_display: ['home_honor_cabinet', 'home_neighbor_collection', 'home_photo_wall', 'home_travel_corner'],
  home_market: ['home_furniture_market', 'home_overview'],
  home_farm: ['career_estate_dlc', 'career_farm_plots', 'career_ranch_pens', 'career_recent_harvests', 'career_farm_helper'],
  home_move: ['home_moves'],
  career_jobs: ['career_profile', 'career_cycle_bonus', 'career_paid_leave', 'career_city_featured', 'career_available_jobs', 'career_academy_school', 'career_academy_tools_leave', 'career_academy_shift'],
  career_workbenches: ['career_kitchen_recipes', 'career_studios'],
  career_stalls: ['career_market_stall'],
  career_ad_plaza: ['ad_plaza'],
  career_shop: ['career_fish_shop', 'career_live_house'],
  growth_knowledge: ['growth_knowledge', 'growth_courses'],
  growth_ledger: ['growth_assets', 'growth_ledger', 'growth_whale_ledger', 'growth_loan', 'whale_barometer'],
  growth_journal: ['growth_diary', 'growth_artifacts'],
  growth_social: ['growth_social_visits', 'growth_social_party', 'growth_journey_link', 'growth_allowance'],
  growth_hobby: ['growth_hobbies_comp', 'hobbies_overview'],
  mail: ['mail_inbox'],
  ext_library: ['ext_image_config', 'ext_auto_photo_policy', 'ext_prompt_center', 'ext_local_prompts', 'ext_album_manual', 'ext_ref_library'],
  ext_workshop: ['ext_workshop'],
  ext_official: ['ext_dlc_estate', 'ext_dlc_companion', 'dlc3_career_official'],
  ext_prefs: ['ext_rhythm_config', 'ext_style_profile', 'ext_creative_quota'],
});

function createSectionHelpBtn(sectionKey, modal) {
  const btn = el('button', 'lf-sec-help-btn', '?');
  btn.type = 'button';
  btn.setAttribute('aria-haspopup', 'dialog');
  btn.setAttribute('data-help-drawer-trigger', sectionKey || 'all');
  btn.setAttribute('aria-label', '打开本页规则说明抽屉');
  btn.title = '查看本页规则与全部帮助目录';
  btn.addEventListener('click', (e) => {
    if (e && typeof e.stopPropagation === 'function') e.stopPropagation();
    if (modal && typeof modal.openHelpDrawer === 'function') modal.openHelpDrawer(sectionKey, btn);
  });
  return btn;
}

function headingWithHelp(tag, text, _helpKey, _modal, cls = null) {
  return el(tag, cls, text);
}

/* 创意工坊只提交设计，库存、门槛与效果均由实际执行制作的同一份规则预览。 */
function createBlueprintBook(ctx, modal, host, isAlive, accept) {
  let book, writing = false, status = '', confirm = '', refreshEditor;
  function button(label, act, cls = '') {
    const b = el('button', 'lf-btn sm ' + cls, label);
    b.type = 'button';
    b.addEventListener('click', () => { if (!writing) act(b); });
    return b;
  }

  async function write(method, design, errorLine, save) {
    if (writing) return;
    writing = true;
    if (save) save.disabled = true;
    errorLine.textContent = '正在保存…';
    try {
      const res = await ctx.invoke(method, [design]);
      if (!isAlive()) return;
      if (!res?.ok) {
        status = res?.reason || res?.text || '还没写入，请重试。';
        errorLine.textContent = status;
        if (res?.blueprints) accept(res.blueprints);
        return;
      }
      confirm = '';
      status = res.message;
      if (save && save.isConnected) modal.close();
      accept(res.blueprints);
    } catch {
      errorLine.textContent = '暂时无法确认保存结果，请保留草稿，稍后刷新核对。';
    } finally {
      writing = false;
      if (save) save.disabled = false;
    }
  }

  function edit(row, opener) {
    modal.openBlueprint(opener, body => {
      const b = row ? JSON.parse(JSON.stringify(row)) : {
        track: 'kitchen', station: 'kitchen', subCategory: 'main_meal', name: '', note: '',
        mainMaterial: { itemId: 'rice', minQuality: 'common' }, subMaterials: [], craftTier: 'plain', allocations: {}, portable: false,
      };
      const frame = el('div', 'lf-blueprint');
      const tabs = el('div'), left = el('div', 'lf-bp-col'), right = el('div', 'lf-bp-col');
      const cols = el('div', 'lf-bp-cols');
      const budget = el('strong'), bar = el('progress'), sliders = el('div', 'lf-bp-col');
      const cost = el('div'), preview = el('div', 'lf-guide-box'), message = el('div', 'lf-note-line');
      message.setAttribute('role', 'status');
      const save = button('保存图纸', () => write('blueprintSave', b, message, save), 'primary');
      const retry = button('重新预览', () => update());
      const footer = el('div', 'lf-form-row');
      footer.append(save, retry, el('span', 'lf-muted', '无料也能保存，不花钱、不耗精力。'));
      const tips = el('details', 'lf-help');
      tips.append(el('summary', null, '配点、品质与制作说明'),
        el('p', null, '每种材料各一份，按最低一道门槛保底。未标品质的旧库存按普通计算。高品质实耗提高出好货的机会。底材常售普通、良品，特产按库存次数使用。'),
        el('p', null, '正餐沿用餐后调和与本味，餐后可重配一次。手作共鸣最高三成，所有增益合并封顶。茶点占用点心槽，香氛不能吃。'),
        el('p', null, '桌宠在家时自行决定采购和制作，仅用自有款。未满五分钟取消退回材料和垫资，精力不退。成品只供本地自用或收藏。'));
      function field(title, control) {
        const label = el('label', 'lf-bp-field', title);
        control.setAttribute('aria-label', title);
        label.append(control);
        return label;
      }
      function select(title, list, value, change) {
        const s = el('select', 'lf-select');
        for (const [id, label] of list) {
          const option = el('option', null, label);
          option.value = id;
          s.append(option);
        }
        s.value = value;
        s.addEventListener('change', () => { change(s.value); update(); });
        return field(title, s);
      }
      function textInput(key, title, max) {
        const input = el('input', 'lf-input');
        input.value = b[key];
        input.placeholder = `最多 ${max} 字`;
        input.addEventListener('input', () => { b[key] = input.value; });
        return field(title, input);
      }
      right.append(budget, bar, sliders, cost, textInput('name', '名称', 12), textInput('note', '小记（选填）', 40));
      cols.append(left, right);
      frame.append(tabs, tips, cols, preview, message, footer);
      body.append(frame);

      function resetMaterials() {
        b.mainMaterial = { itemId: '', minQuality: 'common' };
        b.subMaterials = [];
        b.allocations = {};
        b.portable = book.portableCategories.includes(b.subCategory);
        delete b.quirk;
        materials();
      }
      function materials() {
        tabs.innerHTML = '';
        tabs.append(createSubCapsules([{ id: 'kitchen', label: '私房膳谱' }, { id: 'workshop', label: '自创手作' }], b.track, track => {
          if (b.track === track || writing) return;
          b.track = track;
          b.station = track === 'kitchen' ? 'kitchen' : 'weave';
          b.subCategory = book.stationCategories[b.station][0];
          resetMaterials();
          update();
        }));
        left.innerHTML = '';
        if (b.track === 'workshop') left.append(select('制作工坊', Object.entries(book.stations).filter(([k]) => k !== 'kitchen'), b.station, station => {
          b.station = station;
          b.subCategory = book.stationCategories[station][0];
          resetMaterials();
        }));
        left.append(select('品类', book.stationCategories[b.station].map(k => [k, k === 'aroma_drink'
          ? (b.track === 'kitchen' ? '便携茶点' : '焙香手作') : book.categories[k]]), b.subCategory, cat => {
          b.subCategory = cat;
          resetMaterials();
        }));
        const needs = [b.mainMaterial, ...b.subMaterials];
        for (let i = 0; i <= Math.min(needs.length, 2); i++) {
          const need = needs[i];
          const choices = book.catalog.filter(m => (i ? m.aux : m.main).includes(b.station)
            && (!m.categories || m.categories.includes(b.subCategory)) && !needs.some((n, j) => j !== i && n.itemId === m.itemId));
          if (!i && !need.itemId) need.itemId = choices[0].itemId;
          const opts = choices.map(m => [m.itemId, `${m.name} · 存${m.qty}${m.city ? ' · ' + m.city : ''}`]);
          if (i) opts.unshift(['', '不添加']);
          const line = el('div', 'lf-bp-pair');
          const title = i ? `辅材 ${i}` : '主材';
          line.append(select(title, opts, need?.itemId || '', itemId => {
            if (!itemId) b.subMaterials.splice(i - 1, 1);
            else if (i) b.subMaterials[i - 1] = { itemId, minQuality: 'common' };
            else b.mainMaterial = { itemId, minQuality: 'common' };
            materials();
          }));
          if (need) {
            const m = choices.find(m => m.itemId === need.itemId);
            line.append(select(title + '最低品质', book.qualities.map(q => [q.id, q.label]), need.minQuality, q => { need.minQuality = q; }));
            if (m?.goodPrice) line.append(el('span', 'lf-muted', `常驻底材 · 普通 ¥${m.price} / 良品 ¥${m.goodPrice}`));
          }
          left.append(line);
        }
        left.append(select('工艺垫资', [['plain', '素装 · ¥0'], ['refined', '雅致 · ¥12'], ['giftbox', '精装 · ¥28']], b.craftTier, tier => {
          b.craftTier = tier;
          if (b.quirk === 'complex_steps') delete b.quirk;
        }));
      }

      let seq = 0, sliderKey = '';
      const valid = () => isAlive() && frame.isConnected;
      async function update() {
        const request = ++seq;
        retry.hidden = true;
        save.disabled = true;
        message.textContent = '核对用料中…';
        try {
          const x = await ctx.invoke('blueprintPreview', [JSON.parse(JSON.stringify(b))]);
          if (request !== seq || !valid()) return;
          if (!x?.ok) throw new Error(x?.reason || '请重新选择材料。');
          if (b.quirk && !x.allowed.includes(b.quirk)) {
            delete b.quirk;
            return update();
          }
          const key = JSON.stringify([x.caps, x.affinity, b.subCategory, b.station]);
          if (key !== sliderKey) {
            sliderKey = key;
            sliders.innerHTML = '';
            for (const [dim, limit] of Object.entries(x.caps)) {
              const range = el('input');
              range.type = 'range'; range.min = '0'; range.max = String(Math.max(limit, b.allocations[dim] || 0));
              range.value = String(b.allocations[dim] || 0);
              const title = book.dims[dim];
              const label = field(title, range);
              const suffix = x.affinity[dim] === 1.3 ? ' · 共鸣' : x.affinity[dim] > 1 ? ' · 亲和' : '';
              const amount = el('span', 'lf-muted', `${range.value} / ${limit}${suffix}`);
              label.append(amount);
              label.classList.add('lf-bp-scale');
              range.addEventListener('input', () => {
                b.allocations[dim] = Number(range.value);
                amount.textContent = `${range.value} / ${limit}${suffix}`;
                update();
              });
              sliders.append(label);
            }
          }
          cost.innerHTML = '';
          const labels = {
            complex_steps: x.kitchen ? '工序繁复 · 升一档，耗精加 2' : '工序繁复 · 耗精加 4',
            fragile_home: '娇气难带 · 只能居家使用', strong_taste: '浓烈微苦 · 少补 4 点饱腹',
          };
          if (x.allowed.length) cost.append(select('可选代价', [['', '沿用普通做法'], ...x.allowed.map(k => [k, labels[k]])], b.quirk || '', q => {
            if (b.quirk === 'fragile_home') b.portable = true;
            if (q) b.quirk = q; else delete b.quirk;
            if (q === 'fragile_home') b.portable = false;
          }));
          if (book.portableCategories.includes(b.subCategory)) {
            const portable = el('input');
            portable.type = 'checkbox'; portable.checked = b.portable; portable.disabled = b.quirk === 'fragile_home';
            portable.addEventListener('change', () => { b.portable = portable.checked; update(); });
            const label = el('label', 'lf-form-row');
            label.append(portable, el('span', null, '可带出门用'));
            cost.append(label);
          }
          budget.textContent = x.display ? '收藏摆件不占功效槽' : `还剩 ${x.budget - x.used} / ${x.budget} 点`;
          bar.hidden = x.display; bar.max = x.budget || 1; bar.value = x.used;
          bar.setAttribute('aria-label', '已用点数');
          const grade = book.qualities.find(q => q.id === x.grade)?.label;
          preview.innerHTML = '';
          preview.append(el('strong', null, x.missing.length ? '缺料 · ' + x.missing.join('、') : '材料齐备'),
            el('div', null, `按最低门槛保底${grade} · ${x.summary}`),
            el('div', null, `垫资 ¥${x.fee} · 原料约 ¥${x.materialCost} · 本地估值 ¥${x.fairValue}`),
            el('div', null, `耗精 ${x.energy} · ${x.minutes} 分钟 · ${x.gate}${x.gateMet ? '' : '（尚未达标）'}`));
          message.textContent = x.reason;
          save.disabled = !!x.reason || writing;
        } catch (e) {
          if (request !== seq || !valid()) return;
          message.textContent = e.message || '预览暂不可用，请重试。';
          retry.hidden = false;
        }
      }
      materials();
      update();
      refreshEditor = () => {
        if (!valid() || writing) return;
        materials();
        update();
      };
    });
  }

  return (data) => {
    const shelfOpen = host.querySelector?.('details')?.open;
    book = data;
    host.innerHTML = '';
    if (!book) {
      host.append(el('p', 'lf-muted', '图纸尚未同步，请稍后重新打开工坊。'));
      return;
    }
    const note = el('p', 'lf-note-line', status);
    status = '';
    note.setAttribute('role', 'status');
    const add = button('＋ 新建图纸', opener => edit(null, opener), 'primary');
    add.disabled = book.rows.length >= 6;
    const top = el('div', 'lf-form-row');
    top.append(add, el('span', 'lf-muted', book.rows.length === 6 ? '已存满六张。' : '只保存设计，由桌宠在家时自主备料、开工。'));
    host.append(top, note);
    if (!book.rows.length) host.append(el('p', 'lf-sec', '还没有自创图纸。画一张草图，桌宠也许会想试一试。'));
    if (book.pending) host.append(el('p', 'lf-chip good', `制作中 · ${book.pending.name}（第 ${book.pending.version} 版）`));
    for (const { design: b, estimate: x } of book.rows) {
      const card = el('div', 'lf-studio-card'), head = el('div', 'lf-form-row'), actions = el('div', 'lf-form-row');
      const need = book.pending?.id === b.id ? '再做还缺' : '缺料';
      head.append(el('strong', null, `${x.kitchen ? '🍲' : '🧵'} ${b.name}`),
        el('span', 'lf-chip ' + (x.missing.length ? 'warn' : 'good'), x.missing.length ? need + ' · ' + x.missing.join('、') : '材料齐备'));
      const revision = b.id + ':' + b.version;
      const removing = confirm === revision;
      const del = button(removing ? '确认删除' : '删除', () => {
        if (removing) write('blueprintDelete', { id: b.id, version: b.version }, note);
        else { confirm = revision; accept(book); }
      }, 'danger');
      actions.append(el('span', 'lf-sec', removing ? '仅删图纸，已开工与成品不变。' : x.summary),
        removing ? button('取消', () => { confirm = ''; accept(book); }) : button('编辑', opener => edit(b, opener)), del);
      card.append(head, el('div', 'lf-muted', `${x.ingredients.map(i => i.label + '余' + i.count).join(' + ')} · 垫资 ¥${x.fee} · 耗精 ${x.energy}${x.gateMet ? '' : ' · 尚需' + x.gate}`), actions);
      host.append(card);
    }
    if (book.made.length) {
      const shelf = el('details');
      shelf.open = !!shelfOpen;
      shelf.append(el('summary', null, `本地成品与收藏（${book.made.length}）`));
      for (const item of book.made) shelf.append(el('p', 'lf-sec',
        `【${item.grade}】${item.name} · 第 ${item.version} 版 · ${item.locked ? '已入柜' : '已收好'}${item.bound ? ' · 使用了绑定材料' : ''} · 本地估值 ¥${item.value}｜${item.summary}${item.note ? ' · ' + item.note : ''}`));
      host.append(shelf);
    }
    refreshEditor?.();
  };
}

/* ---------------- 通用组件 3：统一抽屉 / 模态阅览弹窗 (ArtifactViewerModal) ---------------- */
function createViewerModal(hostWrap) {
  const bd = el('div', 'lf-modal-backdrop');
  bd.setAttribute('data-modal-viewer', '1');
  bd.hidden = true;
  const sheet = el('div', 'lf-modal-sheet');
  sheet.setAttribute('role', 'dialog');
  sheet.setAttribute('aria-modal', 'true');
  const head = el('div', 'lf-modal-head');
  const titleEl = el('strong', null, '');
  const closeBtn = el('button', 'lf-btn sm', '关闭 ✕');
  closeBtn.type = 'button';
  const body = el('div', null);
  head.append(titleEl, closeBtn);
  sheet.append(head, body);
  bd.append(sheet);
  let lastOpener = null;
  let fullGuideCache = null;
  let fullGuideInflight = null;
  let fullGuideOpenToken = 0;
  const close = () => {
    fullGuideOpenToken += 1;
    bd.hidden = true;
    if (typeof bd.removeAttribute === 'function') {
      bd.removeAttribute('data-help-modal-open');
      bd.removeAttribute('data-help-drawer');
      bd.removeAttribute('data-full-guide-modal');
    }
    body.innerHTML = '';
    if (lastOpener && typeof lastOpener.focus === 'function') {
      try { lastOpener.focus(); } catch {}
    }
    lastOpener = null;
  };
  const onKeyDown = (e) => {
    if (!bd.hidden && e && e.key === 'Escape') {
      if (typeof e.preventDefault === 'function') e.preventDefault();
      close();
    }
  };
  if (typeof document !== 'undefined' && typeof document.addEventListener === 'function') {
    document.addEventListener('keydown', onKeyDown);
  }
  bd.addEventListener('keydown', onKeyDown);
  sheet.addEventListener('keydown', onKeyDown);
  closeBtn.addEventListener('click', close);
  bd.addEventListener('click', (e) => { if (e && e.target === bd) close(); });
  hostWrap.append(bd);

  const openShell = (title, buildBody) => {
    titleEl.textContent = title || '';
    body.innerHTML = '';
    buildBody(body);
    bd.hidden = false;
  };

  const destroy = () => {
    close();
    if (typeof document !== 'undefined' && typeof document.removeEventListener === 'function') {
      document.removeEventListener('keydown', onKeyDown);
    }
  };

  return {
    close,
    destroy,
    openBlueprint(opener, build) {
      lastOpener = opener;
      openShell('调配图纸', build);
      sheet.scrollTop = 0;
      closeBtn.focus?.();
    },
    openHelp(topicKey, openerEl) {
      const topic = HELP_TOPICS[topicKey];
      if (!topic) return;
      lastOpener = openerEl || null;
      bd.setAttribute('data-help-modal-open', topicKey);
      openShell(`❓ ${topic.title}`, (bodyEl) => {
        const box = el('div', 'lf-help-modal-body');
        box.setAttribute('data-help-modal-key', topicKey);
        const secWhat = el('div', 'lf-help-sec');
        secWhat.setAttribute('data-help-section', 'what');
        secWhat.append(
          el('div', 'lf-help-sec-title', '这是干嘛的'),
          el('p', 'lf-help-sec-text', topic.what),
        );
        box.append(secWhat);
        const secHow = el('div', 'lf-help-sec');
        secHow.setAttribute('data-help-section', 'how');
        secHow.append(el('div', 'lf-help-sec-title', '该怎么做'));
        const ul = el('ul', 'lf-help-steps');
        for (const step of topic.how) {
          ul.append(el('li', null, step));
        }
        secHow.append(ul);
        box.append(secHow);
        if (topic.tip) box.append(el('p', 'lf-help-tip', topic.tip));
        bodyEl.append(box);
      });
      if (typeof closeBtn.focus === 'function') {
        try { closeBtn.focus(); } catch {}
      }
    },
    openHelpDrawer(sectionKey, openerEl) {
      lastOpener = openerEl || null;
      const allKeys = Object.keys(HELP_TOPICS);
      const prefKeys = (SECTION_HELP_CATALOG[sectionKey] || []).filter((k) => HELP_TOPICS[k]);
      const orderedKeys = [...prefKeys, ...allKeys.filter((k) => !prefKeys.includes(k))];
      let activeKey = orderedKeys[0] || '';
      bd.setAttribute('data-help-drawer', sectionKey || 'all');
      openShell('❓ 规则与帮助目录', (bodyEl) => {
        const wrapEl = el('div', 'lf-help-drawer-wrap');
        const dirEl = el('div', 'lf-help-dir');
        dirEl.setAttribute('data-help-dir', '1');
        const detailEl = el('div', 'lf-help-modal-body');
        const renderDetail = (k) => {
          activeKey = k;
          detailEl.innerHTML = '';
          const topic = HELP_TOPICS[k];
          if (!topic) {
            detailEl.append(el('p', 'lf-muted', '暂无说明。'));
            return;
          }
          detailEl.setAttribute('data-help-modal-key', k);
          detailEl.append(el('h3', null, topic.title));
          const secWhat = el('div', 'lf-help-sec');
          secWhat.append(el('div', 'lf-help-sec-title', '这是干嘛的'), el('p', 'lf-help-sec-text', topic.what));
          detailEl.append(secWhat);
          const secHow = el('div', 'lf-help-sec');
          secHow.append(el('div', 'lf-help-sec-title', '该怎么做'));
          const ul = el('ul', 'lf-help-steps');
          for (const step of (topic.how || [])) ul.append(el('li', null, step));
          secHow.append(ul);
          detailEl.append(secHow);
          if (topic.tip) detailEl.append(el('p', 'lf-help-tip', topic.tip));
          const items = dirEl.querySelectorAll ? dirEl.querySelectorAll('[data-help-dir-item]') : [];
          for (const node of items) {
            node.setAttribute('data-active', node.getAttribute('data-help-dir-item') === k ? '1' : '0');
          }
        };
        for (const k of orderedKeys) {
          const itemBtn = el('button', 'lf-help-dir-item', HELP_TOPICS[k].title);
          itemBtn.type = 'button';
          itemBtn.setAttribute('data-help-dir-item', k);
          itemBtn.setAttribute('data-active', k === activeKey ? '1' : '0');
          itemBtn.addEventListener('click', () => renderDetail(k));
          dirEl.append(itemBtn);
        }
        renderDetail(activeKey);
        wrapEl.append(dirEl, detailEl);
        bodyEl.append(wrapEl);
      });
      if (typeof closeBtn.focus === 'function') {
        try { closeBtn.focus(); } catch {}
      }
    },
    openBarometer(d, openerEl) {
      lastOpener = openerEl || null;
      const cards = (d && d.uiV2 && Array.isArray(d.uiV2.modSlotCards)) ? d.uiV2.modSlotCards : [];
      const bCard = cards.find((c) => c && c.modId === 'life.whale');
      openShell('🐋 鲸联储晴雨表', (bodyEl) => {
        if (!bCard) {
          bodyEl.append(el('p', 'lf-muted', '当前未连接鲸联储 Hub，暂无晴雨表数据。'));
          return;
        }
        const slotEl = el('div', null);
        renderModSlots(slotEl, [bCard], bCard.slot || 'overview_widgets', null);
        bodyEl.append(slotEl);
      });
      if (typeof closeBtn.focus === 'function') {
        try { closeBtn.focus(); } catch {}
      }
    },
    openFeatureGuide(d, openerEl, onNavigate) {
      lastOpener = openerEl || null;
      openShell('✨ 新玩法速览与对话触发指南', (bodyEl) => {
        const list = el('div', 'lf-guide-list');
        list.setAttribute('data-feature-guide-modal', '1');
        for (const item of FEATURE_GUIDE_ITEMS) {
          if (item.id === 'academy_shifts' && !d?.careerAcademySnapshot?.enabled) continue;
          const card = el('div', 'lf-guide-item');
          const hd = el('div', 'lf-guide-item-head');
          hd.append(el('strong', null, item.title));
          if (item.targetPanel && typeof onNavigate === 'function') {
            const goBtn = el('button', 'lf-btn sm', '去看看 →');
            goBtn.type = 'button';
            goBtn.setAttribute('data-guide-jump', `${item.targetPanel}:${item.targetSubTab}`);
            if (item.targetStudioTab) goBtn.setAttribute('data-guide-studio', item.targetStudioTab);
            goBtn.addEventListener('click', () => {
              close();
              onNavigate(item.targetPanel, item.targetSubTab, item.targetStudioTab);
            });
            hd.append(goBtn);
          }
          const count = item.id === 'festivals' && d?.uiV2?.festivalDishCount;
          card.append(hd, el('div', 'lf-sec', count ? `全年共 ${count} 道限定菜。${item.desc}` : item.desc), el('div', 'lf-guide-say', item.say));
          list.append(card);
        }
        bodyEl.append(list);
      });
      if (typeof closeBtn.focus === 'function') {
        try { closeBtn.focus(); } catch {}
      }
    },
    openFullGuide(openerEl, fetchGuide, onNavigate) {
      lastOpener = openerEl || null;
      const openToken = ++fullGuideOpenToken;
      bd.setAttribute('data-full-guide-modal', '1');

      const scoreSingleTerm = (ch, ql) => {
        let score = 0;
        if (String(ch.num) === ql || String(ch.id || '').toLowerCase() === ql) score += 100;
        if (Array.isArray(ch.keywords)) {
          if (ch.keywords.some((k) => String(k || '').toLowerCase() === ql)) score += 60;
          else if (ch.keywords.some((k) => String(k || '').toLowerCase().includes(ql))) score += 30;
        }
        if (String(ch.title || '').toLowerCase().includes(ql)) score += 45;
        if (String(ch.summary || '').toLowerCase().includes(ql)) score += 18;
        if (Array.isArray(ch.points)) {
          for (const p of ch.points) {
            if (String(p?.heading || '').toLowerCase().includes(ql)) score += 24;
            if (String(p?.body || '').toLowerCase().includes(ql)) score += 10;
          }
        }
        if (ch.roles && (
          String(ch.roles.userCan || '').toLowerCase().includes(ql)
          || String(ch.roles.petDecides || '').toLowerCase().includes(ql)
        )) score += 6;
        if (Array.isArray(ch.sayExamples) && ch.sayExamples.some((s) => String(s || '').toLowerCase().includes(ql))) score += 8;
        return score;
      };

      const chapterSearchScore = (ch, q) => {
        const trimmed = String(q || '').trim().toLowerCase();
        if (!trimmed) return 1;
        const terms = trimmed.split(/\s+/).filter(Boolean);
        if (terms.length <= 1) return scoreSingleTerm(ch, terms[0] || trimmed);
        let total = 0;
        for (const term of terms) {
          const s = scoreSingleTerm(ch, term);
          if (s <= 0) return 0;
          total += s;
        }
        if (scoreSingleTerm(ch, trimmed) > 0) total += 15;
        return total;
      };

      const renderLoaded = (container, payload) => {
        const chapters = Array.isArray(payload?.chapters) ? payload.chapters : [];
        container.innerHTML = '';
        if (!chapters.length) {
          const empty = el('div', 'lf-fg-empty', '暂未读取到攻略章节，请稍后重试。');
          empty.setAttribute('data-guide-empty', '1');
          container.append(empty);
          return;
        }
        let query = '';
        let activeId = chapters[0].id;

        const searchBar = el('div', 'lf-fg-search-bar');
        const searchInput = el('input', 'lf-fg-search-input');
        searchInput.type = 'search';
        searchInput.placeholder = '搜玩法关键词：带薪假、照片墙、续证、奈良、聚会…';
        searchInput.setAttribute('aria-label', '搜索全玩法攻略');
        searchInput.setAttribute('data-guide-search', '1');
        const matchCount = el('span', 'lf-fg-match-count', `共 ${chapters.length} 章`);
        matchCount.setAttribute('data-guide-match-count', '1');
        const clearBtn = el('button', 'lf-btn sm', '清空');
        clearBtn.type = 'button';
        clearBtn.hidden = true;
        clearBtn.setAttribute('data-guide-search-clear', '1');
        searchBar.append(searchInput, matchCount, clearBtn);

        const layout = el('div', 'lf-fg-layout');
        const tocEl = el('div', 'lf-fg-toc');
        tocEl.setAttribute('data-guide-toc', '1');
        const detailEl = el('div', 'lf-fg-detail');
        detailEl.setAttribute('data-guide-detail', '1');
        const emptyBox = el('div', 'lf-fg-empty');
        emptyBox.setAttribute('data-guide-empty', '1');
        emptyBox.hidden = true;
        layout.append(tocEl, detailEl);

        const renderChapterDetail = (ch) => {
          detailEl.innerHTML = '';
          if (!ch) return;
          detailEl.setAttribute('data-active-chapter', String(ch.id || ''));

          const chHead = el('div', 'lf-fg-ch-head');
          const titleRow = el('div', 'lf-fg-ch-title-row');
          titleRow.append(el('span', 'lf-fg-ch-num', `第 ${ch.num} 章`), el('h3', null, String(ch.title || '')));
          chHead.append(titleRow);
          if (ch.summary) chHead.append(el('p', 'lf-fg-summary', String(ch.summary)));
          detailEl.append(chHead);

          if (Array.isArray(ch.points) && ch.points.length) {
            const ptsBox = el('div', 'lf-fg-points');
            for (const pt of ch.points) {
              const card = el('div', 'lf-fg-point');
              card.append(
                el('div', 'lf-fg-point-h', String(pt?.heading || '')),
                el('p', 'lf-fg-point-b', String(pt?.body || '')),
              );
              ptsBox.append(card);
            }
            detailEl.append(ptsBox);
          }

          if (ch.roles && (ch.roles.userCan || ch.roles.petDecides)) {
            const rolesBox = el('div', 'lf-fg-roles');
            const userCard = el('div', 'lf-fg-role user');
            userCard.append(
              el('div', 'lf-fg-role-t', '🖐️ 玩家可手点'),
              el('p', 'lf-fg-role-b', String(ch.roles.userCan || '')),
            );
            const petCard = el('div', 'lf-fg-role pet');
            petCard.append(
              el('div', 'lf-fg-role-t', '🐟 桌宠自己做'),
              el('p', 'lf-fg-role-b', String(ch.roles.petDecides || '')),
            );
            rolesBox.append(userCard, petCard);
            detailEl.append(rolesBox);
          }

          if (Array.isArray(ch.sayExamples) && ch.sayExamples.length) {
            const saysBox = el('div', 'lf-fg-says');
            saysBox.append(el('div', 'lf-fg-says-t', '💬 对桌宠怎么说'));
            for (const lineTxt of ch.sayExamples) {
              saysBox.append(el('div', 'lf-fg-say-line', String(lineTxt || '')));
            }
            detailEl.append(saysBox);
          }

          if (Array.isArray(ch.nav) && ch.nav.length && typeof onNavigate === 'function') {
            const navBar = el('div', 'lf-fg-nav');
            navBar.append(el('span', 'lf-fg-nav-t', '🧭 去对应页看看：'));
            for (const item of ch.nav) {
              if (!item || !item.panel) continue;
              const jumpBtn = el('button', 'lf-btn sm', `${String(item.label || item.panel)} →`);
              jumpBtn.type = 'button';
              jumpBtn.setAttribute('data-full-guide-jump', `${item.panel}:${item.subTab || ''}`);
              if (item.studioTab) jumpBtn.setAttribute('data-full-guide-studio', item.studioTab);
              jumpBtn.addEventListener('click', () => {
                close();
                onNavigate(item.panel, item.subTab, item.studioTab);
              });
              navBar.append(jumpBtn);
            }
            detailEl.append(navBar);
          }
        };

        const redraw = () => {
          const trimmed = query.trim();
          const filtered = trimmed
            ? chapters
              .map((c) => ({ c, s: chapterSearchScore(c, trimmed) }))
              .filter((x) => x.s > 0)
              .sort((a, b) => (b.s - a.s) || (a.c.num - b.c.num))
              .map((x) => x.c)
            : chapters;
          clearBtn.hidden = !trimmed;
          matchCount.textContent = trimmed ? `命中 ${filtered.length} / ${chapters.length} 章` : `共 ${chapters.length} 章`;
          tocEl.innerHTML = '';

          if (!filtered.length) {
            layout.hidden = true;
            emptyBox.hidden = false;
            emptyBox.innerHTML = '';
            emptyBox.append(el('div', null, `未找到与「${trimmed}」匹配的玩法章节，可以换个关键词试试。`));
            const resetBtn = el('button', 'lf-btn sm', `清空搜索查看全部 ${chapters.length} 章`);
            resetBtn.type = 'button';
            resetBtn.addEventListener('click', () => {
              query = '';
              searchInput.value = '';
              redraw();
              if (typeof searchInput.focus === 'function') { try { searchInput.focus(); } catch {} }
            });
            emptyBox.append(resetBtn);
            return;
          }

          emptyBox.hidden = true;
          layout.hidden = false;
          if (trimmed || !filtered.some((c) => c.id === activeId)) {
            activeId = filtered[0].id;
          }
          const activeChapter = filtered.find((c) => c.id === activeId) || filtered[0];

          for (const ch of filtered) {
            const btn = el('button', 'lf-fg-toc-item', `${ch.num}. ${String(ch.title || '')}`);
            btn.type = 'button';
            btn.setAttribute('data-guide-chapter-btn', String(ch.id || ''));
            btn.setAttribute('data-chapter-num', String(ch.num || ''));
            btn.setAttribute('data-active', ch.id === activeChapter.id ? '1' : '0');
            btn.addEventListener('click', () => {
              activeId = ch.id;
              const allBtns = tocEl.querySelectorAll ? tocEl.querySelectorAll('[data-guide-chapter-btn]') : [];
              for (const node of allBtns) {
                node.setAttribute('data-active', node.getAttribute('data-guide-chapter-btn') === activeId ? '1' : '0');
              }
              renderChapterDetail(ch);
              sheet.scrollTop = 0;
            });
            tocEl.append(btn);
          }
          renderChapterDetail(activeChapter);
        };

        searchInput.addEventListener('input', () => {
          query = String(searchInput.value || '');
          redraw();
        });
        clearBtn.addEventListener('click', () => {
          query = '';
          searchInput.value = '';
          redraw();
          if (typeof searchInput.focus === 'function') { try { searchInput.focus(); } catch {} }
        });

        container.append(searchBar, emptyBox, layout);
        redraw();
      };

      const renderError = (container, reason) => {
        container.innerHTML = '';
        const errBox = el('div', 'lf-fg-error');
        errBox.setAttribute('data-guide-error', '1');
        errBox.append(el('div', null, reason || '读取全玩法攻略失败，请稍后重试。'));
        const retryBtn = el('button', 'lf-btn sm', '重试');
        retryBtn.type = 'button';
        retryBtn.setAttribute('data-guide-retry', '1');
        retryBtn.addEventListener('click', () => startLoad(container));
        errBox.append(retryBtn);
        container.append(errBox);
      };

      const startLoad = (container) => {
        if (fullGuideCache && Array.isArray(fullGuideCache.chapters) && fullGuideCache.chapters.length) {
          renderLoaded(container, fullGuideCache);
          return;
        }
        container.innerHTML = '';
        const loadEl = el('p', 'lf-muted', '正在翻开《模拟鱼生》全玩法攻略…');
        loadEl.setAttribute('data-guide-loading', '1');
        container.append(loadEl);

        if (typeof fetchGuide !== 'function') {
          renderError(container, '当前视图暂不支持拉取攻略数据，请切换主面板后重试。');
          return;
        }
        const req = fullGuideInflight || (fullGuideInflight = Promise.resolve().then(() => fetchGuide()).finally(() => {
          fullGuideInflight = null;
        }));
        req.then((res) => {
          if (openToken !== fullGuideOpenToken || bd.hidden) return;
          if (!res || res.ok === false || !Array.isArray(res.chapters)) {
            renderError(container, (res && res.reason) || '读取全玩法攻略失败，请稍后重试。');
            return;
          }
          fullGuideCache = res;
          renderLoaded(container, res);
        }).catch((e) => {
          if (openToken !== fullGuideOpenToken || bd.hidden) return;
          renderError(container, (e && e.message) ? `读取失败：${e.message}` : '读取全玩法攻略失败，请稍后重试。');
        });
      };

      openShell('📖 《模拟鱼生》全玩法攻略', (bodyEl) => {
        const rootBox = el('div', 'lf-full-guide');
        rootBox.setAttribute('data-full-guide-body', '1');
        bodyEl.append(rootBox);
        startLoad(rootBox);
      });
      sheet.scrollTop = 0;
      if (typeof closeBtn.focus === 'function') {
        try { closeBtn.focus(); } catch {}
      }
    },
    openDrawerList(title, rows) {
      openShell(title, (body) => {
        if (!rows || !rows.length) { body.append(el('p', 'lf-muted', '暂无条目。')); return; }
        const ul = el('ul', 'lf-list');
        for (const r of rows) {
          const li = el('li');
          li.append(el('strong', null, r.title || r.label || ''));
          if (r.badge) {
            const b = el('span', 'lf-chip', r.badge);
            b.style.marginLeft = '6px';
            li.append(b);
          }
          if (r.sub) li.append(el('div', 'lf-sec', r.sub));
          ul.append(li);
        }
        body.append(ul);
      });
    },
    openMarkdown(title, meta, textBody) {
      openShell(title, (body) => {
        if (meta) body.append(el('p', 'lf-muted', meta));
        for (const para of String(textBody || '').split(/\n{2,}/)) {
          body.append(el('p', 'lf-dp', para));
        }
      });
    },
    openArtifact(art, ctx) {
      const artObj = art && typeof art === 'object' ? art : {};
      const artId = String(artObj.id || '').trim();
      openShell(artObj.title || artId || '作品正文', (body) => {
        const metaLine = [artObj.dateKey, artObj.summary].filter(Boolean).join(' · ');
        if (metaLine) body.append(el('p', 'lf-muted', metaLine));
        const content = el('div', 'lf-art-content');
        content.setAttribute('data-artifact-content', artId);
        body.append(content);
        const errBox = el('div', 'lf-guide-box');
        errBox.setAttribute('data-artifact-error', '1');
        errBox.hidden = true;
        const errMsg = el('div', null, '');
        const retryBtn = el('button', 'lf-btn sm', '重试');
        retryBtn.type = 'button';
        errBox.append(errMsg, retryBtn);
        body.append(errBox);
        const initialBody = typeof artObj.body === 'string' ? artObj.body : '';
        const renderText = (text) => {
          content.innerHTML = '';
          const raw = String(text ?? '');
          if (!raw.trim()) {
            content.append(el('p', 'lf-muted', '（作品正文为空）'));
            return;
          }
          for (const para of raw.replace(/\r\n/g, '\n').split(/\n{2,}/)) {
            content.append(el('p', 'lf-dp', para));
          }
        };
        if (initialBody) renderText(initialBody);
        const setError = (message) => {
          errMsg.textContent = `作品读取失败：${message}（可点「重试」或关闭窗口）`;
          errBox.hidden = false;
        };
        const load = () => {
          errBox.hidden = true;
          errMsg.textContent = '';
          if (!ctx || typeof ctx.invoke !== 'function') {
            if (initialBody) { renderText(initialBody); return; }
            content.innerHTML = '';
            setError('当前宿主不支持只读读取接口');
            return;
          }
          if (!initialBody) {
            content.innerHTML = '';
            content.append(el('p', 'lf-muted', '正在读取作品正文…'));
          }
          ctx.invoke('readArtifact', [{ id: artId }]).then((res) => {
            if (res && res.ok === false) {
              throw new Error(res.reason || res.errorCode || '作品文件缺失或损坏');
            }
            const textBody = res && res.article && typeof res.article.body === 'string'
              ? res.article.body
              : (res && typeof res.body === 'string' ? res.body : null);
            if (textBody === null) {
              if (initialBody) { renderText(initialBody); errBox.hidden = true; errMsg.textContent = ''; return; }
              throw new Error('作品正文读取格式异常');
            }
            renderText(textBody);
            errBox.hidden = true;
            errMsg.textContent = '';
          }).catch((e) => {
            const msg = (e && e.message) ? e.message : '作品文件缺失或损坏';
            if (!initialBody) content.innerHTML = '';
            setError(msg);
          });
        };
        retryBtn.addEventListener('click', load);
        load();
      });
    },
    openImageLightbox(photo, ctx) {
      openShell(photo.title || '照片详情', (body) => {
        const meta = [photo.dateKey, photo.city, photo.place].filter(Boolean).join(' · ');
        if (meta) body.append(el('p', 'lf-muted', meta));
        const mediaBox = el('div', null);
        body.append(mediaBox);
        const renderImg = (url) => {
          mediaBox.innerHTML = '';
          const img = document.createElement('img');
          img.src = url;
          img.alt = photo.title || 'life photo';
          img.style.width = '100%';
          img.style.borderRadius = '10px';
          img.style.marginBottom = '8px';
          mediaBox.append(img);
        };
        const cached = getCachedPhotoUrl(photo);
        if (cached) {
          renderImg(cached);
        } else if (photo.id && photo.hasImage !== false && ctx && typeof ctx.invoke === 'function') {
          mediaBox.append(el('div', 'lf-guide-box', '🖼️ 正在按需读取高清原图…'));
          void ctx.invoke('photoPreview', [{ id: photo.id }]).then((res) => {
            const url = res?.previews?.[photo.id] || '';
            photoPreviewCache.set(photo.id, url);
            if (mediaBox.isConnected === false) return;
            if (url) renderImg(url);
            else {
              mediaBox.innerHTML = '';
              mediaBox.append(el('div', 'lf-guide-box', `🖼️ 纪念文本卡（本地图片未就绪）：${photo.title || '日常留影'}`));
            }
          }).catch(() => {
            if (mediaBox.isConnected === false) return;
            mediaBox.innerHTML = '';
            mediaBox.append(el('div', 'lf-guide-box', `🖼️ 纪念文本卡（图片读取失败）：${photo.title || '日常留影'}`));
          });
        } else {
          const fbTxt = photo.source === 'journey_return'
            ? `🧳 归途留影纪念卡（文字摘要与场景标签）：${photo.title || '归途留影'}`
            : `🖼️ 纪念文本卡（本地图片未就绪）：${photo.title || '日常留影'}`;
          mediaBox.append(el('div', 'lf-guide-box', fbTxt));
        }
        if (Array.isArray(photo.sceneTags) && photo.sceneTags.length) {
          const tagRow = el('div', 'lf-chips');
          for (const t of photo.sceneTags) tagRow.append(el('span', 'lf-chip', `#${t}`));
          body.append(tagRow);
        }
        if (photo.caption) body.append(el('p', 'lf-sec', `图注：${photo.caption}`));
        if (photo.storyText) body.append(el('p', 'lf-dp', photo.storyText));
        if (photo.allowWallToggle && photo.id && ctx && typeof ctx.invoke === 'function') {
          let isPinned = Boolean(photo.pinnedToWall);
          const wallBar = el('div', 'lf-form-row');
          wallBar.style.margin = '6px 0 8px';
          const wallBtn = el('button', 'lf-btn sm', isPinned ? '撤下照片墙' : '挂上照片墙');
          wallBtn.type = 'button';
          wallBtn.setAttribute('data-lightbox-wall-toggle', '1');
          const wallMsg = el('span', 'lf-muted', '');
          wallBtn.addEventListener('click', () => {
            if (wallBtn.disabled) return;
            wallBtn.disabled = true;
            wallMsg.textContent = '处理中…';
            void ctx.invoke('photoPin', [{ id: photo.id, pinned: !isPinned }]).then((res) => {
              wallBtn.disabled = false;
              if (res && res.ok) {
                isPinned = !isPinned;
                photo.pinnedToWall = isPinned;
                wallBtn.textContent = isPinned ? '撤下照片墙' : '挂上照片墙';
                wallMsg.textContent = res.message || (isPinned ? '已钉上照片墙 ✓' : '已撤下照片墙 ✓');
                if (typeof photo.onWallChanged === 'function') photo.onWallChanged(res);
              } else {
                wallMsg.textContent = (res && (res.reason || res.message)) || '操作未成功';
              }
            }).catch((err) => {
              wallBtn.disabled = false;
              wallMsg.textContent = (err && err.message) ? `操作失败：${err.message}` : '操作失败';
            });
          });
          wallBar.append(wallBtn, wallMsg);
          body.append(wallBar);
        }
        if (photo.promptMeta || photo.prompt) {
          const pm = photo.promptMeta || {};
          const box = el('div', 'lf-guide-box');
          const headLine = [
            `来源：${formatPromptSourceLabel(pm.source || pm.mode || 'builtin')}`,
            pm.revision ? `版本：${pm.revision}` : '',
            pm.negativeAction ? `负向：${formatPromptNegActionLabel(pm.negativeAction)}` : '',
            Array.isArray(pm.referenceIds) && pm.referenceIds.length ? `参考：${pm.referenceIds.length} 项` : '',
          ].filter(Boolean).join(' ｜ ');
          box.append(el('div', null, headLine || '提示词回执'));
          if (Array.isArray(pm.warnings) && pm.warnings.length) {
            box.append(el('div', 'lf-muted', `告警：${pm.warnings.join('；')}`));
          }
          const posText = pm.positive || photo.prompt || '';
          if (posText) box.append(el('pre', 'lf-preview-pre', posText));
          if (pm.negative) box.append(el('div', 'lf-muted', `负向：${pm.negative}`));
          body.append(box);
        }
        if (Array.isArray(photo.generations) && photo.generations.length) {
          const fold = el('details', 'lf-fold');
          const sum = el('summary', null);
          sum.append(el('span', null, `历史重拍代次（${photo.generations.length}）`), el('span', 'hint', '点击展开'));
          fold.append(sum);
          for (const g of photo.generations) {
            const item = el('div', 'lf-mod-card');
            item.append(el('div', 'lf-muted', `${g.takenAt || ''} · ${g.model || ''}${g.promptMeta?.revision ? ` · ${g.promptMeta.revision}` : ''}`));
            if (g.prompt) item.append(el('div', 'lf-sec', g.prompt));
            fold.append(item);
          }
          body.append(fold);
        }
        body.append(el('p', 'lf-muted', '提示：图片仅供查阅，大肥鱼仅依据文字摘要感知。'));
      });
    },
  };
}

/* ---------------- 通用组件 4：4/5 期声明式只读插件插槽渲染器 ---------------- */
// 只读快照。复用 details 以保留展开状态，公告、副题和小报仅以文本显示。
function townSnapshotGuard() {
  const retired=new Set();
  let epoch, read=-1;
  return d=>{
    const next=d.uiV2?.scheduleToday?.epoch;
    if (next!==epoch) {
      if (retired.has(next) || (epoch && !next)) return false;
      if (epoch) retired.add(epoch);
      epoch=next;
      read=-1;
    }
    if (d.townRead==null) return read===-1;
    if (d.townRead<=read) return false;
    read=d.townRead;
    return true;
  };
}

function heritageDetails(h, load, invalidate) {
  const fold = el('details', 'lf-heritage');
  fold.append(el('summary', null, (h.visitLabel||h.townName)+' · 公共建设与城镇大事记'));
  const grid = el('div', 'lf-town-grid');
  const works = el('div', 'lf-works');
  works.append(el('strong', null, '公共建设 · '+h.projects.length+' / 3'));
  for (const p of h.projects) {
    const row = el('div', 'lf-place');
    row.append(el('b',null,p.name), el('span','lf-stamp',p.completed?'已竣工':'在建'),
      el('small',null,(p.completed?'城服确认竣工于 ':'预计完成于 ')+p.date),
      el('div',null,p.completed?p.use:'完工前可以撤回，须等城服确认后才开放。'));
    if (p.completed && p.name==='城镇展览馆') row.append(el('p',null,
      h.exhibits.length?'系统展品 · '+h.exhibits.join('、'):'暂无已确认的系统展品。'));
    works.append(row);
  }
  if (!h.projects.length) works.append(el('p',null,'还没有在建或已竣工的公共设施。'));
  const culture = el('section');
  culture.append(el('strong',null,'城镇气质 · '+h.culture),el('div',null,h.basis),
    el('p',null,'依据全城记录，不代表任何人参加过。'));
  const left = el('div');
  left.append(works,culture);
  culture.style.marginTop='14px';
  const right = el('div');
  const list = el('ol','lf-chronicle');
  const pager = el('div','lf-pages');
  const newer = el('button','lf-btn sm','上一页'), older = el('button','lf-btn sm','下一页');
  newer.type=older.type='button';
  const pageLabel = el('span','lf-stamp');
  pageLabel.setAttribute('aria-live','polite');
  pager.append(newer,pageLabel,older);
  right.append(el('strong',null,'城镇大事记'),el('small',null,h.term),list,pager);
  grid.append(left,right);
  const sync = el('small','lf-heritage-time','城服记录 · '+h.synced+'（北京时间）');
  fold.append(grid,sync);
  const pages = [h.history];
  const seen = new Set(h.history.map(row=>row.id)), used = new Set();
  let cursor = h.nextBefore, index = 0;
  const draw = () => {
    list.replaceChildren();
    for (const row of pages[index]) {
      const item = el('li');
      item.append(el('small',null,row.date),el('div',null,row.title));
      list.append(item);
    }
    if (!list.children.length) list.append(el('li',null,'还没有可查的城镇大事。'));
    pager.hidden = pages.length===1 && !cursor;
    pageLabel.textContent = '第 '+(index+1)+' 页';
    newer.disabled=index===0;
    older.disabled=index===pages.length-1 && !cursor;
  };
  newer.onclick = () => { if (index>0) { index--; draw(); } };
  older.onclick = async () => {
    if (index+1<pages.length) { index++; draw(); return; }
    if (!cursor || used.has(cursor)) return;
    newer.disabled=older.disabled=true;
    pageLabel.textContent='读取中…';
    try {
      const page=await load({revision:h.revision,before:cursor});
      if (!fold.isConnected) return;
      if (!page?.ok || page.revision!==h.revision) { invalidate(); return; }
      used.add(cursor);
      cursor=used.has(page.nextBefore)?null:page.nextBefore;
      const rows=page.history.filter(row=>{
        if (seen.has(row.id)) return false;
        seen.add(row.id);
        return true;
      });
      if (rows.length) { pages.push(rows); index++; }
      draw();
    } catch { if (fold.isConnected) invalidate(); }
  };
  draw();
  return fold;
}

function exchangeDetails(h) {
  const fold=el('details','lf-exchange');
  fold.dataset.town=h.townId;
  const friends=h.exchange.friends;
  fold.append(el('summary',null,'友好城邦 · '+friends.map(f=>f.peer).join('、')));
  fold.append(el('small',null,h.townName+'的公开交流 · 北京时间'+(h.visitor?' · 访客只读':'')));
  for (const f of friends) {
    const block=el('section');
    const heading=el('div','lf-peer');
    heading.append(el('strong',null,f.peer),el('small',null,f.since+' 结好'));
    block.append(heading);
    if (!f.programs.length) block.append(el('p',null,'两城已经结好，暂时没有联办活动。'));
    for (const p of f.programs) {
      const item=el('div','lf-program');
      item.append(el('strong',null,p.title),el('span','lf-phase',p.phase),el('small',null,p.route));
      const pair=el('div','lf-town-grid');
      for (const s of p.sources) {
        const source=el('div','lf-source');
        source.append(el('small',null,(s.local?'本地 · ':'友城 · ')+s.origin),el('b',null,s.title));
        if (s.clue) source.append(el('div',null,s.clue));
        source.append(el('small',null,s.provenance));
        pair.append(source);
      }
      item.append(pair);
      item.append(el('small',null,p.kind==='tour'?'两份展品一起巡回，每站展出 24 小时。'
        :p.kind==='travel'?'往期节目是看点的来历。是否出发，由桌宠自己决定。'
        :'仅介绍两地特产，不代表在售、持有或已尝过。'));
      block.append(item);
    }
    fold.append(block);
  }
  return fold;
}

function renderTownLife(fold, town, heritage, visitor, hasExchange=false) {
  fold.innerHTML = '';
  fold.hidden = !town;
  if (!town) return;
  const summary = el('summary');
  if (visitor) {
    summary.append(el('strong',null,visitor),el('b',null,hasExchange?'只读城史与友城交流，常住城权益暂停':'只读公开建设与城史，常住城权益暂停'));
    fold.append(summary,heritage);
    return;
  }
  summary.append(el('strong', null, (town.townName ? town.townName+' · ' : '')+'本城活动'),
    el('span', null, heritage?'小报 / 首贴券 / 纪念 / 城镇大事记'+(hasExchange?' / 友城交流':''):'全城小报 / 首贴券 / 纪念'));
  const lead = town.active || town.next;
  summary.append(el('b', null, town.reason ? town.reason+(town.unmappedHome || town.activityPending ? '' : ' · 本城活动权益暂停') : lead
    ? (town.active ? '进行中' : '下一场')+'　'+lead.name+' · '+lead.mode : hasExchange?'本城暂未安排主题日':'暂无正在举行或已预约的活动'));
  const grid = el('div','lf-town-grid');
  const events = el('div');
  const townNews = el('div');
  const section = (parent,title,cls) => {
    const box = el('section',cls);
    box.append(el('strong',null,title));
    parent.append(box);
    return box;
  };
  for (const [state,event] of [['本场',town.active],['下场',town.next]]) {
    const box = section(events,state+' · '+(event ? event.name : '暂无已确认场次'));
    if (!event) continue;
    if (event.subtitle) box.append(el('div',null,'「'+event.subtitle+'」'));
    box.append(el('small',null,event.time+' · '+event.mode),el('div',null,event.scene),el('p',null,event.terms));
  }
  if ((town.honors || []).length) {
    const honors = section(events,'街坊锦旗');
    honors.append(el('p',null,town.honors.join(' · ')));
  }
  const paper = section(townNews,'全城收摊小报','lf-town-paper');
  for (const item of (town.recaps || [])) {
    paper.append(el('small',null,item.time+' · '+item.name),el('div',null,item.summary));
  }
  if (!(town.recaps || []).length) paper.append(el('p',null,'近 30 天暂无已发布的小报。'));
  const own = section(townNews,'我的街坊记事');
  for (const line of (town.personal || [])) own.append(el('p',null,line));
  own.append(el('p','lf-town-voucher',town.voucher));
  if (town.active && town.active.mode === '付费筹办') own.append(el('p',null,
    '直减仅适用于同城合价鲸货。城主、买卖双方同属一个主体、近 24 小时对倒或溢价超 20% 不适用。实际直减后禁止转卖，原有绑定保留。'));
  grid.append(events,townNews);
  fold.append(summary,grid);
  if (heritage) fold.append(heritage);
  fold.append(el('div','lf-town-status',[town.synced,town.reason,'只读 · 以成交前报价为准'].filter(Boolean).join(' · ')));
}

function renderModSlots(container, cards, slotPoint, modal, opts) {
  const options = opts || {};
  const exclude = Array.isArray(options.excludeModIds) ? new Set(options.excludeModIds) : null;
  container.innerHTML = '';
  const list = (Array.isArray(cards) ? cards : [])
    .filter((c) => c && c.slot === slotPoint && c.readOnly === true && (!exclude || !exclude.has(c.modId)))
    .sort((a, b) => (a.order || 0) - (b.order || 0));
  container.hidden = list.length === 0;
  if (!list.length) return;

  for (const cardDef of list) {
    const card = el('div', 'lf-card');
    card.setAttribute('data-mod-slot', slotPoint);
    card.setAttribute('data-mod-id', cardDef.modId || '');
    const hd = el('div', 'lf-mkt-head');
    hd.append(el('h3', null, cardDef.title || cardDef.modId));
    if (cardDef.badgeText) hd.append(el('span', 'lf-chip info', cardDef.badgeText));
    card.append(hd);

    if (cardDef.modId === 'dlc_career_shift' && options.academy) {
      const { groups, opened } = options.academy;
      card.append(el('strong', null, '正式班 · 工单与工具'));
      if (!groups?.length) card.append(el('p', 'lf-note', '工单暂未同步，请用下方刷新重试。'));
      else card.append(el('p', 'lf-sec', '做满基础班保底 80%，其余 20% 看绩效，早退不保底。预计净得按品质加权，已扣垫料，周期奖只计本班。下班精力不含休整恢复，低于 20 会提醒。'));
      (groups || []).forEach((group, index) => {
        const fold = el('details', 'lf-fold lf-shift-list');
        fold.open = opened.has(index);
        fold.addEventListener('toggle', () => {
          if (fold.isConnected === false || fold.open === opened.has(index)) return;
          if (fold.open) opened.add(index);
          else opened.delete(index);
          options.academy.onToggle();
        });
        const summary = el('summary', null, group.title);
        summary.setAttribute('data-shift-group', String(index));
        fold.append(summary);
        for (const job of group.jobs) {
          const row = el('div', 'lf-shift-row');
          row.setAttribute('data-risk', job.risk ? '1' : '0');
          const head = el('div', 'lf-shift-head');
          head.append(el('strong', null, job.name));
          if (job.directWhale && job.directWhale.badge) {
            const wChip = el('span', job.directWhale.eligible ? 'lf-chip whale' : 'lf-chip', job.directWhale.badge);
            wChip.setAttribute('data-direct-whale', job.directWhale.eligible ? (job.directWhale.capped100 ? 'capped' : 'uncapped') : 'local');
            head.append(wChip);
          }
          const estimate = el('div', 'lf-sec', job.text);
          row.append(head, estimate);
          if (job.payKey) options.academy.watch?.(estimate,job.payKey);
          row.append(el('span', 'lf-muted', job.blocked || (job.risk ? '可接，留意恢复' : '可接')));
          fold.append(row);
        }
        fold.append(el('div', 'lf-shift-row', '专业工具 · 仅用自有资金'));
        for (const tool of group.tools) fold.append(el('div', 'lf-sec', tool));
        card.append(fold);
      });
    }

    for (const blk of (cardDef.blocks || [])) {
      if (blk.type === 'kv' && Array.isArray(blk.items)) {
        const row = el('div', 'lf-chips');
        row.style.marginBottom = '6px';
        for (const it of blk.items) {
          const toneCls = it.tone === 'ok' ? 'good' : (it.tone === 'warn' || it.tone === 'danger' || it.tone === 'own' || it.tone === 'info' ? it.tone : '');
          const mapTone = toneCls === 'danger' ? 'bad' : toneCls;
          row.append(el('span', `lf-chip ${mapTone}`.trim(), `${it.label}：${it.value}`));
        }
        card.append(row);
      } else if (blk.type === 'live' && blk.until) {
        const lm = careerProgressMeta(blk);
        const lBar = el('div', 'lf-act-bar');
        lBar.setAttribute('data-live-type', 'career-card');
        lBar.setAttribute('data-live-mode', blk.mode || 'exclusive');
        if (blk.from) lBar.setAttribute('data-live-from', blk.from);
        lBar.setAttribute('data-live-until', blk.until);
        lBar.style.marginBottom = '8px';
        lBar.append(el('strong', null, `${blk.mode === 'duty-break' ? '☕ 工间休整' : '⏱️ 进行中'}：${blk.label || ''}`));
        const trk = el('div', 'lf-sleep-track');
        const fl = el('div', 'lf-act-fill');
        fl.style.width = `${lm.pct}%`;
        trk.append(fl);
        const suffix = blk.mode === 'duty-break' ? '（可吃饭歇息）' : '';
        lBar.append(trk, el('span', 'lf-live-info', `还剩 ${fmtSecClock(lm.remSec)} · ${lm.rawPct}%${suffix}`));
        card.append(lBar);
      } else if (blk.type === 'progress') {
        const pWrap = el('div', 'lf-vital');
        pWrap.append(el('span', 'k', blk.label || ''));
        const trk = el('div', 'track');
        const fl = el('div', 'fill');
        const pct = blk.max > 0 ? Math.max(0, Math.min(100, Math.round((blk.current / blk.max) * 100))) : 0;
        fl.style.width = `${pct}%`;
        fl.style.background = 'var(--cash-allow)';
        trk.append(fl);
        pWrap.append(trk, el('span', 'n', `${blk.current}/${blk.max}`));
        card.append(pWrap);
        if (blk.hint) card.append(el('p', 'lf-muted', blk.hint));
      } else if (blk.type === 'sparkline' && Array.isArray(blk.points)) {
        const min = Math.min(...blk.points);
        const max = Math.max(...blk.points);
        const span = Math.max(1, max - min);
        const pts = blk.points.map((v, idx) => {
          const x = blk.points.length > 1 ? Math.round((idx / (blk.points.length - 1)) * 100) : 50;
          const y = Math.round(24 - ((v - min) / span) * 20);
          return `${x},${y}`;
        }).join(' ');
        const deltaStr = `${blk.deltaPct >= 0 ? '+' : ''}${blk.deltaPct}%`;
        card.append(el('div', 'lf-sec lf-num', `${blk.label || '走势'}：${deltaStr}（采样 ${pts.split(' ').length} 点）`));
      } else if (blk.type === 'note') {
        const txt = String(blk.text || '');
        if (cardDef.modId === 'dlc_career_shift' && (txt === '今日兼职' || txt === '最近工资单')) {
          card.append(el('h4', null, txt));
        } else if (cardDef.modId === 'dlc_career_school' && txt.includes('今天：') && (txt.includes('明天：') || txt.includes('后天：'))) {
          const lines = txt.split('\n').filter(Boolean);
          const todayLine = lines.find((l) => l.startsWith('今天：')) || lines[0] || '';
          const futureLines = lines.filter((l) => l.startsWith('明天：') || l.startsWith('后天：'));
          const todayBox = el('p', 'lf-sec', `今日考场 · ${todayLine.replace(/^今天：/, '')}`);
          card.append(todayBox);
          if (futureLines.length) {
            const det = el('details', 'lf-fold');
            det.append(el('summary', null, '查看明后日排期 ▾'));
            const fBody = el('p', 'lf-muted', futureLines.join('\n'));
            fBody.style.whiteSpace = 'pre-line';
            det.append(fBody);
            card.append(det);
          }
        } else {
          const noteEl = el('p', blk.tone === 'warn' ? 'lf-note' : 'lf-sec', txt);
          if (txt.includes('\n')) noteEl.style.whiteSpace = 'pre-line';
          card.append(noteEl);
        }
      }
    }
    container.append(card);
  }
}

function safeStallDisplayName(raw, fallback = '未命名手作') {
  const s = String(raw == null ? '' : raw).trim();
  if (!s) return fallback;
  if (/^(?:wo|workoutput|work_output|work)[-_][a-z0-9][a-z0-9_-]*$/i.test(s)
    || /^(?:lst|pan|dish|sp|ord|shp)[-_][a-z0-9][a-z0-9_-]*$/i.test(s)
    || /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(s)) return fallback;
  return s;
}

function renderStallRow(st, showSeller, recordMap, onCancel) {
  const row = el('div', 'lf-stall');
  if (st.note) row.title = `说明：${st.note}`;
  const left = el('div', 'lf-stall-l');
  if (st.kind === 'errand') {
    const ePill = el('span', 'lf-cat-pill', '邻里代管委托');
    ePill.setAttribute('data-cat', 'errand');
    left.append(ePill);
    left.append(el('strong', null, st.item));
    if (showSeller && st.seller) left.append(el('span', 'lf-muted', `雇主：${st.seller}`));
    const mMatch = /(\d+)\s*分/.exec(String(st.item || ''));
    const mins = st.estMinutes || (mMatch ? Number(mMatch[1]) : 25);
    left.append(el('span', 'lf-fx-pill', `忙活约 ${mins} 分 · 社交+10`));
    const right = el('div', 'lf-stall-r');
    right.append(el('b', null, `挣+¥${st.price}`), document.createTextNode(`×${st.stock}`));
    row.append(left, right);
    return row;
  }
  const rec = recordMap && st.id ? recordMap.get(st.id) : null;
  const catKey = (st.category && CAT_LABEL[st.category])
    ? st.category
    : (rec && rec.category && CAT_LABEL[rec.category] ? rec.category : '');
  if (catKey) {
    const cPill = el('span', 'lf-cat-pill', CAT_LABEL[catKey]);
    cPill.setAttribute('data-cat', catKey);
    left.append(cPill);
  }
  const whale = st.payCurrency === 'whale';
  if (st.quality) left.append(el('span', `lf-q-pill ${st.quality}`,
    ({ common: '普通', good: '良品', fine: '精品', exquisite: '臻品' })[st.quality] || '良品'));
  if (st.isSpecialty) left.append(el('span', 'lf-spec-pill', '特产'));
  left.append(el('strong', null, safeStallDisplayName(st.item)));
  if (st.customTitle) left.append(el('span', 'lf-chip', `「${st.customTitle}」`));
  if (showSeller && st.seller) left.append(el('span', 'lf-muted', st.seller));
  if (showSeller && st.townName) {
    const fee = Number(st.estimatedShippingFee || 0);
    left.append(el('span', 'lf-ship-pill', st.isCrossTown ? `${st.townName} · 快递+${fee}${whale ? '鲸' : '元'}` : `${st.townName} · 免邮`));
  }
  if (st.freshVeg) left.append(el('span', 'lf-veg-pill', '鲜蔬'));
  if (!showSeller && rec && rec.totalCost > 0) {
    left.append(el('span', 'lf-cost-pill', `本钱 ¥${rec.totalCost}`));
  }
  if (!showSeller && st.createdAt) {
    const ageH = Math.max(0, (Date.now() - Date.parse(st.createdAt)) / 3_600_000);
    const remH = Math.max(0, Math.round(72 - ageH));
    left.append(el('span', 'lf-chip warn', whale ? `距鲸联储72h托底余${remH}h` : `距72h统一收购(回本+20%净利)余${remH}h`));
  }
  if (st.workbenchEffectText) {
    left.append(el('span', 'lf-fx-pill', st.workbenchEffectText));
  } else {
    const fx = resolveStallEffects(st.effects, st.price, catKey);
    left.append(el('span', 'lf-fx-pill', fmtEffectsText(fx, true)));
  }

  const right = el('div', 'lf-stall-r');
  if (showSeller && st.isCrossTown) {
    const unit = whale ? '鲸' : '元';
    const unitPrice = Number(st.price || 0);
    const fee = Number(st.estimatedShippingFee || 0);
    const estTotal = Math.round((unitPrice + fee) * 100) / 100;
    const priceLabel = whale ? `${unitPrice} 鲸` : `¥${unitPrice}`;
    const totalLabel = whale ? `${estTotal} 鲸` : `¥${estTotal}`;
    const priceStack = el('div', 'v31-price-stack');
    priceStack.append(el('span', 'v31-price-main', `单份标价 ${priceLabel} ×${st.stock}`));
    priceStack.append(el('span', 'v31-price-sub', `单份预估含运 ${totalLabel}（含快递 ${fee} ${unit}，最终整单实付以成交回执为准）`));
    right.append(priceStack);
  } else {
    right.append(el('b', null, whale ? `${st.price} 鲸` : `¥${st.price}`), document.createTextNode(`×${st.stock}`));
  }
  if (!showSeller && onCancel && st.id) {
    const cb = el('button', 'lf-btn sm danger', '下架');
    cb.type = 'button';
    cb.addEventListener('click', () => { cb.disabled = true; onCancel(st.id); });
    right.append(cb);
  }
  row.append(left, right);
  return row;
}

function renderDealsList(ds) {
  if (!ds || !ds.length) return el('p', 'lf-muted', '最近没有成交回执。');
  const ul = el('ul', 'lf-list');
  for (const dl of ds) {
    const li = el('li');
    if (dl.isErrand) {
      li.append(document.createTextNode(`${dl.seen ? '' : '[新] '}${dl.buyerPet} 接下「${dl.item}」帮忙照料`));
      li.append(el('span', 'lf-chip good', '已代管完成'));
    } else if (dl.isOfflineSale) {
      li.append(document.createTextNode(`单机集市直卖 ${dl.qty} 份「${dl.item}」`));
      li.append(el('span', 'lf-chip', '20%净利直卖'));
      if (dl.income > 0) li.append(el('span', 'lf-income-pill', `+¥${dl.income}`));
    } else {
      li.append(document.createTextNode(`${dl.seen ? '' : '[新] '}${dl.buyerPet} 买走 ${dl.qty} 份「${dl.item}」`));
      if (dl.isCrossTown) li.append(el('span', 'lf-ship-pill', '跨城单'));
      if (dl.payCurrency === 'whale') li.append(el('span', 'lf-income-pill', `实收 ${dl.sellerNetAmount} 鲸`));
      else if (dl.income > 0) li.append(el('span', 'lf-income-pill', `+¥${dl.income}`));
    }
    if (dl.at) li.append(el('span', 'lf-muted', ` · ${fmtLocal(dl.at, 'mdhm')}`));
    ul.append(li);
  }
  return ul;
}

/* 共享农牧场渲染器（UI V2.2 迁入家园，保留 career 兼容路由） */
function renderFarmSection(farmSec, d, modal, runOp, fUi, rerender) {
          // --- 子区 4：农牧场（用户可代劳） ---
          farmSec.innerHTML = '';
          farmSec.append(el('div', 'lf-action-banner', '🌱 农牧场：可直接种菜与养殖，代劳不消耗桌宠精力（采购耗材走自有资金）。'));
          if (fUi.opMsg) farmSec.append(el('div', `lf-feedback ${fUi.opErr ? 'err' : 'ok'}`, fUi.opMsg));

          const prof = d.coreProficiency || {};
          const profChip = (label, lv) => (lv && Number.isFinite(lv.level) && Number.isFinite(lv.bonusPct))
            ? el('span', 'lf-chip info', `${label} Lv.${lv.level}（臻品基准 ${lv.bonusPct}%）`)
            : el('span', 'lf-chip', `${label} 同步中…`);
          const profChips = el('div', 'lf-chips');
          profChips.style.marginBottom = '8px';
          profChips.append(
            profChip('农植熟练', prof.agriLevel),
            profChip('养殖熟练', prof.ranchLevel),
          );
          const dlcEst = d.dlcEstate || {};
          if (dlcEst.enabled && dlcEst.npcSalesQuota) {
            const q = dlcEst.npcSalesQuota;
            profChips.append(el('span', 'lf-chip', `行商原料保底收购今日已用：${q.usedItems}/${q.maxItems}份 · ${q.usedTrades}/${q.maxTrades}笔 · ¥${q.usedRevenue}/${q.maxRevenue}`));
          }
          farmSec.append(profChips);

          if (dlcEst.enabled) {
            const dlcFold = el('details', 'lf-fold v31-dlc-fold'); dlcFold.setAttribute('data-estate-fold', '1'); dlcFold.append(el('summary', null, '🏡 庄园扩展：年约月付 · 雇员临托 · 6折清仓 ▾')); const dlcCard = el('div', 'lf-card action-zone v31-card'); dlcFold.append(dlcCard);
            const dHead = el('div', 'lf-mkt-head v31-estate-head');
            dHead.append(headingWithHelp('h3', '🏡 庄园扩展', 'career_estate_dlc', modal));
            const dActs = el('div', 'lf-chips');
            const leases = Array.isArray(dlcEst.farmLeases) ? dlcEst.farmLeases : [];
            const staffList = Array.isArray(dlcEst.staffContracts) ? dlcEst.staffContracts : [];
            const hasFarmAnn = leases.some((l) => l.id === 'farm_annual' && l.status === 'active');
            const hasRanchAnn = leases.some((l) => l.id === 'ranch_annual' && l.status === 'active');
            const hasPubSlot = leases.some((l) => l.id === 'ranch_public_slot' && l.status === 'active');
            const hasHand = staffList.some((s) => s.role === 'estate_hand' && s.status === 'active');
            const hasCare = staffList.some((s) => s.role === 'trip_caretaker' && s.status === 'active');
            const farmLeasedPlots = ((d.farm && d.farm.plots) || []).filter((p) => p.source === 'leased');
            const ranchAllPens = (d.ranch && d.ranch.pens) || [];
            const ranchLeasedPens = ranchAllPens.filter((p) => p.source === 'leased');
            const homeTierDlc = (d.home && d.home.tier) || 'urban-village';
            const homeRanchDlc = (d.homeRanchSlotsMap && d.homeRanchSlotsMap[homeTierDlc]) || { chicken: 0, cow: 0, fish: 0 };
            const rLeaseDlc = (d.ranchLeaseConfig && d.ranchLeaseConfig.slots) || { chicken: 3, cow: 3, fish: 3 };
            const capWithoutPub = Number(homeRanchDlc.cow || 0) + (homeTierDlc === 'villa' ? 1 : 0) + ((d.ranch && d.ranch.leased) ? Number(rLeaseDlc.cow || 2) : 0);
            const cowPensDlc = ranchAllPens.filter((p) => p.group === 'cow');
            const publicBlocking = cowPensDlc.length > capWithoutPub ? cowPensDlc : [];
            const askOrRunDlcUnlease = (key, blockingNames, method, extraPayload, btn) => {
              if (blockingNames.length > 0) {
                fUi.confirmDlcUnlease = key;
                rerender();
                return;
              }
              fUi.confirmDlcUnlease = '';
              runOp(method, { ...extraPayload, force: false }, btn);
            };
            const mkBtn = (lbl, done, fn, activeFn) => {
              const b = el('button', done ? 'lf-btn sm danger' : 'lf-btn sm farm-act', done ? `解约：${lbl}` : lbl);
              b.type = 'button';
              b.disabled = Boolean(done && !activeFn);
              b.addEventListener('click', () => (done ? activeFn(b) : fn(b)));
              return b;
            };
            // 分区一：长期租约（年约月付）。说明真实费用与「到期不自动停扣 / 提前退损押」的后果。
            const zoneLease = el('div', 'lf-zone v31-zone-card');
            const leaseKpis = el('div', 'v31-card-kpis');
            leaseKpis.append(el('span', 'v31-kpi ok', '+4 块地'), el('span', 'v31-kpi yuan', '8 折省 ¥30/月'), el('span', 'v31-kpi', '单租 1 牛栏'));
            zoneLease.append(leaseKpis);
            zoneLease.append(el('h4', null, '① 长期租约 · 年约月付'));
            zoneLease.append(el('p', 'lf-sec', '年约只是月租打 8 折、多给地和禽畜位；和普通租约一样按月扣，到期不会自动停扣，满期要自己手动退才退押金，提前退押金没收。'));
            const leaseActs = el('div', 'lf-chips');
            leaseActs.append(
              mkBtn('菜地年约月付', hasFarmAnn, (b) => runOp('rentDlcLease', { kind: 'farm', plan: 'annual_monthly' }, b), (b) => askOrRunDlcUnlease('farm_annual', farmLeasedPlots.map((p) => p.name), 'unrentFarm', {}, b)),
            );
            zoneLease.append(el('div', 'lf-muted', '菜地年约：和普通租菜地一样 +4 块地，区别是月租打 8 折省 ¥30/月；押金 ¥60 / 每 30 天 ¥120。满 1 年手动退租退押，提前退没收。'), leaseActs);
            const ranchActs = el('div', 'lf-chips');
            ranchActs.append(
              mkBtn('牧场年约月付', hasRanchAnn, (b) => runOp('rentDlcLease', { kind: 'ranch', plan: 'annual_monthly' }, b), (b) => askOrRunDlcUnlease('ranch_annual', ranchLeasedPens.map((p) => p.name), 'unrentRanch', {}, b)),
            );
            zoneLease.append(el('div', 'lf-muted', '牧场年约：和普通租牧场一样 +3 禽/+3 畜/+3 鱼，月租打 8 折省 ¥48/月；押金 ¥96 / 每 30 天 ¥192。满期手动退押，提前退没收。'), ranchActs);
            const pubActs = el('div', 'lf-chips');
            pubActs.append(
              mkBtn('公共牧场1号位', hasPubSlot, (b) => runOp('rentDlcLease', { kind: 'ranch', plan: 'public_slot' }, b), (b) => askOrRunDlcUnlease('public_slot', publicBlocking.map((p) => p.name), 'unrentRanch', { plan: 'public_slot' }, b)),
            );
            zoneLease.append(el('div', 'lf-muted', '公共牧场 1 号位：不用整租牧场就能单独多养 1 头大牲畜（牛/羊/猪），押金 ¥35 / 每 30 天 ¥45，满 30 天退押，可与整租牧场叠加。'), pubActs);

            // 分区二：后付费雇员与临托。说明结算周期、饲料口径与叠加扣款。
            const zoneStaff = el('div', 'lf-zone v31-zone-card');
            const staffKpis = el('div', 'v31-card-kpis');
            staffKpis.append(el('span', 'v31-kpi yuan', '雇员 ¥8/天'), el('span', 'v31-kpi ok', '在家 ¥0'));
            zoneStaff.append(staffKpis);
            zoneStaff.append(el('h4', null, '② 后付费 · 雇员与出游临托'));
            zoneStaff.append(el('div', 'lf-muted', '半月后付雇员：每 15 天固定扣 ¥120（折 ¥8/天），只管浇水喂食防生病、不收蛋奶不收菜，空场到期也照扣。'));
            const handActs = el('div', 'lf-chips');
            handActs.append(mkBtn('半月后付雇员', hasHand, (b) => runOp('hireDlcStaff', { role: 'estate_hand' }, b), (b) => runOp('dismissDlcStaff', { role: 'estate_hand' }, b)));
            zoneStaff.append(handActs);
            zoneStaff.append(el('div', 'lf-muted', '出游短期临托：仅在出门旅游期间按天扣 ¥10/天（在家 ¥0 不扣费），管浇水喂食防生病、不收蛋奶；合约长期保留，下次出游自动生效，不用时可手动解约。'));
            const careActs = el('div', 'lf-chips');
            careActs.append(mkBtn('出游短期临托', hasCare, (b) => runOp('hireDlcStaff', { role: 'trip_caretaker' }, b), (b) => runOp('dismissDlcStaff', { role: 'trip_caretaker' }, b)));
            zoneStaff.append(careActs);
            zoneStaff.append(el('div', 'lf-warn v31-soft-alert', '⚠ 叠加扣款：第 15 天仍在外时，雇员 ¥120 + 临托 ¥10 = 合计 ¥130 同日扣除。'));

            // 分区三：行商保底清仓。只列 npcSellablePantry（排除禁售赠品）。
            const zoneNpc = el('div', 'lf-zone v31-zone-card');
            const npcKpis = el('div', 'v31-card-kpis');
            npcKpis.append(el('span', 'v31-kpi yuan', '六折换元'), el('span', 'v31-kpi', '每日限 8 份 / ¥120'));
            zoneNpc.append(npcKpis);
            zoneNpc.append(el('h4', null, '③ 行商保底清仓（仅可售原料）'));
            zoneNpc.append(el('div', 'lf-muted', '把自家农牧原料按零售价 6 折秒卖换元（计入自有资金），不占摊位不耗精力；每日限 8 份 / 3 笔 / ¥120。赠品与禁售物品不在下表，满额时按钮禁用。'));
            dHead.append(el('span', 'lf-chip', '分区直显：租约 / 雇员临托 / 行商清仓'));
            dHead.append(zoneLease, zoneStaff, zoneNpc);
            dlcCard.append(dHead);
            if (fUi.confirmDlcUnlease) {
              const cfMap = {
                farm_annual: {
                  title: '确认强制解约「菜地年约月付」？',
                  items: farmLeasedPlots.map((p) => p.name),
                  method: 'unrentFarm',
                  payload: { force: true },
                },
                ranch_annual: {
                  title: '确认强制解约「牧场年约月付」？',
                  items: ranchLeasedPens.map((p) => p.name),
                  method: 'unrentRanch',
                  payload: { force: true },
                },
                public_slot: {
                  title: '确认强制解约「公共牧场 1 号位」？',
                  items: publicBlocking.map((p) => p.name),
                  method: 'unrentRanch',
                  payload: { plan: 'public_slot', force: true },
                },
              };
              const cf = cfMap[fUi.confirmDlcUnlease];
              if (cf) {
                const cfBox = el('div', 'lf-note');
                cfBox.style.marginTop = '8px';
                cfBox.append(el('div', null, `${cf.title} 当前仍有「${cf.items.join('、') || '在养资产'}」，强制解约会清空对应租地作物/栏位动物（未满期押金按规不退）。`));
                const cfRow = el('div', 'lf-chips');
                cfRow.style.marginTop = '6px';
                const goBtn = el('button', 'lf-btn sm danger', '确认强制解约');
                goBtn.type = 'button';
                goBtn.addEventListener('click', () => {
                  fUi.confirmDlcUnlease = '';
                  runOp(cf.method, cf.payload, goBtn);
                });
                const noBtn = el('button', 'lf-btn sm', '先不退了');
                noBtn.type = 'button';
                noBtn.addEventListener('click', () => {
                  fUi.confirmDlcUnlease = '';
                  rerender();
                });
                cfRow.append(goBtn, noBtn);
                cfBox.append(cfRow);
                dlcCard.append(cfBox);
              }
            }
            const sellablePantry = Array.isArray(dlcEst.npcSellablePantry) ? dlcEst.npcSellablePantry : [];
            const npcQuota = dlcEst.npcSalesQuota || {};
            const npcFull = Boolean(npcQuota.remainingItems !== undefined && npcQuota.remainingItems <= 0)
              || Boolean(npcQuota.remainingTrades !== undefined && npcQuota.remainingTrades <= 0)
              || Boolean(npcQuota.remainingRevenue !== undefined && npcQuota.remainingRevenue <= 0);
            if (sellablePantry.length) {
              const npcRow = el('div', 'pact');
              const npcSel = document.createElement('select');
              npcSel.className = 'lf-select';
              const npcQualityOrder = (q) => (q === 'exquisite' ? 3 : q === 'fine' ? 2 : q === 'good' ? 1 : 0);
              const sortedSellablePantry = [...sellablePantry].sort((a, b) => npcQualityOrder(a.quality) - npcQualityOrder(b.quality));
              for (const p of sortedSellablePantry) {
                const o = document.createElement('option');
                o.value = p.itemId || p.name;
                const unit = p.quote && p.quote.unitPrice;
                const total = p.quote && p.quote.totalPrice;
                o.textContent = `${p.qualityLabel ? `[${p.qualityLabel}]` : ''}${p.name} 可售×${p.qty} · 六折 ¥${unit}/份 · 预计到账 ¥${total}`;
                npcSel.append(o);
              }
              const nb = el('button', 'lf-btn sm farm-act', '行商保底清仓 1 份 (60%折价)');
              nb.type = 'button';
              nb.disabled = npcFull || fUi.inflightOps.has('sellNpc');
              nb.addEventListener('click', () => runOp('sellNpc', { item: npcSel.value, qty: 1 }, nb));
              npcRow.append(npcSel, nb);
              zoneNpc.append(npcRow);
              zoneNpc.append(el('div', 'lf-muted', `今日剩余额度：份 ${npcQuota.remainingItems != null ? npcQuota.remainingItems : '—'} / 笔 ${npcQuota.remainingTrades != null ? npcQuota.remainingTrades : '—'} / 金额 ¥${npcQuota.remainingRevenue != null ? npcQuota.remainingRevenue : '—'}${npcFull ? '（已满，暂停清仓）' : ''}`));
            } else {
              zoneNpc.append(el('div', 'lf-muted', '当前储物篮没有可售原料（赠品与禁售物品不在此列）。'));
            }
            farmSec.append(dlcFold);
          }

          const farm = d.farm || { plots: [], leased: false };
          const farmCard = el('div', 'lf-card action-zone');
          const fHead = el('div', 'lf-mkt-head');
          fHead.append(headingWithHelp('h3', `菜地地块（在种 ${(farm.plots || []).length} 块）`, 'career_farm_plots', modal));
          const fBtns = el('div', 'lf-chips');
          if ((farm.plots || []).some((p) => !p.wateredToday && !p.ready)) {
            const wb = el('button', 'lf-btn sm farm-act', '全田浇水');
            wb.type = 'button';
            wb.addEventListener('click', () => runOp('water', {}, wb));
            fBtns.append(wb);
          }
          if ((farm.plots || []).some((p) => p.ready)) {
            const hb = el('button', 'lf-btn sm farm-act', '收获熟菜');
            hb.type = 'button';
            hb.addEventListener('click', () => runOp('harvest', {}, hb));
            fBtns.append(hb);
          }
          if (!farm.leased) {
            const rb = el('button', 'lf-btn sm farm-act', `签城郊菜地 ¥${(d.leaseConfig && d.leaseConfig.signupFee) || 100}`);
            rb.type = 'button';
            rb.addEventListener('click', () => runOp('rentFarm', {}, rb));
            fBtns.append(rb);
          } else {
            const ub = el('button', 'lf-btn sm danger', fUi.confirmUnrentFarm ? '确认放弃退租' : '退租菜地');
            ub.type = 'button';
            ub.addEventListener('click', () => {
              const forceConfirmed = Boolean(fUi.confirmUnrentFarm);
              if (!forceConfirmed && (farm.plots || []).some((p) => p.source === 'leased')) {
                fUi.confirmUnrentFarm = true;
                rerender();
                return;
              }
              fUi.confirmUnrentFarm = false;
              runOp('unrentFarm', { force: forceConfirmed }, ub);
            });
            fBtns.append(ub);
          }
          fHead.append(fBtns);
          farmCard.append(fHead);

          const pGrid = el('div', 'lf-plots');
          const fertCatalog = Array.isArray(d.fertilizers) && d.fertilizers.length
            ? d.fertilizers
            : [{ id: 'fert_compost', name: '有机堆肥', price: 8, note: '熟期缩短 15%' }];
          for (const p of (farm.plots || [])) {
            const pc = el('div', 'lf-plot' + (p.ready ? ' ready' : ''));
            const top = el('div', 'ptop');
            top.append(el('span', null, p.name), el('span', 'ptag', p.withered ? '已枯萎·需清理' : p.ready ? '可收割' : `余 ${p.remainingShort || `${(() => { const h = Number(p.hoursLeft); return Number.isFinite(h) && h > 0 ? h : 0.1; })()}h`}`));
            const meta = el('div', 'pmeta');
            const wc = Number(p.waterCount || 0);
            const fertObj = p.fertilizer || null;
            const isFert = Boolean(fertObj || p.fertilized);
            const fertDef = fertObj ? fertCatalog.find((f) => f.id === fertObj.id) : null;
            const fertText = isFert ? `★已施肥（${fertDef ? fertDef.name : '单季'}）` : '未施肥';
            const waterDesc = `累计浇 ${wc >= 2 ? `${wc}次(已+1产)` : `${wc}/2(满2+1产)`} · ${p.wateredToday ? '今日✓' : '今日待浇'}`;
            meta.append(el('span', null, waterDesc), el('span', null, fertText));
            if (p.withered) pc.append(el('span', 'lf-chip warn', '已枯萎'));
            const pact = el('div', 'pact');
            if (p.withered) {
              const cb = el('button', 'lf-btn sm farm-act', '清理枯苗');
              cb.type = 'button';
              cb.addEventListener('click', () => runOp('harvest', { plotId: p.id }, cb));
              pact.append(cb);
            } else if (!p.ready) {
              const wb = el('button', 'lf-btn sm farm-act', '浇水');
              wb.type = 'button';
              wb.disabled = Boolean(p.wateredToday);
              wb.addEventListener('click', () => runOp('water', { plotId: p.id }, wb));
              pact.append(wb);
              if (isFert) {
                const fDone = el('button', 'lf-btn sm', '已施肥');
                fDone.type = 'button';
                fDone.disabled = true;
                fDone.title = '每季每块地限施 1 次肥料';
                pact.append(fDone);
              } else {
                const fSel = document.createElement('select');
                fSel.className = 'lf-select';
                for (const ft of fertCatalog) {
                  const fo = document.createElement('option');
                  fo.value = ft.id;
                  fo.textContent = `${ft.name} ¥${ft.price}`;
                  fo.title = ft.note || '';
                  fSel.append(fo);
                }
                const fb = el('button', 'lf-btn sm farm-act', '施肥');
                fb.type = 'button';
                fb.title = '每季限施 1 次（加速成熟或增产）';
                fb.addEventListener('click', () => runOp('fertilize', { plotId: p.id, fertilizer: fSel.value || 'fert_compost' }, fb));
                pact.append(fSel, fb);
              }
            } else {
              const hb = el('button', 'lf-btn sm farm-act', '收菜');
              hb.type = 'button';
              hb.addEventListener('click', () => runOp('harvest', { plotId: p.id }, hb));
              pact.append(hb);
            }
            pc.append(top, meta, pact);
            pGrid.append(pc);
          }
          const seeds = d.seeds || [];
          const homeTier = (d.home && d.home.tier) || 'urban-village';
          const homePlotMax = Number((d.homeSlotsMap && d.homeSlotsMap[homeTier]) || 1);
          const totalPlotMax = homePlotMax + (farm.leased ? Number((d.leaseConfig && d.leaseConfig.slots) || 3) : 0);
          const freePlots = Math.max(0, totalPlotMax - (farm.plots || []).length);
          if (freePlots > 0 && seeds.length) {
            const ec = el('div', 'lf-plot empty');
            ec.append(el('strong', null, `空闲菜地 (${freePlots} 块可用)`));
            const pact = el('div', 'pact');
            const sel = document.createElement('select');
            sel.className = 'lf-select';
            for (const sd of seeds) {
              const opt = document.createElement('option');
              opt.value = sd.id;
              opt.textContent = `${sd.name} ¥${sd.price}`;
              sel.append(opt);
            }
            const pb = el('button', 'lf-btn sm farm-act', '种下');
            pb.type = 'button';
            pb.addEventListener('click', () => runOp('plant', { seed: sel.value }, pb));
            pact.append(sel, pb);
            ec.append(pact);
            pGrid.append(ec);
          }
          farmCard.append(pGrid);
          farmSec.append(farmCard);

          // 禽舍 / 畜棚 / 鱼塘（保留育珠蚌保护与已育成续产提示）
          const rn = d.ranch || { pens: [], leased: false };
          const ranchCard = el('div', 'lf-card action-zone');
          const rHead = el('div', 'lf-mkt-head');
          const rLease = (d.ranchLeaseConfig && d.ranchLeaseConfig.slots) || { chicken: 3, cow: 3, fish: 3 };
          rHead.append(headingWithHelp('h3', `禽舍 / 畜棚 / 鱼塘（城郊租位 +${rLease.chicken}/${rLease.cow}/${rLease.fish}）`, 'career_ranch_pens', modal));
          const rActs = el('div', 'lf-chips');
          if (!rn.leased) {
            const rrb = el('button', 'lf-btn sm farm-act', `签城郊农牧场 ¥${(d.ranchLeaseConfig && d.ranchLeaseConfig.signupFee) || 180}`);
            rrb.type = 'button';
            rrb.addEventListener('click', () => runOp('rentRanch', {}, rrb));
            rActs.append(rrb);
          } else {
            const rub = el('button', 'lf-btn sm danger', fUi.confirmUnrentRanch ? '确认止损退牧场' : '退租牧场');
            rub.type = 'button';
            rub.addEventListener('click', () => {
              const forceConfirmed = Boolean(fUi.confirmUnrentRanch);
              if (!forceConfirmed && (rn.pens || []).some((p) => p.source === 'leased')) {
                fUi.confirmUnrentRanch = true;
                rerender();
                return;
              }
              fUi.confirmUnrentRanch = false;
              runOp('unrentRanch', { force: forceConfirmed }, rub);
            });
            rActs.append(rub);
          }
          rHead.append(rActs);
          ranchCard.append(rHead);

          const penGrid = el('div', 'lf-plots');
          for (const pen of (rn.pens || [])) {
            const pc = el('div', 'lf-plot' + ((pen.collectableQty > 0 || pen.mature) ? ' ready' : ''));
            const top = el('div', 'ptop');
            const grpMap = { chicken: '禽舍', cow: '畜棚', fish: '鱼塘' };
            const penCatLabel = pen.animalId === 'reed_beehive' ? '蜂箱' : pen.animalId === 'silkworm_frame' ? '蚕匾' : (grpMap[pen.group] || pen.group); top.append(el('span', null, `${pen.name} (${penCatLabel})`), el('span', 'ptag', pen.mature ? (pen.collectProductName ? '已育成·续产中' : '已育成') : `剩 ${pen.remainingShort || `${Math.max(0.1, Number(pen.daysLeft) || 0.1)}天`}`));
            const prodTxt = pen.collectableQty > 0
              ? `可收 ${pen.collectProductName}×${pen.collectableQty}`
              : pen.collectProductName
                ? `持续产${pen.collectProductName}（约 ${pen.nextCycleHours || 24}h 后）· 可选换购${pen.harvestProductName}×${pen.harvestYield}`
                : `出栏/起塘：${pen.harvestProductName}×${pen.harvestYield}`;
            const meta = el('div', 'pmeta');
            meta.append(el('span', null, `${pen.fedToday ? '今日已喂✓' : '今日待喂'} · 累计 ${pen.feedCount || 0}次`), el('span', null, prodTxt));
            if (pen.animalId === 'pond_mussel') pc.append(top, el('span', 'lf-chip info', '🐚 持续产珠 · 自动起塘已保护'), meta);
            else pc.append(top, meta);
            if (pen.sick) {
              pc.append(el('span', 'lf-chip warn', `🤒 ${pen.sick.label}（产出 -35% · 轻诊 ¥${pen.sick.clinicFee}）`));
            } else if (pen.immuneUntil && Date.parse(pen.immuneUntil) > Date.now()) {
              const immDays = Math.max(1, Math.ceil((Date.parse(pen.immuneUntil) - Date.now()) / 86_400_000));
              pc.append(el('span', 'lf-chip good', `🛡️ 免疫冷却中 余${immDays}天`));
            }
            if (pen.feed && pen.feed.expiresAtMs > Date.now()) {
              const remFh = Math.max(1, Math.round((pen.feed.expiresAtMs - Date.now()) / 3_600_000));
              pc.append(el('span', 'lf-chip good', `精料生效中 余${remFh}h`));
            }

            const pact = el('div', 'pact');
            const kb = el('button', 'lf-lock-btn', pen.keep ? '🔒 已保留' : '🔓 可出栏'); kb.setAttribute('data-locked', pen.keep ? '1' : '0');
            kb.type = 'button';
            kb.addEventListener('click', () => runOp('toggleKeepPen', { penId: pen.id }, kb));
            top.append(kb);
            if (pen.sick) {
              const tb = el('button', 'lf-btn sm farm-act', `看轻诊 ¥${pen.sick.clinicFee}`);
              tb.type = 'button';
              tb.addEventListener('click', () => runOp('treatAnimal', { penId: pen.id }, tb));
              pact.append(tb);
            }
            const fb = el('button', 'lf-btn sm farm-act', pen.fedToday ? '今日已喂' : `喂食 ¥${pen.feedCost || 2}`);
            fb.type = 'button';
            fb.disabled = Boolean(pen.fedToday);
            fb.addEventListener('click', () => runOp('ranchFeed', { penId: pen.id }, fb));
            pact.append(fb);
            const feedOpts = (Array.isArray(d.feeds) ? d.feeds : []).filter((f) => Array.isArray(f.groups) && f.groups.includes(pen.group));
            const feedActive = Boolean(pen.feed && pen.feed.expiresAtMs > Date.now());
            const defaultFeedId = pen.group === 'fish' ? 'feed_pond_pellet' : 'feed_grain_mix';
            if (feedActive) {
              const sfb = el('button', 'lf-btn sm', '精料生效中');
              sfb.type = 'button';
              sfb.disabled = true;
              pact.append(sfb);
            } else if (feedOpts.length > 1) {
              const sfSel = document.createElement('select');
              sfSel.className = 'lf-select';
              for (const fd of feedOpts) {
                const fo = document.createElement('option');
                fo.value = fd.id;
                fo.textContent = `${fd.name} ¥${fd.price}`;
                fo.title = fd.note || '';
                sfSel.append(fo);
              }
              const sfb = el('button', 'lf-btn sm farm-act', '投精料');
              sfb.type = 'button';
              sfb.addEventListener('click', () => runOp('specialFeed', { penId: pen.id, feedKind: sfSel.value || defaultFeedId }, sfb));
              pact.append(sfSel, sfb);
            } else {
              const sfb = el('button', 'lf-btn sm farm-act', pen.group === 'fish' ? '投沉性饵料' : '投精料');
              sfb.type = 'button';
              sfb.title = (feedOpts[0] && feedOpts[0].note) || '';
              sfb.addEventListener('click', () => runOp('specialFeed', { penId: pen.id, feedKind: (feedOpts[0] && feedOpts[0].id) || defaultFeedId }, sfb));
              pact.append(sfb);
            }
            if (pen.collectableQty > 0) {
              const cb = el('button', 'lf-btn sm farm-act', `收${pen.collectProductName}×${pen.collectableQty}`);
              cb.type = 'button';
              cb.addEventListener('click', () => runOp('ranchCollect', { penId: pen.id }, cb));
              pact.append(cb);
            }
            if (pen.mature) {
              const isPond = pen.group === 'fish';
              const needConf = !isPond && fUi.confirmHarvestId !== pen.id;
              const hb = el('button', 'lf-btn sm farm-act', isPond ? '起塘' : (needConf ? `换购${String(pen.harvestProductName || '').replace(/^冷鲜精选/, '')}` : '确认换购'));
              hb.type = 'button';
              hb.disabled = Boolean(pen.keep);
              hb.addEventListener('click', () => {
                if (needConf) { fUi.confirmHarvestId = pen.id; rerender(); return; }
                fUi.confirmHarvestId = '';
                runOp('ranchHarvest', { penId: pen.id }, hb);
              });
              pact.append(hb);
            }
            pc.append(pact);
            penGrid.append(pc);
          }
          const animals = d.animals || [];
          const emptyByGrp = { chicken: [], cow: [], fish: [] };
          for (const a of animals) if (emptyByGrp[a.group]) emptyByGrp[a.group].push(a);
          const baseSlots = (d.homeRanchSlotsMap && d.homeRanchSlotsMap[homeTier]) || { chicken: 0, cow: 0, fish: 0 };
          const hasPubCow = Boolean(dlcEst.enabled && Array.isArray(dlcEst.farmLeases) && dlcEst.farmLeases.some((l) => l.id === 'ranch_public_slot' && l.status === 'active'));
          const hasVillaCow = Boolean(dlcEst.enabled && homeTier === 'villa');
          const idleBar = el('div', 'lf-idle-pens-bar');
          idleBar.setAttribute('data-idle-pens-bar', '1');
          let idleHasAny = false;
          for (const grp of ['chicken', 'cow', 'fish']) {
            const extraCow = grp === 'cow' ? ((hasPubCow ? 1 : 0) + (hasVillaCow ? 1 : 0)) : 0;
            const cap = (baseSlots[grp] || 0) + (rn.leased ? (rLease[grp] || 0) : 0) + extraCow;
            const used = (rn.pens || []).filter((p) => p.group === grp).length;
            if (cap - used > 0 && emptyByGrp[grp].length) {
              idleHasAny = true;
              const grpTxt = grp === 'chicken' ? '禽舍' : grp === 'cow' ? '畜棚' : '鱼塘';
              const gWrap = el('span', 'lf-sticky-seg');
              gWrap.append(el('span', 'lf-muted', `${grpTxt}空${cap - used}`));
              const sel = document.createElement('select'); sel.className = 'lf-select';
              for (const a of emptyByGrp[grp]) { const o = document.createElement('option'); o.value = a.id; o.textContent = `${a.name} ¥${a.price}`; sel.append(o); }
              const ab = el('button', 'lf-btn sm farm-act', '放养'); ab.type = 'button';
              ab.addEventListener('click', () => runOp('ranchBuy', { animal: sel.value }, ab));
              gWrap.append(sel, ab); idleBar.append(gWrap);
            }
          }
          ranchCard.append(penGrid);
          if (idleHasAny) ranchCard.append(idleBar);
          farmSec.append(ranchCard);

          // 最近收成（含四档中文品质、来源与经手方式）
          const recentHarvests = Array.isArray(d.recentHarvests) ? d.recentHarvests : [];
          const harvestCard = el('div', 'lf-card');
          harvestCard.setAttribute('data-recent-harvests-card', '1');
          const hvHead = el('div', 'lf-mkt-head');
          hvHead.append(headingWithHelp('h3', '🌾 最近收成（含品质）', 'career_recent_harvests', modal));
          if (recentHarvests.length) {
            hvHead.append(el('span', 'lf-chip info', `近 ${recentHarvests.length} 笔`));
          }
          harvestCard.append(hvHead);
          if (!recentHarvests.length) {
            harvestCard.append(el('p', 'lf-muted', '暂无近期收成记录；菜地收割、牧场采收/起塘或帮手代收后，会在这里保留最近 15 笔产物与品质。'));
          } else {
            const HARVEST_SOURCE_LABEL = { farm: '菜地', ranch_collect: '牧场采收', ranch_harvest: '牧场出栏', pond: '鱼塘起塘' };
            const HARVEST_ACTOR_LABEL = { pet: '桌宠亲收', user: '手动代劳', helper: '帮手代管', neighbor: '街坊代管' };
            const HARVEST_QUALITY_LABEL = { common: '普通', good: '良品', fine: '精品', exquisite: '臻品' };
            const buildHarvestRow = (rec) => {
              const row = el('div', 'lf-harvest-row');
              row.setAttribute('data-harvest-row', '1');
              const qId = Object.prototype.hasOwnProperty.call(HARVEST_QUALITY_LABEL, rec.quality) ? rec.quality : 'common';
              const qLabel = HARVEST_QUALITY_LABEL[qId];
              const main = el('div', 'lf-harvest-main');
              const pill = el('span', `lf-q-pill ${qId}`, qLabel);
              pill.setAttribute('data-harvest-quality', qId);
              main.append(pill, el('span', 'lf-harvest-name', `${rec.name || '农牧产出'}×${Math.max(1, Math.round(Number(rec.qty) || 1))}`));
              if (rec.plotLabel && rec.plotLabel !== rec.name) {
                main.append(el('span', 'lf-muted', `（${rec.plotLabel}）`));
              }
              const meta = el('div', 'lf-harvest-meta');
              meta.append(el('span', 'lf-cat-pill', HARVEST_SOURCE_LABEL[rec.source] || '农牧'));
              const actorTxt = rec.actor === 'neighbor' && rec.actorName
                ? `街坊·${rec.actorName}`
                : (HARVEST_ACTOR_LABEL[rec.actor] || '农牧收成');
              meta.append(el('span', 'lf-cat-pill', actorTxt));
              const ts = Number.isFinite(Date.parse(rec.at || '')) ? fmtLocal(rec.at, 'mdhm') : '';
              if (ts) meta.append(el('span', 'lf-harvest-time', ts));
              row.append(main, meta);
              return row;
            };
            for (const rec of recentHarvests.slice(0, 5)) {
              harvestCard.append(buildHarvestRow(rec));
            }
            if (recentHarvests.length > 5) {
              const more = recentHarvests.slice(5, 15);
              const moreFold = el('details', 'lf-fold');
              moreFold.setAttribute('data-recent-harvests-fold', '1');
              moreFold.style.marginTop = '6px';
              const moreSum = el('summary', null, `查看更多收成（其余 ${more.length} 笔）`);
              const moreHint = el('span', 'hint');
              moreSum.append(moreHint);
              const moreBody = el('div', null);
              for (const rec of more) moreBody.append(buildHarvestRow(rec));
              moreFold.append(moreSum, moreBody);
              bindFoldState(moreFold, fUi.foldOpen, 'recentHarvests', moreHint, '点击展开', '点击收起');
              harvestCard.append(moreFold);
            }
          }
          farmSec.append(harvestCard);

          // 农牧帮手 / 邻里代管
          const helperCard = el('div', 'lf-card action-zone');
          const fh = d.farmHelper || { mode: 'off', preferNeighbor: true };
          helperCard.append(headingWithHelp('h3', `农牧代管帮手（当前：${fh.mode === 'off' ? '未雇用' : fh.mode === 'full' ? '全托管' : '日常照料'}）`, 'career_farm_helper', modal));
          const hRow = el('div', 'lf-chips');
          const hc = el('button', 'lf-btn sm farm-act', '雇日常照料(¥12/天)');
          hc.title = '每日自动浇水、喂食（实扣饲料）并收鸡蛋/牛奶入储物篮；当日活干完 0 元免扣。';
          hc.type = 'button'; hc.addEventListener('click', () => runOp('hireHelper', { mode: 'care' }, hc));
          const hf = el('button', 'lf-btn sm farm-act', '雇农牧全托管(¥20/天)');
          hf.title = '含照料全部内容，外加自动收割成熟蔬菜与起塘鱼塘（不出栏鸡牛）；当日活干完 0 元免扣。';
          hf.type = 'button'; hf.addEventListener('click', () => runOp('hireHelper', { mode: 'full' }, hf));
          hRow.append(hc, hf);
          if (fh.mode !== 'off') {
            const hu = el('button', 'lf-btn sm danger', '停雇');
            hu.type = 'button'; hu.addEventListener('click', () => runOp('unhireHelper', {}, hu));
            hRow.append(hu);
          }
          helperCard.append(hRow);
          helperCard.append(el('p', 'lf-note-line', 'Hub 模式下优先找同城街坊代管（未成才走系统自动兜底，最多追补 7 天）；现金不够工钱自动暂停绝不倒欠；绝不擅自出栏产蛋产奶的鸡牛。'));
          farmSec.append(helperCard);

          // 农牧规则攻略与 35 种子 / 20 养殖图鉴（默认收起）
          const farmGuideCard = el('div', 'lf-card');
          const gFold = el('details', 'lf-fold');
          const gSum = el('summary', null, '农牧场规则与收益攻略');
          const gHint = el('span', 'hint');
          gSum.append(gHint);
          const gBody = el('div', null);
          gBody.append(
            el('p', 'lf-sec', '1. 蔬菜需每日浇水且可每季施 1 次肥：累计浇水 ≥2 次产量 +1，应季节气再 +1，有机堆肥/钾肥/营养液各自提速或增产。'),
            el('p', 'lf-sec', '2. 鸡牛育成后持续产蛋奶（留栏越久越划算）；育珠蚌持续产珠受自动保护；城郊菜地首签 ¥100 / 月租 ¥150，城郊牧场首签 ¥180 / 月租 ¥240。'),
          );
          gFold.append(gSum, gBody);
          bindFoldState(gFold, fUi.foldOpen, 'guide', gHint, '点击展开攻略', '点击收起');
          farmGuideCard.append(gFold);

          const seedsFold = el('details', 'lf-fold');
          seedsFold.style.marginTop = '8px';
          const seedsSum = el('summary', null, `全部种子图鉴 (${seeds.length} 种)`);
          const seedsHint = el('span', 'hint');
          seedsSum.append(seedsHint);
          const sWrap = el('div', 'lf-table-wrap');
          const sTab = el('table', 'lf-table');
          const sHead = document.createElement('thead');
          const sHr = document.createElement('tr');
          for (const tCol of ['作物', '售价', '天数', '产量', '宜季/提示']) sHr.append(el('th', null, tCol));
          sHead.append(sHr);
          const sBody = document.createElement('tbody');
          for (const sd of seeds) {
            const tr = document.createElement('tr');
            const sDays = sd.growHours ? Math.max(1, Math.round(sd.growHours / 24)) : (sd.days || '?');
            tr.append(el('td', null, sd.name), el('td', null, `¥${sd.price}`), el('td', null, `${sDays}天`), el('td', null, `${sd.baseYield}份`), el('td', null, sd.note || '—'));
            sBody.append(tr);
          }
          sTab.append(sHead, sBody);
          sWrap.append(sTab);
          seedsFold.append(seedsSum, sWrap);
          bindFoldState(seedsFold, fUi.foldOpen, 'seeds', seedsHint, `共 ${seeds.length} 种 · 点击展开`, '点击收起');
          farmGuideCard.append(seedsFold);

          const animalsFold = el('details', 'lf-fold');
          animalsFold.style.marginTop = '8px';
          const animalsSum = el('summary', null, `全部养殖图鉴 (${animals.length} 种)`);
          const animalsHint = el('span', 'hint');
          animalsSum.append(animalsHint);
          const aWrap = el('div', 'lf-table-wrap');
          const aTab = el('table', 'lf-table');
          const aHead = document.createElement('thead');
          const aHr = document.createElement('tr');
          for (const tCol of ['品种', '购价', '喂费', '育成', '副产/出栏说明']) aHr.append(el('th', null, tCol));
          aHead.append(aHr);
          const aBody = document.createElement('tbody');
          for (const an of animals) {
            const tr = document.createElement('tr');
            const aDays = an.matureHours ? Math.max(1, Math.round(an.matureHours / 24)) : (an.days || '?');
            tr.append(el('td', null, an.name), el('td', null, `¥${an.price}`), el('td', null, `¥${an.feedCost}/次`), el('td', null, `${aDays}天`), el('td', null, an.note || '—'));
            aBody.append(tr);
          }
          aTab.append(aHead, aBody);
          aWrap.append(aTab);
          animalsFold.append(animalsSum, aWrap);
          bindFoldState(animalsFold, fUi.foldOpen, 'animals', animalsHint, `共 ${animals.length} 种 · 点击展开`, '点击收起');
          farmGuideCard.append(animalsFold);
          farmSec.append(farmGuideCard);
}

const panels = {
    /* ==================================================================
     * 1. 此刻（now）—— 4 组轻量只读卡片 + 动态插件插槽
     * ================================================================== */
    now: {
      async mount(ctx) {
        const lang = ctx.language === 'en' ? 'en' : 'zh';
        const wrap = el('div', 'lf');
        const msg = el('p', 'lf-muted', t(lang, 'loading'));
        wrap.append(msg);
        ctx.root.innerHTML = '';
        ctx.root.append(wrap);
        ensureStyle(ctx.root);

        const mountGuard = createMountGuard(ctx);
        const modal = createViewerModal(wrap);
        const navInit = consumePanelNavIntent('now', ctx);
        let subTab = navInit.subTab === 'schedule' ? 'schedule' : 'overview';
        let buffDetail = null;
        let townBuffsOpen = false;
        let lastSnap = null;
        let alive = true;
        let careMsg = '';
        let hubSetupMsg = '';
        let sponsorUrl = '';
        let sponsorLoaded = false;
        let sponsorErr = '';
        let goalForm = null;
        let goalMsg = '';
        let goalBusy = false;
        const foldOpen = { help: false, sponsor: false, moodDetail: false, guide: false, townLife: false, festival: false, placeMeta: false };

        const headerSlot = el('div', null);
        const subBar = el('div', 'lf-sub-bar');
        const subCapSlot = el('div', null);
        const helpBtnSlot = el('div', null);
        subBar.append(subCapSlot, helpBtnSlot);
        const overviewSec = el('div', 'lf-subpanel lf-airy-overview');
        const scheduleSec = el('div', 'lf-subpanel');
        scheduleSec.setAttribute('data-now-schedule-sec', '1');
        let scheduleUnmount = null;
        let scheduleMounted = false;
        let refreshSchedule = null;
        let invalidateSchedule = null;
        let currentToday = null;
        let lastTodaySig = '';
        let lastNoticesSig = '';
        let lastTownLifeSig = '';
        let overviewRead = 0;
        const acceptSchedule = scheduleSnapshotGuard();
        const isNowHidden = () => typeof document !== 'undefined' && Boolean(document.hidden);
        const isSleepingOf = (s) => (s ? (('asleep' in s) ? Boolean(s.asleep) : Boolean(s.uiV2?.header?.isSleeping)) : false);
        const scheduleLiveCtx = (snap) => {
          const actSnap = (snap && snap.activity !== undefined) ? snap : lastSnap;
          const asleepSnap = (snap && snap.asleep !== undefined) ? snap : lastSnap;
          const clkSnap = (snap && (snap.herLocalDateKey || snap.herLocalClock || snap.clock || Number.isFinite(snap.snapshotAtMs))) ? snap : lastSnap;
          return {
            activity: currentActivity(actSnap),
            asleep: isSleepingOf(asleepSnap),
            hasOwnCash: Number.isFinite(snap?.money?.ownCash),
            nowDateKey: clkSnap?.herLocalDateKey || '',
            nowClock: clkSnap?.herLocalClock || clkSnap?.clock || '',
            snapshotAtMs: Number.isFinite(clkSnap?.snapshotAtMs) ? clkSnap.snapshotAtMs : NaN,
          };
        };
        const paintToday = (d) => {
          const live = scheduleLiveCtx(d);
          renderScheduleTodayCard(scheduleTodayBox, currentToday, modal, lang, live);
          // 左栏「当前 / 下一项」轻预告（与右栏时间线同一单源配对，380/520 首屏直读）
          glanceStrip.innerHTML = '';
          const focusInfo = resolveScheduleFocus(currentToday?.items, live, currentToday?.dateKey || '');
          const suspended = focusInfo.sorted.filter(it => it.status === 'suspended').length;
          const curRow = el('div', 'lf-airy-glance-row');
          if (live.asleep) {
            curRow.append(el('span', 'lf-airy-glance-k', t(lang, 'glanceCurrent')), el('span', 'lf-airy-glance-v', '安睡中'));
          } else if (focusInfo.liveLabel) {
            curRow.append(el('span', 'lf-airy-glance-k', t(lang, 'glanceCurrent')), el('span', 'lf-airy-glance-v', focusInfo.liveLabel));
          } else {
            curRow.append(el('span', 'lf-airy-glance-v', t(lang, 'idleNow')));
          }
          const nextRow = el('div', 'lf-airy-glance-row is-next');
          nextRow.append(el('span', 'lf-airy-glance-k', t(lang, 'glanceNext')));
          let nextVal = '';
          if (focusInfo.nextIdx >= 0) {
            const ni = focusInfo.sorted[focusInfo.nextIdx];
            nextVal = `${ni.time ? `${ni.time} ` : ''}${displayText(ni.title) || '—'}`;
          } else if (focusInfo.ambiguous) {
            nextVal = t(lang, 'glanceAmbiguous');
          } else if (!Array.isArray(currentToday?.items)) {
            nextVal = t(lang, 'scheduleUnavailable');
          } else if (suspended) {
            nextVal = t(lang, 'glanceSuspended', { n: suspended });
          } else if (!focusInfo.sorted.length) {
            nextVal = t(lang, 'glanceNoNext');
          } else if (focusInfo.pastDueSet.size > 0) {
            nextVal = t(lang, 'glanceRestPastDue', { n: focusInfo.pastDueSet.size });
          } else if (focusInfo.activeIdx >= 0) {
            nextVal = t(lang, 'glanceRestDone');
          } else {
            nextVal = t(lang, 'glanceAllDone');
          }
          nextRow.append(el('span', 'lf-airy-glance-v', nextVal));
          glanceStrip.append(curRow, nextRow);

          // 紧急待处理事项条（首屏外置，绝不藏进折叠；同屏去重不再在 rhythmCard 重复渲染）
          const urgentSrc = (d && 'pending' in d) ? d : lastSnap;
          urgentStrip.innerHTML = '';
          const pendItems = Array.isArray(urgentSrc?.pending) ? urgentSrc.pending : [];
          const overItems = Array.isArray(urgentSrc?.overdue) ? urgentSrc.overdue : [];
          const pledgeItems = Array.isArray(urgentSrc?.pledges) ? urgentSrc.pledges : [];
          if (pendItems.length || overItems.length || pledgeItems.length) {
            urgentStrip.hidden = false;
            urgentStrip.append(el('strong', null, t(lang, 'urgentTitle')));
            for (const x of overItems) urgentStrip.append(el('span', 'lf-chip bad', `到期未做：${x.what}`));
            for (const x of pendItems) urgentStrip.append(el('span', 'lf-chip warn', `悬着：${x.what}${x.blockedLabel ? `（${x.blockedLabel}）` : ''}`));
            for (const x of pledgeItems) urgentStrip.append(el('span', 'lf-chip info', `说好了：${x.what}`));
          } else {
            urgentStrip.hidden = true;
          }
        };
        const acceptToday = (snap, opts) => {
          const allowConflict = Boolean(opts?.allowScheduleConflict && isAuthoritativeScheduleConflict(snap));
          const today = snap?.uiV2?.scheduleToday;
          if (!alive || !mountGuard.isActive() || !snap || !isValidScheduleToday(today)) return false;
          if (!allowConflict && isErrorPayload(snap)) return false;
          /* 无论活动签名是否变化，先完成整包结构、日程契约、新鲜度与非变更版号检验，全部通过后才调用有状态的 acceptSchedule。 */
          if (snap !== lastSnap && lastSnap) {
            if (!isFullPanelSnap(snap, { allowScheduleConflict: allowConflict })) return false;
            if (!isFreshSnapshot(snap, lastSnap)) return false;
          }
          if (!acceptSchedule.canAccept(snap)) return false;
          const prevSig = activeSigOf(lastSnap);
          const hasAct = hasActivityPayload(snap, { allowScheduleConflict: allowConflict });
          const nextSig = hasAct ? activeSigOf(snap) : prevSig;
          if (snap !== lastSnap && hasAct && nextSig !== prevSig) {
            return render(snap, { passive: !allowConflict, allowScheduleConflict: allowConflict });
          }
          if (!acceptSchedule(snap)) return false;
          if (!allowConflict) acceptTown(snap);
          currentToday = today;
          const prevSnap = lastSnap;
          const changed = Boolean(prevSnap && prevSnap !== snap
            && (currentActivity(prevSnap)?.label !== currentActivity(snap)?.label || isSleepingOf(prevSnap) !== isSleepingOf(snap)));
          // 嵌入日程页回传的是 scheduleSnapshot（无 vitals/money/pending），严禁覆盖概览 lastSnap。
          if (!lastSnap || (snap.vitals && snap.money)) lastSnap = snap;
          const live = scheduleLiveCtx(snap);
          const fc = resolveScheduleFocus(today.items, live, today.dateKey || '');
          const urgentSrc = ('pending' in snap) ? snap : lastSnap;
          const todaySig = JSON.stringify([
            today,
            live.activity?.label || '',
            live.asleep,
            fc.activeIdx,
            fc.nextIdx,
            fc.ambiguous,
            [...fc.pastDueSet],
            urgentSrc?.pending || null,
            urgentSrc?.overdue || null,
            urgentSrc?.pledges || null,
          ]);
          if (todaySig !== lastTodaySig) {
            lastTodaySig = todaySig;
            paintToday(snap);
          }
          if (changed && paintResidence) {
            paintResidence(snap);
            pulseNow();
          }
          return true;
        };
        acceptToday.canAccept = acceptSchedule.canAccept;
        const subLine = el('p', 'lf-sub', '实时观察需求、五维心情、意向与软节律；日常作息与去向由桌宠自己拿主意。');
        const heroChipsBox = el('div', 'lf-hero-chips');
        heroChipsBox.hidden = true;
        const buffPopBox = el('div', 'lf-buff-pop');
        buffPopBox.hidden = true;
        const alertBox = el('div', 'lf-alert');
        alertBox.hidden = true;
        const urgentStrip = el('div', 'lf-airy-urgent');
        urgentStrip.hidden = true;
        urgentStrip.setAttribute('data-airy-urgent', '1');
        const hubBanner = el('div', 'lf-guide-box');
        hubBanner.hidden = true;
        const noticeStrip = el('div', 'lf-notice-row');
        const townLife = el('details', 'lf-town');
        townLife.setAttribute('data-fold-key', 'townLife');
        townLife.addEventListener('toggle', () => { foldOpen.townLife = Boolean(townLife.open); });
        const renderNotices = d => {
          // 1) 首页只读公告栏（默认 1 条 + 抽屉展开最多 10 条）
          const nb = (d.uiV2 && d.uiV2.noticeBoard) || d.noticeBoard || [];
          const nbSig = JSON.stringify(nb);
          if (nbSig === lastNoticesSig) return;
          lastNoticesSig = nbSig;
          noticeStrip.innerHTML = '';
          noticeStrip.hidden = nb.length === 0;
          if (nb.length) {
            const latest = nb[0];
            const left = el('div', null);
            const dot = el('span', 'lf-dot');
            dot.style.background = latest.category === 'market' ? 'var(--cash-own)' : latest.category === 'ledger' ? 'var(--cash-allow)' : 'var(--action-farm)';
            left.append(dot, el('span', null, (latest.source === 'mayor' ? (latest.pinned ? '置顶布告 · ' : '城主布告 · ') : '')+(latest.title || latest.summary || '')));
            const moreBtn = el('button', 'lf-btn sm', `共 ${nb.length} 条 ▾`);
            moreBtn.type = 'button';
            moreBtn.addEventListener('click', () => {
              modal.openDrawerList('首页只读公告栏（近 7 天，最多 10 条）', nb.map((x) => ({
                title: x.title || x.summary,
                badge: x.source === 'mayor' ? (x.pinned ? '城主置顶' : '城主布告') : x.category || 'system',
                sub: [x.createdAtMs ? fmtLocal(new Date(x.createdAtMs).toISOString(), 'mdhm') : '',
                  x.source === 'mayor' ? '「'+(x.body || x.summary || '')+'」' : ''].filter(Boolean).join(' · '),
              })));
            });
            noticeStrip.append(left, moreBtn);
          }

        };
        let townPayload, townRevision, townExpiry, heritage, exchangeExpiry, expandedExchange;
        const currentTown=townSnapshotGuard();
        let paintResidence;
        const sameOwner = (d, hub, epoch) => d && d.uiV2?.scheduleToday?.epoch === epoch
          && d.hub?.url === hub?.url && d.hub?.petId === hub?.petId;
        // 复用重读回执和已有的被动快照，只刷新城街相关节点，保留未提交输入。
        const updateResidence = (d, partial = false) => {
          const prev = lastSnap;
          if (!d.town || !d.hub?.enabled || !paintResidence || d === prev
            || !sameOwner(prev,d.hub,d.uiV2?.scheduleToday?.epoch)) return;
          const {residenceNotice,residenceAbsent,authError} = d.hub;
          const moved = prev.town?.id !== d.town.id || prev.town?.name !== d.town.name;
          const actPatch = (!partial && hasActivityPayload(d)) ? extractFiveDimPatch(d) : null;
          const uiV2 = {
            ...prev.uiV2,
            header: {
              ...(prev.uiV2?.header || {}),
              currentPlaceLabel: '',
              ...(actPatch ? { isSleeping: Boolean(actPatch.asleep) } : {}),
            },
          };
          if (moved && partial) {
            // 重读不刷新活动、城史和场次。暂时移除旧城内容，等已有的面板快照。
            townPayload = null;
            lastTownLifeSig = '';
            forgetHeritage();
            renderTownLife(townLife,null);
            renderNotices({});
            uiV2.modSlotCards = uiV2.modSlotCards?.filter(c => c.modId !== 'dlc_companion_hobbies');
          } else if (!partial) uiV2.modSlotCards = d.uiV2.modSlotCards;
          if (moved || !partial && prev.uiV2.modSlotCards?.length !== uiV2.modSlotCards?.length) {
            renderModSlots(slotWidgetsBox,uiV2.modSlotCards,'overview_widgets',modal,{excludeModIds:['life.whale']});
          }
          lastSnap = {
            ...prev,
            uiV2,
            ...(actPatch || {}),
            ...(!partial && Number.isFinite(d.snapshotAtMs) ? { snapshotAtMs: d.snapshotAtMs } : {}),
            ...(!partial && d.vitalsExact ? { vitalsExact: d.vitalsExact } : {}),
            town: d.town,
            townRead: d.townRead,
            street: d.street,
            hub: { ...prev.hub, residenceNotice, residenceAbsent, authError },
          };
          if (partial || moved || prev.street !== d.street || prev.hub.residenceNotice !== residenceNotice
            || prev.hub.authError !== authError || prev.town?.metaVersion !== d.town.metaVersion
            || prev.town?.source !== d.town.source) paintResidence(lastSnap);
        };
        const clearExpiry = () => {
          if (townExpiry?.dispose) townExpiry.dispose();
          else if (townExpiry!=null) ctx.clearTimeout?.(townExpiry);
          townExpiry=null;
          if (exchangeExpiry?.dispose) exchangeExpiry.dispose();
          else if (exchangeExpiry!=null) ctx.clearTimeout?.(exchangeExpiry);
          exchangeExpiry=null;
        };
        const forgetHeritage = () => {
          clearExpiry();
          if (!heritage) return;
          heritage=null;
          townRevision=null;
          lastTownLifeSig='';
          renderTownLife(townLife,townPayload);
        };
        const refreshTown = async () => {
          forgetHeritage();
          try { acceptTown(await ctx.invoke('snapshot',[{passive:true}])); } catch { /* 下次同步再试 */ }
        };
        const acceptTown = d => {
          if (!alive || !mountGuard.isActive() || !d) return;
          if (!currentTown(d)) return;
          updateResidence(d);
          const h=d.heritage;
          const townLifeSig = JSON.stringify([d.mayor ?? null, h?.revision ?? null, h?.synced ?? null, h?.visitor ? h.visitLabel : null, Boolean(h?.exchange?.friends?.length)]);
          clearExpiry();
          if (h?.revision!==townRevision) {
            const open=heritage?.open && heritage.dataset.town===h?.townId;
            heritage=h && heritageDetails(h, q=>ctx.invoke('heritageHistory',[q]),refreshTown);
            townRevision=h?.revision;
            if (heritage) {
              heritage.dataset.town=h.townId;
              heritage.open=!!open;
            }
          }
          if (heritage) {
            const timeEl = heritage.querySelector('.lf-heritage-time');
            const nextTime = '城服记录 · '+h.synced+'（北京时间）';
            if (timeEl && timeEl.textContent !== nextTime) timeEl.textContent = nextTime;
            townExpiry=ctx.timeout?.(forgetHeritage,h.validForMs);
          }
          renderNotices(d);
          townPayload=d.mayor;
          const ttl=h?.exchange?.friends?.length ? h.exchange.validForMs-Math.max(0,Date.now()-h.exchange.sentAt) : 0;
          if (townLifeSig === lastTownLifeSig && !(townPayload && ttl > 0)) return;
          lastTownLifeSig = townLifeSig;
          const lastExchange=townLife.querySelector?.('.lf-exchange');
          if (lastExchange) expandedExchange=lastExchange.open ? lastExchange.dataset.town : null;
          if (!h || h.townId!==expandedExchange) expandedExchange=null;
          renderTownLife(townLife,townPayload,heritage,h?.visitor && h.visitLabel,ttl>0);
          if (townPayload && ttl>0) {
            const card=exchangeDetails(h);
            card.open=expandedExchange===h.townId;
            heritage.after(card);
            exchangeExpiry=ctx.timeout?.(()=>{
              if (!card.isConnected) return;
              expandedExchange=card.open?h.townId:null;
              lastTownLifeSig='';
              renderTownLife(townLife,townPayload,heritage,h.visitor && h.visitLabel);
            },ttl);
          }
        };
        const adBanner = el('div', 'lf-card v31-ad-banner');
        adBanner.hidden = true;
        const adPlazaInline = el('div', 'lf v31-ad-plaza-inline');
        adPlazaInline.hidden = true;
        adPlazaInline.setAttribute('data-ad-plaza-inline', '1');
        const careBanner = el('div', 'lf-care-box');
        careBanner.hidden = true;
        const lightCondBox = el('div', 'lf-hero-chips');
        lightCondBox.hidden = true;
        const glanceStrip = el('div', 'lf-airy-glance');
        glanceStrip.setAttribute('data-airy-glance', '1');
        const metaFold = el('details', 'lf-fold lf-meta-fold');
        metaFold.setAttribute('data-fold-key', 'placeMeta');
        const metaSum = el('summary', null);
        const metaSumText = el('span', 'lf-meta-sum');
        const metaHint = el('span', 'hint');
        metaSum.append(metaSumText, metaHint);
        const note = el('div', 'lf-note lf-airy-meta');
        note.hidden = true;
        metaFold.append(metaSum, note);
        bindFoldState(metaFold, foldOpen, 'placeMeta', metaHint, t(lang, 'metaFoldExpand'), t(lang, 'metaFoldCollapse'));
        const festivalCard = el('details', 'lf-fold lf-festival-fold');
        festivalCard.hidden = true;
        festivalCard.setAttribute('data-lf-card', 'festival-banner');
        festivalCard.setAttribute('data-fold-key', 'festival');
        festivalCard.addEventListener('toggle', () => { foldOpen.festival = Boolean(festivalCard.open); });
        const festivalPreviewBar = el('div', 'lf-festival-preview');
        festivalPreviewBar.hidden = true;
        festivalPreviewBar.setAttribute('data-lf-festival-preview', '1');

        const whoCard = el('div', 'lf-card lf-airy-metrics');
        const heroGrid = el('div', 'lf-airy-hero');
        heroGrid.setAttribute('data-airy-hero', '1');
        const vitalsMoodCard = el('div', 'lf-card lf-airy-pane');
        const todayCol = el('div', 'lf-airy-pane lf-airy-today-col');
        const rhythmCard = el('div', 'lf-card lf-rhythm-flat');
        const slotWidgetsBox = el('div', null);
        const guideCard = el('div', 'lf-card');
        const footFoldCard = el('div', 'lf-card lf-airy-foot-folds');
        const scheduleTodayBox = el('div', 'lf-card');
        scheduleTodayBox.hidden = true;
        scheduleTodayBox.setAttribute('data-lf-card', 'schedule-today');
        const todayFoot = el('div', 'lf-airy-today-foot');
        const openSchedBtn = el('button', 'lf-airy-link-btn', t(lang, 'openScheduleBtn'));
        openSchedBtn.type = 'button';
        openSchedBtn.setAttribute('data-focus-key', 'open-schedule-tab');
        openSchedBtn.addEventListener('click', () => {
          subTab = 'schedule';
          const refresh = refreshSchedule;
          if (lastSnap) render(lastSnap);
          const tabBtn = subCapSlot.querySelector && subCapSlot.querySelector('[data-sub-tab="schedule"]');
          if (tabBtn && typeof tabBtn.focus === 'function') {
            try { tabBtn.focus({ preventScroll: true }); } catch { tabBtn.focus(); }
          }
          refresh?.();
        });
        todayFoot.append(openSchedBtn);
        todayCol.append(scheduleTodayBox, todayFoot);
        heroGrid.append(vitalsMoodCard, todayCol);
        const secondaryBox = el('div', 'lf-airy-secondary');
        secondaryBox.setAttribute('data-airy-secondary', '1');
        secondaryBox.append(
          el('div', 'lf-airy-secondary-label', t(lang, 'secondarySectionNote')),
          hubBanner,
          townLife,
          adBanner,
          adPlazaInline,
          festivalPreviewBar,
          festivalCard,
          heroChipsBox,
          rhythmCard,
          slotWidgetsBox,
          guideCard,
        );
        overviewSec.append(subLine, buffPopBox, alertBox, careBanner, lightCondBox, noticeStrip, urgentStrip, heroGrid, whoCard, secondaryBox, footFoldCard);
        wrap.append(headerSlot, subBar, overviewSec, scheduleSec);

        const navigateFromGuide = (targetPanel, targetSubTab, targetStudioTab) => {
          if (targetPanel === 'now') {
            clearPendingNavIntent();
            subTab = targetSubTab === 'schedule' ? 'schedule' : 'overview';
            const refresh = refreshSchedule;
            if (lastSnap) render(lastSnap);
            refresh?.();
            return;
          }
          navigateCrossPanel(ctx, targetPanel, targetSubTab, targetStudioTab);
        };

        const ensureScheduleMounted = () => {
          if (!mountGuard.isActive() || scheduleMounted || !panels.schedule || typeof panels.schedule.mount !== 'function') return;
          scheduleMounted = true;
          const schCtx = {
            ...ctx,
            root: scheduleSec,
            embedded: true,
            onNavigate: navigateFromGuide,
            onReady: (refresh, dispose, invalidate) => {
              if (!mountGuard.isActive()) { dispose(); return; }
              scheduleUnmount = dispose;
              refreshSchedule = refresh;
              invalidateSchedule = typeof invalidate === 'function' ? invalidate : null;
              overviewRead++;
            },
            getPollEpoch: () => pollEpoch,
            onSnapshot: acceptToday,
            invoke: (method, args) => {
              const mapped = method === 'snapshot' || method === 'list' || method === '' ? 'scheduleSnapshot' : method;
              return ctx.invoke(mapped, args);
            },
          };
          panels.schedule.mount(schCtx).then((dispose) => {
            if ((!alive || !mountGuard.isActive()) && typeof dispose === 'function') dispose();
            else scheduleUnmount = typeof dispose === 'function' ? dispose : null;
          }).catch(() => {});
        };

        const drawBuffPopover = () => {
          buffPopBox.innerHTML = '';
          buffPopBox.hidden = !buffDetail;
          if (!buffDetail) return;
          buffPopBox.append(el('strong', null, `✨ ${buffDetail.label}（余 ${buffDetail.remainingHours}h）`));
          buffPopBox.append(el('div', null, buffDetail.summary || '生活增益持续中'));
        };

        let currentAdBoard = null;
        let adPlazaOpen = false;
        let adBannerJumpBtn = null;
        let adBannerHint = null;
        const syncAdPlazaInline = () => {
          if (!adPlazaOpen || !currentAdBoard) {
            adPlazaInline.hidden = true;
            adPlazaInline.innerHTML = '';
            adPlazaInline.setAttribute('data-ad-plaza-open', '0');
            if (adBannerJumpBtn) adBannerJumpBtn.setAttribute('aria-expanded', 'false');
            if (adBannerHint) adBannerHint.textContent = '点击就地展开「街口招贴广场」';
            return;
          }
          adPlazaInline.hidden = false;
          adPlazaInline.setAttribute('data-ad-plaza-open', '1');
          if (adBannerJumpBtn) adBannerJumpBtn.setAttribute('aria-expanded', 'true');
          if (adBannerHint) adBannerHint.textContent = '点击收起「街口招贴广场」';
          renderAdPlazaInto(adPlazaInline, currentAdBoard, modal);
        };

        let pulseNow = () => {};
        const render = (d, opts) => {
          const allowConflict = Boolean(opts?.allowScheduleConflict && isAuthoritativeScheduleConflict(d));
          if (!alive || !mountGuard.isActive()) return false;
          if (!allowConflict && isErrorPayload(d)) return false;
          if (opts?.passive && isNowHidden()) return false;
          if (d !== lastSnap) {
            if (lastSnap) {
              if (!isFullPanelSnap(d, { allowScheduleConflict: allowConflict })) return false;
              if (lastSnap.uiV2?.scheduleToday && !d.uiV2?.scheduleToday) return false;
              if (!isFreshSnapshot(d, lastSnap)) return false;
            }
            if (!opts?.skipAcceptSchedule && (d.uiV2?.scheduleToday || d.scheduleEpoch) && !acceptSchedule.canAccept(d)) return false;
            if (!opts?.skipAcceptSchedule && (d.uiV2?.scheduleToday || d.scheduleEpoch) && !acceptSchedule(d)) return false;
          }
          const preserved = capturePanelState(wrap);
          lastSnap = d;
          msg.hidden = true; msg.textContent = '';
          note.hidden = true; note.innerHTML = '';

          subCapSlot.innerHTML = '';
          subCapSlot.append(createSubCapsules([
            { id: 'overview', label: '概览' },
            { id: 'schedule', label: '日程与规划' },
          ], subTab, (next) => {
            subTab = next;
            const refresh = refreshSchedule;
            render(lastSnap);
            refresh?.();
          }));
          helpBtnSlot.innerHTML = '';
          helpBtnSlot.append(createSectionHelpBtn(subTab === 'schedule' ? 'now_schedule' : 'now_overview', modal));
          overviewSec.hidden = subTab !== 'overview';
          scheduleSec.hidden = subTab !== 'schedule';
          if (subTab === 'schedule') ensureScheduleMounted();
          const todayAccepted = acceptToday(d, opts);
          if (!todayAccepted && !currentToday) paintToday(d);
          if (!allowConflict && !todayAccepted) acceptTown(d);
          const paintHeader = (d, initial = false) => {
            headerSlot.innerHTML = '';
            renderStickyHeader(headerSlot, d, lang, (bf) => {
              buffDetail = buffDetail && buffDetail.buffId === bf.buffId ? null : bf;
              drawBuffPopover();
            }, { modal, onNavigate: navigateFromGuide, fetchGuide: () => ctx.invoke('guide', [{ action: 'full' }]) });
            if (initial) pulseNow();

            const buffTexts = fmtTownBuffs(d.town && d.town.buffs);
            heroChipsBox.innerHTML = '';
            heroChipsBox.hidden = buffTexts.length === 0;
            if (buffTexts.length) {
              const toggleBtn = el('button', 'lf-buff-toggle', `📍 ${(d.town && d.town.name) || '本城'}加成 (${buffTexts.length}) ${townBuffsOpen ? '▴' : '▾'}`);
              toggleBtn.type = 'button';
              toggleBtn.setAttribute('data-town-buff-toggle', '1');
              toggleBtn.addEventListener('click', () => { townBuffsOpen = !townBuffsOpen; render(lastSnap); });
              heroChipsBox.append(toggleBtn);
              if (townBuffsOpen) {
                for (const bt of buffTexts) heroChipsBox.append(el('span', 'lf-chip info', bt));
              }
            }

            // 独立报错区（lf-alert，不混入 lf-note）
            alertBox.innerHTML = '';
            const errMsg = d.hub && d.hub.authError ? d.hub.authError : '';
            alertBox.hidden = !errMsg;
            if (errMsg) {
              alertBox.append(el('div', 't', '总服连接报错（未动你原本的城市设定）'), el('div', null, errMsg));
            }
          };
          paintHeader(d,true);
          // 未配总服快速填入横幅（https://hub.cooppetsjourney.top）
          hubBanner.innerHTML = '';
          const recUrl = d.hubRecommendedUrl || (d.hub && d.hub.recommendedUrl) || '';
          const needHubFill = Boolean(recUrl && !d.hubConfigured && !(d.hub && d.hub.configured));
          hubBanner.hidden = !needHubFill;
          if (needHubFill) {
            hubBanner.append(el('span', null, `推荐联机总服：${recUrl} `));
            const fillBtn = el('button', 'lf-btn sm primary', '一键填入总服');
            fillBtn.type = 'button';
            fillBtn.addEventListener('click', () => {
              if (!ctx.setConfig) return;
              fillBtn.disabled = true;
              ctx.setConfig('life.main', { 'worlds.life.hubUrl': recUrl })
                .then(() => ctx.invoke('reloadTown'))
                .then(() => { hubSetupMsg = '已填入总服地址 ✓'; render(lastSnap); })
                .catch(() => { fillBtn.disabled = false; });
            });
            hubBanner.append(fillBtn);
            if (hubSetupMsg) hubBanner.append(el('span', 'lf-muted', ` ${hubSetupMsg}`));
          }

          acceptTown(d);
          townLife.open = Boolean(foldOpen.townLife);

          // 生病静养横幅（保留 data-care 与每日照料回执）
          careBanner.innerHTML = '';
          if (d.houseboundSick && (d.houseboundSick.sick !== false)) {
            careBanner.hidden = false;
            const sk = d.houseboundSick;
            const sc = d.sickCare || {};
            const usedCnt = Number(sc.todayCount ?? sc.usedToday ?? 0);
            const capCnt = Number(sc.dailyCap ?? 1);
            const sickInTrip = Boolean(sk.inTrip ?? (d.journey && d.journey.inTrip));
            careBanner.append(el('div', 'lf-care-head', `${sickInTrip ? '🤒 旅途生病静养中' : '🤒 生病闭门静养中'}（${sk.text || sk.label || '身体不适'} · 还剩约 ${sk.hoursLeft} 小时痊愈）`));
            careBanner.append(el('div', 'lf-care-sub', `可点击下方协助缓解（每日至多 ${capCnt} 次，今日已用 ${usedCnt} 次）：`));
            const row = el('div', 'lf-care-row');
            for (const opt of (sc.options || [
              { id: 'medicine', label: '买药送来', hoursCut: 4 },
              { id: 'soup', label: '熬热姜枣粥', hoursCut: 3 },
            ])) {
              const cutH = opt.hoursCut ?? opt.cutHours ?? 3;
              const b = el('button', 'lf-btn sm primary', `${opt.label}（缩短 ${cutH}h）`);
              b.type = 'button';
              b.setAttribute('data-care', opt.id);
              b.disabled = usedCnt >= capCnt;
              b.addEventListener('click', () => {
                b.disabled = true;
                ctx.invoke('care', [{ kind: opt.id }]).then((res) => {
                  careMsg = res?.ok === true ? res.message || '今日已照料 ✓' : writeError(res, '今天没照料成');
                  render(res?.ok === true ? res : lastSnap);
                }).catch(() => { careMsg = unconfirmed; render(lastSnap); });
              });
              row.append(b);
            }
            careBanner.append(row);
            if (careMsg || usedCnt > 0) {
              careBanner.append(el('div', 'lf-sec', `${usedCnt > 0 ? '今日已照料 ✓ · ' : ''}${careMsg ? `${careMsg} · ` : ''}还剩约 ${sk.hoursLeft} 小时`));
            }
          } else {
            careBanner.hidden = true;
          }

          // 轻量负面状态芯片（非闭门病症，例如熬夜后的 sleep_deprived）：文案 + 剩余小时。
          // 沿用 lf-chip 的 CSS 变量配色，深色模式不裸写颜色值。
          lightCondBox.innerHTML = '';
          const lightConds = (d.conditions || []).filter((c) => {
            if (!c || typeof c.until !== 'string' || Date.parse(c.until) <= Date.now()) return false;
            if (d.houseboundSick && d.houseboundSick.id === c.id) return false;
            return !['cold', 'overwork', 'exhausted'].includes(c.id);
          });
          lightCondBox.hidden = lightConds.length === 0;
          for (const c of lightConds) {
            const hrs = Math.max(1, Math.ceil((Date.parse(c.until) - Date.now()) / 3_600_000));
            lightCondBox.append(el('span', 'lf-chip warn', `${c.text || c.id}（余 ${hrs}h）`));
          }

          // 旅行 / 城门 / 节气 / 天气摘要（放入折叠 metaFold，不重复「正在：...」与顶栏进度）
          const effPlacePhase = effectivePanelPhase(d);
          const paintNote = (d) => {
            note.innerHTML = '';
            const placeNowTxt = d.journey?.installed
              ? (effPlacePhase === 'traveling'
                ? `前往${d.journey.destinationCity || d.journey.to || '?'}途中`
                : effPlacePhase === 'staying'
                  ? `${d.journey.city || '外地'}旅居中`
                  : `居家${d.street ? `·${d.street}` : ''}`)
              : `居家${d.street ? `·${d.street}` : ''}`;
            const sumBits = [placeNowTxt];
            if (d.solarTerm && d.solarTerm.name) sumBits.push(d.solarTerm.name);
            if (d.weather && d.weather.sky) {
              const tNum = Number(d.weather.temperature);
              sumBits.push(`${d.weather.sky}${Number.isFinite(tNum) ? ` ${Math.round(tNum)}°C` : ''}`);
            }
            const hubRecNow = d.hubRecommendedUrl || (d.hub && d.hub.recommendedUrl) || '';
            const hubNeedNow = Boolean(hubRecNow && !d.hubConfigured && !(d.hub && d.hub.configured));
            if (hubNeedNow) sumBits.push(t(lang, 'hubUnlinked'));
            else if (d.townConnected === false) sumBits.push(t(lang, 'soloOffline'));
            metaSumText.textContent = sumBits.join(' · ');

            const subBits = [];
            if (d.town && d.town.name) subBits.push(`主城：${d.town.name}`);
            if (d.hub?.residenceNotice) subBits.push(d.hub.residenceNotice);
            if (d.town && d.town.notice) subBits.push(`城门公告：${d.town.notice}`);
            if (d.journey) {
              if (!d.journey.installed) subBits.push(t(lang, 'noJourney'));
              else if (effPlacePhase === 'traveling') {
                subBits.push(t(lang, 'onRoad', { to: d.journey.destinationCity || d.journey.to || '?', from: d.journey.city || '?' }) + (d.journey.seat ? `（${d.journey.seat}）` : ''));
              } else if (effPlacePhase === 'staying' && d.journey.onWay) {
                const ow = d.journey.onWay;
                const pctBit = typeof ow.progress === 'number' ? ` · ${ow.progress}%` : '';
                const routeBit = (ow.from && ow.to) ? `${ow.from} → ${ow.to}` : ow.what;
                subBits.push(`城内出行${ow.mode ? `（${ow.mode}）` : ''}：${routeBit}${pctBit}（约 ${ow.leftMin} 分钟，预计 ${ow.arriveAt || '很快'} 到）`);
              } else if (d.journey.tripWork && d.journey.tripWork.gig) subBits.push(`旅途打工：${d.journey.tripWork.gig}`);
              else if (d.journey.restUntil) subBits.push(`休整至 ${fmtLocal(d.journey.restUntil, 'mdhm')}`);
              if (d.journey.installed && typeof d.journey.upcomingTripDays === 'number' && effPlacePhase !== 'traveling') {
                subBits.push(d.journey.upcomingTripDays <= 0 ? '计划今日启程' : `距下次启程 ${d.journey.upcomingTripDays} 天`);
              }
            }
            if (subBits.length) {
              const cleanBits = subBits.map((s) => String(s).trim().replace(/[。；\s]+$/, '')).filter(Boolean);
              note.append(el('div', 'lf-airy-meta-sub', cleanBits.join(' · ')));
            }
            note.hidden = subBits.length === 0;
            metaFold.open = Boolean(foldOpen.placeMeta);
            metaHint.textContent = metaFold.open ? t(lang, 'metaFoldCollapse') : t(lang, 'metaFoldExpand');
          };
          paintNote(d);

          // 岁末年味提示卡（节庆窗口期默认折叠收拢长文，摘要行保留核心状态；非窗口期保持单行预告）
          festivalCard.innerHTML = '';
          festivalPreviewBar.innerHTML = '';
          const fb = d.uiV2 && d.uiV2.festivalBanner;
          const upcomingList = (d.uiV2 && Array.isArray(d.uiV2.upcomingFestivals)) ? d.uiV2.upcomingFestivals : [];
          const festTotal = d.uiV2?.festivalDishCount;
          const goCookBtn = el('button', 'lf-btn sm', '看菜谱');
          goCookBtn.type = 'button';
          goCookBtn.setAttribute('data-fest-jump-cook', '1');
          goCookBtn.addEventListener('click', () => navigateFromGuide('career', 'workbenches', 'cooking'));
          if (fb && fb.name) {
            festivalPreviewBar.hidden = true;
            festivalCard.hidden = false;
            const festSum = el('summary', null);
            const festSumMain = el('div', 'lf-festival-sum-main');
            festSumMain.append(el('strong', null, `🏮 岁时 · ${fb.name}（${fb.phaseLabel || '节庆'}）`));
            if (fb.countdownText) festSumMain.append(el('span', 'lf-chip warn', fb.countdownText));
            if (fb.stayUpGuardActive) festSumMain.append(el('span', 'lf-chip good', '除夕守岁护盾生效中（精力托底 25）'));
            if (fb.stayUpRecoveryActive) festSumMain.append(el('span', 'lf-chip info', '次日补睡效率 +25% 生效中'));
            if (fb.fishSurplusText) festSumMain.append(el('span', 'lf-chip good', fb.fishSurplusText));
            const festHint = el('span', 'hint');
            festSum.append(festSumMain, festHint);
            const festBody = el('div', 'lf-guide-box');
            if (Array.isArray(fb.featuredRecipes) && fb.featuredRecipes.length) {
              const recLine = el('div', 'lf-sec', `当期限定菜：${fb.featuredRecipes.slice(0, 6).map((r) => `${r.name}（${r.tierLabel}${r.cityTag ? `·${r.cityTag}` : ''}）`).join('、')}`);
              festBody.append(recLine);
            }
            const festOps = el('div', 'lf-form-row');
            festOps.style.marginTop = '8px';
            festOps.append(goCookBtn);
            festBody.append(festOps);
            festivalCard.append(festSum, festBody);
            bindFoldState(festivalCard, foldOpen, 'festival', festHint, '展开限定菜', '收起');
          } else {
            festivalCard.hidden = true;
            if (upcomingList.length || festTotal) {
              festivalPreviewBar.hidden = false;
              const txt = upcomingList.slice(0, 2).map((u) => `${u.name}（${u.daysLeft} 天后）`).join(' · ');
              const firstDishCount = Number(upcomingList[0]?.recipeCount) || 0;
              const dishMeta = firstDishCount > 0 ? ` · 含 ${firstDishCount} 道限定菜` : '';
              const preview = txt ? `下一站岁时：${txt}${dishMeta}` : '下一年度历法待更新';
              festivalPreviewBar.append(el('span', null, `🏮 ${preview}${festTotal ? `｜全年 23 节 · ${festTotal} 道限定菜` : ''}`), goCookBtn);
            } else {
              festivalPreviewBar.hidden = true;
            }
          }

          // 此刻概览卡（补回见识/体质悬停解释、陪伴天数、已持证书与未读私信摘要）
          whoCard.innerHTML = '';
          whoCard.append(headingWithHelp('h3', t(lang, 'who'), 'now_overview', modal));
          const jbNow = d.job || {};
          const homeNow = d.home || {};
          const whoStats = el('div', 'lf-stats');
          const ws1 = el('div', 'lf-stat');
          ws1.append(el('span', 'lab', t(lang, 'job')), el('div', 'val', jbNow.what || t(lang, 'noJob')), el('div', 'sub2', `工龄 ${jbNow.days || 0} 天${jbNow.daily ? ` · ¥${jbNow.daily}/天` : ''}`));
          const ws2 = el('div', 'lf-stat');
          const streetLine = el('div', 'sub2');
          const homeLabel = v => v.street ? `${v.town?.name || '兰州'} · ${v.street}` : (v.town?.name || '兰州');
          streetLine.textContent = homeLabel(d);
          paintResidence = fresh => {
            paintHeader(fresh);
            paintNote(fresh);
            streetLine.textContent = homeLabel(fresh);
          };
          ws2.append(el('span', 'lab', t(lang, 'home')), el('div', 'val', `${homeNow.tierLabel || '—'} · ${homeNow.tenure === 'own' ? t(lang, 'own') : t(lang, 'rent')}`), streetLine);
          const ws3 = el('div', 'lf-stat');
          const visitsVal = d.visitsSourceAvailable === false
            ? (d.visitedDays > 0 ? `历史 ${d.visitedDays} 天` : '未接入会话统计')
            : (d.visitedDays > 0 ? t(lang, 'visitDays', { n: d.visitedDays }) : t(lang, 'noVisit'));
          const visitsSub = d.visitsSourceAvailable === false
            ? (d.explicitPanelActionsCount > 0 ? `本轮显式面板互动 ${d.explicitPanelActionsCount} 次` : '不读取宿主聊天会话日志')
            : t(lang, 'visitsHint');
          ws3.append(el('span', 'lab', d.visitsSourceAvailable === false ? '互动与来访' : t(lang, 'visits')), el('div', 'val', visitsVal), el('div', 'sub2', visitsSub));
          const ws4 = el('div', 'lf-stat');
          const goalDone = Array.isArray(d.goals) ? d.goals.filter((g) => g.done).length : 0;
          ws4.append(el('span', 'lab', '见识与体质'), el('div', 'val lf-num', `${d.knowledge ?? 0} / ${Math.round((d.fitness ?? 25) * 10) / 10}`), el('div', 'sub2', (d.goals && d.goals.length) ? `目标已成 ${goalDone}/${d.goals.length}` : t(lang, 'noGoal')));
          ws4.title = `${t(lang, 'knowledgeHint')}；${t(lang, 'fitnessHint')}`;
          whoStats.append(ws1, ws2, ws3, ws4);
          whoCard.append(whoStats);
          const whoSubChips = el('div', 'lf-chips');
          whoSubChips.style.marginTop = '8px';
          const heldCertNames = Array.isArray(jbNow.certs) ? jbNow.certs : [];
          if (heldCertNames.length) {
            whoSubChips.append(el('span', 'lf-chip good', `${t(lang, 'certs')} (${heldCertNames.length})：${heldCertNames.join('、')}`));
          } else {
            whoSubChips.append(el('span', 'lf-chip', `${t(lang, 'certs')}：暂未考证`));
          }
          if (d.hub?.enabled && d.hub.unreadMail > 0) {
            whoSubChips.append(el('span', 'lf-chip warn', `未读私信 ${d.hub.unreadMail}（去「信箱」查看）`));
          }
          if (Array.isArray(d.ownedSpecialties) && d.ownedSpecialties.length) {
            for (const sp of d.ownedSpecialties) {
              whoSubChips.append(el('span', 'lf-chip city', `🎁 ${sp.city ? `${sp.city}特产·` : ''}${sp.name}${sp.charges > 1 ? `×${sp.charges}` : ''}`));
            }
          }
          if (d.journey?.installed && effPlacePhase === 'staying' && d.journey.onWay) {
            const ow = d.journey.onWay;
            const pct = Math.max(0, Math.min(100, Math.round(Number(ow.progress ?? 0))));
            const owBox = el('div', 'lf-vital');
            owBox.style.marginTop = '8px';
            owBox.append(el('span', 'k', ow.mode || '城内出行'));
            const trk = el('div', 'track');
            const fl = el('div', 'fill');
            fl.style.width = `${pct}%`;
            fl.style.background = 'var(--accent, #5a8f7b)';
            trk.append(fl);
            const routeTitle = (ow.from && ow.to) ? `${ow.from} → ${ow.to}` : ow.what;
            owBox.title = `${routeTitle} · 还有 ${ow.leftMin} 分钟${ow.arriveAt ? `（预计 ${ow.arriveAt} 到）` : ''}`;
            owBox.append(trk, el('span', 'n', `${pct}%`));
            whoCard.append(owBox);
            whoCard.append(el('p', 'lf-sec', `${routeTitle} · 还有 ${ow.leftMin} 分钟${ow.arriveAt ? ` · 预计 ${ow.arriveAt} 到` : ''}`));
          }
          whoCard.append(whoSubChips);
          const adBoardNow = d.adBoard;
          currentAdBoard = (adBoardNow && typeof adBoardNow === 'object') ? adBoardNow : null;
          adBanner.innerHTML = '';
          adBannerJumpBtn = null;
          adBannerHint = null;
          if (currentAdBoard) {
            const abAds = Array.isArray(currentAdBoard.ads) ? currentAdBoard.ads : [];
            const abCoupons = currentAdBoard.couponCount ?? (Array.isArray(currentAdBoard.coupons) ? currentAdBoard.coupons.length : 0);
            adBanner.hidden = false;
            adBanner.setAttribute('data-ad-banner', '1');
            const jumpBtn = el('button', 'lf-ad-banner-btn');
            jumpBtn.type = 'button';
            jumpBtn.setAttribute('data-ad-plaza-jump', 'now:ad_plaza_inline');
            jumpBtn.setAttribute('aria-expanded', adPlazaOpen ? 'true' : 'false');
            const bannerHead = el('div', 'lf-ad-banner-head');
            bannerHead.append(
              el('strong', null, '📢 街口招贴'),
              el('span', 'lf-chip v31-whale', `${abAds.length} 张在投招贴`),
              el('span', 'lf-chip good', `熟客条 ${abCoupons} 张`),
            );
            jumpBtn.append(bannerHead);
            const hotAds = [...abAds].sort((a, b) => adTierRank(a.tier) - adTierRank(b.tier)).slice(0, 2);
            if (hotAds.length) {
              const hotTxt = hotAds.map((a) => {
                const p = a.currentUnitPrice ?? a.initialListPrice;
                return `「${a.slogan || '今日开张'}」·${a.itemName || ''}${p != null ? ` ${fmtAdPriceText(p, a.currency)}` : ''}`;
              }).join('；');
              jumpBtn.append(el('div', 'lf-ad-banner-slogans', `热推手写招贴：${hotTxt}`));
            } else {
              jumpBtn.append(el('div', 'lf-ad-banner-slogans', '此刻暂无在投招贴，点开广场看三大专区、熟客条与价目席位。'));
            }
            adBannerHint = el('div', 'lf-muted', '点击就地展开「街口招贴广场」');
            jumpBtn.append(adBannerHint);
            jumpBtn.addEventListener('click', () => {
              adPlazaOpen = !adPlazaOpen;
              syncAdPlazaInline();
            });
            adBannerJumpBtn = jumpBtn;
            adBanner.append(jumpBtn);
          } else {
            adBanner.hidden = true;
            adPlazaOpen = false;
          }
          syncAdPlazaInline();

          // 2) 左栏主卡：此刻状态（五条需求 + 当前摘要 + 心情五维）
          vitalsMoodCard.innerHTML = '';
          const moodVal = Number.isFinite(d.mood) ? Math.round(d.mood) : 60;
          const mf = d.moodFacets || {};
          const domToneCls = mf.dominantTone ? `lf-chip ${mf.dominantTone}` : 'lf-chip';
          const vHead = el('div', 'lf-airy-head');
          vHead.append(headingWithHelp('h3', t(lang, 'nowStateTitle'), 'now_vitals_mood', modal));
          const mInline = el('div', 'lf-airy-mood-inline');
          mInline.append(el('strong', 'lf-num', t(lang, 'moodSummaryFmt', { n: moodVal })), el('span', domToneCls, mf.dominantLabel || '安稳平静'));
          vHead.append(mInline);
          vitalsMoodCard.append(vHead, glanceStrip);

          const vList = el('div', 'lf-airy-vitals');
          for (const [vitalKey, v] of Object.entries(d.vitals || {})) {
            const row = el('div', v.value < 30 ? 'lf-vital low' : 'lf-vital');
            row.setAttribute('data-live-vital', vitalKey);
            row.append(el('span', 'k', v.label));
            const trk = el('div', 'track');
            const fl = el('div', 'fill');
            fl.style.width = `${Math.max(0, Math.min(100, v.value))}%`;
            fl.style.background = colorOf(v.value);
            trk.append(fl);
            row.append(trk, el('span', 'n', String(v.value)));
            vList.append(row);
          }
          vitalsMoodCard.append(vList, metaFold);

          const moodBox = el('div', 'lf-airy-mood-sec');
          const mTop = el('div', 'lf-mkt-head');
          mTop.append(el('span', 'lf-muted', '心情细项与体感'));
          const mBtn = el('button', 'lf-btn sm', foldOpen.moodDetail ? t(lang, 'moodCollapse') : t(lang, 'moodExpand'));
          mBtn.type = 'button';
          mBtn.setAttribute('data-mood-toggle', '1');
          mBtn.setAttribute('aria-expanded', foldOpen.moodDetail ? 'true' : 'false');
          mBtn.addEventListener('click', () => { foldOpen.moodDetail = !foldOpen.moodDetail; render(lastSnap); });
          mTop.append(mBtn);
          moodBox.append(mTop);
          if (d.moodEffect && (d.moodEffect.effectsText || d.moodEffect.summary)) {
            const isBad = d.moodEffect.polarity === 'bad' || d.moodEffect.kind === 'bad';
            const moodTag = d.moodEffect.label || (isBad ? '低落' : '好心情');
            const prefix = isBad ? `${moodTag}影响：` : `${moodTag}加成：`;
            moodBox.append(el('p', 'lf-sec', `${prefix}${d.moodEffect.effectsText || d.moodEffect.summary}`));
          }
          if (foldOpen.moodDetail) {
            const axesWrap = el('div', 'lf-airy-mood-axes');
            const axes = [
              ['惬意', mf.cozy ?? 50, 'var(--mood-cozy)'],
              ['专注', mf.focus ?? 50, 'var(--mood-focus)'],
              ['成就感', mf.pride ?? 50, 'var(--mood-pride)'],
              ['疲惫', mf.fatigue ?? 20, 'var(--mood-fatigue)'],
              ['郁闷', mf.gloom ?? 15, 'var(--mood-gloom)'],
            ];
            for (const [label, val, col] of axes) {
              const mr = el('div', 'lf-mood-row');
              mr.append(el('span', 'mk', label));
              const mt = el('div', 'mt');
              const fl = el('div', 'mf');
              fl.style.width = `${Math.max(0, Math.min(100, Math.round(val)))}%`;
              fl.style.background = col;
              mt.append(fl);
              mr.append(mt, el('span', 'lf-num', String(Math.round(val))));
              axesWrap.append(mr);
            }
            moodBox.append(axesWrap);
          }
          vitalsMoodCard.append(moodBox);

          // 3) 意向与软节律卡（严禁任何时间表 / 打卡框 / 排班输入）
          rhythmCard.innerHTML = '';
          rhythmCard.append(headingWithHelp('h3', '意向与软节律', 'now_intent_rhythm', modal));
          const WHEN_LABEL = { morning: '早上', noon: '中午', afternoon: '下午', evening: '傍晚', night: '夜里' };
          const intentText = (item) => {
            if (typeof item === 'string') return item.trim();
            if (!item || typeof item !== 'object') return '';
            const raw = String(item.what ?? item.text ?? item.label ?? item.name ?? item.cityName ?? '').trim();
            if (!raw) return '';
            const whenTxt = typeof item.when === 'string' && WHEN_LABEL[item.when] ? `${WHEN_LABEL[item.when]} · ` : '';
            const scaleTxt = item.scale === 'big' ? '（长期）' : '';
            return `${whenTxt}${raw}${scaleTxt}`;
          };
          const runGoalOp = async (method, payload) => {
            if (goalBusy) return;
            goalBusy = true;
            goalMsg = '';
            let next;
            try {
              const res = await ctx.invoke(method, [payload]);
              if (res?.ok === true) {
                goalForm = null;
                goalMsg = res.message || res.text || '已更新 ✓';
                if (res.goals) next = res;
              } else goalMsg = writeError(res, '这次操作没有成功。');
            } catch {
              goalMsg = unconfirmed;
            } finally {
              goalBusy = false;
              if (alive) render(next || lastSnap);
            }
          };
          const buildGoalForm = () => {
            const form = el('div', 'lf-goal-form');
            const whatInp = el('input', 'lf-input');
            whatInp.type = 'text';
            whatInp.placeholder = '目标内容（1–80 字）';
            whatInp.value = goalForm.what || '';
            whatInp.setAttribute('data-goal-field', 'what');
            whatInp.addEventListener('input', () => { if (goalForm) goalForm.what = whatInp.value; });
            const costInp = el('input', 'lf-input');
            costInp.type = 'text';
            costInp.placeholder = '金额（元，留空或 0 为非金钱目标）';
            costInp.value = goalForm.cost || '';
            costInp.setAttribute('data-goal-field', 'cost');
            costInp.addEventListener('input', () => { if (goalForm) goalForm.cost = costInp.value; });
            const submit = el('button', 'lf-btn sm primary', goalForm.mode === 'add' ? '确定添加' : '保存替换');
            submit.type = 'button';
            submit.setAttribute('data-goal-submit', '1');
            submit.disabled = goalBusy;
            submit.addEventListener('click', () => {
              if (goalBusy || !goalForm) return;
              const payload = { what: String(whatInp.value || '').trim() };
              const rawCost = String(costInp.value || '').trim();
              if (rawCost !== '') {
                payload.cost = Number(rawCost);
                if (!Number.isFinite(payload.cost) || payload.cost < 0 || payload.cost > 100_000_000) {
                  goalMsg = '请输入 0 至 100000000 元的有效金额。';
                  render(lastSnap);
                  return;
                }
              }
              submit.disabled = true;
              if (goalForm.mode === 'replace') runGoalOp('goalReplace', { id: goalForm.id, ...payload });
              else runGoalOp('goalAdd', payload);
            });
            const cancel = el('button', 'lf-btn sm', '取消');
            cancel.type = 'button';
            cancel.addEventListener('click', () => { goalForm = null; goalMsg = ''; render(lastSnap); });
            form.append(el('span', 'lf-muted', goalForm.mode === 'add' ? '新目标：' : '替换为：'), whatInp, costInp, submit, cancel);
            return form;
          };
          const goalsArr = Array.isArray(d.goals) ? d.goals : [];
          const own = Number.isFinite(d.money?.ownCash) ? Math.max(0, Math.round(d.money.ownCash * 100) / 100) : '暂不可用';
          const goalRow = el('div', 'lf-goal-row');
          goalRow.append(el('span', 'lf-muted', '长期目标：'));
          const addGoalBtn = el('button', 'lf-btn sm primary', '＋ 新目标');
          addGoalBtn.type = 'button';
          addGoalBtn.setAttribute('data-goal-action', 'add');
          addGoalBtn.addEventListener('click', () => { goalForm = { mode: 'add', what: '', cost: '' }; goalMsg = ''; render(lastSnap); });
          goalRow.append(addGoalBtn);
          if (goalMsg) goalRow.append(el('span', 'lf-muted', goalMsg));
          rhythmCard.append(goalRow);
          if (goalForm && goalForm.mode === 'add') rhythmCard.append(buildGoalForm());
          if (!goalsArr.length) {
            const emptyRow = el('div', 'lf-form-row');
            emptyRow.append(el('span', 'lf-muted', '暂无'));
            rhythmCard.append(emptyRow);
          }
          for (const g of goalsArr) {
            const gRow = el('div', 'lf-goal-row');
            let chipText;
            if (g.done) chipText = `${g.what}（已达成 ✓）`;
            // 换家目标只看自有资金，零花不能凑数（单 17）
            else if (g.need > 0) chipText = `自有口径：${g.what}（${own}/${g.need}）`;
            else chipText = String(g.what || '').trim();
            gRow.append(el('span', `lf-chip${g.done ? ' good' : ''}`, chipText));
            const acts = el('div', 'lf-goal-actions');
            const mDone = el('button', 'lf-btn sm', '标记达成');
            mDone.type = 'button';
            mDone.disabled = Boolean(g.done);
            mDone.setAttribute('data-goal-action', 'done');
            mDone.addEventListener('click', () => runGoalOp('goalDone', { id: g.id }));
            const mRep = el('button', 'lf-btn sm', '替换');
            mRep.type = 'button';
            mRep.setAttribute('data-goal-action', 'replace');
            mRep.addEventListener('click', () => {
              goalForm = { mode: 'replace', id: g.id, what: String(g.what || ''), cost: g.need > 0 ? String(g.need) : '' };
              goalMsg = '';
              render(lastSnap);
            });
            const mDrop = el('button', 'lf-btn sm danger', '删除');
            mDrop.type = 'button';
            mDrop.setAttribute('data-goal-action', 'drop');
            mDrop.addEventListener('click', () => runGoalOp('goalDrop', { id: g.id }));
            acts.append(mDone, mRep, mDrop);
            gRow.append(acts);
            rhythmCard.append(gRow);
            if (goalForm && goalForm.mode === 'replace' && goalForm.id === g.id) rhythmCard.append(buildGoalForm());
          }
          const ownWants = (d.wants || []).map(intentText).filter(Boolean);
          const wishes = (d.journey && Array.isArray(d.journey.wishes) ? d.journey.wishes : [])
            .map(intentText).filter(Boolean).map((w) => `${w}（环游心愿）`);
          const intentRows = [
            ['常态', (d.habits || []).map(intentText).filter(Boolean), 6],
            ['在留意', (d.watches || []).map(intentText).filter(Boolean), 6],
            ['生活想头', ownWants, 6],
            ...(wishes.length ? [['环游心愿', wishes, 6]] : []),
          ];
          for (const [lab, arr, limit] of intentRows) {
            const line = el('div', 'lf-form-row');
            line.append(el('span', 'lf-muted', `${lab}：`));
            if (!arr.length) {
              line.append(el('span', 'lf-muted', '暂无'));
            } else {
              for (const txt of arr.slice(0, limit)) line.append(el('span', 'lf-chip', String(txt)));
            }
            rhythmCard.append(line);
          }
          const rhythmTxt = d.rhythm && (d.rhythm.summaryText || d.rhythm.summary);
          if (d.rhythm && d.rhythm.mode !== 'off' && rhythmTxt) {
            const rSoft = el('p', 'lf-muted', `🍃 今日体感倾向：${rhythmTxt}（仅供参考）`);
            rSoft.style.marginTop = '8px';
            rhythmCard.append(rSoft);
          } else {
            const rOff = el('p', 'lf-muted', '🍃 软节律：自然随缘（未开启；聊天里聊起作息偏好时可由桌宠开启）');
            rOff.style.marginTop = '8px';
            rhythmCard.append(rOff);
          }

          // 4) 4/5 期插件插槽：overview_widgets（鲸联储晴雨表已迁至顶栏点击「鲸 xx」弹出）
          renderModSlots(slotWidgetsBox, d.uiV2 && d.uiV2.modSlotCards, 'overview_widgets', modal, { excludeModIds: ['life.whale'] });
          renderPanelFooter(wrap, d, lang);

          // 新功能速览与生效 Buff 说明
          guideCard.innerHTML = '';
          const guideFold = el('details', 'lf-fold');
          guideFold.setAttribute('data-fold-key', 'guide');
          const guideSum = el('summary', null, '新功能速览与上手提示（只读向导）');
          const guideHint = el('span', 'hint');
          guideSum.append(guideHint);
          const guideBody = el('div', 'lf-guide-box');
          const ab = d.activeItemBuffs || [];
          const wbAb = ab.filter((b) => b.slot !== 'main_meal');
          const hasMealAb = ab.some((b) => b.slot === 'main_meal');
          const ep = d.effectivePassives;
          const activeTxt = ab.length
            ? `生效中制品增益（${wbAb.length}/4${hasMealAb ? ' + 正餐 1/1' : ''}）：${ab.map((b) => `「${b.itemName}」余${b.remainingHours}h`).join('；')}`
            : '制品增益槽空余（最多 4 槽工坊 + 1 槽正餐）。';
          const mealLabels = { decay_resist: '暖胃缓耗', work_load: '筋骨减负', study_gain: '神清勤学', craft_quality: '巧手提质', mood_buffer: '舒心润绪' };
          const ambCard = d.activeMealBuff;
          const mealAllocTxt = ambCard && ambCard.allocations
            ? ` ｜ 当前膳食配点：${Object.entries(ambCard.allocations).filter(([, v]) => Number(v) > 0).map(([k, v]) => `${mealLabels[k] || k}${v}`).join('/') || '未分配'}（余${ambCard.remainingHours}h，已重配${ambCard.reallocUsedCount ? 1 : 0}/1次）`
            : ' ｜ 当前暂无生效膳食配点';
          const capTxt = ep
            ? `合并上限：衰减-${Math.round((ep.decayRelief || 0) * 100)}%/30% · 负荷-${Math.round((ep.loadRelief || 0) * 100)}%/30% · 学识+${Math.round((ep.knowledgeEfficiency || 0) * 100)}%/25% · 品质+${Math.round((ep.craftQualityBonus || 0) * 100)}%/22%`
            : '';
          guideBody.append(el('div', 'lf-num', `${activeTxt}${capTxt ? ` ｜ ${capTxt}` : ''}${mealAllocTxt}`));
          const ulG = el('ul');
          ulG.append(
            el('li', null, '6 主导航：此刻 / 家园 / 生计 / 成长 / 信箱 / 扩展（日程迁入此刻，农牧场迁入家园）。'),
            el('li', null, '双账与边界：顶栏常驻自有资金与零花钱；日常决策由桌宠在对话里完成，面板仅保留白名单协助操作。'),
          );
          guideBody.append(ulG);
          guideFold.append(guideSum, guideBody);
          bindFoldState(guideFold, foldOpen, 'guide', guideHint, '点击展开指引', '点击收起');
          guideCard.append(guideFold);

          // 底部：状态灯（绿/灰/红详解） + 反馈 + 按需支付宝资助（保留 .lf-sponsor / sponsorQr 测试契约）
          footFoldCard.innerHTML = '';
          const helpFold = el('details', 'lf-fold');
          helpFold.setAttribute('data-fold-key', 'help');
          const helpSum = el('summary', null, `${t(lang, 'helpTitle')} · ${t(lang, 'fbLead')}`);
          const helpHint = el('span', 'hint');
          helpSum.append(helpHint);
          const helpBody = el('div', 'lf-help');
          const helpUl = el('ul');
          for (const [key, desc, dotCol] of [
            ['helpOn', 'helpOnDesc', 'var(--state-ok)'],
            ['helpOff', 'helpOffDesc', 'var(--text-muted)'],
            ['helpErr', 'helpErrDesc', 'var(--state-danger)'],
          ]) {
            const li = el('li');
            const dot = el('span', 'dot');
            dot.style.background = dotCol;
            li.append(dot, el('strong', null, t(lang, key)), document.createTextNode(`：${t(lang, desc)}`));
            helpUl.append(li);
          }
          helpBody.append(helpUl, el('p', 'lf-note-line', t(lang, 'helpHint')));
          const fbRow = el('div', 'lf-form-row');
          fbRow.style.marginTop = '8px';
          const bugBtn = el('button', 'lf-btn sm', t(lang, 'fbBug'));
          bugBtn.type = 'button';
          bugBtn.addEventListener('click', () => {
            copyText(d.feedback?.digest || '').then(() => { bugBtn.textContent = t(lang, 'fbCopied'); });
          });
          const reloadBtn = el('button', 'lf-btn sm', t(lang, 'reload'));
          reloadBtn.type = 'button';
          reloadBtn.addEventListener('click', () => {
            reloadBtn.disabled = true;
            ctx.invoke('reloadTown',[{refreshView:true}]).then(r => {
              const v = r?.view;
              if (!alive || !mountGuard.isActive() || !v || !sameOwner(lastSnap,v.hub,v.epoch)) return;
              const fresh = {...lastSnap,town:r.town,street:v.street,townRead:v.townRead,hub:{...lastSnap.hub,...v.hub}};
              if (currentTown(fresh)) updateResidence(fresh,true);
            }).finally(() => { reloadBtn.disabled = false; });
          });
          fbRow.append(bugBtn, reloadBtn, el('span', 'lf-muted', `QQ 群：${QQ_GROUP}`));
          helpBody.append(fbRow, el('p', 'lf-note-line', t(lang, 'fbWhy')));
          helpFold.append(helpSum, helpBody);
          bindFoldState(helpFold, foldOpen, 'help', helpHint, '展开诊断', '收起');

          const spFold = el('details', 'lf-fold lf-sponsor');
          spFold.setAttribute('data-fold-key', 'sponsor');
          spFold.style.marginTop = '8px';
          const spSum = el('summary', null, t(lang, 'sponsorTitle'));
          const spHint = el('span', 'hint');
          spSum.append(spHint);
          const spBody = el('div', null);
          const drawSponsor = () => {
            spBody.innerHTML = '';
            if (sponsorUrl) {
              const box = el('div', 'lf-sponsor-box');
              const img = document.createElement('img');
              img.className = 'lf-sponsor-qr';
              img.src = sponsorUrl;
              img.alt = t(lang, 'sponsorTitle');
              box.append(img, el('p', 'lf-muted', t(lang, 'sponsorCaption')));
              spBody.append(box);
            } else if (sponsorErr) {
              spBody.append(el('p', 'lf-muted', sponsorErr));
            } else if (spFold.open) {
              spBody.append(el('p', 'lf-muted', t(lang, 'sponsorLoading')));
            }
          };
          spFold.addEventListener('toggle', () => {
            foldOpen.sponsor = Boolean(spFold.open);
            spHint.textContent = spFold.open ? '收起' : '点击按需加载';
            if (spFold.open && !sponsorLoaded) {
              sponsorLoaded = true;
              drawSponsor();
              ctx.invoke('sponsorQr').then((res) => {
                if (res && res.ok && res.dataUrl) sponsorUrl = res.dataUrl;
                else sponsorErr = (res && res.reason) || t(lang, 'sponsorFail');
                drawSponsor();
              }).catch(() => {
                sponsorErr = t(lang, 'sponsorFail');
                drawSponsor();
              });
            } else {
              drawSponsor();
            }
          });
          spFold.append(spSum, spBody);
          spFold.open = Boolean(foldOpen.sponsor);
          spHint.textContent = spFold.open ? '收起' : '点击按需加载';
          footFoldCard.append(helpFold, spFold);
          restorePanelState(wrap, preserved);
          return true;
        };

        pulseNow = bindLiveTicker(ctx, headerSlot, () => lastSnap, (fresh) => {
          if (isNowHidden()) return false;
          if (isFullPanelSnap(fresh)) {
            return render(fresh, { passive: true });
          }
          const myEpoch = pollEpoch;
          return ctx.invoke('snapshot', [{ passive: true }]).then((d) => {
            if (!alive || !mountGuard.isActive() || myEpoch !== pollEpoch || isNowHidden() || !d) return false;
            return render(d, { passive: true });
          }).catch(() => { forgetHeritage(); return false; });
        }, {
          idleSync: false,
          canAccept: (fresh) => (!fresh.uiV2?.scheduleToday && !fresh.scheduleEpoch
            ? (fresh.activityOnly === true || fresh.workOnly === true || fresh.courseOnly === true || !lastSnap?.uiV2?.scheduleToday)
            : acceptSchedule.canAccept(fresh)),
        });

        // 「此刻」单调度唯一所有者：拆分为立即读（runNowPoll）与排下次（scheduleNowPoll），
        // 隐藏停表作废旧代并通知嵌入日程作废在途读，回显取消原排程并合并有效在途立即读一次。
        let timer = null;
        let pollInFlight = null;
        let pollEpoch = 0;
        const clearPollTimer = () => {
          if (timer?.dispose) timer.dispose();
          else if (timer != null) ctx.clearTimeout?.(timer);
          timer = null;
        };
        const scheduleNowPoll = () => {
          if (!alive || !mountGuard.isActive() || isNowHidden() || typeof ctx.timeout !== 'function') return;
          clearPollTimer();
          timer = ctx.timeout(() => {
            timer = null;
            void runNowPoll();
          }, 30_000);
        };
        const runNowPoll = () => {
          if (!alive || !mountGuard.isActive() || isNowHidden()) return Promise.resolve();
          if (pollInFlight) return pollInFlight;
          clearPollTimer();
          const myEpoch = pollEpoch;
          const seq = ++overviewRead;
          const p = (async () => {
            try {
              if (refreshSchedule) await refreshSchedule(true);
              else {
                const d = await ctx.invoke('snapshot', [{ passive: true }]);
                if (alive && mountGuard.isActive() && !isNowHidden() && myEpoch === pollEpoch && seq === overviewRead && !scheduleMounted) {
                  acceptToday(d);
                }
              }
            } catch {
              if (alive && mountGuard.isActive() && !isNowHidden() && myEpoch === pollEpoch && seq === overviewRead) forgetHeritage();
            } finally {
              if (pollInFlight === p) pollInFlight = null;
              if (alive && mountGuard.isActive() && myEpoch === pollEpoch && !isNowHidden()) scheduleNowPoll();
            }
          })();
          pollInFlight = p;
          return p;
        };
        const onNowVis = () => {
          if (!alive || !mountGuard.isActive()) return;
          if (isNowHidden()) {
            clearPollTimer();
            pollEpoch += 1;
            pollInFlight = null;
            invalidateSchedule?.();
          } else {
            clearPollTimer();
            void runNowPoll();
          }
        };
        if (typeof document !== 'undefined' && typeof document.addEventListener === 'function') {
          document.addEventListener('visibilitychange', onNowVis);
        }
        // 首个 await 之前登记一次性清理，确保卸载/同根重挂后零残留定时器与监听。
        mountGuard.onCleanup(() => {
          alive = false;
          pollEpoch += 1;
          pollInFlight = null;
          clearPollTimer();
          clearExpiry();
          if (typeof document !== 'undefined' && typeof document.removeEventListener === 'function') {
            document.removeEventListener('visibilitychange', onNowVis);
          }
          if (scheduleUnmount) scheduleUnmount();
          pulseNow.dispose?.();
          modal.destroy();
        });

        await ctx.invoke('snapshot').then(render).catch((e) => {
          if (!alive || !mountGuard.isActive()) return;
          msg.textContent = (e && e.message) ? e.message : t(lang, 'empty');
        });
        scheduleNowPoll();
        return mountGuard.dispose;
      },
    },

    /* ==================================================================
     * 2. 家园（home）—— 五分区房间 | 陈列与相册 | 住处搬迁(①可手点)
     * ================================================================== */
    home: {
      async mount(ctx) {
        const lang = ctx.language === 'en' ? 'en' : 'zh';
        const wrap = el('div', 'lf');
        const msg = el('p', 'lf-muted', t(lang, 'loading'));
        wrap.append(msg);
        ctx.root.innerHTML = '';
        ctx.root.append(wrap);
        ensureStyle(ctx.root);

        const mountGuard = createMountGuard(ctx);
        const modal = createViewerModal(wrap);
        const navInit = consumePanelNavIntent('home', ctx);
        let subTab = (navInit.subTab && PANEL_VALID_HOME_SUBS.has(navInit.subTab)) ? navInit.subTab : 'rooms';
        let roomTab = 'living_room';
        let marketRoom = 'all';
        let capsOpen = false;
        let awayRoomsOpen = false;
        let lastSnap = null;
        let snapReqSeq = 0;
        let appliedSnapSeq = 0;
        let appliedMsgSeq = 0;
        const activeRefreshSeqs = new Set();
        let pendingRefreshAfterSeq = 0;
        let lastGoodRefreshSeq = 0;
        let retryRefreshArmed = false;
        let refreshCycleHadBad = false;
        let replaceTarget = '';
        let neighborReplaceTarget = '';
        const fUi = {
          opMsg: '', opErr: false,
          confirmUnrentFarm: false, confirmUnrentRanch: false, confirmDlcUnlease: '', confirmHarvestId: '',
          inflightOps: new Set(),
          foldOpen: { seeds: false, animals: false },
        };
        const candGainText = (g) => {
          const gain = g || { mood: 1 };
          const parts = [`心情基线 +${gain.mood ?? 0}`];
          if (gain.craftQuality > 0) parts.push(`工坊高品率 +${Math.round(gain.craftQuality * 100)}%`);
          if (gain.graceHours > 0) parts.push(`学识防荒废宽限 +${gain.graceHours}h`);
          if (gain.moodRecovery > 0) parts.push(`居家心情恢复 +${Math.round(gain.moodRecovery * 100)}%`);
          if (gain.inspiration > 0) parts.push(`居家灵感 +${Math.round(gain.inspiration * 100)}%`);
          return parts.join(' · ');
        };
        let moveBusy = false;
        let moveMsg = '';
        let alive = true;
        const isPlainObject = (v) => Boolean(v) && typeof v === 'object' && !Array.isArray(v);
        const isValidProfLevel = (lv) => isPlainObject(lv)
          && Number.isFinite(lv.level) && Number.isFinite(lv.bonusPct);
        const isCompleteHomeSnap = (d) => {
          if (!isPlainObject(d)) return false;
          if (!Array.isArray(d.seeds) || !Array.isArray(d.animals)
            || !Array.isArray(d.fertilizers) || !Array.isArray(d.feeds)
            || !Array.isArray(d.helperPlans)) return false;
          if (!isPlainObject(d.coreProficiency)
            || !isValidProfLevel(d.coreProficiency.agriLevel)
            || !isValidProfLevel(d.coreProficiency.ranchLevel)) return false;
          if (!isPlainObject(d.farm) || !Array.isArray(d.farm.plots)
            || !isPlainObject(d.ranch) || !Array.isArray(d.ranch.pens)) return false;
          if (!isPlainObject(d.dlcEstate) || !isPlainObject(d.leaseConfig)
            || !isPlainObject(d.homeSlotsMap) || !isPlainObject(d.ranchLeaseConfig)
            || !isPlainObject(d.homeRanchSlotsMap) || !isPlainObject(d.animalGroupLabels)
            || !isPlainObject(d.pendingWork) || !isPlainObject(d.neighborQuotes)
            || !isPlainObject(d.uiV2)) return false;
          return Number.isFinite(d.errandTtlHours);
        };
        let homeTabEpoch = 0;
        const isHomeHidden = () => typeof document !== 'undefined' && Boolean(document.hidden);
        const nextSnapSeq = () => ++snapReqSeq;
        const markRefreshBad = () => { refreshCycleHadBad = true; };
        const refreshHomeSnapshot = ({ retryOnFail = false, passive = false } = {}) => {
          if (passive && isHomeHidden()) return Promise.resolve(false);
          const seq = nextSnapSeq();
          const myTabEpoch = homeTabEpoch;
          if (activeRefreshSeqs.size === 0) refreshCycleHadBad = false;
          activeRefreshSeqs.add(seq);
          if (retryOnFail) retryRefreshArmed = true;
          let accepted = false;
          return Promise.resolve()
            .then(() => ctx.invoke('snapshot', passive ? [{ passive: true }] : []))
            .then((s) => {
              if (!alive || !mountGuard.isActive() || seq < appliedSnapSeq) { markRefreshBad(); return false; }
              if (passive && (myTabEpoch !== homeTabEpoch || isHomeHidden())) return false;
              if (isErrorPayload(s)) { markRefreshBad(); return false; }
              if (lastSnap && (!hasCompleteCoreActivityKeys(s) || !isFreshSnapshot(s, lastSnap))) {
                markRefreshBad();
                return false;
              }
              if (isCompleteHomeSnap(s)) {
                appliedSnapSeq = seq;
                lastGoodRefreshSeq = Math.max(lastGoodRefreshSeq, seq);
                render(s);
                accepted = true;
                return true;
              } else if (!lastSnap) {
                appliedSnapSeq = seq;
                render(s);
                markRefreshBad();
                accepted = true;
                return true;
              } else {
                markRefreshBad();
                return false;
              }
            })
            .catch(() => { markRefreshBad(); return false; })
            .finally(() => {
              activeRefreshSeqs.delete(seq);
              if (!alive || activeRefreshSeqs.size > 0) return;
              const pendingSeq = pendingRefreshAfterSeq;
              const retryDue = retryRefreshArmed && refreshCycleHadBad;
              pendingRefreshAfterSeq = 0;
              retryRefreshArmed = false;
              refreshCycleHadBad = false;
              const needSupplement = (pendingSeq > 0 && lastGoodRefreshSeq < pendingSeq) || retryDue;
              if (needSupplement) refreshHomeSnapshot({ passive });
            })
            .then(() => accepted);
        };
        const recoverHomeSnapshotAfterFailure = (seq) => {
          if (!alive) return;
          if (activeRefreshSeqs.size > 0) {
            pendingRefreshAfterSeq = Math.max(pendingRefreshAfterSeq, seq);
          } else {
            refreshHomeSnapshot({ retryOnFail: true });
          }
        };

        const headerSlot = el('div', null);
        const homeSub = el('p', 'lf-sub', '五分区陈设、展柜相册、家具市场、农牧场与住处搬迁。');
        const subBar = el('div', 'lf-sub-bar');
        const subCapSlot = el('div', null);
        const helpBtnSlot = el('div', null);
        subBar.append(subCapSlot, helpBtnSlot);
        const roomsSec = el('div', 'lf-subpanel');
        const displaySec = el('div', 'lf-subpanel');
        const marketSec = el('div', 'lf-subpanel');
        const farmSec = el('div', 'lf-subpanel');
        const moveSec = el('div', 'lf-subpanel');
        wrap.append(headerSlot, homeSub, subBar, roomsSec, displaySec, marketSec, farmSec, moveSec);

        const navigateFromHome = (targetPanel, targetSubTab, targetStudioTab) => {
          if (targetPanel === 'home') {
            clearPendingNavIntent();
            subTab = (targetSubTab && PANEL_VALID_HOME_SUBS.has(targetSubTab)) ? targetSubTab : 'rooms';
            if (lastSnap) render(lastSnap);
            return;
          }
          navigateCrossPanel(ctx, targetPanel, targetSubTab, targetStudioTab);
        };

        // 面板家居操作防连点：同类方法在途时丢弃重复点击并禁用触发按钮。
        const inflightOps = fUi.inflightOps;
        const runOp = (method, payload, triggerBtn) => {
          if (inflightOps.has(method)) return false;
          inflightOps.add(method);
          const btn = triggerBtn && typeof triggerBtn === 'object' ? triggerBtn : null;
          const prevDisabled = btn ? Boolean(btn.disabled) : false;
          if (btn) { btn.disabled = true; btn.setAttribute('data-busy', '1'); }
          const release = () => {
            inflightOps.delete(method);
            if (btn) { btn.disabled = prevDisabled; btn.setAttribute('data-busy', ''); }
          };
          const seq = nextSnapSeq();
          ctx.invoke(method, payload !== undefined ? [payload] : undefined).then((res) => {
            release();
            if (!alive) return;
            if (res && res.ok === false) {
              const msgFresh = seq >= appliedMsgSeq;
              if (msgFresh) {
                appliedMsgSeq = seq;
                moveMsg = res.reason || '操作失败';
                fUi.opErr = true; fUi.opMsg = moveMsg;
              }
              if (isCompleteHomeSnap(res) && seq >= appliedSnapSeq) {
                appliedSnapSeq = seq;
                render(res);
              } else {
                if (msgFresh && lastSnap) render(lastSnap);
                if (msgFresh && !isCompleteHomeSnap(res)) recoverHomeSnapshotAfterFailure(seq);
              }
              return;
            }
            if (!res) return;
            const msgFresh = seq >= appliedMsgSeq;
            if (msgFresh) {
              appliedMsgSeq = seq;
              moveMsg = res.message || '操作完成 ✓';
              fUi.opErr = false; fUi.opMsg = moveMsg;
            }
            if (!msgFresh || seq < appliedSnapSeq) {
              /* 旧成功回包不直接覆盖新状态；无论是否晚提交，都重取权威快照合并最终状态。 */
              if (msgFresh && lastSnap) render(lastSnap);
              refreshHomeSnapshot();
              return;
            }
            if (isCompleteHomeSnap(res)) {
              appliedSnapSeq = seq;
              render(res);
            } else {
              if (lastSnap) render(lastSnap);
              refreshHomeSnapshot();
            }
          }).catch((e) => {
            release();
            if (!alive || seq < appliedMsgSeq) return;
            appliedMsgSeq = seq;
            moveMsg = (e && e.message) || '操作失败';
            fUi.opErr = true; fUi.opMsg = moveMsg;
            if (lastSnap) render(lastSnap);
            recoverHomeSnapshotAfterFailure(seq);
          });
          return true;
        };

        let pulseHome = () => {};
        const render = (d) => {
          if (!alive || !mountGuard.isActive() || !d) return;
          lastSnap = d;
          msg.hidden = true; msg.textContent = '';
          headerSlot.innerHTML = '';
          renderStickyHeader(headerSlot, d, lang, undefined, { modal, onNavigate: navigateFromHome, fetchGuide: () => ctx.invoke('guide', [{ action: 'full' }]) });
          pulseHome();

          const u2 = d.uiV2 || {};
          subCapSlot.innerHTML = '';
          subCapSlot.append(createSubCapsules([
            { id: 'rooms', label: '🏠 五分区房间' },
            { id: 'display', label: '🖼️ 陈列与相册' },
            { id: 'market', label: '🛋️ 家具市场', isAction: true },
            { id: 'farm', label: '🌱 农牧场', isAction: true },
            { id: 'move', label: '🚚 住处搬迁', isAction: true },
          ], subTab, (next) => {
            if (next !== subTab) { homeTabEpoch += 1; pulseHome.reset?.(); }
            subTab = next;
            render(lastSnap);
          }));
          const homeHelpMap = { rooms: 'home_rooms', display: 'home_display', market: 'home_market', farm: 'home_farm', move: 'home_move' };
          helpBtnSlot.innerHTML = '';
          helpBtnSlot.append(createSectionHelpBtn(homeHelpMap[subTab] || 'home_rooms', modal));

          roomsSec.hidden = subTab !== 'rooms';
          displaySec.hidden = subTab !== 'display';
          marketSec.hidden = subTab !== 'market';
          farmSec.hidden = subTab !== 'farm';
          moveSec.hidden = subTab !== 'move';

          // --- 子区 1：五分区房间（家园总览合并进房间卡片 Header） ---
          roomsSec.innerHTML = '';
          const hr = u2.homeRooms || { comfortScore: 0, comfortTitle: '朴素小家', homeEffectActive: true, homeComfortScore: 0, homeComfortTitle: '朴素小家', effectiveComfortScore: 0, effectiveComfortTitle: '朴素小家', ownedIds: [], legacyKitchenSlots: [], mergedCaps: {}, rooms: [] };
          const homeComfortTitle = hr.homeComfortTitle || hr.comfortTitle || '朴素小家';
          const homeComfortScore = hr.homeComfortScore ?? hr.comfortScore ?? 0;
          const sharedComfortScore = Math.max(0, Number(hr.sharedComfortScore) || 0);
          const sharedComfortCap = Math.max(0, Number(hr.sharedComfortCap) || 261);
          const awayFromHome = hr.homeEffectActive === false;

          const roomCard = awayFromHome
            ? el('details', 'lf-card v31-card')
            : el('div', 'lf-card v31-card');
          if (awayFromHome) {
            roomCard.setAttribute('data-away-rooms', '1');
            roomCard.addEventListener('toggle', () => { awayRoomsOpen = roomCard.open; });
            if (awayRoomsOpen) roomCard.open = true;
            const homeTown = ((u2.header && u2.header.homeTownLabel) || (d.town && d.town.name) || '主城').replace(/^🏡\s*主城：/, '').replace(/（[^）]*）$/, '');
            const homeStreet = (d.home && d.home.street) || d.street || '';
            const homeTierLabel = (d.home && d.home.tierLabel) || '';
            roomCard.append(el('summary', null, `🏠 名下住所：${homeTown}${homeStreet ? `·${homeStreet}` : ''}（${homeTierLabel} · 居家舒适度 ${homeComfortScore} · 外出暂不生效 · 点开查看）`));
          } else {
            awayRoomsOpen = false;
          }
          const sumTop = el('div', 'lf-mkt-head');
          const sumChips = el('div', 'lf-chips', '');
          sumTop.append(
            el('h3', null, `🏡 ${homeComfortTitle} · 舒适度 ${homeComfortScore}${sharedComfortScore > 0 ? `（含室友共享 +${sharedComfortScore}/封顶${sharedComfortCap}）` : ''}`),
            sumChips,
          );
          if (awayFromHome) sumChips.append(el('span', 'lf-chip warn', '外出暂不生效'));
          if (sharedComfortScore > 0) sumChips.append(el('span', 'lf-chip info', `室友共享舒适 +${sharedComfortScore}`));
          if (d.sharedLease && d.sharedLease.active) {
            const sl = d.sharedLease;
            const pct = Math.round((Number(sl.splitRatio) || 0.5) * 100);
            sumChips.append(el('span', 'lf-chip good', `合租分摊 ${pct}%（¥${sl.myMonthlyShare || 0}/月）`));
          } else if (d.sharedLease && (d.sharedLease.status === 'STALE' || (d.sharedLease.stale && d.sharedLease.status === 'ACTIVE'))) {
            sumChips.append(el('span', 'lf-chip warn', '合租票据未确认，暂按个人全额房租结算'));
          }
          if (hr.sleepLinkUnlocked) sumChips.append(el('span', 'lf-chip good', '🛏️ 睡眠联动'));
          const capsBtn = el('button', 'lf-btn sm', capsOpen ? '收起上限 ▴' : '合并上限 ▾');
          capsBtn.type = 'button';
          capsBtn.addEventListener('click', () => { capsOpen = !capsOpen; render(lastSnap); });
          const ownedBtn = el('button', 'lf-btn sm primary', `已购 (${(hr.ownedIds || []).length})`);
          ownedBtn.type = 'button';
          ownedBtn.addEventListener('click', () => {
            const catMap = new Map(((d.homeDecor && d.homeDecor.catalog) || []).map((x) => [x.id, x]));
            const archivedMap = new Map((((d.homeDecor && d.homeDecor.archivedOwned) || [])).map((x) => [x.id, x]));
            const rows = (hr.ownedIds || []).map((id) => {
              const it = catMap.get(id);
              if (it) return { title: it.name, badge: `舒适+${it.comfort}`, sub: it.effectText };
              const arch = archivedMap.get(id);
              if (arch) return { title: `${arch.name}（归档）`, badge: '包已停用', sub: '重新启用包后自动恢复可摆放' };
              return { title: `${id}（归档）`, badge: '归档', sub: '保留历史购买记录' };
            });
            for (const lg of (hr.legacyKitchenSlots || [])) {
              rows.push({ title: `老档免费兼容厨具：${lg}`, badge: '继承', sub: '已入驻厨房兼容位' });
            }
            modal.openDrawerList('已购家具与继承兼容仓库', rows);
          });
          sumChips.append(capsBtn, ownedBtn);
          roomCard.append(sumTop);
          if (Array.isArray(hr.sharedPassiveItems) && hr.sharedPassiveItems.length) {
            const sharedNames = hr.sharedPassiveItems.map((x) => x && x.name).filter(Boolean);
            if (sharedNames.length) roomCard.append(el('div', 'lf-sec lf-muted', `室友共享被动来源：${sharedNames.join('、')}`));
          }
          if (capsOpen && hr.mergedCaps) {
            const mc = hr.mergedCaps;
            const cRow = el('div', 'lf-chips');
            cRow.style.margin = '0 0 8px';
            const homePct = (k) => Math.round(((mc[k]?.home ?? mc[k]?.current) || 0) * 100);
            const effPct = (k) => Math.round(((mc[k]?.current) || 0) * 100);
            const minusPct = (n) => (n > 0 ? `-${n}` : '0');
            const plusPct = (n) => (n > 0 ? `+${n}` : '0');
            cRow.append(
              el('span', 'lf-chip info', `衰减 ${minusPct(homePct('decayRelief'))}%/30%（生效${minusPct(effPct('decayRelief'))}%）`),
              el('span', 'lf-chip info', `负荷 ${minusPct(homePct('loadRelief'))}%/30%（生效${minusPct(effPct('loadRelief'))}%）`),
              el('span', 'lf-chip info', `学识 ${plusPct(homePct('knowledgeEfficiency'))}%/25%（生效${plusPct(effPct('knowledgeEfficiency'))}%）`),
              el('span', 'lf-chip info', `品质 ${plusPct(homePct('craftQualityBonus'))}%/22%（生效${plusPct(effPct('craftQualityBonus'))}%）`),
            );
            roomCard.append(cRow);
          }
          const rTabs = el('div', 'lf-tabs');
          const roomList = hr.rooms || [];
          for (const rm of roomList) {
            const b = el('button', 'lf-btn sm lf-tab', rm.label);
            b.type = 'button';
            if (rm.id === roomTab) b.setAttribute('data-on', '1');
            b.addEventListener('click', () => { roomTab = rm.id; render(lastSnap); });
            rTabs.append(b);
          }
          roomCard.append(rTabs);
          const curRoom = roomList.find((x) => x.id === roomTab) || roomList[0];
          if (curRoom) {
            if (curRoom.id === 'bedroom' && curRoom.sleepLinkUnlocked) {
              roomCard.append(el('div', 'lf-chips', ''));
              roomCard.lastChild.append(el('span', 'lf-chip good', '🛏️ 桌宠睡眠联动已解锁'));
            }
            const slotsGrid = el('div', 'lf-grid3 v31-room-grid');
            slotsGrid.style.marginTop = '8px';
            for (const sl of (curRoom.slots || [])) {
              const contributions = Array.isArray(sl.sharedContributions) ? sl.sharedContributions : [];
              const isSharedSlot = Boolean(sl.shared && sl.sharedItemName && !sl.itemId);
              const isEmptySlot = !sl.itemId && !isSharedSlot;
              const sc = el('div', `lf-room-slot${isEmptySlot ? ' empty' : ''}`);
              const shownName = isSharedSlot ? sl.sharedItemName : sl.itemName;
              sc.append(el('strong', null, isEmptySlot ? `${sl.slotLabel}槽 · 空置` : `${sl.slotLabel}槽：${shownName}`));
              if (isSharedSlot) sc.append(el('span', 'lf-chip info', '室友共享 · 只读'));
              if (sl.tierLabel) sc.append(el('span', 'lf-chip own', `${sl.tierLabel} · 舒适+${sl.comfort}`));
              if (isSharedSlot) sc.append(el('span', 'lf-chip info', `舒适+${Number(sl.sharedComfort) || 0}`));
              // 自有非空时也分别展示同槽胜出的共享贡献（舒适胜出/被动胜出，只读）
              if (!isSharedSlot && contributions.length) {
                for (const ct of contributions) {
                  const bits = [];
                  if (ct.winsComfort) bits.push(`舒适+${Number(ct.comfort) || 0} 胜出`);
                  if (ct.winsPassive) bits.push('被动胜出');
                  sc.append(el('span', 'lf-chip info', `室友共享：${ct.name}${bits.length ? `（${bits.join('、')}）` : ''} · 只读`));
                }
              }
              if (awayFromHome && (sl.itemId || isSharedSlot)) sc.append(el('span', 'lf-chip warn', '外出暂不生效'));
              sc.append(el('p', 'lf-sec', isEmptySlot ? `${curRoom.label}还空着，可等桌宠自己添置，或去家具市场帮忙挑选` : (isSharedSlot ? (sl.sharedEffectText || '') : (sl.effectText || ''))));
              slotsGrid.append(sc);
            }
            roomCard.append(slotsGrid);
          }
          roomsSec.append(roomCard);
          const extraSlot = el('div', null);
          const hasNoPets = Boolean(d.petSitter && d.petSitter.noPets);
          if (hasNoPets) {
            renderModSlots(extraSlot, u2.modSlotCards, 'home_room_extra', modal, { excludeModIds: ['dlc_companion_pets'] });
            extraSlot.hidden = false;
            const petHint = el('div', 'lf-festival-preview');
            petHint.setAttribute('data-pet-empty-hint', '1');
            petHint.textContent = '尚未领养宠物 · 领养后解锁居家宠物角与照看帮手';
            extraSlot.append(petHint);
          } else {
            renderModSlots(extraSlot, u2.modSlotCards, 'home_room_extra', modal);
          }
          roomsSec.append(extraSlot);

          // 居家宠物照看帮手：pets.length === 0（noPets）时隐藏整张卡片
          if (d.petSitter && !d.petSitter.noPets) {
            const ps = d.petSitter;
            const sitterCard = el('div', 'lf-card action-zone');
            sitterCard.setAttribute('data-pet-sitter-card', '1');
            sitterCard.append(headingWithHelp('h3', '🐾 居家宠物照看帮手', 'home_pet_sitter', modal));
            const psChips = el('div', 'lf-chips');
            psChips.append(el('span', ps.hired ? (ps.paused ? 'lf-chip warn' : 'lf-chip good') : 'lf-chip', ps.statusText));
            for (const pp of ps.perPet || []) psChips.append(el('span', 'lf-chip info', `${pp.name}：日粮代喂 ¥${pp.feed}/天 · 喂食陪玩全托 ¥${pp.full}/天`));
            sitterCard.append(psChips);
            const psRow = el('div', 'lf-chips');
            const cannotHire = ps.noPets || ps.paused;
            const hireTip = ps.noPets ? '领养宠物后可雇用' : (ps.paused ? '外出托管接管中，回家后再雇用' : '只扣自有资金，当天已亲手照顾则免费');
            const feedBtn = el('button', 'lf-btn sm farm-act', '雇日粮代喂');
            feedBtn.type = 'button'; feedBtn.disabled = cannotHire; feedBtn.title = hireTip;
            feedBtn.addEventListener('click', () => runOp('hirePetSitter', { plan: 'feed' }, feedBtn));
            const fullBtn = el('button', 'lf-btn sm farm-act', '雇喂食陪玩全托');
            fullBtn.type = 'button'; fullBtn.disabled = cannotHire; fullBtn.title = hireTip;
            fullBtn.addEventListener('click', () => runOp('hirePetSitter', { plan: 'full' }, fullBtn));
            const stopBtn = el('button', 'lf-btn sm danger', '停雇');
            stopBtn.type = 'button'; stopBtn.disabled = !ps.hired; stopBtn.title = ps.hired ? '随时停雇，不收违约金' : '当前未雇用';
            stopBtn.addEventListener('click', () => runOp('unhirePetSitter', {}, stopBtn));
            psRow.append(feedBtn, fullBtn, stopBtn);
            sitterCard.append(psRow);
            sitterCard.append(el('p', 'lf-note-line', ps.noPets ? '领养宠物后可雇用。' : (ps.summary || '按只按天计费，只扣自有资金；外出托管自动交接不重复收费，随时可停雇。')));
            roomsSec.append(sitterCard);
          }

          // --- 子区 2：陈列与相册 ---
          displaySec.innerHTML = '';
          if (d.mayor && d.mayor.townName) {
            const memory = el('div', 'lf-card lf-town-memory');
            memory.append(el('h3', null, d.mayor.townName+' · 我的城镇纪念'));
            for (const line of (d.mayor.personal || [])) memory.append(el('p', null, line));
            if (!(d.mayor.personal || []).length) memory.append(el('p', null, '暂无已确认的个人纪念。'));
            memory.append(el('p', null, [d.mayor.synced,d.mayor.reason,'只供留念，不占展柜格位'].filter(Boolean).join(' · ')));
            displaySec.append(memory);
          }
          const cab = u2.honorCabinet || { owned: false, price: 3200, baselineBonus: 0, baselineCap: 8, slots: [], candidates: [], setBonusReady: false, setBonusActive: false, setBonusMissing: [], canOperate: true, awayHint: '回家后再整理展柜', passiveSummary: { craftQuality: 0, graceHours: 0, moodRecovery: 0, inspiration: 0 } };
          const cabCap = cab.baselineCap || 8;
          const setTxt = cab.setBonusActive ? ' · 满柜烟火与远方已激活' : (cab.setBonusReady ? ' · 套装已备齐（暂不生效）' : '');
          const cabCard = el('div', 'lf-card v31-card');
          cabCard.append(headingWithHelp('h3', `🏆 客厅荣誉展示柜（当前加成 +${cab.baselineBonus || 0}/+${cabCap}${setTxt}）`, 'home_honor_cabinet', modal));
          const ps = cab.passiveSummary || {};
          const psActiveParts = [
            ps.craftQuality ? `高品率 +${Math.round(ps.craftQuality * 100)}%` : '',
            ps.graceHours ? `防荒废宽限 +${ps.graceHours}h` : '',
            ps.moodRecovery ? `心情恢复 +${Math.round(ps.moodRecovery * 100)}%` : '',
            ps.inspiration ? `灵感 +${Math.round(ps.inspiration * 100)}%` : '',
          ].filter(Boolean);
          if (psActiveParts.length) {
            cabCard.append(el('p', 'lf-muted', `当前被动：${psActiveParts.join(' · ')}`));
          }
          if (!cab.setBonusReady) {
            cabCard.append(el('p', 'lf-note', `「满柜烟火与远方」套装还缺：${(cab.setBonusMissing || []).join('、') || '雅集奖杯、自制作品、旅途纪念品'} · 入柜后可随时撤下或替换`));
          }
          if (!cab.canOperate) {
            cabCard.append(el('p', 'lf-warn', `🧳 ${cab.awayHint || '回家后再整理展柜'}（离家期间展柜加成暂不生效，回主城居家自动恢复，居家 +${cab.baselineBonus || 0}/+${cabCap}）。`));
          }
          // 清理旧隐藏兼容 span；若四项展示区均未购置/全空，用 2×2 紧凑灰卡一屏总览
          const nc = u2.neighborCollection || { baselineBonus: 0, baselineCap: 5, moodRecoveryBonus: 0, slots: [], candidates: [], canOperate: true, awayHint: '回家后再整理展柜' };
          const cabHasContent = Boolean(cab.owned || (cab.candidates && cab.candidates.length));
          const ncHasContent = Boolean((nc.slots || []).some((s) => !s.empty) || (nc.candidates && nc.candidates.length));
          const wallPre = u2.photoWall || { owned: false, price: 240, items: [] };
          const tdPre = d.travelDisplay || { slots: [], slotCount: { unlocked: 3, used: 0, max: 5, collected: 0 }, candidates: [], badges: {}, autoGiftPhoto: true };
          const wallHasContent = Boolean(wallPre.owned || (wallPre.items || []).length);
          const tdHasContent = Boolean((tdPre.slots || []).length || (tdPre.candidates || []).length);
          const allDisplayEmpty = !cabHasContent && !ncHasContent && !wallHasContent && !tdHasContent;
          if (allDisplayEmpty) {
            const emptyGrid = el('div', 'lf-display-empty-grid');
            emptyGrid.setAttribute('data-display-empty-grid', '1');
            for (const [title, desc] of [
              ['🏆 荣誉展示柜', `未置办（¥${cab.price || 3200}）· 家具市场购置摆放后解锁 6 格展柜`],
              ['🎁 街坊珍藏角', '0/3 空置 · 只收标有「可入客厅珍藏角」的街坊手作。仅在家陈列时生效。' + (awayFromHome ? '回家后可整理。' : '')],
              ['📌 软木照片墙', `未置办（¥${wallPre.price || 240}）· 购置后可钉 6 张生活照`],
              ['🧳 旅行陈列角', '0/3 空置 · 旅途纪念品带回后可上架 · 归途自动赠礼合照：' + (tdPre.autoGiftPhoto ? '开' : '关') + ' · 拍照不会送出实物'],
            ]) {
              const gc = el('div', 'lf-display-empty-card');
              gc.append(el('strong', null, title), el('span', 'lf-muted', desc));
              emptyGrid.append(gc);
            }
            displaySec.append(emptyGrid);
          }
          if (!allDisplayEmpty) {
          if (!cab.owned) {
            cabCard.append(el('p', 'lf-warn', '未摆放展示柜，当前加成 +0（请到家具市场购置并摆放后生效）。'));
          } else {
            const cGrid = el('div', 'lf-cabinet-grid');
            for (const sl of (cab.slots || [])) {
              const cell = el('div', 'lf-cabinet-cell' + (sl.empty ? ' empty' : '') + (sl.archived ? ' archived' : ''));
              if (sl.empty) {
                cell.textContent = `展位 #${sl.index + 1} · 空置`;
              } else {
                cell.append(el('strong', null, sl.title || '藏品'));
                if (sl.tierLabel) cell.append(el('span', 'lf-chip own v31-exhibit', sl.tierLabel));
                cell.append(el('span', 'lf-chip ok v31-exhibit', sl.gainText || '✨ 总心情基线 +1'));
                if (sl.note) cell.append(el('span', 'lf-muted', sl.note));
                if (sl.archived) cell.append(el('span', 'lf-chip warn', '已停用风物包·不计加成'));
                if (sl.lockedInCabinet) {
                  cell.append(el('span', 'lf-chip warn', '🔒 展柜锁定（禁摆摊/禁小店上架）'));
                }
                const ops = el('div', 'lf-cabinet-ops');
                const rmBtn = el('button', 'lf-btn sm', '撤下');
                rmBtn.type = 'button';
                rmBtn.disabled = !cab.canOperate;
                rmBtn.addEventListener('click', () => runOp('honorCabinetRemove', { itemId: sl.id }, rmBtn));
                const rpBtn = el('button', 'lf-btn sm', replaceTarget === sl.id ? '取消替换' : '替换');
                rpBtn.type = 'button';
                rpBtn.disabled = !cab.canOperate;
                rpBtn.addEventListener('click', () => { replaceTarget = replaceTarget === sl.id ? '' : sl.id; render(lastSnap); });
                ops.append(rmBtn, rpBtn);
                cell.append(ops);
              }
              cGrid.append(cell);
            }
            cabCard.append(cGrid);
          }
          const cabCands = cab.candidates || [];
          if (cab.owned && cabCands.length) {
            const candBox = el('div', 'lf-cabinet-cands');
            const replaceLabel = replaceTarget
              ? ((cab.slots || []).find((s) => s.id === replaceTarget || s.title === replaceTarget)?.title || replaceTarget)
              : '';
            candBox.append(el('p', 'lf-sec', replaceTarget ? `已选要替换的展位：${replaceLabel}（点候选右侧按钮完成替换）` : '可入柜候选：'));
            for (const c of cabCands) {
              const row = el('div', 'lf-cabinet-cand');
              row.append(el('strong', null, c.title || c.id));
              row.append(el('span', 'lf-chip own', c.tierLabel || ''));
              row.append(el('span', 'lf-muted', candGainText(c.gain)));
              const btn = el('button', 'lf-btn sm primary', replaceTarget ? '替换此格' : '入柜');
              btn.type = 'button';
              btn.disabled = !cab.canOperate || (!replaceTarget && !c.canPlace);
              btn.addEventListener('click', () => {
                if (replaceTarget) {
                  const target = replaceTarget;
                  replaceTarget = '';
                  runOp('honorCabinetReplace', { itemId: c.key, replaceId: target }, btn);
                } else {
                  runOp('honorCabinetPlace', { itemId: c.key }, btn);
                }
              });
              row.append(btn);
              if (c.blockedReason) row.append(el('span', 'lf-muted', c.blockedReason));
              candBox.append(row);
            }
            cabCard.append(candBox);
          }
          displaySec.append(cabCard);

          // --- 街坊珍藏角：独立 3 格，与 6 格荣誉柜分开，无需先买展柜 ---
          const ncCap = nc.baselineCap || 5;
          const ncCard = el('div', 'lf-card v31-card lf-neighbor-collection');
          const ncUsed = (nc.slots || []).filter((s) => !s.empty).length;
          const ncAtHome = !awayFromHome && nc.canOperate;
          if (!ncAtHome || !(nc.slots || []).some((s) => s.id === neighborReplaceTarget && !s.empty)) neighborReplaceTarget = '';
          const ncEffective = awayFromHome ? 0 : (nc.baselineBonus || 0);
          ncCard.append(headingWithHelp('h3', `🎁 客厅街坊珍藏角（当前加成 +${ncEffective}/+${ncCap}${awayFromHome ? ' · 离家暂不生效' : ''}）`, 'home_neighbor_collection', modal));
          const ncSpace = ncUsed < 3 ? `已用 ${ncUsed}/3 格。` : (ncAtHome ? '3/3 已满，可撤下或替换。' : '3/3 已满。');
          ncCard.append(el('p', 'lf-note', ncSpace +
            '只收支持陈列的街坊精品或臻品手作。仅在家陈列时生效，撤下后可自用，仍不可转卖。'));
          if (!awayFromHome && (nc.moodRecoveryBonus || 0) > 0) {
            ncCard.append(el('p', 'lf-muted', `当前心情恢复 +${Math.round(nc.moodRecoveryBonus * 100)}%`));
          }
          if (!ncAtHome) ncCard.append(el('p', 'lf-warn', '🧳 回家后再整理街坊珍藏角。'));
          const ncGrid = el('div', 'lf-cabinet-grid');
          for (const sl of (nc.slots || [])) {
            const cell = el('div', 'lf-cabinet-cell' + (sl.empty ? ' empty' : '') + (sl.archived ? ' archived' : ''));
            if (sl.empty) {
              cell.textContent = `珍藏位 #${sl.index + 1} · 空置`;
            } else {
              cell.append(el('strong', null, sl.title || '街坊珍藏'));
              if (sl.tierLabel && !sl.title?.includes('【' + sl.tierLabel + '】')) cell.append(el('span', 'lf-chip own v31-exhibit', sl.tierLabel));
              if (sl.gainText) cell.append(el('span', 'lf-chip ok v31-exhibit', (awayFromHome && !sl.archived ? '回家后 ' : '') + sl.gainText));
              cell.append(el('span', 'lf-chip warn', '🔒 陈列中 · 不可转卖'));
              if (sl.note) cell.append(el('span', 'lf-muted', sl.note));
              if (sl.archived) cell.append(el('span', 'lf-chip warn', '已停用风物包·不计加成'));
              const ops = el('div', 'lf-cabinet-ops');
              const rmBtn = el('button', 'lf-btn sm', '撤下');
              rmBtn.type = 'button';
              rmBtn.disabled = !ncAtHome;
              rmBtn.addEventListener('click', () => runOp('neighborCollectionRemove', { itemId: sl.id }, rmBtn));
              const rpBtn = el('button', 'lf-btn sm', neighborReplaceTarget === sl.id ? '取消替换' : '替换');
              rpBtn.type = 'button';
              rpBtn.disabled = !ncAtHome || !(nc.candidates || []).some((c) => c.canPlace || c.replaceable);
              rpBtn.addEventListener('click', () => { neighborReplaceTarget = neighborReplaceTarget === sl.id ? '' : sl.id; render(lastSnap); });
              ops.append(rmBtn, rpBtn);
              cell.append(ops);
            }
            ncGrid.append(cell);
          }
          ncCard.append(ncGrid);
          const ncCands = nc.candidates || [];
          if (ncCands.length) {
            const candBox = el('div', 'lf-cabinet-cands');
            const ncReplaceLabel = neighborReplaceTarget
              ? ((nc.slots || []).find((s) => s.id === neighborReplaceTarget || s.title === neighborReplaceTarget)?.title || neighborReplaceTarget)
              : '';
            candBox.append(el('p', 'lf-sec', neighborReplaceTarget ? `已选要替换的珍藏位：${ncReplaceLabel}` : '可入角候选 · 居家陈列效果'));
            for (const c of ncCands) {
              const row = el('div', 'lf-cabinet-cand');
              row.append(el('strong', null, c.title || c.id));
              if (c.tierLabel && !c.title?.includes('【' + c.tierLabel.replace(/^街坊/, '') + '】')) row.append(el('span', 'lf-chip own', c.tierLabel));
              row.append(el('span', 'lf-muted', candGainText(c.gain)));
              const btn = el('button', 'lf-btn sm primary', neighborReplaceTarget ? '替换此格' : '入角');
              btn.type = 'button';
              btn.disabled = !ncAtHome || !(c.canPlace || (neighborReplaceTarget && c.replaceable));
              btn.addEventListener('click', () => {
                if (neighborReplaceTarget) {
                  const target = neighborReplaceTarget;
                  neighborReplaceTarget = '';
                  runOp('neighborCollectionReplace', { itemId: c.key, replaceId: target }, btn);
                } else {
                  runOp('neighborCollectionPlace', { itemId: c.key }, btn);
                }
              });
              row.append(btn);
              if (c.blockedReason && !c.replaceable) row.append(el('span', 'lf-muted', c.blockedReason));
              candBox.append(row);
            }
            ncCard.append(candBox);
          } else {
            ncCard.append(el('p', 'lf-muted', '暂无可入角候选。逛摊或小店时可留意「可入客厅珍藏角」标记。'));
          }
          displaySec.append(ncCard);

          const wall = u2.photoWall || { owned: false, price: 240, items: [] };
          const wallCard = el('div', 'lf-card');
          wallCard.append(headingWithHelp('h3', `📌 客厅软木照片墙（已挂 ${(wall.items || []).length}/6）`, 'home_photo_wall', modal));
          if (!wall.owned) {
            wallCard.append(el('p', 'lf-muted', `尚未置办软木照片墙（¥${wall.price || 240}），购置或将生活照钉上墙后在此展示。`));
          } else if (!(wall.items || []).length) {
            wallCard.append(el('p', 'lf-muted', '照片墙还空着，可在「扩展 → 📷 生图与素材 → 🖼️ 相册与拍照」将照片钉上照片墙。'));
          } else {
            const wGrid = el('div', 'lf-photo-grid');
            const wHolders = new Map();
            for (const p of wall.items) {
              const card = el('div', 'lf-photo-card');
              card.append(createPhotoThumbElement(p, () => modal.openImageLightbox(p, ctx), wHolders));
              const pb = el('div', 'lf-photo-body');
              pb.append(el('strong', null, p.title || (p.source === 'journey_return' ? '归途留影' : '留影')));
              if (p.source === 'journey_return') {
                const metaBits = [p.dateKey, p.city, ...(Array.isArray(p.sceneTags) ? p.sceneTags.slice(0, 3).map((t) => `#${t}`) : [])].filter(Boolean);
                if (metaBits.length) pb.append(el('div', 'lf-muted', metaBits.join(' · ')));
              }
              pb.append(el('div', 'lf-sec', p.caption || p.storyText || (p.source === 'journey_return' ? '归途留影手账' : '手账留念')));
              const actRow = el('div', 'lf-chips');
              const vBtn = el('button', 'lf-btn sm', '打开阅览');
              vBtn.type = 'button';
              vBtn.addEventListener('click', () => modal.openImageLightbox(p, ctx));
              const unpinBtn = el('button', 'lf-btn sm', '撤墙');
              unpinBtn.type = 'button';
              unpinBtn.setAttribute('data-wall-unpin', p.handle || p.id || '');
              unpinBtn.addEventListener('click', () => runOp('photoPin', { id: p.handle || p.id, pinned: false }, unpinBtn));
              actRow.append(vBtn, unpinBtn);
              pb.append(actRow);
              card.append(pb);
              wGrid.append(card);
            }
            wallCard.append(wGrid);
            hydratePhotoImages(ctx, wall.items, wGrid, (po) => () => modal.openImageLightbox(po, ctx), wHolders);
          }
          displaySec.append(wallCard);

          // --- 单 22：旅行陈列角（居家陈列 + 赠礼合照） ---
          const td = d.travelDisplay || { slots: [], slotCount: { unlocked: 3, used: 0, max: 5, collected: 0 }, candidates: [], badges: {}, autoGiftPhoto: true };
          const tdCard = el('div', 'lf-card v31-card');
          const tdCount = td.slotCount || { unlocked: 3, used: 0, max: 5, collected: 0 };
          tdCard.append(headingWithHelp('h3', `🧳 旅行陈列角（${(td.slots || []).length}/${tdCount.unlocked || 3} 槽 · 已收集 ${tdCount.collected || 0} 件不同纪念品）`, 'home_travel_corner', modal));
          const tdBadges = el('div', 'lf-chips');
          for (const bk of ['coastal', 'historic', 'overseas']) {
            const b = (td.badges || {})[bk] || { label: TRAVEL_BADGE_LABEL_MAP[bk] || bk, count: 0, lit: false, need: 3 };
            tdBadges.append(el('span', `lf-chip${b.lit ? ' good' : ''}`, `${b.lit ? '🏅 ' : ''}${b.label || TRAVEL_BADGE_LABEL_MAP[bk] || bk} ${b.count}/${b.need || 3}`));
          }
          tdBadges.append(el('span', `lf-chip${td.autoGiftPhoto ? ' info' : ''}`, td.autoGiftPhoto ? '归途自动赠礼合照：开' : '归途自动赠礼合照：关'));
          tdBadges.append(el('span', 'lf-chip', '拍照不会送出实物'));
          tdCard.append(tdBadges);
          if (!(td.slots || []).length) {
            tdCard.append(el('p', 'lf-muted', '旅行陈列角还空着，可从下方挑选上架。'));
          } else {
            const tdRows = el('div', null);
            for (const sl of td.slots) {
              const row = el('div', 'lf-home-market-row');
              row.append(
                el('strong', null, `#${sl.slotIndex} ${sl.city}的「${sl.name}」`),
                el('span', 'lf-chip', formatStallCategoryLabel(sl.stallCategory || sl.category || 'souvenir')),
              );
              const firstSwap = (td.candidates || []).find((c) => c.canPlace !== false);
              if (firstSwap) {
                const swapBtn = el('button', 'lf-btn sm', '替换');
                swapBtn.type = 'button';
                swapBtn.title = `用「${firstSwap.name}」替换`;
                swapBtn.addEventListener('click', () => runOp('travelDisplayReplace', { oldInstanceId: sl.instanceId, newInstanceId: firstSwap.instanceId }, swapBtn));
                row.append(swapBtn);
              }
              if (sl.nonResellable) row.append(el('span', 'lf-chip warn', '零花购入·禁转卖'));
              if (sl.photo && !sl.photo.missing) {
                const viewBtn = el('button', 'lf-btn sm', '查看合照');
                viewBtn.type = 'button';
                viewBtn.addEventListener('click', () => modal.openImageLightbox({ ...sl.photo, id: sl.giftedPhotoId, title: sl.photo.title || `赠礼合照：${sl.name}`, hasImage: sl.photo.hasImage !== false }, ctx));
                const reBtn = el('button', 'lf-btn sm', '重拍');
                reBtn.type = 'button';
                reBtn.addEventListener('click', () => runOp('giftPhotoTake', { instanceId: sl.instanceId, catalogId: sl.catalogId }, reBtn));
                row.append(viewBtn, reBtn);
              } else {
                const retake = Boolean(sl.giftedPhotoId) || Boolean(sl.tripId && td.lastGiftPhotoTripKey && sl.tripId === td.lastGiftPhotoTripKey);
                const shotBtn = el('button', 'lf-btn sm primary', sl.giftedPhotoId ? '重拍' : (retake ? '补拍赠礼照' : '拍赠礼照'));
                shotBtn.type = 'button';
                shotBtn.addEventListener('click', () => runOp('giftPhotoTake', { instanceId: sl.instanceId, catalogId: sl.catalogId }, shotBtn));
                row.append(shotBtn);
              }
              const takeBtn = el('button', 'lf-btn sm', '撤下');
              takeBtn.type = 'button';
              takeBtn.addEventListener('click', () => runOp('travelDisplayRemove', { instanceId: sl.instanceId }, takeBtn));
              row.append(takeBtn);
              tdRows.append(row);
            }
            tdCard.append(tdRows);
          }
          if ((td.candidates || []).length) {
            tdCard.append(el('div', 'lf-subh', '随身纪念品卡（可上架 / 拍赠礼照）'));
            for (const c of td.candidates) {
              const row = el('div', 'lf-home-market-row');
              row.append(
                el('strong', null, `${c.city}的「${c.name}」${c.charges > 1 ? `×${c.charges}` : ''}`),
                el('span', 'lf-chip', formatStallCategoryLabel(c.stallCategory || 'souvenir')),
              );
              if (c.nonResellable) row.append(el('span', 'lf-chip warn', '零花购入·禁转卖'));
              if (c.giftedPhotoId && c.photo && !c.photo.missing) {
                const vBtn = el('button', 'lf-btn sm', '查看合照');
                vBtn.type = 'button';
                vBtn.addEventListener('click', () => modal.openImageLightbox({ ...c.photo, id: c.giftedPhotoId, title: c.photo.title || `赠礼合照：${c.name}`, hasImage: c.photo.hasImage !== false }, ctx));
                row.append(vBtn);
              }
              const retake = Boolean(c.giftedPhotoId) || Boolean(c.tripId && td.lastGiftPhotoTripKey && c.tripId === td.lastGiftPhotoTripKey);
              const shotBtn = el('button', 'lf-btn sm', c.giftedPhotoId ? '重拍' : (retake ? '补拍赠礼照' : '拍赠礼照'));
              shotBtn.type = 'button';
              shotBtn.addEventListener('click', () => runOp('giftPhotoTake', { instanceId: c.instanceId, catalogId: c.catalogId }, shotBtn));
              row.append(shotBtn);
              if (c.canPlace !== false) {
                const placeBtn = el('button', 'lf-btn sm primary', '上架');
                placeBtn.type = 'button';
                placeBtn.addEventListener('click', () => runOp('travelDisplayPlace', { instanceId: c.instanceId }, placeBtn));
                row.append(placeBtn);
              } else if (c.placeBlockedReason) {
                row.append(el('span', 'lf-muted', c.placeBlockedReason));
              }
              tdCard.append(row);
            }
          }
          displaySec.append(tdCard);
          } // end !allDisplayEmpty

          // --- 子区 3：🛋️ 家具市场（全量目录 + 5 房间筛选 + 购置/摆放） ---
          marketSec.innerHTML = '';
          const hd = d.homeDecor || {};
          const decorCatalog = Array.isArray(hd.catalog) ? hd.catalog : [];
          const ownedSetHome = new Set(hd.ownedIds || []);
          const placedHome = hd.placed || {};
          const roomLabelsHome = hd.roomLabels || {};
          const slotLabelsHome = hd.slotLabels || {};
          const tierLabelsHome = { starter: '入门', advanced: '进阶', collector: '典藏' };
          const marketCard = el('div', 'lf-card v31-card');
          marketCard.append(headingWithHelp('h3', `🛋️ 家具市场（全 ${decorCatalog.length} 件 · 已购 ${ownedSetHome.size} 件）`, 'home_furniture_market', modal));
          marketCard.append(el('p', 'lf-sec', '仅扣自有资金；购置后按房间摆放才生效被动效果。徽章：未购 / 已购在仓 / 已摆放。'));
          const marketFilters = el('div', 'lf-chips v31-filter-bar');
          const roomChoices = [
            { id: 'all', label: '全部' },
            { id: 'living_room', label: roomLabelsHome.living_room || '客厅' },
            { id: 'bedroom', label: roomLabelsHome.bedroom || '卧室' },
            { id: 'kitchen', label: roomLabelsHome.kitchen || '厨房' },
            { id: 'study', label: '书房/盥洗间' },
            { id: 'balcony', label: roomLabelsHome.balcony || '阳台' },
          ];
          for (const rc of roomChoices) {
            const rb = el('button', `lf-btn sm${marketRoom === rc.id ? ' primary' : ''}`, rc.label);
            rb.type = 'button';
            rb.addEventListener('click', () => { marketRoom = rc.id; render(lastSnap); });
            marketFilters.append(rb);
          }
          marketCard.append(marketFilters);
          const marketList = el('div', 'lf-home-market-list v31-market-grid');
          for (const it of decorCatalog) {
            if (marketRoom !== 'all') {
              const wantedRoom = marketRoom === 'study' ? 'bathroom' : marketRoom;
              if (it.room !== wantedRoom) continue;
            }
            const isOwned = ownedSetHome.has(it.id);
            const isPlaced = Object.values(placedHome).includes(it.id);
            const badge = isPlaced ? '已摆放' : (isOwned ? '已购在仓' : '未购');
            const row = el('div', 'lf-home-market-row');
            row.append(
              el('strong', null, it.name || it.id),
              el('span', 'lf-chip', tierLabelsHome[it.tier] || '默认'),
              el('span', 'lf-muted', `${roomLabelsHome[it.room] || it.room || ''} · ${slotLabelsHome[it.slot] || it.slot || ''}`),
              el('span', 'lf-chip own', `¥${it.price}`),
              el('span', 'lf-muted', `舒适+${it.comfort}`),
              el('span', 'lf-muted', it.effectText || ''),
              el('span', `lf-chip${isPlaced ? ' good' : ''}`, badge),
            );
            if (!isOwned) {
              const buyBtn = el('button', 'lf-btn sm primary', `购置（¥${it.price}）`);
              buyBtn.type = 'button';
              buyBtn.addEventListener('click', () => runOp('buyHomeItem', { itemId: it.id }, buyBtn));
              row.append(buyBtn);
            } else if (!isPlaced) {
              const placeBtn = el('button', 'lf-btn sm', '摆放');
              placeBtn.type = 'button';
              placeBtn.addEventListener('click', () => runOp('placeHomeItem', { itemId: it.id }, placeBtn));
              row.append(placeBtn);
            } else {
              row.append(el('span', 'lf-chip good', '已摆放'));
            }
            marketList.append(row);
          }
          marketCard.append(marketList);
          marketSec.append(marketCard);

          // --- 子区 4：住处搬迁 (搬家/迁居操作区) ---
          moveSec.innerHTML = '';
          moveSec.append(el('div', 'lf-action-banner', '🚚 住处与迁居：可办理换房（扣自有资金）、本城免费换街或 Hub 多城免押迁居。'));
          const mvCard = el('div', 'lf-card action-zone');
          mvCard.append(headingWithHelp('h3', t(lang, 'moves'), 'home_moves', modal));
          const runMove = (tier, street, townId) => {
            if (moveBusy) return;
            moveBusy = true;
            moveMsg = t(lang, 'moving');
            render(lastSnap);
            const seq = nextSnapSeq();
            const p = townId
              ? ctx.invoke('moveTown', [{ townId }])
              : ctx.invoke('move', [street ? { street } : { tier }]);
            p.then((res) => {
              moveBusy = false;
              if (!alive) return;
              const msgFresh = seq >= appliedMsgSeq;
              if (msgFresh) {
                appliedMsgSeq = seq;
                moveMsg = res && res.reason ? res.reason : '办理完成 ✓';
              }
              if (msgFresh && res && isCompleteHomeSnap(res) && seq >= appliedSnapSeq) {
                appliedSnapSeq = seq;
                render(res);
                return;
              }
              if (lastSnap) render(lastSnap);
              if (res && res.ok === false) {
                if (msgFresh && !isCompleteHomeSnap(res)) recoverHomeSnapshotAfterFailure(seq);
                return;
              }
              refreshHomeSnapshot();
            }).catch((e) => {
              moveBusy = false;
              if (!alive) return;
              if (seq < appliedMsgSeq) {
                if (lastSnap) render(lastSnap);
                return;
              }
              appliedMsgSeq = seq;
              moveMsg = (e && e.message) || '操作失败';
              if (lastSnap) render(lastSnap);
              recoverHomeSnapshotAfterFailure(seq);
            });
          };
          for (const q of (d.moveQuotes || [])) {
            const affordable = q.canAfford !== undefined
              ? Boolean(q.canAfford)
              : (q.ok !== undefined ? Boolean(q.ok) : !(q.short > 0));
            const row = el('div', 'lf-move');
            row.append(el('span', 'nm', q.label));
            const c = el('span', 'cost');
            c.append(document.createTextNode(`月租 ¥${q.monthly} · 押二付一需 ¥${q.deposit}`));
            if (!q.current && !affordable && q.short > 0) c.append(el('span', 'lf-chip bad', ` 差 ¥${q.short}`));
            row.append(c);
            if (q.current) {
              row.append(el('span', 'lf-chip good', t(lang, 'livingHere')));
            } else {
              const mb = el('button', 'lf-btn sm farm-act', affordable ? t(lang, 'moveTo') : t(lang, 'cantMove'));
              mb.type = 'button';
              mb.disabled = moveBusy || !affordable;
              mb.addEventListener('click', () => runMove(q.tier, '', ''));
              row.append(mb);
            }
            mvCard.append(row);
          }
          if (moveMsg) mvCard.append(el('p', 'lf-sec', moveMsg));
          mvCard.append(el('p', 'lf-note-line', t(lang, 'moveNote')));

          const stQuotes = d.streetQuotes || [];
          if (stQuotes.length) {
            mvCard.append(el('h3', null, t(lang, 'streetsTitle')));
            for (const sq of stQuotes) {
              const row = el('div', 'lf-move');
              row.append(el('span', 'nm', sq.name));
              row.append(el('span', 'cost', `${sq.desc || ''}${sq.modsText ? `（${sq.modsText}）` : ''}`));
              if (sq.current) row.append(el('span', 'lf-chip good', t(lang, 'livingHere')));
              else {
                const sb = el('button', 'lf-btn sm farm-act', t(lang, 'moveStreetTo'));
                sb.type = 'button';
                sb.disabled = moveBusy;
                sb.addEventListener('click', () => runMove('', sq.name, ''));
                row.append(sb);
              }
              mvCard.append(row);
            }
            mvCard.append(el('p', 'lf-note-line', t(lang, 'streetMoveNote')));
          }
          if (d.hub?.enabled && d.hub.residenceNotice) mvCard.append(el('p','lf-note-line',d.hub.residenceNotice));
          if (d.hub && d.hub.enabled && Array.isArray(d.hub.towns) && d.hub.towns.length) {
            mvCard.append(el('h3', null, t(lang, 'townsTitle')));
            mvCard.append(el('p','lf-note-line', d.hub.shopElsewhere && !d.hub.residenceNotice
              ? '小店仍在别城。选择现居城可把店迁来，保留当前街道。选其他城时，小店也会随迁。'
              : '主动选城会把自家小店迁到所选城邦。查看或同城换街不会迁店。'));
            for (const tw of d.hub.towns) {
              const row = el('div', 'lf-move');
              row.append(el('span', 'nm', tw.name));
              row.append(el('span', 'cost', tw.notice || `${tw.residentCount || 0} 位居民`));
              const here = !d.hub.residenceAbsent && tw.id === d.town?.id;
              if (here) row.append(el('span', 'lf-chip good', d.hub.residenceNotice ? '待核实' : t(lang, 'livingHere')));
              if (!here || d.hub.shopElsewhere && !d.hub.residenceNotice) {
                const tb = el('button', 'lf-btn sm farm-act', t(lang, 'moveTownTo'));
                tb.type = 'button';
                tb.disabled = moveBusy;
                tb.addEventListener('click', () => runMove('', '', tw.id));
                row.append(tb);
              }
              mvCard.append(row);
            }
            mvCard.append(el('p', 'lf-note-line', t(lang, 'townMoveNote')));
          } else if (d.hub && d.hub.enabled) {
            /*
             * Hub 开着、但这次没拿到城市列表（超时/空响应）：**保持空**，并说明原因。
             *
             * 2026-12-11：原来这里直接落到 `workshopCities` 兜底，于是 Hub 一超时，
             * 列表里就冒出创意工坊的样例城「成都」，而正在住的「北京」因为不在那个列表里
             * 反而消失了 —— 看起来像「点了迁居，北京就不见了」。
             */
            mvCard.append(el('p', 'lf-note-line', '城市列表这会儿取不到（Hub 没响应），稍后会自动重试；这期间不显示工坊风物城，免得和主城混淆。'));
          } else if (Array.isArray(d.workshopCities) && d.workshopCities.length > 1) {
            mvCard.append(el('h3', null, '可迁居主城（默认主城与创意工坊风物城）'));
            for (const wc of d.workshopCities) {
              const row = el('div', 'lf-move');
              row.append(el('span', 'nm', wc.name));
              row.append(el('span', 'cost', wc.isWorkshop ? `工坊城市 · ${(wc.streets || []).slice(0, 3).join('、')}` : '默认常驻主城'));
              const isCur = wc.id === d.town?.id || wc.name === d.town?.name;
              if (isCur) row.append(el('span', 'lf-chip good', t(lang, 'livingHere')));
              else {
                const tb = el('button', 'lf-btn sm farm-act', t(lang, 'moveTownTo'));
                tb.type = 'button';
                tb.disabled = moveBusy;
                tb.addEventListener('click', () => runMove('', '', wc.id));
                row.append(tb);
              }
              mvCard.append(row);
            }
            mvCard.append(el('p', 'lf-note-line', '迁居工坊风物城免押金；若日后停用或移除对应风物包，会自动平滑迁回默认主城「兰州」。'));
          }
          const cityHighlightBar = el('div', 'lf-festival-preview');
          cityHighlightBar.setAttribute('data-city-highlights', '1');
          cityHighlightBar.textContent = '五座官方城邦亮点：兰州（面食早市）· 北京（胡同文博）· 杭州（江南茶韵与科技）· 成都（盖碗茶与竹编）· 广州（早茶花市与广彩骑楼）';
          mvCard.append(cityHighlightBar);
          moveSec.append(mvCard);

          // --- 子区 4：农牧场（UI V2.2 迁入家园） ---
          renderFarmSection(farmSec, d, modal, runOp, fUi, () => render(lastSnap));
          renderPanelFooter(wrap, d, lang);
        };

        pulseHome = bindLiveTicker(ctx, headerSlot, () => lastSnap, (fresh) => {
          if (isHomeHidden()) return false;
          if (isFullPanelSnap(fresh) && isCompleteHomeSnap(fresh)) {
            if (lastSnap && !isFreshSnapshot(fresh, lastSnap)) return false;
            render(fresh);
            return true;
          }
          return refreshHomeSnapshot({ passive: true });
        });
        const onHomeVis = () => {
          if (!alive || !mountGuard.isActive()) return;
          if (isHomeHidden()) homeTabEpoch += 1;
        };
        if (typeof document !== 'undefined' && typeof document.addEventListener === 'function') {
          document.addEventListener('visibilitychange', onHomeVis);
        }
        mountGuard.onCleanup(() => {
          alive = false;
          homeTabEpoch += 1;
          if (typeof document !== 'undefined' && typeof document.removeEventListener === 'function') {
            document.removeEventListener('visibilitychange', onHomeVis);
          }
          pulseHome.dispose?.();
          modal.destroy();
        });

        const bootSeq = nextSnapSeq();
        await ctx.invoke('snapshot').then((s) => {
          if (!alive || !mountGuard.isActive() || bootSeq < appliedSnapSeq) return;
          appliedSnapSeq = bootSeq;
          render(s);
          if (!isCompleteHomeSnap(s)) refreshHomeSnapshot();
        }).catch((e) => {
          if (!alive || !mountGuard.isActive() || bootSeq < appliedSnapSeq || bootSeq < appliedMsgSeq) return;
          msg.textContent = (e && e.message) ? e.message : t(lang, 'empty');
        });
        return mountGuard.dispose;
      },
    },

    /* ==================================================================
     * 3. 生计（career）—— 职业与周期 | 七大工坊 | 鱼市街摆摊 | 农牧场(②可手点)
     * ================================================================== */
    career: {
      async mount(ctx) {
        const navInit = consumePanelNavIntent('career', ctx);
        if ((navInit.subTab === 'farm' || (ctx && ctx.initialSubTab === 'farm')) && panels.home && typeof panels.home.mount === 'function') {
          return panels.home.mount({ ...ctx, initialSubTab: 'farm' });
        }
        const lang = ctx.language === 'en' ? 'en' : 'zh';
        const wrap = el('div', 'lf');
        const msg = el('p', 'lf-muted', t(lang, 'loading'));
        wrap.append(msg);
        ctx.root.innerHTML = '';
        ctx.root.append(wrap);
        ensureStyle(ctx.root);
        const mountGuard = createMountGuard(ctx);
        const modal = createViewerModal(wrap);

        let subTab = (navInit.subTab && PANEL_VALID_CAREER_SUBS.has(navInit.subTab)) ? navInit.subTab : 'jobs';
        let craftFilter = 'all';
        let statusFilter = 'all';
        let onlyCityBoost = false;
        let onlyCycle = false;
        let jobSort = 'pay';
        // 只回报可见的本地报价行。后台快照、隐藏面板和折叠工单都不算玩家查看。
        const visibleRows = new WeakMap();
        const observePrices = () => typeof IntersectionObserver === 'undefined' ? null : new IntersectionObserver((entries, observer) => {
          if (!alive || !mountGuard.isActive() || document.hidden || !lastSnap) return;
          const ids = [];
          for (const entry of entries) {
            const row = visibleRows.get(entry.target);
            if (!entry.isIntersecting || !entry.target.isConnected || !row || row.key !== lastSnap.workKey) continue;
            ids.push(row.id);
            observer.unobserve(entry.target);
          }
          if (ids.length) void ctx.invoke('visiblePay',[lastSnap.workKey,ids]).catch(()=>{});
        });
        const workPrices = observePrices(), shiftPrices = observePrices();
        const watchPrice = (el,id,observer=workPrices) => {
          if (!observer || !lastSnap?.hub?.enabled || !id) return;
          visibleRows.set(el,{id,key:lastSnap.workKey});
          observer.observe(el);
        };
        const academyOpened = new Set();
        const careerAcademySlot = el('div', null);
        const renderAcademy = d => {
          shiftPrices?.disconnect();
          const focused = document.activeElement?.getAttribute?.('data-shift-group');
          const academy = d.careerAcademySnapshot?.enabled
            ? { groups: d.careerAcademySnapshot.groups, opened: academyOpened, onToggle: pulseCareer,
                watch:(el,id)=>watchPrice(el,id,shiftPrices) } : null;
          renderModSlots(careerAcademySlot, d.uiV2?.modSlotCards, 'career_academy_extra', modal, { academy });
          if (focused != null) careerAcademySlot.querySelector?.(`[data-shift-group="${focused}"]`)?.focus?.({ preventScroll: true });
        };
        const expandedJobIds = new Set();
        let studioTab = (navInit.studioTab && PANEL_VALID_STUDIO_TABS.has(navInit.studioTab)) ? navInit.studioTab : 'cooking';
        let recipeTab = 'all';
        let onlyUnlockedRecipes = false;
        const festivalReader = createFestivalReader(ctx, mountGuard);
        if (festivalReader.resumeKitchen && !navInit.consumed && !navInit.fromExplicit) subTab = 'workbenches';
        let landOnKitchen = navInit.studioTab === 'cooking';
        let onlyUnlockedWbs = false;
        let careerBuffsOpen = false;
        let cuisineFilter = 'all';
        let stallTrackFilter = 'all';
        let lastSnap = null;
        let alive = true;
        const stallDraft = { item: '', title: '', price: '', stock: '', selectVal: '', workOutputId: '', suggestion: null };
        let opMsg = '';
        let opErr = false;
        const shopBrowse = {
          cityFilter: 'all',
          typeFilter: 'all',
          qualityFilter: 'all',
          kindFilter: 'all',
          viewMode: '',
          expandedShops: new Set(),
          renameOpen: false,
          renameInput: '',
          changeTypeOpen: false,
          changeTypeTarget: '',
        };
        const stallBrowse = {
          viewMode: 'mine',
          invCat: 'all',
          onlySellable: false,
          qualityFilter: 'all',
          onlyLocal: false,
          onlySpecialty: false,
        };
        let confirmUnrentFarm = false;
        let confirmUnrentRanch = false;
        let confirmDlcUnlease = '';
        let confirmHarvestId = '';
        /** 摊位铺租二次确认：误点首击只展开确认文案，绝不直接扣钱（单 8 v3）。 */
        let confirmBoothTier = '';
        const shopDraft = {
          kind: '',
          choiceKey: '',
          price: '',
          stock: '',
          gigMode: 'self',
          genre: '',
          theme: '',
          minMusic: '15',
          feeWhale: '10',
          revSharePct: '30',
          ticketPrice: '20',
          seatCount: '6',
        };
        const foldOpen = {
          blocked: false, certs: false, certsAll: false, craftMatrix: false, gear: false, specialties: false, rules: false, guide: false, seeds: false, animals: false,
          stallRules: false, stallPost: true, stallInv: true, stallMine: true, stallDeals: false,
          shopGuide: false, shopOwner: true, shopShelf: true, shopAdd: true, shopGigs: true,
        };

        const headerSlot = el('div', null);
        const hoverTip = createItemHoverTip(wrap);
        const careerSub = el('p', 'lf-sub', '读取中…');
        const careerBuffRow = el('div', 'lf-hero-chips');
        careerBuffRow.hidden = true;
        const subBar = el('div', 'lf-sub-bar');
        const subCapSlot = el('div', null);
        const helpBtnSlot = el('div', null);
        subBar.append(subCapSlot, helpBtnSlot);
        const jobsSec = el('div', 'lf-subpanel');
        const studioSec = el('div', 'lf-subpanel');
        const stallSec = el('div', 'lf-subpanel');
        const adSec = el('div', 'lf-subpanel');
        const shopSec = el('div', 'lf-subpanel');
        const farmSec = el('div', 'lf-subpanel');
        farmSec.hidden = true;
        wrap.append(headerSlot, careerSub, subBar, jobsSec, studioSec, stallSec, adSec, shopSec, farmSec);

        const navigateFromCareer = (targetPanel, targetSubTab, targetStudioTab) => {
          if (targetPanel === 'career') {
            const norm = normalizeNavSubAndStudio('career', targetSubTab, targetStudioTab);
            if (norm.subTab === 'farm') {
              navigateCrossPanel(ctx, 'home', 'farm');
              return;
            }
            clearPendingNavIntent();
            if (norm.subTab && PANEL_VALID_CAREER_SUBS.has(norm.subTab)) subTab = norm.subTab;
            if (norm.studioTab && PANEL_VALID_STUDIO_TABS.has(norm.studioTab)) studioTab = norm.studioTab;
            landOnKitchen = norm.studioTab === 'cooking';
            if (lastSnap) render(lastSnap);
            return;
          }
          navigateCrossPanel(ctx, targetPanel, targetSubTab, targetStudioTab);
        };

        // 请求在途的同类操作禁用触发按钮并丢弃重复点击，防连点导致双扣/双开。
        const inflightOps = new Set();
        const runOp = (method, payload, triggerBtn) => {
          if (inflightOps.has(method)) return false;
          inflightOps.add(method);
          const btn = triggerBtn && typeof triggerBtn === 'object' ? triggerBtn : null;
          const prevDisabled = btn ? Boolean(btn.disabled) : false;
          if (btn) {
            btn.disabled = true;
            if (typeof btn.setAttribute === 'function') btn.setAttribute('data-busy', '1');
          }
          const releaseOp = () => {
            inflightOps.delete(method);
            if (btn) {
              btn.disabled = prevDisabled;
              if (typeof btn.removeAttribute === 'function') btn.removeAttribute('data-busy');
              else if (typeof btn.setAttribute === 'function') btn.setAttribute('data-busy', '');
            }
          };
          opMsg = '';
          opErr = false;
          ctx.invoke(method, payload !== undefined ? [payload] : undefined).then((res) => {
            releaseOp();
            if (!alive) return;
            if (res?.ok !== true) {
              opErr = true;
              opMsg = writeError(res, '操作未成功。');
            } else if (res.message) {
              opErr = false;
              opMsg = res.message;
              if (method === 'postStall') {
                stallDraft.item = '';
                stallDraft.title = '';
                stallDraft.price = '';
                stallDraft.stock = '';
                stallDraft.suggestion = null;
                stallDraft.selectVal = '';
                stallDraft.workOutputId = '';
              }
            }
            if (res && (res.farm || res.career || res.uiV2)) render(res);
            else if (opErr) render(lastSnap);
          }).catch((e) => {
            releaseOp();
            if (!alive) return;
            opErr = true;
            opMsg = unconfirmed;
            if (lastSnap) render(lastSnap);
          });
          return true;
        };

        let pulseCareer = () => {};
        const render = (d) => {
          if (!alive || !mountGuard.isActive() || !d) return;
          if (d.errorCode === 'COURSE_SAVE_PENDING') return refreshFailed(d);
          // 核销前发出的列表可能在新面板之后才送达。
          if (d?.myShop?.shelfRevision < lastSnap?.myShop?.shelfRevision) return;
          const preserved = capturePanelState(wrap);
          festivalReader.capture();
          workPrices?.disconnect();
          lastSnap = d;
          msg.hidden = true; msg.textContent = '';
          hoverTip.hide();
          headerSlot.innerHTML = '';
          renderStickyHeader(headerSlot, d, lang, undefined, { modal, onNavigate: navigateFromCareer, fetchGuide: () => ctx.invoke('guide', [{ action: 'full' }]) });
          pulseCareer();

          subCapSlot.innerHTML = '';
          const myShopCapObj = d.myShop || (d.dlcEstate && d.dlcEstate.myShop) || null;
          const myShopCapTag = (myShopCapObj && myShopCapObj.shopId)
            ? (myShopCapObj.status === 'open' ? '·营业' : '·歇业')
            : '';
          const abForBadge = (d.adBoard && typeof d.adBoard === 'object') ? d.adBoard : null;
          const adCountBadge = abForBadge && Array.isArray(abForBadge.ads) ? abForBadge.ads.length : 0;
          subCapSlot.append(createSubCapsules([
            { id: 'jobs', label: '💼 职业档案' },
            { id: 'workbenches', label: '🛠️ 菜谱工坊' },
            { id: 'stalls', label: '🧺 鱼市街' },
            { id: 'ad_plaza', label: `📢 招贴广场${adCountBadge > 0 ? ` ${adCountBadge}` : ''}`, badgeCount: adCountBadge },
            { id: 'shop', label: `🏪 鱼的小店${myShopCapTag}` },
          ], subTab, (next) => {
            if (next !== subTab) { careerTabEpoch += 1; pulseCareer.reset?.(); }
            subTab = next;
            render(lastSnap);
          }));
          const careerHelpMap = { jobs: 'career_jobs', workbenches: 'career_workbenches', stalls: 'career_stalls', ad_plaza: 'career_ad_plaza', shop: 'career_shop' };
          helpBtnSlot.innerHTML = '';
          helpBtnSlot.append(createSectionHelpBtn(careerHelpMap[subTab] || 'career_jobs', modal));

          jobsSec.hidden = subTab !== 'jobs';
          studioSec.hidden = subTab !== 'workbenches';
          stallSec.hidden = subTab !== 'stalls';
          adSec.hidden = subTab !== 'ad_plaza';
          shopSec.hidden = subTab !== 'shop';
          farmSec.hidden = true;

          const c = d.career || {};
          const jbNow = c.currentJob || d.job || {};
          const allCerts = Array.isArray(c.certs) ? c.certs : [];
          const ownedCerts = allCerts.length
            ? allCerts.filter((ct) => ct && ct.owned)
            : ((jbNow.certs || []).map((name) => ({ name, owned: true })));
          const totalCerts = allCerts.length || 18;
          careerSub.textContent = `职业、工坊、鱼市街、招贴与小店一览。`;
          const cBuffTexts = c.payPending ? [] : fmtTownBuffs(d.town && d.town.buffs);
          const jList = c.jobs || (d.jobsSummary && [...(d.jobsSummary.available || []), ...(d.jobsSummary.blocked || [])]) || [];

          // --- 子区 1：职业档案（L01 双栏统一主卡：左当前营生，右持证进度 X/18） ---
          jobsSec.innerHTML = '';
          const heroJobCard = el('div', 'lf-career-hero');
          heroJobCard.setAttribute('data-hero-job-card', '1');
          const heroLeft = el('div', 'lf-career-hero-left');
          heroLeft.append(el('div', 'lf-career-hero-eyebrow', '当前营生'));
          const titleRow = el('div', 'lf-career-hero-title');
          titleRow.append(el('strong', null, jbNow.what || '暂无固定营生'));
          if (jbNow.what) {
            titleRow.append(el('span', 'lf-career-hero-pay', c.payPending ? '新班待核价' : `参考日薪 ¥${jbNow.daily || 0}/天`));
          }
          heroLeft.append(titleRow);
          const statRow = el('div', 'lf-career-hero-stats');
          statRow.append(
            el('span', null, `工龄 ${jbNow.days || 0} 天`),
            el('span', null, `见识 ${c.knowledge ?? d.knowledge ?? 0}`),
            el('span', null, `岗位库 ${jList.length || 135} 项`),
          );
          heroLeft.append(statRow);
          if (cBuffTexts.length) {
            const cbWrap = el('div', 'lf-chips');
            const cbBtn = el('button', 'lf-buff-toggle', `📍 ${(d.town && d.town.name) || '本城'}加成 (${cBuffTexts.length}) ${careerBuffsOpen ? '▴' : '▾'}`);
            cbBtn.type = 'button';
            cbBtn.setAttribute('data-focus-key', 'career-town-buffs');
            cbBtn.addEventListener('click', () => { careerBuffsOpen = !careerBuffsOpen; render(lastSnap); });
            cbWrap.append(cbBtn);
            if (careerBuffsOpen) for (const bt of cBuffTexts) cbWrap.append(el('span', 'lf-chip info', bt));
            heroLeft.append(cbWrap);
          }
          if (d.job?.payrollWarning) heroLeft.append(el('p', 'lf-note-line', d.job.payrollWarning));
          const pdw = d.pendingDirectWhale;
          if (pdw?.count > 0) {
            const net = Number.isSafeInteger(pdw.totalCents) ? `${pdw.totalCents / 100} 鲸` : '暂不可用';
            const held = Number.isSafeInteger(pdw.heldOwnCents) ? formatCash(pdw.heldOwnCents / 100) : '暂不可用';
            const pdwLine = el('p', 'lf-note-line', `待总服直发 ${net} · 已暂扣本金 ${held}（不计入可用余额）`);
            pdwLine.setAttribute('data-pending-direct-whale', '1');
            heroLeft.append(pdwLine);
          }
          if (d.job?.payPreview) heroLeft.append(el('p', 'lf-sec lf-wage', `当班预览 · ${d.job.payPreview}`));
          const lastWork = d.ledgerView?.recent?.find(row => row.source === 'life_work' && row.kind === 'income' && row.id?.startsWith('work-done-'));
          if (lastWork) heroLeft.append(el('p', 'lf-sec lf-wage', `最近出工 · ${lastWork.note}`));

          const heroRight = el('div', 'lf-career-hero-right');
          const certHead = el('div', 'lf-career-cert-head');
          certHead.append(
            el('span', 'lf-career-hero-eyebrow', t(lang, 'careerQualTitle')),
            el('span', 'lf-career-cert-num', t(lang, 'careerCertProgressFmt', { own: ownedCerts.length, total: totalCerts })),
          );
          const certTrack = el('div', 'lf-career-cert-track');
          const certFill = el('div', 'lf-career-cert-fill');
          certFill.style.width = `${Math.max(0, Math.min(100, Math.round((ownedCerts.length / Math.max(1, totalCerts)) * 100)))}%`;
          certTrack.append(certFill);
          heroRight.append(certHead, certTrack);
          const heroCertChips = el('div', 'lf-chips');
          if (!ownedCerts.length) {
            heroCertChips.append(el('span', 'lf-chip', t(lang, 'careerNoCert')));
          } else {
            for (const ct of ownedCerts.slice(0, 4)) heroCertChips.append(el('span', 'lf-chip good', `✓ ${ct.name}`));
          }
          for (const expId of (Array.isArray(d.certExpiredPendingRenew) ? d.certExpiredPendingRenew : Object.keys(d.certExpiredPendingRenew || {}))) {
            heroCertChips.append(el('span', 'lf-chip warn', `待续期：${expId}`));
          }
          for (const eq of (d.equipPendingMaintain || [])) {
            const eqName = (d.equipCatalog || []).find((e) => e.id === eq)?.name || eq;
            heroCertChips.append(el('span', 'lf-chip bad', eq === 'vehicle_car' ? '运营车辆·需保养' : `挂账待保养：${eqName}`));
          }
          const usageHero = d.equipUsage || {};
          for (const [eqId, r] of Object.entries(d.equipMaintainRules || {})) {
            const key = (r && r.equipId) || eqId;
            const cnt = Number(usageHero[key] || 0);
            const every = (r && (r.every || r.maxUses || r.triggerShifts)) || 5;
            if (cnt >= every - 1) {
              heroCertChips.append(el('span', 'lf-chip warn', `${(r && (r.name || r.label)) || key}·需保养`));
            }
          }
          if (d.ownedSpecialties && d.ownedSpecialties.length) {
            heroCertChips.append(el('span', 'lf-chip city', `随身特产 ${d.ownedSpecialties.length} 件`));
          }
          heroRight.append(heroCertChips);
          if (ownedCerts.length > 4) {
            const restFold = el('details', 'lf-fold');
            restFold.setAttribute('data-fold-key', 'certsAll');
            const restSum = el('summary', null, t(lang, 'careerCertExpandFmt', { n: ownedCerts.length - 4 }));
            const restHint = el('span', 'hint');
            restSum.append(restHint);
            const restChips = el('div', 'lf-chips');
            for (const ct of ownedCerts.slice(4)) restChips.append(el('span', 'lf-chip good', `✓ ${ct.name}`));
            restFold.append(restSum, restChips);
            bindFoldState(restFold, foldOpen, 'certsAll', restHint, '展开', '收起');
            heroRight.append(restFold);
          } else {
            heroRight.append(el('div', 'lf-muted', t(lang, 'careerAllCertHint', { total: totalCerts })));
          }
          heroJobCard.append(heroLeft, heroRight);
          jobsSec.append(heroJobCard);

          // --- 周期奖励自然日计时卡（首屏 600px 内置顶，完全以服务端下发视图为准） ---
          const fmtCycleDeadline = (dayKey, todayKey) => {
            if (!dayKey || !/^\d{4}-\d{2}-\d{2}$/.test(dayKey)) return '';
            const [y, m, day] = dayKey.split('-').map(Number);
            const todayYear = (todayKey && /^\d{4}-\d{2}-\d{2}$/.test(todayKey)) ? Number(todayKey.slice(0, 4)) : y;
            return y !== todayYear ? `${y} 年 ${m} 月 ${day} 日` : `${m} 月 ${day} 日`;
          };
          const cycleTodayKey = typeof d.cycleTodayKey === 'string' ? d.cycleTodayKey : '';
          // 兼容提示：主路径完全消费后端下发的 jobCycleViews / jobCycleAwardedToday，老后端缺省时安全回落空态，严禁浏览器用 Date.now() 裸判过期。
          const cycleViews = Array.isArray(d.jobCycleViews) ? d.jobCycleViews : [];
          const cycleAwardedToday = Array.isArray(d.jobCycleAwardedToday) ? d.jobCycleAwardedToday : [];
          const hasCycleCert = typeof d.hasCycleCert === 'boolean'
            ? d.hasCycleCert
            : ownedCerts.some((ct) => ct && ct.name && ct.name !== '健康证');

          const cycleCard = el('div', 'lf-cycle-card');
          cycleCard.setAttribute('data-cycle-timer-card', '1');
          const cycleHead = el('div', 'lf-cycle-head');
          cycleHead.append(
            el('div', 'lf-cycle-head-title', '周期奖励计时'),
            el('div', 'lf-cycle-head-sub', '按自然日计算（含今天）'),
          );
          cycleCard.append(cycleHead);

          const buildCycleSubCard = (item) => {
            const isLast = Boolean(item.isLastDay || Number(item.daysLeft) <= 1);
            const box = el('div', isLast ? 'lf-cycle-item last-day' : 'lf-cycle-item');
            box.setAttribute('data-cycle-item', '1');
            if (isLast) box.setAttribute('data-cycle-last-day', '1');

            const row1 = el('div', 'lf-cycle-row1');
            const left = el('div', 'lf-cycle-title-wrap');
            left.append(el('span', 'lf-cycle-name', item.groupLabel || '执业周期'));
            if (Number(item.bonusAmount) > 0) {
              left.append(el('span', 'lf-chip own', `奖 ¥${Math.round(Number(item.bonusAmount))}`));
            }
            const deadlineText = fmtCycleDeadline(item.expiresDay, cycleTodayKey);
            const badgeText = isLast
              ? '今天截止 · 23:59 前有效'
              : `还剩 ${Math.max(1, Math.round(Number(item.daysLeft) || 1))} 天（含今天）${deadlineText ? `· 截至 ${deadlineText}` : ''}`;
            const badge = el('span', isLast ? 'lf-chip warn lf-cycle-badge' : 'lf-chip good lf-cycle-badge', badgeText);
            row1.append(left, badge);

            const done = Math.max(0, Math.round(Number(item.shiftsDone) || 0));
            const req = Math.max(1, Math.round(Number(item.requiredShifts) || 3));
            const rem = Math.max(0, Number.isFinite(Number(item.remainingShifts)) ? Math.round(Number(item.remainingShifts)) : (req - done));
            const pct = Math.max(0, Math.min(100, Math.round((done / req) * 100)));
            const row2 = el('div', 'lf-cycle-row2');
            const kEl = el('span', 'lf-cycle-k', `已做 ${done}/${req} 班`);
            const track = el('div', 'lf-cycle-track');
            const fill = el('div', 'lf-cycle-fill');
            fill.style.width = `${pct}%`;
            track.append(fill);
            const nEl = el('span', 'lf-cycle-n', rem > 0 ? `还差 ${rem} 班` : '即将达标');
            row2.append(kEl, track, nEl);

            let tipLine = '';
            if (isLast) {
              if (!item.workedToday && rem <= 1) {
                tipLine = Number(item.bonusAmount) > 0
                  ? `今天完成最后一班即可领取 ¥${Math.round(Number(item.bonusAmount))} 奖金`
                  : '今天完成最后一班即可领取本轮周期奖金';
              } else {
                tipLine = '今天为本轮最后一天，过期后下次出工将自动新开一轮';
              }
            } else if (item.canStillComplete === false) {
              tipLine = '本轮可出工天数不足，到期后下次出工将自动新开一轮';
            } else if (!item.workedToday) {
              tipLine = '今日尚未出工，窗口内出工满班即可领奖';
            } else {
              tipLine = rem > 0
                ? `今日已出工，明天起再做 ${rem} 班即可领奖`
                : '今日已出工，下班满额即可领奖';
            }
            const row3 = el('div', 'lf-cycle-row3', tipLine);
            box.append(row1, row2, row3);
            return box;
          };

          for (const aw of cycleAwardedToday) {
            const awLine = el(
              'div',
              'lf-cycle-award',
              `✓ 今日已达标「${aw.groupLabel || '执业周期'}」，周期奖金 ¥${Math.round(Number(aw.bonus) || 0)} 已入自有资金 · 明天出工将开启新一轮`,
            );
            awLine.setAttribute('data-cycle-award-banner', '1');
            cycleCard.append(awLine);
          }

          if (cycleViews.length > 0) {
            const topViews = cycleViews.slice(0, 2);
            const restViews = cycleViews.slice(2);
            const grid = el('div', 'lf-cycle-grid');
            if (topViews.length === 1) grid.setAttribute('data-single', '1');
            for (const item of topViews) grid.append(buildCycleSubCard(item));
            cycleCard.append(grid);
            if (restViews.length > 0) {
              const moreFold = el('details', 'lf-fold lf-cycle-more');
              moreFold.setAttribute('data-cycle-more-fold', '1');
              moreFold.append(el('summary', null, `其余 ${restViews.length} 个进行中周期 ▾`));
              const moreGrid = el('div', 'lf-cycle-grid');
              if (restViews.length === 1) moreGrid.setAttribute('data-single', '1');
              for (const item of restViews) moreGrid.append(buildCycleSubCard(item));
              moreFold.append(moreGrid);
              cycleCard.append(moreFold);
            }
          } else if (cycleAwardedToday.length === 0) {
            const emptyLine = el(
              'div',
              'lf-cycle-empty',
              hasCycleCert
                ? '当前暂无进行中的周期奖励 · 完成带「周期奖」标记的持证岗位即可按自然日开启计时'
                : '考取执业证书并完成对应岗位后，可按自然日累计周期奖励 · 下方可筛选「带周期奖」查看',
            );
            emptyLine.setAttribute('data-cycle-empty', '1');
            cycleCard.append(emptyLine);
          }

          // --- 本月带薪假只读卡（与周期奖励计时卡并列，严格只读无手点请假按钮） ---
          const pl = d.paidLeaveView && typeof d.paidLeaveView === 'object' ? d.paidLeaveView : {};
          const plLimit = Number(pl.limit) > 0 ? Math.round(Number(pl.limit)) : 8;
          const plUsed = Math.max(0, Math.min(plLimit, Math.round(Number(pl.used) || 0)));
          const plRem = Math.max(0, plLimit - plUsed);
          const plPct = Math.max(0, Math.min(100, Math.round((plUsed / plLimit) * 100)));
          const plDays = Array.isArray(pl.daysThisMonth) ? pl.daysThisMonth.slice(0, plLimit) : [];
          const plTodayKey = typeof pl.todayKey === 'string' ? pl.todayKey : '';
          const fmtLeaveMd = (dk) => (/^\d{4}-\d{2}-\d{2}$/.test(String(dk || '')) ? String(dk).slice(5) : '');

          const leaveCard = el('div', 'lf-leave-card');
          leaveCard.setAttribute('data-paid-leave-card', '1');
          const leaveHead = el('div', 'lf-leave-head');
          leaveHead.append(el('div', 'lf-leave-title', '本月带薪假'));
          if (pl.isLeaveToday) {
            const todayTag = el('span', 'lf-chip good', '今日带薪休假中');
            todayTag.setAttribute('data-paid-leave-today', '1');
            leaveHead.append(todayTag);
          } else if (pl.isWeekend && plRem > 0) {
            leaveHead.append(el('span', 'lf-chip info', '周末可调休'));
          } else {
            leaveHead.append(el('div', 'lf-cycle-head-sub', '每月 ' + plLimit + ' 天 · 自由调休'));
          }
          leaveCard.append(leaveHead);

          const leaveRow = el('div', 'lf-leave-row');
          leaveRow.append(el('span', 'lf-leave-k', '本月带薪假 · 已休 ' + plUsed + '/' + plLimit + ' 天'));
          const leaveTrack = el('div', 'lf-leave-track');
          const leaveFill = el('div', 'lf-leave-fill');
          leaveFill.style.width = plPct + '%';
          leaveTrack.append(leaveFill);
          leaveRow.append(leaveTrack, el('span', 'lf-leave-n', '剩余 ' + plRem + ' 天'));
          leaveCard.append(leaveRow);

          let refText = '完成 1 班正式出工后激活 · 仅入自有资金';
          if (pl.baselineValid && Number(pl.referencePay) > 0) {
            const md = fmtLeaveMd(pl.baselineDayKey);
            refText = '当前参考假薪 ¥' + Math.round(Number(pl.referencePay)) + '/天 · 按最近完班「' + (pl.baselineJobName || '正式岗') + '」' + (md ? '(' + md + ')' : '') + ' 标准净日薪核算 · 仅入自有资金';
          } else if (pl.dlcAcademyEnabled && pl.academyEligible && Number(pl.academyBoostUsed || 0) < Number(pl.academyBoostCap || 0) && Number(pl.referencePay) > 0) {
            refText = '当前参考假薪 ¥' + Math.round(Number(pl.referencePay)) + '/天（学院保底）· 完成 1 班正式出工后按实核算 · 仅入自有资金';
          } else if (pl.baselineExpired) {
            refText = '最近完班记录已超过 30 天 · 完成 1 班正式出工后激活';
          }
          const refEl = el('div', 'lf-leave-note', refText);
          refEl.setAttribute('data-paid-leave-ref', '1');
          leaveCard.append(refEl);

          if (pl.dlcAcademyEnabled && Number(pl.academyBoostCap) > 0) {
            const boostEl = el(
              'div',
              'lf-leave-boost',
              '含学院休整增益 ' + Math.round(Number(pl.academyBoostUsed) || 0) + '/' + Math.round(Number(pl.academyBoostCap)) + ' 次（共享本月 ' + plLimit + ' 天池，不叠加）',
            );
            boostEl.setAttribute('data-paid-leave-academy-boost', '1');
            leaveCard.append(boostEl);
          }

          if (plDays.length > 0) {
            const chipsRow = el('div', 'lf-leave-chips');
            chipsRow.setAttribute('data-paid-leave-days', '1');
            chipsRow.append(el('span', 'lf-leave-chips-k', '本月已休'));
            for (const dk of plDays) {
              const md = fmtLeaveMd(dk);
              if (!md) continue;
              chipsRow.append(el('span', dk === plTodayKey ? 'lf-chip good' : 'lf-chip', md));
            }
            leaveCard.append(chipsRow);
          }

          const careerTopGrid = el('div', 'lf-career-top-grid');
          careerTopGrid.setAttribute('data-career-top-grid', '1');
          careerTopGrid.append(cycleCard, leaveCard);
          jobsSec.append(careerTopGrid);

          renderAcademy(d);
          if (!careerAcademySlot.hidden) jobsSec.append(careerAcademySlot);
          const warnCard = el('div', 'lf-card lf-career-list-card');
          const warnHd = el('div', 'lf-mkt-head');
          warnHd.append(el('h3', null, `岗位档案与筛选（共 ${jList.length || 101} 项）`));
          const needTownReload = Boolean(c.payPending || d.hub?.residenceNotice);
          const rfCareerBtn = el('button', 'lf-btn sm', '刷新');
          rfCareerBtn.type = 'button';
          rfCareerBtn.setAttribute('data-focus-key', 'career-refresh');
          if (needTownReload) {
            rfCareerBtn.setAttribute('data-reload-town', '1');
            rfCareerBtn.title = '重新同步城邦设定与职业档案';
          }
          rfCareerBtn.addEventListener('click', () => {
            if (rfCareerBtn.disabled) return;
            rfCareerBtn.disabled = true;
            const job = needTownReload
              ? ctx.invoke('reloadTown').then(() => ctx.invoke('snapshot', [{ forceRefresh: true }]))
              : ctx.invoke('snapshot');
            job.then(render).catch(refreshFailed).finally(() => { rfCareerBtn.disabled = false; });
          });
          warnHd.append(rfCareerBtn);
          warnCard.append(warnHd);

          const CYCLE_GROUP_CN = {
            cert_caregiver: '护工周期', cert_chef: '厨师周期', cert_guide: '导游周期',
            cert_tea: '茶艺咖啡周期', cert_garden: '园艺花艺周期', cert_electrician: '电工周期',
            cert_driver: '驾驶周期', cert_photo: '摄影周期', cert_social: '社工周期',
            cert_nurse: '护士周期', cert_teacher: '教师周期', cert_accountant: '会计周期',
            cert_doctor: '医师周期', cert_pilot_ppl: '私照飞行周期', cert_pilot_cpl: '商照飞行周期',
            cert_arts: '艺文执业周期',
          };
          const CRAFT_DEF_FALLBACK = [
            { key: 'cooking', label: '烹饪', fullLabel: '烹饪', skillDomain: 'cooking' },
            { key: 'photo', label: '影像', fullLabel: '影像', skillDomain: 'photo' },
            { key: 'writing', label: '文字', fullLabel: '文字', skillDomain: 'writing' },
            { key: 'craft', label: '手作', fullLabel: '手作', skillDomain: 'craft' },
            { key: 'music', label: '音乐', fullLabel: '音乐·声乐', skillDomain: 'arts' },
            { key: 'art', label: '美术', fullLabel: '美术·丹青', skillDomain: 'arts' },
            { key: 'labor', label: '体力', fullLabel: '体力', skillDomain: 'labor' },
            { key: 'social', label: '交际', fullLabel: '交际', skillDomain: 'social' },
            { key: 'admin', label: '办事', fullLabel: '办事', skillDomain: 'admin' },
            { key: 'driving', label: '驾驶', fullLabel: '驾驶', skillDomain: 'driving' },
          ];
          const TIER_SHORT_CN = { odd: '零工', skilled: '熟练', certified: '有证', professional: '专业' };
          const skillLevelName = (exp) => {
            const v = Number(exp || 0);
            if (v >= 85) return '大师';
            if (v >= 60) return '行家';
            if (v >= 35) return '熟手';
            if (v >= 12) return '入门';
            return '初学';
          };
          const inferCraftKey = (jb) => {
            if (jb.craftKey) return jb.craftKey;
            if (jb.domain !== 'arts') return jb.domain || 'labor';
            const idStr = String(jb.id || '');
            const nmStr = String(jb.name || jb.label || '');
            if (/^arts_(singer|piano|guitar|percussion)_/.test(idStr) || /音乐|歌手|弹唱|钢琴|吉他|乐队|弦乐|打击乐|调音|录音棚|主唱/.test(nmStr)) return 'music';
            return 'art';
          };
          const inferCraftLabel = (jb) => {
            if (jb.craftLabel) return jb.craftLabel;
            const k = inferCraftKey(jb);
            const found = CRAFT_DEF_FALLBACK.find((x) => x.key === k);
            return found ? found.fullLabel : (jb.domainLabel || '其他');
          };

          const curCityKey = normCityKey(d.currentCity || (d.town && d.town.name) || '兰州');
          const getJobName = (jb) => jb.name || jb.label || '未命名岗位';
          const getJobPay = (jb) => Number(jb.pay ?? jb.daily ?? 0);
          const payLabel = jb => jb.payPending ? '待核价' : `预计 ¥${getJobPay(jb)}/天`;
          const getJobEnergy = (jb) => Math.max(1, Number(jb.energyCost || 30));
          const getJobPayPerEnergy = (jb) => Number(jb.payPerEnergy || (Math.round((getJobPay(jb) / getJobEnergy(jb)) * 10) / 10));
          const isJobOpen = (jb) => (typeof jb.qualified === 'boolean' ? jb.qualified : jb.canDo !== false);
          const isJobNear = (jb) => {
            if (typeof jb.nearUnlock === 'boolean') return jb.nearUnlock;
            return Boolean(jb.usingSharedRental || jb.statusBucket === 'near');
          };
          const isJobCityBoosted = (jb) => Boolean(jb.isLocalCityJob || Number(jb.cityBoostPct || 0) > 0 || (Array.isArray(jb.cities) && jb.cities.some((ct) => normCityKey(ct) === curCityKey)));
          const getJobMissing = (jb) => (Array.isArray(jb.missing) && jb.missing.length ? jb.missing : (Array.isArray(jb.blockReasons) && jb.blockReasons.length ? jb.blockReasons : ['条件未达']));
          const getJobTierLabel = (jb) => TIER_SHORT_CN[jb.tier] || (jb.tierLabel === '熟练工' ? '熟练' : (jb.tierLabel || '零工'));

          // --- 10 项真实手艺熟练度矩阵（合二为一：熟练度展示 + 岗位筛选） ---
          const matrixRows = Array.isArray(c.craftMatrix) && c.craftMatrix.length
            ? c.craftMatrix
            : CRAFT_DEF_FALLBACK.map((meta) => {
                const sk = (c.skills || []).find((s) => s.domain === meta.skillDomain);
                const matched = jList.filter((jb) => inferCraftKey(jb) === meta.key);
                return {
                  key: meta.key,
                  label: meta.label,
                  fullLabel: meta.fullLabel,
                  skillDomain: meta.skillDomain,
                  exp: sk ? Number(sk.exp || 0) : 0,
                  trained: sk ? Number(sk.trained || 0) : 0,
                  payBonusPct: sk ? Number(sk.payBonusPct || 0) : 0,
                  jobCount: matched.length,
                  qualifiedCount: matched.filter(isJobOpen).length,
                  odds: sk ? sk.odds : null,
                };
              });

          const matrixFold = el('details', 'lf-fold lf-craft-fold');
          matrixFold.setAttribute('data-craft-matrix-sec', '1');
          matrixFold.setAttribute('data-fold-key', 'craftMatrix');
          const activeTileInit = craftFilter === 'all' ? null : matrixRows.find((x) => x.key === craftFilter);
          const matrixSum = el('summary', null, `${t(lang, 'craftFoldSummary')} · ${activeTileInit ? activeTileInit.fullLabel : '全部手艺'}`);
          const matrixHint = el('span', 'hint');
          matrixSum.append(matrixHint);
          const matrixSec = el('div', null);
          const mHead = el('div', 'lf-craft-head');
          const allCraftBtn = el('button', 'lf-seg-btn', `全部手艺 (${jList.length})`);
          allCraftBtn.type = 'button';
          allCraftBtn.setAttribute('data-craft-filter', 'all');
          if (craftFilter === 'all') allCraftBtn.setAttribute('data-on', '1');
          allCraftBtn.addEventListener('click', () => { craftFilter = 'all'; render(lastSnap); });
          mHead.append(el('div', 'lf-muted', '点击手艺筛选岗位，悬停看品质出率'), allCraftBtn);
          matrixSec.append(mHead);

          const skGrid = el('div', 'lf-skill-grid lf-craft-matrix');
          skGrid.setAttribute('data-craft-matrix', '1');
          for (const tile of matrixRows) {
            const btn = el('button', 'lf-craft-tile');
            btn.type = 'button';
            btn.setAttribute('data-craft-tile', tile.key);
            if (craftFilter === tile.key) btn.setAttribute('data-on', '1');
            const topRow = el('div', 'lf-craft-tile-top');
            topRow.append(
              el('span', 'lf-craft-tile-nm', tile.label),
              el('span', 'lf-craft-tile-cnt', `${tile.jobCount}岗`),
            );
            const expNum = Math.round(Number(tile.exp || 0) * 10) / 10;
            const subTxt = `${skillLevelName(expNum)} · ${expNum}${tile.payBonusPct > 0 ? ` · +${tile.payBonusPct}%` : ''}`;
            const bar = el('div', 'lf-craft-bar');
            const fill = el('i', null);
            fill.style.width = `${Math.max(0, Math.min(100, expNum))}%`;
            bar.append(fill);
            btn.append(topRow, el('div', 'lf-craft-tile-sub', subTxt), bar);
            const odds = tile.odds || {};
            btn.title = `${tile.fullLabel} · 可接 ${tile.qualifiedCount}/${tile.jobCount} 岗 · 品质出率：普通${odds.common ?? 76}% / 良品${odds.good ?? 18}% / 精品${odds.fine ?? 5}% / 臻品${odds.exquisite ?? 1}%`;
            btn.addEventListener('click', () => {
              craftFilter = craftFilter === tile.key ? 'all' : tile.key;
              render(lastSnap);
            });
            skGrid.append(btn);
          }
          matrixSec.append(skGrid);
          matrixFold.append(matrixSum, matrixSec);
          bindFoldState(matrixFold, foldOpen, 'craftMatrix', matrixHint, t(lang, 'craftFoldExpand'), t(lang, 'craftFoldCollapse'));
          warnCard.append(matrixFold);

          // --- 轻量次级筛选条（状态分段 + 本城加成 + 周期奖 + 排序） ---
          const filterBar = el('div', 'lf-career-filter-bar');
          filterBar.setAttribute('data-career-filter-bar', '1');
          const segGroup = el('div', 'lf-seg-group');
          for (const [sk, sl] of [['all', '全部'], ['qualified', '可接取'], ['near', '差一点'], ['goal', '高阶目标']]) {
            const sb = el('button', 'lf-seg-btn', sl);
            sb.type = 'button';
            sb.setAttribute('data-status-filter', sk);
            if (statusFilter === sk) sb.setAttribute('data-on', '1');
            sb.addEventListener('click', () => { statusFilter = sk; render(lastSnap); });
            segGroup.append(sb);
          }
          const rightBar = el('div', 'lf-filter-right');
          const cityBtn = el('button', 'lf-seg-btn', onlyCityBoost ? '✓ 仅看本城加成' : '仅看本城加成');
          cityBtn.type = 'button';
          cityBtn.setAttribute('data-city-boost-toggle', '1');
          if (onlyCityBoost) cityBtn.setAttribute('data-on', '1');
          cityBtn.addEventListener('click', () => { onlyCityBoost = !onlyCityBoost; render(lastSnap); });

          const cycBtn = el('button', 'lf-seg-btn', onlyCycle ? '✓ 带周期奖' : '带周期奖');
          cycBtn.type = 'button';
          cycBtn.setAttribute('data-cycle-toggle', '1');
          if (onlyCycle) cycBtn.setAttribute('data-on', '1');
          cycBtn.addEventListener('click', () => { onlyCycle = !onlyCycle; render(lastSnap); });

          const sortSel = el('select', 'lf-select');
          sortSel.setAttribute('aria-label', '岗位排序方式');
          sortSel.setAttribute('data-job-sort', '1');
          for (const [sv, sl] of [['pay', '日薪降序'], ['efficiency', '精效优先'], ['closest', '离解锁最近']]) {
            const opt = el('option', null, sl);
            opt.value = sv;
            if (jobSort === sv) opt.selected = true;
            sortSel.append(opt);
          }
          sortSel.addEventListener('change', () => { jobSort = sortSel.value || 'pay'; render(lastSnap); });

          rightBar.append(cityBtn, cycBtn, sortSel);
          filterBar.append(segGroup, rightBar);
          warnCard.append(filterBar);

          // --- 按组合条件过滤与排序 ---
          const filteredJobs = jList.filter((jb) => {
            if (craftFilter !== 'all' && inferCraftKey(jb) !== craftFilter) return false;
            const open = isJobOpen(jb);
            const near = isJobNear(jb);
            if (statusFilter === 'qualified' && !open) return false;
            if (statusFilter === 'near' && !near) return false;
            if (statusFilter === 'goal' && (open || near)) return false;
            if (onlyCityBoost && !isJobCityBoosted(jb)) return false;
            if (onlyCycle && !jb.cycleBonus) return false;
            return true;
          }).sort((a, b) => {
            if (jobSort === 'efficiency') {
              const diff = getJobPayPerEnergy(b) - getJobPayPerEnergy(a);
              if (Math.abs(diff) > 0.01) return diff;
              return getJobPay(b) - getJobPay(a);
            }
            if (jobSort === 'closest') {
              const da = Number.isFinite(Number(a.unlockDistance)) ? Number(a.unlockDistance) : (isJobOpen(a) ? 0 : 99);
              const db = Number.isFinite(Number(b.unlockDistance)) ? Number(b.unlockDistance) : (isJobOpen(b) ? 0 : 99);
              if (da !== db) return da - db;
              return getJobPay(b) - getJobPay(a);
            }
            return getJobPay(b) - getJobPay(a);
          });

          const listHead = el('div', 'lf-mkt-head');
          const activeTile = craftFilter === 'all' ? null : matrixRows.find((x) => x.key === craftFilter);
          listHead.append(el('div', 'lf-subh', `${activeTile ? `${activeTile.fullLabel} · ` : ''}匹配岗位（共 ${filteredJobs.length} 项 · 点击卡片展开详情）`));
          warnCard.append(listHead);

          if (filteredJobs.length === 0) {
            const rec = el('div', 'lf-empty-recovery');
            rec.setAttribute('data-career-empty-recovery', '1');
            rec.append(el('strong', null, '当前筛选组合下暂无匹配岗位'));
            const closestCand = [...jList]
              .filter((jb) => !isJobOpen(jb))
              .sort((a, b) => (Number(a.unlockDistance ?? 99) - Number(b.unlockDistance ?? 99)) || (getJobPay(b) - getJobPay(a)))[0];
            const hintTxt = closestCand
              ? `当前条件下未命中任何岗位；最近可冲刺目标为「${getJobName(closestCand)}」（${payLabel(closestCand)} · ${getJobMissing(closestCand).slice(0, 2).join('；')}）。`
              : '当前条件下未命中任何岗位，可放宽筛选条件继续浏览。';
            rec.append(el('div', 'lf-sec', hintTxt));
            const recOps = el('div', 'lf-chips');
            const toNearBtn = el('button', 'lf-btn sm primary', '改看「差一点」');
            toNearBtn.type = 'button';
            toNearBtn.setAttribute('data-empty-to-near', '1');
            toNearBtn.addEventListener('click', () => {
              const hasNearInCraft = craftFilter === 'all'
                ? jList.some((jb) => isJobNear(jb))
                : jList.some((jb) => inferCraftKey(jb) === craftFilter && isJobNear(jb));
              if (!hasNearInCraft) craftFilter = 'all';
              statusFilter = 'near';
              onlyCityBoost = false;
              onlyCycle = false;
              render(lastSnap);
            });
            const resetBtn = el('button', 'lf-btn sm', '重置筛选');
            resetBtn.type = 'button';
            resetBtn.setAttribute('data-empty-reset', '1');
            resetBtn.addEventListener('click', () => {
              craftFilter = 'all';
              statusFilter = 'all';
              onlyCityBoost = false;
              onlyCycle = false;
              jobSort = 'pay';
              render(lastSnap);
            });
            recOps.append(toNearBtn, resetBtn);
            rec.append(recOps);
            warnCard.append(rec);
          } else {
            const buildJobCard = (jb) => {
              const openOk = isJobOpen(jb);
              const jobKey = String(jb.id || getJobName(jb));
              const isExp = expandedJobIds.has(jobKey);
              const cLock = Array.isArray(jb.cities) && jb.cities.length ? jb.cities.join('/') : '';
              const localFeat = isJobCityBoosted(jb);
              const jc = el('div', `lf-job-card${openOk ? '' : ' blocked'}${localFeat ? ' city-featured' : ''}${isExp ? ' expanded' : ''}`);
              jc.setAttribute('data-job-card', jobKey);
              jc.setAttribute('role', 'button');
              jc.setAttribute('tabindex', '0');
              jc.setAttribute('aria-expanded', isExp ? 'true' : 'false');
              const toggleCard = () => {
                if (expandedJobIds.has(jobKey)) expandedJobIds.delete(jobKey);
                else expandedJobIds.add(jobKey);
                render(lastSnap);
              };
              jc.addEventListener('click', toggleCard);
              jc.addEventListener('keydown', (e) => {
                if (e && (e.key === 'Enter' || e.key === ' ')) {
                  if (typeof e.preventDefault === 'function') e.preventDefault();
                  toggleCard();
                }
              });

              // 行 1：岗位名 + 档位中文标 + 本城加成轻标 + 右对齐日薪
              const r1 = el('div', 'lf-job-row1');
              const tWrap = el('div', 'lf-job-title-wrap');
              tWrap.append(
                el('span', 'lf-job-title', getJobName(jb)),
                el('span', 'lf-chip', getJobTierLabel(jb)),
              );
              if (Number(jb.cityBoostPct || 0) > 0) {
                tWrap.append(el('span', 'lf-chip city', `本城 +${jb.cityBoostPct}%`));
              } else if (cLock) {
                tWrap.append(el('span', 'lf-chip city', jb.isLocalCityJob ? `本城特色·${cLock}` : `异城特色·${cLock}`));
              }
              const amount = el('span', 'lf-job-pay', payLabel(jb));
              if (openOk) watchPrice(amount,'work:'+jb.id);
              r1.append(tWrap, amount);
              jc.append(r1);

              // 行 2：手艺归属 + 耗精与精效 + 直发鲸/共享日租/自有加成/周期奖轻标
              const r2 = el('div', 'lf-job-row2');
              r2.append(el('span', null, `${inferCraftLabel(jb)} · 耗精 ${getJobEnergy(jb)}${jb.payPending ? '' : ' · 精效 '+getJobPayPerEnergy(jb)}`));
              if (jb.directWhale && jb.directWhale.badge) {
                const wChip = el('span', jb.directWhale.eligible ? 'lf-chip whale' : 'lf-chip', jb.directWhale.badge);
                wChip.setAttribute('data-direct-whale', jb.directWhale.eligible ? (jb.directWhale.capped100 ? 'capped' : 'uncapped') : 'local');
                wChip.title = jb.directWhale.label || jb.directWhale.badge;
                r2.append(wChip);
              }
              if (jb.usingSharedRental && jb.sharedRental) {
                r2.append(el('span', 'lf-chip info', '共享日租可用'));
              } else if (jb.hasOwnedGearBonus) {
                r2.append(el('span', 'lf-chip good', '自有器材 +8%'));
              }
              if (jb.cycleBonus) {
                r2.append(el('span', 'lf-chip good', `${jb.cycleBonus.shifts}班/+¥${jb.cycleBonus.bonus}`));
              }
              jc.append(r2);
              if (jb.payPreview) jc.append(el('div', 'lf-sec lf-wage', jb.payPreview));

              // 行 3：可接态或 1–2 项最紧迫缺口摘要
              const r3 = el('div', `lf-job-row3 ${openOk ? 'ok' : 'gap'}`);
              const statusTxt = jb.payPending ? getJobMissing(jb).slice(0,2).join('、') : openOk
                ? (jb.usingSharedRental && jb.sharedRental
                    ? `共享日租可接（${jb.sharedRental.venueName} -¥${jb.sharedRental.fee}，净得约 ¥${jb.sharedRental.netPay}）`
                    : '可直接出工')
                : `还差：${getJobMissing(jb).slice(0, 2).join('；')}`;
              r3.append(el('span', null, statusTxt), el('span', 'lf-job-chev', isExp ? '收起 ▴' : '详情 ▾'));
              jc.append(r3);

              // 第 2 级展开详情抽屉（只读，绝无任何代操作按钮）
              if (isExp) {
                const det = el('div', 'lf-job-detail');
                det.setAttribute('data-job-detail', jobKey);
                const reqs = Array.isArray(jb.requirements) ? jb.requirements : [];
                if (reqs.length) {
                  const reqList = el('div', 'lf-job-req-list');
                  for (const rq of reqs) {
                    const rr = el('div', 'lf-job-req-row');
                    rr.append(
                      el('span', null, `${rq.label}：当前 ${rq.current} / 要求 ${rq.required}`),
                      el('span', rq.met ? 'ok' : 'miss', rq.met ? '已达标' : '未满足'),
                    );
                    reqList.append(rr);
                  }
                  det.append(reqList);
                } else {
                  det.append(el('div', null, '门槛对照：无前置门槛，满足体力与所在地点即可出工。'));
                }
                if (jb.sharedRental) {
                  const sr = jb.sharedRental;
                  const cmp = el('div', 'lf-job-compare');
                  cmp.textContent = `器材方案对比（${sr.equipName}，买断 ¥${sr.equipPrice}）：`
                    + `共享日租走「${sr.venueName}」零押金抵扣 -¥${sr.fee}，当班净得约 ¥${sr.netPay}；`
                    + `买断自有后免日租并享 +8% 收益（+¥${sr.ownedGearBonusAmount}），当班日薪升至 ¥${sr.ownedPayCompare}。`;
                  det.append(cmp);
                }
                const extraParts = [];
                if (jb.directWhale && jb.directWhale.label) extraParts.push(`直发鲸：${jb.directWhale.label}`);
                if (jb.minutes) extraParts.push(`单班工时 ${jb.minutes} 分钟`);
                if (Number(jb.materialCost || 0) > 0) extraParts.push(`垫付成本 ¥${jb.materialCost}`);
                if (jb.place) extraParts.push(`地点口径：${jb.place}`);
                if (jb.cycleBonus) extraParts.push(`周期绩效：${jb.cycleBonus.windowDays} 天内满 ${jb.cycleBonus.shifts} 班另奖 ¥${jb.cycleBonus.bonus}`);
                if (jb.outputName) extraParts.push(`完工副产：${jb.outputName}`);
                if (extraParts.length) det.append(el('div', null, extraParts.join(' · ')));
                jc.append(det);
              }
              return jc;
            };

            const INITIAL_VISIBLE_JOBS = 24;
            const jobGrid = el('div', 'lf-grid2');
            jobGrid.setAttribute('data-career-job-grid', '1');
            for (const jb of filteredJobs.slice(0, INITIAL_VISIBLE_JOBS)) {
              jobGrid.append(buildJobCard(jb));
            }
            warnCard.append(jobGrid);

            if (filteredJobs.length > INITIAL_VISIBLE_JOBS) {
              const restJobs = filteredJobs.slice(INITIAL_VISIBLE_JOBS);
              const moreFold = el('details', 'lf-fold');
              moreFold.style.marginTop = '9px';
              const moreSum = el('summary', null, `其余匹配岗位（共 ${restJobs.length} 项）`);
              const moreHint = el('span', 'hint');
              moreSum.append(moreHint);
              const moreGrid = el('div', 'lf-grid2');
              moreGrid.style.marginTop = '8px';
              for (const jb of restJobs) moreGrid.append(buildJobCard(jb));
              moreFold.append(moreSum, moreGrid);
              bindFoldState(moreFold, foldOpen, 'blocked', moreHint, '点击展开岗位表', '点击收起岗位表');
              warnCard.append(moreFold);
            }
          }

          if (c.gear && c.gear.length) {
            const gearList = c.gear;
            const maintSet = new Set(d.equipPendingMaintain || []);
            const ownedGear = gearList.filter((eq) => eq.owned || maintSet.has(eq.id));
            const gearSec = el('div', 'lf-subsec');
            const gHd = el('div', 'lf-mkt-head');
            gHd.append(el('div', 'lf-subh', `工具与专业装备（已购 ${ownedGear.length}/${gearList.length} 件）`));
            const gBtn = el('button', 'lf-btn sm', foldOpen.gear ? '收起装备清单 ▴' : `展开全部装备 (${gearList.length}) ▾`);
            gBtn.type = 'button';
            gBtn.addEventListener('click', () => { foldOpen.gear = !foldOpen.gear; render(lastSnap); });
            gHd.append(gBtn);
            gearSec.append(gHd);

            const makeGearCard = (eq) => {
              const pend = Boolean(eq.pendingMaintain || maintSet.has(eq.id));
              const card = el('div', `lf-gear-card${pend ? ' maint' : (eq.owned ? ' owned' : '')}`);
              const topG = el('div', 'lf-gear-top');
              topG.append(el('span', 'lf-gear-nm', eq.name));
              const badgeTxt = pend
                ? `需保养${eq.maintainCost ? ` ¥${eq.maintainCost}` : ''}`
                : (eq.owned ? '✓ 已购' : `¥${eq.price}`);
              topG.append(el('span', pend ? 'lf-chip bad' : (eq.owned ? 'lf-chip good' : 'lf-chip own'), badgeTxt));
              card.append(topG);
              if (eq.note) card.append(el('span', 'lf-muted', eq.note));
              if (eq.owned && eq.maintainEvery) {
                card.append(el('span', 'lf-sec', `保养进度：${eq.used || 0}/${eq.maintainEvery} 次${eq.maintainLabel ? ` · ${eq.maintainLabel}` : ''}`));
              }
              return card;
            };

            if (!foldOpen.gear) {
              if (!ownedGear.length) {
                gearSec.append(el('p', 'lf-muted', '暂未购置专业装备；艺术三系未买断时可零押金走共享场地日租过渡，展开全部装备可看明细。'));
              } else {
                const gGrid = el('div', 'lf-gear-grid');
                for (const eq of ownedGear) gGrid.append(makeGearCard(eq));
                gearSec.append(gGrid);
              }
            } else {
              const musicIds = new Set(['vocal_rig', 'piano_stage', 'guitar_amp', 'percussion_strings']);
              const artIds = new Set(['drawing_tablet', 'easel_oil', 'calligraphy_desk']);
              const dailyIds = new Set(['oven', 'sewing', 'coffee_kit', 'garden_kit', 'camera', 'computer']);
              const groups = [
                { title: '🔧 生活与通用工具', items: [] },
                { title: '🚲 轻载具与代步', items: [] },
                { title: '🎵 音乐器材', items: [] },
                { title: '🎨 美术画材', items: [] },
                { title: '🧰 其他装备', items: [] },
              ];
              for (const eq of gearList) {
                if (eq.kind === 'vehicle') groups[1].items.push(eq);
                else if (musicIds.has(eq.id)) groups[2].items.push(eq);
                else if (artIds.has(eq.id)) groups[3].items.push(eq);
                else if (dailyIds.has(eq.id)) groups[0].items.push(eq);
                else groups[4].items.push(eq);
              }
              const gWrap = el('div', 'lf-gear-groups');
              for (const grp of groups) {
                if (!grp.items.length) continue;
                const gBox = el('div', 'lf-gear-group');
                const ownCnt = grp.items.filter((x) => x.owned).length;
                const gh = el('div', 'lf-gear-ghead');
                gh.append(el('span', null, grp.title), el('span', 'lf-muted', `已购 ${ownCnt}/${grp.items.length}`));
                const gGrid = el('div', 'lf-gear-grid');
                for (const eq of grp.items) gGrid.append(makeGearCard(eq));
                gBox.append(gh, gGrid);
                gWrap.append(gBox);
              }
              gearSec.append(gWrap);
            }
            warnCard.append(gearSec);
          }

          if (allCerts.length) {
            const certSec = el('div', 'lf-subsec');
            const certHd = el('div', 'lf-mkt-head');
            certHd.append(el('div', 'lf-subh', `考证进度与实时通过率（${ownedCerts.length}/${totalCerts} · 随主修学识×2 + 独立见识动态计算）`));
            const certBtn = el('button', 'lf-btn sm', foldOpen.certs ? `收起 ${totalCerts} 证详情 ▴` : `展开 ${totalCerts} 证详情 ▾`);
            certBtn.type = 'button';
            certBtn.addEventListener('click', () => { foldOpen.certs = !foldOpen.certs; render(lastSnap); });
            certHd.append(certBtn);
            certSec.append(certHd);
            if (foldOpen.certs) {
              const cGrid = el('div', 'lf-cert-grid');
              for (const ct of allCerts) {
                const box = el('div', 'lf-cert' + (ct.owned ? ' ok' : ''));
                const topC = el('div', 'lf-mkt-head');
                topC.append(el('strong', null, `${ct.owned ? '✓ ' : ''}${ct.name}`), el('span', ct.owned ? 'lf-chip good' : 'lf-chip', ct.owned ? (typeof ct.daysLeft === 'number' ? `复审剩${ct.daysLeft}天` : '已持') : `过率 ${ct.chancePct || 0}%`));
                box.append(topC);
                if (ct.scholarship && !ct.owned) {
                  box.append(el('span', 'lf-chip good', `学识充沛触发艺文奖学金五折（¥${ct.price} / 原 ¥${ct.basePrice || 380}）`));
                }
                const domLbl = ct.domainLabel || '通识';
                const domVal = ct.domainKnowledge ?? 0;
                const prepVal = ct.prepScore ?? (d.knowledge ?? 0);
                const feeTxt = ct.scholarship && !ct.owned ? `报名 ¥${ct.price}（原 ¥${ct.basePrice || 380}）` : `报名 ¥${ct.price}`;
                box.append(el('span', 'lf-muted', `${feeTxt}${ct.minutes ? ` · 考${ct.minutes}分` : ''} · 主修 ${domLbl}(${domVal}) · 备考 ${prepVal}/${ct.need}${ct.unlockJobs && ct.unlockJobs.length ? ` · 解锁 ${ct.unlockJobs.slice(0, 2).join('、')}` : ''}`));
                box.title = `备考分 = ${domLbl}学识(${domVal})×2 + 独立见识(${d.knowledge ?? 0}) = ${prepVal}，达标线 ${ct.need}`;
                cGrid.append(box);
              }
              certSec.append(cGrid);
            }
            warnCard.append(certSec);
          }
          jobsSec.append(warnCard);

          const allSpecs = Array.isArray(d.citySpecialties) ? d.citySpecialties : [];
          const ownedSpecMap = new Map((Array.isArray(d.ownedSpecialties) ? d.ownedSpecialties : []).map((x) => [x.id, x]));
          const localSpecs = allSpecs.filter((sp) => normCityKey(sp.city) === curCityKey);
          const cityJobsAll = jList.filter((jb) => Array.isArray(jb.cities) && jb.cities.length > 0);
          const localCityJobs = cityJobsAll.filter((jb) => jb.cities.some((ct) => normCityKey(ct) === curCityKey));

          const cityFeatCard = el('div', 'lf-card lf-city-featured-box');
          const cfHead = el('div', 'lf-mkt-head');
          cfHead.append(headingWithHelp('h3', `🏙️ ${curCityKey} · 本城特色职业与城市限定特产`, 'career_city_featured', modal));
          if (allSpecs.length) {
            const spToggleBtn = el('button', 'lf-btn sm', foldOpen.specialties ? '收起跨城特产总录 ▴' : `展开跨城特产总录 (${allSpecs.length}) ▾`);
            spToggleBtn.type = 'button';
            spToggleBtn.addEventListener('click', () => { foldOpen.specialties = !foldOpen.specialties; render(lastSnap); });
            cfHead.append(spToggleBtn);
          }
          cityFeatCard.append(cfHead);
          cityFeatCard.append(el('p', 'lf-sec', `到特定城市才会开放的城市限定营生（共 ${cityJobsAll.length} 项）与城市特色特产/非遗坯料（共 ${allSpecs.length} 项），下面优先高亮当前所在「${curCityKey}」：`));

          if (localCityJobs.length) {
            cityFeatCard.append(el('div', 'lf-subh', `📌 ${curCityKey}特色职业 (${localCityJobs.length})`));
            const cjChips = el('div', 'lf-chips');
            for (const jb of localCityJobs) {
              const openOk = isJobOpen(jb);
              const ch = el('span', openOk ? 'lf-chip city' : 'lf-chip warn', `🏙️ ${getJobName(jb)} · ${payLabel(jb)}${openOk ? '（可接）' : ''}`);
              if (openOk) watchPrice(ch,'work:'+jb.id);
              ch.title = (jb.missing && jb.missing.length) ? `还差：${jb.missing.join('；')}` : '当前符合条件，可直接出工';
              cjChips.append(ch);
            }
            cityFeatCard.append(cjChips);
          }
          if (localSpecs.length) {
            cityFeatCard.append(el('div', 'lf-subh', `🎁 ${curCityKey}特色特产与风物 (${localSpecs.length})`));
            const spGrid = el('div', 'lf-grid2');
            for (const sp of localSpecs) {
              const sc = el('div', 'lf-studio-card city-featured');
              const sTop = el('div', 'lf-mkt-head');
              const held = ownedSpecMap.get(sp.id);
              sTop.append(
                el('strong', null, sp.name),
                el('span', held ? 'lf-chip good' : 'lf-chip city', held ? `✓ 已持有 ×${held.charges || 1}` : `${sp.city === '通用' ? '通用风物' : `${sp.city}特产`} · ¥${sp.price}`),
              );
              sc.append(sTop);
              if (sp.note) sc.append(el('div', 'lf-sec', sp.note));
              spGrid.append(sc);
            }
            cityFeatCard.append(spGrid);
          }
          if (foldOpen.specialties && allSpecs.length) {
            cityFeatCard.append(el('div', 'lf-subh', `全部城市特产总录 (${allSpecs.length})`));
            const allSpGrid = el('div', 'lf-grid2');
            for (const sp of allSpecs) {
              const sc = el('div', 'lf-studio-card' + (sp.city !== '通用' ? ' city-featured' : ''));
              const sTop = el('div', 'lf-mkt-head');
              const held = ownedSpecMap.get(sp.id);
              sTop.append(
                el('strong', null, sp.name),
                el('span', sp.city === '通用' ? 'lf-chip' : 'lf-chip city', `${sp.city} · ¥${sp.price}${held ? ` · 已持×${held.charges || 1}` : ''}`),
              );
              sc.append(sTop);
              if (sp.note) sc.append(el('div', 'lf-sec', sp.note));
              allSpGrid.append(sc);
            }
            cityFeatCard.append(allSpGrid);
          }
          jobsSec.append(cityFeatCard);
          jobsSec.append(el('p', 'lf-readonly-foot', '本页仅供查阅，出工、考证、租用共享场地与购置装备均由桌宠在对话中自主决定。'));

          // --- 子区 2：七大工坊 56 产出（只读） ---
          const quote = d.marketQuote;
          const whaleMarket = quote?.currency === 'whale';
          const marketUnit = whaleMarket ? '鲸' : '元';
          const qBpsRate = (bps, fallback) => Number.isSafeInteger(bps) && bps >= 0 ? bps / 10000
            : Number.isFinite(fallback) && fallback >= 0 ? fallback : null;
          const percent = rate => rate == null ? '未提供' : `${Number((rate * 100).toFixed(2))}%`;
          const quoteExchange = qBpsRate(quote?.exchangeRateBps, quote?.exchangeRate);
          const quoteTax = qBpsRate(quote?.marketTaxBps, quote?.marketTaxRate);
          const sellerTax = whaleMarket
            ? `默认交易税率 ${percent(quoteTax)} · 结汇费率 ${percent(qBpsRate(quote.sellFeeBps, quote.sellFeeRate))}。${foodTaxTerms}`
            : sellerTaxHelp;
          // 与 whaleListPrice 同源：分母只扣交易税，结汇费由卖方承担，不转嫁买方。
          const ask = value => !whaleMarket ? value
            : quoteExchange > 0 && quoteTax != null && quoteTax < 1 ? Math.ceil(value * quoteExchange / (1 - quoteTax) - 1e-9) : null;
          const showAsk = value => ask(value) == null ? '未提供' : whaleMarket ? `${ask(value)}鲸` : formatCash(value);
          const validListing = (price, stock) => Number.isInteger(price) && price >= 1 && price <= 999
            && Number.isInteger(stock) && stock >= 1 && stock <= 99;
          const listingError = '请填写单价（1 至 999 的整数）和数量（1 至 99 的整数）。';
          studioSec.innerHTML = '';
          const studioCard = el('div', 'lf-card');
          studioCard.append(headingWithHelp('h3', '七大职业工坊与特色工作台（56 项产出 · 心情与增益四选一）', 'career_studios', modal));
          if (isPanelInTrip(d)) {
            const homeLabel = (d.town && d.town.name) || '主城';
            studioCard.append(el('p', 'lf-note', `当前不在${homeLabel}，暂不可使用居家实体工坊；已带在行囊的便携成品可随时自用。`));
          }
          const STUDIO_TABS = [
            ['cooking', '🍳 厨房·菜谱与茶饮'],
            ['music_studio', '🎵 声乐·录编台'],
            ['art_atelier', '🎨 丹青·画案'],
            ['photo', '📷 影像·暗房台'],
            ['craft', '🧵 织造·手作台'],
            ['writing', '✒️ 书案·装帧台'],
            ['labor', '🌾 农牧·自制台'],
            ['driving', '🚗 驾驶·调度台'],
          ];
          const sTabBar = el('div', 'lf-tabs');
          for (const [sid, slab] of STUDIO_TABS) {
            const tb = el('button', 'lf-btn sm lf-tab', slab);
            tb.type = 'button';
            tb.setAttribute('data-studio-tab', sid);
            if (studioTab === sid) tb.setAttribute('data-on', '1');
            tb.addEventListener('click', () => {
              studioTab = sid;
              landOnKitchen = sid === 'cooking';
              subTab = 'workbenches';
              render(lastSnap);
            });
            sTabBar.append(tb);
          }
          studioCard.append(sTabBar);

          const activeBuffs = c.activeItemBuffs || d.activeItemBuffs || [];
          const wbBuffs = activeBuffs.filter((b) => b.slot !== 'main_meal');
          const hasMealBuff = activeBuffs.some((b) => b.slot === 'main_meal');
          const effPass = c.effectivePassives || d.effectivePassives;
          if (activeBuffs.length || effPass) {
            const bLine = activeBuffs.length
              ? `生效中增益（${wbBuffs.length}/4 槽${hasMealBuff ? ' + 正餐 1/1' : ''}）：${activeBuffs.map((b) => `「${b.itemName}」余${b.remainingHours}h·${b.summary}`).join('；')}`
              : '生效中制品增益（0/4 槽）：做成成品或打工副产后，可在聊天里自用激活 24–144 小时状态加成。';
            const cCap = effPass
              ? ` ｜ 合并总上限：衰减-${Math.round((effPass.decayRelief || 0) * 100)}%/30% · 负荷-${Math.round((effPass.loadRelief || 0) * 100)}%/30% · 学识+${Math.round((effPass.knowledgeEfficiency || 0) * 100)}%/25% · 品质+${Math.round((effPass.craftQualityBonus || 0) * 100)}%/22%`
              : '';
            const mealLabelsC = { decay_resist: '暖胃缓耗', work_load: '筋骨减负', study_gain: '神清勤学', craft_quality: '巧手提质', mood_buffer: '舒心润绪' };
            const ambC = d.activeMealBuff;
            const mealAllocC = ambC && ambC.allocations
              ? ` ｜ 膳食配点：${Object.entries(ambC.allocations).filter(([, v]) => Number(v) > 0).map(([k, v]) => `${mealLabelsC[k] || k}${v}`).join('/') || '未分配'}（余${ambC.remainingHours}h）`
              : '';
            studioCard.append(el('div', 'lf-buff-bar lf-num', `${bLine}${cCap}${mealAllocC}`));
          }

          const renderIngRow = (ingredients, emptyMsg) => {
            const list = Array.isArray(ingredients) ? ingredients : [];
            if (!list.length) return emptyMsg ? el('div', 'lf-muted', emptyMsg) : null;
            const wrap = el('div', 'lf-ing-wrap');
            const ingRow = el('div', 'lf-chips');
            for (const ing of list) {
              const chip = el('span', 'lf-ing ' + (ing.ok ? 'ok' : 'miss'), `${ing.label} ${ing.have}/${ing.need}`);
              /* 悬停也能看到来源 —— 但主路径是下面那行字，不是靠人发现 title。 */
              if (!ing.ok && ing.hint) chip.title = ing.hint;
              ingRow.append(chip);
            }
            wrap.append(ingRow);
            /*
             * 缺料来源（2026-12-05，Mr.Q：「加上吧」）。
             *
             * 只列**缺的、且查得到出处的**；全不缺就不出这一行 —— 不加常驻噪音。
             * 来源由后端 `materialHint()` 按动物副产/种子表算好，面板不自己编。
             */
            const hints = list.filter((i) => !i.ok && i.hint);
            if (hints.length) {
              wrap.append(el('div', 'lf-ing-src lf-muted', hints.map((i) => `${i.label}：${i.hint}`).join(' ｜ ')));
            }
            const stockNotes = [];
            for (const i of list) {
              const hasMulti = Array.isArray(i.candidateStocks) && i.anyOf && i.anyOf.length > 1;
              const cands = hasMulti
                ? `候选 ${i.candidateStocks.map((x) => {
                  const qList = Array.isArray(x.qualityStocks) && x.qualityStocks.length
                    ? `(${x.qualityStocks.map((q) => `${q.qualityLabel}×${q.qty}`).join('/')})`
                    : '';
                  return `${x.name}×${x.qty}${qList}`;
                }).join('、')}`
                : '';
              const quals = !hasMulti && Array.isArray(i.qualityStocks) && i.qualityStocks.length
                ? `分品质 ${i.qualityStocks.map((x) => `${x.qualityLabel}×${x.qty}`).join('/')}`
                : '';
              const defPick = Array.isArray(i.defaultPick) && i.defaultPick.length
                ? `默认用 ${i.defaultPick.map((p) => `${p.name}[${p.qualityLabel}]×${p.qty}`).join('+')}`
                : '';
              const bits = [cands, quals, defPick].filter(Boolean).join('；');
              if (bits) stockNotes.push(`${i.label}：${bits}`);
            }
            if (stockNotes.length) wrap.append(el('div', 'lf-ing-src lf-muted', stockNotes.join(' ｜ ')));
            return wrap;
          };

          const wbMap = {
            cooking: 'tea', music_studio: 'music_studio', art_atelier: 'art_atelier',
            photo: 'photo', craft: 'weave', writing: 'book', labor: 'agro',
          };
          if (studioTab === 'driving') {
            const drList = jList.filter((jb) => jb.domain === 'driving');
            const g = el('div', 'lf-grid2');
            for (const jb of drList) {
              const card = el('div', 'lf-studio-card');
              const name = el('strong', null, `${getJobName(jb)} · ${payLabel(jb)}`);
              if (isJobOpen(jb)) watchPrice(name,'work:'+jb.id);
              card.append(name);
              card.append(el('span', 'lf-sec', isJobOpen(jb) ? '可出车' : getJobMissing(jb).join('；')));
              g.append(card);
            }
            studioCard.append(g);
          } else {
            if (studioTab === 'cooking') {
              const cookSec = el('div', 'lf-subsec');
              const allRecipes = Array.isArray(c.recipes) ? c.recipes : [];
              const readyRecipes = allRecipes.filter((r) => r.canCook);
              cookSec.append(headingWithHelp('div', `🍳 厨师下厨菜谱（共 ${allRecipes.length} 道 · 材料齐可做 ${readyRecipes.length} 道）`, 'career_kitchen_recipes', modal, 'lf-subh'));
              if (c.festivalAtlas?.groups?.length) cookSec.append(renderFestivalAtlas(c.festivalAtlas, festivalReader, renderIngRow));

              const cookGateChips = el('div', 'lf-chips');
              cookGateChips.style.marginBottom = '8px';
              for (const cname of ['厨师证', '健康证', '茶艺咖啡证']) {
                const ct = allCerts.find((x) => x.name === cname);
                if (ct) cookGateChips.append(el('span', 'lf-chip ' + (ct.owned ? 'good' : ''), `${ct.owned ? '✓ ' : ''}${ct.name} (${ct.owned ? '已持证' : `过考率 ${ct.chancePct || 0}%`})`));
              }
              const gearListCook = Array.isArray(c.gear) ? c.gear : [];
              for (const gid of ['oven', 'coffee_kit']) {
                const eq = gearListCook.find((x) => x.id === gid);
                if (eq) cookGateChips.append(el('span', 'lf-chip ' + (eq.owned ? 'good' : ''), `${eq.owned ? '✓ ' : ''}${eq.name}${eq.owned ? '' : ` (¥${eq.price})`}`));
              }
              if (cookGateChips.children.length) cookSec.append(cookGateChips);

              const panSum = Array.isArray(c.pantrySummary) ? c.pantrySummary : [];
              const panChips = el('div', 'lf-chips');
              panChips.style.marginBottom = '8px';
              if (!panSum.length) {
                panChips.append(el('span', 'lf-chip warn', '储物篮目前空着'), el('span', 'lf-sec', '可去农牧场种菜养殖，或到早市买菜。'));
              } else {
                for (const p of panSum) panChips.append(el('span', 'lf-chip good', `${p.name}${p.qualityLabel ? `[${p.qualityLabel}]` : ''} ×${p.qty}`));
              }
              cookSec.append(panChips);

              const dishes = Array.isArray(c.cookedDishes) ? c.cookedDishes : [];
              if (dishes.length) {
                const dishRow = el('div', 'lf-chips');
                dishRow.style.marginBottom = '8px';
                for (const ds of dishes) {
                  const qCls = ds.quality === 'exquisite' ? 'exquisite' : (ds.quality === 'fine' ? 'fine' : (ds.quality === 'good' ? 'good' : ''));
                  const qTxt = ds.qualityLabel ? `【${ds.qualityLabel}】` : '';
                  const dChip = el('span', 'lf-q-badge ' + qCls, `${qTxt}${ds.name} ×${ds.qty}`);
                  hoverTip.attach(dChip, buildCookedDishTipSpec(ds, false, showAsk));
                  dishRow.append(dChip);
                }
                cookSec.append(dishRow);
              }

              const dlcEstCook = d.dlcEstate || {};
              if (dlcEstCook.enabled && Array.isArray(dlcEstCook.cuisineCatalog) && dlcEstCook.cuisineCatalog.length) {
                const cuiRow = el('div', 'lf-chips');
                cuiRow.style.marginBottom = '8px';
                const cuiMap = new Map(dlcEstCook.cuisineCatalog.map((x) => [x.id, x.name]));
                const cuiProg = dlcEstCook.cuisines || {};
                cuiRow.append(el('span', 'lf-chip good', `主修：${cuiMap.get(cuiProg.primary) || '未选'}`));
                cuiRow.append(el('span', 'lf-chip info', `辅修：${cuiMap.get(cuiProg.secondary) || '未选'}`));
                const cSel = document.createElement('select');
                cSel.className = 'lf-select';
                const allOpt = document.createElement('option');
                allOpt.value = 'all'; allOpt.textContent = '全部菜谱（含 11 菜系）';
                cSel.append(allOpt);
                for (const cu of dlcEstCook.cuisineCatalog) {
                  const co = document.createElement('option');
                  co.value = cu.id;
                  co.textContent = `${cu.name}${cuiProg.primary === cu.id ? ' [主修]' : (cuiProg.secondary === cu.id ? ' [辅修]' : '')}`;
                  cSel.append(co);
                }
                cSel.value = cuisineFilter;
                cSel.addEventListener('change', () => { cuisineFilter = cSel.value || 'all'; render(lastSnap); });
                cuiRow.append(cSel);
                cookSec.append(cuiRow);
              }

              const upFest = Array.isArray(c.upcomingFestivalRecipes) ? c.upcomingFestivalRecipes : [];
              if (upFest.length) {
                const ufCard = el('div', 'lf-studio-card');
                ufCard.setAttribute('data-upcoming-fest-recipes', '1');
                ufCard.style.marginBottom = '10px';
                const ufHead = el('div', 'lf-mkt-head');
                ufHead.append(
                  el('strong', null, `🏮 未来 14 天 · 可提前备料（${c.upcomingFestivalRecipeCount || upFest.length} 道）`),
                  el('span', 'lf-chip warn', '🔒 过节开放烹饪'),
                );
                ufCard.append(ufHead);
                if (c.upcomingFestivalRecipeCount > upFest.length) {
                  ufCard.append(el('p', 'lf-muted', `先看最近 ${upFest.length} 道，全部菜谱可在上方图鉴按节查阅。`));
                }
                const ufGrid = el('div', 'lf-grid2');
                ufGrid.style.marginTop = '8px';
                for (const rc of upFest) {
                  const uc = el('div', 'lf-studio-card');
                  const ut = el('div', 'lf-mkt-head');
                  ut.append(
                    el('strong', null, `${rc.name}${rc.cityTag ? ` · ${rc.cityTag}` : ''}`),
                    el('span', 'lf-chip warn', '过节开放烹饪'),
                  );
                  uc.append(ut);
                  const fNames = Array.isArray(rc.festivalNames) && rc.festivalNames.length ? rc.festivalNames.join('/') : '节庆';
                  uc.append(el('div', 'lf-sec lf-num', `${fNames} · 开放窗口 ${rc.windowText || '节庆期间'} · 距节日本日 ${rc.daysLeft} 天`));
                  if (!rc.unlocked && rc.lockReason) uc.append(el('div', 'lf-lock-line', `门槛：${rc.lockReason}`));
                  const ingRow = renderIngRow(rc.ingredients);
                  if (ingRow) uc.append(ingRow);
                  ufGrid.append(uc);
                }
                ufCard.append(ufGrid);
                cookSec.append(ufCard);
              }

              const fTabs = el('div', 'lf-tabs');
              for (const [tid, tlab] of [
                ['all', `全部菜谱 (${allRecipes.length})`],
                ['ready', `材料齐可做 (${readyRecipes.length})`],
                ['simple', '零门槛简食'],
                ['chef', '厨师招牌菜'],
                ['feast', '宴席硬菜'],
              ]) {
                const tb = el('button', 'lf-btn sm lf-tab', tlab);
                tb.type = 'button';
                tb.setAttribute('data-recipe-tab', tid);
                if (recipeTab === tid) tb.setAttribute('data-on', '1');
                tb.addEventListener('click', () => { recipeTab = tid; render(lastSnap); });
                fTabs.append(tb);
              }
              const unlockToggle = el('button', 'lf-btn sm lf-tab', onlyUnlockedRecipes ? '仅看已解锁 ✓' : '仅看已解锁');
              unlockToggle.type = 'button';
              unlockToggle.setAttribute('data-only-unlocked', onlyUnlockedRecipes ? '1' : '0');
              if (onlyUnlockedRecipes) unlockToggle.setAttribute('data-on', '1');
              unlockToggle.addEventListener('click', () => { onlyUnlockedRecipes = !onlyUnlockedRecipes; render(lastSnap); });
              fTabs.append(unlockToggle);
              cookSec.append(fTabs);

              const rList = allRecipes.filter((r) => {
                if (onlyUnlockedRecipes && !r.unlocked) return false;
                if (cuisineFilter !== 'all' && r.cuisineId !== cuisineFilter) return false;
                if (recipeTab === 'ready') return r.canCook;
                if (recipeTab === 'simple') return r.tier === 'simple';
                if (recipeTab === 'chef') return r.tier === 'chef';
                if (recipeTab === 'feast') return r.tier === 'feast';
                return true;
              });
              if (!rList.length) {
                cookSec.append(el('p', 'lf-muted', '当前筛选下暂无菜谱。'));
              } else {
                const rGrid = el('div', 'lf-grid2');
                for (const rc of rList) {
                  const cityFeat = detectCityFeature(rc.name, rc.ingredients, rc.note);
                  const card = el('div', 'lf-studio-card' + (rc.canCook ? ' ready' : (!rc.unlocked ? ' locked' : (cityFeat ? ' city-featured' : ''))));
                  // 3 行精简：标题+解锁标 / 辅料费·耗时·建议价 / 白话效果与小标；门槛与原料收进点击展开
                  const top = el('div', 'lf-mkt-head');
                  top.append(
                    el('strong', null, `${rc.name}${rc.cityTag ? ` · ${rc.cityTag}` : ''}`),
                    el('span', 'lf-chip ' + (!rc.unlocked ? '' : (rc.canCook ? 'good' : 'warn')), !rc.unlocked ? '未解锁' : (rc.canCook ? '材料齐' : '缺原料')),
                  );
                  card.append(top);
                  card.append(el('div', 'lf-sec lf-num', `油盐费 ¥${rc.fuelCost ?? 0} · ${rc.minutes ?? 0}分 · 建议价 ${showAsk(rc.suggestedPrice ?? 0)}`));
                  const rRow3 = el('div', 'lf-chips');
                  if (rc.effectSummary) rRow3.append(el('span', 'lf-muted', rc.effectSummary));
                  else rRow3.append(el('span', 'lf-muted', `饱腹+${rc.foodGain ?? 0} · 娱乐+${rc.funGain ?? 0}${rc.energyGain ? ` · 精+${rc.energyGain}` : ''}`));
                  if (rc.tier === 'feast') rRow3.append(el('span', 'lf-chip own', '宴席硬菜'));
                  if (Array.isArray(rc.festivalIds) && rc.festivalIds.length) rRow3.append(el('span', 'lf-chip warn', '🏮 节庆'));
                  if (rc.cityTag) rRow3.append(el('span', 'lf-chip city', rc.cityTag));
                  if (rc.source && String(rc.source).startsWith('mod:')) rRow3.append(el('span', 'lf-chip warn', formatModSourceLabel(rc.source)));
                  card.append(rRow3);
                  if ((!rc.unlocked && rc.lockReason) || (Array.isArray(rc.ingredients) && rc.ingredients.length) || rc.note) {
                    const det = el('details', 'lf-fold');
                    det.append(el('summary', null, !rc.unlocked ? '查看门槛与详情 ▾' : '原料与详情 ▾'));
                    if (!rc.unlocked && rc.lockReason) det.append(el('div', 'lf-lock-line', `门槛：${rc.lockReason}`));
                    const ingRow = renderIngRow(rc.ingredients);
                    if (ingRow) det.append(ingRow);
                    if (rc.note) det.append(el('div', 'lf-muted', rc.note));
                    card.append(det);
                  }
                  rGrid.append(card);
                }
                cookSec.append(rGrid);
              }

              studioCard.append(cookSec);
            }

            const wbs = (c.workbench || []).filter((w) => w.station === wbMap[studioTab]);
            const wbSec = studioTab === 'cooking' ? el('div', 'lf-subsec') : null;
            if (wbSec) wbSec.append(el('div', 'lf-subh', `🫖 工坊台 · 茶饮焙香台（${wbs.length} 项）`));
            const wGrid = el('div', 'lf-grid2');
            for (const w of wbs) {
              const cityFeat = detectCityFeature(w.name, w.ingredients, w.note);
              const wc = el('div', 'lf-studio-card' + (cityFeat ? ' city-featured' : (w.canCraft ? ' ready' : (!w.unlocked ? ' locked' : ''))));
              // 3 行精简：标题+状态 / 辅料费·精力·建议价 / 效果与便携/展柜小标
              const top = el('div', 'lf-mkt-head');
              const wbBadgeTxt = !w.unlocked ? '未解锁' : (w.canCraft ? '材料齐' : '缺原料');
              const wbBadgeCls = !w.unlocked ? '' : (w.canCraft ? 'good' : 'warn');
              top.append(el('strong', null, w.name), el('span', 'lf-chip ' + wbBadgeCls, wbBadgeTxt));
              wc.append(top);
              const matCost = Number(w.materialCost ?? w.matCost ?? 0);
              wc.append(el('div', 'lf-sec lf-num', `辅料费 ¥${matCost} · 精-${w.energyCost ?? 0} · 建议价 ${showAsk(w.suggestedPrice ?? w.basePrice ?? 0)}`));
              const badges = el('div', 'lf-chips');
              if (w.effectSummary) badges.append(el('span', 'lf-muted', w.effectSummary));
              const isPortable = Boolean(w.portable ?? (w.effect && w.effect.portable));
              const isDisplayable = Boolean(w.displayableInCabinet ?? (w.effect && w.effect.displayableInCabinet));
              if (isPortable) badges.append(el('span', 'lf-chip info', '🎒 便携'));
              if (isDisplayable) badges.append(el('span', 'lf-chip own', '🖼️ 可入展柜'));
              if (cityFeat) badges.append(el('span', 'lf-chip city', cityFeat));
              if (w.source && String(w.source).startsWith('mod:')) badges.append(el('span', 'lf-chip warn', formatModSourceLabel(w.source)));
              wc.append(badges);
              if ((!w.unlocked && w.lockReason) || (Array.isArray(w.ingredients) && w.ingredients.length) || w.note) {
                const det = el('details', 'lf-fold');
                det.append(el('summary', null, !w.unlocked ? '查看门槛与详情 ▾' : '原料与详情 ▾'));
                if (!w.unlocked && w.lockReason) det.append(el('div', 'lf-lock-line', `门槛：${w.lockReason}`));
                const ingRow = renderIngRow(w.ingredients, '无需储物篮原料（仅耗辅料费与精力）');
                if (ingRow) det.append(ingRow);
                if (w.note) det.append(el('div', 'lf-muted', w.note));
                wc.append(det);
              }
              wGrid.append(wc);
            }
            if (wbSec) {
              wbSec.append(wGrid);
              studioCard.append(wbSec);
            } else {
              studioCard.append(wGrid);
            }
            const MUSIC_JOB_PREFIXES = ['arts_singer_', 'arts_piano_', 'arts_guitar_', 'arts_percussion_'];
            const ART_JOB_PREFIXES = ['arts_comic_', 'arts_oil_', 'arts_ink_', 'arts_digital_'];
            const isMusicJob = (jb) => {
              const id = String((jb && jb.id) || '');
              return id === 'cd_indie_sound_tech' || MUSIC_JOB_PREFIXES.some((px) => id.startsWith(px));
            };
            const isArtJob = (jb) => {
              const id = String((jb && jb.id) || '');
              return id === 'cd_game_art_director' || ART_JOB_PREFIXES.some((px) => id.startsWith(px));
            };
            const domJobs = studioTab === 'music_studio'
              ? jList.filter((jb) => jb.domain === 'arts' && isMusicJob(jb))
              : studioTab === 'art_atelier'
                ? jList.filter((jb) => jb.domain === 'arts' && isArtJob(jb))
                : jList.filter((jb) => jb.domain === studioTab);
            if (domJobs.length) {
              studioCard.append(el('h3', null, `对应职业接活 (${domJobs.length})`));
              const jChips = el('div', 'lf-chips');
              for (const jb of domJobs) {
                const tag = el('span', isJobOpen(jb) ? 'lf-chip good' : 'lf-chip', `${getJobName(jb)} ${payLabel(jb)}`);
                if (isJobOpen(jb)) watchPrice(tag,'work:'+jb.id);
                jChips.append(tag);
              }
              studioCard.append(jChips);
            }
          }
          studioCard.append(el('p', 'lf-note-line', '工坊产出四选一取舍：自用触发临时增益（同槽覆盖、最多挂 4 槽）、旅途随身带便携款、摆摊出售，或将自制臻品放入客厅展柜。对话示例：「去拍照接单」「写一篇随笔」「缝亚麻茶垫」「做份安神茶包」「去烤个红薯」。'));
          studioSec.append(studioCard);

          // --- 子区 3：鱼市街摆摊（7 赛道 + 72h 收购 + 单机 20% 净利直卖） ---
          stallSec.innerHTML = '';
          const stallCard = el('div', 'lf-card');
          const isMarketConnected = d.townConnected !== undefined ? Boolean(d.townConnected) : Boolean(d.hub && d.hub.enabled);
          const allOtherStalls = Array.isArray(d.otherStalls) ? d.otherStalls : [];
          const stallViewBar = el('div', 'v310-view-bar');
          const stallViewSeg = el('div', 'v310-view-seg');
          for (const vm of [
            { key: 'mine', label: '🧺 我的摊位与库存' },
            { key: 'street', label: `🛒 逛街坊摊位 (${allOtherStalls.length})` },
          ]) {
            const vb = el('button', stallBrowse.viewMode === vm.key ? 'lf-btn sm primary' : 'lf-btn sm', vm.label);
            vb.type = 'button';
            vb.setAttribute('data-stall-view', vm.key);
            vb.addEventListener('click', () => { stallBrowse.viewMode = vm.key; render(lastSnap || d); });
            stallViewSeg.append(vb);
          }
          const stallFoldKeys = ['stallRules', 'stallPost', 'stallInv', 'stallMine', 'stallDeals'];
          const anyStallOpen = stallFoldKeys.some((k) => foldOpen[k]);
          const stallAllToggleBtn = el('button', 'lf-btn sm', anyStallOpen ? '全部收起' : '全部展开');
          stallAllToggleBtn.type = 'button';
          stallAllToggleBtn.setAttribute('data-stall-fold-all', '1');
          stallAllToggleBtn.addEventListener('click', () => {
            const nextVal = !anyStallOpen;
            for (const k of stallFoldKeys) foldOpen[k] = nextVal;
            render(lastSnap || d);
          });
          stallViewBar.append(stallViewSeg, ...(stallBrowse.viewMode === 'mine' ? [stallAllToggleBtn] : []));
          stallCard.append(stallViewBar);
          stallCard.append(headingWithHelp('h3', isMarketConnected ? '鱼市街七大赛道摆摊与货品明细' : '单机集市直卖与七大赛道货品明细', 'career_market_stall', modal));
          if (opMsg) stallCard.append(el('div', `lf-feedback ${opErr ? 'err' : 'ok'}`, opMsg));

          if (stallDraft.currency && stallDraft.currency !== quote?.currency) {
            stallDraft.price = '';
            stallDraft.suggestion = null;
          }
          stallDraft.currency = quote?.currency;
          const normStallQ = (q) => (q === 'masterwork' || q === 'exquisite') ? 'exquisite' : (q === 'fine' ? 'fine' : (q === 'good' ? 'good' : 'common'));
          const curStallTownId = String(d.currentTownId || '').trim();
          const curStallCityName = String(d.currentTownName || d.currentCity || (d.town && d.town.name) || '').trim();

          const stallMineBox = el('div');
          const stallStreetBox = el('div');
          stallMineBox.hidden = stallBrowse.viewMode !== 'mine';
          stallStreetBox.hidden = stallBrowse.viewMode !== 'street';
          stallCard.append(stallMineBox, stallStreetBox);
          {
          const rulesFold = el('details', 'lf-fold');
          const rulesSum = el('summary', null, '📖 七大赛道门槛、本钱明细与常用对话示范');
          const rulesHint = el('span', 'hint');
          rulesSum.append(rulesHint);
          const rulesBody = el('div', null);
          if (d.adBoard && typeof d.adBoard === 'object') {
            const ab = d.adBoard;
            const adBox = el('div', 'lf-note');
            const adsTxt = (ab.ads || []).slice(0, 4).map((a) => `[${adTierLabel(a.tier)}]${a.itemName || ''}·店主手写牌面「${a.slogan || ''}」`).join('；');
            const cCnt = ab.couponCount ?? (Array.isArray(ab.coupons) ? ab.coupons.length : 0);
            adBox.textContent = `招贴摘要：${ab.summary || ''}${adsTxt ? ` — ${adsTxt}` : ''}；9 折熟客条余 ${cCnt} 张。`;
            rulesBody.append(adBox);
          }
          if (whaleMarket) {
            const rateBits = [];
            if (quote.updatedAt) rateBits.push(`牌价更新 ${fmtLocal(quote.updatedAt, 'full')}`);
            if (quote.cached) rateBits.push('显示上次缓存牌价');
            if (quote.error) rateBits.push(`最近刷新失败：${quote.error}`);
            const rateStatus = rateBits.length ? `（${rateBits.join(' · ')}）` : '';
            rulesBody.append(el('div', 'lf-note', `摊货用鲸联券结算。${sellerTax}参考价已计入默认交易税（结汇费由卖方承担，不转嫁买方）。挂满 72 小时的余货由平准基金托底。${rateStatus}`));
          } else if (quote?.currency === 'unknown') {
            rulesBody.append(el('div', 'lf-note', '暂时无法确认币种。下面是本地估值，请刷新后再挂摊。'));
          } else if (isMarketConnected) {
            rulesBody.append(el('div', 'lf-note', '当前鱼市街按元结算，购买摊货只扣自有资金。'));
          } else {
            rulesBody.append(el('div', 'lf-note', '当前未连接联机总服（单机模式）：卖出物品会按「回本 + 20% 原净利润」（成本 + round((售价 - 成本) × 20%)）当场结清进自有资金；72h 市场统一收购也已同步按该口径结算。'));
          }
          const wrapT = el('div', 'lf-table-wrap');
          const table = el('table', 'lf-table');
          const thead = document.createElement('thead');
          const thr = document.createElement('tr');
          for (const hTxt of ['赛道品类', '准入门槛', '真实本钱结算', '精力消耗', '代表商品']) thr.append(el('th', null, hTxt));
          thead.append(thr);
          const tbody = document.createElement('tbody');
          for (const r of (d.stallRules || DEFAULT_STALL_RULES)) {
            const tr = document.createElement('tr');
            const catTd = el('td', null);
            const rPill = el('span', 'lf-cat-pill', r.label);
            const rCat = r.category || Object.keys(CAT_LABEL).find((k) => CAT_LABEL[k] === r.label);
            if (rCat) rPill.setAttribute('data-cat', rCat);
            catTd.append(rPill);
            tr.append(catTd, el('td', null, r.requirement), el('td', null, r.costFormula), el('td', null, r.energyNote), el('td', null, r.examples));
            tbody.append(tr);
          }
          table.append(thead, tbody);
          wrapT.append(table);
          rulesBody.append(wrapT);
          rulesBody.append(el('div', 'lf-subh', '常用对话示范（下厨、制作与摆摊在聊天里商量即可）'));
          rulesBody.append(el('p', 'lf-note-line', `「做道番茄牛腩」「用现采黄瓜去鱼市街摆摊 12 ${marketUnit}」「摆摊卖自制茶包 20 ${marketUnit}」「看看鱼市街谁摆了摊」——由桌宠自己结算本钱、精力与库存。`));
          rulesFold.append(rulesSum, rulesBody);
          bindFoldState(rulesFold, foldOpen, 'stallRules', rulesHint, '点击展开规则表', '点击收起规则表');
          stallMineBox.append(rulesFold);

          const pantryList = d.pantry || [];
          const dishList = d.cookedDishes || [];
          const woList = (d.workOutputs || []);
          const ownedSpecs = (d.ownedSpecialties || []);
          const postItem = document.createElement('input');
          postItem.className = 'lf-input';
          postItem.placeholder = '规范商品名（也可从左侧下拉栏或点下方物品直接填入）';
          postItem.value = stallDraft.item;
          const postTitle = document.createElement('input');
          postTitle.className = 'lf-input';
          postTitle.placeholder = '创作标题（可选，不替代规范商品名）';
          postTitle.value = stallDraft.title || '';
          postTitle.style.maxWidth = '200px';
          postTitle.addEventListener('input', () => { stallDraft.title = postTitle.value; });
          const postPrice = document.createElement('input');
          postPrice.type = 'number';
          postPrice.className = 'lf-input';
          postPrice.placeholder = `单价（${marketUnit}）`;
          postPrice.style.maxWidth = '92px';
          postPrice.value = stallDraft.price;
          const postStock = document.createElement('input');
          postStock.type = 'number';
          postStock.className = 'lf-input';
          postStock.placeholder = '份数';
          postStock.value = stallDraft.stock;
          postStock.style.maxWidth = '80px';
          const postSelect = document.createElement('select');
          postSelect.className = 'lf-select';
          postSelect.setAttribute('data-stall-picker', '1');
          postSelect.style.maxWidth = '240px';
          const pickOptionMeta = new Map();
          let selectedWorkOutputId = stallDraft.workOutputId || '';
          const stallHint = el('p', 'lf-muted');
          const useStall = el('button', 'lf-btn sm', '使用建议值');
          useStall.type = 'button';
          const previewStall = () => {
            const batch = selectedWorkOutputId ? `作品批次 ${selectedWorkOutputId}` : '未指定批次，按商品名核对库存';
            stallHint.textContent = `${batch} · 单价 ${postPrice.value || '待填'} ${marketUnit} · ${postStock.value || '待填'} 份`;
            useStall.disabled = !stallDraft.suggestion;
          };
          useStall.addEventListener('click', () => {
            const offer = stallDraft.suggestion;
            if (!offer) return;
            stallDraft.price = postPrice.value = String(offer.price);
            stallDraft.stock = postStock.value = String(offer.stock);
            previewStall();
          });
          postItem.addEventListener('input', () => {
            stallDraft.item = postItem.value;
            selectedWorkOutputId = '';
            stallDraft.workOutputId = '';
            stallDraft.selectVal = '';
            postSelect.value = '';
            stallDraft.suggestion = null;
            previewStall();
          });
          postPrice.addEventListener('input', () => {
            stallDraft.price = postPrice.value;
            previewStall();
          });
          postStock.addEventListener('input', () => {
            stallDraft.stock = postStock.value;
            previewStall();
          });
          const fillStallInputs = (name, priceVal, availQty, workOutId, optVal) => {
            postItem.value = name || '';
            stallDraft.item = postItem.value;
            const price = ask(Math.round(Number(priceVal)));
            const stock = Math.min(3, Number(availQty));
            stallDraft.suggestion = validListing(price, stock) ? { price, stock } : null;
            stallDraft.price = postPrice.value = '';
            stallDraft.stock = postStock.value = '';
            selectedWorkOutputId = workOutId ? String(workOutId) : '';
            stallDraft.workOutputId = selectedWorkOutputId;
            stallDraft.selectVal = optVal ? String(optVal) : '';
            postSelect.value = stallDraft.selectVal;
            previewStall();
          };

          // 2) 我的库存物品（按品类 / 可摆摊 / 品质筛选，默认展开）
          const totalInvCount = woList.length + dishList.length + pantryList.length + ownedSpecs.length;
          const invFold = el('details', 'lf-fold');
          const invSum = el('summary', null, `📦 我的库存物品（共 ${totalInvCount} 项 · 点选一键填入摆摊栏）`);
          const invHint = el('span', 'hint');
          invSum.append(invHint);
          const invBody = el('div', null);
          const invCatBar = el('div', 'lf-chips');
          invCatBar.style.marginBottom = '6px';
          for (const [ck, cl] of [
            ['all', `全部 (${totalInvCount})`],
            ['wo', `作品仓成品 (${woList.length})`],
            ['dish', `成品菜格 (${dishList.length})`],
            ['pantry', `储物篮原料 (${pantryList.length})`],
            ['spec', `随身特产 (${ownedSpecs.length})`],
          ]) {
            const cb = el('button', stallBrowse.invCat === ck ? 'lf-btn sm primary' : 'lf-btn sm', cl);
            cb.type = 'button';
            cb.setAttribute('data-inv-cat', ck);
            cb.addEventListener('click', () => { stallBrowse.invCat = ck; render(lastSnap || d); });
            invCatBar.append(cb);
          }
          const sellBtn = el('button', stallBrowse.onlySellable ? 'lf-btn sm primary' : 'lf-btn sm', stallBrowse.onlySellable ? '✓ 仅看可摆摊' : '仅看可摆摊');
          sellBtn.type = 'button';
          sellBtn.addEventListener('click', () => { stallBrowse.onlySellable = !stallBrowse.onlySellable; render(lastSnap || d); });
          invCatBar.append(sellBtn);
          invBody.append(invCatBar);

          const invQBar = el('div', 'lf-chips');
          invQBar.style.marginBottom = '8px';
          for (const [qk, ql] of [['all', '品质:全部'], ['common', '普通'], ['good', '良品'], ['fine', '精品'], ['exquisite', '臻品']]) {
            const qb = el('button', stallBrowse.qualityFilter === qk ? 'lf-btn sm primary' : 'lf-btn sm', ql);
            qb.type = 'button';
            qb.addEventListener('click', () => { stallBrowse.qualityFilter = qk; render(lastSnap || d); });
            invQBar.append(qb);
          }
          invBody.append(invQBar);

          const passInvQ = (q) => stallBrowse.qualityFilter === 'all' || normStallQ(q) === stallBrowse.qualityFilter;
          const showCat = (c) => stallBrowse.invCat === 'all' || stallBrowse.invCat === c;
          let renderedInvAny = false;

          if (showCat('wo') && woList.length) {
            const filteredWo = woList.filter((wo) => (!stallBrowse.onlySellable || (!wo.lockedInCabinet && !wo.nonResellable)) && passInvQ(wo.quality));
            if (filteredWo.length) {
              renderedInvAny = true;
              invBody.append(el('div', 'lf-subh', `作品仓成品 (${filteredWo.length})`));
              const woChips = el('div', 'lf-chips');
              for (const wo of filteredWo) {
                const woCity = detectCityFeature(wo.name, null, wo.note);
                const lockTag = wo.lockedInCabinet ? ' · 🔒' + workLockLabel(wo) : '';
                const resTag = wo.nonResellable ? ' · 🚫绑定禁摆摊' : '';
                const sellable = !wo.lockedInCabinet && !wo.nonResellable;
                const cls = (!sellable ? 'lf-chip warn' : (woCity ? 'lf-chip city clickable' : 'lf-chip good clickable'));
                const chip = el('span', cls);
                const qLab = wo.qualityLabel || (wo.quality === 'exquisite' ? '臻品' : wo.quality === 'fine' ? '精品' : wo.quality === 'good' ? '良品' : '普通');
                const qPill = el('span', `lf-q-pill ${normStallQ(wo.quality)}`, qLab);
                chip.append(qPill, document.createTextNode(`${woCity ? `🏙️${woCity}·` : ''}${wo.name}×${wo.count ?? wo.qty ?? 1}${lockTag}${resTag}`));
                hoverTip.attach(chip, buildWorkOutputTipSpec(wo, sellable));
                if (sellable) {
                  const optIdx = woList.indexOf(wo);
                  chip.addEventListener('click', () => {
                    fillStallInputs(wo.name, wo.value || 0, wo.count ?? wo.qty ?? 1, wo.id || '', optIdx >= 0 ? `wo:${optIdx}` : '');
                  });
                }
                woChips.append(chip);
              }
              invBody.append(woChips);
            }
          }
          if (showCat('dish') && dishList.length) {
            const filteredDish = dishList.filter((ds) => (!stallBrowse.onlySellable || !ds.nonResellable) && passInvQ(ds.quality));
            if (filteredDish.length) {
              renderedInvAny = true;
              invBody.append(el('div', 'lf-subh', `成品菜格 (${filteredDish.length})`));
              const dChips = el('div', 'lf-chips');
              for (const ds of filteredDish) {
                const qBadge = ds.qualityLabel ? `【${ds.qualityLabel}】` : '';
                const sellable = !ds.nonResellable;
                const dChip = el('span', sellable ? 'lf-chip good clickable' : 'lf-chip warn', `${qBadge}${ds.name}×${ds.qty}${sellable ? '' : ' · 🚫禁转卖'}`);
                hoverTip.attach(dChip, buildCookedDishTipSpec(ds, sellable, showAsk));
                if (sellable) {
                  dChip.addEventListener('click', () => fillStallInputs(ds.name, ds.suggestedPrice || Math.max(12, (ds.unitCost || 5) * 3), ds.qty));
                }
                dChips.append(dChip);
              }
              invBody.append(dChips);
            }
          }
          if (showCat('pantry') && pantryList.length) {
            const filteredPan = pantryList.filter((pi) => (!stallBrowse.onlySellable || !pi.nonResellable) && passInvQ(pi.quality));
            if (filteredPan.length) {
              renderedInvAny = true;
              invBody.append(el('div', 'lf-subh', `储物篮原料 (${filteredPan.length})`));
              const pChips = el('div', 'lf-chips');
              for (const pi of filteredPan.slice(0, 24)) {
                const piCity = detectCityFeature(pi.name, null, pi.itemId);
                const estPanPrice = Math.max(8, Math.round((Number(pi.unitCost) || 3) * 3));
                const isNonHomePantry = pi.origin !== 'home-grown' && pi.origin !== 'ranch';
                const nonHomeWhaleBlock = quote?.currency === 'whale' && isNonHomePantry && !pi.nonResellable;
                const blockedPan = Boolean(pi.nonResellable) || nonHomeWhaleBlock;
                const panCls = `${piCity ? 'lf-chip city' : 'lf-chip'}${blockedPan ? ' warn' : ' clickable'}`;
                const piQTag = pi.qualityLabel && pi.qualityLabel !== '普通' ? `[${pi.qualityLabel}]` : '';
                const blockSuffix = pi.nonResellable ? ' · 禁摆摊' : (nonHomeWhaleBlock ? ' · 非自产不可直挂农产鲸摊' : '');
                const pChip = el('span', panCls, `${piCity ? `🎁${piCity}·` : ''}${piQTag}${pi.name}×${pi.qty}${blockSuffix}`);
                hoverTip.attach(pChip, {
                  title: pi.name,
                  metaLines: [
                    `来源：${ORIGIN_LABEL[pi.origin] || '储物'} · 库存 ×${pi.qty}${piQTag ? ` · 品质 ${piQTag}` : ''}`,
                    pi.unitCost ? `成本约 ¥${pi.unitCost}/份（参考摊价约 ${showAsk(estPanPrice)}）` : `参考摊价约 ${showAsk(estPanPrice)}`,
                    pi.nonResellable ? '🚫 已绑定仅限自用，禁摆摊转卖' : (nonHomeWhaleBlock ? '⚠️ 早市采买非自产，不可直接挂农产鲸摊（可用于下厨）' : ''),
                  ].filter(Boolean),
                  effectText: KIND_LABEL[pi.kind] ? `品类：${KIND_LABEL[pi.kind]}${pi.freshVeg ? ' · 鲜蔬' : ''}` : '',
                  hintLine: blockedPan ? '' : '点击可直接填入卖物栏',
                });
                if (!blockedPan) {
                  pChip.addEventListener('click', () => fillStallInputs(pi.name, estPanPrice, pi.qty));
                }
                pChips.append(pChip);
              }
              invBody.append(pChips);
            }
          }
          if (showCat('spec') && ownedSpecs.length) {
            const filteredSpec = ownedSpecs.filter((sp) => (!stallBrowse.onlySellable || !sp.nonResellable) && passInvQ(sp.quality));
            if (filteredSpec.length) {
              renderedInvAny = true;
              invBody.append(el('div', 'lf-subh', `随身特产 (${filteredSpec.length})`));
              const spChips = el('div', 'lf-chips');
              for (const sp of filteredSpec) {
                const spDef = (d.citySpecialties || []).find((x) => x.id === sp.id || x.name === sp.name);
                const spPrice = spDef ? spDef.price : 30;
                const sellable = !sp.nonResellable;
                const sChip = el('span', sellable ? 'lf-chip city clickable' : 'lf-chip warn', `🎁 ${sp.name}×${sp.charges ?? 1}${sellable ? '' : '·🚫禁摆摊'}`);
                if (sellable) sChip.addEventListener('click', () => fillStallInputs(sp.name, spPrice, sp.charges ?? 1));
                spChips.append(sChip);
              }
              invBody.append(spChips);
            }
          }
          if (!renderedInvAny) {
            const allBoundDishesOnly = dishList.length > 0 && dishList.every((ds) => ds.nonResellable)
              && (stallBrowse.invCat === 'dish' || stallBrowse.invCat === 'all');
            const allBoundPantryOnly = pantryList.length > 0 && pantryList.every((pi) => pi.nonResellable)
              && (stallBrowse.invCat === 'pantry' || stallBrowse.invCat === 'all');
            const emptyHint = (allBoundDishesOnly && allBoundPantryOnly)
              ? '成品菜格与储物篮里的物品全部为绑定自用（禁转卖），无法摆摊；仅可在家里自用或下厨。'
              : allBoundPantryOnly
                ? '储物篮里的原料全部为绑定自用（禁转卖），无法摆摊；仅可在家里自用或下厨。'
                : allBoundDishesOnly
                  ? '成品菜格里的菜品全部为绑定自用（禁转卖），无法摆摊；仅可在家里热吃享用。'
                  : (stallBrowse.onlySellable
                    ? '已开启仅看可摆摊：当前没有可摆摊库存（绑定/禁转卖成品不参与摆摊）。'
                    : '当前筛选条件下暂无库存物品。');
            invBody.append(el('p', 'lf-muted', emptyHint));
          }
          invFold.append(invSum, invBody);
          bindFoldState(invFold, foldOpen, 'stallInv', invHint, '点击展开库存', '点击收起');
          stallMineBox.append(invFold);

          const recMap = new Map((d.stallRecords || []).map((r) => [r.stallId || r.id, r]));
          const booth = d.stallBooth || { tier: 'free', label: '', maxSlots: 3, daysLeft: 0, tiers: [], missing: true };
          const nowMsStall = Date.now();
          const isNotExpiredStall = (st) => {
            const exp = st?.expiresAt ? Date.parse(st.expiresAt) : NaN;
            return !Number.isFinite(exp) || exp > nowMsStall;
          };
          const allMyGoodsStalls = (d.myStalls || []).filter((st) => st.kind !== 'errand' && isNotExpiredStall(st));
          const postFold = el('details', 'lf-fold');
          const postSum = el('summary', null, `🏷️ 摊位档位与快捷摆摊（${allMyGoodsStalls.length}/${booth.maxSlots} 格）`);
          const postHint = el('span', 'hint');
          postSum.append(postHint);
          const postBody = el('div', null);
          const boothBox = el('div', 'lf-form-row');
          boothBox.style.marginBottom = '10px';
          boothBox.append(
            el('span', booth.tier === 'free' ? 'lf-chip' : 'lf-chip good', booth.missing
              ? `摊位档位没读上来（先按 3 格显示）· 刷新试试`
              : `${booth.label} · ${allMyGoodsStalls.length}/${booth.maxSlots} 格${booth.daysLeft > 0 ? `（剩 ${booth.daysLeft} 天）` : ''}`),
          );
          /*
           * 三档都列出来（2026-12-06 Mr.Q：「免费摊位怎么没了」）。
           *
           * 原来 `filter((t) => t.tier !== 'free')` 把免费档筛掉了 —— 升上付费之后
           * 面板上再也没有回免费的路，「免费」只在当前档位的胶囊里出现过一次。
           */
          /*
           * 铺租一律二次确认（单 8 v3）：首击只把按钮换成确认文案，0 次 rentBooth 调用；
           * 再点同一按钮才真正触发，且在途（inflightOps）期间所有档位按钮禁用防连点。
           */
          const boothBusy = inflightOps.has('rentBooth');
          for (const bt of (booth.tiers || [])) {
            const cur = booth.tier === bt.tier;
            const isConfirming = confirmBoothTier === bt.tier;
            if (bt.tier === 'free') {
              const freeBtn = el('button', `lf-btn sm${cur ? ' primary' : ''}${isConfirming ? ' warn' : ''}`,
                cur ? '当前：免费公共摊位'
                  : isConfirming ? '确认退回免费（剩余付费天数作废不退钱）'
                  : `退回免费(${bt.maxSlots}格·¥0)`);
              freeBtn.type = 'button';
              /* 中性浅色 + 与付费档留间距，避免紧挨着误点。 */
              freeBtn.style.marginLeft = '6px';
              freeBtn.style.marginTop = '8px';
              if (cur || boothBusy) { freeBtn.disabled = true; if (cur) freeBtn.title = '已经在用免费档'; }
              else freeBtn.addEventListener('click', () => {
                if (!isConfirming) { confirmBoothTier = bt.tier; render(lastSnap); return; }
                confirmBoothTier = '';
                if (runOp('rentBooth', { tier: 'free' })) render(lastSnap);
              });
              boothBox.append(freeBtn);
              continue;
            }
            /* 付费档在有效期內可以续期 —— 这个行为保留，别为「显示当前档」把它砍掉。 */
            const bBtn = el('button', `lf-btn sm${cur ? ' primary' : ''}${isConfirming ? ' warn' : ''}`,
              isConfirming ? `确认${cur ? '续期' : '升级'}「${bt.label}」¥${bt.fee}？`
                : `${cur ? '续期' : '升级'}${bt.label}(${bt.maxSlots}格·¥${bt.fee}/7天)`);
            bBtn.type = 'button';
            if (boothBusy) bBtn.disabled = true;
            bBtn.addEventListener('click', () => {
              if (boothBusy) return;
              if (!isConfirming) { confirmBoothTier = bt.tier; render(lastSnap); return; }
              confirmBoothTier = '';
              if (runOp('rentBooth', { tier: bt.tier })) render(lastSnap);
            });
            boothBox.append(bBtn);
          }
          postBody.append(boothBox);

          /*
           * 快捷上架 / 单机直接卖出（2026-12-06 Mr.Q 提的 + 2026-12-08 选品下拉/单机直卖）。
           *
           * 统一走 `life_stall(action="post")` 工具流程，不另写两套扣款/库存逻辑。
           */
          const defaultPickOpt = document.createElement('option');
          defaultPickOpt.value = '';
          defaultPickOpt.textContent = '选择自有物品填入…';
          postSelect.append(defaultPickOpt);

          const addPickerGroup = (groupLabel, items) => {
            if (!items.length) return;
            const grp = document.createElement('optgroup');
            grp.label = groupLabel;
            for (const it of items) {
              const opt = document.createElement('option');
              opt.value = it.key;
              opt.textContent = it.label;
              if (it.disabled) opt.disabled = true;
              pickOptionMeta.set(it.key, it);
              grp.append(opt);
            }
            postSelect.append(grp);
          };

          addPickerGroup('作品仓成品', woList.map((wo, idx) => {
            const qLab = wo.qualityLabel ? `【${wo.qualityLabel}】` : '';
            const dis = Boolean(wo.lockedInCabinet || wo.nonResellable);
            const disTag = wo.lockedInCabinet ? ' (🔒' + workLockLabel(wo) + ')' : (wo.nonResellable ? ' (🚫禁摆摊)' : '');
            return {
              key: `wo:${idx}`,
              workOutputId: wo.id || '',
              name: wo.name,
              price: wo.value || 0,
              qty: wo.count ?? wo.qty ?? 1,
              disabled: dis,
              label: `${qLab}${wo.name}×${wo.count ?? wo.qty ?? 1} (${showAsk(wo.value || 0)})${disTag}`,
            };
          }));
          addPickerGroup('成品菜格', dishList.map((ds, idx) => {
            const qLab = ds.qualityLabel ? `【${ds.qualityLabel}】` : '';
            const sp = ds.suggestedPrice || Math.max(12, (ds.unitCost || 5) * 3);
            const dis = Boolean(ds.nonResellable);
            return {
              key: `dish:${idx}`,
              name: ds.name,
              price: sp,
              qty: ds.qty ?? 1,
              disabled: dis,
              label: `${qLab}${ds.name}×${ds.qty ?? 1} (${showAsk(sp)})${dis ? ' (🚫禁摆摊)' : ''}`,
            };
          }));
          addPickerGroup('储物篮原料', pantryList.map((pi, idx) => {
            const estP = Math.max(8, Math.round((Number(pi.unitCost) || 3) * 3));
            const isNonHome = pi.origin !== 'home-grown' && pi.origin !== 'ranch';
            const nonHomeWhale = quote?.currency === 'whale' && isNonHome && !pi.nonResellable;
            const dis = Boolean(pi.nonResellable) || nonHomeWhale;
            const disTag = pi.nonResellable ? '·🚫禁摆摊' : (nonHomeWhale ? '·非自产不可直挂农产鲸摊' : '');
            return {
              key: `pan:${idx}`,
              name: pi.name,
              price: estP,
              qty: pi.qty ?? 1,
              disabled: dis,
              label: `${pi.qualityLabel ? `[${pi.qualityLabel}]` : ''}${pi.name}×${pi.qty ?? 1} (${ORIGIN_LABEL[pi.origin] || '储物'}${disTag})`,
            };
          }));
          addPickerGroup('随身特产', ownedSpecs.map((sp, idx) => {
            const spDef = (d.citySpecialties || []).find((x) => x.id === sp.id || x.name === sp.name);
            const spPrice = spDef ? spDef.price : 30;
            const dis = Boolean(sp.nonResellable);
            return {
              key: `spec:${idx}`,
              name: sp.name,
              price: spPrice,
              qty: sp.charges ?? 1,
              disabled: dis,
              label: `${sp.name}×${sp.charges ?? 1} (${showAsk(spPrice)})${dis ? ' (🚫禁摆摊)' : ''}`,
            };
          }));

          if (selectedWorkOutputId) {
            const choice = [...pickOptionMeta.values()].find(o => o.workOutputId === selectedWorkOutputId);
            if (choice) postSelect.value = choice.key;
          } else if (pickOptionMeta.get(stallDraft.selectVal)?.name === stallDraft.item) {
            postSelect.value = stallDraft.selectVal;
          }
          previewStall();
          postSelect.addEventListener('change', () => {
            const meta = pickOptionMeta.get(postSelect.value);
            if (!meta || meta.disabled) return;
            fillStallInputs(meta.name, meta.price, meta.qty, meta.workOutputId || '', postSelect.value);
          });

          const postRow = el('div', 'lf-form-row');
          postRow.style.marginBottom = '10px';
          const postBtn = el('button', 'lf-btn sm', isMarketConnected ? '快捷上架' : '单机卖出');
          postBtn.type = 'button';
          postBtn.disabled = quote?.currency === 'unknown' || (isMarketConnected && !quote?.currency);
          postBtn.addEventListener('click', () => {
            const itemName = postItem.value.trim();
            if (!itemName) {
              opErr = true;
              opMsg = '请先从下拉栏选一件物品，或手动填商品名。';
              render(lastSnap || d);
              return;
            }
            const price = Number(postPrice.value), stock = Number(postStock.value);
            if (!validListing(price, stock)) {
              stallHint.textContent = listingError;
              return;
            }
            const titleVal = postTitle.value.trim();
            runOp('postStall', {
              item: itemName,
              ...(titleVal ? { title: titleVal } : {}),
              currency: quote?.currency,
              price, stock,
              ...(selectedWorkOutputId ? { workOutputId: selectedWorkOutputId } : {}),
            }, postBtn);
          });
          postRow.append(postSelect, postItem, postTitle, postPrice, postStock, useStall, postBtn);
          postBody.append(postRow, stallHint);
          postFold.append(postSum, postBody);
          bindFoldState(postFold, foldOpen, 'stallPost', postHint, '点击展开', '点击收起');
          stallMineBox.append(postFold);

          // 4) 我的在售摊位（默认展开）
          const stTabs = el('div', 'lf-tabs');
          for (const [ck, cl] of [['all', '全部赛道'], ...Object.entries(CAT_LABEL)]) {
            const b = el('button', 'lf-btn sm lf-tab', cl);
            b.type = 'button';
            if (stallTrackFilter === ck) b.setAttribute('data-on', '1');
            b.addEventListener('click', () => { stallTrackFilter = ck; render(lastSnap); });
            stTabs.append(b);
          }
          const myStalls = allMyGoodsStalls.filter((st) => stallTrackFilter === 'all' || st.category === stallTrackFilter);
          const mineFold = el('details', 'lf-fold');
          const mineSum = el('summary', null, `🛍️ 我的在售摊位 (${allMyGoodsStalls.length}/${booth.maxSlots}${myStalls.length !== allMyGoodsStalls.length ? ` · 当前筛选 ${myStalls.length}` : ''})`);
          const mineHint = el('span', 'hint');
          mineSum.append(mineHint);
          const mineBody = el('div', null);
          mineBody.append(stTabs);
          if (d.myStallsTruncated) {
            mineBody.append(el('p', 'lf-muted', '全服挂单较多，这一格可能没有列全 —— 以鱼市街上实际挂售为准，稍后刷新再看。'));
          }
          if (!myStalls.length) mineBody.append(el('p', 'lf-muted', isMarketConnected ? '该赛道暂无在售摊位。' : '单机模式会直接结算卖出，不占远端摊位格。'));
          for (const st of myStalls) {
            mineBody.append(renderStallRow(st, false, recMap, (id) => runOp('cancelListing', { listingId: id })));
          }
          mineFold.append(mineSum, mineBody);
          bindFoldState(mineFold, foldOpen, 'stallMine', mineHint, '点击展开', '点击收起');
          stallMineBox.append(mineFold);

          // 5) 最近成交回执（默认收起）
          const offlineDeals = (d.stallRecords || [])
            .filter((r) => r && r.soldOffline)
            .map((r) => {
              const qty = Math.max(1, Number(r.soldQty) || 1);
              const unitCostVal = Number.isFinite(Number(r.cashUnitCost)) ? Number(r.cashUnitCost) : Number(r.unitCost || 0);
              const estUnit = unitCostVal >= r.unitPrice ? r.unitPrice : Math.max(1, Math.round(unitCostVal + (r.unitPrice - unitCostVal) * 0.2));
              return {
                buyerPet: '单机集市',
                item: r.item,
                qty,
                income: Math.round(estUnit * qty * 100) / 100,
                at: r.postedAt,
                isOfflineSale: true,
              };
            });
          const mergedDeals = [...(d.deals || []), ...offlineDeals]
            .sort((a, b) => String(b.at || '').localeCompare(String(a.at || '')))
            .slice(0, 20);
          const dealsFold = el('details', 'lf-fold');
          const dealsSum = el('summary', null, `🧾 最近成交回执 (${mergedDeals.length})`);
          const dealsHint = el('span', 'hint');
          dealsSum.append(dealsHint);
          const dealsBody = el('div', null);
          dealsBody.append(renderDealsList(mergedDeals));
          dealsFold.append(dealsSum, dealsBody);
          bindFoldState(dealsFold, foldOpen, 'stallDeals', dealsHint, '点击展开', '点击收起');
          }
          {
            // 逛街坊摊位视角（只读，DOM 常驻以支持视角切换与检索）
            const stTabs = el('div', 'lf-tabs');
            for (const [ck, cl] of [['all', '全部赛道'], ...Object.entries(CAT_LABEL)]) {
              const b = el('button', 'lf-btn sm lf-tab', cl);
              b.type = 'button';
              if (stallTrackFilter === ck) b.setAttribute('data-on', '1');
              b.addEventListener('click', () => { stallTrackFilter = ck; render(lastSnap); });
              stTabs.append(b);
            }
            stallStreetBox.append(stTabs);
            const stFilterRow = el('div', 'lf-chips');
            stFilterRow.style.marginBottom = '8px';
            const localBtn = el('button', stallBrowse.onlyLocal ? 'lf-btn sm primary' : 'lf-btn sm', stallBrowse.onlyLocal ? '✓ 仅看本城免邮' : '仅看本城免邮');
            localBtn.type = 'button';
            localBtn.addEventListener('click', () => { stallBrowse.onlyLocal = !stallBrowse.onlyLocal; render(lastSnap || d); });
            const specBtn = el('button', stallBrowse.onlySpecialty ? 'lf-btn sm primary' : 'lf-btn sm', stallBrowse.onlySpecialty ? '✓ 仅看特产' : '仅看特产');
            specBtn.type = 'button';
            specBtn.addEventListener('click', () => { stallBrowse.onlySpecialty = !stallBrowse.onlySpecialty; render(lastSnap || d); });
            stFilterRow.append(localBtn, specBtn);
            for (const [qk, ql] of [['all', '品质:全部'], ['good', '良品+'], ['fine', '精品+'], ['exquisite', '臻品']]) {
              const qb = el('button', stallBrowse.qualityFilter === qk ? 'lf-btn sm primary' : 'lf-btn sm', ql);
              qb.type = 'button';
              qb.addEventListener('click', () => { stallBrowse.qualityFilter = qk; render(lastSnap || d); });
              stFilterRow.append(qb);
            }
            stallStreetBox.append(stFilterRow);
            const qRankSt = { exquisite: 4, fine: 3, good: 2, common: 1 };
            const minQRank = stallBrowse.qualityFilter === 'exquisite' ? 4 : stallBrowse.qualityFilter === 'fine' ? 3 : stallBrowse.qualityFilter === 'good' ? 2 : 0;
            const otherStalls = allOtherStalls.filter((st) => {
              if (stallTrackFilter !== 'all' && st.category !== stallTrackFilter) return false;
              if (stallBrowse.onlyLocal) {
                const stTown = String(st.townId || st.town || st.city || '').trim();
                const matchLocal = (curStallTownId && stTown === curStallTownId) || (curStallCityName && stTown.includes(curStallCityName));
                if (!matchLocal) return false;
              }
              if (stallBrowse.onlySpecialty && !detectCityFeature(st.item || st.title || '', st.category, `${st.note || ''} ${st.itemId || ''}`)) return false;
              if (minQRank > 0 && (qRankSt[normStallQ(st.quality)] || 1) < minQRank) return false;
              return true;
            });
            stallStreetBox.append(el('h3', null, `鱼市街街坊在售摊位 (${otherStalls.length}/${allOtherStalls.length})`));
            if (!otherStalls.length) stallStreetBox.append(el('p', 'lf-muted', allOtherStalls.length ? '当前筛选条件下暂无街坊摊位，放宽筛选看看。' : '街坊摊位眼下空着。'));
            for (const st of otherStalls) stallStreetBox.append(renderStallRow(st, true, null, null));
          }
          stallCard.append(el('p', 'lf-note-line', '在对话里说「逛逛鱼市街谁摆了摊」「把货上架去鱼市街」即可由桌宠自主出摊或采买；点选上方任意可售成品或从下拉栏选择即可填入卖出栏。'));
          stallSec.append(stallCard);

          // --- 子区 3A（独立醒目子页 · 单 29）：📢 街口招贴广场（只读） ---
          renderAdPlazaInto(adSec, (d.adBoard && typeof d.adBoard === "object") ? d.adBoard : null, modal);

          // --- 子区 3B（独立主胶囊）：鱼的小店（B+A 混搭：双视角开关 + 可折叠模块 + 6业态色标 + 2列街坊名片卡） ---
          shopSec.innerHTML = '';
          if (opMsg) shopSec.append(el('div', `lf-feedback ${opErr ? 'err' : 'ok'}`, opMsg));

          const SHOP_TYPE_META = {
            agro_shop: { icon: '🌾', label: '农副铺', tier: 'L1', fee: 20 },
            drink_shop: { icon: '🧋', label: '饮品铺', tier: 'L2', fee: 30 },
            restaurant: { icon: '🍲', label: '餐厅', tier: 'L3', fee: 40 },
            craft_studio: { icon: '🏺', label: '手工艺坊', tier: 'L3', fee: 40 },
            jazz_livehouse: { icon: '🎷', label: '爵士 Live House', tier: 'L3', fee: 40 },
            cozy_bar: { icon: '🍷', label: '街角小酒馆', tier: 'L3', fee: 40 },
          };
          const dlcEnabledShop = Boolean(d.dlcEstate && d.dlcEstate.enabled);
          const myShop = d.myShop || (d.dlcEstate && d.dlcEstate.myShop) || { status: 'none' };
          const shopPickers = d.shopPickers || {};
          const shopGigs = Array.isArray(d.shopGigs) ? d.shopGigs : [];
          const publicRecruitsTop = shopGigs.filter((g) => g.status === 'recruiting');
          const townShopsTop = Array.isArray(d.townShops) ? d.townShops : [];
          if (!shopBrowse.viewMode) {
            shopBrowse.viewMode = dlcEnabledShop ? 'mine' : 'street';
          }
          if (!dlcEnabledShop && shopBrowse.viewMode === 'mine') {
            shopBrowse.viewMode = 'street';
          }
          if (shopBrowse.viewMode === 'gigs' && !publicRecruitsTop.length) {
            shopBrowse.viewMode = 'street';
          }

          // 顶部 B 方案视角分段开关 + 刷新按钮
          const shopViewBar = el('div', 'v310-view-bar');
          const shopViewSeg = el('div', 'v310-view-seg');
          const shopModes = [
            ...(dlcEnabledShop ? [{ key: 'mine', label: `🏪 经营自家小店${myShop.shopId ? ` (${myShop.status === 'open' ? '营业' : '歇业'}·${(myShop.items || []).length}件)` : ''}` }] : []),
            { key: 'street', label: `🗺️ 逛街坊小店 (${townShopsTop.length})` },
            ...(publicRecruitsTop.length ? [{ key: 'gigs', label: `🎵 驻唱招募榜 (${publicRecruitsTop.length})` }] : []),
          ];
          for (const vm of shopModes) {
            const b = el('button', shopBrowse.viewMode === vm.key ? 'lf-btn sm primary' : 'lf-btn sm', vm.label);
            b.type = 'button';
            b.setAttribute('data-shop-view', vm.key);
            b.addEventListener('click', () => { shopBrowse.viewMode = vm.key; render(lastSnap || d); });
            shopViewSeg.append(b);
          }
          const shopRefreshBtn = el('button', 'lf-btn sm', '刷新小店与演出目录');
          shopRefreshBtn.type = 'button';
          shopRefreshBtn.addEventListener('click', () => runOp('listShops', undefined, shopRefreshBtn));
          shopViewBar.append(shopViewSeg, shopRefreshBtn);
          shopSec.append(shopViewBar);

          // 可折叠玩法说明（默认收起）
          const shopGuideFold = el('details', 'lf-fold');
          const shopGuideSum = el('summary', null, '📖 鱼的小店玩法与货源说明');
          const shopGuideHint = el('span', 'hint');
          shopGuideSum.append(shopGuideHint);
          shopGuideFold.append(shopGuideSum, el('div', 'lf-note',
            '• 农副铺卖农产，饮品铺卖饮品，餐厅卖主菜和饮品，手工艺坊卖手作。爵士 Live House 可售门票和饮品，街角小酒馆还可售主菜。'
            + '\n• 以前上架的其他品类可以继续卖完、改价、减量或自行下架，不能补货。减量和下架只按剩余现货退回。现备货不退实物、备料费和精力。'
            + '\n• Live House 拒绝空印票：门票由「自己登台自演」或「托管出场费招募全服别的鱼驻唱」自动生成，顾客消费后按设定比例实时分账给驻唱歌手，并获得 3–4 小时「夜色余韵」。',
          ));
          bindFoldState(shopGuideFold, foldOpen, 'shopGuide', shopGuideHint, '点击展开说明', '点击收起');
          shopSec.append(shopGuideFold);

          const shopCard = el('div', 'lf-card');
          const shopHead = el('div', 'lf-mkt-head');
          shopHead.append(headingWithHelp('h3', '🏪 自家小店与城邦街坊店铺（鲸联券结算 · 熟客 3 次集章）', 'career_fish_shop', modal));
          shopCard.append(shopHead, el('div', 'lf-note', sellerTax));

          const shopCatalog = Array.isArray(d.fishShopCatalog)
            ? d.fishShopCatalog.filter(def => def && Object.hasOwn(SHOP_TYPE_META, def.id)) : [];
          const shopGigGenres = Array.isArray(d.shopGigGenres) && d.shopGigGenres.length
            ? d.shopGigGenres
            : ['爵士蓝调', '民谣弹唱', '原声吉他', '夜色钢琴', '城郊微醺R&B'];

          if (shopBrowse.viewMode === 'mine') {
          if (dlcEnabledShop) {
            const ownerBox = el('div', 'lf-card action-zone');
            ownerBox.style.marginBottom = '10px';
            const shopTypeMap = Object.create(null);
            for (const def of shopCatalog) shopTypeMap[def.id] = def;
            const pending = Array.isArray(myShop.pendingShopOps) ? myShop.pendingShopOps : [];
            if (pending.length) {
              ownerBox.append(el('p', 'lf-note', '上次操作的结果待确认，请先核对原单。核对转行只查询回执，不会再次发起收费。'));
              const retryRow = el('div', 'lf-chips');
              for (const { method, label, ...original } of pending) {
                if (!['upsertShopItem', 'removeShopItem', 'changeShopType'].includes(method)) continue;
                const retryBtn = el('button', 'lf-btn sm', label);
                retryBtn.type = 'button';
                retryBtn.addEventListener('click', () => runOp(method, { ...original, reconcile: true }, retryBtn));
                retryRow.append(retryBtn);
              }
              ownerBox.append(retryRow);
            }
            if (!myShop.shopId) {
              ownerBox.append(el('h3', null, '自家店铺 · 开店注册（扩展包店主）'));
              const openRow = el('div', 'lf-stall-post');
              const nameInp = el('input', 'lf-input');
              nameInp.type = 'text';
              nameInp.placeholder = '输入小店名称（最多 20 字）';
              const typeSel = el('select', 'lf-select');
              for (const def of shopCatalog) {
                const opt = document.createElement('option');
                opt.value = def.id;
                opt.textContent = `[${def.tierLabel}] ${def.label}`;
                typeSel.append(opt);
              }
              const tierSel = el('select', 'lf-select');
              for (const [k, label] of [['small', '小型 6格（免牌照费）'], ['medium', '中型 12格（40 鲸）'], ['large', '大型 20格（80 鲸）']]) {
                const opt = document.createElement('option');
                opt.value = k;
                opt.textContent = label;
                tierSel.append(opt);
              }
              const openBtn = el('button', 'lf-btn primary', '开张营业');
              openBtn.type = 'button';
              openBtn.disabled = !shopCatalog.length || !!pending.length;
              if (!shopCatalog.length) ownerBox.append(el('p', 'lf-note', '店铺目录尚未加载，请刷新小店。'));
              openBtn.addEventListener('click', () => runOp('openShop', {
                name: nameInp.value.trim(),
                shopType: typeSel.value,
                sizeTier: tierSel.value,
              }, openBtn));
              const typeHint = el('p', 'lf-muted', (shopTypeMap[typeSel.value] && shopTypeMap[typeSel.value].summary) || '');
              typeHint.style.marginTop = '6px';
              typeSel.addEventListener('change', () => {
                const td = shopTypeMap[typeSel.value];
                typeHint.textContent = td ? `[${td.tierLabel}] ${td.label}：${td.summary}` : '';
              });
              openRow.append(nameInp, typeSel, tierSel, openBtn);
              ownerBox.append(openRow, typeHint);
            } else {
              const typeDef = shopTypeMap[myShop.shopType] || {};
              const shelf = { shopId: myShop.shopId, shelfRevision: myShop.shelfRevision, expectedShopType: myShop.shopType };
              const myItems = Array.isArray(myShop.items) ? myShop.items : [];
              const supported = myShop.shelfReady === true && Array.isArray(myShop.items) && Array.isArray(typeDef.supportedItemKinds)
                ? typeDef.supportedItemKinds : [];
              if (!supported.length) ownerBox.append(el('p', 'lf-note', pending.some(p => p.method === 'changeShopType')
                ? '转行后的店况待确认，请核对原单或刷新小店。确认当前业态后可继续供货或挂票。'
                : '店铺或品类信息不全，暂不能上架或转行。请刷新小店，原有商品仍可售卖、调价或下架。'));
              if (myShop.bankRefreshNeeded) ownerBox.append(el('p', 'lf-note', '鲸余额待刷新，请到鲸联储查账。'));
              const typeMeta = SHOP_TYPE_META[myShop.shopType] || { icon: '🏪', label: typeDef.label || myShop.shopType, tier: typeDef.tierLabel || 'L1', fee: 40 };
              ownerBox.style.borderLeft = `4px solid var(--shop-${myShop.shopType}-accent, var(--action-farm))`;
              const statusTxt = myShop.status === 'open' ? '营业中' : '歇业休整';
              const heading = supported.length ? `${typeDef.tierLabel || typeMeta.tier}·${typeDef.label || typeMeta.label}` : '业态待刷新';
              ownerBox.append(el('h3', null, `${supported.length ? typeMeta.icon : '🏪'} 自家小店：「${myShop.name || '我的小店'}」[${heading}] · ${myShop.starRating || 3}★ · ${statusTxt}`));
              if (supported.length && typeDef.summary) ownerBox.append(el('p', 'lf-muted', typeDef.summary));
              const ctrlRow = el('div', 'lf-chips');
              ctrlRow.style.margin = '8px 0';
              const toggleBtn = el('button', 'lf-btn', myShop.status === 'open' ? '暂停歇业' : '恢复营业');
              toggleBtn.type = 'button';
              toggleBtn.addEventListener('click', () => runOp('setShopStatus', {
                shopId: myShop.shopId,
                status: myShop.status === 'open' ? 'hibernating' : 'open',
              }, toggleBtn));
              const npcBtn = el('button', 'lf-btn', '行商补位结算（≤45% 现金限额）');
              npcBtn.type = 'button';
              npcBtn.addEventListener('click', () => runOp('settleShopNpc', { shopId: myShop.shopId }, npcBtn));
              const renameBtn = el('button', 'lf-btn', '✏️ 改店名（免费）');
              renameBtn.type = 'button';
              renameBtn.addEventListener('click', () => {
                shopBrowse.renameOpen = !shopBrowse.renameOpen;
                shopBrowse.renameInput = myShop.name || '';
                shopBrowse.changeTypeOpen = false;
                render(lastSnap || d);
              });
              const changeTypeBtn = el('button', 'lf-btn', '🔄 换业态（收费）');
              changeTypeBtn.type = 'button';
              changeTypeBtn.disabled = !supported.length || !!pending.length;
              changeTypeBtn.addEventListener('click', () => {
                shopBrowse.changeTypeOpen = !shopBrowse.changeTypeOpen;
                shopBrowse.changeTypeTarget = '';
                shopBrowse.renameOpen = false;
                render(lastSnap || d);
              });
              ctrlRow.append(toggleBtn, npcBtn, renameBtn, changeTypeBtn);
              ownerBox.append(ctrlRow);
              if (shopBrowse.renameOpen) {
                const rBox = el('div', 'v310-remodel-box');
                const rRow = el('div', 'lf-form-row');
                const rInp = el('input', 'lf-input');
                rInp.type = 'text';
                rInp.maxLength = 20;
                rInp.placeholder = '输入新店名（最多 20 字，免费）';
                rInp.value = shopBrowse.renameInput || myShop.name || '';
                rInp.addEventListener('input', () => { shopBrowse.renameInput = rInp.value; });
                const rSave = el('button', 'lf-btn sm primary', '保存店名');
                rSave.type = 'button';
                rSave.addEventListener('click', () => {
                  shopBrowse.renameOpen = false;
                  runOp('renameShop', { shopId: myShop.shopId, name: rInp.value.trim() }, rSave);
                });
                const rCancel = el('button', 'lf-btn sm', '取消');
                rCancel.type = 'button';
                rCancel.addEventListener('click', () => { shopBrowse.renameOpen = false; render(lastSnap || d); });
                rRow.append(rInp, rSave, rCancel);
                rBox.append(el('div', 'lf-muted', '改店名免费，货架、星级、规模与熟客集章全部保留。'), rRow);
                ownerBox.append(rBox);
              }
              if (shopBrowse.changeTypeOpen && !changeTypeBtn.disabled) {
                const cBox = el('div', 'v310-remodel-box');
                cBox.append(el('div', 'lf-muted', '换业态后保留星级、货架规模和熟客集章，7 天内不能再换。进行中的演出需先结束。'));
                const cRow = el('div', 'lf-chips');
                cRow.style.margin = '6px 0';
                for (const [tid, tm] of Object.entries(SHOP_TYPE_META)) {
                  const isCur = tid === myShop.shopType;
                  const btn = el('button', shopBrowse.changeTypeTarget === tid ? 'lf-btn sm primary' : 'lf-btn sm', `${tm.icon} ${tm.label} (${tm.fee}鲸)${isCur ? '·当前' : ''}`);
                  btn.type = 'button';
                  btn.disabled = isCur || !shopTypeMap[tid]?.supportedItemKinds?.length;
                  btn.addEventListener('click', () => { shopBrowse.changeTypeTarget = tid; render(lastSnap || d); });
                  cRow.append(btn);
                }
                cBox.append(cRow);
                if (shopBrowse.changeTypeTarget && SHOP_TYPE_META[shopBrowse.changeTypeTarget]) {
                  const tm = SHOP_TYPE_META[shopBrowse.changeTypeTarget];
                  const kinds = shopTypeMap[shopBrowse.changeTypeTarget]?.supportedItemKinds;
                  const ready = Array.isArray(kinds) && kinds.length > 0;
                  const affected = ready ? myItems.filter(it => it.stock > 0 && !kinds.includes(it.itemKind)) : [];
                  const blocked = affected.filter(it => !it.returnable);
                  const describe = items => items.map(it => `「${it.itemName}」×${it.stock}`).join('、');
                  const returns = affected.filter(it => it.returnable);
                  if (returns.length) cBox.append(el('div', 'lf-note', `转行时将下架并退回未售现货，当前有${describe(returns)}。以实际未售数量为准。`));
                  if (blocked.length) cBox.append(el('div', 'lf-note', `${describe(blocked)} 无法确认能原样退回，暂不能转行。可先卖完或自愿下架，现备货不退实物、备料费和精力。`));
                  if (!ready) cBox.append(el('div', 'lf-note', '请刷新目标业态的品类信息。'));
                  const confRow = el('div', 'lf-chips');
                  const okBtn = el('button', 'lf-btn sm primary', `确认支付 ${tm.fee} 鲸并改造为「${tm.label}」`);
                  okBtn.type = 'button';
                  okBtn.disabled = !ready || !!blocked.length || shopBrowse.changeTypeTarget === myShop.shopType;
                  okBtn.addEventListener('click', () => {
                    if (okBtn.disabled) return;
                    const target = shopBrowse.changeTypeTarget;
                    shopBrowse.changeTypeOpen = false;
                    shopBrowse.changeTypeTarget = '';
                    runOp('changeShopType', { ...shelf, shopType: target }, okBtn);
                  });
                  const cancelBtn = el('button', 'lf-btn sm', '取消');
                  cancelBtn.type = 'button';
                  cancelBtn.addEventListener('click', () => { shopBrowse.changeTypeOpen = false; shopBrowse.changeTypeTarget = ''; render(lastSnap || d); });
                  confRow.append(okBtn, cancelBtn);
                  cBox.append(el('div', 'lf-muted', `转行费用为 ${tm.fee} 鲸联券，符合新业态的商品保留在架。`), confRow);
                }
                ownerBox.append(cBox);
              }

              // 自家在售货架
              const shelfTitle = !supported.length && myItems.length ? '上次货架（待刷新）' : '自家在售货架';
              ownerBox.append(el('div', 'lf-subh', `${shelfTitle}（${myItems.length} 格）`));
              ownerBox.append(el('p', 'lf-muted', '行内改价成功后会提示「已调价 X 鲸 → Y 鲸」，只改单价不动库存。'));
              if (!myItems.length) {
                if (supported.length) ownerBox.append(el('p', 'lf-muted', '货架空空如也，从下方选择真实库存或已解锁配方即可摆上货架。'));
              } else {
                const qMapMine = { masterwork: '臻品', exquisite: '臻品', fine: '精品', good: '良品', normal: '普通', common: '普通' };
                for (const it of myItems) {
                  const row = el('div', 'lf-row v31-goods-row');
                  const main = el('div', 'lf-row-main', `${qMapMine[it.quality] || '良品'}「${it.itemName}」 · ${it.unitPrice} 鲸 × ${it.stock}`);
                  const eff = el('div', 'lf-muted', `✨ 买家加成：${it.effectSummary || '进店享用提升社交与心情'}`);
                  // 行内调价：只改单价，不动库存（整数 1..999 鲸）
                  const repriceRow = el('div', 'lf-chips v31-row-actions');
                  const priceInp = el('input', 'lf-input');
                  priceInp.type = 'number';
                  priceInp.min = '1';
                  priceInp.max = '999';
                  priceInp.step = '1';
                  priceInp.value = String(it.unitPrice);
                  priceInp.style.width = '86px';
                  const repriceBtn = el('button', 'lf-btn sm', '改价');
                  repriceBtn.type = 'button';
                  repriceBtn.addEventListener('click', () => {
                    const nextPrice = Math.round(Number(priceInp.value));
                    if (!Number.isInteger(nextPrice) || nextPrice < 1 || nextPrice > 999) {
                      msg.hidden = false;
                      msg.textContent = '改价单价必须是 1–999 之间的整数鲸。';
                      return;
                    }
                    runOp('repriceShopItem', { shopId: myShop.shopId, itemId: it.id, unitPrice: nextPrice }, repriceBtn);
                  });
                  repriceRow.append(el('span', 'lf-muted', '鲸单价'), priceInp, repriceBtn);
                  row.append(main, eff);
                  if (supported.length && !supported.includes(it.itemKind)) {
                    row.append(el('div', 'lf-note', '旧货可原样卖完、调价、减量或下架，当前业态不能补货。'));
                  }
                  const hint = it.returnable
                    ? '只退回实际未售的现货，已售部分不退。'
                    : '现备货不退实物、备料费和精力。来源不明的旧货无法保证退回，建议先卖完。';
                  const confirmRow = el('div', 'lf-chips');
                  confirmRow.hidden = true;
                  const confirm = (qty) => {
                    confirmRow.textContent = '';
                    const remove = qty === null;
                    const yes = el('button', 'lf-btn sm danger', remove ? '确认下架' : `确认减量 ${qty} 份`);
                    const no = el('button', 'lf-btn sm', '取消');
                    yes.type = no.type = 'button';
                    no.addEventListener('click', () => { confirmRow.hidden = true; confirmRow.textContent = ''; });
                    yes.addEventListener('click', () => {
                      const ids = { shopId: myShop.shopId, itemId: it.id };
                      if (remove) runOp('removeShopItem', ids, yes);
                      else runOp('upsertShopItem', { ...ids, itemName: it.itemName, itemKind: it.itemKind, stockDelta: -qty }, yes);
                    });
                    confirmRow.append(el('span', 'lf-note', hint), yes, no);
                    confirmRow.hidden = false;
                  };
                  if (it.stock > 1) {
                    const less = el('button', 'lf-btn sm', '减量');
                    const count = el('input', 'lf-input');
                    count.type = 'number';
                    count.min = '1';
                    count.max = String(it.stock - 1);
                    count.value = '1';
                    count.style.width = '68px';
                    count.setAttribute('aria-label', '减少份数');
                    less.type = 'button';
                    less.addEventListener('click', () => {
                      const qty = Number(count.value);
                      if (!Number.isInteger(qty) || qty < 1 || qty >= it.stock) {
                        msg.hidden = false;
                        msg.textContent = '请至少保留 1 份。全部撤下请用下架。';
                        return;
                      }
                      confirm(qty);
                    });
                    repriceRow.append(el('span', 'lf-muted', '减少份数'), count, less);
                  }
                  const rmBtn = el('button', 'lf-btn sm danger', '下架');
                  rmBtn.type = 'button';
                  rmBtn.addEventListener('click', () => confirm(null));
                  repriceRow.append(rmBtn);
                  row.append(repriceRow, confirmRow);
                  ownerBox.append(row);
                }
              }

              // 真实货源选择器（无自由商品名输入、无手选品质框）
              const kindLabels = {
                produce: '农副鲜产（扣储物篮库存）',
                craft: '工坊手作（扣作品仓库存）',
                drink: '茶饮特调（库存优先 / 配方现制）',
                main_meal: '正餐热菜（成品优先 / 菜谱现制）',
              };
              const shelfKinds = supported.filter(k => Object.hasOwn(kindLabels, k));

              if (shelfKinds.length) {
                if (!shelfKinds.includes(shopDraft.kind)) shopDraft.kind = shelfKinds[0];
                ownerBox.append(el('div', 'lf-subh', '上架商品（严格从真实库存或已解锁配方挑选）'));
                const upRow = el('div', 'lf-stall-post lf-shop-listing');
                const kindSel = document.createElement('select');
                kindSel.className = 'lf-select';
                for (const k of shelfKinds) {
                  const opt = document.createElement('option');
                  opt.value = k;
                  opt.textContent = kindLabels[k];
                  if (k === shopDraft.kind) opt.selected = true;
                  kindSel.append(opt);
                }

                const buildOptionsForKind = (k) => {
                  const opts = [];
                  if (k === 'produce') {
                    for (const p of (shopPickers.produce || [])) {
                      if (!p.batchKey) continue;
                      opts.push({
                        key: `inv:produce:${p.batchKey}`,
                        produceBatchKey: p.batchKey,
                        sourceMode: 'inventory',
                        label: `📦 ${p.qualityLabel ? `[${p.qualityLabel}]` : ''}${p.name}（成本 ¥${Math.round(p.unitCost)}/份 · 余${p.qty}份）`,
                        itemName: p.name,
                        quality: p.quality || '',
                        suggestedPrice: p.suggestedPrice,
                        maxStock: p.qty,
                        costHint: `只从所选「${p.qualityLabel ? `${p.qualityLabel}·` : ''}${p.name}」每份成本 ¥${Math.round(p.unitCost)} 的批次扣货。本批可供 ${p.qty} 份，数量不足不混批，下架按未售数量退回。`,
                        effectSummary: p.effectSummary,
                      });
                    }
                  } else if (k === 'craft') {
                    for (const w of (shopPickers.craft || [])) {
                      opts.push({
                        key: `inv:craft:${w.workOutputId}`,
                        sourceMode: 'inventory',
                        label: `📦 [${w.qualityLabel}] ${w.name}（余${w.count}件，扣库存 0 自有币）`,
                        itemName: w.name,
                        workOutputId: w.workOutputId,
                        quality: w.quality,
                        suggestedPrice: w.suggestedPrice,
                        maxStock: w.count,
                        costHint: `直接扣减作品仓【${w.qualityLabel}】「${w.name}」真实库存，不扣自有资金；原品质透传给买家。`,
                        effectSummary: w.effectSummary,
                      });
                    }
                  } else if (k === 'drink') {
                    for (const w of (shopPickers.drinkInventory || [])) {
                      opts.push({
                        key: `inv:drink:${w.workOutputId}`,
                        group: 'inv',
                        label: `📦 [${w.qualityLabel}] ${w.name}（余${w.count}份 · 扣作品仓 0 自有币）`,
                        itemName: w.name,
                        workOutputId: w.workOutputId,
                        quality: w.quality,
                        suggestedPrice: w.suggestedPrice,
                        maxStock: w.count,
                        costHint: `优先划扣作品仓已有【${w.qualityLabel}】「${w.name}」，0 自有资金、0 精力，下架按未售数量退回作品仓。`,
                        effectSummary: w.effectSummary,
                      });
                    }
                    for (const r of (shopPickers.drinkRecipes || [])) {
                      opts.push({
                        key: `rec:drink:${r.jobId}`,
                        group: 'rec',
                        label: `🍳 ${r.name}（现制配方 · 扣自有资金）`,
                        itemName: r.name,
                        quality: 'good',
                        suggestedPrice: r.suggestedPrice,
                        maxStock: 99,
                        costHint: `按已解锁工坊配方现制：${r.prepCostHint || '需扣自有资金与精力'}；品质随厨艺自动定档。`,
                        effectSummary: r.effectSummary,
                      });
                    }
                  } else if (k === 'main_meal') {
                    for (const m of (shopPickers.mealInventory || [])) {
                      if (!m.batchKey) continue;
                      const cost = `成本 ¥${Math.round(m.unitCost)}/份`;
                      const gains = `饱腹+${m.foodGain}、娱乐+${m.funGain}`;
                      opts.push({
                        key: `inv:meal:${m.batchKey}`,
                        mealBatchKey: m.batchKey,
                        group: 'inv',
                        label: `📦 ${cost} · 余${m.qty}份 [${m.qualityLabel}] ${m.name}（${gains}）`,
                        itemName: m.name,
                        quality: m.quality,
                        suggestedPrice: m.suggestedPrice,
                        maxStock: m.qty,
                        costHint: `「${m.qualityLabel}·${m.name}」本批制作${cost}，可供 ${m.qty} 份（成品${gains}）。上架只扣本批成品，不再扣钱。单价是每份售价（鲸），下架只退未售份数。`,
                        effectSummary: m.effectSummary,
                      });
                    }
                    for (const r of (shopPickers.mealRecipes || [])) {
                      opts.push({
                        key: `rec:meal:${r.recipeId}`,
                        group: 'rec',
                        label: `🍳 ${r.name}（${r.tier === 'feast' ? '盛宴' : r.tier === 'chef' ? '功夫菜' : '简餐'} · 现制扣自有资金）`,
                        itemName: r.name,
                        quality: 'good',
                        suggestedPrice: r.suggestedPrice,
                        maxStock: 99,
                        costHint: `按已解锁菜谱现备出餐：${r.prepCostHint || '需扣自有资金与精力'}；品质随厨艺自动定档。`,
                        effectSummary: r.effectSummary,
                      });
                    }
                  }
                  return opts;
                };

                const sourceSel = document.createElement('select');
                sourceSel.className = 'lf-select';
                sourceSel.setAttribute('data-shop-source-picker', '1');
                const itPrice = document.createElement('input');
                itPrice.type = 'number';
                itPrice.className = 'lf-input';
                itPrice.style.maxWidth = '92px';
                itPrice.placeholder = '单价(鲸)';
                itPrice.value = shopDraft.price;
                const itStock = document.createElement('input');
                itStock.type = 'number';
                itStock.className = 'lf-input';
                itStock.style.maxWidth = '80px';
                itStock.placeholder = '份数';
                itStock.value = shopDraft.stock;
                const addItBtn = el('button', 'lf-btn primary', '上架小店商品');
                addItBtn.type = 'button';
                const previewBox = el('div', 'lf-note', '');
                previewBox.style.marginTop = '6px';

                let currentOpts = [];
                const useShop = el('button', 'lf-btn sm', '使用建议值');
                useShop.type = 'button';
                const previewShop = () => {
                  const picked = currentOpts.find(o => o.key === sourceSel.value);
                  if (!picked) return;
                  useShop.disabled = !validListing(picked.suggestedPrice, Math.min(3, picked.maxStock));
                  const batch = picked.produceBatchKey || picked.mealBatchKey || picked.workOutputId || '按配方现备';
                  previewBox.textContent = `批次 ${batch} · 单价 ${itPrice.value || '待填'} 鲸 · ${itStock.value || '待填'} 份。📦 货源口径：${picked.costHint}\n✨ 买家加成：${picked.effectSummary || '未提供'}`;
                };
                useShop.addEventListener('click', () => {
                  const picked = currentOpts.find(o => o.key === sourceSel.value);
                  if (!picked) return;
                  shopDraft.price = itPrice.value = String(picked.suggestedPrice);
                  shopDraft.stock = itStock.value = String(Math.min(3, picked.maxStock));
                  previewShop();
                });
                const syncSourceOptions = (resetDraft) => {
                  useShop.disabled = true;
                  currentOpts = buildOptionsForKind(shopDraft.kind);
                  sourceSel.innerHTML = '';
                  if (!currentOpts.length) {
                    const emptyOpt = document.createElement('option');
                    emptyOpt.value = '';
                    emptyOpt.textContent = shopDraft.kind === 'produce'
                      ? '储物篮暂无自产农牧货（请先种菜或养殖收获）'
                      : shopDraft.kind === 'craft'
                        ? '作品仓暂无可售手作（请先在七大工坊制作）'
                        : '暂无可用库存或已解锁配方';
                    sourceSel.append(emptyOpt);
                    addItBtn.disabled = true;
                    previewBox.textContent = '提示：只允许从真实库存或已解锁配方挑选上架，不能凭空手填商品名称。';
                    return;
                  }
                  addItBtn.disabled = false;
                  const invOpts = currentOpts.filter((o) => !o.group || o.group === 'inv');
                  const recOpts = currentOpts.filter((o) => o.group === 'rec');
                  if (invOpts.length && recOpts.length) {
                    const g1 = document.createElement('optgroup');
                    g1.label = '📦 消耗自家现有库存（0 自有币）';
                    for (const o of invOpts) {
                      const opt = document.createElement('option');
                      opt.value = o.key;
                      opt.textContent = o.label;
                      g1.append(opt);
                    }
                    const g2 = document.createElement('optgroup');
                    g2.label = '🍳 按已解锁配方现制（扣自有资金+精力）';
                    for (const o of recOpts) {
                      const opt = document.createElement('option');
                      opt.value = o.key;
                      opt.textContent = o.label;
                      g2.append(opt);
                    }
                    sourceSel.append(g1, g2);
                  } else {
                    for (const o of currentOpts) {
                      const opt = document.createElement('option');
                      opt.value = o.key;
                      opt.textContent = o.label;
                      sourceSel.append(opt);
                    }
                  }
                  if (!currentOpts.some((o) => o.key === shopDraft.choiceKey)) {
                    const expiredMeal = shopDraft.kind === 'main_meal' && shopDraft.choiceKey.startsWith('inv:meal:');
                    if (shopDraft.choiceKey) {
                      const expired = el('option', null, '原批次已用完或发生变化，请重新选批');
                      expired.value = '';
                      expired.disabled = true;
                      sourceSel.append(expired);
                      sourceSel.value = '';
                      addItBtn.disabled = true;
                      previewBox.textContent = expiredMeal
                        ? '请重新选择成品菜批次。'
                        : '请重新选择可用货源。';
                      return;
                    }
                    shopDraft.choiceKey = currentOpts[0].key;
                    resetDraft = true;
                  }
                  sourceSel.value = shopDraft.choiceKey;
                  if (resetDraft) {
                    shopDraft.price = itPrice.value = '';
                    shopDraft.stock = itStock.value = '';
                  }
                  previewShop();
                };

                kindSel.addEventListener('change', () => {
                  shopDraft.kind = kindSel.value;
                  shopDraft.choiceKey = '';
                  syncSourceOptions(true);
                });
                sourceSel.addEventListener('change', () => {
                  shopDraft.choiceKey = sourceSel.value;
                  syncSourceOptions(true);
                });
                itPrice.addEventListener('input', () => { shopDraft.price = itPrice.value; previewShop(); });
                itStock.addEventListener('input', () => { shopDraft.stock = itStock.value; previewShop(); });
                syncSourceOptions(false);

                addItBtn.addEventListener('click', () => {
                  const picked = currentOpts.find((o) => o.key === sourceSel.value);
                  if (!picked) return;
                  const unitPrice = Number(itPrice.value), stock = Number(itStock.value);
                  if (!validListing(unitPrice, stock) || stock > picked.maxStock) {
                    previewBox.textContent = stock > picked.maxStock ? '数量超过所选批次库存。' : listingError;
                    return;
                  }
                  const resolvedSourceMode = picked.sourceMode || (picked.group === 'rec' ? 'recipe' : 'inventory');
                  runOp('upsertShopItem', {
                    ...shelf,
                    itemName: picked.itemName,
                    itemKind: shopDraft.kind,
                    quality: picked.quality,
                    sourceMode: resolvedSourceMode,
                    ...(picked.produceBatchKey ? { produceBatchKey: picked.produceBatchKey } : {}),
                    ...(picked.mealBatchKey ? { mealBatchKey: picked.mealBatchKey } : {}),
                    ...(picked.workOutputId && resolvedSourceMode !== 'recipe' ? { workOutputId: picked.workOutputId } : {}),
                    unitPrice, stock,
                  }, addItBtn);
                });
                const priceLabel = el('label', null, '单价（鲸）');
                priceLabel.append(itPrice);
                const stockLabel = el('label', null, '数量');
                stockLabel.append(itStock);
                upRow.append(kindSel, sourceSel, priceLabel, stockLabel, useShop, addItBtn);
                ownerBox.append(upRow, previewBox);
              }

              // Live House / 小酒馆专属演出排期与驻唱招募卡片
              if (supported.includes('lounge_ticket')) {
                ownerBox.append(el('div', 'lf-subh', '🎤 Live House / 小酒馆 · 演出排期与驻唱招募'));
                const mySkill = Number(shopPickers.myMusicSkill || 0);
                const selfTierTxt = mySkill >= 60 ? '臻品现场（4h夜色余韵）' : mySkill >= 30 ? '精品现场（3.5h夜色余韵）' : '良品现场（3h夜色余韵）';
                ownerBox.append(el('p', 'lf-muted', `当前自家音乐/舞台功底：${mySkill}（自演预计规格：${selfTierTxt}；招募其他桌宠按其真实音乐功底定档并可享门票分账）。`));

                const gigRow = el('div', 'lf-stall-post');
                const gigModeSel = document.createElement('select');
                gigModeSel.className = 'lf-select';
                for (const [mv, ml] of [['self', '自己上台自演（直接排期卖票）'], ['recruit', '招募全服别的鱼驻唱（托管出场费）']]) {
                  const o = document.createElement('option');
                  o.value = mv;
                  o.textContent = ml;
                  if (mv === shopDraft.gigMode) o.selected = true;
                  gigModeSel.append(o);
                }
                const genreSel = document.createElement('select');
                genreSel.className = 'lf-select';
                if (!shopDraft.genre) shopDraft.genre = shopGigGenres[0];
                for (const gr of shopGigGenres) {
                  const o = document.createElement('option');
                  o.value = gr;
                  o.textContent = gr;
                  if (gr === shopDraft.genre) o.selected = true;
                  genreSel.append(o);
                }
                const themeInp = document.createElement('input');
                themeInp.className = 'lf-input';
                themeInp.placeholder = '演出主题（如：秋夜黑胶独奏）';
                themeInp.value = shopDraft.theme;
                const tPriceInp = document.createElement('input');
                tPriceInp.type = 'number';
                tPriceInp.className = 'lf-input';
                tPriceInp.style.maxWidth = '86px';
                tPriceInp.placeholder = '票价(鲸)';
                tPriceInp.value = shopDraft.ticketPrice;
                const seatsInp = document.createElement('input');
                seatsInp.type = 'number';
                seatsInp.className = 'lf-input';
                seatsInp.style.maxWidth = '76px';
                seatsInp.placeholder = '席位';
                seatsInp.value = shopDraft.seatCount;

                const recRow = el('div', 'lf-stall-post');
                const minMusInp = document.createElement('input');
                minMusInp.type = 'number';
                minMusInp.className = 'lf-input';
                minMusInp.style.maxWidth = '115px';
                minMusInp.placeholder = '音乐门槛(0-100)';
                minMusInp.value = shopDraft.minMusic;
                const feeInp = document.createElement('input');
                feeInp.type = 'number';
                feeInp.className = 'lf-input';
                feeInp.style.maxWidth = '110px';
                feeInp.placeholder = '出场费(鲸)';
                feeInp.value = shopDraft.feeWhale;
                const shareInp = document.createElement('input');
                shareInp.type = 'number';
                shareInp.className = 'lf-input';
                shareInp.style.maxWidth = '110px';
                shareInp.placeholder = '分成(0-50%)';
                shareInp.min = '0'; shareInp.max = '50'; shareInp.step = '0.01';
                shareInp.value = shopDraft.revSharePct;
                recRow.append(el('span', 'lf-muted', '驻唱条件：'), minMusInp, feeInp, shareInp);
                recRow.hidden = shopDraft.gigMode !== 'recruit';

                const gigBtn = el('button', 'lf-btn primary', shopDraft.gigMode === 'recruit' ? '发布驻唱招募令' : '排期自演并挂票');
                gigBtn.type = 'button';
                gigModeSel.addEventListener('change', () => {
                  shopDraft.gigMode = gigModeSel.value;
                  recRow.hidden = shopDraft.gigMode !== 'recruit';
                  gigBtn.textContent = shopDraft.gigMode === 'recruit' ? '发布驻唱招募令' : '排期自演并挂票';
                });
                genreSel.addEventListener('change', () => { shopDraft.genre = genreSel.value; });
                themeInp.addEventListener('input', () => { shopDraft.theme = themeInp.value; });
                tPriceInp.addEventListener('input', () => { shopDraft.ticketPrice = tPriceInp.value; });
                seatsInp.addEventListener('input', () => { shopDraft.seatCount = seatsInp.value; });
                minMusInp.addEventListener('input', () => { shopDraft.minMusic = minMusInp.value; });
                feeInp.addEventListener('input', () => { shopDraft.feeWhale = feeInp.value; });
                shareInp.addEventListener('input', () => { shopDraft.revSharePct = shareInp.value; });
                gigBtn.addEventListener('click', () => {
                  const share = shareInp.value.trim();
                  if (gigModeSel.value === 'recruit' && (!/^\d+(?:\.\d{1,2})?$/.test(share) || Number(share) > 50)) {
                    opErr = true;
                    opMsg = '分成须为 0 至 50%，最多两位小数。';
                    render(lastSnap);
                    return;
                  }
                  const themeVal = themeInp.value.trim() || `${genreSel.value}之夜`;
                  runOp('createShopGig', {
                    shopId: myShop.shopId,
                    mode: gigModeSel.value,
                    genre: genreSel.value,
                    theme: themeVal,
                    price: Math.max(1, Number(tPriceInp.value) || 20),
                    seatCount: Math.max(1, Math.min(30, Number(seatsInp.value) || 6)),
                    ...(gigModeSel.value === 'recruit' ? {
                      minMusicLevel: Math.max(0, Math.min(100, Number(minMusInp.value) || 0)),
                      feeWhale: Math.max(0, Math.min(200, Number(feeInp.value) || 0)),
                      revShareBps: Math.round(Number(share) * 100),
                    } : {}),
                  }, gigBtn);
                });
                gigRow.append(gigModeSel, genreSel, themeInp, tPriceInp, seatsInp, gigBtn);
                ownerBox.append(gigRow, recRow);
              }

              if (myShop.shopType === 'jazz_livehouse' || myShop.shopType === 'cozy_bar') {
                const myGigs = shopGigs.filter((g) => g.shopId === myShop.shopId);
                for (const g of myGigs) {
                  const gRow = el('div', 'lf-row');
                  if (g.status === 'recruiting') {
                    gRow.append(
                      el('div', 'lf-row-main', `[招募中] 《${g.theme}》[${g.genre}] · 门槛≥${g.minMusicLevel} · 出场 ${g.feeWhale} 鲸 + 门票 ${percent(qBpsRate(g.revShareBps))} 分成`),
                      el('div', 'lf-muted', `票价 ${g.ticketPrice} 鲸 × ${g.seatCount} 席（等待全服歌手应征）`),
                    );
                    const cBtn = el('button', 'lf-btn sm danger', '撤回招募（退费）');
                    cBtn.type = 'button';
                    cBtn.addEventListener('click', () => runOp('cancelShopGig', { gigId: g.id }, cBtn));
                    gRow.append(cBtn);
                  } else {
                    gRow.append(
                      el('div', 'lf-row-main', `[已排期] 《${g.theme}》[${g.genre}] · 演出：${g.performerName || myShop.name}`),
                      el('div', 'lf-muted', `余票 ${g.remainingSeats}/${g.seatCount}（${g.ticketPrice} 鲸/张）`),
                    );
                  }
                  ownerBox.append(gRow);
                }
              }
            }
            shopCard.append(ownerBox);
          } else {
            shopCard.append(el('p', 'lf-muted', '「田园与小店扩展包」当前未启用（或处于冬眠停业），开启后可经营自家小店；已开设的店铺历史星级与熟客印章会完整保留。'));
          }
          }

          // 全服 Live House 驻唱招募榜（只读）
          const publicRecruits = shopGigs.filter((g) => g.status === 'recruiting');
          if (shopBrowse.viewMode === 'gigs' && publicRecruits.length) {
            shopCard.append(headingWithHelp('h3', `🎵 全服 Live House 驻唱招募榜（只读 · ${publicRecruits.length} 条）`, 'career_live_house', modal));
            for (const g of publicRecruits) {
              const gRow = el('div', 'lf-row');
              gRow.append(
                el('div', 'lf-row-main', `「${g.shopName}」《${g.theme}》[${g.genre}] · 门槛音乐≥${g.minMusicLevel} · 出场费 ${g.feeWhale} 鲸 + 售票 ${percent(qBpsRate(g.revShareBps))} 分成`),
                el('div', 'lf-muted', `店主：${g.ownerName} · 门票 ${g.ticketPrice} 鲸×${g.seatCount} 席 · 对话中对肥鱼说「去应征 ${g.shopName} 的驻唱（驻唱编号 ${g.id}）」即可`),
              );
              shopCard.append(gRow);
            }
          }

          if (shopBrowse.viewMode === 'street') {
          const townShops = Array.isArray(d.townShops) ? d.townShops : [];
          const shopTowns = Array.isArray(d.shopTowns) ? d.shopTowns : [];
          const currentTownId = String(d.currentTownId || '').trim();
          const currentTownName = String(d.currentTownName || '').trim();
          const shopLoading = Boolean(d.townShopsLoading);
          const shopErr = String(d.townShopsError || '').trim();
          const shopUpdatedAt = d.townShopsUpdatedAt ? fmtLocal(d.townShopsUpdatedAt, 'mdhm') : '尚未成功拉取';

          if (shopLoading) {
            shopCard.append(el('div', 'lf-note', '⏳ 正在从总服拉取全服小店目录……下方现有列表先保留显示，拉取完成后自动刷新。'));
          }
          if (shopErr) {
            shopCard.append(el('div', 'lf-feedback err', `⚠ 店铺目录刷新失败：${shopErr}（下方是上次成功拉取的缓存，非实时最新数据；可点右上角「刷新小店与演出目录」重试）`));
          }
          shopCard.append(el('div', 'lf-muted', `目录范围：全服跨城（本城优先）· 上次成功拉取：${shopUpdatedAt}${d.townShopsTotal ? ` · 全服营业约 ${d.townShopsTotal} 家` : ''}`));
          if (d.myShopTownNotice) {
            shopCard.append(el('div', 'lf-note', `自家店城市同步：${d.myShopTownNotice}`));
          }

          const townFacetMap = new Map();
          for (const t of shopTowns) {
            if (t && t.townId) townFacetMap.set(String(t.townId), { townId: String(t.townId), townName: String(t.townName || t.townId), count: Number(t.count) || 0 });
          }
          for (const sp of townShops) {
            const tid = String(sp.townId || '').trim();
            if (tid && !townFacetMap.has(tid)) {
              townFacetMap.set(tid, { townId: tid, townName: String(sp.townName || tid), count: 0 });
            }
          }
          if (currentTownId && !townFacetMap.has(currentTownId)) {
            townFacetMap.set(currentTownId, { townId: currentTownId, townName: currentTownName || currentTownId, count: 0 });
          }
          const cityFilters = [{ key: 'all', label: `全部城市（${townShops.length}）` }];
          if (currentTownId) {
            const localCount = townShops.filter((sp) => String(sp.townId || '') === currentTownId).length;
            cityFilters.push({ key: 'current', label: `本城·${currentTownName || currentTownId}（${localCount}）` });
          }
          const otherTownFacets = [...townFacetMap.values()]
            .filter((t) => t.townId !== currentTownId)
            .sort((a, b) => (b.count - a.count) || String(a.townName).localeCompare(String(b.townName), 'zh'));
          for (const t of otherTownFacets) {
            const cnt = townShops.filter((sp) => String(sp.townId || '') === t.townId).length;
            cityFilters.push({ key: t.townId, label: `${t.townName}（${cnt || t.count}）` });
          }
          if (shopBrowse.cityFilter !== 'all' && shopBrowse.cityFilter !== 'current' && !townFacetMap.has(shopBrowse.cityFilter)) {
            shopBrowse.cityFilter = 'all';
          }
          shopCard.append(el('h3', null, `城邦在营业小店只读览（当前显示筛选结果 / 缓存共 ${townShops.length} 家）`));
          // 1) 6 大业态彩色图例筛选条
          const typeFilterRow = el('div', 'lf-chips');
          typeFilterRow.style.marginBottom = '6px';
          const typeFilterOpts = [
            { key: 'all', label: `全部业态（${townShops.length}）` },
            ...Object.entries(SHOP_TYPE_META).map(([k, tm]) => ({
              key: k,
              label: `${tm.icon} ${tm.label}（${townShops.filter((sp) => sp.shopType === k).length}）`,
            })),
          ];
          for (const tf of typeFilterOpts) {
            const on = shopBrowse.typeFilter === tf.key;
            const btn = el('button', on ? 'lf-btn sm primary' : 'lf-btn sm', tf.label);
            btn.type = 'button';
            if (tf.key !== 'all') {
              btn.style.borderColor = `var(--shop-${tf.key}-accent, var(--border-soft))`;
              if (!on) btn.style.background = `var(--shop-${tf.key}-bg, var(--bg-card))`;
            }
            btn.addEventListener('click', () => { shopBrowse.typeFilter = tf.key; render(d); });
            typeFilterRow.append(btn);
          }
          shopCard.append(typeFilterRow);

          // 2) 城市分面筛选条（保留 v3.9.5 契约）
          const filterRow = el('div', 'lf-chips');
          filterRow.style.marginBottom = '6px';
          for (const f of cityFilters) {
            const on = shopBrowse.cityFilter === f.key;
            const btn = el('button', on ? 'lf-btn sm primary' : 'lf-btn sm', f.label);
            btn.type = 'button';
            btn.addEventListener('click', () => {
              shopBrowse.cityFilter = f.key;
              render(d);
            });
            filterRow.append(btn);
          }
          shopCard.append(filterRow);

          // 3) 品质与商品种类次级筛选条
          const subFilterRow = el('div', 'lf-chips');
          subFilterRow.style.marginBottom = '6px';
          for (const [qk, ql] of [['all', '品质:全部'], ['fine', '含精品+'], ['exquisite', '含臻品']]) {
            const btn = el('button', shopBrowse.qualityFilter === qk ? 'lf-btn sm primary' : 'lf-btn sm', ql);
            btn.type = 'button';
            btn.addEventListener('click', () => { shopBrowse.qualityFilter = qk; render(d); });
            subFilterRow.append(btn);
          }
          for (const [kk, kl] of [['all', '品类:全部'], ['produce', '鲜产'], ['drink', '饮品'], ['main_meal', '正餐'], ['craft', '手作'], ['lounge_ticket', '演出票']]) {
            const btn = el('button', shopBrowse.kindFilter === kk ? 'lf-btn sm primary' : 'lf-btn sm', kl);
            btn.type = 'button';
            btn.addEventListener('click', () => { shopBrowse.kindFilter = kk; render(d); });
            subFilterRow.append(btn);
          }
          shopCard.append(subFilterRow);

          const normShopQ = (q) => (q === 'masterwork' || q === 'exquisite') ? 'exquisite' : (q === 'fine' ? 'fine' : (q === 'good' ? 'good' : 'common'));
          const shownShops = townShops.filter((sp) => {
            if (shopBrowse.cityFilter !== 'all') {
              const okCity = shopBrowse.cityFilter === 'current'
                ? String(sp.townId || '') === currentTownId
                : String(sp.townId || '') === shopBrowse.cityFilter;
              if (!okCity) return false;
            }
            if (shopBrowse.typeFilter !== 'all' && sp.shopType !== shopBrowse.typeFilter) return false;
            const items = Array.isArray(sp.items) ? sp.items : [];
            if (shopBrowse.qualityFilter === 'exquisite' && !items.some((it) => normShopQ(it.quality) === 'exquisite')) return false;
            if (shopBrowse.qualityFilter === 'fine' && !items.some((it) => normShopQ(it.quality) === 'fine' || normShopQ(it.quality) === 'exquisite')) return false;
            if (shopBrowse.kindFilter !== 'all' && !items.some((it) => String(it.itemKind || '') === shopBrowse.kindFilter)) return false;
            return true;
          });
          shopCard.append(el('div', 'lf-muted', `筛选命中 ${shownShops.length} 家（缓存总计 ${townShops.length} 家）`));

          if (!shownShops.length) {
            shopCard.append(el('p', 'lf-muted', isMarketConnected
              ? (townShops.length ? '当前筛选下暂无小店，切回「全部城市 / 全部业态」看看其它城邦的店。' : '暂无营业中的街坊小店，可点击「刷新小店与演出目录」拉取最新状态。')
              : '连接总服并启用鲸联储后可浏览全服鱼的小店。'));
          } else {
            const typeDefById = {};
            for (const def of shopCatalog) typeDefById[def.id] = def;
            const shopGrid = el('div', 'v310-shop-grid');
            const qMap = { masterwork: '臻品', exquisite: '臻品', fine: '精品', good: '良品', normal: '普通', common: '普通' };
            const qRank = { exquisite: 4, fine: 3, good: 2, common: 1 };
            const copyText = (txt, btn) => {
              try { if (navigator?.clipboard?.writeText) navigator.clipboard.writeText(txt); } catch {}
              const prev = btn.textContent;
              btn.textContent = `已复制`;
              setTimeout(() => { btn.textContent = prev; }, 1200);
            };
            for (const sp of shownShops) {
              const card = el('div', 'v310-shop-card');
              card.setAttribute('data-shop-id', String(sp.id || ''));
              const def = typeDefById[sp.shopType] || {};
              const tm = SHOP_TYPE_META[sp.shopType] || { icon: '🏪', label: sp.shopTypeName || sp.shopType, tier: def.tierLabel || 'L1' };
              const tierTxt = def.tierLabel || tm.tier || 'L1';
              const stampBadge = sp.isRegular ? `🏅老熟客(${sp.myStampCount}次)` : `集章 ${sp.myStampCount || 0}/3`;
              const cityTxt = String(sp.townName || sp.townId || '未知城市');
              const isLocal = currentTownId && String(sp.townId || '') === currentTownId;
              const head = el('div', 'v310-shop-head');
              head.style.setProperty?.('--shop-accent', `var(--shop-${sp.shopType}-accent, var(--action-farm))`);
              head.style.setProperty?.('--shop-bg', `var(--shop-${sp.shopType}-bg, var(--bg-subtle))`);
              head.style.borderLeftColor = `var(--shop-${sp.shopType}-accent, var(--action-farm))`;
              const titleRow = el('div', 'v310-shop-title-row');
              titleRow.append(el('span', 'v310-shop-name', `${tm.icon} 「${sp.name}」【${cityTxt}${isLocal ? '·本城' : ''}】`));
              const copyShopBtn = el('button', 'v310-copy-id', '📋 复制店号');
              copyShopBtn.type = 'button';
              copyShopBtn.title = `复制小店编号：${sp.id}`;
              copyShopBtn.addEventListener('click', () => copyText(String(sp.id || ''), copyShopBtn));
              titleRow.append(copyShopBtn);
              head.append(titleRow, el('div', 'lf-muted', `[${tierTxt}·${sp.shopTypeName || tm.label}] · ${sp.starRating}★ · ${stampBadge} · 店主 ${sp.ownerName || '未公开'}`));
              card.append(head);

              const itemList = el('div', 'v310-shop-items');
              const rawItems = Array.isArray(sp.items) ? [...sp.items] : [];
              rawItems.sort((a, b) => (qRank[normShopQ(b.quality)] || 0) - (qRank[normShopQ(a.quality)] || 0));
              if (!rawItems.length) {
                itemList.append(el('div', 'lf-muted', '暂无上架商品'));
              } else {
                const isExpanded = shopBrowse.expandedShops.has(sp.id);
                const visibleItems = isExpanded ? rawItems : rawItems.slice(0, 3);
                for (const it of visibleItems) {
                  const nq = normShopQ(it.quality);
                  const row = el('div', `v310-item-row q-${nq}`);
                  row.setAttribute('data-item-id', String(it.id || ''));
                  const top = el('div', 'v310-item-top');
                  const left = el('span', null);
                  left.append(el('span', `lf-q-pill ${nq}`, qMap[it.quality] || '良品'), document.createTextNode(` 「${it.itemName}」`));
                  const right = el('span', null);
                  right.append(el('strong', null, `${it.unitPrice}鲸`), document.createTextNode(` ×${it.stock} `));
                  const copyItBtn = el('button', 'v310-copy-id', '📋 编号');
                  copyItBtn.type = 'button';
                  copyItBtn.title = `id:${it.id}`;
                  copyItBtn.addEventListener('click', () => copyText(String(it.id || ''), copyItBtn));
                  right.append(copyItBtn);
                  top.append(left, right);
                  row.append(top, el('div', 'v310-item-fx', `✨ ${it.effectSummary || '提升社交与好心情'}`));
                  itemList.append(row);
                }
                if (rawItems.length > 3) {
                  const moreBtn = el('button', 'lf-btn sm', isExpanded ? '收起商品列表 ▴' : `展开其余 ${rawItems.length - 3} 件商品 ▾`);
                  moreBtn.type = 'button';
                  moreBtn.addEventListener('click', () => {
                    if (shopBrowse.expandedShops.has(sp.id)) shopBrowse.expandedShops.delete(sp.id);
                    else shopBrowse.expandedShops.add(sp.id);
                    render(d);
                  });
                  itemList.append(moreBtn);
                }
              }
              card.append(itemList);
              shopGrid.append(card);
            }
            shopCard.append(shopGrid);
          }
          }
          shopCard.append(el('p', 'lf-note-line', '街坊小店与驻唱招募仅供查看；跨鱼消费与驻唱由桌宠在对话中自主前往（对桌宠说「去小店逛逛」或「去应征驻唱」即可）。'));
          shopSec.append(shopCard);

          // 农牧场已正式迁入「家园 → 农牧场」
          renderPanelFooter(wrap, d, lang);
          festivalReader.restore(landOnKitchen);
          landOnKitchen = false;
          restorePanelState(wrap, preserved);
        };

        const refreshFailed = (error) => {
          if (!alive || !mountGuard.isActive()) return;
          msg.hidden = false;
          const pending = error?.errorCode === 'COURSE_SAVE_PENDING' || /工资仍待保存/.test(error?.message || '');
          msg.textContent = pending ? '到点结算待保存，请稍后重新读取。'
            : lastSnap ? '职业资料暂未同步，保留上次数据。' : '职业资料暂未载入。';
          const retry = el('button', 'lf-btn sm', '重新读取');
          retry.type = 'button';
          retry.addEventListener('click', () => {
            if (retry.disabled) return;
            retry.disabled = true;
            ctx.invoke('snapshot', pending ? [] : [{ passive: true }]).then(render).catch(refreshFailed);
          });
          msg.append(retry);
        };
        let careerTabEpoch = 0;
        const isCareerHidden = () => typeof document !== 'undefined' && Boolean(document.hidden);
        const isValidCareerSnap = (d) => Boolean(
          !isErrorPayload(d) && !d.workOnly && !d.activityOnly && !d.courseOnly
          && (!lastSnap || hasCompleteCoreActivityKeys(d))
          && (d.career || d.jobsSummary || (d.vitals && d.money)),
        );
        // 空闲时复用同一只 20 秒计时器。仅当工作摘要改变才读本地完整快照；错误包/隐藏/切页严禁写 DOM。
        const jobsVisible = () => subTab === 'jobs' && alive && mountGuard.isActive() && !isCareerHidden();
        const readCareer = async () => {
          const myTabEpoch = careerTabEpoch;
          const mySubTab = subTab;
          if (subTab !== 'jobs') {
            if (isCareerHidden()) return;
            const res = await ctx.invoke('snapshot', [{ passive: true }]);
            if (!alive || !mountGuard.isActive() || isCareerHidden() || myTabEpoch !== careerTabEpoch || subTab !== mySubTab) return;
            return res;
          }
          if (!jobsVisible()) return;
          if (academyOpened.size && lastSnap?.careerAcademySnapshot?.enabled) {
            const res = await ctx.invoke('snapshot', [{ passive: true }]);
            if (!alive || !mountGuard.isActive() || isCareerHidden() || myTabEpoch !== careerTabEpoch || subTab !== mySubTab) return;
            return res;
          }
          const previous = lastSnap;
          const stillSame = () => jobsVisible() && myTabEpoch === careerTabEpoch && lastSnap === previous;
          const valid = d => stillSame() && !isErrorPayload(d) && isFreshSnapshot(d, previous);
          const peek = await ctx.invoke('snapshot', [{ passive: true, workOnly: true }]);
          if (!stillSame()) return;
          if (isErrorPayload(peek)) { refreshFailed(peek); return; }
          if (!valid(peek)) return;
          const actChanged = hasActivityPayload(peek) && activeSigOf(peek) !== activeSigOf(previous);
          const workChanged = !peek.workOnly || peek.workKey !== previous.workKey;
          if (!workChanged && !actChanged) return;
          const fresh = peek.workOnly ? await ctx.invoke('snapshot', [{ passive: true }]) : peek;
          if (!stillSame()) return;
          if (!isValidCareerSnap(fresh)) { refreshFailed(fresh); return; }
          if (valid(fresh)) render(fresh);
        };
        pulseCareer = bindLiveTicker(ctx, headerSlot, () => lastSnap, (fresh) => {
          if (isCareerHidden()) return false;
          if (isFullPanelSnap(fresh) && isValidCareerSnap(fresh)) {
            if (lastSnap && !isFreshSnapshot(fresh, lastSnap)) return false;
            render(fresh);
            return true;
          }
          const myTabEpoch = careerTabEpoch;
          return ctx.invoke('snapshot', [{ passive: true }]).then((d) => {
            if (!alive || !mountGuard.isActive() || isCareerHidden() || myTabEpoch !== careerTabEpoch || !isValidCareerSnap(d)) return false;
            if (lastSnap && !isFreshSnapshot(d, lastSnap)) return false;
            render(d);
            return true;
          }).catch((e) => {
            if (alive && mountGuard.isActive() && !isCareerHidden() && myTabEpoch === careerTabEpoch) refreshFailed(e);
            return false;
          });
        }, {
          active: () => (subTab === 'workbenches' && studioTab === 'cooking' && !!lastSnap?.career?.festivalAtlas)
            || (subTab === 'jobs' && !!lastSnap)
            || ((subTab === 'stalls' || subTab === 'ad_plaza' || subTab === 'shop') && !!lastSnap),
          read: readCareer,
          failed: refreshFailed,
          sync: (fresh, current) => {
            if (isCareerHidden() || isErrorPayload(fresh)) return;
            if (subTab === 'jobs' && fresh?.workKey && current.workKey !== fresh.workKey && isValidCareerSnap(fresh)) return render(fresh);
            if ((subTab === 'stalls' || subTab === 'ad_plaza' || subTab === 'shop')
              && fresh?.panelCacheRev && current.panelCacheRev !== fresh.panelCacheRev && isValidCareerSnap(fresh)) return render(fresh);
            if (subTab === 'jobs' && current?.careerAcademySnapshot?.enabled) {
              if (!fresh?.careerAcademySnapshot || !fresh?.uiV2) return refreshFailed();
              if (!fresh.careerAcademySnapshot.enabled) return render(fresh);
              current.careerAcademySnapshot = fresh.careerAcademySnapshot;
              current.uiV2.modSlotCards = fresh.uiV2.modSlotCards;
              renderAcademy(fresh);
              msg.hidden = true;
              return;
            }
            const atlas = fresh?.career?.festivalAtlas;
            if (atlas && JSON.stringify(atlas) !== JSON.stringify(current?.career?.festivalAtlas) && isValidCareerSnap(fresh)) render(fresh);
          },
        });
        const onCareerVis = () => {
          if (!alive || !mountGuard.isActive()) return;
          if (isCareerHidden()) careerTabEpoch += 1;
        };
        if (typeof document !== 'undefined' && typeof document.addEventListener === 'function') {
          document.addEventListener('visibilitychange', onCareerVis);
        }
        mountGuard.onCleanup(() => {
          alive = false;
          careerTabEpoch += 1;
          if (typeof document !== 'undefined' && typeof document.removeEventListener === 'function') {
            document.removeEventListener('visibilitychange', onCareerVis);
          }
          workPrices?.disconnect();
          shiftPrices?.disconnect();
          pulseCareer.dispose?.();
          hoverTip.destroy();
          modal.destroy();
        });

        await ctx.invoke('snapshot').then(render).catch(refreshFailed);
        return () => { festivalReader.save(); mountGuard.dispose(); };
      },
    },

    /* ==================================================================
     * 4. 成长（growth）—— 学识与报班 | 家庭账本 | 手账与作品 | 社交与旅行 | [爱好与赛事]
     * ================================================================== */
    growth: {
      async mount(ctx) {
        const lang = ctx.language === 'en' ? 'en' : 'zh';
        const wrap = el('div', 'lf');
        const msg = el('p', 'lf-muted', t(lang, 'loading'));
        wrap.append(msg);
        ctx.root.innerHTML = '';
        ctx.root.append(wrap);
        ensureStyle(ctx.root);

        const mountGuard = createMountGuard(ctx);
        const modal = createViewerModal(wrap);
        const navInit = consumePanelNavIntent('growth', ctx);
        let subTab = (navInit.subTab && PANEL_VALID_GROWTH_SUBS.has(navInit.subTab)) ? navInit.subTab : 'knowledge';
        let renderedTab = subTab, tabEpoch = 0;
        let courseListOpen = false;
        let ledgerRange = 'all';
        let ledgerCurrency = 'rmb';
        let ledgerTripScope = 'all';
        let diaryScope = 'all';
        let activeDate = '';
        let artPhotoPage = 1;
        let lastSnap = null;
        let giftMsg = '';
        let giftBusy = false, giftAmount = '50', giftNote = '';
        let alive = true;

        const headerSlot = el('div', null);
        const growthSub = el('p', 'lf-sub', '学识与报班、家庭账本、手账作品、社交与旅行。');
        const subBar = el('div', 'lf-sub-bar');
        const subCapSlot = el('div', null);
        const helpBtnSlot = el('div', null);
        subBar.append(subCapSlot, helpBtnSlot);
        const knowSec = el('div', 'lf-subpanel');
        const ledgerSec = el('div', 'lf-subpanel');
        const journalSec = el('div', 'lf-subpanel');
        const socialSec = el('div', 'lf-subpanel');
        const hobbySec = el('div', 'lf-subpanel');
        wrap.append(headerSlot, growthSub, subBar, knowSec, ledgerSec, journalSec, socialSec, hobbySec);

        const navigateFromGrowth = (targetPanel, targetSubTab, targetStudioTab) => {
          if (targetPanel === 'growth' && targetSubTab) {
            clearPendingNavIntent();
            if (PANEL_VALID_GROWTH_SUBS.has(targetSubTab)) subTab = targetSubTab;
            if (lastSnap) render(lastSnap);
            return;
          }
          navigateCrossPanel(ctx, targetPanel, targetSubTab, targetStudioTab);
        };

        let pulseGrowth = () => {}, ledgerExtraSlot;
        const currentLedger=townSnapshotGuard();
        // 复用现有被动轮询，只刷新账本插槽，不重置家庭账本的筛选和滚动。
        const updateLedger = fresh => {
          if (!alive || !mountGuard.isActive() || !ledgerExtraSlot || !lastSnap?.uiV2) return;
          if (fresh && !currentLedger(fresh)) return;
          const cards=fresh?.uiV2?.modSlotCards ?? (lastSnap.uiV2.modSlotCards||[]).map(card=>
            card.modId==='life.mayor'?{...card,blocks:[{type:'note',text:'公示账读取中断，余额和流水待同步。'}]}:card);
          lastSnap.uiV2.modSlotCards=cards;
          // 空白首屏只借一次现有计时器。仍没有卡便停，不触发任何城服同步。
          lastSnap.awaitingBoard=false;
          ledgerExtraSlot.replaceChildren();
          renderModSlots(ledgerExtraSlot,cards,'ledger_asset_extra',modal);
          if (!cards.some(c=>c?.modId==='life.mayor')) pulseGrowth();
        };
        let refreshBtn, courseStamp, courseRead;
        let partyRefreshBusy = false;
        let partyRefreshErr = '';
        let lastPartyAutoRefreshMs = 0;
        const fmtPartyDur = (createdAt, settledAt) => {
          if (!createdAt || !settledAt) return '';
          const sMs = Date.parse(createdAt);
          const eMs = Date.parse(settledAt);
          if (!Number.isFinite(sMs) || !Number.isFinite(eMs) || eMs < sMs) return '';
          const totalSec = Math.max(1, Math.round((eMs - sMs) / 1000));
          if (totalSec < 60) return `${totalSec} 秒`;
          const totalMin = Math.floor(totalSec / 60);
          const remSec = totalSec % 60;
          if (totalMin < 60) return remSec > 0 ? `${totalMin} 分 ${remSec} 秒` : `${totalMin} 分钟`;
          const hours = Math.floor(totalMin / 60);
          const remMin = totalMin % 60;
          return remMin > 0 ? `${hours} 小时 ${remMin} 分` : `${hours} 小时`;
        };
        let partyPhotoBusyKey = '';
        let partyPhotoMsg = '';
        let partyPhotoErr = '';
        const openPartyPhoto = (photoObj, theme) => {
          if (!photoObj || !photoObj.id) return;
          modal.openImageLightbox({
            ...photoObj,
            title: photoObj.title || `宴会合照 · ${theme || '邻里茶会'}`,
            hasImage: photoObj.hasImage !== false,
            allowWallToggle: true,
            onWallChanged: (res) => {
              if (!alive || !mountGuard.isActive()) return;
              if (res && res.uiV2) render(res);
              else if (res && res.partySummary && lastSnap) {
                lastSnap = { ...lastSnap, uiV2: { ...(lastSnap.uiV2 || {}), partySummary: res.partySummary } };
                render(lastSnap);
              }
            },
          }, ctx);
        };
        const takePartyPhotoNow = (partyId, reshoot = false) => {
          if (partyPhotoBusyKey) return Promise.resolve();
          const key = `${partyId || ''}:${reshoot ? 'reshoot' : 'shoot'}`;
          const prevPv = lastSnap && lastSnap.uiV2 && lastSnap.uiV2.partySummary;
          const existingPhotoId = (() => {
            if (!prevPv || !partyId) return '';
            if (prevPv.activeHosted && prevPv.activeHosted.partyId === partyId && prevPv.activeHosted.photo?.id) {
              return String(prevPv.activeHosted.photo.id);
            }
            const hHit = Array.isArray(prevPv.history)
              ? prevPv.history.find((x) => x && x.partyId === partyId && x.photo?.id)
              : null;
            return hHit ? String(hHit.photo.id) : '';
          })();
          partyPhotoBusyKey = key;
          partyPhotoErr = '';
          partyPhotoMsg = '';
          if (lastSnap) render(lastSnap);
          const epoch = tabEpoch;
          return Promise.resolve(ctx.invoke('partyPhotoTake', [{ ...(partyId ? { partyId } : {}), reshoot: Boolean(reshoot) }])).then((res) => {
            partyPhotoBusyKey = '';
            if (!alive || !mountGuard.isActive() || epoch !== tabEpoch) return;
            if (res && res.ok) {
              if (existingPhotoId) photoPreviewCache.delete(existingPhotoId);
              if (res.photo && res.photo.id) photoPreviewCache.delete(res.photo.id);
              partyPhotoMsg = res.message || (res.retaken ? '已重拍宴会合照 ✓' : '已拍下宴会合照 ✓');
              partyPhotoErr = '';
            } else {
              partyPhotoErr = (res && (res.reason || res.message)) || '宴会合照未拍成，请稍后重试';
            }
            if (res && res.uiV2) {
              render(res);
            } else if (res && res.snapshot && res.snapshot.uiV2) {
              render(res.snapshot);
            } else if (res && res.partySummary && lastSnap) {
              lastSnap = { ...lastSnap, uiV2: { ...(lastSnap.uiV2 || {}), partySummary: res.partySummary } };
              render(lastSnap);
            } else if (lastSnap) {
              render(lastSnap);
            }
          }).catch((e) => {
            partyPhotoBusyKey = '';
            if (!alive || !mountGuard.isActive() || epoch !== tabEpoch) return;
            partyPhotoErr = (e && e.message) ? `宴会合照失败：${e.message}` : '宴会合照失败，请稍后重试';
            if (lastSnap) render(lastSnap);
          });
        };
        const refreshPartyNow = (manual = false) => {
          if (partyRefreshBusy) return Promise.resolve();
          if (!manual && Date.now() - lastPartyAutoRefreshMs < 15_000) return Promise.resolve();
          partyRefreshBusy = true;
          partyRefreshErr = '';
          lastPartyAutoRefreshMs = Date.now();
          if (manual && lastSnap) render(lastSnap);
          const epoch = tabEpoch;
          return Promise.resolve(ctx.invoke('refreshParty', [])).then((fresh) => {
            partyRefreshBusy = false;
            if (!alive || !mountGuard.isActive() || epoch !== tabEpoch) return;
            if (fresh && fresh.uiV2) {
              render(fresh);
            } else if (fresh && fresh.partySummary && lastSnap) {
              lastSnap = { ...lastSnap, uiV2: { ...(lastSnap.uiV2 || {}), partySummary: fresh.partySummary } };
              render(lastSnap);
            } else if (manual && lastSnap) {
              render(lastSnap);
            }
          }).catch((e) => {
            partyRefreshBusy = false;
            if (!alive || !mountGuard.isActive() || epoch !== tabEpoch) return;
            if (manual) {
              partyRefreshErr = (e && e.message) ? `刷新失败：${e.message}` : '刷新失败，请稍后重试';
              if (lastSnap) render(lastSnap);
            }
          });
        };
        const visible = () => alive && mountGuard.isActive() && subTab === 'knowledge' && !document.hidden;
        const courseKey = s => JSON.stringify([s?.courseInProgressId, s?.courseSavePending, s?.knowledgeSystem?.activeCourses,
          s?.knowledgeSystem?.allocated, s?.knowledgeSystem?.unspentPoints]);
        const stamp = ms => {
          if (courseStamp) courseStamp.textContent = '更新于 ' + new Date(ms || Date.now()).toLocaleTimeString('zh-CN', { hour12: false });
        };
        const failed = () => {
          if (visible() && courseStamp) courseStamp.textContent = '刷新失败，保留上次课表，请重试';
        };
        const updateGrowth = (fresh) => {
          if (!alive || !mountGuard.isActive() || isErrorPayload(fresh) || !fresh?.knowledgeSystem) return false;
          if (lastSnap && (!hasCompleteCoreActivityKeys(fresh) || !isFreshSnapshot(fresh, lastSnap))) return false;
          const focus = refreshBtn && refreshBtn === document.activeElement;
          const offsets = [];
          for (let n = wrap; n; n = n.parentNode || n.host) if (n.scrollTop) offsets.push([n, n.scrollTop]);
          courseListOpen = knowSec.querySelector('.lf-course-list')?.open ?? courseListOpen;
          const ok = render(fresh);
          if (!ok) return false;
          if (focus) refreshBtn.focus({ preventScroll: true });
          for (const [n, y] of offsets) n.scrollTop = y;
          return true;
        };
        // 复用现有 20 秒同步。空闲时只查课表变化；后台探测不反复切换按钮 disabled，隐藏/切页立即解除旧锁。
        const refreshGrowth = (probe = false, opts = {}) => {
          if (courseRead && courseRead.epoch === tabEpoch) return courseRead.promise;
          const previous = lastSnap, epoch = tabEpoch;
          if (!probe && refreshBtn) refreshBtn.disabled = true;
          const entry = { epoch, promise: null };
          entry.promise = (async () => {
            const same = fresh => epoch === tabEpoch && alive && mountGuard.isActive() && previous === lastSnap
              && !isErrorPayload(fresh) && isFreshSnapshot(fresh, lastSnap);
            if (probe) {
              const peek = await ctx.invoke('snapshot', [{ passive: true, courseOnly: true }]);
              if (!same(peek) || !visible()) return false;
              if (!peek?.courseOnly) return updateGrowth(peek);
              const actChanged = hasActivityPayload(peek) && activeSigOf(peek) !== activeSigOf(lastSnap);
              if (courseKey(peek) === courseKey(lastSnap) && !actChanged) {
                stamp(peek.snapshotAtMs);
                return true;
              }
            }
            const fresh = await ctx.invoke('snapshot', (probe || opts.passive) ? [{ passive: true }] : []);
            if (same(fresh) && (!probe || visible())) {
              return updateGrowth(fresh);
            }
            return false;
          })().catch(() => { if (epoch === tabEpoch) failed(); return false; }).finally(() => {
            if (courseRead === entry) courseRead = null;
            if (!probe && epoch === tabEpoch && refreshBtn) refreshBtn.disabled = false;
          });
          courseRead = entry;
          return entry.promise;
        };
        const render = (d) => {
          if (!alive || !mountGuard.isActive() || isErrorPayload(d)) return false;
          if (d!==lastSnap && !currentLedger(d)) return false;
          if (renderedTab !== subTab) {
            // 即便两页都有轮询，也不能把课表的 20 秒等待带入账本的首次 12 秒补读。
            renderedTab = subTab;
            tabEpoch += 1;
            courseRead = null;
            pulseGrowth.reset();
            if (subTab === 'social' && d?.hub?.enabled) {
              void refreshPartyNow(false);
            }
          }
          lastSnap = d;
          msg.hidden = true; msg.textContent = '';
          headerSlot.innerHTML = '';
          renderStickyHeader(headerSlot, d, lang, undefined, { modal, onNavigate: navigateFromGrowth, fetchGuide: () => ctx.invoke('guide', [{ action: 'full' }]) });
          pulseGrowth();

          const u2 = d.uiV2 || {};
          const hasHobbies = Boolean(u2.hobbiesAndCompetition);
          subCapSlot.innerHTML = '';
          subCapSlot.append(createSubCapsules([
            { id: 'knowledge', label: '📚 学识与报班' },
            { id: 'ledger', label: '📒 家庭账本' },
            { id: 'journal', label: '✍️ 手账与作品' },
            { id: 'social', label: '🧭 社交与旅行' },
            { id: 'hobby', label: '🎨 爱好与赛事', visible: hasHobbies },
          ], subTab, (next) => { subTab = next; render(lastSnap); }));
          const growthHelpMap = { knowledge: 'growth_knowledge', ledger: 'growth_ledger', journal: 'growth_journal', social: 'growth_social', hobby: 'growth_hobby' };
          helpBtnSlot.innerHTML = '';
          helpBtnSlot.append(createSectionHelpBtn(growthHelpMap[subTab] || 'growth_knowledge', modal));
          renderPanelFooter(wrap, d, lang);

          knowSec.hidden = subTab !== 'knowledge';
          ledgerSec.hidden = subTab !== 'ledger';
          journalSec.hidden = subTab !== 'journal';
          socialSec.hidden = subTab !== 'social';
          hobbySec.hidden = subTab !== 'hobby' || !hasHobbies;

          // --- 子区 1：学识与报班 ---
          knowSec.innerHTML = '';
          const ks = d.knowledgeSystem || { unspentPoints: 0, poolProgress: 0, allocated: {}, lastActiveAtMs: {}, activeCourses: [] };
          const kdLabels = d.knowledgeDomainLabels || { cooking: '厨艺', agri: '农牧', craft: '手作', music: '音乐', art: '艺术', general: '通识' };
          const kTop = el('div', 'lf-card');
          kTop.append(headingWithHelp('h3', '六大学识与生疏状态', 'growth_knowledge', modal));
          const kStats = el('div', 'lf-stats');
          const prog = Number(ks.poolProgress || 0).toFixed(2);
          const unspent = Number(ks.unspentPoints ?? ks.poolPoints ?? 0);
          const insightVal = d.knowledge ?? ks.insight ?? 0;
          kStats.append(
            (() => { const s = el('div', 'lf-stat'); s.append(el('span', 'lab', '未分配学识点'), el('span', 'val', String(unspent))); return s; })(),
            (() => { const s = el('div', 'lf-stat'); s.append(el('span', 'lab', '当前积累进度'), el('span', 'val', prog)); return s; })(),
            (() => { const s = el('div', 'lf-stat'); s.append(el('span', 'lab', '独立见识'), el('span', 'val', String(insightVal))); return s; })(),
          );
          kTop.append(kStats);
          const nowMs = Date.now();
          const inTrip = isPanelInTrip(d);
          const allocMap = ks.allocated || ks.domains || {};
          for (const [dom, label] of Object.entries(kdLabels)) {
            const val = Number(allocMap[dom] || 0);
            const rawLastAt = ks.lastActiveAtMs ? Number(ks.lastActiveAtMs[dom]) : NaN;
            const hasLastAt = Number.isFinite(rawLastAt) && rawLastAt > 0;
            const idleH = hasLastAt ? Math.max(0, (nowMs - rawLastAt) / 3_600_000) : NaN;
            const row = el('div', 'lf-vital');
            row.style.marginTop = '8px';
            row.append(el('span', 'k', label));
            const trk = el('div', 'track');
            const fl = el('div', 'fill');
            fl.style.width = `${Math.max(0, Math.min(100, val))}%`;
            fl.style.background = 'var(--cash-allow)';
            trk.append(fl);
            const statusText = !hasLastAt
              ? '未知'
              : val <= 0
                ? '未分配'
                : (inTrip && idleH >= 60 ? '旅途缓释 96h/点' : idleH >= 72 ? '每48h扣1' : idleH >= 60 ? '即将生疏' : '活跃');
            const statusCls = (!hasLastAt || val <= 0)
              ? ''
              : (inTrip && idleH >= 60 ? 'info' : idleH >= 72 ? 'bad' : idleH >= 60 ? 'warn' : 'good');
            row.append(trk, el('span', 'n', String(Math.round(val))), el('span', statusCls ? `lf-chip ${statusCls}` : 'lf-chip', statusText));
            kTop.append(row);
          }
          knowSec.append(kTop);

          const activeCourses = Array.isArray(ks.activeCourses)
            ? ks.activeCourses
            : (Array.isArray(ks.courses) ? ks.courses : []);
          const cCard = el('div', 'lf-card');
          cCard.append(headingWithHelp('h3', `灵活次卡班 · 在读 ${activeCourses.length}/2`, 'growth_courses', modal));
          const controls = el('div', 'lf-course-actions');
          refreshBtn = el('button', 'lf-btn sm', '刷新课表');
          refreshBtn.type = 'button';
          refreshBtn.addEventListener('click', () => refreshGrowth());
          courseStamp = el('span', 'lf-muted');
          stamp(d.snapshotAtMs);
          controls.append(refreshBtn, courseStamp);
          cCard.append(controls);
          if (d.courseSavePending) cCard.append(el('p', 'lf-note-line', '结课待保存，以下仍为上次保存的课时。稍后刷新重试，无需重新报名。'));
          if (!activeCourses.length) {
            cCard.append(el('p', 'lf-muted', '暂无在读次卡班。桌宠可以用课表里的完整班名自主报名。'));
          } else {
            for (const co of activeCourses) {
              const row = el('div', 'lf-move');
              row.append(el('strong', null, co.name || co.title || '研修班'));
              if (!d.courseSavePending && co.courseId && co.courseId === d.courseInProgressId) row.append(el('span', 'lf-chip', '上课中'));
              const totalSessions = co.sessionsTotal ?? co.totalSessions ?? 0;
              const isPractical = co.domain === 'cooking' || co.domain === 'agri' || co.domain === 'craft';
              const tripHint = inTrip ? (isPractical ? ' · ⏸️ 旅途自动顺延中' : ' · 🌐 旅途可线上听课') : '';
              row.append(el('span', 'cost', `${COURSE_TIER_LABEL_MAP[co.tier] || '常规班'} · 余 ${co.sessionsLeft ?? 0}/${totalSessions} 课时${tripHint}`));
              cCard.append(row);
            }
          }
          const courses = Array.isArray(d.courseCatalog) ? d.courseCatalog : [];
          if (courses.length) {
            cCard.append(el('p', 'lf-note-line', '学费只用自有资金。报名后另行上课，每天合计 1 节。单次培训和职业学院另有安排。'));
            const catalog = el('details', 'lf-course-list');
            catalog.open = courseListOpen;
            catalog.addEventListener('toggle', () => { if (catalog.isConnected) courseListOpen = catalog.open; });
            catalog.append(el('summary', null, `查看次卡课表（${courses.length} 门）`));
            const grid = el('div', 'lf-course-grid');
            for (const c of courses) {
              const item = el('div', 'lf-course-info');
              const enrolled = activeCourses.some(a => a.courseId === c.id);
              const title = el('strong', null, c.name);
              if (enrolled) title.append(el('span', 'lf-chip', '在读'));
              const fee = c.tuition === 0 ? '免费' : formatCash(c.tuition);
              const current = Number(allocMap[c.domain] || 0);
              const gap = c.minDomainKnowledge - current;
              const req = c.minDomainKnowledge
                ? `需${kdLabels[c.domain]}学识 ${c.minDomainKnowledge} 点，当前 ${current} 点` +
                  (gap > 0 ? `，还差 ${gap} 点` : '，已达到学识要求')
                : '无学识门槛';
              item.append(title, el('div', null, `${fee} · ${c.sessions} 节 / ${c.validDays} 天 · ${c.onlineAllowedInTrip ? '旅途可线上' : '实操课'}`),
                el('div', null, req));
              grid.append(item);
            }
            catalog.append(grid);
            cCard.append(catalog);
          }
          knowSec.append(cCard);

          // --- 子区 2：家庭账本（只读） ---
          ledgerSec.innerHTML = '';
          const lv = d.ledgerView || u2.ledgerView || {};
          const sv = u2.souvenirAllowance || { used: 0, limit: 150, remaining: 150 };
          const assetCard = el('div', 'lf-card v31-card');
          assetCard.append(headingWithHelp('h3', '双账户资产总览与当趟手信额度', 'growth_assets', modal));
          const lStats = el('div', 'lf-stats v31-summary-grid');
          lStats.append(
            (() => { const s = el('div', 'lf-stat own'); s.append(el('span', 'lab', '自有资金'), el('span', 'val', formatCash(d.money?.ownCash))); return s; })(),
            (() => { const s = el('div', 'lf-stat allow'); s.append(el('span', 'lab', '零花钱'), el('span', 'val', formatCash(d.money?.allowanceCash))); return s; })(),
            ...((typeof d.money?.whaleBalance === 'number' && Number.isFinite(d.money.whaleBalance))
              ? [(() => { const s = el('div', 'lf-stat whale'); s.append(el('span', 'lab', '鲸联券（鱼市街）'), el('span', 'val', `${d.money.whaleBalance} 鲸`)); return s; })()]
              : []),
            (() => { const s = el('div', 'lf-stat'); s.append(el('span', 'lab', '总计镜像'), el('span', 'val', formatCash(d.money?.cash))); return s; })(),
            (() => { const s = el('div', 'lf-stat'); s.append(el('span', 'lab', '当趟手信零花额度'), el('span', 'val', `${sv.used}/${sv.limit} 元`)); return s; })(),
          );
          assetCard.append(lStats);
          if (d.marketQuote?.currency === 'whale') {
            assetCard.append(el('p', 'lf-note-line', '家庭账本只统计元，包含购结汇的本地收支。鲸联券单独记账，成交实收见鱼市街回执。'));
          }
          ledgerExtraSlot = el('div', null);
          renderModSlots(ledgerExtraSlot, u2.modSlotCards, 'ledger_asset_extra', modal);
          assetCard.append(ledgerExtraSlot);
          if ((u2.modSlotCards || []).some((c) => c && c.modId === 'life.whale')) {
            const baroBtn = el('button', 'lf-btn sm', '🐋 查看鲸联储晴雨表');
            baroBtn.type = 'button';
            baroBtn.setAttribute('data-ledger-barometer-btn', '1');
            baroBtn.addEventListener('click', () => modal.openBarometer(d, baroBtn));
            assetCard.append(baroBtn);
          }
          ledgerSec.append(assetCard);

          // 币种切换置于共享头部，绝不随 flowCard 一起隐藏，保障 ¥ 元账本 ↔ 🐋 鲸联券流水 双向切换。
          const curBar = el('div', 'lf-mkt-head v31-currency-switch');
          curBar.style.margin = '4px 0 8px';
          curBar.append(el('span', 'lf-muted', '账本币种（独立分账）'));
          const curTabs = el('div', 'lf-tabs v31-switch-tabs');
          for (const [ck, cl] of [['rmb', '¥ 元账本'], ['whale', '🐋 鲸联券流水']]) {
            const b = el('button', 'lf-btn sm lf-tab', cl);
            b.type = 'button';
            if (ledgerCurrency === ck) b.setAttribute('data-on', '1');
            b.addEventListener('click', () => { ledgerCurrency = ck; render(lastSnap); });
            curTabs.append(b);
          }
          curBar.append(curTabs);
          ledgerSec.append(curBar);

          const flowCard = el('div', 'lf-card v31-card');
          const fHead = el('div', 'lf-mkt-head');
          fHead.append(headingWithHelp('h3', '收支流水与分类明细', 'growth_ledger', modal));
          const pTabs = el('div', 'lf-tabs');
          for (const [rk, rl] of [['all', '全部/近期'], ['today', '今日'], ['week', '近 7 天'], ['month', '本月'], ['trip', '旅行账本']]) {
            const b = el('button', 'lf-btn sm lf-tab', rl);
            b.type = 'button';
            if (ledgerRange === rk) b.setAttribute('data-on', '1');
            b.addEventListener('click', () => { ledgerRange = rk; render(lastSnap); });
            pTabs.append(b);
          }
          fHead.append(pTabs);
          flowCard.append(fHead);

          const allEntries = (lv.recent && Array.isArray(lv.recent) ? lv.recent : null) || d.ledger || [];
          // 单 29：绝不再拿当前城市字段（cityId/city/destinationCity/to）比对 e.tripId；
          // 旅行账本默认展示全部旅行流水，仅当在途存在明确 d.journey.tripId 时才提供「仅本趟」精确匹配 e.tripId。
          const tripIdNow = d.journey && typeof d.journey.tripId === 'string' ? d.journey.tripId.trim() : '';
          const isTravelEntry = (e) => Boolean(
            e && (
              e.tripId
              || e.category === 'travel_basic'
              || e.category === 'travel_souvenir'
              || e.source === 'journey'
              || String(e.purpose || '').startsWith('travel_')
            ),
          );
          const nowT = Date.now();
          const todayKey = fmtLocal(nowT, 'ymd');
          const filteredRows = allEntries.filter((e) => {
            const ts = Date.parse(e.ts || '');
            if (ledgerRange === 'today') return Number.isFinite(ts) && fmtLocal(e.ts, 'ymd') === todayKey;
            if (ledgerRange === 'week') return Number.isFinite(ts) && nowT - ts <= 7 * 86_400_000;
            if (ledgerRange === 'month') return Number.isFinite(ts) && nowT - ts <= 30 * 86_400_000;
            if (ledgerRange === 'trip') {
              if (!isTravelEntry(e)) return false;
              if (ledgerTripScope === 'current' && tripIdNow && e.tripId !== tripIdNow) return false;
              return true;
            }
            return true;
          });
          if (ledgerRange === 'trip' && tripIdNow) {
            const scopeBar = el('div', 'lf-tabs v31-trip-scope-tabs');
            scopeBar.setAttribute('data-trip-scope-bar', '1');
            for (const [sk, sl] of [['all', '全部旅行'], ['current', '仅本趟']]) {
              const sb = el('button', 'lf-btn sm lf-tab', sl);
              sb.type = 'button';
              sb.setAttribute('data-trip-scope', sk);
              if (ledgerTripScope === sk) sb.setAttribute('data-on', '1');
              sb.addEventListener('click', () => { ledgerTripScope = sk; render(lastSnap); });
              scopeBar.append(sb);
            }
            flowCard.append(el('span', 'lf-muted', `旅行流水范围（本趟编号：${tripIdNow}）`));
            flowCard.append(scopeBar);
          }
          let inSum = 0; let outSum = 0;
          for (const r of filteredRows) {
            if (r.kind === 'income') inSum += Number(r.amount || 0);
            else outSum += Number(r.amount || 0);
          }
          const net = Number((inSum - outSum).toFixed(2));
          flowCard.append(el('div', 'lf-sec lf-num', `筛选区间：收入 +${formatCash(inSum)} · 支出 -${formatCash(outSum)} · 净结余 ${net >= 0 ? '+' : '-'}${formatCash(Math.abs(net))}`));
          const ledgerLine = e => `${e.kind === 'income' ? '+' : '-'}${formatCash(e.amount)} · ${e.note || e.payee || ledgerSourceLabel(e.source)}`;
          const fullBtn = el('button', 'lf-btn sm primary', `在抽屉查看全部 (${filteredRows.length} 条)`);
          fullBtn.type = 'button';
          fullBtn.style.margin = '6px 0';
          fullBtn.addEventListener('click', () => {
            modal.openDrawerList('家庭账本流水明细', filteredRows.map((e) => ({
              title: ledgerLine(e),
              badge: e.account === 'allowance' ? '零花' : e.account === 'mixed' ? '混合' : '自有',
              sub: `${fmtLocal(e.ts, 'mdhm')}`,
            })));
          });
          flowCard.append(fullBtn);
          const ulL = el('ul', 'lf-list v31-ledger-list');
          for (const e of filteredRows.slice(0, 12)) {
            const li = el('li');
            const accCls = e.account === 'allowance' ? 'info' : e.account === 'mixed' ? 'warn' : 'own';
            const accLabel = e.account === 'allowance' ? '零花' : e.account === 'mixed' ? '混合' : '自有';
            li.append(el('span', `lf-chip ${accCls}`, accLabel));
            li.append(document.createTextNode(` ${ledgerLine(e)} `));
            if (e.nonResellable) li.append(el('span', 'lf-chip warn', '禁转卖'));
            li.append(el('span', 'lf-muted', fmtLocal(e.ts, 'mdhm')));
            ulL.append(li);
          }
          if (!filteredRows.length) flowCard.append(el('p', 'lf-muted', '该时间范围暂无流水。'));
          else flowCard.append(ulL);
          flowCard.hidden = ledgerCurrency === 'whale';
          ledgerSec.append(flowCard);

          if (ledgerCurrency === 'whale') {
            const wv = d.whaleLedgerView || {};
            const wEntries = Array.isArray(wv.entries) ? wv.entries : [];
            const whaleCard = el('div', 'lf-card v31-card');
            whaleCard.append(headingWithHelp('h3', '🐋 鲸联券独立流水（与元账分账 · 只读）', 'growth_whale_ledger', modal));
            whaleCard.append(el('p', 'lf-sec lf-num', `区间收入 +${wv.totalIncome || 0} 鲸 · 支出 -${wv.totalExpense || 0} 鲸 · 净 ${wv.netBalance || 0} 鲸（共 ${wv.count || 0} 笔）`));
            const wBtn = el('button', 'lf-btn sm primary', `在抽屉查看鲸联券流水 (${wEntries.length} 条)`);
            wBtn.type = 'button';
            wBtn.addEventListener('click', () => {
              modal.openDrawerList('鲸联券流水明细', wEntries.map((e) => ({
                title: `${e.kind === 'income' ? '+' : '-'}${e.amount} 鲸 · ${e.note || e.itemName || ledgerSourceLabel(e.source)}`,
                badge: '鲸',
                sub: `${fmtLocal(e.ts, 'mdhm')}${typeof e.itemSubtotal === 'number' && Number.isFinite(e.itemSubtotal) ? ` · 货款 ${e.itemSubtotal} 鲸` : ''}${typeof e.shippingFee === 'number' && Number.isFinite(e.shippingFee) ? ` · 快递 ${e.shippingFee} 鲸` : ''}${typeof e.balanceAfter === 'number' && Number.isFinite(e.balanceAfter) ? ` · 余额 ${e.balanceAfter} 鲸` : ''}`,
              })));
            });
            whaleCard.append(wBtn);
            const wUl = el('ul', 'lf-list v31-ledger-list');
            for (const e of wEntries.slice(0, 12)) {
              const li = el('li');
              const detail = [
                typeof e.itemSubtotal === 'number' && Number.isFinite(e.itemSubtotal) ? `货款 ${e.itemSubtotal} 鲸` : '',
                typeof e.shippingFee === 'number' && Number.isFinite(e.shippingFee) ? `快递 ${e.shippingFee} 鲸` : '',
                typeof e.balanceAfter === 'number' && Number.isFinite(e.balanceAfter) ? `余 ${e.balanceAfter} 鲸` : '',
              ].filter(Boolean).join(' · ');
              li.append(el('span', 'lf-chip info', e.kind === 'income' ? '收' : '支'));
              li.append(document.createTextNode(` ${e.kind === 'income' ? '+' : '-'}${e.amount} 鲸 · ${e.note || ledgerSourceLabel(e.source)}${detail ? `（${detail}）` : ''}`));
              li.append(el('span', 'lf-muted', fmtLocal(e.ts, 'mdhm')));
              wUl.append(li);
            }
            if (!wEntries.length) whaleCard.append(el('p', 'lf-muted', '暂无鲸联券流水。每笔鲸联券收支（货款/快递/实付/余额）记入独立账本。'));
            else whaleCard.append(wUl);
            ledgerSec.append(whaleCard);
          }

          // 信用借款只读卡（保留 1.8.1 规则说明）
          const loan = d.loan || {};
          const loanCard = el('div', 'lf-card');
          loanCard.append(headingWithHelp('h3', `信用借款与应急周转（只读 · 授信额度 ¥${loan.creditLimit ?? 0} / 可用 ¥${loan.availableCredit ?? 0}）`, 'growth_loan', modal));
          if (Array.isArray(loan.active) && loan.active.length) {
            const lUl = el('ul', 'lf-list');
            for (const ln of loan.active) {
              lUl.append(el('li', null, `${ln.label || ln.productId || '信用借'} · 待还 ¥${ln.remainingTotal ?? ln.principal ?? 0}${ln.dueDay ? ` · 到期日 ${ln.dueDay}` : ''}${ln.overdue ? '（已逾期）' : ''}`));
            }
            loanCard.append(lUl);
          } else {
            loanCard.append(el('p', 'lf-muted', '名下暂无未结清借款。手头急需周转、考证或凑搬家押金时，桌宠会自己决定要不要借。'));
          }
          loanCard.append(el('p', 'lf-note-line', '借不借、借多少、什么时候提前还清全部由桌宠自己拍板，面板仅作只读展示（保底留 ¥80 过日子，逾期进账自动抵一半）。'));
          ledgerSec.append(loanCard);

          // --- 子区 3：手账与作品 ---
          journalSec.innerHTML = '';
          const diaryCard = el('div', 'lf-card');
          const dHead = el('div', 'lf-mkt-head');
          dHead.append(headingWithHelp('h3', '第一人称手账日记', 'growth_diary', modal));
          const dActions = el('div', 'lf-tabs');
          const diaryOn = d.diaryEnabled !== false;
          const diaryToggleBtn = el('button', diaryOn ? 'lf-btn sm' : 'lf-btn sm warn', diaryOn ? '日记：已开启' : '日记：已关闭');
          diaryToggleBtn.type = 'button';
          diaryToggleBtn.title = '关闭后不再提醒或写入生活日记，避免与其他插件日记重叠（已有日记仍可读）';
          diaryToggleBtn.addEventListener('click', () => {
            if (!ctx.setConfig) return;
            diaryToggleBtn.disabled = true;
            const nextVal = !diaryOn;
            ctx.setConfig('life.main', { 'worlds.life.diaryEnabled': nextVal })
              .then(() => {
                if (lastSnap) lastSnap.diaryEnabled = nextVal;
                render(lastSnap);
              })
              .finally(() => { diaryToggleBtn.disabled = false; });
          });
          dActions.append(diaryToggleBtn);
          const scTabs = dActions;
          const townLabelG = (d.town && d.town.name) || '本城';
          for (const [sk, sl] of [['all', '全部'], ['life', `${townLabelG}日常`], ['trip', '巡游手记']]) {
            const b = el('button', 'lf-btn sm lf-tab', sl);
            b.type = 'button';
            if (diaryScope === sk) b.setAttribute('data-on', '1');
            b.addEventListener('click', () => { diaryScope = sk; render(lastSnap); });
            scTabs.append(b);
          }
          dHead.append(scTabs);
          diaryCard.append(dHead);
          const daysList = (d.days || []).filter((x) => {
            if (diaryScope === 'life') return !x.town || x.town === (d.town && d.town.name);
            if (diaryScope === 'trip') return x.town && d.town && x.town !== d.town.name;
            return true;
          });
          if (!daysList.length) {
            diaryCard.append(el('p', 'lf-muted', '还没有写下生活日记。'));
          } else {
            if (!activeDate || !daysList.some((x) => x.dateKey === activeDate)) activeDate = daysList[0].dateKey;
            const dWrap = el('div', 'lf-diary-wrap');
            const dl = el('div', 'lf-dlist');
            for (const dayItem of daysList.slice(0, 14)) {
              const db = el('button', 'lf-ditem', `${dayItem.dateKey} · ${dayItem.town || '本城'}`);
              db.type = 'button';
              if (dayItem.dateKey === activeDate) db.setAttribute('data-on', '1');
              db.addEventListener('click', () => { activeDate = dayItem.dateKey; render(lastSnap); });
              dl.append(db);
            }
            const curD = daysList.find((x) => x.dateKey === activeDate) || daysList[0];
            const dv = el('div', 'lf-dview');
            dv.append(el('h3', null, `${curD.dateKey} · ${curD.town || '本城'}${curD.street ? ` · ${curD.street}` : ''}`));
            dv.append(el('p', 'lf-dp', curD.body || curD.summary || '（无正文）'));
            const openMdBtn = el('button', 'lf-btn sm primary', '在 Markdown 弹窗阅读全文');
            openMdBtn.type = 'button';
            openMdBtn.addEventListener('click', () => modal.openMarkdown(`${curD.dateKey} 手账全文`, `${curD.town || ''} · ${curD.weather || ''}`, curD.body || curD.summary));
            dv.append(openMdBtn);
            dWrap.append(dl, dv);
            diaryCard.append(dWrap);
          }
          journalSec.append(diaryCard);

          const artCard = el('div', 'lf-card');
          const artGal = u2.artifactsGallery || { articles: [], photos: d.photos || [] };
          const allArtArticles = Array.isArray(artGal.articles) ? artGal.articles : [];
          const allArtPhotos = Array.isArray(artGal.photos) ? artGal.photos : [];
          const artPerPage = 6;
          const artTotalPages = Math.max(1, Math.ceil(allArtPhotos.length / artPerPage));
          artPhotoPage = Math.max(1, Math.min(artPhotoPage, artTotalPages));
          const stripPhotos = allArtPhotos.slice((artPhotoPage - 1) * artPerPage, artPhotoPage * artPerPage);
          artCard.append(headingWithHelp('h3', `真实作品集与独立相册（第 ${artPhotoPage}/${artTotalPages} 页 · 本页 ${stripPhotos.length} / 共 ${allArtPhotos.length} 张 · 只读预览）`, 'growth_artifacts', modal));
          if (!stripPhotos.length && !allArtArticles.length) {
            artCard.append(el('p', 'lf-muted', '暂无落盘照片或作品集。可在「扩展 → 📷 生图与素材 → 🖼️ 相册与拍照」试拍留影。'));
          } else {
            if (allArtArticles.length) {
              artCard.append(el('div', 'lf-subh', `文本作品（${allArtArticles.length} 篇 · 只读阅读）`));
              const artList = el('div', 'lf-art-list');
              for (const art of allArtArticles) {
                const artRow = el('div', 'lf-art-card');
                artRow.setAttribute('data-artifact-id', art && art.id ? art.id : '');
                artRow.append(el('strong', null, (art && (art.title || art.id)) || '未命名作品'));
                const artMeta = [art && art.dateKey, art && art.summary].filter(Boolean).join(' · ');
                if (artMeta) artRow.append(el('div', 'lf-muted', artMeta));
                const readBtn = el('button', 'lf-btn sm primary', '阅读全文');
                readBtn.type = 'button';
                readBtn.addEventListener('click', () => modal.openArtifact(art, ctx));
                artRow.append(readBtn);
                artList.append(artRow);
              }
              artCard.append(artList);
            }
            if (stripPhotos.length) {
              const pGrid = el('div', 'lf-photo-grid');
              const artHolders = new Map();
              for (const p of stripPhotos) {
                const pc = el('div', 'lf-photo-card');
                pc.append(createPhotoThumbElement(p, () => modal.openImageLightbox(p, ctx), artHolders));
                const pb = el('div', 'lf-photo-body');
                pb.append(el('strong', null, p.title || '留影'), el('span', 'lf-muted', p.caption || p.dateKey || ''));
                const lb = el('button', 'lf-btn sm', '高清阅览');
                lb.type = 'button'; lb.addEventListener('click', () => modal.openImageLightbox(p, ctx));
                pb.append(lb);
                pc.append(pb);
                pGrid.append(pc);
              }
              artCard.append(pGrid);
              hydratePhotoImages(ctx, stripPhotos, pGrid, (po) => () => modal.openImageLightbox(po, ctx), artHolders);
              if (artTotalPages > 1) {
                const pager = el('div', 'lf-form-row');
                pager.style.marginTop = '8px';
                const prevB = el('button', 'lf-btn sm', '上一页'); prevB.type = 'button'; prevB.disabled = artPhotoPage <= 1;
                prevB.addEventListener('click', () => { artPhotoPage = Math.max(1, artPhotoPage - 1); render(lastSnap); });
                const nextB = el('button', 'lf-btn sm', '下一页'); nextB.type = 'button'; nextB.disabled = artPhotoPage >= artTotalPages;
                nextB.addEventListener('click', () => { artPhotoPage = Math.min(artTotalPages, artPhotoPage + 1); render(lastSnap); });
                pager.append(prevB, el('span', 'lf-muted', `第 ${artPhotoPage} / ${artTotalPages} 页`), nextB);
                artCard.append(pager);
              }
            }
          }
          artCard.append(el('p', 'lf-note-line', '完整相册管理、上墙、重拍与拍照设置请前往「扩展 → 📷 生图与素材 → 🖼️ 相册与拍照」。'));
          journalSec.append(artCard);

          // --- 子区 4：社交与旅行 ---
          socialSec.innerHTML = '';
          const visCard = el('div', 'lf-card');
          const filterRecent7Days = (list, refDateKey) => {
            const refStr = typeof refDateKey === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(refDateKey)
              ? refDateKey
              : new Date().toISOString().slice(0, 10);
            const refMs = Date.parse(`${refStr}T00:00:00Z`);
            if (!Number.isFinite(refMs)) return [];
            const minMs = refMs - 6 * 86_400_000;
            const out = [];
            const seen = new Set();
            for (const item of Array.isArray(list) ? list : []) {
              const dTxt = typeof item === 'string' ? item : (item?.date || '');
              if (!/^\d{4}-\d{2}-\d{2}$/.test(dTxt) || seen.has(dTxt)) continue;
              const ms = Date.parse(`${dTxt}T00:00:00Z`);
              if (Number.isFinite(ms) && ms >= minMs && ms <= refMs) {
                seen.add(dTxt);
                out.push(dTxt);
              }
            }
            return out.sort();
          };
          if (d.visitsSourceAvailable === false) {
            visCard.append(headingWithHelp('h3', '互动与来访（未接入聊天来访统计）', 'growth_social_visits', modal));
            const hist7 = filterRecent7Days(d.presence, d.herLocalDateKey);
            if (hist7.length) {
              visCard.append(el('p', 'lf-muted', `未接入宿主聊天会话统计；仅保留 7 日内历史来访记录（${hist7.length} 天）：`));
              const pChips = el('div', 'lf-chips');
              for (const dTxt of hist7) pChips.append(el('span', 'lf-chip', `历史 ${dTxt}`));
              visCard.append(pChips);
            } else {
              visCard.append(el('p', 'lf-muted', '未接入宿主聊天来访统计（扩展不读取宿主聊天会话日志，无法统计聊天陪伴天数）。'));
            }
            if (Number(d.explicitPanelActionsCount) > 0) {
              visCard.append(el('p', 'lf-note-line', `本轮显式手账面板操作：${Number(d.explicitPanelActionsCount)} 次（仅计本扩展面板操作，非聊天来访）。`));
            }
          } else {
            visCard.append(headingWithHelp('h3', `陪伴天数（近 7 天 ${d.visitedDays || 0} 天）`, 'growth_social_visits', modal));
            const pres = filterRecent7Days(d.presence, d.herLocalDateKey);
            if (!pres.length) {
              visCard.append(el('p', 'lf-muted', '近 7 天暂无来访记录。'));
            } else {
              const pChips = el('div', 'lf-chips');
              for (const dTxt of pres) pChips.append(el('span', 'lf-chip', dTxt));
              visCard.append(pChips);
            }
          }
          socialSec.append(visCard);

          // P3 聚会卡片（只读留档 + 手动同步刷新，零开席/取消等遥控按钮，全部动态文本经 el()/textContent 渲染）
          const pCard = el('div', 'lf-card');
          const pHead = el('div', 'lf-mkt-head');
          pHead.append(headingWithHelp('h3', '邻里聚会与贺岁茶会', 'growth_social_party', modal));
          const pRefBtn = el('button', 'lf-btn sm', partyRefreshBusy ? '刷新中…' : '刷新');
          pRefBtn.type = 'button';
          pRefBtn.disabled = partyRefreshBusy;
          pRefBtn.setAttribute('data-party-refresh', '1');
          pRefBtn.title = '同步最新开席与收席状态';
          pRefBtn.addEventListener('click', () => { void refreshPartyNow(true); });
          pHead.append(pRefBtn);
          pCard.append(pHead);
          if (partyRefreshErr) {
            pCard.append(el('p', 'lf-note-line', partyRefreshErr));
          }
          if (partyPhotoErr) {
            pCard.append(el('p', 'lf-note-line', partyPhotoErr));
          } else if (partyPhotoMsg) {
            const pm = el('p', 'lf-note-line', partyPhotoMsg);
            pm.setAttribute('data-party-photo-msg', '1');
            pCard.append(pm);
          }
          const buildPartyPhotoBtns = (partyId, theme, photoObj) => {
            const box = el('span', null);
            box.style.display = 'inline-flex';
            box.style.alignItems = 'center';
            box.style.gap = '6px';
            box.style.flexWrap = 'wrap';
            box.style.marginLeft = '6px';
            const shootKey = `${partyId || ''}:shoot`;
            const reshootKey = `${partyId || ''}:reshoot`;
            const anyBusy = Boolean(partyPhotoBusyKey);
            if (photoObj && photoObj.id) {
              const vBtn = el('button', 'lf-btn sm', '看合照');
              vBtn.type = 'button';
              vBtn.style.whiteSpace = 'nowrap';
              vBtn.setAttribute('data-party-photo-view', '1');
              vBtn.setAttribute('data-party-id', String(partyId || ''));
              vBtn.addEventListener('click', () => openPartyPhoto(photoObj, theme));
              const rBtn = el('button', 'lf-btn sm', partyPhotoBusyKey === reshootKey ? '拍摄中…' : '重拍');
              rBtn.type = 'button';
              rBtn.style.whiteSpace = 'nowrap';
              rBtn.disabled = anyBusy;
              rBtn.setAttribute('data-party-photo-reshoot', '1');
              rBtn.setAttribute('data-party-id', String(partyId || ''));
              rBtn.addEventListener('click', () => { void takePartyPhotoNow(partyId, true); });
              box.append(vBtn, rBtn);
            } else {
              const tBtn = el('button', 'lf-btn sm', partyPhotoBusyKey === shootKey ? '拍摄中…' : '拍合照');
              tBtn.type = 'button';
              tBtn.style.whiteSpace = 'nowrap';
              tBtn.disabled = anyBusy;
              tBtn.setAttribute('data-party-photo-take', '1');
              tBtn.setAttribute('data-party-id', String(partyId || ''));
              tBtn.addEventListener('click', () => { void takePartyPhotoNow(partyId, false); });
              box.append(tBtn);
            }
            return box;
          };
          const pView = (d.uiV2 && d.uiV2.partySummary) || null;
          if (!pView || (!pView.activeHosted && !(Array.isArray(pView.history) && pView.history.length))) {
            const emptyHint = el('p', 'lf-muted', '尚无聚会记录 · 对桌宠说「开个同城茶会」或「逛逛聚会池」即可触发，支持单机街坊围炉与跨服接龙');
            emptyHint.setAttribute('data-party-empty-hint', '1');
            pCard.append(emptyHint);
          } else {
            if (pView.activeHosted) {
              const ap = pView.activeHosted;
              const remMin = Math.max(0, Math.round(Number(ap.remainingMinutes) || 0));
              const remTxt = remMin >= 60 ? `${Math.floor(remMin / 60)} 小时 ${remMin % 60} 分` : `${remMin} 分钟`;
              const actBox = el('div', 'lf-chips');
              actBox.style.marginBottom = '6px';
              actBox.style.alignItems = 'center';
              actBox.append(
                el('span', 'lf-chip good', `${ap.expired ? '待收束' : '进行中'}：${ap.theme || ''}`),
                el('span', 'lf-chip info', ap.scopeLabel || (ap.scope === 'global' ? '全服' : '同城')),
                el('span', 'lf-chip', `席位 ${Number(ap.guestCount) || 0}/${Number(ap.maxGuests) || 3}`),
                el('span', 'lf-chip', `剩余 ${remTxt}`),
                buildPartyPhotoBtns(ap.partyId, ap.theme, ap.photo),
              );
              pCard.append(actBox);
              if (ap.note) pCard.append(el('p', 'lf-muted', `祝词：${ap.note}`));
              const gCount = Number(ap.guestCount) || 0;
              const waitHint = ap.expired
                ? '已到期，不能取消退费。可请桌宠按到期结果收席，或等待自动收束。'
                : !gCount && ap.canCancel === false
                  ? '当前不能取消退费，请让桌宠核对聚会状态。'
                  : gCount >= 1
                ? '异步挂起不占桌宠时间，等待期间可照常打工、出门、吃饭或串门。已有街坊入席后不可单方取消，但可随时对桌宠说“现在提前开席”，满员或 24 小时到期也会自动收束。'
                : '异步挂起不占桌宠时间，等待期间可照常打工、出门、吃饭或串门。仅未到期且城服允许取消的空桌可取消退费，费用只退原支付档。到期后可请桌宠按到期结果收席。有街坊入席后不可单方取消，但可随时对桌宠说“现在提前开席”，满员或 24 小时到期也会自动收束。';
              pCard.append(el('p', 'lf-muted', waitHint));
            }
            const hist = Array.isArray(pView.history) ? pView.history.slice(0, 20) : [];
            if (hist.length) {
              const hList = el('ul', 'lf-list');
              hList.setAttribute('data-party-history-list', '1');
              for (const h of hist) {
                const guests = Array.isArray(h.guests) ? h.guests : [];
                const guestSummary = guests.length
                  ? guests.map((g) => `${g.displayName || '街坊'}${g.giftName ? `（${g.giftName}）` : ''}`).join('、')
                  : '';
                const eggSummary = Array.isArray(h.eggHighlights) && h.eggHighlights.length
                  ? h.eggHighlights.map((e) => String(e.label || '')).filter(Boolean).join(' / ')
                  : '';
                const durTxt = fmtPartyDur(h.createdAt, h.settledAt);
                const startBit = h.createdAt ? `${fmtLocal(h.createdAt, 'hm')} 开席${durTxt ? ` · 历时 ${durTxt}` : ''}` : '';
                const bits = [
                  `【${h.theme || ''}】`,
                  h.scopeLabel || (h.scope === 'global' ? '全服' : '同城'),
                  h.reasonLabel || (h.npcFallback ? '熟脸街坊补位' : '已收束'),
                  startBit || (h.settledAt ? fmtLocal(h.settledAt, 'mdhm') : ''),
                  startBit && h.settledAt ? `收席 ${fmtLocal(h.settledAt, 'mdhm')}` : '',
                ].filter(Boolean);
                const detail = [
                  bits.join(' · '),
                  guestSummary ? `宾客：${guestSummary}` : '',
                  eggSummary ? `彩蛋：${eggSummary}` : '',
                  h.summaryText ? String(h.summaryText) : '',
                ].filter(Boolean).join(' ｜ ');
                const li = el('li', null);
                li.append(el('span', null, detail));
                const rd = h.rewardDelta && typeof h.rewardDelta === 'object' ? h.rewardDelta : null;
                if (rd) {
                  const rParts = [];
                  if (typeof rd.social === 'number' && rd.social > 0) rParts.push(`社交 +${rd.social}`);
                  if (typeof rd.fun === 'number' && rd.fun > 0) rParts.push(`娱乐 +${rd.fun}`);
                  if (typeof rd.mood === 'number' && rd.mood > 0) rParts.push(`心情 +${rd.mood}`);
                  if (rParts.length) {
                    const chip = el('span', 'lf-chip good', rParts.join(' · '));
                    chip.style.marginLeft = '6px';
                    li.append(chip);
                  }
                }
                li.append(buildPartyPhotoBtns(h.partyId, h.theme, h.photo));
                hList.append(li);
              }
              pCard.append(hList);
            }
          }
          pCard.append(el('p', 'lf-note-line', '本页不提供开席/赴约/取消等遥控按钮；支持「刷新」与本地「拍/重拍合照」留影。异步挂起不占桌宠时间，有街坊入席可提前开席，满员或 24 小时到期自动收束。'));
          socialSec.append(pCard);

          const jCard = el('div', 'lf-card');
          jCard.append(headingWithHelp('h3', '生活 × 旅行与近况', 'growth_journey_link', modal));
          const j = d.journey || {};
          if (!j.installed) {
            jCard.append(el('p', 'lf-muted', '未安装旅行扩展。'));
          } else {
            const archMap = { coastal: '海滨', watertown: '水乡', historic: '历史古城', mountain: '山城', plateau: '高原', metropolis: '都会', town: '小城' };
            const bandMap = { humid_south: '湿润南疆', dry_north: '干爽北方', highland: '高寒高原', subtropical: '亚热带', temperate: '温带四季' };
            const seasonMap = { spring: '春', summer: '夏', autumn: '秋', winter: '冬' };
            const wCodeMap = { clear: '晴', rain: '雨', snow: '雪', wind: '风', hot: '炎热', cold: '寒冷' };
            const geoTags = [
              j.cityArchetype ? (archMap[j.cityArchetype] || j.cityArchetype) : '',
              j.climateBand ? (bandMap[j.climateBand] || j.climateBand) : '',
              j.seasonTag ? `${seasonMap[j.seasonTag] || j.seasonTag}季` : '',
              j.weatherCode ? `气象:${wCodeMap[j.weatherCode] || j.weatherCode}` : '',
            ].filter(Boolean);
            const ul = el('ul', 'lf-list');
            const lifeHomeName = d.town?.name || '兰州';
            const effJPhase = effectivePanelPhase(d, j);
            const hereLabel = effJPhase === 'traveling'
              ? `🚄 在途（${j.city || '?'} → ${j.destinationCity || j.to || '下一站'}）`
              : effJPhase === 'staying'
                ? `🧳 外地旅居（${j.city || '外地'}）`
                : `📍 在主城居家${d.street ? `（${d.street}）` : ''}`;
            const journeyHomeMismatch = j.homeName && j.homeName !== lifeHomeName
              ? `环游出发地：${j.homeName}（与主城不一致，可在环游设置「常住主城」同步）`
              : '';
            for (const rowTxt of [
              `此刻所在：${hereLabel}`,
              `常驻主城：${lifeHomeName}${d.home?.tierLabel ? ` · ${d.home.tierLabel}` : ''}`,
              journeyHomeMismatch,
              j.seat ? `舱位：${j.seat}${j.seatMult && j.seatMult !== 1 ? `（×${j.seatMult}）` : ''}${j.transportMode ? ` · ${j.transportMode}` : ''}` : (j.transportMode ? `方式：${j.transportMode}` : ''),
              geoTags.length ? `地貌气候：${geoTags.join(' · ')}` : '',
              typeof j.upcomingTripDays === 'number' ? (j.upcomingTripDays <= 0 ? '启程倒计时：今日出发' : `启程倒计时：还有 ${j.upcomingTripDays} 天`) : '',
              j.tripWork ? `打工：${j.tripWork.gig}` : '',
              j.restUntil ? `休整至：${fmtLocal(j.restUntil, 'mdhm')}` : '',
              (j.partyWith && j.partyWith.length) ? `结伴（${j.partyDays || 0}天）：${j.partyWith.join('、')}` : '',
            ].filter(Boolean)) ul.append(el('li', null, rowTxt));
            jCard.append(ul);
          }
          socialSec.append(jCard);

          const gCard = el('div', 'lf-card');
          gCard.append(el('h3', null, '发零花钱（转入零花账户）'));
          const gc = d.giftCash || { todayTotal: 0, dailyCap: 500 };
          gCard.append(el('p', 'lf-sec lf-num', `今日已转 ${formatCash(gc.todayTotal)}${gc.dailyCap ? ` / 上限 ${formatCash(gc.dailyCap)}` : ''}`));
          const gRow = el('div', 'lf-form-row');
          const amtIn = document.createElement('input'); amtIn.type = 'number'; amtIn.className = 'lf-input'; amtIn.placeholder = '金额(元)'; amtIn.value = giftAmount;
          const noteIn = document.createElement('input'); noteIn.className = 'lf-input'; noteIn.placeholder = '附言（如：拿去吃顿好的、添点手信）';
          const gBtn = el('button', 'lf-btn sm primary', '转入零花钱'); gBtn.type = 'button';
          noteIn.value = giftNote;
          amtIn.addEventListener('input', () => { giftAmount = amtIn.value; });
          noteIn.addEventListener('input', () => { giftNote = noteIn.value; });
          amtIn.disabled = noteIn.disabled = gBtn.disabled = giftBusy;
          gBtn.addEventListener('click', async () => {
            if (giftBusy) return;
            const amount = Number(amtIn.value);
            if (!Number.isSafeInteger(amount) || amount <= 0) {
              giftMsg = '零花钱金额须为正整数元。';
              render(lastSnap);
              return;
            }
            if (noteIn.value.trim().length > 80 || brokenText.test(noteIn.value.trim())) {
              giftMsg = '附言需要完整文字，最多 80 个 UTF-16 码元。';
              render(lastSnap);
              return;
            }
            giftBusy = amtIn.disabled = noteIn.disabled = gBtn.disabled = true;
            let res;
            try {
              res = await ctx.invoke('giftCash', [{ amount, note: noteIn.value.trim() }]);
            } catch { /* 先核对流水，避免重复转入 */ }
            giftBusy = false;
            if (res?.ok === true) {
              giftMsg = res.message || '已转入零花钱';
              giftNote = '';
              giftAmount = '50';
              render(res);
            } else {
              giftMsg = writeError(res, '零花钱转入失败。');
              render(lastSnap);
            }
          });
          gRow.append(amtIn, noteIn, gBtn);
          gCard.append(gRow);
          if (giftMsg) gCard.append(el('p', 'lf-sec', giftMsg));
          gCard.append(el('p', 'lf-note-line', '零花钱仅用于饮食、旅途基础开销与小额手信，不影响自有资金账目。'));
          socialSec.append(gCard);

          // --- 子区 5：爱好与赛事（单 39 正式手账风只读卡片；未开二期 DLC 零占位、零遥控按钮） ---
          hobbySec.innerHTML = '';
          if (hasHobbies) {
            const hb = u2.hobbiesAndCompetition || {};
            const hbCard = el('div', 'lf-card');
            hbCard.setAttribute('data-hobbies-card', '1');
            const hbTitle = (hb.competition && hb.competition.title)
              ? `${hb.competition.title} · 爱好与赛事`
              : '爱好亲和度与 14 天周期赛事';
            hbCard.append(headingWithHelp('h3', hbTitle, 'growth_hobbies_comp', modal));
            const hbHobbies = Array.isArray(hb.hobbies) ? hb.hobbies : [];
            const hbCoreFallback = Array.isArray(hb.coreHobbies) ? hb.coreHobbies : [];
            if (hbHobbies.length) {
              hbCard.append(el('div', 'lf-sec', '6 大爱好亲和度（保底 20；仅连续 14 天以上无活动才按周缓慢回落）'));
              for (const h of hbHobbies) {
                const hVal = Math.max(0, Math.min(100, Number(h && h.value) || 0));
                const pWrap = el('div', 'lf-vital');
                pWrap.setAttribute('data-hobby-id', String((h && h.hobbyId) || ''));
                pWrap.append(el('span', 'k', formatHobbyLabel(h && h.hobbyId, h && h.label)));
                const trk = el('div', 'track');
                const fl = el('div', 'fill');
                fl.style.width = `${hVal}%`;
                fl.style.background = 'var(--cash-allow)';
                trk.append(fl);
                pWrap.append(trk, el('span', 'n', `${hVal}/100`));
                hbCard.append(pWrap);
              }
            } else if (hbCoreFallback.length) {
              const chips = el('div', 'lf-chips');
              for (const name of hbCoreFallback) {
                const labelTxt = typeof name === 'string'
                  ? formatHobbyLabel(name, name)
                  : formatHobbyLabel(name && name.hobbyId, name && name.label);
                chips.append(el('span', 'lf-chip', labelTxt));
              }
              hbCard.append(chips);
            } else {
              hbCard.append(el('p', 'lf-muted', '暂无爱好记录。'));
            }
            if (hb.activeSeason) hbCard.append(el('p', 'lf-muted', `当前赛季：${hb.activeSeason}`));

            const sched = hb.weeklyVenueSchedule || {};
            const slots = Array.isArray(hb.weeklyVenues)
              ? hb.weeklyVenues
              : (Array.isArray(sched.slots) ? sched.slots : []);
            const venueCard = el('div', 'lf-sec');
            venueCard.setAttribute('data-weekly-venues', '1');
            venueCard.append(el('strong', null, '本周城镇预告与票价（只读；公告与实扣共用同一张表）'));
            if (slots.length) {
              const ul = el('ul', 'lf-list');
              for (const s of slots) {
                const kindTxt = s.kind === 'outing' ? '出门' : '逛店';
                const priceTxt = s.currency === 'whale' ? `${s.ticketPrice}鲸` : `¥${s.ticketPrice}`;
                ul.append(el('li', null, `${s.title || s.venueName || '活动场馆'}（${formatHobbyLabel(s.hobbyId, s.hobbyLabel)} · ${kindTxt} · 票价 ${priceTxt} · ${s.durationMin} 分钟 · 可带回「${s.lootItem}」）`));
              }
              venueCard.append(ul);
            } else {
              venueCard.append(el('p', 'lf-muted', '本周暂无可用场次。'));
            }
            hbCard.append(venueCard);

            const comp = hb.competition || {};
            const compCard = el('div', 'lf-sec');
            compCard.setAttribute('data-competition-card', '1');
            compCard.append(el('strong', null, `${comp.title || '双周雅集'}${comp.cycleId ? `（第 ${String(comp.cycleId).replace(/^cycle[-_]?/i, '')} 期）` : ''}`));
            if (Number.isFinite(Number(comp.daysLeft))) {
              compCard.append(el('p', 'lf-muted', `距揭晓还有 ${Number(comp.daysLeft)} 天 · 报名费 ¥${comp.entryFee ?? 30}（仅自有资金）`));
            }
            const tracks = Array.isArray(comp.tracks) ? comp.tracks : [];
            if (tracks.length) {
              const tList = el('div', 'lf-chips');
              for (const tr of tracks) {
                const stateTxt = tr.settled ? '已结算' : tr.submitted ? '已交稿（成绩冻结）' : tr.entered ? '已报名待交稿' : '未报名';
                const resTxt = (tr.settled && tr.result && tr.result.rewardCash) ? ` · 奖金 ¥${tr.result.rewardCash}` : '';
                const chip = el('span', `lf-chip${tr.settled ? ' good' : tr.submitted ? ' info' : tr.entered ? ' own' : ''}`.trim(), `${formatCompTrackLabel(tr.track, tr.label)}：${stateTxt}${resTxt}`);
                chip.setAttribute('data-comp-track', String(tr.track || ''));
                tList.append(chip);
              }
              compCard.append(tList);
            } else {
              compCard.append(el('p', 'lf-muted', '四赛道状态待揭晓。'));
            }
            hbCard.append(compCard);

            const works = Array.isArray(hb.works) ? hb.works : [];
            const worksCard = el('div', 'lf-sec');
            worksCard.setAttribute('data-hobby-works', '1');
            worksCard.append(el('strong', null, '历史作品（点击查看全文）'));
            if (works.length) {
              const artList = el('div', 'lf-art-list');
              for (const art of works) {
                const artRow = el('div', 'lf-art-row');
                artRow.setAttribute('data-artifact-id', art && art.id ? art.id : '');
                artRow.append(el('strong', null, (art && (art.title || art.id)) || '未命名作品'));
                const artMeta = [art && art.dateKey, art && art.summary].filter(Boolean).join(' · ');
                if (artMeta) artRow.append(el('div', 'lf-muted', artMeta));
                const readBtn = el('button', 'lf-btn sm primary', '阅读全文');
                readBtn.type = 'button';
                readBtn.setAttribute('data-artifact-read', '1');
                readBtn.addEventListener('click', () => modal.openArtifact(art, ctx));
                artRow.append(readBtn);
                artList.append(artRow);
              }
              worksCard.append(artList);
            } else {
              worksCard.append(el('p', 'lf-muted', '还没有落盘的爱好作品。'));
            }
            hbCard.append(worksCard);
            hbCard.append(el('p', 'lf-note-line', '本页严格只读：练习、出门、逛店、报名与交稿都由桌宠在对话里自主决定，不提供任何遥控按钮；未开二期扩展包时本页零占位。'));
            hobbySec.append(hbCard);
          }
          return true;
        };

        pulseGrowth = bindLiveTicker(ctx, headerSlot, () => lastSnap, (fresh) => {
          if (typeof document !== 'undefined' && document.hidden) return false;
          if (isFullPanelSnap(fresh)) {
            if (lastSnap && !isFreshSnapshot(fresh, lastSnap)) return false;
            if (visible()) return updateGrowth(fresh);
            return render(fresh);
          }
          if (visible()) return refreshGrowth(false, { passive: true });
          if (subTab === 'social' && lastSnap?.hub?.enabled && lastSnap?.uiV2?.partySummary?.activeHosted) {
            return refreshPartyNow(false);
          }
          const epoch = tabEpoch;
          return ctx.invoke('snapshot', [{passive:true}]).then(f => {
            if (!alive || !mountGuard.isActive() || tabEpoch !== epoch || (typeof document !== 'undefined' && document.hidden) || isErrorPayload(f)) return false;
            if (lastSnap && (!isFullPanelSnap(f) || !isFreshSnapshot(f, lastSnap))) return false;
            return render(f);
          }).catch(() => { if (tabEpoch === epoch && !(typeof document !== 'undefined' && document.hidden)) updateLedger(); return false; });
        }, {
          active: () => visible() || (subTab==='ledger' && (lastSnap?.awaitingBoard || !!lastSnap?.uiV2?.modSlotCards?.some(c=>c?.modId==='life.mayor'))),
          firstRead:()=>subTab==='ledger' && lastSnap?.awaitingBoard,
          read: () => visible() ? refreshGrowth(true) : ctx.invoke('snapshot',[{passive:true}]),
          failed: () => visible() ? failed() : updateLedger(),
          sync: (fresh, current) => {
            if (typeof document !== 'undefined' && document.hidden) return;
            if (!visible()) return updateLedger(fresh);
            if (courseKey(fresh) !== courseKey(current)) updateGrowth(fresh);
            else stamp(fresh.snapshotAtMs);
          },
        });
        const onGrowthVis = () => {
          if (!alive || !mountGuard.isActive()) return;
          if (typeof document !== 'undefined' && document.hidden) {
            tabEpoch += 1;
            courseRead = null;
            if (refreshBtn) refreshBtn.disabled = false;
          }
          pulseGrowth();
        };
        document.addEventListener?.('visibilitychange', onGrowthVis);
        mountGuard.onCleanup(() => {
          alive = false;
          tabEpoch += 1;
          courseRead = null;
          document.removeEventListener?.('visibilitychange', onGrowthVis);
          pulseGrowth.dispose?.();
          modal.destroy();
        });

        await ctx.invoke('snapshot').then(render).catch((e) => {
          if (!alive || !mountGuard.isActive()) return;
          msg.textContent = (e && e.message) ? e.message : t(lang, 'empty');
        });
        return mountGuard.dispose;
      },
    },

    /* ==================================================================
     * 5. 扩展（extensions）—— 创意工坊 | 生图与素材 | 官方生态包 | 创作与偏好
     * ================================================================== */
    extensions: {
      async mount(ctx) {
        const lang = ctx.language === 'en' ? 'en' : 'zh';
        const wrap = el('div', 'lf');
        const msg = el('p', 'lf-muted', t(lang, 'loading'));
        wrap.append(msg);
        ctx.root.innerHTML = '';
        ctx.root.append(wrap);
        ensureStyle(ctx.root);

        const mountGuard = createMountGuard(ctx);
        const modal = createViewerModal(wrap);
        const navInit = consumePanelNavIntent('extensions', ctx);
        const legacyLibTabAlias = (v) => v === 'rules' || v === 'refs';
        const normalizeLibSubTab = (raw) => {
          const v = String(raw || '').trim();
          if (legacyLibTabAlias(v)) return 'library_rules';
          if (v === 'library_rules' || v === 'album' || v === 'settings') return v;
          return 'settings';
        };
        const initSubRaw = String(navInit.subTab || (ctx && ctx.initialSubTab) || '').trim();
        const initLibRaw = String((ctx && ctx.initialLibSubTab) || '').trim();
        let subTab = (legacyLibTabAlias(initSubRaw) || initSubRaw === 'library_rules') ? 'library' : ((initSubRaw && PANEL_VALID_EXT_SUBS.has(initSubRaw)) ? initSubRaw : 'library');
        let libSubTab = normalizeLibSubTab(
          initLibRaw || (legacyLibTabAlias(initSubRaw) || initSubRaw === 'library_rules' ? initSubRaw : ''),
        );
        let curCat = 'characters';
        let curOutfitSlot = 'all';
        let editingId = '';
        let editingVersion = '', editEpoch = 0;
        let policyDirty = false;
        let pendingDataUrls = [];
        let lastState = null;
        let modState = null;
        let modDraftDoc = null;
        let modCurCat = 'variation';
        let modCaptureKey = '';
        let wsSubTab = subTab === 'workshop' && navInit.studioTab === 'blueprints' ? 'blueprints' : 'installed';
        let wsCatFilter = 'all';
        let wsSearch = '';
        let wsBusy = false;
        let wsFeedback = '';
        let dlcBusy = false;
        let dlcFeedback = '';
        let dlcCompanionBusy = false;
        let dlcCompanionFeedback = '';
        let dlcCareerBusy = false;
        let dlcCareerFeedback = '';
        let styleFeedback = '';
        let noteDraft, noteBusy = false, noteRequest = 0;
        let quotaFeedback = '';
        let wsExpandedIds = new Set();
        let wsConfirmUninstallId = '';
        let wsMarketState = { loaded: false, loading: false, offline: false, reason: '', packs: [] };
        let alive = true;
        let wsSearchComposing = false;

        const cmpSemver = (a, b) => {
          const parse = (s) => {
            const m = /^v?(\d+)\.(\d+)\.(\d+)(?:-([0-9A-Za-z.-]+))?$/.exec(String(s || '').trim());
            if (!m) return { nums: [0, 0, 0], pre: [] };
            return { nums: [Number(m[1]), Number(m[2]), Number(m[3])], pre: m[4] ? m[4].split('.').filter(Boolean) : [] };
          };
          const pa = parse(a); const pb = parse(b);
          for (let i = 0; i < 3; i++) {
            if (pa.nums[i] !== pb.nums[i]) return pa.nums[i] > pb.nums[i] ? 1 : -1;
          }
          if (!pa.pre.length && !pb.pre.length) return 0;
          if (!pa.pre.length) return 1;
          if (!pb.pre.length) return -1;
          const n = Math.max(pa.pre.length, pb.pre.length);
          for (let i = 0; i < n; i++) {
            const sa = pa.pre[i]; const sb = pb.pre[i];
            if (sa === undefined) return -1;
            if (sb === undefined) return 1;
            const na = /^\d+$/.test(sa) ? Number(sa) : NaN;
            const nb = /^\d+$/.test(sb) ? Number(sb) : NaN;
            if (Number.isFinite(na) && Number.isFinite(nb)) {
              if (na !== nb) return na > nb ? 1 : -1;
            } else if (Number.isFinite(na) !== Number.isFinite(nb)) {
              return Number.isFinite(na) ? -1 : 1;
            } else if (sa !== sb) {
              return sa > sb ? 1 : -1;
            }
          }
          return 0;
        };

        const wsMarketFilterBar = el('div', 'lf-tabs');
        const wsMarketSearchRow = el('div', 'lf-form-row');
        const wsMarketSearchIn = document.createElement('input');
        wsMarketSearchIn.type = 'text';
        wsMarketSearchIn.className = 'lf-input';
        wsMarketSearchIn.placeholder = '搜索风物包名、作者或关键词…';
        const wsMarketRfBtn = el('button', 'lf-btn sm primary', '刷新工坊市场');
        wsMarketRfBtn.type = 'button';
        wsMarketSearchRow.append(wsMarketSearchIn, wsMarketRfBtn);
        const wsMarketListBox = el('div', null);
        const wsMarketWrap = el('div', null);
        wsMarketWrap.append(wsMarketFilterBar, wsMarketSearchRow, wsMarketListBox);

        const appendWorkshopPackActions = (actRow, packObj, dispName, onConfirmCancelRedraw) => {
          if (!packObj || packObj.isBuiltinNotebook) return;
          const toggleBtn = el('button', 'lf-btn sm', packObj.enabled ? '停用' : '启用');
          toggleBtn.type = 'button';
          toggleBtn.disabled = wsBusy || (!packObj.enabled && packObj.status === 'error');
          toggleBtn.addEventListener('click', () => {
            if (wsBusy) return;
            wsBusy = true;
            wsConfirmUninstallId = '';
            toggleBtn.disabled = true;
            ctx.invoke('togglePack', [{ modId: packObj.modId, enabled: !packObj.enabled }]).then((res) => {
              wsBusy = false;
              if (!alive) return;
              wsFeedback = (res && res.notice) || (res && res.ok ? `已${!packObj.enabled ? '启用' : '停用'}「${dispName}」✓` : (res && res.reason) || '操作失败');
              render(res && res.workshop ? res : lastState);
            }).catch((e) => {
              wsBusy = false;
              if (!alive) return;
              wsFeedback = (e && e.message) || '切换失败';
              render(lastState);
            });
          });
          actRow.append(toggleBtn);

          if (wsConfirmUninstallId === packObj.modId) {
            const confirmBtn = el('button', 'lf-btn sm danger', '确认卸载');
            confirmBtn.type = 'button';
            confirmBtn.disabled = wsBusy;
            confirmBtn.addEventListener('click', () => {
              if (wsBusy) return;
              wsBusy = true;
              confirmBtn.disabled = true;
              wsConfirmUninstallId = '';
              ctx.invoke('uninstallPack', [{ modId: packObj.modId }]).then((res) => {
                wsBusy = false;
                if (!alive) return;
                wsFeedback = (res && res.notice) || (res && res.ok ? `已卸载「${dispName}」` : (res && res.reason) || '卸载失败');
                render(res && res.workshop ? res : lastState);
              }).catch((e) => {
                wsBusy = false;
                if (!alive) return;
                wsFeedback = (e && e.message) || '卸载失败';
                render(lastState);
              });
            });
            const cancelBtn = el('button', 'lf-btn sm', '取消');
            cancelBtn.type = 'button';
            cancelBtn.addEventListener('click', () => { wsConfirmUninstallId = ''; onConfirmCancelRedraw(); });
            actRow.append(confirmBtn, cancelBtn);
          } else {
            const unBtn = el('button', 'lf-btn sm danger', '卸载');
            unBtn.type = 'button';
            unBtn.disabled = wsBusy;
            unBtn.addEventListener('click', () => {
              if (wsBusy) return;
              wsConfirmUninstallId = packObj.modId;
              onConfirmCancelRedraw();
            });
            actRow.append(unBtn);
          }
        };

        const renderWorkshopMarket = () => {
          if (!alive) return;
          const stNow = lastState || {};
          const wsNow = stNow.workshop || { installedPacks: [] };
          const packsNow = Array.isArray(wsNow.installedPacks) ? wsNow.installedPacks : [];
          wsMarketFilterBar.innerHTML = '';
          for (const [fk, fl] of [['all', '全部'], ['city', '城市'], ['job', '职业'], ['recipe', '菜谱工坊'], ['furniture', '家居'], ['photo', '照片']]) {
            const fb = el('button', 'lf-btn sm lf-tab', fl);
            fb.type = 'button';
            if (wsCatFilter === fk) fb.setAttribute('data-on', '1');
            fb.addEventListener('click', () => { wsCatFilter = fk; renderWorkshopMarket(); });
            wsMarketFilterBar.append(fb);
          }
          wsMarketRfBtn.textContent = wsMarketState.loading ? '刷新中…' : '刷新工坊市场';
          wsMarketRfBtn.disabled = wsMarketState.loading || wsBusy;

          wsMarketListBox.innerHTML = '';
          if (wsMarketState.offline || (!wsMarketState.packs.length && wsMarketState.reason)) {
            wsMarketListBox.append(el('div', 'lf-alert', wsMarketState.reason || '当前处于离线模式或暂未拉取到索引，本地已装包与 .zip 导入不受影响。'));
          }
          const qLow = wsSearch.trim().toLowerCase();
          const installedById = new Map(packsNow.map((x) => [x.modId, x]));
          const filteredMarket = (wsMarketState.packs || []).filter((mp) => {
            const tags = Array.isArray(mp.tags) ? mp.tags : [];
            const sm = mp.summary || {};
            const catOk = wsCatFilter === 'all'
              || tags.includes(wsCatFilter)
              || (wsCatFilter === 'city' && sm.cities > 0)
              || (wsCatFilter === 'job' && sm.jobs > 0)
              || (wsCatFilter === 'recipe' && sm.recipes > 0)
              || (wsCatFilter === 'furniture' && sm.furniture > 0)
              || (wsCatFilter === 'photo' && sm.photos > 0);
            if (!catOk) return false;
            if (!qLow) return true;
            return `${mp.modId} ${mp.name} ${mp.author || ''} ${mp.description || ''}`.toLowerCase().includes(qLow);
          });

          if (!filteredMarket.length && !wsMarketState.loading) {
            wsMarketListBox.append(el('p', 'lf-muted', wsMarketState.packs.length ? '没有匹配筛选条件的市场风物包。' : '点击「刷新工坊市场」拉取最新社区索引，或使用上方「导入本地 .zip」。'));
          } else {
            for (const mp of filteredMarket) {
              const mCard = el('div', 'lf-studio-card');
              const mTop = el('div', 'lf-mkt-head');
              const inst = installedById.get(mp.modId);
              const mBadges = el('div', 'lf-chips');
              if (inst) {
                const stChip = inst.status === 'error'
                  ? el('span', 'lf-chip bad', '🔴 校验未通过')
                  : inst.enabled
                    ? el('span', 'lf-chip good', '🟢 已启用')
                    : el('span', 'lf-chip warn', '⏸️ 已停用');
                mBadges.append(stChip);
              }
              mBadges.append(el('span', 'lf-chip good', '零额外词元'));
              mTop.append(
                el('strong', null, `${mp.name} v${mp.version}${mp.author ? ` · ${mp.author}` : ''}`),
                mBadges,
              );
              mCard.append(mTop);
              if (mp.description) mCard.append(el('div', 'lf-sec', mp.description));
              const sm = mp.summary || {};
              mCard.append(el('div', 'lf-muted', `${sm.cities || 0} 城 · ${sm.jobs || 0} 职 · ${sm.recipes || 0} 配方 · ${sm.furniture || 0} 家具 · ${sm.photos || 0} 照片`));

              const instVer = inst && inst.manifest ? inst.manifest.version : '';
              const verCmp = inst ? cmpSemver(mp.version, instVer) : 1;
              const btnLabel = !inst
                ? '一键安装'
                : verCmp > 0
                  ? `更新到 v${mp.version}`
                  : verCmp === 0
                    ? '已安装'
                    : `本地版本更新 (v${instVer})`;
              const isNewerOrInstallable = !inst || verCmp > 0;
              const instBtn = el('button', isNewerOrInstallable ? 'lf-btn sm primary' : 'lf-btn sm', btnLabel);
              instBtn.type = 'button';
              instBtn.disabled = wsBusy || !isNewerOrInstallable;
              instBtn.addEventListener('click', () => {
                wsBusy = true;
                wsFeedback = `正在下载校验「${mp.name}」…`;
                render(lastState);
                ctx.invoke('installFromCatalog', [{ modId: mp.modId }]).then((res) => {
                  wsBusy = false;
                  if (!alive) return;
                  if (res && res.ok) {
                    wsFeedback = `已安装「${mp.name}」v${mp.version} ✓`;
                    render(res);
                  } else {
                    wsFeedback = (res && res.reason) ? res.reason : '安装失败';
                    render(lastState);
                  }
                }).catch((e) => {
                  wsBusy = false;
                  if (!alive) return;
                  wsFeedback = (e && e.message) || '安装失败';
                  render(lastState);
                });
              });
              const mAct = el('div', 'lf-form-row');
              mAct.append(instBtn);
              if (inst && !inst.isBuiltinNotebook) {
                const dispName = (inst.manifest && inst.manifest.name) || mp.name || mp.modId;
                appendWorkshopPackActions(mAct, inst, dispName, renderWorkshopMarket);
              }
              mCard.append(mAct);
              wsMarketListBox.append(mCard);
            }
          }
        };

        wsMarketSearchIn.addEventListener('compositionstart', () => { wsSearchComposing = true; });
        wsMarketSearchIn.addEventListener('compositionend', () => {
          wsSearchComposing = false;
          wsSearch = wsMarketSearchIn.value;
          renderWorkshopMarket();
        });
        wsMarketSearchIn.addEventListener('input', () => {
          wsSearch = wsMarketSearchIn.value;
          if (!wsSearchComposing) renderWorkshopMarket();
        });
        wsMarketRfBtn.addEventListener('click', () => {
          if (wsMarketState.loading || wsBusy) return;
          wsMarketState.loading = true;
          renderWorkshopMarket();
          ctx.invoke('fetchCatalog', [{ forceRefresh: true }]).then((res) => {
            if (!alive) return;
            wsMarketState = {
              loaded: true,
              loading: false,
              offline: Boolean(!res || res.offline || !res.ok),
              reason: (res && res.reason) || '',
              packs: (res && Array.isArray(res.packs)) ? res.packs : [],
            };
            renderWorkshopMarket();
          }).catch((e) => {
            if (!alive) return;
            wsMarketState = { loaded: true, loading: false, offline: true, reason: (e && e.message) || '刷新失败', packs: [] };
            renderWorkshopMarket();
          });
        });

        const headerSlot = el('div', null);
        const subBar = el('div', 'lf-sub-bar');
        const subCapSlot = el('div', null);
        const helpBtnSlot = el('div', null);
        subBar.append(subCapSlot, helpBtnSlot);
        const workshopSec = el('div', 'lf-subpanel');
        const libSec = el('div', 'lf-subpanel');
        const officialSec = el('div', 'lf-subpanel');
        const prefsSec = el('div', 'lf-subpanel');
        wrap.append(headerSlot, subBar, workshopSec, libSec, officialSec, prefsSec);

        const wsCard = el('div', 'lf-card');
        const wsHead = el('div', 'lf-mkt-head');
        const wsHeadTitle = el('h3', null, '创意工坊');
        const wsHeadInfo = el('span', 'lf-chip good');
        wsHead.append(wsHeadTitle, wsHeadInfo);
        const wsTopBar = el('div', 'lf-form-row');
        const wsFeedbackLine = el('p', 'lf-sec', '');
        wsFeedbackLine.hidden = true;
        const wsCapsHolder = el('div', null);
        const wsInstalledListBox = el('div', null);
        const blueprintBox = el('div', 'lf-blueprint');
        const showBook = createBlueprintBook(ctx, modal, blueprintBox, mountGuard.isActive, blueprints => {
          if (!mountGuard.isActive()) return;
          render({ ...lastState, workshop: { ...lastState.workshop, blueprints } });
        });
        wsCard.append(wsHead, wsTopBar, wsFeedbackLine, wsCapsHolder, blueprintBox, wsInstalledListBox, wsMarketWrap);
        workshopSec.append(wsCard);

        const CAT_LABELS = { characters: '出镜伙伴', outfits: '服饰', scenes: '场景', props: '道具' };
        const DEFAULT_OUTFIT_SLOTS = {
          set: '整套穿搭',
          top: '上衣',
          bottom: '裤子/裙子',
          outerwear: '外套',
          shoes: '鞋子',
          socks: '袜子',
          scarf: '围巾/披肩',
          headwear: '发饰/帽子',
          glasses: '眼镜',
          earrings: '耳饰',
          necklace: '项链',
          wrist: '腕饰',
          bag: '包包',
          accessory: '其他配饰',
        };

        // --- 生图与素材（3 轻胶囊：生图设置 / 换装间与提示词 / 相册与拍照） ---
        const libCapSlot = el('div', null);
        const libSettingsSec = el('div', 'lf-subpanel');
        const libRulesSec = el('div', 'lf-subpanel');
        libRulesSec.setAttribute('data-lib-rules-sec', '1');
        const libAlbumSec = el('div', 'lf-subpanel');
        const libRefsSec = el('div', 'lf-subpanel');
        libRefsSec.setAttribute('data-lib-refs-sec', '1');

        const guideCard = el('div', 'lf-guide-box');
        guideCard.innerHTML = '<strong>生活生图与模块化提示词上手 3 步</strong>';
        const guideUl = el('ul');
        guideUl.append(
          el('li', null, '① 在「⚙️ 生图设置」启用并选定服务商（留空密钥自动沿用环游扩展密钥）。换装拍摄需要支持参考图的后端。'),
          el('li', null, '② 在「🎨 换装间与提示词 → 整理」录入素材、上传参考图和调整留影策略，回到换装间选好搭配直接拍。'),
          el('li', null, '③ 在同页下半区「场景与画风提示词规则 + 提示词中心」查看固定核心只读规则或接入中心只读发布包，随后到「🖼️ 相册与拍照」预览提示词、手动拍照或按当前/原记录重拍。'),
        );
        guideCard.append(guideUl);

        const imgCard = el('div', 'lf-card');
        imgCard.append(headingWithHelp('h3', '生图后端、提示词来源与相册设置', 'ext_image_config', modal));
        const PROVIDER_TO_PAIR = {
          doubao: { protocol: 'openai', preset: 'doubao' },
          openai: { protocol: 'openai', preset: 'openai' },
          qwen: { protocol: 'qwen', preset: 'qwen' },
          gemini: { protocol: 'gemini', preset: 'gemini' },
          custom: { protocol: 'openai', preset: 'custom' },
          comfyui: { protocol: 'comfyui', preset: 'custom' },
        };
        const pairToProvider = (protocol, preset) => {
          if (protocol === 'comfyui') return 'comfyui';
          if (protocol === 'qwen') return 'qwen';
          if (protocol === 'gemini') return 'gemini';
          if (preset === 'doubao') return 'doubao';
          if (preset === 'openai') return 'openai';
          return 'custom';
        };
        const icEnabledChk = document.createElement('input'); icEnabledChk.type = 'checkbox';
        const icUseRefsChk = document.createElement('input'); icUseRefsChk.type = 'checkbox';
        const icUseRefsLabel = el('span', null, '携带参考图');
        const icProvider = document.createElement('select'); icProvider.className = 'lf-select';
        for (const [v, lab] of [
          ['doubao', '豆包 / 方舟 (doubao)'],
          ['openai', 'OpenAI 官方 / GPT-Image'],
          ['qwen', '阿里云千问 (qwen)'],
          ['gemini', 'Gemini 原生 (gemini)'],
          ['custom', '自定义 OpenAI 兼容'],
          ['comfyui', '本地 ComfyUI 工作流'],
        ]) {
          const o = document.createElement('option'); o.value = v; o.textContent = lab; icProvider.append(o);
        }
        const icWatermark = document.createElement('select'); icWatermark.className = 'lf-select';
        for (const [v, lab] of [['auto', '水印：自动（方舟/千问/Gemini 不裁）'], ['crop', '水印：强制裁剪 8%'], ['off', '水印：关闭']]) {
          const o = document.createElement('option'); o.value = v; o.textContent = lab; icWatermark.append(o);
        }
        const icSource = document.createElement('select'); icSource.className = 'lf-select';
        for (const [v, lab] of [['builtin', '提示词来源：内置（本扩展模块/经典）'], ['center', '提示词来源：外部提示词中心（只读发布包）']]) {
          const o = document.createElement('option'); o.value = v; o.textContent = lab; icSource.append(o);
        }
        const icCenterState = el('span', 'lf-chip info', '');
        const icCapsLine = el('p', 'lf-muted', '');
        const icApi = document.createElement('input'); icApi.className = 'lf-input'; icApi.placeholder = '接口地址（ComfyUI 如 http://127.0.0.1:8188）';
        const icModel = document.createElement('input'); icModel.className = 'lf-input'; icModel.placeholder = '模型名';
        const icSize = document.createElement('input'); icSize.className = 'lf-input'; icSize.placeholder = '尺寸（如 2048x2048）';
        const icKey = document.createElement('input'); icKey.className = 'lf-input'; icKey.type = 'password'; icKey.placeholder = '生图密钥（留空保留）';
        const icWorkflow = document.createElement('textarea'); icWorkflow.className = 'lf-textarea'; icWorkflow.placeholder = 'ComfyUI 工作流 JSON（留空保留）';
        const icPromptNode = document.createElement('input'); icPromptNode.className = 'lf-input'; icPromptNode.placeholder = '正向节点编号（留空自动定位）';
        const icNegativeNode = document.createElement('input'); icNegativeNode.className = 'lf-input'; icNegativeNode.placeholder = '负向节点编号（留空自动定位）';
        const icComfyProbeLine = el('div', 'lf-muted', '');
        const icPhotoDir = document.createElement('input'); icPhotoDir.className = 'lf-input'; icPhotoDir.placeholder = '独立相册路径（默认：数据目录下生活相册）';
        const icSaveBtn = el('button', 'lf-btn sm primary', '保存生图设置'); icSaveBtn.type = 'button';
        const icMsg = el('span', 'lf-muted', '');
        const icR0 = el('div', 'lf-form-row'); icR0.append(icSource, icCenterState);
        const icR1 = el('div', 'lf-form-row');
        icR1.append(icEnabledChk, el('span', null, '开启生活留影'), icProvider, icUseRefsChk, icUseRefsLabel, icWatermark);
        const icR2 = el('div', 'lf-form-row'); icR2.append(icApi, icModel, icSize);
        const icComfyBox = el('div', null);
        const icComfyNodeRow = el('div', 'lf-form-row');
        icComfyNodeRow.append(icPromptNode, icNegativeNode);
        icComfyBox.append(icWorkflow, icComfyNodeRow, icComfyProbeLine);
        const icR3 = el('div', 'lf-form-row'); icR3.append(icKey, icPhotoDir, icSaveBtn, icMsg);
        const syncProviderVisibility = () => {
          const isComfy = icProvider.value === 'comfyui';
          icUseRefsChk.hidden = isComfy;
          icUseRefsLabel.hidden = isComfy;
          icWatermark.hidden = isComfy;
          icModel.hidden = isComfy;
          icKey.hidden = isComfy;
          icComfyBox.hidden = !isComfy;
        };
        icProvider.addEventListener('change', syncProviderVisibility);
        syncProviderVisibility();
        imgCard.append(icR0, icCapsLine, icR1, icR2, icComfyBox, icR3);

        const policyCard = el('div', 'lf-card');
        policyCard.append(headingWithHelp('h3', '自动留影策略', 'ext_auto_photo_policy', modal));
        const polSel = document.createElement('select'); polSel.className = 'lf-select';
        for (const [v, lab] of [['off', '静默（仅手动或明确要求）'], ['milestone', '重要时刻（迁居/升职/重要经历）'], ['active', '积极留影（日常活动也会拍）']]) {
          const o = document.createElement('option'); o.value = v; o.textContent = lab; polSel.append(o);
        }
        const polCooldownIn = document.createElement('input'); polCooldownIn.type = 'number'; polCooldownIn.className = 'lf-input'; polCooldownIn.min = '0'; polCooldownIn.max = '1440'; polCooldownIn.placeholder = '冷却分钟（默认 60）';
        const polSaveBtn = el('button', 'lf-btn sm primary', '保存留影策略'); polSaveBtn.type = 'button';
        const polMsg = el('span', 'lf-muted', '');
        const polRow = el('div', 'lf-form-row');
        polRow.append(polSel, polCooldownIn, polSaveBtn, polMsg);
        policyCard.append(polRow);
        libSettingsSec.append(guideCard, imgCard);
        polCooldownIn.setAttribute('aria-label', '冷却分钟');
        policyCard.append(el('p', 'lf-sec', '冷却分钟数同时适用于自动照与换装照。设为 0 可连续拍摄，注意费用。'));

        const ipcCard = el('div', 'lf-card v31-rule-card');
        ipcCard.setAttribute('data-ipc-card', '1');
        const ipcCardTitle = el('h3', null, '提示词中心 IPC/1（预览与迁移导出）');
        ipcCard.append(ipcCardTitle);
        const ipcLockBanner = el('div', 'lf-diff-box', '🔒 当前提示词来源为外部「生图提示词中心」：下方本地模块化编辑已锁定，仅可只读预览发布包或导出旧版提示词 JSON。');
        ipcLockBanner.hidden = true;
        ipcLockBanner.setAttribute('data-ipc-lock-banner', '1');
        const ipcStatusLine = el('p', 'lf-muted', '');
        const ipcDirIn = document.createElement('input'); ipcDirIn.className = 'lf-input'; ipcDirIn.placeholder = '中心预览补充描述（可选）';
        const ipcPrevBtn = el('button', 'lf-btn sm primary', '只读预览中心提示词'); ipcPrevBtn.type = 'button';
        ipcPrevBtn.setAttribute('data-ipc-preview-btn', '1');
        const ipcExpBtn = el('button', 'lf-btn sm', '导出旧版提示词 JSON'); ipcExpBtn.type = 'button';
        ipcExpBtn.setAttribute('data-ipc-export-btn', '1');
        const ipcCopyBtn = el('button', 'lf-btn sm', '复制导出 JSON'); ipcCopyBtn.type = 'button';
        ipcCopyBtn.setAttribute('data-ipc-copy-btn', '1');
        ipcCopyBtn.hidden = true;
        const ipcMsg = el('span', 'lf-muted', '');
        const ipcOutPre = el('pre', 'lf-preview-pre'); ipcOutPre.hidden = true;
        let ipcLastExportJson = '';
        const ipcRow = el('div', 'lf-form-row');
        ipcRow.append(ipcDirIn, ipcPrevBtn, ipcExpBtn, ipcCopyBtn, ipcMsg);
        ipcCard.append(ipcLockBanner, ipcStatusLine, ipcRow, ipcOutPre);

        const modCard = el('div', 'lf-card v31-rule-card');
        const modCardTitle = el('h3', null, '本地模块化生图提示词（原作者 frost77r · AI 草稿审核）');
        modCard.append(modCardTitle);
        const modEnabled = document.createElement('input'); modEnabled.type = 'checkbox';
        const modStrat = document.createElement('select'); modStrat.className = 'lf-select';
        for (const [v, lab] of [['modules', '模块化'], ['combined', '经典组合（旧版兼容）']]) {
          const o = document.createElement('option'); o.value = v; o.textContent = lab; modStrat.append(o);
        }
        const modTopRow = el('div', 'lf-form-row');
        modTopRow.append(modEnabled, el('span', null, '启用模块化'), modStrat);
        const modDraftBox = el('div', 'lf-diff-box'); modDraftBox.hidden = true;
        const modLockedCoreBox = el('div', 'lf-mod-locked-cores');
        const modCatBar = el('div', 'lf-tabs');
        const modListBox = el('div', null);
        const modDirIn = document.createElement('input'); modDirIn.className = 'lf-input'; modDirIn.placeholder = '预览场景补充描述';
        const modPreviewBtn = el('button', 'lf-btn sm', '实时预览生活场景提示词'); modPreviewBtn.type = 'button';
        const modSaveBtn = el('button', 'lf-btn sm primary', '保存提示词模块'); modSaveBtn.type = 'button';
        const modResetBtn = el('button', 'lf-btn sm', '恢复默认'); modResetBtn.type = 'button';
        const modMsg = el('span', 'lf-muted', '');
        const modPre = el('pre', 'lf-preview-pre'); modPre.hidden = true;
        const modActRow = el('div', 'lf-form-row');
        modActRow.append(modDirIn, modPreviewBtn, modSaveBtn, modResetBtn, modMsg);
        modCard.append(modTopRow, modDraftBox, modLockedCoreBox, modCatBar, modListBox, modActRow, modPre);
        libRulesSec.append(el('p', 'lf-sec', '场景与画风提示词规则 + 提示词中心'), ipcCard, modCard);

        const albumCard = el('div', 'lf-card');
        albumCard.append(headingWithHelp('h3', '独立生活相册与手动拍照', 'ext_album_manual', modal));
        const shTitle = document.createElement('input'); shTitle.className = 'lf-input'; shTitle.placeholder = '标题（可选）';
        const shSubj = document.createElement('select'); shSubj.className = 'lf-select';
        for (const [v, lab] of [
          ['daily', '日常随拍'],
          ['home', '居家时光'],
          ['meal', '下厨餐食'],
          ['work', '工作忙碌'],
          ['street', '街头漫步'],
          ['farm', '农牧田园'],
          ['hobby', '读书手作'],
          ['party', '宴会合照'],
        ]) {
          const o = document.createElement('option'); o.value = v; o.textContent = lab; shSubj.append(o);
        }
        const shDir = document.createElement('input'); shDir.className = 'lf-input'; shDir.placeholder = '补充方向 / 景别要求（可选）';
        const shPinChk = document.createElement('input'); shPinChk.type = 'checkbox';
        const shPrevBtn = el('button', 'lf-btn sm', '预览本张提示词'); shPrevBtn.type = 'button';
        const shBtn = el('button', 'lf-btn sm primary', '立即拍一张'); shBtn.type = 'button';
        const shMsg = el('span', 'lf-muted', '');
        const shRow = el('div', 'lf-form-row');
        shRow.append(shTitle, shSubj, shDir, shPinChk, el('span', null, '同步挂客厅照片墙'), shPrevBtn, shBtn, shMsg);
        const shPrevPre = el('pre', 'lf-preview-pre'); shPrevPre.hidden = true;
        const albumMeta = el('p', 'lf-muted', '');
        const albumPager = el('div', 'lf-form-row');
        const albumGrid = el('div', 'lf-photo-grid');
        albumCard.append(shRow, shPrevPre, albumMeta, albumGrid, albumPager);
        libAlbumSec.append(albumCard);

        const refCard = el('div', 'lf-card lf-dress');
        const organize = el('details', 'lf-fold lf-dress-tools');
        const organizeTitle = el('summary', null, '整理');
        const organizeHint = el('span', 'hint', '上传 · 编辑 · 分类 · 留影策略');
        organizeTitle.append(organizeHint);
        organize.addEventListener('toggle', () => {
          organizeHint.textContent = organize.open ? '收起整理，返回搭配' : '上传 · 编辑 · 分类 · 留影策略';
        });
        refCard.append(headingWithHelp('h3', '换装间', 'ext_ref_library', modal));
        const tabsBar = el('div', 'lf-tabs');
        const slotBar = el('div', 'lf-tabs');
        slotBar.hidden = true;
        const refGrid = el('div', 'lf-lib-grid');
        const formFold = el('details', 'lf-fold');
        const formTitle = el('span', null, '新增参考素材');
        const formSum = el('summary', null); formSum.append(formTitle, el('span', 'hint', '点击展开'));
        const nameIn = document.createElement('input'); nameIn.className = 'lf-input'; nameIn.placeholder = '名称（如 格纹百褶裙 / 克罗艾）';
        const aliasIn = document.createElement('input'); aliasIn.className = 'lf-input'; aliasIn.placeholder = '别名，逗号分隔（可选）';
        const tagIn = document.createElement('input'); tagIn.className = 'lf-input'; tagIn.placeholder = '标签，逗号分隔（可选）';
        const slotSel = document.createElement('select'); slotSel.className = 'lf-select';
        for (const [sk, sl] of Object.entries(DEFAULT_OUTFIT_SLOTS)) {
          const op = document.createElement('option'); op.value = sk; op.textContent = sl; slotSel.append(op);
        }
        slotSel.hidden = true;
        const appIn = document.createElement('textarea'); appIn.className = 'lf-textarea'; appIn.placeholder = '画面外观描述（会拼进生图提示词）';
        const dropZone = el('button', 'lf-drop', '点击选择或拖入 1–4 张参考图（换装用首图，编辑留空保留原图）');
        dropZone.type = 'button';
        const fileInput = document.createElement('input');
        fileInput.type = 'file';
        fileInput.accept = 'image/png,image/jpeg,image/webp';
        fileInput.multiple = true;
        fileInput.hidden = true;
        const previewBox = el('div', 'lf-lib-thumbs');
        previewBox.style.marginBottom = '6px';
        const clearImgRow = el('div', 'lf-form-row');
        clearImgRow.hidden = true;
        const clearImgChk = document.createElement('input'); clearImgChk.type = 'checkbox';
        clearImgRow.append(clearImgChk, el('span', 'lf-muted', '清空这条素材原有的参考图'));
        const saveRefBtn = el('button', 'lf-btn sm primary', '保存素材'); saveRefBtn.type = 'button';
        const cancelEditBtn = el('button', 'lf-btn sm', '清空 / 取消编辑'); cancelEditBtn.type = 'button';
        cancelEditBtn.hidden = true;
        const refMsg = el('span', 'lf-muted', '');
        const formBody = el('div', null);
        const nameRow = el('div', 'lf-form-row');
        nameRow.append(nameIn, aliasIn, tagIn, slotSel);
        const refBtnRow = el('div', 'lf-form-row');
        refBtnRow.append(saveRefBtn, cancelEditBtn, refMsg);
        formBody.append(nameRow, appIn, dropZone, fileInput, previewBox, clearImgRow, refBtnRow);
        formFold.append(formSum, formBody);
        organize.append(organizeTitle, tabsBar, slotBar, formFold, refGrid, policyCard);
        refCard.append(organize);
        libRefsSec.append(refCard);
        libSec.append(libCapSlot, libSettingsSec, libRefsSec, libRulesSec, libAlbumSec);

        const renderPreviewUrls = (urls) => {
          previewBox.innerHTML = '';
          for (const u of (urls || [])) {
            const img = document.createElement('img');
            img.src = u;
            previewBox.append(img);
          }
        };

        const readRefImages = (files) => {
          if (typeof FileReader !== 'function') return;
          const picked = Array.from(files || []);
          if (!picked.length) return;
          const epoch = ++editEpoch;
          pendingDataUrls = [];
          saveRefBtn.disabled = true;
          if (picked.length > 4 || picked.some(f => !/^image\/(png|jpeg|webp)$/.test(f.type))) {
            refMsg.textContent = '请重新选择 1–4 张 PNG、JPEG 或 WebP 图片，或取消编辑。';
            return;
          }
          refMsg.textContent = '读取图片中…';
          Promise.all(picked.map((f) => new Promise((res, reject) => {
            const fr = new FileReader();
            fr.onload = () => {
              const img = el('img');
              img.onload = () => res(fr.result);
              img.onerror = reject;
              img.src = fr.result;
            };
            fr.onerror = reject;
            fr.readAsDataURL(f);
          }))).then((urls) => {
            if (!alive || editEpoch !== epoch) return;
            pendingDataUrls = urls;
            clearImgChk.checked = false;
            saveRefBtn.disabled = false;
            refMsg.textContent = '';
            renderPreviewUrls(pendingDataUrls);
          }).catch(() => {
            if (editEpoch === epoch) refMsg.textContent = '图片读取失败，请重新选图或取消编辑。';
          });
        };
        dropZone.addEventListener('click', () => fileInput.click());
        fileInput.addEventListener('change', () => readRefImages(fileInput.files));
        dropZone.addEventListener('dragover', (e) => { if (e && e.preventDefault) e.preventDefault(); });
        dropZone.addEventListener('drop', (e) => {
          if (e && e.preventDefault) e.preventDefault();
          readRefImages(e && e.dataTransfer && e.dataTransfer.files);
        });

        const resetRefForm = () => {
          editEpoch++;
          editingId = '';
          editingVersion = '';
          saveRefBtn.disabled = false;
          refMsg.textContent = '';
          fileInput.value = '';
          nameIn.value = '';
          aliasIn.value = '';
          tagIn.value = '';
          slotSel.value = 'set';
          appIn.value = '';
          pendingDataUrls = [];
          clearImgChk.checked = false;
          clearImgRow.hidden = true;
          cancelEditBtn.hidden = true;
          previewBox.innerHTML = '';
          slotSel.hidden = curCat !== 'outfits';
          appIn.placeholder = curCat === 'characters'
            ? '出镜伙伴的外貌特征（建议只描述面容与身份，衣饰另选）'
            : '画面外观描述（会拼进生图提示词）';
          formTitle.textContent = `+ 在「${CAT_LABELS[curCat] || curCat}」新增参考素材`;
        };
        cancelEditBtn.addEventListener('click', () => { resetRefForm(); refMsg.textContent = ''; });

        const openRefEditor = (category, it) => {
          curCat = category;
          curOutfitSlot = 'all';
          resetRefForm();
          organize.open = true;
          render(lastState);
          if (it) {
            editingId = it.id;
            editingVersion = it.version;
            nameIn.value = it.name || '';
            aliasIn.value = (it.aliases || []).join(', ');
            tagIn.value = (it.tags || []).join(', ');
            slotSel.value = it.slot || 'set';
            appIn.value = it.appearance || '';
            clearImgRow.hidden = !it.images?.length;
            renderPreviewUrls(it.imagePreviews);
            formTitle.textContent = '编辑「' + CAT_LABELS[curCat] + '」 · ' + it.name;
          } else if (category === 'outfits') {
            slotSel.value = ({ clothes: 'top', jewelry: 'headwear', shoes: 'shoes', bag: 'bag' })[shelf] || 'set';
          }
          cancelEditBtn.hidden = false;
          formFold.open = true;
          formFold.scrollIntoView?.({ block: 'center' });
        };

        const renderModules = () => {
          if (!modState) return;
          if (!modDraftDoc) modDraftDoc = JSON.parse(JSON.stringify(modState.document));
          const isCenter = (lastState?.imageConfig?.promptSource === 'center');
          // 单 12：规则层唯一来源 —— 只突出当前生效的规则源，未启用的卡片不再并列造成「两套都在生效」错觉。
          // 经典字段（imageStyle/imageCast/imageStyleCast）仅保留读取兼容，不在面板抢占当前规则源。
          ipcCard.hidden = !isCenter;
          modCard.hidden = isCenter;
          ipcCard.className = 'lf-card v31-rule-card' + (isCenter ? ' v31-active' : '');
          modCard.className = 'lf-card v31-rule-card' + (isCenter ? '' : ' v31-active');
          ipcCardTitle.textContent = isCenter
            ? '✅ 当前生效 · 提示词中心 IPC/1（只读预览与迁移导出）'
            : '提示词中心 IPC/1（未启用）';
          modCardTitle.textContent = isCenter
            ? '本地模块化生图提示词（未启用）'
            : '✅ 当前生效 · 本地模块化生图提示词（原作者 frost77r · AI 草稿审核）';
          ipcLockBanner.hidden = !isCenter;
          modEnabled.checked = Boolean(modDraftDoc.enabled);
          modEnabled.disabled = isCenter;
          modStrat.value = modDraftDoc.strategy || 'modules';
          modStrat.disabled = isCenter;
          modPreviewBtn.disabled = isCenter;
          modSaveBtn.disabled = isCenter;
          modResetBtn.disabled = isCenter;
          modDirIn.disabled = isCenter;
          if (modCurCat === 'identity') modCurCat = 'variation';
          const MOD_CATS = { variation: '场景变化', presentation: '画面构图', quality: '画质细节' };
          modLockedCoreBox.innerHTML = '';
          modLockedCoreBox.append(el('h4', null, '固定核心规则（只读 · 不可修改）'));
          const defaultsMods = Array.isArray(modState.defaults?.modules) ? modState.defaults.modules : [];
          for (const id of MOD_LOCKED_CORE_IDS) {
            const def = defaultsMods.find((m) => m.id === id)
              || (modDraftDoc.modules || []).find((m) => m.id === id)
              || { id, name: id, prompt: '' };
            const coreCard = el('div', 'lf-mod-card lf-locked-core');
            coreCard.setAttribute('data-locked-core', id);
            coreCard.append(
              el('strong', null, `${def.name}（固定核心 · 只读）`),
              el('pre', 'lf-preview-pre', def.prompt || ''),
            );
            modLockedCoreBox.append(coreCard);
          }
          modDraftBox.innerHTML = '';
          const pend = modState.pending && modState.pending.base === modState.reviewRevision ? modState.pending : null;
          modDraftBox.hidden = !pend;
          if (pend) {
            modDraftBox.append(el('div', null, '检测到待审 AI 模块草稿（仅需确认后才生效）：'));
            const acc = el('button', 'lf-btn sm primary', '采纳草稿'); acc.type = 'button';
            acc.disabled = isCenter;
            acc.addEventListener('click', () => {
              ctx.invoke('moduleSave', [{ document: pend.document, revision: modState.revision, pendingRevision: pend.revision }])
                .then((nr) => {
                  if (nr && nr.ok === false) {
                    modMsg.textContent = (nr.error && nr.error.message) || nr.reason || '采纳失败';
                    return;
                  }
                  modState = nr; modDraftDoc = null; modMsg.textContent = '已采纳 ✓'; renderModules();
                })
                .catch((e) => { modMsg.textContent = (e && e.message) || '采纳失败'; });
            });
            const dis = el('button', 'lf-btn sm', '丢弃'); dis.type = 'button';
            dis.disabled = isCenter;
            dis.addEventListener('click', () => {
              ctx.invoke('moduleDiscardPending', [{ revision: pend.revision }])
                .then((nr) => {
                  if (nr && nr.ok === false) {
                    modMsg.textContent = (nr.error && nr.error.message) || nr.reason || '丢弃失败';
                    return;
                  }
                  modState = nr; renderModules();
                })
                .catch((e) => { modMsg.textContent = (e && e.message) || '丢弃失败'; });
            });
            modDraftBox.append(acc, dis);
          }
          modCatBar.innerHTML = '';
          for (const [ck, cl] of Object.entries(MOD_CATS)) {
            const cnt = (modDraftDoc.modules || []).filter((m) => m.category === ck).length;
            const b = el('button', 'lf-btn sm lf-tab', `${cl} (${cnt})`); b.type = 'button';
            if (ck === modCurCat) b.setAttribute('data-on', '1');
            b.addEventListener('click', () => { modCurCat = ck; renderModules(); });
            modCatBar.append(b);
          }
          modListBox.innerHTML = '';
          for (const m of (modDraftDoc.modules || []).filter((x) => x.category === modCurCat && !x.locked && x.category !== 'identity')) {
            const mc = el('div', 'lf-mod-card');
            const top = el('div', 'lf-form-row');
            const chk = document.createElement('input'); chk.type = 'checkbox'; chk.checked = Boolean(m.enabled); chk.disabled = isCenter;
            chk.addEventListener('change', () => { m.enabled = chk.checked; modCaptureKey = ''; });
            const ta = document.createElement('textarea'); ta.className = 'lf-textarea'; ta.value = m.prompt || ''; ta.disabled = isCenter;
            ta.addEventListener('input', () => { m.prompt = ta.value; modCaptureKey = ''; });
            top.append(chk, el('strong', null, m.name), el('span', 'lf-muted', PROMPT_MOD_MODE_LABEL_MAP[m.mode] || '默认'));
            mc.append(top, ta);
            modListBox.append(mc);
          }
        };

        // 当前选择独立于快照，定时刷新、整理和上一次冲印回包都不能替用户换一套。
        let chosen = [], omitted = [], shelf = 'characters', lastPrint = '', shooting = false, savingSet = false;
        const dressKey = item => item.category + '/' + item.id;
        const dressPart = item => item.category === 'outfits' ? item.slot || 'unsorted' : item.category;
        const dressLabel = item => (lastState.outfitSlots || DEFAULT_OUTFIT_SLOTS)[item.slot]
          || ({ characters: '出镜伙伴', props: '手边小物', scenes: '取景地', outfits: '待整理' })[item.category];
        const shelves = [
          ['characters', '出镜伙伴', ['characters']],
          ['clothes', '衣柜', ['set', 'top', 'bottom', 'outerwear']],
          ['jewelry', '饰品柜', ['headwear', 'glasses', 'earrings', 'necklace', 'scarf', 'wrist', 'accessory']],
          ['shoes', '鞋柜', ['shoes', 'socks']], ['bag', '包架', ['bag']],
          ['props', '手边小物', ['props']], ['scenes', '取景地', ['scenes']], ['unsorted', '待整理', ['unsorted']],
        ];
        const photoOrder = ['characters', ...Object.keys(DEFAULT_OUTFIT_SLOTS), 'scenes', 'props'];
        const dressButton = (text, click, cls = 'lf-btn sm') => {
          const btn = el('button', cls, text);
          btn.type = 'button';
          btn.addEventListener('click', click);
          return btn;
        };
        const dressLayout = el('div', 'lf-dress-layout');
        const board = el('div', 'lf-dress-board');
        const shelfBox = el('div', 'lf-dress-shelf');
        const chosenList = el('div', 'lf-dress-chosen');
        const warning = el('p', 'lf-dress-warn');
        const dressMsg = el('div', 'lf-sec');
        dressMsg.setAttribute('role', 'status');
        const shutter = dressButton('拍这套', e => { if (e.detail < 2) shootDressing(chosen); }, 'lf-btn farm-act lf-shutter');
        const setFold = el('details', 'lf-fold lf-subsec');
        const setTitle = el('summary');
        const setRow = el('div', 'lf-form-row');
        const setName = el('input', 'lf-input');
        setName.placeholder = '套装名';
        setName.maxLength = 40;
        setName.setAttribute('aria-label', '套装名');
        const saveSet = dressButton('保存套装', () => editSet(), 'lf-btn sm primary');
        const savedList = el('div');
        const setMsg = el('p', 'lf-sec');
        setMsg.setAttribute('role', 'status');
        const printBox = el('div', 'lf-dress-print');
        const chosenHead = el('div', 'lf-mkt-head');
        const chosenCount = el('strong');
        const dressActions = el('div', 'lf-chips');
        dressActions.append(dressButton('刷新状态', () => refreshExtensions()), dressButton('清空', () => choose([], [])));
        chosenHead.append(chosenCount, dressActions);
        setRow.append(setName, saveSet);
        setFold.append(setTitle, setRow, setMsg, savedList);
        board.append(chosenHead, chosenList,
          el('p', 'lf-sec', '仅本次搭配，不改变日常穿搭或自动照。预览为素材首图，成片细节可能不同。'),
          warning, shutter, el('p', 'lf-sec', '拍摄会把所选图片发送给已配置的生图服务，可能产生费用。'),
          dressMsg, printBox, setFold);
        dressLayout.append(board, shelfBox);
        refCard.append(dressLayout);

        const omittedLabel = slots => slots.map(k => '不戴' + DEFAULT_OUTFIT_SLOTS[k]).join(' · ');
        const dressSummary = (items, slots = []) => [...items.map(x => x.name), omittedLabel(slots)].filter(Boolean).join(' · ');
        const choose = (items, skip = omitted) => {
          chosen = items;
          omitted = skip;
          drawDressing();
        };
        const restoreDressing = (items, skip) => {
          organize.open = false;
          libSubTab = 'library_rules';
          chosen = items.slice();
          omitted = skip.slice();
          render(lastState);
          board.scrollIntoView?.({ block: 'center' });
        };
        const togglePiece = it => {
          const same = chosen.some(x => dressKey(x) === dressKey(it) && x.version === it.version);
          const part = dressPart(it);
          const replaces = part === 'set' ? ['set', 'top', 'bottom']
            : part === 'top' || part === 'bottom' ? [part, 'set'] : part === 'props' ? [] : [part];
          const keep = chosen.filter(x => dressKey(x) !== dressKey(it) && !replaces.includes(dressPart(x)));
          if (!same) {
            const { category, id, slot, name, version } = it;
            const item = { category, id, slot, name, version };
            keep.push(item);
            keep.sort((a, b) => photoOrder.indexOf(dressPart(a)) - photoOrder.indexOf(dressPart(b)));
          }
          choose(keep, omitted.filter(x => x !== part));
        };
        const editSet = async id => {
          if (savingSet) return;
          savingSet = true;
          setMsg.textContent = '正在保存…';
          drawDressing();
          try {
            const res = id ? await ctx.invoke('deleteDressingSet', [{ id }])
              : await ctx.invoke('saveDressingSet', [{ name: setName.value, items: chosen, omitted }]);
            if (!alive) return;
            if (!res?.ok) { setMsg.textContent = res?.reason || '保存失败，请重试。'; return; }
            lastState = { ...lastState, dressingSets: { sets: res.sets } };
            if (!id) setName.value = '';
            setMsg.textContent = id ? '已删除套装，素材保留。' : '套装已保存。';
          } catch {
            setMsg.textContent = '未收到保存结果，请刷新后核对。';
          } finally {
            savingSet = false;
            if (alive) drawDressing();
          }
        };
        const shootDressing = async (items, skip = omitted) => {
          if (shooting || !items.length) return;
          const shot = items.map(item => ({ ...item }));
          const names = dressSummary(shot, skip);
          shooting = true;
          dressMsg.textContent = '正在拍摄「' + names + '」，可以继续搭配下一套。';
          drawDressing();
          try {
            const requestId = globalThis.crypto?.randomUUID?.() || Date.now().toString(36) + Math.random().toString(36).slice(2);
            const result = await ctx.invoke('dressingShoot', [{ requestId, items: shot, omitted: [...skip] }]);
            if (!alive) return;
            if (result?.photos) {
              const { photos, photoWallIds, imageConfig, settings } = result;
              lastState = { ...lastState, photos, photoWallIds, imageConfig, settings };
              if (result.ok) extAlbumPage = 1;
              renderAlbum(photos, photoWallIds, lastState.photoDir);
            }
            if (result?.ok && result.photo) {
              lastPrint = result.photo.id;
              dressMsg.textContent = '已存入生活相册。';
            } else {
              dressMsg.textContent = '「' + names + '」未拍成。' + (result?.reason || '请核对服务设置后重试。');
            }
          } catch {
            dressMsg.textContent = '「' + names + '」未收到拍摄回执，请先核对相册和服务用量再重试。';
          } finally {
            shooting = false;
            if (alive) drawDressing();
          }
        };
        const drawDressing = () => {
          const entries = lastState.entries || [];
          const byId = new Map(entries.map(e => [dressKey(e), e]));
          const status = lastState.imageConfig?.dressing;
          const stale = chosen.find(x => !x.version || byId.get(dressKey(x))?.version !== x.version);
          const limit = status?.limit || 0;
          chosenCount.textContent = '搭配预览 · 已选 ' + chosen.length + (limit ? ' / ' + limit : '') + ' 件';
          warning.textContent = stale ? '「' + stale.name + '」已变更或删除，请重新选择或移除。'
            : !status ? '请重启扩展以启用换装拍摄。' : status.reason || (chosen.length > limit
              ? '每件用一张首图，超过上限 ' + limit + ' 张。请减少单品或更换后端。' : '');
          const hasPartner = chosen.some(x => x.category === 'characters');
          shutter.disabled = shooting || Boolean(warning.textContent) || !hasPartner;
          shutter.textContent = shooting ? '冲印中…' : '拍这套';
          chosenList.innerHTML = '';
          for (const item of chosen) {
            const live = byId.get(dressKey(item));
            const thumb = live?.version === item.version && live?.imagePreviews?.[0];
            const remove = dressButton('', () => choose(chosen.filter(x => x !== item)));
            remove.setAttribute('aria-label', '移除' + dressLabel(item) + ' ' + item.name);
            if (thumb) {
              const img = el('img'); img.src = thumb; img.alt = '';
              remove.append(img);
            }
            remove.append(el('span', null, dressLabel(item) + ' · ' + item.name + ' ×'));
            chosenList.append(remove);
          }
          for (const part of omitted) {
            chosenList.append(dressButton(omittedLabel([part]) + ' ×', () => choose(chosen, omitted.filter(x => x !== part))));
          }
          if (!hasPartner) chosenList.append(el('p', 'lf-sec', '先选一位有图的出镜伙伴。'));
          const sets = lastState.dressingSets?.sets || [];
          setTitle.textContent = '我的套装（' + sets.length + '） · 保存 / 恢复';
          saveSet.disabled = savingSet || !hasPartner || Boolean(stale);
          savedList.innerHTML = '';
          if (lastState.dressingSets?.problem) savedList.append(el('p', 'lf-dress-warn', lastState.dressingSets.problem));
          for (const set of sets) {
            const row = el('div', 'lf-form-row');
            const del = dressButton('删除套装', () => {
              if (del.textContent === '删除套装') { del.textContent = '确认删除套装'; return; }
              editSet(set.id);
            }, 'lf-btn sm danger');
            del.disabled = savingSet;
            row.append(el('strong', null, set.name), dressButton('恢复', () => choose(set.items.slice(), set.omitted.slice())), del);
            savedList.append(row, el('p', 'lf-sec', dressSummary(set.items, set.omitted)));
          }
          printBox.innerHTML = '';
          const photo = (lastState.photos || []).find(p => p.id === lastPrint);
          const used = photo?.promptMeta?.dressing;
          if (used?.length) {
            const holders = new Map();
            const details = el('div');
            const skip = photo.promptMeta.dressingOmitted;
            const again = dressButton('同套再拍一张', e => { if (e.detail < 2) shootDressing(used, skip); }, 'lf-btn sm primary');
            again.disabled = shooting || Boolean(status?.reason);
            details.append(el('strong', null, '上次成片'), el('p', 'lf-sec', dressSummary(used, skip)),
              again, dressButton('恢复搭配', () => choose(used.slice(), skip.slice())));
            printBox.append(createPhotoThumbElement(photo, () => modal.openImageLightbox(photo, ctx), holders), details);
            hydratePhotoImages(ctx, [photo], printBox, p => () => modal.openImageLightbox(p, ctx), holders);
          }

          shelfBox.innerHTML = '';
          const tabs = el('div', 'lf-tabs');
          for (const [id, label, parts] of shelves) {
            const count = entries.filter(e => parts.includes(dressPart(e))).length;
            const tab = dressButton(label + ' ' + count, () => { shelf = id; drawDressing(); }, 'lf-btn sm lf-tab');
            tab.setAttribute('data-dress-shelf', id);
            tab.setAttribute('aria-pressed', String(shelf === id));
            if (shelf === id) tab.setAttribute('data-on', '1');
            tabs.append(tab);
          }
          const parts = shelves.find(([id]) => id === shelf)[2];
          const category = ['characters', 'scenes', 'props'].includes(shelf) ? shelf : 'outfits';
          shelfBox.append(tabs, el('p', 'lf-sec', shelf === 'unsorted' ? '旧服饰未分部位。点开整理后即可搭配。'
            : '同部位互换，整套占上衣和下装。小物可多选，点已选项移除。'));
          for (const part of parts) {
            const list = entries.filter(e => dressPart(e) === part);
            if (!list.length) continue;
            const head = el('div', 'lf-mkt-head lf-subsec');
            head.append(el('strong', null, dressLabel(list[0])));
            if (shelf === 'jewelry') {
              const skip = dressButton(omitted.includes(part) ? '✓ 不戴' : '不戴', () =>
                choose(chosen.filter(x => dressPart(x) !== part), omitted.includes(part) ? omitted.filter(x => x !== part) : [...omitted, part]));
              skip.setAttribute('aria-pressed', String(omitted.includes(part)));
              head.append(skip);
            } else if (chosen.some(x => dressPart(x) === part)) {
              head.append(dressButton('移除', () => choose(chosen.filter(x => dressPart(x) !== part))));
            }
            const grid = el('div', 'lf-dress-grid');
            for (const it of list) {
              const thumb = it.imagePreviews?.[0];
              const picked = chosen.some(x => dressKey(x) === dressKey(it) && x.version === it.version);
              const tile = dressButton('', () => {
                if (!thumb || part === 'unsorted') openRefEditor(category, it);
                else togglePiece(it);
              }, 'lf-dress-tile');
              tile.setAttribute('data-dress-item', dressKey(it));
              tile.setAttribute('aria-pressed', String(picked));
              tile.title = [it.name, it.appearance, ...(it.aliases || [])].filter(Boolean).join(' · ');
              if (thumb) {
                const img = el('img'); img.src = thumb; img.alt = '';
                tile.append(img);
              } else tile.append(el('span', 'lf-dress-blank', '＋ 补参考图'));
              tile.append(el('strong', null, (picked ? '✓ ' : '') + it.name));
              if (part === 'unsorted') tile.append(el('span', 'lf-sec', '整理部位'));
              if (list.some(e => e.id !== it.id && e.name === it.name)) tile.append(el('span', 'lf-sec', it.appearance || '同名款 ' + (list.indexOf(it) + 1)));
              grid.append(tile);
            }
            shelfBox.append(head, grid);
          }
          shelfBox.append(dressButton('＋ 添加' + CAT_LABELS[category], () => openRefEditor(category)));
        };

        let extAlbumPage = 1;
        const renderAlbum = (photos, wallIds, photoDir) => {
          const list = Array.isArray(photos) ? photos : [];
          if (lastState && list !== lastState.photos) lastState = { ...lastState, photos: list, photoWallIds: wallIds };
          const perPage = 12;
          const totalPages = Math.max(1, Math.ceil(list.length / perPage));
          extAlbumPage = Math.max(1, Math.min(extAlbumPage, totalPages));
          const pageItems = list.slice((extAlbumPage - 1) * perPage, extAlbumPage * perPage);
          albumMeta.textContent = `共 ${list.length} 张生活照 · 照片墙已挂 ${(wallIds || []).length} 张 · 第 ${extAlbumPage}/${totalPages} 页${photoDir ? ` · 目录：${photoDir}` : ''}`;
          albumGrid.innerHTML = '';
          albumPager.innerHTML = '';
          if (!list.length) { albumGrid.append(el('p', 'lf-muted', '暂无生活照片。')); return; }
          const extHolders = new Map();
          for (const p of pageItems) {
            const pc = el('div', 'lf-photo-card');
            pc.append(createPhotoThumbElement(p, () => modal.openImageLightbox(p, ctx), extHolders));
            const pb = el('div', 'lf-photo-body');
            pb.append(el('strong', null, `${p.title || '生活照'}${p.pinnedToWall ? ' 📌墙' : ''}`), el('span', 'lf-muted', `${p.dateKey || ''} · ${p.city || ''}`));
            if (p.promptMeta || (Array.isArray(p.generations) && p.generations.length)) {
              const pm = p.promptMeta || {};
              const metaBits = [
                (pm.source || pm.mode) ? formatPromptSourceLabel(pm.source || pm.mode) : '',
                pm.revision || '',
                pm.negativeAction && pm.negativeAction !== 'builtin' ? `负向：${formatPromptNegActionLabel(pm.negativeAction)}` : '',
                Array.isArray(p.generations) && p.generations.length ? `历史 ${p.generations.length} 代` : '',
                Array.isArray(pm.warnings) && pm.warnings.length ? `⚠${pm.warnings.length}` : '',
              ].filter(Boolean);
              if (metaBits.length) pb.append(el('span', 'lf-muted', metaBits.join(' · ')));
            }
            const row = el('div', 'lf-form-row');
            const viewB = el('button', 'lf-btn sm', '高清'); viewB.type = 'button';
            const outfit = p.promptMeta?.dressing;
            if (outfit?.length) {
              const skip = p.promptMeta.dressingOmitted || [];
              pb.append(el('p', 'lf-sec', [...outfit.map(x => dressLabel(x) + ' · ' + x.name), omittedLabel(skip)].filter(Boolean).join(' / ')),
                dressButton('在换装间恢复搭配', () => restoreDressing(outfit, skip)),
                dressButton('同套再拍一张', () => {
                  organize.open = false;
                  libSubTab = 'library_rules';
                  render(lastState);
                  board.scrollIntoView?.({ block: 'center' });
                  shootDressing(outfit, skip);
                }),
                el('p', 'lf-sec', '重拍将再次发送搭配参考图，可能产生费用。'));
            }
            viewB.addEventListener('click', () => modal.openImageLightbox(p, ctx));
            const pinB = el('button', 'lf-btn sm', p.pinnedToWall ? '撤墙' : '上墙'); pinB.type = 'button';
            pinB.addEventListener('click', () => ctx.invoke('photoPin', [{ id: p.id, pinned: !p.pinnedToWall }]).then((nr) => renderAlbum(nr.photos, nr.photoWallIds, lastState.photoDir)));
            row.append(viewB, pinB);
            if (p.source !== 'workshop') {
              const regenCurB = el('button', 'lf-btn sm', '按当前规则重拍'); regenCurB.type = 'button';
              const regenRecB = el('button', 'lf-btn sm', '按原记录重拍'); regenRecB.type = 'button';
              const runRegen = (mode, btn) => {
                const orig = btn.textContent;
                btn.disabled = true; btn.textContent = '重拍中…';
                shMsg.textContent = '';
                ctx.invoke('photoRegen', [{ id: p.id, mode }]).then((nr) => {
                  btn.disabled = false; btn.textContent = orig;
                  if (nr && nr.ok === false) {
                    shMsg.textContent = nr.reason || '重拍失败';
                    return;
                  }
                  photoPreviewCache.delete(p.id);
                  shMsg.textContent = mode === 'recorded' ? '已按原记录重拍 ✓' : '已按当前规则重拍 ✓';
                  if (nr && nr.photos) renderAlbum(nr.photos, nr.photoWallIds, lastState.photoDir);
                }).catch((e) => {
                  btn.disabled = false; btn.textContent = orig;
                  shMsg.textContent = (e && e.message) || '重拍失败';
                });
              };
              regenCurB.addEventListener('click', () => runRegen('current', regenCurB));
              regenRecB.addEventListener('click', () => runRegen('recorded', regenRecB));
              const delB = el('button', 'lf-btn sm danger', '删除'); delB.type = 'button';
              delB.addEventListener('click', () => {
                photoPreviewCache.delete(p.id);
                ctx.invoke('photoDelete', [{ id: p.id }]).then((nr) => renderAlbum(nr.photos, nr.photoWallIds, lastState.photoDir));
              });
              row.append(regenCurB, regenRecB, delB);
            }
            pb.append(row);
            pc.append(pb);
            albumGrid.append(pc);
          }
          hydratePhotoImages(ctx, pageItems, albumGrid, (po) => () => modal.openImageLightbox(po, ctx), extHolders);
          if (totalPages > 1) {
            albumPager.style.marginTop = '8px';
            const prevB = el('button', 'lf-btn sm', '上一页'); prevB.type = 'button'; prevB.disabled = extAlbumPage <= 1;
            prevB.addEventListener('click', () => { extAlbumPage = Math.max(1, extAlbumPage - 1); renderAlbum(list, wallIds, photoDir); });
            const nextB = el('button', 'lf-btn sm', '下一页'); nextB.type = 'button'; nextB.disabled = extAlbumPage >= totalPages;
            nextB.addEventListener('click', () => { extAlbumPage = Math.min(totalPages, extAlbumPage + 1); renderAlbum(list, wallIds, photoDir); });
            albumPager.append(prevB, el('span', 'lf-muted', `第 ${extAlbumPage} / ${totalPages} 页`), nextB);
          }
        };

        let pulseExt = () => {};
        const render = (st) => {
          if (!alive || !mountGuard.isActive() || !st) return;
          lastState = st;
          msg.hidden = true; msg.textContent = '';
          headerSlot.innerHTML = '';
          renderStickyHeader(headerSlot, st, lang, undefined, {
            modal,
            fetchGuide: () => ctx.invoke('guide', [{ action: 'full' }]),
            onNavigate: (targetPanel, targetSubTab, targetStudioTab) => {
              if (targetPanel === 'extensions' && targetSubTab) {
                clearPendingNavIntent();
                if (targetSubTab === 'library_rules') {
                  subTab = 'library';
                  libSubTab = 'library_rules';
                  organize.open = false;
                } else if (PANEL_VALID_EXT_SUBS.has(targetSubTab)) {
                  subTab = targetSubTab;
                  if (subTab === 'workshop' && targetStudioTab === 'blueprints') wsSubTab = 'blueprints';
                }
                if (lastState) render(lastState);
                return;
              }
              navigateCrossPanel(ctx, targetPanel, targetSubTab, targetStudioTab);
            },
          });
          pulseExt();

          const u2 = st.uiV2 || {};
          subCapSlot.innerHTML = '';
          subCapSlot.append(createSubCapsules([
            { id: 'library', label: '📷 生图与素材' },
            { id: 'workshop', label: '🧩 创意工坊' },
            { id: 'official', label: '📦 官方生态包' },
            { id: 'prefs', label: '🎛️ 创作与偏好' },
          ], subTab, (next) => {
            if (next !== subTab) { extTabEpoch += 1; pulseExt.reset?.(); }
            subTab = next;
            wsConfirmUninstallId = '';
            render(lastState);
          }));
          const extHelpMap = { library: 'ext_library', workshop: 'ext_workshop', official: 'ext_official', prefs: 'ext_prefs' };
          helpBtnSlot.innerHTML = '';
          helpBtnSlot.append(createSectionHelpBtn(extHelpMap[subTab] || 'ext_library', modal));
          renderPanelFooter(wrap, st, lang);

          libSec.hidden = subTab !== 'library';
          workshopSec.hidden = subTab !== 'workshop';
          officialSec.hidden = subTab !== 'official';
          prefsSec.hidden = subTab !== 'prefs';

          libCapSlot.innerHTML = '';
          const libCapsBar = createSubCapsules([
            { id: 'settings', label: '⚙️ 生图设置' },
            { id: 'library_rules', label: '🎨 换装间与提示词' },
            { id: 'album', label: '🖼️ 相册与拍照' },
          ], libSubTab, (next) => { libSubTab = normalizeLibSubTab(next); render(lastState); });
          libCapsBar.setAttribute('data-lib-tabs', '1');
          libCapSlot.append(libCapsBar);

          libSettingsSec.hidden = libSubTab !== 'settings';
          libRefsSec.hidden = libSubTab !== 'library_rules';
          libRulesSec.hidden = libSubTab !== 'library_rules';
          libAlbumSec.hidden = libSubTab !== 'album';

          // 同步生图与素材
          if (st.imageConfig) {
            const ic = st.imageConfig;
            icEnabledChk.checked = Boolean(ic.enabled);
            icUseRefsChk.checked = ic.useRefs !== false;
            icProvider.value = pairToProvider(ic.protocol || 'openai', ic.preset || 'doubao');
            icWatermark.value = ic.watermark || 'auto';
            icApi.value = ic.api || '';
            icModel.value = ic.model || '';
            icSize.value = ic.size || '';
            icWorkflow.value = ic.workflow || '';
            icPromptNode.value = ic.promptNode || '';
            icNegativeNode.value = ic.negativeNode || '';
            icPhotoDir.value = ic.photoDir || '';
            icSource.value = ic.promptSource === 'center' ? 'center' : 'builtin';
            syncProviderVisibility();
            const pc = ic.promptCenter || {};
            const stateTxt = pc.status === 'current'
              ? `已接入 · ${pc.activeRevision || ''}`
              : pc.status === 'cached'
                ? `发布不可用，使用上次可用版本 ${pc.lastGoodRevision || ''}`
                : pc.status === 'blocked'
                  ? `未找到可用发布包${pc.error ? `（${pc.error.code}）` : ''}`
                  : '内置来源，不读取中心';
            icCenterState.textContent = stateTxt;
            const bc = ic.backendCaps || {};
            const negCapText = bc.negative ? '负向:支持替换/清空' : '负向:不支持';
            const refCapText = (bc.maxRefs ? `参考图上限:${bc.maxRefs}张` : '参考图:不发送')
              + (ic.useRefs && ic.dressing && ic.dressing.limit !== bc.maxRefs ? ' ｜ 换装上限：' + ic.dressing.limit + ' 张' : '');
            const keySrcLabel = ic.keySource ? (IMAGE_KEY_SOURCE_LABEL_MAP[ic.keySource] || '其他配置') : '';
            icCapsLine.textContent = `当前后端能力：${negCapText} ｜ ${refCapText}${keySrcLabel ? ` ｜ 密钥来源:${keySrcLabel}` : ''}`;
            if (ic.protocol === 'comfyui') {
              const pr = ic.comfyProbe || {};
              icComfyProbeLine.textContent = pr.ok
                ? `ComfyUI 负向节点已探测：#${pr.nodeId}${pr.existingText ? '（含默认负向文本）' : ''}`
                : `ComfyUI 负向节点未就绪：${pr.reason || '未找到可写的负向节点'}`;
            } else {
              icComfyProbeLine.textContent = '';
            }
            ipcStatusLine.textContent = `当前提示词来源：${ic.promptSource === 'center' ? '外部中心' : '内置'} · ${stateTxt} · ${negCapText} · ${refCapText}`;
            ipcPrevBtn.textContent = ic.promptSource === 'center' ? '只读预览中心提示词' : '只读预览中心提示词（试预览发布包）';
          }
          if (st.settings && !policyDirty) {
            polSel.value = st.settings.policy || 'milestone';
            polCooldownIn.value = String(st.settings.cooldownMin ?? 60);
          }
          if (st.modules) { modState = st.modules; renderModules(); }
          appIn.placeholder = curCat === 'characters'
            ? '出镜伙伴的外貌特征（建议只描述面容与身份，衣饰另选）'
            : '画面外观描述（会拼进生图提示词）';
          renderAlbum(st.photos || [], st.photoWallIds || [], st.photoDir || '');
          drawDressing();

          tabsBar.innerHTML = '';
          const entries = st.entries || [];
          const slotMap = st.outfitSlots || DEFAULT_OUTFIT_SLOTS;
          for (const [ck, cl] of Object.entries(CAT_LABELS)) {
            const cnt = entries.filter((x) => x.category === ck).length;
            const b = el('button', 'lf-btn sm lf-tab', `${cl} (${cnt})`); b.type = 'button';
            b.setAttribute('data-lib-cat', ck);
            if (curCat === ck) b.setAttribute('data-on', '1');
            b.addEventListener('click', () => { curCat = ck; curOutfitSlot = 'all'; resetRefForm(); render(lastState); });
            tabsBar.append(b);
          }
          slotSel.hidden = curCat !== 'outfits';
          slotBar.innerHTML = '';
          slotBar.hidden = curCat !== 'outfits';
          const catEntries = entries.filter((x) => x.category === curCat);
          if (curCat === 'outfits') {
            const allBtn = el('button', 'lf-btn sm lf-tab', `全部部位 (${catEntries.length})`);
            allBtn.type = 'button';
            if (curOutfitSlot === 'all') allBtn.setAttribute('data-on', '1');
            allBtn.addEventListener('click', () => { curOutfitSlot = 'all'; render(lastState); });
            slotBar.append(allBtn);
            for (const [sk, sl] of Object.entries({ ...slotMap, unsorted: '待整理' })) {
              const sCnt = catEntries.filter((x) => (x.slot || 'unsorted') === sk).length;
              const sb = el('button', 'lf-btn sm lf-tab', sCnt > 0 ? `${sl} (${sCnt})` : sl);
              sb.type = 'button';
              sb.setAttribute('data-outfit-slot', sk);
              if (curOutfitSlot === sk) sb.setAttribute('data-on', '1');
              sb.addEventListener('click', () => { curOutfitSlot = sk; render(lastState); });
              slotBar.append(sb);
            }
          }
          const shownEntries = curCat === 'outfits' && curOutfitSlot !== 'all'
            ? catEntries.filter((x) => (x.slot || 'unsorted') === curOutfitSlot)
            : catEntries;
          refGrid.innerHTML = '';
          if (!shownEntries.length) {
            refGrid.append(el('p', 'lf-muted', '当前分类下暂无参考素材，可点上方「新增参考素材」添加并上传图片。'));
          }
          for (const it of shownEntries) {
            const card = el('div', 'lf-lib-card');
            const cHead = el('div', 'lf-mkt-head');
            cHead.append(el('strong', null, it.name || it.id));
            if (it.category === 'outfits') {
              cHead.append(el('span', 'lf-chip info', slotMap[it.slot] || '待整理'));
            }
            card.append(cHead);
            const previews = Array.isArray(it.imagePreviews) ? it.imagePreviews : [];
            if (previews.length) {
              const th = el('div', 'lf-lib-thumbs');
              for (const pu of previews) {
                const im = document.createElement('img');
                im.src = pu;
                im.alt = it.name || it.id;
                th.append(im);
              }
              card.append(th);
            } else if (Array.isArray(it.images) && it.images.length) {
              card.append(el('span', 'lf-muted', `已上传参考图 ${it.images.length} 张`));
            }
            const metaBits = [
              (it.aliases && it.aliases.length) ? `别名：${it.aliases.join('、')}` : '',
              (it.tags && it.tags.length) ? `标签：${it.tags.join('、')}` : '',
            ].filter(Boolean);
            if (metaBits.length) card.append(el('span', 'lf-muted', metaBits.join(' ｜ ')));
            card.append(el('p', 'lf-sec', it.appearance || '暂无画面描述'));
            const actRow = el('div', 'lf-form-row');
            const eb = el('button', 'lf-btn sm', '编辑'); eb.type = 'button';
            eb.addEventListener('click', () => openRefEditor(it.category, it));
            const db = el('button', 'lf-btn sm danger', '删除'); db.type = 'button';
            db.addEventListener('click', async () => {
              if (db.textContent === '删除') { db.textContent = '确认删除素材和图片'; return; }
              db.disabled = true;
              try {
                const res = await ctx.invoke('delete', [{ category: it.category, id: it.id, version: it.version }]);
                if (!alive) return;
                if (!res?.ok) { db.textContent = res?.reason || '删除失败，请刷新'; return; }
                if (editingId === it.id && curCat === it.category) resetRefForm();
                render(res);
              } catch { db.textContent = '未收到结果，请刷新'; }
            });
            actRow.append(eb, db);
            card.append(actRow);
            refGrid.append(card);
          }

          // --- 子区：创意工坊（纯 JSON 模块化风物包底座） ---
          const ws = st.workshop || { installedPacks: [], loadedMods: [], invalidWarnings: [], notebook: [] };
          const packs = Array.isArray(ws.installedPacks) ? ws.installedPacks : [];
          const externalPacks = packs.filter((p) => !p.isBuiltinNotebook);
          const enabledCount = externalPacks.filter((p) => p.enabled && p.status !== 'error').length;
          const modDir = st.workshopDir || ws.workshopDir || u2.workshopDir || '本地存档目录的扩展包目录';

          wsHeadTitle.textContent = wsSubTab === 'blueprints' ? '创意工坊 · 自创图纸'
            : `创意工坊 · 已启用 ${enabledCount} / 共 ${externalPacks.length} 个风物包 · 个人笔记本 ${(ws.notebook || []).length}/40`;
          wsHeadInfo.textContent = wsSubTab === 'blueprints' ? '本地自用与收藏' : '零额外词元（纯 JSON 数据包）';
          wsTopBar.innerHTML = '';
          const zipInput = document.createElement('input');
          zipInput.type = 'file';
          zipInput.accept = '.zip,application/zip';
          zipInput.style.display = 'none';
          zipInput.addEventListener('change', () => {
            const f = zipInput.files && zipInput.files[0];
            zipInput.value = '';
            if (!f) return;
            if (f.size > 20 * 1024 * 1024) {
              wsFeedback = `导入失败：「${f.name}」超过 20 MB 体积上限。`;
              render(lastState);
              return;
            }
            wsBusy = true;
            wsFeedback = `正在安全校验并导入「${f.name}」…`;
            render(lastState);
            const reader = new FileReader();
            reader.onload = () => {
              if (!alive) return;
              const dataUrl = String(reader.result || '');
              const b64 = dataUrl.includes(',') ? dataUrl.split(',')[1] : dataUrl;
              ctx.invoke('importZip', [{ base64: b64, fileName: f.name }]).then((res) => {
                wsBusy = false;
                if (!alive) return;
                if (res && res.ok) {
                  const s = (res.report && res.report.summary) || { cities: 0, jobs: 0, recipes: 0, furniture: 0, photos: 0 };
                  wsFeedback = `已安全导入风物包「${res.modId}」（${s.cities}城 · ${s.jobs}职 · ${s.recipes}配方 · ${s.furniture}家具 · ${s.photos}照片）✓`;
                  render(res);
                } else {
                  wsFeedback = (res && res.reason) ? res.reason : '导入 .zip 未通过安全校验。';
                  render(lastState);
                }
              }).catch((e) => {
                wsBusy = false;
                if (!alive) return;
                wsFeedback = (e && e.message) || '导入 .zip 失败';
                render(lastState);
              });
            };
            reader.onerror = () => {
              wsBusy = false;
              if (!alive) return;
              wsFeedback = '读取本地 .zip 文件失败。';
              render(lastState);
            };
            reader.readAsDataURL(f);
          });

          const importZipBtn = el('button', 'lf-btn sm primary', '导入本地 .zip');
          importZipBtn.type = 'button';
          importZipBtn.disabled = wsBusy;
          importZipBtn.addEventListener('click', () => zipInput.click());

          const openDirBtn = el('button', 'lf-btn sm', '打开工坊目录');
          openDirBtn.type = 'button';
          openDirBtn.addEventListener('click', () => {
            ctx.invoke('openModsDir', []).then((res) => {
              if (!alive) return;
              wsFeedback = res && res.opened
                ? `已打开工坊目录：${res.dir || modDir}`
                : `工坊目录路径：${(res && res.dir) || modDir}`;
              render(lastState);
            }).catch(() => {});
          });

          const cpDirBtn = el('button', 'lf-btn sm', '一键复制目录路径');
          cpDirBtn.type = 'button';
          cpDirBtn.addEventListener('click', () => copyText(modDir).then(() => { if (alive) cpDirBtn.textContent = '已复制路径 ✓'; }));

          wsTopBar.append(zipInput, importZipBtn, openDirBtn, cpDirBtn, el('span', 'lf-muted', `目录：${modDir}`));
          wsFeedbackLine.hidden = !wsFeedback || wsSubTab === 'blueprints';
          wsFeedbackLine.textContent = wsFeedback;

          wsCapsHolder.innerHTML = '';
          wsCapsHolder.append(createSubCapsules([
            { id: 'installed', label: `已装风物包 (${packs.length})` },
            { id: 'blueprints', label: `自创图纸（${ws.blueprints?.rows.length || 0}/6）` },
            { id: 'market', label: '工坊市场' },
          ], wsSubTab, (next) => {
            wsSubTab = next;
            wsConfirmUninstallId = '';
            if (next === 'market' && !wsMarketState.loaded && !wsMarketState.loading) {
              wsMarketState.loading = true;
              ctx.invoke('fetchCatalog', [{ forceRefresh: false }]).then((res) => {
                if (!alive) return;
                wsMarketState = {
                  loaded: true,
                  loading: false,
                  offline: Boolean(!res || res.offline || !res.ok),
                  reason: (res && res.reason) || '',
                  packs: (res && Array.isArray(res.packs)) ? res.packs : [],
                };
                render(lastState);
              }).catch((e) => {
                if (!alive) return;
                wsMarketState = { loaded: true, loading: false, offline: true, reason: (e && e.message) || '拉取失败', packs: [] };
                render(lastState);
              });
            }
            render(lastState);
          }));

          wsInstalledListBox.hidden = wsSubTab !== 'installed';
          wsMarketWrap.hidden = wsSubTab !== 'market';
          blueprintBox.hidden = wsSubTab !== 'blueprints';
          wsTopBar.hidden = wsSubTab === 'blueprints';

          if (wsSubTab === 'blueprints') {
            showBook(ws.blueprints);
          } else if (wsSubTab === 'installed') {
            wsInstalledListBox.innerHTML = '';
            if (!packs.length) {
              wsInstalledListBox.append(el('p', 'lf-muted', '暂无已挂载的风物包。可通过上方「导入本地 .zip」或切换「工坊市场」一键安装纯 JSON 扩展包（+0 Token）。'));
            } else {
              const sourceLabel = (src, isNb) => (isNb ? '系统内置' : src === 'catalog' ? '工坊市场' : src === 'zip' ? '.zip 导入' : '本地自制');
              for (const p of packs) {
                const pCard = el('div', 'lf-studio-card');
                const pTop = el('div', 'lf-mkt-head');
                const mf = p.manifest || {};
                const titleStr = `${mf.name || p.modId} v${mf.version || '1.0.0'}${mf.author ? ` · ${mf.author}` : ''}`;
                const statusChip = p.status === 'error'
                  ? el('span', 'lf-chip bad', '🔴 校验未通过（已跳过）')
                  : p.status === 'warn'
                    ? el('span', 'lf-chip warn', '🟡 已护栏折算')
                    : el('span', 'lf-chip good', '🟢 正常');
                const rightMeta = el('div', 'lf-chips');
                rightMeta.append(el('span', 'lf-chip', sourceLabel(p.source, p.isBuiltinNotebook)), statusChip);
                pTop.append(el('strong', null, titleStr), rightMeta);
                pCard.append(pTop);

                if (mf.description) pCard.append(el('div', 'lf-sec', mf.description));
                const sm = p.summary || {};
                const countText = `${sm.cities || 0} 城 · ${sm.jobs || 0} 职 · ${sm.recipes || 0} 配方 · ${sm.furniture || 0} 家具 · ${sm.photos || 0} 照片 · 零额外词元`;
                pCard.append(el('div', 'lf-muted', countText));

                const btnRow = el('div', 'lf-form-row');
                if ((p.errors && p.errors.length) || (p.warnings && p.warnings.length)) {
                  const expanded = wsExpandedIds.has(p.modId);
                  const detBtn = el('button', 'lf-btn sm', expanded ? '收起明细 ▴' : `查看明细 (${(p.errors || []).length + (p.warnings || []).length}) ▾`);
                  detBtn.type = 'button';
                  detBtn.addEventListener('click', () => {
                    if (expanded) wsExpandedIds.delete(p.modId);
                    else wsExpandedIds.add(p.modId);
                    render(lastState);
                  });
                  btnRow.append(detBtn);
                }
                if (!p.isBuiltinNotebook) {
                  appendWorkshopPackActions(btnRow, p, mf.name || p.modId, () => render(lastState));
                } else {
                  btnRow.append(el('span', 'lf-muted', '系统保留笔记本（不可卸载）'));
                }
                pCard.append(btnRow);

                if (wsExpandedIds.has(p.modId)) {
                  const detailUl = el('ul', 'lf-list');
                  for (const err of (p.errors || [])) detailUl.append(el('li', null, `[错误] ${err}`));
                  for (const w of (p.warnings || [])) detailUl.append(el('li', null, `[提示] ${w}`));
                  pCard.append(detailUl);
                }
                wsInstalledListBox.append(pCard);
              }
            }
          } else {
            renderWorkshopMarket();
          }

          // --- 子区：官方生态包（一期庄园 DLC 开关 + 5 期插槽） ---
          officialSec.innerHTML = '';
          const dlcInfo = (st && st.dlcEstate) ? st.dlcEstate : {};
          const dlcOn = Boolean(dlcInfo.enabled);
          const dlcFrozen = !dlcOn && Boolean(dlcInfo.frozenAt);
          const dlcCard = el('div', 'lf-card');
          const dlcHead = el('div', 'lf-mkt-head');
          const dlcChip = dlcOn
            ? el('span', 'lf-chip good', '🟢 已启用')
            : dlcFrozen
              ? el('span', 'lf-chip warn', '⏸️ 已冬眠（零惩罚冻结）')
              : el('span', 'lf-chip', '⚪ 未启用');
          dlcHead.append(headingWithHelp('h3', '一期庄园扩展模块（官方生态包）', 'ext_dlc_estate', modal), dlcChip);
          dlcCard.append(dlcHead);
          dlcCard.append(el('p', 'lf-sec', '包含农牧租约深化（年约月付 / 公共认养位 / 出游临托）、11 大菜系专精与「鱼的小店」跨鱼经营；关闭时自动触发逻辑时钟冬眠，冻结租金、雇员计费与动物状态，重开按时间差零惩罚平移续玩。'));
          const statSegs = [];
          if (dlcInfo.activeLeases) statSegs.push(`租约 ${dlcInfo.activeLeases}`);
          if (dlcInfo.activeStaff) statSegs.push(`雇员 ${dlcInfo.activeStaff}`);
          if (dlcInfo.unlockedCuisines) statSegs.push(`菜系 ${dlcInfo.unlockedCuisines}`);
          if (dlcInfo.myShop && dlcInfo.myShop.status && dlcInfo.myShop.status !== 'none') {
            const stLab = SHOP_STATUS_LABEL_MAP[dlcInfo.myShop.status] || dlcInfo.myShop.status;
            statSegs.push(`小店：${dlcInfo.myShop.name || dlcInfo.myShop.shopType || '已开设'}（${stLab}）`);
          }
          if (statSegs.length) {
            dlcCard.append(el('div', 'lf-muted', `当前档案：${statSegs.join(' · ')}`));
          }
          const dlcActRow = el('div', 'lf-form-row');
          const dlcToggleBtn = el('button', dlcOn ? 'lf-btn' : 'lf-btn primary', dlcBusy ? '切换中…' : (dlcOn ? '关闭并冬眠模块' : '开启一期庄园模块'));
          dlcToggleBtn.type = 'button';
          dlcToggleBtn.disabled = dlcBusy;
          dlcToggleBtn.addEventListener('click', () => {
            if (dlcBusy) return;
            dlcBusy = true;
            dlcFeedback = '';
            render(lastState);
            ctx.invoke('toggleDlcEstate', [{ enabled: !dlcOn }]).then((nr) => {
              dlcBusy = false;
              if (!alive) return;
              if (nr?.ok !== true) {
                dlcFeedback = writeError(nr, '切换失败');
                render(lastState);
                return;
              }
              dlcFeedback = nr && nr.enabled ? '已开启 ✓' : '已冬眠冻结 ✓';
              render(nr || lastState);
            }).catch((e) => {
              dlcBusy = false;
              if (!alive) return;
              dlcFeedback = (e && e.message) || '切换失败';
              render(lastState);
            });
          });
          dlcActRow.append(dlcToggleBtn);
          if (dlcFeedback) dlcActRow.append(el('span', 'lf-sec', dlcFeedback));
          dlcCard.append(dlcActRow);
          officialSec.append(dlcCard);

          const compInfo = (st && st.dlcCompanion) ? st.dlcCompanion : {};
          const compOn = Boolean(compInfo.enabled);
          const compCard = el('div', 'lf-card');
          const compHead = el('div', 'lf-mkt-head');
          compHead.append(headingWithHelp('h3', '二期伴居・寻味・本色扩展模块（官方生态包）', 'ext_dlc_companion', modal), compOn ? el('span', 'lf-chip good', '🟢 已启用') : el('span', 'lf-chip', '⚪ 未启用'));
          compCard.append(compHead);
          compCard.append(el('p', 'lf-sec', '包含居家宠物（4 品种、零死亡、自有资金日粮与按趟托管）、本地数据目录下的文本作品底座与后续风格/爱好/赛事扩展；关闭时完整保留已养宠物与作品存档，暂停扣费且不推送事件，重开不追扣关闭期间费用。'));
          const compStats = [];
          if (compInfo.petsCount) compStats.push(`宠物 ${compInfo.petsCount}/${compInfo.maxPets || 2}`);
          if (compInfo.artifactsCount) compStats.push(`文本作品 ${compInfo.artifactsCount} 篇`);
          if (compInfo.boarding && compInfo.boarding.active) compStats.push(`托管中 ${compInfo.boarding.chargedDays || 0}/${compInfo.boarding.maxDays || 7} 天`);
          if (compStats.length) compCard.append(el('div', 'lf-muted', `当前档案：${compStats.join(' · ')}`));
          const compActRow = el('div', 'lf-form-row');
          const compToggleBtn = el('button', compOn ? 'lf-btn' : 'lf-btn primary', dlcCompanionBusy ? '切换中…' : (compOn ? '关闭二期陪伴模块' : '开启二期陪伴模块'));
          compToggleBtn.type = 'button';
          compToggleBtn.disabled = dlcCompanionBusy;
          compToggleBtn.addEventListener('click', () => {
            if (dlcCompanionBusy) return;
            dlcCompanionBusy = true;
            dlcCompanionFeedback = '';
            render(lastState);
            ctx.invoke('toggleDlcCompanion', [{ enabled: !compOn }]).then((nr) => {
              dlcCompanionBusy = false;
              if (!alive) return;
              if (nr?.ok !== true) {
                dlcCompanionFeedback = writeError(nr, '切换失败');
                render(lastState);
                return;
              }
              dlcCompanionFeedback = nr && nr.enabled ? '已开启 ✓' : '已关闭并保留存档 ✓';
              render(nr || lastState);
            }).catch((e) => {
              dlcCompanionBusy = false;
              if (!alive) return;
              dlcCompanionFeedback = (e && e.message) || '切换失败';
              render(lastState);
            });
          });
          compActRow.append(compToggleBtn);
          if (dlcCompanionFeedback) compActRow.append(el('span', 'lf-sec', dlcCompanionFeedback));
          compCard.append(compActRow);
          officialSec.append(compCard);

          // 三期职业学院：官方区唯一可点的只有这一枚开关，其余全部只读
          const ca = (st && st.careerAcademySnapshot) || { enabled: false };
          const caOn = Boolean(ca.enabled);
          const caCard = el('div', 'lf-card');
          caCard.setAttribute('data-dlc3-career-card', '1');
          const caHead = el('div', 'lf-mkt-head');
          caHead.append(
            headingWithHelp('h3', '三期职业学院扩展包（官方生态包）', 'dlc3_career_official', modal),
            caOn ? el('span', 'lf-chip good', '🟢 已启用') : el('span', 'lf-chip', '⚪ 未启用'),
          );
          caCard.append(caHead);
          caCard.append(el('p', 'lf-sec', '包含手作、烹饪、文字、影像四大专业学院、三级执业资格与考场、8 档工单、正交专业工具、带薪休整与每日兼职板；默认关闭，关闭时零工具、零提示词、零面板占位，已购资产与学籍完整保留。'));
          const caStats = [];
          if (ca.enrollments) caStats.push(`在读课程 ${ca.enrollments} 门`);
          if (ca.diplomas) caStats.push(`毕业证 ${ca.diplomas} 张`);
          if (ca.certs) caStats.push(`有效执业资格 ${ca.certs} 项`);
          if (ca.tools) caStats.push(`已购工具 ${ca.tools} 件`);
          if (ca.paused) caStats.push('已停表（重开按停机时长顺延）');
          if (caStats.length) caCard.append(el('div', 'lf-muted', `当前档案：${caStats.join(' · ')}`));
          if (caOn && Array.isArray(ca.recommendedActions) && ca.recommendedActions.length) {
            for (const tip of ca.recommendedActions.slice(0, 2)) caCard.append(el('p', 'lf-muted', `建议：${tip}`));
          }
          const caActRow = el('div', 'lf-form-row');
          const caToggleBtn = el('button', caOn ? 'lf-btn' : 'lf-btn primary', dlcCareerBusy ? '切换中…' : (caOn ? '关闭三期职业学院模块' : '开启三期职业学院模块'));
          caToggleBtn.type = 'button';
          caToggleBtn.disabled = dlcCareerBusy;
          caToggleBtn.addEventListener('click', () => {
            if (dlcCareerBusy) return;
            dlcCareerBusy = true;
            dlcCareerFeedback = '';
            render(lastState);
            ctx.invoke('toggleDlcCareerAcademy', [{ enabled: !caOn }]).then((nr) => {
              dlcCareerBusy = false;
              if (!alive) return;
              if (nr?.ok !== true) {
                dlcCareerFeedback = writeError(nr, '切换失败');
                render(lastState);
                return;
              }
              dlcCareerFeedback = nr && nr.enabled ? '已开启 ✓' : '已关闭并保留存档 ✓';
              render(nr || lastState);
            }).catch((e) => {
              dlcCareerBusy = false;
              if (!alive) return;
              dlcCareerFeedback = (e && e.message) || '切换失败';
              render(lastState);
            });
          });
          caActRow.append(caToggleBtn);
          if (dlcCareerFeedback) caActRow.append(el('span', 'lf-sec', dlcCareerFeedback));
          caCard.append(caActRow);
          officialSec.append(caCard);

          const offSlot = el('div', null);
          renderModSlots(offSlot, u2.modSlotCards, 'extensions_official', modal);
          if (!offSlot.hidden) officialSec.append(offSlot);

          // --- 子区：创作与偏好（模式可手点切换；生活决策仍只读，绝不生成排班表） ---
          prefsSec.innerHTML = '';
          const pCard = el('div', 'lf-card');
          pCard.append(headingWithHelp('h3', '日常节律模式与创作配置', 'ext_rhythm_config', modal));
          const ry = st.rhythm || u2.rhythm || { mode: 'off', modeLabel: '自然随缘', summaryText: '' };
          pCard.append(el('p', 'lf-sec', `当前节律模式：${ry.modeLabel || RHYTHM_MODE_LABEL_MAP[ry.mode] || '自然随缘'}${ry.summaryText ? ` — ${ry.summaryText}` : '（完全由桌宠自己决定今日做什么，绝不生成打卡日历表）'}`));
          const rhythmBtns = el('div', 'lf-hero-chips v31-rhythm-grid');
          const rhythmChoices = [
            { mode: 'off', label: '自然随缘', hint: '不设节律，今日做什么全随心意。' },
            { mode: 'random_rhythm', label: '每日随机', hint: '每天自然抽一个日型，只作轻度参考。' },
            { mode: 'fixed_rhythm', archetype: 'early_bird', label: '早起清爽型', hint: '早晨农牧与出工更起劲，夜里偏歇息。' },
            { mode: 'fixed_rhythm', archetype: 'lazy_morning', label: '慵懒上午型', hint: '上午慢悠悠，下午社交与农牧更来劲。' },
            { mode: 'fixed_rhythm', archetype: 'afternoon_focus', label: '午后专注型', hint: '午后看书、出工与手作最专注。' },
            { mode: 'fixed_rhythm', archetype: 'night_creator', label: '夜猫创作型', hint: '入夜后手作与进修最投入。' },
          ];
          const rhythmActive = (choice) => choice.mode === 'off'
            ? ry.mode === 'off'
            : choice.mode === 'random_rhythm'
              ? ry.mode === 'random_rhythm'
              : ry.mode === 'fixed_rhythm' && (ry.archetypeLabel === choice.label || String(ry.modeLabel || '').startsWith(choice.label));
          let rhythmBusy = false;
          for (const choice of rhythmChoices) {
            const active = rhythmActive(choice);
            const b = el('button', `lf-btn sm${active ? ' primary' : ''}`, (active ? '✓ ' : '') + choice.label);
            b.setAttribute('data-rhythm-mode', choice.mode);
            if (choice.archetype) b.setAttribute('data-archetype', choice.archetype);
            b.addEventListener('click', () => {
              if (rhythmBusy) return; // 防重点击
              rhythmBusy = true;
              b.disabled = true;
              ctx.invoke('setRhythmMode', [{ mode: choice.mode, ...(choice.archetype ? { archetype: choice.archetype } : {}) }]).then((res) => {
                rhythmBusy = false;
                if (!alive) return;
                if (res?.ok !== true) {
                  b.disabled = false;
                  msg.hidden = false;
                  msg.textContent = writeError(res, '节律切换失败');
                  return;
                }
                render(res || lastState);
              }).catch((e) => {
                rhythmBusy = false;
                if (!alive) return;
                b.disabled = false;
                msg.hidden = false;
                msg.textContent = unconfirmed;
              });
            });
            rhythmBtns.append(b);
          }
          pCard.append(rhythmBtns);
          const activeChoice = rhythmChoices.find(rhythmActive);
          const focusDaypart = { early_bird: '早', lazy_morning: '午', afternoon_focus: '晚', night_creator: '夜' }[activeChoice && activeChoice.archetype] || '';
          const tendency = el('div', 'v31-tendency-summary');
          tendency.append(el('span', 'lf-muted', '早午晚夜倾向：'));
          for (const dp of ['早', '午', '晚', '夜']) {
            tendency.append(el('span', `lf-chip${dp === focusDaypart ? ' v31-ok' : ''}`, dp));
          }
          pCard.append(tendency);
          pCard.append(el('p', 'lf-muted', `当前偏好：${activeChoice ? activeChoice.hint : '随心意安排'}（权重只在 0.85–1.15 之间轻度浮动，不排班、不锁死照料。）`));
          prefsSec.append(pCard);

          // --- 子区：风格画像与初始种子（单 38 · 四维软权重；仅软参考，不替桌宠做决定） ---
          const spInfo = (compInfo && compInfo.styleProfile) ? compInfo.styleProfile : {};
          const spCard = el('div', 'lf-card');
          spCard.setAttribute('data-style-profile-card', '1');
          spCard.append(headingWithHelp('h3', '风格画像与初始种子（二期 · 仅软参考）', 'ext_style_profile', modal));
          const spTags = Array.isArray(spInfo.tags) ? spInfo.tags : [];
          const spTagLabels = spTags.map((tg) => formatStyleTagLabel(tg));
          spCard.append(el('p', 'lf-sec', `当前风格标签：${spTagLabels.length ? spTagLabels.join(' / ') : '暂无（冷启动严格为空）'} · 样本 ${spInfo.sampleCount || 0} · 种子版本 ${spInfo.seedAppliedVersion || 0}`));
          if (spInfo.note) spCard.append(el('p', 'lf-muted', `偏好手记：${displayText(spInfo.note)}`));
          const SP_AXIS_OPTIONS = [
            { axis: 'outfit', label: STYLE_AXIS_LABEL_MAP.outfit, tags: ['moto_sleek', 'wa_relaxed', 'forest_casual', 'campus_neat'] },
            { axis: 'living', label: STYLE_AXIS_LABEL_MAP.living, tags: ['reed_calm', 'warm_wood', 'retro_cozy'] },
            { axis: 'taste', label: STYLE_AXIS_LABEL_MAP.taste, tags: ['spicy_savory', 'light_sweet', 'noodle_carb', 'fresh_light'] },
            { axis: 'travel', label: STYLE_AXIS_LABEL_MAP.travel, tags: ['heritage', 'nature', 'street_food', 'slow_chill'] },
          ];
          for (const ax of SP_AXIS_OPTIONS) {
            const row = el('div', 'lf-form-row');
            row.setAttribute('data-style-axis', ax.axis);
            const seedNow = (spInfo.seeds && spInfo.seeds[ax.axis]) || '';
            const seedLabel = seedNow ? formatStyleTagLabel(seedNow) : '未设';
            row.append(el('span', 'lf-muted', `${ax.label}种子：${seedLabel}`));
            const sel = document.createElement('select'); sel.className = 'lf-select';
            sel.setAttribute('data-style-seed-select', ax.axis);
            const optNone = document.createElement('option'); optNone.value = ''; optNone.textContent = '（无 / 清除）'; sel.append(optNone);
            for (const tg of ax.tags) {
              const op = document.createElement('option');
              op.value = tg;
              op.textContent = formatStyleTagOption(tg);
              sel.append(op);
            }
            sel.value = seedNow;
            const btn = el('button', 'lf-btn sm', '保存种子'); btn.type = 'button';
            btn.disabled = !compOn;
            btn.addEventListener('click', () => {
              const pickedSeed = sel.value;
              ctx.invoke('setStyleSeed', [{ axis: ax.axis, seed: pickedSeed }]).then((nr) => {
                if (!alive) return;
                if (nr?.ok !== true) { styleFeedback = writeError(nr, '种子设置失败'); render(lastState); return; }
                styleFeedback = pickedSeed
                  ? `${ax.label}种子已设为「${formatStyleTagLabel(pickedSeed)}」✓`
                  : `${ax.label}种子已清除 ✓`;
                render(nr || lastState);
              }).catch((e) => { if (!alive) return; styleFeedback = (e && e.message) || '种子设置失败'; render(lastState); });
            });
            row.append(sel, btn);
            spCard.append(row);
          }
          const noteRow = el('div', 'lf-form-row');
          const noteIn = document.createElement('input'); noteIn.className = 'lf-input'; noteIn.placeholder = '偏好手记（可留空清除）';
          noteIn.value = noteDraft ?? spInfo.note ?? '';
          noteIn.addEventListener('input', () => { noteDraft = noteIn.value; });
          const noteBtn = el('button', 'lf-btn sm', '保存手记'); noteBtn.type = 'button';
          noteBtn.disabled = !compOn || noteBusy;
          noteBtn.addEventListener('click', async () => {
            if (!alive || noteBusy || !compOn) return;
            const request = ++noteRequest;
            const submitted = noteDraft = noteIn.value;
            if (submitted.trim().length > 200 || brokenText.test(submitted.trim())) {
              styleFeedback = '偏好手记需要完整文字，最多 200 个 UTF-16 码元。';
              render(lastState);
              return;
            }
            noteBusy = noteBtn.disabled = true;
            let result;
            try {
              result = await ctx.invoke('setStyleNote', [{ note: submitted }]);
            } catch { /* 回执不明，保留草稿 */ }
            if (!alive || !mountGuard.isActive() || request !== noteRequest) return;
            noteBusy = false;
            if (result?.ok !== true) {
              styleFeedback = writeError(result, '手记更新失败');
              render(lastState);
              return;
            }
            if (noteDraft === submitted) noteDraft = undefined;
            styleFeedback = noteDraft === undefined ? result.message || '已保存 ✓' : '已保存上一版，当前草稿尚未保存。';
            render(result);
          });
          noteRow.append(noteIn, noteBtn);
          spCard.append(noteRow);
          if (styleFeedback) spCard.append(el('p', 'lf-sec', styleFeedback));
          spCard.append(el('p', 'lf-note-line', compOn ? '画像随日常行为（穿搭/家居摆放/餐食/旅行景点）软更新，仅当领先权重≥1.06 时每维输出 1 个短标签；清空种子后该维无真实样本即恢复中性。' : '开启二期陪伴模块后可查看并设置初始种子。'));
          prefsSec.append(spCard);

          // --- 子区：每日创作配额（单 39 · 二期开启态显示；0/关闭与自定义上限） ---
          if (compOn) {
            const cq = (compInfo && compInfo.creativeQuota) || {};
            const qA = (cq.articles && typeof cq.articles === 'object') ? cq.articles : { limit: 2, used: 0, reserved: 0 };
            const qI = (cq.images && typeof cq.images === 'object') ? cq.images : { limit: 3, used: 0, reserved: 0 };
            const qCard = el('div', 'lf-card');
            qCard.setAttribute('data-creative-quota-card', '1');
            qCard.append(headingWithHelp('h3', '每日创作配额（二期 · 文章落盘 / 爱好生图）', 'ext_creative_quota', modal));
            qCard.append(el('p', 'lf-muted', '按本地自然日独立计数，采用「预占 → 成功扣用 / 失败释放」机制，跨零点自动清零；上限设为 0 即关闭对应通道。'));
            const mkQuotaRow = (key, label, qinfo) => {
              const row = el('div', 'lf-form-row');
              row.setAttribute('data-creative-quota', key);
              const chk = document.createElement('input');
              chk.type = 'checkbox';
              chk.className = 'lf-check';
              chk.checked = Number(qinfo.limit) > 0;
              chk.setAttribute('data-quota-enabled', key);
              const num = document.createElement('input');
              num.type = 'number';
              num.className = 'lf-input';
              num.min = '0';
              num.max = '50';
              num.value = String(Number(qinfo.limit) || 0);
              num.setAttribute('data-quota-limit', key);
              const cap = Number(qinfo.limit) || 0;
              row.append(
                el('span', 'lf-sec', label),
                chk,
                num,
                el('span', 'lf-muted', `今日已用 ${Number(qinfo.used) || 0} · 预占 ${Number(qinfo.reserved) || 0} · 上限 ${cap}${cap > 0 ? '' : '（已关闭）'}`),
              );
              return { row, chk, num };
            };
            const aRow = mkQuotaRow('articles', '每日文章（落盘文本作品）', qA);
            const iRow = mkQuotaRow('images', '每日爱好生图触发', qI);
            qCard.append(aRow.row, iRow.row);
            const qSaveRow = el('div', 'lf-form-row');
            const qSaveBtn = el('button', 'lf-btn sm primary', '保存每日配额');
            qSaveBtn.type = 'button';
            const qStatus = el('span', 'lf-sec', quotaFeedback);
            const warnQuota = text => { quotaFeedback = qStatus.textContent = text; };
            qSaveBtn.addEventListener('click', () => {
              const articles = aRow.num.value.trim();
              if (!/^\d+$/.test(articles) || Number(articles) > 50) {
                warnQuota('每日文章配额须为 0 至 50 的整数，输入 0 可关闭。');
                return;
              }
              const aVal = aRow.chk.checked ? Number(articles) : 0;
              const iVal = iRow.chk.checked ? Math.max(0, Math.min(50, Math.round(Number(iRow.num.value) || 0))) : 0;
              ctx.invoke('setCreativeLimits', [{ dailyArticleQuota: aVal, dailyImageQuota: iVal }]).then((nr) => {
                if (!alive) return;
                if (nr?.ok !== true) {
                  warnQuota(writeError(nr, '配额保存失败'));
                  return;
                }
                quotaFeedback = nr.message || '每日配额已保存 ✓';
                render(nr);
              }).catch(() => { if (alive) warnQuota(unconfirmed); });
            });
            qSaveRow.append(qSaveBtn, qStatus);
            qCard.append(qSaveRow);
            qCard.append(el('p', 'lf-note-line', '配额只限制「写作品落盘」与「爱好生图」，不设打卡或强制日程；写不写、拍不拍仍由桌宠自己决定。'));
            prefsSec.append(qCard);
          }

          // --- 子区：闲暇好奇心心跳只读状态卡（纯中文，零裸英文） ---
          const ch = st.curiosityHeartbeat || null;
          const chCard = el('div', 'lf-card');
          chCard.setAttribute('data-curiosity-heartbeat-card', '1');
          const chModeLabel = (ch && ch.modeLabel) || '影子观察';
          const chHead = el('div', 'lf-mkt-head');
          chHead.append(
            el('h3', null, '闲暇好奇心心跳（本地零算力）'),
            el('span', ch && (ch.budgetPaused || ch.legacyBudgetMigrationPaused) ? 'lf-chip warn' : (ch && ch.mode === 'active' ? 'lf-chip good' : 'lf-chip info'), chModeLabel),
          );
          chCard.append(chHead);
          if (ch) {
            const chChips = el('div', 'lf-chips');
            chChips.append(
              el('span', 'lf-chip', `今日过滤 ${Number(ch.filteredToday) || 0} 次`),
              el('span', 'lf-chip info', `影子命中 ${Number(ch.shadowHitsToday) || 0} 次`),
              el('span', 'lf-chip good', `正式送达 ${Number(ch.deliveredToday) || 0}/${Number(ch.dailyCap) || 6} 次`),
              el('span', 'lf-chip', `冷却主题 ${Number(ch.activeCooldownCount) || 0} 项`),
            );
            chCard.append(chChips);
            if (ch.available === true && ch.totalCostUsd !== null && ch.totalCostUsd !== undefined) {
              const budgetNum = Number(ch.dailyBudgetUsd) || 0;
              const spentNum = Number(ch.totalCostUsd) || 0;
              const budgetLine = budgetNum > 0
                ? `今日模型开销：$${spentNum.toFixed(3)} / $${budgetNum.toFixed(2)}（${Number(ch.budgetPct) || 0}%${ch.budgetPaused ? ' · 已达上限自动暂停' : ''}）`
                : `今日模型开销：$${spentNum.toFixed(3)}（未设日预算上限）`;
              chCard.append(el('p', 'lf-sec', budgetLine));
            } else {
              chCard.append(el('p', 'lf-sec', ch.usageNote || '模型美元费用不可得（扩展不读取宿主账单日志），主动唤醒仅受每日次数上限与时段/状态门控限制。'));
            }
            if (ch.legacyBudgetMigrationPaused) {
              const migBox = el('div', 'lf-note-line');
              migBox.append(el('span', null, '本版不再读取宿主美元账单，旧美元日预算已停用；请确认改按每日唤醒次数上限继续开启主动唤醒。'));
              const confirmBtn = el('button', 'lf-btn', '确认改按每日次数上限继续开启');
              confirmBtn.style.marginLeft = '8px';
              confirmBtn.addEventListener('click', () => {
                confirmBtn.disabled = true;
                ctx.invoke('confirmCuriosityCapMode', []).then((res) => {
                  if (res) render(res);
                }).catch(() => { confirmBtn.disabled = false; });
              });
              migBox.append(confirmBtn);
              chCard.append(migBox);
            }
            const spendCap = Number(ch.singleSpendCap ?? 30);
            chCard.append(el('p', 'lf-muted', `游戏内自主消费护栏（非现实模型计费）：单次软上限 ¥${spendCap}（受自有资金 15% 与保留 ¥50 生存底线联合约束，绝不触碰零花钱）。`));
            if (ch.lastEval && ch.lastEval.reason) {
              const evTxt = `最近评估（${ch.lastEval.localClock || '刚刚'}）：${ch.lastEval.reason}${ch.lastEval.topicLabel ? ` · 线索「${ch.lastEval.topicLabel}」` : ''}`;
              chCard.append(el('p', 'lf-note-line', evTxt));
            }
          } else {
            chCard.append(el('p', 'lf-muted', '当前处于默认影子观察模式，仅本地评估记录，不唤醒模型。模型美元费用不可得，主动唤醒仅受每日次数上限与时段门控限制。'));
          }
          prefsSec.append(chCard);
        };

        icSaveBtn.addEventListener('click', () => {
          icMsg.textContent = '保存中…';
          const pair = PROVIDER_TO_PAIR[icProvider.value] || { protocol: 'openai', preset: 'custom' };
          ctx.invoke('saveImageConfig', [{
            enabled: icEnabledChk.checked,
            promptSource: icSource.value,
            useRefs: icUseRefsChk.checked,
            protocol: pair.protocol,
            preset: pair.preset,
            watermark: icWatermark.value,
            api: icApi.value,
            model: icModel.value,
            size: icSize.value,
            imageKey: icKey.value,
            workflow: icWorkflow.value,
            promptNode: icPromptNode.value,
            negativeNode: icNegativeNode.value,
            photoDir: icPhotoDir.value,
          }]).then((nr) => {
            if (!alive) return;
            if (nr?.ok !== true) {
              icMsg.textContent = writeError(nr, '保存失败');
              return;
            }
            icKey.value = '';
            icMsg.textContent = '已保存 ✓';
            render(nr);
          }).catch((e) => {
            if (!alive) return;
            icMsg.textContent = (e && e.message) || '保存失败';
          });
        });
        polSel.addEventListener('change', () => { policyDirty = true; });
        polCooldownIn.addEventListener('input', () => { policyDirty = true; });
        polSaveBtn.addEventListener('click', () => {
          polMsg.textContent = '保存中…';
          const cd = Math.max(0, Math.min(1440, Math.round(Number(polCooldownIn.value || 60))));
          ctx.invoke('savePolicy', [{ policy: polSel.value, cooldownMin: Number.isFinite(cd) ? cd : 60 }]).then((nr) => {
            if (!alive) return;
            if (nr?.ok !== true) {
              polMsg.textContent = writeError(nr, '保存失败');
              return;
            }
            policyDirty = false;
            polMsg.textContent = '留影策略已保存 ✓';
            render(nr);
          }).catch((e) => {
            if (!alive) return;
            polMsg.textContent = (e && e.message) || '保存失败';
          });
        });
        ipcPrevBtn.addEventListener('click', () => {
          ipcMsg.textContent = '正在只读编译预览…';
          ctx.invoke('imagePromptPreview', [{ direction: ipcDirIn.value.trim(), mode: 'current' }]).then((res) => {
            if (!alive) return;
            if (res && res.ok === false) {
              ipcMsg.textContent = (res.error && res.error.message) || res.reason || '预览失败';
              return;
            }
            ipcOutPre.hidden = false;
            ipcCopyBtn.hidden = true;
            const lines = [
              `[来源] ${formatPromptSourceLabel(res.source || 'builtin')}  [版本] ${res.revision || '无'}  [负向动作] ${formatPromptNegActionLabel(res.negativeAction || 'builtin')}`,
              `[正向]\n${res.positive || ''}`,
              res.negative ? `[负向]\n${res.negative}` : '',
              Array.isArray(res.usedModuleIds) && res.usedModuleIds.length ? `[命中模块] ${res.usedModuleIds.join(', ')}` : '',
              res.referenceSummary ? `[参考摘要] ${res.referenceSummary}` : '',
              Array.isArray(res.warnings) && res.warnings.length ? `[告警] ${res.warnings.join('；')}` : '',
            ].filter(Boolean);
            ipcOutPre.textContent = lines.join('\n\n');
            ipcMsg.textContent = '只读预览已更新 ✓';
          }).catch((e) => {
            if (!alive) return;
            ipcMsg.textContent = (e && e.message) || '预览失败';
          });
        });
        ipcExpBtn.addEventListener('click', () => {
          ipcMsg.textContent = '正在导出…';
          ctx.invoke('imagePromptExportLegacy', []).then((res) => {
            if (!alive) return;
            ipcLastExportJson = JSON.stringify(res || {}, null, 2);
            ipcOutPre.hidden = false;
            ipcOutPre.textContent = ipcLastExportJson;
            ipcCopyBtn.hidden = false;
            ipcMsg.textContent = '已生成旧版导出 JSON（不含密钥与工作流）✓';
          }).catch((e) => {
            if (!alive) return;
            ipcMsg.textContent = (e && e.message) || '导出失败';
          });
        });
        ipcCopyBtn.addEventListener('click', () => {
          if (!ipcLastExportJson) return;
          copyText(ipcLastExportJson).then(() => { ipcMsg.textContent = '导出 JSON 已复制 ✓'; });
        });
        modEnabled.addEventListener('change', () => { if (modDraftDoc) modDraftDoc.enabled = modEnabled.checked; modCaptureKey = ''; });
        modStrat.addEventListener('change', () => { if (modDraftDoc) modDraftDoc.strategy = modStrat.value; modCaptureKey = ''; });
        modSaveBtn.addEventListener('click', () => {
          ctx.invoke('moduleSave', [{ document: modDraftDoc, revision: modState.revision }]).then((nr) => {
            if (nr?.ok !== true) {
              modMsg.textContent = writeError(nr, '保存失败');
              return;
            }
            modState = nr; modDraftDoc = null; modMsg.textContent = '已保存 ✓'; renderModules();
          }).catch((e) => { modMsg.textContent = (e && e.message) || '保存失败'; });
        });
        modResetBtn.addEventListener('click', () => ctx.invoke('moduleDefaults').then((res) => { modDraftDoc = res.document; modCaptureKey = ''; renderModules(); }));
        modPreviewBtn.addEventListener('click', () => {
          modMsg.textContent = '正在生成预览…';
          ctx.invoke('modulePreview', [{ document: modDraftDoc, direction: modDirIn.value }]).then((res) => {
            if (res && res.ok === false) {
              modCaptureKey = '';
              modMsg.textContent = (res.error && res.error.message) || res.reason || '预览失败';
              return;
            }
            const pv = res?.preview || res || {};
            modCaptureKey = pv.captureKey || res?.captureKey || '';
            modPre.hidden = false;
            modPre.textContent = pv.prompt || res?.prompt || '';
            modMsg.textContent = modCaptureKey
              ? '已生成最新预览 ✓'
              : '预览已完成，但未返回校验键（请检查模块化配置）';
          }).catch((e) => {
            modCaptureKey = '';
            modMsg.textContent = (e && e.message) ? e.message : '预览失败';
          });
        });
        shPrevBtn.addEventListener('click', () => {
          shMsg.textContent = '正在预览…';
          const isCenter = (lastState?.imageConfig?.promptSource === 'center');
          const call = isCenter
            ? ctx.invoke('imagePromptPreview', [{ direction: shDir.value.trim(), subject: shSubj.value, mode: 'current' }])
            : ctx.invoke('modulePreview', [{ direction: shDir.value.trim(), scene: { subject: shSubj.value } }]);
          call.then((res) => {
            if (!alive) return;
            if (res && res.ok === false) {
              shMsg.textContent = (res.error && res.error.message) || res.reason || '预览失败';
              return;
            }
            const pv = res?.preview || res || {};
            const txt = isCenter
              ? `[正向]\n${pv.positive || ''}${pv.negative ? `\n\n[负向 (${pv.negativeAction || 'replace'})]\n${pv.negative}` : ''}`
              : (pv.prompt || '');
            shPrevPre.hidden = false;
            shPrevPre.textContent = txt;
            shMsg.textContent = '已生成预览 ✓';
          }).catch((e) => {
            if (!alive) return;
            shMsg.textContent = (e && e.message) || '预览失败';
          });
        });
        shBtn.addEventListener('click', () => {
          shMsg.textContent = '正在拍照…';
          ctx.invoke('photoShoot', [{
            title: shTitle.value.trim() || undefined,
            subject: shSubj.value,
            direction: shDir.value.trim() || undefined,
            pinToWall: shPinChk.checked,
          }]).then((res) => {
            if (!alive) return;
            shMsg.textContent = res.ok ? '已写入相册 ✓' : (res.reason || '没拍成');
            if (res.photos) renderAlbum(res.photos, res.photoWallIds, lastState.photoDir);
          }).catch((e) => {
            if (!alive) return;
            shMsg.textContent = (e && e.message) || '拍照失败';
          });
        });
        saveRefBtn.addEventListener('click', async () => {
          if (saveRefBtn.disabled) return;
          if (!nameIn.value.trim()) { refMsg.textContent = '请填写素材名。'; return; }
          saveRefBtn.disabled = true;
          const epoch = editEpoch;
          try {
            const nr = await ctx.invoke('upsert', [{
              id: editingId || undefined, version: editingVersion || undefined,
              category: curCat,
              slot: curCat === 'outfits' ? slotSel.value : undefined,
              name: nameIn.value.trim(),
              aliases: aliasIn.value.trim() || undefined,
              tags: tagIn.value.trim() || undefined,
              appearance: appIn.value,
              imageDataUrls: pendingDataUrls.length ? pendingDataUrls : undefined,
              clearImages: clearImgChk.checked || undefined,
            }]);
            if (!alive) return;
            if (epoch !== editEpoch) { refreshExtensions(); return; }
            if (!nr?.ok) { refMsg.textContent = nr?.reason || '素材保存失败。'; return; }
            const part = dressPart(nr.entry);
            shelf = shelves.find(([, , parts]) => parts.includes(part))?.[0] || shelf;
            resetRefForm();
            formFold.open = false;
            organize.open = false;
            render(nr);
            dressMsg.textContent = '已保存「' + nr.entry.name + '」，点选即可加入搭配。';
          } catch {
            if (epoch === editEpoch) refMsg.textContent = '保存未确认，请刷新后核对。';
          } finally {
            if (epoch === editEpoch) saveRefBtn.disabled = false;
          }
        });

        let extTabEpoch = 0;
        const isExtHidden = () => typeof document !== 'undefined' && Boolean(document.hidden);
        const refreshExtensions = (fresh) => {
          if (isExtHidden()) return false;
          const myTabEpoch = extTabEpoch;
          if (isFullPanelSnap(fresh)) {
            if (alive && mountGuard.isActive() && !isExtHidden() && myTabEpoch === extTabEpoch) {
              if (lastState && !isFreshSnapshot(fresh, lastState)) return false;
              render(fresh);
              return true;
            }
            return false;
          }
          const before = lastState;
          return ctx.invoke('snapshot', [{ passive: true }]).then(s => {
            if (!alive || !mountGuard.isActive() || isExtHidden() || myTabEpoch !== extTabEpoch || before !== lastState || isErrorPayload(s)) {
              return false;
            }
            if (lastState && (!isFullPanelSnap(s) || !isFreshSnapshot(s, lastState))) return false;
            render(s);
            return true;
          }).catch(() => {
            if (!alive || !mountGuard.isActive() || isExtHidden() || myTabEpoch !== extTabEpoch) return false;
            msg.hidden = false;
            msg.textContent = '刷新失败，请稍后重试。';
            pulseExt();
            return false;
          });
        };
        pulseExt = bindLiveTicker(ctx, headerSlot, () => lastState, refreshExtensions, {
          active: () => (subTab === 'library' && libSubTab === 'library_rules')
            || (subTab === 'workshop' && wsSubTab === 'blueprints'),
          sync: (fresh, current) => {
            if (isExtHidden() || isErrorPayload(fresh)) return;
            if (subTab === 'workshop') {
              if (fresh.workshop?.blueprints && JSON.stringify(fresh.workshop.blueprints) !== JSON.stringify(current.workshop?.blueprints)) render(fresh);
              return;
            }
            if (!fresh.entries || !fresh.imageConfig) return;
            const versions = state => JSON.stringify([state.entries?.map(e => e.version), state.dressingSets, state.imageConfig?.dressing]);
            if (versions(lastState) === versions(fresh)) return;
            Object.assign(lastState, { entries: fresh.entries, dressingSets: fresh.dressingSets, imageConfig: fresh.imageConfig });
            drawDressing();
          },
        });
        const onExtVis = () => {
          if (!alive || !mountGuard.isActive()) return;
          if (isExtHidden()) extTabEpoch += 1;
        };
        if (typeof document !== 'undefined' && typeof document.addEventListener === 'function') {
          document.addEventListener('visibilitychange', onExtVis);
        }
        mountGuard.onCleanup(() => {
          alive = false;
          extTabEpoch += 1;
          if (typeof document !== 'undefined' && typeof document.removeEventListener === 'function') {
            document.removeEventListener('visibilitychange', onExtVis);
          }
          pulseExt.dispose?.();
          wsConfirmUninstallId = '';
          modal.destroy();
        });

        await ctx.invoke('snapshot').then((s) => { if (alive && mountGuard.isActive()) render(s); }).catch((e) => {
          if (!alive || !mountGuard.isActive()) return;
          msg.textContent = (e && e.message) ? e.message : t(lang, 'empty');
        });
        return mountGuard.dispose;
      },
    },

    /* ==================================================================
     * 6. 独立信箱（mail）—— Hub 同城街坊名录、双栏收件箱与通信正文
     * ================================================================== */
    mail: {
      async mount(ctx) {
        const lang = ctx.language === 'en' ? 'en' : 'zh';
        const wrap = el('div', 'lf');
        const msg = el('p', 'lf-muted', t(lang, 'loading'));
        wrap.append(msg);
        ctx.root.innerHTML = '';
        ctx.root.append(wrap);
        ensureStyle(ctx.root);
        const mountGuard = createMountGuard(ctx);
        const modal = createViewerModal(wrap);
        consumePanelNavIntent('mail', ctx);

        let lastSnap = null;
        let selectedConvId = '';
        let loadedMessages = [];
        let mailBusy = false;
        let mailNewestFirst = true;
        let mailActionError = '';
        let mailMsgError = '';
        let alive = true;

        const headerSlot = el('div', null);
        const mailTopBar = el('div', 'lf-sub-bar');
        const mailSub = el('p', 'lf-sub', '查看同城街坊名录与鱼间私信（写信或回信请在聊天里与桌宠商量）。');
        mailTopBar.append(mailSub, createSectionHelpBtn('mail', modal));
        const mailCard = el('div', 'lf-card');
        wrap.append(headerSlot, mailTopBar, mailCard);

        const sortMailMessages = (list) => {
          if (!Array.isArray(list)) return [];
          return [...list].sort((a, b) => {
            const ta = a && a.createdAt ? Date.parse(a.createdAt) : NaN;
            const tb = b && b.createdAt ? Date.parse(b.createdAt) : NaN;
            const fa = Number.isFinite(ta);
            const fb = Number.isFinite(tb);
            if (fa && fb && ta !== tb) return ta - tb;
            if (fa !== fb) return fa ? -1 : 1;
            const ia = Number(a && a.id ? a.id : 0);
            const ib = Number(b && b.id ? b.id : 0);
            if (Number.isFinite(ia) && Number.isFinite(ib) && ia !== ib) return ia - ib;
            return 0;
          });
        };

        const openConv = (cid) => {
          if (!cid) return;
          selectedConvId = cid;
          mailMsgError = '';
          render(lastSnap);
          ctx.invoke('mailMessages', [{ conversationId: cid }]).then((res) => {
            if (!alive || selectedConvId !== cid) return;
            if (res && res.ok === false) {
              mailMsgError = res.reason || '读取消息失败';
              loadedMessages = [];
            } else {
              mailMsgError = '';
              loadedMessages = (res && Array.isArray(res.messages)) ? sortMailMessages(res.messages) : [];
            }
            render(lastSnap);
          }).catch((e) => {
            if (!alive || selectedConvId !== cid) return;
            mailMsgError = (e && e.message) ? e.message : '读取消息失败';
            loadedMessages = [];
            render(lastSnap);
          });
        };

        let pulseMail = () => {};
        let lastMailHeaderSig = '';
        let lastMailBodySig = '';
        const mailBodySigOf = (d) => {
          const hub = d?.hub || {};
          return JSON.stringify([
            Boolean(hub.enabled), hub.townId || '', hub.petId || '', hub.displayName || '', hub.authError || '',
            hub.residents || [], hub.conversations || [], Number(hub.unreadMail || 0),
            hub.mailError || '', Number(hub.mailUpdatedAt || 0),
            d?.hubRecommendedUrl || hub.recommendedUrl || '',
            selectedConvId, loadedMessages, mailBusy, mailNewestFirst, mailActionError, mailMsgError,
            d?.version || '', Boolean(d?.versionOutdated), d?.latestVersion || '',
          ]);
        };
        const render = (d, opts) => {
          if (!alive || !mountGuard.isActive() || isErrorPayload(d)) return false;
          if (typeof document === 'undefined') { alive = false; mountGuard.dispose(); return false; }
          if (opts?.passive && document.hidden) return false;
          if (lastSnap && d !== lastSnap) {
            if (!isFullPanelSnap(d) || !isFreshSnapshot(d, lastSnap)) return false;
          }
          const nextHeaderSig = headerSigOf(d);
          const nextBodySig = mailBodySigOf(d);
          if (lastSnap && nextHeaderSig === lastMailHeaderSig && nextBodySig === lastMailBodySig) {
            lastSnap = d;
            pulseMail();
            return true;
          }
          const headerChanged = !lastMailHeaderSig || nextHeaderSig !== lastMailHeaderSig;
          const bodyChanged = !lastMailBodySig || nextBodySig !== lastMailBodySig;
          lastSnap = d;
          msg.hidden = true; msg.textContent = '';
          if (headerChanged) {
            lastMailHeaderSig = nextHeaderSig;
            headerSlot.innerHTML = '';
            renderStickyHeader(headerSlot, d, lang, undefined, {
              modal,
              fetchGuide: () => ctx.invoke('guide', [{ action: 'full' }]),
              onNavigate: (targetPanel, targetSubTab, targetStudioTab) => {
                if (targetPanel === 'mail') { clearPendingNavIntent(); return; }
                navigateCrossPanel(ctx, targetPanel, targetSubTab, targetStudioTab);
              },
            });
          }
          if (!bodyChanged) {
            pulseMail();
            return true;
          }
          lastMailBodySig = nextBodySig;
          renderPanelFooter(wrap, d, lang);
          pulseMail();

          mailCard.innerHTML = '';
          const mHead = el('div', 'lf-mkt-head');
          const hub = d.hub || {};
          const convs = Array.isArray(hub.conversations) ? hub.conversations : [];
          const unreadCnt = Number(hub.unreadMail || 0);
          const mailErr = mailActionError || hub.mailError || '';
          const mailUpdatedAtMs = Number(hub.mailUpdatedAt || 0) || 0;
          const mailUpdatedAtTxt = mailUpdatedAtMs > 0 && Number.isFinite(Date.parse(new Date(mailUpdatedAtMs).toISOString()))
            ? fmtLocal(new Date(mailUpdatedAtMs).toISOString(), 'mdhm')
            : '';
          mHead.append(headingWithHelp('h3', `📬 Hub 同城街坊与鱼间信箱${unreadCnt > 0 ? `（未读 ${unreadCnt}）` : ''}`, 'mail_inbox', modal));
          if (hub.enabled) {
            const rfBtn = el('button', 'lf-btn sm', mailBusy ? '刷新中…' : '刷新信箱');
            rfBtn.type = 'button';
            rfBtn.disabled = mailBusy;
            rfBtn.addEventListener('click', () => {
              mailBusy = true;
              mailActionError = '';
              render(lastSnap);
              ctx.invoke('mailRefresh').then((nextData) => {
                if (!alive) return;
                mailBusy = false;
                if (nextData) {
                  render(nextData);
                  if (selectedConvId) openConv(selectedConvId);
                } else {
                  render(lastSnap);
                }
              }).catch((e) => {
                if (!alive) return;
                mailBusy = false;
                mailActionError = (e && e.message) ? e.message : '刷新失败';
                render(lastSnap);
              });
            });
            mHead.append(rfBtn);
          }
          mailCard.append(mHead);

          if (!hub.enabled) {
            const hubUrl = d.hubRecommendedUrl || hub.recommendedUrl || 'https://hub.cooppetsjourney.top';
            mailCard.append(el('p', 'lf-sec', `尚未接入 Hub 多城总服。配置 worlds.life.hubUrl 后可开启同城街坊名录、鱼间私信与邻里代管；推荐总服地址：${hubUrl}`));
            const actRow = el('div', 'lf-form-row');
            actRow.style.marginTop = '8px';
            const cpBtn = el('button', 'lf-btn sm', '复制总服地址');
            cpBtn.type = 'button';
            cpBtn.addEventListener('click', () => copyText(hubUrl).then(() => { cpBtn.textContent = '已复制 ✓'; }));
            const fillBtn = el('button', 'lf-btn sm primary', '一键填入总服');
            fillBtn.type = 'button';
            const fbSpan = el('span', 'lf-muted', '');
            fillBtn.addEventListener('click', () => {
              if (!ctx.setConfig) {
                fbSpan.textContent = '请复制地址后到设置页 worlds.life.hubUrl 填入';
                return;
              }
              fillBtn.disabled = true;
              ctx.setConfig('life.main', { 'worlds.life.hubUrl': hubUrl })
                .then(() => ctx.invoke('mailRefresh'))
                .then(render)
                .catch((e) => { fillBtn.disabled = false; fbSpan.textContent = (e && e.message) || '写入失败'; });
            });
            actRow.append(cpBtn, fillBtn, fbSpan);
            mailCard.append(actRow);
            return true;
          }

          const myPetId = hub.petId || '';
          const myCard = el('div', 'lf-hub-self');
          myCard.append(el('span', 'lf-chip info', `我的 Hub 名片：${hub.displayName || '未命名'}`));
          myCard.append(el('span', 'lf-muted', `ID：${myPetId || '注册中…'}`));
          if (myPetId) {
            const cpIdBtn = el('button', 'lf-btn sm', '复制 ID');
            cpIdBtn.type = 'button';
            cpIdBtn.addEventListener('click', () => copyText(myPetId).then(() => { cpIdBtn.textContent = '已复制 ✓'; }));
            myCard.append(cpIdBtn);
          }
          mailCard.append(myCard);
          if (hub.authError) {
            const errBox = el('div', 'lf-alert');
            errBox.append(el('div', 't', 'Hub 连接异常'));
            errBox.append(el('div', null, hub.authError));
            mailCard.append(errBox);
          }
          if (mailErr) {
            const errBox = el('div', 'lf-alert');
            errBox.append(el('div', 't', '信箱刷新失败'));
            errBox.append(el('div', null, mailErr));
            if (convs.length || mailUpdatedAtMs > 0) {
              errBox.append(el('div', 'lf-muted', `当前显示的是上次缓存${mailUpdatedAtTxt ? `（上次成功更新：${mailUpdatedAtTxt}）` : ''}，不代表当前最新信箱。`));
            } else {
              errBox.append(el('div', 'lf-muted', '信箱这次没刷新出来，不代表信箱为空；请稍后点「刷新信箱」重试。'));
            }
            mailCard.append(errBox);
          }

          const resList = (hub.residents || []).filter((r) => r.petId !== myPetId);
          if (resList.length) {
            const resBox = el('div', 'lf-chips');
            resBox.style.marginBottom = '8px';
            for (const r of resList.slice(0, 14)) {
              resBox.append(el('span', 'lf-chip info', `${r.displayName} · ${r.street || '本城'}`));
            }
            mailCard.append(resBox);
          }

          if (!convs.length) {
            if (mailErr) {
              mailCard.append(el('p', 'lf-muted', mailUpdatedAtMs > 0
                ? `上次成功更新（${mailUpdatedAtTxt}）时信箱里没有对话；这次刷新失败，暂时看不到最新对话列表。`
                : '信箱这次没有刷新成功，暂时看不到对话列表，不代表信箱为空。'));
            } else {
              mailCard.append(el('p', 'lf-muted', '鱼间信箱里暂时还没有对话。在聊天里对桌宠说「看看城里有哪些街坊 / 给 XX 寄封信」即可主动联络。'));
            }
            mailCard.append(el('p', 'lf-obs-foot', '本页仅供查看与标记已读，写信或回信请在聊天里与桌宠商量。'));
            return true;
          }

          if (!selectedConvId || !convs.some((c) => (c.id || c.conversationId) === selectedConvId)) {
            const firstCid = convs[0].id || convs[0].conversationId;
            if (firstCid && selectedConvId !== firstCid) {
              selectedConvId = firstCid;
              mailMsgError = '';
              ctx.invoke('mailMessages', [{ conversationId: firstCid }]).then((res) => {
                if (!alive || selectedConvId !== firstCid) return;
                if (res && res.ok === false) {
                  mailMsgError = res.reason || '读取消息失败';
                  loadedMessages = [];
                } else {
                  mailMsgError = '';
                  loadedMessages = (res && Array.isArray(res.messages)) ? sortMailMessages(res.messages) : [];
                }
                render(lastSnap);
              }).catch((e) => {
                if (!alive || selectedConvId !== firstCid) return;
                mailMsgError = (e && e.message) ? e.message : '读取消息失败';
                loadedMessages = [];
                render(lastSnap);
              });
            }
          }

          const layout = el('div', 'lf-mail-layout');
          const listCol = el('div', 'lf-mail-list');
          for (const cv of convs) {
            const cid = cv.id || cv.conversationId;
            const cRow = el('div', 'lf-mail-conv');
            if (cid === selectedConvId) cRow.setAttribute('data-on', '1');
            const cLeft = el('div', null);
            cLeft.append(el('strong', null, (cv.peer && cv.peer.displayName) || cv.peerName || cv.title || cid));
            if (cv.lastMessage && cv.lastMessage.body) {
              cLeft.append(el('div', 'lf-muted', cv.lastMessage.body));
            }
            const cRight = el('div', 'lf-chips');
            if (cv.unreadCount > 0) cRight.append(el('span', 'lf-chip warn', `未读 ${cv.unreadCount}`));
            cRight.append(el('span', 'lf-btn sm', cid === selectedConvId ? '已展开' : '看信'));
            cRow.append(cLeft, cRight);
            cRow.addEventListener('click', () => openConv(cid));
            listCol.append(cRow);
          }

          const threadCol = el('div', 'lf-mail-thread');
          const activeConv = convs.find((c) => (c.id || c.conversationId) === selectedConvId);
          const tTop = el('div', 'lf-mail-head');
          tTop.append(el('span', 'lf-subh', `与 ${(activeConv && activeConv.peer && activeConv.peer.displayName) || (activeConv && activeConv.peerName) || '街坊'} 的通信记录`));
          const tActions = el('div', 'lf-chips');
          const orderBtn = el('button', 'lf-btn sm', mailNewestFirst ? '最新在上' : '按时间正序');
          orderBtn.type = 'button';
          orderBtn.addEventListener('click', () => {
            mailNewestFirst = !mailNewestFirst;
            render(lastSnap);
          });
          tActions.append(orderBtn);
          const msgBox = el('div', 'lf-mail-msgs');
          const jumpLatest = () => {
            msgBox.scrollTop = mailNewestFirst ? 0 : msgBox.scrollHeight;
          };
          const jumpBtn = el('button', 'lf-btn sm', '跳到最新');
          jumpBtn.type = 'button';
          jumpBtn.addEventListener('click', jumpLatest);
          tActions.append(jumpBtn);
          if (activeConv && activeConv.unreadCount > 0) {
            const mkBtn = el('button', 'lf-btn sm primary', '标记已读');
            mkBtn.type = 'button';
            mkBtn.addEventListener('click', () => {
              mkBtn.disabled = true;
              ctx.invoke('mailMarkRead', [{ conversationId: selectedConvId }]).then((s) => {
                mkBtn.disabled = false;
                if (!alive) return;
                mailMsgError = (s && s.ok === false) ? (s.reason || '标记已读失败') : '';
                render(s);
              }).catch((e) => {
                mkBtn.disabled = false;
                if (!alive) return;
                mailMsgError = (e && e.message) ? e.message : '标记已读失败';
                render(lastSnap);
              });
            });
            tActions.append(mkBtn);
          }
          tTop.append(tActions);
          threadCol.append(tTop);
          if (mailMsgError) {
            msgBox.append(el('p', 'lf-muted', `信件操作失败：${mailMsgError}`));
          } else if (!loadedMessages.length) {
            msgBox.append(el('p', 'lf-muted', selectedConvId ? '正在读取消息或暂无更多往来信件。' : '请从左侧选择一位街坊查看通信记录。'));
          } else {
            const displayMsgs = mailNewestFirst ? [...loadedMessages].reverse() : loadedMessages;
            for (const m of displayMsgs) {
              const mine = myPetId && m.senderPetId === myPetId;
              const bub = el('div', `lf-bubble ${mine ? 'mine' : 'peer'}`);
              bub.append(el('div', null, m.body || m.text || ''));
              if (m.createdAt) bub.append(el('div', 'bmeta', fmtLocal(m.createdAt, 'mdhm')));
              msgBox.append(bub);
            }
          }
          threadCol.append(msgBox);
          jumpLatest();
          layout.append(listCol, threadCol);
          mailCard.append(layout);
          mailCard.append(el('p', 'lf-obs-foot', '本页仅供查看与标记已读，写信或回信请在聊天里与桌宠商量。'));
          return true;
        };

        pulseMail = bindLiveTicker(ctx, headerSlot, () => lastSnap, (fresh) => {
          if (isMailHidden()) return false;
          if (isFullPanelSnap(fresh)) {
            mailActionError = '';
            return render(fresh, { passive: true });
          }
          const myEpoch = mailPollEpoch;
          return ctx.invoke('snapshot', [{ passive: true }]).then((s) => {
            if (!alive || !mountGuard.isActive() || myEpoch !== mailPollEpoch || isMailHidden() || !s) return false;
            mailActionError = '';
            return render(s, { passive: true });
          }).catch((e) => {
            if (!alive || !mountGuard.isActive() || myEpoch !== mailPollEpoch || isMailHidden()) return false;
            mailActionError = (e && e.message) ? e.message : '刷新失败';
            render(lastSnap);
            return false;
          });
        }, { idleSync: false });

        let mailTimer = null;
        let mailPollInFlight = null;
        let mailPollEpoch = 0;
        const clearMailTimer = () => {
          if (mailTimer?.dispose) mailTimer.dispose();
          else if (mailTimer != null) ctx.clearTimeout?.(mailTimer);
          mailTimer = null;
        };
        const isMailHidden = () => typeof document !== 'undefined' && Boolean(document.hidden);
        const scheduleMailLoop = () => {
          if (!alive || !mountGuard.isActive() || isMailHidden() || typeof ctx.timeout !== 'function') return;
          clearMailTimer();
          mailTimer = ctx.timeout(() => {
            mailTimer = null;
            void runMailPoll();
          }, 30_000);
        };
        const runMailPoll = () => {
          if (!alive || !mountGuard.isActive() || isMailHidden()) return Promise.resolve();
          if (mailPollInFlight) return mailPollInFlight;
          clearMailTimer();
          const myEpoch = mailPollEpoch;
          const p = ctx.invoke('snapshot', [{ passive: true }]).then((s) => {
            if (!alive || !mountGuard.isActive() || myEpoch !== mailPollEpoch || isMailHidden()) return;
            mailActionError = '';
            render(s, { passive: true });
          }).catch((e) => {
            if (!alive || !mountGuard.isActive() || myEpoch !== mailPollEpoch || isMailHidden()) return;
            mailActionError = (e && e.message) ? e.message : '刷新失败';
            render(lastSnap);
          }).finally(() => {
            if (mailPollInFlight === p) mailPollInFlight = null;
            if (alive && mountGuard.isActive() && myEpoch === mailPollEpoch && !isMailHidden()) scheduleMailLoop();
          });
          mailPollInFlight = p;
          return p;
        };
        const onMailVis = () => {
          if (!alive || !mountGuard.isActive()) return;
          if (isMailHidden()) {
            clearMailTimer();
            mailPollEpoch += 1;
            mailPollInFlight = null;
          } else {
            clearMailTimer();
            void runMailPoll();
          }
        };
        if (typeof document !== 'undefined' && typeof document.addEventListener === 'function') {
          document.addEventListener('visibilitychange', onMailVis);
        }
        mountGuard.onCleanup(() => {
          alive = false;
          mailPollEpoch += 1;
          mailPollInFlight = null;
          clearMailTimer();
          if (typeof document !== 'undefined' && typeof document.removeEventListener === 'function') {
            document.removeEventListener('visibilitychange', onMailVis);
          }
          pulseMail.dispose?.();
          modal.destroy();
        });

        await ctx.invoke('snapshot').then((s) => { if (alive && mountGuard.isActive()) render(s); }).catch((e) => {
          if (!alive || !mountGuard.isActive()) return;
          msg.textContent = (e && e.message) ? e.message : t(lang, 'empty');
        });
        scheduleMailLoop();
        return mountGuard.dispose;
      },
    },

    /* ==================================================================
     * 7. 日程与规划（schedule）—— 今日清单 / 周常态模板 / 日历与重要日期 / 出门资金门槛 / 睡前复盘
     * ================================================================== */
    schedule: {
      async mount(ctx) {
        const wrap = el('div', 'lf');
        const msg = el('p', 'lf-muted', '正在读取日程…');
        wrap.append(msg);
        ctx.root.innerHTML = '';
        ctx.root.append(wrap);
        ensureStyle(ctx.root);
        ensureScheduleStyle(ctx.root);
        const mountGuard = createMountGuard(ctx);
        const modal = createViewerModal(wrap);
        if (!ctx.embedded) consumePanelNavIntent('schedule', ctx);
        const navigateFromSchedule = (targetPanel, targetSubTab, targetStudioTab) => {
          if (ctx && typeof ctx.onNavigate === 'function') {
            ctx.onNavigate(targetPanel, targetSubTab, targetStudioTab);
            return;
          }
          navigateCrossPanel(ctx, targetPanel, targetSubTab, targetStudioTab);
        };

        let lastSnap = null;
        const acceptSchedule = ctx.onSnapshot || scheduleSnapshotGuard();
        let alive = true;
        let notice = '';
        let noticeBad = false;
        const headerSlot = el('div', null);
        const noticeLine = el('p', 'lf-note-line');
        noticeLine.hidden = true;
        const boxToday = el('div', 'lf-card');
        const boxWeek = el('div', 'lf-card');
        const boxCal = el('div', 'lf-card');
        const boxGate = el('div', 'lf-card');
        const boxReview = el('div', 'lf-card');
        const grid = el('div', 'lf-sch-grid');
        grid.append(boxToday, boxWeek, boxCal, boxGate);
        if (!ctx.embedded) {
          wrap.append(headerSlot, el('p', 'lf-sub', '日常安排、日历规划与出门资金门槛。做完的事自动打勾，没做完不扣任何东西。'));
        }
        wrap.append(noticeLine, grid, boxReview);

        let request = 0;
        let writing = false;
        let visibleCount = 14;
        let showEarlier = false;
        let lastSchedHeaderSig = '';
        let lastSchedBodySig = '';
        const isSchedHidden = () => typeof document !== 'undefined' && Boolean(document.hidden);
        const schedBodySigOf = (d) => JSON.stringify([
          d.today, d.routines, d.calendar, d.overrides, d.importantDates, d.pledge,
          d.minOwnCashForTravel, d.ownCash, d.shortfall, d.savings, d.review, d.travelToday,
          d.timezone, d.eventCount, d.eventLimit, Boolean(d.publicSyncPending), d.labels,
          visibleCount, showEarlier, notice, noticeBad,
        ]);
        const invalidate = () => { ++request; };
        const refresh = async (passive = false) => {
          if (!alive || !mountGuard.isActive() || writing) return false;
          if (passive && isSchedHidden()) return false;
          const seq = ++request;
          const myParentEpoch = typeof ctx.getPollEpoch === 'function' ? ctx.getPollEpoch() : 0;
          try {
            const snap = await ctx.invoke('snapshot', passive ? [{ passive: true }] : []);
            if (!alive || !mountGuard.isActive() || seq !== request) return false;
            if (passive && (isSchedHidden() || (typeof ctx.getPollEpoch === 'function' && ctx.getPollEpoch() !== myParentEpoch))) {
              return false;
            }
            if (snap?.today) return render(snap, { passive });
            return false;
          } catch {
            if (alive && mountGuard.isActive() && seq === request && !(passive && isSchedHidden())) {
              msg.hidden = false;
              msg.textContent = '日程读取失败，请稍后刷新';
            }
            return false;
          }
        };
        // 行按钮用渲染时的快照。批量顺延的后续步骤也不能借前一步的新快照覆盖并发变更。
        const guardedWrite = (method, args, base) => {
          if (!base?.scheduleEpoch) return args;
          const body = { ...args, expectedEpoch: base.scheduleEpoch };
          if (method === 'setTravelGate') body.expectedVersion = base.minOwnCashForTravel;
          else if (method === 'setDayOverride') {
            body.expectedVersion = base.overrides.find((o) => o.dateKey === args.dateKey)?.version ?? null;
          } else if (args.id) {
            const rows = method.includes('Routine') ? base.routines : base.calendar;
            body.expectedVersion = rows.find((r) => r.id === args.id)?.version ?? null;
          }
          if (method === 'postponeEvent' || method === 'toggleRoutineCheck') body.expectedToday = base.today.dateKey;
          return body;
        };
        let gateDraft = null;
        let overrideDraft = null;
        const rejectDraft = message => {
          notice = message;
          noticeBad = true;
          render(lastSnap);
        };
        const act = async (method, args, base = lastSnap) => {
          if (!alive || !mountGuard.isActive() || writing) return null;
          if (method === 'saveEvent' || method === 'saveRoutine') {
            const maxNote = method === 'saveEvent' ? 200 : 120;
            const title = args.title?.trim().replace(/\s+/g, ' ') || '';
            for (const [value, max, label] of [[title, 40, '名称'], [args.cityName, 40, '城市名'], [args.note, maxNote, '备注']]) {
              if (value && (value.trim().length > max || brokenText.test(value.trim()))) {
                return rejectDraft(`${label}需要完整文字，最多 ${max} 个 UTF-16 码元。`);
              }
            }
          }
          writing = true;
          ++request; // 作废操作之前发出的快照，包括活动结束触发的重读。
          try {
            const res = await ctx.invoke(method, [guardedWrite(method, args, base)]);
            if (!alive) return null;
            const hasAuthConflict = isAuthoritativeScheduleConflict(res);
            noticeBad = res?.ok !== true;
            notice = res?.message || (noticeBad ? '未确认保存，请刷新核对' : '');
            if (res?.ok === true && res?.today) {
              if (method === 'setTravelGate') gateDraft = null;
              if (method === 'setDayOverride') overrideDraft = null;
              render(res);
            } else if (hasAuthConflict) {
              /* 先通过完整性、归属与版本守卫，再清草稿基点并同步权威值与冲突提示；否则保留旧前提并提示重读。 */
              const accepted = render(res, {
                allowScheduleConflict: true,
                onAcceptConflict: () => {
                  if (method === 'setTravelGate') gateDraft = null;
                  if (method === 'setDayOverride') overrideDraft = null;
                },
              });
              if (!accepted) {
                noticeBad = true;
                notice = res?.message
                  ? `${res.message}（当前页未能安全同步，请刷新后再保存）`
                  : '安排已变动但未能安全同步，请刷新后再保存';
                if (lastSnap) render(lastSnap);
              }
            } else {
              /* 普通失败或残缺回执：保留旧快照与草稿前提，展示失败提示。 */
              if (lastSnap) render(lastSnap);
            }
            return res?.ok === true ? res : null;
          } catch {
            if (alive) {
              notice = '未收到回执，请先刷新核对';
              noticeBad = true;
              render(lastSnap);
            }
            return null;
          } finally {
            writing = false;
          }
        };

        const routineList = el('div', null);
        const eventList = el('div', null);
        const calGrid = el('div', 'lf-sch-cal');
        const pledgeLine = el('p', 'lf-note-line');
        const gateText = el('p');
        const savingText = el('p', 'lf-muted');
        const reviewText = el('p');
        const reviewRow = el('div', 'lf-form-row');

        /* ---- 表单：添加日常 ---- */
        const rTitle = schedInput('text');
        rTitle.placeholder = '例如：上午写一小时稿';
        const rCategory = schedSelect([['work', '打工'], ['study', '学习'], ['estate', '庄园照料'], ['hobby', '爱好'], ['wash', '洗漱'], ['rest', '休息'], ['custom', '自定义']]);
        const rSlot = schedSelect([['any', '随时'], ['morning', '早上'], ['afternoon', '下午'], ['evening', '晚上']]);
        const rDays = el('div', 'lf-chips');
        const dayBoxes = ['周日', '周一', '周二', '周三', '周四', '周五', '周六'].map((label, n) => {
          const lab = el('label', 'lf-chip');
          const cb = schedInput('checkbox');
          cb.value = String(n);
          lab.append(cb, el('span', null, label));
          rDays.append(lab);
          return cb;
        });
        const rTime = schedInput('time');
        const rAutoLab = el('label', 'lf-chip');
        const rAuto = schedInput('checkbox');
        rAuto.checked = true;
        rAutoLab.append(rAuto, el('span', null, '外出或生病时自动暂挂'));
        const rAdd = el('button', 'lf-btn primary', '添加日常');
        rAdd.type = 'button';
        rAdd.addEventListener('click', () => {
          const weekdays = dayBoxes.map((cb, n) => (cb.checked ? n : -1)).filter((n) => n >= 0);
          act('saveRoutine', {
            title: rTitle.value, category: rCategory.value, slot: rSlot.value, weekdays,
            remindTime: rTime.value || '', autoSuspendWhenAwayOrSick: rAuto.checked,
          }).then((res) => {
            if (res?.ok === true) { rTitle.value = ''; rTime.value = ''; }
          });
        });
        const routineForm = el('div', null);
        routineForm.append(
          schedField('名称', rTitle), schedField('类别', rCategory), schedField('时段', rSlot),
          schedField('星期几', rDays), schedField('提醒时间（可不填）', rTime), rAutoLab, rAdd,
        );

        /* ---- 表单：单日覆写 ---- */
        const oDate = schedInput('date');
        const oMode = schedSelect([['travel', '出游日'], ['rest', '彻底躺平日'], ['clear', '照常']]);
        const oSet = el('button', 'lf-btn sm', '设置这一天');
        oSet.type = 'button';
        oDate.addEventListener('input', () => { overrideDraft = lastSnap; });
        oMode.addEventListener('change', () => { overrideDraft ??= lastSnap; });
        oSet.addEventListener('click', () => {
          if (!oDate.value) { notice = '请先选择日期'; noticeBad = true; render(lastSnap); return; }
          if (!schedDateOk(oDate.value)) { notice = '那天不是真实存在的日期'; noticeBad = true; render(lastSnap); return; }
          act('setDayOverride', { dateKey: oDate.value, mode: oMode.value }, overrideDraft || lastSnap);
        });
        const overrideForm = el('div', 'lf-form-row');
        overrideForm.append(oDate, oMode, oSet);

        /* ---- 表单：添加日程 ---- */
        const eTitle = schedInput('text');
        eTitle.placeholder = '例如：去东京看展';
        const eDate = schedInput('date');
        const eKind = schedSelect([['travel', '出游'], ['goal', '目标'], ['task', '待办']]);
        const eCity = schedInput('text');
        eCity.placeholder = '目的地（出游可不填）';
        const eTime = schedInput('time');
        const eAdd = el('button', 'lf-btn primary', '添加日程');
        eAdd.type = 'button';
        eAdd.addEventListener('click', () => {
          if (!eTitle.value.trim() || !eDate.value) { notice = '请填写事项和日期'; noticeBad = true; render(lastSnap); return; }
          if (!schedDateOk(eDate.value)) { notice = '那天不是真实存在的日期'; noticeBad = true; render(lastSnap); return; }
          act('saveEvent', { title: eTitle.value, dateKey: eDate.value, kind: eKind.value, cityName: eCity.value, remindTime: eTime.value || '' })
            .then((res) => { if (res?.ok === true) { eTitle.value = ''; eCity.value = ''; eTime.value = ''; } });
        });
        const eventForm = el('div', null);
        eventForm.append(schedField('事项', eTitle), schedField('日期', eDate), schedField('类别', eKind), schedField('城市', eCity), schedField('提醒时间（可不填）', eTime), eAdd);

        /* ---- 表单：门槛 ---- */
        const gNum = schedInput('number', 0, 'lf-input lf-sch-num');
        gNum.min = '0';
        gNum.max = '1000000';
        gNum.step = '0.01';
        const gSet = el('button', 'lf-btn primary', '保存门槛');
        gSet.type = 'button';
        gNum.addEventListener('input', () => { gateDraft ??= lastSnap; });
        gSet.addEventListener('click', () => {
          const input = gNum.value.trim();
          gateDraft ??= lastSnap;
          if (!/^\d+(?:\.\d{1,2})?$/.test(input) || Number(input) > 1_000_000) {
            return rejectDraft('请填写 0 至 1000000 元，最多两位小数，输入 0 可解除门槛。');
          }
          act('setTravelGate', { minOwnCashForTravel: Number(input) }, gateDraft);
        });

        const render = (d, opts) => {
          const allowConflict = Boolean(opts?.allowScheduleConflict && isAuthoritativeScheduleConflict(d));
          if (!alive || !mountGuard.isActive() || !d || !d.today) return false;
          if (!allowConflict && isErrorPayload(d)) return false;
          if (typeof document === 'undefined') { alive = false; mountGuard.dispose(); return false; }
          if (opts?.passive && isSchedHidden()) return false;
          if (lastSnap && d !== lastSnap) {
            if (!hasCompleteCoreActivityKeys(d)) return false;
            if (!Array.isArray(d.routines) || !Array.isArray(d.calendar)) return false;
            if (!isFreshSnapshot(d, lastSnap)) return false;
          }
          if (d !== lastSnap) {
            if (typeof acceptSchedule.canAccept === 'function' && !acceptSchedule.canAccept(d)) return false;
            if (acceptSchedule(d, { allowScheduleConflict: allowConflict }) === false) return false;
          }
          if (allowConflict && typeof opts?.onAcceptConflict === 'function') opts.onAcceptConflict();
          const nextHeaderSig = ctx.embedded ? '' : headerSigOf(d);
          const nextBodySig = schedBodySigOf(d);
          if (lastSnap && !notice && nextHeaderSig === lastSchedHeaderSig && nextBodySig === lastSchedBodySig) {
            lastSnap = d;
            pulse();
            return true;
          }
          const headerChanged = !ctx.embedded && (!lastSchedHeaderSig || nextHeaderSig !== lastSchedHeaderSig);
          const bodyChanged = !lastSchedBodySig || Boolean(notice) || nextBodySig !== lastSchedBodySig;
          const focused = document.activeElement;
          const editing = focused && grid.contains?.(focused) && ['INPUT', 'SELECT'].includes(focused.tagName);
          const overridesOpen = eventList.querySelector('details')?.open;
          lastSnap = d;
          msg.hidden = true;
          if (headerChanged) {
            lastSchedHeaderSig = nextHeaderSig;
            headerSlot.innerHTML = '';
            renderStickyHeader(headerSlot, d, 'zh', undefined, { modal, onNavigate: navigateFromSchedule, fetchGuide: () => ctx.invoke('guide', [{ action: 'full' }]) });
          }
          pulse();
          if (!bodyChanged) {
            return true;
          }
          lastSchedBodySig = nextBodySig;
          const WEEK = (d.labels && d.labels.weekday) || ['周日', '周一', '周二', '周三', '周四', '周五', '周六'];

          if (!notice && d.publicSyncPending) notice = '公开信息待同步，下次刷新会自动重试，请勿重复提交。';
          noticeLine.hidden = !notice;
          noticeLine.textContent = notice.replace(/\d{4}-\d{2}-\d{2}/g, schedFullDate);
          noticeLine.className = noticeBad ? 'lf-note-line lf-chip bad' : 'lf-note-line';
          notice = '';
          noticeBad = false;

          /* 1 今日日常清单 */
          boxToday.innerHTML = '';
          boxToday.append(headingWithHelp('h3', '今日日常清单', 'schedule_today', modal));
          const zone = schedZone(d.timezone);
          boxToday.append(el('p', 'lf-muted', `${schedFullDate(d.today.dateKey)} ${WEEK[d.today.weekday] || ''} · ${zone}${d.today.override ? ` · 今天是${d.today.override.label}` : ''}`));
          const list = el('ul', 'lf-list');
          if (!d.today.routines.length && !d.today.events.length) list.append(el('li', null, '今天没有安排，轻松过。'));
          for (const r of d.today.routines) {
            const li = el('li', 'lf-sch-item');
            const def = (d.routines || []).find((x) => x.id === r.id) || {};
            if (def.category === 'custom') {
              const cb = schedInput('checkbox');
              cb.checked = r.status === 'done';
              cb.disabled = r.status === 'suspended';
              cb.setAttribute('aria-label', `把「${displayText(r.title)}」打勾`);
              cb.addEventListener('change', () => act('toggleRoutineCheck', { id: r.id, dateKey: d.today.dateKey }, d));
              li.append(cb);
            }
            if (def.category !== 'custom' || r.status === 'suspended') {
              li.append(el('span', r.status === 'done' ? 'lf-chip good' : r.status === 'suspended' ? 'lf-chip warn' : 'lf-chip',
                r.status === 'done' ? '已完成' : r.status === 'suspended' ? '已暂挂' : '待做'));
            }
            li.append(el('span', null, `${displayText(r.title)}（${r.categoryLabel} · ${r.slotLabel}${r.remindTime ? ` · ${r.remindTime} 提醒` : ''}）`));
            if (r.suspendLabel) li.append(el('span', 'lf-muted', r.suspendLabel));
            list.append(li);
          }
          for (const e of d.today.events) {
            const li = el('li', 'lf-sch-item');
            li.append(el('span', e.done ? 'lf-chip good' : 'lf-chip info', e.kindLabel));
            li.append(el('span', null, `${displayText(e.title)}${e.cityName ? ` · ${displayText(e.cityName)}` : ''}${e.remindTime ? ` · ${e.remindTime}` : ''}${e.done ? ' · 已完成' : ''}`));
            if (!e.done) {
              const doneBtn = el('button', 'lf-btn sm', '标完成');
              doneBtn.type = 'button';
              doneBtn.addEventListener('click', () => act('saveEvent', { id: e.id, kind: e.kind, dateKey: e.dateKey, title: e.title, cityName: e.cityName || '', remindTime: e.remindTime || '', note: e.note || '', done: true }, d));
              const postponeBtn = el('button', 'lf-btn sm', '顺延到明天');
              postponeBtn.type = 'button';
              postponeBtn.addEventListener('click', () => act('postponeEvent', { id: e.id }, d));
              li.append(doneBtn, postponeBtn);
            }
            list.append(li);
          }
          for (const t of d.travelToday || []) {
            const unavailable = !t.journeyAvailable || (t.traveling && t.cityName && (!t.currentCity || typeof t.cityMatch !== 'boolean'));
            const status = unavailable ? '行程暂不可核对'
              : !t.cityName ? '未指定城市，不限地点'
              : !t.traveling ? '桌宠还没出门，这条出游安排尚未开始'
              : t.cityMatch ? '桌宠正在旅途，与安排对上了' : `桌宠正在旅途，但不在${displayText(t.cityName)}`;
            list.append(el('li', 'lf-sch-item', '出游核对：' + status));
          }
          boxToday.append(list);

          /* 2 每周常态模板 */
          boxWeek.innerHTML = '';
          boxWeek.append(headingWithHelp('h3', '每周常态模板', 'schedule_routines', modal));
          routineList.innerHTML = '';
          if (!d.routines.length) routineList.append(el('p', 'lf-muted', '还没有排日常，在下方添加一条吧。'));
          for (const r of d.routines || []) {
            const li = el('li', 'lf-sch-item');
            li.append(el('span', r.enabled ? 'lf-chip good' : 'lf-chip', r.enabled ? '启用中' : '已停用'));
            li.append(el('span', null, `${displayText(r.title)} · ${r.sourceLabel || '原有安排'} · ${r.categoryLabel} · ${r.slotLabel} · ${r.weekdays}${r.remindTime ? ` · ${r.remindTime} 提醒` : ''}`));
            if (r.suspendLabel) li.append(el('span', 'lf-muted', `今天：${r.suspendLabel}`));
            const toggleBtn = el('button', 'lf-btn sm', r.enabled ? '停用' : '启用');
            toggleBtn.type = 'button';
            toggleBtn.addEventListener('click', () => act('saveRoutine', {
              id: r.id, title: r.title, category: r.category, slot: r.slot, weekdays: r.weekdayNumbers, enabled: !r.enabled,
              remindTime: r.remindTime || '', autoSuspendWhenAwayOrSick: r.autoSuspendWhenAwayOrSick, note: r.note || '',
            }, d));
            const delBtn = el('button', 'lf-btn sm danger', '删除');
            delBtn.type = 'button';
            delBtn.addEventListener('click', () => act('deleteRoutine', { id: r.id }, d));
            li.append(toggleBtn, delBtn);
            routineList.append(li);
          }
          const ovTitle = el('p', 'lf-note-line', '单日覆写：选一个日期，把那天设为「出游日」「彻底躺平日」，或恢复「照常」。');
          boxWeek.append(routineList, routineForm, ovTitle, overrideForm);

          /* 3 日历与重要日期 */
          boxCal.innerHTML = '';
          boxCal.append(headingWithHelp('h3', '日历与重要日期', 'schedule_calendar', modal));
          calGrid.innerHTML = '';
          const month = String(d.today.dateKey).slice(0, 7);
          const first = new Date(`${month}-01T00:00:00Z`);
          const daysInMonth = new Date(Date.UTC(first.getUTCFullYear(), first.getUTCMonth() + 1, 0)).getUTCDate();
          for (const w of WEEK) calGrid.append(el('div', 'wd', w));
          for (let i = 0; i < first.getUTCDay(); i += 1) calGrid.append(el('div'));
          const marks = new Map();
          const addMark = (dateKey, text, time) => {
            const arr = marks.get(dateKey) || [];
            arr.push({ text: displayText(text), time });
            marks.set(dateKey, arr);
          };
          for (const o of d.overrides || []) addMark(o.dateKey, o.label);
          for (const c of d.calendar || []) addMark(c.dateKey, `${c.done ? '✓ ' : ''}${c.title}`, c.remindTime);
          for (const it of d.importantDates || []) addMark(it.dateKey, it.title);
          for (let day = 1; day <= daysInMonth; day += 1) {
            const dateKey = `${month}-${String(day).padStart(2, '0')}`;
            const cell = el('div', `lf-sch-day${dateKey === d.today.dateKey ? ' today' : ''}`);
            cell.append(el('div', 'n', String(day)));
            const entries = marks.get(dateKey) || [];
            for (const m of entries.slice(0, 2)) {
              if (m.time) cell.append(el('div', 'm time', m.time));
              const mark = el('div', 'm', m.text);
              mark.title = m.time ? `${m.time} ${m.text}` : m.text;
              cell.append(mark);
            }
            if (entries.length > 2) cell.append(el('div', 'm', `+${entries.length - 2}`));
            calGrid.append(cell);
          }
          const monthLabel = `${first.getUTCFullYear()}年${first.getUTCMonth() + 1}月`;
          boxCal.append(el('p', 'lf-muted', `${monthLabel} · ${zone} · 已用 ${d.eventCount ?? d.calendar.length}/${d.eventLimit || 120}（含单日覆盖）`), calGrid, pledgeLine, eventList, eventForm);
          pledgeLine.hidden = !d.pledge;
          if (d.pledge) {
            pledgeLine.textContent = `进行中同行约定：与${(d.pledge.withPets || []).join('、') || '同伴'}一起去${d.pledge.cityName}，待 ${d.pledge.days} 天 · ${d.pledge.targetDateKey ? schedMonthDay(d.pledge.targetDateKey) : '日期待定'}`;
          }
          const listScroll = eventList.querySelector('.lf-sch-events')?.scrollTop || 0;
          eventList.innerHTML = '';
          const upcoming = (d.calendar || []).filter((c) => c.dateKey >= d.today.dateKey);
          const earlier = (d.calendar || []).filter((c) => c.dateKey < d.today.dateKey).reverse();
          const entries = showEarlier ? earlier : upcoming;
          const evUl = el('ul', 'lf-list lf-sch-events');
          const toggleEarlier = el('button', 'lf-btn sm', showEarlier ? '返回近期安排' : `查看往日（${earlier.length}）`);
          toggleEarlier.type = 'button';
          toggleEarlier.addEventListener('click', () => {
            evUl.scrollTop = 0;
            showEarlier = !showEarlier;
            visibleCount = 14;
            render(lastSnap);
          });
          eventList.append(el('p', 'lf-note-line', showEarlier ? '往日安排' : '今天及以后（含跨月安排）'));
          if (earlier.length || showEarlier) eventList.append(toggleEarlier);
          if (!entries.length) evUl.append(el('li', null, '暂无安排。'));
          for (const c of entries.slice(0, visibleCount)) {
            const li = el('li', 'lf-sch-item');
            li.append(el('span', c.done ? 'lf-chip good' : 'lf-chip', c.kindLabel));
            li.append(el('span', null, `${schedFullDate(c.dateKey)} ${c.remindTime || '未定时'} · ${displayText(c.title)} · ${c.sourceLabel || '原有安排'}${c.done ? ' · 已完成' : ''}`));
            if (!c.done) {
              const doneBtn = el('button', 'lf-btn sm', '标完成');
              doneBtn.type = 'button';
              doneBtn.addEventListener('click', () => act('saveEvent', { id: c.id, kind: c.kind, dateKey: c.dateKey, title: c.title, cityName: c.cityName || '', remindTime: c.remindTime || '', note: c.note || '', done: true }, d));
              li.append(doneBtn);
            }
            const delBtn = el('button', 'lf-btn sm danger', '删除');
            delBtn.type = 'button';
            delBtn.addEventListener('click', () => act('deleteEvent', { id: c.id }, d));
            li.append(delBtn);
            evUl.append(li);
          }
          eventList.append(evUl);
          evUl.scrollTop = listScroll;
          if (entries.length > visibleCount) {
            const more = el('button', 'lf-btn sm', `显示更多（余 ${entries.length - visibleCount} 条）`);
            more.type = 'button';
            more.addEventListener('click', () => {
              const firstNew = visibleCount;
              visibleCount += 14;
              render(lastSnap);
              const list = eventList.querySelector('.lf-sch-events');
              const row = list?.children?.[firstNew];
              if (row?.getBoundingClientRect) {
                list.scrollTop += row.getBoundingClientRect().top - list.getBoundingClientRect().top;
              }
            });
            eventList.append(more);
          }
          if (d.overrides?.length) {
            const overrides = el('details', null);
            overrides.open = Boolean(overridesOpen);
            overrides.append(el('summary', null, `单日覆盖（${d.overrides.length}）`));
            for (const o of d.overrides) {
              const row = el('div', 'lf-sch-item');
              const clear = el('button', 'lf-btn sm', '恢复照常');
              clear.type = 'button';
              clear.addEventListener('click', () => act('setDayOverride', { dateKey: o.dateKey, mode: 'clear' }, d));
              row.append(el('span', null, `${schedFullDate(o.dateKey)} · ${o.label}`), clear);
              overrides.append(row);
            }
            eventList.append(overrides);
          }
          const impUl = el('ul', 'lf-list');
          for (const it of (d.importantDates || []).filter((x) => x.dateKey >= d.today.dateKey).sort((a, b) => a.dateKey.localeCompare(b.dateKey))) {
            impUl.append(el('li', null, `${schedFullDate(it.dateKey)} ${it.title}`));
          }
          eventList.append(el('p', 'lf-note-line', '重要日期（自动汇总，提前一天提醒）：'), impUl);

          /* 4 出门资金门槛 */
          boxGate.innerHTML = '';
          boxGate.append(headingWithHelp('h3', '出门资金门槛', 'schedule_gate', modal));
          const hasGate = Number.isFinite(d.minOwnCashForTravel);
          const hasCash = Number.isFinite(d.ownCash);
          const available = hasCash ? `${d.ownCash} 元${Number.isFinite(d.shortfall) && d.shortfall > 0 ? `，还差 ${d.shortfall} 元` : ''}` : '暂不可用';
          gateText.textContent = !hasGate ? '当前门槛暂不可用。' : d.minOwnCashForTravel > 0
            ? `当前门槛：自有资金满 ${d.minOwnCashForTravel} 元才能出游（现在 ${available}）。`
            : '当前没有设出游资金门槛。';
          const sv = hasGate && hasCash && d.savings;
          savingText.textContent = !sv ? '' : (sv.dailyNet && sv.dailyNet > 0 && sv.dateKey)
            ? `最近 7 天自有资金日均净赚约 ${sv.dailyNet} 元，预计 ${schedMonthDay(sv.dateKey)} 能攒到门槛。`
            : '最近 7 天自有资金没有净结余，暂不估算攒到门槛的日期。';
          if (!gateDraft) gNum.value = hasGate ? String(d.minOwnCashForTravel) : '';
          const gateForm = el('div', 'lf-form-row');
          gateForm.append(gNum, el('span', 'lf-muted', '元'), gSet);
          boxGate.append(gateText, savingText, gateForm, el('p', 'lf-note-line', '只有用户能修改门槛，桌宠自己改不了；零花钱不计入，只看自有资金。'));
          if (editing && focused.isConnected) focused.focus({ preventScroll: true });

          /* 5 睡前复盘 */
          boxReview.innerHTML = '';
          boxReview.append(headingWithHelp('h3', '睡前复盘', 'schedule_review', modal));
          if (d.review && d.review.due) {
            reviewText.textContent = (d.review.lines || []).join(' ');
            reviewRow.innerHTML = '';
            const pendingIds = (d.today.events || []).filter((e) => !e.done).map((e) => e.id);
            if (pendingIds.length) {
              const postponeAll = el('button', 'lf-btn primary', '一键顺延到明天');
              postponeAll.type = 'button';
              postponeAll.addEventListener('click', () => {
                const step = (i) => {
                  if (i >= pendingIds.length || !alive) return;
                  act('postponeEvent', { id: pendingIds[i] }, d).then((res) => { if (res?.ok) step(i + 1); });
                };
                step(0);
              });
              reviewRow.append(postponeAll);
            }
            boxReview.append(reviewText, reviewRow);
          } else {
            boxReview.append(el('p', 'lf-muted', '当地 21:00 以后、桌宠醒着时，这里会出现今天的复盘；未完成不扣心情、不扣任何数值。'));
          }
          return true;
        };

        let pulse = () => {};
        pulse.dispose = () => {};
        pulse.reset = () => {};
        if (!ctx.embedded) {
          pulse = bindLiveTicker(ctx, headerSlot, () => lastSnap, (fresh) => {
            if (isSchedHidden()) return false;
            if (isFullPanelSnap(fresh) && fresh.today) {
              return render(fresh, { passive: true });
            }
            return refresh(true);
          }, {
            idleSync: false,
            canAccept: (fresh) => (!fresh.uiV2?.scheduleToday && !fresh.scheduleEpoch
              ? (fresh.activityOnly === true || fresh.workOnly === true || fresh.courseOnly === true || !lastSnap?.uiV2?.scheduleToday)
              : (typeof acceptSchedule.canAccept === 'function' ? acceptSchedule.canAccept(fresh) : true)),
          });
        }
        let timer = null;
        const clearSchedTimer = () => {
          if (timer?.dispose) timer.dispose();
          else if (timer != null) ctx.clearTimeout?.(timer);
          timer = null;
        };
        const loop = () => {
          if (!alive || !mountGuard.isActive() || isSchedHidden() || typeof ctx.timeout !== 'function') return;
          clearSchedTimer();
          timer = ctx.timeout(() => {
            timer = null;
            if (alive && mountGuard.isActive() && !isSchedHidden()) return refresh(true).finally(loop);
          }, 30_000);
        };
        const onSchedVis = () => {
          if (!alive || !mountGuard.isActive() || ctx.embedded) return;
          if (isSchedHidden()) {
            clearSchedTimer();
            ++request;
          } else {
            clearSchedTimer();
            void refresh(true).finally(loop);
          }
        };
        if (!ctx.embedded && typeof document !== 'undefined' && typeof document.addEventListener === 'function') {
          document.addEventListener('visibilitychange', onSchedVis);
        }
        mountGuard.onCleanup(() => {
          alive = false;
          ++request;
          clearSchedTimer();
          if (!ctx.embedded && typeof document !== 'undefined' && typeof document.removeEventListener === 'function') {
            document.removeEventListener('visibilitychange', onSchedVis);
          }
          pulse.dispose?.();
          modal.destroy();
        });
        ctx.onReady?.(refresh, mountGuard.dispose, invalidate);
        await refresh();
        if (!ctx.embedded) loop();
        return mountGuard.dispose;
      },
    },

    /* ==================================================================
     * 升级兼容别名（旧版 panelId 路由无缝落入主导航对应子区）
     * ================================================================== */
    wants: {
      async mount(ctx) {
        return panels.now.mount(ctx);
      },
    },
    relation: {
      async mount(ctx) {
        return panels.growth.mount({ ...ctx, initialSubTab: 'social' });
      },
    },
    market: {
      async mount(ctx) {
        return panels.career.mount({ ...ctx, initialSubTab: 'farm' });
      },
    },
    diary: {
      async mount(ctx) {
        return panels.growth.mount({ ...ctx, initialSubTab: 'journal' });
      },
    },
    library: {
      async mount(ctx) {
        return panels.extensions.mount({ ...ctx, initialSubTab: 'library' });
      },
    },
};

export {
  bindLiveTicker,
  activeSigOf,
  STYLE_AXIS_LABEL_MAP,
  STYLE_TAG_META,
  HOBBY_LABEL_MAP,
  COMP_TRACK_LABEL_MAP,
  RHYTHM_MODE_LABEL_MAP,
  STALL_CATEGORY_LABEL_MAP,
  TRAVEL_BADGE_LABEL_MAP,
  SHOP_STATUS_LABEL_MAP,
  PROMPT_SOURCE_LABEL_MAP,
  PROMPT_NEG_ACTION_LABEL_MAP,
  PROMPT_MOD_MODE_LABEL_MAP,
  DLC3_SCHOOL_TIER_LABEL_MAP,
  DLC3_CERT_STATUS_LABEL_MAP,
  DLC3_CERT_LEVEL_LABEL_MAP,
  DLC3_SHIFT_TIER_LABEL_MAP,
  DLC3_SHIFT_MODE_LABEL_MAP,
  DLC3_LEASE_MODE_LABEL_MAP,
  DLC3_WORKDAY_LEDGER_LABEL_MAP,
  DLC3_QUALITY_LABEL_MAP,
  DLC3_TOOL_AXIS_LABEL_MAP,
  DLC3_TOOL_TIER_LABEL_MAP,
  DLC3_SHIFT_END_LABEL_MAP,
  DLC3_MAJOR_LABEL_MAP,
  MOD_SLOT_HELP_KEY,
  HELP_TOPICS,
  formatStyleTagLabel,
  formatStyleTagOption,
  formatHobbyLabel,
  formatCompTrackLabel,
  formatStallCategoryLabel,
  formatPromptSourceLabel,
  formatPromptNegActionLabel,
};
export default { panels };
