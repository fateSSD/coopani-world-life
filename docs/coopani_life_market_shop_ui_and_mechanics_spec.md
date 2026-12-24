# 《模拟鱼生（coopani-world-life）》鱼市街与鱼的小店 UI 重构（B+A）＋高价物品价值展示＋简餐防顶盛宴 Buff＋换店功能 — Antigravity 执行规格书

- **适用仓库**：`coopani-world-life`（基于 `v3.9.5` 现行工作树）＋配套总服 `Hub`（仅「换店/改名」需总服协同 `PATCH /v1/shops/:shopId`）
- **目标版本建议**：`v3.10.0`（或随 `v3.9.x` 迭代顺延，面板入口同步升级并保留旧冻结面板）
- **日期**：2026-12-24
- **状态**：已定稿，交由 Antigravity 落地实现与测试验收

---

## 0. 不可谈判红线与工程护栏

1. **零新增顶级主导航**：所有 UI 改造严格收口在现有 `career`（生计）下的 `stalls`（鱼市街摆摊）与 `shop`（鱼的小店）两个二级胶囊内，严禁新增顶级主导航。
2. **只读边界绝不越线**：街坊在售摊位、全服驻唱招募榜、城邦街坊小店**严禁**新增遥控购买/代接单按钮；面板写操作仅保留既有允许项（档位升级/续期、帮她摆上摊/下架、自家小店开店/改名/换业态/上下架/行内改价/演出排期）。
3. **无硬编码旧城名**：新增文案、占位符与测试用例严禁写死「芦花塘」，城名一律随 `town.name` 动态读取；「芦苇色」仅作 UI 配色主题名。
4. **亮/暗双色与响应式**：全部新增配色均通过 CSS 变量在 `:root` 与暗色块（`@media (prefers-color-scheme: dark)` + `[data-theme="dark"]` / `.dark`）成对定义。
5. **预算与双处同步**：`describe.json` 与运行时 `tools()` 保持 1:1 同步；`ENV_PROMPT.md` 新增静态引导严格控制在 **≤ 35 字符** 内（不突破现行 token/char 门禁）；老存档新增字段全部可选并由 `norm*` 幂等兜底。

---

## 1. 模块一：鱼市街摆摊 & 鱼的小店 UI 重构（B + A 混搭方案）

### 1.1 通用视觉底座（字体、字号、业态色板、品质阶梯）

#### A. 字体栈与字号阶梯（彻底消灭 11.5px 灰字墙）
在面板样式表增量层更新以下规则（不破坏既有断言类名）：

```css
.lf {
  font-family: "PingFang SC", "HarmonyOS Sans SC", "MiSans", "Microsoft YaHei UI", "Segoe UI", system-ui, -apple-system, sans-serif;
  -webkit-font-smoothing: antialiased;
}
:root {
  --fs-title: 15.5px;
  --fs-sub: 14px;
  --fs-body: 13.5px;   /* 原 12.5px -> 13.5px */
  --fs-aux: 12.5px;    /* 原 11.5px -> 12.5px，消除蚂蚁灰字 */
  --fs-badge: 11.5px;  /* 仅用于紧凑品质/业态胶囊 */
  --fs-num: 16.5px;
}
.lf .lf-muted, .lf .lf-note-line {
  font-size: var(--fs-aux);
  line-height: 1.65;
}
```

- **机器 ID 降噪**：商品行与店铺行不再把 `（id:shi_xxx）` 拼在主文案里；改为行末一个轻量只读按钮/徽章 `📋 编号`（悬停 `title` 显示完整 `id`，点击复制到剪贴板并轻提示 `已复制 shi_xxx`），`shop_id` 同样收进店铺名片右上角小号复制徽章（保留测试所需的 `data-shop-id` / `data-item-id` 属性或文本可检索位）。

#### B. 鱼的小店 6 大业态专属色板与图标（亮/暗双套 CSS Token）

| 业态 ID (`shopType`) | 图标 | 显示名 | 亮色强调色 `--shop-*-accent` | 亮色浅底 `--shop-*-bg` | 暗色强调色 | 暗色浅底 |
| :--- | :---: | :--- | :--- | :--- | :--- | :--- |
| `agro_shop` | 🌾 | 农副铺 | `#2F7A4D`（青禾绿） | `#EDF7F0` | `#6EE7A8` | `#172E20` |
| `drink_shop` | 🧋 | 饮品铺 | `#0E7C7B`（薄荷青） | `#E8F6F6` | `#5EEAD4` | `#142E2E` |
| `restaurant` | 🍲 | 餐厅 | `#C25E1A`（暖陶橙） | `#FDF2E9` | `#FDBA74` | `#332114` |
| `craft_studio` | 🏺 | 手工艺坊 | `#6D3FA8`（薰衣紫） | `#F4EEFC` | `#D8B4FE` | `#291C3B` |
| `jazz_livehouse` | 🎷 | 爵士 Live House | `#3749A6`（靛蓝金） | `#EEF1FC` | `#A5B4FC` | `#1C2242` |
| `cozy_bar` | 🍷 | 街角小酒馆 | `#9E364B`（琥珀酒红） | `#FCF0F2` | `#FDA4AF` | `#381920` |

#### C. 四档品质统一视觉阶梯（小店与摆摊共用 `.lf-q-pill` + 货品卡微边框）

| 品质 (`quality`) | 标签文案 | 胶囊与货品行视觉区分 |
| :--- | :--- | :--- |
| `common` / `normal` | 普通 | 浅灰描边胶囊，默认卡片底色 |
| `good` | 良品 | 清草绿胶囊（`--state-ok-bg/border/text`） |
| `fine` | 精品 | 晴空蓝胶囊（`--state-fine-bg/border/text`）＋ 货品行左侧 `2.5px` 细蓝提示线 |
| `exquisite` / `masterwork` | 臻品 | 琥珀金胶囊（`--exquisite-bg/border/text`）＋ 货品行左侧 `3px` 琥珀金边 ＋ 极浅暖金底纹 |

---

### 1.2 鱼市街摆摊（`career → stalls`）B+A 结构设计

1. **顶部视角分段开关（方案 B）**（记住当前激活态 `stallViewMode = 'mine' | 'street'`，默认 `'mine'`）：
   - `🧺 我的摊位与库存`（角标显示 `在售数/最大格数`）
   - `🛒 逛街坊摊位`（角标显示街坊在售总数）
   - 右侧附「全部展开 / 全部收起」一键切换按钮。

2. **视角一：`🧺 我的摊位与库存`（方案 A 手风琴模块化，均接入 `foldOpen` 持久化）**：
   - **模块 1：`📖 摆摊规则、税率与招贴摘要`**（**默认收起**）：收纳原顶部的税率/托底说明、招贴摘要、七大赛道门槛表与对话示范，避免每次进页先看一大段黄底字。
   - **模块 2：`🏷️ 摊位档位与快捷上架`**（**默认展开**）：保留三档摊位切换（二次确认防误点）＋ `data-stall-picker` 下拉选品与上架表单。
   - **模块 3：`📦 可售库存速选`**（**默认展开**）：把原来的「储物篮原料」「成品菜格」「作品仓成品」「随身特产」合并进一个手风琴模块，顶部提供**分类筛选胶囊**：
     - `全部` / `🌱 储物篮原料` / `🍲 成品菜` / `🏺 作品仓成品` / `🎁 随身特产`
     - 附加一个开关：`仅看可摆摊`（过滤掉 `lockedInCabinet` 与 `nonResellable` 物品）＋ **品质筛选**（`全部 / 精品及以上 / 臻品`）。
     - 点选任意可售卡片直接填入上方上架栏（保留原 `fillStallInputs` 与 `hoverTip` 行为）。
   - **模块 4：`🛍️ 我的在售摊位`**（**默认展开**）：内置 7 赛道筛选，使用新的**两行紧凑摊位卡**（见下方第 4 点）。
   - **模块 5：`🧾 最近成交回执`**（**默认收起**，有未读 `[新]` 成交时在标题行标红点/数量）。

3. **视角二：`🛒 逛街坊摊位`（只读）**：
   - 顶部固定清爽筛选栏：
     - 第一排：`7 赛道彩色胶囊`（`全部` + 7 赛道）
     - 第二排：快捷筛选开关 `仅看本城免邮` / `仅看特产` / `品质：全部 | 良品+ | 精品+ | 臻品`
   - 街坊摊位列表（只读，不含购买按钮）。

4. **摊位单行 `renderStallRow` 重构为「两行信息分层卡」**：
   - **第一行（主视觉）**：`[赛道色标]` `[品质色标]` **商品名**（可带 `[特产]`、`「创作标题」`） ｜ 右侧加粗对齐：**`单价` ×库存**（跨城单副行简写为 `含运约 XX 鲸`，明细放悬停 tooltip）。
   - **第二行（次级信息）**：`卖家 · 城市/免邮或快递` ＋ **价值/效果短句**（含模块二的日均/长效/珍藏角标签）＋（我的摊位）`本钱 / 距72h托底余Xh` ＋ 右侧 `下架` 按钮。

---

### 1.3 鱼的小店（`career → shop`）B+A 结构设计

1. **顶部视角分段开关（方案 B）**（记住状态 `shopViewMode = 'mine' | 'street' | 'gigs'`，默认：已开店或可开店时 `'mine'`，未启用 DLC 时默认 `'street'`）：
   - `🏪 经营自家小店`（带营业/歇业状态圆点与货架占用 `N/M`）
   - `🗺️ 逛街坊小店`（带营业中家数角标）
   - `🎵 驻唱招募榜`（仅当 `publicRecruits.length > 0` 时显示角标按钮，也可折叠收在逛店页内）
   - 右侧附「刷新小店与演出目录」按钮（保留 v3.9.5 加载态、失败红条与上次成功拉取时间）。

2. **视角一：`🏪 经营自家小店`（方案 A 手风琴模块）**：
   - **模块 1：`📖 鱼的小店玩法与货源说明`**（**默认收起**）。
   - **模块 2：`🪪 店铺招牌与经营操作`**（**默认展开**，带本业态 4px 彩色左边框与业态图标）：
     - 标题栏显示：业态图标 + 店名 + `[L1/L2/L3 · 业态名]` + 星级 + 营业状态 + 所在城市（含 v3.9.5 `myShopTownNotice` 提示）。
     - 操作按钮组：`暂停歇业 / 恢复营业`、`行商补位结算`、**`✏️ 改店名（免费）`**、**`🔄 换业态（收费）`**（见模块四）。
   - **模块 3：`🧺 自家在售货架`**（**默认展开**）：顶部支持按 `品质 / 品类` 筛选；每件商品卡片套用 `.lf-q-pill` 品质色标与清晰行内改价/下架退库区。
   - **模块 4：`➕ 上架商品`**（**默认展开**，保留 `data-shop-source-picker` 真实货源选择器与成本/加成预览盒）。
   - **模块 5：`🎤 演出排期与驻唱招募`**（仅 `jazz_livehouse` / `cozy_bar` 显示，**默认展开**，可折叠）。

3. **视角二：`🗺️ 逛街坊小店`（只读，核心护眼重构）**：
   - **顶部双层筛选栏**：
     - **业态彩色图例筛选条**（既是 6 业态图例，也是点击即筛的筛选器）：`全部` / `🌾 农副铺` / `🧋 饮品铺` / `🍲 餐厅` / `🏺 手工艺坊` / `🎷 Live House` / `🍷 小酒馆`（每个按钮显示当前匹配家数）。
     - **次级筛选条**：保留 v3.9.5 的 `城市筛选`（`全部城市 / 本城 / 各城市分面`）＋ 新增 **`品质筛选`**（`全部 / 含精品及以上 / 含臻品`）＋ **`商品种类筛选`**（`全部 / 鲜产 / 饮品 / 正餐 / 手作 / 演出票`）。
   - **2 列响应式街坊店铺名片卡（`.v310-shop-grid`）**：
     - 宽屏（`>= 680px`）2 列网格，窄屏单列。
     - **卡片顶部（店招区）**：左侧 `4px` 业态专属色条 + 浅色业态头底 + 业态图标 + **店名**（14.5px 加粗）+ 星级 + 熟客章 + 城市标签 + 店主名 + 右上角 `📋 店号` 复制小标。
     - **卡片中部（结构化货品列表）**：彻底替换原来的 `11.5px` 灰字 `<div class="lf-muted">• ...</div>`，改为结构化货品行：
       - 第一行：`[品质色标]` **商品名**（自创配方带 `自创` 微标） ｜ 右侧加粗 **`XX 鲸`** `×库存` + `📋` 复制货号小标；
       - 第二行（12.5px 深灰 `--text-secondary`，高对比度易读）：精简后的**买家加成与价值标签**（如 `长效90h · ★可入珍藏角(心情+1) · 郁闷抗性+20%`）。
     - **渐进折叠**：单家店在售超过 **3 件**商品时，默认展示前 3 件（优先置顶臻品/精品），下方显示轻量按钮 **`展开其余 N 件商品 ▾`**（展开状态按 `shopId` 记在本地内存集合中，跨渲染不回弹）。

---

## 2. 模块二：高价物品价值翻译与珍藏角感知增强

### 2.1 纯函数「价值翻译标签」规则

新增公共辅助函数 `formatItemValuePitch(opts)`（建议放在 `src/item-effects.ts` 或 `src/town-life.ts`，供 `src/world.ts` 的 `life_buy` 文本输出与 `src/fish-shop.ts` 的 `describeShopItemEffect` 共用）：

```ts
export interface ItemValuePitchInput {
  price: number;                 // 单价（鲸或元）
  currencyUnit: '鲸' | '元';
  durationHours?: number;        // 临时 Buff 持续小时数（如 90）
  slotLabel?: string;            // 槽位中文名（如 '视听阅读'）
  quality: OutputQualityId;
  isNeighborCraft?: boolean;     // 街坊摊位或小店购入的工坊手作
  canDisplayInCabinet?: boolean; // 是否可入荣誉展柜/珍藏角
}
```

**输出规则**：
1. **长效折算（`durationHours >= 24` 且 `price > 0`）**：
   - 计算天数 `days = Math.round((durationHours / 24) * 10) / 10`（如 `90h -> 3.8天`）；
   - 计算日均价 `perDay = Math.max(1, Math.round(price / (durationHours / 24)))`；
   - 生成片段：`长效${durationHours}h(约${days}天·折合~${perDay}${currencyUnit}/天)`；
   - 若为非 `main_meal` / `aroma_drink` 的独立槽位（如 `视听阅读` / `佩戴随身`），附简注 `可叠正餐茶饮`。
2. **客厅珍藏角永久收益（`isNeighborCraft && (quality === 'fine' || quality === 'exquisite')`）**：
   - 生成高亮片段：`★可入客厅珍藏角(永久总心情+1·不消耗物品)`。
3. **逛街空位提醒（仅 `life_buy` 空参浏览结果末尾追加 1 句）**：
   - 计算当前客厅「街坊珍藏角」已摆件数 `used`（上限 3 格）；若 `used < 3` 且当前街坊摊位/小店存在精品或臻品手作，在结果末尾追加：`[珍藏提示] 客厅街坊珍藏角还空 ${3 - used} 格，购入街坊精品/臻品手作摆入后可永久提升总心情基线（每件+1，封顶+3），且随时可取下自用。`

### 2.2 高价耐用品交互强化（零通胀，不破坏经济）

- **先陈列、后自用闭环**：保持既有规则，确认街坊购入的精品/臻品手作放进「街坊珍藏角」吃永久心情基线期间不消耗耐久；需要冲击长效 Buff 时可随时从珍藏角取下再 `life_item_use` 自用（文案在 `life_buy` 与面板悬停卡里讲明白）。
- **（可选预留）高价手作耐久字段**：在 `WorkOutputItem` 上预留可选字段 `usesLeft?: number`（仅对基础估值 `>= 150` 且 `slot === 'media_read' | 'wear_carry'` 的耐用品类手作生效，默认 `2` 次；若本期先不上耐久次数改动，保留字段定义即可，优先落地价值翻译与珍藏角高亮）。

### 2.3 `ENV_PROMPT.md` 静态引导补句（严格控字数）

在 `ENV_PROMPT.md` 第 29 行（鲸联券说明末尾）追加一句（**共 33 字符**）：
> 高价精品/臻品手作多为数日长效增益且可入珍藏角永久提心情，宽裕时很值。

> **本地核对要求**：落地前实测 `ENV_PROMPT.md` 总字符数与 `OFF_18 / ON_23 / ON_26` 预算门禁，确保不超标。

---

## 3. 模块三：正餐 Buff「高不压低，低不顶高」防降级覆盖保护

### 3.1 核心判定逻辑（`src/recipes.ts` → `applyMainMealEffectOnEat`）

**问题根因**：当前 `applyMainMealEffectOnEat` 无条件执行 `state.activeMealBuff = activeMeal`，导致吃 1 档简餐（如 `热牛奶配水煮蛋`，`tier: 'simple'`, 12h）直接覆盖 3 档盛宴（`tier: 'feast'`, 48–96h）。

**判定常量与纯函数**：
```ts
const MEAL_TIER_RANK: Record<'simple' | 'chef' | 'feast', number> = {
  simple: 1,
  chef: 2,
  feast: 3,
};
const PRESERVE_HIGHER_MEAL_MIN_REMAINING_MS = 4 * 3_600_000; // 4 小时

export function shouldPreserveExistingMealBuff(
  existing: ActiveMealBuff | null | undefined,
  incomingTier: 'simple' | 'chef' | 'feast',
  nowMs: number,
  explicitAllocation: boolean,
): boolean {
  if (!existing) return false;
  if (explicitAllocation) return false; // 主动传 mealAllocation 显式重配，尊重意图
  const remainingMs = existing.expiresAtMs - nowMs;
  if (remainingMs <= PRESERVE_HIGHER_MEAL_MIN_REMAINING_MS) return false; // 剩余 ≤4h 临期允许刷新
  const existingRank = existing.tier; // MealTier: 1 | 2 | 3
  const incomingRank = MEAL_TIER_RANK[incomingTier];
  return existingRank > incomingRank; // 仅当「现存档位严格高于新餐档位」时保护
}
```

### 3.2 执行流程与回执口径

在 `applyMainMealEffectOnEat` 中：
1. 若 `shouldPreserveExistingMealBuff(state.activeMealBuff, opts.tier, nowMs, opts.mealAllocation !== undefined)` 为 `true`：
   - **跳过** `state.activeMealBuff = activeMeal` 与 `projectActiveMealBuff` 覆盖，原高档 `activeMealBuff` 及其投影槽原封不动；
   - **照常结算**本次用餐的**饱腹、精力、暖胃心情（`moodFacets`）、好心情状态**；
   - 返回对象增加字段：`mealBuffPreserved: true`、`preservedMealName: state.activeMealBuff.recipeName`；
   - `mainMealBuffSummary` 返回可读说明：
     `保留原高档正餐余韵「${existing.recipeName}」（剩余约 ${remHours}h，未被本次清淡简餐顶掉）`。
2. 若为 `false`（同档、更高档、原 Buff 已过期/剩余 ≤4h、或用户显式传 `mealAllocation`）：
   - 按原逻辑正常创建并覆盖 `state.activeMealBuff` 与投影槽。
3. **全路径覆盖**：由于居家下厨吃成品菜、现做现吃、以及鱼的小店买 `main_meal` 全部统一走 `applyMainMealEffectOnEat`，此保护天然覆盖所有用餐入口。

---

## 4. 模块四：鱼的小店「免费改名 + 收费换业态」

### 4.1 业务规则与定价矩阵

| 功能 | 入口 (`op` / 面板 RPC) | 费用 | 冷却 | 资产保留规则 |
| :--- | :--- | :--- | :--- | :--- |
| **免费改店名** | `op: "rename"` / `renameShop` | **0 鲸 / 0 元** | 无硬冷却（防空/同名无变化直返） | 货架、星级、规模、熟客章、演出排期全部保留 |
| **收费换业态** | `op: "change_type"` / `changeShopType` | 按目标业态扣 **鲸联券**：<br>• 转 `L1`（农副铺）：**20 鲸**<br>• 转 `L2`（饮品铺）：**30 鲸**<br>• 转 `L3`（餐厅 / 手工艺坊 / Live House / 小酒馆）：**40 鲸** | **7 天**（`168h`）冷却，防频繁切业态刷机制 | **保留**星级（`starRating`）、货架规模（6/12/20 格）、老熟客集章记录 |

> **定价函数（`src/fish-shop.ts`）**：
> ```ts
> export function calcShopTypeChangeFeeWhale(targetType: FishShopTypeId): number {
>   const def = FISH_SHOP_TYPES[targetType];
>   if (!def) return 40;
>   if (def.tierLabel === 'L1') return 20;
>   if (def.tierLabel === 'L2') return 30;
>   return 40;
> }
> ```

### 4.2 防作弊与防丢货硬校验（换业态核心）

1. **同业态拦截**：`targetType === currentShop.shopType` 直接拒绝，不扣鲸联券、不写冷却。
2. **冷却拦截**：若 `state.dlcEstate.shop.lastTypeChangedAtMs` 存在且 `nowMs - lastTypeChangedAtMs < 7 * 86_400_000`，拒绝并返回剩余冷却天数/小时数，不扣鲸联券。
3. **演出排期硬拦截（防吞票务与分账）**：若当前店为 `jazz_livehouse` 或 `cozy_bar`，且存在 `status === 'recruiting'` 或仍有未结束售票的演出排期，**严禁转行**，提示「店里还有进行中的驻唱招募或演出排期，请先撤回招募或待演出结束后再换业态」，零扣款。
4. **不兼容在售货品自动安全退库**：
   - 计算新业态 `FISH_SHOP_TYPES[targetType].supportedItemKinds`；
   - 找出当前在售货架中 `itemKind` 不在新业态支持列表里的商品（`incompatibleItems`）；
   - **执行顺序（原子防丢货）**：
     1. 先校验鲸联券余额 `>= feeWhale`（不足直接拒绝）；
     2. 调用总服 `PATCH /v1/shops/:shopId` 提交 `{ shopType: targetType, feeWhale, autoRemoveIncompatible: true }`（总服在单事务内扣鲸联券、改 `shop_type`、删除并返回被下架的 `removedItems` 明细）；
     3. 客户端收到总服 `ok: true` 后，对 `removedItems` 逐项走**现有 `removeShopItem` 同一套退库逻辑**（农副退储物篮、手作/饮品现货退作品仓、成品菜白名单 `fromCookedDish === true` 退成品菜格），确保零丢货、零跨批篡改；
     4. 写入本地 `state.dlcEstate.shop.shopType = targetType`、`lastTypeChangedAtMs = nowMs`，记一笔鲸联券支出流水（`source: 'shop_remodel'`），并失效刷新 `myShopCache` 与 `townShopsCache`。
5. **在途限制**：改名允许随时进行；换业态（实体店铺装修改造）在途态（`phase === 'traveling'`）建议允许或与开店同口径（**待本地核对 `open` 是否禁在途，保持两者一致**）。

### 4.3 数据结构、接口与工具契约

1. **状态 Schema（`src/dlc-estate.ts` → `DlcShopState` 新增可选字段）**：
   ```ts
   lastTypeChangedAtMs?: number; // 最近一次换业态时间戳（ms），用于 7 天冷却
   ```
2. **Hub 客户端接口（`src/hub-client.ts` 新增）**：
   ```ts
   export async function hubUpdateFishShop(
     hubUrl: string,
     token: string,
     shopId: string,
     payload: {
       name?: string;
       shopType?: FishShopTypeId;
       autoRemoveIncompatible?: boolean;
     },
     timeoutMs = 5000,
   ): Promise<{
     ok: boolean;
     shop?: HubFishShop;
     feeChargedWhale?: number;
     whaleBalance?: number;
     removedItems?: Array<{ id: string; itemName: string; itemKind: string; quality: string; stock: number; meta?: Record<string, unknown> }>;
     reason?: string;
     errorCode?: string;
   }>
   ```
   - 路由：`PATCH /v1/shops/:shopId`（兼容旧版未升级总服：若返回 `404/405`，明确提示「当前总服版本暂不支持改名/换业态，请升级总服后再试，未扣鲸联券」）。
3. **工具契约同步（`describe.json` + `src/world.ts` `execShopOp`）**：
   - `life_stall(action="shop", shop={ op: "rename", name: "新店名" })`
   - `life_stall(action="shop", shop={ op: "change_type", shop_type: "restaurant" })`
   - 同步透传 `shop_type` / `shopType` / `name` 到 `execShopOp`，不新增独立工具（总工具数保持 26 个不变）。
4. **面板交互（`web/panel-3.x.js`）**：
   - 改店名：点击 `✏️ 改店名（免费）` 展开行内输入框（预填当前店名，限 20 字）+ `保存店名` / `取消`。
   - 换业态：点击 `🔄 换业态` 展开业态选择面板（6 业态带色标与费用标签：`20 / 30 / 40 鲸`），选中后展示**二次确认提示**：明确列出费用、保留资产（星级/规模/熟客章）、将被自动退回仓库的不兼容货品清单（或演出阻塞提示），二次点击 `确认支付 XX 鲸并改造` 才触发 `changeShopType` RPC。

---

## 5. 验收清单（单元测试矩阵）

| 编号 | 模块 | 测试点与预期结果 |
| :--- | :--- | :--- |
| **UI-01** | B+A 面板 | 摆摊页与小店页顶部均有「经营 / 逛街」双视角切换，切视角后触发重渲染仍保持当前视角与折叠态。 |
| **UI-02** | B+A 面板 | 摆摊页 5 个模块、小店页 4–5 个模块全部为可折叠 `<details>`，说明/规则/成交回执默认收起；支持一键「全部展开/收起」。 |
| **UI-03** | B+A 面板 | 摆摊页可售库存支持 5 分类筛选 + `仅看可摆摊` + 品质筛选；街坊摊位支持 7 赛道 + 免邮/特产 + 品质组合筛选。 |
| **UI-04** | B+A 面板 | 小店页 6 大业态均带独立色标 token 与图标，顶部彩色业态筛选条可点击筛选，并与 v3.9.5 城市筛选、品质筛选、品类筛选叠加生效。 |
| **UI-05** | B+A 面板 | 街坊小店采用名片卡网格，单店 >3 件商品默认折叠为「展开其余 N 件」；商品行使用 `.lf-q-pill` 品质胶囊，`id:shi_xxx` 不再直接混排在灰字正文流；无任何遥控购买/代接单按钮。 |
| **UI-06** | 字体护眼 | 正文 `--fs-body >= 13.5px`，次级 `--fs-aux >= 12.5px`，亮/暗双色均定义 6 业态 CSS 变量。 |
| **VAL-01** | 价值展示 | `life_buy` 浏览 90h 高价工坊品（如 `精装双城风物摄影画册`）时，输出包含长效天数与日均成本折算。 |
| **VAL-02** | 价值展示 | 街坊精品/臻品手作在 `life_buy` 与小店商品描述中显式标出 `★可入客厅珍藏角(永久总心情+1·不消耗物品)`。 |
| **VAL-03** | 价值展示 | 客厅珍藏角未满（<3 格）且街坊有精品/臻品手作时，逛街末尾附空位提示；满 3 格时不重复刷屏。 |
| **MB-01** | 防顶 Buff | 生效 3 档盛宴 Buff（剩余 >4h）时，吃 1 档「热牛奶配水煮蛋」不覆盖 `activeMealBuff`，饱腹/精力/心情仍正常结算，回执提示保留原盛宴余韵。 |
| **MB-02** | 防顶 Buff | 生效 2 档功夫菜 Buff（剩余 >4h）时，吃 1 档简餐同样保留原 Buff；吃 2 档或 3 档则正常覆盖刷新。 |
| **MB-03** | 防顶 Buff | 原 3 档盛宴剩余 `<= 4h` 时，吃 1 档简餐允许正常覆盖刷新。 |
| **MB-04** | 防顶 Buff | 原 3 档盛宴剩余 >4h 但显式传入 `mealAllocation` 时，尊重主动重配意图，允许覆盖。 |
| **MB-05** | 防顶 Buff | 在街坊小店购买并食用 1 档 `main_meal` 时同样触发防降级覆盖保护。 |
| **SH-01** | 换店功能 | 改店名扣费 `0`，走 `sanitizeShopName` 清洗（≤20 字），货架/星级/熟客章零变动。 |
| **SH-02** | 换店功能 | 换业态按 `L1:20 / L2:30 / L3:40 鲸` 扣款，保留星级、规模档位与熟客集章，写入 `lastTypeChangedAtMs` 与鲸联券流水。 |
| **SH-03** | 换店功能 | 换业态时 7 天冷却内拒绝且零扣款；余额不足拒绝且零扣款；选同业态拒绝且零扣款。 |
| **SH-04** | 换店功能 | Live House / 小酒馆存在 `recruiting` 招募或未结售票演出时，硬拦截换业态且零扣款。 |
| **SH-05** | 换店功能 | 餐厅转农副铺时，货架上原有不兼容热菜/饮品自动按原口径退回对应仓库，不丢货、不破坏白名单退库契约。 |
| **SH-06** | 换店功能 | 旧版总服返回 `404/405` 时明确提示需升级总服，本地状态零篡改、零扣鲸联券。 |

---

## 6. 待本地核对项（Antigravity 开工前逐项确认）

1. **总服 `Hub` 协同**：确认总服是否已存在 `PATCH /v1/shops/:shopId`；若尚未实现，需在总服同步补充该端点（支持只改 `name` 免扣费，以及改 `shopType` 单事务扣鲸联券 + 下架并返回不兼容货品列表 + 校验未结演出）。
2. **`open` 与 `change_type` 的在途口径**：核对 `src/world.ts` 中 `execShopOp` 的 `op === 'open'` 是否限制在途态（`phase === 'traveling'`），`change_type` 保持同一口径。
3. **测试文件面板引用同步**：新增 `web/panel-3.10.0.js`（或对应目标版本号）时，同步 `package.json`（`version` / `webUiClient` / 中英描述）与全部活跃测试文件的面板文件名引用，并保留旧版冻结面板。
4. **`ENV_PROMPT.md` 与 `describe.json` 预算实测**：跑现行预算校验脚本，确认补句与 `op: "rename" | "change_type"` 说明后 `OFF_18 / ON_23 / ON_26` 均在门禁内。
5. **既有 `v3.9.5` 顺手修补建议**：开工前建议先合并修复本次审查发现的 4 处 `v3.9.5` 边界缺陷（自定义 `craft` 快照与防同名误配、饮品快照 `stackKey`/老档 `activeItemBuffs` 初始化、`refreshShopsCatalog` 分页中断标记、`visitFishShopFromBuy` 模糊匹配无货提示）。
