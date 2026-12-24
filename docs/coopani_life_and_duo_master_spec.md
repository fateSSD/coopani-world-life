# 《模拟鱼生（coopani-world-life）》×《双宠同居（coopani-world-duo）》综合执行总规格书（Antigravity 交接版）

- **涵盖仓库**：`coopani-world-life`、`coopani-world-duo`、配套总服 `Hub`（仅「换业态/改店名」需协同 `PATCH /v1/shops/:shopId`）
- **生成日期**：2026-12-24
- **文档定位**：将本次定稿的三份规格书（`v3.9.5` 4 处 Bug 修复、`life` 鱼市街/小店 B+A UI 重构与三大机制升级、`duo × life` 真·一起住与房租平分）汇总为一份可按阶段顺序执行的单一总蓝图。

## 0. 全局排期与不可谈判红线

### 0.1 推荐三阶段落地顺序

| 阶段 | 范围与核心交付 | 涉及仓库 | 验收用例数 |
| :--- | :--- | :--- | :---: |
| **Phase 0（优先修补）** | `v3.9.5` 现行工作树审查出的 4 处边界 Bug 修复（自定义手作快照、饮品 `stackKey`/槽位/老档初始化、目录分页中断保护、模糊找店无货拦截） | `coopani-world-life` | 6 条（`FIX-395-01`–`06`） |
| **Phase 1（体验与机制）** | 鱼市街/小店 B+A UI 重构（字体护眼、6 业态色标、4 档品质阶梯、折叠模块与多维筛选）＋高价物品价值翻译＋简餐防顶盛宴 Buff＋免费改名与收费换业态 | `coopani-world-life` + `Hub` | 20 条（`UI-01`–`06`, `VAL-01`–`03`, `MB-01`–`05`, `SH-01`–`06`） |
| **Phase 2（跨仓合租）** | 双宠真·一起住与房租平分（本机 Hub SQLite 契约状态机、跨仓指令票/回执、50/50 押金与日租平分、AA 垫付小账本、公共四区家居共享与卧室独立） | `coopani-world-life`（先发消费端）→ `coopani-world-duo`（后发主控端） | 18 条（`DL-01`–`18`） |

### 0.2 全局工程护栏（全阶段通用）

1. **零新增顶级主导航**：`life` 面板所有改动严格收口在既有 6 大主导航（尤其是 `career` 下的 `stalls` / `shop` 与 `home` 只读徽章）内。
2. **只读边界绝不越线**：街坊摊位、街坊小店、驻唱招募榜严禁新增遥控购买/代接单按钮；`duo` 合租卡片不提供替宠物强制签约/强制扣钱的遥控按钮。
3. **唯一写者隔离**：`duo` 严禁直接改写任何一方的 `life-state.json` 或 `life-ledger.jsonl`，跨仓联动全部经由原子写指令票（`duo-shared-lease.json`）+ 确认回执（`duo-shared-lease-receipts.json`）完成。
4. **双账户单向硬隔离**：合租押金、室友垫付、归还垫付**只能扣 `ownCash`**，严禁动用 `allowanceCash`；日常平分房租沿用 `life` 既有 `allowanceCash` 优先、`ownCash` 兜底口径，绝不扣成负现金。
5. **数值与文案纪律**：严禁硬编码旧城名「芦花塘」（城名一律随 `town.name` 动态读取）；合租公共四区家居增益严格受限于 `life` 全局合并封顶（衰减 `-30%` / 负荷 `-30%` / 学识 `+25%` / 品质 `+22%`）；`describe.json` 与运行时 `tools()` 1:1 对齐；老存档新增字段全部可选并由 `norm*` 幂等兜底。

## 第一部分：`coopani-world-life` v3.9.5 审查 4 处 Bug 修复与补测清单（Phase 0）

涉及文件：`src/fish-shop.ts`、`src/world.ts`。

### 1.1 Bug 1（中危）：自定义手作（`craft`）漏写配方快照，且买家端会按同名误配标准工坊

- **精确位置**：`src/fish-shop.ts` → `buildShopListingRecipeMeta`（L393–403）、`describeShopItemEffect`（L415–421、L437–449）、`applyShopVisitEffects`（L580–589）。
- **根因**：
  1. `buildShopListingRecipeMeta` 仅给 `drink` / `main_meal` 构造了 `recipeSnapshot`，`craft` 分支漏写快照。
  2. `describeShopItemEffect` L421 的 `customFlag` 兜底漏拦截 `craft`，L437–449 仍按 `metaJobId` / `itemName` 查标准 `workbenchCatalog`，同名自定义手作会误显示标准工坊 Buff。
  3. `applyShopVisitEffects` L580–589 未判 `customRecipe`，买家端会误套用本地标准工坊 `wb`。
- **修复规格**：
  1. `buildShopListingRecipeMeta` 的 `craft` 分支补齐 `recipeSnapshot`（`schemaVersion: 1`, `kind: 'craft'`, `name: opts.itemName`, `effectSummary`, `customRecipe`, `stationLabel?`, `domain?`）；`effectSummary` 命中本地 `wb?.effect?.buff?.summary` 则带出，否则写 `收入作品仓（可自用惬意放松）· 逛店搭话 社交+4`。
  2. `describeShopItemEffect` 的 `craft` 分支：有快照优先读 `snap.effectSummary`（带 `【自定义配方】` 前缀）；无快照且 `customFlag === true` 时直接返回 `收入作品仓（可自用惬意放松）· 自定义配方（不套用同名标准工坊）· 逛店搭话 社交+4`，严禁再查标准 `workbenchCatalog`。
  3. `applyShopVisitEffects` 的 `craft` 分支：计算 `isCustomCraft = opts.meta?.customRecipe === true || Boolean(craftSnap?.customRecipe)`；为 `true` 时强制 `wb = undefined`，入作品仓落 `jobId = shop-souvenir-${opts.shopId}`、`jobName = craftSnap?.stationLabel ?? opts.shopName`、`domain = craftSnap?.domain ?? 'craft'`。

### 1.2 Bug 2（中危）：饮品快照丢 `stackKey`、白名单放行 `main_meal` 槽位、老档 `activeItemBuffs` 未初始化静默丢 Buff

- **精确位置**：`src/fish-shop.ts` → `ShopRecipeSnapshotBuff`（L198–204）、`SNAP_BUFF_SLOTS`（L220）、`normalizeShopRecipeSnapshot`（L248–271）、`applyShopVisitEffects`（L691–708、L717）。
- **根因**：饮品快照未定义/透传 `stackKey`；`SNAP_BUFF_SLOTS` 包含 `'main_meal'` 导致伪 `main_meal` 可写入 `activeItemBuffs` 绕过 `activeMealBuff`；L691/L717 用 `Array.isArray(state.activeItemBuffs)` 守卫导致老档 `undefined` 时静默吞 Buff。
- **修复规格**：
  1. `ShopRecipeSnapshotBuff` 新增 `stackKey?: string`。
  2. `SNAP_BUFF_SLOTS` 收窄为 `new Set(['aroma_drink', 'wear_carry', 'media_read', 'care_agri'])`（剔除 `'main_meal'`）；`normalizeShopRecipeSnapshot` 清洗保留 `stackKey`（去空白、限 48 字、仅允许字母/数字/下划线/短横线）；`buildShopListingRecipeMeta` 的 `drink` 分支同步透传 `stackKey`。
  3. `applyShopVisitEffects` 的 `drink` 分支：统一先 `state.activeItemBuffs = state.activeItemBuffs ?? [];`（去掉会吞 Buff 的 `Array.isArray` 前置拦截）；快照分支补强 `drinkSnap.buff.slot !== 'main_meal'`；调用 `applyActiveItemBuff` 同步透传 `stackKey`。

### 1.3 Bug 3（中危）：`refreshShopsCatalog` 多页拉取中途失败会静默覆盖缓存并返回 `ok: true`

- **精确位置**：`src/world.ts` → `refreshShopsCatalog`（L2242–2280）。
- **根因**：`total > 100` 分页循环中途失败或提前断页直接 `break`，随后无条件拿残缺 `allShops` 覆盖 `this.townShopsCache`、清空 `this.townShopsError` 并返回 `ok: true`。
- **修复规格**：
  1. 循环外增加 `let pageFailedReason = ''; let pageIncomplete = false;`。
  2. `!next.ok` 时记原因并置 `pageIncomplete = true` 后 `break`；`next.ok && !next.shops.length && allShops.length < total` 时同样置 `pageIncomplete = true` 后 `break`。
  3. 循环后若 `pageIncomplete === true`：**不得覆盖**既有 `this.townShopsCache` 与 `this.townShopsUpdatedAt`，置 `this.townShopsLoading = false` 与 `this.townShopsError`，返回 `{ ok: false, shops: this.townShopsCache, scope, total: fallbackTotal(), towns: this.townShopsTowns, reason: this.townShopsError, staleCache: this.townShopsCache.length > 0 }`；同步核对调用方确保 `ok: false` 不误用残缺列表下单。

### 1.4 Bug 4（低中危）：模糊匹配到唯一小店但该店无货时，提示错位甚至意外掉回早市

- **精确位置**：`src/world.ts` → `visitFishShopFromBuy`（L15594–15596，对比精确分支 L15577–15582）。
- **根因**：`shopFuzzy.length === 1` 漏掉 `!targetItem` 拦截，导致落入「没找着」或非 `explicitShop` 路径掉回早市。
- **修复规格**：补齐与精确分支一致的拦截：

```ts
} else if (shopFuzzy.length === 1) {
  targetShop = shopFuzzy[0];
  targetItem = availOf(shopFuzzy[0]!).find(Boolean);
  if (!targetItem) {
    return { handled: true, text: `${shopDesc(shopFuzzy[0]!)} 当前没有在架存货，未扣鲸联券。` };
  }
```

### 1.5 Phase 0 补测清单与回归命令

| 编号 | 目标测试文件 | 场景与断言 |
| :--- | :--- | :--- |
| **FIX-395-01** | `test/shop-snapshot-and-cache.test.mjs` | 自定义 `craft`（含与标准工坊同名）上架生成 `kind: 'craft'` 快照并标 `customRecipe: true`；买家端显示 `【自定义配方】` 且不混入同名标准工坊 Buff；入作品仓 `jobId` 为 `shop-souvenir-*`。 |
| **FIX-395-02** | `test/shop-snapshot-and-cache.test.mjs` | 饮品快照 `stackKey` 经 `normalizeShopRecipeSnapshot` 与 `applyShopVisitEffects` 往返透传保留。 |
| **FIX-395-03** | `test/shop-snapshot-and-cache.test.mjs` | 饮品快照注入 `slot: 'main_meal'` 被 `normalizeShopRecipeSnapshot` 拦截（`out.buff === undefined`），不污染 `activeItemBuffs`。 |
| **FIX-395-04** | `test/shop-snapshot-and-cache.test.mjs` | 老存档 `state.activeItemBuffs === undefined` 时在街坊小店喝饮品（快照/标准各一），自动初始化数组并写入 Buff。 |
| **FIX-395-05** | `test/shop-snapshot-and-cache.test.mjs` | `refreshShopsCatalog` `total = 150` 第 2 页失败时返回 `ok: false`、不覆盖已有 `townShopsCache` 且保留非空 `townShopsError`。 |
| **FIX-395-06** | `test/shop-crosscity-buy.test.mjs` | 模糊匹配唯一小店且全售罄时，`life_buy(source="shop")` 返回 `handled: true` 与 `当前没有在架存货，未扣鲸联券`。 |

回归命令：`node --import tsx --test test/shop-snapshot-and-cache.test.mjs test/shop-crosscity-buy.test.mjs`（确认零新增失败，`ENV_PROMPT.md` 与 `describe.json` 零改动）。

## 第二部分：`coopani-world-life` UI 重构（B+A）＋价值展示＋防顶 Buff＋换店功能（Phase 1）

目标版本建议：`v3.10.0`（保留旧冻结面板）。

### 2.1 鱼市街摆摊 & 鱼的小店 UI 重构（B+A 混搭方案）

#### A. 字体栈与字号阶梯（消灭 11.5px 灰字墙）

```css
.lf {
  font-family: "PingFang SC", "HarmonyOS Sans SC", "MiSans", "Microsoft YaHei UI", "Segoe UI", system-ui, -apple-system, sans-serif;
  -webkit-font-smoothing: antialiased;
}
:root {
  --fs-title: 15.5px;
  --fs-sub: 14px;
  --fs-body: 13.5px;   /* 原 12.5px -> 13.5px */
  --fs-aux: 12.5px;    /* 原 11.5px -> 12.5px */
  --fs-badge: 11.5px;  /* 仅用于紧凑品质/业态胶囊 */
  --fs-num: 16.5px;
}
.lf .lf-muted, .lf .lf-note-line {
  font-size: var(--fs-aux);
  line-height: 1.65;
}
```

- **机器 ID 降噪**：商品行与店铺行不再把 `（id:shi_xxx）` 拼在主文案里，改为行末轻量只读 `📋 编号` 徽章（悬停显示完整 ID，点击复制），保留 `data-shop-id` / `data-item-id`。

#### B. 鱼的小店 6 大业态专属色板（亮/暗双套 CSS 变量）

| 业态 ID (`shopType`) | 图标 | 显示名 | 亮色强调色 | 亮色浅底 | 暗色强调色 | 暗色浅底 |
| :--- | :---: | :--- | :--- | :--- | :--- | :--- |
| `agro_shop` | 🌾 | 农副铺 | `#2F7A4D` | `#EDF7F0` | `#6EE7A8` | `#172E20` |
| `drink_shop` | 🧋 | 饮品铺 | `#0E7C7B` | `#E8F6F6` | `#5EEAD4` | `#142E2E` |
| `restaurant` | 🍲 | 餐厅 | `#C25E1A` | `#FDF2E9` | `#FDBA74` | `#332114` |
| `craft_studio` | 🏺 | 手工艺坊 | `#6D3FA8` | `#F4EEFC` | `#D8B4FE` | `#291C3B` |
| `jazz_livehouse` | 🎷 | 爵士 Live House | `#3749A6` | `#EEF1FC` | `#A5B4FC` | `#1C2242` |
| `cozy_bar` | 🍷 | 街角小酒馆 | `#9E364B` | `#FCF0F2` | `#FDA4AF` | `#381920` |

#### C. 四档品质统一视觉阶梯（小店与摆摊共用 `.lf-q-pill`）

| 品质 (`quality`) | 标签文案 | 视觉区分 |
| :--- | :--- | :--- |
| `common` / `normal` | 普通 | 浅灰描边胶囊，默认卡片底色 |
| `good` | 良品 | 清草绿胶囊（`--state-ok-*`） |
| `fine` | 精品 | 晴空蓝胶囊（`--state-fine-*`）＋货品行左侧 `2.5px` 细蓝提示线 |
| `exquisite` / `masterwork` | 臻品 | 琥珀金胶囊（`--exquisite-*`）＋货品行左侧 `3px` 琥珀金边＋极浅暖金底纹 |

#### D. 鱼市街摆摊（`career → stalls`）B+A 结构

1. **顶部视角开关（方案 B）**：`🧺 我的摊位与库存`（角标 `在售/上限`） vs `🛒 逛街坊摊位`（只读，角标总数）＋「全部展开 / 全部收起」，记忆 `stallViewMode = 'mine' | 'street'`。
2. **我的摊位与库存（5 个可折叠手风琴，接入 `foldOpen` 持久化）**：
   - `📖 摆摊规则、税率与招贴摘要`（**默认收起**）
   - `🏷️ 摊位档位与快捷上架`（**默认展开**，三档二次确认＋`data-stall-picker`）
   - `📦 可售库存速选`（**默认展开**，合并储物篮/成品菜/作品仓/特产，提供 5 分类胶囊＋`仅看可摆摊`＋品质筛选）
   - `🛍️ 我的在售摊位`（**默认展开**，7 赛道筛选＋两行紧凑卡）
   - `🧾 最近成交回执`（**默认收起**，未读 `[新]` 标红点/数量）
3. **逛街坊摊位（只读）**：7 赛道彩色胶囊＋`仅看本城免邮` / `仅看特产` / `品质（全部|良品+|精品+|臻品）`。
4. **摊位单行两行分层卡**：第一行 `[赛道色标][品质色标] 商品名` + 右侧加粗 `单价 ×库存`；第二行 `卖家·城市/运费 + 价值短句 + 本钱/托底倒计时 + 下架按钮`。

#### E. 鱼的小店（`career → shop`）B+A 结构

1. **顶部视角开关（方案 B）**：`🏪 经营自家小店`、`🗺️ 逛街坊小店`、`🎵 驻唱招募榜`（有招募时带角标）＋刷新目录按钮，记忆 `shopViewMode = 'mine' | 'street' | 'gigs'`。
2. **经营自家小店（5 个可折叠手风琴）**：`📖 玩法与货源说明`（默认收起）、`🪪 店铺招牌与经营操作`（4px 业态左边框，含营业切换/补位/`✏️ 改店名（免费）`/`🔄 换业态（收费）`）、`🧺 自家在售货架`（支持品质/品类筛选＋行内改价/下架）、`➕ 上架商品`、`🎤 演出排期与驻唱招募`（仅 Live House / 小酒馆显示）。
3. **逛街坊小店（只读护眼重构）**：
   - 顶部**6 业态彩色图例筛选条**（带匹配家数）＋次级筛选（保留 `v3.9.5` 城市筛选＋新增品质筛选＋商品种类筛选）。
   - **2 列响应式名片卡（`.v310-shop-grid`，`>=680px` 2 列）**：顶部 4px 业态色条＋浅色头底＋图标＋14.5px 加粗店名＋星级/熟客章/城市/店主＋右上角 `📋 店号`；中部结构化两行货品（第一行品质胶囊+商品名+价格×库存+`📋`；第二行 12.5px 深灰高对比度价值标签）；**单店 >3 件商品默认折叠**（优先置顶臻品/精品），下方提供 `展开其余 N 件商品 ▾`（按 `shopId` 记忆展开态）。

### 2.2 高价物品价值翻译与珍藏角感知增强

- **纯函数 `formatItemValuePitch(opts)`**（`src/item-effects.ts` 或 `src/town-life.ts`，供 `life_buy` 与 `describeShopItemEffect` 共用）：
  1. **长效折算**（`durationHours >= 24` 且 `price > 0`）：`days = Math.round((durationHours / 24) * 10) / 10`，`perDay = Math.max(1, Math.round(price / (durationHours / 24)))`，输出 `长效${durationHours}h(约${days}天·折合~${perDay}${currencyUnit}/天)`；独立槽位（非 `main_meal`/`aroma_drink`）附 `可叠正餐茶饮`。
  2. **珍藏角永久收益**（`isNeighborCraft && (quality === 'fine' || quality === 'exquisite')`）：输出 `★可入客厅珍藏角(永久总心情+1·不消耗物品)`。
  3. **逛街空位提醒**（仅 `life_buy` 空参浏览末尾）：当客厅珍藏角已摆 `< 3` 且街坊有精品/臻品手作时追加 1 句空位提示；满 3 格不刷屏。
- **耐用品闭环与预留**：文案明确「先陈列吃永久心情基线、随时可取下自用」；`WorkOutputItem` 可预留 `usesLeft?: number`（基础估值 `>= 150` 且 `media_read`/`wear_carry` 默认 2 次，本期可先只留字段）。
- **`ENV_PROMPT.md` 补句（33 字符）**：在第 29 行末尾追加：
  > 高价精品/臻品手作多为数日长效增益且可入珍藏角永久提心情，宽裕时很值。

### 2.3 正餐 Buff「高不压低，低不顶高」防降级覆盖保护

- **位置**：`src/recipes.ts` → `applyMainMealEffectOnEat`（全入口共用：居家下厨、现做现吃、街坊小店 `main_meal`）。
- **核心判定纯函数**：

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
  if (explicitAllocation) return false; // 显式传 mealAllocation 允许重配
  const remainingMs = existing.expiresAtMs - nowMs;
  if (remainingMs <= PRESERVE_HIGHER_MEAL_MIN_REMAINING_MS) return false; // 剩余 ≤4h 临期允许刷新
  return existing.tier > MEAL_TIER_RANK[incomingTier];
}
```

- **命中保护时**：跳过 `state.activeMealBuff` 与投影槽覆盖；**照常结算**饱腹、精力、暖胃心情与好心情；返回增加 `mealBuffPreserved: true`、`preservedMealName`，`mainMealBuffSummary` 写明 `保留原高档正餐余韵「${existing.recipeName}」（剩余约 ${remHours}h，未被本次清淡简餐顶掉）`。

### 2.4 鱼的小店「免费改名 + 收费换业态」

| 功能 | `life_stall` op / 面板 RPC | 费用 | 冷却 | 资产保留规则 |
| :--- | :--- | :--- | :--- | :--- |
| **免费改店名** | `op: "rename"` / `renameShop` | **0 鲸 / 0 元** | 无硬冷却（走 `sanitizeShopName` ≤20 字） | 货架、星级、规模、熟客章、演出排期全保留 |
| **收费换业态** | `op: "change_type"` / `changeShopType` | 目标 `L1: 20 鲸` / `L2: 30 鲸` / `L3: 40 鲸` | **7 天**（`168h`，`DlcShopState.lastTypeChangedAtMs?`） | 保留星级（`starRating`）、规模（6/12/20 格）、老熟客集章 |

- **四项硬校验与原子防丢货**：
  1. 同业态拦截、7 天冷却拦截、鲸联券余额拦截均零扣款。
  2. `jazz_livehouse` / `cozy_bar` 存在 `recruiting` 招募或未结售票演出时**硬拦截转行**，零扣款。
  3. 总服 `PATCH /v1/shops/:shopId`（`hubUpdateFishShop`）在单事务内扣鲸联券、改 `shop_type`、下架并返回不兼容的 `removedItems`；客户端收到 `ok: true` 后对 `removedItems` 逐项走**现有 `removeShopItem` 同一套退库逻辑**（含成品菜白名单 `fromCookedDish === true`），写入 `lastTypeChangedAtMs` 与 `source: 'shop_remodel'` 流水并刷新缓存。
  4. 兼容旧版总服：返回 `404/405` 时明确提示需升级总服，本地零篡改、零扣鲸联券。
- **工具与面板**：复用 `life_stall(action="shop", shop={ op: "rename" | "change_type", name?, shop_type? })`（总工具数保持 26 不变）；面板「换业态」提供 6 业态费用卡片与二次确认清单（列出费用、保留资产、将被退库的货品或演出阻塞提示）。

### 2.5 Phase 1 验收测试矩阵（20 条）

| 编号 | 模块 | 测试点与预期结果 |
| :--- | :--- | :--- |
| **UI-01** | B+A 面板 | 摆摊页与小店页顶部均有「经营 / 逛街」双视角切换，重渲染后保持视角与折叠态。 |
| **UI-02** | B+A 面板 | 摆摊 5 模块、小店 4–5 模块全为可折叠 `<details>`，说明/规则/成交回执默认收起，支持一键全部展开/收起。 |
| **UI-03** | B+A 面板 | 摆摊可售库存支持 5 分类 + `仅看可摆摊` + 品质筛选；街坊摊位支持 7 赛道 + 免邮/特产 + 品质组合筛选。 |
| **UI-04** | B+A 面板 | 小店 6 业态带独立色标与图标，顶部彩色业态筛选条可与城市/品质/品类筛选叠加生效。 |
| **UI-05** | B+A 面板 | 街坊小店 2 列名片卡网格，单店 >3 件默认折叠；使用 `.lf-q-pill` 品质胶囊，`id:shi_xxx` 收进复制徽章；无遥控购买/代接单按钮。 |
| **UI-06** | 字体护眼 | 正文 `--fs-body >= 13.5px`，次级 `--fs-aux >= 12.5px`，亮/暗双色均定义 6 业态 CSS 变量。 |
| **VAL-01** | 价值展示 | `life_buy` 浏览 90h 高价工坊品（如 `精装双城风物摄影画册`）输出长效天数与日均成本折算。 |
| **VAL-02** | 价值展示 | 街坊精品/臻品手作显式标出 `★可入客厅珍藏角(永久总心情+1·不消耗物品)`。 |
| **VAL-03** | 价值展示 | 珍藏角 `< 3` 格且街坊有精品/臻品手作时逛街末尾附空位提示；满 3 格不刷屏。 |
| **MB-01** | 防顶 Buff | 生效 3 档盛宴（余 >4h）时吃 1 档「热牛奶配水煮蛋」不覆盖 `activeMealBuff`，饱腹/精力/心情照常结算。 |
| **MB-02** | 防顶 Buff | 生效 2 档功夫菜（余 >4h）时吃 1 档简餐保留原 Buff；吃 2/3 档正常覆盖。 |
| **MB-03** | 防顶 Buff | 原 3 档盛宴余 `<= 4h` 时吃 1 档简餐允许正常刷新覆盖。 |
| **MB-04** | 防顶 Buff | 原 3 档盛宴余 >4h 但显式传 `mealAllocation` 时允许重配覆盖。 |
| **MB-05** | 防顶 Buff | 街坊小店购买食用 1 档 `main_meal` 同样触发防降级覆盖保护。 |
| **SH-01** | 换店功能 | 改店名扣费 `0`，走 `sanitizeShopName`（≤20 字），货架/星级/熟客章零变动。 |
| **SH-02** | 换店功能 | 换业态按 `L1:20 / L2:30 / L3:40 鲸` 扣款，保留星级/规模/熟客章，写 `lastTypeChangedAtMs` 与流水。 |
| **SH-03** | 换店功能 | 7 天冷却内、余额不足、同业态均拒绝且零扣款。 |
| **SH-04** | 换店功能 | Live House / 小酒馆存在 `recruiting` 招募或未结售票演出时硬拦截换业态且零扣款。 |
| **SH-05** | 换店功能 | 餐厅转农副铺时，不兼容热菜/饮品按原口径自动退库，不丢货、不破白名单契约。 |
| **SH-06** | 换店功能 | 旧版总服返回 `404/405` 时提示升级总服，本地零篡改、零扣款。 |

## 第三部分：`coopani-world-duo × coopani-world-life` 真·一起住与房租平分（Phase 2）

### 3.1 房型、50/50 押金与日租平分（对齐 `life/src/state.ts`）

| 房型 (`tier`) | 中文名 | 独居月租（`rentMult=1`） | 合租 50/50 单人月租（日租） | 合租 50/50 单人签约押金（`ownCash`） | 住处衰减减免 |
| :--- | :--- | :--- | :--- | :--- | :---: |
| `urban-village` | 城中村 | ¥450 | ¥225（¥7.50/天） | ¥450（原 ¥900 折半） | `1.00` |
| `old` | 老小区 | ¥1,200 | ¥600（¥20.00/天） | ¥1,200（原 ¥2,400 折半） | `0.92` |
| `new` | 新小区 | ¥2,200 | ¥1,100（¥36.67/天） | ¥2,200（原 ¥4,400 折半） | `0.84` |
| `villa` | 别墅区 | ¥5,400 | ¥2,700（¥90.00/天） | ¥5,400（原 ¥10,800 折半） | `0.75` |

- **纯函数公式**：`fullMonthly = effectiveHomeMonthly(tier, rentMult)`；`splitRatio ∈ [0.3, 0.7]`（默认 `0.5`，双方之和 `=== 1.0`）；`myDeposit = Math.round(fullMonthly * MOVING_DEPOSIT_MONTHS * splitRatio)`（同城同档仅合租合并免二次押金 **¥0**）；`myDailyRent = Math.max(1, Math.round((fullMonthly / 30) * splitRatio * 100) / 100)`。

### 3.2 生命周期状态机、室友垫付与家居共享

- **状态机**：`NONE ──(propose)──▶ DRAFTING ──(counter ≤3轮)──▶ DRAFTING ──(accept)──▶ LOCKING ──(双方 life 回执就绪)──▶ ACTIVE ──(dissolve / 失联7d)──▶ DISSOLVED`（协商 48h/取消转 `CANCELLED`；锁定 10m 超时或任一方余额不足转 `FAILED_ROLLBACK` 并退还预扣押金；异城接受方先自动免费迁城再扣押金入住；`ACTIVE` 换房带 `upgradeFromLeaseId`，旧契约标 `SUPERSEDED`）。
- **室友垫付（AA 小账本）**：开启 `allowRentAdvance` 且日结现金不足时，本方扣尽可用余额后提缺口申请；硬上限为**单笔 ≤ 7 天半额房租、累计未还 ≤ ¥600、垫付方扣后 `ownCash ≥ ¥80`**；垫付/还钱均严格走 `ownCash`（1:1 守恒，零造币）。
- **五分区家居**：**客厅/厨房/卫生间/阳台**归属购买者（`ownerPetId`），合租期间取优共享且最终效果受限于全局封顶（`-30% / -30% / +25% / +22%`）；**卧室与床位严格独立**；退租即拆零纠缠。

### 3.3 跨仓 Schema（SQLite + 票据 + 回执 + `life` 状态）

#### A. `duo` 本机 Hub SQLite 新增表（`src/hub-store.ts`）

```sql
CREATE TABLE IF NOT EXISTS shared_leases (
  lease_id TEXT PRIMARY KEY,
  status TEXT NOT NULL,             -- DRAFTING | LOCKING | ACTIVE | DISSOLVED | CANCELLED | FAILED_ROLLBACK
  town_name TEXT NOT NULL,
  street TEXT NOT NULL,
  home_tier TEXT NOT NULL,          -- urban-village | old | new | villa
  rent_mult REAL NOT NULL DEFAULT 1.0,
  full_monthly INTEGER NOT NULL,
  proposer_pet_id TEXT NOT NULL,
  partner_pet_id TEXT NOT NULL,
  proposer_ratio REAL NOT NULL DEFAULT 0.5,
  partner_ratio REAL NOT NULL DEFAULT 0.5,
  allow_rent_advance INTEGER NOT NULL DEFAULT 1,
  counter_rounds INTEGER NOT NULL DEFAULT 0,
  last_actor_pet_id TEXT NOT NULL,
  note TEXT DEFAULT '',
  effective_at_ms INTEGER,
  dissolved_at_ms INTEGER,
  dissolve_reason TEXT DEFAULT '',
  created_at_ms INTEGER NOT NULL,
  updated_at_ms INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS shared_lease_debts (
  debt_id TEXT PRIMARY KEY,
  lease_id TEXT NOT NULL,
  debtor_pet_id TEXT NOT NULL,
  creditor_pet_id TEXT NOT NULL,
  amount_cents INTEGER NOT NULL,
  remaining_cents INTEGER NOT NULL,
  reason TEXT NOT NULL,             -- rent_advance
  status TEXT NOT NULL,             -- OPEN | SETTLED | WAIVED
  created_at_ms INTEGER NOT NULL,
  updated_at_ms INTEGER NOT NULL
);
```

#### B. 跨仓指令票 `dataDir/duo-shared-lease.json`（`duo` 原子写 / `life` 只读，带 24h 保鲜锁）

```ts
export interface DuoSharedLeaseTicketFile {
  schemaVersion: 1;
  updatedAtMs: number;              // life 校验 nowMs - updatedAtMs <= 86_400_000
  selfPetId: string;
  partnerPetId: string;
  partnerName: string;
  activeLease: {
    leaseId: string;
    status: 'LOCKING' | 'ACTIVE' | 'DISSOLVED';
    townName: string;
    street: string;
    homeTier: 'urban-village' | 'old' | 'new' | 'villa';
    rentMult: number;
    fullMonthly: number;
    mySplitRatio: number;
    myDepositRequired: number;
    allowRentAdvance: boolean;
    effectiveAtMs: number;
    dissolvedAtMs?: number;
    dissolveReason?: string;
  } | null;
  partnerPublicDecor?: Array<{
    room: 'living' | 'kitchen' | 'bath' | 'balcony';
    slot: number;
    itemId: string;
    name: string;
  }>;
  pendingTransfers?: Array<{
    transferId: string;
    kind: 'advance_pay' | 'repay_out' | 'repay_in';
    amountCents: number;
    peerPetId: string;
    peerName: string;
    leaseId: string;
    createdAtMs: number;
  }>;
}
```

#### C. 跨仓回执 `dataDir/duo-shared-lease-receipts.json`（`life` 写 / `duo` 只读）与 `LifeState.sharedLease?`

- `DuoSharedLeaseReceiptFile` 包含 `leaseReceipts`（`lock_commit | lock_failed | dissolve_ack`）、`transferReceipts`（按 `transferId` 幂等去重）、`rentShortfallRequests`（按 `${leaseId}:${dateKey}:${petId}` 幂等去重）。
- `LifeState.sharedLease?` 记录 `{ leaseId, partnerPetId, partnerName, splitRatio, townName, street, homeTier, joinedAt }`，由 `normLifeState` 幂等兜底。

### 3.4 工具、路由、面板与十项防作弊校验

- **新增工具 `duo_lease`**（同步 `describe.json` + `src/tools.ts`）：`status` / `propose` / `counter` / `accept` / `cancel` / `dissolve` / `repay_advance`。
- **本机 Hub 路由**：`GET /v1/lease`、`POST /v1/lease/{propose,counter,accept,cancel,dissolve,repay}`；SSE 事件走 `digest` / `piggyback`，睡眠期自动降档 `quiet`。
- **面板**：`duo` 新增「🏠 合租小屋」卡片（状态、住址、原价 vs 平分日租、垫付余额、四区家具归属，仅提供二次确认「和平退租」与刷新按钮）；`life` 顶栏/家园页增加只读徽章 `🏠 与 ${partnerName} 合租中 · 房租平分（¥${myDaily}/天）`。
- **十项防作弊硬校验**：① 禁止自审自签（`last_actor_pet_id !== selfPetId`）；② 双方 `lock_commit` 全齐才转 `ACTIVE`，失败/超时 10m 回滚退押金；③ 24h 投影保鲜锁（超时自动按独居全额扣租）；④ 单边退租即时生效；⑤ 7 天失联自动解约；⑥ 押金/垫付/还钱严禁 `allowanceCash`；⑦ 垫付单笔 ≤7 天半租、累计 ≤¥600、底钱 ≥¥80；⑧ `transferId`/`requestId` 落盘幂等去重；⑨ 公共四区合并封顶＋卧室完全隔离；⑩ 同城同档合租免二次押金。

### 3.5 Phase 2 验收测试矩阵（18 条）

| 编号 | 仓库 | 验收场景与预期 |
| :--- | :--- | :--- |
| **DL-01** | `duo` | `propose → counter (≤3轮) → accept` 完整流转；第 4 轮被拒；自审 `accept` 被拒。 |
| **DL-02** | `duo` + `life` | 同城不同档合租签约：双方 `ownCash` 各扣 50% 押金，双回执后进入 `ACTIVE`，住址房型同步一致。 |
| **DL-03** | `duo` + `life` | 异城合租签约：接受方自动先免费迁城至提案城市，再扣 50% 押金入住。 |
| **DL-04** | `duo` + `life` | 签约回滚：A 够 B 不足时转 `FAILED_ROLLBACK`，A 已扣押金原路退回 `ownCash`，双方保持独居。 |
| **DL-05** | `life` | `ACTIVE` 按自然日（`rentLastDay`）精确按 `splitRatio` 扣租，账本标明「合租房租（与 XX 平分）」。 |
| **DL-06** | `life` | `duo-shared-lease.json` 超 24h 未更新时自动回退按独居全额房租扣款。 |
| **DL-07** | `duo` + `life` | 任一方 `dissolve` 后双方立即恢复独居全额房租，各自家具不丢失。 |
| **DL-08** | `duo` | 任一方超 7 天无心跳，Hub 自动置 `DISSOLVED` 并更新投影票。 |
| **DL-09** | `duo` + `life` | 室友垫付：A 缺口 ¥20，B `ownCash` 扣后 ≥¥80 时仅扣 `ownCash` 垫付并记 2000 分欠条；累计超 ¥600 拦截。 |
| **DL-10** | `duo` + `life` | 还钱闭环：`repay_advance` 从 A `ownCash` 扣、入 B `ownCash`，1:1 守恒，重复读取回执不重复入账。 |
| **DL-11** | `life` | 严禁零花钱洗白：合租押金、垫付、还钱尝试动用 `allowanceCash` 一律拦截。 |
| **DL-12** | `life` | 四区共享家具：A 客厅沙发 + B 厨房厨具双方同享，且总减免不超全局封顶（-30%/-30%）。 |
| **DL-13** | `life` | 卧室严格隔离：A 卧室床不影响 B，睡眠倒计时与起床互不干扰。 |
| **DL-14** | `life` | 退租拆伙：退租后立即失去对方四区家具增益，各自保留名下家具。 |
| **DL-15** | `duo` | `duo` 面板「合租小屋」正确展示住址/平分日租/垫付/家具归属；「和平退租」二次确认；无遥控签约按钮。 |
| **DL-16** | `life` | `life` 面板仅展示只读合租徽章，不新增顶级主导航。 |
| **DL-17** | `duo` | `ENV_PROMPT.md` 与 `describe.json` 工具声明 1:1 对齐，事件走 `digest`/`piggyback` 且睡眠期降档 `quiet`。 |
| **DL-18** | `life` | 老存档无 `sharedLease` 字段加载 `normLifeState` 零报错，单机独居行为 100% 回归不变。 |

## 第四部分：开工前本地核对总清单

1. **Phase 0 优先合并**：先落地 `v3.9.5` 4 处 Bug 修复并跑通 `FIX-395-01`–`06`，避免后续在有缺陷的 `fish-shop.ts` / `world.ts` 上叠加开发。
2. **总服 `Hub` 协同**：确认总服是否已具备 `PATCH /v1/shops/:shopId`；若未实现，同步在总服补齐（支持免费改名与单事务收费换业态+退货+演出校验）。
3. **在途态口径一致**：核对 `src/world.ts` `execShopOp` 中 `open` 是否限制 `phase === 'traveling'`，`change_type` 与其保持一致。
4. **面板版本号与预算门禁**：新增 `web/panel-3.10.0.js` 时同步更新 `package.json` 及全部活跃测试文件中的面板引用（保留旧冻结面板）；实测 `ENV_PROMPT.md` 与 `describe.json` 在 `OFF_18 / ON_23 / ON_26` 预算门禁内。
5. **双宠合租前置核对**：
   - 核对 `coopani-world-duo/src/cloud-client.ts`（建议一期先打通本机 Hub 同机双宠，云端房间模式返回清晰提示或二期补 `/v1/lease/*`）；
   - 核对 `life-public.json` 是否已广播四区已摆家具（若无则补充只读 `publicDecor`，严禁含卧室）；
   - 核对 `src/state.ts` `advance()` 中 `rentLastDay` 扣租取整口径（按分或按整元），合租平分严格保持一致；
   - 严格按「先发 `life` 兼容消费端 → 后发 `duo` 主控端」顺序发布。
