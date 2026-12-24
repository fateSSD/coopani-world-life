# 《模拟鱼生（coopani-world-life）》v3.9.5 审查 4 处 Bug 修复规格与补测清单

- **适用仓库**：`coopani-world-life`（基于 `v3.9.5` 当前工作树）
- **涉及文件**：`src/fish-shop.ts`、`src/world.ts`
- **日期**：2026-12-24
- **状态**：已定位精确行号与根因，可直接交由 Antigravity 精准修补并补测

---

## Bug 1（中危）：自定义手作（`craft`）漏写配方快照，且买家端会按同名误配标准工坊

### 1.1 精确位置
- `src/fish-shop.ts`：`buildShopListingRecipeMeta`（L393–403）
- `src/fish-shop.ts`：`describeShopItemEffect`（L415–421、L437–449）
- `src/fish-shop.ts`：`applyShopVisitEffects`（L580–589）

### 1.2 根因说明
1. `buildShopListingRecipeMeta` 仅给 `drink` 和 `main_meal` 构造了 `recipeSnapshot`，`craft` 分支直接返回 `{ sourceKind?, recipeNsId?, customRecipe? }`，**漏掉了 `recipeSnapshot`**。
2. `describeShopItemEffect` 中：
   - L421 的 `customFlag` 兜底只拦截了 `drink` / `main_meal`，漏了 `craft`；
   - L437–449 的 `craft` 分支仍按 `metaJobId` / `item.itemName` 去查 `workbenchCatalog`，导致自定义手作一旦与标准工坊产出同名，就会误显示标准工坊 Buff。
3. `applyShopVisitEffects` 的 `craft` 分支（L580–589）未判断 `customRecipe === true` 或快照 `customRecipe === true`，买下自定义同名手作时会误套用本地 `workbenchCatalog` 的 `wb` 记录。

### 1.3 修复规格
1. **`buildShopListingRecipeMeta` 的 `craft` 分支**：
   - 补齐 `recipeSnapshot`（`schemaVersion: 1`, `kind: 'craft'`, `name: opts.itemName`, `effectSummary`, `customRecipe`, `stationLabel?`, `domain?`）；
   - `effectSummary` 若命中本地 `wb?.effect?.buff?.summary` 则带出，否则写 `收入作品仓（可自用惬意放松）· 逛店搭话 社交+4`。
2. **`describeShopItemEffect` 的 `craft` 分支**：
   - 在 L415–420 的快照优先命中里，`craft` 同样优先使用 `snap.effectSummary`（并带 `【自定义配方】` 前缀）；
   - 若无快照且 `customFlag === true`，直接返回 `收入作品仓（可自用惬意放松）· 自定义配方（不套用同名标准工坊）· 逛店搭话 社交+4`，**严禁**再按 `itemName` 模糊查标准 `workbenchCatalog`。
3. **`applyShopVisitEffects` 的 `craft` 分支**：
   - 计算 `const craftSnap = normalizeShopRecipeSnapshot(opts.meta?.recipeSnapshot);`
   - 计算 `const isCustomCraft = opts.meta?.customRecipe === true || Boolean(craftSnap?.customRecipe);`
   - 当 `isCustomCraft === true` 时，`const wb = undefined;`（不按 `metaJobId` 或 `itemName` 借用本地标准工坊产出定义），入作品仓时 `jobId` 统一落 `shop-souvenir-${opts.shopId}`，`jobName` 优先取 `craftSnap?.stationLabel ?? opts.shopName`，`domain` 优先取 `craftSnap?.domain ?? 'craft'`。

---

## Bug 2（中危）：饮品快照丢 `stackKey`、白名单放行 `main_meal` 槽位、老档 `activeItemBuffs` 未初始化时静默丢 Buff

### 2.1 精确位置
- `src/fish-shop.ts`：`ShopRecipeSnapshotBuff`（L198–204）
- `src/fish-shop.ts`：`SNAP_BUFF_SLOTS`（L220）
- `src/fish-shop.ts`：`normalizeShopRecipeSnapshot`（L248–271）
- `src/fish-shop.ts`：`applyShopVisitEffects`（L691–708、L717）

### 2.2 根因说明
1. `ShopRecipeSnapshotBuff` 缺少可选字段 `stackKey?: string`；`normalizeShopRecipeSnapshot` 未清洗保留 `stackKey`；`applyShopVisitEffects` 快照分支（L697–707）未传 `stackKey`（标准分支 L725 有传），同槽位不同 `stackKey` 的堆叠语义在跨机后丢失。
2. `SNAP_BUFF_SLOTS`（L220）包含了 `'main_meal'`。如果 `kind === 'drink'` 的快照携带了 `slot: 'main_meal'`，L697 会直接往 `state.activeItemBuffs` 写入一条伪 `main_meal` Buff，绕过 `state.activeMealBuff` 单一真源。
3. L691 与 L717 都用了 `Array.isArray(state.activeItemBuffs)` 守卫；若老存档刚迁入、`state.activeItemBuffs` 仍为 `undefined`，饮品 Buff 会被静默吞掉。

### 2.3 修复规格
1. **`ShopRecipeSnapshotBuff`**：新增 `stackKey?: string;`。
2. **`normalizeShopRecipeSnapshot`**：
   - 将 `SNAP_BUFF_SLOTS` 收窄为饮品/随身/阅读/农护四槽：`new Set(['aroma_drink', 'wear_carry', 'media_read', 'care_agri'])`，**剔除 `'main_meal'`**；
   - 若 `rb.stackKey` 为非空字符串，清洗后保留：`stackKey: String(rb.stackKey).trim().slice(0, 48)`（仅允许字母/数字/下划线/短横线）；
   - `buildShopListingRecipeMeta` 的 `drink` 分支构造 `buff` 时同步透传 `...(b.stackKey ? { stackKey: b.stackKey } : {})`。
3. **`applyShopVisitEffects` 的 `drink` 分支**：
   - 在应用 `drinkSnap.buff` 与标准 `matchedDrink.effect.buff` 之前，统一先 `state.activeItemBuffs = state.activeItemBuffs ?? [];`（去掉会吞 Buff 的 `Array.isArray` 前置拦截）；
   - 快照分支补强守卫：`if (useDrinkSnap && drinkSnap?.buff && drinkSnap.buff.slot !== 'main_meal')`；
   - 调用 `applyActiveItemBuff` 时同步透传 `...(b.stackKey ? { stackKey: b.stackKey } : {})`。

---

## Bug 3（中危）：`refreshShopsCatalog` 多页拉取中途失败会静默覆盖缓存并返回 `ok: true`

### 3.1 精确位置
- `src/world.ts`：`refreshShopsCatalog`（L2242–2280）

### 3.2 根因说明
当全服店铺 `total > 100` 进入分页循环（L2244）时，若第 2 页及后续页请求失败或返回空数组（`!next.ok || !next.shops.length`），代码直接执行 `break`，随后**无条件写入残缺的 `allShops` 到 `this.townShopsCache`、清空 `this.townShopsError` 并返回 `{ ok: true, ... }`**。
后果：跨城买店与同名消歧（`visitFishShopFromBuy`）会误以为手里是全服完整目录，导致后几页的店铺隐身，甚至漏掉同名店而买错。

### 3.3 修复规格
1. 在分页循环外增加 `let pageFailedReason = ''; let pageIncomplete = false;`。
2. 当 `!next.ok` 时：记录 `pageFailedReason = next.reason || '后续分页拉取失败'`、`pageIncomplete = true`，再 `break`。
3. 当 `next.ok && !next.shops.length && allShops.length < total` 时（服务端提前断页）：标记 `pageIncomplete = true` 再 `break`。
4. 循环结束后若 `pageIncomplete === true`：
   - **不得覆盖**现有的 `this.townShopsCache`（保留上一份完整快照或空缓存）与 `this.townShopsUpdatedAt`；
   - 设置 `this.townShopsLoading = false;` 与 `this.townShopsError = pageFailedReason || '全服小店分页拉取不完整，已保留上次完整缓存。';`；
   - 返回：
     ```ts
     return {
       ok: false,
       shops: this.townShopsCache,
       scope,
       total: fallbackTotal(),
       towns: this.townShopsTowns,
       reason: this.townShopsError,
       staleCache: this.townShopsCache.length > 0,
     };
     ```
5. 同步检查调用方（如 `visitFishShopFromBuy` 与面板刷新），确保 `ok: false` 时不会误用残缺列表下单。

---

## Bug 4（低中危）：模糊匹配到唯一小店但该店无货时，提示错位甚至意外掉回早市

### 4.1 精确位置
- `src/world.ts`：`visitFishShopFromBuy`（L15594–15596，对比精确匹配分支 L15577–15582）

### 4.2 根因说明
- 精确店名分支（`shopExact.length === 1`，L15577–15582）在 `targetItem` 为空时会明确返回：`${shopDesc(shopExact[0]!)} 当前没有在架存货，未扣鲸联券。`；
- 模糊店名分支（`shopFuzzy.length === 1`，L15594–15596）漏掉了这个无货拦截，直接把 `targetItem = undefined` 往下放，落入 L15607 返回「鱼的小店里没找着 xxx」，甚至在非 `explicitShop` 路径返回 `handled: false` 意外掉回本地早市。

### 4.3 修复规格
在 L15594–15596 补齐与精确店名分支完全一致的无货拦截：

```ts
} else if (shopFuzzy.length === 1) {
  targetShop = shopFuzzy[0];
  targetItem = availOf(shopFuzzy[0]!).find(Boolean);
  if (!targetItem) {
    return { handled: true, text: `${shopDesc(shopFuzzy[0]!)} 当前没有在架存货，未扣鲸联券。` };
  }
```

---

## 补测清单（建议并入现有测试文件）

| 编号 | 目标测试文件 | 场景与断言 |
| :--- | :--- | :--- |
| **FIX-395-01** | `test/shop-snapshot-and-cache.test.mjs` | 自定义 `craft`（含与标准工坊同名）上架：`buildShopListingRecipeMeta` 生成 `kind: 'craft'` 快照并标 `customRecipe: true`；买家端 `describeShopItemEffect` 显示 `【自定义配方】` 且不混入同名标准工坊 Buff；`applyShopVisitEffects` 入作品仓时 `jobId` 为 `shop-souvenir-*`，不套用本地 `wb`。 |
| **FIX-395-02** | `test/shop-snapshot-and-cache.test.mjs` | 饮品快照 `stackKey` 往返透传：上架含 `stackKey` 的饮品，经过 `normalizeShopRecipeSnapshot` 与 `applyShopVisitEffects` 后，写入 `activeItemBuffs` 的条目保留原 `stackKey`。 |
| **FIX-395-03** | `test/shop-snapshot-and-cache.test.mjs` | 饮品快照注入 `slot: 'main_meal'` 被 `normalizeShopRecipeSnapshot` 拦截（`out.buff` 为 `undefined`），绝不污染 `activeItemBuffs` 或绕过 `activeMealBuff`。 |
| **FIX-395-04** | `test/shop-snapshot-and-cache.test.mjs` | 老存档 `state.activeItemBuffs === undefined` 时在街坊小店喝饮品（快照分支与标准分支各测一次）：自动初始化数组并成功写入饮品 Buff，不再静默丢失。 |
| **FIX-395-05** | `test/shop-snapshot-and-cache.test.mjs` | `refreshShopsCatalog` 分页中断保护：模拟 `total = 150`，第 1 页返回 100 家成功、第 2 页失败时，返回 `ok: false`、`staleCache` 语义正确、不覆盖已有完整 `townShopsCache` 且保留 `townShopsError` 非空。 |
| **FIX-395-06** | `test/shop-crosscity-buy.test.mjs` | 模糊匹配命中唯一营业小店但该店 `items` 全售罄/为空时，`life_buy(source="shop")` 返回 `handled: true` 与 `当前没有在架存货，未扣鲸联券`，绝不提示「没找着」或掉回早市。 |

---

## 回归校验命令（Antigravity 修复后执行）
- `node --import tsx --test test/shop-snapshot-and-cache.test.mjs test/shop-crosscity-buy.test.mjs`
- 全量涉及小店/跨城回归后确认零新增失败，`ENV_PROMPT.md` 与 `describe.json` 零改动。
